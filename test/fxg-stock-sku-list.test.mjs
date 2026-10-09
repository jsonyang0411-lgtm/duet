import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as skuList from '../src/commands/fxg/sku-list.mjs';
import { MAX_PRODUCTS, parseSkuRows, readJsonWithLogId, readSkuRows, reqTokenOf, skuListRequest, skuListRow } from '../src/commands/fxg/sku-list.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-write-helpers.mjs';

// fxg sku-list: the read `fxg stock-set` stands on. Run through the real dispatch by the io.commands hook (a fake DevTools connection behind the
// real PageTransport, fxg-write-helpers.mjs), and once over HTTP through an injected fetch. The answer shape is the one the page's code reads (no
// capture holds an answer of this scene); every id, name and number here is made up.

const COMMANDS = { fxg: { 'sku-list': skuList } };
const P1 = '2000000000000000201';
const P2 = '2000000000000000202';
const P3 = '2000000000000000203';
const S11 = '1734000000000011';
const S12 = 1734000000000012; // a JSON number, as the platform may send a SKU id (the page passes it back as it is)
const S21 = '1734000000000021';

/** Two products of the answer's shape (need_sku=1): a two-spec product with mixed id types, and a product without specs. Every field has its own value. */
const productRow = (id, extra = {}) => ({ product_id: id, name: '测试商品', stock_num: 0, status: 0, check_status: 3, price_lower: 1990, skus: [], ...extra });
const PRODUCTS = new Map([
    [P1, productRow(P1, {
        name: '测试商品甲', stock_num: 12, price_lower: 1990, skus: [
            { id: S11, stock_num: 5, price: 1990, sell_properties: [{ value_name: '红色', value_spec_detail_id: 7100000000000001 }, { value_name: 'M', value_spec_detail_id: '7100000000000002' }] },
            { id: S12, stock_num: 7, price: 2090, sell_properties: [{ value_name: '蓝色', value_spec_detail_id: 7100000000000003 }, { value_name: 'L', value_spec_detail_id: 7100000000000004 }] },
        ],
    })],
    [P2, productRow(P2, { name: '测试商品乙', stock_num: 3, price_lower: 590, skus: [{ id: S21, stock_num: 3, price: 590 }] })],
]);
const listAnswer = (rows, extra = {}) => ({ st: 0, code: 0, msg: 'success', data: rows, total: rows.length, page: 0, size: 100, ...extra });

/** A platform whose list holds `products`; `answer(rows, url)` may change what it says; `honour: false` ignores the id filter. */
function listPlatform(products = PRODUCTS, { answer = (rows) => listAnswer(rows), honour = true, logId = 'LOG-LIST-1' } = {}) {
    return makePlatform(({ url }) => {
        if (url.pathname !== '/product/tproduct/list') return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        const ids = (url.searchParams.get('id_name_code') ?? '').split(',');
        const rows = honour ? ids.filter((id) => products.has(id)).map((id) => products.get(id)) : [...products.values()];
        return answered(url.href, answer(rows, url), logId === null ? {} : { logId });
    });
}
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');

test('the fixture tells its fields apart: distinct ids, names, stocks and prices, and the two id types the page may meet', () => {
    const skus = [...PRODUCTS.values()].flatMap((p) => p.skus);
    for (const key of ['id', 'stock_num', 'price']) assert.equal(new Set(skus.map((s) => s[key])).size, skus.length, key);
    assert.equal(new Set([...PRODUCTS.values()].map((p) => p.name)).size, PRODUCTS.size);
    assert.equal(typeof skus[0].id, 'string');
    assert.equal(typeof skus[1].id, 'number');
    assert.notEqual(PRODUCTS.get(P1).stock_num, PRODUCTS.get(P1).skus[0].stock_num);
});

