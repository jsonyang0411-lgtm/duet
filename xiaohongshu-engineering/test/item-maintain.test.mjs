// The shared part of the maintenance writes (item-delete, item-member-price, item-logistics): the ids, the row readers and the strict readers of the answers they read. The answers are the
// real shapes of 2026-10-13 with every value made up (test/fixtures/item-maintain-shapes.json). A field that is missing or of another kind is SCHEMA_MISMATCH, never a default.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    MAINTAIN_PATHS, MAINTAIN_SKU_OPTION, MAX_OBJECTS, UNION_TYPE, checkId, checkSkuIds, fenOfYuan, itemDeleteLock, readCarriageTemplates, readDeliveryRules, readDeliveryTime, readListAfter,
    readMaintainItem, readMaintainSkus, readSkuPriceDetail, readSkusAfter, taskIdOf,
} from '../src/ark/item-maintain.mjs';
import { normalizeLocks } from '../src/ark/item-write.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { executeWould, withItemReader } from '../src/commands/item-maintain-read.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/item-maintain-shapes.json', import.meta.url), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const row = (o = {}) => ({ ...clone(FX.listRow), item_id: 'I1', ...o });
const sku = (id, o = {}) => ({ ...clone(FX.skuRow), skuId: id, itemId: 'I1', ...o });
const skuData = (list, itemId = 'I1') => ({ skusMap: { [itemId]: list } });

test('the options: an id is letters, digits, _ and -; SKU ids are distinct and at most ten', () => {
    assert.equal(checkId(' abc_1-2 ', '--item-id'), 'abc_1-2');
    for (const bad of [undefined, '', '  ', 'a b', 'a/b', 'a,b', '../x', 'ä', 7.5]) assert.throws(() => checkId(bad, '--item-id', 'hint'), usage, String(bad));
    assert.throws(() => checkId('', '--item-id', 'xhs items lists them'), (e) => usage(e) && /--item-id is required.*xhs items lists them/.test(e.message));
    assert.deepEqual(checkSkuIds([]), []);
    assert.deepEqual(checkSkuIds([' S1 ', 'S2']), ['S1', 'S2']);
    assert.throws(() => checkSkuIds(['S1', 'S1']), usage);
    assert.throws(() => checkSkuIds(['a b']), usage);
    assert.throws(() => checkSkuIds(Array.from({ length: MAX_OBJECTS + 1 }, (_, i) => `S${i}`)), (e) => usage(e) && new RegExp(`at most ${MAX_OBJECTS}`).test(e.message));
    assert.equal(checkSkuIds(Array.from({ length: MAX_OBJECTS }, (_, i) => `S${i}`)).length, MAX_OBJECTS);
    assert.equal(MAX_OBJECTS, 10);
    assert.equal(fenOfYuan(1590), '15.90');
    assert.equal(fenOfYuan(5), '0.05');
    assert.equal(UNION_TYPE, 1);
    assert.deepEqual(MAINTAIN_SKU_OPTION, { withLogisticsInfo: true, withDepositPreSaleInfo: true, withLockInfo: true, withItemLockInfo: true, withItemInfo: true });
});

test('the paths are the page\'s, none is a registered read except the reads: get_sku_price and get_delivery_time_rules are, the writes are not', () => {
    assert.equal(MAINTAIN_PATHS.deleteSku, 'edith:/product/batch_delete_sku');
    assert.equal(MAINTAIN_PATHS.memberSet, 'edith:/product/create_sku_price');
    assert.equal(MAINTAIN_PATHS.memberCancel, 'edith:/product/delete_sku_price');
    assert.equal(MAINTAIN_PATHS.logistics, 'edith:/product/batch_update_logistic_and_delivery_v3');
    assert.equal(MAINTAIN_PATHS.shipping, 'edith:/product/batch_update_shipping_template_v3');
    const abs = (p) => p.replace('edith:', '/api/edith');
    for (const k of ['memberRead', 'rules', 'plans']) assert.equal(isReadRequest('POST', abs(MAINTAIN_PATHS[k])), true, k);
    for (const k of ['deleteSku', 'memberSet', 'memberCancel', 'logistics', 'shipping']) assert.equal(isReadRequest('POST', abs(MAINTAIN_PATHS[k])), false, k);
    assert.equal(isReadRequest('GET', abs(MAINTAIN_PATHS.templates)), true, 'a GET read by method');
});

