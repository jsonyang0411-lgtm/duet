// 售后 (after-sales, the 售后工作台 of /app-order/aftersale/list): the list of after-sales orders and one order's detail. Request builders, filter
// validation, row shapes and row checks. Pure — no browser, no network. Read only: nothing is audited, agreed, rejected, negotiated, shipped, exported
// or set (the page's audit / reception / negotiate / transfer / batch / export / fast-refund calls are not built and are not in the read guard's
// registry), and the decryption of the buyer's information (after-sales/decrypt_user_info) is never called.
//
// Frontend: fulfillmentaftersaleark (launcher 4.1.5-2, app version 1.0.30) — the third app under the app-order route (订单, 仓库, 售后), with its own
// signing profile (src/sign.mjs). Captured 2026-09-29 on /app-order/aftersale/list; X-S-Common reproduced 19/19, X-s 35/35, drift false.
//
//   the list    GET after-sales/returns/v3?page&number[&pending_handle_duration_in][&keywords][&goods_source[]…][&create_time_begin&create_time_end]
//                                                   [&return_type_in][&sort&order][&status_in]
//               → data { after_sales: [rows], total_count, top_tips_list, <one *_count per tab of the page> }     (snake_case)
//   the detail  GET after-sales/returns_v3/<returns_id>   → data { after_sale: {…}, extra_info: {…} }             (snake_case)
//
// What the platform does that a caller must not be fooled by (each read with the guarded probe, on an account with 16 after-sales orders):
//   * `page` and `number` are both REQUIRED (a missing one is an HTTP 500 thrift error); a non-number is an HTTP 400; page 0 or -1 and number 0 or -5
//     are quietly the first page / the default size; a page past the end is an empty list with the total still reported;
//   * a filter it does not know is ignored without a word (`foo=bar`, `createTimeBegin`, a lower-case-only `order` such as ASC / ascend, an unknown
//     `sort` field): the rows must be held to the filter, which they are. A status or return type that is a number nobody uses (999, 9) is `ok` and
//     EMPTY — the same as "none"; only asked for a code the page itself offers;
//   * a time range needs BOTH ends (one end alone is ignored and answers every row); both ends are inclusive to the millisecond;
//   * `keywords` is comma-separated and OR-ed (a full-width comma or a space does not separate), exact and case-sensitive on ids, a substring on
//     product names, trimmed by nobody; it matches the return id (售后单号), the package id (订单号), the express numbers, the user id, the receiver …;
//     `order_id` is NOT what 订单号 means here — `package_id` is;
//   * sorting: `time` asc/desc and `deadline_for_sort_v1` asc/desc are honoured, with the rows that have no deadline (deadline_for_sort 0) LAST in
//     both directions; `sort=time` with any other `order` falls back to time descending, which is also the default with no sort at all;
//   * the list row and the detail populate different amount fields of the same order (pay_amount and settlement_amount only in the list,
//     applied_skus_amount_sum and expect_refund_fee only in the detail, 13 fields in all differ on every record compared) — applied_amount and
//     expected_refund_amount agree in both;
//   * an unknown return id in the detail is a server error ("用户区域路由失败"), not a clean "not found".
//
// Personal data. The rows carry the buyer's user id and nickname, the return phone, recipient and address, the buyer's own description and photos,
// waybill numbers, the shop's seller ids and name: none of it is in the default output (a whitelist, like the orders command); --raw returns the
// answer whole, marked sensitive. A keyword may match on such a field (a user id, a phone): the command then says it could not check the row.

import { XhsError, usageError } from '../errors.mjs';
import { checkDate, beijingDayEnd, beijingDayStart } from '../dates.mjs';
import { filterEntry, settle, uncheckedCondition, unverifiedRow } from '../filter-report.mjs';

export const AFTERSALE_APP = 'fulfillmentaftersaleark';

export const AFTERSALE_PATHS = Object.freeze({
    list: 'edith:/after-sales/returns/v3',
    detail: 'edith:/after-sales/returns_v3',
});

