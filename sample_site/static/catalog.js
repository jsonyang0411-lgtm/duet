/* Multi-group catalogue filters. Only visibility changes; picks stay intact. */
(function () {
  'use strict';
  var MSG = {
    shown: '显示 {n} 款',
    near: '没有名字完全对得上的，这 {n} 款最接近',
    link: '这个链接里认不出是哪一款，把商品标题贴进来，或搜款名里的词、货盘序号',
    none: '没有找到，换个词试试',
    wide: '这一栏里没有，已换到全部款式：'
  };
  var NEAR_MAX = 12;       // how many nearest names are shown
  var NEAR_MIN = 0.4;      // ... each holding at least this part of the typed name, by weight: a two-character piece
                           //     few cards have (贝雷) weighs more than one most have (显脸, 秋冬)
  var NEAR_PAIRS = 2;      // ... and at least this many of its pieces (all of them when the name is shorter)
  var NEAR_SURE = 0.75;    // a card holding this much of it is the hat she means (a title with a word more or less):
  var NEAR_BAND = 0.15;    // ... then only the cards within this of the best one are shown, not a dozen lookalikes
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

  // A pasted product link, or a whole share text from a shop's app (「复制链接」: a short link, the title, and the app's
  // own words around them).
  var LINKISH = /https?:\/\/|taobao|tmall|xiaohongshu|xhslink|jinritemai|douyin|点击链接|淘宝搜索直接打开|复制本条信息|长按复制/;
  var URL = /https?:\/\/[a-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+/g;
  var SHARE_NOISE = [
    /[￥¥$€₤₳¢][a-z0-9]{6,}[￥¥$€₤₳¢]/g,                                   // 淘口令
    /打开\s*【?\s*(手机)?(淘宝|天猫|小红书|抖音)?\s*】?\s*(商城)?\s*(app|搜索)?/g,
    /【\s*(手机)?(淘宝|天猫|小红书|抖音|快手|京东|拼多多|得物|闲鱼)(商城|电商|app)?\s*】/g,
    /点击链接直接打开|淘宝搜索直接打开|点击链接|直接打开/g,
    /(长按)?复制(本条|此条|这条|这段|整段)?(信息|消息|内容|链接|口令|文字)?/g,
    /查看(精彩内容|商品详情|详情)|\d+天无理由(退货|退换)?|(^|\s)(或者|看看)(?=\s|$)/g,
    /[\ud800-\udfff☀-➿️‍]/g,                           // emoji
    /\b[a-z]{2}\d{3,4}\b/g,                                                // 淘宝's short code (CZ028)
    /\d{9,}|[0-9a-f]{24}/g                                                 // ids: looked for on their own
  ];
  var PUNCT = /[!?,.:;~、。，！？：；…·\/|()\[\]「」【】《》<>"'“”‘’]+/g;
  function linkish(s) { return LINKISH.test(half(s)); }
  function wholeId(s) { return /^\s*(\d{9,}|[0-9a-f]{24})\s*$/.test(half(s)); }
  // The product ids in a link or share text (or the id alone, typed or pasted); null when it is neither.
  function linkIds(s) {
    var text = half(s);
    if (!wholeId(text) && !linkish(text)) { return null; }
    var ids = text.match(/[0-9a-f]{24}|\d{9,}/g) || [];
    var out = [];
    each(ids, function (id) { if (out.indexOf(id) < 0) { out.push(id); } });
    return out;
  }
  // The product's title in a share text: what 淘宝 puts in 「…」, or what is left without the link and the app's words.
  function shareName(s) {
    var text = half(s).replace(URL, ' ');
    var quoted = text.match(/「[^」]{2,}」/g);
    if (quoted) {
      text = '';
      each(quoted, function (q) { if (q.length > text.length) { text = q; } });
    }
    each(SHARE_NOISE, function (re) { text = text.replace(re, ' '); });
    var out = [];
    each(text.replace(PUNCT, ' ').split(/\s+/), function (w) {
      // (a long run of letters and digits is the app's code for the share, not a name)
      if (w && !(/^[a-z0-9]{8,}$/.test(w) && /\d/.test(w) && /[a-z]/.test(w))) { out.push(w); }
    });
    return out.join(' ');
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
    this.hay = [];
    each(this.cards, function (card) { self.hay.push(squash(card.getAttribute('data-search'))); });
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

  Filter.prototype.narrowed = function () { return this.channel !== 'all' || !!this.category; };

  // Back to every channel and hat type (the buttons say so).
  Filter.prototype.widen = function () {
    this.channel = 'all';
    this.category = '';
    each(qsa('[data-channel]', this.box), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-channel') === 'all' ? 'true' : 'false');
    });
    each(qsa('[data-category]', this.box), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-category') === '' ? 'true' : 'false');
    });
  };

  // The cards of this channel and hat type (or all of them), as [card, what it is searched by, its place].
  Filter.prototype.rows = function (all) {
    var self = this, out = [];
    each(this.cards, function (card, i) {
      var channels = half(card.getAttribute('data-channels')).split(/\s+/);
      var channel = all || self.channel === 'all' || channels.indexOf(self.channel) >= 0;
      var category = all || !self.category || (card.getAttribute('data-category') || '其他') === self.category;
      if (channel && category) { out.push([card, self.hay[i], i]); }
    });
    return out;
  };

  // What was typed, read once: the 货盘's number, the product ids of a link, the name to look for.
  Filter.prototype.query = function (typed) {
    var q = { any: !!squash(typed), number: '', ids: linkIds(typed), name: '', link: false };
    // A bare number is the 货盘's number when a card has it (5, 05 and 005 are the same one).
    if (/^\s*\d{1,3}\s*$/.test(half(typed))) {
      var number = String(parseInt(half(typed), 10));
      each(this.cards, function (card) { if (card.getAttribute('data-no') === number) { q.number = number; } });
    }
    q.link = !!q.ids && !wholeId(typed);
    // (a share text with a short link names no product: its title is what is left to look for)
    q.name = q.link ? shareName(typed) : q.ids ? '' : typed;
    return q;
  };

  // The rows a query finds: {rows, near} (near: no name holds all of it, these are the nearest ones).
  Filter.prototype.match = function (rows, q) {
    var found = [];
    if (!q.any) { return { rows: rows, near: false }; }
    if (q.number) {
      each(rows, function (row) { if (row[0].getAttribute('data-no') === q.number) { found.push(row); } });
      return { rows: found, near: false };
    }
    if (q.ids && q.ids.length) {
      each(rows, function (row) {
        var own = ' ' + half(row[0].getAttribute('data-ids')) + ' ', has = false;
        each(q.ids, function (id) { if (own.indexOf(' ' + id + ' ') >= 0) { has = true; } });
        if (has) { found.push(row); }
      });
      if (found.length) { return { rows: found, near: false }; }
    }
    var terms = words(q.name);
    if (!terms.length) { return { rows: [], near: false }; }
    each(rows, function (row) {
      var has = true;
      each(terms, function (term) { if (row[1].indexOf(term) < 0) { has = false; } });
      if (has) { found.push(row); }
    });
    if (found.length) { return { rows: found, near: false }; }
    var wanted = pairs(squash(q.name));
    var weights = [];
    each(wanted, function (pair) {
      var has = 0;
      each(rows, function (row) { if (row[1].indexOf(pair) >= 0) { has += 1; } });
      // (a piece no card has tells the cards apart as little as one they all have)
      weights.push(Math.log(1 + rows.length / (has || rows.length)));
    });
    var scored = [];
    each(rows, function (row) {
      var score = nearness(wanted, weights, row[1]);
      if (score > 0) { scored.push([score, row]); }
    });
    scored.sort(function (a, b) { return b[0] - a[0]; });
    var least = scored.length && scored[0][0] >= NEAR_SURE ? scored[0][0] - NEAR_BAND : 0;
    each(scored.slice(0, NEAR_MAX), function (item) { if (item[0] >= least) { found.push(item[1]); } });
    return { rows: found, near: found.length > 0 };
  };

  Filter.prototype.run = function () {
    var self = this;
    var q = this.query(this.input ? this.input.value : '');
    var got = this.match(this.rows(false), q);
    var wide = false;
    // Nothing by that name under this channel and hat type: she is looking for a hat, wherever it is filed.
    if (q.any && (!got.rows.length || got.near) && this.narrowed()) {
      var all = this.match(this.rows(true), q);
      if (all.rows.length) { got = all; wide = true; this.widen(); }
    }
    var keep = {};
    each(got.rows, function (row) { keep[row[2]] = true; });
    each(this.cards, function (card, i) { self.show(card, keep[i] === true); });
    each(this.groups, function (group) {
      var any = false;
      each(qsa('[data-card]', group), function (card) { if (!hasClass(card, 'cat-out')) { any = true; } });
      self.show(group, any);
    });
    if (this.msg) {
      var count = got.rows.length;
      this.msg.textContent = !count ? (q.link ? MSG.link : MSG.none)
        : (wide ? MSG.wide : '') + (got.near ? MSG.near : MSG.shown).replace('{n}', count);
    }
  };

  each(qsa('[data-filter]'), function (box) {
    try { new Filter(box); } catch (err) { box.setAttribute('hidden', ''); }
  });
})();
