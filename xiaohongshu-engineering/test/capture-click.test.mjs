// `capture --click` (src/capture-click.mjs): the network-layer guard, the click specs, the page-side finder (against a tiny fake DOM), the runner, the grouping the command
// adds — and, through the CLI, that a click is refused before the browser is touched unless the tab is the one this run opens. Every host and path here is invented or a
// registered read of the repository; nothing is sent anywhere.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_CLICK_WAIT_MS, MAX_CLICKS, PAGE_STUB, guardDecision, installClickGuard, installPageStub, pageFindAndClick, pageStubCounts, parseClickSpec, runClicks, summarizeBlocked,
} from '../src/capture-click.mjs';
import * as captureCmd from '../src/commands/capture.mjs';
import { groupCaptured } from '../src/commands/capture.mjs';
import { SIGN_PROFILES, xsCommon } from '../src/sign.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const ARK = 'https://ark.xiaohongshu.com';
const settle = () => new Promise((resolve) => setImmediate(resolve));

// ── the specs ──

test('parseClickSpec: text= and css=, white space collapsed in text, anything else is a usage error', () => {
    assert.deepEqual(parseClickSpec('text=近30天'), { kind: 'text', value: '近30天' });
    assert.deepEqual(parseClickSpec('text=  近  30\n天 '), { kind: 'text', value: '近 30 天' });
    assert.deepEqual(parseClickSpec('css=.pager > .next:not(.disabled)'), { kind: 'css', value: '.pager > .next:not(.disabled)' });
    assert.deepEqual(parseClickSpec('text=a=b'), { kind: 'text', value: 'a=b' }, 'the first = is the separator, later ones are the text');
    for (const bad of ['', '近30天', 'xpath=//a', 'text=', 'text=   ', 'css=', undefined, null]) assert.throws(() => parseClickSpec(bad), usage, String(bad));
});

// ── the decision ──

test('guardDecision: a GET goes unless a covered site\'s path names a change; a POST goes only as a registered read with its registered body; everything else is blocked', () => {
    const d = (method, url, postData = null) => guardDecision({ method, url, postData });
    // GET
    assert.equal(d('GET', `${ARK}/api/edith/order/list?page=1`).allow, true);
    assert.deepEqual(d('GET', `${ARK}/api/edith/order/cancel_order?id=1`), { allow: false, reason: 'a GET whose path names a change' });
    assert.equal(d('GET', 'https://cdn.example/static/app.js').allow, true, 'a third party\'s static file is not ours to judge');
    assert.equal(d('GET', 'https://cdn.example/api/delete_everything').allow, true, 'the names are judged only on the covered sites');
    assert.equal(d('OPTIONS', `${ARK}/api/edith/ad/campaign/list`).allow, true, 'a preflight');
    assert.equal(d('HEAD', `${ARK}/x`).allow, true);
    // POST: registered, conditional, neither
    assert.equal(d('POST', `${ARK}/api/edith/ad/campaign/list`, '{"page_no":1}').allow, true);
    const cond = `${ARK}/api/edith/shopping_fans_group/switch_type`;
    assert.equal(d('POST', cond, '{"group_type":3,"source":5,"is_query":true}').allow, true);
    assert.deepEqual(d('POST', cond, '{"group_type":3,"source":5,"is_query":false}'), { allow: false, reason: 'POST that is not a registered read query' });
    assert.equal(d('POST', cond, null).allow, false, 'a body nobody could read is not the registered body');
    assert.equal(d('POST', `${cond}?is_query=false`, '{"group_type":3,"source":5,"is_query":true}').allow, false, 'a query string is one more place a flag can hide');
    assert.deepEqual(d('POST', `${ARK}/api/edith/coupon/templates/v2`, '{}'), { allow: false, reason: 'POST that is not a registered read query' }, 'the one that creates a coupon');
    assert.deepEqual(d('POST', 'https://tracker.example/collect', '{}'), { allow: false, reason: 'POST to a host that is not a covered site' });
    assert.equal(d('POST', 'https://tracker.example/api/edith/ad/campaign/list', '{}').allow, false, 'a registered path on another host is not a registered read');
    // the rest of the methods are never reads
    for (const m of ['PUT', 'PATCH', 'DELETE']) assert.equal(d(m, `${ARK}/api/edith/ad/campaign/list`).allow, false, m);
    // not the network, and what does not parse
    assert.equal(d('GET', 'data:text/plain;base64,AAAA').allow, true);
    assert.equal(d('GET', 'blob:https://ark.xiaohongshu.com/1234').allow, true);
    assert.equal(d('POST', 'blob:https://ark.xiaohongshu.com/1234', 'x').allow, true, 'not a network request, whatever the method');
    // plain http is the network too: a POST there is not a registered read
    assert.deepEqual(d('POST', 'http://tracker.example/collect', '{}'), { allow: false, reason: 'POST to a host that is not a covered site' });
    assert.equal(d('POST', 'http://ark.xiaohongshu.com/api/edith/ad/campaign/list', '{}').allow, false, 'a covered site\'s path on another origin (http) is not its registered read');
    // no method is not a GET
    assert.equal(guardDecision({ method: '', url: `${ARK}/api/edith/order/list` }).allow, false);
    assert.equal(guardDecision({ url: `${ARK}/api/edith/order/list` }).allow, true, 'a request that does not name a method is a GET, as the browser sends it');
    assert.deepEqual(d('POST', 'not a url', '{}'), { allow: false, reason: 'the URL does not parse' });
    assert.equal(guardDecision({}).allow, false, 'no request at all');
});

// ── the guard on a (fake) connection ──

