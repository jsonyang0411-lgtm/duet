import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as candidates from '../src/commands/qianchuan/plan-product-candidates.mjs';
import {
    AUTH_ACTIONS, GRAY_OUT_TEXTS, PAGE_TEXTS, PLAN_TEXTS, SHOP_PLAN_NOTICE, availability, planOrAuthReason, pickerQuery, shownReason,
} from '../src/commands/qianchuan/product-picker.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { drive, flush, gateRequests } from './paging-helpers.mjs';

// qianchuan plan-product-candidates: the 推商品 create page's product picker (its 「添加商品」 drawer). Every id, name and number here is made up; the answers
// have the structure the page's own code reads (no capture holds list-products), the account answers the structure the captures showed.
// The fixtures give each field of a row a value of its own, so that a projection reading the wrong field cannot pass.

const COMMANDS = { qianchuan: { 'plan-product-candidates': candidates } };
const CMD = ['qianchuan', 'plan-product-candidates'];
const AAVID = '5550001';
const GFV = '9.9.9.1';
const AWEME = '9200000000000011';
const AWEME2 = '9200000000000012';
const SHOP_NAME = '测试店铺甲乙丙';
const P = {
    userInfo: '/ad/api/v1/account/user/info',
    whitelist: '/ad/api/v1/account/user/get-whitelist',
    aweme: '/ad/api/creation/v1/aweme/get-aweme-list-v2',
    list: '/ad/api/creation/v1/product/list-products',
};
const pid = (n) => String(3000000000000000000n + BigInt(n));

/** A get-aweme-list-v2 row (marGoal 1) as the captures showed it; the ids follow userId. */
const awemeRow = (userId = AWEME, over = {}) => ({
    userId, hasShopPermission: true,
    awemeUserInfo: { id: userId, name: '测试昵称', uniqueId: 'ceshi_unique', showId: 'ceshi_show', shortId: 'ceshi_short' },
    authTypes: [2], highestAuthType: 5, authStatus: 2, multiAwemeUniPromAuthStatus: 1, startTime: '0', endTime: '1900000000',
    isAwemeC: false, isCancellationProgress: false,
    allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false },
    productUniPromApplyInfo: { applyType: 0, canApply: false, canControl: false, hasApplied: false, hasAuthorized: true },
    productUniPromInfo: { isAllowMall: false },
    ...over,
});

/** One row of productListInfos: { productInfo, channel?, grayOutCheckResults? }, each field with a value of its own. `info` / `row` change it. */
const prod = (n, { info = {}, row = {} } = {}) => ({
    productInfo: {
        id: pid(n), productId: pid(n), name: `测试商品${n}`, priceLower: 1000 + n * 7, sellNum: 50 + n, purchasableStockNum: 900 + n, auditTime: String(1780000000 + n * 3600),
        categoryDetail: { firstCname: '一级测试', secondCname: '二级测试', thirdCname: `三级测试${n}`, fourthCname: '' },
        ecpProductTagText: [{ label: `测试标签${n}`, desc: '' }],
        isInUniPromShop: false, isCreateRoi2Limit: false, hasRelatedStarTask: false, shopName: SHOP_NAME,
        ...info,
    },
    ...row,
});

/** A fresh fake platform: what each read answers. `list` (when set) is the whole JSON of list-products, per page. */
function fresh(over = {}) {
    return {
        accountInfo: { ecpAccountType: 1 },
        whitelist: { inStarWhiteList: false, inStarOrAllianceWhiteList: false, dualCommissionCreationDeliveryLogic: false, hitProductNobidAllowList: false },
        awemes: [awemeRow()],
        products: [prod(1), prod(2), prod(3)],
        total: undefined, // pagination.totalNum; default the number of products
        over: undefined, search: undefined, list: undefined,
        ...over,
    };
}

const ok = (data) => ({ status_code: 0, message: 'success', data });
const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const pathOf = (req) => new URL(req.url).pathname;
const clone = (x) => JSON.parse(JSON.stringify(x));

function answer(state, req) {
    const p = pathOf(req);
    const query = q(req);
    if (p === P.userInfo) return ok({ accountInfo: { advId: AAVID, ...state.accountInfo }, shopInfo: { shopId: '7770001' } });
    if (p === P.whitelist) return ok(state.whitelist);
    if (p === P.aweme) {
        const page = Number(query.page);
        const size = Number(query.pageSize);
        return ok({ bindAwemeUserInfos: state.awemes.slice((page - 1) * size, page * size), pagination: { page: query.page, pageSize: query.pageSize, totalPage: '1', totalNum: String(state.awemes.length) } });
    }
    if (p === P.list) {
        const page = Number(query.page);
        if (state.list) return typeof state.list === 'function' ? state.list(page, query) : state.list;
        const size = Number(query.pageSize);
        const rows = state.products.slice((page - 1) * size, page * size);
        const total = state.total ?? state.products.length;
        return ok({
            productListInfos: rows, pagination: { page: String(page), pageSize: String(size), totalPage: String(Math.ceil(total / size)), totalNum: String(total), cursor: '', hasMore: page * size < total },
            productTagDescs: [], extra: {},
            ...(state.over === undefined ? {} : { overCreateRoi2LimitProduct: state.over }),
            ...(state.search === undefined ? {} : { searchProductCheckResults: state.search }),
        });
    }
    throw new Error(`unexpected request ${req.method} ${p}`);
}

/** A transport that answers from the fake platform and records what was asked; `close` calls are counted. */
function fakeTransport(state, { pageContext = { aavid: AAVID, gfversion: GFV }, raw = null } = {}) {
    const sent = [];
    const counters = { closed: 0, made: 0 };
    return {
        sent, counters,
        make: () => {
            counters.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    if (raw) {
                        const r = raw(req, sent.length);
                        if (r) return { responseURL: req.url, headerNames: [], ...r };
                    }
                    const out = answer(state, req);
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return pageContext; },
                close() { counters.closed += 1; },
            };
        },
    };
}

async function run(argv, fake) {
    const out = [];
    const err = [];
    const code = await main([...CMD, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const listCalls = (fake) => fake.sent.filter((r) => pathOf(r) === P.list);
const rowOf = (r, n) => r.json().rows.find((x) => x.productId === pid(n));

// ---------------------------------------------------------------------------------------------------------------------
// The requests

test('the reads in the page\'s order: user/info and get-whitelist with the account only, the 抖音号 list, then list-products with the drawer\'s own query', async () => {
    const fake = fakeTransport(fresh());
    const r = await run(['--aweme', AWEME], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((req) => `${req.method} ${pathOf(req)}`), [`GET ${P.userInfo}`, `GET ${P.whitelist}`, `GET ${P.aweme}`, `GET ${P.list}`]);
    assert.deepEqual(q(fake.sent[0]), { aavid: AAVID }, 'user/info: the account only, as the page\'s start-up request');
    assert.deepEqual(q(fake.sent[1]), { aavid: AAVID }, 'get-whitelist: the account only');
    assert.deepEqual(q(fake.sent[2]), { page: '1', pageSize: '10', marGoal: '1', entry: '1', action: '1', needCanApply: '0', aavid: AAVID, gfversion: GFV });
    const list = fake.sent[3];
    assert.equal(list.body, null, 'a GET without a body');
    // every key, its value and the page's key order (the tab's fetch params, then module 88089's), aavid and gfversion appended last
    assert.deepEqual([...new URL(list.url).searchParams.entries()], [
        ['keyword', ''], ['sortField', 'audit_time'], ['sortType', 'desc'], ['page', '1'], ['pageSize', '30'],
        ['awemeId', AWEME], ['tab', '1'], ['isAwemeSingleVideoAuth', '0'], ['createRoi2LimitProduct', 'true'], ['filterNotDeliveryProduct', 'false'],
        ['needRoi2ShopAuthInitStatus', 'false'], ['needCosRatio', 'false'], ['needUniPromShopInfo', 'true'], ['isNeedImageAggregateProduct', 'true'],
        ['useProductListInfo', 'true'], ['needUnadvertisedDays', 'false'], ['campaignTypeView', '1'], ['campaignScene', '0'], ['needRoi2LimitStatus', 'false'],
        ['needCreateRoi2LimitStatus', 'true'], ['adlabMode', '1'], ['needShopLimitStatus', 'true'], ['needRelatedStarTask', 'false'], ['needDrivenUsers', 'false'],
        ['needCanDeliveryVerticalImage', 'true'], ['aavid', AAVID], ['gfversion', GFV],
    ]);
    assert.ok(!/paginationType|sceneSource/.test(list.url), 'the keys the page leaves undefined are not sent');
    assert.equal(fake.counters.closed, 1, 'the transport is closed');
    const res = r.json();
    assert.equal(res.command, 'plan-product-candidates');
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [3, 3, true, 1]);
    assert.equal(res.picker.undeliveredOnly, true);
    assert.equal(res.picker.request.createRoi2LimitProduct, true);
});

test('the account\'s flags and the 抖音号 decide the request as the drawer decides it: single-video auth, 星选, 佣金率 (a 联盟达人 with either whitelist flag)', async () => {
    const state = fresh({
        whitelist: { inStarWhiteList: true, inStarOrAllianceWhiteList: false, dualCommissionCreationDeliveryLogic: true },
        awemes: [awemeRow(AWEME, { authTypes: [3, 4], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } })],
    });
    const fake = fakeTransport(state);
    const r = await run(['--aweme', AWEME], fake);
    assert.equal(r.code, 0, r.err);
    const query = q(listCalls(fake)[0]);
    assert.equal(query.isAwemeSingleVideoAuth, '1', 'authTypes has 4 (合作达人-单个作品)');
    assert.equal(query.needRelatedStarTask, 'true', 'whitelist inStarWhiteList');
    assert.equal(query.needCosRatio, 'true', 'a 联盟达人 and dualCommissionCreationDeliveryLogic');
    assert.deepEqual(r.json().aweme, { found: true, eligible: true, ineligibleReason: null, authTypes: [3, 4], official: false, singleVideoAuth: true });

    // the 佣金率 needs the 联盟达人: the same flags on a 抖音号 that is not one ask none
    const plain = fakeTransport(fresh({ whitelist: { inStarOrAllianceWhiteList: true, dualCommissionCreationDeliveryLogic: true } }));
    await run(['--aweme', AWEME], plain);
    assert.equal(q(listCalls(plain)[0]).needCosRatio, 'false');
    // the other whitelist flag does it as well — and it is not the 星选 flag: needRelatedStarTask is inStarWhiteList alone (module 82355's initializer)
    const other = fakeTransport(fresh({ whitelist: { inStarWhiteList: false, inStarOrAllianceWhiteList: true }, awemes: [awemeRow(AWEME, { authTypes: [1], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: true } })] }));
    const o = await run(['--aweme', AWEME], other);
    assert.equal(o.code, 0, o.err);
    assert.equal(q(listCalls(other)[0]).needCosRatio, 'true');
    assert.equal(q(listCalls(other)[0]).needRelatedStarTask, 'false', 'inStarOrAllianceWhiteList does not ask 星选');
});

