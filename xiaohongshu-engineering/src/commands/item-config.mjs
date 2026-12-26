// `item-config`: what the 商品管理 page (/app-item/list) reads about the SHOP when it opens — the shop's item count and freeze state, the platform's per-shop switches
// (get_common_config), the logistics plans, the special-date delivery-time window, the 属性托管 status, the out-of-stock banner and the resource cards above the list.
// Read only; src/ark/item-config.mjs has each request and what the page does with its answer.
//
// The views are independent reads (a failed one is reported in its own place and the others still run); `--view` picks some. The out-of-stock banner is also reconciled with
// the list: the banner's 「查看缺货商品」 button filters the 售卖中 tab to outOfStockDimensionList [2], and that list's total is read next to the banner's number.

import { XhsError, usageError } from '../errors.mjs';
import {
    CONFIG_APP, CONFIG_NOTES, CONFIG_PATHS, CARDS_BODY, COUNT_BODY, DELIVERY_BODY, FREEZE_BODY, HOSTING_STATUS, VIEWS,
    bannerListFilter, readConfigInfo, readDeliveryRule, readHostingStatus, readItemCount, readLogisticsPlans, readResourceCards, readStockoutBanner, stockoutQuery,
} from '../ark/item-config.mjs';
import { CONFIG_BODY, readSellerFreeze } from '../ark/item-write.mjs';
import { ITEM_PATHS, searchItemsBody } from '../ark/items.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listOption, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, view: { type: 'list' }, channel: { type: 'boolean' } };

export const help = `xhs item-config — what the 商品管理 page reads about the shop when it opens (read only)

  --view <v,…>         ${VIEWS.join(' | ')} | all (default); several, comma-separated or repeated
                         shop       seller_item_count (the shop's item count) and check_freeze (is the whole shop frozen: every edit is refused)
                         config     get_common_config: the per-shop switches the page reads (批量同步上限 SYNC_BATCH_THRESHOLD, NOTE_MATERIAL, …)
                         logistics  get_logistics_info: the shop's 物流方案 (planId, name, type, mode, whether it fits the shop's type)
                         delivery   get_delivery_time_rule: the special-date delivery delay window the page checks
                         hosting    seller_property_hosting_status: 属性托管 (INIT 1, UNENABLE 2, ENABLED 3)
                         stockout   getout_of_inventory_item: the banner's 缺货商品 count, read next to the list's own count of the same filter
                         cards      get_item_list_resource_card: the cards above the list (the platform's prompts; link values are not printed)
  --channel            the banner of the 渠道商品 tab (channel=true) instead of the default
${PAGE_HELP}
Each read is what the page itself sends when it opens, in the same body. Nothing here changes a setting: the page's own writes (the 属性托管 switch, the stock alarm, …) are
other commands or are not built. The page's fallbacks for a missing value (50 for the batch threshold, "off" for a missing switch) are display defaults, not statements
of the platform, so a missing key is null here.
HTTP (checked 2026-10-13): shop, config, logistics, delivery and hosting are accepted without the page's signature and answer what the page transport does; cards
(get_item_list_resource_card) enforces the XYS signature and answers an unsigned request with code -1 and no words (reported in its own view, with a hint, while the others
still run). The out-of-stock banner was not read over HTTP.
`;

const ERROR_CODES = new Set(['PLATFORM_ERROR', 'SCHEMA_MISMATCH']);

function viewList(raw) {
    const names = listOption(raw);
    if (names.length === 0 || names.includes('all')) return [...VIEWS];
    for (const n of names) if (!VIEWS.includes(n)) throw usageError(`--view must be ${VIEWS.join(' | ')} | all (got "${n}")`);
    return VIEWS.filter((v) => names.includes(v));
}

