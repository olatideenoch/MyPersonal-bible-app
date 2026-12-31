(function () {
  var $ = function (id) { return document.getElementById(id); };
  var input = $('ss-input'), box = $('ss-results'), status = $('ss-status'), more = $('ss-more');
  var shown = 0, ticket = 0;
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function recent() { try { return JSON.parse(localStorage.getItem('bibleRecentSearches')) || []; } catch (e) { return []; } }
  function chips() {
    var bar = $('ss-chips'), list = recent();
    bar.textContent = '';
    (list.length ? list : ['love', 'peace', 'fear not', 'faith', 'hope', 'forgive']).forEach(function (q) {
      var b = el('button', '', q); b.type = 'button';
      b.onclick = function () { input.value = q; run(false); };
      bar.append(b);
    });
    if (list.length) {
      var c = el('button', '', 'Clear recent'); c.type = 'button';
      c.onclick = function () { localStorage.removeItem('bibleRecentSearches'); chips(); };
      bar.append(c);
    }
  }
  function highlight(p, text, terms) {
    var safe = terms.filter(Boolean).map(function (t) { return t.split(' ').join('\\W+'); });
    if (!safe.length) { p.textContent = text; return; }
    text.split(new RegExp('\\b((?:' + safe.join('|') + ')\\w*)', 'i' + 'g')).forEach(function (part, i) {
      p.append(i % 2 ? el('mark', '', part) : document.createTextNode(part));
    });
  }
  function card(v, terms) {
    var col = el('div', 'col-12 col-md-6 col-lg-4'), c = el('div', 'card ss-card p-3 h-100');
    var p = el('p', 'verse-text'), foot = el('div', 'd-flex justify-content-between align-items-center mt-auto');
    highlight(p, v.text, terms);
    var link = el('a', '', v.reference);
    link.href = '/books/' + v.slug + '?chapter=' + v.chapter + '&verse=' + v.verse;
    var copy = el('button', 'btn btn-sm btn-outline-secondary', 'Copy'); copy.type = 'button';
    copy.setAttribute('aria-label', 'Copy ' + v.reference);
    copy.onclick = function () {
      navigator.clipboard.writeText(v.text + ' (' + v.reference + ')').then(function () { copy.textContent = 'Copied'; });
    };
    foot.append(link, copy); c.append(p, foot); col.append(c); return col;
  }
  function run(append) {
    var q = input.value.trim(), mine = ++ticket;
    if (!q) return;
    if (!append) { shown = 0; box.textContent = ''; }
    more.hidden = true; status.textContent = 'Searching…';
    var ref = !append && window.MPB && window.MPB.parseReference(q);
    var params = new URLSearchParams({ q: q, version: $('ss-version').value, scope: $('ss-scope').value, sort: $('ss-sort').value, limit: 12, offset: shown });
    fetch('/api/search?' + params).then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).then(function (d) {
      if (mine !== ticket) return;
      d.results.forEach(function (v) { box.append(card(v, d.terms)); });
      shown += d.results.length;
      status.textContent = d.total ? (d.partial ? 'No verse has all your words. ' : '') + 'Showing ' + shown + ' of ' + d.total + (d.total === 1 ? ' verse' : ' verses') : 'No verses found. Try fewer words or search the whole Bible.';
      if (ref) {
        var go = el('a', 'd-block fw-bold mt-1', 'Open ' + q + ' in the reader');
        go.href = '/books/' + ref.slug + '?chapter=' + (ref.chapter || 1) + (ref.verse ? '&verse=' + ref.verse : '');
        if (!d.total) status.textContent = '';
        status.append(go);
      }
      more.hidden = shown >= d.total;
      if (!append) {
        localStorage.setItem('bibleRecentSearches', JSON.stringify([q].concat(recent().filter(function (x) { return x !== q; })).slice(0, 6)));
        chips();
      }
    }).catch(function () {
      if (mine === ticket) status.textContent = 'Search could not load. Check your connection and try again.';
    });
  }
  $('ss-form').addEventListener('submit', function (e) { e.preventDefault(); run(false); });
  ['ss-version', 'ss-scope', 'ss-sort'].forEach(function (id) { $(id).addEventListener('change', function () { run(false); }); });
  more.onclick = function () { run(true); };
  chips();
  if (input.value.trim()) run(false);
})();
