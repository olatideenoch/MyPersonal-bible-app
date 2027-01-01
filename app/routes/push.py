"""Web Push (daily verse reminders) endpoints."""
from flask import Blueprint, jsonify, request

import datetime as dt
import hmac
import json
from concurrent.futures import ThreadPoolExecutor

from app import notices
from app.services.daily_verse import get_daily_verse
from app.services.storage import _load_push_subs, _save_push_subs, PUSH_SUBS_LOCK
from app.utils import clean_text
from app.config import Config

bp = Blueprint('push', __name__)

# Push services (FCM, Mozilla, Apple, Edge) answer these when a subscription is gone for good
DEAD_STATUS_CODES = (404, 410)
# How many browsers we talk to at once during the daily send
SEND_WORKERS = 8


def _valid_subscription(sub) -> bool:
    """A usable browser subscription has an https endpoint and both encryption keys."""
    if not isinstance(sub, dict):
        return False
    endpoint = sub.get('endpoint')
    keys = sub.get('keys') or {}
    return (
        isinstance(endpoint, str)
        and endpoint.startswith('https://')
        and bool(keys.get('p256dh'))
        and bool(keys.get('auth'))
    )


def _request_token() -> str:
    """Accept the secret from a header (preferred - it stays out of server logs),
    the JSON body, or the ?token= query string (kept for existing cron jobs)."""
    auth = request.headers.get('Authorization', '')
    if auth.lower().startswith('bearer '):
        return auth[7:].strip()
    header_token = request.headers.get('X-Push-Token', '').strip()
    if header_token:
        return header_token
    return (request.args.get('token', '') or (request.get_json(silent=True) or {}).get('token', '') or '').strip()


@bp.route('/api/push/config', methods=['GET'])
def api_push_config():
    """Public - tells the browser whether push reminders are configured."""
    return jsonify({
        'available': bool(Config.VAPID_PUBLIC_KEY and Config.VAPID_PRIVATE_KEY),
        'public_key': Config.VAPID_PUBLIC_KEY or '',
    })


@bp.route('/api/push/subscribe', methods=['POST'])
def api_push_subscribe():
    """Store or remove a browser push subscription (safe to call repeatedly).
    Body: {"subscription": {...}, "enabled": true|false}"""
    body = request.get_json(silent=True) or {}
    sub = body.get('subscription')
    enabled = bool(body.get('enabled', True))

    if not isinstance(sub, dict) or not sub.get('endpoint'):
        return jsonify({'error': 'Missing subscription'}), 400
    if enabled and not _valid_subscription(sub):
        return jsonify({'error': 'Invalid subscription'}), 400

    endpoint = sub.get('endpoint')
    with PUSH_SUBS_LOCK:
        every = _load_push_subs()
        old = next((s for s in every if s.get('endpoint') == endpoint), {})
        # The same phone, subscribed earlier at the old web address: take over its
        # settings and sent log so nothing arrives twice
        replaces = body.get('replaces')
        if enabled and isinstance(replaces, str) and replaces != endpoint:
            old = old or next((s for s in every if s.get('endpoint') == replaces), {})
            every = [s for s in every if s.get('endpoint') != replaces]
        hour = body.get('hour', old.get('hour', 6))
        hour = hour if isinstance(hour, int) and 0 <= hour <= 23 else 6
        subs = [s for s in every if s.get('endpoint') != endpoint]
        if enabled:
            tz = body.get('tz', old.get('tz'))
            tz = tz if type(tz) is int and -720 <= tz <= 840 else None
            prefs = body.get('prefs')
            prefs = ({k: bool(prefs[k]) for k in ('streak', 'weekly', 'news') if k in prefs}
                     if isinstance(prefs, dict) else old.get('prefs', {}))
            last_read = body.get('last_read') or old.get('last_read')
            subs.append({
                'tz': tz,
                'prefs': prefs,
                'last_read': last_read if isinstance(last_read, str) and len(last_read) == 10 else None,
                'sent': old.get('sent', {}),
                'endpoint': endpoint,
                'hour': hour,
                'last_sent': old.get('last_sent'),
                'keys': {'p256dh': sub['keys']['p256dh'], 'auth': sub['keys']['auth']},
                'expirationTime': sub.get('expirationTime'),
                'subscribed_at': dt.datetime.now().isoformat(),
            })
        if not _save_push_subs(subs):
            return jsonify({'error': 'Failed to save subscription'}), 500
    return jsonify({'success': True, 'enabled': enabled, 'total': len(subs)})


def _deliver(jobs):
    """Send [(subscription, message, ttl_seconds)] and return [(status, subscription, message)].
    status: 'ok' | 'dead' | 'failed:<code or reason>'."""
    from pywebpush import webpush, WebPushException

    def send_one(job):
        sub, message, ttl = job
        try:
            webpush(
                subscription_info={'endpoint': sub['endpoint'], 'keys': sub['keys']},
                data=json.dumps({k: message[k] for k in ('title', 'body', 'url', 'tag')}),
                vapid_private_key=Config.VAPID_PRIVATE_KEY,
                # A NEW dict for every browser: pywebpush writes the push service's
                # origin ("aud") into this dict, so sharing one made every later
                # browser on a different service get rejected with 401/403.
                vapid_claims={"sub": Config.VAPID_SUBJECT},
                ttl=ttl,
                headers={'Urgency': 'high'},  # wake sleeping phones
                timeout=10,
            )
            return 'ok', sub, message
        except WebPushException as e:
            code = e.response.status_code if getattr(e, 'response', None) is not None else None
            if code in DEAD_STATUS_CODES:
                return 'dead', sub, message
            print(f"Push rejected ({code}): {e}")
            return f'failed:{code or "error"}', sub, message
        except Exception as e:
            print(f"Push error: {e}")
            return 'failed:error', sub, message

    with ThreadPoolExecutor(max_workers=SEND_WORKERS) as pool:
        return list(pool.map(send_one, [j for j in jobs if _valid_subscription(j[0])]))


