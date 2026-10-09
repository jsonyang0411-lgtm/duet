import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as stockRefillFlow from '../src/commands/fxg/stock-refill-flow.mjs';
import { beijingSeconds, flowPage, flowRequest, flowRow, parseFlowRow, readFilter } from '../src/commands/fxg/stock-refill-flow.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-write-helpers.mjs';

// fxg stock-refill-flow: the 库存回补流水 list (GET /stock/increase/flow). Run through the real dispatch by the io.commands hook (a fake DevTools connection behind the real
// PageTransport), and once over HTTP through an injected fetch. The answer shape is the one the page's code reads (no capture holds an answer of this endpoint); every id, name
// and number here is made up.

const COMMANDS = { fxg: { 'stock-refill-flow': stockRefillFlow } };
const BASE = 'https://fxg.jinritemai.com/stock/increase/flow';
const COMMON = 'appid=1&_bid=ffa_order&aid=4272';
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');
const P1 = '2000000000000000201';
const P2 = '2000000000000000202';

/** Four rows that differ in every field the command shows; ids as text and as numbers, optional fields present, absent and null, the time as text and as unix seconds. */
function initial() {
    return [
        { order_id: '6100000000000001', product_info: { img: 'https://example.invalid/a.png', product_name: '测试商品甲', sku_info: '红色/S', product_id: P1 }, stock_num: 2, increase_type: '订单关闭回补', increase_time: '2026-09-28 10:00:00' },
        { order_id: 6100000000000002, product_info: { product_name: '测试商品乙', sku_info: '蓝色/M', product_id: 3000000000000003 }, stock_num: 5, increase_type: 7, increase_time: 1790000000 },
        { order_id: '6100000000000003', product_info: { product_id: P2 }, stock_num: 1 },
        { order_id: '6100000000000004', product_info: { product_id: P1, product_name: null, sku_info: null }, stock_num: 9, increase_type: null, increase_time: null },
    ];
}

/** The platform: filters the rows by order_id / product_id (the times are only recorded), pages them, answers { data, page, size, total }; `state.answer(rows, url, all)` may change what it says. */
function flowPlatform(state) {
    return makePlatform(({ url }) => {
        if (url.pathname !== '/stock/increase/flow') return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        state.asked.push(url.href);
        const q = url.searchParams;
        const all = state.rows.filter((r) => (!q.has('order_id') || String(r.order_id) === q.get('order_id')) && (!q.has('product_id') || String(r.product_info.product_id) === q.get('product_id')));
        const page = Number(q.get('page'));
        const size = Number(q.get('pageSize'));
        const rows = all.slice(page * size, (page + 1) * size);
        return answered(url.href, state.answer ? state.answer(rows, url, all) : { code: 0, msg: 'success', data: rows, page, size, total: all.length });
    });
}
const fresh = (extra = {}) => ({ rows: initial(), asked: [], ...extra });
const orderIds = (r) => r.json().rows.map((x) => x.orderId);
const ONE = { order_id: '6100000000000001', product_info: { product_id: P1 }, stock_num: 1 };

test('the fixture tells its fields apart: distinct orders, products, counts, kinds and times; ids in both types; optional fields present, absent and null', () => {
    const rows = initial();
    for (const key of ['order_id', 'stock_num']) assert.equal(new Set(rows.map((r) => String(r[key]))).size, 4, key);
    assert.deepEqual(new Set(rows.map((r) => typeof r.order_id)), new Set(['string', 'number']));
    assert.deepEqual(new Set(rows.map((r) => typeof r.product_info.product_id)), new Set(['string', 'number']));
    assert.deepEqual(new Set(rows.map((r) => typeof r.increase_time)), new Set(['string', 'number', 'undefined', 'object']));
    assert.deepEqual(new Set(rows.map((r) => typeof r.increase_type)), new Set(['string', 'number', 'undefined', 'object']));
    assert.equal(new Set(rows.map((r) => r.product_info.sku_info)).size, 4, 'two SKU texts, one absent, one null');
});

