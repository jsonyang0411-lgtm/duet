// 售后 (fulfillmentaftersaleark), the reads around the workbench that are not the list or the detail: the reason and status DICTIONARIES, a return package's TRACKING, and the
// SERVICE INDICATORS of the page (售后服务指标: rates, counts and durations with the peers' averages, the thresholds the page colours them by, the platform's diagnosis).
// Request builders, answer parsers, checks. Pure — no browser, no network. Read only: nothing is audited, agreed, rejected, negotiated, intercepted or exported.
//
// Requests as captured 2026-09-29 (the list page and the detail page; X-S-Common x3 fulfillmentaftersaleark on all of them):
//
//   GET  after-sales/returns/return-reasons/v1?return_types=1       → data {reasons: [184 entries]}        (the page sends return_types=1)
//   POST after-sales/available_returns_status/list  {}              → data [{status, status_name}]          (the status dictionary, 13 entries)
//   GET  after-sale/tracking/<returns_id>/v2                        → data {after_sale, shipment}            (`after-sale`, singular: the detail page's tracking)
//   GET  after-sales/merchant_data_abnormal_standard                → data {merchant_data_abnormal_standard_list: [{greater_than_base_level_rate, less_than_rank_rate}]}
//   GET  after-sales/merchant_data_diagnosis                        → data {merchant_data_diagnosis_list: []}
//   POST butterfly/data?type=afterSaleOverallV2 {requestBody: {blockElements: [{blockKey, filterMap: {dateType}}]}}   → the indicator block (the data-centre gateway, signed as THIS app)
//
// What the platform does that a caller must not be fooled by (each read with the guarded probe):
//   * the reason list IGNORES return_types — 1, 2, 3, 4, 5, 9, 0, "abc", 1&2 and no parameter at all all answer the same 184 reasons. So a return-type filter is applied here, on the rows
//     (each carries return_types), and the parameter the page sends is sent as it sends it but never trusted. 52 of the 184 reasons have no return_types (legacy ones): they match no type;
//   * tracking of an unknown id is a SERVER ERROR (HTTP 500, "Internal error processing [getTrackingV2]"), not a "not found": the id is looked up in the list first, like the detail;
//   * the shipment's current_status_desc is EMPTY while the parcel is out for delivery (current_status 35_12): the words are then in the newest event's sub_node_desc (派件中), which the
//     tracking reports as newestEventDesc;
//   * tracking of a return that has no return shipment (未发货仅退款, a cancelled one) is code 0, success FALSE, msg "无需获取轨迹", data {after_sale} only — a real answer ("no tracking
//     is needed"), not a failure: 4 of the account's 16 returns; the other 12 have a shipment;
//   * the indicator block takes dateType 1, 2, 3 (近1日, 近7日, 近30日 — the page's three), -1 (a time of day) and a custom range; 14, 90, 180 and 999 are a business error
//     (code -1, "服务异常"); no dateType at all is `ok` and has NO block. So only the page's three are sent;
//   * a `percent` indicator is a fraction of 1 (the page formats a fraction with the same formatter it uses for value / total), a `hour` one is hours.
//
// Personal data. A tracking event's text names the courier and their phone and the delivery address; the tracking's waybill number, the return phone and the package id are the
// buyer's and the shop's. None of them is in the default output (only the company, the times, the node ids and the city); --raw returns the answer whole, marked sensitive.

import { XhsError, usageError } from '../errors.mjs';
import { beijingTimeMs } from '../dates.mjs';
import { blockBody, blockQuery } from './datacenter.mjs';
import { filterEntry, settle } from '../filter-report.mjs';
import { AFTERSALE_APP, RETURN_STATUS, RETURN_TYPE, assertReturnsId } from './aftersales.mjs';

