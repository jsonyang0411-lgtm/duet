// 千川乘方 · 推直播间（AdlabScene 1, MarGoal 2）计划表：`qianchuan uni-live-campaigns --scene overall|all` 读它。不是命令，不导出 `run`。
//
// 证据等级 A：2026-12-15 22:2x 在真实账户的 React 乘方页 /overall-prom（推直播间视图）页面加载时实抓（capture --with-values，只读，证据在仓库外
// ~/.douyin-engineering/evidence-2026-12-15/cap-overall-live-list.json），随后用本工具的页面传输按同一请求只读复核（多要了几个指标，平台全部作答）。
//
// 两个请求（页面原样，均为 POST，账户只在 query 里；页面这两个请求体里没有 `_origin_ajax_` 与 body 内 aavid，与 overall-campaigns.mjs 商品乘方表的旧形态不同）：
//   POST /ad/api/pmc/v1/uni-promotion/ad/list-summary?aavid&gfversion        表格总数
//     { DiscardTotalNum: true, NeedRequestOptional: true, Metrics: [...], SophonxDataSetKey: "overall_roi_promotion_list_for_live_v2", Dimensions: ["dynamic_external_action"],
//       AdFilter: { AdlabScene: 1, MarGoal: 2, SmartBidType: 0, IsOverallRoi: 1, AdlabMode: 1, StartTime, EndTime } }
//     -> { data: { totalNum: "1"（字符串）, totalMetrics } }
//   POST /ad/api/pmc/v1/uni-promotion/ad/list-required?aavid&gfversion      行
//     { Params: { DiscardTotalNum: true, NeedRequestOptional: true, ListAdsModules: [10, 4, 20, 7], OrderBy: { Field: "create_time", Type: 2 }, PageParams: { Page, PageSize },
//                 AdFilter: { AdlabScene: 1, MarGoal: 2, SmartBidType: 0, DataTimeRange: { StartTime, EndTime }, IsOverallRoi: 1 },
//                 Metrics: [...], SophonxDataSetKey: "overall_roi_promotion_list_for_live_v2", Dimensions: ["dynamic_external_action"] }, UseNewChain: true }
//     -> { data: { adInfos, adStatsMap, adRoomInfoMap, adGoodsMap, ownerCopyMaterialMap, ownerCopyMaterialMidMap, adDimensionsMap, moduleErrors, sessionId, pagination: { page, pageSize } } }
//   列表应答没有 totalNum（与商品乘方表一致），总数取 list-summary。页面随后发的 list-optional（SessionId + 22 个模块）本工具不发：投影不需要。
//   列配置：getUserConfAndDataSet { ModuleId: "7580267836992389158" }（数据集 overall_roi_promotion_list_for_live_v2，「推直播-综合营销roi-计划列表-计划表格V2」，49 个指标）。
//
// 指标：页面选中的 14 列各带 `_primary`（共 28 个，OVERALL_LIVE_PAGE_METRICS，逐字照抓包）；核心统计需要的 stat_cost_for_roi2、整体支付 ROI（total_prepay_and_pay_order_roi2，数据集里有）、
// 净成交 ROI 1h（total_prepay_and_pay_settle_roi2_1h，数据集未列，但 2026-12-15 只读复核时平台照常作答）及其 `_primary` 追加在后（OVERALL_LIVE_EXTRA_METRICS）。
// 因此 stats.overall / stats.basic 与全域表同字段（live-campaigns.mjs LIVE_CORE_STATS_METRICS），另加乘方特有的 stats.overallMarketing：
// 综合营销ROI（total_prepay_and_pay_settle_overall_roi2_1h，计划 ROI 目标 ecpRoi2Goal 对照的就是它）、综合成本、净成交金额。
//
// 行：与全域推直播间行同一类型（marGoal 2，adRoomInfoMap 给抖音号与直播间），按 live-common.mjs livePage / liveRow 校验与投影；另要求每行 adlabScene 1，
// 否则平台没有按场景过滤，整个列表不可信（SCHEMA_MISMATCH）。乘方推直播间行额外带 overallRoiCostItems（实抓 [3, 4]）、deepExternalAction 576。
//
// 未抓包、不发送：放量（SmartBidType 7）乘方推直播间视图——get-uni-prom-has-pc-delivery?AdlabScene=1 有这一项（实抓 hasPcDelivery false），
// 页面视图与请求未见过，所以 --bid nobid 配 --scene overall 是用法错误，--bid all 只读控成本并在结果里说明。

