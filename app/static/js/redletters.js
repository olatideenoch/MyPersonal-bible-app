/* Words of Jesus in red (KJV and WEB), switched on from the profile page. */
document.addEventListener('DOMContentLoaded', function () {
  var box = document.getElementById('versesContainer');
  var setting = window.MPBMine && MPBMine.get('pref|redletters');
  if (!box || !setting || !setting.on) return;
  var version = { 'en-kjv': 'kjv', 'en-web': 'web' }[box.dataset.version];
  if (!version) return;
  var style = document.createElement('style');
  style.textContent = '#versesContainer .jesus{color:#b00020}[data-theme="dark"] #versesContainer .jesus{color:#ff8a8a}';
  document.head.append(style);

  // Match on letters and digits only, so punctuation and spacing differences do not matter.
  function mark(verse, phrases) {
    var walker = document.createTreeWalker(verse, NodeFilter.SHOW_TEXT), node, plain = '', map = [];
    while ((node = walker.nextNode())) {
      for (var i = 0; i < node.data.length; i++) {
        var ch = node.data[i].toLowerCase();
        if (/[a-z0-9]/.test(ch)) { plain += ch; map.push([node, i]); }
      }
    }
    var spans = new Map(), from = 0;
    phrases.forEach(function (phrase) {
      var want = phrase.toLowerCase().replace(/[^a-z0-9]/g, ''), at = plain.indexOf(want, from);
      if (at < 0) return;
      from = at + want.length;
      for (var j = at; j < from; j++) {
        var n = map[j][0], range = spans.get(n) || [];
        var last = range[range.length - 1];
        if (last && last.phrase === phrase) last.end = map[j][1] + 1;
        else range.push({ phrase: phrase, start: map[j][1], end: map[j][1] + 1 });
        spans.set(n, range);
      }
    });
    spans.forEach(function (ranges, n) {
      ranges.reverse().forEach(function (r) {
        // take the closing punctuation along with the last word
        var end = r.end;
        while (end < n.data.length && /[.,;:!?'"\u2019\u201d]/.test(n.data[end])) end++;
        n.splitText(end);
        var hit = n.splitText(r.start), span = document.createElement('span');
        span.className = 'jesus'; hit.replaceWith(span); span.append(hit);
      });
    });
  }

  fetch('/static/data/red-' + version + '.json').then(function (r) {
    if (!r.ok) throw new Error();
    return r.json();
  }).then(function (data) {
    box.querySelectorAll('.verse-item').forEach(function (item) {
      var phrases = data[box.dataset.slug + '|' + box.dataset.chapter + '|' + item.dataset.verse];
      if (phrases) mark(item.querySelector('.verse-text'), phrases);
    });
  }).catch(function () { /* the chapter still reads normally */ });
});
