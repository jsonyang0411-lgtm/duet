import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as uni from '../src/commands/qianchuan/uni-campaigns.mjs';
import { OVERALL_COLUMNS, OVERALL_PAGE_VIEWS, OVERALL_METRICS, overallBody, overallMetricsOf } from '../src/commands/qianchuan/overall-campaigns.mjs';
import { AAVID, pageFactory, runCommand } from './qianchuan-write-helpers.mjs';

// `qianchuan uni-campaigns --scene overall|all` with the 乘方 page's OWN columns (--overall-columns page, the default): the dataset, the 30 / 14 metrics, IsOverallRoi,
// NeedRequestOptional and Dimensions that the React page /overall-prom sends (captured 2026-10-12 with the page's writes blocked), against a fake platform that answers the
// cells the way the 全域 table does. The one-metric request of earlier versions (--overall-columns cost) has its tests in qianchuan-uni-campaigns-overall.test.mjs. Every id and
// figure here is made up.

const REQUIRED = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
const SUMMARY = '/ad/api/pmc/v1/uni-promotion/ad/list-summary';

// the metric lists exactly as the page sent them (the literal text, so that a change of the lists in the code is a change in this file)
const PAGE_V1 = [
    'total_prepay_and_pay_settle_overall_roi2_1h', 'total_prepay_and_pay_settle_overall_roi2_1h_primary', 'stat_cost_for_overall_roi2', 'stat_cost_for_overall_roi2_primary',
    'total_order_settle_amount_for_roi2_1h', 'total_order_settle_amount_for_roi2_1h_primary', 'total_order_settle_count_for_roi2_1h', 'total_order_settle_count_for_roi2_1h_primary',
    'total_order_real_settle_amount_for_roi2_1h', 'total_order_real_settle_amount_for_roi2_1h_primary', 'total_refund_order_gmv_for_roi2_1h_rate',
    'total_refund_order_gmv_for_roi2_1h_rate_primary', 'total_order_settle_amount_rate_for_roi2_1h', 'total_order_settle_amount_rate_for_roi2_1h_primary',
    'total_pay_order_count_for_roi2', 'total_pay_order_count_for_roi2_primary', 'total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_include_coupon_for_roi2_primary',
    'total_pay_order_gmv_for_roi2', 'total_pay_order_gmv_for_roi2_primary', 'total_order_settle_amount_for_roi2_7d', 'total_order_settle_amount_for_roi2_7d_primary',
    'stat_cost_for_roi2', 'stat_cost_for_roi2_primary', 'total_cost_per_pay_order_settle_for_overall_roi2_1h', 'total_cost_per_pay_order_settle_for_overall_roi2_1h_primary',
    'shop_estimated_comission_cost', 'shop_estimated_comission_cost_primary', 'total_cost_per_pay_order_for_roi2', 'total_cost_per_pay_order_for_roi2_primary',
];
const PAGE_V2 = [
    'total_prepay_and_pay_settle_overall_roi2_1h', 'stat_cost_for_overall_roi2', 'total_order_settle_amount_for_roi2_1h', 'total_order_settle_count_for_roi2_1h',
    'total_order_real_settle_amount_for_roi2_1h', 'total_refund_order_gmv_for_roi2_1h_rate', 'total_order_settle_amount_rate_for_roi2_1h', 'total_pay_order_count_for_roi2',
    'total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_for_roi2', 'total_order_settle_amount_for_roi2_7d', 'stat_cost_for_roi2',
    'total_cost_per_pay_order_settle_for_overall_roi2_1h', 'total_cost_per_pay_order_for_roi2',
];

const camel = (name) => name.match(/[a-z]+|\d+/g).map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('');
/** A made-up cell per requested metric, keyed the way the platform keys them (camelCase): the value of a metric is its position in the list (so a swapped column is seen). */
const cells = (metrics, n = 0) => ({ metrics: Object.fromEntries(metrics.map((m, i) => [camel(m), { value: 100 * n + i, valueStr: `v${n}-${i}`, controlType: 1 }])) });
const ad = (id) => ({
    id, name: `plan ${id}`, marGoal: 1, smartBidType: 0, adlabScene: 1, budget: '2500000', budgetMode: 0, ecpRoi2Goal: 3, externalActionName: 'x',
    adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中', frozenReasonType: 0, operation: { optStatusOperation: { editable: true, code: 0, msg: '' } },
    createTime: '1700000', modifyTime: '1700001',
});

