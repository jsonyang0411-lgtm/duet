import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as homeProducts from '../src/commands/buyin/home-products.mjs';
import { COMMON_FAILURES, assertNothingStarted, envelope, fakeTransport, flat, keys, p, run } from './buyin-w4-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// `buyin home-products`: the home page's product card. The fake platform answers the captured shape (2026-09-28: eight counts, three products, no tab); a tab with
// products is the page code's shape (never seen). Every value is made up.

const NAME = 'home-products';
const productId = (n) => `1000000000000${String(n).padStart(6, '0')}`;
const counts = (over = {}) => ({
    total_cnt: 81, not_in_alli_cnt: 12, alliance_cnt: 69, hot_cnt: 2, high_price_cnt: 3, high_price_warning_cnt: 1, chance_cnt: 4, flow_product_cnt: 5, ...over,
});
const product = (n, over = {}) => ({ product_id: productId(n), title: `测试商品${n}`, cover: `https://example.invalid/${n}.jpg`, first_cid: '20000', pay_amount: '1.2万', cos_range: '10%-20%', ...over });
const data = (over = {}) => ({ product_cnt: counts(), product_list: [product(1), product(2), product(3)], tab_list: [], ...over });
const answer = (over) => envelope(data(over), { total: 0 });
const go = (argv, fake, extra) => run(NAME, homeProducts, argv, fake, extra);

test('home-products: one GET of getFrontPageProductInfo with no query', async () => {
    const fake = fakeTransport(() => answer());
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(p(fake.sent[0]), '/api/frontpage/getFrontPageProductInfo');
    assert.deepEqual(keys(fake.sent[0]), []);
});

test('home-products: the eight counts under their names, the 7-day top products and the page\'s labels', async () => {
    const r = await go([], fakeTransport(() => answer()));
    assert.equal(r.code, 0, r.err);
    const out = r.json();
    assert.deepEqual(out.counts, {
        total: 81, notInAlliance: 12, outOfStockBestSellers: 2, opportunity: 4, inAlliance: 69, shouldAdvertise: 5, highPriceWarning: 1, toReprice: 3,
    });
    assert.equal(out.rank7d.length, 3);
    assert.deepEqual(out.rank7d[0], { productId: productId(1), title: '测试商品1', cover: 'https://example.invalid/1.jpg', firstCid: '20000', payAmount: '1.2万', cosRange: '10%-20%' });
    assert.deepEqual(out.tabs, []);
    assert.equal(out.labels.total, '抖店商品');
    assert.equal(out.labels.notInAlliance, '待推广商品');
    // fewer than three products are reported as they are (the page pads its card with placeholders; this command does not)
    const one = await go([], fakeTransport(() => answer({ product_list: [product(9)] })));
    assert.equal(one.json().rank7d.length, 1);
    assert.equal((await go([], fakeTransport(() => answer({ product_list: [] })))).json().rank7d.length, 0);
});

// a tab product as the card reads it (page code only): title, cover, tag, cut_price, price, product_id, type, exposure_num
const tabProduct = (n, over = {}) => ({ product_id: productId(n), title: `测试商品${n}`, cover: `https://example.invalid/${n}.jpg`, tag: '测试标签', cut_price: '8.80', price: '9.90', type: 1, exposure_num: '1200', ...over });

test('home-products: tabs (page code only) — a tab type with its name, its total, the product ids and the products as the card reads them', async () => {
    const tabs = [{ tab_type: 3, total: 1, pids: [productId(4)], product_list: [tabProduct(4)] }, { tab_type: 9 }];
    const r = await go([], fakeTransport(() => answer({ tab_list: tabs })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().tabs[0], {
        tabType: 3, tabName: 'HighPriceWarning', total: 1, productIds: [productId(4)],
        products: [{ productId: productId(4), title: '测试商品4', cover: 'https://example.invalid/4.jpg', tag: '测试标签', price: '9.90', cutPrice: '8.80', type: 1, exposureNum: '1200' }],
    });
    assert.deepEqual(r.json().tabs[1], { tabType: 9, tabName: null, total: null, productIds: null, products: null });
    // the names of the page's three tab types
    const named = await go([], fakeTransport(() => answer({ tab_list: [{ tab_type: 1 }, { tab_type: 2 }] })));
    assert.deepEqual(named.json().tabs.map((t) => t.tabName), ['PriceCut', 'PublishProduct']);
});

test('home-products: --raw returns the whole answer, and checks it first', async () => {
    const body = answer();
    const r = await go(['--raw'], fakeTransport(() => body));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, body);
    const bad = await go(['--raw'], fakeTransport(() => answer({ product_cnt: null })));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH/);
});

