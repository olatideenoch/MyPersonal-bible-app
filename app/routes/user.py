"""Account: Google OAuth, data sync, streaks, Bible-in-a-Year, profile, export."""
import secrets
from app.services.storage import user_lock
from app.services import user_sheet
from flask import Blueprint, jsonify, redirect, render_template, request, send_file, session, url_for

import datetime as dt
import io
import json
from requests_oauthlib import OAuth2Session
from app.bible.plans import BIBLE_YEAR_PLAN, BIBLE_YEAR_TOTAL_DAYS
from app.services.analytics import compute_bible_year_progress, compute_profile_analytics, compute_streak
from app.services.storage import (
    apply_sync_delta,
    effective_daily_activity,
    locked_user_route,
    load_user_sync_data,
    merge_sync_data,
    save_user_sync_data,
)
from app.config import Config

bp = Blueprint('user', __name__)

def _record_reader():
    user = session.get('user') or {}
    if user_sheet.enabled() and user.get('email'):
        session['recorded'] = True
        user_sheet.call_later('signin', user['email'], name=user.get('name'))
    elif user:
        user_sheet.call_later('signin', user.get('email', ''))  # logs why nothing is saved

@bp.before_app_request
def check_signed_in_reader():
    """Signs out old sessions when SESSION_VERSION changes, and records readers
    who were already signed in before the list existed."""
    if 'user' not in session or request.path.startswith('/static/'):
        return
    if Config.SESSION_VERSION and session.get('version') != Config.SESSION_VERSION:
        if request.endpoint != 'user.google_callback':
            session.clear()
    elif user_sheet.enabled() and not session.get('recorded'):
        _record_reader()

@bp.route('/login/google')
def google_login():
    """Initiate Google OAuth"""
    google = OAuth2Session(
        Config.GOOGLE_CLIENT_ID,
        redirect_uri=url_for('user.google_callback', _external=True),
        scope=['openid', 'email', 'profile']
    )
    
    auth_url, state = google.authorization_url(
        Config.GOOGLE_AUTH_URL,
        access_type='offline',
        prompt='select_account'
    )
    
    session['oauth_state'] = state
    return redirect(auth_url)

@bp.route('/login/google/callback')
def google_callback():
    """Handle Google OAuth callback"""
    try:
        google = OAuth2Session(
            Config.GOOGLE_CLIENT_ID,
            state=session.get('oauth_state'),
            redirect_uri=url_for('user.google_callback', _external=True)
        )
        
        token = google.fetch_token(
            Config.GOOGLE_TOKEN_URL,
            client_secret=Config.GOOGLE_CLIENT_SECRET,
            authorization_response=request.url
        )
        
        session.pop('oauth_state', None)
        
        google = OAuth2Session(Config.GOOGLE_CLIENT_ID, token=token)
        user_info = google.get(Config.GOOGLE_USERINFO_URL).json()
        
        session['user'] = {
            'id': user_info['sub'],
            'name': user_info.get('name', user_info.get('email')),
            'email': user_info['email'],
            'picture': user_info.get('picture', '')
        }
        session.permanent = True
        session['version'] = Config.SESSION_VERSION
        _record_reader()
        
        print(f"Login successful: {user_info.get('email')}")
        return redirect(url_for('main.index'))
        
    except Exception as e:
        print(f"Login failed: {e}")
        session.pop('oauth_state', None)
        return redirect(url_for('main.index'))

@bp.route('/logout')
def logout():
    """Logout user"""
    session.pop('user', None)
    return redirect(url_for('main.index'))

def _sync_response(data: dict, today: str = ''):
    """Everything a device needs after a sync: the merged copy plus
    streak / Bible-in-a-Year progress and the cross-device activity totals."""
    out = dict(data)
    out['streak'] = compute_streak(out.get('readingLog', []), today=today)
    out['bibleYearProgress'] = compute_bible_year_progress(out.get('bibleYear', {}))
    # Resolve reading-time minutes / chapters across devices (sum of per-device contributions)
    out['dailyActivity'] = effective_daily_activity(out)
    return out


