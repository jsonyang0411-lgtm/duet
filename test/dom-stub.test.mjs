import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StubDocument, pageOver } from './dom-stub.mjs';

// The stub is what the page driver's tests stand on: if it is wrong they prove nothing. These pin down what the driver relies on.

const q = (doc, sel) => doc.querySelectorAll(sel);

test('parser: nesting, quoted / unquoted / boolean attributes, void tags, entities, comments, raw style text', () => {
    const doc = new StubDocument(`<div id=a class="x y" data-k='v'><span>a&nbsp;b &amp; c</span><input disabled><!-- gone --><br><p>t</p></div><style>.x { color: red }</style>`);
    const a = doc.getElementById('a');
    assert.equal(a.getAttribute('class'), 'x y');
    assert.equal(a.getAttribute('data-k'), 'v');
    assert.equal(a.children.map((c) => c.localName).join(), 'span,input,br,p');
    assert.equal(a.children[0].textContent, 'a b & c');
    assert.equal(doc.querySelector('input').hasAttribute('disabled'), true);
    assert.equal(doc.querySelector('style').textContent.trim(), '.x { color: red }');
    assert.equal(a.textContent.includes('gone'), false);
});

test('selectors: type, class, id, attribute operators (with the i flag), combinators, :not, :nth-child, :first-child, :disabled, lists', () => {
    const doc = new StubDocument(`
        <ul id="l"><li class="a first">1</li><li class="a">2</li><li class="b">3</li></ul>
        <a href="https://x.test/p" title="Hello">l</a><button disabled>b</button><fieldset disabled><input id="in"></fieldset>
        <div class="MyRow-x">r</div>`);
    assert.equal(q(doc, 'li').length, 3);
    assert.equal(q(doc, 'li.a').length, 2);
    assert.equal(q(doc, '#l > li').length, 3);
    assert.equal(q(doc, 'ul li.b').length, 1);
    assert.equal(q(doc, 'li.a + li').length, 2);
    assert.equal(q(doc, 'li.first ~ li').length, 2);
    assert.equal(q(doc, 'li:not(.a)').length, 1);
    assert.equal(q(doc, 'li:nth-child(2)')[0].textContent, '2');
    assert.equal(q(doc, 'li:first-child').length, 1);
    assert.equal(q(doc, 'li:last-child')[0].textContent, '3');
    assert.equal(q(doc, 'a[href^="https://"]').length, 1);
    assert.equal(q(doc, 'a[href$="/p"]').length, 1);
    assert.equal(q(doc, 'a[title="hello" i]').length, 1);
    assert.equal(q(doc, 'a[title="hello"]').length, 0);
    assert.equal(q(doc, '[class*="row" i]').length, 1);
    assert.equal(q(doc, ':disabled').length, 3, 'the button, the fieldset and the input inside it');
    assert.equal(q(doc, 'button, a').length, 2);
});

test('an invalid selector throws a SyntaxError, like the page does', () => {
    const doc = new StubDocument('<div></div>');
    for (const bad of ['div[', 'div)', '', ':bogus', 'a >', '[x=]']) {
        assert.throws(() => doc.querySelectorAll(bad), (e) => e.name === 'SyntaxError', bad);
    }
});

test('computed style: UA display, hidden attribute, <style> rules, inline style over them, inherited visibility / cursor / pointer-events, link cursor', () => {
    const doc = new StubDocument(`
        <style>.gone { display: none } .hid { visibility: hidden } .p { cursor: pointer }</style>
        <div id="a" class="gone"></div><span id="b"></span><button id="c">x</button><div id="d" hidden></div>
        <div id="e" class="hid"><span id="f">t</span><span id="g" style="visibility: visible">t</span></div>
        <div id="h" class="p"><span id="i">t</span></div><a id="j" href="/x"><span id="k">t</span></a><div id="m" style="pointer-events: none"><i id="n">t</i></div>
        <div id="o" class="gone" style="display:block"></div>`);
    const cs = (id) => doc.computed(doc.getElementById(id));
    assert.equal(cs('a').display, 'none');
    assert.equal(cs('b').display, 'inline');
    assert.equal(cs('c').display, 'inline-block');
    assert.equal(cs('d').display, 'none');
    assert.equal(cs('f').visibility, 'hidden');
    assert.equal(cs('g').visibility, 'visible');
    assert.equal(cs('i').cursor, 'pointer');
    assert.equal(cs('j').cursor, 'pointer');
    assert.equal(cs('k').cursor, 'pointer');
    assert.equal(cs('n').pointerEvents, 'none');
    assert.equal(cs('o').display, 'block', 'inline style wins over the stylesheet');
    assert.equal(cs('c').cursor, 'auto');
});

