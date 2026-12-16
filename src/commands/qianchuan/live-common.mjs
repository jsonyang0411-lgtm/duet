// What the 千川 推直播间 (全域推广 · marGoal 2, QC-03) commands share: the plan TABLE's own list request for its live view, the contract of the answer's
// rows, the availability read the table makes before it lists, and the row's operation flags. Not a command: it exports no `run`.
//
// EVIDENCE GRADE: B — built from the front-end code of the plan-table app (bundle store qianchuan, `qc/uni-pmc`, gfversion 1.0.1.1169, read 2026-09-30), plus two
// captured answers that fix names and enumerations: the dataset configuration of the live list (`getUserConfAndDataSet` for the module uniPromLiveAdList, captured
// on the 全域推广 page) and the has-delivery answer. NO live TABLE request or non-empty live answer has been captured (the captured account sent no live table request at
// all: see below), so every live-specific field of a row is read from the page's code, not from a wire capture; the row's BASE fields are the ones the captured product
// rows carry, because the table asks the same endpoint and reads the same row type. What IS on the wire for a live plan list is the request of the 播前 widget above the
// table (index~159 module 313244, the nested `UseNewChain` form: `Params.AdFilter.MarGoal 2`, `AdlabScene 0`, `SmartBidType 0`, `SophonxDataSetKey "site_promotion_list"`,
// `Metrics ["stat_cost"]`, ListAdsModules [24, 7, 36, 37, 47, 46] — six numbers as captured, none of them 254; captured twice, both answered with no rows): the platform accepted a live query on this endpoint with
// this dataset key, and its empty answer carries the same keys as a product answer (`adInfos: []`, `adRoomInfoMap: {}`, `pagination` without `totalNum` because that
// request asks no TotalNum module). What is not seen is said in the help and in the handoff.
//
// THE REQUEST. The table's parameters are computed in `tr` (uni-pmc index~39.697ffb4c.js, module 107170, @72739) and completed by the list loader (index~160.46a67148.js,
// module 825819 `b` @36840): a flat POST body on the same endpoint the 推商品 views use,
//   POST /ad/api/pmc/v1/uni-promotion/ad/list-required?aavid&gfversion
//   { mar_goal: 2, dataSetKey, page, page_size, order_by_type, order_by_field, start_time, end_time, smartBidType, adlabScene: 0,
//     [search_keyword, search_type]  [ad_status_filter_type], metrics, listModules, needRequestOptional, DiscardTotalNum }
// (in the page's key order: `tr` builds everything up to the search and status keys, the loader then takes `metrics` out and puts it back right before listModules; the captured
// 推商品 request of the same table has the same order.)
// with, for 推直播间 only: `Object.assign(n, T(a))` (index~161.faf99eb4.js @66449, module 870436 `T`): `search_keyword` with `search_type` (4 when the
// search box is set to the 抖音号, else 1) when the box has text, and `ad_status_filter_type` only when it is not 0. The 推商品 branch alone adds `uniPromShopView`,
// `ad_cost_status` and the create-date range; the live branch has none of them. The request layer adds `_origin_ajax_: 1` and the body's `aavid` for this URL
// (index~162.7d74bb51.js @46032: the URL is on its origin-ajax list), which is why the body of the list carries an aavid and the plan-table WRITES do not.
//   - dataSetKey "site_promotion_list": the `DataSetInfo.Identifier` of the live module in the captured configuration answer; the same key the page's own single-plan
//     lookup uses for any marGoal (index~153.b3221610.js @9059 `c`: mar_goal e.marGoal, search_keyword e.adId, search_type 1).
//   - metrics: the page sends the selected columns of that module and, for each, its `basic_metric` (index~160 `y` @34851), then appends `stat_cost_for_roi2` if it
//     is missing. The captured configuration lists 17 selected columns, all default ones; their `basic_metric` values are `<name>_primary` except for `stat_cost`
//     (→ `stat_cost_for_roi2_primary`). LIVE_METRICS below is exactly that list. It decides which columns of `adStatsMap` come back: `uni-live-campaigns` projects
//     the 5 core overall / basic (`*Primary`) metrics from `adStatsMap` into `row.stats` by default (`--raw` keeps the full untouched `adStats` entry).
//   - listModules `p(e)` (index~160 @32492): [AdStats 10, LimitStatus 4, UniPromDisableReason 20, Roi2BrotherAdInfo 25, TotalNum 254, Roi2BrotherAdInfo 25] and, for 推直播间,
//     UserInfo 7 (the 抖音号 and the room). The enumeration is the front end's ListAdsModule (index~142.36946386.js @53063). The 推商品 view's captured request carries the
//     same first six numbers in the same order, which is the check that the enumeration is read right.
//   - needRequestOptional: the table sets true and follows with list-optional (more columns: diagnosis tags, suggestions). This command asks no list-optional (its projection
//     needs nothing from it and the endpoint answers an empty 200 without the page signature, so it would not exist over HTTP), so it sends false, the value the page's own
//     single-plan lookup sends when it does not follow up (index~153 @9059).
//   - order: `create_time` newest first (the 推商品 table's captured default: order_by_type 2). The live table's own default sort is not read from code.
//
// WHY THE PAGE OFTEN SENDS NOTHING. The table does not send this request when the platform says the account has no delivery in the view: `tt` (index~39 @72031) is true
// when the goal is not 推商品 and `hasLiveTc` (控成本) or `hasLiveNobid` (放量) is false, and then `tu` clears the table and returns (@73958). Those flags come from
// GET /ad/api/pmc/agw/uni/get-uni-prom-has-pc-delivery (index~161 @10981; captured: data.results[{ adlabScene, marGoal, smartBidType, hasPcDelivery }], the page asks it twice,
// the second time with AdlabScene=1 for the 乘方 / overall scene). That is why earlier captures never held a live list request. This command reads the same answer for
// information and does NOT let it decide: whether `hasPcDelivery` counts only plans that are delivering right now is not known, so the list is always asked, and the
// availability is printed beside it.
//
// THE ROW (a plan, one per 抖音号): the base fields of a captured product row (id, budget, startTime, endTime, modifyTime, createTime, orderId, deliverySeconds,
// dailyDeliverySeconds, hasTommorrowLivePlan, isLivePlanAccurateYesterday, name, marGoal, smartBidType, budgetMode, adDeliveryType, adDeliveryName, adOptType,
// deepExternalAction, qcpxMode, operation, budgetModeView, frozenReasonType, adlabScene …) and, from the maps of the answer, `adRoomInfoMap[id][0]` — the table's
// `roomInfo` (index~160 module 825819 `g`: `{ ...anchor, roomId: entry.id, roomStatus: entry.roomStatus }`; the name cell reads `roomInfo.uniqueId`, `.name`,
// `.smallAvatar`). The table's first column for a live row is that 抖音号 (index~158 @5341: title "抖音号" for marGoal 2), not a plan name.
// `operation` is where the table takes its per-row permissions from (see operationsOf in campaign-detail.mjs): optStatusOperation (the switch), budgetEditOperation,
// roi2GoalOperation, dailyDeliverySecondsOperation, editOperation, transferOperation …; every one of them is a boolean or an object with a boolean flag and a `msg`.
//
// Units and enumerations: budget is 1/100000 yuan (the table's budget cell shows `budget / 1e5` 元, index~31.06859b53.js @73124, for every kind of plan);
// dailyDeliverySeconds is seconds (the cell shows hours = seconds / 3600 and writes 3600 × hours, index~37.c33bfa16.js @4988); roomStatus is the front end's RoomStatus
// (Unknown 0, Prepare 1, Living 2, Pause 3, Finish 4, All 10; index~101.244f3338.js @35027); the status filter is AdStatusFilterType (below). Times are Unix seconds, shown
// in Beijing time. What no capture shows: a live row, a live answer's maps, the platform's answer for a status filter, for a search or for a page beyond the last.

