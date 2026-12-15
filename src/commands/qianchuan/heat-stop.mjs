// `qianchuan heat-stop` (WRITE: a preview unless --execute): END one 素材追投 task of a 全域推广 · 推直播间 plan — the 调控 tab's row icon 「结束调控」 (QC-16). It is the page's FINISH: the confirm
// dialog says 「确定要结束调控吗？」 and sends OperationType Frozen; the tab's batch bar calls the same operation 「停止」 and says 「停止后不可恢复，请谨慎操作」 (AdDetailTabs~15 @16579): a finished task
// is not started again — the way back is a new task. `restorable: false`. Pausing (optType 2), resuming (1) and deleting (3), the dialog's other buttons, are NOT offered here.
//
// AVAILABILITY, in the four levels: (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the tab's
// code reads; (3) real execution authorized — NO; (4) really executed and read back — NO. EVIDENCE GRADE B (uni-pmc as served 2026-11-25; never seen on the wire: the account never had a 推直播间
// plan, so no task); the reads before and after are heat-tasks-common.mjs's (its configuration read is grade A).
//
// THE REQUEST — the row's dialog: the task row's op icons (~15 @12684, `assistTaskInfoMap[2].operation`) call, for an editable 「finish」 (~15 @13430: a click on one that is not editable does
// nothing), the dialog index~28 module 117122 with `assistTaskInfo = row`; its submit (@33895) maps Finish → C8.Frozen 6 (index~145 @29585) and calls module 203714 (index~160 @10195)
// `rcU({ objects: [{ objectID: row.id, type: 1 }], optType })` → POST /ad/api/pmc/v1/batch_update_operation (index~144 @9097, the plan table's request layer: the account in the query only,
// the qc-* signature headers — plan-common.mjs planWriteParts / buildPlanWrite):
//     { "objects": [{ "objectID": "<task id>", "type": 1 }], "optType": 6 }
// TWO TO TEN TASKS — the tab's batch bar 「停止」 (live plan, scene 2: the action { key: "frozen", text: "停止" }, ~15 @25751; the bar emits the key as it is — only "open" is turned into "start",
// index~9 module 965386 @18285 — to the table's onBatch, ~15 eW, which opens AssistTaskBatchActionModal ~15 @16037 with the selected ROWS): for at most ten rows its submit `k` (~15 @16627)
// maps frozen → C8.Frozen and posts the same endpoint with CAPITALISED keys, OptType first:
//     { "OptType": 6, "Objects": [{ "type": 1, "objectID": "<task id>" }, …] }
// and counts the run a success only when status_code is 0 and no task failed (more than ten go to an asynchronous job, batch-update-async: not offered). One task named on the command line is
// sent with the row dialog's body, two or more with the batch bar's — whatever is left after the checks below. The batch bar itself does not look at a row's 结束调控 flag; this command checks
// every task as for one (stricter than the bar).
// THE ANSWER: the page's parser (index~144 @8725 `g`) takes success from status_code 0 and lists the failed objects of data.results[{ flag, object: { objectId }, error: { errorMessage } }] —
// and the dialog toasts 「操作成功」 whenever no failed item came back, so also when status_code is not 0 (the parser then returns no failure list): A PAGE FLAW this command does not copy. It
// judges status_code (sendWrite: anything but 0 is the platform's refusal) AND every results[].flag (plan-common.mjs parseOperationAnswer: a flag false is that task FAILED with the platform's
// words; an answer that names no task or another one is left to the read-back).
// STATE — the task list of the plan (heat-tasks-common.mjs readHeatTasks, today, AdStatusFilterType 30 「全部（包括已删除）」, so that a task of any status is found): a task the list does not
// hold is BLOCKED with what is known (not in the list as read now: another plan's task, or not listed yet — read again shortly; on a listing not read to its end, that it is incomplete); a
// listed row that is not a 素材追投 task as the tab knows one (no own non-empty material list, or a smartBidType other than 0 / 7: heat-tasks-common.mjs unrecognisedBecause — the answer names
// no primary plan for a row, so membership rests on the request's filter) is BLOCKED; a deleted task (adDeliveryType 4) is BLOCKED; a task that already reads 调控结束 (Frozen 51, TimeDone 12,
// NoMaterials 56) is NO_CHANGE_NEEDED. The row's own flag `assistTaskInfoMap[2].operation.finish`, when the row carries it, must read visible true AND editable true — the row shows the icon only
// when visible (~15 @12684) and acts only when editable (~15 @13430) — else the task is BLOCKED with the platform's reason. A row that carries the operation block WITHOUT a `finish` key is
// BLOCKED too (as heat-switch blocks a missing pause / start key): the real rows show the key is absent exactly when the tab does not offer 结束调控 — a task that never started (status 119:
// start, statistics, edit, delete) and a 控成本 task in delivery (pause and delete, no finish) — docs/VALIDATION.md sections 85 and 86. Only a row with NO operation block at all leaves it
// unknown — said (stderr, warnings) — and the platform decides. A listing that is not complete (a total that lags behind its rows, unrecognised rows) still judges a target it holds: its row was read.
// THE READ-BACK: the same list again (reads only; patient: after 2.5, 4 and 6 s while the task still reads as before — read-back.mjs; a refused write is not waited for). "ended" when the task
// reads 调控结束; anything else is not a success: ACCEPTED_UNVERIFIED when the platform acknowledged the task, INDETERMINATE when its answer was lost or unreadable. Never retried.
// A 控成本 task has a DAILY budget and no end: until it is ended it spends every day the room is live (「控成本追投预算为日预算，每天均可按设置金额消耗预算。」, index~27 @48284).

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, safeText, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import {
    DELETED_CODE, HEAT_AVAILABILITY_HELP, OPERATION_PATH, WRITE_READ_METRICS, findHeatTask, notListedReason, readHeatTasks, refusedByFlags, refusedIdsByFlags, unrecognisedReason,
} from './heat-tasks-common.mjs';

