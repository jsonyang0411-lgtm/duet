import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeTab } from './page-driver-helpers.mjs';

// Targeting is the safety of the driver: a target is ONE visible, enabled element, the click point must hit it, and what it refuses it
// refuses in words with counts. These tests run the driver's real shipped in-page source over pages modelled on the back offices.

const box = (extra = '') => `<label class="ant-checkbox-wrapper"><span class="ant-checkbox"><input type="checkbox" class="ant-checkbox-input" style="opacity:0"${extra}><span class="ant-checkbox-inner"></span></span></label>`;
const row = (id, title, actions = ['编辑', '下架', '删除']) => `<tr class="ant-table-row" data-row-key="${id}"><td>${box()}</td><td>${id}</td><td>${title}</td><td>${actions.map((a) => `<a>${a}</a>`).join(' ')}</td></tr>`;
const table = (...rows) => `<div class="ant-table"><table><thead><tr><th>${box()}</th><th>ID</th><th>标题</th><th>操作</th></tr></thead><tbody class="ant-table-tbody">${rows.join('')}</tbody></table></div>`;
const press = (f) => f.callsOf('Input.dispatchMouseEvent').filter((p) => p.type === 'mousePressed');
const clickedIds = (f) => f.doc.clicks.map((c) => c.el.id || c.el.localName);
const only = (r) => r.steps[r.steps.length - 1];
const detail = (r, i = 0) => r.steps[i].detail;

// ------------------------------------------------------------------------------------------------ text: exact, contains, normalised
test('text is exact by default: "确定" does not click "确定并继续"; contains is explicit and then two matches are ambiguous', async () => {
    const f = fakeTab('<button id="a">确定</button><button id="b">确定并继续</button>');
    const exact = await f.run([{ do: 'click', text: '确定' }]);
    assert.equal(exact.ok, true);
    assert.deepEqual(clickedIds(f), ['a']);
    const g = fakeTab('<button id="a">确定</button><button id="b">确定并继续</button>');
    const loose = await g.run([{ do: 'click', text: '确定', contains: true }]);
    assert.equal(loose.ok, false);
    assert.equal(detail(loose).error, 'AMBIGUOUS');
    assert.equal(detail(loose).n, 2);
    assert.equal(press(g).length, 0, 'ambiguous: nothing was pressed');
    const h = fakeTab('<button id="a">确定</button><button id="b">确定并继续</button>');
    const one = await h.run([{ do: 'click', text: '并继续', contains: true }]);
    assert.equal(one.ok, true);
    assert.deepEqual(clickedIds(h), ['b']);
});

test('text is compared after normalising: extra spaces, nbsp, full-width space, line breaks, a space between two Han characters', async () => {
    for (const label of ['  确  定  ', '确&nbsp;定', '确　定', '确\n定', '<span>确</span><span>定</span>', '确 定', '确\u200b定', '\ufeff确定', '确定\u2060', '确\u200d 定']) {
        const f = fakeTab(`<button id="a">${label}</button>`);
        const r = await f.run([{ do: 'click', text: '确定' }]);
        assert.equal(r.ok, true, JSON.stringify(label));
        assert.deepEqual(clickedIds(f), ['a']);
    }
    const f = fakeTab('<button id="a">确定</button>');
    assert.equal((await f.run([{ do: 'click', text: '确 定' }])).ok, true, 'the needle is normalised the same way');
    const g = fakeTab('<button id="a">Save draft</button><button id="b">Savedraft</button>');
    assert.equal((await g.run([{ do: 'click', text: 'Save draft' }])).ok, true);
    assert.deepEqual(clickedIds(g), ['a'], 'a space between Latin words is not ignored');
});