/** The page asks for 20. The platform answered every size tried (up to 1000) — with only 16 records to return, so the real limit was never reached: a modest cap. */
export const AFTERSALE_PAGE_MAX = 100;

/** The status of an after-sales order (the page's enum D1). The page groups 9 and 9001 as 售后已拒绝. */
export const RETURN_STATUS = Object.freeze({
    1: '待商家审核', 2: '待用户寄回', 3: '待商家收货', 4: '售后已完成', 5: '售后已取消', 6: '售后已关闭', 9: '售后已拒绝', 9001: '售后已拒绝（STATUS_WAITING_RECEIVE_REJECTED）',
    12: '待商家发货', 13: '待用户收货', 14: '平台介入中',
});
/** The type of an after-sales order (the page's enum Jz). The page's filter offers 3 and 4 together as 已发货仅退款. */
export const RETURN_TYPE = Object.freeze({ 1: '退货退款', 2: '换货', 3: '退款（已发货，未收到货）', 4: '退款（已发货仅退款）', 5: '未发货仅退款' });
export const DISPUTE_STATUS = Object.freeze({ 2: '平台客服处理中', 3: '待买家举证', 4: '待商家举证', 5: '仲裁完成' });

/**
 * The tabs of the page that are plain status / type combinations (fulfillmentaftersaleark, the tab table of the list component): each maps to
 * the filters it sends, so it is the same as giving those filters and its rows are checked the same way. `count` is the *_count the list answer carries
 * for it. The tabs that need more (催处理 and 待商家举证 sit behind gray switches, 平台介入中 is `--status 14`, 快递拦截 needs a service the
 * account has not opened, 极速退款 is a tag with a time window) are not built.
 */
export const AFTERSALE_TABS = Object.freeze({
    pending: { label: '临期待处理', statusIn: [1, 3, 12], returnTypeIn: null, pendingHandleDurationIn: 18, count: 'wait_merchant_handle_count' },
    'undelivered-refund-audit': { label: '未发货仅退款待处理', statusIn: [1], returnTypeIn: [5], pendingHandleDurationIn: null, count: 'un_delivery_refund_waiting_audit_count' },
    'refund-audit': { label: '已发货仅退款待处理', statusIn: [1], returnTypeIn: [3, 4], pendingHandleDurationIn: null, count: 'refund_waiting_audit_count' },
    'return-audit': { label: '退货待审核', statusIn: [1], returnTypeIn: [1], pendingHandleDurationIn: null, count: 'return_waiting_audit_count' },
    'return-receive': { label: '退货待商家收货', statusIn: [3], returnTypeIn: [1], pendingHandleDurationIn: null, count: 'returns_wait_merchant_receive_count' },
    'exchange-audit': { label: '换货待审核', statusIn: [1], returnTypeIn: [2], pendingHandleDurationIn: null, count: 'exchange_waiting_audit_count' },
    'exchange-receive-ship': { label: '换货待商家收货/发货', statusIn: [3, 12], returnTypeIn: [2], pendingHandleDurationIn: null, count: 'exchange_wait_merchant_receive_or_ship_count' },
});

export const SORTS = Object.freeze({
    'deadline:asc': { sort: 'deadline_for_sort_v1', order: 'asc' }, 'deadline:desc': { sort: 'deadline_for_sort_v1', order: 'desc' },
    'time:asc': { sort: 'time', order: 'asc' }, 'time:desc': { sort: 'time', order: 'desc' },
});
/** What the page sends with no sort chosen (its list component's default: the nearest deadline first). */
export const DEFAULT_SORT = 'deadline:asc';

/** The most keywords one search is given (the page has no stated limit; the platform's is unknown). */
export const KEYWORDS_MAX = 20;

const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
const list = (v) => (v === undefined ? [] : [].concat(v).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean));