test('request fidelity: the modal\'s list request — id_name_code, search_scene, page 0, pageSize 100, need_sku 1, appid, _bid — and nothing the page SDK adds', async () => {
    const p = listPlatform();
    const r = await runCli(['fxg', 'sku-list', '--product-id', `${P1},${P2}`], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 1, 'ONE request for both products');
    const sent = p.requests[0];
    assert.equal(sent.method, 'GET');
    assert.equal(sent.body, null);
    assert.equal(sent.url, `https://fxg.jinritemai.com/product/tproduct/list?id_name_code=${P1}%2C${P2}&search_scene=batch_modify_stock&page=0&pageSize=100&need_sku=1&appid=1&_bid=ffa_goods`);
    const url = new URL(sent.url);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'msToken', 'tab', 'status', 'check_status']) assert.equal(url.searchParams.has(added), false, added);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request'], 'a read, not a write');
    // the same request from the exported builder
    assert.equal(skuListRequest(SITES.fxg, [P1, P2]).url, sent.url);
    assert.equal(new URL(skuListRequest(SITES.fxg, [P3]).url).searchParams.get('id_name_code'), P3, 'one id: no comma');
    closedAll(p);
});

test('projection: per product in the order asked — name, stock, SKUs with the spec values joined by "/" — found:false for a product the list does not hold; nothing else', async () => {
    const p = listPlatform();
    const r = await runCli(['fxg', 'sku-list', '--product-id', `${P2},${P3},${P1}`], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.site, 'fxg');
    assert.equal(res.command, 'sku-list');
    assert.equal(res.requested, 3);
    assert.equal(res.found, 2);
    assert.deepEqual(res.rows, [
        { productId: P2, found: true, name: '测试商品乙', stockNum: 3, skus: [{ skuId: S21, name: '', stockNum: 3 }] },
        { productId: P3, found: false },
        { productId: P1, found: true, name: '测试商品甲', stockNum: 12, skus: [{ skuId: S11, name: '红色/M', stockNum: 5 }, { skuId: String(S12), name: '蓝色/L', stockNum: 7 }] },
    ]);
    assert.doesNotMatch(r.out, /1990|2090|price/, 'no price field of the row in the projection');
    assert.equal(res.transport.platformRequests, 1);
    closedAll(p);
});

test('--raw keeps the platform\'s whole product row (with its skus); a product the list does not hold is still found:false', async () => {
    const p = listPlatform();
    const r = await runCli(['fxg', 'sku-list', '--product-id', `${P1},${P3}`, '--raw'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [{ productId: P1, found: true, row: PRODUCTS.get(P1) }, { productId: P3, found: false }]);
    closedAll(p);
});

test('a legitimate empty answer (no product matches) is found:false for every id, exit 0 — not a schema problem, and not "no stock"', async () => {
    const p = listPlatform(new Map());
    const r = await runCli(['fxg', 'sku-list', '--product-id', `${P1},${P2}`], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [{ productId: P1, found: false }, { productId: P2, found: false }]);
    assert.equal(r.json().found, 0);
    closedAll(p);
});

test('a product without skus (an empty list) is found with no SKUs; a product whose name or stock_num is absent shows null (the modal does not need them)', async () => {
    const bare = new Map([[P1, { product_id: P1, skus: [] }]]);
    const r = await runCli(['fxg', 'sku-list', '--product-id', P1], listPlatform(bare), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [{ productId: P1, found: true, name: null, stockNum: null, skus: [] }]);
});

test('another product\'s extra row is not ours to read; the asked ones are', async () => {
    const products = new Map([...PRODUCTS, [P3, productRow(P3, { name: '测试商品丙', stock_num: 9, skus: [{ id: '1734000000000031', stock_num: 9 }] })]]);
    const r = await runCli(['fxg', 'sku-list', '--product-id', P1], listPlatform(products, { honour: false }), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => [x.productId, x.found]), [[P1, true]]);
});

