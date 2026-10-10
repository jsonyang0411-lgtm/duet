// `compass category-price-bands`: how one category's payments split over price bands — the bands ranked by payment amount, each with its amount, share, orders, buyers, pieces, selling
// products and unit prices, last 7 days — 罗盘 市场 › 类目概览 › 价格带分析 (the page captured as "category"; CP-14 / CP-07). Read only. Market data of a whole category: every figure is an
// aggregate over other shops' sales and comes as a RANGE. The products inside a band are `compass category-price-products`.
//
// The request the page sends (captured 2026-09-28, twice, identical): GET /compass_api/shop/product/product_chance_market/category_overview_price_band_distribution
//   sort_field cate_pay_amt, is_asc false, page_no, page_size 5, industry_id, category_id = "<first-level id>,<second-level id>", price_band_type 1, date_type 21 with begin_date /
//   end_date "YYYY/MM/DD 00:00:00" (the 7 days ending the last day the platform has data for - on the capture's day, yesterday), activity_id "" — with both app headers (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured request).
//   The sort, price_band_type and the window are the only values seen; no option changes them. The category is REQUIRED (category-market-common.mjs: the page's own default could not be
//   reproduced from its category tree).
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 类目概览 page (/shop/chance/category-overview) asks GET /compass_api/config_center/data_range_v2 ONCE, with
// data_type shop_market_category_overview and that path (capture category.json, 2026-09-28: record 75, before the price-band requests at 99 and 101 and the product request at 102). The page's code
// (shop_market/static/js/async/shop_category_mining.3e7d4002.js; evidence B) ties the request to it: the picker is made with bizType shop_market_category_overview (@48471 and @105284), its onChange
// writes the category overview store's date_value (@105999 and @106097), and the price-band request (the call is @36121) is spread with that date_value. The picker ends its 近7天 window at the last day
// the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 03:18 on 2026-10-10 (a later run than the main
// window's sweep, which could not run it without a category: exit 2) it answered st 100008 「日期校验失败」 (the facts file of that night, section 4). It now reads the configuration first and alone
// (picker-window.mjs, through runList's spec.picker: one GET, the picker's own request, before page 1) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets
// both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate,
// endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before page 1, with its own error: nothing
// falls back to "yesterday" and nothing is retried. SEEN LIVE, once: this command with the configuration read first, at 04:07 on 2026-10-10 (page transport, read only, with the ids taken from `compass rank-categories`;
// the main window's run of that night, kept outside the repository): exit 0, with the window 2026-10-02 … 2026-10-08 - the configuration's entry for 近7天 (data_range_map 21), ending at its max_date, 2026-10-08, the
// platform's last day with data - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the clock's at 03:18 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, the industry and category ids taken from that
// sweep's own outputs; docs/VALIDATION.md section 50): the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday,
// and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration
// read first was made on 2026-10-10); the HTTP form (the configuration read included).
//
// Answer contract (seen 2026-09-28, page 1: 5 rows, no total): { st: 0, msg: "", data: [ { cell_info } … ], meta: [ { index_name, index_display, index_tip, sorted?, children [] } ] (ten columns:
//   rank_no 「排名」, price_band 「价格带」, cate_pay_amt 「用户支付金额」 (sorted -1: descending), cate_pay_amt_ratio 「成交占比」 (tip: the platform's definition), cate_pay_combo_cnt 「成交件数」, cate_pay_ucnt 「成交人数」,
//   cate_pay_cnt 「成交订单量」, cate_pay_product_cnt 「动销商品数」, cate_per_pay_combo_cnt 「件单价」, cate_per_pay_ucnt 「客单价」), extra: { default_selected_price_band: "40以上" } }. A row: rank_no and price_band
//   (text cells: the rank as text, the band as the platform's label — 5 bands "40以上", "23-40", "13-23", "7-13", "0-7" on the capture, ranked 1…5 in that order), and eight range cells with the
//   units of the front end's enum: cate_pay_amt, cate_per_pay_combo_cnt and cate_per_pay_ucnt 3 (fen), cate_pay_amt_ratio 4 (a fraction), cate_pay_cnt, cate_pay_combo_cnt, cate_pay_ucnt and
//   cate_pay_product_cnt 5 (counts); their out_period_ratio is unit 4 with a number, except the ratio cell's (unit 6: no value). The page shows 元 = fen / 100; not compared with the page's display.
//
// Every row must carry its rank (1, 2, 3 … consecutive), its band and the eight range cells with the units above, and meta must name the ten columns in that order, or the answer is
// SCHEMA_MISMATCH. The answer carries no total: the read is complete only when a short page shows the end (--max-pages 2 or more). Not seen: a page after the first, another category,
// a category with more than 5 bands, an empty list. HTTP form: not yet checked (the configuration read included).

import { CATEGORY_OPTIONS, rankListHelp } from './market-common.mjs';
import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, flatIn, mismatch, needString, runList } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { flatString, rangeCell, rankNumber, requiredCategory } from './category-market-common.mjs';