function fakeConn(handlers = {}) {
    const sent = [];
    const listeners = new Map();
    return {
        sent,
        send: async (method, params = {}) => { sent.push({ method, params }); return handlers[method] ? handlers[method](params) : {}; },
        on: (method, fn) => { if (!listeners.has(method)) listeners.set(method, new Set()); listeners.get(method).add(fn); return () => listeners.get(method).delete(fn); },
        emit: (method, params) => { for (const fn of [...(listeners.get(method) ?? [])]) fn(params); },
        listeners: (method) => listeners.get(method)?.size ?? 0,
        replies: () => sent.filter((s) => s.method.startsWith('Fetch.') && s.method !== 'Fetch.enable' && s.method !== 'Fetch.disable').map((s) => [s.method, s.params.requestId, s.params.errorReason ?? null]),
    };
}
const paused = (requestId, method, url, extra = {}) => ({ requestId, networkId: `N${requestId}`, resourceType: 'XHR', request: { method, url, ...extra } });

test('installClickGuard: pauses every request, lets a read go on, fails the rest with BlockedByClient before it leaves — and says what it blocked', async () => {
    const conn = fakeConn();
    const blocked = [];
    const guard = await installClickGuard(conn, { onBlocked: (b) => blocked.push(b) });
    assert.deepEqual(conn.sent.map((s) => s.method), ['Page.enable', 'Fetch.enable']);
    assert.deepEqual(conn.sent[1].params, { patterns: [{ urlPattern: '*' }] }, 'every request, of every type');
    conn.emit('Fetch.requestPaused', paused('1', 'GET', `${ARK}/api/edith/order/list`));
    conn.emit('Fetch.requestPaused', paused('2', 'POST', `${ARK}/api/edith/ad/campaign/list`, { postData: '{"page_no":1}' }));
    conn.emit('Fetch.requestPaused', paused('3', 'POST', `${ARK}/api/edith/coupon/templates/v2?x=1`, { postData: '{"name":"n"}' }));
    conn.emit('Fetch.requestPaused', paused('4', 'DELETE', `${ARK}/api/edith/ad/campaign/9`));
    conn.emit('Fetch.requestPaused', paused('5', 'GET', `${ARK}/api/edith/order/export_orders`));
    await settle();
    assert.deepEqual(conn.replies().sort(), [
        ['Fetch.continueRequest', '1', null], ['Fetch.continueRequest', '2', null],
        ['Fetch.failRequest', '3', 'BlockedByClient'], ['Fetch.failRequest', '4', 'BlockedByClient'], ['Fetch.failRequest', '5', 'BlockedByClient'],
    ]);
    assert.deepEqual(blocked.map((b) => [b.networkId, b.method, b.type, b.reason]).sort(), [
        ['N3', 'POST', 'XHR', 'POST that is not a registered read query'], ['N4', 'DELETE', 'XHR', 'DELETE that is not a registered read query'],
        ['N5', 'GET', 'XHR', 'a GET whose path names a change'],
    ]);
    await guard.stop();
    assert.deepEqual(conn.sent.slice(-1).map((s) => s.method), ['Fetch.disable']);
    assert.deepEqual([conn.listeners('Fetch.requestPaused'), conn.listeners('Page.javascriptDialogOpening')], [0, 0], 'nothing is listening after stop');
});

test('installClickGuard: a body that arrives separately is fetched before the decision; one that cannot be read is a block; a throw anywhere is a block', async () => {
    const BODY = '{"group_type":3,"source":5,"is_query":true}';
    const cond = `${ARK}/api/edith/shopping_fans_group/switch_type`;
    const withBody = fakeConn({ 'Network.getRequestPostData': (p) => ({ postData: p.requestId === 'N1' ? BODY : '{"group_type":3,"source":5,"is_query":false}' }) });
    await installClickGuard(withBody);
    withBody.emit('Fetch.requestPaused', paused('1', 'POST', cond, { hasPostData: true }));
    withBody.emit('Fetch.requestPaused', paused('2', 'POST', cond, { hasPostData: true }));
    await settle();
    assert.deepEqual(withBody.replies().sort(), [['Fetch.continueRequest', '1', null], ['Fetch.failRequest', '2', 'BlockedByClient']]);
    const unreadable = fakeConn({ 'Network.getRequestPostData': () => { throw new Error('evicted'); } });
    await installClickGuard(unreadable);
    unreadable.emit('Fetch.requestPaused', paused('7', 'POST', cond, { hasPostData: true }));
    await settle();
    assert.deepEqual(unreadable.replies(), [['Fetch.failRequest', '7', 'BlockedByClient']]);
    const throwing = fakeConn();
    await installClickGuard(throwing, { decide: () => { throw new Error('boom'); } });
    throwing.emit('Fetch.requestPaused', paused('9', 'GET', `${ARK}/api/edith/order/list`));
    await settle();
    assert.deepEqual(throwing.replies(), [['Fetch.failRequest', '9', 'BlockedByClient']], 'fail closed');
    // an event without a request id cannot be answered and is ignored
    const odd = fakeConn();
    await installClickGuard(odd);
    odd.emit('Fetch.requestPaused', { request: { method: 'GET', url: `${ARK}/x` } });
    await settle();
    assert.deepEqual(odd.replies(), []);
});