export { AFTERSALE_APP };
export const SERVICE_PATHS = Object.freeze({
    reasons: 'edith:/after-sales/returns/return-reasons/v1',
    statuses: 'edith:/after-sales/available_returns_status/list',
    standard: 'edith:/after-sales/merchant_data_abnormal_standard',
    diagnosis: 'edith:/after-sales/merchant_data_diagnosis',
});
export const trackingPath = (id) => `edith:/after-sale/tracking/${assertReturnsId(id)}/v2`;
/** What the platform answers, as a business "no", for a return that has no return shipment: HTTP 200, code 0, success false, these words (4 of the account's 16 returns). */
export const NO_TRACKING_MESSAGE = '无需获取轨迹';
export const NO_TRACKING_REFUSAL = Object.freeze({ message: NO_TRACKING_MESSAGE, code: 0, httpStatus: 200 });

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pick = (row, fields) => {
    const out = {};
    for (const k of fields) if (row && row[k] !== undefined) out[k] = row[k];
    return out;
};

// ═══════════ the dictionaries ═══════════

/** The page's request for the reasons (the parameter is ignored by the platform, see the header). */
export const reasonsQuery = () => ({ return_types: '1' });

/** The reason list: every entry has a numeric `value` (unique) and a `name`; the entries are returned as sent (a platform dictionary, no personal data). */
export function reasonList(data, name = 'the return-reason list') {
    if (!isObject(data) || !Array.isArray(data.reasons)) throw changed(`${name} answer has no reasons list; a missing list is not an empty dictionary`);
    const seen = new Set();
    data.reasons.forEach((r, i) => {
        if (!isObject(r) || !finite(r.value) || typeof r.name !== 'string' || r.name === '') throw changed(`${name}: entry ${i + 1} has no numeric value and a name`);
        if (seen.has(r.value)) throw changed(`${name}: the value ${r.value} is listed twice`);
        seen.add(r.value);
        if (r.return_types !== undefined && (!Array.isArray(r.return_types) || r.return_types.some((t) => !finite(t)))) throw changed(`${name}: entry ${r.value} has a return_types that is not a list of numbers`);
    });
    return data.reasons;
}

/**
 * The filters of one run, validated: a return type the page has (the platform's answer does not depend on it, so it is applied to the rows) and a name fragment.
 */
export function reasonFilters(o = {}) {
    const raw = o['return-type'];
    let returnType = null;
    if (raw !== undefined) {
        const v = String(Array.isArray(raw) ? raw[raw.length - 1] : raw).trim();
        if (!/^\d+$/.test(v) || !Object.hasOwn(RETURN_TYPE, Number(v))) throw usageError(`--return-type must be one of ${Object.entries(RETURN_TYPE).map(([k, n]) => `${k} ${n}`).join(', ')} (got "${v}")`);
        returnType = Number(v);
    }
    const nameRaw = o.name === undefined ? '' : String(Array.isArray(o.name) ? o.name[o.name.length - 1] : o.name).trim();
    if (o.name !== undefined && nameRaw === '') throw usageError('--name takes a fragment of a reason\'s name');
    return { returnType, name: nameRaw };
}

/**
 * The reasons that satisfy the filters, and the report. The platform does not filter, so this does: exactly, on every entry. A reason with no return_types (52 of the
 * 184) is offered for no type, so it is not in a type-filtered list — and it is counted, so nobody has to wonder.
 */
export function selectReasons(all, f) {
    const notes = [];
    let list = all;
    const entries = [];
    if (f.returnType !== null) {
        const e = filterEntry('return type', f.returnType, 'return_types of the reason includes it (applied here: the platform ignores the parameter)');
        const without = list.filter((r) => !Array.isArray(r.return_types));
        list = list.filter((r) => Array.isArray(r.return_types) && r.return_types.includes(f.returnType));
        e.rows_checked = list.length;
        entries.push(settle(e, list.length));
        if (without.length) notes.push(`${without.length} of ${all.length} reasons have no return_types (legacy entries): they are offered for no return type and are not in this list`);
    }
    if (f.name !== '') {
        const e = filterEntry('name', f.name, 'the name contains the fragment (applied here)');
        list = list.filter((r) => r.name.includes(f.name));
        e.rows_checked = list.length;
        entries.push(settle(e, list.length));
    }
    return { reasons: list, filtersChecked: entries, notes };
}

