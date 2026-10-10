// `compass category-price-products`: the top products of one price band of a category — ranked by payment amount, each with its payment range and whether the platform lets you add it as a competitor —
// last 7 days — 罗盘 市场 › 类目概览 › 价格带分析 (the page captured as "category"; CP-14 / CP-07). Read only. Other shops' products (market data); the bands come from `compass category-price-bands`.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_chance_market/category_overview_price_analysis_product
//   begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending the last day the platform has data for - on the capture's day, yesterday), date_type 21, activity_id "", industry_id, category_id = "<first-level id>,<second-level id>", price_band (the band's
//   label as TEXT, "40以上" on the capture: the band the price-band answer marked as its default) — with both app headers (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured
//   request). No paging fields are sent. The window is the only one seen; no option changes it. The category and the band are REQUIRED (category-market-common.mjs).
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 类目概览 page (/shop/chance/category-overview) asks GET /compass_api/config_center/data_range_v2 ONCE, with
// data_type shop_market_category_overview and that path (capture category.json, 2026-09-28: record 75, before the price-band requests at 99 and 101 and the product request at 102). The page's code
// (shop_market/static/js/async/shop_category_mining.3e7d4002.js; evidence B) ties the request to it: the picker is made with bizType shop_market_category_overview (@48471 and @105284), its onChange
// writes the category overview store's date_value (@105999 and @106097), and the product request (the call is @37516) is spread with that date_value. The picker ends its 近7天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock. The main window's sweep of the 107 罗盘 read commands at
// 02:38 on 2026-10-10 could not run it (it needs a category and a band: exit 2, no request), and the later run at 03:18 did not run it either (the band comes from category-price-bands, which answered st
// 100008 「日期校验失败」 for the same window); that this command's own request was refused is therefore NOT seen. It now reads the configuration first and alone (picker-window.mjs, through runRead's
// spec.picker: one GET, the picker's own request, before the product request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days
// ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A
// configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the product request, with its own error: nothing falls back to
// "yesterday" and nothing is retried. This command was not run at 02:38 (exit 2, no request), at 03:18, at 03:52 or at 04:07 on 2026-10-10 (it needs a price band: a priceBand of category-price-bands).
// `compass category-price-bands`, which asks the same picker and takes the same window from it, was seen live at 04:07 on 2026-10-10 (page transport, read only): exit 0 with the window 2026-10-02 … 2026-10-08, the one note,
// accepted by the platform on its own endpoint.
// SEEN LIVE, twice: this command itself, at 05:25 and at 09:15 on 2026-10-10 (page transport, read only; the category ids taken from the sweep's own outputs and the price band from the
// category-price-bands answer of the same sweep; docs/VALIDATION.md sections 48 and 50), 2 requests and exit 0 each time. At 05:25 the platform's last day with data was still 2026-10-08:
// the window 2026-10-02 … 2026-10-08 and the one [WINDOW_NOT_YESTERDAY] note. At 09:15 the configuration's last day with data was 2026-10-09: the window 2026-10-03 … 2026-10-09, which ends yesterday,
// and no [WINDOW_NOT_YESTERDAY] note. So the platform accepted both windows on this command's own endpoint.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form (the configuration read included).
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info } × 15 ], meta: [ { index_name, index_display, index_tip, sorted?, children [] } ] (four columns: rank_no 「排名」, product_info
//   「商品基础信息」, cate_pay_amt 「用户支付金额」, add_competition_info 「添加竞对信息」) } — the top 15 of the band, ranked 1…15, no total and no paging. A row: rank_no (text), product_info (group:
//   product_id_value (19-digit text), product_name_value, product_image_value), cate_pay_amt (a range cell, unit 3 = fen, out_period_ratio without a value: unit 6), add_competition_info (group:
//   is_addable_value (text "true" / "false"), not_addable_reason_value (text; the reason when it is "false", e.g. the target product being off shelf). The is_addable flag is the platform's own
//   gate for adding the product as a competitor (the 加入竞对 button of the market boards, which `compass track-competitor` sends): read it here before picking a product. The image is left out (--raw).
//
// Every row must carry its rank (1, 2, 3 … consecutive), its product id and name, the range cell in unit 3 and both add_competition_info texts, and meta must name the four columns in that
// order, or the answer is SCHEMA_MISMATCH. Not seen: another band, another category, fewer or more than 15 products, an empty list. HTTP form: not yet checked (the configuration read included).

import { CATEGORY_OPTIONS } from './market-common.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needId, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { flatString, groupValueString, priceBandOption, rangeCell, rankNumber, requiredCategory } from './category-market-common.mjs';
import { rowsField } from '../../read.mjs';

export const PATH = '/compass_api/shop/product/product_chance_market/category_overview_price_analysis_product';
const WHAT = '罗盘价格带商品';
/** The date picker of the page this command reads (类目概览): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'shop_market_category_overview', path: '/shop/chance/category-overview' });
export const COLUMNS = Object.freeze(['rank_no', 'product_info', 'cate_pay_amt', 'add_competition_info']);

export const options = { 'price-band': { type: 'string' }, ...CATEGORY_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass category-price-products — 罗盘 类目概览 › 价格带分析: the top products of one price band of a category, last 7 days (read only)

  --industry-id <n>    industry, as the page sends it (required)
  --category-id <ids>  "<first-level id>,<second-level id>" (required; dy compass rank-categories lists valid pairs)
  --price-band <text>  the band, as the platform names it — a priceBand of dy compass category-price-bands, for example its defaultSelectedPriceBand such as "40以上" (required)
${READ_HELP}
Other shops' products (market data).
Window: the page's own 近7天 (date_type 21): the 7 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the
day before. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any
other, alone — before the product request) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last
day with data). The clock does not decide: the old command, which sent the 7 days ending yesterday (2026-10-09), was not run at night (it needs a category and a band; category-price-bands,
which supplies the band and has the same window, was refused at 03:18 — st 100008 「日期校验失败」), so its own refusal is not seen; the configurations read at 02:44 said the platform's last day
with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the product request — and the result's window says it
too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that
cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the product request, with its own error: nothing falls back to "yesterday" and nothing
is retried. Over --transport http the same read goes first. compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
No other window has been seen sent. The answer is the band's top 15 (no paging, no total).
Each row: rank, product { productId, name } (the image is left out; --raw has it), payAmount — a RANGE { unit, unitCode, lower, upper, changeRatio } (unit fen = 分; the page shows 元 = / 100; changeRatio
null: the platform says no value) — and addable { isAddable (the platform's own gate for adding the product as a competitor, the 加入竞对 button), reason (the platform's words when it is false,
for example the target product being off shelf; null when it sends none) }. The result carries columns (the platform's Chinese column names) and the band and category asked for.
Seen live twice (05:25 and 09:15 on 2026-10-10; page transport, read only; the category ids taken from the sweep's own outputs and the price band from the category-price-bands answer of the same
sweep; docs/VALIDATION.md sections 48 and 50), 2 requests and exit 0 each time. At 05:25 the platform's last day with data was still 2026-10-08: the window 2026-10-02 … 2026-10-08 and the one
[WINDOW_NOT_YESTERDAY] note. At 09:15 the configuration's last day with data was 2026-10-09: the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note. The platform
accepted both windows on this endpoint.
This command was not run at 02:38, 03:18, 03:52 or 04:07 on 2026-10-10 (it needs a price band). category-price-bands, which has the same picker and window, was seen at 04:07 on 2026-10-10
(page transport, read only): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21) and the one note - the platform accepted it on that command's endpoint.
Not verified: the page's display, other bands or categories, fewer or more than 15 products, an empty list, other days than those runs, the HTTP form (the configuration read included).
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
        command: 'category-price-products', label: WHAT, path: PATH, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        check: (o) => { requiredCategory(o); priceBandOption(o['price-band']); },
        query: (w, o) => {
            const c = requiredCategory(o);
            return { ...windowQuery(w), activity_id: '', industry_id: c.industryId, category_id: c.categoryId, price_band: priceBandOption(o['price-band']) };
        },
        extra: (o) => ({ category: requiredCategory(o), priceBand: priceBandOption(o['price-band']) }),
        read: (json) => bandProductsOf(json),
    });
}
