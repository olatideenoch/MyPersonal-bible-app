/* Your own headings and verse collections.
   One JSON object in localStorage: { "<key>": {..., u: time, x: 1 if removed} }.
   Keys: h|book|chapter|verse  and  c|collection name|book|chapter|verse */
window.MPBMine = (function () {
  var KEY = 'bibleMine';
  function all() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function write(k, value) {
    var data = all(); value.u = Date.now(); data[k] = value;
    try { localStorage.setItem(KEY, JSON.stringify(data)); }
    catch (e) { alert('Could not save. Your device storage may be full.'); }
  }
  return {
    get: function (k) { var v = all()[k]; return v && !v.x ? v : null; },
    set: write,
    del: function (k) { write(k, { x: 1 }); },
    list: function (prefix) {
      var data = all();
      return Object.keys(data).filter(function (k) { return k.indexOf(prefix) === 0 && !data[k].x; })
        .map(function (k) { return Object.assign({ key: k }, data[k]); });
    },
    collections: function () {
      var data = all(), out = {};
      Object.keys(data).forEach(function (k) {
        if (k.indexOf('c|') !== 0 || data[k].x) return;
        var name = k.split('|')[1];
        (out[name] = out[name] || []).push(Object.assign({ key: k }, data[k]));
      });
      return out;
    }
  };
})();
