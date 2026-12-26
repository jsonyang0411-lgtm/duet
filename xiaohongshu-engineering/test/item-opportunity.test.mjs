// 商品机会 (`item-opportunity`), against a simulated platform shaped like the real answers of 2026-10-13 (docs/VALIDATION.md) and behaving as the platform was probed to behave:
// seller_overview carries a second `data`; hottrendlist answers the shop's own list for isRecommend and the 主营类目 (nothing, for this account) without it; a market-wide HOT_SCORE /
// HOT_SEARCH answer is in descending demandHot; hotitemlist ignores an unknown sortType and answers an empty list for a category that is not finished; itemopportunity/list and
// registered/listv2 are snake_case on the wire (a camelCase key is silently ignored). Asserted: what is sent (keys, order, case), the strict reading, what is withheld without --raw, every
// filter held to the rows (and an ignored one caught), the order checks, category paths read against the options first, the refusals before sending, and that nothing but registered reads goes out.
// All names, ids and numbers below are invented; the markers THIRD-* stand for other shops' content.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileForPath } from '../src/sign.mjs';
import { READ_POSTS, isReadRequest } from '../src/read-guard.mjs';
import * as P from '../src/ark/item-opportunity.mjs';
import * as cmd from '../src/commands/item-opportunity.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { failsWith as failsWithPlatform, harness, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

const { PATHS } = P;

// ── invented answers ──

const trend = (n, o = {}) => ({
    opportunityId: `hot_trend_t${n}`, opportunityName: `趋势词${n}`, opportunityType: '["HOT_TREND_FIRST_CATE"]', supplyAndDemandGap: 'SUPER_SCARCE', demandHot: 10000 - n * 100, gmvGrowthRate: 0.1 * n,
    hasRelativeItem: true, relativeItemCount: 1, relativeNoteCount: n, featureType: 'selling_points', featureName: `特征${n}`,
    redHotNoteImage: 'https://third.example/note.jpg', redHotNoteTitle: `THIRD-NOTE-TITLE-${n}`, redHotNoteUrl: 'https://third.example/note', redHotNoteLikeCount: '12',
    redHotItemImage: 'https://third.example/item.jpg', redHotItemTitle: `THIRD-ITEM-TITLE-${n}`, redHotItemUrl: 'https://third.example/item', redHotItemItemId: 'THIRD-ITEM-ID', redHotItemSkuId: 'THIRD-SKU-ID',
    redHotItemSales: '280', ...o,
});
const MARKET = [trend(1), trend(2, { hasRelativeItem: false, relativeItemCount: 0 }), trend(3), trend(4, { opportunityName: '复古风4', featureName: '复古' }), trend(5)];
const RECOMMENDED = [trend(6, { opportunityType: '["HOT_TREND_SECOND_CATE"]', demandHot: 50 }), trend(7, { opportunityType: '["HOT_TREND_SECOND_CATE"]', demandHot: 80 }), trend(8, { opportunityType: '["HOT_TREND_SECOND_CATE"]', demandHot: 60 })];
const SEARCH = [1, 2, 3, 4].map((n) => trend(20 + n, { opportunityType: '["HOT_TREND_SEARCH_WORD"]', demandHot: 400000 - n * 1000, gmvGrowthRate: 0.08, featureType: undefined, featureName: undefined }));

const item = (n, o = {}) => ({
    opportunityId: `hot_item_i${n}`, opportunityType: '["HOT_ITEM"]', opportunityName: `THIRD-TITLE-${n} 碎花连衣裙`, itemName: `THIRD-ITEMNAME-${n}`, itemId: `THIRD-ITEM-${n}`, skuId: `THIRD-SKU-${n}`,
    itemUrl: 'https://third.example/goods', mainImage: 'https://third.example/main.jpg', supplyAndDemandGap: 'SUPER_SCARCE', demandHot: 9000 - n * 100, gmvGrowthRate: 0.5, hasRelativeItem: false, recommendTag: 1, ...o,
});
const ITEMS = [item(1), item(2), item(3, { hasRelativeItem: true }), item(4, { opportunityName: 'THIRD-TITLE-4 纯色衬衫' })];

const listRow = (n, o = {}) => ({
    opportunity_id: `cat-op-${n}`, name: `类目${n}(一级类目)`, type: [5], tags: ['HOT_TOP_30', 'SUPER_SHORT'], is_favorite: false, community_hot_score: 2000000 - n * 1000, supply_demand_ratio: (2000000 - n * 1000) / 2,
    community_hot_score_growth_rate: 0.05, supply_demand_ratio_growth_rate: 0, gmv_growth_rate: 0.2, recommend_price_min: 1000, recommend_price_max: 2000, update_time: '2026-10-12 15:22:55',
    show_category_name: `类目${n}`, category: { first_category_id: 'PC-1', first_category_name: '一级类目', second_category_id: `cat-op-${n}`, second_category_name: `类目${n}` },
    brand_name: 'THIRD-BRAND', brand_id: 'THIRD-BRAND-ID', image: 'https://third.example/l.jpg', images: ['https://third.example/l1.jpg'], ...o,
});
const potential = (n, o = {}) => listRow(n, { opportunity_id: `pot-${n}_new`, name: `THIRD-POTENTIAL-${n} 外套`, type: [2], suitable_gender: 'FEMALE', suitable_age: '', ...o });
const LIST_CAT = [listRow(1, { tags: ['HOT_TOP_30', 'KEY_CATEGORY'] }), listRow(2), listRow(3, { tags: ['KEY_CATEGORY'] })];
const LIST_POT = [potential(1), potential(2, { category: { first_category_id: 'PC-1', second_category_id: 'PC-1-1' } }), potential(3)];

const OVERVIEW = {
    data: {
        rewarded_pv: 0, to_shop_item_avg_ratio: 0, dgmv_total: 0, diff_other_ratio: 0, improved_to_get_pv: 0, all_ratio: 0, diff_other_item_count: 0, favorite_count: 0, dgmv30d: 0, ratio: 0,
        to_improve_note_item_count: 0, expire_soon_item_count: 0, register_item_count: 0, to_improve_item_count: 0,
    },
};
const NEW_GRAY = { hit: false, fullOpenNewOpportunity: true, defaultRecommendEnabled: true, rankOrder: ['HOT_SEARCH', 'DEMAND', 'HOT_SCORE', 'GROWTH_RATE'], visibleRankOrder: { HOT_TREND: ['HOT_SEARCH'] } };
const ACTIVITY = {
    theme: 'red', isShowReward: false, rewardRange: { startTime: '2026.09.15', endTime: '2026.09.28' },
    activity: {
        isEntryVisible: true, activityName: '示例榜单竞赛', themeBackground: 'https://p.example/bg.png', inspire: [{ key: 'a', value: 'b' }, { key: 'c', value: 'd' }], noteGuideLink: 'https://p.example/guide',
        activityType: '2026_AUTUMN', periodCountDown: 1173372531, inProgress: false, activityRange: { startTime: '2026-08-30', endTime: '2026-10-13' }, bannerImage: 'https://p.example/banner.png',
    },
    themeList: [{ opportunityId: 'theme-1', opportunityName: '主题一', opportunityTabName: '主题一', themeUrl: 'https://p.example/t.png', itemInventory: 5, suitableCategoryInfo: { titleText: 'x', detail: [] } }],
    rules: { notice: 'RULE-TEXT-LONG', other: 'x', inspire: [], point: [], exampleList: [] }, reward: [{ key: '101', rank: '前三名', title: '一等奖', receive: 'RECEIVE-TEXT', giveOut: 'GIVE-OUT-TEXT' }],
    rewardPeriodList: [{ rewardPeriod: 1, periodName: '第一期', periodStartTime: '2026-09-15 00:00:00', periodEndTime: '2026-09-28 23:59:59', receiveStartTime: '2026-09-29 00:00:00', receiveEndTime: '2026-10-12 23:59:59' }],
};
const OPP_CATEGORIES = [
    { category1: { categoryId: 'OC-1', categoryName: '类目甲' }, category2: [{ categoryId: 'OC-1-1', categoryName: '子类目甲一' }] },
    { category1: { categoryId: 'OC-2', categoryName: '类目乙' }, category2: [{ categoryId: 'OC-2-1', categoryName: '子类目乙一' }] },
];
const node = (id, level, parentId = '', isLeaf = false) => ({ id, name: `名称-${id}`, level, parentId, isLeaf, categoryType: 1 });
const TREE = {
    '': [node('PC-1', 1), node('PC-2', 1, '', true)],
    'PC-1': [node('PC-1-1', 2, 'PC-1'), node('PC-1-2', 2, 'PC-1', true)],
    'OC-1': [node('OC-1-1', 2, 'OC-1', true), node('OC-1-2', 2, 'OC-1', true)],
    'PC-1-1': [node('PC-1-1-1', 3, 'PC-1-1', true)],
};

/**
 * The platform. cfg: market / recommended / search / items / listCat / listPot (rows), noDrop-style switches in `ignore` (names of body keys it silently drops), `unsorted` (market answers not in
 * order), `echoPage` (answers another page), `overview`, `gray`, `activity`, `categories`, `registered`, `favorites`, `total` (override of list totals), `hint`.
 */
