// `compass category-price-products`: the top products of one price band of a category — ranked by payment amount, each with its payment range and whether the platform lets you add it as a competitor —
// last 7 days — 罗盘 市场 › 类目概览 › 价格带分析 (the page captured as "category"; CP-14 / CP-07). Read only. Other shops' products (market data); the bands come from `compass category-price-bands`.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_chance_market/category_overview_price_analysis_product
//   begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), date_type 21, activity_id "", industry_id, category_id = "<first-level id>,<second-level id>", price_band (the band's
//   label as TEXT, "40以上" on the capture: the band the price-band answer marked as its default) — with both app headers (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured
//   request). No paging fields are sent. The window is the only one seen; no option changes it. The category and the band are REQUIRED (category-market-common.mjs).
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info } × 15 ], meta: [ { index_name, index_display, index_tip, sorted?, children [] } ] (four columns: rank_no 「排名」, product_info
//   「商品基础信息」, cate_pay_amt 「用户支付金额」, add_competition_info 「添加竞对信息」) } — the top 15 of the band, ranked 1…15, no total and no paging. A row: rank_no (text), product_info (group:
//   product_id_value (19-digit text), product_name_value, product_image_value), cate_pay_amt (a range cell, unit 3 = fen, out_period_ratio without a value: unit 6), add_competition_info (group:
//   is_addable_value (text "true" / "false"), not_addable_reason_value (text; the reason when it is "false", e.g. the target product being off shelf). The is_addable flag is the platform's own
//   gate for adding the product as a competitor (the 加入竞对 button of the market boards, which `compass track-competitor` sends): read it here before picking a product. The image is left out (--raw).
//
// Every row must carry its rank (1, 2, 3 … consecutive), its product id and name, the range cell in unit 3 and both add_competition_info texts, and meta must name the four columns in that
// order, or the answer is SCHEMA_MISMATCH. Not seen: another band, another category, fewer or more than 15 products, an empty list. HTTP form: not yet checked.

import { CATEGORY_OPTIONS } from './market-common.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needId, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { flatString, groupValueString, priceBandOption, rangeCell, rankNumber, requiredCategory } from './category-market-common.mjs';
import { rowsField } from '../../read.mjs';

export const PATH = '/compass_api/shop/product/product_chance_market/category_overview_price_analysis_product';
const WHAT = '罗盘价格带商品';
export const COLUMNS = Object.freeze(['rank_no', 'product_info', 'cate_pay_amt', 'add_competition_info']);

export const options = { 'price-band': { type: 'string' }, ...CATEGORY_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass category-price-products — 罗盘 类目概览 › 价格带分析: the top products of one price band of a category, last 7 days (read only)

  --industry-id <n>    industry, as the page sends it (required)
  --category-id <ids>  "<first-level id>,<second-level id>" (required; dy compass rank-categories lists valid pairs)
  --price-band <text>  the band, as the platform names it — a priceBand of dy compass category-price-bands, for example its defaultSelectedPriceBand such as "40以上" (required)
${READ_HELP}
Other shops' products (market data). Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen sent. The answer is the band's top 15
(no paging, no total).
Each row: rank, product { productId, name } (the image is left out; --raw has it), payAmount — a RANGE { unit, unitCode, lower, upper, changeRatio } (unit fen = 分; the page shows 元 = / 100; changeRatio
null: the platform says no value) — and addable { isAddable (the platform's own gate for adding the product as a competitor, the 加入竞对 button), reason (the platform's words when it is false,
for example the target product being off shelf; null when it sends none) }. The result carries columns (the platform's Chinese column names) and the band and category asked for.
Not verified: the page's display, other bands or categories, fewer or more than 15 products, an empty list, the HTTP form.
`;

/** The products of one price_analysis_product answer, checked against the contract above. Exported for tests. */
export function bandProductsOf(json, what = WHAT) {
    const list = rowsField(json, 'data', what);
    const meta = rowsField(json, 'meta', what, { id: 'index_name' });
    if (meta.map((m) => m.index_name).join() !== COLUMNS.join()) throw mismatch(what, `"meta" does not name ${COLUMNS.join(', ')} in that order`);
    const seen = new Set();
    const rows = list.map((row, i) => {
        const w = `${what} row ${i}`;
        if (!isObject(row) || !isObject(row.cell_info)) throw mismatch(what, `row ${i} of "data" has no cell_info`);
        const rank = rankNumber(flatString(row, 'rank_no', w), w);
        if (rank !== i + 1) throw mismatch(what, `row ${i} has rank ${rank}; the ranks must run 1, 2, 3 … in the order of the rows`);
        const productId = needId(groupValueString(row, 'product_info', 'product_id', w), w, 'product_id');
        if (seen.has(productId)) throw mismatch(what, `the product ${productId} is listed twice`);
        seen.add(productId);
        const name = groupValueString(row, 'product_info', 'product_name', w);
        groupValueString(row, 'product_info', 'product_image', w);
        const flag = groupValueString(row, 'add_competition_info', 'is_addable', w);
        if (flag !== 'true' && flag !== 'false') throw mismatch(w, `"is_addable" is "${flag.slice(0, 20)}", neither "true" nor "false"`);
        const reason = groupValueString(row, 'add_competition_info', 'not_addable_reason', w);
        return {
            rank, product: { productId, name: name === '' ? null : name }, payAmount: rangeCell(row, 'cate_pay_amt', 3, w),
            addable: { isAddable: flag === 'true', reason: reason === '' ? null : reason },
        };
    });
    return {
        columns: Object.fromEntries(meta.map((m) => [m.index_name, typeof m.index_display === 'string' && m.index_display !== '' ? m.index_display : null])),
        count: rows.length, rows,
    };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'category-price-products', label: WHAT, path: PATH, window: 'last7', headers: APP_HEADERS,
        check: (o) => { requiredCategory(o); priceBandOption(o['price-band']); },
        query: (w, o) => {
            const c = requiredCategory(o);
            return { ...windowQuery(w), activity_id: '', industry_id: c.industryId, category_id: c.categoryId, price_band: priceBandOption(o['price-band']) };
        },
        extra: (o) => ({ category: requiredCategory(o), priceBand: priceBandOption(o['price-band']) }),
        read: (json) => bandProductsOf(json),
    });
}