def _now():
    return dt.datetime.now(dt.timezone.utc)


@bp.route('/api/push/send', methods=['GET', 'POST'])
def api_push_send():
    """Send notifications. Protected by APP_PUSH_TOKEN (Authorization: Bearer <token>,
    X-Push-Token, or ?token=).

    ?scheduled=1   hourly cron: the daily verse at each reader's hour, plus any
                   greeting or reminder that is due
    ?only=notices  greetings and reminders only (used at New Year's midnight)
    ?dry_run=1     send nothing; report how many readers would receive something
    (no flags)     today's verse to everybody now
    """
    token = _request_token()
    if not Config.APP_PUSH_TOKEN or not hmac.compare_digest(token.encode(), Config.APP_PUSH_TOKEN.encode()):
        return jsonify({'error': 'Not authorized'}), 403

    if not (Config.VAPID_PUBLIC_KEY and Config.VAPID_PRIVATE_KEY):
        return jsonify({'error': 'VAPID keys are not configured (run generate_vapid.py)'}), 500

    notices_only = request.args.get('only') == 'notices'
    scheduled = bool(request.args.get('scheduled')) or notices_only
    now = _now()

    if request.args.get('dry_run'):
        every = _load_push_subs()
        return jsonify({'subscribers': len(every),
                        'notices_due': sum(1 for s in every if notices.due(s, now))})

    try:
        import pywebpush  # noqa: F401
    except ImportError:
        return jsonify({'error': 'pywebpush not installed (add it to requirements.txt)'}), 500

    jobs = []
    with PUSH_SUBS_LOCK:
        every = _load_push_subs()
        if not every:
            return jsonify({'sent': 0, 'failed': 0, 'removed': 0, 'message': 'No subscribers yet'})

        verse_subs = [] if notices_only else every
        if scheduled and not notices_only:
            today = now.date().isoformat()
            verse_subs = [s for s in every if s.get('hour', 6) <= now.hour and s.get('last_sent') != today]
            for s in verse_subs:
                s['last_sent'] = today
        if verse_subs:
            verse = get_daily_verse()
            message = {
                'title': 'Verse of the Day \U0001F4D6',
                'body': '%s \u2014 "%s"' % (verse.get('reference', 'Verse of the Day'),
                                            clean_text(verse.get('text', ''))[:220]),
                'url': '/', 'tag': 'daily-verse', 'id': None,
            }
            # a verse is still welcome if the phone was off for a few hours
            jobs += [(s, message, 12 * 60 * 60) for s in verse_subs]

        if scheduled:
            for s in every:
                for m in notices.due(s, now):
                    # claimed before sending so two overlapping runs cannot send it twice
                    sent_log = s.setdefault('sent', {})
                    sent_log[m['id']] = now.date().isoformat()
                    for old_key in list(sent_log)[:-40]:
                        del sent_log[old_key]
                    left = (m['end'] - notices.local_time(now, s.get('tz'))).total_seconds()
                    jobs.append((s, dict(m, tag=m['id']), max(60, int(left))))
        if scheduled:
            _save_push_subs(every)

    if not jobs:
        return jsonify({'sent': 0, 'failed': 0, 'removed': 0, 'message': 'Nobody is due'})

    results = _deliver(jobs)
    sent = sum(1 for status, _, _ in results if status == 'ok')
    dead = {sub['endpoint'] for status, sub, _ in results if status == 'dead'}
    failures, retry = {}, {}
    for status, sub, message in results:
        if status.startswith('failed:'):
            reason = status.split(':', 1)[1]
            failures[reason] = failures.get(reason, 0) + 1
            if message['id']:
                retry.setdefault(sub['endpoint'], []).append(message['id'])

    if dead or retry:
        # Re-read inside the lock so anyone who subscribed during the send is kept
        with PUSH_SUBS_LOCK:
            keep = [s for s in _load_push_subs() if s.get('endpoint') not in dead]
            for s in keep:
                for key in retry.get(s.get('endpoint'), []):
                    s.get('sent', {}).pop(key, None)  # try again on the next run
            _save_push_subs(keep)

    return jsonify({
        'sent': sent,
        'failed': sum(failures.values()),
        'removed': len(dead),
        'failure_reasons': failures,   # e.g. {"403": 2} points straight at a VAPID key problem
    })


@bp.route('/api/notices', methods=['GET'])
def api_notices():
    """Public - greetings and news to show inside the app, including ones starting within a day."""
    local = notices.local_time(_now(), request.args.get('tz', type=int))
    return jsonify({'notices': [{
        'id': m['id'], 'title': m['title'], 'body': m['body'], 'url': m['url'],
        'starts_in': max(0, int((m['start'] - local).total_seconds())),
        'ends_in': int((m['end'] - local).total_seconds()),
    } for m in notices.announcements(local)
        if local < m['end'] and m['start'] - local <= dt.timedelta(days=1)]})
