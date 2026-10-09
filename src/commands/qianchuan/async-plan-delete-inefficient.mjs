// `qianchuan async-plan-delete-inefficient` (WRITE: a preview unless --execute): DELETE 低效计划 (inefficient plans) the way the 全域推广 plan table's 一键删除低效计划 dialog does — as ONE
// asynchronous task (QC-18, QC-07). A delete is a delete: it is not a pause (plan-switch --to off / async-plan-pause) and it CANNOT BE UNDONE. It is a different platform function from
// `async-plan-delete` (the batch bar's 删除 of more than ten SELECTED plans): this is the dialog's cleanup, whose list is the platform's own (plans with no spend and no operation in 30
// days — `qianchuan async-inefficient-plans` lists it), and whose request is another endpoint.
//
// AVAILABILITY (four levels, kept apart): (1) registered and previewable — options, help and the preview work; (2) the execution path is implemented and verified OFFLINE against a fake
// platform that answers only in shapes the page's code reads; (3) real execution is NOT authorized by this code; (4) it has NEVER been really executed, and no answer of the endpoint was
// ever captured. EVIDENCE GRADE B: the request is built from the dialog's own front-end code; grade C for what the platform does with the task afterwards.
//
// THE REQUEST (plan-table app `qc/uni-pmc`, index~11.bf37012b.js @62500-63100, `ek` / `eN`, read 2026-09-30): the dialog's 一键删除 sends
//   POST /ad/api/pmc/agw/BatchDeleteInefficientPlan?aavid&gfversion       { TargetAidList: [<plan id>, …] }           (the request layer `hj`: the account in the QUERY only)
// and reads `data.TaskId` ("一键清理失败，请稍后重试" when there is none), which it hands to the task notice (`__qcTaskNoticePush(TaskId)`). The page sends `{ TargetAidList: <the listed ids> }` when the
// platform counted at most 100 plans or the operator ticked fewer than 100, and an EMPTY body `{}` when exactly 100 are ticked although the platform counted more — "every inefficient plan". THIS
// COMMAND NEVER SENDS `{}`: targets are explicit ids, and the list it sends is always TargetAidList. Only plans the platform's own 低效计划 list shows (its first 100, read with the dialog's request —
// async-inefficient-plans.mjs) are sent: any other plan is BLOCKED (FAILED, nothing sent), and the list is read again just before the send (a plan that dropped out is refused, STATE_CONFLICT).
// The request layer is the plan table's (plan-common.mjs: signature headers, X-CSRFToken when the tab's cookie is readable); the path is NOT under /ad/ecom/marketing/api/.
// The answer carries ONE task id for the batch, never a result per plan, and the page reads nothing else — this tool also reads the rest of `data` (errorCount / errorDetails / list), so an error the
// platform reports is never read as "no reported error". The per-plan verdict is the plan's own state read back (plan-state.mjs: adDeliveryType 4 is
// deleted), not the task's counters — `qianchuan async-task-status --id <TaskId>` polls the task (object type 5 DeleteInefficientPlan, operation 29; the page's own enums).
//
// AFTER A DELETE the page may send the operator on to create a 全店托管 plan ("删除低效计划，商品一键迁移至全店托管" / 一键迁移): that is a creation this command does not make.
// RESTORE: none (restorable false): the page's own warning for any plan delete is "删除后不可恢复，请谨慎操作。"; the platform's recycle behaviour, if any, has not been seen.

import { usageError } from '../../errors.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import {
    MAX_ASYNC_PLANS, asyncAvailability, asyncFollowUp, parseAsyncSubmit,
} from './async-common.mjs';
import { CANDIDATE_LIMIT, LOOKBACK_DAYS, readCandidates } from './async-inefficient-plans.mjs';
import { DELETED_TEXT, blockReasons, deletionText, nameText, notDeletedNote, platformEffects } from './plan-delete.mjs';
import {
    ID_HINT, OUTCOMES_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts,
} from './plan-common.mjs';
import { readPlanState } from './plan-state.mjs';
import { SDK_HELP, checkOutOption, readSdkProtection } from './report-common.mjs';

