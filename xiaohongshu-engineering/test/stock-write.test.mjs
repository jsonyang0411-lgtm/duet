// `stock-adjust` (the 编辑库存 drawer's save) against a simulated platform: what is sent (the page's change, in the page's camelCase, nothing else), what is read before and
// after, every refusal before sending, and a sale between the read and the read-back. The platform simulated applies a change to the stock it has when the request arrives.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADJUST_PATH, STOCK_MAX, adjustBody, adjustSubject, judgeAdjust, readAmount } from '../src/ark/stock-write.mjs';
import { writeEntry } from '../src/write-guard.mjs';
import * as cmd from '../src/commands/stock-adjust.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const SKU = '6ab000000000000000000a01';
const WH = 'WH-TEST';

/** The simulated platform: stock per [sku, warehouse], the stock list, the adjust endpoint (a change is added to the current stock), the change log. */
function platform({ stock = 101, over = {}, sale = 0, adjustAnswer, log = true, rows } = {}) {
    const st = { stock, adjusts: [], logCalls: 0, lists: 0 };
    const row = () => ({
        skuId: SKU, itemId: 'ITEM1', buyable: false, available: true, freeze: false, deleted: false, isChannel: false, enableMultiWarehouse: false, unionType: 0, stockType: 1,
        baseStockInfos: [{ whcode: WH, whcodeCN: '测试仓', stock: st.stock, reservedStock: 0 }], ...over,
    });
    const handler = (r) => {
        if (r.pathname === '/api/edith/product/stock/search_sku') {
            st.lists += 1;
            return ok(rows ? rows(st) : { skus: [row()], total: 1 });
        }
        if (r.pathname === '/api/edith/product/adjust_sku_stock') {
            st.adjusts.push(r.body);
            if (adjustAnswer) return adjustAnswer;
            st.stock += r.body.adjustStockInfo[0].stockChange - sale;     // a sale lands between the page's read and the platform's write: the change is applied to what is there
            return ok({});
        }
        if (r.pathname === '/api/edith/query_inventory_log') {
            st.logCalls += 1;
            if (!log) return { code: 500, success: false, msg: 'log unavailable', data: null };
            const last = st.adjusts.at(-1)?.adjustStockInfo[0];
            return ok({ result: { success: true, code: 200 }, inventory_logs: last ? [{ create_time: '2026-10-09 15:00:00', op_type: '手动调整库存', quantity: last.stockChange, quantity_after_change: st.stock, warehouse_code: WH, warehouse_name: '测试仓', details: [], sku_id: SKU }] : [] });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const base = { 'sku-id': SKU, warehouse: WH, execute: true };

// ════════ the pure parts ════════

test('adjustBody is the page\'s request: camelCase, skuId / whcode / stockChange in the page\'s order, and no removeTag', () => {
    assert.equal(JSON.stringify(adjustBody({ skuId: SKU, whcode: WH, change: -3 })), `{"adjustStockInfo":[{"skuId":"${SKU}","whcode":"${WH}","stockChange":-3}]}`);
    for (const bad of [{ skuId: '', whcode: WH, change: 1 }, { skuId: SKU, whcode: '', change: 1 }, { skuId: SKU, whcode: WH, change: 0 }, { skuId: SKU, whcode: WH, change: 1.5 }, { skuId: SKU, whcode: WH, change: '2' }, { skuId: SKU, whcode: WH, change: NaN }]) {
        assert.throws(() => adjustBody(bad), usage, JSON.stringify(bad));
    }
    assert.equal(ADJUST_PATH, 'edith:/product/adjust_sku_stock');
});

test('readAmount: exactly one of --change and --set, whole numbers, a --set within the page\'s 0..100000, a --change that is not 0', () => {
    assert.deepEqual(readAmount({ change: '+5' }), { change: 5, set: undefined });
    assert.deepEqual(readAmount({ change: '-5' }), { change: -5, set: undefined });
    assert.deepEqual(readAmount({ set: '0' }), { change: undefined, set: 0 });
    assert.deepEqual(readAmount({ set: String(STOCK_MAX) }), { change: undefined, set: STOCK_MAX });
    for (const bad of [{}, { change: '1', set: '1' }, { change: '0' }, { change: '1.5' }, { change: 'x' }, { set: '-1' }, { set: String(STOCK_MAX + 1) }, { set: '1e3' }, { change: '99999999999999999999' }]) {
        assert.throws(() => readAmount(bad), usage, JSON.stringify(bad));
    }
});

test('judgeAdjust: what is refused before sending, what is already done, and the change a --set means', () => {
    const rowOf = (over = {}, stock = 10) => ({ skuId: SKU, baseStockInfos: [{ whcode: WH, stock }], ...over });
    const subject = (over, stock) => adjustSubject([rowOf(over, stock)], SKU, WH);
    assert.match(judgeAdjust(adjustSubject([], SKU, WH), { whcode: WH, change: 1 }).conflict, /not on the common stock list/);
    assert.match(judgeAdjust(subject({ isChannel: true }), { whcode: WH, change: 1 }).conflict, /channel SKU/);
    assert.match(judgeAdjust(subject({ deleted: true }), { whcode: WH, change: 1 }).conflict, /deleted/);
    assert.match(judgeAdjust(subject({ enableMultiWarehouse: true }), { whcode: WH, change: 1 }).conflict, /multi-warehouse/);
    assert.match(judgeAdjust(adjustSubject([rowOf()], SKU, 'OTHER'), { whcode: 'OTHER', change: 1 }).conflict, /no stock record in warehouse "OTHER" \(it has: WH-TEST\)/);
    assert.match(judgeAdjust(subject({}, 3), { whcode: WH, change: -4 }).conflict, /stock would be -1/);
    assert.match(judgeAdjust(subject({}, 99999), { whcode: WH, change: 2 }).conflict, /stock would be 100001/);
    assert.deepEqual(judgeAdjust(subject({}, 10), { whcode: WH, change: 5 }), { change: 5, after: 15 });
    assert.deepEqual(judgeAdjust(subject({}, 10), { whcode: WH, change: -10 }), { change: -10, after: 0 }, 'down to exactly 0 is allowed (清空库存)');
    assert.deepEqual(judgeAdjust(subject({}, 99999), { whcode: WH, change: 1 }), { change: 1, after: STOCK_MAX }, 'up to exactly 100000 is allowed');
    assert.deepEqual(judgeAdjust(subject({}, 10), { whcode: WH, set: 10 }), { atDesired: true });
    assert.deepEqual(judgeAdjust(subject({}, 10), { whcode: WH, set: 4 }), { change: -6, after: 4 });
    // a row of another SKU in the list is not this SKU
    const other = adjustSubject([{ ...rowOf(), skuId: 'OTHER' }, rowOf({}, 7)], SKU, WH);
    assert.deepEqual([other.found, other.stock, other.stray], [true, 7, true]);
});

// ════════ the command ════════

test('preview: the exact request (--change) or the request with the change still to be computed (--set); nothing is read, nothing is sent, the undo hint is the opposite change', async () => {
    const p = await run({ ...base, execute: undefined, change: '3' }, {});
    assert.equal(p.h.seen.length, 0);
    assert.deepEqual([p.r.executed, p.r.summary.overall, p.r.write.id, p.r.write.risk], [false, 'PREVIEW_ONLY', 'item.stock.adjust', 'buyer-visible']);
    assert.deepEqual(p.r.items[0].request.body, { adjustStockInfo: [{ skuId: SKU, whcode: WH, stockChange: 3 }] });
    assert.equal(p.r.items[0].undo, `xhs stock-adjust --sku-id ${SKU} --warehouse ${WH} --change -3 --execute`);
    const s = await run({ ...base, execute: undefined, set: '40' }, {});
    assert.equal(s.h.seen.length, 0);
    assert.match(s.r.items[0].request.body.adjustStockInfo[0].stockChange, /--set 40/);
    assert.equal('undo' in s.r.items[0], false, 'the change a --set means is not known before the read');
    assert.match(s.r.note, /computed at --execute/);
});

test('--change: ONE stock list read, ONE adjust sent as the page sends it, the list read again and the log\'s newest record shown; the stock is what the change makes it → VERIFIED_SUCCESS', async () => {
    const { r, h, st, out } = await run({ ...base, change: '+2' }, { stock: 101 });
    assert.deepEqual(h.seen.map((s) => `${s.method} ${s.pathname}`), [
        'POST /api/edith/product/stock/search_sku', 'POST /api/edith/product/adjust_sku_stock', 'POST /api/edith/product/stock/search_sku', 'POST /api/edith/query_inventory_log']);
    assert.equal(h.seen[1].rawBody, `{"adjustStockInfo":[{"skuId":"${SKU}","whcode":"${WH}","stockChange":2}]}`);
    assert.equal(JSON.parse(h.seen[0].rawBody).searchFilter.keywords, SKU);
    assert.equal(st.stock, 103);
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.targetId, out.exitCode], ['VERIFIED_SUCCESS', SKU, 0]);
    assert.deepEqual(it.readBack.matched, ['stock']);
    assert.deepEqual(it.state, { stock: { before: 101, after: 103 }, sentChange: 2 });
    assert.equal(it.undo, `xhs stock-adjust --sku-id ${SKU} --warehouse ${WH} --change -2 --execute`);
    assert.equal(it.readBack.info.newestLogRecord.quantity, 2);
    assert.equal(it.readBack.info.newestLogRecord.quantity_after_change, 103);
    assert.match(h.notes[0], /^\[WRITE\]/);
});

test('--set: the change is computed from the stock read just before and sent as a change; the stock ends at the number asked', async () => {
    const { r, h, st } = await run({ ...base, set: '40' }, { stock: 101 });
    assert.equal(JSON.parse(h.seen[1].rawBody).adjustStockInfo[0].stockChange, -61);
    assert.equal(st.stock, 40);
    assert.deepEqual([r.items[0].outcome, r.items[0].state.sentChange], ['VERIFIED_SUCCESS', -61]);
    assert.equal(r.items[0].undo, `xhs stock-adjust --sku-id ${SKU} --warehouse ${WH} --change +61 --execute`);
});

test('already at the stock asked with --set: nothing is sent (NO_CHANGE_NEEDED)', async () => {
    const { r, st, h } = await run({ ...base, set: '101' }, { stock: 101 });
    assert.deepEqual([r.items[0].outcome, st.adjusts.length, h.seen.length], ['NO_CHANGE_NEEDED', 0, 1]);
});

test('a sale lands between the read and the write: the change is still applied to the stock there is, and the read-back says the stock is not what the change alone makes it', async () => {
    const { r, out } = await run({ ...base, change: '2' }, { stock: 101, sale: 1 });
    const it = r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched, [{ field: 'stock', requested: 103, observed: 102 }]);
    assert.equal(out.exitCode, 1);
    assert.match(it.recheck, /xhs stock --code 6ab000000000000000000a01.*sent twice is applied twice/s);
});

