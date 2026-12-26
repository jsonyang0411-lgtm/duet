// 库存管理 (普通 / 渠道 / 活动库存) against a simulated platform that copies what the real one does — including the awkward parts
// (docs/VALIDATION.md §二十四): a sort direction it does not know is dropped without a word, sorted paging repeats rows, the total
// of the common tab is one more than its rows, buyable -1 is a server error, a stockType other than 1 / 3 is ignored, deep searches are refused.
// What is asserted is what the command sends (method, path, body bytes) and what it returns or refuses.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    ACTIVITY_TYPES, SEARCH_DEPTH_MAX, SORT_FIELD, STOCK_PAGE_MAX, STOCK_PATHS, assertStockRows, checkStockRows, skuStock, stockFilters, stockListBody, stockRow, warehouseBody, warehouseList,
} from '../src/ark/stock.mjs';
import * as stockCmd from '../src/commands/stock.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });
const SELLER = 'SELLER-ID-0123456789';

// ── fixtures ──

const sku = (n, over = {}) => ({
    skuId: `d0d0d0d0d0d0d0d0d0d0d0${String(n).padStart(2, '0')}`, itemId: `c0ffee00c0ffee00c0ffee${String(Math.ceil(n / 2)).padStart(2, '0')}`, itemName: `Item ${Math.ceil(n / 2)} Alpha`, skuName: `Item ${Math.ceil(n / 2)} Alpha / v${n}`, variantName: `v${n}`,
    barcode: `69000000${String(n).padStart(4, '0')}`, erpCode: `ERP-${n}`, scskuCode: `SC-${n}`, buyable: true, available: true, freeze: false, itemFreeze: false, deleted: false, isChannel: false, unionType: 0,
    stockType: 1, stockHavingType: 1, enableMultiWarehouse: false, stepPresaleDeliveryType: 0, whcode: 'CPartner', whcodes: [],
    baseStockInfos: [{ whcode: 'CPartner', whcodeCN: '默认仓', stock: 100 - n, reservedStock: 0, init: true }],
    // fields the command must not return by default
    sellerId: SELLER, images: [{ link: 'u' }], attributes: [{ attributeName: 'a' }], basePriceInfo: { price: 12.9 }, logisticsInfo: { planId: 'p' }, brandId: 7,
    ...over,
});
const rows = (n, mk = (i) => ({})) => Array.from({ length: n }, (_, i) => sku(i + 1, mk(i + 1)));
const sum = (s) => s.baseStockInfos.reduce((a, b) => a + b.stock, 0);

// ── the simulated platform ──

/**
 * product/stock/search_sku as the real one answers it. Switches: phantom (total one above the rows), ignoreSort (drops asc/desc too),
 * ignoreBuyable, unstableTies (the order of tied stocks changes from page to page), noTotal, noSkus.
 */
