// `campaigns`: the 推广管理 campaign list (campaign/list). Read only.

import { CAMPAIGN_PATHS, DEFAULT_COLUMNS, SEARCH_TYPES, campaignListBody } from '../ad/campaigns.mjs';
import { todayInShanghai } from '../dates.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, noteIncomplete, listOption, pagingOptions, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS,
    kind: { type: 'string' }, promote: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
    columns: { type: 'list' }, search: { type: 'string' }, 'search-type': { type: 'string' },
};

export const help = `xhs campaigns — the 乘风 推广管理 list (read only, one request per page)

  --kind <k>           r2 (简单投, default) | standard (标准投)
  --promote <p>        all (default) | goods | live
  --start / --end      YYYY-MM-DD of the data columns (default today, Beijing; the platform requires both)
  --columns <c>        columns to ask for, repeatable (default: ${DEFAULT_COLUMNS.join(', ')})
  --search <v>         with --search-type ${Object.keys(SEARCH_TYPES).join(' | ')} (default id). A 标准投 plan made on 2026-10-15 was found by its id but NOT by --search-type spu
                       (total 0, VALIDATION F46): find a 标准投 plan by id or by name; an empty spu search does not prove there is no plan
${PAGING_HELP}${PAGE_HELP}`;

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts);
    const today = todayInShanghai();
    const base = {
        kind: opts.kind ?? 'r2', promote: opts.promote ?? 'all', start: opts.start ?? today, end: opts.end ?? opts.start ?? today,
        columns: listOption(opts.columns).length ? listOption(opts.columns) : DEFAULT_COLUMNS, search: opts.search, searchType: opts['search-type'] ?? 'id',
    };
    campaignListBody(base);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const r = await readPages({
            name: 'campaigns', pageSize, maxPages, rowKey: (row) => row.campaignId,
            readPage: async (pageNo) => {
                const data = (await readPlatform(t, req(site, CAMPAIGN_PATHS.list, { body: campaignListBody({ ...base, pageNo, pageSize }) }), { timeoutMs, app: 'ads-cf' })).data;
                return { list: listField(data, 'dataList', 'campaigns'), total: data.totalCount };
            },
        });
        noteIncomplete(ctx, 'campaigns', r);
        return { result: { site: site.id, ...base, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, campaigns: r.rows } };
    });
}