function platform(cfg = {}) {
    const ignore = new Set(cfg.ignore ?? []);
    const paged = (rows, b, noun = 'dataList') => {
        const size = b.pageSize;
        const page = b.pageNo;
        const out = { total: cfg.total ?? rows.length, pageNo: cfg.echoPage ?? page, pageSize: size };
        out[noun] = rows.slice((page - 1) * size, page * size);
        return out;
    };
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        const b = r.body ?? {};
        switch (key) {
            case `GET ${PATHS.hitgray}`: return ok({ hit: false });
            case `POST ${PATHS.newHitgray}`: return ok(cfg.gray ?? NEW_GRAY);
            case `POST ${PATHS.relativeItem}`: return ok({ hasHotTrendRelativeItem: true, hasHotItemRelativeItem: false });
            case `POST ${PATHS.activityConfig}`: return ok(cfg.activity ?? ACTIVITY);
            case `GET ${PATHS.overview}`: return ok(cfg.overview ?? OVERVIEW);
            case `POST ${PATHS.categories}`: return ok({ category: cfg.categories ?? OPP_CATEGORIES });
            case `POST ${PATHS.productCategories}`: {
                const rows = TREE[b.parentCategoryId ?? ''] ?? [];
                return { code: 200, success: true, msg: 'ok', data: { categories: rows.filter((x) => x.level === b.level) } };
            }
            case `POST ${PATHS.trends}`: {
                let rows;
                if (b.isRecommend === true) rows = cfg.recommended ?? RECOMMENDED;
                else if (b.categoryType > 0) rows = b.sortType === 'HOT_SEARCH' ? (cfg.search ?? SEARCH) : (cfg.market ?? MARKET);
                else rows = [];
                if (typeof b.keywords === 'string' && !ignore.has('keywords')) rows = rows.filter((x) => x.opportunityName.includes(b.keywords) || String(x.featureName ?? '').includes(b.keywords));
                if (b.onlyHasRelativeItem === true && !ignore.has('onlyHasRelativeItem')) rows = rows.filter((x) => x.hasRelativeItem);
                if (b.isRecommend !== true && ['HOT_SCORE', 'HOT_SEARCH'].includes(b.sortType) && !cfg.unsorted) rows = [...rows].sort((x, y) => y.demandHot - x.demandHot);
                return ok(paged(rows, b));
            }
            case `POST ${PATHS.hotItems}`: {
                // a category answers rows only when its path is finished (two levels or more); an unknown sortType is not an error
                let rows = b.categoryType >= 2 || b.categoryType === 0 ? (cfg.items ?? ITEMS) : [];
                if (typeof b.keywords === 'string' && !ignore.has('keywords')) rows = rows.filter((x) => x.opportunityName.includes(b.keywords));
                if (b.onlyHasRelativeItem === true && !ignore.has('onlyHasRelativeItem')) rows = rows.filter((x) => x.hasRelativeItem);
                if (b.sortType === 'HOT_SCORE' && !cfg.unsorted) rows = [...rows].sort((x, y) => y.demandHot - x.demandHot);
                return ok(paged(rows, b));
            }
            case `POST ${PATHS.list}`: {
                // snake_case only: a camelCase key is dropped, as on the platform
                const type = b.type;
                let rows = type === 2 ? (cfg.listPot ?? LIST_POT) : type === 4 ? [] : (cfg.listCat ?? LIST_CAT);
                if (b.has_favorite === true) rows = cfg.favorites ?? [];
                if (Array.isArray(b.tags) && !ignore.has('tags')) rows = rows.filter((x) => b.tags.every((t) => x.tags.includes(t)));
                if (typeof b.keyword === 'string' && !ignore.has('keyword')) rows = rows.filter((x) => x.name.includes(b.keyword));
                if (Array.isArray(b.category_ids) && !ignore.has('category_ids')) rows = rows.filter((x) => b.category_ids.some((id) => Object.values(x.category).includes(id)));
                if (b.source === 1 && Array.isArray(b.sort_orders) && !cfg.unsorted) {
                    const f = b.sort_orders[0].field;
                    rows = [...rows].sort((x, y) => y[f] - x[f]);
                }
                const total = cfg.total ?? rows.length;
                const size = b.page_size;
                const list = rows.slice((b.page_no - 1) * size, b.page_no * size);
                const message = b.has_favorite === true && !rows.length ? '未查询到商家收藏信息' : '成功';
                return { code: 200, success: true, msg: message, data: { total, is_show: b.has_favorite === true ? rows.length > 0 : true, item_opportunity_list: list, ...(cfg.hint ? { hint: cfg.hint } : {}) } };
            }
            case `POST ${PATHS.registered}`: {
                const rows = cfg.registered ?? [];
                return ok({ total: rows.length, data_list: rows.slice((b.page_no - 1) * b.page_size, b.page_no * b.page_size) });
            }
            default: throw new Error(`unexpected request ${key}`);
        }
    };
}
const runWith = (opts, cfg) => runWithPlatform(cmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(cmd, platform, opts, cfg, check);
const sent = (h, path) => h.seen.filter((x) => x.pathname === path);
const paths = (h) => h.seen.map((x) => `${x.method} ${x.pathname}`);

test('over HTTP the list view can be refused with code -1 and no words (an unsigned request to an XYS-enforcing endpoint, 2026-10-13): the error carries the hint to use the page transport; over the page it carries none', async () => {
    const p = platform({});
    const refuse = (r) => (r.pathname === PATHS.list ? { code: -1, success: false, msg: '', data: null } : p(r));
    await assert.rejects(() => cmd.run({ view: 'list', transport: 'http' }, harness(refuse).ctx),
        (e) => e.code === 'PLATFORM_ERROR' && /answered code -1/.test(e.message) && /page transport/.test(e.hint) && /XYS/.test(e.hint));
    await assert.rejects(() => cmd.run({ view: 'list' }, harness(refuse).ctx), (e) => e.code === 'PLATFORM_ERROR' && !e.hint);
});

// ════════ the pure parts ════════

test('the trend request: the page\'s keys and their order; HOT_SEARCH sends the product path\'s LAST id, the other ranks the first two; 为你推荐 and a category are never sent together', () => {
    assert.equal(JSON.stringify(P.trendsBody({ rank: 'hot-score', recommend: true })), '{"pageNo":1,"pageSize":10,"sortType":"HOT_SCORE","isRecommend":true,"onlyHasRelativeItem":false,"categoryType":0}',
        'the page\'s first request (captured 2026-10-13), byte for byte once serialised');
    const full = P.trendsBody({ page: 3, size: 20, rank: 'demand', keyword: 'k', relatedOnly: true, categoryPath: ['OC-1', 'OC-1-1'] });
    assert.deepEqual(Object.keys(full), ['pageNo', 'pageSize', 'sortType', 'keywords', 'onlyHasRelativeItem', 'categoryType', 'categoryId1', 'categoryId2']);
    assert.deepEqual([full.sortType, full.categoryType, full.categoryId1, full.categoryId2, full.onlyHasRelativeItem], ['DEMAND', 2, 'OC-1', 'OC-1-1', true]);
    const search = P.trendsBody({ rank: 'hot-search', categoryPath: ['PC-1', 'PC-1-1'] });
    assert.deepEqual([search.sortType, search.categoryType, search.categoryId1, 'categoryId2' in search], ['HOT_SEARCH', 2, 'PC-1-1', false]);
    assert.equal('isRecommend' in P.trendsBody({ rank: 'hot-score' }), false, 'off is not sent');
    for (const bad of [{ rank: 'growth' }, { rank: 'GROWTH_RATE' }, { recommend: true, categoryPath: ['OC-1'] }, { rank: 'hot-score', categoryPath: ['a', 'b', 'c'] }, { size: 7 }, { page: 0 }, { page: 1.5 }, { categoryPath: [''] }]) {
        assert.throws(() => P.trendsBody(bad), usage, JSON.stringify(bad));
    }
    assert.equal(P.trendsBody({ rank: 'hot-search', categoryPath: ['1', '2', '3', '4', '5'] }).categoryType, 5, 'five levels of the product tree');
    assert.throws(() => P.trendsBody({ rank: 'hot-search', categoryPath: ['1', '2', '3', '4', '5', '6'] }), usage);
});

test('the hot-item request: categoryId1..5 in order, the last id again as categoryId, the page\'s four sorts only', () => {
    assert.equal(JSON.stringify(P.hotItemsBody({})), '{"pageNo":1,"pageSize":10,"sortType":"RECOMMEND","categoryType":0,"onlyHasRelativeItem":false}');
    const b = P.hotItemsBody({ page: 2, size: 30, sort: 'hot-score', keyword: '碎花', relatedOnly: true, categoryPath: ['A', 'B', 'C'] });
    assert.deepEqual(Object.keys(b), ['pageNo', 'pageSize', 'sortType', 'categoryType', 'categoryId1', 'categoryId2', 'categoryId3', 'categoryId', 'keywords', 'onlyHasRelativeItem']);
    assert.deepEqual([b.sortType, b.categoryType, b.categoryId1, b.categoryId3, b.categoryId, b.keywords], ['HOT_SCORE', 3, 'A', 'C', 'C', '碎花']);
    assert.deepEqual(['demand', 'growth-rate'].map((s) => P.hotItemsBody({ sort: s }).sortType), ['DEMAND', 'GROWTH_RATE']);
    for (const bad of [{ sort: 'NOT_A_SORT' }, { sort: 'recommended' }, { categoryPath: ['1', '2', '3', '4', '5', '6'] }, { size: 15 }]) assert.throws(() => P.hotItemsBody(bad), usage, JSON.stringify(bad));
});

test('the legacy list request is snake_case, in the page\'s order: 为你推荐 sends its two fixed sort fields, the others the field asked; favourites carry has_favorite and no tags', () => {
    const rec = P.listBody({});
    assert.equal(JSON.stringify(rec), '{"source":5,"type":5,"page_size":15,"page_no":1,"sort_orders":[{"field":"community_hot_score","sort_order":1},{"field":"supply_demand_ratio","sort_order":1}]}');
    const all = P.listBody({ source: 'all', type: 'item', sort: 'supply-demand', keyword: '外套', categoryPath: ['A', 'B'], doubleFlow: true, page: 2, size: 30 });
    assert.deepEqual(Object.keys(all), ['source', 'type', 'keyword', 'category_ids', 'tags', 'page_size', 'page_no', 'sort_orders']);
    assert.deepEqual([all.source, all.type, all.category_ids, all.tags, all.sort_orders], [1, 2, ['B'], ['KEY_CATEGORY'], [{ field: 'supply_demand_ratio', sort_order: 1 }]], 'the page sends the last id of the path');
    const fav = P.listBody({ source: 'favorite', sort: 'hot-score' });
    assert.deepEqual([fav.source, fav.has_favorite, 'tags' in fav], [3, true, false]);
    assert.deepEqual(P.listBody({ source: 'all', onlyCanRelate: true }).only_can_relate, true);
    assert.equal('camelCase', Object.keys(rec).every((k) => !/[A-Z]/.test(k)) ? 'camelCase' : 'snake', 'no key of the request has a capital letter');
    for (const bad of [{ type: 'brand' }, { source: 'mine' }, { source: 'all', sort: 'newest' }, { source: 'all', type: 'item', sort: 'growth-rate' }, { source: 'favorite', doubleFlow: true },
        { type: 'item', onlyCanRelate: true }, { source: 'favorite', onlyCanRelate: true }, { size: 20 }, { page: 0 }]) {
        assert.throws(() => P.listBody(bad), usage, JSON.stringify(bad));
    }
    assert.equal(P.listBody({ source: 'all', type: 'category', sort: 'growth-rate' }).sort_orders[0].field, 'gmv_growth_rate', '成交增速最快 is the 机会类目 tab\'s');
});

test('the 我的报名 request: snake_case; the incentive state, the to-improve task and the expire-soon switch only under their own status, as the page', () => {
    assert.equal(JSON.stringify(P.registeredBody({})), '{"search_type":"ALL","only_expire_soon":false,"page_size":10,"page_no":1}');
    const b = P.registeredBody({ status: 'to-improve', item: '裙', opportunity: 'op-1', categoryPath: ['A', 'B'], toImprove: 'stock', expireSoon: true });
    assert.deepEqual(Object.keys(b), ['search_type', 'item_name', 'opportunity_ids', 'category_ids', 'only_expire_soon', 'page_size', 'page_no', 'to_improve_task_type']);
    assert.deepEqual([b.search_type, b.opportunity_ids, b.category_ids, b.only_expire_soon, b.to_improve_task_type], ['TO_IMPROVE', ['op-1'], ['B'], true, 'STOCK']);
    assert.equal('to_improve_task_type' in P.registeredBody({ status: 'to-improve', toImprove: 'all' }), false, 'ALL is the page\'s "no filter"');
    assert.equal(P.registeredBody({ status: 'improved', incentive: 'out-of-limit' }).traffic_weighting_state, 'OUT_OF_LIMIT');
    for (const bad of [{ status: 'done' }, { incentive: 'wait' }, { status: 'improved', incentive: 'expired' }, { toImprove: 'stock' }, { expireSoon: true }, { status: 'improved', toImprove: 'stock' },
        { status: 'to-improve', toImprove: 'everything' }, { size: 20 }, { page: 0 }]) {
        assert.throws(() => P.registeredBody(bad), usage, JSON.stringify(bad));
    }
});

test('the category tree request: the roots, or the children of a node (its level + 1, with the parent), the product tree', () => {
    assert.equal(JSON.stringify(P.productCategoryBody()), '{"level":1,"categoryBizTypes":[1]}', 'as captured');
    assert.equal(JSON.stringify(P.productCategoryBody({ parentId: 'PC-1', parentLevel: 1 })), '{"level":2,"parentCategoryId":"PC-1","categoryBizTypes":[1]}');
    assert.equal(P.productCategoryBody({ parentId: 'X', parentLevel: 3 }).level, 4);
    for (const bad of [{ parentId: 'X' }, { parentId: 'X', parentLevel: 0 }, { parentId: '', parentLevel: 1 }]) assert.throws(() => P.productCategoryBody(bad), usage);
});

test('the overview: the figures with the page\'s labels and units; only what the page prints is required; an absent one is null, not 0; unknown fields are listed', () => {
    const o = P.readOverview(OVERVIEW);
    assert.equal(o.cards.length, 14);
    const by = Object.fromEntries(o.cards.map((c) => [c.key, c]));
    assert.deepEqual([by.register_item_count.label, by.register_item_count.unit, by.dgmv_total.unit, by.ratio.unit, by.rewarded_pv.unit], ['已报名商品', '商品数', '元', '比率（1 = 100%）', '流量（PV）']);
    assert.match(by.dgmv_total.definition, /近180天内支付订单的总金额/);
    assert.match(by.ratio.definition, /支付件数\/商品浏览量/);
    assert.equal(by.dgmv_total.value, 0, 'a zero the platform stated');
    const partial = structuredClone(OVERVIEW);
    delete partial.data.improved_to_get_pv;
    delete partial.data.to_improve_note_item_count;
    const p = P.readOverview(partial);
    const gone = p.cards.find((c) => c.key === 'improved_to_get_pv');
    assert.deepEqual([gone.value, gone.absent], [null, true]);
    partial.data.brand_new_figure = 7;
    partial.data.odd = 'x';
    assert.deepEqual(P.readOverview(partial).extraFields, [{ key: 'brand_new_figure', value: 7 }, { key: 'odd', value: null }]);
    for (const k of ['register_item_count', 'to_improve_item_count', 'dgmv_total', 'ratio', 'rewarded_pv']) {
        const x = structuredClone(OVERVIEW);
        delete x.data[k];
        assert.throws(() => P.readOverview(x), mismatch, `${k} is a figure of the page: a missing one is not zero`);
    }
    for (const bad of [null, {}, { data: null }, { data: { ...OVERVIEW.data, ratio: '0.5' } }, { data: { ...OVERVIEW.data, dgmv_total: null } }, { data: { ...OVERVIEW.data, favorite_count: 'many' } }]) {
        assert.throws(() => P.readOverview(bad), mismatch, JSON.stringify(bad)?.slice(0, 60));
    }
});

test('the gray flags: the page\'s own derivation of the version, the tabs and the ranks (the account\'s real case: new version, only HOT_SEARCH shown)', () => {
    const g = P.readNewGray(NEW_GRAY);
    assert.deepEqual([g.page.version, g.page.tabs, g.page.trendRanks, g.page.defaultRank, g.page.defaultRecommend], ['new', { trends: true, hotItems: true }, ['HOT_SEARCH'], 'HOT_SEARCH', true]);
    assert.deepEqual([g.visibleTrendRanks, g.rankOrder.length, g.fullOpenNewOpportunity, g.hit], [['HOT_SEARCH'], 4, true, false]);
    // `hit` too: nothing is hidden, the platform's order first, then the page's own order for what it did not rank
    const hit = P.readNewGray({ ...NEW_GRAY, hit: true });
    assert.deepEqual([hit.page.trendRanks, hit.page.defaultRank], [['HOT_SEARCH', 'DEMAND', 'HOT_SCORE'], 'HOT_SEARCH']);
    const partlyOrdered = P.readNewGray({ ...NEW_GRAY, hit: true, rankOrder: ['DEMAND'] });
    assert.deepEqual(partlyOrdered.page.trendRanks, ['DEMAND', 'HOT_SCORE', 'HOT_SEARCH'], 'ranked first, the rest in the page\'s order: HOT_SCORE, DEMAND, HOT_SEARCH');
    // fully open, not hit, no visible rank: the 热门趋势 tab is off
    const off = P.readNewGray({ ...NEW_GRAY, visibleRankOrder: { HOT_TREND: [] } });
    assert.deepEqual([off.page.tabs, off.page.trendRanks, off.page.defaultRank], [{ trends: false, hotItems: true }, null, null]);
    assert.deepEqual(P.readNewGray({ ...NEW_GRAY, visibleRankOrder: undefined }).page.tabs.trends, false);
    // not fully open: the new version only with `hit` and a tab that is not disabled
    assert.equal(P.readNewGray({ ...NEW_GRAY, fullOpenNewOpportunity: false }).page.version, 'old');
    const open = P.readNewGray({ ...NEW_GRAY, fullOpenNewOpportunity: false, hit: true, disabledOpportunityTypes: ['hotItem'] });
    assert.deepEqual([open.page.version, open.page.tabs, open.page.trendRanks.length], ['new', { trends: true, hotItems: false }, 3]);
    assert.equal(P.readNewGray({ ...NEW_GRAY, fullOpenNewOpportunity: false, hit: true, disabledOpportunityTypes: ['hotTrend', 'hotItem'] }).page.version, 'old');
    for (const bad of [null, { ...NEW_GRAY, hit: 'no' }, { ...NEW_GRAY, rankOrder: 'HOT_SEARCH' }, { ...NEW_GRAY, defaultRecommendEnabled: 1 }, { ...NEW_GRAY, visibleRankOrder: { HOT_TREND: 'HOT_SEARCH' } },
        { ...NEW_GRAY, disabledOpportunityTypes: 'hotItem' }, { ...NEW_GRAY, fullOpenNewOpportunity: undefined }]) {
        assert.throws(() => P.readNewGray(bad), mismatch, JSON.stringify(bad)?.slice(0, 70));
    }
    assert.deepEqual(P.readHitGray({ hit: false }), { hit: false });
    assert.throws(() => P.readHitGray({}), mismatch);
    assert.deepEqual(P.readRelativeItem({ hasHotTrendRelativeItem: true, hasHotItemRelativeItem: false }), { trends: true, hotItems: false });
    assert.throws(() => P.readRelativeItem({ hasHotTrendRelativeItem: true }), mismatch);
});

test('the banner config: names, windows and themes come back; pictures, links and the long texts are named with their size, not returned', () => {
    const c = P.readActivityConfig(ACTIVITY);
    assert.deepEqual([c.activity.name, c.activity.type, c.activity.entryVisible, c.activity.inProgress, c.activity.window, c.activity.inspire], ['示例榜单竞赛', '2026_AUTUMN', true, false, { start: '2026-08-30', end: '2026-10-13' }, 2]);
    assert.equal(c.activity.periodCountDown, 1173372531);
    assert.deepEqual(c.themes, [{ opportunityId: 'theme-1', name: '主题一', tabName: '主题一', itemInventory: 5 }]);
    assert.deepEqual([c.reward.shown, c.reward.window, c.reward.periods.length, c.reward.tiers], [false, { start: '2026.09.15', end: '2026.09.28' }, 1, [{ key: '101', rank: '前三名', title: '一等奖' }]]);
    assert.equal(c.reward.periods[0].receiveEnd, '2026-10-12 23:59:59');
    const text = JSON.stringify(c);
    for (const hidden of ['bg.png', 'banner.png', 'guide', 'RULE-TEXT-LONG', 'RECEIVE-TEXT', 'GIVE-OUT-TEXT', 'p.example']) assert.equal(text.includes(hidden), false, hidden);
    assert.deepEqual(c.withheld.map((w) => w.field).sort(), ['activity.bannerImage', 'activity.noteGuideLink', 'activity.themeBackground', 'reward', 'rules']);
    assert.equal(c.withheld.find((w) => w.field === 'activity.bannerImage').chars, 'https://p.example/banner.png'.length);
    for (const bad of [null, { ...ACTIVITY, activity: null }, { ...ACTIVITY, themeList: undefined }, { ...ACTIVITY, themeList: [{ opportunityId: 'x' }] }, { ...ACTIVITY, activity: { ...ACTIVITY.activity, inProgress: 'no' } },
        { ...ACTIVITY, rewardPeriodList: 'p' }, { ...ACTIVITY, rewardRange: 5 }]) {
        assert.throws(() => P.readActivityConfig(bad), mismatch, JSON.stringify(bad)?.slice(0, 60));
    }
});

test('the category answers: level 1 of the 机会类目 with the level 2 it lists (absent = not stated, not none); the product tree rows with the level asked; an id not among the options is NOT_FOUND', () => {
    const c = P.readOpportunityCategories({ category: [...OPP_CATEGORIES, { category1: { categoryId: 'OC-3', categoryName: '类目丙' } }] });
    assert.deepEqual(c.map((x) => [x.id, x.children?.length ?? null]), [['OC-1', 1], ['OC-2', 1], ['OC-3', null]]);
    assert.deepEqual(c[0].children, [{ id: 'OC-1-1', name: '子类目甲一' }]);
    for (const bad of [null, {}, { category: 'x' }, { category: [{}] }, { category: [{ category1: { categoryId: 'a' } }] }, { category: [{ category1: { categoryId: 'a', categoryName: 'b' }, category2: 'x' }] },
        { category: [{ category1: { categoryId: 'a', categoryName: 'b' }, category2: [{ categoryId: 'c' }] }] }]) {
        assert.throws(() => P.readOpportunityCategories(bad), mismatch, JSON.stringify(bad)?.slice(0, 60));
    }
    const rows = P.readProductCategories({ categories: TREE[''] }, { level: 1 });
    assert.deepEqual(rows.map((x) => [x.id, x.level, x.parentId, x.isLeaf]), [['PC-1', 1, null, false], ['PC-2', 1, null, true]]);
    for (const bad of [null, {}, { categories: [{ id: 'a', name: 'b', level: 2, isLeaf: false }] }, { categories: [{ id: 'a', name: 'b', level: 1 }] }, { categories: [{ name: 'b', level: 1, isLeaf: true }] }]) {
        assert.throws(() => P.readProductCategories(bad, { level: 1 }), mismatch, JSON.stringify(bad)?.slice(0, 60));
    }
    assert.deepEqual(P.readProductCategories({ categories: [] }, { level: 4 }), [], 'present and empty is a real answer');
    assert.equal(P.pickCategory(rows, 'PC-2', { level: 1, tree: 'product' }).id, 'PC-2');
    assert.throws(() => P.pickCategory(rows, 'nope', { level: 1, tree: 'product' }), (e) => e.code === 'NOT_FOUND' && /2 商品类目 option\(s\) of level 1/.test(e.message));
    assert.throws(() => P.pickCategory(rows, 'nope', { level: 1, tree: 'opportunity' }), (e) => e.code === 'NOT_FOUND' && /机会类目/.test(e.message));
});

test('opportunityType is JSON text of a list of names (or a list); anything else is a changed answer', () => {
    assert.deepEqual(P.opportunityTypes('["HOT_TREND_SECOND_CATE"]', 'x'), ['HOT_TREND_SECOND_CATE']);
    assert.deepEqual(P.opportunityTypes(['A', 'B'], 'x'), ['A', 'B']);
    for (const bad of ['HOT_ITEM', '{"a":1}', '[1]', 5, null, '[""]']) assert.throws(() => P.opportunityTypes(bad, 'x'), mismatch, String(bad));
});

test('a trend page: the row\'s own fields are read, every reference note / item is withheld (named), --raw keeps the row; the echo of the page and size is checked', () => {
    const data = { dataList: [trend(1), trend(2, { demandHotRate: 0.25, featureName: undefined, featureType: undefined })], total: 7, pageNo: 2, pageSize: 10 };
    const r = P.readTrends(data, { page: 2, size: 10 });
    assert.equal(r.total, 7);
    const a = r.rows[0];
    assert.deepEqual([a.opportunityId, a.name, a.types, a.supplyAndDemandGap, a.gapLabel, a.demandHot, a.gmvGrowthRate, a.hasRelativeItem, a.relativeItemCount, a.relativeNoteCount, a.feature],
        ['hot_trend_t1', '趋势词1', ['HOT_TREND_FIRST_CATE'], 'SUPER_SCARCE', '超级紧缺', 9900, 0.1, true, 1, 1, { type: 'selling_points', name: '特征1' }]);
    assert.deepEqual([r.rows[1].demandHotRate, r.rows[1].feature], [0.25, null]);
    assert.deepEqual(r.withheld, ['redHotItemImage', 'redHotItemItemId', 'redHotItemSales', 'redHotItemSkuId', 'redHotItemTitle', 'redHotItemUrl', 'redHotNoteImage', 'redHotNoteLikeCount', 'redHotNoteTitle', 'redHotNoteUrl']);
    assert.deepEqual(r.unknownFields, []);
    assert.equal(JSON.stringify(r.rows).includes('THIRD-'), false);
    const raw = P.readTrends(data, { page: 2, size: 10, raw: true });
    assert.equal(raw.rows[0].raw.redHotNoteTitle, 'THIRD-NOTE-TITLE-1');
    assert.deepEqual(raw.withheld, []);
    // an unknown field is withheld and reported as unknown (so a new field does not slip out unseen)
    const odd = P.readTrends({ ...data, dataList: [{ ...trend(1), brandNewField: 'x' }] }, { page: 2, size: 10 });
    assert.deepEqual([odd.unknownFields, odd.withheld.includes('brandNewField')], [['brandNewField'], true]);
    // an absent growth rate is null with a problem, an unknown gap tag is kept with a problem
    const lacking = P.readTrends({ ...data, dataList: [trend(1, { gmvGrowthRate: undefined, supplyAndDemandGap: 'TIGHT' })] }, { page: 2, size: 10 });
    assert.deepEqual([lacking.rows[0].gmvGrowthRate, lacking.rows[0].gapLabel, lacking.rows[0].supplyAndDemandGap], [null, null, 'TIGHT']);
    assert.equal(lacking.problems.length, 2);
    assert.match(lacking.problems.join('\n'), /supplyAndDemandGap "TIGHT"/);
    assert.match(lacking.problems.join('\n'), /gmvGrowthRate is absent/);
    const bad = (over, patch = {}) => ({ ...data, ...patch, dataList: [{ ...trend(1), ...over }] });
    for (const x of [null, { ...data, dataList: undefined }, { ...data, total: undefined }, { ...data, total: -1 }, { ...data, total: '7' }, { ...data, pageNo: 3 }, { ...data, pageSize: 20 }, bad({ opportunityId: undefined }),
        bad({ opportunityName: 5 }), bad({ demandHot: '10' }), bad({ demandHot: -1 }), bad({ hasRelativeItem: 'yes' }), bad({ opportunityType: 'HOT' }), { ...data, dataList: [null] }]) {
        assert.throws(() => P.readTrends(x, { page: 2, size: 10 }), mismatch, JSON.stringify(x)?.slice(0, 80));
    }
    assert.deepEqual(P.readTrends({ dataList: [], total: 0, pageNo: 1, pageSize: 10 }, { page: 1, size: 10 }).rows, [], 'present and empty is a real answer');
});

test('a hot-item page: only the opportunity\'s numbers and id are read; the title, the reference item\'s name, ids, link and picture are withheld (kept apart for the keyword check)', () => {
    const data = { dataList: ITEMS.slice(0, 2), total: 15396, pageNo: 1, pageSize: 10 };
    const r = P.readHotItems(data, { page: 1, size: 10 });
    assert.deepEqual(r.rows[0], {
        opportunityId: 'hot_item_i1', types: ['HOT_ITEM'], supplyAndDemandGap: 'SUPER_SCARCE', gapLabel: '超级紧缺', demandHot: 8900, demandHotRate: null, gmvGrowthRate: 0.5, hasRelativeItem: false, recommendTag: 1,
    });
    assert.deepEqual(r.withheld, ['itemId', 'itemName', 'itemUrl', 'mainImage', 'opportunityName', 'skuId']);
    assert.equal(JSON.stringify(r.rows).includes('THIRD-'), false);
    assert.deepEqual(r.hidden[0], { name: 'THIRD-TITLE-1 碎花连衣裙', key: 'hot_item_i1-THIRD-ITEM-1-THIRD-SKU-1' });
    assert.equal(P.readHotItems(data, { page: 1, size: 10, raw: true }).rows[0].raw.itemName, 'THIRD-ITEMNAME-1');
    for (const x of [{ ...data, dataList: [{ ...ITEMS[0], opportunityName: undefined }] }, { ...data, dataList: [{ ...ITEMS[0], demandHot: null }] }, { ...data, dataList: [{ ...ITEMS[0], hasRelativeItem: null }] },
        { ...data, dataList: [{ ...ITEMS[0], opportunityId: '' }] }, { ...data, pageNo: 2 }]) {
        assert.throws(() => P.readHotItems(x, { page: 1, size: 10 }), mismatch, JSON.stringify(x)?.slice(0, 80));
    }
});

test('a legacy list page: the 机会类目 name is the category\'s own label, every other type\'s name, brand and pictures are withheld; hint / is_show / total are checked', () => {
    const data = { item_opportunity_list: LIST_CAT.slice(0, 2), total: 379, is_show: true };
    const c = P.readList(data, { type: 'category' });
    assert.deepEqual([c.rows[0].name, c.rows[0].opportunityId, c.rows[0].types, c.rows[0].tagNames, c.rows[0].communityHotScore, c.rows[0].categoryName], ['类目1(一级类目)', 'cat-op-1', [5], [null, '双倍流量'], 1999000, '类目1']);
    assert.deepEqual([c.total, c.show, c.hint, c.withheld], [379, true, null, ['brand_id', 'brand_name', 'image', 'images']]);
    assert.equal(JSON.stringify(c.rows).includes('THIRD-'), false);
    assert.equal(c.hidden[0].brand, 'THIRD-BRAND');
    const p = P.readList({ ...data, item_opportunity_list: LIST_POT }, { type: 'item' });
    assert.equal('name' in p.rows[0], false, 'a third party\'s title is not the category label');
    assert.deepEqual(p.withheld, ['brand_id', 'brand_name', 'image', 'images', 'name']);
    assert.deepEqual([p.rows[0].gender, p.rows[0].age, p.rows[0].recommendPrice, p.rows[0].updateTime], ['FEMALE', null, { min: 1000, max: 2000 }, '2026-10-12 15:22:55']);
    assert.equal(P.readList({ ...data, hint: 'REC_WITH_NO_PUB' }, { type: 'category' }).hintText.includes('店铺暂未发品'), true);
    assert.equal(P.readList({ ...data, hint: 'SOMETHING_NEW' }, { type: 'category' }).hintText, null);
    assert.equal(P.readList(data, { type: 'category', raw: true }).rows[0].raw.brand_name, 'THIRD-BRAND');
    const withFields = P.readList({ ...data, item_opportunity_list: [{ ...LIST_CAT[0], brand_new: 1 }] }, { type: 'category' });
    assert.deepEqual(withFields.withheld, ['brand_id', 'brand_name', 'brand_new', 'image', 'images']);
    const row = (o) => ({ ...data, item_opportunity_list: [{ ...LIST_CAT[0], ...o }] });
    for (const x of [null, { ...data, total: 'x' }, { ...data, item_opportunity_list: undefined }, { ...data, is_show: 'yes' }, { ...data, hint: 5 }, row({ opportunity_id: '' }), row({ name: 5 }), row({ community_hot_score: '1' }),
        row({ tags: 'HOT' }), row({ is_favorite: 'no' }), row({ type: 5 }), row({ type: ['5'] })]) {
        assert.throws(() => P.readList(x, { type: 'category' }), mismatch, JSON.stringify(x)?.slice(0, 80));
    }
    assert.deepEqual(P.readList({ item_opportunity_list: [], total: 0, is_show: false }, { type: 'item' }).rows, []);
});

test('an unnumbered ratio is a problem, not a throw: a figure of the row that is present and not a number is named', () => {
    const r = P.readList({ item_opportunity_list: [{ ...LIST_CAT[0], gmv_growth_rate: 'fast' }], total: 1 }, { type: 'category' });
    assert.equal(r.rows[0].gmvGrowthRate, null);
    assert.match(r.problems.join('\n'), /gmv_growth_rate "fast" is not a number/);
});

test('我的报名: the rows are named (field names), not read; the platform\'s list and total are checked; --raw returns them', () => {
    const r = P.readRegistered({ total: 0, data_list: [] }, {});
    assert.deepEqual([r.total, r.read, r.fieldNames, r.rows], [0, 0, [], null]);
    const some = P.readRegistered({ total: 2, data_list: [{ item_id: 'a', zeta: 1 }, { item_id: 'b', alpha: 2 }] }, {});
    assert.deepEqual([some.read, some.fieldNames, some.rows], [2, ['alpha', 'item_id', 'zeta'], null]);
    assert.equal(P.readRegistered({ total: 1, data_list: [{ item_id: 'a' }] }, { raw: true }).rows[0].item_id, 'a');
    for (const bad of [null, { total: 0 }, { data_list: [] }, { total: -1, data_list: [] }, { total: 0, data_list: 'x' }]) assert.throws(() => P.readRegistered(bad, {}), mismatch, JSON.stringify(bad));
});

test('descendingOrder: fewer than two numbers show no order (not "sorted"); a rise is a break at the row where it happens; ties are fine', () => {
    assert.deepEqual(P.descendingOrder([]), { checked: 0, sorted: null, unverified: 'no row with a number in that column' });
    assert.deepEqual(P.descendingOrder([5]), { checked: 1, sorted: null, unverified: 'one row: no order to see' });
    assert.deepEqual(P.descendingOrder([null, 5, undefined]), { checked: 1, sorted: null, unverified: 'one row: no order to see' });
    assert.deepEqual(P.descendingOrder([9, 9, 3, 3, 1]), { checked: 5, sorted: true });
    assert.deepEqual(P.descendingOrder([9, 3, 4, 1]), { checked: 4, sorted: false, firstBreak: 2 });
    assert.deepEqual(P.descendingOrder([1, 2]), { checked: 2, sorted: false, firstBreak: 1 });
});

test('impliedOnlineItems: the page\'s definition is 社区热度 / 在线商品数, so the quotient is a whole number of items', () => {
    assert.equal(P.impliedOnlineItems({ communityHotScore: 1170407, supplyDemandRatio: 585203.5 }), 2);
    assert.equal(P.impliedOnlineItems({ communityHotScore: 1142011, supplyDemandRatio: 1142011 }), 1);
    assert.equal(P.impliedOnlineItems({ communityHotScore: 1000000, supplyDemandRatio: 333333.33 }), 3, 'a rounded ratio still divides to three items');
    assert.equal(P.impliedOnlineItems({ communityHotScore: 1000, supplyDemandRatio: 300 }), false);
    assert.equal(P.impliedOnlineItems({ communityHotScore: 100, supplyDemandRatio: 400 }), false, 'less than one item');
    assert.equal(P.impliedOnlineItems({ communityHotScore: 100, supplyDemandRatio: 0 }), null);
    assert.equal(P.impliedOnlineItems({ communityHotScore: 100 }), null);
});

// ════════ the command ════════

test('overview: five reads, in the page\'s forms; the version, the figures with their definitions, the same-item check and the banner', async () => {
    const { h, r, out } = await runWith({}, {});
    assert.deepEqual(paths(h), [`GET ${PATHS.hitgray}`, `POST ${PATHS.newHitgray}`, `POST ${PATHS.relativeItem}`, `POST ${PATHS.activityConfig}`, `GET ${PATHS.overview}`]);
    for (const s of h.seen.filter((x) => x.method === 'POST')) assert.equal(s.rawBody, '{}', `${s.pathname}: the page posts an empty object`);
    assert.equal(h.seen.every((x) => x.headers.cookie !== undefined), true);
    assert.deepEqual([r.view, out.sensitive, r.complete, r.problems], ['overview', false, true, []]);
    assert.deepEqual([r.overview.page.version, r.overview.page.trendRanks, r.overview.gray.legacyHit, r.overview.gray.fullOpenNewOpportunity, r.overview.hasSameItem], ['new', ['HOT_SEARCH'], false, true, { trends: true, hotItems: false }]);
    assert.equal(r.overview.figures.length, 14);
    assert.equal(r.overview.figures.find((f) => f.key === 'dgmv_total').unit, '元');
    assert.equal(r.overview.rankCompete.activity.name, '示例榜单竞赛');
    assert.equal('trends' in r, false);
    assert.match(r.units.money, /¥ prefix/);
    const text = JSON.stringify(r);
    for (const hidden of ['banner.png', 'RULE-TEXT-LONG']) assert.equal(text.includes(hidden), false);
});

test('trends (default): the page\'s first request; 为你推荐 rows; the other shops\' notes and items are withheld; the order of a recommended list is said to be unverifiable', async () => {
    const { h, r, out } = await runWith({ view: 'trends' }, {});
    assert.deepEqual(paths(h), [`POST ${PATHS.trends}`], 'no category: nothing else is read');
    assert.equal(h.seen[0].rawBody, '{"pageNo":1,"pageSize":10,"sortType":"HOT_SCORE","isRecommend":true,"onlyHasRelativeItem":false,"categoryType":0}');
    const t = r.trends;
    assert.deepEqual([t.rank.sortType, t.recommend, t.total, t.read, t.complete, t.rows.length, out.sensitive], ['HOT_SCORE', true, 3, 3, true, 3, false]);
    assert.equal(t.rows[0].opportunityId, 'hot_trend_t6');
    assert.deepEqual(t.withheld.slice(0, 2), ['redHotItemImage', 'redHotItemItemId']);
    assert.equal(JSON.stringify(r).includes('THIRD-'), false);
    const byName = Object.fromEntries(t.filtersChecked.map((f) => [f.filter, f]));
    assert.deepEqual([byName.recommend.verdict, byName.rank.verdict, byName.rank.order.sorted, byName.rank.order.unverified.includes('为你推荐')], ['unverified', 'unverified', null, true]);
    assert.deepEqual(t.summary, { gap: { SUPER_SCARCE: 3 }, withRelatedItem: 3, demandHot: { min: 50, max: 80 }, kinds: { HOT_TREND_SECOND_CATE: 3 } });
    assert.equal(r.complete, true);
});

test('trends with a category: the options are read first (the 机会类目 level 1, then level 2), 为你推荐 goes off, and a market-wide HOT_SCORE is held to descending demandHot', async () => {
    const { h, r } = await runWith({ view: 'trends', category: 'OC-1,OC-1-1' }, {});
    assert.deepEqual(paths(h), [`POST ${PATHS.categories}`, `POST ${PATHS.productCategories}`, `POST ${PATHS.trends}`]);
    assert.equal(h.seen[1].rawBody, '{"level":2,"parentCategoryId":"OC-1","categoryBizTypes":[1]}');
    assert.equal(h.seen[2].rawBody, '{"pageNo":1,"pageSize":10,"sortType":"HOT_SCORE","onlyHasRelativeItem":false,"categoryType":2,"categoryId1":"OC-1","categoryId2":"OC-1-1"}');
    assert.equal(r.trends.recommend, false);
    assert.deepEqual(r.trends.category, { tree: 'opportunity', path: [{ id: 'OC-1', name: '类目甲', level: 1, isLeaf: false }, { id: 'OC-1-1', name: '名称-OC-1-1', level: 2, isLeaf: true }] });
    const f = Object.fromEntries(r.trends.filtersChecked.map((x) => [x.filter, x]));
    assert.deepEqual([f.rank.verdict, f.rank.order, f.category.verdict, f.recommend.verdict],
        ['verified', { field: 'demandHot', dir: 'desc', checked: 5, sorted: true }, 'unverified', 'unverified']);
    assert.deepEqual(r.trends.rows.map((x) => x.demandHot), [9900, 9800, 9700, 9600, 9500]);
    assert.equal(r.complete, true);
    // the platform did not sort a market-wide HOT_SCORE: a problem, the result is not complete, and it says where
    const unsorted = await runWith({ view: 'trends', category: 'OC-1' }, { unsorted: true, market: [trend(3), trend(1), trend(2)] });
    assert.deepEqual([unsorted.r.trends.filtersChecked.find((x) => x.filter === 'rank').verdict, unsorted.r.complete], ['violated', false]);
    assert.match(unsorted.r.problems.join('\n'), /not in descending order of demandHot \(row 1 is above row 0\)/);
});

test('trends: --rank demand has no row field that shows its order; --rank hot-search takes the product tree (the last id is sent); a category in the options only', async () => {
    const d = await runWith({ view: 'trends', rank: 'demand', category: 'OC-2', recommend: 'off' }, {});
    assert.deepEqual(d.r.trends.filtersChecked.find((x) => x.filter === 'rank').order, { field: null, dir: 'desc', checked: 0, sorted: null, unverified: 'no row field shows the order of 供需缺口榜' });
    assert.equal(d.h.seen.at(-1).body.sortType, 'DEMAND');
    const s = await runWith({ view: 'trends', rank: 'hot-search', category: 'PC-1,PC-1-1' }, {});
    assert.deepEqual(paths(s.h), [`POST ${PATHS.productCategories}`, `POST ${PATHS.productCategories}`, `POST ${PATHS.trends}`]);
    assert.deepEqual(s.h.seen.slice(0, 2).map((x) => x.body), [{ level: 1, categoryBizTypes: [1] }, { level: 2, parentCategoryId: 'PC-1', categoryBizTypes: [1] }]);
    const body = s.h.seen[2].body;
    assert.deepEqual([body.sortType, body.categoryType, body.categoryId1, 'categoryId2' in body, 'isRecommend' in body], ['HOT_SEARCH', 2, 'PC-1-1', false, false]);
    assert.equal(s.r.trends.category.tree, 'product');
    assert.equal(s.r.trends.filtersChecked.find((x) => x.filter === 'rank').verdict, 'verified');
    assert.deepEqual(s.r.trends.rows.map((x) => x.types), [['HOT_TREND_SEARCH_WORD'], ['HOT_TREND_SEARCH_WORD'], ['HOT_TREND_SEARCH_WORD'], ['HOT_TREND_SEARCH_WORD']]);
});

test('a category that is not among the options is NOT_FOUND and the list is never asked', async () => {
    const a = await failsWith({ view: 'trends', category: 'OC-9' }, {}, (e) => e.code === 'NOT_FOUND' && /OC-9/.test(e.message));
    assert.deepEqual(paths(a), [`POST ${PATHS.categories}`]);
    const b = await failsWith({ view: 'trends', category: 'OC-1,OC-2-1' }, {}, (e) => e.code === 'NOT_FOUND');
    assert.deepEqual(paths(b), [`POST ${PATHS.categories}`, `POST ${PATHS.productCategories}`]);
    const c = await failsWith({ view: 'hot-items', category: 'PC-1,PC-9' }, {}, (e) => e.code === 'NOT_FOUND' && /level 2/.test(e.message));
    assert.equal(c.seen.some((x) => x.pathname === PATHS.hotItems), false);
    const d = await failsWith({ view: 'list', category: 'PC-7' }, {}, (e) => e.code === 'NOT_FOUND');
    assert.equal(d.seen.some((x) => x.pathname === PATHS.list), false);
    const e = await failsWith({ view: 'registered', category: 'PC-7' }, {}, (err) => err.code === 'NOT_FOUND');
    assert.equal(e.seen.some((x) => x.pathname === PATHS.registered), false);
});

test('trends --keyword and --only-related are held to the rows; a platform that ignores them is caught (only-related) or says so (keyword)', async () => {
    const k = await runWith({ view: 'trends', category: 'OC-1', keyword: '复古' }, {});
    assert.equal(k.h.seen.at(-1).body.keywords, '复古');
    assert.deepEqual(k.r.trends.rows.map((x) => x.name), ['复古风4']);
    const fk = k.r.trends.filtersChecked.find((x) => x.filter === 'keyword');
    assert.deepEqual([fk.verdict, fk.rows_checked, fk.rows_unverifiable], ['partial', 1, 0], 'every row matched, but the platform\'s matching rules are only partly visible: partial, never verified');
    // the platform ignored the keyword: rows that do not contain it are unchecked, none of them is called checked
    const ignored = await runWith({ view: 'trends', category: 'OC-1', keyword: '复古' }, { ignore: ['keywords'] });
    const fi = ignored.r.trends.filtersChecked.find((x) => x.filter === 'keyword');
    assert.deepEqual([fi.verdict, fi.rows_checked, fi.rows_unverifiable, ignored.r.trends.rows.length], ['partial', 1, 4, 5]);
    assert.match(fi.unverifiable[0].detail, /neither the trend word nor the feature word/);
    // the keyword may be in the feature word
    const byFeature = await runWith({ view: 'trends', category: 'OC-1', keyword: '特征2' }, {});
    assert.deepEqual([byFeature.r.trends.rows.map((x) => x.name), byFeature.r.trends.filtersChecked.find((x) => x.filter === 'keyword').verdict], [['趋势词2'], 'partial']);
    const rel = await runWith({ view: 'trends', category: 'OC-1', 'only-related': true }, {});
    assert.equal(rel.h.seen.at(-1).body.onlyHasRelativeItem, true);
    assert.deepEqual([rel.r.trends.rows.length, rel.r.trends.filtersChecked.find((x) => x.filter === 'only-related').verdict], [4, 'verified']);
    await failsWith({ view: 'trends', category: 'OC-1', 'only-related': true }, { ignore: ['onlyHasRelativeItem'] }, (e) => mismatch(e) && /did not apply that filter/.test(e.message));
});

test('trends paging: pageNo counts up, the total bounds the read, complete only when every row was read; the platform answering another page is refused', async () => {
    const many = Array.from({ length: 25 }, (_, i) => trend(i + 1, { demandHot: 100000 - i }));
    const two = await runWith({ view: 'trends', category: 'OC-1', pages: '2' }, { market: many });
    assert.deepEqual(sent(two.h, PATHS.trends).map((x) => [x.body.pageNo, x.body.pageSize]), [[1, 10], [2, 10]]);
    assert.deepEqual([two.r.trends.total, two.r.trends.read, two.r.trends.complete, two.r.complete], [25, 20, false, false]);
    const all = await runWith({ view: 'trends', category: 'OC-1', all: true, 'page-size': '20' }, { market: many });
    assert.deepEqual([sent(all.h, PATHS.trends).length, all.r.trends.read, all.r.trends.complete, all.r.complete], [2, 25, true, true]);
    assert.ok(all.h.notes.every((n) => !/INCOMPLETE/.test(n)));
    assert.ok(two.h.notes.some((n) => /\[INCOMPLETE\] 热门趋势: read 20 of 25/.test(n)));
    await failsWith({ view: 'trends', category: 'OC-1' }, { echoPage: 2 }, (e) => mismatch(e) && /answered page 2 for page 1/.test(e.message));
    // the platform drops its total: a changed answer, not an unbounded listing
    await failsWith({ view: 'trends', category: 'OC-1' }, { market: [trend(1)], total: 'x' }, mismatch);
});

test('hot items: the page\'s request, the title kept out of the output but used for the keyword check; an ignored only-related is caught; the order of 求购热度 is held', async () => {
    const d = await runWith({ view: 'hot-items' }, {});
    assert.equal(d.h.seen[0].rawBody, '{"pageNo":1,"pageSize":10,"sortType":"RECOMMEND","categoryType":0,"onlyHasRelativeItem":false}');
    assert.deepEqual([d.r.hotItems.total, d.r.hotItems.rows.length, d.r.hotItems.sort.sortType, d.out.sensitive], [4, 4, 'RECOMMEND', false]);
    assert.equal(JSON.stringify(d.r).includes('THIRD-'), false);
    assert.deepEqual(d.r.hotItems.withheld, ['itemId', 'itemName', 'itemUrl', 'mainImage', 'opportunityName', 'skuId']);
    assert.equal(d.r.hotItems.filtersChecked.find((x) => x.filter === 'sort').verdict, 'unverified');
    const k = await runWith({ view: 'hot-items', category: 'PC-1,PC-1-1', sort: 'hot-score', keyword: '碎花' }, {});
    assert.deepEqual(paths(k.h), [`POST ${PATHS.productCategories}`, `POST ${PATHS.productCategories}`, `POST ${PATHS.hotItems}`]);
    assert.equal(k.h.seen[2].rawBody, '{"pageNo":1,"pageSize":10,"sortType":"HOT_SCORE","categoryType":2,"categoryId1":"PC-1","categoryId2":"PC-1-1","categoryId":"PC-1-1","keywords":"碎花","onlyHasRelativeItem":false}');
    assert.equal(k.r.hotItems.total, 3, 'THIRD-TITLE-4 纯色衬衫 does not contain the keyword');
    const fk = k.r.hotItems.filtersChecked.find((x) => x.filter === 'keyword');
    assert.deepEqual([fk.verdict, fk.rows_checked, k.r.hotItems.filtersChecked.find((x) => x.filter === 'sort').verdict, k.r.hotItems.filtersChecked.find((x) => x.filter === 'category').verdict], ['partial', 3, 'verified', 'unverified']);
    // the platform ignored the keyword: the row whose title lacks it is unchecked
    const ig = await runWith({ view: 'hot-items', keyword: '碎花' }, { ignore: ['keywords'] });
    assert.deepEqual([ig.r.hotItems.rows.length, ig.r.hotItems.filtersChecked.find((x) => x.filter === 'keyword').rows_unverifiable], [4, 1]);
    await failsWith({ view: 'hot-items', 'only-related': true }, { ignore: ['onlyHasRelativeItem'] }, mismatch);
    const rel = await runWith({ view: 'hot-items', 'only-related': true }, {});
    assert.deepEqual([rel.r.hotItems.rows.length, rel.r.hotItems.filtersChecked.find((x) => x.filter === 'only-related').verdict], [1, 'verified']);
    // an unfinished path is the platform's empty list: present, empty, nothing is wrong
    const shallow = await runWith({ view: 'hot-items', category: 'PC-1' }, {});
    assert.deepEqual([shallow.r.hotItems.total, shallow.r.hotItems.rows, shallow.r.complete], [0, [], true]);
    // a sort that is not in order is a problem
    const bad = await runWith({ view: 'hot-items', sort: 'hot-score' }, { unsorted: true, items: [item(1, { demandHot: 5 }), item(2, { demandHot: 50 })] });
    assert.deepEqual([bad.r.complete, bad.r.hotItems.filtersChecked.find((x) => x.filter === 'sort').verdict], [false, 'violated']);
    // --raw returns the rows as sent and marks the result sensitive
    const raw = await runWith({ view: 'hot-items', raw: true }, {});
    assert.deepEqual([raw.out.sensitive, raw.r.hotItems.rows[0].raw.itemName, raw.r.hotItems.withheld], [true, 'THIRD-ITEMNAME-1', undefined]);
    assert.ok(raw.h.notes.some((n) => /\[RAW\].*product titles/.test(n)));
});

test('the trend\'s raw rows are the other shops\' notes and items: only --raw returns them, and marks the result sensitive', async () => {
    const raw = await runWith({ view: 'trends', category: 'OC-1', raw: true }, {});
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.r.trends.rows[0].raw.redHotNoteTitle, 'THIRD-NOTE-TITLE-1');
    assert.equal('withheld' in raw.r.trends, false);
    assert.ok(raw.h.notes.some((n) => /\[RAW\].*notes and items/.test(n)));
    const none = await runWith({ view: 'trends', raw: true }, { recommended: [] });
    assert.equal(none.out.sensitive, false, 'nothing was returned: nothing sensitive');
});

