// What the commands that bring an export file home share (QC-15): `report-download-fetch` (the file of one finished task) and `report-export` (submit, wait, fetch, parse,
// delete). Not a command: it exports no `run`.
//
// THE STEPS of getting a task's file, each of which refuses without saving anything:
//   1. the plan   every usage check, made before a transport exists: the task id, the destination (outside every git working tree, not overwritten unless --force), the source
//                 of the link, the file hosts allowed, the size and time ceilings
//   2. the link   --source list (the default): the row of the task in the 下载任务 list — what the page's own 下载 button reads (tools index~18 @18479: `downloadUrl` of the row);
//                 --source poll: get_download_url, what the data pages' button polls. Either way the task must be FINISHED (list status 2 生成完成, poll status 2 SUCCESS) and the
//                 answer must carry a link. A task that is generating, stopped, expired, missing or without a link is refused with its own [CODE].
//   3. the file   file-download.mjs: one GET, no cookie, host and content checked, size counted (see its header)
//   4. the save   private-file.mjs: 0600, complete or not at all
// The link is never in a result, a message or a log: it goes from the answer that carries it to the download and nowhere else.

import { DyError, usageError } from '../../errors.mjs';
import { DOWNLOAD_LIMITS, FILE_HOST_SUFFIXES, downloadFile, parseHostList, verifyContent } from '../../file-download.mjs';
import { checkDestination, writePrivateFile } from '../../private-file.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { kindFromName } from '../../table-file.mjs';
import { parseIdList } from '../../write-command.mjs';
import { downloadLink, downloadRow, downloadUrlRequest } from './report-common.mjs';
import { locateTask, locateWindow, statusText } from './report-download-common.mjs';

export const SOURCES = Object.freeze(['list', 'poll']);
/** The status code of a finished task in the task list (生成完成) and in the poll answer (SUCCESS). */
const FINISHED = 2;

const failure = (code, message, hint = '') => new DyError(code, message, { hint });

