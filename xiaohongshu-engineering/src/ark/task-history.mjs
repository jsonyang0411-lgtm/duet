// 商品 · 批量操作记录 (task-history), read only: the 商品管理 page's 批量操作 → 批量操作记录 (route /app-item/tools/task_result_list, frontend itemark — XYS) and the status of one
// asynchronous task. Pure: the requests the page sends and a strict reading of each answer. Nothing here sends anything.
//
// Page code (itemark chunk 744, module 99921 `TaskResultList`; the poller is module 6669 of chunk 9244; the spec read from it is in docs/REVERSE-ENGINEERING.md §第十九轮 and the
// task's own spec), `transform:false`, so the keys on the wire are the camelCase of the code:
//
//   POST product/query_history_task  {pageNo, pageSize, toolsType: [] | [type], taskStatus?, timeFrom?, timeTo?}
//        → data {response: {success, code}, total, historyTaskInfo: [row]}
//   GET  product/query_task_status?taskId=<id>
//        → data {response: {success, msg, code}, task: {id, status, progress, createTime, totalCount, finishedCount, interrupted, result: {msg, extraJson, success, code}}}
//
// What the real answers of 2026-10-13 (docs/VALIDATION.md, `xhs probe`, one account, 21 records) added to the page code:
//
//   * a history row carries MORE than the page reads: `taskId` (a text of digits — the id `query_task_status` takes; the spec's "rows carry no task id" describes the columns the
//     page SHOWS), `taskType` (the number the 操作类型 filter sends), `finishTime` (ms), and the operator's identity (`auditInfo`: user id, name, IP, account numbers) and `sellerId`,
//     which are never returned here without --raw. A row with failures also carries `failedUrl` (a signed download link). `fileUrl` and `errorMsg` are in the page code (exports;
//     failed tasks) and were not seen on any row;
//   * 已完成 (taskStatus 2) is the task's own state, not success: a task with most of its specifications failed is 已完成. totalCount = successCount + failedCount on 21 of 21 rows;
//   * every filter is applied by the platform: toolsType, taskStatus, and timeFrom / timeTo — a CLOSED interval on createTime (a row at exactly timeFrom and one at exactly timeTo are
//     both inside), either end alone works. A value the page does not offer (toolsType 999, taskStatus 9) is answered ok with an EMPTY list — it looks like "no records" — so only
//     the page's own values are sent;
//   * the list is newest first (createTime and taskId both strictly decreasing, 21 of 21); page size 100 is honoured (all 21 rows in one answer) and page 2 of size 20 answers the one
//     row left, total 21 on every page;
//   * the status answer's `task.createTime` is a JAVA Date.toString text ("Mon Jan 05 09:30:15 CST 2026") — Beijing wall time: read as +08:00 it equals the history row's createTime
//     (5 of 5). `task.totalCount` and `task.finishedCount` are 0 on a finished task (5 of 5); the real counts are in `result.extraJson`, a JSON TEXT: {total, successCount, failCount}
//     and, with failures, {failData: [...], failUrl}. failData is NOT the whole list of failures: a few failures were listed row by row ({id, name, message, extendAttrs: {errCode}} — 4 rows
//     for 4 failures, error codes "309" and "303" as the page's own failure dialog special-cases them), many were ONE summary row ({id: "default_fail_data_id", message: "成功设置N个规格，
//     失败M个规格"}); the complete failed rows are in the file at failUrl, which is the history row's failedUrl (equal, 2 of 2);
//   * an id the platform does not know is NOT an HTTP error: HTTP 200, outer success true, and data.response {success: false, code: 500, msg: "[query task] long task is null"}; an id
//     that is not an id answers "invalid hexadecimal representation of an ObjectId" the same way.
//
// Never sent: the batch writes (batch_*, export_*, long_task/task/submit), which create the tasks this reads. Never returned by default: the operator's identity, the seller id and the
// file links (--raw), the product names of failure rows.

