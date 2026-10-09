import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OUTPUT_TEXT_MAX, actsOnPage, cleanDetail, closedShadowFacts, parseSteps, protocolReason, revealsPageText, runSteps } from '../src/page-driver.mjs';
import { ARIA_ROLES, LABEL_WORDS, ariaRole, classToken, genericLabel } from '../src/page-driver-labels.mjs';
import { fakeTab, makeClock } from './page-driver-helpers.mjs';

// Output discipline: real pages carry business data (product titles, shop names, prices, ids in inputs). A result, a log line or an error never
// holds page text beyond short labels — not what a table cell says, not an input's value, not a title attribute, not a URL or a token.

const LEAKS = [
    'SHOPNAME-QIJIAN', 'TITLE-ALPHA', 'TITLE-BRAVO', 'SECRET-INPUT-VALUE', 'TEXTAREA-BUSINESS-NOTE', 'TOOLTIP-FULL-TITLE', 'TOKEN-abc123', 'SECRETTOKEN',
    'EDITABLE-BUSINESS-CONTENT', 'HIDDEN-SECRET-TEXT', 'FRAME-SECRET', 'PWDVALUE', '某某旗舰店', '测试商品标题甲乙丙丁', 'SELECT-OPTION-SECRET', 'ARIA-LONG-SECRET',
    'PLACEHOLDER-SECRET', 'LONG-BUTTON-LABEL-SECRET', 'DATA-ATTR-SECRET', 'TOAST-SECRET-MESSAGE', '1299.00', '5000', 'ORDER-778899',
];
const BUSINESS_PAGE = `
<style>.gone { display: none }</style>
<div class="shop-header" data-token="TOKEN-abc123"><span>店铺：某某旗舰店 SHOPNAME-QIJIAN</span><a class="ovui-link" href="/ffa/shop?token=SECRETTOKEN">切换 SHOPNAME-QIJIAN 的店铺入口</a></div>
<div class="toolbar">
  <button class="ant-btn">搜索</button><button class="ant-btn">重置</button>
  <input placeholder="搜索" id="short" value="SECRET-INPUT-VALUE"><input id="long" placeholder="PLACEHOLDER-SECRET 请输入商品名称或者编号进行查询" value="SECRET-INPUT-VALUE">
  <input type="password" id="pw" value="PWDVALUE" placeholder="密码">
  <textarea id="ta">TEXTAREA-BUSINESS-NOTE</textarea>
  <select><option>SELECT-OPTION-SECRET</option></select>
  <div contenteditable="true" id="ce">EDITABLE-BUSINESS-CONTENT</div>
  <button aria-label="ARIA-LONG-SECRET-BUTTON-NAME">🔍</button>
  <button class="ant-btn" title="TOOLTIP-FULL-TITLE">导出</button>
  <button>LONG-BUTTON-LABEL-SECRET-TEXT</button><button>1299.00</button><button>¥19.9</button><button>--</button><button>5000</button>
</div>
<table class="ant-table"><thead><tr><th><label class="ant-checkbox-wrapper"><input type="checkbox"></label></th><th>商品</th><th>价格</th><th>操作</th></tr></thead>
<tbody>
  <tr class="ant-table-row" data-id="ORDER-778899"><td><label class="ant-checkbox-wrapper"><input type="checkbox" style="opacity:0"></label></td><td>1001</td>
    <td><a class="title" href="/ffa/goods/1?token=SECRETTOKEN" title="TOOLTIP-FULL-TITLE">测试商品标题甲乙丙丁戊己庚辛壬癸 TITLE-ALPHA</a></td><td>¥1299.00</td><td>库存 5000</td>
    <td><a>编辑</a><a>下架</a><a data-x="DATA-ATTR-SECRET">删除</a></td></tr>
  <tr class="ant-table-row"><td><label class="ant-checkbox-wrapper"><input type="checkbox" style="opacity:0"></label></td>
    <td><a class="title">TITLE-BRAVO 另一个商品的很长的标题文字</a></td><td>99.9</td><td>库存 12</td><td><a>编辑</a><a>下架</a></td></tr>
</tbody></table>
<div class="gone">HIDDEN-SECRET-TEXT<button>HIDDEN-SECRET-TEXT</button></div>
<div class="ant-message"><span>TOAST-SECRET-MESSAGE</span></div>
`;

const flat = (v) => JSON.stringify(v);
const assertClean = (value, where) => {
    const text = flat(value);
    for (const leak of LEAKS) assert.equal(text.includes(leak), false, `${where}: "${leak}" leaked into ${text.slice(0, 300)}`);
};
const TOKEN = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const assertSurveyShape = (d) => {
    for (const e of d.elements) {
        assert.deepEqual(Object.keys(e).filter((k) => !['tag', 'role', 'label', 'labelChars', 'classes', 'enabled', 'visible', 'inRow', 'inDialog'].includes(k)), []);
        assert.match(e.tag, TOKEN);
        if (e.role) assert.ok(ARIA_ROLES.includes(e.role), e.role);
        if (e.label !== undefined) {
            assert.ok(Array.from(e.label).length <= 12, e.label);
            assert.match(e.label, /\p{L}/u);
            assert.doesNotMatch(e.label, /\d{4,}|\d\.\d/);
            assert.ok(genericLabel(e.label), `a label that is said is made of the page's own chrome words: ${e.label}`);
        }
        if (e.labelChars !== undefined) assert.ok(Number.isInteger(e.labelChars) && e.labelChars > 0);
        assert.ok(e.classes.length <= 2 && e.classes.every((c) => classToken(c)));
        for (const k of ['enabled', 'visible', 'inRow', 'inDialog']) assert.equal(typeof e[k], 'boolean');
    }
    for (const r of d.rows) {
        assert.deepEqual(Object.keys(r).sort(), ['actionCount', 'actions', 'checkboxes', 'header', 'rowIndex']);
        assert.ok(r.actions.every((a) => Array.from(a).length <= 12 && /\p{L}/u.test(a) && genericLabel(a)));
        assert.ok(r.actions.length <= r.actionCount);
    }
};

