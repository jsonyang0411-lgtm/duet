// `fxg limitsales-disable`: 「作废」 ONE 单品直降 / 限时限量购 activity — the list row's own action. It ENDS the activity for good: a 已失效 row offers 查看 / 复制 / 数据 / 删除, nothing that
// switches it back on. MODULE-MAP FX-11.
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's code reads;
// (3) real execution is NOT authorized by anything here — a marketing activity is one of the things CLAUDE.md says to agree item by item; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. Nothing of the list or the write was captured on the wire (limitsales-common.mjs has the places in the page's code):
//   - the row action (async/9949.5bb60e68.js module 73886): 「作废」 is offered for 未开始 (1) and 进行中 (2); it asks 「确定失效活动? 失效活动将影响商品曝光，您确定失效活动吗？」 and calls
//     the service's `CV(id, 2)` — 2 is the page's INVALID — where id is the row's merchant_activity_id (a NEW activity; a legacy row, whose merchant_activity_id is "", goes through
//     another, older endpoint with its campaign_id, which this command does not send); after a clean answer the page waits ONE SECOND and reloads the list (「该活动已失效」);
//   - the service (main.72679c3f.js module 90424 `CV`): `kB.SetFlashStatus({ activity_id, status }, { statusKey: "code", retry: 2, … })` — POST /marketing/promotion/v1/setFlashStatus
//     with the JSON body { activity_id, status } on the instance that adds `_bid` and `from_platform=pc`. THE PAGE RETRIES it (twice, on a timeout message); this tool sends it ONCE.
// Requests: GET /marketing/promotion/v1/listFlashWithTimeLimit (every status, page after page, 20 rows each, to find the row and its state), then POST
//   /marketing/promotion/v1/setFlashStatus?_bid=ecom_market_shop&from_platform=pc&appid=1 with { "activity_id": <the row's merchant_activity_id>, "status": 2 } — the row's own value, of the
//   type the list gave it (text stays text, a number stays a number), as the page's row action passes it on — then the list again — and, when the list still shows the old state or 失效中
//   (40), once more after 1.5 s (the page itself waits a second before it reloads; this only reads, the write is never repeated, and a refused write is not waited for).
// The answer of the POST is read for its business code only (the page reads nothing else of it): the read-back decides. Not sent, unlike the page: its `_` / `s`, its X-Price-Warning-UUID
// header (a uuid made once per page load; module 5358's interceptors, installed on the API client's instance too, add it to every request) and the page SDK's signature.
// Request budget: one GET per list page, each list read stopping at the page that holds the activity or at the list's end; the list is read before the write, again right before the
// send when --from is given, and after it (twice when it waits) — at most 4 × --max-pages GETs (40 at the default 10, 200 at the most, 50) and the one POST.
//
// Not verified: everything on the wire (the list, the write, their answers), how soon the list shows 已失效, whether 失效中 (40) always comes first, whether an activity with live orders
// behaves differently.

import { usageError } from '../../errors.mjs';
import { positiveInt } from '../../args.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { FROM_PLATFORM, MARKET_APPID, MARKET_BID } from './marketing-common.mjs';
import {
    DISABLED, DISABLE_FROM, FIND_PAGES, FIND_PAGES_MAX, INVALIDATING, STATUS_NAMES, STATUS_PATH, activityIdOf, activityRow, disableBody, disableRequest, findActivity, nameOrNull,
} from './limitsales-common.mjs';

/** A row's state as text: the names this command's --from takes, or the number for a state it does not name. */
const STATE = Object.freeze({
    0: 'unknown', 1: 'not-started', 2: 'active', 3: 'disabled', 4: 'expired', 5: 'deleted', 6: 'processing', 7: 'failed', 8: 'partially-failed', 40: 'invalidating',
});
export const stateText = (row) => (Object.hasOwn(STATE, String(row.campaign_status)) ? STATE[row.campaign_status] : `(status ${row.campaign_status})`);
export const NOT_LISTED = '(not listed)';
/** How long the read-back waits before its second read when the first still shows the old state (the page waits 1000 ms before it reloads its list). */
export const WAIT_MS = 1500;

