// The pure module of the "other ways to ship" commands (src/ark/order-ship-more.mjs) on its own: what the caller types, what the order detail may look like (every shape the platform could
// change is a SCHEMA_MISMATCH, nothing is guessed), the page's gates in its words, the carriers, the merge groups, the sender addresses, the services and their prices, the pickup rows,
// the read-back helpers, the masks and the write guard's checks called directly (the registry runs them after the key list; here they stand alone). The commands' own tests drive the same
// functions through a simulated platform; these pin the edges both sides of each boundary.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_SKUS, MAX_WAYBILLS, MERGE_MAX_ORDERS, MERGE_PROMPTS, ONLINE_PROMPTS, allShippedAs, carriersBody, checkCarrier, checkHours, checkIdList, checkNumber, checkWeight, chooseSlot, commonConflict,
    explainPrompt, failedOrderIds, failureOfData, judgeMergeGroup, judgeMergeOrders, judgeOnlineMerge, judgeOnlineOrder, judgeReship, judgeSupplement, judgeVirtual, lateNote, maskMoreRequest,
    maskNumbers, mergeDeliveryProblem, observedShipped, onlineMergeProblem, onlineSingleProblem, onlineSplitProblem, optionsDigest, othersMoved, parseOnlineParts, parseSupplementWaybills,
    payableOf, readAddresses, readCarriers, readDeliveries, readMergeGroups, readOrder, readPickupRows, readServices, readUnshipped, reshipProblem, serviceView, skuConflict, skuFacts,
    senderSecrets, supplementProblem, unknownCarrier, unshippedConflict, virtualRechargeProblem, weightConflict,
} from '../src/ark/order-ship-more.mjs';
import { finishRows, withMoreReader } from '../src/commands/order-ship-more-read.mjs';
import { mismatch, usage } from './support/http-harness.mjs';
import { A1, A2, A3, NEW_NO, NO1, PKG, PKG2, SELLER, address, detailOf, order, pickup, service, sku } from './support/order-ship-more-platform.mjs';

const TODAY = '2026-10-08';
const wire = (o = {}, over = {}) => detailOf(order(PKG, o), over);
const read = (o = {}, over = {}) => readOrder(wire(o, over), PKG);
const mut = (fn, o = {}) => { const p = wire(o); fn(p); return p; };
const ids = (n, prefix = 'S') => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

// ════════ what the caller types ════════

