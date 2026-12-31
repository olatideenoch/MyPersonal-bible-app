/* My Marks: colour key, topical index and promise book, built from highlights. */
(function () {
  var COLOURS = { yellow: '#ffd54f', green: '#81c784', blue: '#64b5f6', pink: '#f48fb1', purple: '#ba68c8' };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function read(key) { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; } }
  function cap(w) { return w.charAt(0).toUpperCase() + w.slice(1); }
  function meaning(c) { var k = MPBMine.get('k|' + c); return k ? k.text : ''; }
  var version = localStorage.getItem('biblePreferredVersion') || 'en-kjv', cache = {};

  function marks() {
    var lit = read('bibleHighlights'), colours = read('bibleHighlightColors'), labels = read('bibleHighlightLabels'), out = [];
    Object.keys(Object.assign({}, lit, labels)).forEach(function (key) {
      var cut = key.lastIndexOf('_'), book = key.slice(0, cut).replace(/_/g, ' '), chapter = key.slice(cut + 1);
      var verses = (lit[key] || []).map(String).concat(Object.keys(labels[key] || {}));
      verses.filter(function (v, i) { return verses.indexOf(v) === i; }).forEach(function (v) {
        out.push({
          book: book, chapter: chapter, verse: v, reference: book + ' ' + chapter + ':' + v,
          colour: (colours[key] || {})[v] || ((lit[key] || []).map(String).indexOf(v) > -1 ? 'yellow' : ''),
          label: ((labels[key] || {})[v] || {}).label || ''
        });
      });
    });
    return out.sort(function (a, b) { return a.reference.localeCompare(b.reference, undefined, { numeric: true }); });
  }
  function link(m) {
    var a = el('a', 'me-3 d-inline-block', m.reference);
    a.href = '/books/' + m.book.toLowerCase().replace(/ /g, '-') + '?chapter=' + m.chapter + '&verse=' + m.verse;
    return a;
  }
  function chapterText(m) {
    var url = '/api/chapter/' + encodeURIComponent(m.book) + '/' + m.chapter + '?version=' + encodeURIComponent(version);
    cache[url] = cache[url] || fetch(url).then(function (r) { if (!r.ok) throw new Error(); return r.json(); });
    return cache[url];
  }

  function paintKey() {
    var box = document.getElementById('colour-key'); box.textContent = '';
    Object.keys(COLOURS).forEach(function (c) {
      var row = el('label', 'd-flex align-items-center gap-2 mb-2'), dot = el('span'), input = el('input', 'form-control');
      dot.style.cssText = 'width:22px;height:22px;border-radius:50%;flex:none;background:' + COLOURS[c];
      input.type = 'text'; input.maxLength = 40; input.value = meaning(c); input.setAttribute('aria-label', 'Meaning of ' + c);
      input.onchange = function () {
        var text = input.value.trim();
        if (text) MPBMine.set('k|' + c, { text: text }); else MPBMine.del('k|' + c);
        paintLists();
      };
      row.append(dot, input); box.append(row);
    });
  }
  function paintLists() {
    var all = marks(), topics = {}, index = document.getElementById('topic-index'), book = document.getElementById('promises');
    all.forEach(function (m) {
      [m.label && cap(m.label), m.colour && (meaning(m.colour) || cap(m.colour) + ' highlights')].forEach(function (t) {
        if (t) (topics[t] = topics[t] || []).push(m);
      });
    });
    index.textContent = '';
    Object.keys(topics).sort().forEach(function (t) {
      var d = el('details', 'col-verse');
      d.append(el('summary', '', t + ' (' + topics[t].length + ')'));
      topics[t].forEach(function (m) { d.append(link(m)); });
      index.append(d);
    });
    if (!all.length) index.append(el('p', 'text-muted', 'Highlight or label a verse and it will appear here.'));
    book.textContent = '';
    var promises = all.filter(function (m) { return m.label === 'promise' || /promise/i.test(meaning(m.colour)); });
    if (!promises.length) book.append(el('p', 'text-muted', 'Label a verse "Promise", or give a colour that meaning, to start your promise book.'));
    promises.forEach(function (m) {
      var row = el('div', 'col-verse'), text = el('p', '', 'Loading…');
      row.append(link(m), text); book.append(row);
      chapterText(m).then(function (d) {
        var found = d.verses.filter(function (v) { return String(v.verse) === m.verse; })[0];
        text.textContent = found ? found.text : 'Open the chapter to read this verse.';
        if (found && d.substituted) text.textContent += ' (KJV)';
      }).catch(function () { text.textContent = 'Could not load the words. Open the chapter to read it.'; });
    });
  }
  window.addEventListener('mpb:synced', function () { paintKey(); paintLists(); });
  paintKey(); paintLists();
})();
