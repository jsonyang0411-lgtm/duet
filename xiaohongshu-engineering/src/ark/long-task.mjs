// 长任务 (long_task): the batch writes of the promotion, activity and legacy ark front ends are not plain requests but TASKS. Pure: the body of a submit, the poll's request and a strict
// reading of the answers. Nothing here sends anything.
//
//   POST /api/edith/long_task/task/submit        header x-subsystem: ark
//        {task_name, module_name, input: {extra: {…}, file_info?: {file_id, cloud_type, biz_name, scene}}, subsystem_alias: "ark"}
//        → data {task_id}: the HTTP answer only proves the task was ACCEPTED
//   GET  /api/edith/long_task/task/detail?task_id=<id>   header x-subsystem: ark
//        → data {task: {status, result: {success, msg, file_url, extra_json}}}
//
// Page code (promotionark chunk 4665 module 36864 — the starter; chunk 4378 module 82025 — the poller; activityark and ark-app-promotion carry the same pair): the page polls every
// second; `status` 3 is finished, 0 / 1 / 2 keep polling, 4 is "task timeout" and 5 "task error"; a finished task's `result.success` is the task's own verdict and `result.msg` is "Finished"
// when it did what it was asked; the rows that failed come back as a spreadsheet at `result.fileUrl`. The body goes through the page's `transform` (docs/REVERSE-ENGINEERING.md: the write
// specs of round 19, marketing §1.3), so the nested keys are snake_case on the wire (`extra.add_targets`, `file_info.file_id`) — `toWire` does that conversion.
//
// What the real platform answered on 2026-10-13 (one guarded read each, `xhs probe`, app promotionark, the page's header): a well-formed id nobody owns → HTTP 200, success false,
// code 1001, msg "ok", data null (readPlatform reports it as a platform error: a task this run submitted is known, so an unknown id means the id was mistaken); an id that is not an id →
// code -10086 "系统内部错误!!". The poll endpoint is a plain GET and needs no registration in the read guard.
//
// What nobody has seen yet: an answer of a FINISHED task (the account has run no long task of its own), so the keys of `result` and the form of `extra_json` are the page's. Both
// spellings of a key (`extra_json`, `extraJson`) are read; a shape that is neither is SCHEMA_MISMATCH, never a guess. A task that is still pending when the polling ends is reported as
// pending: the write was accepted, what it did is not known — the caller reads the object itself and does not submit again.

import { XhsError, usageError } from '../errors.mjs';
import { LONG_TASK_SUBMIT_PATH } from '../write-guard.mjs';
import { toWire } from './wire-case.mjs';

export const LONG_TASK_PATHS = Object.freeze({
    submit: LONG_TASK_SUBMIT_PATH,
    detail: '/api/edith/long_task/task/detail',
});

/** The business header of both calls, a [name, value] pair (buildRequest refuses a bare string). */
export const LONG_TASK_HEADER = Object.freeze(['x-subsystem', 'ark']);

/** The page's polling: every second; the page itself stops at the platform's own timeout status, so this cap only bounds a command that would otherwise wait for ever. */
export const POLL_INTERVAL_MS = 1000;
export const MAX_POLLS = 60;

/** The task statuses of the page's poller. */
export const TASK_STATUS = Object.freeze({ PENDING: [0, 1, 2], FINISHED: 3, TIMEOUT: 4, ERROR: 5 });

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The long-task answer has a shape the page code does not describe — capture the page and compare. Nothing was assumed.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const either = (o, a, b) => (Object.hasOwn(o, a) ? o[a] : Object.hasOwn(o, b) ? o[b] : undefined);

/**
 * The body of a submit, as it is on the wire. `extra` is written the way the page's code writes it (camelCase) and is converted; `fileInfo` likewise.
 * The keys the registry's check expects at the top level are exactly: task_name, module_name, input, subsystem_alias.
 */
export function longTaskBody({ taskName, moduleName, extra, fileInfo }) {
    if (typeof taskName !== 'string' || !/^[a-z][a-z0-9_]*$/.test(taskName)) throw usageError(`a long task has a snake_case task name (got ${JSON.stringify(taskName)})`);
    if (typeof moduleName !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(moduleName)) throw usageError(`a long task has a module name (got ${JSON.stringify(moduleName)})`);
    if (!isObject(extra)) throw usageError('a long task\'s extra is an object');
    const input = { extra };
    if (fileInfo !== undefined) input.fileInfo = fileInfo;
    return { task_name: taskName, module_name: moduleName, input: toWire(input), subsystem_alias: 'ark' };
}

/** The poll's request spec (for `req(site, LONG_TASK_PATHS.detail, spec)`). */
export function taskDetailSpec(taskId) {
    if (typeof taskId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(taskId)) throw usageError(`a task id is text of letters and digits (got ${JSON.stringify(taskId)})`);
    return { method: 'GET', query: { task_id: taskId }, headers: [[...LONG_TASK_HEADER]] };
}

/**
 * The task id of a submit's answer (`data`). The write has been sent by now: a missing id is a problem to REPORT, not a reason to fail the write — the caller reads the object back
 * and says the task could not be followed.
 * @returns {{taskId: string|null, problem: string|null}}
 */
