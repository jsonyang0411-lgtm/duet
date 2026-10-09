import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as skuPrices from '../src/commands/fxg/sku-prices.mjs';
import { MAX_PRODUCTS, parsePreviewDetail, previewDetailRequest } from '../src/commands/fxg/sku-prices.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-write-helpers.mjs';

// fxg sku-prices: the SKU-level price read (GET /product/tproduct/previewDetail, one request per product). Run through the real dispatch by the io.commands
// hook (a fake DevTools connection behind the real PageTransport), and once over HTTP through an injected fetch. The answer shape is the one the pages' code
// reads (no capture holds an answer of this endpoint); every id, name and number here is made up.

const COMMANDS = { fxg: { 'sku-prices': skuPrices } };
const P1 = '2000000000000000201';
const P2 = '2000000000000000202';
const P3 = '2000000000000000203';
const S11 = '1734000000000011';
const S12 = 1734000000000012; // a JSON number
const S21 = '1734000000000021';

const PREVIEWS = new Map([
    [P1, { product_id: P1, name: '测试商品甲', pic: [], spec_prices: [
        { id: S11, price: 1990, stock_num: 5, sell_properties: [{ value_name: '红色' }, { value_name: 'M' }] },
        { id: S12, price: 2090, stock_num: 7, sell_properties: [{ value_name: '蓝色' }, { value_name: 'L' }] },
    ] }],
    [P2, { product_id: P2, name: '测试商品乙', spec_prices: [{ id: S21, price: 5, stock_num: 3 }] }],
]);
const previewAnswer = (data, extra = {}) => ({ code: 0, msg: 'success', data, ...extra });

function previewPlatform(previews = PREVIEWS, { answer = (data) => previewAnswer(data) } = {}) {
    return makePlatform(({ url }) => {
        if (url.pathname !== '/product/tproduct/previewDetail') return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        const id = url.searchParams.get('product_id');
        if (!previews.has(id)) return answered(url.href, { code: 10001, msg: '商品不存在' });
        return answered(url.href, answer(previews.get(id), url));
    });
}
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');

test('the fixture tells its fields apart: distinct SKU ids, prices and stocks (none equal to another field), and both id types', () => {
    const skus = [...PREVIEWS.values()].flatMap((p) => p.spec_prices);
    for (const key of ['id', 'price', 'stock_num']) assert.equal(new Set(skus.map((s) => s[key])).size, skus.length, key);
    for (const s of skus) assert.notEqual(s.price, s.stock_num);
    assert.deepEqual(new Set(skus.map((s) => typeof s.id)), new Set(['string', 'number']));
});

