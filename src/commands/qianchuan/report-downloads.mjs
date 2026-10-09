// `qianchuan report-downloads`: the account's 下载任务 — the export files the 千川 data pages generated (QC-15), as the task center's 下载任务 page lists them.
//
// Same request as that page (uni-pmc / tools bundle code, read 2026-09-30; report-common.mjs header): GET /ad/api/tool/v1/task/download/list with page (from 1),
// pageSize (the page asks 10), sortField createTime, sortType (2 newest first, 1 oldest first), startTime / endTime (the window, "YYYY-MM-DD 00:00:00" to
// "YYYY-MM-DD 23:59:59"), and tag / status only when chosen — plus aavid / gfversion. The page's own app headers are not sent (a read).
//
// GRADE B: no answer of this endpoint has ever been captured (the account had opened the page never; the task center capture is the batch-task page). What is read is
// what the page's code reads: data.downloadTaskDtOs (the rows; the page reads it with `|| []`) and data.pagination.totalNum. Checked here: data and data.pagination
// are objects, totalNum is a count (a string of digits or a whole number), the row list is a list — or ABSENT / null, which is read as empty only when totalNum is 0 —,
// the FIRST page never has no row beside a positive totalNum (an empty list with total 3 contradicts itself: SCHEMA_MISMATCH, never `empty: true` beside `total: 3`; a later page that
// comes back empty is an honest incomplete read), a page never has more rows than totalNum, and every row is an object with a downloadId (an id, never a number above 2^53), an integer
// downloadStatus and a createTime in Unix SECONDS (a time in milliseconds, or no time, is SCHEMA_MISMATCH: report-common.mjs CREATE_TIME_MIN / MAX). downloadFileName / downloadUrl (text)
// and downloadTags (a list of ids) are optional. Nothing else of a row is read; --raw keeps it all — the signed link included.
// The status texts are the page's own (1 生成中, 2 生成完成, 3 已终止, 4 已过期); a code outside them keeps its number with name null. The URL of a task is a signed link
// to the account's own data: it is NOT in the projection unless --show-url (the row says hasUrl). An empty account answered an empty list on the real account on 2026-10-01 (the acceptance run's baseline and its final comparison); the fields of a real task row were not recorded.
//
// The window: the page's date picker reaches today − 29 … today (Beijing time) and defaults to the last 7 days; this tool asks for nothing the picker cannot.
// The tool's page-size bound (50) is its own: the page sends 10, and sizes above that were never tried. The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, listOptions, readList } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { LIST_RANGE_HELP, downloadRow, idText, listWindow, readDownloadPage } from './report-common.mjs';

export const options = {
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, start: { type: 'string' }, end: { type: 'string' }, tag: { type: 'string' }, status: { type: 'string' },
    order: { type: 'string' }, 'show-url': { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan report-downloads — the account's 下载任务: the export files of the data pages (read only)

${LIST_RANGE_HELP}  --tag <code>         only tasks of this file scene (a code of qianchuan report-download-tags)
  --status <n>         only tasks in this state: 1 生成中, 2 生成完成, 3 已终止, 4 已过期
  --order <o>          desc (default: newest first, as the page) | asc
  --show-url           include each task's download link (a signed link to the account's own data; off by default in the projection — the row says hasUrl; --raw also keeps the link)
${ACCOUNT_HELP}${LIST_HELP.replace('rows per request', 'rows per request (default 10, as the page; at most 50 here — larger sizes have not been tried)')}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Same request as the 下载任务 page: GET /ad/api/tool/v1/task/download/list. Per task: downloadId, createdAt (Beijing time; the platform sends Unix seconds), fileName,
status { code, name, label }, tags (the scene codes), hasUrl. A status code the page has no text for keeps its number with name null. total is the platform's own
count; complete is true only when every one of those rows was read. An answer without a row list is accepted as "no tasks" only when the platform's own count is 0; a first page with
an empty list beside a positive count is SCHEMA_MISMATCH. createTime is Unix seconds: anything else (milliseconds …) is SCHEMA_MISMATCH. --raw keeps EVERY field the platform sent, the
signed download link of each task included (the link is left out only of the projection, unless --show-url): treat the output of a --raw run like the link itself.
Evidence: grade B (the page's front-end code); no answer of this endpoint has been captured, so the row fields beyond the ones above are unverified. The page's
own role rule is not applied here: it shows no list to an 优化师 (pageRole 515) without asking the platform; this tool always asks.
`;

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const nowMs = (ctx.now ?? Date.now)();
    const window = listWindow(opts, nowMs);
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 50 });
    if (opts.tag !== undefined && !/^\d{1,32}$/.test(opts.tag)) throw usageError('--tag must be a scene code (digits): see qianchuan report-download-tags');
    if (opts.status !== undefined && !/^[1-4]$/.test(opts.status)) throw usageError('--status must be 1 (生成中), 2 (生成完成), 3 (已终止) or 4 (已过期)');
    if (opts.order !== undefined && opts.order !== 'asc' && opts.order !== 'desc') throw usageError('--order must be desc or asc');
    const tag = opts.tag;
    const status = opts.status === undefined ? undefined : Number(opts.status);
    const order = opts.order ?? 'desc';
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = '下载任务列表';
        const list = await readList({
            name: what, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const { rows, total } = await readDownloadPage(t, account, { page, pageSize, startTime: window.startTime, endTime: window.endTime, order, tag, status });
                return { list: rows, total };
            },
            rowKey: (row) => idText(row.downloadId, what, 'downloadId'),
            project: opts.raw ? null : (row) => downloadRow(row, what, { withUrl: Boolean(opts['show-url']) }),
        });
        return {
            result: {
                site: site.id, command: 'report-downloads', window: { start: window.start, end: window.end },
                filters: { tag: tag ?? null, status: status ?? null, order }, ...list,
                empty: list.returned === 0,
                evidence: { grade: 'B', basis: 'the 下载任务 page\'s code (tools index~100 @54806); no answer captured' },
                note: opts.raw
                    ? 'the task list of the window the page\'s date picker allows; --raw keeps the signed download link of every task (a bearer link to the account\'s own data), as it keeps every other field'
                    : 'the task list of the window the page\'s date picker allows; a download link is shown only with --show-url',
            },
        };
    } finally {
        t.close();
    }
}