import { XhsError, usageError } from '../errors.mjs';
import { beijingDayEnd, beijingDayStart, daysInMonth } from '../dates.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const beijing = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);

export const TASK_APP = 'itemark';
export const TASK_PATHS = Object.freeze({ history: 'edith:/product/query_history_task', status: 'edith:/product/query_task_status' });
export const HISTORY_PAGE_DEFAULT = 20;
/** 100 was answered in full (21 rows, total 21); nothing larger has been tried. */
export const HISTORY_PAGE_MAX = 100;

// ── the page's filter values (TaskResultList) ──

/** 操作类型 (toolsType): the page's own options. */
export const TASK_TYPES = Object.freeze({
    1: '批量修改售价', 2: '批量修改库存', 3: '批量修改标题', 4: '批量删除', 5: '导出库存明细', 6: '导出库存流水', 7: '批量清空库存', 9: '延迟发货配置',
    10: '批量上下架', 11: '批量设置物流模板和发货时间', 12: '批量设置运费模板', 14: '批量修改属性',
});
export const TYPE_ALIASES = Object.freeze({
    price: 1, stock: 2, title: 3, delete: 4, 'export-stock': 5, 'export-stock-log': 6, 'clear-stock': 7, 'delivery-delay': 9, shelf: 10, logistics: 11, 'shipping-template': 12, attributes: 14,
});
/** 操作状态 (taskStatus) as the page labels it. The page shows any other value as 已完成; this reading does not. */
export const TASK_STATUSES = Object.freeze({ 1: '处理中', 2: '已完成', 3: '任务失败' });
export const STATUS_ALIASES = Object.freeze({ processing: 1, done: 2, failed: 3 });
/** The poller's status codes (module 88542 `Rr`; the page polls INIT and RUNNING again, FINISHED is the end, TIMEOUT and EXCEPTION are errors). */
export const POLL_STATUSES = Object.freeze({ 1: 'INIT', 2: 'RUNNING', 3: 'FINISHED', 4: 'TIMEOUT', 5: 'EXCEPTION' });

/** --type: one of the page's options, by number or by its alias; anything else is refused (the platform answers an unknown type with an empty list). */
export function parseType(text) {
    const s = String(text ?? '').trim();
    const code = Object.hasOwn(TYPE_ALIASES, s) ? TYPE_ALIASES[s] : /^\d+$/.test(s) ? Number(s) : Number.NaN;
    if (!Object.hasOwn(TASK_TYPES, code)) {
        throw usageError(`--type ${JSON.stringify(s)} is not one of the page's 操作类型: ${Object.entries(TASK_TYPES).map(([k, v]) => `${k} ${v}`).join(' · ')} (or ${Object.keys(TYPE_ALIASES).join(' | ')}); the platform answers an unknown type with an empty list, which looks like "none"`);
    }
    return code;
}

/** --status: processing | done | failed, or 1 | 2 | 3. */
export function parseStatus(text) {
    const s = String(text ?? '').trim();
    const code = Object.hasOwn(STATUS_ALIASES, s) ? STATUS_ALIASES[s] : /^\d+$/.test(s) ? Number(s) : Number.NaN;
    if (!Object.hasOwn(TASK_STATUSES, code)) {
        throw usageError(`--status ${JSON.stringify(s)} is not one of the page's 操作状态: ${Object.entries(TASK_STATUSES).map(([k, v]) => `${k} ${v}`).join(' · ')} (or ${Object.keys(STATUS_ALIASES).join(' | ')}); the platform answers an unknown status with an empty list, which looks like "none"`);
    }
    return code;
}

/** --task-id: a text the platform could have given (the taskId of an asynchronous write's answer or of a history row); the platform judges the rest. */
const TASK_ID = /^[A-Za-z0-9_-]{1,64}$/;
export function parseTaskId(text) {
    const s = String(text ?? '').trim();
    if (!TASK_ID.test(s)) throw usageError(`--task-id ${JSON.stringify(s)} is not a task id (letters, digits, "_" and "-", at most 64): use the taskId of an asynchronous write's answer or of a row of "xhs task-history"`);
    return s;
}

