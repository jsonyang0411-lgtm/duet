// `task-history`: 商品 / 商品管理 / 批量操作记录 (/app-item/tools/task_result_list; frontend itemark, src/ark/task-history.mjs). Read only: the asynchronous batch tasks the account's
// 商品管理 page has created (批量上下架, 批量删除, 批量修改售价 / 库存 / 标题 / 属性, 批量清空库存, exports …), and — with --task-id — the status of one task. This is where the result of
// an asynchronous write is read back: a batch of more than SYNC_BATCH_THRESHOLD units is answered with a task id and leaves a record here; a smaller one is answered on the spot and does not.
// Nothing is created, retried, downloaded or cancelled; the operator's identity, the seller id and the file links are not returned without --raw.

import { XhsError, usageError } from '../errors.mjs';
import { checkDate } from '../dates.mjs';
import { checkFieldFilter, filterEntry, settle } from '../filter-report.mjs';
import { CONFIG_BODY, SHOP_PATHS, readSyncThreshold } from '../ark/item-write.mjs';
import {
    HISTORY_PAGE_DEFAULT, HISTORY_PAGE_MAX, POLL_STATUSES, TASK_APP, TASK_PATHS, TASK_STATUSES, TASK_TYPES, TYPE_ALIASES, STATUS_ALIASES, compareStatusToHistory, historyBody,
    historyOrder, historyWindow, historyWindowAround, parseStatus, parseTaskId, parseType, readHistoryPage, readTaskStatus, statusQuery,
} from '../ark/task-history.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, requestedTransport, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, 'task-id': { type: 'string' }, type: { type: 'string' }, status: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
    'no-history': { type: 'boolean' }, raw: { type: 'boolean' },
};

export const help = `xhs task-history — 商品管理 / 批量操作记录: the asynchronous batch tasks and their status (read only)

  --type <t>           操作类型 (one): ${Object.entries(TASK_TYPES).map(([k, v]) => `${k} ${v}`).join(' · ')}
                       or ${Object.keys(TYPE_ALIASES).join(' | ')}
  --status <s>         操作状态: ${Object.entries(TASK_STATUSES).map(([k, v]) => `${k} ${v}`).join(' · ')}   or ${Object.keys(STATUS_ALIASES).join(' | ')}
  --from / --to        YYYY-MM-DD, whole days in Beijing time — the page's 操作时间: from 00:00:00.000 of --from to 23:59:59.999 of --to, both ends inside
  --task-id <id>       instead of the list: one task's status (GET query_task_status) — the taskId of a record below, or of an asynchronous write's answer — and, unless
                       --no-history, the record of the same task (one more request, narrowed to the task's own second)
  --no-history         with --task-id: do not look the task up in the history
  --raw                the rows as the platform sends them — the operator's identity, the seller id, signed file links — marks the result sensitive
${PAGING_HELP.replace('(default 20)', `(default ${HISTORY_PAGE_DEFAULT}, as the page; at most ${HISTORY_PAGE_MAX})`)}${PAGE_HELP}
The list is the page's: newest first, with each task's own state, its counts (totalCount = successCount + failedCount) and whether it has a failed-rows file. 已完成 is the task's
state, not success: read failedCount. A batch of at most SYNC_BATCH_THRESHOLD units (read from get_common_config and reported with its source) is synchronous and leaves no record
here — read it back from the item or SKU rows. A count the platform did not send is null (the page shows "-"), never 0. --task-id reads the task itself: its state (INIT, RUNNING,
FINISHED, TIMEOUT, EXCEPTION), the counts in its result and its failure summary — FINISHED is not success either. Times are Beijing time. Nothing is created or downloaded.
Transports: the list and the config read are accepted unsigned over --transport http (answers identical to the page's); the status read is not dependable that way — one unsigned read
was accepted, two were refused with HTTP 406 / code -1 (the XYS signature is enforced there) — so read a task's status with the page transport.
`;

/** The platform's words for a task it has no record of (HTTP 200, outer success, inner code 500), seen 2026-10-13 with a well-formed id that does not exist. */
const UNKNOWN_TASK = /answered code 0: \[query task\] long task is null$/;
const NOT_AN_ID = /invalid hexadecimal representation of an ObjectId/;

