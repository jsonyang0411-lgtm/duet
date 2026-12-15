// `qianchuan heat-switch` (WRITE: a preview unless --execute): PAUSE or START AGAIN one 素材追投 task of a 全域推广 · 推直播间 plan — the 调控 tab's row icons 「暂停调控」 and 「继续调控」 (QC-16).
// It is the task's own hand switch: a paused task keeps its settings and is started again with the same command the other way. It does not end a task (qianchuan heat-stop: 结束调控, which
// cannot be undone) and does not delete one.
//
// AVAILABILITY, in the four levels: (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the tab's
// code reads; (3) real execution authorized — NO; (4) really executed and read back — NO. EVIDENCE GRADE A for --to on request body (2026-12-07 wire capture rec-resume-system-paused.json
// blockedRaw[0]: native UI 「继续调控」 on an adOptType 4 / adDeliveryType 52 系统暂停 task sent POST /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID, type: 1 }], optType: 1 };
// response blocked so answer reading stays grade B); GRADE B for --to off (uni-pmc as served 2026-12-02; never seen on the wire). The reads before and after are heat-tasks-common.mjs's.
//
// THE REQUEST — the row's dialog, the one 「结束调控」 opens (heat-stop.mjs): the task row's op icons (index~28.65decaa5.js @31850 Start 「继续调控」, @32001 Pause 「暂停调控」) open module 117122
// (@32930) with `assistTaskInfo = row`; it asks 「确定暂停所选的任务吗？」 (@33391) / 「确定要开启调控吗？」 (@33475) and its submit maps Pause → C8.Pause, Start → C8.Enable (@33922, @33974) — the
// page's OperationType (index~104.1527ff29.js @20656: Enable 1, Pause 2, Delete 3, Frozen 6) — and calls module 203714 (index~161.d0f3e9d8.js @10196)
// `rcU({ objects: [{ objectID: row.id, type: 1 }], optType })` (@10315) → POST /ad/api/pmc/v1/batch_update_operation (the plan table's request layer: the account in the query only, the qc-*
// signature headers — plan-common.mjs planWriteParts / buildPlanWrite):
//     { "objects": [{ "objectID": "<task id>", "type": 1 }], "optType": 2 }     pause  (--to off)
//     { "objects": [{ "objectID": "<task id>", "type": 1 }], "optType": 1 }     start  (--to on)
// The same endpoint and the same two codes are what `qianchuan plan-switch` sends for a PLAN, and that one was really executed (docs/VALIDATION.md section 57); for a TASK nothing was.
// ONE task per run: the tab's batch bar (its own capitalised body) was not read for these two operations — run the command once per task.
// THE ANSWER: judged as heat-stop judges it — status_code (sendWrite: anything but 0 is the platform's refusal) AND every data.results[].flag (plan-common.mjs parseOperationAnswer); the page's
// dialog toasts 「操作成功」 whenever no failed item came back, a flaw this command does not copy.
// STATE — the plan's task list asked for THIS task (readHeatTasks, today, AdStatusFilterType 30, AssistTaskFilter.AssistTaskIDs [task], one page — as heat-stop reads it; a plan with any
// number of tasks is one read): a task the list does not hold, a row that is not a 素材追投 task as the tab knows one, a deleted task and a task
// that reads 调控结束 are BLOCKED (an ended task is not started again: create a new one). THE SWITCH is read, in this order, from (a) the row's `adOptType` when it carries a whole number —
// 0 on, 1 off, 4 「系统暂停」(observed on wire 2026-12-07 with adDeliveryType 52 and operation.start visible/editable: allowed for --to on to resume with optType 1, BLOCKED for --to off because
// already paused by the system; any other value is the platform's own stop and BLOCKS in both directions); (b) status adDeliveryType 52 「系统暂停」 when adOptType is absent (same rule: allowed
// for --to on, BLOCKED for --to off); (c) the row's own op flags `assistTaskInfoMap[2].operation`: the tab shows 「继续调控」 on a task that is paused by hand and 「暂停调控」 on one that is not
// (start visible → off, pause visible → on; both or neither: not told); (d) the status: 已暂停 · 手动暂停 (adDeliveryType 5) is off, 调控中 is on. A task that is 已暂停 for another reason (the
// room is not live, a budget) and tells nothing by (a)–(c) is UNKNOWN — never guessed: the write is sent and only a read-back that shows the requested value is a success (its value is
// written in brackets, "(unknown; …)": not a value this command can write back, so no restore entry is made for it). When the row carries
// `assistTaskInfoMap[2].operation`, the requested icon (pause for --to off, start for --to on) must be present with visible true AND editable true — else BLOCKED; a row that carries no operation
// flags at all leaves it unknown (said), the platform decides.
// THE READ-BACK: the same list again (reads only; patient: after 2.5, 4 and 6 s while the task still reads as before; a refused write is not waited for). VERIFIED_SUCCESS only when the task
// then reads the requested switch value by the same reading; anything else is ACCEPTED_UNVERIFIED (acknowledged) or INDETERMINATE (the answer was lost). Never retried.

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, safeText, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { DELETED_CODE, OPERATION_PATH, WRITE_READ_METRICS, findHeatTask, notListedReason, readHeatTasks, refusedByFlags, unrecognisedReason } from './heat-tasks-common.mjs';
import { ID_HINT, OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, parseOperationAnswer, planWriteParts } from './plan-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