test('a survey of a page full of business data returns none of it: not cells, values, titles, tooltips, tokens, URLs, hidden text, long labels', async () => {
    const f = fakeTab(BUSINESS_PAGE);
    const r = await f.run([{ do: 'survey', max: 300 }, { do: 'survey', scope: { selector: '.ant-table' } }, { do: 'survey', scope: { row: { containing: '1001' } } }, { do: 'survey', scope: { dialog: true } }]);
    assert.equal(r.steps.filter((s) => s.ok).length, 3, 'the dialog scope has no dialog and says so');
    assert.equal(detail(r, 3).error, 'WITHIN_NOT_FOUND');
    assertClean(r, 'survey');
    for (const i of [0, 1, 2]) assertSurveyShape(detail(r, i));
    const all = detail(r, 0);
    const labels = all.elements.map((e) => e.label).filter(Boolean);
    assert.ok(labels.includes('搜索') && labels.includes('编辑') && labels.includes('下架'), 'the legitimate short labels are there');
    assert.deepEqual(all.rows.filter((row) => !row.header).map((row) => row.actions), [['编辑', '下架', '删除'], ['编辑', '下架']]);
    assert.deepEqual(all.rows.filter((row) => !row.header).map((row) => row.checkboxes), [1, 1]);
    assert.equal(all.rows.find((row) => row.header).header, true);
});
const detail = (r, i) => r.steps[i].detail;

test('a survey counts a dialog once, however many wrappers its markup has, and does not count one that is not shown', async () => {
    const f = fakeTab('<button>页面按钮</button><div class="ant-modal-root" data-rect="0,0,400,300"><div class="ant-modal-wrap" data-rect="0,0,400,300"><div class="ant-modal" data-rect="10,10,380,280"><button>确定</button></div></div></div>');
    assert.equal(detail(await f.run([{ do: 'survey' }]), 0).dialogCount, 1);
    const g = fakeTab('<button>页面按钮</button><div class="arco-modal" style="display:none"><button>确定</button></div>');
    assert.equal(detail(await g.run([{ do: 'survey' }]), 0).dialogCount, 0);
});
test('a survey never describes an input by its value, however short; a field is labelled by its own label / placeholder / aria-label only when that is short', async () => {
    const f = fakeTab('<input value="张三" data-rect="0,0,100,24"><input value="ABC" placeholder="搜索" data-rect="0,30,100,24"><textarea data-rect="0,60,100,24">李四</textarea><button data-rect="0,100,60,24" value="王五">确定</button>');
    const r = await f.run([{ do: 'survey' }]);
    assert.deepEqual(detail(r, 0).elements.map((e) => e.label), [undefined, '搜索', undefined, '确定']);
    assert.equal(/张三|ABC|李四|王五/.test(JSON.stringify(r)), false);
});
test('a survey never describes an input by its value; a field is labelled by its own label / placeholder / aria-label only when that is short', async () => {
    const f = fakeTab(BUSINESS_PAGE);
    const r = await f.run([{ do: 'survey', max: 300 }]);
    const inputs = detail(r, 0).elements.filter((e) => e.tag === 'input' || e.tag === 'textarea' || e.tag === 'select');
    assert.ok(inputs.length >= 5);
    assert.deepEqual(inputs.filter((e) => e.label).map((e) => e.label).sort(), ['密码', '搜索'], 'the two short placeholders; the long placeholder and every value are not there');
    assertClean(r, 'inputs');
});

test('labels of controls that carry data are dropped: a number, a price, a long text, an icon', async () => {
    const f = fakeTab('<button>1299.00</button><button>¥19.9</button><button>--</button><button>5000</button><button>🔍</button><button>LONG-BUTTON-LABEL-SECRET-TEXT</button><button>100234</button><button>确定</button>');
    const r = await f.run([{ do: 'survey' }]);
    assert.deepEqual(detail(r, 0).elements.map((e) => e.label), [undefined, undefined, undefined, undefined, undefined, undefined, undefined, '确定']);
    assertClean(r, 'labels');
});

test('classes are the first two that are a design system\'s or a plain state word: a name with other characters, or one that is neither, is dropped, not shown', async () => {
    const f = fakeTab('<button class="ant-btn 张三的店 ant-btn-primary">a</button><button class="a1 b2 c3 d4">b</button><button class="[x]:y 1z">c</button><button class="ShopName is-disabled arco-btn">d</button><button class="ovui-switch checked Nike-store">e</button>');
    const r = await f.run([{ do: 'survey' }]);
    assert.deepEqual(detail(r, 0).elements.map((e) => e.classes), [['ant-btn', 'ant-btn-primary'], [], [], ['is-disabled', 'arco-btn'], ['ovui-switch', 'checked']]);
});

test('an element\'s description in a click / hover result is a tag, a role and a short label only', async () => {
    const f = fakeTab('<a class="title" data-rect="10,10,300,24">测试商品标题甲乙丙丁戊己庚辛壬癸 TITLE-ALPHA</a><button data-rect="10,50,80,24">下架</button>');
    const r = await f.run([{ do: 'click', selector: '.title' }, { do: 'click', text: '下架' }, { do: 'hover', selector: 'button' }]);
    assert.equal(r.ok, true);
    assert.deepEqual(detail(r, 0), { tag: 'a', labelChars: Array.from('测试商品标题甲乙丙丁戊己庚辛壬癸 TITLE-ALPHA').length, inRow: false, inDialog: false, via: 'trusted', dispatched: true, matched: 1 });
    assert.equal(detail(r, 0).label, undefined, 'a long title is not echoed — its length is');
    assert.equal(detail(r, 1).label, '下架');
    assertClean(r, 'click');
});

