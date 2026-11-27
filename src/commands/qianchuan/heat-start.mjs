// `qianchuan heat-start` (WRITE: a preview unless --execute): create ONE 素材追投 task on ONE 全域推广 · 推直播间 plan — the plan table's 调控工具 → 「素材/人群追投」 → 创建 (QC-16).
// It SPENDS MONEY: 放量追投 (--mode nobid) spends a TOTAL budget within a duration; 控成本追投 (--mode custom --goal deal) spends a DAILY budget every day until the task is ended. Ending a
// task is a separate command, `qianchuan heat-stop --id <plan> --task <task id>`; this command's own `restore` is empty on purpose (`restorable: false`).
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the
// page's front-end code reads; (3) real execution authorized — NO; (4) really executed and read back — NO. EVIDENCE GRADE B: the plan table's own code (uni-pmc as served 2026-11-25, cited in
// heat-common.mjs and below); no request of this command has been seen on the wire and no answer has been captured.
//
// THE REQUEST: POST /ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task?aavid&gfversion, JSON, keys in the page's order (heat-common.mjs createBody):
//   --mode nobid:               { MarGoal: 2, PrimaryAID, Scene: 2, SmartBidType: 7, <materials>, Budget, Duration, Name }
//   --mode custom --goal deal:  { MarGoal: 2, PrimaryAID, Scene: 2, SmartBidType: 0, <materials>, ExternalAction: 169, DeepExternalAction: 0, Budget, Bid, Name, [Audience] }
//   <materials>: --material live → AggregateCids: [<the row's aggregateCid>]; --material video → Mids: [ids], VideoLegoMids: [ids] (the same ids).
// --goal roi is refused (usage error): which ROI variant the page offers depends on flags none of whose requests has been seen.
//
// BEFORE THE WRITE (reads, made by the preview as well; a block stops at the stage it is found in, so a plan that cannot take a task is read no further):
//   1. the plan's detail (qianchuan campaign-detail's request): a 推直播间 plan, not deleted, of the 全域 table (a 乘方 plan's row is in the other table, which this command does not read), its
//      bid type (the live view to look in) and its budget;
//   2. get-whitelist (the flag map the modal reads) and the plan's ROW as the plan table's cell reads it — list-required (the table's search by the plan id, needRequestOptional true) and
//      list-optional (the table's modules for the view) — see heat-common.mjs: `assistTaskInfoMap["2"]` (showStatus 2, or a 「创建」 that is not visible and editable, BLOCKS with the
//      platform's reason: the page's own cell reads exactly this field), `aggregateCid` (--material live; a row without one BLOCKS), the 抖音号 (`roomInfo`), the row's budget;
//      the audience options BLOCK unless the flag roi2_live_add_assist_audience is true (the A/B value that also switches the field on cannot be read); with the flag
//      live_r2_assist_task_material_heat_quota a budget below 5 × bid BLOCKS (the page's danger);
//   3. the task itself: the videos' canMaterialHeat (a video the picker would not let be chosen BLOCKS, with the platform's reason), the budget limit of 控成本 (get-assist-task-total-budget:
//      a budget above what may still be added BLOCKS), the 放量 cap (not above the plan's budget), the fan targets' PrecheckRetargetFans (an id the platform calls invalid BLOCKS — the page
//      drops it silently, this tool names it), the suggested bid (a hint), the day's quota (a warning), and the page's two name checks (isOrderNameExist, check-text).
//
// THE ANSWER: success is status_code 0 only; the page reads nothing else (no task id). `data.failedReason` (materialId → { reason }) is reported per video — the page reads it on a
// refused create; on a status_code 0 answer it is an anomaly (the answer is not trusted).
//
// THE READ-BACK: the plan's 素材追投 task list (the plan detail's 调控 tab; heat-tasks-common.mjs readHeatTasks), read through ONE function, `readTasks` (readPlanTasks below):
// today's list (Beijing), AdStatusFilterType 30 「全部（包括已删除）」 — whether the tab's default list shows every status, and whether its DataTimeRange filters which tasks are listed, are
// not known, so the read that cannot miss a task created a moment ago is today's, every status. Its task ids are read before the write (a run that is about to write only): a NEW task id
// with the requested name (names are unique on the platform: the page's isOrderNameExist) is the created task, and its fields are compared with the request — VERIFIED_SUCCESS only when such
// a task is listed and every compared field matches. A baseline that could not be read, or that is not COMPLETE, confirms nothing; a listing after the write that is not complete calls no
// task new and none absent (ACCEPTED_UNVERIFIED either way). The list may lag: it is read again after 2.5, 4 and 6 seconds while a complete list shows no such task (reads only). Never
// "run it again": a second run creates a second task.

