// 发货管理 and 发货异常 (fulfillmentorderark): the shipping workbench of the online-send page and the abnormal-order page — request builders, answer parsers,
// row shapes and row checks. Pure — no browser, no network. Read only: nothing is shipped, printed, marked, merged, declared or exported (the pages' own
// write and print calls are not built and are not in the read guard's registry; POST pickup/estimateminfee, a fee estimate for a pickup order, is not read).
//
// Both pages are the order list component of the order frontend, asked with a different SCENE (`requst_from` — the platform's spelling): the ORDER MANAGEMENT
// page sends none and gets every order, the online-send tab of 发货管理 sends 20, its self-contact tab 21 and the abnormal page (发货异常) 15. On the checked
// account that is every order, none, none and the one order that has abnormal records — the scene is a filter the caller does not see. Requests as captured 2026-09-29 (pages
// app-order/partner/dispatching → app-fulfillment-order/order/shipping/online-send, …/self-contact, and app-order/abnormal/order/package):
//
//   发货管理  POST fulfillment/order/count {scene: 2}                → {waiting_count, near_expire_count, overdue_count}   (every tab's header)
//     tabs    POST fulfillment/order/count {scene: 3, order_start_time, order_end_time}                                        (自行联系 only)
//             POST fulfillment/order/page {page_no, page_size, requst_from: 20 | 21, sort_by, allow_es_fallback, time_range_list}   → {packages, total}
//             POST fulfillment/merge/page {request_from: 20 | 21, page_no, page_size}   → {merge_orders, total}          (合并订单)
//             GET  fulfillment/priority/stats?order_start_time&order_end_time      → {priority_shipping_count, estimated_refund_amount_fen, actual_loss_amount_fen}
//             POST pickup/order/list {page_no, page_size, delivery_start_time, delivery_end_time}                    (上门取件, 在线发货 tab only)
//             GET  pickup/effect_discount/list?biz_type=SELLER_DELIVERY            → {pickup_discount_activity_info_list}
//   发货异常  POST fulfillment/order_stats {conditions: [5]}           → {data: [5 numbers]}   the page's five cards
//             POST fulfillment/order/page {abnormal_type_list, abnormal_status_list, logistics_in_list, …, requst_from: 15}
//
// The other two tabs of 发货管理 (面单发货, 手动发货) list WORK ORDERS instead (POST fulfillment/workorder/list, …/mergeable_list): the account has none, so the
// answer carries no list and its row shape is unknown — they are not read (see docs/VALIDATION.md §二十六).
//
// What the platform does that a caller must not be fooled by (each read with the guarded probe; the account has ONE order with abnormal records — both
// finished, a 发货即将超时 and a 超时未发货-未缺货 with a penalty — and none waiting to ship):
//   * an abnormal TYPE the platform does not know (9) is IGNORED and answers EVERY order, not none: only types 1, 2, 3 and statuses 1, 2 are asked for, and
//     every row is held to them; a compensation type that nobody has (3) answers none. The combinations behave: type 1 + status 2 → the order, status 1 → none;
//   * order_stats answers a list of numbers, one per condition — and its penalty card (statistic_type 1) is in 分: 100 times the compensation (元) of
//     the order behind it. The order list's own money is 元 (totalOrderAmount, compensationAmount);
//   * the abnormal scene lists an order for any of its abnormal RECORDS: a row's abnormalRecords holds one record per type (each with its own status and, for a
//     penalty, its compensationRecords), so a row matches when ONE record has an asked type AND an asked status.
//
// Personal data. The rows are order rows (src/ark/orders.mjs): the same whitelist, no buyer name, phone, address, ID or waybill number.

import { XhsError, usageError } from '../errors.mjs';
import { addDays, addMonths, beijingDayEnd, beijingDayStart, beijingTimeMs, todayInShanghai } from '../dates.mjs';
import { filterEntry, settle, unverifiedFilters, unverifiedRow } from '../filter-report.mjs';
import { ORDER_PATHS, orderRow } from './orders.mjs';

