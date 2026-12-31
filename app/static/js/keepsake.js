/* A printable year of notes and marked verses, using public-domain text only. */
(function () {
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function read(key, empty) { try { return JSON.parse(localStorage.getItem(key)) || empty; } catch (e) { return empty; } }
  var year = document.getElementById('year'), ver = document.getElementById('ver'), root = document.getElementById('keepsake'), cache = {};
  var notes = read('bibleNotes', []), now = new Date().getFullYear();
  var years = [now].concat(notes.map(function (n) { return new Date(n.created_at).getFullYear(); }).filter(Boolean));
  years.filter(function (y, i) { return years.indexOf(y) === i; }).sort().reverse().forEach(function (y) { year.add(new Option(y, y)); });
  function verse(box, book, chapter, v) {
    var p = el('p', '', 'Loading…'), url = '/api/chapter/' + encodeURIComponent(book) + '/' + chapter + '?version=' + ver.value;
    box.append(p);
    cache[url] = cache[url] || fetch(url).then(function (r) { if (!r.ok) throw new Error(); return r.json(); });
    cache[url].then(function (d) {
      var f = d.verses.filter(function (x) { return String(x.verse) === String(v); })[0];
      p.textContent = f ? f.text + (d.substituted ? ' (KJV)' : '') : '';
    }).catch(function () { p.textContent = '(Words not available offline.)'; });
  }
  function paint() {
    root.textContent = '';
    function card(title) { var c = el('section', 'col-card'); c.append(el('h2', '', title)); root.append(c); return c; }
    var mine = notes.filter(function (n) { return String(new Date(n.created_at).getFullYear()) === year.value; });
    var written = card('My notes of ' + year.value);
    mine.forEach(function (n) { written.append(el('strong', '', n.reference), el('p', '', n.text)); });
    if (!mine.length) written.append(el('p', '', 'No notes from this year.'));
    var marked = card('My marked verses (all years)'), lit = read('bibleHighlights', {});
    Object.keys(lit).sort().forEach(function (key) {
      var cut = key.lastIndexOf('_'), book = key.slice(0, cut).replace(/_/g, ' '), chapter = key.slice(cut + 1);
      lit[key].forEach(function (v) {
        var row = el('div', 'col-verse'); row.append(el('strong', '', book + ' ' + chapter + ':' + v)); marked.append(row);
        verse(row, book, chapter, v);
      });
    });
  }
  year.onchange = ver.onchange = paint;
  document.getElementById('print').onclick = function () { window.print(); };
  paint();
})();