test('list (default): the shell\'s preload form in snake_case; the 机会类目 names are returned, the brand and pictures are not; the order of 为你推荐 is said to be unverifiable', async () => {
    const { h, r, out } = await runWith({ view: 'list' }, {});
    assert.deepEqual(paths(h), [`POST ${PATHS.list}`]);
    assert.equal(h.seen[0].rawBody, '{"source":5,"type":5,"page_size":15,"page_no":1,"sort_orders":[{"field":"community_hot_score","sort_order":1},{"field":"supply_demand_ratio","sort_order":1}]}');
    const l = r.list;
    assert.deepEqual([l.type, l.source, l.total, l.read, l.complete, l.show, out.sensitive], [{ name: 'category', code: 5, label: '机会类目' }, { name: 'recommend', code: 5 }, 3, 3, true, true, false]);
    assert.deepEqual(l.rows.map((x) => x.name), ['类目1(一级类目)', '类目2(一级类目)', '类目3(一级类目)']);
    assert.equal(JSON.stringify(r).includes('THIRD-'), false);
    const f = Object.fromEntries(l.filtersChecked.map((x) => [x.filter, x]));
    assert.deepEqual([f.type.verdict, f.type.rows_checked, f.sort.verdict, f.sort.order.sorted], ['partial', 3, 'unverified', null]);
    assert.deepEqual(l.checks.wholeOnlineItems, { checked: 3, whole: 3 });
    assert.equal('platformMessage' in l, false, 'the platform\'s usual 成功 is not a message');
    assert.deepEqual(l.summary.tags, { HOT_TOP_30: 2, KEY_CATEGORY: 2, SUPER_SHORT: 1 });
});

