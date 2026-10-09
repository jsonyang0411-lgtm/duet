// What the two commands that act on ONE existing export task (report-download-regenerate, report-download-delete) share: the target, the way a task is located and read
// back in the task list, and the request of download/update. Not a command: it exports no `run`.
//
// THE REQUEST (tools bundle `qc_main_mono/tools/static/js/`, read 2026-09-30; report-common.mjs header has the citations): the 下载任务 page's row buttons call
//   GET /ad/api/tool/v1/task/download/update?downloadId=<id>&operateType=<n>&aavid&gfversion      (tools `tk`: for a GET the params ride in the query)
// with operateType 1 for 重新生成 and 3 for 删除 (index~18.3512cbb6.js @18213 and @19398). It is a GET that changes state, so it is signed like every request of the tools
// app (qc-date, qc-key, qc-auth: the GET formula of report-common.mjs) and sent by the page transport only. The platform's answer is `{ status_code, data }`; the page counts
// the call done when `data` is truthy and then re-reads its list. NO answer of it has been captured (grade B: the page's code); what a refusal looks like is unknown.
//
// ONE TARGET PER RUN: the page acts on one row at a time and the endpoint takes one downloadId, so a run is one request for one task — the write base reads one answer per
// run and cannot attribute several requests to several targets.
//
// LOCATING AND READING BACK: the task is looked for in the list (report-common.mjs findDownloadRow) over the window the page's date picker reaches (today − 29 … today) unless
// --start / --end narrow it; a task not found there is "not found" (nothing is sent) — and a window that could not be read to its end says so instead of saying "not found".
// After the write the list is read again for the day the task was created (its own createTime), which keeps the read small and bounded.

import { DyError, usageError } from '../../errors.mjs';
import { parseIdList } from '../../write-command.mjs';
import { parseWriteResponse } from '../../write-plan.mjs';
import {
    CREATE_TIME_MAX, CREATE_TIME_MIN, DOWNLOAD_PATHS, LIST_STATUS, dayOf, findDownloadRow, getParts, listWindow,
} from './report-common.mjs';

/** The target of a run: the task's downloadId and the optional expectation (`--from`: the task's file name as the operator expects it now). Every problem is a usage error. */
export function targetOf(opts) {
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the downloadId of the task (see qianchuan report-downloads)');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.from !== undefined && opts.from === '') throw usageError('--from is the task\'s expected file name and cannot be empty');
    return { id, from: opts.from ?? null };
}

/** The request of download/update as plain data (what `describeRequest` shows) and, built, what is sent: the GET the page's row button sends, signed. */
export const updateParts = (account, id, operateType) => getParts(account, DOWNLOAD_PATHS.update, { downloadId: id, operateType });

/**
 * The answer of download/update, in the structure runWritePlan attributes from. The page's own success test is `status_code 0` AND a truthy `data` (module 23418 `m`: it returns `data`; the
 * row button acts only `if (await wF(...))`, else the call counts as "修改任务状态失败"): an answer whose data is empty (missing, null, false, 0, "") is therefore not the platform
 * saying "done" — it is an anomaly that leaves the task INDETERMINATE (the read-back can still show what happened, as OBSERVED_DESIRED_STATE, never as a verified success). A truthy data
 * of any shape is accepted as acknowledgement; what it carries is not read (nothing is known about it).
 */
export function parseUpdateAnswer(data, options) {
    const parsed = parseWriteResponse(data, { ...options, idKind: 'downloadId' });
    if (options.envelope?.data) return parsed;
    return { ...parsed, anomalies: [...parsed.anomalies, 'the answer\'s data is empty (missing, null, false, 0 or ""), which the page\'s own test reads as "not done" (修改任务状态失败)'], trustworthy: false };
}

/** The file name as the value a guard compares (a task without one has "(no name)"). */
export const nameText = (row) => (row.fileName === null ? '(no name)' : row.fileName);

/** What a task's state reads as, for a message: the status name and the platform's own text. */
export const statusText = (row) => (row.status.name === null ? `status ${row.status.code}` : `${row.status.name} (${row.status.label})`);

/**
 * Find the task in the window. Returns { row (the projected row) | null, located, why } — `located: false` carries the reason: not in the window (the window was read to its end)
 * or not found before the reader gave up (it did not finish). A window that repeats a row (a listing that shifted) is not read to its end either.
 */
export async function locateTask(t, account, id, window, rowOf) {
    const found = await findDownloadRow(t, account, id, { startTime: window.startTime, endTime: window.endTime });
    if (found.row !== null) return { row: rowOf(found.row), located: true, why: null };
    const scanned = `${found.seen} of ${found.total ?? 'an unknown number of'} task(s) between ${window.start} and ${window.end} were read`;
    if (found.duplicated) return { row: null, located: false, why: `the task list shifted while it was read (a task came twice), so ${scanned}; the task may exist` };
    return {
        row: null, located: false,
        why: found.complete ? `no task with this downloadId between ${window.start} and ${window.end} (${scanned})` : `the window was not read to its end (${scanned}), so the task may exist`,
    };
}

/**
 * The read-back of a delete for the day the task was created: 'deleted' only when the WHOLE day was read and the id is not in it; the row's status when it still is;
 * and an unknown (a text in brackets: the write base never reads it as a value) when the day could not be read to its end. The day is that of `createTime` (Unix seconds), so the
 * read-back REFUSES a createTime it cannot make a calendar day of — before any request: the emptiness of a window that is no real day proves nothing (a time in milliseconds would
 * ask for the year 58000, where an empty list is what any platform answers, and a task that still exists would read as "deleted").
 */
export async function readBackTask(t, account, id, createTime, rowOf) {
    if (!Number.isSafeInteger(createTime) || createTime < CREATE_TIME_MIN || createTime > CREATE_TIME_MAX) {
        throw new DyError('SCHEMA_MISMATCH', `the read-back of a task: its createTime (${String(createTime).slice(0, 20)}) is not a Unix time in seconds between 2001 and 2100, so there is no day whose list could show that the task is gone`,
            { hint: 'Nothing was read back: the absence of a task can only be shown in the list of the day it was created.' });
    }
    const day = dayOf(createTime); // within CREATE_TIME_MIN … MAX this is always a YYYY-MM-DD day
    const found = await findDownloadRow(t, account, id, { startTime: `${day} 00:00:00`, endTime: `${day} 23:59:59` });
    return { day, found, row: found.row === null ? null : rowOf(found.row) };
}

/** The window of the locating read: --start / --end (the page's own date rules), default the whole reach of the picker (today − 29 … today). */
export function locateWindow(opts, nowMs) {
    return listWindow({ start: opts.start, end: opts.end }, nowMs, { wide: true });
}

export { LIST_STATUS };