test('installClickGuard: the body is asked for only when the event says there is one and did not carry it', async () => {
    const conn = fakeConn({ 'Network.getRequestPostData': () => ({ postData: '{}' }) });
    await installClickGuard(conn);
    conn.emit('Fetch.requestPaused', paused('1', 'GET', `${ARK}/api/edith/order/list`));                                             // no body at all
    conn.emit('Fetch.requestPaused', paused('2', 'POST', `${ARK}/api/edith/ad/campaign/list`, { postData: '{"a":1}', hasPostData: true })); // carried
    conn.emit('Fetch.requestPaused', paused('3', 'POST', `${ARK}/api/edith/ad/campaign/list`, { hasPostData: false }));                 // says none
    await settle();
    assert.deepEqual(conn.sent.filter((s) => s.method === 'Network.getRequestPostData'), []);
    conn.emit('Fetch.requestPaused', paused('4', 'POST', `${ARK}/api/edith/ad/campaign/list`, { hasPostData: true }));
    await settle();
    assert.deepEqual(conn.sent.filter((s) => s.method === 'Network.getRequestPostData').map((s) => s.params), [{ requestId: 'N4' }]);
});

test('installClickGuard: a JavaScript dialog is dismissed, never accepted', async () => {
    const conn = fakeConn();
    const dialogs = [];
    await installClickGuard(conn, { onDialog: (d) => dialogs.push(d) });
    conn.emit('Page.javascriptDialogOpening', { type: 'confirm', message: '确认删除？' });
    await settle();
    assert.deepEqual(conn.sent.filter((s) => s.method === 'Page.handleJavaScriptDialog'), [{ method: 'Page.handleJavaScriptDialog', params: { accept: false } }]);
    assert.deepEqual(dialogs, [{ type: 'confirm' }], 'its message is not kept');
});

test('the page stub: installed before the page loads; swallows WebSocket sends and window.open and counts them; the counts are read back, null when the page cannot say', async () => {
    const conn = fakeConn();
    await installPageStub(conn);
    assert.deepEqual(conn.sent, [{ method: 'Page.enable', params: {} }, { method: 'Page.addScriptToEvaluateOnNewDocument', params: { source: PAGE_STUB } }], 'enabled first: without it a new tab accepts the script and never runs it');
    // the stub itself, run against a stand-in window and WebSocket
    let opened = 0;
    const win = { open: () => { opened += 1; return {}; } };
    function FakeWebSocket() {}
    let reallySent = 0;
    FakeWebSocket.prototype.send = () => { reallySent += 1; };
    new Function('window', 'WebSocket', PAGE_STUB)(win, FakeWebSocket);
    const ws = new FakeWebSocket();
    ws.send('hello'); ws.send('again');
    assert.equal(win.open('https://example.test/popup'), null, 'no window comes back');
    win.open('https://example.test/two');
    assert.deepEqual([reallySent, opened, win.__xhsWsSendsBlocked, win.__xhsPopupsBlocked], [0, 0, 2, 2]);
    // a page without WebSocket or window.open is still stubbed as far as it can be
    assert.doesNotThrow(() => new Function('window', 'WebSocket', PAGE_STUB)({}, undefined));
    assert.deepEqual(await pageStubCounts(conn, async () => ({ ws: 2, popups: 1 })), { webSocketSends: 2, popups: 1 });
    assert.deepEqual(await pageStubCounts(conn, async () => ({ ws: null, popups: 'x' })), { webSocketSends: null, popups: null });
    assert.deepEqual(await pageStubCounts(conn, async () => null), { webSocketSends: null, popups: null });
    assert.deepEqual(await pageStubCounts(conn, async () => { throw new Error('page closed'); }), { webSocketSends: null, popups: null });
});

// ── the finder, in a fake DOM ──

function el(tag, text, { children = [], visible = true, clicks = null, width = visible ? 10 : 0, height = visible ? 10 : 0, hidden = false, none = false } = {}) {
    const node = {
        tagName: tag.toUpperCase(), children, hidden, none, clicked: 0, scrolled: 0,
        get textContent() { return text + children.map((c) => c.textContent).join(''); },
        getBoundingClientRect: () => ({ width, height }),
        scrollIntoView() { node.scrolled += 1; },
        click() { node.clicked += 1; if (clicks) clicks.push(node); },
    };
    return node;
}
function finderFor(roots, selectors = {}) {
    const all = [];
    (function walk(list) { for (const n of list) { all.push(n); walk(n.children); } })(roots);
    const document = { querySelectorAll: (s) => (s === 'body *' ? all : (selectors[s] ?? [])) };
    const getComputedStyle = (n) => ({ visibility: n.hidden ? 'hidden' : 'visible', display: n.none ? 'none' : 'block' });
    return new Function('document', 'getComputedStyle', `return (${pageFindAndClick.toString()});`)(document, getComputedStyle);
}

test('pageFindAndClick: the deepest visible element with exactly the text is clicked and scrolled to; hidden ones and near matches are not; the count and tag come back, the text does not', () => {
    const span = el('span', '近30天');
    const button = el('button', '', { children: [span] });
    const ghost = el('span', '近30天', { visible: false });
    const longer = el('span', '近30天内');
    const label = el('label', '  近  7天 ');
    const find = finderFor([el('div', '', { children: [ghost, longer, button, label] })]);
    assert.deepEqual(find('text', '近30天'), { matched: true, count: 1, tag: 'span' });
    assert.deepEqual([span.clicked, span.scrolled, button.clicked, ghost.clicked, longer.clicked], [1, 1, 0, 0, 0], 'the span, once; not the button around it');
    assert.deepEqual(find('text', '近 7天'), { matched: true, count: 1, tag: 'label' }, 'white space is collapsed in the page\'s text as in the spec');
    assert.deepEqual(find('text', '近90天'), { matched: false, count: 0, tag: null });
    assert.equal(label.clicked, 1);
});

