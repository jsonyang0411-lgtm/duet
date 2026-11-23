/* The search / jump box of a catalogue made from the 货盘 (the catalogue picture
   creators get in WeChat; ES5, no frameworks). A number (5, 05, 第5款, 货盘5, or
   several: 5 7 12) shows those styles; any other words show the styles whose
   label (「货盘 05」/「上新 25」) and name hold every one of them. It only hides
   and shows cards: the picks (site.js's checkboxes) are never touched, a hidden
   card keeps what was picked on it. Without this file the box stays hidden and
   the page is the plain list, in the 货盘's order. */
(function () {
  'use strict';

  var MSG = {
    found: '找到 {n} 款',
    none: '没有找到「{q}」，换个序号或款名试试',
    missing: '没找到 {list} 号，看中的话可以直接微信告诉运营'
  };
  var NUM = /^(?:货盘|上新|第|no\.?|#)?0*(\d{1,3})(?:号|款)?$/;
  var SPLIT = /[\s,，、;；\/|]+/;
  var doc = document;

  function each(list, fn) { for (var i = 0; i < list.length; i++) { fn(list[i], i); } }
  function hasClass(el, c) { return (' ' + el.className + ' ').indexOf(' ' + c + ' ') >= 0; }
  function addClass(el, c) { if (!hasClass(el, c)) { el.className = (el.className ? el.className + ' ' : '') + c; } }
  function removeClass(el, c) {
    el.className = (' ' + el.className + ' ').replace(' ' + c + ' ', ' ').replace(/^\s+|\s+$/g, '');
  }
  function on(el, ev, fn) { if (el) { el.addEventListener(ev, fn, false); } }
  function text(el) { return el ? el.textContent || '' : ''; }

  /* full-width letters and digits as half-width, lower case */
  function half(s) {
    return String(s || '').replace(/[！-～]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    }).replace(/　/g, ' ').toLowerCase();
  }
  function squash(s) { return half(s).replace(/\s+/g, ''); }
  function words(q) {
    var out = [];
    each(half(q).split(SPLIT), function (w) { if (w) { out.push(w); } });
    return out;
  }
  function numberOf(word) {
    var m = NUM.exec(word);
    return m ? parseInt(m[1], 10) : null;
  }
  function two(n) { return n < 10 ? '0' + n : String(n); }

  /* a scroll event, so site.js puts its dots right on a card shown again */
  function fire(el, type) {
    try {
      var ev = doc.createEvent('HTMLEvents');
      ev.initEvent(type, false, false);
      el.dispatchEvent(ev);
    } catch (e) { /* (an old browser: the dots may lag one swipe) */ }
  }

  function Finder(box) {
    var self = this;
    this.box = box;
    this.input = box.querySelector('input');
    this.clear = box.querySelector('[data-find-clear]');
    this.msg = box.querySelector('[data-find-msg]');
    this.cards = [];
    each(doc.querySelectorAll('[data-card][data-no]'), function (el) {
      self.cards.push({
        el: el,
        no: parseInt(el.getAttribute('data-no'), 10),
        words: squash(text(el.querySelector('.hp-no')) + text(el.querySelector('.nm'))),
        gal: el.querySelector('[data-gallery]'),
        left: 0
      });
    });
    this.groups = doc.querySelectorAll('[data-grp]');
    on(this.input, 'input', function () { self.run(); });
    on(this.input, 'change', function () { self.run(); });
    on(this.input, 'search', function () { self.run(); });
    on(this.input, 'keydown', function (ev) {
      if (ev.keyCode === 13) { ev.preventDefault(); self.input.blur(); }   // (closes the phone's keyboard)
    });
    on(this.clear, 'click', function () {
      self.input.value = '';
      self.run();
      self.input.focus();
    });
    box.removeAttribute('hidden');
    this.run();
  }

  Finder.prototype.show = function (card, shown) {
    if (shown === !hasClass(card.el, 'hp-out')) { return; }
    if (!shown) {
      card.left = card.gal ? card.gal.scrollLeft : 0;
      addClass(card.el, 'hp-out');
      return;
    }
    removeClass(card.el, 'hp-out');
    if (card.gal) {                                // (the picture it showed before it was hidden)
      card.gal.scrollLeft = card.left;
      fire(card.gal, 'scroll');
    }
  };

  Finder.prototype.run = function () {
    var self = this;
    var q = this.input.value;
    var terms = words(q);
    if (this.clear) {
      if (q) { this.clear.removeAttribute('hidden'); } else { this.clear.setAttribute('hidden', ''); }
    }
    var numbers = [];
    var runs = half(q).match(/\d+/g) || [];
    var one = runs.length === 1 ? numberOf(squash(q)) : null;     // (「第 25 款」 is one number, 「2 25」 two)
    if (one !== null) { numbers.push(one); } else { each(terms, function (w) { numbers.push(numberOf(w)); }); }
    var byNumber = terms.length > 0;
    each(numbers, function (n) { if (n === null) { byNumber = false; } });
    var count = 0;
    var seen = {};
    each(this.cards, function (card) {
      var shown = true;
      if (byNumber) {
        shown = numbers.indexOf(card.no) >= 0;
      } else {
        each(terms, function (w) { if (card.words.indexOf(squash(w)) < 0) { shown = false; } });
      }
      if (shown) { count += 1; seen[card.no] = true; }
      self.show(card, shown);
    });
    each(this.groups, function (group) {
      var any = false;
      each(group.querySelectorAll('[data-card]'), function (el) { if (!hasClass(el, 'hp-out')) { any = true; } });
      if (any) { removeClass(group, 'hp-out'); } else { addClass(group, 'hp-out'); }
    });
    var say = '';
    if (byNumber) {
      var missing = [];
      each(numbers, function (n) { if (!seen[n] && missing.indexOf(two(n)) < 0) { missing.push(two(n)); } });
      if (missing.length) { say = MSG.missing.replace('{list}', missing.join('、')); }
    } else if (terms.length) {
      say = count ? MSG.found.replace('{n}', count) : MSG.none.replace('{q}', q.replace(/^\s+|\s+$/g, ''));
    }
    if (this.msg) { this.msg.textContent = say; }
  };

  var box = doc.querySelector('[data-find]');
  if (box && box.querySelector('input')) {
    try {
      window.SampleSiteFind = new Finder(box);
    } catch (err) {
      box.setAttribute('hidden', '');
    }
  }
})();
