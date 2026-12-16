import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as liveCampaigns from '../src/commands/qianchuan/live-campaigns.mjs';
import {
    OVERALL_LIVE_DATASET, OVERALL_LIVE_EXTRA_METRICS, OVERALL_LIVE_METRICS, OVERALL_LIVE_PAGE_METRICS, overallLiveBody, overallLivePage, overallLiveSummaryBody,
} from '../src/commands/qianchuan/live-overall-common.mjs';
import { AAVID, GFVERSION, HAS_PATH, LIST_PATH, bodyOf, fakeTransport, hasAnswer, liveAd, liveAnswer, pathOf, queryOf, runLive } from './qianchuan-live-helpers.mjs';

// `qianchuan uni-live-campaigns --scene overall|all`：千川乘方 · 推直播间表（adlabScene 1）。请求逐字对照 2026-12-15 页面实抓（键序、数据集、模块、过滤条件）；
// 应答按实抓的形状构造（无 pagination.totalNum，总数来自 list-summary），所有 ID、名称与数值均为虚构。

const NAME = 'uni-live-campaigns';
const SUMMARY_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-summary';
const DAY = ['--start', '2026-12-15', '--end', '2026-12-15'];

/** 实抓页面的 28 个 Metrics，逐字抄写（顺序即页面顺序）。 */
const CAPTURED_PAGE_METRICS = [
    'total_prepay_and_pay_settle_overall_roi2_1h', 'total_prepay_and_pay_settle_overall_roi2_1h_primary', 'total_order_settle_amount_for_roi2_1h', 'total_order_settle_amount_for_roi2_1h_primary',
    'total_order_settle_count_for_roi2_1h', 'total_order_settle_count_for_roi2_1h_primary', 'total_order_real_settle_amount_for_roi2_1h', 'total_order_real_settle_amount_for_roi2_1h_primary',
    'total_refund_order_gmv_for_roi2_1h_rate', 'total_refund_order_gmv_for_roi2_1h_rate_primary', 'total_order_settle_amount_rate_for_roi2_1h', 'total_order_settle_amount_rate_for_roi2_1h_primary',
    'total_pay_order_count_for_roi2', 'total_pay_order_count_for_roi2_primary', 'total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_include_coupon_for_roi2_primary',
    'total_pay_order_gmv_for_roi2', 'total_pay_order_gmv_for_roi2_primary', 'total_order_settle_amount_for_roi2_7d', 'total_order_settle_amount_for_roi2_7d_primary',
    'stat_cost_for_overall_roi2', 'stat_cost_for_overall_roi2_primary', 'stat_cost', 'stat_cost_for_roi2_primary',
    'total_cost_per_pay_order_settle_for_overall_roi2_1h', 'total_cost_per_pay_order_settle_for_overall_roi2_1h_primary', 'total_cost_per_pay_order_for_roi2', 'total_cost_per_pay_order_for_roi2_primary',
];

const cell = (v) => ({ value: v, controlType: 1, valueStr: String(v) });
/** 一个乘方行的 adStatsMap 条目：每个核心指标各有自己的值。 */
const overallStats = () => ({
    metrics: {
        statCostForRoi2: cell(101), totalPayOrderCountForRoi2: cell(102), totalPayOrderGmvIncludeCouponForRoi2: cell(103), totalPrepayAndPayOrderRoi2: cell(1.04), totalPrepayAndPaySettleRoi21H: cell(1.05),
        statCostForRoi2Primary: cell(201), totalPayOrderCountForRoi2Primary: cell(202), totalPayOrderGmvIncludeCouponForRoi2Primary: cell(203), totalPrepayAndPayOrderRoi2Primary: cell(2.04),
        totalPrepayAndPaySettleRoi21HPrimary: cell(2.05),
        totalPrepayAndPaySettleOverallRoi21H: cell(3.01), statCostForOverallRoi2: cell(302), totalOrderSettleAmountForRoi21H: cell(303),
        totalPrepayAndPaySettleOverallRoi21HPrimary: { value: 0, controlType: 0, valueStr: '-' }, statCostForOverallRoi2Primary: cell(402), totalOrderSettleAmountForRoi21HPrimary: cell(0),
    },
});