export const PATH = '/compass_api/shop/product/product_chance_market/category_overview_price_band_distribution';
export const PAGE_SIZE = 5;
const WHAT = '罗盘类目价格带';
/** The date picker of the page this command reads (类目概览): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'shop_market_category_overview', path: '/shop/chance/category-overview' });
/** The eight range columns in the page's order, with the unit code each carried. */
export const METRICS = Object.freeze([
    ['cate_pay_amt', 3], ['cate_pay_amt_ratio', 4], ['cate_pay_combo_cnt', 5], ['cate_pay_ucnt', 5], ['cate_pay_cnt', 5], ['cate_pay_product_cnt', 5], ['cate_per_pay_combo_cnt', 3], ['cate_per_pay_ucnt', 3],
].map(Object.freeze));
export const COLUMNS = Object.freeze(['rank_no', 'price_band', ...METRICS.map(([n]) => n)]);

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass category-price-bands — 罗盘 类目概览 › 价格带分析: how a category's payments split over price bands, last 7 days (read only)

  --industry-id <n>    industry, as the page sends it (required)
  --category-id <ids>  "<first-level id>,<second-level id>" (required; dy compass rank-categories lists valid pairs)
${rankListHelp(PAGE_SIZE)}${READ_HELP.split('\n').filter((l) => !l.includes('--raw')).join('\n')}
Market data of a whole category: every figure is an aggregate over other shops' sales and comes as a RANGE.
Window: the page's own 近7天 (date_type 21): the 7 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the
day before. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any
other, alone — before page 1) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with
data). The clock does not decide: found live at 03:18 on 2026-10-10 (a later run than the sweep of 02:38, which could not run it without ids; the ids taken from rank-categories) the old
command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When
the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before page 1 — and the result's window says it too: window { dateType, dateTypeName, begin,
end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a verification wall,
a login that is gone, another shape) ends the run before page 1, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
Sort cate_pay_amt descending, price_band_type 1: the only values seen sent, so none is offered.
Each row: rank, priceBand (the platform's label, e.g. "40以上", "23-40"), and metrics — one per column: cate_pay_amt (用户支付金额), cate_pay_amt_ratio (成交占比), cate_pay_combo_cnt (成交件数), cate_pay_ucnt (成交人数),
cate_pay_cnt (成交订单量), cate_pay_product_cnt (动销商品数), cate_per_pay_combo_cnt (件单价), cate_per_pay_ucnt (客单价) — each { unit, unitCode, lower, upper, changeRatio }: unit fen (分; the page shows 元 = / 100), ratio
(a fraction) or count; changeRatio is the change against the previous period (null when the platform says no value, as it does for the ratio column). The result carries columns (the platform's
own Chinese names and hover texts, by column name) and defaultSelectedPriceBand (the band the page opens with). The answer has no total: complete is true only when a short page shows the end
(--max-pages 2 or more).
Seen live once with the configuration read first (04:07 on 2026-10-10, page transport, read only, with ids taken from rank-categories): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21,
ending the platform's last day with data) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 03:18 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, the industry and category ids taken from that sweep's own outputs;
docs/VALIDATION.md section 50): the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, other categories, a category with more than 5 bands, an empty list, other days than that run, the HTTP form (the configuration read included).
`;

const idOfRow = (row) => {
    const v = row?.cell_info?.price_band?.price_band_value?.value?.value_str;
    return typeof v === 'string' && v !== '' ? v : undefined;
};

/** One page of the list, checked against the contract above; the column labels are kept in kept.columns, the page's default band in kept.defaultBand. Exported for tests. */
export function bandsPage(json, what = WHAT, kept = {}) {
    const got = flatIn(json, what, { id: idOfRow, idName: 'price band', meta: true, columns: COLUMNS });
    if (got.meta.map((m) => m.index_name).join() !== COLUMNS.join()) throw mismatch(what, `"meta" does not name ${COLUMNS.join(', ')} in that order`);
    const extra = json.extra;
    if (extra === null || typeof extra !== 'object' || Array.isArray(extra)) throw mismatch(what, '"extra" is missing or not an object');
    const band = needString(extra, 'default_selected_price_band', what);
    if (kept.columns === undefined) {
        kept.columns = Object.fromEntries(got.meta.map((m) => [m.index_name, { label: typeof m.index_display === 'string' && m.index_display !== '' ? m.index_display : null, definition: typeof m.index_tip === 'string' && m.index_tip !== '' ? m.index_tip : null }]));
        kept.defaultBand = band === '' ? null : band;
    }
    return { list: got.list, total: null };
}

/** One row as documented in the help. Exported for tests. */
export function bandRow(row) {
    const w = `${WHAT} row`;
    const band = flatString(row, 'price_band', w);
    if (band === '') throw mismatch(w, 'the "price_band" cell is empty');
    return {
        rank: rankNumber(flatString(row, 'rank_no', w), w), priceBand: band,
        metrics: Object.fromEntries(METRICS.map(([name, unit]) => [name, rangeCell(row, name, unit, w)])),
    };
}

export function run(opts, ctx) {
    return runList(opts, ctx, {
        command: 'category-price-bands', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        check: (o) => { requiredCategory(o); },
        query: (page, pageSize, w, o) => {
            const c = requiredCategory(o);
            return {
                sort_field: 'cate_pay_amt', is_asc: 'false', page_no: String(page), page_size: String(pageSize), industry_id: c.industryId, category_id: c.categoryId, price_band_type: '1',
                ...windowQuery(w), activity_id: '',
            };
        },
        readPage: (json, what, kept) => bandsPage(json, what, kept),
        rowKey: idOfRow,
        project: bandRow,
        extra: (o, kept) => ({ category: requiredCategory(o), columns: kept.columns ?? null, defaultSelectedPriceBand: kept.defaultBand ?? null }),
    });
}
