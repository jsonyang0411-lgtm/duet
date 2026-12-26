// `item-skus` — the 商品管理 list's 规格视图 (POST product/search_sku) — against a simulated platform. Asserted: the page's request body byte for byte (camelCase, key order, the tab
// card types, the filter keys and the 元 → 分 / Beijing day → unix seconds conversions), the strict reading of the answer (a missing list is not an empty one; a row without its
// price or stock is a changed answer), what is printed (the whitelist: never the seller id, the xsec_token, an image link), every row check of filtersChecked including the filter
// the platform did not apply, the paging problems (sorted pages repeat rows) and the --reconcile against get_skus_by_item_ids. Every value here is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    DEFAULT_SORT, RECONCILE_CHUNK, SEARCH_DEPTH_MAX, SKU_PATHS, SKU_TABS, SKU_UNITS, SORT_FIELDS, WITHHELD,
    assertSkuRows, checkSkuRows, compareWithDetail, formatBeijing, parseCategory, parseSort, readSkuPage, readSkusMap, reconcileBody, skuDetailOption, skuFilters, skuListBody, skuRow,
    skuStock, yuanToFen,
} from '../src/ark/item-skus.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/item-skus.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/product-supplement-shapes.json', import.meta.url), 'utf8'));
const LIST = '/api/edith/product/search_sku';
const BY_ITEMS = '/api/edith/product/get_skus_by_item_ids';
const T0 = 1_760_000_000_000;                    // a made-up "now" (ms)
const DAY = 86_400_000;

// ════════ the simulated platform ════════

/** One made-up SKU row with all the keys the real rows have (the fixture's), the id fields and what a test varies set from `i`. */
function sku(i, over = {}) {
    const row = structuredClone(FX.skuRow);
    return Object.assign(row, {
        skuId: `sku-${i}`, itemId: `item-${Math.ceil(i / 2)}`, itemName: `示例商品 ${Math.ceil(i / 2)}`, skuName: `规格 ${i}`, variantName: `款 ${i}`, barcode: `BC-${i}`, erpCode: `ERP-${i}`,
        createTime: T0 - i * 1000, updateTime: T0 - i * 500,
        basePriceInfo: { includeTax: false, originalPrice: 0, price: 10000 + i * 100, priceInfo: { postTax: 10000 + i * 100, preTax: 0, tax: 0, taxRate: 0 }, taxType: 0 },
        baseStockInfos: [{ init: true, reservedStock: 0, stock: i * 3, whcode: 'WH-A', whcodeCN: '仓A' }],
    }, over);
}
const skus = (n) => Array.from({ length: n }, (_, k) => sku(k + 1));

const SORT_VALUE = {
    price: (s) => s.basePriceInfo.price, stock: (s) => s.baseStockInfos.reduce((a, b) => a + b.stock, 0), create_time: (s) => s.createTime, update_time: (s) => s.updateTime,
    sku_sale_qty_30: (s) => s.saleQtyInfo.saleQty30, sku_acc_sale_qty: (s) => s.saleQtyInfo.accSaleQty,
};

/**
 * search_sku and get_skus_by_item_ids as the platform answers them. cfg.rows: the shop's SKUs, newest first; cfg.ignore: filter keys the platform drops without a word;
 * cfg.repeat: a sorted read repeats the row at the end of page 1 at the top of page 2; cfg.detail(skuId) → fields that differ in the detail read; cfg.noDetailFor: item ids the
 * detail read does not carry; cfg.fail: a forced answer for the list.
 */
