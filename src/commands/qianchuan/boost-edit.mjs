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
// patiently (2.5, 4, 6 s while the row still reads as before; skipped on refusal) and checks budgetUnits / endTime.

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, safeText, sendWrite, summarize, writeAttempts } from '../../write-plan.mjs';
import {
    PATHS, boostShape, editBudgetBody, editScheduleBody, parseBoostBudget, parseBoostDuration, readBoostState, readLiveRaiseTasks, unitsYuan,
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

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间)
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
(boost-common.mjs readLiveRaiseTasks). BLOCKED, nothing sent: a deleted or non-live or 乘方 plan; no running task (or more than one without --task); a task that is already ended or deleted;
a row whose editOperation or budgetEditOperation reads editable false; missing startTime when changing duration; budget above the plan's own budget. Values that already match need nothing
(NO_CHANGE_NEEDED). Read-back re-reads the 一键调速 list patiently (2.5, 4, 6 s while unchanged; skipped on refusal) and checks budgetUnits and endTime.

Availability (four levels): (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers in the captured shapes;
(3) real execution authorized: NO; (4) really run and read back by this command: NO. Evidence grade A (both requests and answers were captured on the real platform on 2026-12-03).
${OUTCOMES_HELP}`;

const summaryOf = (task) => (task === null ? null : {
    id: task.id, name: task.name, budgetYuan: task.budgetUnits === null ? null : unitsYuan(task.budgetUnits),
    startTime: task.startTime, endTime: task.endTime, deliveryType: task.deliveryType, deliveryName: task.deliveryName, running: task.running,
});

/** Format a task's budget value for runWritePlan comparison. */
export function budgetValue(row) {
    if (row === null) return NOT_LISTED;
    if (row.budgetUnits === null) return '(no budget)';
    return `${unitsYuan(row.budgetUnits)} yuan`;
}

/** Format a task's duration + endTime value for runWritePlan comparison. */
export function durationValue(row) {
    if (row === null) return NOT_LISTED;
    if (row.endTime === null) return '(no endTime)';
    if (row.startTime === null) return `end ${row.endTime}`;
    const span = Number(BigInt(row.endTime) - BigInt(row.startTime));
    if (!Number.isSafeInteger(span) || span <= 0) return `end ${row.endTime}`;
    const hours = span % 3600 === 0 ? String(span / 3600) : (span / 3600).toFixed(4).replace(/0+$/, '');
    return `${hours}h (end ${row.endTime})`;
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
        } else if (isOverallPlan(state)) {
            blocked.push(`the plan is a 乘方 plan (adlabScene ${state.adlabScene}); boost-edit reads the 全域 推直播间 plan's 一键调速 list only`);
        }
        let planBudget = null;
        if (typeof state.budget === 'string' && /^\d+$/.test(state.budget)) planBudget = budgetUnits(state, `计划 ${planId} 的日预算`);
        if (budget !== null && planBudget !== null && BigInt(budget.unitsText) > BigInt(planBudget)) {
            blocked.push(`the 调控总预算 ${budget.text} yuan is above the plan's own daily budget ${unitsYuan(planBudget)} yuan (the page: 不得超出全域投放预算，请正确填写)`);
        }
        let listing = null;
        let task = null;
        if (blocked.length === 0) {
            listing = await readLiveRaiseTasks(t, account, planId);
            if (taskOpt !== null) {
                task = listing.tasks.find((x) => x.id === taskOpt) ?? null;
                if (task === null) blocked.push(`task ${taskOpt} is not in plan ${planId}'s 一键调速 list (${listing.tasks.length} listed for ${listing.day}): nothing is sent`);
            } else {
                const running = listing.tasks.filter((x) => x.running);
                if (running.length === 1) [task] = running;
                else if (running.length === 0) blocked.push(`no running 一键起量 task is in plan ${planId}'s 一键调速 list (${listing.tasks.length} listed for ${listing.day}, none running): nothing is sent`);
                else blocked.push(`plan ${planId}'s 一键调速 list shows ${running.length} running tasks (${running.map((x) => x.id).join(', ')}): pass --task <id> to pick one; nothing is sent`);
            }
        }
        let newEndTime = null;
        if (blocked.length === 0 && task !== null) {
            if (task.deleted) blocked.push(`task ${task.id} reads as deleted (已删除): it cannot be edited`);
            else if (task.ended) blocked.push(`task ${task.id} reads as ended (adDeliveryType ${task.deliveryType}${task.deliveryName ? ` ${task.deliveryName}` : ''}): an ended task cannot be edited`);
            if (task.editOperation?.editable === false) {
                const why = task.editOperation.msg ? `: ${safeText(task.editOperation.msg, [task.id, planId]).slice(0, 200)}` : '';
                blocked.push(`the platform says task ${task.id} cannot be edited (operation.editOperation.editable false${why}): nothing is sent`);
            }
            if (budget !== null && task.budgetEditOperation?.editable === false) {
                const why = task.budgetEditOperation.msg ? `: ${safeText(task.budgetEditOperation.msg, [task.id, planId]).slice(0, 200)}` : '';
                blocked.push(`the platform says task ${task.id}'s budget cannot be edited (operation.budgetEditOperation.editable false${why}): nothing is sent`);
            }
            if (duration !== null) {
                newEndTime = targetEndTime(task.startTime, duration.seconds);
                if (newEndTime === null) blocked.push(`task ${task.id}'s row carries no usable startTime, so the new EndTime (startTime + ${duration.text}h) cannot be computed: nothing is sent`);
            }
        }
        const targetId = task?.id ?? taskOpt ?? planId;
        const needBudget = blocked.length === 0 && budget !== null && task.budgetUnits !== String(budget.units);
        const needDuration = blocked.length === 0 && duration !== null && task.endTime !== String(newEndTime);
        const wantBudgetStep = budget !== null && (blocked.length > 0 ? duration === null : (needBudget || !needDuration));
        const wantDurationStep = duration !== null && (blocked.length > 0 ? budget === null : (needDuration || !needBudget));
        // If blocked and both options were given, report one blocked item; if noChange for all requested options, report one noChange item.
        const bothChanged = blocked.length === 0 && needBudget && needDuration;
        const liveListSummary = listing === null ? null : { day: listing.day, listed: listing.tasks.length, running: listing.tasks.filter((x) => x.running).map((x) => x.id) };
        const requestedValues = {
            ...(budget === null ? {} : { budgetYuan: budget.text, budgetUnits: budget.units }),
            ...(duration === null ? {} : { durationHours: duration.text, durationSeconds: duration.seconds, ...(newEndTime === null ? {} : { endTime: newEndTime }) }),
        };

        const runBudgetStep = async () => {
            const noChange = blocked.length === 0 && !needBudget;
            const current = task === null ? NOT_LISTED : budgetValue(task);
            const desired = `${budget.text} yuan`;
            const stepPlan = {
                id: targetId, current, desired, noChange,
                ...(blocked.length ? { blocked } : {
                    previewDetail: noChange ? `task ${targetId}'s budget already reads ${desired}` : `will change 一键起量 task ${targetId}'s 调控总预算 from ${current} to ${desired}`,
                }),
            };
            let parts = null;
            let answer = null;
            let lastRow = null;
            let reads = 1;
            let resultRefused = false;
            const describe = () => { parts = planWriteParts(account, PATHS.updateBudget, editBudgetBody(task.id, budget.units)); return parts; };
            const { flag: refusal, send } = watchRefusal(async () => {
                const sent = await sendWrite(t, site, buildPlanWrite(describe()));
                answer = boostShape(sent.envelope);
                resultRefused = stepRefusedByResult(sent.data, task.id);
                return sent;
            });
            const readBackOnce = async () => {
                lastRow = (await readLiveRaiseTasks(t, account, planId)).tasks.find((x) => x.id === task.id) ?? null;
                return new Map([[targetId, { value: budgetValue(lastRow) }]]);
            };
            const runOutcome = await runWritePlan({
                execute: opts.execute, plans: [stepPlan], idKind: 'adId', endpointName: 'batch_update_budget', attempts: () => writeAttempts(t),
                describeRequest: describe,
                send,
                parse: parseScheduleAnswer,
                verify: patientVerify(readBackOnce, (p, obs) => obs !== undefined && obs.value === p.current, { pause: ctx.sleep, refused: () => refusal.refused || resultRefused, onReads: (n) => { reads = n; } }),
                readValue: (o) => o.value,
                restorable: true, maxTargets: 1,
            });
            return { run: runOutcome, parts, answer, lastRow, reads };
        };

        const runDurationStep = async () => {
            const noChange = blocked.length === 0 && !needDuration;
            const current = task === null ? NOT_LISTED : durationValue(task);
            const desired = newEndTime === null ? `${duration.text}h` : `${duration.text}h (end ${newEndTime})`;
            const stepPlan = {
                id: targetId, current, desired, noChange,
                ...(blocked.length ? { blocked } : {
                    previewDetail: noChange ? `task ${targetId}'s duration already reads ${desired}` : `will change 一键起量 task ${targetId}'s 调控时长 from ${current} to ${desired}`,
                }),
            };
            let parts = null;
            let answer = null;
            let lastRow = null;
            let reads = 1;
            let resultRefused = false;
            const describe = () => { parts = planWriteParts(account, PATHS.updateSchedule, editScheduleBody(task.id, newEndTime)); return parts; };
            const { flag: refusal, send } = watchRefusal(async () => {
                const sent = await sendWrite(t, site, buildPlanWrite(describe()));
                answer = boostShape(sent.envelope);
                resultRefused = stepRefusedByResult(sent.data, task.id);
                return sent;
            });
            const readBackOnce = async () => {
                lastRow = (await readLiveRaiseTasks(t, account, planId)).tasks.find((x) => x.id === task.id) ?? null;
                return new Map([[targetId, { value: durationValue(lastRow) }]]);
            };
            const runOutcome = await runWritePlan({
                execute: opts.execute, plans: [stepPlan], idKind: 'adId', endpointName: 'batch_update_schedule_type', attempts: () => writeAttempts(t),
                describeRequest: describe,
                send,
                parse: parseScheduleAnswer,
                verify: patientVerify(readBackOnce, (p, obs) => obs !== undefined && obs.value === p.current, { pause: ctx.sleep, refused: () => refusal.refused || resultRefused, onReads: (n) => { reads = n; } }),
                readValue: (o) => o.value,
                restorable: true, maxTargets: 1,
            });
            return { run: runOutcome, parts, answer, lastRow, reads };
        };

        let finalRun;
        const steps = {};
        let finalRow = null;
        const answers = {};
        const evidenceBasis = [];

        if (bothChanged) {
            // Strictly serial: budget step first, read back, then duration step only if budget succeeded (and never after wall 76 / login 77).
            const b = await runBudgetStep();
            steps.budget = {
                endpoint: PATHS.updateBudget, outcome: b.run.items[0].outcome, platformWrites: b.run.platformWrites,
                ...(b.run.request ? { request: b.run.request } : {}), ...(b.answer ? { answerShape: b.answer } : {}), ...(b.reads > 1 ? { reads: b.reads } : {}),
            };
            if (b.answer) answers.budget = b.answer;
            if (b.lastRow) finalRow = b.lastRow;
            evidenceBasis.push('batch_update_budget (captured 4 times on 2026-12-03)');

            const bOutcome = b.run.items[0].outcome;
            const proceed = !opts.execute || (b.run.stop === null && bOutcome === OUTCOME.VERIFIED_SUCCESS);
            if (proceed) {
                const d = await runDurationStep();
                steps.duration = {
                    endpoint: PATHS.updateSchedule, outcome: d.run.items[0].outcome, platformWrites: d.run.platformWrites,
                    ...(d.run.request ? { request: d.run.request } : {}), ...(d.answer ? { answerShape: d.answer } : {}), ...(d.reads > 1 ? { reads: d.reads } : {}),
                };
                if (d.answer) answers.duration = d.answer;
                if (d.lastRow) finalRow = d.lastRow;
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
                        detail: `not sent (${why}): duration edit was skipped`, currentValue: durationValue(task), desiredValue: `${duration.text}h (end ${newEndTime})`,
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
            if (b.lastRow) finalRow = b.lastRow;
            if (b.parts) evidenceBasis.push('batch_update_budget (captured 4 times on 2026-12-03)');
            steps.budget = {
                endpoint: PATHS.updateBudget, outcome: b.run.items[0].outcome, platformWrites: b.run.platformWrites,
                ...(b.run.request ? { request: b.run.request } : {}), ...(b.answer ? { answerShape: b.answer } : {}), ...(b.reads > 1 ? { reads: b.reads } : {}),
            };
        } else if (wantDurationStep && !wantBudgetStep) {
            const d = await runDurationStep();
            finalRun = d.run;
            if (d.answer) answers.duration = d.answer;
            if (d.lastRow) finalRow = d.lastRow;
            if (d.parts) evidenceBasis.push('batch_update_schedule_type (captured 3 times on 2026-12-03)');
            steps.duration = {
                endpoint: PATHS.updateSchedule, outcome: d.run.items[0].outcome, platformWrites: d.run.platformWrites,
                ...(d.run.request ? { request: d.run.request } : {}), ...(d.answer ? { answerShape: d.answer } : {}), ...(d.reads > 1 ? { reads: d.reads } : {}),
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
                ...(finalRow === null ? {} : { readBack: { task: summaryOf(finalRow) } }),
                evidence: evidenceBasis.length === 0 ? null : {
                    grade: 'A', seenOnTheWire: true,
                    basis: `the 调控 → 一键调速 inline editors were captured on the real platform on 2026-12-03: ${evidenceBasis.join(' and ')}`,
                },
                ...(wrote && unsettled ? { next: 'read the plan\'s 一键调速 list in the 调控 tab before anything else: the task may or may not reflect the edit. Nothing was retried' } : {}),
            },
        });
    } finally {
        t.close();
    }
}
