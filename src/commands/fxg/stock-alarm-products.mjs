// `fxg stock-alarm-products`: the products (and their SKUs) that are in stock alarm right now — the 商品管理 page's 触达优化 card 「库存预警补货」 (库存已低于预警值，请补充库存，避免出现售罄，影响商品售卖).
// MODULE-MAP FX-04 (库存预警). Read only; it names what to restock, and `fxg stock-set --add` is how a stock is raised with this tool — a RELATED request, not the card's own: the card's 「确认补充库存」
// posts to the same endpoint (`/product/tproduct/batchUpdateStock`) with an extra `update_scene:"search_stock_alarm"` and SKU entries that carry neither `spec_detail_ids` nor `exclude_stock` (its
// `editProductStock`, raw offset 87193, builds `{stock_num, sku_type, stock_num_map, sku_id, sku_name, stock_inc_info}`), while `fxg stock-set` sends no `update_scene` and its entries carry both.
//
// EVIDENCE GRADE B (the page's own code; no capture holds an answer of this endpoint — evidence request R19 in the handoff). Read in the local script store (ffa-goods, 2026-09-30; every offset is a raw
// character offset into async/goods-list-reach-optimize.a8cc830f.js unless another file is named):
//   - the card's list component `t7` (raw offset 81409; its default scene `l=null!=o?o:"search_stock_alarm"` at 81517; the card passes `searchScene:(null==t?void 0:t.search_scene)||"search_stock_alarm"`, raw offset 91136,
//     so the scene the platform names in its own card list wins and "search_stock_alarm" is the default): its request (raw offset 82117) is
//     `(0,W.Jt)("/product/tproduct/stockAlarmList",{...i,search_scene:l,page:t>0?t-1:0,pageSize:n,need_sku:1}).then(function(e){return{page:e.page,total:e.total,list:e.data}})` with
//     `{defaultPageSize:10,ready:i}` — a GET through the goods request class (`W.Jt` is the goods module's `get`, which adds appid and _bid `ffa_goods` to the query: the same class `fxg sku-list` and
//     `fxg products` go through), pages counted from 0, no search form (`i` is empty), page sizes 10 and 20 (`pageSizeOptions:["10","20"]`, raw offset 75845);
//   - a row (the table `t2` at raw offset 74963, its columns at 76200-78900): `product_title`, `pic`, `product_id` (商品信息), `skus` (`dataIndex:"skus"`, raw offset 77692: one SKU shows its `sku_name`, several show
//     「共N个规格」 and expand into the sub-table `tG`, raw offset 73090, whose rows read `sku_name` and `stock_num`), `total_stock_num` (「当前库存」, raw offset 78641), `alarm_tips` (a warning text shown next
//     to the restock box, raw offset 78811), `can_update_stock` (when false the page says the product cannot be restocked from this page and offers 「忽略」, raw offsets 73142 / 73964), and `alarm_record_id` — the
//     row key (`expandedRowKeys` hold it) and what the card's 「忽略」 names (`tE({alarm_record_id:c,cb:r})`, raw offset 74902). The card's restock builder (`editProductStock`, raw offset 87193) reads each SKU as `sku_id`,
//     `sku_name`, `stock_num`, and its write (`t9`, raw offset 81227) is `batchUpdateStock` with `update_scene:"search_stock_alarm"`.
// The answer envelope is `{ data: [rows], page, total, … }` (the hook takes `e.page`, `e.total`, `e.data`); checked strictly, a changed answer is SCHEMA_MISMATCH. Units: stock numbers are counts of items; the
// alarm's rule (which threshold, which type) is not in the row beyond `alarm_tips` (the platform's words, shown as they are).
// Request: GET /product/tproduct/stockAlarmList?search_scene=search_stock_alarm&page=0&pageSize=10&need_sku=1&appid=1&_bid=ffa_goods.
// NOT covered: the card's sibling 「无库存 SKU 补货」 (scene search_sku_no_stock, the same path without need_sku, columns not read here), the 「忽略」 action, the restock itself (`fxg stock-set`).
// Not seen: any answer of this endpoint, whether `sku_id` here is the id `fxg sku-list` shows (the restock builder of the card sends this `sku_id` as the request's sku_id, and `fxg stock-set` takes the
// ids of `fxg sku-list`; that they are the same is not established), the platform's cap on page sizes above 20.

