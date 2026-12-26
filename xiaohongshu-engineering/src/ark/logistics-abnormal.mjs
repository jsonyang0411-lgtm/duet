// 物流异常 (the 物流异常 page of /app-order/abnormal/order/logistics): the abnormal-logistics records of shipped packages — a 揽收预警, 揽收超时, 物流停滞 …
// — with the platform's own counts by type, its type / time-limit table and the logistics-company dictionary. Request builders, filter validation, row
// shapes and row checks. Pure — no browser, no network. Read only: the page's own write, POST logistics/abnormal/mark (标记为已处理), and its export are
// not built and are not in the read guard's registry.
//
// Frontend: fulfillmentlogisticsark (the same launcher app as the two warehouse pages; src/sign.mjs). Requests, as the page sends them (captured
// 2026-09-29, page code read from the public bundle: chunk 655, enums in module 85999):
//
//   the list    POST logistics/abnormal/query   {page_no, page_size, order_id, express_no, status[], shipment_start_time, shipment_end_time, marked,
//                                                [express_company_code[]], [abnormal_type[]], package_finished_flag: 0, need_obtain_order_id: true,
//                                                need_obtain_compensate_amount: true}     → data {page_no, page_size, count, data: [rows]}
//   the counts  POST logistics/abnormal/count   {status[], marked, shipment_end_time, shipment_start_time, package_finished_flag, need_obtain_*}
//                                               → data {total, collect_warn_count, collect_timeout_count, … one count per type}
//   the table   POST logistics/abnormal/delaytime/query   {}   → data {abnormal_delay_time_dto_list: [{code, name, target_type, delay_time_min_list?}]}
//   companies   POST package/logistics/companies   (no body)   → data [{code, name}]
//
// What the platform does that a caller must not be fooled by (each read with the guarded probe; the account has one FINISHED record, of type 揽收预警,
// and none in progress — so the page's own default view is empty and the finished records are where the behaviour could be tested):
//   * the list leaves its `data` field OUT when `count` is 0 — and on a page past the end (count stays, the list is gone). A missing list is empty only
//     next to a count of 0;
//   * `shipment_start_time` and `shipment_end_time` are REQUIRED (HTTP 400 otherwise) and filter on the record's `shipment_create_time` with BOTH bounds
//     EXCLUSIVE, to the millisecond (a window [T−1, T+1] holds a record made at T, [T, T+1] and [T−1, T] do not). Start after end is an empty answer, not an error;
//   * `status` is a list of codes: [100] is 进行中, the page sends [200, 998] for 已结束 (finished AND cancelled) and [998, 200, 100] for 全部; a code nobody
//     uses (0, 7) is `ok` and EMPTY. `marked` 0 is 待处理 and 1 is 已处理 and an absent `marked` means both; `abnormal_type` and `express_company_code` are
//     lists (OR) — an unknown type or company answers `ok` and EMPTY, and a company code is case-sensitive ("ZTO" finds nothing) —, so a company is only asked
//     for when it is in the platform's own list; `order_id` and `express_no` are exact; `package_finished_flag` other than 0 answers empty;
//   * an unknown parameter is ignored; a non-numeric type is HTTP 400;
//   * page_size and page_no are not validated (0 is fine, 1000 is fine): the page offers 10, 20, 50 and 100.
//
// Personal data. A record carries the waybill number (express_no) and the shop's seller id: neither is in the default output; --raw returns the answer whole,
// marked sensitive. The order id (订单号) is a platform id and stays.

import { XhsError, usageError } from '../errors.mjs';
import { addDays, beijingDayEnd, beijingDayStart, checkDate, todayInShanghai } from '../dates.mjs';
import { filterEntry, settle, unverifiedRow } from '../filter-report.mjs';
import { listOrEmptyAtZero } from './promotion-tools.mjs';

export const LOGISTICS_APP = 'fulfillmentlogisticsark';

