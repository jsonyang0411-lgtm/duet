// `promotion-groups`: 单品特价, 满减/打折 and 赠品 lists (promotion/groups) — three tool cards, one interface, told apart by
// promotion_type (100 / 200) and, for 200, by the cb_types condition/benefit pairs. Read only.
//
// Each tool's request is the one ITS page sent: 单品特价 from promotionark (no X-S-Common), 满减/打折 and 赠品 from the legacy `ark`
// launcher (with one). The checked account has no promotion of these kinds: only the EMPTY answer ({groups: [], total: 0})
// has been seen, so row fields are returned as sent and --keyword cannot be checked against a row: result.filtersChecked lists
// it as unverified, with the reason.

import { requireOption } from '../args.mjs';
import { GROUP_TOOLS, TOOL_PATHS, groupTool, unverifiedFilters } from '../ark/promotion-tools.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, noteIncomplete, pagingOptions, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, tool: { type: 'string' }, keyword: { type: 'string' } };

export const help = `xhs promotion-groups — 单品特价 / 满减·打折 / 赠品 lists (promotion/groups), read only

  --tool <key>     ${Object.entries(GROUP_TOOLS).map(([k, v]) => `${k} (${v.label})`).join(' | ')} (required)
  --keyword <text> sku_keyword
${PAGING_HELP}${PAGE_HELP}
Only an empty result has been seen (the checked account has none): rows are returned as sent; --keyword is not checked against
rows (result.filtersChecked lists it as unverified, with the reason; it is [] when no keyword was given).
`;

export async function run(opts, ctx) {
    const tool = groupTool(requireOption(opts, 'tool'));
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 50 });
    const keyword = opts.keyword ?? '';
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const r = await readPages({
            name: `promotion groups (${opts.tool})`, pageSize, maxPages,
            readPage: async (page) => {
                const data = (await readPlatform(t, req(site, TOOL_PATHS.promotionGroups, { query: tool.query({ page, perPage: pageSize, keyword }) }), { timeoutMs, app: tool.app })).data;
                return { list: listField(data, 'groups', 'promotion groups'), total: data.total };
            },
        });
        noteIncomplete(ctx, 'promotion groups', r);
        return { result: { site: site.id, tool: opts.tool, label: tool.label, app: tool.app, keyword: keyword || null, filtersChecked: unverifiedFilters(keyword ? [{ filter: 'keyword', asked: keyword }] : [], r.rows.length), total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, groups: r.rows } };
    });
}