// ── the requests ──

/**
 * The list request, the page's object in its key order ({pageNo, pageSize, toolsType, taskStatus, timeFrom, timeTo}; the page's undefined values are not on the wire). `type` is one
 * code, sent as a one-element list as the page's single select does; no type is `[]`.
 */
export function historyBody({ page = 1, size = HISTORY_PAGE_DEFAULT, type, status, timeFrom, timeTo } = {}) {
    if (!Number.isInteger(page) || page < 1) throw usageError(`page must be a whole number from 1 (got ${page})`);
    if (!Number.isInteger(size) || size < 1 || size > HISTORY_PAGE_MAX) throw usageError(`the page size must be a whole number from 1 to ${HISTORY_PAGE_MAX} (got ${size})`);
    if (type !== undefined && !(Number.isSafeInteger(type) && Object.hasOwn(TASK_TYPES, type))) throw usageError(`type ${type} is not one the page offers`);
    if (status !== undefined && !(Number.isSafeInteger(status) && Object.hasOwn(TASK_STATUSES, status))) throw usageError(`status ${status} is not one the page offers`);
    for (const [name, v] of [['timeFrom', timeFrom], ['timeTo', timeTo]]) if (v !== undefined && !(Number.isSafeInteger(v) && v > 0)) throw usageError(`${name} must be Unix milliseconds (got ${v})`);
    if (timeFrom !== undefined && timeTo !== undefined && timeTo < timeFrom) throw usageError('timeTo is before timeFrom');
    return {
        pageNo: page,
        pageSize: size,
        toolsType: type === undefined ? [] : [type],
        ...(status !== undefined ? { taskStatus: status } : {}),
        ...(timeFrom !== undefined ? { timeFrom } : {}),
        ...(timeTo !== undefined ? { timeTo } : {}),
    };
}

/**
 * --from / --to (Beijing days) as the page's 操作时间: timeFrom is the first millisecond of `from`, timeTo the page's `endOf('day')` of `to` (23:59:59.999). Both ends are inside
 * the window (probed 2026-10-13). One end alone is applied by the platform too, though the page's range picker always sends both or neither.
 */
export function historyWindow(from, to) {
    return {
        ...(from ? { timeFrom: beijingDayStart(from) } : {}),
        ...(to ? { timeTo: beijingDayEnd(to) } : {}),
    };
}

// ── the history rows ──

/** Every field a row was seen to carry (21 rows) or the page code reads. Others are reported by name. */
const ROW_FIELDS = Object.freeze(['taskId', 'taskType', 'taskTypeName', 'taskStatus', 'createTime', 'finishTime', 'totalCount', 'successCount', 'failedCount', 'failedUrl', 'fileUrl', 'errorMsg', 'auditInfo', 'sellerId']);
/** What a row carries that is not returned without --raw: the operator's identity, the account's id, signed file links. */
const WITHHELD = Object.freeze(['auditInfo', 'sellerId', 'failedUrl', 'fileUrl']);