export const PATH = '/ad/api/pmc/agw/BatchDeleteInefficientPlan';

export const options = { id: { type: 'string' }, ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan async-plan-delete-inefficient — DELETE inefficient plans (no spend, no operation in ${LOOKBACK_DAYS} days) as one asynchronous task; this cannot be undone (WRITE: a preview unless --execute)

  --id <id>[,<id>…]    the plans' ids (digits; at most ${MAX_ASYNC_PLANS} per run) — each must be in the platform's 低效计划 list (qianchuan async-inefficient-plans shows it; first ${CANDIDATE_LIMIT})
  --agreement <file>   the written agreement as a JSON file: { "targets": [ { "id": "…", "to": "deleted", "from": "<expected name>" } ] }. "to" must be "deleted"; "from" (optional) is the
                       plan's expected name: a plan whose name no longer reads it is not deleted. Only the plans listed are touched. Use it instead of --id to guard each plan.
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the 一键删除低效计划 of the 全域推广 plan table ("发现N条近${LOOKBACK_DAYS}天无消耗且无操作的低效计划"). It DELETES the plans; it is not a pause (qianchuan plan-switch --to off) and not the batch
bar's delete of selected plans (qianchuan async-plan-delete, more than ten); the page says a deleted plan cannot be undone ("删除后不可恢复，请谨慎操作。"): restorable is false, "restore" is empty and
says so; what each plan read before (its name) is in currentValue. One request per run: POST /ad/api/pmc/agw/BatchDeleteInefficientPlan { TargetAidList: [ids] }; the platform answers one task
id (data.TaskId) for the whole batch, not a result per plan. This command NEVER sends the page's empty-body "every inefficient plan" form: the ids are the ones you name. Only plans that the
platform's own 低效计划 list shows (first ${CANDIDATE_LIMIT}; read with the dialog's request, again just before the send) are sent — any other plan is BLOCKED (FAILED, nothing sent) and the rest goes;
only 推商品 plans (marGoal 1) are deleted, as for plan-delete. A plan that already reads deleted is NO_CHANGE_NEEDED.
${SCOPE_HELP}Read-back: each plan's detail is read again; a plan that reads adDeliveryType 4 (the page's Delete state) is deleted — VERIFIED_SUCCESS; a plan that still reads as a plan is
ACCEPTED_UNVERIFIED (the task may still be running, or failed for it): qianchuan async-task-status --id <TaskId> polls the task. An answer that names no task leaves every plan INDETERMINATE.
Other objects: this tool reads and changes only the plans you name; for a 商品自选 plan the page warns that its products and materials go into the 全店托管 plan's exploration scope (platformEffects says
so). After a delete the page may offer 一键迁移 to 全店托管 — a creation this command does not make.
${asyncAvailability('grade B (the plan table\'s own code: the 一键删除低效计划 dialog, uni-pmc index~11 @62500)')}${SDK_HELP}${OUTCOMES_HELP}`;

/** The targets of this run: [{ id, from }] from the flags or the agreement (`from` is the expected plan name or null); every problem is a usage error (nothing is made yet). */
export function targetsOf(opts) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined) throw usageError('give --agreement or --id, not both');
        const agreed = readAgreement(opts.agreement, { max: MAX_ASYNC_PLANS });
        for (const t of agreed) {
            if (t.to !== DELETED_TEXT) throw usageError(`agreement target ${t.id}: "to" must be "${DELETED_TEXT}" (this command deletes; a pause is qianchuan async-plan-pause / plan-switch)`);
        }
        return agreed.map((t) => ({ id: t.id, from: t.from === null ? null : String(t.from) }));
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    return parseIdList(opts.id, { name: 'id', max: MAX_ASYNC_PLANS }).map((id) => ({ id, from: null }));
}

/** Why a plan the platform's list does not show is not sent (one sentence; the counts are the list's own). */
export const notOffered = (listed) => `the plan is not among the ${listed.returned} plan(s) of the platform's 低效计划 list${listed.total !== null && listed.total > listed.returned ? ` (the dialog lists the first ${CANDIDATE_LIMIT} of ${listed.total})` : ''}: `
    + 'the page\'s 一键删除 deletes only plans of that list — see qianchuan async-inefficient-plans; for a plan that is not inefficient use qianchuan plan-delete or qianchuan async-plan-delete';

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const targets = targetsOf(opts);
    checkOutOption(opts);
    const nowMs = (ctx.now ?? Date.now)();
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanWriteContext(t, opts);
        const sdk = await readSdkProtection(t, 'POST', PATH);
        const listed = await readCandidates(t, account, nowMs);
        const offered = new Set(listed.candidates.map((c) => c.id));
        const states = await mapLimit(targets, (target) => readPlanState(t, account, target.id));
        const plans = targets.map((target, i) => {
            const state = states[i];
            const blocked = [...blockReasons(state), ...(state.deleted || offered.has(target.id) ? [] : [notOffered(listed)])];
            return {
                id: target.id, current: nameText(state), desired: DELETED_TEXT, noChange: state.deleted,
                ...(blocked.length ? { blocked } : {}),
                approvedCurrent: target.from ?? undefined,
                conflictCheck: async () => nameText(await readPlanState(t, account, target.id)),
            };
        });
        let described = 0;
        const request = (accepted) => {
            described = accepted.length;
            return planWriteParts(account, PATH, { TargetAidList: accepted.map((p) => p.id) });
        };
        let taskId = null;
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'id', endpointName: 'BatchDeleteInefficientPlan',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            // The platform's own list, read again immediately before the send: a plan that dropped out of it is refused (and nothing is sent for it).
            preSendCheck: async (accepted) => {
                const fresh = await readCandidates(t, account, nowMs);
                const still = new Set(fresh.candidates.map((c) => c.id));
                const gone = accepted.filter((p) => !still.has(p.id));
                if (gone.length === 0) return null;
                return { perTarget: new Map(gone.map((p) => [p.id, 'the plan is no longer in the platform\'s 低效计划 list just before the send (it was there when this run read the list); nothing was sent for it'])) };
            },
            send: (accepted) => sendWrite(t, site, buildPlanWrite(request(accepted))),
            parse: (data, parseOptions) => parseAsyncSubmit(data, parseOptions, (id) => { taskId = id; }, { field: 'TaskId' }),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await readPlanState(t, account, p.id)])),
            readValue: deletionText,
            restorable: false, maxTargets: MAX_ASYNC_PLANS,
        });
        const notDeleted = outcome.items.map((it) => it.observedValue).filter((v) => typeof v === 'string' && v.startsWith('not deleted ('));
        if (notDeleted.length) outcome.notes = [...(outcome.notes ?? []), notDeletedNote(notDeleted)];
        return finishWrite({
            site, command: 'async-plan-delete-inefficient', execute: opts.execute, run: outcome, ctx,
            extra: {
                to: DELETED_TEXT, endpoint: PATH, restorable: false, sdk,
                candidates: { total: listed.total, listed: listed.returned, pageSize: CANDIDATE_LIMIT, lookbackDays: LOOKBACK_DAYS },
                evidence: described > 0 ? { grade: 'B', request: 'the 一键删除低效计划 dialog (uni-pmc index~11 @62500, `ek` / `eN`)', seenOnTheWire: false, answer: 'grade C: no answer of this endpoint was ever seen' } : null,
                ...(taskId === null ? {} : { task: asyncFollowUp(taskId) }),
                platformEffects: [...platformEffects(), 'After a delete the page may offer 一键迁移 (create a 全店托管 plan for the products): this command does not create anything.'],
                state: states.map((s) => ({ id: s.id, name: nameText(s), switch: s.switch, adOptType: s.adOptType, marGoal: s.marGoal, delivery: s.adDeliveryName, adDeliveryType: s.adDeliveryType, deleted: s.deleted, offered: offered.has(s.id), adlabScene: s.adlabScene, scene: s.scene })),
            },
        });
    } finally {
        t.close();
    }
}
