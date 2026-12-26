// `item-delete` (the 商品管理 list's 删除, IRREVERSIBLE) against a simulated platform: the shop's freeze, the platform's synchronous limit, the item's list row, the item's SKU rows and
// batch_delete_sku, which deletes the SKUs it is given (all of them for an item). Asserted: the page's body, the page's own refusals and the things it does not check (reported as
// warnings, never refusals), the synchronous limit, what is read before and after, the outcomes that are not clean, that nothing about the item's name or a failure's amount is printed,
// and that a delete is never sent without --execute, over HTTP, or twice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    DELETE_PATH, deleteBody, deleteRefusals, deleteSideEffects, judgeDelete, observedAfterDelete, readDeleteWant, requestedAfterDelete,
} from '../src/ark/item-delete.mjs';
import { readMaintainItem, readMaintainSkus } from '../src/ark/item-maintain.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/item-delete.mjs';
import { parseArgs } from '../src/args.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { requireWriteTransport } from '../src/commands/named.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/item-maintain-shapes.json', import.meta.url), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const P = '/api/edith/product/';
const [LISTP, SKUSP, FREEZE, CONFIG, DELETE] = ['search_item_v2', 'get_skus_by_item_ids', 'check_freeze', 'get_common_config', 'batch_delete_sku'].map((x) => P + x);

const itemRow = (o = {}) => ({ ...clone(FX.listRow), item_id: 'I1', item_name: 'SECRET-ITEM-NAME', sku_count: 3, on_shelf_sku_count: 3, buyable: true, ...o });
const skuRow = (id, o = {}) => ({ ...clone(FX.skuRow), skuId: id, itemId: 'I1', skuName: 'SECRET-SKU-NAME', ...o });
const threeSkus = () => ['S1', 'S2', 'S3'].map((id) => skuRow(id));
const lock = (field, dimension, ids = [], desc = '大促期间') => ({ lockField: field, lockDimension: dimension, lockSkuIds: ids, lockDesc: desc });

/**
 * The simulated platform. `apply` decides what batch_delete_sku does: 'apply' (the named SKUs — all of them for an item request — are deleted, and the item with them), 'ignore'
 * (answers ok and does nothing), 'first' (an item request deletes only the first SKU). `listAfter` is how the list shows a deleted item ('hidden': no row; 'flagged': a row that says
 * deleted), `skusAfter` how the SKU read shows deleted SKUs ('flagged': rows saying deleted; 'absent': the map without the item; 'refuse': the platform's own "no"); `lag` is how many
 * list reads after the write still show the item as it was.
 */
