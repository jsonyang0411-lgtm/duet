/* Multi-group catalogue filters. Only visibility changes; picks stay intact. */
(function () {
  'use strict';
  var MSG = {
    shown: '显示 {n} 款',
    near: '没有名字完全对得上的，这 {n} 款最接近',
    link: '这个链接里认不出是哪一款，请搜款名里的词或货盘序号',
    none: '没有找到，换个词试试'
  };
  var NEAR_MAX = 12;       // how many nearest names are shown
  var NEAR_MIN = 0.4;      // ... each holding at least this part of the typed name, by weight: a two-character piece
                           //     few cards have (贝雷) weighs more than one most have (显脸, 秋冬)
  var NEAR_PAIRS = 2;      // ... and at least this many of its pieces (all of them when the name is shorter)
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

  // A pasted product link (or a whole share text with one): the product ids in it are what is looked for.
  function linkIds(s) {
    var text = half(s);
    var whole = /^\s*(\d{9,}|[0-9a-f]{24})\s*$/.test(text);          // (or just the id, typed or pasted)
    if (!whole && !/https?:\/\/|taobao|tmall|xiaohongshu|jinritemai|douyin/.test(text)) { return null; }
    var ids = text.match(/[0-9a-f]{24}|\d{9,}/g) || [];
    var out = [];
    each(ids, function (id) { if (out.indexOf(id) < 0) { out.push(id); } });
    return out;
  }
  function pairs(s) {
    var out = [];
    for (var i = 0; i + 1 < s.length; i++) {
      var pair = s.substr(i, 2);
      if (out.indexOf(pair) < 0) { out.push(pair); }
    }
    return out;
  }
  // The part of the typed name a card's names hold (0..1), by the weight of its two-character pieces: 羊毛贝雷帽 finds
  // 贝雷帽 … 羊毛.  0 when that is too little to call it near.
  function nearness(wanted, weights, haystack) {
    var hit = 0, got = 0, all = 0;
    each(wanted, function (pair, i) {
      all += weights[i];
      if (haystack.indexOf(pair) >= 0) { hit += 1; got += weights[i]; }
    });
    return all && hit >= Math.min(NEAR_PAIRS, wanted.length) && got / all >= NEAR_MIN ? got / all : 0;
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
    var typed = this.input ? this.input.value : '';
    var ids = linkIds(typed);
    var terms = ids || words(typed);
    var count = 0;
    // A bare number is the 货盘's number when a card has it (5, 05 and 005 are the same one).
    var number = /^\s*\d{1,3}\s*$/.test(half(typed)) ? String(parseInt(half(typed), 10)) : '';
    if (number) {
      var numbered = false;
      each(this.cards, function (card) { if (card.getAttribute('data-no') === number) { numbered = true; } });
      if (!numbered) { number = ''; }
    }
    var open = [];           // the cards of this channel and category, with what they are searched by
    each(this.cards, function (card) {
      var channels = half(card.getAttribute('data-channels')).split(/\s+/);
      var channel = self.channel === 'all' || channels.indexOf(self.channel) >= 0;
      var category = !self.category || (card.getAttribute('data-category') || '其他') === self.category;
      var haystack = squash(card.getAttribute('data-search'));
      var found = true;
      if (number) {
        found = card.getAttribute('data-no') === number;
      } else if (ids) {
        var own = ' ' + half(card.getAttribute('data-ids')) + ' ';
        found = false;
        each(ids, function (id) { if (own.indexOf(' ' + id + ' ') >= 0) { found = true; } });
      } else {
        each(terms, function (term) { if (haystack.indexOf(term) < 0) { found = false; } });
      }
      var shown = channel && category && found;
      self.show(card, shown);
      if (shown) { count += 1; }
      if (channel && category) { open.push([card, haystack]); }
    });
    var near = 0;
    if (!count && !ids && terms.length) {
      var wanted = pairs(squash(typed));
      var weights = [];
      each(wanted, function (pair) {
        var has = 0;
        each(open, function (row) { if (row[1].indexOf(pair) >= 0) { has += 1; } });
        // (a piece no card has tells the cards apart as little as one they all have)
        weights.push(Math.log(1 + open.length / (has || open.length)));
      });
      var scored = [];
      each(open, function (row) {
        var score = nearness(wanted, weights, row[1]);
        if (score > 0) { scored.push([score, row[0]]); }
      });
      scored.sort(function (a, b) { return b[0] - a[0]; });
      each(scored.slice(0, NEAR_MAX), function (row) { self.show(row[1], true); near += 1; });
    }
    each(this.groups, function (group) {
      var any = false;
      each(qsa('[data-card]', group), function (card) { if (!hasClass(card, 'cat-out')) { any = true; } });
      self.show(group, any);
    });
    if (this.msg) {
      this.msg.textContent = count ? MSG.shown.replace('{n}', count)
        : near ? MSG.near.replace('{n}', near)
        : ids ? MSG.link : MSG.none;
    }
  };

  each(qsa('[data-filter]'), function (box) {
    try { new Filter(box); } catch (err) { box.setAttribute('hidden', ''); }
  });
})();
