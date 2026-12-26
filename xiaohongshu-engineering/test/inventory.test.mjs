// 库存设置与记录 and the warehouse pages, against a simulated platform that copies what the real one does (docs/VALIDATION.md §二十五) — including the
// awkward parts: an unknown warehouse is answered with an EMPTY log, an unknown SKU with an inner failure the outer envelope does not show, a channel SKU's
// log carries the id of the SKU that holds its stock. What is asserted is what the commands send (method, path, query, body bytes, signing) and what they
// return or refuse.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    ALARM_READ_GRAY, INVENTORY_PATHS, LOG_CHANNELS, LOG_LIMIT, alarmSetting, assertSkuId, checkLog, grayFlag, grayFlags, logBody, logRecords, logRow, rollbackGray, rollbackStrategy,
} from '../src/ark/inventory.mjs';
import { checkStockRows, stockFilters } from '../src/ark/stock.mjs';
import * as stockCmd from '../src/commands/stock.mjs';
import * as settingsCmd from '../src/commands/stock-settings.mjs';
import * as logCmd from '../src/commands/stock-log.mjs';
import * as warehousesCmd from '../src/commands/warehouses.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });

// ── fixtures ──

const SKU = 'd0d0d0d0d0d0d0d0d0d0d001';
const OWNER = 'e0e0e0e0e0e0e0e0e0e0e001';
const WH = 'CPartner';
const ok = (data) => ({ code: 0, success: true, msg: '成功', data });

const skuRow = (id = SKU, over = {}) => ({
    skuId: id, itemId: 'c0ffee00c0ffee00c0ffee01', itemName: 'Item Alpha', skuName: 'Item Alpha / v1', variantName: 'v1', barcode: '690000000001', erpCode: 'ERP-1', scskuCode: 'SC-1',
    buyable: true, available: true, freeze: false, itemFreeze: false, deleted: false, isChannel: false, unionType: 0, stockType: 1, stockHavingType: 1,
    enableMultiWarehouse: false, stepPresaleDeliveryType: 0, whcode: WH, whcodes: [],
    baseStockInfos: [{ whcode: WH, whcodeCN: '默认仓', stock: 99, reservedStock: 0, init: true }],
    sellerId: 'SELLER-ID-0123456789',
    ...over,
});

const rec = (over = {}) => ({
    warehouse_code: WH, warehouse_name: '默认仓', quantity: -1, quantity_after_change: 99, details: ['订单号：P800000000000000001'],
    create_time: '2026-09-29 12:00:00', op_type: '创单预扣库存', sku_id: SKU, ...over,
});
/** A history that adds up, newest first: 初始化库存 +100 → order −1 → order −1 → 取消订单回滚库存 +1, ending at 99. */
const history = (sku = SKU, wh = WH) => [
    rec({ sku_id: sku, warehouse_code: wh, quantity: 1, quantity_after_change: 99, create_time: '2026-09-29 12:00:00', op_type: '取消订单回滚库存' }),
    rec({ sku_id: sku, warehouse_code: wh, quantity: -1, quantity_after_change: 98, create_time: '2026-09-28 12:00:00' }),
    rec({ sku_id: sku, warehouse_code: wh, quantity: -1, quantity_after_change: 99, create_time: '2026-09-27 12:00:00' }),
    rec({ sku_id: sku, warehouse_code: wh, quantity: 100, quantity_after_change: 100, create_time: '2026-09-24 12:00:00', op_type: '初始化库存', details: [] }),
];

// ── the simulated platform ──

const GRAY = { LOW_INVENTORY_ALARM_READ_GRAY: true, LOW_INVENTORY_ALARM_WRITE_GRAY: true, INVENTORY_ROLLBACK_STRATEGY_GRAY: true, INVENTORY_LOG_FOR_SELLER_GRAY: false };

function platform({ common = [skuRow()], channel = [], activity = [], logs = null, alarm = { enable: false, threshold: 0 }, gray = GRAY, inGray = true, rollback = true } = {}) {
    const logMap = logs ?? { [`${SKU}|${WH}|DEFAULT`]: history() };
    return (r) => {
        const key = `${r.method} ${r.path}`;
        if (key === 'GET inventory/gray_config') return ok({ config_gray_map: gray });
        if (key === 'GET low_inventory_alarm') return ok({ low_inventory_alarm: { low_inventory_alarm_enable: alarm.enable, low_inventory_alarm_threshold: alarm.threshold } });
        if (key === 'POST inventory/get_rollback_strategy_gray') return ok({ in_gray: inGray });
        if (key === 'POST inventory/query_rollback_strategy') return ok({ rollback_strategy: { rollback_quantity_before_ship: rollback } });
        if (key === 'POST product/stock/search_sku') {
            const f = r.body.searchFilter;
            let list = f.onlyActivitySkus ? activity : f.isChannel ? channel : common;
            if (f.keywords) { const codes = f.keywords.split('，'); list = list.filter((s) => codes.some((c) => [s.skuId, s.itemId, s.barcode].includes(c))); }
            const skus = list.slice((r.body.pageNo - 1) * r.body.pageSize, r.body.pageNo * r.body.pageSize);
            return { code: 200, success: true, msg: 'ok', data: { total: list.length, skus, skuIds: [], response: { success: true, code: 0 } } };
        }
        if (key === 'POST query_inventory_log') {
            const b = r.body;
            for (const k of ['warehouse_code', 'sku_id', 'channel_type']) if (!(k in b)) return { code: -1, success: false, msg: `required param check: ${k}, name: ${k}: param is required, but got none` };
            if (!['DEFAULT', 'ACTIVITY'].includes(b.channel_type)) return { code: -1, success: false, msg: `[服务端处理失败] No enum constant ...ChannelType.${b.channel_type}` };
            const known = Object.keys(logMap).some((k) => k.startsWith(`${b.sku_id}|`));
            if (!b.sku_id || !known) return ok({ result: { success: false, message: '参数错误', code: 1001, biz_code: 1001 } });         // an inner failure the outer envelope does not show
            const list = logMap[`${b.sku_id}|${b.warehouse_code}|${b.channel_type}`] ?? [];                                              // an unknown warehouse: an EMPTY log
            return ok({ result: { success: true, message: '', code: 0, biz_code: 0 }, inventory_logs: list });
        }
        if (key.startsWith('GET logistics/warehouse/')) return { code: 0, success: true, msg: 'ok', data: { success: true, code: 0, data: [], count: 0 } };
        throw new Error(`unexpected request ${key}`);
    };
}