/** The reasons grouped by their `upper` (the group name the page shows), in the order first seen. */
export function reasonGroups(list) {
    const groups = new Map();
    for (const r of list) groups.set(typeof r.upper === 'string' ? r.upper : '', (groups.get(typeof r.upper === 'string' ? r.upper : '') ?? 0) + 1);
    return [...groups.entries()].map(([upper, count]) => ({ upper, count }));
}

/** The status dictionary: [{status, name}], statuses unique. */
export function statusList(data, name = 'the after-sales status list') {
    if (!Array.isArray(data)) throw changed(`${name} answer is not a list; nothing was returned`);
    const seen = new Set();
    return data.map((s, i) => {
        if (!isObject(s) || !finite(s.status) || typeof s.status_name !== 'string' || s.status_name === '') throw changed(`${name}: entry ${i + 1} has no numeric status and a status_name`);
        if (seen.has(s.status)) throw changed(`${name}: the status ${s.status} is listed twice`);
        seen.add(s.status);
        return { status: s.status, name: s.status_name };
    });
}

/** How the platform's dictionary and this tool's own table (the list page's enum) line up: what only one of them has. */
export function statusAgreement(table) {
    const platform = new Set(table.map((s) => s.status));
    const own = Object.keys(RETURN_STATUS).map(Number);
    return { onlyInPlatform: table.filter((s) => !own.includes(s.status)), onlyInTool: own.filter((c) => !platform.has(c)) };
}

// ═══════════ the tracking of a return package ═══════════

const EVENT_FIELDS = ['node_id', 'sub_node_id', 'node_desc', 'sub_node_desc', 'shipment_type'];

/**
 * Whose answer a tracking answer is — for EVERY answer, the "no tracking needed" one included: its `after_sale` must name the return that was asked (`returns_id`), and, when it
 * carries one, the package of the list row that was looked up. An answer that names another return, or none, is not this return's, whatever it says about tracking.
 * (All 16 real answers, 12 with a shipment and 4 without, name their return and its package.)
 */
export function trackingOwner(data, id, packageId, name = 'the return tracking') {
    const a = isObject(data) ? data.after_sale : undefined;
    if (!isObject(a) || typeof a.returns_id !== 'string' || a.returns_id === '') throw changed(`${name} answer names no return (no after_sale.returns_id): it cannot be told whose it is, so it is not taken as ${id}'s`);
    if (a.returns_id !== id) throw changed(`${name} is for ${a.returns_id}, not ${id}; the platform did not answer the order that was asked`);
    if (a.package_id !== undefined && a.package_id !== packageId) throw changed(`${name} of ${id} is for another package than the order's (its package_id differs from the list row's); it is not taken as this return's`);
    return a.returns_id;
}

/**
 * The tracking answer of a return that HAS a shipment → {company, status, events, problems}. Left out: the waybill number, the package id, the warehouse code, the event
 * text (it names the courier, their phone and the delivery address) and the `after_sale` object (the detail command covers it). Checks, each a `problem` when it fails
 * (not an error: the tracking is what the carrier said): the events are newest first, and the shipment's current_status is the newest event's `<node_id>_<sub_node_id>`.
 */
