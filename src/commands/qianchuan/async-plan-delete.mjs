// `qianchuan async-plan-delete` (WRITE: a preview unless --execute): DELETE MORE THAN TEN 全域推广 plans at once, the way the plan table's batch bar does it for a large selection — as ONE
// asynchronous task (QC-18). A delete is a delete: it is not a pause (async-plan-pause / plan-switch --to off) and it CANNOT BE UNDONE.
//
// AVAILABILITY (four levels, kept apart): (1) registered and previewable — options, help and the preview work; (2) the execution path is implemented and verified OFFLINE against a fake
// platform that answers only in the shapes the page's code reads; (3) real execution is NOT authorized by this code; (4) it has NEVER been really executed, and no answer of the async
// endpoint was ever captured. EVIDENCE GRADE B: the request is built from the plan table's own front-end code (async-common.mjs header cites it); grade C for what the platform does with
// the task afterwards.
//
// THE REQUEST: with more than ten plans the batch bar (uni-pmc index~141.620e630c.js @62122-62712, `p` → `c` → `m`) sends
//   POST /ad/ecom/marketing/api/v1/promotion/batch_delete_ad?aavid&gfversion      { forceAsync: true, adsData: [{ adId }, …] }
// and reads `data.taskId`; a task id other than "0" is what it hands to its task notice. Same request layer and same answer reading as async-plan-pause (one task for the batch, no result
// per plan; the rest of `data` — errorCount / errorDetails / list — is read too). As for plan-delete, ONLY 推商品 plans (marGoal 1) are deleted — the page's own code lists 删除 for no other kind — and the page's warning holds: "删除后不可恢复，请谨慎操作。".
// With ten plans or fewer left after the blocked and the already-deleted ones are left out, nothing is sent (the page uses the synchronous batch for those: plan-delete).
//
// STATE and READ-BACK: each plan's detail (plan-state.mjs): a plan that reads adDeliveryType 4 is deleted (the page's AdDeliveryType.Delete; one real deleted plan read so on 2026-09-30), and only
// that is "deleted". After the write the plans are read once: those that read deleted are VERIFIED; those that still read as plans are ACCEPTED_UNVERIFIED (the task may still be running or
// failed for them: qianchuan async-task-status --id <taskId>). An answer that names no task leaves every plan INDETERMINATE. The optional guard is each plan's expected NAME, given in an
// --agreement ("from"): a plan whose name no longer reads it is not deleted (STATE_CONFLICT) — a check against a mistyped id, for an operation that cannot be undone.
// PREVIEW = RUN: the count rule above is applied in a preview too — with ten or fewer plans left, a preview describes NO request (each plan says why, in the run's own words) instead of one
// that no run would send.
// RESTORE: none (restorable false): the page says the delete cannot be undone; re-creating a plan is another operation.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import {
    ASYNC_PATHS, MAX_ASYNC_PLANS, SYNC_LIMIT, asyncAvailability, asyncFollowUp, asyncSubmitBody, parseAsyncSubmit, previewCountRule, tooFewReason,
} from './async-common.mjs';
import { DELETED_TEXT, blockReasons, deletionText, nameText, notDeletedNote, platformEffects } from './plan-delete.mjs';
import {
    ID_HINT, OUTCOMES_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts,
} from './plan-common.mjs';
import { COMMAND_UNRUN } from './overall-table.mjs';
import { addSceneNotes, readPlanState } from './plan-state.mjs';
import { SDK_HELP, checkOutOption, readSdkProtection } from './report-common.mjs';

/** What the notes say of a 商品乘方 plan (plan-state.mjs sceneNotes): the asynchronous branch of the batch bar the 乘方 table runs too, and that this command has not met such a plan (overall-table.mjs COMMAND_UNRUN). */
const SCENE_ENTRY = 'the asynchronous task for more than ten plans has a page entry in both builds of the 乘方 table: the Vue table\'s batch bar (uni-pmc index~34.8bde2756.js @35977 `e6`) runs the same helper as the 全域 table\'s '
    + '(index~141.620e630c.js @61722, `p` @62712 → `c` @62300), and the React table\'s batch bar (overall-prom/page.eec1419495.js `iC` @103612) calls `iI` @103241 for more than ten rows, which posts '
    + `{ forceAsync: true, adsData } to the same two endpoints — the body this command sends; ${COMMAND_UNRUN} — a delete cannot be undone`;

/** The sentence a batch that is too small for this task is refused with — by a run (preSendCheck) and by a preview, the same words. */
const tooFew = (count) => tooFewReason(count, { verb: 'delete', left: 'the blocked and the already-deleted ones', alternative: 'qianchuan plan-delete' });

