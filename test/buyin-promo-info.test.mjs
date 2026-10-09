import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as notice from '../src/commands/buyin/promotion-low-cos-notice.mjs';
import * as riskCreators from '../src/commands/buyin/promotion-risk-creators.mjs';
import * as migrationProducts from '../src/commands/buyin/promotion-migration-products.mjs';
import * as migrationResult from '../src/commands/buyin/promotion-migration-result.mjs';
import * as overview from '../src/commands/buyin/promotion-overview.mjs';
import * as circle from '../src/commands/buyin/promotion-circle-suggestions.mjs';
import * as tips from '../src/commands/buyin/promotion-tips.mjs';
import * as lowCosStrategies from '../src/commands/buyin/promotion-low-cos-strategies.mjs';
import { suggestionOf } from '../src/commands/buyin/promotion-circle-suggestions.mjs';
import { count, maybe, need } from '../src/commands/buyin/promotion-info-common.mjs';
import * as stateCmd from '../src/commands/buyin/promotion-strategy-state.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { SHOP, makePlatform, pid, run as runOnPlatform } from './buyin-write-harness.mjs';

// The small 百应 推广管理 information reads (src/commands/buyin/promotion-{low-cos-notice,risk-creators,migration-products,migration-result,overview,circle-suggestions,tips}.mjs).
// Each is one GET of the page's own request, captured 2026-09-28; the answers below have the captured STRUCTURE with made-up values (every field its own value). The page path uses a
// fake transport that counts how many were made and closed; the HTTP path an injected fetch.

const extra = { log_id: 'log-made-up', now: 1790000000 };
const env = (data, more = {}) => ({ st: 0, code: 0, msg: '', data, total: 0, extra, ...more });

const product = (n, over = {}) => ({
    promotion_id: String(2000000000000000000n + BigInt(n)), product_id: String(1000000000000000000n + BigInt(n)), title: `测试商品${n}`, cover: `https://example.invalid/c${n}.jpg`,
    first_cate_v2: { id: 300 + n, name: `测试类目${n}` }, ...over,
});
const OVERVIEW_KEYS = ['promoting_cnt', 'good_partner_cnt', 'potential_cnt', 'high_commission_cnt', 'to_traction_cnt', 'good_product_rights_pending_cnt', 'normal_product_rights_pending_cnt',
    'excellent_estimate_exposure_kol_num', 'good_estimate_exposure_kol_num', 'excellent_cos_ratio', 'recoverable_cnt', 'benefit_pay_amt'];
const overviewData = () => ({
    overview: Object.fromEntries(OVERVIEW_KEYS.map((k, i) => [k, 100 + i * 7])),
    good_products: { product_info_list: [], suggestion_type: 3, size: 0, excellent_cos_ratio: 41 },
    normal_products: { product_info_list: [product(1), product(2, { cos_ratio: 19 })], suggestion_type: 5, size: 2, excellent_cos_ratio: 43 },
    required_cover_kol_num: 61,
});

