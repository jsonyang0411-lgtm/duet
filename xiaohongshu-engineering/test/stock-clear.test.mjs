// `stock-clear` (the 库存管理 list's 「清空在仓库存」 icon of a multi-warehouse SKU, the single-row synchronous form) against a simulated platform: the shop's freeze, the stock list
// row of the SKU, batch_clear_sku_stock (which sets the named warehouse — or, with no whcode, every warehouse of the SKU — to 0) and the stock change log. Asserted: the page's three
// forms of the request (a row's one warehouse, a child row's warehouse, the whole SKU without whcode) and the registry's hold on them, the page's rule for the icon, what is read before
// and after, the outcomes that are not clean (the platform clearing more than it was asked, a sale in between), that no name is printed, and that nothing is sent without --execute,
// over HTTP, or twice. The account the command was built on has no multi-warehouse SKU: every row here is a fabricated shape that follows the real rows' fields (checked 2026-10-13).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLEAR_PATH, clearBody, judgeClear, observedAfterClear, otherWarehousesMoved, stockClearProblem, stockSubject } from '../src/ark/stock-write-more.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/stock-clear.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { requireWriteTransport } from '../src/commands/named.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const P = '/api/edith/product/';
const [FREEZE, LIST, CLEAR] = ['check_freeze', 'stock/search_sku', 'batch_clear_sku_stock'].map((x) => P + x);
const LOG = '/api/edith/query_inventory_log';
const SKU = '6ab000000000000000000a01';
const clone = (o) => JSON.parse(JSON.stringify(o));
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

const row = (o = {}) => ({
    skuId: SKU, itemId: '6ac000000000000000000b01', skuName: 'SECRET-SKU-NAME', itemName: 'SECRET-ITEM-NAME', sellerId: 'SELLER-SECRET', buyable: true, available: true,
    freeze: false, itemFreeze: false, deleted: false, isChannel: false, unionType: 0, ipq: 1, stockType: 1, enableMultiWarehouse: true,
    baseStockInfos: [{ whcode: 'WH-A', whcodeCN: '仓A', stock: 10, reservedStock: 0, init: true }, { whcode: 'WH-B', whcodeCN: '仓B', stock: 4, reservedStock: 0, init: false }],
    ...o,
});
const oneWarehouse = (stock = 10) => row({ baseStockInfos: [{ whcode: 'WH-A', whcodeCN: '仓A', stock, reservedStock: 0, init: true }] });

/**
 * The simulated platform. `apply` is what batch_clear_sku_stock does: 'apply' (clears the named warehouse, or every warehouse when the request has no whcode), 'ignore' (answers ok
 * and does nothing), 'everything' (clears every warehouse whatever the request names), 'sale' (clears as asked and a sale lowers another warehouse by one). `log` is how the change
 * log answers: 'ok', 'unavailable' (the platform's own "no") or 'risk' (HTTP 461 — a stop).
 */
function platform({ sku = row(), freeze = false, apply = 'apply', answer, failData, task, log = 'ok', freezeAnswer } = {}) {
    const st = { sku: clone(sku), writes: [], logCalls: [], lists: 0, wrote: false, cleared: [] };
    const handler = (r) => {
        if (r.pathname === FREEZE) return freezeAnswer ?? ok({ response: { success: true, code: 200 }, sellerFreeze: freeze });
        if (r.pathname === LIST) { st.lists += 1; return ok({ skus: [st.sku], total: 1 }); }
        if (r.pathname === CLEAR) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, method: r.method });
            st.wrote = true;
            if (answer) return answer;
            const named = r.body.whcode;
            const clear = (w) => { st.cleared.push([w.whcode, w.stock]); w.stock = 0; };
            if (apply === 'apply' || apply === 'sale') {
                for (const w of st.sku.baseStockInfos) if (named === undefined || w.whcode === named) clear(w);
                if (apply === 'sale') { const other = st.sku.baseStockInfos.find((w) => w.whcode !== named && w.stock > 0); if (other) other.stock -= 1; }
            } else if (apply === 'everything') for (const w of st.sku.baseStockInfos) clear(w);
            return ok({ ...(failData ? { failData } : {}), ...(task ? { taskId: task } : {}) });
        }
        if (r.pathname === LOG) {
            st.logCalls.push(r.body);
            if (log === 'risk') return { __status: 461 };
            if (log === 'unavailable') return { code: 500, success: false, msg: 'log unavailable', data: null };
            const w = st.sku.baseStockInfos.find((b) => b.whcode === r.body.warehouse_code);
            const last = st.cleared.filter(([c]) => c === r.body.warehouse_code).at(-1);
            return ok({
                result: { success: true, code: 200 },
                inventory_logs: last && w ? [{ create_time: '2026-10-14 10:00:00', op_type: '商家清空库存', quantity: -last[1], quantity_after_change: w.stock, warehouse_code: w.whcode, warehouse_name: w.whcodeCN, details: [], sku_id: SKU }] : [],
            });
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
const whole = { warehouse: undefined, 'all-warehouses': true };
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);

