// `fxg stock-alarm-records`: the custom stock alarm RECORDS — which products / SKUs raised an alarm, since when, why, and how long it lasted (库存管理 › 自定义预警 › 预警记录).
// MODULE-MAP FX-04 (库存预警). Read only; the records the rules of `fxg stock-alarm-set` produce.
//
// EVIDENCE GRADE B (the page's own code; no capture holds an answer of this endpoint — evidence request R13 in the handoff). Read in the local script store (ffa-order,
// async/stock-manage-entry.95a48ad1.js, 2026-09-29; every offset is a raw character offset):
//   - the records table (`te` at raw offset 39258, its `apiConfig` at 39705): `rowKey:"alarm_record_id", startPage:0, pageSize:10, fields:eR, columns:e5, apiConfig:"/stock/alarm/custom_record_list"` — no apiMethod, so a
//     GET through the ffa-order request module (the same table component and helper as the rules list); page sizes 10 and 20 (`pageSizeOptions:["10","20"]`); the request the table sends is its
//     paging (page from 0, pageSize) plus the search form's values after `formatRequest` (raw offset 39749): `alarm_time` (a number of days, 7 or 30) becomes `start_time` / `end_time`
//     (unix seconds; `eH(n)` at raw offset 29088 is [00:00:00 of today minus n-1 days, 23:59:59 of today]) and is dropped, `custom_alarm_subject_type` (1 商品库存预警, 2 SKU库存预警,
//     3 SKU售罄预警, 4 商品缺货率预警) becomes `custom_alarm_type` + `custom_subject_type` through `eV` (raw offset 29189: 1 → 1/1, 2 → 1/2, 3 → 2/2, 4 → 3/1) and is dropped, `setting_source_list` is
//     comma-joined (choosing 商家 = 5 adds 4, 3, 0 in front of the other choices and drops the 5), `appear_reason_list` is comma-joined; `skip_ignore: "1"` (the quick filter 「不展示已忽略的预警」,
//     ON by default: raw offset 27663) and `alarm_status` ("1" 预警中, "2" 已解除预警, "3" 已失效) go as they are. The page's default window is 近7天 (`alarm_time` initial value 7; cleared = no window);
//   - a record (columns `e5`, raw offset 35895; the alarm content text `e2` at 34256, the enums `eh` / `ef` / `ep` at 25568 / 25850 / 25949): custom_alarm_type (1 库存值预警, 2 售罄预警, 3 缺货率预警), custom_subject_type (1 商品, 2 SKU), ignored (boolean), alarm_status (1 / 2 / 3),
//     product_info { product_id, product_name }, sku_info { sku_id } (none: a product record), custom_alarm_threshold (a stock count; for type 3 the page prints it with %), loss_gmv (printed as
//     「预计损失GMV{loss_gmv}元」: yuan as sent, falsy = none), setting_source (0 自定义, 3 全店SKU, 4 全店商品 — all shown as 商家 —, 1 行业, 2 平台, 5 商家), appear_reason (trade 交易下单,
//     trade_reverse 交易回补, backend 商家操作库存, modify_threshold 商家修改阈值), alarm_appear_time (unix seconds), ignore_reason, actions (["ignore", "replenish", "show_ignore_reason"]).
//     The request class adds appid, _bid (`ffa_order`) and aid (`4272`) (the captured GETs of the same app carry exactly those).
//   - ONE COMBINATION THE PAGE NEVER SENDS AS THIS COMMAND WOULD: when a 预警类型 (kind) is chosen, `formatRequest` RETURNS right after mapping it (raw offset 39900: `if(e.custom_alarm_subject_type)return(0,e6.omit)(…)`), BEFORE the code
//     that comma-joins `setting_source_list` (with 商家 expanded) and `appear_reason_list` (raw offsets 39900-40450) — so with a kind and a source / reason chosen the page sends those two as the raw
//     lists its form holds, in a serialisation this tool has not seen. --kind together with --source or --reason is therefore refused (a usage error, before anything is sent): no request form of
//     that combination has been observed, and an answer filtered some other way than the page's would look like a complete read. Each of them alone (and --kind with --status / --days) is the page's own form.
// The answer envelope is the one the same table component reads for every list of that app ({ data: [rows], total }); it is checked strictly (the fields this command relies on must be
// there and of the type the page's code implies, the others may be missing) and a changed answer is SCHEMA_MISMATCH. Not seen: any answer of this endpoint, the platform's cap on page sizes above 20,
// whether a record that was ignored keeps its alarm_status, whether records older than the window (30 days is the page's largest) can be asked for.
// The filters are the platform's to honour, and none has been seen working: the ones whose meaning is exact — --status, --kind, --reason, --source and the default that leaves ignored records out — are checked
// against the rows that come back (a row that does not belong is listed in `unmatchedRows`, the read is not called complete and a note says so); a field the row does not carry cannot be held against a
// filter. The time window is not re-checked (what the platform measures it on is not established).