/** The fake: one plan per view; the list answer carries a cell for every metric the request names (what the page's request would get). */
function platform({ drop = null } = {}) {
    return ({ url, body }) => {
        if (url.pathname === SUMMARY) return { status_code: 0, message: 'success', data: { totalNum: '1', totalMetrics: {} } };
        if (url.pathname === REQUIRED && body.Params) {
            const p = body.Params;
            const view = p.AdFilter.UniPromShopFilter.UniPromShopView;
            const id = `70${view}1`;
            const entry = cells(p.Metrics, view);
            if (drop) for (const m of drop) delete entry.metrics[camel(m)];
            return {
                status_code: 0, message: 'success',
                data: { adInfos: [ad(id)], adStatsMap: { [id]: entry }, adGoodsMap: {}, adRoomInfoMap: {}, ownerCopyMaterialMap: {}, ownerCopyMaterialMidMap: {}, adDimensionsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 100 } },
            };
        }
        if (url.pathname === REQUIRED) return { status_code: 0, message: 'success', data: { adInfos: [], adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId: 's1', pagination: { page: 1, pageSize: 20, totalNum: '0' } } };
        return { status_code: 0, message: 'success', data: { adInfos: [], pagination: { page: 1, pageSize: 20, totalNum: '0' } } };
    };
}
async function go(argv, handler) {
    const factory = pageFactory(handler);
    const r = await runCommand(argv, uni, 'uni-campaigns', factory);
    assert.equal(factory.closed, factory.made, 'every transport that was made was closed');
    return { ...r, factory };
}
const lists = (r) => r.factory.sent.filter((s) => s.path === REQUIRED).map((s) => JSON.parse(s.body)).filter((b) => b.Params);
const START = ['--start', '2026-10-09', '--end', '2026-10-11', '--no-optional'];

test('the page\'s columns are the literal lists captured on 2026-10-12: 30 metrics for 商品自选, 14 for 全店托管, in the page\'s order, and two modes only', () => {
    assert.deepEqual([...OVERALL_PAGE_VIEWS[1].metrics], PAGE_V1);
    assert.deepEqual([...OVERALL_PAGE_VIEWS[2].metrics], PAGE_V2);
    assert.equal(OVERALL_PAGE_VIEWS[1].dataset, 'overall_roi_promotion_list_for_product_v2');
    assert.equal(OVERALL_PAGE_VIEWS[2].dataset, 'overall_roi_unishop_promotion_list_for_product_v2');
    assert.deepEqual([...OVERALL_COLUMNS], ['cost', 'page']);
    assert.deepEqual(overallMetricsOf({ uniPromShopView: 1 }), [...OVERALL_METRICS], 'no columns given: the one-metric request');
    assert.deepEqual(overallMetricsOf({ uniPromShopView: 2, columns: 'page' }), PAGE_V2);
    assert.throws(() => Object.assign(OVERALL_PAGE_VIEWS[1].metrics, ['x']), TypeError, 'the lists are frozen');
});

