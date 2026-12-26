// 店铺装修 (`store-decoration`), against a simulated platform shaped like the real answers of 2026-10-13 (docs/VALIDATION.md) — the answers' own habits included: a list the platform has
// nothing for is left out of the answer (classification_infos), series/list answers `data: null`, the three tips blocks come with their need_* flags. Every value here is invented.
// Asserted: what is sent (the page's bodies and key order, the signing app of every request), the strict reading, the page's edit_status rule, the AI-start warning, what is withheld
// without --raw, the refusals, and that nothing but registered reads goes out — and nothing that generates, saves, publishes or deletes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import {
    AI_MIN_ITEMS, DECORATION_PATHS, editStatusOf, infosBody, readCustomCategories, readInfos, readMinDiscount, readOnShelf, readRenewal, readSeries, readTabs, readTips, readTopicGoods,
    tipsBody, topicsQuery,
} from '../src/ark/store-decoration.mjs';
import * as decorationCmd from '../src/commands/store-decoration.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

const P = {
    tabs: '/edith/api/seller/pc/seller_tab_infos/get', onShelf: '/edith/api/seller/pc/on_shelf_item_info/get', tips: '/edith/api/seller/pc/classification_info/tips',
    infos: '/edith/api/seller/pc/classification_infos/get', renewal: '/api/edith/marketing/coupon/templates/renewal_enable', minDiscount: '/api/edith/coupon/newcomer/min_discount',
    customCategory: '/api/edith/seller/custom_category/v2', series: '/api/edith/seller/series/list', topics: '/edith/api/seller/topic_goods/list',
};
const CATEGORY_NAME = 'fake-category-name';
const COUPON_NAME = 'fake-coupon-template-name';
const SERIES_NAME = 'fake-series-name';
const TOPIC_NAME = 'fake-topic-name';
const PREVIEW = 'https://preview.example/fake-shop-page';