@bp.route('/api/sync', methods=['POST'])
@locked_user_route
def sync_data():
    """Two protocols share this URL.

    v2 (current app): the device sends only what it added / changed / removed
    since its last sync (`add`, `del`) plus its own reading-time numbers. The
    server applies that to its copy and answers with the full merged copy.
    Because deletions are explicit, removing a note on one device removes it
    everywhere instead of being "restored" by a device that still had it.

    legacy: an older cached page sends its whole local copy; it is merged by
    union as before (nothing is ever lost, but nothing is deleted either).
    """
    if 'user' not in session:
        return jsonify({'error': 'Not authenticated'}), 401

    user_id = session['user']['id']
    data = request.get_json(silent=True)

    if not data:
        return jsonify({'error': 'No data provided'}), 400

    server_data = load_user_sync_data(user_id)

    # The account was erased since this device last synced: it must clear its
    # own copy instead of uploading it again.
    if server_data.get('wiped') and data.get('wiped') != server_data['wiped']:
        return jsonify({'success': False, 'wipe': server_data['wiped']})

    if data.get('sync_v') == 2:
        known_id = data.get('server_id')
        # The device built its delta against a different copy than the one we
        # hold now (server file wiped / first ever sync): ask for everything.
        if not data.get('full') and known_id != server_data.get('server_id'):
            return jsonify({'success': False, 'need_full': True,
                            'server_id': server_data.get('server_id'), 'rev': server_data.get('rev', 0)})
        merged_data = apply_sync_delta(server_data, data)
    else:
        merged_data = merge_sync_data(data, server_data)

    if save_user_sync_data(user_id, merged_data):
        resp = {'success': True, 'message': 'Data synced successfully',
                'server_id': merged_data.get('server_id'), 'rev': merged_data.get('rev', 0)}
        if data.get('sync_v') == 2:
            resp['data'] = _sync_response(merged_data, data.get('today', ''))
        return jsonify(resp)
    else:
        return jsonify({'error': 'Failed to save data'}), 500

@bp.route('/api/user/delete-data', methods=['POST'])
def delete_my_data():
    if 'user' not in session:
        return jsonify({'error': 'Not authenticated'}), 401
    if (request.get_json(silent=True) or {}).get('confirm') != 'DELETE':
        return jsonify({'error': 'Confirmation required'}), 400
    user_id = session['user']['id']
    marker = secrets.token_hex(16)
    with user_lock(user_id):
        if not save_user_sync_data(user_id, {'wiped': marker}):
            return jsonify({'error': 'Failed to delete'}), 500
    if session['user'].get('email'):
        user_sheet.call_later('delete', session['user']['email'])
    return jsonify({'success': True, 'wipe': marker})

@bp.route('/api/sync', methods=['GET'])
def get_sync_data():
    if 'user' not in session:
        return jsonify({'error': 'Not authenticated'}), 401

    user_id = session['user']['id']
    data = load_user_sync_data(user_id)
    # Cheap "has anything changed?" check used by the 1-minute background poll
    if request.args.get('rev_only'):
        return jsonify({'server_id': data.get('server_id'), 'rev': data.get('rev', 0)})
    return jsonify(_sync_response(data, request.args.get('today', '')))

@bp.route('/api/log-reading', methods=['POST'])
@locked_user_route
def log_reading():
    """Record that the user read a chapter today, for streak tracking.
    Lightweight and automatic (called on chapter load) — separate from
    the full bookmarks/highlights sync so it doesn't need a manual Sync Now."""
    if 'user' not in session:
        return jsonify({'authenticated': False}), 401
    
    user_id = session['user']['id']
    # Use the DEVICE's calendar day (server time is UTC and is a day off for
    # users near midnight), falling back to server time for old clients.
    body = request.get_json(silent=True) or {}
    today_str = dt.date.today().isoformat()
    client_day = str(body.get('date') or '')[:10]
    try:
        today_str = dt.date.fromisoformat(client_day).isoformat()
    except ValueError:
        pass

    data = load_user_sync_data(user_id)
    reading_log = set(data.get('readingLog', []))
    reading_log.add(today_str)
    data['readingLog'] = sorted(reading_log)
    
    if not save_user_sync_data(user_id, data):
        return jsonify({'error': 'Failed to save reading log'}), 500
    
    streak = compute_streak(data['readingLog'], today=today_str)
    return jsonify({'success': True, 'streak': streak})

@bp.route('/api/bible-year/plan', methods=['GET'])
def bible_year_plan():
    """Public - the static 365-day reading plan. No auth needed since it's the same for everyone."""
    return jsonify({"days": BIBLE_YEAR_TOTAL_DAYS, "plan": BIBLE_YEAR_PLAN})

@bp.route('/api/bible-year/progress', methods=['GET'])
def bible_year_progress():
    if 'user' not in session:
        return jsonify({'authenticated': False}), 401
    
    user_id = session['user']['id']
    data = load_user_sync_data(user_id)
    progress = compute_bible_year_progress(data.get('bibleYear', {}))
    return jsonify({'authenticated': True, 'progress': progress})