/**
 * HTTP 406 with {code: -1, success: false} is how this platform answers an unsigned request to an endpoint that enforces the XYS signature. query_task_status answered one
 * unsigned read over --transport http (identical to the page's) and then two with this; the list and the config read were accepted unsigned every time. The page is the way.
 */
function httpEnforcedHint(err, transport) {
    if (transport === 'http' && err instanceof XhsError && err.httpStatus === 406 && !err.hint) {
        err.hint = 'HTTP 406 with code -1 is the platform refusing an UNSIGNED request to an endpoint that enforces the XYS signature (query_task_status did so over --transport http on 2026-10-13, after accepting one): read it with --transport page (the default).';
    }
    return err;
}

/** The read of one task's status, with the platform's two "no" answers made plain; every other error is the platform's own. */
export function taskReadError(err, taskId) {
    if (!(err instanceof XhsError) || err.code !== 'PLATFORM_ERROR') return err;
    if (err.httpStatus === 200 && UNKNOWN_TASK.test(err.message)) {
        return new XhsError('NOT_FOUND', `the platform has no task ${taskId} ("[query task] long task is null"); nothing was returned`,
            { hint: 'Use the taskId of an asynchronous write\'s answer, or one from "xhs task-history". A synchronous batch (at most SYNC_BATCH_THRESHOLD units) has no task.' });
    }
    if (NOT_AN_ID.test(err.message)) err.hint = `The platform does not take ${taskId} as a task id. Use the taskId of an asynchronous write's answer, or one from "xhs task-history".`;
    return err;
}

/**
 * What each filter came to on the rows. The type, the status and the window are on every row (taskType, taskStatus, createTime), so each is held to it: a row that does not satisfy
 * one means the platform did not apply it — an error, not a shorter list. An empty answer checks nothing, and says so.
 */
export function historyFiltersChecked({ rows, type, status, timeFrom, timeTo, from, to }) {
    const out = [];
    if (type !== undefined) {
        out.push(checkFieldFilter(rows.map((r) => ({ v: r.type.code })), {
            filter: 'type', asked: `${type} ${TASK_TYPES[type]}`, rule: 'the row\'s taskType is the type asked (the platform sends it on every row)', field: 'v', holds: (v) => v === type, describe: `taskType ${type}`,
        }));
    }
    if (status !== undefined) {
        out.push(checkFieldFilter(rows.map((r) => ({ v: r.status.code })), {
            filter: 'status', asked: `${status} ${TASK_STATUSES[status]}`, rule: 'the row\'s taskStatus is the status asked', field: 'v', holds: (v) => v === status, describe: `taskStatus ${status}`,
        }));
    }
    if (timeFrom !== undefined || timeTo !== undefined) {
        const e = filterEntry('window', `${from ?? '…'}..${to ?? '…'}`, 'timeFrom <= createTime <= timeTo — both ends inside (probed 2026-10-13: a row at exactly timeFrom and one at exactly timeTo are both returned)');
        for (const r of rows) {
            if ((timeFrom !== undefined && r.createdTs < timeFrom) || (timeTo !== undefined && r.createdTs > timeTo)) {
                throw new XhsError('SCHEMA_MISMATCH', `the history returned a task of ${r.createdAt}, outside the window asked: the platform did not apply it`, { hint: 'Nothing was returned.' });
            }
            e.rows_checked += 1;
        }
        out.push(settle(e, rows.length));
    }
    return out;
}

/** The synchronous limit, with where it comes from and what it means; `rows` are the tasks read (their unit counts are compared with it). */
function thresholdReport(value, rows) {
    const known = rows.filter((r) => r.counts.total !== null);
    return {
        value,
        source: 'POST product/get_common_config {"configName":[25]} → configInfo.SYNC_BATCH_THRESHOLD (a text of digits; the page falls back to 50 when it is missing or not a number — a display default that is not used here)',
        rule: 'the 商品管理 page sends a batch of MORE than this many units asynchronously — it gets a task id and the task appears in this history — and a batch of this many or fewer synchronously, answered on the spot with no task; 上架 / 下架 and 删除 count units (an item row counts its SKUs, a SKU row counts 1), 改价 and 改库存 count the SKU entries changed; exports, Excel imports and 批量清空库存 are always tasks',
        evidence: 'page code itemark chunk 9403 (configInfo.SYNC_BATCH_THRESHOLD, Number.isFinite(Number(x)) ? Number(x) : 50), chunk 832 (shelf: asyncExec = units > threshold; price and stock: isAsync = entries > threshold); capture 2026-09-28 of /app-item/list/shelf',
        read: 'on every run of the list view (one request); the value is the platform\'s and is not hard-coded',
        tasksAtOrBelow: { count: known.filter((r) => r.counts.total <= value).length, ofTasksWithACount: known.length, note: 'a task this small is possible when the threshold was different when it ran, or the operation is always a task; 0 means every task here was bigger than the limit now' },
    };
}

