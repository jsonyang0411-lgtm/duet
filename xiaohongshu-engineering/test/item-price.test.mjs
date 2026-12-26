// `item-price` (the 商品管理 list's 价格 pencil → 编辑价格 modal) against a simulated platform: the shop's freeze state, the item's list row, the item's SKU rows (read with the price
// modal's options) and batch_update_stock_and_price, which applies the entries it is given. Asserted: the page's body, one request per SKU, the page's own refusals, the forms that
// are not built, what is read before and after, the outcomes that are not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    PRICE_SKU_OPTION, formatYuan, lockOf, normalizeLocks, parseYuan, readItemRow, readSellerFreeze, readSkuRows, readSyncThreshold,
} from '../src/ark/item-write.mjs';
import { judgePrice, priceBody, priceGuards, priceSideEffects, readPriceWant } from '../src/ark/price-write.mjs';
import { failureText } from '../src/ark/item-write.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/item-price.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const PRICE = '/api/edith/product/batch_update_stock_and_price';
const LISTP = '/api/edith/product/search_item_v2';
const SKUSP = '/api/edith/product/get_skus_by_item_ids';
const FREEZE = '/api/edith/product/check_freeze';

const itemRow = (o = {}) => ({
    item_id: 'I1', item_freeze: false, deleted: false, is_channel: false, union_type: 0, contains_multi_package: false, is_item_attend_promotion: false, check_status: 1, item_punish_result: 1,
    sku_count: 2, buyable: false, on_shelf_sku_count: 0, min_membership_price: 0, max_membership_price: 0, item_lock_infos: [], item_name: 'SECRET-ITEM-NAME', ...o,
});
const skuRow = (id, o = {}) => ({
    skuId: id, itemId: 'I1', available: true, buyable: false, deleted: false, isPresale: false, ipq: 1, skuName: 'SECRET-SKU-NAME',
    basePriceInfo: { taxType: 0, originalPrice: 0, price: 1990, priceInfo: { preTax: 0, postTax: 1990, taxRate: 0, tax: 0 }, includeTax: false },
    lockFields: [], isItemAttendPromotion: false, isItemAttendActivity: false, itemLockInfos: [], ...o,
});
const withPrice = (id, price, originalPrice = 0, o = {}) => skuRow(id, { ...o, basePriceInfo: { taxType: 0, originalPrice, price, priceInfo: {}, includeTax: false } });

/** The simulated platform. `write` decides what batch_update_stock_and_price does: 'apply' (default), 'ignore' (ok, nothing changes), or a function (state, entry) for a stranger platform. */
function platform({ item = itemRow(), skus = [withPrice('S1', 1990), withPrice('S2', 2990)], freeze = false, write = 'apply', failData, answer, listMissing = false, hideAfterWrite = false } = {}) {
    const st = { item, skus: skus.map((s) => ({ ...s, basePriceInfo: { ...s.basePriceInfo } })), writes: [], reads: [], hidden: false };
    const handler = (r) => {
        if (r.pathname === FREEZE) return ok({ response: { success: true, code: 200 }, sellerFreeze: freeze });
        if (r.pathname === LISTP) { st.reads.push(r.body); return ok({ items: listMissing || st.hidden ? [] : [st.item], item_ids: [], total: 1 }); }
        if (r.pathname === SKUSP) { st.reads.push(r.body); return ok({ skusMap: { [st.item.item_id]: st.skus } }); }
        if (r.pathname === PRICE) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, method: r.method });
            if (answer) return answer;
            for (const e of r.body.changeRequest) {
                const s = st.skus.find((x) => x.skuId === e.skuId);
                if (typeof write === 'function') { write(st, e, s); continue; }
                if (write === 'apply' && s) {
                    s.basePriceInfo.price = e.price;
                    if ('originalPrice' in e) s.basePriceInfo.originalPrice = e.originalPrice;
                    if (e.cancelOriginalPrice) s.basePriceInfo.originalPrice = 0;
                }
            }
            if (hideAfterWrite) st.hidden = true;
            return ok(failData ? { failData } : {});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
