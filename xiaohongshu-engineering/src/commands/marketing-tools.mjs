// `marketing-tools`: the 价格优惠查询 page (marketing-rules-query-tool): the marketing tools and the promotions each
// covers, and with --effective which tools are in effect for the shop. promotionark. Read only: the page sends both
// on load (the second is a POST that queries; it changes nothing).

import { PROMOTION_APP, PROMOTION_PATHS } from '../ark/marketing.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listField, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, effective: { type: 'boolean' } };

export const help = `xhs marketing-tools — 价格优惠查询: marketing tools and their promotions (read only)

  --effective   also read which tools are in effect (marketing-center/v2/tool/effective, sent with an empty tool list as the page does)
${PAGE_HELP}`;

export async function run(opts, ctx) {
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, body) => readPlatform(t, req(site, path, body === undefined ? {} : { body }), { timeoutMs, app: PROMOTION_APP });
        const tools = listField((await read(PROMOTION_PATHS.tools)).data, 'tools', 'marketing tools');
        const result = { site: site.id, tools: { total: tools.length, rows: tools } };
        if (opts.effective) {
            const effective = listField((await read(PROMOTION_PATHS.toolsEffective, { tool: [] })).data, 'tools', 'effective marketing tools');
            result.effective = { total: effective.length, rows: effective };
        }
        return { result };
    });
}
