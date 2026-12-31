/* Paragraph layout: tap a verse to get the same tools as verse by verse.
   The bar presses the verse's own (hidden) buttons, so saving works one way only. */
document.addEventListener('DOMContentLoaded', function () {
  var box = document.getElementById('versesContainer');
  if (!box) return;
  var picked = null, passThrough = false;
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function isPara() { return box.dataset.layout === 'para'; }

  var style = document.createElement('style');
  style.textContent =
    '#para-bar{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:1040;width:min(540px,calc(100% - 20px));max-height:60vh;overflow:auto;padding:12px 14px;border-radius:18px;background:var(--card-bg);color:var(--text-primary);border:1px solid var(--accent-primary);box-shadow:0 12px 36px rgba(0,0,0,.28)}' +
    '#para-bar[hidden]{display:none}body.audio-docked #para-bar{bottom:150px}' +
    'body:has(#para-bar:not([hidden])) .toast-notification{bottom:auto;top:80px}' +
    '#para-bar .pb-head,#para-bar .pb-colors{display:flex;align-items:center;gap:10px}' +
    '#para-bar .pb-head strong{margin-right:auto;font-size:1.1rem}' +
    '#para-bar .pb-colors{justify-content:center;flex-wrap:wrap;margin:8px 0 10px}' +
    '#para-bar .pb-color{width:34px;height:34px;border-radius:50%;border:2px solid var(--border-color);color:var(--text-primary);background:transparent;cursor:pointer}' +
    '#para-bar .pb-color[aria-pressed="true"]{box-shadow:0 0 0 3px var(--text-primary)}' +
    '#para-bar .pb-tools{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}' +
    '#para-bar .pb-tool,#para-bar .pb-close{background:transparent;border:1px solid var(--border-color);border-radius:12px;color:var(--text-primary);cursor:pointer}' +
    '#para-bar .pb-tool{display:flex;flex-direction:column;align-items:center;gap:4px;padding:8px 2px;font-size:.85rem}' +
    '#para-bar .pb-tool i{font-size:1.05rem;color:var(--accent-text)}' +
    '#para-bar .pb-tool[aria-pressed="true"]{border-color:var(--accent-primary);background:var(--bg-tertiary)}' +
    '#para-bar .pb-close{width:34px;height:34px}' +
    '#para-bar .pb-extra>*{margin-top:8px;font-size:.95rem;overflow-wrap:anywhere}' +
    '#para-bar .pb-extra a{color:var(--accent-text);margin-right:12px}';
  document.head.append(style);

  var bar = el('div'); bar.id = 'para-bar'; bar.hidden = true;
  bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-label', 'Verse tools');
  var head = el('div', 'pb-head'), title = el('strong'), close = el('button', 'pb-close', '×');
  close.type = 'button'; close.setAttribute('aria-label', 'Close verse tools');
  close.onclick = function () { hide(true); };
  head.append(title, close);
  var colors = el('div', 'pb-colors'), tools = el('div', 'pb-tools'), extra = el('div', 'pb-extra');
  bar.append(head, colors, tools, extra);
  document.body.append(bar);
  // Taps on the bar must not count as "outside" taps for the page's side panels.
  bar.addEventListener('click', function (e) { e.stopPropagation(); });

  // Colour dots copy the highlight toolbar, so the chosen label applies too.
  document.querySelectorAll('.highlight-toolbar .hl-swatch').forEach(function (swatch) {
    var color = swatch.dataset.color, dot = el('button', 'pb-color');
    dot.type = 'button'; dot.dataset.color = color;
    dot.style.background = swatch.style.background;
    dot.setAttribute('aria-label', color ? 'Highlight ' + color : 'Remove highlight');
    if (!color) dot.append(el('i', 'fas fa-eraser'));
    dot.onclick = function () {
      if (!picked) return;
      swatch.click();
      var selection = window.getSelection && window.getSelection();
      if (selection) selection.removeAllRanges();
      passThrough = true; picked.click(); passThrough = false;
      paint();
    };
    colors.append(dot);
  });

  var TOOLS = [
    ['.bookmark-btn', 'Bookmark', 'fa-bookmark', true],
    ['.note-btn', 'Note', 'fa-pen-nib'],
    ['.head-btn', 'Heading', 'fa-heading'],
    ['.list-btn', 'Save', 'fa-folder-plus'],
    ['.share-btn', 'Share', 'fa-share-nodes']
  ];
  TOOLS.forEach(function (t) {
    var b = el('button', 'pb-tool'); b.type = 'button'; b.dataset.tool = t[0];
    b.append(el('i', 'fas ' + t[2]), el('span', '', t[1]));
    b.onclick = function () {
      var real = picked && picked.querySelector(t[0]);
      if (!real) return;
      real.click();
      if (t[3]) paint(); else hide();   // the others open their own window
    };
    tools.append(b);
  });

  function paint() {
    if (!picked) return;
    title.textContent = picked.dataset.reference;
    var current = (picked.className.match(/\bhl-(\w+)/) || [])[1];
    colors.querySelectorAll('.pb-color').forEach(function (d) { d.setAttribute('aria-pressed', d.dataset.color === current); });
    var marked = !!picked.querySelector('.bookmark-btn.bookmarked');
    var mark = tools.querySelector('[data-tool=".bookmark-btn"]');
    mark.setAttribute('aria-pressed', marked);
    mark.lastChild.textContent = marked ? 'Saved ✓' : 'Bookmark';
    // Margin notes, ribbons and cross-references are tucked away in this layout.
    extra.textContent = '';
    if (box.dataset.margins !== 'off') picked.querySelectorAll('.margin-note').forEach(function (n) { extra.append(el('div', 'fst-italic', n.textContent)); });
    picked.querySelectorAll('.ribbon-chip').forEach(function (chip) {
      var a = chip.querySelector('a');
      extra.append(a ? a.cloneNode(true) : el('div', '', chip.firstChild.textContent));
    });
  }

  function show(item) {
    if (picked) picked.classList.remove('para-picked');
    picked = item; item.classList.add('para-picked');
    bar.hidden = false; paint();
  }
  function hide(refocus) {
    if (!picked) return;
    var content = picked.querySelector('.verse-content');
    picked.classList.remove('para-picked'); picked = null; bar.hidden = true;
    if (refocus) content.focus();
  }

  // Capture phase: runs before the verse's own tap-to-highlight handler.
  box.addEventListener('click', function (e) {
    if (!isPara() || passThrough) return;
    var item = e.target.closest('.verse-item');
    if (!item || e.target.closest('.hard-word, button, a')) return;
    e.stopPropagation();
    var selection = window.getSelection && window.getSelection();
    if (selection && !selection.isCollapsed && String(selection).trim()) return;
    if (item === picked) hide(); else show(item);
  }, true);
  box.addEventListener('keydown', function (e) {
    if (!isPara() || (e.key !== 'Enter' && e.key !== ' ') || !e.target.classList.contains('verse-content')) return;
    e.preventDefault();
    show(e.target.closest('.verse-item'));
    colors.querySelector('button').focus();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && picked) hide(true); });
  var tab = document.getElementById('tabCommentary');
  if (tab) tab.addEventListener('click', function () { hide(); });

  function layout() {
    box.querySelectorAll('.verse-content').forEach(function (c) {
      if (isPara()) c.tabIndex = 0; else c.removeAttribute('tabindex');
    });
    if (!isPara()) hide();
  }
  new MutationObserver(layout).observe(box, { attributes: true, attributeFilter: ['data-layout'] });
  layout();
});