import { DyError } from '../../errors.mjs';
import { beijingDate, objectField, readJson, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { SMART_BID_TYPES, operationsOf } from './campaign-detail.mjs';
import { accountGet, accountQuery, enumName, mismatch, planRow } from './common.mjs';
import { MAR_GOAL_LIVE } from './plan-state.mjs';

export { MAR_GOAL_LIVE };

export const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const HAS_PC_DELIVERY_PATH = '/ad/api/pmc/agw/uni/get-uni-prom-has-pc-delivery';
export const LIVE_DATASET_KEY = 'site_promotion_list';

/** The two bid modes of a live view, as the table's `smartBidType` filter spells them (CUSTOM 0 控成本, NO_BID 7 放量). */
export const BID_VIEWS = Object.freeze({
    custom: Object.freeze({ label: '控成本投放', smartBidType: 0 }),
    nobid: Object.freeze({ label: '放量投放', smartBidType: 7 }),
});
export const NO_BID = 7;

/** The list modules of a live table request (see the header): AdStats, LimitStatus, UniPromDisableReason, Roi2BrotherAdInfo, TotalNum, Roi2BrotherAdInfo, UserInfo. */
export const LIVE_LIST_MODULES = Object.freeze([10, 4, 20, 25, 254, 25, 7]);

/** The live module's 17 selected columns and each one's basic_metric, from the captured configuration (all default columns). */
const SELECTED = Object.freeze([
    ['stat_cost', 'stat_cost_for_roi2_primary'],
    ['total_prepay_and_pay_order_roi2', 'total_prepay_and_pay_order_roi2_primary'],
    ['total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_include_coupon_for_roi2_primary'],
    ['total_pay_order_count_for_roi2', 'total_pay_order_count_for_roi2_primary'],
    ['total_cost_per_pay_order_for_roi2', 'total_cost_per_pay_order_for_roi2_primary'],
    ['total_pay_order_gmv_for_roi2', 'total_pay_order_gmv_for_roi2_primary'],
    ['total_ecom_platform_subsidy_amount_for_roi2', 'total_ecom_platform_subsidy_amount_for_roi2_primary'],
    ['stat_cost_for_overall_roi2', 'stat_cost_for_overall_roi2_primary'],
    ['total_prepay_and_pay_settle_overall_roi2_1h', 'total_prepay_and_pay_settle_overall_roi2_1h_primary'],
    ['total_cost_per_pay_order_settle_for_overall_roi2_1h', 'total_cost_per_pay_order_settle_for_overall_roi2_1h_primary'],
    ['total_prepay_and_pay_settle_roi2_1h', 'total_prepay_and_pay_settle_roi2_1h_primary'],
    ['total_order_settle_amount_for_roi2_1h', 'total_order_settle_amount_for_roi2_1h_primary'],
    ['total_order_settle_count_for_roi2_1h', 'total_order_settle_count_for_roi2_1h_primary'],
    ['total_cost_per_pay_order_settle_for_roi2_1h', 'total_cost_per_pay_order_settle_for_roi2_1h_primary'],
    ['total_order_real_settle_amount_for_roi2_1h', 'total_order_real_settle_amount_for_roi2_1h_primary'],
    ['total_order_settle_amount_rate_for_roi2_1h', 'total_order_settle_amount_rate_for_roi2_1h_primary'],
    ['total_refund_order_gmv_for_roi2_1h_rate', 'total_refund_order_gmv_for_roi2_1h_rate_primary'],
]);
/** What the page's `y()` builds from them: each column, then its basic_metric, then `stat_cost_for_roi2` (added when it is not in the list). */
export const LIVE_METRICS = Object.freeze([...SELECTED.flat(), 'stat_cost_for_roi2']);

/** The status filter values (`ad_status_filter_type`, the front end's AdStatusFilterType: the three copies of the enum in the plan-table app agree wherever they have a code; 23-25 exist in the two newer copies, 26-29 in one only and are not offered). */
export const STATUS_FILTERS = Object.freeze({
    all: 0, deleted: 1, audit: 2, 'time-done': 3, disable: 4, 'campaign-disable': 5, 'time-no-reach': 6, 'campaign-offline-budget': 7, 'offline-balance': 10,
    'offline-budget': 11, 'delivery-ok': 13, 'no-schedule': 14, reaudit: 15, 'offline-audit': 16, enable: 18, 'external-url-disable': 19, 'live-room-off': 20,
    frozen: 21, 'advertiser-offline-budget': 22, 'system-disable': 23, 'quota-disable': 24, 'uni-prom-disable': 25, 'all-including-deleted': 30,
});

/** The search box's two kinds as the table sends them (`T`: 4 for the 抖音号, anything else 1): search_type 1 is the plan (the page's own single-plan lookup uses it with the plan id). */
export const SEARCH_TYPES = Object.freeze({ ad: 1, aweme: 4 });

/** The front end's RoomStatus (index~101.244f3338.js @35027). */
export const ROOM_STATUS = Object.freeze({ 0: 'Unknown', 1: 'Prepare', 2: 'Living', 3: 'Pause', 4: 'Finish', 10: 'All' });

/**
 * The body of one live list request: the table's parameters in the order the page builds them (index~39 `tr`, then the loader's `metrics, listModules, needRequestOptional,
 * DiscardTotalNum`: the captured 推商品 request of the same table has `metrics` exactly there, after the filter keys and before `listModules`), with the request layer's
 * `_origin_ajax_` first and `aavid` last as every captured list body carries them.
 * @param {object} p
 * @param {string} p.aavid
 * @param {number} p.smartBidType  0 (控成本) or 7 (放量)
 * @param {string} p.start  YYYY-MM-DD (Beijing)
 * @param {string} p.end
 * @param {number} p.page
 * @param {number} p.pageSize
 * @param {string} [p.search]        the search box's text
 * @param {number} [p.searchType]    SEARCH_TYPES.ad | SEARCH_TYPES.aweme
 * @param {number} [p.statusFilter]  a value of STATUS_FILTERS; 0 (or none) sends no key, as the page does
 */
export function liveBody({ aavid, smartBidType, start, end, page, pageSize, search, searchType = SEARCH_TYPES.ad, statusFilter = 0 }) {
    if (!Object.values(BID_VIEWS).some((v) => v.smartBidType === smartBidType)) throw new TypeError('liveBody: smartBidType must be 0 (控成本) or 7 (放量)');
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw new TypeError('liveBody: page and pageSize are whole numbers of 1 or more');
    if (!Object.values(SEARCH_TYPES).includes(searchType)) throw new TypeError('liveBody: searchType is 1 or 4');
    if (!Object.values(STATUS_FILTERS).includes(statusFilter)) throw new TypeError('liveBody: statusFilter is not a value the table sends');
    // The order is the page's: `tr`'s params (mar_goal … adlabScene, then the live branch's search and status), then the loader's `metrics, listModules, needRequestOptional,
    // DiscardTotalNum` — `metrics` is taken out of the `tr` params there and put back right before listModules (index~160 @36840) — and the request layer's keys around them.
    return {
        _origin_ajax_: 1,
        mar_goal: MAR_GOAL_LIVE, dataSetKey: LIVE_DATASET_KEY, page, page_size: pageSize,
        order_by_type: 2, order_by_field: 'create_time',
        start_time: `${start} 00:00:00`, end_time: `${end} 23:59:59`,
        smartBidType, adlabScene: 0,
        ...(typeof search === 'string' && search !== '' ? { search_keyword: search, search_type: searchType } : {}),
        ...(statusFilter !== 0 ? { ad_status_filter_type: statusFilter } : {}),
        metrics: [...LIVE_METRICS], listModules: [...LIVE_LIST_MODULES], needRequestOptional: false, DiscardTotalNum: true, aavid,
    };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : typeof v === 'string' ? `text ${JSON.stringify(v.length > 30 ? `${v.slice(0, 30)}…` : v)}` : `a ${typeof v}`);
const isDigits = (v) => typeof v === 'string' && /^\d+$/.test(v);

/** A field every row must carry, of one seen type: SCHEMA_MISMATCH when it is missing or of another type. */
function need(ad, at, field, ok, expected, what) {
    if (!ok(ad[field])) throw mismatch(what, `${at}: "${field}" is ${kindOf(ad[field])}, not ${expected}`);
    return ad[field];
}

/**
 * An id-like DISPLAY field that may be absent (null) but, when present, is text or a safe whole number: never coerced. The empty text is "no id" (null), like an absent one: a
 * 抖音号 with no unique id set, or a room that is not open yet, may carry "" — the page reads these fields unvalidated (lodash `get` of `[0].anchor`, `.roomStatus`, `.id`), so
 * one such row must not hide every other plan behind an error. Another type (an object, a list, a boolean, a number above 2^53) is still SCHEMA_MISMATCH.
 */
function idOrNull(obj, field, at, what) {
    const v = obj?.[field];
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'string') return v;
    if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
    throw mismatch(what, `${at}: "${field}" is ${kindOf(v)}, not an id`);
}

