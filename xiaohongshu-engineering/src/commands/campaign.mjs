// `campaign`: one 全域推广 (r2) campaign's settings (r2/ad/detail). Read only.

import { usageError } from '../errors.mjs';
import { CAMPAIGN_PATHS } from '../ad/campaigns.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, 'campaign-id': { type: 'string' } };

export const help = `xhs campaign — one 全域推广 (简单投) campaign's settings (read only, 1 request)

  --campaign-id <id>   (required)
${PAGE_HELP}
Money and ROI are ×100 as the platform stores them (campaignDayBudget 30000 = 300 元; constraintValue 350 = 3.5).
An id the platform does not know answers 100163 不支持该计划查询 (exit 1).
`;

export async function run(opts, ctx) {
    const id = Number(opts['campaign-id']);
    if (!Number.isSafeInteger(id) || id <= 0) throw usageError('--campaign-id must be a positive integer');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const data = (await readPlatform(t, req(site, CAMPAIGN_PATHS.r2Detail, { body: { campaignId: id } }), { timeoutMs, app: 'ads-cf' })).data ?? {};
        return { result: { site: site.id, campaignId: id, detail: data.detailData ?? null } };
    });
}
