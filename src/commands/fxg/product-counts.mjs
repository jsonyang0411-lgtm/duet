// `fxg product-counts`: the tab counters of the 商品管理 page (在售中 and the page's other tabs).
//
// Same request the 商品管理 page (/ffa/g/list) sends (captured 2026-09-28, twice per page load): GET
// /product/tproduct/aggsProductCount with appid=1 and _bid=ffa_goods and nothing else — no tab, filter or date. The
// page SDK adds __token, _lid, verifyFp, fp and a_bogus; this command adds none of them. There is no other form of
// this request in the captures, so none is offered.
//
// Answer contract (seen 2026-09-28): { errno, st, msg, code, data: { audit, draft, forbidden, onsale, sell_out_new,
// unpass, unpass_new }, page, total, size }; every counter a non-negative integer. What each counter counts (products, or
// another unit) is the platform's own; only onsale was ever matched to a list total (below). page, total and size are 0 in
// this answer and mean nothing here (they are not the counters and are ignored).
//
// Enumeration. `onsale` is the 在售中 tab and a number of products: on the live read of 2026-09-28 it equalled the total
// the on-sale product list reports (`fxg products`, docs/VALIDATION.md section 8, item 4). That equality is a fact about
// that live read only. The capture this command's request comes from (the same day, earlier) carries an `onsale` different
// from the live value, so the counter is not stable across a day, or it lags; the captured product list is cut off and
// cannot be compared with it, so the capture itself proves no equality. Next time a live sample is authorised, read
// aggsProductCount and one products page in the same minute. The other six keys are the platform's own names. Which page
// tab each one counts, in what unit, and whether unpass and unpass_new overlap, is NOT established (no page request for
// another tab has been captured), so they are passed on under their own names and never relabelled or summed.
//
// Not seen: the product list of any other tab, so no counter besides onsale has been matched to a list total. A counter
// missing from the answer is null and listed in `missing`, never 0; an answer with none of the seven is
// SCHEMA_MISMATCH; a key the command was not built on is listed in `otherKeys` (its value stays in --raw).

import { DyError } from '../../errors.mjs';
import { readJson, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

export const COUNTERS = Object.freeze(['audit', 'draft', 'forbidden', 'onsale', 'sell_out_new', 'unpass', 'unpass_new']);

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg product-counts — the 商品管理 page's tab counters (read only)

  --raw                keep the platform's whole answer instead of the projected counters
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

counts holds the platform's seven counters under its own names; 0 is a real zero (the platform's own value), a counter
the answer did not carry is null and listed in missing. Only onsale is known to be a page tab and a number of products:
it is the 在售中 tab and equalled the total \`fxg products\` reads when both were read live (an earlier capture of the same
day carried another onsale value: the counter is not stable across a day, or it lags). What audit, draft, forbidden,
sell_out_new, unpass and unpass_new count on the page, and in what unit, is not established, so their names are passed
on unchanged. Keys the command was not built on are listed in otherKeys (their values are in --raw). Not verified over
--transport http.
`;

function mismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

function describeValue(v) {
    if (v === undefined) return 'missing';
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    if (typeof v === 'object') return 'an object';
    return `${typeof v} ${JSON.stringify(v)}`;
}

/** The counters of one aggsProductCount answer, checked against the contract above. Exported for tests. */
export function productCounts(json, what = '商品管理计数') {
    const data = objectField(json, 'data', what);
    const counts = {};
    const missing = [];
    for (const key of COUNTERS) {
        if (!Object.hasOwn(data, key)) {
            counts[key] = null;
            missing.push(key);
            continue;
        }
        const v = data[key];
        if (!Number.isSafeInteger(v) || v < 0) throw mismatch(what, `"data.${key}" is ${describeValue(v)}, not a count`);
        counts[key] = v;
    }
    if (missing.length === COUNTERS.length) throw mismatch(what, `none of the counters (${COUNTERS.join(', ')}) is in "data"`);
    const otherKeys = Object.keys(data).filter((k) => !COUNTERS.includes(k));
    return { counts, ...(missing.length ? { missing } : {}), ...(otherKeys.length ? { otherKeys } : {}) };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({ site, path: '/product/tproduct/aggsProductCount', query: { appid: '1', _bid: 'ffa_goods' } });
        const what = '商品管理计数';
        const json = await readJson(t, site, request, { what });
        // The shape is checked in --raw too: an answer of another shape is never handed on as if it were this one.
        const shaped = productCounts(json, what);
        return { result: { site: site.id, command: 'product-counts', ...(opts.raw ? { response: json } : shaped) } };
    } finally {
        t.close();
    }
}