const textOrNull = (obj, field, at, what) => {
    const v = obj?.[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw mismatch(what, `${at}: "${field}" is ${kindOf(v)}, not text`);
    return v;
};

/**
 * The 抖音号 and the room of one row, from `adRoomInfoMap[id]`. A row with no entry (or an empty list) has none: null, not an error — the map is keyed by plan and
 * a plan whose 抖音号 was unbound has nothing to show. An entry that is not a list, a first element that is not an object, or an anchor that is present and not an object
 * is SCHEMA_MISMATCH (the page reads `[0].anchor`, `[0].roomStatus`, `[0].id`); so is an id of another type than text or a whole number. An id that is the empty text ("" for a
 * 抖音号 with no unique id, for a room not open yet) is none (null): see idOrNull.
 */
export function roomOf(rooms, id, what) {
    if (!Object.hasOwn(rooms, id)) return { aweme: null, room: null };
    const entry = rooms[id];
    const at = `adRoomInfoMap[${id}]`;
    if (!Array.isArray(entry)) throw mismatch(what, `${at} is ${kindOf(entry)}, not a list`);
    if (entry.length === 0) return { aweme: null, room: null };
    const first = entry[0];
    if (!isObject(first)) throw mismatch(what, `${at}[0] is ${kindOf(first)}, not an object`);
    const anchor = first.anchor;
    if (anchor !== undefined && anchor !== null && !isObject(anchor)) throw mismatch(what, `${at}[0].anchor is ${kindOf(anchor)}, not an object`);
    const status = first.roomStatus;
    if (status !== undefined && status !== null && (typeof status !== 'number' || !Number.isSafeInteger(status))) throw mismatch(what, `${at}[0].roomStatus is ${kindOf(status)}, not an integer`);
    return {
        aweme: anchor ? { id: idOrNull(anchor, 'id', `${at}[0].anchor`, what), uniqueId: idOrNull(anchor, 'uniqueId', `${at}[0].anchor`, what), name: textOrNull(anchor, 'name', `${at}[0].anchor`, what) } : null,
        room: { id: idOrNull(first, 'id', `${at}[0]`, what), status: status ?? null, statusName: status === undefined || status === null ? null : enumName(ROOM_STATUS, status) },
    };
}

/**
 * One list answer of the live view, checked against the contract above: `data` an object with `adInfos` (a list of rows), `pagination.totalNum` (a count, required: the
 * TotalNum module is asked), `adRoomInfoMap` (an object; every captured list answer carried it, empty for a plan with no room). Each row must carry a string-of-digits id, the
 * asked marGoal (2) and smartBidType, integers for the switch and the delivery state, a budget of digits, a name and an `operation` object; the live-only fields
 * (`dailyDeliverySeconds` digits, `hasTommorrowLivePlan` / `isLivePlanAccurateYesterday` booleans, `ecpRoi2Goal` number or decimal text) may be absent and, when present,
 * must be of that type. More rows on a page than the answer's own total is a contradiction (SCHEMA_MISMATCH), never trimmed — unless the caller says `totalMayLag: true`:
 * the plan tables of 千川 were seen with a total that lags after a write (paging.mjs rule 5), so a LISTING hands such a page to readList with the total as sent, which keeps the rows and
 * reports the read as not complete (`totalExceeded`). The one-plan reads (heat-common, plan-live-videos) do not say it and keep the refusal.
 * @returns {{ rows: {ad: object, room: object, roomRaw: *, stats: *}[], total: number, moduleErrors: object|null }}
 */
export function livePage(json, what, { smartBidType, totalMayLag = false }) {
    const data = objectField(json, 'data', what);
    const ads = rowsField(data, 'adInfos', what, { id: 'id' });
    const pagination = objectField(data, 'pagination', what);
    const total = totalField(pagination, 'totalNum', what, { required: true });
    const rooms = objectField(data, 'adRoomInfoMap', what);
    const stats = data.adStatsMap;
    if (stats !== undefined && stats !== null && !isObject(stats)) throw mismatch(what, `"adStatsMap" is ${kindOf(stats)}, not an object`);
    if (!totalMayLag && ads.length > total) throw mismatch(what, `the page holds ${ads.length} rows but the answer's own total is ${total}`);
    const moduleErrors = isObject(data.moduleErrors) && Object.keys(data.moduleErrors).length ? data.moduleErrors : null;
    const rows = ads.map((ad, i) => {
        const at = `row ${i}`;
        if (!isObject(ad)) throw mismatch(what, `${at} is ${kindOf(ad)}, not an object`);
        if (!isDigits(ad.id)) throw mismatch(what, `${at}: "id" is ${kindOf(ad.id)}, not a string of digits`);
        const marGoal = need(ad, at, 'marGoal', (v) => Number.isSafeInteger(v), 'an integer', what);
        if (marGoal !== MAR_GOAL_LIVE) throw mismatch(what, `${at}: marGoal ${marGoal}, but this listing asked for 推直播间 (2)`);
        const bid = need(ad, at, 'smartBidType', (v) => Number.isSafeInteger(v), 'an integer', what);
        if (bid !== smartBidType) throw mismatch(what, `${at}: smartBidType ${bid}, but this listing asked for ${smartBidType}`);
        need(ad, at, 'adOptType', (v) => Number.isSafeInteger(v), 'an integer', what);
        need(ad, at, 'adDeliveryType', (v) => Number.isSafeInteger(v), 'an integer', what);
        need(ad, at, 'budget', isDigits, 'a string of digits', what);
        need(ad, at, 'budgetMode', (v) => Number.isSafeInteger(v), 'an integer', what);
        need(ad, at, 'name', (v) => typeof v === 'string', 'text', what);
        need(ad, at, 'operation', isObject, 'an object', what);
        if (ad.dailyDeliverySeconds !== undefined && ad.dailyDeliverySeconds !== null && !isDigits(ad.dailyDeliverySeconds)) throw mismatch(what, `${at}: "dailyDeliverySeconds" is ${kindOf(ad.dailyDeliverySeconds)}, not a string of digits`);
        for (const flag of ['hasTommorrowLivePlan', 'isLivePlanAccurateYesterday']) {
            if (ad[flag] !== undefined && ad[flag] !== null && typeof ad[flag] !== 'boolean') throw mismatch(what, `${at}: "${flag}" is ${kindOf(ad[flag])}, not true/false`);
        }
        const goal = ad.ecpRoi2Goal;
        if (goal !== undefined && goal !== null && typeof goal !== 'number' && !(typeof goal === 'string' && /^\d+(\.\d+)?$/.test(goal))) throw mismatch(what, `${at}: "ecpRoi2Goal" is ${kindOf(goal)}, not a number`);
        return {
            ad, room: roomOf(rooms, ad.id, what), roomRaw: Object.hasOwn(rooms, ad.id) ? rooms[ad.id] : null,
            stats: stats && Object.hasOwn(stats, ad.id) ? stats[ad.id] : null,
        };
    });
    return { rows, total, moduleErrors };
}

/** Whole hours from seconds as canonical text when it is a whole number of half hours (`6`, `6.5`), else null. */
export function hoursText(seconds) {
    if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds % 1800 !== 0) return null;
    const half = seconds / 1800;
    return half % 2 === 0 ? String(half / 2) : `${Math.floor(half / 2)}.5`;
}

