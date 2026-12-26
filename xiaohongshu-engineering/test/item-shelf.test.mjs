// `item-shelf` (the 商品管理 list's 上架 / 下架) against a simulated platform: the shop's freeze state, the platform's synchronous limit, the item's list row, the item's SKU rows and
// batch_update_availability_v3, which sets the seller's switch of the SKUs it is given. Asserted: the page's body in both forms, the page's own refusals, the synchronous limit, what
// is judged (the switch) and what is only reported (buyable), what is read before and after, the outcomes that are not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_STATUS, PUNISH } from '../src/ark/item-write.mjs';
import { judgeShelf, readShelfWant, shelfBody, shelfGuards, shelfSideEffects, skusWithSwitch } from '../src/ark/shelf-write.mjs';
import { readItemRow, readSkuRows } from '../src/ark/item-write.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/item-shelf.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const SHELF = '/api/edith/product/batch_update_availability_v3';
const LISTP = '/api/edith/product/search_item_v2';
const SKUSP = '/api/edith/product/get_skus_by_item_ids';
const FREEZE = '/api/edith/product/check_freeze';
const CONFIG = '/api/edith/product/get_common_config';

const itemRow = (o = {}) => ({
    item_id: 'I1', item_freeze: false, deleted: false, is_channel: false, union_type: 0, contains_multi_package: false, is_item_attend_promotion: false, check_status: 1, item_punish_result: 1,
    sku_count: 3, buyable: false, on_shelf_sku_count: 0, min_membership_price: 0, max_membership_price: 0, item_lock_infos: [], item_name: 'SECRET-ITEM-NAME', ...o,
});
const skuRow = (id, o = {}) => ({
    skuId: id, itemId: 'I1', available: true, buyable: false, deleted: false, isPresale: false, ipq: 1, skuName: 'SECRET-SKU-NAME',
    basePriceInfo: { taxType: 0, originalPrice: 0, price: 1990, priceInfo: {}, includeTax: false }, ...o,
});
const threeSkus = (available = true) => ['S1', 'S2', 'S3'].map((id) => skuRow(id, { available }));

/**
 * The simulated platform. `write` decides what batch_update_availability_v3 does: 'apply' (default: the named SKUs, or all the item's non-deleted SKUs, get the switch), 'ignore',
 * 'first' (an item request reaches only the first SKU), or a function (state, body) for a stranger platform. A SKU is buyable when its switch is on AND `canBuy` is true.
 */
