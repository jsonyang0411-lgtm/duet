import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as competitors from '../src/commands/compass/competitors.mjs';
import { PATHS, featureOf, permissionOf, productsOf, shopsOf } from '../src/commands/compass/competitors.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';

// `compass competitors` against a stand-in platform. Every id, name and number is made up. The envelope of each answer is the one the
// 2026-09-28 captures showed; the ROWS of both lists are the shape the page's code reads (the captured lists were empty).
const COMMANDS = { compass: { competitors } };
const SHOP_A = '5000000001';
const SHOP_B = '5000000002';
const SHOP_C = '5000000003';
const PROD_A = '6000000000000000001';
const PROD_B = '6000000000000000002';

function fakeTransport(handler) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    return {
        sent, box,
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { box.closed += 1; },
            };
        },
    };
}

/** Every run also checks the lifecycle: what a run opens it closes, and a usage error opens nothing. */
async function run(argv, fake) {
    const out = [];
    const err = [];
    const madeBefore = fake?.box.made ?? 0;
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS });
    if (fake) {
        const label = argv.slice(1).join(' ');
        assert.equal(fake.box.closed, fake.box.made, `every transport a run opens is closed again (${label})`);
        if (code === 2) assert.equal(fake.box.made, madeBefore, `a usage error opens no transport (${label})`);
    }
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const ok = (data) => ({ st: 0, msg: '', data });
const shopRow = (id, n, over = {}) => ({
    shop_info: { shop_id: id, shop_name: `测试竞店${n}`, shop_logo: 'https://example.invalid/l.png', on_sale_product_count: 10 + n, author_info: { UrlList: ['https://example.invalid/q.png'] } },
    is_comparable: n % 2 === 1, not_comparable_reason: n % 2 === 1 ? '' : `测试原因${n}`, ...over,
});
const productRow = (id, n) => ({ product_info: { id, name: `测试竞品${n}`, image: 'https://example.invalid/i.png' }, is_comparable: n === 1, not_comparable_reason: n === 1 ? '' : '测试不可比较' });
const shopsData = (over = {}) => ({
    cur_shop_status: 1, expired_shop: [shopRow(SHOP_C, 3)], has_mask: false, selected_shop: [shopRow(SHOP_A, 1), shopRow(SHOP_B, 2)], total_limit: 5, ...over,
});
const productsData = (over = {}) => ({ expired_product: [productRow(PROD_B, 2)], has_mask: true, selected_product: [productRow(PROD_A, 1)], ...over });
// The three booleans of the switch, each with its own value on the two fixtures: a reader that took one for another would show a different figure.
const FEATURE = { curr_shop_opening: true, is_show: false, threshold_result: false };
const FEATURE_OFF = { curr_shop_opening: false, is_show: true, threshold_result: true };
const PERMISSION = {
    competitor_shop_cnt: 11, competitor_product_cnt: 12, competitor_author_cnt: 13, competitor_live_cnt: 14,
    competition_shop_modify_cnt: 21, competition_shop_modify_now_cnt: 22, competition_product_modify_cnt: 23, competition_product_modify_now_cnt: 24,
    competition_author_modify_cnt: 25, competition_author_modify_now_cnt: 26, competition_live_modify_cnt: 27, competition_live_modify_now_cnt: 28,
};

/** The four endpoints answer from `parts` (each a data object, or a whole answer when it has `st`). */
const platform = (parts = {}) => (req) => {
    const p = new URL(req.url).pathname;
    const pick = (key, data) => { const v = parts[key] ?? data; return v && typeof v === 'object' && 'st' in v ? v : ok(v); };
    if (p === PATHS.feature) return pick('feature', FEATURE);
    if (p === PATHS.shops) return pick('shops', shopsData());
    if (p === PATHS.products) return pick('products', productsData());
    if (p === PATHS.permission) return pick('permission', PERMISSION);
    return { st: 999, msg: `unexpected ${p}` };
};