export function parseSubmitAnswer(data) {
    if (!isObject(data)) return { taskId: null, problem: 'the submit answered without a data object' };
    const id = either(data, 'task_id', 'taskId');
    if (typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id)) return { taskId: id, problem: null };
    if (Number.isSafeInteger(id) && id > 0) return { taskId: String(id), problem: null };
    return { taskId: null, problem: id === undefined ? 'the submit answer carries no task id' : 'the submit answer\'s task id is not an id' };
}

/**
 * A strict reading of one poll answer (`data` of GET task/detail).
 * @returns {{status: number, state: 'pending'|'finished'|'timeout'|'error', success: boolean|null, message: string|null, extra: object|null, hasFailureFile: boolean, failureFileUrl: string|null}}
 *   `failureFileUrl` is a signed download link: it is returned for a caller that was asked for --raw and is never printed otherwise.
 */
export function parseTaskDetail(data) {
    if (!isObject(data)) throw changed('task/detail: the answer has no data object');
    const task = data.task;
    if (!isObject(task)) throw changed('task/detail: data.task is missing or not an object');
    const status = task.status;
    if (!Number.isSafeInteger(status) || status < 0 || status > 5) throw changed(`task/detail: task.status is not one of the page's statuses 0–5 (got ${JSON.stringify(status)})`);
    const state = status === TASK_STATUS.FINISHED ? 'finished' : status === TASK_STATUS.TIMEOUT ? 'timeout' : status === TASK_STATUS.ERROR ? 'error' : 'pending';
    const out = { status, state, success: null, message: null, extra: null, hasFailureFile: false, failureFileUrl: null };
    const result = task.result;
    if (result === undefined || result === null) {
        if (state === 'finished') throw changed('task/detail: a finished task has no result');
        return out;
    }
    if (!isObject(result)) throw changed('task/detail: task.result is not an object');
    if (result.success !== undefined && typeof result.success !== 'boolean') throw changed('task/detail: result.success is not true or false');
    if (state === 'finished' && result.success === undefined) throw changed('task/detail: a finished task\'s result has no success');
    out.success = result.success ?? null;
    if (result.msg !== undefined && result.msg !== null) {
        if (typeof result.msg !== 'string') throw changed('task/detail: result.msg is not text');
        out.message = result.msg;
    }
    const url = either(result, 'file_url', 'fileUrl');
    if (url !== undefined && url !== null && url !== '') {
        if (typeof url !== 'string') throw changed('task/detail: result.file_url is not text');
        out.hasFailureFile = true;
        out.failureFileUrl = url;
    }
    const json = either(result, 'extra_json', 'extraJson');
    if (json !== undefined && json !== null && json !== '') {
        if (typeof json !== 'string') throw changed('task/detail: result.extra_json is not JSON text');
        let parsed;
        try { parsed = JSON.parse(json); } catch { throw changed('task/detail: result.extra_json is not valid JSON'); }
        if (!isObject(parsed)) throw changed('task/detail: result.extra_json is not an object');
        out.extra = parsed;
    }
    return out;
}

/**
 * Follow a task with reads only, until it has finished, timed out or failed, or until `maxPolls` reads. Never submits again.
 * @param {object}   p
 * @param {Function} p.read        (taskId) → the poll answer's `data` (a guarded read through readPlatform)
 * @param {string}   p.taskId
 * @param {number}  [p.intervalMs]
 * @param {number}  [p.maxPolls]
 * @param {Function}[p.sleep]      (ms) → Promise (a test passes a recorder)
 * @returns {Promise<object>}      parseTaskDetail's result plus `polls` (how many reads) and `settled` (false: still pending when the polling ended)
 */
export async function pollLongTask({ read, taskId, intervalMs = POLL_INTERVAL_MS, maxPolls = MAX_POLLS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    if (!Number.isSafeInteger(maxPolls) || maxPolls < 1) throw usageError('maxPolls must be a positive whole number');
    let last = null;
    for (let polls = 1; polls <= maxPolls; polls += 1) {
        last = parseTaskDetail(await read(taskId));
        if (last.state !== 'pending') return { ...last, polls, settled: true };
        if (polls < maxPolls) await sleep(intervalMs);
    }
    return { ...last, polls: maxPolls, settled: false };
}

/**
 * What a follow-up read-back should say about a task, as the pieces runWritePlan's readAfter hands back: `refused` (the task's own failure, which runWritePlan reads the object back
 * against), and `notes` (a task that is still running, or one that produced a failure file).
 */
export function taskVerdict(task) {
    const notes = [];
    let refused = null;
    if (task.state === 'finished') {
        if (task.success === false) refused = `the task finished unsuccessfully${task.message ? `: ${task.message}` : ''}${task.hasFailureFile ? ' (the platform wrote a file of the rows that failed; it is not downloaded)' : ''}`;
        else if (task.hasFailureFile) notes.push('the task finished, and the platform wrote a file of the rows that failed (not downloaded): some rows may not have been applied');
    } else if (task.state === 'timeout') refused = 'the platform reported the task as timed out';
    else if (task.state === 'error') refused = `the platform reported the task as failed${task.message ? `: ${task.message}` : ''}`;
    else notes.push(`the task was still running after ${task.polls} read${task.polls === 1 ? '' : 's'}: what it did is not known yet; read the object again later, do not submit again`);
    return { refused, notes };
}