export const SHIPPING_PATHS = Object.freeze({
    count: 'edith:/fulfillment/order/count',
    list: ORDER_PATHS.page,
    merge: 'edith:/fulfillment/merge/page',
    priority: 'edith:/fulfillment/priority/stats',
    pickup: 'edith:/pickup/order/list',
    discount: 'edith:/pickup/effect_discount/list',
    stats: ORDER_PATHS.stats,
});

/** `requst_from` (sic): which page asks the order list. Absent = the order management page. */
export const SCENE = Object.freeze({ abnormal: 15, dispatch: 20 });
/** The scene of the counts request of the online-send page. */
export const COUNT_SCENE = 2;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
/** An order row's placed time as epoch ms: the row prints it as a Beijing "YYYY-MM-DD HH:mm:ss" string (a number is taken as epoch ms). Null when it is neither. */
const placedAt = (p) => (typeof p?.orderedAt === 'number' && Number.isFinite(p.orderedAt) ? p.orderedAt : beijingTimeMs(p?.orderedAt));
const pick = (row, fields) => {
    const out = {};
    for (const k of fields) if (row && row[k] !== undefined) out[k] = row[k];
    return out;
};

// ═══════════ 发货管理 ═══════════

/** The windows the online-send page asks with: 3 months back for the list and the priority stats, 6 months for the pickup list, to the end of today (Beijing). */
export function dispatchWindows(now = new Date()) {
    const today = todayInShanghai(now);
    const listStart = beijingDayStart(addMonths(today, -3));
    return { today, listStart, listEnd: beijingDayEnd(today) - 999, priorityStart: listStart, priorityEnd: beijingDayEnd(today), pickupStart: beijingDayStart(addMonths(today, -6)), pickupEnd: beijingDayEnd(today) };
}

/** The tabs of 发货管理 that list orders (the page's `eO`: 2 ONLINE_SEND → scene 20, 3 SELF_CONTACT_LOGISTICS → scene 21). */
export const SHIPPING_TABS = Object.freeze({
    'online-send': { label: '在线发货', scene: 20, page: '/app-fulfillment-order/order/shipping/online-send', pickup: true, tabCount: false },
    'self-contact': { label: '自行联系', scene: 21, page: '/app-fulfillment-order/order/shipping/self-contact', pickup: false, tabCount: true },
});
/** The count scene of the self-contact tab (its badges are asked with the time window). */
export const SELF_CONTACT_COUNT_SCENE = 3;

export function shippingTab(name) {
    const tab = SHIPPING_TABS[name ?? 'online-send'];
    if (!tab) throw usageError(`--tab must be one of ${Object.keys(SHIPPING_TABS).join(', ')} (the other tabs of 发货管理 list work orders and are not read)`);
    return { name: name ?? 'online-send', ...tab };
}

export const shippingCountBody = () => ({ scene: COUNT_SCENE });
export const tabCountBody = (w) => ({ scene: SELF_CONTACT_COUNT_SCENE, order_start_time: w.listStart, order_end_time: w.listEnd });

/** The order list of a tab as the page sends it (the capture's key order). */
export function shippingListBody({ page, pageSize, windows, tab }) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw usageError('page and page size are positive integers');
    return {
        page_no: page, page_size: pageSize, requst_from: tab.scene, sort_by: { sort_field: 'ordered_at', desc: true }, allow_es_fallback: true,
        time_range_list: [{ time_type: 3, start_time: windows.listStart, end_time: windows.listEnd }],
    };
}
export const mergeBody = (tab) => ({ request_from: tab.scene, page_no: 1, page_size: 1 });
export const priorityPath = (w) => `${SHIPPING_PATHS.priority}?order_start_time=${w.priorityStart}&order_end_time=${w.priorityEnd}`;
export const pickupBody = (w) => ({ page_no: 1, page_size: 1, delivery_start_time: w.pickupStart, delivery_end_time: w.pickupEnd });
export const discountPath = () => `${SHIPPING_PATHS.discount}?biz_type=SELLER_DELIVERY`;

