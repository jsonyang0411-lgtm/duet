// `fxg chance-user-select`: the 商机中心 「用户选择」 top products of one first-level category.
//
// Same request the 商机中心 page (/ffa/bu/NewBusinessCenter) sends (captured 2026-09-28): POST
// /api/commop/business_chance_center/user_select/top_product with the JSON body { common_req: { first_cid, day_type: 2,
// peer_shop_ids: [], scene: "pc" }, cate_id, cate_level: 1, select_type: 3, sort_type: 1, req_source: 2, page, page_size: 7 },
// pages counted from 1. The page also puts a `_lid` in the body; it is not sent. The page used the same category id for
// common_req.first_cid and cate_id (cate_level 1 = first level), so one --first-cid feeds both. day_type, select_type,
// sort_type, req_source and scene are the only values the captured page sent: fixed here, not offered as options. Whether
// day_type 2 is the same 7-day window as clue/rank's recently_day_type 2 is not shown by this answer (it carries no period).
//
// Answer contract (seen 2026-09-28): { code: 0, message, data: { top_products: [product…], total } }; each product carries
// product_id, product_id_str, product_name, product_pic, product_tag, traded_amount, traded_user_cnt, ord_price_avg,
// item_unit_price, pay_ord_cnt, qr_code, has_cate_qualification. data.total (a count larger than the 7 rows of the page) is the
// platform's own. Beware: product_id is a JSON number of 19 digits, above 2^53, so its low digits are already wrong when
// the answer is parsed; product_id_str is the exact id and is the only one used here (the row key too).
//
// The five metrics are display strings, ranges the platform chooses to show instead of exact numbers. Forms seen: "¥a-¥b",
// the same with a one-character CJK unit after each number, and two characters followed by a number. They are kept as the
// platform sent them and never parsed; their unit is the string's own (¥ = yuan). qr_code is a data:image payload of about a
// thousand characters; it is not in the projection (--raw has it).
//
// Not seen: an empty list (top_products: []), other pages than the first, other day_type / select_type / sort_type values,
// cate_level above 1, a non-empty peer_shop_ids. Not offered: anything but the first level.

import { readJson, readList, rowsField, objectField, totalField, LIST_OPTIONS } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { bizRequest, bool, chancePaging, chancePagingHelp, idOption } from './chance-common.mjs';

const DAY_TYPE = 2;
const SELECT_TYPE = 3;
const SORT_TYPE = 1;
const REQ_SOURCE = 2;
const PAGE_SIZE = 7;

export const options = {
    ...LIST_OPTIONS, 'first-cid': { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg chance-user-select — the 商机中心 「用户选择」 top products of a first-level category (read only)

  --first-cid <id>     first-level category id (required; chance-cards lists the ids the page itself uses)
${chancePagingHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Other sellers' goods, in the platform's order; total is the platform's own count.
Units: tradedAmount, tradedUserCnt, ordPriceAvg, itemUnitPrice and payOrdCnt are the platform's display strings (ranges; ¥ = yuan)
and are not parsed. productId is the exact id string (the answer's numeric product_id loses precision when parsed and is not used;
--raw still shows that number, already rounded).
Empty: rows [] means the platform answered top_products []; a missing or malformed list is SCHEMA_MISMATCH.
Not verified: an empty list; pages after the first; day_type ${DAY_TYPE} / select_type ${SELECT_TYPE} / sort_type ${SORT_TYPE} / req_source ${REQ_SOURCE} (fixed, the only values seen) against others; categories below
the first level; page sizes above ${PAGE_SIZE}; the HTTP form.
`;

export function productRow(p) {
    return {
        productId: p.product_id_str,
        name: p.product_name ?? null,
        image: p.product_pic ?? null,
        tag: p.product_tag ?? null,
        tradedAmount: p.traded_amount ?? null,
        tradedUserCnt: p.traded_user_cnt ?? null,
        ordPriceAvg: p.ord_price_avg ?? null,
        itemUnitPrice: p.item_unit_price ?? null,
        payOrdCnt: p.pay_ord_cnt ?? null,
        hasCateQualification: bool(p.has_cate_qualification),
    };
}

/** One answer's rows and total, checked against the contract above (the row id is product_id_str, a string). */
export function userSelectPage(json, what = '用户选择商品') {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'top_products', what, { id: 'product_id_str' });
    return { list, total: totalField(data, 'total', what) };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const firstCid = idOption(opts, 'first-cid');
    const paging = chancePaging(opts, { pageSize: PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '商机用户选择商品', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `用户选择商品 page ${page}`;
                const request = bizRequest(site, 'user_select/top_product', {
                    body: {
                        common_req: { first_cid: firstCid, day_type: DAY_TYPE, peer_shop_ids: [], scene: 'pc' },
                        cate_id: firstCid, cate_level: 1, select_type: SELECT_TYPE, sort_type: SORT_TYPE, req_source: REQ_SOURCE,
                        page, page_size: pageSize,
                    },
                });
                return userSelectPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: (p) => p.product_id_str,
            project: opts.raw ? null : productRow,
        });
        return {
            result: {
                site: site.id, command: 'chance-user-select',
                request: { firstCid, cateLevel: 1, dayType: DAY_TYPE, selectType: SELECT_TYPE, sortType: SORT_TYPE, reqSource: REQ_SOURCE },
                ...list,
            },
        };
    } finally {
        t.close();
    }
}
