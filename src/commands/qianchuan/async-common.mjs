// What the 千川 asynchronous batch tasks share (QC-18): the task-center paths, the enumerations the plan table's own code names, the
// reading of a task's state, and the request builders of the two ASYNC submit endpoints of the plan table's batch bar. Not a command:
// it exports no `run`. The commands built on it are `async-task-status` (a read), the two writes for MORE THAN TEN plans, `async-plan-pause` and `async-plan-delete`
// (see "THE SUBMIT" below), and `async-plan-delete-inefficient` (the dialog's one-task delete, which reads its answer with `parseAsyncSubmit` too); plan-switch and plan-delete stay
// as they are (at most ten plans).
//
// THE TASK CENTER (bundle store qianchuan; the plan table app `qc/uni-pmc` and the tools app `qc_main_mono/tools`, read 2026-09-30):
//   GET /ad/api/tool/v1/task/center/get-batch-task-list   the 批量任务 page's list (the existing `batch-tasks` command)
//   GET /ad/api/tool/v1/task/center/get-task-by-ids       { ids: "<id>,<id>" } — the poll of the page's "批量操作" notice (TaskNotice; two
//                                                         identical copies: uni-pmc index~9.a3cc35b3.js @44141 and tools index~104.1043921f.js @87836)
//   GET /ad/api/tool/v1/task/center/get-task-detail       named in the plan table's API map (uni-pmc index~162.7d74bb51.js @69811) and linked
//                                                         from the notice as /tools/task-center/task-detail?task_id=<id>; NO call site in the
//                                                         store (its page is another app), so its request shape is unknown: not implemented.
// THE POLL, as the page reads it: the wrapper returns the answer's `data` (status_code 0) and the caller reads `.data` of it, a MAP from task
// id to { taskStatus, batchTaskProcessNum: { success, failed, total }, taskType: { objectType, optType }, … }; an id the map does not
// carry is marked by the page `{ id, timeout: true, taskStatus: DONE }` ("任务状态获取失败，请前往任务中心查看"). The counters are read
// with h = (v, d) => (+v == v ? +v : d || 0): numbers and strings of digits count, anything else is 0. The page's own predicates:
// all succeeded = taskStatus DONE and succNum === totalNum; has failures = DONE and failNum > 0; all failed = failNum === totalNum;
// partial = failures and failNum < totalNum. It polls every 4 s while a task is RUNNING and gives up 4.5 s after all are DONE.
// THE PAGE DISAGREES WITH ITSELF about a task that counted nothing: the notice's "all succeeded" (`j`, uni-pmc index~9 @41125) is `DONE && succNum === totalNum`, true for 0 of 0, while the
// completion callback that a caller of the notice registers (`et` @43822) answers "success" only for `totalNum > 0 && succNum === totalNum`, so 0 of 0 is "failed" there. A DONE task with
// a total of 0 is therefore neither: `allSucceeded` is null for it (unknown), never true — a caller polling after a submit must not read "all succeeded" for a batch that processed nothing.
// NO ANSWER of get-task-by-ids has been captured (grade B: the page's code only); the answer contract below is what that code reads.
//
// ENUMERATIONS, as the plan table's own shared enums name them (uni-pmc index~143.0fc3f3f0.js @56954-58705; the Chinese words are its texts):
//   task status   { RUNNING: 1, DONE: 2 }                                                      (`TEg`)
//   object type   { AD: 1 计划, CAMPAIGN: 2 计划组, AssistTask: 4 任务, DeleteInefficientPlan: 5 低效计划 }; the shared typings add AwemeUid: 3 (no text)
//   operation     ENABLE 1 启动, DISABLE 2 暂停, DELETE 3 删除, UPDATE_BID 4 修改出价, UPDATE_BUDGET 5 修改预算, AD_UPDATE_WEEK_TIME 6 修改投放时段,
//                 AD_UPDATE_SCHEDULE 7 修改投放时间, AD_UPDATE_DELIVERY_SECONDS 8 修改投放时长, UPDATE_LOCATION 9 修改地域, REVIVE_AD 10 (no text),
//                 AD_UPDATE_ROI_GOAL_AD 11 修改ROI目标, AdEnableMaterials 12 启动素材, AdDisableMaterials 13 暂停素材, AdDeleteMaterial 14 删除素材,
//                 AdUpdateQCPX 15, AdUpdateBrandHeatingLevel 16, AdUpdateRoi2Goal 19, UnlimitedMaterialTransfer 20 转投, UnlimitedMaterialDelete 21
//                 删除, Frozen 22 停止, BatchAdUpdateRoi2GoalPayToPure 24, BatchAdUpdateRoi2GoalPureToPure 25, BatchUpgradeOverallMarketing 27,
//                 BatchAdUpdateRoi2GoalOverall 28, BatchDeleteInefficientPlan 29 删除, BatchAdvUpdateAigcCreativeSwitch 30,
//                 BatchAdUpdateSmartShippingInsuranceMode 33, BatchAdvUpdateCrossMargoalCreativeSwitch 34.
//   A code outside these tables keeps its number and gets name null — never a guess.
//
// THE SUBMIT (the two async-plan-* commands; never really executed): with MORE THAN TEN plans selected, the plan table's batch bar
// (uni-pmc index~141.620e630c.js @62122-62712, `u` / `s` / `m` / `c` / `p`) does not use batch_update_operation but two asynchronous endpoints, and remembers the task:
//   POST /ad/ecom/marketing/api/v1/promotion/batch_update_ad_opt_status   { forceAsync, adsData: [{ adId, isPause }, …] }   (start / pause)
//   POST /ad/ecom/marketing/api/v1/promotion/batch_delete_ad              { forceAsync, adsData: [{ adId }, …] }             (delete)
//   `forceAsync` is `ids.length > 10` (`u`); `isPause` is true for the pause action and false for the start; the API map of the plan table
//   writes the two paths as `${c}/batch_update_ad_opt_status` and `${c}/batch_delete_ad` with c = `${xf}/promotion` and xf = "/ad/ecom/marketing/api/v1"
//   (index~162 @69561 and module 864108 @54015). The answer is read for `data.taskId`: a task id other than "0" is the async task, which
//   the page hands to the notice above (`jD.push(taskId)`); anything else the page treats as "not submitted" (`{ refresh: false }`).
//   The request layer is the plan table's own (aavid in the QUERY only, see plan-common.mjs); the two bodies are builders here so that the
//   commands are testable. What a run adds — the account rules, the per-target verdict from the plans' own state (not from the task's counters), the single
//   send — is in the commands; the poll is `async-task-status`.