const numbers = (data, keys, name) => {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    const out = {};
    for (const k of keys) {
        if (!finite(data[k])) throw changed(`${name} answer has no numeric ${k}; a missing count is not 0`);
        out[k] = data[k];
    }
    return out;
};

/** {waiting_count, near_expire_count, overdue_count} — the page's badges 待发货 / 临期 / 已超时 (its code: pending, warning, overtime). */
export const shippingCounts = (data) => numbers(data, ['waiting_count', 'near_expire_count', 'overdue_count'], 'the shipping counts');
/** The priority-shipping stats; the two amounts are 分 (their names say so). */
export const priorityStats = (data) => numbers(data, ['priority_shipping_count', 'estimated_refund_amount_fen', 'actual_loss_amount_fen'], 'the priority-shipping stats');

/** 合并订单: the list and its total. The list is required (the platform sent [] for none). */
export function mergeOrders(data) {
    const n = numbers(data, ['total'], 'the merge-order list');
    if (!Array.isArray(data.merge_orders)) throw changed('the merge-order list answer has no merge_orders list; a missing list is not an empty one');
    return { total: n.total, rows: data.merge_orders };
}

/** 上门取件: the counts by state and the company table. */
export function pickupSummary(data) {
    const n = numbers(data, ['count', 'wait_pick_count', 'picked_not_pay_count', 'picked_and_paid_count', 'cancel_count'], 'the pickup-order list');
    if (!isObject(data.company_info)) throw changed('the pickup-order list answer has no company_info object; a missing table is not an empty one');
    return { total: n.count, waitPick: n.wait_pick_count, pickedNotPaid: n.picked_not_pay_count, pickedAndPaid: n.picked_and_paid_count, cancelled: n.cancel_count, companies: { ...data.company_info } };
}

export function pickupDiscounts(data) {
    if (!isObject(data) || !Array.isArray(data.pickup_discount_activity_info_list)) throw changed('the pickup-discount answer has no pickup_discount_activity_info_list; a missing list is not an empty one');
    return data.pickup_discount_activity_info_list.map((d) => pick(d, ['id', 'name', 'desc', 'discount_type', 'status', 'start_time', 'end_time', 'biz_types']));
}

export const SHIPPING_UNITS = Object.freeze({
    counts: 'orders (单). counts: count scene 2, which every tab of the page asks for its header; tabCounts: scene 3 with the window, asked by the self-contact tab only. The relation of a scene\'s counts to the rows of its list is not established (the account has nothing to ship), so they are not cross-checked',
    money: 'estimated_refund_amount_fen and actual_loss_amount_fen are 分 (named so); an order row\'s own amounts are 元',
    window: 'the page\'s: the list and the priority stats look back 3 months, the pickup list 6 months, to the end of today (Beijing)',
});

/**
 * The rows of a shipping tab's list are held to what can be held to: they are orders that name themselves, placed inside the tab's window. WHICH orders a scene
 * lists is the platform's decision and no row field says it, so the scene is reported as not checkable (a listing cannot be proven to be the scene's).
 */
export function checkShippingRows(rows, windows, tab) {
    rows.forEach((p, i) => {
        if (!isObject(p) || typeof p.packageId !== 'string' || p.packageId === '') throw changed(`the ${tab.label} list: row ${i + 1} has no packageId; a row that does not name itself cannot be listed or checked`);
    });
    const w = filterEntry('window', { from: windows.listStart, to: windows.listEnd }, 'the order was placed inside the window (orderedAt, a Beijing time string)');
    for (const p of rows) {
        const at = placedAt(p);
        if (at === null) { unverifiedRow(w, 'field_missing', 'orderedAt is absent or is not a time'); continue; }
        if (at < windows.listStart || at > windows.listEnd + 999) throw new XhsError('SCHEMA_MISMATCH', `the ${tab.label} list returned an order placed outside the window; the platform did not apply that filter`, { hint: `order ${p.packageId}. Nothing was returned.` });
        w.rows_checked += 1;
    }
    const [scene] = unverifiedFilters([{ filter: 'scene', asked: tab.scene }], rows.length, `which orders scene ${tab.scene} lists is the platform's decision; no order field says it`);
    return [settle(w, rows.length), scene];
}

