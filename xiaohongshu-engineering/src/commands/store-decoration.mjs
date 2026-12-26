// `store-decoration`: 店铺 / 店铺装修 (/app-barley/store-decoration; frontend ark-app-barley, md5; src/ark/store-decoration.mjs). Read only: the page's two tab states (配置店铺新人券,
// 设置商品分类), the category tab's tips and classification tree, the new-user coupon form's rules, and — on request — the legacy series / topic / category pages of the same app.
// Nothing is generated, saved, published, enabled or deleted; shop texts and links are not returned without --raw.
//
// The category tab is NOT "opened": the page itself starts an AI generation of the shop's classification when that tab opens on a shop with none (src/ark/store-decoration.mjs
// says when), so this tool asks the page's three reads one by one and reports whether the page would.

import { usageError } from '../errors.mjs';
import {
    AI_MIN_ITEMS, DECORATION_APP, DECORATION_PATHS, fieldNames, infosBody, readCustomCategories, readInfos, readMinDiscount, readOnShelf, readRenewal, readSeries, readTabs, readTips,
    readTopicGoods, tipsBody, topicsQuery,
} from '../ark/store-decoration.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, req, withPage } from './named.mjs';

const VIEWS = ['tabs', 'category', 'coupon', 'legacy', 'all'];

