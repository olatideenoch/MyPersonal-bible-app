"""Keeps a list of signed-in readers in a Google Sheet in the owner's Drive.

The Sheet is reached through a small Apps Script web app (see
docs/google-sheet-users.gs). Nothing happens unless SHEET_WEBHOOK_URL and
SHEET_WEBHOOK_SECRET are set, and a Sheet problem never blocks a reader.
"""
import threading

import requests

from app.config import Config


def enabled() -> bool:
    return bool(Config.SHEET_WEBHOOK_URL and Config.SHEET_WEBHOOK_SECRET)


def call(action: str, email: str, **fields):
    """Returns the script's JSON reply, or None if it could not be reached."""
    if not enabled():
        return None
    try:
        res = requests.post(
            Config.SHEET_WEBHOOK_URL,
            json={"secret": Config.SHEET_WEBHOOK_SECRET, "action": action, "email": email, **fields},
            timeout=15,
        )
        reply = res.json()
        if reply.get("ok"):
            return reply
        print(f"User sheet refused '{action}': {reply.get('error')}")
    except (requests.RequestException, ValueError) as e:
        print(f"User sheet unreachable for '{action}': {e.__class__.__name__}")
    return None


def call_later(action: str, email: str, **fields) -> None:
    """Same, without making the reader wait."""
    if enabled():
        threading.Thread(target=call, args=(action, email), kwargs=fields, daemon=True).start()