import { usageError } from '../../errors.mjs';
import {
    LIST_HELP, LIST_OPTIONS, beijingDate, beijingTime, listOptions, readJson, readList, rowsField, schemaMismatch, totalField,
} from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { KIND_OF_TYPE, ORDER_QUERY, canonDecimal, filterAudit, withFilterAudit } from './stock-alarm-common.mjs';

export const RECORDS_PATH = '/stock/alarm/custom_record_list';
/** The page's own page sizes are 10 and 20. */
export const RECORDS_PAGE_SIZE = 20;

/** --kind: the page's four 预警类型 choices and what its `eV` turns each into. */
export const KINDS = Object.freeze({
    'product-stock': { custom_alarm_type: '1', custom_subject_type: '1' },
    'sku-stock': { custom_alarm_type: '1', custom_subject_type: '2' },
    'sku-sold-out': { custom_alarm_type: '2', custom_subject_type: '2' },
    'product-shortage-rate': { custom_alarm_type: '3', custom_subject_type: '1' },
});
/** --source: the page's 规则来源 choices (商家 = 5, 行业 = 1, 平台 = 2). */
const SOURCES = Object.freeze({ merchant: 5, industry: 1, platform: 2 });
/** What the page adds in front of the other choices when 商家 is chosen: 全店商品 = 4, 全店SKU = 3, 自定义 = 0. */
const MERCHANT_SOURCES = [4, 3, 0];
const REASONS = ['trade', 'trade_reverse', 'backend', 'modify_threshold'];
const STATUS_NAME = Object.freeze({ 1: 'in-alarm', 2: 'cleared', 3: 'void' });
const SUBJECT_NAME = Object.freeze({ 1: 'product', 2: 'sku' });

