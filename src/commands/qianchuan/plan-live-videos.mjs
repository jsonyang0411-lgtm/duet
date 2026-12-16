// `qianchuan plan-live-videos`（只读）：列出一条全域推广 · 推直播间计划「素材 → 视频」标签页下的视频素材与「直播间画面」行，
// 给出整体、基础（大计划自己）与调控/追投口径数据，并将视频+画面基础消耗合计与大计划基础消耗核对（QC-16）。
//
// 只读：1 次计划详情 GET（校验为全域推直播间计划并取抖音号 uid 与出价模式 smartBidType）+ 逐页 POST /ad/api/pmc/v1/uni-promotion/material/list-required（视频）
// + 1 次 POST /ad/api/pmc/v1/uni-promotion/material/list-required（直播间画面，DataSetKey: site_promotion_post_data_live）
// + 1 次 POST /ad/api/pmc/v1/uni-promotion/ad/list-required（大计划基础消耗 stat_cost_for_roi2_primary 核对），不修改任何平台状态。
//
// 证据与口径说明：
//   - 证据等级 A（视频：2026-12-02 真实页面抓包 07-add-video-confirm-requests.json，2026-12-03 只读复核；
//     直播间画面：2026-12-08 真实页面抓包 capture-live-room-row.json raw[8]，DataSetKey: "site_promotion_post_data_live"）：
//     POST /ad/api/pmc/v1/uni-promotion/material/list-required?reqFrom=uni-prom-creative-tab-list&aavid&gfversion
//     - 视频行：DataSetKey "site_promotion_post_data_video"（40 项指标、9 项维度、roi2_material_type_v3=["1001"]）。
//     - 直播间画面行：DataSetKey "site_promotion_post_data_live"（42 项指标、5 项维度、roi2_material_type_v3=["4"]、aggregate_aid=[planId]，无 OrderBy）。
//       注意：该数据集 42 项抓包指标中不含整体支付 ROI（仅含整体净成交 ROI `total_prepay_and_pay_settle_roi2_1h`），故画面行 `overall.payRoi` 恒为 null，绝不编造或猜测指标名。
//   - 口径查证结论（按素材维度）：
//     1) 整体口径（视频 `*_for_roi2` / 画面 `*_for_roi2_fork`、`*_exclude_video_for_roi2`、`*_for_roi2_1h`）：包含整体消耗、成交单数、成交额（含券/不含券）、支付 ROI（视频有、画面无）、净成交 ROI、净成交额、净成交单数、成交成本、展示、观看/点击、退款率等。
//     2) 基础口径（大计划自己，不含追投/调控）：两个数据集均仅提供 1 项基础指标——视频 `basic_stat_cost_for_roi2_v2`、画面 `basic_stat_cost_for_roi2_v2_fork`（基础消耗）；
//        **不提供**按素材维度的基础成交单数、基础成交额、基础支付 ROI、基础净成交 ROI。
//        本命令绝不编造、绝不用「整体 − 追投」反推基础成交或 ROI；缺失字段恒为 null，并在结果顶层 `unavailableBasicMetrics` 与 `caliberSummary.basic` 中写明。
//     3) 调控/追投口径（additional_delivery_*_for_roi2_assist）：同一数据集返回 11 项追投/追加投放指标，单独归在 `assist` 字段供对照，不混入 `basic`。
//   - 大计划基础消耗核对（basicCostCheck）：通过 `POST /ad/api/pmc/v1/uni-promotion/ad/list-required`（`site_promotion_list`，按计划 ID 搜索）读取大计划基础消耗 `stat_cost_for_roi2_primary`，与「视频基础消耗合计 + 直播间画面基础消耗」做差额核对。
//   - 单位：SophonX statsData 指标格 { value, valueStr } 的 value 与 valueStr 数值 1:1 对应（金额直接为元，非计划预算的 1/100000 元；百分比直接为百分数；"-" 表示无值，解析为 null 而非 0）。
//   - 非默认筛选枚举值（--status 的 all/deleted/disabled 来自 AdlabMaterialStatus，--video-type 的其余枚举来自 ROI2MaterialVideoType）：证据等级 B（2026-12-02 uni-pmc 前端代码）。
//   - HTTP 形态：未采样（注：ad-detail-plus 在 2026-09-29 采样中对无页面签名请求返回空 200）。

import { DyError, EXIT, usageError } from '../../errors.mjs';
import { reportedTotal } from '../../paging.mjs';
import { LIST_HELP, LIST_OPTIONS, beijingDate, dateOption, listOptions, objectField, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, metricToken, mismatch, qianchuanContext } from './common.mjs';
import { METRIC_NAME, camelCase, planFacts } from './heat-tasks-common.mjs';
import { liveStatsOf } from './live-campaigns.mjs';
import {
    BID_VIEWS as LIVE_BID_VIEWS,
    LIST_PATH as LIVE_PLAN_LIST_PATH,
    LIVE_DATASET_KEY,
    SEARCH_TYPES as LIVE_SEARCH_TYPES,
    STATUS_FILTERS as LIVE_PLAN_STATUS_FILTERS,
    liveBody,
    livePage,
} from './live-common.mjs';
import { ID_HINT } from './plan-common.mjs';
import { MAR_GOAL_LIVE, readPlanState } from './plan-state.mjs';

export const MATERIAL_LIST_PATH = '/ad/api/pmc/v1/uni-promotion/material/list-required';
export const CREATIVE_TAB_REQ_FROM = 'uni-prom-creative-tab-list';
export const DATASET_KEY = 'site_promotion_post_data_video';
export const LIVE_ROOM_DATASET_KEY = 'site_promotion_post_data_live';
export const VIDEO_MATERIAL_MODULE_ID = '7260467027364560954';
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;

/** 页面 2026-12-08 抓包直播间画面（site_promotion_post_data_live）发出的全部 5 个维度（键序与抓包一致）。 */
export const LIVE_ROOM_DIMENSIONS = Object.freeze([
    'anchor_id',
    'roi2_304_cid',
    'roi2_material_anchor_name',
    'roi2_material_anchor_show_id',
    'roi2_material_anchor_icon',
]);

/** 页面 2026-12-02 抓包发出的全部 9 个维度（键序与抓包一致）。 */
export const DEFAULT_DIMENSIONS = Object.freeze([
    'material_id',
    'roi2_material_status',
    'roi2_material_video_type',
    'roi2_material_video_name',
    'roi2_material_video_play_info',
    'material_tag_list',
    'roi2_material_show_status',
    'roi2_material_show_status_reason',
    'roi2_material_upload_time',
]);

/** 素材状态筛选（roi2_material_status）：ok="1" 为 2026-12-02 抓包默认值（A 级），其余来自 AdlabMaterialStatus（B 级）。 */
export const STATUS_FILTERS = Object.freeze({
    ok: Object.freeze({ code: '1', label: '投放中' }),
    all: Object.freeze({ code: '0', label: '全部' }),
    deleted: Object.freeze({ code: '2', label: '已删除' }),
    disabled: Object.freeze({ code: '3', label: '已暂停/不可投' }),
});

/** 视频类型筛选（roi2_material_video_type）：without-aigc="11" 为 2026-12-02 抓包默认值（A 级），其余来自 ROI2MaterialVideoType（B 级）。 */
export const VIDEO_TYPE_FILTERS = Object.freeze({
    'without-aigc': Object.freeze({ code: '11', label: '不含AIGC成片（自选+非自选）' }),
    all: Object.freeze({ code: '1', label: '全部视频' }),
    'self-selected': Object.freeze({ code: '2', label: '自选投放视频' }),
    'not-self-selected': Object.freeze({ code: '3', label: '非自选视频' }),
    'aigc-aggregate': Object.freeze({ code: '4', label: 'AIGC聚合素材' }),
    star: Object.freeze({ code: '5', label: '千川星选素材' }),
    'aigc-selected': Object.freeze({ code: '10', label: 'AIGC自选素材' }),
});

export const ORDER_TYPES = Object.freeze({ desc: 2, asc: 1 });

/**
 * 2026-12-02 页面抓包 `site_promotion_post_data_video` 全部 40 项指标目录（保序）。
 * caliber: 'overall'（整体）| 'basic'（基础，仅 basic_stat_cost_for_roi2_v2 一项）| 'assist'（调控/追投）| 'overall-roi2'（综合营销/乘方口径，全域计划通常返回 "-"）。
 */