test('refused before sending (STATE_CONFLICT, exit 1): an unknown SKU, a channel SKU, a deleted SKU, a multi-warehouse SKU, an unknown warehouse, a stock below 0 or above 100000', async () => {
    const cases = [
        [{ change: '1' }, { rows: () => ({ skus: [], total: 0 }) }, /not on the common stock list/],
        [{ change: '1' }, { over: { isChannel: true } }, /channel SKU/],
        [{ change: '1' }, { over: { deleted: true } }, /deleted/],
        [{ change: '1' }, { over: { enableMultiWarehouse: true } }, /multi-warehouse/],
        [{ change: '1', warehouse: 'NOPE' }, {}, /no stock record in warehouse "NOPE"/],
        [{ change: '-200' }, { stock: 101 }, /stock would be -99/],
        [{ change: '1' }, { stock: STOCK_MAX }, /stock would be 100001/],
    ];
    for (const [opts, cfg, re] of cases) {
        const { r, st, out } = await run({ ...base, ...opts }, cfg);
        assert.equal(r.items[0].outcome, 'STATE_CONFLICT', JSON.stringify(opts));
        assert.match(r.items[0].detail, re);
        assert.equal(st.adjusts.length, 0, 'nothing was sent');
        assert.equal(out.exitCode, 1);
    }
});