import { objectField, readJson, readList, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { ADLAB_SCENE_OVERALL, accountQuery, mismatch, sceneOf } from './common.mjs';
import { LIST_PATH, MAR_GOAL_LIVE, livePage } from './live-common.mjs';

export const OVERALL_LIVE_SUMMARY_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-summary';
export const OVERALL_LIVE_DATASET = 'overall_roi_promotion_list_for_live_v2';
/** 列配置模块（getUserConfAndDataSet ModuleId，实抓）。 */
export const OVERALL_LIVE_MODULE_ID = '7580267836992389158';
/** 乘方推直播间表只有控成本视图被抓到（SmartBidType 0）。 */
export const OVERALL_LIVE_BID = 0;
export const OVERALL_LIVE_LIST_MODULES = Object.freeze([10, 4, 20, 7]);
/** 乘方推直播间表 list-optional 的模块（实抓：{ SessionId, SessionID, ListAdsModules: 这 22 个 }，不带 _origin_ajax_ 与 aavid）；应答行带 assistTaskInfoMap 与 aggregateCid。 */
export const OVERALL_LIVE_OPTIONAL_MODULES = Object.freeze([22, 29, 34, 36, 9, 17, 18, 21, 25, 37, 38, 40, 42, 43, 24, 41, 54, 55, 32, 35, 30, 46]);
/** 页面默认每页 10；100 在只读复核里未试，故上限按页面分页器 [10, 20, 50, 100] 的 live 表规则走（live-campaigns.mjs LIVE_PAGE_SIZES）。 */
export const OVERALL_LIVE_DEFAULT_PAGE_SIZE = 10;

/** 页面选中的 14 列（实抓 SelectInfos 顺序）。 */
const PAGE_COLUMNS = Object.freeze([
    'total_prepay_and_pay_settle_overall_roi2_1h', 'total_order_settle_amount_for_roi2_1h', 'total_order_settle_count_for_roi2_1h', 'total_order_real_settle_amount_for_roi2_1h',
    'total_refund_order_gmv_for_roi2_1h_rate', 'total_order_settle_amount_rate_for_roi2_1h', 'total_pay_order_count_for_roi2', 'total_pay_order_gmv_include_coupon_for_roi2',
    'total_pay_order_gmv_for_roi2', 'total_order_settle_amount_for_roi2_7d', 'stat_cost_for_overall_roi2', 'stat_cost', 'total_cost_per_pay_order_settle_for_overall_roi2_1h',
    'total_cost_per_pay_order_for_roi2',
]);
/** 页面实发的 28 个 Metrics：每列后跟它的基础口径；`stat_cost` 的基础口径是 `stat_cost_for_roi2_primary`（与全域表同）。 */
export const OVERALL_LIVE_PAGE_METRICS = Object.freeze(PAGE_COLUMNS.flatMap((m) => [m, m === 'stat_cost' ? 'stat_cost_for_roi2_primary' : `${m}_primary`]));
/** 为了与全域表同口径输出核心统计而追加的指标（2026-12-15 只读复核：平台对每一个都作答）。 */
export const OVERALL_LIVE_EXTRA_METRICS = Object.freeze([
    'stat_cost_for_roi2', 'total_prepay_and_pay_order_roi2', 'total_prepay_and_pay_order_roi2_primary', 'total_prepay_and_pay_settle_roi2_1h', 'total_prepay_and_pay_settle_roi2_1h_primary',
]);
export const OVERALL_LIVE_METRICS = Object.freeze([...OVERALL_LIVE_PAGE_METRICS, ...OVERALL_LIVE_EXTRA_METRICS]);

/** 乘方特有口径（stats.overallMarketing）：整体与基础两份。 */
export const OVERALL_MARKETING_METRICS = Object.freeze({
    overall: Object.freeze({ roi: 'total_prepay_and_pay_settle_overall_roi2_1h', costYuan: 'stat_cost_for_overall_roi2', settleAmountYuan: 'total_order_settle_amount_for_roi2_1h' }),
    basic: Object.freeze({ roi: 'total_prepay_and_pay_settle_overall_roi2_1h_primary', costYuan: 'stat_cost_for_overall_roi2_primary', settleAmountYuan: 'total_order_settle_amount_for_roi2_1h_primary' }),
});

const timeWindow = (start, end) => ({ StartTime: `${start} 00:00:00`, EndTime: `${end} 23:59:59` });

/** list-required 的请求体：页面原样的键序（见文件头）。 */
export function overallLiveBody({ start, end, page, pageSize }) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw new TypeError('overallLiveBody: page and pageSize are whole numbers of 1 or more');
    return {
        Params: {
            DiscardTotalNum: true, NeedRequestOptional: true, ListAdsModules: [...OVERALL_LIVE_LIST_MODULES], OrderBy: { Field: 'create_time', Type: 2 },
            PageParams: { Page: page, PageSize: pageSize },
            AdFilter: { AdlabScene: ADLAB_SCENE_OVERALL, MarGoal: MAR_GOAL_LIVE, SmartBidType: OVERALL_LIVE_BID, DataTimeRange: timeWindow(start, end), IsOverallRoi: 1 },
            Metrics: [...OVERALL_LIVE_METRICS], SophonxDataSetKey: OVERALL_LIVE_DATASET, Dimensions: ['dynamic_external_action'],
        },
        UseNewChain: true,
    };
}