const CASES = {
    'promotion-low-cos-notice': {
        mod: notice, path: '/pc/api/low_cos_limit/notice', query: null,
        good: () => env({ items: [{ plan_ref: 'P1', gap: 3 }, { plan_ref: 'P2', gap: 4 }], total: 2, has_shop_target_low_cos: true, shop_view_low_cos_limit: 7 }),
        empty: () => env({ items: [], total: 0, has_shop_target_low_cos: false, shop_view_low_cos_limit: 7 }),
        project: (res) => {
            assert.deepEqual([res.hasShopTargetLowCos, res.shopViewLowCosLimit, res.total], [true, 7, 2]);
            assert.deepEqual(res.items, [{ gap: 'number', plan_ref: 'string' }, { gap: 'number', plan_ref: 'string' }], 'rows never seen: shapes, no value');
        },
        emptyOut: (res) => assert.deepEqual([res.hasShopTargetLowCos, res.total, res.items], [false, 0, []]),
        broken: [
            (j) => { delete j.data; }, (j) => { j.data = []; }, (j) => { delete j.data.items; }, (j) => { j.data.items = null; }, (j) => { j.data.items = {}; }, (j) => { j.data.items = [null]; }, (j) => { j.data.items = [{}]; },
            (j) => { j.data.items[0].big = 12345678901234567890; }, (j) => { delete j.data.total; }, (j) => { j.data.total = '2'; }, (j) => { j.data.total = -1; }, (j) => { j.data.total = 1; },
            (j) => { delete j.data.has_shop_target_low_cos; }, (j) => { j.data.has_shop_target_low_cos = 'yes'; }, (j) => { delete j.data.shop_view_low_cos_limit; }, (j) => { j.data.shop_view_low_cos_limit = '7'; },
            (j) => { delete j.total; }, (j) => { j.total = 'x'; },
        ],
    },
    'promotion-risk-creators': {
        mod: riskCreators, path: '/pc/api/risk_kol/get_num', query: null,
        good: () => env({ num_map: { 1: 11, 2: 12, 3: 13, 4: 14 } }),
        empty: () => env({ num_map: { 1: 0, 2: 0, 3: 0, 4: 0 } }),
        project: (res) => { assert.deepEqual(res.counts, { price: 11, none: 12, content: 13, all: 14 }); assert.deepEqual(res.others, {}); },
        emptyOut: (res) => assert.deepEqual(res.counts, { price: 0, none: 0, content: 0, all: 0 }),
        broken: [
            (j) => { delete j.data; }, (j) => { j.data.num_map = []; }, (j) => { delete j.data.num_map; }, (j) => { delete j.data.num_map['3']; }, (j) => { j.data.num_map['2'] = '12'; }, (j) => { j.data.num_map['1'] = -5; },
            (j) => { j.data.num_map['4'] = 1.5; }, (j) => { j.data.num_map.extra = 'x'; },
        ],
    },
    'promotion-migration-result': {
        mod: migrationResult, path: '/pc/api/strategy/migrationResult', query: null,
        good: () => env({ percent: 37, error_product: [{ product_ref: 'p1', reason_code: 5 }], result_info: '迁移中', has_migrate_task: true }),
        empty: () => env({ percent: 0, error_product: [], result_info: '暂无迁移任务', has_migrate_task: false }),
        project: (res) => {
            assert.deepEqual([res.percent, res.hasMigrateTask, res.resultInfo], [37, true, '迁移中']);
            assert.deepEqual(res.errorProducts, [{ product_ref: 'string', reason_code: 'number' }]);
        },
        emptyOut: (res) => assert.deepEqual([res.percent, res.hasMigrateTask, res.errorProducts], [0, false, []]),
        broken: [
            (j) => { delete j.data; }, (j) => { delete j.data.percent; }, (j) => { j.data.percent = '37'; }, (j) => { j.data.percent = -1; }, (j) => { delete j.data.error_product; }, (j) => { j.data.error_product = null; },
            (j) => { j.data.error_product = 'none'; }, (j) => { j.data.error_product = [null]; }, (j) => { delete j.data.result_info; }, (j) => { j.data.result_info = 5; }, (j) => { delete j.data.has_migrate_task; },
            (j) => { j.data.has_migrate_task = 1; },
        ],
    },
    'promotion-tips': {
        mod: tips, path: '/api/promotion/getProductTips', query: null,
        good: () => env({
            total: 3, product_ids: null,
            tips: [
                { type: 4, shop_agreement_supply_tip: { msg: '请补充协议', detail_url: '/help/a' } },
                { type: 6, plan_close_tip: { msg: '计划即将关闭', detail_url: 'https://example.invalid/close' } },
                { type: 9 },
            ],
        }),
        empty: () => env({ total: 0, product_ids: null, tips: [] }),
        project: (res) => {
            assert.deepEqual([res.total, res.productIds], [3, null]);
            assert.deepEqual(res.tips, [
                { type: 4, shopAgreementSupplyTip: { msg: '请补充协议', detailUrl: '/help/a' }, planCloseTip: null },
                { type: 6, shopAgreementSupplyTip: null, planCloseTip: { msg: '计划即将关闭', detailUrl: 'https://example.invalid/close' } },
                { type: 9, shopAgreementSupplyTip: null, planCloseTip: null },
            ]);
        },
        emptyOut: (res) => assert.deepEqual([res.total, res.tips], [0, []]),
        broken: [
            (j) => { delete j.data; }, (j) => { delete j.data.total; }, (j) => { j.data.total = '3'; }, (j) => { delete j.data.tips; }, (j) => { j.data.tips = null; }, (j) => { j.data.tips = {}; }, (j) => { j.data.tips = [null]; },
            (j) => { j.data.tips[0].type = '4'; }, (j) => { delete j.data.tips[0].type; }, (j) => { j.data.tips[0].shop_agreement_supply_tip = 'x'; }, (j) => { delete j.data.tips[0].shop_agreement_supply_tip.msg; },
            (j) => { j.data.tips[1].plan_close_tip.detail_url = 5; }, (j) => { j.data.product_ids = 'p'; }, (j) => { j.data.product_ids = [5]; },
        ],
    },
    'promotion-overview': {
        mod: overview, path: '/pc/api/promotion/condition/circle/mechanism/traction', query: null,
        good: () => env(overviewData()),
        empty: () => { const d = overviewData(); d.normal_products = { product_info_list: [], suggestion_type: 5, size: 0, excellent_cos_ratio: 43 }; return env(d); },
        project: (res) => {
            assert.deepEqual(res.overview, {
                promotingCnt: 100, goodPartnerCnt: 107, potentialCnt: 114, highCommissionCnt: 121, toTractionCnt: 128, goodProductRightsPendingCnt: 135, normalProductRightsPendingCnt: 142,
                excellentEstimateExposureKolNum: 149, goodEstimateExposureKolNum: 156, excellentCosRatio: 163, recoverableCnt: 170, benefitPayAmt: 177,
            });
            assert.deepEqual(res.goodProducts, { suggestionType: 3, size: 0, excellentCosRatio: 41, products: [] });
            assert.deepEqual(res.normalProducts.products, [
                { promotionId: '2000000000000000001', productId: '1000000000000000001', title: '测试商品1', category: { id: 301, name: '测试类目1' }, cosRatio: null },
                { promotionId: '2000000000000000002', productId: '1000000000000000002', title: '测试商品2', category: { id: 302, name: '测试类目2' }, cosRatio: 19 },
            ]);
            assert.deepEqual([res.normalProducts.suggestionType, res.normalProducts.size, res.normalProducts.excellentCosRatio, res.requiredCoverKolNum], [5, 2, 43, 61]);
        },
        emptyOut: (res) => assert.deepEqual(res.normalProducts.products, []),
        broken: [
            (j) => { delete j.data; }, (j) => { delete j.data.overview; }, (j) => { j.data.overview = []; }, (j) => { delete j.data.overview.recoverable_cnt; }, (j) => { j.data.overview.benefit_pay_amt = '177'; },
            (j) => { j.data.overview.promoting_cnt = -1; }, (j) => { delete j.data.good_products; }, (j) => { j.data.good_products.product_info_list = null; }, (j) => { delete j.data.good_products.size; },
            (j) => { j.data.normal_products.suggestion_type = 'a'; }, (j) => { delete j.data.normal_products.excellent_cos_ratio; }, (j) => { j.data.normal_products.product_info_list = [null]; },
            (j) => { delete j.data.normal_products.product_info_list[0].product_id; }, (j) => { j.data.normal_products.product_info_list[0].product_id = 1000000000000000001; },
            (j) => { j.data.normal_products.product_info_list[0].first_cate_v2 = 'x'; }, (j) => { delete j.data.normal_products.product_info_list[0].first_cate_v2.name; },
            (j) => { j.data.normal_products.product_info_list[1].cos_ratio = '19'; }, (j) => { delete j.data.normal_products.product_info_list[0].cover; }, (j) => { delete j.data.required_cover_kol_num; },
        ],
    },
};