const optionalCount = (row, key, label) => {
    const v = row[key];
    if (v === undefined || v === null) return null;       // the page shows "-" for a count it was not sent; it is not 0
    if (!isCount(v)) throw changed(`${label}: ${key} is not a count (${JSON.stringify(v)})`);
    return v;
};
const optionalText = (row, key, label) => {
    const v = row[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw changed(`${label}: ${key} is not a text (${typeof v})`);
    return v;
};

function readRow(r, i, problems) {
    const label = `批量操作记录 ${i + 1}`;
    if (!isObject(r)) throw changed(`${label} is not an object`);
    if (typeof r.taskId !== 'string' || !TASK_ID.test(r.taskId)) throw changed(`${label} has no usable taskId (a text of letters, digits, "_" and "-")`);
    const id = r.taskId;
    if (!Number.isSafeInteger(r.taskType)) throw changed(`批量操作记录 ${id} has no taskType (a whole number)`);
    if (typeof r.taskTypeName !== 'string' || r.taskTypeName === '') throw changed(`批量操作记录 ${id} has no taskTypeName`);
    if (!Number.isSafeInteger(r.taskStatus)) throw changed(`批量操作记录 ${id} has no taskStatus (a whole number)`);
    if (typeof r.createTime !== 'number' || !Number.isFinite(r.createTime) || r.createTime <= 0) throw changed(`批量操作记录 ${id} has no createTime (Unix milliseconds)`);
    const typeLabel = TASK_TYPES[r.taskType] ?? null;
    if (typeLabel === null) problems.push(`${id}: taskType ${r.taskType} (${r.taskTypeName}) is not one of the page's 操作类型`);
    else if (typeLabel !== r.taskTypeName) problems.push(`${id}: the platform names taskType ${r.taskType} "${r.taskTypeName}", the page "${typeLabel}"`);
    const statusLabel = TASK_STATUSES[r.taskStatus] ?? null;
    if (statusLabel === null) problems.push(`${id}: taskStatus ${r.taskStatus} is not one of the page's three (the page would show it as 已完成)`);
    let finishedTs = null;
    if (r.finishTime !== undefined && r.finishTime !== null) {
        if (typeof r.finishTime !== 'number' || !Number.isFinite(r.finishTime) || r.finishTime <= 0) throw changed(`批量操作记录 ${id}: finishTime is not Unix milliseconds`);
        finishedTs = r.finishTime;
        if (finishedTs < r.createTime) problems.push(`${id}: finishTime is before createTime`);
    }
    const counts = { total: optionalCount(r, 'totalCount', label), success: optionalCount(r, 'successCount', label), failed: optionalCount(r, 'failedCount', label) };
    if (counts.total !== null && counts.success !== null && counts.failed !== null && counts.total !== counts.success + counts.failed) {
        problems.push(`${id}: totalCount ${counts.total} is not successCount ${counts.success} + failedCount ${counts.failed}`);
    }
    for (const f of ['failedUrl', 'fileUrl']) if (r[f] !== undefined && r[f] !== null && typeof r[f] !== 'string') throw changed(`批量操作记录 ${id}: ${f} is not a text`);
    if (r.auditInfo !== undefined && r.auditInfo !== null && !isObject(r.auditInfo)) throw changed(`批量操作记录 ${id}: auditInfo is not an object`);
    const has = (f) => typeof r[f] === 'string' && r[f].length > 0;
    return {
        taskId: id,
        type: { code: r.taskType, name: r.taskTypeName, known: typeLabel !== null },
        status: { code: r.taskStatus, name: statusLabel },
        createdAt: beijing(r.createTime), createdTs: r.createTime,
        finishedAt: finishedTs === null ? null : beijing(finishedTs), finishedTs,
        durationSeconds: finishedTs === null ? null : Math.max(0, Math.round((finishedTs - r.createTime) / 1000)),
        counts,
        failedFile: has('failedUrl'), resultFile: has('fileUrl'),
        errorMsg: optionalText(r, 'errorMsg', label),
    };
}

/**
 * One page of the history. Strict: the inner verdict, `total` a count and `historyTaskInfo` a list (present and empty for no match: {response, historyTaskInfo: [], total: 0}), each
 * row with its id, type, status and time. Counts the page tolerates as absent are null, never 0. The operator, the seller id and the file links are withheld (named in `withheld`)
 * unless `raw`, which carries the row as sent.
 */
export function readHistoryPage(data, { raw = false } = {}) {
    if (!isObject(data)) throw changed('批量操作记录: the answer\'s data is not an object');
    const verdict = data.response;
    if (!isObject(verdict) || typeof verdict.success !== 'boolean') throw changed('批量操作记录: the answer has no response.success verdict');
    if (verdict.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `批量操作记录 answered ok but its inner response says failure (code ${verdict.code ?? '-'}): ${verdict.msg || '(no message)'}`, { platformStated: true, responseReceived: true });
    }
    if (!isCount(data.total)) throw changed(`批量操作记录: total ${JSON.stringify(data.total)} is not a row count`);
    if (!Array.isArray(data.historyTaskInfo)) throw changed('批量操作记录: the answer has no historyTaskInfo list; a missing list is not an empty result');
    const problems = [];
    const withheld = new Set();
    const other = new Set();
    const rows = data.historyTaskInfo.map((r, i) => {
        const row = readRow(r, i, problems);
        for (const k of Object.keys(r)) {
            if (!ROW_FIELDS.includes(k)) other.add(k);
            else if (WITHHELD.includes(k) && !raw) withheld.add(k);
        }
        if (raw) row.raw = r;
        return row;
    });
    return { total: data.total, rows, withheld: [...withheld].sort(), otherFields: [...other].sort(), problems };
}

