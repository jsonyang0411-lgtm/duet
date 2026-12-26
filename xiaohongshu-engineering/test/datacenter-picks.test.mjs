// The picks of the 数据中心 views that the rows can be held to (第十六轮): the category of the 商品排行 and the 商品评价 (checked first against the page's own options, then on every
// row — the rows carry both category names), the item search of the 商品评价, the 直播商品 and the 实时商品, the contract channel of the 直播商品. Against the simulated gateway,
// whose rows echo the values they were asked with, as the platform's do (test/support/datacenter-platform.mjs ECHO); cfg.noEcho is a platform that ignored the filter.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as itemCmd from '../src/commands/item-data.mjs';
import * as serviceCmd from '../src/commands/service-data.mjs';
import * as liveCmd from '../src/commands/live-data.mjs';
import * as goodsCmd from '../src/commands/goods-data.mjs';
import { gateway, harness } from './support/datacenter-platform.mjs';
import { readItemCategories } from '../src/ark/datacenter-endpoints.mjs';

const runWith = async (cmd, opts, cfg = {}) => { const h = harness(gateway(cfg)); const out = await cmd.run(opts, h.ctx); return { out, h, r: out.result }; };
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const pick = (r, name) => r.filtersChecked.find((f) => f.filter === name);
const blockOf = (r, name) => r.sections.find((s) => s.name === name).blocks[0];
const filterOf = (x) => x.body.requestBody.blockElements[0].filterMap;

test('item-data --category: the page\'s category options are read first; the names are sent as the page sends them and held to on every row', async () => {
    const { h, r } = await runWith(itemCmd, { category: '女装/女士精品', subcategory: 'T恤', sections: ['categories', 'items'] });
    assert.deepEqual(h.seen.map((x) => `${x.method} ${x.path}`), ['GET business_data/item/catagory', 'POST butterfly/data']);
    assert.match(h.seen[0].search, /^\?date=2026-09-28$/, 'yesterday, as the page asks it');
    assert.deepEqual([filterOf(h.seen[1]).firstCategoryName, filterOf(h.seen[1]).secondCategoryName], ['女装/女士精品', 'T恤']);
    assert.deepEqual(blockOf(r, 'categories').rows.map((c) => [c.name, c.children.length]), [['女装/女士精品', 2], ['服饰配件/皮带/帽子/围巾', 1]]);
    assert.deepEqual([pick(r, 'category').verdict, pick(r, 'category').rows_checked], ['verified', 3]);
    assert.deepEqual([pick(r, 'subcategory').verdict, pick(r, 'subcategory').rows_checked], ['verified', 3]);
    // without a category, the page sends no category key at all
    const plain = await runWith(itemCmd, { sections: ['items'] });
    assert.equal('firstCategoryName' in filterOf(plain.h.seen[0]), false);
    assert.equal(plain.h.seen.length, 1, 'the options are read only for a category pick');
});

