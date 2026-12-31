/* Tap a hard word for a plain explanation. The first use of each word in a chapter is marked. */
document.addEventListener('DOMContentLoaded', function () {
  var WORDS = [
    ['grace', 'Kindness from God that we have not earned.'],
    ['mercy', 'Compassion that holds back the punishment deserved.'],
    ['righteous(?:ness)?', 'Being right with God and doing what is right.'],
    ['justif(?:ied|ication)', 'Declared right with God.'],
    ['sanctif(?:y|ied|ication)', 'Set apart for God and made more like Him.'],
    ['redemption|redeem(?:ed|er)?', 'Setting someone free by paying a price.'],
    ['propitiation', 'A sacrifice that deals with sin and turns away God\u2019s anger.'],
    ['atonement', 'Making peace between God and people by dealing with sin.'],
    ['reconcil(?:e|ed|iation)', 'Making enemies friends again.'],
    ['repent(?:ance|ed)?', 'Turning away from sin and back to God.'],
    ['covenant', 'A solemn, binding promise between two sides.'],
    ['gospel', 'The good news about Jesus.'],
    ['disciples?', 'A learner who follows a teacher.'],
    ['apostles?', 'One sent with a message; especially those Jesus chose.'],
    ['prophets?', 'A person who speaks God\u2019s message.'],
    ['parables?', 'A short story that teaches a truth.'],
    ['Pharisees?', 'A Jewish group known for keeping religious rules strictly.'],
    ['Gentiles?', 'People who are not Jews.'],
    ['Sabbath', 'The weekly day of rest.'],
    ['tabernacle', 'The tent where Israel worshipped God.'],
    ['iniquit(?:y|ies)', 'Wrongdoing; wickedness.'],
    ['transgressions?', 'Breaking God\u2019s command.'],
    ['begotten', 'In older English, born of a father. Of Jesus, it points to His unique relationship with the Father.']
  ];
  var box = document.getElementById('versesContainer');
  if (!box) return;
  var tip = document.createElement('dialog');
  tip.style.cssText = 'max-width:min(360px,90vw);border:1px solid var(--border-color);border-radius:16px;background:var(--card-bg);color:var(--text-primary);padding:20px';
  tip.innerHTML = '<p></p><form method="dialog"><button class="btn btn-primary btn-sm">Close</button></form>';
  document.body.append(tip);
  var style = document.createElement('style');
  style.textContent = '.hard-word{border-bottom:1px dotted currentColor;cursor:help}';
  document.head.append(style);
  function show(e) {
    var w = e.target.closest('.hard-word');
    if (!w || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); e.stopPropagation();
    tip.firstChild.textContent = w.textContent + ': ' + w.dataset.meaning;
    tip.showModal();
  }
  box.addEventListener('click', show, true);
  box.addEventListener('keydown', show, true);
  WORDS.forEach(function (entry) {
    var find = new RegExp('\\b(?:' + entry[0] + ')\\b', 'i');
    var texts = box.querySelectorAll('.verse-text');
    for (var i = 0; i < texts.length; i++) {
      var walker = document.createTreeWalker(texts[i], NodeFilter.SHOW_TEXT), node;
      while ((node = walker.nextNode())) {
        var m = !node.parentNode.closest('.hard-word') && find.exec(node.data);
        if (!m) continue;
        var hit = node.splitText(m.index); hit.splitText(m[0].length);
        var span = document.createElement('span');
        span.className = 'hard-word'; span.tabIndex = 0; span.setAttribute('role', 'button');
        span.dataset.meaning = entry[1];
        hit.replaceWith(span); span.append(hit);
        return;
      }
    }
  });
});