test('layout: block flow stacks, data-rect overrides, display:none has no box, table cells share a row, inline items wrap', () => {
    const doc = new StubDocument(`
        <div id="a">text</div><div id="b">text</div><div id="c" data-rect="10,500,200,40">x</div>
        <div id="gone" style="display:none">x</div>
        <table><tr id="r"><td id="c1">1</td><td id="c2">2</td></tr></table>
        <div id="w"><button id="b1">one</button><button id="b2">two</button></div>`, { width: 300 });
    const r = (id) => doc.getElementById(id).getBoundingClientRect();
    assert.equal(r('a').top, 0);
    assert.equal(r('a').height, 24);
    assert.equal(r('b').top, 24, 'the second block is below the first');
    assert.deepEqual([r('c').left, r('c').top, r('c').width, r('c').height], [10, 500, 200, 40]);
    assert.equal(doc.getElementById('gone').getClientRects().length, 0);
    assert.equal(r('c1').top, r('c2').top);
    assert.ok(r('c2').left > r('c1').left);
    assert.ok(r('r').height >= 30);
    assert.equal(r('b1').top, r('b2').top, 'two buttons fit on a line of 300');
});

test('elementFromPoint: the deepest element, a positioned z-index above it, pointer-events:none and visibility:hidden skipped, scroll and fixed positions respected', () => {
    const doc = new StubDocument(`
        <div id="box" data-rect="100,100,200,100"><span id="inner" data-rect="120,110,50,20">x</span></div>
        <div id="over" style="position:fixed; z-index:10" data-rect="0,0,1000,600"></div>
        <div id="far" data-rect="0,1500,100,100"></div>`);
    const over = doc.getElementById('over');
    assert.equal(doc.elementFromPoint(130, 115), over, 'the overlay is above everything');
    over.setAttribute('style', 'position:fixed; z-index:10; pointer-events:none');
    assert.equal(doc.elementFromPoint(130, 115).id, 'inner');
    assert.equal(doc.elementFromPoint(250, 190).id, 'box');
    doc.getElementById('inner').setAttribute('style', 'visibility:hidden');
    assert.equal(doc.elementFromPoint(130, 115).id, 'box', 'a hidden element is not hit');
    doc.scrollY = 1000;
    assert.equal(doc.elementFromPoint(50, 550).id, 'far', 'the viewport y of a scrolled page maps to document y + scroll');
    over.setAttribute('style', 'position:fixed; z-index:10');
    assert.equal(doc.elementFromPoint(50, 550), over, 'a fixed element does not scroll');
});

test('scrollIntoView centres the element in the viewport and is clamped to the document', () => {
    const doc = new StubDocument(`<div data-rect="0,0,100,3000" id="tall"></div><div id="t" data-rect="0,2000,100,40"></div><div id="top" data-rect="0,10,100,20"></div>`, { height: 600 });
    doc.getElementById('t').scrollIntoView();
    assert.equal(doc.scrollY, 2020 - 300);
    assert.equal(doc.getElementById('t').getBoundingClientRect().top, 280);
    doc.getElementById('top').scrollIntoView();
    assert.equal(doc.scrollY, 0);
});

