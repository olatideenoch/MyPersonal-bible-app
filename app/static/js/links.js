/* Ribbon bookmarks and your own cross-references, stored with MPBMine (so they
   sync and are backed up). Keys: r|ribbon name   x|slug|ch|verse|slug|ch|verse */
document.addEventListener('DOMContentLoaded', function () {
  var box = document.getElementById('versesContainer'), page = document.getElementById('my-links');
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function url(place) { var p = place.split('|'); return '/books/' + p[0] + '?chapter=' + p[1] + '&verse=' + p[2]; }
  function link(text, place) { var a = el('a', '', text); a.href = url(place); return a; }
  function button(text, label, fn) {
    var b = el('button', 'btn btn-outline-secondary btn-sm ms-2', text);
    b.type = 'button'; b.setAttribute('aria-label', label); b.onclick = fn; return b;
  }
  // Every link seen from both ends.
  function links() {
    var out = [];
    MPBMine.list('x|').forEach(function (x) {
      var p = x.key.split('|'), a = p.slice(1, 4).join('|'), b = p.slice(4, 7).join('|');
      out.push({ key: x.key, from: a, to: b, fromRef: x.a, toRef: x.b });
      out.push({ key: x.key, from: b, to: a, fromRef: x.b, toRef: x.a });
    });
    return out;
  }
  function paint() { if (box) paintReader(); if (page) paintPage(); }

  function paintReader() {
    box.querySelectorAll('.verse-links').forEach(function (e) { e.remove(); });
    var slug = box.dataset.slug, chapter = box.dataset.chapter;
    var all = links(), ribbons = MPBMine.list('r|');
    box.querySelectorAll('.verse-item').forEach(function (item) {
      var place = [slug, chapter, item.dataset.verse].join('|'), row = el('div', 'verse-links col-12');
      ribbons.filter(function (r) { return r.place === place; }).forEach(function (r) {
        var chip = el('span', 'ribbon-chip', '🔖 ' + r.key.slice(2));
        chip.append(button('×', 'Remove ribbon ' + r.key.slice(2), function () { MPBMine.del(r.key); paint(); }));
        row.append(chip);
      });
      all.filter(function (l) { return l.from === place; }).forEach(function (l) {
        var chip = el('span', 'ribbon-chip', '↔ ');
        chip.append(link(l.toRef, l.to), button('×', 'Remove link to ' + l.toRef, function () { MPBMine.del(l.key); paint(); }));
        row.append(chip);
      });
      if (row.childNodes.length) item.append(row);
    });
  }

  function paintPage() {
    page.textContent = '';
    function card(title, empty, rows) {
      var c = el('section', 'col-card'); c.append(el('h2', '', title));
      if (!rows.length) c.append(el('p', 'text-muted', empty));
      rows.forEach(function (r) { c.append(r); }); page.append(c);
    }
    function row(nodes, key, label) {
      var d = el('div', 'col-verse');
      d.append.apply(d, nodes.concat(button('Remove', label, function () { MPBMine.del(key); paint(); })));
      return d;
    }
    card('Ribbon bookmarks', 'Tap the folder button beside a verse to place one.', MPBMine.list('r|').map(function (r) {
      return row([el('strong', '', r.key.slice(2) + ': '), link(r.reference, r.place)], r.key, 'Remove ribbon ' + r.key.slice(2));
    }));
    card('My cross-references', 'Tap the folder button beside a verse to link it to another.', links().filter(function (l, i) { return i % 2 === 0; }).map(function (l) {
      return row([link(l.fromRef, l.from), ' ↔ ', link(l.toRef, l.to)], l.key, 'Remove link');
    }));
  }

  // Add both tools to the dialog the folder button opens.
  if (box) box.addEventListener('click', function (e) {
    var trigger = e.target.closest('.list-btn');
    if (!trigger) return;
    var body = document.getElementById('mm-body'), dialog = document.getElementById('mm-dialog');
    var item = document.getElementById('verse-' + trigger.dataset.verse), ref = item.dataset.reference;
    var place = [box.dataset.slug, box.dataset.chapter, trigger.dataset.verse].join('|');
    var status = el('p', 'small'); status.setAttribute('role', 'status');
    function field(heading, hint, action, run) {
      var input = el('input'); input.type = 'text'; input.maxLength = 40; input.placeholder = hint; input.setAttribute('aria-label', heading);
      function go() { status.textContent = run(input.value.trim()); paint(); }
      input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); go(); } });
      body.append(el('strong', 'd-block mt-3', heading), input, button(action, action, go));
      return input;
    }
    var ribbon = field('Ribbon bookmark', 'e.g. Morning reading', 'Place ribbon', function (name) {
      name = name.replace(/\|/g, '/');
      if (!name) return 'Give the ribbon a name.';
      MPBMine.set('r|' + name, { place: place, reference: ref });
      return '"' + name + '" is now at ' + ref + '.';
    });
    var names = el('datalist'); names.id = 'ribbon-names';
    MPBMine.list('r|').forEach(function (r) { var o = el('option'); o.value = r.key.slice(2); names.append(o); });
    ribbon.setAttribute('list', names.id); body.append(names);
    field('Link to another verse', 'e.g. Romans 5:8', 'Link', function (text) {
      var found = window.MPB.parseReference(text);
      if (!found || !found.verse) return 'Type a book, chapter and verse, like Romans 5:8.';
      var other = [found.slug, found.chapter, found.verse].join('|');
      if (other === place) return 'That is the same verse.';
      var otherRef = found.slug.split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ') + ' ' + found.chapter + ':' + found.verse;
      var reverse = 'x|' + other + '|' + place;
      if (!MPBMine.get(reverse)) MPBMine.set('x|' + place + '|' + other, { a: ref, b: otherRef });
      return 'Linked ' + ref + ' and ' + otherRef + '.';
    });
    body.append(status);
  });
  // Your colour key shows as each highlight swatch's tooltip.
  document.querySelectorAll('.hl-swatch[data-color]').forEach(function (s) {
    var key = MPBMine.get('k|' + s.dataset.color);
    if (key) s.title = key.text;
  });
  window.addEventListener('mpb:synced', paint);
  paint();
});
