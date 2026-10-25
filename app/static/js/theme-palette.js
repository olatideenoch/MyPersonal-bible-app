/* ============================================================
   MyPersonal Bible - Colour palette (theme style)
   ------------------------------------------------------------
   Two independent choices:
     1. Mode    -> light / dark          (data-theme, existing toggle)
     2. Palette -> classic / mono        (data-palette, this file)

   classic = cream (light) + dark brown (dark)   <- default
   mono    = soft white (light) + soft charcoal (dark)

   This file is loaded synchronously in <head> on every page so the
   palette is applied before first paint (no flash of the wrong colours).
   ============================================================ */
(function () {
    'use strict';

    var KEY = 'bibleAppPalette';
    var VALID = { classic: true, mono: true };
    var root = document.documentElement;

    // Colour of the browser / status bar (PWA theme-color meta tag)
    var BAR_COLORS = {
        classic: { light: '#3d2205', dark: '#3d2205' },
        mono: { light: '#fafafa', dark: '#121212' }
    };

    function stored() {
        try {
            var p = localStorage.getItem(KEY);
            return VALID[p] ? p : null;
        } catch (e) {
            return null;
        }
    }

    function get() {
        return stored() || 'classic';
    }

    function updateBar(palette) {
        var meta = document.querySelector('meta[name="theme-color"]');
        if (!meta) return;
        var mode = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
        meta.setAttribute('content', BAR_COLORS[palette][mode]);
    }

    function apply(palette) {
        if (!VALID[palette]) palette = 'classic';
        if (palette === 'mono') {
            root.setAttribute('data-palette', 'mono');
        } else {
            root.removeAttribute('data-palette');
        }
        updateBar(palette);
        return palette;
    }

    // Save + apply + tell the rest of the page (charts etc. can redraw)
    function set(palette) {
        if (!VALID[palette]) return get();
        try { localStorage.setItem(KEY, palette); } catch (e) { /* private mode */ }
        apply(palette);
        try {
            window.dispatchEvent(new CustomEvent('mpb:palettechange', { detail: { palette: palette } }));
        } catch (e) { /* very old browsers */ }
        return palette;
    }

    window.MPBPalette = { get: get, set: set, apply: apply, key: KEY };

    // 1) apply immediately (before paint)
    apply(get());

    // 2) once the <meta theme-color> exists, and whenever light/dark flips,
    //    keep the browser bar colour in sync
    function refreshBar() { updateBar(get()); }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', refreshBar);
    } else {
        refreshBar();
    }
    try {
        new MutationObserver(refreshBar).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    } catch (e) { /* ignore */ }

    // 3) keep several open tabs in step
    window.addEventListener('storage', function (e) {
        if (e.key === KEY) apply(get());
    });
})();