test('request fidelity: page 0, pageSize 20 and the ffa-order common query — nothing else by default — as a GET, and none of the fields the page SDK adds', async () => {
    const p = flowPlatform(fresh());
    const r = await runCli(['fxg', 'stock-refill-flow'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 1);
    assert.deepEqual([p.requests[0].method, p.requests[0].body], ['GET', null]);
    assert.equal(p.requests[0].url, `${BASE}?page=0&pageSize=20&${COMMON}`);
    const url = new URL(p.requests[0].url);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(url.searchParams.has(added), false, added);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request'], 'a read');
    assert.equal(flowRequest(SITES.fxg, { page: 0, pageSize: 20, filter: readFilter({}) }).url, p.requests[0].url);
    closedAll(p);
});

test('the filters are the page\'s form: order id, product id and the time range as unix seconds, in the page\'s order, with --page-size 50 (the page\'s other size)', async () => {
    const p = flowPlatform(fresh());
    const r = await runCli(['fxg', 'stock-refill-flow', '--order-id', '6100000000000001', '--product-id', P1, '--begin-time', '2026-09-01 08:00:00', '--end-time', '2026-09-30', '--page-size', '50'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const begin = Date.parse('2026-09-01T00:00:00Z') / 1000; // Beijing 08:00:00 is 00:00:00 UTC
    const end = Date.parse('2026-09-30T15:59:59Z') / 1000; // Beijing 23:59:59
    assert.equal(p.requests[0].url, `${BASE}?page=0&pageSize=50&order_id=6100000000000001&product_id=${P1}&begin_time=${begin}&end_time=${end}&${COMMON}`);
    assert.deepEqual(r.json().filter, { orderId: '6100000000000001', productId: P1, window: { from: '2026-09-01 08:00:00', to: '2026-09-30 23:59:59' } });
    assert.deepEqual(orderIds(r), ['6100000000000001']);
    // without a range there is no window, and one filter alone is one query key
    const alone = flowPlatform(fresh());
    const a = await runCli(['fxg', 'stock-refill-flow', '--product-id', P2], alone, COMMANDS);
    assert.equal(alone.requests[0].url, `${BASE}?page=0&pageSize=20&product_id=${P2}&${COMMON}`);
    assert.equal(a.json().filter.window, null);
    assert.deepEqual(orderIds(a), ['6100000000000003']);
    closedAll(p);
});

test('beijingSeconds: Beijing time as unix seconds — a date alone is 00:00:00 for a begin and 23:59:59 for an end; a day that does not exist, a 24th hour and loose formats are usage errors', () => {
    assert.equal(beijingSeconds('2026-09-30 00:00:00', { label: 'x' }), Date.parse('2026-09-29T16:00:00Z') / 1000);
    assert.equal(beijingSeconds('2026-09-30', { label: 'x' }), Date.parse('2026-09-29T16:00:00Z') / 1000);
    assert.equal(beijingSeconds('2026-09-30', { end: true, label: 'x' }), Date.parse('2026-09-30T15:59:59Z') / 1000);
    assert.equal(beijingSeconds('2026-09-30 23:59:59', { end: true, label: 'x' }), Date.parse('2026-09-30T15:59:59Z') / 1000);
    assert.equal(beijingSeconds('2024-02-29 12:00:00', { label: 'x' }), Date.parse('2024-02-29T04:00:00Z') / 1000, 'a leap day is a real day');
    for (const bad of ['', ' 2026-09-30', '2026-09-30 ', '2026-9-30', '2026-09-30T00:00:00', '2026-09-30 0:00:00', '2026-02-30', '2026-13-01', '2025-02-29', '2026-09-31', '2026-09-30 24:00:00', '2026-09-30 25:00:00',
        '2026-09-30 23:60:00', '2026-09-30 23:59:60', 'constructor', '__proto__', '1790000000', '2026/09/30', '2026-09-30 12:00:00 +08:00']) {
        assert.throws(() => beijingSeconds(bad, { label: 'begin-time' }), (e) => e.exitCode === 2 && /--begin-time/.test(e.message), JSON.stringify(bad));
    }
});

test('usage errors come before anything is opened or sent (and before a transport is made): ids, the time range (both or neither, real moments, in order), the paging options, unknown flags', async () => {
    const T = ['--begin-time', '2026-09-01', '--end-time', '2026-09-30'];
    const cases = [
        ['--order-id', ''], ['--order-id', 'abc'], ['--order-id', '0'], ['--order-id', '0123'], ['--order-id', '1,2'], ['--order-id', '1.5'], ['--order-id', '-1'], ['--order-id', 'constructor'], ['--order-id', '__proto__'],
        ['--product-id', ''], ['--product-id', 'abc'], ['--product-id', '007'], ['--product-id', '12345678901234567890123456789012345'],
        ['--begin-time', '2026-09-01'], ['--end-time', '2026-09-30'],
        ['--begin-time', '2026-09-30', '--end-time', '2026-09-01'], ['--begin-time', '2026-09-01 12:00:01', '--end-time', '2026-09-01 12:00:00'],
        ['--begin-time', 'yesterday', '--end-time', '2026-09-30'], ['--begin-time', '2026-09-01', '--end-time', '2026-02-30'], ['--begin-time', '2026-09-01 24:00:00', '--end-time', '2026-10-01'],
        ['--page-size', '51'], ['--page-size', '0'], ['--page-size', 'abc'], ['--limit', '0'], ['--max-pages', '-1'],
        [...T, '--status', '1'], ['--bogus'], ['--session-file', '/x'], ['--transport', 'ftp'],
    ];
    for (const argv of cases) {
        const p = flowPlatform(fresh());
        const r = await runCli(['fxg', 'stock-refill-flow', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 100)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 100));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 100)}`);
    }
});

test('projection: order, product, name, SKU text, the count given back, the kind and the time as the platform sent them — nothing else of the row', async () => {
    const p = flowPlatform(fresh());
    const r = await runCli(['fxg', 'stock-refill-flow'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.site, 'fxg');
    assert.equal(res.command, 'stock-refill-flow');
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [4, 4, true, 1]);
    assert.deepEqual(res.rows, [
        { orderId: '6100000000000001', productId: P1, productName: '测试商品甲', skuInfo: '红色/S', stockNum: 2, increaseType: '订单关闭回补', increaseTime: '2026-09-28 10:00:00' },
        { orderId: '6100000000000002', productId: '3000000000000003', productName: '测试商品乙', skuInfo: '蓝色/M', stockNum: 5, increaseType: 7, increaseTime: 1790000000 },
        { orderId: '6100000000000003', productId: P2, productName: null, skuInfo: null, stockNum: 1, increaseType: null, increaseTime: null },
        { orderId: '6100000000000004', productId: P1, productName: null, skuInfo: null, stockNum: 9, increaseType: null, increaseTime: null },
    ]);
    assert.equal(JSON.stringify(res.rows).includes('example.invalid'), false, 'the picture is not part of the projection');
    closedAll(p);
});

test('--raw keeps the platform\'s whole row (its shape is checked all the same)', async () => {
    const rows = initial();
    const r = await runCli(['fxg', 'stock-refill-flow', '--raw'], flowPlatform(fresh({ rows })), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    const bad = flowPlatform(fresh({ answer: () => ({ code: 0, data: {}, total: 0 }) }));
    const b = await runCli(['fxg', 'stock-refill-flow', '--raw'], bad, COMMANDS);
    assert.equal(b.code, 1);
    assert.match(b.err, /\[SCHEMA_MISMATCH\]/);
});

test('paging: several pages, the total, --limit, --max-pages; a repeated first row (the platform ignoring the page) is refused; a row shown twice is not a complete read', async () => {
    const base = initial();
    const many = Array.from({ length: 5 }, (_, i) => ({ ...base[0], order_id: `620000000000000${i}`, stock_num: i + 1 }));
    const p = flowPlatform(fresh({ rows: many }));
    const r = await runCli(['fxg', 'stock-refill-flow', '--page-size', '2'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.requests.map((x) => new URL(x.url).searchParams.get('page')), ['0', '1', '2']);
    assert.deepEqual([r.json().returned, r.json().total, r.json().complete, r.json().pages], [5, 5, true, 3]);
    const limited = flowPlatform(fresh({ rows: many }));
    const l = await runCli(['fxg', 'stock-refill-flow', '--page-size', '2', '--limit', '3'], limited, COMMANDS);
    assert.deepEqual([l.json().returned, l.json().complete, limited.requests.length], [3, false, 2]);
    const capped = flowPlatform(fresh({ rows: many }));
    const c = await runCli(['fxg', 'stock-refill-flow', '--page-size', '2', '--max-pages', '1'], capped, COMMANDS);
    assert.deepEqual([c.json().returned, c.json().complete, capped.requests.length], [2, false, 1]);
    // a platform that ignores the page parameter answers page 0 again: refused, nothing returned
    const ignoring = flowPlatform(fresh({ answer: () => ({ code: 0, msg: 'success', data: many.slice(0, 2), total: 5 }) }));
    const i = await runCli(['fxg', 'stock-refill-flow', '--page-size', '2'], ignoring, COMMANDS);
    assert.equal(i.code, 1);
    assert.match(i.err, /\[SCHEMA_MISMATCH\].*opens with the same first row as page 0/);
    closedAll(ignoring);
    // a list that shifted while it was read: the second page starts fresh but repeats a row of the first
    const shifted = flowPlatform(fresh({ answer: (rows, url) => ({ code: 0, msg: 'success', data: Number(url.searchParams.get('page')) === 0 ? many.slice(0, 2) : [many[2], many[1]], total: 4 }) }));
    const s = await runCli(['fxg', 'stock-refill-flow', '--page-size', '2'], shifted, COMMANDS);
    assert.equal(s.code, 0, s.err);
    assert.equal(s.json().complete, false);
    assert.deepEqual(s.json().duplicateIds, [`6200000000000001 | ${P1} | 红色/S | 2 | 订单关闭回补 | 2026-09-28 10:00:00`]);
    // one order that gave two SKUs back is NOT a duplicate: the whole row is the identity, not the order id the page keys by
    const twoSkus = [{ ...base[0], stock_num: 1, product_info: { ...base[0].product_info, sku_info: '红色/S' } }, { ...base[0], stock_num: 1, product_info: { ...base[0].product_info, sku_info: '红色/M' } }];
    const t = await runCli(['fxg', 'stock-refill-flow'], flowPlatform(fresh({ rows: twoSkus })), COMMANDS);
    assert.equal(t.code, 0, t.err);
    assert.deepEqual([t.json().returned, t.json().complete, t.json().duplicateIds], [2, true, undefined]);
});

test('a legitimate empty answer (no flow matches) is an empty list with total 0, exit 0 — not a schema problem', async () => {
    const p = flowPlatform(fresh({ rows: [] }));
    const r = await runCli(['fxg', 'stock-refill-flow'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows, r.json().total, r.json().returned, r.json().complete], [[], 0, 0, true]);
    closedAll(p);
    const none = flowPlatform(fresh());
    const n = await runCli(['fxg', 'stock-refill-flow', '--order-id', '6999999999999999'], none, COMMANDS);
    assert.deepEqual([n.json().rows, n.json().total], [[], 0]);
});

test('an answer that does not fit the contract is SCHEMA_MISMATCH (exit 1) — a changed answer never reads as "no refills"', async () => {
    const withRow = (over) => ({ code: 0, msg: 'success', data: [{ ...ONE, ...over }], total: 1 });
    const cases = {
        'no data': [{ code: 0, msg: 'success', total: 0 }, /"data" is missing, not a list/],
        'data is an object': [{ code: 0, msg: 'success', data: {}, total: 0 }, /"data" is an object, not a list/],
        'no total': [{ code: 0, msg: 'success', data: [] }, /"total" is missing/],
        'a total that is not a count': [{ code: 0, msg: 'success', data: [], total: 'many' }, /"total" is a string \("many"\)/],
        'a row without an order id': [withRow({ order_id: undefined }), /row 0 of "data" has no order_id/],
        'a null row': [{ code: 0, msg: 'success', data: [null], total: 1 }, /row 0 of "data" has no order_id/],
        'an empty row': [{ code: 0, msg: 'success', data: [{}], total: 1 }, /row 0 of "data" has no order_id/],
        'an order id that is a fraction': [withRow({ order_id: 1.5 }), /order_id is a number \(not a usable id\)/],
        'an order id above 2^53': [withRow({ order_id: 9007199254740993 }), /order_id is a number \(not a usable id\)/],
        'an order id that is not digits': [withRow({ order_id: 'A123' }), /order_id is a string \(not a usable id\)/],
        'no product_info': [withRow({ product_info: undefined }), /"product_info" is missing, not an object/],
        'product_info is a list': [withRow({ product_info: [] }), /"product_info" is a list, not an object/],
        'product_info is null': [withRow({ product_info: null }), /"product_info" is null, not an object/],
        'no product id': [withRow({ product_info: {} }), /product_info.product_id is missing, not a digit string/],
        'a product id above 2^53': [withRow({ product_info: { product_id: 2000000000000000201 } }), /product_info.product_id is a number \(not a usable id\)/],
        'a product name that is a number': [withRow({ product_info: { product_id: P1, product_name: 7 } }), /product_info.product_name is a number, not text/],
        'a SKU text that is a list': [withRow({ product_info: { product_id: P1, sku_info: ['x'] } }), /product_info.sku_info is a list, not text/],
        'no count': [withRow({ stock_num: undefined }), /stock_num is missing, not a whole number/],
        'a count that is text': [withRow({ stock_num: '2' }), /stock_num is a string, not a whole number/],
        'a count that is a fraction': [withRow({ stock_num: 1.5 }), /stock_num is a number, not a whole number/],
        'a count that is null': [withRow({ stock_num: null }), /stock_num is null, not a whole number/],
        'a kind that is a boolean': [withRow({ increase_type: true }), /increase_type is a boolean, not text or a number/],
        'a kind that is an object': [withRow({ increase_type: {} }), /increase_type is an object, not text or a number/],
        'a time that is a list': [withRow({ increase_time: [1] }), /increase_time is a list, not text or a number/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const p = flowPlatform(fresh({ answer: () => answer }));
        const r = await runCli(['fxg', 'stock-refill-flow'], p, COMMANDS);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: no result is printed for an answer that is not understood`);
        closedAll(p);
    }
});