/** The projection of one row: the table's plan columns (planRow) without the goods a live plan has none of, and what only a live row has. */
export function liveRow({ ad, room }, what = '推直播间计划') {
    const { products, ...plan } = planRow({ ...ad, goods: null }, undefined);
    const seconds = ad.dailyDeliverySeconds === undefined || ad.dailyDeliverySeconds === null ? null : Number(ad.dailyDeliverySeconds);
    if (seconds !== null && !Number.isSafeInteger(seconds)) throw mismatch(what, `"dailyDeliverySeconds" (${ad.dailyDeliverySeconds}) is not a count this tool can hold exactly`);
    return {
        ...plan,
        smartBidTypeName: enumName(SMART_BID_TYPES, ad.smartBidType),
        aweme: room.aweme,
        room: room.room,
        dailyDeliverySeconds: seconds,
        dailyDeliveryHours: seconds === null ? null : hoursText(seconds),
        livePlan: {
            hasTomorrowPlan: typeof ad.hasTommorrowLivePlan === 'boolean' ? ad.hasTommorrowLivePlan : null,
            accurateYesterday: typeof ad.isLivePlanAccurateYesterday === 'boolean' ? ad.isLivePlanAccurateYesterday : null,
        },
        operations: operationsOf(ad.operation, what),
    };
}