test('whitespace around a label does not count against it: a template that indents a two-character button with hundreds of spaces still finds it', async () => {
    const pad = `\n${' '.repeat(150)}`;
    const f = fakeTab(`<button id="t">${pad}保存${pad}</button><p id="p">${pad}已保存${pad}</p>`);
    assert.equal((await f.run([{ do: 'click', text: '保存' }, { do: 'exists', text: '已保存', expect: true }])).ok, true);
    assert.deepEqual(clickedIds(f), ['t']);
});
test('what is hidden inside a control does not count against it: a button that holds a long hidden tooltip is still found by its visible label', async () => {
    const f = fakeTab(`<button id="t">下架<span style="display:none">${'说明'.repeat(400)}</span></button><p id="p">已下架<span style="display:none">${'说明'.repeat(400)}</span></p>`);
    assert.equal((await f.run([{ do: 'click', text: '下架' }, { do: 'exists', text: '已下架', expect: true }])).ok, true);
    assert.deepEqual(clickedIds(f), ['t']);
});
test('an element with more than 2000 characters of text is a container, not a control or a line of text: it is never found by text', async () => {
    const f = fakeTab(`<button id="t">保存<span style="display:none">${'x'.repeat(2100)}</span></button>`);
    assert.equal(detail(await f.run([{ do: 'click', text: '保存', timeoutMs: 300 }])).error, 'NOT_FOUND');
    const g = fakeTab(`<button id="t">保存<span style="display:none">${'x'.repeat(1900)}</span></button>`);
    assert.equal((await g.run([{ do: 'click', text: '保存' }])).ok, true);
});
test('contains does not match a giant clickable wrapper by something deep inside it: a label of more than 400 characters is not a candidate', async () => {
    const f = fakeTab(`<a class="ant-btn" href="#x" data-rect="0,0,400,30">${'字'.repeat(500)}下架</a>`);
    assert.equal(detail(await f.run([{ do: 'click', text: '下架', contains: true, timeoutMs: 300 }])).error, 'NOT_FOUND');
    const g = fakeTab(`<a class="ant-btn" href="#x" data-rect="0,0,400,30">${'字'.repeat(300)}下架</a>`);
    assert.equal((await g.run([{ do: 'click', text: '下架', contains: true }])).ok, true, 'a long label below the cap is fine');
});
test('the size limits are exact: 2000 characters of text is still a control and a line of text (2001 is a container); a contains label of 400 characters is a candidate (401 is not)', async () => {
    const control = (hidden) => fakeTab(`<button id="t">保存<span style="display:none">${'x'.repeat(hidden)}</span></button>`);
    assert.equal((await control(1998).run([{ do: 'click', text: '保存' }])).ok, true, '2 + 1998 = 2000 characters');
    assert.equal(detail(await control(1999).run([{ do: 'click', text: '保存', timeoutMs: 300 }])).error, 'NOT_FOUND', '2 + 1999 = 2001 characters');
    const wrapper = (n) => fakeTab(`<a class="ant-btn" href="#x" data-rect="0,0,400,30">${'字'.repeat(n)}下架</a>`);
    assert.equal((await wrapper(398).run([{ do: 'click', text: '下架', contains: true }])).ok, true, 'a label of 400 characters');
    assert.equal(detail(await wrapper(399).run([{ do: 'click', text: '下架', contains: true, timeoutMs: 300 }])).error, 'NOT_FOUND', 'a label of 401 characters');
    // the lines of text that exists / count / waitFor look at have the same limit
    const line = (n) => fakeTab(`<p id="p">${'x'.repeat(n)} 需要的文字</p>`);
    assert.equal((await line(1994).run([{ do: 'exists', text: '需要的文字', contains: true, expect: true, timeoutMs: 300 }])).ok, true, '1994 + 6 = 2000 characters');
    assert.equal((await line(1995).run([{ do: 'exists', text: '需要的文字', contains: true, expect: false, timeoutMs: 300 }])).ok, true, '1995 + 6 = 2001 characters: not a line of text');
    assert.equal(detail(await line(1995).run([{ do: 'count', text: '需要的文字', contains: true, expect: 1, timeoutMs: 300 }])).error, 'ASSERTION');
});
test('text is case sensitive', async () => {
    const f = fakeTab('<button>OK</button>');
    const r = await f.run([{ do: 'click', text: 'ok', timeoutMs: 300 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'NOT_FOUND');
});

// ------------------------------------------------------------------------------------------------ what counts as clickable
const KINDS = [
    ['a button', '<button id="t">保存</button>'],
    ['a link without an href', '<a id="t">保存</a>'],
    ['a link with an href to the same page', '<a id="t" href="#top">保存</a>'],
    ['role=button', '<div id="t" role="button">保存</div>'],
    ['role=switch', '<div id="t" role="switch" aria-checked="false">保存</div>'],
    ['role=checkbox', '<span id="t" role="checkbox" aria-checked="false">保存</span>'],
    ['role=menuitem', '<li id="t" role="menuitem">保存</li>'],
    ['role=tab', '<div id="t" role="tab">保存</div>'],
    ['role=option', '<div id="t" role="option">保存</div>'],
    ['an input of type button (its value)', '<input id="t" type="button" value="保存">'],
    ['an input of type submit (its value)', '<input id="t" type="submit" value="保存">'],
    ['an ovui-* class', '<div id="t" class="ovui-button ovui-button-primary">保存</div>'],
    ['an ant-* class', '<span id="t" class="ant-btn ant-btn-link">保存</span>'],
    ['an arco-* class', '<div id="t" class="arco-btn arco-btn-primary">保存</div>'],
    ['a byted-* class', '<div id="t" class="byted-btn">保存</div>'],
    ['a semi-* class', '<div id="t" class="semi-button semi-button-primary">保存</div>'],
    ['an ant tab class', '<div id="t" class="ant-tabs-tab">保存</div>'],
    ['an ant dropdown item class', '<li id="t" class="ant-dropdown-menu-item">保存</li>'],
    ['an ant checkbox wrapper', '<label id="t" class="ant-checkbox-wrapper"><span class="ant-checkbox"><input type="checkbox"></span><span>保存</span></label>'],
    ['an element with tabindex', '<div id="t" tabindex="0">保存</div>'],
    ['an element with an onclick attribute', '<span id="t" onclick="go()">保存</span>'],
    ['an element with cursor:pointer', '<span id="t" style="cursor:pointer">保存</span>'],
    ['a label', '<label id="t">保存</label>'],
    ['an element whose only label is its aria-label', '<span id="t" role="button" aria-label="保存"></span>'],
];
for (const [name, html] of KINDS) {
    test(`clickable by text: ${name}`, async () => {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', text: '保存' }]);
        assert.equal(r.ok, true, JSON.stringify(r.steps[0]));
        assert.equal(f.doc.getElementById('t').contains(f.doc.clicks[0].el), true, 'the click landed on the element or inside it');
    });
}
test('a plain element with text is NOT a click target by text, but is for observation', async () => {
    const f = fakeTab('<div id="plain">保存</div><p>保存成功</p>');
    const r = await f.run([{ do: 'click', text: '保存', timeoutMs: 300 }, { do: 'exists', text: '保存', expect: true }]);
    assert.equal(r.steps[0].ok, false);
    assert.equal(detail(r).error, 'NOT_FOUND');
    assert.equal(press(f).length, 0);
    const g = fakeTab('<div id="plain">保存</div>');
    assert.equal((await g.run([{ do: 'exists', text: '保存', expect: true }])).ok, true);
});

test('a decoration inside a control is not a second match, and a class wrapper around a control is not either', async () => {
    const cases = [
        '<button id="t" class="ant-btn"><span>下架</span></button>',
        '<button id="t" class="ant-btn"><span class="ant-btn-inner">下架</span></button>',
        '<div class="ovui-button"><button id="t">下架</button></div>',
        '<a id="t" href="#x"><span class="ant-tag">下架</span></a>',
        '<div class="ant-dropdown-menu-item"><a id="t">下架</a></div>',
    ];
    for (const html of cases) {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', text: '下架' }]);
        assert.equal(r.ok, true, html);
        assert.equal(detail(r).matched, 1, html);
        assert.equal(f.doc.clicks.length, 1, html);
    }
    const f = fakeTab('<div class="ovui-button"><div class="ovui-button-inner">下架</div></div>');
    const r = await f.run([{ do: 'click', text: '下架' }]);
    assert.equal(r.ok, true, 'two class hints with the same label nested: one of them');
    assert.equal(detail(r).matched, 1);
});

test('two separate controls with the same label are ambiguous, however alike', async () => {
    const f = fakeTab('<button>下架</button><button>下架</button>');
    const r = await f.run([{ do: 'click', text: '下架' }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'AMBIGUOUS');
    assert.equal(detail(r).n, 2);
    assert.match(detail(r).message, /2 visible elements match text "下架"/);
    assert.match(detail(r).message, /never clicks "the first"/);
    assert.equal(press(f).length, 0);
    assert.equal(f.callsOf('Input.dispatchMouseEvent').length, 0, 'not even a pointer move');
});

test('an ambiguity error says how the matches are placed: in a dialog, in a row, disabled', async () => {
    const f = fakeTab(`<div role="dialog" id="d"><button>确定</button></div><table><tr><td><button>确定</button></td></tr></table><button disabled>确定</button>`);
    const r = await f.run([{ do: 'click', text: '确定' }]);
    const d = detail(r);
    assert.equal(d.error, 'AMBIGUOUS');
    assert.equal(d.n, 3);
    assert.equal(d.inDialog, 1);
    assert.equal(d.inRow, 1);
    assert.equal(d.disabled, 1);
});

test('nth (0-based, document order among the visible matches) picks one; it never rescues an ambiguous target by itself being absent', async () => {
    for (const n of [0, 1, 2]) {
        const f = fakeTab('<button id="a">删除</button><button id="b">删除</button><button id="c">删除</button>');
        const r = await f.run([{ do: 'click', text: '删除', nth: n }]);
        assert.equal(r.ok, true);
        assert.deepEqual(clickedIds(f), [['a', 'b', 'c'][n]]);
        assert.equal(detail(r).matched, 3);
    }
    const f = fakeTab('<button id="a">删除</button><button id="b" style="display:none">删除</button><button id="c">删除</button>');
    assert.equal((await f.run([{ do: 'click', text: '删除', nth: 1 }])).ok, true);
    assert.deepEqual(clickedIds(f), ['c'], 'a hidden match does not count in the numbering');
});

test('nth beyond the matches keeps looking until the time is up, then says how many there were', async () => {
    const f = fakeTab('<button>删除</button><button>删除</button>');
    const r = await f.run([{ do: 'click', text: '删除', nth: 5, timeoutMs: 400 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'NTH_OUT_OF_RANGE');
    assert.equal(detail(r).n, 2);
    assert.equal(press(f).length, 0);
    const edge = await f.run([{ do: 'click', text: '删除', nth: 2, timeoutMs: 400 }]);
    assert.equal(detail(edge).error, 'NTH_OUT_OF_RANGE', 'nth equal to the number of matches is one past the last');
    assert.equal(detail(edge).n, 2);
    assert.equal(press(f).length, 0);
});

test('an element that appears while the step waits is found (the step polls until its timeout)', async () => {
    const f = fakeTab('<div id="host"></div>');
    f.clock.after(700, () => f.doc.add(f.doc.getElementById('host'), '<button id="late">好</button>'));
    const r = await f.run([{ do: 'click', text: '好' }]);
    assert.equal(r.ok, true);
    assert.ok(r.steps[0].ms >= 700);
    assert.deepEqual(clickedIds(f), ['late']);
});

test('nothing found is an error after the timeout, with the timeout in it — not before', async () => {
    const f = fakeTab('<button>其他</button>');
    const t0 = f.clock.now();
    const r = await f.run([{ do: 'click', text: '没有', timeoutMs: 2500 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'NOT_FOUND');
    assert.ok(r.steps[0].ms >= 2500 && r.steps[0].ms < 2800, `waited ${r.steps[0].ms}`);
    assert.match(detail(r).message, /no visible element matches text "没有"/);
    assert.equal(f.clock.now() - t0 >= 2500, true);
});

// ------------------------------------------------------------------------------------------------ visible and enabled
test('hidden elements are not targets: display:none, hidden, visibility:hidden, opacity:0, a hidden ancestor, no size', async () => {
    const hidden = [
        '<button style="display:none">下架</button>',
        '<button hidden>下架</button>',
        '<button style="visibility:hidden">下架</button>',
        '<button style="opacity:0">下架</button>',
        '<div style="display:none"><button>下架</button></div>',
        '<div style="opacity:0"><button>下架</button></div>',
        '<button data-rect="0,0,0,0">下架</button>',
        '<div style="visibility:hidden"><button>下架</button></div>',
    ];
    for (const html of hidden) {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', text: '下架', timeoutMs: 300 }]);
        assert.equal(r.ok, false, html);
        assert.equal(detail(r).error, 'HIDDEN', html);
        assert.equal(press(f).length, 0, html);
    }
});

test('a hidden duplicate does not make a visible target ambiguous', async () => {
    const f = fakeTab('<button id="ghost" style="display:none">确定</button><button id="real">确定</button>');
    const r = await f.run([{ do: 'click', text: '确定' }]);
    assert.equal(r.ok, true);
    assert.deepEqual(clickedIds(f), ['real']);
});

const DISABLED = [
    ['the disabled attribute', '<button id="t" disabled>提交</button>'],
    ['aria-disabled', '<div id="t" role="button" aria-disabled="true">提交</div>'],
    ['a disabled class of the design system', '<a id="t" class="ant-btn ant-btn-disabled">提交</a>'],
    ['an is-disabled class', '<span id="t" class="ovui-button is-disabled">提交</span>'],
    ['a disabled fieldset around it', '<fieldset disabled><button id="t">提交</button></fieldset>'],
    ['aria-disabled on an ancestor', '<div aria-disabled="true"><span role="button" id="t">提交</span></div>'],
    ['pointer-events:none', '<button id="t" style="pointer-events:none">提交</button>'],
    ['a disabled class on the wrapping item', '<li class="ant-menu-item ant-menu-item-disabled"><span id="t" role="menuitem">提交</span></li>'],
];
for (const [name, html] of DISABLED) {
    test(`disabled is not clickable: ${name}`, async () => {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', text: '提交', timeoutMs: 300 }]);
        assert.equal(r.ok, false);
        assert.equal(detail(r).error, 'DISABLED');
        assert.match(detail(r).message, /is disabled/);
        assert.equal(press(f).length, 0);
        assert.equal(f.doc.clicks.length, 0);
    });
}
test('a control that is disabled: a synthetic click refuses it too; one that becomes disabled when the pointer arrives is caught before the press', async () => {
    for (const html of ['<button id="t" disabled>提交</button>', '<div id="t" role="button" aria-disabled="true">提交</div>']) {
        const f = fakeTab(html);
        assert.equal(detail(await f.run([{ do: 'click', text: '提交', synthetic: true, timeoutMs: 300 }])).error, 'DISABLED', html);
        assert.equal(f.doc.clicks.length, 0, html);
    }
    const g = fakeTab('<button id="t" data-rect="10,10,80,30">提交</button>');
    g.doc.getElementById('t').addEventListener('mouseenter', () => g.doc.getElementById('t').setAttribute('disabled', ''));
    const r = await g.run([{ do: 'click', text: '提交', timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'DISABLED');
    assert.equal(press(g).length, 0, 'moved, never pressed');
    assert.equal(g.doc.clicks.length, 0);
});
test('a control that becomes enabled while the step waits is clicked then, not before', async () => {
    const f = fakeTab('<button id="go" disabled>提交</button>');
    f.clock.after(900, () => f.doc.getElementById('go').removeAttribute('disabled'));
    const r = await f.run([{ do: 'click', text: '提交' }]);
    assert.equal(r.ok, true);
    assert.ok(r.steps[0].ms >= 900);
    assert.equal(f.doc.clicks.length, 1);
});

// ------------------------------------------------------------------------------------------------ the click point
test('a click that would land on something else is refused: an overlay covers the target', async () => {
    const f = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button><div id="mask" class="ant-spin-container" style="position:fixed; z-index:99" data-rect="0,0,1000,600"></div>');
    const r = await f.run([{ do: 'click', text: '下架', timeoutMs: 400 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'COVERED');
    assert.equal(detail(r).by, 'div.ant-spin-container');
    assert.match(detail(r).message, /covered by div\.ant-spin-container/);
    assert.equal(press(f).length, 0, 'never click through an overlay');
    assert.equal(f.callsOf('Input.dispatchMouseEvent').length, 0);
    assert.equal(f.doc.clicks.length, 0);
});
test('an overlay that goes away while the step waits lets the click through afterwards', async () => {
    const f = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button><div id="mask" style="position:fixed; z-index:99" data-rect="0,0,1000,600"></div>');
    f.clock.after(600, () => f.doc.getElementById('mask').remove());
    const r = await f.run([{ do: 'click', text: '下架' }]);
    assert.equal(r.ok, true);
    assert.deepEqual(clickedIds(f), ['t']);
});
test('an overlay with pointer-events:none, or one that is behind the target, does not cover it', async () => {
    const f = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button><div style="position:fixed; z-index:99; pointer-events:none" data-rect="0,0,1000,600"></div>');
    assert.equal((await f.run([{ do: 'click', text: '下架' }])).ok, true);
    const g = fakeTab('<div style="position:fixed; z-index:1" data-rect="0,0,1000,600"></div><button id="t" style="position:relative; z-index:5" data-rect="100,100,80,30">下架</button>');
    assert.equal((await g.run([{ do: 'click', text: '下架' }])).ok, true);
});
test('a target covered only at its centre is covered: the point is the centre of the visible part', async () => {
    const f = fakeTab('<button id="t" data-rect="100,100,200,40">下架</button><div id="dot" style="position:fixed; z-index:9" data-rect="190,110,20,20"></div>');
    const r = await f.run([{ do: 'click', text: '下架', timeoutMs: 300 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'COVERED');
});
test('a target below the fold is scrolled into view first, and the click goes to a point inside the viewport', async () => {
    const f = fakeTab('<div data-rect="0,0,100,4000"></div><button id="t" data-rect="100,3000,80,30">下架</button>', { doc: { height: 600 } });
    const r = await f.run([{ do: 'click', text: '下架' }]);
    assert.equal(r.ok, true);
    assert.ok(f.doc.scrollY > 2000);
    const p = press(f)[0];
    assert.ok(p.y >= 0 && p.y <= 600 && p.x >= 100 && p.x <= 180, JSON.stringify(p));
    assert.deepEqual(clickedIds(f), ['t']);
});
test('the pointer goes to the element, then the press and release at the same point with clickCount 1 — a trusted sequence', async () => {
    const f = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button>');
    await f.run([{ do: 'click', text: '下架' }]);
    const mouse = f.callsOf('Input.dispatchMouseEvent');
    assert.deepEqual(mouse.map((m) => m.type), ['mouseMoved', 'mousePressed', 'mouseReleased']);
    assert.deepEqual([mouse[0].x, mouse[0].y], [140, 115]);
    assert.ok(mouse.every((m) => m.x === 140 && m.y === 115));
    assert.equal(mouse[1].button, 'left');
    assert.equal(mouse[1].clickCount, 1);
    assert.equal(mouse[2].clickCount, 1);
    assert.equal(f.doc.clicks[0].trusted, true);
});
test('a layout change after the pointer arrived is caught before the press (the point no longer hits the target)', async () => {
    const f = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button><div id="late" style="position:fixed; z-index:9; display:none" data-rect="0,0,1000,600"></div>');
    // the pointer move is what makes the page react, as a hover effect would
    f.doc.getElementById('t').addEventListener('mouseenter', () => f.doc.getElementById('late').setAttribute('style', 'position:fixed; z-index:9'));
    const r = await f.run([{ do: 'click', text: '下架', timeoutMs: 300 }]);
    assert.equal(r.ok, false);
    assert.ok(['MOVED', 'COVERED'].includes(detail(r).error), detail(r).error);
    assert.equal(press(f).length, 0, 'moved, but never pressed');
    assert.equal(f.doc.clicks.length, 0);
    // what the check after the move says about it, on its own
    const g = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button>');
    const q = { kind: 'action', text: '下架' };
    const p = g.page.call('prepare', { q, mode: 'click' });
    assert.equal(g.page.call('verify', { q, x: p.x, y: p.y }).ok, true);
    g.doc.add(g.doc.body, '<div id="cover" style="position:fixed; z-index:9" data-rect="0,0,1000,600"></div>');
    const v = g.page.call('verify', { q, x: p.x, y: p.y });
    assert.deepEqual([v.ok, v.code, v.retry], [false, 'MOVED', true]);
    g.doc.getElementById('cover').remove();
    g.doc.getElementById('t').setAttribute('data-rect', '600,100,80,30');
    assert.equal(g.page.call('verify', { q, x: p.x, y: p.y }).code, 'MOVED', 'the element moved away from the point');
});
test('synthetic: true clicks with element.click() (untrusted) — after the same resolution and the same overlay check', async () => {
    const f = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button>');
    const r = await f.run([{ do: 'click', text: '下架', synthetic: true }]);
    assert.equal(r.ok, true);
    assert.equal(detail(r).via, 'synthetic');
    assert.equal(f.callsOf('Input.dispatchMouseEvent').length, 0);
    assert.equal(f.doc.clicks[0].trusted, false);
    const g = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button><div style="position:fixed; z-index:9" data-rect="0,0,1000,600"></div>');
    const covered = await g.run([{ do: 'click', text: '下架', synthetic: true, timeoutMs: 300 }]);
    assert.equal(detail(covered).error, 'COVERED');
    assert.equal(g.doc.clicks.length, 0, 'a synthetic click does not go through an overlay either');
    const h = fakeTab('<button id="a">下架</button><button id="b">下架</button>');
    assert.equal(detail(await h.run([{ do: 'click', text: '下架', synthetic: true }])).error, 'AMBIGUOUS');
});
test('a click that would land inside a frame is refused: the frame as the target, a container with a frame at its centre, a frame that arrives while the pointer does — what is in there cannot be seen', async () => {
    const f = fakeTab('<button>外面</button><iframe id="fr" data-rect="0,100,500,300"></iframe>');
    const direct = await f.run([{ do: 'click', selector: '#fr', timeoutMs: 300 }]);
    assert.equal(detail(direct).error, 'FRAME_CLICK');
    assert.match(detail(direct).message, /would land inside a frame \(iframe\).*cannot see what is there/);
    assert.equal(press(f).length, 0, 'nothing was pressed');
    assert.equal(f.callsOf('Input.dispatchMouseEvent').length, 0, 'not even the pointer went there');
    for (const tag of ['iframe', 'frame', 'object', 'embed']) {
        const g = fakeTab(`<div id="editor" data-rect="0,100,500,300"><${tag} data-rect="10,110,480,280"></${tag}></div>`);
        const r = await g.run([{ do: 'click', selector: '#editor', timeoutMs: 300 }]);
        assert.equal(detail(r).error, 'FRAME_CLICK', tag);
        assert.equal(press(g).length, 0, tag);
    }
    // the frame that arrives after the pointer has moved: the check before the press catches it (a click), a hover is not a click
    const h = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button>');
    const q = { kind: 'action', text: '下架' };
    const p = h.page.call('prepare', { q, mode: 'click' });
    assert.equal(p.ok, true);
    h.doc.add(h.doc.getElementById('t'), '<iframe data-rect="100,100,80,30"></iframe>');
    const v = h.page.call('verify', { q, x: p.x, y: p.y, click: true });
    assert.deepEqual([v.ok, v.code, v.retry], [false, 'FRAME_CLICK', false]);
    assert.equal(h.page.call('verify', { q, x: p.x, y: p.y }).ok, true, 'the pointer may move over a frame: only a press is refused');
    assert.equal(h.page.call('prepare', { q, mode: 'hover' }).ok, true);
    assert.equal(h.page.call('prepare', { q, mode: 'click' }).code, 'FRAME_CLICK');
    // a hover over a frame is allowed (the driver only moves the pointer)
    const i = fakeTab('<iframe id="fr" data-rect="0,100,500,300"></iframe>');
    assert.equal((await i.run([{ do: 'hover', selector: '#fr' }])).ok, true);
    assert.equal(press(i).length, 0);
    // the whole run: a frame that appears as the pointer arrives (a hover effect) stops the click before the press
    const j = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button>');
    j.doc.getElementById('t').addEventListener('mouseenter', () => j.doc.add(j.doc.getElementById('t'), '<iframe data-rect="100,100,80,30"></iframe>'));
    const jr = await j.run([{ do: 'click', text: '下架', timeoutMs: 300 }]);
    assert.equal(detail(jr).error, 'FRAME_CLICK');
    assert.equal(press(j).length, 0, 'moved, but never pressed');
});
test('a checkbox whose box has a frame on it is refused too, at the first look and at the look after the pointer arrived', async () => {
    const page = '<table><tr><td><div id="cb" role="checkbox" aria-checked="false" data-rect="0,0,30,30">{IN}</div></td><td>1001</td></tr></table>';
    const f = fakeTab(page.replace('{IN}', '<iframe data-rect="0,0,30,30"></iframe>'));
    const r = await f.run([{ do: 'check', row: { containing: '1001' }, timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'FRAME_CLICK');
    assert.equal(f.callsOf('Input.dispatchMouseEvent').length, 0, 'refused at the first look: not even the pointer went there (the look after it is a second wall)');
    const g = fakeTab(page.replace('{IN}', ''));
    const q = { kind: 'action', row: { containing: '1001' } };
    const p = g.page.call('prepare-check', { q, want: true });
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.equal(g.page.call('check-verify', { q, x: p.x, y: p.y }).ok, true);
    g.doc.add(g.doc.getElementById('cb'), '<iframe data-rect="0,0,30,30"></iframe>');
    const v = g.page.call('check-verify', { q, x: p.x, y: p.y });
    assert.deepEqual([v.ok, v.code, v.retry], [false, 'FRAME_CLICK', false]);
});

test('a click that would open a native popup is refused — a <select>, a colour input — a custom (div) select is not', async () => {
    const f = fakeTab('<select id="s" data-rect="10,10,120,24"><option>甲</option><option>乙</option></select><input id="c" type="color" data-rect="10,50,40,24">');
    for (const selector of ['#s', '#c']) {
        const r = await f.run([{ do: 'click', selector, timeoutMs: 300 }]);
        assert.equal(detail(r).error, 'NATIVE_POPUP', selector);
        assert.match(detail(r).message, /would open a native popup.*cannot see or answer it/, selector);
    }
    assert.equal(press(f).length, 0, 'nothing was pressed');
    assert.equal(f.callsOf('Input.dispatchMouseEvent').length, 0);
    const g = fakeTab('<div id="cs" class="ant-select" role="combobox" data-rect="10,10,160,28"><span class="ant-select-selection-item">全部</span></div>');
    assert.equal((await g.run([{ do: 'click', selector: '.ant-select' }])).ok, true, 'a custom select is a div');
    // a select that arrives under the pointer while it moves: caught before the press (a click), a hover is not a click
    const h = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button>');
    const q = { kind: 'action', text: '下架' };
    const p = h.page.call('prepare', { q, mode: 'click' });
    assert.equal(p.ok, true);
    h.doc.add(h.doc.getElementById('t'), '<select data-rect="100,100,80,30"><option>甲</option></select>');
    const v = h.page.call('verify', { q, x: p.x, y: p.y, click: true });
    assert.deepEqual([v.ok, v.code, v.retry], [false, 'NATIVE_POPUP', false]);
    assert.equal(h.page.call('verify', { q, x: p.x, y: p.y }).ok, true, 'only a press is refused');
    assert.equal(h.page.call('prepare', { q, mode: 'hover' }).ok, true);
    assert.equal(h.page.call('prepare', { q, mode: 'click' }).code, 'NATIVE_POPUP');
    // the whole run: a select that appears as the pointer arrives stops the click before the press
    const j = fakeTab('<button id="t" data-rect="100,100,80,30">下架</button>');
    j.doc.getElementById('t').addEventListener('mouseenter', () => j.doc.add(j.doc.getElementById('t'), '<select data-rect="100,100,80,30"><option>甲</option></select>'));
    assert.equal(detail(await j.run([{ do: 'click', text: '下架', timeoutMs: 300 }])).error, 'NATIVE_POPUP');
    assert.equal(press(j).length, 0, 'moved, but never pressed');
    // a checkbox's box with a select on it
    const page = '<table><tr><td><div id="cb" role="checkbox" aria-checked="false" data-rect="0,0,30,30">{IN}</div></td><td>1001</td></tr></table>';
    const k = fakeTab(page.replace('{IN}', '<select data-rect="0,0,30,30"><option>甲</option></select>'));
    assert.equal(detail(await k.run([{ do: 'check', row: { containing: '1001' }, timeoutMs: 300 }])).error, 'NATIVE_POPUP');
    assert.equal(k.callsOf('Input.dispatchMouseEvent').length, 0, 'refused at the first look: not even the pointer went there');
    const m = fakeTab(page.replace('{IN}', ''));
    const cq = { kind: 'action', row: { containing: '1001' } };
    const cp = m.page.call('prepare-check', { q: cq, want: true });
    assert.equal(cp.ok, true, JSON.stringify(cp));
    m.doc.add(m.doc.getElementById('cb'), '<select data-rect="0,0,30,30"><option>甲</option></select>');
    const cv = m.page.call('check-verify', { q: cq, x: cp.x, y: cp.y });
    assert.deepEqual([cv.ok, cv.code, cv.retry], [false, 'NATIVE_POPUP', false]);
});

// ------------------------------------------------------------------------------------------------ rows
test('row scoping: the text in the row selects the row, the label selects the control inside it', async () => {
    const f = fakeTab(table(row('1001', '测试商品甲'), row('1002', '测试商品乙'), row('1003', '测试商品丙')));
    const r = await f.run([{ do: 'click', text: '下架', row: { containing: '1002' } }]);
    assert.equal(r.ok, true);
    const hit = f.doc.clicks[0].el;
    assert.equal(hit.closest('tr').getAttribute('data-row-key'), '1002');
    assert.equal(hit.textContent, '下架');
    assert.equal(detail(r).matched, 1);
    assert.equal(detail(r).inRow, true);
});
test('a row that is not there, or a text in two rows, is an error — never the first row', async () => {
    const f = fakeTab(table(row('1001', '测试商品甲'), row('1002', '测试商品乙')));
    const none = await f.run([{ do: 'click', text: '下架', row: { containing: '9999' }, timeoutMs: 300 }]);
    assert.equal(detail(none).error, 'ROW_NOT_FOUND');
    assert.match(detail(none).message, /no visible table row contains "9999"/);
    const two = await f.run([{ do: 'click', text: '下架', row: { containing: '测试商品' } }]);
    assert.equal(detail(two).error, 'ROW_AMBIGUOUS');
    assert.equal(detail(two).n, 2);
    assert.match(detail(two).message, /2 table rows contain "测试商品"/);
    assert.equal(press(f).length, 0);
});
test('two rows that contain the same word are ambiguous by that word, fine by their ids', async () => {
    const f = fakeTab(table(row('1001', '同名商品'), row('1002', '同名商品')));
    assert.equal(detail(await f.run([{ do: 'click', text: '删除', row: { containing: '同名商品' } }])).error, 'ROW_AMBIGUOUS');
    const ok = await f.run([{ do: 'click', text: '删除', row: { containing: '1002' } }]);
    assert.equal(ok.ok, true);
    assert.equal(f.doc.clicks[0].el.closest('tr').getAttribute('data-row-key'), '1002');
});
test('the row text is compared normalised and across cells with a space between them: "12" next to "34" is not "1234"', async () => {
    const f = fakeTab('<table><tr><td>12</td><td>34</td><td><a>编辑</a></td></tr></table>');
    const no = await f.run([{ do: 'click', text: '编辑', row: { containing: '1234' }, timeoutMs: 300 }]);
    assert.equal(detail(no).error, 'ROW_NOT_FOUND');
    const yes = await f.run([{ do: 'click', text: '编辑', row: { containing: '12 34' } }]);
    assert.equal(yes.ok, true);
});
test('the smallest row wins: an outer row that contains an inner row with the text is not a second match', async () => {
    const html = `<table><tr id="outer"><td>订单 5001</td><td><table><tr id="inner"><td>商品 5001-A</td><td><a>退款</a></td></tr></table></td><td><a>退款</a></td></tr></table>`;
    const f = fakeTab(html);
    const r = await f.run([{ do: 'click', text: '退款', row: { containing: '5001-A' } }]);
    assert.equal(r.ok, true);
    assert.equal(f.doc.clicks[0].el.closest('tr').id, 'inner');
    const g = fakeTab(html);
    const outer = await g.run([{ do: 'click', text: '退款', row: { containing: '订单 5001' } }]);
    assert.equal(detail(outer).error, 'AMBIGUOUS', 'the outer row holds two "退款" controls (its own and the inner row\'s)');
});
test('rows are also elements with a row class inside a table-like container, and role=row', async () => {
    const divs = `<div class="auxo-table"><div class="auxo-table-tbody"><div class="auxo-table-row" data-rect="0,0,900,40"><span>2001</span><a data-rect="600,10,40,20">下架</a></div><div class="auxo-table-row" data-rect="0,40,900,40"><span>2002</span><a data-rect="600,50,40,20">下架</a></div></div></div>`;
    const f = fakeTab(divs);
    assert.equal((await f.run([{ do: 'click', text: '下架', row: { containing: '2002' } }])).ok, true);
    assert.equal(f.doc.clicks[0].el.parentNode.textContent.includes('2002'), true);
    const aria = `<div role="grid"><div role="row"><span>3001</span><a>删除</a></div><div role="row"><span>3002</span><a>删除</a></div></div>`;
    const g = fakeTab(aria);
    assert.equal((await g.run([{ do: 'click', text: '删除', row: { containing: '3001' } }])).ok, true);
    assert.equal(g.doc.clicks[0].el.parentNode.textContent.includes('3001'), true);
});
test('an element whose class only contains "row" (arrow, borrow) or a row class outside a table is not a row', async () => {
    const f = fakeTab('<div class="ant-select-arrow"><span>1001</span><a>下架</a></div><div class="mrow"><span>1001</span></div>');
    const r = await f.run([{ do: 'click', text: '下架', row: { containing: '1001' }, timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'ROW_NOT_FOUND');
});
test('a layout row outside a table (a class ending in -row) is not a table row; nor is a class that only contains "row" inside one', async () => {
    const f = fakeTab('<div class="toolbar"><div class="filter-row"><span>1001</span><a>下架</a></div></div>');
    assert.equal(detail(await f.run([{ do: 'click', text: '下架', row: { containing: '1001' }, timeoutMs: 300 }])).error, 'ROW_NOT_FOUND');
    const g = fakeTab('<div class="ant-table"><div class="ant-table-arrow-x"><span>1001</span><a>下架</a></div></div>');
    assert.equal(detail(await g.run([{ do: 'click', text: '下架', row: { containing: '1001' }, timeoutMs: 300 }])).error, 'ROW_NOT_FOUND', '"arrow" contains "row" and is no row class');
    const h = fakeTab('<div class="ant-table"><div class="ant-table-row"><span>1001</span><a>下架</a></div></div>');
    assert.equal((await h.run([{ do: 'click', text: '下架', row: { containing: '1001' } }])).ok, true, 'the same markup with a real row class');
});
test('a hidden row does not count: only visible rows are candidates', async () => {
    const f = fakeTab(`<table><tr style="display:none"><td>7001</td><td><a>下架</a></td></tr><tr><td>7001</td><td><a id="v">下架</a></td></tr></table>`);
    const r = await f.run([{ do: 'click', text: '下架', row: { containing: '7001' } }]);
    assert.equal(r.ok, true);
    assert.deepEqual(clickedIds(f), ['v']);
});
test('row scoping works for selectors too, and a control the row does not hold is not found (it is not taken from another row)', async () => {
    const f = fakeTab(table(row('1001', '甲', ['编辑']), row('1002', '乙', ['编辑', '下架'])));
    const yes = await f.run([{ do: 'click', selector: 'a', nth: 1, row: { containing: '1002' } }]);
    assert.equal(yes.ok, true);
    assert.equal(f.doc.clicks[0].el.textContent, '下架');
    const no = await f.run([{ do: 'click', text: '下架', row: { containing: '1001' }, timeoutMs: 300 }]);
    assert.equal(detail(no).error, 'NOT_FOUND');
});
test('a switch inside a row is reached by selector and row', async () => {
    const html = `<table><tr><td>4001</td><td><div class="ovui-switch" role="switch" aria-checked="false" data-rect="500,5,40,20"></div></td></tr><tr><td>4002</td><td><div class="ovui-switch" role="switch" aria-checked="false" data-rect="500,35,40,20"></div></td></tr></table>`;
    const f = fakeTab(html);
    const r = await f.run([{ do: 'click', selector: '[role="switch"]', row: { containing: '4002' } }]);
    assert.equal(r.ok, true);
    assert.equal(f.doc.clicks[0].el.closest('tr').textContent.includes('4002'), true);
    assert.equal(detail(r).role, 'switch');
});

// ------------------------------------------------------------------------------------------------ within
const MODAL = (id, inner, extra = '') => `<div id="${id}" role="dialog" class="ant-modal-wrap" style="position:fixed; z-index:1000" data-rect="0,0,1000,600"${extra}>${inner}</div>`;
test('within {selector}: the control is looked for inside that container only', async () => {
    const f = fakeTab(`<button id="page">确定</button>${MODAL('m', '<button id="inModal">确定</button>')}`);
    const r = await f.run([{ do: 'click', text: '确定', within: { selector: '#m' } }]);
    assert.equal(r.ok, true);
    assert.deepEqual(clickedIds(f), ['inModal']);
});
test('within {dialog:true}: role=dialog, aria-modal, dialog[open] and modal / popover / drawer classes are dialogs', async () => {
    const shapes = [
        '<div role="dialog" data-rect="0,0,500,300"><button id="t">确定</button></div>',
        '<div role="alertdialog" data-rect="0,0,500,300"><button id="t">确定</button></div>',
        '<div aria-modal="true" data-rect="0,0,500,300"><button id="t">确定</button></div>',
        '<dialog open data-rect="0,0,500,300"><button id="t">确定</button></dialog>',
        '<div class="ant-modal" data-rect="0,0,500,300"><button id="t">确定</button></div>',
        '<div class="arco-modal-wrapper"><div class="arco-modal" data-rect="0,0,500,300"><button id="t">确定</button></div></div>',
        '<div class="ant-popover" data-rect="0,0,500,300"><button id="t">确定</button></div>',
        '<div class="ant-popconfirm ant-popover" data-rect="0,0,500,300"><button id="t">确定</button></div>',
        '<div class="ovui-drawer" data-rect="0,0,500,300"><button id="t">确定</button></div>',
    ];
    for (const html of shapes) {
        const f = fakeTab(`<button id="behind">确定</button>${html}`);
        const r = await f.run([{ do: 'click', text: '确定', within: { dialog: true } }]);
        assert.equal(r.ok, true, html);
        assert.deepEqual(clickedIds(f), ['t'], html);
        assert.equal(detail(r).inDialog, true, html);
    }
});
test('without within, a control that exists in the page and in an open dialog is ambiguous — the dialog is not guessed', async () => {
    const f = fakeTab(`<button id="behind" data-rect="0,0,80,30">确定</button>${MODAL('m', '<button id="t" data-rect="300,300,80,30">确定</button>')}`);
    const r = await f.run([{ do: 'click', text: '确定' }]);
    assert.equal(detail(r).error, 'AMBIGUOUS');
    assert.equal(detail(r).inDialog, 1);
});
test('within {dialog:true}: with two dialogs open the topmost one (what a click at its centre reaches) is used', async () => {
    const f = fakeTab(`${MODAL('low', '<button id="lowBtn" data-rect="100,100,80,30">确定</button>').replace('z-index:1000', 'z-index:1000').replace('data-rect="0,0,1000,600"', 'data-rect="0,0,400,400"')}${MODAL('high', '<button id="highBtn" data-rect="500,100,80,30">确定</button>').replace('z-index:1000', 'z-index:2000').replace('data-rect="0,0,1000,600"', 'data-rect="400,0,600,600"')}`);
    const r = await f.run([{ do: 'click', text: '确定', within: { dialog: true } }]);
    assert.equal(r.ok, true);
    assert.deepEqual(clickedIds(f), ['highBtn']);
    const g = fakeTab(`${MODAL('a', '<button id="aBtn" data-rect="100,100,80,30">确定</button>')}${MODAL('b', '<button id="bBtn" data-rect="100,300,80,30">确定</button>').replace('z-index:1000', 'z-index:1500')}`);
    assert.equal((await g.run([{ do: 'click', text: '确定', within: { dialog: true } }])).ok, true);
    assert.deepEqual(clickedIds(g), ['bBtn'], 'overlapping dialogs: the higher one is on top');
});
test('within {dialog:true} with no dialog open waits, then says the container is not visible', async () => {
    const f = fakeTab('<button>确定</button>');
    const r = await f.run([{ do: 'click', text: '确定', within: { dialog: true }, timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'WITHIN_NOT_FOUND');
    assert.equal(press(f).length, 0);
});
test('a dialog that is not shown is not open: within dialog waits for one, and a shown dialog is found although a hidden one comes first', async () => {
    const f = fakeTab('<div role="dialog" style="display:none"><button id="ghost">确定</button></div><button id="page">确定</button>');
    const r = await f.run([{ do: 'click', text: '确定', within: { dialog: true }, timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'WITHIN_NOT_FOUND');
    assert.equal(f.doc.clicks.length, 0);
    const g = fakeTab(`<div role="dialog" style="display:none"><button id="ghost">确定</button></div>${MODAL('m', '<button id="real">确定</button>')}`);
    assert.equal((await g.run([{ do: 'click', text: '确定', within: { dialog: true } }])).ok, true);
    assert.deepEqual(clickedIds(g), ['real']);
});
test('within {selector}: several visible containers are ambiguous unless nth names one; hidden ones do not count', async () => {
    const html = '<div class="panel" id="p1"><button id="b1">保存</button></div><div class="panel" id="p2"><button id="b2">保存</button></div><div class="panel" id="p3" style="display:none"><button id="b3">保存</button></div>';
    const f = fakeTab(html);
    const amb = await f.run([{ do: 'click', text: '保存', within: { selector: '.panel' } }]);
    assert.equal(detail(amb).error, 'WITHIN_AMBIGUOUS');
    assert.equal(detail(amb).n, 2);
    const g = fakeTab(html);
    assert.equal((await g.run([{ do: 'click', text: '保存', within: { selector: '.panel', nth: 1 } }])).ok, true);
    assert.deepEqual(clickedIds(g), ['b2']);
});
test('within and row together: the row is looked for inside the container', async () => {
    const f = fakeTab(`<table><tr><td>1001</td><td><a id="page">下架</a></td></tr></table>${MODAL('m', '<table><tr><td>1001</td><td><a id="modal">下架</a></td></tr></table>')}`);
    const r = await f.run([{ do: 'click', text: '下架', within: { selector: '#m' }, row: { containing: '1001' } }]);
    assert.equal(r.ok, true);
    assert.deepEqual(clickedIds(f), ['modal']);
});

// ------------------------------------------------------------------------------------------------ links
const LINKS = [
    ['a link to another site', '<a id="t" href="https://other.example/x">去</a>', /leave this site/, 'other-origin'],
    ['a link that opens a new window', '<a id="t" href="/ffa/other" target="_blank">去</a>', /open a new window/, 'new-window'],
    ['a link that downloads', '<a id="t" href="/f.csv" download>去</a>', /download a file/, 'download'],
    ['a mailto link', '<a id="t" href="mailto:a@b.c">去</a>', /external protocol/, 'protocol'],
    ['a link to a logout address', '<a id="t" href="/aff/logout/">去</a>', /logout address/, 'logout'],
    ['a link to a page of LOGOUT_PAGES (订单报备)', '<a id="t" href="/ffa/govern-order-report/order_entry?x=1">去</a>', /logs the session out/, 'logout-page'],
    ['a link to a sub-path of a LOGOUT_PAGES page', '<a id="t" href="/ffa/govern-order-report/order_entry/list">去</a>', /logs the session out/, 'logout-page'],
    ['a child of a link', '<a href="/ffa/govern-order-report/order_entry"><span id="t" class="ant-btn">去</span></a>', /logs the session out/, 'logout-page'],
    ['a link whose target is a named window', '<a id="t" href="/x" target="report">去</a>', /new window/, 'new-window'],
    ['a link on another origin written with a scheme-relative URL', '<a id="t" href="//evil.example/x">去</a>', /leave this site/, 'other-origin'],
];
for (const [name, html, re, why] of LINKS) {
    test(`a link is refused before the click: ${name}`, async () => {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', text: '去' }]);
        assert.equal(r.ok, false);
        assert.equal(detail(r).error, 'LINK_BLOCKED');
        assert.equal(detail(r).why, why);
        assert.match(detail(r).message, re);
        assert.equal(f.callsOf('Input.dispatchMouseEvent').filter((m) => m.type !== 'mouseMoved').length, 0, 'nothing was pressed');
        assert.equal(f.doc.clicks.length, 0);
    });
}
// A link around the target is followed by the click too (in Chrome a button inside a link follows the link): the whole way up is looked at, not only as far as the target.
const AROUND = [
    ['a button inside a link to another site', '<a href="https://other.example/x"><button id="t">去</button></a>', 'other-origin'],
    ['a button inside a link to a LOGOUT_PAGES page', '<a href="/ffa/govern-order-report/order_entry"><button id="t">去</button></a>', 'logout-page'],
    ['a button inside a link that opens a window', '<a href="/ffa/x" target="_blank"><button id="t">去</button></a>', 'new-window'],
    ['a button inside a link that downloads', '<a href="/f.csv" download><button id="t">去</button></a>', 'download'],
    ['a role=button inside a logout link', '<a href="/aff/logout/"><span id="t" role="button">去</span></a>', 'logout'],
    ['a control three levels below a link to another site', '<a href="https://other.example/x"><div><div><button id="t">去</button></div></div></a>', 'other-origin'],
    ['a control inside a link to a mailto address', '<a href="mailto:a@b.c"><button id="t">去</button></a>', 'protocol'],
];
for (const [name, html, why] of AROUND) {
    test(`a link around the target is refused before the click: ${name}`, async () => {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', text: '去' }]);
        assert.equal(detail(r).error, 'LINK_BLOCKED');
        assert.equal(detail(r).why, why);
        assert.equal(f.doc.clicks.length, 0);
        assert.equal(f.callsOf('Input.dispatchMouseEvent').filter((m) => m.type !== 'mouseMoved').length, 0, 'nothing was pressed');
        const g = fakeTab(html);
        assert.equal(detail(await g.run([{ do: 'click', text: '去', synthetic: true }])).error, 'LINK_BLOCKED', 'a synthetic click too');
        assert.equal(g.doc.clicks.length, 0);
    });
}
test('a button inside a link to a page of the site is clicked (a card that is one big link is not refused for it)', async () => {
    for (const html of ['<a href="/ffa/mshop/x"><div><button id="t">去</button></div></a>', '<a href="#top"><button id="t">去</button></a>', '<a href="javascript:void(0)"><button id="t">去</button></a>']) {
        const f = fakeTab(html);
        assert.equal((await f.run([{ do: 'click', text: '去' }])).ok, true, html);
    }
});

// A submit control sends its form, which is a navigation as much as a link is.
const FORMS = [
    ['a form to another site', '<form method="post" action="https://other.example/x"><button id="t">去</button></form>', 'other-origin'],
    ['a form to a logout address', '<form method="post" action="/aff/logout/"><button id="t">去</button></form>', 'logout'],
    ['a form to a LOGOUT_PAGES page', '<form method="post" action="/ffa/govern-order-report/order_entry"><button id="t">去</button></form>', 'logout-page'],
    ['a form that opens a window', '<form method="post" action="/ffa/x" target="_blank"><button id="t">去</button></form>', 'new-window'],
    ['an input of type submit', '<form action="https://other.example/x"><input id="t" type="submit" value="去"></form>', 'other-origin'],
    ['an image input', '<form action="https://other.example/x"><input id="t" type="image" alt="去" aria-label="去"></form>', 'other-origin'],
    ['a control that names another form by the form attribute', '<button id="t" form="f2">去</button><form id="f2" action="/aff/logout/"></form>', 'logout'],
    ['a formaction that overrides a harmless action', '<form action="/ffa/ok"><button id="t" formaction="/ffa/govern-order-report/order_entry">去</button></form>', 'logout-page'],
    ['a formtarget that opens a window', '<form action="/ffa/ok"><button id="t" formtarget="_blank">去</button></form>', 'new-window'],
    ['a decoration inside the submit button', '<form action="https://other.example/x"><button><span id="t" class="ant-btn">去</span></button></form>', 'other-origin'],
];
for (const [name, html, why] of FORMS) {
    test(`a form is refused before the click: ${name}`, async () => {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', selector: '#t' }]);
        assert.equal(detail(r).error, 'LINK_BLOCKED', JSON.stringify(r.steps[0]));
        assert.equal(detail(r).why, why);
        assert.match(detail(r).message, /the link or form would/);
        assert.equal(f.doc.clicks.length, 0);
    });
}
test('a <button> whose type is not one of the known values submits, as HTML says (an invalid type is the default, submit)', async () => {
    const f = fakeTab('<form action="https://other.example/x"><button id="t" type="bogus">去</button></form>');
    const r = await f.run([{ do: 'click', selector: '#t' }]);
    assert.equal(detail(r).error, 'LINK_BLOCKED');
    assert.equal(detail(r).why, 'other-origin');
});
test('a checkbox whose styled label is a label of a file input is not ticked: the click would open the chooser', async () => {
    const f = fakeTab('<table><tr><td><label for="f" data-rect="0,0,80,24"><input id="c" type="checkbox" style="opacity:0" data-rect="0,0,16,16"><span data-rect="16,0,60,24">勾选</span></label><input id="f" type="file" style="display:none"></td><td>5001</td></tr></table>');
    const r = await f.run([{ do: 'check', row: { containing: '5001' }, timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'FILE_CHOOSER', JSON.stringify(r.steps[0]));
    assert.equal(f.doc.clicks.length, 0);
});
test('a label does nothing for a click on a button, a link or an input inside it, so those are not refused for the file input the label belongs to', async () => {
    for (const inside of ['<button id="t" data-rect="0,0,60,24">删除</button>', '<a id="t" href="#x" data-rect="0,0,60,24">删除</a>', '<input id="t" type="checkbox" data-rect="0,0,16,16">']) {
        const f = fakeTab(`<label for="f" data-rect="0,0,200,30">上传 ${inside}</label><input id="f" type="file" style="display:none">`);
        const r = await f.run([{ do: 'click', selector: '#t' }]);
        assert.equal(r.ok, true, `${inside}: ${JSON.stringify(r.steps[0])}`);
    }
});
test('a form that stays on the site is submitted; so are a formaction that fixes a dangerous action, javascript: actions, and controls that do not submit', async () => {
    const ok = [
        ['a form to a page of the site', '<form method="post" action="/ffa/save"><button id="t">去</button></form>'],
        ['a form without an action', '<form><button id="t">去</button></form>'],
        ['a formaction that fixes a dangerous action', '<form action="https://other.example/x"><button id="t" formaction="/ffa/save">去</button></form>'],
        ['a javascript: action', '<form action="javascript:void(0)"><button id="t">去</button></form>'],
        ['a type=button inside a dangerous form (it does not submit)', '<form action="https://other.example/x"><button id="t" type="button">去</button></form>'],
        ['a type=reset inside a dangerous form', '<form action="https://other.example/x"><button id="t" type="reset">去</button></form>'],
        ['a role=button that is not a submit control inside a dangerous form', '<form action="https://other.example/x"><span id="t" role="button">去</span></form>'],
        ['a dangerous form that the control is not part of', '<form action="https://other.example/x"></form><button id="t">去</button>'],
    ];
    for (const [name, html] of ok) {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', selector: '#t' }]);
        assert.equal(r.ok, true, `${name}: ${JSON.stringify(r.steps[0])}`);
        assert.equal(f.doc.clicks.length, 1, name);
    }
    const nav = fakeTab('<form method="post" action="/ffa/save"><button id="t">去</button></form><span>页面</span>');
    const r = await nav.run([{ do: 'click', selector: '#t' }, { do: 'exists', text: '页面', expect: true }]);
    assert.equal(r.ok, true, 'the form goes to a page of the same origin: the run goes on');
    assert.equal(nav.doc.location.pathname, '/ffa/save');
});

// A file chooser is a native window that cannot be answered over CDP: the controls that open one are refused.
test('a file input, and a label of one, are refused by a click: the chooser would sit on the screen and block the tab', async () => {
    const cases = [
        ['a file input', '<input id="t" type="file" data-rect="0,0,200,24">', { do: 'click', selector: '#t' }],
        ['a label that wraps a file input', '<label id="t" data-rect="0,0,200,24">上传<input type="file"></label>', { do: 'click', text: '上传' }],
        ['a label for a file input', '<label id="t" for="f" data-rect="0,0,200,24">上传</label><input id="f" type="file" style="display:none">', { do: 'click', text: '上传' }],
        ['a control inside a label of a file input', '<label for="f"><span id="t" role="button" data-rect="0,0,200,24">上传图片</span></label><input id="f" type="file" style="display:none">', { do: 'click', text: '上传图片' }],
    ];
    for (const [name, html, step] of cases) {
        for (const synthetic of [false, true]) {
            const f = fakeTab(html);
            const r = await f.run([{ ...step, synthetic }]);
            assert.equal(detail(r).error, 'FILE_CHOOSER', `${name} (synthetic ${synthetic}): ${JSON.stringify(r.steps[0])}`);
            assert.match(detail(r).message, /opens a file chooser: refused/);
            assert.equal(f.doc.clicks.length, 0, name);
        }
    }
    const ok = fakeTab('<label for="c" data-rect="0,0,200,24">勾选</label><input id="c" type="checkbox">');
    assert.equal((await ok.run([{ do: 'click', text: '勾选' }])).ok, true, 'a label of a checkbox is not a file chooser');
});

// Enter does what a click on the focused control does: follow the link, submit the form, log out.
const enterCalls = (f) => f.callsOf('Input.dispatchKeyEvent').filter((k) => k.key === 'Enter');
test('Enter on a focused link, submit button or text field is refused when a click on it would be: another site, a logout page, a logout label', async () => {
    const cases = [
        ['a link to another site', '<a id="t" href="https://other.example/x">去</a>', 'LINK_BLOCKED', 'other-origin'],
        ['a link to a LOGOUT_PAGES page', '<a id="t" href="/ffa/govern-order-report/order_entry">去</a>', 'LINK_BLOCKED', 'logout-page'],
        ['a submit button of a form to a logout address', '<form action="/aff/logout/"><button id="t">去</button></form>', 'LINK_BLOCKED', 'logout'],
        ['a text field of a form to another site (implicit submission)', '<form action="https://other.example/x"><input id="t"></form>', 'LINK_BLOCKED', 'other-origin'],
        ['a text field whose form is submitted by a button with a dangerous formaction', '<form action="/ffa/ok"><input id="t"><button formaction="/aff/logout/">x</button></form>', 'LINK_BLOCKED', 'logout'],
        ['a control labelled 退出登录', '<button id="t">退出登录</button>', 'LOGOUT_CONTROL', undefined],
        ['a control inside a link to another site', '<a href="https://other.example/x"><button id="t">去</button></a>', 'LINK_BLOCKED', 'other-origin'],
    ];
    for (const [name, html, code, why] of cases) {
        const f = fakeTab(html);
        f.doc.getElementById('t').focus();
        const r = await f.run([{ do: 'press', key: 'Enter' }]);
        assert.equal(r.ok, false, name);
        assert.equal(detail(r).error, code, name);
        assert.equal(detail(r).why, why, name);
        assert.match(detail(r).message, code === 'LINK_BLOCKED' ? /^Enter on the focused element: the link or form would/ : /the focused element \(key Enter\)/, name);
        assert.equal(enterCalls(f).length, 0, `${name}: Enter was not sent`);
    }
});
test('Enter is sent to a text field, and — when the step names it — to a control that is harmless; the other keys are never held back', async () => {
    const cases = [
        ['a text field of a form to a page of the site', '<form action="/ffa/save"><input id="t"></form>', {}],
        ['a text field outside any form', '<input id="t">', {}],
        ['a link to a page of the site, named', '<a id="t" href="/ffa/ok">去</a>', { text: '去' }],
        ['a type=button inside a dangerous form, named', '<form action="https://other.example/x"><button id="t" type="button">去</button></form>', { text: '去' }],
    ];
    for (const [name, html, target] of cases) {
        const f = fakeTab(html);
        f.doc.getElementById('t').focus();
        const r = await f.run([{ do: 'press', key: 'Enter', ...target }]);
        assert.equal(r.ok, true, `${name}: ${JSON.stringify(r.steps[0])}`);
        assert.equal(enterCalls(f).length, 2, `${name}: down and up`);
    }
    const g = fakeTab('<a id="t" href="https://other.example/x">去</a>');
    g.doc.getElementById('t').focus();
    const keys = await g.run(['Escape', 'Tab', 'ArrowDown'].map((key) => ({ do: 'press', key })));
    assert.equal(keys.ok, true, 'only Enter does what a click does');
    assert.equal(g.sendCount('Input.dispatchKeyEvent'), 6);
});
test('links that stay on the site are clicked: same origin, a hash, javascript:void(0), a relative path, _self', async () => {
    for (const href of ['/ffa/mshop/homepage/index', '#section', 'javascript:void(0)', 'javascript:;', 'next?page=2', 'https://fxg.jinritemai.com/ffa/x', '/x" target="_self']) {
        const f = fakeTab(`<a id="t" href="${href}">去</a>`);
        const r = await f.run([{ do: 'click', text: '去' }]);
        assert.equal(r.ok, true, href);
    }
});
test('on a site of its own, only that site\'s logout pages are refused (the 抖店 report page is a normal path on another site)', async () => {
    const f = fakeTab('<a id="t" href="/ffa/govern-order-report/order_entry">去</a>', { doc: { url: 'https://compass.jinritemai.com/shop' } });
    const r = await f.run([{ do: 'click', text: '去' }]);
    assert.equal(r.ok, true, 'LOGOUT_PAGES lists that path for fxg only');
    const g = fakeTab('<a id="t" href="/ffa/govern-order-report/order_entry">去</a>', { doc: { url: 'http://127.0.0.1:5555/page' } });
    assert.equal(detail(await g.run([{ do: 'click', text: '去' }])).error, 'LINK_BLOCKED', 'an origin that is no known site: every logout path is refused');
});
test('controls that log the session out are refused by their label, however they are found', async () => {
    for (const label of ['退出登录', '登出', '注销', '退出账号', 'Log out', 'Sign out']) {
        const f = fakeTab(`<a id="t" class="menu">${label}</a>`);
        const bySel = await f.run([{ do: 'click', selector: '.menu' }]);
        assert.equal(detail(bySel).error, 'LOGOUT_CONTROL', label);
        const byText = await f.run([{ do: 'click', text: label }]);
        assert.equal(detail(byText).error, 'LOGOUT_CONTROL', label);
        assert.equal(f.doc.clicks.length, 0, label);
    }
    const f = fakeTab('<button id="t">退出全屏</button>');
    assert.equal((await f.run([{ do: 'click', text: '退出全屏' }])).ok, true, 'only the log-out labels');
    for (const label of ['退出登录', 'Sign out']) {
        const g = fakeTab(`<a id="t" class="menu">${label}</a>`);
        assert.equal(detail(await g.run([{ do: 'click', text: label, synthetic: true }])).error, 'LOGOUT_CONTROL', `${label}: a synthetic click too`);
        assert.equal(g.doc.clicks.length, 0);
    }
});

// ------------------------------------------------------------------------------------------------ what the driver cannot see
test('a target that exists only inside a same-origin iframe: the error says iframes are out of scope', async () => {
    const f = fakeTab('<button>外面</button><iframe id="fr" data-rect="0,100,500,300"></iframe>');
    const { StubDocument } = await import('./dom-stub.mjs');
    f.doc.getElementById('fr').frameDoc = new StubDocument('<button id="inner">里面</button>');
    const r = await f.run([{ do: 'click', text: '里面', timeoutMs: 300 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'OUT_OF_SCOPE');
    assert.equal(detail(r).inFrame, 1);
    assert.match(detail(r).message, /exists only inside an iframe.*out of scope/);
    const s = await f.run([{ do: 'click', selector: '#inner', timeoutMs: 300 }]);
    assert.equal(detail(s).error, 'OUT_OF_SCOPE');
});
test('a target that is not found on a page with a cross-origin iframe says the page has an iframe it cannot read', async () => {
    const f = fakeTab('<button>外面</button><iframe data-rect="0,100,500,300"></iframe>');
    const r = await f.run([{ do: 'click', text: '里面', timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'NOT_FOUND');
    assert.equal(detail(r).frames, 1);
    assert.equal(detail(r).crossOrigin, 1);
    assert.match(detail(r).message, /the page has 1 iframe\(s\); their content is out of scope/);
});
test('open shadow roots are searched (the host is not the target), closed ones are not', async () => {
    const f = fakeTab('<div id="host" data-rect="10,10,300,60"></div>');
    const root = f.doc.getElementById('host').attachShadow({ mode: 'open' });
    f.doc.add(root, '<button id="deep" data-rect="20,20,80,30">深处</button>');
    const r = await f.run([{ do: 'click', text: '深处' }]);
    assert.equal(r.ok, true);
    assert.equal(f.doc.clicks[0].el.id, 'deep');
    const g = fakeTab('<div id="host" data-rect="10,10,300,60"></div>');
    const closed = g.doc.getElementById('host').attachShadow({ mode: 'closed' });
    g.doc.add(closed, '<button id="deep" data-rect="20,20,80,30">深处</button>');
    assert.equal(closed.host, g.doc.getElementById('host'));
    const miss = await g.run([{ do: 'click', text: '深处', timeoutMs: 300 }]);
    assert.equal(detail(miss).error, 'OUT_OF_SCOPE', 'not clicked, and said to be in a closed shadow root (the browser\'s DOM view shows what the page\'s script cannot)');
    assert.equal(detail(miss).why, 'closed-shadow');
    assert.equal(g.doc.clicks.length, 0);
});
// A closed shadow root is invisible to the page's own script (and so to the driver's in-page code), but the browser's DOM view shows it: a target that is not
// found is looked for there once, and the failure says so.
const closedPage = (inner, extra = '') => {
    const f = fakeTab(`<button>外面</button><div id="host" data-rect="10,60,300,60"></div>${extra}`);
    f.doc.add(f.doc.getElementById('host').attachShadow({ mode: 'closed' }), inner);
    return f;
};
test('a text that exists only inside a closed shadow root: the error says so, with counts and no text', async () => {
    const f = closedPage('<button id="deep" data-rect="20,70,80,30">深处按钮</button><button data-rect="120,70,80,30">别的按钮</button>');
    const r = await f.run([{ do: 'click', text: '深处按钮', timeoutMs: 300 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'OUT_OF_SCOPE');
    assert.equal(detail(r).why, 'closed-shadow');
    assert.equal(detail(r).closedRoots, 1);
    assert.equal(detail(r).inClosed, 1);
    assert.match(detail(r).message, /exists only inside a closed shadow root \(1 of 1\)/);
    assert.equal(f.doc.clicks.length, 0);
    assert.equal(f.sendCount('DOM.getDocument'), 1, 'asked once');
    assert.deepEqual(f.callsOf('DOM.getDocument'), [{ depth: -1, pierce: true }]);
    assert.equal(f.sendCount('DOM.disable'), 1, 'and the domain it switched on is switched off');
    assert.equal(JSON.stringify(r).includes('别的按钮'), false);
});
test('a closed shadow root that does not hold the text: NOT_FOUND, with the number of closed roots the page has', async () => {
    const f = closedPage('<button>别的按钮</button>');
    const r = await f.run([{ do: 'click', text: '不存在', timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'NOT_FOUND');
    assert.equal(detail(r).closedRoots, 1);
    assert.equal(detail(r).inClosed, undefined);
    assert.match(detail(r).message, /the page has 1 closed shadow root\(s\); their content is out of scope/);
});
test('the text of a closed shadow root is matched as the page matches: exact unless contains, across elements, spaces normalised; open roots do not count as closed', async () => {
    const f = closedPage('<button><span>深处</span><span>按钮</span></button>');
    assert.equal(detail(await f.run([{ do: 'click', text: '深处按钮', timeoutMs: 300 }])).error, 'OUT_OF_SCOPE', 'text split over two elements');
    assert.equal(detail(await f.run([{ do: 'click', text: '深', timeoutMs: 300 }])).error, 'NOT_FOUND', 'exact: a part of the text of every element is not the text');
    assert.equal(detail(await f.run([{ do: 'click', text: '深', contains: true, timeoutMs: 300 }])).error, 'OUT_OF_SCOPE');
    assert.equal(detail(await f.run([{ do: 'type', label: '深处按钮', value: 'x', timeoutMs: 300 }])).error, 'OUT_OF_SCOPE', 'a label target too');
    const g = fakeTab('<div id="host" data-rect="10,60,300,60"></div>');
    g.doc.add(g.doc.getElementById('host').attachShadow({ mode: 'open' }), '<span class="x">开放区域</span>');
    const miss = await g.run([{ do: 'click', text: '没有这个', timeoutMs: 300 }]);
    assert.equal(detail(miss).error, 'NOT_FOUND');
    assert.equal(detail(miss).closedRoots, undefined, 'an open root is searched by the page and is not counted as closed');
    assert.equal(g.sendCount('DOM.getDocument'), 1);
});
test('a closed root inside an open one is found; style and script text is not taken for text', async () => {
    const f = fakeTab('<div id="outer" data-rect="10,60,300,60"></div>');
    const open = f.doc.getElementById('outer').attachShadow({ mode: 'open' });
    f.doc.add(open, '<div id="inner" data-rect="10,60,300,60"></div>');
    f.doc.add(open.childNodes[0].attachShadow({ mode: 'closed' }), '<style>.x { content: "样式文字" }</style><button>深处按钮</button>');
    assert.equal(detail(await f.run([{ do: 'click', text: '深处按钮', timeoutMs: 300 }])).error, 'OUT_OF_SCOPE');
    assert.equal(detail(await f.run([{ do: 'click', text: '样式文字', timeoutMs: 300 }])).error, 'NOT_FOUND');
});
test('the question is only asked for a text or label target that was to be acted on — never for a selector, an observation, or a step that found its target', async () => {
    const f = closedPage('<button>深处按钮</button>');
    const steps = [{ do: 'click', selector: '#nope', timeoutMs: 300 }, { do: 'exists', text: '深处按钮', expect: true, timeoutMs: 300 }, { do: 'waitFor', text: '深处按钮', timeoutMs: 300 }, { do: 'count', text: '深处按钮', expect: 1, timeoutMs: 300 }];
    for (const step of steps) {
        const r = await f.run([step]);
        assert.equal(r.ok, false, JSON.stringify(step));
        assert.notEqual(detail(r).error, 'OUT_OF_SCOPE', JSON.stringify(step));
    }
    assert.equal(f.sendCount('DOM.getDocument'), 0);
    assert.equal((await f.run([{ do: 'click', text: '外面' }])).ok, true);
    assert.equal(f.sendCount('DOM.getDocument'), 0, 'a click that found its target asks nothing');
});
test('a browser that cannot answer the question, or answers late, leaves the failure as it was — within a bound', async () => {
    const f = closedPage('<button>深处按钮</button>');
    f.fail.set('DOM.getDocument', { error: new Error('DOM agent is not enabled') });
    assert.equal(detail(await f.run([{ do: 'click', text: '深处按钮', timeoutMs: 300 }])).error, 'NOT_FOUND');
    const g = closedPage('<button>深处按钮</button>');
    const real = g.tab.send;
    g.tab.send = (method, params, opts) => (method === 'DOM.getDocument' ? new Promise(() => {}) : real(method, params, opts));
    const t0 = Date.now();
    const r = await g.run([{ do: 'click', text: '深处按钮', timeoutMs: 300 }], { limits: { hintCallMs: 150 } });
    assert.equal(detail(r).error, 'NOT_FOUND');
    assert.ok(Date.now() - t0 < 2500, `${Date.now() - t0} ms`);
    assert.equal(g.sendCount('DOM.disable'), 1);
});
test('an invalid selector is refused at once, not after the timeout', async () => {
    const f = fakeTab('<button>a</button>');
    const t0 = f.clock.now();
    const r = await f.run([{ do: 'click', selector: 'button:bogus', timeoutMs: 5000 }]);
    assert.equal(r.ok, false);
    assert.equal(r.steps[0].detail.error, 'INVALID_SELECTOR');
    assert.match(r.steps[0].detail.message, /the page rejected a selector of this step \(selector "button:bogus"\)/);
    assert.equal((await f.run([{ do: 'click', text: '其他', within: { selector: 'div:bogus' }, timeoutMs: 5000 }])).steps[0].detail.error, 'INVALID_SELECTOR');
    assert.equal((await f.run([{ do: 'exists', selector: 'a[x=]', expect: false }])).steps[0].detail.error, 'INVALID_SELECTOR', 'observation too');
    assert.ok(f.clock.now() - t0 < 500);
    const ok = await f.run([{ do: 'click', selector: 'button:not(.x)' }]);
    assert.equal(ok.ok, true);
});
test('a selector target: one visible match is clicked, several are ambiguous, nth picks, hidden ones are skipped', async () => {
    const f = fakeTab('<button class="x" id="a">1</button><button class="x" id="b" style="display:none">2</button><button class="x" id="c">3</button>');
    assert.equal(detail(await f.run([{ do: 'click', selector: '.x' }])).error, 'AMBIGUOUS');
    assert.equal((await f.run([{ do: 'click', selector: '.x', nth: 1 }])).ok, true);
    assert.deepEqual(clickedIds(f), ['c']);
    assert.equal((await f.run([{ do: 'click', selector: '#a' }])).ok, true);
});

// ------------------------------------------------------------------------------------------------ hover
test('hover moves the pointer to the element (after the same checks) and presses nothing', async () => {
    const f = fakeTab('<button id="t" data-rect="100,100,80,30">更多</button><div id="menu" style="display:none"><a id="copy">复制</a></div>');
    const seen = [];
    f.doc.getElementById('t').addEventListener('mouseenter', () => { seen.push('enter'); f.doc.getElementById('menu').setAttribute('style', 'display:block'); });
    const r = await f.run([{ do: 'hover', text: '更多' }, { do: 'click', text: '复制' }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    assert.deepEqual(seen, ['enter']);
    assert.deepEqual(clickedIds(f), ['copy']);
    assert.equal(f.callsOf('Input.dispatchMouseEvent').filter((m) => m.type === 'mousePressed').length, 1, 'only the click pressed');
    const g = fakeTab('<button id="t" disabled>更多</button>');
    assert.equal(detail(await g.run([{ do: 'hover', text: '更多', timeoutMs: 300 }])).error, 'DISABLED');
    assert.equal(g.callsOf('Input.dispatchMouseEvent').length, 0);
    const h = fakeTab('<button>更多</button><button>更多</button>');
    assert.equal(detail(await h.run([{ do: 'hover', text: '更多' }])).error, 'AMBIGUOUS');
});

// ------------------------------------------------------------------------------------------------ observation: any element
test('observation steps match text on ANY visible element (toasts, titles), innermost first; hidden text does not count', async () => {
    const f = fakeTab('<div class="ant-message"><div class="ant-message-notice"><span>操作成功</span></div></div><h3>确认下架</h3><div style="display:none">隐藏的字</div><p>一<b>二</b>三</p>');
    const r = await f.run([
        { do: 'exists', text: '操作成功', expect: true },
        { do: 'count', text: '操作成功', expect: 1 },
        { do: 'exists', text: '确认下架', expect: true },
        { do: 'exists', text: '隐藏的字', expect: false },
        { do: 'count', text: '成功', contains: true, expect: 1 },
        { do: 'exists', text: '一二三', expect: true },
        { do: 'exists', text: '操作', expect: false },
        { do: 'exists', text: '操作', contains: true, expect: true },
    ]);
    assert.equal(r.ok, true, JSON.stringify(r.steps.filter((s) => !s.ok)));
});
test('count: a number is exactly that many — more is not enough', async () => {
    const f = fakeTab('<i class="tag">a</i><i class="tag">b</i><i class="tag">c</i>');
    const bad = await f.run([{ do: 'count', selector: '.tag', expect: 2, timeoutMs: 300 }]);
    assert.equal(detail(bad).error, 'ASSERTION');
    assert.equal(detail(bad).n, 3);
    assert.equal((await f.run([{ do: 'count', selector: '.tag', expect: 3 }])).ok, true);
    assert.equal(detail(await f.run([{ do: 'count', selector: '.tag', expect: 4, timeoutMs: 300 }])).error, 'ASSERTION');
});
test('the label of a control leaves out what is hidden inside it: a hidden part does not stop the visible text from matching', async () => {
    for (const html of ['<button id="t">保存<span style="display:none">（隐藏说明）</span></button>', '<button id="t">保存<span style="visibility:hidden">隐藏</span></button>', '<button id="t"><span style="display:none">前缀</span>保存</button>']) {
        const f = fakeTab(html);
        assert.equal((await f.run([{ do: 'click', text: '保存' }])).ok, true, html);
    }
});
test('count and exists poll until the assertion holds, and fail with what was seen', async () => {
    const f = fakeTab('<div id="host"></div>');
    f.clock.after(500, () => f.doc.add(f.doc.getElementById('host'), '<i class="tag">a</i><i class="tag">b</i>'));
    assert.equal((await f.run([{ do: 'count', selector: '.tag', expect: 2 }])).ok, true);
    const g = fakeTab('<i class="tag">a</i>');
    const bad = await g.run([{ do: 'count', selector: '.tag', expect: { min: 3 }, timeoutMs: 300 }]);
    assert.equal(bad.ok, false);
    assert.equal(detail(bad).error, 'ASSERTION');
    assert.equal(detail(bad).n, 1);
    assert.match(detail(bad).message, /1 visible match\(es\), expected at least 3/);
    const gone = await g.run([{ do: 'exists', selector: '.tag', expect: false, timeoutMs: 300 }]);
    assert.equal(detail(gone).error, 'ASSERTION');
    assert.match(detail(gone).message, /found, expected not found/);
    const bounds = await g.run([{ do: 'count', selector: '.tag', expect: { min: 1, max: 1 } }, { do: 'count', selector: '.tag' }]);
    assert.equal(bounds.ok, true);
    assert.equal(bounds.steps[1].detail.n, 1);
});
test('waitFor waits for a visible match, or for none with gone; a missing row or container counts as nothing there', async () => {
    const f = fakeTab('<div id="host"></div><div id="m" class="modal">x</div>');
    f.clock.after(400, () => f.doc.add(f.doc.getElementById('host'), '<span class="ready">好了</span>'));
    f.clock.after(800, () => f.doc.getElementById('m').remove());
    const r = await f.run([
        { do: 'waitFor', selector: '.ready' },
        { do: 'waitFor', selector: '.modal', gone: true },
        { do: 'waitFor', text: '好了' },
        { do: 'waitFor', text: '不存在', gone: true },
        { do: 'exists', text: '好了', row: { containing: '9' }, expect: false },
    ]);
    assert.equal(r.ok, true, JSON.stringify(r.steps.filter((s) => !s.ok)));
    assert.ok(r.steps[0].ms >= 400 && r.steps[1].ms >= 300);
    const g = fakeTab('<span class="ready">好了</span>');
    const t = await g.run([{ do: 'waitFor', selector: '.nope', timeoutMs: 400 }]);
    assert.equal(t.ok, false);
    assert.equal(detail(t).error, 'NOT_MET');
    assert.match(detail(t).message, /did not appear/);
    const s = await g.run([{ do: 'waitFor', selector: '.ready', gone: true, timeoutMs: 400 }]);
    assert.match(detail(s).message, /still visible/);
});
test('an ambiguous row still stops an observation: the driver does not guess which row you meant', async () => {
    const f = fakeTab(table(row('1001', '甲'), row('1002', '甲')));
    const r = await f.run([{ do: 'exists', text: '删除', row: { containing: '甲' }, expect: true }]);
    assert.equal(detail(r).error, 'ROW_AMBIGUOUS');
});

// ------------------------------------------------------------------------------------------------ check
test('check ticks the checkbox of the row (an input hidden behind a styled wrapper) and reads the state back', async () => {
    const f = fakeTab(table(row('1001', '甲'), row('1002', '乙')));
    const r = await f.run([{ do: 'check', row: { containing: '1002' } }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    assert.deepEqual([detail(r).before, detail(r).after, detail(r).clicked], ['unchecked', 'checked', true]);
    const boxes = f.doc.querySelectorAll('tbody input[type="checkbox"]');
    assert.deepEqual(boxes.map((b) => b.checked), [false, true]);
    assert.equal(f.doc.clicks.length, 1);
    assert.equal(f.doc.clicks[0].trusted, true);
});
test('check that finds the box already in the wanted state does not click; checked:false unticks', async () => {
    const f = fakeTab(table(row('1001', '甲')));
    f.doc.querySelector('tbody input').checked = true;
    const r = await f.run([{ do: 'check', row: { containing: '1001' } }, { do: 'check', row: { containing: '1001' }, checked: false }]);
    assert.equal(r.ok, true);
    assert.equal(detail(r, 0).clicked, false);
    assert.equal(detail(r, 1).clicked, true);
    assert.equal(f.doc.querySelector('tbody input').checked, false);
    assert.equal(f.doc.clicks.length, 1);
});
test('check reaches the other shapes of checkbox: a bare input, role=checkbox, a class-only box', async () => {
    const bare = fakeTab('<table><tr><td><input id="b" type="checkbox" data-rect="10,5,16,16"></td><td>5001</td></tr></table>');
    assert.equal((await bare.run([{ do: 'check', row: { containing: '5001' } }])).ok, true);
    assert.equal(bare.doc.getElementById('b').checked, true);
    const aria = fakeTab('<table><tr><td><span id="c" role="checkbox" aria-checked="false" data-rect="10,5,16,16"></span></td><td>5002</td></tr></table>');
    aria.doc.getElementById('c').addEventListener('click', () => aria.doc.getElementById('c').setAttribute('aria-checked', 'true'));
    const r = await aria.run([{ do: 'check', row: { containing: '5002' } }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    const cls = fakeTab('<table><tr><td><div id="c" class="ovui-checkbox" data-rect="10,5,16,16"></div></td><td>5003</td></tr></table>');
    cls.doc.getElementById('c').addEventListener('click', () => cls.doc.getElementById('c').setAttribute('class', 'ovui-checkbox ovui-checkbox-checked'));
    assert.equal((await cls.run([{ do: 'check', row: { containing: '5003' } }])).ok, true);
});
test('check reaches an Element-UI-shaped box: the real input sits under the styled box (z-index:-1), so the label around it is what is pressed', async () => {
    const f = fakeTab('<table><tr><td><label class="el-checkbox" data-rect="10,5,60,24"><span class="el-checkbox__inner" data-rect="10,5,16,16"></span><input id="c" type="checkbox" class="el-checkbox__original" style="opacity:0; position:absolute; z-index:-1" data-rect="10,5,16,16"></label></td><td>5001</td></tr></table>');
    const r = await f.run([{ do: 'check', row: { containing: '5001' } }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps[0]));
    assert.equal(f.doc.getElementById('c').checked, true);
});
test('a checkbox under an overlay is not ticked', async () => {
    const f = fakeTab('<table><tr><td><input id="c" type="checkbox" data-rect="10,5,16,16"></td><td>5001</td></tr></table><div style="position:fixed; z-index:9" data-rect="0,0,1000,600"></div>');
    const r = await f.run([{ do: 'check', row: { containing: '5001' }, timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'COVERED');
    assert.equal(f.doc.clicks.length, 0);
    assert.equal(f.doc.getElementById('c').checked, false);
});
test('a cover that appears when the pointer arrives at the checkbox is caught before the press', async () => {
    const f = fakeTab('<table><tr><td><input id="c" type="checkbox" data-rect="10,5,16,16"></td><td>5001</td></tr></table><div id="late" style="position:fixed; z-index:9; display:none" data-rect="0,0,1000,600"></div>');
    f.doc.getElementById('c').addEventListener('mouseenter', () => f.doc.getElementById('late').setAttribute('style', 'position:fixed; z-index:9'));
    const r = await f.run([{ do: 'check', row: { containing: '5001' }, timeoutMs: 300 }]);
    assert.equal(r.ok, false);
    assert.ok(['MOVED', 'COVERED'].includes(detail(r).error), detail(r).error);
    assert.equal(press(f).length, 0, 'moved, never pressed');
    assert.equal(f.doc.getElementById('c').checked, false);
});
test('of two nested controls with the same label the inner one is the target: a disabled button inside an enabled link is refused', async () => {
    const f = fakeTab('<a href="#x" data-rect="0,0,120,30"><button id="t" disabled data-rect="0,0,120,30">下架</button></a>');
    const r = await f.run([{ do: 'click', text: '下架', timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'DISABLED');
    assert.equal(f.doc.clicks.length, 0);
    const g = fakeTab('<a href="#x" data-rect="0,0,120,30"><button id="t" data-rect="0,0,120,30">下架</button></a>');
    const ok = await g.run([{ do: 'click', text: '下架' }]);
    assert.equal(ok.ok, true);
    assert.equal(detail(ok).tag, 'button', 'the control inside, not the link around it');
});
test('check that clicks and finds the state unchanged fails: the page did not take the tick', async () => {
    const f = fakeTab('<table><tr><td><div id="c" class="ovui-checkbox" data-rect="10,5,16,16"></div></td><td>5003</td></tr></table>');
    const r = await f.run([{ do: 'check', row: { containing: '5003' }, timeoutMs: 3000 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'NOT_TOGGLED');
    assert.equal(detail(r).dispatched, true);
    assert.deepEqual([detail(r).before, detail(r).after], ['unchecked', 'unchecked']);
});
test('check: no box in the row, a disabled box, several boxes without nth, a row that is not there', async () => {
    const none = fakeTab('<table><tr><td>6001</td></tr></table>');
    assert.equal(detail(await none.run([{ do: 'check', row: { containing: '6001' }, timeoutMs: 300 }])).error, 'NOT_FOUND');
    const dis = fakeTab(table(row('1001', '甲')).replaceAll('style="opacity:0"', 'style="opacity:0" disabled'));
    assert.equal(detail(await dis.run([{ do: 'check', row: { containing: '1001' }, timeoutMs: 300 }])).error, 'DISABLED');
    assert.equal(dis.doc.clicks.length, 0);
    const two = fakeTab('<table><tr><td><input type="checkbox" data-rect="10,5,16,16"></td><td>7001</td><td><input type="checkbox" data-rect="200,5,16,16"></td></tr></table>');
    assert.equal(detail(await two.run([{ do: 'check', row: { containing: '7001' } }])).error, 'AMBIGUOUS');
    assert.equal((await two.run([{ do: 'check', row: { containing: '7001' }, nth: 1 }])).ok, true);
    const missing = fakeTab(table(row('1001', '甲')));
    assert.equal(detail(await missing.run([{ do: 'check', row: { containing: '9' }, timeoutMs: 300 }])).error, 'ROW_NOT_FOUND');
});
test('a bulk action bar that appears after ticking can then be clicked', async () => {
    const f = fakeTab(`${table(row('1001', '甲'))}<div id="bar" style="display:none"><button id="bulk">批量下架</button></div>`);
    f.doc.querySelector('tbody input').addEventListener('change', () => f.doc.getElementById('bar').setAttribute('style', 'display:block'));
    const r = await f.run([{ do: 'exists', text: '批量下架', expect: false }, { do: 'check', row: { containing: '1001' } }, { do: 'click', text: '批量下架' }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps.filter((s) => !s.ok)));
    assert.equal(f.doc.clicks.at(-1).el.id, 'bulk');
});

// ------------------------------------------------------------------------------------------------ type
const FIELDS = [
    ['a label for the field id', '<label for="q">商品ID</label><input id="q" data-rect="100,0,200,24">'],
    ['a label with a trailing colon', '<label for="q">商品ID：</label><input id="q" data-rect="100,0,200,24">'],
    ['a label with a required star', '<label for="q">* 商品ID</label><input id="q" data-rect="100,0,200,24">'],
    ['a wrapping label', '<label>商品ID <input id="q" data-rect="100,0,200,24"></label>'],
    ['aria-label', '<input id="q" aria-label="商品ID" data-rect="100,0,200,24">'],
    ['aria-labelledby', '<span id="cap">商品ID</span><input id="q" aria-labelledby="cap" data-rect="100,0,200,24">'],
    ['the placeholder', '<input id="q" placeholder="商品ID" data-rect="100,0,200,24">'],
    ['a textarea', '<textarea id="q" placeholder="商品ID" data-rect="100,0,200,60"></textarea>'],
];
for (const [name, html] of FIELDS) {
    test(`type finds a field by ${name}`, async () => {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'type', label: '商品ID', value: '123456' }]);
        assert.equal(r.ok, true, JSON.stringify(r.steps));
        assert.equal(f.doc.getElementById('q').value, '123456');
        assert.equal(detail(r).chars, 6);
        assert.equal(detail(r).verified, true);
        assert.equal(f.sendCount('Input.insertText'), 1);
    });
}
test('type into a contenteditable and by selector; clear replaces the content', async () => {
    const f = fakeTab('<div id="e" contenteditable="true" data-rect="0,0,300,40">旧</div><input id="q" value="old text" data-rect="0,50,200,24">');
    const r = await f.run([{ do: 'type', selector: '#e', value: '新', clear: true }, { do: 'type', selector: '#q', value: 'new', clear: true }, { do: 'type', selector: '#q', value: '!' }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    assert.equal(f.doc.getElementById('e').textContent, '新');
    assert.equal(f.doc.getElementById('q').value, 'new!');
    assert.equal(detail(r, 1).cleared, true);
});
test('type with clear and an empty value empties the field with a Backspace after selecting everything', async () => {
    const f = fakeTab('<input id="q" value="something" data-rect="0,0,200,24">');
    const r = await f.run([{ do: 'type', selector: '#q', value: '', clear: true }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    assert.equal(f.doc.getElementById('q').value, '');
    assert.equal(f.sendCount('Input.insertText'), 0);
    assert.deepEqual(f.callsOf('Input.dispatchKeyEvent').map((k) => `${k.type}:${k.key}`), ['rawKeyDown:Backspace', 'keyUp:Backspace']);
});
test('type refuses password and secret fields, and never reads or types anything', async () => {
    for (const html of ['<input id="q" type="password" data-rect="0,0,200,24">', '<input id="q" autocomplete="current-password" data-rect="0,0,200,24">', '<input id="q" autocomplete="new-password" data-rect="0,0,200,24">', '<input id="q" autocomplete="one-time-code" data-rect="0,0,200,24">', '<input id="q" autocomplete="cc-number" data-rect="0,0,200,24">']) {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'type', selector: '#q', value: 'hunter2' }]);
        assert.equal(detail(r).error, 'PASSWORD_FIELD', html);
        assert.equal(f.sendCount('Input.insertText'), 0, html);
        assert.equal(f.doc.getElementById('q').value, '', html);
    }
    const byLabel = fakeTab('<label for="p">密码</label><input id="p" type="password" data-rect="0,0,200,24">');
    assert.equal(detail(await byLabel.run([{ do: 'type', label: '密码', value: 'x' }])).error, 'PASSWORD_FIELD');
});
test('type refuses what is not a text field or cannot take text: a checkbox, read-only, disabled, covered', async () => {
    const box = fakeTab('<input id="q" type="checkbox" data-rect="0,0,16,16">');
    assert.equal(detail(await box.run([{ do: 'type', selector: '#q', value: 'x' }])).error, 'NOT_EDITABLE');
    const div = fakeTab('<div id="q" data-rect="0,0,100,20">x</div>');
    assert.equal(detail(await div.run([{ do: 'type', selector: '#q', value: 'x' }])).error, 'NOT_EDITABLE');
    const ro = fakeTab('<input id="q" readonly data-rect="0,0,200,24">');
    const r = await ro.run([{ do: 'type', selector: '#q', value: 'x' }]);
    assert.equal(detail(r).error, 'NOT_EDITABLE');
    assert.equal(detail(r).readonly, true);
    const dis = fakeTab('<input id="q" disabled data-rect="0,0,200,24">');
    assert.equal(detail(await dis.run([{ do: 'type', selector: '#q', value: 'x', timeoutMs: 300 }])).error, 'DISABLED');
    const cov = fakeTab('<input id="q" data-rect="0,0,200,24"><div style="position:fixed; z-index:9" data-rect="0,0,1000,600"></div>');
    assert.equal(detail(await cov.run([{ do: 'type', selector: '#q', value: 'x', timeoutMs: 300 }])).error, 'COVERED');
    for (const f of [box, div, ro, dis, cov]) assert.equal(f.sendCount('Input.insertText'), 0);
});
test('type: two fields with the same label are ambiguous; nth names one; a field the page ignores the text of fails', async () => {
    const f = fakeTab('<input id="a" placeholder="名称" data-rect="0,0,200,24"><input id="b" placeholder="名称" data-rect="0,30,200,24">');
    assert.equal(detail(await f.run([{ do: 'type', label: '名称', value: 'x' }])).error, 'AMBIGUOUS');
    assert.equal((await f.run([{ do: 'type', label: '名称', value: 'x', nth: 1 }])).ok, true);
    assert.equal(f.doc.getElementById('b').value, 'x');
    assert.equal(f.doc.getElementById('a').value, '');
    const g = fakeTab('<input id="q" data-rect="0,0,200,24">');
    g.fail.set('Input.insertText', { error: new Error('nothing typed') });
    const r = await g.run([{ do: 'type', selector: '#q', value: 'abc' }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).dispatched, true);
});
test('a field whose page takes the text away again fails the step (NOT_TYPED), and so does a clear that leaves text behind', async () => {
    const f = fakeTab('<input id="q" data-rect="0,0,200,24">');
    f.doc.getElementById('q').addEventListener('input', () => { f.doc.getElementById('q').value = ''; });
    const r = await f.run([{ do: 'type', selector: '#q', value: 'abc' }]);
    assert.equal(detail(r).error, 'NOT_TYPED');
    assert.equal(detail(r).dispatched, true);
    assert.equal(detail(r).fieldLength, 0);
    const g = fakeTab('<input id="q" value="old" data-rect="0,0,200,24">');
    g.doc.getElementById('q').addEventListener('input', () => { g.doc.getElementById('q').value = 'stuck'; });
    const c = await g.run([{ do: 'type', selector: '#q', value: '', clear: true }]);
    assert.equal(detail(c).error, 'NOT_TYPED');
    assert.equal(detail(c).fieldLength, 5);
    const h = fakeTab('<input id="q" value="old" data-rect="0,0,200,24">');
    h.doc.getElementById('q').addEventListener('input', () => { h.doc.getElementById('q').value = ''; });
    const w = await h.run([{ do: 'type', selector: '#q', value: 'abc', clear: true }]);
    assert.equal(detail(w).error, 'NOT_TYPED', 'a clear-and-type that ends with an empty field');
});
test('a field label is exact unless contains: "名称" is not the field "商品名称"', async () => {
    const html = '<input id="a" placeholder="名称" data-rect="0,0,200,24"><input id="b" placeholder="商品名称" data-rect="0,30,200,24">';
    const f = fakeTab(html);
    assert.equal((await f.run([{ do: 'type', label: '名称', value: 'x' }])).ok, true);
    assert.equal(f.doc.getElementById('a').value, 'x');
    assert.equal(f.doc.getElementById('b').value, '');
    const g = fakeTab(html);
    assert.equal(detail(await g.run([{ do: 'type', label: '名称', contains: true, value: 'x' }])).error, 'AMBIGUOUS');
    assert.equal(g.sendCount('Input.insertText'), 0);
});
test('a field that does not take the focus is not typed into: the text would go to whatever else has it', async () => {
    const f = fakeTab('<input id="q" data-rect="0,0,200,24"><input id="other" data-rect="0,40,200,24">');
    f.doc.getElementById('other').focus();
    f.doc.getElementById('q').addEventListener('focus', () => f.doc.getElementById('other').focus());
    const r = await f.run([{ do: 'type', selector: '#q', value: 'secret-text', timeoutMs: 300 }]);
    assert.equal(detail(r).error, 'NOT_FOCUSED');
    assert.equal(f.sendCount('Input.insertText'), 0);
    assert.equal(f.doc.getElementById('other').value, '');
});
test('the typed value never appears in a result or a log line, only its length', async () => {
    const f = fakeTab('<input id="q" data-rect="0,0,200,24">');
    const lines = [];
    const r = await f.run([{ do: 'type', selector: '#q', value: 'TOPSECRETVALUE-42' }], { log: (l) => lines.push(l) });
    assert.equal(r.ok, true);
    assert.equal(JSON.stringify(r).includes('TOPSECRET'), false);
    assert.equal(lines.join('\n').includes('TOPSECRET'), false);
    assert.equal(detail(r).chars, 17);
});

// ------------------------------------------------------------------------------------------------ scroll, press
test('scroll into view by selector or text, by a row or a container alone, and a wheel scroll by y', async () => {
    const f = fakeTab('<div data-rect="0,0,100,5000"></div><h2 id="h" data-rect="0,2000,200,30">商品列表</h2><div id="list" data-rect="0,2100,400,200">x</div><table><tr data-rect="0,3000,400,30"><td>8001</td></tr></table>', { doc: { height: 600 } });
    assert.equal((await f.run([{ do: 'scroll', text: '商品列表' }])).ok, true);
    assert.ok(Math.abs(f.doc.scrollY - (2015 - 300)) < 1);
    assert.equal((await f.run([{ do: 'scroll', row: { containing: '8001' } }])).ok, true);
    assert.ok(f.doc.scrollY > 2500);
    assert.equal((await f.run([{ do: 'scroll', y: -500 }])).ok, true);
    assert.ok(f.doc.scrollY < 3000);
    const wheels = f.callsOf('Input.dispatchMouseEvent').filter((m) => m.type === 'mouseWheel');
    assert.equal(wheels.length, 1);
    assert.equal(wheels[0].deltaY, -500);
    assert.equal(wheels[0].x, 500);
    assert.equal(wheels[0].y, 300, 'over the middle of the viewport');
    const over = await f.run([{ do: 'scroll', selector: '#list', y: 100 }]);
    assert.equal(over.ok, true);
    const w2 = f.callsOf('Input.dispatchMouseEvent').filter((m) => m.type === 'mouseWheel').at(-1);
    assert.equal(w2.deltaY, 100);
    const miss = await f.run([{ do: 'scroll', selector: '#nope', timeoutMs: 300 }]);
    assert.equal(detail(miss).error, 'NOT_FOUND');
});
test('press sends the key down and up: Enter carries its text, Escape / Tab / arrows are raw keys', async () => {
    const f = fakeTab('<input id="q" data-rect="0,0,200,24">');
    f.doc.getElementById('q').focus();
    const r = await f.run(['Enter', 'Escape', 'Tab', 'ArrowDown'].map((key) => ({ do: 'press', key })));
    assert.equal(r.ok, true);
    const keys = f.callsOf('Input.dispatchKeyEvent');
    assert.deepEqual(keys.map((k) => `${k.type}:${k.key}`), ['keyDown:Enter', 'keyUp:Enter', 'rawKeyDown:Escape', 'keyUp:Escape', 'rawKeyDown:Tab', 'keyUp:Tab', 'rawKeyDown:ArrowDown', 'keyUp:ArrowDown']);
    assert.equal(keys[0].text, '\r');
    assert.equal(keys[0].windowsVirtualKeyCode, 13);
    assert.equal(keys[4].windowsVirtualKeyCode, 9);
});

// ------------------------------------------------------------------------------------------------ the dressings of the real pages
test('a virtual list: rows that are not rendered yet appear after a wheel scroll, and are then found', async () => {
    const f = fakeTab('<div id="list" class="virtual-list" style="overflow:auto" data-rect="0,0,600,300"></div>', { doc: { height: 300 } });
    const list = f.doc.getElementById('list');
    const render = () => {
        list.innerHTML = '';
        const first = Math.max(0, Math.floor(f.doc.scrollY / 30) - 3);
        for (let i = first; i < first + 12; i += 1) f.doc.add(list, `<div class="list-row" data-rect="0,${i * 30},600,30"><span>${9000 + i}</span><a>下架</a></div>`);
    };
    f.doc.add(f.doc.body, '<div data-rect="0,0,10,3000"></div>');
    render();
    f.doc.onScroll.push(render);
    const before = await f.run([{ do: 'exists', text: '9015', expect: false }]);
    assert.equal(before.ok, true);
    const r = await f.run([{ do: 'scroll', y: 450 }, { do: 'waitFor', text: '9015' }, { do: 'click', text: '下架', row: { containing: '9015' } }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps.filter((s) => !s.ok)));
});
test('a popconfirm anchored to a button: click opens it, then the confirm inside it is reached with within dialog', async () => {
    const f = fakeTab(`<button id="del" data-rect="100,100,60,30">删除</button><div id="pop" class="ant-popover ant-popconfirm" style="display:none" data-rect="60,140,200,100"><button id="no" data-rect="70,190,50,26">取消</button><button id="yes" data-rect="130,190,50,26">确定</button></div><button id="other" data-rect="400,400,50,26">确定</button>`);
    f.doc.getElementById('del').addEventListener('click', () => f.doc.getElementById('pop').setAttribute('style', 'display:block'));
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '确定', within: { dialog: true } }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    assert.equal(f.doc.clicks.at(-1).el.id, 'yes');
});

// ------------------------------------------------------------------------------------------------ review round: F03 (a row is found by a whole number or word, not by a piece of a longer one)
const idRows = (...rowsOf) => `<table class="ant-table"><tbody>${rowsOf.map(([id, title]) => `<tr class="ant-table-row"><td>${id}</td><td>${title}</td><td><a id="a${id}" tabindex="0">下架</a></td></tr>`).join('')}</tbody></table>`;
test('F03: a row text that begins or ends with an ASCII letter or digit is a whole word or number: 123 is not in 1234, 20251234, a123, sku_123 or ¥1123.50 — the row of 1234 is never taken for the row of 123', async () => {
    for (const [what, page] of [
        ['a longer id (1234) and another row', idRows(['99', '商品丙'], ['1234', '商品乙'])],
        ['an order number that ends with it (20251234)', idRows(['99', '商品丙'], ['20251234', '商品乙'])],
        ['a price that holds it (¥1123.50)', idRows(['777', '¥1123.50'])],
        ['the integer part of a price (¥123.50)', idRows(['777', '¥123.50'])],
        ['the fraction of a price (¥7.123)', idRows(['777', '¥7.123'])],
        ['an id with a letter in front (a123)', idRows(['a123', '商品乙'])],
        ['an id with an underscore in front (sku_123)', idRows(['sku_123', '商品乙'])],
        ['an id with a letter after it (123a)', idRows(['123a', '商品乙'])],
    ]) {
        const f = fakeTab(page);
        const r = await f.run([{ do: 'click', text: '下架', row: { containing: '123' }, timeoutMs: 300 }]);
        assert.equal(r.ok, false, what);
        assert.equal(detail(r).error, 'ROW_NOT_FOUND', what);
        assert.match(detail(r).message, /as a whole word or number/, 'the failure says why a row that holds the digits is not the row');
        assert.equal(press(f).length, 0, `${what}: nothing was pressed`);
    }
});
test('F03: with the rows of 123 and 1234 both there, 123 is the one row that holds it — not ambiguous, and never the other', async () => {
    const f = fakeTab(idRows(['123', '商品甲'], ['1234', '商品乙']));
    const r = await f.run([{ do: 'click', text: '下架', row: { containing: '123' } }]);
    assert.equal(r.ok, true, JSON.stringify(detail(r)));
    assert.deepEqual(clickedIds(f), ['a123']);
    const g = fakeTab(idRows(['123', '商品甲'], ['1234', '商品乙']));
    assert.equal((await g.run([{ do: 'click', text: '下架', row: { containing: '1234' } }])).ok, true);
    assert.deepEqual(clickedIds(g), ['a1234']);
});
test('F03: the number stands alone when a separator, a Han character, the start or the end is next to it; two rows that both hold it are still ambiguous', async () => {
    for (const cell of ['123', '编号123件', '库存:123', '(123)', 'ID 123 end', '123-2', 'x 123']) {
        const f = fakeTab(idRows(['900', cell]));
        const r = await f.run([{ do: 'click', text: '下架', row: { containing: '123' } }]);
        assert.equal(r.ok, true, `${cell}: ${JSON.stringify(detail(r))}`);
    }
    const two = fakeTab(idRows(['555', '测试123商品'], ['123', '商品乙']));
    assert.equal(detail(await two.run([{ do: 'click', text: '下架', row: { containing: '123' } }])).error, 'ROW_AMBIGUOUS', 'the title of another row holds it as a number of its own: that is what ambiguity is for');
});
test('F03: only an edge that is an ASCII letter or digit asks for a boundary — Han text and a text with a space stay plain substrings, at the edge that is not a letter or digit too', async () => {
    const han = fakeTab(idRows(['1', '测试商品甲'], ['2', '另一个']));
    assert.equal((await han.run([{ do: 'click', text: '下架', row: { containing: '商品' } }])).ok, true, 'Han text is a substring');
    assert.deepEqual(clickedIds(han), ['a1']);
    const order = fakeTab(idRows(['900', '订单 5001'], ['901', '订单 50012']));
    assert.equal((await order.run([{ do: 'click', text: '下架', row: { containing: '订单 5001' } }])).ok, true, 'the end of "订单 5001" is a digit: 50012 is not it');
    assert.deepEqual(clickedIds(order), ['a900']);
    const iphone = fakeTab(idRows(['900', 'iPhone 15'], ['901', 'iPhone 150']));
    assert.equal((await iphone.run([{ do: 'click', text: '下架', row: { containing: 'iPhone 15' } }])).ok, true);
    assert.deepEqual(clickedIds(iphone), ['a900']);
    const dash = fakeTab(idRows(['900', 'A-1'], ['901', 'A-12']));
    assert.equal((await dash.run([{ do: 'click', text: '下架', row: { containing: 'A-1' } }])).ok, true, 'a hyphen inside the needle is part of it');
    assert.deepEqual(clickedIds(dash), ['a900']);
});
test('F03: every step that scopes by a row uses the same boundary — check, survey, scroll and exists', async () => {
    const page = `<table class="ant-table"><tbody><tr class="ant-table-row"><td>1234</td><td>${box()}</td></tr></tbody></table>`;
    for (const step of [{ do: 'check', row: { containing: '123' }, timeoutMs: 300 }, { do: 'survey', scope: { row: { containing: '123' } } }, { do: 'scroll', row: { containing: '123' }, timeoutMs: 300 }]) {
        const f = fakeTab(page);
        const r = await f.run([step]);
        assert.equal(r.ok, false, step.do);
        assert.match(detail(r).error, /ROW_NOT_FOUND|WITHIN_NOT_FOUND|NOT_FOUND/, step.do);
    }
    const f = fakeTab(page);
    assert.equal((await f.run([{ do: 'exists', text: '1234', row: { containing: '1234' }, expect: true }])).ok, true);
});

// ------------------------------------------------------------------------------------------------ review round: F14 (disabled the page marks in other ways), F13 (<base target>), F11 (log-out controls), F06 (a dialog still fading)
const OTHER_DISABLED = [
    ['a CSS-module class with a hash after "disabled" (Btn_disabled__2xYz)', '<button id="t" class="Btn_btn__9a Btn_disabled__2xYz">提交</button>'],
    ['data-disabled="true"', '<button id="t" data-disabled="true">提交</button>'],
    ['a bare data-disabled attribute (Radix writes it like that)', '<button id="t" data-disabled>提交</button>'],
    ['data-disabled="disabled"', '<button id="t" data-disabled="disabled">提交</button>'],
    ['a camelCase class (btnDisabled)', '<button id="t" class="btn btnDisabled">提交</button>'],
    ['a plain "disabled" class', '<button id="t" class="btn disabled">提交</button>'],
    ['data-disabled on a wrapper two levels up', '<div data-disabled="true"><div><button id="t">提交</button></div></div>'],
    ['a hashed disabled class on a wrapper', '<span class="Item_disabled__7k2"><button id="t">提交</button></span>'],
];
for (const [name, html] of OTHER_DISABLED) {
    test(`F14: disabled is not clickable: ${name}`, async () => {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', text: '提交', timeoutMs: 300 }]);
        assert.equal(detail(r).error, 'DISABLED');
        assert.equal(press(f).length, 0);
        const g = fakeTab(html);
        assert.equal(detail(await g.run([{ do: 'click', text: '提交', synthetic: true, timeoutMs: 300 }])).error, 'DISABLED', 'a synthetic click too');
    });
}
test('F14: what only looks disabled, or says it is not, is not refused — a grey class that is no disabled mark, aria-busy, aria-disabled="false", data-disabled="false", "enabled", "not-disabled", "disabledText"', async () => {
    for (const html of ['<button id="t" class="btn disabled-look">提交</button>', '<button id="t" aria-busy="true">提交</button>', '<div id="t" role="button" aria-disabled="false">提交</div>',
        '<button id="t" data-disabled="false">提交</button>', '<button id="t" class="btn enabled">提交</button>', '<button id="t" class="not-disabled">提交</button>',
        '<button id="t" class="disabledText">提交</button>', '<button id="t" class="btn-disabled-icon">提交</button>']) {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', text: '提交', timeoutMs: 300 }]);
        assert.equal(r.ok, true, `${html}: ${JSON.stringify(detail(r))}`);
    }
});

const BASE = (target) => `<base target="${target}">`;
test('F13: a link or a form without a target of its own follows <base target>: "_blank" is refused before the click, "_self" is fine, and a target of its own wins', async () => {
    const link = (extra = '') => `<a id="t" href="/ffa/x"${extra}>去</a>`;
    const f = fakeTab(`${BASE('_blank')}${link()}`);
    const r = await f.run([{ do: 'click', text: '去' }]);
    assert.equal(detail(r).error, 'LINK_BLOCKED');
    assert.equal(detail(r).why, 'new-window');
    assert.equal(f.doc.clicks.length, 0);
    assert.equal(press(f).length, 0, 'nothing was pressed');
    assert.equal(detail(await fakeTab(`${BASE('_blank')}${link()}`).run([{ do: 'click', text: '去', synthetic: true }])).error, 'LINK_BLOCKED', 'a synthetic click too');
    assert.equal(detail(await fakeTab(`${BASE('report')}${link()}`).run([{ do: 'click', text: '去' }])).why, 'new-window', 'a named window is a window');
    assert.equal((await fakeTab(`${BASE('_self')}${link()}`).run([{ do: 'click', text: '去' }])).ok, true);
    assert.equal((await fakeTab(`${BASE('_top')}${link()}`).run([{ do: 'click', text: '去' }])).ok, true);
    assert.equal((await fakeTab(`${BASE('_blank')}${link(' target="_self"')}`).run([{ do: 'click', text: '去' }])).ok, true, 'the link says where itself');
    assert.equal(detail(await fakeTab(`${link(' target="_blank"')}`).run([{ do: 'click', text: '去' }])).error, 'LINK_BLOCKED', 'as before');
    assert.equal((await fakeTab(`<base href="/ffa/">${link()}`).run([{ do: 'click', text: '去' }])).ok, true, 'a base without a target changes nothing');
    const g = fakeTab(`${BASE('_blank')}<a href="javascript:void(0)" id="t">脚本</a>`);
    assert.equal((await g.run([{ do: 'click', text: '脚本' }])).ok, true, 'javascript: is the page\'s own code');
    const h = fakeTab(`${BASE('_blank')}<a id="t" href="/ffa/x" target="">去</a>`);
    assert.equal((await h.run([{ do: 'click', text: '去' }])).ok, true, 'a target attribute that is empty is "this window": the base does not apply');
});
test('F13: a form follows <base target> too, unless the form or the control that submits it has a target of its own', async () => {
    const form = (formAttrs = '', buttonAttrs = '') => `<form action="/ffa/save" method="post"${formAttrs}><button id="t"${buttonAttrs}>去</button></form>`;
    const r = await fakeTab(`${BASE('_blank')}${form()}`).run([{ do: 'click', text: '去' }]);
    assert.equal(detail(r).error, 'LINK_BLOCKED');
    assert.equal(detail(r).why, 'new-window');
    assert.equal((await fakeTab(`${BASE('_blank')}${form(' target="_self"')}`).run([{ do: 'click', text: '去' }])).ok, true, 'the form says where itself');
    assert.equal((await fakeTab(`${BASE('_blank')}${form('', ' formtarget="_self"')}`).run([{ do: 'click', text: '去' }])).ok, true, 'the control says where itself');
    assert.equal((await fakeTab(`${BASE('_self')}${form()}`).run([{ do: 'click', text: '去' }])).ok, true);
    const e = fakeTab(`${BASE('_blank')}<form action="/ffa/save"><input id="t"></form>`);
    e.doc.getElementById('t').focus();
    assert.equal(detail(await e.run([{ do: 'press', key: 'Enter' }])).why, 'new-window', 'Enter in a text field submits it to the base target too');
});

const LOGOUT_LABELS = ['安全退出', '退出系统', '登出系统', '⎋ Logout', 'Log off', 'LOG OUT', 'Sign-out', 'sign out', '退出当前账号', '注销账号', '[ 退出登录 ]', '退出登录 ›', '登 出', 'Log  Out', 'Logout', 'Sign off'];
test('F11: a control whose short label says log out, sign out, log off or 退出 + 登录 / 账号 / 系统, with icons and punctuation around it, is refused however it is found', async () => {
    for (const label of LOGOUT_LABELS) {
        const f = fakeTab(`<button id="t" class="menu">${label}</button>`);
        assert.equal(detail(await f.run([{ do: 'click', selector: '.menu' }])).error, 'LOGOUT_CONTROL', label);
        assert.equal(detail(await f.run([{ do: 'click', text: label }])).error, 'LOGOUT_CONTROL', `${label} by text`);
        assert.equal(detail(await f.run([{ do: 'click', selector: '.menu', synthetic: true }])).error, 'LOGOUT_CONTROL', `${label} synthetic`);
        assert.equal(f.doc.clicks.length, 0, label);
        assert.equal(press(f).length, 0, `${label}: nothing was pressed`);
    }
});
test('F11: a lone 退出 (leave edit mode, full screen), a label that is longer than 12 characters, and other words that only look alike are not log-out controls', async () => {
    for (const label of ['退出', '退出编辑', '退出全屏', '退出预览模式', '登录', '日志', 'Login', '查看登出说明文档的详细内容与帮助', 'Blog out', '出口']) {
        const f = fakeTab(`<button id="t">${label}</button>`);
        const r = await f.run([{ do: 'click', selector: '#t', timeoutMs: 300 }]);
        if (label === 'Blog out') assert.equal(detail(r).error, 'LOGOUT_CONTROL', 'the letters "log out" inside a short word: refused, the safe side');
        else assert.equal(r.ok, true, `${label}: ${JSON.stringify(detail(r))}`);
    }
});
test('F11: a click on what is INSIDE a log-out control (its icon, its label span) is refused — the click would reach the control around it; eight levels up are looked at, not more', async () => {
    const pages = [
        ['an icon span inside a log-out button', '<button id="lo" class="menu">退出登录<span id="t" data-rect="200,0,14,14">×</span></button>'],
        ['an icon inside a menu item that logs out', '<ul><li role="menuitem" id="lo">登出<i id="t" data-rect="200,0,14,14"></i></li></ul>'],
        ['an svg-like span inside a link that logs out', '<a id="lo" class="ant-dropdown-menu-item" href="javascript:void(0)">安全退出<span id="t" data-rect="200,0,14,14"></span></a>'],
        ['a span in a pointer-cursor div that logs out', '<div id="lo" style="cursor:pointer" class="x">Logout<span id="t" data-rect="200,0,14,14">›</span></div>'],
    ];
    for (const [name, html] of pages) {
        const f = fakeTab(html);
        const r = await f.run([{ do: 'click', selector: '#t', timeoutMs: 300 }]);
        assert.equal(detail(r).error, 'LOGOUT_CONTROL', name);
        assert.equal(f.doc.clicks.length, 0, name);
        assert.equal(press(f).length, 0, `${name}: nothing was pressed`);
        assert.equal(detail(await fakeTab(html).run([{ do: 'click', selector: '#t', synthetic: true, timeoutMs: 300 }])).error, 'LOGOUT_CONTROL', `${name}: a synthetic click too`);
    }
    const wrapped = (levels) => `<button id="lo">退出登录${'<span>'.repeat(levels)}<i id="t" data-rect="200,0,14,14">x</i>${'</span>'.repeat(levels)}</button>`;
    assert.equal(detail(await fakeTab(wrapped(7)).run([{ do: 'click', selector: '#t', timeoutMs: 300 }])).error, 'LOGOUT_CONTROL', 'the button is eight levels above the icon');
    assert.equal((await fakeTab(wrapped(8)).run([{ do: 'click', selector: '#t', timeoutMs: 300 }])).ok, true, 'nine levels above: out of reach (said in the handoff)');
    // a control around a normal button does not make the button a log-out control, and the page\'s own big containers are not labels
    const ok = fakeTab('<div class="ant-dropdown-menu-item" tabindex="0"><span>编辑</span><button id="t">保存</button></div>');
    assert.equal((await ok.run([{ do: 'click', selector: '#t' }])).ok, true);
    const plain = fakeTab('<div id="w">退出登录<button id="t">保存</button></div>');
    assert.equal((await plain.run([{ do: 'click', selector: '#t' }])).ok, true, 'a plain element around the button is no control: only what looks like one counts above the target');
    const big = fakeTab(`<div tabindex="0" style="cursor:pointer">${'文字'.repeat(40)}退出登录<button id="t">保存</button></div>`);
    assert.equal((await big.run([{ do: 'click', selector: '#t' }])).ok, true, 'a container with a long text is not labelled by a word in it');
});
// a dialog that is still fading in or out is not what a person sees "there": the press waits until what animates has stopped
const animation = (state = 'running', iterations = 1, endTime = 400) => ({ playState: state, effect: { getComputedTiming: () => ({ iterations, endTime }) } });
const MODALS = `<button id="open" data-rect="0,0,80,24">打开</button>
<div id="m1" role="dialog" class="ant-modal-wrap" style="position:fixed; z-index:1000" data-rect="0,100,600,200"><button id="ok1" data-rect="10,110,80,24">确定</button></div>`;
test('F06: a target inside something that runs a finite animation or transition is not pressed until it has stopped — the press waits, the step says why when its time is up', async () => {
    const f = fakeTab(MODALS);
    f.doc.getElementById('m1').animations = [animation()];
    f.clock.after(700, () => { f.doc.getElementById('m1').animations = []; });
    const r = await f.run([{ do: 'click', text: '确定', within: { dialog: true } }]);
    assert.equal(r.ok, true, JSON.stringify(detail(r)));
    assert.ok(r.steps[0].ms >= 700, `waited for the animation: ${r.steps[0].ms} ms`);
    assert.deepEqual(clickedIds(f), ['ok1']);
    const g = fakeTab(MODALS);
    g.doc.getElementById('m1').animations = [animation()];
    const timedOut = await g.run([{ do: 'click', text: '确定', within: { dialog: true }, timeoutMs: 500 }]);
    assert.equal(detail(timedOut).error, 'UNSTABLE');
    assert.match(detail(timedOut).message, /still animating/);
    assert.equal(press(g).length, 0, 'never pressed');
    assert.equal(g.doc.clicks.length, 0);
});
test('F06: the animation of the target itself, or of any ancestor, counts; one that runs for ever (a spinner), one that has finished or is paused, and one on a child do not', async () => {
    const page = '<div id="outer"><div id="inner"><button id="t" data-rect="10,10,80,24"><span id="child">确定</span></button></div></div>';
    for (const where of ['t', 'inner', 'outer']) {
        const f = fakeTab(page);
        f.doc.getElementById(where).animations = [animation()];
        assert.equal(detail(await f.run([{ do: 'click', text: '确定', timeoutMs: 300 }])).error, 'UNSTABLE', where);
        assert.equal(press(f).length, 0, where);
    }
    const others = [['one that never ends (iterations Infinity)', animation('running', Infinity, Infinity)], ['one with an infinite end time', animation('running', 1, Infinity)], ['a finished one', animation('finished')], ['a paused one', animation('paused')], ['an idle one', animation('idle')]];
    for (const [name, a] of others) {
        const f = fakeTab(page);
        f.doc.getElementById('outer').animations = [a];
        assert.equal((await f.run([{ do: 'click', text: '确定', timeoutMs: 300 }])).ok, true, name);
    }
    const onChild = fakeTab(page);
    onChild.doc.getElementById('child').animations = [animation()];
    assert.equal((await onChild.run([{ do: 'click', text: '确定', timeoutMs: 300 }])).ok, true, 'an animation below the target is not above it');
    const noApi = fakeTab(page);
    noApi.doc.getElementById('outer').getAnimations = () => { throw new Error('not supported'); };
    assert.equal((await noApi.run([{ do: 'click', text: '确定', timeoutMs: 300 }])).ok, true, 'a page where getAnimations does not work is not stuck');
});
test('F06: every step that presses or types looks at it — click (also synthetic), check, type and hover', async () => {
    const page = `<div id="wrap">${box()}<input id="q" data-rect="0,60,100,24"><button id="b" data-rect="0,100,80,24">确定</button><table><tr><td>${box()}</td><td>1001</td></tr></table></div>`;
    for (const step of [{ do: 'click', text: '确定' }, { do: 'click', text: '确定', synthetic: true }, { do: 'hover', text: '确定' }, { do: 'type', selector: '#q', value: 'v' }, { do: 'check', row: { containing: '1001' } }]) {
        const f = fakeTab(page);
        f.doc.getElementById('wrap').animations = [animation()];
        const r = await f.run([{ ...step, timeoutMs: 300 }]);
        assert.equal(detail(r).error, 'UNSTABLE', step.do + (step.synthetic ? ' synthetic' : ''));
        assert.equal(f.doc.clicks.length, 0);
        assert.equal(f.sendCount('Input.insertText'), 0);
    }
});
test('F06: the two modals of the reviewer: the first fades out for 600 ms while the second opens 100 ms after its confirm — the second confirm is for the second dialog, each is pressed once', async () => {
    const f = fakeTab(`<button id="open" data-rect="0,0,80,24">打开</button>
<div id="m1" role="dialog" class="ant-modal-wrap" style="display:none; position:fixed; z-index:1000" data-rect="0,100,600,200"><button id="ok1" data-rect="10,110,80,24">确定</button></div>
<div id="m2" role="dialog" class="ant-modal-wrap" style="display:none; position:fixed; z-index:1000" data-rect="0,100,600,200"><button id="ok2" data-rect="10,110,80,24">确定</button></div>`);
    const d = f.doc;
    d.getElementById('open').addEventListener('click', () => { d.getElementById('m1').setAttribute('style', 'position:fixed; z-index:1000'); });
    d.getElementById('ok1').addEventListener('click', () => {
        d.getElementById('m1').animations = [animation('running', 1, 600)];
        f.clock.after(600, () => { d.getElementById('m1').animations = []; d.getElementById('m1').setAttribute('style', 'display:none'); });
        f.clock.after(100, () => { d.getElementById('m2').setAttribute('style', 'position:fixed; z-index:1000'); });
    });
    const r = await f.run([{ do: 'click', text: '打开' }, { do: 'click', text: '确定', within: { dialog: true } }, { do: 'click', text: '确定', within: { dialog: true } }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps.map((s) => s.detail)));
    assert.deepEqual(clickedIds(f), ['open', 'ok1', 'ok2'], 'the first dialog is pressed once, then the second');
});

// ---- the reviewers' gap tests (each passes on the driver and fails on the mutant it was written for)
test('T11: of a button with a decoration of the same label inside it, the result describes the button', async () => {
    const f = fakeTab('<button id="o"><span id="i" tabindex="0">保存</span></button>');
    const r = await f.run([{ do: 'click', text: '保存' }]);
    assert.equal(r.ok, true);
    assert.equal(detail(r).tag, 'button');
    assert.equal(detail(r).role, 'button');
});
test('T17: a field that has a label and a placeholder is found by its label', async () => {
    const f = fakeTab('<label for="n">名称</label><input id="n" placeholder="请输入商品名称">');
    const r = await f.run([{ do: 'type', label: '名称', value: 'abc' }]);
    assert.equal(r.ok, true, JSON.stringify(detail(r)));
    assert.equal(f.doc.getElementById('n').value, 'abc');
});
test('W05: two open dialogs that do not overlap and have no z-index: the later one in the document is the one within {dialog:true} means', async () => {
    const f = fakeTab('<div role="dialog" id="d1" data-rect="10,10,200,60"><button id="a1">确定</button></div><div role="dialog" id="d2" data-rect="300,10,200,60"><button id="a2">确定</button></div>');
    const r = await f.run([{ do: 'click', text: '确定', within: { dialog: true } }]);
    assert.equal(r.ok, true, JSON.stringify(detail(r)));
    assert.deepEqual(f.doc.clicks.map((c) => c.el.id), ['a2']);
});
test('V03: an element with a width and no height is not visible (geometry through the stub\'s data-rect)', async () => {
    const f = fakeTab('<div id="z" data-rect="0,0,100,0">隐藏行</div><div id="v" data-rect="0,30,100,20">可见行</div>');
    const r = await f.run([{ do: 'exists', text: '隐藏行', expect: false, timeoutMs: 300 }, { do: 'exists', text: '可见行', expect: true }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps.map((x) => x.detail)));
});

test('F11: a hover on a log-out control is refused too (the same walk), and so is a click whose point falls deeper than eight levels inside one — the control itself is looked at, not only what the pointer hits', async () => {
    const hover = fakeTab('<button id="lo">安全退出</button>');
    assert.equal(detail(await hover.run([{ do: 'hover', text: '安全退出' }])).error, 'LOGOUT_CONTROL');
    assert.equal(detail(await fakeTab('<button id="lo">退出登录</button>').run([{ do: 'hover', selector: '#lo' }])).error, 'LOGOUT_CONTROL');
    const deep = `<button id="lo" data-rect="0,0,200,40">退出登录${'<span data-rect="0,0,200,40">'.repeat(9)}<i data-rect="0,0,200,40">x</i>${'</span>'.repeat(9)}</button>`;
    const f = fakeTab(deep);
    assert.equal(detail(await f.run([{ do: 'click', selector: '#lo', timeoutMs: 300 }])).error, 'LOGOUT_CONTROL', 'the point falls on the icon nine levels down: the button is the target and is looked at');
    assert.equal(press(f).length, 0);
    const g = fakeTab(deep);
    assert.equal(detail(await g.run([{ do: 'click', selector: '#lo', synthetic: true, timeoutMs: 300 }])).error, 'LOGOUT_CONTROL', 'a synthetic click too');
    assert.equal(g.doc.clicks.length, 0);
});