test('contradictory totals: more rows than the answer\'s total, or a total that says more than a short page held, never read as complete', async () => {
    const over = flowPlatform(fresh({ answer: (rows) => ({ code: 0, msg: 'success', data: rows.slice(0, 3), total: 2 }) }));
    const o = await runCli(['fxg', 'stock-refill-flow'], over, COMMANDS);
    assert.equal(o.code, 0, o.err);
    assert.equal(o.json().complete, false);
    assert.deepEqual(o.json().totalExceeded, { reported: 2, returned: 3 });
    const more = flowPlatform(fresh({ answer: (rows) => ({ code: 0, msg: 'success', data: rows.slice(0, 2), total: 9 }) }));
    const m = await runCli(['fxg', 'stock-refill-flow', '--max-pages', '1'], more, COMMANDS);
    assert.deepEqual([m.json().returned, m.json().total, m.json().complete], [2, 9, false]);
});

test('the platform\'s own error passes through with its code and words (exit 1); a login answer is 77; a wall is 76 — each with the transport closed and nothing after the wall', async () => {
    const refused = flowPlatform(fresh({ answer: () => ({ code: 500, msg: '查询失败' }) }));
    const r = await runCli(['fxg', 'stock-refill-flow'], refused, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 500.*查询失败/);
    closedAll(refused);
    const login = makePlatform(({ url }) => answered(url.href, LOGIN_ANSWER));
    const l = await runCli(['fxg', 'stock-refill-flow'], login, COMMANDS);
    assert.equal(l.code, 77);
    closedAll(login);
    let n = 0;
    const wall = makePlatform(({ url }) => { n += 1; return n === 2 ? answered(url.href, {}, { status: 429 }) : answered(url.href, { code: 0, msg: 'success', data: initial().slice(0, 2), total: 9 }); });
    const w = await runCli(['fxg', 'stock-refill-flow', '--page-size', '2'], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.requests.length, 2, 'no page after the wall');
    closedAll(wall);
});