/** The page's OperationType (index~104.1527ff29.js @20656): what 「继续调控」 and 「暂停调控」 send. */
export const OPT_ENABLE = 1;
export const OPT_PAUSE = 2;
export const ON = 'on';
export const OFF = 'off';
export const NOT_LISTED = '(not listed)';
/** adDeliveryType 5: 已暂停 · 手动暂停 (heat-tasks-common.mjs STATUS_TABLE). */
export const MANUAL_PAUSE_CODE = 5;
/** adOptType 4 (UniPromDisable) & adDeliveryType 52: 已暂停 · 系统暂停 (observed on wire 2026-12-07; resumable via --to on / optType 1). */
export const OPT_SYSTEM_PAUSED = 4;
export const SYSTEM_PAUSE_CODE = 52;
/** The task list the state is read from: every status, the deleted ones included (AdStatusFilterType 30), narrowed to the target task via AssistTaskFilter.AssistTaskIDs (as heat-stop reads it). */
const ALL = 'all-including-deleted';
const TARGET_PAGE_SIZE = 20;
const LIST_PAGES = 1;
const WORDS = Object.freeze({ [ON]: '继续调控', [OFF]: '暂停调控' });
const FLAG_KEY = Object.freeze({ [ON]: 'start', [OFF]: 'pause' });