const codes = (name, values, allowed) => {
    const out = [];
    for (const v of values) {
        if (!/^\d+$/.test(v)) throw usageError(`--${name} takes integer codes (got "${v}")`);
        const n = Number(v);
        if (!allowed.includes(n)) throw usageError(`--${name} ${n} is not one the page offers; the platform answers an unknown code with an empty list, which looks like "none" (allowed: ${allowed.join(', ')})`);
        if (!out.includes(n)) out.push(n);
    }
    return out;
};

/**
 * The filters of one run, validated. Nothing is sent that the platform would ignore or answer with an empty list that looks like "none": a status or
 * return type the page does not offer, a time range with one end, a sort it does not know. Option names are the CLI's.
 */
export function afterSaleFilters(o = {}) {
    const f = { tab: null, statusIn: null, returnTypeIn: null, pendingHandleDurationIn: null, keywords: [], created: null, sort: DEFAULT_SORT };
    if (o.tab !== undefined) {
        const t = String(one(o.tab));
        if (!Object.hasOwn(AFTERSALE_TABS, t)) throw usageError(`--tab must be one of ${Object.keys(AFTERSALE_TABS).join(', ')} (got "${t}")`);
        if (o.status !== undefined || o['return-type'] !== undefined) throw usageError('--tab already sets the status and the return type; give --tab, or --status and --return-type');
        const tab = AFTERSALE_TABS[t];
        Object.assign(f, { tab: t, statusIn: [...tab.statusIn], returnTypeIn: tab.returnTypeIn ? [...tab.returnTypeIn] : null, pendingHandleDurationIn: tab.pendingHandleDurationIn });
    }
    if (o.status !== undefined) f.statusIn = codes('status', list(o.status), Object.keys(RETURN_STATUS).map(Number));
    if (o['return-type'] !== undefined) f.returnTypeIn = codes('return-type', list(o['return-type']), Object.keys(RETURN_TYPE).map(Number));
    if (f.statusIn !== null && f.statusIn.length === 0) throw usageError('--status takes at least one code');
    if (f.returnTypeIn !== null && f.returnTypeIn.length === 0) throw usageError('--return-type takes at least one code');
    if (o.keyword !== undefined) {
        // the page splits on commas (ASCII and full-width) and line breaks; the platform ignores an empty search and does not split on anything itself
        const words = [...new Set([].concat(o.keyword).flatMap((x) => String(x).split(/[,，\r\n]+/)).map((x) => x.trim()).filter(Boolean))];
        if (words.length === 0) throw usageError('--keyword takes at least one non-empty search (ids, product name …); an empty one is ignored by the platform and answers every order');
        if (words.length > KEYWORDS_MAX) throw usageError(`--keyword takes at most ${KEYWORDS_MAX} searches (got ${words.length})`);
        for (const w of words) if (w.length > 64) throw usageError(`--keyword "${w.slice(0, 20)}…" is longer than 64 characters`);
        f.keywords = words;
    }
    if (o.created !== undefined) {
        const m = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(String(one(o.created)));
        if (!m) throw usageError('--created takes both ends, START..END as YYYY-MM-DD..YYYY-MM-DD (the platform ignores a range with one end and answers every order)');
        checkDate('created', m[1]);
        checkDate('created', m[2]);
        if (m[2] < m[1]) throw usageError('--created ends before it starts');
        f.created = { start: m[1], end: m[2], beginMs: beijingDayStart(m[1]), endMs: beijingDayEnd(m[2]) };
    }
    if (o.sort !== undefined) {
        const s = String(one(o.sort));
        if (!Object.hasOwn(SORTS, s)) throw usageError(`--sort takes ${Object.keys(SORTS).join(', ')} (got "${s}"): the platform ignores a sort field or direction it does not know`);
        f.sort = s;
    }
    return f;
}

const enc = (v) => encodeURIComponent(String(v));

/**
 * The path (with its query, in the page's order and spelling) of one page of the list: page, number, the tab's own parameter, keywords, goods_source[]
 * for both sources (as the page always sends), the created range, return_type_in, sort and order, status_in.
 */