test('an answer that does not fit the contract is SCHEMA_MISMATCH (exit 1) — a changed answer never reads as "no such product" or "no stock"', async () => {
    const twoSkus = (over) => productRow(P1, { name: '测试商品甲', stock_num: 12, skus: [{ id: S11, stock_num: 5, sell_properties: [{ value_name: 'A', value_spec_detail_id: 1 }] }], ...over });
    const withSku = (sku) => listAnswer([productRow(P1, { skus: [sku] })]);
    const cases = {
        'no data': [() => ({ st: 0, code: 0, msg: 'success', total: 0 }), /"data" is missing, not a list/],
        'data is an object': [() => ({ st: 0, code: 0, msg: 'success', data: {}, total: 0 }), /"data" is an object, not a list/],
        'data is null': [() => ({ st: 0, code: 0, msg: 'success', data: null, total: 0 }), /"data" is null, not a list/],
        'no total': [(rows) => ({ st: 0, code: 0, msg: 'success', data: rows }), /"total" is missing/],
        'a total that is not a count': [(rows) => listAnswer(rows, { total: 'many' }), /"total" is a string \("many"\)/],
        'a negative total': [(rows) => listAnswer(rows, { total: -1 }), /"total" is a number \(-1\)/],
        'fewer rows than the total': [(rows) => listAnswer(rows, { total: 700 }), /reports a total of 700: the read is incomplete/],
        'more rows than the total': [(rows) => listAnswer(rows, { total: 1 }), /lists 2 product\(s\) but reports a total of only 1/],
        'a row without an id': [() => listAnswer([{ name: 'x', skus: [] }]), /row 0 of "data" has no product_id/],
        'a null row': [() => ({ st: 0, code: 0, msg: 'success', data: [null], total: 1 }), /row 0 of "data" has no product_id/],
        'an empty row': [() => ({ st: 0, code: 0, msg: 'success', data: [{}], total: 1 }), /row 0 of "data" has no product_id/],
        'a product id that is a JSON number': [() => listAnswer([productRow(Number(P1))]), /product_id is a number, not a digit string/],
        'a product id that is not digits': [() => listAnswer([productRow('abc')]), /product_id is a string, not a digit string/],
        'a product listed twice': [() => listAnswer([twoSkus(), twoSkus()]), /lists product 2000000000000000201 more than once/],
        'no skus (not the need_sku scene)': [() => listAnswer([{ product_id: P1, name: 'x', stock_num: 1 }]), /"skus" is missing, not a list/],
        'skus is null': [() => listAnswer([twoSkus({ skus: null })]), /"skus" is null, not a list/],
        'skus is an object': [() => listAnswer([twoSkus({ skus: {} })]), /"skus" is an object, not a list/],
        'a null sku': [() => listAnswer([twoSkus({ skus: [null] })]), /skus\[0\] is null, not an object/],
        'a sku without an id': [() => withSku({ stock_num: 5 }), /skus\[0\] has no usable "id"/],
        'a sku id that is a fraction': [() => withSku({ id: 1.5, stock_num: 5 }), /has no usable "id"/],
        'a sku id above 2^53 as a number': [() => withSku({ id: 9007199254740993, stock_num: 5 }), /has no usable "id"/],
        'a sku id that is text but not digits': [() => withSku({ id: 'abc', stock_num: 5 }), /has no usable "id"/],
        'a sku without stock_num': [() => withSku({ id: S11 }), /"stock_num" is missing, not a whole number/],
        'a stock_num that is text': [() => withSku({ id: S11, stock_num: '5' }), /"stock_num" is a string, not a whole number/],
        'a stock_num that is a fraction': [() => withSku({ id: S11, stock_num: 5.5 }), /"stock_num" is a number, not a whole number/],
        'a null stock_num': [() => withSku({ id: S11, stock_num: null }), /"stock_num" is null, not a whole number/],
        'sell_properties that is an object': [() => withSku({ id: S11, stock_num: 5, sell_properties: {} }), /"sell_properties" is an object, not a list/],
        'a sell_property that is null': [() => withSku({ id: S11, stock_num: 5, sell_properties: [null] }), /sell_properties\[0\] is null, not an object/],
        'a value_name that is a number': [() => withSku({ id: S11, stock_num: 5, sell_properties: [{ value_name: 7 }] }), /value_name is a number, not text/],
        'a spec detail id that is a boolean': [() => withSku({ id: S11, stock_num: 5, sell_properties: [{ value_name: 'A', value_spec_detail_id: true }] }), /value_spec_detail_id is a boolean/],
        'a spec detail id that is an object': [() => withSku({ id: S11, stock_num: 5, sell_properties: [{ value_name: 'A', value_spec_detail_id: {} }] }), /value_spec_detail_id is an object/],
        'a sku listed twice': [() => listAnswer([twoSkus({ skus: [{ id: S11, stock_num: 1 }, { id: S11, stock_num: 2 }] })]), /lists SKU 1734000000000011 more than once/],
        'a sku under two products': [() => listAnswer([twoSkus(), productRow(P2, { skus: [{ id: S11, stock_num: 1 }] })]), /SKU 1734000000000011 appears under two products/],
        'a name that is a number': [() => listAnswer([twoSkus({ name: 7 })]), /"name" is a number, not text/],
        'a product stock_num that is text': [() => listAnswer([twoSkus({ stock_num: '12' })]), /"stock_num" is a string, not a whole number/],
        'a filter that was not honoured (products, but not the ones asked for)': [() => listAnswer([productRow(P3, { skus: [] })], { total: 1 }), /not one of the 2 asked for; the id_name_code filter may not have been honoured/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const p = listPlatform(PRODUCTS, { answer });
        const r = await runCli(['fxg', 'sku-list', '--product-id', `${P1},${P2}`], p, COMMANDS);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: no result is printed for an answer that is not understood`);
        closedAll(p);
    }
    // --raw checks the shape too
    const p = listPlatform(PRODUCTS, { answer: () => ({ st: 0, code: 0, msg: 'success', data: {}, total: 0 }) });
    const raw = await runCli(['fxg', 'sku-list', '--product-id', P1, '--raw'], p, COMMANDS);
    assert.equal(raw.code, 1);
    assert.match(raw.err, /\[SCHEMA_MISMATCH\]/);
});

test('the platform\'s own error passes through with its code and words (exit 1); a login answer is 77; a wall is 76 — each with the transport closed', async () => {
    const refused = listPlatform(PRODUCTS, { answer: () => ({ st: 500, code: 500, msg: '商品查询失败' }) });
    const r = await runCli(['fxg', 'sku-list', '--product-id', P1], refused, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 500.*商品查询失败/);
    closedAll(refused);
    const login = makePlatform(({ url }) => answered(url.href, LOGIN_ANSWER));
    const l = await runCli(['fxg', 'sku-list', '--product-id', P1], login, COMMANDS);
    assert.equal(l.code, 77);
    closedAll(login);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    const w = await runCli(['fxg', 'sku-list', '--product-id', P1], wall, COMMANDS);
    assert.equal(w.code, 76);
    closedAll(wall);
    assert.equal(wall.requests.length, 1, 'nothing after the wall');
});

test('usage errors come before anything is opened or sent (and before a transport is made): no ids, bad ids, too many, a repeated id, prototype keys, unknown flags', async () => {
    const tooMany = Array.from({ length: MAX_PRODUCTS + 1 }, (_, i) => `50000000000000001${String(i).padStart(2, '0')}`).join(',');
    const cases = [
        [], ['--product-id', ''], ['--product-id', 'abc'], ['--product-id', '007'], ['--product-id', '0'], ['--product-id', `${P1},${P1}`], ['--product-id', tooMany],
        ['--product-id', 'constructor'], ['--product-id', '__proto__'], ['--product-id', 'toString'], ['--product-id', `${P1},`.repeat(0)],
        ['--product-id', P1, '--bogus'], ['--product-id', P1, '--session-file', '/x'], ['--product-id', P1, '--transport', 'ftp'],
    ];
    for (const argv of cases) {
        const p = listPlatform();
        const r = await runCli(['fxg', 'sku-list', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 100)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 100));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 100)}`);
    }
    // the ceiling itself is fine
    const ids = Array.from({ length: MAX_PRODUCTS }, (_, i) => `50000000000000002${String(i).padStart(2, '0')}`);
    const ok = listPlatform(new Map());
    const r = await runCli(['fxg', 'sku-list', '--product-id', ids.join(',')], ok, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.requests.length, 1);
});

