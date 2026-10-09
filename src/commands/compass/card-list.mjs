// `compass card-list`: the shop's OWN product cards (商品卡) with their trade and traffic figures — 罗盘 商品卡 › 商品卡列表
// (page /shop/merchandise-traffic; CP-06).
//
// Same request the page sends (captured 2026-09-28; sent three times, identical): GET
// /compass_api/shop/product_card/channel_product/channel_product_card_list
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "",
//   is_activity false, category_code "", product_status 0, is_asc false, channel all, product_tab 0, only_abnormal false,
//   page_no, page_size 10.
// Every filter above is the page's default (all channels, all categories, all product statuses, no abnormal filter): no
// option changes any of them, and what other channel / product_status / product_tab values select was never captured. The
// only window offered is 近7天 (date_type 21, the 7 days ending yesterday, Beijing time): no other date_type was ever sent to
// this endpoint. No sort field is sent: the answer came ordered by pay_amt, descending (the page marks that column as the
// active sort); the order is the platform's default.
//
// Answer contract (seen 2026-09-28, page 1 only): { st: 0, msg: "", data: [row…], meta: [column heads…], page_result:
//   { page_no: 1, page_size: 10, total } } — the rows are at the top level of the answer.
// Each row { cell_info } with nested metric cells cell_info.<name>.<name>_index_values = { cell_type, index_values: { value
// { unit, value }, out_period_ratio } } for pay_amt, pay_cnt, pay_ucnt, product_show_ucnt, product_click_ucnt,
// product_click_ucnt_rate, pay_converse_rate_ucnt; first_onshelf_date (the same nesting, value { unit 1, value_str
// "YYYY/MM/DD" }); the group product { product_id_value (19-digit string), product_name_value, product_img_value,
// product_detail_h5_url_value, product_price_value ({ unit 3, value }), product_tags_value (text, not on every row),
// product_abnormal_status_value (a number, not on every row) }; and two JSON-string cells, boost_info (json_str null) and
// diagnose_result (json_str '{"content":""}'), which are not projected. The shop's own figures are EXACT (no range).
// The column labels come from the answer's own meta (page UI text): product 商品信息, pay_amt 商品卡用户支付金额, pay_cnt 商品卡成交订单数,
// pay_ucnt 商品卡成交人数, product_show_ucnt 商品卡曝光人数, product_click_ucnt 商品卡点击人数, product_click_ucnt_rate
// 商品卡点击率(人数), pay_converse_rate_ucnt 商品卡点击-成交转化率(人数), first_onshelf_date 上架时间.
// Units (common.mjs codes): pay_amt and the price 3 (fen), pay_cnt / pay_ucnt / product_show_ucnt / product_click_ucnt 5 (count),
// product_click_ucnt_rate and pay_converse_rate_ucnt 4 (a fraction), out_period_ratio 4 (unit 6 = none on many rows).
// Corroboration: the implied unit price pay_amt / pay_cnt was close to product_price_value and never above it on all ten
// rows (both unit 3; a discount explains the shortfall), and for the products that also appear in the product list
// (product-list), pay_amt and pay_cnt were exactly equal on half of the shared products and never larger on the card side.
// The page display was not compared. product_price_value is the price as a number of unit 3, i.e. fen.
//
// Every row must carry all seven metric cells (each with its index_values; all 30 captured rows did), or it is SCHEMA_MISMATCH.
// out_period_ratio came as { unit: 6, value: 0 } on 52 of the page's 70 metric cells (62 counting the shelf-date cells): that is
// "no comparison", changeRatio null (market-common.mjs cellValue), never a 0 % change.
//
// Not seen: any page after the first, other channels / statuses / tabs, an empty list, a row without a product id,
// non-empty boost_info / diagnose_result, a row without first_onshelf_date. HTTP form: not yet checked.

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    RANK_DATE_TYPE_NAME, flatListPage, groupNumber, groupText, nestedIndexText, nestedMetric, rankListHelp, runWindowList, windowQuery,
} from './market-common.mjs';

export const INDEXES = [
    'pay_amt', 'pay_cnt', 'pay_ucnt', 'product_show_ucnt', 'product_click_ucnt', 'product_click_ucnt_rate', 'pay_converse_rate_ucnt',
];
const PAGE_SIZE = 10;

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass card-list — 罗盘 商品卡列表: the shop's own product cards with their trade and traffic figures (read only)

${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered. All channels, all categories and statuses, no abnormal filter — the page's
defaults; no option changes them. Ordered as the platform answers: by pay_amt, largest first.
Each row: productId, name, tags (the platform's text, null when the row has none), priceFen (the product's price, unit
fen = 分, the page shows 元 = / 100), abnormalStatus (the platform's number when the row has one), firstOnShelfDate (the
platform's text, YYYY/MM/DD) and metrics — the shop's OWN figures, exact: { unit, unitCode, value, lastValue, changeRatio }
with changeRatio = 较上周期 (a fraction; null when the cell has none). unit fen, count, ratio = a fraction. Metrics (labels
from the page's own column heads): pay_amt 商品卡用户支付金额, pay_cnt 商品卡成交订单数, pay_ucnt 商品卡成交人数,
product_show_ucnt 商品卡曝光人数, product_click_ucnt 商品卡点击人数, product_click_ucnt_rate 商品卡点击率(人数),
pay_converse_rate_ucnt 商品卡点击-成交转化率(人数). The platform's diagnosis and boost cells are not projected (--raw keeps
them). total is the platform's own count of the list. Not verified: the page's display, pages after the first, the page's
filters.
`;

/** One page of the card list, checked against the contract above. Exported for tests. */
export function cardListPage(json, what = 'card-list') {
    return flatListPage(json, what, (row) => groupText(row, 'product', 'product_id_value'), 'product id', INDEXES);
}

export function cardRow(row) {
    return {
        productId: groupText(row, 'product', 'product_id_value'),
        name: groupText(row, 'product', 'product_name_value'),
        tags: groupText(row, 'product', 'product_tags_value'),
        priceFen: groupNumber(row, 'product', 'product_price_value'),
        abnormalStatus: groupNumber(row, 'product', 'product_abnormal_status_value'),
        firstOnShelfDate: nestedIndexText(row, 'first_onshelf_date'),
        metrics: Object.fromEntries(INDEXES.map((m) => [m, nestedMetric(row, m)])),
    };
}

export function run(opts, ctx) {
    return runWindowList(opts, ctx, {
        command: 'card-list', label: '商品卡列表', path: '/compass_api/shop/product_card/channel_product/channel_product_card_list',
        pageSize: PAGE_SIZE,
        query: ({ page, pageSize, window }) => ({
            ...windowQuery(window), activity_id: '', is_activity: 'false', category_code: '', product_status: '0', is_asc: 'false',
            channel: 'all', product_tab: '0', only_abnormal: 'false', page_no: String(page), page_size: String(pageSize),
        }),
        readPage: (json, what) => cardListPage(json, what),
        rowKey: (row) => groupText(row, 'product', 'product_id_value'),
        project: cardRow,
    });
}