/** The CLI hands a repeatable option over as a list; the tests write it as a text for short. */
const norm = (opts) => ({ 'item-id': 'I1', ...opts, ...(typeof opts['sku-id'] === 'string' ? { 'sku-id': [opts['sku-id']] } : {}) });
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(norm(opts), h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/product/', '')}`);
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

// ════════ money ════════

test('parseYuan / formatYuan: 元 with at most two decimals ↔ 分, no sign, no exponent, no rounding', () => {
    for (const [text, fen] of [['19.9', 1990], ['0.1', 10], ['100000', 10_000_000], ['0.01', 1], ['5', 500], ['12.34', 1234], [' 7.50 ', 750], ['0', 0]]) assert.equal(parseYuan(text, 'price'), fen, text);
    for (const bad of ['', 'abc', '-1', '1.234', '1e3', '1,5', '.5', '5.', undefined, '1 2', '٣']) assert.throws(() => parseYuan(bad, 'price'), usage, String(bad));
    for (const [fen, text] of [[1990, '19.90'], [10, '0.10'], [5, '0.05'], [10_000_000, '100000.00'], [0, '0.00'], [1234, '12.34']]) assert.equal(formatYuan(fen), text);
    for (let fen = 0; fen < 3000; fen += 7) assert.equal(parseYuan(formatYuan(fen), 'price'), fen);
});

test('readPriceWant: --price, --original-price or --clear-original-price, at least one; the two market-price options exclude each other', () => {
    assert.deepEqual(readPriceWant({ price: '19.9' }), { price: 1990, originalPrice: undefined, clearOriginal: false });
    assert.deepEqual(readPriceWant({ price: '19.9', 'original-price': '39.9' }), { price: 1990, originalPrice: 3990, clearOriginal: false });
    assert.deepEqual(readPriceWant({ 'original-price': '39.9' }), { price: undefined, originalPrice: 3990, clearOriginal: false });
    assert.deepEqual(readPriceWant({ 'clear-original-price': true }), { price: undefined, originalPrice: undefined, clearOriginal: true });
    for (const bad of [{}, { 'original-price': '3', 'clear-original-price': true }, { price: '1.234' }, { 'clear-original-price': false }]) assert.throws(() => readPriceWant(bad), usage, JSON.stringify(bad));
});

// ════════ the page's request ════════

test('priceBody is the page\'s body: one entry, skuId price isMembershipPrice priceType in that order, the market price only when it changes, isAsync false', () => {
    assert.equal(JSON.stringify(priceBody({ skuId: 'S1', price: 1990 })), '{"changeRequest":[{"skuId":"S1","price":1990,"isMembershipPrice":false,"priceType":0}],"isAsync":false}');
    assert.equal(JSON.stringify(priceBody({ skuId: 'S1', price: 1990, original: { set: 3990 } })), '{"changeRequest":[{"skuId":"S1","price":1990,"isMembershipPrice":false,"priceType":0,"originalPrice":3990}],"isAsync":false}');
    assert.equal(JSON.stringify(priceBody({ skuId: 'S1', price: 1990, original: { clear: true } })), '{"changeRequest":[{"skuId":"S1","price":1990,"isMembershipPrice":false,"priceType":0,"cancelOriginalPrice":true}],"isAsync":false}');
    for (const bad of [{ skuId: '', price: 1 }, { skuId: 'S', price: 1.5 }, { skuId: 'S', price: '19' }]) assert.throws(() => priceBody(bad), usage);
});

test('the registry holds the write to the price form: the stock form of the same endpoint, an async flag, a member price, a tax-included price, bounds the page refuses and a market price outside 1–5× are refused before sending', () => {
    const send = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${PRICE}`, body: JSON.stringify(b) });
    const entry = (o = {}) => ({ skuId: 'S1', price: 1990, isMembershipPrice: false, priceType: 0, ...o });
    const body = (e, extra = {}) => ({ changeRequest: [e], isAsync: false, ...extra });
    assert.equal(assertWriteRequest(send(body(entry())), 'item.price.set').id, 'item.price.set');
    assert.equal(assertWriteRequest(send(body(entry({ originalPrice: 3990 }))), 'item.price.set').id, 'item.price.set');
    assert.equal(assertWriteRequest(send(body(entry({ cancelOriginalPrice: true }))), 'item.price.set').id, 'item.price.set');
    assert.equal(assertWriteRequest(send(body(entry({ originalPrice: 1990 }))), 'item.price.set').id, 'item.price.set', 'a market price equal to the price is the page\'s lower bound');
    assert.equal(assertWriteRequest(send(body(entry({ originalPrice: 9950 }))), 'item.price.set').id, 'item.price.set', 'five times the price is the page\'s upper bound');
    for (const [bad, why] of [
        [{ changeRequest: [{ skuId: 'S1', updateStock: 5, stockAdd: true }], isAsync: false }, 'the stock form'],
        [{ changeRequest: [entry({ updateStock: 5 })], isAsync: false }, 'a stock field beside the price'],
        [body(entry(), { isAsync: true }), 'async'], [{ changeRequest: [entry()] }, 'no isAsync'], [{ changeRequest: [], isAsync: false }, 'empty'],
        [{ changeRequest: Array.from({ length: 16 }, (_, i) => entry({ skuId: `S${i}` })), isAsync: false }, '16 entries'], [{ changeRequest: 'S1', isAsync: false }, 'not a list'],
        [body(entry({ isMembershipPrice: true })), 'member price'], [body(entry({ priceType: 1 })), 'tax-included'], [body(entry({ priceType: undefined })), 'no priceType'],
        [body(entry({ price: 9 })), 'under 0.1 元'], [body(entry({ price: 10_000_001 })), 'over 10万元'], [body(entry({ price: 19.9 })), 'a fraction of 分'], [body(entry({ price: '1990' })), 'text price'],
        [body(entry({ skuId: '' })), 'no sku'], [body(entry({ skuId: 7 })), 'numeric sku'],
        [body(entry({ originalPrice: 1989 })), 'market price below the price'], [body(entry({ originalPrice: 9951 })), 'market price over 5×'], [body(entry({ originalPrice: 5 })), 'market price under 0.1 元'],
        [body(entry({ originalPrice: 50_000_001 })), 'market price over 50万'], [body(entry({ originalPrice: 3990, cancelOriginalPrice: true })), 'both'], [body(entry({ cancelOriginalPrice: false })), 'cancel false'],
        [body(entry({ originalPrice: 0 })), 'a zero market price is the experiment\'s own write, not this one'],
        [body(entry({ extra: 1 })), 'extra entry key'], [body(entry(), { extra: 1 }), 'extra body key'], [{ changeRequest: [null], isAsync: false }, 'a null entry'], [{ changeRequest: [[1]], isAsync: false }, 'a list for an entry'],
    ]) {
        assert.throws(() => assertWriteRequest(send(bad), 'item.price.set'), refused, why);
    }
    assert.equal(isReadRequest('POST', PRICE), false);
    assert.equal(writeEntry('item.price.set').risk, 'buyer-visible');
});

// ════════ the rows ════════

test('readSellerFreeze / readSyncThreshold: strict — the inner verdict, the types, a threshold that is a whole number of 1 or more', () => {
    assert.equal(readSellerFreeze({ response: { success: true, code: 200 }, sellerFreeze: false }), false);
    assert.equal(readSellerFreeze({ response: { success: true, code: 200 }, sellerFreeze: true }), true);
    for (const bad of [null, {}, { sellerFreeze: false }, { response: { success: true }, sellerFreeze: 'no' }, { response: { success: true } }, { response: { success: 'yes' }, sellerFreeze: false }]) assert.throws(() => readSellerFreeze(bad), mismatch, JSON.stringify(bad));
    assert.throws(() => readSellerFreeze({ response: { success: false, code: 5, msg: '服务异常' }, sellerFreeze: false }), (e) => e.code === 'PLATFORM_ERROR' && /服务异常/.test(e.message));
    const cfg = (v) => ({ response: { success: true, msg: '', code: 0 }, configInfo: { SYNC_BATCH_THRESHOLD: v } });
    assert.equal(readSyncThreshold(cfg('15')), 15);
    assert.equal(readSyncThreshold(cfg(' 50 ')), 50);
    for (const bad of ['0', '', 'x', '1.5', '-3', 15, undefined, null]) assert.throws(() => readSyncThreshold(cfg(bad)), mismatch, String(bad));
    for (const bad of [null, {}, { response: { success: true } }, { response: { success: true }, configInfo: [] }, { configInfo: {} }]) assert.throws(() => readSyncThreshold(bad), mismatch, JSON.stringify(bad));
});

test('normalizeLocks / lockOf: either casing of a lock, an ITEM-dimension lock first then a SKU-dimension lock that names the SKU; a shape nobody has seen is SCHEMA_MISMATCH', () => {
    const camel = { lockField: 'PRICE', lockDimension: 'SKU', lockSkuIds: ['S1'], lockDesc: '活动中' };
    const snake = { lock_field: 'PRICE', lock_dimension: 'ITEM', lock_sku_ids: [], lock_desc: '整品锁' };
    assert.deepEqual(normalizeLocks([camel, snake], 'x'), [{ field: 'PRICE', dimension: 'SKU', skuIds: ['S1'], desc: '活动中' }, { field: 'PRICE', dimension: 'ITEM', skuIds: [], desc: '整品锁' }]);
    assert.deepEqual(normalizeLocks(undefined, 'x'), []);
    for (const bad of [{}, { lockField: 'PRICE' }, { lockField: 'PRICE', lockDimension: 'SHOP' }, { lockField: 1, lockDimension: 'ITEM' }, { lockField: 'PRICE', lockDimension: 'SKU', lockSkuIds: 'S1' }, null]) {
        assert.throws(() => normalizeLocks([bad], 'x'), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => normalizeLocks({}, 'x'), mismatch);
    const locks = normalizeLocks([camel, snake], 'x');
    assert.equal(lockOf(locks, 'PRICE', 'S9').desc, '整品锁', 'the item lock holds every SKU');
    assert.equal(lockOf(locks.slice(0, 1), 'PRICE', 'S1').desc, '活动中');
    assert.equal(lockOf(locks.slice(0, 1), 'PRICE', 'S2'), null, 'a SKU lock holds only the SKUs it names');
    assert.equal(lockOf(locks.slice(0, 1), 'PRICE'), null, 'an item row is held by an ITEM-dimension lock only');
    assert.equal(lockOf(locks, 'STOCK', 'S1'), null);
});

test('readItemRow / readSkuRows: strict about every field a guard reads; rows that were not asked for mean the filter was ignored; no row is "not found", not an error', () => {
    const row = readItemRow([itemRow()], 'I1');
    assert.deepEqual([row.itemId, row.frozen, row.unionType, row.checkStatus, row.punish, row.skuCount, row.buyable], ['I1', false, 0, 1, 1, 2, false]);
    assert.equal(readItemRow([], 'I1'), null);
    assert.throws(() => readItemRow([itemRow({ item_id: 'OTHER' })], 'I1'), mismatch);
    assert.throws(() => readItemRow('x', 'I1'), mismatch);
    for (const key of ['item_freeze', 'deleted', 'is_channel', 'union_type', 'contains_multi_package', 'is_item_attend_promotion', 'check_status', 'item_punish_result', 'sku_count', 'buyable', 'on_shelf_sku_count', 'min_membership_price', 'max_membership_price']) {
        const r = itemRow(); delete r[key];
        assert.throws(() => readItemRow([r], 'I1'), mismatch, key);
    }
    assert.throws(() => readItemRow([itemRow({ item_lock_infos: [{ odd: 1 }] })], 'I1'), mismatch);
    assert.throws(() => readItemRow([itemRow({ sku_count: 1.5 })], 'I1'), mismatch, 'a count that is not a whole number');
    assert.throws(() => readItemRow([itemRow({ check_status: '1' })], 'I1'), mismatch, 'a code that is text');
    const data = (list) => ({ skusMap: { I1: list } });
    const [a] = readSkuRows(data([withPrice('S1', 1990, 3990)]), 'I1', { withLocks: true });
    assert.deepEqual([a.skuId, a.price, a.originalPrice, a.includeTax, a.taxType, a.available, a.ipq, a.lockFields, a.locks, a.promotion], ['S1', 1990, 3990, false, 0, true, 1, [], [], false]);
    for (const bad of [null, {}, { skusMap: [] }, { skusMap: {} }, data('x'), data([skuRow('S1'), skuRow('S1')]), data([{ ...skuRow('S1'), basePriceInfo: undefined }]), data([{ ...skuRow('S1'), skuId: 5 }])]) assert.throws(() => readSkuRows(bad, 'I1'), mismatch);
    assert.throws(() => readSkuRows(data([withPrice('S1', 19.9)]), 'I1'), mismatch, 'a price that is not a whole number of 分');
    for (const key of ['available', 'buyable', 'deleted', 'isPresale', 'ipq']) { const s = skuRow('S1'); delete s[key]; assert.throws(() => readSkuRows(data([s]), 'I1'), mismatch, key); }
    for (const key of ['price', 'originalPrice', 'includeTax', 'taxType']) { const s = skuRow('S1'); delete s.basePriceInfo[key]; assert.throws(() => readSkuRows(data([s]), 'I1'), mismatch, key); }
    for (const key of ['lockFields', 'isItemAttendPromotion', 'isItemAttendActivity', 'itemLockInfos']) { const s = skuRow('S1'); delete s[key]; assert.throws(() => readSkuRows(data([s]), 'I1', { withLocks: true }), mismatch, key); }
    assert.equal(readSkuRows(data([(() => { const s = skuRow('S1'); delete s.lockFields; return s; })()]), 'I1').length, 1, 'the lock fields are only required of a read made with the lock options');
});

// ════════ the judgement ════════

const ctx = (o = {}) => ({
    sellerFreeze: false,
    item: readItemRow([itemRow(o.item ?? {})], 'I1'),
    skus: readSkuRows({ skusMap: { I1: o.skus ?? [withPrice('S1', 1990), withPrice('S2', 2990)] } }, 'I1', { withLocks: true }),
    ...o.top,
});
const judge = (want, o = {}, skuId = 'S1') => judgePrice({ ...ctx(o), skuId, want: { price: undefined, originalPrice: undefined, clearOriginal: false, ...want } });

test('judgePrice: the prices to end at, or already so, or a reason — in the page\'s words', () => {
    const c = judge({ price: 2500 });
    assert.deepEqual(c.change, { price: 2500, originalPrice: 0, original: undefined });
    assert.deepEqual(c.before, { price: 1990, originalPrice: 0 });
    assert.deepEqual(judge({ price: 2500, originalPrice: 5000 }).change, { price: 2500, originalPrice: 5000, original: { set: 5000 } });
    assert.deepEqual(judge({ originalPrice: 3990 }).change, { price: 1990, originalPrice: 3990, original: { set: 3990 } }, 'only the market price: the price is the one it has');
    assert.deepEqual(judge({ clearOriginal: true }, { skus: [withPrice('S1', 1990, 3990)] }).change, { price: 1990, originalPrice: 0, original: { clear: true } });
    assert.equal(judge({ price: 1990 }).atDesired, true);
    assert.equal(judge({ clearOriginal: true }).atDesired, true, 'no market price to clear');
    assert.equal(judge({ price: 1990, originalPrice: 3990 }, { skus: [withPrice('S1', 1990, 3990)] }).atDesired, true);
    assert.match(judge({ price: 2500 }, {}, 'NOPE').conflict, /not a SKU of item I1 \(its SKUs: S1, S2\)/);
    assert.match(judge({ price: 2500 }, { item: { deleted: true } }).conflict, /deleted/);
    assert.match(judge({ price: 2500 }, { skus: [withPrice('S1', 1990, 0, { deleted: true })] }).conflict, /deleted/);
});

test('judgePrice: the page\'s refusals (K) — the shop, the item, 定金预售, 营销活动, the platform\'s PRICE lock (an item lock first, then a SKU lock that names this SKU), a union item', () => {
    const conflict = (o, want = { price: 2500 }, sku = 'S1') => judge(want, o, sku).conflict;
    assert.match(conflict({ top: { sellerFreeze: true } }), /您的店铺被冻结，解冻后可发布、编辑商品/);
    assert.match(conflict({ item: { item_freeze: true } }), /商品被禁售，不允许编辑，请先解除禁售状态/);
    assert.match(conflict({ item: { is_item_attend_promotion: true } }), /商品正在参加定金预售活动，定金期结束后可以修改售价/);
    assert.match(conflict({ skus: [withPrice('S1', 1990, 0, { isItemAttendPromotion: true })] }), /定金预售/);
    assert.match(conflict({ skus: [withPrice('S1', 1990, 0, { lockFields: ['price'] })] }), /商品参加营销活动，活动期间不可修改售价/);
    assert.equal(judge({ price: 2500 }, { skus: [withPrice('S1', 1990, 0, { lockFields: ['stock', 'includeTax'] })] }).change.price, 2500, 'another locked field does not hold the price');
    assert.match(conflict({ item: { item_lock_infos: [{ lockField: 'PRICE', lockDimension: 'ITEM', lockSkuIds: [], lockDesc: '大促锁价' }] } }), /大促锁价，不可修改售价/);
    const skuLock = { item: { item_lock_infos: [{ lockField: 'PRICE', lockDimension: 'SKU', lockSkuIds: ['S1'], lockDesc: '该规格锁价' }] } };
    assert.match(conflict(skuLock), /该规格锁价，不可修改售价/);
    assert.equal(judge({ price: 2500 }, skuLock, 'S2').change.price, 2500, 'a SKU lock holds only the SKU it names');
    assert.match(conflict({ skus: [withPrice('S1', 1990, 0, { itemLockInfos: [{ lockField: 'PRICE', lockDimension: 'ITEM', lockSkuIds: [], lockDesc: '来自 SKU 读' }] })] }), /来自 SKU 读，不可修改售价/);
    assert.match(conflict({ item: { union_type: 1 } }), /组合品暂不支持在列表页修改售价/);
    assert.deepEqual(priceGuards({ sellerFreeze: true, item: ctx({ item: { item_freeze: true, union_type: 1 } }).item, sku: ctx().skus[0] }).map((g) => g.type), ['sellerFreeze', 'itemFreeze', 'union']);
    // the page runs these guards when the price changes; a change of the market price alone is held by the shop and item freezes only
    assert.equal(judge({ originalPrice: 3990 }, { item: { is_item_attend_promotion: true } }).change.originalPrice, 3990);
    assert.match(judge({ originalPrice: 3990 }, { top: { sellerFreeze: true } }).conflict, /店铺被冻结/);
    assert.equal(judge({ price: 1990 }, { top: { sellerFreeze: true } }).atDesired, true, 'nothing to change: no refusal either');
});

test('judgePrice: the directional locks and the page\'s bounds — 0.1 – 10万元 for the price, the market price at least the price and at most five times it, 0.1 – 50万元', () => {
    const inc = { item: { item_lock_infos: [{ lockField: 'PRICE_INCREASE', lockDimension: 'ITEM', lockSkuIds: [], lockDesc: '只降不涨' }] } };
    assert.match(judge({ price: 2500 }, inc).conflict, /只降不涨，不能调高售价/);
    assert.equal(judge({ price: 1500 }, inc).change.price, 1500);
    const dec = { item: { item_lock_infos: [{ lockField: 'PRICE_DECREASE', lockDimension: 'SKU', lockSkuIds: ['S1'], lockDesc: '只涨不降' }] } };
    assert.match(judge({ price: 1500 }, dec).conflict, /只涨不降，不能调低售价/);
    assert.equal(judge({ price: 2500 }, dec).change.price, 2500);
    assert.match(judge({ price: 9 }).conflict, /售价不能小于￥0.1元/);
    assert.equal(judge({ price: 10 }).change.price, 10);
    assert.match(judge({ price: 10_000_001 }).conflict, /售价不能大于￥10万元/);
    assert.equal(judge({ price: 10_000_000 }).change.price, 10_000_000);
    assert.match(judge({ price: 1990, originalPrice: 1989 }).conflict, /市场价不能小于售价价格/);
    assert.match(judge({ price: 1990, originalPrice: 9951 }).conflict, /市场价不能高于售价 ￥19.90 的五倍/);
    assert.equal(judge({ price: 1990, originalPrice: 9950 }).change.originalPrice, 9950);
    assert.match(judge({ price: 2500, originalPrice: 5 }, { skus: [withPrice('S1', 1990)] }).conflict, /市场价不能小于￥0.1元/);
    assert.match(judge({ price: 10_000_000, originalPrice: 50_000_001 }).conflict, /市场价不能大于￥50万元/);
    assert.match(judge({ price: 3000 }, { skus: [withPrice('S1', 1990, 2500)] }).conflict, /市场价不能小于售价价格/, 'raising the price above the market price it has is refused, as the page refuses it');
    assert.equal(judge({ price: 10, originalPrice: 10 }).change.originalPrice, 10, '0.1 元 on both is inside the bounds');
    assert.equal(judge({ price: 10_000_000, originalPrice: 50_000_000 }).change.originalPrice, 50_000_000, '50万元 is the upper bound of the market price');
    assert.equal(judge({ price: 1990, originalPrice: 1990 }).change.originalPrice, 1990, 'a market price equal to the price is allowed');
});

test('judgePrice: the forms this command does not build are refused with the reason — cross-border / tax-included, multi-pack, 预售 SKUs', () => {
    const cross = withPrice('S1', 1990); cross.basePriceInfo.taxType = 1;
    assert.match(judge({ price: 2500 }, { skus: [cross] }).conflict, /cross-border or tax-included/);
    const tax = withPrice('S1', 1990); tax.basePriceInfo.includeTax = true;
    assert.match(judge({ price: 2500 }, { skus: [tax] }).conflict, /cross-border or tax-included/);
    assert.match(judge({ price: 2500 }, { skus: [withPrice('S1', 1990, 0, { ipq: 2 })] }).conflict, /multi-pack/);
    assert.match(judge({ price: 2500 }, { item: { contains_multi_package: true } }).conflict, /multi-pack/);
    assert.match(judge({ price: 2500 }, { skus: [withPrice('S1', 1990), withPrice('S2', 2990, 0, { isPresale: true })] }).conflict, /预售/);
});

test('priceSideEffects: another SKU\'s price or market price, a SKU that appeared or vanished, the member price range — all named', () => {
    const rows = (list) => readSkuRows({ skusMap: { I1: list } }, 'I1');
    const item = (o) => readItemRow([itemRow(o)], 'I1');
    const base = { beforeSkus: rows([withPrice('S1', 1990), withPrice('S2', 2990)]), beforeItem: item(), skuId: 'S1' };
    assert.deepEqual(priceSideEffects({ ...base, afterSkus: rows([withPrice('S1', 2500), withPrice('S2', 2990)]), afterItem: item() }), []);
    assert.match(priceSideEffects({ ...base, afterSkus: rows([withPrice('S1', 2500), withPrice('S2', 3100)]), afterItem: item() })[0], /SKU S2: price 2990 → 3100/);
    assert.match(priceSideEffects({ ...base, afterSkus: rows([withPrice('S1', 2500), withPrice('S2', 2990, 5000)]), afterItem: item() })[0], /market price 0 → 5000/);
    assert.match(priceSideEffects({ ...base, afterSkus: rows([withPrice('S1', 2500)]), afterItem: item() })[0], /SKU S2 is gone/);
    assert.match(priceSideEffects({ ...base, afterSkus: rows([withPrice('S1', 2500), withPrice('S2', 2990), withPrice('S3', 1)]), afterItem: item() })[0], /SKU S3 appeared/);
    assert.match(priceSideEffects({ ...base, afterSkus: rows([withPrice('S1', 2500), withPrice('S2', 2990)]), afterItem: item({ min_membership_price: 100, max_membership_price: 200 }) })[0], /member price range 0–0 → 100–200/);
    assert.match(priceSideEffects({ ...base, afterSkus: rows([withPrice('S1', 2500), withPrice('S2', 2990)]), afterItem: item({ max_membership_price: 200 }) })[0], /member price range 0–0 → 0–200/, 'the top of the range alone');
});

test('failureText: the ids and the platform\'s words of the failure rows, never the names; a shape nobody has seen is named', () => {
    assert.equal(failureText({}), null);
    assert.equal(failureText(undefined), null);
    assert.equal(failureText({ failData: [] }), null);
    assert.equal(failureText({ failData: [{ id: 'S1', name: 'SECRET', message: '价格低于类目下限', extendAttrs: { errCode: '302' } }, { id: 'S2', message: '' }] }), 'S1: 价格低于类目下限 [302]；S2: (no message)');
    assert.match(failureText({ failData: 'bad' }), /shape nobody has seen/);
});

// ════════ the command ════════

test('preview: the exact request per SKU (the market-price-only form shows the placeholder the write guard refuses); nothing read, nothing sent', async () => {
    const a = await run({ 'sku-id': ['S1', 'S2'], price: '19.9', 'original-price': '39.9' }, {});
    assert.deepEqual([a.h.seen.length, a.r.executed, a.r.summary.overall, a.r.items.length], [0, false, 'PREVIEW_ONLY', 2]);
    assert.deepEqual(a.r.items.map((i) => i.request.body), [
        { changeRequest: [{ skuId: 'S1', price: 1990, isMembershipPrice: false, priceType: 0, originalPrice: 3990 }], isAsync: false },
        { changeRequest: [{ skuId: 'S2', price: 1990, isMembershipPrice: false, priceType: 0, originalPrice: 3990 }], isAsync: false },
    ]);
    assert.deepEqual([a.r.price, a.r.originalPrice, a.r.units.wire], ['19.90', '39.90', '分 (whole number)']);
    const b = await run({ 'sku-id': 'S1', 'clear-original-price': true }, {});
    assert.match(JSON.stringify(b.r.items[0].request.body), /"price":"\(the SKU's own price, read at --execute\)".*"cancelOriginalPrice":true/);
    const c = await run({ 'sku-id': 'S1', 'original-price': '39.9' }, {});
    assert.match(JSON.stringify(c.r.items[0].request.body), /"price":"\(the SKU's own price, read at --execute\)".*"originalPrice":3990/);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${PRICE}`, body: JSON.stringify(b.r.items[0].request.body) }, 'item.price.set'), refused);
    assert.equal(b.r.write.id, 'item.price.set');
});

