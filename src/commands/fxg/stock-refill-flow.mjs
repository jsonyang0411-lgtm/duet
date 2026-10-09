// `fxg stock-refill-flow`: the stock-refill FLOW — the records of stock the platform gave back after an order closed (库存管理 › 库存回补 › 库存回补流水): which order, which product / SKU, how many, what kind of
// change, when. MODULE-MAP FX-04 (库存回补). Read only; it is what explains a stock that moved by itself around a `fxg stock-set` and it shows what the `fxg stock-refill` / `fxg stock-refill-exchange` switches did.
//
// EVIDENCE GRADE B (the page's own code; no capture holds a request or an answer of this endpoint — evidence request R14 in the handoff). Read in the local script store (ffa-order,
// async/stock-manage-entry.95a48ad1.js, 2026-09-30; every offset is a raw character offset into the file):
//   - the flow component `et` (raw offset 19264): a search form and a table through the wrapper module 62507 (`ee.A`, raw offset 3516: `searchOptions` + `tableOptions`). The form's fields: 订单编号 `field:"order_id"` (a text input,
//     raw offset 19384), 商品ID `field:"product_id"` (a text input, 19484) and 变更时间 `field:"begin_time,end_time"` (a date-time range, `format:"YYYY-MM-DD HH:mm:ss", showTime:!0`, 19516; no initial value: with nothing
//     chosen no time is sent). The table (raw offset 19876): `apiConfig:"/stock/increase/flow"` — no apiMethod, so a GET — `rowKey:"order_id"`, `emptyText:"暂无库存回补流水"`, page sizes `defaultPageSize:20,
//     pageSizeOptions:["20","50"]` (22198); its columns: `product_info` (商品信息: `product_info.img`, `.product_name`, `.sku_info` × the row's `stock_num` and `.product_id`, raw offsets 19998-21500), `stock_num`
//     (可售库存变更, printed as "+" and the number, 21568 and 21777), `increase_type` (变更类型, printed as it is, 21799), `order_id` (订单号), `increase_time` (变更时间, printed as it is, 22111);
//   - the request the table sends: the hook module 12261 (async/7782.c552d9d0.js, raw offset 105; the fetch at raw offset 2328: `eS(n,{page:eg,pageSize:eh,...o})`) — `page` counted from 0, `pageSize`, then the search form's
//     values through module 74743's `OJ` (stock-manage-entry.95a48ad1.js raw offset 6927; `p` at 7811, `f` at 7750): a key written "a,b" is split in two and a date-time is sent as `Math.floor(e.unix())`, i.e. UNIX SECONDS
//     (the format string is only how the picker shows it), empty values are left out; the GET goes through the ffa-order request module, whose common query is appid=1, _bid=ffa_order, aid=4272 (the captured
//     GET /stock/increase/exclude of the same page carries exactly those);
//   - the answer envelope is the one the same hook reads for every list of that app: `{ data: [rows], page, size, total }` (module 12261: `t=e.data, r=e.page, u=e.size, l=e.total`); checked strictly here.
// Request: GET /stock/increase/flow?page=<0..>&pageSize=<20|50>[&order_id=…][&product_id=…][&begin_time=<unix>&end_time=<unix>]&appid=1&_bid=ffa_order&aid=4272.
//
// Units and meanings, only as far as the page's code goes: stock_num is a count of items given back (the page prints "+N"); increase_type and increase_time are printed by the page exactly as the platform sent
// them, so they are shown as sent (the tool does not know their vocabulary or whether the time is text or unix seconds — a number is shown as a number, text as text). Not seen: any answer of this endpoint,
// what increase_type holds, whether one order can appear in several rows (the page's row key is the order id alone; this command's duplicate check uses the whole row identity), the platform's cap on page sizes
// above 50, how far back the flow goes.
// The filters are the platform's to honour, and none has been seen working: --order-id and --product-id are checked against the rows that come back (a row of another order / product is listed in
// `unmatchedRows`, the read is not called complete and a note says so); the time range is not re-checked (how increase_time is written is not established).

import { usageError } from '../../errors.mjs';
import {
    LIST_HELP, LIST_OPTIONS, beijingTime, listOptions, readJson, readList, rowsField, schemaMismatch, totalField,
} from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ORDER_QUERY, filterAudit, withFilterAudit } from './stock-alarm-common.mjs';

export const FLOW_PATH = '/stock/increase/flow';
/** The page's own page sizes are 20 (its default) and 50. */
export const FLOW_DEFAULT_PAGE_SIZE = 20;
export const FLOW_MAX_PAGE_SIZE = 50;

