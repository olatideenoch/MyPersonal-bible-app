"""What search engines and link previews see: one address per page, titles,
descriptions, and which pages stay out of search results."""
from flask import current_app, request

# Pages built from one person's own notes and progress. Nothing here for a searcher.
PRIVATE_PATHS = (
    "/continue-reading", "/prayer-journal", "/memorize", "/collections", "/my-marks",
    "/search-all", "/keepsake", "/my-bible", "/sermon-notes", "/profile", "/offline", "/moved",
)


def site_url(path: str = "/") -> str:
    return "https://" + current_app.config["SITE_HOST"] + path


def canonical_url() -> str:
    """The one address for this page. Extra parameters (?version=, ?verse=,
    tracking tags) are dropped so they don't count as separate pages."""
    path = request.path
    if path == "/search":  # the same page as home until something is typed
        path = "/"
    if request.endpoint == "reader.books":
        book = (request.view_args or {}).get("book_slug", "").lower()
        path = "/books/" + book
        chapter = request.form.get("chapter") or request.args.get("chapter") or ""
        if chapter.isdigit():
            path += f"?chapter={int(chapter)}"
    return site_url(path)


def init_app(app) -> None:
    @app.context_processor
    def seo_values():
        return {"canonical_url": canonical_url(), "site_url": site_url}

    @app.after_request
    def keep_private_pages_out_of_search(response):
        personal = request.path.startswith(PRIVATE_PATHS)
        search_results = request.path == "/search" and request.values.get("query")
        if personal or search_results:
            response.headers["X-Robots-Tag"] = "noindex, follow"
        return response
