// `activity-todos`: the two lists at the top of the 营销活动 page — 我的待办 (activities with items still to enrol) and 推荐报名
// (activities the platform recommends, some of them 大促长周期 plans). Read only: nothing is enrolled, opened or dismissed.
//
//   我的待办   POST campaign/seller/todolist                        body {}      (the page's request)
//   推荐报名   POST campaign/recommend/activitylist/arkmain         no body at all (a POST that only reads; the page sends it so)
//
// Both are registered read queries (src/read-guard.mjs). Their empty answers have never been seen (the checked account has
// entries in both), so a missing list is a changed answer here, not "nothing to do". A recommended row with a delegate_plan_id
// above 0 is a long-term plan: `xhs long-term-signup --plan-id <it>` reads it.

import { ACTIVITIES_APP } from '../ark/marketing.mjs';
import { PLAN_PATHS, recommendedRows, todoBody, todoRows } from '../ark/activity-plans.mjs';
import { usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, only: { type: 'string' } };

export const help = `xhs activity-todos — 营销活动 我的待办 and 推荐报名 (read only)

  --only <what>   todo | recommended   (default: both, one request each)
${PAGE_HELP}
todos: activity_id, activity_name, pending_enroll_count, enroll_end_time (unix milliseconds), sub_activity_ids (as sent), title, desc.
recommended: delegate_plan_id (above 0: a 大促长周期 plan — "xhs long-term-signup --plan-id"), title, desc, benefit, link.
An empty list has never been seen: a missing list is refused as a changed answer, not read as "nothing to do".
`;

export async function run(opts, ctx) {
    if (opts.only !== undefined && !['todo', 'recommended'].includes(opts.only)) throw usageError(`--only must be todo or recommended (got "${opts.only}")`);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: ACTIVITIES_APP });
        const result = { site: site.id, units: { enroll_end_time: 'unix milliseconds' } };
        if (opts.only !== 'recommended') result.todos = todoRows((await read(PLAN_PATHS.todolist, { method: 'POST', body: todoBody() })).data);
        if (opts.only !== 'todo') result.recommended = recommendedRows((await read(PLAN_PATHS.recommended, { method: 'POST' })).data);
        return { result };
    });
}