// ═══════════ 发货异常 ═══════════

/** The abnormal types of an order (module 87456, `c.MU`) and their states (`c.cH`). Only these are asked for: an unknown type answers EVERY order. */
export const ORDER_ABNORMAL_TYPES = Object.freeze({ 1: '发货即将超时', 2: '超时未发货-未缺货', 3: '超时未发货-缺货' });
export const ORDER_ABNORMAL_STATUS = Object.freeze({ 1: '进行中', 2: '已完成' });
export const ABNORMAL_STATUS_NAMES = Object.freeze({ 'in-progress': 1, finished: 2 });
/** The compensation types of the 总罚款金额 card. */
export const COMPENSATION_TYPES = Object.freeze([1, 2]);
const LOGISTICS_IN = ['auto', 'bonded', 'transfer'];
export const ABNORMAL_ORDER_PAGE_MAX = 100;

/** The abnormal page's window: 90 days back to the end of today, whole Beijing days. */
export function orderAbnormalWindow(now = new Date()) {
    const today = todayInShanghai(now);
    return { startMs: beijingDayStart(addDays(today, -90)), endMs: beijingDayEnd(today), today };
}

/**
 * The filters of one run, validated: types 1–3 and one state (the page's abnormal cards), or the penalty view (--compensated, the 总罚款金额 card: the
 * orders that were compensated, whatever their abnormal state) — the page's card preset for it is only `compensationTypeList: [1, 2]`, so it takes no
 * --type and no --status.
 */
export function orderAbnormalFilters(o = {}, now = new Date()) {
    const window = orderAbnormalWindow(now);
    if (o.compensated) {
        if (o.type !== undefined || o.status !== undefined) throw usageError('--compensated is its own view (the 总罚款金额 card: every compensated order); it takes no --type and no --status');
        return { mode: 'compensated', types: null, statusName: null, statuses: null, window };
    }
    const types = [];
    for (const v of (o.type === undefined ? ['1', '2', '3'] : [].concat(o.type).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean))) {
        if (!/^\d+$/.test(v) || !Object.hasOwn(ORDER_ABNORMAL_TYPES, Number(v))) {
            throw usageError(`--type ${v} is not an abnormal type of the page; the platform IGNORES an unknown type and answers every order (allowed: ${Object.entries(ORDER_ABNORMAL_TYPES).map(([k, n]) => `${k} ${n}`).join(', ')})`);
        }
        if (!types.includes(Number(v))) types.push(Number(v));
    }
    if (types.length === 0) throw usageError('--type takes at least one type');
    const status = String(one(o.status ?? 'in-progress'));
    if (!Object.hasOwn(ABNORMAL_STATUS_NAMES, status)) throw usageError(`--status must be in-progress (进行中, the page's own view) or finished (已完成), got "${status}"`);
    return { mode: 'abnormal', types, statusName: status, statuses: [ABNORMAL_STATUS_NAMES[status]], window };
}

/** The abnormal list's body as the page sends it (the capture's key order). The penalty view is the same body with only compensation_type_list (the card's preset; never captured, and the platform applied it). */
export function orderAbnormalBody(f, { page, pageSize }) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw usageError('page and page size are positive integers');
    if (pageSize > ABNORMAL_ORDER_PAGE_MAX) throw usageError(`the page size is at most ${ABNORMAL_ORDER_PAGE_MAX}`);
    const filter = f.mode === 'compensated' ? { compensation_type_list: [...COMPENSATION_TYPES] } : { abnormal_type_list: f.types, abnormal_status_list: f.statuses };
    return {
        ...filter, logistics_in_list: [...LOGISTICS_IN],
        page_no: page, page_size: pageSize, multi_search_field: '', after_sale_status_list: [], order_type_list: [], order_tag_list: [], status: [],
        time_range_list: [{ time_type: 3, start_time: f.window.startMs, end_time: f.window.endMs }], seller_mark_priority_list: [], seller_mark_note_status_list: [],
        overdue_status: -2, need_declare_info: true, need_declare_times: true, requst_from: SCENE.abnormal,
    };
}