export const options = { id: { type: 'string' }, ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan async-plan-delete — DELETE more than ${SYNC_LIMIT} plans at once, as one asynchronous task; this cannot be undone (WRITE: a preview unless --execute)

  --id <id>[,<id>…]    the plans' ids (digits; more than ${SYNC_LIMIT} and at most ${MAX_ASYNC_PLANS} per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --agreement <file>   the written agreement as a JSON file: { "targets": [ { "id": "…", "to": "deleted", "from": "<expected name>" } ] }. "to" must be "deleted"; "from" (optional) is the
                       plan's expected name: a plan that no longer reads it is not deleted. Only the plans listed are touched. Use it instead of --id to guard each plan.
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the batch bar's 删除 of the 全域推广 plan table when MORE THAN ${SYNC_LIMIT} plans are selected — the page then submits an asynchronous task instead of the synchronous
batch. It DELETES the plans; it is not a pause (qianchuan async-plan-pause / plan-switch --to off) and the page says it cannot be undone ("删除后不可恢复，请谨慎操作。"): restorable is
false, "restore" is empty and says so; what each plan read before (its name) is in currentValue. One request per run: POST /ad/ecom/marketing/api/v1/promotion/batch_delete_ad
{ forceAsync: true, adsData: [{ adId }, …] }; the platform answers one task id (data.taskId) for the whole batch, not a result per plan. Only 推商品 plans (marGoal 1) are deleted here:
any other kind is BLOCKED (FAILED, nothing sent) and the rest goes. With ${SYNC_LIMIT} plans or fewer left (after the blocked and the already-deleted ones) nothing is sent: use plan-delete —
a preview applies the same rule: it then describes no request and every plan says why.
${SCOPE_HELP}Read-back: each plan's detail is read again; a plan that reads adDeliveryType 4 (the page's Delete state) is deleted — VERIFIED; a plan that still reads as a plan is ACCEPTED_UNVERIFIED
(the task may still be running, or failed for it): qianchuan async-task-status --id <taskId> polls the task. An answer that names no task leaves every plan INDETERMINATE. Other objects: this tool
reads and changes only the plans you name; for a 商品自选 plan the page warns that its products and materials go into the 全店托管 plan's exploration scope (platformEffects says so).
${asyncAvailability('grade B (the plan table\'s own code: the batch bar\'s asynchronous branch, uni-pmc index~141 @62122-62712)')}${SDK_HELP}${OUTCOMES_HELP}`;

/** The targets of this run: [{ id, from }] from the flags or the agreement (`from` is the expected plan name or null); every problem is a usage error (nothing is made yet). */
export function targetsOf(opts) {
    let targets;
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined) throw usageError('give --agreement or --id, not both');
        const agreed = readAgreement(opts.agreement, { max: MAX_ASYNC_PLANS });
        for (const t of agreed) {
            if (t.to !== DELETED_TEXT) throw usageError(`agreement target ${t.id}: "to" must be "${DELETED_TEXT}" (this command deletes; a pause is qianchuan async-plan-pause)`);
        }
        targets = agreed.map((t) => ({ id: t.id, from: t.from === null ? null : String(t.from) }));
    } else {
        if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
        targets = parseIdList(opts.id, { name: 'id', max: MAX_ASYNC_PLANS }).map((id) => ({ id, from: null }));
    }
    if (targets.length <= SYNC_LIMIT) {
        throw usageError(`${targets.length} plan(s): the plan table's batch bar submits an asynchronous task only for MORE THAN ${SYNC_LIMIT} plans; up to ${SYNC_LIMIT} are the synchronous batch — use qianchuan plan-delete`);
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
        const sdk = await readSdkProtection(t, 'POST', ASYNC_PATHS.remove);
        const states = await mapLimit(targets, (target) => readPlanState(t, account, target.id));
        const planned = targets.map((target, i) => {
            const state = states[i];
            const blocked = blockReasons(state);
            return {
                id: target.id, current: nameText(state), desired: DELETED_TEXT, noChange: state.deleted,
                ...(blocked.length ? { blocked } : {}),
                approvedCurrent: target.from ?? undefined,
                conflictCheck: async () => nameText(await readPlanState(t, account, target.id)),
            };
        });
        // A preview applies the run's own count rule (preSendCheck below): with ten or fewer plans left it describes no request, as a run sends none.
        const { plans, note: countNote } = previewCountRule(planned, { execute: opts.execute, reasonOf: tooFew });
        let described = 0;
        const request = (accepted) => {
            described = accepted.length;
            const { path, body } = asyncSubmitBody(accepted.map((p) => p.id), 'delete');
            return planWriteParts(account, path, body);
        };
        let taskId = null;
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'id', endpointName: 'batch_delete_ad',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            preSendCheck: async (accepted) => (accepted.length > SYNC_LIMIT ? null : { reason: tooFew(accepted.length) }),
            send: (accepted) => sendWrite(t, site, buildPlanWrite(request(accepted))),
            parse: (data, parseOptions) => parseAsyncSubmit(data, parseOptions, (id) => { taskId = id; }),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await readPlanState(t, account, p.id)])),
            readValue: deletionText,
            restorable: false, maxTargets: MAX_ASYNC_PLANS,
        });
        const notDeleted = outcome.items.map((it) => it.observedValue).filter((v) => typeof v === 'string' && v.startsWith('not deleted ('));
        if (notDeleted.length) outcome.notes = [...(outcome.notes ?? []), notDeletedNote(notDeleted)];
        if (countNote !== null) outcome.notes = [...(outcome.notes ?? []), countNote];
        addSceneNotes(outcome, states, SCENE_ENTRY);
        return finishWrite({
            site, command: 'async-plan-delete', execute: opts.execute, run: outcome, ctx,
            extra: {
                to: DELETED_TEXT, endpoint: ASYNC_PATHS.remove, restorable: false, sdk,
                evidence: described > 0 ? { grade: 'B', request: 'the plan table\'s batch bar, asynchronous branch (uni-pmc index~141 @62122-62712)', seenOnTheWire: false, answer: 'grade C: no answer of this endpoint was ever seen' } : null,
                ...(taskId === null ? {} : { task: asyncFollowUp(taskId) }),
                platformEffects: platformEffects(),
                state: states.map((s) => ({ id: s.id, name: nameText(s), switch: s.switch, adOptType: s.adOptType, marGoal: s.marGoal, delivery: s.adDeliveryName, adDeliveryType: s.adDeliveryType, deleted: s.deleted, adlabScene: s.adlabScene, scene: s.scene })),
            },
        });
    } finally {
        t.close();
    }
}
