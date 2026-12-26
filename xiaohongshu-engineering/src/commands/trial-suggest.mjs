// `trial-suggest`: what the 新客试投 page suggests for ROI and budget, for given SPUs. Read only.
//
// The two suggestion reads the page makes on load (captured 2026-09-28): r2/suggest {liveUserId, spuIds,
// marketingTarget, optimizeTarget} and roi/suggest {vSellerId, constraintType, optimizeTarget, marketingTarget,
// sellerId, scenario: 3 (新客快投)}. The seller ids come from user/info. "pagePrefill" repeats how the page turns
// r2/suggest into form values (bundle module 69072, function y): ROI = 0.9 × max((low+up)/2, 1) rounded to
// two decimals, daily budget = suggestBudgetLow or 300 元.

import { usageError } from '../errors.mjs';
import { MARKETING_TARGET, OPTIMIZE_TARGET } from '../ad/enums.mjs';
import { R2_PATHS } from '../ad/r2.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listOption, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS,
    promote: { type: 'string' },
    'spu-id': { type: 'list' },
    'live-user-id': { type: 'string' },
};

export const help = `xhs trial-suggest — ROI and budget suggestions of the 新客试投 page (read only, 3 requests)

  --promote <p>        goods (default, 商品推广) | live (直播推广)
  --spu-id <id>        SPU to ask about; repeatable or comma-separated (none: the account-level suggestion)
  --live-user-id <id>  live: the live room's user id
${PAGE_HELP}`;

/** How the page pre-fills the form from r2/suggest. Pure; exported for tests. */
export function pagePrefill(s) {
    if (!s || !s.suggestBidLow || !s.suggestBidUp) return { roi: null, dailyBudgetYuan: s?.suggestBudgetLow || 300, note: 'no ROI range suggested' };
    const mid = Math.max((s.suggestBidLow + s.suggestBidUp) / 2, 1);
    return { roi: Number((0.9 * mid).toFixed(2)), dailyBudgetYuan: s.suggestBudgetLow || 300 };
}

export function suggestBodies({ promote, spuIds, liveUserId, user }) {
    const live = promote === 'live';
    const marketingTarget = live ? MARKETING_TARGET['直播推广x日常销售'] : MARKETING_TARGET['商品推广x日常销售'];
    const optimizeTarget = live ? OPTIMIZE_TARGET['全站直播ROI'] : OPTIMIZE_TARGET['全站商销ROI'];
    return {
        r2: { liveUserId: live ? String(liveUserId) : '', spuIds, marketingTarget, optimizeTarget },
        roi: { vSellerId: user.vSellerId, constraintType: optimizeTarget, optimizeTarget, marketingTarget, sellerId: user.sellerId, scenario: 3 },
    };
}

export async function run(opts, ctx) {
    const promote = opts.promote ?? 'goods';
    if (!['goods', 'live'].includes(promote)) throw usageError('--promote must be goods or live');
    if (promote === 'live' && !opts['live-user-id']) throw usageError('--promote live needs --live-user-id');
    const spuIds = listOption(opts['spu-id']);
    ctx.note('reading 3 requests from 乘风 (read only)');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const user = (await readPlatform(t, req(site, 'ad:/user/info'), { timeoutMs })).data ?? {};
        if (!user.sellerId || !user.vSellerId) throw usageError('user/info answered without sellerId / vSellerId; roi/suggest cannot be asked');
        const bodies = suggestBodies({ promote, spuIds, liveUserId: opts['live-user-id'], user });
        const r2 = (await readPlatform(t, req(site, R2_PATHS.suggest, { body: bodies.r2 }), { timeoutMs })).data;
        const roi = (await readPlatform(t, req(site, 'ad:/roi/suggest', { body: bodies.roi }), { timeoutMs })).data;
        return {
            result: {
                site: site.id, promote, spuIds,
                r2Suggest: r2 ?? null,
                pagePrefill: pagePrefill(r2),
                newCustomerRoiSuggest: roi ?? null,
            },
        };
    });
}