test('a failure is worded with counts and the script\'s own text, cut to 20 characters — never the page\'s text', async () => {
    const f = fakeTab(BUSINESS_PAGE);
    const long = 'A'.repeat(100);
    const r = await f.run([{ do: 'click', text: long, timeoutMs: 300 }]);
    assert.equal(detail(r, 0).error, 'NOT_FOUND');
    assert.ok(detail(r, 0).message.includes(`"${'A'.repeat(OUTPUT_TEXT_MAX)}…"`));
    assert.equal(detail(r, 0).message.includes('A'.repeat(OUTPUT_TEXT_MAX + 1)), false);
    for (const step of [
        { do: 'click', text: '编辑' },
        { do: 'click', text: '编辑', row: { containing: '¥' } },
        { do: 'click', selector: 'a.title', nth: 9, timeoutMs: 300 },
        { do: 'click', text: '下架', row: { containing: '1001' }, within: { selector: '.nothing' }, timeoutMs: 300 },
        { do: 'type', selector: '#pw', value: 'x' },
        { do: 'type', selector: '#short', value: 'x', nth: 4, timeoutMs: 300 },
        { do: 'exists', text: 'TOAST-SECRET-MESSAGE', expect: false, timeoutMs: 300 },
        { do: 'count', selector: 'td', expect: 1, timeoutMs: 300 },
        { do: 'check', row: { containing: 'TITLE-BRAVO' }, nth: 3, timeoutMs: 300 },
    ]) {
        const g = fakeTab(BUSINESS_PAGE);
        const res = await g.run([step]);
        const text = flat(res);
        for (const leak of LEAKS.filter((l) => !flat(step).includes(l))) assert.equal(text.includes(leak), false, `${flat(step)}: "${leak}" in ${text.slice(0, 300)}`);
    }
});

test('the typed value, the row text and the target text of a step never reach the log lines beyond 20 characters either', async () => {
    const f = fakeTab(BUSINESS_PAGE);
    const lines = [];
    await f.run([
        { do: 'click', text: '编辑', row: { containing: '1001' } },
        { do: 'type', selector: '#short', value: 'SECRET-INPUT-VALUE-TYPED-BY-THE-SCRIPT', clear: true },
        { do: 'click', text: 'X'.repeat(80), timeoutMs: 200 },
    ], { log: (l) => lines.push(l) });
    const text = lines.join('\n');
    assert.equal(text.includes('TYPED-BY-THE-SCRIPT'), false);
    assert.equal(text.includes('X'.repeat(21)), false);
    for (const line of lines) assert.ok(line.length < 400, line);
});

test('the in-page function is a boundary of its own: what it returns already holds no long label, no number, no value — the node side filtering again is a second wall, not the first', async () => {
    const f = fakeTab(BUSINESS_PAGE);
    const raw = f.page.call('survey', { q: null, max: 300 });
    const text = JSON.stringify(raw);
    for (const leak of LEAKS) assert.equal(text.includes(leak), false, `survey: "${leak}" in ${text.slice(0, 200)}`);
    const okLabel = (l) => { assert.ok(Array.from(l).length <= 12, l); assert.match(l, /\p{L}/u); assert.doesNotMatch(l, /\d{4,}|\d\.\d/); };
    for (const e of raw.elements) { if (e.label !== undefined) okLabel(e.label); assert.match(e.tag, TOKEN); e.classes.forEach((c) => assert.match(c, TOKEN)); }
    for (const row of raw.rows) row.actions.forEach(okLabel);
    assert.ok(raw.elements.some((e) => e.label === '搜索') && raw.rows.some((r) => r.actions.includes('下架')), 'the legitimate short labels are there');
    // an element that a click or a hover describes
    const p = f.page.call('prepare', { q: { kind: 'action', selector: 'a.title', nth: 0 }, mode: 'hover' });
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.equal(p.label, undefined, 'a long title is not echoed');
    assert.equal(JSON.stringify(p).includes('TITLE-ALPHA'), false);
    const q = f.page.call('prepare', { q: { kind: 'action', text: '下架', nth: 0 }, mode: 'hover' });
    assert.equal(q.label, '下架');
    // the covering element of a refusal
    const g = fakeTab(`<button data-rect="10,10,80,30">下架</button><div class="${'x'.repeat(40)}" style="position:fixed; z-index:9" data-rect="0,0,1000,600"></div><div class="ok-name LEAK-CLASS" style="position:fixed; z-index:8" data-rect="0,0,1000,600"></div>`);
    const cov = g.page.call('prepare', { q: { kind: 'action', text: '下架' }, mode: 'click' });
    assert.equal(cov.code, 'COVERED');
    assert.equal(cov.by, 'div', 'a class name that is not a short identifier is not named');
});
test('the in-page function drops a label that has letters AND an id or a price in it, too', async () => {
    const f = fakeTab('<button data-rect="0,0,90,24">查看100234</button><button data-rect="0,30,90,24">价格19.9元</button><button data-rect="0,60,90,24">第2页</button><button data-rect="0,90,90,24">下架</button>');
    const raw = f.page.call('survey', { q: null, max: 50 });
    assert.deepEqual(raw.elements.map((e) => e.label), [undefined, undefined, '第2页', '下架']);
});
test('a survey scoped to a row lists that row\'s controls only', async () => {
    const f = fakeTab(BUSINESS_PAGE);
    const r = await f.run([{ do: 'survey', max: 300 }, { do: 'survey', scope: { row: { containing: '1001' } }, max: 300 }]);
    const all = detail(r, 0);
    const scoped = detail(r, 1);
    assert.ok(scoped.interactive < all.interactive, `${scoped.interactive} of ${all.interactive}`);
    assert.deepEqual(scoped.elements.map((e) => e.label).filter(Boolean), ['编辑', '下架', '删除']);
    assert.equal(scoped.elements.every((e) => e.inRow), true);
    assert.equal(scoped.elements.some((e) => e.label === '搜索'), false);
});
test('a survey never labels an element by its value or its content when the element is a data field: an input holds a buyer name, a button carries a value', async () => {
    const f = fakeTab('<input type="text" value="张三" data-rect="0,0,100,24"><input type="checkbox" checked aria-label="全选" data-rect="0,30,16,16"><button value="王五" data-rect="0,60,60,24">提交</button>');
    const raw = f.page.call('survey', { q: null, max: 50 });
    assert.equal(/张三|王五/.test(JSON.stringify(raw)), false);
    assert.deepEqual(raw.elements.map((e) => e.label), [undefined, '全选', '提交']);
});

