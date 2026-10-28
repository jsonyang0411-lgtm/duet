import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productsTab from '../src/commands/fxg/products-tab.mjs';
import { TABS, tabRequest } from '../src/commands/fxg/products-tab.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { assertCommonPaths, assertUntouched, emptyOk, fakeTransport, neverSent, pathOf, queryPairs, runWith } from './fxg-promo-helpers.mjs';

// fxg products-tab: the 全部 / 已下架 / 封禁中 tabs of the 商品管理 list. The endpoint and the rows are the captured on-sale list's (fxg products); the tab filters are the page's code. Every id,
// name, price and time here is made up.

const COMMANDS = { fxg: { 'products-tab': productsTab } };
const CMD = ['fxg', 'products-tab'];
const run = (argv, fake) => runWith(COMMANDS, argv, fake);

const row = (n, over = {}) => ({
    product_id: `30000000000000000${String(n).padStart(2, '0')}`, name: `测试商品${n}`, status: 1, check_status: 7, price_lower: 990, price_higher: 1990, discount_price: 990, market_price: 2990,
    stock_num: 5, sell_num: 2, sell_num_30d: 1, category_name: '测试类目', create_time: '2030-01-01 00:00:00', update_time: '2030-01-02 00:00:00', ...over,
});
const answer = (rows, total = rows.length) => ({ st: 0, code: 0, msg: 'success', data: rows, total, page: 0, size: 20 });

test('products-tab --tab offline sends the on-sale list request with the 已下架 filter (tab offline, is_online "", is_offline 1) in the page\'s order, and shows rows as fxg products does plus the state names', async () => {
    const fake = fakeTransport(() => answer([row(1), row(2, { status: 0, check_status: 7, price_lower: undefined })], 2));
    const r = await run([...CMD, '--tab', 'offline'], fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(pathOf(req), '/product/tproduct/list');
    assert.deepEqual(queryPairs(req), [
        ['page', '0'], ['pageSize', '20'], ['draft_status', '0'], ['tab', 'offline'], ['business_type', '4'], ['is_online', ''], ['not_for_sale_search_type', '1'], ['from_mng', '1'],
        ['is_offline', '1'], ['order_field', 'audit_time'], ['sort', 'desc'],
    ]);
    const res = r.json();
    assert.deepEqual([res.tab, res.tabLabel, res.total, res.returned, res.complete], ['offline', '已下架', 2, 2, true]);
    assert.deepEqual(res.rows[0], {
        productId: '3000000000000000001', name: '测试商品1', status: 1, checkStatus: 7, priceLower: 990, priceHigher: 1990, discountPrice: 990, marketPrice: 2990, stockNum: 5, sellNum: 2,
        sellNum30d: 1, categoryName: '测试类目', createTime: '2030-01-01 00:00:00', updateTime: '2030-01-02 00:00:00', img: null, pics: null, statusName: '下线', checkStatusName: '可直接上架',
    });
    assert.deepEqual([res.rows[1].statusName, res.rows[1].priceLower], ['在线', null], 'a row online but not 审核通过 is not 售卖中: kept');
    for (const sent of ['check_status', 'status', 'appid', '__token', '_bid', '_lid', 'a_bogus', 'is_forbidden', 'comment_percent']) {
        assert.equal(new URL(req.url).searchParams.has(sent), false, sent);
    }
});

test('products-tab --tab forbidden and --tab all: their own filters; the on-sale request (fxg products) is the base they share', async () => {
    const f = fakeTransport(() => answer([row(1, { check_status: 5 })]));
    await run([...CMD, '--tab', 'forbidden'], f);
    assert.deepEqual(queryPairs(f.sent[0]), [
        ['page', '0'], ['pageSize', '20'], ['draft_status', '0'], ['tab', 'forbidden'], ['business_type', '4'], ['is_online', ''], ['not_for_sale_search_type', '1'], ['from_mng', '1'],
        ['is_forbidden', '1'], ['order_field', 'audit_time'], ['sort', 'desc'],
    ]);
    const a = fakeTransport(() => answer([row(1, { status: 0, check_status: 3 }), row(2)]));
    const r = await run([...CMD, '--tab', 'all'], a);
    assert.equal(r.code, 0, r.err, 'the 全部 tab holds on-sale products too');
    assert.deepEqual(queryPairs(a.sent[0]), [
        ['page', '0'], ['pageSize', '20'], ['draft_status', '0'], ['tab', 'all'], ['business_type', '4'], ['is_online', '1'], ['not_for_sale_search_type', '1'], ['from_mng', '1'],
        ['order_field', 'audit_time'], ['sort', 'desc'],
    ]);
    assert.deepEqual(Object.keys(TABS), ['all', 'offline', 'forbidden']);
    assert.equal(new URL(tabRequest(SITES.fxg, 'offline', { page: 3, pageSize: 50 }).url).searchParams.get('page'), '3');
});

test('products-tab: a row that reads as 售卖中 (status 0, check_status 3) on the 已下架 or 封禁中 tab is SCHEMA_MISMATCH — the tab filter may not have been honoured', async () => {
    for (const tab of ['offline', 'forbidden']) {
        const fake = fakeTransport(() => answer([row(1), row(2, { status: 0, check_status: 3 })]));
        const r = await run([...CMD, '--tab', tab], fake);
        assert.equal(r.code, 1, tab);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*row 1: reads as 售卖中 \(status 0, check_status 3\).*the tab filter may not have been honoured/, tab);
        assert.equal(r.out, '', tab);
    }
});

