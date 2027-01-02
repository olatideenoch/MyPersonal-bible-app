"""Site-wide routes: robots.txt, sitemap, health check, offline page, service worker."""
from xml.sax.saxutils import escape

from flask import Blueprint, Response, current_app, jsonify, send_from_directory, url_for

from app.bible.books import BIBLE_BOOKS
from app.seo import site_url

bp = Blueprint("meta", __name__)


@bp.route("/robots.txt")
def robots_txt():
    sitemap_url = url_for("meta.sitemap_xml", _external=True)
    content = f"User-agent: *\nAllow: /\nSitemap: {sitemap_url}\n"
    return Response(content, mimetype="text/plain")


@bp.route("/sitemap.xml")
def sitemap_xml():
    """Public pages only, plus every book and chapter. No lastmod: we have no
    real change dates, and Google ignores ones that are always today."""
    paths = [url_for(endpoint) for endpoint in (
        "main.index", "main.about", "main.contact", "main.install_guide",
        "reader.new_believers", "reader.first_30_days", "reader.compare_page",
        "study.reading_plans_page", "study.bible_in_a_year", "study.devotional_page",
        "study.topics_page", "study.quiz_page",
    )]
    for book in BIBLE_BOOKS:
        paths.append(url_for("reader.books", book_slug=book["slug"]))
        paths.extend(url_for("reader.books", book_slug=book["slug"], chapter=chapter)
                     for chapter in range(1, book["chapters"] + 1))
    xml_urls = "\n".join(f"    <url><loc>{escape(site_url(path))}</loc></url>" for path in paths)
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{xml_urls}\n"
        "</urlset>"
    )
    return Response(xml, mimetype="application/xml")


@bp.route("/favicon.ico")
def favicon():
    return send_from_directory(current_app.static_folder, "favicon.ico", mimetype="image/vnd.microsoft.icon")


# Lets the Android app open SITE_HOST full screen. The fingerprint is that of the
# key that signed app/static/app/MyPersonalBible.apk.
ANDROID_PACKAGE = "com.onrender.mypersonal_bible_app.twa"
ANDROID_CERT_SHA256 = (
    "59:3B:27:FB:54:B1:F5:8E:89:A6:CD:51:73:28:98:A2:"
    "0C:91:00:4E:19:E7:7E:02:FA:99:A7:F3:0E:98:46:A1"
)


@bp.route("/.well-known/assetlinks.json")
def asset_links():
    return jsonify([{
        "relation": ["delegate_permission/common.handle_all_urls"],
        "target": {
            "namespace": "android_app",
            "package_name": ANDROID_PACKAGE,
            "sha256_cert_fingerprints": [ANDROID_CERT_SHA256],
        },
    }])


@bp.route("/health")
def health():
    return jsonify(status="ok"), 200


@bp.route("/sw.js")
def service_worker():
    """Serve the service worker from the site root so it can control the whole
    origin (a worker served from /static/ would be limited to /static/ scope)."""
    response = send_from_directory(current_app.static_folder, "sw.js", mimetype="application/javascript")
    response.headers["Cache-Control"] = "no-cache"
    response.headers["Service-Worker-Allowed"] = "/"
    return response


@bp.route("/offline")
def offline():
    """Shown by the service worker when the user is offline and the page isn't cached."""
    return (
        "<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
        "<title>Offline - MyPersonal Bible</title></head>"
        "<body style='margin:0;font-family:Georgia,serif;background:#1a0f00;color:#f2e8d0;display:flex;align-items:center;"
        "justify-content:center;min-height:100vh;text-align:center;'>"
        "<div style='padding:24px;'><div style='font-size:64px;margin-bottom:16px;'>&#128218;</div>"
        "<h1 style='font-size:1.8rem;margin:0 0 12px;'>You're offline</h1>"
        "<p style='max-width:420px;line-height:1.7;opacity:0.85;margin:0 auto 20px;'>"
        "Chapters you have already read are saved on this device, so you can open them from your history or bookmarks. "
        "Reconnect to the internet to explore the full Bible.</p>"
        "<p style='opacity:0.6;font-size:0.9rem;'>MyPersonal Bible</p></div></body></html>"
    ), 503