/** The raw row of `--raw`: the plan as sent and its entry of each map, untouched. */
export const rawLiveRow = ({ ad, roomRaw, stats }) => ({ ad, adRoomInfo: roomRaw, adStats: stats });

// ---------------------------------------------------------------------------------------------------------------------------------------
// The availability the table reads before it lists

/**
 * One has-delivery answer (`data.results`, captured: four entries, marGoal 1 / 2 × smartBidType 0 / 7): every entry needs an integer marGoal and smartBidType and a true / false
 * hasPcDelivery (each seen in every entry); adlabScene is null or an integer. Anything else is SCHEMA_MISMATCH.
 * @returns {{ adlabScene: number|null, marGoal: number, smartBidType: number, hasPcDelivery: boolean }[]}
 */
export function hasDeliveryResults(json, what) {
    const data = objectField(json, 'data', what);
    const results = rowsField(data, 'results', what);
    return results.map((r, i) => {
        if (!isObject(r)) throw mismatch(what, `results[${i}] is ${kindOf(r)}, not an object`);
        for (const f of ['marGoal', 'smartBidType']) {
            if (!Number.isSafeInteger(r[f])) throw mismatch(what, `results[${i}]: "${f}" is ${kindOf(r[f])}, not an integer`);
        }
        if (typeof r.hasPcDelivery !== 'boolean') throw mismatch(what, `results[${i}]: "hasPcDelivery" is ${kindOf(r.hasPcDelivery)}, not true/false`);
        const scene = r.adlabScene;
        if (scene !== undefined && scene !== null && !Number.isSafeInteger(scene)) throw mismatch(what, `results[${i}]: "adlabScene" is ${kindOf(scene)}, not an integer or null`);
        return { adlabScene: scene ?? null, marGoal: r.marGoal, smartBidType: r.smartBidType, hasPcDelivery: r.hasPcDelivery };
    });
}

