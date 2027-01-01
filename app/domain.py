"""The move to the custom domain.

Visitors to the old Render address are sent to the same page on SITE_HOST.
Saved notes, highlights, plans and settings live in the browser under the OLD
address, so a person arriving there gets a short "moving" page first, which
hands that data to the new address (see templates/moving.html).
"""
from urllib.parse import quote, urlsplit

from flask import Blueprint, abort, current_app, redirect, render_template, request

bp = Blueprint("domain", __name__)

# Still answered on the old address: the reminder workflows (curl does not follow
# redirects), health checks, the service worker and subscription calls of people
# who have not re-subscribed yet, and the Android app's ownership check.
STAY_ON_OLD_HOST = (
    "/api/push/send",
    "/api/push/config",
    "/api/push/subscribe",
    "/health",
    "/sw.js",
    "/.well-known/assetlinks.json",
)
# Never worth a "moving" page: files and machine-read documents
PLAIN_REDIRECT = ("/static/", "/api/", "/robots.txt", "/sitemap.xml")
MAX_MOVE_BYTES = 8 * 1024 * 1024


def force_https_on_site_host(wsgi_app, host):
    """Render ends HTTPS at its proxy, so the app would otherwise build http://
    links (canonical tags, sitemap, the Google sign-in return address)."""
    def wrapped(environ, start_response):
        if environ.get("HTTP_HOST", "").lower() == host:
            environ["wsgi.url_scheme"] = "https"
        return wsgi_app(environ, start_response)
    return wrapped


@bp.before_app_request
def send_old_host_to_site():
    if request.host.lower() not in current_app.config["OLD_HOSTS"] or request.path in STAY_ON_OLD_HOST:
        return None

    site = "https://" + current_app.config["SITE_HOST"]
    target = site + quote(request.path)
    if request.query_string:
        target += "?" + request.query_string.decode("latin-1")

    # Only a real browser opening a page gets the moving page; search engines,
    # link previews and curl get an ordinary permanent redirect.
    if (request.method == "GET"
            and request.headers.get("Sec-Fetch-Mode") == "navigate"
            and not request.path.startswith(PLAIN_REDIRECT)):
        page = render_template("moving.html", site=site, target=target)
        return page, 200, {"Cache-Control": "no-store"}
    return redirect(target, code=301 if request.method in ("GET", "HEAD") else 308)


@bp.route("/moved", methods=["POST"])
def receive_moved_data():
    """Runs on the new address. Accepts the browser data posted by moving.html,
    and only from the old address, so no other website can plant data."""
    allowed = {"https://" + host for host in current_app.config["OLD_HOSTS"]}
    origin = request.headers.get("Origin")
    if origin in (None, "null"):  # some browsers and privacy tools hide it
        parts = urlsplit(request.headers.get("Referer", ""))
        origin = f"{parts.scheme}://{parts.netloc}"
    if (request.content_length or 0) > MAX_MOVE_BYTES:
        abort(413)
    request.max_form_memory_size = MAX_MOVE_BYTES
    path = request.form.get("next", "/")
    if not path.startswith("/") or path.startswith("//") or "\\" in path:
        path = "/"
    if origin not in allowed:
        # Take nothing, but never strand a reader on an error page. Their data
        # stays at the old address and is offered again on the next visit there.
        current_app.logger.warning("Move refused: Origin=%r Referer=%r",
                                   request.headers.get("Origin"), request.headers.get("Referer"))
        return redirect(path, code=303)
    page = render_template("moved.html", payload=request.form.get("data", "{}"), next_path=path,
                           old_push=request.form.get("old_push", ""))
    return page, 200, {"Cache-Control": "no-store"}