export const LOGISTICS_ABNORMAL_PATHS = Object.freeze({
    count: 'edith:/logistics/abnormal/count',
    query: 'edith:/logistics/abnormal/query',
    delay: 'edith:/logistics/abnormal/delaytime/query',
    companies: 'edith:/package/logistics/companies',
});

/** The abnormal types (module 85999, `t4` and its labels `qk`). 0 is the page's "全部" and is never sent. */
export const ABNORMAL_TYPES = Object.freeze({
    42: '揽收预警', 44: '揽收超时', 4102: '揽运预警', 4104: '揽运超时', 102: '停滞预警', 104: '物流停滞', 12204: '派签超时', 4204: '配送超长单', 16226: '拦截返件',
});
/** Which count of the counts answer each type has (the page's table `W`). */
export const TYPE_COUNT_KEY = Object.freeze({
    42: 'collect_warn_count', 44: 'collect_timeout_count', 4102: 'collect_transport_warn_count', 4104: 'collect_transport_timeout_count', 102: 'logistics_standstill_warn_count',
    104: 'logistics_standstill_count', 12204: 'delivery_sign_timeout_count', 4204: 'logistics_route_timeout_count', 16226: 'return_reject_count',
});
/** The status of a record (`f`/`m`): 500 exists in the page's table and is never sent by it. */
export const ABNORMAL_STATUS = Object.freeze({ 100: '进行中', 200: '已结束', 500: '已结束(误判)', 998: '取消' });
/** What the page sends for its status choices: 已结束 is finished AND cancelled. */
export const STATUS_GROUPS = Object.freeze({ 'in-progress': [100], finished: [200, 998], all: [998, 200, 100] });
export const PROCESSED = Object.freeze({ unprocessed: 0, processed: 1, all: null });

/** The page offers 10, 20, 50 and 100 rows; the platform accepted 1000 with too few records to say where it stops. */
export const ABNORMAL_PAGE_MAX = 100;
const DAY_MS = 86400000;

const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
const list = (v) => (v === undefined ? [] : [].concat(v).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean));

/**
 * The window. With no day given it is the page's own: 90 days back from now to now (seconds), the list's end one day (less a second) later. With --start /
 * --end it is whole Beijing days, widened by a millisecond at each end because the platform's bounds are exclusive.
 */
export function abnormalWindow({ start, end, now = Date.now() } = {}) {
    if (start === undefined && end === undefined) {
        const sec = Math.floor(now / 1000) * 1000;
        return { startMs: Math.floor((now - 90 * DAY_MS) / 1000) * 1000, countEndMs: sec, listEndMs: sec + DAY_MS - 1000, days: null };
    }
    if (start !== undefined) checkDate('start', start);
    if (end !== undefined) checkDate('end', end);
    const e = end ?? todayInShanghai(new Date(now));
    const s = start ?? addDays(e, -90);
    if (e < s) throw usageError('--end is before --start');
    return { startMs: beijingDayStart(s) - 1, countEndMs: beijingDayEnd(e) + 1, listEndMs: beijingDayEnd(e) + 1, days: { start: s, end: e } };
}

/**
 * The filters of one run, validated. Nothing is sent that the platform would answer with an empty list that looks like "none": a status, type or company
 * it does not know. A company is checked against the platform's list by the command (it has to be read); here only its shape. Option names are the CLI's.
 */