test('「只看未投放商品」: on when the drawer opens (createRoi2LimitProduct true); --include-delivered sends false; a supermarket supplier has no such box and sends false', async () => {
    // on by default: the result says so, and says that what the platform leaves out is inferred, not seen
    const on = await run(['--aweme', AWEME], fakeTransport(fresh()));
    assert.equal(on.code, 0, on.err);
    const filterCaveat = on.json().caveats.find((c) => c.includes(PAGE_TEXTS.undeliveredOnly));
    assert.ok(filterCaveat, 'a caveat about the filter when it was on');
    assert.match(filterCaveat, /inferred/, 'what the filter leaves out is an inference');
    assert.match(filterCaveat, /limit-product-filter/, 'the inference names its grounds');
    assert.match(filterCaveat, /not seen live/);
    assert.doesNotMatch(filterCaveat, /are left out by the platform/, 'not stated as a fact');

    const off = fakeTransport(fresh());
    const r = await run(['--aweme', AWEME, '--include-delivered'], off);
    assert.equal(r.code, 0, r.err);
    assert.equal(q(listCalls(off)[0]).createRoi2LimitProduct, 'false');
    assert.equal(r.json().picker.undeliveredOnly, false);
    assert.equal(r.json().picker.undeliveredOnlyDefault, true);
    assert.ok(!r.json().caveats.some((c) => c.includes(PAGE_TEXTS.undeliveredOnly)), 'no caveat about the filter when it was off');

    for (const flag of ['supermarket_supplier_adv', 'supermarket_brand_shop_supplier_adv']) {
        const sup = fakeTransport(fresh({ whitelist: { [flag]: true } }));
        const s = await run(['--aweme', AWEME], sup);
        assert.equal(s.code, 0, s.err);
        assert.equal(q(listCalls(sup)[0]).createRoi2LimitProduct, 'false', flag);
        assert.deepEqual([s.json().picker.undeliveredOnly, s.json().picker.undeliveredFilterOffered, s.json().picker.undeliveredOnlyDefault], [false, false, false], flag);
    }
});

test('the platform\'s "not all filtered" flag is reported with the page\'s own hint when the filter was on, and not when it was off', async () => {
    const fake = fakeTransport(fresh({ over: true }));
    const r = await run(['--aweme', AWEME], fake);
    assert.equal(r.json().picker.undeliveredNotFiltered, PAGE_TEXTS.undeliveredNotFiltered);
    assert.ok(r.json().caveats.some((c) => c.includes(PAGE_TEXTS.undeliveredNotFiltered)));
    const off = await run(['--aweme', AWEME, '--include-delivered'], fakeTransport(fresh({ over: true })));
    assert.equal(off.json().picker.undeliveredNotFiltered, null);
    // the page shows its hint only with the box ticked AND the answer saying so (module 98424: modelValue && overCreateRoi2LimitProduct)
    assert.ok(!off.json().caveats.some((c) => c.includes(PAGE_TEXTS.undeliveredNotFiltered)), 'no "not all filtered" caveat when the filter was off');
    const no = await run(['--aweme', AWEME], fakeTransport(fresh({ over: false })));
    assert.equal(no.json().picker.undeliveredNotFiltered, null);
    assert.ok(!no.json().caveats.some((c) => c.includes(PAGE_TEXTS.undeliveredNotFiltered)));
});

// ---------------------------------------------------------------------------------------------------------------------
// Paging

test('paging as the page pages: page numbers from 1, page size 30 by default (or 10 / 20, the pager\'s other sizes), to the answer\'s own total', async () => {
    const products = Array.from({ length: 65 }, (_, i) => prod(i + 1));
    const fake = fakeTransport(fresh({ products }));
    const r = await run(['--aweme', AWEME], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(listCalls(fake).map((req) => [q(req).page, q(req).pageSize]), [['1', '30'], ['2', '30'], ['3', '30']]);
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().pages], [65, 65, true, 3]);
    assert.deepEqual(r.json().rows.map((x) => x.productId), products.map((p) => p.productInfo.id));

    const small = fakeTransport(fresh({ products }));
    const s = await run(['--aweme', AWEME, '--page-size', '20'], small);
    assert.deepEqual(listCalls(small).map((req) => q(req).page), ['1', '2', '3', '4']);
    assert.equal(s.json().returned, 65);

    const limited = fakeTransport(fresh({ products }));
    const l = await run(['--aweme', AWEME, '--limit', '10'], limited);
    assert.equal(listCalls(limited).length, 1);
    assert.deepEqual([l.json().returned, l.json().complete], [10, false]);

    const capped = fakeTransport(fresh({ products }));
    const c = await run(['--aweme', AWEME, '--max-pages', '2'], capped);
    assert.deepEqual([listCalls(capped).length, c.json().returned, c.json().complete], [2, 60, false]);
});

test('a short page does not end the read while the total says more; rows the total does not cover, a repeated id and a repeated page are never "complete"', async () => {
    const ten = (from) => Array.from({ length: 10 }, (_, i) => prod(from + i));
    // page 2 is short, page 3 empty: the read goes on to page 3 and is not complete
    const short = fakeTransport(fresh({
        list: (page) => ok({ productListInfos: page === 1 ? ten(1) : page === 2 ? [prod(11), prod(12), prod(13)] : [], pagination: { totalNum: '25' } }),
    }));
    const s = await run(['--aweme', AWEME, '--page-size', '10'], short);
    assert.equal(s.code, 0, s.err);
    assert.deepEqual(listCalls(short).map((req) => q(req).pageSize), ['10', '10', '10']);
    assert.deepEqual([listCalls(short).length, s.json().returned, s.json().complete], [3, 13, false]);

    // the same product id on two pages
    const dup = fakeTransport(fresh({ list: (page) => ok({ productListInfos: page === 1 ? ten(1) : [...ten(11).slice(0, 9), prod(2, { info: { name: '另一行' } })], pagination: { totalNum: '20' } }) }));
    const d = await run(['--aweme', AWEME, '--page-size', '10'], dup);
    assert.deepEqual([d.json().complete, d.json().duplicateIds], [false, [pid(2)]]);

    // more rows than the total
    const over = fakeTransport(fresh({ list: () => ok({ productListInfos: [prod(1), prod(2), prod(3)], pagination: { totalNum: '2' } }) }));
    const o = await run(['--aweme', AWEME], over);
    assert.deepEqual([o.json().complete, o.json().totalExceeded], [false, { reported: 2, returned: 3 }]);

    // a platform that answers page 1 again: refused, nothing printed
    const same = fakeTransport(fresh({ list: () => ok({ productListInfos: ten(1), pagination: { totalNum: '90' } }) }));
    const x = await run(['--aweme', AWEME, '--page-size', '10'], same);
    assert.equal(x.code, 1);
    assert.match(x.err, /\[SCHEMA_MISMATCH\].*page 2 opens with the same first row as page 1/);
    assert.equal(x.out, '');
});

test('an empty listing is an empty list with a total of 0 — and a listing without productListInfos or without its total is not one', async () => {
    const empty = await run(['--aweme', AWEME], fakeTransport(fresh({ products: [] })));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual([empty.json().total, empty.json().returned, empty.json().complete, empty.json().rows], [0, 0, true, []]);
    assert.deepEqual(empty.json().summary, { available: 0, unavailable: 0, unavailableBecause: {}, inShopPlan: 0, flagsSent: { isCreateRoi2Limit: 0, isRoi2Limit: 0, isInUniPromShop: 0 } });
});

// ---------------------------------------------------------------------------------------------------------------------
// The rows: what the page shows

test('a row as projected: the product\'s own figures, the page\'s price (fen ÷ 100), category and tags; the shop name is not printed', async () => {
    const fake = fakeTransport(fresh());
    const r = await run(['--aweme', AWEME], fake);
    const row = rowOf(r, 2);
    assert.deepEqual(row, {
        productId: pid(2), name: '测试商品2', priceYuan: 10.14, sellNum: 52, stock: 902, firstListedAt: '2026-05-29 06:26:40',
        category: '三级测试2', tags: ['测试标签2'], channel: null,
        available: true, unavailableBecause: [], reason: null, inShopPlan: false,
        existingPlans: { custom: null, nobid: null, overall: null }, shopAuthorization: null, grayOut: [],
        flags: { isCreateRoi2Limit: false, isRoi2Limit: null }, starTask: false,
    });
    assert.ok(!r.out.includes(SHOP_NAME), 'the shop name is not in the result');
    assert.ok(!r.out.includes(AWEME), 'the 抖音号 id is not in the result');
    assert.ok(!r.out.includes(AAVID), 'the account is not in the result');
    for (const canary of ['测试昵称', 'ceshi_unique', 'ceshi_show', 'ceshi_short', '7770001']) assert.ok(!r.out.includes(canary) && !r.err.includes(canary), `the 抖音号's names and the shop id are not printed (${canary})`);
    assert.equal(r.err, '', 'nothing on stderr');
    assert.deepEqual(r.json().summary, { available: 3, unavailable: 0, unavailableBecause: {}, inShopPlan: 0, flagsSent: { isCreateRoi2Limit: 3, isRoi2Limit: 0, isInUniPromShop: 3 } });
});

