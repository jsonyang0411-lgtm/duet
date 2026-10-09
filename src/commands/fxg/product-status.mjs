// `fxg product-status`: whether specific products are on sale or offline, with their stock summary — the state
// `fxg product-offline`, `product-online` and `product-delete` read before and after they change the shelf. Read only.
//
// Request. The 库存管理 page's own list request (captured 2026-09-28, complete answer of 10 rows): POST /stock/manage/list with
// the query appid=1, _bid=ffa_order, aid=4272 and the JSON body { page, pageSize, sort, page_size, appid, _bid, aid } (the page's signing
// SDK adds a_bogus / verifyFp / fp on the way out; the app's own request class adds __token and _lid, which this tool does not send: the
// reads of this app are answered without them). ONE product is asked for by adding the page's search filter
// `product_id_name_list: [<product id>]`:
//   - the page's search form has the field product_id_name_list (商品ID/名称, a tags input that takes several entries;
//     stock-manage-entry.95a48ad1.js, raw offset 195276), its URL parameters product_id / product_id_name feed it (at most 50
//     entries, `.slice(0,50)`, in rF at raw offset 189578), and formatRequest (raw offset 200703) hands the form's values to the body with
//     a few rewrites (page_size = pageSize, sort, occupy, and status / check_status derived from the form's 商品状态 when it is set).
// That the platform honours the filter has NOT been seen on the wire (the capture is the unfiltered default): the answer is
// checked, and a product it does not list is reported as not found — or as SCHEMA_MISMATCH when the answer lists products but not
// this one (a filter that was not honoured must not read as "no such product").
//
// Answer contract (captured 2026-09-28): { code, msg, log_id, data: [product…], total, page, size, and the page's counters };
// each product carries product_id (a digit string; 19 digits, above 2^53 as a number), status and check_status (integers, in
// all 10 rows), draft_status, the five stock numbers (integers), product_name (text), is_alarming (a boolean) and skus (a list; 2 to 7
// SKU rows in each of the 10; each with sku_id, sku_name, status, the five stock numbers and forbid_edit). This command requires all of
// them on the row it reports (a row without one, or with another type, is SCHEMA_MISMATCH — never a null and never a product in an
// unknown state). A product with an empty skus list has not been seen.
//
// Meaning of status. The page labels a product 售卖中 when status is 0 and check_status is 3, and 已下架 when status is 1 (any
// check_status), and 未知 for everything else (stock-manage-entry.95a48ad1.js: np() at raw offset 94575, the create-time column
// at raw offset 130736: `np(0===t.status&&3===t.check_status?1:1===t.status?0:void 0)`; the goods pages agree: 商品管理's
// status map is { 已下架: 1, 售卖中: 0 } at raw offset 156564 and the check_status enum (3 is 审核通过) at raw offset 156757, main.72e835e5.js). `shelf` says exactly that:
// "on-sale", "offline", or null when the page would say 未知. The 10 captured rows were all status 1 / check_status 7, so
// status 0 / check_status 3 is known from the page's code only, not from a captured row (`fxg stock`'s header records that the
// list held every on-sale product plus products in another status when it was read live on 2026-09-28).
//
// Not verified: the product_id_name_list filter on the wire; check_status values other than 3 and 7; that every product of the shop
// is in this list (found:false is "not in this list", not "deleted").

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mapLimit } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { stockPage, stockRow } from './stock.mjs';
import { idText, mismatch, parseReadIds } from './product-shelf-form.mjs';

export const MAX_PRODUCTS = 20;
const PRODUCT_INTS = ['status', 'check_status', 'total_stock_num', 'spot_stock_num', 'future_stock_num', 'total_occupied_stock_num', 'total_unoccupied_stock_num'];
const SKU_INTS = ['status', 'total_stock_num', 'spot_stock_num', 'future_stock_num', 'total_occupied_stock_num', 'total_unoccupied_stock_num'];

