// `fxg order-remarks`: the seller remark and the flag (旗帜) of specific orders — the state `fxg order-remark` changes and
// reads back. Read only.
//
// Request. The 订单管理 page's own list request (captured 2026-09-28): GET /api/order/searchlist with page=0, pageSize,
// order_by=create_time, order=desc, tab=all, appid=1, _bid=ffa_order, aid=4272 (the page's signing SDK adds a_bogus / verifyFp / fp on the way out; the
// app's own request class adds __token and _lid, which this tool does not send: the reads of this app are answered without them).
// ONE order is asked for by adding `order_id=<shop order id>`, the page's precise search on 「订单编号」:
//   - the order list's form field is named order_id (ffa-order 9444.d0009c93.js, raw offset 28728: the URL parameters
//     tab / order_id / order_status / order_tag / cancel_type are read into the search form, labelled "URL参数 => 检索表单" at raw
//     offset 38908; main.e778811b.js, raw offset 53340, skips the default list prefetch when the URL carries any of the same five),
//     and a precise search sets the form to { order_id, tracking_no } and the tab to 近6个月订单 (9444.d0009c93.js, raw offset 33792);
//   - the tab map in 3075.0308012d.js (raw offset 6874) says 近6个月订单 is tab "all" (and 六个月以前订单 is "history").
// That the platform honours order_id on this endpoint has NOT been seen on the wire (the capture has the unfiltered default
// only): the answer is therefore checked (see below) and an order the filter did not find is reported as not found, never guessed.
//
// Answer contract (captured 2026-09-28, truncated at the capture limit: 3 complete rows recovered): { st, code, msg, data: [row…],
// total, page, size, … }; each row carries shop_order_id (a digit string; order_id is ''), `remark` (a string) and `star`
// (an integer; 0 in the 3 rows). The remark modal of the page reads the same two fields from the list row
// (ffa-order 7828.2d1dbee3.js, raw offsets 3231 and 6237: `orderRemarkInfo` is the list row, `remark` / `star` its fields).
// `remark` is the SELLER's remark; the buyer's message (`buyer_words`), greeting and receiver fields are not read or shown.
// A row is required to carry shop_order_id, remark and star (every captured row does): a row without them, a row of another
// order, more than one row, or a total that disagrees with the rows is SCHEMA_MISMATCH (a filter that was not honoured must
// not read as "this order has no remark"). An empty list with total 0 is "not found within the last six months".
// The page reads an answer whose data is an object with `verify_type` as a verification challenge
// (9444.d0009c93.js, raw offset 38156, event search_list_risk): that is a wall here (exit 76), not a schema problem.
//
// Not verified: the order_id filter on the wire; what star values other than 0 look like (only 0 seen; the page's radio offers
// 0..5, ffa-order 7828.2d1dbee3.js raw offset 1189, `I=[0,5,4,3,2,1]`); orders older than six months (tab "history").

import { riskStop } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { mapLimit } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { orderPage } from './orders.mjs';
import { mismatch, parseReadIds } from './product-shelf-form.mjs';

export const MAX_ORDERS = 20;

export const options = {
    'order-id': { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg order-remarks — the seller remark and flag of specific orders (read only)

  --order-id <a,b,…>   the orders' ids (the shop order id, digits), at most ${MAX_ORDERS}; one request per order
  --raw                keep the platform's whole order row instead of orderId / found / remark / star
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request per order: the 订单管理 list with the page's precise-search key order_id (tab all = the page's 近6个月订单).
remark is the seller's remark text, star the flag (0 = none; the page offers 1..5 as coloured flags; the platform's own number).
found:false = the list holds no such order (within the last six months): it is NOT "an order without a remark".
The projected rows carry no buyer data (--raw keeps the platform's whole row, which holds the buyer's fields as the platform sends them).
Not verified: that the platform honours order_id on this endpoint (the answer is checked, and an answer that does not fit is
SCHEMA_MISMATCH); orders older than six months; HTTP.
`;

/** The request for one order: the page's captured default list request plus the precise-search key order_id. */
export function orderLookupRequest(site, orderId) {
    return buildRequest({
        site, path: '/api/order/searchlist',
        query: {
            page: '0', pageSize: '10', order_by: 'create_time', order: 'desc', tab: 'all', appid: '1', _bid: 'ffa_order', aid: '4272', order_id: orderId,
        },
    });
}

/**
 * The order row of one lookup answer, checked against the contract above: null when the list is empty with total 0,
 * otherwise the single row of the order asked for. Exported for tests.
 */
export function lookupRow(json, orderId, what = '订单查询') {
    const data = json?.data;
    if (data !== null && typeof data === 'object' && !Array.isArray(data) && data.verify_type !== undefined) {
        throw riskStop(`${what}: the platform asks for a verification (verify_type ${JSON.stringify(data.verify_type)}) instead of the order list`);
    }
    const { list, total } = orderPage(json, what);
    if (total !== list.length) {
        throw mismatch(what, `the answer lists ${list.length} order(s) but reports a total of ${total}; a search for one order id must have been answered with all of its matches`);
    }
    if (list.length === 0) return null;
    if (list.length > 1) throw mismatch(what, `the answer lists ${list.length} orders for a search on one order id (the order_id filter may not have been honoured)`);
    const row = list[0];
    if (typeof row.shop_order_id !== 'string') throw mismatch(what, 'the row has no shop_order_id string (every captured row has one)');
    if (row.shop_order_id !== orderId) throw mismatch(what, 'the row is another order than the one asked for (the order_id filter may not have been honoured)');
    if (typeof row.remark !== 'string') throw mismatch(what, '"remark" is missing or not text (every captured row has it as a string)');
    if (!Number.isInteger(row.star)) throw mismatch(what, '"star" is missing or not a whole number (every captured row has it as an integer)');
    return row;
}

/** What the command shows for an order: the seller's remark and flag, nothing of the buyer. */
export function orderRemarkRow(orderId, row) {
    return row === null ? { orderId, found: false } : { orderId, found: true, remark: row.remark, star: row.star };
}

/** One order's row (or null) through `t`: the request, the checks. A read: a platform refusal, a wall or a login answer is thrown. */
export async function readOrderRow(t, site, orderId) {
    const what = `订单 ${orderId}`;
    return lookupRow(await readJson(t, site, orderLookupRequest(site, orderId), { what }), orderId, what);
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const ids = parseReadIds(opts['order-id'], { name: 'order-id', max: MAX_ORDERS });
    const t = await makeTransport(site, opts, ctx);
    try {
        const rows = await mapLimit(ids, (id) => readOrderRow(t, site, id));
        const shown = ids.map((id, i) => (opts.raw ? { orderId: id, found: rows[i] !== null, ...(rows[i] !== null ? { row: rows[i] } : {}) } : orderRemarkRow(id, rows[i])));
        const found = rows.filter((r) => r !== null).length;
        return { result: { site: site.id, command: 'order-remarks', requested: ids.length, found, rows: shown } };
    } finally {
        t.close();
    }
}