test('item-data --category: a category the page does not offer, or a second level not under it, stops the run after the options alone; a second level needs its first', async () => {
    const h = harness(gateway());
    await assert.rejects(() => itemCmd.run({ category: '男装' }, h.ctx), (e) => e.code === 'NOT_FOUND' && /category 男装 is not in the category options \(2 category\(s\)\)/.test(e.message));
    assert.deepEqual(h.seen.map((x) => x.path), ['butterfly/data', 'business_data/item/catagory'], 'the overall, then the options — and nothing more: the ranking was never asked with it');
    const h2 = harness(gateway());
    await assert.rejects(() => itemCmd.run({ category: '女装/女士精品', subcategory: '帽子' }, h2.ctx), (e) => e.code === 'NOT_FOUND' && /subcategory 帽子 is not under category 女装\/女士精品 \(2 option\(s\) there\)/.test(e.message));
    assert.equal(h2.seen.filter((x) => x.path === 'butterfly/data' && filterOf(x).firstCategoryName).length, 0);
    const h3 = harness(gateway());
    await assert.rejects(() => itemCmd.run({ subcategory: 'T恤' }, h3.ctx), usage);
    assert.equal(h3.seen.length, 0);
    const ignored = harness(gateway({ noEcho: true }));
    await assert.rejects(() => itemCmd.run({ category: '女装/女士精品', sections: ['categories', 'items'] }, ignored.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /firstCategoryName = the category asked/.test(e.message));
});

test('service-data comment: the item search and the category of the 商品评价, as the page sends them (keys always present, empty when not picked)', async () => {
    const { h, r } = await runWith(serviceCmd, { view: 'comment', item: 'itemId-2', category: '服饰配件/皮带/帽子/围巾', sections: ['categories', 'items'] });
    const f = filterOf(h.seen.find((x) => x.path === 'butterfly/data'));
    assert.deepEqual([f.idOrName, f.firstCategoryName, f.secondCategoryName], ['itemId-2', '服饰配件/皮带/帽子/围巾', '']);
    assert.deepEqual([pick(r, 'category').verdict, pick(r, 'item').verdict, pick(r, 'item').rows_checked], ['verified', 'partial', 1], 'the rows carry the id, not the name: one row holds the id asked, the others are listed as not checkable');
    const plain = await runWith(serviceCmd, { view: 'comment', sections: ['items'] });
    assert.deepEqual([filterOf(plain.h.seen[0]).firstCategoryName, filterOf(plain.h.seen[0]).secondCategoryName, filterOf(plain.h.seen[0]).idOrName], ['', '', '']);
});

test('live-data overview: the 直播商品 search and contract channel; the channel echoed on every row, the search on the rows that carry the text', async () => {
    const { h, r } = await runWith(liveCmd, { view: 'overview', item: 'ItemName-1', 'contract-channel': '店播', sections: ['items'] });
    assert.deepEqual([filterOf(h.seen[0]).itemIdName, filterOf(h.seen[0]).contractChannel], ['ItemName-1', '店播']);
    assert.deepEqual([pick(r, 'contract-channel').verdict, pick(r, 'contract-channel').rows_checked], ['verified', 3]);
    assert.equal(pick(r, 'item').rows_checked, 1);
    await assert.rejects(() => liveCmd.run({ view: 'overview', 'contract-channel': '品牌播' }, harness(gateway()).ctx), usage);
    const big = await runWith(liveCmd, { view: 'overview', sections: ['items'], 'page-size': '50' });
    assert.equal(big.h.seen[0].body.requestBody.blockElements[0].size, 50);
    await assert.rejects(() => liveCmd.run({ view: 'overview', sections: ['items'], 'page-size': '51' }, harness(gateway()).ctx), usage);
});

test('goods-data realtime --item: the page\'s search box (filterValue); each returned item is checked on its id or name', async () => {
    const { h, r } = await runWith(goodsCmd, { view: 'realtime', item: 'ITEM-NAME-1' }, { realtimeCount: 12 });
    assert.match(h.seen[0].search, /&filterValue=ITEM-NAME-1$/);
    assert.deepEqual([pick(r, 'item').verdict, pick(r, 'item').rows_checked], ['verified', 4], 'ITEM-NAME-1, -10, -11, -12');
    const id = await runWith(goodsCmd, { view: 'realtime', item: 'ITEM3' }, { realtimeCount: 12 });
    assert.deepEqual(blockOf(id.r, 'items').rows.map((x) => x.itemId), ['ITEM3']);
});

test('the category options are read strictly: a first level whose second levels are not a list of names is a changed answer', () => {
    assert.deepEqual(readItemCategories({ response: { success: true }, catagorys: { 甲: ['乙'] } }), [{ name: '甲', children: ['乙'] }]);
    for (const bad of [{ 甲: '乙' }, { 甲: [1] }, { 甲: null }]) assert.throws(() => readItemCategories({ response: { success: true }, catagorys: bad }), (e) => e.code === 'SCHEMA_MISMATCH' && /are not a list of names/.test(e.message), JSON.stringify(bad));
    assert.throws(() => readItemCategories({ response: { success: true } }), (e) => e.code === 'SCHEMA_MISMATCH' && /no catagorys map/.test(e.message));
});