export function trackingOf(data, name = 'the return tracking') {
    if (!isObject(data) || !isObject(data.shipment)) throw changed(`${name} answer has no shipment object; a missing shipment is not "no tracking"`);
    const s = data.shipment;
    if (!Array.isArray(s.records)) throw changed(`${name}: the shipment has no records list; a missing list is not an empty one`);
    for (const k of ['express_company_code', 'express_company_name']) if (typeof s[k] !== 'string' || s[k] === '') throw changed(`${name}: the shipment has no ${k}`);
    // current_status_desc is an EMPTY string while the parcel is out for delivery (35_12; 运输中 and 已签收 carry their words): a string is required, its words are not
    if (typeof s.current_status_desc !== 'string') throw changed(`${name}: the shipment has no current_status_desc`);
    if (typeof s.current_status !== 'string') throw changed(`${name}: the shipment has no current_status`);
    const problems = [];
    const events = s.records.map((r, i) => {
        if (!isObject(r) || !finite(r.node_id) || !finite(r.sub_node_id)) throw changed(`${name}: record ${i + 1} has no numeric node_id and sub_node_id`);
        const at = typeof r.event_at === 'string' ? beijingTimeMs(r.event_at) : null;
        if (at === null) throw changed(`${name}: record ${i + 1} has no event_at that is a time`);
        return { at: r.event_at, atMs: at, city: isObject(r.location) && typeof r.location.city_name === 'string' ? r.location.city_name : null, ...pick(r, EVENT_FIELDS) };
    });
    events.forEach((e, i) => { if (i > 0 && e.atMs > events[i - 1].atMs) problems.push(`the events are not newest first (record ${i + 1} is later than record ${i})`); });
    if (events.length > 0) {
        const newest = `${events[0].node_id}_${events[0].sub_node_id}`;
        if (s.current_status !== newest) problems.push(`the shipment says current_status ${s.current_status} but its newest event is ${newest}`);
    }
    return {
        company: { code: s.express_company_code, name: s.express_company_name },
        currentStatus: s.current_status, currentStatusDesc: s.current_status_desc, newestEventDesc: events.length ? (events[0].sub_node_desc || events[0].node_desc || null) : null, shipmentType: s.shipment_type ?? null, isShipped: typeof s.is_shipped === 'boolean' ? s.is_shipped : null,
        updatedAt: typeof s.update_at === 'string' ? s.update_at : null,
        events: events.map(({ atMs, ...rest }) => rest), problems,
    };
}

export const TRACKING_UNITS = Object.freeze({
    time: 'Beijing time strings ("YYYY-MM-DD HH:mm:ss"), newest event first',
    hidden: 'the waybill number, the package id, the return phone, and each event\'s text (it names the courier, their phone and the delivery address) are not returned; --raw returns the answer whole',
    none: `a return with no return shipment is answered "${NO_TRACKING_MESSAGE}" (code 0, success false): reported as tracking null with the platform's words`,
});

// ═══════════ the service indicators ═══════════

/** The page's three periods (近1日, 近7日, 近30日); other dateTypes are a business error on this block. */
export const INDICATOR_DATES = Object.freeze({ last1: { dateType: 1, label: '近1日' }, last7: { dateType: 2, label: '近7日' }, last30: { dateType: 3, label: '近30日' } });
export const INDICATOR_BLOCK = 'afterSaleOverallV2';

export function indicatorPeriod(name = 'last30') {
    const key = String(Array.isArray(name) ? name[name.length - 1] : name);
    if (!Object.hasOwn(INDICATOR_DATES, key)) throw usageError(`--date must be one of ${Object.entries(INDICATOR_DATES).map(([k, v]) => `${k} (${v.label})`).join(', ')}; the block answers any other period with a server error`);
    return { name: key, ...INDICATOR_DATES[key] };
}
/** The gateway's body and query for the block, as the page sends them (filterMap holds only the dateType). */
export const indicatorBody = (period) => blockBody([{ blockKey: INDICATOR_BLOCK, filterMap: { dateType: period.dateType } }]);
export const indicatorQuery = () => blockQuery([{ blockKey: INDICATOR_BLOCK }]);

/**
 * The page's indicators (fulfillmentaftersaleark chunk 903, the metric table): key, the page's name, unit (count 次, percent, hour), the page's definition (tooltip) and, for a
 * rate or a duration, the keys of the peers' average (`peerAvg`, in the indicator's own unit) and of the shop's RANK among the peers (`peerRank` — the page's key; the platform's
 * label for the cell is 同行优秀). The rank is a fraction of 1 whose HIGHER value is the better standing: every one seen is in [0, 1] even for a duration, a shop with no
 * rejection has 0.9992 on 审核拒绝率, and the abnormal standard's `less_than_rank_rate` (0.2, 0.1) is what the page compares it with. That reading is inferred from those three
 * facts and the page's key name, not stated by the platform. The definitions are the page's own text.
 */
