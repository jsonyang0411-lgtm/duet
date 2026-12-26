// `channel-items` (read only) against the simulated platform of test/support/channel-item-platform.mjs: the 渠道商品 list, the 创建渠道品 main-item picker (--pick), one channel item read from
// its own publish_render, and a main item's channel view (what a create from it would be held to). Asserted: the requests made, what is shown (prices in 分 with the 元 beside, which fields are customised, the rules), the
// strictness of the reads (a list that ignores the view, a changed answer), that nothing writes, that the render views take the page transport only, and that nothing private is printed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/channel-items.mjs';
import { followingOf } from '../src/commands/channel-items.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, usage } from './support/http-harness.mjs';
import { MAIN, MAIN2, PATHS, SELLER, SHORT, SKU1, SKU2, TITLE, id24, mainItem, platform } from './support/channel-item-platform.mjs';

const channel = (over = {}) => ({
    itemId: id24('n', 1), origItemId: MAIN, name: TITLE, shortTitle: SHORT, customFields: ['TITLE'], checkStatus: 2, deleted: false,
    skus: [{ skuId: id24('k', 1), origSkuId: SKU1, price: 2990, color: '红', size: 'M' }, { skuId: id24('k', 2), origSkuId: SKU2, price: 3990, color: '蓝', size: 'L' }], ...over,
});
const run = async (opts, cfg = {}, ctxPatch) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    if (ctxPatch) Object.assign(h.ctx, ctxPatch);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.split('/').pop()}`);
const clean = (r) => { const text = JSON.stringify(r); for (const s of [SELLER, 'xsec', 'INVITE']) assert.equal(text.includes(s), false, `${s} must not be printed`); };

test('followingOf: a field is the seller\'s own when its first token is in channelItemCustomFields, else it follows the main item; null when the item has no such list', () => {
    assert.deepEqual(followingOf([]), { title: 'follows the main item', shortTitle: 'follows the main item', price: 'follows the main item' });
    assert.deepEqual(followingOf(['TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX']), { title: 'customised', shortTitle: 'follows the main item', price: 'customised' });
    assert.deepEqual(followingOf(['SHORT_TITLE']), { title: 'follows the main item', shortTitle: 'customised', price: 'follows the main item' });
    assert.equal(followingOf(null), null);
});

test('the list: the 渠道商品 view (is_channel true), each row names its main item and its audit state in words; nothing is written', async () => {
    const { r, h, st } = await run({}, { channels: [channel(), channel({ itemId: id24('n', 2), origItemId: MAIN2, checkStatus: 1 })], mains: [mainItem(), mainItem({ itemId: MAIN2 })] });
    assert.deepEqual(seq(h), ['POST search_item_v2']);
    assert.deepEqual(h.seen[0].body.search_filter, { card_type: 1, is_channel: true });
    assert.deepEqual([r.view, r.tab, r.total, r.read, r.complete, r.problems], ['list', 'all', 2, 2, true, []]);
    assert.deepEqual(r.items.map((i) => [i.item_id, i.mainItemId, i.auditStatus, i.is_channel, i.orig_item_id]), [[id24('n', 1), MAIN, '审核中', true, MAIN], [id24('n', 2), MAIN2, '通过', true, MAIN2]]);
    assert.equal(r.units, 'prices are 分 as the platform sends them');
    assert.equal(st.writes.length, 0);
    assert.equal(isReadRequest('POST', PATHS.list), true);
    clean(r);
});

test('the list: --tab and --keyword go into the filter, --raw returns the rows as sent, an unknown tab is refused before anything is read', async () => {
    const a = await run({ tab: 'shelf', keyword: '短袖' }, { channels: [channel()] });
    assert.deepEqual(a.h.seen[0].body.search_filter, { card_type: 2, is_channel: true, whole_keywords: '短袖' });
    assert.equal(a.r.tabLabel, '在售');
    const raw = await run({ raw: true }, { channels: [channel()] });
    assert.equal(raw.r.items[0].is_channel, true);
    assert.ok('check_status' in raw.r.items[0] && 'sku_count' in raw.r.items[0], 'every field of the row');
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ tab: 'nope' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

test('the list: an empty --tab is an unknown tab (a usage error before anything is read), not the default one', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ tab: '' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
    assert.equal((await run({}, { channels: [channel()] })).r.tab, 'all', 'no --tab at all is the all tab');
});

test('the list: a platform that ignores the view (it answers a main item) is not believed — the channel filter was not applied', async () => {
    const h = harness(platform({ channels: [channel()], listIgnoresView: true }).handler);
    await assert.rejects(() => cmd.run({}, h.ctx), (e) => mismatch(e) && /is not a channel item .*the channel filter was not applied/.test(e.message));
});

test('the list: it reads over HTTP as well (the plain list needs no page signature)', async () => {
    const { r } = await run({ transport: 'http' }, { channels: [channel()] });
    assert.equal(r.items.length, 1);
});

test('--item-id: one channel item from its own render — title, short title, which fields are customised, the main item, every SKU with its price in 分 and 元, the list row, whether it can be edited', async () => {
    const { r, h, st } = await run({ 'item-id': id24('n', 1) }, { channels: [channel()] });
    assert.deepEqual(seq(h), ['POST publish_render', 'POST search_item_v2']);
    assert.deepEqual(JSON.parse(h.seen[0].body.data), { publishType: 2, sourceType: 1, itemId: id24('n', 1) });
    assert.deepEqual(h.seen[1].body.search_filter, { card_type: 1, is_channel: true, item_ids: [id24('n', 1)] });
    assert.deepEqual([r.view, r.itemId, r.mainItemId, r.isChannel, r.title, r.shortTitle, r.customFields], ['item', id24('n', 1), MAIN, true, TITLE, SHORT, ['TITLE']]);
    assert.deepEqual(r.following, { title: 'customised', shortTitle: 'follows the main item', price: 'follows the main item' });
    assert.deepEqual(r.skus.map((s) => [s.skuId, s.mainSkuId, s.price, s.priceYuan, s.available, s.buyable, s.stock]), [[id24('k', 1), SKU1, 2990, '29.90', true, true, 100], [id24('k', 2), SKU2, 3990, '39.90', true, true, 100]]);
    assert.deepEqual([r.stockType, r.imageCount, r.descriptionImageCount], [1, 3, 2]);
    assert.deepEqual([r.list.listed, r.list.check_status, r.list.auditStatus, r.list.sku_count, r.list.deleted], [true, 2, '审核中', 2, false]);
    assert.deepEqual([r.edit.blocked, r.edit.unsupported], [[], []]);
    assert.deepEqual(r.edit.titleRule, { min: 16, max: 60, weighted: true, message: '商品标题不能包含特殊表情' });
    assert.deepEqual(r.edit.shortTitleRule, { min: 12, max: 24, weighted: true, message: '仅支持汉字、字母、数字和部分特殊字符' });
    assert.deepEqual(r.edit.price, { minFen: 10, maxFen: 10000000, minYuan: '0.10', maxYuan: '100000.00' });
    assert.equal(st.writes.length, 0);
    clean(r);
});

test('--item-id: what the tool cannot edit is said (a lock, an audit record, a main item given instead of a channel item); an item the list does not carry is told', async () => {
    const locked = await run({ 'item-id': id24('n', 1) }, { channels: [{ ...channel(), item: { lockInfoList: [{ lockField: 'PRICE' }], auditStatusList: [2] } }] });
    assert.ok(locked.r.edit.unsupported.some((m) => /locks/.test(m)) && locked.r.edit.unsupported.some((m) => /audit \/ punishment/.test(m)));
    const main = await run({ 'item-id': MAIN }, {});
    assert.equal(main.r.isChannel, false);
    assert.match(main.r.edit.blocked[0], /not a channel item/);
    assert.deepEqual(main.r.list, { listed: false }, 'the main item is not in the channel view of the list');
    assert.equal(main.r.following, null);
    const gone = await run({ 'item-id': id24('n', 1) }, { channels: [channel({ deleted: true })] });
    assert.equal(gone.r.list.deleted, true);
});

test('--main-item: its channel items, whether the page would let a new one be made and whether this tool builds it, the three rules and the SKU price table', async () => {
    const { r, h, st } = await run({ 'main-item': MAIN }, { channels: [channel(), channel({ itemId: id24('n', 2), deleted: true })] });
    assert.deepEqual(seq(h), ['POST publish_render', 'POST check_freeze', 'POST get_common_config', 'POST search_item_v2']);
    assert.deepEqual(JSON.parse(h.seen[0].body.data), { publishType: 2, sourceType: 1, isChannelCreate: true, itemId: MAIN });
    assert.deepEqual([r.view, r.mainItemId, r.channelItems, r.channelItemsDeleted], ['main-item', MAIN, [id24('n', 1)], 1]);
    assert.deepEqual(r.create, { pageAllows: true, blocked: [], toolBuilds: true, unsupported: [] });
    assert.deepEqual(r.rules.title, { min: 16, max: 60, weighted: true, message: '商品标题不能包含特殊表情' });
    assert.deepEqual(r.rules.shortTitle, { min: 12, max: 24, weighted: true, message: '仅支持汉字、字母、数字和部分特殊字符' });
    assert.deepEqual(r.rules.price, { minFen: 10, maxFen: 10000000, minYuan: '0.10', maxYuan: '100000.00' });
    assert.deepEqual(r.main.skus.map((s) => [s.skuId, s.priceYuan, s.stock]), [[SKU1, '29.90', 100], [SKU2, '39.90', 100]]);
    assert.equal('customFields' in r.main, false, 'a main item has no customised fields to show');
    assert.equal(st.writes.length, 0);
    clean(r);
});

test('--main-item: the page\'s refusals and the shapes this tool does not build are listed, not hidden', async () => {
    const limit = await run({ 'main-item': MAIN }, { mains: [mainItem({ reachLimit: true })] });
    assert.deepEqual([limit.r.create.pageAllows, limit.r.create.toolBuilds], [false, false]);
    assert.match(limit.r.create.blocked[0], /主商品的渠道商品数量已达上限/);
    const brand = await run({ 'main-item': MAIN }, { mains: [mainItem({ item: { brandId: 9 } })] });
    assert.deepEqual([brand.r.create.pageAllows, brand.r.create.toolBuilds], [true, false]);
    assert.match(brand.r.create.unsupported[0], /has a brand/);
    const frozen = await run({ 'main-item': MAIN }, { seller: { sellerFreeze: true } });
    assert.match(frozen.r.create.blocked[0], /您的店铺被冻结/);
});

test('the render views take the page transport only: HTTP is refused before anything is read (the platform answers 406 to an unsigned render); the views are told apart', async () => {
    for (const opts of [{ 'item-id': id24('n', 1), transport: 'http' }, { 'main-item': MAIN, transport: 'http' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run(opts, h.ctx), (e) => usage(e) && /publish_render.*(406|signature)/.test(e.message), JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h2 = harness(() => { throw new Error('nothing should be sent'); });
    h2.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ 'main-item': MAIN }, h2.ctx), usage);
    assert.equal(h2.seen.length, 0);
    for (const opts of [{ 'item-id': id24('n', 1), 'main-item': MAIN }, { 'item-id': 'short' }, { 'main-item': 'short' }, { 'item-id': id24('n', 1), tab: 'all' }, { 'main-item': MAIN, keyword: 'x' }, { 'item-id': id24('n', 1), raw: true }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run(opts, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
});

test('a changed answer is not read over: an empty render is the page\'s uninitialised form; a list that carries another item than the one asked for is a filter that was not applied', async () => {
    const p = platform({ channels: [channel()] });
    const h = harness((r) => {
        const out = p.handler(r);
        if (r.pathname === PATHS.list && r.body.search_filter.item_ids) {
            return { ...out, data: { ...out.data, items: [{ ...out.data.items[0], item_id: id24('z', 1) }], total: 1 } };
        }
        return out;
    });
    await assert.rejects(() => cmd.run({ 'item-id': id24('n', 1) }, h.ctx), (e) => mismatch(e) && /item_ids filter was not applied/.test(e.message));
    const h2 = harness(platform({}).handler);
    await assert.rejects(() => cmd.run({ 'item-id': id24('n', 9) }, h2.ctx), (e) => mismatch(e) && /productDetail is empty/.test(e.message));
});

test('through the CLI: the command is listed, documented and takes its options; bad options exit 2 without touching the browser', async () => {
    const chrome = await fakeChrome();
    try {
        assert.match((await cli(['--help'], {})).stdout, /\n  channel-items /);
        assert.match((await cli(['channel-items', '--help'], {})).stdout, /xhs channel-items .*商品管理 → 渠道商品 \(read only\)/);
        assert.match((await cli(['channel-items', '--help'], {})).stdout, /--pick .*创建渠道品 main-item picker/);
        for (const argv of [['channel-items', '--item-id', 'short'], ['channel-items', '--main-item', MAIN, '--item-id', id24('n', 1)], ['channel-items', '--bogus'],
            ['channel-items', '--pick', '--item-id', id24('n', 1)], ['channel-items', '--pick', '--main-item', MAIN], ['channel-items', '--pick', '--tab', 'shelf']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const http = await cli(['channel-items', '--main-item', MAIN, '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
    } finally { await chrome.close(); }
});

test('the single-item list read asks for a page of one; the ids are checked with the command\'s own words before anything is read', async () => {
    const { h } = await run({ 'item-id': id24('n', 1) }, { channels: [channel()] });
    assert.equal(h.seen[1].body.page_size, 1);
    assert.equal(h.seen[1].body.page_no, 1);
    for (const [opts, re] of [[{ 'item-id': 'short' }, /--item-id is the channel item's id/], [{ 'main-item': 'short' }, /--main-item is the main item's id/]]) {
        const hh = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run(opts, hh.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(opts));
        assert.equal(hh.seen.length, 0);
    }
});

test('the list view asks for the channel view of the first tab by default and validates a tab before the browser is touched', async () => {
    const { h, r } = await run({}, { channels: [channel()] });
    assert.deepEqual([h.seen[0].body.search_filter.card_type, h.seen[0].body.search_filter.is_channel, r.tab, r.keyword], [1, true, 'all', null]);
    const { r: withKeyword } = await run({ keyword: '短袖' }, { channels: [channel()] });
    assert.equal(withKeyword.keyword, '短袖');
});

test('the main item\'s channel items are read whole or not at all: an answer with no list and no total of 0, or fewer rows than the total, is not read over', async () => {
    const p = platform({ channels: [channel()] });
    const hNo = harness((r) => (r.pathname === PATHS.list && !r.body.search_filter.item_ids ? { code: 0, success: true, msg: '成功', data: {} } : p.handler(r)));
    await assert.rejects(() => cmd.run({ 'main-item': MAIN }, hNo.ctx), (e) => mismatch(e) && /no "items" field/.test(e.message));
    const hShort = harness((r) => {
        const out = p.handler(r);
        return r.pathname === PATHS.list && !r.body.search_filter.item_ids ? { ...out, data: { ...out.data, total: 5 } } : out;
    });
    await assert.rejects(() => cmd.run({ 'main-item': MAIN }, hShort.ctx), (e) => mismatch(e) && /could not be read completely/.test(e.message));
});

test('the list: filtersChecked — is_channel is held to every row, the order to the rows as they came, the tab by its page label where a row field names it, the keyword by the text a row shows; a filter the platform did not apply is listed, not hidden', async () => {
    const chs = [channel(), channel({ itemId: id24('n', 2), origItemId: MAIN2, checkStatus: 1 })];
    const mains = [mainItem(), mainItem({ itemId: MAIN2 })];
    const a = await run({}, { channels: chs, mains });
    assert.deepEqual(a.r.filtersChecked.map((f) => [f.filter, f.verdict, f.rows_checked]), [['is_channel', 'verified', 2], ['order', 'verified', 1]], 'no tab and no keyword: nothing else was asked');
    // --tab auditing is check_status 2 by the page's label; the simulated platform ignores the tab and answers both rows, so the row that reads 通过 is listed as not matching the label
    const t = (await run({ tab: 'auditing' }, { channels: chs, mains })).r.filtersChecked.find((f) => f.filter === 'tab');
    assert.deepEqual([t.asked, t.verdict, t.strength, t.rows_checked, t.rows_unverifiable], ['auditing', 'partial', 'partial', 1, 1], 'a rule that is only the page\'s label is never "verified"');
    assert.match(t.unverifiable[0].detail, /check_status of the row is 1, which is not what the tab's label says \(check_status is 2 \(审核中\)\)/);
    // the other tabs named after a row field
    const field = async (tab) => (await run({ tab }, { channels: chs, mains })).r.filtersChecked.find((f) => f.filter === 'tab');
    assert.deepEqual([(await field('audit-resolve')).rows_checked, (await field('audit-reject')).rows_checked, (await field('freeze')).rows_checked], [1, 0, 0]);
    assert.equal((await field('freeze')).verdict, 'unverified', 'no row is frozen: nothing was checked');
    // a tab with no row field is asked and unchecked
    const shelf = await field('shelf');
    assert.deepEqual([shelf.asked, shelf.verdict, shelf.unverifiable[0].reason, shelf.unverifiable[0].rows], ['shelf', 'unverified', 'no_row_check', 2]);
    assert.match(shelf.unverifiable[0].detail, /no field of a row names the tab "shelf"/);
    // the keyword: the simulated list ignores it; the rows that show the text are checked, the rest are listed
    const hit = (await run({ keyword: TITLE }, { channels: chs, mains })).r.filtersChecked.find((f) => f.filter === 'keyword');
    assert.deepEqual([hit.verdict, hit.rows_checked, hit.rows_unverifiable], ['verified', 2, 0]);
    const miss = (await run({ keyword: 'zzz' }, { channels: chs, mains })).r.filtersChecked.find((f) => f.filter === 'keyword');
    assert.deepEqual([miss.verdict, miss.rows_checked, miss.rows_unverifiable], ['unverified', 0, 2], 'a platform that ignored the keyword answers rows that do not show it: they are listed');
    const blank = await run({ keyword: '' }, { channels: chs, mains });
    assert.equal(blank.r.filtersChecked.some((f) => f.filter === 'keyword'), false, 'an empty keyword is not a filter');
    assert.equal(blank.r.keyword, '', 'what was asked is shown as asked: an empty text, not "no keyword"');
    assert.equal((await run({}, { channels: chs, mains })).r.keyword, null);
    // a list that came newest-last is not "ordered": the platform did not apply the order
    const p = platform({ channels: chs, mains });
    const reversed = harness((r) => {
        const out = p.handler(r);
        return r.pathname === PATHS.list ? { ...out, data: { ...out.data, items: out.data.items.map((row, i) => ({ ...row, create_time: 1000 + i })) } } : out;
    });
    const o = (await cmd.run({}, reversed.ctx)).result.filtersChecked.find((f) => f.filter === 'order');
    assert.deepEqual([o.verdict, o.rows_checked, o.rows_unverifiable], ['unverified', 0, 1]);
    assert.match(o.unverifiable[0].detail, /a row is newer than the one before it/);
});

test('the list: an empty list — no channel items, or no row for the tab or text — is an empty result (the platform leaves the list key out when the total is 0) that says nothing was checked; any other missing list is a changed answer', async () => {
    const e = await run({}, { channels: [], mains: [mainItem()] });
    assert.deepEqual([e.r.total, e.r.read, e.r.complete, e.r.items], [0, 0, true, []]);
    assert.deepEqual(e.r.filtersChecked.map((f) => [f.filter, f.verdict]), [['is_channel', 'unverified'], ['order', 'unverified']]);
    assert.ok(e.r.filtersChecked[0].unverifiable.some((u) => u.reason === 'no_rows'), 'an empty answer checks nothing, and says so');
    const k = await run({ keyword: 'zzz', tab: 'freeze' }, { channels: [], mains: [mainItem()] });
    assert.deepEqual(k.r.filtersChecked.map((f) => [f.filter, f.verdict]), [['is_channel', 'unverified'], ['tab', 'unverified'], ['keyword', 'unverified'], ['order', 'unverified']]);
    for (const data of [{ total: 3 }, {}, { items: null, total: 0 }]) {
        const h = harness(() => ({ code: 0, success: true, msg: '成功', data }));
        await assert.rejects(() => cmd.run({}, h.ctx), mismatch, JSON.stringify(data));
    }
});

test('the list: a row that is null is a changed answer (SCHEMA_MISMATCH), not an internal error — in the list and in the picker', async () => {
    for (const opts of [{}, { pick: true }]) {
        const h = harness(() => ({ code: 0, success: true, msg: '成功', data: { total: 1, items: [null] } }));
        await assert.rejects(() => cmd.run(opts, h.ctx), mismatch, JSON.stringify(opts));
    }
});

test('--raw (the list and --pick): the rows as sent carry the seller\'s id and a share token, so the result is marked sensitive and [RAW] goes to stderr; neither without --raw or without rows', async () => {
    const a = await run({ raw: true }, { channels: [channel()] });
    assert.equal(a.out.sensitive, true);
    assert.ok(a.h.notes.some((n) => /^\[RAW\].*seller/.test(n)), 'the warning names what the rows carry');
    assert.ok(JSON.stringify(a.r.items).includes(SELLER), 'the raw rows do carry it — that is why the result is sensitive');
    const b = await run({}, { channels: [channel()] });
    assert.equal(b.out.sensitive, false);
    assert.equal(b.h.notes.some((n) => /\[RAW\]/.test(n)), false);
    const none = await run({ raw: true }, { channels: [] });
    assert.equal(none.out.sensitive, false, 'no rows, nothing sensitive');
    const p = await run({ pick: true, raw: true }, { mains: [mainItem()] });
    assert.equal(p.out.sensitive, true);
    assert.ok(p.h.notes.some((n) => /^\[RAW\]/.test(n)));
    const q = await run({ pick: true }, { mains: [mainItem()] });
    assert.equal(q.out.sensitive, false);
    assert.equal(q.h.notes.some((n) => /\[RAW\]/.test(n)), false, 'without --raw the picker says nothing about raw rows');
    // --raw with no row to show: nothing sensitive, and no warning about rows that are not there
    const noPick = await run({ pick: true, raw: true, keyword: 'no such text' }, { mains: [mainItem()] });
    assert.deepEqual([noPick.out.sensitive, noPick.r.items, noPick.h.notes.some((n) => /\[RAW\]/.test(n))], [false, [], false]);
    const noneList = await run({ raw: true }, { channels: [] });
    assert.equal(noneList.h.notes.some((n) => /\[RAW\]/.test(n)), false);
});

test('a list that is not read completely says so on stderr ([INCOMPLETE]) and in the result, and still exits 0 — the project\'s reads; one that is read completely says nothing', async () => {
    const cfg = { channels: [channel(), channel({ itemId: id24('n', 2), origItemId: MAIN2 })], mains: [mainItem(), mainItem({ itemId: MAIN2 })] };
    const a = await run({ 'page-size': '1' }, cfg);
    assert.deepEqual([a.r.read, a.r.total, a.r.complete, a.r.stop], [1, 2, false, 'page-cap']);
    assert.ok(a.h.notes.some((n) => /^\[INCOMPLETE\] channel items: read 1 of 2 rows/.test(n)));
    const p = await run({ pick: true, 'page-size': '1' }, cfg);
    assert.ok(p.h.notes.some((n) => /^\[INCOMPLETE\] main-item picker: read 1 of 2 rows/.test(n)));
    for (const opts of [{ all: true, 'page-size': '1' }, { pick: true, all: true, 'page-size': '1' }]) {
        const whole = await run(opts, cfg);
        assert.equal(whole.h.notes.some((n) => /INCOMPLETE/.test(n)), false, JSON.stringify(opts));
    }
    assert.match(cmd.help, /Exit codes: 0 read \(also a list that is not complete\), 1 no answer, 2 usage, 77 login/);
});

// ════════ --pick: the 创建渠道品 main-item picker ════════

test('--pick: one read of the drawer\'s own request (card_type 14, is_channel false), a row per main item with the drawer\'s columns — the channel item count only where channelInfo says so — and nothing is written', async () => {
    const { r, h, st } = await run({ pick: true }, { mains: [mainItem(), mainItem({ itemId: MAIN2 })], channels: [channel(), channel({ itemId: id24('n', 2), deleted: true })] });
    assert.deepEqual(seq(h), ['POST search_item_v2']);
    assert.deepEqual(h.seen[0].body, {
        page_no: 1, page_size: 20, search_order: { sort_field: 'create_time', order: 'desc' }, search_filter: { card_type: 14, is_channel: false }, search_item_detail_option: {},
    });
    assert.deepEqual([r.view, r.keyword, r.total, r.read, r.pages, r.complete, r.problems], ['pick', null, 2, 2, 1, true, []]);
    assert.deepEqual(r.items.map((i) => [i.itemId, i.channelItemCount, i.price.minYuan, i.price.maxYuan, i.stock, i.sales30, i.salesTotal]), [[MAIN, 1, '29.90', '39.90', 30, 0, 0], [MAIN2, 0, '29.90', '39.90', 30, 0, 0]]);
    assert.equal(r.items[0].itemName, TITLE);
    assert.equal(r.items[0].next, `xhs channel-items --main-item ${MAIN}   (the create page's gates for it, and whether this tool builds it)`);
    assert.deepEqual(r.filtersChecked.map((f) => [f.filter, f.verdict, f.rows_checked]), [['is_channel', 'verified', 2], ['card_type', 'unverified', 0], ['order', 'verified', 1]]);
    assert.match(r.semantics.sales30, /近30天支付成功的订单总数/);
    assert.match(r.semantics.channelItemCount, /without channelInfo has no channel items/);
    assert.match(r.units, /prices are 分.*milliseconds/);
    assert.equal(st.writes.length, 0);
    assert.equal(isReadRequest('POST', PATHS.list), true);
    clean(r);
});