/** Newest first, as the platform lists them (21 of 21 rows, createTime and taskId both strictly decreasing). */
export function historyOrder(rows) {
    const problems = [];
    for (let i = 0; i + 1 < rows.length; i += 1) {
        if (rows[i].createdTs < rows[i + 1].createdTs) { problems.push(`row ${i + 1} (${rows[i].createdAt}) is older than row ${i + 2} (${rows[i + 1].createdAt}): the list is not newest first`); break; }
    }
    return problems;
}

// ── one task's status ──

/** The query string of the status read: the page's `{taskId}` as a GET param (transform:false, so camelCase). */
export const statusQuery = (taskId) => ({ taskId: parseTaskId(taskId) });

const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const WEEKDAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
const JAVA_DATE = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{2}) (\d{2}):(\d{2}):(\d{2}) CST (\d{4})$/;

/**
 * `task.createTime` as the platform writes it: a Java Date.toString text, "Mon Jan 05 09:30:15 CST 2026". The zone is Beijing (it equals the history row's createTime read as +08:00,
 * 5 of 5); any other zone abbreviation, a day that does not exist or a weekday that does not fit the date is not read, never guessed. → { ms, beijing } or null.
 */
export function parseTaskTime(text) {
    const m = JAVA_DATE.exec(typeof text === 'string' ? text : '');
    if (!m) return null;
    const [year, day, hour, minute, second] = [Number(m[7]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])];
    const month = MONTHS.indexOf(m[2]);
    if (day < 1 || day > daysInMonth(year, month + 1) || hour > 23 || minute > 59 || second > 59) return null;
    const wall = Date.UTC(year, month, day, hour, minute, second);
    if (new Date(wall).getUTCDay() !== WEEKDAYS.indexOf(m[1])) return null;
    return { ms: wall - 8 * 3600 * 1000, beijing: beijing(wall - 8 * 3600 * 1000) };
}

/**
 * result.extraJson — a JSON TEXT whose keys depend on the kind of task. Read: the three counts of a batch task ({total, successCount, failCount}, seen 5 of 5), `failData` (a few
 * failures row by row, many as one summary row — not the whole list) and `failUrl`. Absent, null and "" are "no extra information" (the page's `JSON.parse(extraJson || "{}")`); text
 * that is not a JSON object is a problem.
 */