export async function run(opts, ctx) {
    const views = viewList(opts.view);
    const channel = Boolean(opts.channel);
    if (channel && !views.includes('stockout')) throw usageError('--channel is the out-of-stock banner of the 渠道商品 tab: it needs --view stockout (or all)');
    const now = ctx.now ? ctx.now() : new Date();
    ctx.note(`reading the 商品管理 page's shop-level views: ${views.join(', ')} (read only)`);
    return withPage(opts, ctx, async ({ site, t, timeoutMs, transport }) => {
        const read = (path, spec = {}, extra = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: CONFIG_APP, ...extra });
        const result = { site: site.id, views, channel };
        const problems = [];
        const guarded = async (name, fn) => {
            try {
                result[name] = await fn();
            } catch (err) {
                if (!(err instanceof XhsError) || !ERROR_CODES.has(err.code)) throw err;
                // GET list_item_notes and POST search_sku answered code -1 with no words to an UNSIGNED request over HTTP (2026-10-13): the endpoints that enforce the XYS signature
                const unsigned = transport === 'http' && err.code === 'PLATFORM_ERROR' && /answered code -1/.test(err.message) && !err.hint;
                const hint = unsigned ? 'code -1 with no message is the platform refusing an UNSIGNED request to an endpoint that enforces the XYS signature: read this view with the page transport.' : err.hint || undefined;
                result[name] = { error: { code: err.code, message: err.message, ...(hint ? { hint } : {}) } };
                problems.push(`${name}: ${err.message}`);
            }
        };
        if (views.includes('shop')) {
            await guarded('shop', async () => ({
                itemCount: readItemCount((await read(CONFIG_PATHS.count, { body: { ...COUNT_BODY } })).data),
                sellerFreeze: readSellerFreeze((await read(CONFIG_PATHS.freeze, { body: { ...FREEZE_BODY } })).data),
            }));
        }
        if (views.includes('config')) {
            await guarded('config', async () => {
                const c = readConfigInfo((await read(CONFIG_PATHS.config, { body: { ...CONFIG_BODY, configName: [...CONFIG_BODY.configName] } })).data);
                return { ...c, pageReading: CONFIG_NOTES.config };
            });
        }
        if (views.includes('logistics')) {
            await guarded('logistics', async () => {
                const plans = readLogisticsPlans((await read(CONFIG_PATHS.logistics, { method: 'POST' })).data);
                return { count: plans.length, plans };
            });
        }
        if (views.includes('delivery')) {
            await guarded('delivery', async () => readDeliveryRule((await read(CONFIG_PATHS.delivery, { body: JSON.parse(JSON.stringify(DELIVERY_BODY)) })).data, now));
        }
        if (views.includes('hosting')) {
            await guarded('hosting', async () => readHostingStatus((await read(CONFIG_PATHS.hosting, {})).data));
        }
        if (views.includes('stockout')) {
            await guarded('stockout', async () => {
                const out = { channel, banner: null, listCount: null, agree: null };
                // the banner's answer has no outer code or success flag ({data: {response: {success, code}, total}}, seen 2026-10-13): readPlatform accepts it only when the caller
                // says so (verdictInData) AND the verdict sits where it looks (data.success). Until readPlatform also takes data.response.success, this read is reported as not read.
                try {
                    out.banner = { read: true, total: readStockoutBanner((await read(CONFIG_PATHS.stockout, { query: stockoutQuery(channel) }, { verdictInData: true })).data) };
                } catch (err) {
                    if (!(err instanceof XhsError) || err.code !== 'PLATFORM_ERROR' || !/no code or success flag/.test(err.message)) throw err;
                    out.banner = { read: false, reason: 'the answer carries no outer code or success flag ({data: {response: {success, code}, total}}), which readPlatform refuses to read as ok; it accepts only data.success under verdictInData (src/platform.mjs)' };
                    problems.push('stockout: the banner count was not read (an answer with no outer verdict)');
                }
                if (!channel) {
                    const body = searchItemsBody({ tab: 'shelf', pageSize: 1 });
                    body.search_filter = { ...body.search_filter, ...bannerListFilter() };
                    const list = (await read(ITEM_PATHS.list, { body })).data;
                    if (typeof list?.total !== 'number' || !Number.isSafeInteger(list.total) || list.total < 0) throw new XhsError('SCHEMA_MISMATCH', 'the item list answered without a usable total for the banner\'s filter');
                    out.listCount = { total: list.total, filter: { tab: 'shelf', out_of_stock_dimension_list: bannerListFilter().out_of_stock_dimension_list } };
                    out.agree = out.banner.read ? out.banner.total === list.total : null;
                    out.note = 'the list filter cannot be shown on a row (an item row does not say which dimension is out of stock), so only the two counts are compared';
                } else {
                    out.note = 'the 渠道商品 banner\'s click also sets saleStatus; that list was not read, so this count stands alone';
                }
                return out;
            });
        }
        if (views.includes('cards')) {
            await guarded('cards', async () => {
                const cards = readResourceCards((await read(CONFIG_PATHS.cards, { body: { ...CARDS_BODY } })).data);
                return { count: cards.length, cards };
            });
        }
        result.problems = problems;
        result.complete = problems.length === 0;
        result.notes = [
            'every read is what the page sends when it opens (src/ark/item-config.mjs); a value the page defaults when missing is null here, not the default',
            `property hosting status: ${Object.entries(HOSTING_STATUS).map(([k, v]) => `${k} ${v}`).join(', ')} (the page's enum)`,
        ];
        return { result };
    });
}
