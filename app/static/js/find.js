/* One search over what you wrote (on this device) and over Scripture. */
(function () {
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function list(key) { try { var v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function refUrl(ref) {
    var f = ref && window.MPB.parseReference(ref);
    return f ? '/books/' + f.slug + '?chapter=' + f.chapter + (f.verse ? '&verse=' + f.verse : '') : '';
  }
  function row(title, text, href) {
    var d = el('div', 'col-verse'), head = el(href ? 'a' : 'strong', '', title);
    if (href) head.href = href;
    d.append(head, el('p', '', text)); return d;
  }
  function writing() {
    var out = [];
    list('bibleNotes').forEach(function (n) { out.push(['Note on ' + n.reference, n.text, refUrl(n.reference)]); });
    list('biblePrayers').forEach(function (p) { out.push(['Prayer', p.text, '/prayer-journal']); });
    MPBMine.list('').forEach(function (m) {
      var p = m.key.split('|'), at = '/books/' + p[1] + '?chapter=' + p[2];
      if (p[0] === 'h') out.push(['Your heading, ' + p[1] + ' ' + p[2] + ':' + p[3], m.text, at + '&verse=' + p[3]]);
      if (p[0] === 'c') out.push(['Collection "' + p[1] + '": ' + m.reference, m.text, refUrl(m.reference)]);
      if (p[0] === 's') out.push(['Study of ' + m.book + ' ' + m.chapter, [m.observe, m.interpret, m.apply].join(' '), at]);
      if (p[0] === 'n') out.push(['Sermon: ' + (m.title || m.date || ''), [m.speaker, m.text].join(' '), '/sermon-notes']);
      if (p[0] === 'j') out.push(['First 30 Days, day ' + p[1], m.text, '/first-30-days']);
      if (p[0] === 'e') out.push(['Milestone ' + (m.date || ''), m.title, '/my-bible']);
      if (p[0] === 'r') out.push(['Ribbon: ' + p[1], m.reference, refUrl(m.reference)]);
    });
    return out;
  }
  var latest = 0;
  document.getElementById('find').addEventListener('submit', function (e) {
    e.preventDefault();
    var q = document.getElementById('q').value.trim(), needle = q.toLowerCase(), ticket = ++latest;
    if (q.length < 2) return;
    var mine = document.getElementById('mine-results'), bible = document.getElementById('bible-results');
    mine.textContent = '';
    writing().filter(function (r) { return (r[0] + ' ' + (r[1] || '')).toLowerCase().indexOf(needle) > -1; })
      .forEach(function (r) { mine.append(row(r[0], r[1], r[2])); });
    if (!mine.childNodes.length) mine.textContent = 'Nothing you wrote matches.';
    bible.textContent = 'Searching…';
    fetch('/api/search?limit=20&q=' + encodeURIComponent(q)).then(function (res) {
      return res.json().then(function (d) { if (!res.ok && res.status !== 404) throw new Error(); return d; });
    }).then(function (d) {
      if (ticket !== latest) return;
      bible.textContent = '';
      (d.results || []).forEach(function (v) { bible.append(row(v.reference, v.text, refUrl(v.reference))); });
      if (!bible.childNodes.length) bible.textContent = 'No verses found.';
    }).catch(function () { if (ticket === latest) bible.textContent = 'Bible search is not available right now.'; });
  });
})();