export const options = {
    id: { type: 'string' }, task: { type: 'string' }, to: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan heat-switch — PAUSE or START AGAIN a 素材追投 task of a 推直播间 plan (暂停调控 / 继续调控) (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 in its overall scene)
  --task <id>          the task (digits; ONE per run) — the "id" of a row of qianchuan heat-tasks --id <plan>
  --to on|off          the switch the task should end at: off = 暂停调控 (optType ${OPT_PAUSE}), on = 继续调控 (optType ${OPT_ENABLE})
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the 调控 tab's row icons 「暂停调控」 (the dialog 「确定暂停所选的任务吗？」) and 「继续调控」 (「确定要开启调控吗？」). A paused task keeps its settings and spends nothing
until it is started again; the way back is this command with the other --to. It does not END a task (qianchuan heat-stop, which cannot be undone) and does not delete one. A 控成本追投 task
that is on spends up to its DAILY budget every day the room is live.
One request per run: POST ${OPERATION_PATH} { objects: [{ objectID: <task id>, type: 1 }], optType: ${OPT_PAUSE} | ${OPT_ENABLE} } (the row dialog's body; ${OPT_PAUSE} and ${OPT_ENABLE} are the page's
OperationType.Pause and OperationType.Enable — the request qianchuan plan-switch sends for a plan). One task per run: the batch bar's body was not read for these two operations.
The answer: the page's dialog says 「操作成功」 even when the platform refused (status_code not 0); this command judges status_code AND the flag of every entry of data.results — a flag false
is FAILED with the platform's words.
Before the write (a preview too) the plan's task list is asked for this task (qianchuan heat-tasks' requests, today, every status including deleted, narrowed to the task id: one read
however many tasks the plan has). A task it does not hold is BLOCKED, nothing sent; so
are a row that is not a 素材追投 task as the tab knows one, a deleted task and a task that reads 调控结束 (an ended task is not started again: create a new one with qianchuan heat-start).
The switch is read from the row's adOptType when the row carries it (0 on, 1 off, 4 系统暂停 — allowed for --to on with optType 1 and blocked for --to off; another value is the platform's own stop and BLOCKS),
else from status 系统暂停 (adDeliveryType 52: same rule), else from the row's own icons (it offers 继续调控 when it is paused by hand, 暂停调控 when it is not), else from the status (已暂停 · 手动暂停 is off, 调控中 is on);
a task that is 已暂停 for another reason — the room is not live, a budget — and tells nothing else is UNKNOWN, never guessed: the write is sent and only the read-back decides. A task that already reads the requested value needs nothing (NO_CHANGE_NEEDED). When the row carries assistTaskInfoMap[2].operation,
the icon for the requested action (pause for off, start for on) must be present with visible true and editable true — anything else BLOCKS the task with the platform's reason; a row that carries no
operation flags at all leaves it unknown: said on stderr and in "warnings", and the platform decides.
The read-back is the same list again — patient: it is read again after 2.5, 4 and 6 seconds while the task still reads as before (reads only; the write is never sent again). VERIFIED_SUCCESS
only when the task then reads the requested value by the same reading; anything else is ACCEPTED_UNVERIFIED (the platform acknowledged it) or INDETERMINATE (the answer was lost): read
qianchuan heat-tasks --status all-including-deleted and look at the task in the 调控 tab before doing anything else.

