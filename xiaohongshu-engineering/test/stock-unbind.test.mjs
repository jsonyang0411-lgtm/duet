// `stock-unbind` (the 库存管理 list's 「解除」 icon of a multi-warehouse SKU) against a simulated platform: the shop's freeze, the stock list row of the SKU and remove_sku_whcodes, which
// takes the named warehouse off the SKU. Asserted: the page's body and the registry's hold on it, the page's own rule for the icon (every reason it is not drawn → STATE_CONFLICT,
// nothing sent), what is read before and after, the outcomes that are not clean, that no name of an item or SKU is printed, and that nothing is sent without --execute, over HTTP,
// or twice. The account the command was built on has no multi-warehouse SKU: every row here is a fabricated shape that follows the real rows' fields (checked 2026-10-13).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    UNBIND_PATH, checkSkuId, checkWarehouse, iconProblems, judgeUnbind, observedAfterUnbind, otherWarehousesMoved, stockFacts, stockSubject, stockUnbindProblem, unbindBody,
} from '../src/ark/stock-write-more.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/stock-unbind.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';
import { requireWriteTransport } from '../src/commands/named.mjs';

const P = '/api/edith/product/';
const [FREEZE, LIST, UNBIND] = ['check_freeze', 'stock/search_sku', 'remove_sku_whcodes'].map((x) => P + x);
const SKU = '6ab000000000000000000a01';
const ITEM = '6ac000000000000000000b01';
const clone = (o) => JSON.parse(JSON.stringify(o));
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

/** A stock list row of a multi-warehouse SKU, with the fields the real rows carry (checked 2026-10-13) and values that are not an account's. */
const row = (o = {}) => ({
    skuId: SKU, itemId: ITEM, skuName: 'SECRET-SKU-NAME', itemName: 'SECRET-ITEM-NAME', barcode: 'BARCODE-SECRET', sellerId: 'SELLER-SECRET', buyable: true, available: true,
    freeze: false, itemFreeze: false, deleted: false, isChannel: false, unionType: 0, ipq: 1, stockType: 1, enableMultiWarehouse: true,
    baseStockInfos: [{ whcode: 'WH-A', whcodeCN: '仓A', stock: 10, reservedStock: 0, init: true }, { whcode: 'WH-B', whcodeCN: '仓B', stock: 4, reservedStock: 1, init: false }],
    ...o,
});

/**
 * The simulated platform. `apply` is what remove_sku_whcodes does: 'apply' (takes the named warehouse off the SKU), 'ignore' (answers ok and does nothing), 'all' (takes every
 * warehouse off), 'vanish' (the SKU is no longer on the list afterwards). `stray` rows are other SKUs a search by code also returned.
 */