test('list: a market list sorted by the field asked (held to the rows), the 双倍流量 tag and a category held to the rows, a camelCase-ignoring platform is no excuse: the request has no capital letters', async () => {
    const m = await runWith({ view: 'list', type: 'item', source: 'all', sort: 'supply-demand', 'page-size': '30' }, {});
    assert.equal(m.h.seen[0].rawBody, '{"source":1,"type":2,"page_size":30,"page_no":1,"sort_orders":[{"field":"supply_demand_ratio","sort_order":1}]}');
    assert.deepEqual(m.r.list.rows.map((x) => x.opportunityId), ['pot-1_new', 'pot-2_new', 'pot-3_new']);
    assert.deepEqual(m.r.list.filtersChecked.find((x) => x.filter === 'sort').order, { field: 'supplyDemandRatio', dir: 'desc', checked: 3, sorted: true });
    assert.equal('name' in m.r.list.rows[0], false);
    assert.deepEqual(m.r.list.withheld, ['brand_id', 'brand_name', 'image', 'images', 'name']);
    const g = await runWith({ view: 'list', source: 'all', 'double-flow': true }, {});
    assert.equal(g.h.seen[0].body.tags[0], 'KEY_CATEGORY');
    assert.deepEqual([g.r.list.rows.length, g.r.list.filtersChecked.find((x) => x.filter === 'double-flow').verdict], [2, 'verified']);
    await failsWith({ view: 'list', source: 'all', 'double-flow': true }, { ignore: ['tags'] }, (e) => mismatch(e) && /did not apply that filter/.test(e.message));
    const c = await runWith({ view: 'list', type: 'item', source: 'all', category: 'PC-1,PC-1-1' }, {});
    assert.equal(c.h.seen.at(-1).rawBody.includes('"category_ids":["PC-1-1"]'), true);
    assert.deepEqual([c.r.list.rows.map((x) => x.opportunityId), c.r.list.filtersChecked.find((x) => x.filter === 'category').verdict], [['pot-2_new'], 'partial']);
    const loose = await runWith({ view: 'list', type: 'item', source: 'all', category: 'PC-1,PC-1-1' }, { ignore: ['category_ids'] });
    assert.deepEqual([loose.r.list.rows.length, loose.r.list.filtersChecked.find((x) => x.filter === 'category').rows_unverifiable, loose.r.list.filtersChecked.find((x) => x.filter === 'category').verdict], [3, 2, 'partial']);
    const kw = await runWith({ view: 'list', source: 'all', keyword: '类目2' }, {});
    assert.deepEqual([kw.r.list.rows.map((x) => x.opportunityId), kw.r.list.filtersChecked.find((x) => x.filter === 'keyword').verdict], [['cat-op-2'], 'partial']);
    const unsorted = await runWith({ view: 'list', source: 'all' }, { unsorted: true, listCat: [listRow(3), listRow(1), listRow(2)] });
    assert.deepEqual([unsorted.r.complete, unsorted.r.list.filtersChecked.find((x) => x.filter === 'sort').verdict], [false, 'violated']);
});

