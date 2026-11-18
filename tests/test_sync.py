"""Sync protocol v2: deletions, per-device reading contributions, wipe recovery."""
import datetime as dt
import uuid

import pytest


@pytest.fixture()
def auth_client(app):
    """Signed-in client with its own user id, so other tests' data is untouched."""
    c = app.test_client()
    with c.session_transaction() as sess:
        sess["user"] = {"id": "sync-" + uuid.uuid4().hex, "name": "Sync", "email": "s@example.com", "picture": ""}
    return c


def _today():
    return dt.date.today().isoformat()


def _bm(ref):
    return {"id": ref, "reference": ref, "text": "t", "book": "John", "chapter": 3,
            "timestamp": f"{_today()}T10:00:00"}


def _post(c, **kw):
    body = {"sync_v": 2}
    body.update(kw)
    return c.post("/api/sync", json=body).get_json()


def test_first_sync_needs_full_then_succeeds(auth_client):
    r = _post(auth_client, server_id="unknown", add={}, **{"del": {}})
    assert r["need_full"] is True
    r = _post(auth_client, full=True, add={"bookmarks": [_bm("A 1:1")]}, **{"del": {}})
    assert r["success"] and r["server_id"]
    assert [b["reference"] for b in r["data"]["bookmarks"]] == ["A 1:1"]


def test_deletion_does_not_resurrect(auth_client):
    r = _post(auth_client, full=True, add={"bookmarks": [_bm("B 1:1"), _bm("B 1:2")]}, **{"del": {}})
    sid = r["server_id"]
    # device 1 deletes B 1:1
    r = _post(auth_client, server_id=sid, add={}, **{"del": {"bookmarks": ["B 1:1"]}})
    refs = [b["reference"] for b in r["data"]["bookmarks"]]
    assert "B 1:1" not in refs and "B 1:2" in refs
    # device 2 (stale, never saw B 1:1 change) sends an unrelated add
    r = _post(auth_client, server_id=sid, add={"bookmarks": [_bm("B 1:3")]}, **{"del": {}})
    refs = [b["reference"] for b in r["data"]["bookmarks"]]
    assert "B 1:1" not in refs and {"B 1:2", "B 1:3"} <= set(refs)


def test_reading_contributions_sum_across_devices(auth_client):
    r = _post(auth_client, full=True, add={}, **{"del": {}},
              daily={"dailyActivityContrib": {_today(): {"phone": 5}},
                     "dailyChaptersContrib": {_today(): {"phone": 2}}})
    sid = r["server_id"]
    r = _post(auth_client, server_id=sid, add={}, **{"del": {}},
              daily={"dailyActivityContrib": {_today(): {"laptop": 7}},
                     "dailyChaptersContrib": {_today(): {"laptop": 1}}})
    # a repeated, smaller number from the same device never lowers the total
    r = _post(auth_client, server_id=sid, add={}, **{"del": {}},
              daily={"dailyActivityContrib": {_today(): {"laptop": 3}},
                     "dailyChaptersContrib": {}})
    today = r["data"]["dailyActivity"][_today()]
    assert today["minutes"] == 12 and today["chapters"] == 3


def test_legacy_client_union_merges(auth_client):
    auth_client.post("/api/sync", json={"bookmarks": [_bm("L 1:1")]})
    auth_client.post("/api/sync", json={"bookmarks": [_bm("L 1:2")]})
    refs = [b["reference"] for b in auth_client.get("/api/sync").get_json()["bookmarks"]]
    assert {"L 1:1", "L 1:2"} <= set(refs)


def test_rev_only_poll(auth_client):
    auth_client.post("/api/sync", json={"theme": "light"})
    a = auth_client.get("/api/sync?rev_only=1").get_json()
    auth_client.post("/api/sync", json={"theme": "dark"})
    b = auth_client.get("/api/sync?rev_only=1").get_json()
    assert b["rev"] == a["rev"] + 1 and a["server_id"] == b["server_id"]