const LISTS = {
    'promotion-migration-products': {
        mod: migrationProducts, path: '/pc/api/strategy/migrationProducts', size: 20, shapes: true,
        row: (n) => ({ item_ref: `M${n}`, weight: 100 + n }), shape: { item_ref: 'string', weight: 'number' },
        answer: (rows, total, page) => env({ strategy_migration_products: rows, total }, { total, current: page }),
        rowsOf: (body) => body.data.strategy_migration_products,
        broken: [
            (j) => { delete j.data; }, (j) => { delete j.data.strategy_migration_products; }, (j) => { j.data.strategy_migration_products = null; }, (j) => { j.data.strategy_migration_products = {}; },
            (j) => { j.data.strategy_migration_products = [null]; }, (j) => { j.data.strategy_migration_products = [{}]; }, (j) => { j.data.strategy_migration_products[0].big = 12345678901234567890; },
            (j) => { delete j.data.total; }, (j) => { j.data.total = '2'; }, (j) => { j.data.total = 0; }, (j) => { delete j.total; }, (j) => { delete j.current; }, (j) => { j.current = 'a'; },
        ],
    },
    'promotion-circle-suggestions': {
        mod: circle, path: '/pc/api/promotion/condition/circle/sug/product', size: 10, shapes: false,
        row: (n) => product(n, { cos_ratio: 10 + n }),
        answer: (rows, total, page) => env({ product_info_list: rows, total, suggestion_type: 8 }, { total, current: page }),
        rowsOf: (body) => body.data.product_info_list,
        broken: [
            (j) => { delete j.data; }, (j) => { delete j.data.product_info_list; }, (j) => { j.data.product_info_list = null; }, (j) => { j.data.product_info_list = {}; }, (j) => { j.data.product_info_list = [null]; },
            (j) => { delete j.data.product_info_list[0].promotion_id; }, (j) => { j.data.product_info_list[0].product_id = 1000000000000000001; }, (j) => { delete j.data.product_info_list[0].title; },
            (j) => { j.data.product_info_list[0].title = 5; }, (j) => { delete j.data.product_info_list[0].cover; }, (j) => { delete j.data.product_info_list[0].cos_ratio; },
            (j) => { j.data.product_info_list[0].cos_ratio = '11'; }, (j) => { delete j.data.product_info_list[0].first_cate_v2; }, (j) => { j.data.product_info_list[0].first_cate_v2.id = '301'; },
            (j) => { delete j.data.total; }, (j) => { j.data.total = 0; }, (j) => { delete j.data.suggestion_type; }, (j) => { j.data.suggestion_type = 'x'; }, (j) => { delete j.total; }, (j) => { delete j.current; },
        ],
    },
};

