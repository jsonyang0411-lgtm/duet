// `compass category-dig-cards`: the categories the platform picks out inside one first-level category as worth digging — each with its payment range, its growth, its demand-supply rate, the
// platform's standing labels and its top products — last 7 days — 罗盘 商机 › 商品机会 (page /shop/chance/product-chance; CP-14). Read only. Market data of other shops: the payment figure is a
// RANGE, never a point, and the products listed are other shops' too.
//
// The request the page sends (captured 2026-09-28, once): GET /compass_api/shop/product/product_chance_market/dig_cate_cards
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending the last day the platform has data for - on the capture's day, yesterday), activity_id "", industry_id, first_cate_id (a first-level category id), content_type 1 —
//   with both app headers (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured request). The page picks industry_id and first_cate_id itself (the category chooser above the
//   cards); the list it chooses them from (dig_cate_list) was captured truncated, so neither has a default here and both are REQUIRED: `dy compass rank-categories` lists the ids of
//   the same category tree. content_type 1 is the only value seen; no option changes it, and no option changes the window.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 商品机会 page (/shop/chance/product-chance) asks GET /compass_api/config_center/data_range_v2 ONCE, with
// data_type product_chance_market_cate_dig and that path (capture product-chance.json, 2026-09-28: record 73, before dig_cate_list at 93 and 94 and dig_cate_cards at 98). The page's code
// (shop_market/static/js/async/6808.6283e986.js; evidence B) ties the request to it: the page's picker is made with bizType product_chance_market_cate_dig when the open tab is 潜力类目挖掘 - the default,
// useState(G.POTENTIAL_CATE_DIG) @3229 - and product_chance_market_cate_insight on the other tab (@168955), its onChange writes the shared date value (@170686), and the 潜力类目挖掘 content (@142931, rendered
// @170952) spreads that date value into the dig_cate_cards request (@143731; the call is @129432). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the
// early hours the day before. This command used to send the 7 days ending yesterday by the clock. The main window's sweep of the 107 罗盘 read commands at 02:38 on 2026-10-10 could not run it (it needs
// --industry-id and --first-cate-id: exit 2, no request); run at 03:18 with ids taken from rank-categories it answered st 100008 「日期校验失败」, as category-price-bands did (the facts file of that night,
// section 4). It now reads the configuration first and alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request, before the cards) and takes the window from it: the
// configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr
// ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77,
// another shape) ends the run before the cards, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, once: this command with the configuration read first, at 04:07 on 2026-10-10
// (page transport, read only, with ids taken from `compass rank-categories`; the main window's run of that night, kept outside the repository): exit 0, with the window 2026-10-02 … 2026-10-08 - the configuration's entry
// for 近7天 (data_range_map 21), ending at its max_date, 2026-10-08, the platform's last day with data - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused
// the clock's at 03:18 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, the industry and category ids taken from that
// sweep's own outputs; docs/VALIDATION.md section 50): the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday,
// and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form (the configuration read included).
//
// Answer contract (seen 2026-09-28, 3 rows): { st: 0, msg: "", data: { module_data: { core_data_0: { compass_general_table_value: { basic_meta (9 columns, in the order below), data: [ { cell_info } × 3 ],
//   meta: [] }, data_type 600 } } } } — no page_result, no total: the cards are the platform's top few. A row's cells (every one seen on all 3 rows): rank (cell_type 2, value unit 5, 1 2 3),
//   cate_info (cell_type 57: category { category_id (a JSON number, 10 digits), category_name }), pay_amt (cell_type 2: extra_value { lower, upper } in unit 3 = fen — a RANGE — and value
//   { unit 6 }, no point), pay_amt_incr_rate (unit 4, a fraction, positive on all 3), demand_supply_rate (unit 5, a fractional number), three tag cells pay_amt_tag / pay_amt_incr_rate_tag /
//   demand_supply_rate_tag (cell_type 2, value { unit 1, value_str }: the platform's standing words, "<label>第<n>名" on the capture; on ONE cell of the 9 the tag is absent and index_values is
//   the empty object — no tag, null here) and top_product_list (cell_type 70: product_list of 10 { product_id (19-digit text), product_name, product_image, detail_h5_url, qr_code,
//   sale_price (a whole number) } — 30 distinct ids over the 3 rows). The three rows are consecutive ranks 1, 2, 3 and three different categories. What the labels and the two rates are
//   computed from (the comparison period of the growth rate, the peers of the standings) is the platform's; it was not established here. sale_price is passed on as the platform's integer
//   (the same field reads as fen in rank-video's product popup; not compared with this page's display).
//
// Every row must carry all nine cells in the shapes above, ranks 1, 2, 3 … in row order, a category id not seen on an earlier row, a range with lower ≤ upper and a product list whose items
// carry an id and a name, or the answer is SCHEMA_MISMATCH. basic_meta must name the nine columns in that order. Not seen: another first-level category, another industry, another
// content_type, fewer or more than 3 rows, a product list other than 10 items, a zero growth rate. HTTP form: not yet checked (the configuration read included).