// ---- the node side does not trust what the page function returned
function scriptedTab(answers) {
    const clock = makeClock();
    const tab = {
        on: () => () => {},
        async send(method, params = {}) {
            if (method !== 'Runtime.evaluate') return {};
            const op = /\("([a-z-]+)"/.exec(params.expression)?.[1];
            const a = answers[op];
            return { result: { value: typeof a === 'function' ? a(params) : a } };
        },
    };
    return { tab, clock, run: (steps, extra = {}) => runSteps({ tab, steps, now: clock.now, sleep: clock.sleep, ...extra }) };
}
const WHERE = { ok: true, href: 'https://fxg.jinritemai.com/ffa/x?token=SECRET-QUERY', readyState: 'complete', visibility: 'visible SECRET-VIS', focused: true };

test('a hostile page: whatever the page function returns, only known short fields get into a result', async () => {
    const long = 'LEAK-'.repeat(60);
    const s = scriptedTab({
        where: WHERE,
        prepare: { ok: true, x: 5, y: 5, n: 1, tag: 'button', role: 'a b', label: long, inRow: 'LEAK', inDialog: { leak: 'LEAK' }, extra: 'LEAK-EXTRA', message: 'LEAK-MESSAGE-FROM-THE-PAGE' },
        verify: { ok: true },
    });
    const r = await s.run([{ do: 'click', text: 'x' }]);
    assert.equal(r.ok, true);
    assert.equal(flat(r).includes('LEAK'), false, flat(r));
    assert.equal(flat(r).includes('SECRET'), false, flat(r));
    assert.equal(r.page.visibility, null, 'a visibility that is not a token is not repeated');
    assert.deepEqual(Object.keys(detail(r, 0)).sort(), ['dispatched', 'matched', 'tag', 'via']);
});
test('a hostile page failure: an unknown code, a long "by", extra fields — the words of the failure are the driver\'s', async () => {
    const long = 'LEAK-'.repeat(60);
    const s = scriptedTab({ where: WHERE, prepare: { ok: false, code: long, retry: false, by: `div.${long}`, label: long, n: 'LEAK', total: 'LEAK', extra: 'LEAK-EXTRA', why: 'LEAK WITH SPACES' } });
    const r = await s.run([{ do: 'click', text: 'x' }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r, 0).error, 'PAGE_ERROR');
    assert.equal(flat(r).includes('LEAK'), false, flat(r));
    const c = scriptedTab({ where: WHERE, prepare: { ok: false, code: 'COVERED', retry: false, by: `div.${'x'.repeat(40)}` } });
    const covered = await c.run([{ do: 'click', text: 'x' }]);
    assert.equal(detail(covered, 0).error, 'COVERED');
    assert.equal(detail(covered, 0).by, 'div', 'a class name that is not a short identifier is not shown: the tag is');
});
test('F17: what the failure message says about the page is checked again on this side — a covering element the page named with text, a "was" that is not a code, numbers that are not numbers', async () => {
    const SECRET = 'SecretShopName小明的旗舰店内部备注';
    const s = scriptedTab({ where: WHERE, prepare: { ok: false, code: 'COVERED', retry: false, by: `div.${SECRET}` } });
    const r = await s.run([{ do: 'click', text: '下架' }]);
    assert.equal(detail(r, 0).error, 'COVERED');
    assert.match(detail(r, 0).message, /is covered by div:/, 'an unreadable class is not named: the tag is');
    assert.equal(JSON.stringify(r).includes('SecretShopName'), false);
    assert.equal(JSON.stringify(r).includes('小明'), false);
    const ok = scriptedTab({ where: WHERE, prepare: { ok: false, code: 'COVERED', retry: false, by: 'div.ant-modal-mask' } });
    assert.match(detail(await ok.run([{ do: 'click', text: '下架' }]), 0).message, /is covered by div\.ant-modal-mask/, 'a readable one is');
    const moved = scriptedTab({ where: WHERE, prepare: { ok: true, x: 5, y: 5, n: 1, tag: 'button' }, verify: { ok: false, code: 'MOVED', retry: false, was: `LEAK ${SECRET}` } });
    const m = await moved.run([{ do: 'click', text: '下架' }]);
    assert.equal(detail(m, 0).error, 'MOVED');
    assert.equal(JSON.stringify(m).includes('LEAK'), false, 'a "was" that is not a code is not repeated');
    const numbers = scriptedTab({ where: WHERE, prepare: { ok: false, code: 'AMBIGUOUS', retry: false, n: 'LEAK-N', inDialog: 'LEAK-D', inRow: { x: 'LEAK-R' }, disabled: 'LEAK-X' } });
    const n = await numbers.run([{ do: 'click', text: '下架' }]);
    assert.equal(detail(n, 0).error, 'AMBIGUOUS');
    assert.equal(JSON.stringify(n).includes('LEAK'), false, 'a count that is not a number is not printed');
    const rows = scriptedTab({ where: WHERE, prepare: { ok: false, code: 'ROW_NOT_FOUND', retry: false, rows: 'LEAK-ROWS' } });
    assert.equal(JSON.stringify(await rows.run([{ do: 'click', text: '下架', row: { containing: '1001' } }])).includes('LEAK'), false);
});

test('a hostile survey: elements and rows are rebuilt field by field, junk is dropped, the list is capped', async () => {
    const huge = Array.from({ length: 1000 }, (_, i) => ({ tag: 'button', label: `LEAK-${i}-XXXXXXXXXXXXXXXXXXXX`, classes: ['ant-ok1', 'arco-ok2', 'LEAK CLASS', 'ant-ok3'], enabled: 'yes', visible: true, inRow: 1, inDialog: false, text: 'LEAK-TEXT', value: 'LEAK-VALUE' }));
    const s = scriptedTab({
        where: WHERE,
        survey: { ok: true, interactive: 1000, visible: 1000, listed: 1000, truncated: false, elements: huge, rows: [{ rowIndex: 0, checkboxes: 1, actions: ['下架', 'LEAK-ACTION-TEXT-LONG', '1299.00'], header: false, cells: ['LEAK-CELL'] }], rowsTotal: 1, dialogs: 0, iframes: 0, cellText: 'LEAK' },
    });
    const r = await s.run([{ do: 'survey' }]);
    assert.equal(r.ok, true);
    assert.equal(flat(r).includes('LEAK'), false, flat(r).slice(0, 400));
    assert.ok(detail(r, 0).elements.length <= 300);
    assert.deepEqual(detail(r, 0).elements[0].classes, ['ant-ok1', 'arco-ok2']);
    assert.equal(detail(r, 0).elements[0].enabled, false, 'a non-boolean is not believed');
    assert.deepEqual(detail(r, 0).rows, [{ rowIndex: 0, checkboxes: 1, actions: ['下架'], actionCount: 0, header: false }]);
});
test('cleanDetail keeps numbers, flags and fixed words, and drops every key it does not know', () => {
    const d = cleanDetail({ n: 3, inRow: true, inDialog: 2, error: 'AMBIGUOUS', message: 'ok', tag: 'a b', label: '这是一个很长很长的标签文字啊啊啊', dispatched: 'yes', ms: NaN, secret: 'x', by: 'div.a.b', expect: { min: 1, max: 2, evil: 'x' }, state: 'has space' });
    assert.deepEqual(d, { n: 3, inRow: true, inDialog: 2, error: 'AMBIGUOUS', message: 'ok', expect: { min: 1, max: 2 } });
    assert.deepEqual(cleanDetail(undefined), {});
    assert.equal(cleanDetail({ by: 'div.ant-modal' }).by, 'div.ant-modal');
    assert.equal(cleanDetail({ by: 'div.cls' }).by, 'div', 'a class that is no design system\'s is not named: the tag alone is');
    assert.equal(cleanDetail({ by: 'div.a.b' }).by, undefined, 'more than tag.class is nothing');
    assert.equal(cleanDetail({ by: 'div' }).by, 'div');
    assert.equal(cleanDetail({ message: 'm'.repeat(1000) }).message.length, 301, 'a message is cut at 300 characters');
});
test('closedShadowFacts: counts closed roots and those that hold the text; only text inside a closed root counts, an open or user-agent root does not, and only counts come out', () => {
    const t = (v) => ({ nodeType: 3, nodeName: '#text', nodeValue: v });
    const el = (name, ...children) => ({ nodeType: 1, nodeName: name, children });
    const shadow = (type, ...children) => ({ nodeType: 11, nodeName: '#document-fragment', shadowRootType: type, children });
    const host = (roots, ...children) => ({ ...el('DIV', ...children), shadowRoots: roots });
    const page = (...body) => ({ nodeType: 9, nodeName: '#document', children: [el('HTML', el('BODY', ...body))] });
    const doc = page(
        el('BUTTON', t('外面')),
        host([shadow('closed', el('BUTTON', el('SPAN', t('里')), el('SPAN', t('面'))), el('STYLE', t('样式')))]),
        host([shadow('open', el('BUTTON', t('开放')))]),
        host([shadow('user-agent', el('SPAN', t('内置')))]),
        host([shadow('closed', el('P', t('另一个')))], t('宿主文字')),
    );
    assert.deepEqual(closedShadowFacts(doc, '里面'), { closedRoots: 2, inClosed: 1 }, 'text split over elements, exact');
    assert.deepEqual(closedShadowFacts(doc, '里'), { closedRoots: 2, inClosed: 1 }, 'the span that holds exactly this');
    assert.deepEqual(closedShadowFacts(doc, '面里'), { closedRoots: 2, inClosed: 0 });
    assert.deepEqual(closedShadowFacts(doc, '另', true), { closedRoots: 2, inClosed: 1 }, 'contains');
    assert.deepEqual(closedShadowFacts(doc, '另'), { closedRoots: 2, inClosed: 0 }, 'exact by default');
    for (const outside of ['外面', '开放', '内置', '宿主文字', '样式']) assert.equal(closedShadowFacts(doc, outside).inClosed, 0, outside);
    assert.deepEqual(closedShadowFacts(page(el('BUTTON', t('x'))), 'x'), { closedRoots: 0, inClosed: 0 });
    // a frame's document is walked too (a closed root inside a same-process frame); a closed root inside an open one is found
    const framed = page({ ...el('IFRAME'), contentDocument: page(host([shadow('closed', el('B', t('框内')))])) }, host([shadow('open', host([shadow('closed', el('B', t('嵌套')))]))]));
    assert.deepEqual(closedShadowFacts(framed, '框内'), { closedRoots: 2, inClosed: 1 });
    assert.deepEqual(closedShadowFacts(framed, '嵌套'), { closedRoots: 2, inClosed: 1 });
});
test('a browser error is shown only when it is one of the known protocol messages', async () => {
    assert.equal(protocolReason('Runtime.evaluate: Cannot find context with specified id'), 'Cannot find context with specified id');
    assert.match(protocolReason('boom TITLE-ALPHA'), /does not recognise/);
    const f = fakeTab('<button>a</button>');
    f.fail.set('Input.dispatchMouseEvent', { error: new Error('Input.dispatchMouseEvent: TITLE-ALPHA and SHOPNAME-QIJIAN are wrong') });
    const r = await f.run([{ do: 'click', text: 'a', timeoutMs: 300 }]);
    assert.equal(r.ok, false);
    assertClean(r, 'cdp error');
});

// ---- a seeded random page: whatever the pieces, the invariants hold
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const pick = (rand, list) => list[Math.floor(rand() * list.length)];
function randomPage(rand, n) {
    const safeVerbs = ['搜索', '重置', '下架', '编辑', '删除', '确定', '取消', '导出', '更多'];
    const dataTexts = [`LEAKA${n}-测试商品标题很长很长很长`, `LEAKB${n}`, `¥${1000 + n}.50`, `库存 ${5000 + n}`, `ORDER-${770000 + n}`, `某某旗舰店LEAKC${n}`];
    const piece = () => {
        switch (Math.floor(rand() * 12)) {
        case 0: return `<button class="ant-btn">${pick(rand, safeVerbs)}</button>`;
        case 1: return `<a>${pick(rand, safeVerbs)}</a>`;
        case 2: return `<a title="LEAKD${n}-tooltip" href="/x?token=LEAKE${n}">${pick(rand, dataTexts)}LONGLONGLONG</a>`;
        case 3: return `<input value="LEAKF${n}-value" placeholder="${pick(rand, ['搜索', `LEAKG${n} 请输入很长的提示文字`])}">`;
        case 4: return `<span title="LEAKH${n}">${pick(rand, dataTexts)}</span>`;
        case 5: return `<div style="display:none">LEAKI${n}<button>LEAKI${n}</button></div>`;
        case 6: return `<textarea>LEAKJ${n}</textarea>`;
        case 7: return `<div role="button" aria-label="LEAKK${n}-aria-label-that-is-long">${pick(rand, dataTexts)}LONGLONG</div>`;
        case 8: return `<tr class="ant-table-row"><td>${pick(rand, dataTexts)}</td><td><a>${pick(rand, safeVerbs)}</a><a data-x="LEAKL${n}">${pick(rand, safeVerbs)}</a></td></tr>`;
        case 9: return `<label><input type="checkbox">LEAKM${n} 标题很长很长很长</label>`;
        case 10: return `<div contenteditable="true">LEAKN${n}</div>`;
        default: return `<p>${pick(rand, dataTexts)}</p>`;
        }
    };
    const count = 6 + Math.floor(rand() * 14);
    let html = '';
    for (let i = 0; i < count; i += 1) html += piece();
    return `<table class="ant-table"><tbody>${html.match(/<tr[\s\S]*?<\/tr>/g)?.join('') ?? ''}</tbody></table>${html.replace(/<tr[\s\S]*?<\/tr>/g, '')}`;
}
test('random pages (seeded): a survey and a set of steps never let the marked data out, and every label / token obeys its rule', async () => {
    const rand = rng(20260930);
    let listedLabels = 0;
    for (let n = 0; n < 60; n += 1) {
        const f = fakeTab(randomPage(rand, n));
        const r = await f.run([
            { do: 'survey', max: 300 },
            { do: 'click', text: '不存在的按钮', timeoutMs: 200 },
        ]);
        const text = flat(r);
        assert.equal(/LEAK[A-N]\d/.test(text), false, `page ${n}: ${text.match(/LEAK[A-N]\d+[^"]{0,20}/)?.[0]}`);
        assert.equal(/ORDER-\d|旗舰店|\d{4,}|\d\.\d/.test(flat(detail(r, 0).elements) + flat(detail(r, 0).rows)), false, `page ${n}: data in the survey`);
        assertSurveyShape(detail(r, 0));
        listedLabels += detail(r, 0).elements.filter((e) => e.label).length;
        // what was asked in words: ambiguity says counts
        const g = fakeTab(randomPage(rand, n + 1000));
        const amb = await g.run([{ do: 'click', text: pick(rand, ['下架', '编辑', '删除']), timeoutMs: 200 }]);
        assert.equal(/LEAK[A-N]\d/.test(flat(amb)), false);
    }
    assert.ok(listedLabels > 100, `the pages did list legitimate labels (${listedLabels})`);
});

// ---- the module is pure: it writes nothing, prints nothing, reaches nothing but the tab it is given
test('the driver\'s modules import only what they may (errors, cdp for sleep, sites for the logout list): no file, no network, no child process — and print nothing themselves', async () => {
    const fs = await import('node:fs');
    const allowed = { '../src/page-driver.mjs': ['./cdp.mjs', './errors.mjs', './page-driver-labels.mjs', './page-driver-page.mjs', './sites.mjs'], '../src/page-driver-page.mjs': [], '../src/page-driver-labels.mjs': [] };
    for (const [file, imports] of Object.entries(allowed)) {
        const source = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
        assert.deepEqual([...source.matchAll(/^import\b[^;]*?from\s+'([^']+)';/gm)].map((m) => m[1]).sort(), imports, file);
        assert.doesNotMatch(source, /\bconsole\.|process\.(stdout|stderr|env|exit)|\brequire\s*\(|\bimport\s*\(|\bwriteFile|\bappendFile|\bcreateWriteStream|\bchild_process\b|\bnode:(fs|net|http|https|child_process|dgram|tls)\b/, file);
    }
});

// ------------------------------------------------------------------------------------------------ review round: F05 (a twelve-character label is as often a shop or a product as a button)
const CANARY = {
    shop: '小明的旗舰店', product: '夏季新款连衣裙', brand: 'Nike', mixed: 'iPhone15 Pro', shortBtn: 'BtnCanZq03', aria: 'AriaCanZq05', placeholder: 'PhCanZq07', tab: 'TabCanZq26', menu: 'MenuCanZq27',
    klass: 'ClassCanaryZq15', buyer: '张三', shopDigits: '小明的店7788',
};
const CANARY_PAGE = `<div class="header"><div class="user-info" tabindex="0" style="cursor:pointer">${CANARY.shop}</div><span class="nav-tab ${CANARY.klass}" tabindex="0">${CANARY.tab}</span><div role="menuitem">${CANARY.menu}</div></div>
<button class="ant-btn ${CANARY.klass}">${CANARY.shortBtn}</button><button class="ant-btn"><svg width="8" height="8"></svg></button><button aria-label="${CANARY.aria}"><svg width="8" height="8"></svg></button>
<input placeholder="${CANARY.placeholder}"><input placeholder="搜索"><a href="/x">${CANARY.brand}</a>
<table class="ant-table"><tbody><tr class="ant-table-row"><td>8001</td><td><a class="act" tabindex="0">${CANARY.product}</a></td><td>${CANARY.buyer}</td><td><a class="act" tabindex="0">${CANARY.mixed}</a><a class="act" tabindex="0">${CANARY.shopDigits}</a><a class="act" tabindex="0">下架</a></td></tr></tbody></table>`;
const canaryLeaks = (value) => Object.entries(CANARY).filter(([, v]) => JSON.stringify(value).includes(v)).map(([k]) => k);

test('F05: a survey of a page with a shop switcher, product links, a brand and short titles says none of them — the page\'s own chrome words, and only how long the rest are', async () => {
    const f = fakeTab(CANARY_PAGE);
    const lines = [];
    const r = await f.run([{ do: 'survey', max: 300 }, { do: 'survey', scope: { row: { containing: '8001' } } }], { log: (l) => lines.push(l) });
    assert.equal(r.ok, true);
    assert.deepEqual(canaryLeaks(r), [], 'the result');
    assert.deepEqual(canaryLeaks(lines), [], 'the log');
    const all = detail(r, 0).elements;
    assert.ok(all.some((e) => e.label === '搜索') && all.some((e) => e.label === '下架'), 'the chrome words are there');
    const shop = all.find((e) => e.labelChars === Array.from(CANARY.shop).length);
    assert.ok(shop && shop.label === undefined, `the shop switcher is a label of ${Array.from(CANARY.shop).length} characters and nothing more`);
    const row = detail(r, 0).rows.find((x) => !x.header);
    assert.deepEqual(row.actions, ['下架'], 'the row\'s actions: the one generic word');
    assert.equal(row.actionCount, 4, 'and how many there were');
    assert.ok(detail(r, 1).elements.every((e) => e.label === undefined || genericLabel(e.label)), 'the survey scoped to the row says the same');
    assertSurveyShape(detail(r, 0));
});
test('F05: a click by selector on a product link, a hover, a scroll and a failing step say a tag and a length — the label of what they touched only when it is the script\'s own word or a chrome word', async () => {
    const f = fakeTab(`${CANARY_PAGE}`);
    const lines = [];
    const r = await f.run([
        { do: 'hover', selector: '.user-info' }, { do: 'scroll', selector: '.nav-tab' }, { do: 'click', selector: '.act', nth: 0 }, { do: 'click', selector: '.act', nth: 1 }, { do: 'click', selector: '.act', nth: 3 },
        { do: 'type', selector: 'input[placeholder="PhCanZq07"]', value: 'x' },
    ], { log: (l) => lines.push(l) });
    assert.equal(r.ok, true, JSON.stringify(r.steps.map((s) => s.detail)));
    assert.deepEqual(canaryLeaks(r), []);
    assert.deepEqual(canaryLeaks(lines), []);
    assert.equal(detail(r, 2, 0).label, undefined);
    assert.equal(detail(r, 2).labelChars, Array.from(CANARY.product).length);
    assert.equal(detail(r, 4).label, '下架', 'a chrome word is said');
    assert.equal(detail(r, 5).label, undefined, 'a typed-into field is not described by its placeholder');
});
const detailOf = (r, i) => r.steps[i].detail;
test('F05: what the script called the element itself is said back: its own text or label, exactly; a longer label that contains it is not (only when it is generic)', async () => {
    const f = fakeTab(`<button class="ant-btn">${CANARY.shortBtn}</button><button class="ant-btn">${CANARY.shortBtn}Plus</button><label for="n">${CANARY.tab}</label><input id="n">`);
    const r = await f.run([{ do: 'click', text: CANARY.shortBtn }, { do: 'click', text: 'Plus', contains: true }, { do: 'type', label: CANARY.tab, value: 'v' }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps.map((s) => s.detail)));
    assert.equal(detailOf(r, 0).label, CANARY.shortBtn, 'what the script said is what it is told');
    assert.equal(detailOf(r, 1).label, undefined, 'a longer label the script only partly said is page text');
    assert.equal(detailOf(r, 1).labelChars, Array.from(`${CANARY.shortBtn}Plus`).length);
    assert.equal(detailOf(r, 2).label, undefined, 'a typed-into field is not described by its label (the script knows it)');
});
test('F05: a survey with reveal: true says the page\'s own words (labels up to twelve characters, class names as they are) — marked revealed, and still never in a log line', async () => {
    const f = fakeTab(CANARY_PAGE);
    const lines = [];
    const r = await f.run([{ do: 'survey', max: 300, reveal: true }], { log: (l) => lines.push(l) });
    assert.equal(r.ok, true);
    assert.equal(detailOf(r, 0).revealed, true);
    const labels = detailOf(r, 0).elements.map((e) => e.label).filter(Boolean);
    for (const word of [CANARY.shop, CANARY.product, CANARY.brand, CANARY.shortBtn, CANARY.tab, CANARY.menu, CANARY.aria, CANARY.placeholder]) assert.ok(labels.includes(word) || !safeLabelOk(word), word);
    assert.ok(detailOf(r, 0).elements.some((e) => e.classes.includes(CANARY.klass)), 'class names as they are');
    assert.deepEqual(canaryLeaks(lines), [], 'the log lines carry no page text, revealed or not');
    assert.doesNotMatch(lines.join('\n'), /小明|夏季|Nike|iPhone/);
    // the 13-character and the numbered ones are never said, even revealed
    assert.equal(JSON.stringify(r).includes(CANARY.shopDigits), false, 'a label with a long number is not page text that is said');
    const plain = await fakeTab(CANARY_PAGE).run([{ do: 'survey', max: 300 }]);
    assert.equal(detailOf(plain, 0).revealed, undefined, 'without reveal it is not marked');
});
const safeLabelOk = (s) => Array.from(s).length <= 12 && /\p{L}/u.test(s) && !/\d{4,}|\d\.\d/.test(s);
test('F05: reveal is a survey option and nothing else; a script that has one says so (revealsPageText), so a caller can keep its result out of logs and commits', () => {
    const script = parseSteps([{ do: 'wait', ms: 1 }, { do: 'survey', reveal: true }]);
    assert.equal(revealsPageText(script), true);
    assert.equal(revealsPageText(script.steps), true, 'a bare array of steps too');
    assert.equal(revealsPageText(parseSteps([{ do: 'survey' }, { do: 'survey', reveal: false }])), false);
    assert.equal(revealsPageText(parseSteps([{ do: 'click', text: 'a' }])), false);
    assert.equal(revealsPageText(undefined), false);
    assert.equal(actsOnPage(script), false, 'revealing is watching');
    assert.throws(() => parseSteps([{ do: 'click', text: 'a', reveal: true }]), /unknown property "reveal"/);
    assert.throws(() => parseSteps([{ do: 'survey', reveal: 'yes' }]), /"reveal" must be true or false/);
});
test('genericLabel: a label made only of the page\'s chrome words — with numbers of one or two digits and any separators — and nothing else', () => {
    for (const ok of ['确定', '确 定', '批量下架', '批量 下架 (3)', '第2页', '共 12 条', '已下架', '待审核', '更多操作'.replace('操作', ''), 'Save', 'SAVE', 'Log out', 'Next page', '取消', '商品ID', '订单号'.replace('号', '编号'), '开始时间', '全选', '移入回收站', '导出 ›', '→ 返回']) {
        assert.equal(genericLabel(ok), ok, ok);
    }
    for (const no of ['小明的旗舰店', '夏季新款连衣裙', 'Nike', 'iPhone15 Pro', 'Save draft', '张三', '下架123', '批量下架1234', '确定这个商品吗', '', '   ', '--', '5']) {
        assert.equal(genericLabel(no), undefined, no);
    }
    assert.equal(genericLabel(undefined), undefined);
    assert.equal(genericLabel(5), undefined);
    assert.equal(genericLabel('确定'.repeat(30)), undefined, 'a long run of words is not a label');
});
test('the closed lists: class names are a design system\'s or a state word, roles are ARIA\'s, and the chrome words stay words (no phrase, no name)', () => {
    for (const ok of ['ant-btn', 'ant-modal-wrap', 'arco-checkbox', 'ovui-switch-checked', 'byted-btn', 'auxo-table-row', 'semi-button', 'el-input__inner'.replace('__', '-'), 'is-disabled', 'has-error', 'disabled', 'active', 'primary']) assert.equal(classToken(ok), ok, ok);
    for (const no of ['ShopName', 'Nike-store', 'btn', 'ant', 'ant-', 'Ant-btn', 'x ant-btn', 'ant-btn;', 'index-module__btn--3xYz9', '张三', '', undefined, 5]) assert.equal(classToken(no), undefined, String(no));
    for (const ok of ['button', 'dialog', 'menuitem', 'switch', 'tab', 'textbox', 'row']) assert.equal(ariaRole(ok), ok);
    for (const no of ['Button', 'shop', 'SecretShop', 'x button', '', undefined, 5]) assert.equal(ariaRole(no), undefined, String(no));
    assert.equal(new Set(LABEL_WORDS).size, LABEL_WORDS.length, 'no word twice');
    for (const w of LABEL_WORDS) assert.ok(w === w.trim() && Array.from(w).length <= (/^[\x00-\x7f]+$/.test(w) ? 9 : 6) && !/[\p{P}\p{S}\d]/u.test(w), `"${w}" is a word of the chrome, not a phrase or a name`);
    assert.ok(LABEL_WORDS.length < 300, 'a list somebody can read');
});
test('F05: the node side holds the same rule against a page that answers what it likes — only chrome words and the script\'s own words come out as labels, and only known roles and classes', async () => {
    const s = scriptedTab({
        where: WHERE,
        survey: { ok: true, interactive: 3, visible: 3, listed: 3, truncated: false, rows: [{ rowIndex: 0, checkboxes: 0, actions: ['下架', '小明的旗舰店', 'Nike'], actionCount: 3, header: false }], rowsTotal: 1, dialogs: 0, iframes: 0,
            elements: [
                { tag: 'button', role: 'button', label: '确定', labelChars: 2, classes: ['ant-btn', 'SecretShop'], enabled: true, visible: true, inRow: false, inDialog: false },
                { tag: 'div', role: 'ShopSwitcher', label: '小明的旗舰店', labelChars: 6, classes: ['user-info'], enabled: true, visible: true, inRow: false, inDialog: false },
                { tag: 'a', role: 'link', label: 'Nike', labelChars: 'LEAK', classes: [], enabled: true, visible: true, inRow: false, inDialog: false },
            ] },
        prepare: { ok: true, x: 5, y: 5, n: 1, tag: 'a', role: 'Weird', label: '夏季新款连衣裙', labelChars: 7 }, verify: { ok: true, armed: true }, disarm: { ok: true, armed: true, seen: 5, blocked: 0 },
    });
    const r = await s.run([{ do: 'survey' }, { do: 'click', selector: '.x' }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps.map((x) => x.detail)));
    assert.deepEqual(detail(r, 0).elements.map((e) => [e.role, e.label, e.labelChars, e.classes]), [['button', '确定', 2, ['ant-btn']], [undefined, undefined, 6, []], ['link', undefined, undefined, []]]);
    assert.deepEqual(detail(r, 0).rows[0].actions, ['下架']);
    assert.equal(flat(r).includes('小明'), false);
    assert.equal(flat(r).includes('Nike'), false);
    assert.equal(flat(r).includes('LEAK'), false);
    assert.equal(detail(r, 1).role, undefined);
    assert.equal(detail(r, 1).label, undefined);
    assert.equal(detail(r, 1).labelChars, 7);
});

test('F14 (the reviewer\'s numbering): the second wall of the class filter — class names that are not plain tokens, or not a design system\'s, are dropped on the node side, whatever the page sent', () => {
    const d = cleanDetail({ elements: [{ tag: 'div', classes: ['Secret shop name!!', 'ant-ok-class', '小明的店', 'arco-third', 'ant-fourth'], enabled: true, visible: true }] });
    assert.deepEqual(d.elements[0].classes, ['ant-ok-class', 'arco-third']);
    const revealed = cleanDetail({ elements: [{ tag: 'div', classes: ['Secret shop name!!', 'ShopName', '小明的店', 'third'], enabled: true, visible: true }] }, { reveal: true });
    assert.deepEqual(revealed.elements[0].classes, ['ShopName', 'third'], 'a survey that asked for the page\'s words gets plain class tokens as they are, nothing else');
});

test('the in-page survey is a wall of its own: it reports no label (not even how long) of an element nobody can see, and no class name that is not a plain token', async () => {
    const f = fakeTab('<div style="display:none"><button data-rect="0,0,80,24">确定</button></div><button class="张三的店 ok-1 Secret!! ant-btn" data-rect="0,40,80,24">可见</button><div style="opacity:0"><a data-rect="0,80,80,24" tabindex="0">透明</a></div>');
    const raw = f.page.call('survey', { q: null, max: 50 });
    const hidden = raw.elements.filter((e) => !e.visible);
    assert.ok(hidden.length >= 2, 'the invisible controls are listed');
    for (const e of hidden) assert.deepEqual([e.label, e.labelChars], [undefined, undefined], 'nothing is said of what nobody can see');
    const shown = raw.elements.find((e) => e.visible && e.tag === 'button');
    assert.equal(shown.label, '可见');
    assert.equal(shown.labelChars, 2);
    assert.deepEqual(shown.classes, ['ok-1', 'ant-btn'], 'only plain tokens leave the page, and up to eight of them');
});