function platform({ item = itemRow(), skus = threeSkus(), freeze = false, threshold = '15', failData, answer, task, apply = 'apply', listAfter = 'hidden', skusAfter = 'flagged', lag = 0, config, listMissing = false, viewIgnored = false } = {}) {
    const st = { item: clone(item), skus: skus.map(clone), writes: [], listReads: 0, skuReads: 0, wrote: false, lagLeft: 0, itemDeleted: false };
    const handler = (r) => {
        if (r.pathname === FREEZE) return ok({ response: { success: true, code: 200 }, sellerFreeze: freeze });
        if (r.pathname === CONFIG) return config ?? ok({ response: { success: true, msg: '', code: 0 }, configInfo: { SYNC_BATCH_THRESHOLD: threshold, PRODUCT_LIST_REFRESH_DELAY: '2000' } });
        if (r.pathname === LISTP) {
            st.listReads += 1;
            // the list is one view per kind: an item of the other kind is not in it (no items key, a total of 0) — unless the platform ignores the view
            if (!viewIgnored && Boolean(r.body.search_filter?.is_channel) !== Boolean(st.item.is_channel)) return ok({ total: 0 });
            if (listMissing && !st.wrote) return ok({ items: [], total: 0 });
            if (st.wrote && st.itemDeleted) {
                if (st.lagLeft > 0) { st.lagLeft -= 1; return ok({ items: [{ ...st.item, deleted: false }], total: 1 }); }
                return listAfter === 'hidden' ? ok({ total: 0 }) : ok({ items: [{ ...st.item, deleted: true }], total: 1 });
            }
            return ok({ items: [st.item], total: 1 });
        }
        if (r.pathname === SKUSP) {
            st.skuReads += 1;
            if (st.wrote && skusAfter === 'refuse') return { code: 500, success: false, msg: '商品不存在', data: null };
            if (st.wrote && skusAfter === 'absent' && st.skus.every((s) => s.deleted)) return ok({ skusMap: {} });
            return ok({ skusMap: { I1: st.skus } });
        }
        if (r.pathname === DELETE) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, method: r.method });
            st.wrote = true;
            if (answer) return answer;
            const named = r.body.skuIds.length ? st.skus.filter((s) => r.body.skuIds.includes(s.skuId)) : st.skus;
            if (apply === 'apply') for (const s of named) s.deleted = true;
            else if (apply === 'first') named.slice(0, 1).forEach((s) => { s.deleted = true; });
            if (apply !== 'ignore' && r.body.itemIds.length) { st.itemDeleted = true; st.lagLeft = lag; }
            if (apply !== 'ignore' && st.skus.every((s) => s.deleted)) { st.itemDeleted = true; st.lagLeft = lag; }
            return ok({ ...(failData ? { failData } : {}), ...(task ? { taskId: task } : {}) });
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
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(P, '')}`);
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const rows = (o = {}) => ({
    item: readMaintainItem([itemRow(o.item)], 'I1'),
    skus: readMaintainSkus({ skusMap: { I1: o.skus ?? threeSkus() } }, 'I1'),
});
const wantOf = (o = {}) => readDeleteWant({ 'item-id': 'I1' }, o.skuIds ?? []);

// ════════ the request ════════

test('readDeleteWant / deleteBody: one item id, optional SKU ids (at most ten); the page\'s keys in its order, the unused list []', () => {
    assert.deepEqual(readDeleteWant({ 'item-id': ' I1 ' }, []), { itemId: 'I1', skuIds: [], form: 'item', channel: false });
    assert.deepEqual(readDeleteWant({ 'item-id': 'I1' }, ['S1', 'S2']), { itemId: 'I1', skuIds: ['S1', 'S2'], form: 'sku', channel: false });
    assert.deepEqual(readDeleteWant({ 'item-id': 'I1', channel: true }, []), { itemId: 'I1', skuIds: [], form: 'item', channel: true });
    assert.throws(() => readDeleteWant({ 'item-id': 'I1', channel: true }, ['S1']), usage, 'a channel item is deleted as a whole: no SKU form');
    for (const [o, ids] of [[{}, []], [{ 'item-id': '' }, []], [{ 'item-id': 'a b' }, []], [{ 'item-id': 'I1' }, ['S1', 'S1']], [{ 'item-id': 'I1' }, ['a/b']],
        [{ 'item-id': 'I1' }, Array.from({ length: 11 }, (_, i) => `S${i}`)]]) assert.throws(() => readDeleteWant(o, ids), usage, JSON.stringify([o, ids.length]));
    assert.equal(JSON.stringify(deleteBody({ itemIds: ['I1'] })), '{"itemIds":["I1"],"skuIds":[],"options":{"asyncExec":false}}');
    assert.equal(JSON.stringify(deleteBody({ skuIds: ['S1', 'S2'] })), '{"itemIds":[],"skuIds":["S1","S2"],"options":{"asyncExec":false}}');
    for (const bad of [{}, { itemIds: ['I1'], skuIds: ['S1'] }, { itemIds: ['I1', 'I2'] }, { skuIds: Array.from({ length: 11 }, (_, i) => `S${i}`) }]) assert.throws(() => deleteBody(bad), usage, JSON.stringify(bad).slice(0, 60));
    assert.equal(deleteBody({ skuIds: Array.from({ length: 10 }, (_, i) => `S${i}`) }).skuIds.length, 10, 'ten SKUs is the limit, not over it');
    assert.equal(DELETE_PATH, 'edith:/product/batch_delete_sku');
});

test('the registry holds the delete to the page\'s form: one item or some SKUs of it (not both, not neither), at most ten SKUs, options exactly {asyncExec: false}, no other key — and it has no undo', () => {
    const send = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${DELETE}`, body: JSON.stringify(b) });
    const good = { itemIds: ['I1'], skuIds: [], options: { asyncExec: false } };
    assert.equal(assertWriteRequest(send(good), 'item.sku.delete').id, 'item.sku.delete');
    assert.equal(assertWriteRequest(send({ itemIds: [], skuIds: ['S1', 'S2'], options: { asyncExec: false } }), 'item.sku.delete').id, 'item.sku.delete');
    assert.equal(assertWriteRequest(send({ itemIds: [], skuIds: Array.from({ length: 10 }, (_, i) => `S${i}`), options: { asyncExec: false } }), 'item.sku.delete').id, 'item.sku.delete');
    for (const [bad, why] of [
        [{ ...good, itemIds: [] }, 'neither'], [{ ...good, skuIds: ['S1'] }, 'both'], [{ ...good, itemIds: ['I1', 'I2'] }, 'two items'], [{ itemIds: [], skuIds: Array.from({ length: 11 }, (_, i) => `S${i}`), options: { asyncExec: false } }, '11 SKUs'],
        [{ itemIds: [], skuIds: ['S1', 'S1'], options: { asyncExec: false } }, 'a SKU twice'], [{ ...good, options: { asyncExec: true } }, 'async'], [{ ...good, options: {} }, 'no async flag'],
        [{ ...good, options: { asyncExec: false, force: true } }, 'an extra option'], [{ ...good, options: { asyncExec: 'false' } }, 'a text flag'], [{ ...good, options: undefined }, 'no options'],
        [{ ...good, options: [] }, 'options a list'], [{ ...good, force: true }, 'a continue flag'], [{ ...good, confirmDelete: true }, 'another flag'], [{ itemIds: ['I1'], skuIds: [] }, 'no options key'],
        [{ ...good, itemIds: [7] }, 'a numeric id'], [{ ...good, itemIds: [''] }, 'an empty id'], [{ ...good, itemIds: 'I1' }, 'not a list'], [{ ...good, skuIds: undefined }, 'no SKU list'], [{ ...good, itemIds: ['a/b'] }, 'a path-like id'],
    ]) assert.throws(() => assertWriteRequest(send(bad), 'item.sku.delete'), refused, why);
    const entry = writeEntry('item.sku.delete');
    assert.deepEqual([entry.risk, entry.undo, entry.live, entry.read], ['buyer-visible', null, { date: '2026-10-19', section: '三十五' }, 'item'], 'real runs: the whole-item form on a channel item only (VALIDATION F64, F66)');
    assert.match(entry.note, /不可恢复/);
    assert.equal(isReadRequest('POST', DELETE), false);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${DELETE}`, body: 'not json' }, 'item.sku.delete'), refused);
    assert.throws(() => assertWriteRequest({ method: 'DELETE', url: `https://ark.xiaohongshu.com${DELETE}`, body: JSON.stringify(good) }, 'item.sku.delete'), refused, 'the registered method only');
});

// ════════ the judgement ════════

