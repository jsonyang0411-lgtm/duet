// `download-records`: 数据中心 下载中心 — the export files the data-centre pages have generated (下载记录), read only: an existing record is listed, no report and no export task is created,
// no task is interrupted, no file is downloaded. The operator's name and the file link are only with --raw. See src/ark/download-center.mjs.
//
//   GET long_task/task/list/keyword?page_no=&page_size=&type=2&module_name=ark_data_center   (header x-subsystem: ark)

import { positiveInt } from '../args.mjs';
import { usageError } from '../errors.mjs';
import { DATA_APP } from '../ark/datacenter.mjs';
import { DOWNLOAD_HEADERS, DOWNLOAD_PATH, LINK_HOURS, TASK_STATUS, downloadPage, downloadQuery, taskRow } from '../ark/download-center.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, page: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs download-records — 数据中心 下载中心: the export files already generated (read only, one request per page)

  --page <n>           one page (default 1)
${PAGING_HELP}  --raw                the operator's name and the file link too — marks the result sensitive
${PAGE_HELP}
Nothing is created: no report, no export task; no task is interrupted and no file is downloaded (those are other requests, which this command does not make). result.records: id, file
name, creation time (Beijing time; the platform's createTime is in SECONDS), status 1 2 7 生成中 · 3 已生成 · 4 5 6 生成失败, and linkFresh — the page enables 下载 only within ${LINK_HOURS} hour of the
creation of a generated file. The account has no record yet: the row shape is read from the page's own code and was never returned by this list (a registered gap).
`;

export async function run(opts, ctx) {
    if (opts.page !== undefined && (opts.all || opts.pages !== undefined)) throw usageError('give --page, or --pages / --all, not both');
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 20, maxSize: 100 });
    const first = opts.page === undefined ? 1 : positiveInt(opts, 'page', 1);
    const now = ctx.now ? ctx.now() : new Date();
    return withPage(opts, ctx, async (p) => {
        const problems = [];
        const records = [];
        const read = async (pageNo) => {
            const answer = await readPlatform(p.t, req(p.site, DOWNLOAD_PATH, { query: downloadQuery({ page: pageNo, pageSize }), headers: DOWNLOAD_HEADERS.map((h) => [...h]) }), { timeoutMs: p.timeoutMs, app: DATA_APP });
            const { tasks, total } = downloadPage(answer.data);
            const rows = tasks.map((t) => { const r = taskRow(t, { now, raw: Boolean(opts.raw) }); problems.push(...r.problems); return r.row; });
            return { list: rows, total };
        };
        const r = await readPages({ name: 'download-records', pageSize, maxPages, firstPage: first, rowKey: (row) => row.id, readPage: read });
        records.push(...r.rows);
        noteIncomplete(ctx, 'download-records', r);
        if (opts.raw) rawWarning(ctx, 'the operator\'s name and the file link of each record');
        return {
            result: {
                site: p.site.id, total: r.total, read: r.read, pages: r.pages, complete: r.complete && problems.length === 0, stop: r.stop, problems: [...r.problems, ...problems],
                records,
                statuses: TASK_STATUS,
                units: { createTime: 'epoch seconds (createdAt is the same instant in Beijing time)', linkFreshHours: LINK_HOURS },
                gaps: ['the account has no record: the row shape comes from the page code and was never returned by this list', 'creating a report (long_task/task/submit), interrupting a task and the download token are not called'],
            },
            sensitive: Boolean(opts.raw) && records.length > 0,
        };
    });
}