export { refusedByFlags };
import { ID_HINT, OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, parseOperationAnswer, planWriteParts } from './plan-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

/** The page's OperationType.Frozen (index~145 @29585): what 「结束调控」 sends. */
export const OPT_FINISH = 6;
export const ENDED = 'ended';
/** adDeliveryType 119 (已暂停 · 全域主计划投放后自动开启): a task that has not started delivering — the tab offers 继续调控 and 删除任务, not 结束调控 (docs/VALIDATION.md section 85 item 2). */
const NOT_STARTED_CODE = 119;
export const NOT_LISTED = '(not listed)';
/** The task list the state is read from: every status, the deleted ones included (STATUS_FILTERS 'all-including-deleted', AdStatusFilterType 30), narrowed to the target task ids via AssistTaskFilter.AssistTaskIDs. */
const ALL = 'all-including-deleted';
const TARGET_PAGE_SIZE = 20;
const LIST_PAGES = 1;
/** The most tasks one run ends: the batch bar's own line between the synchronous request and the asynchronous job (~15 @16627: `h.value.length<=10`). */
export const MAX_TASKS = 10;

export const options = {
    id: { type: 'string' }, task: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan heat-stop — END a 素材追投 task of a 推直播间 plan (结束调控; it cannot be started again) (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 with --scene overall)
  --task <id>[,<id>…]  the task(s) to end (digits; at most ${MAX_TASKS}) — the "id" of a row of qianchuan heat-tasks --id <plan>
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the 调控 tab's row icon 「结束调控」 (the dialog 「确定要结束调控吗？」; the tab's batch bar calls the same operation 「停止」: 「停止后不可恢复」). It ENDS the task: a
finished task is not started again (create a new one), so this command promises no way back (restorable false). It is not a pause and not a delete (the dialog's other buttons, not offered
here). What it stops: the task's spending — a 控成本追投 task has a DAILY budget and no end date, so until it is ended it spends up to that budget every day the room is live; a 放量追投
task ends by itself when its budget or its hours are used up.
One request per run: POST ${OPERATION_PATH} { objects: [{ objectID: <task id>, type: 1 }], optType: ${OPT_FINISH} } for one task (the row dialog's body; ${OPT_FINISH} is the page's
OperationType.Frozen) and { OptType: ${OPT_FINISH}, Objects: [{ type: 1, objectID: <task id> }, …] } for two to ${MAX_TASKS} (the batch bar 「停止」's body; every task is checked as for one,
which the batch bar itself does not do, and only the tasks that pass are in the request).
The answer: the page's dialog says 「操作成功」 even when the platform refused (status_code not 0); this command judges status_code AND the flag of every entry of data.results — a flag false
is FAILED with the platform's words.
Before the write (a preview too) the plan's task list is read (qianchuan heat-tasks' requests, today, every status including deleted). A task it does not hold is BLOCKED, nothing sent: it is
not in the list as read now — another plan's task, or not listed yet (a task created seconds ago may not be): read qianchuan heat-tasks again shortly; on a listing that was not read to its end
the block says the listing is incomplete. A listed row that is not a 素材追投 task as the tab knows one (no own non-empty material list, or a smartBidType other than 0 / 7 — the answer names no
primary plan for a row, so this is how a row the filter did not keep out is told) is BLOCKED; so is a deleted task. A task that already reads 调控结束 needs nothing (NO_CHANGE_NEEDED). The row's
own 结束调控 flag (assistTaskInfoMap[2].operation.finish), when the row carries it, must read visible true and editable true (the row shows and acts on the icon only then) — anything else BLOCKS
the task with the platform's reason; a row that carries its operation flags WITHOUT a finish flag is BLOCKED too (the tab does not offer 结束调控 for it: a task that never started, a 控成本
task in delivery: the block names its stop instead — qianchuan heat-switch --to off pauses a task in delivery, and a task that never started (status 119) spends nothing
and can be deleted in the tab); only a row that carries no operation flags at all leaves it unknown: said on stderr and in "warnings", and the platform decides. A listing that is not complete (its total
lags behind its rows after a write, or it holds unrecognised rows) still judges and writes a target it holds: that row was read.
The read-back is the same list again — patient: it is read again after 2.5, 4 and 6 seconds while the task still reads as before (reads only; the write is never sent again). The task counts as
ended when it reads 调控结束 (Frozen 51, TimeDone 12, NoMaterials 56); anything else is ACCEPTED_UNVERIFIED (the platform acknowledged it) or INDETERMINATE (the answer was lost): read
qianchuan heat-tasks --status all-including-deleted before doing anything else.
${HEAT_AVAILABILITY_HELP}${OUTCOMES_HELP}`;

/** A task's state as this command compares it: 'ended' for 调控结束, else the tab's status words and the code; a task the list does not hold is NOT_LISTED. */
export function stopValue(entry) {
    if (entry === null) return NOT_LISTED;
    const { status } = entry.row;
    if (status.group === 'ended') return ENDED;
    return `${status.name ?? 'unknown status'}${status.detail ? ` · ${status.detail}` : ''} (adDeliveryType ${status.code ?? 'none'})`;
}

/** What a result shows of a task. */
export const taskSummary = (row) => (row === null ? null : {
    id: row.id, name: row.name, status: row.status, mode: row.mode, budgetYuan: row.budgetYuan, bidYuan: row.bidYuan, createTimeText: row.createTimeText,
    finishFlag: row.operations === null ? 'not carried' : Object.hasOwn(row.operations, 'finish') ? row.operations.finish : 'not carried',
});

/** The body of 「结束调控」 for one task: the dialog's (module 203714). */
export function finishBody(taskId) {
    if (typeof taskId !== 'string' || !/^[1-9]\d{0,31}$/.test(taskId)) throw new TypeError('finishBody: taskId must be an id as text');
    return { objects: [{ objectID: taskId, type: 1 }], optType: OPT_FINISH };
}

/**
 * The body of the batch bar's 「停止」 for two to ten tasks (AssistTaskBatchActionModal `k`, ~15 @16627): capitalised keys, OptType first, each object { type: 1, objectID } — not the row dialog's
 * lower-case { objects, optType }.
 */
export function batchFinishBody(taskIds) {
    if (!Array.isArray(taskIds) || taskIds.length === 0 || taskIds.length > MAX_TASKS || taskIds.some((id) => typeof id !== 'string' || !/^[1-9]\d{0,31}$/.test(id))) {
        throw new TypeError(`batchFinishBody takes 1 to ${MAX_TASKS} task ids as text`);
    }
    return { OptType: OPT_FINISH, Objects: taskIds.map((id) => ({ type: 1, objectID: id })) };
}

/**
 * Why a task is not ended by this run (a list of reasons; empty: it may be), and the warnings: `entry` is the task's entry of the listing (or null), `listing` the listing.
 * @returns {{ blocked: string[], warnings: string[], noChange: boolean }}
 */
export function stopChecks(entry, listing, taskId, planId) {
    if (entry === null) return { noChange: false, warnings: [], blocked: [notListedReason(taskId, planId, listing)] };
    const { row } = entry;
    const unknown = unrecognisedReason(taskId, row);
    if (unknown !== null) return { noChange: false, warnings: [], blocked: [unknown] };
    if (row.status.code === DELETED_CODE) return { noChange: false, warnings: [], blocked: [`task ${taskId} reads as deleted (已删除): there is nothing to end`] };
    if (row.status.group === 'ended') return { noChange: true, warnings: [], blocked: [] };
    const warnings = [];
    const blocked = [];
    const flag = row.operations !== null && Object.hasOwn(row.operations, 'finish') ? row.operations.finish : null;
    if (row.operations === null) {
        warnings.push('the task\'s row carries no 结束调控 flag (assistTaskInfoMap[2].operation.finish: the row carries no operation flags at all): whether the tab offers the finish is unknown; the platform decides');
    } else if (flag === null) {
        // the row's icons are its operation keys (~15 @12684): a block without `finish` is a row the tab shows no 结束调控 on (docs/VALIDATION.md sections 85, 86) — as heat-switch reads a missing key
        // what the tab does offer instead (docs/VALIDATION.md section 85 item 2: status 119 never started — 继续调控 / 删除任务, it spends nothing; section 86 item 2: a 控成本 task in delivery — pause / delete)
        const instead = row.status.code === NOT_STARTED_CODE
            ? `; it has not started delivering (adDeliveryType ${NOT_STARTED_CODE}, 全域主计划投放后自动开启) and spends nothing until it does — delete it in the tab if it is not wanted`
            : row.operations.pause?.visible === true && row.operations.pause?.editable === true
                ? `; to stop its spending pause it instead: qianchuan heat-switch --id <plan> --task ${taskId} --to off (暂停调控; it can be started again)`
                : '';
        blocked.push(`the tab does not offer 结束调控 for task ${taskId} (assistTaskInfoMap[2].operation carries no "finish" flag): nothing is sent${instead}`);
    } else if (flag.visible !== true || flag.editable !== true) {
        // the row shows the icon only when visible is true (~15 @12684 `l.visible && a.push`) and acts only when editable is true (~15 @13430 `if(!!e.editable)`)
        const reason = flag.reason === null ? 'no reason given' : `the platform's reason: ${safeText(flag.reason, [taskId, planId]).slice(0, 200)}`;
        blocked.push(`the tab ${flag.visible !== true ? 'does not offer' : 'disables'} 结束调控 for task ${taskId} (operation.finish: visible ${flag.visible}, editable ${flag.editable}; ${reason}; the row offers it only when both are true): nothing is sent`);
    }
    if (row.status.group === null) warnings.push(`the task's status code ${row.status.code ?? '(none)'} is not in the tab's table: it is not known to be ended`);
    return { noChange: false, warnings, blocked };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists; the account option first.
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan the task belongs to', ID_HINT);
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.task === undefined || opts.task === '') throw usageError('--task is required: the 素材追投 task to end (the "id" of a row of qianchuan heat-tasks)');
    const taskIds = parseIdList(opts.task, { name: 'task', max: MAX_TASKS });
    if (taskIds.includes(planId)) throw usageError('--task names the plan\'s own id: give the ids of its 素材追投 tasks (qianchuan heat-tasks lists them)');
    // One task: the row dialog's body; two to ten: the batch bar's (see the header). Decided by what the operator named, not by what is left after the checks.
    const batch = taskIds.length > 1;
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const day = beijingDate(0, ctx.now?.() ?? Date.now());
        const read = (ids, reuse) => readHeatTasks(t, account, { planId, day, status: ALL, taskIds: ids, pageSize: TARGET_PAGE_SIZE, maxPages: LIST_PAGES, metrics: WRITE_READ_METRICS, allowOverall: true, ...reuse });
        const listing = await read(taskIds, {});
        const warnings = [];
        const before = new Map();
        const plans = taskIds.map((taskId) => {
            const entry = findHeatTask(listing, taskId);
            before.set(taskId, entry);
            const checks = stopChecks(entry, listing, taskId, planId);
            for (const w of checks.warnings) { warnings.push(`task ${taskId}: ${w}`); ctx.note?.(`note: task ${taskId}: ${w}`); }
            return {
                id: taskId, current: stopValue(entry), desired: ENDED, noChange: checks.noChange,
                ...(checks.blocked.length ? { blocked: checks.blocked } : {
                    previewDetail: checks.noChange ? `task ${taskId} already reads 调控结束`
                        : `will end 素材追投 task ${taskId} of plan ${planId} (结束调控; it cannot be started again)${checks.warnings.length ? ' — see warnings' : ''}`,
                }),
            };
        });
        let parts = null;
        let sentIds = [];
        const request = (accepted) => {
            sentIds = accepted.map((p) => p.id);
            parts = planWriteParts(account, OPERATION_PATH, batch ? batchFinishBody(sentIds) : finishBody(sentIds[0]));
            return parts;
        };
        let lastRead = null;
        let reads = 1;
        const readBackOnce = async (asked) => {
            lastRead = await read(asked.map((p) => p.id), { config: listing.config, plan: listing.plan });
            return new Map(asked.map((p) => [p.id, { value: stopValue(findHeatTask(lastRead, p.id)) }]));
        };
        // A refusal — status_code not 0 (watchRefusal), or every entry of data.results naming the tasks sent with flag false — applied nothing: the read-back is not waited for then.
        // In a batch the platform answers per task: a task it refused by name (flag false) is not waited for either — only the others are (reads only; the judgement stays the base's).
        let flagRefused = false;
        let refusedIds = new Set();
        const { flag: refusal, send } = watchRefusal(async (accepted) => {
            const sent = await sendWrite(t, site, buildPlanWrite(request(accepted)));
            flagRefused = refusedByFlags(sent.data, sentIds);
            refusedIds = refusedIdsByFlags(sent.data, sentIds);
            return sent;
        });
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'batch_update_operation', attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseOperationAnswer,
            verify: patientVerify(readBackOnce, (p, observed) => !refusedIds.has(p.id) && observed !== undefined && observed.value === p.current,
                { pause: ctx.sleep, refused: () => refusal.refused || flagRefused, onReads: (n) => { reads = n; } }),
            readValue: (o) => o.value,
            restorable: false, maxTargets: MAX_TASKS,
        });
        const wrote = outcome.platformWrites > 0;
        const unsettled = outcome.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);
        const summaries = taskIds.map((id) => taskSummary(before.get(id)?.row ?? null) ?? { id, listed: false });
        return finishWrite({
            site, command: 'heat-stop', execute: opts.execute, run: outcome, ctx,
            extra: {
                to: ENDED, optType: OPT_FINISH, restorable: false, plan: listing.plan, day,
                ...(batch ? { tasks: summaries } : { task: taskSummary(before.get(taskIds[0])?.row ?? null) }),
                listing: {
                    total: listing.total, returned: listing.returned, complete: listing.complete, readToEnd: listing.readToEnd, status: ALL,
                    ...(listing.incompleteBecause ? { incompleteBecause: listing.incompleteBecause } : {}), ...(listing.unrecognised ? { unrecognised: listing.unrecognised } : {}),
                },
                ...(warnings.length ? { warnings } : {}),
                ...(lastRead === null ? {} : {
                    readBack: {
                        ...(batch ? { tasks: sentIds.map((id) => taskSummary(findHeatTask(lastRead, id)?.row ?? null) ?? { id, listed: false }) } : { task: taskSummary(findHeatTask(lastRead, taskIds[0])?.row ?? null) }),
                        ...(reads > 1 ? { reads } : {}),
                    },
                }),
                evidence: parts === null ? null : {
                    grade: 'B', seenOnTheWire: false, caller: batch ? 'batch-bar' : 'row',
                    basis: batch
                        ? 'the 调控 tab\'s batch bar 「停止」 builds exactly this request for up to ten tasks (uni-pmc as served 2026-11-25: AdDetailTabs~15 @25751 action "frozen" → index~9 module 965386 @18285 → AssistTaskBatchActionModal ~15 @16627 → batch_update_operation)'
                        : 'the 调控 tab\'s row 「结束调控」 builds exactly this request (uni-pmc as served 2026-11-25: AdDetailTabs~15 @13430 → index~28 module 117122 @33895 → index~160 module 203714 @10195 → batch_update_operation)',
                },
                ...(wrote && unsettled
                    ? { next: 'read the tasks first (qianchuan heat-tasks --id <plan> --status all-including-deleted): they may or may not have ended. Nothing was retried' } : {}),
            },
        });
    } finally {
        t.close();
    }
}