test('--pick --keyword: the text goes into whole_keywords; the rows that show it are checked; an answer with no rows says nothing was checked', async () => {
    const a = await run({ pick: true, keyword: MAIN }, { mains: [mainItem(), mainItem({ itemId: MAIN2 })] });
    assert.equal(a.h.seen[0].body.search_filter.whole_keywords, MAIN);
    assert.deepEqual([a.r.keyword, a.r.total, a.r.items.map((i) => i.itemId)], [MAIN, 1, [MAIN]]);
    const kw = a.r.filtersChecked.find((f) => f.filter === 'keyword');
    assert.deepEqual([kw.verdict, kw.rows_checked, kw.rows_unverifiable], ['verified', 1, 0]);
    const none = await run({ pick: true, keyword: 'no such text' }, { mains: [mainItem()] });
    assert.deepEqual([none.r.total, none.r.items, none.r.complete], [0, [], true]);
    const k0 = none.r.filtersChecked.find((f) => f.filter === 'keyword');
    assert.equal(k0.verdict, 'unverified');
    assert.ok(k0.unverifiable.some((u) => u.reason === 'no_rows'));
    const blank = await run({ pick: true, keyword: '' }, { mains: [mainItem()] });
    assert.deepEqual([blank.r.keyword, 'whole_keywords' in blank.h.seen[0].body.search_filter, blank.r.filtersChecked.some((f) => f.filter === 'keyword')], ['', false, false], 'an empty keyword is what was asked, is not sent and is not reported as a filter');
});