test('id lists: at least 1, at most 200, each id once, letters digits - and _', () => {
    assert.deepEqual(checkIdList(['a']), ['a']);
    assert.throws(() => checkIdList([]), (e) => usage(e) && /needs at least 1 package id \(/.test(e.message));
    assert.throws(() => checkIdList(undefined), usage);
    assert.equal(checkIdList(ids(200)).length, 200);
    assert.throws(() => checkIdList(ids(201)), (e) => usage(e) && /lists 201 package ids; at most 200/.test(e.message));
    assert.throws(() => checkIdList(['a', 'a']), (e) => usage(e) && /lists a twice/.test(e.message));
    assert.throws(() => checkIdList(['a b']), usage);
    assert.throws(() => checkIdList([5]), usage);
    assert.throws(() => checkIdList(['a'], { min: 2 }), (e) => usage(e) && /needs at least 2 package ids/.test(e.message));
    assert.equal(checkIdList(['a', 'b'], { min: 2, max: 2 }).length, 2);
    assert.throws(() => checkIdList(['a', 'b', 'c'], { min: 2, max: 2, flag: '--x', what: 'thing' }), (e) => usage(e) && /--x lists 3 things; at most 2/.test(e.message));
});

test('a carrier code is letters of any script, digits, _ - #; selfdelivery is the 无物流发货 form; a waybill number has no spaces and at most 64 characters (counted as characters)', () => {
    assert.equal(checkCarrier('zto'), 'zto');
    assert.equal(checkCarrier('小飞侠速递'), '小飞侠速递');
    assert.equal(checkCarrier('shunfeng#2'), 'shunfeng#2');
    for (const bad of [undefined, '', 'a b', 'a/b', 5, 'x'.repeat(41)]) assert.throws(() => checkCarrier(bad), usage, String(bad));
    assert.throws(() => checkCarrier('selfdelivery'), (e) => usage(e) && /无物流发货/.test(e.message));
    assert.equal(checkNumber('N'.repeat(64)).length, 64);
    assert.throws(() => checkNumber('N'.repeat(65)), (e) => usage(e) && /is 65 characters; at most 64/.test(e.message));
    assert.equal(checkNumber('😀'.repeat(64)).length, 128, '64 characters of two code units each');
    assert.throws(() => checkNumber('😀'.repeat(65)), usage);
    for (const bad of [undefined, '', 'a b', 'a\tb']) assert.throws(() => checkNumber(bad), usage, JSON.stringify(bad));
});

test('--waybill: the shortest valid forms, and each way to be one character short of valid', () => {
    assert.deepEqual(parseSupplementWaybills(['z/N:S']), [{ companyCode: 'z', expressNo: 'N', skus: [{ skuId: 'S', quantity: 1 }] }]);
    assert.deepEqual(parseSupplementWaybills(['zto/N:S1,S2x3']), [{ companyCode: 'zto', expressNo: 'N', skus: [{ skuId: 'S1', quantity: 1 }, { skuId: 'S2', quantity: 3 }] }]);
    assert.deepEqual(parseSupplementWaybills(['zto/AB:S']), [{ companyCode: 'zto', expressNo: 'AB', skus: [{ skuId: 'S', quantity: 1 }] }]);
    for (const [why, bad] of [['no number', 'zto/:S'], ['no SKU', 'zto/N:'], ['no carrier', '/N:S'], ['no slash', 'ztoN:S'], ['no colon', 'zto/NS'], ['a colon before the slash', 'zto:N/S']]) {
        assert.throws(() => parseSupplementWaybills([bad]), (e) => usage(e) && /is not <carrier>\/<number>:<sku>/.test(e.message), why);
    }
    assert.throws(() => parseSupplementWaybills(Array.from({ length: 11 }, (_, i) => `zto/N${i}:S`)), (e) => usage(e) && /has 11 waybills; the drawer takes 10 at most/.test(e.message));
    assert.equal(parseSupplementWaybills(Array.from({ length: 10 }, (_, i) => `zto/N${i}:S`)).length, 10);
    assert.equal(MAX_WAYBILLS, 10);
});

test('weights and slots: above 0 with one decimal up to 1000 kg; a slot starts at 0..23 and ends after it, at most 24', () => {
    assert.equal(checkWeight('1000'), 1000);
    assert.equal(checkWeight(1.5), 1.5);
    assert.throws(() => checkWeight('1000.1'), (e) => usage(e) && /is not a parcel/.test(e.message));
    assert.throws(() => checkWeight(0), (e) => usage(e) && /must be above 0/.test(e.message), 'a number 0 is "above 0", not "required"');
    assert.throws(() => checkWeight(undefined), (e) => usage(e) && /is required/.test(e.message));
    assert.throws(() => checkWeight('-1'), usage);
    assert.deepEqual(checkHours('23-24'), { hourStart: 23, hourEnd: 24 });
    assert.deepEqual(checkHours('0-24'), { hourStart: 0, hourEnd: 24 });
    assert.deepEqual(checkHours('9 - 14'), { hourStart: 9, hourEnd: 14 });
    for (const bad of ['23-25', '24-25', '24-24', '9-9', '9-8', '9', 'a-b', '', undefined, '9-14-16']) assert.throws(() => checkHours(bad), usage, String(bad));
});

test('--part / --skus: the default weight is needed only by a parcel without its own; counts are checked at their edges', () => {
    // no list at all and an empty list are the same thing: every SKU not shipped yet
    assert.deepEqual(parseOnlineParts({ skus: [], weight: '1' }), [{ skuIds: null, weight: 1 }]);
    assert.deepEqual(parseOnlineParts({ parts: [], weight: '1' }), [{ skuIds: null, weight: 1 }]);
    assert.deepEqual(parseOnlineParts({ skus: [A1], weight: '1' }), [{ skuIds: [A1], weight: 1 }], 'one SKU is a parcel');
    assert.equal(parseOnlineParts({ parts: ids(10), weight: '1' }).length, 10);
    assert.throws(() => parseOnlineParts({ parts: ids(11), weight: '1' }), (e) => usage(e) && /has 11 parcels; at most 10/.test(e.message));
    // a part whose text starts with the colon has no SKUs
    assert.throws(() => parseOnlineParts({ parts: [':1.5'], weight: '1' }), (e) => usage(e) && /SKUs: ""/.test(e.message));
    assert.throws(() => parseOnlineParts({ parts: [':abc'], weight: '1' }), (e) => usage(e) && /--part #1 weight/.test(e.message), 'the text after the colon is its weight even when no SKU stands before it');
    // a part's own weight is read after the last colon
    assert.deepEqual(parseOnlineParts({ parts: [`${A1}:2`], weight: '1' }), [{ skuIds: [A1], weight: 2 }]);
    assert.throws(() => parseOnlineParts({ parts: [A1] }), (e) => usage(e) && /--weight is required/.test(e.message), 'a parcel without its own weight needs the default');
    assert.throws(() => parseOnlineParts({ skus: [A1] }), usage);
    assert.throws(() => parseOnlineParts({}), usage);
});

// ════════ the requests ════════

test('the carrier-list body leaves out what the order does not state (JSON drops it)', () => {
    assert.deepEqual(Object.keys(carriersBody({ sendFrom: '001', packageIds: [PKG] })), ['send_from', 'package_id_list']);
    assert.deepEqual(Object.keys(carriersBody({ sendFrom: '001', packageIds: [PKG], planInfoId: '' })), ['send_from', 'package_id_list']);
    assert.deepEqual(Object.keys(carriersBody({ sendFrom: '001', packageIds: [PKG], planInfoId: 'PLAN-1' })), ['send_from', 'package_id_list', 'plan_info_id']);
    assert.deepEqual(Object.keys(carriersBody({ sendFrom: null, packageIds: [PKG] })), ['package_id_list']);
});

// ════════ the order detail: every shape the platform could change is a SCHEMA_MISMATCH ════════

test('readOrder / readDeliveries: a field that is there but of another type, a list that is missing, a row that is not an object — each is SCHEMA_MISMATCH, never a default', () => {
    const first = (p) => p.delivery_packages[0];
    const BAD = [
        ['delivery_packages missing', (p) => { delete p.delivery_packages; }],
        ['delivery_packages a text', (p) => { p.delivery_packages = 'x'; }],
        ['a delivery package that is null', (p) => { p.delivery_packages = [null]; }],
        ['a delivery package without an id', (p) => { delete first(p).delivery_package_id; }],
        ['a delivery package with an empty id', (p) => { first(p).delivery_package_id = ''; }],
        ['a delivery package id that is a number', (p) => { first(p).delivery_package_id = 5; }],
        ['two delivery packages with one id', (p) => { p.delivery_packages.push({ ...first(p) }); }],
        ['a delivery package status that is a text', (p) => { first(p).status = '4'; }],
        ['a delivery package without a SKU list', (p) => { delete first(p).skus; }],
        ['a delivery SKU that is null', (p) => { first(p).skus = [null]; }],
        ['a delivery SKU without an id', (p) => { delete first(p).skus[0].sku_id; }],
        ['a delivery SKU with an empty id', (p) => { first(p).skus[0].sku_id = ''; }],
        ['a delivery SKU without shipped', (p) => { delete first(p).skus[0].shipped; }],
        ['shipped a text', (p) => { first(p).skus[0].shipped = 'false'; }],
        ['can_ship a text', (p) => { first(p).skus[0].can_ship = 'true'; }],
        ['after_sale_status a text', (p) => { first(p).skus[0].after_sale_status = 'x'; }],
        ['after_sale_status a decimal', (p) => { first(p).skus[0].after_sale_status = 1.5; }],
        ['electronic_pick_status a text', (p) => { first(p).skus[0].electronic_pick_status = 'x'; }],
        ['support_no_logistics_delivery a text', (p) => { first(p).skus[0].support_no_logistics_delivery = 'x'; }],
        ['cannot_ship_reason a number', (p) => { first(p).skus[0].cannot_ship_reason = 5; }],
        ['a SKU express_company_code a number', (p) => { first(p).skus[0].express_company_code = 5; }],
        ['a SKU express_no a number', (p) => { first(p).skus[0].express_no = 5; }],
        ['a package express_company_code a number', (p) => { first(p).express_company_code = 5; }],
        ['a package express_no a number', (p) => { first(p).express_no = 5; }],
        ['the answer is about another package', (p) => { p.package_id = PKG2; }],
        ['status a text', (p) => { p.status = '4'; }],
        ['status a decimal', (p) => { p.status = 4.5; }],
        ['order_tag_list a text', (p) => { p.order_tag_list = 'API_RECHARGE'; }],
        ['order_tag_list holding a number', (p) => { p.order_tag_list = [5]; }],
        ['order_tag_info_list a text', (p) => { p.order_tag_info_list = 'x'; }],
        ['order_tag_info_list holding null', (p) => { p.order_tag_info_list = [null]; }],
        ['order_tag_info_list holding a text', (p) => { p.order_tag_info_list = ['x']; }],
        ['order_tag_info_list holding a code that is a number', (p) => { p.order_tag_info_list = [{ code: 5 }]; }],
        ['qic_info a text', (p) => { p.qic_info = 'x'; }],
        ['qic_info a list', (p) => { p.qic_info = []; }],
        ['skus a text', (p) => { p.skus = 'x'; }],
        ['a skus entry that is null', (p) => { p.skus = [null]; }],
        ['a skus entry without an id', (p) => { p.skus = [{}]; }],
        ['a skus entry id that is a number', (p) => { p.skus = [{ sku_id: 5 }]; }],
        ['a skus entry with an empty id', (p) => { p.skus = [{ sku_id: '' }]; }],
        ['supplement_packages a text', (p) => { p.supplement_packages = 'x'; }],
        ['a supplement package that is null', (p) => { p.supplement_packages = [null]; }],
        ['user_info a text', (p) => { p.user_info = 'x'; }],
        ['user_info a list', (p) => { p.user_info = []; }],
        ['logistics a number', (p) => { p.logistics = 5; }],
        ['logistics_type a text', (p) => { p.logistics_type = '7'; }],
        ['send_from a number', (p) => { p.send_from = 5; }],
        ['plan_info_id a number', (p) => { p.plan_info_id = 5; }],
        ['seller_id a number', (p) => { p.seller_id = 5; }],
        ['forbid_online_pickup_delivery a text', (p) => { p.forbid_online_pickup_delivery = 'false'; }],
        ['support_supplement a text', (p) => { p.support_supplement = 'true'; }],
        ['the first SKU show_sku_identify_code_info_upload a text', (p) => { p.skus = [{ sku_id: A1, show_sku_identify_code_info_upload: 'yes' }]; }],
    ];
    for (const [why, fn] of BAD) assert.throws(() => readOrder(mut(fn), PKG), mismatch, why);
    assert.throws(() => readOrder(null, PKG), mismatch);
    assert.throws(() => readOrder([], PKG), mismatch);
    assert.throws(() => readOrder('x', PKG), mismatch);
    assert.throws(() => readDeliveries({}), mismatch);
    // the optional fields may be absent or null — absent is "not stated", which the gates that stand on a field then refuse in words
    for (const k of ['order_tag_list', 'order_tag_info_list', 'qic_info', 'skus', 'supplement_packages', 'user_info', 'logistics', 'logistics_type', 'send_from', 'plan_info_id', 'seller_id',
        'forbid_online_pickup_delivery', 'support_supplement']) {
        const p = wire();
        p[k] = null;
        assert.doesNotThrow(() => readOrder(p, PKG), `${k} null`);
        delete p[k];
        assert.doesNotThrow(() => readOrder(p, PKG), `${k} absent`);
    }
});

test('readOrder reads what the judgements stand on and nothing of the buyer but the three region names', () => {
    const o = read({ tags: ['A'], tagInfo: [{ code: 'VIRTUAL_COUPON' }, { name: 'no code' }], status: 55 });
    assert.deepEqual([o.tags, o.tagInfoCodes], [['A'], ['VIRTUAL_COUPON']]);
    assert.equal(o.statusDesc, '部分发货');
    for (const v of [undefined, '', null, 5]) {
        const p = wire();
        if (v === undefined) delete p.status_desc; else p.status_desc = v;
        assert.equal(readOrder(p, PKG).statusDesc, null, String(v));
    }
    assert.deepEqual(o.region, { province: 'SECRET-P', city: 'SECRET-C', district: 'SECRET-D' });
    const noUser = wire();
    delete noUser.user_info;
    assert.equal(readOrder(noUser, PKG).region, null);
    const partial = wire();
    partial.user_info = { province: 5, city: 'C' };
    assert.deepEqual(readOrder(partial, PKG).region, { province: '', city: 'C', district: '' });
    // the first SKU's identify-code flag: one SKU is enough to read it; none is "not stated"
    const one = wire();
    one.skus = [{ sku_id: A1, show_sku_identify_code_info_upload: true }];
    assert.equal(readOrder(one, PKG).showCodes, true);
    one.skus = [];
    assert.equal(readOrder(one, PKG).showCodes, null);
    delete one.skus;
    assert.equal(readOrder(one, PKG).showCodes, null);
    assert.deepEqual(readOrder({ ...wire(), skus: [{ sku_id: A1, sku_quantity: 2 }, { sku_id: A2, sku_quantity: 1.5 }, { sku_id: A3 }] }, PKG).skus,
        [{ skuId: A1, quantity: 2 }, { skuId: A2, quantity: null }, { skuId: A3, quantity: null }]);
    // supplement rows: the carrier and number only, from the row or its delivery_package; a row that states none is still counted
    const sp = wire();
    sp.supplement_packages = [{ express_company_code: 'zto', express_no: 'N1' }, { delivery_package: { express_company_code: 'yt', express_no: 'N2' } }, { other: 1 }, { express_company_code: ' ', express_no: '' }];
    const r = readOrder(sp, PKG);
    assert.deepEqual(r.supplements, [{ companyCode: 'zto', expressNo: 'N1' }, { companyCode: 'yt', expressNo: 'N2' }, { companyCode: null, expressNo: null }, { companyCode: null, expressNo: null }]);
    assert.equal(r.supplementCount, 4);
    const none = wire();
    delete none.supplement_packages;
    assert.deepEqual([readOrder(none, PKG).supplements, readOrder(none, PKG).supplementCount], [null, null]);
});

test('skuFacts: the SKU\'s own carrier and number, else its package\'s ("" is not stated); a shipped copy beats an un-shipped one; two different waybills are ambiguous', () => {
    const dp = (id, status, skus, own = {}) => ({ id, status, companyCode: null, expressNo: null, skus, ...own });
    const s = (skuId, shipped, own = {}) => ({ skuId, shipped, companyCode: null, expressNo: null, ...own });
    let f = skuFacts([dp('D1', 4, [s('X', false)]), dp('D2', 4, [s('X', false)])]).get('X');
    assert.deepEqual([f.shipped, f.deliveryPackageId, f.ambiguous], [false, 'D1', false], 'the first of two un-shipped copies is kept');
    f = skuFacts([dp('D1', 4, [s('X', false)]), dp('D2', 6, [s('X', true, { companyCode: 'zto', expressNo: 'N1' })])]).get('X');
    assert.deepEqual([f.shipped, f.deliveryPackageId, f.companyCode, f.ambiguous], [true, 'D2', 'zto', false], 'a shipped copy replaces an un-shipped one');
    f = skuFacts([dp('D1', 6, [s('X', true, { companyCode: 'zto', expressNo: 'N1' })]), dp('D2', 4, [s('X', false)])]).get('X');
    assert.deepEqual([f.shipped, f.deliveryPackageId], [true, 'D1'], 'an un-shipped copy does not replace a shipped one');
    const two = (a, b) => skuFacts([dp('D1', 6, [s('X', true, a)]), dp('D2', 6, [s('X', true, b)])]).get('X');
    assert.equal(two({ companyCode: 'zto', expressNo: 'N1' }, { companyCode: 'zto', expressNo: 'N1' }).ambiguous, false);
    assert.equal(two({ companyCode: 'zto', expressNo: 'N1' }, { companyCode: 'zto', expressNo: 'N2' }).ambiguous, true);
    assert.equal(two({ companyCode: 'zto', expressNo: 'N1' }, { companyCode: 'yt', expressNo: 'N1' }).ambiguous, true);
    f = skuFacts([dp('D1', 6, [s('X', true, { companyCode: '', expressNo: '' }), s('Y', true, { companyCode: 'yt', expressNo: 'NY' })], { companyCode: 'zto', expressNo: 'N9' })]);
    assert.deepEqual([f.get('X').companyCode, f.get('X').expressNo, f.get('Y').companyCode, f.get('Y').expressNo], ['zto', 'N9', 'yt', 'NY']);
    f = skuFacts([dp('D1', 4, [s('X', false, { companyCode: 'zto', expressNo: 'N1' })])]).get('X');
    assert.deepEqual([f.companyCode, f.expressNo], [null, null], 'an un-shipped SKU has no waybill');
});

test('the read-back helpers: a SKU the answer does not list or that is ambiguous is not observed; "already so" needs every SKU listed, shipped and equal', () => {
    const dp = (id, skus) => ({ id, status: 6, companyCode: null, expressNo: null, skus });
    const s = (skuId, shipped, own = {}) => ({ skuId, shipped, companyCode: null, expressNo: null, ...own });
    const ds = [dp('D1', [s('X', true, { companyCode: 'zto', expressNo: 'N1' }), s('U', false)]), dp('D2', [s('Z', true, { companyCode: 'zto', expressNo: 'N1' })]), dp('D3', [s('Z', true, { companyCode: 'zto', expressNo: 'N2' })])];
    const seen = observedShipped(ds, ['X', 'U', 'Z', 'MISSING']);
    assert.deepEqual(Object.keys(seen), ['X', 'U']);
    assert.deepEqual(seen.X.shipped, true);
    assert.deepEqual(seen.U, { shipped: false });
    assert.equal(allShippedAs(ds, [{ skuId: 'X', companyCode: 'zto', expressNo: 'N1' }]), true);
    assert.equal(allShippedAs(ds, [{ skuId: 'X', companyCode: 'zto', expressNo: 'N2' }]), false);
    assert.equal(allShippedAs(ds, [{ skuId: 'X', companyCode: 'yt', expressNo: 'N1' }]), false);
    assert.equal(allShippedAs(ds, [{ skuId: 'U', companyCode: 'zto', expressNo: 'N1' }]), false, 'not shipped');
    assert.equal(allShippedAs(ds, [{ skuId: 'Z', companyCode: 'zto', expressNo: 'N1' }]), false, 'ambiguous');
    assert.equal(allShippedAs(ds, [{ skuId: 'MISSING', companyCode: 'zto', expressNo: 'N1' }]), false);
    assert.equal(allShippedAs(ds, []), false, 'nothing wanted is not "already so"');
    // what moved that was not sent
    const before = [dp('D1', [s('X', true, { companyCode: 'zto', expressNo: 'N1' }), s('U', false), s('G', true, { companyCode: 'zto', expressNo: 'N1' }), s('H', false)])];
    const after = [dp('D1', [s('X', true, { companyCode: 'zto', expressNo: 'N1' }), s('U', true, { companyCode: 'zto', expressNo: 'N5' }), s('H', true, { companyCode: 'zto', expressNo: 'N5' })])];
    assert.deepEqual(othersMoved(before, after, ['U'], 'P/'), ['P/SKU G: no longer in the order\'s delivery packages', 'P/SKU H: shipped']);
    assert.deepEqual(othersMoved(before, [dp('D1', [s('X', true, { companyCode: 'zto', expressNo: 'N9' }), s('U', false), s('G', false), s('H', false)])], [], ''),
        ['SKU X: carrier or waybill number changed', 'SKU G: no longer shipped']);
});

// ════════ the page's gates, in its words ════════

test('commonConflict: status, logistics, the tags, the form, 商品识别码 — each gate and what it says; fields a gate stands on that are absent are SCHEMA_MISMATCH', () => {
    const c = (o = {}, form = 'online', extra = {}) => commonConflict(read(o), { form, ...extra });
    assert.equal(c(), null);
    assert.equal(c({ status: 5 }), null);
    assert.equal(c({ status: 55 }), null);
    assert.match(c({ status: 6 }), /only; this order is 已发货未签收 \(6\)/);
    assert.equal(c({ logistics: 'bonded' }), null);
    assert.match(c({ logistics: 'other' }), /logistics auto \/ bonded only; this order is "other"/);
    assert.throws(() => commonConflict(readOrder(mut((p) => { delete p.logistics; }), PKG), { form: 'online' }), mismatch);
    assert.throws(() => commonConflict(readOrder(mut((p) => { delete p.logistics_type; }), PKG), { form: 'online' }), mismatch);
    assert.match(c({ tags: ['API_RECHARGE'] }), /tagged API_RECHARGE/);
    assert.match(c({ tags: [], tagInfo: [{ code: 'API_RECHARGE' }] }), /tagged API_RECHARGE/);
    assert.match(c({ tags: ['VIRTUAL_COUPON'] }), /卡券订单仅支持三方系统发货/);
    assert.match(c({ tags: [], tagInfo: [{ code: 'VIRTUAL_COUPON' }] }), /卡券订单仅支持三方系统发货/);
    // the virtual form wants 52, every other form refuses it
    assert.equal(c({ logisticsType: 52 }, 'virtual'), null);
    assert.match(c({}, 'virtual'), /not a 虚拟充值 order \(logistics_type 7/);
    assert.match(c({ logisticsType: 52 }, 'online'), /虚拟充值订单 \(logistics_type 52\) is shipped by its own flow/);
    assert.match(c({ logisticsType: 52 }, 'merge'), /logistics_type 52/);
    assert.match(c({ logisticsType: 51 }), /virtual-document order \(logistics_type 51\)/);
    assert.match(c({ logisticsType: 44 }), /出海 order \(logistics_type 44\)/);
    assert.match(c({ logisticsType: 45 }), /出海 order \(logistics_type 45\)/);
    assert.equal(c({ logisticsType: 46 }), null);
    assert.match(c({ qic: true }), /QIC order/);
    assert.match(commonConflict(readOrder(mut((p) => { p.skus[0].show_sku_identify_code_info_upload = true; }), PKG), { form: 'online' }), /needs 商品识别码.*show_sku_identify_code_info_upload/);
    assert.equal(commonConflict(readOrder(mut((p) => { p.skus[0].show_sku_identify_code_info_upload = false; }), PKG), { form: 'online' }), null);
    assert.match(c({ tags: ['DRONE_ORDER'] }), /needs 商品识别码.*DRONE_ORDER/);
    assert.match(c({ tags: ['COUNTRY_SUBSIDY_SUPPLY_SALE'] }), /needs 商品识别码.*国补/);
    assert.match(c({ status: 6 }, 'online', { label: 'P9' }), /^P9: /);
    assert.doesNotMatch(c({ status: 6 }), /^P9/);
});

test('skuConflict: the server\'s can_ship, 售后完成 / 平台介入 and an already printed waybill; a flag that is not stated is SCHEMA_MISMATCH', () => {
    const k = (o = {}) => ({ skuId: 'X', canShip: true, afterSaleStatus: 1, electronicPickStatus: 0, cannotShipReason: null, ...o });
    assert.equal(skuConflict([k()]), null);
    assert.equal(skuConflict([]), null);
    for (const key of ['canShip', 'afterSaleStatus', 'electronicPickStatus']) assert.throws(() => skuConflict([k({ [key]: null })]), mismatch, key);
    assert.match(skuConflict([k({ canShip: false })]), /^the page would not let X be shipped: X: can_ship is false$/);
    assert.match(skuConflict([k({ canShip: false, cannotShipReason: 'R1' })]), /can_ship is false: R1/);
    assert.match(skuConflict([k({ afterSaleStatus: 3 })]), /售后完成 \(after_sale_status 3\)/);
    assert.match(skuConflict([k({ afterSaleStatus: 6 })]), /平台介入中 \(after_sale_status 6\)/);
    assert.equal(skuConflict([k({ afterSaleStatus: 2 })]), null);
    assert.equal(skuConflict([k({ afterSaleStatus: 4 })]), null);
    assert.match(skuConflict([k({ electronicPickStatus: 1 })]), /已进行电子面单打单/);
    assert.equal(skuConflict([k({ electronicPickStatus: 2 })]), null);
    assert.match(skuConflict([k(), k({ skuId: 'Y', canShip: false })], { label: 'P1', hint: ' — HINT' }), /^P1: the page would not let Y be shipped: Y: can_ship is false — HINT$/);
});

test('pending applications: a list the platform always sends; the ids of rows that state one; the field names only; the gate text with its flag', () => {
    assert.deepEqual(readUnshipped({ after_sales: [] }), { count: 0, returnsIds: [], fieldNames: [] });
    assert.deepEqual(readUnshipped({ after_sales: [{ returns_id: 'R1', z: 1, a: 2 }, { returns_id: '', b: 1 }, { returns_id: 5 }] }), { count: 3, returnsIds: ['R1'], fieldNames: ['a', 'b', 'returns_id', 'z'] });
    for (const [why, bad] of [['null', null], ['a list', []], ['no after_sales', {}], ['a text list', { after_sales: 'x' }], ['a null row', { after_sales: [null] }], ['a list row', { after_sales: [[]] }]]) {
        assert.throws(() => readUnshipped(bad), mismatch, why);
    }
    assert.equal(unshippedConflict({ count: 0, returnsIds: [] }, false), null);
    assert.equal(unshippedConflict({ count: 2, returnsIds: ['R1'] }, true), null);
    assert.match(unshippedConflict({ count: 1, returnsIds: ['R1'] }, false), /^the order has 1 pending 未发货仅退款 application\(s\) \(R1\): shipping makes the platform reject them.*Say --ack-unshipped-aftersale to ship anyway$/);
    assert.doesNotMatch(unshippedConflict({ count: 2, returnsIds: [] }, false), /\(R/);
    assert.match(unshippedConflict({ count: 1, returnsIds: [] }, false, 'P1'), /^P1: the order has 1 pending/);
});

test('the carrier list: {code, name} once each; an unknown code is told with the nearest three (case, name, prefix)', () => {
    const list = readCarriers([{ code: 'zto', name: '中通速递' }, { code: 'yuantong', name: '圆通速递' }]);
    assert.deepEqual(list, [{ code: 'zto', name: '中通速递' }, { code: 'yuantong', name: '圆通速递' }]);
    for (const [why, bad] of [['not a list', {}], ['null', null], ['a null entry', [null]], ['a text entry', ['x']], ['an empty code', [{ code: '', name: 'x' }]], ['a code that is a number', [{ code: 5, name: 'x' }]],
        ['no name', [{ code: 'zto' }]], ['a name that is a number', [{ code: 'zto', name: 5 }]], ['a code twice', [{ code: 'zto', name: 'a' }, { code: 'zto', name: 'b' }]]]) {
        assert.throws(() => readCarriers(bad), mismatch, why);
    }
    assert.equal(unknownCarrier(list, 'zto'), null);
    assert.match(unknownCarrier(list, 'ZTO'), /\(2 carriers; codes are case-sensitive\); did you mean zto \(中通速递\)$/);
    assert.match(unknownCarrier(list, '中通'), /did you mean zto \(中通速递\)$/);
    assert.match(unknownCarrier(list, 'yuan'), /did you mean yuantong \(圆通速递\)$/);
    assert.doesNotMatch(unknownCarrier(list, 'nope'), /did you mean/);
    const many = readCarriers(['a1', 'a2', 'a3', 'a4'].map((code) => ({ code, name: `N-${code}` })));
    const text = unknownCarrier(many, 'a');
    assert.match(text, /did you mean a1 \(N-a1\), a2 \(N-a2\), a3 \(N-a3\)$/);
    assert.doesNotMatch(text, /a4/);
});

test('merge groups: {merge_orders[].orders[].order_id}; a whole group of 2 to 10', () => {
    assert.deepEqual(readMergeGroups({ merge_orders: [{ orders: [{ order_id: 'A' }, { order_id: 'B' }] }, { orders: [] }] }), [{ orderIds: ['A', 'B'] }, { orderIds: [] }]);
    for (const [why, bad] of [['null', null], ['a list', []], ['no list', {}], ['a text list', { merge_orders: 'x' }], ['a null group', { merge_orders: [null] }], ['a list group', { merge_orders: [[]] }],
        ['a group without orders', { merge_orders: [{}] }], ['an order without id', { merge_orders: [{ orders: [{}] }] }], ['an empty id', { merge_orders: [{ orders: [{ order_id: '' }] }] }],
        ['a null order', { merge_orders: [{ orders: [null] }] }], ['an order twice', { merge_orders: [{ orders: [{ order_id: 'A' }, { order_id: 'A' }] }] }]]) {
        assert.throws(() => readMergeGroups(bad), mismatch, why);
    }
    const ten = ids(10, 'P');
    assert.deepEqual(judgeMergeGroup({ groups: [{ orderIds: ten }], packageIds: ten }), { group: ten });
    assert.match(judgeMergeGroup({ groups: [{ orderIds: ids(11, 'P') }], packageIds: ids(11, 'P') }).conflict, /has 11 orders; this tool merges at most 10 at once/);
    assert.equal(MERGE_MAX_ORDERS, 10);
    assert.match(judgeMergeGroup({ groups: [{ orderIds: ['P1'] }], packageIds: ['P1'] }).conflict, /the group is one order/);
    assert.match(judgeMergeGroup({ groups: [], packageIds: ['P1', 'P2'] }).conflict, /no merge group that holds P1: it has no order that can be merged with it/);
    assert.match(judgeMergeGroup({ groups: [{ orderIds: ['P3', 'P4'] }], packageIds: ['P1', 'P2'] }).conflict, /no merge group that holds P1: it is in none of the groups read/);
    assert.match(judgeMergeGroup({ groups: [{ orderIds: ['P1', 'P3'] }, { orderIds: ['P2', 'P4'] }], packageIds: ['P1', 'P2'] }).conflict, /in 2 different groups/);
    assert.match(judgeMergeGroup({ groups: [{ orderIds: ['P1', 'P2', 'P3'] }], packageIds: ['P1', 'P2'] }).conflict, /has 3 orders .* and 2 were named/);
    assert.match(judgeMergeGroup({ groups: [{ orderIds: ['P1', 'P2'] }], packageIds: ['P1', 'P9'] }).conflict, /P9 is not in the platform's merge group of P1/);
});

// ════════ the sender addresses ════════

test('addresses: the id and the texts of the form; the default flag is 1 or true; an empty town is kept', () => {
    const one = (o) => readAddresses({ address_list: [address(7001, o)], total: 1 })[0];
    for (const [v, want] of [[1, true], [true, true], [0, false], [false, false], [null, false], ['1', false], [2, false]]) assert.equal(one({ delivery_default: v }).deliveryDefault, want, String(v));
    assert.equal(readAddresses({ address_list: [{ ...address(7001), delivery_default: undefined }] })[0].deliveryDefault, false);
    assert.equal(one({ town_name: '' }).townName, '');
    assert.equal(one({ town_name: 'T' }).townName, 'T');
    assert.equal(one({ town_name: 5 }).townName, undefined);
    assert.equal(readAddresses({ address_list: [address('A-7')] })[0].recordId, 'A-7');
    for (const [why, bad] of [['null', null], ['a list', []], ['no list', {}], ['a text list', { address_list: 'x' }], ['a null row', { address_list: [null] }], ['a list row', { address_list: [[]] }],
        ['no id', { address_list: [{ ...address(1), seller_address_record_id: undefined }] }], ['an id that is a decimal', { address_list: [address(1.5)] }],
        ['an empty text id', { address_list: [address('')] }], ['an id twice', { address_list: [address(1), address(1)] }]]) {
        assert.throws(() => readAddresses(bad), mismatch, why);
    }
    for (const k of ['contact_name', 'phone', 'province_name', 'city_name', 'county_name', 'address', 'full_address']) {
        assert.throws(() => readAddresses({ address_list: [address(1, { [k]: '' })] }), mismatch, k);
        assert.throws(() => readAddresses({ address_list: [address(1, { [k]: 5 })] }), mismatch, k);
    }
});

// ════════ the services ════════

test('services: every field that is there is typed; "" and null product / activity are what the page copies; the price the page prints; the limit and the slots', () => {
    const svc = (o = {}) => readServices({ pickup_service_info_list: [service('zto', o)] }, TODAY)[0];
    for (const [why, bad] of [['null', null], ['a list', []], ['no list', {}], ['a text list', { pickup_service_info_list: 'x' }], ['a null service', { pickup_service_info_list: [null] }],
        ['a list service', { pickup_service_info_list: [[]] }], ['no company code', { pickup_service_info_list: [{ company_name: 'x' }] }], ['an empty company code', { pickup_service_info_list: [{ company_code: '' }] }]]) {
        assert.throws(() => readServices(bad, TODAY), mismatch, why);
    }
    for (const [why, o] of [['company_name a number', { company_name: 5 }], ['service_product_name a number', { service_product_name: 5 }], ['service_product_code a number', { service_product_code: 5 }],
        ['discount_instance_code a number', { discount_instance_code: 5 }], ['max_weight a text', { max_weight: '5' }], ['price a text', { price: '5' }], ['discount_price a text', { discount_price: '5' }],
        ['price infinite', { price: Infinity }], ['activity_id a decimal', { activity_id: 1.5 }], ['activity_id an object', { activity_id: {} }], ['service_available a text', { service_available: 'yes' }],
        ['available_time_map a list', { available_time_map: [] }], ['available_time_map a text', { available_time_map: 'x' }],
        ['a slot that starts and ends at once', { available_time_map: { [TODAY]: [{ hour_start: 9, hour_end: 9 }] } }], ['a slot that ends first', { available_time_map: { [TODAY]: [{ hour_start: 9, hour_end: 8 }] } }],
        ['a slot hour a decimal', { available_time_map: { [TODAY]: [{ hour_start: 9.5, hour_end: 11 }] } }], ['a slot that is null', { available_time_map: { [TODAY]: [null] } }]]) {
        assert.throws(() => svc(o), mismatch, why);
    }
    assert.equal(svc({ activity_id: '' }).activityId, null);
    assert.equal(svc({ activity_id: null }).activityId, null);
    assert.equal(svc({ activity_id: undefined }).activityId, null);
    assert.equal(svc({ activity_id: undefined }).activityIdRaw, undefined, 'an absent key stays absent in the booking');
    assert.equal(serviceView(svc({ activity_id: '0' })).hasActivity, false);
    assert.equal(serviceView(svc({ activity_id: 0 })).hasActivity, false);
    assert.equal(serviceView(svc({ activity_id: 3 })).hasActivity, true);
    assert.equal(serviceView(svc({ activity_id: 0, discount_instance_code: 'D' })).hasActivity, true);
    assert.equal(serviceView(svc({ activity_id: 0, discount_instance_code: '' })).hasActivity, false);
    assert.equal(svc({ activity_id: 0 }).activityId, 0);
    assert.equal(svc({ activity_id: 0 }).activityIdRaw, 0);
    assert.equal(svc({ activity_id: 'ACT' }).activityId, 'ACT');
    assert.deepEqual([svc({ service_available: undefined }).serviceAvailable, svc({ service_available: null }).serviceAvailable, svc({ service_available: false }).serviceAvailable], [null, null, false]);
    assert.equal(svc({ available_time_map: { [TODAY]: { hour_start: 9, hour_end: 11 } } }).days[0].slots.length, 1, 'one slot as an object');
    // the price the page prints (7593 @66000): the discount price when it is a number below the price, not negative, with a discount code
    const pay = (price, discountPrice, code) => payableOf({ price, discountPrice, discountInstanceCode: code });
    assert.deepEqual(pay(8, 0, 'D'), { payable: 0, original: 8, discounted: true });
    assert.deepEqual(pay(12, 4, 'D'), { payable: 4, original: 12, discounted: true });
    assert.deepEqual(pay(0.5, 0.2, 'D'), { payable: 0.2, original: 0.5, discounted: true });
    assert.deepEqual(pay(8, 8, 'D'), { payable: 8, original: null, discounted: false });
    assert.deepEqual(pay(8, 9, 'D'), { payable: 8, original: null, discounted: false });
    assert.deepEqual(pay(8, -1, 'D'), { payable: 8, original: null, discounted: false });
    assert.deepEqual(pay(8, 4, null), { payable: 8, original: null, discounted: false });
    assert.deepEqual(pay(8, 4, ''), { payable: 8, original: null, discounted: false });
    assert.deepEqual(pay(8, null, 'D'), { payable: 8, original: null, discounted: false });
    assert.deepEqual(pay(null, 4, 'D'), { payable: 0, original: null, discounted: false });
    assert.deepEqual(pay(undefined, undefined, undefined), { payable: 0, original: null, discounted: false });
    // the limit: its own, even 0; the page's 2 kg only when it states none
    assert.equal(serviceView(svc({ max_weight: 0 })).maxWeightKg, 0);
    assert.equal(serviceView(svc({ max_weight: null })).maxWeightKg, 2);
    assert.match(weightConflict(svc({ max_weight: 0 }), 0.1), /over the maximum weight of zto#standard \(0 kg\)/);
    assert.equal(weightConflict(svc({ max_weight: null }), 2), null);
    assert.equal(weightConflict(svc({ max_weight: 5 }), 5), null);
    assert.match(weightConflict(svc({ max_weight: 5 }), 5.1), /\(5 kg\)/);
    // the view never carries the sender or the discount code
    assert.deepEqual(Object.keys(serviceView(svc())).sort(), ['available', 'company', 'discountPrice', 'discounted', 'hasActivity', 'key', 'maxWeightKg', 'original', 'payable', 'price', 'product', 'slots']);
    // a slot is both hours: one that matches only the start or only the end is not offered
    const s = svc();
    assert.equal(chooseSlot(s, TODAY, { hourStart: 16, hourEnd: 18 }).slot.hourStart, 16);
    assert.match(chooseSlot(s, TODAY, { hourStart: 16, hourEnd: 17 }).conflict, /no 16-17 slot/);
    assert.match(chooseSlot(s, TODAY, { hourStart: 17, hourEnd: 18 }).conflict, /no 17-18 slot/);
    // the page's 24-hour rule: the slot's end more than 24 hours from now, not exactly
    const slot = { day: '2026-10-10', hourStart: 9, hourEnd: 11 };
    const end = Date.parse('2026-10-10T11:00:00+08:00');
    const DAY = 24 * 3600 * 1000;
    assert.equal(lateNote(slot, new Date(end - DAY)), null);
    assert.equal(lateNote(slot, new Date(end - DAY + 1)), null);
    assert.match(lateNote(slot, new Date(end - DAY - 1)), /24h/);
    assert.match(lateNote(slot, new Date(end - DAY - 1000)), /24h/);
    assert.equal(lateNote({ day: 'x', hourStart: 9, hourEnd: 11 }, new Date(0)), null);
});

// ════════ the pickup rows ════════

test('pickup rows: the strict shape; the carrier falls back to company_platform; the SKUs and the business numbers of sku_list', () => {
    const rows = (...list) => readPickupRows({ count: list.length, order_list: list });
    const base = () => pickup('B1', 'PK1', { skuIds: [A1, A2] });
    assert.deepEqual(rows(base()).map((r) => [r.businessNo, r.orderNo, r.status, r.allowResend, r.skuIds, r.bizNos]), [['B1', 'PK1', 1, true, [A1, A2], ['B1']]]);
    for (const [why, fn] of [
        ['a null row', (r) => [null]],
        ['no business_no', (r) => { delete r.business_no; return [r]; }],
        ['an empty business_no', (r) => { r.business_no = ''; return [r]; }],
        ['no order', (r) => { delete r.order; return [r]; }],
        ['an order that is null', (r) => { r.order = null; return [r]; }],
        ['no order_no', (r) => { delete r.order.order_no; return [r]; }],
        ['an empty order_no', (r) => { r.order.order_no = ''; return [r]; }],
        ['a status that is a text', (r) => { r.order.status = '1'; return [r]; }],
        ['company_code a number', (r) => { r.order.company_code = 5; return [r]; }],
        ['company_platform a number when company_code is empty', (r) => { r.order.company_code = ''; r.order.company_platform = 5; return [r]; }],
        ['company_name a number', (r) => { r.order.company_name = 5; return [r]; }],
        ['company_platform_desc a number when company_name is empty', (r) => { r.order.company_name = ''; r.order.company_platform_desc = 5; return [r]; }],
        ['express_no a number', (r) => { r.order.express_no = 5; return [r]; }],
        ['status_desc a number', (r) => { r.order.status_desc = 5; return [r]; }],
        ['extend_fields a text', (r) => { r.order.extend_fields = 'x'; return [r]; }],
        ['extend_fields a list', (r) => { r.order.extend_fields = []; return [r]; }],
        ['allow_resend a text', (r) => { r.order.extend_fields = { allow_resend: 'yes' }; return [r]; }],
        ['sku_list a text', (r) => { r.sku_list = 'x'; return [r]; }],
        ['a sku_list entry that is null', (r) => { r.sku_list = [null]; return [r]; }],
    ]) {
        const row = base();
        assert.throws(() => rows(...fn(row)), mismatch, why);
    }
    const fb = base();
    fb.order.company_code = '';
    fb.order.company_platform = 'zto';
    fb.order.company_name = null;
    fb.order.company_platform_desc = '中通';
    const [r] = rows(fb);
    assert.deepEqual([r.companyCode, r.companyName], ['zto', '中通']);
    const nul = base();
    nul.order.extend_fields = null;
    nul.sku_list = null;
    assert.deepEqual([rows(nul)[0].allowResend, rows(nul)[0].skuIds, rows(nul)[0].bizNos], [null, [], []]);
    const odd = base();
    odd.sku_list = [{ biz_no: 'B1', sku_id: A1 }, { biz_no: 'B2', sku_id: 5 }, { biz_no: 7, sku_id: A2 }, {}];
    assert.deepEqual([rows(odd)[0].skuIds, rows(odd)[0].bizNos], [[A1, A2], ['B1', 'B2']]);
    // the view: no receiver, no courier
    assert.deepEqual(Object.keys(rows(base())[0]).sort(), ['allowResend', 'bizNos', 'businessNo', 'companyCode', 'companyName', 'expressNo', 'orderNo', 'skuIds', 'status', 'statusDesc']);
});

// ════════ the platform's failure rows, the prompts and the masks ════════

test('failureOfData / failedOrderIds: the words of a success:false, the count of failed orders, ids only', () => {
    assert.equal(failureOfData(null), null);
    assert.equal(failureOfData('x'), null);
    assert.equal(failureOfData([]), null);
    assert.equal(failureOfData({}), null);
    assert.equal(failureOfData({ success: true }), null);
    assert.equal(failureOfData({ success: false }), '(no message)');
    assert.equal(failureOfData({ success: false, message: '  boom ' }), 'boom');
    assert.equal(failureOfData({ success: false, message: '   ', msg: 'm' }), 'm');
    assert.equal(failureOfData({ success: false, msg: 'm' }), 'm', 'message absent');
    assert.equal(failureOfData({ failedOrders: [{ orderId: 'P1' }] }), 'the platform could not ship 1 order(s) (P1)');
    assert.equal(failureOfData({ failed_orders: [{ order_id: 'P1' }, { order_id: 'P2' }] }), 'the platform could not ship 2 order(s) (P1, P2)');
    assert.equal(failureOfData({ failedCount: 3 }), 'the platform could not ship 3 order(s)');
    assert.equal(failureOfData({ failed_count: 1, failedOrders: [] }), 'the platform could not ship 1 order(s)');
    assert.equal(failureOfData({ failedOrders: [null, 'x', { orderId: 5 }] }), 'the platform could not ship 3 order(s)');
    assert.equal(failureOfData({ failedCount: 0, failedOrders: [] }), null);
    assert.deepEqual(failedOrderIds({ data: { failed_orders: [{ order_id: 'P1' }, { orderId: 'P2' }, { order_id: '' }, 'x', null, { order_id: 5 }] } }), ['P1', 'P2']);
    assert.deepEqual(failedOrderIds({ data: { failedOrders: [{ orderId: 'P3' }] } }), ['P3']);
    assert.deepEqual(failedOrderIds({ data: { failed_orders: '', failedOrders: [{ orderId: 'P3' }] } }), [], 'a field that is there is the field');
    assert.deepEqual(failedOrderIds({ data: { failed_orders: [{ order_id: '', orderId: 'P1' }] } }), []);
    assert.deepEqual(failedOrderIds(null), []);
    assert.deepEqual(failedOrderIds({ data: {} }), []);
    assert.deepEqual(failedOrderIds({ data: { failed_orders: 'x' } }), []);
});

test('explainPrompt: only a FAILED row that was sent and answered ok:false success:false with a code of the endpoint\'s table; continuable says what the page offers', () => {
    const failed = (o = {}) => ({ outcome: 'FAILED', answer: { ok: false, success: false, code: 402, message: 'm' }, ...o });
    const run = (it, codes) => explainPrompt([it], codes)[0];
    const hit = run(failed(), ONLINE_PROMPTS);
    assert.deepEqual([hit.platformPrompt.code, hit.platformPrompt.message, hit.platformPrompt.continuable], [402, 'm', true]);
    assert.match(hit.detail, /answered code 402: m — the page would show 「提示 \/ 确认.*」; the request was sent once and nothing was applied\. This tool never sends the page's continue flags .* decide on the platform's warning yourself/);
    for (const [why, it] of [['not FAILED', failed({ outcome: 'ACCEPTED_UNVERIFIED' })], ['not sent', failed({ notSent: true })], ['no answer', failed({ answer: undefined })],
        ['ok true', failed({ answer: { ok: true, success: false, code: 402 } })], ['success true', failed({ answer: { ok: false, success: true, code: 402 } })],
        ['a code outside the table', failed({ answer: { ok: false, success: false, code: 500 } })]]) {
        assert.equal(run(it, ONLINE_PROMPTS).platformPrompt, undefined, why);
    }
    // the merge's table: 401 / 402 / 403 go on in the page, 404 does not
    for (const code of [401, 402, 403]) assert.equal(run(failed({ answer: { ok: false, success: false, code } }), MERGE_PROMPTS).platformPrompt.continuable, true, String(code));
    const no = run(failed({ answer: { ok: false, success: false, code: 404, message: 'n' } }), MERGE_PROMPTS);
    assert.equal(no.platformPrompt.continuable, false);
    assert.match(no.detail, /the page offers no way on either$/);
    assert.equal(run(failed({ answer: { ok: false, success: false, code: 402, message: '' } }), ONLINE_PROMPTS).platformPrompt.message, null);
    assert.match(run(failed({ answer: { ok: false, success: false, code: 402, message: '' } }), ONLINE_PROMPTS).detail, /answered code 402: no message/);
});

test('masks: waybill numbers of six characters or more by their last four (longest first), nothing else; the request\'s numbers, sender place and seller; the digest is ten hex characters', () => {
    assert.equal(maskNumbers('a ZT000000000001 b', ['ZT000000000001']), 'a ***0001 b');
    assert.equal(maskNumbers('x ABCDE y', ['ABCDE']), 'x ABCDE y', 'five characters are left');
    assert.equal(maskNumbers('x ABCDEF y', ['ABCDEF']), 'x ***CDEF y', 'six are masked');
    assert.equal(maskNumbers('ABCDEFGH', ['ABCDEF', 'ABCDEFGH']), '***EFGH', 'the longer number first');
    assert.equal(maskNumbers('abc', [null, 5, undefined, 'ABCDEF']), 'abc');
    assert.equal(maskNumbers(undefined, ['ABCDEF']), undefined);
    assert.equal(maskNumbers(5, ['ABCDEF']), 5);
    const req = { method: 'POST', url: 'u', body: { express_no: 'ZT000000000001', old_express_no: 'ZT000000000002', self_delivery_express_no: 'ZT000000000003', express_company_code: 'zto', other: 1 } };
    assert.deepEqual(maskMoreRequest(req).body, { express_no: '***0001', old_express_no: '***0002', self_delivery_express_no: '***0003', express_company_code: 'zto', other: 1 });
    const virtual = { method: 'POST', url: 'u', body: { package_id: PKG, express_company_code: 'selfdelivery', express_no: '充值成功' } };
    assert.equal(maskMoreRequest(virtual).body.express_no, '充值成功', 'the fixed public content is not a waybill');
    assert.deepEqual(maskMoreRequest({ method: 'POST', url: 'u', body: { sellerId: SELLER, orderId: PKG, supplementPackageList: [{ expressNo: 'ZT000000000001' }, null] } }).body,
        { sellerId: '***', orderId: PKG, supplementPackageList: [{ expressNo: '***0001' }, null] });
    // no body, a null body, a list body: returned as they are (nothing to mask, nothing to fail on)
    for (const r of [{}, { method: 'GET' }, { body: null }, { body: [1] }, { body: 'x' }]) assert.deepEqual(maskMoreRequest(r), r);
    assert.equal(maskMoreRequest(undefined), undefined);
    assert.match(optionsDigest('a', 1), /^[0-9a-f]{10}$/);
    assert.equal(optionsDigest('a', 1), optionsDigest('a', 1));
    assert.notEqual(optionsDigest('a', 1), optionsDigest('a', 2));
});

// ════════ the write guard's checks, called directly ════════

const SENDER = { name: 'N', phone: 'P', province: 'PR', city: 'C', district: 'D', street: 'S', address: 'A' };
const ALLOC = () => ({
    reserve_express_company_code: 'zto', reserve_date_start: '2026-10-08 16:00:00', reserve_date_end: '2026-10-08 18:00:00', sender_info: { ...SENDER }, estimate_weight: 1.5,
});
const GOOD = {
    virtual: [virtualRechargeProblem, () => ({ package_id: PKG, express_company_code: 'selfdelivery', express_no: '充值成功' })],
    merge: [mergeDeliveryProblem, () => ({ order_ids: [PKG, PKG2], express_company_code: 'zto', express_no: NO1 })],
    single: [onlineSingleProblem, () => ({ order_id: PKG, allocate_express_info: ALLOC() })],
    split: [onlineSplitProblem, () => ({ order_id: PKG, split_infos: [{ allocate_express_info: ALLOC(), sku_ids: [A1] }, { allocate_express_info: ALLOC(), sku_ids: [A2] }] })],
    onlineMerge: [onlineMergeProblem, () => ({ order_ids: [PKG, PKG2], allocate_express_info: ALLOC() })],
    supplement: [supplementProblem, () => ({ orderId: PKG, sellerId: SELLER, supplementPackageList: [{ expressCompanyCode: 'zto', expressNo: NO1, supplementSkuList: [{ skuId: A1, quantity: 1 }] }], requestFrom: 1 })],
    reship: [reshipProblem, () => ({ order_id: PKG, resend_type: 'ONLINE_ORDER', resend_info: { allocate_express_info: ALLOC(), sku_ids: [A1] }, need_cancel_old_pick_up_order: true })],
};

test('every check holds: a good body passes, a continue / bypass flag of any spelling at the top level is refused by the check itself (the key list is a second line)', () => {
    for (const [name, [fn, good]] of Object.entries(GOOD)) {
        assert.equal(fn(good()), null, name);
        for (const flag of ['confirm_delivery', 'confirmDelivery', 'bypass_express_no_verification', 'is_confirm_delivery', 'ignoreWarning', 'ignoreNotice', 'force', 'skipCheck']) {
            assert.match(fn({ ...good(), [flag]: true }), new RegExp(`^${flag} is a continue / bypass flag`), `${name} ${flag}`);
        }
        assert.equal(fn({ ...good(), notAFlag: true }), null, `${name}: a key that is not a flag is the key list's business`);
    }
});

test('the checks\' limits, both sides: counts, lengths, weights, slots', () => {
    const merge = (o) => mergeDeliveryProblem({ ...GOOD.merge[1](), ...o });
    assert.equal(merge({ order_ids: ids(10, 'P') }), null);
    assert.match(merge({ order_ids: ids(11, 'P') }), /order_ids must be a list of 2 to 10 ids/);
    assert.match(merge({ order_ids: ['P1'] }), /2 to 10/);
    assert.equal(merge({ express_no: 'N'.repeat(64) }), null);
    assert.match(merge({ express_no: 'N'.repeat(65) }), /is 65 characters; this write takes at most 64/);
    const single = (o) => onlineSingleProblem({ order_id: PKG, allocate_express_info: { ...ALLOC(), ...o } });
    assert.match(onlineSingleProblem({ order_id: 5, allocate_express_info: ALLOC() }), /order_id must be the order's package id/);
    assert.match(onlineSingleProblem({ allocate_express_info: ALLOC() }), /order_id must be/);
    assert.equal(single({ estimate_weight: 1000 }), null);
    assert.match(single({ estimate_weight: 1000.5 }), /estimate_weight must be a number above 0/);
    assert.match(single({ estimate_weight: 1001 }), /estimate_weight must be a number above 0/);
    assert.match(single({ estimate_weight: NaN }), /estimate_weight must be a number above 0/);
    assert.match(single({ estimate_weight: Infinity }), /estimate_weight must be a number above 0/);
    assert.match(single({ estimate_weight: 0 }), /estimate_weight must be a number above 0/);
    assert.match(single({ estimate_weight: 0.55 }), /at most one decimal/);
    assert.match(single({ reserve_date_end: '2026-10-08 16:00:00' }), /reserve_date_end must be after reserve_date_start/);
    assert.match(single({ reserve_date_end: '2026-10-08 15:00:00' }), /reserve_date_end must be after reserve_date_start/);
    assert.equal(single({ reserve_date_end: '2026-10-08 24:00:00' }), null);
    const split = (parts) => onlineSplitProblem({ order_id: PKG, split_infos: parts });
    const part = (o = {}) => ({ allocate_express_info: ALLOC(), sku_ids: [A1], ...o });
    assert.equal(split(Array.from({ length: 10 }, (_, i) => part({ sku_ids: [`S${i}`] }))), null);
    assert.match(split(Array.from({ length: 11 }, (_, i) => part({ sku_ids: [`S${i}`] }))), /split_infos must be a list of 1 to 10 parts/);
    assert.match(split([]), /1 to 10 parts/);
    assert.equal(split([part({ sku_ids: ids(200) })]), null);
    assert.match(split([part({ sku_ids: ids(201) })]), /sku_ids must be a list of 1 to 200 SKU ids/);
    assert.match(split([part({ sku_ids: [] })]), /sku_ids must be a list of 1 to 200/);
    assert.match(split([part({ sku_ids: [5] })]), /sku_ids must be a list of 1 to 200/);
    assert.match(split([part({ sku_ids: ['a b'] })]), /sku_ids must be a list of 1 to 200/);
    assert.match(split([null]), /split_infos\[0\]: a part must be an object/);
    assert.match(split([part(), part()]), /SKU .* is in two parts/);
    assert.match(onlineSplitProblem({ order_id: 5, split_infos: [part()] }), /order_id must be/);
    assert.match(onlineSplitProblem({ split_infos: [part()] }), /order_id must be/);
    const sup = (list, more = {}) => supplementProblem({ ...GOOD.supplement[1](), supplementPackageList: list, ...more });
    const wb = (o = {}) => ({ expressCompanyCode: 'zto', expressNo: NO1, supplementSkuList: [{ skuId: A1, quantity: 1 }], ...o });
    assert.equal(sup(Array.from({ length: 10 }, (_, i) => wb({ expressNo: `N${i}` }))), null);
    assert.match(sup(Array.from({ length: 11 }, (_, i) => wb({ expressNo: `N${i}` }))), /list of 1 to 10 waybills/);
    assert.equal(sup([wb({ supplementSkuList: ids(200).map((skuId) => ({ skuId, quantity: 1 })) })]), null);
    assert.match(sup([wb({ supplementSkuList: ids(201).map((skuId) => ({ skuId, quantity: 1 })) })]), /supplementSkuList must be a list of 1 to 200 SKUs/);
    assert.match(sup([wb({ supplementSkuList: [] })]), /supplementSkuList must be a list of 1 to 200/);
    assert.match(sup([wb({ supplementSkuList: [null] })]), /a SKU entry must be an object/);
    assert.match(sup([wb({ supplementSkuList: [{ skuId: 5, quantity: 1 }] })]), /skuId must be a SKU id/);
    assert.match(sup([wb({ supplementSkuList: [{ skuId: 'a b', quantity: 1 }] })]), /skuId must be a SKU id/);
    assert.match(sup([wb({ supplementSkuList: [{ skuId: A1, quantity: 0 }] })]), /quantity of .* must be a whole number of 1 or more/);
    assert.match(sup([wb({ supplementSkuList: [{ skuId: A1, quantity: 1.5 }] })]), /whole number/);
    assert.match(sup([null]), /a waybill must be an object/);
    assert.match(sup([wb(), wb()]), /the same carrier and waybill number as another entry/);
    assert.match(sup([wb({ extra: 1 })]), /the waybill carries extra/);
    assert.match(sup([wb()], { requestFrom: 2 }), /requestFrom must be 1/);
    assert.match(sup([wb()], { sellerId: '' }), /sellerId must be/);
    assert.match(sup([wb()], { orderId: 5 }), /orderId must be/);
    assert.match(sup([wb({ confirmDelivery: true })]), /^supplementPackageList\[0\]: confirmDelivery is a continue/);
    const re = (o) => reshipProblem({ ...GOOD.reship[1](), ...o });
    assert.equal(re({ old_express_no: 'N'.repeat(64) }), null);
    assert.match(re({ old_express_no: 'N'.repeat(65) }), /old_express_no must be a waybill number/);
    assert.match(re({ old_express_no: '' }), /old_express_no must be/);
    assert.match(re({ old_express_no: 'a b' }), /old_express_no must be/);
    assert.match(re({ old_express_code: 'a b' }), /old_express_code must be a carrier code/);
    assert.match(re({ need_cancel_old_pick_up_order: 'true' }), /need_cancel_old_pick_up_order must be true or false/);
    assert.match(re({ resend_type: 'OTHER' }), /resend_type must be ONLINE_ORDER or SELF_DELIVERY/);
    assert.match(re({ resend_info: { allocate_express_info: ALLOC(), sku_ids: [A1], extra: 1 } }), /resend_info carries extra/);
    assert.match(re({ resend_info: null }), /resend_info must be/);
    assert.match(re({ self_delivery_express_no: NO1 }), /belong to the SELF_DELIVERY form/);
    const self = (o) => reshipProblem({ order_id: PKG, resend_type: 'SELF_DELIVERY', self_delivery_express_no: NO1, self_delivery_company_code: 'zto', self_delivery_company_name: '中通', need_cancel_old_pick_up_order: false, ...o });
    assert.equal(self({}), null);
    assert.match(self({ resend_info: {} }), /resend_info belongs to the ONLINE_ORDER form/);
    assert.match(self({ self_delivery_company_name: 5 }), /self_delivery_company_name must be a text/);
    assert.match(self({ self_delivery_company_code: 'selfdelivery' }), /无物流发货 form/);
    assert.match(self({ self_delivery_express_no: '' }), /self_delivery_express_no must be a non-empty text/);
    assert.match(self({ self_delivery_express_no: 'a b' }), /must not contain spaces/);
    assert.match(virtualRechargeProblem({ package_id: 5, express_company_code: 'selfdelivery', express_no: '充值成功' }), /package_id must be/);
    assert.match(virtualRechargeProblem({ package_id: PKG, express_company_code: 'zto', express_no: '充值成功' }), /express_company_code must be "selfdelivery"/);
    assert.match(virtualRechargeProblem({ package_id: PKG, express_company_code: 'selfdelivery', express_no: 'x' }), /express_no must be "充值成功"/);
    assert.match(onlineMergeProblem({ order_ids: ['P1'], allocate_express_info: ALLOC() }), /2 to 10/);
    assert.equal(MAX_SKUS, 200);
});

// ════════ the judgements at their edges ════════

test('judgements: an un-shipped package that holds no un-shipped SKU, two un-shipped packages, an empty one — each is a conflict in words, never a send of nothing', () => {
    // the order says 待发货 and has a package in status 4 whose SKUs are shipped already (another waybill)
    const shippedInOpen = () => readOrder(mut((p) => {
        p.logistics_type = 52;
        p.delivery_packages = [{ delivery_package_id: PKG, status: 4, skus: [{ sku_id: A1, shipped: true, can_ship: true, after_sale_status: 1, electronic_pick_status: 0, express_company_code: 'zto', express_no: 'N1' }] }];
    }), PKG);
    assert.match(judgeVirtual({ order: shippedInOpen() }).conflict, /no delivery package of this order has an un-shipped SKU/);
    const ord = readOrder(mut((p) => { p.delivery_packages = [{ ...p.delivery_packages[0], skus: p.delivery_packages[0].skus.map((s) => ({ ...s, shipped: true, express_company_code: 'zto', express_no: 'N1' })) }]; }), PKG);
    assert.match(judgeMergeOrders({ orders: [ord], want: { companyCode: 'yt', expressNo: 'N2' } }).conflict, new RegExp(`^${PKG}: no delivery package of this order has an un-shipped SKU`));
    assert.match(judgeOnlineMerge({ orders: [ord] }).conflict, new RegExp(`^${PKG}: no delivery package of this order has an un-shipped SKU`));
    // online, one order: no un-shipped package at all (status 55 with every package shipped), two un-shipped packages, one with no SKUs
    const parts = [{ skuIds: null, weight: 1 }];
    const partly = readOrder(mut((p) => { p.status = 55; p.delivery_packages = [{ delivery_package_id: 'D1', status: 6, skus: [{ sku_id: A1, shipped: true, can_ship: true, after_sale_status: 1, electronic_pick_status: 0, express_company_code: 'zto', express_no: 'N1' }] }]; }), PKG);
    assert.match(judgeOnlineOrder({ order: partly, parts }).conflict, /no delivery package of this order is un-shipped \(status 4 \/ 5\); the order is .* \(55\)/);
    const dp = (id, skus) => ({ delivery_package_id: id, status: 4, skus });
    const sk = (id) => ({ sku_id: id, shipped: false, can_ship: true, after_sale_status: 1, electronic_pick_status: 0 });
    const two = readOrder(mut((p) => { p.delivery_packages = [dp('D1', [sk(A1)]), dp('D2', [sk(A2)])]; }), PKG);
    assert.match(judgeOnlineOrder({ order: two, parts }).conflict, /2 delivery packages of this order are un-shipped \(D1, D2\): the page ships only the first/);
    const empty = readOrder(mut((p) => { p.delivery_packages = [dp('D1', [])]; }), PKG);
    assert.match(judgeOnlineOrder({ order: empty, parts }).conflict, /the un-shipped delivery package D1 lists no SKUs/);
    // a blocked SKU: whole order → the hint says how to ship the others; named SKUs → no hint; the online merge says which order
    const blocked = readOrder(mut((p) => { p.delivery_packages[0].skus[0].can_ship = false; }), PKG);
    assert.match(judgeOnlineOrder({ order: blocked, parts }).conflict, /can_ship is false — name the SKUs that can be shipped \(--skus or --part\) to ship those only$/);
    assert.match(judgeOnlineOrder({ order: blocked, parts: [{ skuIds: [A1], weight: 1 }] }).conflict, /can_ship is false$/);
    assert.equal(judgeOnlineOrder({ order: blocked, parts: [{ skuIds: [A2], weight: 1 }] }).form, 'split');
    assert.match(judgeOnlineMerge({ orders: [blocked] }).conflict, new RegExp(`^${PKG}: the page would not let ${A1} be shipped`));
    // the form the options name against the form the page would choose
    const ok = read();
    assert.equal(judgeOnlineOrder({ order: ok, parts }).form, 'single');
    assert.match(judgeOnlineOrder({ order: ok, parts: [{ skuIds: [A1, A2], weight: 1 }] }).conflict, /those SKUs are all the order has not shipped yet, in one parcel: the page sends that as 整单/);
    assert.match(judgeOnlineOrder({ order: read({ status: 55 }), parts }).conflict, /the page ships what is left of it with the 拆单 form/);
    const ready = judgeOnlineOrder({ order: ok, parts: [{ skuIds: [A1], weight: 1 }, { skuIds: [A2], weight: 2 }] });
    assert.deepEqual([ready.form, ready.shipIds, ready.leftIds, ready.parts.map((p) => p.weight)], ['split', [A1, A2], [], [1, 2]]);
    assert.deepEqual(judgeOnlineOrder({ order: ok, parts: [{ skuIds: [A1], weight: 1 }] }).leftIds, [A2]);
    assert.match(judgeOnlineOrder({ order: ok, parts: [{ skuIds: ['NOPE'], weight: 1 }] }).conflict, /NOPE is not in the un-shipped delivery package/);
    // an online order the platform forbids, and one whose seller is not stated
    assert.match(judgeOnlineOrder({ order: read({ forbidOnline: true }), parts }).conflict, /forbids 在线寄件/);
    assert.throws(() => judgeOnlineOrder({ order: readOrder(mut((p) => { delete p.forbid_online_pickup_delivery; }), PKG), parts }), mismatch);
    assert.throws(() => judgeOnlineOrder({ order: readOrder(mut((p) => { delete p.seller_id; }), PKG), parts }), mismatch);
});

test('judgeSupplement: the count before comes from the order (0 when it lists none); a SKU limit that is not stated is a changed answer; judgeReship names the pickup order it was told', () => {
    const w = [{ companyCode: 'zto', expressNo: NEW_NO, skus: [{ skuId: A1, quantity: 1 }] }];
    const shipped = (o = {}) => read({ status: 6, supportSupplement: true, ...o });
    assert.equal(judgeSupplement({ order: shipped(), waybills: w }).before, 0);
    assert.equal(judgeSupplement({ order: shipped({ supplements: [{ company: 'yt', no: 'N5' }, { company: 'yt', no: 'N6' }] }), waybills: w }).before, 2);
    const noList = readOrder(mut((p) => { p.status = 6; p.support_supplement = true; delete p.supplement_packages; }), PKG);
    assert.equal(judgeSupplement({ order: noList, waybills: w }).before, 0);
    assert.throws(() => judgeSupplement({ order: readOrder(mut((p) => { p.status = 6; p.support_supplement = true; p.skus[0].sku_quantity = undefined; }), PKG), waybills: w }), mismatch);
    // judgeReship with an explicit pickup order whose allow_resend is not stated
    const row = (o = {}) => ({ businessNo: PKG, orderNo: 'PK1', status: 1, statusDesc: null, companyCode: 'zto', companyName: null, expressNo: 'N1', allowResend: true, skuIds: [A1], bizNos: [PKG], ...o });
    assert.throws(() => judgeReship({ rows: [row({ allowResend: null })], businessNo: PKG, pickupOrderNo: 'PK1' }), mismatch);
    assert.throws(() => judgeReship({ rows: [row({ allowResend: null })], businessNo: PKG }), mismatch);
    const j = judgeReship({ rows: [row(), row({ orderNo: 'PK0', status: 998, allowResend: false, skuIds: [A1] }), row({ orderNo: 'PK9', businessNo: 'OTHER' })], businessNo: PKG });
    assert.deepEqual([j.ready, j.target.orderNo, j.cancelOld, j.others.map((r) => r.orderNo)], [true, 'PK1', true, ['PK0']]);
    assert.equal(judgeReship({ rows: [row({ status: 998 })], businessNo: PKG }).cancelOld, false);
});

// ════════ the helpers of the command family ════════

test('senderSecrets: the contact and the place as texts a platform may quote — only the non-empty texts', () => {
    assert.deepEqual(senderSecrets({ contactName: 'A', phone: 'P', address: 'S', fullAddress: 'F' }), ['A', 'P', 'S', 'F']);
    assert.deepEqual(senderSecrets({ contactName: 'A', phone: undefined, address: '', fullAddress: '  ' }), ['A']);
    assert.deepEqual(senderSecrets({ contactName: null, phone: 5, address: 'S' }), ['S']);
    assert.deepEqual(senderSecrets(null), []);
    assert.deepEqual(senderSecrets(undefined), []);
});

test('finishRows: masks as the default (raw is the exception and marks the result sensitive); the secrets that are not texts are ignored; a way back is not offered for a row that sent nothing', () => {
    const row = (o = {}) => ({
        outcome: 'FAILED', undo: 'u', detail: 'the number ZT000000000001 and SECRET-X and null', request: { body: { express_no: 'ZT000000000001' } },
        answer: { message: 'SECRET-X said ZT000000000001' }, ...o,
    });
    const run = (items, opts) => finishRows({ result: { items } }, opts);
    const masked = run([row()], { numbers: ['ZT000000000001'], secrets: ['SECRET-X', null, undefined, ''] });
    assert.equal(masked.sensitive, undefined, 'masked by default');
    const [it] = masked.result.items;
    assert.equal(it.request.body.express_no, '***0001');
    assert.equal(it.detail, 'the number ***0001 and *** and null', 'a null secret does not turn the word "null" into ***');
    assert.equal(it.answer.message, '*** said ***0001');
    assert.equal(it.undo, undefined, 'a failed row offers no way back');
    const shown = run([row({ outcome: 'ACCEPTED_UNVERIFIED' })], { raw: true, numbers: ['ZT000000000001'] });
    assert.equal(shown.sensitive, true);
    assert.equal(shown.result.items[0].request.body.express_no, 'ZT000000000001');
    assert.equal(shown.result.items[0].undo, 'u', 'something may have changed: the hint stays');
    for (const outcome of ['STATE_CONFLICT', 'NO_CHANGE_NEEDED']) assert.equal(run([row({ outcome })], {}).result.items[0].undo, undefined, outcome);
    assert.deepEqual(run([row({ outcome: 'ACCEPTED_UNVERIFIED' })]).result.summary.counts.ACCEPTED_UNVERIFIED, 1);
});

test('withMoreReader: a command that can write reads over the page transport only — a read over direct HTTP is refused before anything is touched', async () => {
    await assert.rejects(() => withMoreReader({ transport: 'http' }, { env: {}, note: () => {} }, async () => 'unreached'), usage);
    await assert.rejects(() => withMoreReader({}, { env: { XHS_TRANSPORT: 'http' }, note: () => {} }, async () => 'unreached'), usage);
});