export function afterSaleListPath(f, { page, pageSize }) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw usageError('page and page size are positive integers');
    if (pageSize > AFTERSALE_PAGE_MAX) throw usageError(`the page size is at most ${AFTERSALE_PAGE_MAX}`);
    const q = [`page=${page}`, `number=${pageSize}`];
    if (f.pendingHandleDurationIn !== null) q.push(`pending_handle_duration_in=${f.pendingHandleDurationIn}`);
    if (f.keywords.length) q.push(`keywords=${f.keywords.map(enc).join(',')}`);
    q.push('goods_source[]=1', 'goods_source[]=2');
    if (f.created) q.push(`create_time_begin=${f.created.beginMs}`, `create_time_end=${f.created.endMs}`);
    if (f.returnTypeIn !== null) q.push(`return_type_in=${f.returnTypeIn.join(',')}`);
    const s = SORTS[f.sort];
    q.push(`sort=${s.sort}`, `order=${s.order}`);
    if (f.statusIn !== null) q.push(`status_in=${f.statusIn.join(',')}`);
    return `${AFTERSALE_PATHS.list}?${q.join('&')}`;
}

/** The path of one order's detail. The id is the platform's (R + digits); anything else is refused before it is put in a path. */
export function afterSaleDetailPath(id) {
    return `${AFTERSALE_PATHS.detail}/${assertReturnsId(id)}`;
}

export function assertReturnsId(v, name = '--id') {
    const s = String(v ?? '').trim();
    if (!/^[A-Za-z0-9]{6,32}$/.test(s)) throw usageError(`${name} takes a return id (售后单号: letters and digits, 6 to 32 characters, such as R1234567890123456), as "xhs aftersales" lists it`);
    return s;
}

// ── rows ──

const pick = (row, fields) => {
    const out = {};
    for (const k of fields) if (row && row[k] !== undefined) out[k] = row[k];
    return out;
};

/** What a caller gets of one after-sales order: identity, state, reason, amounts (元), times and the return carrier. Left out: everything personal (see the header). */
export const AFTER_SALE_FIELDS = Object.freeze([
    'returns_id', 'order_id', 'package_id', 'delivery_package_id',
    'status', 'status_name', 'sub_status', 'sub_status_name', 'dispute_status', 'arbitrable', 'refund_status', 'refunded', 'close_reason',
    'return_type', 'return_type_name', 'request_from', 'request_from_name', 'returns_tag', 'package_type',
    'reason', 'reason_name_zh',
    'applied_amount', 'expected_refund_amount', 'refund_fee', 'expect_refund_fee', 'pay_amount', 'settlement_amount', 'applied_skus_amount_sum',
    'applied_ship_fee_amount', 'deductible_amount', 'ship_express_fee', 'return_express_fee',
    'time', 'update_at', 'pay_time', 'package_create_time', 'refund_time', 'refund_ok_time', 'deadline_for_sort', 'audit_deadline', 'auto_receive_deadline',
    'fill_express_no_deadline', 'fill_express_time', 'express_sign_time', 'seller_sign_time', 'return_received_time', 'package_received_time',
    'return_express_company', 'return_express_status',
]);
/** The extra fields of the detail's after_sale object worth returning (the detail has 13 the list lacks; the rest are UI hints and tags). */
export const AFTER_SALE_DETAIL_FIELDS = Object.freeze([...AFTER_SALE_FIELDS, 'refund_id', 'reissue_id', 'reason_duty_owner', 'close_reason_zh', 'package_type_name', 'package_payment_type_name', 'ship_without_logistic', 'need_fill_express_to_reject', 'route_to_dispute']);
export const AFTER_SALE_SKU_FIELDS = Object.freeze([
    'sku_id', 'sku_name', 'barcode', 'scsku_code', 'price', 'original_price', 'discounted_price', 'raw_price', 'applied_count', 'bought_count', 'returned_count',
    'returnable_count', 'refunded_count', 'refundable_count', 'exchanged_count', 'applied_total_amount', 'refunded_amount', 'refunding_amount', 'max_refund_amount',
]);