// The low-commission drawer's list: the request was never captured and the answer never seen — `data` is the list itself, `total` next to it (the drawer's own destructuring);
// the size key is the drawer's `pageSize`. Rows are shapes only, and a total below the rows read is reported as incomplete, not refused.
LISTS['promotion-low-cos-strategies'] = {
    mod: lowCosStrategies, path: '/pc/api/strategy/getShopLowCosStrategyList', size: 20, sizeKey: 'pageSize', shapes: true, loose: true,
    row: (n) => ({ strategy_ref: `L${n}`, gap: 100 + n, product_info: { product_ref: `p${n}` } }), shape: { gap: 'number', product_info: { product_ref: 'string' }, strategy_ref: 'string' },
    answer: (rows, total) => ({ st: 0, code: 0, msg: '', data: rows, total, extra }),
    rowsOf: (body) => body.data,
    broken: [
        (j) => { delete j.data; }, (j) => { j.data = null; }, (j) => { j.data = {}; }, (j) => { j.data = [null]; }, (j) => { j.data = [{}]; }, (j) => { j.data[0].big = 12345678901234567890; },
        (j) => { delete j.total; }, (j) => { j.total = 'many'; }, (j) => { j.total = -1; },
    ],
};

function fakeTransport(handler) {
    const sent = [];
    const state = { made: 0, closed: 0 };
    return {
        sent, state,
        make: () => {
            state.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { state.closed += 1; },
            };
        },
    };
}

async function run(name, mod, argv, fake) {
    const out = [];
    const err = [];
    const code = await main(['buyin', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' },
        makeTransport: fake?.make, commands: { buyin: { [name]: mod } },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), made: fake?.state.made ?? 0, closed: fake?.state.closed ?? 0 };
}
const cleaned = (r, fake) => { assert.equal(fake.state.closed, fake.state.made, 'every transport made was closed'); return r; };
const queryOf = (req) => Object.fromEntries(new URL(req.url).searchParams);
const pathOf = (req) => new URL(req.url).pathname;

// ---------------------------------------------------------------------------------------------------------------------
// The single reads

