// `qianchuan plan-live-videos`（只读）：列出一条全域推广 · 推直播间计划「素材 → 视频」标签页下的视频素材及其整体、基础（大计划自己）与调控/追投口径数据（QC-16）。
//
// 只读：1 次计划详情 GET（校验为全域推直播间计划并取抖音号 uid 与出价模式 smartBidType）+ 逐页 POST /ad/api/pmc/v1/uni-promotion/material/list-required，不修改任何平台状态。
//
// 证据与口径说明：
//   - 证据等级 A（2026-12-02 真实页面抓包 07-add-video-confirm-requests.json，并在 2026-12-03 只读复核）：
//     POST /ad/api/pmc/v1/uni-promotion/material/list-required?reqFrom=uni-prom-creative-tab-list&aavid&gfversion
//     DataSetKey: "site_promotion_post_data_video"（对应列配置模块 uniPromLiveVideoMaterial 7260467027364560954）。
//     页面发出 40 项指标、9 项维度、默认筛选 roi2_material_status=["1"]（投放中）与 roi2_material_video_type=["11"]（不含 AIGC 成片），
//     应答行位于 data.statsData.rows[]，每行含 dimensions 与 metrics（键为请求指标名的 lodash camelCase，40/40 逐一对应）。
//   - 口径查证结论（按素材维度）：
//     1) 整体口径（*_for_roi2 / *_for_roi2_1h / *_for_roi2_v2）：包含整体消耗、成交单数、成交额（含券/不含券）、支付 ROI、净成交 ROI、净成交额、净成交单数、成交成本、展示、观看、退款率等。
//     2) 基础口径（大计划自己，不含追投/调控）：该数据集仅提供 1 项基础指标 `basic_stat_cost_for_roi2_v2`（基础消耗）；
//        **不提供**按素材维度的基础成交单数、基础成交额、基础支付 ROI、基础净成交 ROI（页面上每条素材亦仅可见「基础消耗」）。
//        本命令绝不编造、绝不用「整体 − 追投」反推基础成交或 ROI；缺失字段恒为 null，并在结果顶层 `unavailableBasicMetrics` 与 `caliberSummary.basic` 中写明。
//     3) 调控/追投口径（additional_delivery_*_for_roi2_assist）：同一数据集返回 11 项追投/追加投放指标，单独归在 `assist` 字段供对照，不混入 `basic`。
//   - 单位：SophonX statsData 指标格 { value, valueStr } 的 value 与 valueStr 数值 1:1 对应（金额直接为元，非计划预算的 1/100000 元；百分比直接为百分数；"-" 表示无值，解析为 null 而非 0）。
//     注意：2026-12-02 抓包采集于开播前，40 项指标均为 0 且应答在 20,000 字节处截断；非零数值 1:1 单位与响应尾部 totalCount/totals 需下播后到真实平台复核。
//   - 非默认筛选枚举值（--status 的 all/deleted/disabled 来自 AdlabMaterialStatus，--video-type 的其余枚举来自 ROI2MaterialVideoType）：证据等级 B（2026-12-02 uni-pmc 前端代码）。
//   - HTTP 形态：未采样（注：ad-detail-plus 在 2026-09-29 采样中对无页面签名请求返回空 200）。

import { DyError, usageError } from '../../errors.mjs';
import { reportedTotal } from '../../paging.mjs';
import { LIST_HELP, LIST_OPTIONS, beijingDate, dateOption, listOptions, objectField, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, metricToken, mismatch, qianchuanContext } from './common.mjs';
import { METRIC_NAME, camelCase, planFacts } from './heat-tasks-common.mjs';
import { ID_HINT } from './plan-common.mjs';
import { MAR_GOAL_LIVE, readPlanState } from './plan-state.mjs';

export const MATERIAL_LIST_PATH = '/ad/api/pmc/v1/uni-promotion/material/list-required';
export const CREATIVE_TAB_REQ_FROM = 'uni-prom-creative-tab-list';
export const DATASET_KEY = 'site_promotion_post_data_video';
export const VIDEO_MATERIAL_MODULE_ID = '7260467027364560954';
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;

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

export const METRIC_CATALOG = Object.freeze(
    Object.fromEntries(METRIC_DEFS.map((m) => [m.name, Object.freeze({ ...m, key: camelCase(m.name) })])),
);

export const CAPTURED_METRICS = Object.freeze(METRIC_DEFS.map((m) => m.name));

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

