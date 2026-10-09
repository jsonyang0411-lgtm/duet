// `fxg sku-list`: the SKUs (id, spec name, stock) of specific products, as the 商品管理 page's 「批量改库存」 modal reads them.
// MODULE-MAP FX-05 (库存 / SKU). Read only; it is also the read `fxg stock-set` uses before and after its write.
//
// EVIDENCE GRADE B. The request is the one the page's own code builds; nothing of it (or of its answer) has been captured on the
// wire (evidence request R1 in the handoff). Read in the local script store (ffa-goods, 2026-09-29):
//   - the modal opens with `searchScene:"batch_modify_stock", initSelectedIds:i, query:{id_name_code:i.join(",")}`, `pagination:!1`,
//     `enableReduceStock:!0` (goods-list-middle-bar.46b6623a.js, raw offsets 39822-39915);
//   - the modal's list (57569.ec2b9d8d.js, raw offsets 15210-15332):
//     `(0,y.Jt)("/product/tproduct/list",{...i,...C,search_scene:G,page:n>0?n-1:0,pageSize:t,need_sku:1}).then(function(e){return{page:e.page,total:e.total,list:e.data}})`
//     with `{defaultPageSize:100,ready:i}` — `C` is the modal's `query` (id_name_code), `G` its search scene, pages counted from 0;
//   - the request class adds appid (its default data) and _bid (`tg.setCommonData({_bid:"ffa_goods"})`, main.72e835e5.js raw offset 149394) to
//     the query of a GET (`this.get`, raw offset 371021; `addGlobalParams`, raw offset 369183) besides its __token / _lid, which the page's
//     own code / SDK owns and which are not sent here (`fxg products` answers without them).
// Request: GET /product/tproduct/list?id_name_code=<ids, comma-joined>&search_scene=batch_modify_stock&page=0&pageSize=100&need_sku=1&appid=1&_bid=ffa_goods.
// It is the same endpoint `fxg products` reads (that command's on-sale listing WAS captured, 2026-09-28, and answers without __token).
//
// Answer contract, from what the modal's code reads (57569.ec2b9d8d.js raw 12000-19000, 24800): { code, msg, data: [product…], total, page,
// size }; each product carries product_id (a digit string in every captured list row) and skus: [sku…]; each sku carries id, stock_num (a whole
// number) and sell_properties: [{ value_name, value_spec_detail_id }] (the page reads all three: `sku_id: e.id`, `stock_num: e.stock_num`,
// `spec_detail_ids: sell_properties.map(p => p.value_spec_detail_id.toString())`, `sku_name: sell_properties.map(p => p.value_name).join("/")`).
// A product without specs may have no sell_properties: the page then sends an empty spec_detail_ids and an empty sku_name, and so does this
// command. The product's own name (text) and stock_num (a whole number) are shown when the row has them (every captured list row does) and
// are otherwise null: the modal does not need them to work. Anything present with another type, a missing product_id / skus / id / stock_num,
// a repeated product or SKU, a total that disagrees with the rows, or a filter that was evidently not honoured is SCHEMA_MISMATCH.
// Not seen: any answer of this scene (no capture holds a row with skus), a product that has several specs, a SKU without sell_properties,
// whether the scene hides products the 批量改库存 page cannot edit (a product the list does not hold is reported found:false, never "no stock").
// Units: stock_num is a count of items. The platform's numbers are shown as they are.
//
// One request for up to 20 products (the page's own batch limit); the platform's page size is 100 and the answer must hold every match.