test('the figures as the page prints them: price text and 0, sales and stock as sent, a 0 listing time, the category levels, an id named once', async () => {
    const products = [
        prod(1, { info: { priceLower: '2599', sellNum: '1万+', purchasableStockNum: '0', auditTime: '0', categoryDetail: { firstCname: 'A', secondCname: 'B', thirdCname: 'C', fourthCname: 'D' } } }),
        prod(2, { info: { priceLower: 0, sellNum: undefined, purchasableStockNum: undefined, auditTime: 1780003600, categoryDetail: { firstCname: 'A', secondCname: 'B', thirdCname: '', fourthCname: '' } } }),
        // the page prints the fourth level unless it is exactly "": an absent fourth level prints nothing (module 15598 `H8`)
        prod(3, { info: { priceLower: undefined, categoryDetail: { firstCname: 'A', secondCname: 'B', thirdCname: 'C' }, ecpProductTagText: undefined } }),
        prod(4, { info: { id: undefined, categoryDetail: undefined } }),
        prod(5, { info: { productId: undefined, name: null } }),
        // "0" is truthy to the page: it prints 0, not "-"; 1999.6 fen is rounded to the fen
        prod(6, { info: { priceLower: '0', auditTime: '' } }),
        prod(7, { info: { priceLower: 1999.6, auditTime: 0 } }),
    ];
    const r = await run(['--aweme', AWEME], fakeTransport(fresh({ products })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([rowOf(r, 6).priceYuan, rowOf(r, 6).firstListedAt, rowOf(r, 7).priceYuan, rowOf(r, 7).firstListedAt], [0, null, 20, null]);
    assert.deepEqual([rowOf(r, 1).priceYuan, rowOf(r, 1).sellNum, rowOf(r, 1).stock, rowOf(r, 1).firstListedAt, rowOf(r, 1).category], [25.99, '1万+', '0', null, 'D']);
    assert.deepEqual([rowOf(r, 2).priceYuan, rowOf(r, 2).sellNum, rowOf(r, 2).stock, rowOf(r, 2).firstListedAt, rowOf(r, 2).category], [null, null, null, '2026-05-29 05:26:40', 'B']);
    assert.deepEqual([rowOf(r, 3).priceYuan, rowOf(r, 3).category, rowOf(r, 3).tags], [null, null, []]);
    assert.deepEqual([rowOf(r, 4).productId, rowOf(r, 4).category], [pid(4), null], 'productId alone names the product');
    assert.deepEqual([rowOf(r, 5).productId, rowOf(r, 5).name], [pid(5), null], 'id alone names the product; a null name is null');
});

test('a 渠道品: the channel item\'s own figures, its nested channel id and type (商家自卖 / 达人自播), and its putStatus "1" makes the row unavailable', async () => {
    const channel = (n, over = {}) => ({
        name: `测试渠道品${n}`, priceLower: 3000 + n, sellNum: 70 + n, purchasableStockNum: 40 + n, auditTime: '1780000000', channelEndTime: '1790000000', putStatus: '0',
        channel: { channelId: `8800000000000000${n}`, channelType: 3 }, ...over,
    });
    const products = [
        prod(1, { row: { channel: channel(1) } }),
        prod(2, { row: { channel: channel(2, { putStatus: '1', channel: { channelId: 88000002, channelType: 4 } }) } }),
        prod(3, { row: { channel: channel(3, { channel: undefined, putStatus: undefined }) } }),
    ];
    const r = await run(['--aweme', AWEME], fakeTransport(fresh({ products })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(rowOf(r, 1).channel, {
        channelId: '88000000000000001', channelType: 3, channelTypeName: '商家自卖', putStatus: '0', unavailable: false, endsAt: '2026-09-21 22:13:20',
        name: '测试渠道品1', priceYuan: 30.01, sellNum: 71, stock: 41, firstListedAt: '2026-05-29 04:26:40',
    });
    assert.equal(rowOf(r, 1).available, true);
    assert.equal(rowOf(r, 1).sellNum, 51, 'the product\'s own figures stay at the top');
    assert.deepEqual([rowOf(r, 2).available, rowOf(r, 2).unavailableBecause, rowOf(r, 2).channel.channelId, rowOf(r, 2).channel.channelTypeName], [false, ['channel-unavailable'], '88000002', '达人自播']);
    assert.deepEqual([rowOf(r, 2).channel.putStatus, rowOf(r, 2).channel.unavailable], ['1', true], 'the channel item says why');
    assert.deepEqual([rowOf(r, 3).channel.channelId, rowOf(r, 3).channel.putStatus, rowOf(r, 3).available], [null, null, true]);
});

// ---------------------------------------------------------------------------------------------------------------------
// Availability and the reason, as the page decides them

test('availability: each of the page\'s terms alone makes a product unavailable, and a row names every term that holds', async () => {
    const products = [
        prod(1, { row: { grayOutCheckResults: [{ type: 23, desc: '平台的话' }] } }),
        prod(2, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: '1000000000000000201' } }),
        prod(3, { info: { isRoi2Limit: true } }),
        prod(4, { row: { channel: { putStatus: '1' } } }),
        prod(5, { info: { roi2ShopAuthStatus: -1 } }),
        prod(6, { info: { isCreateRoi2Limit: true, isRoi2Limit: true, roi2ShopAuthStatus: 2 }, row: { grayOutCheckResults: [{ type: 8 }], channel: { putStatus: '1' } } }),
        prod(7),
    ];
    const r = await run(['--aweme', AWEME], fakeTransport(fresh({ products })));
    assert.equal(r.code, 0, r.err);
    const why = (n) => rowOf(r, n).unavailableBecause;
    assert.deepEqual(why(1), ['gray-out']);
    assert.deepEqual(why(2), ['existing-plan']);
    assert.deepEqual(why(3), ['roi2-limit']);
    assert.deepEqual(why(4), ['channel-unavailable']);
    assert.deepEqual(why(5), ['shop-authorization']);
    assert.deepEqual(why(6), ['gray-out', 'existing-plan', 'roi2-limit', 'channel-unavailable', 'shop-authorization']);
    assert.equal(rowOf(r, 6).reason.kind, 'shop-authorization', 'the page writes the authorization sentence before the gray-out one');
    assert.equal(rowOf(r, 1).reason.kind, 'gray-out');
    assert.deepEqual(why(7), []);
    assert.deepEqual(r.json().rows.map((x) => x.available), [false, false, false, false, false, false, true]);
    assert.deepEqual(r.json().summary.unavailableBecause, { 'gray-out': 2, 'existing-plan': 2, 'roi2-limit': 2, 'channel-unavailable': 2, 'shop-authorization': 2 });
    assert.deepEqual([r.json().summary.available, r.json().summary.unavailable], [1, 6]);
});

test('gray-out: the page\'s words for a known type, else the platform\'s desc, else nothing — and then the row stays available; only the first check counts', async () => {
    const products = [
        prod(1, { row: { grayOutCheckResults: [{ type: 23, desc: '平台另说' }] } }),
        prod(2, { row: { grayOutCheckResults: [{ type: 10, desc: '平台的原话甲' }] } }),
        prod(3, { row: { grayOutCheckResults: [{ type: 999 }] } }),
        prod(4, { row: { grayOutCheckResults: [{ type: 999 }, { type: 8 }] } }),
        prod(5, { row: { grayOutCheckResults: [{ type: '7' }] } }),
        prod(6, { row: { grayOutCheckResults: [] }, info: { grayOutCheckResults: [{ type: 8 }] } }),
        prod(7, { info: { grayOutCheckResults: [{ type: 26 }] } }),
        prod(8, { row: { grayOutCheckResults: [{ type: 24, desc: '平台的原话乙' }] } }),
        // an empty desc is no words (the page: `t[0].desc && …`): a type without words of the page's own and an empty desc neither shows nor disables
        prod(9, { row: { grayOutCheckResults: [{ type: 24, desc: '' }] } }),
    ];
    const r = await run(['--aweme', AWEME], fakeTransport(fresh({ products })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([rowOf(r, 9).available, rowOf(r, 9).unavailableBecause, rowOf(r, 9).reason], [true, [], null], 'an empty desc');
    assert.deepEqual(rowOf(r, 9).grayOut, [{ type: 24, typeName: 'CreateRoi2Limit', text: null, from: null }]);
    assert.deepEqual(rowOf(r, 1).reason, { kind: 'gray-out', type: 23, typeName: 'Roi2Limit', text: GRAY_OUT_TEXTS[23], from: 'page', blocks: true });
    assert.deepEqual(rowOf(r, 2).reason, { kind: 'gray-out', type: 10, typeName: 'HasNoProductName', text: '平台的原话甲', from: 'platform', blocks: true });
    assert.deepEqual([rowOf(r, 3).available, rowOf(r, 3).reason], [true, null], 'an unknown type without a desc: no text, so the page does not disable the row');
    assert.deepEqual(rowOf(r, 3).grayOut, [{ type: 999, typeName: null, text: null, from: null }]);
    assert.deepEqual([rowOf(r, 4).available, rowOf(r, 4).grayOut.length], [true, 2], 'the page reads only the first check');
    assert.equal(rowOf(r, 5).reason.text, GRAY_OUT_TEXTS[7], 'a type sent as text is looked up as the page looks it up');
    assert.equal(rowOf(r, 6).available, true, 'the row\'s own (empty) list replaces the product\'s (module 88089 `f`)');
    assert.deepEqual([rowOf(r, 7).available, rowOf(r, 7).reason.typeName], [false, 'NotDouMarketProduct'], 'without a row list the product keeps its own');
    assert.deepEqual(rowOf(r, 8).reason, { kind: 'gray-out', type: 24, typeName: 'CreateRoi2Limit', text: '平台的原话乙', from: 'platform', blocks: true }, 'the page has a name but no words for CreateRoi2Limit');
    // the page has words of its own for exactly these eight types (table `pe` of module 63558)
    assert.deepEqual(Object.keys(GRAY_OUT_TEXTS).map(Number).sort((a, b) => a - b), [3, 6, 7, 8, 15, 23, 25, 26]);
});

test('existing plans: every sentence of module 39349, by which plans hold the product; the plan ids are reported; isCreateRoi2Limit alone has no sentence', async () => {
    const C = '1000000000000000301';
    const N = '1000000000000000302';
    const O = '1000000000000000303';
    const products = [
        prod(1, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C } }),
        prod(2, { info: { isCreateRoi2Limit: true, createRoi2LimitAdIdByNobid: N } }),
        prod(3, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, createRoi2LimitAdIdByNobid: N } }),
        prod(4, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, createOverallMarketingLimitAdId: O } }),
        prod(5, { info: { isCreateRoi2Limit: true, createRoi2LimitAdIdByNobid: N, createOverallMarketingLimitAdId: O } }),
        prod(6, { info: { isCreateRoi2Limit: true } }),
        prod(7, { info: { isCreateRoi2Limit: false, createRoi2LimitAdId: C } }),
        // all three: the page's last override wins (乘方 and 放量); the links it shows are the 放量 and the 乘方 plan (the 控成本 id goes into the 乘方 branch)
        prod(8, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, createRoi2LimitAdIdByNobid: N, createOverallMarketingLimitAdId: O } }),
        // "" is no plan id (the page tests each id for truth): not a changed answer
        prod(9, { info: { isCreateRoi2Limit: false, createRoi2LimitAdId: '', createRoi2LimitAdIdByNobid: '', createOverallMarketingLimitAdId: '' } }),
        prod(10, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: '', createRoi2LimitAdIdByNobid: '', createOverallMarketingLimitAdId: '' } }),
    ];
    const r = await run(['--aweme', AWEME, '--include-delivered'], fakeTransport(fresh({ products })));
    assert.equal(r.code, 0, r.err);
    const reason = (n) => rowOf(r, n).reason;
    assert.deepEqual(reason(8), { kind: 'existing-plan', text: PLAN_TEXTS.overallAndNobid, blocks: true, existingPlans: [{ kind: 'nobid', adId: N }, { kind: 'overall', adId: O }] });
    assert.deepEqual([rowOf(r, 9).available, rowOf(r, 9).existingPlans, reason(9)], [true, { custom: null, nobid: null, overall: null }, null], 'empty plan ids');
    assert.deepEqual([rowOf(r, 10).available, rowOf(r, 10).existingPlans, reason(10)], [false, { custom: null, nobid: null, overall: null }, null], 'the flag with empty plan ids: disabled, no sentence');
    assert.deepEqual(reason(1), { kind: 'existing-plan', text: PLAN_TEXTS.custom, blocks: true, existingPlans: [{ kind: 'custom', adId: C }] });
    assert.equal(reason(1).text, '当前商品在该抖音号下已存在全域推商品-控成本投放计划');
    assert.deepEqual([reason(2).text, reason(2).existingPlans], [PLAN_TEXTS.nobid, [{ kind: 'nobid', adId: N }]]);
    assert.deepEqual([reason(3).text, reason(3).existingPlans.length], [PLAN_TEXTS.customAndNobid, 2]);
    assert.deepEqual([reason(4).text, reason(4).existingPlans], [PLAN_TEXTS.overall, [{ kind: 'overall', adId: O }]]);
    assert.equal(reason(5).text, PLAN_TEXTS.overallAndNobid);
    assert.deepEqual([rowOf(r, 6).available, reason(6)], [false, null], 'disabled by the flag, but the page has no sentence without a plan id');
    assert.deepEqual([rowOf(r, 7).available, reason(7)], [true, null], 'a plan id without the flag neither disables the row nor shows a sentence');
    assert.deepEqual(rowOf(r, 3).existingPlans, { custom: C, nobid: N, overall: null });
    assert.deepEqual(rowOf(r, 1).flags, { isCreateRoi2Limit: true, isRoi2Limit: null });
});