export const afterSaleRow = (r) => ({ ...pick(r, AFTER_SALE_FIELDS), skus: (Array.isArray(r?.skus) ? r.skus : []).map((s) => pick(s, AFTER_SALE_SKU_FIELDS)) });

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Every row must name itself (a string returns_id and package_id) and carry the numbers the checks and the caller stand on (status, return_type,
 * time); a list without them is a changed answer, not rows to skip. `skus` must be a list (an order with none says so with []).
 */
export function assertAfterSaleRows(rows, name = 'the after-sales list') {
    rows.forEach((r, i) => {
        if (!isObject(r) || typeof r.returns_id !== 'string' || r.returns_id === '' || typeof r.package_id !== 'string' || r.package_id === '') {
            throw changed(`${name}: row ${i + 1} has no returns_id and package_id; a row that does not name itself cannot be listed or checked`);
        }
        for (const k of ['status', 'return_type', 'time']) if (!finite(r[k])) throw changed(`${name}: after-sales order ${r.returns_id} has no numeric ${k}; a missing number is not 0`);
        if (!Array.isArray(r.skus)) throw changed(`${name}: after-sales order ${r.returns_id} has no skus list; a missing list is not "no goods"`);
        if (typeof r.deadline_for_sort !== 'number' || !Number.isFinite(r.deadline_for_sort)) throw changed(`${name}: after-sales order ${r.returns_id} has no numeric deadline_for_sort (0 when it has none)`);
    });
    return rows;
}

/**
 * The counts the list answer carries for the page's tabs: every `*_count` field, each a number. A tab's count and the list read with that tab's filters
 * are the same thing (checked: 退货待商家收货 9 and 9 on the account it was built on); a count that is missing or not a number is a changed answer.
 */
export function tabCounts(data, name = 'the after-sales list') {
    const out = {};
    for (const [k, v] of Object.entries(data ?? {})) {
        if (!k.endsWith('_count') || k === 'total_count') continue;          // total_count is the list's own total, not a tab
        if (!finite(v)) throw changed(`${name}: ${k} is not a number; a tab count that is not a number is a changed answer`);
        out[k] = v;
    }
    if (Object.keys(out).length === 0) throw changed(`${name} answer carries no *_count tab counts (the page reads them from this answer); a missing table is not "all zero"`);
    return out;
}

const bad = (what, row, why = 'the platform did not apply that filter') => new XhsError('SCHEMA_MISMATCH', `the after-sales list returned a row that does not satisfy ${what}; ${why}`,
    { hint: `after-sales order ${row?.returns_id ?? '?'}. Nothing was returned.` });

const PENDING_DURATION_UNCHECKED = 'the "pending" tab also sends pending_handle_duration_in=18 (handle within 18 hours), which the platform judges against its own clock and against a deadline the rows do not name (they carry several); '
    + 'the status condition is checked on the rows, this one is not';

/**
 * Check the rows read against the filters that were sent, and REPORT what could and could not be checked (src/filter-report.mjs). A row that cannot
 * satisfy a filter the platform is known to apply means it did not apply it: an error, not a smaller list. Sorting is verified on the rows (the platform
 * drops a sort it does not know without a word): `time` is monotone, `deadline_for_sort` is monotone over the rows that have one, and the rows without
 * one (0) come last in either direction — the order the platform was seen to give.
 */