test('--pick: --page-size and --all page the picker (the page is 20, up to 100 is accepted); --raw returns the rows as sent, channelInfo included', async () => {
    const all = await run({ pick: true, all: true, 'page-size': '1' }, { mains: [mainItem(), mainItem({ itemId: MAIN2 })], channels: [channel()] });
    assert.deepEqual(all.h.seen.map((s) => [s.body.page_no, s.body.page_size]), [[1, 1], [2, 1]]);
    assert.deepEqual([all.r.total, all.r.read, all.r.pages, all.r.complete, all.r.stop], [2, 2, 2, true, 'total-reached']);
    const partial = await run({ pick: true, 'page-size': '1' }, { mains: [mainItem(), mainItem({ itemId: MAIN2 })] });
    assert.deepEqual([partial.r.total, partial.r.read, partial.r.complete], [2, 1, false]);
    const raw = await run({ pick: true, raw: true }, { mains: [mainItem()], channels: [channel()] });
    assert.deepEqual([raw.r.items[0].item_id, raw.r.items[0].channelInfo, raw.r.items[0].is_channel], [MAIN, { itemCount: 1 }, false]);
    const tooBig = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ pick: true, 'page-size': '101' }, tooBig.ctx), usage);
    assert.equal(tooBig.seen.length, 0);
});