test('competitors: four GETs, the pages\' own requests without a query field of ours, one transport', async () => {
    const fake = fakeTransport(platform());
    const r = await run(['compass', 'competitors'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), [PATHS.feature, PATHS.shops, PATHS.products, PATHS.permission]);
    assert.deepEqual(PATHS, {
        feature: '/compass_api/shop/mall/competitor_management/shop_status',
        shops: '/compass_api/shop/mall/competitor_management/competitor_list_v2',
        products: '/compass_api/shop/product_card/competitive_product_analysis/competitive_product_list',
        permission: '/compass_api/shop/common/competition/permission_detail',
    });
    for (const q of fake.sent) {
        assert.equal(q.method, 'GET');
        assert.equal(q.body, null);
        assert.equal(new URL(q.url).search, '');
    }
    assert.equal(fake.box.made, 1);
});

test('competitors: the projection — every field of the answer read as itself (each fixture value is different)', async () => {
    const r = await run(['compass', 'competitors'], fakeTransport(platform()));
    const res = r.json();
    assert.equal(res.command, 'competitors');
    assert.deepEqual(res.feature, { currShopOpening: true, isShow: false, thresholdResult: false });
    assert.deepEqual(res.shops, {
        curShopStatus: 1, curShopStatusName: 'On', hasMask: false, limit: 5,
        tracked: [
            { shopId: SHOP_A, name: '测试竞店1', onSaleProductCount: 11, isComparable: true, notComparableReason: '' },
            { shopId: SHOP_B, name: '测试竞店2', onSaleProductCount: 12, isComparable: false, notComparableReason: '测试原因2' },
        ],
        expired: [{ shopId: SHOP_C, name: '测试竞店3', onSaleProductCount: 13, isComparable: true, notComparableReason: '' }],
    });
    assert.deepEqual(res.products, {
        hasMask: true,
        tracked: [{ productId: PROD_A, name: '测试竞品1', isComparable: true, notComparableReason: '' }],
        expired: [{ productId: PROD_B, name: '测试竞品2', isComparable: false, notComparableReason: '测试不可比较' }],
    });
    assert.deepEqual(res.permission, {
        competitorShopCnt: 11, competitorProductCnt: 12, competitorAuthorCnt: 13, competitorLiveCnt: 14,
        competitionShopModifyCnt: 21, competitionShopModifyNowCnt: 22, competitionProductModifyCnt: 23, competitionProductModifyNowCnt: 24,
        competitionAuthorModifyCnt: 25, competitionAuthorModifyNowCnt: 26, competitionLiveModifyCnt: 27, competitionLiveModifyNowCnt: 28,
    });
    assert.equal(new Set(Object.values(res.permission)).size, 12, 'the twelve fixture integers are all different, so a swapped field would show');
    assert.doesNotMatch(r.out, /example\.invalid/, 'logos and QR images are not projected');
});

