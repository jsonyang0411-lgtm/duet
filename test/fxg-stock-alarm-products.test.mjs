import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as stockAlarmProducts from '../src/commands/fxg/stock-alarm-products.mjs';
import { alarmListRequest, alarmProductRow, alarmProductsPage, parseAlarmProduct } from '../src/commands/fxg/stock-alarm-products.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-write-helpers.mjs';

// fxg stock-alarm-products: the products in stock alarm (GET /product/tproduct/stockAlarmList, the 触达优化 card 「库存预警补货」). Run through the real dispatch by the io.commands hook (a fake DevTools
// connection behind the real PageTransport), and once over HTTP through an injected fetch. The answer shape is the one the page's code reads (no capture holds an answer of this endpoint); every id,
// name and number here is made up.

const COMMANDS = { fxg: { 'stock-alarm-products': stockAlarmProducts } };
const BASE = 'https://fxg.jinritemai.com/product/tproduct/stockAlarmList';
const QUERY = 'search_scene=search_stock_alarm';
const COMMON = 'need_sku=1&appid=1&_bid=ffa_goods';
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');

/** Four products that differ in every field the command shows: one SKU and several, ids as text and as numbers, optional fields present / absent / null, can_update_stock true / false / absent. */
function initial() {
    return [
        { alarm_record_id: '8100000000000001', product_id: '2000000000000000201', product_title: '测试商品甲', pic: 'https://example.invalid/a.png', total_stock_num: 12, can_update_stock: true, alarm_tips: '库存低于 20', skus: [{ sku_id: '3100000000000001', sku_name: '红色/S', stock_num: 12 }] },
        { alarm_record_id: 8100000000000002, product_id: 3000000000000003, product_title: '测试商品乙', total_stock_num: 7, can_update_stock: false, alarm_tips: null, skus: [{ sku_id: 3100000000000002, sku_name: '蓝色/M', stock_num: 3 }, { sku_id: '3100000000000003', sku_name: '蓝色/L', stock_num: 4 }] },
        { alarm_record_id: '8100000000000003', product_id: '2000000000000000203', total_stock_num: 0, skus: [{ sku_id: '3100000000000004', stock_num: 0 }] },
        { alarm_record_id: '8100000000000004', product_id: '2000000000000000204', product_title: null, total_stock_num: null, can_update_stock: null, skus: [] },
    ];
}

/** The platform: pages the rows, answers { data, page, total }; `state.answer(rows, url, all)` may change what it says. */
function alarmPlatform(state) {
    return makePlatform(({ url }) => {
        if (url.pathname !== '/product/tproduct/stockAlarmList') return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        state.asked.push(url.href);
        const q = url.searchParams;
        const page = Number(q.get('page'));
        const size = Number(q.get('pageSize'));
        const rows = state.rows.slice(page * size, (page + 1) * size);
        return answered(url.href, state.answer ? state.answer(rows, url, state.rows) : { code: 0, msg: 'success', data: rows, page, size, total: state.rows.length });
    });
}
const fresh = (extra = {}) => ({ rows: initial(), asked: [], ...extra });
const ONE = { alarm_record_id: '8100000000000001', product_id: '2000000000000000201', skus: [{ sku_id: '3100000000000001', stock_num: 1 }] };

test('the fixture tells its fields apart: distinct alarm ids, products, stocks, names and tips; ids as text and numbers; optional fields present, absent and null', () => {
    const rows = initial();
    for (const key of ['alarm_record_id', 'product_id']) assert.equal(new Set(rows.map((r) => String(r[key]))).size, 4, key);
    assert.deepEqual(new Set(rows.map((r) => typeof r.alarm_record_id)), new Set(['string', 'number']));
    assert.deepEqual(new Set(rows.map((r) => typeof r.product_id)), new Set(['string', 'number']));
    assert.deepEqual(new Set(rows.map((r) => r.can_update_stock)), new Set([true, false, undefined, null]));
    assert.equal(new Set(rows.map((r) => r.total_stock_num)).size, 4, '12, 7, 0 and null');
    assert.equal(new Set(rows.map((r) => r.skus.length)).size, 3, 'one SKU, two SKUs, no SKU');
});