test('list: 我的收藏 is source 3 with has_favorite; the platform\'s own words ("未查询到商家收藏信息") and is_show false come back; a page of 10000 is its depth cap', async () => {
    const f = await runWith({ view: 'list', source: 'favorite' }, {});
    assert.equal(f.h.seen[0].rawBody, '{"source":3,"type":5,"has_favorite":true,"page_size":15,"page_no":1,"sort_orders":[{"field":"community_hot_score","sort_order":1}]}');
    assert.deepEqual([f.r.list.total, f.r.list.show, f.r.list.platformMessage, f.r.list.rows], [0, false, '未查询到商家收藏信息', []]);
    assert.equal(f.r.list.filtersChecked.find((x) => x.filter === 'favorite').verdict, 'unverified', 'no row: nothing to hold the filter to');
    const some = await runWith({ view: 'list', source: 'favorite' }, { favorites: [listRow(1, { is_favorite: true })] });
    assert.deepEqual([some.r.list.rows.length, some.r.list.filtersChecked.find((x) => x.filter === 'favorite').verdict], [1, 'verified']);
    await failsWith({ view: 'list', source: 'favorite' }, { favorites: [listRow(1)] }, mismatch);
    const capped = await runWith({ view: 'list', type: 'item', source: 'all' }, { total: 10000 });
    assert.ok(capped.r.notes.some((n) => /total of 10000 — its search depth cap/.test(n)));
    assert.equal(capped.r.list.complete, false);
    const hint = await runWith({ view: 'list' }, { hint: 'REC_HIT_DEFAULT' });
    assert.deepEqual([hint.r.list.hint, hint.r.list.hintText.includes('已默认为您推荐社区高热度商机')], ['REC_HIT_DEFAULT', true]);
    // type 4 has no rows on this account: present-empty
    const style = await runWith({ view: 'list', type: 'style' }, {});
    assert.deepEqual([style.r.list.total, style.r.list.rows, style.r.list.complete], [0, [], true]);
});