test('products-tab pages from 0: a second page by the total, --limit, --max-pages, a page that repeats the first row, an id on two pages', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const fake = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '0' ? answer(twenty, 23) : answer([row(21), row(22), row(23)], 23)));
    const r = await run([...CMD, '--tab', 'offline'], fake);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).searchParams.get('page')), ['0', '1']);
    assert.deepEqual([r.json().returned, r.json().complete], [23, true]);
    const l = fakeTransport(() => answer(twenty, 23));
    assert.deepEqual([(await run([...CMD, '--tab', 'offline', '--limit', '4'], l)).json().returned, l.sent.length], [4, 1]);
    const capped = fakeTransport((req) => answer(Array.from({ length: 20 }, (_, i) => row(Number(new URL(req.url).searchParams.get('page')) * 20 + i + 1)), 200));
    assert.equal((await run([...CMD, '--tab', 'all', '--max-pages', '2'], capped)).json().complete, false);
    assert.equal(capped.sent.length, 2);
    assert.equal((await run([...CMD, '--tab', 'all'], fakeTransport(() => answer(twenty, 60)))).code, 1, 'the same first row on page 1: refused');
    const dup = fakeTransport((req) => (new URL(req.url).searchParams.get('page') === '0' ? answer(twenty, 21) : answer([row(99, { product_id: twenty[2].product_id })], 21)));
    const d = await run([...CMD, '--tab', 'all'], dup);
    assert.deepEqual([d.json().duplicateIds, d.json().complete], [[twenty[2].product_id], false]);
    const big = fakeTransport(() => answer([row(1)], 1));
    await run([...CMD, '--tab', 'all', '--page-size', '100'], big);
    assert.equal(new URL(big.sent[0].url).searchParams.get('pageSize'), '100');
});

test('products-tab: a changed answer is SCHEMA_MISMATCH with one request; a page past the end (code 500) is a platform error, never an empty list; an empty tab with total 0 is empty', async () => {
    const bad = {
        'no data': { st: 0, code: 0, msg: '', total: 0 },
        'data is an object': { st: 0, code: 0, msg: '', data: {}, total: 0 },
        'no total': { st: 0, code: 0, msg: '', data: [] },
        'a row without product_id': answer([row(1, { product_id: undefined })]),
        'a row without status': answer([row(1, { status: undefined })]),
        'a row whose check_status is text': answer([row(1, { check_status: '7' })]),
    };
    for (const [label, body] of Object.entries(bad)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => body);
            const r = await run([...CMD, '--tab', 'offline', ...extra], fake);
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(fake.sent.length, 1, label);
        }
    }
    const past = await run([...CMD, '--tab', 'offline'], fakeTransport(() => ({ st: 500, code: 500, msg: '商品查询失败' })));
    assert.equal(past.code, 1);
    assert.match(past.err, /\[PLATFORM_ERROR\].*商品查询失败/);
    const empty = await run([...CMD, '--tab', 'forbidden'], fakeTransport(() => answer([], 0)));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual([empty.json().returned, empty.json().complete], [0, true]);
});

