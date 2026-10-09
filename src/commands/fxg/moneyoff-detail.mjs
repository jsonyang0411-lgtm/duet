// `fxg moneyoff-detail`: ONE 满减 activity in full — tiers, time, whether shop coupons stack, its products — from the request the 满减 pages make for one activity. Read only. MODULE-MAP FX-09.
//
// EVIDENCE GRADE B: nothing of this request or its answer has been captured on the wire. The request is the activity-data page's call (async/1209.a3425e22.js, kratos, 2026-09-29):
// `kB.GetFullDiscountActivity({ activity_id }, { statusKey: "code" })` — GET /marketing/activity/v1/get_full_discount_activity with activity_id, on the axios instance that adds `_bid` and
// `from_platform=pc` (appid as every marketing request of the page carries it). The answer is read the way that page and the create / edit page (async/2718.0fea4f8d.js) read it:
// `data.full_discount_activity` with activity_name, activity_type, discount_type, discounts (tiers), start_time / end_time (unix seconds), enable_use_coupon (false = the page's 「不允许」
// 叠加店铺券), merchant_activity_id and activity_products (items { product_id, name, img, stock_num, max_price, min_price, channel_id, channel_type }; the image is not shown here).
// moneyoff-common.mjs has the places, the enums and the tier formula.
//
// Answer contract: data an object, data.full_discount_activity an object; every field of the type the page reads it as when present (absent is null); activity_products a list of objects
// with a product_id; an answer that names another activity_id is SCHEMA_MISMATCH. The answer's business code is "code" (0 = success); a refusal comes back with the platform's words.
//
// Not seen: everything on the wire — the request, the answer, the units (a price condition and a 减 amount in 分, a 打折 discount in tenths, by the page's code), the products' price unit,
// what the platform answers for an id that is not the shop's or does not exist; the HTTP form.

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseReadIds } from './product-shelf-form.mjs';
import { DETAIL_PATH, detailOf, detailRequest, parseDetail } from './moneyoff-common.mjs';

export const options = { id: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg moneyoff-detail — one 满减 activity in full: tiers, time, coupon stacking, products (read only)

  --id <activity id>   the activity (digits; the activityId of \`fxg moneyoff-activities\`); one per run
  --raw                return the platform's whole answer instead of the projection (it is still checked)
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET ${DETAIL_PATH} with activity_id — the 满减 activity-data page's own call. The result: name, type and typeName (1 满N元优惠,
2 满N件优惠), discountType and its enum name, tiers (the platform's condition_value and discount and the page's text for each, e.g. 满2件打9.5折),
startTime / endTime (Beijing time), enableUseCoupon (false is the page's 「不允许」 叠加店铺券), products (productId, name, stockNum, minPrice, maxPrice,
channelId, channelType: the platform's own values; no image), merchantActivityId.
Units: a price condition and a 减 amount in 分, a 打折 discount in tenths (95 = 9.5折) — from the page's code, never checked on screen; product prices
as the platform sends them (unit not established).
Evidence grade B: the request and the answer's shape are read from the page's code; nothing of either was ever captured on the wire. An answer about
another activity, or of another shape, is SCHEMA_MISMATCH. Not verified: everything on the wire, the HTTP form.
`;

export async function run(opts, ctx) {
    const site = SITES.fxg;
    if (opts.id === undefined) throw usageError('--id <activity id> is required');
    const [activityId] = parseReadIds(opts.id, { name: 'id', max: 1 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = `满减活动 ${activityId}`;
        const json = await readJson(t, site, detailRequest(site, activityId), { what });
        const activity = parseDetail(json, activityId, what);
        return {
            result: {
                site: site.id, command: 'moneyoff-detail', activityId,
                ...(opts.raw ? { response: json } : { activity: detailOf(activity, activityId) }),
            },
        };
    } finally {
        t.close();
    }
}