test('parseSkuRows: SKU ids keep the type the platform sent (the page sends them back as they are), an unsafe spec-detail number is flagged, nothing is coerced', () => {
    const { products, skuOwner } = parseSkuRows(listAnswer([PRODUCTS.get(P1)]), [P1]);
    const p = products.get(P1);
    assert.deepEqual(p.skus.map((s) => [s.skuId, s.skuIdRaw]), [[S11, S11], [String(S12), S12]]);
    assert.deepEqual(p.skus[0].specDetailIds, ['7100000000000001', '7100000000000002'], 'a number and a string, both as text — the page\'s toString()');
    assert.deepEqual(skuOwner.get(S11), P1);
    assert.equal(p.skus.some((s) => s.specUnsafe), false);
    // an id above 2^53 as a number cannot be exact: flagged, not refused (the command that writes blocks the SKU)
    const unsafe = parseSkuRows(listAnswer([productRow(P1, { skus: [{ id: S11, stock_num: 1, sell_properties: [{ value_name: 'A', value_spec_detail_id: 9007199254740993 }] }] })]), [P1]);
    assert.equal(unsafe.products.get(P1).skus[0].specUnsafe, true);
    // a SKU without specs: empty name and empty id list, exactly what the page sends for it
    const bare = parseSkuRows(listAnswer([productRow(P2, { skus: [{ id: S21, stock_num: 3 }] })]), [P2]).products.get(P2).skus[0];
    assert.deepEqual([bare.name, bare.specDetailIds], ['', []]);
    // a spec value with no name or no id: the page's join / toString give ''
    const holes = parseSkuRows(listAnswer([productRow(P2, { skus: [{ id: S21, stock_num: 3, sell_properties: [{ value_spec_detail_id: 5 }, { value_name: 'X' }] }] })]), [P2]).products.get(P2).skus[0];
    assert.deepEqual([holes.name, holes.specDetailIds], ['/X', ['5', '']]);
    // stock 0 is a real zero, never null; a negative count is data
    const zero = parseSkuRows(listAnswer([productRow(P2, { skus: [{ id: S21, stock_num: 0 }, { id: '1734000000000022', stock_num: -4 }] })]), [P2]).products.get(P2).skus;
    assert.deepEqual(zero.map((s) => s.stockNum), [0, -4]);
    assert.equal(skuListRow(P2, null).found, false);
});