import { DyError } from '../../errors.mjs';
import { readJson, objectField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { parseWriteResponse } from '../../write-plan.mjs';
import { accountGet, enumName, mismatch } from './common.mjs';

export const TASK_PATHS = Object.freeze({
    list: '/ad/api/tool/v1/task/center/get-batch-task-list',
    byIds: '/ad/api/tool/v1/task/center/get-task-by-ids',
    detail: '/ad/api/tool/v1/task/center/get-task-detail',
});

/** The two asynchronous submit endpoints of the plan table's batch bar (async-plan-pause / async-plan-delete send them; see the header). */
export const ASYNC_PATHS = Object.freeze({
    optStatus: '/ad/ecom/marketing/api/v1/promotion/batch_update_ad_opt_status',
    remove: '/ad/ecom/marketing/api/v1/promotion/batch_delete_ad',
});

/** The plan table's own line between the synchronous request and the asynchronous task (`ids.length > 10`). */
export const SYNC_LIMIT = 10;

export const TASK_STATUS = Object.freeze({ RUNNING: 1, DONE: 2 });
export const TASK_STATUS_NAMES = Object.freeze({ 1: 'RUNNING', 2: 'DONE' });

// 1, 2, 4 and 5 are the plan table's own enum (uni-pmc index~143 @56954); 3 is the name the shared typings give (BatchTaskObjectType { Ad 1, Campaign 2, AwemeUid 3, AssistTask 4 },
// uni-pmc index~75.157430b0.js @6730 and its copies): no text for it in the page, so no label.
export const TASK_OBJECT_TYPES = Object.freeze({ 1: 'AD', 2: 'CAMPAIGN', 3: 'AwemeUid', 4: 'AssistTask', 5: 'DeleteInefficientPlan' });
export const TASK_OBJECT_LABELS = Object.freeze({ 1: '计划', 2: '计划组', 4: '任务', 5: '低效计划' });

export const TASK_OPT_TYPES = Object.freeze({
    1: 'ENABLE', 2: 'DISABLE', 3: 'DELETE', 4: 'UPDATE_BID', 5: 'UPDATE_BUDGET', 6: 'AD_UPDATE_WEEK_TIME', 7: 'AD_UPDATE_SCHEDULE',
    8: 'AD_UPDATE_DELIVERY_SECONDS', 9: 'UPDATE_LOCATION', 10: 'REVIVE_AD', 11: 'AD_UPDATE_ROI_GOAL_AD', 12: 'AdEnableMaterials',
    13: 'AdDisableMaterials', 14: 'AdDeleteMaterial', 15: 'AdUpdateQCPX', 16: 'AdUpdateBrandHeatingLevel', 19: 'AdUpdateRoi2Goal',
    20: 'UnlimitedMaterialTransfer', 21: 'UnlimitedMaterialDelete', 22: 'Frozen', 24: 'BatchAdUpdateRoi2GoalPayToPure',
    25: 'BatchAdUpdateRoi2GoalPureToPure', 27: 'BatchUpgradeOverallMarketing', 28: 'BatchAdUpdateRoi2GoalOverall', 29: 'BatchDeleteInefficientPlan',
    30: 'BatchAdvUpdateAigcCreativeSwitch', 33: 'BatchAdUpdateSmartShippingInsuranceMode', 34: 'BatchAdvUpdateCrossMargoalCreativeSwitch',
});
/** The page's own words for the operations that have one (REVIVE_AD has none). */
export const TASK_OPT_LABELS = Object.freeze({
    1: '启动', 2: '暂停', 3: '删除', 4: '修改出价', 5: '修改预算', 6: '修改投放时段', 7: '修改投放时间', 8: '修改投放时长', 9: '修改地域', 11: '修改ROI目标',
    12: '启动素材', 13: '暂停素材', 14: '删除素材', 15: '批量修改智能优惠券', 16: '批量修改加热调控', 19: '修改整体支付ROI目标', 20: '转投', 21: '删除',
    22: '停止', 24: '优化目标修改为净成交ROI', 25: '修改净成交ROI目标', 27: '批量升级乘方', 28: '修改综合营销ROI目标', 29: '删除',
    30: '批量开启AIGC素材创意', 33: '批量开启智能运费险', 34: '批量开启智能优选-推商品自选素材',
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/**
 * A counter as the page reads it (`h`): a whole number, or a string of digits; anything else is not a count. Absent or null is null (the
 * page would say 0; a tool must not turn "no number" into a number). A present value that is neither is SCHEMA_MISMATCH.
 */
function counter(obj, field, what) {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (typeof v === 'number') {
        if (!Number.isSafeInteger(v) || v < 0) throw mismatch(what, `"batchTaskProcessNum.${field}" is ${v}, not a count`);
        return v;
    }
    if (typeof v === 'string' && /^\d{1,15}$/.test(v)) return Number(v);
    throw mismatch(what, `"batchTaskProcessNum.${field}" is ${kindOf(v)}${typeof v === 'string' ? ` (${JSON.stringify(v.slice(0, 20))})` : ''}, not a count`);
}

/** An enumeration code: a whole number (or a string of digits); anything else is not a code. Absent or null is null. */
function code(obj, field, what) {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
    if (typeof v === 'string' && /^-?\d{1,9}$/.test(v)) return Number(v);
    throw mismatch(what, `"${field}" is ${kindOf(v)}, not an enumeration code`);
}

/**
 * One task of the answer's map, checked and projected. `taskStatus` is the anchor (the page compares it to RUNNING and DONE): it must be an
 * integer, else SCHEMA_MISMATCH. The counters and the type block are optional (the page falls back to 0 / nothing); a present one must be well
 * formed. `state` restates the page's own predicates and nothing else.
 */
export function taskEntry(id, raw, what) {
    if (!isObject(raw)) throw mismatch(what, `the entry of task ${id} is ${kindOf(raw)}, not an object`);
    const status = raw.taskStatus;
    if (typeof status !== 'number' || !Number.isSafeInteger(status)) throw mismatch(what, `task ${id}: "taskStatus" is ${kindOf(status)}, not an integer`);
    const process = raw.batchTaskProcessNum;
    if (process !== undefined && process !== null && !isObject(process)) throw mismatch(what, `task ${id}: "batchTaskProcessNum" is ${kindOf(process)}, not an object`);
    const type = raw.taskType;
    if (type !== undefined && type !== null && !isObject(type)) throw mismatch(what, `task ${id}: "taskType" is ${kindOf(type)}, not an object`);
    const succeeded = process ? counter(process, 'success', what) : null;
    const failed = process ? counter(process, 'failed', what) : null;
    const total = process ? counter(process, 'total', what) : null;
    const objectType = type ? code(type, 'objectType', what) : null;
    const optType = type ? code(type, 'optType', what) : null;
    const done = status === TASK_STATUS.DONE;
    return {
        id,
        found: true,
        status: { code: status, name: enumName(TASK_STATUS_NAMES, status) },
        objectType: objectType === null ? null : { code: objectType, name: enumName(TASK_OBJECT_TYPES, objectType), label: enumName(TASK_OBJECT_LABELS, objectType) },
        operation: optType === null ? null : { code: optType, name: enumName(TASK_OPT_TYPES, optType), label: enumName(TASK_OPT_LABELS, optType) },
        succeeded, failed, total,
        // The page's predicates (uni-pmc index~9 @41125 and @43822): only meaningful once the counters are numbers; a DONE task that counted nothing (total 0) is null (see the header).
        allSucceeded: done && succeeded !== null && total !== null && total > 0 ? succeeded === total : null,
        hasFailures: done && failed !== null ? failed > 0 : null,
        allFailed: done && failed !== null && total !== null ? failed > 0 && failed === total : null,
        running: status === TASK_STATUS.RUNNING,
        done,
    };
}

/**
 * The answer of get-task-by-ids for the ids asked: { tasks: [entry | { id, found: false }], raw (the platform's map) }. `data.data` must be an
 * object (a map); a task the map does not carry is `found: false` (the page reads that as "status could not be fetched" and sends the operator
 * to the task center) — never as done, never as failed. A key the map carries that was not asked for is SCHEMA_MISMATCH: an answer for other
 * tasks cannot be attributed.
 */
export function tasksFrom(json, ids, what) {
    const data = objectField(json, 'data', what);
    const map = data.data;
    if (!isObject(map)) throw mismatch(what, `"data.data" is ${kindOf(map)}, not the map of tasks`);
    const asked = new Set(ids);
    for (const key of Object.keys(map)) {
        if (!asked.has(key)) throw mismatch(what, `the answer carries a task (${key.slice(0, 40)}) that was not asked for`);
    }
    const tasks = ids.map((id) => (Object.hasOwn(map, id) ? taskEntry(id, map[id], what) : { id, found: false }));
    return { tasks, raw: map };
}

/** GET get-task-by-ids for `ids` (strings of digits): one request, the page's own query (`ids`, comma-joined, plus the account). */
export async function readTasksByIds(t, account, ids) {
    if (!Array.isArray(ids) || ids.length === 0) throw new TypeError('readTasksByIds: at least one id');
    const site = SITES.qianchuan;
    const what = `批量任务状态 get-task-by-ids (${ids.length} 个)`;
    const json = await readJson(t, site, accountGet(site, account, TASK_PATHS.byIds, { ids: ids.join(',') }), { what });
    return tasksFrom(json, ids, what);
}

/**
 * The body of one asynchronous submit, exactly as the plan table's batch bar builds it (uni-pmc index~141 @62122-62712 `s` / `m`): `forceAsync` is
 * `ids.length > 10`, `adsData` one entry per plan; the pause / start endpoint adds `isPause` (true only for the pause). async-plan-pause ('pause') and async-plan-delete
 * ('delete') send these bodies; nothing sends the 'start' form (this loop offers no asynchronous start: plan-switch starts at most ten plans, each after its own pre-check).
 * `ids` are plan ids (strings); `action` is 'pause' | 'start' | 'delete'.
 */
export function asyncSubmitBody(ids, action) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string' || id === '')) throw new TypeError('asyncSubmitBody: plan ids are non-empty strings');
    if (action !== 'pause' && action !== 'start' && action !== 'delete') throw new TypeError('asyncSubmitBody: action is pause, start or delete');
    const forceAsync = ids.length > SYNC_LIMIT;
    if (action === 'delete') return { path: ASYNC_PATHS.remove, body: { forceAsync, adsData: ids.map((adId) => ({ adId })) } };
    return { path: ASYNC_PATHS.optStatus, body: { forceAsync, adsData: ids.map((adId) => ({ adId, isPause: action === 'pause' })) } };
}

/**
 * The task id an async submit answers with, as the page reads it: `data.taskId` other than "0" (and not empty). null when the answer does not
 * carry one (the page then treats the batch as not submitted). A task id that is not a string of digits is SCHEMA_MISMATCH.
 */
export function submittedTaskId(data, what, field = 'taskId') {
    if (!isObject(data)) return null;
    const v = data[field];
    if (v === undefined || v === null || v === '' || v === '0' || v === 0) return null;
    if (typeof v === 'number') {
        if (Number.isSafeInteger(v) && v > 0) return String(v);
        // a whole number beyond 2^53 has lost its digits already; a fraction or a negative is not a task id at all
        if (Number.isInteger(v) && v > 0) throw new DyError('ID_PRECISION_LOST', `${what}: the platform sent the task id as a number too large to be read exactly`);
        throw mismatch(what, `"${field}" is a number (${String(v)}), not a task id`);
    }
    if (typeof v !== 'string' || !/^\d{1,32}$/.test(v)) throw mismatch(what, `"${field}" is ${kindOf(v)}, not a string of digits`);
    return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// what the async-plan-* commands share

/**
 * How many plans one async run takes at most: the tool's OWN bound, not the platform's (the page's batch bar states none that was found). It keeps the reads around one
 * run — every plan's state before, and after — to a few hundred requests. The lower bound is the page's own line: with ten plans or fewer the page uses the synchronous
 * batch (plan-switch / plan-delete), never these endpoints.
 */
export const MAX_ASYNC_PLANS = 50;

/**
 * What the answer of an async submit says, in the structure runWritePlan attributes from. The endpoint answers ONE task for the whole batch: `data.taskId` (the page reads
 * it and only it, `taskId && taskId !== "0"`) — so the answer can acknowledge the batch, not a plan. A task id that is there is an acknowledgement
 * (ACCEPTED_UNVERIFIED for every plan, decided by the read-back); one that is missing, empty or "0" is what the page reads as "not submitted" — the platform said success and
 * named no task, which no shape seen explains — and leaves every plan INDETERMINATE. An `isAsync` that is present and not true / false is an anomaly as well.
 *
 * THE REST OF `data` IS READ, not dropped: nobody has seen the platform answer these endpoints, so the page's reading (the task id alone) is not a guarantee that nothing else is in the
 * answer. The answer goes through the write base's own parse (`errorCount`, `errorDetails`, a per-plan `list`): an error the platform reports makes the plans it covers FAILED (named
 * ones) or INDETERMINATE (unattributed ones, or an answer that contradicts itself) — never "acknowledged with no reported error". A `data` with nothing but the task id (and `isAsync`)
 * stays the clean acknowledgement.
 *
 * `onTask` receives the task id (or null). A task id that is neither digits nor a safe number is an error (the base then reads the answer as unreadable) — EXCEPT a JSON number beyond 2^53:
 * the platform DID name a task (the page's test `taskId && taskId !== "0"` passes), only its digits are lost, so it cannot be polled. That is an anomaly (the plans are not attributed, no
 * plan is VERIFIED_SUCCESS) but not an unreadable answer: the batch was sent, and the read-back — which does not depend on the task id — is the only independent evidence there is.
 * `field` is `taskId` for the batch bar's endpoints and `TaskId` for the 一键删除低效计划 dialog's: the dialog tests only that TaskId is not falsy, so its "0" is worded apart.
 */
export function parseAsyncSubmit(data, options, onTask = () => {}, { field = 'taskId' } = {}) {
    const what = 'async submit answer';
    let taskId = null;
    let digitsLost = false;
    try {
        taskId = submittedTaskId(data, what, field);
    } catch (err) {
        if (err?.code !== 'ID_PRECISION_LOST') throw err;
        digitsLost = true;
    }
    onTask(taskId);
    const anomalies = [];
    if (digitsLost) {
        anomalies.push(`the answer names a task, but data.${field} is a JSON number beyond 2^53, so its digits are lost and the task cannot be polled with async-task-status; `
            + 'no plan is attributed to it — the plans\' own state, read back, is the only evidence');
    } else if (taskId === null) {
        const zeroText = isObject(data) && data[field] === '0';
        anomalies.push(field === 'TaskId' && zeroText
            ? 'the answer\'s data.TaskId is "0": the 一键删除 dialog only tests that TaskId is not empty (its own code would call "0" a submitted task), but "0" names no task that can be polled, so it is not read as an acknowledgement'
            : `the answer names no task (data.${field} is missing, empty or "0"), which the page reads as "not submitted"`);
    }
    const isAsync = isObject(data) ? data.isAsync : undefined;
    if (isAsync !== undefined && isAsync !== null && typeof isAsync !== 'boolean') anomalies.push('the answer\'s isAsync is present but is not true or false');
    const parsed = parseWriteResponse(isObject(data) ? data : {}, { ...options, idKind: 'id' });
    return anomalies.length === 0 ? parsed : { ...parsed, anomalies: [...parsed.anomalies, ...anomalies], trustworthy: false };
}

/**
 * Why a batch with `count` plans left to send is NOT sent: the page's own line (MORE THAN SYNC_LIMIT plans go to this asynchronous task; fewer use the synchronous batch). The one sentence
 * a run refuses with (its `preSendCheck`) and a preview shows, so the two say the same. `verb` is 'pause' | 'delete', `left` names what was left out, `alternative` the command to use.
 */
export const tooFewReason = (count, { verb, left, alternative }) => `only ${count} plan(s) are left to ${verb} once ${left} are left out; the plan table's batch bar submits this asynchronous task for more than ${SYNC_LIMIT} `
    + `and uses the synchronous batch for fewer, so no request is sent — use ${alternative} for them`;

/**
 * A PREVIEW applies the run's own count rule. A run whose plans — after the blocked, the unchanged and the ones whose approved baseline drifted are left out — are SYNC_LIMIT or fewer sends
 * NOTHING (its `preSendCheck`); the write base does not call that check in a preview, so a preview would go on describing a request (`forceAsync: false`, a handful of ids) that no run
 * would send. This marks the would-be-sent plans of a preview as blocked with the run's own sentence, so the base describes no request and each plan says why; a run (`execute`) is left alone.
 * The drift test mirrors the base's (`approvedCurrent` present and not equal to `current`). Returns { plans, note } — the plans to hand to runWritePlan and a batch-level note (or null).
 */
export function previewCountRule(plans, { execute, reasonOf }) {
    if (execute) return { plans, note: null };
    const drifted = (p) => p.approvedCurrent !== undefined && p.approvedCurrent !== null && String(p.current) !== String(p.approvedCurrent);
    // the write base's own test (blockReason): only undefined, false and an empty list mean "not blocked"
    const isBlocked = (p) => p.blocked !== undefined && p.blocked !== false && !(Array.isArray(p.blocked) && p.blocked.length === 0);
    const wouldSend = plans.filter((p) => !p.noChange && !isBlocked(p) && !drifted(p));
    if (wouldSend.length === 0 || wouldSend.length > SYNC_LIMIT) return { plans, note: null };
    const reason = reasonOf(wouldSend.length);
    return { plans: plans.map((p) => (wouldSend.includes(p) ? { ...p, blocked: [reason] } : p)), note: `a run with --execute would send nothing: ${reason}` };
}

/**
 * The availability paragraph of an ASYNC write command, in the four levels this loop keeps apart (the shared `availability` of plan-common.mjs speaks of an authorized real test, and
 * none of these has ever been run): 1 registered and previewable, 2 execution path verified OFFLINE against a fake platform, 3 real execution authorized — no, 4 really executed and
 * read back — no. `evidence` says where the request comes from.
 */
export const asyncAvailability = (evidence) => `Availability: (1) registered and previewable; (2) execution path implemented and verified OFFLINE against a fake platform that answers only in shapes the page's
code reads; (3) real execution is NOT authorized by this command; (4) it has NEVER been really executed or read back, and no answer of the endpoint was ever captured. Request-source evidence:
${evidence}. "seenOnTheWire: false" in the result means exactly that.
`;

/** The lines that say how to follow a submitted task: the poll and the plans' own state. */
export const asyncFollowUp = (taskId) => ({
    taskId,
    poll: `qianchuan async-task-status --id ${taskId}`,
    note: 'the task runs on the platform: the plans\' own state (qianchuan campaign-detail --id <plan id>, or the command\'s preview) is what says which of them changed; the task\'s counters only count',
});
