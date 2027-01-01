"""Keeps a list of signed-in readers in a Google Sheet in the owner's Drive.

The Sheet is reached through a small Apps Script web app (see
docs/google-sheet-users.gs). Nothing happens unless SHEET_WEBHOOK_URL and
SHEET_WEBHOOK_SECRET are set, and a Sheet problem never blocks a reader.
"""
import threading

import requests

from app.config import Config


def _log(message: str) -> None:
    print(f"User sheet: {message}", flush=True)  # flush: show in Render's logs at once


def enabled() -> bool:
    return bool(Config.SHEET_WEBHOOK_URL and Config.SHEET_WEBHOOK_SECRET)


def call(action: str, email: str, **fields):
    """Returns the script's JSON reply, or None if it could not be reached."""
    if not enabled():
        _log("not set up: add SHEET_WEBHOOK_URL and SHEET_WEBHOOK_SECRET")
        return None
    try:
        res = requests.post(
            Config.SHEET_WEBHOOK_URL,
            json={"secret": Config.SHEET_WEBHOOK_SECRET, "action": action, "email": email, **fields},
            timeout=15,
        )
    except requests.RequestException as e:
        _log(f"could not reach the script for '{action}': {e.__class__.__name__}")
        return None
    try:
        reply = res.json()
    except ValueError:
        _log(f"'{action}' got a web page back (HTTP {res.status_code}). Check that the URL ends in /exec "
             "and the deployment's 'Who has access' is 'Anyone'")
        return None
    if reply.get("ok"):
        _log(f"'{action}' saved")
        return reply
    _log(f"script refused '{action}': {reply.get('error')} (is SECRET the same in both places?)")
    return None


def call_later(action: str, email: str, **fields) -> None:
    """Same, without making the reader wait."""
    if not enabled():
        _log("not set up: add SHEET_WEBHOOK_URL and SHEET_WEBHOOK_SECRET")
    else:
        threading.Thread(target=call, args=(action, email), kwargs=fields, daemon=True).start()