test('the shop\'s 全域 authorization: the page\'s four sentences and actions, 官方 or not, its init status; the shop name is never printed', async () => {
    const products = [
        prod(1, { info: { roi2ShopAuthStatus: -1 } }),
        prod(2, { info: { roi2ShopAuthStatus: 2, roi2ShopAuthInitStatus: 1 } }),
        prod(3, { info: { roi2ShopAuthStatus: 4, roi2ShopAuthInitStatus: 2 } }),
        prod(4, { info: { roi2ShopAuthStatus: -1, roi2ShopAuthInitStatus: 3 } }),
        prod(5, { info: { roi2ShopAuthStatus: 3 } }),
        prod(6, { info: { roi2ShopAuthStatus: 1 } }),
        prod(7, { info: { roi2ShopAuthStatus: 2, roi2ShopAuthInitStatus: 9 } }),
        prod(8, { info: { roi2ShopAuthStatus: -1, shopName: undefined } }),
    ];
    const plainAweme = await run(['--aweme', AWEME], fakeTransport(fresh({ products })));
    assert.equal(plainAweme.code, 0, plainAweme.err);
    const reason = (r, n) => rowOf(r, n).reason;
    assert.deepEqual(reason(plainAweme, 1), { kind: 'shop-authorization', text: AUTH_ACTIONS.Apply.text, blocks: true, shopNameOmitted: true, action: { kind: 'Apply', label: '点此申请' } });
    assert.deepEqual([reason(plainAweme, 2).action.kind, reason(plainAweme, 2).text], ['Dismiss', AUTH_ACTIONS.Dismiss.text]);
    assert.deepEqual([reason(plainAweme, 3).action, reason(plainAweme, 3).text], [{ kind: 'UnInitialized', label: '' }, AUTH_ACTIONS.UnInitialized.text]);
    assert.equal(reason(plainAweme, 4).action.kind, 'Apply');
    assert.deepEqual([rowOf(plainAweme, 5).available, reason(plainAweme, 5).action.kind, reason(plainAweme, 5).text], [false, 'Applying', AUTH_ACTIONS.Applying.text], 'Waiting (3): the application is pending');
    assert.deepEqual([rowOf(plainAweme, 6).available, reason(plainAweme, 6)], [true, null], 'Authorized');
    assert.deepEqual([rowOf(plainAweme, 7).available, reason(plainAweme, 7)], [false, null], 'an init status the page has no case for: no sentence, the row stays disabled');
    assert.equal(reason(plainAweme, 8).shopNameOmitted, undefined, 'no shop name, nothing omitted');
    assert.deepEqual(rowOf(plainAweme, 2).shopAuthorization, { status: 2, statusName: 'Expire', initStatus: 1, initStatusName: 'OfficialAuthInitialized' });
    assert.ok(!plainAweme.out.includes(SHOP_NAME));
    // an 官方 抖音号 without an init status is offered 「点此解除」 instead of 「点此申请」
    const official = await run(['--aweme', AWEME], fakeTransport(fresh({ products, awemes: [awemeRow(AWEME, { authTypes: [1] })] })));
    assert.deepEqual([reason(official, 1).action.kind, reason(official, 1).text], ['Dismiss', AUTH_ACTIONS.Dismiss.text]);
    assert.equal(reason(official, 4).action.kind, 'Apply', 'an init status decides before the 官方 test');
});

