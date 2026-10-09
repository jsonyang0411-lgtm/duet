// `buyin sample-status-counts`: the 样品 (sample orders) status counters — BY-12.
//
// Same requests the 百应 pages send, captured 2026-09-28:
// - the sample page (/dashboard/sample/manager, page "sample"):  GET /apply_sample_pc_api/order/status_count?user_level=-1&order_type=3
//   with audit_first=false or audit_first=true after it (the page sent the request three times: without audit_first, then with
//   false, then with true; it reads the shop's default from GET /apply_sample_pc_api/order/list_order_params, whose
//   data.default_audit_first is a boolean setting of the shop — that lookup is not made here);
// - the home page's sample widget (page "buyin-home"):      GET /apply_sample_pc_api/order/status_count?ignore_type=true
//   (counts across every order type).
// 百应 signs both in the page; the HTTP form is not verified. Only these three query shapes are offered (--all-types, or the
// sample page's order_type 3 with no / false / true audit_first); other order types were not seen in a request.
//
// Answer contract (seen live 2026-09-28, four answers): { st: 0, code: 0, msg: "success", log_id, data: { count_info: { "0": n, "1": n,
// … "7": n, "20": n, "21": n } } } — ten keys in every answer, zero counts included. A count_info that is missing, not an object,
// empty, has a key that is not a status code (a canonical whole number: "01" is not) or a value that is not a whole number is
// SCHEMA_MISMATCH (an answer without counters is not "no samples"); all-zero counters are an ordinary answer (some captured
// answers were all zeros).
//
// Meanings, and how they were established:
// - Code 0 is the page's 「全部」 tab (its list request sends status=0): in the one non-empty answer (the home widget's, all order
//   types) count 0 equalled the sum of the other counts, so 0 is the total there (one observation).
// - Codes 1 to 7 are named as the page's own status enum in the captured bundle (the module that also holds the status_count call):
//   1 PendingApproved, 2 PendingSended, 3 Sended, 4 PendingDeliver, 5 Completed, 6 Cancelled, 7 NotCompleted. That this enum is the
//   one behind the count_info keys is inferred (the seven keys 1..7 match it, and the page's tab lists use these names), not proven
//   against a non-empty list. The page labels the same codes differently per order type (e.g. 待交付 / 待带货, 已完成 / 已达标,
//   未履约 / 未达标), so only the enum names are given here. Codes 20 and 21 are the two remaining page statuses (PendingPay and
//   PendingCreate presumably); their numbers are not in the captured code, so they stay numbers with a null name.
// - order_type 3 is the sample page's active tab in the capture; the name of that tab was not established (the page's order-type enum
//   values are not in the captured code), and user_level -1 is the page's "any level" default (its own constant), sent as it does.

import { readJson, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mismatch } from './authors-common.mjs';

export const STATUS_NAMES = Object.freeze({
    0: 'ALL', 1: 'PendingApproved', 2: 'PendingSended', 3: 'Sended', 4: 'PendingDeliver', 5: 'Completed', 6: 'Cancelled', 7: 'NotCompleted',
});

export const options = { 'audit-first': { type: 'string' }, 'all-types': { type: 'boolean' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin sample-status-counts — the 样品 order counters per status (read only)

  --audit-first <b>    true | false — the page's 审核优先 mode, sent as given (default: not sent, as the page's first request)
  --all-types          count every order type (the home page widget's request) instead of the sample page's order_type 3;
                       not combined with --audit-first
  --raw                return the platform's whole answer
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

counts: one entry per status code the platform answers, { code, name, count }, in code order. Code 0 is the page's 「全部」 tab;
1 to 7 are named as the page's status enum (PendingApproved, PendingSended, Sended, PendingDeliver, Completed, Cancelled,
NotCompleted — the page labels 4, 5 and 7 differently per order type); 20 and 21 have no name. An all-zero answer is an
ordinary answer: it means "no sample order in this scope", and the sample page's scope (order_type 3) is not the whole shop
(--all-types is). The enum-to-key link, the tab name of order_type 3 and the HTTP form were not verified.
`;

/** The counters of one answer as [{ code, count }] in code order, checked against the contract above. */
export function statusCountsOf(json, what = '样品状态数') {
    const data = objectField(json, 'data', what);
    const info = objectField(data, 'count_info', what);
    const keys = Object.keys(info);
    if (keys.length === 0) throw mismatch(what, '"count_info" has no counters');
    return keys.map((key) => {
        // A canonical whole number ("1", never "01" or "001": those would read as code 1 again and list it twice).
        if (!/^(0|[1-9]\d*)$/.test(key) || !Number.isSafeInteger(Number(key))) throw mismatch(what, `count_info has the key "${key}", not a status code`);
        const count = info[key];
        if (!Number.isSafeInteger(count) || count < 0) throw mismatch(what, `count_info["${key}"] is ${JSON.stringify(count)}, not a count`);
        return { code: Number(key), count };
    }).sort((a, b) => a.code - b.code);
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const audit = opts['audit-first'];
    if (audit !== undefined && audit !== 'true' && audit !== 'false') throw usageError(`--audit-first must be true or false (got "${audit}")`);
    if (opts['all-types'] && audit !== undefined) throw usageError('--all-types and --audit-first are not combined: that request was not seen');
    const query = opts['all-types'] ? { ignore_type: 'true' } : { user_level: '-1', order_type: '3', ...(audit === undefined ? {} : { audit_first: audit }) };
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({ site, path: '/apply_sample_pc_api/order/status_count', query });
        const json = await readJson(t, site, request, { what: '样品状态数' });
        const counts = statusCountsOf(json);
        return {
            result: {
                site: site.id, command: 'sample-status-counts',
                scope: opts['all-types'] ? { allTypes: true } : { orderType: 3, userLevel: -1, auditFirst: audit === undefined ? null : audit === 'true' },
                ...(opts.raw ? { response: json } : { counts: counts.map((c) => ({ code: c.code, name: STATUS_NAMES[c.code] ?? null, count: c.count })) }),
            },
        };
    } finally {
        t.close();
    }
}
