// `compass category-price-bands`: how one category's payments split over price bands — the bands ranked by payment amount, each with its amount, share, orders, buyers, pieces, selling
// products and unit prices, last 7 days — 罗盘 市场 › 类目概览 › 价格带分析 (the page captured as "category"; CP-14 / CP-07). Read only. Market data of a whole category: every figure is an
// aggregate over other shops' sales and comes as a RANGE. The products inside a band are `compass category-price-products`.
//
// The request the page sends (captured 2026-09-28, twice, identical): GET /compass_api/shop/product/product_chance_market/category_overview_price_band_distribution
//   sort_field cate_pay_amt, is_asc false, page_no, page_size 5, industry_id, category_id = "<first-level id>,<second-level id>", price_band_type 1, date_type 21 with begin_date /
//   end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "" — with both app headers (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured request).
//   The sort, price_band_type and the window are the only values seen; no option changes them. The category is REQUIRED (category-market-common.mjs: the page's own default could not be
//   reproduced from its category tree).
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
// a category with more than 5 bands, an empty list. HTTP form: not yet checked.

import { CATEGORY_OPTIONS, rankListHelp } from './market-common.mjs';
import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, flatIn, mismatch, needString, runList } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { flatString, rangeCell, rankNumber, requiredCategory } from './category-market-common.mjs';

export const PATH = '/compass_api/shop/product/product_chance_market/category_overview_price_band_distribution';
export const PAGE_SIZE = 5;
const WHAT = '罗盘类目价格带';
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
Market data of a whole category: every figure is an aggregate over other shops' sales and comes as a RANGE. Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time);
sort cate_pay_amt descending, price_band_type 1: the only values seen sent, so none is offered.
Each row: rank, priceBand (the platform's label, e.g. "40以上", "23-40"), and metrics — one per column: cate_pay_amt (用户支付金额), cate_pay_amt_ratio (成交占比), cate_pay_combo_cnt (成交件数), cate_pay_ucnt (成交人数),
cate_pay_cnt (成交订单量), cate_pay_product_cnt (动销商品数), cate_per_pay_combo_cnt (件单价), cate_per_pay_ucnt (客单价) — each { unit, unitCode, lower, upper, changeRatio }: unit fen (分; the page shows 元 = / 100), ratio
(a fraction) or count; changeRatio is the change against the previous period (null when the platform says no value, as it does for the ratio column). The result carries columns (the platform's
own Chinese names and hover texts, by column name) and defaultSelectedPriceBand (the band the page opens with). The answer has no total: complete is true only when a short page shows the end
(--max-pages 2 or more).
Not verified: the page's display, pages after the first, other categories, a category with more than 5 bands, an empty list, the HTTP form.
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
        command: 'category-price-bands', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last7', headers: APP_HEADERS,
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
