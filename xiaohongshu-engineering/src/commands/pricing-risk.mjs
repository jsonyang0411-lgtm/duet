// `pricing-risk`: the 优惠风险管理 page's reads — risk counts per scene, the 已产生0元订单 count and the risk item list.
// promotionark (md5 X-s, no X-S-Common). Read only. The page has three cards: 商品资损风险 (riskScene 1), 已产生0元订单 (its own count and list endpoints) and 低于历史低价商品
// (riskScene 2); the names are the page's (module 3213 cards, module 46866 enum). A real row of riskScene 2 was seen on 2026-10-15 (VALIDATION F54): its amounts are 分, reconciled with the
// SKU's own price from the item command; no row of riskScene 1 or of the 0元订单 list has been seen.

import { PROMOTION_APP, PROMOTION_PATHS, RISK_SCENE_NAMES, ZERO_PRICE_ORDER_NAME, lowPricingListQuery, riskCountQuery, riskListQuery } from '../ark/marketing.mjs';
import { readUnseen } from '../ark/users.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, intOption, listField, noteIncomplete, numberField, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, scene: { type: 'string' }, 'remind-type': { type: 'string' }, 'keyword-type': { type: 'string' }, 'no-list': { type: 'boolean' }, 'zero-orders': { type: 'boolean' }, raw: { type: 'boolean' } };

export const help = `xhs pricing-risk — 优惠风险管理: risk counts and the risk item list (read only)

  --scene <n>          riskScene of the list (default 1): 1 商品资损风险, 2 低于历史低价商品; counts are read for scenes 1 and 2 as the page does
  --remind-type <n>    remindType (default 1)
  --keyword-type <n>   keywordType (default 1)
  --no-list            counts only
  --zero-orders        also the 已产生0元订单 list (pricing/low/pricing/list); no row of it has been seen, so its rows are withheld unless --raw
  --raw                the 0元订单 rows as the platform sends them (they may carry order and buyer fields) — marks the result sensitive
${PAGING_HELP}${PAGE_HELP}
Risk rows are returned as the platform sends them (SKU, amounts, times). Units: rawPrice, redLinePrice, predictedLowestPrice, historyLowestPrice, estimatedLossAmount and
skuInfo.originalPrice are 分 (the page divides them by 100 and shows ￥); startTime, endTime and updateTime are epoch milliseconds.
`;

/** What the amounts and times of a risk row are, and where that is known from. */
export const RISK_UNITS = Object.freeze({
    amounts: '分: rawPrice, redLinePrice, predictedLowestPrice, historyLowestPrice, estimatedLossAmount, skuInfo.originalPrice',
    times: 'epoch milliseconds: startTime, endTime, updateTime',
    source: 'page code (promotionark module 66477: Qt and h7 divide by 100 and show ￥) and one real row (2026-10-15, riskScene 2): rawPrice and skuInfo.originalPrice equal the SKU\'s own price in 分 as the item command reads it, and estimatedLossAmount equals rawPrice − predictedLowestPrice',
});

/**
 * What can be said of the rows without trusting the platform: each row's loss is the SKU's price less the predicted lowest price (seen on one row — an observation, not a stated rule),
 * and the card's count is the list's total. Pure; exported for tests.
 */
export function riskChecks({ scene, counts, list }) {
    const out = {};
    const count = counts.find((c) => c.riskScene === scene);
    if (count && list && typeof list.total === 'number') out.countMatchesList = { riskScene: scene, count: count.total, listTotal: list.total, agree: count.total === list.total };
    if (list && Array.isArray(list.items)) {
        const rows = list.items.filter((r) => r && typeof r === 'object');
        const comparable = rows.filter((r) => Number.isFinite(r.rawPrice) && Number.isFinite(r.predictedLowestPrice) && Number.isFinite(r.estimatedLossAmount));
        out.estimatedLoss = {
            rule: 'estimatedLossAmount = rawPrice − predictedLowestPrice (seen on one row of riskScene 2; an observation, not a rule the platform states)',
            rows: rows.length, comparable: comparable.length, agree: comparable.filter((r) => r.estimatedLossAmount === r.rawPrice - r.predictedLowestPrice).length,
        };
    }
    return out;
}

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 50 });
    const scene = intOption(opts, 'scene', 1);
    const remindType = intOption(opts, 'remind-type', 1);
    const keywordType = intOption(opts, 'keyword-type', 1);
    const raw = Boolean(opts.raw);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, query) => readPlatform(t, req(site, path, { query }), { timeoutMs, app: PROMOTION_APP });
        const counts = [];
        for (const riskScene of [1, 2]) {
            const data = (await read(PROMOTION_PATHS.riskCount, riskCountQuery({ scene: riskScene, remindType }))).data;
            counts.push({ riskScene, name: RISK_SCENE_NAMES[riskScene], total: numberField(data, 'totalCount', `risk count (scene ${riskScene})`) });
        }
        const lowPricingCount = numberField((await read(PROMOTION_PATHS.lowPricingCount)).data, 'totalCount', 'low-pricing count');
        const result = { site: site.id, remindType, counts, lowPricingCount, zeroPriceOrders: { name: ZERO_PRICE_ORDER_NAME, count: lowPricingCount } };
        let sensitive = false;
        if (!opts['no-list']) {
            const r = await readPages({
                name: 'pricing risk items', pageSize, maxPages,
                readPage: async (pageNo) => {
                    const data = (await read(PROMOTION_PATHS.riskList, riskListQuery({ scene, pageNo, pageSize, keywordType, remindType }))).data;
                    return { list: listField(data, 'riskItems', 'pricing risk items'), total: data.totalCount };
                },
            });
            noteIncomplete(ctx, 'pricing risk items', r);
            result.list = { riskScene: scene, name: RISK_SCENE_NAMES[scene] ?? null, keywordType, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, items: r.rows };
            result.checks = riskChecks({ scene, counts, list: result.list });
            result.units = RISK_UNITS;
        }
        if (opts['zero-orders']) {
            const lists = [];
            const z = await readPages({
                name: '0元订单', pageSize, maxPages,
                readPage: async (pageNo) => {
                    const l = readUnseen((await read(PROMOTION_PATHS.lowPricingList, lowPricingListQuery({ pageNo, pageSize, keywordType }))).data, { listField: 'orders', totalField: 'totalCount', what: '0元订单' }, { raw });
                    lists.push(l);
                    return { list: l.rows ?? Array(l.read).fill(null), total: l.total };
                },
            });
            noteIncomplete(ctx, '0元订单', z);
            if (raw && z.rows.length) rawWarning(ctx, 'the 0元订单 rows as the platform sends them (never seen before)');
            sensitive = raw && z.rows.length > 0;
            result.zeroPriceOrderList = {
                total: z.total, read: z.read, pages: z.pages, complete: z.complete, stop: z.stop, problems: z.problems, items: raw ? z.rows : null,
                ...(!raw && z.read ? { withheld: z.read } : {}), notes: [...new Set(lists.flatMap((l) => l.notes))],
                countMatchesCard: { count: lowPricingCount, listTotal: z.total, agree: lowPricingCount === z.total },
            };
        }
        return { result, ...(sensitive ? { sensitive: true } : {}) };
    });
}
