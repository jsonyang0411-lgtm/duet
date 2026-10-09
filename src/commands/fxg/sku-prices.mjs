// `fxg sku-prices`: the price and stock of every SKU of specific products, as the product-detail preview the 库存管理 page's SKU picker reads.
// MODULE-MAP FX-05 (SKU 价格). Read only; it is also the read `fxg price-set` shows its preview from.
//
// EVIDENCE GRADE B for the request, and only for what the page's rendering shows about the answer; nothing of this endpoint has been captured on the wire
// (evidence request R2 in the handoff). Read in the local script store (2026-09-29): TWO pages call this endpoint, in two different apps, and this command sends exactly
// one of their two requests — never a mixture of them.
//   - the 库存管理 SKU picker, in the ffa-ORDER app: async/stock-manage-entry.95a48ad1.js, raw offset 83052 (component t4):
//     `u=(0,eZ.Ay)(l&&"/product/tproduct/previewDetail",{product_id:s}),_=u.data … _.data.spec_prices.map(function(e){return{...a,...e}})` — a GET with ONE parameter, product_id,
//     through the order app's request class (main.e778811b.js raw offset 38636: `setCommonData({_bid:…,aid:4272})`, so appid, _bid `ffa_order` and aid 4272 — the same common
//     fields as every other read of that app, like the captured GET /stock/increase/exclude). Its answer holds `data.spec_prices`, a list of SKU rows; the picker's columns (raw
//     offset 83206) print, per row, `sell_properties.map(function(e){return e.value_name}).join("/")` (the spec values), `SKUID：`+`id`, `stock_num` and `¥`+`eB(price)`.
//     THIS IS THE DEFAULT REQUEST here, because it is the call whose answer rows the picker reads;
//   - the 商品管理 page, in the ffa-GOODS app: async/93149.0af058b4.js, raw offset 5700: `(0,p.Jt)("/product/tproduct/previewDetail",{product_id:t,online_data:1})` — the goods
//     app's request class (appid, _bid `ffa_goods`, no aid) and an extra `online_data: 1`; that page reads the product's pictures out of the answer (pic, main_image_three_to_four,
//     product_material_map), not SKU rows. What online_data changes in the SKU rows is NOT established. It is the request of --online-data, complete with its own common fields;
//   - the product editor maps the same kind of row (ffa-goods async/59478.730ec107.js, raw offset 9611): `spec_prices` rows with `id`, `price`, `stock_num`,
//     `spec_detail_ids`, `sell_properties`, …, and shows the price through `g(t.price, true)` = fen to yuan (see price-units.mjs).
// Requests: GET /product/tproduct/previewDetail?product_id=<id>&appid=1&_bid=ffa_order&aid=4272 (default), or with --online-data
// GET /product/tproduct/previewDetail?product_id=<id>&online_data=1&appid=1&_bid=ffa_goods — one request per product. __token / _lid are the pages' own and are not sent here.
//
// Answer contract, from what the pages read: { code, msg, data: { spec_prices: [sku…], … } }; each sku carries id (a digit string or a whole number that JavaScript
// reads exactly), price (a whole number: FEN), stock_num (a whole number) and, when the product has specs, sell_properties: [{ value_name, … }]. `data.product_id`,
// when the answer carries one as text, must be the product asked for. Anything else — data or spec_prices of another type, a SKU without an id / price /
// stock_num, a price that is not a whole number, a SKU twice — is SCHEMA_MISMATCH. Not seen: any answer of this endpoint, a product without SKUs,
// whether spec_prices is the on-sale version or a draft, what online_data changes, a price of 0. `price` is shown as the platform sent it (fen per the pages'
// code, unverified on the wire) and `priceYuan` is that number divided by 100 exactly, two decimals.