export function checkAfterSaleRows(rows, f) {
    assertAfterSaleRows(rows);
    const entries = [];
    const push = (e) => { entries.push(e); return e; };
    if (f.statusIn !== null) {
        const e = filterEntry('status', f.statusIn, `status is one of ${f.statusIn.join(', ')}`);
        for (const r of rows) {
            if (!f.statusIn.includes(r.status)) throw bad(`--status ${f.statusIn.join(',')}`, r);
            e.rows_checked += 1;
        }
        settle(e, rows.length);
        push(f.tab === 'pending' ? uncheckedCondition(e, rows.length, PENDING_DURATION_UNCHECKED) : e);
    }
    if (f.returnTypeIn !== null) {
        const e = filterEntry('return type', f.returnTypeIn, `return_type is one of ${f.returnTypeIn.join(', ')}`);
        for (const r of rows) {
            if (!f.returnTypeIn.includes(r.return_type)) throw bad(`--return-type ${f.returnTypeIn.join(',')}`, r);
            e.rows_checked += 1;
        }
        push(settle(e, rows.length));
    }
    if (f.keywords.length) {
        const e = filterEntry('keyword', f.keywords, 'the return id or the package id equals one of the searches, or a product name contains one (the platform also searches fields the rows do not show)');
        const lower = f.keywords.map((k) => k.toLowerCase());
        for (const r of rows) {
            const ids = [r.returns_id, r.package_id];
            const names = r.skus.map((s) => s?.sku_name).filter((x) => typeof x === 'string').map((x) => x.toLowerCase());
            if (f.keywords.some((k) => ids.includes(k)) || lower.some((k) => names.some((n) => n.includes(k)))) e.rows_checked += 1;
            else unverifiedRow(e, 'matched_on_unseen_field', 'none of the searches is this row\'s return id, package id or part of a product name; the platform also matches express numbers, the user id, the receiver and the phone, which the rows do not show — or it ignored the search');
        }
        push(settle(e, rows.length));
    }
    if (f.created) {
        const e = filterEntry('created', `${f.created.start}..${f.created.end}`, 'time (the application time, epoch ms) is inside the range, both ends inclusive');
        for (const r of rows) {
            if (r.time < f.created.beginMs || r.time > f.created.endMs) throw bad(`--created ${f.created.start}..${f.created.end}`, r);
            e.rows_checked += 1;
        }
        push(settle(e, rows.length));
    }
    const s = SORTS[f.sort];
    const e = filterEntry('sort', f.sort, s.sort === 'time' ? `time is ${s.order === 'asc' ? 'non-decreasing' : 'non-increasing'}` : `deadline_for_sort is ${s.order === 'asc' ? 'non-decreasing' : 'non-increasing'} over the rows that have one, and the rows without one (0) come last`);
    let prev = null;
    let sawNoDeadline = false;
    let known = 0;
    for (const r of rows) {
        const v = s.sort === 'time' ? r.time : r.deadline_for_sort;
        if (s.sort !== 'time' && v === 0) { sawNoDeadline = true; known += 1; continue; }
        if (sawNoDeadline) throw bad(`--sort ${f.sort}`, r, 'the platform did not sort as asked: a row with a deadline came after one without');
        if (prev !== null && (s.order === 'asc' ? v < prev : v > prev)) throw bad(`--sort ${f.sort}`, r, 'the platform did not sort as asked (it drops a sort field or direction it does not know without an error)');
        prev = v;
        known += 1;
    }
    e.rows_checked = known >= 2 ? known : 0;
    if (known === 1) e.unverifiable.push({ reason: 'too_few_rows', detail: 'one row has no order to check', rows: 1 });
    push(settle(e, rows.length));
    return entries;
}

// ── the detail ──

/**
 * The detail's answer → { afterSale, extra }. Both objects are required; the after_sale must be the one asked for. (An unknown id never gets here: the
 * platform answers it with a server error.)
 */
export function afterSaleAnswer(data, id, name = 'the after-sales detail') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (!isObject(data.after_sale)) throw changed(`${name} answer has no after_sale object; a missing detail is not an empty one`);
    if (!isObject(data.extra_info)) throw changed(`${name} answer has no extra_info object; a missing object is not an empty one`);
    if (data.after_sale.returns_id !== id) throw changed(`${name} is for ${data.after_sale.returns_id ?? 'no return id'}, not ${id}; the platform did not answer the order that was asked`);
    if (!Array.isArray(data.after_sale.skus)) throw changed(`${name} of ${id} has no skus list; a missing list is not "no goods"`);
    return { afterSale: data.after_sale, extra: data.extra_info };
}