test('shadow roots: elements inside are reachable through shadowRoot, retargeted to the host by document.elementFromPoint, exact through shadowRoot.elementFromPoint', () => {
    const doc = new StubDocument('<div id="host" data-rect="10,10,200,50"></div>');
    const host = doc.getElementById('host');
    const root = host.attachShadow({ mode: 'open' });
    doc.add(root, '<button id="sb" data-rect="20,20,80,30">in</button>');
    const sb = root.childNodes[0];
    assert.equal(host.shadowRoot, root);
    assert.equal(sb.getRootNode(), root);
    assert.equal(root.querySelectorAll('button').length, 1);
    assert.equal(doc.querySelectorAll('button').length, 0, 'the light tree does not see into a shadow tree');
    assert.equal(doc.elementFromPoint(40, 30), host);
    assert.equal(root.elementFromPoint(40, 30), sb);
    assert.equal(sb.isConnected, true);
});

test('a click: the events reach listeners, a label forwards to its checkbox, an anchor asks the page to navigate, a link does not take the focus', () => {
    const doc = new StubDocument('<label id="l" data-rect="0,0,100,24"><input id="cb" type="checkbox"><span id="t">All</span></label><a id="a" href="/next" data-rect="0,40,80,24">go</a><input id="tx" data-rect="0,80,100,24">');
    const seen = [];
    doc.getElementById('t').addEventListener('click', (e) => seen.push(`span:${e.isTrusted}`));
    doc.getElementById('l').addEventListener('click', () => seen.push('label'));
    doc.mouse('mouseMoved', 30, 12);
    doc.mouse('mousePressed', 30, 12);
    doc.mouse('mouseReleased', 30, 12);
    assert.deepEqual(seen, ['span:true', 'label', 'label'], 'as in a browser, the control gets its own click that bubbles through the label again');
    assert.equal(doc.getElementById('cb').checked, true, 'the label toggled its checkbox');
    const navigated = [];
    doc.onNavigate = (a) => navigated.push(a.href);
    doc.mouse('mousePressed', 30, 50);
    doc.mouse('mouseReleased', 30, 50);
    assert.deepEqual(navigated, ['https://fxg.jinritemai.com/next']);
    doc.mouse('mousePressed', 30, 90);
    doc.mouse('mouseReleased', 30, 90);
    assert.equal(doc.activeElement.id, 'tx', 'a click on a text field focuses it');
    assert.equal(doc.insertText('ab'), true);
    assert.equal(doc.getElementById('tx').value, 'ab');
});