/**
 * The page's five cards (待处理异常, 发货即将超时, 已超时未发货-未缺货, 已超时未发货-缺货, 总罚款金额) in the run's abnormal state (the penalty view shows the page's own,
 * in progress), and — when the run asks for something the four abnormal cards are not — one more condition that is exactly the run's filter (its number is the
 * list's expected total). `askedIndex` says which value that is; null when the platform has no count for the run: the penalty view — a compensation condition
 * without `statistic_type` is NOT a filter of the stats (checked: it answered every order of the window where the list answered the one compensated order), the
 * penalty card is an amount in 分, checked against the rows instead.
 */
export function orderAbnormalStatsBody(f) {
    const w = { order_start_time: f.window.startMs, order_end_time: f.window.endMs, status_list: [] };
    const card = (types, statuses) => ({ ...w, abnormal_type_list: types, abnormal_status_list: statuses, logistics_in_list: [...LOGISTICS_IN] });
    const shown = f.mode === 'abnormal' ? f.statuses : [ABNORMAL_STATUS_NAMES['in-progress']];
    const conditions = [card([1, 2, 3], shown), card([1], shown), card([2], shown), card([3], shown), { ...w, compensation_type_list: [...COMPENSATION_TYPES], statistic_type: 1, logistics_in_list: [...LOGISTICS_IN] }];
    if (f.mode === 'compensated') return { conditions, askedIndex: null, cardsStatus: 'in-progress' };
    const asked = card(f.types, f.statuses);
    const at = conditions.slice(0, 4).findIndex((c) => JSON.stringify(c) === JSON.stringify(asked));
    return at >= 0 ? { conditions, askedIndex: at, cardsStatus: f.statusName } : { conditions: [...conditions, asked], askedIndex: conditions.length, cardsStatus: f.statusName };
}

export const CARDS = Object.freeze([
    { key: 'pendingAbnormal', label: '待处理异常', types: [1, 2, 3] }, { key: 'nearlyTimeout', label: '发货即将超时', types: [1] },
    { key: 'overdueNotOutOfStock', label: '已超时未发货-未缺货', types: [2] }, { key: 'overdueOutOfStock', label: '已超时未发货-缺货', types: [3] }, { key: 'totalPenaltyFen', label: '总罚款金额（分）', types: null },
]);

/** order_stats' answer: one number per condition, as many as were asked; the page's five are the cards. */
export function orderAbnormalStats(data, conditionCount) {
    if (!isObject(data) || !Array.isArray(data.data)) throw changed('the order stats answer has no data list of numbers; a missing list is not "all zero"');
    if (data.data.length !== conditionCount || data.data.some((n) => !finite(n))) throw changed(`the order stats answer has ${data.data.length} values for ${conditionCount} conditions, or one is not a number; nothing was returned`);
    return { cards: Object.fromEntries(CARDS.map((c, i) => [c.key, data.data[i]])), values: [...data.data] };
}

/** An abnormal order for a caller: the order row (the orders whitelist), and its abnormal records with their penalties. Money is 元. */
export function abnormalOrderRow(p) {
    const records = Array.isArray(p?.abnormalRecords) ? p.abnormalRecords.map((r) => ({
        ...pick(r, ['abnormalType', 'abnormalTypeDesc', 'abnormalStatus', 'abnormalStatusDesc']),
        ...(Array.isArray(r?.compensationRecords) ? { compensationRecords: r.compensationRecords.map((c) => pick(c, ['id', 'compensationReason', 'compensationAmount', 'compensationTime', 'link'])) } : {}),
    })) : null;
    return { ...orderRow(p), abnormalRecords: records, ...pick(p, ['compensionFlag', 'overdueDeclareInfo']) };
}