/** 乘方表的一页：形状同实抓（pagination 只有 page / pageSize）。 */
function overallAnswer(rows, { stats } = {}) {
    const a = liveAnswer(rows, { stats: stats ?? Object.fromEntries(rows.map((r) => [r.id, overallStats()])) });
    a.data.pagination = { page: 1, pageSize: 10 };
    return a;
}
const overallAd = (id, over = {}) => liveAd(id, { adlabScene: 1, overallRoiCostItems: [3, 4], ecpRoi2Goal: 17.8, ...over });

const platform = ({ list, summary = () => ({ data: { totalNum: '1', totalMetrics: { metrics: {} } }, status_code: 0, message: 'success' }) }) => (req) => {
    const p = pathOf(req);
    if (p === HAS_PATH) return hasAnswer({ scene: queryOf(req).AdlabScene === '1' ? 1 : null });
    if (p === SUMMARY_PATH) return summary(req);
    if (p === LIST_PATH) return list(req);
    return { status_code: 999, message: `unexpected ${p}` };
};

async function go(argv, fake) {
    const r = await runLive(argv, fake, { module: liveCampaigns, name: NAME });
    assert.equal(fake.state.closed, fake.state.made);
    return r;
}

test('乘方推直播间：Metrics 前 28 个与页面实抓逐字一致，核心统计所需指标追加在后且不重复', () => {
    assert.deepEqual([...OVERALL_LIVE_PAGE_METRICS], CAPTURED_PAGE_METRICS);
    assert.deepEqual(OVERALL_LIVE_METRICS.slice(0, 28), CAPTURED_PAGE_METRICS);
    assert.equal(new Set(OVERALL_LIVE_METRICS).size, OVERALL_LIVE_METRICS.length);
    for (const m of liveCampaigns.LIVE_CORE_STATS_METRICS.overall ? Object.values(liveCampaigns.LIVE_CORE_STATS_METRICS.overall) : []) assert.ok(OVERALL_LIVE_METRICS.includes(m), m);
    for (const m of Object.values(liveCampaigns.LIVE_CORE_STATS_METRICS.basic)) assert.ok(OVERALL_LIVE_METRICS.includes(m), m);
    assert.deepEqual([...OVERALL_LIVE_EXTRA_METRICS], OVERALL_LIVE_METRICS.slice(28));
});

test('乘方推直播间：list-required 与 list-summary 的请求体与页面实抓同形（键序、数据集、模块、过滤），不带 _origin_ajax_ 与 body 内 aavid', () => {
    const body = overallLiveBody({ start: '2026-12-15', end: '2026-12-15', page: 1, pageSize: 10 });
    assert.deepEqual(Object.keys(body), ['Params', 'UseNewChain']);
    assert.deepEqual(Object.keys(body.Params), ['DiscardTotalNum', 'NeedRequestOptional', 'ListAdsModules', 'OrderBy', 'PageParams', 'AdFilter', 'Metrics', 'SophonxDataSetKey', 'Dimensions']);
    assert.deepEqual({ ...body.Params, Metrics: undefined }, {
        DiscardTotalNum: true, NeedRequestOptional: true, ListAdsModules: [10, 4, 20, 7], OrderBy: { Field: 'create_time', Type: 2 }, PageParams: { Page: 1, PageSize: 10 },
        AdFilter: { AdlabScene: 1, MarGoal: 2, SmartBidType: 0, DataTimeRange: { StartTime: '2026-12-15 00:00:00', EndTime: '2026-12-15 23:59:59' }, IsOverallRoi: 1 },
        Metrics: undefined, SophonxDataSetKey: 'overall_roi_promotion_list_for_live_v2', Dimensions: ['dynamic_external_action'],
    });
    assert.equal(body.UseNewChain, true);
    const summary = overallLiveSummaryBody({ start: '2026-12-15', end: '2026-12-15' });
    assert.deepEqual(Object.keys(summary), ['DiscardTotalNum', 'NeedRequestOptional', 'Metrics', 'SophonxDataSetKey', 'Dimensions', 'AdFilter']);
    assert.deepEqual(summary.AdFilter, { AdlabScene: 1, MarGoal: 2, SmartBidType: 0, IsOverallRoi: 1, AdlabMode: 1, StartTime: '2026-12-15 00:00:00', EndTime: '2026-12-15 23:59:59' });
    assert.equal(summary.SophonxDataSetKey, OVERALL_LIVE_DATASET);
});