test('list: whether 热度 / 在线商品数 is a whole number of items is counted and never judged (the 机会类目 rows of the real account are not whole quotients, the 潜力商品 rows are)', async () => {
    const odd = await runWith({ view: 'list' }, { listCat: [listRow(1, { community_hot_score: 1000, supply_demand_ratio: 300 }), listRow(2)] });
    assert.deepEqual([odd.r.list.checks.wholeOnlineItems, odd.r.complete, odd.r.problems], [{ checked: 2, whole: 1 }, true, []]);
    const none = await runWith({ view: 'list' }, { listCat: [listRow(1, { supply_demand_ratio: undefined })] });
    assert.deepEqual(none.r.list.checks.wholeOnlineItems, { checked: 0, whole: 0 });
});

test('registered: the page\'s request in snake_case; an account with no registration answers present-empty; every filter is said to be unverified; rows (none seen) are named, --raw returns them', async () => {
    const e = await runWith({ view: 'registered' }, {});
    assert.equal(e.h.seen[0].rawBody, '{"search_type":"ALL","only_expire_soon":false,"page_size":10,"page_no":1}');
    assert.deepEqual([e.r.registered.total, e.r.registered.read, e.r.registered.rows, e.r.registered.complete, e.r.registered.notes], [0, 0, null, true, ['我的报名: no record']]);
    assert.deepEqual(e.r.registered.filtersChecked.map((f) => [f.filter, f.verdict]), [['status', 'unverified']]);
    const f = await runWith({ view: 'registered', status: 'to-improve', item: '裙', 'to-improve-task': 'stock', 'expire-soon': true, category: 'PC-1' }, {});
    assert.deepEqual(f.r.registered.filtersChecked.map((x) => x.filter), ['status', 'item', 'category', 'to-improve-task', 'expire-soon']);
    assert.equal(f.h.seen.at(-1).rawBody, '{"search_type":"TO_IMPROVE","item_name":"裙","category_ids":["PC-1"],"only_expire_soon":true,"page_size":10,"page_no":1,"to_improve_task_type":"STOCK"}');
    const rows = [{ item_id: 'a', item_name: 'OWN-ITEM', xsec_token: 'TOKEN-1' }];
    const some = await runWith({ view: 'registered' }, { registered: rows });
    assert.deepEqual([some.r.registered.read, some.r.registered.rows, some.r.registered.withheld, some.r.registered.fieldNames, some.out.sensitive], [1, null, 1, ['item_id', 'item_name', 'xsec_token'], false]);
    assert.equal(JSON.stringify(some.r).includes('TOKEN-1'), false);
    const raw = await runWith({ view: 'registered', raw: true }, { registered: rows });
    assert.deepEqual([raw.out.sensitive, raw.r.registered.rows[0].xsec_token], [true, 'TOKEN-1']);
    // more than a page of unseen rows pages like any list (the rows are not compared as nulls)
    const many = Array.from({ length: 12 }, (_, i) => ({ item_id: `i${i}` }));
    const paged = await runWith({ view: 'registered', all: true }, { registered: many });
    assert.deepEqual([paged.r.registered.read, paged.r.registered.complete, sent(paged.h, PATHS.registered).length], [12, true, 2]);
});