export function logisticsAbnormalFilters(o = {}, { now } = {}) {
    const status = String(one(o.status ?? 'in-progress'));
    if (!Object.hasOwn(STATUS_GROUPS, status)) throw usageError(`--status must be one of ${Object.keys(STATUS_GROUPS).join(', ')} (got "${status}")`);
    const processed = String(one(o.processed ?? 'unprocessed'));
    if (!Object.hasOwn(PROCESSED, processed)) throw usageError(`--processed must be one of ${Object.keys(PROCESSED).join(', ')} (got "${processed}")`);
    const types = [];
    for (const v of list(o.type)) {
        if (!/^\d+$/.test(v) || !Object.hasOwn(ABNORMAL_TYPES, Number(v))) {
            throw usageError(`--type ${v} is not an abnormal type of the page; the platform answers an unknown type with an empty list, which looks like "none" (allowed: ${Object.entries(ABNORMAL_TYPES).map(([k, n]) => `${k} ${n}`).join(', ')})`);
        }
        if (!types.includes(Number(v))) types.push(Number(v));
    }
    const companies = [...new Set(list(o.company))];
    for (const c of companies) if (c.length > 40) throw usageError(`--company "${c.slice(0, 20)}…" is not a company code`);
    const text = (name, v) => {
        if (v === undefined) return '';
        const s = String(one(v)).trim();
        if (!/^\S{1,64}$/.test(s)) throw usageError(`--${name} takes an id without spaces (at most 64 characters)`);
        return s;
    };
    return {
        status, statusIn: [...STATUS_GROUPS[status]], processed, marked: PROCESSED[processed], types, companies,
        orderId: text('order-id', o['order-id']), expressNo: text('express-no', o['express-no']), window: abnormalWindow({ start: o.start, end: o.end, now }),
    };
}

/** The list's body, key order and all (the capture's). A filter that is not asked for is left out, as the page leaves it out. */
export function abnormalQueryBody(f, { page, pageSize }) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw usageError('page and page size are positive integers');
    if (pageSize > ABNORMAL_PAGE_MAX) throw usageError(`the page size is at most ${ABNORMAL_PAGE_MAX} (the page offers 10, 20, 50 and 100)`);
    const b = { page_no: page, page_size: pageSize, order_id: f.orderId, express_no: f.expressNo, status: f.statusIn, shipment_start_time: f.window.startMs, shipment_end_time: f.window.listEndMs };
    if (f.marked !== null) b.marked = f.marked;
    if (f.companies.length) b.express_company_code = f.companies;
    if (f.types.length) b.abnormal_type = f.types;
    return { ...b, package_finished_flag: 0, need_obtain_order_id: true, need_obtain_compensate_amount: true };
}

/** The counts' body: the same status, marked and window (the page always asks status [100] and marked 0; the default run is exactly that). */
export function abnormalCountBody(f) {
    const b = { status: f.statusIn };
    if (f.marked !== null) b.marked = f.marked;
    return { ...b, shipment_end_time: f.window.countEndMs, shipment_start_time: f.window.startMs, package_finished_flag: 0, need_obtain_order_id: true, need_obtain_compensate_amount: true };
}

// ── answers ──

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The counts answer: a number for the total and for every type. A missing count is never 0. */
export function abnormalCounts(data, name = 'the abnormal-logistics counts') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (!finite(data.total)) throw changed(`${name} answer has no numeric total; a missing count is not 0`);
    const byType = Object.entries(TYPE_COUNT_KEY).map(([type, key]) => {
        if (!finite(data[key])) throw changed(`${name} answer has no numeric ${key}; a missing count is not 0`);
        return { type: Number(type), label: ABNORMAL_TYPES[type], key, count: data[key] };
    });
    return { total: data.total, byType };
}

/**
 * Whether the counts and the list say the same thing. The counts endpoint knows status, marked and the window but not type, company or ids, so it is only
 * comparable to a list that is not narrowed by those — or by types alone (each type has its own count and the types are disjoint).
 */
export function countsCheck(counts, f, listTotal) {
    if (f.orderId !== '' || f.expressNo !== '' || f.companies.length > 0) return { comparable: false, reason: 'the counts do not know the order id, express number or company' };
    const expected = f.types.length === 0 ? counts.total : f.types.reduce((a, t) => a + counts.byType.find((b) => b.type === t).count, 0);
    return { comparable: true, expected, listTotal, agrees: expected === listTotal };
}