function readExtra(result, problems) {
    const text = result?.extraJson;
    // known: false — there is no readable extraJson, so nothing is said either way (a failed-rows file is "unknown", not "none")
    const unknown = { known: false, fields: [], counts: null, failedRows: [], failedFile: false };
    if (text === undefined || text === null || text === '') return unknown;
    if (typeof text !== 'string') throw changed(`任务状态: result.extraJson is not a text (${typeof text})`);
    let value;
    try { value = JSON.parse(text); } catch { problems.push('result.extraJson is not JSON'); return unknown; }
    if (!isObject(value)) { problems.push('result.extraJson is not a JSON object'); return unknown; }
    const out = { known: true, fields: Object.keys(value).sort(), counts: null, failedRows: [], failedFile: typeof value.failUrl === 'string' && value.failUrl.length > 0 };
    const seen = ['total', 'successCount', 'failCount'].filter((k) => k in value);
    if (seen.length === 3) {
        if (![value.total, value.successCount, value.failCount].every(isCount)) problems.push('result.extraJson: total / successCount / failCount are not all counts');
        else {
            out.counts = { total: value.total, success: value.successCount, failed: value.failCount };
            if (value.total !== value.successCount + value.failCount) problems.push(`extraJson total ${value.total} is not successCount ${value.successCount} + failCount ${value.failCount}`);
        }
    } else if (seen.length > 0) problems.push(`result.extraJson has only some of total / successCount / failCount (${seen.join(', ')})`);
    if (value.failData !== undefined && value.failData !== null) {
        if (!Array.isArray(value.failData)) problems.push('result.extraJson.failData is not a list');
        else {
            out.failedRows = value.failData.map((f, i) => {
                if (!isObject(f)) { problems.push(`failData ${i + 1} is not an object`); return { id: null, message: null, errCode: null }; }
                const errCode = isObject(f.extendAttrs) && typeof f.extendAttrs.errCode === 'string' ? f.extendAttrs.errCode : null;
                return { id: typeof f.id === 'string' ? f.id : null, message: typeof f.message === 'string' ? f.message : null, errCode };
            });
        }
    }
    return out;
}

/** What a task's state, counts and failure signals add up to. FINISHED is not success: the page itself reads failData and failCount. */
function judgeTask(code, extra) {
    if (code === 1 || code === 2) return 'pending';
    if (code === 4) return 'timeout';
    if (code === 5) return 'exception';
    if (code !== 3) return 'unknown';
    const failures = (extra.counts !== null && extra.counts.failed > 0) || extra.failedRows.length > 0 || extra.failedFile;
    if (failures) return 'finished-with-failures';
    return extra.counts !== null ? 'finished-clean' : 'finished-unchecked';
}

/**
 * The answer of query_task_status for the task asked. Strict: the inner verdict, a `task` object whose `id` is the one asked (an answer about another task is a changed answer), a
 * whole-number `status`. The counts come from extraJson; the top-level totalCount / finishedCount are reported as the platform's own counters, which were 0 on every finished task seen.
 */
