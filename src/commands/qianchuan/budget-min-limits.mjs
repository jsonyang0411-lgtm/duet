// `qianchuan budget-min-limits`: the platform's own minimum plan budgets for this advertiser account — the numbers the plan table checks a typed
// budget against (QC-14 helper, and the read side of QC-08). Read only.
//
// THE REQUEST (grade A: seen on the wire). The plan table app, the creation pages and the tool pages all send it when they load (50 requests
// in 19 captures: 17 pages and the home page of 2026-09-28, one capture of 2026-09-30; two or three requests a page load, each answered 200):
// GET /ad/api/creation/v1/ad/get-libra-min-budget-limit with nothing but the account's aavid in the query — 20 of the 50 also with gfversion
// (one with the page's own _fetch_start_ marker); the page's a_bogus & co are added by the page itself. This command sends aavid and gfversion,
// as the module's reads do (a form seen on the wire).
//
// THE ANSWER (grade A for the shape: 49 recorded answers; the body of one more was not recorded) — { status_code, message, data: { libraMinLimit:
// <whole number>, searchMinBudget: <whole number> } }. Both fields were present in every recorded answer, both JSON whole numbers. Checked: data is
// an object, both fields are present and are whole numbers of 0 or more; anything else is SCHEMA_MISMATCH (never "no limit").
//
// WHAT THE PAGE DOES WITH THEM (grade B: the plan table's own code; bundle store qianchuan, `qc/uni-pmc/static/js/`, read 2026-10-08):
//   - the wrapper (index~142.36946386.js @19614 `te`, exported as `JBv` of module 819440) reads
//     `{ libraMinLimit: Number(data.libraMinLimit) || 300, searchMinBudget: Number(data.searchMinBudget) || 100 }` and, when the request fails
//     or its status_code is not 0, `{ libraMinLimit: 300, searchMinBudget: 300 }` — so a 0 (or a missing value) is never used by the page:
//     it takes its own default instead;
//   - the plan table keeps them in its `minBudget` store (index~160.46a67148.js @52506: `minBudget` ← libraMinLimit, `searchMinBudget`
//     ← searchMinBudget, both 300 before the answer) and hands `searchMinBudget` to the 标准推广 batch budget dialog (a prop, default 300).
// UNITS: yuan, by the page's use only (the page's budget validators take yuan and default to 300 — the same 300 plan-budget.mjs cites as the
// smallest budget of a plan other than 放量); never compared with a number the page shows. "libra" is the platform's experiment system: the
// name says the limit may differ between accounts; nothing more is known. This command applies no default: it reports what the platform
// answered, and beside it what the page would use (`pageWouldUse`).
//
// Not seen: an answer with 0 or a missing field, a refusal. The HTTP form has not been sampled.

import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountGet, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';

export const PATH = '/ad/api/creation/v1/ad/get-libra-min-budget-limit';
/** What the page uses when a field is 0 or missing (its own `|| 300` and `|| 100`). */
export const PAGE_DEFAULTS = Object.freeze({ libraMinLimit: 300, searchMinBudget: 100 });

export const options = { ...ACCOUNT_OPTIONS, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan budget-min-limits — the platform's minimum plan budgets for this account (libraMinLimit, searchMinBudget; yuan) (read only)

${ACCOUNT_HELP}  --raw                add the platform's whole answer
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request every 千川 plan page sends when it loads: GET ${PATH} (seen on the wire, grade A; both fields were whole numbers in every
recorded answer). libraMinLimit is what the plan table keeps as its minimum plan budget ("minBudget"); searchMinBudget is what it hands to the
标准推广 batch budget dialog. Units are yuan by the page's own use (not compared with a number the page shows). The page never uses a 0: it
takes 300 (libraMinLimit) or 100 (searchMinBudget) instead — shown beside each value as pageWouldUse; this command applies no default. A
missing field or one that is not a whole number of 0 or more is SCHEMA_MISMATCH. The HTTP form has not been sampled.
`;

/** One field of the answer: a JSON whole number of 0 or more (the captured type); anything else is SCHEMA_MISMATCH. */
function limitOf(data, field, what) {
    const v = data[field];
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
        throw mismatch(what, `"${field}" is ${typeof v === 'number' ? `the number ${v}` : kindOf(v)}, not a whole number of 0 or more`);
    }
    return v;
}

/** The answer, checked against the contract above, with what the page would use for each value. */
export function limitsOf(json, what) {
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    const out = {};
    for (const field of ['libraMinLimit', 'searchMinBudget']) {
        const value = limitOf(data, field, what);
        out[field] = { yuan: value, pageWouldUse: value || PAGE_DEFAULTS[field] };
    }
    return out;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = '最低预算 get-libra-min-budget-limit';
        const json = await readJson(t, site, accountGet(site, account, PATH), { what });
        const limits = limitsOf(json, what);
        return {
            result: {
                site: site.id, command: 'budget-min-limits', ...limits,
                units: 'yuan, by the page\'s own use (not compared with the page display)',
                evidence: { request: 'A (50 requests in 19 page captures, 2026-09-28 and 2026-09-30)', answerShape: 'A (both fields whole numbers in all 49 recorded answers)', meaning: 'B (the plan table\'s code)' },
                ...(opts.raw ? { raw: json } : {}),
            },
        };
    } finally {
        t.close();
    }
}
