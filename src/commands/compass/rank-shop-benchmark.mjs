// `compass rank-shop-benchmark`: where the shop stands on the 罗盘 市场 › 店铺榜 against the board's own reference points — the shop's rank, the 行业标杆 (benchmark) rank and the
// 行业基准 (base) rank the page uses for its 「本店前后10名」 / 「行业标杆前后10名」 / 「行业基准前后10名」 views (CP-15: the board's 基准名次). Read only.
//
// Requests (grade A for the methods, paths, query keys, headers and the answer's shape — the 店铺榜 page capture of 2026-09-28 has both; B for the values, from the page code,
// shop_market/static/js/shop_rank_shop.17d5d2f6.js @192405, which builds this request from the same form state as the board request rank-shop.mjs copies), each with the headers
// x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured requests):
//   1. the category, unless --industry-id / --category-id are given: GET /compass_api/config_center/category/cate_list?level=4&scene=6&default_cate_to_level=2 — the board's own
//      default, read as rank-shop reads it (market-common.mjs; this page's category is one second-level id: the page sends the deepest id of its picker, @192405);
//   2. GET /compass_api/shop/mall/market/shop_benchmark_list with, in the captured order, begin_date, end_date, date_type (近7天: 21; the window the page's date picker gives - as captured, the 7 days ending the capture day's yesterday), activity_id "",
//      rank_type 0 (总榜), brand_type 0, content_type 0, industry_id, category_id — `(0,_.DVS)({ begin_date, end_date, date_type, activity_id, rank_type, brand_type, content_type,
//      industry_id, category_id })` (DVS is shop_benchmark_list in the page's API module), the values the board request sends on load.
//
// Answer contract (one capture): { st: 0, msg, rank_map: { self_rank, good_rank, medium_rank } } — no data object — each { cell_type, value: { unit, value } }. The page reads each
// rank_map.<x>.value.value as the rank its view centres on: self_rank → 「本店前后10名」 (ROUND10_SELF), good_rank → 「行业标杆前后10名」 (ROUND10_GOOD), medium_rank →
// 「行业基准前后10名」 (ROUND10_BASE); its tooltip says the 飙升榜 cannot show them. A rank with unit 6 or no value is null (the shop is not on the board, say), never a number.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 店铺榜 page asks GET /compass_api/config_center/data_range_v2 with data_type market_shop_rank_abnormal_gmv and path
// /shop/chance/rank-shop once on load, before the category, the benchmark and the board (capture rank-shop.json, 2026-09-28: the configuration at record 79, cate_list at 98, shop_benchmark_list at 99), and the picker
// ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. The page has this one picker only; the page code agrees, and says this request follows it: the
// 总榜 tab's picker is built with bizType "market_shop_rank_abnormal_gmv", its dateValue goes into the page's store, and the benchmark request is built from that dateValue (begin_date, end_date, date_type, activity_id
// first: shop_market/static/js/shop_rank_shop.17d5d2f6.js @155742, @192405). This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass rank-shop-benchmark` with no
// arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘店铺榜基准名次: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 said the
// last day with data was 2026-10-08, two days before the day). It now reads the configuration first and alone - before the category lookup (src/commands/compass/picker-window.mjs: one GET, the picker's own request) -
// and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so
// on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77,
// another shape) ends the run before the category and the benchmark, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE (2026-10-10, the main window, read only, page transport, default arguments): with the configuration read first this command exited 0 at 03:52 - the window 近7天 2026-10-02 … 2026-10-08, which is the
// configuration's range and the platform's last day with data, and one [WINDOW_NOT_YESTERDAY] note - and exited 0 again at 04:08 on this code. At 02:38 the clock's window had been refused (st 100008, above): the
// platform accepts the window the picker gives on THIS endpoint.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the rows against the page's display; the 飙升榜 / 搜索榜 tabs; the HTTP form of the configuration read (over HTTP only the shop_product_list picker's was read, at 02:56).
//
// Not seen: the 飙升榜 / 搜索榜 tabs, other brand or content types, a category other than the default, a shop that is not on the board. HTTP form: not yet checked (rank-shop
// answered over HTTP on 2026-09-29).

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { APP_HEADERS, UNITS, pickerFields } from './common.mjs';
import { READ_HELP, READ_OPTIONS, mismatch, needObject } from './analysis-common.mjs';
import { CATEGORY_OPTIONS, RANK_DATE_TYPE_NAME, categoryHelp, givenCategory, nameOf, readDefaultCategory, windowQuery } from './market-common.mjs';
import { pickerWindow } from './picker-window.mjs';

export const PATH = '/compass_api/shop/mall/market/shop_benchmark_list';
export const SCENE = '6';
const WHAT = '罗盘店铺榜基准名次';
/** The date picker of the page (店铺榜, /shop/chance/rank-shop; the 总榜 tab's - the one compass rank-shop reads): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'market_shop_rank_abnormal_gmv', path: '/shop/chance/rank-shop' });
/** The three ranks with the page's names for the views they centre. */
export const RANKS = Object.freeze([['self_rank', 'self', '本店前后10名'], ['good_rank', 'good', '行业标杆前后10名'], ['medium_rank', 'medium', '行业基准前后10名']].map(Object.freeze));

export const options = { ...CATEGORY_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass rank-shop-benchmark — 罗盘 市场 店铺榜: the shop's rank and the board's 行业标杆 / 行业基准 ranks (read only)

${categoryHelp(1, 6)}${READ_HELP}
Requests: the page's date configuration (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; first and alone, before anything else), the board's default
category (GET /compass_api/config_center/category/cate_list, scene 6; skipped when you give one) and GET ${PATH} with the board's 近7天 (date_type 21), 总榜 (rank_type 0), brand_type 0 and content_type 0 — the
values the 店铺榜 page sends on load. Window: the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day before): the
configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date. The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent
the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. With the picker's window (2026-10-02 … 2026-10-08) the command exited 0 at 03:52 and again at 04:08 (read only, page transport, default arguments): the platform accepts the window the picker gives on this endpoint. When the window does not end yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the category lookup — and the result's window says it too. A configuration that cannot be read (an error, a verification wall, a login that is
gone, another shape) ends the run before the category lookup, with its own error: nothing falls back to "yesterday" and nothing is retried. compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what
the page reads. No other tab, window or filter has been seen sent, so none is offered.
Result: category, window { begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) } and ranks { self, good, medium }: each { rank, unit, unitCode, view (the page's name for the view centred on it: 本店前后10名 / 行业标杆前后10名 /
行业基准前后10名) }. self is the shop's own rank on the board; good and medium are the board's reference ranks the page calls 行业标杆 and 行业基准. A rank the platform
sends without a value (unit 6) is null, never a number. A missing rank or rank_map is SCHEMA_MISMATCH (exit 1).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display (no row was compared with it), other tabs and filters, other categories, a shop that is not on the board, other days than those runs, the HTTP form (the configuration read included: over HTTP only the
shop_product_list picker's was read, at 02:56).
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
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first, before the category and the board: so does this command - one read, alone, before every other request
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', WHAT);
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
                site: site.id, command: 'rank-shop-benchmark', dateType: w.dateType, dateTypeName: RANK_DATE_TYPE_NAME, window: { begin: w.begin, end: w.end, ...pickerFields(w) }, category,
                ...(opts.raw ? { response: json } : { ranks }),
            },
        };
    } finally {
        t.close();
    }
}