test('a form: a submit control (a button without a type, type=submit, an image input) sends it to its action or its own formaction; type=button, reset and a disabled control do not', () => {
    const doc = new StubDocument(`<form action="/save" method="post"><button id="b1" data-rect="0,0,60,24">a</button><button id="b2" type="button" data-rect="0,30,60,24">b</button><button id="b3" type="reset" data-rect="0,60,60,24">c</button><button id="b4" formaction="/other" data-rect="0,90,60,24">d</button><input id="b5" type="submit" value="e" data-rect="0,120,60,24"><button id="b6" disabled data-rect="0,150,60,24">f</button></form><button id="b7" form="f2" data-rect="0,180,60,24">g</button><form id="f2" action="/two"></form><button id="b8" data-rect="0,210,60,24">h</button>`);
    const navigated = [];
    doc.onNavigate = (a) => navigated.push(a.href.replace('https://fxg.jinritemai.com', ''));
    const click = (id) => { const r = doc.getElementById(id).getBoundingClientRect(); const x = r.left + 5; const y = r.top + 5; doc.mouse('mouseMoved', x, y); doc.mouse('mousePressed', x, y); doc.mouse('mouseReleased', x, y); };
    for (const id of ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8']) click(id);
    assert.deepEqual(navigated, ['/save', '/other', '/save', '/two']);
});

test('a press and a release on different elements is no click; hover events fire once per element', () => {
    const doc = new StubDocument('<button id="a" data-rect="0,0,50,20">a</button><button id="b" data-rect="0,40,50,20">b</button>');
    doc.mouse('mousePressed', 10, 10);
    doc.mouse('mouseReleased', 10, 50);
    assert.equal(doc.clicks.length, 0);
    const events = [];
    doc.getElementById('a').addEventListener('mouseenter', () => events.push('enter-a'));
    doc.getElementById('a').addEventListener('mouseleave', () => events.push('leave-a'));
    doc.mouse('mouseMoved', 10, 10);
    doc.mouse('mouseMoved', 12, 12);
    doc.mouse('mouseMoved', 10, 50);
    assert.deepEqual(events, ['enter-a', 'leave-a']);
});

test('pageOver: the in-page source runs against the stub and answers like returnByValue (JSON, undefined dropped)', () => {
    const doc = new StubDocument('<button data-rect="0,0,60,24">确 定</button>');
    const page = pageOver(doc);
    assert.deepEqual(page.evaluate('({a: 1, b: undefined, c: [1, 2]})'), { a: 1, c: [1, 2] });
    assert.equal(page.evaluate('undefined'), undefined);
    const r = page.call('prepare', { q: { kind: 'action', text: '确定' }, mode: 'click' });
    assert.equal(r.ok, true);
    assert.equal(r.tag, 'button');
    assert.deepEqual([r.x, r.y], [30, 12]);
    assert.deepEqual(Object.getPrototypeOf(r), Object.prototype, 'the result is a plain object of this realm');
    assert.equal(page.evaluate('location.origin'), 'https://fxg.jinritemai.com');
    assert.equal(page.evaluate('innerWidth'), 1000);
});

// ---- the event model the page driver's guards stand on (what a browser does, as far as the driver relies on it)
test('window capture listeners run first, in the order they were added; stopImmediatePropagation keeps the page\'s own listeners from running; composedPath runs from the target up to the document', () => {
    const doc = new StubDocument('<div id="o"><button id="b" data-rect="0,0,80,24">a</button></div>');
    const page = pageOver(doc);
    const seen = [];
    doc.getElementById('b').addEventListener('mousedown', (e) => seen.push(`page:${e.isTrusted}`));
    page.sandbox.addEventListener('mousedown', (e) => { seen.push(`first:${e.composedPath().map((n) => n.id || n.localName || 'document').join('>')}`); }, true);
    page.sandbox.addEventListener('mousedown', (e) => { seen.push('second'); e.stopImmediatePropagation(); }, true);
    page.sandbox.addEventListener('mousedown', () => seen.push('third'), true);
    page.sandbox.addEventListener('mousedown', () => seen.push('bubble'), false);
    doc.mouse('mousePressed', 10, 10);
    assert.deepEqual(seen, ['first:b>o>body>html>document', 'second'], 'the third capture listener, the page\'s and the bubble one never ran');
    const off = [];
    const fn = () => off.push(1);
    page.sandbox.addEventListener('keydown', fn, true);
    page.sandbox.removeEventListener('keydown', fn, true);
    doc.getElementById('b').focus();
    doc.pressKey('a');
    assert.deepEqual(off, [], 'a removed listener does not run (a bubble one is not removed by a capture removal)');
    const bubble = [];
    const g = () => bubble.push(1);
    page.sandbox.addEventListener('keydown', g, false);
    page.sandbox.removeEventListener('keydown', g, true);
    doc.pressKey('a');
    assert.deepEqual(bubble, [1]);
});

test('a pointer press: pointerdown then mousedown; cancelling pointerdown suppresses the mouse events of the press and release, and the click still comes', () => {
    const doc = new StubDocument('<button id="b" data-rect="0,0,80,24">a</button>');
    const page = pageOver(doc);
    const seen = [];
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) doc.getElementById('b').addEventListener(type, (e) => seen.push(`${type}:${e.isTrusted}`));
    doc.mouse('mousePressed', 10, 10);
    doc.mouse('mouseReleased', 10, 10);
    assert.deepEqual(seen, ['pointerdown:true', 'mousedown:true', 'pointerup:true', 'mouseup:true', 'click:true']);
    seen.length = 0;
    page.sandbox.addEventListener('pointerdown', (e) => e.preventDefault(), true);
    doc.mouse('mousePressed', 10, 10);
    doc.mouse('mouseReleased', 10, 10);
    assert.deepEqual(seen, ['pointerdown:true', 'pointerup:true', 'click:true'], 'the page still sees the events of its own element (only stopImmediatePropagation hides them), but no mouse events');
    assert.equal(doc.clicks.length, 2);
});

