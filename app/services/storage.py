"""User sync-data persistence (JSON files) and push-subscription storage.

One JSON document per signed-in user plus a single file for browser push
subscriptions. These functions are the single choke point every route uses,
so swapping this module for a PostgreSQL-backed store later is a drop-in
change (see DATA_STORAGE.md).
"""
import contextlib
import datetime as dt
import functools
import json
import os
import re
import threading
import uuid
from pathlib import Path

try:  # POSIX only (Render / Linux). Falls back to the in-process lock on Windows.
    import fcntl
except ImportError:  # pragma: no cover
    fcntl = None

from app.config import Config


def get_user_sync_file(user_id: str) -> Path:
    safe_id = re.sub(r'[^a-zA-Z0-9_-]', '_', user_id)
    return Config.SYNC_DATA_DIR / f"{safe_id}.json"

VALID_PALETTES = ("classic", "mono")

# ---------------------------------------------------------------------------
# Per-user locking
#
# Every change to a user's file is a read-modify-write. Two devices syncing at
# the same moment (or a sync plus a "mark day as read" call) used to be able to
# overwrite each other. user_lock() serialises them: a per-user thread lock
# (one process) plus an flock on a side file (several gunicorn workers).
# ---------------------------------------------------------------------------
_LOCKS_GUARD = threading.Lock()
_USER_LOCKS = {}
_LOCK_STATE = threading.local()


def _thread_lock_for(user_id: str):
    with _LOCKS_GUARD:
        lk = _USER_LOCKS.get(user_id)
        if lk is None:
            lk = _USER_LOCKS[user_id] = threading.RLock()
        return lk


@contextlib.contextmanager
def user_lock(user_id: str):
    """Exclusive access to one user's data file. Re-entrant."""
    depth = getattr(_LOCK_STATE, "depth", None)
    if depth is None:
        depth = _LOCK_STATE.depth = {}
    tl = _thread_lock_for(user_id)
    tl.acquire()
    fh = None
    try:
        if depth.get(user_id, 0) == 0 and fcntl is not None:
            try:
                lock_file = get_user_sync_file(user_id).with_suffix(".lock")
                lock_file.parent.mkdir(parents=True, exist_ok=True)
                fh = open(lock_file, "a")
                fcntl.flock(fh, fcntl.LOCK_EX)
            except Exception as e:  # never block a user because locking failed
                print(f"Lock warning: {e}")
                fh = None
        depth[user_id] = depth.get(user_id, 0) + 1
        yield
    finally:
        depth[user_id] = depth.get(user_id, 1) - 1
        if fh is not None:
            try:
                fcntl.flock(fh, fcntl.LOCK_UN)
                fh.close()
            except Exception:
                pass
        tl.release()