test('helpers: parseFlowRow keeps the raw row and what the page prints as it is, flowPage checks envelope and rows, flowRow shows the seven fields, readFilter defaults', () => {
    const rows = initial();
    const parsed = parseFlowRow(rows[1], 'x', 'row');
    assert.equal(parsed.row, rows[1]);
    assert.deepEqual([parsed.orderId, parsed.productId, parsed.increaseType, parsed.increaseTime], ['6100000000000002', '3000000000000003', 7, 1790000000]);
    const page = flowPage({ code: 0, data: rows, total: 4 });
    assert.equal(page.list.length, 4);
    assert.equal(page.total, 4);
    assert.deepEqual(Object.keys(flowRow(page.list[0])), ['orderId', 'productId', 'productName', 'skuInfo', 'stockNum', 'increaseType', 'increaseTime']);
    assert.deepEqual(readFilter({}), { orderId: null, productId: null, window: null });
    assert.deepEqual(readFilter({ 'begin-time': '2026-09-01', 'end-time': '2026-09-02' }).window, { start: Date.parse('2026-08-31T16:00:00Z') / 1000, end: Date.parse('2026-09-02T15:59:59Z') / 1000 });
    assert.equal(flowRequest(SITES.fxg, { page: 3, pageSize: 50, filter: readFilter({ 'order-id': '61' }) }).url, `${BASE}?page=3&pageSize=50&order_id=61&${COMMON}`);
});