test('request fidelity: one GET per product, exactly the call the 库存管理 SKU picker makes (product_id only, the order app\'s common fields appid / _bid ffa_order / aid); --online-data is the OTHER real call, the 商品管理 page\'s (online_data=1, the goods app\'s appid / _bid ffa_goods) — never a mixture — and nothing the page SDK adds', async () => {
    const p = previewPlatform();
    const r = await runCli(['fxg', 'sku-prices', '--product-id', `${P1},${P2}`], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 2);
    assert.deepEqual(p.requests.map((x) => [x.method, x.body, x.url]), [
        ['GET', null, `https://fxg.jinritemai.com/product/tproduct/previewDetail?product_id=${P1}&appid=1&_bid=ffa_order&aid=4272`],
        ['GET', null, `https://fxg.jinritemai.com/product/tproduct/previewDetail?product_id=${P2}&appid=1&_bid=ffa_order&aid=4272`],
    ]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(new URL(p.requests[0].url).searchParams.has(added), false, added);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request', 'request'], 'reads');
    assert.equal(r.json().onlineData, false);
    closedAll(p);
    const online = previewPlatform();
    const o = await runCli(['fxg', 'sku-prices', '--product-id', P1, '--online-data'], online, COMMANDS);
    assert.equal(o.code, 0, o.err);
    assert.equal(online.requests[0].url, `https://fxg.jinritemai.com/product/tproduct/previewDetail?product_id=${P1}&online_data=1&appid=1&_bid=ffa_goods`);
    assert.equal(o.json().onlineData, true);
    assert.equal(previewDetailRequest(SITES.fxg, P3).url, `https://fxg.jinritemai.com/product/tproduct/previewDetail?product_id=${P3}&appid=1&_bid=ffa_order&aid=4272`);
    assert.equal(previewDetailRequest(SITES.fxg, P3, { onlineData: true }).url, `https://fxg.jinritemai.com/product/tproduct/previewDetail?product_id=${P3}&online_data=1&appid=1&_bid=ffa_goods`);
    // neither variant borrows the other app's fields
    assert.doesNotMatch(previewDetailRequest(SITES.fxg, P3).url, /ffa_goods|online_data/);
    assert.doesNotMatch(previewDetailRequest(SITES.fxg, P3, { onlineData: true }).url, /ffa_order|aid=/);
});

test('projection: per product in the order asked — SKU id, spec name, the platform\'s price, that price in yuan, the stock — and nothing else of the answer', async () => {
    const p = previewPlatform();
    const r = await runCli(['fxg', 'sku-prices', '--product-id', `${P2},${P1}`], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [
        { productId: P2, skus: [{ skuId: S21, name: '', price: 5, priceYuan: '0.05', stockNum: 3 }] },
        { productId: P1, skus: [
            { skuId: S11, name: '红色/M', price: 1990, priceYuan: '19.90', stockNum: 5 },
            { skuId: String(S12), name: '蓝色/L', price: 2090, priceYuan: '20.90', stockNum: 7 },
        ] },
    ]);
    assert.equal(r.json().requested, 2);
    assert.doesNotMatch(r.out, /测试商品|pic/, 'no product title and no other field of the preview in the projection');
    assert.equal(r.json().transport.platformRequests, 2);
    closedAll(p);
});

test('--raw keeps the platform\'s whole answer data (the shape is checked all the same)', async () => {
    const p = previewPlatform();
    const r = await runCli(['fxg', 'sku-prices', '--product-id', P1, '--raw'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [{ productId: P1, data: PREVIEWS.get(P1) }]);
    closedAll(p);
    const bad = previewPlatform(PREVIEWS, { answer: () => previewAnswer({ spec_prices: {} }) });
    const b = await runCli(['fxg', 'sku-prices', '--product-id', P1, '--raw'], bad, COMMANDS);
    assert.equal(b.code, 1);
    assert.match(b.err, /\[SCHEMA_MISMATCH\]/);
});

test('a product with no SKUs (an empty spec_prices) is an empty list, not an error — and a price of 0 fen is a real 0.00', async () => {
    const previews = new Map([[P1, { product_id: P1, spec_prices: [] }], [P2, { product_id: P2, spec_prices: [{ id: S21, price: 0, stock_num: 0 }] }]]);
    const r = await runCli(['fxg', 'sku-prices', '--product-id', `${P1},${P2}`], previewPlatform(previews), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [{ productId: P1, skus: [] }, { productId: P2, skus: [{ skuId: S21, name: '', price: 0, priceYuan: '0.00', stockNum: 0 }] }]);
});

test('an answer that does not fit the contract is SCHEMA_MISMATCH (exit 1) — a changed answer is never read as "no SKUs" or "no price"', async () => {
    const withSku = (sku) => previewAnswer({ product_id: P1, spec_prices: [sku] });
    const ok = { id: S11, price: 1990, stock_num: 5 };
    const cases = {
        'no data': [{ code: 0, msg: 'success' }, /"data" is missing, not an object/],
        'data is a list': [previewAnswer([]), /"data" is a list, not an object/],
        'data is null': [previewAnswer(null), /"data" is null, not an object/],
        'no spec_prices': [previewAnswer({ product_id: P1 }), /"data.spec_prices" is missing, not a list/],
        'spec_prices is an object': [previewAnswer({ spec_prices: {} }), /"data.spec_prices" is an object, not a list/],
        'spec_prices is null': [previewAnswer({ spec_prices: null }), /"data.spec_prices" is null, not a list/],
        'the answer of another product': [previewAnswer({ product_id: P3, spec_prices: [] }), /another product than the one asked for/],
        'a null sku': [previewAnswer({ spec_prices: [null] }), /spec_prices\[0\] is null, not an object/],
        'an empty sku': [previewAnswer({ spec_prices: [{}] }), /no usable "id"/],
        'a sku without an id': [withSku({ price: 1990, stock_num: 5 }), /no usable "id"/],
        'a sku id that is a fraction': [withSku({ ...ok, id: 1.5 }), /no usable "id"/],
        'a sku id above 2^53 as a number': [withSku({ ...ok, id: 9007199254740993 }), /no usable "id"/],
        'a sku id that is not digits': [withSku({ ...ok, id: 'abc' }), /no usable "id"/],
        'a sku without a price': [withSku({ id: S11, stock_num: 5 }), /"price" is missing, not a whole number of fen/],
        'a price that is text': [withSku({ ...ok, price: '1990' }), /"price" is a string, not a whole number of fen/],
        'a price that is a fraction': [withSku({ ...ok, price: 19.9 }), /"price" is a number \(19\.9\), not a whole number of fen/],
        'a negative price': [withSku({ ...ok, price: -1 }), /"price" is a number \(-1\)/],
        'a null price': [withSku({ ...ok, price: null }), /"price" is null/],
        'a sku without stock_num': [withSku({ id: S11, price: 1990 }), /"stock_num" is missing, not a whole number/],
        'a stock_num that is text': [withSku({ ...ok, stock_num: '5' }), /"stock_num" is a string/],
        'a stock_num that is a fraction': [withSku({ ...ok, stock_num: 5.5 }), /"stock_num" is a number/],
        'sell_properties that is an object': [withSku({ ...ok, sell_properties: {} }), /"sell_properties" is an object, not a list/],
        'a sell_property that is null': [withSku({ ...ok, sell_properties: [null] }), /sell_properties\[0\] is null, not an object/],
        'a value_name that is a number': [withSku({ ...ok, sell_properties: [{ value_name: 7 }] }), /value_name is a number, not text/],
        'a sku listed twice': [previewAnswer({ spec_prices: [ok, ok] }), /SKU 1734000000000011 is listed more than once/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const p = previewPlatform(PREVIEWS, { answer: () => answer });
        const r = await runCli(['fxg', 'sku-prices', '--product-id', P1], p, COMMANDS);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: no result is printed for an answer that is not understood`);
        closedAll(p);
    }
});

test('the platform\'s own error passes through with its code and words (exit 1); a login answer is 77; a wall is 76 — each with the transport closed', async () => {
    const p = previewPlatform();
    const r = await runCli(['fxg', 'sku-prices', '--product-id', P3], p, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 10001.*商品不存在/);
    closedAll(p);
    const login = makePlatform(({ url }) => answered(url.href, LOGIN_ANSWER));
    const l = await runCli(['fxg', 'sku-prices', '--product-id', P1], login, COMMANDS);
    assert.equal(l.code, 77);
    closedAll(login);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    const w = await runCli(['fxg', 'sku-prices', '--product-id', P1], wall, COMMANDS);
    assert.equal(w.code, 76);
    closedAll(wall);
});

test('the reads are made a few at a time: twenty products, at most four requests in flight; a wall on the way stops the rest', async () => {
    const ids = Array.from({ length: MAX_PRODUCTS }, (_, i) => `20000000000000004${String(i).padStart(2, '0')}`);
    let inFlight = 0;
    let peak = 0;
    const p = makePlatform(async ({ url }) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 3));
        try { return answered(url.href, previewAnswer({ product_id: url.searchParams.get('product_id'), spec_prices: [] })); } finally { inFlight -= 1; }
    });
    const r = await runCli(['fxg', 'sku-prices', '--product-id', ids.join(',')], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().rows.length, 20);
    assert.equal(p.requests.length, 20);
    assert.ok(peak >= 2 && peak <= 4, `reads overlapped, but never more than four at a time (peak ${peak})`);
    closedAll(p);
    let n = 0;
    const walled = makePlatform(({ url }) => { n += 1; return n === 2 ? answered(url.href, {}, { status: 429 }) : answered(url.href, previewAnswer({ product_id: url.searchParams.get('product_id'), spec_prices: [] })); });
    const w = await runCli(['fxg', 'sku-prices', '--product-id', ids.join(',')], walled, COMMANDS);
    assert.equal(w.code, 76);
    assert.ok(walled.requests.length <= 5, `no new read is started after the wall (${walled.requests.length})`);
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const tooMany = Array.from({ length: MAX_PRODUCTS + 1 }, (_, i) => `50000000000000001${String(i).padStart(2, '0')}`).join(',');
    const cases = [
        [], ['--product-id', ''], ['--product-id', 'abc'], ['--product-id', '007'], ['--product-id', `${P1},${P1}`], ['--product-id', tooMany],
        ['--product-id', 'constructor'], ['--product-id', '__proto__'], ['--product-id', 'toString'],
        ['--product-id', P1, '--online-data=maybe'], ['--product-id', P1, '--bogus'], ['--product-id', P1, '--session-file', '/x'],
    ];
    for (const argv of cases) {
        const p = previewPlatform();
        const r = await runCli(['fxg', 'sku-prices', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 100)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 100));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 100)}`);
    }
});

test('parsePreviewDetail: SKU ids keep their digits whatever the type, a missing spec name or property list is empty text, and the yuan is exact', () => {
    const { skus } = parsePreviewDetail(previewAnswer(PREVIEWS.get(P1)), P1);
    assert.deepEqual(skus.map((s) => s.skuId), [S11, String(S12)]);
    const bare = parsePreviewDetail(previewAnswer({ spec_prices: [{ id: S21, price: 123456789, stock_num: 1, sell_properties: [{}, { value_name: 'X' }, { value_name: null }] }] }), P2).skus[0];
    assert.deepEqual([bare.name, bare.price, bare.priceYuan], ['/X/', 123456789, '1234567.89']);
    assert.equal(parsePreviewDetail(previewAnswer({ spec_prices: [{ id: S21, price: 1, stock_num: -2, sell_properties: null }] }), P2).skus[0].stockNum, -2, 'a negative count is data');
    // a product_id in the answer that is not text is not checked (a number above 2^53 could not be compared exactly)
    assert.equal(parsePreviewDetail(previewAnswer({ product_id: 2000000000000000300, spec_prices: [] }), P2).skus.length, 0);
});

test('over HTTP: the same request through fetch (with the session\'s cookies), the same projection — and a 200 with a 0-byte body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(({ url }) => previewAnswer(PREVIEWS.get(url.searchParams.get('product_id'))));
    const r = await httpRun(['fxg', 'sku-prices', '--product-id', P1, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(fetch.calls[0].url, `https://fxg.jinritemai.com/product/tproduct/previewDetail?product_id=${P1}&appid=1&_bid=ffa_order&aid=4272`);
    assert.equal(fetch.calls[0].headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
    assert.equal(r.json().rows[0].skus.length, 2);
    assert.equal(r.json().transport.kind, 'http');
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['fxg', 'sku-prices', '--product-id', P1, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'never retried');
});

test('help: says what it is, the endpoint, the unit and its evidence, that online_data is unexplained, and that the HTTP form is unverified', () => {
    assert.match(skuPrices.help.split('\n')[0], /^dy fxg sku-prices — .* \(read only\)$/);
    const text = skuPrices.help.replace(/\s+/g, ' ');
    for (const word of ['GET /product/tproduct/previewDetail', 'FEN according to the pages\' code', 'priceYuan', '--online-data', 'not established', 'Evidence grade B', 'The HTTP form is unverified',
        'the 库存管理 page\'s SKU picker', 'the 商品管理 page', '_bid ffa_order', '_bid ffa_goods']) {
        assert.ok(text.includes(word), word);
    }
});
