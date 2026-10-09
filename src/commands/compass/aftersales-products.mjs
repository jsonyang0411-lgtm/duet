// `compass aftersales-products`: the products with the most after-sales cases over the last 30 days, with each product's share — 罗盘 体验 › 售后分析 › 商品维度 (page
// /shop/service/aftersales-analysis; CP-12). Read only. With --product-id it reads the reasons behind one product instead (`comment_scale_refund_right`).
//
// The requests, as the page sends them (captured 2026-09-28): GET /compass_api/shop/promise/after_sale_analysis/
//   comment_scale_refund_left   the product list:   date_type 23 (近30天), end_date / begin_date (the 30 days ending yesterday), activity_id "", after_sale_cnt_type 3,
//                               detail_type 2, refund_type 2, refund_only_type 1, page_no, page_size 10
//   comment_scale_refund_right  the reasons of ONE product (--product-id): the same fields plus product_id, page_no, page_size 10
// The four selector fields (after_sale_cnt_type 3, detail_type 2, refund_type 2, refund_only_type 1) are the page's tab selection in the capture; what each value means is NOT
// established (the page's own enums for them were not read: they sit in a drill-down that also offers a case-by-case detail list) and no other value has been seen, so none
// is offered — the numbers are the ones of THAT tab, whichever it is.
//
// Answers seen (2026-09-28): { st: 0, msg: "", data: [ { cell_info } … ], meta: [ { index_name, … } … ], page_result: { page_no, page_size, total } } — flat value cells,
//   cell_info.<name>.<name>_value = { cell_type, value: { unit, value | value_str } }. Product list rows: product_info (a group of three text cells: product_id_value,
//   product_name_value, product_image_value), after_sale_cnt (unit 5, count), ratio (unit 4, the share), out_period_ratio (unit 6, no value in the capture) and operation (unit 6:
//   a button column, no data). Reason rows: after_sale_reason (text), after_sale_cnt (unit 5), ratio (unit 4), out_period_ratio (unit 6). meta lists the columns in the page's order.
//
// Not seen: a page after the first, an empty list, another tab (selector values), a reason list with several rows. HTTP form: not yet checked.

import { usageError } from '../../errors.mjs';
import { parseIdList } from '../../write-command.mjs';
import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, flatIn, flatNumber, flatText, listHelp, mismatch, needId, runList } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';

export const PATHS = Object.freeze({
    products: '/compass_api/shop/promise/after_sale_analysis/comment_scale_refund_left',
    reasons: '/compass_api/shop/promise/after_sale_analysis/comment_scale_refund_right',
});
export const PAGE_SIZE = 10;
export const SELECTORS = Object.freeze({ after_sale_cnt_type: '3', detail_type: '2', refund_type: '2', refund_only_type: '1' });
const WHAT = '罗盘售后商品维度';
const WHAT_REASONS = '罗盘售后商品原因';

export const options = { 'product-id': { type: 'string' }, ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass aftersales-products — 罗盘 售后分析: products by after-sales cases (or, with --product-id, the reasons behind one product), last 30 days (read only)

  --product-id <id>    read the reasons behind ONE product of the list (digits) instead of the product list
${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time), on the page's default tab: after_sale_cnt_type 3, detail_type 2, refund_type 2,
refund_only_type 1 — what these four values select is not established (no name for them was read), and no other value has been seen sent, so the numbers are the ones of that
tab and none is offered as an option.
Product rows: productId, name, afterSaleCnt (count), ratio (the product's share, a fraction), changeRatio (较上周期; null when the platform sent none — it was unit none in
the capture). Reason rows (--product-id): reason (the platform's text), afterSaleCnt, ratio, changeRatio. A cell of unit none has value null, never 0. total is the platform's
own count.
Not verified: the page's display, pages after the first, an empty list, what the four selectors select, the HTTP form.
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
        command: 'aftersales-products', label: reasons ? WHAT_REASONS : WHAT, path: reasons ? PATHS.reasons : PATHS.products, pageSize: PAGE_SIZE, window: 'last30', headers: APP_HEADERS,
        query: (page, pageSize, w) => ({ ...windowQuery(w), activity_id: '', ...SELECTORS, ...(reasons ? { product_id: productId } : {}), page_no: String(page), page_size: String(pageSize) }),
        readPage: reasons ? reasonPage : productPage,
        rowKey: reasons ? reasonOf : productIdOf,
        project: reasons ? reasonRow : productRow,
        extra: () => (reasons ? { productId } : {}),
    });
}
