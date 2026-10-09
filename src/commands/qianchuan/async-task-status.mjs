// `qianchuan async-task-status`: the state of asynchronous batch tasks of the 千川 task center, by task id (QC-18) — the poll that the plan
// table's own "批量操作" notice makes after a batch of more than ten plans was submitted as an async task.
//
// The request is the notice's own poll (uni-pmc index~9.a3cc35b3.js @44141 and its twin tools index~104.1043921f.js @87836): GET
// /ad/api/tool/v1/task/center/get-task-by-ids with `ids` (the task ids, comma-joined) plus the account (aavid / gfversion). The page adds
// its signature parameters itself and its app headers are not sent (a read; the platform answered every other read without them).
//
// Answer contract as that code reads it (GRADE B: no answer of this endpoint has ever been captured — the account has no batch task, and the
// only capture of the task center holds the EMPTY list of `batch-tasks`): { status_code, message, data: { data: { "<taskId>": { taskStatus,
// batchTaskProcessNum: { success, failed, total }, taskType: { objectType, optType }, … } } } }. Checked here: `data` and `data.data` are objects,
// every entry is an object whose taskStatus is an integer, a counter or a type code that is present is well formed, and no task that was not asked
// for comes back. A task the map does not carry is reported `found: false` — the page marks it "status could not be fetched, see the task center"
// and so does this tool; it is neither done nor failed. Counters the answer leaves out are null, not 0 (the page defaults to 0).
// Enumerations (task status RUNNING 1 / DONE 2; object type 计划 1, 计划组 2, 任务 4, 低效计划 5; the operations 启动 1, 暂停 2, 删除 3 …) are the ones of
// the plan table's own shared enums (async-common.mjs header); a code outside them keeps its number and has name null. allSucceeded / hasFailures /
// allFailed restate the page's predicates (null until the task is DONE and the counters they need are numbers) and add nothing — with ONE deliberate gap: a DONE task that counted
// nothing (total 0) has allSucceeded null, because the page's own predicates disagree about it (the notice reads 0 = 0 as success, its completion callback as failed; async-common.mjs header).
//
// What this does NOT tell: WHICH plans succeeded or failed. The task carries counters only; the per-target result is the plans' own state (read
// them with `qianchuan campaign-detail` / `uni-campaigns`) or the task detail page, whose request is not in the front-end store.
// Not seen: any answer. The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { readTasksByIds } from './async-common.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';

/** The most task ids one request carries: the tool's own bound (the page polls the tasks of one session, a handful at a time). */
export const MAX_TASK_IDS = 50;

export const options = { id: { type: 'string' }, raw: { type: 'boolean' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan async-task-status — the state of asynchronous batch tasks by task id (read only)

  --id <id>[,<id>…]    the task ids (digits; at most ${MAX_TASK_IDS}): the taskId a batch of more than ten plans answers with, or an id of qianchuan batch-tasks
${ACCOUNT_HELP}  --raw                keep the platform's entry of each task as sent instead of the projection
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET /ad/api/tool/v1/task/center/get-task-by-ids (the poll of the plan table's own "批量操作" notice). Per task: the status (RUNNING 1 /
DONE 2), the object type (计划 1, 计划组 2, 任务 4, 低效计划 5), the operation (启动 1, 暂停 2, 删除 3 …), the counters succeeded / failed / total and the
page's own verdict (allSucceeded, hasFailures, allFailed; allSucceeded is null for a DONE task that counted 0 plans — the page's two predicates disagree about it). A counter the platform leaves out is null. A task the answer does not carry is
found: false — the page says "status could not be fetched" for it; it is not done and not failed. The counters do not say WHICH plans failed:
read the plans (qianchuan campaign-detail --id <plan id>) for that.
Evidence: grade B (the front-end code of the notice); no answer of this endpoint has been captured. A code outside the enumerations of the page
keeps its number with name null. The HTTP form has not been sampled.
`;

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required', 'The task id is what an asynchronous batch answers with (taskId), or the id of a row of qianchuan batch-tasks.');
    const ids = parseIdList(opts.id, { name: 'id', max: MAX_TASK_IDS });
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const { tasks, raw } = await readTasksByIds(t, account, ids);
        const found = tasks.filter((x) => x.found);
        return {
            result: {
                site: site.id, command: 'async-task-status', requested: ids.length, found: found.length,
                missing: tasks.filter((x) => !x.found).map((x) => x.id),
                running: found.filter((x) => x.running).map((x) => x.id), done: found.filter((x) => x.done).map((x) => x.id),
                tasks: opts.raw ? ids.map((id) => ({ id, found: Object.hasOwn(raw, id), raw: Object.hasOwn(raw, id) ? raw[id] : null })) : tasks,
                evidence: { grade: 'B', basis: 'the plan table\'s task notice (uni-pmc index~9 @44141); no answer captured', enumerations: 'the plan table\'s shared enums (uni-pmc index~143 @56954)' },
                note: 'the counters do not say which plans failed: read the plans themselves; a task that is not found is unknown, not finished',
            },
        };
    } finally {
        t.close();
    }
}