export const options = {
    'product-id': { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg product-status — on sale or offline, and the stock summary, of specific products (read only)

  --product-id <a,b,…> the products' ids (digits), at most ${MAX_PRODUCTS}; one request per product
  --raw                keep the platform's whole product row instead of the projected fields
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request per product: the 库存管理 list with the page's search filter product_id_name_list. shelf is what the page's own
label says: "on-sale" (status 0 and check_status 3, 售卖中), "offline" (status 1, 已下架) or null (the page says 未知); status and
checkStatus are the platform's numbers. The stock fields are \`fxg stock\`'s. found:false = the list holds no such product:
it is NOT a deleted one. Not verified: that the platform honours product_id_name_list (the answer is checked; an answer that
lists products but not this one is SCHEMA_MISMATCH); check_status values other than 3 and 7; HTTP.
`;

/** What the page's label says about a product row: "on-sale", "offline", or null (未知). */
export function shelfOf(row) {
    if (row.status === 0 && row.check_status === 3) return 'on-sale';
    if (row.status === 1) return 'offline';
    return null;
}

/** The request for one product: the page's captured default list request plus the search filter product_id_name_list. */
export function productLookupRequest(site, productId) {
    return buildRequest({
        site, path: '/stock/manage/list', method: 'POST', query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
        body: { page: 1, pageSize: 10, sort: 0, page_size: 10, product_id_name_list: [productId], appid: 1, _bid: 'ffa_order', aid: 4272 },
    });
}

/** The product row of one lookup answer (see the header): null when the list is empty with total 0. Exported for tests. */
export function lookupProduct(json, productId, what = '商品查询') {
    const { list, total } = stockPage(json, what);
    if (total < list.length) throw mismatch(what, `the answer lists ${list.length} product(s) but reports a total of only ${total}`);
    if (list.length === 0) {
        if (total !== 0) throw mismatch(what, `the list is empty but the answer reports a total of ${total}`);
        return null;
    }
    const mine = list.filter((row) => idText(row.product_id) === productId);
    if (mine.length === 0) {
        throw mismatch(what, `the answer lists ${list.length} product(s) (total ${total}) but not the one asked for; the product_id_name_list filter may not have been honoured`);
    }
    if (mine.length > 1) throw mismatch(what, 'the answer lists the product more than once');
    const row = mine[0];
    if (typeof row.product_id !== 'string') throw mismatch(what, 'product_id is not a string (an id above 2^53 is only exact as text)');
    // Every field this command shows is one that all 10 captured rows (and all 37 captured SKU rows) carry with one type: a missing or
    // differently typed one is a changed answer, never a null.
    for (const field of PRODUCT_INTS) {
        if (!Number.isInteger(row[field])) throw mismatch(what, `"${field}" is missing or not a whole number (every captured row has it as an integer)`);
    }
    if (typeof row.product_name !== 'string') throw mismatch(what, '"product_name" is missing or not text (every captured row has it as text)');
    if (typeof row.is_alarming !== 'boolean') throw mismatch(what, '"is_alarming" is missing or not true/false (every captured row has it as a boolean)');
    if (!Array.isArray(row.skus)) throw mismatch(what, '"skus" is missing or not a list (every captured row has it as a list)');
    row.skus.forEach((sku, i) => {
        if (sku === null || typeof sku !== 'object' || Array.isArray(sku)) throw mismatch(what, `skus[${i}] is not an object`);
        if (typeof sku.sku_id !== 'string' || sku.sku_id === '') throw mismatch(what, `skus[${i}] has no sku_id string`);
        if (typeof sku.sku_name !== 'string') throw mismatch(what, `skus[${i}]: "sku_name" is missing or not text (every captured SKU row has it as text)`);
        for (const field of SKU_INTS) {
            if (!Number.isInteger(sku[field])) throw mismatch(what, `skus[${i}]: "${field}" is missing or not a whole number (every captured SKU row has it as an integer)`);
        }
        if (typeof sku.forbid_edit !== 'boolean') throw mismatch(what, `skus[${i}]: "forbid_edit" is missing or not true/false (every captured SKU row has it as a boolean)`);
    });
    return row;
}

/** One product's row (or null) through `t`. A read: a platform refusal, a wall or a login answer is thrown. */
export async function readProductRow(t, site, productId) {
    const what = `商品 ${productId}`;
    return lookupProduct(await readJson(t, site, productLookupRequest(site, productId), { what }), productId, what);
}

/** What the command shows for a product. */
export function productStatusRow(productId, row) {
    if (row === null) return { productId, found: false };
    const { productId: id, ...rest } = stockRow(row);
    return { productId: id, found: true, shelf: shelfOf(row), ...rest };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const ids = parseReadIds(opts['product-id'], { name: 'product-id', max: MAX_PRODUCTS });
    const t = await makeTransport(site, opts, ctx);
    try {
        const rows = await mapLimit(ids, (id) => readProductRow(t, site, id));
        const shown = ids.map((id, i) => (opts.raw ? { productId: id, found: rows[i] !== null, ...(rows[i] !== null ? { row: rows[i] } : {}) } : productStatusRow(id, rows[i])));
        return { result: { site: site.id, command: 'product-status', requested: ids.length, found: rows.filter((r) => r !== null).length, rows: shown } };
    } finally {
        t.close();
    }
}