test('products-tab: --raw keeps the rows as sent; the common paths; usage errors before any transport; over HTTP the same GET without a token step', async () => {
    const rows = [row(1, { unseen: 1 })];
    assert.deepEqual((await run([...CMD, '--tab', 'offline', '--raw'], fakeTransport(() => answer(rows)))).json().rows, rows);
    await assertCommonPaths(COMMANDS, [...CMD, '--tab', 'offline'], answer([row(1)]));
    for (const [argv, message] of [
        [CMD, /--tab is required: all, offline, forbidden/],
        [[...CMD, '--tab', 'onSale'], /--tab must be one of: all, offline, forbidden.*fxg products/],
        [[...CMD, '--tab', 'sell-out'], /--tab must be one of/],
        [[...CMD, '--tab', 'constructor'], /--tab must be one of/],
        [[...CMD, '--tab', 'all', '--page-size', '101'], /--page-size must be at most 100/],
        [[...CMD, '--tab', 'all', '--status', '1'], /unknown option --status/],
    ]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, message, argv.join(' '));
        assertUntouched(fake, argv.join(' '));
    }
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => answer([row(1)]));
    const h = await runHttp([...CMD, '--tab', 'forbidden', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(h.code, 0, h.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /product/tproduct/list']);
    const empty = emptyOk();
    const bad = await runHttp([...CMD, '--tab', 'all', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON/);
    assert.equal(empty.calls.length, 1);
});

test('products-tab help: the tabs and their filters, the on-sale request as the base (grade A for that tab), the filters grade B, why 已售罄 is not offered', () => {
    assert.match(productsTab.help.split('\n')[0], /^dy fxg products-tab — .*\(read only\)$/);
    const text = productsTab.help.replace(/\s+/g, ' ');
    for (const word of ['全部', '已下架', '封禁中', 'is_offline 1', 'is_forbidden 1', '`fxg products`', '`fxg product-recycle-bin`', 'grade A for that tab', 'grade B', '已售罄 is not offered',
        'SCHEMA_MISMATCH', 'never read as an empty list']) {
        assert.ok(text.includes(word), word);
    }
    // the live status as docs/VALIDATION.md section 31 records it (2026-10-08): the three tabs were read for real; only the HTTP form is unverified
    assert.ok(text.includes('Seen live (2026-10-08, docs/VALIDATION.md section 31): all three tabs read to their end, no product twice, each total the count request\'s; 封禁中 was empty and read complete. Not verified: the HTTP form of these tabs.'));
    assert.ok(!text.includes('Not verified: these tabs on the wire'), 'section 31 read them');
});

test('fxg products and products-tab rows carry the main picture (img) and the product\'s pictures (pics) as the list sends them; a row without them shows null', async () => {
    const img = 'https://p3-aio.ecombdimg.com/obj/ecom-shop-material/jpeg_m_test_main';
    const pics = [img, 'https://p9-aio.ecombdimg.com/obj/ecom-shop-material/jpeg_m_test_second'];
    const fake = fakeTransport(() => answer([row(1, { img, pics }), row(2, { pics: 'not a list' })], 2));
    const r = await run([...CMD, '--tab', 'all'], fake);
    assert.equal(r.code, 0, r.err);
    const [first, second] = r.json().rows;
    assert.deepEqual([first.img, first.pics], [img, pics]);
    assert.deepEqual([second.img, second.pics], [null, null], 'no img, and pics that are not a list, show null');
});
