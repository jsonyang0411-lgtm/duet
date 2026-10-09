// `buyin sample-orders`: the 样品 (sample orders) list of the sample page — BY-12.
//
// Same request the sample page (/dashboard/sample/manager, page "sample") sends, captured 2026-09-28:
// GET /apply_sample_pc_api/order/list?page&pageSize&user_level=-1&status=0&order_type=3 (page counted from 1, 10 rows a page),
// sent three times: without audit_first, with audit_first=false and with audit_first=true (the page reads the shop's default from
// GET /apply_sample_pc_api/order/list_order_params — not made here — and, presumably, repeats its requests with it). status 0 is the 「全部」 tab and
// order_type 3 the tab the page opened on; the page's other tabs and filters were not seen in a request and are not offered.
// 百应 signs it in the page; the HTTP form is not verified.
//
// Answer contract (seen live 2026-09-28, three answers, ALL EMPTY): { st: 0, code: 0, msg: "success", log_id, data: { orders: [], total } }.
// No row has ever been seen. A missing or non-list orders, a row that is not an object, a total that is not a count, or a page
// that holds more rows than its total is SCHEMA_MISMATCH (the read stops at the total and calls itself complete, so a total
// under the rows would end it at once); an empty list is accepted. What a row looks like was only read from the page's
// front-end code, which shows a nested row (order_info, user_info, product_info, status_info, tag_info, connection_info,
// sale_data, … with fields such as order_id, order_type, create_time, nick_name, product_name, sku_price) — the paths were not
// confirmed on a real row.
//
// PERSONAL DATA: a sample order goes to a receiver, so a row may carry the receiver's name, phone and address. Because the row shape
// was never seen, the default output does NOT project rows: each row is reduced to its shape — field names and value types down to
// two levels, no value at all — which is also what a real projection will be written from. --raw returns the rows as the platform sent
// them (receiver details included if it sends them): the caller asks for that explicitly and is responsible for it.
// Rows are de-duplicated by a hash of the whole row (the hash, never the row, is what a duplicate report shows).
//
// Not verified: any non-empty row, the meaning of order_type 3 (the order-type enum values are not in the captured code), audit_first's
// effect, other tabs and statuses, the HTTP form.

import crypto from 'node:crypto';
import { readJson, readList, rowsField, objectField, totalField, LIST_OPTIONS } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mismatch, pagingHelp, pagingOptions, repeatGuard, totalCoversRows } from './authors-common.mjs';

export const options = { ...LIST_OPTIONS, 'audit-first': { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin sample-orders — the 样品 order list of the sample page, rows as shapes unless --raw (read only)

  --audit-first <b>    true | false — the page's 审核优先 mode, sent as given (default: not sent, as the page's first request)
${pagingHelp({ pageSize: 10, maxPages: 5 })}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Lists the sample page's first tab (order_type 3, all statuses). A sample order goes to a receiver, and no row of this list has ever
been seen, so the default rows are shapes only — field names and value types down to two levels, no value; --raw returns the
rows exactly as the platform sends them, receiver details included if it sends them. --page-size is at most 10 (what the page
sends); --max-pages defaults to 5. An empty result means "this tab answered no sample orders", not that the shop has none in
any tab (the status counters of the other scope are in sample-status-counts --all-types). Non-empty rows, the meaning of
order_type 3, other tabs and the HTTP form were not verified.
`;

/** One list answer: rows and total, checked against the contract above. */
export function samplePage(json, what = '样品订单') {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'orders', what);
    list.forEach((row, i) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw mismatch(what, `row ${i} of "orders" is not an object`);
    });
    const total = totalField(data, 'total', what);
    totalCoversRows(what, list, total);
    return { list, total };
}

const typeName = (v) => (v === null ? 'null' : Array.isArray(v) ? 'list' : typeof v);

function shapeAt(obj, depth) {
    return Object.fromEntries(Object.keys(obj).sort().map((k) => {
        const v = obj[k];
        if (depth > 1 && v && typeof v === 'object' && !Array.isArray(v)) return [k, shapeAt(v, depth - 1)];
        return [k, typeName(v)];
    }));
}

/** A row as its shape: keys and value types, two levels deep, no value. (One argument only: it is used with Array.map.) */
export function rowShape(row) {
    return shapeAt(row, 2);
}

const rowHash = (row) => crypto.createHash('sha1').update(JSON.stringify(row)).digest('hex').slice(0, 16);

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const audit = opts['audit-first'];
    if (audit !== undefined && audit !== 'true' && audit !== 'false') throw usageError(`--audit-first must be true or false (got "${audit}")`);
    const paging = pagingOptions(opts, { pageSize: 10, maxPages: 5 });
    const t = await makeTransport(site, opts, ctx);
    const guard = repeatGuard('百应样品订单', rowHash);
    try {
        const list = await readList({
            name: '百应样品订单', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site, path: '/apply_sample_pc_api/order/list',
                    query: { page: String(page), pageSize: String(pageSize), user_level: '-1', status: '0', order_type: '3', ...(audit === undefined ? {} : { audit_first: audit }) },
                });
                const what = `样品订单 page ${page}`;
                const answer = samplePage(await readJson(t, site, request, { what }), what);
                guard(page, answer.list);
                return answer;
            },
            rowKey: rowHash,
            project: opts.raw ? null : rowShape,
        });
        return {
            result: {
                site: site.id, command: 'sample-orders', scope: { orderType: 3, status: 0, userLevel: -1, auditFirst: audit === undefined ? null : audit === 'true' },
                rowsAre: opts.raw ? 'the platform\'s rows as sent' : 'shapes only (field names and value types); --raw returns the rows', ...list,
            },
        };
    } finally {
        t.close();
    }
}