@bp.route('/api/bible-year/start', methods=['POST'])
@locked_user_route
def bible_year_start():
    """Begin (or restart) the Bible-in-a-Year plan from today, clearing any prior progress."""
    if 'user' not in session:
        return jsonify({'authenticated': False}), 401
    
    user_id = session['user']['id']
    data = load_user_sync_data(user_id)
    data['bibleYear'] = {"start_date": dt.date.today().isoformat(), "completed_days": []}
    
    if not save_user_sync_data(user_id, data):
        return jsonify({'error': 'Failed to save'}), 500
    
    progress = compute_bible_year_progress(data['bibleYear'])
    return jsonify({'success': True, 'progress': progress})

@bp.route('/api/bible-year/mark', methods=['POST'])
@locked_user_route
def bible_year_mark():
    """Mark a plan day as read (or unread). Body: {"day": 1, "completed": true}"""
    if 'user' not in session:
        return jsonify({'authenticated': False}), 401
    
    body = request.get_json() or {}
    day = body.get('day')
    completed = body.get('completed', True)
    
    if not isinstance(day, int) or day < 1 or day > BIBLE_YEAR_TOTAL_DAYS:
        return jsonify({'error': f'day must be an integer between 1 and {BIBLE_YEAR_TOTAL_DAYS}'}), 400
    
    user_id = session['user']['id']
    data = load_user_sync_data(user_id)
    bible_year = data.get('bibleYear') or {"start_date": None, "completed_days": []}
    
    if not bible_year.get('start_date'):
        bible_year['start_date'] = dt.date.today().isoformat()
    
    completed_days = set(bible_year.get('completed_days', []))
    if completed:
        completed_days.add(day)
    else:
        completed_days.discard(day)
    bible_year['completed_days'] = sorted(completed_days)
    data['bibleYear'] = bible_year
    
    if not save_user_sync_data(user_id, data):
        return jsonify({'error': 'Failed to save'}), 500
    
    progress = compute_bible_year_progress(bible_year)
    return jsonify({'success': True, 'progress': progress})

@bp.route('/profile')
def user_profile():
    """Renders the user's profile / activity dashboard. Analytics are fetched
    client-side from /api/profile/analytics, matching how sync and Bible-in-a-Year
    data are already fetched client-side elsewhere in the app."""
    user = session.get('user')
    return render_template('user-profile.html', user=user, current_year=dt.datetime.now().year)

@bp.route('/api/profile/analytics', methods=['GET'])
def profile_analytics():
    if 'user' not in session:
        return jsonify({'authenticated': False}), 401

    user_id = session['user']['id']
    data = load_user_sync_data(user_id)
    today_param = request.args.get('today', '')
    analytics = compute_profile_analytics(data, today=today_param)
    return jsonify({'authenticated': True, 'analytics': analytics})

@bp.route('/api/user', methods=['GET'])
def get_user():
    user = session.get('user')
    if user:
        return jsonify({
            'authenticated': True,
            'name': user['name'],
            'email': user['email'],
            'picture': user.get('picture', '')
        })
    return jsonify({'authenticated': False})

@bp.route('/api/email-updates', methods=['GET', 'POST'])
def email_updates():
    """The signed-in reader's own "Email me updates" choice."""
    user = session.get('user')
    if not user:
        return jsonify({'error': 'Sign in first'}), 401
    if request.method == 'GET':
        reply = user_sheet.call('get', user['email'])
    else:
        body = request.get_json(silent=True)  # JSON only: other sites cannot send it
        if not isinstance(body, dict) or not isinstance(body.get('on'), bool):
            return jsonify({'error': 'Bad request'}), 400
        reply = user_sheet.call('updates', user['email'], name=user['name'], on=body['on'])
    if reply is None:
        return jsonify({'error': 'Not available right now'}), 503
    return jsonify({'on': bool(reply.get('updates', request.method == 'POST' and body['on']))})

