// `fxg stock-diagnose`: the 库存管理 page's per-SKU stock diagnosis of ONE product.
//
// Same request the 库存管理 page (/ffa/morder/stock-manage/list) sends (captured 2026-09-28, once, right after the
// list, with nothing clicked): POST /stock/manage/sku_stock_diagnose?appid=1&_bid=ffa_order&aid=4272 with the JSON body
// { product_id, sku_ids, appid: 1, _bid: 'ffa_order', aid: 4272 }. product_id and every sku_ids entry are digit STRINGS
// (19 and 16 digits in the capture; the product id is above 2^53 as a number), so ids are never turned into numbers
// here. The page sent the ids of the first listed product and ALL of that product's SKUs, in the list's order. The page SDK adds __token and
// _lid to the request and the x-secsdk-csrf-token header (the HTTP transport takes that token in its own step).
// It is a read: the page fires it by itself when it opens the list, the answer is a flag per SKU, and the request
// names no action. An empty sku_ids was never sent and is not offered: both ids are required, the SKU ids as
// `fxg stock` lists them for the product.
//
// Answer contract (seen 2026-09-28): { code, msg, log_id, data: [{ product_id, sku_id, is_alarming }] } — one row per
// requested SKU (the same set, the same order, product_id equal to the requested one, ids as strings, is_alarming a
// boolean). No total: the answer is not paged. Every captured row names its product (product_id); a row that does not
// cannot be told to be for the product asked, so it is SCHEMA_MISMATCH like a row of another product.
//
// Meaning. is_alarming is the platform's own true/false for the SKU; the 库存管理 list carries a flag of the same name
// per product (`fxg stock`, `alarming`). Only false was seen in a diagnose answer, so what makes a SKU alarming (a stock
// threshold of the page's 库存预警?) is NOT established: the flag is passed on as it is and nothing is derived from it.
// Not seen: a SKU asked for that the answer omits, an answer row for a SKU that was not asked, another product's row.
// Here an omitted SKU is reported (missing, complete false), never assumed to be fine; a row for an unasked SKU, a row
// of another product, a row without a product_id, a repeated SKU and a row without a true/false is_alarming are
// SCHEMA_MISMATCH.

import { DyError, usageError } from '../../errors.mjs';
import { readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

export const options = {
    'product-id': { type: 'string' }, 'sku-ids': { type: 'string' }, raw: { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-diagnose — the 库存管理 page's per-SKU stock diagnosis of one product (read only)

  --product-id <id>    the product's id, digits (required)
  --sku-ids <a,b,…>    the SKU ids to diagnose, comma-separated digits (required): the product's SKU ids as
                       \`fxg stock\` lists them (the page asks for all of a product's SKUs)
  --raw                keep the platform's whole answer instead of the projected rows
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request for one product. rows: skuId and alarming, the platform's is_alarming flag for that SKU, in the platform's
order. complete is false and missing lists the SKUs the platform gave no row for (an omitted SKU is never assumed
fine). Only alarming false has been seen; what makes a SKU alarming is not established, so nothing is derived from the
flag. A row of another product, for a SKU that was not asked, without a product_id or repeated is SCHEMA_MISMATCH.
Not verified over --transport http (a POST: the transport takes an anti-forgery token first).
`;

const ID = /^[1-9]\d{0,19}$/;

function mismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

/** The product id and SKU ids from the options, as digit strings; a usage error (nothing sent) for anything else. */
export function diagnoseTargets(opts) {
    const productId = opts['product-id'];
    if (productId === undefined || productId === '') throw usageError('--product-id is required (the product\'s id, as `fxg stock` lists it)');
    if (!ID.test(productId)) throw usageError(`--product-id must be the product's id, digits only (got "${productId}")`);
    const raw = opts['sku-ids'];
    if (raw === undefined || raw === '') throw usageError('--sku-ids is required: the SKU ids of the product, comma-separated, as `fxg stock` lists them');
    const skuIds = raw.split(',').map((s) => s.trim());
    for (const id of skuIds) {
        if (id === '') throw usageError('--sku-ids has an empty entry (check the commas)');
        if (!ID.test(id)) throw usageError(`--sku-ids entries must be SKU ids, digits only (got "${id}")`);
    }
    const dup = skuIds.find((id, i) => skuIds.indexOf(id) !== i);
    if (dup !== undefined) throw usageError(`--sku-ids names SKU ${dup} more than once`);
    return { productId, skuIds };
}

/** An id as the digit string it is; null when it is neither a string nor a safe integer (precision may have been lost). */
function idText(v) {
    if (typeof v === 'string' && v !== '') return v;
    if (Number.isSafeInteger(v)) return String(v);
    return null;
}

/**
 * The rows of one diagnose answer, checked against the contract above and against what was asked.
 * Exported for tests. Returns { rows, missing }.
 */
export function diagnoseRows(json, productId, skuIds, what = '库存诊断') {
    const list = rowsField(json, 'data', what, { id: 'sku_id' });
    const asked = new Set(skuIds);
    const seen = new Set();
    const rows = list.map((row, i) => {
        const skuId = idText(row.sku_id);
        if (skuId === null) throw mismatch(what, `row ${i} of "data" has a sku_id that is not an id string`);
        if (row.product_id === undefined || row.product_id === null || row.product_id === '') {
            throw mismatch(what, `row ${i} of "data" has no product_id (every row of the captured answer names its product)`);
        }
        if (idText(row.product_id) !== productId) {
            throw mismatch(what, `row ${i} of "data" is for another product than the one asked (${productId})`);
        }
        if (!asked.has(skuId)) throw mismatch(what, `row ${i} of "data" answers SKU ${skuId}, which was not asked`);
        if (seen.has(skuId)) throw mismatch(what, `row ${i} of "data" repeats SKU ${skuId}`);
        seen.add(skuId);
        if (typeof row.is_alarming !== 'boolean') throw mismatch(what, `row ${i} of "data" has no true/false is_alarming`);
        return { skuId, alarming: row.is_alarming };
    });
    return { rows, missing: skuIds.filter((id) => !seen.has(id)) };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { productId, skuIds } = diagnoseTargets(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/stock/manage/sku_stock_diagnose', method: 'POST',
            query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
            body: { product_id: productId, sku_ids: skuIds, appid: 1, _bid: 'ffa_order', aid: 4272 },
        });
        const what = `库存诊断 product ${productId}`;
        const json = await readJson(t, site, request, { what });
        // The shape is checked in --raw too: an answer of another shape is never handed on as if it were this one.
        const shaped = diagnoseRows(json, productId, skuIds, what);
        const head = { site: site.id, command: 'stock-diagnose', productId, requested: skuIds.length };
        if (opts.raw) return { result: { ...head, response: json } };
        return {
            result: {
                ...head, returned: shaped.rows.length, complete: shaped.missing.length === 0,
                ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows,
            },
        };
    } finally {
        t.close();
    }
}
