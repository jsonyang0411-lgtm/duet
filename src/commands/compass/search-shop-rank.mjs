// `compass search-shop-rank`: the 搜索分析 overview's shop board — an EXCERPT of the search-sales board of the shop's own category:
// the platform's top entries, the shop just ahead of the caller, and the caller's own row (page /shop/search/traffic-analysis; CP-08).
// It is not the whole board and its ranks are not contiguous (see the answer contract below); `complete` says only that every row the
// platform answered was read.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/search_analysis/overview_data/shop_rank
//   source_biz_type 3, sort_field pay_amt — and NOTHING else: no date, no category. The platform picks the window and the
//   category itself and says which in the answer (extra.start_timestamp / end_timestamp, 10-digit unix seconds as text;
//   default_cate_id, default_cate_name, default_industry_id, main_first_cid, main_industry_id). Those ids are the shop's own
//   category information and are not projected (--raw keeps them); the window is: on the captured answer it was the 7 days
//   2026-09-21 … 2026-09-27 (Beijing time), the same window the page's other search cards used. source_biz_type 3 and sort_field
//   pay_amt are the only values seen; no option changes them (the page's own code sends sort_field pay_amt by default and
//   pay_amt_ratio when its sort switch is on — never requested, so not offered). The board is not paged.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { search_shop_rank: { compass_general_table_value:
//   { basic_meta, data: [{ cell_info }…], data_key_list, meta, extra, page_result: { page_no: 0, page_size: 0, total } },
//   data_type } } } }. Five rows: four other shops with ranges, then the caller's own shop (is_self 1, exact values) as the
//   last row; ranks strictly increasing but not consecutive from 1: the page's own code draws an ellipsis row when the fourth
//   row's rank is above 4 (and the answer says extra.show_ellipses "true"), so the rows are the top of the board, the shop just
//   ahead of the caller, and the caller: on the capture the ranks were 1, 2, 3 and then two consecutive ranks far beyond 3 (the last
//   one the caller's own). page_result.total equalled the number of rows — it counts the excerpt, not the board — so the result's
//   `complete` (total equals the rows read, no duplicates) means "everything the platform answered was read", never "the board".
// Cells: rank (cell_type 2: index_values value, last_value, last_period_change, extra_value.first_on_rank with no number),
//   shop (54: shop { shop_id (string), shop_name, shop_logo, qr_code }), word (1: value_str, the row's search word — read from
//   its name only), pay_amt and search_show_ucnt (2: extra_value { lower, upper } for other shops, value for the own row),
//   search_pay_amt_ratio (2: value, a fraction in [0, 1]), is_self (1: value 0 or 1). The page's own column heads (answer
//   meta): rank 排名, shop 店铺信息, pay_amt 搜索用户支付金额, search_show_ucnt 搜索结果曝光人数.
// Units (common.mjs codes): pay_amt 3 (fen), search_show_ucnt 5 (count), search_pay_amt_ratio 4, rank 5. The own row's pay_amt
// was very close to, and a little below, the pay_amt of the same shop's search-overview card for the window (not equal: the
// board covers the category, the card the shop) — the same unit; the page display was not compared.
//
// Every row must carry its three metric cells (cell_type 2, index_values; all five captured rows did) and an is_self flag; a page
// with no rows while page_result.total counts some is SCHEMA_MISMATCH (the excerpt's total equalled its row count on the capture).
//
// Not seen: another window or category, an empty board, a board without the own row, more than five rows. HTTP form: not yet checked.

import { beijingTime, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { cellOf, firstPageHasRows, idOf, metric, mismatch, numberOf, rankOf, tablePage, textOf } from './market-common.mjs';

export const METRICS = ['pay_amt', 'search_show_ucnt', 'search_pay_amt_ratio'];

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass search-shop-rank — 罗盘 搜索分析: the platform's search-sales shop excerpt for your category (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The page sends no date and no category: the platform chooses both and reports the window in the answer, returned here as
"answerWindow" ({ begin, end }, Beijing dates). Sorted by pay_amt, as the page; not paged. The rows are the platform's EXCERPT of
the board, not the whole board: its top entries, then the shops around your rank (the ranks are not contiguous — on the capture 1,
2, 3 and then two consecutive ranks far beyond them, the last one yours), and your own row is one of them (isSelf, exact values);
other shops' figures are RANGES. total is the platform's own count of these rows, and "complete" only means every row the platform
answered was read (total equals the rows, no duplicate shop) — not that the rows are the board. Each row: rank, lastRank,
rankChange (= lastRank − rank, positive = moved up), firstOnRank, newInRank, isSelf, shopId, shopName, word (the platform's search
word for the row — read from its name only) and metrics: pay_amt 搜索用户支付金额, search_show_ucnt 搜索结果曝光人数,
search_pay_amt_ratio (a fraction) — each { unit, unitCode, value, lower, upper }: other shops' pay_amt and search_show_ucnt are
ranges (value null), your own are exact. unit fen = 分 (the page shows 元 = / 100), count, ratio = a fraction. Not verified: the
page's display, other windows, what the search word means.
`;

/** The board's rows and total from one answer, checked against the contract above. Exported for tests. */
export function searchShopPage(json, what = 'search-shop-rank') {
    const page = tablePage(json, 'search_shop_rank', what, (row) => idOf(cellOf(row, 'shop')?.shop?.shop_id), 'shop id', METRICS);
    page.list.forEach((row, i) => {
        const flag = numberOf(cellOf(row, 'is_self'));
        if (flag !== 0 && flag !== 1) throw mismatch(what, `row ${i} of "data" has no is_self flag of 0 or 1`);
    });
    return page;
}

/** The window the answer says it covers: extra.start_timestamp / end_timestamp as Beijing dates, or null when it does not say. */
export function answerWindow(json) {
    const extra = json?.data?.module_data?.search_shop_rank?.compass_general_table_value?.extra;
    const day = (v) => (typeof v === 'string' && /^\d{9,11}$/.test(v) ? beijingTime(Number(v))?.slice(0, 10) ?? null : null);
    const begin = day(extra?.start_timestamp);
    const end = day(extra?.end_timestamp);
    return begin && end ? { begin, end } : null;
}

export function searchShopRow(row) {
    const shop = cellOf(row, 'shop')?.shop ?? {};
    return {
        ...rankOf(cellOf(row, 'rank')),
        isSelf: numberOf(cellOf(row, 'is_self')) === 1,
        shopId: idOf(shop.shop_id),
        shopName: typeof shop.shop_name === 'string' && shop.shop_name ? shop.shop_name : null,
        word: textOf(cellOf(row, 'word')),
        metrics: Object.fromEntries(METRICS.map((m) => [m, metric(cellOf(row, m))])),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/mall/search_analysis/overview_data/shop_rank', query: { source_biz_type: '3', sort_field: 'pay_amt' },
        });
        const json = await readJson(t, site, request, { what: '搜索店铺榜' });
        // The answer is checked with --raw too: a changed answer is never returned as if it were the page's.
        const page = firstPageHasRows(searchShopPage(json), 1, '搜索店铺榜');
        const ids = page.list.map((row) => idOf(cellOf(row, 'shop').shop.shop_id));
        const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
        return {
            result: {
                site: site.id, command: 'search-shop-rank', answerWindow: answerWindow(json),
                total: page.total, returned: page.list.length, complete: page.total === page.list.length && duplicates.length === 0, pages: 1,
                ...(duplicates.length ? { duplicateIds: duplicates } : {}),
                rows: opts.raw ? page.list : page.list.map(searchShopRow),
            },
        };
    } finally {
        t.close();
    }
}
