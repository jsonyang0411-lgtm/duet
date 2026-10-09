// `compass refund-rank`: the 罗盘 退款分析 page's 低退款商品 ranking — the top 200 same-category products by low refund rate.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/rank_list with date_type 21 (近7天), begin_date = 6 days before yesterday,
// end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0 (Pay), rank_type 2,
// sort_field "", is_asc false, page_no from 1, page_size 5 and price_bin "不限" (no price limit; the page's price-range picker
// takes its choices from rank_price_range_list, which this command does not read). The front-end enum for rank_type is
// 1 LowRefundShop, 2 LowRefundProduct, 3 BuyAfterRefund; the page describes type 2 as "与本店退款商品同一叶子类目、同一经营层级的top200
// 商品，按照退款率由低到高排" — other shops' products of the same leaf category and business tier, the 200 with the lowest refund
// rate, in that order (the page's own words say top 200, and the answer's total matched). Only type 2 with "不限" has been seen, so nothing else is offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.GetRefundRankList.compass_general_table_value with basic_meta (refund_amt_rate is
// the column sorted), data (rows), meta and page_result { page_no, page_size, total }. A row's cell_info holds rank (a plain
// cell, unit 5), product_info.product { product_id (string), product_name, sku_min_price, sku_max_price (numbers), sku_price_range
// (the display string), is_low_price_product, product_status, product_audit_status, shop { shop_id, shop_name, shop_logo }, image
// and link fields } and the columns refund_amt_rate, refund_amt, pay_amt and loss_ucnt. The competitors' figures are NOT exact:
// each column's value cell had only a unit (6, no value) and the number came as a range in extra_value.lower / extra_value.upper
// (lower ≤ upper; units 3 for the amounts, 4 for the rate); loss_ucnt had neither. sku prices are in fen: the display string
// equalled min / 100 and max / 100 for every row. rank ran 1..5 consecutively on the first page.
//
// Not seen: a second page, other rank types, other price bins, exact values in a row.

import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    IDENTITY_NOTE, PROJECTION_NOTE, at, metricColumn, moduleOf, optNumber, optObject, optString, pageWindow, plainColumn, rangeColumn, tableListHelp, tablePaging, tableOf,
    todayOf, windowQuery, windowResult,
} from './common.mjs';

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-rank — 罗盘 退款分析: the 低退款商品 ranking, the 200 same-category products with the lowest refund rate (read only)

${tableListHelp(5)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), rank_type 2 (LowRefundProduct),
price_bin 不限. No other window, rank type or price bin has been seen for this endpoint, so none is offered; --page-size is at
most 5 (the page's own). A bare run is ONE request, the page's first view: the ranking holds 200 products, so reading all of it at
the page's own size takes 40 requests (--max-pages 40); complete false says the run stopped before the end. These are OTHER
shops' products: the platform gives their figures as ranges, so a metric has lower and upper with rangeUnit / rangeUnitCode (the unit
of the bounds: fen = 分, the page shows 元 = value / 100; ratio = a fraction), while value is null and unit none (the platform sent no
exact value; the row's unit is not the bounds' unit). Each row: rank, productId, name, shop { id, name }, priceRange (the page's
text), minPrice and maxPrice (fen) and metrics{} (refund_amt_rate, refund_amt, pay_amt, loss_ucnt as the platform names them). A
field the platform did not send (absent or null) is null; one of another type than the capture showed is [SCHEMA_MISMATCH]. Product
images, links and the shop logo are in --raw only. An empty rows list with complete true is the platform's own empty table; a
missing or malformed list, row id or total is an error ([SCHEMA_MISMATCH], exit 1), never an empty result.
${IDENTITY_NOTE}
${PROJECTION_NOTE}
Not verified: other windows, rank types and price bins, exact values, HTTP.
`;

const rankId = (r) => at(r, 'cell_info.product_info.product.product_id');

/** One page of the ranking: rows and the table's total. Exported for tests. */
export function rankPage(json, what) {
    const { list, total } = tableOf(moduleOf(json, 'GetRefundRankList', what), what, { id: rankId });
    return { list, total };
}

export function rankRow(r, what = '罗盘低退款商品') {
    const info = r.cell_info;
    const p = at(r, 'cell_info.product_info.product');
    const shop = optObject(p, 'shop', what);
    return {
        rank: plainColumn(info, 'rank', what)?.value ?? null,
        productId: p.product_id,
        name: optString(p, 'product_name', what),
        shop: shop === null ? null : { id: optString(shop, 'shop_id', `${what} shop`), name: optString(shop, 'shop_name', `${what} shop`) },
        priceRange: optString(p, 'sku_price_range', what),
        minPrice: optNumber(p, 'sku_min_price', what),
        maxPrice: optNumber(p, 'sku_max_price', what),
        metrics: {
            refund_amt_rate: rangeColumn(info, 'refund_amt_rate', what), refund_amt: rangeColumn(info, 'refund_amt', what),
            pay_amt: rangeColumn(info, 'pay_amt', what), loss_ucnt: metricColumn(info, 'loss_ucnt', what),
        },
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = tablePaging(opts, { pageSize: 5 });
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '罗盘低退款商品', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `罗盘低退款商品 page ${page}`;
                const request = buildRequest({
                    site, path: '/compass_api/shop/trade/refund_analyse_v2/rank_list',
                    query: {
                        refund_time_type: '0', ...windowQuery(w), activity_id: '', is_activity: 'false', rank_type: '2', sort_field: '', is_asc: 'false',
                        page_no: String(page), page_size: String(pageSize), price_bin: '不限',
                    },
                });
                return rankPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: rankId,
            project: opts.raw ? null : rankRow,
        });
        return {
            result: {
                site: site.id, command: 'refund-rank', window: windowResult(w),
                filters: { refundTimeType: 0, refundTimeTypeName: 'Pay', rankType: 2, rankTypeName: 'LowRefundProduct', priceBin: '不限' },
                ...list,
            },
        };
    } finally {
        t.close();
    }
}
