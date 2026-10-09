// `qianchuan batch-tasks`: the account's 批量任务 — the task center's list of batch operations and their state.
//
// Same request the 批量任务 page (/tools/task-center/batch-task, captured 2026-09-28) sends: GET
// /ad/api/tool/v1/task/center/get-batch-task-list with page / page_size (from 1; the page asks 10) and aavid / gfversion.
// The page's own app header (X-CSRFToken) is not sent. This is the list only; a task's per-target results are another
// request that was not captured.
//
// Answer contract (seen live 2026-09-28): { data: { data: [], totalCount: "<n>", page: "<n>", pageSize: "<n>" },
// status_code, message } — the three counters are strings of digits, and the row list sits one level down at data.data.
// The account had no batch task, so ONLY AN EMPTY LIST HAS BEEN SEEN: the row fields are unknown, rows are returned exactly
// as the platform sends them (no projection), and only the list and totalCount are checked. The front end's shared typings
// define BatchTaskStatus (1 Running, 2 Done), BatchTaskItemStatus (1 Running, 2 Success, 3 Failed), BatchTaskObjectType
// (1 Ad, 2 Campaign, 3 AwemeUid, 4 AssistTask), BatchTaskOptType (1 Enable, 2 Disable, 3 Delete, 4 UpdateBid, 5 UpdateBudget,
// and more) and TaskStatusType (0 Unknown, 1 Submit, 2 Running, 3 Success, 4 Failed, 5 Canceled, 6 Timeout, 7 Expired); no
// captured code ties them to a row field, so they are not applied: a later, non-empty capture should settle which field
// carries which.
//
// Not seen: a non-empty list, a second page, the meaning of page / pageSize in the answer. The HTTP form has not been sampled.

import { readJson, readList, rowsField, objectField, totalField, LIST_HELP, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { usageError } from '../../errors.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, qianchuanContext } from './common.mjs';

export const options = { ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

/** The paging flags as LIST_HELP words them, except --raw: nothing of these rows is projected, so it has nothing to keep. */
const LIST_FLAGS_HELP = LIST_HELP.replace(/^ {2}--raw .*$/m,
    '  --raw                accepted like the other lists; the rows are never projected, so it changes nothing');

export const help = `dy qianchuan batch-tasks — the account's 批量任务 list from the task center (read only)

${ACCOUNT_HELP}${LIST_FLAGS_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Same request as the 批量任务 page (page size 10 as the page; up to 50 allowed but unverified). Only an EMPTY task list has
been seen live, so rows are returned exactly as the platform sends them (their fields, and so any units, are unknown), with
no projected columns and no named status; an empty result means "this account answered no batch tasks", and when rows do
come back the result says rowShape: "unverified". A task's per-target results are not part of this command.
`;

/** One answer's tasks and total, checked against the contract above. */
export function taskPage(json, what) {
    const data = objectField(json, 'data', what);
    // The row list has the same name as its container: data.data. The label says which one is meant.
    return { list: rowsField(data, 'data', `${what} (row list at data.data)`), total: totalField(data, 'totalCount', what) };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 50 });
    // --aavid is also checked in qianchuanContext, but only once the transport exists: a bad one is refused here, before a
    // session file or Chrome is touched.
    if (opts.aavid !== undefined && !/^\d+$/.test(opts.aavid)) throw usageError('--aavid must be digits');
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const list = await readList({
            name: '千川批量任务', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `批量任务 page ${page}`;
                const request = buildRequest({
                    site, path: '/ad/api/tool/v1/task/center/get-batch-task-list',
                    query: { page: String(page), page_size: String(pageSize), ...accountQuery(account) },
                });
                return taskPage(await readJson(t, site, request, { what }), what);
            },
        });
        // No row of this list has ever been seen live: a result with rows says so instead of looking like a checked shape.
        return { result: { site: site.id, command: 'batch-tasks', ...list, ...(list.returned > 0 ? { rowShape: 'unverified' } : {}) } };
    } finally {
        t.close();
    }
}
