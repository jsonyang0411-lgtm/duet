// `compass rank-shop-benchmark`: where the shop stands on the 罗盘 市场 › 店铺榜 against the board's own reference points — the shop's rank, the 行业标杆 (benchmark) rank and the
// 行业基准 (base) rank the page uses for its 「本店前后10名」 / 「行业标杆前后10名」 / 「行业基准前后10名」 views (CP-15: the board's 基准名次). Read only.
//
// Requests (grade A for the methods, paths, query keys, headers and the answer's shape — the 店铺榜 page capture of 2026-09-28 has both; B for the values, from the page code,
// shop_market/static/js/shop_rank_shop.17d5d2f6.js @192405, which builds this request from the same form state as the board request rank-shop.mjs copies), each with the headers
// x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured requests):
//   1. the category, unless --industry-id / --category-id are given: GET /compass_api/config_center/category/cate_list?level=4&scene=6&default_cate_to_level=2 — the board's own
//      default, read as rank-shop reads it (market-common.mjs; this page's category is one second-level id: the page sends the deepest id of its picker, @192405);
//   2. GET /compass_api/shop/mall/market/shop_benchmark_list with, in the captured order, begin_date, end_date, date_type (近7天: 21, the 7 days ending yesterday), activity_id "",
//      rank_type 0 (总榜), brand_type 0, content_type 0, industry_id, category_id — `(0,_.DVS)({ begin_date, end_date, date_type, activity_id, rank_type, brand_type, content_type,
//      industry_id, category_id })` (DVS is shop_benchmark_list in the page's API module), the values the board request sends on load.
//
// Answer contract (one capture): { st: 0, msg, rank_map: { self_rank, good_rank, medium_rank } } — no data object — each { cell_type, value: { unit, value } }. The page reads each
// rank_map.<x>.value.value as the rank its view centres on: self_rank → 「本店前后10名」 (ROUND10_SELF), good_rank → 「行业标杆前后10名」 (ROUND10_GOOD), medium_rank →
// 「行业基准前后10名」 (ROUND10_BASE); its tooltip says the 飙升榜 cannot show them. A rank with unit 6 or no value is null (the shop is not on the board, say), never a number.
//
// Not seen: the 飙升榜 / 搜索榜 tabs, other brand or content types, a category other than the default, a shop that is not on the board. HTTP form: not yet checked (rank-shop
// answered over HTTP on 2026-09-29).

import { beijingDate, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { APP_HEADERS, UNITS } from './common.mjs';
import { READ_HELP, READ_OPTIONS, mismatch, needObject } from './analysis-common.mjs';
import { CATEGORY_OPTIONS, RANK_DATE_TYPE_NAME, categoryHelp, givenCategory, last7Days, nameOf, nowOf, readDefaultCategory, windowQuery } from './market-common.mjs';

export const PATH = '/compass_api/shop/mall/market/shop_benchmark_list';
export const SCENE = '6';
const WHAT = '罗盘店铺榜基准名次';
/** The three ranks with the page's names for the views they centre. */
export const RANKS = Object.freeze([['self_rank', 'self', '本店前后10名'], ['good_rank', 'good', '行业标杆前后10名'], ['medium_rank', 'medium', '行业基准前后10名']].map(Object.freeze));

export const options = { ...CATEGORY_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass rank-shop-benchmark — 罗盘 市场 店铺榜: the shop's rank and the board's 行业标杆 / 行业基准 ranks (read only)

${categoryHelp(1, 6)}${READ_HELP}
Requests: the board's default category (GET /compass_api/config_center/category/cate_list, scene 6; skipped when you give one) and GET ${PATH} with the board's
近7天 (date_type 21, the 7 days ending yesterday, Beijing time), 总榜 (rank_type 0), brand_type 0 and content_type 0 — the values the 店铺榜 page sends on load. No other
tab, window or filter has been seen sent, so none is offered.
Result: category, window and ranks { self, good, medium }: each { rank, unit, unitCode, view (the page's name for the view centred on it: 本店前后10名 / 行业标杆前后10名 /
行业基准前后10名) }. self is the shop's own rank on the board; good and medium are the board's reference ranks the page calls 行业标杆 and 行业基准. A rank the platform
sends without a value (unit 6) is null, never a number. A missing rank or rank_map is SCHEMA_MISMATCH (exit 1).
Not verified: the page's display, other tabs and filters, other categories, a shop that is not on the board, the HTTP form.
`;

/** The three ranks of one shop_benchmark_list answer, checked against the contract above. Exported for tests. */
export function benchmarkOf(json, what = WHAT) {
    const map = needObject(json, 'rank_map', what);
    const ranks = {};
    for (const [key, name, view] of RANKS) {
        const w = `${what} ${key}`;
        const cell = needObject(needObject(map, key, what), 'value', w);
        if (typeof cell.unit !== 'number' || !Number.isInteger(cell.unit)) throw mismatch(w, 'the rank cell has no numeric unit');
        // unit 6 is the platform's "no value": whatever number sits beside it (0, say) is not a rank and is not checked as one
        if (cell.unit !== 6 && cell.value !== undefined && cell.value !== null && (!Number.isSafeInteger(cell.value) || cell.value < 1)) throw mismatch(w, 'the rank is not a position');
        ranks[name] = { rank: cell.unit === 6 || typeof cell.value !== 'number' ? null : cell.value, unit: nameOf(UNITS, cell.unit), unitCode: cell.unit, view };
    }
    return ranks;
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const given = givenCategory(opts, 1);
    const w = last7Days(beijingDate(0, nowOf(ctx)));
    const t = await makeTransport(site, opts, ctx);
    try {
        const category = given ?? await readDefaultCategory(t, site, { scene: SCENE, parts: 1, label: WHAT, headers: APP_HEADERS });
        const q = windowQuery(w);
        const json = await readJson(t, site, buildRequest({
            site, path: PATH, headers: APP_HEADERS,
            query: {
                begin_date: q.begin_date, end_date: q.end_date, date_type: q.date_type, activity_id: '', rank_type: '0', brand_type: '0', content_type: '0',
                industry_id: category.industryId, category_id: category.categoryId,
            },
        }), { what: WHAT });
        const ranks = benchmarkOf(json);
        return {
            result: {
                site: site.id, command: 'rank-shop-benchmark', dateType: w.dateType, dateTypeName: RANK_DATE_TYPE_NAME, window: { begin: w.begin, end: w.end }, category,
                ...(opts.raw ? { response: json } : { ranks }),
            },
        };
    } finally {
        t.close();
    }
}