test('the page body, as TEXT with the key order of the page: nested Params, AdFilter with IsOverallRoi, the dataset of the view, Dimensions; the aavid and _origin_ajax_ as ever', () => {
    const body = overallBody({ aavid: AAVID, uniPromShopView: 1, start: '2026-10-09', end: '2026-10-11', page: 2, pageSize: 100, columns: 'page' });
    assert.equal(JSON.stringify(body), JSON.stringify({
        _origin_ajax_: 1, UseNewChain: true,
        Params: {
            DiscardTotalNum: true, NeedRequestOptional: true, ListAdsModules: [10, 4, 20], OrderBy: { Field: 'create_time', Type: 2 }, PageParams: { Page: 2, PageSize: 100 },
            AdFilter: {
                AdlabScene: 1, MarGoal: 1, SmartBidType: 0, DataTimeRange: { StartTime: '2026-10-09 00:00:00', EndTime: '2026-10-11 23:59:59' }, IsOverallRoi: 1, UniPromShopFilter: { UniPromShopView: 1 },
            },
            Metrics: PAGE_V1, SophonxDataSetKey: 'overall_roi_promotion_list_for_product_v2', Dimensions: ['dynamic_external_action'],
        },
        aavid: AAVID,
    }));
    const shop = overallBody({ aavid: AAVID, uniPromShopView: 2, start: '2026-10-09', end: '2026-10-11', page: 1, pageSize: 100, columns: 'page' });
    assert.equal(shop.Params.SophonxDataSetKey, 'overall_roi_unishop_promotion_list_for_product_v2');
    assert.deepEqual(shop.Params.Metrics, PAGE_V2);
    assert.equal(shop.Params.AdFilter.UniPromShopFilter.UniPromShopView, 2);
    // no columns, or 'cost': the request of earlier versions, untouched (no IsOverallRoi, no Dimensions, NeedRequestOptional false)
    for (const columns of [undefined, 'cost']) {
        const old = overallBody({ aavid: AAVID, uniPromShopView: 1, start: '2026-10-09', end: '2026-10-11', page: 1, pageSize: 100, columns });
        assert.equal(old.Params.SophonxDataSetKey, 'overall_roi_promotion_list_for_product');
        assert.equal(old.Params.NeedRequestOptional, false);
        assert.deepEqual(old.Params.Metrics, ['stat_cost_for_roi2']);
        assert.equal('IsOverallRoi' in old.Params.AdFilter, false);
        assert.equal('Dimensions' in old.Params, false);
    }
    assert.throws(() => overallBody({ aavid: AAVID, uniPromShopView: 9, start: 'a', end: 'b', page: 1, pageSize: 1, columns: 'page' }), /no page columns/);
});

test('--scene overall sends the page\'s request by default (the same on the wire as the builder), per view, and each listing says which columns it asked for', async () => {
    const r = await go(['--scene', 'overall', ...START], platform());
    assert.equal(r.code, 0, r.err);
    const sent = lists(r);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[0], JSON.parse(JSON.stringify(overallBody({ aavid: AAVID, uniPromShopView: 1, start: '2026-10-09', end: '2026-10-11', page: 1, pageSize: 100, columns: 'page' }))));
    assert.deepEqual(sent[1], JSON.parse(JSON.stringify(overallBody({ aavid: AAVID, uniPromShopView: 2, start: '2026-10-09', end: '2026-10-11', page: 1, pageSize: 100, columns: 'page' }))));
    const out = r.json();
    assert.deepEqual(out.listings.map((l) => l.statsMetrics), [PAGE_V1, PAGE_V2]);
    assert.deepEqual(out.listings.map((l) => l.statsDataset), ['overall_roi_promotion_list_for_product_v2', 'overall_roi_unishop_promotion_list_for_product_v2']);
    assert.deepEqual(out.listings.map((l) => l.complete), [true, true]);
});

test('the rows carry every column as the platform\'s cell { value, valueStr, controlType } under the metric\'s own name — 综合营销ROI, 综合成本 and 净成交金额 among them', async () => {
    const r = await go(['--scene', 'overall', ...START], platform());
    assert.equal(r.code, 0, r.err);
    const [shop1, shop2] = r.json().listings;
    const row1 = shop1.rows[0];
    assert.deepEqual(Object.keys(row1.stats), PAGE_V1, 'the 30 columns, in the request\'s order');
    assert.deepEqual(row1.stats.total_prepay_and_pay_settle_overall_roi2_1h, { value: 100, valueStr: 'v1-0', controlType: 1 });
    assert.deepEqual(row1.stats.stat_cost_for_overall_roi2, { value: 102, valueStr: 'v1-2', controlType: 1 });
    assert.deepEqual(row1.stats.total_order_settle_amount_for_roi2_1h, { value: 104, valueStr: 'v1-4', controlType: 1 });
    assert.equal(row1.roi2Goal, 3, 'the goal stays where it was: roi2Goal, beside the figures it is compared with');
    assert.deepEqual(Object.keys(shop2.rows[0].stats), PAGE_V2, 'the 14 columns of the 全店托管 view');
    assert.equal(shop2.rows[0].stats.stat_cost_for_roi2.valueStr, 'v2-11');
});

