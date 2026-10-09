// `fxg marketing-multi-deduction`: how many entries the 营销中心 home page's 「multi deduction」 list has.
//
// Same request the 营销中心 home page (/ffa/marketing/home, captured 2026-09-28 as fxg-group) sends: POST
// /marketing/multi_deduction/v1/list_multi_deduction?_bid=ecom_market_shop&from_platform=pc&appid=1 with the JSON body
// { page: 1, page_size: 1 } (the page SDK adds a_bogus / verifyFp / fp and the page code adds `_` and `s`; they are not
// sent). The page asks for one row, so it only cares about the total. What the platform's feature is called on the page is not
// shown by the request or the answer; the endpoint name (multi_deduction) is all there is.
//
// EVIDENCE IS EMPTY-ONLY. The one answer seen: { code: 0, msg, st: 0, data: { total: 0 } } — no list field at all. What a
// non-empty answer looks like has never been seen, so this command reads the count and nothing else: total 0 is an empty,
// complete listing for this request — with a note that what the list holds was never established, so it is not "the shop has none";
// a positive total is reported as it is with rows: null (not []), complete false and a note, and --raw returns the
// platform's answer so the rows can be looked at. `total: 0` with a non-empty list beside it, a total that is not a count, or a
// `data` that is not an object are SCHEMA_MISMATCH.
//
// Not seen: any row, a positive total, other pages, other page sizes. Fixed: page 1, page_size 1.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { FROM_PLATFORM, MARKET_APPID, MARKET_BID, countedAnswer, countedResult } from './marketing-common.mjs';

const PAGE = 1;
const PAGE_SIZE = 1;
const EMPTY_NOTE = `the platform reports 0 rows for this request (page ${PAGE}, page_size ${PAGE_SIZE}); only this empty answer has ever been seen, so what this list holds is not established — read it as "none for this request", not as "the shop has none"`;

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg marketing-multi-deduction — the entry count of the 营销中心 home page's multi-deduction list (read only)

  --raw                return the platform's whole answer (the only way to see rows, if there are any)
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: page ${PAGE}, page_size ${PAGE_SIZE} — the page's own (it only reads the total), fixed. The evidence is empty-only: the one answer seen had no list
at all. total 0 → rows [] and complete true, with a note (empty for this request; what the list holds is not established). A positive
total → rows null (the row list has never been seen, so none is guessed), complete false, and a note; use --raw for the platform's answer.
Units: none; only a count (total).
Empty: total 0 with no list, or an empty list, is an empty listing; a data that is not an object, a total that is not a count, or
rows beside total 0 is SCHEMA_MISMATCH.
Not verified: the row shape of a non-empty answer; what the list is called on the page; other pages and sizes; the HTTP form.
`;

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '营销多件扣减列表';
        const request = buildRequest({
            site, path: '/marketing/multi_deduction/v1/list_multi_deduction', method: 'POST',
            query: { _bid: MARKET_BID, from_platform: FROM_PLATFORM, appid: MARKET_APPID },
            body: { page: PAGE, page_size: PAGE_SIZE },
        });
        const json = await readJson(t, site, request, { what });
        const { total } = countedAnswer(json, what);
        return {
            result: {
                site: site.id, command: 'marketing-multi-deduction', request: { page: PAGE, pageSize: PAGE_SIZE },
                ...(opts.raw ? { total, response: json } : countedResult(total, EMPTY_NOTE)),
            },
        };
    } finally {
        t.close();
    }
}