/** The type / time-limit table: the thresholds (minutes) the platform judges each type by. 拦截返件 has none — `null`, not "0 minutes". */
export function delayTable(data, name = 'the abnormal-type table') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    const l = data.abnormal_delay_time_dto_list;
    if (!Array.isArray(l)) throw changed(`${name} answer has no abnormal_delay_time_dto_list; a missing table is not an empty one`);
    return l.map((x, i) => {
        if (!isObject(x) || !finite(x.code) || typeof x.name !== 'string') throw changed(`${name}: entry ${i + 1} has no numeric code and a name`);
        if (x.delay_time_min_list !== undefined && (!Array.isArray(x.delay_time_min_list) || x.delay_time_min_list.some((m) => !finite(m)))) throw changed(`${name}: entry ${x.code} has a delay_time_min_list that is not a list of numbers`);
        return { code: x.code, name: x.name, targetType: x.target_type ?? null, delayMinutes: x.delay_time_min_list ?? null };
    });
}

/** The logistics-company dictionary: [{code, name}], codes unique. */
export function companyList(data, name = 'the logistics-company list') {
    if (!Array.isArray(data)) throw changed(`${name} answer is not a list; nothing was returned`);
    const seen = new Set();
    for (const [i, c] of data.entries()) {
        if (!isObject(c) || typeof c.code !== 'string' || c.code === '' || typeof c.name !== 'string') throw changed(`${name}: entry ${i + 1} has no code and name`);
        if (seen.has(c.code)) throw changed(`${name}: the code ${c.code} is listed twice`);
        seen.add(c.code);
    }
    return data.map((c) => ({ code: c.code, name: c.name }));
}

/** A company code is asked for only when the platform lists it (a code it does not know answers empty). Returns the codes, or throws a usage error saying which are not. */
export function assertCompanies(codes, companies) {
    const known = new Set(companies.map((c) => c.code));
    const unknown = codes.filter((c) => !known.has(c));
    if (unknown.length) {
        const hint = unknown.map((c) => {
            const near = companies.filter((k) => k.code.toLowerCase() === c.toLowerCase() || k.name.includes(c) || k.code.toLowerCase().startsWith(c.toLowerCase())).slice(0, 3).map((k) => `${k.code} (${k.name})`);
            return near.length ? `${c} → ${near.join(', ')}` : c;
        });
        throw usageError(`--company ${unknown.join(', ')} is not in the platform's logistics-company list (${companies.length} companies; codes are case-sensitive: "xhs logistics-abnormal --companies" lists them); an unknown code answers an empty list, which looks like "none"`,
            hint.some((h) => h.includes('→')) ? `Did you mean: ${hint.filter((h) => h.includes('→')).join('; ')}` : '');
    }
    return codes;
}

// ── rows ──

const pick = (row, fields) => {
    const out = {};
    for (const k of fields) if (row && row[k] !== undefined) out[k] = row[k];
    return out;
};

/** What a caller gets of a record. Left out: the waybill number and the shop's seller id (see the header). expect_compensation_amount, when the platform sends it for a timeout, is 元 (the page prints it with ￥ as is). */
export const ABNORMAL_FIELDS = Object.freeze([
    'id', 'abnormal_type', 'abnormal_type_desc', 'abnormal_level', 'status', 'marked', 'order_id', 'express_company_code', 'express_company_name',
    'shipment_create_time', 'create_time', 'end_time', 'update_time', 'tracking_monitor_id', 'shipment_tracking_id', 'expect_compensation_amount', 'alert_end_dt_format',
]);
export const abnormalRow = (r) => pick(r, ABNORMAL_FIELDS);

/** Every record must name itself and carry what the checks and a caller stand on. */
export function assertAbnormalRows(rows, name = 'the abnormal-logistics list') {
    rows.forEach((r, i) => {
        if (!isObject(r) || typeof r.id !== 'string' || r.id === '') throw changed(`${name}: row ${i + 1} has no id; a row that does not name itself cannot be listed or checked`);
        for (const k of ['abnormal_type', 'status', 'marked', 'shipment_create_time']) if (!finite(r[k])) throw changed(`${name}: record ${r.id} has no numeric ${k}; a missing number is not 0`);
        for (const k of ['order_id', 'express_company_code']) if (typeof r[k] !== 'string' || r[k] === '') throw changed(`${name}: record ${r.id} has no ${k}`);
    });
    return rows;
}

