// `compass video-products`: the products the shop's short videos sold, ranked, last 7 days — 罗盘 内容 › 短视频 › 商品榜 (概览 page
// /shop/video/overview) or 账号分析 › 商品 (page /shop/video/self; CP-05). Read only.
//
// Two pages, two endpoints, one row shape (--scope):
//   overview  GET /compass_api/shop/video/overview/product_rank            (captured 2026-09-28 on /shop/video/overview)
//             date_type 21, begin_date / end_date (the 7 days ending yesterday), activity_id "", account_type 0 (全部), index_selected <the 11 columns>,
//             page_no, page_size 5, sort_field pay_amt, is_asc false            answer: data.module_data.video_product_rank
//   account   GET /compass_api/shop/video/account_analysis/product_list    (captured 2026-09-28 on /shop/video/self)
//             the same with account_type 1 (自营账号) and author_id "" (all accounts)         answer: data.module_data.VideoProductListByAuthor
// index_selected = product_show_cnt,product_click_cnt,pay_amt,refund_amt,pay_cnt,pay_ucnt,refund_order_cnt,show_click_cnt_rate,click_pay_cnt_rate,
// show_pay_cnt_rate,gpm — the page's column set, identical in both captures. Only these values have been seen sent, so no filter, sort or window
// option is offered; both answers came ordered by pay_amt, largest first.
//
// Answer contract (seen 2026-09-28, page 1 of 5 rows; overview: 10 rows returned for page_size 5 — see below): { st: 0, msg: "", data: { module_data: {
//   <module>: { compass_general_table_value: { basic_meta, data: [{ cell_info }…], data_key_list, meta: [], page_result: { page_no, page_size, total } },
//   data_type } } } }. A row's cells: product (cell_type 50, product: { product_id, product_name, product_image, and key_words (overview only) }) and eleven
//   metric cells { value, out_period_ratio }: pay_amt, refund_amt, gpm (unit 3, fen), product_show_cnt, product_click_cnt, pay_cnt, pay_ucnt,
//   refund_order_cnt (unit 5, count), show_click_cnt_rate, click_pay_cnt_rate, show_pay_cnt_rate (unit 4, a fraction). The overview capture carried MORE rows
//   than its page_size (10 for 5): the answer's page size is not honoured as a bound here, only the total is checked (rows <= total).
//   What the three rates are the ratio OF is not stated (names only: show → click, click → pay, show → pay).
//
// Not seen: a page after the first, an empty list, a row with a last_value or benchmark. HTTP form: not yet checked.

import {
    LIST_OPTIONS, READ_HELP, READ_OPTIONS, entityCol, listHelp, needId, runList, tableIn,
} from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { metricsOf, productBrief, scopeOption } from './video-common.mjs';

export const PAGE_SIZE = 5;
export const METRICS = Object.freeze([
    'product_show_cnt', 'product_click_cnt', 'pay_amt', 'refund_amt', 'pay_cnt', 'pay_ucnt', 'refund_order_cnt', 'show_click_cnt_rate', 'click_pay_cnt_rate',
    'show_pay_cnt_rate', 'gpm',
]);
/** What differs between the two pages: the endpoint, the module the rows sit in, the account type and whether the page sends author_id. */
export const SCOPES = Object.freeze({
    overview: { path: '/compass_api/shop/video/overview/product_rank', module: 'video_product_rank', accountType: '0', authorId: false },
    account: { path: '/compass_api/shop/video/account_analysis/product_list', module: 'VideoProductListByAuthor', accountType: '1', authorId: true },
});
const WHAT = '罗盘短视频商品榜';

export const options = { scope: { type: 'string' }, ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass video-products — 罗盘 短视频: the products the shop's videos sold, ranked, last 7 days (read only)

  --scope <s>          overview (default: the 概览 page's 商品榜, all accounts) | account (the 账号分析 page's product list, 自营账号)
${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time), ordered by pay_amt, largest first; the account filters are the
ones each page sends (overview: account_type 0; account: account_type 1, all accounts). No other value has been seen sent, so none is offered.
Each row: product { productId, name } and metrics — { value, unit, unitCode, lastValue, changeRatio, share, benchmark } for product_show_cnt,
product_click_cnt, pay_cnt, pay_ucnt, refund_order_cnt (count), pay_amt, refund_amt, gpm (fen = 分, the page shows 元 = / 100) and show_click_cnt_rate,
click_pay_cnt_rate, show_pay_cnt_rate (a fraction). A metric of unit none has no figure (null, never 0). total is the platform's own count; the overview
answer held more rows than its page size (10 for 5), so the rows are returned as sent and only checked against the total.
Not verified: the page's display, pages after the first, an empty list, what the rates are the ratio of beyond their names, the HTTP form.
`;

const idOfRow = (row) => row?.cell_info?.product?.product?.product_id;

/** One page of a scope's answer, checked against the contract above. Exported for tests. */
export function productPage(json, scope, what = WHAT) {
    return tableIn(json, SCOPES[scope].module, what, { id: idOfRow, idName: 'product id', columns: METRICS, paged: true });
}

/** One row as documented in the help. Exported for tests. */
export function productRow(row) {
    return { product: productBrief(entityCol(row, 'product', 'product', WHAT), `${WHAT} product`), metrics: metricsOf(row, METRICS, WHAT) };
}

export function run(opts, ctx) {
    const scope = scopeOption(opts);
    const s = SCOPES[scope];
    return runList(opts, ctx, {
        command: 'video-products', label: WHAT, path: s.path, pageSize: PAGE_SIZE, window: 'last7', headers: APP_HEADERS,
        query: (page, pageSize, w) => ({
            ...windowQuery(w), activity_id: '', account_type: s.accountType, index_selected: METRICS.join(','), ...(s.authorId ? { author_id: '' } : {}),
            page_no: String(page), page_size: String(pageSize), sort_field: 'pay_amt', is_asc: 'false',
        }),
        readPage: (json, what) => productPage(json, scope, what),
        rowKey: (row) => needId(idOfRow(row), WHAT, 'product id'),
        project: productRow,
        extra: () => ({ scope }),
    });
}
