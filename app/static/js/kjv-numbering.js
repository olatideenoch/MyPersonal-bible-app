/* One-time move of saved marks to standard KJV verse numbers.
   The bundled KJV used to split four verses that should be one:
     1 Samuel 20:42-43 -> 20:42        1 Kings 22:43-44 -> 22:43 (45-54 move down one)
     3 John 1:14-15    -> 1:14         Revelation 12:18 -> 13:1
   Runs before the page reads anything, so the usual sync carries the change. */
(function () {
  var DONE = 'pref|kjvnum';
  var BOOKS = { '1 Samuel': '1-samuel', '1 Kings': '1-kings', '3 John': '3-john', 'Revelation': 'revelation' };
  // How each moved verse used to begin, to recognise saved KJV text.
  var OLD = {
    '1 Samuel|20|43': 'And he arose and departed', '3 John|1|15': 'Peace be to thee',
    'Revelation|12|18': 'And I stood upon the sand', '1 Kings|22|44': 'Nevertheless the high places',
    '1 Kings|22|45': 'And Jehoshaphat made peace', '1 Kings|22|46': 'Now the rest of the acts',
    '1 Kings|22|47': 'And the remnant of the sodomites', '1 Kings|22|48': 'There was then no king',
    '1 Kings|22|49': 'Jehoshaphat made ships', '1 Kings|22|50': 'Then said Ahaziah',
    '1 Kings|22|51': 'And Jehoshaphat slept', '1 Kings|22|52': 'Ahaziah the son of Ahab',
    '1 Kings|22|53': 'And he did evil', '1 Kings|22|54': 'For he served Baal'
  };
  // The words each old number of 1 Kings 22 stood for, to show when we have to ask.
  var SAYS = {
      "44": "Nevertheless the high places were not taken away; for the people offered and burnt incense yet in the high places.",
      "45": "And Jehoshaphat made peace with the king of Israel.",
      "46": "Now the rest of the acts of Jehoshaphat, and his might that he shewed, and how he warred, are they not written in the book of the chronicles of the kings of Judah?",
      "47": "And the remnant of the sodomites, which remained in the days of his father Asa, he took out of the land.",
      "48": "There was then no king in Edom: a deputy was king.",
      "49": "Jehoshaphat made ships of Tharshish to go to Ophir for gold: but they went not; for the ships were broken at Eziongeber.",
      "50": "Then said Ahaziah the son of Ahab unto Jehoshaphat, Let my servants go with thy servants in the ships. But Jehoshaphat would not.",
      "51": "And Jehoshaphat slept with his fathers, and was buried with his fathers in the city of David his father: and Jehoram his son reigned in his stead.",
      "52": "Ahaziah the son of Ahab began to reign over Israel in Samaria the seventeenth year of Jehoshaphat king of Judah, and reigned two years over Israel.",
      "53": "And he did evil in the sight of the LORD, and walked in the way of his father, and in the way of his mother, and in the way of Jeroboam the son of Nebat, who made Israel to sin:",
      "54": "For he served Baal, and worshipped him, and provoked to anger the LORD God of Israel, according to all that his father had done."
  };
  function read(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (e) { return fallback; } }
  function write(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
  function letters(s) { return String(s || '').toLowerCase().replace(/[^a-z]/g, ''); }

  /* Moves the marks. A mark on 1 Kings 22:44-53 with no saved text could be either
     numbering; if any is unanswered, nothing is changed and their numbers are returned.
     answers: { '1 Kings|22|45': true (old KJV words) or false (leave it) } */
  function migrate(answers) {
  var unsure = {};
  try {
    var mine = read('bibleMine', {});
    if (mine[DONE]) return;
    var highlights = read('bibleHighlights', {}), colors = read('bibleHighlightColors', {}),
        labels = read('bibleHighlightLabels', {}), bookmarks = read('bibleBookmarks', []), notes = read('bibleNotes', []);
    // Nothing saved yet (perhaps not signed in yet): look again next time.
    if (!bookmarks.length && !notes.length && !Object.keys(highlights).length && !Object.keys(mine).length) return;
    var preferred = localStorage.getItem('biblePreferredVersion') || 'en-kjv';

    // Saved text tells us which translation a mark was made in.
    var seen = {};
    Object.keys(answers).forEach(function (place) { seen[place] = answers[place]; });
    function learn(place, text) {
      if (OLD[place] && text && !(place in answers)) seen[place] = seen[place] || letters(text).indexOf(letters(OLD[place])) === 0;
    }
    function parse(reference) {
      var m = String(reference || '').match(/^(1 Samuel|1 Kings|3 John|Revelation) (\d+):(\d+)$/);
      return m ? [m[1], +m[2], +m[3]] : null;
    }
    bookmarks.forEach(function (b) { var p = parse(b.reference); if (p) learn(p.join('|'), b.text); });
    Object.keys(labels).forEach(function (key) {
      Object.keys(labels[key]).forEach(function (v) { learn(key.replace('_', '|') + '|' + v, labels[key][v].text); });
    });
    Object.keys(mine).forEach(function (k) {
      var p = parse(mine[k].reference);
      if (k.indexOf('c|') === 0 && p) learn(p.join('|'), mine[k].text);
    });

    // The new place for [book, chapter, verse], or null if it stays.
    function move(book, chapter, verse) {
      var to = null;
      if (book === '1 Samuel' && chapter === 20 && verse === 43) to = [book, 20, 42];
      if (book === '1 Kings' && chapter === 22 && verse >= 44 && verse <= 54) to = [book, 22, verse - 1];
      if (book === '3 John' && chapter === 1 && verse === 15) to = [book, 1, 14];
      if (book === 'Revelation' && chapter === 12 && verse === 18) to = [book, 13, 1];
      if (!to) return null;
      var place = book + '|' + chapter + '|' + verse;
      if (place in seen) return seen[place] ? to : null;
      if (book === '1 Kings' && verse < 54) { unsure[verse] = true; return null; }
      // The other numbers only existed in the old KJV (and in Douay-Rheims and
      // Yoruba, which keep theirs).
      return /^(en-dra|yo)/.test(preferred) ? null : to;
    }
    function moveRef(reference) {
      var p = parse(reference), to = p && move(p[0], p[1], p[2]);
      return to ? to[0] + ' ' + to[1] + ':' + to[2] : reference;
    }
    function moveSlug(slug, chapter, verse) {
      var book = Object.keys(BOOKS).filter(function (b) { return BOOKS[b] === slug; })[0];
      var to = book && move(book, +chapter, +verse);
      return to ? [slug, to[1], to[2]].join('|') : [slug, chapter, verse].join('|');
    }

    // Highlights, colours and labels: lift out everything that moves, then put it back.
    var lifted = [];
    Object.keys(highlights).forEach(function (key) {
      var parts = key.split('_');
      highlights[key] = highlights[key].filter(function (v) {
        var to = move(parts[0], +parts[1], +v);
        if (to) lifted.push({ to: to, color: (colors[key] || {})[v], label: (labels[key] || {})[v] });
        if (to) { if (colors[key]) delete colors[key][v]; if (labels[key]) delete labels[key][v]; }
        return !to;
      });
    });
    lifted.forEach(function (m) {
      var key = m.to[0] + '_' + m.to[1], v = m.to[2];
      highlights[key] = highlights[key] || [];
      if (highlights[key].indexOf(v) < 0) highlights[key].push(v);
      if (m.color) { colors[key] = colors[key] || {}; colors[key][v] = colors[key][v] || m.color; }
      if (m.label) { labels[key] = labels[key] || {}; labels[key][v] = labels[key][v] || m.label; }
    });
    [highlights, colors, labels].forEach(function (map) {
      Object.keys(map).forEach(function (key) { if (!Object.keys(map[key]).length) delete map[key]; });
    });

    // Sync keeps the newest copy of a note or label, so a moved one must count as newer.
    var now = Date.now(), stamp = new Date(now).toISOString();
    Object.keys(labels).forEach(function (key) {
      lifted.forEach(function (m) {
        if (key === m.to[0] + '_' + m.to[1] && labels[key][m.to[2]]) labels[key][m.to[2]] = Object.assign({}, labels[key][m.to[2]], { updated_at: stamp });
      });
    });

    var taken = {};
    bookmarks = bookmarks.map(function (b) {
      var to = moveRef(b.reference);
      return to === b.reference ? b : Object.assign({}, b, { reference: to, verse: to.split(':')[1] });
    }).filter(function (b) { var first = !taken[b.reference]; taken[b.reference] = true; return first; });

    // Two notes landing on one verse are joined, so nothing is lost.
    var byRef = {};
    notes = notes.map(function (n) {
      var to = moveRef(n.reference);
      return to === n.reference ? n : Object.assign({}, n, { reference: to, updated_at: stamp });
    })
      .filter(function (n) {
        var first = byRef[n.reference];
        if (!first) { byRef[n.reference] = n; return true; }
        first.text += '\n\n' + n.text;
        first.updated_at = stamp;
        return false;
      });

    // Headings, collections, ribbons and cross-references.
    var moved = [];
    Object.keys(mine).forEach(function (k) {
      var value = mine[k], p = k.split('|'), key = k, next = Object.assign({}, value);
      if (value.x) return;
      if (p[0] === 'h') key = 'h|' + moveSlug(p[1], p[2], p[3]);
      if (p[0] === 'c') key = 'c|' + p[1] + '|' + moveSlug(p[2], p[3], p[4]);
      if (p[0] === 'x') key = 'x|' + moveSlug(p[1], p[2], p[3]) + '|' + moveSlug(p[4], p[5], p[6]);
      if (p[0] === 'r' && value.place) next.place = moveSlug.apply(null, value.place.split('|'));
      ['reference', 'a', 'b'].forEach(function (f) { if (next[f]) next[f] = moveRef(next[f]); });
      if (key !== k || JSON.stringify(next) !== JSON.stringify(value)) moved.push([k, key, next]);
    });
    moved.forEach(function (m) { mine[m[0]] = { x: 1, u: now }; });
    moved.forEach(function (m) {
      var there = mine[m[1]], next = m[2];
      if (m[1].indexOf('h|') === 0 && there && !there.x && there.text !== next.text) next.text = there.text + ' / ' + next.text;
      next.u = now; mine[m[1]] = next;
    });

    if (Object.keys(unsure).length) return Object.keys(unsure).map(Number).sort();
    write('bibleHighlights', highlights); write('bibleHighlightColors', colors); write('bibleHighlightLabels', labels);
    write('bibleBookmarks', bookmarks); write('bibleNotes', notes);
    mine[DONE] = { on: 1, u: now };
    write('bibleMine', mine);
  } catch (e) { /* storage unavailable: leave everything as it is */ }
  }

  function ask(verses) {
    if (document.getElementById('kjv-ask') || sessionStorage.getItem('kjvAskLater')) return;
    function el(tag, text, css) { var e = document.createElement(tag); if (text) e.textContent = text; if (css) e.style.cssText = css; return e; }
    var box = el('dialog', '', 'width:min(520px,92vw);max-height:85vh;overflow:auto;padding:22px;border-radius:18px;border:1px solid var(--border-color,#ccc);background:var(--card-bg,#fff);color:var(--text-primary,#111)');
    var form = el('form'), answers = {};
    box.id = 'kjv-ask'; box.setAttribute('aria-labelledby', 'kjv-ask-title');
    var title = el('h2', 'Which verse did you mark?', 'font-size:1.35rem'); title.id = 'kjv-ask-title';
    form.append(title, el('p', 'Some verse numbers in 1 Kings 22 have been corrected. Choose the words you meant, so your mark stays with them.'));
    verses.forEach(function (n) {
      var set = el('fieldset', '', 'margin:0 0 14px');
      set.append(el('legend', 'Your mark on 1 Kings 22:' + n, 'font-size:1rem;font-weight:700'));
      [[true, SAYS[n]], [false, SAYS[n + 1]]].forEach(function (choice) {
        var label = el('label', '', 'display:flex;gap:10px;padding:8px 0;cursor:pointer'), input = el('input');
        input.style.cssText = 'align-self:flex-start;flex:0 0 auto;width:1.05rem;height:1.05rem;margin-top:.3rem';
        input.type = 'radio'; input.name = 'v' + n; input.required = true; input.value = choice[0];
        label.append(input, el('span', choice[1]));
        set.append(label);
      });
      form.append(set);
    });
    var later = el('button', 'Ask me later'), save = el('button', 'Save');
    later.type = 'button'; later.className = 'btn btn-outline-secondary me-2'; save.className = 'btn btn-primary';
    later.onclick = function () { box.close(); };
    // Closing by the button or the Escape key both mean "later".
    box.addEventListener('close', function () { sessionStorage.setItem('kjvAskLater', '1'); box.remove(); });
    form.append(later, save);
    form.onsubmit = function (e) {
      e.preventDefault();
      verses.forEach(function (n) { answers['1 Kings|22|' + n] = form.elements['v' + n].value === 'true'; });
      var more = migrate(answers);
      // Reload so the page does not write its old copy back over the moved marks.
      if (!more) return location.reload();
      box.remove(); ask(more);   // sync brought in another mark while the box was open
    };
    box.append(form); document.body.append(box); box.showModal();
  }

  var pending = migrate({});
  if (pending) document.addEventListener('DOMContentLoaded', function () { ask(pending); });
})();
