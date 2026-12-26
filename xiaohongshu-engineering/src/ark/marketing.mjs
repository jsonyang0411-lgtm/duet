// 营销 (activityark 营销活动 / promotionark 优惠券): list bodies and output fields. Pure.
//
// From the 营销活动 page (/app-promotion/activity) and the 优惠券中心 page (/app-promotion/coupon/index),
// captured 2026-09-28. activityark signs md5 with X-S-Common (profile reproduced 9/9); promotionark (launcher 2.2.0)
// signs md5 X-s/X-t/Authorization and sends no X-S-Common on its business requests (reproduced 19/19, 2026-09-29).
//
//   POST /api/edith/campaign/activity  {search_type, page_no, page_size, activity_type_list, with_sign_up}
//        → data {activities[], total}
//   GET  /api/edith/coupon/templates/v2?page&page_size → data {templates[], total_count}

import { XhsError, usageError } from '../errors.mjs';
import { checkDate } from '../dates.mjs';

export const ACTIVITIES_APP = 'activityark';
export const COUPONS_APP = 'promotionark';
/** The launcher behind coupons, pricing risk, marketing tools/data and the mixed-coupon dashboard. */
export const PROMOTION_APP = 'promotionark';

export const MARKETING_PATHS = Object.freeze({
    activities: 'edith:/campaign/activity',
    couponTemplates: 'edith:/coupon/templates/v2',
});

/** activity_type_list the 营销活动 page requests by default (its "可报名" view). */
export const DEFAULT_ACTIVITY_TYPES = Object.freeze([2, 7, 12, 13, 14, 17, 18, 19]);

export function activitiesBody({ searchType = 1, pageNo = 1, pageSize = 10, activityTypes = DEFAULT_ACTIVITY_TYPES, withSignUp = true } = {}) {
    if (!Number.isInteger(searchType)) throw usageError('--search-type must be an integer');
    return {
        search_type: searchType,
        page_no: pageNo,
        page_size: pageSize,
        activity_type_list: activityTypes.map(Number),
        with_sign_up: Boolean(withSignUp),
    };
}

export const ACTIVITY_FIELDS = Object.freeze([
    'id', 'name', 'activity_type', 'recruit_obj', 'up_to_standard', 'start_time', 'end_time',
    'entry_start_time', 'entry_end_time', 'progress_start_time', 'progress_end_time', 'introduction', 'desc',
]);

const pick = (row, fields) => {
    const out = {};
    for (const k of fields) if (row && row[k] !== undefined) out[k] = row[k];
    return out;
};

export function activityRow(a) {
    return { ...pick(a, ACTIVITY_FIELDS), subActivityCount: Array.isArray(a?.sub_activity_list) ? a.sub_activity_list.length : null };
}

/** Coupon template → the fields worth a caller's attention (amounts in 分 as the platform sends them). */
export function couponRow(t) {
    const b = t?.basic_info ?? {};
    const d = t?.discount_info ?? {};
    return {
        template_id: b.template_id ?? null,
        template_name: b.template_name ?? null,
        activity_name: b.activity_name ?? null,
        coupon_type: b.coupon_type ?? null,
        display_status: b.display_status ?? null,
        promotion_channel: b.promotion_channel ?? null,
        promotion_channel_name: b.promotion_channel_name ?? null,
        item_id: b.item_id ?? null,
        long_time_valid: b.long_time_valid ?? null,
        discount_type: d.discount_type ?? null,
        discount_amount_fen: d.discount_amount_fen ?? null,
        threshold_amount_fen: d.threshold_amount_fen ?? null,
        cost_bearer: d.cost_bearer ?? null,
        claim_member_limit_type: t?.claim_limit?.claim_member_limit_type ?? null,
    };
}

// ── 活动报名详情 (activityark, GET by id) ──
//
// Checked live 2026-09-29 (read only): GET campaign/activity/{id}, GET campaign/{id}/sub_activity?page_no&page_size (the
// platform's own words when page_no is missing: "page_no: param is required"), GET campaign/sub_activity/{id},
// GET campaign/sub_activity/{id}/requirement. Paths from the bundle's endpoint table (SUB_ACTIVITY_LIST/_DETAIL/_REQUIREMENT).

/** An id that goes into a URL path: refuse anything that could add a segment or a query. */
export function assertId(value, name) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(value)) {
        throw usageError(`--${name} must be an id (letters, digits, - and _ only, 6–64 characters)`);
    }
    return value;
}

export const activityPath = (id) => `edith:/campaign/activity/${assertId(id, 'activity-id')}`;
export const subActivitiesPath = (id) => `edith:/campaign/${assertId(id, 'activity-id')}/sub_activity`;
export const subActivityPath = (id) => `edith:/campaign/sub_activity/${assertId(id, 'sub-activity-id')}`;
export const subActivityRequirementPath = (id) => `edith:/campaign/sub_activity/${assertId(id, 'sub-activity-id')}/requirement`;

