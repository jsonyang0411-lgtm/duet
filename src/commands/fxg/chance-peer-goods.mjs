// `fxg chance-peer-goods`: the 商机中心 「同行店铺」 analysis — one peer shop's top-selling goods in a category.
//
// Same request the 商机中心 page (/ffa/bu/NewBusinessCenter) sends (captured 2026-09-28): POST
// /api/commop/business_chance_center/peer_shop_top_sale_goods_info with the JSON body { shop_id, time_cycle: 2,
// content_type: 1, show_type: 1, industry_id, first_cid, second_cid, third_cid }. The page also puts a `_lid` in the body; it is
// not sent. shop_id is the peer shop's id as a STRING of digits (9 in the capture); the category ids and industry_id are JSON
// numbers; third_cid was null, because the rank card the page took them from (rank_card_type 4, the card that carries a
// peer shop) has no third level. Checked in the capture, ids compared in memory only: shop_id, first_cid, second_cid and
// industry_id are exactly the values of that card (rank_card: filter_param.peer_shop_id, category, industry_id), so
// `chance-cards` lists them. time_cycle, content_type and show_type are the only values the captured page sent: fixed
// here (time_cycle 2 is the value clue/rank calls a 7-day window; this answer carries no period to confirm it).
//
// Answer contract (seen 2026-09-28): { code: 200, message: "", data: { peer_shop_top_sale_goods_info_list: [goods…] } }.
// THE SUCCESS CODE IS 200, not 0: this command reads with readJson's `okCodes: [200]`, which accepts exactly code 200 with no
// words in any message field (empty, or the platform's success word `success`, which the sibling rank_card endpoint answers
// with); any other code, or 200 with any other words in `message` or `msg`, fails as usual with the platform's own code and words. Each goods carries product_id (a string of
// 19 digits, exact), product_name, product_pic, price_range, pay_amount, pay_amount_growth_rate, impressions_people_num and
// qr_code (a data:image payload of about a thousand characters, left out of the projection). The request has no paging
// parameters and the answer no total: the list is whatever the platform sends (one short list in the capture), so the result has
// total: null and no completeness claim (complete: null).
//
// The four metrics are display strings: price_range and pay_amount are ranges in ¥ (yuan) like "¥a - ¥b" or "¥a-¥b",
// pay_amount_growth_rate a range of percentages like "a%-b%" (negative bounds "-a%--b%"), impressions_people_num a range of
// counts "a-b". They are kept as sent and never parsed.
//
// Not seen: an empty list, a non-null third_cid, other time_cycle / content_type / show_type values, an answer for a shop that
// is not a peer shop of the operator's own card (the page only asks for the card's peer shop).

import { objectField, readJson, rowsField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { bizRequest, idOption, shopIdOption } from './chance-common.mjs';

const TIME_CYCLE = 2;
const CONTENT_TYPE = 1;
const SHOW_TYPE = 1;

export const options = {
    'shop-id': { type: 'string' }, 'industry-id': { type: 'string' }, 'first-cid': { type: 'string' }, 'second-cid': { type: 'string' },
    'third-cid': { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg chance-peer-goods — a peer shop's top-selling goods in a category, from the 商机中心 「同行店铺」 analysis (read only)

  --shop-id <id>       the peer shop's id (required; chance-cards shows the peer shop of the page's own peer card)
  --industry-id <id>   industry id (required; the card's industryId)
  --first-cid <id>     first-level category id (required)
  --second-cid <id>    second-level category id (required)
  --third-cid <id>     third-level category id (optional; the page sent null when the card has no third level)
  --raw                keep every field the platform returned (the QR payload too)
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, no paging: the endpoint takes no page parameters and reports no total (total is null, complete is null). This
endpoint answers success as code 200, which this command accepts (with an empty message or the word "success"; any other words are
the platform's and fail as an error). time_cycle ${TIME_CYCLE}, content_type
${CONTENT_TYPE} and show_type ${SHOW_TYPE} are the only values the page was seen to send and are fixed.
Units: priceRange, payAmount (¥ = yuan), payAmountGrowthRate (a range of percentages) and impressionsPeopleNum (a range of counts) are the
platform's display strings and are not parsed.
Empty: rows [] means the platform answered an empty list; a missing or malformed list is SCHEMA_MISMATCH.
Not verified: an empty list; a third-level category; other time_cycle / content_type / show_type; whether code 200 is the service's
only success code; the HTTP form.
`;

export function goodsRow(g) {
    return {
        productId: g.product_id,
        name: g.product_name ?? null,
        image: g.product_pic ?? null,
        priceRange: g.price_range ?? null,
        payAmount: g.pay_amount ?? null,
        payAmountGrowthRate: g.pay_amount_growth_rate ?? null,
        impressionsPeopleNum: g.impressions_people_num ?? null,
    };
}

/** The goods of one answer, checked against the contract above. */
export function peerGoodsPage(json, what = '同行店铺热销商品') {
    return rowsField(objectField(json, 'data', what), 'peer_shop_top_sale_goods_info_list', what, { id: 'product_id' });
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const shopId = shopIdOption(opts, 'shop-id');
    const industryId = idOption(opts, 'industry-id');
    const firstCid = idOption(opts, 'first-cid');
    const secondCid = idOption(opts, 'second-cid');
    const thirdCid = idOption(opts, 'third-cid', { required: false });
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '同行店铺热销商品';
        const request = bizRequest(site, 'peer_shop_top_sale_goods_info', {
            body: {
                shop_id: shopId, time_cycle: TIME_CYCLE, content_type: CONTENT_TYPE, show_type: SHOW_TYPE,
                industry_id: industryId, first_cid: firstCid, second_cid: secondCid, third_cid: thirdCid,
            },
        });
        const json = await readJson(t, site, request, { what, okCodes: [200] });
        const goods = peerGoodsPage(json, what);
        return {
            result: {
                site: site.id, command: 'chance-peer-goods',
                request: { shopId, industryId, firstCid, secondCid, thirdCid, timeCycle: TIME_CYCLE, contentType: CONTENT_TYPE, showType: SHOW_TYPE },
                total: null, returned: goods.length, complete: null, rows: opts.raw ? goods : goods.map(goodsRow),
            },
        };
    } finally {
        t.close();
    }
}
