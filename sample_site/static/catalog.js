/* Multi-group catalogue filters. Only visibility changes; picks stay intact. */
(function () {
  'use strict';
  var MSG = {
    shown: '显示 {n} 款',
    none: '没有找到，换个词试试'
  };
  var doc = document;
  function each(list, fn) { for (var i = 0; i < list.length; i++) { fn(list[i], i); } }
  function qs(sel, el) { return (el || doc).querySelector(sel); }
  function qsa(sel, el) { return (el || doc).querySelectorAll(sel); }
  function on(el, ev, fn) { if (el) { el.addEventListener(ev, fn, false); } }
  function hasClass(el, c) { return (' ' + el.className + ' ').indexOf(' ' + c + ' ') >= 0; }
  function addClass(el, c) { if (!hasClass(el, c)) { el.className += ' ' + c; } }
  function removeClass(el, c) {
    el.className = (' ' + el.className + ' ').replace(' ' + c + ' ', ' ').replace(/^\s+|\s+$/g, '');
  }
  function half(s) {
    return String(s || '').replace(/[！-～]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    }).replace(/　/g, ' ').toLowerCase();
  }
  function squash(s) { return half(s).replace(/\s+/g, ''); }
  function words(s) {
    var out = [];
    each(half(s).split(/[\s,，、;；\/|]+/), function (w) { if (w) { out.push(squash(w)); } });
    return out;
  }

  function Filter(box) {
    var self = this;
    this.box = box;
    this.input = qs('#catalog-q', box);
    this.msg = qs('[data-filter-msg]', box);
    this.channel = 'all';
    this.category = '';
    this.cards = qsa('[data-card]');
    this.groups = qsa('[data-grp]');
    each(qsa('[data-channel]', box), function (btn) {
      on(btn, 'click', function () {
        self.channel = btn.getAttribute('data-channel');
        each(qsa('[data-channel]', box), function (b) {
          b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
        });
        self.run();
      });
    });
    each(qsa('[data-category]', box), function (btn) {
      on(btn, 'click', function () {
        self.category = btn.getAttribute('data-category');
        each(qsa('[data-category]', box), function (b) {
          b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
        });
        self.run();
      });
    });
    each(['input', 'change', 'search'], function (ev) { on(self.input, ev, function () { self.run(); }); });
    on(this.input, 'keydown', function (ev) {
      if (ev.keyCode === 13) { ev.preventDefault(); self.input.blur(); }
    });
    box.removeAttribute('hidden');
    this.run();
  }

  Filter.prototype.show = function (el, shown) {
    if (shown) { removeClass(el, 'cat-out'); } else { addClass(el, 'cat-out'); }
  };

  Filter.prototype.run = function () {
    var self = this;
    var terms = words(this.input ? this.input.value : '');
    var count = 0;
    each(this.cards, function (card) {
      var channels = half(card.getAttribute('data-channels')).split(/\s+/);
      var channel = self.channel === 'all' || channels.indexOf(self.channel) >= 0;
      var category = !self.category || (card.getAttribute('data-category') || '其他') === self.category;
      var haystack = squash(card.getAttribute('data-search'));
      var found = true;
      each(terms, function (term) { if (haystack.indexOf(term) < 0) { found = false; } });
      var shown = channel && category && found;
      self.show(card, shown);
      if (shown) { count += 1; }
    });
    each(this.groups, function (group) {
      var any = false;
      each(qsa('[data-card]', group), function (card) { if (!hasClass(card, 'cat-out')) { any = true; } });
      self.show(group, any);
    });
    if (this.msg) { this.msg.textContent = count ? MSG.shown.replace('{n}', count) : MSG.none; }
  };

  each(qsa('[data-filter]'), function (box) {
    try { new Filter(box); } catch (err) { box.setAttribute('hidden', ''); }
  });
})();