/** cfg: coupon / category status, hasClassification, ai, buyable, onShelf, tree, preview, renewal, minDiscount, categories, series, topics, tipsOverride, infosOverride. */
function platform(cfg = {}) {
    const ai = { ai_button_enabled: true, ai_processing: false, ai_generate_type: 2, ...(cfg.ai ?? {}) };
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        const result = { result: { success: cfg.resultOk ?? true, ...(cfg.resultOk === false ? { message: 'fake refusal' } : {}) } };
        if (key === `POST ${P.tabs}`) {
            assert.equal(r.rawBody, null, 'the tab states are asked without a body');
            return ok({ store_new_user_coupon_status: cfg.coupon ?? 'unfinished', product_category_status: cfg.category ?? 'unfinished', ...result });
        }
        if (key === `POST ${P.onShelf}`) {
            assert.deepEqual(r.body, {});
            return ok({ ...result, on_shelf_item_cnt: cfg.onShelf ?? 40 });
        }
        if (key === `POST ${P.tips}`) {
            assert.deepEqual(Object.keys(r.body), ['need_series_data_migration_info', 'need_seller_buyable_info', 'need_show2c_limit_goods_count_info', 'edit_status']);
            const data = {
                series_data_migration_info: { is_series_data_migration_completed: false }, seller_buyable_info: { seller_buyable_item_count: cfg.buyable ?? 40 },
                goods_can_show_info: { goods_can_show_limit_count_tips: '有商品的一级分类配置不足2个，店铺页无法展示', show2c: false }, has_classification: cfg.hasClassification ?? false,
                has_virtual_node: false, ai_status: ai, ...result, ...(cfg.tipsOverride ?? {}),
            };
            return ok(data);
        }
        if (key === `POST ${P.infos}`) {
            assert.deepEqual(r.body.item_page_param, { page_no: 1, page_size: 200 });
            const tree = cfg.tree ?? [];
            return ok({ ...result, ai_status: ai, ...(tree.length || cfg.listPresent ? { classification_infos: tree } : {}), ...(cfg.preview ? { preview_link: PREVIEW } : {}), ...(cfg.infosOverride ?? {}) });
        }
        if (key === `GET ${P.renewal}`) return ok({ renewal_enable: cfg.renewal ?? true, success: true, ...(cfg.renewal === false ? { conflict_template_name: COUPON_NAME } : {}) });
        if (key === `GET ${P.minDiscount}`) return ok({ min_discount: cfg.minDiscount ?? 300 });
        if (key === `GET ${P.customCategory}`) return ok({ category_tree: cfg.categories ?? [], new_version: cfg.newVersion ?? true });
        if (key === `GET ${P.series}`) return ok(cfg.series ?? null);
        if (key === `GET ${P.topics}`) {
            assert.deepEqual(r.query, { page: '1', limit: '10', status: '-1', version: 'V2' });
            return ok({ total: (cfg.topics ?? []).length, topic_goods_list: cfg.topics ?? [] });
        }
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(decorationCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(decorationCmd, platform, opts, cfg, check);
const seenPaths = (h) => h.seen.map((x) => `${x.method} ${x.pathname}`);
const everything = (r) => JSON.stringify(r);
const TREE = [{ classification_id: 'cls-1', classification_name: CATEGORY_NAME, child_infos: [{ classification_id: 'cls-1-1', classification_name: CATEGORY_NAME }, { classification_id: 'cls-1-2' }], item_info_list: [] }, { classification_id: 'cls-2', classification_name: CATEGORY_NAME }];

// ════════ the pure parts ════════

test('the tab states carry the page\'s labels; the default tab and the coupon tab follow the page\'s code', () => {
    const t = readTabs({ store_new_user_coupon_status: 'unfinished', product_category_status: 'unfinished', result: { success: true } });
    assert.deepEqual([t.coupon.label, t.category.label], ['未完成', '未完成']);
    assert.equal(t.defaultTab, 'coupon');
    assert.match(t.couponTabShows, /create form/);
    assert.equal(t.categoryEditStatus, 1);
    const done = readTabs({ store_new_user_coupon_status: 'inEffect', product_category_status: 'completed', result: { success: true } });
    assert.deepEqual([done.coupon.label, done.category.label, done.defaultTab, done.categoryEditStatus], ['生效中', '已完成', 'category', 0]);
    assert.match(done.couponTabShows, /list/);
    const pending = readTabs({ store_new_user_coupon_status: 'pendingEffect', product_category_status: 'pendingUnlock', result: { success: true } });
    assert.deepEqual([pending.coupon.label, pending.category.label, pending.categoryEditStatus], ['待生效', '待解锁', 0], 'a locked tab reads the published side, as the page does');
    const odd = readTabs({ store_new_user_coupon_status: 'archived', product_category_status: 'completed', result: { success: true } });
    assert.equal(odd.coupon.label, null);
    assert.deepEqual(odd.unknown, ['store_new_user_coupon_status "archived"']);
    for (const bad of [null, {}, { store_new_user_coupon_status: 'unfinished', result: { success: true } }, { store_new_user_coupon_status: 'unfinished', product_category_status: 3, result: { success: true } },
        { store_new_user_coupon_status: 'unfinished', product_category_status: 'unfinished' }, { store_new_user_coupon_status: '', product_category_status: 'unfinished', result: { success: true } }]) {
        assert.throws(() => readTabs(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readTabs({ store_new_user_coupon_status: 'unfinished', product_category_status: 'unfinished', result: { success: false, message: 'no' } }), (e) => e.code === 'PLATFORM_ERROR');
});

test('the edit_status rule is the page\'s: 1 while the classification is "unfinished", else 0', () => {
    assert.equal(editStatusOf('unfinished'), 1);
    for (const s of ['completed', 'pendingUnlock', '', undefined, 'Unfinished']) assert.equal(editStatusOf(s), 0, String(s));
    assert.equal(JSON.stringify(tipsBody(1)), '{"need_series_data_migration_info":true,"need_seller_buyable_info":true,"need_show2c_limit_goods_count_info":true,"edit_status":1}');
    assert.equal(JSON.stringify(infosBody(0)), '{"edit_status":0,"item_page_param":{"page_no":1,"page_size":200}}');
    for (const bad of [2, -1, '1', null, true]) {
        assert.throws(() => tipsBody(bad), usage, String(bad));
        assert.throws(() => infosBody(bad), usage, String(bad));
    }
    assert.deepEqual(topicsQuery(), { page: 1, limit: 10, status: -1, version: 'V2' });
});

test('the tips: every block the need_* flags ask for is required; the AI-start condition is the page\'s', () => {
    const base = () => ({
        series_data_migration_info: { is_series_data_migration_completed: false }, seller_buyable_info: { seller_buyable_item_count: 12 },
        goods_can_show_info: { goods_can_show_limit_count_tips: 'fake tip', show2c: false }, has_classification: false, has_virtual_node: false,
        ai_status: { ai_button_enabled: true, ai_processing: false, ai_generate_type: 0 }, result: { success: true },
    });
    const t = readTips(base());
    assert.deepEqual([t.hasClassification, t.sellerBuyableItems, t.seriesMigrationCompleted, t.goodsCanShow.show2c, t.goodsCanShow.tips], [false, 12, false, false, 'fake tip']);
    assert.deepEqual(t.ai, { buttonEnabled: true, processing: false, generateType: 0 });
    assert.equal(t.pageWouldStartAiOnOpen, true, 'no classification, no run, type 0 and 12 buyable items: the page sends ai/button by itself');
    const would = (patch) => readTips({ ...base(), ...patch }).pageWouldStartAiOnOpen;
    assert.equal(would({ has_classification: true }), false);
    assert.equal(would({ ai_status: { ai_button_enabled: true, ai_processing: true, ai_generate_type: 0 } }), false, 'a run in progress is only polled');
    assert.equal(would({ ai_status: { ai_button_enabled: true, ai_processing: false, ai_generate_type: 2 } }), false);
    assert.equal(would({ ai_status: { ai_button_enabled: true, ai_processing: false, ai_generate_type: 1 } }), false);
    assert.equal(would({ seller_buyable_info: { seller_buyable_item_count: AI_MIN_ITEMS - 1 } }), false);
    assert.equal(would({ seller_buyable_info: { seller_buyable_item_count: AI_MIN_ITEMS } }), true, 'six is enough');
    for (const drop of ['has_classification', 'ai_status', 'seller_buyable_info', 'series_data_migration_info', 'goods_can_show_info', 'result']) {
        const b = base();
        delete b[drop];
        assert.throws(() => readTips(b), mismatch, drop);
    }
    for (const patch of [{ has_classification: 'no' }, { ai_status: { ai_button_enabled: true, ai_processing: false } }, { ai_status: { ai_button_enabled: 1, ai_processing: false, ai_generate_type: 0 } },
        { seller_buyable_info: { seller_buyable_item_count: -1 } }, { goods_can_show_info: { show2c: 'false' } }, { has_virtual_node: 'x' }, { series_data_migration_info: {} }]) {
        assert.throws(() => readTips({ ...base(), ...patch }), mismatch, JSON.stringify(patch));
    }
    const noVirtual = base();
    delete noVirtual.has_virtual_node;
    assert.equal(readTips(noVirtual).hasVirtualNode, null, 'not asked for by a flag: optional');
});

test('the tree: a missing list is empty only when the tips said there is no classification', () => {
    const ai = { ai_button_enabled: true, ai_processing: false, ai_generate_type: 2 };
    const none = readInfos({ result: { success: true }, ai_status: ai }, { hasClassification: false });
    assert.deepEqual([none.count, none.childCount, none.listPresent, none.previewLinkPresent], [0, 0, false, false]);
    assert.throws(() => readInfos({ result: { success: true }, ai_status: ai }, { hasClassification: true }), mismatch, 'a classification with no list is a changed answer');
    assert.throws(() => readInfos({ result: { success: true }, ai_status: ai }, { hasClassification: undefined }), mismatch, 'and so is a list nobody has vouched for');
    const some = readInfos({ result: { success: true }, ai_status: ai, classification_infos: TREE, preview_link: PREVIEW }, { hasClassification: true });
    assert.deepEqual([some.count, some.childCount, some.listPresent, some.previewLinkPresent], [2, 2, true, true]);
    for (const bad of [{ result: { success: true } }, { ai_status: ai }, { result: { success: true }, ai_status: ai, classification_infos: {} }, { result: { success: true }, ai_status: ai, classification_infos: [1] },
        { result: { success: true }, ai_status: ai, preview_link: 5 }, null]) {
        assert.throws(() => readInfos(bad, { hasClassification: false }), mismatch, JSON.stringify(bad));
    }
});

test('the coupon rules: renewal_enable needs its boolean, min_discount is 分 (the page divides it by 100)', () => {
    assert.deepEqual(readRenewal({ renewal_enable: true, success: true }), { renewalEnable: true, conflictTemplatePresent: false, conflictTemplateName: null });
    const conflict = readRenewal({ renewal_enable: false, success: true, conflict_template_name: COUPON_NAME });
    assert.deepEqual([conflict.renewalEnable, conflict.conflictTemplatePresent], [false, true]);
    for (const bad of [{}, { renewal_enable: 'true' }, { renewal_enable: true, success: 'yes' }, { renewal_enable: false, conflict_template_name: 4 }, null]) assert.throws(() => readRenewal(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(readMinDiscount({ min_discount: 300 }), { minDiscount: 300, yuan: 3 });
    assert.equal(readMinDiscount({ min_discount: 250 }).yuan, 2.5);
    assert.equal(readMinDiscount({ min_discount: 0 }).minDiscount, 0, 'zero is a value');
    for (const bad of [{}, { min_discount: '300' }, { min_discount: -1 }, { min_discount: null }, null]) assert.throws(() => readMinDiscount(bad), mismatch, JSON.stringify(bad));
});

test('the legacy lists: custom categories need their tree and flag, series may be null, topic goods need total and list', () => {
    const c = readCustomCategories({ category_tree: [{ children: [{}, {}] }, {}], new_version: false });
    assert.deepEqual([c.count, c.childCount, c.newVersion], [2, 2, false]);
    for (const bad of [{ category_tree: [] }, { new_version: true }, { category_tree: null, new_version: true }, null]) assert.throws(() => readCustomCategories(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(readSeries(null), { count: 0, rows: [], answeredNull: true });
    assert.equal(readSeries([{}, {}]).count, 2);
    for (const bad of [undefined, {}, 'x', 3]) assert.throws(() => readSeries(bad), mismatch, String(bad));
    assert.deepEqual([readTopicGoods({ total: 0, topic_goods_list: [] }).total, readTopicGoods({ total: 1, topic_goods_list: [{}] }).count], [0, 1]);
    for (const bad of [{ total: 0 }, { topic_goods_list: [] }, { total: '0', topic_goods_list: [] }, null]) assert.throws(() => readTopicGoods(bad), mismatch, JSON.stringify(bad));
    assert.equal(readOnShelf({ on_shelf_item_cnt: 0, result: { success: true } }).onShelfItems, 0);
    assert.throws(() => readOnShelf({ result: { success: true } }), mismatch);
});

// ════════ the command ════════

test('the default run asks the page\'s reads in its order with the page\'s bodies, every one signed as ark-app-barley', async () => {
    const { h, r } = await runWith({});
    assert.deepEqual(seenPaths(h), [`POST ${P.tabs}`, `POST ${P.onShelf}`, `POST ${P.tips}`, `POST ${P.infos}`, `GET ${P.renewal}`, `GET ${P.minDiscount}`]);
    assert.equal(h.seen[0].rawBody, null);
    assert.equal(h.seen[1].rawBody, '{}');
    assert.equal(h.seen[2].rawBody, '{"need_series_data_migration_info":true,"need_seller_buyable_info":true,"need_show2c_limit_goods_count_info":true,"edit_status":1}', 'category "unfinished": the draft side');
    assert.equal(h.seen[3].rawBody, '{"edit_status":1,"item_page_param":{"page_no":1,"page_size":200}}');
    for (const s of h.seen) {
        const c = decodeXsCommon(s.headers['x-s-common']);
        assert.deepEqual([c.x3, c.x4], ['ark-app-barley', '0.9.48'], `${s.pathname} is signed as the barley page signs it, also the coupon tab's remote components`);
        assert.ok(s.headers['x-s'] && s.headers['x-t']);
    }
    assert.deepEqual([r.tabs.coupon.status, r.tabs.category.status, r.tabs.defaultTab, r.tabs.categoryEditStatus], ['unfinished', 'unfinished', 'coupon', 1]);
    assert.equal(r.category.onShelfItems, 40);
    assert.equal(r.category.itemsStillNeededForAi, 0);
    assert.equal(r.category.tips.hasClassification, false);
    assert.equal(r.category.pageWouldStartAiOnOpen, false, 'ai_generate_type 2: the page returns early');
    assert.deepEqual(r.category.tree, { count: 0, childCount: 0, listPresent: false, previewLinkPresent: false });
    assert.equal(r.coupon.renewalEnable, true);
    assert.equal(r.coupon.minDiscount.value, 300);
    assert.equal(r.coupon.minDiscount.yuan, 3);
    assert.match(r.coupon.list, /coupons --tool shop_new_customer_coupon/);
    assert.deepEqual(r.problems, []);
    assert.equal(r.complete, true);
    assert.equal(r.legacy, undefined, 'the legacy pages are asked only on request');
    assert.equal(r.checks.find((c) => c.name === 'on-shelf items equal buyable items').ok, true);
    assert.equal(r.checks.find((c) => c.name.startsWith('the tree')).ok, true);
    assert.equal(r.unseen.length, 2);
});

test('the edit_status of the category reads follows the category status: a published classification reads side 0', async () => {
    const { h } = await runWith({ view: 'category' }, { category: 'completed', hasClassification: true, tree: TREE });
    assert.equal(h.seen[2].body.edit_status, 0);
    assert.equal(h.seen[3].body.edit_status, 0);
});

test('a classification is counted, its names withheld; --raw returns it and marks the result sensitive', async () => {
    const plain = await runWith({ view: 'category' }, { hasClassification: true, tree: TREE, preview: true });
    assert.equal(plain.r.category.tree.count, 2);
    assert.equal(plain.r.category.tree.childCount, 2);
    assert.equal(plain.r.category.tree.previewLinkPresent, true);
    assert.deepEqual(plain.r.category.tree.fieldNames, ['child_infos', 'classification_id', 'classification_name', 'item_info_list']);
    assert.equal(plain.r.category.tree.withheld, 2);
    assert.equal(plain.out.sensitive, false);
    for (const secret of [CATEGORY_NAME, PREVIEW]) assert.equal(everything(plain.r).includes(secret), false, `${secret} is withheld`);
    const raw = await runWith({ view: 'category', raw: true }, { hasClassification: true, tree: TREE, preview: true });
    assert.equal(raw.r.category.tree.rows[0].classification_name, CATEGORY_NAME);
    assert.equal(raw.out.sensitive, true);
    assert.ok(raw.h.notes.some((n) => /\[RAW\]/.test(n)));
});

test('the AI-start warning: a shop that would be started by the page is said so, and nothing is started by asking', async () => {
    const { h, r } = await runWith({ view: 'category' }, { ai: { ai_generate_type: 0 }, buyable: 120, onShelf: 120 });
    assert.equal(r.category.pageWouldStartAiOnOpen, true);
    assert.deepEqual(seenPaths(h), [`POST ${P.tabs}`, `POST ${P.onShelf}`, `POST ${P.tips}`, `POST ${P.infos}`], 'only the three reads: no ai/button');
    assert.equal(r.category.itemsStillNeededForAi, 0);
    const few = await runWith({ view: 'category' }, { ai: { ai_generate_type: 0 }, buyable: 4, onShelf: 4 });
    assert.equal(few.r.category.pageWouldStartAiOnOpen, false);
    assert.equal(few.r.category.itemsStillNeededForAi, 2);
});

test('the tips and the tree must agree on whether there is a classification', async () => {
    const a = await runWith({ view: 'category' }, { hasClassification: true, listPresent: true, tree: [] });
    assert.ok(a.r.problems.some((p) => /has_classification true but the tree has 0/.test(p)));
    assert.equal(a.r.complete, false);
    const b = await runWith({ view: 'category' }, { hasClassification: false, tree: TREE });
    assert.ok(b.r.problems.some((p) => /has_classification false but the tree has 2/.test(p)));
    await failsWith({ view: 'category' }, { hasClassification: true, tree: [] }, mismatch);       // a missing list with a classification
});

test('--view tabs is one request; --view coupon the tabs and the two form reads; the AI state of the two reads is compared', async () => {
    const t = await runWith({ view: 'tabs' });
    assert.deepEqual(seenPaths(t.h), [`POST ${P.tabs}`]);
    assert.equal(t.r.category, undefined);
    const c = await runWith({ view: 'coupon' }, { renewal: false });
    assert.deepEqual(seenPaths(c.h), [`POST ${P.tabs}`, `GET ${P.renewal}`, `GET ${P.minDiscount}`]);
    assert.equal(c.r.coupon.renewalEnable, false);
    assert.equal(c.r.coupon.conflictTemplatePresent, true);
    assert.equal(everything(c.r).includes(COUPON_NAME), false, 'the conflicting coupon\'s name is a shop text');
    const raw = await runWith({ view: 'coupon', raw: true }, { renewal: false });
    assert.equal(raw.r.coupon.conflictTemplateName, COUPON_NAME);
    assert.equal(raw.out.sensitive, true);
});

test('the legacy view: three GETs with the page\'s query, counts only, names withheld', async () => {
    const cfg = { categories: [{ name: CATEGORY_NAME, children: [{ name: CATEGORY_NAME }] }], series: [{ name: SERIES_NAME }, { name: SERIES_NAME }], topics: [{ name: TOPIC_NAME }], newVersion: false };
    const { h, r } = await runWith({ view: 'legacy' }, cfg);
    assert.deepEqual(seenPaths(h), [`GET ${P.customCategory}`, `GET ${P.series}`, `GET ${P.topics}`], 'no tab read: the legacy pages do not ask for it');
    assert.deepEqual([r.legacy.customCategory.count, r.legacy.customCategory.childCount, r.legacy.customCategory.newVersion], [1, 1, false]);
    assert.deepEqual([r.legacy.series.count, r.legacy.series.answeredNull], [2, false]);
    assert.deepEqual([r.legacy.topicGoods.total, r.legacy.topicGoods.count], [1, 1]);
    for (const name of [CATEGORY_NAME, SERIES_NAME, TOPIC_NAME]) assert.equal(everything(r).includes(name), false, name);
    assert.equal(r.tabs, undefined);
    const empty = await runWith({ view: 'legacy' });
    assert.deepEqual([empty.r.legacy.series.count, empty.r.legacy.series.answeredNull, empty.r.legacy.topicGoods.total, empty.r.legacy.customCategory.count], [0, true, 0, 0]);
    assert.equal(empty.out.sensitive, false);
    const raw = await runWith({ view: 'legacy', raw: true }, cfg);
    assert.equal(raw.r.legacy.series.rows[0].name, SERIES_NAME);
    assert.equal(raw.out.sensitive, true);
});

test('an inner failure behind an ok envelope is the platform saying no, not an empty answer', async () => {
    await failsWith({ view: 'tabs' }, { resultOk: false }, (e) => e.code === 'PLATFORM_ERROR' && /fake refusal/.test(e.message));
    await failsWith({ view: 'category' }, { tipsOverride: { has_classification: undefined } }, mismatch);
});

test('the refusals before anything is sent', async () => {
    for (const opts of [{ view: 'edit' }, { view: 'ALL' }, { view: '' }]) {
        const h = await failsWith(opts, {}, usage);
        assert.deepEqual(h.seen, [], JSON.stringify(opts));
    }
});

test('only reads go out: the registered ones and GETs; none of the page\'s writes is registered or sent', async () => {
    const all = [await runWith({}), await runWith({ view: 'legacy' }), await runWith({ view: 'category' }, { hasClassification: true, tree: TREE })];
    const seen = all.flatMap((x) => x.h.seen);
    for (const x of seen) assert.equal(isReadRequest(x.method, x.pathname, x.body), true, `${x.method} ${x.pathname}`);
    const writes = [
        '/edith/api/seller/pc/classification/ai/button', '/edith/api/seller/pc/classification/ai/close/generate', '/edith/api/seller/pc/classfication/init_draft', '/edith/api/seller/pc/classfication/commit_draft',
        '/edith/api/seller/pc/classification/modify', '/edith/api/seller/pc/classification_info/add', '/edith/api/seller/pc/classification_info/del', '/edith/api/seller/pc/classification_info/move',
        '/edith/api/seller/pc/classification_items/clear', '/edith/api/seller/topic_goods', '/edith/api/seller/topic_goods/copy', '/edith/api/seller/topic_goods/enable', '/edith/api/seller/topic_goods/disable',
        '/edith/api/seller/topic_goods/priority', '/api/edith/seller/topic_goods/swap_order', '/api/edith/seller/series/add', '/api/edith/seller/series/update', '/api/edith/seller/series/delete',
        '/api/edith/seller/series/append', '/api/edith/seller/series/order', '/api/edith/seller/custom_category/item_list', '/ark/api/v1/long_task/task/submit',
    ];
    for (const w of writes) {
        assert.equal(isReadRequest('POST', w), false, `POST ${w}`);
        for (const m of ['PUT', 'DELETE', 'PATCH']) assert.equal(isReadRequest(m, w), false, `${m} ${w}`);
        assert.equal(seen.some((x) => x.pathname === w), false);
    }
    const src = ['../src/commands/store-decoration.mjs', '../src/ark/store-decoration.mjs'].map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8').replace(/^\/\/.*$/gm, ''));
    for (const text of src) {
        for (const w of ['classification/ai', 'init_draft', 'commit_draft', 'classification/modify', 'classification_info/add', 'classification_info/del', 'classification_info/move', 'classification_items/clear',
            'topic_goods/enable', 'topic_goods/disable', 'topic_goods/copy', 'swap_order', 'series/add', 'series/update', 'series/delete', 'series/append', 'long_task']) {
            assert.equal(text.includes(w), false, `${w} is not in the code`);
        }
        assert.equal(/transport\.request|callPlatform|writePlatform|\.request\(/.test(text), false, 'the command sends only through readPlatform');
    }
});

test('the registered reads and the signing profile: the page\'s own paths are barley\'s', () => {
    for (const p of [P.tabs, P.onShelf, P.tips, P.infos]) {
        assert.equal(isReadRequest('POST', p), true, p);
        assert.equal(profileForPath(p).appId, 'ark-app-barley', p);
    }
    assert.equal(profileForPath(P.customCategory).appId, 'ark-app-barley');
    assert.equal(profileForPath(P.series).appId, 'ark-app-barley');
    assert.equal(profileForPath(P.topics).appId, 'ark-app-barley');
    assert.equal(profileForPath(P.minDiscount).appId, 'promotionark', 'the coupon form\'s path defaults to promotionark: the command names the barley app, since the page that asks it is barley');
    assert.deepEqual(Object.values(DECORATION_PATHS).map((p) => p.replace('edith:', '/api/edith')).sort(), Object.values(P).sort());
});

test('through the CLI: its help names the AI-start warning and a bad option exits 2 without touching the browser', async () => {
    const chrome = await fakeChrome();
    try {
        const help = await cli(['store-decoration', '--help'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(help.code, 0);
        for (const word of ['--view', 'pageWouldStartAiOnOpen', 'ai_generate_type', 'legacy']) assert.ok(help.stdout.includes(word), word);
        const bad = await cli(['store-decoration', '--view', 'publish'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(bad.code, 2);
        assert.equal(chrome.count(), 0);
    } finally {
        await chrome.close();
    }
});

// ════════ edges found by the mutation check ════════

test('--raw with nothing to return is neither sensitive nor warned; each kind of entry alone makes it so (a classification, a topic, a series, a conflicting coupon name)', async () => {
    const warned = (r) => r.h.notes.some((n) => /\[RAW\]/.test(n));
    for (const view of ['all', 'category', 'coupon', 'legacy', 'tabs']) {
        const r = await runWith({ view, raw: true }, {});
        assert.deepEqual([view, r.out.sensitive, warned(r)], [view, false, false]);
    }
    const coupon = await runWith({ view: 'coupon', raw: true }, { renewal: true });
    assert.deepEqual([coupon.out.sensitive, warned(coupon)], [false, false], 'a coupon read with no conflicting name returns no entry');
    const topicOnly = await runWith({ view: 'legacy', raw: true }, { topics: [{ name: TOPIC_NAME }] });
    assert.deepEqual([topicOnly.out.sensitive, warned(topicOnly)], [true, true]);
    const seriesOnly = await runWith({ view: 'legacy', raw: true }, { series: [{ name: SERIES_NAME }] });
    assert.equal(seriesOnly.out.sensitive, true);
    const tree = await runWith({ view: 'category', raw: true }, { hasClassification: true, tree: TREE });
    assert.equal(tree.out.sensitive, true);
    const quiet = await runWith({ view: 'legacy' }, { topics: [{ name: TOPIC_NAME }] });
    assert.deepEqual([quiet.out.sensitive, warned(quiet)], [false, false], 'rows read without --raw are counted, not returned');
});

test('one classification is a classification (no disagreement with the tips); the AI state of the two reads must agree on every part', async () => {
    const one = await runWith({ view: 'category' }, { hasClassification: true, tree: [TREE[0]] });
    assert.equal(one.r.problems.some((p) => /has_classification/.test(p)), false);
    const proc = await runWith({ view: 'category' }, { ai: { ai_processing: true }, infosOverride: { ai_status: { ai_button_enabled: true, ai_processing: false, ai_generate_type: 2 } } });
    assert.equal(proc.r.checks.find((c) => /AI state/.test(c.name)).ok, false);
    const btn = await runWith({ view: 'category' }, { ai: { ai_button_enabled: false }, infosOverride: { ai_status: { ai_button_enabled: true, ai_processing: false, ai_generate_type: 2 } } });
    assert.equal(btn.r.checks.find((c) => /AI state/.test(c.name)).ok, false);
    const same = await runWith({ view: 'category' }, {});
    assert.equal(same.r.checks.find((c) => /AI state/.test(c.name)).ok, true);
});
