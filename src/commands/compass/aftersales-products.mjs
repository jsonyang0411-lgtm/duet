// `compass aftersales-products`: the products with the most after-sales cases over the last 30 days, with each product's share — 罗盘 体验 › 售后分析 › 商品维度 (page
// /shop/service/aftersales-analysis; CP-12). Read only. With --product-id it reads the reasons behind one product instead (`comment_scale_refund_right`).
//
// The requests, as the page sends them (captured 2026-09-28): GET /compass_api/shop/promise/after_sale_analysis/
//   comment_scale_refund_left   the product list:   date_type 23 (近30天), end_date / begin_date (the 30 days ending the last day the platform has data for), activity_id "", after_sale_cnt_type 3,
//                               detail_type 2, refund_type 2, refund_only_type 1, page_no, page_size 10
//   comment_scale_refund_right  the reasons of ONE product (--product-id): the same fields plus product_id, page_no, page_size 10
// The four selector fields (after_sale_cnt_type 3, detail_type 2, refund_type 2, refund_only_type 1) are the page's tab selection in the capture; what each value means is NOT
// established (the page's own enums for them were not read: they sit in a drill-down that also offers a case-by-case detail list) and no other value has been seen, so none
// is offered — the numbers are the ones of THAT tab, whichever it is.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 售后分析 page asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_promise_after_sale_analysis and path /shop/service/aftersales-analysis before it asks these two tables (capture aftersales.json, 2026-09-28: the configuration at record 70, the
// product list at 91 (comment_scale_refund_right, the reasons of one product, at 100); the page code feeds both tables - async/1283.23005a51.js, GET comment_scale_refund_left / _right
// with apiParams = the page context's commonParams plus the tab's selectors - from the page's one picker - promise-common.mjs has the evidence for both pages, the sections that read the
// picker's window and the picker's rule), and the picker ends its 近30天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This
// command used to send the 30 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass aftersales-products` with no arguments answered [PLATFORM_ERROR] st
// 100008 :: 罗盘售后商品维度 page 1: st <digits> — 日期校验失败 (the product list; found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said
// the last day with data was 2026-10-08, two days before the day). It now reads the configuration first and alone (picker-window.mjs, through runList's spec.picker: one GET, the picker's
// own request) and takes the window from it: the configuration's range for 近30天 (data_range_map 23) when it sets both dates, else the 30 days ending its max_date. When the window does not
// end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read
// (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing
// is retried.
// SEEN LIVE: this command (its product list, the default run) with the configuration read first, at 03:48 on 2026-10-10 (page transport, read only; the main window's live findings of that
// night, cpw-live-findings.md, kept outside the repository, the service section): exit 0, two requests (the configuration, page 1 - the default run reads page 1 only), 近30天 2026-09-09 …
// 2026-10-08 - the platform's last day with data was then 2026-10-08 - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the
// clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); a page after the first; the HTTP form of
// the configuration read. The --product-id form (the reasons behind one product) takes the same window the same way and needs an id: it was not run - neither in the sweep of 02:38 nor in
// the run of 03:48.
//
// Answers seen (2026-09-28): { st: 0, msg: "", data: [ { cell_info } … ], meta: [ { index_name, … } … ], page_result: { page_no, page_size, total } } — flat value cells,
//   cell_info.<name>.<name>_value = { cell_type, value: { unit, value | value_str } }. Product list rows: product_info (a group of three text cells: product_id_value,
//   product_name_value, product_image_value), after_sale_cnt (unit 5, count), ratio (unit 4, the share), out_period_ratio (unit 6, no value in the capture) and operation (unit 6:
//   a button column, no data). Reason rows: after_sale_reason (text), after_sale_cnt (unit 5), ratio (unit 4), out_period_ratio (unit 6). meta lists the columns in the page's order.
//
// Not seen: a page after the first, an empty list, another tab (selector values), a reason list with several rows. HTTP form: not yet checked (the configuration read first included).

import { usageError } from '../../errors.mjs';
import { parseIdList } from '../../write-command.mjs';
import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, flatIn, flatNumber, flatText, listHelp, mismatch, needId, runList } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { AFTERSALES_PICKER } from './promise-common.mjs';