export const options = { ...PAGE_OPTIONS, view: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs store-decoration — 店铺 / 店铺装修 (read only)

  --view <v>           tabs (the two tab states) | category (tab 设置商品分类: tips and tree) | coupon (tab 配置店铺新人券: the create form's rules) |
                       legacy (the old 商品合集 / 装修活动场次 / 店铺分类 pages of the same app) | all (default: tabs + category + coupon)
  --raw                the platform's lists as sent (category names, series, topic goods, the conflicting coupon's name) — marks the result sensitive
${PAGE_HELP}
tabs      POST pc/seller_tab_infos/get: the status of each tab (the page's labels) and what the page does with it (default tab, what the coupon tab shows).
category  the category tab's own reads: on-shelf item count, classification_info/tips, classification_infos/get — with the page's edit_status rule (1 while the classification
          is "unfinished", else 0). The page STARTS AN AI GENERATION by itself when this tab opens on a shop with no classification, no run in progress, ai_generate_type 0 and
          ${AI_MIN_ITEMS} or more buyable items: this command never opens the tab and says in pageWouldStartAiOnOpen whether the page would.
coupon    the create form's reads: renewal_enable (can 自动续期 be switched on) and min_discount (分; the page divides by 100: 立减面额需高于 N 元). The 店铺新人券 list itself
          is the coupon centre's: xhs coupons --tool shop_new_customer_coupon.
legacy    GET custom_category/v2, series/list, topic_goods/list — pages of the same frontend that are not in this account's menu; counts only (names with --raw).
The account this was built on has no classification, series or topic goods, so the entries of those lists have never been seen: they are counted and their field names listed.
Nothing is generated, saved, published, enabled, copied or deleted; the writes of these pages are not in the read guard.
`;

export function parseOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    return { view, raw: Boolean(opts.raw) };
}

export async function run(opts, ctx) {
    const o = parseOptions(opts);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = async (path, extra) => (await readPlatform(t, req(site, path, extra), { timeoutMs, app: DECORATION_APP })).data;
        const post = (path, body) => read(path, { method: 'POST', ...(body === undefined ? {} : { body }) });
        const wantTabs = o.view !== 'legacy';
        const wantCategory = o.view === 'category' || o.view === 'all';
        const wantCoupon = o.view === 'coupon' || o.view === 'all';
        const wantLegacy = o.view === 'legacy';
        const result = { site: site.id, view: o.view };
        const problems = [];
        const checks = [];
        let rawEntries = 0;

        // the page's own first request: both tabs wait for it, and the category tab's edit_status comes from it
        let tabs = null;
        if (wantTabs) {
            tabs = readTabs(await post(DECORATION_PATHS.tabs));
            problems.push(...tabs.unknown.map((u) => `${u}: the page names no such status (it would show the first label)`));
            result.tabs = {
                coupon: tabs.coupon, category: tabs.category, defaultTab: tabs.defaultTab, couponTabShows: tabs.couponTabShows, categoryEditStatus: tabs.categoryEditStatus,
                source: 'the page code (module 54898 of the ark-app-barley chunk 5538): the default tab is the category tab once the coupon is not "unfinished"; the coupon tab shows the create form while it is',
            };
        }

        if (wantCategory) {
            const edit = tabs.categoryEditStatus;
            const onShelf = readOnShelf(await post(DECORATION_PATHS.onShelf, {}));
            const tips = readTips(await post(DECORATION_PATHS.tips, tipsBody(edit)));
            const tree = readInfos(await post(DECORATION_PATHS.infos, infosBody(edit)), { hasClassification: tips.hasClassification });
            if (tips.hasClassification !== (tree.count > 0)) {
                problems.push(`the tips say has_classification ${tips.hasClassification} but the tree has ${tree.count} entries`);
            }
            checks.push({
                name: 'the tree\'s AI state is the tips\' AI state', ok: tree.ai.buttonEnabled === tips.ai.buttonEnabled && tree.ai.processing === tips.ai.processing && tree.ai.generateType === tips.ai.generateType,
                detail: { tips: tips.ai, tree: tree.ai },
            });
            checks.push({
                name: 'on-shelf items equal buyable items', ok: onShelf.onShelfItems === tips.sellerBuyableItems,
                detail: { onShelfItems: onShelf.onShelfItems, sellerBuyableItems: tips.sellerBuyableItems, kind: 'observed equal on the account this was built on; not a stated rule' },
            });
            rawEntries += tree.rows.length;
            result.category = {
                editStatus: edit,
                onShelfItems: onShelf.onShelfItems,
                itemsStillNeededForAi: Math.max(0, AI_MIN_ITEMS - onShelf.onShelfItems),
                tips: {
                    hasClassification: tips.hasClassification, hasVirtualNode: tips.hasVirtualNode, ai: tips.ai, sellerBuyableItems: tips.sellerBuyableItems,
                    seriesMigrationCompleted: tips.seriesMigrationCompleted, goodsCanShow: tips.goodsCanShow,
                },
                pageWouldStartAiOnOpen: tips.pageWouldStartAiOnOpen,
                tree: {
                    count: tree.count, childCount: tree.childCount, listPresent: tree.listPresent, previewLinkPresent: tree.previewLinkPresent,
                    ...(tree.rows.length ? { fieldNames: fieldNames(tree.rows) } : {}),
                    ...(o.raw ? { rows: tree.rows } : tree.rows.length ? { withheld: tree.rows.length } : {}),
                },
            };
        }

        if (wantCoupon) {
            const renewal = readRenewal(await read(DECORATION_PATHS.renewal));
            const min = readMinDiscount(await read(DECORATION_PATHS.minDiscount));
            result.coupon = {
                renewalEnable: renewal.renewalEnable,
                conflictTemplatePresent: renewal.conflictTemplatePresent,
                ...(o.raw && renewal.conflictTemplateName ? { conflictTemplateName: renewal.conflictTemplateName } : {}),
                minDiscount: { value: min.minDiscount, unit: '分 (source: the page code divides it by 100 and writes 「立减面额需高于 N 元」; not reconciled with another answer)', yuan: min.yuan },
                list: 'xhs coupons --tool shop_new_customer_coupon (the page\'s list is the coupon centre\'s remote list component, channel 48)',
            };
            if (o.raw && renewal.conflictTemplateName) rawEntries += 1;
        }

        if (wantLegacy) {
            const categories = readCustomCategories(await read(DECORATION_PATHS.customCategory));
            const series = readSeries(await read(DECORATION_PATHS.series));
            const topics = readTopicGoods(await read(DECORATION_PATHS.topics, { query: topicsQuery() }));
            const listed = (rows, extra) => ({
                ...extra,
                ...(rows.length ? { fieldNames: fieldNames(rows) } : {}),
                ...(o.raw ? { rows } : rows.length ? { withheld: rows.length } : {}),
            });
            rawEntries += categories.rows.length + series.rows.length + topics.rows.length;
            result.legacy = {
                note: 'pages of the same frontend that are not in the menu (商品分类 category-manage, 商品合集 store-collections, 装修管理 decorate-manage); the new 商品分类 replaced the first two',
                customCategory: listed(categories.rows, { newVersion: categories.newVersion, count: categories.count, childCount: categories.childCount }),
                series: listed(series.rows, { count: series.count, answeredNull: series.answeredNull }),
                topicGoods: listed(topics.rows, { total: topics.total, count: topics.count }),
            };
        }

        result.checks = checks;
        result.problems = problems;
        result.complete = problems.length === 0;
        result.unseen = [
            'classification_infos[] entries (the account has no classification): the page reads classification_id, child_infos and an item list from them',
            'series and topic goods entries (none)',
        ];
        result.notes = [
            'the page was never opened or clicked: only its reads were asked; the writes (AI generation, draft, save, publish, series and topic goods changes) are not in the read guard',
            'the coupon tab\'s components are remote ones of promotionark: their requests are signed here as the barley page signs them; the answers were identical under promotionark\'s signing',
        ];
        const sensitive = o.raw && rawEntries > 0;
        if (sensitive) rawWarning(ctx, 'the shop\'s category tree, series, topic goods or coupon names as the platform sends them');
        return { result, sensitive };
    });
}
