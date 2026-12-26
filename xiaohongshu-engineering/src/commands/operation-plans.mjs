// `operation-plans`: 用户 / 用户运营 / 运营计划 (/app-circle/operation-plan; frontend ark-app-circle, src/ark/users.mjs). Read only: the plans list (GET crm/activity, as the page
// asks it). The same path creates a plan with a POST (which sends messages or coupons to a crowd): never sent — the read guard refuses it. No plan is cancelled.

import { CIRCLE_APP, PATHS, plansQuery, readUnseen } from '../ark/users.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' } };

export const help = `xhs operation-plans — 用户 / 运营计划 (read only)

  --raw                the plans as the platform sends them (no plan of this list has been seen: their fields are unknown) — marks the result sensitive
${PAGING_HELP.replace('(default 20)', '(default 10, as the page)')}${PAGE_HELP}
The list is the page's (activityType 0, from ark) with its total. Nothing is created, cancelled or sent.
`;

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 50 });
    const raw = Boolean(opts.raw);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const lists = [];
        const r = await readPages({
            name: '运营计划', pageSize, maxPages,
            readPage: async (page) => {
                const l = readUnseen((await readPlatform(t, req(site, PATHS.plans, { query: plansQuery({ page, size: pageSize }) }), { timeoutMs, app: CIRCLE_APP })).data, { listField: 'data', totalField: 'totalCount', what: '运营计划' }, { raw });
                lists.push(l);
                return { list: l.rows ?? Array(l.read).fill(null), total: l.total };
            },
        });
        noteIncomplete(ctx, '运营计划', r);
        if (raw && r.rows.length) rawWarning(ctx, 'the plans as the platform sends them (never seen before)');
        return {
            result: { site: site.id, total: r.total, read: r.read, complete: r.complete, problems: r.problems, plans: raw ? r.rows : null, ...(!raw && r.read ? { withheld: r.read } : {}), notes: [...new Set(lists.flatMap((l) => l.notes))] },
            sensitive: raw && r.rows.length > 0,
        };
    });
}