function platform({ item = itemRow(), skus = threeSkus(true), freeze = false, threshold = '15', write = 'apply', failData, answer, canBuy = false, listMissing = false, config, hideAfterWrite = false } = {}) {
    const st = { item, skus: skus.map((s) => ({ ...s })), writes: [], reads: [], hidden: false };
    const sync = () => { for (const s of st.skus) s.buyable = s.available && canBuy; st.item = { ...st.item, buyable: st.skus.some((s) => s.buyable), on_shelf_sku_count: st.skus.filter((s) => s.buyable).length }; };
    sync();
    const handler = (r) => {
        if (r.pathname === FREEZE) return ok({ response: { success: true, code: 200 }, sellerFreeze: freeze });
        if (r.pathname === CONFIG) return config ?? ok({ response: { success: true, msg: '', code: 0 }, configInfo: { SYNC_BATCH_THRESHOLD: threshold, PRODUCT_LIST_REFRESH_DELAY: '2000' } });
        if (r.pathname === LISTP) { st.reads.push(r.body); return ok({ items: listMissing || st.hidden ? [] : [st.item], item_ids: [], total: 1 }); }
        if (r.pathname === SKUSP) { st.reads.push(r.body); return ok({ skusMap: { [st.item.item_id]: st.skus } }); }
        if (r.pathname === SHELF) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, method: r.method });
            if (answer) return answer;
            const named = r.body.skuIds.length ? st.skus.filter((s) => r.body.skuIds.includes(s.skuId)) : st.skus.filter((s) => !s.deleted);
            if (typeof write === 'function') write(st, r.body);
            else if (write === 'apply') for (const s of named) s.available = r.body.available;
            else if (write === 'first') named.slice(0, 1).forEach((s) => { s.available = r.body.available; });
            sync();
            if (hideAfterWrite) st.hidden = true;
            return ok(failData ? { failData } : {});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const norm = (opts) => ({ 'item-id': 'I1', ...opts, ...(typeof opts['sku-id'] === 'string' ? { 'sku-id': [opts['sku-id']] } : {}) });
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(norm(opts), h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/product/', '')}`);
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const rows = (o = {}) => ({ item: readItemRow([itemRow(o.item)], 'I1'), skus: readSkuRows({ skusMap: { I1: o.skus ?? threeSkus(true) } }, 'I1') });
const want = (o = {}) => ({ available: false, itemId: 'I1', skuIds: [], ...o });

// ════════ the request ════════

test('readShelfWant / shelfBody: --item-id, --shelf on|off, optional --sku-id; the page\'s body in its key order, the unused id list []', () => {
    assert.deepEqual(readShelfWant({ 'item-id': 'I1', shelf: 'on' }, []), { available: true, itemId: 'I1', skuIds: [] });
    assert.deepEqual(readShelfWant({ 'item-id': ' I1 ', shelf: 'off' }, ['S1', 'S2']), { available: false, itemId: 'I1', skuIds: ['S1', 'S2'] });
    for (const [o, ids] of [[{}, []], [{ 'item-id': 'I1' }, []], [{ 'item-id': 'I1', shelf: 'up' }, []], [{ 'item-id': 'I1', shelf: 'ON' }, []], [{ shelf: 'on' }, []], [{ 'item-id': 'a b', shelf: 'on' }, []],
        [{ 'item-id': 'I1', shelf: 'on' }, ['S1', 'S1']], [{ 'item-id': 'I1', shelf: 'on' }, ['a/b']]]) assert.throws(() => readShelfWant(o, ids), usage, JSON.stringify([o, ids]));
    assert.equal(JSON.stringify(shelfBody({ available: true, itemIds: ['I1'] })), '{"available":true,"itemIds":["I1"],"skuIds":[],"asyncExec":false,"byModifyTool":true}');
    assert.equal(JSON.stringify(shelfBody({ available: false, skuIds: ['S1', 'S2'] })), '{"available":false,"itemIds":[],"skuIds":["S1","S2"],"asyncExec":false,"byModifyTool":true}');
    for (const bad of [{ available: 'on', itemIds: ['I1'] }, { available: true }, { available: true, itemIds: ['I1'], skuIds: ['S1'] }]) assert.throws(() => shelfBody(bad), usage);
});

test('the registry holds the write to the page\'s form: items or SKUs (not both, not neither), the async flag off, byModifyTool on, texts only, at most 50 ids; the 规格上下架 form and the stock form are not it', () => {
    const send = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${SHELF}`, body: JSON.stringify(b) });
    const good = { available: true, itemIds: ['I1'], skuIds: [], asyncExec: false, byModifyTool: true };
    assert.equal(assertWriteRequest(send(good), 'item.shelf.set').id, 'item.shelf.set');
    assert.equal(assertWriteRequest(send({ ...good, available: false, itemIds: [], skuIds: ['S1', 'S2'] }), 'item.shelf.set').id, 'item.shelf.set');
    for (const [bad, why] of [
        [{ ...good, available: 'true' }, 'text switch'], [{ ...good, available: undefined }, 'no switch'], [{ ...good, asyncExec: true }, 'async'], [{ ...good, asyncExec: undefined }, 'no async flag'],
        [{ ...good, byModifyTool: false }, 'byModifyTool off'], [{ ...good, byModifyTool: undefined }, 'no byModifyTool'], [{ ...good, skuIds: ['S1'] }, 'both'], [{ ...good, itemIds: [] }, 'neither'],
        [{ ...good, itemIds: [7] }, 'numeric id'], [{ ...good, itemIds: [''] }, 'empty id'], [{ ...good, itemIds: 'I1' }, 'not a list'], [{ ...good, skuIds: undefined }, 'no sku list'],
        [{ ...good, itemIds: Array.from({ length: 51 }, (_, i) => `I${i}`) }, '51 ids'], [{ ...good, extra: 1 }, 'extra key'],
        [{ updateAvailabilityParam: { offShelfSkuIds: ['S1'], onShelfSkuIds: [] }, asyncExec: false, byModifyTool: true }, 'the 规格上下架 form'],
    ]) assert.throws(() => assertWriteRequest(send(bad), 'item.shelf.set'), refused, why);
    assert.equal(isReadRequest('POST', SHELF), false);
    assert.equal(writeEntry('item.shelf.set').risk, 'buyer-visible');
});

// ════════ the judgement ════════

test('shelfGuards: the page\'s refusals — 上架 (R): the shop, the item, an audit rejection or a punishment, an ON_SHELF lock; 下架 (V): the shop, the item, 定金预售, an OFF_SHELF lock', () => {
    const types = (available, o = {}, top = {}) => shelfGuards(available, { sellerFreeze: false, item: rows(o).item, skuIds: [], ...top }).map((g) => g.type);
    assert.deepEqual(types(true), []);
    assert.deepEqual(types(false), []);
    assert.deepEqual(types(true, {}, { sellerFreeze: true }), ['sellerFreeze']);
    assert.deepEqual(types(true, { item: { item_freeze: true } }), ['itemFreeze']);
    assert.deepEqual(types(true, { item: { check_status: CHECK_STATUS.reject } }), ['auditFailOrPunish']);
    assert.deepEqual(types(true, { item: { item_punish_result: PUNISH.offShelf } }), ['auditFailOrPunish']);
    assert.deepEqual(types(true, { item: { item_punish_result: PUNISH.freeze } }), ['auditFailOrPunish']);
    assert.deepEqual(types(true, { item: { item_punish_result: PUNISH.rectify } }), [], 'a limited-time rectification does not hold back 上架');
    assert.deepEqual(types(true, { item: { check_status: CHECK_STATUS.auditing } }), [], '审核中 is not blocked locally');
    assert.deepEqual(types(false, { item: { check_status: CHECK_STATUS.reject, item_punish_result: PUNISH.offShelf } }), [], 'an item that cannot be put on shelf can still be taken off');
    assert.deepEqual(types(false, { item: { is_item_attend_promotion: true } }), ['promotion']);
    assert.deepEqual(types(true, { item: { is_item_attend_promotion: true } }), [], '定金预售 holds back 下架 only');
    const lock = (field, dimension, skus = []) => ({ item: { item_lock_infos: [{ lockField: field, lockDimension: dimension, lockSkuIds: skus, lockDesc: '锁' }] } });
    assert.deepEqual(types(true, lock('ON_SHELF', 'ITEM')), ['onShelfLock']);
    assert.deepEqual(types(false, lock('OFF_SHELF', 'ITEM')), ['offShelfLock']);
    assert.deepEqual(types(true, lock('OFF_SHELF', 'ITEM')), []);
    assert.deepEqual(types(true, lock('ON_SHELF', 'SKU', ['S1'])), [], 'an item row is held by an ITEM-dimension lock only');
    assert.deepEqual(types(true, lock('ON_SHELF', 'SKU', ['S1']), { skuIds: ['S1', 'S2'] }), ['onShelfLock'], 'a SKU row is held by a SKU lock that names it');
    assert.deepEqual(types(true, lock('ON_SHELF', 'SKU', ['S3']), { skuIds: ['S1', 'S2'] }), []);
    assert.equal(shelfGuards(true, { sellerFreeze: false, item: rows(lock('ON_SHELF', 'ITEM')).item })[0].message, '锁，不可上架');
    assert.equal(shelfGuards(false, { sellerFreeze: false, item: rows(lock('OFF_SHELF', 'ITEM')).item })[0].message, '锁，不可下架');
});

test('judgeShelf: the SKUs it touches, or already so, or a reason', () => {
    const j = (w, o = {}, top = {}) => judgeShelf({ sellerFreeze: false, ...rows(o), want: want(w), threshold: 15, ...top });
    assert.deepEqual(j({ available: false }).affected.map((s) => s.skuId), ['S1', 'S2', 'S3']);
    assert.equal(j({ available: false }).units, 3);
    assert.equal(j({ available: true }).atDesired, true, 'all three already have the switch on');
    assert.deepEqual(j({ available: false, skuIds: ['S2'] }).affected.map((s) => s.skuId), ['S2']);
    assert.equal(j({ available: true, skuIds: ['S2'] }, { skus: [skuRow('S1', { available: false }), skuRow('S2'), skuRow('S3', { available: false })] }).atDesired, true, 'the others do not matter when only S2 is named');
    assert.equal(j({ available: true }, { skus: [skuRow('S1'), skuRow('S2', { available: false })] }).affected.length, 2);
    assert.equal(j({ available: true }, { skus: [skuRow('S1', { available: false }), skuRow('S2', { available: true, deleted: true })] }).affected.length, 1, 'a deleted SKU is left out');
    assert.match(j({ skuIds: ['NOPE'] }).conflict, /not SKUs of item I1: NOPE \(its SKUs: S1, S2, S3\)/);
    assert.match(j({ skuIds: ['S1'] }, { skus: [skuRow('S1', { deleted: true })] }).conflict, /deleted SKUs: S1/);
    assert.match(j({}, { item: { deleted: true } }).conflict, /item is deleted/);
    assert.match(j({}, { skus: [] }).conflict, /no SKU/);
    assert.match(j({}, {}, { sellerFreeze: true }).conflict, /店铺被冻结/);
    assert.match(j({ available: true }, { skus: [skuRow('S1', { available: false })], item: { check_status: 3 } }).conflict, /商品存在违规，不可上架/);
    // the synchronous limit: an item request counts its SKUs (the list's sku_count), a SKU request counts the SKUs named
    assert.match(j({}, { item: { sku_count: 16 } }).conflict, /16 units.*more than 15.*asynchronously/);
    assert.equal(j({}, { item: { sku_count: 15 } }).units, 15);
    assert.match(j({ skuIds: ['S1', 'S2', 'S3'] }, {}, { threshold: 2 }).conflict, /3 units.*more than 2/);
    assert.equal(j({ available: true }, {}, { threshold: 1 }).atDesired, true, 'nothing to send is not held back by the limit');
    assert.equal(j({ skuIds: ['S1', 'S2'] }, { item: { sku_count: 16 } }).units, 2, 'a SKU request counts the SKUs it names, not the item\'s SKU count');
});

test('skusWithSwitch / shelfSideEffects: the named SKUs that have the switch, sorted; a SKU outside the request that moved, appeared or vanished', () => {
    const r = (list) => readSkuRows({ skusMap: { I1: list } }, 'I1');
    const a = r([skuRow('S2', { available: false }), skuRow('S1', { available: false }), skuRow('S3')]);
    assert.deepEqual(skusWithSwitch(a, ['S2', 'S1', 'S3'], false), ['S1', 'S2']);
    assert.deepEqual(skusWithSwitch(a, ['S9'], false), []);
    const before = r(threeSkus(true));
    assert.deepEqual(shelfSideEffects({ beforeSkus: before, afterSkus: r([skuRow('S1', { available: false }), skuRow('S2'), skuRow('S3')]), affectedIds: ['S1'] }), []);
    assert.match(shelfSideEffects({ beforeSkus: before, afterSkus: r([skuRow('S1', { available: false }), skuRow('S2', { available: false }), skuRow('S3')]), affectedIds: ['S1'] })[0], /SKU S2: available true → false/);
    assert.match(shelfSideEffects({ beforeSkus: before, afterSkus: r([skuRow('S1'), skuRow('S3')]), affectedIds: ['S1'] })[0], /SKU S2 is gone/);
    assert.match(shelfSideEffects({ beforeSkus: before, afterSkus: r([...threeSkus(true), skuRow('S4')]), affectedIds: [] })[0], /SKU S4 appeared/);
});

// ════════ the command ════════

test('preview: the exact request in the item form and in the SKU form; nothing read, nothing sent', async () => {
    const a = await run({ shelf: 'off' }, {});
    assert.deepEqual([a.h.seen.length, a.r.executed, a.r.summary.overall, a.r.object, a.r.write.id], [0, false, 'PREVIEW_ONLY', 'item-shelf', 'item.shelf.set']);
    assert.deepEqual(a.r.items[0].request.body, { available: false, itemIds: ['I1'], skuIds: [], asyncExec: false, byModifyTool: true });
    const b = await run({ shelf: 'on', 'sku-id': 'S1,S2' }, {});
    assert.deepEqual(b.r.items[0].request.body, { available: true, itemIds: [], skuIds: ['S1', 'S2'], asyncExec: false, byModifyTool: true });
    assert.deepEqual([b.h.seen.length, b.r.object, b.r.skuIds], [0, 'sku-shelf', ['S1', 'S2']]);
});

test('execute 下架 of an item: the shop, the limit, the list row and the SKUs are read, ONE request naming the item, the SKUs are read again → VERIFIED_SUCCESS; the undo is the opposite switch', async () => {
    const { r, h, st, out } = await run({ shelf: 'off', execute: true }, {});
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST get_common_config', 'POST search_item_v2', 'POST get_skus_by_item_ids', 'POST batch_update_availability_v3', 'POST search_item_v2', 'POST get_skus_by_item_ids']);
    assert.equal(h.seen[4].rawBody, '{"available":false,"itemIds":["I1"],"skuIds":[],"asyncExec":false,"byModifyTool":true}');
    assert.deepEqual(h.seen[1].body, { configName: [25] });
    assert.deepEqual(h.seen[3].body, { itemIds: ['I1'] });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.skus.map((s) => s.available)], ['VERIFIED_SUCCESS', 0, [false, false, false]]);
    assert.deepEqual(it.readBack.matched, ['skusUnavailable']);
    assert.deepEqual(it.state, { skus: { named: 3, availableBefore: 3, availableAfter: 0 }, itemBuyable: { before: false, after: false } });
    assert.equal(it.undo, 'xhs item-shelf --item-id I1 --shelf on --execute');
    assert.equal(it.targetId, 'I1');
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
});

test('execute 上架: the switch is judged, buyable is only reported — an item that something else holds back stays unbuyable and is still VERIFIED_SUCCESS; one that can be bought shows it', async () => {
    const held = await run({ shelf: 'on', execute: true }, { skus: threeSkus(false), canBuy: false });
    assert.equal(held.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(held.r.items[0].readBack.matched, ['skusAvailable']);
    assert.deepEqual(held.r.items[0].readBack.info, { itemBuyable: false, onShelfSkuCount: 0, note: held.r.items[0].readBack.info.note });
    assert.match(held.r.items[0].readBack.info.note, /buyable is derived.*not judged/);
    assert.deepEqual(held.r.items[0].state.itemBuyable, { before: false, after: false });
    const open = await run({ shelf: 'on', execute: true }, { skus: threeSkus(false), canBuy: true });
    assert.deepEqual([open.r.items[0].outcome, open.r.items[0].state.itemBuyable, open.r.items[0].readBack.info.onShelfSkuCount], ['VERIFIED_SUCCESS', { before: false, after: true }, 3]);
});

test('execute in the SKU form: the request names the SKUs, only those change, the undo names the SKUs that changed', async () => {
    const { r, h, st } = await run({ shelf: 'off', 'sku-id': ['S1', 'S3'], execute: true }, {});
    assert.deepEqual(h.seen[4].body, { available: false, itemIds: [], skuIds: ['S1', 'S3'], asyncExec: false, byModifyTool: true });
    assert.deepEqual(st.skus.map((s) => s.available), [false, true, false]);
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.items[0].readBack.matched, ['skusUnavailable']);
    assert.equal(r.items[0].undo, 'xhs item-shelf --item-id I1 --shelf on --sku-id S1,S3 --execute');
    assert.equal(r.object, 'sku-shelf');
});

test('the undo of an item request names the SKUs when only some of them changed (the others already had the switch)', async () => {
    const { r } = await run({ shelf: 'off', execute: true }, { skus: [skuRow('S1', { available: false }), skuRow('S2'), skuRow('S3')] });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.items[0].undo, 'xhs item-shelf --item-id I1 --shelf on --sku-id S2,S3 --execute');
});

test('already so → NO_CHANGE_NEEDED and nothing is written (the switch decides, not buyable)', async () => {
    const on = await run({ shelf: 'on', execute: true }, { skus: threeSkus(true), canBuy: false });
    assert.deepEqual([on.r.items[0].outcome, on.st.writes.length, on.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    const off = await run({ shelf: 'off', execute: true }, { skus: threeSkus(false) });
    assert.deepEqual([off.r.items[0].outcome, off.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('refused before sending (STATE_CONFLICT) with the page\'s words, nothing written', async () => {
    const lock = (field, dimension, ids = []) => itemRow({ item_lock_infos: [{ lockField: field, lockDimension: dimension, lockSkuIds: ids, lockDesc: '大促期间' }] });
    const cases = [
        [{ shelf: 'off' }, { freeze: true }, /店铺被冻结/], [{ shelf: 'off' }, { item: itemRow({ item_freeze: true }) }, /商品被禁售/],
        [{ shelf: 'on' }, { skus: threeSkus(false), item: itemRow({ check_status: 3 }) }, /商品存在违规，不可上架/], [{ shelf: 'on' }, { skus: threeSkus(false), item: itemRow({ item_punish_result: 2 }) }, /商品存在违规/],
        [{ shelf: 'off' }, { item: itemRow({ is_item_attend_promotion: true }) }, /定金预售活动，定金期结束后可以下架/],
        [{ shelf: 'on' }, { skus: threeSkus(false), item: lock('ON_SHELF', 'ITEM') }, /大促期间，不可上架/], [{ shelf: 'off' }, { item: lock('OFF_SHELF', 'ITEM') }, /大促期间，不可下架/],
        [{ shelf: 'off', 'sku-id': 'S1' }, { item: lock('OFF_SHELF', 'SKU', ['S1']) }, /大促期间，不可下架/],
        [{ shelf: 'off', 'sku-id': 'NOPE' }, {}, /not SKUs of item I1/], [{ shelf: 'off' }, { item: itemRow({ sku_count: 16 }) }, /16 units/], [{ shelf: 'off' }, { threshold: '2' }, /3 units.*more than 2/],
        [{ shelf: 'off' }, { listMissing: true }, /not in the 商品管理 list/],
    ];
    for (const [opts, cfg, re] of cases) {
        const { r, st, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], String(re));
        assert.match(r.items[0].detail, re);
    }
});

test('an ok answer with failure rows is read back all the same: the switch moved anyway (as it did live, 类目设置不合规 [309]) → OBSERVED_DESIRED_STATE; nothing moved → FAILED with the platform\'s words (never the names, never an amount)', async () => {
    const fail = (ids) => ids.map((id) => ({ id, name: 'SECRET-SKU-NAME', message: '上架失败，类目设置不合规', extendAttrs: { errCode: '309', difAmount: 12345 } }));
    const moved = await run({ shelf: 'on', execute: true }, { skus: threeSkus(false), failData: fail(['S1', 'S2', 'S3']) });
    const a = moved.r.items[0];
    assert.equal(a.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(a.detail, /reported a failure for the object \(S1: 上架失败，类目设置不合规 \[309\]；S2: .*；S3: .*\), yet the read-back shows the requested state/);
    assert.deepEqual([a.readBack.matched, a.state.skus.availableAfter, a.undo], [['skusAvailable'], 3, 'xhs item-shelf --item-id I1 --shelf off --execute']);
    assert.equal(moved.out.exitCode, 1, 'a failure row is never a clean exit');
    const still = await run({ shelf: 'on', execute: true }, { skus: threeSkus(false), failData: fail(['S2']), write: 'ignore' });
    const b = still.r.items[0];
    assert.equal(b.outcome, 'FAILED');
    assert.match(b.detail, /refused the object: S2: 上架失败，类目设置不合规 \[309\]; the read-back shows the requested state was not reached/);
    assert.deepEqual(b.readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['skusAvailable', ['S1', 'S2', 'S3'], []]]);
    assert.equal('undo' in b, false);
    for (const x of [moved, still]) {
        assert.equal(JSON.stringify(x.r).includes('SECRET'), false);
        assert.equal(JSON.stringify(x.r).includes('12345'), false, 'the amount of a deposit shortfall is the seller\'s money and is not printed');
        assert.equal(seq(x.h).length, 7, 'read back after the request');
    }
});

test('a platform that says ok without applying it, or applies only part of it → ACCEPTED_UNVERIFIED with the SKUs that did not follow, and the recheck read', async () => {
    const ignored = await run({ shelf: 'off', execute: true }, { write: 'ignore' });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['skusUnavailable', ['S1', 'S2', 'S3'], []]]);
    assert.match(ignored.r.items[0].recheck, /xhs item --item-id I1/);
    assert.equal(ignored.out.exitCode, 1);
    const part = await run({ shelf: 'off', execute: true }, { write: 'first' });
    assert.equal(part.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(part.r.items[0].readBack.mismatched[0].observed, ['S1']);
    const no = await run({ shelf: 'off', execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
});

test('a SKU the request did not name that moves anyway → CHANGED_WITH_SIDE_EFFECT, with what moved', async () => {
    const { r } = await run({ shelf: 'off', 'sku-id': 'S1', execute: true }, { write: (st, body) => { st.skus[0].available = body.available; st.skus[1].available = false; } });
    assert.equal(r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(r.items[0].readBack.sideEffects[0], /SKU S2: available true → false/);
});

test('a read that cannot be judged stops the write before anything is sent: a bad limit, a failed freeze read, a field missing from the list row, a changed SKU answer', async () => {
    const bad = itemRow(); delete bad.sku_count;
    const cfgs = [
        { config: ok({ response: { success: true }, configInfo: { SYNC_BATCH_THRESHOLD: 'many' } }) }, { config: ok({ response: { success: false, msg: 'x' }, configInfo: {} }) },
        { item: bad }, { skus: [{ ...skuRow('S1'), basePriceInfo: undefined }] },
    ];
    for (const cfg of cfgs) {
        const { r, st } = await run({ shelf: 'off', execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
        assert.match(r.items[0].detail, /could not be read/);
    }
});

test('an item that is not in the list any more after the write cannot be read back → ACCEPTED_UNVERIFIED with the reason, never VERIFIED', async () => {
    const { r, out } = await run({ shelf: 'off', execute: true }, { hideAfterWrite: true });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /read-back failed \(the item is not in the list any more\)/);
    assert.match(r.items[0].recheck, /xhs item --item-id I1/);
    assert.equal(out.exitCode, 1);
});

test('every request of the command is made as itemark, the application of the page', async () => {
    const p = platform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run(norm({ shelf: 'off', execute: true }), h.ctx);
    assert.equal(apps.length, 7);
    assert.deepEqual([...new Set(apps)], ['itemark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{}, { shelf: 'up' }, { 'item-id': '', shelf: 'on' }, { shelf: 'on', 'sku-id': 'S1,S1' }, { shelf: 'on', 'sku-id': 'a b' }, { shelf: 'on', 'item-id': 'a/b' }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run(norm({ ...opts, execute: true }), h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run(norm({ shelf: 'off', execute: true, transport: 'http' }), h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['item-shelf'], ['item-shelf', '--item-id', 'I1'], ['item-shelf', '--item-id', 'I1', '--shelf', 'up']]) assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        const pre = await cli(['item-shelf', '--item-id', 'I1', '--shelf', 'off', '--sku-id', 'S1,S2'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { available: false, itemIds: [], skuIds: ['S1', 'S2'], asyncExec: false, byModifyTool: true });
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  item-shelf /);
        assert.match((await cli(['item-shelf', '--help'], {})).stdout, /xhs item-shelf/);
    } finally { await chrome.close(); }
});