test('deleteRefusals: the page\'s q — 定金预售, and a DELETE_SKU lock (an item row: the first of that field in any dimension; a SKU row: the item-dimension lock first, else the SKU lock that names it)', () => {
    const msgs = (o = {}, skuId) => {
        const x = rows(o);
        return deleteRefusals(skuId ? { item: x.item, sku: x.skus.find((s) => s.skuId === skuId) } : { item: x.item }).map((r) => r.message);
    };
    assert.deepEqual(msgs(), []);
    assert.deepEqual(msgs({ item: { is_item_attend_promotion: true } }), ['商品正在参加定金预售活动，定金期结束后可以删除']);
    assert.deepEqual(msgs({ item: { item_lock_infos: [lock('DELETE_SKU', 'ITEM')] } }), ['大促期间，不可删除']);
    assert.deepEqual(msgs({ item: { item_lock_infos: [lock('DELETE_SKU', 'SKU', ['S1'])] } }), ['大促期间，不可删除'], 'an item row takes the lock of any dimension');
    assert.deepEqual(msgs({ item: { item_lock_infos: [lock('OFF_SHELF', 'ITEM')] } }), [], 'another field is not this lock');
    // SKU rows: promotion from the SKU row, lock by the SKU's own itemLockInfos
    const skus = (over) => ['S1', 'S2'].map((id) => skuRow(id, over));
    assert.deepEqual(msgs({ skus: skus({ isItemAttendPromotion: true }) }, 'S1'), ['商品正在参加定金预售活动，定金期结束后可以删除']);
    assert.deepEqual(msgs({ skus: skus({ itemLockInfos: [lock('DELETE_SKU', 'SKU', ['S2'])] }) }, 'S1'), [], 'a SKU lock that names another SKU does not hold this one');
    assert.deepEqual(msgs({ skus: skus({ itemLockInfos: [lock('DELETE_SKU', 'SKU', ['S2'])] }) }, 'S2'), ['大促期间，不可删除']);
    assert.deepEqual(msgs({ skus: skus({ itemLockInfos: [lock('DELETE_SKU', 'ITEM')] }) }, 'S1'), ['大促期间，不可删除']);
    assert.deepEqual(msgs({ item: { is_item_attend_promotion: true } }, 'S1'), [], 'the item row\'s promotion flag is not a SKU row\'s');
    const x = rows({ item: { is_item_attend_promotion: true, item_lock_infos: [lock('DELETE_SKU', 'ITEM', [], '') ] } });
    assert.deepEqual(deleteRefusals({ item: x.item }).map((r) => r.type), ['promotion', 'deleteSkuLock']);
    assert.equal(deleteRefusals({ item: x.item })[1].message, '，不可删除', 'an empty lock description leaves the page\'s words');
});

test('judgeDelete: what it deletes, or already so, or a reason; the freeze, the sale and the rest are warnings that never stop it', () => {
    const j = (o = {}, w = {}, top = {}) => judgeDelete({ sellerFreeze: false, ...rows(o), want: wantOf(w), threshold: 15, ...top });
    const item = j();
    assert.deepEqual(item.affected.map((s) => s.skuId), ['S1', 'S2', 'S3']);
    assert.equal(item.units, 3);
    assert.match(item.warnings[0], /on sale now.*buyers lose it at once and nothing brings it back/);
    assert.deepEqual(j({}, { skuIds: ['S2'] }).affected.map((s) => s.skuId), ['S2']);
    assert.equal(j({}, { skuIds: ['S2'] }).units, 1);
    // nothing to do
    assert.deepEqual(j({ item: { deleted: true } }), { atDesired: true, affected: [], why: 'the list row says deleted: true' });
    assert.equal(j({ skus: threeSkus().map((s) => ({ ...s, deleted: true })) }, { skuIds: ['S1', 'S2'] }).atDesired, true);
    // reasons
    assert.match(j({}, { skuIds: ['NOPE'] }).conflict, /not SKUs of item I1: NOPE \(its SKUs: S1, S2, S3\)/);
    assert.match(j({ skus: [skuRow('S1', { deleted: true }), skuRow('S2')] }, { skuIds: ['S1', 'S2'] }).conflict, /SKUs already deleted: S1; name only the SKUs that are still there/);
    assert.match(j({ skus: threeSkus().map((s) => ({ ...s, deleted: true })) }).conflict, /no SKU that is not deleted/);
    assert.match(j({ item: { is_item_attend_promotion: true } }).conflict, /I1: 商品正在参加定金预售活动，定金期结束后可以删除/);
    assert.match(j({ item: { item_lock_infos: [lock('DELETE_SKU', 'ITEM')] } }).conflict, /I1: 大促期间，不可删除/);
    assert.match(j({ skus: [skuRow('S1', { isItemAttendPromotion: true }), skuRow('S2')] }, { skuIds: ['S1', 'S2'] }).conflict, /S1: 商品正在参加定金预售活动/);
    assert.equal(j({ skus: [skuRow('S1', { isItemAttendPromotion: true }), skuRow('S2')] }, { skuIds: ['S2'] }).units, 1, 'a SKU that is not named does not hold the request');
    // the synchronous limit: an item request counts the item row's skuCount, a SKU request the SKUs named
    assert.match(j({ item: { sku_count: 16 } }).conflict, /16 units.*more than 15.*asynchronously/);
    assert.equal(j({ item: { sku_count: 15 } }).units, 15);
    assert.match(j({}, { skuIds: ['S1', 'S2', 'S3'] }, { threshold: 2 }).conflict, /3 units.*more than 2/);
    assert.equal(j({ item: { sku_count: 16 } }, { skuIds: ['S1', 'S2'] }).units, 2);
    // both problems are said
    assert.match(j({ item: { is_item_attend_promotion: true, sku_count: 16 } }).conflict, /定金预售.*；16 units/);
    // warnings: the shop and the item freeze, an item that is not on sale, every SKU named, a union item, a count that does not match
    const w = (o, top, wanted) => j(o, wanted, top).warnings.join(' | ');
    assert.match(w({}, { sellerFreeze: true }), /shop is frozen.*does not check this for a delete/);
    assert.match(w({ item: { item_freeze: true } }), /item is frozen \(item_freeze\).*does not check this/);
    assert.doesNotMatch(w({ item: { buyable: false, on_shelf_sku_count: 0 } }), /on sale now/);
    assert.match(w({ item: { buyable: false, on_shelf_sku_count: 1 } }), /on sale now \(buyable false, 1 of 3 SKUs on shelf\)/);
    assert.match(w({}, {}, { skuIds: ['S1', 'S2', 'S3'] }), /every SKU the item still has is named: the item goes with them/);
    assert.doesNotMatch(w({}, {}, { skuIds: ['S1'] }), /every SKU/);
    assert.match(w({ item: { union_type: 1 } }), /union item \(组合品\).*no union check/);
    assert.match(w({ item: { sku_count: 5 } }), /counts 5 SKUs and the SKU read has 3/);
    assert.equal(j({ item: { buyable: false, on_shelf_sku_count: 0 } }).warnings.length, 0);
});