export const PATHS = Object.freeze({
    products: '/compass_api/shop/promise/after_sale_analysis/comment_scale_refund_left',
    reasons: '/compass_api/shop/promise/after_sale_analysis/comment_scale_refund_right',
});
export const PAGE_SIZE = 10;
export const SELECTORS = Object.freeze({ after_sale_cnt_type: '3', detail_type: '2', refund_type: '2', refund_only_type: '1' });
const WHAT = '罗盘售后商品维度';
const WHAT_REASONS = '罗盘售后商品原因';
/** The date picker of the page this command reads (售后分析, /shop/service/aftersales-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = AFTERSALES_PICKER;

export const options = { 'product-id': { type: 'string' }, ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass aftersales-products — 罗盘 售后分析: products by after-sales cases (or, with --product-id, the reasons behind one product), last 30 days (read only)

  --product-id <id>    read the reasons behind ONE product of the list (digits) instead of the product list
${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone, once for the whole listing) and takes
the configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command's product list (the --product-id form needs an id and was not part of the sweep), which sent the 30 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before page 1 is asked — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last
day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before
page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
On the page's default tab: after_sale_cnt_type 3, detail_type 2, refund_type 2, refund_only_type 1 — what these four values select is not established (no name for them was read), and no
other value has been seen sent, so the numbers are the ones of that tab and none is offered as an option. One request per page, the configuration before the first.
Product rows: productId, name, afterSaleCnt (count), ratio (the product's share, a fraction), changeRatio (较上周期; null when the platform sent none — it was unit none in
the capture). Reason rows (--product-id): reason (the platform's text), afterSaleCnt, ratio, changeRatio. A cell of unit none has value null, never 0. total is the platform's
own count.
Seen live (03:48 on 2026-10-10, page transport, read only): the product list - exit 0 with the window the configuration gave, 2026-09-09 … 2026-10-08 (ending the platform's last day with data), two requests (the
configuration, page 1 - page 1 only, as the default run reads) and the one note; the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008). The --product-id form
(the reasons behind one product) takes the same window the same way and needs an id: it was not run.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, an empty list, what the four selectors select, the --product-id form, other days than that run, the HTTP form (the configuration read included).
`;

const productIdOf = (row) => row?.cell_info?.product_info?.product_id_value?.value?.value_str;
const reasonOf = (row) => row?.cell_info?.after_sale_reason?.after_sale_reason_value?.value?.value_str;

function groupText(row, group, field, what) {
    const node = row?.cell_info?.[group]?.[field];
    const v = node?.value;
    if (v === undefined || v === null || typeof v !== 'object' || v.unit !== 1 || typeof v.value_str !== 'string') throw mismatch(what, `the row's ${group}.${field} is not a text cell`);
    return v.value_str === '' ? null : v.value_str;
}

/** One page of the product list, checked against the contract above. Exported for tests. */
export function productPage(json, what = WHAT) {
    return flatIn(json, what, { id: productIdOf, idName: 'product id', paged: true, meta: true });
}

/** One product row as documented in the help. Exported for tests. */
export function productRow(row) {
    return {
        productId: needId(groupText(row, 'product_info', 'product_id_value', WHAT), WHAT, 'product_id'),
        name: groupText(row, 'product_info', 'product_name_value', WHAT),
        afterSaleCnt: flatNumber(row, 'after_sale_cnt', WHAT), ratio: flatNumber(row, 'ratio', WHAT), changeRatio: flatNumber(row, 'out_period_ratio', WHAT),
    };
}

/** One page of the reason list. Exported for tests. */
export function reasonPage(json, what = WHAT_REASONS) {
    return flatIn(json, what, { id: reasonOf, idName: 'reason', paged: true, meta: true });
}

/** One reason row. Exported for tests. */
export function reasonRow(row) {
    return { reason: flatText(row, 'after_sale_reason', WHAT_REASONS), afterSaleCnt: flatNumber(row, 'after_sale_cnt', WHAT_REASONS), ratio: flatNumber(row, 'ratio', WHAT_REASONS), changeRatio: flatNumber(row, 'out_period_ratio', WHAT_REASONS) };
}

export function run(opts, ctx) {
    const productId = opts['product-id'] === undefined ? null : parseIdList(opts['product-id'], { name: 'product-id', max: 1 })[0];
    if (opts['product-id'] !== undefined && productId === null) throw usageError('--product-id needs an id');
    const reasons = productId !== null;
    return runList(opts, ctx, {
        command: 'aftersales-products', label: reasons ? WHAT_REASONS : WHAT, path: reasons ? PATHS.reasons : PATHS.products, pageSize: PAGE_SIZE, window: 'last30', picker: PICKER, headers: APP_HEADERS,
        query: (page, pageSize, w) => ({ ...windowQuery(w), activity_id: '', ...SELECTORS, ...(reasons ? { product_id: productId } : {}), page_no: String(page), page_size: String(pageSize) }),
        readPage: reasons ? reasonPage : productPage,
        rowKey: reasons ? reasonOf : productIdOf,
        project: reasons ? reasonRow : productRow,
        extra: () => (reasons ? { productId } : {}),
    });
}
