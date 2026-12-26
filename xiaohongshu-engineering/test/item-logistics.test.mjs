// `item-logistics` (the 商品管理 list's 设置物流模板和发货时间 and 设置运费模板) against a simulated platform: the shop's freeze and synchronous limit, the item's list row (with
// is_item_attend_activity, shipping_template_id and shipping_gross_weight), the SKU rows (logisticsPlanId, deliveryTime), the shop's logistics plans, the plan's delivery rules, the
// shop's 运费模板 and the two batch writes. Asserted: the page's bodies in their key order, the page's refusals and filters, the delivery rules, the units (kg → grams), what is read
// before and after, the outcomes that are not clean, and that nothing is sent without --execute, over HTTP, or twice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    LOGISTICS_PATHS, TEMPLATES_QUERY, deliveryMatches, deliveryWire, judgeDeliveryRule, judgeLogisticsState, judgeShipping, logisticsBody, logisticsSideEffects, observedAfterLogistics,
    observedAfterShipping, parseDelivery, parseWeightKg, readLogisticsWant, requestedAfterLogistics, requestedAfterShipping, rulesBody, shippingBody,
} from '../src/ark/item-logistics.mjs';
import { readCarriageTemplates, readDeliveryRules, readMaintainItem, readMaintainSkus } from '../src/ark/item-maintain.mjs';
import { readLogisticsPlans } from '../src/ark/item-config.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/item-logistics.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/item-maintain-shapes.json', import.meta.url), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const P = '/api/edith/product/';
const [LISTP, SKUSP, FREEZE, CONFIG, PLANS, RULES, LOGISTICS, SHIPPING] = ['search_item_v2', 'get_skus_by_item_ids', 'check_freeze', 'get_common_config', 'get_logistics_info', 'get_delivery_time_rules',
    'batch_update_logistic_and_delivery_v3', 'batch_update_shipping_template_v3'].map((x) => P + x);
const CARRIAGE = '/api/edith/seller/list_carriage_template';

const itemRow = (o = {}) => ({ ...clone(FX.listRow), item_id: 'I1', item_name: 'SECRET-ITEM-NAME', sku_count: 3, shipping_template_id: 'tpl-001', shipping_gross_weight: 0, ...o });
const skuRow = (id, o = {}) => ({ ...clone(FX.skuRow), skuId: id, itemId: 'I1', skuName: 'SECRET-SKU-NAME', ...o });
const threeSkus = () => ['S1', 'S2', 'S3'].map((id) => skuRow(id));
const lockInfo = (field, dimension, desc = '大促期间') => ({ lockField: field, lockDimension: dimension, lockSkuIds: [], lockDesc: desc });
const plansAnswer = (list) => ({ baseResponse: { success: true, code: 200 }, logisticsInfos: list ?? clone(FX.logistics.logisticsInfos) });
const plan = (o = {}) => ({ ...clone(FX.logistics.logisticsInfos[0]), ...o });

/**
 * The simulated platform. The logistics write sets the plan and the delivery time of the SKUs it names (all the item's for an item request), `apply` 'ignore' does nothing,
 * `moveOthers` also moves the price and the shelf switch of the SKUs it named and the plan of one it did not. The 运费模板 write sets the item's template and weight; `lag` shows
 * the item's old template for that many list reads after it.
 */