test('observedAfterDelete / requestedAfterDelete / deleteSideEffects: the item form needs the item gone from the list (or deleted) and its SKUs gone; the SKU form the named ones', () => {
    const gone = { listed: false, deleted: null };
    const flagged = { listed: true, deleted: true };
    const there = { listed: true, deleted: false };
    const skus = (...pairs) => ({ present: true, rows: pairs.map(([skuId, deleted]) => ({ skuId, deleted })) });
    const itemWant = wantOf();
    assert.deepEqual(requestedAfterDelete({ want: itemWant, affectedIds: ['S2', 'S1'] }), { itemGone: true, skusGone: true });
    assert.deepEqual(observedAfterDelete({ list: gone, skus: skus(['S1', true], ['S2', true]), want: itemWant, affectedIds: ['S1', 'S2'] }), { itemGone: true, skusGone: true });
    assert.deepEqual(observedAfterDelete({ list: flagged, skus: { present: false, rows: [] }, want: itemWant, affectedIds: ['S1', 'S2'] }), { itemGone: true, skusGone: true });
    assert.deepEqual(observedAfterDelete({ list: there, skus: skus(['S1', true], ['S2', true]), want: itemWant, affectedIds: ['S1', 'S2'] }), { itemGone: false, skusGone: true });
    assert.deepEqual(observedAfterDelete({ list: gone, skus: skus(['S1', true], ['S2', false]), want: itemWant, affectedIds: ['S1', 'S2'] }), { itemGone: true, skusGone: false });
    assert.deepEqual(observedAfterDelete({ list: gone, skus: skus(['S1', true], ['S2', true], ['S9', false]), want: itemWant, affectedIds: ['S1', 'S2'] }), { itemGone: true, skusGone: false }, 'a SKU that is still there although the item was deleted');
    assert.deepEqual(observedAfterDelete({ list: gone, skus: null, want: itemWant, affectedIds: ['S1'] }), { itemGone: true }, 'a refused SKU read leaves skusGone out: it stays unverified');
    const skuWant = wantOf({ skuIds: ['S2', 'S1'] });
    assert.deepEqual(requestedAfterDelete({ want: skuWant, affectedIds: ['S2', 'S1'] }), { skusGone: ['S1', 'S2'] });
    assert.deepEqual(observedAfterDelete({ list: there, skus: skus(['S1', true], ['S2', false], ['S3', false]), want: skuWant, affectedIds: ['S2', 'S1'] }), { skusGone: ['S1'] });
    assert.deepEqual(observedAfterDelete({ list: there, skus: skus(['S3', false]), want: skuWant, affectedIds: ['S2', 'S1'] }), { skusGone: ['S1', 'S2'] }, 'a SKU that is not in the answer is gone');
    assert.deepEqual(observedAfterDelete({ list: there, skus: null, want: skuWant, affectedIds: ['S1'] }), {});
    // side effects: only the SKU form, only SKUs that were not named
    const before = readMaintainSkus({ skusMap: { I1: threeSkus() } }, 'I1');
    assert.deepEqual(deleteSideEffects({ beforeSkus: before, afterSkus: skus(['S1', true], ['S2', false], ['S3', false]), affectedIds: ['S1'], form: 'sku' }), []);
    assert.match(deleteSideEffects({ beforeSkus: before, afterSkus: skus(['S1', true], ['S2', true], ['S3', false]), affectedIds: ['S1'], form: 'sku' })[0], /SKU S2 was not named and is gone from the item or deleted/);
    assert.match(deleteSideEffects({ beforeSkus: before, afterSkus: { present: false, rows: [] }, affectedIds: ['S1'], form: 'sku' })[0], /SKU S2 was not named/);
    assert.deepEqual(deleteSideEffects({ beforeSkus: before, afterSkus: null, affectedIds: ['S1'], form: 'sku' }), []);
    assert.deepEqual(deleteSideEffects({ beforeSkus: before, afterSkus: skus(['S1', true]), affectedIds: ['S1', 'S2', 'S3'], form: 'item' }), []);
    const wasDeleted = readMaintainSkus({ skusMap: { I1: [skuRow('S1'), skuRow('S2', { deleted: true })] } }, 'I1');
    assert.deepEqual(deleteSideEffects({ beforeSkus: wasDeleted, afterSkus: skus(['S1', true], ['S2', true]), affectedIds: ['S1'], form: 'sku' }), [], 'a SKU deleted before the request is not a side effect of it');
});

// ════════ the command ════════

test('preview: the exact request in the item form and in the SKU form, said to be irreversible; nothing read, nothing sent', async () => {
    const a = await run({}, {});
    assert.deepEqual([a.h.seen.length, a.r.executed, a.r.summary.overall, a.r.object, a.r.write.id, a.r.write.undo, a.r.write.validatedLive, a.r.write.risk], [0, false, 'PREVIEW_ONLY', 'item-delete', 'item.sku.delete', null, true, 'buyer-visible']);
    assert.deepEqual(a.r.items[0].request.body, { itemIds: ['I1'], skuIds: [], options: { asyncExec: false } });
    assert.equal(a.r.items[0].request.method, 'POST');
    assert.match(a.r.items[0].request.url, /\/api\/edith\/product\/batch_delete_sku$/);
    assert.equal(a.r.irreversible, true);
    assert.equal(a.r.warnings.length, 3);
    assert.match(a.r.warnings[0], /IRREVERSIBLE: the platform has no way to bring a deleted item or SKU back.*ids are not used again.*publish a new item/);
    assert.match(a.r.warnings[1], /BUYER-VISIBLE: an item that is on sale is gone from the shop at once/);
    assert.match(a.r.warnings[2], /does not look at the shop or item freeze, at whether the item is on sale, or at unfinished orders/);
    assert.equal('undo' in a.r.items[0], false, 'there is no way back to hint at');
    assert.match(a.r.note, /--read-current reads the item/);
    const b = await run({ 'sku-id': 'S1,S2' }, {});
    assert.deepEqual(b.r.items[0].request.body, { itemIds: [], skuIds: ['S1', 'S2'], options: { asyncExec: false } });
    assert.deepEqual([b.h.seen.length, b.r.object, b.r.skuIds, b.r.items[0].targetKind], [0, 'sku-delete', ['S1', 'S2'], 'sku-delete']);
    assert.equal(a.r.items[0].targetKind, 'item-delete');
});

