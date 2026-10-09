// `fxg marketing-product-activities`: the 优惠券 page's product-activity view — products with their marketing activities.
//
// Same request the 优惠券管理 page (/ffa/marketing/coupon/home, captured 2026-09-28 as fxg-coupon, sent twice with the same
// body) sends: POST /marketing/pc/v1/common/get_product_activity_list?_bid=ecom_market_shop&from_platform=pc&appid=1 with the JSON
// body { query_scene: "product_activity_view_coupon_manage_page", order_by_code: "sell_num:desc", page: 1, page_size: 10 } (the
// page SDK adds a_bogus / verifyFp / fp and the page code adds `_` and `s`; they are not sent). query_scene and order_by_code are
// the only values seen and are fixed; pages count from 1 and the page size is the page's own (10), also the maximum.
//
// EVIDENCE IS EMPTY-ONLY. The answer seen (both times): { code: 0, msg: "success", st: 0, data: [], total: 0 } — the rows are the
// top-level `data` list and `total` the platform's count. What a row holds has never been seen, so rows are returned exactly as
// the platform sends them, unprojected (there is no --raw distinction: --raw is accepted and changes nothing), and there is no row
// id to check for duplicates beyond the paging guard (the same first row on two pages is refused). The one thing assumed about a
// row is that it is an object. A `data` that is not a list, a row that is not an object, a total that is not a count, or a total of
// 0 with rows beside it (the 满减 and multi-deduction commands refuse the same contradiction) is SCHEMA_MISMATCH on the page it
// arrives on; a positive total with an empty page ends the read and the result is not complete. A total of 0 is "empty for this
// request": the result carries a note that which products the view lists was never established.
//
// Not seen: any row, a positive total, other query scenes or orderings, other pages, other page sizes. Which products appear
// here (all products, or only those with an activity) is not known.

import { readJson, readList, rowsField, totalField, LIST_OPTIONS } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { FROM_PLATFORM, MARKET_APPID, MARKET_BID, marketPaging, marketPagingHelp, mismatch } from './marketing-common.mjs';

const QUERY_SCENE = 'product_activity_view_coupon_manage_page';
const ORDER_BY_CODE = 'sell_num:desc';
const PAGE_SIZE = 10;
const EMPTY_NOTE = `the platform reports 0 rows for this request (query_scene ${QUERY_SCENE}, order_by_code ${ORDER_BY_CODE}); only this empty answer has ever been seen, so which products this view lists (all products, or only those with an activity) is not established — read it as "none for this request", not as "the shop has no products with activities"`;

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg marketing-product-activities — the 优惠券 page's product-activity view: products with their marketing activities (read only)

${marketPagingHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Sends the page's request: query_scene ${QUERY_SCENE}, order_by_code ${ORDER_BY_CODE} (the only values seen, fixed). Rows are
returned exactly as the platform sends them (nothing is projected: no row has ever been seen); total is the platform's own count.
Units: none known (rows are as sent).
Empty: rows [] with total 0 is a complete, empty listing for this request, with a note (which products the view lists is not established);
a data that is not a list, a row that is not an object, a total that is not a count, or rows beside total 0 is SCHEMA_MISMATCH;
a positive total with an empty page ends the read and the result is not complete.
Not verified: the row shape of a non-empty answer; other query scenes, orderings, pages and page sizes; the HTTP form.
`;

/** One answer's rows (the top-level data list) and total, checked against the contract above. */
export function activityPage(json, what = '商品活动视图') {
    const list = rowsField(json, 'data', what);
    const total = totalField(json, 'total', what);
    const bad = list.findIndex((row) => !row || typeof row !== 'object' || Array.isArray(row));
    if (bad >= 0) throw mismatch(what, `row ${bad} of "data" is not an object`);
    if (total === 0 && list.length > 0) throw mismatch(what, '"total" is 0 but "data" carries rows');
    return { list, total };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const paging = marketPaging(opts, { pageSize: PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '商品活动视图', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `商品活动视图 page ${page}`;
                const request = buildRequest({
                    site, path: '/marketing/pc/v1/common/get_product_activity_list', method: 'POST',
                    query: { _bid: MARKET_BID, from_platform: FROM_PLATFORM, appid: MARKET_APPID },
                    body: { query_scene: QUERY_SCENE, order_by_code: ORDER_BY_CODE, page, page_size: pageSize },
                });
                return activityPage(await readJson(t, site, request, { what }), what);
            },
        });
        return {
            result: {
                site: site.id, command: 'marketing-product-activities', request: { queryScene: QUERY_SCENE, orderByCode: ORDER_BY_CODE },
                rowsProjected: false, ...list, ...(list.total === 0 && list.returned === 0 ? { note: EMPTY_NOTE } : {}),
            },
        };
    } finally {
        t.close();
    }
}