import { usageError } from '../../errors.mjs';
import { rowsField } from '../../read.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needId, needNumber, needString, runRead, tableIn, unitLabel } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';

export const PATH = '/compass_api/shop/product/product_chance_market/dig_cate_cards';
const WHAT = '罗盘挖掘类目卡片';
/** The date picker of the page this command reads (商品机会, tab 潜力类目挖掘): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'product_chance_market_cate_dig', path: '/shop/chance/product-chance' });
const MODULE = 'core_data_0';
/** The nine columns in the order the answer's basic_meta names them. */
export const COLUMNS = Object.freeze(['cate_info', 'rank', 'pay_amt', 'pay_amt_incr_rate', 'demand_supply_rate', 'pay_amt_tag', 'pay_amt_incr_rate_tag', 'demand_supply_rate_tag', 'top_product_list']);
const ID = /^[1-9]\d{0,18}$/;

export const options = { 'industry-id': { type: 'string' }, 'first-cate-id': { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass category-dig-cards — 罗盘 商机 › 商品机会: the categories the platform picks out inside one first-level category, last 7 days (read only)

  --industry-id <n>     industry, as the page sends it (required)
  --first-cate-id <n>   first-level category id, as the page sends it (required; dy compass rank-categories lists the ids of the category tree)
${READ_HELP}
Market data of other shops: the payment figure is a RANGE, the products are other shops'.
Window: the page's own 近7天 (date_type 21): the 7 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the
day before. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any
other, alone — before the cards) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with
data). The clock does not decide: found live at 03:18 on 2026-10-10 (a later run than the sweep of 02:38, which could not run it without ids; the ids taken from rank-categories) the old
command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When
the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the cards — and the result's window says it too: window { dateType, dateTypeName,
begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a
verification wall, a login that is gone, another shape) ends the run before the cards, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the
same read goes first. compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
content_type 1 is the only value seen sent, so no other is offered. The page chooses industry and first-level category itself (from a list that was captured truncated), so neither has a default.
Each row: rank, category { categoryId, name }, payAmount — a RANGE { unit, unitCode, lower, upper } (unit fen = 分; the page shows 元 = / 100) with payAmountTag (the platform's standing
words, for example a rank among categories; null when it sends none), growth { ratio (pay_amt_incr_rate, a fraction), tag }, demandSupply { value (the platform's number, unit count), tag } and
topProducts [{ productId, name, salePrice }] (the platform's integer: fen by the reading rank-video's product popup uses; not compared with this page's display; images, links and QR codes
are left out, --raw has them). The result carries the platform's Chinese column names and hover texts (columns) and the industry and category asked for.
Seen live once with the configuration read first (04:07 on 2026-10-10, page transport, read only, with ids taken from rank-categories): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21,
ending the platform's last day with data) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 03:18 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, the industry and category ids taken from that sweep's own outputs;
docs/VALIDATION.md section 50): the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, what the tags and the two rates are computed from, other categories or industries, a different number of rows or products, other days than that run, the HTTP form (the configuration read included).
`;

/** --industry-id and --first-cate-id, required, validated before anything is made. */
export function requiredIds(o) {
    const industry = o['industry-id'];
    const first = o['first-cate-id'];
    if (industry === undefined || first === undefined) throw usageError('--industry-id and --first-cate-id are required (the page picks them itself; dy compass rank-categories lists the ids of the category tree)');
    for (const [flag, v] of [['--industry-id', industry], ['--first-cate-id', first]]) {
        if (typeof v !== 'string' || !ID.test(v)) throw usageError(`${flag} must be digits without a leading zero, as the page sends them (got "${String(v).slice(0, 40)}")`);
    }
    return { industryId: industry, firstCateId: first };
}

/** A cell of cell_type 2 carrying an index_values object. */
function indexValues(row, name, w) {
    const c = row.cell_info[name];
    if (!isObject(c) || c.cell_type !== 2 || !isObject(c.index_values)) throw mismatch(w, `the "${name}" cell is not a metric cell (cell_type 2 with index_values)`);
    return c.index_values;
}

/** The number of a { unit, value } figure in the unit code this column carried on the capture. */
function figure(row, name, unitCode, w) {
    const v = indexValues(row, name, w).value;
    if (!isObject(v)) throw mismatch(w, `the "${name}" cell has no value`);
    if (v.unit !== unitCode) throw mismatch(w, `the "${name}" cell is in unit ${String(v.unit)}, not ${unitCode} as on the capture`);
    return needNumber(v, 'value', `${w} ${name}`);
}

/** A tag cell: the platform's words, or null when the cell is the empty object the platform sends for "no tag"; anything else is a changed answer. */
function tag(row, name, w) {
    const iv = indexValues(row, name, w);
    const v = iv.value;
    if (v === undefined) {
        if (Object.keys(iv).length !== 0) throw mismatch(w, `the "${name}" cell has no value but is not the empty "no tag" object`);
        return null;
    }
    if (!isObject(v) || v.unit !== 1 || typeof v.value_str !== 'string') throw mismatch(w, `the "${name}" cell's value is not a text (unit 1)`);
    return v.value_str === '' ? null : v.value_str;
}