/** list-summary 的请求体（页面原样键序）。 */
export function overallLiveSummaryBody({ start, end }) {
    const w = timeWindow(start, end);
    return {
        DiscardTotalNum: true, NeedRequestOptional: true, Metrics: [...OVERALL_LIVE_METRICS], SophonxDataSetKey: OVERALL_LIVE_DATASET, Dimensions: ['dynamic_external_action'],
        AdFilter: { AdlabScene: ADLAB_SCENE_OVERALL, MarGoal: MAR_GOAL_LIVE, SmartBidType: OVERALL_LIVE_BID, IsOverallRoi: 1, AdlabMode: 1, StartTime: w.StartTime, EndTime: w.EndTime },
    };
}

/**
 * 一页乘方推直播间应答：没有 pagination.totalNum（总数来自 list-summary），其余按全域推直播间行的契约校验（livePage），再要求每行 adlabScene 1。
 * 空页（总数已读满时）可以缺 adRoomInfoMap / pagination。
 */
export function overallLivePage(json, what, { total, exhausted = false }) {
    const data = objectField(json, 'data', what);
    const leftOut = exhausted && (data.adInfos === undefined || data.adInfos === null);
    const empty = leftOut || (Array.isArray(data.adInfos) && data.adInfos.length === 0);
    // 空页可以缺 adRoomInfoMap；有行时缺它仍按 livePage 的契约报 SCHEMA_MISMATCH
    const shaped = {
        ...json,
        data: {
            ...data,
            adInfos: leftOut ? [] : data.adInfos,
            adRoomInfoMap: empty ? (data.adRoomInfoMap ?? {}) : data.adRoomInfoMap,
            pagination: { ...objectOr(data.pagination), totalNum: total },
        },
    };
    const answer = livePage(shaped, what, { smartBidType: OVERALL_LIVE_BID, totalMayLag: true });
    for (const row of answer.rows) {
        const { adlabScene } = sceneOf(row.ad, { what });
        if (adlabScene !== ADLAB_SCENE_OVERALL) {
            throw mismatch(what, `plan ${row.ad.id} reads adlabScene ${adlabScene === null ? '(none)' : adlabScene}, not ${ADLAB_SCENE_OVERALL}: the request asked for the 乘方推直播间 table and the platform answered a plan of another scene`);
        }
    }
    return answer;
}

const objectOr = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** 表格总数：list-summary 的 data.totalNum（字符串数字）。 */
export async function readOverallLiveTotal(t, site, account, { label, start, end }) {
    const what = `${label} list-summary`;
    const request = buildRequest({ site, path: OVERALL_LIVE_SUMMARY_PATH, method: 'POST', query: accountQuery(account), body: overallLiveSummaryBody({ start, end }) });
    const json = await readJson(t, site, request, { what });
    return totalField(objectField(json, 'data', what), 'totalNum', what);
}

/**
 * 一个乘方推直播间列表（控成本）：先 list-summary 取总数，再逐页 list-required。`project` 把校验过的行（{ ad, room, roomRaw, stats }）投影成输出行。
 * @returns {Promise<{ list: object, notes: object[] }>}
 */
export async function readOverallLiveListing({ t, site, account, label, start, end, paging, project, raw = false }) {
    const notes = [];
    const summaryTotal = await readOverallLiveTotal(t, site, account, { label, start, end });
    let rowsSoFar = 0;
    const list = await readList({
        name: label, listing: label, ...paging, firstPage: 1, confirmEnd: true,
        readPage: async (page, pageSize) => {
            const what = `${label} page ${page}`;
            const request = buildRequest({ site, path: LIST_PATH, method: 'POST', query: accountQuery(account), body: overallLiveBody({ start, end, page, pageSize }) });
            const json = await readJson(t, site, request, { what });
            const answer = overallLivePage(json, what, { total: summaryTotal, exhausted: rowsSoFar >= summaryTotal });
            if (answer.moduleErrors) notes.push({ page, moduleErrors: answer.moduleErrors });
            if (!raw && (json.data.adStatsMap === undefined || json.data.adStatsMap === null) && answer.rows.length > 0) {
                notes.push({ page, statsMissing: 'list-required answered no adStatsMap: every plan of this page has stats null' });
            }
            if (answer.rows.length === 0 && rowsSoFar < summaryTotal) notes.push({ page, summaryDisagrees: `list-summary says ${summaryTotal} plans but the list ran out after ${rowsSoFar}` });
            rowsSoFar += answer.rows.length;
            return { list: answer.rows, total: summaryTotal };
        },
        rowKey: (row) => row.ad.id,
        project,
    });
    return { list, notes };
}