test('over HTTP: the same request through fetch (with the session\'s cookies), the same projection — and a 200 with a 0-byte body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => ({ code: 0, msg: 'success', data: [initial()[0]], total: 1 }));
    const r = await httpRun(['fxg', 'stock-refill-flow', '--order-id', '6100000000000001', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(fetch.calls[0].url, `${BASE}?page=0&pageSize=20&order_id=6100000000000001&${COMMON}`);
    assert.equal(fetch.calls[0].headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
    assert.equal(r.json().rows[0].orderId, '6100000000000001');
    assert.equal(r.json().transport.kind, 'http');
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['fxg', 'stock-refill-flow', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'never retried');
});

test('help: says what it is, the endpoint, every option, the units, that an empty list is real, the evidence grade and that the HTTP form is unverified', () => {
    assert.match(stockRefillFlow.help.split('\n')[0], /^dy fxg stock-refill-flow — .* \(read only\)$/);
    const text = stockRefillFlow.help.replace(/\s+/g, ' ');
    for (const word of ['GET /stock/increase/flow', '--order-id <id>', '--product-id <id>', '--begin-time <t>', '--end-time <t>', 'Beijing time', 'YYYY-MM-DD HH:mm:ss', 'unix seconds', 'pageSize 20 by default',
        'at most 50', 'stockNum', 'increaseType and increaseTime (both as the platform sent them', 'An empty result is a real empty list', 'Evidence grade B', 'The HTTP form is unverified']) {
        assert.ok(text.includes(word), word);
    }
});

/** A platform that ignores order_id, product_id and the time range and answers the whole flow (what a platform that renamed the filters would do). */
const ignoringFilters = () => flowPlatform(fresh({ answer: () => ({ code: 0, msg: 'success', data: initial(), page: 0, size: 20, total: 4 }) }));

test('--order-id and --product-id are held against the rows that come back: a platform that ignores them answers the whole flow — the rows are kept, unmatchedRows names the ones that do not belong, complete is false and a note says so', async () => {
    const order = await runCli(['fxg', 'stock-refill-flow', '--order-id', '6100000000000001'], ignoringFilters(), COMMANDS);
    assert.equal(order.code, 0, order.err);
    assert.equal(order.json().returned, 4, 'the platform\'s rows are kept as they are');
    assert.equal(order.json().complete, false);
    assert.deepEqual(order.json().unmatchedRows, { count: 3, of: 4, byFilter: { '--order-id': 3 }, ids: ['6100000000000002', '6100000000000003', '6100000000000004'] });
    assert.deepEqual(order.json().filter, { orderId: '6100000000000001', productId: null, window: null }, 'the filter is still echoed as it was asked');
    assert.match(order.err, /note: 3 of the 4 returned row\(s\) do not belong to the filter that was asked for \(--order-id\): the platform may not have honoured it/);
    const product = await runCli(['fxg', 'stock-refill-flow', '--product-id', P1], ignoringFilters(), COMMANDS);
    assert.deepEqual(product.json().unmatchedRows, { count: 2, of: 4, byFilter: { '--product-id': 2 }, ids: ['6100000000000002', '6100000000000003'] });
    const both = await runCli(['fxg', 'stock-refill-flow', '--order-id', '6100000000000001', '--product-id', P1], ignoringFilters(), COMMANDS);
    assert.deepEqual(both.json().unmatchedRows, { count: 3, of: 4, byFilter: { '--order-id': 3, '--product-id': 2 }, ids: ['6100000000000002', '6100000000000003', '6100000000000004'] });
    const raw = await runCli(['fxg', 'stock-refill-flow', '--product-id', P1, '--raw'], ignoringFilters(), COMMANDS);
    assert.equal(raw.json().unmatchedRows.count, 2);
    assert.deepEqual(raw.json().rows, initial(), 'the platform\'s whole rows');
});

test('the time range is the platform\'s and is not re-checked (how increase_time is written is not established); an honest platform\'s answers carry no unmatchedRows, no note and stay complete', async () => {
    const window = await runCli(['fxg', 'stock-refill-flow', '--begin-time', '2026-09-01', '--end-time', '2026-09-02'], ignoringFilters(), COMMANDS);
    assert.equal(window.code, 0, window.err);
    assert.equal(window.json().unmatchedRows, undefined);
    assert.equal(window.json().complete, true);
    assert.equal(window.json().returned, 4);
    assert.match(stockRefillFlow.help.replace(/\s+/g, ' '), /The time range is the platform's and is not re-checked here/);
    for (const argv of [[], ['--order-id', '6100000000000001'], ['--product-id', P1], ['--order-id', '6100000000000002', '--product-id', '3000000000000003']]) {
        const r = await runCli(['fxg', 'stock-refill-flow', ...argv], flowPlatform(fresh()), COMMANDS);
        assert.equal(r.code, 0, r.err);
        assert.equal('unmatchedRows' in r.json(), false, argv.join(' '));
        assert.equal(r.json().complete, true, argv.join(' '));
        assert.doesNotMatch(r.err, /do not belong to the filter/);
    }
});
