// `fxg marketing-moneyoff`: how many 满减 (full-discount) activities the shop has, from the 满减 page's own list request.
//
// Same request the 满减 page (/ffa/marketing/tools/moneyoff, captured 2026-09-28 as fxg-moneyoff) sends: GET
// /marketing/activity/v1/query_full_discount_activity?activity_status=0&page=1&pageSize=20&_bid=ecom_market_shop&appid=1 (no
// from_platform on this one; the page SDK adds a_bogus / verifyFp / fp and the page code adds `_` and `s`; they are not sent).
// activity_status 0 is the only value seen (the page's default listing; whether it means "all" is not shown), page 1 and
// pageSize 20 are the page's own; all three are fixed.
//
// EVIDENCE IS EMPTY-ONLY. The one answer seen: { code: 0, msg: "success", st: 0, data: { total: 0, page: 1, size: 20 } } — no
// list field at all; page and size echoed the request. What a non-empty answer looks like (which field carries the activities,
// what a row holds) has never been seen, so this command reads the count and nothing else: total 0 is an empty, complete listing
// for this request — with a note that what activity_status 0 selects was never established, so it is not "no 满减 activities";
// a positive total is reported as it is with rows: null (not []), complete false and a note, and --raw returns the platform's
// answer so the rows can be looked at. `total: 0` with a non-empty list beside it, a total that is not a count, or a `data` that
// is not an object are SCHEMA_MISMATCH.
//
// Not seen: any activity row, a positive total, other activity_status values, other pages, other page sizes. The create / check /
// stop endpoints of 满减 are writes and are not offered.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { MARKET_APPID, MARKET_BID, countedAnswer, countedResult } from './marketing-common.mjs';

const ACTIVITY_STATUS = 0;
const PAGE = 1;
const PAGE_SIZE = 20;
const EMPTY_NOTE = `the platform reports 0 rows for this request (activity_status ${ACTIVITY_STATUS}, page ${PAGE}, pageSize ${PAGE_SIZE}); only this empty answer has ever been seen, so what activity_status ${ACTIVITY_STATUS} selects (every 满减 activity, or only some state of them) is not established — read it as "none for this request", not as "the shop has no 满减 activities"`;

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg marketing-moneyoff — the 满减 page's activity count, from its own list request (read only)

  --raw                return the platform's whole answer (the only way to see activity rows, if there are any)
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: activity_status ${ACTIVITY_STATUS}, page ${PAGE}, pageSize ${PAGE_SIZE} — the page's own, the only values seen, fixed. The evidence is empty-only: the one
answer seen had no list at all. total 0 → rows [] and complete true, with a note (empty for this request; what activity_status ${ACTIVITY_STATUS}
selects is not established). A positive total → rows null (the row list has never been seen, so none is guessed), complete false, and a
note; use --raw for the platform's answer.
Units: none; only a count (total).
Empty: total 0 with no list, or an empty list, is an empty listing; a data that is not an object, a total that is not a count, or
rows beside total 0 is SCHEMA_MISMATCH.
Not verified: the row shape of a non-empty answer; what activity_status ${ACTIVITY_STATUS} selects; other statuses, pages and sizes; the HTTP form.
`;

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '满减活动列表';
        const request = buildRequest({
            site, path: '/marketing/activity/v1/query_full_discount_activity',
            query: { activity_status: ACTIVITY_STATUS, page: PAGE, pageSize: PAGE_SIZE, _bid: MARKET_BID, appid: MARKET_APPID },
        });
        const json = await readJson(t, site, request, { what });
        const { total } = countedAnswer(json, what);
        return {
            result: {
                site: site.id, command: 'marketing-moneyoff', request: { activityStatus: ACTIVITY_STATUS, page: PAGE, pageSize: PAGE_SIZE },
                ...(opts.raw ? { total, response: json } : countedResult(total, EMPTY_NOTE)),
            },
        };
    } finally {
        t.close();
    }
}