test('pageFindAndClick: visible means a size in both directions, not visibility:hidden, not display:none — a one-pixel element is still visible', () => {
    const noWidth = el('span', '确定', { width: 0, height: 10 });
    const noHeight = el('span', '确定', { width: 10, height: 0 });
    const hidden = el('span', '确定', { hidden: true });
    const none = el('span', '确定', { none: true });
    const find = finderFor([el('div', '', { children: [noWidth, noHeight, hidden, none] })]);
    assert.deepEqual(find('text', '确定'), { matched: false, count: 0, tag: null });
    assert.deepEqual([noWidth.clicked, noHeight.clicked, hidden.clicked, none.clicked], [0, 0, 0, 0]);
    const tiny = el('span', '确定', { width: 1, height: 1 });
    assert.deepEqual(finderFor([el('div', '', { children: [noWidth, noHeight, hidden, none, tiny] })])('text', '确定'), { matched: true, count: 1, tag: 'span' });
    assert.equal(tiny.clicked, 1);
});

test('pageFindAndClick: several matches click the first and say how many there were; css= takes the first visible match of the selector', () => {
    const a = el('a', '下一页');
    const b = el('a', '下一页');
    const hiddenFirst = el('i', 'x', { visible: false });
    const next = el('li', 'n');
    const find = finderFor([el('nav', '', { children: [a, b] })], { '.pager .next': [hiddenFirst, next], '.nothing': [] });
    assert.deepEqual(find('text', '下一页'), { matched: true, count: 2, tag: 'a' });
    assert.deepEqual([a.clicked, b.clicked], [1, 0]);
    assert.deepEqual(find('css', '.pager .next'), { matched: true, count: 1, tag: 'li' });
    assert.deepEqual([hiddenFirst.clicked, next.clicked], [0, 1]);
    assert.deepEqual(find('css', '.nothing'), { matched: false, count: 0, tag: null });
});

// ── the runner ──

test('runClicks: in order, each announced before it is made and followed by the wait; what the page says is reported without the element\'s text', async () => {
    const log = [];
    const answers = [{ matched: true, count: 2, tag: 'span', text: 'SECRET-TEXT' }, { matched: false, count: 0, tag: null }, { matched: true, count: 1, tag: 'button' }];
    const specs = [{ kind: 'text', value: '近30天' }, { kind: 'css', value: '.x' }, { kind: 'text', value: '确定' }];
    const out = await runClicks({}, specs, {
        waitMs: 1234, onClick: (i) => log.push(`click ${i}`),
        evalFn: async (_c, expr) => { log.push(`eval ${/近30天|\.x|确定/.exec(expr)[0]}`); return answers.shift(); },
        sleepFn: async (ms) => { log.push(`wait ${ms}`); },
    });
    assert.deepEqual(log, ['click 0', 'eval 近30天', 'wait 1234', 'click 1', 'eval .x', 'wait 1234', 'click 2', 'eval 确定', 'wait 1234']);
    assert.deepEqual(out, [
        { index: 0, kind: 'text', value: '近30天', matched: true, count: 2, tag: 'span' },
        { index: 1, kind: 'css', value: '.x', matched: false, count: 0, tag: null },
        { index: 2, kind: 'text', value: '确定', matched: true, count: 1, tag: 'button' },
    ]);
    assert.equal(JSON.stringify(out).includes('SECRET-TEXT'), false);
    // an answer that is not what the finder returns is a click that did not happen
    const odd = await runClicks({}, [specs[0]], { waitMs: 1, evalFn: async () => null, sleepFn: async () => {} });
    assert.deepEqual(odd, [{ index: 0, kind: 'text', value: '近30天', matched: false, count: 0, tag: null }]);
    assert.equal(DEFAULT_CLICK_WAIT_MS, 2500);
});

test('the expression the runner sends is the finder with its two arguments as JSON, so a text with quotes and line breaks cannot change the code', async () => {
    let expression = '';
    await runClicks({}, [{ kind: 'text', value: '"); alert(1); ("' }], { waitMs: 1, evalFn: async (_c, expr) => { expression = expr; return { matched: false }; }, sleepFn: async () => {} });
    assert.ok(expression.endsWith('("text", "\\"); alert(1); (\\"")'), expression.slice(-60));
    // evaluated in a page whose one element has exactly that text, the expression clicks it — the text was data, not code
    const target = el('span', '"); alert(1); ("');
    const all = [target];
    const document = { querySelectorAll: (s) => (s === 'body *' ? all : []) };
    const result = new Function('document', 'getComputedStyle', `return ${expression};`)(document, () => ({ visibility: 'visible', display: 'block' }));
    assert.deepEqual([result, target.clicked], [{ matched: true, count: 1, tag: 'span' }, 1]);
});

// ── what the command adds ──

test('summarizeBlocked: grouped by method, host, path and reason with a count; never a query string or a body', () => {
    const out = summarizeBlocked([
        { method: 'POST', url: `${ARK}/api/edith/coupon/templates/v2?token=SECRET`, type: 'XHR', reason: 'POST that is not a registered read query' },
        { method: 'POST', url: `${ARK}/api/edith/coupon/templates/v2?token=OTHER`, type: 'XHR', reason: 'POST that is not a registered read query' },
        { method: 'GET', url: 'https://tracker.example/p?id=1', type: 'Ping', reason: 'x' },
        { method: 'GET', url: 'not a url', type: null, reason: 'y' },
    ]);
    assert.deepEqual(out, [
        { method: 'POST', host: 'ark.xiaohongshu.com', path: '/api/edith/coupon/templates/v2', type: 'XHR', reason: 'POST that is not a registered read query', count: 2 },
        { method: 'GET', host: 'tracker.example', path: '/p', type: 'Ping', reason: 'x', count: 1 },
        { method: 'GET', host: '?', path: '?', type: null, reason: 'y', count: 1 },
    ]);
    assert.equal(JSON.stringify(out).includes('SECRET'), false);
});