function checkNoListOptions(opts) {
    for (const k of ['type', 'status', 'from', 'to', 'page-size', 'pages', 'max-pages']) {
        if (opts[k] !== undefined) throw usageError(`--${k} is for the list; --task-id reads one task`);
    }
    if (opts.all) throw usageError('--all is for the list; --task-id reads one task');
}

async function runStatus(opts, ctx) {
    checkNoListOptions(opts);
    const taskId = parseTaskId(opts['task-id']);
    const raw = Boolean(opts.raw);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        let answer;
        try {
            answer = await readPlatform(t, req(site, TASK_PATHS.status, { query: statusQuery(taskId) }), { timeoutMs, app: TASK_APP });
        } catch (err) {
            throw taskReadError(err, taskId);
        }
        const task = readTaskStatus(answer.data, { taskId, raw });
        const problems = [...task.problems];
        const result = { site: site.id, view: 'status', taskId };
        result.task = task;
        let history = null;
        if (opts['no-history']) history = { searched: false, reason: '--no-history' };
        else if (task.createdTs === null) history = { searched: false, reason: 'the task\'s time was not read (task.createTime), so there is no window to look in' };
        else {
            const window = historyWindowAround(task.createdTs);
            const page = readHistoryPage((await readPlatform(t, req(site, TASK_PATHS.history, { body: historyBody({ page: 1, size: HISTORY_PAGE_DEFAULT, ...window }) }), { timeoutMs, app: TASK_APP })).data, { raw });
            const row = page.rows.find((r) => r.taskId === task.id) ?? null;
            problems.push(...page.problems);
            history = {
                searched: true, window: { timeFrom: window.timeFrom, timeTo: window.timeTo, basis: 'the task\'s createTime, which has second precision: the record\'s createTime is in [T, T + 999]' },
                tasksInWindow: page.total, record: row, agrees: row ? compareStatusToHistory(task, row) : null,
                note: row ? null : page.total > page.rows.length
                    ? `${page.total} tasks fall in that second and only ${page.rows.length} were read: the record may be among the rest`
                    : 'no record of this task in the history: the history lists only the page\'s own batch operations (types ' + Object.keys(TASK_TYPES).join(', ') + '); a task of another kind — publishing or editing an item — has none',
            };
            if (history.agrees) {
                for (const [k, v] of Object.entries(history.agrees)) if (v === false) problems.push(`the status and the history record disagree on ${k}`);
            }
        }
        result.history = history;
        result.problems = problems;
        result.complete = problems.length === 0;
        result.units = {
            counts: 'units as the platform counts them: for 批量上下架 its own summary names them 规格 (specifications / SKUs); for the other types it does not say. null = not sent, never 0',
            times: 'Beijing time (the status text is Java\'s Date.toString in CST, read as +08:00 — equal to the history record\'s Unix milliseconds on 5 of 5 tasks)',
        };
        result.notes = [
            `status ${Object.entries(POLL_STATUSES).map(([k, v]) => `${k} ${v}`).join(', ')}: the page polls INIT and RUNNING again; FINISHED is the end of the task, not its success — read the counts and the failure summary; TIMEOUT and EXCEPTION are errors`,
            'failData is not the whole list: a few failures are listed row by row (id, message, error code), many are ONE summary row (id default_fail_data_id); the complete failed rows are in the file at failUrl (`failedFile` says there is one; the link is not returned without --raw)',
            'task.totalCount and task.finishedCount are the platform\'s own counters, which were 0 on every finished task seen; the counts are those of result.extraJson',
            'the product names of failure rows are not returned',
        ];
        if (raw) rawWarning(ctx, 'the task as the platform sends it, with its failure rows and file link' + (history?.record ? ', and its history record with the operator\'s identity' : ''));
        return { result, sensitive: raw };
    });
}

