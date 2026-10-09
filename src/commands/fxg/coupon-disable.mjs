// `fxg coupon-disable`: 「作废」 ONE shop coupon — the 优惠券 list row's own action. The coupon stops being handed out; coupons buyers already claimed stay usable (the page's own words);
// the page has no way to switch a 已作废 coupon back on (its row then offers 查看 / 复制 / 数据). MODULE-MAP FX-10.
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's code reads;
// (3) real execution is NOT authorized by anything here — a marketing activity is one of the things CLAUDE.md says to agree item by item; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. Nothing of the list or the write was captured on the wire (coupon-common.mjs has the places in the page's code):
//   - the row action (async/4905.5850f4ad.js, the 优惠券 home page): 「作废」 is offered for 未生效 (1), 未开始 (13) and 生效中 (3); a row with disable_business_edit, or 处理中 (12), gets no
//     actions; a 惊喜券 (coupon_source 6) of support_type 4 offers only 查看; a 生效中 coupon with an apply_record carries the page's 「该优惠券已参与平台活动，无法作废」. The action asks
//     「确定作废优惠券吗？ 活动作废后，将停止发放该券，已领取的券可继续使用」, posts `EY(coupon_meta_id, { action: 1 })` (1 is DISABLE of the page's enum), and after a clean answer WAITS ONE
//     SECOND and reloads the list (「作废成功」);
//   - the service (main.72679c3f.js module 51438 `EY`): `v_("/marketing/coupons/v1/shopcoupons/" + id, body, { statusKey: "code", … })` — module 5358's POST helper (axios posts an object as
//     JSON) with the page's `_bid`; for a 作废 it adds `retry: 2` on a timeout message: THE PAGE RETRIES it, this tool sends it ONCE.
// Requests: GET /marketing/coupons/v1/list?templateIds=<id>&… (the page's own 优惠券ID search: the coupon's row and state), then POST /marketing/coupons/v1/shopcoupons/<id>?_bid=ecom_market_shop
//   &appid=1 with the JSON body { "action": 1 }, then the same list request again — and, when it still shows the old state, once more after 1.5 s (the page waits a second before it reloads; only
//   reads are repeated, the write never is, and a refused write is not waited for).
// The answer of the POST is read for its business code only: the read-back decides. Not sent, unlike the page: its `_` / `s`, its X-Price-Warning-UUID header (a uuid made once per page
// load, which module 5358's request interceptors add to every request) and the page SDK's signature.
// Request budget: at most 4 GETs of the search (before the write, again right before the send when --from is given, once or twice after it) and the one POST.
//
// Not verified: everything on the wire (the list, the templateIds filter, the write, their answers), how soon the list shows 已作废, what happens to a coupon that is in a platform activity.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { MARKET_APPID, MARKET_BID } from './marketing-common.mjs';
import { ABOLISHED, DISABLE_FROM, STATUS_NAMES, SURPRISE_SOURCE, couponRow, disableBody, disableRequest, findCoupon, nameOrNull, onePath } from './coupon-common.mjs';

const STATE = Object.freeze({ 1: 'unapplied', 2: 'abolished', 3: 'active', 4: 'expired', 12: 'creating', 13: 'not-started' });
export const stateText = (row) => (Object.hasOwn(STATE, String(row.status)) ? STATE[row.status] : `(status ${row.status})`);
export const NOT_LISTED = '(not listed)';
/** How long the read-back waits before its second read when the first still shows the old state (the page waits 1000 ms before it reloads its list). */
export const WAIT_MS = 1500;
const FROM = Object.freeze(['unapplied', 'not-started', 'active']);