import { DyError, EXIT } from '../../errors.mjs';
import { readJson, rowsField, schemaMismatch, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';

/** The most products one request names: the page's own limit for 「批量改库存」 (goods-list-middle-bar.46b6623a.js raw 38773: `一次最多修改20个商品` on the selected product ids; the restock wrapper of 57569.ec2b9d8d.js raw 24809 says 20 too). */
export const MAX_PRODUCTS = 20;
export const STOCK_SCENE = 'batch_modify_stock';
export const PAGE_SIZE = 100;

export const options = {
    'product-id': { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg sku-list — the SKUs (id, spec name, stock) of specific products (read only)

  --product-id <a,b,…> the products' ids (digits), at most ${MAX_PRODUCTS} (the page's own batch limit); ONE request for all of them
  --raw                keep the platform's whole product row (with its skus) instead of the projected fields
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request is the one the 商品管理 page's 「批量改库存」 modal makes: GET /product/tproduct/list with search_scene=batch_modify_stock,
need_sku=1 and id_name_code=<the ids>. rows: per product (in the order asked) found:false when the list holds no such product — that is NOT a
deleted one and NOT "no stock" (the scene may hide products the page cannot batch-edit) — else name, stockNum and skus: [{ skuId, name, stockNum }]
where name is the SKU's spec values joined with "/" (empty for a product without specs) and stockNum the platform's count, as it is.
Evidence grade B: the request and the answer's fields come from the page's code; no capture holds an answer of this scene (the answer is checked
strictly and a changed shape is SCHEMA_MISMATCH). The HTTP form is unverified.
These SKU ids are the ones of this modal's list (what \`fxg stock-set --sku-id\` takes). For \`fxg stock-alarm-set --sku <product>:<SKU>\` take the ids \`fxg sku-prices\` shows (the product
preview the page's alarm SKU picker reads); that the two id sets are the same is not established.
`;

// -------------------------------------------------------------------------------------------------------------------------
// The request

/** The modal's list request for these products (the query keys in the order the page builds them). */
export function skuListRequest(site, productIds) {
    return buildRequest({
        site, path: '/product/tproduct/list',
        query: {
            id_name_code: productIds.join(','), search_scene: STOCK_SCENE, page: '0', pageSize: String(PAGE_SIZE), need_sku: '1', appid: '1', _bid: 'ffa_goods',
        },
    });
}

/**
 * readJson for a request whose transport result also has to be looked at: the goods pages tie a batch write to "the x-tt-logid response header
 * of the latest list answer" (57569.ec2b9d8d.js raw offset 13382, main.72e835e5.js raw offset 369563). `logId` is that header's value when the
 * transport's result carries it (a `logId` string — the transports' results have only header NAMES today, see the handoff's shared change
 * request S1), else null. The read itself goes through readJson unchanged; only its transport's `request` is wrapped to keep the last result.
 */
export async function readJsonWithLogId(t, site, request, { what }) {
    let last = null;
    const tap = { kind: t.kind, request: async (req, o) => { last = await t.request(req, o); return last; } };
    const json = await readJson(tap, site, request, { what });
    const id = last?.logId;
    return { json, logId: typeof id === 'string' && id !== '' ? id : null };
}

/**
 * The page's req_token for an x-tt-logid value. The page keeps "<ts>-<logid>-<path>-<status>" for every answer and takes the SECOND piece of a split on "-"
 * (57569.ec2b9d8d.js raw offset 13382, `l[1]`), so a logid that holds a "-" is cut at it. The same cut is made here: the token is what the page would send.
 * null when there is no logId, or nothing before its first "-".
 */
export function reqTokenOf(logId) {
    if (typeof logId !== 'string') return null;
    const piece = logId.split('-')[0];
    return piece === '' ? null : piece;
}

// -------------------------------------------------------------------------------------------------------------------------
// The answer

const mismatch = (what, detail) => schemaMismatch(what, detail);
const DIGITS = /^[1-9]\d{0,31}$/;
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** A SKU's spec values, as the page reads them: name / id text each, an unsafe number flagged (its id would not be exact). */
function sellProperties(sku, what, where) {
    const list = sku.sell_properties;
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) throw mismatch(what, `${where}: "sell_properties" is ${kindOf(list)}, not a list`);
    return list.map((p, i) => {
        if (p === null || typeof p !== 'object' || Array.isArray(p)) throw mismatch(what, `${where}: sell_properties[${i}] is ${kindOf(p)}, not an object`);
        const name = p.value_name;
        if (name !== undefined && name !== null && typeof name !== 'string') throw mismatch(what, `${where}: sell_properties[${i}].value_name is ${kindOf(name)}, not text`);
        const id = p.value_spec_detail_id;
        if (id !== undefined && id !== null && typeof id !== 'string' && typeof id !== 'number') {
            throw mismatch(what, `${where}: sell_properties[${i}].value_spec_detail_id is ${kindOf(id)}, not a string or a number`);
        }
        return {
            name: name ?? '',
            // the page: `null != (t = value_spec_detail_id?.toString()) ? t : ""`
            detailId: id === undefined || id === null ? '' : String(id),
            unsafe: typeof id === 'number' && !Number.isSafeInteger(id),
        };
    });
}

/** One SKU row of the answer, checked (see the header). `skuIdRaw` is what the platform sent; the page sends it back as it is. */
function skuOf(sku, what, where) {
    if (sku === null || typeof sku !== 'object' || Array.isArray(sku)) throw mismatch(what, `${where} is ${kindOf(sku)}, not an object`);
    let skuId;
    if (typeof sku.id === 'string' && DIGITS.test(sku.id)) skuId = sku.id;
    else if (Number.isSafeInteger(sku.id) && sku.id > 0) skuId = String(sku.id);
    else throw mismatch(what, `${where} has no usable "id" (a digit string, or a whole number that JavaScript reads exactly; got ${kindOf(sku.id)})`);
    if (!Number.isSafeInteger(sku.stock_num)) throw mismatch(what, `${where}: "stock_num" is ${kindOf(sku.stock_num)}, not a whole number (the page reads it as one)`);
    const props = sellProperties(sku, what, where);
    return {
        skuId, skuIdRaw: sku.id, stockNum: sku.stock_num, name: props.map((p) => p.name).join('/'), specDetailIds: props.map((p) => p.detailId),
        specUnsafe: props.some((p) => p.unsafe),
    };
}

/**
 * The products of one answer of this list, checked against the contract in the header and against what was asked. Returns
 * `{ products: Map(productId -> product | null), skuOwner: Map(skuId -> productId) }`: a null is a product the list does not hold;
 * a product is { productId, name, stockNum, skus: [{ skuId, skuIdRaw, stockNum, name, specDetailIds, specUnsafe }], row }. Exported for tests.
 */
export function parseSkuRows(json, productIds, what = 'SKU list') {
    const list = rowsField(json, 'data', what, { id: 'product_id' });
    const total = totalField(json, 'total', what);
    if (total < list.length) throw mismatch(what, `the answer lists ${list.length} product(s) but reports a total of only ${total}`);
    if (total > list.length) throw mismatch(what, `the answer lists ${list.length} product(s) but reports a total of ${total}: the read is incomplete (a search on ${productIds.length} product id(s) must fit one page of ${PAGE_SIZE})`);
    const asked = new Set(productIds);
    const seen = new Set();
    const found = new Map();
    list.forEach((row, i) => {
        if (typeof row.product_id !== 'string' || !DIGITS.test(row.product_id)) {
            throw mismatch(what, `row ${i} of "data": product_id is ${kindOf(row.product_id)}, not a digit string (an id above 2^53 is only exact as text)`);
        }
        if (seen.has(row.product_id)) throw mismatch(what, `the answer lists product ${row.product_id} more than once`);
        seen.add(row.product_id);
        if (!asked.has(row.product_id)) return; // not one we asked for: not ours to read
        if (!Array.isArray(row.skus)) throw mismatch(what, `product ${row.product_id}: "skus" is ${kindOf(row.skus)}, not a list (the answer is not the need_sku=1 scene the page reads)`);
        if (row.name !== undefined && row.name !== null && typeof row.name !== 'string') throw mismatch(what, `product ${row.product_id}: "name" is ${kindOf(row.name)}, not text`);
        if (row.stock_num !== undefined && row.stock_num !== null && !Number.isSafeInteger(row.stock_num)) throw mismatch(what, `product ${row.product_id}: "stock_num" is ${kindOf(row.stock_num)}, not a whole number`);
        const skuIds = new Set();
        const skus = row.skus.map((s, n) => {
            const sku = skuOf(s, what, `product ${row.product_id}: skus[${n}]`);
            if (skuIds.has(sku.skuId)) throw mismatch(what, `product ${row.product_id} lists SKU ${sku.skuId} more than once`);
            skuIds.add(sku.skuId);
            return sku;
        });
        found.set(row.product_id, { productId: row.product_id, name: row.name ?? null, stockNum: row.stock_num ?? null, skus, row });
    });
    // A list that holds products but none of the ones asked for: the filter was probably not honoured. It must not read as "no such product".
    if (list.length > 0 && found.size === 0) {
        throw mismatch(what, `the answer lists ${list.length} product(s) but not one of the ${productIds.length} asked for; the id_name_code filter may not have been honoured`);
    }
    const skuOwner = new Map();
    for (const p of found.values()) {
        for (const s of p.skus) {
            if (skuOwner.has(s.skuId)) throw mismatch(what, `SKU ${s.skuId} appears under two products`);
            skuOwner.set(s.skuId, p.productId);
        }
    }
    return { products: new Map(productIds.map((id) => [id, found.get(id) ?? null])), skuOwner };
}

/** One read of the modal's list for `productIds` through `t`: `{ products, skuOwner, logId }` (see parseSkuRows and readJsonWithLogId). */
export async function readSkuRows(t, site, productIds, { what = 'SKU list' } = {}) {
    if (!Array.isArray(productIds) || productIds.length === 0 || productIds.length > MAX_PRODUCTS) {
        throw new DyError('SKU_LIST_INVALID', `a SKU read names 1 to ${MAX_PRODUCTS} products (got ${Array.isArray(productIds) ? productIds.length : 'none'})`, { exitCode: EXIT.USAGE });
    }
    const { json, logId } = await readJsonWithLogId(t, site, skuListRequest(site, productIds), { what });
    return { ...parseSkuRows(json, productIds, what), logId };
}

/** What the command shows for a product. */
export function skuListRow(productId, product, raw = false) {
    if (product === null) return { productId, found: false };
    if (raw) return { productId, found: true, row: product.row };
    return {
        productId, found: true, name: product.name, stockNum: product.stockNum,
        skus: product.skus.map((s) => ({ skuId: s.skuId, name: s.name, stockNum: s.stockNum })),
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const ids = parseIdList(opts['product-id'], { name: 'product-id', max: MAX_PRODUCTS }); // usage errors before any transport exists
    const t = await makeTransport(site, opts, ctx);
    try {
        const { products } = await readSkuRows(t, site, ids, { what: 'SKU list' });
        const rows = ids.map((id) => skuListRow(id, products.get(id), opts.raw));
        return { result: { site: site.id, command: 'sku-list', requested: ids.length, found: rows.filter((r) => r.found).length, rows } };
    } finally {
        t.close();
    }
}