test('categories: the 机会类目 level 1 (one read), its level 2 by id (two), the product roots, a product path\'s children (validated level by level)', async () => {
    const a = await runWith({ view: 'categories' }, {});
    assert.deepEqual(paths(a.h), [`POST ${PATHS.categories}`]);
    assert.deepEqual([a.r.categories.tree, a.r.categories.level, a.r.categories.count, a.r.categories.categories[0]], ['opportunity', 1, 2, { id: 'OC-1', name: '类目甲', children: [{ id: 'OC-1-1', name: '子类目甲一' }] }]);
    const b = await runWith({ view: 'categories', category: 'OC-1' }, {});
    assert.deepEqual(paths(b.h), [`POST ${PATHS.categories}`, `POST ${PATHS.productCategories}`]);
    assert.deepEqual([b.r.categories.level, b.r.categories.parent, b.r.categories.categories.map((x) => x.id)], [2, { id: 'OC-1', name: '类目甲', level: 1 }, ['OC-1-1', 'OC-1-2']]);
    const c = await runWith({ view: 'categories', tree: 'product' }, {});
    assert.deepEqual([c.r.categories.tree, c.r.categories.categories.map((x) => [x.id, x.isLeaf])], ['product', [['PC-1', false], ['PC-2', true]]]);
    const d = await runWith({ view: 'categories', tree: 'product', category: 'PC-1,PC-1-1' }, {});
    assert.deepEqual(d.h.seen.map((x) => x.body), [{ level: 1, categoryBizTypes: [1] }, { level: 2, parentCategoryId: 'PC-1', categoryBizTypes: [1] }, { level: 3, parentCategoryId: 'PC-1-1', categoryBizTypes: [1] }]);
    assert.deepEqual([d.r.categories.level, d.r.categories.parent.path.map((x) => x.id), d.r.categories.categories.map((x) => x.id)], [3, ['PC-1', 'PC-1-1'], ['PC-1-1-1']]);
    await failsWith({ view: 'categories', category: 'OC-404' }, {}, (e) => e.code === 'NOT_FOUND');
});