def locked_user_route(fn):
    """Route decorator: hold the signed-in user's lock for the whole request."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        from flask import session  # local import keeps this module Flask-free for tests
        user = session.get("user") if session else None
        if not user or not user.get("id"):
            return fn(*args, **kwargs)
        with user_lock(user["id"]):
            return fn(*args, **kwargs)
    return wrapper


def _cipher():
    key = os.environ.get("DATA_ENCRYPTION_KEY")
    if not key:
        return None
    from cryptography.fernet import Fernet
    return Fernet(key)


def load_user_sync_data(user_id: str) -> dict:
    sync_file = get_user_sync_file(user_id)
    if sync_file.exists():
        raw = sync_file.read_bytes()
        if raw.startswith(b"enc:"):
            # Fail loudly: returning empty data here would let the next save
            # overwrite everything when the key is missing or wrong.
            cipher = _cipher()
            if cipher is None:
                raise RuntimeError("DATA_ENCRYPTION_KEY is needed to read user data")
            return json.loads(cipher.decrypt(raw[4:]))
        try:
            return json.loads(raw.decode('utf-8'))
        except Exception as e:
            print(f"Error loading sync data: {e}")
    return {
        "bookmarks": [],
        "highlights": {},
        "highlightColors": {},
        "highlightLabels": {},
        "memoryState": {},
        "notes": [],
        "progress": {},
        "readingLog": [],
        "bibleYear": {"start_date": None, "completed_days": []},
        "plans": {},
        "customPlans": {},
        "prayers": [],
        "quizStats": {"attempts": 0, "total_correct": 0, "total_answered": 0, "best_percentage": 0.0, "history": []},
        "font_size": None,
        "preferred_version": None,
        "dailyActivity": {},
        "dailyActivityContrib": {},
        "theme": None,
        "palette": None,
        "dailyChaptersContrib": {},
        "server_id": None,
        "rev": 0,
        "last_sync": None
    }

def save_user_sync_data(user_id: str, data: dict) -> bool:
    """Write the user's file atomically (temp file + rename) so a crash or a
    concurrent reader can never see half a file. Every save bumps `rev`, which
    devices poll cheaply to learn that something changed. `server_id` is
    created once per file: if the file is ever wiped and recreated, devices
    notice the new id and re-upload their full local copy."""
    sync_file = get_user_sync_file(user_id)
    try:
        sync_file.parent.mkdir(parents=True, exist_ok=True)
        data["last_sync"] = dt.datetime.now().isoformat()
        if not data.get("server_id"):
            data["server_id"] = uuid.uuid4().hex
        try:
            data["rev"] = int(data.get("rev") or 0) + 1
        except (TypeError, ValueError):
            data["rev"] = 1
        tmp = sync_file.with_suffix(f".json.{os.getpid()}.{threading.get_ident()}.tmp")
        blob = json.dumps(data, ensure_ascii=False).encode('utf-8')
        if _cipher():
            blob = b"enc:" + _cipher().encrypt(blob)
        with open(tmp, 'wb') as fh:
            fh.write(blob)
        os.replace(tmp, sync_file)
        return True
    except Exception as e:
        print(f"Error saving sync data: {e}")
        return False

def merge_sync_data(local_data: dict, server_data: dict) -> dict:
    """Merge local and server sync data"""
    merged = {}
    
    # Merge bookmarks
    local_bookmarks = local_data.get("bookmarks", [])
    server_bookmarks = server_data.get("bookmarks", [])
    bookmark_map = {}
    for b in server_bookmarks + local_bookmarks:
        ref = b.get("reference", "")
        if ref not in bookmark_map or b.get("timestamp", "") > bookmark_map[ref].get("timestamp", ""):
            bookmark_map[ref] = b
    merged["bookmarks"] = list(bookmark_map.values())
    
    # Merge highlights
    merged["highlights"] = {}
    server_highlights = server_data.get("highlights", {})
    local_highlights = local_data.get("highlights", {})
    all_chapters = set(server_highlights.keys()) | set(local_highlights.keys())
    for chapter in all_chapters:
        server_verses = set(server_highlights.get(chapter, []))
        local_verses = set(local_highlights.get(chapter, []))
        merged["highlights"][chapter] = list(server_verses | local_verses)
    
    # Merge reading log (union of dates read, deduped and sorted)
    server_log = set(server_data.get("readingLog", []))
    local_log = set(local_data.get("readingLog", []))
    merged["readingLog"] = sorted(server_log | local_log)
    
    # Merge Bible-in-a-Year progress (union completed days, keep the earliest start date)
    server_by = server_data.get("bibleYear") or {}
    local_by = local_data.get("bibleYear") or {}
    merged_completed = set(server_by.get("completed_days", [])) | set(local_by.get("completed_days", []))
    server_start = server_by.get("start_date")
    local_start = local_by.get("start_date")
    if server_start and local_start:
        merged_start = min(server_start, local_start)
    else:
        merged_start = server_start or local_start
    merged["bibleYear"] = {"start_date": merged_start, "completed_days": sorted(merged_completed)}
    
    # Merge progress
    merged["progress"] = {}
    server_progress = server_data.get("progress", {})
    local_progress = local_data.get("progress", {})
    all_progress = set(server_progress.keys()) | set(local_progress.keys())
    for key in all_progress:
        server_val = server_progress.get(key, {})
        local_val = local_progress.get(key, {})
        server_ts = server_val.get("timestamp", "")
        local_ts = local_val.get("timestamp", "")
        merged["progress"][key] = server_val if server_ts > local_ts else local_val
    
    # Merge highlight colors (chapter -> {verse: color}; local wins on conflicts)
    merged["highlightColors"] = {}
    server_colors = server_data.get("highlightColors", {}) or {}
    local_colors = local_data.get("highlightColors", {}) or {}
    for chapter in set(server_colors.keys()) | set(local_colors.keys()):
        colors = dict(server_colors.get(chapter, {}) or {})
        colors.update(local_colors.get(chapter, {}) or {})
        merged["highlightColors"][chapter] = colors

    # Merge highlight labels (chapter -> {verse: {label, text, updated_at}})
    merged["highlightLabels"] = {}
    server_labels = server_data.get("highlightLabels", {}) or {}
    local_labels = local_data.get("highlightLabels", {}) or {}
    for chapter in set(server_labels.keys()) | set(local_labels.keys()):
        s_ch = server_labels.get(chapter, {}) or {}
        l_ch = local_labels.get(chapter, {}) or {}
        labels = {}
        for verse in set(s_ch.keys()) | set(l_ch.keys()):
            s_v = s_ch.get(verse) or {}
            l_v = l_ch.get(verse) or {}
            s_stamp = s_v.get("updated_at") or ""
            l_stamp = l_v.get("updated_at") or ""
            labels[verse] = l_v if l_stamp >= s_stamp else s_v
        merged["highlightLabels"][chapter] = labels

    # Merge memory (memorize) state (reference -> {box, due, last})
    merged["memoryState"] = {}
    server_mem = server_data.get("memoryState", {}) or {}
    local_mem = local_data.get("memoryState", {}) or {}
    for ref in set(server_mem.keys()) | set(local_mem.keys()):
        s_v = server_mem.get(ref) or {}
        l_v = local_mem.get(ref) or {}
        s_stamp = str(s_v.get("last") or "")
        l_stamp = str(l_v.get("last") or "")
        merged["memoryState"][ref] = (l_v or s_v) if l_stamp >= s_stamp else s_v

    # Merge custom reading plans (local definitions win; union of both)
    merged["customPlans"] = {}
    server_custom = server_data.get("customPlans", {}) or {}
    local_custom = local_data.get("customPlans", {}) or {}
    for plan_id in set(server_custom.keys()) | set(local_custom.keys()):
        merged["customPlans"][plan_id] = local_custom.get(plan_id) or server_custom.get(plan_id)

    # Merge notes (dedupe by id; newest updated_at wins)
    note_map = {}
    for n in (server_data.get("notes", []) or []) + (local_data.get("notes", []) or []):
        nid = n.get("id") or n.get("created_at")
        if not nid:
            continue
        n_stamp = n.get("updated_at") or n.get("created_at") or ""
        if nid not in note_map or n_stamp > (note_map[nid].get("updated_at") or note_map[nid].get("created_at") or ""):
            note_map[nid] = n
    merged["notes"] = sorted(note_map.values(), key=lambda n: n.get("created_at") or "")

    # Merge reading-plan progress (union completed days, earliest start date)
    merged["plans"] = {}
    server_plans = server_data.get("plans", {}) or {}
    local_plans = local_data.get("plans", {}) or {}
    for plan_id in set(server_plans.keys()) | set(local_plans.keys()):
        sp = server_plans.get(plan_id, {}) or {}
        lp = local_plans.get(plan_id, {}) or {}
        s_start = sp.get("start_date")
        l_start = lp.get("start_date")
        merged_start = (min(s_start, l_start) if (s_start and l_start) else (s_start or l_start))
        merged["plans"][plan_id] = {
            "start_date": merged_start,
            "completed_days": sorted(set(sp.get("completed_days", []) or []) | set(lp.get("completed_days", []) or []))
        }

    # Merge prayer journal (dedupe by id; newest updated_at wins)
    prayer_map = {}
    for p in (server_data.get("prayers", []) or []) + (local_data.get("prayers", []) or []):
        pid = p.get("id") or p.get("created_at")
        if not pid:
            continue
        p_stamp = p.get("updated_at") or p.get("created_at") or ""
        if pid not in prayer_map or p_stamp > (prayer_map[pid].get("updated_at") or prayer_map[pid].get("created_at") or ""):
            prayer_map[pid] = p
    merged["prayers"] = sorted(prayer_map.values(), key=lambda p: p.get("created_at") or "")

    # Merge quiz stats. Every attempt is a history entry (with a unique id for
    # new ones). The totals are rebuilt from the UNION of both devices'
    # histories, so a quiz taken on the phone and one taken on the laptop both
    # count. `offset` keeps totals that old app versions recorded but whose
    # history entries were trimmed away, so nothing is lost.
    def _merge_quiz_stats(s, l):
        s = s or {}
        l = l or {}

        def _num(v):
            try:
                return float(v or 0)
            except (TypeError, ValueError):
                return 0.0

        def _key(h):
            return h.get("id") or f"{h.get('date', '')}_{h.get('score', '')}_{h.get('total', '')}_{h.get('category', '')}"

        def _offsets(side):
            hist = [h for h in (side.get("history") or []) if isinstance(h, dict)]
            return (
                max(0, int(_num(side.get("attempts"))) - len(hist)),
                max(0, int(_num(side.get("total_correct"))) - int(sum(_num(h.get("score")) for h in hist))),
                max(0, int(_num(side.get("total_answered"))) - int(sum(_num(h.get("total")) for h in hist))),
            )

        history = {}
        for h in (s.get("history") or []) + (l.get("history") or []):
            if isinstance(h, dict):
                history[_key(h)] = h
        hist = sorted(history.values(), key=lambda h: (h.get("date") or "", h.get("ts") or ""))[-3000:]
        so, lo = _offsets(s), _offsets(l)
        off = tuple(max(a_, b_) for a_, b_ in zip(so, lo))
        best = max([_num(s.get("best_percentage")), _num(l.get("best_percentage"))] +
                   [_num(h.get("percentage")) for h in hist])
        return {
            "attempts": off[0] + len(hist),
            "total_correct": off[1] + int(sum(_num(h.get("score")) for h in hist)),
            "total_answered": off[2] + int(sum(_num(h.get("total")) for h in hist)),
            "best_percentage": round(best, 1),
            "history": hist,
        }

    merged["quizStats"] = _merge_quiz_stats(server_data.get("quizStats"), local_data.get("quizStats"))

    # Merge preferred version (local wins if set)
    merged["preferred_version"] = local_data.get("preferred_version") or server_data.get("preferred_version")

    # Merge daily activity (date -> {chapters, minutes}). Devices track
    # independently, so take the max per field to avoid double counting.
    merged["dailyActivity"] = {}
    server_da = server_data.get("dailyActivity", {}) or {}
    local_da = local_data.get("dailyActivity", {}) or {}
    for date_key in set(server_da.keys()) | set(local_da.keys()):
        s_entry = server_da.get(date_key, {}) or {}
        l_entry = local_da.get(date_key, {}) or {}
        merged["dailyActivity"][date_key] = {
            "chapters": max(int(s_entry.get("chapters", 0) or 0), int(l_entry.get("chapters", 0) or 0)),
            "minutes": round(max(float(s_entry.get("minutes", 0) or 0), float(l_entry.get("minutes", 0) or 0)), 1),
        }

    # Per-device reading-time contributions: {date: {deviceId: minutes}}.
    # Each device posts the minutes IT tracked for a day; the server keeps the
    # latest (max) value per device, so re-sending the same value is harmless.
    # The effective minutes for a day is the SUM across devices.
    merged["dailyActivityContrib"] = {}
    server_contrib = server_data.get("dailyActivityContrib", {}) or {}
    local_contrib = local_data.get("dailyActivityContrib", {}) or {}
    for date_key in set(server_contrib.keys()) | set(local_contrib.keys()):
        s_devs = server_contrib.get(date_key, {}) or {}
        l_devs = local_contrib.get(date_key, {}) or {}
        devs = {}
        for dev in set(s_devs.keys()) | set(l_devs.keys()):
            try:
                devs[dev] = round(max(float(s_devs.get(dev, 0) or 0), float(l_devs.get(dev, 0) or 0)), 1)
            except (TypeError, ValueError):
                devs[dev] = 0.0
        merged["dailyActivityContrib"][date_key] = devs

    # Bound the contribution history to ~13 months so files stay small
    cutoff_date = (dt.datetime.now() - dt.timedelta(days=400)).date().isoformat()
    merged["dailyActivityContrib"] = {
        k: v for k, v in merged["dailyActivityContrib"].items() if k >= cutoff_date
    }

    # Same idea for chapters read: each device reports how many chapters IT
    # counted for a day; the day's total is the sum, so chapters read on the
    # phone and on the laptop add up instead of one hiding the other.
    merged["dailyChaptersContrib"] = {}
    server_ch = server_data.get("dailyChaptersContrib", {}) or {}
    local_ch = local_data.get("dailyChaptersContrib", {}) or {}
    for date_key in set(server_ch.keys()) | set(local_ch.keys()):
        s_devs = server_ch.get(date_key, {}) or {}
        l_devs = local_ch.get(date_key, {}) or {}
        devs = {}
        for dev in set(s_devs.keys()) | set(l_devs.keys()):
            try:
                devs[dev] = int(max(float(s_devs.get(dev, 0) or 0), float(l_devs.get(dev, 0) or 0)))
            except (TypeError, ValueError):
                devs[dev] = 0
        merged["dailyChaptersContrib"][date_key] = devs
    merged["dailyChaptersContrib"] = {
        k: v for k, v in merged["dailyChaptersContrib"].items() if k >= cutoff_date
    }

    merged["font_size"] = local_data.get("font_size") or server_data.get("font_size")
    merged["theme"] = local_data.get("theme") or server_data.get("theme")
    # Colour palette: "classic" (cream / dark brown) or "mono" (pure black & white).
    # Anything else is discarded so a bad client can't store junk.
    palette = local_data.get("palette") or server_data.get("palette")
    merged["palette"] = palette if palette in VALID_PALETTES else None

    merged["walk"] = merge_walk(local_data.get("walk"), server_data.get("walk"))

    merged["reader_style"] = local_data.get("reader_style") or server_data.get("reader_style")

    merged["home"] = local_data.get("home") or server_data.get("home")

    mine = merge_mine(local_data.get("mine"), server_data.get("mine"))
    if mine:
        merged["mine"] = mine

    # Never drop data the merge doesn't know about (server_id, rev, last_sync...)
    for k, v in server_data.items():
        merged.setdefault(k, v)

    return merged


def merge_walk(local, server):
    """"Your walk" (a JSON string): the newest path choice wins, and each
    path keeps its furthest progress so no device can move it backwards."""
    def read(raw):
        try:
            data = json.loads(raw)
            done = data.get("done") or {}
            return data.get("path"), {p: max(0, int(done.get(p, 0))) for p in ("new", "deep")}
        except (TypeError, ValueError, AttributeError):
            return None
    a, b = read(local), read(server)
    if not a or not b:
        return local if a else (server if b else None)
    path = a[0] if a[0] in ("new", "deep") else b[0]
    return json.dumps({"path": path, "done": {p: max(a[1][p], b[1][p]) for p in a[1]}})


def merge_mine(local, server):
    """Your own headings and collections (a JSON string). Each entry carries its
    change time "u"; the newest wins, so removals ("x") sync too."""
    def read(raw):
        try:
            data = json.loads(raw)
            return {k: v for k, v in data.items()
                    if isinstance(v, dict) and isinstance(v.get("u"), (int, float))}
        except (TypeError, ValueError, AttributeError):
            return {}
    out = read(server)
    for key, item in read(local).items():
        if key not in out or item["u"] >= out[key]["u"]:
            out[key] = item
    return json.dumps(out, sort_keys=True) if out else None


def _item_key(chapter, verse):
    return f"{chapter}|{verse}"


def apply_sync_delta(server_data: dict, payload: dict) -> dict:
    """Apply one device's v2 sync payload to the server copy.

    payload["add"]  - items the device added or changed since its last sync
                      (the whole local copy when payload["full"] is true)
    payload["del"]  - items the device removed since its last sync
    payload["daily"]- per-device reading time / chapter contributions

    Only changes travel, so a device that has not seen another device's
    deletion yet cannot bring the deleted item back. Returns the new server
    copy (not yet saved).
    """
    add = dict(payload.get("add") or {})
    daily = payload.get("daily") or {}
    add["dailyActivityContrib"] = daily.get("dailyActivityContrib") or {}
    add["dailyChaptersContrib"] = daily.get("dailyChaptersContrib") or {}
    merged = merge_sync_data(add, server_data)

    dele = payload.get("del") or {}

    def _as_list(v):
        return v if isinstance(v, list) else []

    gone = set(str(x) for x in _as_list(dele.get("bookmarks")))
    if gone:
        merged["bookmarks"] = [b for b in merged.get("bookmarks", []) if str(b.get("reference", "")) not in gone]

    gone = set(str(x) for x in _as_list(dele.get("notes")))
    if gone:
        merged["notes"] = [n for n in merged.get("notes", []) if str(n.get("id") or n.get("created_at")) not in gone]

    gone = set(str(x) for x in _as_list(dele.get("prayers")))
    if gone:
        merged["prayers"] = [p for p in merged.get("prayers", []) if str(p.get("id") or p.get("created_at")) not in gone]

    for cat in ("highlights",):
        gone = set(str(x) for x in _as_list(dele.get(cat)))
        if gone:
            out = {}
            for ch, verses in (merged.get(cat) or {}).items():
                kept = [v for v in verses if _item_key(ch, v) not in gone]
                if kept:
                    out[ch] = kept
            merged[cat] = out

    for cat in ("highlightColors", "highlightLabels"):
        gone = set(str(x) for x in _as_list(dele.get(cat)))
        if gone:
            out = {}
            for ch, vmap in (merged.get(cat) or {}).items():
                kept = {v: val for v, val in (vmap or {}).items() if _item_key(ch, v) not in gone}
                if kept:
                    out[ch] = kept
            merged[cat] = out

    for cat in ("memoryState", "customPlans", "progress"):
        gone = set(str(x) for x in _as_list(dele.get(cat)))
        if gone:
            merged[cat] = {k: v for k, v in (merged.get(cat) or {}).items() if str(k) not in gone}

    # A removed custom plan also drops its progress
    for pid in _as_list(dele.get("customPlans")):
        (merged.get("plans") or {}).pop(str(pid), None)

    # Plans: whole plan removed, or individual days un-ticked
    for pid in _as_list(dele.get("plansRemoved")):
        (merged.get("plans") or {}).pop(str(pid), None)
    for pid, days in (dele.get("plans") or {}).items():
        entry = (merged.get("plans") or {}).get(pid)
        if entry and isinstance(days, list):
            gone_days = set(days)
            entry["completed_days"] = [d for d in entry.get("completed_days", []) if d not in gone_days]

    return merged

def _push_subs_file() -> Path:
    return Config.SYNC_DATA_DIR / "push_subscriptions.json"

# One lock for every read-modify-write of the subscriber list, so a person
# subscribing while the daily send is pruning dead endpoints can't be lost.
PUSH_SUBS_LOCK = threading.RLock()

def _load_push_subs() -> list:
    f = _push_subs_file()
    if f.exists():
        try:
            with open(f, 'r', encoding='utf-8') as fh:
                data = json.load(fh)
                return data if isinstance(data, list) else []
        except Exception as e:
            print(f"Error loading push subscriptions: {e}")
    return []

def _save_push_subs(subs: list) -> bool:
    """Write atomically (temp file + rename) so a crash can't leave a half-written file."""
    try:
        target = _push_subs_file()
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".json.tmp")
        with open(tmp, 'w', encoding='utf-8') as fh:
            json.dump(subs, fh)
        os.replace(tmp, target)
        return True
    except Exception as e:
        print(f"Error saving push subscriptions: {e}")
        return False

