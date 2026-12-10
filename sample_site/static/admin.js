/* Internal admin conveniences; no framework and no inline code. */
(function () {
  'use strict';
  var doc = document;
  function each(list, fn) { for (var i = 0; i < list.length; i++) { fn(list[i], i); } }
  function qs(sel, el) { return (el || doc).querySelector(sel); }
  function qsa(sel, el) { return (el || doc).querySelectorAll(sel); }
  function on(el, ev, fn) { if (el) { el.addEventListener(ev, fn, false); } }

  function copy(text, btn) {
    function done() {
      var old = btn.textContent;
      btn.textContent = '已复制';
      setTimeout(function () { btn.textContent = old; }, 1200);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(text, done); });
    } else { fallback(text, done); }
  }
  function fallback(text, done) {
    var area = doc.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'readonly');
    doc.body.appendChild(area);
    area.select();
    try { doc.execCommand('copy'); } catch (err) { /* the text remains selected */ }
    doc.body.removeChild(area);
    done();
  }

  each(qsa('[data-copy]'), function (btn) {
    on(btn, 'click', function () { copy(btn.getAttribute('data-copy') || '', btn); });
  });
  each(qsa('[data-max-preset]'), function (btn) {
    on(btn, 'click', function () {
      var max = qs('[name=max_items]');
      var tier = qs('[name=tier_level]');
      if (max) { max.value = btn.getAttribute('data-max-preset'); }
      if (tier) { tier.value = btn.getAttribute('data-tier-preset'); }
    });
  });
})();