/** The payment RANGE of a row: lower and upper in unit 3, lower ≤ upper, and no point value (value in unit 6). */
function payRange(row, w) {
    const iv = indexValues(row, 'pay_amt', w);
    const r = iv.extra_value;
    if (!isObject(r) || !isObject(r.lower) || !isObject(r.upper)) throw mismatch(w, 'the "pay_amt" cell has no extra_value lower / upper');
    if (r.lower.unit !== 3 || r.upper.unit !== 3) throw mismatch(w, 'the "pay_amt" range is not in unit 3 as on the capture');
    const lower = needNumber(r.lower, 'value', `${w} pay_amt lower`);
    const upper = needNumber(r.upper, 'value', `${w} pay_amt upper`);
    if (lower > upper) throw mismatch(w, 'the "pay_amt" lower bound is above the upper bound');
    if (!isObject(iv.value) || iv.value.unit !== 6) throw mismatch(w, 'the "pay_amt" cell carries a point value; the capture held a range only (value in unit 6)');
    return { unit: unitLabel(3), unitCode: 3, lower, upper };
}

/** The category of a row (cate_info: cell_type 57, category { category_id, category_name }). */
function categoryOf(row, w) {
    const c = row.cell_info.cate_info;
    if (!isObject(c) || c.cell_type !== 57 || !isObject(c.category)) throw mismatch(w, 'the "cate_info" cell is not a category cell (cell_type 57 with a category object)');
    return { categoryId: needId(c.category.category_id, w, 'category_id'), name: needString(c.category, 'category_name', w) };
}

/** The top products of a row (top_product_list: cell_type 70, product_list [{ product_id, product_name, sale_price, … }]). */
function productsOf(row, w) {
    const c = row.cell_info.top_product_list;
    if (!isObject(c) || c.cell_type !== 70) throw mismatch(w, 'the "top_product_list" cell is not a product list cell (cell_type 70)');
    const list = rowsField(c, 'product_list', w);
    const seen = new Set();
    return list.map((p, i) => {
        const pw = `${w} product ${i}`;
        if (!isObject(p)) throw mismatch(w, `product ${i} is not an object`);
        const productId = needId(p.product_id, pw, 'product_id');
        if (seen.has(productId)) throw mismatch(w, `the product ${productId} is listed twice in one row`);
        seen.add(productId);
        return { productId, name: needString(p, 'product_name', pw), salePrice: needNumber(p, 'sale_price', pw) };
    });
}

/** The cards of one dig_cate_cards answer, checked against the contract above. Exported for tests. */
export function digCardsOf(json, what = WHAT) {
    const got = tableIn(json, MODULE, what);
    const meta = rowsField(got.table, 'basic_meta', what, { id: 'index_name' });
    if (meta.map((m) => m.index_name).join() !== COLUMNS.join()) throw mismatch(what, `"basic_meta" does not name ${COLUMNS.join(', ')} in that order`);
    rowsField(got.table, 'meta', what);
    const seen = new Set();
    const rows = got.list.map((row, i) => {
        const w = `${what} row ${i}`;
        const rankValue = figure(row, 'rank', 5, w);
        if (rankValue !== i + 1) throw mismatch(what, `row ${i} has rank ${String(rankValue)}; the ranks must run 1, 2, 3 … in the order of the rows`);
        const category = categoryOf(row, w);
        if (seen.has(category.categoryId)) throw mismatch(what, `the category ${category.categoryId} is listed twice`);
        seen.add(category.categoryId);
        return {
            rank: rankValue, category,
            payAmount: payRange(row, w), payAmountTag: tag(row, 'pay_amt_tag', w),
            growth: { ratio: figure(row, 'pay_amt_incr_rate', 4, w), tag: tag(row, 'pay_amt_incr_rate_tag', w) },
            demandSupply: { value: figure(row, 'demand_supply_rate', 5, w), tag: tag(row, 'demand_supply_rate_tag', w) },
            topProducts: productsOf(row, w),
        };
    });
    const text = (v) => (typeof v === 'string' && v !== '' ? v : null);
    return {
        columns: Object.fromEntries(meta.map((m) => [m.index_name, { label: text(m.index_display), definition: text(m.index_tip) }])),
        count: rows.length, rows,
    };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'category-dig-cards', label: WHAT, path: PATH, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        check: (o) => { requiredIds(o); },
        query: (w, o) => {
            const c = requiredIds(o);
            return { ...windowQuery(w), activity_id: '', industry_id: c.industryId, first_cate_id: c.firstCateId, content_type: '1' };
        },
        extra: (o) => requiredIds(o),
        read: (json) => digCardsOf(json),
    });
}
