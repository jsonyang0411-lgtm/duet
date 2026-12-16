// `qianchuan boost-edit` (WRITE: a preview unless --execute): change the 调控总预算 and / or the 调控时长 of a running 一键起量 task of ONE 全域推广 · 推直播间 plan — the plan detail's
// 「调控」 tab → 「一键调速」 inline pencil editors on the budget and duration cells (QC-16).
//
// EVIDENCE GRADE A (SEEN ON THE WIRE 2026-12-03, docs/VALIDATION.md):
//   - Budget edit (4 captures: 230-boost-edit-400-2h, boost-edit-300-2-1941, boost-edit-500-3-1944, boost-edit-700--2007):
//       POST /ad/api/pmc/v1/batch_update_budget?aavid&gfversion
//       { "ForceAsync": false, "AdsData": [{ "AdId": "<task id>", "AdBudget": <yuan × 100000> }] }
//       → { "data": { "isAsync": false, "taskId": "0", "results": [{ "objId": "<task id>", "status": 2, "extra": {} }] }, "status_code": 0, "message": "success" }
//   - Duration edit (3 captures: 230-boost-edit-400-2h, boost-edit-300-2-1941, boost-edit-500-3-1944):
//       POST /ad/api/pmc/v1/batch_update_schedule_type?aavid&gfversion
//       { "ForceAsync": false, "AdsData": [{ "AdId": "<task id>", "Schedule": { "ScheduleType": 2, "EndTime": <startTime + newDurationSeconds> } }] }
//       → { "data": { "isAsync": false, "taskId": "0", "results": [{ "objId": "<task id>", "status": 2, "extra": {} }] }, "status_code": 0, "message": "success" }
//
// SERIAL EXECUTION: when both --budget and --duration are given and both differ from the task's current values, the two requests run STRICTLY SERIALLY (budget first, then duration) — each in
// its own runWritePlan (one sendWrite per run, never retried, wall 76 / login 77 stops immediately without sending the second request). The platform rejects concurrent writes on the same plan
// (code 8063: 存在正在处理的全域投放项目, 请稍后重试).
// STATE AND READ-BACK: the plan's detail (全域 推直播间, not deleted, budget cap) and the 调控 tab's 一键调速 list (boost-common.mjs readLiveRaiseTasks). Read-back re-reads the same list
// patiently (2.5, 4, 6 s while the row still reads as before; skipped on refusal) and checks budgetUnits / endTime. The list is read to its end (boost-common.mjs readAllLiveRaiseTasks): a task
// that is not among the rows of a list read only in part is said to be "not in the pages read", never "not in the list".
// VALUES: current / desired (and so `restore`) are what --budget / --duration take: yuan ("300") and hours ("1.5"). A value this command could not set back (a budget under 100 yuan or with
// more than two decimals, a span that is not 0.5 to 24 h in half hours) is said in brackets, so no restore is offered for it.
// WHAT IS CHECKED BEFORE A WRITE: a lock (editOperation / budgetEditOperation editable false) only blocks a field that is to CHANGE; a new EndTime that is not after the present moment is
// BLOCKED (it would end the task at once: that is boost-stop's); a task that reads ended, deleted or failed (41) is not edited. Each step watches the field it does not write (the budget
// step the endTime, the duration step the budget): a change there is CHANGED_WITH_SIDE_EFFECT. `isAsync` true in an answer is said (stderr, steps.<step>.isAsync): the read-back decides.
// `steps.<step>.readBack` is what THAT step's read-back showed; the top `readBack` is the read after the last write that was sent (`after`), and is absent when that write was not read back.

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, safeText, sendWrite, summarize, writeAttempts } from '../../write-plan.mjs';
import {
    OVERALL_LIVE_INFERRED,
    BUDGET_MIN_UNITS, PATHS, boostShape, editBudgetBody, editScheduleBody, liveListCoverage, parseBoostBudget, parseBoostDuration, readAllLiveRaiseTasks, readBoostState, unitsYuan,
} from './boost-common.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { budgetUnits } from './plan-budget.mjs';
import { ID_HINT, OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { parseScheduleAnswer } from './plan-edit-common.mjs';
import { MAR_GOAL_LIVE, isOverallPlan } from './plan-state.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const NOT_LISTED = '(not in the 一键调速 list)';

export const options = {
    id: { type: 'string' }, task: { type: 'string' }, budget: { type: 'string' }, duration: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan boost-edit — change the budget and / or duration of a live plan's running 一键起量 task (调控 → 一键调速行内编辑) (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 in its overall scene)
  --task <id>          (optional) the 一键起量 task id (digits; ONE). Left out: the one running task in the plan's 一键调速 list
  --budget <yuan>      new 调控总预算 in yuan (plain digits, at most two decimals, at least 100, not above the plan's daily budget)
  --duration <hours>   new 调控时长 in hours (0.5 to 24 in steps of 0.5; sets EndTime = task startTime + new duration)
                       Give --budget, --duration, or both.
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the plan detail's 调控 tab → 一键调速 table's inline pencil editors on the 调控预算 and 调控时长 cells. Raising the budget SPENDS MONEY (extra independent budget).
Requests (SEEN ON THE WIRE 2026-12-03, evidence grade A):
  budget:   POST ${PATHS.updateBudget} { ForceAsync: false, AdsData: [{ AdId: <task id>, AdBudget: <yuan × 100000> }] }
  duration: POST ${PATHS.updateSchedule} { ForceAsync: false, AdsData: [{ AdId: <task id>, Schedule: { ScheduleType: 2, EndTime: <startTime + durationSeconds> } }] }
When both change, the two requests run STRICTLY SERIALLY (budget first, read back, then duration — the platform refuses concurrent writes with code 8063). A refusal, wall (76), login loss (77)
or unverified budget step stops immediately before the duration step is sent. Each request is sent once and never retried.
Before the write (a preview reads the same): the plan's detail (must be a non-deleted 全域 推直播间 plan; budget capped by the plan's daily budget) and the 调控 tab's 一键调速 list
(boost-common.mjs readAllLiveRaiseTasks: read to its end, 10 rows a page). BLOCKED, nothing sent: a deleted or non-live or 乘方 plan; no running task (or more than one without --task); a task that
is already ended, deleted or failed (41 调控失败); a row whose editOperation reads editable false when something is to change, or whose budgetEditOperation reads editable false when the budget is
to change; missing startTime when changing duration; a new EndTime (startTime + duration) that is not after the present moment (it would end the task: use qianchuan boost-stop); budget above
the plan's own budget. Values that already match need nothing (NO_CHANGE_NEEDED), whatever the locks read. Read-back re-reads the 一键调速 list patiently (2.5, 4, 6 s while unchanged; skipped on
refusal) and checks budgetUnits and endTime; each step also checks that the field it does not write stayed (else CHANGED_WITH_SIDE_EFFECT). The values shown (and restore) are yuan and hours as
--budget / --duration take them; steps.<step>.readBack is that step's own read-back, and the top readBack says which step it was read after.

Availability (four levels): (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers in the captured shapes;
(3) real execution authorized: NO; (4) really run and read back by this command: NO. Evidence grade A (both requests and answers were captured on the real platform on 2026-12-03).
${OUTCOMES_HELP}`;

const summaryOf = (task) => (task === null ? null : {
    id: task.id, name: task.name, budgetYuan: task.budgetUnits === null ? null : unitsYuan(task.budgetUnits),
    startTime: task.startTime, endTime: task.endTime, deliveryType: task.deliveryType, deliveryName: task.deliveryName, running: task.running,
});

/**
 * A task's budget as runWritePlan compares it: the yuan text --budget takes ("300", "123.45"), so a restore can be given back as it is. A budget --budget could not set (under 100 yuan, or
 * finer than a cent) is said in brackets — the base offers no restore for a bracketed value.
 */
export function budgetValue(row) {
    if (row === null) return NOT_LISTED;
    if (row.budgetUnits === null) return '(no budget)';
    const units = BigInt(row.budgetUnits);
    if (units < BigInt(BUDGET_MIN_UNITS) || units % 1000n !== 0n) return `(${unitsYuan(row.budgetUnits)} yuan: not a budget --budget can set)`;
    return unitsYuan(row.budgetUnits);
}

/**
 * A task's duration as runWritePlan compares it: the hours text --duration takes ("2", "1.5") when endTime - startTime is 0.5 to 24 h in half hours; anything else in brackets (no restore is
 * offered for it).
 */
export function durationValue(row) {
    if (row === null) return NOT_LISTED;
    if (row.endTime === null) return '(no endTime)';
    if (row.startTime === null) return `(end ${row.endTime}: no startTime, so not a duration --duration can set)`;
    const span = BigInt(row.endTime) - BigInt(row.startTime);
    if (span < 1800n || span > 86400n || span % 1800n !== 0n) return `(end ${row.endTime}, ${span} s after the start: not a duration --duration can set)`;
    const halfHours = Number(span / 1800n);
    return halfHours % 2 === 0 ? String(halfHours / 2) : `${Math.floor(halfHours / 2)}.5`;
}

/** Compute the target Unix EndTime from a task's startTime (digits) and new duration in seconds, or null when not computable as a positive safe integer. */
export function targetEndTime(startTime, durationSeconds) {
    if (typeof startTime !== 'string' || !/^\d{1,32}$/.test(startTime)) return null;
    if (!Number.isSafeInteger(durationSeconds) || durationSeconds <= 0) return null;
    const end = BigInt(startTime) + BigInt(durationSeconds);
    if (end <= 0n || end > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(end);
}

/** Check whether a batch_update_budget / batch_update_schedule_type answer refused the task by status 3 or error words. */
function stepRefusedByResult(data, taskId) {
    const rows = Array.isArray(data?.results) ? data.results : null;
    if (rows === null || rows.length === 0) return false;
    return rows.every((r) => r !== null && typeof r === 'object' && String(r.objId ?? '') === taskId && (r.status === 3 || (r.status !== 2 && typeof r.error?.errorMessage === 'string' && r.error.errorMessage.trim() !== '')));
}

/** Combine two serial runWritePlan outcomes (budget then duration) into one run object for finishWrite. */
export function combineEditRuns(firstRun, secondRun, { execute }) {
    const items = [...firstRun.items, ...secondRun.items];
    const notes = [...new Set([...(firstRun.notes ?? []), ...(secondRun.notes ?? [])])];
    const sent = [firstRun, secondRun].filter((r) => r.platformWrites > 0).map((r) => r.sentAsDescribed);
    const sentAsDescribed = sent.includes(false) ? false : sent.length > 0 && sent.every((x) => x === true) ? true : undefined;
    return {
        items, summary: summarize(items), executed: Boolean(execute),
        platformWrites: firstRun.platformWrites + secondRun.platformWrites,
        anomalies: [...(firstRun.anomalies ?? []), ...(secondRun.anomalies ?? [])],
        restore: [...(firstRun.restore ?? []), ...(secondRun.restore ?? [])],
        stop: secondRun.stop ?? firstRun.stop ?? null,
        ...(firstRun.request ? { request: firstRun.request } : secondRun.request ? { request: secondRun.request } : {}),
        ...(sentAsDescribed === undefined ? {} : { sentAsDescribed }),
        ...(notes.length ? { notes } : {}),
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists; the account option first.
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan whose 一键起量 task is to be edited', ID_HINT);
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    const taskOpt = opts.task === undefined ? null : parseIdList(opts.task, { name: 'task', max: 1 })[0];
    if (taskOpt === planId) throw usageError('--task names the plan\'s own id: give the id of its 一键起量 task (or leave --task out to edit the running task)');
    const budget = opts.budget === undefined ? null : parseBoostBudget(opts.budget);
    const duration = opts.duration === undefined ? null : parseBoostDuration(opts.duration);
    if (budget === null && duration === null) throw usageError('give at least one of --budget or --duration');
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const before = await readBoostState(t, account, planId);
        const { state } = before;
        const blocked = [];
        if (state.deleted) blocked.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan's 一键起量 task cannot be edited`);
        if (state.marGoal !== MAR_GOAL_LIVE) {
            blocked.push(`the plan is ${state.kind === 'product' ? 'a 推商品 plan' : 'a plan of another kind'} (marGoal ${state.marGoal}); boost-edit is built for a 全域 推直播间 plan's 一键调速 tasks only`);
        }
        // 乘方推直播间计划：一键调速列表读乘方数据集（2026-12-15 实抓）；改预算 / 时长请求按全域构造推断（OVERALL_LIVE_INFERRED）
        const overallLive = state.marGoal === MAR_GOAL_LIVE && isOverallPlan(state);
        if (overallLive) ctx.note?.(`note: ${OVERALL_LIVE_INFERRED}`);
        let planBudget = null;
        if (typeof state.budget === 'string' && /^\d+$/.test(state.budget)) planBudget = budgetUnits(state, `计划 ${planId} 的日预算`);
        if (budget !== null && planBudget !== null && BigInt(budget.unitsText) > BigInt(planBudget)) {
            blocked.push(`the 调控总预算 ${budget.text} yuan is above the plan's own daily budget ${unitsYuan(planBudget)} yuan (the page: 不得超出全域投放预算，请正确填写)`);
        }
        let listing = null;
        let task = null;
        if (blocked.length === 0) {
            listing = await readAllLiveRaiseTasks(t, account, planId, { overall: overallLive });
            if (taskOpt !== null) {
                task = listing.tasks.find((x) => x.id === taskOpt) ?? null;
                if (task === null && !listing.complete) blocked.push(`task ${taskOpt} is not among the rows read of plan ${planId}'s 一键调速 list, which was not read to its end (${liveListCoverage(listing)}): it may be further down; nothing is sent — read the list with qianchuan boost-tasks`);
                else if (task === null) blocked.push(`task ${taskOpt} is not in plan ${planId}'s 一键调速 list (${listing.tasks.length} listed for ${listing.day}): nothing is sent`);
            } else {
                const running = listing.tasks.filter((x) => x.running);
                if (running.length === 1) [task] = running;
                else if (running.length === 0 && !listing.complete) blocked.push(`no running 一键起量 task is among the rows read of plan ${planId}'s 一键调速 list, which was not read to its end (${liveListCoverage(listing)}): one may be further down; nothing is sent — read the list with qianchuan boost-tasks and pass --task <id>`);
                else if (running.length === 0) blocked.push(`no running 一键起量 task is in plan ${planId}'s 一键调速 list (${listing.tasks.length} listed for ${listing.day}, none running): nothing is sent`);
                else blocked.push(`plan ${planId}'s 一键调速 list shows ${running.length} running tasks (${running.map((x) => x.id).join(', ')}): pass --task <id> to pick one; nothing is sent`);
            }
        }
        let newEndTime = null;
        if (blocked.length === 0 && task !== null) {
            if (task.deleted) blocked.push(`task ${task.id} reads as deleted (已删除): it cannot be edited`);
            else if (task.ended) blocked.push(`task ${task.id} reads as ended (adDeliveryType ${task.deliveryType}${task.deliveryName ? ` ${task.deliveryName}` : ''}): an ended task cannot be edited`);
            else if (task.failed) blocked.push(`task ${task.id} reads as failed (adDeliveryType ${task.deliveryType}${task.deliveryName ? ` ${task.deliveryName}` : ''}; 调控失败): a failed task cannot be edited`);
            if (duration !== null) {
                newEndTime = targetEndTime(task.startTime, duration.seconds);
                if (newEndTime === null) blocked.push(`task ${task.id}'s row carries no usable startTime, so the new EndTime (startTime + ${duration.text}h) cannot be computed: nothing is sent`);
            }
            // What is to CHANGE is known before the locks are read: a lock on a field that already reads as asked blocks nothing (and a run that changes nothing needs nothing).
            const budgetDiffers = budget !== null && task.budgetUnits !== String(budget.units);
            const durationDiffers = duration !== null && newEndTime !== null && task.endTime !== String(newEndTime);
            if ((budgetDiffers || durationDiffers) && task.editOperation?.editable === false) {
                const why = task.editOperation.msg ? `: ${safeText(task.editOperation.msg, [task.id, planId]).slice(0, 200)}` : '';
                blocked.push(`the platform says task ${task.id} cannot be edited (operation.editOperation.editable false${why}): nothing is sent`);
            }
            if (budgetDiffers && task.budgetEditOperation?.editable === false) {
                const why = task.budgetEditOperation.msg ? `: ${safeText(task.budgetEditOperation.msg, [task.id, planId]).slice(0, 200)}` : '';
                blocked.push(`the platform says task ${task.id}'s budget cannot be edited (operation.budgetEditOperation.editable false${why}): nothing is sent`);
            }
            // An EndTime that is not after the present moment is not a shorter task but an ended one (what the platform does with it was never seen): that is boost-stop's, said as such.
            const nowSeconds = Math.floor((ctx.now?.() ?? Date.now()) / 1000);
            if (durationDiffers && newEndTime <= nowSeconds) {
                blocked.push(`the new EndTime ${newEndTime} (task ${task.id}'s startTime + ${duration.text}h) is not after the present moment (${nowSeconds}): the task would be over at once. `
                    + 'Nothing is sent: to end the task use qianchuan boost-stop, or give a duration that ends later');
            }
        }
        const targetId = task?.id ?? taskOpt ?? planId;
        const needBudget = blocked.length === 0 && budget !== null && task.budgetUnits !== String(budget.units);
        const needDuration = blocked.length === 0 && duration !== null && task.endTime !== String(newEndTime);
        const wantBudgetStep = budget !== null && (blocked.length > 0 ? duration === null : (needBudget || !needDuration));
        const wantDurationStep = duration !== null && (blocked.length > 0 ? budget === null : (needDuration || !needBudget));
        // If blocked and both options were given, report one blocked item; if noChange for all requested options, report one noChange item.
        const bothChanged = blocked.length === 0 && needBudget && needDuration;
        const liveListSummary = listing === null ? null : {
            day: listing.day, listed: listing.tasks.length, running: listing.tasks.filter((x) => x.running).map((x) => x.id), total: listing.total, pages: listing.pages, complete: listing.complete,
        };
        const requestedValues = {
            ...(budget === null ? {} : { budgetYuan: budget.text, budgetUnits: budget.units }),
            ...(duration === null ? {} : { durationHours: duration.text, durationSeconds: duration.seconds, ...(newEndTime === null ? {} : { endTime: newEndTime }) }),
        };

        const runBudgetStep = async () => {
            const noChange = blocked.length === 0 && !needBudget;
            const current = task === null ? NOT_LISTED : budgetValue(task);
            const desired = budget.text;
            const stepPlan = {
                id: targetId, current, desired, noChange,
                ...(blocked.length ? { blocked } : {
                    previewDetail: noChange ? `task ${targetId}'s budget already reads ${desired} yuan` : `will change 一键起量 task ${targetId}'s 调控总预算 from ${current}${/^\(/.test(current) ? '' : ' yuan'} to ${desired} yuan`,
                }),
                // the field this step does not write: it must read the same afterwards
                ...(task === null ? {} : { watched: { endTime: task.endTime } }),
            };
            let parts = null;
            let answer = null;
            let lastRow = null;
            let readBack = false;
            let isAsync = null;
            let reads = 1;
            let resultRefused = false;
            const describe = () => { parts = planWriteParts(account, PATHS.updateBudget, editBudgetBody(task.id, budget.units)); return parts; };
            const { flag: refusal, send } = watchRefusal(async () => {
                const sent = await sendWrite(t, site, buildPlanWrite(describe()));
                answer = boostShape(sent.envelope);
                resultRefused = stepRefusedByResult(sent.data, task.id);
                isAsync = typeof sent.data?.isAsync === 'boolean' ? sent.data.isAsync : null;
                return sent;
            });
            const readBackOnce = async () => {
                const read = await readAllLiveRaiseTasks(t, account, planId, { untilId: task.id, overall: overallLive });
                lastRow = read.tasks.find((x) => x.id === task.id) ?? null;
                readBack = true;
                const value = lastRow === null && !read.complete ? `(not among the rows read of the 一键调速 list: ${liveListCoverage(read)})` : budgetValue(lastRow);
                return new Map([[targetId, { value, ...(lastRow === null ? {} : { endTime: lastRow.endTime }) }]]);
            };
            const runOutcome = await runWritePlan({
                execute: opts.execute, plans: [stepPlan], idKind: 'adId', endpointName: 'batch_update_budget', attempts: () => writeAttempts(t),
                describeRequest: describe,
                send,
                parse: parseScheduleAnswer,
                verify: patientVerify(readBackOnce, (p, obs) => obs !== undefined && obs.value === p.current, { pause: ctx.sleep, refused: () => refusal.refused || resultRefused, onReads: (n) => { reads = n; } }),
                readValue: (o) => o.value, watchFields: ['endTime'],
                restorable: true, maxTargets: 1,
            });
            if (isAsync === true) ctx.note?.('note: the platform says it processes this budget change asynchronously (isAsync true): nothing is acknowledged by that alone, and the read-back may still show the old budget — read the 一键调速 list again later.');
            return { run: runOutcome, parts, answer, lastRow, reads, readBack, isAsync };
        };

        // `budgetNow`: the budget the task reads when this step starts (after the budget step, what ITS read-back showed) — the field this step must leave alone.
        const runDurationStep = async (budgetNow = task?.budgetUnits ?? null) => {
            const noChange = blocked.length === 0 && !needDuration;
            const current = task === null ? NOT_LISTED : durationValue(task);
            const desired = duration.text;
            const stepPlan = {
                id: targetId, current, desired, noChange,
                ...(blocked.length ? { blocked } : {
                    previewDetail: noChange ? `task ${targetId}'s duration already reads ${desired}h (end ${newEndTime})`
                        : `will change 一键起量 task ${targetId}'s 调控时长 from ${current}${/^\(/.test(current) ? '' : `h (end ${task.endTime})`} to ${desired}h (end ${newEndTime})`,
                }),
                ...(task === null ? {} : { watched: { budgetUnits: budgetNow } }),
            };
            let parts = null;
            let answer = null;
            let lastRow = null;
            let readBack = false;
            let isAsync = null;
            let reads = 1;
            let resultRefused = false;
            const describe = () => { parts = planWriteParts(account, PATHS.updateSchedule, editScheduleBody(task.id, newEndTime)); return parts; };
            const { flag: refusal, send } = watchRefusal(async () => {
                const sent = await sendWrite(t, site, buildPlanWrite(describe()));
                answer = boostShape(sent.envelope);
                resultRefused = stepRefusedByResult(sent.data, task.id);
                isAsync = typeof sent.data?.isAsync === 'boolean' ? sent.data.isAsync : null;
                return sent;
            });
            const readBackOnce = async () => {
                const read = await readAllLiveRaiseTasks(t, account, planId, { untilId: task.id, overall: overallLive });
                lastRow = read.tasks.find((x) => x.id === task.id) ?? null;
                readBack = true;
                let value = lastRow === null && !read.complete ? `(not among the rows read of the 一键调速 list: ${liveListCoverage(read)})` : durationValue(lastRow);
                // the hours are the requested ones only when the END is the one that was sent (a start that moved would give the same span with another end)
                if (lastRow !== null && value === desired && lastRow.endTime !== String(newEndTime)) value = `(${value}h, but its end ${lastRow.endTime} is not the requested ${newEndTime})`;
                return new Map([[targetId, { value, ...(lastRow === null ? {} : { budgetUnits: lastRow.budgetUnits }) }]]);
            };
            const runOutcome = await runWritePlan({
                execute: opts.execute, plans: [stepPlan], idKind: 'adId', endpointName: 'batch_update_schedule_type', attempts: () => writeAttempts(t),
                describeRequest: describe,
                send,
                parse: parseScheduleAnswer,
                verify: patientVerify(readBackOnce, (p, obs) => obs !== undefined && obs.value === p.current, { pause: ctx.sleep, refused: () => refusal.refused || resultRefused, onReads: (n) => { reads = n; } }),
                readValue: (o) => o.value, watchFields: ['budgetUnits'],
                restorable: true, maxTargets: 1,
            });
            if (isAsync === true) ctx.note?.('note: the platform says it processes this duration change asynchronously (isAsync true): nothing is acknowledged by that alone, and the read-back may still show the old end — read the 一键调速 list again later.');
            return { run: runOutcome, parts, answer, lastRow, reads, readBack, isAsync };
        };
        /** What a step says of itself: its own read-back (only when it really read), and what the answer said of isAsync. */
        const stepFacts = (x) => ({
            ...(x.answer ? { answerShape: x.answer, isAsync: x.isAsync } : {}), ...(x.reads > 1 ? { reads: x.reads } : {}),
            ...(x.readBack ? { readBack: { task: summaryOf(x.lastRow) } } : {}),
        });

        let finalRun;
        const steps = {};
        // The read-back the top-level `readBack` shows: the one made after the LAST write that was sent — a later write that was not read back (a wall, a lost login) leaves none to show.
        let finalRead = null;
        const answers = {};
        const evidenceBasis = [];

        if (bothChanged) {
            // Strictly serial: budget step first, read back, then duration step only if budget succeeded (and never after wall 76 / login 77).
            const b = await runBudgetStep();
            steps.budget = {
                endpoint: PATHS.updateBudget, outcome: b.run.items[0].outcome, platformWrites: b.run.platformWrites,
                ...(b.run.request ? { request: b.run.request } : {}), ...stepFacts(b),
            };
            if (b.answer) answers.budget = b.answer;
            if (b.readBack) finalRead = { after: 'budget', row: b.lastRow };
            evidenceBasis.push('batch_update_budget (captured 4 times on 2026-12-03)');

            const bOutcome = b.run.items[0].outcome;
            const proceed = !opts.execute || (b.run.stop === null && bOutcome === OUTCOME.VERIFIED_SUCCESS);
            if (proceed) {
                const d = await runDurationStep(b.lastRow?.budgetUnits ?? task.budgetUnits);
                steps.duration = {
                    endpoint: PATHS.updateSchedule, outcome: d.run.items[0].outcome, platformWrites: d.run.platformWrites,
                    ...(d.run.request ? { request: d.run.request } : {}), ...stepFacts(d),
                };
                if (d.answer) answers.duration = d.answer;
                if (d.readBack) finalRead = { after: 'duration', row: d.lastRow };
                else if (d.run.platformWrites > 0) {
                    finalRead = null;
                    steps.duration.readBack = null;
                    steps.duration.note = 'the duration write was sent but not read back (the run stopped): what the task reads now is not known — the budget step\'s read-back is from BEFORE this write';
                }
                evidenceBasis.push('batch_update_schedule_type (captured 3 times on 2026-12-03)');
                finalRun = combineEditRuns(b.run, d.run, { execute: opts.execute });
            } else {
                const why = b.run.stop ? `stopped by ${b.run.stop.kind} during the budget step` : `the budget step ended ${bOutcome}, not VERIFIED_SUCCESS`;
                steps.duration = { endpoint: PATHS.updateSchedule, sent: false, reason: `${why}; duration edit was not sent` };
                if (b.run.stop) {
                    finalRun = b.run;
                } else {
                    const skippedItem = {
                        targetKind: 'adId', targetId, outcome: OUTCOME.FAILED,
                        detail: `not sent (${why}): duration edit was skipped`, currentValue: durationValue(task), desiredValue: duration.text,
                        unlocated: false, blocked: true, notSent: true,
                    };
                    const items = [...b.run.items, skippedItem];
                    finalRun = { ...b.run, items, summary: summarize(items) };
                }
            }
        } else if (blocked.length > 0 && budget !== null && duration !== null) {
            const b = await runBudgetStep();
            finalRun = b.run;
        } else if (wantBudgetStep && !wantDurationStep) {
            const b = await runBudgetStep();
            finalRun = b.run;
            if (b.answer) answers.budget = b.answer;
            if (b.readBack) finalRead = { after: 'budget', row: b.lastRow };
            if (b.parts) evidenceBasis.push('batch_update_budget (captured 4 times on 2026-12-03)');
            steps.budget = {
                endpoint: PATHS.updateBudget, outcome: b.run.items[0].outcome, platformWrites: b.run.platformWrites,
                ...(b.run.request ? { request: b.run.request } : {}), ...stepFacts(b),
            };
        } else if (wantDurationStep && !wantBudgetStep) {
            const d = await runDurationStep();
            finalRun = d.run;
            if (d.answer) answers.duration = d.answer;
            if (d.readBack) finalRead = { after: 'duration', row: d.lastRow };
            if (d.parts) evidenceBasis.push('batch_update_schedule_type (captured 3 times on 2026-12-03)');
            steps.duration = {
                endpoint: PATHS.updateSchedule, outcome: d.run.items[0].outcome, platformWrites: d.run.platformWrites,
                ...(d.run.request ? { request: d.run.request } : {}), ...stepFacts(d),
            };
        } else {
            // Both given, neither needs a change (NO_CHANGE_NEEDED).
            const b = await runBudgetStep();
            finalRun = b.run;
            steps.budget = { endpoint: PATHS.updateBudget, outcome: OUTCOME.NO_CHANGE_NEEDED, platformWrites: 0 };
            steps.duration = { endpoint: PATHS.updateSchedule, outcome: OUTCOME.NO_CHANGE_NEEDED, platformWrites: 0 };
        }

        const wrote = finalRun.platformWrites > 0;
        const unsettled = finalRun.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);
        return finishWrite({
            site, command: 'boost-edit', execute: opts.execute, run: finalRun, ctx,
            extra: {
                plan: { id: planId, marGoal: state.marGoal, kind: state.kind, adlabScene: state.adlabScene, scene: state.scene, name: state.name, dailyBudgetYuan: planBudget === null ? null : unitsYuan(planBudget), deleted: state.deleted },
                task: summaryOf(task),
                requestedValues,
                ...(liveListSummary === null ? {} : { liveList: liveListSummary }),
                ...(Object.keys(steps).length ? { steps } : {}),
                ...(Object.keys(answers).length ? { answerShapes: answers } : {}),
                ...(finalRead === null ? {} : { readBack: { after: finalRead.after, task: summaryOf(finalRead.row) } }),
                evidence: evidenceBasis.length === 0 ? null : overallLive ? {
                    grade: 'inferred', seenOnTheWire: false,
                    basis: `全域: the 调控 → 一键调速 inline editors were captured on 2026-12-03 (${evidenceBasis.join(' and ')}); on a 乘方 plan not captured — inferred from the same Vue component`,
                } : {
                    grade: 'A', seenOnTheWire: true,
                    basis: `the 调控 → 一键调速 inline editors were captured on the real platform on 2026-12-03: ${evidenceBasis.join(' and ')}`,
                },
                ...(overallLive ? { warnings: [OVERALL_LIVE_INFERRED] } : {}),
                ...(wrote && unsettled ? { next: 'read the plan\'s 一键调速 list in the 调控 tab before anything else: the task may or may not reflect the edit. Nothing was retried' } : {}),
            },
        });
    } finally {
        t.close();
    }
}