test('a column the answer has no cell for is null (the platform may leave one out); the other columns of the row are still read', async () => {
    const r = await go(['--scene', 'overall', ...START], platform({ drop: ['total_order_settle_amount_for_roi2_1h', 'shop_estimated_comission_cost_primary'] }));
    assert.equal(r.code, 0, r.err);
    const stats = r.json().listings[0].rows[0].stats;
    assert.equal(stats.total_order_settle_amount_for_roi2_1h, null);
    assert.equal(stats.shop_estimated_comission_cost_primary, null);
    assert.equal(stats.stat_cost_for_overall_roi2.value, 102);
    assert.equal(Object.keys(stats).length, 30);
});

test('--overall-columns cost is the request of earlier versions (one metric, the old dataset) and says so in each listing; anything else is a usage error before a transport is opened', async () => {
    const r = await go(['--scene', 'overall', '--overall-columns', 'cost', ...START], platform());
    assert.equal(r.code, 0, r.err);
    const sent = lists(r);
    assert.deepEqual(sent.map((b) => b.Params.SophonxDataSetKey), ['overall_roi_promotion_list_for_product', 'overall_roi_promotion_list_for_product']);
    assert.deepEqual(sent.map((b) => b.Params.Metrics), [['stat_cost_for_roi2'], ['stat_cost_for_roi2']]);
    assert.deepEqual(r.json().listings.map((l) => l.statsMetrics), [['stat_cost_for_roi2'], ['stat_cost_for_roi2']]);
    assert.deepEqual(r.json().listings.map((l) => 'statsDataset' in l), [false, false]);
    for (const bad of ['all', 'v2', '', 'PAGE']) {
        const b = await go(['--scene', 'overall', '--overall-columns', bad, ...START], platform());
        assert.equal(b.code, 2, `--overall-columns ${JSON.stringify(bad)}`);
        assert.match(b.err, /--overall-columns must be page or cost/);
        assert.equal(b.factory.made, 0, 'nothing was opened');
    }
});

test('--scene uni (the default) is untouched by the option: its four views send the flat 全域 bodies, and --overall-columns changes nothing there', async () => {
    const plain = await go(['--no-optional'], platform());
    const withOption = await go(['--no-optional', '--overall-columns', 'cost'], platform());
    const flat = (r) => r.factory.sent.map((s) => `${s.path} ${s.body}`);
    assert.deepEqual(flat(withOption), flat(plain));
    assert.equal(lists(plain).length, 0, 'no 乘方 request in the default run');
    assert.equal(plain.json().listings.every((l) => l.scene === 'uni'), true);
});

test('--scene all reads the 全域 views as ever and the 乘方 views with the page\'s columns', async () => {
    const r = await go(['--scene', 'all', ...START], platform());
    assert.equal(r.code, 0, r.err);
    const out = r.json();
    assert.deepEqual(out.listings.map((l) => l.scene), ['uni', 'uni', 'uni', 'uni', 'overall', 'overall']);
    assert.deepEqual(out.listings.filter((l) => l.scene === 'overall').map((l) => l.statsMetrics), [PAGE_V1, PAGE_V2]);
    assert.equal(lists(r).every((b) => b.Params.NeedRequestOptional === true), true);
});

test('--raw keeps the platform\'s rows and whole adStatsMap entries whichever columns were asked for; the listing still names the columns', async () => {
    const r = await go(['--scene', 'overall', '--raw', ...START], platform());
    assert.equal(r.code, 0, r.err);
    const first = r.json().listings[0];
    assert.equal(Object.keys(first.rows[0].stats.metrics).length, 30, 'the whole entry of the plan');
    assert.deepEqual(first.statsMetrics, PAGE_V1);
});