// ════════ the request and the registry ════════

test('clearBody is the page\'s request in its key order: skuIds (one), async false, and whcode only when one warehouse is meant', () => {
    assert.equal(JSON.stringify(clearBody({ skuId: SKU, whcode: 'WH-A' })), `{"skuIds":["${SKU}"],"async":false,"whcode":"WH-A"}`);
    assert.equal(JSON.stringify(clearBody({ skuId: SKU })), `{"skuIds":["${SKU}"],"async":false}`);
    assert.equal(CLEAR_PATH, 'edith:/product/batch_clear_sku_stock');
    for (const bad of [{ skuId: '' }, { skuId: 'a b' }, { skuId: SKU, whcode: '' }, { skuId: SKU, whcode: 'a/b' }, {}]) assert.throws(() => clearBody(bad), usage, JSON.stringify(bad));
});

test('the registry holds the clear to the page\'s single-row synchronous form: one SKU id, async exactly false, an optional single warehouse code, no other key and no "continue" flag', () => {
    const send = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${CLEAR}`, body: JSON.stringify(b) });
    const good = { skuIds: [SKU], async: false, whcode: 'WH-A' };
    assert.equal(assertWriteRequest(send(good), 'item.stock.clear').id, 'item.stock.clear');
    assert.equal(assertWriteRequest(send({ skuIds: [SKU], async: false }), 'item.stock.clear').id, 'item.stock.clear', 'the whole-SKU form carries no whcode');
    for (const [bad, why] of [
        [{ ...good, async: true }, 'the toolbar\'s asynchronous batch form'], [{ skuIds: [SKU], whcode: 'WH-A' }, 'no async flag'], [{ ...good, async: 'false' }, 'a text flag'],
        [{ ...good, skuIds: [SKU, '6ab000000000000000000a02'] }, 'two SKUs'], [{ ...good, skuIds: [] }, 'no SKU'], [{ ...good, skuIds: SKU }, 'not a list'], [{ ...good, skuIds: [7] }, 'a numeric id'], [{ ...good, skuIds: ['a/b'] }, 'a path-like id'], [{ ...good, skuIds: ['a b'] }, 'an id with a space'],
        [{ ...good, whcode: '' }, 'an empty warehouse'], [{ ...good, whcode: ['WH-A'] }, 'a list for the warehouse'], [{ ...good, whcode: 'a/b' }, 'a path-like warehouse'],
        [{ ...good, whcodes: ['WH-A'] }, 'the unbind\'s key'], [{ ...good, force: true }, 'a continue flag'], [{ ...good, confirm: true }, 'another flag'],
    ]) assert.throws(() => assertWriteRequest(send(bad), 'item.stock.clear'), refused, why);
    assert.equal(stockClearProblem(good), null);
    assert.match(stockClearProblem({ ...good, async: true }), /async must be false/);
    const e = writeEntry('item.stock.clear');
    assert.deepEqual([e.risk, e.undo, e.live, e.read, e.keys], ['buyer-visible', null, null, 'stock', ['skuIds', 'async', 'whcode']]);
    assert.match(e.note, /不可恢复/);
    assert.equal(isReadRequest('POST', CLEAR), false);
});

// ════════ the judgement ════════

test('judgeClear: a row with one warehouse sends its code; a SKU with several needs one named (a child row) or --all-warehouses (no whcode); every other case is a reason', () => {
    const subject = (o) => stockSubject([row(o)], SKU);
    const one = judgeClear({ subject: stockSubject([oneWarehouse()], SKU), sellerFreeze: false });
    assert.deepEqual([one.form, one.request, one.requested], ['row', { skuIds: [SKU], async: false, whcode: 'WH-A' }, { stocks: { 'WH-A': 0 } }]);
    // --all-warehouses on a one-warehouse SKU is the page's row form: the warehouse's code is sent
    assert.deepEqual(judgeClear({ subject: stockSubject([oneWarehouse()], SKU), sellerFreeze: false, all: true }).request, { skuIds: [SKU], async: false, whcode: 'WH-A' });
    const child = judgeClear({ subject: subject(), sellerFreeze: false, whcode: 'WH-B' });
    assert.deepEqual([child.form, child.request, child.requested, child.others.map((w) => w.whcode)], ['row', { skuIds: [SKU], async: false, whcode: 'WH-B' }, { stocks: { 'WH-B': 0 } }, ['WH-A']]);
    const all = judgeClear({ subject: subject(), sellerFreeze: false, all: true });
    assert.deepEqual([all.form, all.request, all.requested, all.others], ['whole', { skuIds: [SKU], async: false }, { stocks: { 'WH-A': 0, 'WH-B': 0 } }, []]);
    assert.match(all.warnings[0], /every one of the SKU's 2 warehouses/);
    assert.match(judgeClear({ subject: subject(), sellerFreeze: false }).conflict, /has 2 warehouses \(WH-A, WH-B\): name one with --warehouse, or give --all-warehouses/);
    assert.match(judgeClear({ subject: subject(), sellerFreeze: false, whcode: 'WH-Z' }).conflict, /no stock record in warehouse "WH-Z" \(it has: WH-A, WH-B\)/);
    assert.match(judgeClear({ subject: stockSubject([oneWarehouse()], SKU), sellerFreeze: false, whcode: 'WH-Z' }).conflict, /\(it has: WH-A\)/);
    assert.match(judgeClear({ subject: subject({ baseStockInfos: [] }), sellerFreeze: false, all: true }).conflict, /no per-warehouse stock records .* unknown, not 0/);
    assert.match(judgeClear({ subject: stockSubject([], SKU), sellerFreeze: false, all: true }).conflict, /not on the common stock list/);
    assert.match(judgeClear({ subject: subject({ enableMultiWarehouse: false }), sellerFreeze: false, all: true }).conflict, /not a 多仓区域库存 SKU/);
    assert.match(judgeClear({ subject: subject(), sellerFreeze: true, all: true }).conflict, /shop is frozen/);
});

test('judgeClear: stock that is already 0 is NO_CHANGE (every target at 0); one target above 0 is a change; a reserved part is warned about', () => {
    const subject = (stocks, reserved = 0) => stockSubject([row({ baseStockInfos: [{ whcode: 'WH-A', stock: stocks[0], reservedStock: reserved }, { whcode: 'WH-B', stock: stocks[1], reservedStock: 0 }] })], SKU);
    assert.equal(judgeClear({ subject: subject([0, 0]), sellerFreeze: false, all: true }).atDesired, true);
    assert.equal(judgeClear({ subject: subject([0, 5]), sellerFreeze: false, whcode: 'WH-A' }).atDesired, true, 'the named warehouse is at 0; the other is not asked');
    const part = judgeClear({ subject: subject([0, 5]), sellerFreeze: false, all: true });
    assert.equal(part.atDesired, undefined);
    assert.deepEqual(part.requested, { stocks: { 'WH-A': 0, 'WH-B': 0 } });
    assert.ok(judgeClear({ subject: subject([3, 5], 2), sellerFreeze: false, whcode: 'WH-A' }).warnings.some((w) => /reservedStock above 0/.test(w)));
    assert.ok(judgeClear({ subject: subject([3, 5]), sellerFreeze: false, whcode: 'WH-A' }).warnings.every((w) => !/reservedStock/.test(w)));
});

test('observedAfterClear / otherWarehousesMoved: the stock of each target still listed; a SKU gone from the list reads back as nothing; a warehouse not named that moved is said', () => {
    const targets = [{ whcode: 'WH-B', stock: 4 }, { whcode: 'WH-A', stock: 10 }];
    assert.deepEqual(observedAfterClear(stockSubject([row({ baseStockInfos: [{ whcode: 'WH-A', stock: 0 }, { whcode: 'WH-B', stock: 0 }] })], SKU), targets), { stocks: { 'WH-A': 0, 'WH-B': 0 } });
    assert.deepEqual(observedAfterClear(stockSubject([row({ baseStockInfos: [{ whcode: 'WH-A', stock: 0 }] })], SKU), targets), { stocks: { 'WH-A': 0 } }, 'a target no longer listed has no key');
    assert.deepEqual(observedAfterClear(stockSubject([], SKU), targets), {});
    const others = [{ whcode: 'WH-C', stock: 7, reservedStock: 0 }];
    assert.deepEqual(otherWarehousesMoved({ others, subject: stockSubject([row({ baseStockInfos: [{ whcode: 'WH-C', stock: 7 }] })], SKU), action: 'clear' }), []);
    assert.match(otherWarehousesMoved({ others, subject: stockSubject([row({ baseStockInfos: [{ whcode: 'WH-C', stock: 0 }] })], SKU), action: 'clear' })[0], /WH-C, which was not named, went from 7 to 0/);
    assert.match(otherWarehousesMoved({ others, subject: stockSubject([row({ baseStockInfos: [] })], SKU), action: 'clear' })[0], /no longer listed/);
});

// ════════ the command ════════

test('preview: --warehouse shows the row form, --all-warehouses the request without a warehouse (and says a one-warehouse SKU is sent with its code); nothing is read or sent; no undo', async () => {
    const a = await run({ execute: undefined });
    assert.equal(a.h.seen.length, 0);
    assert.deepEqual([a.r.executed, a.r.summary.overall, a.r.write.id, a.r.write.risk, a.r.write.undo], [false, 'PREVIEW_ONLY', 'item.stock.clear', 'buyer-visible', null]);
    assert.deepEqual(a.r.items[0].request.body, { skuIds: [SKU], async: false, whcode: 'WH-A' });
    assert.equal('undo' in a.r.items[0], false);
    assert.equal(a.r.warehouse, 'WH-A');
    const w = await run({ ...whole, execute: undefined });
    assert.equal(w.h.seen.length, 0);
    assert.deepEqual(w.r.items[0].request.body, { skuIds: [SKU], async: false });
    assert.equal(w.r.warehouses, 'all');
    assert.match(w.r.note, /exactly one warehouse is sent as the page sends it, with that warehouse's whcode/);
});

test('execute, a named warehouse: freeze, row, ONE clear with that whcode, row, the change log of the cleared warehouse; the other warehouse is untouched → VERIFIED_SUCCESS', async () => {
    const { r, h, st, out } = await run({});
    assert.deepEqual(seq(h), ['POST product/check_freeze', 'POST product/stock/search_sku', 'POST product/batch_clear_sku_stock', 'POST product/stock/search_sku', 'POST query_inventory_log']);
    assert.equal(h.seen[2].rawBody, `{"skuIds":["${SKU}"],"async":false,"whcode":"WH-A"}`);
    assert.equal(st.writes.length, 1);
    assert.deepEqual(h.seen[4].body, { warehouse_code: 'WH-A', sku_id: SKU, channel_type: 'DEFAULT' });
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.targetId, out.exitCode], ['VERIFIED_SUCCESS', SKU, 0]);
    assert.deepEqual(it.readBack.matched, ['stocks']);
    assert.deepEqual(it.state.stocks, { before: { 'WH-A': 10 }, after: { 'WH-A': 0 } });
    assert.equal(it.state.form, 'row');
    assert.equal(it.readBack.info.changeLog[0].newestRecord.quantity, -10);
    assert.equal(it.readBack.info.changeLog[0].newestRecord.quantity_after_change, 0);
    assert.equal('undo' in it, false);
    assert.equal(r.items[0].request.body.whcode, 'WH-A', 'the row shows the request that was sent');
});

test('execute, --all-warehouses on a SKU with several: the request carries no whcode, every warehouse reads back at 0, each cleared warehouse\'s log is read', async () => {
    const { r, h, st } = await run(whole);
    assert.equal(h.seen[2].rawBody, `{"skuIds":["${SKU}"],"async":false}`);
    assert.deepEqual(st.cleared, [['WH-A', 10], ['WH-B', 4]]);
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.items[0].state.stocks.after, { 'WH-A': 0, 'WH-B': 0 });
    assert.equal(r.items[0].state.form, 'whole');
    assert.match(r.items[0].state.warnings[0], /every one of the SKU's 2 warehouses/);
    assert.equal(r.items[0].readBack.info.changeLog.length, 2);
    assert.equal(st.logCalls.length, 2);
});

test('execute, --all-warehouses on a one-warehouse SKU: the request that is sent is the page\'s row form (with the warehouse), and the row shows it', async () => {
    const { r, h } = await run(whole, { sku: oneWarehouse() });
    assert.equal(h.seen[2].rawBody, `{"skuIds":["${SKU}"],"async":false,"whcode":"WH-A"}`);
    assert.deepEqual(r.items[0].request.body, { skuIds: [SKU], async: false, whcode: 'WH-A' });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
});

test('already at 0 in every warehouse it would clear → NO_CHANGE_NEEDED, nothing is sent', async () => {
    const { r, st, out } = await run({}, { sku: row({ baseStockInfos: [{ whcode: 'WH-A', stock: 0, reservedStock: 0 }, { whcode: 'WH-B', stock: 4, reservedStock: 0 }] }) });
    assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
});

test('a platform that answers ok and does nothing is ACCEPTED_UNVERIFIED: the row is read again (reads only) and still has the stock; the log is not read', async () => {
    const { r, st, h, out } = await run({}, { apply: 'ignore' });
    const it = r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched, [{ field: 'stocks', requested: { 'WH-A': 0 }, observed: { 'WH-A': 10 } }]);
    assert.equal(st.writes.length, 1);
    assert.equal(st.logCalls.length, 0);
    assert.equal(it.readBack.reads, 4);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.equal(it.readBack.info.changeLog, 'not read: the stock is not (yet) at the requested state');
    assert.match(it.recheck, /xhs stock --code 6ab000000000000000000a01.*xhs stock-log --sku 6ab000000000000000000a01/s);
    assert.equal(out.exitCode, 1);
});

test('the platform clears MORE than it was asked (every warehouse although one was named): the asked state is reached and another warehouse moved → CHANGED_WITH_SIDE_EFFECT, saying so', async () => {
    const { r, out } = await run({}, { apply: 'everything' });
    const it = r.items[0];
    assert.equal(it.outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(it.readBack.sideEffects[0], /warehouse WH-B, which was not named, went from 4 to 0/);
    assert.equal(out.exitCode, 1);
});

test('a sale lands on the other warehouse in between: the same side effect is reported (a sale or return in between, or something the request did)', async () => {
    const { r } = await run({}, { apply: 'sale' });
    assert.equal(r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(r.items[0].readBack.sideEffects[0], /went from 4 to 3 \(a sale or return in between/);
});

test('the change log is shown, not judged: the platform\'s own "no" for it does not change the verdict, and a risk-control stop while it is read ends the run', async () => {
    const nolog = await run({}, { log: 'unavailable' });
    assert.equal(nolog.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.match(nolog.r.items[0].readBack.info.changeLog[0].note, /change log could not be read .*log unavailable/);
    const p = platform({ log: 'ok' });
    const h = harness(p.handler);
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = async (rq, opts) => (new URL(rq.url).pathname === LOG
            ? { sent: true, status: 461, text: '', responseURL: rq.url, contentType: 'text/plain', verify: { type: '124' } }
            : request(rq, opts));
        return t;
    };
    const out = await cmd.run({ ...base }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(out.result.items[0].detail, /read-back failed/);
    assert.equal(out.result.stopped.code, 'RISK_CONTROL');
    assert.equal(out.exitCode, 1);
});

test('the platform saying no is FAILED with its words and no read-back; failure rows in an ok answer are read back all the same and never print a name', async () => {
    const no = await run({}, { answer: { code: -1, success: false, msg: '清空失败，库存被锁定' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode, no.st.lists], ['FAILED', 1, 1]);
    assert.match(no.r.items[0].detail, /清空失败，库存被锁定/);
    const there = await run({}, { apply: 'ignore', failData: [{ id: SKU, name: 'SECRET-NAME', message: '清空失败 [303]' }] });
    assert.equal(there.r.items[0].outcome, 'FAILED');
    assert.match(there.r.items[0].detail, /refused the object/);
    const gone = await run({}, { failData: [{ id: SKU, name: 'SECRET-NAME', message: '清空失败 [303]' }] });
    assert.equal(gone.r.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    for (const x of [no, there, gone]) assert.equal(JSON.stringify(x.r).includes('SECRET'), false, 'no item, SKU or failure-row name is printed');
});

test('an answer that carries a task id although the request is the synchronous form: the work may be running — accepted, not verified', async () => {
    const { r } = await run({}, { task: 'TASK-3' });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /task id \(TASK-3\).*task-history --task-id TASK-3/);
});

test('refused before sending (STATE_CONFLICT, nothing written): not listed, 组合品, channel, 多包组, not multi-warehouse, frozen shop / item, a warehouse the SKU does not have, several warehouses and none named', async () => {
    const cases = [
        [{ sku: row({ skuId: 'ANOTHER' }) }, {}, /not on the common stock list/],
        [{ sku: row({ unionType: 1 }) }, {}, /组合品/],
        [{ sku: row({ isChannel: true }) }, {}, /channel SKU/],
        [{ sku: row({ ipq: 2 }) }, {}, /多包组/],
        [{ sku: row({ enableMultiWarehouse: false }) }, {}, /stock-adjust --set 0/],
        [{ freeze: true }, {}, /shop is frozen/],
        [{ sku: row({ itemFreeze: true }) }, {}, /item is frozen/],
        [{}, { warehouse: 'WH-Z' }, /no stock record in warehouse "WH-Z"/],
        [{ sku: row({ baseStockInfos: [] }) }, whole, /no per-warehouse stock records/],
    ];
    for (const [cfg, opts, re] of cases) {
        const { r, st, out } = await run(opts, cfg);
        assert.equal(r.items[0].outcome, 'STATE_CONFLICT', JSON.stringify(opts));
        assert.match(r.items[0].detail, re);
        assert.equal(st.writes.length, 0);
        assert.equal(out.exitCode, 1);
    }
});

test('a read that cannot be judged stops the clear before anything is sent: a failed freeze read, a field missing from the row, a stock that is not a number', async () => {
    const without = (k) => { const r = row(); delete r[k]; return r; };
    const cfgs = [
        { freezeAnswer: ok({ response: { success: true, code: 200 } }) }, { sku: without('enableMultiWarehouse') }, { sku: without('ipq') }, { sku: without('itemFreeze') },
        { sku: row({ baseStockInfos: [{ whcode: 'WH-A', stock: '10' }] }) },
    ];
    for (const cfg of cfgs) {
        const { r, st } = await run({}, cfg);
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
        assert.match(r.items[0].detail, /could not be read/);
    }
});

test('usage: exactly one of --warehouse and --all-warehouses, a SKU id, valid codes — before anything is read; a clear goes over direct HTTP only as its acceptance run (an XYS app\'s: unsigned)', async () => {
    const bad = [{ 'sku-id': undefined }, { warehouse: undefined }, { 'all-warehouses': true }, { warehouse: 'a b' }, { 'sku-id': 'a b' }, { 'sku-id': '' }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...base, ...o }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...base, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    const h2 = harness(() => { throw new Error('nothing should be sent'); });
    h2.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ ...base }, h2.ctx), usage);
    const h3 = harness(() => { throw new Error('nothing should be sent'); });
    assert.deepEqual(requireWriteTransport({ transport: 'http', 'http-acceptance': true }, { env: {} }, { write: 'item.stock.clear', app: 'itemark' }), { transport: 'http', acceptanceRun: true, unsigned: true }, 'an XYS app\'s write goes over HTTP only as its acceptance run, unsigned (authorized 2026-10-19)');
    assert.equal(h2.seen.length + h3.seen.length, 0);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['stock-clear'], ['stock-clear', '--sku-id', SKU], ['stock-clear', '--sku-id', SKU, '--warehouse', 'WH-A', '--all-warehouses'], ['stock-clear', '--warehouse', 'WH-A']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['stock-clear', '--sku-id', SKU, '--all-warehouses'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { skuIds: [SKU], async: false });
        assert.equal(chrome.count(), 0);
        assert.equal((await cli(['stock-clear', '--sku-id', SKU, '--warehouse', 'WH-A', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  stock-clear /);
        assert.match((await cli(['stock-clear', '--help'], {})).stdout, /clear the stock of one multi-warehouse SKU/);
    } finally { await chrome.close(); }
});

test('a platform confirmation (a 402 with a dialog) is FAILED with the platform\'s words, the dialog is shown, and nothing is sent again — this tool has no continue request', async () => {
    const { r, st, out } = await run({}, { answer: { code: 402, success: false, msg: '库存与仓库的关系有风险，请确认', data: { reject_dialog: { title: '确认继续？', content: '该操作有风险', operations: [{ code: 'CONTINUE', text: '继续提交' }, { code: 'CANCEL', text: '取消' }] } } } });
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.answer.code, st.writes.length, out.exitCode], ['FAILED', 402, 1, 1]);
    assert.match(it.detail, /asked for a confirmation: 确认继续？ — 该操作有风险; this tool never sends the continue request/);
    assert.equal(it.platformDialog.title, '确认继续？');
});

test('a reserved stock of 1 is already worth the warning; at most 5 cleared warehouses have their change log read', async () => {
    const withReserved = stockSubject([row({ baseStockInfos: [{ whcode: 'WH-A', stock: 3, reservedStock: 1 }, { whcode: 'WH-B', stock: 2, reservedStock: 0 }] })], SKU);
    assert.ok(judgeClear({ subject: withReserved, sellerFreeze: false, whcode: 'WH-A' }).warnings.some((w) => /reservedStock above 0/.test(w)));
    const many = row({ baseStockInfos: Array.from({ length: 7 }, (_, i) => ({ whcode: `WH-${i}`, whcodeCN: `仓${i}`, stock: i + 1, reservedStock: 0 })) });
    const { r, st } = await run(whole, { sku: many });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(st.logCalls.length, 5);
    assert.equal(r.items[0].readBack.info.changeLog.length, 5);
    assert.equal(st.cleared.length, 7);
});

test('the stock list is read as the page reads it (page 1 of 20), and an empty site name is refused (not read as the default)', async () => {
    const { h } = await run({});
    for (const i of [1, 3]) {
        const body = JSON.parse(h.seen[i].rawBody);
        assert.deepEqual([body.pageNo, body.pageSize, body.searchFilter.keywords], [1, 20, SKU]);
    }
    const h2 = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...base, execute: undefined, site: '' }, h2.ctx), usage);     // the preview builds no transport: the command's own reading of --site refuses
    await assert.rejects(() => cmd.run({ ...base, site: '' }, h2.ctx), usage);
    assert.equal(h2.seen.length, 0);
});