function stockPlatform({ data = rows(5), channel = [], phantom = true, ignoreSort = false, ignoreBuyable = false, unstableTies = false, noTotal = false, noSkus = false, warehouses = [] } = {}) {
    let call = 0;
    return (rec) => {
        // --low reads the alarm setting the way the page does: an account with the alarm off (the checked account's state)
        if (rec.method === 'GET' && rec.path === 'inventory/gray_config') return { code: 0, success: true, msg: '', data: { config_gray_map: { LOW_INVENTORY_ALARM_READ_GRAY: true } } };
        if (rec.method === 'GET' && rec.path === 'low_inventory_alarm') return { code: 0, success: true, msg: '', data: { low_inventory_alarm: { low_inventory_alarm_enable: false, low_inventory_alarm_threshold: 0 } } };
        if (rec.path === 'product/query_warehouse') return { code: 0, success: true, msg: '', data: { success: true, code: 0, data: warehouses, count: warehouses.length } };
        if (rec.path !== 'product/stock/search_sku') throw new Error(`unexpected request ${rec.method} ${rec.path}`);
        call += 1;
        const b = rec.body;
        const flt = b.searchFilter ?? {};
        if (b.pageNo * b.pageSize > 10000) return { code: 500, success: false, msg: '限制搜索：检索深度不能超过10000条数据！请通过筛选/排序条件提前进行过滤。', data: null };
        if ('buyable' in flt && typeof flt.buyable !== 'boolean') return { code: -1, success: false, msg: 'parse: put -1 to field buyable, err: type assertion to bool', data: null };
        if (b.searchOrder && b.searchOrder.sortField !== 'sku_stock_qty') return { code: -1, success: false, msg: '[服务端处理失败，请检查RPC服务端侧的异常堆栈]', data: null };
        let list = (flt.onlyActivitySkus ? [] : flt.isChannel ? channel : data).slice();
        if (flt.lowInventory === true || flt.outOfInventory === true) list = list.filter((s) => sum(s) <= 0);
        if (typeof flt.buyable === 'boolean' && !ignoreBuyable) list = list.filter((s) => s.buyable === flt.buyable);
        if (typeof flt.unionType === 'number') list = list.filter((s) => s.unionType === flt.unionType);
        if (Array.isArray(flt.whcodes)) list = list.filter((s) => s.baseStockInfos.some((w) => flt.whcodes.includes(w.whcode)));
        if (typeof flt.enableMultiWarehouse === 'boolean') list = list.filter((s) => s.enableMultiWarehouse === flt.enableMultiWarehouse);
        if (flt.stockType === 1 || flt.stockType === 3) list = list.filter((s) => s.stockType === flt.stockType);      // any other value: ignored, like the real one
        if (flt.keyword) list = list.filter((s) => s.itemName.toLowerCase().includes(flt.keyword.toLowerCase()));
        if (flt.keywords) { const codes = flt.keywords.split(/[，,]/); list = list.filter((s) => codes.some((c) => [s.skuId, s.itemId, s.barcode].includes(c))); }
        const dir = b.searchOrder?.order;
        if (!ignoreSort && (dir === 'asc' || dir === 'desc')) {                                                       // 'ascend' / 'descend' / 'ASC' are dropped
            list.sort((x, y) => (dir === 'asc' ? sum(x) - sum(y) : sum(y) - sum(x)));
            if (unstableTies) list = list.map((s, i) => ({ s, k: (i * 7 + call * 3) % 5 })).sort((x, y) => sum(x.s) - sum(y.s) || x.k - y.k).map((x) => x.s);
        }
        const start = (b.pageNo - 1) * b.pageSize;
        const out = { skus: list.slice(start, start + b.pageSize), skuIds: [], response: { success: true, code: 0 } };
        if (noSkus) delete out.skus;
        if (!noTotal) out.total = list.length + (phantom && list.length > 0 ? 1 : 0);
        return { code: 200, success: true, msg: 'ok', data: out };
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
                const rec = { method: r.method, path: u.pathname.replace('/api/edith/', ''), rawBody: r.body ?? null, body: r.body ? JSON.parse(r.body) : null, headers: r.headers };
                seen.push(rec);
                return { statusCode: 200, headers: {}, body: JSON.stringify(handler(rec)) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const run = (opts, platform) => { const h = harness(stockPlatform(platform)); return stockCmd.run(opts, h.ctx).then((out) => ({ out, h })); };

// ════════ the request is what the page sends ════════

test('the default bodies are byte-identical to what the three tabs of the page send', () => {
    const body = (o, p = { page: 1, pageSize: 20 }) => JSON.stringify(stockListBody(stockFilters(o), p));
    assert.equal(body({}), '{"searchFilter":{"isChannel":false,"lowInventory":false},"searchSkuDetailOption":{"withSkuDetail":true,"withItemInfo":true},"pageNo":1,"pageSize":20}');
    assert.equal(body({ tab: 'channel' }), '{"searchFilter":{"isChannel":true,"lowInventory":false},"searchSkuDetailOption":{"withSkuDetail":true,"withItemInfo":true},"pageNo":1,"pageSize":20}');
    assert.equal(body({ tab: 'activity' }), '{"searchFilter":{"onlyActivitySkus":true},"searchSkuDetailOption":{"withActivityInfo":true,"withSkuDetail":true,"withItemInfo":true},"pageNo":1,"pageSize":20}');
    assert.equal(JSON.stringify(warehouseBody()), '{"pageNo":1,"pageSize":1000}');
    assert.deepEqual(STOCK_PATHS, { list: 'edith:/product/stock/search_sku', warehouses: 'edith:/product/query_warehouse' });
});

test('filters go out in the page\'s key order and spelling; the sort goes first; the field names are the platform\'s', () => {
    const f = stockFilters({ 'out-of-stock': true, 'on-shelf': 'false', 'union-type': 'single', warehouse: 'CPartner', 'stock-way': 'normal', keyword: 'Alpha', code: ['a1', 'b2'], sort: 'stock:asc' });
    assert.equal(JSON.stringify(stockListBody(f, { page: 2, pageSize: 50 })),
        '{"searchOrder":{"sortField":"sku_stock_qty","order":"asc"},"searchFilter":{"isChannel":false,"whcodes":["CPartner"],"enableMultiWarehouse":false,"enableStepPresaleDelivery":false,"keyword":"Alpha","keywords":"a1，b2","buyable":false,"unionType":0,"lowInventory":false,"outOfInventory":true},"searchSkuDetailOption":{"withSkuDetail":true,"withItemInfo":true},"pageNo":2,"pageSize":50}');
    const ch = stockFilters({ tab: 'channel', low: true, 'stock-mode': 'independent', 'stock-way': 'multi' });
    assert.equal(JSON.stringify(stockListBody(ch, { page: 1, pageSize: 20 }).searchFilter), '{"isChannel":true,"enableMultiWarehouse":true,"lowInventory":true,"stockType":3}');
    const step = stockFilters({ 'stock-way': 'step' });
    assert.equal(JSON.stringify(stockListBody(step, { page: 1, pageSize: 20 }).searchFilter), '{"isChannel":false,"enableStepPresaleDelivery":true,"lowInventory":false}');
    const act = stockFilters({ tab: 'activity', keyword: 'k', code: 'c1', 'activity-status': 'running', 'activity-type': '2', 'activity-keyword': 'ak' });
    assert.equal(JSON.stringify(stockListBody(act, { page: 1, pageSize: 20 }).searchFilter), '{"onlyActivitySkus":true,"keyword":"k","keywords":"c1","activityStatus":1,"activityType":2,"activityKeyword":"ak"}');
    // never the value the platform answers with a server error, or the ones it drops in silence
    for (const o of [{}, { 'on-shelf': 'true' }, { 'stock-mode': 'shared', tab: 'channel' }, { sort: 'stock:desc' }, { low: true }]) {
        const text = JSON.stringify(stockListBody(stockFilters(o), { page: 1, pageSize: 20 }));
        assert.equal(text.includes('-1'), false, text);
        assert.equal(/ascend|descend|"ASC"|"DESC"/.test(text), false, text);
    }
});

test('filter values the platform would ignore or reject are refused before anything is sent', () => {
    const usage = (o, re) => assert.throws(() => stockFilters(o), (e) => e.code === 'USAGE' && re.test(e.message), JSON.stringify(o));
    usage({ tab: 'nope' }, /--tab/);
    usage({ 'on-shelf': 'all' }, /--on-shelf takes true or false/);
    usage({ 'on-shelf': '-1' }, /--on-shelf/);
    usage({ 'on-shelf': '1' }, /--on-shelf/);
    usage({ 'union-type': '2' }, /--union-type/);
    usage({ tab: 'channel', 'stock-mode': '2' }, /--stock-mode takes shared or independent/);
    usage({ tab: 'channel', 'stock-mode': 'both' }, /--stock-mode/);
    for (const bad of ['stock', 'stock:ascend', 'stock:descend', 'stock:ASC', 'price:asc', 'asc', 'stock:']) usage({ sort: bad }, /--sort takes stock:asc or stock:desc/);
    usage({ 'stock-way': 'all' }, /--stock-way/);
    usage({ warehouse: '../x' }, /--warehouse/);
    usage({ warehouse: '' }, /--warehouse/);
    usage({ keyword: '' }, /--keyword/);
    usage({ keyword: 'x'.repeat(61) }, /--keyword/);
    usage({ code: [] }, /--code/);
    usage({ code: ['a b'] }, /--code/);
    usage({ code: Array.from({ length: 51 }, (_, i) => `c${i}`) }, /--code takes 1 to 50/);
    usage({ low: true, 'out-of-stock': true }, /not both/);
    usage({ tab: 'activity', 'activity-type': '0' }, /--activity-type/);
    usage({ tab: 'activity', 'activity-type': '6' }, /--activity-type/);
    usage({ tab: 'activity', 'activity-status': 'ended' }, /--activity-status/);
    // the options of another tab
    for (const k of ['low', 'out-of-stock']) usage({ tab: 'activity', [k]: true }, /common and channel tabs/);
    for (const [k, v] of [['on-shelf', 'true'], ['union-type', 'single'], ['warehouse', 'CPartner'], ['stock-way', 'normal'], ['sort', 'stock:asc']]) usage({ tab: 'activity', [k]: v }, /common and channel tabs/);
    for (const [k, v] of [['activity-status', 'running'], ['activity-type', '1'], ['activity-keyword', 'x']]) usage({ [k]: v }, /activity tab/);
    usage({ 'stock-mode': 'shared' }, /channel tab/);
    usage({ tab: 'activity', 'stock-mode': 'shared' }, /channel tab/);
    // accepted spellings
    assert.equal(stockFilters({ 'union-type': 'combo' }).unionType, 1);
    assert.equal(stockFilters({ 'union-type': '0' }).unionType, 0);
    assert.equal(stockFilters({ tab: 'channel', 'stock-mode': '1' }).stockMode, 1);
    assert.deepEqual(stockFilters({ code: ['a,b', 'b，c', 'a'] }).codes, ['a', 'b', 'c'], 'comma and full-width comma split, repeats dropped');
    assert.deepEqual(stockFilters({ sort: 'stock:asc' }).sort, { sortField: SORT_FIELD, order: 'asc' });
    assert.deepEqual(Object.keys(ACTIVITY_TYPES), ['1', '2', '3', '4', '5']);
});

test('a search deeper than the platform allows is refused before it is asked', () => {
    assert.doesNotThrow(() => stockListBody(stockFilters({}), { page: 5, pageSize: 2000 }));
    assert.throws(() => stockListBody(stockFilters({}), { page: 6, pageSize: 2000 }), (e) => e.code === 'USAGE' && /10000/.test(e.message));
    assert.throws(() => stockListBody(stockFilters({}), { page: 0, pageSize: 20 }), (e) => e.code === 'USAGE');
    assert.equal(SEARCH_DEPTH_MAX, 10000);
    assert.equal(STOCK_PAGE_MAX, 2000);
});

// ════════ rows ════════

test('a row must name itself and carry numeric per-warehouse stock; the activity tab\'s rows (never seen) need only an id', () => {
    assert.deepEqual(assertStockRows(rows(2), 'common').length, 2);
    for (const bad of [null, 'x', {}, { skuId: '' }, { skuId: 5 }]) assert.throws(() => assertStockRows([sku(1), bad], 'common'), (e) => e.code === 'SCHEMA_MISMATCH' && /row 2/.test(e.message), JSON.stringify(bad));
    for (const broken of [{ baseStockInfos: undefined }, { baseStockInfos: null }, { baseStockInfos: 'x' }, { baseStockInfos: [{ whcode: 'W' }] }, { baseStockInfos: [{ whcode: 'W', stock: '5' }] }, { baseStockInfos: [{ whcode: 'W', stock: null }] }, { baseStockInfos: [{ stock: 5 }] }, { baseStockInfos: [null] }]) {
        assert.throws(() => assertStockRows([sku(1, broken)], 'channel'), (e) => e.code === 'SCHEMA_MISMATCH' && /no per-warehouse stock/.test(e.message), JSON.stringify(broken));
    }
    assert.doesNotThrow(() => assertStockRows([{ skuId: 'a' }], 'activity'));
    assert.deepEqual(assertStockRows([], 'common'), []);
    assert.equal(skuStock(sku(3, { baseStockInfos: [{ whcode: 'A', stock: 4 }, { whcode: 'B', stock: 6 }] })), 10);
});

test('stockRow keeps the SKU, its state and its stock per warehouse — and none of the account\'s ids, images, attributes or prices', () => {
    const r = stockRow(sku(3, { activityInfos: [{ activityId: 'x' }] }));
    assert.equal(r.skuId, 'd0d0d0d0d0d0d0d0d0d0d003');
    assert.deepEqual(r.baseStockInfos, [{ whcode: 'CPartner', whcodeCN: '默认仓', stock: 97, reservedStock: 0, init: true }]);
    assert.deepEqual(r.activityInfos, [{ activityId: 'x' }]);
    const text = JSON.stringify(r);
    for (const secret of [SELLER, 'images', 'attributes', 'basePriceInfo', 'logisticsInfo', 'brandId']) assert.equal(text.includes(secret), false, secret);
    assert.equal('activityInfos' in stockRow(sku(3)), false);
    assert.deepEqual(stockRow({ skuId: 'a' }), { skuId: 'a', baseStockInfos: [] });
});

// ════════ the filter report ════════

const verdicts = (entries) => entries.map((e) => [e.filter, e.verdict, e.rows_checked, e.rows_unverifiable]);

test('checkStockRows: filters the platform applies are held to every row; a row that breaks one means the filter was not applied', () => {
    const f = stockFilters({ 'on-shelf': 'true', 'union-type': 'single', warehouse: 'CPartner', 'stock-way': 'normal' });
    const ok = checkStockRows(rows(3), f);
    assert.deepEqual(verdicts(ok), [['tab', 'verified', 3, 0], ['on shelf', 'verified', 3, 0], ['union type', 'verified', 3, 0], ['warehouse', 'verified', 3, 0], ['stock way', 'partial', 3, 0]]);
    assert.ok(ok.filter((e) => e.filter !== 'stock way').every((e) => e.strength === 'exact' && e.unverifiable.length === 0));
    const wrong = (over, o, re) => assert.throws(() => checkStockRows([sku(1), sku(2, over)], stockFilters(o)), (e) => e.code === 'SCHEMA_MISMATCH' && re.test(e.message), JSON.stringify(over));
    wrong({ buyable: false }, { 'on-shelf': 'true' }, /--on-shelf true/);
    wrong({ buyable: true }, { 'on-shelf': 'false' }, /--on-shelf false/);
    wrong({ unionType: 1 }, { 'union-type': 'single' }, /--union-type 0/);
    wrong({ baseStockInfos: [{ whcode: 'Other', stock: 1 }] }, { warehouse: 'CPartner' }, /--warehouse CPartner/);
    wrong({ enableMultiWarehouse: true }, { 'stock-way': 'normal' }, /--stock-way normal/);
    wrong({ enableMultiWarehouse: false }, { 'stock-way': 'multi' }, /--stock-way multi/);
    wrong({ isChannel: true }, {}, /the common tab/);
    wrong({ isChannel: false }, { tab: 'channel' }, /the channel tab/);
    // a channel row of the wrong stock mode (the other rows are channel rows too, so the tab check passes)
    assert.throws(() => checkStockRows([sku(1, { isChannel: true, stockType: 3 }), sku(2, { isChannel: true, stockType: 1 })], stockFilters({ tab: 'channel', 'stock-mode': 'independent' })), (e) => e.code === 'SCHEMA_MISMATCH' && /--stock-mode 3/.test(e.message));
    const modeOk = checkStockRows([sku(1, { isChannel: true, stockType: 3 })], stockFilters({ tab: 'channel', 'stock-mode': 'independent' }));
    assert.deepEqual(verdicts(modeOk), [['tab', 'verified', 1, 0], ['stock mode', 'verified', 1, 0]]);
    wrong({ baseStockInfos: [{ whcode: 'CPartner', stock: 4 }] }, { 'out-of-stock': true }, /--out-of-stock/);
});

test('checkStockRows: out-of-stock is stock 0 or less, summed over the warehouses', () => {
    const f = stockFilters({ 'out-of-stock': true });
    const zero = [sku(1, { baseStockInfos: [{ whcode: 'A', stock: 0 }, { whcode: 'B', stock: 0 }] }), sku(2, { baseStockInfos: [{ whcode: 'A', stock: 0 }] })];
    assert.deepEqual(verdicts(checkStockRows(zero, f)).find((v) => v[0] === 'out of stock'), ['out of stock', 'verified', 2, 0]);
    assert.throws(() => checkStockRows([sku(1, { baseStockInfos: [{ whcode: 'A', stock: 0 }, { whcode: 'B', stock: 1 }] })], f), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('checkStockRows: stock way "normal" sends two conditions and the rows check one — partial, the other listed; "multi" sends one and can be verified', () => {
    const normal = checkStockRows(rows(3), stockFilters({ 'stock-way': 'normal' })).find((e) => e.filter === 'stock way');
    assert.deepEqual([normal.verdict, normal.strength, normal.rows_checked, normal.rows_unverifiable], ['partial', 'partial', 3, 0]);
    assert.deepEqual(normal.unverifiable.map((u) => [u.reason, u.rows]), [['no_row_check', 3]]);
    assert.match(normal.unverifiable[0].detail, /enableStepPresaleDelivery false/);
    assert.match(normal.unverifiable[0].detail, /stepPresaleDeliveryType/);
    assert.equal(normal.rule, 'enableMultiWarehouse is false', 'the rule names only what the rows are held to');
    const multi = checkStockRows(rows(3, () => ({ enableMultiWarehouse: true })), stockFilters({ 'stock-way': 'multi' })).find((e) => e.filter === 'stock way');
    assert.deepEqual([multi.verdict, multi.strength, multi.unverifiable], ['verified', 'exact', []]);
    // an empty answer checks nothing, and both reasons are said
    const none = checkStockRows([], stockFilters({ 'stock-way': 'normal' })).find((e) => e.filter === 'stock way');
    assert.deepEqual([none.verdict, none.unverifiable.map((u) => u.reason).sort()], ['unverified', ['no_row_check', 'no_rows']]);
    // the half that is checked is still an error when a row breaks it
    assert.throws(() => checkStockRows([sku(1, { enableMultiWarehouse: true })], stockFilters({ 'stock-way': 'normal' })), (e) => e.code === 'SCHEMA_MISMATCH' && /--stock-way normal/.test(e.message));
});

test('a SKU with no per-warehouse stock records has NO KNOWN stock — never 0: not out of stock, not in a sort order', () => {
    const empty = sku(9, { baseStockInfos: [] });
    assert.equal(skuStock(empty), null);
    assert.equal(skuStock(sku(3, { baseStockInfos: [{ whcode: 'A', stock: 0 }] })), 0, 'a recorded 0 is 0');
    assert.equal(skuStock({ baseStockInfos: undefined }), null);
    assert.doesNotThrow(() => assertStockRows([empty], 'common'), 'present-empty is a row, not a changed answer');
    const zero = sku(1, { baseStockInfos: [{ whcode: 'A', stock: 0 }] });
    // out of stock: the empty row is unverifiable, never counted as checked
    const oos = checkStockRows([zero, empty], stockFilters({ 'out-of-stock': true })).find((e) => e.filter === 'out of stock');
    assert.deepEqual([oos.verdict, oos.rows_checked, oos.rows_unverifiable, oos.unverifiable.map((u) => u.reason)], ['partial', 1, 1, ['no_stock_info']]);
    assert.match(oos.unverifiable[0].detail, /not 0/);
    const only = checkStockRows([empty], stockFilters({ 'out-of-stock': true })).find((e) => e.filter === 'out of stock');
    assert.deepEqual([only.verdict, only.rows_checked, only.rows_unverifiable], ['unverified', 0, 1], 'nothing was verified');
    // sort: the unknown row is skipped and reported, the known rows are still held to the order
    const at = (n, stock) => sku(n, { baseStockInfos: [{ whcode: 'W', stock }] });
    const sorted = checkStockRows([at(1, 1), empty, at(3, 5)], stockFilters({ sort: 'stock:asc' })).find((e) => e.filter === 'sort');
    assert.deepEqual([sorted.verdict, sorted.rows_checked, sorted.rows_unverifiable], ['partial', 2, 1]);
    assert.throws(() => checkStockRows([at(1, 5), empty, at(3, 1)], stockFilters({ sort: 'stock:asc' })), (e) => e.code === 'SCHEMA_MISMATCH' && /did not sort as asked/.test(e.message), 'an unknown row between two out-of-order ones hides nothing');
    const lone = checkStockRows([at(1, 4), empty], stockFilters({ sort: 'stock:asc' })).find((e) => e.filter === 'sort');
    assert.deepEqual([lone.verdict, lone.unverifiable.map((u) => u.reason).sort()], ['unverified', ['no_stock_info', 'too_few_rows']]);
    // the warehouse filter still refuses a row that has no warehouse at all
    assert.throws(() => checkStockRows([empty], stockFilters({ warehouse: 'CPartner' })), (e) => e.code === 'SCHEMA_MISMATCH' && /--warehouse CPartner/.test(e.message));
});

test('checkStockRows: what cannot be judged from the rows is reported, with the reason — never listed as checked', () => {
    // low stock: the rule depends on the account's alarm setting, which is not read
    const low = checkStockRows(rows(2), stockFilters({ low: true })).find((e) => e.filter === 'low stock');
    assert.deepEqual([low.verdict, low.rows_checked, low.unverifiable.map((u) => u.reason)], ['unverified', 0, ['no_row_check']]);
    assert.match(low.unverifiable[0].detail, /alarm threshold/);
    // step-presale: no such row was ever seen
    const step = checkStockRows(rows(2), stockFilters({ 'stock-way': 'step' })).find((e) => e.filter === 'stock way');
    assert.deepEqual([step.verdict, step.unverifiable[0].reason], ['unverified', 'no_row_check']);
    // the activity tab: nothing about its rows is known
    const act = checkStockRows([], stockFilters({ tab: 'activity', 'activity-type': '2', keyword: 'k' }));
    assert.deepEqual(act.map((e) => [e.filter, e.verdict, e.unverifiable.map((u) => u.reason)]), [
        ['activity tab (onlyActivitySkus)', 'unverified', ['no_row_check', 'no_rows']], ['keyword', 'unverified', ['no_row_check', 'no_rows']], ['activity type', 'unverified', ['no_row_check', 'no_rows']]]);
    // an empty answer checks nothing
    const empty = checkStockRows([], stockFilters({ 'on-shelf': 'false', sort: 'stock:asc', keyword: 'k', code: 'c' }));
    assert.ok(empty.length >= 5 && empty.every((e) => e.verdict === 'unverified' && e.rows_checked === 0 && e.unverifiable.some((u) => u.reason === 'no_rows')), JSON.stringify(verdicts(empty)));
    // no filter but the tab
    assert.deepEqual(checkStockRows(rows(2), stockFilters({})).map((e) => e.filter), ['tab']);
});

test('checkStockRows: a keyword or code matched on a field the row does not carry is not "checked" — it is reported', () => {
    const kw = checkStockRows([sku(1), sku(2, { itemName: 'Other', skuName: 'Other', variantName: 'Other' }), sku(3, { itemName: undefined, skuName: undefined, variantName: undefined })], stockFilters({ keyword: 'alpha' })).find((e) => e.filter === 'keyword');
    assert.deepEqual([kw.verdict, kw.rows_checked, kw.rows_unverifiable], ['partial', 1, 2], 'case-insensitive; one row matches');
    assert.deepEqual(kw.unverifiable.map((u) => u.reason).sort(), ['field_missing', 'matched_on_unseen_field']);
    const code = checkStockRows([sku(1), sku(2)], stockFilters({ code: ['69000000 0001'.replace(' ', ''), 'ERP-2'] })).find((e) => e.filter === 'code');
    assert.deepEqual([code.verdict, code.rows_checked], ['verified', 2], 'a barcode and an erp code both match');
    const none = checkStockRows([sku(1)], stockFilters({ code: 'nothing-like-it' })).find((e) => e.filter === 'code');
    assert.deepEqual([none.verdict, none.rows_unverifiable, none.unverifiable[0].reason], ['unverified', 1, 'matched_on_unseen_field']);
});

test('checkStockRows: the sort is verified on the rows — a platform that dropped it is an error', () => {
    const asc = checkStockRows(rows(4).sort((a, b) => sum(a) - sum(b)), stockFilters({ sort: 'stock:asc' })).find((e) => e.filter === 'sort');
    assert.deepEqual([asc.verdict, asc.rows_checked], ['verified', 4]);
    const desc = checkStockRows(rows(4).sort((a, b) => sum(b) - sum(a)), stockFilters({ sort: 'stock:desc' })).find((e) => e.filter === 'sort');
    assert.equal(desc.verdict, 'verified');
    const ties = [sku(1, { baseStockInfos: [{ whcode: 'W', stock: 5 }] }), sku(2, { baseStockInfos: [{ whcode: 'W', stock: 5 }] })];
    assert.equal(checkStockRows(ties, stockFilters({ sort: 'stock:asc' })).find((e) => e.filter === 'sort').verdict, 'verified', 'ties are in order');
    assert.throws(() => checkStockRows(rows(4).sort((a, b) => sum(b) - sum(a)), stockFilters({ sort: 'stock:asc' })), (e) => e.code === 'SCHEMA_MISMATCH' && /did not sort as asked/.test(e.message));
    assert.throws(() => checkStockRows(rows(4).sort((a, b) => sum(a) - sum(b)), stockFilters({ sort: 'stock:desc' })), (e) => e.code === 'SCHEMA_MISMATCH');
    const one = checkStockRows([sku(1)], stockFilters({ sort: 'stock:asc' })).find((e) => e.filter === 'sort');
    assert.deepEqual([one.verdict, one.unverifiable.map((u) => u.reason)], ['unverified', ['too_few_rows']]);
});

test('warehouseList: the inner list and its count are required; a count that disagrees with the list is not complete', () => {
    assert.deepEqual(warehouseList({ success: true, code: 0, data: [], count: 0 }), { warehouses: [], count: 0, complete: true });
    assert.deepEqual(warehouseList({ success: true, code: 0, data: [{ code: 'W1', name: 'n' }], count: 1 }).warehouses, [{ code: 'W1', name: 'n' }]);
    assert.equal(warehouseList({ success: true, code: 0, data: [{}], count: 4 }).complete, false);
    for (const bad of [null, undefined, [], {}, { success: false, data: [], count: 0 }, { success: true, count: 0 }, { success: true, data: [] }, { success: true, data: {}, count: 0 }, { success: true, data: [], count: '0' }]) {
        assert.throws(() => warehouseList(bad), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    }
});

// ════════ the command ════════

test('stock: the default read sends the page\'s request, whitelists the rows and reports what it checked', async () => {
    const { out, h } = await run({ 'page-size': '20' });
    assert.equal(h.seen.length, 1);
    assert.equal(h.seen[0].method, 'POST');
    assert.equal(h.seen[0].path, 'product/stock/search_sku');
    assert.equal(h.seen[0].rawBody, '{"searchFilter":{"isChannel":false,"lowInventory":false},"searchSkuDetailOption":{"withSkuDetail":true,"withItemInfo":true},"pageNo":1,"pageSize":20}');
    assert.equal(out.result.tab, 'common');
    assert.deepEqual(out.result.skus.map((s) => s.skuId), rows(5).map((s) => s.skuId));
    assert.deepEqual(out.result.skus[0].baseStockInfos, [{ whcode: 'CPartner', whcodeCN: '默认仓', stock: 99, reservedStock: 0, init: true }]);
    const text = JSON.stringify(out.result);
    for (const secret of [SELLER, 'images', 'attributes', 'basePriceInfo']) assert.equal(text.includes(secret), false, secret);
    assert.deepEqual(verdicts(out.result.filtersChecked), [['tab', 'verified', 5, 0]]);
    assert.equal(out.sensitive, false);
    assert.match(out.result.units.stock, /件/);
});

test('stock: the platform\'s total is one more than its rows — reported as it is (not complete), rows all returned', async () => {
    const { out } = await run({}, { data: rows(5), phantom: true });
    assert.deepEqual([out.result.total, out.result.read, out.result.complete], [6, 5, false]);
    assert.ok(out.result.problems.length > 0, 'the problem is said, not swallowed');
    assert.equal(out.result.skus.length, 5);
    const exact = await run({}, { data: rows(5), phantom: false });
    assert.deepEqual([exact.out.result.total, exact.out.result.read, exact.out.result.complete], [5, 5, true]);
});

test('stock: paging reads every page with the reported total; the tabs and filters go out as the page sends them', async () => {
    const { out, h } = await run({ 'page-size': '2', all: true }, { data: rows(5), phantom: false });
    assert.deepEqual([out.result.total, out.result.read, out.result.pages, out.result.complete, out.result.stop], [5, 5, 3, true, 'total-reached']);
    assert.deepEqual(h.seen.map((r) => r.body.pageNo), [1, 2, 3]);
    const ch = await run({ tab: 'channel' }, { data: rows(3), channel: rows(2, () => ({ isChannel: true })), phantom: false });
    assert.equal(ch.h.seen[0].body.searchFilter.isChannel, true);
    assert.equal(ch.out.result.skus.length, 2);
    const act = await run({ tab: 'activity' }, { phantom: false });
    assert.equal(act.h.seen[0].rawBody, '{"searchFilter":{"onlyActivitySkus":true},"searchSkuDetailOption":{"withActivityInfo":true,"withSkuDetail":true,"withItemInfo":true},"pageNo":1,"pageSize":100}');
    assert.deepEqual([act.out.result.total, act.out.result.read, act.out.result.complete, act.out.result.skus], [0, 0, true, []], 'an empty activity tab is an empty result');
    assert.ok(act.out.result.filtersChecked.every((e) => e.verdict === 'unverified'));
});

test('stock: filters the platform applies come back as requested; one it ignored is an error, not a smaller list', async () => {
    const data = rows(6, (n) => ({ buyable: n % 3 !== 0, unionType: 0 }));
    const f = await run({ 'on-shelf': 'false' }, { data, phantom: false });
    assert.deepEqual(f.out.result.skus.map((s) => s.buyable), [false, false]);
    assert.deepEqual(verdicts(f.out.result.filtersChecked).find((v) => v[0] === 'on shelf'), ['on shelf', 'verified', 2, 0]);
    await assert.rejects(() => run({ 'on-shelf': 'false' }, { data, ignoreBuyable: true, phantom: false }), (e) => e.code === 'SCHEMA_MISMATCH' && /--on-shelf false/.test(e.message));
    const out = await run({ 'out-of-stock': true }, { data: rows(4, (n) => ({ baseStockInfos: [{ whcode: 'CPartner', stock: n % 2 ? 0 : 5, reservedStock: 0, init: true }] })), phantom: false });
    assert.deepEqual(out.out.result.skus.map((s) => s.baseStockInfos[0].stock), [0, 0]);
});

test('stock --stock-way normal: through the command the verdict is partial — the step condition is not checked on the rows', async () => {
    const { out, h } = await run({ 'stock-way': 'normal' }, { phantom: false });
    assert.equal(h.seen[0].body.searchFilter.enableStepPresaleDelivery, false, 'both conditions are sent, as the page sends them');
    assert.equal(h.seen[0].body.searchFilter.enableMultiWarehouse, false);
    const e = out.result.filtersChecked.find((x) => x.filter === 'stock way');
    assert.deepEqual([e.verdict, e.rows_checked, e.unverifiable.map((u) => u.reason)], ['partial', 5, ['no_row_check']]);
    assert.equal(out.result.skus.length, 5);
});

test('stock --out-of-stock: a SKU whose baseStockInfos is empty is returned as the platform sent it and reported unverified — it is not turned into a zero', async () => {
    const zeroRow = (n) => sku(n, { baseStockInfos: [{ whcode: 'CPartner', whcodeCN: '默认仓', stock: 0, reservedStock: 0, init: true }] });
    const data = [zeroRow(1), zeroRow(2), sku(9, { baseStockInfos: [] })];
    const { out } = await run({ 'out-of-stock': true }, { data, phantom: false });   // the simulation, like a platform that sums an empty list to 0, returns all three
    assert.equal(out.result.skus.length, 3);
    assert.deepEqual(out.result.skus[2].baseStockInfos, []);
    const e = out.result.filtersChecked.find((x) => x.filter === 'out of stock');
    assert.deepEqual([e.verdict, e.rows_checked, e.rows_unverifiable, e.unverifiable[0].reason], ['partial', 2, 1, 'no_stock_info']);
    // a read made only of such rows verifies nothing
    const bare = await run({ 'out-of-stock': true }, { data: [sku(9, { baseStockInfos: [] })], phantom: false });
    assert.equal(bare.out.result.filtersChecked.find((x) => x.filter === 'out of stock').verdict, 'unverified');
    // sorted, the unknown row is skipped and said
    const sortedData = [sku(1, { baseStockInfos: [{ whcode: 'CPartner', stock: 1 }] }), sku(9, { baseStockInfos: [] }), sku(3, { baseStockInfos: [{ whcode: 'CPartner', stock: 5 }] })];
    const s = await run({ sort: 'stock:asc', 'page-size': '10' }, { data: sortedData, phantom: false, ignoreSort: true });
    assert.deepEqual(s.out.result.filtersChecked.find((x) => x.filter === 'sort').unverifiable.map((u) => u.reason), ['no_stock_info']);
});

test('stock --sort: the platform is sent asc / desc only, the order is verified, and a sort it dropped is an error', async () => {
    const data = rows(6).map((s, i) => ({ ...s, baseStockInfos: [{ whcode: 'CPartner', stock: [5, 1, 9, 3, 7, 2][i], reservedStock: 0, init: true }] }));
    const asc = await run({ sort: 'stock:asc', 'page-size': '10' }, { data, phantom: false });
    assert.equal(asc.h.seen[0].body.searchOrder.order, 'asc');
    assert.deepEqual(asc.out.result.skus.map((s) => s.baseStockInfos[0].stock), [1, 2, 3, 5, 7, 9]);
    assert.equal(asc.out.result.filtersChecked.find((e) => e.filter === 'sort').verdict, 'verified');
    const desc = await run({ sort: 'stock:desc', 'page-size': '10' }, { data, phantom: false });
    assert.deepEqual(desc.out.result.skus.map((s) => s.baseStockInfos[0].stock), [9, 7, 5, 3, 2, 1]);
    await assert.rejects(() => run({ sort: 'stock:asc', 'page-size': '10' }, { data, ignoreSort: true, phantom: false }), (e) => e.code === 'SCHEMA_MISMATCH' && /did not sort as asked/.test(e.message));
});

test('stock --sort across pages: tied stocks come back in a different order on each page, rows repeat and go missing — said in problems, not complete', async () => {
    const data = rows(40).map((s, i) => ({ ...s, baseStockInfos: [{ whcode: 'CPartner', stock: i % 3, reservedStock: 0, init: true }] }));   // ties everywhere
    const { out } = await run({ sort: 'stock:asc', 'page-size': '10', all: true }, { data, unstableTies: true, phantom: false });
    assert.equal(out.result.complete, false);
    assert.match(out.result.problems.join(' '), /repeated/);
    const ids = out.result.skus.map((s) => s.skuId);
    assert.ok(new Set(ids).size < 40, 'some SKUs were read twice and so others not at all');
    // the same read as one page is exact
    const one = await run({ sort: 'stock:asc', 'page-size': '100' }, { data, unstableTies: true, phantom: false });
    assert.equal(new Set(one.out.result.skus.map((s) => s.skuId)).size, 40);
});

test('stock: a read that would go deeper than the platform allows is refused before anything is sent; a page of 2000 is fine', async () => {
    for (const opts of [{ 'page-size': '2000', all: true }, { 'page-size': '2000', pages: '6' }, { 'page-size': '500', pages: '21' }, { all: true, 'max-pages': '101' }]) {
        const h = harness(stockPlatform());
        await assert.rejects(() => stockCmd.run(opts, h.ctx), (e) => e.code === 'USAGE' && /10000/.test(e.message), JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const { h } = await run({ 'page-size': '2000', pages: '5' }, { phantom: false });
    assert.equal(h.seen[0].body.pageSize, 2000);
    const plat = stockPlatform();
    assert.equal(plat({ path: 'product/stock/search_sku', body: { searchFilter: {}, pageNo: 6, pageSize: 2000 } }).code, 500, 'the simulation reproduces the refusal');
});

test('stock: usage is checked before anything is sent', async () => {
    for (const opts of [{ tab: 'x' }, { 'on-shelf': 'all' }, { 'stock-mode': '2', tab: 'channel' }, { sort: 'stock:ascend' }, { tab: 'activity', low: true }, { low: true, 'out-of-stock': true }, { 'page-size': '2001' }, { 'stock-mode': 'shared' }, { keyword: '' }]) {
        const h = harness(stockPlatform());
        await assert.rejects(() => stockCmd.run(opts, h.ctx), (e) => e.code === 'USAGE', JSON.stringify(opts));
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

test('stock: a missing total, a missing list, a row without stock, an inner failure — changed answers or the platform\'s own words', async () => {
    await assert.rejects(() => run({}, { noTotal: true }), (e) => e.code === 'SCHEMA_MISMATCH' && /row total/.test(e.message), 'a missing total is not "complete"');
    await assert.rejects(() => run({}, { noSkus: true }), (e) => e.code === 'SCHEMA_MISMATCH' && /"skus" field/.test(e.message));
    await assert.rejects(() => run({}, { data: [sku(1, { baseStockInfos: undefined })] }), (e) => e.code === 'SCHEMA_MISMATCH' && /per-warehouse stock/.test(e.message));
    await assert.rejects(() => run({}, { data: [{ itemId: 'x' }] }), (e) => e.code === 'SCHEMA_MISMATCH' && /no skuId/.test(e.message));
    const failing = harness(() => ({ code: 500, success: false, msg: '限制搜索：检索深度不能超过10000条数据！', data: null }));
    await assert.rejects(() => stockCmd.run({}, failing.ctx), (e) => e.code === 'PLATFORM_ERROR' && /限制搜索/.test(e.message));
    const serverError = harness(() => ({ code: -1, success: false, msg: '[服务端处理失败，请检查RPC服务端侧的异常堆栈]', data: null }));
    await assert.rejects(() => stockCmd.run({}, serverError.ctx), (e) => e.code === 'PLATFORM_ERROR');
});

test('stock --warehouses: the warehouse list is asked with the page\'s body; a count that disagrees is refused', async () => {
    const w = [{ code: 'W1', name: 'North' }];
    const { out, h } = await run({ warehouses: true }, { warehouses: w, phantom: false });
    assert.equal(h.seen[0].path, 'product/query_warehouse');
    assert.equal(h.seen[0].rawBody, '{"pageNo":1,"pageSize":1000}');
    assert.deepEqual([out.result.warehouses, out.result.warehouseCount], [w, 1]);
    assert.equal(h.seen[1].path, 'product/stock/search_sku', 'the list is still read');
    const lying = harness((rec) => (rec.path === 'product/query_warehouse' ? { code: 0, success: true, msg: '', data: { success: true, code: 0, data: [], count: 3 } } : stockPlatform()(rec)));
    await assert.rejects(() => stockCmd.run({ warehouses: true }, lying.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /3 warehouses/.test(e.message));
    const inner = harness(() => ({ code: 0, success: true, msg: '', data: { success: false, code: 5, msg: '仓库服务异常', data: null } }));
    await assert.rejects(() => stockCmd.run({ warehouses: true }, inner.ctx), (e) => e.code === 'PLATFORM_ERROR' && /仓库服务异常/.test(e.message));
});

test('stock --raw returns the row whole, flags it sensitive (the seller id), and warns', async () => {
    const h = harness(stockPlatform({ phantom: false }));
    const out = await stockCmd.run({ raw: true }, h.ctx);
    assert.equal(out.sensitive, true);
    assert.equal(JSON.stringify(out.result).includes(SELLER), true);
    assert.ok(h.notes.some((n) => /RAW/.test(n)));
});

test('everything stock sends is a registered read POST on the two stock endpoints — never an adjust, clear, export or edit', async () => {
    const h = harness(stockPlatform({ warehouses: [], phantom: false }));
    await stockCmd.run({ warehouses: true, 'page-size': '2', all: true }, h.ctx);
    await stockCmd.run({ tab: 'channel', low: true }, h.ctx);
    await stockCmd.run({ tab: 'activity' }, h.ctx);
    assert.ok(h.seen.length >= 6);
    // the two stock endpoints, and — for --low only — the two GETs that read the alarm setting the way the page does
    const allowed = ['POST product/stock/search_sku', 'POST product/query_warehouse', 'GET inventory/gray_config', 'GET low_inventory_alarm'];
    for (const r of h.seen) {
        assert.ok(allowed.includes(`${r.method} ${r.path}`), `${r.method} ${r.path}`);
        assert.equal(isReadRequest(r.method, `/api/edith/${r.path}`), true, r.path);
    }
    assert.equal(h.seen.filter((r) => r.method === 'GET').length, 2, 'only the --low run read the alarm setting');
    for (const write of ['product/adjust_sku_stock', 'product/batch_clear_sku_stock', 'product/batch_update_stock', 'product/export_stock_details', 'product/export_stock_log', 'inventory/set_rollback_strategy']) {
        assert.equal(isReadRequest('POST', `/api/edith/${write}`), false, `${write} is not a read`);
    }
    // product/search_sku (the item-centric SKU search of the 商品管理 SKU view, also behind the coupon detail) is a different endpoint: it is a registered read since the item-skus command
    // (2026-10-13), but the stock command never sends it — the allowed list above is what stock sends, and every request it sent is on that list.
    assert.equal(h.seen.some((r) => r.path === 'product/search_sku'), false, 'the stock command does not use the item-centric SKU search');
});

// ════════ independence: a session file, no browser ════════

function sessionFile(body) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-stock-'));
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body), { mode: 0o600 });
    return f;
}
const GOOD = { session: { cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' } };

test('stock runs over HTTP on a session file and never touches the browser: sent by this process, itemark unsigned (its XYS x3 is the page\'s), rows read', async () => {
    const chrome = await fakeChrome();
    try {
        const sent = [];
        const notes = [];
        const platform = stockPlatform({ phantom: false });
        const ctx = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note: (m) => notes.push(m), httpSend: async (r) => { const u = new URL(r.url); sent.push({ method: r.method, path: u.pathname, headers: r.headers });
            return { statusCode: 200, headers: {}, body: JSON.stringify(platform({ method: r.method, path: u.pathname.replace('/api/edith/', ''), body: r.body ? JSON.parse(r.body) : null })) }; } };
        const file = sessionFile(GOOD);
        const out = await stockCmd.run({ transport: 'http', 'session-file': file, 'page-size': '20' }, ctx);
        assert.equal(out.result.skus.length, 5);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].path, '/api/edith/product/stock/search_sku');
        assert.equal(sent[0].headers['x-s'], undefined, 'an XYS app is sent unsigned over HTTP (reads accept it)');
        assert.ok(sent[0].headers.cookie.includes('a1=A1VALUE0123456789abc'), 'the session file\'s cookie went out');
        assert.ok(notes.some((n) => /UNSIGNED/.test(n)), 'and it says so');
        assert.equal(chrome.count(), 0, 'the debugging port was not touched');
        // a session file that cannot be used is an error — the browser is not asked instead
        await assert.rejects(() => stockCmd.run({ transport: 'http', 'session-file': path.join(os.tmpdir(), 'xhs-no-such-session.json') }, ctx), (e) => e.code === 'USAGE');
        await assert.rejects(() => stockCmd.run({ transport: 'http', 'session-file': sessionFile('this is not json') }, ctx), (e) => e.code === 'USAGE');
        // a session the platform refuses is a login failure (77), not a reason to use the browser's session
        const refused = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, httpSend: async () => ({ statusCode: 401, headers: {}, body: '' }) };
        await assert.rejects(() => stockCmd.run({ transport: 'http', 'session-file': file }, refused), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
        assert.equal(chrome.count(), 0, 'none of it fell back to the browser');
    } finally { await chrome.close(); }
});

test('through the CLI: a stock request with a bad sort exits 2 without connecting to the browser, and the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        const r = await cli(['stock', '--sort', 'stock:ascend'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(r.code, 2);
        assert.match(r.stderr, /--sort takes stock:asc or stock:desc/);
        assert.equal(chrome.count(), 0);
        const help = await cli(['--help'], {});
        assert.match(help.stdout, /stock +库存管理/);
    } finally { await chrome.close(); }
});