test('groupCaptured: the clicks an endpoint followed and how many of its requests were blocked appear only when there are any', () => {
    const plain = groupCaptured([{ method: 'GET', url: `${ARK}/api/edith/a`, type: 'XHR', headers: {} }]);
    assert.equal('afterClick' in plain[0] || 'blocked' in plain[0], false);
    const g = groupCaptured([
        { method: 'POST', url: `${ARK}/api/edith/a`, type: 'XHR', headers: {}, afterClick: 1 },
        { method: 'POST', url: `${ARK}/api/edith/a`, type: 'XHR', headers: {}, afterClick: -1 },
        { method: 'POST', url: `${ARK}/api/edith/a`, type: 'XHR', headers: {}, afterClick: 1, blocked: 'POST that is not a registered read query' },
        { method: 'GET', url: `${ARK}/api/edith/b`, type: 'XHR', headers: {}, afterClick: 0 },
    ]);
    assert.deepEqual(g.map((x) => [x.path, x.count, x.afterClick, x.blocked ?? 0]), [['/api/edith/a', 3, [-1, 1], 1], ['/api/edith/b', 1, [0], 0]]);
});

// ── through the CLI: refused before the browser is touched ──

test('through the CLI: --click needs --url and is not for --reload; bad specs, too many clicks and a bad wait exit 2 without touching the browser; the help lists it', async () => {
    const chrome = await fakeChrome();
    try {
        const env = { XHS_CDP_ENDPOINT: chrome.endpoint };
        const argvs = [
            ['capture', '--click', 'text=近30天'],
            ['capture', '--click', 'text=近30天', '--reload'],
            ['capture', '--url', '/app-system/home', '--click', 'text=近30天', '--reload'],
            ['capture', '--url', '/app-system/home', '--click', '近30天'],
            ['capture', '--url', '/app-system/home', '--click', 'text='],
            ['capture', '--url', '/app-system/home', ...Array.from({ length: 13 }, () => ['--click', 'text=x']).flat()],
            ['capture', '--url', '/app-system/home', '--click', 'text=x', '--click-wait', '0'],
            ['capture', '--url', '/app-system/home', '--click', 'text=x', '--click-wait', 'soon'],
        ];
        for (const argv of argvs) assert.equal((await cli(argv, env)).code, 2, argv.slice(0, 7).join(' '));
        assert.equal(chrome.count(), 0, 'the browser was never touched');
        assert.equal(MAX_CLICKS, 12);
        // twelve is allowed: the run goes on to the browser (which here is not one, so it ends there, not as a usage error)
        const twelve = await cli(['capture', '--url', '/app-system/home', ...Array.from({ length: 12 }, () => ['--click', 'text=x']).flat()], env);
        assert.notEqual(twelve.code, 2);
        assert.ok(chrome.count() > 0);
        const help = await cli(['capture', '--help'], {});
        assert.match(help.stdout, /--click <spec>\s+with --url: click an element/);
        assert.match(help.stdout, /BlockedByClient/);
    } finally { await chrome.close(); }
});

// ── the command, end to end, against a stand-in for the browser ──

/**
 * A browser that "loads" a page sending `onLoad`, and answers each click-finder evaluation with `found[i]` after sending what `afterClick[i]` lists. A request is a
 * Network event followed (when the guard is on) by the Fetch pause the browser would raise for it; what the guard answers is in `conn.sent`.
 */
function fakeBrowser({ onLoad = [], afterClick = [], found = [], wsSends = 0, popups = 0, landing = {} } = {}) {
    let clickNo = 0;
    let n = 0;
    const closed = { tab: 0, close: 0 };
    const bodies = new Map();
    const lateBodies = new Map();
    const conn = fakeConn({
        'Network.getResponseBody': ({ requestId }) => ({ body: bodies.get(requestId) ?? '', base64Encoded: false }),
        'Network.getRequestPostData': ({ requestId }) => ({ postData: lateBodies.get(requestId) ?? null }),
        'Runtime.evaluate': ({ expression }) => {
            if (expression.includes('__xhsWsSendsBlocked')) return { result: { value: { ws: wsSends, popups: popups } } };
            const i = clickNo;
            clickNo += 1;
            for (const r of afterClick[i] ?? []) send(r);
            return { result: { value: found[i] ?? { matched: true, count: 1, tag: 'span' } } };
        },
    });
    function send([method, url, body, o = {}]) {
        n += 1;
        const id = `R${n}`;
        const request = { method, url, headers: o.headers ?? {}, ...(body && !o.late ? { postData: body, hasPostData: true } : {}), ...(body && o.late ? { hasPostData: true } : {}) };
        if (body && o.late) lateBodies.set(id, body);
        conn.emit('Network.requestWillBeSent', { requestId: id, type: o.type ?? 'XHR', request });
        conn.emit('Fetch.requestPaused', { requestId: `F${id}`, networkId: id, resourceType: o.type ?? 'XHR', request });
        if (o.status !== undefined) conn.emit('Network.responseReceived', { requestId: id, response: { status: o.status, mimeType: o.mime ?? 'application/json' } });
        if (o.finished) { bodies.set(id, o.response ?? ''); conn.emit('Network.loadingFinished', { requestId: id }); }
    }
    const transport = {
        conn,
        async connect() {},
        async openFresh(_url, { beforeNavigate }) {
            await beforeNavigate(conn);
            for (const r of onLoad) send(r);
            return { onLoginPage: false, onCaptchaPage: false, page: '/app-system/home', sdk: true, ...landing };
        },
        async closeCreatedTab() { closed.tab += 1; },
        close() { closed.close += 1; },
    };
    return { transport, conn, closed };
}
const runCapture = async (opts, browser) => {
    const notes = [];
    const waits = [];
    const out = await captureCmd.run({ url: '/app-system/home', 'click-wait': '1', ...opts }, { env: {}, note: (m) => notes.push(m), captureTransport: () => browser.transport, sleep: async (ms) => { waits.push(ms); } });
    await settle();
    return { out, notes, waits };
};