/** The options of a command that fetches a task's file. */
export const FETCH_OPTIONS = {
    id: { type: 'string' }, to: { type: 'string' }, force: { type: 'boolean' }, source: { type: 'string' }, form: { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, 'download-host': { type: 'string' }, 'max-bytes': { type: 'string' }, timeout: { type: 'string' },
};

/** The help lines of FETCH_OPTIONS, one entry per option (the commands print the ones that apply to them). */
export const FETCH_HELP_LINES = Object.freeze({
    to: `  --to <file>          the local file to save the report to (required): outside every git working tree and outside this tool's directory; created with mode
                       0600; never overwritten unless --force; a symbolic link or a directory is never touched
`,
    force: `  --force              replace --to when it already exists as a regular file
`,
    source: `  --source <s>         list (default): the link is the task's own row in the 下载任务 list — what the page's 下载 button reads | poll: the link is the answer of
                       get_download_url — what the data pages' button polls
`,
    form: `  --form <f>           with --source poll: report (default, GET data/v1/common/get_download_url) | plan (POST report/get_download_url)
`,
    window: `  --start <date>       with --source list: first day of the window the task is looked for in (default: today − 29, the whole reach of the page's date picker)
  --end <date>         with --source list: last day of that window (default: today, Beijing time)
`,
    hosts: `  --download-host <h>  the file hosts the link may point to, comma-separated DNS names (example.com allows it and every subdomain); REPLACES the default list
                       (${FILE_HOST_SUFFIXES.join(', ')})
`,
    limits: `  --max-bytes <n>      the most bytes accepted (default ${DOWNLOAD_LIMITS.defaultMaxBytes}, at most ${DOWNLOAD_LIMITS.hardMaxBytes})
  --timeout <ms>       the whole download, body included (default ${DOWNLOAD_LIMITS.defaultTimeoutMs}, at most ${DOWNLOAD_LIMITS.hardTimeoutMs})
`,
});

/** All of them, in the order of the command's options. */
export const FETCH_HELP = Object.values(FETCH_HELP_LINES).join('');

/** A positive whole number option, or the default; a usage error otherwise. */
export function wholeNumber(opts, name, fallback, max) {
    const raw = opts[name];
    if (raw === undefined) return fallback;
    if (!/^[1-9]\d{0,15}$/.test(String(raw)) || Number(raw) > max) throw usageError(`--${name} must be a whole number from 1 to ${max} (got "${String(raw).slice(0, 30)}")`);
    return Number(raw);
}

/**
 * Every usage check of a fetch, in one place and before anything is made or asked. Returns the plan the other functions take.
 * @param {object} opts the parsed options of the command
 * @param {number} nowMs the clock (for the list window)
 * @param {{ needId?: boolean }} [p] needId false: the task does not exist yet (report-export checks the destination and the rest first, the task id is filled in later with withTask)
 */
export function readFetchPlan(opts, nowMs, { needId = true } = {}) {
    let id = null;
    if (needId) {
        if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the downloadId of the task (see qianchuan report-downloads)');
        [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    }
    if (opts.to === undefined || opts.to === '') throw usageError('--to is required: the local file to save the report to (outside every git working tree)');
    const force = Boolean(opts.force);
    const source = opts.source ?? 'list';
    if (!SOURCES.includes(source)) throw usageError(`--source must be ${SOURCES.join(' or ')}`);
    const form = opts.form ?? 'report';
    if (opts.form !== undefined && source !== 'poll') throw usageError('--form applies to --source poll only');
    if (!['report', 'plan'].includes(form)) throw usageError('--form must be report or plan');
    if (source === 'poll' && (opts.start !== undefined || opts.end !== undefined)) throw usageError('--start and --end apply to --source list only (the poll asks for the task by its id)');
    const window = source === 'list' ? locateWindow(opts, nowMs) : null;
    const hosts = opts['download-host'] === undefined ? { suffixes: [...FILE_HOST_SUFFIXES], basis: 'default' } : { suffixes: parseHostList(opts['download-host']), basis: 'operator' };
    const maxBytes = wholeNumber(opts, 'max-bytes', DOWNLOAD_LIMITS.defaultMaxBytes, DOWNLOAD_LIMITS.hardMaxBytes);
    const timeoutMs = wholeNumber(opts, 'timeout', DOWNLOAD_LIMITS.defaultTimeoutMs, DOWNLOAD_LIMITS.hardTimeoutMs);
    // last: it looks at the file system (the destination is created nowhere yet)
    const destination = checkDestination(opts.to, { force, option: '--to' });
    return { id, source, form, window, suffixes: hosts.suffixes, hostBasis: hosts.basis, maxBytes, timeoutMs, destination, force };
}

/**
 * The plan of a fetch for the task that now exists. With `createdAt` (the task's creation time as the list gives it, "YYYY-MM-DD HH:MM:SS", Beijing time) the list the task is
 * looked for in (--source list) is that day only: a caller that made the task knows when, and the window fixed when its run began (today − 29 … today) would miss a task made
 * after midnight. The poll has no window.
 */
export function withTask(plan, id, createdAt = null) {
    const day = String(createdAt ?? '').slice(0, 10);
    const window = plan.window !== null && /^\d{4}-\d{2}-\d{2}$/.test(day) ? { start: day, end: day, startTime: `${day} 00:00:00`, endTime: `${day} 23:59:59` } : plan.window;
    return { ...plan, id, window };
}

/**
 * The link of a task and what is known of the task. Throws TASK_NOT_FOUND, TASK_NOT_FINISHED or TASK_NO_LINK (exit 1) when there is none to fetch.
 * @returns {{ link: string, task: object }} `link` is the credential: the caller hands it to the download and keeps it out of everything else
 */
export async function taskLink(t, account, plan) {
    if (plan.source === 'poll') {
        const what = `下载链接 ${plan.form === 'plan' ? 'POST report/get_download_url' : 'GET get_download_url'}`;
        const json = await readJson(t, SITES.qianchuan, downloadUrlRequest(account, plan.id, plan.form), { what });
        const answer = downloadLink(json, what, { withUrl: true });
        if (answer.status?.code !== FINISHED) {
            throw failure('TASK_NOT_FINISHED',
                `task ${plan.id} is not finished: the poll says ${answer.status === null ? 'no status yet' : `${answer.status.name ?? `status ${answer.status.code}`}`}${answer.mode?.code === 1 ? ' (generated offline: see the task center)' : ''}; nothing was fetched`,
                'A task that is still generating can be polled again later (qianchuan report-download-status).');
        }
        if (answer.url === null || answer.url === undefined) throw failure('TASK_NO_LINK', `task ${plan.id} is finished but the answer carries no download link; nothing was fetched`, 'Try --source list, or qianchuan report-download-regenerate.');
        return { link: answer.url, task: { downloadId: plan.id, fileName: null, status: { code: answer.status.code, name: answer.status.name, label: null }, createdAt: null } };
    }
    const found = await locateTask(t, account, plan.id, plan.window, (raw) => downloadRow(raw, '下载任务列表', { withUrl: true }));
    if (!found.located) throw failure('TASK_NOT_FOUND', found.why, 'Nothing was fetched. qianchuan report-downloads lists the tasks of the window; --start and --end move it (the page reaches 30 days back).');
    const row = found.row;
    if (row.status.code !== FINISHED) {
        throw failure('TASK_NOT_FINISHED', `task ${plan.id} is ${statusText(row)}, not finished (2 生成完成); nothing was fetched`,
            row.status.code === 1 ? 'It is still being generated: ask again later.' : 'A stopped or expired task has no file to fetch; qianchuan report-download-regenerate makes the platform generate it again.');
    }
    if (row.url === null || row.url === undefined) throw failure('TASK_NO_LINK', `task ${plan.id} is finished but its row carries no download link; nothing was fetched`, 'Try --source poll.');
    return { link: row.url, task: { downloadId: row.downloadId, fileName: row.fileName, status: row.status, createdAt: row.createdAt } };
}

/**
 * Fetch the file of a finished task and save it: taskLink → downloadFile → verifyContent → writePrivateFile. Resolves the result block (no link, no content).
 * @param {object} t an open transport
 * @param {object} account { aavid, gfversion }
 * @param {object} plan readFetchPlan's
 * @param {object} ctx the command context (ctx.fetch for tests, ctx.env for the request ledger)
 */
export async function fetchTaskFile(t, account, plan, ctx) {
    const { link, task } = await taskLink(t, account, plan);
    const got = await downloadFile(link, {
        suffixes: plan.suffixes, maxBytes: plan.maxBytes, timeoutMs: plan.timeoutMs, ctx, referer: `${SITES.qianchuan.origin}/`,
    });
    const content = verifyContent(got.bytes, got.contentType);
    const saved = writePrivateFile(plan.destination.path, got.bytes, { force: plan.force });
    const anomalies = [];
    const named = kindFromName(task.fileName);
    if (named !== null && named !== content.kind) {
        anomalies.push(`the task's file name says ${named} but the bytes are ${content.kind}: the file was saved as it came`);
    }
    if (got.contentLength !== null && got.contentLength !== got.bytes.length) anomalies.push('the announced and the received size differ');
    return {
        downloadId: plan.id,
        source: plan.source,
        ...(plan.source === 'poll' ? { form: plan.form } : {}),
        task: task.fileName === null && task.createdAt === null ? { status: task.status } : { fileName: task.fileName, status: task.status, createdAt: task.createdAt },
        file: { path: saved.path, bytes: saved.bytes, sha256: saved.sha256, mode: saved.mode, replaced: saved.replaced, kind: content.kind, ...(content.sheets === undefined ? {} : { sheets: content.sheets }), ...(content.entries === undefined ? {} : { entries: content.entries }) },
        link: {
            host: got.host, hostBasis: plan.hostBasis, upgradedToHttps: got.upgraded, redirects: got.hops, status: got.status,
            contentType: got.contentType ?? null, contentLength: got.contentLength,
        },
        ...(anomalies.length ? { anomalies } : {}),
    };
}