test('--read-current reads (read only) and says what --execute would do; nothing is sent', async () => {
    const a = await run({ 'read-current': true }, {});
    assert.deepEqual(seq(a.h), ['POST check_freeze', 'POST get_common_config', 'POST search_item_v2', 'POST get_skus_by_item_ids']);
    assert.equal(a.st.writes.length, 0);
    assert.equal(a.r.executed, false);
    assert.equal(a.r.summary.overall, 'PREVIEW_ONLY');
    assert.deepEqual(a.r.current, { listed: true, buyable: true, skuCount: 3, onShelfSkuCount: 3, itemFreeze: false, sellerFreeze: false, syncThreshold: 15 });
    assert.equal(a.r.executeWould.outcome, 'SEND');
    assert.deepEqual([a.r.executeWould.skus, a.r.executeWould.units, a.r.executeWould.wholeItem], [['S1', 'S2', 'S3'], 3, true]);
    assert.match(a.r.executeWould.warnings[0], /on sale now/);
    assert.match(a.r.note, /the item was read \(read only\); nothing was sent/);
    assert.match(a.h.notes.join('\n'), /\[READ\] --read-current: reading .* \(read only\); nothing is sent/);
    assert.deepEqual(a.r.items[0].request.body, { itemIds: ['I1'], skuIds: [], options: { asyncExec: false } });
    // a conflict is told, a no-op is told
    const c = await run({ 'read-current': true }, { item: itemRow({ is_item_attend_promotion: true }) });
    assert.deepEqual([c.r.executeWould.outcome, /定金预售/.test(c.r.executeWould.why)], ['STATE_CONFLICT', true]);
    const n = await run({ 'read-current': true }, { item: itemRow({ deleted: true }) });
    assert.deepEqual([n.r.executeWould.outcome, n.r.executeWould.why], ['NO_CHANGE_NEEDED', 'the list row says deleted: true']);
    const m = await run({ 'read-current': true }, { listMissing: true });
    assert.deepEqual([m.r.current, m.r.executeWould.outcome], [{ listed: false }, 'STATE_CONFLICT']);
    for (const x of [a, c, n, m]) assert.equal(JSON.stringify(x.r).includes('SECRET'), false);
    // not with --execute, not over HTTP
    await assert.rejects(() => cmd.run(norm({ 'read-current': true, execute: true }), harness(() => { throw new Error('nothing should be sent'); }).ctx), usage);
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run(norm({ 'read-current': true, transport: 'http' }), h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

test('execute, the item form: the limit, the shop, the item and its SKUs are read, ONE request naming the item, the list and the SKUs are read again → VERIFIED_SUCCESS; there is no undo', async () => {
    const { r, h, st, out } = await run({ execute: true }, {});
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST get_common_config', 'POST search_item_v2', 'POST get_skus_by_item_ids', 'POST batch_delete_sku', 'POST search_item_v2', 'POST get_skus_by_item_ids']);
    assert.equal(h.seen[4].rawBody, '{"itemIds":["I1"],"skuIds":[],"options":{"asyncExec":false}}');
    assert.deepEqual(h.seen[1].body, { configName: [25] });
    assert.deepEqual(h.seen[3].body, { itemIds: ['I1'], searchSkuDetailOption: { withLogisticsInfo: true, withDepositPreSaleInfo: true, withLockInfo: true, withItemLockInfo: true, withItemInfo: true } });
    assert.deepEqual(h.seen[6].body, { itemIds: ['I1'] });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['itemGone', 'skusGone']);
    assert.deepEqual(it.readBack.info.skusRead, true);
    assert.equal(it.readBack.info.listed, false);
    assert.equal('undo' in it, false);
    assert.equal('recheck' in it, false, 'a verified row has nothing to re-check');
    assert.deepEqual(it.state.before, { buyable: true, onShelfSkuCount: 3, skuCount: 3 });
    assert.deepEqual([it.state.form, it.state.units, it.state.skusNamed], ['item', 3, 3]);
    assert.match(it.state.warnings[0], /on sale now/);
    assert.equal(it.targetId, 'I1');
    assert.equal(r.write.undo, null);
    assert.equal(JSON.stringify(r).includes('SECRET'), false, 'neither the item\'s name nor a SKU\'s is printed');
});

test('execute, the SKU form: the request names the SKUs, only those are deleted; the list still has the item', async () => {
    const { r, h, st } = await run({ 'sku-id': ['S1', 'S3'], execute: true }, {});
    assert.deepEqual(h.seen[4].body, { itemIds: [], skuIds: ['S1', 'S3'], options: { asyncExec: false } });
    assert.deepEqual(st.skus.map((s) => s.deleted), [true, false, true]);
    const it = r.items[0];
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(it.readBack.matched, ['skusGone']);
    assert.equal(r.object, 'sku-delete');
    assert.equal(it.readBack.info.listed, true);
    assert.equal(it.readBack.info.skusStillThere, 1);
    assert.deepEqual([it.state.form, it.state.units, it.state.skusNamed], ['sku', 2, 2]);
});

test('the list is an index that lags: the read-back waits and reads again (only reads), then agrees', async () => {
    const { r, h, st } = await run({ execute: true }, { lag: 1 });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.items[0].readBack.reads, 2);
    assert.deepEqual(h.sleeps, [2000]);
    assert.equal(st.writes.length, 1, 'never a second delete');
    assert.equal(seq(h).filter((x) => x === 'POST batch_delete_sku').length, 1);
    assert.equal(st.listReads, 3, 'once before, then twice after');
    // a platform that keeps showing it: accepted, not verified, and the recheck is a read
    const stuck = await run({ execute: true }, { lag: 9 });
    assert.equal(stuck.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(stuck.r.items[0].readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['itemGone', true, false]]);
    assert.equal(stuck.h.sleeps.length, 3);
    assert.match(stuck.r.items[0].recheck, /xhs item --item-id I1/);
    assert.equal(stuck.st.writes.length, 1);
});

test('a deleted item can read back as a row that says deleted, and its SKUs as rows that say deleted or as no rows at all', async () => {
    for (const cfg of [{ listAfter: 'flagged' }, { skusAfter: 'absent' }, { listAfter: 'flagged', skusAfter: 'absent' }]) {
        const { r } = await run({ execute: true }, cfg);
        assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS', JSON.stringify(cfg));
    }
});

test('already gone → NO_CHANGE_NEEDED and nothing is sent: a row that says deleted, or every SKU named already deleted', async () => {
    const a = await run({ execute: true }, { item: itemRow({ deleted: true }) });
    assert.deepEqual([a.r.items[0].outcome, a.st.writes.length, a.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    const b = await run({ 'sku-id': 'S1', execute: true }, { skus: [skuRow('S1', { deleted: true }), skuRow('S2')] });
    assert.deepEqual([b.r.items[0].outcome, b.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('refused before sending (STATE_CONFLICT) with the page\'s words, nothing written', async () => {
    const cases = [
        [{}, { item: itemRow({ is_item_attend_promotion: true }) }, /商品正在参加定金预售活动，定金期结束后可以删除/],
        [{}, { item: itemRow({ item_lock_infos: [lock('DELETE_SKU', 'ITEM')] }) }, /大促期间，不可删除/],
        [{}, { item: itemRow({ item_lock_infos: [lock('DELETE_SKU', 'SKU', ['S2'])] }) }, /大促期间，不可删除/],
        [{ 'sku-id': 'S1' }, { skus: [skuRow('S1', { isItemAttendPromotion: true }), skuRow('S2')] }, /S1: 商品正在参加定金预售活动/],
        [{ 'sku-id': 'S2' }, { skus: [skuRow('S1'), skuRow('S2', { itemLockInfos: [lock('DELETE_SKU', 'SKU', ['S2'])] })] }, /S2: 大促期间，不可删除/],
        [{ 'sku-id': 'NOPE' }, {}, /not SKUs of item I1/],
        [{}, { item: itemRow({ sku_count: 16 }) }, /16 units/],
        [{}, { threshold: '2' }, /3 units.*more than 2/],
        [{}, { listMissing: true }, /not in the 商品管理 list/],
        [{}, { skus: [] }, /no SKU that is not deleted/],
    ];
    for (const [opts, cfg, re] of cases) {
        const { r, st, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], String(re));
        assert.match(r.items[0].detail, re);
    }
});

test('what the page does not check does not stop it: a frozen shop, a frozen item, an item that is not on sale are sent and the platform answers', async () => {
    const a = await run({ execute: true }, { freeze: true });
    assert.deepEqual([a.r.items[0].outcome, a.st.writes.length], ['VERIFIED_SUCCESS', 1]);
    assert.match(a.r.items[0].state.warnings.join(' '), /shop is frozen/);
    const b = await run({ execute: true }, { item: itemRow({ item_freeze: true, buyable: false, on_shelf_sku_count: 0 }) });
    assert.deepEqual([b.r.items[0].outcome, b.st.writes.length], ['VERIFIED_SUCCESS', 1]);
    assert.match(b.r.items[0].state.warnings.join(' '), /item is frozen/);
    assert.doesNotMatch(b.r.items[0].state.warnings.join(' '), /on sale now/);
});

test('an ok answer with failure rows is read back all the same: gone anyway → OBSERVED_DESIRED_STATE; still there → FAILED with the platform\'s words (never the names, never an amount)', async () => {
    const fail = (ids) => ids.map((id) => ({ id, name: 'SECRET-SKU-NAME', message: '商品存在未完成订单，不可删除', extendAttrs: { errCode: '310', difAmount: 12345 } }));
    const moved = await run({ execute: true }, { failData: fail(['S1']) });
    const a = moved.r.items[0];
    assert.equal(a.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(a.detail, /reported a failure for the object \(S1: 商品存在未完成订单，不可删除 \[310\]\), yet the read-back shows the requested state/);
    assert.equal(moved.out.exitCode, 1, 'a failure row is never a clean exit');
    const still = await run({ execute: true }, { failData: fail(['S2']), apply: 'ignore' });
    const b = still.r.items[0];
    assert.equal(b.outcome, 'FAILED');
    assert.match(b.detail, /refused the object: S2: 商品存在未完成订单，不可删除 \[310\]; the read-back shows the requested state was not reached/);
    assert.deepEqual(b.readBack.mismatched.map((m) => m.field), ['itemGone', 'skusGone']);
    for (const x of [moved, still]) {
        assert.equal(JSON.stringify(x.r).includes('SECRET'), false);
        assert.equal(JSON.stringify(x.r).includes('12345'), false, 'a shortfall is the seller\'s money and is not printed');
        assert.equal(seq(x.h).length >= 7, true, 'read back after the request');
        assert.equal(x.st.writes.length, 1, 'never retried');
    }
});

test('a platform that says ok without deleting, or deletes only part of it → ACCEPTED_UNVERIFIED with what did not follow, and the recheck read', async () => {
    const ignored = await run({ execute: true }, { apply: 'ignore' });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.mismatched.map((m) => m.field), ['itemGone', 'skusGone']);
    assert.match(ignored.r.items[0].recheck, /xhs item --item-id I1.*a delete cannot be taken back/);
    assert.equal(ignored.out.exitCode, 1);
    assert.equal(ignored.st.writes.length, 1);
    const part = await run({ execute: true }, { apply: 'first', listAfter: 'flagged' });
    assert.equal(part.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(part.r.items[0].readBack.mismatched.map((m) => [m.field, m.observed]), [['skusGone', false]]);
    const no = await run({ execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
    assert.match(no.r.items[0].detail, /无权限/);
});

test('the platform\'s "no" on a delete — a refusal or a gateway error that says nothing about the item — is FAILED with the re-check and what the item was; nothing is sent again', async () => {
    const sku = FX.skuRow.basePriceInfo;
    const was = { mainItemId: 'M1', skus: ['S1', 'S2', 'S3'].map((skuId) => ({ skuId, price: sku.price, originalPrice: sku.originalPrice })) };
    for (const msg of ['无权限', 'i/o timeout']) {
        const x = await channelRun({ execute: true }, { item: itemRow({ is_channel: true, orig_item_id: 'M1' }), answer: { code: -1, success: false, msg } });
        const row = x.r.items[0];
        assert.deepEqual([row.outcome, x.out.exitCode, x.st.writes.length], ['FAILED', 1, 1], msg);
        assert.match(row.detail, new RegExp(msg));
        assert.match(row.recheck, /xhs channel-items --keyword I1 .*a timeout or a gateway error does not say that nothing was deleted/, `${msg}: the delete cannot be taken back, so where it stands is read first`);
        assert.deepEqual(row.state.was, was, `${msg}: the row keeps what the item was — a failure row has no read-back to take it from`);
        assert.equal(JSON.stringify(row).includes('SECRET-'), false, 'no product text');
    }
    // a main item's form has no main item to name
    const plain = await run({ execute: true }, { answer: { code: -1, success: false, msg: 'i/o timeout' } });
    assert.equal('mainItemId' in plain.r.items[0].state.was, false);
    assert.match(plain.r.items[0].recheck, /xhs item --item-id I1/);
    // an answer that went through keeps it too (the read-back row)
    const done = await channelRun({ execute: true }, { item: itemRow({ is_channel: true, orig_item_id: 'M1' }) });
    assert.deepEqual([done.r.items[0].outcome, done.r.items[0].state.was], ['VERIFIED_SUCCESS', was]);
});

test('--item-id names one item: given twice it is a usage error, not "the last one wins" (a delete must never silently pick one of two)', () => {
    assert.deepEqual(cmd.options['item-id'], { type: 'string', once: true });
    assert.equal(parseArgs(['--item-id', 'I1', '--channel'], cmd.options).opts['item-id'], 'I1');
    for (const argv of [['--item-id', 'I1', '--channel', '--item-id', 'I2'], ['--item-id=I1', '--item-id=I2']]) assert.throws(() => parseArgs(argv, cmd.options), (e) => usage(e) && /--item-id is given twice/.test(e.message), argv.join(' '));
});

test('a SKU the request did not name that goes with it → CHANGED_WITH_SIDE_EFFECT, with what moved', async () => {
    const p = platform({ apply: 'ignore' });
    const orig = p.handler;
    const h = harness((r) => {
        const out = orig(r);
        if (r.pathname === DELETE) { p.st.skus[0].deleted = true; p.st.skus[1].deleted = true; }
        return out;
    });
    const { result } = await cmd.run(norm({ 'sku-id': 'S1', execute: true }), h.ctx);
    assert.equal(result.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(result.items[0].readBack.sideEffects[0], /SKU S2 was not named and is gone from the item or deleted/);
});

test('the SKU read after the delete is refused by the platform → accepted, not verified: the list says gone, the SKUs are not read back, and the platform\'s words are kept', async () => {
    const { r, out } = await run({ execute: true }, { skusAfter: 'refuse' });
    const it = r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.matched, ['itemGone']);
    assert.deepEqual(it.readBack.unverified, ['skusGone']);
    assert.match(it.detail, /the SKU read after the delete was refused by the platform .*商品不存在/);
    assert.equal(it.readBack.info.skusRead, false);
    assert.equal(out.exitCode, 1);
});

test('only the platform\'s own refusal of the SKU read is a missing piece of evidence: a login that is gone or a changed answer ends the read-back (and a login stops the run, exit 77)', async () => {
    const after = (answerOf) => {
        const p = platform();
        const h = harness((r) => (r.pathname === SKUSP && p.st.wrote ? answerOf() : p.handler(r)));
        return cmd.run(norm({ execute: true }), h.ctx).then((out) => ({ out, r: out.result, st: p.st }));
    };
    const login = await after(() => ({ code: 401, success: false, msg: '登录已过期，请重新登录', data: null }));
    assert.equal(login.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(login.r.items[0].detail, /read-back failed/);
    assert.equal(login.out.exitCode, 77, 'a login that is gone stops the run');
    assert.equal(login.r.items[0].readBack, undefined, 'nothing is claimed from a read that did not happen');
    const shape = await after(() => ok({ somethingElse: 1 }));
    assert.equal(shape.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(shape.r.items[0].detail, /read-back failed.*no "skusMap" object/);
    assert.equal(shape.out.exitCode, 1);
    assert.equal(shape.st.writes.length, 1);
});

test('the list read after the write is the same read as before it: the one item, a page of one', async () => {
    const { h } = await run({ execute: true }, {});
    assert.deepEqual(h.seen[5].body, h.seen[2].body);
    assert.deepEqual(h.seen[5].body.search_filter, { card_type: 1, is_channel: false, item_ids: ['I1'] });
    assert.equal(h.seen[5].body.page_size, 1);
});

test('an answer that carries a task id although the request is the synchronous form: the work may be running — accepted, not verified', async () => {
    const { r } = await run({ execute: true }, { task: 'TASK-1' });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /task id \(TASK-1\).*task-history --task-id TASK-1/);
});

test('a read that cannot be judged stops the delete before anything is sent: a bad limit, a failed freeze read, a field missing from the list row, a changed SKU answer', async () => {
    const bad = itemRow(); delete bad.sku_count;
    const noLocks = skuRow('S1'); delete noLocks.itemLockInfos;
    const cfgs = [
        { config: ok({ response: { success: true }, configInfo: { SYNC_BATCH_THRESHOLD: 'many' } }) }, { config: ok({ response: { success: false, msg: 'x' }, configInfo: {} }) },
        { item: bad }, { skus: [noLocks, skuRow('S2')] }, { skus: [{ ...skuRow('S1'), basePriceInfo: undefined }] },
        { item: itemRow({ item_lock_infos: [{ lockField: 'DELETE_SKU' }] }) },
    ];
    for (const cfg of cfgs) {
        const { r, st } = await run({ execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
        assert.match(r.items[0].detail, /could not be read/);
    }
});

test('the list after the write is not a list: accepted, not verified, never VERIFIED', async () => {
    const p = platform();
    const h = harness((r) => {
        if (r.pathname === LISTP && p.st.wrote) return ok({ somethingElse: 1 });
        return p.handler(r);
    });
    const { result, exitCode } = await cmd.run(norm({ execute: true }), h.ctx);
    assert.equal(result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(result.items[0].detail, /read-back failed/);
    assert.match(result.items[0].recheck, /xhs item --item-id I1/);
    assert.equal(exitCode, 1);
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
    await cmd.run(norm({ execute: true }), h.ctx);
    assert.equal(apps.length, 7);
    assert.deepEqual([...new Set(apps)], ['itemark']);
});

test('usage is checked before anything is read or sent; a delete goes over direct HTTP only as its acceptance run (an XYS app\'s: unsigned)', async () => {
    const bad = [{}, { 'item-id': '' }, { 'item-id': 'a/b' }, { 'item-id': 'I1', 'sku-id': ['S1', 'S1'] }, { 'item-id': 'I1', 'sku-id': ['a b'] }, { 'item-id': 'I1', 'sku-id': Array.from({ length: 11 }, (_, i) => `S${i}`) }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run(norm({ execute: true, transport: 'http' }), h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    const h2 = harness(() => { throw new Error('nothing should be sent'); });
    h2.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run(norm({ execute: true }), h2.ctx), usage);
    assert.equal(h2.seen.length, 0);
    const h3 = harness(() => { throw new Error('nothing should be sent'); });
    assert.deepEqual(requireWriteTransport({ transport: 'http', 'http-acceptance': true }, { env: {} }, { write: 'item.sku.delete', app: 'itemark' }), { transport: 'http', acceptanceRun: true, unsigned: true }, 'an XYS app\'s write goes over HTTP only as its acceptance run, unsigned (authorized 2026-10-19)');
    assert.equal(h3.seen.length, 0);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['item-delete'], ['item-delete', '--item-id', 'a b'], ['item-delete', '--item-id', 'I1', '--sku-id', 'S1,S1'], ['item-delete', '--item-id', 'I1', '--read-current', '--execute']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['item-delete', '--item-id', 'I1', '--sku-id', 'S1,S2'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const parsed = JSON.parse(pre.stdout);
        assert.deepEqual(parsed.items[0].request.body, { itemIds: [], skuIds: ['S1', 'S2'], options: { asyncExec: false } });
        assert.equal(parsed.irreversible, true);
        assert.equal(chrome.count(), 0);
        const http = await cli(['item-delete', '--item-id', 'I1', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  item-delete /);
        assert.match((await cli(['item-delete', '--help'], {})).stdout, /xhs item-delete .*IRREVERSIBLE/);
    } finally { await chrome.close(); }
});

// ════════ --channel: a channel item is another view of the list ════════

const channelRun = (opts, cfg = {}) => run({ channel: true, ...opts }, { item: itemRow({ is_channel: true }), ...cfg });

test('--channel: the preview is the same request, said to be for a channel item; nothing is read or sent', async () => {
    const a = await channelRun({});
    assert.deepEqual([a.h.seen.length, a.r.executed, a.r.channel, a.r.object], [0, false, true, 'item-delete']);
    assert.deepEqual(a.r.items[0].request.body, { itemIds: ['I1'], skuIds: [], options: { asyncExec: false } });
    assert.equal(a.r.write.id, 'item.sku.delete');
});

test('--channel: the item and its read-back come from the 渠道商品 view (is_channel true in the list body, before and after), and the delete is the same request → VERIFIED_SUCCESS', async () => {
    const { r, h, st, out } = await channelRun({ execute: true });
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST get_common_config', 'POST search_item_v2', 'POST get_skus_by_item_ids', 'POST batch_delete_sku', 'POST search_item_v2', 'POST get_skus_by_item_ids']);
    assert.deepEqual(h.seen[2].body.search_filter, { card_type: 1, is_channel: true, item_ids: ['I1'] });
    assert.deepEqual(h.seen[5].body.search_filter, { card_type: 1, is_channel: true, item_ids: ['I1'] });
    assert.equal(h.seen[4].rawBody, '{"itemIds":["I1"],"skuIds":[],"options":{"asyncExec":false}}');
    assert.deepEqual([r.items[0].outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.equal(r.channel, true);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
});

test('--channel: a main item is not in the channel view → STATE_CONFLICT in the view\'s words, nothing sent; the default view says the other way round', async () => {
    const a = await run({ channel: true, execute: true }, {});
    assert.equal(a.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(a.r.items[0].detail, /not in the 渠道商品 list: a wrong id, a main item \(another view\), an item that is already deleted .*one made less than about a minute ago \(the list lags behind a write\)/);
    assert.equal(a.st.writes.length, 0);
    const b = await run({ execute: true }, { item: itemRow({ is_channel: true }) });
    assert.equal(b.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(b.r.items[0].detail, /a channel item \(another view — --channel\), or one made less than about a minute ago/);
    assert.equal(b.st.writes.length, 0);
});

test('--channel: a platform that ignores the view (it answers the main item for the channel view) is not believed — nothing is judged on that row', async () => {
    const a = await run({ channel: true, execute: true }, { viewIgnored: true });
    assert.equal(a.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(a.r.items[0].detail, /came back as a main item although the 渠道商品 view was asked for.*filter was not applied/);
    assert.equal(a.st.writes.length, 0);
    const b = await run({ execute: true }, { item: itemRow({ is_channel: true }), viewIgnored: true });
    assert.match(b.r.items[0].detail, /came back as a channel item although the 商品管理 view was asked for/);
    assert.equal(b.st.writes.length, 0);
});

test('--channel: a delete that did nothing is told with the channel list as the re-check; --sku-id is not offered for a channel item', async () => {
    const a = await channelRun({ execute: true }, { apply: 'ignore' });
    assert.equal(a.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(a.r.items[0].recheck, /xhs channel-items --keyword I1 .*The list lags about a minute behind a write/, 'the list says where a delete stands: a deleted channel item\'s render only answers 商品不存在');
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'item-id': 'I1', channel: true, 'sku-id': ['S1'], execute: true }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});