export const options = { id: { type: 'string' }, from: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg coupon-disable — 「作废」 one shop coupon: it stops being handed out, CANNOT BE UNDONE here (WRITE: a preview unless --execute)

  --id <coupon id>     the coupon (digits; the couponId of \`fxg coupons\`); ONE per run
  --from <state>       (optional) the approved CURRENT state, ${FROM.join(', ')}: if the coupon reads another state when it is read — or again right before the send —
                       nothing is written (STATE_CONFLICT)
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the 优惠券 list row's 「作废」 (after 「确定作废优惠券吗？ 活动作废后，将停止发放该券，已领取的券可继续使用」): POST /marketing/coupons/v1/shopcoupons/<id>
with { action: 1 } (1 is the page's DISABLE), sent ONCE and never retried (the page itself retries it on a timeout; this tool does not); the page transport is the
way it was designed for, so --transport http is refused. Coupons buyers have already claimed stay usable — the page's own words; nothing is sent to buyers.
A coupon with 自动续期 that the platform has already renewed (previous.autoRenew with renewStatus 2 or 4): 「作废」 does not carry over to the renewal coupon —
the page's own words (「对该券作废、修改、开关自动续期，不会同步到续期券上」); that coupon has its own id and is not touched here.
It first reads the coupon's row with the page's own 优惠券ID search (GET /marketing/coupons/v1/list with templateIds — \`fxg coupons --id\`): a coupon the search does
not list is not written (when the answer says the list covers only the latest 10000 coupons — exceed, lookup.exceed — the detail says an older coupon is not found
by the search); one that reads 已作废 is NO_CHANGE_NEEDED; the page offers 「作废」 only for 未生效, 未开始 and 生效中, so 已过期, 创建中 or any other state is
blocked — and so is a row the page gives no actions (disable_business_edit), a 惊喜券 that offers only 查看, and a coupon the page marks
「该优惠券已参与平台活动，无法作废」. An answer to the search that lists another coupon is SCHEMA_MISMATCH (the filter may not have been honoured): nothing is written.
Afterwards the same search is read again — and once more after ${WAIT_MS / 1000} s when it still shows the old state (only reads are repeated): VERIFIED_SUCCESS
only when the coupon reads 已作废 (status 2); the old state after that is ACCEPTED_UNVERIFIED — read it again later; do not re-send. It CANNOT be undone (a
已作废 row offers 查看 / 复制 / 数据), so restorable is false and \`restore\` stays empty; \`previous\` keeps what the coupon read before.
Requests: at most 4 GETs of the 优惠券ID search (before the write, again right before the send when --from is given, once or twice after it) and the one POST;
an identity check (--expect-shop-id) adds its own GET.
Outcomes: FAILED = the platform said no (its words are kept) or nothing was sent; STATE_CONFLICT = the approved state no longer holds.
Not sent, unlike the page's own request: its \`_\` / \`s\` parameters, its X-Price-Warning-UUID header (a uuid the page makes once per load and adds to every
marketing request) and the page SDK's signature (whether this write needs any of them is not known).
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the search and the write are built from the
page's code; nothing of either was captured on the wire); never executed for real. A marketing activity: agree the object first.
`;

/** The options as a plan needs them; every usage error is raised here, before a transport exists. */
export function readTarget(opts) {
    if (opts.id === undefined) throw usageError('--id <coupon id> is required');
    const [couponId] = parseIdList(opts.id, { name: 'id', max: 1 });
    let from = null;
    if (opts.from !== undefined) {
        if (!FROM.includes(opts.from)) throw usageError(`--from must be one of ${FROM.join(', ')}, the states whose row offers 「作废」 (got ${JSON.stringify(String(opts.from)).slice(0, 40)})`);
        from = opts.from;
    }
    return { couponId, from };
}

/** Why the coupon is not written (null when it may be): what the page itself does not offer, in its own words where it has them. */
export function blockReason(row) {
    if (row.status === ABOLISHED) return null;
    if (row.disable_business_edit === true) return 'the row is marked disable_business_edit: the page gives it no actions';
    if (row.status === 12) return 'the coupon reads 创建中 (12): the page gives it no actions';
    if (!DISABLE_FROM.includes(row.status)) {
        const name = nameOrNull(STATUS_NAMES, row.status);
        return `the coupon reads ${name === null ? `status ${row.status}` : `${name} (${row.status})`}; the page offers 「作废」 only for 未生效, 未开始 and 生效中`;
    }
    if (row.coupon_source === SURPRISE_SOURCE && row.support_type === 4) return 'a 惊喜券 of support_type 4: the page offers only 查看 for it';
    if (row.status === 3 && Array.isArray(row.apply_record) && row.apply_record.length > 0) return 'the page says 「该优惠券已参与平台活动，无法作废」 for it (it has an apply_record)';
    return null;
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { couponId, from } = readTarget(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const pause = ctx.sleep ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
        const found = await findCoupon(t, site, couponId, { what: '优惠券（写之前）' });
        const row = found.row;
        const reason = row === null ? null : blockReason(row);
        const current = row === null ? NOT_LISTED : stateText(row);
        const stateNow = async (what) => {
            const back = await findCoupon(t, site, couponId, { what });
            return back.row === null ? NOT_LISTED : stateText(back.row);
        };
        const older = found.exceed === true ? ' (the answer says the list covers only the latest 10000 coupons — exceed —, so an older coupon is not found by the search)' : '';
        const plan = {
            id: couponId, current, desired: 'abolished', located: row !== null, noChange: row !== null && row.status === ABOLISHED,
            ...(row === null ? { previewDetail: `the 优惠券ID search does not list this coupon${older}; nothing would be sent for it` } : {}),
            ...(reason === null ? {} : { blocked: reason }),
            approvedCurrent: from === null ? undefined : from,
            idInRequest: true,
            conflictCheck: () => stateNow('优惠券（写之前再读一次）'),
        };
        let refused = false;
        const readBack = { reads: 0, waitedMs: 0 };
        const path = onePath(couponId);
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'coupon_meta_id', endpointName: '/marketing/coupons/v1/shopcoupons/<id>', attempts: () => writeAttempts(t), maxTargets: 1, restorable: false,
            describeRequest: () => ({ method: 'POST', path, query: { _bid: MARKET_BID, appid: MARKET_APPID }, body: disableBody() }),
            send: async () => {
                try {
                    return await sendWrite(t, site, disableRequest(site, couponId));
                } catch (err) {
                    refused = err?.kind === 'refused';
                    throw err;
                }
            },
            verify: async () => {
                let state = await stateNow('优惠券（读回）');
                readBack.reads += 1;
                if (!refused && state === current) {
                    await pause(WAIT_MS);
                    readBack.waitedMs += WAIT_MS;
                    state = await stateNow('优惠券（读回，再读一次）');
                    readBack.reads += 1;
                }
                return new Map([[couponId, state]]);
            },
        });
        return finishWrite({
            site, command: 'coupon-disable', execute: opts.execute, run, ctx,
            extra: {
                ends: 'the coupon (「作废」): it stops being handed out; coupons buyers already claimed stay usable (the page\'s words); a 已作废 coupon offers no way to switch it back on; a renewal coupon the platform already made from it (自动续期) is not affected (the page\'s words)',
                lookup: { search: 'templateIds', exceed: found.exceed },
                ...(run.executed && readBack.reads > 0 ? { readBack } : {}),
                ...(row === null ? {} : { previous: couponRow(row) }),
                requestContentType: 'application/json (the page\'s own POST helper; the preview shows the body)',
                evidence: 'B: the request is built from the page\'s code and has not been compared with one captured on the wire; the platform has never been sent it; unlike the page\'s, it carries no `_` / `s`, no X-Price-Warning-UUID header and no page SDK signature',
                restoreNote: 'cannot be undone by this tool or on the page (a 已作废 row offers 查看 / 复制 / 数据); a new coupon would have to be created, which this tool does not do',
            },
        });
    } finally {
        t.close();
    }
}