function platform({ sku = row(), freeze = false, apply = 'apply', answer, failData, task, stray = [], freezeAnswer } = {}) {
    const st = { sku: clone(sku), writes: [], lists: 0, wrote: false, vanished: false };
    const handler = (r) => {
        if (r.pathname === FREEZE) return freezeAnswer ?? ok({ response: { success: true, code: 200 }, sellerFreeze: freeze });
        if (r.pathname === LIST) {
            st.lists += 1;
            if (st.vanished) return ok({ skus: [], total: 0 });
            return ok({ skus: [st.sku, ...stray.map(clone)], total: 1 + stray.length });
        }
        if (r.pathname === UNBIND) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, method: r.method });
            st.wrote = true;
            if (answer) return answer;
            const named = r.body.whcodes[0];
            if (apply === 'apply') st.sku.baseStockInfos = st.sku.baseStockInfos.filter((b) => b.whcode !== named);
            else if (apply === 'all') st.sku.baseStockInfos = [];
            else if (apply === 'vanish') st.vanished = true;
            return ok({ ...(failData ? { failData } : {}), ...(task ? { taskId: task } : {}) });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const base = { 'sku-id': SKU, warehouse: 'WH-A', execute: true };
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ ...base, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(P, '')}`);

// ════════ the request and the registry ════════

test('unbindBody is the page\'s request: the SKU and a list of exactly one warehouse, camelCase; ids and codes are checked', () => {
    assert.equal(JSON.stringify(unbindBody({ skuId: SKU, whcode: 'WH-A' })), `{"skuId":"${SKU}","whcodes":["WH-A"]}`);
    assert.equal(UNBIND_PATH, 'edith:/product/remove_sku_whcodes');
    for (const bad of [{ skuId: '', whcode: 'WH-A' }, { skuId: SKU, whcode: '' }, { skuId: 'a b', whcode: 'WH-A' }, { skuId: SKU, whcode: 'a/b' }, { skuId: SKU, whcode: 'x'.repeat(41) }, { whcode: 'WH-A' }]) {
        assert.throws(() => unbindBody(bad), usage, JSON.stringify(bad));
    }
    assert.equal(checkSkuId(` ${SKU} `), SKU);
    assert.equal(checkWarehouse(' WH-DEFAULT '), 'WH-DEFAULT');
    assert.throws(() => checkWarehouse('a b', '--warehouse'), usage);
});

test('the registry holds the unbind to the page\'s form: one SKU and exactly one warehouse code, no other key, no "continue" flag; it has no undo and is not a read', () => {
    const send = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${UNBIND}`, body: JSON.stringify(b) });
    const good = { skuId: SKU, whcodes: ['WH-A'] };
    assert.equal(assertWriteRequest(send(good), 'item.stock.unbind').id, 'item.stock.unbind');
    for (const [bad, why] of [
        [{ ...good, whcodes: [] }, 'no warehouse'], [{ ...good, whcodes: ['WH-A', 'WH-B'] }, 'two warehouses (the page sends the one of the row)'], [{ ...good, whcodes: 'WH-A' }, 'not a list'],
        [{ ...good, whcodes: [7] }, 'a numeric code'], [{ ...good, whcodes: ['a/b'] }, 'a path-like code'], [{ ...good, skuId: '' }, 'an empty SKU'], [{ ...good, skuId: 7 }, 'a numeric SKU'], [{ ...good, skuId: 'a b' }, 'a SKU id with a space'], [{ ...good, skuId: 'a/b' }, 'a path-like SKU id'],
        [{ ...good, force: true }, 'a continue flag'], [{ ...good, confirm: true }, 'another flag'], [{ ...good, whcode: 'WH-A' }, 'the clear\'s key'], [{ whcodes: ['WH-A'] }, 'no SKU'],
        [{ ...good, skuIds: [SKU] }, 'the batch key'],
    ]) assert.throws(() => assertWriteRequest(send(bad), 'item.stock.unbind'), refused, why);
    assert.equal(stockUnbindProblem(good), null);
    assert.match(stockUnbindProblem({ skuId: SKU, whcodes: ['A', 'B'] }), /exactly one warehouse/);
    const e = writeEntry('item.stock.unbind');
    assert.deepEqual([e.risk, e.undo, e.live, e.read, e.method, e.path, e.keys], ['buyer-visible', null, null, 'stock', 'POST', '/api/edith/product/remove_sku_whcodes', ['skuId', 'whcodes']]);
    assert.match(e.note, /没有撤销/);
    assert.equal(isReadRequest('POST', UNBIND), false);
    assert.throws(() => assertWriteRequest({ method: 'DELETE', url: `https://ark.xiaohongshu.com${UNBIND}`, body: JSON.stringify(good) }, 'item.stock.unbind'), refused, 'the registered method only');
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${UNBIND}`, body: 'not json' }, 'item.stock.unbind'), refused);
});

// ════════ the row and the page's rule ════════

test('stockFacts: the fields the page\'s rule reads must be there — a missing flag is not "off", a missing ipq is not 1', () => {
    const f = stockFacts(row());
    assert.deepEqual([f.skuId, f.enableMultiWarehouse, f.unionType, f.ipq, f.itemFreeze, f.isChannel, f.deleted], [SKU, true, 0, 1, false, false, false]);
    assert.deepEqual(f.warehouses, [{ whcode: 'WH-A', stock: 10, reservedStock: 0 }, { whcode: 'WH-B', stock: 4, reservedStock: 1 }]);
    const without = (k) => { const r = row(); delete r[k]; return r; };
    for (const k of ['deleted', 'isChannel', 'enableMultiWarehouse', 'itemFreeze', 'unionType', 'ipq', 'baseStockInfos']) {
        assert.throws(() => stockFacts(without(k)), mismatch, k);
    }
    for (const bad of [row({ ipq: '1' }), row({ enableMultiWarehouse: 'true' }), row({ baseStockInfos: [{ whcode: 'WH-A' }] }), row({ baseStockInfos: [{ stock: 1 }] }),
        row({ baseStockInfos: [{ whcode: 'WH-A', stock: 1 }, { whcode: 'WH-A', stock: 2 }] }), 'text', null]) {
        assert.throws(() => stockFacts(bad), mismatch);
    }
    assert.equal(stockFacts(row({ baseStockInfos: [{ whcode: 'WH-A', stock: 3 }] })).warehouses[0].reservedStock, null, 'a reservedStock the row does not carry is null, not 0');
});

test('stockSubject: the row of the SKU asked for among the rows a search returned; another SKU\'s row is a stray, a second row of the same SKU is a changed answer', () => {
    const s = stockSubject([row({ skuId: 'OTHER-SKU' }), row()], SKU);
    assert.deepEqual([s.found, s.stray, s.facts.skuId], [true, 1, SKU]);
    assert.deepEqual(stockSubject([], SKU), { found: false, facts: null, stray: 0 });
    assert.throws(() => stockSubject([row(), row()], SKU), mismatch);
});

test('iconProblems: every reason the page draws no icon, each on its own — not a multi-warehouse SKU, a 组合品, a channel SKU, a 多包组, a frozen shop or item, a deleted SKU', () => {
    const facts = (o = {}) => stockFacts(row(o));
    const one = (o, opts = {}) => iconProblems(facts(o), { sellerFreeze: false, action: 'unbind', ...opts });
    assert.deepEqual(one({}), []);
    assert.match(one({ enableMultiWarehouse: false })[0], /not a 多仓区域库存 SKU .*解除绑定/);
    assert.match(iconProblems(facts({ enableMultiWarehouse: false }), { sellerFreeze: false, action: 'clear' })[0], /stock-adjust --set 0/);
    assert.match(one({ unionType: 1 })[0], /组合品/);
    assert.match(one({ isChannel: true })[0], /channel SKU/);
    assert.match(one({ ipq: 2 })[0], /多包组 \(ipq 2 > 1\)/);
    assert.match(one({}, { sellerFreeze: true })[0], /shop is frozen/);
    assert.match(one({ itemFreeze: true })[0], /item is frozen/);
    assert.match(one({ deleted: true })[0], /deleted/);
    assert.equal(one({ enableMultiWarehouse: false, unionType: 1, isChannel: true, ipq: 3, itemFreeze: true, deleted: true }, { sellerFreeze: true }).length, 7, 'every reason that holds is said');
});

test('judgeUnbind: the request and what the list must show afterwards; a warehouse the SKU does not have, or any reason the icon is not there, is a conflict', () => {
    const subject = (o) => stockSubject([row(o)], SKU);
    const j = judgeUnbind({ subject: subject(), sellerFreeze: false, whcode: 'WH-A' });
    assert.deepEqual(j.request, { skuId: SKU, whcodes: ['WH-A'] });
    assert.deepEqual(j.requested, { warehouses: ['WH-B'] });
    assert.deepEqual(j.others.map((w) => w.whcode), ['WH-B']);
    assert.equal(j.warnings.length, 1, 'only the buyer-visible warning while the SKU keeps another warehouse');
    // the only warehouse: the page allows it, the SKU is left with none — said
    const only = judgeUnbind({ subject: subject({ baseStockInfos: [{ whcode: 'WH-A', stock: 3 }] }), sellerFreeze: false, whcode: 'WH-A' });
    assert.deepEqual(only.requested, { warehouses: [] });
    assert.match(only.warnings[0], /only warehouse.*no warehouse/);
    assert.match(judgeUnbind({ subject: stockSubject([], SKU), sellerFreeze: false, whcode: 'WH-A' }).conflict, /not on the common stock list/);
    assert.match(judgeUnbind({ subject: subject(), sellerFreeze: false, whcode: 'WH-Z' }).conflict, /no stock record in warehouse "WH-Z" \(it has: WH-A, WH-B\)/);
    assert.match(judgeUnbind({ subject: subject({ enableMultiWarehouse: false }), sellerFreeze: false, whcode: 'WH-A' }).conflict, /多仓区域库存/);
    assert.match(judgeUnbind({ subject: subject(), sellerFreeze: true, whcode: 'WH-A' }).conflict, /shop is frozen/);
});

test('observedAfterUnbind / otherWarehousesMoved: the warehouses left, sorted; a SKU the list no longer shows reads back as nothing; a warehouse that was not named and is gone is a side effect', () => {
    assert.deepEqual(observedAfterUnbind(stockSubject([row({ baseStockInfos: [{ whcode: 'WH-B', stock: 4 }, { whcode: 'WH-A', stock: 1 }] })], SKU)), { warehouses: ['WH-A', 'WH-B'] });
    assert.deepEqual(observedAfterUnbind(stockSubject([], SKU)), {});
    const others = [{ whcode: 'WH-B', stock: 4, reservedStock: 1 }];
    assert.deepEqual(otherWarehousesMoved({ others, subject: stockSubject([row({ baseStockInfos: [{ whcode: 'WH-B', stock: 4 }] })], SKU), action: 'unbind' }), []);
    assert.deepEqual(otherWarehousesMoved({ others, subject: stockSubject([row({ baseStockInfos: [{ whcode: 'WH-B', stock: 1 }] })], SKU), action: 'unbind' }), [], 'a stock that moved is not an unbind\'s business');
    assert.match(otherWarehousesMoved({ others, subject: stockSubject([row({ baseStockInfos: [] })], SKU), action: 'unbind' })[0], /WH-B, which was not named, is no longer listed/);
    assert.match(otherWarehousesMoved({ others, subject: stockSubject([], SKU), action: 'unbind' })[0], /no longer on the common stock list/);
});

// ════════ the command ════════

test('preview: the exact request, nothing read, nothing sent, no undo (there is none), the reach said', async () => {
    const { r, h, out } = await run({ execute: undefined });
    assert.equal(h.seen.length, 0);
    assert.deepEqual([r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.undo, r.write.validatedLive, out.exitCode], [false, 'PREVIEW_ONLY', 'item.stock.unbind', 'buyer-visible', null, false, 0]);
    assert.deepEqual(r.items[0].request.body, { skuId: SKU, whcodes: ['WH-A'] });
    assert.equal(r.items[0].request.method, 'POST');
    assert.match(r.items[0].request.url, /\/api\/edith\/product\/remove_sku_whcodes$/);
    assert.equal('undo' in r.items[0], false);
    assert.match(r.reach, /buyer-visible.*no longer sold from this warehouse/);
    assert.match(r.note, /nothing was read or sent/);
});

test('execute: the shop freeze and the SKU row are read, ONE remove_sku_whcodes goes out exactly as the page sends it, the row is read again → VERIFIED_SUCCESS; the other warehouse stays', async () => {
    const { r, h, st, out } = await run({});
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST stock/search_sku', 'POST remove_sku_whcodes', 'POST stock/search_sku']);
    assert.equal(h.seen[2].rawBody, `{"skuId":"${SKU}","whcodes":["WH-A"]}`);
    assert.equal(JSON.parse(h.seen[1].rawBody).searchFilter.keywords, SKU);
    assert.equal(st.writes.length, 1);
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.targetId, out.exitCode, it.detail], ['VERIFIED_SUCCESS', SKU, 0, 'accepted and every requested field read back at its requested value']);
    assert.deepEqual(it.readBack.matched, ['warehouses']);
    assert.deepEqual(it.state.warehouses, { before: ['WH-A', 'WH-B'], after: ['WH-B'] });
    assert.deepEqual(it.state.warnings.length, 1);
    assert.equal('undo' in it, false);
    assert.match(h.notes[0], /^\[WRITE\]/);
});

test('the SKU\'s only warehouse can be taken off (the page allows it): the SKU is left with none, the row reads back with an empty list → VERIFIED_SUCCESS, with the warning', async () => {
    const { r } = await run({}, { sku: row({ baseStockInfos: [{ whcode: 'WH-A', stock: 3, reservedStock: 0 }] }) });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.items[0].state.warehouses.after, []);
    assert.match(r.items[0].state.warnings[0], /only warehouse/);
});

test('a platform that answers ok and does nothing is ACCEPTED_UNVERIFIED: the row is read again (reads only, never the write) and still lists the warehouse', async () => {
    const { r, st, h, out } = await run({}, { apply: 'ignore' });
    const it = r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched, [{ field: 'warehouses', requested: ['WH-B'], observed: ['WH-A', 'WH-B'] }]);
    assert.equal(st.writes.length, 1, 'the write is never repeated');
    assert.equal(it.readBack.reads, 4, 'the read-back waited and read again');
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.match(it.recheck, /xhs stock --code 6ab000000000000000000a01.*before sending anything again/);
    assert.equal(out.exitCode, 1);
});

test('the SKU is no longer on the list afterwards: accepted, not verified — "gone from the list" is not "unbound"', async () => {
    const { r } = await run({}, { apply: 'vanish' });
    const it = r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.unverified, ['warehouses']);
    assert.match(it.detail, /no longer on the common stock list/);
});

test('a warehouse that was not named goes with it → the list does not match what was asked: ACCEPTED_UNVERIFIED, and the side effects say which', async () => {
    const { r, out } = await run({}, { sku: row({ baseStockInfos: [{ whcode: 'WH-A', stock: 1 }, { whcode: 'WH-B', stock: 2 }, { whcode: 'WH-C', stock: 3 }] }), apply: 'all' });
    const it = r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED', 'the list does not show the requested warehouses (only WH-A\'s siblings were to stay)');
    assert.deepEqual(it.readBack.mismatched, [{ field: 'warehouses', requested: ['WH-B', 'WH-C'], observed: [] }]);
    assert.deepEqual(it.readBack.sideEffects.length, 2);
    assert.match(it.readBack.sideEffects[0], /WH-B, which was not named, is no longer listed/);
    assert.equal(out.exitCode, 1);
});

test('the platform saying no is FAILED with its words, no read-back; failure rows inside an ok answer are read back all the same and never print a name', async () => {
    const no = await run({}, { answer: { code: -1, success: false, msg: '库存绑定关系不可解除' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode, no.st.lists], ['FAILED', 1, 1]);
    assert.match(no.r.items[0].detail, /库存绑定关系不可解除/);
    // an ok answer with a failure row for the SKU, and the warehouse gone anyway: the failure row is not proof that nothing changed
    const gone = await run({}, { failData: [{ id: SKU, name: 'SECRET-NAME', message: '解绑失败 [309]', extendAttrs: { errCode: '309' } }] });
    assert.equal(gone.r.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(gone.r.items[0].detail, /failure for the object .*解绑失败/);
    // and still there: FAILED, with the words
    const there = await run({}, { apply: 'ignore', failData: [{ id: SKU, name: 'SECRET-NAME', message: '解绑失败' }] });
    assert.equal(there.r.items[0].outcome, 'FAILED');
    assert.match(there.r.items[0].detail, /refused the object/);
    for (const x of [gone, there, no]) assert.equal(JSON.stringify(x.r).includes('SECRET'), false, 'no item, SKU or failure-row name is printed');
});

test('an answer that carries a task id although the request is the synchronous form: the work may be running — accepted, not verified', async () => {
    const { r } = await run({}, { task: 'TASK-9' });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /task id \(TASK-9\).*task-history --task-id TASK-9/);
});

test('refused before sending (STATE_CONFLICT, nothing written): not listed, deleted, not multi-warehouse, 组合品, channel, 多包组, frozen shop, frozen item, a warehouse the SKU does not have', async () => {
    const cases = [
        [{ sku: row({ skuId: 'ANOTHER' }) }, {}, /not on the common stock list/],
        [{ sku: row({ deleted: true }) }, {}, /deleted/],
        [{ sku: row({ enableMultiWarehouse: false }) }, {}, /not a 多仓区域库存 SKU/],
        [{ sku: row({ unionType: 1 }) }, {}, /组合品/],
        [{ sku: row({ isChannel: true }) }, {}, /channel SKU/],
        [{ sku: row({ ipq: 3 }) }, {}, /多包组/],
        [{ freeze: true }, {}, /shop is frozen/],
        [{ sku: row({ itemFreeze: true }) }, {}, /item is frozen/],
        [{}, { warehouse: 'WH-Z' }, /no stock record in warehouse "WH-Z"/],
    ];
    for (const [cfg, opts, re] of cases) {
        const { r, st, out } = await run(opts, cfg);
        assert.equal(r.items[0].outcome, 'STATE_CONFLICT', JSON.stringify(opts));
        assert.match(r.items[0].detail, re);
        assert.equal(st.writes.length, 0, 'nothing was sent');
        assert.equal(out.exitCode, 1);
    }
});

test('a search that also returned other SKUs does not confuse the row: the SKU asked for is the one judged', async () => {
    const { r, st } = await run({}, { stray: [row({ skuId: 'OTHER-SKU', enableMultiWarehouse: false })] });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(st.writes.length, 1);
});

test('a read that cannot be judged stops the unbind before anything is sent: a failed freeze read, a flag or the ipq missing from the row, a row without its warehouse list', async () => {
    const without = (k) => { const r = row(); delete r[k]; return r; };
    const cfgs = [
        { freezeAnswer: ok({ response: { success: true, code: 200 } }) },
        { freezeAnswer: ok({ response: { success: false, code: 500, msg: 'no' }, sellerFreeze: false }) },
        { sku: without('enableMultiWarehouse') }, { sku: without('ipq') }, { sku: without('itemFreeze') }, { sku: without('baseStockInfos') },
    ];
    for (const cfg of cfgs) {
        const { r, st } = await run({}, cfg);
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
        assert.match(r.items[0].detail, /could not be read/);
    }
});

test('the row read after the write is the same read as before it, and every request is made as itemark', async () => {
    const p = platform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (rq, opts) => { apps.push(opts?.app); return request(rq, opts); };
        return t;
    };
    await cmd.run({ ...base }, h.ctx);
    assert.equal(apps.length, 4);
    assert.deepEqual([...new Set(apps)], ['itemark']);
    assert.deepEqual(h.seen[3].body, h.seen[1].body);
});

test('usage is checked before anything is read or sent; an unbind goes over direct HTTP only as its acceptance run (an XYS app\'s: unsigned)', async () => {
    for (const opts of [{}, { 'sku-id': SKU }, { warehouse: 'WH-A' }, { 'sku-id': 'a b', warehouse: 'WH-A' }, { 'sku-id': SKU, warehouse: 'a/b' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...base, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    const h2 = harness(() => { throw new Error('nothing should be sent'); });
    h2.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ ...base }, h2.ctx), usage);
    assert.equal(h2.seen.length, 0);
    const h3 = harness(() => { throw new Error('nothing should be sent'); });
    assert.deepEqual(requireWriteTransport({ transport: 'http', 'http-acceptance': true }, { env: {} }, { write: 'item.stock.unbind', app: 'itemark' }), { transport: 'http', acceptanceRun: true, unsigned: true }, 'an XYS app\'s write goes over HTTP only as its acceptance run, unsigned (authorized 2026-10-19)');
    assert.equal(h3.seen.length, 0);
    const h4 = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...base, 'http-acceptance': true }, h4.ctx), usage, 'the acceptance flag needs --transport http');
    assert.equal(h4.seen.length, 0);
});

test('a login that is gone while the row is read stops the run (exit 77) and nothing is sent', async () => {
    const p = platform();
    const h = harness((r) => (r.pathname === LIST ? { code: 401, success: false, msg: '登录已过期，请重新登录', data: null } : p.handler(r)));
    const out = await cmd.run({ ...base }, h.ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].notSent, true);
    assert.equal(p.st.writes.length, 0);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed and its help says what it cannot do', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['stock-unbind'], ['stock-unbind', '--sku-id', SKU], ['stock-unbind', '--warehouse', 'WH-A'], ['stock-unbind', '--sku-id', 'a b', '--warehouse', 'WH-A'], ['stock-unbind', '--sku-id', SKU, '--warehouse', 'WH-A', '--bogus']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['stock-unbind', '--sku-id', SKU, '--warehouse', 'WH-A'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { skuId: SKU, whcodes: ['WH-A'] });
        assert.equal(chrome.count(), 0);
        const http = await cli(['stock-unbind', '--sku-id', SKU, '--warehouse', 'WH-A', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  stock-unbind /);
        assert.match((await cli(['stock-unbind', '--help'], {})).stdout, /multi-warehouse SKU.*No command of this tool binds a warehouse again/s);
    } finally { await chrome.close(); }
});

test('a platform confirmation (a 402 with a dialog) is FAILED with the platform\'s words, the dialog is shown, nothing is read back and nothing is sent again — this tool has no continue request', async () => {
    const { r, st, out } = await run({}, { answer: { code: 402, success: false, msg: '库存与仓库的关系有风险，请确认', data: { reject_dialog: { title: '确认继续？', content: '该操作有风险', operations: [{ code: 'CONTINUE', text: '继续提交' }, { code: 'CANCEL', text: '取消' }] } } } });
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.answer.code, st.writes.length, st.lists, out.exitCode], ['FAILED', 402, 1, 1, 1]);
    assert.match(it.detail, /库存与仓库的关系有风险，请确认/);
    assert.match(it.detail, /asked for a confirmation: 确认继续？ — 该操作有风险; this tool never sends the continue request/);
    assert.deepEqual(it.platformDialog.operations, [{ code: 'CONTINUE', text: '继续提交' }, { code: 'CANCEL', text: '取消' }]);
    assert.equal(JSON.stringify(st.writes[0].body).includes('ignore'), false);
});

test('the stock list is read as the page reads it: the SKU\'s id as the code, page 1 of 20 (the same read before and after)', async () => {
    const { h } = await run({});
    for (const i of [1, 3]) {
        const body = JSON.parse(h.seen[i].rawBody);
        assert.deepEqual([body.pageNo, body.pageSize, body.searchFilter.keywords, body.searchFilter.isChannel], [1, 20, SKU, false]);
    }
});

test('a warehouse record without a code, with a text stock or with a stock that is not a number is a changed answer, and an empty site name is refused (not read as the default)', async () => {
    for (const bad of [row({ baseStockInfos: [{ whcode: '', stock: 1 }] }), row({ baseStockInfos: [{ whcode: 'WH-A', stock: '1' }] }), row({ baseStockInfos: [{ whcode: 'WH-A', stock: null }] })]) {
        assert.throws(() => stockFacts(bad), mismatch, JSON.stringify(bad.baseStockInfos));
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    // the preview too: it builds no transport, so it is the command's own reading of --site that refuses
    await assert.rejects(() => cmd.run({ ...base, execute: undefined, site: '' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ ...base, site: '' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});