test('request fidelity: the scene, page 0, pageSize 10, need_sku 1 and the goods app\'s common query — in the page\'s order — as a GET, and none of the fields the page SDK adds', async () => {
    const p = alarmPlatform(fresh());
    const r = await runCli(['fxg', 'stock-alarm-products'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 1);
    assert.deepEqual([p.requests[0].method, p.requests[0].body], ['GET', null]);
    assert.equal(p.requests[0].url, `${BASE}?${QUERY}&page=0&pageSize=10&${COMMON}`);
    const url = new URL(p.requests[0].url);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(url.searchParams.has(added), false, added);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request'], 'a read');
    assert.equal(alarmListRequest(SITES.fxg, { page: 0, pageSize: 10 }).url, p.requests[0].url);
    closedAll(p);
});

test('projection: alarm id, product, name, stock, whether it can be restocked here, the platform\'s tip, and the SKUs as { skuId, name, stockNum } — nothing else of the row (the picture stays out)', async () => {
    const p = alarmPlatform(fresh());
    const r = await runCli(['fxg', 'stock-alarm-products'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.site, 'fxg');
    assert.equal(res.command, 'stock-alarm-products');
    assert.equal(res.scene, 'search_stock_alarm');
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [4, 4, true, 1]);
    assert.deepEqual(res.rows, [
        { alarmRecordId: '8100000000000001', productId: '2000000000000000201', productName: '测试商品甲', totalStock: 12, canUpdateStock: true, alarmTips: '库存低于 20', skus: [{ skuId: '3100000000000001', name: '红色/S', stockNum: 12 }] },
        {
            alarmRecordId: '8100000000000002', productId: '3000000000000003', productName: '测试商品乙', totalStock: 7, canUpdateStock: false, alarmTips: null,
            skus: [{ skuId: '3100000000000002', name: '蓝色/M', stockNum: 3 }, { skuId: '3100000000000003', name: '蓝色/L', stockNum: 4 }],
        },
        { alarmRecordId: '8100000000000003', productId: '2000000000000000203', productName: null, totalStock: 0, canUpdateStock: null, alarmTips: null, skus: [{ skuId: '3100000000000004', name: null, stockNum: 0 }] },
        { alarmRecordId: '8100000000000004', productId: '2000000000000000204', productName: null, totalStock: null, canUpdateStock: null, alarmTips: null, skus: [] },
    ]);
    assert.equal(JSON.stringify(res).includes('example.invalid'), false);
    closedAll(p);
});

test('--raw keeps the platform\'s whole row (its shape is checked all the same)', async () => {
    const rows = initial();
    const r = await runCli(['fxg', 'stock-alarm-products', '--raw'], alarmPlatform(fresh({ rows })), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    const bad = alarmPlatform(fresh({ answer: () => ({ code: 0, data: {}, total: 0 }) }));
    const b = await runCli(['fxg', 'stock-alarm-products', '--raw'], bad, COMMANDS);
    assert.equal(b.code, 1);
    assert.match(b.err, /\[SCHEMA_MISMATCH\]/);
});

test('paging: several pages of the page\'s own sizes, the total, --limit, --max-pages; a repeated first row (the platform ignoring the page) is refused; a row shown twice is not a complete read', async () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ ...ONE, alarm_record_id: `820000000000000${i}`, product_id: `200000000000000${i + 1}0` }));
    const p = alarmPlatform(fresh({ rows: many }));
    const r = await runCli(['fxg', 'stock-alarm-products', '--page-size', '2'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.requests.map((x) => new URL(x.url).searchParams.get('page')), ['0', '1', '2']);
    assert.deepEqual(p.requests.map((x) => new URL(x.url).searchParams.get('pageSize')), ['2', '2', '2']);
    assert.deepEqual([r.json().returned, r.json().total, r.json().complete, r.json().pages], [5, 5, true, 3]);
    const twenty = alarmPlatform(fresh({ rows: many }));
    const t = await runCli(['fxg', 'stock-alarm-products', '--page-size', '20'], twenty, COMMANDS);
    assert.equal(new URL(twenty.requests[0].url).searchParams.get('pageSize'), '20');
    assert.equal(t.json().pages, 1);
    const limited = alarmPlatform(fresh({ rows: many }));
    const l = await runCli(['fxg', 'stock-alarm-products', '--page-size', '2', '--limit', '3'], limited, COMMANDS);
    assert.deepEqual([l.json().returned, l.json().complete, limited.requests.length], [3, false, 2]);
    const capped = alarmPlatform(fresh({ rows: many }));
    const c = await runCli(['fxg', 'stock-alarm-products', '--page-size', '2', '--max-pages', '1'], capped, COMMANDS);
    assert.deepEqual([c.json().returned, c.json().complete, capped.requests.length], [2, false, 1]);
    const ignoring = alarmPlatform(fresh({ answer: () => ({ code: 0, msg: 'success', data: many.slice(0, 2), total: 5 }) }));
    const i = await runCli(['fxg', 'stock-alarm-products', '--page-size', '2'], ignoring, COMMANDS);
    assert.equal(i.code, 1);
    assert.match(i.err, /\[SCHEMA_MISMATCH\].*opens with the same first row as page 0/);
    closedAll(ignoring);
    const shifted = alarmPlatform(fresh({ answer: (rows, url) => ({ code: 0, msg: 'success', data: Number(url.searchParams.get('page')) === 0 ? many.slice(0, 2) : [many[2], many[1]], total: 4 }) }));
    const s = await runCli(['fxg', 'stock-alarm-products', '--page-size', '2'], shifted, COMMANDS);
    assert.equal(s.code, 0, s.err);
    assert.equal(s.json().complete, false);
    assert.deepEqual(s.json().duplicateIds, ['8200000000000001']);
});