function platform(cfg = {}) {
    const rows = cfg.rows ?? skus(7);
    const st = { lists: [], details: [] };
    const ignore = new Set(cfg.ignore ?? []);
    const handler = (r) => {
        if (r.pathname === LIST) {
            st.lists.push(r.body);
            if (cfg.fail) return cfg.fail;
            const b = r.body;
            const f = b.searchFilter;
            let out = rows.filter((s) => {
                if (f.cardType === 2 && !s.buyable) return false;
                if (f.cardType === 9 && s.buyable) return false;
                if (f.isChannel !== undefined && s.isChannel !== f.isChannel) return false;
                if (!ignore.has('itemIds') && f.itemIds && !f.itemIds.includes(s.itemId)) return false;
                if (!ignore.has('wholeKeywords') && f.wholeKeywords && !f.wholeKeywords.split(',').some((k) => s.itemName.includes(k) || s.itemId === k)) return false;
                if (!ignore.has('priceFrom') && f.priceFrom !== undefined && s.basePriceInfo.price < f.priceFrom) return false;
                if (!ignore.has('priceTo') && f.priceTo !== undefined && s.basePriceInfo.price > f.priceTo) return false;
                const stock = SORT_VALUE.stock(s);
                if (!ignore.has('stockFrom') && f.stockFrom !== undefined && stock < f.stockFrom) return false;
                if (!ignore.has('stockTo') && f.stockTo !== undefined && stock > f.stockTo) return false;
                if (!ignore.has('lvl2CategoryIds') && f.lvl2CategoryIds && !s.categories.some((c) => c.level === 2 && f.lvl2CategoryIds.includes(c.id))) return false;
                if (!ignore.has('logisticsPlanIds') && f.logisticsPlanIds && !f.logisticsPlanIds.includes(s.logisticsPlanId)) return false;
                if (!ignore.has('createTimeFrom') && f.createTimeFrom !== undefined && s.createTime < f.createTimeFrom * 1000) return false;
                if (!ignore.has('createTimeTo') && f.createTimeTo !== undefined && s.createTime > f.createTimeTo * 1000 + 999) return false;
                if (!ignore.has('isGift') && f.isGift !== undefined && s.isGift !== f.isGift) return false;
                if (!ignore.has('unionType') && f.unionType !== undefined && s.unionType !== f.unionType) return false;
                if (!ignore.has('enableMultiWarehouse') && f.enableMultiWarehouse !== undefined && s.enableMultiWarehouse !== f.enableMultiWarehouse) return false;
                return true;
            });
            const { sortField, order } = b.searchOrder;
            if (!ignore.has('sort') && SORT_VALUE[sortField]) out = [...out].sort((x, y) => (order === 'asc' ? 1 : -1) * (SORT_VALUE[sortField](x) - SORT_VALUE[sortField](y)));
            const from = (b.pageNo - 1) * b.pageSize;
            let page = out.slice(from, from + b.pageSize);
            if (cfg.repeat && b.pageNo === 2 && out.length > b.pageSize) page = [out[b.pageSize - 1], ...page.slice(0, -1)];
            const data = { response: { success: true, code: 200 }, total: out.length, skus: page, skuIds: page.map((s) => s.skuId) };
            return ok(data);
        }
        if (r.pathname === BY_ITEMS) {
            st.details.push(r.body);
            const map = {};
            for (const id of r.body.itemIds) {
                if ((cfg.noDetailFor ?? []).includes(id)) continue;
                map[id] = rows.filter((s) => s.itemId === id).map((s) => {
                    const d = structuredClone(s);
                    Object.assign(d, cfg.detail?.(s.skuId) ?? {});
                    return d;
                });
            }
            return ok({ skusMap: map });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}

async function run(opts = {}, cfg = {}) {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
}
const rejects = async (opts, cfg, check) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    await assert.rejects(() => cmd.run({ ...opts }, h.ctx), check);
    return { h, st: p.st };
};

// ════════ the request the page builds ════════

test('the request: camelCase, in the page\'s key order, with the tab\'s card type (已下架 is 9 in the SKU view, 渠道商品 has none) and the eleven detail flags', () => {
    const f = skuFilters({});
    const b = skuListBody(f, { page: 1, pageSize: 20 });
    assert.equal(JSON.stringify(b), JSON.stringify({
        pageNo: 1, pageSize: 20, searchOrder: { sortField: 'create_time', order: 'desc' }, searchFilter: { cardType: 1, isChannel: false },
        searchSkuDetailOption: {
            withSkuDetail: true, withSaleSkuDetail: true, withStockInfo: true, withPriceInfo: true, withBrandInfo: true, withLogisticsInfo: true, withCustomInfo: true,
            withOrigSkuInfo: false, withCargoInfo: true, withDepositPreSaleInfo: true, withItemLockInfo: true,
        },
    }));
    assert.deepEqual(DEFAULT_SORT, { sortField: 'create_time', order: 'desc' });
    assert.deepEqual(Object.keys(SKU_TABS), ['all', 'shelf', 'unshelf', 'channel']);
    const flt = (tab) => skuListBody(skuFilters({ tab }), { page: 1, pageSize: 1 }).searchFilter;
    assert.deepEqual(flt('all'), { cardType: 1, isChannel: false });
    assert.deepEqual(flt('shelf'), { cardType: 2, isChannel: false });
    assert.deepEqual(flt('unshelf'), { cardType: 9, isChannel: false });
    assert.deepEqual(flt('channel'), { isChannel: true });
    assert.equal(Object.hasOwn(flt('channel'), 'cardType'), false, 'the channel tab sends no cardType at all');
    assert.equal(skuListBody(skuFilters({ tab: 'channel' }), { page: 1, pageSize: 1 }).searchSkuDetailOption.withOrigSkuInfo, true, 'withOrigSkuInfo is the tab\'s isChannel');
    assert.equal(skuDetailOption(false).withOrigSkuInfo, false);
    assert.equal(Object.keys(skuDetailOption(false)).length, 11);
});

test('filters become the page\'s keys: 元 → 分, a leaf category → lvl<level>CategoryIds, Beijing days → unix seconds (start of day, last second of the end day), stock way → enableMultiWarehouse', () => {
    const f = skuFilters({
        tab: 'all', 'item-id': ['item-1,item-2', 'item-3'], keyword: ' 示例 ', 'price-min': '12.5', 'price-max': '99', 'stock-min': '1', 'stock-max': '40', category: '2:cat-L2',
        'logistics-plan': 'plan-001', 'created-from': '2026-10-10', 'created-to': '2026-10-11', gift: 'false', 'union-type': 'combo', 'stock-way': 'multi', sort: 'price:asc',
    });
    const b = skuListBody(f, { page: 3, pageSize: 50 });
    assert.equal(b.pageNo, 3);
    assert.equal(b.pageSize, 50);
    assert.deepEqual(b.searchOrder, { sortField: 'price', order: 'asc' });
    assert.deepEqual(b.searchFilter, {
        cardType: 1, isChannel: false, wholeKeywords: '示例', unionType: 1, lvl2CategoryIds: ['cat-L2'], logisticsPlanIds: ['plan-001'], priceFrom: 1250, priceTo: 9900,
        stockFrom: 1, stockTo: 40, createTimeFrom: 1_791_561_600, createTimeTo: 1_791_734_399, enableMultiWarehouse: true, isGift: false, itemIds: ['item-1', 'item-2', 'item-3'],
    });
    // the page writes the keys in this order (realSearchFilter), after the tab's cardType and isChannel
    assert.deepEqual(Object.keys(b.searchFilter), ['cardType', 'isChannel', 'wholeKeywords', 'unionType', 'lvl2CategoryIds', 'logisticsPlanIds', 'priceFrom', 'priceTo', 'stockFrom', 'stockTo',
        'createTimeFrom', 'createTimeTo', 'enableMultiWarehouse', 'isGift', 'itemIds']);
    assert.equal(skuListBody(skuFilters({ 'union-type': 'pkg' }), { page: 1, pageSize: 1 }).searchFilter.multiPackage, true);
    assert.equal(skuListBody(skuFilters({ 'union-type': 'single' }), { page: 1, pageSize: 1 }).searchFilter.unionType, 0);
    assert.equal(skuListBody(skuFilters({ 'stock-way': 'normal' }), { page: 1, pageSize: 1 }).searchFilter.enableMultiWarehouse, false);
    assert.equal(skuListBody(skuFilters({ category: '1:cat-L1' }), { page: 1, pageSize: 1 }).searchFilter.lvl1CategoryIds[0], 'cat-L1');
});

test('元 text is converted exactly (no float); more than two decimals, negatives and text are refused', () => {
    assert.equal(yuanToFen('x', '0.1'), 10);
    assert.equal(yuanToFen('x', '12.5'), 1250);
    assert.equal(yuanToFen('x', '1.05'), 105);
    assert.equal(yuanToFen('x', '100'), 10000);
    assert.equal(yuanToFen('x', '0.29'), 29, '0.29 × 100 is 28.999… in floats');
    assert.equal(yuanToFen('x', '1.15'), 115);
    for (const bad of ['0.001', '-1', 'abc', '', '1e3', '1.', '.5', '12.345']) assert.throws(() => yuanToFen('price-min', bad), usage, bad);
});

test('option validation: tab, ids, ranges, category, dates, gift only on the 全部 tab, union type, stock way, sort', () => {
    for (const bad of [
        { tab: 'freeze' }, { tab: 'ALL' }, { 'item-id': 'bad id' }, { 'item-id': ',' }, { keyword: '' }, { keyword: 'x'.repeat(101) },
        { 'price-min': '5', 'price-max': '4' }, { 'stock-min': '5', 'stock-max': '4' }, { 'stock-min': '-1' }, { 'stock-max': '1.5' },
        { category: 'cat-L2' }, { category: '0:cat' }, { category: '6:cat' }, { 'created-from': '2026-02-30' }, { 'created-from': '2026-10-02', 'created-to': '2026-10-01' },
        { tab: 'shelf', gift: 'true' }, { gift: 'yes' }, { 'union-type': 'union' }, { 'stock-way': 'step' }, { sort: 'price' }, { sort: 'price:ascend' }, { sort: 'name:asc' }, { sort: 'price:ASC' },
        { 'logistics-plan': 'a b' }, { 'logistics-plan': ',' }, { 'logistics-plan': Array.from({ length: 21 }, (_, i) => `plan-${i}`).join(',') },
    ]) {
        assert.throws(() => skuFilters(bad), usage, JSON.stringify(bad));
    }
    assert.deepEqual(parseCategory('2:abc_1'), { level: 2, id: 'abc_1' });
    assert.deepEqual(parseSort('sales-total:desc'), { sortField: 'sku_acc_sale_qty', order: 'desc', column: 'sales-total' });
    assert.deepEqual(Object.keys(SORT_FIELDS), ['price', 'stock', 'created', 'updated', 'sales30', 'sales-total']);
    assert.equal(skuFilters({ tab: 'all', gift: 'true' }).isGift, true);
    assert.throws(() => skuFilters({ 'item-id': Array.from({ length: 101 }, (_, i) => `i${i}`) }), usage);
    assert.equal(skuFilters({ 'logistics-plan': Array.from({ length: 20 }, (_, i) => `plan-${i}`).join(',') }).logisticsPlanIds.length, 20, 'twenty plans are the most');
    assert.equal(skuFilters({ 'item-id': Array.from({ length: 100 }, (_, i) => `i${i}`) }).itemIds.length, 100, 'a hundred items are the most');
});

test('the search depth: pageNo × pageSize beyond 10000 is refused before anything is sent', () => {
    assert.equal(SEARCH_DEPTH_MAX, 10000);
    assert.doesNotThrow(() => skuListBody(skuFilters({}), { page: 10, pageSize: 1000 }));
    assert.throws(() => skuListBody(skuFilters({}), { page: 11, pageSize: 1000 }), usage);
    assert.throws(() => skuListBody(skuFilters({}), { page: 0, pageSize: 10 }), usage);
});

test('the read guard lets exactly these two reads of the module through', () => {
    for (const p of Object.values(SKU_PATHS)) assert.equal(isReadRequest('POST', p.replace('edith:', '/api/edith')), true, p);
    assert.equal(isReadRequest('POST', '/api/edith/product/batch_update_stock_and_price'), false);
    assert.equal(isReadRequest('POST', '/api/edith/product/batch_delete_sku'), false);
});

// ════════ the answer ════════

test('the page answer: total and skus; an empty list is [] with total 0; skuIds must be the rows\' ids in order; an inner verdict that fails is a platform error', () => {
    assert.equal(readSkuPage(FX.skuPage.data).total, 1);
    assert.equal(readSkuPage(FX.skuPage.data).skus.length, 1);
    assert.deepEqual(readSkuPage(FX.skuPageEmpty.data), { total: 0, skus: [] });
    assert.deepEqual(readSkuPage({ total: 0 }), { total: 0, skus: [] }, 'a list left out with a total of 0 is an empty page');
    assert.throws(() => readSkuPage({ total: 3 }), mismatch, 'a missing list with rows reported is not an empty result');
    assert.throws(() => readSkuPage({ skus: [] }), mismatch, 'no total');
    assert.throws(() => readSkuPage({ total: -1, skus: [] }), mismatch);
    assert.throws(() => readSkuPage({ total: 1.5, skus: [] }), mismatch);
    assert.throws(() => readSkuPage({ total: NaN, skus: [] }), mismatch);
    assert.throws(() => readSkuPage({ total: Infinity, skus: [] }), mismatch);
    assert.throws(() => readSkuPage({ total: '1', skus: [] }), mismatch);
    assert.throws(() => readSkuPage({ total: 1, skus: {} }), mismatch);
    assert.throws(() => readSkuPage(null), mismatch);
    assert.throws(() => readSkuPage({ total: 1, skus: [sku(1)], skuIds: ['other'] }), mismatch);
    assert.throws(() => readSkuPage({ total: 1, skus: [sku(1)], skuIds: [] }), mismatch);
    assert.throws(() => readSkuPage({ total: 1, skus: [sku(1)], response: { success: false, code: 500, msg: 'x' } }), (e) => e.code === 'PLATFORM_ERROR');
    assert.throws(() => readSkuPage({ total: 1, skus: [sku(1)], response: {} }), mismatch);
});

test('a row must carry what the checks read: ids, switches, price (an integer), stock records, times, sale counts, the category path; a repeat on one page is refused', () => {
    assert.equal(assertSkuRows(skus(3)).length, 3);
    const without = (key, fn) => { const s = sku(1); fn ? fn(s) : delete s[key]; return s; };
    for (const key of ['skuId', 'itemId', 'available', 'buyable', 'deleted', 'isChannel', 'basePriceInfo', 'baseStockInfos', 'createTime', 'updateTime', 'saleQtyInfo', 'categories']) {
        assert.throws(() => assertSkuRows([without(key)]), mismatch, key);
    }
    assert.throws(() => assertSkuRows([without('', (s) => { s.basePriceInfo.price = '123'; })]), mismatch, 'a price that is a text');
    assert.throws(() => assertSkuRows([without('', (s) => { s.basePriceInfo.price = 1.5; })]), mismatch, 'a price that is not an integer 分');
    assert.throws(() => assertSkuRows([without('', (s) => { s.baseStockInfos = [{ whcode: 'W' }]; })]), mismatch, 'a stock record without a number');
    assert.throws(() => assertSkuRows([without('', (s) => { s.baseStockInfos = [{ stock: 3 }]; })]), mismatch, 'a stock record without a whcode');
    assert.throws(() => assertSkuRows([without('', (s) => { s.saleQtyInfo = { saleQty30: 1 }; })]), mismatch);
    assert.throws(() => assertSkuRows([without('', (s) => { s.categories = [{ level: 1 }]; })]), mismatch);
    assert.throws(() => assertSkuRows([sku(1), sku(1)]), mismatch, 'a SKU twice on one page');
    assert.doesNotThrow(() => assertSkuRows([sku(1), sku(1)], 'the SKU list', { unique: false }), 'across pages a repeat is a paging problem, reported by the read');
    assert.throws(() => assertSkuRows([null]), mismatch);
    assert.doesNotThrow(() => assertSkuRows([without('', (s) => { s.baseStockInfos = []; })]), 'no stock record is a SKU with no known stock, not an error');
});

test('stock: the sum over the warehouses; no record means unknown (null), never 0', () => {
    assert.equal(skuStock(sku(2)), 6);
    assert.equal(skuStock({ baseStockInfos: [{ whcode: 'A', stock: 2 }, { whcode: 'B', stock: 5 }] }), 7);
    assert.equal(skuStock({ baseStockInfos: [] }), null);
    assert.equal(skuStock({}), null);
    assert.equal(skuStock({ baseStockInfos: [{ whcode: 'A', stock: 0 }] }), 0, 'a recorded 0 is 0');
});

test('a SKU for a caller: the platform\'s names, the computed fields named as such, and none of the seller id, the xsec_token, images, attributes or the advance info', () => {
    const row = skuRow(sku(2, { baseStockInfos: [{ whcode: 'A', whcodeCN: '仓A', stock: 4, reservedStock: 1, init: true }, { whcode: 'B', whcodeCN: '仓B', stock: 5, reservedStock: 0, init: true }] }));
    assert.equal(row.skuId, 'sku-2');
    assert.equal(row.stockTotal, 9);
    assert.equal(row.basePriceInfo.price, 10200);
    assert.equal(row.createTimeText, formatBeijing(row.createTime));
    assert.match(row.createTimeText, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.deepEqual(Object.keys(row.basePriceInfo).sort(), ['includeTax', 'originalPrice', 'price', 'taxType']);
    assert.deepEqual(row.saleQtyInfo, { saleQty30: 1, accSaleQty: 3, saleQtyUpdateTime: 1_760_100_000_000 });
    assert.deepEqual(row.categories.map((c) => c.id), ['cat-L1', 'cat-L2']);
    assert.deepEqual(row.deliveryTime, { type: 4, time: '48', isPresale: false });
    const text = JSON.stringify(row);
    for (const secret of ['SELLER-SECRET-ID', 'XSEC-SECRET-TOKEN', 'https://img.example', 'attributeValueId', 'cartUserCnt', 'boutiqueMode']) assert.equal(text.includes(secret), false, secret);
    for (const k of ['sellerId', 'xsec_token', 'images', 'specImage', 'displayImage', 'attributes', 'variants', 'skuDetails', 'boutiqueInfo', 'advanceInfo']) assert.equal(Object.hasOwn(row, k), false, k);
    assert.equal(skuRow(sku(1, { baseStockInfos: [] })).stockTotal, null);
    assert.equal(formatBeijing(0), null);
    assert.equal(formatBeijing('x'), null);
    assert.equal(formatBeijing(NaN), null);
    assert.equal(formatBeijing(Infinity), null);
    assert.equal(formatBeijing(-5), null);
    assert.equal(formatBeijing(null), null);
    assert.equal(formatBeijing(1_760_000_000_000), '2025-10-09 16:53:20');
    for (const w of ['sellerId', 'xsec_token']) assert.ok(WITHHELD.some((x) => x.includes(w)));
});

// ════════ the checks against the filters ════════

const verdicts = (entries) => Object.fromEntries(entries.map((e) => [e.filter, e.verdict]));
const entry = (entries, name) => entries.find((e) => e.filter === name);

test('every filter is held to the rows: verified when each row satisfies it, and a row that does not is an error (the platform did not apply the filter)', () => {
    const f = skuFilters({
        tab: 'all', 'item-id': 'item-1,item-2', 'price-min': '100', 'price-max': '104', 'stock-min': '3', 'stock-max': '12', category: '2:cat-L2', 'logistics-plan': 'plan-001',
        'created-from': '2025-10-09', 'created-to': '2025-10-09', gift: 'false', 'union-type': 'single', 'stock-way': 'normal', sort: 'price:asc',
    });
    const rows = [sku(1), sku(2), sku(3), sku(4)];
    const entries = checkSkuRows(rows, f);
    assert.deepEqual(verdicts(entries), {
        tab: 'verified', 'item id': 'verified', price: 'verified', stock: 'verified', category: 'verified', 'logistics plan': 'verified', created: 'verified', gift: 'verified',
        'union type': 'verified', 'stock way': 'verified', sort: 'verified',
    });
    assert.equal(entry(entries, 'price').rows_checked, 4);
    assert.equal(entry(entries, 'stock').rows_checked, 4);
    assert.equal(entry(entries, 'category').rows_checked, 4);
    assert.equal(entry(entries, 'sort').rows_checked, 4);
    // each filter, violated by one row, is an error naming the filter
    const bad = (mutate, flt) => { const r = [sku(1), sku(2), sku(3), sku(4)]; mutate(r[2]); return () => checkSkuRows(r, skuFilters(flt)); };
    assert.throws(bad((s) => { s.basePriceInfo.price = 99999; }, { 'price-min': '100', 'price-max': '104' }), mismatch);
    assert.throws(bad((s) => { s.basePriceInfo.price = 99; }, { 'price-min': '100' }), mismatch);
    assert.throws(bad((s) => { s.baseStockInfos[0].stock = 99; }, { 'stock-max': '12' }), mismatch);
    assert.throws(bad((s) => { s.baseStockInfos[0].stock = 0; }, { 'stock-min': '3' }), mismatch);
    assert.throws(bad((s) => { s.itemId = 'item-9'; }, { 'item-id': 'item-1,item-2' }), mismatch);
    assert.throws(bad((s) => { s.categories = [{ level: 2, id: 'other' }]; }, { category: '2:cat-L2' }), mismatch);
    assert.throws(bad((s) => { s.categories = [{ level: 1, id: 'cat-L2' }]; }, { category: '2:cat-L2' }), mismatch, 'the id at another level is not the category');
    assert.throws(bad((s) => { s.logisticsPlanId = 'plan-9'; }, { 'logistics-plan': 'plan-001' }), mismatch);
    assert.throws(bad((s) => { s.createTime = 1_700_000_000_000; }, { 'created-from': '2025-10-09', 'created-to': '2025-10-09' }), mismatch);
    assert.throws(bad((s) => { s.isGift = true; }, { gift: 'false' }), mismatch);
    assert.throws(bad((s) => { s.unionType = 1; }, { 'union-type': 'single' }), mismatch);
    assert.throws(bad((s) => { s.enableMultiWarehouse = true; }, { 'stock-way': 'normal' }), mismatch);
    assert.throws(bad((s) => { s.isChannel = true; }, {}), mismatch, 'a channel SKU under a non-channel tab');
    assert.throws(bad((s) => { s.buyable = false; }, { tab: 'shelf' }), mismatch);
    assert.throws(bad((s) => { s.buyable = true; }, { tab: 'unshelf' }), mismatch);
    assert.throws(bad((s) => { s.isChannel = false; }, { tab: 'channel' }), mismatch);
});

test('the window and range ends are inclusive; the last second of the end day counts', () => {
    const base = Date.UTC(2026, 9, 11, 0, 0, 0) - 8 * 3600 * 1000;      // 2026-10-11 00:00 Beijing
    const f = skuFilters({ 'created-from': '2026-10-11', 'created-to': '2026-10-11', 'price-min': '100.00', 'price-max': '100.00' });
    const row = (over) => sku(1, { basePriceInfo: { ...sku(1).basePriceInfo, price: 10000 }, ...over });
    const inside = [row({ createTime: base }), row({ createTime: base + DAY - 1 })];
    assert.equal(checkSkuRows(inside, f).find((e) => e.filter === 'created').verdict, 'verified');
    assert.throws(() => checkSkuRows([row({ createTime: base - 1 })], f), mismatch);
    assert.throws(() => checkSkuRows([row({ createTime: base + DAY })], f), mismatch);
    assert.equal(checkSkuRows(inside, f).find((e) => e.filter === 'price').verdict, 'verified', 'price 10000 is on both ends');
});

test('what the rows cannot show is reported, not claimed: the keyword matched on a field the row lacks, 多包组商品, an empty answer, a SKU with no stock record, a constant column', () => {
    const rows = [sku(1), sku(3)];       // two different items: 示例商品 1 and 示例商品 2
    const kw = entry(checkSkuRows(rows, skuFilters({ keyword: '示例商品 1' })), 'keyword');
    assert.equal(kw.verdict, 'partial');
    assert.equal(kw.rows_checked, 1);
    assert.equal(kw.unverifiable[0].reason, 'matched_on_unseen_field');
    assert.equal(kw.unverifiable[0].rows, 1);
    assert.equal(entry(checkSkuRows(rows, skuFilters({ keyword: 'item-2' })), 'keyword').rows_checked, 1, 'an id is matched on itemId');
    assert.equal(entry(checkSkuRows(rows, skuFilters({ keyword: '示例商品' })), 'keyword').verdict, 'verified', 'both rows contain it');
    assert.equal(entry(checkSkuRows([sku(1)], skuFilters({ keyword: 'ITEM-1' })), 'keyword').verdict, 'verified', 'case-insensitive');
    assert.equal(entry(checkSkuRows([sku(1)], skuFilters({ keyword: 'zzz,item-1' })), 'keyword').verdict, 'verified', 'a comma separates several keywords; any may match');
    const pkg = entry(checkSkuRows(rows, skuFilters({ 'union-type': 'pkg' })), 'union type');
    assert.equal(pkg.verdict, 'unverified');
    assert.equal(pkg.unverifiable[0].reason, 'no_row_check');
    const empty = checkSkuRows([], skuFilters({ 'price-min': '1', category: '2:c', sort: 'price:asc' }));
    for (const e of empty) { assert.equal(e.verdict, 'unverified', e.filter); assert.equal(e.unverifiable[0].reason, 'no_rows'); }
    // a SKU with no stock record has no known stock: it is not "stock 0", and it cannot be held to a stock range
    const noStock = [sku(1, { baseStockInfos: [] }), sku(2)];
    const st = entry(checkSkuRows(noStock, skuFilters({ 'stock-min': '1' })), 'stock');
    assert.equal(st.verdict, 'partial');
    assert.equal(st.rows_unverifiable, 1);
    assert.equal(st.unverifiable[0].reason, 'no_stock_info');
    // a sort over equal values proves nothing
    const flat = [sku(1, { saleQtyInfo: { saleQty30: 0, accSaleQty: 0, saleQtyUpdateTime: 1 } }), sku(2, { saleQtyInfo: { saleQty30: 0, accSaleQty: 0, saleQtyUpdateTime: 1 } })];
    const so = entry(checkSkuRows(flat, skuFilters({ sort: 'sales30:desc' })), 'sort');
    assert.equal(so.verdict, 'unverified');
    assert.equal(so.unverifiable[0].reason, 'no_variation');
});

test('the sort is held to the rows: out of order is an error; ties are allowed; descending and each column are read from the right field', () => {
    const a = sku(1, { basePriceInfo: { ...sku(1).basePriceInfo, price: 100 } });
    const b = sku(2, { basePriceInfo: { ...sku(2).basePriceInfo, price: 100 } });
    const c = sku(3, { basePriceInfo: { ...sku(3).basePriceInfo, price: 300 } });
    assert.equal(entry(checkSkuRows([a, b, c], skuFilters({ sort: 'price:asc' })), 'sort').verdict, 'verified');
    assert.equal(entry(checkSkuRows([c, a, b], skuFilters({ sort: 'price:desc' })), 'sort').verdict, 'verified');
    assert.throws(() => checkSkuRows([c, a], skuFilters({ sort: 'price:asc' })), mismatch);
    assert.throws(() => checkSkuRows([a, c], skuFilters({ sort: 'price:desc' })), mismatch);
    const byStock = [sku(1), sku(2), sku(3)];
    assert.equal(entry(checkSkuRows(byStock, skuFilters({ sort: 'stock:asc' })), 'sort').verdict, 'verified');
    assert.throws(() => checkSkuRows(byStock, skuFilters({ sort: 'stock:desc' })), mismatch);
    assert.equal(entry(checkSkuRows([sku(3), sku(2), sku(1)], skuFilters({ sort: 'created:asc' })), 'sort').verdict, 'verified', 'createTime T0 - i·1000: SKU 3 is the oldest');
    assert.throws(() => checkSkuRows([sku(1), sku(2)], skuFilters({ sort: 'created:asc' })), mismatch);
    assert.equal(entry(checkSkuRows([sku(3), sku(2), sku(1)], skuFilters({ sort: 'updated:asc' })), 'sort').verdict, 'verified');
    const s1 = sku(1, { saleQtyInfo: { saleQty30: 5, accSaleQty: 1, saleQtyUpdateTime: 1 } });
    const s2 = sku(2, { saleQtyInfo: { saleQty30: 2, accSaleQty: 9, saleQtyUpdateTime: 1 } });
    assert.equal(entry(checkSkuRows([s1, s2], skuFilters({ sort: 'sales30:desc' })), 'sort').verdict, 'verified');
    assert.equal(entry(checkSkuRows([s2, s1], skuFilters({ sort: 'sales-total:desc' })), 'sort').verdict, 'verified');
    assert.throws(() => checkSkuRows([s2, s1], skuFilters({ sort: 'sales30:desc' })), mismatch);
});

test('the default order is newest first: reported, not an error, when the platform\'s order of a page is not', () => {
    const e = entry(checkSkuRows([sku(1), sku(2), sku(3)], skuFilters({})), 'default order');
    assert.equal(e.verdict, 'verified');
    const off = entry(checkSkuRows([sku(2), sku(1), sku(3)], skuFilters({})), 'default order');
    assert.equal(off.verdict, 'partial');
    assert.equal(off.unverifiable.find((u) => u.reason === 'out_of_order').rows, 1);
    const same = entry(checkSkuRows([sku(1, { createTime: T0 }), sku(2, { createTime: T0 })], skuFilters({})), 'default order');
    assert.equal(same.verdict, 'unverified');
    assert.equal(same.unverifiable[0].reason, 'no_variation');
    assert.equal(same.unverifiable[0].rows, 2);
    assert.match(same.unverifiable[0].detail, /same createTime/);
    const one = entry(checkSkuRows([sku(1)], skuFilters({})), 'default order');
    assert.equal(one.verdict, 'unverified');
    assert.equal(one.unverifiable[0].reason, 'no_variation');
    assert.equal(one.unverifiable[0].rows, 1);
    assert.match(one.unverifiable[0].detail, /one row/);
});

// ════════ the reconciliation ════════

test('--reconcile body: the shelf modal\'s detail options, the item ids as given', () => {
    assert.deepEqual(reconcileBody(['a', 'b']), { itemIds: ['a', 'b'], searchSkuDetailOption: { withStockInfo: true, withDepositPreSaleInfo: true, withItemInfo: true, withItemLockInfo: true } });
    assert.equal(RECONCILE_CHUNK, 10, 'the platform takes ten item ids per get_skus_by_item_ids call (11 answered code 500, 2026-10-13)');
});

test('SKU by SKU against get_skus_by_item_ids: equal, a different price, a different stock in a warehouse, a switch, a SKU missing on either side', () => {
    const list = [sku(1), sku(2), sku(3)];
    const map = Object.fromEntries(['item-1', 'item-2'].map((id) => [id, list.filter((s) => s.itemId === id).map((s) => structuredClone(s))]));
    let r = compareWithDetail(list, map);
    assert.deepEqual({ c: r.skusCompared, e: r.skusEqual, d: r.differences.length, a: r.onlyInList.length, b: r.inDetailNotRead.length, items: r.itemsAsked }, { c: 3, e: 3, d: 0, a: 0, b: 0, items: 2 });
    map['item-1'][0].basePriceInfo.price += 1;
    map['item-1'][1].baseStockInfos[0].stock += 1;
    map['item-2'][0].buyable = false;
    r = compareWithDetail(list, map);
    assert.equal(r.skusEqual, 0);
    assert.deepEqual(r.differences.map((d) => d.differences.map((x) => x.field)), [['basePriceInfo.price'], ['baseStockInfos (whcode → stock)'], ['buyable']]);
    assert.equal(r.differences[0].differences[0].list, 10100);
    assert.equal(r.differences[0].differences[0].detail, 10101);
    // a SKU the detail read lacks, and one it carries that the list rows did not
    const map2 = { 'item-1': [structuredClone(list[0]), structuredClone(sku(9, { itemId: 'item-1' }))], 'item-2': [] };
    r = compareWithDetail(list, map2);
    assert.deepEqual(r.onlyInList, ['sku-2', 'sku-3']);
    assert.deepEqual(r.inDetailNotRead, ['sku-9']);
    assert.equal(r.skusCompared, 1);
    // the market price and the freeze / deleted switches are compared too
    const m3 = { 'item-1': [structuredClone(list[0]), structuredClone(list[1])], 'item-2': [structuredClone(list[2])] };
    m3['item-1'][0].basePriceInfo.originalPrice = 5;
    m3['item-2'][0].deleted = true;
    m3['item-1'][1].freeze = true;
    assert.deepEqual(compareWithDetail(list, m3).differences.map((d) => d.differences[0].field).sort(), ['basePriceInfo.originalPrice', 'deleted', 'freeze']);
    assert.throws(() => readSkusMap({}), mismatch);
    assert.throws(() => readSkusMap({ skusMap: [] }), mismatch);
    assert.throws(() => readSkusMap({ skusMap: { 'item-1': {} } }), mismatch);
    assert.deepEqual(readSkusMap({ skusMap: { a: [] } }), { a: [] });
});

// ════════ the command ════════

test('a default run sends ONE search_sku request in the page\'s body and prints the whitelisted rows with their checks', async () => {
    const { out, r, h } = await run({});
    assert.equal(h.seen.length, 1);
    assert.equal(h.seen[0].method, 'POST');
    assert.equal(h.seen[0].pathname, LIST);
    assert.equal(h.seen[0].rawBody, JSON.stringify(skuListBody(skuFilters({}), { page: 1, pageSize: 20 })));
    assert.equal(r.view, 'sku');
    assert.equal(r.tab, 'all');
    assert.equal(r.total, 7);
    assert.equal(r.read, 7);
    assert.equal(r.complete, true);
    assert.equal(r.items, 4);
    assert.equal(r.skus.length, 7);
    assert.equal(r.skus[0].skuId, 'sku-1');
    assert.equal(r.skus[0].stockTotal, 3);
    assert.equal(r.units, SKU_UNITS);
    assert.deepEqual(r.withheld, WITHHELD);
    assert.equal(out.sensitive, false);
    assert.deepEqual(verdicts(r.filtersChecked), { tab: 'verified', 'default order': 'verified' });
    const text = JSON.stringify(r);
    for (const secret of ['SELLER-SECRET-ID', 'XSEC-SECRET-TOKEN', 'img.example']) assert.equal(text.includes(secret), false, secret);
    assert.equal(Object.hasOwn(r, 'reconcile'), false);
});

test('filters travel in the body and come back checked; the tab changes cardType', async () => {
    const rows = [...skus(6), sku(7, { buyable: false })];
    const { r, st } = await run({ tab: 'shelf', 'price-min': '101', 'price-max': '104', sort: 'price:desc', keyword: '示例商品 2' }, { rows });
    assert.equal(st.lists[0].searchFilter.cardType, 2);
    assert.equal(st.lists[0].searchFilter.priceFrom, 10100);
    assert.equal(st.lists[0].searchFilter.priceTo, 10400);
    assert.deepEqual(st.lists[0].searchOrder, { sortField: 'price', order: 'desc' });
    assert.equal(st.lists[0].searchFilter.wholeKeywords, '示例商品 2');
    assert.deepEqual(r.skus.map((s) => s.skuId), ['sku-4', 'sku-3']);
    assert.equal(r.filters.priceFrom, 10100);
    assert.equal(r.filters.sort, 'price:desc');
    assert.equal(entry(r.filtersChecked, 'price').verdict, 'verified');
    assert.equal(entry(r.filtersChecked, 'keyword').rows_checked, 2);
});

test('the platform that ignores a filter is caught on the rows: nothing is returned', async () => {
    await rejects({ 'price-max': '101' }, { ignore: ['priceTo'] }, mismatch);
    await rejects({ category: '2:no-such-category' }, { ignore: ['lvl2CategoryIds'] }, mismatch);
    await rejects({ sort: 'stock:desc' }, { ignore: ['sort'] }, mismatch);
    await rejects({ 'item-id': 'item-1' }, { ignore: ['itemIds'] }, mismatch);
    const { r } = await run({ 'item-id': 'item-1,item-nope' }, {});
    assert.deepEqual(r.skus.map((s) => s.itemId), ['item-1', 'item-1']);
    assert.deepEqual(r.itemsNotReturned, ['item-nope'], 'an asked item the list does not carry is named when the read is complete');
});

test('an empty answer is verified of nothing: every filter says no_rows', async () => {
    const { r } = await run({ 'price-min': '99999' });
    assert.equal(r.total, 0);
    assert.equal(r.read, 0);
    assert.equal(r.complete, true);
    assert.deepEqual(r.skus, []);
    for (const e of r.filtersChecked) assert.equal(e.verdict, 'unverified');
});

test('paging: --all reads every page; a sorted read that repeats a row is reported as incomplete and the repeat is not hidden', async () => {
    const rows = skus(5);
    const a = await run({ 'page-size': '2', all: true }, { rows });
    assert.equal(a.st.lists.length, 3);
    assert.deepEqual(a.st.lists.map((b) => b.pageNo), [1, 2, 3]);
    assert.equal(a.r.read, 5);
    assert.equal(a.r.complete, true);
    assert.deepEqual(a.r.skus.map((s) => s.skuId), ['sku-1', 'sku-2', 'sku-3', 'sku-4', 'sku-5']);
    const b = await run({ 'page-size': '2', pages: '2', sort: 'price:asc' }, { rows, repeat: true });
    assert.equal(b.r.complete, false);
    assert.ok(b.r.problems.some((p) => /repeated across pages/.test(p)), b.r.problems.join('|'));
    assert.equal(b.r.read, 4);
    assert.equal(b.r.stop, 'page-cap');
    assert.equal(a.r.stop, 'total-reached');
    // depth and page size are refused before a request
    await rejects({ 'page-size': '1000', pages: '11' }, {}, usage);
    await rejects({ 'page-size': '1001' }, {}, usage);
    await rejects({ tab: 'nope' }, {}, usage);
});

test('--reconcile reads the same items\' SKUs in chunks of 10 and reports the comparison; an item the detail read does not answer is not guessed', async () => {
    const rows = Array.from({ length: 50 }, (_, k) => sku(k + 1, { itemId: `item-${k + 1}` }));
    const a = await run({ reconcile: true, 'page-size': '50' }, { rows });
    assert.equal(a.st.details.length, 5, '50 items in chunks of 10');
    assert.deepEqual(a.st.details.map((d) => d.itemIds.length), [10, 10, 10, 10, 10]);
    assert.deepEqual(a.st.details[0].searchSkuDetailOption, { withStockInfo: true, withDepositPreSaleInfo: true, withItemInfo: true, withItemLockInfo: true });
    assert.equal(a.r.reconcile.requests, 5);
    assert.equal(a.r.reconcile.skusCompared, 50);
    assert.equal(a.r.reconcile.skusEqual, 50);
    const b = await run({ reconcile: true, 'page-size': '3' }, { detail: (id) => (id === 'sku-2' ? { basePriceInfo: { ...sku(2).basePriceInfo, price: 1 } } : {}) });
    assert.equal(b.r.reconcile.skusCompared, 3);
    assert.equal(b.r.reconcile.skusEqual, 2);
    assert.equal(b.r.reconcile.differences[0].skuId, 'sku-2');
    assert.equal(b.r.reconcile.differences[0].differences[0].detail, 1);
    assert.deepEqual(b.r.reconcile.inDetailNotRead, ['sku-4'], 'item-2 has a second SKU that the page of 3 did not reach: in the detail read, not a discrepancy');
    assert.deepEqual(b.r.reconcile.onlyInList, []);
    await rejects({ reconcile: true }, { noDetailFor: ['item-2'] }, mismatch);
    const none = await run({ reconcile: true, 'price-min': '99999' });
    assert.equal(none.r.reconcile.requests, 0);
    assert.equal(none.st.details.length, 0);
});

test('the depth rule is "more than 10000": 1000 × 10 is allowed, the platform\'s own limit', async () => {
    const { r, st } = await run({ 'page-size': '1000', pages: '10' });
    assert.equal(r.read, 7);
    assert.equal(st.lists.length, 1);
    assert.equal(st.lists[0].pageSize, 1000);
});

test('itemsNotReturned appears only for an --item-id read that was complete; the reconcile of one item, and of exactly 10 or 40 items, makes the requests it should', async () => {
    const plain = await run({});
    assert.equal(Object.hasOwn(plain.r, 'itemsNotReturned'), false);
    const cut = await run({ 'item-id': 'item-1,item-2,item-nope', 'page-size': '1' });
    assert.equal(cut.r.complete, false);
    assert.equal(Object.hasOwn(cut.r, 'itemsNotReturned'), false, 'a read that stopped early cannot say which items are absent');
    const full = await run({ 'item-id': 'item-1,item-2,item-nope' });
    assert.deepEqual(full.r.itemsNotReturned, ['item-nope']);
    const one = await run({ reconcile: true, 'item-id': 'item-1' });
    assert.equal(one.r.reconcile.requests, 1);
    assert.equal(one.r.reconcile.itemsAsked, 1);
    assert.equal(one.r.reconcile.skusCompared, 2);
    assert.deepEqual(one.st.details.map((d) => d.itemIds), [['item-1']]);
    const forty = Array.from({ length: 40 }, (_, k) => sku(k + 1, { itemId: `item-${k + 1}` }));
    const f = await run({ reconcile: true, 'page-size': '100' }, { rows: forty });
    assert.deepEqual(f.st.details.map((d) => d.itemIds.length), [10, 10, 10, 10], 'no empty fifth request');
    const ten = await run({ reconcile: true, 'page-size': '100' }, { rows: forty.slice(0, 10) });
    assert.deepEqual(ten.st.details.map((d) => d.itemIds.length), [10]);
    const eleven = await run({ reconcile: true, 'page-size': '100' }, { rows: forty.slice(0, 11) });
    assert.deepEqual(eleven.st.details.map((d) => d.itemIds.length), [10, 1], 'the eleventh item is another request');
});

test('--raw warns on stderr, and only then', async () => {
    const a = await run({ raw: true });
    assert.ok(a.h.notes.some((n) => /^\[RAW\]/.test(n)));
    const b = await run({});
    assert.equal(b.h.notes.some((n) => /\[RAW\]/.test(n)), false);
});

test('--raw returns the rows as the platform sent them and marks the result sensitive', async () => {
    const { out, r } = await run({ raw: true });
    assert.equal(out.sensitive, true);
    assert.equal(r.skus[0].sellerId, 'SELLER-SECRET-ID');
    assert.equal(r.skus[0].xsec_token, 'XSEC-SECRET-TOKEN');
    assert.deepEqual(r.withheld, []);
});

test('an answer that changed shape is an error, not an empty result; the platform\'s own refusal is its words', async () => {
    // a list present but empty while the total says 4 is not "no rows": the read says it is incomplete and why
    const short = await run({}, { fail: ok({ total: 4, skus: [] }) });
    assert.equal(short.r.complete, false);
    assert.ok(short.r.problems.some((p) => /empty after 0 of the reported 4/.test(p)), short.r.problems.join('|'));
    await rejects({}, { fail: ok({ total: 4 }) }, mismatch);
    await rejects({}, { fail: ok({ total: 1, skus: [{ skuId: 'x' }] }) }, mismatch);
    await rejects({}, { fail: ok({ skus: [] }) }, mismatch);
    await rejects({}, { fail: { code: 500, success: false, msg: FX.depthRefusal.msg, data: FX.depthRefusal.data } }, (e) => e.code === 'PLATFORM_ERROR' && /code 500/.test(e.message) && /检索深度/.test(e.message));
});

test('over HTTP a code -1 with no words is explained: the endpoint enforces the XYS signature', async () => {
    const p = platform({ fail: { code: -1, success: false, msg: '' } });
    const h = harness(p.handler);
    await assert.rejects(() => cmd.run({ transport: 'http' }, h.ctx), (e) => e.code === 'PLATFORM_ERROR' && /UNSIGNED/.test(e.hint) && /page transport/.test(e.hint));
    const q = platform({ fail: { code: -1, success: false, msg: '' } });
    const h2 = harness(q.handler);
    await assert.rejects(() => cmd.run({}, h2.ctx), (e) => e.code === 'PLATFORM_ERROR' && !/UNSIGNED/.test(e.hint ?? ''), 'no such hint on the page transport');
});

test('the command is a reader: it sends only the two registered reads and never a write path', async () => {
    const rows = skus(4);
    const { h } = await run({ reconcile: true }, { rows });
    const paths = new Set(h.seen.map((s) => s.pathname));
    assert.deepEqual([...paths].sort(), [BY_ITEMS, LIST]);
    for (const s of h.seen) assert.equal(isReadRequest(s.method, s.pathname), true);
    const src = fs.readFileSync(new URL('../src/commands/item-skus.mjs', import.meta.url), 'utf8');
    assert.equal(/callPlatform|writePlatform|probeRead|\.request\(/.test(src), false);
    assert.equal(/batch_|adjust_sku|delete_|update_stock|create_|export_/.test(src), false, 'no write or export path is named in the command');
});