test('execute: the shop, the list row and the SKUs are read, ONE request with this SKU alone as the page sends it, the SKUs are read again → VERIFIED_SUCCESS; the undo puts the old prices back', async () => {
    const { r, h, st, out } = await run({ 'sku-id': 'S1', price: '25', 'original-price': '49.9', execute: true }, {});
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST search_item_v2', 'POST get_skus_by_item_ids', 'POST batch_update_stock_and_price', 'POST search_item_v2', 'POST get_skus_by_item_ids']);
    assert.equal(h.seen[3].rawBody, '{"changeRequest":[{"skuId":"S1","price":2500,"isMembershipPrice":false,"priceType":0,"originalPrice":4990}],"isAsync":false}');
    assert.deepEqual(h.seen[1].body.search_filter, { card_type: 1, is_channel: false, item_ids: ['I1'] });
    assert.deepEqual(h.seen[2].body, { itemIds: ['I1'], searchSkuDetailOption: PRICE_SKU_OPTION });
    assert.deepEqual(h.seen[0].rawBody, '{}');
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.skus[0].basePriceInfo.price, st.skus[0].basePriceInfo.originalPrice, st.skus[1].basePriceInfo.price], ['VERIFIED_SUCCESS', 0, 2500, 4990, 2990]);
    assert.deepEqual(it.readBack.matched, ['price', 'originalPrice', 'includeTax']);
    assert.deepEqual(it.state, { price: { before: 1990, after: 2500 }, originalPrice: { before: 0, after: 4990 }, units: '分' });
    assert.equal(it.undo, 'xhs item-price --item-id I1 --sku-id S1 --price 19.90 --clear-original-price --execute');
    assert.deepEqual(it.request.body.changeRequest[0], { skuId: 'S1', price: 2500, isMembershipPrice: false, priceType: 0, originalPrice: 4990 }, 'the row shows the request that went out');
    assert.deepEqual(it.readBack.info.memberPriceRange, { min: 0, max: 0 });
});