/**
 * What the table's own decisions read from the two answers (index~161 @10981): the default scene's `hasLiveTc` / `hasLiveNobid` (the entry of marGoal 2 with that smartBidType;
 * null when the answer has none) and the overall scene's "any live delivery" (`some` over the entries of adlabScene 1 and marGoal 2; null when it has none of them).
 */
export function availabilityOf(defaultResults, overallResults) {
    const flag = (list, smartBidType) => {
        const hit = list.find((e) => e.marGoal === MAR_GOAL_LIVE && e.smartBidType === smartBidType);
        return hit ? hit.hasPcDelivery : null;
    };
    const overall = overallResults.filter((e) => e.adlabScene === 1 && e.marGoal === MAR_GOAL_LIVE);
    return {
        defaultScene: { custom: flag(defaultResults.filter((e) => e.adlabScene !== 1), BID_VIEWS.custom.smartBidType), nobid: flag(defaultResults.filter((e) => e.adlabScene !== 1), BID_VIEWS.nobid.smartBidType) },
        overallScene: { liveDelivery: overall.length === 0 ? null : overall.some((e) => e.hasPcDelivery) },
    };
}

/** What the platform can say to an availability read without stopping the listing: a business refusal, an answer of another shape (an empty 200 included), an HTTP error status (a 5xx, a bare 4xx). */
const AVAILABILITY_KEPT = Object.freeze(['PLATFORM_ERROR', 'SCHEMA_MISMATCH', 'HTTP_STATUS']);