test('a cancelled click has no default action: a link does not navigate, a checkbox does not toggle; a script\'s element.click() is not trusted', () => {
    const doc = new StubDocument('<a id="a" href="/next" data-rect="0,0,80,24">go</a><label data-rect="0,40,80,24"><input id="cb" type="checkbox">x</label>');
    const page = pageOver(doc);
    const navigated = [];
    doc.onNavigate = (a) => navigated.push(a.href);
    page.sandbox.addEventListener('click', (e) => e.preventDefault(), true);
    doc.mouse('mousePressed', 10, 10);
    doc.mouse('mouseReleased', 10, 10);
    doc.mouse('mousePressed', 10, 50);
    doc.mouse('mouseReleased', 10, 50);
    assert.deepEqual(navigated, []);
    assert.equal(doc.getElementById('cb').checked, false);
    const trusted = [];
    doc.getElementById('a').addEventListener('click', (e) => trusted.push(e.isTrusted));
    doc.getElementById('a').click();
    assert.deepEqual(trusted, [false]);
});

test('inserted text and a Backspace ask the page first (beforeinput, cancelable); a cancelled one changes nothing; Enter on a button or a link is a click unless keydown was cancelled', () => {
    const doc = new StubDocument('<input id="i" data-rect="0,0,100,24"><button id="b" data-rect="0,40,60,24">ok</button><a id="l" href="/x" data-rect="0,80,60,24">l</a>');
    const page = pageOver(doc);
    doc.getElementById('i').focus();
    assert.equal(doc.insertText('ab'), true);
    assert.equal(doc.getElementById('i').value, 'ab');
    const types = [];
    let cancel = false;
    page.sandbox.addEventListener('beforeinput', (e) => { types.push(`${e.inputType}:${e.isTrusted}`); if (cancel) e.preventDefault(); }, true);
    cancel = true;
    assert.equal(doc.insertText('cd'), false);
    doc.pressKey('Backspace');
    assert.equal(doc.getElementById('i').value, 'ab', 'nothing was inserted or deleted');
    cancel = false;
    doc.pressKey('Backspace');
    assert.equal(doc.getElementById('i').value, 'a');
    assert.deepEqual(types, ['insertText:true', 'deleteContentBackward:true', 'deleteContentBackward:true']);
    const navigated = [];
    doc.onNavigate = (a) => navigated.push(a.href);
    doc.getElementById('b').focus();
    doc.pressKey('Enter');
    doc.getElementById('l').focus();
    doc.pressKey('Enter');
    assert.deepEqual(doc.clicks.map((c) => c.el.id), ['b', 'l']);
    assert.equal(navigated.length, 1);
    page.sandbox.addEventListener('keydown', (e) => e.preventDefault(), true);
    doc.pressKey('Enter');
    assert.equal(doc.clicks.length, 2, 'a cancelled keydown activates nothing');
});

test('getAnimations answers what a test put on the element; <base> is an element without a box; the window has timers that never keep the process alive', () => {
    const doc = new StubDocument('<base target="_blank"><div id="d" data-rect="0,0,10,10">x</div>');
    const d = doc.getElementById('d');
    assert.deepEqual(d.getAnimations(), []);
    d.animations = [{ playState: 'running', effect: { getComputedTiming: () => ({ iterations: 1, endTime: 200 }) } }];
    assert.equal(d.getAnimations().length, 1);
    assert.equal(doc.querySelector('base[target]').getAttribute('target'), '_blank');
    assert.equal(doc.rectOf(doc.querySelector('base')), null);
    const page = pageOver(doc);
    const t = page.sandbox.setTimeout(() => {}, 100000);
    page.sandbox.clearTimeout(t);
});