test('a legitimate empty answer (no product is in alarm) is an empty list with total 0, exit 0 — not a schema problem', async () => {
    const p = alarmPlatform(fresh({ rows: [] }));
    const r = await runCli(['fxg', 'stock-alarm-products'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows, r.json().total, r.json().returned, r.json().complete], [[], 0, 0, true]);
    closedAll(p);
});

test('an answer that does not fit the contract is SCHEMA_MISMATCH (exit 1) — a changed answer never reads as "nothing in alarm"', async () => {
    const withRow = (over) => ({ code: 0, msg: 'success', data: [{ ...ONE, ...over }], total: 1 });
    const withSku = (over) => withRow({ skus: [{ ...ONE.skus[0], ...over }] });
    const cases = {
        'no data': [{ code: 0, msg: 'success', total: 0 }, /"data" is missing, not a list/],
        'data is an object': [{ code: 0, msg: 'success', data: {}, total: 0 }, /"data" is an object, not a list/],
        'no total': [{ code: 0, msg: 'success', data: [] }, /"total" is missing/],
        'a total that is not a count': [{ code: 0, msg: 'success', data: [], total: 'many' }, /"total" is a string \("many"\)/],
        'a row without an alarm id': [withRow({ alarm_record_id: undefined }), /row 0 of "data" has no alarm_record_id/],
        'a null row': [{ code: 0, msg: 'success', data: [null], total: 1 }, /row 0 of "data" has no alarm_record_id/],
        'an alarm id that is a fraction': [withRow({ alarm_record_id: 1.5 }), /alarm_record_id is a number \(not a usable id\)/],
        'an alarm id above 2^53': [withRow({ alarm_record_id: 9007199254740993 }), /alarm_record_id is a number \(not a usable id\)/],
        'an alarm id that is not digits': [withRow({ alarm_record_id: 'A1' }), /alarm_record_id is a string \(not a usable id\)/],
        'no product id': [withRow({ product_id: undefined }), /product_id is missing/],
        'a product id with a leading zero': [withRow({ product_id: '0123' }), /product_id is a string \(not a usable id\)/],
        'no skus': [withRow({ skus: undefined }), /"skus" is missing, not a list/],
        'skus is an object': [withRow({ skus: {} }), /"skus" is an object, not a list/],
        'skus is null': [withRow({ skus: null }), /"skus" is null, not a list/],
        'a SKU that is null': [withRow({ skus: [null] }), /skus\[0\] is null, not an object/],
        'a SKU without an id': [withSku({ sku_id: undefined }), /sku_id is missing/],
        'a SKU id that is a fraction': [withSku({ sku_id: 1.5 }), /sku_id is a number \(not a usable id\)/],
        'the same SKU twice': [withRow({ skus: [ONE.skus[0], ONE.skus[0]] }), /SKU 3100000000000001 appears twice/],
        'a SKU without a stock': [withSku({ stock_num: undefined }), /stock_num is missing, not a whole number/],
        'a SKU stock that is text': [withSku({ stock_num: '5' }), /stock_num is a string, not a whole number/],
        'a SKU stock that is a fraction': [withSku({ stock_num: 1.5 }), /stock_num is a number, not a whole number/],
        'a SKU stock that is null': [withSku({ stock_num: null }), /stock_num is null, not a whole number/],
        'a SKU name that is a number': [withSku({ sku_name: 7 }), /sku_name is a number, not text/],
        'a total stock that is text': [withRow({ total_stock_num: '12' }), /total_stock_num is a string, not a whole number/],
        'can_update_stock that is text': [withRow({ can_update_stock: 'yes' }), /can_update_stock is a string, not true or false/],
        'a tip that is a list': [withRow({ alarm_tips: ['x'] }), /alarm_tips is a list, not text/],
        'a title that is a number': [withRow({ product_title: 5 }), /product_title is a number, not text/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const p = alarmPlatform(fresh({ answer: () => answer }));
        const r = await runCli(['fxg', 'stock-alarm-products'], p, COMMANDS);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: no result is printed for an answer that is not understood`);
        closedAll(p);
    }
});

test('contradictory totals: more rows than the answer\'s total, or a total that says more than a short page held, never read as complete', async () => {
    const over = alarmPlatform(fresh({ answer: (rows) => ({ code: 0, msg: 'success', data: rows.slice(0, 3), total: 2 }) }));
    const o = await runCli(['fxg', 'stock-alarm-products'], over, COMMANDS);
    assert.equal(o.code, 0, o.err);
    assert.equal(o.json().complete, false);
    assert.deepEqual(o.json().totalExceeded, { reported: 2, returned: 3 });
    const more = alarmPlatform(fresh({ answer: (rows) => ({ code: 0, msg: 'success', data: rows.slice(0, 2), total: 9 }) }));
    const m = await runCli(['fxg', 'stock-alarm-products', '--max-pages', '1'], more, COMMANDS);
    assert.deepEqual([m.json().returned, m.json().total, m.json().complete], [2, 9, false]);
});

test('the platform\'s own error passes through with its code and words (exit 1); a login answer is 77; a wall is 76 — each with the transport closed and nothing after the wall', async () => {
    const refused = alarmPlatform(fresh({ answer: () => ({ code: 500, msg: '查询失败' }) }));
    const r = await runCli(['fxg', 'stock-alarm-products'], refused, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 500.*查询失败/);
    closedAll(refused);
    const login = makePlatform(({ url }) => answered(url.href, LOGIN_ANSWER));
    const l = await runCli(['fxg', 'stock-alarm-products'], login, COMMANDS);
    assert.equal(l.code, 77);
    closedAll(login);
    let n = 0;
    const wall = makePlatform(({ url }) => { n += 1; return n === 2 ? answered(url.href, {}, { status: 429 }) : answered(url.href, { code: 0, msg: 'success', data: initial().slice(0, 2), total: 9 }); });
    const w = await runCli(['fxg', 'stock-alarm-products', '--page-size', '2'], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.requests.length, 2, 'no page after the wall');
    closedAll(wall);
});

test('usage errors come before anything is opened or sent (and before a transport is made): the paging options, unknown flags, the transport options', async () => {
    const cases = [
        ['--page-size', '21'], ['--page-size', '0'], ['--page-size', 'abc'], ['--page-size', '-1'], ['--limit', '0'], ['--max-pages', '-1'], ['--max-pages', 'x'],
        ['--product-id', '5'], ['--scene', 'search_sku_no_stock'], ['--bogus'], ['--session-file', '/x'], ['--transport', 'ftp'],
    ];
    for (const argv of cases) {
        const p = alarmPlatform(fresh());
        const r = await runCli(['fxg', 'stock-alarm-products', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ')}`);
    }
});

