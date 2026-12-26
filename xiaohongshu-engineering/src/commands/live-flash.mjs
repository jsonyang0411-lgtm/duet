// `live-flash`: the 直播间秒杀 groups (live-flash/group) as the live-seckill/manage page lists them. Read only.
//
// The checked account has none: only the EMPTY answer ({total: 0, groups: []}) has been seen, so rows are returned as sent.
// status 4 is the page's default; the meaning of the status values is not documented and is passed through — so no row can be
// held to it, and result.filtersChecked lists it as unverified, with the reason.

import { TOOL_APPS, TOOL_PATHS, liveFlashQuery, unverifiedFilters } from '../ark/promotion-tools.mjs';
import { usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, intOption, listField, noteIncomplete, pagingOptions, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, status: { type: 'string' } };

export const help = `xhs live-flash — the 直播间秒杀 groups (live-flash/group), read only

  --status <n>     the page's status value (default 4; what the values mean is not documented)
${PAGING_HELP}${PAGE_HELP}
Only an empty result has been seen (the checked account has none): rows are returned as sent. The status is always sent (the
page's default is 4) and no row can be held to it — its values are undocumented — so result.filtersChecked lists it as unverified.
`;

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 50 });
    const status = intOption(opts, 'status', 4);
    if (status > 1000) throw usageError('--status looks wrong');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const r = await readPages({
            name: 'live-flash groups', pageSize, maxPages,
            readPage: async (page) => {
                const data = (await readPlatform(t, req(site, TOOL_PATHS.liveFlashGroups, { query: liveFlashQuery({ status, page, pageSize }) }), { timeoutMs, app: TOOL_APPS.promotionark })).data;
                return { list: listField(data, 'groups', 'live-flash groups'), total: data.total };
            },
        });
        noteIncomplete(ctx, 'live-flash groups', r);
        return { result: { site: site.id, status, filtersChecked: unverifiedFilters([{ filter: 'status', asked: status }], r.rows.length, 'the values of status are undocumented (the page asks 4), so no rule can hold a row to it'), total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, groups: r.rows } };
    });
}