test('execute: the market price alone sends the price the SKU has; clearing it sends cancelOriginalPrice; the undo of a market-price change restores it', async () => {
    const a = await run({ 'sku-id': 'S1', 'original-price': '39.9', execute: true }, {});
    assert.equal(a.h.seen[3].rawBody, '{"changeRequest":[{"skuId":"S1","price":1990,"isMembershipPrice":false,"priceType":0,"originalPrice":3990}],"isAsync":false}');
    assert.equal(a.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(a.r.items[0].undo, 'xhs item-price --item-id I1 --sku-id S1 --price 19.90 --clear-original-price --execute');
    const b = await run({ 'sku-id': 'S1', 'clear-original-price': true, execute: true }, { skus: [withPrice('S1', 1990, 3990), withPrice('S2', 2990)] });
    assert.equal(b.h.seen[3].rawBody, '{"changeRequest":[{"skuId":"S1","price":1990,"isMembershipPrice":false,"priceType":0,"cancelOriginalPrice":true}],"isAsync":false}');
    assert.deepEqual([b.r.items[0].outcome, b.st.skus[0].basePriceInfo.originalPrice], ['VERIFIED_SUCCESS', 0]);
    assert.equal(b.r.items[0].undo, 'xhs item-price --item-id I1 --sku-id S1 --price 19.90 --original-price 39.90 --execute');
    assert.ok(b.h.notes.some((n) => /clearing the 市场价 was answered ok and did nothing/.test(n)), 'the known live finding is said before the clear is sent');
    assert.equal(a.h.notes.some((n) => /clearing the 市场价/.test(n)), false, 'and only for the clear');
});

test('execute: several SKUs are several requests, each judged on its own read and read back; the shop is asked once', async () => {
    const { r, h, st } = await run({ 'sku-id': 'S1,S2', price: '30', execute: true }, {});
    assert.equal(seq(h).filter((s) => s === 'POST check_freeze').length, 1);
    assert.equal(seq(h).filter((s) => s === 'POST batch_update_stock_and_price').length, 2);
    assert.deepEqual(h.seen.filter((s) => s.pathname === PRICE).map((s) => s.body.changeRequest[0].skuId), ['S1', 'S2']);
    assert.deepEqual(r.items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.deepEqual(st.skus.map((s) => s.basePriceInfo.price), [3000, 3000]);
    assert.equal(r.summary.overall, 'VERIFIED');
});

test('already so → NO_CHANGE_NEEDED and nothing is written; a SKU that already has the price does not hold back the others', async () => {
    const same = await run({ 'sku-id': 'S1', price: '19.9', execute: true }, {});
    assert.deepEqual([same.r.items[0].outcome, same.st.writes.length, same.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    const mixed = await run({ 'sku-id': 'S1,S2', price: '19.9', execute: true }, {});
    assert.deepEqual([mixed.r.items.map((i) => i.outcome), mixed.st.writes.length, mixed.st.skus[1].basePriceInfo.price], [['NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS'], 1, 1990]);
});

test('refused before sending (STATE_CONFLICT) with the page\'s words, nothing written: frozen shop, frozen item, a lock, a SKU the item does not have, a price outside the bounds, a form not built', async () => {
    const cases = [
        [{ freeze: true }, /您的店铺被冻结/], [{ item: itemRow({ item_freeze: true }) }, /商品被禁售/], [{ item: itemRow({ item_lock_infos: [{ lockField: 'PRICE', lockDimension: 'ITEM', lockSkuIds: [], lockDesc: '大促锁价' }] }) }, /大促锁价，不可修改售价/],
        [{ skus: [withPrice('S1', 1990, 0, { lockFields: ['price'] }), withPrice('S2', 2990)] }, /活动期间不可修改售价/], [{ item: itemRow({ union_type: 1 }) }, /组合品/],
        [{ skus: [withPrice('S1', 1990, 0, { ipq: 3 })] }, /multi-pack/],
    ];
    for (const [cfg, re] of cases) {
        const { r, st, out } = await run({ 'sku-id': 'S1', price: '25', execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], String(re));
        assert.match(r.items[0].detail, re);
    }
    const unknown = await run({ 'sku-id': 'NOPE', price: '25', execute: true }, {});
    assert.match(unknown.r.items[0].detail, /not a SKU of item I1/);
    const low = await run({ 'sku-id': 'S1', price: '0.05', execute: true }, {});
    assert.match(low.r.items[0].detail, /售价不能小于/);
    const gone = await run({ 'sku-id': 'S1', price: '25', execute: true }, { listMissing: true });
    assert.match(gone.r.items[0].detail, /not in the 商品管理 list/);
    for (const x of [unknown, low, gone]) assert.equal(x.st.writes.length, 0);
});

test('an ok answer that names the SKU in failData: it is read back all the same — applied anyway → OBSERVED_DESIRED_STATE, not applied → FAILED with the platform\'s words (never the names) and the read-back', async () => {
    const fail = [{ id: 'S1', name: 'SECRET-SKU-NAME', message: '价格低于类目下限', extendAttrs: { errCode: '302' } }];
    const applied = await run({ 'sku-id': 'S1,S2', price: '25', execute: true }, { failData: fail });
    assert.deepEqual(applied.r.items.map((i) => i.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.match(applied.r.items[0].detail, /reported a failure for the object \(S1: 价格低于类目下限 \[302\]\), yet the read-back shows the requested state/);
    assert.match(applied.r.items[0].undo, /xhs item-price --item-id I1 --sku-id S1 --price 19.90 --execute/);
    assert.equal(applied.r.items[0].answer.dataKeys.join(), 'failData');
    assert.equal(seq(applied.h).filter((s) => s === 'POST batch_update_stock_and_price').length, 2, 'one SKU\'s failure row does not stop the next');
    assert.equal(seq(applied.h).filter((s) => s === 'POST get_skus_by_item_ids').length, 4, 'each SKU is read before and after');
    const refused = await run({ 'sku-id': 'S1', price: '25', execute: true }, { failData: fail, write: 'ignore' });
    const it = refused.r.items[0];
    assert.equal(it.outcome, 'FAILED');
    assert.match(it.detail, /refused the object: S1: 价格低于类目下限 \[302\]; the read-back shows the requested state was not reached/);
    assert.deepEqual(it.readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['price', 2500, 1990]]);
    assert.equal('undo' in it, false, 'nothing changed: no way back is offered');
    for (const x of [applied, refused]) assert.equal(JSON.stringify(x.r).includes('SECRET'), false, 'neither the item name nor the SKU name is printed');
    assert.equal(refused.out.exitCode, 1);
});

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED with both prices and the recheck read; one that says no → FAILED', async () => {
    const ignored = await run({ 'sku-id': 'S1', price: '25', execute: true }, { write: 'ignore' });
    const it = ignored.r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['price', 2500, 1990]]);
    assert.match(it.recheck, /xhs item --item-id I1/);
    assert.equal(ignored.out.exitCode, 1);
    const no = await run({ 'sku-id': 'S1', price: '25', execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
    assert.match(no.r.items[0].detail, /无权限/);
});

test('a write that moves something it was not asked to (another SKU\'s price, the member price range) → CHANGED_WITH_SIDE_EFFECT, with what moved', async () => {
    const other = await run({ 'sku-id': 'S1', price: '25', execute: true }, { write: (st, e, s) => { s.basePriceInfo.price = e.price; st.skus[1].basePriceInfo.price = 1; } });
    assert.equal(other.r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(other.r.items[0].readBack.sideEffects[0], /SKU S2: price 2990 → 1/);
    const member = await run({ 'sku-id': 'S1', price: '25', execute: true }, { write: (st, e, s) => { s.basePriceInfo.price = e.price; st.item = { ...st.item, min_membership_price: 100, max_membership_price: 100 }; } });
    assert.equal(member.r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(member.r.items[0].readBack.sideEffects[0], /member price range/);
});

test('a write that turns the tax flag on (the read-back says includeTax) is not the ordinary price that was asked for → ACCEPTED_UNVERIFIED; a price-only change has an undo that does not touch the market price', async () => {
    const tax = await run({ 'sku-id': 'S1', price: '25', execute: true }, { write: (st, e, s) => { s.basePriceInfo.price = e.price; s.basePriceInfo.includeTax = true; } });
    assert.equal(tax.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(tax.r.items[0].readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['includeTax', false, true]]);
    const plain = await run({ 'sku-id': 'S1', price: '25', execute: true }, {});
    assert.equal(plain.r.items[0].undo, 'xhs item-price --item-id I1 --sku-id S1 --price 19.90 --execute');
});

test('an item that is not in the list any more after the write cannot be read back → ACCEPTED_UNVERIFIED with the reason, never VERIFIED', async () => {
    const { r, out } = await run({ 'sku-id': 'S1', price: '25', execute: true }, { hideAfterWrite: true });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /read-back failed \(the item is not in the list any more\)/);
    assert.match(r.items[0].recheck, /xhs item --item-id I1/);
    assert.equal(out.exitCode, 1);
});

test('a read that cannot be judged stops that SKU before anything is sent: a field missing from the list row, a lock nobody has seen, a changed SKU answer', async () => {
    const bad = itemRow(); delete bad.item_punish_result;
    for (const cfg of [{ item: bad }, { item: itemRow({ item_lock_infos: [{ odd: 1 }] }) }, { skus: [{ ...withPrice('S1', 1990), basePriceInfo: undefined }] }]) {
        const { r, st } = await run({ 'sku-id': 'S1', price: '25', execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
        assert.match(r.items[0].detail, /could not be read/);
    }
});

test('every request of the command is made as itemark, the application of the page (itemark signs its x3 in the page: the transport is told whose profile to use)', async () => {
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
    await cmd.run(norm({ 'sku-id': 'S1', price: '25', execute: true }), h.ctx);
    assert.equal(apps.length, 6);
    assert.deepEqual([...new Set(apps)], ['itemark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{}, { price: '1' }, { 'item-id': '' }, { 'sku-id': 'S1' }, { 'sku-id': 'S1', price: 'abc' }, { 'sku-id': 'S1', price: '1.999' }, { 'sku-id': 'S1', price: '1', 'original-price': '2', 'clear-original-price': true },
        { 'sku-id': 'S1,S1', price: '1' }, { 'sku-id': 'a b', price: '1' }, { 'sku-id': Array.from({ length: 16 }, (_, i) => `S${i}`).join(','), price: '1' }, { 'item-id': 'a/b', 'sku-id': 'S1', price: '1' }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run(norm({ ...opts, execute: true }), h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run(norm({ 'sku-id': 'S1', price: '1', execute: true, transport: 'http' }), h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['item-price'], ['item-price', '--item-id', 'I1'], ['item-price', '--item-id', 'I1', '--sku-id', 'S1'], ['item-price', '--item-id', 'I1', '--sku-id', 'S1', '--price', 'x']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['item-price', '--item-id', 'I1', '--sku-id', 'S1', '--price', '19.9'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.changeRequest[0].price, 1990);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  item-price /);
        assert.match((await cli(['item-price', '--help'], {})).stdout, /xhs item-price/);
    } finally { await chrome.close(); }
});

// ════════ the one experiment the page never makes: originalPrice 0 (--try-zero-market-price, authorized 2026-10-13) ════════

test('--try-zero-market-price: a request of its own, not combined with the other price options; the body is originalPrice 0 and nothing else changes', () => {
    assert.deepEqual(readPriceWant({ 'try-zero-market-price': true }), { price: undefined, originalPrice: undefined, clearOriginal: false, zeroOriginal: true });
    for (const bad of [{ 'try-zero-market-price': true, price: '19.9' }, { 'try-zero-market-price': true, 'original-price': '39.9' }, { 'try-zero-market-price': true, 'clear-original-price': true }]) {
        assert.throws(() => readPriceWant(bad), usage, JSON.stringify(bad));
    }
    assert.equal(JSON.stringify(priceBody({ skuId: 'S1', price: 1990, original: { zero: true } })), '{"changeRequest":[{"skuId":"S1","price":1990,"isMembershipPrice":false,"priceType":0,"originalPrice":0}],"isAsync":false}');
    const c = judgePrice({ ...ctx({ skus: [withPrice('S1', 1990, 3990), withPrice('S2', 2990)] }), skuId: 'S1', want: { price: undefined, originalPrice: undefined, clearOriginal: false, zeroOriginal: true } });
    assert.deepEqual(c.change, { price: 1990, originalPrice: 0, original: { zero: true } });
    const none = judgePrice({ ...ctx(), skuId: 'S1', want: { price: undefined, originalPrice: undefined, clearOriginal: false, zeroOriginal: true } });
    assert.equal(none.atDesired, true, 'a SKU with no market price has nothing to zero');
});

test('the experiment is its own registered write with a narrower shape: exactly one SKU, the SKU\'s own price, originalPrice exactly 0 — and it is RETIRED: the guard refuses every request under it', () => {
    const send = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${PRICE}`, body: JSON.stringify(b) });
    const entry = (o = {}) => ({ skuId: 'S1', price: 1990, isMembershipPrice: false, priceType: 0, originalPrice: 0, ...o });
    const body = (e, extra = {}) => ({ changeRequest: [e], isAsync: false, ...extra });
    const e = writeEntry('item.price.original_zero');
    // the page-shape check of the entry itself (what it was authorized to send, kept as the record)
    assert.equal(e.check(body(entry())), null);
    for (const [bad, why] of [
        [body(entry({ originalPrice: 10 })), 'any other market price'], [body(entry({ originalPrice: undefined })), 'no market price at all'], [body(entry({ originalPrice: undefined, cancelOriginalPrice: true })), 'the page\'s clear'],
        [body(entry({ originalPrice: '0' })), 'text zero'], [body(entry({ originalPrice: -0.5 })), 'a negative fraction'], [body(entry({ price: 5 })), 'price under 0.1 元'], [body(entry({ price: undefined })), 'no price'],
        [body(entry({ isMembershipPrice: true })), 'member price'], [body(entry({ priceType: 1 })), 'tax-included'], [body(entry({ extra: 1 })), 'extra entry key'], [body(entry(), { isAsync: true }), 'async'],
        [{ changeRequest: [entry(), entry({ skuId: 'S2' })], isAsync: false }, 'two SKUs'], [{ changeRequest: [], isAsync: false }, 'empty'], [body(entry({ updateStock: 5 })), 'the stock form'],
    ]) assert.equal(typeof e.check(bad), 'string', why);
    // retired: even the exact request of the experiment is refused, before the transport
    assert.throws(() => assertWriteRequest(send(body(entry())), 'item.price.original_zero'), (err) => refused(err) && /is retired/.test(err.message));
    assert.throws(() => assertWriteRequest(send(body(entry())), 'item.price.set'), refused, 'item.price.set still refuses a zero market price');
    assert.deepEqual([e.risk, e.undo, e.read, e.live], ['buyer-visible', 'item.price.set', 'item', { date: '2026-10-13', section: '三十四' }]);
    assert.match(e.retired, /experiment is over/);
    assert.match(e.note, /不生效/, 'the registry says it did not work');
    assert.deepEqual(cmd.WRITE_IDS, ['item.price.set', 'item.price.original_zero']);
});

test('--try-zero-market-price is retired: --execute is refused before a single read or send (usage, exit 2); a preview still shows the request and sends nothing', async () => {
    const skus = [withPrice('S1', 1990, 3990), withPrice('S2', 2990)];
    await assert.rejects(() => run({ 'sku-id': 'S1', 'try-zero-market-price': true, execute: true }, { skus }), (e) => e.code === 'USAGE' && e.exitCode === 2 && /retired/.test(e.message));
    const preview = await run({ 'sku-id': 'S1', 'try-zero-market-price': true }, { skus });
    assert.equal(preview.h.seen.length, 0, 'a preview reads and sends nothing');
    assert.match(JSON.stringify(preview.r.items[0].request.body), /"originalPrice":0/);
    assert.equal(preview.r.write.id, 'item.price.original_zero');
    assert.equal(preview.r.tryZeroMarketPrice, true, 'the header says it is the experiment');
    assert.equal(Object.hasOwn(preview.r, 'clearOriginalPrice'), false);
    assert.equal(preview.r.items[0].request.body.changeRequest[0].priceType, 0);
    const clear = await run({ 'sku-id': 'S1', 'clear-original-price': true }, { skus });
    assert.equal(clear.r.clearOriginalPrice, true);
    assert.equal(Object.hasOwn(clear.r, 'tryZeroMarketPrice'), false);
});
