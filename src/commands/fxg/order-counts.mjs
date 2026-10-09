// `fxg order-counts`: the tab counters of the 订单管理 page.
//
// Same request the 订单管理 page (/ffa/morder/order/list) sends (captured 2026-09-28): GET /api/order/tabcnt with
// tabcnt_version=v1, tab=all, appid=1, _bid=ffa_order and aid=4272 (the page SDK adds __token, _lid, verifyFp, fp and
// a_bogus; this command adds none of them). Only tab=all and tabcnt_version=v1 were captured, so neither is a choice
// here; a request for another tab needs a new capture first.
//
// Answer contract (seen 2026-09-28): { errno, st, msg, code, data, page, total, size, total_page } where
// - data carries 14 integer counters: stock_up, under_sure, unpaid, in_aftersale, exp_ship, ship_delay, all,
//   on_delivery, received, closed, handling, have_aftersale, ship_and_logistics_delay, exp_ship_and_logistics;
// - data.cnt_report is an object of 13 strings, the page's badges: digits, or a capped text such as "99+" (one of the
//   thirteen was that in the capture). Where a badge is digits and shares its name with a counter, the two are equal;
//   five badges (warning, sku_order_wait_settle, ship_exception, stock_aftersale, delivery_aftersale) have no counter;
// - data.sub_tab_count_map is an object of six objects of integers: `all` (12 counters, six of them equal to the
//   top-level counter of the same name) and five more (exp_ship, exp_ship_and_logistics, ship_and_logistics_delay,
//   ship_delay, stock_up) that each hold cancel_type_3, cancel_type_5, change_addr and urge_deliver.
// page, total, size and total_page are 0 in this answer and mean nothing (they are not the counters).
//
// Enumeration. `all` is the total of orders under tab=all — established: it equals the total `fxg orders` reads
// (cross-checked live 2026-09-28, docs/VALIDATION.md; the captured order list itself is cut off, so the capture cannot
// show it). Only `all` was ever matched to a list total, so only `all` is known to be a number of orders. Every other key,
// and the sub-tab keys, are the platform's own names: what the page tab of each is called, what unit it counts (some
// badge names, such as sku_order_wait_settle, suggest SKU orders rather than orders), what cancel_type_3 / cancel_type_5
// are, and how the counters relate (they are not a partition of `all`: the five tabs unpaid, stock_up, on_delivery,
// received and closed did not add up to it) is NOT established, so nothing is relabelled, summed or derived. Badges stay
// the platform's strings: a capped "99+" is not a number and is never parsed.
//
// A counter, `cnt_report` or `sub_tab_count_map` missing from the answer is null and listed in `missing`, never 0
// or an empty object; an answer with none of the 14 counters is SCHEMA_MISMATCH; a value of another type is too.

import { DyError } from '../../errors.mjs';
import { readJson, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

export const COUNTERS = Object.freeze([
    'stock_up', 'under_sure', 'unpaid', 'in_aftersale', 'exp_ship', 'ship_delay', 'all', 'on_delivery', 'received', 'closed',
    'handling', 'have_aftersale', 'ship_and_logistics_delay', 'exp_ship_and_logistics',
]);
const STRUCTURES = Object.freeze(['cnt_report', 'sub_tab_count_map']);

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg order-counts — the 订单管理 page's tab counters (read only)

  --raw                keep the platform's whole answer instead of the projected counters
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Asks what the page asks (tab all, tabcnt_version v1; other tabs were not captured and are not offered).
counts holds the platform's 14 counters under its own names; 0 is a real zero, a counter the answer did not carry is
null and listed in missing. Only all is known to be a number of orders: it equals the total \`fxg orders\` reads. What
the other counters count (orders, or another unit such as SKU orders), what the page calls them and how they relate is
not established, so their names are passed on unchanged. badges is the page's cnt_report as the platform's strings (digits, or a capped
text such as "99+", never parsed); subTabs is its sub_tab_count_map (counts per sub-tab, the platform's own keys).
Keys the command was not built on are listed in otherKeys (their values are in --raw). Not verified over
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

const isCount = (v) => Number.isSafeInteger(v) && v >= 0;

/** The counters, badges and sub-tab counts of one tabcnt answer, checked against the contract above. Exported for tests. */
export function orderCounts(json, what = '订单管理计数') {
    const data = objectField(json, 'data', what);
    const counts = {};
    const missing = [];
    for (const key of COUNTERS) {
        if (!Object.hasOwn(data, key)) {
            counts[key] = null;
            missing.push(key);
            continue;
        }
        if (!isCount(data[key])) throw mismatch(what, `"data.${key}" is ${describeValue(data[key])}, not a count`);
        counts[key] = data[key];
    }
    if (missing.length === COUNTERS.length) throw mismatch(what, `none of the counters (${COUNTERS.join(', ')}) is in "data"`);

    let badges = null;
    if (Object.hasOwn(data, 'cnt_report')) {
        badges = {};
        for (const [key, v] of Object.entries(objectField(data, 'cnt_report', what))) {
            if (typeof v !== 'string') throw mismatch(what, `"data.cnt_report.${key}" is ${describeValue(v)}, not the page's badge text`);
            badges[key] = v;
        }
    } else {
        missing.push('cnt_report');
    }

    let subTabs = null;
    if (Object.hasOwn(data, 'sub_tab_count_map')) {
        subTabs = {};
        for (const [tab, group] of Object.entries(objectField(data, 'sub_tab_count_map', what))) {
            if (!group || typeof group !== 'object' || Array.isArray(group)) {
                throw mismatch(what, `"data.sub_tab_count_map.${tab}" is ${describeValue(group)}, not an object of counts`);
            }
            subTabs[tab] = {};
            for (const [key, v] of Object.entries(group)) {
                if (!isCount(v)) throw mismatch(what, `"data.sub_tab_count_map.${tab}.${key}" is ${describeValue(v)}, not a count`);
                subTabs[tab][key] = v;
            }
        }
    } else {
        missing.push('sub_tab_count_map');
    }

    const known = new Set([...COUNTERS, ...STRUCTURES]);
    const otherKeys = Object.keys(data).filter((k) => !known.has(k));
    return { counts, badges, subTabs, ...(missing.length ? { missing } : {}), ...(otherKeys.length ? { otherKeys } : {}) };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/api/order/tabcnt',
            query: { tabcnt_version: 'v1', tab: 'all', appid: '1', _bid: 'ffa_order', aid: '4272' },
        });
        const what = '订单管理计数';
        const json = await readJson(t, site, request, { what });
        // The shape is checked in --raw too: an answer of another shape is never handed on as if it were this one.
        const shaped = orderCounts(json, what);
        return {
            result: {
                site: site.id, command: 'order-counts', request: { tab: 'all', tabcntVersion: 'v1' },
                ...(opts.raw ? { response: json } : shaped),
            },
        };
    } finally {
        t.close();
    }
}
