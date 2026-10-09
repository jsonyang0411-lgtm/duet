import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as productCounts from '../src/commands/fxg/product-counts.mjs';
import * as orderCounts from '../src/commands/fxg/order-counts.mjs';
import * as stockDiagnose from '../src/commands/fxg/stock-diagnose.mjs';
import { productCounts as shapeProductCounts, COUNTERS as PRODUCT_KEYS } from '../src/commands/fxg/product-counts.mjs';
import { orderCounts as shapeOrderCounts, COUNTERS as ORDER_KEYS } from '../src/commands/fxg/order-counts.mjs';
import { diagnoseRows, diagnoseTargets } from '../src/commands/fxg/stock-diagnose.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// fxg product-counts (and, further down, order-counts and stock-diagnose). The commands are run through the real
// dispatch by the io.commands hook, so they do not have to be registered in src/cli.mjs. The platform is a stand-in
// transport or fetch; every id, name and count here is made up.

const COMMANDS = { fxg: { 'product-counts': productCounts, 'order-counts': orderCounts, 'stock-diagnose': stockDiagnose } };

/** A transport that answers from a handler and records what was asked; `made` counts how often one was created, `closed` how often one was closed. */
function fakeTransport(handler) {
    const sent = [];
    const fake = {
        sent,
        made: 0,
        closed: 0,
        make: () => {
            fake.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { fake.closed += 1; },
            };
        },
    };
    return fake;
}

async function run(argv, fake) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {},
        makeTransport: fake?.make, commands: COMMANDS,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const untouched = () => fakeTransport(() => { throw new Error('a request was sent'); });

// ---------------------------------------------------------------------------------------------------------------
// fxg product-counts

const aggs = (data, extra = {}) => ({ errno: 0, st: 0, msg: '', code: 0, data, page: 0, total: 0, size: 0, ...extra });
const PRODUCT_COUNTS = { audit: 3, draft: 0, forbidden: 1, onsale: 12, sell_out_new: 2, unpass: 4, unpass_new: 5 };