test('readJsonWithLogId: the value of the x-tt-logid header when the transport result carries it (a string), else null — and the read itself is readJson\'s, unchanged', async () => {
    const site = SITES.fxg;
    const request = skuListRequest(site, [P1]);
    const body = JSON.stringify(listAnswer([PRODUCTS.get(P1)]));
    const t = (extra) => ({ kind: 'page', request: async () => ({ sent: true, status: 200, text: body, responseURL: request.url, headerNames: ['content-type'], ...extra }) });
    assert.equal((await readJsonWithLogId(t({ logId: 'LOG-1' }), site, request, { what: 'x' })).logId, 'LOG-1');
    assert.equal((await readJsonWithLogId(t({}), site, request, { what: 'x' })).logId, null);
    for (const bad of ['', 7, null, {}, ['LOG']]) assert.equal((await readJsonWithLogId(t({ logId: bad }), site, request, { what: 'x' })).logId, null, JSON.stringify(bad));
    const out = await readJsonWithLogId(t({ logId: 'L' }), site, request, { what: 'x' });
    assert.deepEqual(out.json.data, [PRODUCTS.get(P1)]);
    // a failure is readJson's failure: the wrapper swallows nothing
    const login = { kind: 'page', request: async () => ({ sent: true, status: 200, text: JSON.stringify(LOGIN_ANSWER), responseURL: request.url, headerNames: [], logId: 'L' }) };
    await assert.rejects(readJsonWithLogId(login, site, request, { what: 'x' }), (e) => e.exitCode === 77);
    const seen = [];
    const counted = { kind: 'page', request: async (req, o) => { seen.push(o); return { sent: true, status: 200, text: body, responseURL: req.url, headerNames: [] }; } };
    await readJsonWithLogId(counted, site, request, { what: 'x' });
    assert.deepEqual(seen, [{ timeoutMs: 30000 }], 'the options readJson gives its transport are handed on');
});