export const options = {
    status: { type: 'string' }, days: { type: 'string' }, 'include-ignored': { type: 'boolean' }, kind: { type: 'string' }, source: { type: 'string' }, reason: { type: 'string' },
    ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-alarm-records — the custom stock alarm records: which products / SKUs raised an alarm, since when and why (read only)

  --status <1|2|3>     only records in this state: 1 in alarm (预警中), 2 cleared (已解除预警), 3 void (已失效); default all
  --days <7|30|all>    the alarm time window, counted the page's way: from 00:00:00 of the day n-1 days back (n = 7 or 30, today counts as one) to 23:59:59 today, Beijing time;
                       default 7 (the page's default), all = no window
  --include-ignored    also the records that were ignored (the page hides them by default: 「不展示已忽略的预警」)
  --kind <kind>        only one alarm kind: product-stock, sku-stock, sku-sold-out or product-shortage-rate (the page's 预警类型). Not together with --source or --reason (see below)
  --source <a,b,…>     only rules from these sources: merchant, industry, platform (the page's 规则来源). Not together with --kind
  --reason <a,b,…>     only these reasons: trade (交易下单), trade_reverse (交易回补), backend (商家操作库存), modify_threshold (商家修改阈值) (the page's 预警命中原因). Not together with --kind
${LIST_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

GET /stock/alarm/custom_record_list, the 库存管理 page's 自定义预警 record list (the page sizes are 10 and 20: --page-size takes at most ${RECORDS_PAGE_SIZE}, default 10). rows: alarmRecordId, kind (stock /
sold-out / shortage-rate, from the platform's alarm type; null for an unknown one), alarmType, subject (product / sku), status and statusName (in-alarm / cleared / void), ignored and ignoreReason,
productId, productName, skuId (null for a product record), threshold (a stock count for kind stock, a percentage for shortage-rate; null when none), lossGmv (yuan as the platform sent it: the page
prints 「预计损失GMV…元」), settingSource and sourceName (merchant / industry / platform), appearReason (the platform's words: trade, trade_reverse, backend, modify_threshold), appearTime (Beijing time)
and actions. An empty result is a real empty list (no record matches), never a failed read. Evidence grade B: the request and the answer's fields come from the page's code; no capture holds an
answer of this endpoint (the answer is checked strictly and a changed shape is SCHEMA_MISMATCH). The HTTP form is unverified.
--status, --kind, --reason, --source and the default that hides ignored records are held against the rows that come back: a platform that did not honour one would answer more than was asked, and a row
that does not belong is kept but named in unmatchedRows, the read is then not complete (complete false) and a note says so. A row that lacks the field a filter is about is not held against it. The time
window is the platform's and is not re-checked here (what it is measured on is not established).
--kind with --source or --reason is refused (exit 2, nothing sent): when the page's form has a 预警类型 chosen, its own request builder returns before it joins the 规则来源 / 预警命中原因 choices
(it sends them as raw lists), so no request form of that combination has been observed and an answer filtered some other way than the page's would look like a complete read. Run them apart: each
row says its own kind, sourceName and appearReason.
`;

/**
 * The alarm time window the page's `eH(n)` builds, in unix seconds, for "today" in Beijing time (the platforms' own time zone): from 00:00:00 of the day n - 1 days back to 23:59:59 today.
 */
export function alarmWindow(days, now = Date.now()) {
    const today = beijingDate(0, now);
    return { start: Date.parse(`${today}T00:00:00+08:00`) / 1000 - (days - 1) * 86400, end: Date.parse(`${today}T23:59:59+08:00`) / 1000 };
}

/** The page's `setting_source_list` text for the chosen sources (names as --source takes them, in the order given): 商家 adds 全店商品 / 全店SKU / 自定义 in front and drops itself. */
export function sourceListText(names) {
    const chosen = names.map((n) => SOURCES[n]);
    const list = chosen.includes(SOURCES.merchant) ? [...MERCHANT_SOURCES, ...chosen].filter((v) => v !== SOURCES.merchant) : chosen;
    return list.join(',');
}

/** The search form's values as the request sends them: only what was asked for (the paging and the common query are added by the request builder). */
export function readFilter(opts, now = Date.now()) {
    const filter = { status: null, days: 7, includeIgnored: opts['include-ignored'] === true, kind: null, sources: null, reasons: null, window: null };
    if (opts.status !== undefined) {
        if (!['1', '2', '3'].includes(opts.status)) throw usageError(`--status must be 1 (in alarm), 2 (cleared) or 3 (void) (got ${JSON.stringify(String(opts.status)).slice(0, 40)})`);
        filter.status = opts.status;
    }
    if (opts.days !== undefined) {
        if (!['7', '30', 'all'].includes(opts.days)) throw usageError(`--days must be 7, 30 or all (got ${JSON.stringify(String(opts.days)).slice(0, 40)})`);
        filter.days = opts.days === 'all' ? null : Number(opts.days);
    }
    if (filter.days !== null) filter.window = alarmWindow(filter.days, now);
    if (opts.kind !== undefined) {
        if (!Object.hasOwn(KINDS, opts.kind)) throw usageError(`--kind must be one of ${Object.keys(KINDS).join(', ')} (got ${JSON.stringify(String(opts.kind)).slice(0, 40)})`);
        filter.kind = opts.kind;
    }
    const names = (name, allowed) => {
        const parts = String(opts[name]).split(',');
        if (parts.some((p) => !allowed.includes(p))) throw usageError(`--${name} takes ${allowed.join(', ')}, comma-separated (got ${JSON.stringify(String(opts[name])).slice(0, 60)})`);
        if (new Set(parts).size !== parts.length) throw usageError(`--${name} names the same value twice (${JSON.stringify(String(opts[name])).slice(0, 60)})`);
        return parts;
    };
    if (opts.source !== undefined) filter.sources = names('source', Object.keys(SOURCES));
    if (opts.reason !== undefined) filter.reasons = names('reason', REASONS);
    // the page's request builder returns before it joins these two when a kind is chosen: that combination has no request form seen on the wire (see the header)
    if (filter.kind !== null && (filter.sources !== null || filter.reasons !== null)) {
        throw usageError(`--kind cannot be combined with ${[filter.sources !== null ? '--source' : null, filter.reasons !== null ? '--reason' : null].filter(Boolean).join(' or ')}: with a 预警类型 chosen the page's own request builder returns before it joins `
            + 'the 规则来源 / 预警命中原因 choices, so no request form of that combination has been observed and its answer could be filtered some other way than the page\'s',
        'Run them apart (--kind alone, or --source / --reason alone): every row says its own kind, sourceName and appearReason.');
    }
    return filter;
}

/** The records list request: page counted from 0, the search form's values the page's `formatRequest` builds, and the ffa-order common query. */
export function recordsRequest(site, { page, pageSize, filter }) {
    const query = { page: String(page), pageSize: String(pageSize) };
    if (!filter.includeIgnored) query.skip_ignore = '1';
    if (filter.kind !== null) Object.assign(query, KINDS[filter.kind]);
    if (filter.status !== null) query.alarm_status = filter.status;
    if (filter.window !== null) { query.start_time = String(filter.window.start); query.end_time = String(filter.window.end); }
    if (filter.sources !== null) query.setting_source_list = sourceListText(filter.sources);
    if (filter.reasons !== null) query.appear_reason_list = filter.reasons.join(',');
    return buildRequest({ site, path: RECORDS_PATH, query: { ...query, ...ORDER_QUERY } });
}

const DIGITS = /^[1-9]\d{0,31}$/;
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const absent = (v) => v === undefined || v === null;

function idText(v, label, what) {
    if (typeof v === 'string' && DIGITS.test(v)) return v;
    if (Number.isSafeInteger(v) && v > 0) return String(v);
    throw schemaMismatch(what, `${label} is ${kindOf(v)}${typeof v === 'number' || typeof v === 'string' ? ' (not a usable id)' : ''}, not a digit string or a whole number JavaScript reads exactly`);
}

function wholeNumber(v, label, what, { optional = false } = {}) {
    if (optional && absent(v)) return null;
    if (!Number.isSafeInteger(v)) throw schemaMismatch(what, `${label} is ${kindOf(v)}, not a whole number`);
    return v;
}

/** One record of the answer, checked (see the header). */
export function parseRecordRow(row, what, where) {
    const alarmRecordId = idText(row.alarm_record_id, `${where}: alarm_record_id`, what);
    const info = row.product_info;
    if (info === null || typeof info !== 'object' || Array.isArray(info)) throw schemaMismatch(what, `${where}: "product_info" is ${kindOf(info)}, not an object`);
    if (typeof info.product_id !== 'string' || !DIGITS.test(info.product_id)) throw schemaMismatch(what, `${where}: product_info.product_id is ${kindOf(info.product_id)}, not a digit string`);
    if (!absent(info.product_name) && typeof info.product_name !== 'string') throw schemaMismatch(what, `${where}: product_info.product_name is ${kindOf(info.product_name)}, not text`);
    const alarmType = wholeNumber(row.custom_alarm_type, `${where}: custom_alarm_type`, what);
    const status = wholeNumber(row.alarm_status, `${where}: alarm_status`, what);
    const subject = wholeNumber(row.custom_subject_type, `${where}: custom_subject_type`, what, { optional: true });
    if (!absent(row.ignored) && typeof row.ignored !== 'boolean') throw schemaMismatch(what, `${where}: ignored is ${kindOf(row.ignored)}, not true or false`);
    if (!absent(row.ignore_reason) && typeof row.ignore_reason !== 'string') throw schemaMismatch(what, `${where}: ignore_reason is ${kindOf(row.ignore_reason)}, not text`);
    let skuId = null;
    const sku = row.sku_info;
    if (!absent(sku)) {
        if (typeof sku !== 'object' || Array.isArray(sku)) throw schemaMismatch(what, `${where}: "sku_info" is ${kindOf(sku)}, not an object`);
        // the page: `null == a ? void 0 : a.sku_id` — a falsy sku_id is a product record
        if (sku.sku_id !== undefined && sku.sku_id !== null && sku.sku_id !== '' && sku.sku_id !== 0) skuId = idText(sku.sku_id, `${where}: sku_info.sku_id`, what);
    }
    let threshold = null;
    const t = row.custom_alarm_threshold;
    if (!absent(t) && t !== '') {
        threshold = canonDecimal(t);
        if (threshold === null) throw schemaMismatch(what, `${where}: custom_alarm_threshold is ${kindOf(t)}, not a plain non-negative number`);
    }
    let lossGmv = null;
    const loss = row.loss_gmv;
    if (!absent(loss) && loss !== '') {
        if (!(typeof loss === 'number' && Number.isFinite(loss)) && !(typeof loss === 'string' && /^-?\d+(\.\d+)?$/.test(loss))) {
            throw schemaMismatch(what, `${where}: loss_gmv is ${kindOf(loss)}, not a number the page can print`);
        }
        lossGmv = loss;
    }
    const source = wholeNumber(row.setting_source, `${where}: setting_source`, what, { optional: true });
    if (!absent(row.appear_reason) && typeof row.appear_reason !== 'string') throw schemaMismatch(what, `${where}: appear_reason is ${kindOf(row.appear_reason)}, not text`);
    const appear = row.alarm_appear_time;
    if (!absent(appear) && !(Number.isSafeInteger(appear) && appear >= 0)) throw schemaMismatch(what, `${where}: alarm_appear_time is ${kindOf(appear)}, not unix seconds`);
    if (!absent(row.actions) && (!Array.isArray(row.actions) || row.actions.some((a) => typeof a !== 'string'))) throw schemaMismatch(what, `${where}: actions is ${kindOf(row.actions)}, not a list of text`);
    return {
        alarmRecordId, alarmType, subject, status, ignored: row.ignored === true, ignoreReason: row.ignore_reason ?? null, productId: info.product_id, productName: info.product_name ?? null,
        skuId, threshold, lossGmv, source, appearReason: row.appear_reason ?? null, appearTime: appear ?? null, actions: row.actions ?? null, row,
    };
}

/** The rows and total of one answer of the records list, checked against the contract in the header. */
export function recordsPage(json, what = '自定义库存预警记录') {
    const list = rowsField(json, 'data', what, { id: 'alarm_record_id' });
    const total = totalField(json, 'total', what);
    return { list: list.map((row, i) => parseRecordRow(row, what, `row ${i} of "data"`)), total };
}

/** The platform's 规则来源 as one of three names (0, 3, 4 and 5 are all the shop's own rules: the page shows 商家 for them); an unknown number has no name. */
function sourceName(n) {
    if (n === 1) return 'industry';
    if (n === 2) return 'platform';
    return n === 0 || n === 3 || n === 4 || n === 5 ? 'merchant' : null;
}

/** What the command shows for a record. */
export function recordRow(r) {
    return {
        alarmRecordId: r.alarmRecordId, kind: Object.hasOwn(KIND_OF_TYPE, r.alarmType) ? KIND_OF_TYPE[r.alarmType] : null, alarmType: r.alarmType,
        subject: r.subject !== null && Object.hasOwn(SUBJECT_NAME, r.subject) ? SUBJECT_NAME[r.subject] : null,
        status: r.status, statusName: Object.hasOwn(STATUS_NAME, r.status) ? STATUS_NAME[r.status] : null, ignored: r.ignored, ignoreReason: r.ignoreReason,
        productId: r.productId, productName: r.productName, skuId: r.skuId, threshold: r.threshold, lossGmv: r.lossGmv,
        settingSource: r.source, sourceName: r.source === null ? null : sourceName(r.source), appearReason: r.appearReason, appearTime: r.appearTime === null ? null : beijingTime(r.appearTime), actions: r.actions,
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const filter = readFilter(opts);
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: RECORDS_PAGE_SIZE });
    const audit = filterAudit([
        ...(filter.status === null ? [] : [{ name: '--status', ok: (r) => r.status === Number(filter.status) }]),
        ...(filter.kind === null ? [] : [{
            name: '--kind',
            ok: (r) => r.alarmType === Number(KINDS[filter.kind].custom_alarm_type) && (r.subject === null || r.subject === Number(KINDS[filter.kind].custom_subject_type)),
        }]),
        ...(filter.reasons === null ? [] : [{ name: '--reason', ok: (r) => r.appearReason === null || filter.reasons.includes(r.appearReason) }]),
        ...(filter.sources === null ? [] : [{ name: '--source', ok: (r) => r.source === null || filter.sources.includes(sourceName(r.source)) }]),
        ...(filter.includeIgnored ? [] : [{ name: 'ignored records (left out unless --include-ignored)', ok: (r) => r.ignored !== true }]),
    ]);
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '抖店自定义库存预警记录', ...paging, firstPage: 0,
            readPage: async (page, pageSize) => {
                const what = `自定义库存预警记录 page ${page}`;
                return recordsPage(await readJson(t, site, recordsRequest(site, { page, pageSize, filter }), { what }), what);
            },
            rowKey: (r) => r.alarmRecordId,
            project: (r) => {
                audit.check(r, r.alarmRecordId);
                return opts.raw ? r.row : recordRow(r);
            },
        });
        return {
            result: {
                site: site.id, command: 'stock-alarm-records',
                filter: {
                    status: filter.status === null ? null : Number(filter.status), days: filter.days, includeIgnored: filter.includeIgnored, kind: filter.kind, sources: filter.sources, reasons: filter.reasons,
                    window: filter.window === null ? null : { from: beijingTime(filter.window.start), to: beijingTime(filter.window.end) },
                },
                ...withFilterAudit(list, audit, ctx),
            },
        };
    } finally {
        t.close();
    }
}
