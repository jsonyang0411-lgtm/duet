// `fxg coupon-detail`: ONE coupon in full — the 优惠券详情 page's request. Read only. MODULE-MAP FX-10.
//
// EVIDENCE GRADE B: nothing of this request or its answer was captured on the wire. The request is the 优惠券详情 page's own (async/8768.06373779.js, kratos, 2026-09-29):
// `kB.GetCouponDetail({ metaId })` — GET /marketing/coupons/v1/shopcoupons/<coupon_meta_id> on the instance that adds `_bid` and `from_platform=pc` (the coupon service's `KK` makes the same
// GET); the answer's `data` is the coupon, read for coupon_name, status (the page's cross-border variant refuses an answer without it), the claim window (start_apply_time / end_apply_time),
// the use window (period_type, valid_period / valid_period_second, start_time / expire_time), coupon_source, favoured_type, discount / credit / threshold, total_amount with unlimited_stock,
// max_apply_times with unlimited_user_apply_number, goods, disable_business_edit, live_coupon_duration. coupon-common.mjs has the enums and the money text (the list rows' function: the
// detail page deserializes the coupon before it shows money, so for the detail's own fields the units are the list's, not shown by the detail page's code).
// ACCOUNT IDENTIFIERS: the answer can carry kol_uid (a creator's id) and adv_id (a 千川 account id); they are never shown — not even with --raw, which drops exactly those two keys.
//
// Answer contract: data an object with a whole-number status; a coupon_meta_id that is not the one asked for is SCHEMA_MISMATCH; every other field of the type the page reads it as when
// present (absent is null); goods a list when present.
//
// Not seen: everything on the wire — the request, the answer, the units, the goods items' shape (the page hands them to its product table; productId and name are shown when an item has them),
// the HTTP form.

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseReadIds } from './product-shelf-form.mjs';
import { ONE_PATH, detailOf, detailRequest, parseDetail, withoutAccountKeys } from './coupon-common.mjs';

export const options = { id: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg coupon-detail — one coupon in full: money, claim / use windows, stock and per-person limit, products (read only)

  --id <coupon id>     the coupon (digits; the couponId of \`fxg coupons\`); one per run
  --raw                return the platform's answer instead of the projection (still checked; the account identifiers kol_uid and adv_id are removed)
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET ${ONE_PATH}<id> — the 优惠券详情 page's own. The result: name, status and statusName (1 未生效, 2 已作废, 3 生效中, 4 已过期, 12 创建中,
13 未开始), supportType / favouredType and their names, threshold / credit / discount and discountText (the page's list text: 满100减10, 减5元, 打9折;
null for a dynamic coupon and for a 惊喜券, coupon_source 6, whose text the page makes with another function),
applyStart / applyEnd, periodType, useStart / useEnd, validPeriod / validPeriodSecond, couponSource, totalAmount with unlimitedStock, maxApplyTimes with
unlimitedUserApplyNumber, liveCouponDuration, disableBusinessEdit, goodsCount and goods (productId, name where an item has them).
Never shown: kol_uid (a creator's id) and adv_id (a 千川 account id) — account identifiers the answer can carry.
Units: threshold and credit in 分, discount in tenths of a 折 (the page's code for the list rows; the detail page converts before it shows them).
Evidence grade B: the request and the answer's shape are read from the page's code; nothing of either was captured on the wire. An answer about another
coupon, or without a status, is SCHEMA_MISMATCH. Not verified: everything on the wire, the units, the goods items, the HTTP form.
`;

/** The answer without the account identifiers of its data (for --raw; coupon-common.mjs ACCOUNT_KEYS): a copy, the platform's other keys as they came. */
export function withoutAccounts(json) {
    if (!json || typeof json !== 'object' || Array.isArray(json) || !json.data || typeof json.data !== 'object') return json;
    return { ...json, data: withoutAccountKeys(json.data) };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    if (opts.id === undefined) throw usageError('--id <coupon id> is required');
    const [id] = parseReadIds(opts.id, { name: 'id', max: 1 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = `优惠券 ${id}`;
        const json = await readJson(t, site, detailRequest(site, id), { what });
        const coupon = parseDetail(json, id, what);
        return { result: { site: site.id, command: 'coupon-detail', couponId: id, ...(opts.raw ? { response: withoutAccounts(json) } : { coupon: detailOf(coupon, id) }) } };
    } finally {
        t.close();
    }
}