test('reqTokenOf: the page keeps "<ts>-<logid>-<path>-<status>" and reads the second piece of a split on "-", so the token is the logId up to its first "-" (and none when there is nothing, or nothing before it)', () => {
    assert.equal(reqTokenOf('2026092900ABCDEF'), '2026092900ABCDEF', 'no "-": the whole value');
    assert.equal(reqTokenOf('AB12-CD34'), 'AB12');
    assert.equal(reqTokenOf('AB12-CD34-EF56'), 'AB12');
    assert.equal(reqTokenOf('A-'), 'A');
    for (const none of [null, undefined, '', '-', '-x', 7, {}, ['A'], true]) assert.equal(reqTokenOf(none), null, JSON.stringify(none));
});

test('readSkuRows takes 1 to 20 products; its result carries the logId of ITS list answer', async () => {
    const p = listPlatform(PRODUCTS, { logId: 'LOG-LIST-7' });
    const t = p.transport();
    try {
        const read = await readSkuRows(t, SITES.fxg, [P1, P2]);
        assert.equal(read.logId, 'LOG-LIST-7');
        assert.deepEqual([...read.products.keys()], [P1, P2]);
        assert.equal(read.skuOwner.get(S21), P2);
        await assert.rejects(readSkuRows(t, SITES.fxg, []), /names 1 to 20 products/);
        await assert.rejects(readSkuRows(t, SITES.fxg, Array.from({ length: 21 }, (_, i) => String(i + 1))), /names 1 to 20 products/);
        assert.equal(p.requests.length, 1, 'a call outside the contract sends nothing');
    } finally { t.close(); }
    closedAll(p);
    // no logId in the result: null, and the rows are still read
    const q = listPlatform(PRODUCTS, { logId: null });
    const t2 = q.transport();
    try { assert.equal((await readSkuRows(t2, SITES.fxg, [P1])).logId, null); } finally { t2.close(); }
});

test('over HTTP: the same request through fetch (with the session\'s cookies), the same projection — and a 200 with a 0-byte body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(({ url }) => listAnswer((url.searchParams.get('id_name_code') ?? '').split(',').filter((id) => PRODUCTS.has(id)).map((id) => PRODUCTS.get(id))));
    const r = await httpRun(['fxg', 'sku-list', '--product-id', `${P1},${P3}`, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(fetch.calls[0].url, `https://fxg.jinritemai.com/product/tproduct/list?id_name_code=${P1}%2C${P3}&search_scene=batch_modify_stock&page=0&pageSize=100&need_sku=1&appid=1&_bid=ffa_goods`);
    assert.equal(fetch.calls[0].headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
    assert.deepEqual(r.json().rows.map((x) => [x.productId, x.found]), [[P1, true], [P3, false]]);
    assert.equal(r.json().transport.kind, 'http');
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['fxg', 'sku-list', '--product-id', P1, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'never retried');
});

test('help: says what it is, the request it copies, the evidence grade and that a missing product is not "no stock"', () => {
    assert.match(skuList.help.split('\n')[0], /^dy fxg sku-list — .* \(read only\)$/);
    const text = skuList.help.replace(/\s+/g, ' ');
    for (const word of ['search_scene=batch_modify_stock', 'need_sku=1', 'id_name_code', 'at most 20', 'Evidence grade B', 'found:false', 'NOT "no stock"', 'The HTTP form is unverified']) {
        assert.ok(text.includes(word), word);
    }
});