/**
 * Every row must be an order that names itself and carries its abnormal records (a list: an order with none is not in this scene). The abnormal scene lists
 * an order for any of its records, so the rows are held to the filters through those records: ONE record has an asked type and an asked status. The penalty
 * view is held to its own rule: a compensation record with an amount.
 */
export function checkAbnormalOrders(rows, f) {
    rows.forEach((p, i) => {
        if (!isObject(p) || typeof p.packageId !== 'string' || p.packageId === '') throw changed(`the abnormal order list: row ${i + 1} has no packageId; a row that does not name itself cannot be listed or checked`);
        if (!Array.isArray(p.abnormalRecords)) throw changed(`the abnormal order list: order ${p.packageId} has no abnormalRecords; an order without them is not in this scene`);
    });
    const entries = [];
    if (f.mode === 'abnormal') {
        const e = filterEntry('abnormal type and status', { types: f.types, statuses: f.statuses }, 'one abnormal record of the order has an asked type AND an asked status');
        for (const p of rows) {
            const ok = p.abnormalRecords.some((r) => f.types.includes(r?.abnormalType) && f.statuses.includes(r?.abnormalStatus));
            if (!ok) throw new XhsError('SCHEMA_MISMATCH', `the abnormal order list returned an order with no abnormal record of type ${f.types.join(',')} and status ${f.statuses.join(',')}; the platform did not apply that filter (an unknown type is ignored and answers every order)`, { hint: `order ${p.packageId}. Nothing was returned.` });
            e.rows_checked += 1;
        }
        entries.push(settle(e, rows.length));
    } else {
        const c = filterEntry('compensated', true, 'an abnormal record of the order carries a compensation record with an amount');
        for (const p of rows) {
            const ok = p.abnormalRecords.some((r) => Array.isArray(r?.compensationRecords) && r.compensationRecords.some((x) => finite(x?.compensationAmount) && x.compensationAmount > 0));
            if (!ok) throw new XhsError('SCHEMA_MISMATCH', 'the abnormal order list returned an order with no compensation record although --compensated was asked; the platform did not apply that filter', { hint: `order ${p.packageId}. Nothing was returned.` });
            c.rows_checked += 1;
        }
        entries.push(settle(c, rows.length));
    }
    const w = filterEntry('window', `${f.window.today} − 90 days`, 'the order was placed inside the window (orderedAt, a Beijing time string)');
    for (const p of rows) {
        const at = placedAt(p);
        if (at === null) { unverifiedRow(w, 'field_missing', 'orderedAt is absent or is not a time'); continue; }
        if (at < f.window.startMs || at > f.window.endMs) throw new XhsError('SCHEMA_MISMATCH', 'the abnormal order list returned an order placed outside the window; the platform did not apply that filter', { hint: `order ${p.packageId}. Nothing was returned.` });
        w.rows_checked += 1;
    }
    entries.push(settle(w, rows.length));
    return entries;
}

/** The compensation the rows carry, in 元, and what the penalty card should say in 分 (×100) — comparable only when the rows are the penalty view. */
export function penaltyOfRows(rows) {
    let yuan = 0;
    for (const p of rows) for (const r of p.abnormalRecords ?? []) for (const c of r?.compensationRecords ?? []) if (finite(c?.compensationAmount)) yuan += c.compensationAmount;
    return { yuan, fen: Math.round(yuan * 100) };
}

export const ABNORMAL_ORDER_UNITS = Object.freeze({
    money: 'an order row\'s amounts and compensationAmount are 元; the penalty card of the stats (总罚款金额, statistic_type 1) is 分 — 100 times the 元 compensation of the order behind it (checked)',
    types: ORDER_ABNORMAL_TYPES,
    status: ORDER_ABNORMAL_STATUS,
    window: 'the page\'s: 90 days back to the end of today (Beijing), by the order\'s placed time',
    scene: 'requst_from 15: the abnormal scene lists an order that has any abnormal record, in progress or finished',
});
