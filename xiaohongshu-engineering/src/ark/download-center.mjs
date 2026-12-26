// 数据中心 下载中心 (the 下载记录 tab of /app-datacenter/download-center): the export files the data-centre pages have generated for this shop. Request builder, row projection, checks.
// Pure — no browser, no network. READ ONLY: a report is never created here (the pages' export buttons POST long_task/task/submit; that, the task interrupt
// PUT /ark/api/v1/long_task/task/interrupt/<id> and the file download token /ark/api/v1/long_task/download_token are NOT called and not registered anywhere).
//
// The request as captured 2026-09-29 (the download-center page, X-S-Common x3 datacenterark):
//
//   GET long_task/task/list/keyword?page_no=1&page_size=20&type=2&module_name=ark_data_center      header x-subsystem: ark
//     → data {tasks: [...], total}         (the account has no record: tasks [], total 0)
//
// What a record looks like is read from the page's own code (datacenterark chunk 160, component DownloadRecord — the account has none, so no row was ever returned by this list; that is
// a registered gap): each task has {id, status, createTime, audit: {name}, result: {fileUrl, fileNameAlias}}, and the page shows the file name, the creation time (createTime is in
// SECONDS: the page multiplies it by 1000), the operator (audit.name) and the status — 1, 2, 7 生成中; 3 已生成; 4, 5, 6 生成失败 — and enables 下载 only for a task with a fileUrl, status 3,
// created less than one hour ago. The operator's name and the file link (a link to a file of the shop's data, it may carry a signature) are not in the default output.

import { XhsError } from '../errors.mjs';

export const DOWNLOAD_PATH = 'edith:/long_task/task/list/keyword';
export const DOWNLOAD_HEADERS = Object.freeze([['x-subsystem', 'ark']]);
/** The page's status names (status → 生成中 / 已生成 / 生成失败). */
export const TASK_STATUS = Object.freeze({ 1: '生成中', 2: '生成中', 3: '已生成', 4: '生成失败', 5: '生成失败', 6: '生成失败', 7: '生成中' });
/** The page enables 下载 only within this many hours of creation. */
export const LINK_HOURS = 1;
/** The fields of a task the projection knows; any other top-level field is listed by name (never its value). */
const KNOWN = ['id', 'status', 'createTime', 'audit', 'result'];

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The page's query, in its order. */
export const downloadQuery = ({ page = 1, pageSize = 20 } = {}) => ({ page_no: page, page_size: pageSize, type: 2, module_name: 'ark_data_center' });

const beijing = (seconds) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(seconds * 1000));

/**
 * One task → the default row, plus what does not add up. `now` decides whether the file link is still within the page's hour. `raw: true` keeps the task whole (operator name and link).
 */
export function taskRow(task, { now = new Date(), raw = false } = {}) {
    if (!isObject(task)) throw changed('a download record is not an object');
    if (task.id === undefined || task.id === null || task.id === '') throw changed('a download record has no id');
    const problems = [];
    const { status, createTime } = task;
    if (!Number.isInteger(status)) throw changed(`download record ${task.id} has no integer status (got ${JSON.stringify(status)})`);
    if (typeof createTime !== 'number' || !Number.isFinite(createTime) || createTime <= 0) throw changed(`download record ${task.id} has no createTime in seconds (got ${JSON.stringify(createTime)})`);
    if (createTime > 1e11) problems.push(`record ${task.id}: createTime ${createTime} looks like milliseconds; the page reads it as seconds`);
    const statusName = TASK_STATUS[status] ?? null;
    if (statusName === null) problems.push(`record ${task.id}: status ${status} is not one of the page's (1–7)`);
    if (!isObject(task.audit)) problems.push(`record ${task.id}: no audit object (the page reads audit.name)`);
    const result = isObject(task.result) ? task.result : {};
    const fileUrl = typeof result.fileUrl === 'string' && result.fileUrl !== '' ? result.fileUrl : null;
    const ageHours = (now.getTime() / 1000 - createTime) / 3600;
    const row = {
        id: task.id,
        fileName: typeof result.fileNameAlias === 'string' ? result.fileNameAlias : null,
        createdAt: beijing(createTime),
        createTime,
        status, statusName,
        hasFile: fileUrl !== null,
        linkFresh: fileUrl !== null && status === 3 && ageHours < LINK_HOURS,
        otherFields: Object.keys(task).filter((k) => !KNOWN.includes(k)),
    };
    return { row: raw ? { ...row, operator: task.audit?.name ?? null, fileUrl } : row, problems };
}

/** The tasks of an answer: `data.tasks` and `data.total` must both be there (an empty list is `tasks: []`, total 0). */
export function downloadPage(data) {
    if (!isObject(data)) throw changed('the download list answered without a data object');
    if (!Array.isArray(data.tasks)) throw changed('the download list has no "tasks" list; a missing list is not an empty result');
    if (!Number.isInteger(data.total) || data.total < 0) throw changed(`the download list has no numeric "total" (got ${JSON.stringify(data.total)}); a missing count is not zero`);
    return { tasks: data.tasks, total: data.total };
}
