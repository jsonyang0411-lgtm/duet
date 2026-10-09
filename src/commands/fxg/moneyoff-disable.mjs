// `fxg moneyoff-disable`: 「设为失效」 ONE 满减 activity — the 满减 list row's own action. It ENDS the activity for good: the page offers no way to switch a 已失效 activity back on (its row
// then offers only 查看 / 复制). MODULE-MAP FX-09.
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's code reads;
// (3) real execution is NOT authorized by anything here — a marketing activity is one of the things CLAUDE.md says to agree item by item; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. Nothing of the write was captured on the wire; the list request it reads with was (an empty answer, 2026-09-28). Read in the local script store (kratos, 2026-09-29;
// moneyoff-common.mjs has the rest):
//   - async/8834.020b1220.js module 59922 (the 满减 list page): the row action 「设为失效」 is offered for 未开始 (1) and 进行中 (2) only, asks 「将活动设置失效? 确定将该活动设为失效？」 (okText
//     「失效」), then calls `(0,ie.HX)(activityId)` with the row's activity_id and, when the answer's `code` is 0, says 「设置活动失效成功」 and refreshes the list (a refusal shows the platform's msg);
//   - main.72679c3f.js module 84946 `HX`: `(0,c.v_)("/marketing/activity/v2/disable_product_activity", { activity_id })` — module 5358's POST helper (`ra.instance.post(url, data, config)`:
//     axios posts an object as JSON) with the page's `_bid`; the list's enum names the result 已失效 (activity_status 4).
// Requests: GET /marketing/activity/v1/query_full_discount_activity (the list, activity_status 0, page after page, 20 rows each, to find the row and its state), then
//   POST /marketing/activity/v2/disable_product_activity?_bid=ecom_market_shop&appid=1 with the JSON body { "activity_id": <the row's activity_id> }, then the list again (the read-back).
// The answer of the POST is read for its business code only (the page reads nothing else of it): the read-back decides. Not sent, unlike the page: its `_` / `s`, its X-Price-Warning-UUID
// header (a uuid made once per page load, which module 5358's request interceptors add to every request of both kratos axios instances) and the page SDK's signature (the module's marketing
// reads are answered without them; whether this write needs any of them is not known — a refusal comes back as the platform's words, FAILED, never retried).
// Request budget: one GET per list page, each list read stopping at the page that holds the activity or at the list's end; the list is read before the write, again right before the
// send when --from is given, and after it — at most 3 × --max-pages GETs (30 at the default 10, 150 at the most, 50) and the one POST.
//
// Not verified: everything of the write on the wire (path, body, answer), the row shape (no row was ever seen), how soon the list shows 已失效 (the page refreshes at once; a 处理中 (7) or the
// old state right after the write is reported as it is: ACCEPTED_UNVERIFIED, read it again later and do not re-send), whether an activity with orders in flight behaves differently.

import { usageError } from '../../errors.mjs';
import { positiveInt } from '../../args.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { MARKET_APPID, MARKET_BID } from './marketing-common.mjs';
import {
    DISABLED, DISABLE_FROM, DISABLE_PATH, FIND_PAGES, FIND_PAGES_MAX, STATUS_NAMES, activityRow, disableBody, disableRequest, findActivity, nameOrNull,
} from './moneyoff-common.mjs';

/** A row's state as text: the names this command's --from takes, or the number for a state it does not name. */
const STATE = Object.freeze({ 1: 'not-started', 2: 'active', 3: 'expired', 4: 'disabled', 7: 'processing' });
export const stateText = (row) => (Object.hasOwn(STATE, String(row.activity_status)) ? STATE[row.activity_status] : `(status ${row.activity_status})`);
/** What an activity the list does not show reads as. */
export const NOT_LISTED = '(not listed)';