const METRIC_DEFS = Object.freeze([
    { name: 'live_show_count_for_roi2_v2', label: '整体展示次数', unit: 'count', caliber: 'overall' },
    { name: 'live_watch_count_for_roi2_v2', label: '整体观看次数', unit: 'count', caliber: 'overall' },
    { name: 'live_cvr_rate_for_roi2_v2', label: '整体看播转化率', unit: 'percent', caliber: 'overall' },
    { name: 'live_convert_rate_for_roi2_v2', label: '整体转化率', unit: 'percent', caliber: 'overall' },
    { name: 'total_pay_order_count_for_roi2', label: '整体成交单数', unit: 'count', caliber: 'overall' },
    { name: 'total_pay_order_gmv_include_coupon_for_roi2', label: '整体成交金额（含券）', unit: 'yuan', caliber: 'overall' },
    { name: 'total_pay_order_gmv_rate_for_roi2', label: '整体成交金额占比', unit: 'percent', caliber: 'overall' },
    { name: 'stat_cost_for_roi2', label: '整体消耗', unit: 'yuan', caliber: 'overall' },
    { name: 'cost_rate_for_roi2', label: '整体消耗占比', unit: 'percent', caliber: 'overall' },
    { name: 'basic_stat_cost_for_roi2_v2', label: '基础消耗', unit: 'yuan', caliber: 'basic' },
    { name: 'total_prepay_and_pay_order_roi2', label: '整体支付ROI', unit: 'roi', caliber: 'overall' },
    { name: 'total_cost_per_pay_order_for_roi2', label: '整体成交订单成本', unit: 'yuan', caliber: 'overall' },
    { name: 'total_pay_order_gmv_for_roi2', label: '整体直接成交金额（不含券）', unit: 'yuan', caliber: 'overall' },
    { name: 'total_ecpm_for_roi2', label: '整体千次展现费用', unit: 'yuan', caliber: 'overall' },
    { name: 'total_cpc_for_roi2', label: '整体点击成本', unit: 'yuan', caliber: 'overall' },
    { name: 'total_pay_order_coupon_amount_for_roi2', label: '整体优惠券金额', unit: 'yuan', caliber: 'overall' },
    { name: 'total_ecom_platform_subsidy_amount_for_roi2', label: '整体平台补贴金额', unit: 'yuan', caliber: 'overall' },
    { name: 'total_prepay_order_count_for_roi2', label: '整体预售订单数', unit: 'count', caliber: 'overall' },
    { name: 'total_prepay_order_gmv_for_roi2', label: '整体预售订单金额', unit: 'yuan', caliber: 'overall' },
    { name: 'total_unfinished_estimate_order_gmv_for_roi2', label: '整体未完结预售预估金额', unit: 'yuan', caliber: 'overall' },
    { name: 'stat_cost_for_overall_roi2', label: '综合成本', unit: 'yuan', caliber: 'overall-roi2' },
    { name: 'total_prepay_and_pay_settle_overall_roi2_1h', label: '综合营销ROI', unit: 'roi', caliber: 'overall-roi2' },
    { name: 'total_cost_per_pay_order_settle_for_overall_roi2_1h', label: '综合净成交成本', unit: 'yuan', caliber: 'overall-roi2' },
    { name: 'total_prepay_and_pay_settle_roi2_1h', label: '整体净成交ROI', unit: 'roi', caliber: 'overall' },
    { name: 'total_order_settle_amount_for_roi2_1h', label: '整体净成交金额', unit: 'yuan', caliber: 'overall' },
    { name: 'total_order_settle_count_for_roi2_1h', label: '整体净成交单数', unit: 'count', caliber: 'overall' },
    { name: 'total_cost_per_pay_order_settle_for_roi2_1h', label: '整体净成交订单成本', unit: 'yuan', caliber: 'overall' },
    { name: 'total_order_settle_amount_rate_for_roi2_1h', label: '整体净成交金额占比', unit: 'percent', caliber: 'overall' },
    { name: 'total_refund_order_gmv_for_roi2_1h_rate', label: '整体退款率', unit: 'percent', caliber: 'overall' },
    { name: 'additional_delivery_stat_cost_for_roi2_assist', label: '调控/追投消耗', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_total_pay_order_count_for_roi2_assist', label: '调控/追投成交单数', unit: 'count', caliber: 'assist' },
    { name: 'additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist', label: '调控/追投成交金额（含券）', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_total_prepay_and_pay_order_roi2_assist', label: '调控/追投支付ROI', unit: 'roi', caliber: 'assist' },
    { name: 'additional_delivery_total_pay_order_gmv_for_roi2_assist', label: '调控/追投直接成交金额（不含券）', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_total_pay_order_coupon_amount_for_roi2_assist', label: '调控/追投优惠券金额', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_pay_convert_cost_for_roi2_assist_v2', label: '调控/追投转化成本', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_pay_convert_cnt_for_roi2_assist_v2', label: '调控/追投转化数', unit: 'count', caliber: 'assist' },
    { name: 'additional_delivery_total_order_settle_amount_for_roi2_1h_assist', label: '调控/追投净成交金额', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_total_prepay_and_pay_settle_roi2_1h_assist', label: '调控/追投净成交ROI', unit: 'roi', caliber: 'assist' },
    { name: 'additional_delivery_total_refund_order_gmv_for_roi2_1h_rate_assist', label: '调控/追投退款率', unit: 'percent', caliber: 'assist' },
]);

/** 乘方视频数据集额外的 4 项指标（用户实际支付净成交金额与 3 项追投综合营销指标）（不在全域 40 项里；只用于乘方计划，不进 CAPTURED_METRICS）。 */
const OVERALL_EXTRA_METRIC_DEFS = Object.freeze([
    { name: 'total_order_real_settle_amount_for_roi2_1h', label: '整体用户实际支付净成交金额', unit: 'yuan', caliber: 'overall' },
    { name: 'additional_delivery_stat_cost_for_overall_roi2_assist', label: '调控/追投综合成本', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_total_prepay_and_pay_settle_overall_roi2_1h_assist', label: '调控/追投综合营销ROI', unit: 'roi', caliber: 'assist' },
    { name: 'additional_delivery_total_cost_per_pay_order_settle_for_overall_roi2_1h_assist', label: '调控/追投综合净成交成本', unit: 'yuan', caliber: 'assist' },
]);

export const METRIC_CATALOG = Object.freeze(
    Object.fromEntries([...METRIC_DEFS, ...OVERALL_EXTRA_METRIC_DEFS].map((m) => [m.name, Object.freeze({ ...m, key: camelCase(m.name) })])),
);

/**
 * 乘方推直播间计划（adlabScene 1）的「素材 → 视频」：2026-12-15 在乘方详情页实抓（证据 ~/.douyin-engineering/evidence-2026-12-15/drv3-mat-video.json，A 级）。
 * 请求体与全域 planLiveVideosBody 逐键同构（同样 7 个过滤条件、分页、排序、9 个维度、reqFrom），只换数据集与指标：DataSetKey overall_roi_promotion_matrial_tab_video_live，
 * Metrics 为下列 14 项（顺序照抓包），页面按 stat_cost_for_overall_roi2 倒序。应答同形（statsData.rows / totals / totalCount）。乘方数据集没有基础口径，basic 各项为 null。
 */
export const OVERALL_DATASET_KEY = 'overall_roi_promotion_matrial_tab_video_live';
export const OVERALL_DEFAULT_METRICS = Object.freeze([
    'stat_cost_for_overall_roi2', 'total_prepay_and_pay_settle_overall_roi2_1h', 'total_cost_per_pay_order_settle_for_overall_roi2_1h', 'total_order_settle_amount_for_roi2_1h',
    'stat_cost_for_roi2', 'total_order_settle_count_for_roi2_1h', 'total_order_real_settle_amount_for_roi2_1h', 'total_order_settle_amount_rate_for_roi2_1h',
    'total_refund_order_gmv_for_roi2_1h_rate', 'total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_for_roi2', 'additional_delivery_stat_cost_for_overall_roi2_assist',
    'additional_delivery_total_prepay_and_pay_settle_overall_roi2_1h_assist', 'additional_delivery_total_cost_per_pay_order_settle_for_overall_roi2_1h_assist',
]);
export const OVERALL_DEFAULT_SORT_METRIC = 'stat_cost_for_overall_roi2';

export const CAPTURED_METRICS = Object.freeze(METRIC_DEFS.map((m) => m.name));

/**
 * 2026-12-08 页面抓包 `site_promotion_post_data_live`（直播间画面）全部 42 项指标目录（严格按抓包保序）。
 * 注意：该数据集 42 项抓包指标不含整体支付 ROI，且基础口径同样仅提供基础消耗 `basic_stat_cost_for_roi2_v2_fork`。
 */
const LIVE_ROOM_METRIC_DEFS = Object.freeze([
    { name: 'live_show_count_exclude_video_for_roi2', label: '整体展示次数', unit: 'count', caliber: 'overall' },
    { name: 'live_watch_count_exclude_video_for_roi2', label: '整体观看/点击次数', unit: 'count', caliber: 'overall' },
    { name: 'live_cvr_rate_exclude_video_for_roi2', label: '整体点击率', unit: 'percent', caliber: 'overall' },
    { name: 'total_prepay_and_pay_settle_roi2_1h', label: '整体净成交ROI', unit: 'roi', caliber: 'overall' },
    { name: 'live_convert_rate_exclude_video_for_roi2', label: '整体转化率', unit: 'percent', caliber: 'overall' },
    { name: 'total_pay_order_count_for_roi2_fork', label: '整体成交单数', unit: 'count', caliber: 'overall' },
    { name: 'total_pay_order_gmv_include_coupon_for_roi2_fork', label: '整体成交金额（含券）', unit: 'yuan', caliber: 'overall' },
    { name: 'total_pay_order_gmv_rate_for_roi2_fork', label: '整体成交金额占比', unit: 'percent', caliber: 'overall' },
    { name: 'stat_cost_for_roi2_fork', label: '整体消耗', unit: 'yuan', caliber: 'overall' },
    { name: 'cost_rate_for_roi2_fork', label: '整体消耗占比', unit: 'percent', caliber: 'overall' },
    { name: 'basic_stat_cost_for_roi2_v2_fork', label: '基础消耗', unit: 'yuan', caliber: 'basic' },
    { name: 'total_cost_per_pay_order_for_roi2_fork', label: '整体成交订单成本', unit: 'yuan', caliber: 'overall' },
    { name: 'total_pay_order_gmv_for_roi2_fork', label: '整体直接成交金额（不含券）', unit: 'yuan', caliber: 'overall' },
    { name: 'live_exclude_video_ecpm_for_roi2', label: '整体千次展现费用', unit: 'yuan', caliber: 'overall' },
    { name: 'live_exclude_video_cpc_for_roi2', label: '整体点击成本', unit: 'yuan', caliber: 'overall' },
    { name: 'total_pay_order_coupon_amount_for_roi2_fork', label: '整体优惠券金额', unit: 'yuan', caliber: 'overall' },
    { name: 'total_ecom_platform_subsidy_amount_for_roi2_fork', label: '整体平台补贴金额', unit: 'yuan', caliber: 'overall' },
    { name: 'total_prepay_order_count_for_roi2_fork', label: '整体预售订单数', unit: 'count', caliber: 'overall' },
    { name: 'total_prepay_order_gmv_for_roi2_fork', label: '整体预售订单金额', unit: 'yuan', caliber: 'overall' },
    { name: 'total_unfinished_estimate_order_gmv_for_roi2_fork', label: '整体未完结预售预估金额', unit: 'yuan', caliber: 'overall' },
    { name: 'stat_cost_for_overall_roi2', label: '综合成本', unit: 'yuan', caliber: 'overall-roi2' },
    { name: 'total_prepay_and_pay_settle_overall_roi2_1h', label: '综合营销ROI', unit: 'roi', caliber: 'overall-roi2' },
    { name: 'total_cost_per_pay_order_settle_for_overall_roi2_1h', label: '综合净成交成本', unit: 'yuan', caliber: 'overall-roi2' },
    { name: 'total_order_settle_amount_for_roi2_1h', label: '整体净成交金额', unit: 'yuan', caliber: 'overall' },
    { name: 'total_order_settle_count_for_roi2_1h', label: '整体净成交单数', unit: 'count', caliber: 'overall' },
    { name: 'total_cost_per_pay_order_settle_for_roi2_1h', label: '整体净成交订单成本', unit: 'yuan', caliber: 'overall' },
    { name: 'total_order_settle_amount_rate_for_roi2_1h', label: '整体净成交金额占比', unit: 'percent', caliber: 'overall' },
    { name: 'total_refund_order_gmv_for_roi2_1h_rate', label: '整体退款率', unit: 'percent', caliber: 'overall' },
    { name: 'live_follow_count_for_roi2', label: '新增粉丝数', unit: 'count', caliber: 'overall' },
    { name: 'live_comment_count_for_roi2', label: '评论次数', unit: 'count', caliber: 'overall' },
    { name: 'live_like_count_for_roi2', label: '点赞次数', unit: 'count', caliber: 'overall' },
    { name: 'additional_delivery_stat_cost_for_roi2_assist', label: '调控/追投消耗', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_total_pay_order_count_for_roi2_assist', label: '调控/追投成交单数', unit: 'count', caliber: 'assist' },
    { name: 'additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist', label: '调控/追投成交金额（含券）', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_total_prepay_and_pay_order_roi2_assist', label: '调控/追投支付ROI', unit: 'roi', caliber: 'assist' },
    { name: 'additional_delivery_total_pay_order_gmv_for_roi2_assist', label: '调控/追投直接成交金额（不含券）', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_total_pay_order_coupon_amount_for_roi2_assist', label: '调控/追投优惠券金额', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_pay_convert_cost_for_roi2_assist_v2', label: '调控/追投转化成本', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_pay_convert_cnt_for_roi2_assist_v2', label: '调控/追投转化数', unit: 'count', caliber: 'assist' },
    { name: 'additional_delivery_total_order_settle_amount_for_roi2_1h_assist', label: '调控/追投净成交金额', unit: 'yuan', caliber: 'assist' },
    { name: 'additional_delivery_total_prepay_and_pay_settle_roi2_1h_assist', label: '调控/追投净成交ROI', unit: 'roi', caliber: 'assist' },
    { name: 'additional_delivery_total_refund_order_gmv_for_roi2_1h_rate_assist', label: '调控/追投退款率', unit: 'percent', caliber: 'assist' },
]);

export const LIVE_ROOM_METRIC_CATALOG = Object.freeze(
    Object.fromEntries(LIVE_ROOM_METRIC_DEFS.map((m) => [m.name, Object.freeze({ ...m, key: camelCase(m.name) })])),
);

export const LIVE_ROOM_CAPTURED_METRICS = Object.freeze(LIVE_ROOM_METRIC_DEFS.map((m) => m.name));

/**
 * 乘方推直播间「素材 → 直播间画面」（2026-12-15 乘方详情页实抓，A 级）：同一接口与过滤/维度，只换数据集与 14 项指标（顺序照抓包）。
 * 指标名都在全域画面 42 项或乘方视频额外 4 项里；没有基础口径（basic 各项为 null），也没有整体支付 ROI。
 */
export const OVERALL_LIVE_ROOM_DATASET_KEY = 'overall_roi_promotion_matrial_tab_live';
export const OVERALL_LIVE_ROOM_METRICS = Object.freeze([
    'stat_cost_for_overall_roi2', 'total_prepay_and_pay_settle_overall_roi2_1h', 'total_cost_per_pay_order_settle_for_overall_roi2_1h', 'total_order_settle_amount_for_roi2_1h',
    'stat_cost_for_roi2_fork', 'total_order_settle_count_for_roi2_1h', 'total_order_real_settle_amount_for_roi2_1h', 'total_order_settle_amount_rate_for_roi2_1h',
    'total_refund_order_gmv_for_roi2_1h_rate', 'total_pay_order_gmv_include_coupon_for_roi2_fork', 'total_pay_order_gmv_for_roi2_fork', 'additional_delivery_stat_cost_for_overall_roi2_assist',
    'additional_delivery_total_prepay_and_pay_settle_overall_roi2_1h_assist', 'additional_delivery_total_cost_per_pay_order_settle_for_overall_roi2_1h_assist',
]);
const OVERALL_LIVE_ROOM_METRIC_CATALOG = Object.freeze(
    Object.fromEntries([...LIVE_ROOM_METRIC_DEFS, ...OVERALL_EXTRA_METRIC_DEFS]
        .filter((m) => OVERALL_LIVE_ROOM_METRICS.includes(m.name))
        .map((m) => [m.name, Object.freeze({ ...m, key: camelCase(m.name) })])),
);

/** 默认请求的核心指标（19 项：整体核心 12 项 + 唯一基础指标 1 项 + 调控/追投核心 6 项，全部在 2026-12-02 抓包 40 项内）。 */
export const DEFAULT_METRICS = Object.freeze([
    'stat_cost_for_roi2',
    'total_pay_order_count_for_roi2',
    'total_pay_order_gmv_include_coupon_for_roi2',
    'total_pay_order_gmv_for_roi2',
    'total_prepay_and_pay_order_roi2',
    'total_prepay_and_pay_settle_roi2_1h',
    'total_order_settle_amount_for_roi2_1h',
    'total_order_settle_count_for_roi2_1h',
    'total_cost_per_pay_order_for_roi2',
    'live_show_count_for_roi2_v2',
    'live_watch_count_for_roi2_v2',
    'total_refund_order_gmv_for_roi2_1h_rate',
    'basic_stat_cost_for_roi2_v2',
    'additional_delivery_stat_cost_for_roi2_assist',
    'additional_delivery_total_pay_order_count_for_roi2_assist',
    'additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist',
    'additional_delivery_total_prepay_and_pay_order_roi2_assist',
    'additional_delivery_total_prepay_and_pay_settle_roi2_1h_assist',
    'additional_delivery_total_order_settle_amount_for_roi2_1h_assist',
]);

export const DEFAULT_SORT_METRIC = 'stat_cost_for_roi2';

/** 接口 `site_promotion_post_data_video` 不提供的基础（大计划自己）口径指标清单（固定随结果输出，不编造、不反推）。 */
export const UNAVAILABLE_BASIC_METRICS = Object.freeze([
    Object.freeze({
        field: 'basic.payOrderCount',
        label: '基础成交单数',
        reason: `POST ${MATERIAL_LIST_PATH} (DataSetKey: ${DATASET_KEY}) only exposes basic_stat_cost_for_roi2_v2 (基础消耗) for the basic (大计划自己) caliber; no per-material basic order count metric exists on this dataset. Kept null, never fabricated or derived from overall minus assist.`,
    }),
    Object.freeze({
        field: 'basic.payOrderGmvYuan',
        label: '基础成交额',
        reason: `POST ${MATERIAL_LIST_PATH} (DataSetKey: ${DATASET_KEY}) provides no per-material basic GMV metric (only basic_stat_cost_for_roi2_v2). Kept null, never fabricated or derived from overall minus assist.`,
    }),
    Object.freeze({
        field: 'basic.payRoi',
        label: '基础支付ROI',
        reason: `POST ${MATERIAL_LIST_PATH} (DataSetKey: ${DATASET_KEY}) provides no per-material basic pay ROI metric (only basic_stat_cost_for_roi2_v2). Kept null, never fabricated.`,
    }),
    Object.freeze({
        field: 'basic.netRoi',
        label: '基础净成交ROI',
        reason: `POST ${MATERIAL_LIST_PATH} (DataSetKey: ${DATASET_KEY}) provides no per-material basic net ROI metric (only basic_stat_cost_for_roi2_v2). Kept null, never fabricated.`,
    }),
]);

export const options = {
    id: { type: 'string' },
    date: { type: 'string' },
    start: { type: 'string' },
    end: { type: 'string' },
    status: { type: 'string' },
    'video-type': { type: 'string' },
    sort: { type: 'string' },
    order: { type: 'string' },
    metrics: { type: 'string' },
    ...LIST_OPTIONS,
    ...ACCOUNT_OPTIONS,
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

const statusHelp = Object.entries(STATUS_FILTERS).map(([k, v]) => `${k} (${v.label}, ${v.code})`).join(', ');
const videoTypeHelp = Object.entries(VIDEO_TYPE_FILTERS).map(([k, v]) => `${k} (${v.label}, ${v.code})`).join(', ');

export const help = `dy qianchuan plan-live-videos — list the videos and live-room feed row of one 推直播间 plan (素材 → 视频 + 直播间画面) with overall, basic and assist metrics (read only)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 in its overall scene: datasets ${OVERALL_DATASET_KEY} / ${OVERALL_LIVE_ROOM_DATASET_KEY}, no basic-cost check)
  --date <date>        single data day, YYYY-MM-DD (default: today, Beijing time; cannot combine with --start / --end)
  --start <date>       data window start, YYYY-MM-DD (default: --end, or today Beijing time)
  --end <date>         data window end, YYYY-MM-DD (default: today, Beijing time; not after today)
  --status <s>         roi2_material_status filter: ${statusHelp} (default: ok)
  --video-type <t>     roi2_material_video_type filter: ${videoTypeHelp} (default: without-aigc)
  --sort <metric>      metric name to sort by (default: ${DEFAULT_SORT_METRIC} when asked, else the first asked metric)
  --order <dir>        desc (default, Type 2) | asc (Type 1)
  --metrics <m,m|all>  metrics to ask from the ${CAPTURED_METRICS.length} captured metrics of ${DATASET_KEY}, or "all" (default: ${DEFAULT_METRICS.length} core overall / basic / assist metrics)
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the plan detail (GET /ad/api/creation/v1/ad/ad-detail-plus; 全域 推直播间 only, extracting the plan's 抖音号 anchor_id and smartBidType), pages video materials
(POST ${MATERIAL_LIST_PATH}?reqFrom=${CREATIVE_TAB_REQ_FROM}, DataSetKey "${DATASET_KEY}", Limit <= ${MAX_PAGE_SIZE}, default ${DEFAULT_PAGE_SIZE}), reads the plan's
直播间画面 row (same endpoint, DataSetKey "${LIVE_ROOM_DATASET_KEY}", roi2_material_type_v3 ["4"], ${LIVE_ROOM_CAPTURED_METRICS.length} metrics, ${LIVE_ROOM_DIMENSIONS.length} dimensions),
and reads the plan's basic cost (POST ${LIVE_PLAN_LIST_PATH}, DataSetKey "${LIVE_DATASET_KEY}", stat_cost_for_roi2_primary) to reconcile videos + 直播间画面 basic cost.

Each projected video row (rows[]) carries:
  - video identity & metadata: materialId / legoMid, itemId (19-digit AwemeItemId extracted from raw JSON without rounding), videoId, title, durationSeconds, width, height,
    status, videoType, showStatus, showStatusReason, uploadTime, createTime, tags (cover/video signed URLs are omitted).
  - overall: 整体口径 — costYuan (stat_cost_for_roi2), payOrderCount, payOrderGmvYuan (include coupon), payOrderGmvDirectYuan, payRoi, netRoi, netOrderAmountYuan,
    netOrderCount, costPerPayOrderYuan, liveShowCount, liveWatchCount, refundRatePercent.
  - basic: 基础（大计划自己）口径 — ONLY costYuan (basic_stat_cost_for_roi2_v2) is provided by ${DATASET_KEY}.
    basic.payOrderCount, basic.payOrderGmvYuan, basic.payRoi and basic.netRoi are NOT provided by this endpoint and ALWAYS stay null (never fabricated or derived by
    subtracting assist from overall); unavailableBasicMetrics and caliberSummary.basic in the result list every missing field and why.
  - assist: 调控/追投口径 — additional_delivery_*_for_roi2_assist metrics from the same dataset, reported separately.
  - metrics: every requested metric keyed by snake_case request name as { value, valueStr, label, unit, caliber, known }.

liveRoom (顶层，直播间画面单行，无数据时为 null；--format ndjson 时位于末尾 _summary；--raw 保留原始行):
  - rowType ("live-room"), anchorId, cid (roi2_304_cid), anchorName, anchorShowId (signed avatar URL in roi2_material_anchor_icon is omitted).
  - overall / basic / assist aligned with video rows using ${LIVE_ROOM_DATASET_KEY} metrics:
    overall.costYuan (stat_cost_for_roi2_fork), basic.costYuan (basic_stat_cost_for_roi2_v2_fork), payOrderCount (total_pay_order_count_for_roi2_fork),
    payOrderGmvYuan (total_pay_order_gmv_include_coupon_for_roi2_fork), payOrderGmvDirectYuan (total_pay_order_gmv_for_roi2_fork),
    netRoi (total_prepay_and_pay_settle_roi2_1h), liveShowCount (live_show_count_exclude_video_for_roi2), liveWatchCount (live_watch_count_exclude_video_for_roi2).
    Note: ${LIVE_ROOM_DATASET_KEY}'s ${LIVE_ROOM_CAPTURED_METRICS.length} captured metrics do NOT include an overall pay ROI metric, so liveRoom.overall.payRoi stays null (never fabricated).

basicCostCheck (顶层，视频 + 直播间画面基础消耗与大计划基础消耗核对):
  - videosBasicCostYuan (from video totals or complete rows sum), liveRoomBasicCostYuan, combinedBasicCostYuan, planBasicCostYuan (stat_cost_for_roi2_primary),
    diffYuan (combinedBasicCostYuan - planBasicCostYuan).

Units & missing cells: SophonX statsData returns value directly in yuan / count / ROI / percent-points (1:1 with valueStr, no 1/100000 factor unlike plan budgets).
An absent cell or valueStr "-" becomes value: null and known: false (never 0); a genuine zero ("0", "0.00", "0.00%") stays 0.
Evidence: grade A for POST ${MATERIAL_LIST_PATH} video dataset (${DATASET_KEY}, 40 metrics, 9 dimensions, captured 2026-12-02) and live-room dataset (${LIVE_ROOM_DATASET_KEY},
42 metrics, 5 dimensions, captured 2026-12-08); grade B for non-default --status / --video-type filter codes (2026-12-02 uni-pmc bundle). HTTP form: not sampled.
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const present = (v) => v !== undefined && v !== null;
const ID = /^[1-9]\d{0,31}$/;
const NUMERIC_TEXT = /^-?\d+(?:\.\d+)?$/;
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : typeof v === 'string' ? 'text' : `a ${typeof v}`);

/**
 * 解析维度 `roi2MaterialVideoPlayInfo.value`：在 JSON.parse 之前先用正则提取 19 位 `AwemeItemId`，
 * 避免超出 Number.MAX_SAFE_INTEGER 被 IEEE-754 舍入；不输出带签名的封面/视频 URL。
 */
export function parseVideoPlayInfo(rawText, what) {
    if (rawText === undefined || rawText === null || (typeof rawText === 'string' && rawText.trim() === '')) {
        return { videoId: null, awemeItemId: null, title: null, durationSeconds: null, width: null, height: null, createTime: null };
    }
    if (typeof rawText !== 'string') throw mismatch(what, `"roi2MaterialVideoPlayInfo.value" is ${kindOf(rawText)}, not text`);
    const idMatch = /"AwemeItemId"\s*:\s*"?([1-9]\d{0,31})"?/.exec(rawText);
    const awemeItemId = idMatch ? idMatch[1] : null;
    let parsed;
    try {
        parsed = JSON.parse(rawText);
    } catch {
        throw mismatch(what, '"roi2MaterialVideoPlayInfo.value" is not valid JSON');
    }
    if (!isObject(parsed)) throw mismatch(what, '"roi2MaterialVideoPlayInfo.value" is not a JSON object');
    const cover = isObject(parsed.CoverImage) ? parsed.CoverImage : null;
    const videoId = typeof parsed.VideoId === 'string' && parsed.VideoId !== '' ? parsed.VideoId : null;
    const title = typeof parsed.Title === 'string' && parsed.Title !== '' ? parsed.Title : null;
    const durationSeconds = typeof parsed.VideoDuration === 'number' && Number.isFinite(parsed.VideoDuration) ? parsed.VideoDuration : null;
    const width = cover && Number.isSafeInteger(cover.Width) && cover.Width > 0 ? cover.Width : null;
    const height = cover && Number.isSafeInteger(cover.Height) && cover.Height > 0 ? cover.Height : null;
    const createTime = typeof parsed.CreateTime === 'string' && parsed.CreateTime !== '' ? parsed.CreateTime : null;
    return { videoId, awemeItemId, title, durationSeconds, width, height, createTime };
}

/** 解析维度 `materialTagList.value`（如 "[]" 或 JSON 字符串数组），缺省返回 null，非 JSON 数组判 SCHEMA_MISMATCH。 */
export function parseTagList(rawText, what) {
    if (rawText === undefined || rawText === null || rawText === '') return null;
    if (typeof rawText !== 'string') throw mismatch(what, `"materialTagList.value" is ${kindOf(rawText)}, not text`);
    const trimmed = rawText.trim();
    if (trimmed === '' || trimmed === 'null') return null;
    let parsed;
    try {
        parsed = JSON.parse(trimmed);
    } catch {
        throw mismatch(what, '"materialTagList.value" is not valid JSON');
    }
    if (!Array.isArray(parsed)) throw mismatch(what, '"materialTagList.value" is not a JSON list');
    return parsed.map((item) => {
        if (typeof item === 'string') return item;
        if (isObject(item)) {
            if (typeof item.name === 'string') return item.name;
            if (typeof item.tagName === 'string') return item.tagName;
        }
        return String(item);
    });
}

/** readPlanBasicCost 可以降级的错误码：平台对这一个读的业务应答。别的错误（墙、登录、断连、超时、代码缺陷）都上抛。 */
const BASIC_COST_SOFT_CODES = new Set(['PLATFORM_ERROR', 'SCHEMA_MISMATCH', 'HTTP_STATUS']);

function dimText(dim, field, at, what) {
    if (!present(dim)) return { value: null, valueStr: null };
    if (!isObject(dim)) throw mismatch(what, `${at}: dimensions.${field} is ${kindOf(dim)}, not an object`);
    if (present(dim.value) && typeof dim.value !== 'string' && typeof dim.value !== 'number') {
        throw mismatch(what, `${at}: dimensions.${field}.value is ${kindOf(dim.value)}, not text or number`);
    }
    if (typeof dim.value === 'number' && Number.isInteger(dim.value) && !Number.isSafeInteger(dim.value)) {
        throw mismatch(what, `${at}: dimensions.${field}.value is a number too large to be read exactly`);
    }
    if (present(dim.valueStr) && typeof dim.valueStr !== 'string') {
        throw mismatch(what, `${at}: dimensions.${field}.valueStr is ${kindOf(dim.valueStr)}, not text`);
    }
    const v = present(dim.value) ? String(dim.value) : null;
    const s = present(dim.valueStr) ? dim.valueStr : null;
    return { value: v === '' ? null : v, valueStr: s === '' ? null : s };
}

/**
 * 解析单个 SophonX 指标格 { value, valueStr, shortValueStr?, shortValueUnit?, controlType? }：
 * - valueStr === "-" 为平台无值标记，恒返回 value: null, known: false（绝不填 0）。
 * - 真实零值（如 value: 0, valueStr: "0.00" / "0" / "0.00%"）保留 value: 0, known: true。
 * - SophonX statsData 的 value 与 valueStr 数值 1:1 对应（直接为元 / 笔 / ROI / 百分数，不做 1/100000 缩放）。
 */
export function parseMetricCell(cell, meta, at, what) {
    if (!isObject(cell)) throw mismatch(what, `${at} is ${kindOf(cell)}, not a metric cell object`);
    if (present(cell.valueStr) && typeof cell.valueStr !== 'string') {
        throw mismatch(what, `${at}.valueStr is ${kindOf(cell.valueStr)}, not text`);
    }
    if (present(cell.controlType) && !Number.isSafeInteger(cell.controlType)) {
        throw mismatch(what, `${at}.controlType is ${kindOf(cell.controlType)}, not an integer`);
    }
    const valueStr = present(cell.valueStr) ? cell.valueStr : null;
    let numeric = null;
    if (present(cell.value)) {
        if (typeof cell.value === 'number') {
            if (!Number.isFinite(cell.value)) throw mismatch(what, `${at}.value is not a finite number`);
            numeric = cell.value;
        } else if (typeof cell.value === 'string') {
            const t = cell.value.trim();
            if (t === '' || t === '-') numeric = null;
            else if (NUMERIC_TEXT.test(t)) numeric = Number(t);
            else throw mismatch(what, `${at}.value is non-numeric text`);
        } else {
            throw mismatch(what, `${at}.value is ${kindOf(cell.value)}, not a number or numeric text`);
        }
    }
    const isDash = valueStr === '-';
    const value = isDash ? null : numeric;
    const known = !isDash && value !== null;
    return { value, valueStr, label: meta.label, unit: meta.unit, caliber: meta.caliber, known };
}

const cellValue = (metrics, name) => (Object.hasOwn(metrics, name) && metrics[name].known ? metrics[name].value : null);

const round2 = (n) => Math.round(n * 100) / 100;

/** 通用 SophonX metrics 字典解析核心：按 camelCase / 无下划线小写提取请求指标格，并检测平台指标键改名。 */
function parseMetricsDictionary(bag, askedMetrics, at, what, { strict = true } = {}) {
    if (present(bag) && !isObject(bag)) throw mismatch(what, `${at}: "metrics" is ${kindOf(bag)}, not an object`);
    const statsMissing = !present(bag);
    const tokenKeys = new Map();
    if (!statsMissing) {
        for (const k of Object.keys(bag)) {
            const tok = metricToken(k);
            tokenKeys.set(tok, [...(tokenKeys.get(tok) ?? []), k]);
        }
    }
    const metrics = {};
    const used = new Set();
    const missing = [];
    const absentKeys = [];
    for (const meta of askedMetrics) {
        let matchedKey = null;
        if (!statsMissing) {
            if (Object.hasOwn(bag, meta.key)) {
                matchedKey = meta.key;
            } else {
                const candidates = tokenKeys.get(metricToken(meta.name)) ?? [];
                if (candidates.length > 1) {
                    throw mismatch(what, `${at}: metric "${meta.name}" is answered under ${candidates.length} keys (${candidates.join(', ')})`);
                }
                if (candidates.length === 1) matchedKey = candidates[0];
            }
        }
        if (matchedKey !== null) {
            used.add(matchedKey);
            if (present(bag[matchedKey])) {
                const parsed = parseMetricCell(bag[matchedKey], meta, `${at}: metrics.${matchedKey}`, what);
                metrics[meta.name] = parsed;
                if (!parsed.known) missing.push(meta.name);
            } else {
                metrics[meta.name] = { value: null, valueStr: null, label: meta.label, unit: meta.unit, caliber: meta.caliber, known: false };
                missing.push(meta.name);
            }
        } else {
            metrics[meta.name] = { value: null, valueStr: null, label: meta.label, unit: meta.unit, caliber: meta.caliber, known: false };
            missing.push(meta.name);
            absentKeys.push(meta.name);
        }
    }
    const unmatchedKeys = statsMissing ? [] : Object.keys(bag).filter((k) => !used.has(k));
    if (strict && !statsMissing && absentKeys.length > 0 && unmatchedKeys.length > 0) {
        throw mismatch(what, `${at}: missing cells for ${absentKeys.slice(0, 3).join(', ')}${absentKeys.length > 3 ? ` and ${absentKeys.length - 3} more` : ''}, `
            + `while metrics carries unexpected keys (${unmatchedKeys.slice(0, 3).join(', ')}${unmatchedKeys.length > 3 ? ' …' : ''}): platform metric key spelling changed`);
    }
    return { metrics, metricsUnknown: missing, statsMissing };
}

/**
 * 解析一行或汇总行的 `metrics` 字典：按请求指标的 camelCase 键（并兼容无下划线小写兜底）提取指标格，
 * 同时投影出 `overall`、`basic`（仅 costYuan 可取自接口，其余 4 项恒为 null）与 `assist`。
 */
export function parseMetricsBag(bag, askedMetrics, at, what, { strict = true } = {}) {
    const { metrics, metricsUnknown, statsMissing } = parseMetricsDictionary(bag, askedMetrics, at, what, { strict });
    const overall = {
        costYuan: cellValue(metrics, 'stat_cost_for_roi2'),
        payOrderCount: cellValue(metrics, 'total_pay_order_count_for_roi2'),
        payOrderGmvYuan: cellValue(metrics, 'total_pay_order_gmv_include_coupon_for_roi2'),
        payOrderGmvDirectYuan: cellValue(metrics, 'total_pay_order_gmv_for_roi2'),
        payRoi: cellValue(metrics, 'total_prepay_and_pay_order_roi2'),
        netRoi: cellValue(metrics, 'total_prepay_and_pay_settle_roi2_1h'),
        netOrderAmountYuan: cellValue(metrics, 'total_order_settle_amount_for_roi2_1h'),
        netOrderCount: cellValue(metrics, 'total_order_settle_count_for_roi2_1h'),
        costPerPayOrderYuan: cellValue(metrics, 'total_cost_per_pay_order_for_roi2'),
        liveShowCount: cellValue(metrics, 'live_show_count_for_roi2_v2'),
        liveWatchCount: cellValue(metrics, 'live_watch_count_for_roi2_v2'),
        refundRatePercent: cellValue(metrics, 'total_refund_order_gmv_for_roi2_1h_rate'),
    };
    // 基础口径仅 basic_stat_cost_for_roi2_v2 存在；基础成交单数、基础成交额、基础支付ROI、基础净成交ROI 接口不返回，恒为 null，绝不编造或用 overall - assist 反推。
    const basic = {
        costYuan: cellValue(metrics, 'basic_stat_cost_for_roi2_v2'),
        payOrderCount: null,
        payOrderGmvYuan: null,
        payRoi: null,
        netRoi: null,
    };
    const assist = {
        costYuan: cellValue(metrics, 'additional_delivery_stat_cost_for_roi2_assist'),
        payOrderCount: cellValue(metrics, 'additional_delivery_total_pay_order_count_for_roi2_assist'),
        payOrderGmvYuan: cellValue(metrics, 'additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist'),
        payRoi: cellValue(metrics, 'additional_delivery_total_prepay_and_pay_order_roi2_assist'),
        netRoi: cellValue(metrics, 'additional_delivery_total_prepay_and_pay_settle_roi2_1h_assist'),
        netOrderAmountYuan: cellValue(metrics, 'additional_delivery_total_order_settle_amount_for_roi2_1h_assist'),
    };
    return { overall, basic, assist, metrics, metricsUnknown, statsMissing };
}

/**
 * 解析直播间画面行（`site_promotion_post_data_live`）的 `metrics` 字典，并与视频行对齐投影 `overall` / `basic` / `assist`。
 * 注意：2026-12-08 抓包 42 项指标不含整体支付 ROI，`overall.payRoi` 恒为 null，绝不编造。
 */
export function parseLiveRoomMetricsBag(bag, at, what, { strict = true, overall: overallScene = false } = {}) {
    const askedMetrics = overallScene
        ? OVERALL_LIVE_ROOM_METRICS.map((name) => OVERALL_LIVE_ROOM_METRIC_CATALOG[name])
        : LIVE_ROOM_CAPTURED_METRICS.map((name) => LIVE_ROOM_METRIC_CATALOG[name]);
    const { metrics, metricsUnknown, statsMissing } = parseMetricsDictionary(bag, askedMetrics, at, what, { strict });
    const overall = {
        costYuan: cellValue(metrics, 'stat_cost_for_roi2_fork'),
        payOrderCount: cellValue(metrics, 'total_pay_order_count_for_roi2_fork'),
        payOrderGmvYuan: cellValue(metrics, 'total_pay_order_gmv_include_coupon_for_roi2_fork'),
        payOrderGmvDirectYuan: cellValue(metrics, 'total_pay_order_gmv_for_roi2_fork'),
        payRoi: null,
        netRoi: cellValue(metrics, 'total_prepay_and_pay_settle_roi2_1h'),
        netOrderAmountYuan: cellValue(metrics, 'total_order_settle_amount_for_roi2_1h'),
        netOrderCount: cellValue(metrics, 'total_order_settle_count_for_roi2_1h'),
        costPerPayOrderYuan: cellValue(metrics, 'total_cost_per_pay_order_for_roi2_fork'),
        liveShowCount: cellValue(metrics, 'live_show_count_exclude_video_for_roi2'),
        liveWatchCount: cellValue(metrics, 'live_watch_count_exclude_video_for_roi2'),
        refundRatePercent: cellValue(metrics, 'total_refund_order_gmv_for_roi2_1h_rate'),
    };
    const basic = {
        costYuan: cellValue(metrics, 'basic_stat_cost_for_roi2_v2_fork'),
        payOrderCount: null,
        payOrderGmvYuan: null,
        payRoi: null,
        netRoi: null,
    };
    const assist = {
        costYuan: cellValue(metrics, 'additional_delivery_stat_cost_for_roi2_assist'),
        payOrderCount: cellValue(metrics, 'additional_delivery_total_pay_order_count_for_roi2_assist'),
        payOrderGmvYuan: cellValue(metrics, 'additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist'),
        payRoi: cellValue(metrics, 'additional_delivery_total_prepay_and_pay_order_roi2_assist'),
        netRoi: cellValue(metrics, 'additional_delivery_total_prepay_and_pay_settle_roi2_1h_assist'),
        netOrderAmountYuan: cellValue(metrics, 'additional_delivery_total_order_settle_amount_for_roi2_1h_assist'),
    };
    return { overall, basic, assist, metrics, metricsUnknown, statsMissing };
}

/** 构造直播间画面 `POST /ad/api/pmc/v1/uni-promotion/material/list-required` 请求体（键名与键序严格对齐 2026-12-08 抓包 raw[8]；overall 时为 2026-12-15 乘方抓包）。 */
export function planLiveRoomBody({
    overall = false,
    planId,
    awemeId,
    smartBidType,
    start,
    end,
    limit = 10,
    offset = 0,
}) {
    if (typeof planId !== 'string' || !ID.test(planId)) throw new TypeError('planLiveRoomBody: planId must be a digit id');
    if (typeof awemeId !== 'string' || !ID.test(awemeId)) throw new TypeError('planLiveRoomBody: awemeId must be a digit id');
    if (!Number.isSafeInteger(smartBidType)) throw new TypeError('planLiveRoomBody: smartBidType must be an integer');
    if (typeof start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new TypeError('planLiveRoomBody: start must be YYYY-MM-DD');
    if (typeof end !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(end)) throw new TypeError('planLiveRoomBody: end must be YYYY-MM-DD');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) throw new TypeError(`planLiveRoomBody: limit must be 1..${MAX_PAGE_SIZE}`);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new TypeError('planLiveRoomBody: offset must be a non-negative integer');
    return {
        DataSetKey: overall ? OVERALL_LIVE_ROOM_DATASET_KEY : LIVE_ROOM_DATASET_KEY,
        Metrics: overall ? [...OVERALL_LIVE_ROOM_METRICS] : [...LIVE_ROOM_CAPTURED_METRICS],
        Filters: {
            ConditionRelationshipType: 1,
            Conditions: [
                { Field: 'query_type', Operator: 7, Values: ['all'] },
                { Field: 'roi2_material_type_v3', Operator: 7, Values: ['4'] },
                { Field: 'marketing_goal', Operator: 7, Values: ['2'] },
                { Field: 'aggregate_smart_bid_type', Operator: 7, Values: [String(smartBidType)] },
                { Field: 'anchor_id', Operator: 7, Values: [awemeId] },
                { Field: 'aggregate_aid', Operator: 7, Values: [planId] },
            ],
        },
        StartTime: `${start} 00:00:00`,
        EndTime: `${end} 23:59:59`,
        PageParams: { Limit: limit, Offset: offset },
        Dimensions: [...LIVE_ROOM_DIMENSIONS],
        reqFrom: CREATIVE_TAB_REQ_FROM,
    };
}

/** 投影单行直播间画面数据（dimensions + metrics；忽略签名头像 URL `roi2MaterialAnchorIcon`）。 */
export function planLiveRoomRow(entry, index, what, { strictNumbers = true, overall = false } = {}) {
    const at = `liveRoom row ${index}`;
    if (!isObject(entry)) throw mismatch(what, `${at} is ${kindOf(entry)}, not an object`);
    if (!isObject(entry.dimensions)) throw mismatch(what, `${at}: "dimensions" is ${kindOf(entry.dimensions)}, not an object`);
    const d = entry.dimensions;
    const anchorIdDim = dimText(d.anchorId, 'anchorId', at, what);
    const cidDim = dimText(d.roi2304Cid, 'roi2304Cid', at, what);
    const anchorNameDim = dimText(d.roi2MaterialAnchorName, 'roi2MaterialAnchorName', at, what);
    const anchorShowIdDim = dimText(d.roi2MaterialAnchorShowId, 'roi2MaterialAnchorShowId', at, what);
    const parsedMetrics = parseLiveRoomMetricsBag(entry.metrics, at, what, { strict: strictNumbers, overall });
    const projected = {
        rowType: 'live-room',
        anchorId: anchorIdDim.value,
        cid: cidDim.value,
        anchorName: anchorNameDim.value,
        anchorShowId: anchorShowIdDim.value,
        overall: parsedMetrics.overall,
        basic: parsedMetrics.basic,
        assist: parsedMetrics.assist,
        metrics: parsedMetrics.metrics,
        ...(parsedMetrics.metricsUnknown.length ? { metricsUnknown: parsedMetrics.metricsUnknown } : {}),
    };
    return {
        projected,
        raw: entry,
        hasUnknownMetrics: parsedMetrics.metricsUnknown.length > 0,
        statsMissing: parsedMetrics.statsMissing,
    };
}

/** 解析直播间画面 `material/list-required` 响应。 */
export function planLiveRoomPage(json, what, { strictNumbers = true, overall = false } = {}) {
    const data = objectField(json, 'data', what);
    const statsData = objectField(data, 'statsData', what);
    let total = null;
    if (present(statsData.totalCount)) {
        total = reportedTotal(statsData.totalCount);
        if (total === null) throw mismatch(what, `"data.statsData.totalCount" is ${kindOf(statsData.totalCount)}, not a row count`);
    }
    const rawRows = statsData.rows;
    let rows;
    if (Array.isArray(rawRows)) {
        rows = rawRows;
    } else if (!present(rawRows) && total === 0) {
        rows = [];
    } else {
        throw mismatch(what, `"data.statsData.rows" is ${kindOf(rawRows)}, not a list`);
    }
    if (rows.length === 0 && total !== null && total > 0) {
        throw mismatch(what, `"data.statsData.rows" is empty although total is ${total}`);
    }
    const entries = rows.map((row, i) => planLiveRoomRow(row, i, what, { strictNumbers, overall }));
    return { entries, total };
}

/** 核对「视频基础消耗合计 + 直播间画面基础消耗」与大计划基础消耗（stat_cost_for_roi2_primary）的差额。 */
export function reconcileBasicCost({
    videosTotals,
    videoBasicCosts,
    listComplete,
    liveRoom,
    liveRoomRowCount,
    planBasicCostYuan,
    planBasicCostError = null,
    planBasicCostNote = null,
    statusKey = 'ok',
    videoTypeKey = 'without-aigc',
}) {
    const checkNotes = [];
    let videosBasicCostYuan = null;
    let videosBasicCostSource = null;
    if (typeof videosTotals?.basic?.costYuan === 'number' && Number.isFinite(videosTotals.basic.costYuan)) {
        videosBasicCostYuan = round2(videosTotals.basic.costYuan);
        videosBasicCostSource = 'totals';
    } else if (listComplete && Array.isArray(videoBasicCosts)) {
        if (videoBasicCosts.length === 0) {
            videosBasicCostYuan = 0;
            videosBasicCostSource = 'rows-sum';
        } else if (videoBasicCosts.every((v) => typeof v === 'number' && Number.isFinite(v))) {
            videosBasicCostYuan = round2(videoBasicCosts.reduce((acc, v) => acc + v, 0));
            videosBasicCostSource = 'rows-sum';
        } else {
            checkNotes.push('some video rows lack basic_stat_cost_for_roi2_v2 and totals carried no basic cost, so videosBasicCostYuan stays null');
        }
    } else {
        checkNotes.push('video list is incomplete and carried no totals.basic.costYuan, so videosBasicCostYuan stays null');
    }

    const liveRoomBasicCostYuan = liveRoomRowCount === 0
        ? 0
        : (typeof liveRoom?.basic?.costYuan === 'number' && Number.isFinite(liveRoom.basic.costYuan)
            ? round2(liveRoom.basic.costYuan)
            : null);
    if (liveRoomRowCount > 0 && liveRoomBasicCostYuan === null) {
        checkNotes.push('liveRoom row carried no basic_stat_cost_for_roi2_v2_fork, so liveRoomBasicCostYuan stays null');
    }

    const combinedBasicCostYuan = videosBasicCostYuan !== null && liveRoomBasicCostYuan !== null
        ? round2(videosBasicCostYuan + liveRoomBasicCostYuan)
        : null;
    const planCost = typeof planBasicCostYuan === 'number' && Number.isFinite(planBasicCostYuan)
        ? round2(planBasicCostYuan)
        : null;
    const diffYuan = combinedBasicCostYuan !== null && planCost !== null
        ? round2(combinedBasicCostYuan - planCost)
        : null;

    if (statusKey !== 'ok' || videoTypeKey !== 'without-aigc') {
        checkNotes.push(`non-default video filters (status=${statusKey}, videoType=${videoTypeKey}): videosBasicCostYuan covers only the filtered subset`);
    }
    if (planBasicCostNote) checkNotes.push(planBasicCostNote);

    return {
        videosBasicCostYuan,
        videosBasicCostSource,
        liveRoomBasicCostYuan,
        liveRoomRowCount,
        combinedBasicCostYuan,
        planBasicCostYuan: planCost,
        diffYuan,
        diffFormula: 'combinedBasicCostYuan - planBasicCostYuan',
        source: `POST ${LIVE_PLAN_LIST_PATH} (${LIVE_DATASET_KEY}, stat_cost_for_roi2_primary)`,
        ...(planBasicCostError ? { error: planBasicCostError } : {}),
        ...(checkNotes.length ? { note: checkNotes.join('; ') } : {}),
    };
}

/** 读取计划的「直播间画面」行（POST material/list-required, DataSetKey: site_promotion_post_data_live；乘方计划为 overall_roi_promotion_matrial_tab_live）。 */
export async function readPlanLiveRoom(t, account, state, { start, end, what = `计划 ${state.id} 的直播间画面`, strictNumbers = true }) {
    const site = SITES.qianchuan;
    const overall = state.adlabScene === 1;
    const req = buildRequest({
        site,
        method: 'POST',
        path: MATERIAL_LIST_PATH,
        query: { reqFrom: CREATIVE_TAB_REQ_FROM, ...accountQuery(account) },
        body: planLiveRoomBody({
            overall,
            planId: state.id,
            awemeId: state.awemeId,
            smartBidType: state.smartBidType,
            start,
            end,
        }),
    });
    return planLiveRoomPage(await readJson(t, site, req, { what }), what, { strictNumbers, overall });
}

/** 读取大计划基础消耗（stat_cost_for_roi2_primary，经由 POST ad/list-required 按计划 ID 检索）。 */
export async function readPlanBasicCost(t, account, state, { start, end }) {
    const validSmartBid = Object.values(LIVE_BID_VIEWS).some((v) => v.smartBidType === state.smartBidType);
    if (!validSmartBid) {
        return {
            planBasicCostYuan: null,
            error: null,
            note: `plan smartBidType ${state.smartBidType} is outside live plan list views (0/7): skipped ad/list-required lookup`,
        };
    }
    const site = SITES.qianchuan;
    const what = `计划 ${state.id} 的大计划基础消耗`;
    const req = buildRequest({
        site,
        method: 'POST',
        path: LIVE_PLAN_LIST_PATH,
        query: accountQuery(account),
        body: liveBody({
            aavid: account.aavid,
            smartBidType: state.smartBidType,
            start,
            end,
            page: 1,
            pageSize: 10,
            search: state.id,
            searchType: LIVE_SEARCH_TYPES.ad,
            statusFilter: state.deleted ? LIVE_PLAN_STATUS_FILTERS['all-including-deleted'] : 0,
        }),
    });
    try {
        const page = livePage(await readJson(t, site, req, { what }), what, { smartBidType: state.smartBidType });
        const matched = page.rows.find((row) => String(row.ad.id) === state.id);
        if (!matched) {
            return {
                planBasicCostYuan: null,
                error: null,
                note: `plan ${state.id} was not returned by POST ${LIVE_PLAN_LIST_PATH} search`,
            };
        }
        const stats = liveStatsOf(matched.stats, what, state.id);
        if (stats === null || stats.basic.costYuan === null) {
            return {
                planBasicCostYuan: null,
                error: null,
                note: `adStatsMap[${state.id}] carried no stat_cost_for_roi2_primary`,
            };
        }
        return { planBasicCostYuan: stats.basic.costYuan, error: null, note: null };
    } catch (err) {
        // 只有平台对这一个读的业务应答（业务拒绝、应答变形、HTTP 状态；退出码 1）才降级成 basicCostCheck.error；
        // 墙（76）、登出（77）、身份不符（79）、断连 / 超时 / 没有应答（CDP_CLOSED、CDP_TIMEOUT、NO_ANSWER 等）以及不是 DyError 的错误一律上抛，绝不吞错。
        if (!(err instanceof DyError) || err.exitCode !== EXIT.FAILURE || !BASIC_COST_SOFT_CODES.has(err.code)) throw err;
        return {
            planBasicCostYuan: null,
            error: {
                code: err.code,
                message: err.message,
            },
            note: `failed to read plan basic cost from POST ${LIVE_PLAN_LIST_PATH}`,
        };
    }
}

/** 构造 `POST /ad/api/pmc/v1/uni-promotion/material/list-required` 请求体（键序严格对齐 2026-12-02 抓包）。 */
export function planLiveVideosBody({
    dataSetKey = DATASET_KEY,
    awemeId,
    smartBidType,
    start,
    end,
    metrics = DEFAULT_METRICS,
    statusCode = STATUS_FILTERS.ok.code,
    videoTypeCode = VIDEO_TYPE_FILTERS['without-aigc'].code,
    orderField = DEFAULT_SORT_METRIC,
    orderType = ORDER_TYPES.desc,
    limit = DEFAULT_PAGE_SIZE,
    offset = 0,
}) {
    if (typeof awemeId !== 'string' || !ID.test(awemeId)) throw new TypeError('planLiveVideosBody: awemeId must be a digit id');
    if (!Number.isSafeInteger(smartBidType)) throw new TypeError('planLiveVideosBody: smartBidType must be an integer');
    if (typeof start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new TypeError('planLiveVideosBody: start must be YYYY-MM-DD');
    if (typeof end !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(end)) throw new TypeError('planLiveVideosBody: end must be YYYY-MM-DD');
    if (!Array.isArray(metrics) || metrics.length === 0 || metrics.some((m) => typeof m !== 'string' || !Object.hasOwn(METRIC_CATALOG, m))) {
        throw new TypeError('planLiveVideosBody: metrics must be a non-empty list of known metric names');
    }
    if (typeof statusCode !== 'string' || !/^\d+$/.test(statusCode)) throw new TypeError('planLiveVideosBody: statusCode must be digits');
    if (typeof videoTypeCode !== 'string' || !/^\d+$/.test(videoTypeCode)) throw new TypeError('planLiveVideosBody: videoTypeCode must be digits');
    if (typeof orderField !== 'string' || !metrics.includes(orderField)) throw new TypeError('planLiveVideosBody: orderField must be in metrics');
    if (orderType !== ORDER_TYPES.asc && orderType !== ORDER_TYPES.desc) throw new TypeError('planLiveVideosBody: orderType must be 1 or 2');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) throw new TypeError(`planLiveVideosBody: limit must be 1..${MAX_PAGE_SIZE}`);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new TypeError('planLiveVideosBody: offset must be a non-negative integer');
    if (dataSetKey !== DATASET_KEY && dataSetKey !== OVERALL_DATASET_KEY) throw new TypeError('planLiveVideosBody: dataSetKey is the 全域 or the 乘方 video dataset');
    return {
        DataSetKey: dataSetKey,
        Metrics: [...metrics],
        Filters: {
            ConditionRelationshipType: 1,
            Conditions: [
                { Field: 'query_type', Operator: 7, Values: ['all'] },
                { Field: 'roi2_material_type_v3', Operator: 7, Values: ['1001'] },
                { Field: 'marketing_goal', Operator: 7, Values: ['2'] },
                { Field: 'aggregate_smart_bid_type', Operator: 7, Values: [String(smartBidType)] },
                { Field: 'roi2_material_status', Operator: 7, Values: [statusCode] },
                { Field: 'anchor_id', Operator: 7, Values: [awemeId] },
                { Field: 'roi2_material_video_type', Operator: 7, Values: [videoTypeCode] },
            ],
        },
        StartTime: `${start} 00:00:00`,
        EndTime: `${end} 23:59:59`,
        PageParams: { Limit: limit, Offset: offset },
        OrderBy: [{ Type: orderType, Field: orderField }],
        Dimensions: [...DEFAULT_DIMENSIONS],
        reqFrom: CREATIVE_TAB_REQ_FROM,
    };
}

/** 投影单行视频素材数据（dimensions + metrics）。 */
export function planVideoRow(entry, askedMetrics, index, what, { strictNumbers = true } = {}) {
    const at = `row ${index}`;
    if (!isObject(entry)) throw mismatch(what, `${at} is ${kindOf(entry)}, not an object`);
    if (!isObject(entry.dimensions)) throw mismatch(what, `${at}: "dimensions" is ${kindOf(entry.dimensions)}, not an object`);
    const d = entry.dimensions;
    const idDim = dimText(d.materialId, 'materialId', at, what);
    if (idDim.value === null || !ID.test(idDim.value)) {
        throw mismatch(what, `${at}: "dimensions.materialId.value" is not a digit id`);
    }
    const legoMid = idDim.value;
    const playRaw = d.roi2MaterialVideoPlayInfo;
    if (present(playRaw) && !isObject(playRaw)) throw mismatch(what, `${at}: "dimensions.roi2MaterialVideoPlayInfo" is ${kindOf(playRaw)}, not an object`);
    const play = parseVideoPlayInfo(playRaw?.value, `${what} ${at}`);

    const nameDim = dimText(d.roi2MaterialVideoName, 'roi2MaterialVideoName', at, what);
    const statusDim = dimText(d.roi2MaterialStatus, 'roi2MaterialStatus', at, what);
    const typeDim = dimText(d.roi2MaterialVideoType, 'roi2MaterialVideoType', at, what);
    const showStatusDim = dimText(d.roi2MaterialShowStatus, 'roi2MaterialShowStatus', at, what);
    const showReasonDim = dimText(d.roi2MaterialShowStatusReason, 'roi2MaterialShowStatusReason', at, what);
    const uploadTimeDim = dimText(d.roi2MaterialUploadTime, 'roi2MaterialUploadTime', at, what);
    const tagDim = dimText(d.materialTagList, 'materialTagList', at, what);

    const videoTypeCode = typeDim.value !== null && /^\d+$/.test(typeDim.value) ? Number(typeDim.value) : null;
    const showStatusReason = showReasonDim.value === null || showReasonDim.value === 'null' ? null : showReasonDim.value;
    const tags = parseTagList(tagDim.value, `${what} ${at}`);
    const title = nameDim.value ?? play.title ?? null;

    const parsedMetrics = parseMetricsBag(entry.metrics, askedMetrics, `${at} (material ${legoMid})`, what, { strict: strictNumbers });

    const projected = {
        materialId: legoMid,
        legoMid,
        itemId: play.awemeItemId,
        videoId: play.videoId,
        title,
        durationSeconds: play.durationSeconds,
        width: play.width,
        height: play.height,
        status: { code: statusDim.value, text: statusDim.valueStr },
        videoType: { code: videoTypeCode, text: typeDim.valueStr },
        showStatus: showStatusDim.value,
        showStatusReason,
        uploadTime: uploadTimeDim.value,
        createTime: play.createTime,
        tags,
        overall: parsedMetrics.overall,
        basic: parsedMetrics.basic,
        assist: parsedMetrics.assist,
        metrics: parsedMetrics.metrics,
        ...(parsedMetrics.metricsUnknown.length ? { metricsUnknown: parsedMetrics.metricsUnknown } : {}),
    };
    return {
        legoMid,
        projected,
        raw: entry,
        hasUnknownMetrics: parsedMetrics.metricsUnknown.length > 0,
        statsMissing: parsedMetrics.statsMissing,
    };
}

/** 解析单页 `material/list-required` 响应。 */
export function planLiveVideosPage(json, askedMetrics, what, { offset = 0, strictNumbers = true } = {}) {
    const data = objectField(json, 'data', what);
    const statsData = objectField(data, 'statsData', what);

    // total 可能位于 statsData.totalCount、data.pagination.totalNum 或 data.totalNum（2026-12-02 抓包因 20,000 字节截断未见尾部）
    let total = null;
    let totalSource = null;
    if (present(statsData.totalCount)) {
        total = reportedTotal(statsData.totalCount);
        if (total === null) throw mismatch(what, `"data.statsData.totalCount" is ${kindOf(statsData.totalCount)}, not a row count`);
        totalSource = 'statsData.totalCount';
    }
    if (present(data.pagination)) {
        if (!isObject(data.pagination)) throw mismatch(what, `"data.pagination" is ${kindOf(data.pagination)}, not an object`);
        if (present(data.pagination.totalNum)) {
            const pTotal = reportedTotal(data.pagination.totalNum);
            if (pTotal === null) throw mismatch(what, `"data.pagination.totalNum" is ${kindOf(data.pagination.totalNum)}, not a row count`);
            if (total === null) {
                total = pTotal;
                totalSource = 'pagination.totalNum';
            }
        }
    }
    if (present(data.totalNum)) {
        const dTotal = reportedTotal(data.totalNum);
        if (dTotal === null) throw mismatch(what, `"data.totalNum" is ${kindOf(data.totalNum)}, not a row count`);
        if (total === null) {
            total = dTotal;
            totalSource = 'data.totalNum';
        }
    }

    const rawRows = statsData.rows;
    let rows;
    if (Array.isArray(rawRows)) {
        rows = rawRows;
    } else if (!present(rawRows) && total === 0) {
        rows = [];
    } else {
        throw mismatch(what, `"data.statsData.rows" is ${kindOf(rawRows)}, not a list`);
    }
    if (rows.length === 0 && total !== null && total > offset) {
        throw mismatch(what, `"data.statsData.rows" is empty although total is ${total}${offset ? ` (offset ${offset})` : ''}`);
    }

    let totals = null;
    let totalsRaw = null;
    if (present(statsData.totals)) {
        if (!isObject(statsData.totals)) throw mismatch(what, `"data.statsData.totals" is ${kindOf(statsData.totals)}, not an object`);
        totalsRaw = statsData.totals;
        const parsedTotals = parseMetricsBag(statsData.totals, askedMetrics, 'totals', what, { strict: strictNumbers });
        totals = {
            overall: parsedTotals.overall,
            basic: parsedTotals.basic,
            assist: parsedTotals.assist,
            metrics: parsedTotals.metrics,
            ...(parsedTotals.metricsUnknown.length ? { metricsUnknown: parsedTotals.metricsUnknown } : {}),
        };
    }

    const entries = rows.map((row, i) => planVideoRow(row, askedMetrics, i, what, { strictNumbers }));
    return { entries, total, totalSource, totals, totalsRaw };
}

function parseMetricsOption(opts) {
    if (opts.metrics === undefined) return DEFAULT_METRICS.map((name) => METRIC_CATALOG[name]);
    if (typeof opts.metrics !== 'string' || opts.metrics.trim() === '') {
        throw usageError('--metrics needs "all" or a comma-separated list of metric names');
    }
    const parts = opts.metrics.split(',').map((s) => s.trim());
    if (parts.some((p) => p === '')) throw usageError('--metrics has an empty name: separate metric names with single commas');
    if (parts.includes('all')) {
        if (parts.length > 1) throw usageError('--metrics all stands alone');
        return CAPTURED_METRICS.map((name) => METRIC_CATALOG[name]);
    }
    const badSyntax = parts.filter((n) => !METRIC_NAME.test(n));
    if (badSyntax.length) {
        throw usageError(`--metrics: ${JSON.stringify(badSyntax[0].slice(0, 40))} is not a valid metric name (lower-case letters, digits and underscores)`);
    }
    const dup = parts.filter((n, i) => parts.indexOf(n) !== i);
    if (dup.length) throw usageError(`--metrics names ${dup[0]} twice`);
    const unknown = parts.filter((n) => !Object.hasOwn(METRIC_CATALOG, n));
    if (unknown.length) {
        throw usageError(
            `--metrics: unknown metric ${unknown.slice(0, 5).join(', ')} for ${DATASET_KEY} (only basic_stat_cost_for_roi2_v2 exists for basic caliber; no basic order/GMV/ROI metric exists on this dataset)`,
            `Supported (${CAPTURED_METRICS.length}): ${CAPTURED_METRICS.join(', ')}`,
        );
    }
    return parts.map((name) => METRIC_CATALOG[name]);
}

function parseChoice(opts, flag, table, fallback) {
    const v = opts[flag] ?? fallback;
    if (!Object.hasOwn(table, v)) {
        throw usageError(`--${flag} must be one of: ${Object.keys(table).join(', ')} (got ${JSON.stringify(String(v).slice(0, 40))})`);
    }
    return v;
}

function parseOptions(opts, nowMs) {
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') {
        throw usageError('--id is required: the 全域推广 · 推直播间 plan whose 素材 → 视频 list to read', ID_HINT);
    }
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.date !== undefined && (opts.start !== undefined || opts.end !== undefined)) {
        throw usageError('--date cannot be combined with --start or --end');
    }
    const today = beijingDate(0, nowMs);
    let start;
    let end;
    if (opts.date !== undefined) {
        start = dateOption(opts, 'date', today);
        end = start;
        if (start > today) throw usageError('--date is after today (Beijing time): a day that has not begun has no numbers');
    } else {
        end = dateOption(opts, 'end', today);
        if (end > today) throw usageError('--end is after today (Beijing time): a day that has not begun has no numbers');
        start = dateOption(opts, 'start', end);
        if (start > end) throw usageError('--start is after --end');
    }
    const statusKey = parseChoice(opts, 'status', STATUS_FILTERS, 'ok');
    const videoTypeKey = parseChoice(opts, 'video-type', VIDEO_TYPE_FILTERS, 'without-aigc');
    const orderKey = parseChoice(opts, 'order', ORDER_TYPES, 'desc');
    const askedMetrics = parseMetricsOption(opts);
    const metricNames = askedMetrics.map((m) => m.name);
    let sortField;
    if (opts.sort === undefined) {
        sortField = metricNames.includes(DEFAULT_SORT_METRIC) ? DEFAULT_SORT_METRIC : metricNames[0];
    } else {
        if (typeof opts.sort !== 'string' || !metricNames.includes(opts.sort)) {
            throw usageError(`--sort must be one of the requested metrics (${metricNames.join(', ')})`);
        }
        sortField = opts.sort;
    }
    const paging = listOptions(opts, { defaultPageSize: DEFAULT_PAGE_SIZE, maxPageSize: MAX_PAGE_SIZE });
    return { planId, start, end, statusKey, videoTypeKey, orderKey, sortField, askedMetrics, metricNames, paging };
}

/** 读取并校验目标计划必须为全域推广 · 推直播间计划（非乘方），且携带 anchor_id 与 smartBidType。 */
export async function readLivePlanForVideos(t, account, planId, { allowOverall = false } = {}) {
    const state = await readPlanState(t, account, planId);
    if (state.marGoal !== MAR_GOAL_LIVE) {
        throw new DyError('NOT_MODELLED', `plan ${state.id} is not a 推直播间 plan (marGoal ${state.marGoal}): its 素材 → 视频 list uses another dataset; nothing was asked for its materials`,
            { hint: 'This command reads the 素材 → 视频 list of a 全域推广 · 推直播间 plan only (qianchuan uni-live-campaigns lists them).' });
    }
    if (state.adlabScene === 1 && !allowOverall) {
        throw new DyError('NOT_MODELLED', `plan ${state.id} is a 乘方 plan (adlabScene 1): its 素材 → 视频 tab uses module overallPromLiveMaterialVideo, whose request/answer was never captured; nothing was asked for its materials`,
            { hint: 'This command reads a 全域推广 · 推直播间 plan (adlabScene 0) only.' });
    }
    if (state.awemeId === null) {
        throw mismatch(`计划 ${planId} 的状态`, 'the plan detail names no 抖音号 (boundUser[0].id), which material/list-required needs as anchor_id');
    }
    if (!Number.isSafeInteger(state.smartBidType)) {
        throw mismatch(`计划 ${planId} 的状态`, `the plan detail's smartBidType is ${kindOf(state.smartBidType)}, not an integer (material/list-required needs aggregate_smart_bid_type)`);
    }
    return state;
}

/** 读取单页计划视频素材（POST material/list-required），供 `plan-live-videos` 与 `plan-live-video-candidates` 共用。 */
export async function readPlanLiveVideosPage(t, account, state, {
    start,
    end,
    askedMetrics,
    statusCode = STATUS_FILTERS.ok.code,
    videoTypeCode = VIDEO_TYPE_FILTERS['without-aigc'].code,
    orderField = DEFAULT_SORT_METRIC,
    orderType = ORDER_TYPES.desc,
    limit = DEFAULT_PAGE_SIZE,
    offset = 0,
    what = `计划 ${state.id} 的视频素材`,
    strictNumbers = true,
}) {
    const site = SITES.qianchuan;
    const req = buildRequest({
        site,
        method: 'POST',
        path: MATERIAL_LIST_PATH,
        query: { reqFrom: CREATIVE_TAB_REQ_FROM, ...accountQuery(account) },
        body: planLiveVideosBody({
            dataSetKey: state.adlabScene === 1 ? OVERALL_DATASET_KEY : DATASET_KEY,
            awemeId: state.awemeId,
            smartBidType: state.smartBidType,
            start,
            end,
            metrics: askedMetrics.map((m) => m.name),
            statusCode,
            videoTypeCode,
            orderField,
            orderType,
            limit,
            offset,
        }),
    });
    return planLiveVideosPage(await readJson(t, site, req, { what }), askedMetrics, what, { offset, strictNumbers });
}

/** 读取计划当前全部在投视频素材（默认投放中 + 不含 AIGC 成片），返回去重后的条目及按 itemId / videoId 的索引，供候选对照复用。 */
export async function readAllPlanLiveVideos(t, account, state, {
    date,
    statusKey = 'ok',
    videoTypeKey = 'without-aigc',
    pageSize = DEFAULT_PAGE_SIZE,
    maxPages = 20,
} = {}) {
    const day = date ?? beijingDate(0);
    const askedMetrics = [METRIC_CATALOG[DEFAULT_SORT_METRIC]];
    const statusCode = STATUS_FILTERS[statusKey].code;
    const videoTypeCode = VIDEO_TYPE_FILTERS[videoTypeKey].code;
    const entries = [];
    const byItemId = new Map();
    const byVideoId = new Map();
    const seenMids = new Set();
    let total = null;
    let pages = 0;
    let complete = false;

    for (let page = 1; page <= maxPages; page += 1) {
        const offset = (page - 1) * pageSize;
        const what = `计划 ${state.id} 的已挂视频素材 page ${page}`;
        const answer = await readPlanLiveVideosPage(t, account, state, {
            start: day,
            end: day,
            askedMetrics,
            statusCode,
            videoTypeCode,
            orderField: DEFAULT_SORT_METRIC,
            orderType: ORDER_TYPES.desc,
            limit: pageSize,
            offset,
            what,
            strictNumbers: true,
        });
        pages = page;
        if (answer.total !== null) total = answer.total;
        for (const entry of answer.entries) {
            if (seenMids.has(entry.legoMid)) continue;
            seenMids.add(entry.legoMid);
            entries.push(entry.projected);
            if (entry.projected.itemId !== null && !byItemId.has(entry.projected.itemId)) byItemId.set(entry.projected.itemId, entry.projected);
            if (entry.projected.videoId !== null && !byVideoId.has(entry.projected.videoId)) byVideoId.set(entry.projected.videoId, entry.projected);
        }
        const reachedTotal = total !== null && entries.length >= total;
        const shortPage = answer.entries.length < pageSize;
        if (answer.entries.length === 0 || reachedTotal || (total === null && shortPage)) {
            complete = total === null || entries.length >= total;
            break;
        }
    }

    return {
        entries,
        byItemId,
        byVideoId,
        total,
        returned: entries.length,
        pages,
        complete,
        status: { name: statusKey, code: statusCode, label: STATUS_FILTERS[statusKey].label },
        videoType: { name: videoTypeKey, code: videoTypeCode, label: VIDEO_TYPE_FILTERS[videoTypeKey].label },
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const nowMs = ctx.now?.() ?? Date.now();
    const parsed = parseOptions(opts, nowMs);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const state = await readLivePlanForVideos(t, account, parsed.planId, { allowOverall: true });
        const notes = [];
        // 乘方推直播间计划：视频与直播间画面读乘方数据集（实抓的 14 项指标、按综合成本排序）；基础消耗对账依赖全域口径，乘方下不做
        const overall = state.adlabScene === 1;
        if (overall) {
            if (opts.metrics === undefined) {
                parsed.askedMetrics = OVERALL_DEFAULT_METRICS.map((name) => METRIC_CATALOG[name]);
                parsed.metricNames = [...OVERALL_DEFAULT_METRICS];
            }
            if (opts.sort === undefined) parsed.sortField = parsed.metricNames.includes(OVERALL_DEFAULT_SORT_METRIC) ? OVERALL_DEFAULT_SORT_METRIC : parsed.metricNames[0];
            notes.push(`plan ${state.id} is a 乘方推直播间 plan: its videos are read from ${OVERALL_DATASET_KEY} and its live-room row from ${OVERALL_LIVE_ROOM_DATASET_KEY} (both captured 2026-12-15); these datasets have no basic caliber, so basic stays null and the basic-cost check is skipped`);
        }
        if (state.deleted) {
            notes.push(`plan ${state.id} reads as deleted (adDeliveryType ${state.adDeliveryType}): querying material/list-required for its anchor_id and smartBidType anyway`);
        }

        let totalReported = false;
        let totalSource = null;
        let totals = null;
        let totalsRaw = null;
        const metaByLegoMid = new Map();
        const label = `计划 ${parsed.planId} 的视频素材 ${parsed.start}${parsed.end === parsed.start ? '' : `..${parsed.end}`}`;

        const list = await readList({
            name: label,
            ...parsed.paging,
            firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `${label} page ${page}`;
                const offset = (page - 1) * pageSize;
                const answer = await readPlanLiveVideosPage(t, account, state, {
                    start: parsed.start,
                    end: parsed.end,
                    askedMetrics: parsed.askedMetrics,
                    statusCode: STATUS_FILTERS[parsed.statusKey].code,
                    videoTypeCode: VIDEO_TYPE_FILTERS[parsed.videoTypeKey].code,
                    orderField: parsed.sortField,
                    orderType: ORDER_TYPES[parsed.orderKey],
                    limit: pageSize,
                    offset,
                    what,
                    strictNumbers: true,
                });
                if (answer.total !== null) {
                    totalReported = true;
                    totalSource ??= answer.totalSource;
                }
                if (totals === null && answer.totals !== null) {
                    totals = answer.totals;
                    totalsRaw = answer.totalsRaw;
                }
                for (const entry of answer.entries) {
                    metaByLegoMid.set(entry.legoMid, {
                        hasUnknownMetrics: entry.hasUnknownMetrics,
                        statsMissing: entry.statsMissing,
                        basicCostYuan: entry.projected.basic.costYuan,
                    });
                }
                return { list: answer.entries, total: answer.total };
            },
            rowKey: (entry) => entry.legoMid,
            project: (entry) => (opts.raw ? entry.raw : entry.projected),
        });

        if (!totalReported && list.returned > 0) {
            notes.push('the answer carried no totalCount or pagination.totalNum: the listing ends on a page with fewer rows than the page size, and "complete" rests on that alone');
        }
        if (list.totalExceeded) {
            notes.push(`the answer's own total (${list.totalExceeded.reported}) is below the rows returned (${list.totalExceeded.returned}), so complete is false`);
        }

        let rowsWithUnknownMetrics = 0;
        let rowsWithoutMetrics = 0;
        const videoBasicCosts = [];
        for (const row of list.rows) {
            const rawId = row?.dimensions?.materialId?.value;
            const id = opts.raw ? (rawId === undefined || rawId === null ? undefined : String(rawId)) : row?.legoMid;
            const info = id !== undefined ? metaByLegoMid.get(id) : null;
            if (info?.hasUnknownMetrics) rowsWithUnknownMetrics += 1;
            if (info?.statsMissing) rowsWithoutMetrics += 1;
            videoBasicCosts.push(info ? info.basicCostYuan : null);
        }
        if (rowsWithoutMetrics > 0) {
            notes.push(`${rowsWithoutMetrics} row(s) carried no metrics object: their numbers are null (known false), never zero`);
        } else if (rowsWithUnknownMetrics > 0) {
            notes.push(`${rowsWithUnknownMetrics} row(s) had at least one asked metric absent or "-": those cells read null (known false), never zero`);
        }

        const liveRoomAnswer = await readPlanLiveRoom(t, account, state, {
            start: parsed.start,
            end: parsed.end,
            what: `计划 ${parsed.planId} 的直播间画面 ${parsed.start}${parsed.end === parsed.start ? '' : `..${parsed.end}`}`,
            strictNumbers: true,
        });
        const liveRoomEntry = liveRoomAnswer.entries[0] ?? null;
        if (liveRoomAnswer.entries.length > 1) {
            notes.push(`live-room query (${overall ? OVERALL_LIVE_ROOM_DATASET_KEY : LIVE_ROOM_DATASET_KEY}) returned ${liveRoomAnswer.entries.length} rows; using the first row as liveRoom`);
        }
        const planBasic = overall ? null : await readPlanBasicCost(t, account, state, { start: parsed.start, end: parsed.end });
        const basicCostCheck = overall ? { skipped: 'a 乘方推直播间 plan: its video dataset has no basic caliber and the plan list it would be checked against is another table' } : reconcileBasicCost({
            videosTotals: totals,
            videoBasicCosts,
            listComplete: list.complete,
            liveRoom: liveRoomEntry?.projected ?? null,
            liveRoomRowCount: liveRoomAnswer.entries.length,
            planBasicCostYuan: planBasic.planBasicCostYuan,
            planBasicCostError: planBasic.error,
            planBasicCostNote: planBasic.note,
            statusKey: parsed.statusKey,
            videoTypeKey: parsed.videoTypeKey,
        });

        for (const note of notes) ctx.note?.(`note: ${note}`);

        const askedOverall = parsed.askedMetrics.filter((m) => m.caliber === 'overall').map((m) => m.name);
        const askedBasic = parsed.askedMetrics.filter((m) => m.caliber === 'basic').map((m) => m.name);
        const askedAssist = parsed.askedMetrics.filter((m) => m.caliber === 'assist').map((m) => m.name);

        return {
            result: {
                site: site.id,
                command: 'plan-live-videos',
                planId: parsed.planId,
                plan: { ...planFacts(state), awemeId: state.awemeId },
                window: {
                    start: `${parsed.start} 00:00:00`,
                    end: `${parsed.end} 23:59:59`,
                    startDate: parsed.start,
                    endDate: parsed.end,
                    means: 'Beijing time window sent as StartTime/EndTime to material/list-required',
                },
                filters: {
                    status: { name: parsed.statusKey, code: STATUS_FILTERS[parsed.statusKey].code, label: STATUS_FILTERS[parsed.statusKey].label },
                    videoType: { name: parsed.videoTypeKey, code: VIDEO_TYPE_FILTERS[parsed.videoTypeKey].code, label: VIDEO_TYPE_FILTERS[parsed.videoTypeKey].label },
                },
                orderBy: { field: parsed.sortField, order: parsed.orderKey, type: ORDER_TYPES[parsed.orderKey] },
                dataSetKey: overall ? OVERALL_DATASET_KEY : DATASET_KEY,
                liveRoomDataSetKey: overall ? OVERALL_LIVE_ROOM_DATASET_KEY : LIVE_ROOM_DATASET_KEY,
                metrics: parsed.askedMetrics.map((m) => ({ name: m.name, key: m.key, label: m.label, unit: m.unit, caliber: m.caliber })),
                caliberSummary: {
                    overall: {
                        available: ['costYuan', 'payOrderCount', 'payOrderGmvYuan', 'payOrderGmvDirectYuan', 'payRoi', 'netRoi', 'netOrderAmountYuan', 'netOrderCount', 'costPerPayOrderYuan', 'liveShowCount', 'liveWatchCount', 'refundRatePercent'],
                        askedMetrics: askedOverall,
                        source: `${DATASET_KEY} overall (*_for_roi2 / *_for_roi2_1h / *_for_roi2_v2) metrics; ${LIVE_ROOM_DATASET_KEY} (*_for_roi2_fork / *_exclude_video_for_roi2 / *_for_roi2_1h) lacks overall payRoi (stays null)`,
                    },
                    basic: {
                        available: ['costYuan'],
                        missing: ['payOrderCount', 'payOrderGmvYuan', 'payRoi', 'netRoi'],
                        askedMetrics: askedBasic,
                        source: `video: basic_stat_cost_for_roi2_v2; liveRoom: basic_stat_cost_for_roi2_v2_fork`,
                        note: `Per-material basic (大计划自己) caliber on ${DATASET_KEY} / ${LIVE_ROOM_DATASET_KEY} provides ONLY 基础消耗 (basic_stat_cost_for_roi2_v2 / basic_stat_cost_for_roi2_v2_fork). Basic pay order count, GMV, pay ROI and net ROI are NOT returned by the platform and stay null (never derived from overall minus assist).`,
                    },
                    assist: {
                        available: ['costYuan', 'payOrderCount', 'payOrderGmvYuan', 'payRoi', 'netRoi', 'netOrderAmountYuan'],
                        askedMetrics: askedAssist,
                        source: 'additional_delivery_*_for_roi2_assist metrics from the same dataset (reported separately, never subtracted from overall)',
                    },
                },
                unavailableBasicMetrics: UNAVAILABLE_BASIC_METRICS,
                total: list.total,
                totalReported,
                ...(totalSource ? { totalSource } : {}),
                returned: list.returned,
                complete: list.complete,
                pages: list.pages,
                ...(list.duplicateIds ? { duplicateIds: list.duplicateIds } : {}),
                ...(list.totalExceeded ? { totalExceeded: list.totalExceeded } : {}),
                rowsWithUnknownMetrics,
                ...(notes.length ? { notes } : {}),
                totals: opts.raw ? totalsRaw : totals,
                liveRoom: liveRoomEntry ? (opts.raw ? liveRoomEntry.raw : liveRoomEntry.projected) : null,
                basicCostCheck,
                rows: list.rows,
                evidence: overall ? {
                    grade: 'A',
                    seenOnTheWire: true,
                    basis: `POST ${MATERIAL_LIST_PATH} 乘方 video dataset (${OVERALL_DATASET_KEY}, 14 metrics, 9 dimensions, reqFrom ${CREATIVE_TAB_REQ_FROM}) and live-room dataset (${OVERALL_LIVE_ROOM_DATASET_KEY}, ${OVERALL_LIVE_ROOM_METRICS.length} metrics, ${LIVE_ROOM_DIMENSIONS.length} dimensions, roi2_material_type_v3=["4"]) captured 2026-12-15 on the 乘方 detail page (素材 → 视频 / 直播间画面)`,
                } : {
                    grade: 'A',
                    seenOnTheWire: true,
                    basis: `POST ${MATERIAL_LIST_PATH} video dataset (${DATASET_KEY}, 40 metrics, 9 dimensions, reqFrom ${CREATIVE_TAB_REQ_FROM}) captured 2026-12-02 and live-room dataset (${LIVE_ROOM_DATASET_KEY}, 42 metrics, 5 dimensions, roi2_material_type_v3=["4"]) captured 2026-12-08; plan basic cost via POST ${LIVE_PLAN_LIST_PATH} (${LIVE_DATASET_KEY}, stat_cost_for_roi2_primary); non-default status/video-type filter codes from 2026-12-02 uni-pmc bundle (grade B)`,
                },
            },
        };
    } finally {
        t.close();
    }
}