const list3 = (v, f, what) => {
    if (!Array.isArray(v)) throw changed(`the after-sales detail has no ${what} list; a missing list is not an empty one`);
    return v.map(f);
};

/**
 * What a caller gets of the detail: the order (whitelisted, like the list row, plus the detail's own fields), what the seller may do with it (the
 * page's action buttons — read here, never pressed), the progress nodes, the refund, the audit and the receipt, and the change log by what
 * changed (not by whom). Left out: the buyer's and the operators' names, texts, photos, the pickup order, the negotiation texts.
 */
export function afterSaleDetail(data, id) {
    const { afterSale: a, extra: x } = afterSaleAnswer(data, id);
    return {
        afterSale: { ...pick(a, AFTER_SALE_DETAIL_FIELDS), skus: a.skus.map((s) => pick(s, [...AFTER_SALE_SKU_FIELDS, 'delivery_package_status_name', 'delivery_package_id'])) },
        // The platform sends no `actions` at all for a finished or cancelled order (7 of 7 seen) and a list of them for one in progress (9 of 9): absent is
        // "not stated" (null), never turned into "no actions".
        availableActions: a.actions === undefined ? null : list3(a.actions, (t) => pick(t, ['code', 'text', 'blocked']), 'actions'),
        progress: {
            name: x.progress_name ?? null, description: x.progress_description ?? null,
            nodes: list3(x.progress_nodes, (n) => pick(n, ['sequence', 'name', 'state_name', 'is_current_node', 'arrived', 'arrive_at']), 'progress_nodes'),
        },
        refund: isObject(x.refund_info) ? pick(x.refund_info, ['refund_time', 'trigger_refund_role', 'refund_operator_role', 'payment_type', 'refund_status', 'refund_fee', 'refund_method']) : null,
        audit: isObject(x.audit_infos) ? pick(x.audit_infos, ['audit_status', 'audit_result', 'audit_at', 'audit_create_at', 'audit_deadline', 'audit_deadline_duration_hours', 'appealed', 'arbitrated']) : null,
        received: isObject(x.received_info) ? pick(x.received_info, ['received_role', 'received_time']) : null,
        times: pick(x, ['express_fill_time', 'express_sign_time', 'express_sign_synced_time', 'confirm_receive_time', 'ticket_fill_time', 'finish_time']),
        changeLog: list3(x.action_logs, (l) => pick(l, ['time', 'action_type', 'request_from', 'from_status', 'to_status']), 'action_logs'),
    };
}

/** Whether two answers about the same order agree on what both are trusted for (checked: 121 shared fields agree on all 9 records compared, 13 never do). */
export const AGREEMENT_FIELDS = Object.freeze(['status', 'sub_status', 'return_type', 'package_id', 'order_id', 'applied_amount', 'expected_refund_amount', 'time', 'update_at', 'reason']);

export const AFTERSALE_UNITS = Object.freeze({
    money: '元 — the page prints these amounts as ¥ with two decimals, and the amounts equal the order\'s (元), whose lines are 1/100 of the SKU\'s price in 分 on the item list (checked); the platform names the exceptions by name (…_yuan is 元, predict_compensated_amount is 分 and is not returned)',
    time: 'epoch milliseconds (time is the application time, 申请时间); audit_deadline in a list row is the text "YYYY-MM-DD HH:mm:ss"; deadline_for_sort is 0 for an order with no deadline (finished, cancelled)',
    amounts_differ: 'the list row and the detail populate DIFFERENT amount fields of one order (pay_amount and settlement_amount only in the list, applied_skus_amount_sum and expect_refund_fee only in the detail; the other is 0): read applied_amount and expected_refund_amount, which agree',
    status: RETURN_STATUS,
    return_type: RETURN_TYPE,
});