/** The list of one answer: `data` is left out when the count is 0. */
export function abnormalListOf(data, name = 'the abnormal-logistics list') {
    return assertAbnormalRows(listOrEmptyAtZero(data, 'data', name, 'count'), name);
}

const bad = (what, row, why = 'the platform did not apply that filter') => new XhsError('SCHEMA_MISMATCH', `the abnormal-logistics list returned a record that does not satisfy ${what}; ${why}`,
    { hint: `record ${row?.id ?? '?'}. Nothing was returned.` });

/**
 * Check the rows read against the filters that were sent, and REPORT what could and could not be checked (src/filter-report.mjs). A record that cannot satisfy
 * a filter the platform is known to apply means it did not apply it: an error, not a smaller list. All of them are exact here — the platform's behaviour was
 * observed on a real record for each (status, marked, type, company, the two ids, the exclusive window).
 */
export function checkAbnormalRows(rows, f) {
    assertAbnormalRows(rows);
    const entries = [];
    const push = (e) => { entries.push(e); return e; };
    const exact = (filter, asked, rule, holds, describe) => {
        const e = filterEntry(filter, asked, rule);
        for (const r of rows) {
            if (!holds(r)) throw bad(describe, r);
            e.rows_checked += 1;
        }
        return push(settle(e, rows.length));
    };
    exact('status', f.statusIn, `status is one of ${f.statusIn.join(', ')}`, (r) => f.statusIn.includes(r.status), `--status ${f.status}`);
    if (f.marked !== null) exact('processed', f.processed, `marked is ${f.marked}`, (r) => r.marked === f.marked, `--processed ${f.processed}`);
    if (f.types.length) exact('type', f.types, `abnormal_type is one of ${f.types.join(', ')}`, (r) => f.types.includes(r.abnormal_type), `--type ${f.types.join(',')}`);
    if (f.companies.length) exact('company', f.companies, `express_company_code is one of ${f.companies.join(', ')} (case-sensitive)`, (r) => f.companies.includes(r.express_company_code), `--company ${f.companies.join(',')}`);
    if (f.orderId !== '') exact('order id', f.orderId, 'order_id is the one asked', (r) => r.order_id === f.orderId, `--order-id ${f.orderId}`);
    if (f.expressNo !== '') {
        const e = filterEntry('express number', '(hidden)', 'express_no is the one asked');
        for (const r of rows) {
            if (typeof r.express_no !== 'string') { unverifiedRow(e, 'field_missing', 'express_no is absent'); continue; }
            if (r.express_no !== f.expressNo) throw bad('--express-no', r);
            e.rows_checked += 1;
        }
        push(settle(e, rows.length));
    }
    exact('window', f.window.days ? `${f.window.days.start}..${f.window.days.end}` : 'the page\'s 90 days', 'shipment_create_time is strictly inside the window (both bounds exclusive)',
        (r) => r.shipment_create_time > f.window.startMs && r.shipment_create_time < f.window.listEndMs, '--start/--end (the shipment window)');
    return entries;
}

export const ABNORMAL_UNITS = Object.freeze({
    time: 'epoch milliseconds (shipment_create_time is when the package was shipped; create_time when the abnormality was raised; end_time when it ended)',
    money: 'expect_compensation_amount (only on a record the platform expects to pay for) is 元 — the page prints it with ￥ as sent',
    window: 'shipment_start_time / shipment_end_time filter on shipment_create_time with both bounds exclusive; a whole-day --start/--end is widened by 1 ms at each end',
    counts: 'the counts are the platform\'s own for the same status, processed state and window, not narrowed by type, company or ids',
    status: ABNORMAL_STATUS,
    types: ABNORMAL_TYPES,
});