test('competitors: the legit empty lists the captures showed are complete answers, not errors; the status code keeps its number when the page has no name for it', async () => {
    const empty = { shops: shopsData({ selected_shop: [], expired_shop: [] }), products: productsData({ selected_product: [], expired_product: [], has_mask: false }) };
    const r = await run(['compass', 'competitors'], fakeTransport(platform(empty)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().shops.tracked, []);
    assert.deepEqual(r.json().shops.expired, []);
    assert.deepEqual(r.json().products.tracked, []);
    const off = await run(['compass', 'competitors'], fakeTransport(platform({ shops: shopsData({ cur_shop_status: 2 }) })));
    assert.deepEqual([off.json().shops.curShopStatus, off.json().shops.curShopStatusName], [2, 'Off']);
    const other = await run(['compass', 'competitors'], fakeTransport(platform({ shops: shopsData({ cur_shop_status: 7 }) })));
    assert.deepEqual([other.json().shops.curShopStatus, other.json().shops.curShopStatusName], [7, null]);
});

test('competitors: a row field the platform did not send is null; one of another type is a changed answer; a real 0 stays 0', () => {
    const bare = shopsOf(ok(shopsData({ selected_shop: [{ shop_info: { shop_id: SHOP_A } }] })));
    assert.deepEqual(bare.tracked[0], { shopId: SHOP_A, name: null, onSaleProductCount: null, isComparable: null, notComparableReason: null });
    const zero = shopsOf(ok(shopsData({ selected_shop: [{ shop_info: { shop_id: SHOP_A, on_sale_product_count: 0 }, is_comparable: false, not_comparable_reason: '' }] })));
    assert.equal(zero.tracked[0].onSaleProductCount, 0);
    assert.equal(zero.tracked[0].isComparable, false);
    const numericId = shopsOf(ok(shopsData({ selected_shop: [{ shop_info: { shop_id: 5000000007 } }] })));
    assert.equal(numericId.tracked[0].shopId, '5000000007');
    for (const [name, row] of Object.entries({
        'a number as the name': { shop_info: { shop_id: SHOP_A, shop_name: 5 } },
        'text as the sale count': { shop_info: { shop_id: SHOP_A, on_sale_product_count: '12' } },
        'text as is_comparable': { shop_info: { shop_id: SHOP_A }, is_comparable: 'true' },
        'a number as the reason': { shop_info: { shop_id: SHOP_A }, not_comparable_reason: 0 },
        'no shop_info': {},
        'shop_info a list': { shop_info: [] },
        'an id that is not digits': { shop_info: { shop_id: 'abc' } },
        'an empty id': { shop_info: { shop_id: '' } },
        'an id above 2^53 as a number': { shop_info: { shop_id: 9007199254740993 } },
        'a row that is a string': 'x',
        'a null row': null,
    })) {
        assert.throws(() => shopsOf(ok(shopsData({ selected_shop: [row] }))), /SCHEMA_MISMATCH/, name);
    }
    assert.throws(() => productsOf(ok(productsData({ selected_product: [{ product_info: { id: PROD_A, name: 4 } }] }))), /SCHEMA_MISMATCH/);
    assert.throws(() => productsOf(ok(productsData({ selected_product: [{ product_info: {} }] }))), /SCHEMA_MISMATCH/);
    assert.throws(() => productsOf(ok(productsData({ expired_product: [{}] }))), /SCHEMA_MISMATCH/);
});

test('competitors: a changed answer is SCHEMA_MISMATCH, never "no competitors"', async () => {
    const cases = {
        'shops: selected_shop missing': { shops: (d) => { delete d.selected_shop; } },
        'shops: selected_shop an object': { shops: (d) => { d.selected_shop = {}; } },
        'shops: selected_shop null': { shops: (d) => { d.selected_shop = null; } },
        'shops: expired_shop missing': { shops: (d) => { delete d.expired_shop; } },
        'shops: total_limit missing': { shops: (d) => { delete d.total_limit; } },
        'shops: total_limit text': { shops: (d) => { d.total_limit = '5'; } },
        'shops: total_limit negative': { shops: (d) => { d.total_limit = -1; } },
        'shops: cur_shop_status missing': { shops: (d) => { delete d.cur_shop_status; } },
        'shops: cur_shop_status text': { shops: (d) => { d.cur_shop_status = 'On'; } },
        'shops: has_mask missing': { shops: (d) => { delete d.has_mask; } },
        'shops: has_mask 0': { shops: (d) => { d.has_mask = 0; } },
        'shops: a shop twice': { shops: (d) => { d.selected_shop.push(shopRow(SHOP_A, 1)); } },
        'shops: a shop in both lists': { shops: (d) => { d.expired_shop.push(shopRow(SHOP_A, 1)); } },
        'shops: data missing': { shops: () => undefined, whole: { st: 0, msg: '' } },
        'feature: curr_shop_opening missing': { feature: (d) => { delete d.curr_shop_opening; } },
        'feature: curr_shop_opening a number (1 is not true)': { feature: (d) => { d.curr_shop_opening = 1; } },
        'feature: curr_shop_opening text': { feature: (d) => { d.curr_shop_opening = 'true'; } },
        'feature: curr_shop_opening null': { feature: (d) => { d.curr_shop_opening = null; } },
        'feature: is_show missing': { feature: (d) => { delete d.is_show; } },
        'feature: is_show text': { feature: (d) => { d.is_show = 'false'; } },
        'feature: threshold_result missing': { feature: (d) => { delete d.threshold_result; } },
        'feature: threshold_result 0': { feature: (d) => { d.threshold_result = 0; } },
        'feature: data missing': { feature: () => undefined, whole: { st: 0, msg: '' } },
        'feature: data a list': { feature: () => undefined, whole: { st: 0, msg: '', data: [] } },
        'feature: data empty': { feature: () => undefined, whole: { st: 0, msg: '', data: {} } },
        'products: selected_product missing': { products: (d) => { delete d.selected_product; } },
        'products: expired_product missing': { products: (d) => { delete d.expired_product; } },
        'products: has_mask text': { products: (d) => { d.has_mask = 'false'; } },
        'products: a product in both lists': { products: (d) => { d.expired_product.push(productRow(PROD_A, 1)); } },
        'permission: a field missing': { permission: (d) => { delete d.competitor_live_cnt; } },
        'permission: a field text': { permission: (d) => { d.competition_shop_modify_now_cnt = '3'; } },
        'permission: a field negative': { permission: (d) => { d.competitor_shop_cnt = -1; } },
        'permission: a field fractional': { permission: (d) => { d.competitor_shop_cnt = 1.5; } },
        'permission: a field null': { permission: (d) => { d.competitor_product_cnt = null; } },
    };
    for (const [name, c] of Object.entries(cases)) {
        const key = Object.keys(c).find((k) => k !== 'whole');
        const parts = {};
        if (c.whole) parts[key] = c.whole;
        else {
            const data = key === 'feature' ? { ...FEATURE } : key === 'shops' ? shopsData() : key === 'products' ? productsData() : { ...PERMISSION };
            c[key](data);
            parts[key] = data;
        }
        const r = await run(['compass', 'competitors'], fakeTransport(platform(parts)));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('competitors: the platform\'s own refusal passes through with its code and words; a login answer is 77; each stops the run at the request that got it', async () => {
    const order = ['feature', 'shops', 'products', 'permission'];
    for (const bad of order) {
        const fake = fakeTransport(platform({ [bad]: { st: 100704, msg: '服务器错误' } }));
        const r = await run(['compass', 'competitors'], fake);
        assert.equal(r.code, 1, bad);
        assert.match(r.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/, bad);
        assert.equal(fake.sent.length, order.indexOf(bad) + 1, `${bad}: nothing is asked after the refusal`);
    }
    for (const where of ['feature', 'shops']) {
        const fake = fakeTransport(platform({ [where]: { st: 10008, msg: '账号未登录' } }));
        const login = await run(['compass', 'competitors'], fake);
        assert.equal(login.code, 77, where);
        assert.match(login.err, /SESSION_EXPIRED/, where);
        assert.equal(fake.sent.length, order.indexOf(where) + 1, `${where}: a login answer also stops the run`);
    }
});

test('competitors: --raw keeps the four whole answers (and still checks them)', async () => {
    const r = await run(['compass', 'competitors', '--raw'], fakeTransport(platform()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, { feature: ok(FEATURE), shops: ok(shopsData()), products: ok(productsData()), permission: ok(PERMISSION) });
    assert.equal(r.json().shops, undefined);
    assert.equal(r.json().feature, undefined);
    for (const [name, parts] of Object.entries({ products: { products: ok({}) }, feature: { feature: ok({ curr_shop_opening: true }) } })) {
        const broken = await run(['compass', 'competitors', '--raw'], fakeTransport(platform(parts)));
        assert.equal(broken.code, 1, name);
        assert.match(broken.err, /SCHEMA_MISMATCH/, name);
    }
});

test('competitors: there is no paging and no window — those options are usage errors that send nothing', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const argv of [['--limit', '1'], ['--page-size', '10'], ['--max-pages', '2'], ['--date', '2026-09-27'], ['--type', 'shop'], ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra']]) {
        const r = await run(['compass', 'competitors', ...argv], fake);
        assert.equal(r.code, 2, argv.join(' '));
    }
    assert.equal(fake.sent.length, 0);
    assert.equal(fake.box.made, 0);
});

test('competitors: help says what it reads, that rows come from the page\'s code, and what was not verified', () => {
    const h = competitors.help;
    assert.match(h.split('\n')[0], /^dy compass competitors — .* \(read only\)$/);
    assert.match(h, /--transport <t>/);
    assert.match(h, /--part <p>\s+read only one of the four: feature \| shops \| products \| permission/);
    assert.match(h, /both lists were empty in the capture/);
    assert.match(h, /come from the page's code/);
    assert.match(h, /UNVERIFIED/);
    assert.match(h, /Not verified/);
});

test('competitors over HTTP: the same four requests through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    const answers = platform();
    const ok3 = fakeFetch(({ url }) => answers({ url: url.href }));
    const a = await runHttp(['compass', 'competitors', '--transport', 'http', '--session-file', file], { fetch: ok3, extra: { commands: COMMANDS } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok3.calls.map((c) => [c.method, new URL(c.url).origin + new URL(c.url).pathname]), [
        ['GET', `https://compass.jinritemai.com${PATHS.feature}`], ['GET', `https://compass.jinritemai.com${PATHS.shops}`],
        ['GET', `https://compass.jinritemai.com${PATHS.products}`], ['GET', `https://compass.jinritemai.com${PATHS.permission}`],
    ]);
    assert.equal(a.json().transport.kind, 'http');
    assert.equal(a.json().shops.tracked.length, 2);
    assert.equal(a.json().feature.currShopOpening, true);

    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const b = await runHttp(['compass', 'competitors', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry, and nothing else is asked after the first request failed');
    assert.equal(b.out, '');
});

test('featureOf: the three booleans of the switch, each read as itself; it is the reader the staged competitor-feature stands on', () => {
    assert.deepEqual(featureOf(ok(FEATURE)), { currShopOpening: true, isShow: false, thresholdResult: false });
    assert.deepEqual(featureOf(ok(FEATURE_OFF)), { currShopOpening: false, isShow: true, thresholdResult: true });
    // extra keys the platform may add are not read and are not an error
    assert.deepEqual(featureOf(ok({ ...FEATURE, added_later: 1 })), { currShopOpening: true, isShow: false, thresholdResult: false });
    for (const data of [null, [], 'x', 5]) assert.throws(() => featureOf({ st: 0, msg: '', data }), /SCHEMA_MISMATCH/, JSON.stringify(data));
    assert.throws(() => featureOf({ st: 0, msg: '' }), /SCHEMA_MISMATCH/);
});

test('competitors: permissionOf, productsOf and shopsOf are the readers the staged track-competitor stands on', () => {
    assert.equal(permissionOf(ok(PERMISSION)).competitionLiveModifyNowCnt, 28);
    assert.deepEqual(productsOf(ok(productsData({ selected_product: [], expired_product: [] }))), { hasMask: true, tracked: [], expired: [] });
    assert.equal(shopsOf(ok(shopsData())).limit, 5);
    assert.throws(() => shopsOf({ st: 0, msg: '', data: [] }), /SCHEMA_MISMATCH/);
});

test('competitors --part: one of the four requests only; anything else (prototype keys, "all", empty) is a usage error before a transport exists', async () => {
    for (const [part, path, key] of [['feature', PATHS.feature, 'feature'], ['shops', PATHS.shops, 'shops'], ['products', PATHS.products, 'products'], ['permission', PATHS.permission, 'permission']]) {
        const fake = fakeTransport(platform());
        const r = await run(['compass', 'competitors', '--part', part], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), [path], part);
        assert.deepEqual(Object.keys(r.json()).filter((k) => ['feature', 'shops', 'products', 'permission'].includes(k)), [key], `only ${part} is in the result`);
        const raw = await run(['compass', 'competitors', '--part', part, '--raw'], fakeTransport(platform()));
        assert.deepEqual(Object.keys(raw.json().response), [part], `--raw keeps only the part that was read (${part})`);
    }
    // a refusal in the part that was not asked for cannot happen: it is not requested
    const refused = { st: 100704, msg: '服务器错误' };
    const fake = fakeTransport(platform({ feature: refused, products: refused, permission: refused }));
    const ok1 = await run(['compass', 'competitors', '--part', 'shops'], fake);
    assert.equal(ok1.code, 0, ok1.err);
    assert.equal(fake.sent.length, 1);
    const never = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const part of ['all', '', 'Shops', 'constructor', 'toString', '__proto__', 'hasOwnProperty', 'shops,products']) {
        const r = await run(['compass', 'competitors', '--part', part], never);
        assert.equal(r.code, 2, `--part "${part}"`);
    }
    assert.equal(never.sent.length, 0);
    assert.equal(never.box.made, 0);
});
