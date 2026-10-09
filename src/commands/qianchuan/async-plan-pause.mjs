// `qianchuan async-plan-pause` (WRITE: a preview unless --execute): PAUSE MORE THAN TEN 全域推广 plans at once, the way the plan table's batch bar does it for a large selection — as ONE
// asynchronous task (QC-18). A pause is a pause: nothing here deletes a plan (async-plan-delete is another operation) and plans are not started (that is plan-switch, ten at a time).
//
// AVAILABILITY (four levels, kept apart): (1) registered and previewable — options, help and the preview work; (2) the execution path is implemented and verified OFFLINE against a fake
// platform that answers only in the shapes the page's code reads; (3) real execution is NOT authorized by this code; (4) it has NEVER been really executed, and no answer of the
// async endpoint was ever captured. EVIDENCE GRADE B: the request is built from the plan table's own front-end code (async-common.mjs header cites it); grade C for what the platform
// does with the task afterwards (no answer of the endpoint or of get-task-by-ids was ever seen).
//
// THE REQUEST: with more than ten plans the batch bar (uni-pmc index~141.620e630c.js @62122-62712, `p` → `c`) sends
//   POST /ad/ecom/marketing/api/v1/promotion/batch_update_ad_opt_status?aavid&gfversion      { forceAsync: true, adsData: [{ adId, isPause: true }, …] }
// and reads `data.taskId` from the answer; a task id other than "0" is what it hands to its task notice. The request layer is the plan table's (plan-common.mjs: the account in the
// QUERY only; the request layer's signature headers are sent). THIS COMMAND SENDS THAT AND NOTHING ELSE: at most 50 plans, more than ten (the page's own line between the synchronous batch,
// which plan-switch copies, and this task) — a run whose plans, after the blocked and the already-paused ones are left out, are ten or fewer sends nothing (STATE_CONFLICT) and
// says to use plan-switch. The page's own answer reading is `taskId`; the per-plan result is NOT in the answer — the rest of `data` is still read (errorCount / errorDetails / list, async-common.mjs
// parseAsyncSubmit), so an error the platform reports is never read as "no reported error".
//
// STATE and READ-BACK: each plan's detail (plan-state.mjs, the request `campaign-detail` sends) before and after. A plan already off needs nothing; a plan in a state this tool cannot classify,
// one that reads as deleted, and one whose switch the platform LOCKS are blocked (FAILED, nothing sent; the others are sent), exactly as plan-switch blocks them. After the write the plans
// are read once: those that read off are VERIFIED (acknowledged by a task id and read back), those that still read on are ACCEPTED_UNVERIFIED — the task may not have reached them yet, or failed
// for them: `qianchuan async-task-status --id <taskId>` says whether the task is done and how many plans it counted, and this command's preview (or campaign-detail) says which plans changed.
// An answer without a task id (which the page reads as "not submitted") leaves every plan INDETERMINATE; a read-back that then shows a plan off is OBSERVED_DESIRED_STATE, never a success.
// PREVIEW = RUN: the count rule above is applied in a preview too — with ten or fewer plans left, a preview describes NO request (each plan says why, in the run's own words) instead of one
// that no run would send.
// RESTORE: the way back from a pause is a start (--to on of plan-switch, at most ten plans per run; the platform's pre-check and the start's effects on other plans apply): not a clean undo.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import {
    ASYNC_PATHS, MAX_ASYNC_PLANS, SYNC_LIMIT, asyncAvailability, asyncFollowUp, asyncSubmitBody, parseAsyncSubmit, previewCountRule, tooFewReason,
} from './async-common.mjs';
import {
    ID_HINT, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts,
} from './plan-common.mjs';
import { PAUSE_RESTORE_NOTE, blockReasons, platformEffects, unsoundReasons } from './plan-switch.mjs';
import { COMMAND_UNRUN } from './overall-table.mjs';
import { addSceneNotes, readPlanState } from './plan-state.mjs';
import { SDK_HELP, checkOutOption, readSdkProtection } from './report-common.mjs';