import { readJson, readList, rowsField, schemaMismatch, totalField, LIST_HELP, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';

export const ALARM_LIST_PATH = '/product/tproduct/stockAlarmList';
export const ALARM_SCENE = 'search_stock_alarm';
/** The page's own page sizes are 10 (its default) and 20. */
export const ALARM_DEFAULT_PAGE_SIZE = 10;
export const ALARM_MAX_PAGE_SIZE = 20;

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg stock-alarm-products — the products and SKUs in stock alarm right now: what to restock (read only)

${LIST_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request is the one the 商品管理 page's 触达优化 card 「库存预警补货」 makes: GET /product/tproduct/stockAlarmList with search_scene=search_stock_alarm and need_sku=1, page counted from 0,
pageSize 10 by default (the page's options are 10 and 20; at most ${ALARM_MAX_PAGE_SIZE}). rows: alarmRecordId (the alarm's id, the row key), productId, productName, totalStock (「当前库存」), canUpdateStock (false:
the page says the product cannot be restocked from that page), alarmTips (the platform's words about the alarm, as sent) and skus: [{ skuId, name, stockNum }] — the stock numbers are counts of items.
An empty result is a real empty list (no product is in alarm), never a failed read. To raise a stock use \`fxg stock-set --add\`: it is a related request, not the card's own — the card's 「确认补充库存」
posts to the same endpoint (/product/tproduct/batchUpdateStock) with an extra update_scene and SKU entries that carry neither spec_detail_ids nor exclude_stock, while \`fxg stock-set\` sends no update_scene and
its entries carry both. That the skuId here is the id \`fxg sku-list\` shows (what \`fxg stock-set --sku-id\` takes) is not established. NOT covered: the card's sibling 「无库存 SKU 补货」 and the
card's 「忽略」.
Evidence grade B: the request and the answer's fields come from the page's code; no capture holds an answer of this endpoint (the answer is checked strictly and a changed shape is SCHEMA_MISMATCH).
The HTTP form is unverified.
`;

/** The list request: page counted from 0, the scene, need_sku, and the goods app's common query (the keys in the order the page builds them). */
export function alarmListRequest(site, { page, pageSize }) {
    return buildRequest({
        site, path: ALARM_LIST_PATH, query: { search_scene: ALARM_SCENE, page: String(page), pageSize: String(pageSize), need_sku: '1', appid: '1', _bid: 'ffa_goods' },
    });
}

const DIGITS = /^[1-9]\d{0,31}$/;
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const absent = (v) => v === undefined || v === null;

function idText(v, label, what) {
    if (typeof v === 'string' && DIGITS.test(v)) return v;
    if (Number.isSafeInteger(v) && v > 0) return String(v);
    throw schemaMismatch(what, `${label} is ${kindOf(v)}${typeof v === 'number' || typeof v === 'string' ? ' (not a usable id)' : ''}, not a digit string or a whole number JavaScript reads exactly`);
}

/** One product row of the answer, checked (see the header). */
export function parseAlarmProduct(row, what, where) {
    const alarmRecordId = idText(row.alarm_record_id, `${where}: alarm_record_id`, what);
    const productId = idText(row.product_id, `${where}: product_id`, what);
    if (!Array.isArray(row.skus)) throw schemaMismatch(what, `${where}: "skus" is ${kindOf(row.skus)}, not a list (the page reads its length; this is the need_sku=1 scene)`);
    const seen = new Set();
    const skus = row.skus.map((s, i) => {
        const at = `${where}: skus[${i}]`;
        if (s === null || typeof s !== 'object' || Array.isArray(s)) throw schemaMismatch(what, `${at} is ${kindOf(s)}, not an object`);
        const skuId = idText(s.sku_id, `${at}: sku_id`, what);
        if (seen.has(skuId)) throw schemaMismatch(what, `${where}: SKU ${skuId} appears twice`);
        seen.add(skuId);
        if (!Number.isSafeInteger(s.stock_num)) throw schemaMismatch(what, `${at}: stock_num is ${kindOf(s.stock_num)}, not a whole number`);
        if (!absent(s.sku_name) && typeof s.sku_name !== 'string') throw schemaMismatch(what, `${at}: sku_name is ${kindOf(s.sku_name)}, not text`);
        return { skuId, name: s.sku_name ?? null, stockNum: s.stock_num };
    });
    if (!absent(row.total_stock_num) && !Number.isSafeInteger(row.total_stock_num)) throw schemaMismatch(what, `${where}: total_stock_num is ${kindOf(row.total_stock_num)}, not a whole number`);
    if (!absent(row.can_update_stock) && typeof row.can_update_stock !== 'boolean') throw schemaMismatch(what, `${where}: can_update_stock is ${kindOf(row.can_update_stock)}, not true or false`);
    for (const key of ['alarm_tips', 'product_title']) {
        if (!absent(row[key]) && typeof row[key] !== 'string') throw schemaMismatch(what, `${where}: ${key} is ${kindOf(row[key])}, not text`);
    }
    return {
        alarmRecordId, productId, productName: row.product_title ?? null, totalStock: row.total_stock_num ?? null,
        canUpdateStock: row.can_update_stock ?? null, alarmTips: row.alarm_tips ?? null, skus, row,
    };
}

/** The rows and total of one answer, checked against the contract in the header. */
export function alarmProductsPage(json, what = '库存预警商品') {
    const list = rowsField(json, 'data', what, { id: 'alarm_record_id' });
    const total = totalField(json, 'total', what);
    return { list: list.map((row, i) => parseAlarmProduct(row, what, `row ${i} of "data"`)), total };
}

/** What the command shows for a product. */
export function alarmProductRow(p) {
    return { alarmRecordId: p.alarmRecordId, productId: p.productId, productName: p.productName, totalStock: p.totalStock, canUpdateStock: p.canUpdateStock, alarmTips: p.alarmTips, skus: p.skus };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const paging = listOptions(opts, { defaultPageSize: ALARM_DEFAULT_PAGE_SIZE, maxPageSize: ALARM_MAX_PAGE_SIZE }); // usage errors before any transport exists
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '抖店库存预警商品', ...paging, firstPage: 0,
            readPage: async (page, pageSize) => {
                const what = `库存预警商品 page ${page}`;
                return alarmProductsPage(await readJson(t, site, alarmListRequest(site, { page, pageSize }), { what }), what);
            },
            rowKey: (p) => p.alarmRecordId,
            project: opts.raw ? (p) => p.row : alarmProductRow,
        });
        return { result: { site: site.id, command: 'stock-alarm-products', scene: ALARM_SCENE, ...list } };
    } finally {
        t.close();
    }
}