test('the platform saying no is FAILED with its words and no read-back; a change log that cannot be read does not change the verdict', async () => {
    const no = await run({ ...base, change: '2' }, { adjustAnswer: { code: -1, success: false, msg: '库存不可大于10万' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode, no.st.lists], ['FAILED', 1, 1]);
    assert.match(no.r.items[0].detail, /库存不可大于10万/);
    const nolog = await run({ ...base, change: '2' }, { log: false });
    assert.equal(nolog.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.match(nolog.r.items[0].readBack.info.note, /change log could not be read/);
});

test('a risk-control stop while the change log is read ends the run: the write is accepted but not read back clean, and the exit code is the stop\'s', async () => {
    const p = platform({});
    const h = harness((r) => (r.pathname === '/api/edith/query_inventory_log' ? { __raw: true } : p.handler(r)));
    // answer the log read with the platform's anti-spam stop (HTTP 461)
    const original = h.ctx.transportFactory;
    h.ctx.transportFactory = (a) => {
        const t = original(a);
        const request = t.request.bind(t);
        t.request = async (rq, o) => (new URL(rq.url).pathname === '/api/edith/query_inventory_log'
            ? { sent: true, status: 461, text: '', responseURL: rq.url, contentType: 'text/plain', verify: { type: '124' } }
            : request(rq, o));
        return t;
    };
    const out = await cmd.run({ ...base, change: '2' }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(out.result.items[0].detail, /read-back failed/);
    assert.equal(out.result.stopped.code, 'RISK_CONTROL');
    assert.equal(out.exitCode, 1);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    for (const opts of [{ ...base, 'sku-id': undefined, change: '1' }, { ...base, warehouse: undefined, change: '1' }, { ...base }, { ...base, change: '1', set: '1' }, { ...base, change: '0' }, { ...base, set: '-3' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run(opts, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...base, change: '1', transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('the write is registered, as the page\'s request: POST adjust_sku_stock with the body key adjustStockInfo only', () => {
    const e = writeEntry(cmd.WRITE_ID);
    assert.deepEqual([e.id, e.method, e.path, e.keys, e.undo, e.live], ['item.stock.adjust', 'POST', '/api/edith/product/adjust_sku_stock', ['adjustStockInfo'], 'self', { date: '2026-10-09', section: '三十三' }]);
});

test('through the CLI: a bad option exits 2 without touching the browser; the command is listed and its preview needs no browser', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['stock-adjust'], ['stock-adjust', '--sku-id', SKU], ['stock-adjust', '--sku-id', SKU, '--warehouse', WH], ['stock-adjust', '--sku-id', SKU, '--warehouse', WH, '--change', '0']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['stock-adjust', '--sku-id', SKU, '--warehouse', WH, '--change', '1'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).summary.overall, 'PREVIEW_ONLY');
        assert.equal(chrome.count(), 0, 'the preview never touched the browser');
        assert.match((await cli(['--help'], {})).stdout, /\n  stock-adjust /);
    } finally { await chrome.close(); }
});
