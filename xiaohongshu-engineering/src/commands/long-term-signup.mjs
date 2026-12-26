// `long-term-signup`: one 大促长周期报名 plan (the platform calls it a "delegate" plan) — its detail and timeline, whether the seller
// has signed its protocol, and, with --items, the items it offers. Read only: nothing is enrolled and no protocol is signed.
//
//   the plan      POST campaign/delegate/info/detail            {planId, needProtocol: true}
//   protocol      POST campaign/delegate/protocal/sign/check    {planId}      (a check only; "protocal" is the platform's spelling)
//   --items       POST campaign/delegate/plan/pool-item         {planId, page, perPage, sceneType: 1}
//
// An UNKNOWN plan id comes back `ok` with an explicit `data: null` from the detail, and `ok` with an empty item list from pool-item —
// an answer that looks like "nothing to enrol". So the plan is read first and ONLY an explicit `data: null` is NOT_FOUND (nothing
// else is asked for it); an answer with no `data` field at all is a changed answer (SCHEMA_MISMATCH), never "no such plan". The item list is paged with the total the platform reports (strict, like every other list). Money is in 元.

import { XhsError, usageError } from '../errors.mjs';
import { ACTIVITIES_APP } from '../ark/marketing.mjs';
import { PLAN_PATHS, PLAN_UNITS, assertPlanId, planDetailBody, planFromAnswer, planItemRow, planPoolBody, planRow, protocolCheckBody, protocolRow } from '../ark/activity-plans.mjs';
import { listOrEmptyAtZero } from '../ark/promotion-tools.mjs';
import { requireOption } from '../args.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, readPages, req, withPage } from './named.mjs';

// pool-item refuses a perPage above 20 (code -1 "超出最大单页查询数量", probed 21 / 25 / 30 / 40 / 49 / 50 / 100); the page asks for 20.
const PLAN_PAGE_MAX = 20;

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, 'plan-id': { type: 'string' }, items: { type: 'boolean' }, raw: { type: 'boolean' } };

export const help = `xhs long-term-signup — one 大促长周期报名 plan (read only)

  --plan-id <n>   the plan number (required); "xhs activity-todos" lists the recommended plans (delegate_plan_id)
  --items         also the items the plan offers, with their SKUs (pool-item, paged; at most ${PLAN_PAGE_MAX} per page: the platform refuses more)
  --raw           the plan object whole (it carries the rules text as HTML)
${PAGING_HELP}${PAGE_HELP}
The plan is read first: an unknown plan id is answered ok with no plan, so it is reported as NOT_FOUND and nothing else is
asked. Prices are in 元 (text like "129~159" on items). Nothing is enrolled and no protocol is signed.
`;

export async function run(opts, ctx) {
    const planId = assertPlanId(requireOption(opts, 'plan-id'));
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 20, maxSize: PLAN_PAGE_MAX });
    if (!opts.items && (opts.pages !== undefined || opts.all || opts['page-size'] !== undefined)) throw usageError('--page-size, --pages and --all apply to --items');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, body) => readPlatform(t, req(site, path, { method: 'POST', body }), { timeoutMs, app: ACTIVITIES_APP });
        // The whole answer, not its data: only an explicit `data: null` is "no such plan"; no `data` field at all is a changed answer.
        const plan = planFromAnswer((await read(PLAN_PATHS.planDetail, planDetailBody(planId))).env.json, planId);
        if (plan === null) {
            throw new XhsError('NOT_FOUND', `the platform answered ok with data: null for plan ${planId}, which is how it says there is no such plan; nothing was returned`,
                { hint: 'Check the number against "xhs activity-todos" (delegate_plan_id). An unknown plan is answered ok with data: null, and its item list as empty — neither means "nothing to enrol".' });
        }
        const protocol = protocolRow((await read(PLAN_PATHS.protocolCheck, protocolCheckBody(planId))).data);
        const result = {
            site: site.id, plan: opts.raw ? plan : planRow(plan),
            protocol: { required: plan.requireProtocol ?? null, ...protocol },
            units: PLAN_UNITS,
        };
        if (opts.items) {
            const r = await readPages({
                name: `long-term plan ${planId} items`, pageSize, maxPages, rowKey: (row) => row?.itemId,
                readPage: async (page) => {
                    const data = (await read(PLAN_PATHS.planPool, planPoolBody({ planId, page, perPage: pageSize }))).data;
                    return { list: listOrEmptyAtZero(data, 'items', `long-term plan ${planId} items`), total: data?.total };
                },
            });
            noteIncomplete(ctx, `long-term plan ${planId} items`, r);
            result.items = { total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, rows: r.rows.map(planItemRow) };
        }
        return { result };
    });
}
