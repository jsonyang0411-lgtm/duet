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
//   --mode custom --goal net-roi: { MarGoal: 2, PrimaryAID, Scene: 2, SmartBidType: 0, <materials>, ExternalAction: 169, DeepExternalAction: 576, EcpRoi2Goal, Budget, Name, [GuestShopID], [Audience] }
//                               — A 级：2026-12-04 页面自己真实建成一条（证据 ~/.douyin-engineering/evidence-2026-12-04/07-laxin-create.json，返回 data.id），本命令逐键照它。
//   <materials>: --material live → AggregateCids: [<the row's aggregateCid>]; --material video → Mids: [ids], VideoLegoMids: [ids] (the same ids).
// 店铺新客（--new-customers shop）：Audience.EcomGuestType 1，店铺放在顶层 GuestShopID（弹窗 Create 时的 format，index~161 @25890）。支付ROI、品牌新客、抖音号新客没见过，不做。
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
    BUDGET_MIN_UNITS, DEEP_EXTERNAL_ACTION_NET_ROI, FAN_BEHAVIORS, FLAGS, HEAT_AVAILABILITY_HELP, MAR_GOAL_LIVE, MAX_FAN_TARGETS, MAX_VIDEOS, PATHS, SMART_BID, aggregateCidOf,
    audienceBackModel, audienceForBody, audienceForPrecheck, bidQuotaProblem, budgetLimitProblem, createBody, createGate, guestShopChoice, guestShopOf, masked, parseHeatArgs, quotaWarning,
    readBudgetLimit, readFanPrecheck, readGuestShops, readHeatRow, readQuota, readRoiSuggestion, readSuggestedBid, readVideoHeat, roiSuggestionProblem, videoProblem,
} from './heat-common.mjs';
import { maskingNote } from './material-write-common.mjs';
import { flagValue, readWhitelist } from './overall-table.mjs';
import { budgetUnits } from './plan-budget.mjs';
import { OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { readPatiently } from './read-back.mjs';
import { WRITE_READ_METRICS, readHeatTasks } from './heat-tasks-common.mjs';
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
    'fan-days': { type: 'string' }, 'exclude-own-fans': { type: 'boolean' }, roi: { type: 'string' }, 'new-customers': { type: 'string' }, 'guest-shop': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan heat-start — create a 素材追投 task on a 推直播间 plan (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE per run) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间)
  --mode <m>           required, no default: nobid 放量追投 (SmartBidType 7) | custom 控成本追投 (SmartBidType 0)
  --goal <g>           with --mode custom, required: deal 直播间成交 (ExternalAction 169, a bid per order) | net-roi 净成交ROI (ExternalAction 169 +
                       DeepExternalAction 576, an ROI goal, no bid). 支付ROI is NOT built (--goal roi is a usage error)
  --material <m>       required: live 直播间画面 (the plan's live-room picture: the row's aggregateCid) | video (--videos)
  --videos <id,…>      with --material video: 1 to ${MAX_VIDEOS} video ids (the 视频 ID of the plan's materials, as the page's 追投 picker lists them); each must be one the platform
                       lets be boosted (canMaterialHeat.enable), or the run is blocked with the platform's reason
  --budget <yuan>      plain digits, at most two decimals, at least 100.
                         nobid: the 调控总预算, a TOTAL budget spent within --duration, not above the plan's own budget
                         custom: the 调控日预算, a DAILY budget — the task keeps spending up to it EVERY DAY until it is ended; not above what the platform says may
                         still be added (get-assist-task-total-budget); with the account flag ${FLAGS.quota}, at least 5 × --bid
  --duration <hours>   nobid only, required: 0.5 to 24 in steps of 0.5 (custom has no duration: a usage error)
  --bid <yuan>         custom deal only, required: 我的出价 per 成交, 0.1 to 10000, at most two decimals, not above --budget
  --roi <n>            custom net-roi only, required: the 净成交ROI 目标, 0.01 to 100, at most two decimals. The platform's suggestion is read
                       (roi2-goal/batch-get-suggestion) and shown; above it is a warning (页面：当前设置偏高，建议最大不超过 X). Lowering an existing
                       task's goal: the page advises steps of at most 10% (not this command: it only creates)
  --name <text>        required: not empty, no leading or trailing spaces, at most 50 Chinese characters (a Chinese character counts 2; 100 in all), no emoji, no word the
                       platform's text check flags, and a name the platform does not already know
 Audience (定向人群), custom only, and only when the account flag ${FLAGS.audience} is true (otherwise these options BLOCK the run: the A/B value that also
 switches the field on cannot be read). Region is always 不限. None of them given: no Audience key (the panel never opened).
  --gender <g>         male | female (left out: 不限)
  --age <bands>        any of 18-23, 24-30, 31-40, 41-49, 50+ (left out: 不限)
  --fan-accounts <ids> 抖音达人 accounts (labelId, as qianchuan dict-fan-targets lists them) whose fans are targeted
  --fan-categories <ids> 抖音达人 categories (ids as qianchuan dict-fan-targets lists them); accounts + categories: 1 to ${MAX_FAN_TARGETS}
  --fan-behaviors <n,…> with accounts / categories, at least one of: ${Object.keys(FAN_BEHAVIORS).join(', ')}
  --fan-days <d>       with accounts / categories: 15 | 30 | 60 (FOLLOWED_USER alone is always 15)
  --exclude-own-fans   leave out the fans of the plan's own 抖音号 (抖音号粉丝 排除)
  --new-customers shop 店铺新客 (EcomGuestType 1): only people with no order in the shop in the last 365 days; the shop goes to the body's top as GuestShopID.
                       品牌新客 / 抖音号新客 are not built. Left out: 新客 不限
  --guest-shop <id>    with --new-customers shop: the shop (one of the account's authorised shops, get-shop-list-by-adv-id); left out: the only one there is
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the plan table's 调控工具 → 「素材/人群追投」 → 创建 of a 推直播间 plan (assist task scene MaterialHeat 2). One request per run: POST ${PATHS.create}
  nobid:        { MarGoal 2, PrimaryAID, Scene 2, SmartBidType 7, <materials>, Budget (yuan × 100000), Duration (hours × 3600), Name }
  custom deal:  { MarGoal 2, PrimaryAID, Scene 2, SmartBidType 0, <materials>, ExternalAction 169, DeepExternalAction 0, Budget, Bid (yuan × 100000), Name, [Audience] }
  custom net-roi: { MarGoal 2, PrimaryAID, Scene 2, SmartBidType 0, <materials>, ExternalAction 169, DeepExternalAction 576, EcpRoi2Goal, Budget, Name, [GuestShopID], [Audience] }
  <materials>:  AggregateCids [<aggregateCid>] | Mids [ids], VideoLegoMids [ids]
This SPENDS MONEY: the 调控预算 is additional to the plan's budget. With --mode custom it is a DAILY budget with no end date: the task spends every day until it is ended.
Before the write (a preview reads the same): the plan's detail (a 推直播间 plan of the 全域 table, not deleted), get-whitelist, the plan's row as the plan table's 调控工具 cell reads it
(list-required, then list-optional: its assistTaskInfoMap["2"] — showStatus 2 or a 「创建」 that is not visible and editable BLOCKS with the platform's reason; a row not found BLOCKS),
then the videos' canMaterialHeat, the 控成本 budget limit, the fan targets' PrecheckRetargetFans, the authorised shops (店铺新客), the suggested bid (deal) or the ROI suggestion
(net-roi; shown as the page's hint), the day's quota (a warning) and the page's two name checks. Every problem the page's own validators or these reads show BLOCKS the run: nothing is sent.
The answer: success is status_code 0 only; the page reads no task id. data.failedReason is reported per video (failedVideos).
Read-back: the plan's 素材追投 task list, before the write (the baseline) and after it (again after 2.5, 4 and 6 s while it shows nothing new; reads only): a NEW task with the requested
name is the created task, compared with the request field by field (mode, budget, bid, duration, goal, ROI goal) — VERIFIED_SUCCESS only when it is listed and everything compared matches. A create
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

/** Extract the newly created task id from `create-uni-prom-assist-task`'s answer `data.id` (observed on the wire 2026-12-03: 16-digit string). */
export function createdTaskIdOf(data) {
    const raw = data?.id;
    if (typeof raw === 'string' && /^[1-9]\d{0,31}$/.test(raw)) return raw;
    if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return String(raw);
    return null;
}

/**
 * The create's answer as runWritePlan attributes from it: status_code 0 acknowledges the one target (what the page reads; on the wire 2026-12-03 `data.id` carries the new task id); the base's own failure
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

/** The task list the read-back reads: today, every status (see the header), narrowed by `taskIds` (AssistTaskFilter.AssistTaskIDs) or `search` (SearchFilter) so plans with >50 historical tasks never truncate or stall verification. */
export const TASK_LIST_STATUS = 'all-including-deleted';
export const TASK_LIST_PAGES = 10;
export const TARGETED_PAGE_SIZE = 10;
/**
 * The SearchFilter read (the baseline, and the read-back when the create's answer named no task): every task whose name holds the keyword may come back, so one page of ten is not the whole
 * answer on a plan with tasks of the same name stem — and the list is read with confirmEnd, where a FULL page needs the next one to be called complete. The largest page the pager offers and
 * room for that next page; more matches than these pages hold is still not complete (no task is called new on a partial list).
 */
export const SEARCH_PAGE_SIZE = 100;
export const SEARCH_PAGES = 3;
const digitsOrNull = (v) => (typeof v === 'string' && /^\d{1,32}$/.test(v) ? v.replace(/^0+(?=\d)/, '') : Number.isSafeInteger(v) && v >= 0 ? String(v) : null);

/**
 * TASK READER. readPlanTasks(t, account, { planId, plan, config, now, taskIds, search }) → { tasks: [{ id, name, smartBidType, budgetUnits, bidUnits, externalAction, deepExternalAction, startTime, endTime,
 * status, recognised }], complete, total, returned, config } — heat-tasks-common.mjs readHeatTasks of today (Beijing, `now`), every status, narrowed to `taskIds` or `search` when given, with the plan state already read (`plan`) and, after the
 * write, the column configuration the baseline read (`config`: then only the list is asked). Amounts are the row's own digits (1/100000 yuan; a bid of "" or "0" is none), times its Unix
 * seconds. Whatever the reader throws is thrown (a wall 76 and a lost login 77 stop the run; anything else makes the baseline "unavailable", or the read-back "verification read failed").
 */
export async function readPlanTasks(t, account, { planId, plan, config = null, now = Date.now(), taskIds = null, search = null }) {
    const targeted = taskIds !== null || search !== null;
    const listing = await readHeatTasks(t, account, {
        planId, day: beijingDate(0, now), status: TASK_LIST_STATUS,
        ...(taskIds === null ? {} : { taskIds }),
        ...(search === null ? {} : { search }),
        ...(taskIds !== null ? { pageSize: TARGETED_PAGE_SIZE, maxPages: 1 } : targeted ? { pageSize: SEARCH_PAGE_SIZE, maxPages: SEARCH_PAGES } : { maxPages: TASK_LIST_PAGES }),
        // a write's reads use no number: they ask for the one metric the list body needs (heat-tasks-common.mjs WRITE_READ_METRICS)
        metrics: WRITE_READ_METRICS,
        plan, config,
    });
    const tasks = [...listing.byId.values()].map(({ row, raw }) => {
        const bid = digitsOrNull(raw.ad.bid);
        return {
            id: row.id, name: row.name, smartBidType: row.mode.code, budgetUnits: digitsOrNull(raw.ad.budget), bidUnits: bid === '0' ? null : bid,
            externalAction: row.goal.externalAction, deepExternalAction: row.goal.deepExternalAction, ecpRoi2Goal: row.ecpRoi2Goal ?? null, startTime: row.startTime, endTime: row.endTime, status: row.status,
            recognised: row.recognised,
        };
    });
    return { tasks, complete: listing.complete === true, total: listing.total, returned: listing.returned, config: listing.config };
}

const taskIdsOf = (list) => new Set(list.tasks.map((x) => x.id));

/** The new tasks of `after` that carry the requested name, given the baseline (a Set of ids). */
const newNamed = (baselineIds, after, name) => after.tasks.filter((x) => !baselineIds.has(x.id) && x.name === name);

const bigEq = (a, b) => a !== null && a !== undefined && BigInt(a) === BigInt(b);

function compareHeatTask(task, request, { checkName = false } = {}) {
    const want = `heat:${request.name}`;
    if (task.recognised === false) {
        return { value: `(task ${task.id} is not recognised as a 素材追投 task)`, task: null, compared: [], problems: [] };
    }
    const compared = [];
    const problems = [];
    const missing = [];
    const cmp = (field, carried, same, words) => {
        if (!carried) { missing.push(field); return; }
        compared.push(field);
        if (!same()) problems.push(words);
    };
    if (checkName) cmp('name', typeof task.name === 'string' && task.name !== '', () => task.name === request.name, 'its name is not the requested one');
    cmp('mode', task.smartBidType !== null && task.smartBidType !== undefined, () => task.smartBidType === request.smartBidType, `its 追投方式 is SmartBidType ${task.smartBidType}, not ${request.smartBidType}`);
    cmp('budget', task.budgetUnits !== null && task.budgetUnits !== undefined, () => bigEq(task.budgetUnits, request.budgetUnits), 'its budget is not the requested one');
    if (request.bidUnits !== null) cmp('bid', task.bidUnits !== null && task.bidUnits !== undefined, () => bigEq(task.bidUnits, request.bidUnits), 'its bid is not the requested one');
    if (request.durationSeconds !== null) {
        cmp('duration', task.startTime !== null && task.startTime !== undefined && task.endTime !== null && task.endTime !== undefined,
            () => BigInt(task.endTime) - BigInt(task.startTime) === BigInt(request.durationSeconds), 'its duration (end − start) is not the requested one');
    }
    if (request.externalAction !== null) {
        const wantDeep = request.deepExternalAction ?? 0;
        cmp('goal', task.externalAction !== null && task.externalAction !== undefined,
            () => task.externalAction === request.externalAction
                && (wantDeep === 0 ? (task.deepExternalAction === null || task.deepExternalAction === undefined || task.deepExternalAction === 0) : task.deepExternalAction === wantDeep),
            `its 优化目标 is ExternalAction ${task.externalAction}${task.deepExternalAction ? ` / DeepExternalAction ${task.deepExternalAction}` : ''}, not ${wantDeep === 0 ? '直播间成交 (169)' : `净成交ROI (169 / ${wantDeep})`}`);
    }
    if (request.roi !== null && request.roi !== undefined) {
        cmp('roi', task.ecpRoi2Goal !== null && task.ecpRoi2Goal !== undefined, () => Number(task.ecpRoi2Goal) === request.roi, `its ROI goal is ${task.ecpRoi2Goal}, not ${request.roi}`);
    }
    const value = problems.length ? `${want} (but ${problems.join(' and ')})`
        : missing.length ? `(a new task ${task.id} with the requested name is listed, but its row carries no ${missing.join(', ')} to compare)` : want;
    return { value, task, compared, problems, ...(missing.length ? { notCarried: missing } : {}) };
}

/**
 * What the read-back shows about the requested task, as the value the plan compares (`heat:<name>` is the requested state).
 * When `createdId` is carried by the create answer (seen on the wire 2026-12-03), the read-back looks up that exact id directly (no dependence on a full-list baseline) and checks every
 * field including name. When `createdId` is absent (e.g. lost/empty answer or a platform that returns no id), it falls back to `baseline` + `after` (both must be complete) to identify the
 * single new task with `request.name`.
 */
export function observeHeatStart({ baseline, after, request, createdId = null }) {
    if (createdId !== null && createdId !== undefined) {
        const task = after.tasks.find((x) => x.id === createdId) ?? null;
        if (task === null) {
            if (after.complete !== true) {
                return {
                    value: `(the plan's 素材追投 task list read after the write is not complete (${after.returned ?? '?'} of ${after.total ?? 'an unknown number of'} rows) and does not list created task ${createdId})`,
                    listing: 'incomplete', task: null, compared: [], problems: [],
                };
            }
            return { value: `(created task ${createdId} is not listed in the plan's 素材追投 task list)`, task: null, compared: [], problems: [] };
        }
        if (baseline !== null && baseline !== undefined && baseline.unavailable === undefined && baseline.complete === true && taskIdsOf(baseline).has(createdId)) {
            return { value: `(task ${createdId} was already listed before the write)`, task: null, compared: [], problems: [] };
        }
        return compareHeatTask(task, request, { checkName: true });
    }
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
    return compareHeatTask(fresh[0], request);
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
        const { id, mode, goal, material, videos, budget, duration, bid, roi, name, audience } = args;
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
                if (mode === 'custom' && goal === 'deal' && flagValue(flags, FLAGS.quota) === true) {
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
                let guestShopId = null;
                if (audience?.newCustomers === 'shop') {
                    const listing = await readGuestShops(t, account);
                    const choice = guestShopChoice(audience.guestShop, listing);
                    checks.guestShops = { count: listing.shops.length, complete: listing.complete, ...(choice.id ? { chosen: choice.id } : {}) };
                    if (choice.problem) blocked.push(choice.problem);
                    else guestShopId = choice.id;
                }
                if (audience !== null && (audience.newCustomers !== 'shop' || guestShopId !== null)) {
                    back = audienceBackModel({ ...audience, guestShopId });
                    if (audience.fans !== null) {
                        const pre = await readFanPrecheck(t, account, audienceForPrecheck(back));
                        checks.fanPrecheck = { invalid: pre.invalid };
                        if (pre.invalid.length) {
                            blocked.push(`the platform's PrecheckRetargetFans calls ${pre.invalid.length} of the 抖音达人 targets invalid (their ids are in checks.fanPrecheck): the panel drops them and does not confirm; this tool sends nothing — take them out and run again`);
                        }
                    }
                }
                if (mode === 'custom' && goal === 'deal') {
                    const s = await readSuggestedBid(t, account, { planId: id, videos, awemeId });
                    checks.suggestedBid = s;
                    if (s.suggestBidYuan && Number(s.suggestBidYuan) > 0) checks.suggestedBidHint = `建议出价不低于 ${s.suggestBidYuan} 元/成交，过低可能影响跑量 (the page's hint, not a check)`;
                }
                if (goal === 'net-roi') {
                    if (awemeId === null) checks.roiSuggestion = { unavailable: 'the row names no 抖音号 (roomInfo), which the suggestion read needs as AuthorId' };
                    else {
                        const s = await readRoiSuggestion(t, account, { planId: id, awemeId });
                        checks.roiSuggestion = s;
                        if (s.suggestRoi !== null && s.suggestRoi !== undefined) checks.roiSuggestionHint = `建议目标值不超过 ${s.suggestRoi} (the page's hint)`;
                        const { block, warning } = roiSuggestionProblem(roi, s);
                        if (block !== null) blocked.push(block);
                        if (warning !== null) warn(warning);
                    }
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
                planId: id, mode, goal, material, aggregateCid, videos, budgetUnits: budget.units, bidUnits: bid?.units ?? null, roi: roi?.number ?? null, durationSeconds: duration?.seconds ?? null, name,
                guestShopId: guestShopOf(back), audience: back === null ? null : audienceForBody(back, awemeId),
            });
            const desired = `heat:${name}`;
            const spend = mode === 'nobid' ? `a TOTAL budget of ${budget.text} yuan within ${duration.text} hour(s)`
                : `a DAILY budget of ${budget.text} yuan, EVERY DAY until it is ended, ${goal === 'net-roi' ? `净成交ROI goal ${roi.text}` : `bid ${bid.text} yuan per 成交`}`;
            const what = material === 'live' ? '直播间画面' : `${videos.length} video(s)`;
            const plan = {
                id, current: row?.entry ? `(素材追投 cell: ${row.entry.state}${row.entry.showStatus === null ? '' : `, showStatus ${row.entry.showStatus}`})` : '(素材追投 cell not read)', desired, idInRequest: true,
                ...(blocked.length ? { blocked } : {
                    previewDetail: `will create a 素材追投 task (${mode === 'nobid' ? '放量追投' : goal === 'net-roi' ? '控成本追投 · 净成交ROI' : '控成本追投 · 直播间成交'}) on plan ${id} for ${what}: ${spend}${audience === null ? '' : `, with an audience${audience.newCustomers === 'shop' ? ' (店铺新客)' : ''}`}, named as given`
                        + (warnings.length ? ' — see warnings' : ''),
                }),
            };
            // The baseline of the read-back: filtered by task name (SearchFilter) before the write, so plans with >50/100+ historical tasks never truncate or pollute the baseline.
            let baseline = null;
            if (opts.execute && blocked.length === 0) {
                try {
                    baseline = await readTasks(t, account, { planId: id, plan: state, search: name, now: (ctx.now ?? Date.now)() });
                } catch (err) {
                    if (stopOf(err) !== null) throw err;
                    baseline = { unavailable: masked(err?.message ?? err) };
                }
            }
            const request = {
                name, smartBidType: SMART_BID[mode], budgetUnits: budget.units, bidUnits: bid?.units ?? null, durationSeconds: duration?.seconds ?? null, externalAction: mode === 'custom' ? 169 : null,
                deepExternalAction: goal === 'net-roi' ? DEEP_EXTERNAL_ACTION_NET_ROI : 0, roi: roi?.number ?? null,
            };
            const answers = [];
            let failedVideos = [];
            let refused = false;
            let createdId = null;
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
                        createdId = createdTaskIdOf(sent.data);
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
                    // Prefer exact single-task lookup by `createdId` (AssistTaskFilter.AssistTaskIDs) when the create answer returned `data.id`; fall back to exact name SearchFilter otherwise.
                    // Keep waiting patiently through transient totalNum/row lag (`!list.complete`) while the newly created task has not appeared yet.
                    const byId = createdId !== null;
                    const usable = baseline !== null && baseline.unavailable === undefined && baseline.complete === true;
                    // A row of the new task that is not recognised yet (the list now and then gives a row without its material entry for a few seconds: docs/VALIDATION.md sections 85, 86) is read again.
                    const settled = (list) => refused || (byId
                        ? list.tasks.some((x) => x.id === createdId && x.recognised !== false)
                        : (!usable || (list.complete === true && newNamed(taskIdsOf(baseline), list, name).length > 0)));
                    const config = baseline?.config ?? null;
                    const query = byId ? { taskIds: [createdId] } : { search: name };
                    const { result, reads: n } = await readPatiently(() => readTasks(t, account, { planId: id, plan: state, config, ...query, now: (ctx.now ?? Date.now)() }), settled, { pause: ctx.sleep });
                    reads = n;
                    observed = observeHeatStart({ baseline, after: result, request, createdId });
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
                        ...(roi === null ? {} : { roi: roi.number }),
                        audience: audience === null ? null : {
                            gender: audience.gender, age: audience.age, excludeOwnFans: audience.excludeOwnFans, newCustomers: audience.newCustomers ?? null,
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
                            source: 'the plan\'s 素材追投 task list', lookup: createdId !== null ? 'taskId' : 'name', ...(createdId === null ? {} : { createdId }),
                            compared: observed.compared, problems: observed.problems, ...(observed.baseline ? { baseline: observed.baseline } : {}), ...(observed.listing ? { listing: observed.listing } : {}),
                            ...(observed.notCarried ? { notCarried: observed.notCarried } : {}), ...(observed.listedWithName ? { listedWithName: observed.listedWithName } : {}),
                            ...(observed.task ? { task: observed.task } : {}), ...(reads > 1 ? { reads } : {}),
                        },
                    }),
                    ...(taskId === null ? {} : { taskId }),
                    evidence: parts === null ? null : goal === 'net-roi' ? {
                        grade: 'A', seenOnTheWire: true,
                        basis: 'the page\'s own create of a 控成本 · 净成交ROI task with 店铺新客 and 抖音号粉丝排除 on 2026-12-04 (status_code 0, data.id): this body is built key by key after it',
                    } : {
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