test('home-products: a missing or retyped count, a product without its id or a changed shape is SCHEMA_MISMATCH — a missing count is never a zero', async () => {
    const bad = {
        'no data': { st: 0, code: 0, msg: '' },
        'no product_cnt': answer({ product_cnt: undefined }),
        'product_cnt a list': answer({ product_cnt: [1] }),
        ...Object.fromEntries(Object.keys(counts()).map((k) => [`no ${k}`, answer({ product_cnt: counts({ [k]: undefined }) })])),
        'a count as a text': answer({ product_cnt: counts({ alliance_cnt: '69' }) }),
        'a negative count': answer({ product_cnt: counts({ hot_cnt: -1 }) }),
        'a fractional count': answer({ product_cnt: counts({ chance_cnt: 1.5 }) }),
        'no product_list': answer({ product_list: undefined }),
        'a product without its id': answer({ product_list: [product(1, { product_id: undefined })] }),
        'a product id as a number': answer({ product_list: [product(1, { product_id: 1234 })] }),
        'a product id that is empty': answer({ product_list: [product(1, { product_id: '' })] }),
        'a tab product id that is empty': answer({ tab_list: [{ tab_type: 1, product_list: [tabProduct(1, { product_id: '' })] }] }),
        'a product that is a text': answer({ product_list: ['x'] }),
        'no tab_list': answer({ tab_list: undefined }),
        'a tab without a whole-number type': answer({ tab_list: [{ tab_type: '1' }] }),
        'a tab whose pids is not a list': answer({ tab_list: [{ tab_type: 1, pids: 'a,b' }] }),
        'a tab whose product_list is not a list': answer({ tab_list: [{ tab_type: 1, product_list: { a: 1 } }] }),
        'a tab whose total is a text': answer({ tab_list: [{ tab_type: 1, total: '3' }] }),
        'a tab whose total is negative': answer({ tab_list: [{ tab_type: 1, total: -1 }] }),
        'a tab product without its id': answer({ tab_list: [{ tab_type: 1, product_list: [{ title: 'x' }] }] }),
        'a tab product id as a number': answer({ tab_list: [{ tab_type: 1, product_list: [tabProduct(1, { product_id: 1234 })] }] }),
        'a tab product that is a text': answer({ tab_list: [{ tab_type: 1, product_list: ['x'] }] }),
    };
    for (const [label, body] of Object.entries(bad)) {
        const r = await go([], fakeTransport(() => body));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
    }
});

test('home-products: the platform\'s refusals, a login answer, a wall, an empty 200 and a body that is not JSON end the run with their own codes', async () => {
    for (const f of COMMON_FAILURES) {
        const fake = fakeTransport(() => f.answer());
        const r = await go([], fake);
        assert.equal(r.code, f.exit, f.label);
        assert.match(r.err, new RegExp(`\\[${f.code}\\]`), f.label);
        assert.equal(fake.sent.length, 1, `${f.label}: one request, no retry`);
    }
});

test('home-products: usage errors come before any transport', async () => {
    for (const argv of [['--limit', '3'], ['--window', '7d'], ['x']]) {
        const fake = fakeTransport(() => answer());
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assertNothingStarted(fake, argv.join(' '));
    }
});

test('home-products over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const commands = { buyin: { [NAME]: homeProducts } };
    const fetch = fakeFetch(() => answer());
    const ok = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch, extra: { commands } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(new URL(fetch.calls[0].url).pathname, '/api/frontpage/getFrontPageProductInfo');
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(blank.calls.length, 1);
});

test('home-products: the help says what was captured and what was not', () => {
    const h = flat(homeProducts.help);
    assert.match(h, /^dy buyin home-products — .* \(read only\)/);
    assert.match(h, /captured once/);
    assert.match(h, /Not verified/);
    assert.match(h, /a missing count/i);
});