test('capture --click, end to end: the guard is on before the first click; what the clicks make the page send is attributed to the click and blocked or let through; the tab is closed', async () => {
    const browser = fakeBrowser({
        onLoad: [['GET', `${ARK}/api/edith/home/overview`]],
        afterClick: [
            [['POST', `${ARK}/api/edith/ad/campaign/list`, '{"page_no":1}'], ['POST', `${ARK}/api/edith/coupon/templates/v2`, '{"name":"n"}']],
            [['GET', `${ARK}/api/edith/order/cancel_order`], ['GET', `${ARK}/api/edith/order/list`]],
        ],
        wsSends: 3, popups: 1,
    });
    const { out, notes } = await runCapture({ click: ['text=近30天', 'css=.pager .next'] }, browser);
    const r = out.result;
    assert.equal(out.exitCode, 0);
    // the order of events on the connection: the stub and Network before the page, the guard before the first click, the guard off at the end
    const seq = browser.conn.sent.map((s) => s.method).filter((m) => ['Network.enable', 'Page.addScriptToEvaluateOnNewDocument', 'Page.enable', 'Fetch.enable', 'Fetch.disable'].includes(m));
    assert.deepEqual(seq, ['Network.enable', 'Page.enable', 'Page.addScriptToEvaluateOnNewDocument', 'Page.enable', 'Fetch.enable', 'Fetch.disable']);
    assert.ok(seq.indexOf('Page.enable') < seq.indexOf('Page.addScriptToEvaluateOnNewDocument'), 'the stub is registered on an enabled Page domain');
    const firstEval = browser.conn.sent.findIndex((s) => s.method === 'Runtime.evaluate');
    assert.ok(browser.conn.sent.findIndex((s) => s.method === 'Fetch.enable') < firstEval, 'the guard is on before any click');
    // what the guard did from the first click on (R1 was the page's own load, before the guard): the two reads went on, the create and the change-named GET failed
    assert.deepEqual(browser.conn.replies().sort(), [
        ['Fetch.continueRequest', 'FR2', null], ['Fetch.continueRequest', 'FR5', null],
        ['Fetch.failRequest', 'FR3', 'BlockedByClient'], ['Fetch.failRequest', 'FR4', 'BlockedByClient'],
    ]);
    assert.deepEqual(r.blocked.map((b) => [b.method, b.path, b.reason]), [
        ['POST', '/api/edith/coupon/templates/v2', 'POST that is not a registered read query'], ['GET', '/api/edith/order/cancel_order', 'a GET whose path names a change'],
    ]);
    assert.deepEqual([r.dialogsDismissed, r.webSocketSendsBlocked, r.popupsBlocked, r.clickWaitMs], [0, 3, 1, 1]);
    assert.deepEqual(r.clicks, [
        { index: 0, kind: 'text', value: '近30天', matched: true, count: 1, tag: 'span' },
        { index: 1, kind: 'css', value: '.pager .next', matched: true, count: 1, tag: 'span' },
    ]);
    // every endpoint knows which click it followed (-1: before the first); the blocked ones are counted
    const at = Object.fromEntries(r.endpoints.map((e) => [e.path, [e.afterClick, e.blocked ?? 0]]));
    assert.deepEqual(at, {
        '/api/edith/home/overview': [[-1], 0], '/api/edith/ad/campaign/list': [[0], 0], '/api/edith/coupon/templates/v2': [[0], 1],
        '/api/edith/order/cancel_order': [[1], 1], '/api/edith/order/list': [[1], 0],
    });
    assert.equal(browser.closed.tab, 1, 'the tab this run opened is closed');
    assert.ok(notes.some((n) => /every request that is not a registered read is blocked in the browser/.test(n)));
    // names only: a body's field names, never its values
    assert.deepEqual(r.endpoints.find((e) => e.path === '/api/edith/ad/campaign/list').bodyKeys, ['page_no']);
    assert.equal(/"name":\s*"n"|"page_no":\s*1|\{"page_no"/.test(JSON.stringify(r)), false);
});

test('capture --click, end to end: a click that matches nothing is said and exits 1; a login page is not clicked; without --click nothing of this is added', async () => {
    const miss = fakeBrowser({ found: [{ matched: true, count: 1, tag: 'a' }, { matched: false, count: 0, tag: null }] });
    const a = await runCapture({ click: ['text=a', 'text=nope'] }, miss);
    assert.equal(a.out.exitCode, 1);
    assert.ok(a.notes.some((n) => n === '[CLICK_NOT_FOUND] --click text=nope matched no visible element'), a.notes.join('\n'));
    assert.deepEqual(a.out.result.clicks.map((c) => c.matched), [true, false]);
    // landing on the login wall: the guard is never installed and no click is made
    // a request that carries only an X-S-Common the tool can reproduce is a signed request seen: not "nothing signed", and not drift
    const common = xsCommon({ profile: SIGN_PROFILES.datacenterark, platform: 'Mac OS', a1: 'a'.repeat(52), b1: 'b'.repeat(40), b1b1: null, signCount: 1, dsllt: null, dsl: undefined });
    const onlyCommon = await runCapture({ seconds: '1' }, fakeBrowser({ onLoad: [['GET', `${ARK}/api/edith/a/one`, null, { headers: { 'x-s-common': common } }]] }));
    assert.deepEqual([onlyCommon.out.result.signature.xsCommon.checked, onlyCommon.out.result.signature.xsCommon.reproduced, onlyCommon.out.result.signature.drift], [1, 1, false]);
    assert.equal(onlyCommon.notes.includes('no signed request was captured, so the signing was not checked'), false);
    const login = fakeBrowser({ landing: { onLoginPage: true } });
    const b = await runCapture({ click: ['text=a'] }, login);
    assert.deepEqual(b.out.result.clicks, []);
    assert.equal(login.conn.sent.some((s) => s.method === 'Fetch.enable' || s.method === 'Runtime.evaluate'), false);
    assert.ok(b.notes.includes('the page landed on a login or captcha page: no click was made'));
    assert.equal(b.out.exitCode, 77);
    // no clicks: the old behaviour, none of the new fields, no stub, no guard
    const plain = fakeBrowser({ onLoad: [['GET', `${ARK}/api/edith/home/overview`]] });
    const c = await runCapture({ seconds: '1' }, plain);
    for (const k of ['clicks', 'blocked', 'dialogsDismissed', 'webSocketSendsBlocked', 'popupsBlocked', 'clickWaitMs']) assert.equal(k in c.out.result, false, k);
    assert.equal(plain.conn.sent.some((s) => s.method === 'Fetch.enable' || s.method === 'Page.addScriptToEvaluateOnNewDocument'), false);
    assert.equal('afterClick' in c.out.result.endpoints[0], false);
});

test('capture, end to end: the tab this run opened is closed unless --keep-tab; the operator\'s own tab is only let go of, never closed', async () => {
    const opened = fakeBrowser();
    await runCapture({ seconds: '1' }, opened);
    assert.deepEqual([opened.closed.tab, opened.closed.close], [1, 0]);
    const kept = fakeBrowser();
    await runCapture({ seconds: '1', 'keep-tab': true }, kept);
    assert.deepEqual([kept.closed.tab, kept.closed.close], [0, 1], 'kept open: the connection is let go, the tab stays');
    const operators = fakeBrowser();
    await captureCmd.run({ seconds: '1' }, { env: {}, note: () => {}, sleep: async () => {}, captureTransport: () => operators.transport });
    assert.deepEqual([operators.closed.tab, operators.closed.close], [0, 1]);
    // one click is enough to install the stub and the guard
    const one = fakeBrowser();
    await runCapture({ click: ['text=a'] }, one);
    assert.ok(one.conn.sent.some((s) => s.method === 'Page.addScriptToEvaluateOnNewDocument'));
    assert.ok(one.conn.sent.some((s) => s.method === 'Fetch.enable'));
});

test('capture --click, end to end: --seconds adds recording time after the last click; without it the run ends after the last wait', async () => {
    const quick = await runCapture({ click: ['text=a', 'text=b'], 'click-wait': '7' }, fakeBrowser());
    assert.deepEqual(quick.waits, [7, 7], 'a wait after each click and nothing after the last: no default 30 seconds of recording');
    assert.equal(quick.out.result.seconds, 30, 'the field keeps its old meaning (the recording window of a plain capture)');
    const more = await runCapture({ click: ['text=a'], 'click-wait': '7', seconds: '3' }, fakeBrowser());
    assert.deepEqual(more.waits, [7, 3000], 'the extra seconds are recorded after the last click');
    const plain = await runCapture({}, fakeBrowser());
    assert.deepEqual(plain.waits, [30_000], 'a plain capture records for --seconds (default 30)');
});

test('capture, end to end: what is recorded — only XHR / Fetch unless --all-types, only what --filter names, status and answers only with --with-values (to a file), a body that arrives late, an answer cut at 200000 characters', async () => {
    const onLoad = [
        ['GET', `${ARK}/api/edith/a/one`, null, { status: 200, mime: 'application/json', finished: true, response: '{"ok":1}' }],
        ['POST', `${ARK}/api/edith/a/two`, '{"k":"v"}', { late: true, status: 201 }],
        ['GET', `${ARK}/static/app.js`, null, { type: 'Script', status: 200 }],
        ['GET', `${ARK}/api/edith/b/other`, null, { status: 200 }],
    ];
    // names only by default: three XHRs (the script is not one), no raw part, not sensitive
    const plain = await runCapture({ url: '/app-system/home', seconds: '1', 'click-wait': undefined }, fakeBrowser({ onLoad }));
    assert.equal(plain.out.result.requests, 3);
    assert.equal(plain.out.sensitive, false);
    assert.equal('raw' in plain.out.result, false);
    assert.deepEqual(plain.out.result.endpoints.map((e) => e.path).sort(), ['/api/edith/a/one', '/api/edith/a/two', '/api/edith/b/other']);
    assert.deepEqual(plain.out.result.endpoints.find((e) => e.path === '/api/edith/a/two').bodyKeys, ['k'], 'a body that came separately is fetched and counted by its field names');
    assert.deepEqual(plain.out.result.endpoints.find((e) => e.path === '/api/edith/a/one').statuses, [200]);
    // --all-types keeps the script too; --filter keeps only what contains the text
    const all = await runCapture({ seconds: '1', 'all-types': true }, fakeBrowser({ onLoad }));
    assert.equal(all.out.result.requests, 4);
    const filtered = await runCapture({ seconds: '1', filter: '/a/' }, fakeBrowser({ onLoad }));
    assert.deepEqual(filtered.out.result.endpoints.map((e) => e.path).sort(), ['/api/edith/a/one', '/api/edith/a/two']);
    assert.equal(filtered.out.result.filter, '/a/');
    // values go only with --with-values, only to a file (the command asks for --out)
    const withValues = await runCapture({ seconds: '1', 'with-values': true, out: '/tmp/never-written.json' }, fakeBrowser({ onLoad }));
    assert.equal(withValues.out.sensitive, true);
    assert.deepEqual(withValues.out.result.raw.map((r) => [r.method, new URL(r.url).pathname, r.status, r.requestBody, r.responseBody]), [
        ['GET', '/api/edith/a/one', 200, null, '{"ok":1}'], ['POST', '/api/edith/a/two', 201, '{"k":"v"}', null], ['GET', '/api/edith/b/other', 200, null, null],
    ], 'an answer is read only for a request that finished');
    assert.ok(withValues.notes.some((m) => /holds full URLs, headers/.test(m)));
    // an answer is cut at 200000 characters, and exactly 200000 is not cut
    const long = 'x'.repeat(200_000);
    const cut = await runCapture({ seconds: '1', 'with-values': true, out: '/tmp/never-written.json' }, fakeBrowser({ onLoad: [
        ['GET', `${ARK}/api/edith/a/long`, null, { status: 200, finished: true, response: `${long}y` }],
        ['GET', `${ARK}/api/edith/a/exact`, null, { status: 200, finished: true, response: long }],
    ] }));
    assert.match(cut.out.result.raw[0].responseBody, /…\[truncated 1 chars\]$/);
    assert.equal(cut.out.result.raw[0].responseBody.length, 200_000 + '…[truncated 1 chars]'.length);
    assert.equal(cut.out.result.raw[1].responseBody.length, 200_000);
    // --with-values needs a file
    await assert.rejects(() => captureCmd.run({ url: '/app-system/home', 'with-values': true }, { env: {}, note: () => {}, captureTransport: () => fakeBrowser().transport }), usage);
});

test('capture, end to end: the signing check — drift is said and exits 1, nothing signed is said, a login wall exits 77, a captcha page exits 1; the operator\'s tab is reloaded only with --reload', async () => {
    const drifted = await runCapture({ seconds: '1' }, fakeBrowser({ onLoad: [['GET', `${ARK}/api/edith/a/one?x=1`, null, { headers: { 'x-s': 'not-a-signature', 'x-t': '1700000000000' } }]] }));
    assert.equal(drifted.out.result.signature.drift, true);
    assert.equal(drifted.out.exitCode, 1);
    assert.ok(drifted.notes.some((m) => /^\[SIGNATURE_DRIFT\] this tool reproduced 0 of 1 captured md5-format X-s headers/.test(m)), drifted.notes.join('\n'));
    const unsigned = await runCapture({ seconds: '1' }, fakeBrowser({ onLoad: [['GET', `${ARK}/api/edith/a/one`]] }));
    assert.equal(unsigned.out.exitCode, 0);
    assert.ok(unsigned.notes.includes('no signed request was captured, so the signing was not checked'));
    assert.equal(unsigned.notes.some((m) => m.startsWith('[SIGNATURE_DRIFT]')), false);
    const login = await runCapture({ seconds: '1' }, fakeBrowser({ landing: { onLoginPage: true } }));
    assert.equal(login.out.exitCode, 77);
    assert.ok(login.notes.some((m) => m.startsWith('[NOT_LOGGED_IN]')));
    const captcha = await runCapture({ seconds: '1' }, fakeBrowser({ landing: { onCaptchaPage: true } }));
    assert.equal(captcha.out.exitCode, 1);
    // without --url: the operator's own tab — recorded, and reloaded only when asked
    for (const reload of [false, true]) {
        const b = fakeBrowser({ onLoad: [] });
        const notes = [];
        const out = await captureCmd.run({ seconds: '1', ...(reload ? { reload: true } : {}) }, { env: {}, note: (m) => notes.push(m), captureTransport: () => b.transport });
        assert.equal(b.conn.sent.some((s) => s.method === 'Page.reload'), reload);
        assert.equal(out.result.requests, 0);
        assert.equal('landing' in out.result, false);
        assert.ok(notes.some((m) => /recording 1s of XHR\/Fetch requests/.test(m) && m.includes(reload ? '(reloaded)' : 'operate the page now')));
    }
});

test('capture, end to end: the usage rules hold at the command, not only through the CLI', async () => {
    const ctx = () => ({ env: {}, note: () => {}, captureTransport: () => { throw new Error('the browser must not be touched'); } });
    const bad = [
        { click: ['text=a'] },                                                       // no --url
        { click: ['text=a'], url: '/app-system/home', reload: true },
        { click: ['nonsense'], url: '/app-system/home' },
        { click: Array.from({ length: 13 }, () => 'text=a'), url: '/app-system/home' },
        { click: ['text=a'], url: '/app-system/home', 'click-wait': '0' },
        { 'with-values': true },
    ];
    for (const opts of bad) await assert.rejects(() => captureCmd.run(opts, ctx()), usage, JSON.stringify(opts).slice(0, 80));
    // a wait beyond the limit is cut to it, not refused
    const out = await runCapture({ click: ['text=a'], 'click-wait': '99999999' }, fakeBrowser());
    assert.deepEqual([out.out.result.clickWaitMs, out.waits], [30_000, [30_000]]);
});