export const INDICATORS = Object.freeze([
    { key: 'sellerRejectReturnsTmlRtnCnt', name: '拒绝次数', unit: 'count', desc: '统计周期内，发生审核拒绝的审核次数。退货退款同一个售后单的审核拒绝和收货拒绝会各记1次' },
    { key: 'returnsPlatformInterfereTmlRtnCnt', name: '纠纷次数', unit: 'count', desc: '统计周期内，创建的纠纷工单对应售后单量' },
    { key: 'returnsRefundOverdueTmlRtnCnt', name: '逾期次数', unit: 'count', desc: '统计周期内，商家审核、收货、发货阶段超过逾期时间未及时处理的次数' },
    { key: 'sellerRejectReturnsTmlRtnRate', name: '审核拒绝率', unit: 'percent', peerAvg: 'sellerRejectReturnsFirstCategoryAvg', peerRank: 'sellerRejectReturnsFirstCategoryEx', desc: '统计周期内，发生审核拒绝的审核次数/审核总次数(包括售后助手、平台极速退款等自动审核)' },
    { key: 'returnAuditReceiveOverdueReturnsTmlRtnRate', name: '逾期率', unit: 'percent', peerAvg: 'returnAuditReceiveOverdueReturnsFirstCategoryAvg', peerRank: 'returnAuditReceiveOverdueReturnsFirstCategoryEx', desc: '统计周期内，商家审核或收货阶段超过逾期时间未及时处理售后单/售后单总数' },
    { key: 'returnRefundSellerOverdueRate', name: '退货退款逾期率', unit: 'percent', peerAvg: 'returnRefundAduitOverdueReturnsFirstCategoryAvg', peerRank: 'returnRefundAduitOverdueReturnsFirstCategoryEx', desc: '统计周期内，售后类型：退货退款， 退货退款售后商家审核或收货阶段超过逾期时间未及时处理售后单/售后单总数' },
    { key: 'justRefundAduitOverdueRate', name: '仅退款逾期率', unit: 'percent', peerAvg: 'justRefundAduitOverdueReturnsFirstCategoryAvg', peerRank: 'justRefundAduitOverdueReturnsFirstCategoryEx', desc: '统计周期内，售后类型：未发货仅退款、已发货仅退款， 仅退款申请商家超时未审核售后单/售后单总数' },
    { key: 'avgRefundReciveDuration', name: '退货退款自主完结时长', unit: 'hour', peerAvg: 'refundReceiveDurationFirstCategoryAvg', peerRank: 'refundReceiveDurationFirstCategoryEx', desc: '用户发起退货退款到售后结束（售后关闭/售后完成），其中需要商家处理的环节（售后单申请到商家审核时长 + 退回物流签收到确认收货时长）总时长/店铺退货退款售后单总数；日期：售后完结日期' },
    { key: 'avgRefundAuditDuration', name: '仅退款自主完结时长', unit: 'hour', peerAvg: 'refundAuditDurationFirstCategoryAvg', peerRank: 'refundAuditDurationFirstCategoryEx', desc: '用户发起仅退款申请后到售后结束（售后关闭/售后完成）的总时长/店铺仅退款售后单总数；日期：售后完结日期' },
]);

/**
 * The block (as src/commands/data-read.mjs `readBlocks` returns it: the answer's block flattened, the block asked for is guaranteed to be there) → the indicators the page shows
 * (value, change against the previous period, the peers' average and the shop's rank) and every other cell the row carries. A block has one row of cells; an indicator missing
 * from the row is `null` and listed, never 0. A `percent` or a rank outside [0, 1] is a problem (a rate of a total cannot exceed 1), reported, not thrown.
 */