import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, stopOf, writeAttempts } from '../../write-plan.mjs';
import { boostShape, readDangerWords, readNameExists, unitsYuan } from './boost-common.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import {
    BUDGET_MIN_UNITS, FAN_BEHAVIORS, FLAGS, HEAT_AVAILABILITY_HELP, MAR_GOAL_LIVE, MAX_FAN_TARGETS, MAX_VIDEOS, PATHS, SMART_BID, aggregateCidOf, audienceBackModel, audienceForBody,
    audienceForPrecheck, bidQuotaProblem, budgetLimitProblem, createBody, createGate, masked, parseHeatArgs, quotaWarning, readBudgetLimit, readFanPrecheck, readHeatRow, readQuota,
    readSuggestedBid, readVideoHeat, videoProblem,
} from './heat-common.mjs';
import { maskingNote } from './material-write-common.mjs';
import { flagValue, readWhitelist } from './overall-table.mjs';
import { budgetUnits } from './plan-budget.mjs';
import { OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { readPatiently } from './read-back.mjs';
import { readHeatTasks } from './heat-tasks-common.mjs';
import { beijingDate } from '../../read.mjs';
import { isOverallPlan, readPlanState } from './plan-state.mjs';

/** How a task is ended: `qianchuan heat-stop` (结束调控 of the 调控 tab; another command). */
export const HEAT_STOP = Object.freeze({
    command: (planId, taskId) => `qianchuan heat-stop --id ${planId} --task ${taskId}`,
});

export const options = {
    id: { type: 'string' }, mode: { type: 'string' }, goal: { type: 'string' }, material: { type: 'string' }, videos: { type: 'string' },
    budget: { type: 'string' }, duration: { type: 'string' }, bid: { type: 'string' }, name: { type: 'string' },
    gender: { type: 'string' }, age: { type: 'string' }, 'fan-accounts': { type: 'string' }, 'fan-categories': { type: 'string' }, 'fan-behaviors': { type: 'string' },
    'fan-days': { type: 'string' }, 'exclude-own-fans': { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan heat-start — create a 素材追投 task on a 推直播间 plan (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE per run) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间)
  --mode <m>           required, no default: nobid 放量追投 (SmartBidType 7) | custom 控成本追投 (SmartBidType 0)
  --goal <g>           with --mode custom, required: deal 直播间成交 (ExternalAction 169, a bid per order). roi is NOT built (a usage error)
  --material <m>       required: live 直播间画面 (the plan's live-room picture: the row's aggregateCid) | video (--videos)
  --videos <id,…>      with --material video: 1 to ${MAX_VIDEOS} video ids (the 视频 ID of the plan's materials, as the page's 追投 picker lists them); each must be one the platform
                       lets be boosted (canMaterialHeat.enable), or the run is blocked with the platform's reason
  --budget <yuan>      plain digits, at most two decimals, at least 100.
                         nobid: the 调控总预算, a TOTAL budget spent within --duration, not above the plan's own budget
                         custom: the 调控日预算, a DAILY budget — the task keeps spending up to it EVERY DAY until it is ended; not above what the platform says may
                         still be added (get-assist-task-total-budget); with the account flag ${FLAGS.quota}, at least 5 × --bid
  --duration <hours>   nobid only, required: 0.5 to 24 in steps of 0.5 (custom has no duration: a usage error)
  --bid <yuan>         custom deal only, required: 我的出价 per 成交, 0.1 to 10000, at most two decimals, not above --budget
  --name <text>        required: not empty, no leading or trailing spaces, at most 50 Chinese characters (a Chinese character counts 2; 100 in all), no emoji, no word the
                       platform's text check flags, and a name the platform does not already know
 Audience (定向人群), custom only, and only when the account flag ${FLAGS.audience} is true (otherwise these options BLOCK the run: the A/B value that also
 switches the field on cannot be read). Region and 新客 are always 不限. None of them given: no Audience key (the panel never opened).
  --gender <g>         male | female (left out: 不限)
  --age <bands>        any of 18-23, 24-30, 31-40, 41-49, 50+ (left out: 不限)
  --fan-accounts <ids> 抖音达人 accounts (labelId, as qianchuan dict-fan-targets lists them) whose fans are targeted
  --fan-categories <ids> 抖音达人 categories (ids as qianchuan dict-fan-targets lists them); accounts + categories: 1 to ${MAX_FAN_TARGETS}
  --fan-behaviors <n,…> with accounts / categories, at least one of: ${Object.keys(FAN_BEHAVIORS).join(', ')}
  --fan-days <d>       with accounts / categories: 15 | 30 | 60 (FOLLOWED_USER alone is always 15)
  --exclude-own-fans   leave out the fans of the plan's own 抖音号 (抖音号粉丝 排除)
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the plan table's 调控工具 → 「素材/人群追投」 → 创建 of a 推直播间 plan (assist task scene MaterialHeat 2). One request per run: POST ${PATHS.create}
  nobid:        { MarGoal 2, PrimaryAID, Scene 2, SmartBidType 7, <materials>, Budget (yuan × 100000), Duration (hours × 3600), Name }
  custom deal:  { MarGoal 2, PrimaryAID, Scene 2, SmartBidType 0, <materials>, ExternalAction 169, DeepExternalAction 0, Budget, Bid (yuan × 100000), Name, [Audience] }
  <materials>:  AggregateCids [<aggregateCid>] | Mids [ids], VideoLegoMids [ids]
This SPENDS MONEY: the 调控预算 is additional to the plan's budget. With --mode custom it is a DAILY budget with no end date: the task spends every day until it is ended.
Before the write (a preview reads the same): the plan's detail (a 推直播间 plan of the 全域 table, not deleted), get-whitelist, the plan's row as the plan table's 调控工具 cell reads it
(list-required, then list-optional: its assistTaskInfoMap["2"] — showStatus 2 or a 「创建」 that is not visible and editable BLOCKS with the platform's reason; a row not found BLOCKS),
then the videos' canMaterialHeat, the 控成本 budget limit, the fan targets' PrecheckRetargetFans, the suggested bid (shown as the page's hint), the day's quota (a warning) and the page's
two name checks. Every problem the page's own validators or these reads show BLOCKS the run: nothing is sent.
The answer: success is status_code 0 only; the page reads no task id. data.failedReason is reported per video (failedVideos).
Read-back: the plan's 素材追投 task list, before the write (the baseline) and after it (again after 2.5, 4 and 6 s while it shows nothing new; reads only): a NEW task with the requested
name is the created task, compared with the request field by field (mode, budget, bid, duration, goal) — VERIFIED_SUCCESS only when it is listed and everything compared matches. A create
the read-back does not show is ACCEPTED_UNVERIFIED: read the plan's 素材追投 tasks (qianchuan heat-tasks) before anything else, and do NOT run this command again first — a second run
creates a second task. The list read is today's, every status (AdStatusFilterType 30); a listing that is not complete — before or after the write — confirms nothing.
The way back: ending the task is a separate command, qianchuan heat-stop --id <plan> --task <task id> (结束调控; the task's id is in the result when the read-back
showed it); this command's own restore is empty on purpose.
${HEAT_AVAILABILITY_HELP}${OUTCOMES_HELP}`;

// ---------------------------------------------------------------------------------------------------------------------------------
// The answer

/** `data.failedReason` (materialId → { reason }, index~160 @27275) as a list for a result: at most 50, the reasons as the platform words them (long digit runs hidden). */
export function failedVideosOf(failedReason) {
    if (failedReason === undefined || failedReason === null) return [];
    if (typeof failedReason !== 'object' || Array.isArray(failedReason)) return [{ materialId: null, reason: `(failedReason is ${Array.isArray(failedReason) ? 'a list' : typeof failedReason}, not a map of videos)` }];
    return Object.entries(failedReason).slice(0, 50).map(([materialId, v]) => ({
        materialId, reason: v !== null && typeof v === 'object' && typeof v.reason === 'string' ? masked(v.reason) : null,
    }));
}

/**
 * The create's answer as runWritePlan attributes from it: status_code 0 acknowledges the one target (what the page reads — the answer itself has never been seen); the base's own failure
 * vocabulary `errorCount` / `errorDetails` is passed on as it is, and a `failedReason` the page reads only on a refused create makes the answer untrusted (INDETERMINATE → the read-back decides).
 */
export function parseCreateAnswer(data, parseOptions) {
    const failures = {};
    for (const key of ['errorCount', 'errorDetails']) if (data?.[key] !== undefined && data[key] !== null) failures[key] = data[key];
    const parsed = parseWriteResponse({ list: [{ id: parseOptions.expectedIds[0] }], ...failures }, { ...parseOptions, idKind: 'id' });
    const failed = data?.failedReason;
    if (failed === undefined || failed === null || (typeof failed === 'object' && !Array.isArray(failed) && Object.keys(failed).length === 0)) return parsed;
    return { ...parsed, anomalies: [...parsed.anomalies, 'the answer carries a failedReason although its status_code says success (the page reads it only on a refused create)'], trustworthy: false };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The read-back

/** The task list the read-back reads: today, every status (see the header), up to TASK_LIST_PAGES pages of the reader's default size. */
export const TASK_LIST_STATUS = 'all-including-deleted';
export const TASK_LIST_PAGES = 10;
const digitsOrNull = (v) => (typeof v === 'string' && /^\d{1,32}$/.test(v) ? v.replace(/^0+(?=\d)/, '') : Number.isSafeInteger(v) && v >= 0 ? String(v) : null);

/**
 * TASK READER. readPlanTasks(t, account, { planId, plan, config, now }) → { tasks: [{ id, name, smartBidType, budgetUnits, bidUnits, externalAction, deepExternalAction, startTime, endTime,
 * status }], complete, total, returned, config } — heat-tasks-common.mjs readHeatTasks of today (Beijing, `now`), every status, with the plan state already read (`plan`) and, after the
 * write, the column configuration the baseline read (`config`: then only the list is asked). Amounts are the row's own digits (1/100000 yuan; a bid of "" or "0" is none), times its Unix
 * seconds. Whatever the reader throws is thrown (a wall 76 and a lost login 77 stop the run; anything else makes the baseline "unavailable", or the read-back "verification read failed").
 */
export async function readPlanTasks(t, account, { planId, plan, config = null, now = Date.now() }) {
    const listing = await readHeatTasks(t, account, { planId, day: beijingDate(0, now), status: TASK_LIST_STATUS, maxPages: TASK_LIST_PAGES, plan, config });
    const tasks = [...listing.byId.values()].map(({ row, raw }) => {
        const bid = digitsOrNull(raw.ad.bid);
        return {
            id: row.id, name: row.name, smartBidType: row.mode.code, budgetUnits: digitsOrNull(raw.ad.budget), bidUnits: bid === '0' ? null : bid,
            externalAction: row.goal.externalAction, deepExternalAction: row.goal.deepExternalAction, startTime: row.startTime, endTime: row.endTime, status: row.status,
        };
    });
    return { tasks, complete: listing.complete === true, total: listing.total, returned: listing.returned, config: listing.config };
}

const taskIdsOf = (list) => new Set(list.tasks.map((x) => x.id));

/** The new tasks of `after` that carry the requested name, given the baseline (a Set of ids). */
const newNamed = (baselineIds, after, name) => after.tasks.filter((x) => !baselineIds.has(x.id) && x.name === name);

const bigEq = (a, b) => a !== null && a !== undefined && BigInt(a) === BigInt(b);

/**
 * What the read-back shows about the requested task, as the value the plan compares (`heat:<name>` is the requested state). `baseline` is the list read before the write ({ tasks,
 * complete } or { unavailable }), `after` the list read after it ({ tasks, complete }); either one not complete confirms nothing. A NEW task with the requested name is compared field by field with `request` ({ name, smartBidType, budgetUnits, bidUnits|null,
 * durationSeconds|null, externalAction|null }): its mode and budget must be carried (and its bid for custom, its start / end for nobid, its goal for custom); a field it does not carry is
 * named, never assumed. No baseline: nothing is confirmed (a task with this name may be listed — it is reported, not claimed).
 */
export function observeHeatStart({ baseline, after, request }) {
    const want = `heat:${request.name}`;
    const named = after.tasks.filter((x) => x.name === request.name);
    const now = `${named.length ? `it lists ${named.length} with this name now` : 'it lists none with this name now'}`;
    if (baseline === null || baseline === undefined || baseline.unavailable !== undefined) {
        return {
            value: `(the plan's 素材追投 task list could not be read before the write, so a task with the requested name cannot be told from one that was there before — ${now})`,
            baseline: 'unavailable', task: null, listedWithName: named.map((x) => x.id), compared: [], problems: [],
        };
    }
    if (baseline.complete !== true) {
        return {
            value: `(the plan's 素材追投 task list read before the write was not complete (${baseline.returned ?? '?'} of ${baseline.total ?? 'an unknown number of'} rows), so no task can be called new — ${now})`,
            baseline: 'incomplete', task: null, listedWithName: named.map((x) => x.id), compared: [], problems: [],
        };
    }
    if (after.complete !== true) {
        return {
            value: `(the plan's 素材追投 task list read after the write is not complete (${after.returned ?? '?'} of ${after.total ?? 'an unknown number of'} rows): on a partial list no task is called new or absent — ${now})`,
            listing: 'incomplete', task: null, listedWithName: named.map((x) => x.id), compared: [], problems: [],
        };
    }
    const fresh = newNamed(taskIdsOf(baseline), after, request.name);
    if (fresh.length === 0) {
        const others = after.tasks.filter((x) => !taskIdsOf(baseline).has(x.id)).length;
        return { value: `(no new task with the requested name in the plan's 素材追投 task list${others ? `; ${others} other new task(s) are listed` : ''})`, task: null, compared: [], problems: [] };
    }
    if (fresh.length > 1) return { value: `(${fresh.length} new tasks carry the requested name: ${fresh.map((x) => x.id).join(', ')})`, task: null, listedWithName: fresh.map((x) => x.id), compared: [], problems: [] };
    const task = fresh[0];
    const compared = [];
    const problems = [];
    const missing = [];
    const cmp = (field, carried, same, words) => {
        if (!carried) { missing.push(field); return; }
        compared.push(field);
        if (!same()) problems.push(words);
    };
    cmp('mode', task.smartBidType !== null && task.smartBidType !== undefined, () => task.smartBidType === request.smartBidType, `its 追投方式 is SmartBidType ${task.smartBidType}, not ${request.smartBidType}`);
    cmp('budget', task.budgetUnits !== null && task.budgetUnits !== undefined, () => bigEq(task.budgetUnits, request.budgetUnits), 'its budget is not the requested one');
    if (request.bidUnits !== null) cmp('bid', task.bidUnits !== null && task.bidUnits !== undefined, () => bigEq(task.bidUnits, request.bidUnits), 'its bid is not the requested one');
    if (request.durationSeconds !== null) {
        cmp('duration', task.startTime !== null && task.startTime !== undefined && task.endTime !== null && task.endTime !== undefined,
            () => BigInt(task.endTime) - BigInt(task.startTime) === BigInt(request.durationSeconds), 'its duration (end − start) is not the requested one');
    }
    if (request.externalAction !== null) {
        cmp('goal', task.externalAction !== null && task.externalAction !== undefined,
            () => task.externalAction === request.externalAction && (task.deepExternalAction === null || task.deepExternalAction === undefined || task.deepExternalAction === 0),
            `its 优化目标 is ExternalAction ${task.externalAction}${task.deepExternalAction ? ` / DeepExternalAction ${task.deepExternalAction}` : ''}, not 直播间成交 (169)`);
    }
    const value = problems.length ? `${want} (but ${problems.join(' and ')})`
        : missing.length ? `(a new task ${task.id} with the requested name is listed, but its row carries no ${missing.join(', ')} to compare)` : want;
    return { value, task, compared, problems, ...(missing.length ? { notCarried: missing } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The command

/** The command with its task reader (the read-back's one source). `run` below is the registered one. */
export function makeHeatStart({ readTasks }) {
    return async function run(opts, ctx) {
        const site = SITES.qianchuan;
        // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account option is the first of them.
        checkAccountOption(opts);
        const args = parseHeatArgs(opts);
        const { id, mode, material, videos, budget, duration, bid, name, audience } = args;
        const t = await makeWriteTransport(site, opts, ctx);
        try {
            identityAdvice(opts, ctx, t);
            const account = await qianchuanContext(t, opts);
            const state = await readPlanState(t, account, id);
            const blocked = [];
            const warnings = [];
            const checks = {};
            const warn = (w) => { warnings.push(w); ctx.note?.(`note: ${w}`); };
            // 1. the plan
            if (state.deleted) blocked.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan takes no 素材追投 task`);
            if (state.marGoal !== MAR_GOAL_LIVE) {
                blocked.push(`the plan is ${state.kind === 'product' ? 'a 推商品 plan' : 'a plan of another kind'} (marGoal ${state.marGoal}); 素材追投 is built for a 推直播间 plan only (the 推商品 tool card is 一键起量: qianchuan boost-start)`);
            } else if (isOverallPlan(state)) {
                blocked.push('the plan is a 乘方 plan (adlabScene 1): its row is in the 商品乘方 table, whose list (and its own list-optional modules) this command does not read, so the create flag the page\'s cell shows cannot be read');
            } else if (state.smartBidType !== SMART_BID.custom && state.smartBidType !== SMART_BID.nobid) {
                blocked.push(`the plan's own smartBidType reads ${JSON.stringify(state.smartBidType)}, neither 0 (控成本) nor 7 (放量): the live view its row is in cannot be told`);
            }
            const planBudget = typeof state.budget === 'string' && /^\d+$/.test(state.budget) ? budgetUnits(state, `计划 ${id} 的预算`) : null;
            // 2. the flags and the row
            let flags = null;
            let row = null;
            let aggregateCid = null;
            if (blocked.length === 0) {
                flags = await readWhitelist(t, account);
                checks.flags = { [FLAGS.audience]: flagValue(flags, FLAGS.audience), [FLAGS.quota]: flagValue(flags, FLAGS.quota) };
                if (audience !== null && flagValue(flags, FLAGS.audience) !== true) {
                    blocked.push(`the audience options (${audience.given.map((k) => `--${k}`).join(', ')}) need the account flag ${FLAGS.audience}, which reads ${flagValue(flags, FLAGS.audience) ?? 'absent'}: `
                        + 'the page also shows the 定向人群 field when the A/B value assist_show_audience.value is 1, which this tool cannot read — so it does not send an Audience the page may not have (uni-pmc index~8 @6546)');
                }
                if (mode === 'custom' && flagValue(flags, FLAGS.quota) === true) {
                    const p = bidQuotaProblem(bid, budget);
                    if (p !== null) blocked.push(p);
                }
                row = await readHeatRow(t, account, id, { smartBidType: state.smartBidType, flags });
                if (!row.found) blocked.push(`the plan was not found by the plan table's own search in its live view (${state.smartBidType === 0 ? '控成本投放' : '放量投放'}): the row the 素材追投 cell reads cannot be read`);
                else if (row.optionalError !== null) blocked.push(`the plan table's 调控工具 cell is drawn only from the row list-optional answers, and it did not: ${row.optionalError}`);
                else {
                    const gate = createGate(row.entry);
                    checks.createFlag = { state: row.entry.state, showStatus: row.entry.showStatus, reason: row.entry.reason, create: row.entry.create };
                    if (gate !== null) blocked.push(gate);
                    if (material === 'live') {
                        const cid = aggregateCidOf(row.row);
                        checks.aggregateCid = cid.problem === null ? (typeof cid.value === 'number' ? 'a JSON number (sent as the platform sent it)' : 'text') : 'unusable';
                        if (cid.problem !== null) blocked.push(cid.problem);
                        else aggregateCid = cid.value;
                    }
                    if (audience?.excludeOwnFans && (row.aweme === null || row.aweme.id === null)) {
                        blocked.push('--exclude-own-fans sends the plan\'s 抖音号 as OwnAwemeNumber (the row\'s roomInfo.id, uni-pmc index~160 @26325), and the row list-optional answered names none');
                    }
                    if (mode === 'nobid') {
                        const rowBudget = typeof row.row.budget === 'string' && /^\d+$/.test(row.row.budget) ? BigInt(row.row.budget).toString() : null;
                        checks.planBudget = { detailYuan: planBudget === null ? null : unitsYuan(planBudget), rowYuan: rowBudget === null ? null : unitsYuan(rowBudget) };
                        const caps = [planBudget, rowBudget].filter((x) => x !== null);
                        if (caps.length === 0) blocked.push('neither the plan\'s detail nor its row carries the plan\'s budget, which caps a 放量追投 budget (the page: 不得超出全域投放预算)');
                        for (const cap of new Set(caps)) {
                            if (BigInt(budget.unitsText) > BigInt(cap)) blocked.push(`the 调控总预算 ${budget.text} yuan is above the plan's own budget ${unitsYuan(cap)} yuan (the page: 不得超出全域投放预算，请正确填写)`);
                        }
                    }
                }
            }
            // 3. the task itself (every check is made, so that every problem is shown at once)
            const awemeId = row?.aweme?.id ?? null;
            let back = null;
            if (blocked.length === 0) {
                if (material === 'video') {
                    const heat = await readVideoHeat(t, account, { planId: id, awemeId, videos, now: (ctx.now ?? Date.now)() });
                    checks.videos = heat.videos;
                    heat.videos.forEach((v, i) => { const p = videoProblem(v, i); if (p !== null) blocked.push(p); });
                }
                if (mode === 'custom') {
                    const limit = await readBudgetLimit(t, account, id);
                    checks.budgetLimit = { upperLimitYuan: unitsYuan(limit.upperUnits), inUseYuan: unitsYuan(limit.currentUnits), remainYuan: unitsYuan(limit.remainUnits) };
                    const p = budgetLimitProblem(budget, limit);
                    if (p !== null) blocked.push(p);
                }
                if (audience !== null) {
                    back = audienceBackModel(audience);
                    if (audience.fans !== null) {
                        const pre = await readFanPrecheck(t, account, audienceForPrecheck(back));
                        checks.fanPrecheck = { invalid: pre.invalid };
                        if (pre.invalid.length) {
                            blocked.push(`the platform's PrecheckRetargetFans calls ${pre.invalid.length} of the 抖音达人 targets invalid (their ids are in checks.fanPrecheck): the panel drops them and does not confirm; this tool sends nothing — take them out and run again`);
                        }
                    }
                }
                if (mode === 'custom') {
                    const s = await readSuggestedBid(t, account, { planId: id, videos, awemeId });
                    checks.suggestedBid = s;
                    if (s.suggestBidYuan && Number(s.suggestBidYuan) > 0) checks.suggestedBidHint = `建议出价不低于 ${s.suggestBidYuan} 元/成交，过低可能影响跑量 (the page's hint, not a check)`;
                }
                if (flagValue(flags, FLAGS.quota) === true) {
                    const q = await readQuota(t, account, awemeId);
                    checks.quota = q;
                    const w = quotaWarning(q);
                    if (w !== null) warn(w);
                }
                const danger = await readDangerWords(t, account, name);
                checks.dangerWords = danger.words === null ? null : danger.words.length;
                if (danger.words !== null && danger.words.length > 0) {
                    checks.flaggedWords = danger.words;
                    blocked.push(`the platform's text check flags ${danger.words.length} word(s) of the name (the page: 请修改“…”，否则无法进行下一步); they are in checks.flaggedWords`);
                }
                const exists = await readNameExists(t, account, name);
                checks.nameExists = exists.exists;
                if (exists.exists === true) blocked.push('the name already exists (the platform\'s isOrderNameExist says so; the page: 任务名称重复，请修改)');
            }
            if (mode === 'custom' && blocked.length === 0) {
                warn(`this 控成本追投 task has a DAILY budget of ${budget.text} yuan and no end: once created it spends up to ${budget.text} yuan EVERY DAY until it is ended (qianchuan heat-stop --id ${id} --task <its id>)`);
            }
            const body = blocked.length ? null : createBody({
                planId: id, mode, material, aggregateCid, videos, budgetUnits: budget.units, bidUnits: bid?.units ?? null, durationSeconds: duration?.seconds ?? null, name,
                audience: back === null ? null : audienceForBody(back, awemeId),
            });
            const desired = `heat:${name}`;
            const spend = mode === 'nobid' ? `a TOTAL budget of ${budget.text} yuan within ${duration.text} hour(s)` : `a DAILY budget of ${budget.text} yuan, EVERY DAY until it is ended, bid ${bid.text} yuan per 成交`;
            const what = material === 'live' ? '直播间画面' : `${videos.length} video(s)`;
            const plan = {
                id, current: row?.entry ? `(素材追投 cell: ${row.entry.state}${row.entry.showStatus === null ? '' : `, showStatus ${row.entry.showStatus}`})` : '(素材追投 cell not read)', desired, idInRequest: true,
                ...(blocked.length ? { blocked } : {
                    previewDetail: `will create a 素材追投 task (${mode === 'nobid' ? '放量追投' : '控成本追投 · 直播间成交'}) on plan ${id} for ${what}: ${spend}${audience === null ? '' : ', with an audience'}, named as given`
                        + (warnings.length ? ' — see warnings' : ''),
                }),
            };
            // The baseline of the read-back: the task list before the write, only for a run that is about to write. A failed read is said, not fatal (a wall or a login problem is).
            let baseline = null;
            if (opts.execute && blocked.length === 0) {
                try {
                    baseline = await readTasks(t, account, { planId: id, plan: state, now: (ctx.now ?? Date.now)() });
                } catch (err) {
                    if (stopOf(err) !== null) throw err;
                    baseline = { unavailable: masked(err?.message ?? err) };
                }
            }
            const request = { name, smartBidType: SMART_BID[mode], budgetUnits: budget.units, bidUnits: bid?.units ?? null, durationSeconds: duration?.seconds ?? null, externalAction: mode === 'custom' ? 169 : null };
            const answers = [];
            let failedVideos = [];
            let refused = false;
            let observed = null;
            let reads = 0;
            let parts = null;
            const describe = () => { parts = planWriteParts(account, PATHS.create, body); return parts; };
            const outcome = await runWritePlan({
                execute: opts.execute, plans: [plan], idKind: 'id', endpointName: 'create-uni-prom-assist-task', attempts: () => writeAttempts(t),
                describeRequest: describe,
                send: async () => {
                    try {
                        const sent = await sendWrite(t, site, buildPlanWrite(describe()));
                        answers.push(boostShape(sent.envelope));
                        failedVideos = failedVideosOf(sent.data?.failedReason);
                        return sent;
                    } catch (err) {
                        // A refusal (nothing applied) may name the videos that failed (the page marks them, index~160 @27275): reported, the refusal stays the refusal.
                        if (err?.kind === 'refused') { refused = true; failedVideos = failedVideosOf(err.refusedData?.failedReason); }
                        throw err;
                    }
                },
                parse: parseCreateAnswer,
                verify: async () => {
                    // Waited for only while a COMPLETE list after a usable baseline shows no new task with the name: a refusal, no baseline or a partial list cannot be helped by waiting.
                    const usable = baseline !== null && baseline.unavailable === undefined && baseline.complete === true;
                    const settled = (list) => refused || !usable || list.complete !== true || newNamed(taskIdsOf(baseline), list, name).length > 0;
                    const config = baseline?.config ?? null;
                    const { result, reads: n } = await readPatiently(() => readTasks(t, account, { planId: id, plan: state, config, now: (ctx.now ?? Date.now)() }), settled, { pause: ctx.sleep });
                    reads = n;
                    observed = observeHeatStart({ baseline, after: result, request });
                    return new Map([[id, observed]]);
                },
                readValue: (o) => o.value,
                restorable: false, maxTargets: 1,
            });
            const item = outcome.items[0];
            const wrote = outcome.platformWrites > 0;
            const taskId = observed?.task?.id ?? null;
            const undo = !wrote || item.outcome === OUTCOME.FAILED ? undefined
                : taskId !== null ? `${HEAT_STOP.command(id, taskId)} (结束调控 of this task; a separate command)`
                    : `${HEAT_STOP.command(id, '<task id>')} once the plan's 素材追投 task list shows the new task (qianchuan heat-tasks --id ${id} --status all-including-deleted); a separate command`;
            return finishWrite({
                site, command: 'heat-start', execute: opts.execute, run: outcome, ctx,
                extra: {
                    plan: { id, marGoal: state.marGoal, kind: state.kind, adlabScene: state.adlabScene, scene: state.scene, smartBidType: state.smartBidType, name: state.name, budgetYuan: planBudget === null ? null : unitsYuan(planBudget), deleted: state.deleted },
                    requestedValues: {
                        mode, smartBidType: SMART_BID[mode], goal: args.goal, material, ...(material === 'video' ? { videos } : {}),
                        budgetYuan: budget.text, budgetUnits: budget.units, budgetKind: mode === 'nobid' ? 'total (spent within the duration)' : 'DAILY (spent every day until the task is ended)',
                        ...(duration === null ? {} : { durationHours: duration.text, durationSeconds: duration.seconds }),
                        ...(bid === null ? {} : { bidYuan: bid.text, bidUnits: bid.units }),
                        audience: audience === null ? null : {
                            gender: audience.gender, age: audience.age, excludeOwnFans: audience.excludeOwnFans,
                            fans: audience.fans === null ? null : { accounts: audience.fans.accounts, categories: audience.fans.categories, behaviors: audience.fans.behaviors, days: audience.fans.days },
                        },
                        minBudgetYuan: unitsYuan(String(BUDGET_MIN_UNITS)),
                    },
                    checks, ...(warnings.length ? { warnings } : {}),
                    ...(baseline === null ? {} : { taskListBefore: baseline.unavailable !== undefined ? { unavailable: baseline.unavailable } : { tasks: baseline.tasks.length, total: baseline.total, complete: baseline.complete, status: TASK_LIST_STATUS } }),
                    ...(answers.length ? { answerShape: answers[0] } : {}),
                    ...(failedVideos.length ? { failedVideos } : {}),
                    ...(observed === null ? {} : {
                        readBack: {
                            source: 'the plan\'s 素材追投 task list', compared: observed.compared, problems: observed.problems, ...(observed.baseline ? { baseline: observed.baseline } : {}), ...(observed.listing ? { listing: observed.listing } : {}),
                            ...(observed.notCarried ? { notCarried: observed.notCarried } : {}), ...(observed.listedWithName ? { listedWithName: observed.listedWithName } : {}),
                            ...(observed.task ? { task: observed.task } : {}), ...(reads > 1 ? { reads } : {}),
                        },
                    }),
                    ...(taskId === null ? {} : { taskId }),
                    evidence: parts === null ? null : {
                        grade: 'B', seenOnTheWire: false,
                        basis: 'the plan table\'s 素材/人群追投 「创建」 modal builds exactly this request (uni-pmc as served 2026-11-25: index~160 @23658-26800 → wrapper index~144 @58455)',
                    },
                    ...(undo === undefined ? {} : { undo }),
                    ...(wrote && item.outcome !== OUTCOME.VERIFIED_SUCCESS && item.outcome !== OUTCOME.FAILED
                        ? { next: `read the plan's 素材追投 tasks (qianchuan heat-tasks --id ${id} --status all-including-deleted, or the plan's 调控 tab in the page) before anything else. Do NOT run this command again first: a second run creates a second task` } : {}),
                    ...(maskingNote(name) === undefined ? {} : { requestMasking: maskingNote(name) }),
                },
            });
        } finally {
            t.close();
        }
    };
}

export const run = makeHeatStart({ readTasks: readPlanTasks });