for (const [name, c] of Object.entries(CASES)) {
    test(`${name}: the request is the page's (GET ${c.path}, no query, no body), the answer is projected, one request, the transport closed`, async () => {
        const fake = fakeTransport(() => c.good());
        const r = cleaned(await run(name, c.mod, [], fake), fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.sent.length, 1);
        const req = fake.sent[0];
        assert.equal(req.method, 'GET');
        assert.equal(req.body, null);
        assert.equal(pathOf(req), c.path);
        assert.equal(new URL(req.url).origin, 'https://buyin.jinritemai.com');
        assert.equal(new URL(req.url).search, '', 'no query at all: what the page SDK adds (a_bogus, verifyFp, fp) is not ours');
        const res = r.json();
        assert.deepEqual([res.site, res.command], ['buyin', name]);
        c.project(res);
        assert.equal(res.raw, undefined);
    });

    test(`${name}: an empty answer is what it says (never an error), --raw returns the whole answer after the same check`, async () => {
        const fake = fakeTransport(() => c.empty());
        const r = cleaned(await run(name, c.mod, [], fake), fake);
        assert.equal(r.code, 0, r.err);
        c.emptyOut(r.json());
        const raw = fakeTransport(() => c.good());
        const w = cleaned(await run(name, c.mod, ['--raw'], raw), raw);
        assert.deepEqual(w.json().raw, c.good());
        // the check still runs under --raw
        const bad = c.good();
        c.broken[0](bad);
        const bf = fakeTransport(() => bad);
        const b = cleaned(await run(name, c.mod, ['--raw'], bf), bf);
        assert.equal(b.code, 1);
        assert.match(b.err, /\[SCHEMA_MISMATCH\]/);
        assert.equal(b.out, '', 'nothing is printed');
    });

    test(`${name}: an answer that is not the captured shape is SCHEMA_MISMATCH (exit 1) — ${c.broken.length} variants, never an empty read; one request, no retry, the transport closed`, async () => {
        for (const [i, mutate] of c.broken.entries()) {
            const body = c.good();
            mutate(body);
            const fake = fakeTransport(() => body);
            const r = cleaned(await run(name, c.mod, [], fake), fake);
            assert.equal(r.code, 1, `variant ${i}: ${r.out}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, `variant ${i}`);
            assert.equal(r.out, '', `variant ${i}: nothing is printed as a result`);
            assert.equal(fake.sent.length, 1, `variant ${i}: one request`);
        }
        const notJson = fakeTransport(() => '');
        const e = cleaned(await run(name, c.mod, [], notJson), notJson);
        assert.equal(e.code, 1);
        assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
        assert.equal(notJson.sent.length, 1);
    });

    test(`${name}: a platform business error passes through with its code and words (exit 1); a login answer is exit 77; usage errors come before any transport`, async () => {
        const denied = fakeTransport(() => ({ st: 2001, code: 2001, msg: '系统繁忙，请稍后再试', data: null, extra }));
        const d = cleaned(await run(name, c.mod, [], denied), denied);
        assert.equal(d.code, 1);
        assert.match(d.err, /code 2001 — 系统繁忙，请稍后再试/);
        const gone = fakeTransport(() => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {}, extra }));
        const g = cleaned(await run(name, c.mod, [], gone), gone);
        assert.equal(g.code, 77);
        for (const argv of [['--bogus'], ['--page-size', '5'], ['--id', '1'], ['--transport', 'ftp'], ['--session-file', '/x/y.json']]) {
            const fake = fakeTransport(() => c.good());
            const u = await run(name, c.mod, argv, fake);
            assert.equal(u.code, 2, argv.join(' '));
            assert.equal(fake.state.made, 0, `${argv.join(' ')}: no transport was made`);
            assert.equal(fake.sent.length, 0);
        }
        const h = await run(name, c.mod, ['--help'], null);
        assert.equal(h.code, 0);
        assert.match(h.out.split('\n')[0], new RegExp(`^dy buyin ${name} — .* \\(read only\\)$`));
        assert.match(h.out, new RegExp(`Request: GET ${c.path.replace(/\//g, '\\/')}`));
        assert.match(h.out, /Not verified:/);
        assert.match(h.out, /--transport <t>/);
    });

    test(`${name} over HTTP: the same request through fetch, and a 200 with an empty body is SCHEMA_MISMATCH with exactly one request (never "no data")`, async () => {
        const file = sessionAt(['buyin']);
        const ok = fakeFetch(() => c.good());
        const r = await runHttp(['buyin', name, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: { buyin: { [name]: c.mod } } } });
        assert.equal(r.code, 0, r.err);
        assert.equal(ok.calls.length, 1);
        const call = ok.calls[0];
        assert.equal(call.method, 'GET');
        assert.equal(call.body, undefined);
        assert.equal(new URL(call.url).pathname, c.path);
        assert.equal(new URL(call.url).search, '');
        assert.match(call.headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
        assert.equal(r.json().transport.kind, 'http');
        assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE/);
        const empty = fakeFetch(() => new Response('', { status: 200 }));
        const e = await runHttp(['buyin', name, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: { buyin: { [name]: c.mod } } } });
        assert.equal(e.code, 1);
        assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
        assert.match(e.err, /empty 200 is how 百应 answers a request without the page signature/);
        assert.equal(e.out, '');
        assert.equal(empty.calls.length, 1, 'no retry, no fallback');
    });
}

// ---------------------------------------------------------------------------------------------------------------------
// The paged reads

/** A handler answering `total` made-up rows, `size` per page, pages from 1. */
const paged = (name, total) => (req) => {
    const c = LISTS[name];
    const q = queryOf(req);
    const size = Number(q[c.sizeKey ?? 'page_size']);
    const page = Number(q.page);
    const from = (page - 1) * size;
    const rows = Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, i) => c.row(from + i + 1));
    return c.answer(rows, total, page);
};