export const options = {
    id: { type: 'string' }, from: { type: 'string' }, 'max-pages': { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg limitsales-disable — 「作废」 one 单品直降 / 限时限量购 activity: ends it, CANNOT BE UNDONE here (WRITE: a preview unless --execute)

  --id <activity id>   the activity (digits): its activityId in \`fxg limitsales-activities\` (merchant_activity_id); ONE per run
  --from <state>       (optional) the approved CURRENT state, not-started or active: if the activity reads another state when it is read — or again right before the
                       send — nothing is written (STATE_CONFLICT)
  --max-pages <n>      how many list pages (20 activities each) to read to find the activity, before and after the write (default ${FIND_PAGES}, at most ${FIND_PAGES_MAX})
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the 限时限量购 list row's 「作废」 (after 「确定失效活动? 失效活动将影响商品曝光，您确定失效活动吗？」): POST ${STATUS_PATH} with
{ activity_id, status: 2 } (2 is the page's INVALID; activity_id is the row's own merchant_activity_id, text or number as the list gives it), sent ONCE and
never retried (the page itself retries it on a timeout; this tool does not); the page transport
is the way it was designed for, so --transport http is refused. It first finds the activity in the list (GET /marketing/promotion/v1/listFlashWithTimeLimit, every
status, page after page — \`fxg limitsales-activities\`): an activity not found is not written; one that reads 已失效 is NO_CHANGE_NEEDED; the page offers 「作废」 only
for 未开始 and 进行中, so 已结束, 处理中, 失效中 (40: already being invalidated) or any other state is blocked and nothing is sent. A LEGACY activity (no
merchant_activity_id) is blocked too: the page invalidates it through an older endpoint with its campaign id, which this command does not send; and a campaign id
given for a new activity is blocked (previous.activityId is the id to give).
Afterwards the list is read again — and once more after ${WAIT_MS / 1000} s when it still shows the old state or 失效中 (the page waits a second before it reloads; only
reads are repeated, the write never is): VERIFIED_SUCCESS only when the activity reads 已失效 (campaign_status 3). 失效中 or the old state after that is
ACCEPTED_UNVERIFIED — read it again later; do not re-send. It CANNOT be undone (a 已失效 row offers no way back), so restorable is false and \`restore\` stays
empty; \`previous\` keeps what the activity read before.
Requests: one GET per list page, each read stopping at the page that holds the activity or at the list's end; the list is read before the write, again right
before the send when --from is given, and after it (twice when it waits) — at most 4 × --max-pages GETs (${4 * FIND_PAGES} at the default ${FIND_PAGES}, ${4 * FIND_PAGES_MAX} at ${FIND_PAGES_MAX})
and the one POST; an identity check (--expect-shop-id) adds its own GET.
Outcomes: FAILED = the platform said no (its words are kept) or nothing was sent; STATE_CONFLICT = the approved state no longer holds.
Not sent, unlike the page's own request: its \`_\` / \`s\` parameters, its X-Price-Warning-UUID header (a uuid the page makes once per load and adds to every
marketing request) and the page SDK's signature (whether this write needs any of them is not known).
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the list and the write are built from the
page's code; nothing of either was captured on the wire); never executed for real. A marketing activity: agree the object first.
`;

/** The options as a plan needs them; every usage error is raised here, before a transport exists. */
export function readTarget(opts) {
    if (opts.id === undefined) throw usageError('--id <activity id> is required');
    const [activityId] = parseIdList(opts.id, { name: 'id', max: 1 });
    let from = null;
    if (opts.from !== undefined) {
        if (opts.from !== 'not-started' && opts.from !== 'active') throw usageError(`--from must be not-started or active, the states whose row offers 「作废」 (got ${JSON.stringify(String(opts.from)).slice(0, 40)})`);
        from = opts.from;
    }
    const maxPages = positiveInt(opts, 'max-pages', FIND_PAGES);
    if (maxPages > FIND_PAGES_MAX) throw usageError(`--max-pages must be at most ${FIND_PAGES_MAX}`);
    return { activityId, from, maxPages };
}

/** Why the row found for the id is not written (null when it may be). */
export function blockReason(row, byCampaign) {
    if (byCampaign) {
        const own = activityIdOf(row);
        return own === null
            ? 'a legacy activity (no merchant_activity_id): the page invalidates it through an older endpoint with its campaign id (/shop/promotion/setFlashStatus), which this command does not send'
            : 'this is the campaign id of an activity whose own activity id is another number (previous.activityId); the page\'s 「作废」 names the activity by its activity id: give that as --id';
    }
    if (DISABLE_FROM.includes(row.campaign_status) || row.campaign_status === DISABLED) return null;
    const name = nameOrNull(STATUS_NAMES, row.campaign_status);
    const state = name === null ? `campaign_status ${row.campaign_status}` : `${name} (${row.campaign_status})`;
    return row.campaign_status === INVALIDATING
        ? `the activity reads ${state}: the platform is already invalidating it`
        : `the activity reads ${state}; the page offers 「作废」 only for 未开始 and 进行中`;
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { activityId, from, maxPages } = readTarget(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const pause = ctx.sleep ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
        const found = await findActivity(t, site, activityId, { maxPages, what: '限时限量购活动（写之前）' });
        const row = found.row;
        const lookup = { pages: found.pages, scanned: found.scanned, total: found.total, complete: found.complete };
        const reason = row === null ? null : blockReason(row, found.byCampaign);
        const current = row === null ? NOT_LISTED : stateText(row);
        const stateNow = async (what) => {
            const back = await findActivity(t, site, activityId, { maxPages, what });
            return back.row === null || back.byCampaign ? NOT_LISTED : stateText(back.row);
        };
        const plan = {
            id: activityId, current, desired: 'disabled',
            located: row !== null, noChange: row !== null && !found.byCampaign && row.campaign_status === DISABLED,
            ...(row === null ? { previewDetail: found.complete ? 'not in the 限时限量购 list (the whole list was read); nothing would be sent for it' : `not found in the first ${found.pages} page(s) of the 限时限量购 list (${found.scanned}${found.total === null ? '' : ` of ${found.total}`} activities read; --max-pages reads more); nothing would be sent for it` } : {}),
            ...(reason === null ? {} : { blocked: reason }),
            approvedCurrent: from === null ? undefined : from,
            idInRequest: true,
            conflictCheck: () => stateNow('限时限量购活动（写之前再读一次）'),
        };
        let refused = false;
        const readBack = { reads: 0, waitedMs: 0 };
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'activity_id', endpointName: STATUS_PATH, attempts: () => writeAttempts(t), maxTargets: 1, restorable: false,
            // only called for the row found by its activity id (located, not blocked): its merchant_activity_id IS that id, in the type the list gave it
            describeRequest: () => ({ method: 'POST', path: STATUS_PATH, query: { _bid: MARKET_BID, from_platform: FROM_PLATFORM, appid: MARKET_APPID }, body: disableBody(row.merchant_activity_id) }),
            send: async () => {
                try {
                    return await sendWrite(t, site, disableRequest(site, row.merchant_activity_id));
                } catch (err) {
                    refused = err?.kind === 'refused';
                    throw err;
                }
            },
            verify: async () => {
                let state = await stateNow('限时限量购活动（读回）');
                readBack.reads += 1;
                if (!refused && (state === current || state === 'invalidating')) {
                    await pause(WAIT_MS);
                    readBack.waitedMs += WAIT_MS;
                    state = await stateNow('限时限量购活动（读回，再读一次）');
                    readBack.reads += 1;
                }
                return new Map([[activityId, state]]);
            },
        });
        return finishWrite({
            site, command: 'limitsales-disable', execute: opts.execute, run, ctx,
            extra: {
                ends: 'the 单品直降 / 限时限量购 activity (「作废」, the page\'s INVALID state 2): it stops applying; a 已失效 row offers no way to switch it back on',
                lookup,
                ...(run.executed && readBack.reads > 0 ? { readBack } : {}),
                ...(row === null ? {} : { previous: activityRow(row) }),
                requestContentType: 'application/json (the page\'s own API client; the preview shows the body)',
                evidence: 'B: the request is built from the page\'s code and has not been compared with one captured on the wire; the platform has never been sent it; unlike the page\'s, it carries no `_` / `s`, no X-Price-Warning-UUID header and no page SDK signature',
                restoreNote: 'cannot be undone by this tool or on the page (a 已失效 row offers 查看 / 复制 / 数据 / 删除); a new activity would have to be created, which this tool does not do',
            },
        });
    } finally {
        t.close();
    }
}