def effective_daily_activity(data: dict) -> dict:
    """Return dailyActivity with minutes resolved across devices.

    Each device contributes its own tracked minutes for a day
    (dailyActivityContrib: {date: {deviceId: minutes}}). The effective
    minutes for a day is the SUM of all device contributions. Days without
    any contributions fall back to the legacy merged minutes value.
    """
    daily = data.get("dailyActivity", {}) or {}
    contrib = data.get("dailyActivityContrib", {}) or {}
    ch_contrib = data.get("dailyChaptersContrib", {}) or {}
    effective = {}
    for date_key in set(daily.keys()) | set(contrib.keys()) | set(ch_contrib.keys()):
        entry = daily.get(date_key) or {}
        devs = contrib.get(date_key, {}) or {}
        ch_devs = ch_contrib.get(date_key, {}) or {}
        if devs:
            minutes = round(sum(float(v or 0) for v in devs.values()), 1)
        else:
            minutes = round(float(entry.get("minutes", 0) or 0), 1)
        if ch_devs:
            chapters = int(sum(float(v or 0) for v in ch_devs.values()))
        else:
            chapters = int(entry.get("chapters", 0) or 0)
        if minutes or chapters or date_key in daily:
            effective[date_key] = {"chapters": chapters, "minutes": minutes}
    return effective
