/* Poetry layout: start a new line after each clause. Adds only <br> elements,
   so the verse text that gets copied, saved or read aloud is unchanged. */
document.addEventListener('DOMContentLoaded', function () {
  var box = document.getElementById('versesContainer');
  if (!box) return;
  box.querySelectorAll('.verse-text').forEach(function (verse) {
    var walker = document.createTreeWalker(verse, NodeFilter.SHOW_TEXT), nodes = [], node;
    while ((node = walker.nextNode())) nodes.push(node);
    nodes.forEach(function (n) {
      var find = /[;:.?!]["'\u201d\u2019]?(?=\s+\S)/g, cuts = [], m;
      while ((m = find.exec(n.data))) cuts.push(m.index + m[0].length);
      cuts.reverse().forEach(function (at) {
        var br = document.createElement('br'); br.className = 'poem-break';
        n.parentNode.insertBefore(br, n.splitText(at));
      });
    });
  });
  var style = document.createElement('style');
  style.textContent = '#versesContainer:not(.poetry) .poem-break{display:none}';
  document.head.append(style);
  var toggle = document.createElement('label'), check = document.createElement('input');
  toggle.className = 'd-block text-end mb-2'; check.type = 'checkbox'; check.className = 'me-2';
  check.checked = localStorage.getItem('biblePoetry') === 'on';
  toggle.append(check, 'Poetry layout');
  box.before(toggle);
  function apply() { box.classList.toggle('poetry', check.checked); }
  check.onchange = function () { localStorage.setItem('biblePoetry', check.checked ? 'on' : 'off'); apply(); };
  apply();
});