test('helpers: parseAlarmProduct keeps the raw row and numbers as numbers, alarmProductsPage checks envelope and rows, alarmProductRow shows the seven fields', () => {
    const rows = initial();
    const parsed = parseAlarmProduct(rows[1], 'x', 'row');
    assert.equal(parsed.row, rows[1]);
    assert.deepEqual([parsed.alarmRecordId, parsed.productId, parsed.skus.map((s) => s.skuId)], ['8100000000000002', '3000000000000003', ['3100000000000002', '3100000000000003']]);
    const page = alarmProductsPage({ code: 0, data: rows, total: 4 });
    assert.equal(page.list.length, 4);
    assert.equal(page.total, 4);
    assert.deepEqual(Object.keys(alarmProductRow(page.list[0])), ['alarmRecordId', 'productId', 'productName', 'totalStock', 'canUpdateStock', 'alarmTips', 'skus']);
    assert.equal(alarmListRequest(SITES.fxg, { page: 3, pageSize: 20 }).url, `${BASE}?${QUERY}&page=3&pageSize=20&${COMMON}`);
});

test('over HTTP: the same request through fetch (with the session\'s cookies), the same projection — and a 200 with a 0-byte body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => ({ code: 0, msg: 'success', data: [initial()[0]], total: 1 }));
    const r = await httpRun(['fxg', 'stock-alarm-products', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.deepEqual([fetch.calls[0].method, fetch.calls[0].url], ['GET', `${BASE}?${QUERY}&page=0&pageSize=10&${COMMON}`]);
    assert.equal(fetch.calls[0].headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
    assert.equal(r.json().rows[0].alarmRecordId, '8100000000000001');
    assert.equal(r.json().transport.kind, 'http');
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['fxg', 'stock-alarm-products', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'never retried');
});

test('help: says what it is, the endpoint, the scene, the units, that an empty list is real, what it does not cover, the evidence grade and that the HTTP form is unverified', () => {
    assert.match(stockAlarmProducts.help.split('\n')[0], /^dy fxg stock-alarm-products — .* \(read only\)$/);
    const text = stockAlarmProducts.help.replace(/\s+/g, ' ');
    for (const word of ['GET /product/tproduct/stockAlarmList', 'search_scene=search_stock_alarm', 'need_sku=1', 'pageSize 10 by default', 'at most 20', 'alarmRecordId', 'totalStock', 'canUpdateStock', 'alarmTips',
        'counts of items', 'An empty result is a real empty list', 'fxg stock-set --add', 'not established', '无库存 SKU 补货', 'Evidence grade B', 'The HTTP form is unverified']) {
        assert.ok(text.includes(word), word);
    }
});

test('help: the restock this tool offers (`fxg stock-set --add`) is a RELATED request, not the card\'s own — same endpoint, but the card adds update_scene and its SKU entries carry neither spec_detail_ids nor exclude_stock', () => {
    const text = stockAlarmProducts.help.replace(/\s+/g, ' ');
    for (const word of ['it is a related request, not the card\'s own', 'posts to the same endpoint (/product/tproduct/batchUpdateStock)', 'an extra update_scene',
        'SKU entries that carry neither spec_detail_ids nor exclude_stock', 'fxg stock-set` sends no update_scene and its entries carry both']) {
        assert.ok(text.includes(word), word);
    }
    assert.doesNotMatch(text, /sends the same request/, 'the card\'s restock is not "the same request" as stock-set\'s');
});