function harness(handler) {
    const seen = [];
    const notes = [];
    const ctx = {
        env: {},
        note: (m) => notes.push(m),
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, rawBody: r.body ?? null, body: r.body ? JSON.parse(r.body) : null, headers: r.headers };
                seen.push(entry);
                const answer = handler(entry);
                return { statusCode: answer.__status ?? 200, headers: {}, body: JSON.stringify(answer) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const runWith = (cmd, opts, plat) => { const h = harness(platform(plat)); return cmd.run(opts, h.ctx).then((out) => ({ out, h })); };
const requests = (h) => h.seen.map((r) => `${r.method} ${r.path}`);

// ════════ the pure parts ════════

test('a SKU id must look like one; the log body is snake_case in the page\'s key order, and refuses what the platform answers with an empty log or an error', () => {
    assert.equal(assertSkuId(` ${SKU} `), SKU);
    for (const bad of ['', 'a b', 'x', '../x', 'a'.repeat(65), undefined]) assert.throws(() => assertSkuId(bad), (e) => e.code === 'USAGE', String(bad));
    assert.equal(JSON.stringify(logBody({ warehouseCode: WH, skuId: SKU, channelType: 'DEFAULT' })), `{"warehouse_code":"${WH}","sku_id":"${SKU}","channel_type":"DEFAULT"}`);
    for (const wh of ['', undefined, null, 5]) assert.throws(() => logBody({ warehouseCode: wh, skuId: SKU, channelType: 'DEFAULT' }), (e) => e.code === 'USAGE' && /empty log/.test(e.message), String(wh));
    assert.throws(() => logBody({ warehouseCode: WH, skuId: SKU, channelType: 'BOGUS' }), (e) => e.code === 'USAGE');
    assert.throws(() => logBody({ warehouseCode: WH, skuId: SKU, channelType: undefined }), (e) => e.code === 'USAGE');
    assert.deepEqual(LOG_CHANNELS, { common: 'DEFAULT', channel: 'DEFAULT', activity: 'ACTIVITY' });
});

test('gray flags: every flag is a boolean and sorted; a missing table or flag is a changed answer, an "off" flag is a real answer', () => {
    assert.deepEqual(Object.keys(grayFlags({ config_gray_map: { B: true, A: false } })), ['A', 'B']);
    assert.equal(grayFlag(grayFlags({ config_gray_map: { [ALARM_READ_GRAY]: false } }), ALARM_READ_GRAY), false);
    for (const bad of [undefined, {}, { config_gray_map: null }, { config_gray_map: [] }, { config_gray_map: 'x' }, { config_gray_map: { A: 'true' } }, { config_gray_map: { A: null } }, { config_gray_map: { A: 1 } }]) {
        assert.throws(() => grayFlags(bad), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    }
    assert.throws(() => grayFlag({ OTHER: true }, ALARM_READ_GRAY), (e) => e.code === 'SCHEMA_MISMATCH' && /LOW_INVENTORY_ALARM_READ_GRAY/.test(e.message));
});

test('the alarm setting: a boolean switch and a number of 件 — a missing field is never "off" or 0', () => {
    assert.deepEqual(alarmSetting({ low_inventory_alarm: { low_inventory_alarm_enable: false, low_inventory_alarm_threshold: 0 } }), { enabled: false, threshold: 0 });
    assert.deepEqual(alarmSetting({ low_inventory_alarm: { low_inventory_alarm_enable: true, low_inventory_alarm_threshold: 12 } }), { enabled: true, threshold: 12 });
    const a = (over) => ({ low_inventory_alarm: { low_inventory_alarm_enable: true, low_inventory_alarm_threshold: 5, ...over } });
    for (const bad of [undefined, {}, { low_inventory_alarm: null }, { low_inventory_alarm: [] }, a({ low_inventory_alarm_enable: undefined }), a({ low_inventory_alarm_enable: 'true' }), a({ low_inventory_alarm_enable: 1 }),
        a({ low_inventory_alarm_threshold: undefined }), a({ low_inventory_alarm_threshold: '5' }), a({ low_inventory_alarm_threshold: -1 }), a({ low_inventory_alarm_threshold: null }), a({ low_inventory_alarm_threshold: NaN })]) {
        assert.throws(() => alarmSetting(bad), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    }
});

test('the rollback strategy: the page reads a missing value as "do not roll back" — this tool reads it as a changed answer', () => {
    assert.equal(rollbackGray({ in_gray: true }), true);
    assert.equal(rollbackGray({ in_gray: false }), false);
    for (const bad of [undefined, {}, { in_gray: 'true' }, { in_gray: null }]) assert.throws(() => rollbackGray(bad), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    assert.deepEqual(rollbackStrategy({ rollback_strategy: { rollback_quantity_before_ship: true } }), { rollbackQuantityBeforeShip: true });
    assert.deepEqual(rollbackStrategy({ rollback_strategy: { rollback_quantity_before_ship: false } }), { rollbackQuantityBeforeShip: false });
    for (const bad of [undefined, {}, { rollback_strategy: null }, { rollback_strategy: {} }, { rollback_strategy: { rollback_quantity_before_ship: 'yes' } }, { rollback_strategy: { rollback_quantity_before_ship: 1 } }]) {
        assert.throws(() => rollbackStrategy(bad), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    }
});

const good = (over = {}) => ({ result: { success: true, message: '', code: 0, biz_code: 0 }, inventory_logs: history(), ...over });
const ASKED = { skuId: SKU, warehouseCode: WH };

test('logRecords: the inner verdict decides, a missing list is a changed answer, and every record is checked for whose it is', () => {
    const okOut = logRecords(good(), ASKED);
    assert.equal(okOut.records.length, 4);
    assert.equal(okOut.logSkuId, SKU);
    assert.deepEqual(logRecords(good({ inventory_logs: [] }), ASKED), { records: [], logSkuId: null }, 'an empty log is a real answer');
    // an unknown SKU: ok outside, failure inside, no list at all — the platform's own words
    assert.throws(() => logRecords({ result: { success: false, message: '参数错误', code: 1001, biz_code: 1001 } }, ASKED), (e) => e.code === 'PLATFORM_ERROR' && /1001/.test(e.message) && /参数错误/.test(e.message) && e.platformStated === true);
    for (const bad of [undefined, null, [], 'x', {}, { inventory_logs: [] }, { result: {}, inventory_logs: [] }, { result: { success: 'true' }, inventory_logs: [] }]) {
        assert.throws(() => logRecords(bad, ASKED), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    }
    for (const bad of [{ inventory_logs: undefined }, { inventory_logs: null }, { inventory_logs: {} }, { inventory_logs: 'none' }]) {
        assert.throws(() => logRecords(good(bad), ASKED), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    }
    const one = (over) => good({ inventory_logs: [rec(over)] });
    const wrong = (over, re) => assert.throws(() => logRecords(one(over), ASKED), (e) => e.code === 'SCHEMA_MISMATCH' && re.test(e.message), JSON.stringify(over));
    wrong({ sku_id: OWNER }, /another SKU/);
    wrong({ sku_id: undefined }, /no sku_id/);
    wrong({ warehouse_code: 'Other' }, /another warehouse/);
    wrong({ quantity: '1' }, /numeric quantity/);
    wrong({ quantity: undefined }, /numeric quantity/);
    wrong({ quantity_after_change: null }, /numeric quantity/);
    wrong({ quantity_after_change: NaN }, /numeric quantity/);
    wrong({ create_time: '2026-09-29' }, /create_time/);
    wrong({ create_time: undefined }, /create_time/);
    wrong({ op_type: '' }, /op_type/);
    wrong({ op_type: undefined }, /op_type/);
    wrong({ details: undefined }, /details/);
    wrong({ details: [5] }, /details/);
    assert.throws(() => logRecords(good({ inventory_logs: [rec(), null] }), ASKED), (e) => e.code === 'SCHEMA_MISMATCH' && /record 2/.test(e.message));
    // one answer is one SKU's log
    assert.throws(() => logRecords(good({ inventory_logs: [rec(), rec({ sku_id: OWNER })] }), { ...ASKED, allowOwner: true }), (e) => e.code === 'SCHEMA_MISMATCH' && /one SKU's log/.test(e.message));
    // a channel SKU's log carries the id of the SKU that holds its stock: allowed only when the caller says so
    const owned = good({ inventory_logs: history(OWNER) });
    assert.throws(() => logRecords(owned, ASKED), (e) => e.code === 'SCHEMA_MISMATCH' && /another SKU/.test(e.message));
    assert.equal(logRecords(owned, { ...ASKED, allowOwner: true }).logSkuId, OWNER);
});

test('logRow keeps the platform\'s own eight fields and nothing else', () => {
    const row = logRow({ ...rec(), internal_id: 'x', operator: 'someone' });
    assert.deepEqual(Object.keys(row).sort(), ['create_time', 'details', 'op_type', 'quantity', 'quantity_after_change', 'sku_id', 'warehouse_code', 'warehouse_name']);
});

test('checkLog: newest first, a running total, the newest record against the stock now — and what does not hold is said, not smoothed over', () => {
    const okCheck = checkLog(history(), { currentStock: 99 });
    assert.deepEqual([okCheck.count, okCheck.sortedNewestFirst, okCheck.pairsChecked, okCheck.brokenPairCount, okCheck.newestAfterChange, okCheck.agreesWithStock, okCheck.mayBeTruncated, okCheck.problems], [4, true, 3, 0, 99, true, false, []]);
    // the stock list says something else (stock is live: or a record is missing)
    const off = checkLog(history(), { currentStock: 97 });
    assert.equal(off.agreesWithStock, false);
    assert.match(off.problems.join(' '), /leaves 99 in stock but the stock list says 97/);
    // a record missing from the middle: the running total breaks
    const gap = history();
    gap.splice(1, 1);
    const g = checkLog(gap, { currentStock: 99 });
    assert.equal(g.brokenPairCount, 1);
    assert.equal(g.pairsChecked, 2);
    assert.equal(g.brokenPairs[0].position, 1);
    assert.match(g.problems.join(' '), /1 of 2 consecutive records do not add up/);
    // not newest first: the checks that need the order are not made, and it is said
    const swapped = history().reverse();
    const s = checkLog(swapped, { currentStock: 99 });
    assert.deepEqual([s.sortedNewestFirst, s.pairsChecked, s.newestAfterChange, s.agreesWithStock], [false, 0, null, null]);
    assert.match(s.problems.join(' '), /not newest first/);
    // tied times are in order
    assert.equal(checkLog([rec({ quantity: 1, quantity_after_change: 2 }), rec({ quantity: 1, quantity_after_change: 1 })], {}).sortedNewestFirst, true);
    // an empty log: nothing to compare, nothing wrong
    const none = checkLog([], { currentStock: 5 });
    assert.deepEqual([none.count, none.newestAfterChange, none.agreesWithStock, none.problems], [0, null, null, []]);
    // no stock now to compare
    assert.equal(checkLog(history(), {}).agreesWithStock, null);
    // the platform's limit: a log this long may have been cut
    const long = Array.from({ length: LOG_LIMIT }, (_, i) => rec({ quantity: 1, quantity_after_change: LOG_LIMIT - i, create_time: '2026-09-29 12:00:00' }));
    const l = checkLog(long, { currentStock: LOG_LIMIT });
    assert.equal(l.mayBeTruncated, true);
    assert.match(l.problems.join(' '), /query limit \(1000\)/);
    assert.equal(checkLog(long.slice(1), { currentStock: LOG_LIMIT - 1 }).mayBeTruncated, false);
});

// ════════ stock-settings ════════

test('stock-settings: the four reads in the page\'s order, exactly as it sends them (no bodies), and the settings as they are', async () => {
    const { out, h } = await runWith(settingsCmd, {}, { alarm: { enable: true, threshold: 7 }, rollback: false });
    assert.deepEqual(requests(h), ['GET inventory/gray_config', 'GET low_inventory_alarm', 'POST inventory/get_rollback_strategy_gray', 'POST inventory/query_rollback_strategy']);
    assert.ok(h.seen.every((r) => r.rawBody === null), 'no request has a body');
    const r = out.result;
    assert.deepEqual([r.lowInventoryAlarm.available, r.lowInventoryAlarm.enabled, r.lowInventoryAlarm.threshold], [true, true, 7]);
    assert.deepEqual([r.rollbackStrategy.available, r.rollbackStrategy.inGray, r.rollbackStrategy.rollbackQuantityBeforeShip], [true, true, false]);
    assert.equal(r.gray.LOW_INVENTORY_ALARM_READ_GRAY, true);
    assert.deepEqual(Object.keys(r.gray), [...Object.keys(GRAY)].sort(), 'the gray table is sorted, whatever order the platform sent');
    assert.match(r.lowInventoryAlarm.meaning, /小于等于|at or below/);
    assert.match(r.rollbackStrategy.meaning, /等待发货/);
});

test('stock-settings: a setting behind a switch the account is not on is "not available" with the reason — never a default value, and the setting is not asked for', async () => {
    const legacy = await runWith(settingsCmd, {}, { gray: { ...GRAY, LOW_INVENTORY_ALARM_READ_GRAY: false } });
    assert.deepEqual(requests(legacy.h), ['GET inventory/gray_config', 'POST inventory/get_rollback_strategy_gray', 'POST inventory/query_rollback_strategy'], 'low_inventory_alarm is not read');
    assert.equal(legacy.out.result.lowInventoryAlarm.available, false);
    assert.match(legacy.out.result.lowInventoryAlarm.reason, /LOW_STOCK_MARK/);
    assert.equal('enabled' in legacy.out.result.lowInventoryAlarm, false, 'no invented value');
    const off = await runWith(settingsCmd, {}, { inGray: false });
    assert.deepEqual(requests(off.h), ['GET inventory/gray_config', 'GET low_inventory_alarm', 'POST inventory/get_rollback_strategy_gray'], 'query_rollback_strategy is not asked');
    assert.deepEqual([off.out.result.rollbackStrategy.available, off.out.result.rollbackStrategy.inGray, off.out.result.rollbackStrategy.rollbackQuantityBeforeShip], [false, false, null]);
});

test('stock-settings: a changed answer is SCHEMA_MISMATCH and the platform\'s own errors come through in its words', async () => {
    const answers = (override) => harness((r) => override(r) ?? platform()(r));
    const cases = [
        ['GET inventory/gray_config', ok({})], ['GET inventory/gray_config', ok({ config_gray_map: { [ALARM_READ_GRAY]: 'true' } })], ['GET inventory/gray_config', ok({ config_gray_map: { OTHER: true } })],
        ['GET low_inventory_alarm', ok({})], ['GET low_inventory_alarm', ok({ low_inventory_alarm: { low_inventory_alarm_enable: false } })],
        ['POST inventory/get_rollback_strategy_gray', ok({})], ['POST inventory/query_rollback_strategy', ok({ rollback_strategy: {} })], ['POST inventory/query_rollback_strategy', ok({})],
    ];
    for (const [key, answer] of cases) {
        const h = answers((r) => (`${r.method} ${r.path}` === key ? answer : null));
        await assert.rejects(() => settingsCmd.run({}, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH', `${key} ${JSON.stringify(answer)}`);
    }
    const failing = answers((r) => (r.path === 'inventory/query_rollback_strategy' ? { code: -1, success: false, msg: '策略服务异常' } : null));
    await assert.rejects(() => settingsCmd.run({}, failing.ctx), (e) => e.code === 'PLATFORM_ERROR' && /策略服务异常/.test(e.message));
});

// ════════ stock-log ════════

test('stock-log: the SKU is looked up first, then its log is asked with the wire body; records come back newest first with what was checked', async () => {
    const { out, h } = await runWith(logCmd, { sku: SKU });
    assert.deepEqual(requests(h), ['POST product/stock/search_sku', 'POST query_inventory_log']);
    assert.equal(h.seen[0].rawBody, `{"searchFilter":{"isChannel":false,"keywords":"${SKU}","lowInventory":false},"searchSkuDetailOption":{"withSkuDetail":true,"withItemInfo":true},"pageNo":1,"pageSize":50}`);
    assert.equal(h.seen[1].rawBody, `{"warehouse_code":"${WH}","sku_id":"${SKU}","channel_type":"DEFAULT"}`);
    const r = out.result;
    assert.deepEqual([r.tab, r.channelType, r.total, r.complete, r.problems], ['common', 'DEFAULT', 4, true, []]);
    assert.deepEqual(r.records.map((x) => x.op_type), ['取消订单回滚库存', '创单预扣库存', '创单预扣库存', '初始化库存']);
    assert.equal(r.records[0].quantity_after_change, 99);
    assert.deepEqual(Object.keys(r.records[0]).sort(), ['create_time', 'details', 'op_type', 'quantity', 'quantity_after_change', 'sku_id', 'warehouse_code', 'warehouse_name']);
    const w = r.warehouses[0];
    assert.deepEqual([w.whcode, w.count, w.sortedNewestFirst, w.pairsChecked, w.brokenPairCount, w.newestAfterChange, w.currentStock, w.agreesWithStock, w.mayBeTruncated, w.complete], [WH, 4, true, 3, 0, 99, 99, true, false, true]);
    assert.equal(JSON.stringify(r).includes('SELLER-ID'), false, 'the seller id of the row is not returned');
    assert.equal(r.sku.skuId, SKU);
    assert.match(r.units.quantity_after_change, /件/);
});

test('stock-log: a SKU that is not on the tab is NOT_FOUND after ONE request — the log is never asked for', async () => {
    const h = harness(platform());
    await assert.rejects(() => logCmd.run({ sku: '000000000000000000000000' }, h.ctx), (e) => e.code === 'NOT_FOUND' && /nothing else was asked/.test(e.message));
    assert.deepEqual(requests(h), ['POST product/stock/search_sku']);
    const wrongTab = harness(platform());
    await assert.rejects(() => logCmd.run({ sku: SKU, tab: 'channel' }, wrongTab.ctx), (e) => e.code === 'NOT_FOUND');
    assert.equal(wrongTab.seen.filter((r) => r.path === 'query_inventory_log').length, 0);
});

test('stock-log: a warehouse the SKU has no stock record in is refused before the log is asked — the platform would answer it with an empty log, the same as "no changes"', async () => {
    // the trap exists in the platform: an unknown warehouse is `ok` with an empty list
    const trap = platform()({ method: 'POST', path: 'query_inventory_log', body: { warehouse_code: 'NoSuchWarehouse', sku_id: SKU, channel_type: 'DEFAULT' } });
    assert.deepEqual([trap.data.result.success, trap.data.inventory_logs], [true, []]);
    const h = harness(platform());
    await assert.rejects(() => logCmd.run({ sku: SKU, warehouse: 'NoSuchWarehouse' }, h.ctx), (e) => e.code === 'USAGE' && e.exitCode === 2 && /no stock record in warehouse NoSuchWarehouse/.test(e.message) && /CPartner/.test(e.message));
    assert.deepEqual(requests(h), ['POST product/stock/search_sku'], 'only the lookup was sent');
    // its own warehouse is fine
    const fine = await runWith(logCmd, { sku: SKU, warehouse: WH });
    assert.equal(fine.out.result.total, 4);
});

test('stock-log: a SKU with several warehouses gets one request per warehouse (the page would show only the first), each checked against its own stock', async () => {
    const A = 'WhA';
    const B = 'WhB';
    const row = skuRow(SKU, { enableMultiWarehouse: true, baseStockInfos: [{ whcode: A, whcodeCN: 'A仓', stock: 99, reservedStock: 0 }, { whcode: B, whcodeCN: 'B仓', stock: 40, reservedStock: 0 }] });
    const logs = { [`${SKU}|${A}|DEFAULT`]: history(SKU, A), [`${SKU}|${B}|DEFAULT`]: [rec({ warehouse_code: B, quantity: 40, quantity_after_change: 40, op_type: '初始化库存', details: [] })] };
    const { out, h } = await runWith(logCmd, { sku: SKU }, { common: [row], logs });
    assert.deepEqual(h.seen.filter((r) => r.path === 'query_inventory_log').map((r) => r.body.warehouse_code), [A, B]);
    assert.deepEqual(out.result.warehouses.map((w) => [w.whcode, w.count, w.agreesWithStock]), [[A, 4, true], [B, 1, true]]);
    assert.equal(out.result.total, 5);
    assert.equal(out.result.complete, true);
    const only = await runWith(logCmd, { sku: SKU, warehouse: B }, { common: [row], logs });
    assert.deepEqual(only.h.seen.filter((r) => r.path === 'query_inventory_log').map((r) => r.body.warehouse_code), [B]);
    // a problem in one warehouse is said with its code
    const broken = { ...logs, [`${SKU}|${B}|DEFAULT`]: [rec({ warehouse_code: B, quantity: 41, quantity_after_change: 41, op_type: '初始化库存', details: [] })] };
    const bad = await runWith(logCmd, { sku: SKU }, { common: [row], logs: broken });
    assert.equal(bad.out.result.complete, false);
    assert.match(bad.out.result.problems[0], /^WhB: the newest record leaves 41 in stock but the stock list says 40/);
    assert.deepEqual(bad.out.result.warehouses.map((w) => w.complete), [true, false]);
    assert.ok(bad.h.notes.some((n) => /\[INCOMPLETE\] stock-log/.test(n)));
});

test('stock-log: what does not hold is said in problems and complete is false — the newest record against the stock now, a gap in the running total, the platform\'s 1000-record limit', async () => {
    const stale = await runWith(logCmd, { sku: SKU }, { common: [skuRow(SKU, { baseStockInfos: [{ whcode: WH, whcodeCN: '默认仓', stock: 90, reservedStock: 0 }] })] });
    assert.equal(stale.out.result.complete, false);
    assert.match(stale.out.result.problems.join(' '), /leaves 99 in stock but the stock list says 90/);
    assert.equal(stale.out.result.records.length, 4, 'the records are still returned');
    const gap = history();
    gap.splice(2, 1);
    const g = await runWith(logCmd, { sku: SKU }, { logs: { [`${SKU}|${WH}|DEFAULT`]: gap } });
    assert.match(g.out.result.problems.join(' '), /do not add up/);
    const long = Array.from({ length: LOG_LIMIT }, (_, i) => rec({ quantity: 1, quantity_after_change: 99 - i + 0, create_time: '2026-09-29 12:00:00' }));
    const l = await runWith(logCmd, { sku: SKU }, { logs: { [`${SKU}|${WH}|DEFAULT`]: long } });
    assert.equal(l.out.result.warehouses[0].mayBeTruncated, true);
    assert.match(l.out.result.problems.join(' '), /query limit/);
    // an empty log is a real answer (no problem is invented), and stock without a record is not a contradiction
    const empty = await runWith(logCmd, { sku: SKU }, { logs: { [`${SKU}|${WH}|DEFAULT`]: [] } });
    assert.deepEqual([empty.out.result.total, empty.out.result.complete, empty.out.result.warehouses[0].agreesWithStock], [0, true, null]);
});

test('stock-log: an inner failure, a missing list and another SKU\'s records are errors in the platform\'s words or changed answers — never an empty log', async () => {
    const inner = harness((r) => (r.path === 'query_inventory_log' ? ok({ result: { success: false, message: '参数错误', code: 1001, biz_code: 1001 } }) : platform()(r)));
    await assert.rejects(() => logCmd.run({ sku: SKU }, inner.ctx), (e) => e.code === 'PLATFORM_ERROR' && /参数错误/.test(e.message) && /1001/.test(e.message));
    const noList = harness((r) => (r.path === 'query_inventory_log' ? ok({ result: { success: true, code: 0 } }) : platform()(r)));
    await assert.rejects(() => logCmd.run({ sku: SKU }, noList.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /inventory_logs/.test(e.message));
    const other = await Promise.resolve(runWith(logCmd, { sku: SKU }, { logs: { [`${SKU}|${WH}|DEFAULT`]: history(OWNER) } })).then(() => null, (e) => e);
    assert.equal(other?.code, 'SCHEMA_MISMATCH');
    assert.match(other.message, /another SKU/);
    const outer = harness((r) => (r.path === 'query_inventory_log' ? { code: -1, success: false, msg: '库存服务异常' } : platform()(r)));
    await assert.rejects(() => logCmd.run({ sku: SKU }, outer.ctx), (e) => e.code === 'PLATFORM_ERROR' && /库存服务异常/.test(e.message));
});

test('stock-log on a channel SKU: its records carry the id of the common-tab SKU that holds its stock — looked up and checked (same barcode and ERP code), not assumed', async () => {
    const channelRow = skuRow(SKU, { isChannel: true, stockType: 1, barcode: 'BC-1', erpCode: 'ERP-9' });
    const owner = skuRow(OWNER, { barcode: 'BC-1', erpCode: 'ERP-9' });
    const logs = { [`${SKU}|${WH}|DEFAULT`]: history(OWNER) };
    const { out, h } = await runWith(logCmd, { sku: SKU, tab: 'channel' }, { channel: [channelRow], common: [owner], logs });
    assert.deepEqual(requests(h), ['POST product/stock/search_sku', 'POST query_inventory_log', 'POST product/stock/search_sku']);
    assert.equal(h.seen[0].body.searchFilter.isChannel, true);
    assert.equal(h.seen[2].body.searchFilter.isChannel, false, 'the owner is looked up on the common tab');
    assert.equal(h.seen[1].body.channel_type, 'DEFAULT', 'the channel tab sends DEFAULT too');
    const w = out.result.warehouses[0];
    assert.deepEqual([w.logSkuId, w.ownerVerified, w.agreesWithStock, out.result.complete], [OWNER, true, true, true]);
    // an owner with another barcode is not the relation observed: said, not assumed
    const stranger = await runWith(logCmd, { sku: SKU, tab: 'channel' }, { channel: [channelRow], common: [skuRow(OWNER, { barcode: 'OTHER', erpCode: 'ERP-9' })], logs });
    assert.equal(stranger.out.result.warehouses[0].ownerVerified, false);
    assert.match(stranger.out.result.problems.join(' '), /not a common-tab SKU with this SKU's barcode and ERP code/);
    assert.equal(stranger.out.result.complete, false);
    // no such SKU on the common tab at all
    const missing = await runWith(logCmd, { sku: SKU, tab: 'channel' }, { channel: [channelRow], common: [], logs });
    assert.equal(missing.out.result.warehouses[0].ownerVerified, false);
    // a channel SKU with no barcode and no ERP code cannot be shown to be related
    const bare = await runWith(logCmd, { sku: SKU, tab: 'channel' }, { channel: [skuRow(SKU, { isChannel: true, barcode: undefined, erpCode: undefined })], common: [skuRow(OWNER, { barcode: undefined, erpCode: undefined })], logs });
    assert.equal(bare.out.result.warehouses[0].ownerVerified, false);
    // on the common tab another SKU's records are never accepted
    await assert.rejects(() => runWith(logCmd, { sku: SKU }, { logs }), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('stock-log --tab activity: the log is asked with ACTIVITY (rows of that tab have never been seen: they need an id and a stock list)', async () => {
    const row = { skuId: SKU, baseStockInfos: [{ whcode: WH, whcodeCN: '默认仓', stock: 99 }] };
    const { out, h } = await runWith(logCmd, { sku: SKU, tab: 'activity' }, { activity: [row], logs: { [`${SKU}|${WH}|ACTIVITY`]: history() } });
    assert.equal(h.seen[0].body.searchFilter.onlyActivitySkus, true);
    assert.equal(h.seen[1].body.channel_type, 'ACTIVITY');
    assert.deepEqual([out.result.total, out.result.complete], [4, true]);
    // a row without a stock list has no warehouse to ask for: a changed answer
    await assert.rejects(() => runWith(logCmd, { sku: SKU, tab: 'activity' }, { activity: [{ skuId: SKU }] }), (e) => e.code === 'SCHEMA_MISMATCH' && /no baseStockInfos/.test(e.message));
    // a SKU with an empty stock list has nothing to ask
    const none = await runWith(logCmd, { sku: SKU }, { common: [skuRow(SKU, { baseStockInfos: [] })] });
    assert.deepEqual([none.out.result.total, none.out.result.complete, none.h.seen.length], [0, false, 1], 'only the lookup is sent');
    assert.match(none.out.result.problems[0], /no per-warehouse stock records/);
});

test('stock-log: usage is checked before anything is sent', async () => {
    for (const opts of [{}, { sku: '' }, { sku: 'a b' }, { sku: SKU, tab: 'x' }, { sku: SKU, warehouse: '../x' }, { sku: SKU, warehouse: '' }]) {
        const h = harness(platform());
        await assert.rejects(() => logCmd.run(opts, h.ctx), (e) => e.code === 'USAGE', JSON.stringify(opts));
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

// ════════ stock --low uses the alarm setting ════════

const stockRows = (stocks) => stocks.map((n, i) => skuRow(`d0d0d0d0d0d0d0d0d0d0d0${String(10 + i)}`, { baseStockInfos: [{ whcode: WH, whcodeCN: '默认仓', stock: n, reservedStock: 0 }] }));

test('stock --low reads the alarm setting first (the gray table, then the setting), then the list — and holds the rows to the threshold, at most partial', async () => {
    const { out, h } = await runWith(stockCmd, { low: true, 'page-size': '20' }, { common: stockRows([0, 3, 5]), alarm: { enable: true, threshold: 5 } });
    assert.deepEqual(requests(h), ['GET inventory/gray_config', 'GET low_inventory_alarm', 'POST product/stock/search_sku']);
    assert.deepEqual([out.result.lowInventoryAlarm.enabled, out.result.lowInventoryAlarm.threshold], [true, 5]);
    const low = out.result.filtersChecked.find((e) => e.filter === 'low stock');
    assert.deepEqual([low.verdict, low.strength, low.rows_checked, low.rows_unverifiable], ['partial', 'partial', 3, 0]);
    assert.match(low.rule, /at or below the alarm threshold 5/);
    assert.deepEqual(low.unverifiable.map((u) => [u.reason, u.rows]), [['no_row_check', 3]]);
    assert.match(low.unverifiable[0].detail, /not a rule the platform states/);
    assert.match(low.unverifiable[0].detail, /< or ≤/);
    assert.match(low.unverifiable[0].detail, /on-sale/);
    assert.match(low.unverifiable[0].detail, /smart alarm/);
    assert.match(low.unverifiable[0].detail, /alarm on has not been observed/);
});

test('stock --low with the alarm off says so: the page greys the filter out then, and the answer is behaviour outside what it offers', async () => {
    const { out } = await runWith(stockCmd, { low: true }, { common: stockRows([0, 0]), alarm: { enable: false, threshold: 0 } });
    const low = out.result.filtersChecked.find((e) => e.filter === 'low stock');
    assert.deepEqual([low.verdict, low.rows_checked], ['partial', 2]);
    assert.match(low.rule, /alarm is off/);
    assert.match(low.unverifiable[0].detail, /greys the filter out/);
    assert.equal(out.result.lowInventoryAlarm.enabled, false);
});

test('stock --low: a row above the threshold is reported unverified, not counted as checked and not turned into an error; a row with no stock records likewise', async () => {
    const rows = [...stockRows([2, 9]), skuRow('d0d0d0d0d0d0d0d0d0d0d099', { baseStockInfos: [] })];
    const { out } = await runWith(stockCmd, { low: true }, { common: rows, alarm: { enable: true, threshold: 5 } });
    assert.equal(out.result.skus.length, 3, 'every row the platform returned is returned');
    const low = out.result.filtersChecked.find((e) => e.filter === 'low stock');
    assert.deepEqual([low.verdict, low.rows_checked, low.rows_unverifiable], ['partial', 1, 2]);
    assert.deepEqual(low.unverifiable.map((u) => [u.reason, u.rows]).sort(), [['above_threshold', 1], ['no_row_check', 3], ['no_stock_info', 1]]);
    // nothing checked at all is unverified
    const none = await runWith(stockCmd, { low: true }, { common: stockRows([9, 9]), alarm: { enable: true, threshold: 5 } });
    assert.equal(none.out.result.filtersChecked.find((e) => e.filter === 'low stock').verdict, 'unverified');
    // an empty answer checks nothing
    const empty = await runWith(stockCmd, { low: true }, { common: [], alarm: { enable: true, threshold: 5 } });
    const e0 = empty.out.result.filtersChecked.find((e) => e.filter === 'low stock');
    assert.deepEqual([e0.verdict, e0.rows_checked, e0.unverifiable.some((u) => u.reason === 'no_rows')], ['unverified', 0, true]);
});

test('stock --low: a setting that cannot be read is said — the list is still read and the low-stock filter is reported unverified; a login or send failure still ends the run', async () => {
    const failing = harness((r) => (r.path === 'low_inventory_alarm' ? { code: -1, success: false, msg: '提醒服务异常' } : platform({ common: stockRows([0]) })(r)));
    const out = await stockCmd.run({ low: true }, failing.ctx);
    assert.equal(out.result.lowInventoryAlarm.available, false);
    assert.match(out.result.lowInventoryAlarm.reason, /提醒服务异常/);
    const low = out.result.filtersChecked.find((e) => e.filter === 'low stock');
    assert.deepEqual([low.verdict, low.rows_checked], ['unverified', 0]);
    assert.match(low.unverifiable[0].detail, /提醒服务异常/);
    assert.equal(out.result.skus.length, 1, 'the list was still read');
    // a changed answer of the setting is reported the same way
    const changed = harness((r) => (r.path === 'low_inventory_alarm' ? ok({}) : platform({ common: stockRows([0]) })(r)));
    const c = await stockCmd.run({ low: true }, changed.ctx);
    assert.match(c.result.lowInventoryAlarm.reason, /SCHEMA_MISMATCH/);
    // the legacy service (READ gray off): not available, not guessed
    const legacy = await runWith(stockCmd, { low: true }, { common: stockRows([0]), gray: { ...GRAY, LOW_INVENTORY_ALARM_READ_GRAY: false } });
    assert.equal(legacy.out.result.lowInventoryAlarm.available, false);
    assert.equal(legacy.out.result.filtersChecked.find((e) => e.filter === 'low stock').verdict, 'unverified');
    // a login failure is not a "setting that could not be read"
    const expired = harness((r) => (r.path === 'low_inventory_alarm' ? { __status: 401 } : platform()(r)));
    await assert.rejects(() => stockCmd.run({ low: true }, expired.ctx), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
    // without --low the settings are not read at all
    const plain = await runWith(stockCmd, {}, { common: stockRows([1]) });
    assert.deepEqual(requests(plain.h), ['POST product/stock/search_sku']);
    assert.equal('lowInventoryAlarm' in plain.out.result, false);
});

test('checkStockRows without an alarm setting reports --low unverified: there is nothing to hold the rows to', () => {
    const rows = stockRows([0, 1]);
    for (const alarm of [undefined, null, { available: false, reason: 'the setting was not readable' }]) {
        const low = checkStockRows(rows, stockFilters({ low: true }), { alarm }).find((e) => e.filter === 'low stock');
        assert.deepEqual([low.verdict, low.rows_checked, low.unverifiable[0].reason], ['unverified', 0, 'no_row_check'], JSON.stringify(alarm));
    }
});

// ════════ the warehouse pages ════════

test('warehouses: the page\'s GET, query in its order, signed as its own app (fulfillmentlogisticsark) with its own X-S-Common constants', async () => {
    const { out, h } = await runWith(warehousesCmd, {});
    assert.equal(h.seen.length, 1);
    assert.deepEqual([h.seen[0].method, h.seen[0].path, h.seen[0].search], ['GET', 'logistics/warehouse/seller_warehouse/list', '?page_size=10&page_no=1']);
    assert.equal(h.seen[0].rawBody, null);
    const c = decodeXsCommon(h.seen[0].headers['x-s-common']);
    assert.deepEqual([c.x1, c.x3, c.x4, c.x11], ['4.1.5-2', 'fulfillmentlogisticsark', '3.1.7', 'lite']);
    assert.ok(h.seen[0].headers['x-s'] && h.seen[0].headers['x-t'] && h.seen[0].headers.authorization);
    assert.deepEqual([out.result.kind, out.result.label, out.result.total, out.result.read, out.result.complete, out.result.warehouses], ['manage', '仓库管理', 0, 0, true, []]);
    assert.match(out.result.note, /never been seen/);
    assert.equal(out.sensitive, false);
    const prio = await runWith(warehousesCmd, { kind: 'priority' });
    assert.equal(prio.h.seen[0].path, 'logistics/warehouse/warehouse_priority/list');
    assert.equal(prio.out.result.label, '仓库优先级');
});

function warehousePlatform(rows) {
    return (r) => {
        const q = new URLSearchParams(r.search);
        const size = Number(q.get('page_size'));
        const no = Number(q.get('page_no'));
        return { code: 0, success: true, msg: 'ok', data: { success: true, code: 0, data: rows.slice((no - 1) * size, no * size), count: rows.length } };
    };
}

test('warehouses: paged by the count the platform reports; rows are returned as sent and marked sensitive; a count that disagrees or a missing inner list is refused', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: `w${i}`, name: `Warehouse ${i}`, contact: 'someone', phone: '138…' }));
    const h = harness(warehousePlatform(rows));
    const out = await warehousesCmd.run({ 'page-size': '2', all: true }, h.ctx);
    assert.deepEqual([out.result.total, out.result.read, out.result.pages, out.result.complete, out.result.stop], [5, 5, 3, true, 'total-reached']);
    assert.deepEqual(h.seen.map((r) => r.search), ['?page_size=2&page_no=1', '?page_size=2&page_no=2', '?page_size=2&page_no=3']);
    assert.deepEqual(out.result.warehouses, rows, 'as the platform sent them');
    assert.equal(out.sensitive, true);
    assert.ok(h.notes.some((n) => /RAW/.test(n)));
    // a count that says more than the pages hold
    const lying = harness(() => ({ code: 0, success: true, msg: 'ok', data: { success: true, code: 0, data: [], count: 3 } }));
    const l = await warehousesCmd.run({}, lying.ctx).then((o) => o, (e) => e);
    assert.ok(l.code === 'SCHEMA_MISMATCH' || l.result?.complete === false, 'a total of 3 with no rows is not a complete empty list');
    for (const bad of [{ code: 0, success: true, data: {} }, { code: 0, success: true, data: { success: true, code: 0, count: 0 } }, { code: 0, success: true, data: { success: true, code: 0, data: [] } }, { code: 0, success: true, data: { success: false, code: 5, data: [], count: 0 } }, { code: 0, success: true }]) {
        const b = harness(() => bad);
        await assert.rejects(() => warehousesCmd.run({}, b.ctx), (e) => e.code === 'SCHEMA_MISMATCH' || e.code === 'PLATFORM_ERROR', JSON.stringify(bad));
    }
    const inner = harness(() => ({ code: 0, success: true, msg: 'ok', data: { success: false, code: 5, msg: '仓库服务异常', data: null } }));
    await assert.rejects(() => warehousesCmd.run({}, inner.ctx), (e) => e.code === 'PLATFORM_ERROR' || e.code === 'SCHEMA_MISMATCH');
});

test('warehouses: usage is checked before anything is sent', async () => {
    for (const opts of [{ kind: 'nope' }, { kind: '' }, { 'page-size': '101' }, { 'page-size': '0' }]) {
        const h = harness(platform());
        await assert.rejects(() => warehousesCmd.run(opts, h.ctx), (e) => e.code === 'USAGE', JSON.stringify(opts));
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

// ════════ what is sent, and how ════════

test('everything the new commands send is a GET or a registered read POST — never the writes on the same pages', async () => {
    const all = [];
    const record = (h) => all.push(...h.seen);
    for (const [cmd, opts, plat] of [
        [settingsCmd, {}, {}], [logCmd, { sku: SKU }, {}], [stockCmd, { low: true }, {}], [warehousesCmd, {}, {}], [warehousesCmd, { kind: 'priority' }, {}],
        [logCmd, { sku: SKU, tab: 'channel' }, { channel: [skuRow(SKU, { isChannel: true })], common: [skuRow(OWNER)], logs: { [`${SKU}|${WH}|DEFAULT`]: history(OWNER) } }],
    ]) record((await runWith(cmd, opts, plat)).h);
    assert.equal(all.length, 14, 'settings 4, log 2, stock --low 3, two warehouse lists 2, a channel log 3');
    for (const r of all) assert.equal(isReadRequest(r.method, `/api/edith/${r.path}`), true, `${r.method} ${r.path}`);
    const paths = new Set(all.map((r) => `${r.method} ${r.path}`));
    for (const write of ['POST low_inventory_alarm', 'POST inventory/set_rollback_strategy', 'POST product/export_stock_log', 'POST product/adjust_sku_stock']) assert.equal(paths.has(write), false, write);
    assert.deepEqual(Object.values(INVENTORY_PATHS).map((p) => p.replace('edith:/', '')).sort(), ['inventory/get_rollback_strategy_gray', 'inventory/gray_config', 'inventory/query_rollback_strategy', 'low_inventory_alarm', 'query_inventory_log']);
});

// ════════ independence: a session file, no browser ════════

function sessionFile(body) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-inventory-'));
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body), { mode: 0o600 });
    return f;
}
const GOOD = { session: { cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' } };

test('stock-settings, stock-log and warehouses run over HTTP on a session file and never touch the browser: the itemark ones unsigned (their XYS x3 is the page\'s), the warehouse one signed locally', async () => {
    const chrome = await fakeChrome();
    try {
        const file = sessionFile(GOOD);
        const sent = [];
        const notes = [];
        const handler = platform({ logs: { [`${SKU}|${WH}|DEFAULT`]: history() } });
        const ctx = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note: (m) => notes.push(m), httpSend: async (r) => {
            const u = new URL(r.url);
            const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, body: r.body ? JSON.parse(r.body) : null };
            sent.push({ ...entry, headers: r.headers });
            return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
        } };
        const base = { transport: 'http', 'session-file': file };
        const settings = await settingsCmd.run(base, ctx);
        assert.equal(settings.result.lowInventoryAlarm.available, true);
        const log = await logCmd.run({ ...base, sku: SKU }, ctx);
        assert.equal(log.result.total, 4);
        const wh = await warehousesCmd.run(base, ctx);
        assert.equal(wh.result.total, 0);
        const itemark = sent.filter((r) => !r.path.startsWith('logistics/'));
        assert.ok(itemark.length >= 6);
        for (const r of itemark) assert.equal(r.headers['x-s'], undefined, `${r.path}: an XYS app is sent unsigned over HTTP (reads accept it)`);
        assert.ok(notes.some((n) => /UNSIGNED/.test(n)), 'and it says so');
        const w = sent.find((r) => r.path.startsWith('logistics/'));
        assert.ok(w.headers['x-s'] && w.headers['x-s-common'], 'the warehouse app is md5: signed by this process');
        assert.equal(decodeXsCommon(w.headers['x-s-common']).x3, 'fulfillmentlogisticsark');
        assert.ok(sent.every((r) => r.headers.cookie.includes('a1=A1VALUE0123456789abc')), 'the session file\'s cookie went out');
        assert.equal(chrome.count(), 0, 'the debugging port was not touched');
        // a session file that cannot be used is an error — the browser is not asked instead
        for (const cmd of [() => settingsCmd.run({ transport: 'http', 'session-file': path.join(os.tmpdir(), 'xhs-no-such-session.json') }, ctx), () => logCmd.run({ transport: 'http', sku: SKU, 'session-file': sessionFile('not json') }, ctx), () => warehousesCmd.run({ transport: 'http', 'session-file': sessionFile('') }, ctx)]) {
            await assert.rejects(cmd, (e) => e.code === 'USAGE');
        }
        // a session the platform refuses is a login failure (77), not a reason to use the browser's session
        const refused = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, httpSend: async () => ({ statusCode: 401, headers: {}, body: '' }) };
        for (const run of [() => settingsCmd.run(base, refused), () => logCmd.run({ ...base, sku: SKU }, refused), () => warehousesCmd.run(base, refused)]) {
            await assert.rejects(run, (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
        }
        assert.equal(chrome.count(), 0, 'none of it fell back to the browser');
    } finally { await chrome.close(); }
});

test('through the CLI: a bad request exits 2 without connecting to the browser, and the commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['stock-log'], ['stock-log', '--sku', 'a b'], ['stock-log', '--sku', SKU, '--tab', 'nope'], ['warehouses', '--kind', 'nope']]) {
            const r = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, argv.join(' '));
            assert.match(r.stderr, /\[USAGE\]/);
        }
        assert.equal(chrome.count(), 0);
        const help = await cli(['--help'], {});
        assert.match(help.stdout, /stock-settings +库存设置/);
        assert.match(help.stdout, /stock-log +库存变更记录/);
        assert.match(help.stdout, /warehouses +仓库管理/);
    } finally { await chrome.close(); }
});