export const options = {
    'order-id': { type: 'string' }, 'product-id': { type: 'string' }, 'begin-time': { type: 'string' }, 'end-time': { type: 'string' },
    ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-refill-flow — the stock-refill flow: stock given back after an order closed — which order, which product / SKU, how many, when (read only)

  --order-id <id>      only this order (digits; the page's 订单编号 box)
  --product-id <id>    only this product (digits; the page's 商品ID box)
  --begin-time <t>     only changes from this time on, Beijing time: YYYY-MM-DD HH:mm:ss, or YYYY-MM-DD for 00:00:00. Give --end-time with it (the page's 变更时间 is one range)
  --end-time <t>       only changes up to this time, Beijing time: YYYY-MM-DD HH:mm:ss, or YYYY-MM-DD for 23:59:59
${LIST_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request is the one the 库存管理 page's 库存回补流水 table makes: GET /stock/increase/flow, page counted from 0, pageSize 20 by default (the page's options are 20 and 50; at most ${FLOW_MAX_PAGE_SIZE}),
the times as unix seconds. rows: orderId, productId, productName, skuInfo (the platform's spec text), stockNum (the count given back, "+N" on the page), increaseType and increaseTime (both as the
platform sent them: their vocabulary is not established), nothing else of the row (--raw keeps the whole row). An empty result is a real empty list (no flow matches), never a failed read.
Evidence grade B: the request and the answer's fields come from the page's code; no capture holds an answer of this endpoint (the answer is checked strictly and a changed shape is SCHEMA_MISMATCH).
The HTTP form is unverified.
--order-id and --product-id are held against the rows that come back: a platform that did not honour one would answer the whole flow, and a row of another order / product is kept but named in
unmatchedRows, the read is then not complete (complete false) and a note says so. The time range is the platform's and is not re-checked here (how increase_time is written is not established).
`;

// -------------------------------------------------------------------------------------------------------------------------
// The filter

/** A Beijing-time text as unix seconds: 'YYYY-MM-DD HH:mm:ss', or 'YYYY-MM-DD' (00:00:00 for a begin, 23:59:59 for an end); a usage error for anything else, including a day that does not exist. */
export function beijingSeconds(text, { end = false, label }) {
    const m = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}:\d{2}))?$/.exec(String(text));
    if (m === null) throw usageError(`--${label} must be YYYY-MM-DD HH:mm:ss or YYYY-MM-DD, Beijing time (got ${JSON.stringify(String(text)).slice(0, 44)})`);
    const time = m[2] ?? (end ? '23:59:59' : '00:00:00');
    const at = Date.parse(`${m[1]}T${time}+08:00`);
    // Date.parse reads 2026-02-30 as March 2 and 25:00:00 as invalid: only a moment that prints back as what was typed is one
    if (Number.isNaN(at) || beijingTime(at / 1000) !== `${m[1]} ${time}`) throw usageError(`--${label}: "${String(text).slice(0, 30)}" is not a real moment (YYYY-MM-DD HH:mm:ss, Beijing time)`);
    return at / 1000;
}

const idOption = (opts, name) => {
    if (opts[name] === undefined) return null;
    if (!/^[1-9]\d{0,31}$/.test(opts[name])) throw usageError(`--${name} must be an id (digits, no leading zero; got ${JSON.stringify(String(opts[name])).slice(0, 44)})`);
    return opts[name];
};

/** The search form's values as this command sends them: only what was asked for. */
export function readFilter(opts) {
    const filter = { orderId: idOption(opts, 'order-id'), productId: idOption(opts, 'product-id'), window: null };
    if ((opts['begin-time'] === undefined) !== (opts['end-time'] === undefined)) {
        throw usageError('--begin-time and --end-time go together: the page\'s 变更时间 is one range, and a request with only one end of it is not one the page makes');
    }
    if (opts['begin-time'] !== undefined) {
        const start = beijingSeconds(opts['begin-time'], { label: 'begin-time' });
        const end = beijingSeconds(opts['end-time'], { end: true, label: 'end-time' });
        if (start > end) throw usageError('--begin-time is after --end-time');
        filter.window = { start, end };
    }
    return filter;
}

/** The flow list request: page counted from 0, the search form's values (times as unix seconds) and the ffa-order common query. */
export function flowRequest(site, { page, pageSize, filter }) {
    const query = { page: String(page), pageSize: String(pageSize) };
    if (filter.orderId !== null) query.order_id = filter.orderId;
    if (filter.productId !== null) query.product_id = filter.productId;
    if (filter.window !== null) { query.begin_time = String(filter.window.start); query.end_time = String(filter.window.end); }
    return buildRequest({ site, path: FLOW_PATH, query: { ...query, ...ORDER_QUERY } });
}

// -------------------------------------------------------------------------------------------------------------------------
// The answer

const DIGITS = /^[1-9]\d{0,31}$/;
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const absent = (v) => v === undefined || v === null;

function idText(v, label, what) {
    if (typeof v === 'string' && DIGITS.test(v)) return v;
    if (Number.isSafeInteger(v) && v > 0) return String(v);
    throw schemaMismatch(what, `${label} is ${kindOf(v)}${typeof v === 'number' || typeof v === 'string' ? ' (not a usable id)' : ''}, not a digit string or a whole number JavaScript reads exactly`);
}

/** One row of the answer, checked (see the header). Text and numbers the page prints as they are stay what they were. */
export function parseFlowRow(row, what, where) {
    const orderId = idText(row.order_id, `${where}: order_id`, what);
    const info = row.product_info;
    if (info === null || typeof info !== 'object' || Array.isArray(info)) throw schemaMismatch(what, `${where}: "product_info" is ${kindOf(info)}, not an object`);
    const productId = idText(info.product_id, `${where}: product_info.product_id`, what);
    if (!absent(info.product_name) && typeof info.product_name !== 'string') throw schemaMismatch(what, `${where}: product_info.product_name is ${kindOf(info.product_name)}, not text`);
    if (!absent(info.sku_info) && typeof info.sku_info !== 'string') throw schemaMismatch(what, `${where}: product_info.sku_info is ${kindOf(info.sku_info)}, not text`);
    if (!Number.isSafeInteger(row.stock_num)) throw schemaMismatch(what, `${where}: stock_num is ${kindOf(row.stock_num)}, not a whole number (the page prints it as "+N")`);
    for (const key of ['increase_type', 'increase_time']) {
        const v = row[key];
        if (!absent(v) && typeof v !== 'string' && typeof v !== 'number') throw schemaMismatch(what, `${where}: ${key} is ${kindOf(v)}, not text or a number (the page prints it as it is)`);
    }
    return {
        orderId, productId, productName: info.product_name ?? null, skuInfo: info.sku_info ?? null, stockNum: row.stock_num,
        increaseType: row.increase_type ?? null, increaseTime: row.increase_time ?? null, row,
    };
}

/** The rows and total of one answer of the flow list, checked against the contract in the header. */
export function flowPage(json, what = '库存回补流水') {
    const list = rowsField(json, 'data', what, { id: 'order_id' });
    const total = totalField(json, 'total', what);
    return { list: list.map((row, i) => parseFlowRow(row, what, `row ${i} of "data"`)), total };
}

/** What the command shows for a row. */
export function flowRow(r) {
    return { orderId: r.orderId, productId: r.productId, productName: r.productName, skuInfo: r.skuInfo, stockNum: r.stockNum, increaseType: r.increaseType, increaseTime: r.increaseTime };
}

/** One row's identity for the duplicate check: the page keys rows by the order id alone, but an order may give several SKUs back, so the whole row counts (readable, because it is what a duplicate is reported by). */
const identity = (r) => [r.orderId, r.productId, r.skuInfo ?? '', r.stockNum, r.increaseType ?? '', r.increaseTime ?? ''].join(' | ');

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const filter = readFilter(opts);
    const paging = listOptions(opts, { defaultPageSize: FLOW_DEFAULT_PAGE_SIZE, maxPageSize: FLOW_MAX_PAGE_SIZE });
    const audit = filterAudit([
        ...(filter.orderId === null ? [] : [{ name: '--order-id', ok: (r) => r.orderId === filter.orderId }]),
        ...(filter.productId === null ? [] : [{ name: '--product-id', ok: (r) => r.productId === filter.productId }]),
    ]);
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '抖店库存回补流水', ...paging, firstPage: 0,
            readPage: async (page, pageSize) => {
                const what = `库存回补流水 page ${page}`;
                return flowPage(await readJson(t, site, flowRequest(site, { page, pageSize, filter }), { what }), what);
            },
            rowKey: identity,
            project: (r) => {
                audit.check(r, r.orderId);
                return opts.raw ? r.row : flowRow(r);
            },
        });
        return {
            result: {
                site: site.id, command: 'stock-refill-flow',
                filter: {
                    orderId: filter.orderId, productId: filter.productId,
                    window: filter.window === null ? null : { from: beijingTime(filter.window.start), to: beijingTime(filter.window.end) },
                },
                ...withFilterAudit(list, audit, ctx),
            },
        };
    } finally {
        t.close();
    }
}