test('--pick: a platform that ignores the view (it answers the channel items too) is not believed; so is a row without the drawer\'s columns', async () => {
    const h = harness(platform({ mains: [mainItem()], channels: [channel()], listIgnoresView: true }).handler);
    await assert.rejects(() => cmd.run({ pick: true }, h.ctx), (e) => mismatch(e) && /is not a main item .*the picker's filter was not applied/.test(e.message));
    const p = platform({ mains: [mainItem()] });
    const hs = harness((r) => {
        const out = p.handler(r);
        if (r.pathname === PATHS.list) delete out.data.items[0].sale_qty_info;
        return out;
    });
    await assert.rejects(() => cmd.run({ pick: true }, hs.ctx), (e) => mismatch(e) && /sale_qty_info/.test(e.message));
    const hn = harness((r) => (r.pathname === PATHS.list ? { code: 0, success: true, msg: '成功', data: { total: 0 } } : platform({}).handler(r)));
    await assert.rejects(() => cmd.run({ pick: true }, hn.ctx), (e) => mismatch(e) && /no "items" field/.test(e.message), 'an answer without the list key is a changed answer, not an empty picker');
});

test('--pick: it reads over HTTP as well (the list needs no page signature); it cannot be combined with another view or the channel list\'s tab, and nothing is sent then', async () => {
    const { r } = await run({ pick: true, transport: 'http' }, { mains: [mainItem()] });
    assert.equal(r.items.length, 1);
    for (const [opts, re] of [[{ pick: true, 'item-id': id24('n', 1) }, /--pick is a view of its own/], [{ pick: true, 'main-item': MAIN }, /--pick is a view of its own/], [{ pick: true, tab: 'shelf' }, /--tab belongs to the channel item list/]]) {
        const hh = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run(opts, hh.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(opts));
        assert.equal(hh.seen.length, 0);
    }
});

test('--main-item: a main item with more SKUs than the synchronous delete limit is not one this tool builds — the channel item could not be deleted again', async () => {
    const skus = Array.from({ length: 16 }, (_, i) => ({ skuId: id24('s', i + 1), price: 1000 + i, color: `色${i}`, size: 'M' }));
    const { r } = await run({ 'main-item': MAIN }, { mains: [mainItem({ skus })] });
    assert.deepEqual([r.create.pageAllows, r.create.toolBuilds], [true, false]);
    assert.match(r.create.unsupported.join(' '), /16 SKUs, more than the platform's synchronous limit of 15 for a delete/);
});
