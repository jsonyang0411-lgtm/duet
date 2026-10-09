// `compass rank-talent`: the 罗盘 市场 › 达人榜 — the authors (达人) that sell in one category, ranked (page /shop/chance/rank-talent).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/market/author_rank
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "",
//   trade_grow_shop_rank_type 0, keyword "", operate_type 0, page_no, page_size 20, industry_id,
//   category_id = "<first-level id>,<second-level id>".
// trade_grow_shop_rank_type 0, operate_type 0 and the empty keyword are the only values seen; no option changes them. The
// page's own code names the first one's values (front-end enum in the captured rank-talent chunk): "0" ALL, "1" LIVE, "2" VIDEO,
// "3" HOT_HORSE — so 0 is the all-authors board; the other three exist but were never requested. The window and the
// category are described in market-common.mjs: 近7天 only; the category is the page's default (cate_list scene 4, the one this
// page uses) unless --industry-id / --category-id give another.
//
// Answer contract (seen 2026-09-28, page 1 only): { st: 0, msg: "", data: { module_data: { market_author_rank: {
//   compass_general_table_value: { basic_meta: [{ index_name }…], data: [{ cell_info }…], data_key_list, meta: [],
//   page_result: { page_no: 1, page_size: 20, total } }, data_type } } } }. 20 rows, ranks 1…20 consecutive. Cells:
//   rank (cell_type 2: index_values value, last_value, last_period_change), author (55: author { author_id (string),
//   nick_name, short_id, fans_cnt (a number; the page shows it as 「粉丝指数」, a fans INDEX, so it is passed on as fansCnt), cover_url,
//   qr_code }), brand_name and inst_name (1: text in value.value_str, or unit 6 with none), pay_amt, pay_combo_cnt,
//   product_click_cnt (2: index_values.extra_value { lower, upper } …) and pay_amt_incr (2: index_values.value, an exact figure).
// The money and count columns come as RANGES (extra_value lower / upper), except that for some authors the platform hides
// them: some of the 20 rows carried, for pay_amt and pay_combo_cnt, index_values { value: { unit 6 }, extra_value:
// { unauthorized: { unit 5, value 1 } } } — no value and no range — and every other row carried lower / upper and an
// unauthorized { unit 6 } with no number (the two forms went together on both columns of a row). metric() keeps that: value /
// lower / upper null and unauthorized 1 on a hidden cell, unauthorized null on a shown one. The page's shared value component
// reads the flag as true for a boolean true, the number 1 or { value: 1 }, and then shows the text 「达人未授权」 (the author has
// not authorized it) instead of the figure — so 1 means the author did not authorize showing that figure (the same component
// shows a range as lower~upper, and a range whose two bounds are equal as one value).
// product_click_cnt was a range on all 20 rows. pay_amt_incr was an exact figure of unit 4 on all 20 rows.
// Units: the front end's own enumeration (market-common.mjs): pay_amt 3 (PRICE: fen, shown as ¥ = value / 100), pay_combo_cnt and
// product_click_cnt 5 (NUMBER), pay_amt_incr 4 (RATIO: a fraction, shown × 100 %), rank cells 5. The column labels were not
// captured for this board (basic_meta carried names only): the meaning of pay_combo_cnt ("combo count"), pay_amt_incr (growth of
// pay_amt) and of the sort marks on pay_amt is from the names alone. The page's display was not compared.
// rankChange = last_period_change = lastRank − rank on all 20 rows (positive = moved up).
//
// brand_name carried text (value.value_str) on 3 of the 20 rows and the unit-6 form on the rest; inst_name carried the unit-6 form on
// all 20 (textOf reads either). Every row must carry its four metric cells (a hidden figure is a cell, see above; an absent cell is not).
//
// Not seen: any page after the first, another category, a keyword, another trade_grow_shop_rank_type or operate_type, an empty
// board, an author with institution text (brand text was seen, on 3 rows). HTTP form: not yet checked.

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    CATEGORY_OPTIONS, RANK_DATE_TYPE_NAME, categoryHelp, cellOf, idOf, metric, rankListHelp, rankOf, runRankBoard,
    tablePage, textOf, windowQuery,
} from './market-common.mjs';

export const METRICS = ['pay_amt', 'pay_combo_cnt', 'product_click_cnt', 'pay_amt_incr'];
const PAGE_SIZE = 20;
const SCENE = 4;

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass rank-talent — 罗盘 达人榜: the authors that sell in one category, ranked (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered (nor a keyword or the board's other variants: only the page's default was captured).
Each row: rank, lastRank (null when the author had none), rankChange (= lastRank − rank, positive = moved up), firstOnRank,
newInRank, authorId, name, shortId, fansCnt (the page shows it as 粉丝指数, a fans index), brandName and institutionName (text,
or null), metrics: pay_amt, pay_combo_cnt, product_click_cnt, pay_amt_incr — the platform's own names (the page's labels
were not captured). Each metric is { unit, unitCode, value, lower, upper, unauthorized? }: pay_amt, pay_combo_cnt and
product_click_cnt are RANGES (lower / upper, value null); for some authors the platform hides pay_amt and pay_combo_cnt: all
three null and unauthorized 1 — the flag the page shows as 「达人未授权」 (the author did not authorize showing it);
pay_amt_incr is an exact ratio (a fraction). unit fen = 分 (the page shows
元 = / 100), count, ratio. total is the platform's own count of the board. Not verified: the page's display, pages after the
first, other categories, the meaning of pay_combo_cnt / pay_amt_incr beyond their names.
`;

/** One page of the author board, checked against the contract above. Exported for tests. */
export function talentPage(json, what = 'rank-talent') {
    return tablePage(json, 'market_author_rank', what, (row) => idOf(cellOf(row, 'author')?.author?.author_id), 'author id', METRICS);
}

export function talentRow(row) {
    const author = cellOf(row, 'author')?.author ?? {};
    const text = (v) => (typeof v === 'string' && v ? v : null);
    return {
        ...rankOf(cellOf(row, 'rank')),
        authorId: idOf(author.author_id),
        name: text(author.nick_name),
        shortId: text(author.short_id),
        fansCnt: typeof author.fans_cnt === 'number' ? author.fans_cnt : null,
        brandName: textOf(cellOf(row, 'brand_name')),
        institutionName: textOf(cellOf(row, 'inst_name')),
        metrics: Object.fromEntries(METRICS.map((m) => [m, metric(cellOf(row, m))])),
    };
}

export function run(opts, ctx) {
    return runRankBoard(opts, ctx, {
        command: 'rank-talent', label: '达人榜', path: '/compass_api/shop/mall/market/author_rank',
        pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE,
        query: ({ page, pageSize, window, category }) => ({
            ...windowQuery(window), activity_id: '', trade_grow_shop_rank_type: '0', industry_id: category.industryId,
            category_id: category.categoryId, keyword: '', operate_type: '0', page_size: String(pageSize), page_no: String(page),
        }),
        readPage: (json, what) => talentPage(json, what),
        rowKey: (row) => idOf(cellOf(row, 'author')?.author?.author_id),
        project: talentRow,
    });
}