@bp.route('/api/export', methods=['GET'])
def api_export():
    """Export the signed-in user's data (bookmarks, highlights, notes, prayers) as JSON, Markdown or plain text."""
    if 'user' not in session:
        return jsonify({'authenticated': False}), 401

    user_id = session['user']['id']
    data = load_user_sync_data(user_id)
    fmt = request.args.get('format', 'json').lower()

    bookmarks = data.get('bookmarks', []) or []
    highlights = data.get('highlights', {}) or {}
    highlight_colors = data.get('highlightColors', {}) or {}
    highlight_labels = data.get('highlightLabels', {}) or {}
    notes = data.get('notes', []) or []
    prayers = data.get('prayers', []) or []
    reading_log = data.get('readingLog', []) or []

    # Flatten highlights into references (union of highlighted + labeled verses)
    highlight_refs = []
    all_chapters = set(highlights.keys()) | set(highlight_labels.keys())
    for chapter_key in sorted(all_chapters):
        # chapter_key looks like "John_3"
        parts = chapter_key.rsplit('_', 1)
        book_part = parts[0].replace('_', ' ') if parts else chapter_key
        chapter_part = parts[1] if len(parts) > 1 else ''
        verse_list = set(highlights.get(chapter_key, []) or []) | set((highlight_labels.get(chapter_key) or {}).keys())
        for verse in sorted(verse_list, key=lambda v: int(v) if str(v).isdigit() else 0):
            color = (highlight_colors.get(chapter_key) or {}).get(str(verse), '')
            label = ((highlight_labels.get(chapter_key) or {}).get(str(verse)) or {}).get('label', '')
            ref = f"{book_part} {chapter_part}:{verse}"
            highlight_refs.append({'reference': ref, 'color': color or 'default', 'label': label or ''})

    my_headings, my_collections, my_cover, my_journey = [], {}, {}, []
    study_sheets, sermon_notes, milestones = [], [], []
    link_lines = []
    try:
        for key, item in json.loads(data.get('mine') or '{}').items():
            part = key.split('|')
            if item.get('x'):
                continue
            if part[0] == 's':
                study_sheets.append({k: item.get(k, '') for k in ('book', 'chapter', 'observe', 'interpret', 'apply')})
            elif part[0] == 'n':
                sermon_notes.append({k: item.get(k, '') for k in ('date', 'title', 'speaker', 'text')})
            elif part[0] == 'e':
                milestones.append({k: item.get(k, '') for k in ('date', 'title')})
            elif part[0] == 'cover':
                my_cover = {k: item.get(k, '') for k in ('title', 'owner', 'dedication')}
            elif part[0] == 'j':
                my_journey.append({'day': int(part[1]), 'done': bool(item.get('done')), 'reflection': item.get('text', '')})
            elif part[0] == 'k':
                link_lines.append('Colour %s means: %s' % (part[1], item.get('text', '')))
            elif part[0] == 'r':
                link_lines.append('Ribbon %s: %s' % (part[1], item.get('reference', '')))
            elif part[0] == 'x':
                link_lines.append('Linked: %s and %s' % (item.get('a', ''), item.get('b', '')))
            elif part[0] == 'h':
                my_headings.append({'book': part[1], 'chapter': part[2], 'verse': part[3], 'text': item.get('text', '')})
            elif part[0] == 'c':
                my_collections.setdefault(part[1], []).append(
                    {'reference': item.get('reference', ''), 'text': item.get('text', '')})
    except (ValueError, AttributeError, IndexError):
        pass
    mine_lines = ["%s %s:%s - %s" % (h['book'], h['chapter'], h['verse'], h['text']) for h in my_headings]
    for name, items in my_collections.items():
        mine_lines += ["%s | %s: %s" % (name, i['reference'], i['text']) for i in items]

    mine_lines += link_lines
    if my_cover:
        mine_lines.insert(0, "Cover: %(title)s / %(owner)s / %(dedication)s" % my_cover)
    mine_lines += ["Day %(day)s: %(reflection)s" % d for d in sorted(my_journey, key=lambda d: d['day']) if d['reflection']]

    mine_lines += ["Study %(book)s %(chapter)s: %(observe)s / %(interpret)s / %(apply)s" % x for x in study_sheets]
    mine_lines += ["Sermon %(date)s %(title)s (%(speaker)s): %(text)s" % x for x in sermon_notes]
    mine_lines += ["Milestone %(date)s: %(title)s" % x for x in milestones]

    export_data = {
        'exported_at': dt.datetime.now().isoformat(),
        'exported_by': session['user'].get('email', user_id),
        'bookmarks': bookmarks,
        'highlights': highlight_refs,
        'notes': notes,
        'prayers': prayers,
        'my_headings': my_headings,
        'my_collections': my_collections,
        'my_links': link_lines,
        'my_cover': my_cover,
        'first_30_days': my_journey,
        'study_sheets': study_sheets,
        'sermon_notes': sermon_notes,
        'milestones': milestones,
        'reading_days': sorted(reading_log),
    }

    if fmt == 'json':
        content = json.dumps(export_data, indent=2)
        filename = 'mypersonal-bible-data.json'
        mimetype = 'application/json'
    elif fmt == 'md':
        lines = ["# MyPersonal Bible - Exported Data", "",
                 "_Exported on %s_" % dt.datetime.now().strftime('%B %d, %Y at %H:%M'), "", "## Bookmarks", ""]
        if bookmarks:
            for b in bookmarks:
                lines.append("- **%s** — \"%s\"" % (b.get('reference', ''), b.get('text', '')))
        else:
            lines.append("_No bookmarks saved._")
        lines += ["", "## Highlights", ""]
        if highlight_refs:
            for h in highlight_refs:
                extra = []
                if h.get('color') and h['color'] != 'default':
                    extra.append("color: %s" % h['color'])
                if h.get('label'):
                    extra.append("label: %s" % h['label'])
                suffix = " _(%s)_" % ", ".join(extra) if extra else ""
                lines.append("- %s%s" % (h['reference'], suffix))
        else:
            lines.append("_No highlights saved._")
        lines += ["", "## Notes", ""]
        if notes:
            for n in notes:
                lines.append("### %s (%s)" % (n.get('reference', 'Note'), (n.get('created_at', '') or '')[:10]))
                lines.append("")
                lines.append(n.get('text', ''))
                lines.append("")
        else:
            lines.append("_No notes saved._")
        lines += ["", "## Prayer Journal", ""]
        if prayers:
            for p in prayers:
                status = "✅ Answered" if p.get('answered') else "🙏 Praying"
                lines.append("- %s: %s" % (status, p.get('text', '')))
        else:
            lines.append("_No prayers saved._")
        lines += ["", "## My Headings and Collections", ""] + (["- " + x for x in mine_lines] or ["_None yet._"])
        content = "\n".join(lines)
        filename = 'mypersonal-bible-data.md'
        mimetype = 'text/markdown'
    elif fmt == 'txt':
        lines = ["MYPERSONAL BIBLE - EXPORTED DATA",
                 "Exported on %s" % dt.datetime.now().strftime('%B %d, %Y at %H:%M'), "=" * 50, "", "BOOKMARKS", "-" * 20]
        if bookmarks:
            lines += ["%s: %s" % (b.get('reference', ''), b.get('text', '')) for b in bookmarks]
        else:
            lines.append("(none)")
        lines += ["", "HIGHLIGHTS", "-" * 20]
        if highlight_refs:
            for h in highlight_refs:
                extra = []
                if h.get('color') and h['color'] != 'default':
                    extra.append(h['color'])
                if h.get('label'):
                    extra.append(h['label'])
                suffix = " (%s)" % ", ".join(extra) if extra else ""
                lines.append(h['reference'] + suffix)
        else:
            lines.append("(none)")
        lines += ["", "NOTES", "-" * 20]
        if notes:
            for n in notes:
                lines.append("[%s - %s]" % (n.get('reference', 'Note'), (n.get('created_at', '') or '')[:10]))
                lines.append(n.get('text', ''))
                lines.append("")
        else:
            lines.append("(none)")
        lines += ["", "PRAYERS", "-" * 20]
        if prayers:
            for p in prayers:
                status = "[ANSWERED]" if p.get('answered') else "[PRAYING]"
                lines.append("%s %s" % (status, p.get('text', '')))
        else:
            lines.append("(none)")
        lines += ["", "MY HEADINGS AND COLLECTIONS", "-" * 20] + (mine_lines or ["(none)"])
        content = "\n".join(lines)
        filename = 'mypersonal-bible-data.txt'
        mimetype = 'text/plain'
    else:
        return jsonify({'error': 'format must be one of: json, md, txt'}), 400

    return send_file(
        io.BytesIO(content.encode('utf-8')),
        mimetype=mimetype,
        as_attachment=True,
        download_name=filename
    )

@bp.route('/continue-reading')
def continue_reading_page():
    user = session.get('user')
    return render_template('continue-reading.html', user=user, current_year=dt.datetime.now().year)

@bp.route('/api/clear-progress', methods=['POST'])
@locked_user_route
def api_clear_progress():
    """Clear reading history. Local copy is cleared client-side; this wipes the server copy."""
    if 'user' not in session:
        return jsonify({'authenticated': False}), 401
    user_id = session['user']['id']
    data = load_user_sync_data(user_id)
    data['progress'] = {}
    if not save_user_sync_data(user_id, data):
        return jsonify({'error': 'Failed to save'}), 500
    return jsonify({'success': True})
