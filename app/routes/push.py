"""Web Push (daily verse reminders) endpoints."""
from flask import Blueprint, jsonify, request

import datetime as dt
import hmac
import json
from concurrent.futures import ThreadPoolExecutor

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
        hour = body.get('hour', old.get('hour', 6))
        hour = hour if isinstance(hour, int) and 0 <= hour <= 23 else 6
        subs = [s for s in every if s.get('endpoint') != endpoint]
        if enabled:
            subs.append({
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


@bp.route('/api/push/send', methods=['GET', 'POST'])
def api_push_send():
    """Send today's verse to every subscribed browser.
    Protected by APP_PUSH_TOKEN (Authorization: Bearer <token>, X-Push-Token,
    or ?token=). Call once a day from a free cron - see
    .github/workflows/daily-verse-reminder.yml."""
    token = _request_token()
    if not Config.APP_PUSH_TOKEN or not hmac.compare_digest(token.encode(), Config.APP_PUSH_TOKEN.encode()):
        return jsonify({'error': 'Not authorized'}), 403

    if not (Config.VAPID_PUBLIC_KEY and Config.VAPID_PRIVATE_KEY):
        return jsonify({'error': 'VAPID keys are not configured (run generate_vapid.py)'}), 500

    subs = _load_push_subs()
    if not subs:
        return jsonify({'sent': 0, 'failed': 0, 'removed': 0, 'message': 'No subscribers yet'})

    # Hourly cron (?scheduled=1): only people whose chosen hour (UTC) has come
    # and who have had nothing today.
    if request.args.get('scheduled'):
        now = dt.datetime.now(dt.timezone.utc)
        today = now.date().isoformat()
        with PUSH_SUBS_LOCK:
            every = _load_push_subs()
            subs = [s for s in every if s.get('hour', 6) <= now.hour and s.get('last_sent') != today]
            for s in subs:
                s['last_sent'] = today
            _save_push_subs(every)
        if not subs:
            return jsonify({'sent': 0, 'failed': 0, 'removed': 0, 'message': 'Nobody is due'})

    try:
        from pywebpush import webpush, WebPushException
    except ImportError:
        return jsonify({'error': 'pywebpush not installed (add it to requirements.txt)'}), 500

    verse = get_daily_verse()
    reference = verse.get('reference', 'Verse of the Day')
    text = clean_text(verse.get('text', ''))[:220]
    payload = json.dumps({
        'title': 'Verse of the Day 📖',
        'body': f"{reference} — \"{text}\"",
        'url': '/',
    })

    def send_one(sub):
        """Returns (status, endpoint). status: 'ok' | 'dead' | 'failed:<code or reason>'."""
        try:
            webpush(
                subscription_info={'endpoint': sub['endpoint'], 'keys': sub['keys']},
                data=payload,
                vapid_private_key=Config.VAPID_PRIVATE_KEY,
                # A NEW dict for every browser: pywebpush writes the push service's
                # origin ("aud") into this dict, so sharing one made every later
                # browser on a different service (Chrome/FCM vs Firefox vs Safari)
                # get rejected with 401/403.
                vapid_claims={"sub": Config.VAPID_SUBJECT},
                ttl=12 * 60 * 60,  # a verse is still welcome if the phone was off for a few hours
                timeout=10,
            )
            return 'ok', sub.get('endpoint')
        except WebPushException as e:
            code = e.response.status_code if getattr(e, 'response', None) is not None else None
            if code in DEAD_STATUS_CODES:
                return 'dead', sub.get('endpoint')
            print(f"Push rejected ({code}): {e}")
            return f'failed:{code or "error"}', sub.get('endpoint')
        except Exception as e:
            print(f"Push error: {e}")
            return 'failed:error', sub.get('endpoint')

    with ThreadPoolExecutor(max_workers=SEND_WORKERS) as pool:
        results = list(pool.map(send_one, [s for s in subs if _valid_subscription(s)]))

    sent = sum(1 for status, _ in results if status == 'ok')
    dead = {endpoint for status, endpoint in results if status == 'dead'}
    failures = {}
    for status, _ in results:
        if status.startswith('failed:'):
            reason = status.split(':', 1)[1]
            failures[reason] = failures.get(reason, 0) + 1

    if dead:
        # Re-read inside the lock so anyone who subscribed during the send is kept
        with PUSH_SUBS_LOCK:
            _save_push_subs([s for s in _load_push_subs() if s.get('endpoint') not in dead])

    return jsonify({
        'sent': sent,
        'failed': sum(failures.values()),
        'removed': len(dead),
        'failure_reasons': failures,   # e.g. {"403": 2} points straight at a VAPID key problem
    })
