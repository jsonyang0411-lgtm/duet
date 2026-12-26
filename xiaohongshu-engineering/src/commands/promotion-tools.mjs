// `promotion-tools`: the tool catalog of the new 营销工具 page (/app-promotion/promotion-tools): the tool cards by group,
// where each one's list lives, which cards share an interface and which have their own. Read only: mkt/tool_list, and
// with flags mkt/activity_type_list and the legacy portal's mkt/portal/tools.
//
// This is NOT the 价格优惠查询 page (that is `marketing-tools`), and one card is not a whole tool: each card's own commands
// are named in its row (`command`), and a card whose command is null has none yet (docs/VALIDATION.md §二十二).

import { usageError } from '../errors.mjs';
import { PROMOTION_APP } from '../ark/marketing.mjs';
import { TOOL_PATHS, activityTypeRows, innerData, toolCatalog } from '../ark/promotion-tools.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listField, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, group: { type: 'string' }, types: { type: 'boolean' }, portal: { type: 'boolean' } };

export const help = `xhs promotion-tools — the 营销工具 page's tool cards (read only)

  --group <code>   only this group (conversion | basket | exposure)
  --types          also the 13 promotion activity types (mkt/activity_type_list)
  --portal         also the legacy portal's tool groups (mkt/portal/tools, the /ark/promotion/portal page)
${PAGE_HELP}
Each tool row says its manage page, the promotion channels it covers (coupon tools), its family and the command that
reads it. "families" lists which tools share one interface (the eight coupon tools share the coupon list, told apart by
promotion_channels) and which have their own. A tool whose family is null is one this tool does not know yet.
`;

export async function run(opts, ctx) {
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: PROMOTION_APP });
        const catalog = toolCatalog(innerData((await read(TOOL_PATHS.toolList)).data, 'the tool list'));
        let groups = catalog.groups;
        if (opts.group !== undefined) {
            groups = groups.filter((g) => g.group_code === opts.group);
            if (groups.length === 0) throw usageError(`--group "${opts.group}" is not a group of the catalog`, `Groups: ${catalog.groups.map((g) => g.group_code).join(', ')}.`);
        }
        const result = { site: site.id, toolCount: groups.reduce((n, g) => n + g.tools.length, 0), groups, recommend: catalog.recommend, families: catalog.families };
        if (opts.types) result.activityTypes = activityTypeRows((await read(TOOL_PATHS.activityTypes)).data);
        if (opts.portal) {
            const data = (await read(TOOL_PATHS.portalTools)).data;
            const groupsRaw = listField(data, 'mktToolInfos', 'the legacy portal');
            result.portal = groupsRaw.map((g) => ({
                group_code: g.toolGroupCode ?? null, group_name: g.toolGroupName ?? null, order: g.order ?? null,
                tools: (Array.isArray(g.mktTools) ? g.mktTools : []).map((x) => ({ toolCode: x.toolCode ?? null, toolName: x.toolName ?? null, disable: x.disable ?? null, order: x.order ?? null })),
            }));
        }
        return { result };
    });
}