export function indicatorReport(block, name = 'the after-sales indicators') {
    if (!isObject(block) || block.blockKey !== INDICATOR_BLOCK || !Array.isArray(block.rows)) throw changed(`${name}: what was read is not the ${INDICATOR_BLOCK} block`);
    if (block.rows.length > 1) throw changed(`${name}: the block has ${block.rows.length} rows; one was expected`);
    const row = block.rows[0] ?? null;
    const problems = [];
    const cell = (k) => (row && finite(row[k]) ? row[k] : null);
    const indicators = INDICATORS.map((d) => {
        const value = cell(d.key);
        const out = { key: d.key, name: d.name, unit: d.unit, value, ratio: row && finite(row[`${d.key}__ratio`]) ? row[`${d.key}__ratio`] : null };
        if (d.peerAvg) { out.peerAverage = cell(d.peerAvg); out.peerRank = cell(d.peerRank); }
        const inUnit = d.unit === 'percent' ? [out.value, out.peerAverage] : [];
        if ([...inUnit, out.peerRank].some((v) => v !== null && v !== undefined && (v < 0 || v > 1))) problems.push(`${d.name}: a rate or a rank outside [0, 1]`);
        return { ...out, definition: d.desc };
    });
    const missingKeys = row ? INDICATORS.flatMap((d) => [d.key, d.peerAvg, d.peerRank]).filter((k) => k && !finite(row[k])) : INDICATORS.map((d) => d.key);
    return { statisticsDate: block.statisticsDate, columns: block.columns, indicators, row, noData: row === null, missing: missingKeys, problems };
}

/** The abnormal standard: levels in the page's order (orange, red), thresholds numbers. */
export function abnormalStandard(data, name = 'the abnormal standard') {
    if (!isObject(data) || !Array.isArray(data.merchant_data_abnormal_standard_list)) throw changed(`${name} answer has no merchant_data_abnormal_standard_list; a missing list is not "no standard"`);
    return data.merchant_data_abnormal_standard_list.map((s, i) => {
        if (!isObject(s) || !finite(s.greater_than_base_level_rate) || !finite(s.less_than_rank_rate)) throw changed(`${name}: level ${i + 1} has no numeric greater_than_base_level_rate and less_than_rank_rate`);
        return { level: i + 1, greaterThanBaseLevelRate: s.greater_than_base_level_rate, lessThanRankRate: s.less_than_rank_rate };
    });
}

/**
 * The platform's diagnosis (the page shows each item's suggestions, rotating): the list must be there; the fields the page reads are shown (title, text, button, link),
 * and the KEY NAMES of the items are reported so the rest can be built when one exists. The account has none, so the item shape is from the page's code only.
 */
export function diagnosisOf(data, name = 'the diagnosis') {
    if (!isObject(data) || !Array.isArray(data.merchant_data_diagnosis_list)) throw changed(`${name} answer has no merchant_data_diagnosis_list; a missing list is not "no diagnosis"`);
    const keys = new Set();
    const items = data.merchant_data_diagnosis_list.map((d, i) => {
        if (!isObject(d)) throw changed(`${name}: item ${i + 1} is not an object`);
        for (const k of Object.keys(d)) keys.add(k);
        const suggestions = Array.isArray(d.suggestions) ? d.suggestions.filter(isObject).map((s) => ({ title: s.diagnosisTitle ?? s.diagnosis_title ?? null, text: s.suggestions ?? null, buttonText: s.buttonText ?? s.button_text ?? null, link: s.link ?? null })) : null;
        return { suggestions };
    });
    return { total: items.length, items, itemKeys: [...keys].sort() };
}

export const INDICATOR_UNITS = Object.freeze({
    percent: 'a fraction of 1 (the page formats a fraction with the same formatter it uses for value / total)',
    peerRank: 'the shop\'s rank among its peers, a fraction of 1, higher is better (inferred: the page\'s key, every value in [0, 1], the standard\'s less_than_rank_rate); the platform labels the cell 同行优秀',
    hour: 'hours',
    count: 'times (次)',
    period: 'the page\'s three: last1 (近1日), last7 (近7日), last30 (近30日); the compared period is the same length before',
    standard: 'the thresholds the page colours an indicator by, level 1 (orange) and level 2 (red): at or above the peers\' base level × greater_than_base_level_rate, or ranked below less_than_rank_rate (the page\'s getProgressColor; not tested here)',
});