for (const [name, c] of Object.entries(LISTS)) {
    test(`${name}: the request is the page's (GET ${c.path}?page&${c.sizeKey ?? 'page_size'}, in that order) and an empty answer is an empty, complete listing`, async () => {
        const fake = fakeTransport(() => c.answer([], 0, 1));
        const r = cleaned(await run(name, c.mod, [], fake), fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.sent.length, 1);
        const req = fake.sent[0];
        assert.equal(req.method, 'GET');
        assert.equal(req.body, null);
        assert.equal(pathOf(req), c.path);
        assert.deepEqual([...new URL(req.url).searchParams.entries()], [['page', '1'], [c.sizeKey ?? 'page_size', String(c.size)]]);
        const res = r.json();
        assert.deepEqual([res.total, res.returned, res.complete, res.pages, res.rows], [0, 0, true, 1, []]);
    });

    test(`${name}: several pages are read (the page size is the page's own), a short last page ends the read, --limit and --max-pages stop it, and it says it is not complete`, async () => {
        const total = c.size * 2 + 3;
        const fake = fakeTransport(paged(name, total));
        const r = cleaned(await run(name, c.mod, [], fake), fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(fake.sent.map((q) => queryOf(q).page), ['1', '2', '3']);
        assert.ok(fake.sent.every((q) => queryOf(q)[c.sizeKey ?? 'page_size'] === String(c.size)));
        const res = r.json();
        assert.deepEqual([res.total, res.returned, res.complete, res.pages], [total, total, true, 3]);
        const limited = fakeTransport(paged(name, total));
        const l = cleaned(await run(name, c.mod, ['--limit', '4'], limited), limited);
        assert.deepEqual([l.json().returned, l.json().complete], [4, false]);
        const capped = fakeTransport(paged(name, total));
        const m = cleaned(await run(name, c.mod, ['--max-pages', '2'], capped), capped);
        assert.deepEqual([m.json().returned, m.json().complete, m.json().pages], [c.size * 2, false, 2]);
        assert.equal(capped.sent.length, 2);
        // the default stops after 10 requests (a long listing is not read to its end unasked) and says it is not complete
        const long = fakeTransport(paged(name, c.size * 15));
        const g = cleaned(await run(name, c.mod, [], long), long);
        assert.deepEqual([g.json().pages, g.json().returned, g.json().complete], [10, c.size * 10, false]);
        assert.equal(long.sent.length, 10);
        // more than the page's own size is refused before anything is made
        const big = fakeTransport(paged(name, total));
        const u = await run(name, c.mod, ['--page-size', String(c.size + 1)], big);
        assert.equal(u.code, 2);
        assert.equal(big.state.made, 0);
    });

    test(`${name}: rows are ${c.shapes ? 'shapes only by default' : 'projected by default'} and --raw returns them as sent`, async () => {
        const fake = fakeTransport(paged(name, 3));
        const r = cleaned(await run(name, c.mod, [], fake), fake);
        const rows = r.json().rows;
        assert.equal(rows.length, 3);
        if (c.shapes) {
            assert.deepEqual(rows[0], c.shape);
            assert.match(r.json().rowsAre, /^shapes only/);
        } else {
            assert.deepEqual(rows[0], { promotionId: '2000000000000000001', productId: '1000000000000000001', title: '测试商品1', category: { id: 301, name: '测试类目1' }, cosRatio: 11 });
            assert.equal(r.json().suggestionType, 8);
            assert.doesNotMatch(r.out, /example\.invalid/, 'the cover link is not printed');
            assert.equal(rows.every((x, i) => x.cosRatio === 11 + i && x.title === `测试商品${i + 1}`), true, 'each field of each row is its own');
        }
        const raw = fakeTransport(paged(name, 3));
        const w = cleaned(await run(name, c.mod, ['--raw'], raw), raw);
        assert.deepEqual(w.json().rows, Array.from({ length: 3 }, (_, i) => c.row(i + 1)));
        if (c.shapes) assert.equal(w.json().rowsAre, 'the platform\'s rows as sent');
    });

    test(`${name}: an answer that is not the captured shape is SCHEMA_MISMATCH (exit 1) — ${c.broken.length} variants; a page that repeats the first row, a total the rows outnumber, a later page that breaks the contract`, async () => {
        for (const [i, mutate] of c.broken.entries()) {
            const body = c.answer([c.row(1), c.row(2)], 2, 1);
            mutate(body);
            const fake = fakeTransport(() => body);
            const r = cleaned(await run(name, c.mod, [], fake), fake);
            assert.equal(r.code, 1, `variant ${i}: ${r.out}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, `variant ${i}`);
            assert.equal(r.out, '', `variant ${i}`);
            assert.equal(fake.sent.length, 1, `variant ${i}: one request`);
        }
        // the platform ignores the page number: the same first row again
        const same = fakeTransport((req) => c.answer(Array.from({ length: c.size }, (_, i) => c.row(i + 1)), c.size * 2, Number(queryOf(req).page)));
        const s = cleaned(await run(name, c.mod, [], same), same);
        assert.equal(s.code, 1);
        assert.match(s.err, /\[SCHEMA_MISMATCH\].*opens with the same first row as page 1/);
        // the second page takes the count past the answer's own total
        const over = fakeTransport((req) => {
            const page = Number(queryOf(req).page);
            return c.answer(Array.from({ length: c.size }, (_, i) => c.row(page * 100 + i)), c.size + 1, page);
        });
        const o = cleaned(await run(name, c.mod, [], over), over);
        if (c.loose) {
            assert.equal(o.code, 0, o.err);
            assert.equal(o.json().complete, false, 'a total the rows outnumber is reported as incomplete, not refused');
            assert.deepEqual(o.json().totalExceeded, { reported: c.size + 1, returned: c.size * 2 });
        } else {
            assert.equal(o.code, 1);
            assert.match(o.err, /\[SCHEMA_MISMATCH\].*"total" is \d+ but \d+ rows have been read/);
        }
        // a broken row on the second page
        const late = fakeTransport((req) => {
            const body = paged(name, c.size + 2)(req);
            if (Number(queryOf(req).page) === 2) c.rowsOf(body).splice(0, 2, c === LISTS['promotion-circle-suggestions'] ? { promotion_id: 1 } : null);
            return body;
        });
        const lt = cleaned(await run(name, c.mod, [], late), late);
        assert.equal(lt.code, 1);
        assert.match(lt.err, /\[SCHEMA_MISMATCH\]/);
    });
}

test('promotion-circle-suggestions: a row is read strictly — every part every captured row carried is required and typed; the cover is required and never printed', () => {
    const ok = suggestionOf(product(1, { cos_ratio: 12 }), 0, 'x');
    assert.deepEqual(ok, { promotionId: '2000000000000000001', productId: '1000000000000000001', title: '测试商品1', category: { id: 301, name: '测试类目1' }, cosRatio: 12 });
    for (const row of [null, [], {}, { ...product(1), cos_ratio: 1.5 }, { ...product(1, { cos_ratio: 1 }), cover: undefined }, { ...product(1, { cos_ratio: 1 }), product_id: '12ab' }]) {
        assert.throws(() => suggestionOf(row, 3, 'x'), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(row)?.slice(0, 60));
    }
});

test('promotion-risk-creators: a further key of num_map is passed on under others by its own name — a key that is a property name of Object.prototype is a key like any other', async () => {
    const c = CASES['promotion-risk-creators'];
    const body = c.good();
    body.data.num_map.constructor = 3;
    body.data.num_map.extra_kind = 5;
    const fake = fakeTransport(() => body);
    const r = cleaned(await run('promotion-risk-creators', c.mod, [], fake), fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().others, { constructor: 3, extra_kind: 5 });
    assert.deepEqual(r.json().counts, { price: 11, none: 12, content: 13, all: 14 });
});

test('promotion-low-cos-strategies: the request is the drawer\'s (page, then pageSize — its own key, 20), the help says it was built from the page\'s code and never captured, and its write is promotion-low-cos-edit', async () => {
    const c = LISTS['promotion-low-cos-strategies'];
    const h = await run('promotion-low-cos-strategies', c.mod, ['--help'], null);
    assert.match(h.out, /Request: GET \/pc\/api\/strategy\/getShopLowCosStrategyList\?page=<n>&pageSize=<n> — the page's own \(built from the page's code, never captured\)/);
    assert.match(h.out, /The drawer's write\n\(a batch commission edit that the platform processes with a delay\) is "buyin promotion-low-cos-edit", which finds its targets in this list/);
    assert.match(h.out, /A total below the rows read is reported as not complete \(several 百应 endpoints answer 0 next to rows\), not refused/);
    assert.doesNotMatch(h.out, /A total the rows read outnumber is SCHEMA_MISMATCH/);
    assert.match(h.out.split('\n')[0], /^dy buyin promotion-low-cos-strategies — .* \(read only\)$/);
    const fake = fakeTransport(() => c.answer([c.row(1)], 1));
    const r = cleaned(await run('promotion-low-cos-strategies', c.mod, [], fake), fake);
    assert.equal(fake.sent[0].url.split('?')[1], 'page=1&pageSize=20', 'no product_info, valid_kol_filter or cos_type: the filter form was untouched');
    assert.equal(r.json().returned, 1);
    // the other list reads keep the page_size key their captures show
    assert.match((await run('promotion-circle-suggestions', circle, ['--help'], null)).out, /\?page=<n>&page_size=<n> — the page's own \(captured 2026-09-28 with page 1 and page_size 10\)/);
});

test('the typed accessors: a required part of the wrong kind is SCHEMA_MISMATCH naming its path; a maybe part is null when absent or null and typed when present', () => {
    assert.equal(need({ a: 5 }, 'a', 'int', 'data.a', 'x'), 5);
    assert.equal(need({ a: '12' }, 'a', 'digits', 'data.a', 'x'), '12');
    assert.throws(() => need({ a: '12ab' }, 'a', 'digits', 'data.a', 'x'), /"data\.a" is a string, not a text of digits/);
    assert.throws(() => need({}, 'a', 'bool', 'data.a', 'x'), /"data\.a" is missing, not true or false/);
    assert.throws(() => need({ a: null }, 'a', 'list', 'data.a', 'x'), /is null, not a list/);
    assert.throws(() => need({ a: [] }, 'a', 'object', 'data.a', 'x'), /is a list, not an object/);
    assert.throws(() => count({ a: -1 }, 'a', 'data.a', 'x'), /is -1, not a count/);
    assert.throws(() => count({ a: 1.5 }, 'a', 'data.a', 'x'), /not a whole number/);
    assert.equal(count({ a: 0 }, 'a', 'data.a', 'x'), 0);
    assert.equal(maybe({}, 'a', 'text', 'p', 'x'), null);
    assert.equal(maybe({ a: null }, 'a', 'text', 'p', 'x'), null);
    assert.equal(maybe({ a: 'v' }, 'a', 'text', 'p', 'x'), 'v');
    assert.throws(() => maybe({ a: 5 }, 'a', 'text', 'p', 'x'), /"p" is a number, not a text/);
});

test('every information read asks who the session is first when told to — another login is exit 79, and NOTHING else is sent (the identity guard reaches the reads of this family)', async () => {
    const reads = { ...Object.fromEntries(Object.entries(CASES).map(([n, c]) => [n, [c.mod, []]])), ...Object.fromEntries(Object.entries(LISTS).map(([n, c]) => [n, [c.mod, []]])), 'promotion-strategy-state': [stateCmd, ['--product', pid(1)]] };
    assert.equal(Object.keys(reads).length, 9);
    for (const [name, [mod, args]] of Object.entries(reads)) {
        const other = makePlatform({ shop: '9100000000000002' });
        const r = await runOnPlatform(name, mod, [...args, '--expect-shop-id', SHOP], other);
        assert.equal(r.code, 79, `${name}: ${r.err}`);
        assert.deepEqual(other.log, ['GET /index/getUser'], `${name}: only the identity request was sent`);
        assert.equal(r.closed, r.made, `${name}: every transport made was closed`);
    }
});