test('product-counts: sends the page\'s one request (GET aggsProductCount, appid and _bid), projects the counters, a real zero stays 0', async () => {
    const fake = fakeTransport(() => aggs(PRODUCT_COUNTS));
    const r = await run(['fxg', 'product-counts'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    const url = new URL(req.url);
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(url.origin + url.pathname, 'https://fxg.jinritemai.com/product/tproduct/aggsProductCount');
    assert.deepEqual([...url.searchParams], [['appid', '1'], ['_bid', 'ffa_goods']]);
    for (const added of ['a_bogus', 'verifyFp', 'fp', '__token', '_lid', '_', 's', 'aid']) {
        assert.equal(url.searchParams.has(added), false, `${added} is added by the page or was never sent by it`);
    }
    const res = r.json();
    assert.deepEqual(res, { site: 'fxg', command: 'product-counts', counts: PRODUCT_COUNTS });
    assert.strictEqual(res.counts.draft, 0, 'a real zero is a zero, not null');
    assert.equal('missing' in res || 'otherKeys' in res, false);
});

test('product-counts: a counter the answer does not carry is null and listed; keys it was not built on are listed by name', async () => {
    const { unpass_new, ...partial } = PRODUCT_COUNTS;
    const r = await run(['fxg', 'product-counts'], fakeTransport(() => aggs({ ...partial, brand_new_tab: 7, nested: { a: 1 } })));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.counts.unpass_new, null, 'missing is null, never 0');
    assert.equal(res.counts.onsale, 12);
    assert.deepEqual(res.missing, ['unpass_new']);
    assert.deepEqual(res.otherKeys, ['brand_new_tab', 'nested']);
    assert.equal('brand_new_tab' in res.counts, false, 'an unknown key is not folded into the counters');
    assert.equal(Object.keys(res.counts).length, 7);
});

test('product-counts: an all-zero answer is real zeros (the platform counted none), not "no data"', async () => {
    const zeros = Object.fromEntries(Object.keys(PRODUCT_COUNTS).map((k) => [k, 0]));
    const r = await run(['fxg', 'product-counts'], fakeTransport(() => aggs(zeros)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().counts, zeros);
    assert.equal(r.json().missing, undefined);
});

test('product-counts: an answer of another shape is SCHEMA_MISMATCH, never zeros', async () => {
    const bad = [
        ['no data', { errno: 0, st: 0, msg: '', code: 0 }, /"data" is missing, not an object/],
        ['data null', aggs(null), /"data" is null, not an object/],
        ['data a list', aggs([]), /"data" is a list, not an object/],
        ['data a string', aggs('12'), /"data" is a string, not an object/],
        ['none of the counters', aggs({ something: 1 }), /none of the counters/],
        ['empty data', aggs({}), /none of the counters/],
        ['counter as a string', aggs({ ...PRODUCT_COUNTS, onsale: '12' }), /"data\.onsale" is string "12", not a count/],
        ['counter negative', aggs({ ...PRODUCT_COUNTS, audit: -1 }), /"data\.audit" is number -1, not a count/],
        ['counter fractional', aggs({ ...PRODUCT_COUNTS, draft: 1.5 }), /"data\.draft" is number 1\.5, not a count/],
        ['counter null', aggs({ ...PRODUCT_COUNTS, unpass: null }), /"data\.unpass" is null, not a count/],
        ['counter an object', aggs({ ...PRODUCT_COUNTS, forbidden: { n: 1 } }), /"data\.forbidden" is an object, not a count/],
        ['counter beyond 2^53', aggs({ ...PRODUCT_COUNTS, onsale: 2 ** 60 }), /"data\.onsale" is number .*, not a count/],
    ];
    for (const [name, answer, message] of bad) {
        const r = await run(['fxg', 'product-counts'], fakeTransport(() => answer));
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(r.err, message, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('product-counts: a platform business error keeps its code and words (exit 1); a login answer is exit 77', async () => {
    const refused = await run(['fxg', 'product-counts'], fakeTransport(() => ({ st: 0, code: 40001, msg: '系统繁忙，请稍后再试' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*code 40001 — 系统繁忙，请稍后再试/);
    const login = await run(['fxg', 'product-counts'], fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\]/);
    assert.match(login.err, /登录信息已失效/);
});

test('product-counts: --raw hands on the platform\'s whole answer untouched, still after the shape check', async () => {
    const answer = aggs({ ...PRODUCT_COUNTS, brand_new_tab: 7 }, { extra_top_level: { keep: 'me' } });
    const r = await run(['fxg', 'product-counts', '--raw'], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json(), { site: 'fxg', command: 'product-counts', response: answer });
    const bad = await run(['fxg', 'product-counts', '--raw'], fakeTransport(() => aggs({ onsale: 'x' })));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\]/);
});

test('product-counts: it has no paging or filter options; a usage error happens before a transport is made or a request sent', async () => {
    for (const argv of [['--page-size', '5'], ['--limit', '1'], ['--tab', 'onSale'], ['--nope'], ['extra-argument'], ['--transport', 'carrier-pigeon']]) {
        const fake = untouched();
        const r = await run(['fxg', 'product-counts', ...argv], fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(fake.made, 0, 'no transport (no browser) was made');
        assert.equal(fake.sent.length, 0);
        assert.equal(r.out, '');
    }
    const help = await run(['fxg', 'product-counts', '--help']);
    assert.equal(help.code, 0);
    assert.match(help.out, /^dy fxg product-counts — .*\(read only\)/);
    assert.match(help.out, /--transport <t>/);
    assert.match(help.out, /Not verified over\s+--transport http/);
    // Only onsale was ever matched to a list total: the help claims a unit for it alone, and says the equality is a live-read fact.
    assert.doesNotMatch(help.out, /each a number of products/);
    assert.match(help.out, /Only onsale is known to be a page tab and a number of products/);
    assert.match(help.out, /not stable across a day/);
});

test('product-counts over HTTP: the same request through fetch with the session\'s cookies; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => aggs(PRODUCT_COUNTS));
    const r = await httpRun(['fxg', 'product-counts', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    const call = fetch.calls[0];
    assert.equal(call.method, 'GET');
    assert.equal(call.body, undefined);
    assert.equal(call.url, 'https://fxg.jinritemai.com/product/tproduct/aggsProductCount?appid=1&_bid=ffa_goods');
    assert.match(call.headers.cookie, /sessionid=/);
    assert.deepEqual(r.json().counts, PRODUCT_COUNTS);
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().transport.platformRequests, 1);

    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const e = await httpRun(['fxg', 'product-counts', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(e.err, /--transport page/);
    assert.equal(e.out, '', 'an empty 200 is not printed as counters');
    assert.equal(empty.calls.length, 1, 'no retry');
});

// ---------------------------------------------------------------------------------------------------------------
// fxg order-counts

const TAB_COUNTS = {
    stock_up: 4, under_sure: 0, unpaid: 2, in_aftersale: 1, exp_ship: 3, ship_delay: 1, all: 40, on_delivery: 20, received: 9, closed: 6,
    handling: 0, have_aftersale: 5, ship_and_logistics_delay: 7, exp_ship_and_logistics: 2,
};
const BADGES = { unpaid: '2', warning: '0', stock_up: '4', sku_order_wait_settle: '99+', handling: '0' };
const SUB_TABS = {
    all: { closed: 6, gift_give_cnt: 0, on_delivery: 20, out_of_stock: 1, received: 9, stock_up: 4, unpaid: 2 },
    exp_ship: { cancel_type_3: 1, cancel_type_5: 0, change_addr: 0, urge_deliver: 2 },
};
const tabcnt = (data, extra = {}) => ({ errno: 0, st: 0, msg: '', code: 0, data, page: 0, total: 0, size: 0, total_page: 0, ...extra });
const FULL = () => tabcnt({ ...TAB_COUNTS, cnt_report: BADGES, sub_tab_count_map: SUB_TABS });

test('order-counts: sends the page\'s request (tab all, tabcnt_version v1, appid, _bid, aid) and projects counters, badges and sub-tabs', async () => {
    const fake = fakeTransport(() => FULL());
    const r = await run(['fxg', 'order-counts'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    const url = new URL(req.url);
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(url.origin + url.pathname, 'https://fxg.jinritemai.com/api/order/tabcnt');
    assert.deepEqual([...url.searchParams], [['tabcnt_version', 'v1'], ['tab', 'all'], ['appid', '1'], ['_bid', 'ffa_order'], ['aid', '4272']]);
    for (const added of ['a_bogus', 'verifyFp', 'fp', '__token', '_lid', '_', 's']) assert.equal(url.searchParams.has(added), false, added);
    const res = r.json();
    assert.deepEqual(res, {
        site: 'fxg', command: 'order-counts', request: { tab: 'all', tabcntVersion: 'v1' },
        counts: TAB_COUNTS, badges: BADGES, subTabs: SUB_TABS,
    });
    assert.strictEqual(res.counts.under_sure, 0, 'a real zero is a zero');
    assert.strictEqual(res.badges.sku_order_wait_settle, '99+', 'a capped badge stays the platform\'s text and is never parsed');
    assert.strictEqual(res.badges.unpaid, '2', 'badges are strings, not numbers');
    assert.equal('missing' in res || 'otherKeys' in res, false);
});

test('order-counts: absent parts are null and listed, present-but-empty parts are empty; keys it was not built on are listed by name', async () => {
    const { closed, ...partial } = TAB_COUNTS;
    const noBadges = await run(['fxg', 'order-counts'], fakeTransport(() => tabcnt({ ...partial, sub_tab_count_map: SUB_TABS, surprise: { a: 1 } })));
    assert.equal(noBadges.code, 0, noBadges.err);
    const a = noBadges.json();
    assert.equal(a.counts.closed, null, 'a missing counter is null, never 0');
    assert.equal(a.badges, null, 'a missing cnt_report is null, not an empty object');
    assert.deepEqual(a.subTabs, SUB_TABS);
    assert.deepEqual(a.missing, ['closed', 'cnt_report']);
    assert.deepEqual(a.otherKeys, ['surprise']);

    const zeros = Object.fromEntries(Object.keys(TAB_COUNTS).map((k) => [k, 0]));
    const empty = await run(['fxg', 'order-counts'], fakeTransport(() => tabcnt({ ...zeros, cnt_report: {}, sub_tab_count_map: {} })));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().counts, zeros);
    assert.deepEqual(empty.json().badges, {}, 'an answer that really carries no badges');
    assert.deepEqual(empty.json().subTabs, {});
    assert.equal(empty.json().missing, undefined);

    const none = await run(['fxg', 'order-counts'], fakeTransport(() => tabcnt({ cnt_report: BADGES, sub_tab_count_map: SUB_TABS })));
    assert.equal(none.code, 1);
    assert.match(none.err, /\[SCHEMA_MISMATCH\].*none of the counters/);
});

test('order-counts: an answer of another shape is SCHEMA_MISMATCH, never zeros', async () => {
    const withData = (over) => tabcnt({ ...TAB_COUNTS, cnt_report: BADGES, sub_tab_count_map: SUB_TABS, ...over });
    const bad = [
        ['no data', { errno: 0, st: 0, msg: '', code: 0 }, /"data" is missing, not an object/],
        ['data null', tabcnt(null), /"data" is null, not an object/],
        ['data a list', tabcnt([1, 2]), /"data" is a list, not an object/],
        ['counter a string', withData({ all: '40' }), /"data\.all" is string "40", not a count/],
        ['counter negative', withData({ unpaid: -2 }), /"data\.unpaid" is number -2, not a count/],
        ['counter null', withData({ received: null }), /"data\.received" is null, not a count/],
        ['cnt_report a list', withData({ cnt_report: ['1'] }), /"cnt_report" is a list, not an object/],
        ['cnt_report null', withData({ cnt_report: null }), /"cnt_report" is null, not an object/],
        ['badge a number', withData({ cnt_report: { unpaid: 2 } }), /"data\.cnt_report\.unpaid" is number 2, not the page's badge text/],
        ['sub_tab_count_map a list', withData({ sub_tab_count_map: [] }), /"sub_tab_count_map" is a list, not an object/],
        ['sub-tab not an object', withData({ sub_tab_count_map: { all: 3 } }), /"data\.sub_tab_count_map\.all" is number 3, not an object of counts/],
        ['sub-tab a list', withData({ sub_tab_count_map: { all: [1] } }), /"data\.sub_tab_count_map\.all" is a list, not an object of counts/],
        ['sub-tab count a string', withData({ sub_tab_count_map: { exp_ship: { urge_deliver: '2' } } }), /"data\.sub_tab_count_map\.exp_ship\.urge_deliver" is string "2", not a count/],
        ['sub-tab count negative', withData({ sub_tab_count_map: { exp_ship: { change_addr: -1 } } }), /"data\.sub_tab_count_map\.exp_ship\.change_addr" is number -1, not a count/],
    ];
    for (const [name, answer, message] of bad) {
        const r = await run(['fxg', 'order-counts'], fakeTransport(() => answer));
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(r.err, message, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('order-counts: a platform business error keeps its code and words (exit 1); a login answer is exit 77', async () => {
    const refused = await run(['fxg', 'order-counts'], fakeTransport(() => ({ st: 0, code: 40002, msg: '订单服务繁忙' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*code 40002 — 订单服务繁忙/);
    const login = await run(['fxg', 'order-counts'], fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\]/);
});

test('order-counts: --raw hands on the whole answer untouched; there is no --tab (only tab all was captured) and usage errors send nothing', async () => {
    const answer = tabcnt({ ...TAB_COUNTS, cnt_report: BADGES, sub_tab_count_map: SUB_TABS, brand_new: 1 }, { more: [1, 2] });
    const raw = await run(['fxg', 'order-counts', '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json(), { site: 'fxg', command: 'order-counts', request: { tab: 'all', tabcntVersion: 'v1' }, response: answer });
    for (const argv of [['--tab', 'unpaid'], ['--page-size', '5'], ['--limit', '1'], ['stray']]) {
        const fake = untouched();
        const r = await run(['fxg', 'order-counts', ...argv], fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(fake.made, 0, 'no transport was made');
        assert.equal(fake.sent.length, 0);
    }
    const help = await run(['fxg', 'order-counts', '--help']);
    assert.match(help.out, /^dy fxg order-counts — .*\(read only\)/);
    assert.match(help.out, /Not verified over\s+--transport http/);
    // Only all was ever matched to a list total: the help claims a unit for it alone.
    assert.doesNotMatch(help.out, /each a number of orders/);
    assert.match(help.out, /Only all is known to be a number of orders/);
});

test('order-counts over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => FULL());
    const r = await httpRun(['fxg', 'order-counts', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(fetch.calls[0].url, 'https://fxg.jinritemai.com/api/order/tabcnt?tabcnt_version=v1&tab=all&appid=1&_bid=ffa_order&aid=4272');
    assert.deepEqual(r.json().counts, TAB_COUNTS);
    assert.equal(r.json().transport.platformRequests, 1);

    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const e = await httpRun(['fxg', 'order-counts', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(e.out, '');
    assert.equal(empty.calls.length, 1, 'no retry');
});

// ---------------------------------------------------------------------------------------------------------------
// fxg stock-diagnose

// The product id is 19 digits (above 2^53 as a number), the SKU ids 16 digits, as the page has them: strings.
const PRODUCT = '3600000000000000001';
const SKUS = ['1700000000000001', '1700000000000002', '1700000000000003'];
const diagnose = (rows, extra = {}) => ({ code: 0, msg: 'success', log_id: '0000000000000000000000000000000000', data: rows, ...extra });
const sku = (id, alarming, product = PRODUCT) => ({ product_id: product, sku_id: id, is_alarming: alarming });
const ARGS = ['fxg', 'stock-diagnose', '--product-id', PRODUCT, '--sku-ids', SKUS.join(',')];

test('stock-diagnose: POSTs the page\'s body with the ids as strings, and projects one row per SKU in the platform\'s order', async () => {
    const fake = fakeTransport(() => diagnose([sku(SKUS[0], false), sku(SKUS[1], true), sku(SKUS[2], false)]));
    const r = await run(ARGS, fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    const url = new URL(req.url);
    assert.equal(req.method, 'POST');
    assert.equal(url.origin + url.pathname, 'https://fxg.jinritemai.com/stock/manage/sku_stock_diagnose');
    assert.deepEqual([...url.searchParams], [['appid', '1'], ['_bid', 'ffa_order'], ['aid', '4272']]);
    assert.deepEqual(req.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    // The body text is what the page sends; the 19-digit product id must survive as text, not as a rounded number.
    assert.equal(req.body, `{"product_id":"${PRODUCT}","sku_ids":${JSON.stringify(SKUS)},"appid":1,"_bid":"ffa_order","aid":4272}`);
    assert.equal(JSON.parse(req.body).product_id, PRODUCT);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(added in JSON.parse(req.body) || url.searchParams.has(added), false, added);
    assert.deepEqual(r.json(), {
        site: 'fxg', command: 'stock-diagnose', productId: PRODUCT, requested: 3, returned: 3, complete: true,
        rows: [{ skuId: SKUS[0], alarming: false }, { skuId: SKUS[1], alarming: true }, { skuId: SKUS[2], alarming: false }],
    });
});

test('stock-diagnose: a SKU the answer omits is reported (complete false), an empty answer is not "all fine"', async () => {
    const partial = await run(ARGS, fakeTransport(() => diagnose([sku(SKUS[2], false), sku(SKUS[0], false)])));
    assert.equal(partial.code, 0, partial.err);
    const a = partial.json();
    assert.equal(a.complete, false);
    assert.deepEqual(a.missing, [SKUS[1]]);
    assert.equal(a.returned, 2);
    assert.equal(a.requested, 3);
    assert.deepEqual(a.rows.map((x) => x.skuId), [SKUS[2], SKUS[0]], 'the platform\'s order is kept');

    const none = await run(ARGS, fakeTransport(() => diagnose([])));
    assert.equal(none.code, 0, none.err);
    assert.deepEqual(none.json(), {
        site: 'fxg', command: 'stock-diagnose', productId: PRODUCT, requested: 3, returned: 0, complete: false, missing: SKUS, rows: [],
    });
});

test('stock-diagnose: an answer of another shape is SCHEMA_MISMATCH, never an empty or clean diagnosis', async () => {
    const good = sku(SKUS[0], false);
    const bad = [
        ['no data', { code: 0, msg: 'success' }, /"data" is missing, not a list/],
        ['data null', diagnose(null), /"data" is null, not a list/],
        ['data an object', diagnose({ [SKUS[0]]: false }), /"data" is an object, not a list/],
        ['row without sku_id', diagnose([{ product_id: PRODUCT, is_alarming: false }]), /row 0 of "data" has no sku_id/],
        ['row without product_id', diagnose([{ sku_id: SKUS[0], is_alarming: false }]), /row 0 of "data" has no product_id \(every row of the captured answer names its product\)/],
        ['row with product_id null', diagnose([{ product_id: null, sku_id: SKUS[0], is_alarming: false }]), /row 0 of "data" has no product_id/],
        ['row with an empty product_id', diagnose([{ product_id: '', sku_id: SKUS[0], is_alarming: false }]), /row 0 of "data" has no product_id/],
        ['the second row without product_id', diagnose([good, { sku_id: SKUS[1], is_alarming: false }]), /row 1 of "data" has no product_id/],
        ['row that is not an object', diagnose([good, 'x']), /row 1 of "data" has no sku_id/],
        ['sku_id beyond 2^53 as a number', diagnose([{ product_id: PRODUCT, sku_id: 2 ** 60, is_alarming: false }]), /row 0 of "data" has a sku_id that is not an id string/],
        ['is_alarming missing', diagnose([{ product_id: PRODUCT, sku_id: SKUS[0] }]), /row 0 of "data" has no true\/false is_alarming/],
        ['is_alarming a string', diagnose([{ ...good, is_alarming: 'false' }]), /row 0 of "data" has no true\/false is_alarming/],
        ['is_alarming a number', diagnose([{ ...good, is_alarming: 0 }]), /row 0 of "data" has no true\/false is_alarming/],
        ['is_alarming null', diagnose([{ ...good, is_alarming: null }]), /row 0 of "data" has no true\/false is_alarming/],
        ['row of another product', diagnose([sku(SKUS[0], false, '3600000000000000002')]), /row 0 of "data" is for another product than the one asked/],
        ['row for an unasked SKU', diagnose([good, sku('1700000000000009', false)]), /row 1 of "data" answers SKU 1700000000000009, which was not asked/],
        ['a SKU twice', diagnose([good, sku(SKUS[1], false), good]), /row 2 of "data" repeats SKU 1700000000000001/],
    ];
    for (const [name, answer, message] of bad) {
        const r = await run(ARGS, fakeTransport(() => answer));
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(r.err, message, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
    // A numeric product_id equal to the asked one is accepted (a row without any product_id is not: see above).
    const numeric = await run(['fxg', 'stock-diagnose', '--product-id', '4200000000000001', '--sku-ids', SKUS[0]],
        fakeTransport(() => diagnose([{ product_id: 4200000000000001, sku_id: SKUS[0], is_alarming: true }])));
    assert.equal(numeric.code, 0, numeric.err);
    assert.deepEqual(numeric.json().rows, [{ skuId: SKUS[0], alarming: true }]);
});

test('stock-diagnose: a platform business error keeps its code and words (exit 1); a login answer is exit 77', async () => {
    const refused = await run(ARGS, fakeTransport(() => ({ code: 30001, msg: '商品不存在' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*code 30001 — 商品不存在/);
    const login = await run(ARGS, fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\]/);
});

test('stock-diagnose: --raw hands on the whole answer untouched, after the shape and the asked-for check', async () => {
    const answer = diagnose([sku(SKUS[0], false)], { more: { keep: 'me' } });
    const r = await run(['fxg', 'stock-diagnose', '--raw', '--product-id', PRODUCT, '--sku-ids', SKUS[0]], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json(), { site: 'fxg', command: 'stock-diagnose', productId: PRODUCT, requested: 1, response: answer });
    const bad = await run(['fxg', 'stock-diagnose', '--raw', '--product-id', PRODUCT, '--sku-ids', SKUS[0]], fakeTransport(() => diagnose([sku('1700000000000009', false)])));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\]/);
});

test('stock-diagnose: both ids are required digit strings; every usage error happens before a transport is made or a request sent', async () => {
    const cases = [
        [[], /--product-id is required/],
        [['--sku-ids', SKUS[0]], /--product-id is required/],
        [['--product-id', PRODUCT], /--sku-ids is required/],
        [['--product-id', '', '--sku-ids', SKUS[0]], /--product-id is required/],
        [['--product-id', 'abc', '--sku-ids', SKUS[0]], /--product-id must be the product's id, digits only \(got "abc"\)/],
        [['--product-id', '-5', '--sku-ids', SKUS[0]], /--product-id must be/],
        [['--product-id', '1.5', '--sku-ids', SKUS[0]], /--product-id must be/],
        [['--product-id', '0123', '--sku-ids', SKUS[0]], /--product-id must be/],
        [['--product-id', '9'.repeat(21), '--sku-ids', SKUS[0]], /--product-id must be/],
        [['--product-id', PRODUCT, '--sku-ids', ''], /--sku-ids is required/],
        [['--product-id', PRODUCT, '--sku-ids', `${SKUS[0]},`], /--sku-ids has an empty entry/],
        [['--product-id', PRODUCT, '--sku-ids', `${SKUS[0]},,${SKUS[1]}`], /--sku-ids has an empty entry/],
        [['--product-id', PRODUCT, '--sku-ids', `${SKUS[0]},sku-b`], /--sku-ids entries must be SKU ids, digits only \(got "sku-b"\)/],
        [['--product-id', PRODUCT, '--sku-ids', `${SKUS[0]},${SKUS[0]}`], new RegExp(`--sku-ids names SKU ${SKUS[0]} more than once`)],
        [['--product-id', PRODUCT, '--sku-ids', SKUS[0], '--page-size', '5'], /unknown option --page-size/],
        [['--product-id', PRODUCT, '--sku-ids', SKUS[0], '--limit', '5'], /unknown option --limit/],
    ];
    for (const [argv, message] of cases) {
        const fake = untouched();
        const r = await run(['fxg', 'stock-diagnose', ...argv], fake);
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.match(r.err, message, argv.join(' '));
        assert.equal(fake.made, 0, `${argv.join(' ')}: no transport (no browser) was made`);
        assert.equal(fake.sent.length, 0);
        assert.equal(r.out, '');
    }
    // Blanks around a comma are the caller's spacing, not part of the id.
    const spaced = await run(['fxg', 'stock-diagnose', '--product-id', PRODUCT, '--sku-ids', ` ${SKUS[0]} , ${SKUS[1]} `], fakeTransport(() => diagnose([sku(SKUS[0], false), sku(SKUS[1], false)])));
    assert.equal(spaced.code, 0, spaced.err);
    assert.equal(spaced.json().requested, 2);
    const help = await run(['fxg', 'stock-diagnose', '--help']);
    assert.match(help.out, /^dy fxg stock-diagnose — .*\(read only\)/);
    assert.match(help.out, /--product-id <id>/);
});

test('stock-diagnose over HTTP: the token step, then the same POST once; an empty 200 is SCHEMA_MISMATCH and the POST is not repeated', async () => {
    const file = sessionAt(['fxg']);
    const token = () => new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } });
    const answer = diagnose([sku(SKUS[0], false), sku(SKUS[1], true), sku(SKUS[2], false)]);
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? token() : answer));
    const r = await httpRun([...ARGS, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['HEAD /getSecsdkCsrfToken', 'POST /stock/manage/sku_stock_diagnose']);
    const post = fetch.calls[1];
    assert.equal(post.url, 'https://fxg.jinritemai.com/stock/manage/sku_stock_diagnose?appid=1&_bid=ffa_order&aid=4272');
    assert.equal(post.body, `{"product_id":"${PRODUCT}","sku_ids":${JSON.stringify(SKUS)},"appid":1,"_bid":"ffa_order","aid":4272}`);
    assert.equal(post.headers['x-secsdk-csrf-token'], 'FAKE-TOKEN');
    assert.equal(post.headers['content-type'], 'application/json;charset=UTF-8');
    assert.deepEqual(r.json().rows.map((x) => x.alarming), [false, true, false]);
    assert.equal(r.json().transport.platformRequests, 2);
    assert.equal(r.json().transport.csrfHandshakes, 1);
    assert.doesNotMatch(r.out + r.err, /FAKE-TOKEN/);

    const empty = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? token() : new Response('', { status: 200 })));
    const e = await httpRun([...ARGS, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(e.out, '');
    assert.equal(empty.calls.filter((c) => c.method === 'POST').length, 1, 'the POST went out once and was not retried');
    assert.equal(empty.calls.length, 2, 'the token request and the POST, nothing else');

    // The command does not touch a browser: a usage error over HTTP sends nothing at all.
    const none = fakeFetch(() => { throw new Error('a request was sent'); });
    const u = await httpRun(['fxg', 'stock-diagnose', '--transport', 'http', '--session-file', file, '--product-id', PRODUCT], { fetch: none, extra: { commands: COMMANDS } });
    assert.equal(u.code, 2);
    assert.equal(none.calls.length, 0);
});

// ---------------------------------------------------------------------------------------------------------------
// Every command closes what it opened

test('every command closes the transport (the background tab) it made, on success and on every kind of failure', async () => {
    const commands = [
        ['product-counts', ['fxg', 'product-counts'], () => aggs(PRODUCT_COUNTS), () => aggs(null)],
        ['order-counts', ['fxg', 'order-counts'], () => FULL(), () => tabcnt(null)],
        ['stock-diagnose', ARGS, () => diagnose(SKUS.map((id) => sku(id, false))), () => diagnose(null)],
    ];
    for (const [name, argv, good, badShape] of commands) {
        const cases = [
            ['success', good, 0],
            ['answer of another shape', badShape, 1],
            ['platform business error', () => ({ code: 50001, msg: '服务暂不可用' }), 1],
            ['login answer', () => ({ code: 10008, msg: '登录信息已失效，请重新登录~' }), 77],
        ];
        for (const [label, answer, code] of cases) {
            const fake = fakeTransport(answer);
            const r = await run(argv, fake);
            assert.equal(r.code, code, `${name} / ${label}: ${r.err}`);
            assert.equal(fake.made, 1, `${name} / ${label}: one transport was made`);
            assert.equal(fake.closed, fake.made, `${name} / ${label}: the transport was closed`);
        }
        // A usage error is refused before any transport exists: nothing was made, so nothing is left to close.
        const none = untouched();
        const u = await run([...argv, '--no-such-option'], none);
        assert.equal(u.code, 2, name);
        assert.deepEqual([none.made, none.closed], [0, 0], `${name}: a usage error makes no transport`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// The exported pure functions, on their own

test('the counter shapers keep the platform\'s key order and never turn a gap into a zero', () => {
    assert.deepEqual(PRODUCT_KEYS, ['audit', 'draft', 'forbidden', 'onsale', 'sell_out_new', 'unpass', 'unpass_new']);
    assert.equal(ORDER_KEYS.length, 14);
    assert.ok(ORDER_KEYS.includes('all') && ORDER_KEYS.includes('stock_up'));
    const p = shapeProductCounts(aggs({ onsale: 3, draft: 0 }));
    assert.deepEqual(Object.keys(p.counts), PRODUCT_KEYS);
    assert.equal(p.counts.onsale, 3);
    assert.strictEqual(p.counts.draft, 0);
    assert.equal(p.counts.audit, null);
    assert.deepEqual(p.missing, ['audit', 'forbidden', 'sell_out_new', 'unpass', 'unpass_new']);
    const o = shapeOrderCounts(tabcnt({ all: 5, unpaid: 0 }));
    assert.deepEqual(Object.keys(o.counts), ORDER_KEYS);
    assert.strictEqual(o.counts.unpaid, 0);
    assert.equal(o.counts.closed, null);
    assert.deepEqual([o.badges, o.subTabs], [null, null]);
    assert.deepEqual(o.missing.slice(-2), ['cnt_report', 'sub_tab_count_map']);
});

test('diagnoseTargets: what a good command line becomes, and what is refused', () => {
    assert.deepEqual(diagnoseTargets({ 'product-id': PRODUCT, 'sku-ids': ` ${SKUS[0]}, ${SKUS[1]} ` }), { productId: PRODUCT, skuIds: [SKUS[0], SKUS[1]] });
    assert.throws(() => diagnoseTargets({ 'sku-ids': SKUS[0] }), /--product-id is required/);
    assert.throws(() => diagnoseTargets({ 'product-id': PRODUCT }), /--sku-ids is required/);
    assert.throws(() => diagnoseTargets({ 'product-id': PRODUCT, 'sku-ids': `${SKUS[0]},${SKUS[0]}` }), /more than once/);
    const res = diagnoseRows(diagnose([sku(SKUS[1], true)]), PRODUCT, SKUS);
    assert.deepEqual(res.rows, [{ skuId: SKUS[1], alarming: true }]);
    assert.deepEqual(res.missing, [SKUS[0], SKUS[2]]);
});