test('--scene overall：先 list-summary 再 list-required，读出乘方计划，adlabScene 1、roi2Goal、stats.overall / basic 五字段与综合营销口径齐全', async () => {
    const fake = fakeTransport(platform({ list: () => overallAnswer([overallAd('1883000000000001')]) }));
    const r = await go(['--scene', 'overall', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    const sent = fake.sent.filter((s) => pathOf(s) !== HAS_PATH);
    assert.deepEqual(sent.map(pathOf), [SUMMARY_PATH, LIST_PATH]);
    for (const s of sent) {
        assert.deepEqual(queryOf(s), { aavid: AAVID, gfversion: GFVERSION });
        assert.equal(Object.hasOwn(bodyOf(s), '_origin_ajax_'), false);
        assert.equal(Object.hasOwn(bodyOf(s), 'aavid'), false);
    }
    const out = r.json();
    assert.equal(out.scene, 'overall (adlabScene 1)');
    assert.deepEqual(out.scenes, ['overall']);
    assert.equal(out.listings.length, 1);
    const [l] = out.listings;
    assert.equal(l.scene, 'overall');
    assert.equal(l.complete, true);
    assert.deepEqual(l.notes, [{ nobid: 'the 乘方推直播间 放量 view was not read: its requests were never captured' }]);
    const [row] = l.rows;
    assert.equal(row.id, '1883000000000001');
    assert.equal(row.adlabScene, 1);
    assert.equal(row.scene, 'overall');
    assert.equal(row.roi2Goal, 17.8);
    assert.deepEqual(row.stats, {
        overall: { costYuan: 101, payOrderCount: 102, payOrderGmvYuan: 103, payRoi: 1.04, netRoi: 1.05 },
        basic: { costYuan: 201, payOrderCount: 202, payOrderGmvYuan: 203, payRoi: 2.04, netRoi: 2.05 },
        overallMarketing: { overall: { roi: 3.01, costYuan: 302, settleAmountYuan: 303 }, basic: { roi: null, costYuan: 402, settleAmountYuan: 0 } },
    });
});

test('--scene all：先读全域两个视图（请求与原来逐字相同），再读乘方；默认 --scene 仍只读全域且不发 list-summary', async () => {
    const list = (req) => (bodyOf(req).UseNewChain ? overallAnswer([overallAd('1883000000000001')]) : liveAnswer([]));
    const fake = fakeTransport(platform({ list }));
    const r = await go(['--scene', 'all', ...DAY], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().listings.map((l) => `${l.scene}:${l.bid}`), ['uni:custom', 'uni:nobid', 'overall:custom']);
    assert.equal(r.json().scene, 'default (adlabScene 0) + overall (adlabScene 1)');
    const def = fakeTransport(platform({ list: () => liveAnswer([]) }));
    const d = await go([...DAY], def);
    assert.equal(d.code, 0, d.err);
    assert.equal(def.sent.some((s) => pathOf(s) === SUMMARY_PATH), false);
    assert.equal(d.json().scene, 'default (adlabScene 0)');
    assert.deepEqual(d.json().listings.map((l) => l.scene), ['uni', 'uni']);
});

test('乘方表里出现 adlabScene 0 的行：SCHEMA_MISMATCH，不混两张表', async () => {
    const fake = fakeTransport(platform({ list: () => overallAnswer([overallAd('1883000000000001', { adlabScene: 0 })]) }));
    const r = await go(['--scene', 'overall', ...DAY], fake);
    assert.notEqual(r.code, 0);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.match(r.err, /adlabScene 0/);
});

test('用法：--scene overall 配 --bid nobid、--status、--search 都在发请求前拒绝；未知 --scene 拒绝', async () => {
    for (const argv of [['--scene', 'overall', '--bid', 'nobid'], ['--scene', 'all', '--status', 'enable'], ['--scene', 'overall', '--search', '123'], ['--scene', 'both']]) {
        const fake = fakeTransport(platform({ list: () => liveAnswer([]) }));
        const r = await runLive(argv, fake, { module: liveCampaigns, name: NAME });
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(fake.sent.length, 0);
    }
});

test('overallLivePage：空页可缺 adRoomInfoMap；有行时缺 adRoomInfoMap 仍是 SCHEMA_MISMATCH', () => {
    const empty = { data: { adInfos: [], pagination: { page: 1, pageSize: 10 } }, status_code: 0 };
    assert.deepEqual(overallLivePage(empty, 'p', { total: 0 }).rows, []);
    const a = overallAnswer([overallAd('1883000000000001')]);
    delete a.data.adRoomInfoMap;
    assert.throws(() => overallLivePage(a, 'p', { total: 1 }), /adRoomInfoMap/);
});