function platform({
    item = itemRow(), skus = threeSkus(), freeze = false, threshold = '15', plans, rules = FX.rules, templates = FX.carriage, apply = 'apply', failData, answer, task, moveOthers = false,
    lag = 0, config, rulesAnswer, templatesAnswer, hideAfter = false,
} = {}) {
    const st = { item: clone(item), skus: skus.map(clone), writes: [], reads: [], wrote: false, stale: 0, old: null };
    const handler = (r) => {
        if (r.pathname === FREEZE) return ok({ response: { success: true, code: 200 }, sellerFreeze: freeze });
        if (r.pathname === CONFIG) return config ?? ok({ response: { success: true, msg: '', code: 0 }, configInfo: { SYNC_BATCH_THRESHOLD: threshold, PRODUCT_LIST_REFRESH_DELAY: '2000' } });
        if (r.pathname === LISTP) {
            if (st.wrote && hideAfter) return ok({ items: [], total: 0 });
            if (st.stale > 0) { st.stale -= 1; return ok({ items: [st.old], total: 1 }); }
            return ok({ items: [st.item], total: 1 });
        }
        if (r.pathname === SKUSP) return ok({ skusMap: { I1: st.skus } });
        if (r.pathname === PLANS) return ok(plansAnswer(plans));
        if (r.pathname === RULES) { st.reads.push(r.body); return rulesAnswer ?? ok(rules); }
        if (r.pathname === CARRIAGE) return templatesAnswer ?? ok(templates);
        if (r.pathname === LOGISTICS) {
            st.writes.push({ path: 'logistics', body: r.body, rawBody: r.rawBody });
            st.wrote = true;
            if (answer) return answer;
            const named = r.body.skuIds.length ? st.skus.filter((s) => r.body.skuIds.includes(s.skuId)) : st.skus.filter((s) => !s.deleted);
            const set = (s) => { s.logisticsPlanId = r.body.logisticsPlanId; s.logisticsInfo.planId = r.body.logisticsPlanId; s.deliveryTime = { ...r.body.deliveryTime, isPresale: r.body.deliveryTime.type === 5 }; };
            if (apply === 'apply') named.forEach(set);
            else if (apply === 'first') named.slice(0, 1).forEach(set);
            if (moveOthers) {
                named.forEach((s) => { s.basePriceInfo.price += 100; s.available = false; });
                const other = st.skus.find((s) => !named.includes(s));
                if (other) other.logisticsPlanId = 'plan-elsewhere';
            }
            return ok({ ...(failData ? { failData } : {}), ...(task ? { taskId: task } : {}) });
        }
        if (r.pathname === SHIPPING) {
            st.writes.push({ path: 'shipping', body: r.body, rawBody: r.rawBody });
            st.wrote = true;
            if (answer) return answer;
            if (apply !== 'ignore') {
                st.old = clone(st.item);
                st.stale = lag;
                st.item.shipping_template_id = r.body.shippingTemplateId;
                const w = r.body.itemShippingGrossWeights[0].shippingGrossWeight;
                if (w !== undefined) st.item.shipping_gross_weight = w;
            }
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
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(P, '').replace('/api/edith/seller/', '')}`);
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const TODAY = '2026-10-08';          // the harness's clock: Beijing 2026-10-08 14:35
const plans = () => readLogisticsPlans(plansAnswer());
const rules = (over) => readDeliveryRules(over ? { ...clone(FX.rules), ...over } : FX.rules);
const stateOf = (o = {}) => ({
    item: readMaintainItem([itemRow(o.item)], 'I1', { activity: true, shipping: true }),
    skus: readMaintainSkus({ skusMap: { I1: o.skus ?? threeSkus() } }, 'I1', { logistics: true }),
});
const wantA = (o = {}) => ({ form: 'logistics', itemId: 'I1', skuIds: [], planId: 'plan-001', delivery: { kind: 'hours', hours: 24 }, wire: { type: 4, time: '24' }, ...o });

// ════════ the options ════════

test('parseDelivery / deliveryWire: today · <n>h · <n>d · a real date; the wire as the modal builds it (a time is a text of hours; today has none)', () => {
    for (const [text, d, wire] of [
        ['today', { kind: 'today' }, { type: 3 }], ['48h', { kind: 'hours', hours: 48 }, { type: 4, time: '48' }], ['1H', { kind: 'hours', hours: 1 }, { type: 4, time: '1' }],
        ['5d', { kind: 'days', days: 5 }, { type: 4, time: '120' }], ['15D', { kind: 'days', days: 15 }, { type: 4, time: '360' }], ['2026-12-01', { kind: 'date', date: '2026-12-01' }, { type: 5, time: '2026/12/01' }],
        [' 9999h ', { kind: 'hours', hours: 9999 }, { type: 4, time: '9999' }], ['999d', { kind: 'days', days: 999 }, { type: 4, time: '23976' }],
    ]) {
        assert.deepEqual(parseDelivery(text), d, text);
        assert.deepEqual(deliveryWire(d), wire, text);
    }
    assert.equal(JSON.stringify(deliveryWire({ kind: 'today' })), '{"type":3}');
    for (const bad of ['', 'now', '0h', '00h', '048h', '48', '48 h', '5 d', '0d', '1000d', '10000h', '2026-02-30', '2026-13-01', '2026/12/01', '12-01', 'today ', 'Today', '-5h', '1.5h', undefined, null]) {
        if (bad === 'today ') { assert.deepEqual(parseDelivery(bad), { kind: 'today' }); continue; }
        assert.throws(() => parseDelivery(bad), usage, String(bad));
    }
    assert.throws(() => deliveryWire({ kind: 'weekly' }), usage);
});

test('parseWeightKg: kg with at most 6 integer digits and 3 decimals → whole grams (floor(kg × 1000) loses nothing); the page\'s 物流重量最多支持6位整数和3位小数', () => {
    for (const [text, g] of [['0.35', 350], ['12', 12000], ['0', 0], ['0.001', 1], ['999999.999', 999_999_999], ['1.5', 1500], [' 2.050 ', 2050], ['0.1', 100], ['0.29', 290]]) assert.equal(parseWeightKg(text), g, text);
    for (const bad of ['', '1.2345', '1000000', '-1', '1e3', 'abc', '.5', '5.', '1,5', undefined, '0.0001']) assert.throws(() => parseWeightKg(bad), usage, String(bad));
});

test('readLogisticsWant: the 物流模板 form needs --plan and --delivery together, the 运费模板 form --shipping-template; one of them; --sku-id only for the first', () => {
    const a = readLogisticsWant({ 'item-id': 'I1', plan: 'P1', delivery: '48h' }, ['S1']);
    assert.deepEqual([a.form, a.itemId, a.skuIds, a.planId, a.delivery, a.wire], ['logistics', 'I1', ['S1'], 'P1', { kind: 'hours', hours: 48 }, { type: 4, time: '48' }]);
    const b = readLogisticsWant({ 'item-id': 'I1', 'shipping-template': 'T1', 'weight-kg': '0.35' }, []);
    assert.deepEqual(b, { form: 'shipping', itemId: 'I1', skuIds: [], templateId: 'T1', grams: 350 });
    assert.deepEqual(readLogisticsWant({ 'item-id': 'I1', 'shipping-template': 'T1' }, []), { form: 'shipping', itemId: 'I1', skuIds: [], templateId: 'T1' });
    assert.throws(() => readLogisticsWant({ 'item-id': 'I1', 'weight-kg': '1' }, []), (e) => usage(e) && /--weight-kg goes with --shipping-template/.test(e.message));
    assert.throws(() => readLogisticsWant({ 'item-id': 'I1', plan: 'P1' }, []), (e) => usage(e) && /--plan and --delivery go together/.test(e.message));
    assert.throws(() => readLogisticsWant({ 'item-id': 'I1' }, []), (e) => usage(e) && /--plan and --delivery\) or the 运费模板 form/.test(e.message));
    assert.throws(() => readLogisticsWant({ 'item-id': 'I1', 'shipping-template': 'T1' }, ['S1']), (e) => usage(e) && /运费模版只支持商品维度设置/.test(e.message));
    for (const [o, ids] of [
        [{ 'item-id': 'I1' }, []], [{}, []], [{ 'item-id': 'I1', plan: 'P1' }, []], [{ 'item-id': 'I1', delivery: '48h' }, []], [{ 'item-id': 'I1', plan: 'P1', delivery: '48h', 'shipping-template': 'T1' }, []],
        [{ 'item-id': 'I1', 'weight-kg': '1' }, []], [{ 'item-id': 'I1', 'shipping-template': 'T1' }, ['S1']], [{ 'item-id': 'I1', plan: 'a b', delivery: '48h' }, []], [{ 'item-id': 'I1', plan: 'P1', delivery: 'soon' }, []],
        [{ 'item-id': 'I1', 'shipping-template': 'a/b' }, []], [{ 'item-id': 'I1', 'shipping-template': 'T1', 'weight-kg': '1.2345' }, []], [{ 'item-id': 'I1', plan: 'P1', delivery: '48h' }, ['S1', 'S1']],
        [{ 'item-id': 'a b', plan: 'P1', delivery: '48h' }, []], [{ 'item-id': 'I1', plan: 'P1', delivery: '48h' }, Array.from({ length: 11 }, (_, i) => `S${i}`)],
    ]) assert.throws(() => readLogisticsWant(o, ids), usage, JSON.stringify([o, ids.length]));
});

test('logisticsBody / shippingBody / rulesBody: the page\'s keys in its order; the unused id list is []; the weight only when the template is charged by weight', () => {
    assert.equal(JSON.stringify(logisticsBody({ planId: 'P1', wire: { type: 4, time: '48' }, itemIds: ['I1'] })),
        '{"logisticsPlanId":"P1","deliveryTime":{"type":4,"time":"48"},"itemIds":["I1"],"skuIds":[],"byModifyTool":true,"isAsync":false}');
    assert.equal(JSON.stringify(logisticsBody({ planId: 'P1', wire: { type: 3 }, skuIds: ['S1', 'S2'] })),
        '{"logisticsPlanId":"P1","deliveryTime":{"type":3},"itemIds":[],"skuIds":["S1","S2"],"byModifyTool":true,"isAsync":false}');
    for (const bad of [{ planId: 'P1', wire: { type: 3 } }, { planId: 'P1', wire: { type: 3 }, itemIds: ['I1'], skuIds: ['S1'] }, { planId: 'P1', wire: { type: 3 }, itemIds: ['I1', 'I2'] }]) assert.throws(() => logisticsBody(bad), usage);
    assert.equal(JSON.stringify(shippingBody({ templateId: 'T1', itemId: 'I1' })), '{"shippingTemplateId":"T1","itemShippingGrossWeights":[{"itemId":"I1"}],"isAsync":false,"channel":2,"byModifyTool":true}');
    assert.equal(JSON.stringify(shippingBody({ templateId: 'T1', itemId: 'I1', grams: 350 })), '{"shippingTemplateId":"T1","itemShippingGrossWeights":[{"itemId":"I1","shippingGrossWeight":350}],"isAsync":false,"channel":2,"byModifyTool":true}');
    assert.equal(JSON.stringify(shippingBody({ templateId: 'T1', itemId: 'I1', grams: 0 })).includes('"shippingGrossWeight":0'), true, 'a weight of 0 is a weight');
    assert.deepEqual(rulesBody({ planId: 'P1', itemIds: ['I1'] }), { logisticsPlanId: 'P1', itemIds: ['I1'], skuIds: [] });
    assert.deepEqual(rulesBody({ planId: 'P1', skuIds: ['S1'] }), { logisticsPlanId: 'P1', itemIds: [], skuIds: ['S1'] });
    assert.deepEqual(TEMPLATES_QUERY, { pageNo: 1, pageSize: 1000 });
    assert.equal(LOGISTICS_PATHS.rules, 'edith:/product/get_delivery_time_rules');
});

// ════════ the registry ════════

test('the registry holds the 物流模板 write to the page\'s form: a plan, type 3 / 4 / 5 with the time each takes, one item or some SKUs, byModifyTool true, isAsync false, no other key', () => {
    const send = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${LOGISTICS}`, body: JSON.stringify(b) });
    const good = { logisticsPlanId: 'P1', deliveryTime: { type: 4, time: '48' }, itemIds: ['I1'], skuIds: [], byModifyTool: true, isAsync: false };
    assert.equal(assertWriteRequest(send(good), 'item.logistics.set').id, 'item.logistics.set');
    assert.equal(assertWriteRequest(send({ ...good, deliveryTime: { type: 3 } }), 'item.logistics.set').id, 'item.logistics.set');
    assert.equal(assertWriteRequest(send({ ...good, itemIds: [], skuIds: Array.from({ length: 10 }, (_, i) => `S${i}`) }), 'item.logistics.set').id, 'item.logistics.set', 'ten SKUs is the limit');
    assert.equal(assertWriteRequest(send({ ...good, deliveryTime: { type: 5, time: '2026/12/31' }, itemIds: [], skuIds: ['S1', 'S2'] }), 'item.logistics.set').id, 'item.logistics.set');
    assert.equal(assertWriteRequest(send({ ...good, deliveryTime: { type: 5, time: '2028/02/29' } }), 'item.logistics.set').id, 'item.logistics.set');
    for (const time of ['2026/12/01', '2026/01/31', '2026/12/31', '2026/04/30']) assert.equal(assertWriteRequest(send({ ...good, deliveryTime: { type: 5, time } }), 'item.logistics.set').id, 'item.logistics.set', time);
    const bad = (over, why) => assert.throws(() => assertWriteRequest(send({ ...good, ...over }), 'item.logistics.set'), refused, why);
    bad({ logisticsPlanId: '' }, 'no plan'); bad({ logisticsPlanId: 'a b' }, 'a spaced plan'); bad({ byModifyTool: false }, 'byModifyTool off'); bad({ byModifyTool: undefined }, 'no byModifyTool');
    bad({ isAsync: true }, 'async'); bad({ isAsync: undefined }, 'no async flag'); bad({ itemIds: [], skuIds: [] }, 'neither'); bad({ skuIds: ['S1'] }, 'both'); bad({ itemIds: ['I1', 'I2'] }, 'two items');
    bad({ itemIds: [], skuIds: Array.from({ length: 11 }, (_, i) => `S${i}`) }, '11 SKUs'); bad({ itemIds: [], skuIds: ['S1', 'S1'] }, 'a SKU twice'); bad({ itemIds: [7] }, 'a numeric id');
    bad({ deliveryTime: undefined }, 'no delivery time'); bad({ deliveryTime: [] }, 'a list'); bad({ deliveryTime: { type: 4 } }, 'hours without time'); bad({ deliveryTime: { type: 4, time: 48 } }, 'a numeric time');
    bad({ deliveryTime: { type: 4, time: '0' } }, 'zero hours'); bad({ deliveryTime: { type: 4, time: '048' } }, 'a padded time'); bad({ deliveryTime: { type: 4, time: '4.5' } }, 'a fraction');
    bad({ deliveryTime: { type: 3, time: '-1' } }, 'today with a time'); bad({ deliveryTime: { type: 5 } }, 'a date without time'); bad({ deliveryTime: { type: 5, time: '2026-12-31' } }, 'a date with dashes');
    bad({ deliveryTime: { type: 5, time: '2026/00/10' } }, 'month 0'); bad({ deliveryTime: { type: 5, time: '2026/10/00' } }, 'day 0'); bad({ deliveryTime: { type: 5, time: '2026/04/31' } }, 'April 31');
    bad({ skuIds: undefined }, 'no SKU list'); bad({ skuIds: 'S1', itemIds: [] }, 'SKU ids as text'); bad({ itemIds: undefined }, 'no item list'); bad({ itemIds: 'I1' }, 'item ids as text'); bad({ itemIds: [], skuIds: [7] }, 'a numeric SKU id');
    bad({ deliveryTime: null }, 'a null delivery time'); bad({ deliveryTime: 'today' }, 'a text delivery time'); bad({ deliveryTime: [3] }, 'a list delivery time');
    bad({ deliveryTime: { type: 5, time: '2026/02/30' } }, 'a day that does not exist'); bad({ deliveryTime: { type: 5, time: '2026/13/01' } }, 'a month that does not exist'); bad({ deliveryTime: { type: 5, time: '2027/02/29' } }, 'not a leap year');
    bad({ deliveryTime: { type: 1, time: '48' } }, 'a legacy type'); bad({ deliveryTime: { type: 7 } }, 'a recharge type'); bad({ deliveryTime: { type: '4', time: '48' } }, 'a text type'); bad({ deliveryTime: { type: 4, time: '48', extra: 1 } }, 'an extra field');
    bad({ force: true }, 'a continue flag'); bad({ confirmDelivery: true }, 'another flag'); bad({ ignoreWarning: true }, 'a third');
    const entry = writeEntry('item.logistics.set');
    assert.deepEqual([entry.risk, entry.undo, entry.live, entry.read], ['buyer-visible', 'self', null, 'item']);
    assert.equal(isReadRequest('POST', LOGISTICS), false);
});