import { readJson, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mapLimit, parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { fenToYuan } from './price-units.mjs';
import { ORDER_QUERY } from './stock-alarm-common.mjs';

/** This tool's own ceiling (one request per product; the reads are made a few at a time). */
export const MAX_PRODUCTS = 20;

export const options = {
    'product-id': { type: 'string' }, 'online-data': { type: 'boolean' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg sku-prices — the price and stock of every SKU of specific products (read only)

  --product-id <a,b,…> the products' ids (digits), at most ${MAX_PRODUCTS}; one request per product
  --online-data        make the 商品管理 page's own call instead (online_data=1 with the goods app's fields, _bid ffa_goods); what online_data changes in the SKU rows is not established
  --raw                keep the platform's whole answer data (the whole product preview) instead of the projected SKU rows
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request per product: GET /product/tproduct/previewDetail — by default the request the 库存管理 page's SKU picker makes (product_id, with the order app's common fields, _bid ffa_order and
aid 4272); with --online-data the one the 商品管理 page makes (product_id and online_data=1, with the goods app's fields, _bid ffa_goods) — never a mixture. rows: per product (in the order asked)
skus: [{ skuId, name, price, priceYuan, stockNum }] — name is the spec values joined with "/" (empty without specs), price the platform's own whole number
(FEN according to the pages' code: EQ divides it by 100 to show yuan), priceYuan that number divided by 100 exactly with two decimals, stockNum the platform's count.
Evidence grade B: the request and the answer's fields come from the pages' code; no capture holds an answer of this endpoint, so the answer is checked strictly
(a changed shape is SCHEMA_MISMATCH) and whether these rows are the on-sale version is not established. The HTTP form is unverified.
The SKU ids of these rows are the ones the 库存管理 page's alarm SKU picker offers when a SKU-level alarm is added (its table key is \`id\`), so they are what \`fxg stock-alarm-set --sku
<product>:<SKU>\` takes — that command also uses this read to check a pair; whether they equal the ids \`fxg sku-list\` shows (the 批量改库存 modal's list, what \`fxg stock-set\` takes) is not established.
`;

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const DIGITS = /^[1-9]\d{0,31}$/;

/**
 * The previewDetail request for one product — one of the two the pages really make (see the header). By default the 库存管理 picker's: `{ product_id }` and the order app's common
 * fields. With `onlineData` the 商品管理 page's: `{ product_id, online_data: 1 }` and the goods app's common fields.
 */
export function previewDetailRequest(site, productId, { onlineData = false } = {}) {
    return buildRequest({
        site, path: '/product/tproduct/previewDetail',
        query: onlineData ? { product_id: productId, online_data: '1', appid: '1', _bid: 'ffa_goods' } : { product_id: productId, ...ORDER_QUERY },
    });
}

/** The SKU rows of one previewDetail answer, checked against the contract above. Returns { skus, data }. Exported for tests. */
export function parsePreviewDetail(json, productId, what = 'product preview') {
    const data = json?.data;
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw schemaMismatch(what, `"data" is ${kindOf(data)}, not an object`);
    if (typeof data.product_id === 'string' && data.product_id !== productId) throw schemaMismatch(what, 'the answer is for another product than the one asked for');
    const list = data.spec_prices;
    if (!Array.isArray(list)) throw schemaMismatch(what, `"data.spec_prices" is ${kindOf(list)}, not a list`);
    const seen = new Set();
    const skus = list.map((s, i) => {
        const where = `spec_prices[${i}]`;
        if (s === null || typeof s !== 'object' || Array.isArray(s)) throw schemaMismatch(what, `${where} is ${kindOf(s)}, not an object`);
        let skuId;
        if (typeof s.id === 'string' && DIGITS.test(s.id)) skuId = s.id;
        else if (Number.isSafeInteger(s.id) && s.id > 0) skuId = String(s.id);
        else throw schemaMismatch(what, `${where} has no usable "id" (a digit string, or a whole number that JavaScript reads exactly; got ${kindOf(s.id)})`);
        if (seen.has(skuId)) throw schemaMismatch(what, `${where}: SKU ${skuId} is listed more than once`);
        seen.add(skuId);
        if (!Number.isSafeInteger(s.price) || s.price < 0) throw schemaMismatch(what, `${where}: "price" is ${kindOf(s.price)}${typeof s.price === 'number' ? ` (${s.price})` : ''}, not a whole number of fen from 0 up`);
        if (!Number.isSafeInteger(s.stock_num)) throw schemaMismatch(what, `${where}: "stock_num" is ${kindOf(s.stock_num)}, not a whole number`);
        const props = s.sell_properties;
        if (props !== undefined && props !== null && !Array.isArray(props)) throw schemaMismatch(what, `${where}: "sell_properties" is ${kindOf(props)}, not a list`);
        const names = (props ?? []).map((p, n) => {
            if (p === null || typeof p !== 'object' || Array.isArray(p)) throw schemaMismatch(what, `${where}: sell_properties[${n}] is ${kindOf(p)}, not an object`);
            if (p.value_name !== undefined && p.value_name !== null && typeof p.value_name !== 'string') throw schemaMismatch(what, `${where}: sell_properties[${n}].value_name is ${kindOf(p.value_name)}, not text`);
            return p.value_name ?? '';
        });
        return { skuId, name: names.join('/'), price: s.price, priceYuan: fenToYuan(s.price), stockNum: s.stock_num };
    });
    return { skus, data };
}

/** One product's SKU rows through `t`: a read (a platform refusal, a wall or a login answer is thrown). */
export async function readSkuPrices(t, site, productId, { onlineData = false } = {}) {
    const what = `product ${productId} preview`;
    return parsePreviewDetail(await readJson(t, site, previewDetailRequest(site, productId, { onlineData }), { what }), productId, what);
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const ids = parseIdList(opts['product-id'], { name: 'product-id', max: MAX_PRODUCTS });
    const onlineData = opts['online-data'] === true;
    const t = await makeTransport(site, opts, ctx);
    try {
        const reads = await mapLimit(ids, (id) => readSkuPrices(t, site, id, { onlineData }));
        const rows = ids.map((id, i) => (opts.raw ? { productId: id, data: reads[i].data } : { productId: id, skus: reads[i].skus }));
        return { result: { site: site.id, command: 'sku-prices', requested: ids.length, onlineData, rows } };
    } finally {
        t.close();
    }
}
