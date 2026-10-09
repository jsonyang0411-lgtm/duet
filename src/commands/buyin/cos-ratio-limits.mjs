// `buyin cos-ratio-limits`: the commission limits the 推广管理 page asks for the all-creator strategy (/dashboard/product/promote-manage; function BY-04).
//
// Same request the page sends (captured twice, 2026-09-28): GET /pc/api/strategy/allKolCosLimit?need_industry_category=false — WITHOUT product_ids.
// The page also sends product_ids (comma-joined product ids) when it opens a row's commission form, and reads a per-product entry from
// data.cos_ratio_limit; that form of the request was never captured, so it is not offered here. 百应 enforces the page signature on most endpoints;
// whether this one accepts an unsigned request over HTTP has not been tried: an empty 200 is reported as SCHEMA_MISMATCH.
//
// Answer contract (seen twice, 2026-09-28, non-empty): { st, code, msg, data: { cos_ratio_limit: {}, shop_target_cos_ratio_limit: { upper_limit,
// lower_limit, lower_limit_v2 }, cpts_cos_ratio_limit: {} }, total, extra: { log_id, now } }. shop_target_cos_ratio_limit is required and its three numbers
// are whole numbers; cos_ratio_limit and cpts_cos_ratio_limit are objects (empty on both captures: with no product asked there is nothing in them) and
// are passed on as the platform sends them.
//
// Units and meaning — not shown by an answer: the page's commission forms say "佣金率范围1%-50%" (whole percent) and read lower_limit, lower_limit_v2 and
// upper_limit of a product entry as the form's minimum and maximum; whether the shop-level numbers are in the same unit is unverified. The numbers are
// passed on unconverted.

import { objectField, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mismatch } from './data-common.mjs';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin cos-ratio-limits — the commission limits the 推广管理 page asks for (read only)

  --raw                keep the platform's whole answer instead of the projected fields
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Fields: shopTarget { upperLimit, lowerLimit, lowerLimitV2 } (whole numbers, the platform's own; the page's commission forms are whole percent, whether
these are is unverified) and productLimits / cptsLimits (objects, empty on the captures: the request carries no product ids, and a per-product entry has
never been seen). Not verified: a request with product ids (never captured, not offered), the meaning of the shop-level numbers, and the HTTP form
(百应 enforces the page signature on most endpoints; an empty 200 is reported as SCHEMA_MISMATCH, never as no data).
`;

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** The limits of one answer, checked against the captured shape and projected. */
export function limitsOf(json, what = '佣金率限制') {
    const data = objectField(json, 'data', what);
    const shop = objectField(data, 'shop_target_cos_ratio_limit', what);
    const whole = (key) => {
        if (!Number.isInteger(shop[key])) throw mismatch(what, `"data.shop_target_cos_ratio_limit.${key}" is ${kindOf(shop[key])}, not a whole number`);
        return shop[key];
    };
    return {
        shopTarget: { upperLimit: whole('upper_limit'), lowerLimit: whole('lower_limit'), lowerLimitV2: whole('lower_limit_v2') },
        productLimits: objectField(data, 'cos_ratio_limit', what),
        cptsLimits: objectField(data, 'cpts_cos_ratio_limit', what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '佣金率限制';
        const json = await readJson(t, site, buildRequest({ site, path: '/pc/api/strategy/allKolCosLimit', query: { need_industry_category: 'false' } }), { what });
        const limits = limitsOf(json, what);
        return { result: { site: site.id, command: 'cos-ratio-limits', ...(opts.raw ? { raw: json } : { limits }) } };
    } finally {
        t.close();
    }
}