test('the registry holds the 运费模板 write to the page\'s form: a template, one item {itemId, shippingGrossWeight?} with a weight of 0..999999999 grams, isAsync false, channel 2, byModifyTool true', () => {
    const send = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${SHIPPING}`, body: JSON.stringify(b) });
    const good = { shippingTemplateId: 'T1', itemShippingGrossWeights: [{ itemId: 'I1' }], isAsync: false, channel: 2, byModifyTool: true };
    assert.equal(assertWriteRequest(send(good), 'item.shipping_template.set').id, 'item.shipping_template.set');
    for (const w of [0, 350, 999_999_999]) assert.equal(assertWriteRequest(send({ ...good, itemShippingGrossWeights: [{ itemId: 'I1', shippingGrossWeight: w }] }), 'item.shipping_template.set').id, 'item.shipping_template.set', String(w));
    const bad = (over, why) => assert.throws(() => assertWriteRequest(send({ ...good, ...over }), 'item.shipping_template.set'), refused, why);
    bad({ shippingTemplateId: '' }, 'no template'); bad({ shippingTemplateId: 'a b' }, 'a spaced template'); bad({ isAsync: true }, 'async'); bad({ isAsync: undefined }, 'no async'); bad({ channel: 1 }, 'channel 1');
    bad({ channel: undefined }, 'no channel'); bad({ byModifyTool: false }, 'byModifyTool off'); bad({ itemShippingGrossWeights: [] }, 'no item'); bad({ itemShippingGrossWeights: [{ itemId: 'I1' }, { itemId: 'I2' }] }, 'two items');
    bad({ itemShippingGrossWeights: [null] }, 'a null entry'); bad({ itemShippingGrossWeights: ['I1'] }, 'a text entry'); bad({ itemShippingGrossWeights: [[]] }, 'a list entry'); bad({ itemShippingGrossWeights: [{}] }, 'no item id'); bad({ itemShippingGrossWeights: [{ itemId: 7 }] }, 'a numeric item'); bad({ itemShippingGrossWeights: [{ itemId: 'I1', skuId: 'S1' }] }, 'a SKU key');
    bad({ itemShippingGrossWeights: [{ itemId: 'I1', shippingGrossWeight: 1000000000 }] }, 'over the weight'); bad({ itemShippingGrossWeights: [{ itemId: 'I1', shippingGrossWeight: -1 }] }, 'negative weight');
    bad({ itemShippingGrossWeights: [{ itemId: 'I1', shippingGrossWeight: 1.5 }] }, 'a fraction of a gram'); bad({ itemShippingGrossWeights: [{ itemId: 'I1', shippingGrossWeight: '350' }] }, 'a text weight');
    bad({ itemShippingGrossWeights: 'I1' }, 'not a list'); bad({ force: true }, 'a continue flag'); bad({ itemIds: ['I1'] }, 'a key of the other write');
    const entry = writeEntry('item.shipping_template.set');
    assert.deepEqual([entry.risk, entry.undo, entry.live], ['buyer-visible', 'self', null]);
    assert.equal(isReadRequest('POST', SHIPPING), false);
    assert.throws(() => assertWriteRequest(send(good), 'item.logistics.set'), refused, 'the other write\'s path');
});

// ════════ the judgement ════════

test('deliveryMatches: the type, and for hours the text of hours, for a date the day whatever the separators', () => {
    const t = (type, time = null) => ({ type, time, isPresale: false });
    assert.equal(deliveryMatches(t(4, '48'), { type: 4, time: '48' }), true);
    assert.equal(deliveryMatches(t(4, '24'), { type: 4, time: '48' }), false);
    assert.equal(deliveryMatches(t(3), { type: 3 }), true);
    assert.equal(deliveryMatches(t(3, '-1'), { type: 3 }), true);
    assert.equal(deliveryMatches(t(4, '0'), { type: 3 }), false, 'another type is another thing');
    assert.equal(deliveryMatches(t(5, '2026/12/01'), { type: 5, time: '2026/12/01' }), true);
    assert.equal(deliveryMatches(t(5, '2026-12-01'), { type: 5, time: '2026/12/01' }), true);
    assert.equal(deliveryMatches(t(5, '2026/12/1'), { type: 5, time: '2026/12/01' }), true);
    assert.equal(deliveryMatches(t(5, '2026/12/02'), { type: 5, time: '2026/12/01' }), false);
    assert.equal(deliveryMatches(t(5, '1790000000000'), { type: 5, time: '2026/12/01' }), false, 'a form nobody has seen is not a match');
    assert.equal(deliveryMatches(t(5), { type: 5, time: '2026/12/01' }), false);
    assert.equal(deliveryMatches(null, { type: 4, time: '48' }), false);
    assert.equal(deliveryMatches(t(9, '48'), { type: 9, time: '48' }), false, 'an unknown wire type is never a match');
});

test('judgeLogisticsState: the SKUs it touches, or already so, or the page\'s refusals and filters, the plan, the units', () => {
    const j = (o = {}, w = {}, top = {}) => judgeLogisticsState({ sellerFreeze: false, ...stateOf(o), plans: plans(), want: wantA(w), threshold: 15, ...top });
    const a = j();
    assert.deepEqual(a.affected.map((s) => s.skuId), ['S1', 'S2', 'S3']);
    assert.equal(a.units, 3);
    assert.equal(a.plan.planId, 'plan-001');
    assert.match(a.warnings[0], /更改物流模板，可能导致商品售价和发货时间发生变化/);
    assert.match(a.warnings[1], /on sale now/);
    assert.deepEqual(j({}, { skuIds: ['S2'] }).affected.map((s) => s.skuId), ['S2']);
    assert.equal(j({}, { skuIds: ['S2'] }).units, 1);
    assert.equal(j({ item: { buyable: false } }).warnings.length, 1);
    // already so: the plan and the delivery time
    assert.equal(j({}, { wire: { type: 4, time: '48' }, delivery: { kind: 'hours', hours: 48 } }).atDesired, true);
    assert.equal(j({}, { wire: { type: 4, time: '48' }, skuIds: ['S1'] }).atDesired, true);
    assert.equal(j({}, { planId: 'plan-other', wire: { type: 4, time: '48' } }).atDesired, undefined, 'another plan is a change');
    assert.equal(j({ skus: [skuRow('S1'), skuRow('S2', { deliveryTime: { type: 4, time: '24', isPresale: false } }), skuRow('S3')] }, { wire: { type: 4, time: '48' } }).atDesired, undefined, 'one SKU differs');
    assert.equal(j({}, { wire: { type: 4, time: '48' } }, { sellerFreeze: true }).atDesired, true, 'a no-op is a no-op whatever is frozen');
    // reasons about the objects
    assert.match(j({ item: { deleted: true } }).conflict, /item is deleted/);
    assert.match(j({ item: { union_type: 1 } }).conflict, /组合品暂不支持该批量操作/);
    assert.match(j({}, { skuIds: ['NOPE'] }).conflict, /not SKUs of item I1: NOPE \(its SKUs: S1, S2, S3\)/);
    assert.match(j({ skus: [skuRow('S1', { deleted: true }), skuRow('S2')] }, { skuIds: ['S1'] }).conflict, /deleted SKUs: S1/);
    assert.match(j({ skus: threeSkus().map((s) => ({ ...s, deleted: true })) }).conflict, /no SKU this request could change/);
    assert.equal(j({ skus: [skuRow('S1', { deleted: true }), skuRow('S2'), skuRow('S3')] }).affected.length, 2, 'a deleted SKU is left out of an item request');
    // the page's refusals and the modal's filter
    assert.match(j({}, {}, { sellerFreeze: true }).conflict, /您的店铺被冻结，解冻后可发布、编辑商品/);
    assert.match(j({ item: { item_freeze: true } }).conflict, /商品被禁售，不允许编辑，请先解除禁售状态/);
    assert.match(j({ skus: [skuRow('S1', { isChannel: true }), skuRow('S2'), skuRow('S3')] }).conflict, /非自营店的渠道商品不支持修改物流模板 \(S1\)/);
    assert.match(j({ item: { is_item_attend_activity: true } }).conflict, /商品正在参加定金预售活动，不可以修改物流模版和发货时间 \(I1\)/);
    assert.match(j({ item: { is_item_attend_promotion: true } }).conflict, /定金预售活动/);
    assert.match(j({ skus: [skuRow('S1', { isItemAttendPromotion: true }), skuRow('S2'), skuRow('S3')] }, { skuIds: ['S1', 'S2'] }).conflict, /如下商品正在参加定金预售活动，不可以修改物流模版和发货时间 \(S1\)/);
    assert.match(j({ skus: [skuRow('S1', { isItemAttendActivity: true }), skuRow('S2'), skuRow('S3')] }, { skuIds: ['S1'] }).conflict, /\(S1\)/);
    assert.equal(j({ skus: [skuRow('S1', { isItemAttendPromotion: true }), skuRow('S2'), skuRow('S3')] }, { skuIds: ['S2'] }).units, 1, 'a SKU that is not named does not hold the request');
    assert.equal(j({ skus: [skuRow('S1', { isItemAttendPromotion: true }), skuRow('S2'), skuRow('S3')] }).units, 3, 'an item request goes by the item row: the SKU flags are the SKU form\'s filter');
    // the units
    assert.match(j({ item: { sku_count: 16 } }).conflict, /16 units.*more than 15.*asynchronously/);
    assert.equal(j({ item: { sku_count: 15 } }).units, 15);
    assert.match(j({}, { skuIds: ['S1', 'S2', 'S3'], wire: { type: 4, time: '24' } }, { threshold: 2 }).conflict, /3 units.*more than 2/);
    // the plan
    assert.match(j({}, { planId: 'plan-nope' }).conflict, /物流模板 plan-nope is not one of the shop's logistics plans \(get_logistics_info lists 1\)/);
    assert.match(j({}, {}, { plans: readLogisticsPlans(plansAnswer([plan({ legal: false, logisticsMode: '保税' })])) }).conflict, /物流模版 plan-001 为保税类型，与您的店铺类型不符，请修改 \(legal: false\)/);
    assert.match(j({}, {}, { plans: readLogisticsPlans(plansAnswer([plan({ logisticsMode: '三方行邮' })])) }).conflict, /三方行邮 type: the page asks to confirm that the price becomes the tax-included post-tax price/);
    // several problems are all said
    assert.match(j({ item: { item_freeze: true, sku_count: 16 } }, { planId: 'plan-nope' }).conflict, /商品被禁售.*；.*16 units.*；.*plan-nope/);
});

test('judgeDeliveryRule: 现货 from the plan\'s existing rows (当日发货 is timeType 3, hours timeType 4), 预售 only where the plan supports it and within the presale days / dates', () => {
    const r = rules();
    const ok1 = (d, rr = r) => judgeDeliveryRule({ delivery: d, rules: rr, today: TODAY });
    assert.deepEqual(ok1({ kind: 'today' }), { ok: true });
    assert.deepEqual(ok1({ kind: 'hours', hours: 24 }), { ok: true });
    assert.deepEqual(ok1({ kind: 'hours', hours: 48 }), { ok: true });
    assert.match(ok1({ kind: 'hours', hours: 72 }).conflict, /does not offer 72 hours for 现货 \(it offers 24, 48\)/);
    assert.match(ok1({ kind: 'hours', hours: 16 }).conflict, /does not offer 16 hours/, 'the 16 of the 当日发货 row is a cut-off hour, not a number of hours');
    const noToday = rules({ rules: [{ ...clone(FX.rules.rules[0]), existing: [{ timeType: 4, value: 48, isDefault: true }] }] });
    assert.match(ok1({ kind: 'today' }, noToday).conflict, /offers no 当日发货/);
    const noHours = rules({ rules: [{ ...clone(FX.rules.rules[0]), existing: [{ timeType: 3, value: 16, isDefault: true }] }] });
    assert.match(ok1({ kind: 'hours', hours: 24 }, noHours).conflict, /it offers no hour value/);
    // 时段预售: days within min..max (3..15)
    for (const d of [3, 7, 15]) assert.deepEqual(ok1({ kind: 'days', days: d }), { ok: true }, `${d}d`);
    for (const d of [1, 2, 16, 100]) assert.match(ok1({ kind: 'days', days: d }).conflict, /时段预售 \d+ days is outside the plan's 3\.\.15 days/, `${d}d`);
    // 定时预售: a date from today + min to today + max, both ends in
    for (const d of ['2026-10-11', '2026-10-15', '2026-10-23']) assert.deepEqual(ok1({ kind: 'date', date: d }), { ok: true }, d);
    for (const d of ['2026-10-08', '2026-10-10', '2026-10-24', '2027-01-01']) assert.match(ok1({ kind: 'date', date: d }).conflict, /定时预售 \d{4}-\d\d-\d\d is outside the plan's 2026-10-11\.\.2026-10-23 \(today 2026-10-08 \+ 3\.\.15 days\)/, d);
    // the date rule moves with today
    assert.deepEqual(judgeDeliveryRule({ delivery: { kind: 'date', date: '2026-10-24' }, rules: r, today: '2026-10-09' }), { ok: true });
    // the plan does not support 预售 for these ids: the platform's words
    const no = rules({ skuReason: [{ productId: 'S1', code: 2, notSupportPreSaleMsg: '该类目不支持预售' }], itemReason: [] });
    assert.match(ok1({ kind: 'days', days: 5 }, no).conflict, /如下商品不能修改为预售模式 \(S1: 该类目不支持预售\)/);
    assert.match(ok1({ kind: 'date', date: '2026-10-15' }, no).conflict, /不能修改为预售模式/);
    assert.deepEqual(ok1({ kind: 'hours', hours: 48 }, no), { ok: true }, '现货 is not held back by what holds 预售 back');
    assert.match(ok1({ kind: 'days', days: 5 }, rules({ itemReason: [{ code: 9 }] })).conflict, /itemReason: code 9/);
    // a plan with no presale row of that kind
    const onlyRelative = rules({ rules: [{ ...clone(FX.rules.rules[0]), presale: [{ timeType: 4, min: 72, max: 360 }] }] });
    assert.deepEqual(ok1({ kind: 'days', days: 5 }, onlyRelative), { ok: true });
    assert.match(ok1({ kind: 'date', date: '2026-10-15' }, onlyRelative).conflict, /offers no 定时预售/);
    const none = rules({ rules: [{ ...clone(FX.rules.rules[0]), presale: [] }] });
    assert.match(ok1({ kind: 'days', days: 5 }, none).conflict, /offers no 时段预售/);
});

test('judgeShipping: the template must be one the page lists; a template charged by weight asks the weight, any other none; a frozen shop and a union item are refused; already so is nothing to do', () => {
    const tpls = readCarriageTemplates(FX.carriage);
    const j = (o = {}, w = {}, top = {}) => judgeShipping({ sellerFreeze: false, item: stateOf(o).item, templates: tpls, want: { form: 'shipping', itemId: 'I1', skuIds: [], templateId: 'tpl-002', grams: 350, ...w }, threshold: 15, ...top });
    const a = j();
    assert.deepEqual(a.send, { grams: 350 });
    assert.deepEqual(a.before, { templateId: 'tpl-001', grams: 0 });
    assert.equal(a.template.costType, 2);
    assert.match(a.warnings[0], /buyer-visible.*该商品下的所有规格同步更新/);
    // a template not charged by weight sends no weight
    const piece = j({ item: { shipping_template_id: 'tpl-002' } }, { templateId: 'tpl-001', grams: undefined });
    assert.deepEqual(piece.send, {});
    // reasons
    assert.match(j({}, { templateId: 'tpl-404' }).conflict, /运费模板 tpl-404 is not one of the templates the page offers \(list_carriage_template lists 2; --read-current shows their ids\)/);
    assert.match(j({}, { grams: undefined }).conflict, /charged by weight.*give --weight-kg \(the item's weight now: 0 g\)/);
    assert.match(j({}, { templateId: 'tpl-001' }).conflict, /not charged by weight \(costType 1\).*leave --weight-kg out/, 'even when it is already the item\'s template');
    assert.match(j({}, {}, { sellerFreeze: true }).conflict, /您的店铺被冻结，解冻后可发布、编辑商品/);
    assert.match(j({ item: { union_type: 1 } }).conflict, /组合品暂不支持该批量操作/);
    assert.match(j({ item: { deleted: true } }).conflict, /item is deleted/);
    assert.match(j({}, { grams: undefined }, { sellerFreeze: true }).conflict, /店铺被冻结.*；.*charged by weight/);
    // an item freeze is not a page refusal for this modal: a warning
    assert.match(j({ item: { item_freeze: true } }).warnings.join(' '), /item is frozen.*platform may refuse it/);
    assert.equal(j({ item: { item_freeze: true } }).conflict, undefined);
    // already so
    assert.equal(j({ item: { shipping_template_id: 'tpl-002', shipping_gross_weight: 350 } }).atDesired, true);
    assert.equal(j({ item: { shipping_template_id: 'tpl-002', shipping_gross_weight: 400 } }).atDesired, undefined, 'another weight is a change');
    assert.equal(j({ item: { shipping_template_id: 'tpl-001' } }, { templateId: 'tpl-001', grams: undefined }).atDesired, true);
    assert.equal(j({ item: { shipping_template_id: 'tpl-002', shipping_gross_weight: 400 } }, { grams: undefined }).atDesired, true, 'no weight asked, the template is the one');
    assert.equal(j({ item: { shipping_template_id: 'tpl-001' } }, { templateId: 'tpl-001', grams: undefined }, { sellerFreeze: true }).atDesired, true);
    // the limit: one item is one unit
    assert.match(j({}, {}, { threshold: 0 }).conflict, /1 units.*more than 0/);
    assert.deepEqual(j({}, {}, { threshold: 1 }).send, { grams: 350 }, 'one unit is within a limit of one');
});

test('observed / requested / side effects: the plan and the delivery time of each SKU named; the template and the weight of the item', () => {
    const skus = (fn) => { const l = threeSkus(); fn?.(l); return readMaintainSkus({ skusMap: { I1: l } }, 'I1', { logistics: true }); };
    const ids = ['S2', 'S1'];
    assert.deepEqual(requestedAfterLogistics({ affectedIds: ids }), { skusOnPlan: ['S1', 'S2'], skusOnDelivery: ['S1', 'S2'] });
    assert.deepEqual(observedAfterLogistics({ skus: skus(), affectedIds: ids, planId: 'plan-001', wire: { type: 4, time: '48' } }), { skusOnPlan: ['S1', 'S2'], skusOnDelivery: ['S1', 'S2'] });
    assert.deepEqual(observedAfterLogistics({ skus: skus((l) => { l[0].logisticsPlanId = 'x'; l[1].deliveryTime.time = '24'; }), affectedIds: ids, planId: 'plan-001', wire: { type: 4, time: '48' } }), { skusOnPlan: ['S2'], skusOnDelivery: ['S1'] });
    assert.deepEqual(observedAfterLogistics({ skus: skus(), affectedIds: ['S1', 'GONE'], planId: 'plan-001', wire: { type: 4, time: '48' } }), { skusOnPlan: ['S1'], skusOnDelivery: ['S1'] });
    // side effects
    const before = skus();
    assert.deepEqual(logisticsSideEffects({ beforeSkus: before, afterSkus: skus((l) => { l[0].logisticsPlanId = 'p2'; l[0].deliveryTime.time = '24'; }), affectedIds: ['S1'] }), []);
    assert.match(logisticsSideEffects({ beforeSkus: before, afterSkus: skus((l) => { l[0].basePriceInfo.price += 100; }), affectedIds: ['S1'] })[0], /SKU S1: price 1990 → 2090, market price 0 → 0/);
    assert.match(logisticsSideEffects({ beforeSkus: before, afterSkus: skus((l) => { l[0].available = false; }), affectedIds: ['S1'] })[0], /SKU S1: available true → false/);
    assert.match(logisticsSideEffects({ beforeSkus: before, afterSkus: skus((l) => { l[1].logisticsPlanId = 'p2'; }), affectedIds: ['S1'] })[0], /SKU S2: logistics plan plan-001 → p2/);
    assert.match(logisticsSideEffects({ beforeSkus: before, afterSkus: skus((l) => { l[1].deliveryTime = { type: 3, time: null, isPresale: false }; }), affectedIds: ['S1'] })[0], /SKU S2: deliveryTime 4:48 → 3/);
    assert.match(logisticsSideEffects({ beforeSkus: before, afterSkus: skus((l) => { l.pop(); }), affectedIds: ['S1'] })[0], /SKU S3 is gone/);
    assert.match(logisticsSideEffects({ beforeSkus: before, afterSkus: skus((l) => { l.push(skuRow('S4')); }), affectedIds: ['S1'] })[0], /SKU S4 appeared/);
    const want = { templateId: 'tpl-002' };
    assert.deepEqual(requestedAfterShipping({ want, send: { grams: 350 } }), { shippingTemplateId: 'tpl-002', shippingGrossWeight: 350 });
    assert.deepEqual(requestedAfterShipping({ want, send: {} }), { shippingTemplateId: 'tpl-002' });
    const item = readMaintainItem([itemRow({ shipping_template_id: 'tpl-002', shipping_gross_weight: 350 })], 'I1', { shipping: true });
    assert.deepEqual(observedAfterShipping({ item, send: { grams: 350 } }), { shippingTemplateId: 'tpl-002', shippingGrossWeight: 350 });
    assert.deepEqual(observedAfterShipping({ item, send: {} }), { shippingTemplateId: 'tpl-002' });
});

// ════════ the command: 物流模板和发货时间 ════════

test('preview, 物流模板和发货时间: the exact request in the item form and in the SKU form; nothing read, nothing sent', async () => {
    const a = await run({ plan: 'plan-001', delivery: '48h' }, {});
    assert.deepEqual([a.h.seen.length, a.r.executed, a.r.summary.overall, a.r.object, a.r.write.id, a.r.write.risk, a.r.plan, a.r.deliveryTime], [0, false, 'PREVIEW_ONLY', 'item-logistics', 'item.logistics.set', 'buyer-visible', 'plan-001', { type: 4, time: '48' }]);
    assert.deepEqual(a.r.items[0].request.body, { logisticsPlanId: 'plan-001', deliveryTime: { type: 4, time: '48' }, itemIds: ['I1'], skuIds: [], byModifyTool: true, isAsync: false });
    assert.match(a.r.items[0].request.url, /batch_update_logistic_and_delivery_v3$/);
    assert.equal(a.r.items[0].targetKind, 'item-logistics');
    const b = await run({ plan: 'plan-001', delivery: 'today', 'sku-id': 'S1,S2' }, {});
    assert.deepEqual(b.r.items[0].request.body, { logisticsPlanId: 'plan-001', deliveryTime: { type: 3 }, itemIds: [], skuIds: ['S1', 'S2'], byModifyTool: true, isAsync: false });
    assert.deepEqual([b.r.object, b.r.skuIds, b.r.items[0].targetKind, b.h.seen.length], ['sku-logistics', ['S1', 'S2'], 'sku-logistics', 0]);
    const c = await run({ plan: 'plan-001', delivery: '2026-12-01' }, {});
    assert.deepEqual(c.r.items[0].request.body.deliveryTime, { type: 5, time: '2026/12/01' });
});

test('--read-current, 物流模板和发货时间: reads the shop, the item, its SKUs, the plans and the rules (for exactly these ids), shows them and what --execute would do; nothing is sent', async () => {
    const a = await run({ plan: 'plan-001', delivery: '24h', 'read-current': true }, {});
    assert.deepEqual(seq(a.h), ['POST check_freeze', 'POST get_common_config', 'POST search_item_v2', 'POST get_skus_by_item_ids', 'POST get_logistics_info', 'POST get_delivery_time_rules']);
    assert.deepEqual(a.h.seen[5].body, { logisticsPlanId: 'plan-001', itemIds: ['I1'], skuIds: [] });
    assert.equal(a.h.seen[4].rawBody, null, 'get_logistics_info is asked with no body, as the page asks it');
    assert.equal(a.st.writes.length, 0);
    assert.deepEqual([a.r.executed, a.r.summary.overall], [false, 'PREVIEW_ONLY']);
    assert.equal(a.r.current.skus.length, 3);
    assert.deepEqual(a.r.current.skus[0], { skuId: 'S1', available: true, logisticsPlanId: 'plan-001', deliveryTime: { type: 4, time: '48', isPresale: false } });
    assert.deepEqual([a.r.current.listed, a.r.current.buyable, a.r.current.skuCount, a.r.current.syncThreshold, a.r.current.itemFreeze, a.r.current.sellerFreeze], [true, true, 3, 15, false, false]);
    assert.deepEqual(a.r.plans, [{ planId: 'plan-001', logisticsMode: '内贸', legal: true }]);
    assert.deepEqual(a.r.rules.presale, [{ kind: 'relative', minDays: 3, maxDays: 15 }, { kind: 'fixed', minDays: 3, maxDays: 15 }]);
    assert.deepEqual([a.r.executeWould.outcome, a.r.executeWould.skus, a.r.executeWould.units], ['SEND', ['S1', 'S2', 'S3'], 3]);
    // the SKU form asks the rules for the SKUs
    const b = await run({ plan: 'plan-001', delivery: '24h', 'sku-id': 'S2', 'read-current': true }, {});
    assert.deepEqual(b.h.seen[5].body, { logisticsPlanId: 'plan-001', itemIds: [], skuIds: ['S2'] });
    // a no-op reads no rules; a conflict says why
    const c = await run({ plan: 'plan-001', delivery: '48h', 'read-current': true }, {});
    assert.deepEqual([c.r.executeWould.outcome, seq(c.h).length], ['NO_CHANGE_NEEDED', 5]);
    const d = await run({ plan: 'plan-001', delivery: '72h', 'read-current': true }, {});
    assert.deepEqual([d.r.executeWould.outcome, /does not offer 72 hours/.test(d.r.executeWould.why)], ['STATE_CONFLICT', true]);
    assert.equal(d.r.rules.supportPreSale, true, 'the rules that said no are shown');
    for (const x of [a, b, c, d]) assert.equal(JSON.stringify(x.r).includes('SECRET'), false);
    // an item that is not listed
    const p = platform();
    const h = harness((r) => (r.pathname === LISTP ? ok({ items: [], total: 0 }) : p.handler(r)));
    const gone = (await cmd.run(norm({ plan: 'plan-001', delivery: '24h', 'read-current': true }), h.ctx)).result;
    assert.deepEqual([gone.current, gone.executeWould.outcome, 'plans' in gone, 'rules' in gone], [{ listed: false }, 'STATE_CONFLICT', false, false]);
});

test('execute, the item form: freeze, limit, item, SKUs, plans and the rules are read, ONE request, the SKUs read again → VERIFIED_SUCCESS; the undo is the old plan and time', async () => {
    const { r, h, st, out } = await run({ plan: 'plan-001', delivery: '24h', execute: true }, {});
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST get_common_config', 'POST search_item_v2', 'POST get_skus_by_item_ids', 'POST get_logistics_info', 'POST get_delivery_time_rules',
        'POST batch_update_logistic_and_delivery_v3', 'POST get_skus_by_item_ids']);
    assert.equal(h.seen[6].rawBody, '{"logisticsPlanId":"plan-001","deliveryTime":{"type":4,"time":"24"},"itemIds":["I1"],"skuIds":[],"byModifyTool":true,"isAsync":false}');
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['skusOnPlan', 'skusOnDelivery']);
    assert.deepEqual(it.state.skus, { named: 3, units: 3 });
    assert.deepEqual(it.state.buyable, { before: 3, after: 3, of: 3 });
    assert.equal(it.undo, 'xhs item-logistics --item-id I1 --plan plan-001 --delivery 48h --execute (or 2d if it was a 时段预售)');
    assert.deepEqual(st.skus.map((s) => s.deliveryTime.time), ['24', '24', '24']);
    assert.equal(it.targetId, 'I1');
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
});

test('execute, the SKU form: the request names the SKUs and the rules are asked for them; only those change; the undo names them', async () => {
    const { r, h, st } = await run({ plan: 'plan-001', delivery: 'today', 'sku-id': ['S1', 'S3'], execute: true }, {});
    assert.deepEqual(h.seen[5].body, { logisticsPlanId: 'plan-001', itemIds: [], skuIds: ['S1', 'S3'] });
    assert.deepEqual(h.seen[6].body, { logisticsPlanId: 'plan-001', deliveryTime: { type: 3 }, itemIds: [], skuIds: ['S1', 'S3'], byModifyTool: true, isAsync: false });
    assert.deepEqual(st.skus.map((s) => s.deliveryTime.type), [3, 4, 3]);
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.items[0].undo, 'xhs item-logistics --item-id I1 --plan plan-001 --delivery 48h --sku-id S1,S3 --execute (or 2d if it was a 时段预售)');
    assert.equal(r.object, 'sku-logistics');
});

test('execute with the three presale forms and today: each is checked against the rules and each is read back by what it is (type 3, type 4 in hours, type 5 by day)', async () => {
    for (const [delivery, want] of [['5d', { type: 4, time: '120' }], ['2026-10-15', { type: 5, time: '2026/10/15' }], ['today', { type: 3 }], ['48h', { type: 4, time: '48' }]]) {
        const skus = delivery === '48h' ? [skuRow('S1', { deliveryTime: { type: 4, time: '24', isPresale: false } })] : undefined;
        const { r, h } = await run({ plan: 'plan-001', delivery, execute: true }, skus ? { skus, item: itemRow({ sku_count: 1 }) } : {});
        assert.deepEqual(h.seen.find((s) => s.pathname === LOGISTICS).body.deliveryTime, want, delivery);
        assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS', delivery);
    }
});

test('the undo has one command per group of SKUs that had the same plan and time; a form --delivery does not take is said so', async () => {
    const skus = [skuRow('S1'), skuRow('S2', { deliveryTime: { type: 4, time: '24', isPresale: false } }), skuRow('S3', { deliveryTime: { type: 4, time: '72', isPresale: true }, logisticsPlanId: 'plan-000' })];
    const { r } = await run({ plan: 'plan-001', delivery: 'today', execute: true }, { skus });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.items[0].undo, 'xhs item-logistics --item-id I1 --plan plan-001 --delivery 48h --sku-id S1 --execute (or 2d if it was a 时段预售)'
        + '   then   xhs item-logistics --item-id I1 --plan plan-001 --delivery 24h --sku-id S2 --execute (or 1d if it was a 时段预售)'
        + '   then   xhs item-logistics --item-id I1 --plan plan-000 --delivery 72h --sku-id S3 --execute (or 3d if it was a 时段预售)');
    const odd = await run({ plan: 'plan-001', delivery: 'today', execute: true }, { skus: [skuRow('S1', { deliveryTime: { type: 5, time: '2026/12/01', isPresale: true } }), skuRow('S2', { deliveryTime: { type: 8, time: '2026/12/01' } }),
        skuRow('S3', { deliveryTime: { type: 4, time: 'soon', isPresale: false } })] });
    assert.match(odd.r.items[0].undo, /--delivery 2026-12-01 --sku-id S1 --execute/);
    assert.match(odd.r.items[0].undo, /SKU S2: deliveryTime type 8 is not a form --delivery takes — put it back in the page/);
    assert.match(odd.r.items[0].undo, /SKU S3: deliveryTime type 4 is not a form --delivery takes/, 'hours that are not a number of hours');
});

test('the undo of a SKU that was on 当日发货 is --delivery today, without the 时段预售 alternative', async () => {
    const { r } = await run({ plan: 'plan-001', delivery: '24h', execute: true }, { skus: [skuRow('S1', { deliveryTime: { type: 3, isPresale: false } })], item: itemRow({ sku_count: 1 }) });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.items[0].undo, 'xhs item-logistics --item-id I1 --plan plan-001 --delivery today --execute');
});

test('already so → NO_CHANGE_NEEDED and nothing is written, and the rules are not even read', async () => {
    const { r, st, out, h } = await run({ plan: 'plan-001', delivery: '48h', execute: true }, {});
    assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    assert.equal(h.seen.some((s) => s.pathname === RULES), false);
});

test('refused before sending (STATE_CONFLICT) with the page\'s words, nothing written', async () => {
    const cases = [
        [{ plan: 'plan-001', delivery: '24h' }, { freeze: true }, /店铺被冻结/], [{ plan: 'plan-001', delivery: '24h' }, { item: itemRow({ item_freeze: true }) }, /商品被禁售/],
        [{ plan: 'plan-001', delivery: '24h' }, { item: itemRow({ union_type: 1 }) }, /组合品暂不支持该批量操作/], [{ plan: 'plan-001', delivery: '24h' }, { item: itemRow({ is_item_attend_activity: true }) }, /定金预售活动/],
        [{ plan: 'plan-001', delivery: '24h', 'sku-id': 'S1' }, { skus: [skuRow('S1', { isItemAttendPromotion: true }), skuRow('S2'), skuRow('S3')] }, /\(S1\)/],
        [{ plan: 'plan-001', delivery: '24h' }, { skus: [skuRow('S1', { isChannel: true }), skuRow('S2'), skuRow('S3')] }, /非自营店的渠道商品/],
        [{ plan: 'plan-nope', delivery: '24h' }, {}, /plan-nope is not one of the shop's logistics plans/],
        [{ plan: 'plan-001', delivery: '24h' }, { plans: [plan({ legal: false })] }, /与您的店铺类型不符/], [{ plan: 'plan-001', delivery: '24h' }, { plans: [plan({ logisticsMode: '三方行邮' })] }, /三方行邮/],
        [{ plan: 'plan-001', delivery: '72h' }, {}, /does not offer 72 hours/], [{ plan: 'plan-001', delivery: '1d' }, {}, /outside the plan's 3\.\.15 days/],
        [{ plan: 'plan-001', delivery: '2026-10-09' }, {}, /outside the plan's 2026-10-11\.\.2026-10-23/],
        [{ plan: 'plan-001', delivery: '5d' }, { rules: { ...clone(FX.rules), skuReason: [{ productId: 'S1', code: 2, notSupportPreSaleMsg: '该类目不支持预售' }] } }, /不能修改为预售模式 \(S1: 该类目不支持预售\)/],
        [{ plan: 'plan-001', delivery: '24h' }, { item: itemRow({ sku_count: 16 }) }, /16 units/], [{ plan: 'plan-001', delivery: '24h' }, { threshold: '2' }, /3 units.*more than 2/],
        [{ plan: 'plan-001', delivery: '24h', 'sku-id': 'NOPE' }, {}, /not SKUs of item I1/],
    ];
    for (const [opts, cfg, re] of cases) {
        const { r, st, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], String(re));
        assert.match(r.items[0].detail, re);
    }
});

test('an item that is not in the list is a conflict: the plans and the rules are not read', async () => {
    const p = platform();
    const h = harness((r) => (r.pathname === LISTP ? ok({ items: [], total: 0 }) : p.handler(r)));
    const { result } = await cmd.run(norm({ plan: 'plan-001', delivery: '24h', execute: true }), h.ctx);
    assert.equal(result.items[0].outcome, 'STATE_CONFLICT');
    assert.match(result.items[0].detail, /not in the 商品管理 list/);
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST get_common_config', 'POST search_item_v2']);
});

test('an ok answer with failure rows is read back all the same: applied anyway → OBSERVED_DESIRED_STATE; not → FAILED with the platform\'s words (never the names)', async () => {
    const fail = [{ id: 'S1', name: 'SECRET-SKU-NAME', message: '所选物流模板不支持该发货时间', extendAttrs: { errCode: '311', difAmount: 12345 } }];
    const moved = await run({ plan: 'plan-001', delivery: '24h', execute: true }, { failData: fail });
    assert.equal(moved.r.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(moved.r.items[0].detail, /reported a failure for the object \(S1: 所选物流模板不支持该发货时间 \[311\]\)/);
    const still = await run({ plan: 'plan-001', delivery: '24h', execute: true }, { failData: fail, apply: 'ignore' });
    assert.equal(still.r.items[0].outcome, 'FAILED');
    assert.match(still.r.items[0].detail, /refused the object: S1: .* \[311\]; the read-back shows the requested state was not reached/);
    for (const x of [moved, still]) {
        assert.equal(JSON.stringify(x.r).includes('SECRET'), false);
        assert.equal(JSON.stringify(x.r).includes('12345'), false);
        assert.equal(x.st.writes.length, 1);
    }
});

test('a platform that says ok without applying it, or applies only part of it → ACCEPTED_UNVERIFIED with the SKUs that did not follow, and the recheck read; one that says no → FAILED', async () => {
    const ignored = await run({ plan: 'plan-001', delivery: '24h', execute: true }, { apply: 'ignore' });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['skusOnDelivery', ['S1', 'S2', 'S3'], []]]);
    assert.match(ignored.r.items[0].recheck, /xhs item --item-id I1 .*logisticsPlanId and deliveryTime/);
    assert.equal(ignored.out.exitCode, 1);
    const part = await run({ plan: 'plan-001', delivery: '24h', execute: true }, { apply: 'first' });
    assert.equal(part.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(part.r.items[0].readBack.mismatched[0].observed, ['S1']);
    const no = await run({ plan: 'plan-001', delivery: '24h', execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
});

test('the plan change moving the price or the shelf switch of a SKU, or the plan of one that was not named → CHANGED_WITH_SIDE_EFFECT, with what moved', async () => {
    const a = await run({ plan: 'plan-002', delivery: '24h', execute: true }, { moveOthers: true, plans: [plan(), plan({ planId: 'plan-002' })] });
    assert.equal(a.r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(a.r.items[0].readBack.sideEffects.join(' | '), /SKU S1: price 1990 → 2090.*SKU S1: available true → false/);
    const b = await run({ plan: 'plan-002', delivery: '24h', 'sku-id': 'S1', execute: true }, { moveOthers: true, plans: [plan(), plan({ planId: 'plan-002' })] });
    assert.equal(b.r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(b.r.items[0].readBack.sideEffects.join(' | '), /SKU S2: logistics plan plan-001 → plan-elsewhere/);
});

test('rules, plans or the SKU rows that cannot be read stop the write before anything is sent', async () => {
    const noPlan = skuRow('S1'); delete noPlan.logisticsPlanId;
    const cfgs = [
        { rules: { itemReason: [], skuReason: [], rules: [] } }, { rules: { ...clone(FX.rules), rules: [{ presale: [] }] } }, { rules: {} }, { plans: [{ planId: 'x' }] },
        { skus: [noPlan, skuRow('S2'), skuRow('S3')] }, { config: ok({ response: { success: true }, configInfo: { SYNC_BATCH_THRESHOLD: 'many' } }) }, { item: (() => { const x = itemRow(); delete x.is_item_attend_activity; return x; })() },
    ];
    for (const cfg of cfgs) {
        const { r, st } = await run({ plan: 'plan-001', delivery: '24h', execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0], JSON.stringify(cfg).slice(0, 70));
        assert.match(r.items[0].detail, /could not be read/);
    }
});

test('an answer that carries a task id although the request is the synchronous form: accepted, not verified', async () => {
    const { r } = await run({ plan: 'plan-001', delivery: '24h', execute: true }, { task: 'TASK-3' });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /task id \(TASK-3\).*task-history --task-id TASK-3/);
});

// ════════ the command: 运费模板 ════════

test('preview, 运费模板: the exact request, with the weight in grams when given; nothing read, nothing sent', async () => {
    const a = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35' }, {});
    assert.deepEqual(a.r.items[0].request.body, { shippingTemplateId: 'tpl-002', itemShippingGrossWeights: [{ itemId: 'I1', shippingGrossWeight: 350 }], isAsync: false, channel: 2, byModifyTool: true });
    assert.deepEqual([a.h.seen.length, a.r.object, a.r.write.id, a.r.shippingTemplate, a.r.weightKg, a.r.grams, a.r.items[0].targetKind], [0, 'item-shipping-template', 'item.shipping_template.set', 'tpl-002', '0.350', 350, 'item-shipping-template']);
    assert.match(a.r.units.wire, /grams \(floor\(kg × 1000\)/);
    const b = await run({ 'shipping-template': 'tpl-001' }, {});
    assert.deepEqual(b.r.items[0].request.body.itemShippingGrossWeights, [{ itemId: 'I1' }]);
    assert.equal('weightKg' in b.r, false);
});

test('--read-current, 运费模板: reads the shop, the item and the templates (their ids and cost types), says what --execute would do; nothing is sent', async () => {
    const a = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', 'read-current': true }, {});
    assert.deepEqual(seq(a.h), ['POST check_freeze', 'POST get_common_config', 'POST search_item_v2', 'GET list_carriage_template']);
    assert.deepEqual(a.h.seen[3].query, { pageNo: '1', pageSize: '1000' });
    assert.equal(a.st.writes.length, 0);
    assert.deepEqual(a.r.templates, [{ templateId: 'tpl-001', costType: 1 }, { templateId: 'tpl-002', costType: 2 }]);
    assert.deepEqual(a.r.current, { listed: true, shippingTemplateId: 'tpl-001', shippingGrossWeightGrams: 0, itemFreeze: false, sellerFreeze: false });
    assert.deepEqual([a.r.executeWould.outcome, a.r.executeWould.templateId, a.r.executeWould.grams], ['SEND', 'tpl-002', 350]);
    const b = await run({ 'shipping-template': 'tpl-001', 'read-current': true }, {});
    assert.equal(b.r.executeWould.outcome, 'NO_CHANGE_NEEDED');
    const c = await run({ 'shipping-template': 'tpl-002', 'read-current': true }, {});
    assert.equal(c.r.executeWould.outcome, 'STATE_CONFLICT');
    assert.equal(JSON.stringify(a.r).includes('SECRET'), false, 'the template rows carry the seller\'s id and name and the creator: none is read');
});

test('execute, 运费模板 charged by weight: the shop, the limit, the item and the templates are read, ONE request with the weight in grams, the item read again → VERIFIED_SUCCESS; the undo is the old template', async () => {
    const { r, h, st, out } = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, {});
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST get_common_config', 'POST search_item_v2', 'GET list_carriage_template', 'POST batch_update_shipping_template_v3', 'POST search_item_v2']);
    assert.equal(h.seen[4].rawBody, '{"shippingTemplateId":"tpl-002","itemShippingGrossWeights":[{"itemId":"I1","shippingGrossWeight":350}],"isAsync":false,"channel":2,"byModifyTool":true}');
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['shippingTemplateId', 'shippingGrossWeight']);
    assert.deepEqual(it.state.template, { before: 'tpl-001', after: 'tpl-002' });
    assert.deepEqual(it.state.weight, { before: 0, after: 350, units: 'grams' });
    assert.equal(it.undo, 'xhs item-logistics --item-id I1 --shipping-template tpl-001 --execute');
    assert.equal(r.write.id, 'item.shipping_template.set');
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
});

test('execute, 运费模板 not charged by weight: no weight is sent or read back; the undo of a weighted old template carries the old weight in kg', async () => {
    const a = await run({ 'shipping-template': 'tpl-001', execute: true }, { item: itemRow({ shipping_template_id: 'tpl-002', shipping_gross_weight: 1250 }) });
    assert.equal(a.h.seen.find((s) => s.pathname === SHIPPING).rawBody, '{"shippingTemplateId":"tpl-001","itemShippingGrossWeights":[{"itemId":"I1"}],"isAsync":false,"channel":2,"byModifyTool":true}');
    assert.equal(a.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(a.r.items[0].readBack.matched, ['shippingTemplateId']);
    assert.equal(a.r.items[0].undo, 'xhs item-logistics --item-id I1 --shipping-template tpl-002 --weight-kg 1.250 --execute');
    const gone = await run({ 'shipping-template': 'tpl-001', execute: true }, { item: itemRow({ shipping_template_id: 'tpl-gone' }) });
    assert.match(gone.r.items[0].undo, /the old 运费模板 tpl-gone is not one of the templates the page offers now/);
    const none = await run({ 'shipping-template': 'tpl-001', execute: true }, { item: itemRow({ shipping_template_id: '' }) });
    assert.match(none.r.items[0].undo, /had no 运费模板 before/);
});

test('an item that is not in the list is a conflict: the templates are not read; one that is gone after the write cannot be read back → accepted, not verified', async () => {
    const p = platform();
    const h = harness((r) => (r.pathname === LISTP ? ok({ items: [], total: 0 }) : p.handler(r)));
    const { result } = await cmd.run(norm({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }), h.ctx);
    assert.equal(result.items[0].outcome, 'STATE_CONFLICT');
    assert.match(result.items[0].detail, /not in the 商品管理 list/);
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST get_common_config', 'POST search_item_v2']);
    const m = harness((r) => (r.pathname === LISTP ? ok({ items: [], total: 0 }) : p.handler(r)));
    const cur = (await cmd.run(norm({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', 'read-current': true }), m.ctx)).result;
    assert.deepEqual([cur.current, cur.executeWould.outcome, cur.templates], [{ listed: false }, 'STATE_CONFLICT', []]);
    const g = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, { hideAfter: true });
    assert.equal(g.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(g.r.items[0].detail, /read-back failed \(the item is not in the list any more\)/);
});

test('the list is an index that lags: the read-back waits and reads again (only reads), then agrees; one that never catches up is accepted, not verified', async () => {
    const a = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, { lag: 1 });
    assert.equal(a.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(a.r.items[0].readBack.reads, 2);
    assert.deepEqual(a.h.sleeps, [2000]);
    assert.equal(a.st.writes.length, 1);
    const b = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, { lag: 9 });
    assert.equal(b.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(b.st.writes.length, 1);
    assert.deepEqual(b.h.sleeps, [2000, 2000, 2000]);
    assert.match(b.r.items[0].recheck, /xhs item --item-id I1 --raw/);
});

test('already so → NO_CHANGE_NEEDED, nothing written; refused before sending (STATE_CONFLICT), nothing written', async () => {
    const a = await run({ 'shipping-template': 'tpl-001', execute: true }, {});
    assert.deepEqual([a.r.items[0].outcome, a.st.writes.length, a.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    const b = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, { item: itemRow({ shipping_template_id: 'tpl-002', shipping_gross_weight: 350 }) });
    assert.deepEqual([b.r.items[0].outcome, b.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const cases = [
        [{ 'shipping-template': 'tpl-404' }, {}, /not one of the templates the page offers/], [{ 'shipping-template': 'tpl-002' }, {}, /charged by weight.*give --weight-kg/],
        [{ 'shipping-template': 'tpl-001', 'weight-kg': '1' }, { item: itemRow({ shipping_template_id: 'tpl-002' }) }, /not charged by weight/],
        [{ 'shipping-template': 'tpl-002', 'weight-kg': '1' }, { freeze: true }, /店铺被冻结/], [{ 'shipping-template': 'tpl-002', 'weight-kg': '1' }, { item: itemRow({ union_type: 1 }) }, /组合品暂不支持该批量操作/],
    ];
    for (const [opts, cfg, re] of cases) {
        const { r, st, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], String(re));
        assert.match(r.items[0].detail, re);
    }
});

test('an ok answer with failure rows is read back all the same; one that is not applied → ACCEPTED_UNVERIFIED; the platform\'s no → FAILED', async () => {
    const fail = [{ id: 'I1', name: 'SECRET-ITEM-NAME', message: '运费模板不适用', extendAttrs: { errCode: '320', difAmount: 777 } }];
    const moved = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, { failData: fail });
    assert.equal(moved.r.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    const still = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, { failData: fail, apply: 'ignore' });
    assert.equal(still.r.items[0].outcome, 'FAILED');
    assert.match(still.r.items[0].detail, /refused the object: I1: 运费模板不适用 \[320\]/);
    for (const x of [moved, still]) {
        assert.equal(JSON.stringify(x.r).includes('SECRET'), false);
        assert.equal(JSON.stringify(x.r).includes('777'), false);
    }
    const ignored = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, { apply: 'ignore' });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.mismatched.map((m) => m.field), ['shippingTemplateId', 'shippingGrossWeight']);
    const no = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.equal(no.r.items[0].outcome, 'FAILED');
    const task = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, { task: 'TASK-5' });
    assert.equal(task.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
});

test('the templates or the item row that cannot be read stop the write before anything is sent', async () => {
    const noShip = itemRow(); delete noShip.shipping_gross_weight;
    const cfgs = [
        { templatesAnswer: ok({ success: true }) }, { templatesAnswer: ok({ success: false, templates: [] }) }, { templatesAnswer: ok({ templates: [{ templateId: 'tpl-002' }] }) },
        { templatesAnswer: { code: 500, success: false, msg: '服务繁忙', data: null } }, { item: noShip },
    ];
    for (const cfg of cfgs) {
        const { r, st } = await run({ 'shipping-template': 'tpl-002', 'weight-kg': '0.35', execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0], JSON.stringify(cfg).slice(0, 70));
        assert.match(r.items[0].detail, /could not be read/);
    }
});

// ════════ both forms ════════

test('every request is made as itemark; direct HTTP is refused without the acceptance flag, nothing is sent without --execute or twice; usage is checked first', async () => {
    for (const opts of [{ plan: 'plan-001', delivery: '24h' }, { 'shipping-template': 'tpl-002', 'weight-kg': '0.35' }]) {
        const p = platform();
        const h = harness(p.handler);
        const apps = [];
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => {
            const t = make(...a);
            const request = t.request.bind(t);
            t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
            return t;
        };
        await cmd.run(norm({ ...opts, execute: true }), h.ctx);
        assert.deepEqual([...new Set(apps)], ['itemark']);
        assert.equal(p.st.writes.length, 1);
        for (const extra of [{ transport: 'http' }]) {
            const q = harness(() => { throw new Error('nothing should be sent'); });
            await assert.rejects(() => cmd.run(norm({ ...opts, execute: true, ...extra }), q.ctx), usage);
            assert.deepEqual([q.seen.length, q.notes], [0, []]);
        }
        const q = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run(norm({ ...opts, 'read-current': true, execute: true }), q.ctx), usage);
        await assert.rejects(() => cmd.run(norm({ ...opts, 'read-current': true, transport: 'http' }), q.ctx), usage);
        assert.equal(q.seen.length, 0);
    }
    const bad = [{}, { plan: 'plan-001' }, { delivery: '24h' }, { plan: 'plan-001', delivery: 'soon' }, { 'weight-kg': '1' }, { 'shipping-template': 'tpl-002', 'sku-id': 'S1' },
        { plan: 'plan-001', delivery: '24h', 'shipping-template': 'tpl-002' }, { 'shipping-template': 'tpl-002', 'weight-kg': '1.2345' }, { plan: 'plan-001', delivery: '24h', 'sku-id': 'S1,S1' }];
    for (const opts of bad) {
        const q = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ 'item-id': 'I1', ...opts, ...(typeof opts['sku-id'] === 'string' ? { 'sku-id': [opts['sku-id']] } : {}), execute: true }, q.ctx), usage, JSON.stringify(opts));
        assert.equal(q.seen.length, 0);
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['item-logistics'], ['item-logistics', '--item-id', 'I1'], ['item-logistics', '--item-id', 'I1', '--plan', 'P1'], ['item-logistics', '--item-id', 'I1', '--plan', 'P1', '--delivery', 'soon'],
            ['item-logistics', '--item-id', 'I1', '--shipping-template', 'T1', '--sku-id', 'S1']]) assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        const pre = await cli(['item-logistics', '--item-id', 'I1', '--plan', 'P1', '--delivery', '5d', '--sku-id', 'S1,S2'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { logisticsPlanId: 'P1', deliveryTime: { type: 4, time: '120' }, itemIds: [], skuIds: ['S1', 'S2'], byModifyTool: true, isAsync: false });
        const pre2 = await cli(['item-logistics', '--item-id', 'I1', '--shipping-template', 'T1', '--weight-kg', '0.35'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.deepEqual(JSON.parse(pre2.stdout).items[0].request.body.itemShippingGrossWeights, [{ itemId: 'I1', shippingGrossWeight: 350 }]);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  item-logistics /);
        assert.match((await cli(['item-logistics', '--help'], {})).stdout, /xhs item-logistics/);
    } finally { await chrome.close(); }
});