Availability (four levels): (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the
调控 tab's front-end code reads; (3) real execution authorized: NO; (4) really run and read back: NO. Evidence: --to on (optType 1) request body is grade A (2026-12-07 wire capture of 「继续调控」 on a 系统暂停 adOptType 4 task; response blocked so answer reading is grade B); --to off (optType 2) is grade B (uni-pmc as served 2026-12-02: the row dialog's own code, cited in the source; never seen on the wire). A result that a read-back cannot confirm is ACCEPTED_UNVERIFIED or INDETERMINATE, never VERIFIED_SUCCESS.
${OUTCOMES_HELP}`;

const flagOf = (row, key) => (row.operations !== null && Object.hasOwn(row.operations, key) ? row.operations[key] : null);

/**
 * The hand switch of a task as this command reads it: { value, basis, systemPaused? }. `value` is 'on' / 'off', or words for anything else (never equal to either);
 * `basis` says what it was read from: 'adOptType', 'operation flags', 'status' or 'unknown'; `systemPaused: true` is set only when the task reads 「系统暂停」
 * (adOptType 4, or adDeliveryType 52 when adOptType is absent). A task the list does not hold is NOT_LISTED. A value this command cannot write back (系统暂停, unknown, not listed) is in
 * brackets: the base makes no restore entry for a bracketed value (write-plan.mjs knownValue).
 */
export function switchState(entry) {
    if (entry === null) return { value: NOT_LISTED, basis: 'unknown' };
    const { row } = entry;
    const status = `${row.status.name ?? 'unknown status'}${row.status.detail ? ` · ${row.status.detail}` : ''} (adDeliveryType ${row.status.code ?? 'none'})`;
    if (row.status.group === 'ended' || row.status.code === DELETED_CODE) return { value: status, basis: 'status' };
    const opt = entry.raw?.ad?.adOptType;
    if (Number.isSafeInteger(opt)) {
        if (opt === 0) return { value: ON, basis: 'adOptType' };
        if (opt === 1) return { value: OFF, basis: 'adOptType' };
        if (opt === OPT_SYSTEM_PAUSED) {
            const label = row.status.detail === '系统暂停'
                ? `(系统暂停: adOptType ${OPT_SYSTEM_PAUSED}; adDeliveryType ${row.status.code ?? 'none'})`
                : `(系统暂停: adOptType ${OPT_SYSTEM_PAUSED}; ${status})`;
            return { value: label, basis: 'adOptType', systemPaused: true };
        }
        return { value: `adOptType ${opt}; ${status}`, basis: 'adOptType' };
    }
    if (row.status.code === SYSTEM_PAUSE_CODE) return { value: `(系统暂停: adDeliveryType ${SYSTEM_PAUSE_CODE})`, basis: 'status', systemPaused: true };
    const start = flagOf(row, 'start')?.visible === true;
    const pause = flagOf(row, 'pause')?.visible === true;
    if (start !== pause) return { value: start ? OFF : ON, basis: 'operation flags' };
    if (row.status.code === MANUAL_PAUSE_CODE) return { value: OFF, basis: 'status' };
    if (row.status.group === 'running') return { value: ON, basis: 'status' };
    return { value: `(unknown; ${status})`, basis: 'unknown' };
}

export const switchValue = (entry) => switchState(entry).value;

/** What a result shows of a task. */
export const taskSummary = (entry) => (entry === null ? null : {
    id: entry.row.id, name: entry.row.name, status: entry.row.status, mode: entry.row.mode, budgetYuan: entry.row.budgetYuan, bidYuan: entry.row.bidYuan, createTimeText: entry.row.createTimeText,
    switch: switchState(entry),
    adOptType: Number.isSafeInteger(entry.raw?.ad?.adOptType) ? entry.raw.ad.adOptType : 'not carried',
    pauseFlag: flagOf(entry.row, 'pause') ?? 'not carried', startFlag: flagOf(entry.row, 'start') ?? 'not carried',
});

/** The body of 「暂停调控」 / 「继续调控」 for one task: the row dialog's (module 203714). */
export function switchBody(taskId, to) {
    if (typeof taskId !== 'string' || !/^[1-9]\d{0,31}$/.test(taskId)) throw new TypeError('switchBody: taskId must be an id as text');
    if (to !== ON && to !== OFF) throw new TypeError('switchBody: to is "on" or "off"');
    return { objects: [{ objectID: taskId, type: 1 }], optType: to === ON ? OPT_ENABLE : OPT_PAUSE };
}

/**
 * Why a task is not switched by this run (a list of reasons; empty: it may be), and the warnings: `entry` is the task's entry of the listing (or null), `listing` the listing.
 * @returns {{ blocked: string[], warnings: string[], noChange: boolean }}
 */
export function switchChecks(entry, listing, taskId, planId, to) {
    if (entry === null) return { noChange: false, warnings: [], blocked: [notListedReason(taskId, planId, listing)] };
    const { row } = entry;
    const unknown = unrecognisedReason(taskId, row);
    if (unknown !== null) return { noChange: false, warnings: [], blocked: [unknown] };
    if (row.status.code === DELETED_CODE) return { noChange: false, warnings: [], blocked: [`task ${taskId} reads as deleted (已删除): there is nothing to switch`] };
    if (row.status.group === 'ended') {
        return { noChange: false, warnings: [], blocked: [`task ${taskId} reads 调控结束: an ended task is not paused or started again — create a new one (qianchuan heat-start); nothing is sent`] };
    }
    const state = switchState(entry);
    if (state.value === to) return { noChange: true, warnings: [], blocked: [] };
    const warnings = [];
    const blocked = [];
    if (state.systemPaused === true) {
        if (to === OFF) {
            blocked.push(`task ${taskId} 原状态为「系统暂停」${state.value}，已处于系统暂停状态而非运行中/手动暂停，不支持再执行 --to off（暂停调控）；如需恢复投放请用 --to on（继续调控）; nothing is sent`);
            return { noChange: false, warnings, blocked };
        }
    } else if (state.basis === 'adOptType' && state.value !== ON && state.value !== OFF) {
        blocked.push(`the switch of task ${taskId} reads ${state.value}: neither on (0) nor off (1) but the platform's own stop, which the hand switch does not undo; nothing is sent`);
        return { noChange: false, warnings, blocked };
    }
    if (state.basis === 'unknown') {
        warnings.push(`whether the task is paused by hand is not told by its row ${state.value} — no adOptType, no 暂停调控 / 继续调控 flag: the write is sent and only the read-back decides`);
    }
    const key = FLAG_KEY[to];
    const flag = flagOf(row, key);
    if (row.operations === null) {
        warnings.push(`the task's row carries no ${WORDS[to]} flag (assistTaskInfoMap[2].operation.${key}: the row carries no operation flags at all): whether the tab offers it is unknown; the platform decides`);
    } else if (flag === null) {
        blocked.push(`the tab does not offer ${WORDS[to]} for task ${taskId} (assistTaskInfoMap[2].operation carries no "${key}" flag): nothing is sent`);
    } else if (flag.visible !== true || flag.editable !== true) {
        // the row shows an icon only when visible is true and acts only when editable is true (heat-stop.mjs: ~15 @12684, @13430)
        const reason = flag.reason === null ? 'no reason given' : `the platform's reason: ${safeText(flag.reason, [taskId, planId]).slice(0, 200)}`;
        blocked.push(`the tab ${flag.visible !== true ? 'does not offer' : 'disables'} ${WORDS[to]} for task ${taskId} (operation.${key}: visible ${flag.visible}, editable ${flag.editable}; ${reason}; the row offers it only when both are true): nothing is sent`);
    }
    return { noChange: false, warnings, blocked };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists; the account option first.
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan the task belongs to', ID_HINT);
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.task === undefined || opts.task === '') throw usageError('--task is required: the 素材追投 task to pause or start again (the "id" of a row of qianchuan heat-tasks)');
    const [taskId] = parseIdList(opts.task, { name: 'task', max: 1 });
    if (taskId === planId) throw usageError('--task names the plan\'s own id: give the id of one of its 素材追投 tasks (qianchuan heat-tasks lists them; a plan is switched with qianchuan plan-switch)');
    if (opts.to !== ON && opts.to !== OFF) throw usageError('--to is required: on (继续调控) or off (暂停调控)');
    const to = opts.to;
    const optType = to === ON ? OPT_ENABLE : OPT_PAUSE;
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const day = beijingDate(0, ctx.now?.() ?? Date.now());
        const read = (reuse) => readHeatTasks(t, account, { planId, day, status: ALL, taskIds: [taskId], pageSize: TARGET_PAGE_SIZE, maxPages: LIST_PAGES, metrics: WRITE_READ_METRICS, allowOverall: true, ...reuse });
        const listing = await read({});
        const warnings = [];
        const before = findHeatTask(listing, taskId);
        const beforeState = switchState(before);
        const checks = switchChecks(before, listing, taskId, planId, to);
        for (const w of checks.warnings) { warnings.push(`task ${taskId}: ${w}`); ctx.note?.(`note: task ${taskId}: ${w}`); }
        const fromSystemPaused = beforeState.systemPaused === true && to === ON && checks.blocked.length === 0;
        const plans = [{
            id: taskId, current: beforeState.value, desired: to, noChange: checks.noChange,
            ...(checks.blocked.length ? { blocked: checks.blocked } : {
                previewDetail: checks.noChange ? `task ${taskId} already reads ${to}`
                    : `will ${to === ON ? 'start again' : 'pause'} 素材追投 task ${taskId} of plan ${planId} (${WORDS[to]}${fromSystemPaused ? '；原状态为「系统暂停」' : ''})${checks.warnings.length ? ' — see warnings' : ''}`,
            }),
        }];
        let parts = null;
        const request = () => {
            parts = planWriteParts(account, OPERATION_PATH, switchBody(taskId, to));
            return parts;
        };
        let lastRead = null;
        let reads = 1;
        const readBackOnce = async (asked) => {
            lastRead = await read({ config: listing.config, plan: listing.plan });
            return new Map(asked.map((p) => [p.id, { value: switchValue(findHeatTask(lastRead, p.id)) }]));
        };
        // A refusal — status_code not 0 (watchRefusal), or the entry of data.results naming the task with flag false — applied nothing: the read-back is not waited for then.
        let flagRefused = false;
        const { flag: refusal, send } = watchRefusal(async () => {
            const sent = await sendWrite(t, site, buildPlanWrite(request()));
            flagRefused = refusedByFlags(sent.data, [taskId]);
            return sent;
        });
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'batch_update_operation', attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseOperationAnswer,
            verify: patientVerify(readBackOnce, (p, observed) => observed !== undefined && observed.value === p.current, { pause: ctx.sleep, refused: () => refusal.refused || flagRefused, onReads: (n) => { reads = n; } }),
            readValue: (o) => o.value,
            maxTargets: 1,
        });
        if (fromSystemPaused) {
            outcome.notes = [
                ...(outcome.notes ?? []),
                `task ${taskId} 原状态为「系统暂停」${beforeState.value}，${opts.execute ? '本次' : '预览'}按「${WORDS[ON]}」(optType ${OPT_ENABLE}) 恢复开启`,
            ];
        }
        const wrote = outcome.platformWrites > 0;
        const unsettled = outcome.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);
        return finishWrite({
            site, command: 'heat-switch', execute: opts.execute, run: outcome, ctx,
            extra: {
                to, optType, plan: listing.plan, day,
                task: taskSummary(before),
                listing: {
                    total: listing.total, returned: listing.returned, complete: listing.complete, readToEnd: listing.readToEnd, status: ALL,
                    ...(listing.incompleteBecause ? { incompleteBecause: listing.incompleteBecause } : {}), ...(listing.unrecognised ? { unrecognised: listing.unrecognised } : {}),
                },
                ...(warnings.length ? { warnings } : {}),
                ...(lastRead === null ? {} : { readBack: { task: taskSummary(findHeatTask(lastRead, taskId)), ...(reads > 1 ? { reads } : {}) } }),
                evidence: parts === null ? null : to === ON ? {
                    grade: 'A', seenOnTheWire: true, caller: 'row',
                    basis: 'request body captured on wire 2026-12-07 (rec-resume-system-paused.json blockedRaw[0], native UI 「继续调控」 on an adOptType 4 / adDeliveryType 52 系统暂停 task): POST /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID, type: 1 }], optType: 1 }; response blocked so answer reading stays grade B (module 117122 / 203714)',
                } : {
                    grade: 'B', seenOnTheWire: false, caller: 'row',
                    basis: `the 调控 tab's row 「${WORDS[to]}」 builds exactly this request (uni-pmc as served 2026-12-02: index~28.65decaa5.js module 117122 @32930, submit @33922 → index~161.d0f3e9d8.js module 203714 @10196 → batch_update_operation; OperationType index~104.1527ff29.js @20656)`,
                },
                ...(wrote && unsettled
                    ? { next: 'read the task first (qianchuan heat-tasks --id <plan> --status all-including-deleted) and look at it in the 调控 tab: it may or may not have been switched. Nothing was retried' } : {}),
            },
        });
    } finally {
        t.close();
    }
}