export const help = `dy qianchuan plan-live-videos — list the videos of one 推直播间 plan (素材 → 视频) with overall, basic and assist metrics (read only)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 乘方 plans are not covered)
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

Reads the plan detail (GET /ad/api/creation/v1/ad/ad-detail-plus; 全域 推直播间 only, extracting the plan's 抖音号 anchor_id and smartBidType), then pages
POST ${MATERIAL_LIST_PATH}?reqFrom=${CREATIVE_TAB_REQ_FROM} (DataSetKey "${DATASET_KEY}", Limit <= ${MAX_PAGE_SIZE}, default ${DEFAULT_PAGE_SIZE}).

Each projected row carries:
  - video identity & metadata: materialId / legoMid, itemId (19-digit AwemeItemId extracted from raw JSON without rounding), videoId, title, durationSeconds, width, height,
    status, videoType, showStatus, showStatusReason, uploadTime, createTime, tags (cover/video signed URLs are omitted).
  - overall: 整体口径 — costYuan (stat_cost_for_roi2), payOrderCount, payOrderGmvYuan (include coupon), payOrderGmvDirectYuan, payRoi, netRoi, netOrderAmountYuan,
    netOrderCount, costPerPayOrderYuan, liveShowCount, liveWatchCount, refundRatePercent.
  - basic: 基础（大计划自己）口径 — ONLY costYuan (basic_stat_cost_for_roi2_v2) is provided by ${DATASET_KEY}.
    basic.payOrderCount, basic.payOrderGmvYuan, basic.payRoi and basic.netRoi are NOT provided by this endpoint and ALWAYS stay null (never fabricated or derived by
    subtracting assist from overall); unavailableBasicMetrics and caliberSummary.basic in the result list every missing field and why.
  - assist: 调控/追投口径 — additional_delivery_*_for_roi2_assist metrics from the same dataset, reported separately.
  - metrics: every requested metric keyed by snake_case request name as { value, valueStr, label, unit, caliber, known }.

Units & missing cells: SophonX statsData returns value directly in yuan / count / ROI / percent-points (1:1 with valueStr, no 1/100000 factor unlike plan budgets).
An absent cell or valueStr "-" becomes value: null and known: false (never 0); a genuine zero ("0", "0.00", "0.00%") stays 0.
Evidence: grade A for POST ${MATERIAL_LIST_PATH} request shape, 40 metrics, 9 dimensions and default filters (2026-12-02 capture, pre-broadcast zeros, response truncated
at 20,000 bytes; read-only verified 2026-12-03); grade B for non-default --status / --video-type filter codes (2026-12-02 uni-pmc bundle). HTTP form: not sampled.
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

function dimText(dim, field, at, what) {
    if (!present(dim)) return { value: null, valueStr: null };
    if (!isObject(dim)) throw mismatch(what, `${at}: dimensions.${field} is ${kindOf(dim)}, not an object`);
    if (present(dim.value) && typeof dim.value !== 'string' && typeof dim.value !== 'number') {
        throw mismatch(what, `${at}: dimensions.${field}.value is ${kindOf(dim.value)}, not text or number`);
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

/**
 * 解析一行或汇总行的 `metrics` 字典：按请求指标的 camelCase 键（并兼容无下划线小写兜底）提取指标格，
 * 同时投影出 `overall`、`basic`（仅 costYuan 可取自接口，其余 4 项恒为 null）与 `assist`。
 */
export function parseMetricsBag(bag, askedMetrics, at, what, { strict = true } = {}) {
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
    return { overall, basic, assist, metrics, metricsUnknown: missing, statsMissing };
}

/** 构造 `POST /ad/api/pmc/v1/uni-promotion/material/list-required` 请求体（键序严格对齐 2026-12-02 抓包）。 */
export function planLiveVideosBody({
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
    return {
        DataSetKey: DATASET_KEY,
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
export async function readLivePlanForVideos(t, account, planId) {
    const state = await readPlanState(t, account, planId);
    if (state.marGoal !== MAR_GOAL_LIVE) {
        throw new DyError('NOT_MODELLED', `plan ${state.id} is not a 推直播间 plan (marGoal ${state.marGoal}): its 素材 → 视频 list uses another dataset; nothing was asked for its materials`,
            { hint: 'This command reads the 素材 → 视频 list of a 全域推广 · 推直播间 plan only (qianchuan uni-live-campaigns lists them).' });
    }
    if (state.adlabScene === 1) {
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

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const nowMs = ctx.now?.() ?? Date.now();
    const parsed = parseOptions(opts, nowMs);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const state = await readLivePlanForVideos(t, account, parsed.planId);
        const notes = [];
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
                const req = buildRequest({
                    site,
                    method: 'POST',
                    path: MATERIAL_LIST_PATH,
                    query: { reqFrom: CREATIVE_TAB_REQ_FROM, ...accountQuery(account) },
                    body: planLiveVideosBody({
                        awemeId: state.awemeId,
                        smartBidType: state.smartBidType,
                        start: parsed.start,
                        end: parsed.end,
                        metrics: parsed.metricNames,
                        statusCode: STATUS_FILTERS[parsed.statusKey].code,
                        videoTypeCode: VIDEO_TYPE_FILTERS[parsed.videoTypeKey].code,
                        orderField: parsed.sortField,
                        orderType: ORDER_TYPES[parsed.orderKey],
                        limit: pageSize,
                        offset,
                    }),
                });
                const answer = planLiveVideosPage(await readJson(t, site, req, { what }), parsed.askedMetrics, what, { offset, strictNumbers: true });
                if (answer.total !== null) {
                    totalReported = true;
                    totalSource ??= answer.totalSource;
                }
                if (totals === null && answer.totals !== null) {
                    totals = answer.totals;
                    totalsRaw = answer.totalsRaw;
                }
                for (const entry of answer.entries) {
                    metaByLegoMid.set(entry.legoMid, { hasUnknownMetrics: entry.hasUnknownMetrics, statsMissing: entry.statsMissing });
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
        for (const row of list.rows) {
            const id = opts.raw ? row?.dimensions?.materialId?.value : row?.legoMid;
            const info = id !== undefined ? metaByLegoMid.get(id) : null;
            if (info?.hasUnknownMetrics) rowsWithUnknownMetrics += 1;
            if (info?.statsMissing) rowsWithoutMetrics += 1;
        }
        if (rowsWithoutMetrics > 0) {
            notes.push(`${rowsWithoutMetrics} row(s) carried no metrics object: their numbers are null (known false), never zero`);
        } else if (rowsWithUnknownMetrics > 0) {
            notes.push(`${rowsWithUnknownMetrics} row(s) had at least one asked metric absent or "-": those cells read null (known false), never zero`);
        }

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
                dataSetKey: DATASET_KEY,
                metrics: parsed.askedMetrics.map((m) => ({ name: m.name, key: m.key, label: m.label, unit: m.unit, caliber: m.caliber })),
                caliberSummary: {
                    overall: {
                        available: ['costYuan', 'payOrderCount', 'payOrderGmvYuan', 'payOrderGmvDirectYuan', 'payRoi', 'netRoi', 'netOrderAmountYuan', 'netOrderCount', 'costPerPayOrderYuan', 'liveShowCount', 'liveWatchCount', 'refundRatePercent'],
                        askedMetrics: askedOverall,
                        source: `${DATASET_KEY} overall (*_for_roi2 / *_for_roi2_1h / *_for_roi2_v2) metrics`,
                    },
                    basic: {
                        available: ['costYuan'],
                        missing: ['payOrderCount', 'payOrderGmvYuan', 'payRoi', 'netRoi'],
                        askedMetrics: askedBasic,
                        source: 'basic_stat_cost_for_roi2_v2 only',
                        note: `Per-material basic (大计划自己) caliber on ${DATASET_KEY} provides ONLY 基础消耗 (basic_stat_cost_for_roi2_v2). Basic pay order count, GMV, pay ROI and net ROI are NOT returned by the platform and stay null (never derived from overall minus assist).`,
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
                rows: list.rows,
                evidence: {
                    grade: 'A',
                    seenOnTheWire: true,
                    basis: `POST ${MATERIAL_LIST_PATH} (DataSetKey ${DATASET_KEY}, 40 metrics, 9 dimensions, reqFrom ${CREATIVE_TAB_REQ_FROM}) captured on 2026-12-02 (pre-broadcast zeros, response truncated at 20,000 bytes) and read-only verified on 2026-12-03; non-default status/video-type filter codes from 2026-12-02 uni-pmc bundle (grade B)`,
                },
            },
        };
    } finally {
        t.close();
    }
}