export const options = {
    id: { type: 'string' }, from: { type: 'string' }, 'max-pages': { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg moneyoff-disable — 「设为失效」 one 满减 activity: ends it, CANNOT BE UNDONE here (WRITE: a preview unless --execute)

  --id <activity id>   the activity (digits; the activityId of \`fxg moneyoff-activities\`); ONE per run: the page's request names one activity
  --from <state>       (optional) the approved CURRENT state, not-started or active: if the activity reads another state when it is read — or again right before the
                       send — nothing is written (STATE_CONFLICT)
  --max-pages <n>      how many list pages (20 activities each) to read to find the activity, before and after the write (default ${FIND_PAGES}, at most ${FIND_PAGES_MAX})
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the 满减 list row's 「设为失效」 (after 「将活动设置失效? 确定将该活动设为失效？」): POST ${DISABLE_PATH} with the row's activity_id as JSON,
sent ONCE and never retried; the page transport is the way it was designed for, so --transport http is refused. It first finds the activity in the 满减 list
(GET /marketing/activity/v1/query_full_discount_activity, activity_status 0, page after page — \`fxg moneyoff-activities\`): an activity not found is not written; one
that already reads 已失效 is NO_CHANGE_NEEDED; the page offers 「设为失效」 only for 未开始 and 进行中, so 已结束, 处理中 or any other state is blocked and nothing is sent.
Afterwards the list is read again: VERIFIED_SUCCESS only when the activity reads 已失效 (activity_status 4). A 处理中 or the old state right after the write is
ACCEPTED_UNVERIFIED — read it again later; do not re-send. It CANNOT be undone: the page has no way to switch a 已失效 activity back on (its row then offers only
查看 / 复制), so restorable is false and \`restore\` stays empty; \`previous\` keeps what the activity read before.
Requests: one GET per list page, each read stopping at the page that holds the activity or at the list's end; the list is read before the write, again right
before the send when --from is given, and after it — at most 3 × --max-pages GETs (${3 * FIND_PAGES} at the default ${FIND_PAGES}, ${3 * FIND_PAGES_MAX} at ${FIND_PAGES_MAX}) and the one POST; an
identity check (--expect-shop-id) adds its own GET.
Outcomes: FAILED = the platform said no (its words are kept) or nothing was sent; STATE_CONFLICT = the approved state no longer holds.
Not sent, unlike the page's own request: its \`_\` / \`s\` parameters, its X-Price-Warning-UUID header (a uuid the page makes once per load and adds to every
marketing request) and the page SDK's signature (whether this write needs any of them is not known).
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the request is built from the page's
code, nothing of it was captured on the wire; the list it reads with was captured, empty); never executed for real. A marketing activity: agree the object first.
`;

/** The options as a plan needs them; every usage error is raised here, before a transport exists. */
export function readTarget(opts) {
    if (opts.id === undefined) throw usageError('--id <activity id> is required');
    const [activityId] = parseIdList(opts.id, { name: 'id', max: 1 });
    let from = null;
    if (opts.from !== undefined) {
        if (opts.from !== 'not-started' && opts.from !== 'active') throw usageError(`--from must be not-started or active, the states whose row offers 「设为失效」 (got ${JSON.stringify(String(opts.from)).slice(0, 40)})`);
        from = opts.from;
    }
    const maxPages = positiveInt(opts, 'max-pages', FIND_PAGES);
    if (maxPages > FIND_PAGES_MAX) throw usageError(`--max-pages must be at most ${FIND_PAGES_MAX}`);
    return { activityId, from, maxPages };
}

/** Why a row's state is not written over (null when it may be): the page offers 「设为失效」 for 未开始 and 进行中 only. */
export function blockReason(row) {
    if (DISABLE_FROM.includes(row.activity_status) || row.activity_status === DISABLED) return null;
    const name = nameOrNull(STATUS_NAMES, row.activity_status);
    return `the activity reads ${name === null ? `activity_status ${row.activity_status}` : `${name} (${row.activity_status})`}; the page offers 「设为失效」 only for 未开始 and 进行中`;
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { activityId, from, maxPages } = readTarget(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const found = await findActivity(t, site, activityId, { maxPages, what: '满减活动（写之前）' });
        const row = found.row;
        const lookup = { pages: found.pages, scanned: found.scanned, total: found.total, complete: found.complete };
        const reason = row === null ? null : blockReason(row);
        const plan = {
            id: activityId, current: row === null ? NOT_LISTED : stateText(row), desired: 'disabled',
            located: row !== null, noChange: row !== null && row.activity_status === DISABLED,
            ...(row === null ? { previewDetail: found.complete ? 'not in the 满减 list (the whole list was read); nothing would be sent for it' : `not found in the first ${found.pages} page(s) of the 满减 list (${found.scanned} of ${found.total} activities read; --max-pages reads more); nothing would be sent for it` } : {}),
            ...(reason === null ? {} : { blocked: reason }),
            approvedCurrent: from === null ? undefined : from,
            idInRequest: true,
            conflictCheck: async () => {
                const again = await findActivity(t, site, activityId, { maxPages, what: '满减活动（写之前再读一次）' });
                return again.row === null ? NOT_LISTED : stateText(again.row);
            },
        };
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'activity_id', endpointName: DISABLE_PATH, attempts: () => writeAttempts(t), maxTargets: 1, restorable: false,
            describeRequest: () => ({ method: 'POST', path: DISABLE_PATH, query: { _bid: MARKET_BID, appid: MARKET_APPID }, body: disableBody(row.activity_id) }),
            send: () => sendWrite(t, site, disableRequest(site, row.activity_id)),
            verify: async () => {
                const back = await findActivity(t, site, activityId, { maxPages, what: '满减活动（读回）' });
                return new Map([[activityId, back.row === null ? NOT_LISTED : stateText(back.row)]]);
            },
        });
        return finishWrite({
            site, command: 'moneyoff-disable', execute: opts.execute, run, ctx,
            extra: {
                ends: 'the 满减 activity (「设为失效」): it stops applying; the page offers no way to switch it back on',
                lookup,
                ...(row === null ? {} : { previous: activityRow(row) }),
                requestContentType: 'application/json (the page\'s own POST helper; the preview shows the body)',
                evidence: 'B: the request is built from the page\'s code and has not been compared with one captured on the wire; the platform has never been sent it; unlike the page\'s, it carries no `_` / `s`, no X-Price-Warning-UUID header and no page SDK signature',
                restoreNote: 'cannot be undone by this tool or on the page (a 已失效 activity offers only 查看 / 复制); a new activity would have to be created, which this tool does not do',
            },
        });
    } finally {
        t.close();
    }
}