export const SUB_ACTIVITY_FIELDS = Object.freeze([
    'id', 'activity_id', 'name', 'activity_type', 'start_time', 'end_time', 'entry_start_time', 'entry_end_time',
    'introduction', 'desc', 'up_to_standard', 'lock_stock', 'min_stock', 'require_note', 'require_watermark',
    'only_item', 'remainder_item_amount', 'sku_count', 'item_pool_id', 'target_type', 'target_count',
]);

export const activityDetailRow = (a) => pick(a, [...ACTIVITY_FIELDS, 'qa_desc']);
export const subActivityRow = (a) => pick(a, SUB_ACTIVITY_FIELDS);

// ── 活动报名管理 view of the same list endpoint ──

/** campaign/activity as the 活动报名管理 page sends it (search_type 4, by name, hidden activities shown). */
export function registeredActivitiesBody({ pageNo = 1, pageSize = 10, name = '', showHidden = true } = {}) {
    return { search_type: 4, page_no: pageNo, page_size: pageSize, activity_name: String(name), show_hidden_activities: Boolean(showHidden) };
}

// ── 优惠风险管理 / 价格优惠查询 / 混资活动 (promotionark; md5 X-s, no X-S-Common) ──

export const PROMOTION_PATHS = Object.freeze({
    riskCount: 'edith:/pricing/risk/count/v2',
    lowPricingCount: 'edith:/pricing/low/pricing/count',
    lowPricingList: 'edith:/pricing/low/pricing/list',
    riskList: 'edith:/pricing/risk/list/v2',
    tools: 'edith:/marketing-center/v2/tools',
    toolsEffective: 'edith:/marketing-center/v2/tool/effective',
    mixCouponActivities: 'edith:/campaign/data_analyze/get_mix_coupon_activity_list',
});

/** Query of pricing/risk/count/v2, in the page's order. The codes are the page's own (riskScene 1/2, remindType 1). */
export const riskCountQuery = ({ scene, remindType }) => ({ riskScene: scene, remindType });
/** Query of pricing/risk/list/v2, in the page's order. */
export const riskListQuery = ({ scene, pageNo, pageSize, keywordType, remindType }) => (
    { riskScene: scene, pageNo, pageSize, keywordType, remindType });
/** Query of pricing/low/pricing/list (the page's 已产生0元订单 tab; ads of promotionark module 46866 function K7): pageNo, pageSize, keywordType; keyword only when typed. */
export const lowPricingListQuery = ({ pageNo, pageSize, keywordType }) => ({ pageNo, pageSize, keywordType });

/**
 * The names of what the 优惠风险管理 page's three cards count (promotionark module 3213: the cards' titles; module 46866: the platform's riskScene values 1 and 2). The third card, 已产生0元订单,
 * is asked of another endpoint (pricing/low/pricing/count and /list), not of riskScene.
 */
export const RISK_SCENE_NAMES = Object.freeze({ 1: '商品资损风险 (预估最低到手价低于红线价)', 2: '低于历史低价商品 (商品价格低于历史最低价)' });
export const ZERO_PRICE_ORDER_NAME = '已产生0元订单 (pricing/low/pricing/count, list)';

// ── 营销数据 (promotionark, /mkt/*) ──
//
// Every answer nests a second verdict: {code, success, data: {success, code, data: {…}}} — src/envelope.mjs reads the
// inner one, and the payload is at data.data (mktPayload). date_range is "YYYY-MM-DD|YYYY-MM-DD".

export const MKT_PATHS = Object.freeze({
    config: 'edith:/mkt/marketing_overview_data_config',
    overview: 'edith:/mkt/marketing_overview_data',
    metricConfigs: 'edith:/mkt/metric_config_list',
    toolData: 'edith:/mkt/marketing_tool_data',
    activityDetail: 'edith:/mkt/marketing_act_detail',
    skuEffect: 'edith:/mkt/query_marketing_tool_sku_effect',
});

export function dateRange(start, end) {
    checkDate('start', start);
    checkDate('end', end);
    if (start > end) throw usageError('--start must not be after --end');
    return `${start}|${end}`;
}

/** The payload under the marketing-data envelope's inner `data`. A missing one is a changed answer, not "no data". */
export function mktPayload(data, name) {
    const inner = data?.data;
    if (inner === null || inner === undefined || typeof inner !== 'object' || Array.isArray(inner)) {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answered without its inner data object; nothing was returned`,
            { hint: 'The response shape may have changed — capture /app-promotion/promotion-tools/analysis-index and compare.' });
    }
    return inner;
}

export const overviewQuery = ({ range, metricConfigKey = '' }) => ({ query_mode: 'FULL', date_range: range, metric_config_key: metricConfigKey });
export const toolDataQuery = ({ range, toolKey }) => ({ date_range: range, tool_key: toolKey });
export const marketingActivitiesBody = ({ range, activityType = '', keyword = '', pageIdx = 1, pageSize = 10 }) => (
    { date_range: range, activity_type: String(activityType), activity_keyword: String(keyword), page_idx: pageIdx, page_size: pageSize });
export const skuEffectQuery = ({ range, toolKey, keyword = '', pageIdx = 1, pageSize = 10 }) => (
    { tool_key: toolKey, date_range: range, keyword: String(keyword), page_idx: pageIdx, page_size: pageSize });