test('readMaintainItem: the list row of the real shape, with the activity flag and the shipping fields only when asked for', () => {
    const base = readMaintainItem([row()], 'I1');
    assert.equal(base.itemId, 'I1');
    assert.equal('activity' in base, false);
    assert.equal('shippingTemplateId' in base, false);
    const x = readMaintainItem([row({ is_item_attend_activity: true, shipping_template_id: 'T1', shipping_gross_weight: 350 })], 'I1', { activity: true, shipping: true });
    assert.deepEqual([x.activity, x.shippingTemplateId, x.shippingGrossWeight], [true, 'T1', 350]);
    assert.equal(readMaintainItem([], 'I1'), null, 'an item the list does not carry is null, not an error');
    // a field only the asking write needs does not stop another write
    const noShip = row(); delete noShip.shipping_template_id;
    assert.equal(readMaintainItem([noShip], 'I1', { activity: true }).activity, false);
    assert.throws(() => readMaintainItem([noShip], 'I1', { shipping: true }), mismatch);
    const noAct = row(); delete noAct.is_item_attend_activity;
    assert.throws(() => readMaintainItem([noAct], 'I1', { activity: true }), mismatch);
    for (const bad of [{ shipping_gross_weight: '350' }, { shipping_gross_weight: 3.5 }, { shipping_gross_weight: null }, { shipping_template_id: 7 }]) {
        assert.throws(() => readMaintainItem([row(bad)], 'I1', { shipping: true }), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readMaintainItem([row({ item_id: 'OTHER' })], 'I1'), mismatch, 'a row that was not asked for means the filter was ignored');
});

test('readDeliveryTime: type is a whole number; time a text or absent; isPresale a boolean or absent', () => {
    assert.deepEqual(readDeliveryTime({ type: 4, time: '48', isPresale: false }, 'x'), { type: 4, time: '48', isPresale: false });
    assert.deepEqual(readDeliveryTime({ type: 3 }, 'x'), { type: 3, time: null, isPresale: null });
    assert.deepEqual(readDeliveryTime({ type: 3, time: null, isPresale: null }, 'x'), { type: 3, time: null, isPresale: null });
    for (const bad of [null, undefined, [], 'x', {}, { type: '4' }, { type: 4.5 }, { type: 4, time: 48 }, { type: 4, time: '48', isPresale: 'no' }]) assert.throws(() => readDeliveryTime(bad, 'x'), mismatch, JSON.stringify(bad));
    assert.throws(() => readDeliveryTime(null, 'SKU 1'), /SKU 1 has no deliveryTime object/);
    assert.throws(() => readDeliveryTime({ type: 4, time: 48 }, 'SKU 1'), /deliveryTime\.time is neither a text nor absent/);
    assert.throws(() => readDeliveryTime({ type: 4, isPresale: 'no' }, 'SKU 1'), /deliveryTime\.isPresale is not a boolean/);
});

test('readMaintainSkus: the real SKU row; logistics fields and the member price only when asked for; a SKU with no membershipPrice key has none', () => {
    const plain = readMaintainSkus(skuData([sku('S1')]), 'I1');
    assert.equal(plain.length, 1);
    assert.equal('logisticsPlanId' in plain[0], false);
    assert.equal('membershipPrice' in plain[0], false);
    const lg = readMaintainSkus(skuData([sku('S1')]), 'I1', { logistics: true, member: true })[0];
    assert.deepEqual([lg.channel, lg.logisticsPlanId, lg.deliveryTime, lg.membershipPrice], [false, 'plan-001', { type: 4, time: '48', isPresale: false }, null]);
    assert.deepEqual([lg.price, lg.originalPrice, lg.taxType, lg.includeTax, lg.promotion, lg.activity, lg.locks], [1990, 0, 0, false, false, false, []]);
    const withMember = (m) => readMaintainSkus(skuData([sku('S1', { basePriceInfo: { ...FX.skuRow.basePriceInfo, membershipPrice: m } })]), 'I1', { member: true })[0].membershipPrice;
    assert.equal(withMember(1590), 1590);
    assert.equal(withMember(0), null, 'the page reads only a number above 0 as a member price');
    assert.equal(withMember(null), null);
    for (const bad of ['15.9', -1, 15.5, true]) assert.throws(() => withMember(bad), mismatch, String(bad));
    const noPlan = sku('S1'); delete noPlan.logisticsPlanId;
    assert.throws(() => readMaintainSkus(skuData([noPlan]), 'I1', { logistics: true }), mismatch);
    assert.doesNotThrow(() => readMaintainSkus(skuData([noPlan]), 'I1', { member: true }));
    const noChannel = sku('S1'); delete noChannel.isChannel;
    assert.throws(() => readMaintainSkus(skuData([noChannel]), 'I1', { logistics: true }), mismatch);
    const noTime = sku('S1'); delete noTime.deliveryTime;
    assert.throws(() => readMaintainSkus(skuData([noTime]), 'I1', { logistics: true }), mismatch);
    assert.throws(() => readMaintainSkus({}, 'I1'), mismatch);
    assert.throws(() => readMaintainSkus(skuData([sku('S1'), sku('S1')]), 'I1'), mismatch, 'a SKU twice');
    assert.throws(() => readMaintainSkus({ skusMap: {} }, 'I1'), mismatch, 'a map without the item is not "no SKUs"');
});

test('readListAfter: an item gone from the list is an answer; so is a row that says deleted; a missing list is an answer only with a total of 0', () => {
    assert.deepEqual(readListAfter({ items: [], total: 0 }, 'I1'), { listed: false, deleted: null });
    assert.deepEqual(readListAfter({ items: [] }, 'I1'), { listed: false, deleted: null });
    assert.deepEqual(readListAfter({ total: 0 }, 'I1'), { listed: false, deleted: null });
    assert.deepEqual(readListAfter({ items: [row({ deleted: true })] }, 'I1'), { listed: true, deleted: true });
    assert.deepEqual(readListAfter({ items: [row()] }, 'I1'), { listed: true, deleted: false });
    for (const bad of [null, [], 'x', {}, { total: 3 }, { items: null }, { items: 'x', total: 0 }, { items: [row({ item_id: 'O' })] }, { items: [row(), row()] }]) assert.throws(() => readListAfter(bad, 'I1'), mismatch, JSON.stringify(bad)?.slice(0, 60));
    const noDeleted = row(); delete noDeleted.deleted;
    assert.throws(() => readListAfter({ items: [noDeleted] }, 'I1'), mismatch);
});

test('readSkusAfter: the map must be there; an item it does not carry has no SKUs; rows say deleted', () => {
    assert.deepEqual(readSkusAfter({ skusMap: {} }, 'I1'), { present: false, rows: [] });
    assert.deepEqual(readSkusAfter({ skusMap: { I1: null } }, 'I1'), { present: false, rows: [] });
    assert.deepEqual(readSkusAfter({ skusMap: { I1: [] } }, 'I1'), { present: true, rows: [] });
    assert.deepEqual(readSkusAfter({ skusMap: { I1: [{ skuId: 'S1', deleted: true }, { skuId: 'S2', deleted: false, junk: 1 }] } }, 'I1'), { present: true, rows: [{ skuId: 'S1', deleted: true }, { skuId: 'S2', deleted: false }] });
    for (const bad of [null, {}, { skusMap: null }, { skusMap: [] }, { skusMap: { I1: 'x' } }, { skusMap: { I1: [{ skuId: 'S1' }] } }, { skusMap: { I1: [{ deleted: true }] } }]) assert.throws(() => readSkusAfter(bad, 'I1'), mismatch, JSON.stringify(bad));
});

test('readSkuPriceDetail: a SKU without a member price answers no price at all; with one, four fields of 分 and a rate; the inner verdict is baseResponse', () => {
    assert.deepEqual(readSkuPriceDetail(FX.skuPriceNone), { present: false, taxType: 0 });
    assert.deepEqual(readSkuPriceDetail(FX.skuPriceWithMember), { present: true, taxType: 0, preTax: 0, postTax: 1590, tax: 0, taxRate: 0 });
    assert.deepEqual(readSkuPriceDetail({ baseResponse: { success: true }, price: { postTax: 1590 } }), { present: true, taxType: null, preTax: null, postTax: 1590, tax: null, taxRate: null });
    assert.deepEqual(readSkuPriceDetail({ price: null }), { present: false, taxType: null }, 'null is as good as absent');
    assert.equal(readSkuPriceDetail({ baseResponse: { success: true }, price: { taxRate: 0.13, postTax: 1 } }).taxRate, 0.13);
    assert.throws(() => readSkuPriceDetail({ baseResponse: { success: false, code: 500, msg: '没有这个规格' } }), (e) => e.code === 'PLATFORM_ERROR' && /没有这个规格/.test(e.message) && /code 500/.test(e.message) && e.platformStated === true && e.responseReceived === true);
    for (const bad of [null, [], 'x', { baseResponse: 'ok' }, { baseResponse: {} }, { taxType: 'a' }, { price: 'x' }, { price: [] }, { price: { postTax: '1590' } }, { price: { postTax: 15.9 } }, { price: { postTax: -1 } },
        { price: { preTax: 'a' } }, { price: { tax: 1.5 } }, { price: { taxRate: '0.13' } }, { price: { taxRate: -0.1 } }]) assert.throws(() => readSkuPriceDetail(bad), mismatch, JSON.stringify(bad));
});

test('readDeliveryRules: the real answer; presale hours become days (ceil of min, floor of max, max raised to min); reasons make presale unsupported; unknown types are not guessed', () => {
    const r = readDeliveryRules(FX.rules);
    assert.deepEqual(r.existing, [{ timeType: 3, value: 16, isDefault: false }, { timeType: 4, value: 24, isDefault: false }, { timeType: 4, value: 48, isDefault: true }]);
    assert.deepEqual(r.presale, [{ kind: 'relative', minDays: 3, maxDays: 15 }, { kind: 'fixed', minDays: 3, maxDays: 15 }]);
    assert.deepEqual([r.supportPreSale, r.reasons], [true, []]);
    const rules = (over = {}, top = {}) => ({ ...clone(FX.rules), ...top, rules: [{ ...clone(FX.rules.rules[0]), ...over }] });
    assert.deepEqual(readDeliveryRules(rules({ presale: [{ timeType: 4, min: 25, max: 47 }] })).presale, [{ kind: 'relative', minDays: 2, maxDays: 2 }], 'min 25h is 2 days; max 47h would be 1: raised to min');
    assert.deepEqual(readDeliveryRules(rules({ presale: [{ timeType: 5, min: 0, max: 0 }] })).presale, [{ kind: 'fixed', minDays: 0, maxDays: 0 }]);
    const why = readDeliveryRules(rules({}, { skuReason: [{ productId: 'S1', code: 2, notSupportPreSaleMsg: '类目不支持预售' }], itemReason: [{ productId: 'I1', code: 7 }] }));
    assert.equal(why.supportPreSale, false);
    assert.deepEqual(why.reasons, [{ source: 'skuReason', id: 'S1', code: 2, message: '类目不支持预售' }, { source: 'itemReason', id: 'I1', code: 7, message: null }]);
    for (const bad of [null, [], {}, { ...FX.rules, rules: [] }, { ...FX.rules, rules: [null] }, { ...FX.rules, rules: [{ presale: [] }] }, { ...FX.rules, rules: [{ existing: [] }] },
        rules({ existing: [{ timeType: 5, value: 1, isDefault: false }] }), rules({ existing: [{ timeType: 4, value: '48', isDefault: false }] }), rules({ existing: [{ timeType: 4, value: 48 }] }),
        rules({ presale: [{ timeType: 3, min: 0, max: 0 }] }), rules({ presale: [{ timeType: 4, min: '72', max: 360 }] }), rules({ presale: [{ timeType: 4, min: -1, max: 360 }] }),
        rules({}, { skuReason: undefined }), rules({}, { itemReason: 'x' }), rules({}, { skuReason: ['x'] })]) assert.throws(() => readDeliveryRules(bad), mismatch, JSON.stringify(bad)?.slice(0, 80));
});

test('readCarriageTemplates: the real answer; success false inside is the platform\'s no; a missing list, an empty or repeated id and a missing costType are not guessed', () => {
    assert.deepEqual(readCarriageTemplates(FX.carriage), [{ templateId: 'tpl-001', costType: 1 }, { templateId: 'tpl-002', costType: 2 }]);
    assert.deepEqual(readCarriageTemplates({ success: true, templates: [], totalCount: 0 }), []);
    assert.throws(() => readCarriageTemplates({ success: false, templates: [] }), (e) => e.code === 'PLATFORM_ERROR');
    for (const bad of [null, [], {}, { templates: 'x' }, { templates: [null] }, { templates: [{ templateId: '', costType: 1 }] }, { templates: [{ templateId: 'a' }] }, { templates: [{ templateId: 7, costType: 1 }] },
        { templates: [{ templateId: 'a', costType: 1 }, { templateId: 'a', costType: 1 }] }, { templates: [{ templateId: 'a', costType: '1' }] }]) assert.throws(() => readCarriageTemplates(bad), mismatch, JSON.stringify(bad));
    assert.equal(JSON.stringify(readCarriageTemplates(FX.carriage)).includes('SECRET'), false, 'the seller id and the creator are not read');
});

test('itemDeleteLock: on an item row the page takes the first DELETE_SKU lock whatever its dimension; taskIdOf reads a task id only when it is a text', () => {
    const locks = normalizeLocks([
        { lockField: 'PRICE', lockDimension: 'ITEM', lockSkuIds: [], lockDesc: 'p' },
        { lockField: 'DELETE_SKU', lockDimension: 'SKU', lockSkuIds: ['S1'], lockDesc: 'd' },
    ], 'x');
    assert.equal(itemDeleteLock(locks).desc, 'd');
    assert.equal(itemDeleteLock([locks[0]]), null);
    assert.equal(itemDeleteLock([]), null);
    assert.equal(taskIdOf({ taskId: 'T1' }), 'T1');
    for (const bad of [null, undefined, {}, { taskId: '' }, { taskId: 7 }, { taskId: null }]) assert.equal(taskIdOf(bad), null, JSON.stringify(bad));
});

test('withItemReader: the read of a command that can write is signed as itemark and held to the page transport — direct HTTP is refused before anything is sent, with --transport or XHS_TRANSPORT', async () => {
    const seen = [];
    const h = harness((r) => { seen.push(r.pathname); return ok({ done: true }); });
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
        return t;
    };
    const out = await withItemReader({}, h.ctx, async (read) => (await read('edith:/product/check_freeze', { body: {} })).data);
    assert.deepEqual([out, seen, apps], [{ done: true }, ['/api/edith/product/check_freeze'], ['itemark']]);
    const q = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => withItemReader({ transport: 'http' }, q.ctx, async () => 'ran'), usage);
    q.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => withItemReader({}, q.ctx, async () => 'ran'), usage);
    assert.equal(q.seen.length, 0);
    // a read the guard does not know is refused here too: the reader is not a way to send a write
    await assert.rejects(() => withItemReader({}, h.ctx, (read) => read('edith:/product/batch_delete_sku', { body: { itemIds: ['I1'], skuIds: [], options: { asyncExec: false } } })),
        (e) => e.code === 'READ_GUARD');
    assert.equal(seen.length, 1, 'the delete was not sent');
});

test('executeWould: a conflict says why, a no-op says so, anything else is what would be sent', () => {
    assert.deepEqual(executeWould({ conflict: 'frozen' }), { outcome: 'STATE_CONFLICT', why: 'frozen' });
    assert.deepEqual(executeWould({ atDesired: true }), { outcome: 'NO_CHANGE_NEEDED' });
    assert.deepEqual(executeWould({ atDesired: true, why: 'already' }), { outcome: 'NO_CHANGE_NEEDED', why: 'already' });
    assert.deepEqual(executeWould({ affected: [1] }, (j) => ({ n: j.affected.length })), { outcome: 'SEND', n: 1 });
    assert.deepEqual(executeWould({ affected: [1] }), { outcome: 'SEND' });
    assert.deepEqual(executeWould({ conflict: 'x', atDesired: true }, () => ({ n: 1 })), { outcome: 'STATE_CONFLICT', why: 'x' });
});