/** What the notes say of a 商品乘方 plan (plan-state.mjs sceneNotes): the asynchronous branch of the batch bar the 乘方 table runs too, and that this command has not met such a plan (overall-table.mjs COMMAND_UNRUN). */
const SCENE_ENTRY = 'the asynchronous task for more than ten plans has a page entry in both builds of the 乘方 table: the Vue table\'s batch bar (uni-pmc index~34.8bde2756.js @35977 `e6`) runs the same helper as the 全域 table\'s '
    + '(index~141.620e630c.js @61722, `p` @62712 → `c` @62300), and the React table\'s batch bar (overall-prom/page.eec1419495.js `iC` @103612) calls `iI` @103241 for more than ten rows, which posts '
    + `{ forceAsync: true, adsData } to the same two endpoints — the body this command sends; ${COMMAND_UNRUN}`;

/** Fields a pause must leave alone (a change is CHANGED_WITH_SIDE_EFFECT), and fields whose change is the expected effect — plan-switch's own lists. */
const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'smartBidType', 'ecpRoi2Goal'];
const EXPECT_FIELDS = ['adDeliveryType', 'adDeliveryName', 'modifyTime'];

/** The sentence a batch that is too small for this task is refused with — by a run (preSendCheck) and by a preview, the same words. */
const tooFew = (count) => tooFewReason(count, { verb: 'pause', left: 'the blocked and the already-paused ones', alternative: 'qianchuan plan-switch --to off' });

