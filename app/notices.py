"""Which notification is due, and when.

All times are the reader's own local time (their offset is stored with the
subscription; readers we know nothing about are treated as Nigeria, UTC+1).
"""
import datetime as dt

DEFAULT_TZ = 60  # minutes east of UTC


def _msg(key, category, start, hours, title, body, url):
    return {"id": key, "category": category, "start": start,
            "end": start + dt.timedelta(hours=hours), "title": title, "body": body, "url": url}


def announcements(local):
    """Greetings and news around this local time (also shown inside the app)."""
    y, at = local.year, dt.datetime
    out = []
    for year in (y, y + 1):
        out.append(_msg("newyear-%d" % year, "newyear", at(year, 1, 1), 24,
                        "Happy New Year! \U0001F389",
                        "Welcome to %d. \u201cBehold, I make all things new.\u201d Start a full-year Bible plan today." % year,
                        "/plans#year-plans"))
        out.append(_msg("eve-%d" % year, "news", at(year - 1, 12, 31, 18), 5,
                        "A new year starts tonight",
                        "Choose your %d reading plan now, so you are ready on day one." % year,
                        "/plans#year-plans"))
    out.append(_msg("new-home-2027", "news", at(2027, 1, 1, 13), 3 * 24,
                    "We have moved to mypersbible.app",
                    "Same Bible, new address. Tap to see how to update your app and keep your notes.",
                    "/install#whats-new"))
    out.append(_msg("features-year-plans", "news", at(2027, 1, 2, 9), 48,
                    "New: full-year reading plans",
                    "Five plans for 2027, and new reminders you can switch on or off on your Profile page.",
                    "/plans#year-plans"))
    out.append(_msg("good-friday-2027", "news", at(2027, 3, 26, 7), 14, "Good Friday",
                    "Take a quiet moment with John 19 today.", "/books/john?chapter=19"))
    out.append(_msg("easter-2027", "news", at(2027, 3, 28, 6), 16, "He is risen!",
                    "Happy Easter. Read the morning of the resurrection in John 20.", "/books/john?chapter=20"))
    out.append(_msg("christmas-%d" % y, "news", at(y, 12, 25, 7), 14, "Merry Christmas",
                    "Unto us a child is born. Read Luke 2 together today.", "/books/luke?chapter=2"))
    if local.day == 1 and local.month != 1:
        out.append(_msg("month-%s" % local.strftime("%Y-%m"), "news", at(y, local.month, 1, 7), 14,
                        "Happy new month! \U0001F33F",
                        "%s is here. Keep going with your reading plan." % local.strftime("%B"),
                        "/plans"))
    return out


def habits(local, last_read):
    """Regular nudges: the weekly look back on Sunday, the streak reminder on other evenings."""
    day = local.date()
    midnight = dt.datetime.combine(day, dt.time())
    if day.weekday() == 6:
        return [_msg("week-%s" % day, "weekly", midnight.replace(hour=17), 4,
                     "Your week with God",
                     "Look back: what did you read, pray and learn this week?", "/my-bible")]
    if last_read == day.isoformat():
        return []
    return [_msg("streak-%s" % day, "streak", midnight.replace(hour=20), 3,
                 "Keep your streak \U0001F525",
                 "A few verses before the day ends is enough.", "/")]


def local_time(now_utc, tz):
    tz = tz if isinstance(tz, int) and -720 <= tz <= 840 else DEFAULT_TZ
    return now_utc.replace(tzinfo=None) + dt.timedelta(minutes=tz)


def due(sub, now_utc):
    """Messages this subscriber should get now and has not had."""
    local = local_time(now_utc, sub.get("tz"))
    prefs, sent = sub.get("prefs") or {}, sub.get("sent") or {}
    return [m for m in announcements(local) + habits(local, sub.get("last_read"))
            if m["start"] <= local < m["end"] and m["id"] not in sent
            and (m["category"] == "newyear" or prefs.get(m["category"], True))]