async function runList(opts, ctx) {
    const type = opts.type === undefined ? undefined : parseType(opts.type);
    const status = opts.status === undefined ? undefined : parseStatus(opts.status);
    if (opts.from !== undefined) checkDate('from', opts.from);
    if (opts.to !== undefined) checkDate('to', opts.to);
    if (opts.from && opts.to && opts.to < opts.from) throw usageError('--to is before --from');
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: HISTORY_PAGE_DEFAULT, maxSize: HISTORY_PAGE_MAX });
    const window = historyWindow(opts.from, opts.to);
    const raw = Boolean(opts.raw);
    const filtered = type !== undefined || status !== undefined || Object.keys(window).length > 0;
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const pages = [];
        const r = await readPages({
            name: '批量操作记录', pageSize, maxPages, rowKey: (row) => row.taskId,
            readPage: async (page) => {
                const x = readHistoryPage((await readPlatform(t, req(site, TASK_PATHS.history, { body: historyBody({ page, size: pageSize, type, status, ...window }) }), { timeoutMs, app: TASK_APP })).data, { raw });
                pages.push(x);
                return { list: x.rows, total: x.total };
            },
        });
        noteIncomplete(ctx, '批量操作记录', r);
        const rows = r.rows;
        const filtersChecked = historyFiltersChecked({ rows, type, status, ...window, from: opts.from, to: opts.to });
        const threshold = readSyncThreshold((await readPlatform(t, req(site, SHOP_PATHS.config, { body: CONFIG_BODY }), { timeoutMs, app: TASK_APP })).data);
        const problems = [...r.problems, ...pages.flatMap((x) => x.problems), ...historyOrder(rows)];
        const withheld = [...new Set(pages.flatMap((x) => x.withheld))].sort();
        const otherFields = [...new Set(pages.flatMap((x) => x.otherFields))].sort();
        const result = {
            site: site.id, view: 'list',
            filters: {
                type: type === undefined ? null : { code: type, name: TASK_TYPES[type] }, status: status === undefined ? null : { code: status, name: TASK_STATUSES[status] },
                from: opts.from ?? null, to: opts.to ?? null,
            },
            window: Object.keys(window).length ? {
                timeFrom: window.timeFrom ?? null, timeTo: window.timeTo ?? null, timezone: 'Asia/Shanghai', ends: 'both inside: timeFrom <= createTime <= timeTo; timeTo is the end of the day (23:59:59.999)',
            } : null,
            total: r.total, read: r.read, complete: r.complete && problems.length === 0, rows,
            ...(withheld.length ? { withheld } : {}),
            ...(otherFields.length ? { otherFields } : {}),
            filtersChecked,
            syncThreshold: thresholdReport(threshold, rows),
            problems,
            units: {
                counts: 'units as the platform counts them: for 批量上下架 its own summary names them 规格 (specifications / SKUs); for the other types it does not say. null = not sent (the page shows "-"), never 0',
                times: 'Beijing time (the platform sends Unix milliseconds)',
            },
            notes: [
                'a task\'s state 已完成 is the task\'s own, not success: read counts.failed (and failedFile: the failed rows are in the file the platform links)',
                'a synchronous batch (at most syncThreshold.value units) leaves no record here',
                filtered ? 'filtered lists are not the whole history: total is the count under the filters' : 'the whole history of the account, newest first',
                'the operator\'s identity, the seller id and the file links are not returned without --raw; "xhs task-history --task-id <id>" reads one task\'s own status',
            ],
        };
        if (raw && rows.length) rawWarning(ctx, 'the tasks as the platform sends them, with the operator\'s identity, the seller id and signed file links');
        return { result, sensitive: raw && rows.length > 0 };
    });
}

export async function run(opts, ctx) {
    const statusView = opts['task-id'] !== undefined;
    if (!statusView && opts['no-history']) throw usageError('--no-history goes with --task-id');
    const transport = requestedTransport(opts, ctx);
    try {
        return await (statusView ? runStatus(opts, ctx) : runList(opts, ctx));
    } catch (err) {
        throw httpEnforcedHint(err, transport);
    }
}