export const options = {
    id: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan async-plan-pause — PAUSE more than ${SYNC_LIMIT} plans at once, as one asynchronous task (WRITE: a preview unless --execute)

  --id <id>[,<id>…]    the plans' ids (digits; more than ${SYNC_LIMIT} and at most ${MAX_ASYNC_PLANS} per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --from on|off        (optional) the switch the plans are approved to be at NOW: a plan that no longer reads it is not written
${AGREEMENT_HELP.replace('"to": …', '"to": "off"')}${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the batch bar's 暂停 of the 全域推广 plan table when MORE THAN ${SYNC_LIMIT} plans are selected — the page then submits an asynchronous task instead of the synchronous
batch. This is a pause; a plan is NOT deleted (qianchuan async-plan-delete) and not started (qianchuan plan-switch --to on, ${SYNC_LIMIT} plans per run). One request per run:
POST /ad/ecom/marketing/api/v1/promotion/batch_update_ad_opt_status { forceAsync: true, adsData: [{ adId, isPause: true }, …] }; the platform answers one task id
(data.taskId) for the whole batch, not a result per plan. With ${SYNC_LIMIT} plans or fewer (after the blocked and the already-paused ones are left out) nothing is sent: use plan-switch —
a preview applies the same rule: it then describes no request and every plan says why.
${SCOPE_HELP}A plan's state is read with the request qianchuan campaign-detail sends; a plan in a state this tool cannot classify, a deleted plan and a plan whose switch the platform locks are
BLOCKED (FAILED, nothing sent), the others go; a plan already off is NO_CHANGE_NEEDED. Afterwards the plans are read once: those that read off are VERIFIED, those that still read on are
ACCEPTED_UNVERIFIED (the task may still be running or failed for them): qianchuan async-task-status --id <taskId> polls the task, and the plans' own state says which changed. An answer that
names no task leaves every plan INDETERMINATE. ${asyncAvailability('grade B (the plan table\'s own code: the batch bar\'s asynchronous branch, uni-pmc index~141 @62122-62712)')}${SDK_HELP}${OUTCOMES_HELP}${RESTORE_HELP}The way back from a PAUSE is a START (plan-switch --to on, at most ${SYNC_LIMIT} plans per run):
a start is not a clean undo (the platform's pre-check, and its effects on other plans).
`;

/** The targets of this run: [{ id, from }] from the flags or the agreement; every problem is a usage error (nothing is made yet). */
export function targetsOf(opts) {
    let targets;
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--from, not both');
        const agreed = readAgreement(opts.agreement, { max: MAX_ASYNC_PLANS });
        for (const t of agreed) {
            if (t.to !== 'off') throw usageError(`agreement target ${t.id}: "to" must be "off" (this command pauses; a start is qianchuan plan-switch)`);
            if (t.from !== null && t.from !== 'on' && t.from !== 'off') throw usageError(`agreement target ${t.id}: "from" must be "on" or "off"`);
        }
        targets = agreed.map((t) => ({ id: t.id, from: t.from }));
    } else {
        if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
        if (opts.from !== undefined && opts.from !== 'on' && opts.from !== 'off') throw usageError(`--from must be on or off (got "${String(opts.from).slice(0, 40)}")`);
        targets = parseIdList(opts.id, { name: 'id', max: MAX_ASYNC_PLANS }).map((id) => ({ id, from: opts.from ?? null }));
    }
    if (targets.length <= SYNC_LIMIT) {
        throw usageError(`${targets.length} plan(s): the plan table's batch bar submits an asynchronous task only for MORE THAN ${SYNC_LIMIT} plans; up to ${SYNC_LIMIT} are the synchronous batch — use qianchuan plan-switch --to off`);
    }
    return targets;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const targets = targetsOf(opts);
    checkOutOption(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanWriteContext(t, opts);
        const sdk = await readSdkProtection(t, 'POST', ASYNC_PATHS.optStatus);
        const states = await mapLimit(targets, (target) => readPlanState(t, account, target.id));
        const planned = targets.map((target, i) => {
            const state = states[i];
            const noChange = unsoundReasons(state).length === 0 && state.switch === 'off';
            const blocked = noChange ? [] : blockReasons(state, 'off');
            return {
                id: target.id, current: state.switch, desired: 'off', noChange,
                ...(blocked.length ? { blocked } : {}),
                approvedCurrent: target.from ?? undefined,
                conflictCheck: async () => (await readPlanState(t, account, target.id)).switch,
                watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, state[f]])),
            };
        });
        // A preview applies the run's own count rule (preSendCheck below): with ten or fewer plans left it describes no request, as a run sends none.
        const { plans, note: countNote } = previewCountRule(planned, { execute: opts.execute, reasonOf: tooFew });
        let described = 0;
        const request = (accepted) => {
            described = accepted.length;
            const { path, body } = asyncSubmitBody(accepted.map((p) => p.id), 'pause');
            return planWriteParts(account, path, body);
        };
        let taskId = null;
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'id', endpointName: 'batch_update_ad_opt_status',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            // The page's own line: the asynchronous task is for MORE THAN ten plans. Fewer left after the blocked and the paused are left out: nothing is sent.
            preSendCheck: async (accepted) => (accepted.length > SYNC_LIMIT ? null : { reason: tooFew(accepted.length) }),
            send: (accepted) => sendWrite(t, site, buildPlanWrite(request(accepted))),
            parse: (data, parseOptions) => parseAsyncSubmit(data, parseOptions, (id) => { taskId = id; }),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await readPlanState(t, account, p.id)])),
            readValue: (row) => row.switch,
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: true, maxTargets: MAX_ASYNC_PLANS,
        });
        if (outcome.restore.length > 0) outcome.notes = [...(outcome.notes ?? []), PAUSE_RESTORE_NOTE];
        if (countNote !== null) outcome.notes = [...(outcome.notes ?? []), countNote];
        addSceneNotes(outcome, states, SCENE_ENTRY);
        return finishWrite({
            site, command: 'async-plan-pause', execute: opts.execute, run: outcome, ctx,
            extra: {
                to: 'off', endpoint: ASYNC_PATHS.optStatus, sdk,
                evidence: described > 0 ? { grade: 'B', request: 'the plan table\'s batch bar, asynchronous branch (uni-pmc index~141 @62122-62712)', seenOnTheWire: false, answer: 'grade C: no answer of this endpoint was ever seen' } : null,
                ...(taskId === null ? {} : { task: asyncFollowUp(taskId) }),
                platformEffects: platformEffects('off'),
                state: states.map((s) => ({ id: s.id, switch: s.switch, adOptType: s.adOptType, marGoal: s.marGoal, name: s.name, delivery: s.adDeliveryName, deleted: s.deleted, adlabScene: s.adlabScene, scene: s.scene })),
            },
        });
    } finally {
        t.close();
    }
}