/**
 * Both has-delivery reads (the page asks them together: without a parameter, then with AdlabScene=1). What the platform says against the read — a business refusal, an answer of
 * another shape, an HTTP error status such as a 5xx (AVAILABILITY_KEPT) — is kept as `error` (the listing goes on: the availability is information, not a gate, and the list does
 * not depend on this endpoint); losing the page or the connection (NO_ANSWER …), a wall (76) or a login problem (77) is thrown, as for any read.
 */
export async function readAvailability(t, account) {
    const site = SITES.qianchuan;
    const what = '推直播间投放情况（get-uni-prom-has-pc-delivery）';
    try {
        const first = hasDeliveryResults(await readJson(t, site, accountGet(site, account, HAS_PC_DELIVERY_PATH), { what }), what);
        const second = hasDeliveryResults(await readJson(t, site, accountGet(site, account, HAS_PC_DELIVERY_PATH, { AdlabScene: '1' }), { what: `${what} AdlabScene=1` }), `${what} AdlabScene=1`);
        return { ...availabilityOf(first, second), error: null };
    } catch (err) {
        if (err instanceof DyError && AVAILABILITY_KEPT.includes(err.code)) return { defaultScene: null, overallScene: null, error: err.message };
        throw err;
    }
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// One live plan by its id, the way the table's own search box finds it

/**
 * The row of ONE live plan, found with the table's own search (search_keyword = the plan id, search_type 1 — the same request the page's single-plan lookup sends,
 * index~153.b3221610.js @9059, and the request a typed id in the table's search box makes) in the view of the plan's bid mode. `smartBidType` is the plan's own (0 or 7:
 * the detail's `smartBidType`); the list is filtered by it. Returns the checked row (`{ ad, room, roomRaw, stats }`, as livePage builds it) or null when the search answered
 * no row with exactly this id (a search may match other plans: only the row whose id is the plan's counts; the plan may be deleted — the default status filter leaves deleted plans
 * out — or in the other view). Two rows with the id are SCHEMA_MISMATCH. One POST; throws a DyError for anything the answer or the transport did wrong. This is the row read
 * that carries `dailyDeliverySeconds` and the row-level `operation` flags (the detail request does not carry the daily hours of a live plan in any capture).
 */
export async function readLiveRowById(t, account, adId, { smartBidType, day = beijingDate(0) } = {}) {
    if (typeof adId !== 'string' || !/^[1-9]\d{0,31}$/.test(adId)) throw new TypeError('readLiveRowById: adId must be a plan id (digits)');
    const site = SITES.qianchuan;
    const what = `推直播间计划 ${adId}`;
    const request = buildRequest({
        site, path: LIST_PATH, method: 'POST', query: accountQuery(account),
        body: liveBody({ aavid: account.aavid, smartBidType, start: day, end: day, page: 1, pageSize: 10, search: adId, searchType: SEARCH_TYPES.ad }),
    });
    const page = livePage(await readJson(t, site, request, { what }), what, { smartBidType });
    const hits = page.rows.filter((row) => row.ad.id === adId);
    if (hits.length > 1) throw mismatch(what, `the search answered ${hits.length} rows carrying this plan's id`);
    return hits[0] ?? null;
}
