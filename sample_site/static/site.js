/* Picking UX on top of the plain form (ES5, no frameworks).
   The real form data are the hidden checkboxes name="pick"; everything here
   only ticks them, so the page still submits when this file fails. What the
   page shows is aria-pressed (chips, 「选这顶」) and .is-picked (cards). */
(function () {
  'use strict';

  var MSG = {
    cap: '最多选 {n} 顶，可以先取消一顶再选',
    none: '请先选至少一顶',
    needSize: '请先选尺码',
    needColour: '请先选颜色',
    pick: '选这顶',
    picked: '已选 ✓（点此取消）',
    pickedMany: '已选 {n} 顶 ✓\n（点此取消）',
    nextPhoto: '，点一下看下一张',
    badge: '已选',
    filled: '已帮您填好，请核对一下',
    notFound: '没认出这段地址，请直接填写下面几项'
  };

  var doc = document;
  var root = doc.documentElement;

  function hasClass(el, c) { return (' ' + el.className + ' ').indexOf(' ' + c + ' ') >= 0; }
  function addClass(el, c) { if (!hasClass(el, c)) { el.className = (el.className ? el.className + ' ' : '') + c; } }
  function removeClass(el, c) {
    el.className = (' ' + el.className + ' ').replace(' ' + c + ' ', ' ').replace(/^\s+|\s+$/g, '');
  }
  function setClass(el, c, on) { if (on) { addClass(el, c); } else { removeClass(el, c); } }
  function each(list, fn) { for (var i = 0; i < list.length; i++) { fn(list[i], i); } }
  function qs(sel, el) { return (el || doc).querySelector(sel); }
  function qsa(sel, el) { return (el || doc).querySelectorAll(sel); }
  function on(el, ev, fn) { if (el) { el.addEventListener(ev, fn, false); } }
  function text(el, value) { if (el) { el.textContent = value; } }
  function press(el, pressed) { el.setAttribute('aria-pressed', pressed ? 'true' : 'false'); }
  var passiveOpt = false;                    // { passive: true } where the browser knows it
  try {
    window.addEventListener('test', null, Object.defineProperty({}, 'passive', {
      get: function () { passiveOpt = { passive: true }; return true; }
    }));
  } catch (e) { passiveOpt = false; }
  function passive(el, ev, fn) { el.addEventListener(ev, fn, passiveOpt); }

  var toastTimer = null;
  function toast(message) {
    var el = qs('[data-toast]');
    if (!el) { return; }
    el.textContent = message;
    addClass(el, 'is-on');
    if (toastTimer) { clearTimeout(toastTimer); }
    toastTimer = setTimeout(function () { removeClass(el, 'is-on'); }, 2200);
  }

  /* ---------------------------------------------------------------- picker */

  /* One style. Colour chips are ticks (several at once; a style with one
     colour starts ticked), the size chips one choice for all its colours.
     「选这顶」 adds a hat per ticked colour; once picked, a tick adds or
     removes that colour at once and the button takes them all away. */
  function Card(el) {
    var self = this;
    this.el = el;
    this.gal = qs('[data-gallery]', el);
    this.slides = qsa('[data-gallery] img', el);
    this.dots = qsa('[data-dots] button', el);
    this.counter = qs('[data-counter]', el);
    this.index = 0;                        // the picture on show (or being scrolled to)
    this.badge = qs('[data-badge]', el);
    this.chips = qsa('[data-colours] .chip', el);
    this.sizesBox = qs('[data-sizes]', el);
    this.pickBtn = qs('[data-pick]', el);
    this.boxes = qsa('input[name=pick]', el);
    this.name = (qs('.nm', el) || {}).textContent || '';
    this.shown = parseInt(el.getAttribute('data-first'), 10) || 0;
    this.ticks = [];
    this.size = null;
    this.sizes = [];                       // the size labels of the colours that come in several sizes
    each(this.chips, function (chip, ci) {
      var boxes = self.boxesOf(ci);
      self.ticks.push(self.chips.length === 1 || !!self.checkedOf(ci));
      each(boxes, function (b) {
        var label = b.getAttribute('data-size');
        if (boxes.length > 1 && self.sizes.indexOf(label) < 0) { self.sizes.push(label); }
        if (boxes.length > 1 && b.checked && !self.size) { self.size = label; }
      });
    });
    this.wireGallery();
  }

  /* The pictures: a swipe scrolls them (the dots follow when it stops); a tap,
     Enter or the arrow keys show the next / the previous one, and so do 「‹」
     「›」 on the picture's sides (there with a mouse); a dot shows its own. A
     touch that moved is a swipe, never also a tap. */
  Card.prototype.wireGallery = function () {
    var self = this;
    var n = this.slides.length;
    var settle = null;
    var start = null;
    var moved = false;
    on(this.gal, 'scroll', function () {
      clearTimeout(settle);
      settle = setTimeout(function () { self.index = self.at(); self.mark(self.index); }, 80);
    });
    each(this.dots, function (dot, i) { on(dot, 'click', function () { self.go(i); }); });
    if (n < 2) { return; }
    this.gal.setAttribute('aria-label', this.gal.getAttribute('aria-label') + MSG.nextPhoto);
    passive(this.gal, 'touchstart', function (ev) {
      var t = ev.touches[0];
      start = t ? [t.clientX, t.clientY] : null;
      moved = false;
    });
    passive(this.gal, 'touchmove', function (ev) {
      var t = ev.touches[0];
      if (start && t && (Math.abs(t.clientX - start[0]) > 8 || Math.abs(t.clientY - start[1]) > 8)) { moved = true; }
    });
    on(this.gal, 'click', function () {
      if (moved) { moved = false; return; }
      self.go((self.index + 1) % n);
    });
    each(qsa('[data-photo]', this.el), function (btn) {
      var step = btn.getAttribute('data-photo') === 'prev' ? n - 1 : 1;
      on(btn, 'click', function () { self.go((self.index + step) % n); });
    });
    on(this.gal, 'keydown', function (ev) {
      var k = ev.keyCode;
      if (k === 13 || k === 32 || k === 39) {
        ev.preventDefault();
        self.go((self.index + 1) % n);
      } else if (k === 37) {
        ev.preventDefault();
        self.go((self.index + n - 1) % n);
      }
    });
  };

  /* The picture on show (its index), the picture of colour ``ci``, and going to one. */
  Card.prototype.at = function () {
    return this.gal.clientWidth ? Math.round(this.gal.scrollLeft / this.gal.clientWidth) : 0;
  };

  Card.prototype.slideOf = function (ci) {
    var src = this.chips[ci] ? this.chips[ci].getAttribute('data-img') : '';
    for (var i = 0; i < this.slides.length; i++) {
      if (this.slides[i].getAttribute('src') === src) { return i; }
    }
    return 0;
  };

  Card.prototype.go = function (i) {
    this.index = i;
    this.gal.scrollLeft = i * this.gal.clientWidth;
    this.mark(i);
  };

  Card.prototype.mark = function (i) {
    each(this.dots, function (dot, n) { dot.setAttribute('aria-current', n === i ? 'true' : 'false'); });
    text(this.counter, (i + 1) + '/' + this.slides.length);
  };

  Card.prototype.boxesOf = function (ci) {
    var out = [];
    each(this.boxes, function (b) {
      if (parseInt(b.getAttribute('data-ci'), 10) === ci) { out.push(b); }
    });
    return out;
  };

  Card.prototype.checkedOf = function (ci) {
    var boxes = this.boxesOf(ci);
    for (var i = 0; i < boxes.length; i++) { if (boxes[i].checked) { return boxes[i]; } }
    return null;
  };

  Card.prototype.picked = function () {
    var out = [];
    each(this.boxes, function (b) { if (b.checked) { out.push(b); } });
    return out;
  };

  /* The checkbox of colour ``ci`` in the chosen size (null: a size is missing). */
  Card.prototype.boxFor = function (ci) {
    var boxes = this.boxesOf(ci);
    if (boxes.length === 1) { return boxes[0]; }
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].getAttribute('data-size') === this.size) { return boxes[i]; }
    }
    return null;
  };

  Card.prototype.warnSize = function () {
    addClass(this.sizesBox, 'is-warn');
    toast(MSG.needSize);
  };

  Card.prototype.tapColour = function (ci) {
    this.shown = ci;
    this.go(this.slideOf(ci));
    if (!this.picked().length) {
      this.ticks[ci] = !this.ticks[ci];
    } else if (this.ticks[ci]) {
      this.ticks[ci] = false;
      each(this.boxesOf(ci), function (b) { b.checked = false; });
    } else {
      var box = this.boxFor(ci);
      if (!box) {
        this.warnSize();
      } else if (Picker.count() >= Picker.max) {
        toast(MSG.cap.replace('{n}', Picker.max));
      } else {
        box.checked = true;
        this.ticks[ci] = true;
      }
    }
    this.render();
    Picker.update();
  };

  Card.prototype.tapSize = function (label) {
    var self = this;
    this.size = label;
    each(this.picked(), function (b) {        // picked already: the new size for each of her colours
      var ci = parseInt(b.getAttribute('data-ci'), 10);
      var other = self.boxFor(ci);
      if (other && other !== b) { b.checked = false; other.checked = true; }
    });
    removeClass(this.sizesBox, 'is-warn');
    this.render();
    Picker.update();
  };

  Card.prototype.tapPick = function () {
    var self = this;
    var picked = this.picked();
    if (picked.length) {
      each(picked, function (b) { b.checked = false; });
    } else {
      var boxes = [];
      var missing = false;
      each(this.ticks, function (ticked, ci) {
        if (!ticked) { return; }
        var box = self.boxFor(ci);
        if (box) { boxes.push(box); } else { missing = true; }
      });
      if (!boxes.length && !missing) { toast(MSG.needColour); return; }
      if (missing) { this.warnSize(); return; }
      if (Picker.count() + boxes.length > Picker.max) { toast(MSG.cap.replace('{n}', Picker.max)); return; }
      each(boxes, function (b) { b.checked = true; });
    }
    this.render();
    Picker.update();
  };

  Card.prototype.render = function () {
    var self = this;
    var n = this.picked().length;
    each(this.chips, function (chip, i) {
      press(chip, self.ticks[i]);
      setClass(chip, 'is-picked', !!self.checkedOf(i));
    });
    if (!this.sizesBox.children.length) {
      each(this.sizes, function (label) {
        var s = doc.createElement('button');
        s.type = 'button';
        s.className = 'chip';
        s.textContent = label;
        on(s, 'click', function () { self.tapSize(label); });
        self.sizesBox.appendChild(s);
      });
    }
    each(this.sizesBox.children, function (s) { press(s, s.textContent === self.size); });
    press(this.pickBtn, n > 0);
    text(this.pickBtn, n > 1 ? MSG.pickedMany.replace('{n}', n) : n ? MSG.picked : MSG.pick);
    setClass(this.el, 'is-picked', n > 0);
    text(this.badge, n ? MSG.badge + (n > 1 ? ' ' + n : '') : '');
  };

  var Picker = {
    form: null,
    cards: [],
    max: 1,
    pushed: false,

    init: function (form) {
      this.form = form;
      this.max = parseInt(form.getAttribute('data-max'), 10) || 1;
      var self = this;
      each(qsa('[data-card]', form), function (el) {
        var card = new Card(el);
        self.cards.push(card);
        each(card.chips, function (chip, i) {
          on(chip, 'click', function () { card.tapColour(i); });
        });
        on(card.pickBtn, 'click', function () { card.tapPick(); });
        card.render();
        card.go(card.slideOf(card.shown));
        addClass(card.gal, 'is-smooth');
      });
      on(qs('[data-next]'), 'click', function () { self.next(); });
      on(qs('[data-back]', form), 'click', function () { self.back(); });
      on(form, 'submit', function (ev) {
        if (self.count() === 0) {
          ev.preventDefault();
          self.show('pick');
          toast(MSG.none);
        }
      });
      on(window, 'hashchange', function () { self.fromHash(); });
      if (form.getAttribute('data-start') === 'details' && this.count() > 0) {
        this.show('details');
      } else {
        this.fromHash();
      }
      this.update();
    },

    count: function () {
      var n = 0;
      each(this.cards, function (c) { n += c.picked().length; });
      return n;
    },

    update: function () {
      var n = this.count();
      text(qs('[data-count]'), String(n));
      var next = qs('[data-next]');
      if (next) { setClass(next, 'is-off', n === 0); }
    },

    next: function () {
      if (this.count() === 0) { toast(MSG.none); return; }
      if (location.hash === '#details') { this.show('details'); return; }
      this.pushed = true;
      location.hash = 'details';
    },

    back: function () {
      if (this.pushed && location.hash === '#details') {
        this.pushed = false;
        history.back();
        return;
      }
      this.show('pick');
      if (window.history && history.replaceState) {
        history.replaceState(null, '', location.pathname + location.search);
      }
    },

    fromHash: function () {
      this.show(location.hash === '#details' && this.count() > 0 ? 'details' : 'pick');
    },

    show: function (step) {
      var details = step === 'details';
      setClass(this.form, 'on-details', details);
      setClass(doc.body, 'is-details-step', details);
      var bar = qs('#bar');
      if (bar) { setClass(bar, 'is-hidden', details); }
      if (details) {
        this.fillPicked();
      } else {                                        // (a card hidden till now could not scroll its pictures)
        each(this.cards, function (card) { card.go(card.slideOf(card.shown)); });
      }
      window.scrollTo(0, 0);
    },

    fillPicked: function () {
      var list = qs('[data-picked]', this.form);
      if (!list) { return; }
      list.innerHTML = '';
      each(this.cards, function (card) {
        each(card.picked(), function (b) {
          var ci = parseInt(b.getAttribute('data-ci'), 10);
          var chip = card.chips[ci];
          var li = doc.createElement('li');
          var img = doc.createElement('img');
          img.className = 'thumb';
          img.setAttribute('src', chip.getAttribute('data-img'));
          img.setAttribute('width', chip.getAttribute('data-w'));
          img.setAttribute('height', chip.getAttribute('data-h'));
          img.setAttribute('alt', card.name + ' ' + chip.textContent);
          var box = doc.createElement('div');
          box.className = 'it';
          var nm = doc.createElement('b');
          nm.textContent = card.name;
          var sub = doc.createElement('span');
          sub.textContent = chip.textContent + ' · ' + b.getAttribute('data-size');
          box.appendChild(nm);
          box.appendChild(sub);
          li.appendChild(img);
          li.appendChild(box);
          list.appendChild(li);
        });
      });
    }
  };

  /* ------------------------------------------------------- address paste */

  var PROVS = [
    ['北京市', '北京'], ['天津市', '天津'], ['上海市', '上海'], ['重庆市', '重庆'],
    ['河北省', '河北'], ['山西省', '山西'], ['辽宁省', '辽宁'], ['吉林省', '吉林'],
    ['黑龙江省', '黑龙江'], ['江苏省', '江苏'], ['浙江省', '浙江'], ['安徽省', '安徽'],
    ['福建省', '福建'], ['江西省', '江西'], ['山东省', '山东'], ['河南省', '河南'],
    ['湖北省', '湖北'], ['湖南省', '湖南'], ['广东省', '广东'], ['海南省', '海南'],
    ['四川省', '四川'], ['贵州省', '贵州'], ['云南省', '云南'], ['陕西省', '陕西'],
    ['甘肃省', '甘肃'], ['青海省', '青海'], ['台湾省', '台湾'],
    ['内蒙古自治区', '内蒙古'], ['广西壮族自治区', '广西'], ['西藏自治区', '西藏'],
    ['宁夏回族自治区', '宁夏'], ['新疆维吾尔自治区', '新疆'],
    ['香港特别行政区', '香港'], ['澳门特别行政区', '澳门']
  ];
  var MUNI = { '北京市': 1, '天津市': 1, '上海市': 1, '重庆市': 1 };
  var SEP = /^[\s,，;；:：、\/|]+|[\s,，;；:：、\/|]+$/g;

  function trimSep(s) { return String(s || '').replace(SEP, ''); }

  function parseAddress(raw) {
    var out = { name: '', phone: '', province: '', city: '', district: '', address: '' };
    var t = String(raw || '').replace(/[\r\n\t]+/g, ' ');
    t = t.replace(/(收货人|收件人|联系人|姓名|手机号码|手机号|手机|联系电话|电话|所在地区|所在地|详细地址|收货地址|地址)\s*[:：]?/g, ' ');
    t = t.replace(/中国(大陆)?/g, ' ');
    var m = t.match(/(?:\+?86[\s\-]?)?(1[3-9]\d)[\s\-]?(\d{4})[\s\-]?(\d{4})(?!\d)/);
    if (m) {
      out.phone = m[1] + m[2] + m[3];
      t = t.replace(m[0], ' ');
    }
    var best = -1;
    var prov = null;
    var used = '';
    var i;
    for (i = 0; i < PROVS.length; i++) {
      var at = t.indexOf(PROVS[i][0]);
      if (at >= 0 && (best < 0 || at < best)) { best = at; prov = PROVS[i]; used = PROVS[i][0]; }
    }
    if (!prov) {
      for (i = 0; i < PROVS.length; i++) {
        var at2 = t.indexOf(PROVS[i][1]);
        if (at2 >= 0 && (best < 0 || at2 < best)) { best = at2; prov = PROVS[i]; used = PROVS[i][1]; }
      }
    }
    if (!prov) { return out; }
    var before = t.slice(0, best);
    var rest = t.slice(best + used.length);
    if (used === prov[1]) {
      rest = rest.replace(/^(省|市|壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区)/, '');
    }
    rest = trimSep(rest);
    out.province = prov[0];
    if (MUNI[prov[0]]) {
      out.city = prov[0];
      rest = trimSep(rest.replace(new RegExp('^' + prov[1] + '市?'), '').replace(/^市辖区/, ''));
    } else if (prov[0].indexOf('特别行政区') < 0) {
      var cm = rest.match(/^([^\s,，\d]{1,12}?(?:自治州|地区|盟|市))/);
      if (cm) {
        out.city = cm[1];
        rest = trimSep(rest.slice(cm[0].length));
      }
    }
    if (out.city) {
      var dm = rest.match(/^([^\s,，\d]{1,8}?(?:自治县|自治旗|新区|区|县|旗|市))/);
      if (dm) {
        out.district = dm[1];
        rest = trimSep(rest.slice(dm[0].length));
      }
    }
    var nm = trimSep(before);
    if (nm && nm.length <= 12) {
      out.name = nm;
    } else {
      var tail = rest.match(/^(.*\S)\s+([一-龥]{2,4})$/);
      if (tail) { out.name = tail[2]; rest = tail[1]; }
    }
    out.address = trimSep(rest.replace(/\s+/g, ' '));
    return out;
  }

  function field(form, name) { return form.elements ? form.elements[name] : null; }

  function setProvince(select, value) {
    if (!select || !value) { return false; }
    for (var i = 0; i < select.options.length; i++) {
      if (select.options[i].value === value) { select.selectedIndex = i; return true; }
    }
    return false;
  }

  function applyAddress(form, parsed, overwrite) {
    var changed = false;
    var names = ['name', 'phone', 'city', 'district', 'address'];
    for (var i = 0; i < names.length; i++) {
      var el = field(form, names[i]);
      var value = parsed[names[i]];
      if (el && value && (overwrite || !el.value)) { el.value = value; changed = true; }
    }
    var sel = field(form, 'province');
    if (sel && parsed.province && (overwrite || !sel.value)) {
      changed = setProvince(sel, parsed.province) || changed;
    }
    return changed;
  }

  /* A whole address pasted in #paste fills the fields at once (typed, when she
     leaves the box); one pasted into an empty 详细地址 is spread out too. */
  function initPaste(form) {
    var box = qs('#paste', form);
    var msg = qs('[data-paste-msg]', form);
    function run() {
      if (!box || !box.value) { return; }
      var parsed = parseAddress(box.value);
      var ok = parsed.province && applyAddress(form, parsed, true);
      text(msg, ok ? MSG.filled : MSG.notFound);
    }
    on(box, 'paste', function () { setTimeout(run, 0); });
    on(box, 'change', run);
    var addr = field(form, 'address');
    on(addr, 'paste', function () {
      setTimeout(function () {
        var sel = field(form, 'province');
        if (!addr.value || (sel && sel.value)) { return; }
        var parsed = parseAddress(addr.value);
        if (parsed.province && parsed.address) {
          addr.value = '';
          applyAddress(form, parsed, false);
        }
      }, 0);
    });
  }

  /* ------------------------------------------------------- confirm page */

  function initOnce(form) {
    var sent = false;
    on(form, 'submit', function (ev) {
      if (sent) { ev.preventDefault(); return; }
      sent = true;
      each(qsa('button', form), function (b) { addClass(b, 'is-off'); });
    });
  }

  function start() {
    var form = qs('#pickform');
    if (form) {
      Picker.init(form);
      initPaste(form);
    }
    each(qsa('form[data-once]'), initOnce);
    addClass(root, 'js-ready');
  }

  window.SampleSite = { parseAddress: parseAddress };

  try {
    start();
  } catch (err) {
    removeClass(root, 'js-ready');
    removeClass(root, 'js');
  }
})();