test('--view all: every view with its defaults, in one run; nothing is filtered', async () => {
    const { h, r, out } = await runWith({ view: 'all' }, {});
    assert.deepEqual(paths(h), [`GET ${PATHS.hitgray}`, `POST ${PATHS.newHitgray}`, `POST ${PATHS.relativeItem}`, `POST ${PATHS.activityConfig}`, `GET ${PATHS.overview}`,
        `POST ${PATHS.trends}`, `POST ${PATHS.hotItems}`, `POST ${PATHS.list}`, `POST ${PATHS.registered}`, `POST ${PATHS.categories}`]);
    assert.deepEqual(Object.keys(r).filter((k) => ['overview', 'trends', 'hotItems', 'list', 'registered', 'categories'].includes(k)), ['overview', 'trends', 'hotItems', 'list', 'registered', 'categories']);
    assert.deepEqual([r.view, r.complete, out.sensitive, r.trends.rank.name, r.hotItems.sort.name, r.list.source.name, r.registered.status], ['all', true, false, 'hot-score', 'recommend', 'recommend', 'all']);
});

test('usage is checked before anything is sent: unknown values, options that belong to another view, pairs the page never sends, sizes the page does not offer', async () => {
    const bad = [
        { view: 'nope' }, { view: 'trends', rank: 'growth' }, { view: 'trends', recommend: 'maybe' }, { view: 'trends', recommend: 'on', category: 'OC-1' }, { view: 'trends', category: 'a,b,c' },
        { view: 'trends', rank: 'hot-search', category: 'a,b,c,d,e,f' }, { view: 'trends', category: 'a,a' }, { view: 'trends', category: ' , ' }, { view: 'trends', keyword: '  ' }, { view: 'trends', 'page-size': '15' },
        { view: 'trends', 'page-size': '0' }, { view: 'hot-items', sort: 'newest' }, { view: 'hot-items', 'page-size': '15' }, { view: 'list', type: 'brand' }, { view: 'list', source: 'mine' },
        { view: 'list', sort: 'hot-score' }, { view: 'list', source: 'all', sort: 'newest' }, { view: 'list', type: 'item', source: 'all', sort: 'growth-rate' }, { view: 'list', source: 'favorite', 'double-flow': true },
        { view: 'list', type: 'item', 'only-can-relate': true }, { view: 'list', 'page-size': '10' }, { view: 'registered', status: 'done' }, { view: 'registered', 'incentive-state': 'wait' },
        { view: 'registered', status: 'improved', 'incentive-state': 'expired' }, { view: 'registered', 'to-improve-task': 'stock' }, { view: 'registered', 'expire-soon': true }, { view: 'registered', 'page-size': '20' },
        { view: 'categories', tree: 'forest' }, { view: 'categories', category: 'OC-1,OC-1-1' }, { view: 'categories', 'page-size': '10' }, { view: 'overview', rank: 'hot-score' }, { view: 'overview', pages: '2' },
        { view: 'overview', category: 'PC-1' }, { view: 'trends', status: 'all' }, { view: 'trends', source: 'all' }, { view: 'hot-items', rank: 'demand' }, { view: 'hot-items', recommend: 'on' },
        { view: 'registered', keyword: 'x' }, { view: 'list', item: 'x' }, { view: 'all', rank: 'hot-score' }, { view: 'all', keyword: 'x' }, { view: 'all', 'page-size': '10' }, { view: 'all', category: 'PC-1' },
        { view: 'trends', pages: '2', all: true },
    ];
    for (const opts of bad) assert.equal((await failsWith(opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
});

test('the options that are fine: --recommend off alone is the 主营类目 (the page can send it), --recommend off with a category, a page the platform offers', async () => {
    const a = await runWith({ view: 'trends', recommend: 'off', 'page-size': '50' }, {});
    assert.equal(a.h.seen[0].rawBody, '{"pageNo":1,"pageSize":50,"sortType":"HOT_SCORE","onlyHasRelativeItem":false,"categoryType":0}');
    assert.deepEqual([a.r.trends.total, a.r.trends.rows, a.r.trends.complete], [0, [], true], 'this account\'s 主营类目 yields nothing: present, empty');
    const b = await runWith({ view: 'trends', recommend: 'off', category: 'OC-2' }, {});
    assert.equal(b.r.trends.recommend, false);
    const c = await runWith({ view: 'list', 'page-size': '60', type: 'item', source: 'all' }, {});
    assert.equal(c.h.seen[0].body.page_size, 60);
});

test('a failure of the platform is reported, not read as an empty list', async () => {
    const h = await failsWithPlatform(cmd, () => () => ({ code: 500, success: false, msg: '服务异常', data: null }), {}, { view: 'trends' }, (e) => e.code === 'PLATFORM_ERROR' && /服务异常/.test(String(e.message)));
    assert.equal(h.seen.length, 1);
    for (const v of ['hot-items', 'list', 'registered', 'categories']) {
        await failsWithPlatform(cmd, () => () => ok({}), {}, { view: v }, mismatch);
    }
    await failsWithPlatform(cmd, () => () => ok({}), {}, { view: 'overview' }, mismatch);
});

test('everything item-opportunity sends is a registered read in the 商品 frontend\'s signing; nothing that favourites, relates, claims or registers is readable', async () => {
    const seen = [];
    for (const opts of [{ view: 'all' }, { view: 'trends', category: 'OC-1' }, { view: 'trends', rank: 'hot-search', category: 'PC-1' }, { view: 'list', source: 'favorite' }, { view: 'categories', tree: 'product', category: 'PC-1' }]) {
        seen.push(...(await runWith(opts, {})).h.seen);
    }
    for (const s of seen) {
        assert.ok(isReadRequest(s.method, s.pathname, s.rawBody), `${s.method} ${s.pathname}`);
        assert.equal(profileForPath(s.pathname).appId, 'itemark', s.pathname);
        assert.equal(profileForPath(s.pathname).guessed, false, s.pathname);
    }
    assert.deepEqual([...new Set(seen.map((s) => s.pathname))].sort(), Object.values(PATHS).sort(), 'every path of the module is used, and nothing else');
    for (const p of ['favorite', 'unfavorite', 'batch_relate', 'activity_reward_item', 'detail', 'hottrenddetail', 'hotitemdetail', 'hotsearchdetail', 'publishnoteitemlist', 'themeitemlist', 'themenotelist',
        'themeinfolist', 'can_relate_item', 'batchnoteinfo', 'relation_note', 'get_opportunity_info_note_publish']) {
        assert.equal(isReadRequest('POST', `/api/edith/itemopportunity/${p}`, '{}'), false, p);
    }
    const registered = READ_POSTS.filter(([p]) => p.startsWith('/api/edith/itemopportunity/') || p === PATHS.productCategories).map(([p]) => p).sort();
    assert.deepEqual(registered, Object.values(PATHS).filter((p) => p !== PATHS.hitgray && p !== PATHS.overview).sort(), 'the registered POSTs are the module\'s POSTs (the two GETs need none)');
    for (const [p, evidence] of READ_POSTS.filter(([x]) => x.startsWith('/api/edith/itemopportunity/'))) assert.match(evidence, /页面代码|抓包 2026-10-13/, p);
});

test('through the CLI: a bad option exits 2 without touching the browser; the command is listed in the usage', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['item-opportunity', '--rank', 'growth'], ['item-opportunity', '--view', 'trends', '--recommend', 'on', '--category', 'x'], ['item-opportunity', '--view', 'list', '--sort', 'hot-score'],
            ['item-opportunity', '--view', 'registered', '--status', 'x'], ['item-opportunity', '--view', 'overview', '--keyword', 'x']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  item-opportunity /);
        assert.match((await cli(['item-opportunity', '--help'], {})).stdout, /--view <v>/);
    } finally { await chrome.close(); }
});
