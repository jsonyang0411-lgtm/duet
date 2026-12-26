// `crowds`: 用户 / 用户运营 / 人群运营 (/app-circle/crm-crowd-operation; frontend ark-app-circle, src/ark/users.mjs). Read only: the 官方推荐人群 or the 自定义人群 tab, each crowd
// with its rule, estimate, insight state and the platform's reasons. No crowd is created, edited, deleted, estimated or given an insight; no plan is made from it.

import { usageError } from '../errors.mjs';
import { CIRCLE_APP, CROWD_TABS, PATHS, crowdsQuery, readCrowds } from '../ark/users.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, tab: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs crowds — 用户 / 人群运营 (read only)

  --tab <t>            recommended (官方推荐人群, default) | custom (自定义人群)
  --raw                also each crowd's seller id and its creator and updater — marks the result sensitive
${PAGING_HELP.replace('(default 20)', '(default 12, as the page)')}${PAGE_HELP}
The estimate is the platform's estimate of the crowd's size at its update time (not the 用户资产 figure of the statistics day). The recommended crowds are the
five 用户资产 types (their ids are the config's recommendCrowdId). Every crowd must be of the tab asked. Nothing is created, deleted, estimated or sent.
`;

export async function run(opts, ctx) {
    const tab = String(opts.tab ?? 'recommended');
    if (!Object.hasOwn(CROWD_TABS, tab)) throw usageError(`--tab must be one of ${Object.keys(CROWD_TABS).join(' | ')} (got "${tab}")`);
    const { custom, label } = CROWD_TABS[tab];
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 12, maxSize: 50 });
    const raw = Boolean(opts.raw);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const pages = [];
        const r = await readPages({
            name: label, pageSize, maxPages, rowKey: (row) => String(row.id),
            readPage: async (page) => {
                const x = readCrowds((await readPlatform(t, req(site, PATHS.crowds, { query: crowdsQuery({ custom, page, size: pageSize }) }), { timeoutMs, app: CIRCLE_APP })).data, { custom }, { raw });
                pages.push(x);
                return { list: x.rows, total: x.total };
            },
        });
        noteIncomplete(ctx, label, r);
        const problems = [...r.problems, ...pages.flatMap((x) => x.problems)];
        const withheld = [...new Set(pages.flatMap((x) => x.withheld))].sort();
        if (raw && r.rows.length) rawWarning(ctx, 'each crowd\'s seller id and its creator and updater');
        return {
            result: {
                site: site.id, tab, label, total: r.total, read: r.read, complete: r.complete && problems.length === 0, crowds: r.rows, ...(withheld.length ? { withheld } : {}), problems,
                units: { estimate: '人 (the platform\'s estimate at the crowd\'s update time)', times: 'Beijing time' },
            },
            sensitive: raw && r.rows.length > 0,
        };
    });
}