test('the page\'s own quirks are kept: roi2ShopAuthStatus 0 shows a sentence but does not disable; null status with no init status shows one too', async () => {
    const products = [prod(1, { info: { roi2ShopAuthStatus: 0 } }), prod(2, { info: { roi2ShopAuthStatus: null } }), prod(3, { info: { roi2ShopAuthStatus: null, roi2ShopAuthInitStatus: null } })];
    const r = await run(['--aweme', AWEME], fakeTransport(fresh({ products })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([rowOf(r, 1).available, rowOf(r, 1).reason.kind, rowOf(r, 1).reason.blocks], [true, 'shop-authorization', false]);
    assert.deepEqual([rowOf(r, 2).available, rowOf(r, 2).reason.action.kind], [true, 'Apply'], 'void 0 !== null: the page offers 「点此申请」');
    assert.deepEqual([rowOf(r, 3).available, rowOf(r, 3).reason], [true, null], 'a null init status maps to no action');
});

test('a flag sent as null is a flag not sent: flags shows null and summary.flagsSent does not count it', async () => {
    const products = [prod(1), prod(2), prod(3), prod(4, { info: { isCreateRoi2Limit: null, isInUniPromShop: null, isRoi2Limit: false } })];
    const r = await run(['--aweme', AWEME], fakeTransport(fresh({ products })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([rowOf(r, 4).flags, rowOf(r, 4).inShopPlan, rowOf(r, 4).available], [{ isCreateRoi2Limit: null, isRoi2Limit: false }, null, true]);
    assert.deepEqual(r.json().summary.flagsSent, { isCreateRoi2Limit: 3, isRoi2Limit: 1, isInUniPromShop: 3 });
});

test('全店托管: an available product in the shop\'s 全店托管 plan gets the page\'s notice (picking it takes it over); an unavailable one gets its own reason', async () => {
    const products = [
        prod(1, { info: { isInUniPromShop: true } }),
        prod(2, { info: { isInUniPromShop: true, isCreateRoi2Limit: true, createRoi2LimitAdId: '1000000000000000401' } }),
        prod(3, { info: { isInUniPromShop: true, roi2ShopAuthStatus: 0 } }),
        prod(4, { info: { isInUniPromShop: true }, row: { grayOutCheckResults: [{ type: 3 }] } }),
    ];
    const r = await run(['--aweme', AWEME, '--include-delivered'], fakeTransport(fresh({ products })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(rowOf(r, 1).reason, { kind: 'shop-plan', text: SHOP_PLAN_NOTICE, blocks: false });
    assert.equal(rowOf(r, 1).available, true);
    assert.equal(rowOf(r, 2).reason.kind, 'existing-plan', 'disabled: the notice is not shown');
    assert.equal(rowOf(r, 3).reason.kind, 'shop-plan', 'the notice comes before a sentence that does not disable');
    assert.deepEqual([rowOf(r, 4).reason.kind, rowOf(r, 4).reason.text], ['gray-out', GRAY_OUT_TEXTS[3]]);
    assert.equal(r.json().summary.inShopPlan, 4);
    assert.ok(r.json().caveats.some((c) => c.includes('排除商品')), 'the result says the exclusion list is not read');
    assert.ok(r.json().caveats.some((c) => c.includes('小店随心推')), 'the result says 小店随心推 orders are not read');
    // the 发布 dialog's whole sentence (module 7210): the standard plans paused by the mutual exclusion, the 随心推 orders ended — neither read here
    for (const half of ['受到互斥影响的标准投放计划将会暂停，可在全域计划未投放时手动恢复', '同时小店随心推订单将被终止，终止后不可恢复']) assert.ok(PAGE_TEXTS.publishNotice.includes(half), `the 发布 dialog's sentence has «${half}»`);
    const publish = r.json().caveats.find((c) => c.includes(PAGE_TEXTS.publishNotice));
    assert.ok(publish, 'the 发布 dialog\'s sentence, whole');
    assert.ok(publish.includes('reads neither the standard (标准投放) plans nor the 小店随心推 orders'), publish);
});

test('the rules as functions: availability, the sentence and its order follow the page\'s expressions', () => {
    assert.deepEqual(availability({ isCreateRoi2Limit: 1 }, null), { available: false, unavailableBecause: ['existing-plan'] }, 'the page tests the flag for truth');
    assert.deepEqual(availability({}, { putStatus: 1 }), { available: true, unavailableBecause: [] }, 'putStatus is compared with the TEXT "1"');
    assert.equal(planOrAuthReason({ isCreateRoi2Limit: true, createRoi2LimitAdId: '11' }, { official: false, enableRoi2ProductNobid: false }).text, PLAN_TEXTS.customWithoutNobid);
    assert.equal(planOrAuthReason({ isCreateRoi2Limit: false }, { official: false }), null);
    // an existing plan's sentence replaces an authorization sentence, the action stays
    const both = planOrAuthReason({ isCreateRoi2Limit: true, createRoi2LimitAdId: '11', roi2ShopAuthStatus: -1, shopName: '店' }, { official: false });
    assert.deepEqual([both.text, both.action.kind, both.shopNameOmitted], [PLAN_TEXTS.custom, 'Apply', false]);
    // a 放量 plan's sentence replaces it the same way: the shop's name is then no part of what the page writes
    const nobidOverAuth = planOrAuthReason({ isCreateRoi2Limit: true, createRoi2LimitAdIdByNobid: '12', roi2ShopAuthStatus: -1, shopName: '店' }, { official: false });
    assert.deepEqual([nobidOverAuth.text, nobidOverAuth.action.kind, nobidOverAuth.shopNameOmitted], [PLAN_TEXTS.nobid, 'Apply', false]);
    assert.equal(shownReason({ isInUniPromShop: true }, { available: false, official: false }), null, 'an unavailable product in the shop plan without another reason: nothing');
    assert.equal(pickerQuery({ page: 2, pageSize: 10, awemeId: '', singleVideoAuth: true, undeliveredOnly: false, needCosRatio: true, needRelatedStarTask: false }).needUniPromShopInfo, false, 'needUniPromShopInfo is !!awemeId');
});

// ---------------------------------------------------------------------------------------------------------------------
// The search box

test('--keyword goes into the query; a 19-digit id the platform does not list comes back with its reasons, read as the page reads them', async () => {
    const id = pid(42);
    const fake = fakeTransport(fresh({ products: [], search: [{ checkResults: [{ type: 23 }, { type: 77, desc: '平台说的原因' }, { type: 99 }] }, { checkResults: [{ type: 8 }] }] }));
    const r = await run(['--aweme', AWEME, '--keyword', ` ${id} `], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(q(listCalls(fake)[0]).keyword, id, 'trimmed');
    assert.deepEqual(r.json().search, {
        exactId: true, pageShowsReasons: true,
        reasons: [
            { type: 23, typeName: 'Roi2Limit', text: GRAY_OUT_TEXTS[23], from: 'page' },
            { type: 77, typeName: null, text: '平台说的原因', from: 'platform' },
            { type: 99, typeName: null, text: null, from: null },
        ],
    });
    assert.equal(r.json().picker.keyword, id);
    const name = await run(['--aweme', AWEME, '--keyword', '测试'], fakeTransport(fresh()));
    assert.deepEqual(name.json().search, { exactId: false, reasons: [], pageShowsReasons: false });
    const none = await run(['--aweme', AWEME], fakeTransport(fresh()));
    assert.equal(none.json().search, null);
});

test('the page shows the search reasons only when nothing is listed, the keyword is 19 digits and the answer has searchProductCheckResults (module 17334)', async () => {
    const id = pid(42);
    const checks = [{ checkResults: [{ type: 23 }] }];
    const search = async (keyword, state) => (await run(['--aweme', AWEME, '--keyword', keyword], fakeTransport(fresh(state)))).json().search;
    // a 19-digit id the platform lists: the list is shown, not the reasons
    const listed = await search(pid(1), { products: [prod(1)], search: checks });
    assert.deepEqual([listed.exactId, listed.pageShowsReasons], [true, false], 'a listed product');
    // nothing listed and no checks sent: the page writes 「未找到商品，请确认搜索内容是否正确」 instead
    assert.deepEqual(await search(id, { products: [] }), { exactId: true, reasons: [], pageShowsReasons: false }, 'no searchProductCheckResults');
    assert.deepEqual(await search(id, { products: [], search: [] }), { exactId: true, reasons: [], pageShowsReasons: false }, 'an empty searchProductCheckResults');
    // the page tests the outer list's length: an entry without checks still gets its 「原因如下」 line, over no reasons
    assert.deepEqual(await search(id, { products: [], search: [{ checkResults: [] }] }), { exactId: true, reasons: [], pageShowsReasons: true }, 'an entry without checks');
    // fewer than 19 digits is no product id to the page (module 15598 `DW`): 「未找到商品，请尝试通过商品ID精确搜索」
    const digits = await search('12345', { products: [], search: checks });
    assert.deepEqual([digits.exactId, digits.pageShowsReasons, digits.reasons.length], [false, false, 1], 'five digits');
    const twenty = await search(`${id}0`, { products: [], search: checks });
    assert.deepEqual([twenty.exactId, twenty.pageShowsReasons], [false, false], 'twenty digits');
});

// ---------------------------------------------------------------------------------------------------------------------
// The account and the 抖音号

test('a 抖音号 that is not bound for 推商品: AWEME_NOT_FOUND, no product request, and the id is not repeated anywhere', async () => {
    const fake = fakeTransport(fresh({ awemes: [awemeRow(AWEME2)] }));
    const r = await run(['--aweme', AWEME], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[AWEME_NOT_FOUND\].*read to its end/);
    assert.equal(listCalls(fake).length, 0);
    assert.ok(!r.err.includes(AWEME) && !r.out.includes(AWEME), 'the 抖音号 id is not repeated');
    assert.equal(fake.counters.closed, 1);
});

test('the 抖音号 found on a later page of the 抖音号 list is used as found there', async () => {
    const awemes = [...Array.from({ length: 10 }, (_, i) => awemeRow(String(9200000000000100n + BigInt(i)))), awemeRow(AWEME, { authTypes: [4] })];
    const fake = fakeTransport(fresh({ awemes }));
    const r = await run(['--aweme', AWEME], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.filter((req) => pathOf(req) === P.aweme).map((req) => q(req).page), ['1', '2']);
    assert.equal(q(listCalls(fake)[0]).isAwemeSingleVideoAuth, '1');
});

test('a userId the platform sends as a JSON number (never seen; the shared 抖音号 list check): no product request either way — refused below 2^53, not found above', async () => {
    // below 2^53 the number matches the given id and the chosen row's check refuses it (that shared check quotes the number it refuses: the help says so)
    const short = '920000000011';
    const safe = fakeTransport(fresh({ awemes: [awemeRow(short, { userId: Number(short) })] }));
    const s = await run(['--aweme', short], safe);
    assert.equal(s.code, 1);
    assert.match(s.err, /\[SCHEMA_MISMATCH\].*"userId" is a number/);
    assert.equal(listCalls(safe).length, 0);
    // above 2^53 the number has lost digits before anything reads it: no row matches
    const big = fakeTransport(fresh({ awemes: [awemeRow(AWEME, { userId: Number(AWEME) })] }));
    const b = await run(['--aweme', AWEME], big);
    assert.equal(b.code, 1);
    assert.match(b.err, /\[AWEME_NOT_FOUND\]/);
    assert.equal(listCalls(big).length, 0);
    assert.ok(!b.err.includes(AWEME));
});

test('not modelled: an account that is not a 抖店 account, a 抖音号 that is only a 联盟达人 — refused before list-products, the id not repeated', async () => {
    const daren = fakeTransport(fresh({ accountInfo: { ecpAccountType: 2 } }));
    const d = await run(['--aweme', AWEME], daren);
    assert.equal(d.code, 1);
    assert.match(d.err, /\[NOT_MODELLED\].*ecpAccountType 2 BuyinEcDaren/);
    assert.equal(listCalls(daren).length, 0);
    const alliance = fakeTransport(fresh({ awemes: [awemeRow(AWEME, { authTypes: [4], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } })] }));
    const a = await run(['--aweme', AWEME], alliance);
    assert.equal(a.code, 1);
    assert.match(a.err, /\[NOT_MODELLED\].*联盟达人/);
    assert.equal(listCalls(alliance).length, 0);
    assert.ok(!a.err.includes(AWEME) && !d.err.includes(AWEME));
    // a 联盟达人 that is also 自运营 is not ONLY a 联盟达人 (module 50921 `M`: !官方 && !自运营 && !合作达人 && 联盟达人): the 「全部」 tab, list-products
    const selfAlliance = fakeTransport(fresh({ awemes: [awemeRow(AWEME, { authTypes: [2], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } })] }));
    const s = await run(['--aweme', AWEME], selfAlliance);
    assert.equal(s.code, 0, s.err);
    assert.equal(listCalls(selfAlliance).length, 1);
});

test('a 抖音号 the page would not let publish: listed all the same, with the page\'s own reason', async () => {
    const r = await run(['--aweme', AWEME], fakeTransport(fresh({ awemes: [awemeRow(AWEME, { hasShopPermission: false })] })));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().aweme.eligible, false);
    assert.match(r.json().aweme.ineligibleReason, /暂无商品短视频带货权限/);
    assert.ok(r.json().caveats.some((c) => c.includes('暂无商品短视频带货权限')));
    assert.equal(r.json().returned, 3);
});

test('the account facts: a missing account type or a flag of another type is SCHEMA_MISMATCH; an absent flag reads as false', async () => {
    for (const [label, state, says] of [
        ['no accountInfo', { accountInfo: undefined }, '"accountInfo.ecpAccountType" is missing'],
        ['type as text', { accountInfo: { ecpAccountType: '1' } }, '"accountInfo.ecpAccountType" is "1", not an integer'],
        ['flag as text', { whitelist: { inStarWhiteList: 'true' } }, '"inStarWhiteList" is "true", not true/false'],
        ['supermarket flag as a number', { whitelist: { supermarket_supplier_adv: 1 } }, '"supermarket_supplier_adv" is a number (1), not true/false'],
    ]) {
        const s = fresh(state);
        if (label === 'no accountInfo') s.accountInfo = {};
        const fake = fakeTransport(s);
        const r = await run(['--aweme', AWEME], fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.ok(r.err.includes(says), `${label}: ${r.err.split('\n')[0]}`);
        assert.equal(listCalls(fake).length, 0, label);
    }
    const bare = await run(['--aweme', AWEME], fakeTransport(fresh({ whitelist: {} })));
    assert.equal(bare.code, 0, bare.err);
    assert.equal(bare.json().picker.undeliveredOnly, true);
});

// ---------------------------------------------------------------------------------------------------------------------
// The answer's shape: anything else is SCHEMA_MISMATCH, never a row of nulls or an empty list

async function expectMismatch(state, says, label, argv = []) {
    const fake = fakeTransport(state);
    const r = await run(['--aweme', AWEME, ...argv], fake);
    assert.equal(r.code, 1, `${label}: ${r.err || r.out.slice(0, 200)}`);
    assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    assert.ok(r.err.includes(says), `${label}: the message says «${says}», got: ${r.err.split('\n')[0]}`);
    assert.match(r.err, /Nothing was concluded/, `${label}: the hint says nothing was concluded`);
    assert.equal(r.out, '', `${label}: nothing is printed as a result`);
    assert.equal(fake.counters.closed, 1, `${label}: the transport is closed`);
    assert.ok(!r.err.includes(AWEME), `${label}: the 抖音号 id is not repeated`);
    return r;
}

const page = (data) => ok({ productListInfos: [prod(1)], pagination: { totalNum: '1' }, ...data });

test('the listing\'s own shape: data, productListInfos and pagination.totalNum must be there; the extras must be of their type', async () => {
    const cases = [
        ['no data', { status_code: 0, message: 'success' }, '"data" is missing, not an object'],
        ['data a list', { status_code: 0, data: [] }, '"data" is a list, not an object'],
        ['no list', ok({ pagination: { totalNum: '0' } }), '"productListInfos" is missing, not a list'],
        ['list null', ok({ productListInfos: null, pagination: { totalNum: '0' } }), '"productListInfos" is null, not a list'],
        ['list an object', ok({ productListInfos: {}, pagination: { totalNum: '0' } }), '"productListInfos" is an object, not a list'],
        ['no pagination', ok({ productListInfos: [] }), '"pagination" is missing, not an object'],
        ['no total', ok({ productListInfos: [], pagination: { page: '1' } }), '"totalNum" is missing, not a row count'],
        ['total not a count', ok({ productListInfos: [], pagination: { totalNum: 'abc' } }), '"totalNum" is a string ("abc"), not a row count'],
        ['total negative', ok({ productListInfos: [], pagination: { totalNum: -1 } }), '"totalNum" is a number (-1), not a row count'],
        ['over as text', page({ overCreateRoi2LimitProduct: 'yes' }), '"overCreateRoi2LimitProduct" is "yes", not true/false'],
        ['search an object', page({ searchProductCheckResults: {} }), '"searchProductCheckResults" is an object, not a list'],
        ['search entry text', page({ searchProductCheckResults: ['x'] }), 'searchProductCheckResults[0]: the entry is "x", not an object'],
        ['search checks text', page({ searchProductCheckResults: [{ checkResults: 'x' }] }), '"grayOutCheckResults" is "x", not a list'],
    ];
    for (const [label, json, says] of cases) await expectMismatch(fresh({ list: json }), says, label);
});

test('a row of another shape is SCHEMA_MISMATCH naming the row and the field — with --raw too', async () => {
    const at = (info, row = {}) => [prod(1), prod(2, { info, row })];
    const cases = [
        ['row text', [prod(1), 'x'], 'row 1: the row is "x", not an object'],
        ['no productInfo', [{ grayOutCheckResults: [] }], 'row 0: "productInfo" is missing, not an object'],
        ['productInfo a list', [{ productInfo: [] }], '"productInfo" is a list, not an object'],
        ['no id', at({ id: undefined, productId: undefined }), 'row 1 productInfo: it names no product'],
        ['two ids', at({ productId: pid(9) }), 'row 1 productInfo: "id" and "productId" name different products'],
        ['id a number', at({ id: 3000000000000000002, productId: undefined }), '"id" is a number'],
        ['id not digits', at({ id: 'p-2', productId: undefined }), '"id" is "p-2", not text of digits'],
        ['name a number', at({ name: 5 }), '"name" is a number (5), not text'],
        ['price negative', at({ priceLower: '-1' }), '"priceLower" is "-1", not an amount in fen'],
        ['price an object', at({ priceLower: {} }), '"priceLower" is an object, not an amount in fen'],
        ['sales a boolean', at({ sellNum: true }), '"sellNum" is a boolean (true), not a number or text'],
        ['stock an object', at({ purchasableStockNum: {} }), '"purchasableStockNum" is an object, not a number or text'],
        ['time text', at({ auditTime: 'abc' }), '"auditTime" is "abc", not Unix seconds'],
        ['time too large', at({ auditTime: 99999999999999 }), '"auditTime" is a number (99999999999999), not Unix seconds within the range of a date'],
        ['category a list', at({ categoryDetail: [] }), '"categoryDetail" is a list, not an object'],
        ['category level a number', at({ categoryDetail: { firstCname: 'A', fourthCname: 5 } }), '"fourthCname" is a number (5), not text'],
        ['tags an object', at({ ecpProductTagText: {} }), '"ecpProductTagText" is an object, not a list'],
        ['tag text', at({ ecpProductTagText: ['x'] }), 'ecpProductTagText[0]: the tag is "x", not an object'],
        ['tag without label', at({ ecpProductTagText: [{ desc: 'd' }] }), 'ecpProductTagText[0]: the tag has no "label"'],
        ['shop plan as a number', at({ isInUniPromShop: 1 }), '"isInUniPromShop" is a number (1), not true/false'],
        ['limit flag as text', at({ isCreateRoi2Limit: 'true' }), '"isCreateRoi2Limit" is "true", not true/false'],
        ['roi2 limit as a number', at({ isRoi2Limit: 0 }), '"isRoi2Limit" is a number (0), not true/false'],
        ['star task as text', at({ hasRelatedStarTask: 'y' }), '"hasRelatedStarTask" is "y", not true/false'],
        ['plan id a number', at({ createRoi2LimitAdId: 1000000000000000001 }), '"createRoi2LimitAdId" is a number'],
        ['nobid plan id an object', at({ createRoi2LimitAdIdByNobid: {} }), '"createRoi2LimitAdIdByNobid" is an object, not text of digits'],
        ['overall plan id not digits', at({ createOverallMarketingLimitAdId: 'x1' }), '"createOverallMarketingLimitAdId" is "x1", not text of digits'],
        ['auth status as text', at({ roi2ShopAuthStatus: '1' }), '"roi2ShopAuthStatus" is "1", not an integer'],
        ['init status a fraction', at({ roi2ShopAuthInitStatus: 1.5 }), '"roi2ShopAuthInitStatus" is a number (1.5), not an integer'],
        ['shop name a number', at({ shopName: 7 }), '"shopName" is a number (7), not text'],
        ['checks an object', at({}, { grayOutCheckResults: {} }), 'row 1: "grayOutCheckResults" is an object, not a list'],
        ['check text', at({}, { grayOutCheckResults: ['x'] }), 'row 1 grayOutCheckResults[0]: the entry is "x", not an object'],
        ['check type text', at({}, { grayOutCheckResults: [{ type: 'x' }] }), '"type" is "x", not a type code'],
        ['check desc a number', at({}, { grayOutCheckResults: [{ type: 1, desc: 5 }] }), '"desc" is a number (5), not text'],
        ['product checks an object', at({ grayOutCheckResults: {} }), 'row 1 productInfo: "grayOutCheckResults" is an object, not a list'],
        ['channel a list', at({}, { channel: [] }), 'row 1: "channel" is a list, not an object'],
        ['put status a number', at({}, { channel: { putStatus: 1 } }), '"putStatus" is a number (1), not text'],
        ['channel end text', at({}, { channel: { channelEndTime: 'x' } }), '"channelEndTime" is "x", not Unix seconds'],
        ['nested channel text', at({}, { channel: { channel: 'x' } }), 'row 1 channel: "channel" is "x", not an object'],
        ['channel id an object', at({}, { channel: { channel: { channelId: {} } } }), '"channelId" is an object, not an id'],
        ['channel id a big number', at({}, { channel: { channel: { channelId: 2 ** 60 } } }), '"channelId" is a number'],
        // text of digits is read as the number (the page sends "4", seen live 2026-12-03); other text is not
        ['channel type text', at({}, { channel: { channel: { channelType: 'x' } } }), '"channelType" is "x", not an integer'],
        ['channel name a number', at({}, { channel: { name: 9 } }), 'row 1 channel: "name" is a number (9), not text'],
        ['channel ids disagree', at({}, { channel: { id: pid(5), productId: pid(6) } }), 'row 1 channel: "id" and "productId" name different products'],
    ];
    for (const [label, rows, says] of cases) {
        const list = ok({ productListInfos: rows, pagination: { totalNum: String(rows.length) } });
        await expectMismatch(fresh({ list }), says, label);
        await expectMismatch(fresh({ list }), says, `${label} (--raw)`, ['--raw']);
    }
});

test('--raw returns the platform\'s rows as sent (the shop name included), with the summary made by the page\'s rules all the same', async () => {
    const products = [prod(1), prod(2, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: '1000000000000000501' } })];
    const r = await run(['--aweme', AWEME, '--raw'], fakeTransport(fresh({ products: clone(products) })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, products);
    assert.deepEqual([r.json().summary.available, r.json().summary.unavailableBecause], [1, { 'existing-plan': 1 }]);
});

// ---------------------------------------------------------------------------------------------------------------------
// Refusals, walls and the arguments

test('a refusal is the platform\'s own words (exit 1); a wall stops at once (76) without the next page; the login words are 77 — the transport is always closed', async () => {
    const refusal = fakeTransport(fresh({ list: { status_code: 40001, message: '参数错误甲' } }));
    const r = await run(['--aweme', AWEME], refusal);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*40001 — 参数错误甲/);
    assert.equal(refusal.counters.closed, 1);

    const products = Array.from({ length: 40 }, (_, i) => prod(i + 1));
    const wall = fakeTransport(fresh({ products }), { raw: (req) => (pathOf(req) === P.list && q(req).page === '2' ? { sent: true, status: 429, text: '' } : null) });
    const w = await run(['--aweme', AWEME], wall);
    assert.equal(w.code, 76);
    assert.match(w.err, /\[RISK_CONTROL\]/);
    assert.deepEqual(listCalls(wall).map((req) => q(req).page), ['1', '2'], 'nothing after the wall');
    assert.equal(w.out, '');

    const login = fakeTransport(fresh(), { raw: (req) => (pathOf(req) === P.userInfo ? { sent: true, status: 200, text: JSON.stringify({ status_code: 40002, message: '用户未登录' }) } : null) });
    const l = await run(['--aweme', AWEME], login);
    assert.equal(l.code, 77, l.err);
    assert.equal(login.sent.length, 1);
});

test('the arguments are checked before anything is opened: --aweme (required, one id of digits, never quoted back), --keyword, --page-size, --aavid, and there is no --bid', async () => {
    const cases = [
        [[], /--aweme is required/],
        [['--aweme', '0123'], /--aweme must be one 抖音号 user id/],
        [['--aweme', '0'], /--aweme must be one 抖音号 user id/],
        [['--aweme', 'abc123'], /--aweme must be one 抖音号 user id/],
        [['--aweme', `${AWEME},${AWEME2}`], /--aweme must be one 抖音号 user id/],
        [['--aweme', AWEME, '--keyword', '  '], /--keyword needs some text/],
        [['--aweme', AWEME, '--keyword', 'x'.repeat(101)], /--keyword takes at most 100 characters/],
        [['--aweme', AWEME, '--keyword', 'a\tb'], /--keyword must not hold control characters/],
        // the page's pager offers 10 / 20 / 30 (module 40227) and 50 answered live (2026-10-09); 100 and 200 were refused by the platform: no other size is sent
        [['--aweme', AWEME, '--page-size', '31'], /--page-size must be one of 10, 20, 30, 50/],
        [['--aweme', AWEME, '--page-size', '25'], /--page-size must be one of 10, 20, 30, 50/],
        [['--aweme', AWEME, '--page-size', '100'], /--page-size must be one of 10, 20, 30, 50 .*100 and 200 were refused by the platform/],
        [['--aweme', AWEME, '--page-size', '200'], /--page-size must be one of 10, 20, 30, 50/],
        [['--aweme', AWEME, '--page-size', '2'], /--page-size must be one of 10, 20, 30, 50/],
        [['--aweme', AWEME, '--page-size', '0'], /--page-size must be a positive integer/],
        [['--aweme', AWEME, '--aavid', 'x1'], /--aavid must be digits/],
        [['--aweme', AWEME, '--bid', 'custom'], /unknown option --bid/],
    ];
    for (const [argv, says] of cases) {
        const fake = fakeTransport(fresh());
        const r = await run(argv, fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, says, argv.join(' '));
        assert.equal(fake.counters.made, 0, `${argv.join(' ')}: no transport was made`);
        if (argv[1] && argv[0] === '--aweme' && argv[1] !== AWEME) assert.ok(!r.err.includes(argv[1]), 'the given value is not quoted back');
    }
    const good = await run(['--aweme', AWEME, '--keyword', 'x'.repeat(100)], fakeTransport(fresh()));
    assert.equal(good.code, 0, good.err);
    for (const size of ['10', '20', '30', '50']) {
        const fake = fakeTransport(fresh());
        const r = await run(['--aweme', AWEME, '--page-size', size], fake);
        assert.equal(r.code, 0, `${size}: ${r.err}`);
        assert.equal(q(listCalls(fake)[0]).pageSize, size);
    }
});

test('--aavid chooses the account of every request; the page\'s tab account is the default', async () => {
    const fake = fakeTransport(fresh());
    const r = await run(['--aweme', AWEME, '--aavid', '5550009'], fake);
    assert.equal(r.code, 0, r.err);
    assert.ok(fake.sent.every((req) => q(req).aavid === '5550009'));
});

// ---------------------------------------------------------------------------------------------------------------------
// Over HTTP (allowed, never sampled)

test('over HTTP the same requests go out with the session\'s account; an empty 200 is SCHEMA_MISMATCH with the HTTP hint, sent once', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFV } });
    const state = fresh();
    const fetch = fakeFetch(({ url }) => answer(state, { method: 'GET', url: url.href }));
    const okRun = await httpRun([...CMD, '--aweme', AWEME, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(okRun.code, 0, okRun.err);
    assert.deepEqual(fetch.calls.map((c) => new URL(c.url).pathname), [P.userInfo, P.whitelist, P.aweme, P.list]);
    const listUrl = new URL(fetch.calls[3].url);
    assert.equal(listUrl.searchParams.get('awemeId'), AWEME);
    assert.equal(listUrl.searchParams.get('aavid'), AAVID);
    assert.equal(okRun.json().returned, 3);

    const empty = fakeFetch(({ url }) => (url.pathname === P.list ? new Response('', { status: 200 }) : answer(state, { method: 'GET', url: url.href })));
    const bad = await httpRun([...CMD, '--aweme', AWEME, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON/);
    assert.match(bad.err, /--transport page/);
    assert.equal(empty.calls.filter((c) => new URL(c.url).pathname === P.list).length, 1, 'no retry');
});

test('the help says what is asked, what is not modelled, every page sentence, 小店随心推, 全店托管 and the HTTP status', () => {
    const h = candidates.help;
    assert.match(h.split('\n')[0], /^dy qianchuan plan-product-candidates — .* \(read only\)$/);
    for (const text of [...Object.values(PLAN_TEXTS).filter((t) => t !== PLAN_TEXTS.customWithoutNobid), GRAY_OUT_TEXTS[23], SHOP_PLAN_NOTICE, PAGE_TEXTS.undeliveredOnly, '小店随心推', '排除商品', 'NOT_MODELLED', 'No --bid', '--transport http: allowed, never sampled']) {
        assert.ok(h.replace(/\s+/g, '').includes(text.replace(/\s+/g, '')), `the help has «${text}»`);
    }
    for (const a of Object.values(AUTH_ACTIONS)) assert.ok(h.replace(/\s+/g, '').includes(a.text.replace(/\s+/g, '')), `the help has «${a.text}»`);
    // every page text the module keeps is quoted in the help: a text kept and used nowhere is a stale one ({id} stands for the searched id)
    for (const text of Object.values(PAGE_TEXTS)) assert.ok(h.replace(/\s+/g, '').includes(text.replace('{id}', '…').replace(/\s+/g, '')), `the help quotes «${text}»`);
    const line = h.replace(/\s+/g, ' ');
    // the evidence as it stands: the page's code builds the request (grade B), and the platform answered it as built on the live reads of 2026-10-09 (docs/VALIDATION.md sections 34, 36, 41)
    assert.ok(line.includes('Evidence: grade B — the request, the answer and every field are what the page\'s code builds and reads; no capture holds list-products. The platform has answered it, as built, on the live reads of 2026-10-09 (docs/VALIDATION.md sections 34, 36 and 41: one 抖音号 — its first pages, searches by product id, the whole list with --include-delivered; --page-size 50).'));
    // what the filter leaves out is an inference, not a fact
    assert.ok(!line.includes('are left out by the platform'), 'the filter\'s effect is not stated as a fact');
    assert.ok(line.includes('inferred (the parameter\'s name, the checkbox component limit-product-filter), not seen live'), 'the filter\'s effect is an inference');
    // the 发布 dialog's whole sentence, and what this command does not read
    assert.ok(line.includes('reads neither the standard (标准投放) plans nor the 小店随心推 orders'));
    // the shop name: not printed, except as sent with --raw
    assert.ok(line.includes('this tool does not print it — except with --raw, which returns the rows as sent'));
    // the 抖音号 id: not repeated — --raw's rows aside — and the one way the shared list check can quote it
    assert.ok(line.includes('neither the result (--raw aside: the platform\'s rows as sent) nor this command\'s own messages repeat it'));
    assert.ok(line.includes('JSON number instead of text'));
    // the page sizes
    assert.ok(line.includes('--page-size one of 10 / 20 / 30 / 50, 30 by default'));
    assert.ok(line.includes('50 is not one of them but answered 50 rows when it was tried live on 2026-10-09; 100 and 200 were tried then and the platform refused them (status_code 90001'));
});

// ---------------------------------------------------------------------------------------------------------------------
// --page-size 50 (answered live 2026-10-09; 100 and 200 were refused with status_code 90001) and --concurrency (offered up to 4, default 1, NOT measured on this endpoint)

// a test that waits for an answer nobody will give (a reader that misbehaves) fails after 60 s instead of hanging the run
const gatedTest = (name, fn) => test(name, { timeout: 60000 }, fn);
const pageOfList = (req) => (pathOf(req) === P.list ? Number(q(req).page) : null);
const newest = (pending) => pending.at(-1);
const oldest = (pending) => pending[0];

/** One run with the list-products pages held until `choose` lets them go (the account's start-up reads are answered at once); the answers still come from the fake platform. */
async function gatedRun(argv, state, { choose = newest, raw = null } = {}) {
    const fake = fakeTransport(state, { raw });
    const gated = gateRequests(fake.make, pageOfList);
    const res = await drive(gated.gate, run(argv, { make: gated.make }), { outcome: () => 'go', choose });
    assert.ok('value' in res, `the command ended: ${res.error?.stack}`);
    return { ...res.value, gate: gated.gate, fake };
}
const hundred = () => Array.from({ length: 100 }, (_, i) => prod(i + 1));

gatedTest('--page-size 50 is sent as pageSize 50 and read to the total: three requests for 120 products; 100 and 200 are refused before anything is opened', async () => {
    const products = Array.from({ length: 120 }, (_, i) => prod(i + 1));
    const fake = fakeTransport(fresh({ products }));
    const r = await run(['--aweme', AWEME, '--page-size', '50'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(listCalls(fake).map((req) => [q(req).page, q(req).pageSize]), [['1', '50'], ['2', '50'], ['3', '50']]);
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().pages], [120, 120, true, 3]);
    assert.equal(r.json().picker.request.pageSize, 50);
    for (const size of ['100', '200']) {
        const none = fakeTransport(fresh());
        const u = await run(['--aweme', AWEME, '--page-size', size], none);
        assert.equal(u.code, 2, size);
        assert.match(u.err, /--page-size must be one of 10, 20, 30, 50 \(the pager's 10, 20 and 30, and 50, which answered when tried live; 100 and 200 were refused by the platform\)/);
        assert.equal(none.counters.made, 0, `${size}: no transport was made`);
    }
});

gatedTest('--concurrency: one request after another by default; with more, page 1 alone and then at most n in flight — the result, the notes and the requests of the read one page after another', async () => {
    const state = () => fresh({ products: hundred() });
    const serial = await run(['--aweme', AWEME, '--page-size', '10'], fakeTransport(state()));
    assert.equal(serial.code, 0, serial.err);
    const byDefault = await gatedRun(['--aweme', AWEME, '--page-size', '10'], state(), { choose: oldest });
    assert.equal(byDefault.gate.most, 1, 'the default is one request in flight');
    assert.equal(byDefault.out, serial.out);
    for (const n of ['2', '3', '4']) {
        for (const choose of [newest, oldest]) {
            const r = await gatedRun(['--aweme', AWEME, '--page-size', '10', '--concurrency', n], state(), { choose });
            assert.equal(r.code, 0, r.err);
            assert.equal(r.gate.most, Number(n), `--concurrency ${n}: reached, never exceeded`);
            assert.deepEqual(r.gate.started, Array.from({ length: 10 }, (_, i) => i + 1), 'ten pages, started in page order, none twice');
            assert.equal(r.out, serial.out, `--concurrency ${n}: the result is the serial result, byte for byte`);
            assert.equal(r.err, serial.err);
            // the start-up reads come first and alone: the same three requests, then the list
            assert.deepEqual(r.fake.sent.slice(0, 3).map(pathOf), [P.userInfo, P.whitelist, P.aweme]);
        }
    }
    const first = fakeTransport(fresh({ products: hundred() }));
    const gated = gateRequests(first.make, pageOfList);
    const running = run(['--aweme', AWEME, '--page-size', '10', '--concurrency', '4'], { make: gated.make });
    await flush();
    assert.deepEqual(gated.gate.started, [1], 'page 1 alone');
    await drive(gated.gate, running, { outcome: () => 'go' });
});

gatedTest('--concurrency is checked before anything is opened: at most 4 here, a positive whole number', async () => {
    for (const [v, says] of [['0', /--concurrency must be a positive integer/], ['-2', /--concurrency must be a positive integer/], ['1.5', /--concurrency must be a positive integer/],
        ['x', /--concurrency must be a positive integer/], ['5', /--concurrency must be at most 4/], ['8', /--concurrency must be at most 4/]]) {
        const fake = fakeTransport(fresh());
        const r = await run(['--aweme', AWEME, '--concurrency', v], fake);
        assert.equal(r.code, 2, v);
        assert.match(r.err, says, v);
        assert.equal(fake.counters.made, 0, `${v}: no transport was made`);
        assert.equal(fake.sent.length, 0);
    }
    const ok = fakeTransport(fresh());
    assert.equal((await run(['--aweme', AWEME, '--concurrency', '4'], ok)).code, 0);
    assert.equal(q(listCalls(ok)[0]).pageSize, '30', 'the default page size is unchanged');
});

gatedTest('the same read at any concurrency: a short page, a repeated id, rows over the total, an empty page, a repeated first row, a missing list', async () => {
    const ten = (from) => Array.from({ length: 10 }, (_, i) => prod(from + i));
    const fixtures = {
        'a short page and an empty one': { code: 0, state: () => fresh({ list: (page) => ok({ productListInfos: page === 1 ? ten(1) : page === 2 ? [prod(11), prod(12), prod(13)] : [], pagination: { totalNum: '25' } }) }) },
        'a product on two pages': { code: 0, state: () => fresh({ list: (page) => ok({ productListInfos: page === 1 ? ten(1) : page === 2 ? [...ten(11).slice(0, 9), prod(2, { info: { name: '另一行' } })] : ten(21), pagination: { totalNum: '30' } }) }) },
        'more rows than the total': { code: 0, state: () => fresh({ list: () => ok({ productListInfos: [prod(1), prod(2), prod(3)], pagination: { totalNum: '2' } }) }) },
        'a total that grows': { code: 0, state: () => fresh({ list: (page) => ok({ productListInfos: page === 1 ? ten(1) : page === 2 ? ten(11) : page === 3 ? ten(21) : ten(31).slice(0, 5), pagination: { totalNum: page === 1 ? '25' : '35' } }) }) },
        'a repeated first row': { code: 1, state: () => fresh({ list: () => ok({ productListInfos: ten(1), pagination: { totalNum: '90' } }) }) },
        'a changed answer on page 4': { code: 1, state: () => fresh({ list: (page) => (page === 4 ? ok({ pagination: { totalNum: '90' } }) : ok({ productListInfos: ten((page - 1) * 10 + 1), pagination: { totalNum: '90' } })) }) },
        'the page cap': { code: 0, state: () => fresh({ products: hundred() }), extra: ['--max-pages', '4'] },
        'a limit': { code: 0, state: () => fresh({ products: hundred() }), extra: ['--limit', '25'] },
    };
    for (const [label, f] of Object.entries(fixtures)) {
        const args = ['--aweme', AWEME, '--page-size', '10', ...(f.extra ?? [])];
        const serial = await run(args, fakeTransport(f.state()));
        assert.equal(serial.code, f.code, `${label}: ${serial.err}`);
        for (const [n, choose] of [['2', newest], ['4', newest], ['4', oldest]]) {
            const r = await gatedRun([...args, '--concurrency', n], f.state(), { choose });
            assert.equal(r.code, serial.code, `${label}, ${n}`);
            assert.equal(r.out, serial.out, `${label}, ${n}: the result`);
            assert.equal(r.err, serial.err, `${label}, ${n}: the notes`);
            assert.ok(r.gate.most <= Number(n));
        }
    }
});

gatedTest('overCreateRoi2LimitProduct counts for the pages the read used only: a page that came back after the read was over does not make the hint appear', async () => {
    const ten = (from) => Array.from({ length: 10 }, (_, i) => prod(from + i));
    // page 1 and the empty page 2 end the read; the pages asked for ahead of page 2 say "over"
    const list = (over) => (page) => ok({ productListInfos: page === 1 ? ten(1) : [], pagination: { totalNum: '100' }, overCreateRoi2LimitProduct: over(page) });
    const serial = await run(['--aweme', AWEME, '--page-size', '10'], fakeTransport(fresh({ list: list((page) => page >= 3) })));
    assert.equal(serial.json().picker.undeliveredNotFiltered, null);
    const r = await gatedRun(['--aweme', AWEME, '--page-size', '10', '--concurrency', '4'], fresh({ list: list((page) => page >= 3) }), { choose: newest });
    assert.ok(r.gate.started.length > 2, 'pages beyond the empty page 2 were asked for');
    assert.equal(r.json().picker.undeliveredNotFiltered, null, 'only pages 1 and 2 were used, and neither said it');
    assert.equal(r.out, serial.out);
    // a page the read used says it: the hint appears, serial or not
    const used = await gatedRun(['--aweme', AWEME, '--page-size', '10', '--concurrency', '4'], fresh({ list: list((page) => page === 1) }), { choose: newest });
    assert.equal(used.json().picker.undeliveredNotFiltered, PAGE_TEXTS.undeliveredNotFiltered);
    const usedSerial = await run(['--aweme', AWEME, '--page-size', '10'], fakeTransport(fresh({ list: list((page) => page === 1) })));
    assert.equal(used.out, usedSerial.out);
});

gatedTest('a wall on one page (HTTP 429) stops new requests and the run is exit 76 with nothing printed; with a wall on a higher page than a plain failure the wall is the error, otherwise the lowest failing page\'s', async () => {
    const raw = (req) => (pathOf(req) === P.list && q(req).page === '3' ? { sent: true, status: 429, text: '' } : null);
    const r = await gatedRun(['--aweme', AWEME, '--page-size', '10', '--concurrency', '3'], fresh({ products: hundred() }), { choose: oldest, raw });
    assert.equal(r.code, 76, r.err);
    assert.match(r.err, /\[RISK_CONTROL\] 推商品选品 list-products page 3/);
    assert.equal(r.out, '');
    assert.deepEqual(r.gate.started, [1, 2, 3, 4, 5], 'pages 4 and 5 were asked for before the wall was seen; nothing after');
    const two = await gatedRun(['--aweme', AWEME, '--page-size', '10', '--concurrency', '4'], fresh({
        products: hundred(), list: (page) => (page === 4 ? { status_code: 90001, message: '获取商品列表失败' } : ok({ productListInfos: Array.from({ length: 10 }, (_, i) => prod((page - 1) * 10 + i + 1)), pagination: { totalNum: '100' } })),
    }), { choose: newest, raw: (req) => (pathOf(req) === P.list && q(req).page === '6' ? { sent: true, status: 429, text: '' } : null) });
    assert.equal(two.code, 76, `the wall at page 6 is not hidden behind the refusal at page 4: ${two.err}`);
    assert.match(two.err, /\[RISK_CONTROL\] 推商品选品 list-products page 6/);
    assert.doesNotMatch(two.err, /PLATFORM_ERROR/);
    assert.equal(two.out, '');
    // two plain failures: the lowest page's
    const plain = await gatedRun(['--aweme', AWEME, '--page-size', '10', '--concurrency', '4'], fresh({
        products: hundred(), list: (page) => (page === 4 ? { status_code: 90001, message: '获取商品列表失败' } : ok({ productListInfos: Array.from({ length: 10 }, (_, i) => prod((page - 1) * 10 + i + 1)), pagination: { totalNum: '100' } })),
    }), { choose: newest, raw: (req) => (pathOf(req) === P.list && q(req).page === '6' ? { sent: true, status: 500, text: 'not json' } : null) });
    assert.equal(plain.code, 1, plain.err);
    assert.match(plain.err, /\[PLATFORM_ERROR\] 推商品选品 list-products page 4: .*90001/);
});

gatedTest('the help: --concurrency (1 to 4, default 1, not measured on this endpoint), the rules of the pool, and the page sizes that were tried', () => {
    const line = candidates.help.replace(/\s+/g, ' ');
    assert.ok(line.includes('--concurrency <n> page requests in flight at once, 1 to 4 (default 1: one page after another). NOT measured on this endpoint'));
    assert.ok(line.includes('page 1 is read alone (it gives the total), then at most <n> of the other pages are in flight'));
    assert.ok(line.includes('may have asked up to 2 x <n> - 1 pages more, and those are dropped'));
    assert.ok(line.includes('the error is the most urgent of the pages that failed — a wall, then a login that is gone, then the rest, and of equal urgency the lowest page\'s'));
    assert.ok(line.includes('(over --transport http the requests still waiting for their turn in the transport\'s pause between requests are not sent either)'));
    assert.ok(line.includes('A bigger page is fewer requests: the total over the size.'));
});