export function readTaskStatus(data, { taskId, raw = false } = {}) {
    if (!isObject(data)) throw changed('任务状态: the answer\'s data is not an object');
    const verdict = data.response;
    if (!isObject(verdict) || typeof verdict.success !== 'boolean') throw changed('任务状态: the answer has no response.success verdict');
    if (verdict.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `任务状态 answered ok but its inner response says failure (code ${verdict.code ?? '-'}): ${verdict.msg || '(no message)'}`, { platformStated: true, responseReceived: true });
    }
    const task = data.task;
    if (!isObject(task)) throw changed('任务状态: the answer has no task object; a missing task is not "finished"');
    if (typeof task.id !== 'string' || task.id.toLowerCase() !== String(taskId).toLowerCase()) throw changed(`任务状态: the answer is about task ${JSON.stringify(task.id)}, not the one asked (${taskId})`);
    if (!Number.isSafeInteger(task.status)) throw changed('任务状态: task.status is not a whole number');
    const problems = [];
    const pollName = POLL_STATUSES[task.status] ?? null;
    if (pollName === null) problems.push(`task.status ${task.status} is not one of the poller's codes (1 INIT, 2 RUNNING, 3 FINISHED, 4 TIMEOUT, 5 EXCEPTION); the page would say "未知错误"`);
    let result = null;
    if (task.result !== undefined && task.result !== null) {
        if (!isObject(task.result)) throw changed('任务状态: task.result is not an object');
        result = {
            code: Number.isFinite(task.result.code) ? task.result.code : null,
            success: typeof task.result.success === 'boolean' ? task.result.success : null,
            msg: typeof task.result.msg === 'string' ? task.result.msg : null,
        };
    } else if ([3, 4, 5].includes(task.status)) problems.push('a task in a final state has no result object');
    const extra = readExtra(task.result, problems);
    for (const f of ['totalCount', 'finishedCount', 'progress']) if (task[f] !== undefined && task[f] !== null && (typeof task[f] !== 'number' || !Number.isFinite(task[f]))) throw changed(`任务状态: task.${f} is not a number`);
    if (task.interrupted !== undefined && task.interrupted !== null && typeof task.interrupted !== 'boolean') throw changed('任务状态: task.interrupted is not a boolean');
    let created = null;
    if (typeof task.createTime === 'string') {
        created = parseTaskTime(task.createTime);
        if (created === null) problems.push('task.createTime is not the Java date text with the CST zone this reading knows: not interpreted');
        else if (created.ms <= 0) {
            problems.push('task.createTime is the Unix epoch or before: not used as the time of a task');
            created = null;
        }
    } else if (task.createTime === undefined || task.createTime === null) problems.push('task.createTime is absent');
    else throw changed('任务状态: task.createTime is not a text');
    const out = {
        id: task.id,
        status: { code: task.status, name: pollName },
        outcome: judgeTask(task.status, extra),
        final: [3, 4, 5].includes(task.status),
        progress: typeof task.progress === 'number' ? task.progress : null,
        interrupted: typeof task.interrupted === 'boolean' ? task.interrupted : null,
        createdAt: created?.beijing ?? null, createdTs: created?.ms ?? null,
        result,
        counts: extra.counts,
        platformCounters: { totalCount: typeof task.totalCount === 'number' ? task.totalCount : null, finishedCount: typeof task.finishedCount === 'number' ? task.finishedCount : null },
        failedRows: { listed: extra.failedRows.length, rows: extra.failedRows },
        failedFile: extra.known ? extra.failedFile : null,     // null: no readable extraJson to say either way
        extraFields: extra.fields,
        problems,
    };
    if (extra.failedFile && extra.counts !== null && extra.counts.failed === 0) problems.push('a failed-rows file is given although failCount is 0');
    if (extra.known && !extra.failedFile && extra.counts !== null && extra.counts.failed > 0) problems.push(`failCount is ${extra.counts.failed} but no failed-rows file (failUrl) is given`);
    if (raw) out.raw = task;
    return out;
}

/**
 * The window that finds a task's history row from the status answer: the createTime text has second precision, so the row's createTime (milliseconds) is in [T, T + 999].
 */
export function historyWindowAround(createdTs) {
    if (!Number.isSafeInteger(createdTs) || createdTs <= 0) throw usageError('the task time is not usable');
    return { timeFrom: createdTs, timeTo: createdTs + 999 };
}

/**
 * The status read against the history row of the same id: two independent sources for one task. Each agreement is true / false, or null where one side does not carry the thing.
 * The poller's FINISHED (3) is the history's 已完成 (2) on 5 of 5 tasks; no other pair has been seen, so none is claimed.
 */
export function compareStatusToHistory(task, row) {
    const same = (a, b) => (a === null || b === null ? null : a === b);
    const c = task.counts;
    const h = row.counts;
    return {
        sameTask: task.id === row.taskId,
        createdWithinSecond: task.createdTs === null ? null : row.createdTs >= task.createdTs && row.createdTs <= task.createdTs + 999,
        counts: c === null || h.total === null || h.success === null || h.failed === null ? null : c.total === h.total && c.success === h.success && c.failed === h.failed,
        failedFile: same(task.failedFile, row.failedFile),
        state: task.status.code === 3 ? row.status.code === 2 : null,
    };
}
