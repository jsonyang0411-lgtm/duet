// `order-ship-online` (发货中心「在线发货」: book a courier — 整单, 拆单 or a merge group) against a simulated platform. Asserted: the page's three bodies (snake_case, `allocate_express_info` in
// the form's key order, the sender's place from the address record, the slot as "<day> HH:00:00", no header — the launcher's own posts), which of the three the options name, the
// services read (the page's own query), the offer the options must be in (service, day and slot, weight, address), the page's gates applied to what is read before anything is sent, the
// pending 未发货仅退款 gate, the agreement flag, what is read before and after (the orders and the pickup list), that the page's continue flag is never sent, that the sender's place and
// the seller are never shown, and every outcome that is not clean. The address, service and pickup ROW shapes are the page code's — the account has none.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    AGREEMENT, DEFAULT_MAX_WEIGHT, MORE_PATHS, ONLINE_PROMPTS, addressesQuery, allocateInfo, checkHours, checkPickupDay, checkWeight, chooseAddress, chooseService, chooseSlot, dayOf, defaultAppointDate,
    judgeOnlineMerge, judgeOnlineOrder, lateNote, mergeOnlineBody, newPickups, onlineFormOf, onlineMergeProblem, onlineSingleProblem, onlineSplitProblem, onlineUndoHint, parseOnlineParts,
    readAddresses, readOrder, readPickupRows, readServices, readTimeMap, serviceView, servicesQuery, singleOnlineBody, splitOnlineBody, unavailableNote, weightConflict,
} from '../src/ark/order-ship-more.mjs';
import { assertWriteRequest, writeEntry, RISK } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/order-ship-online.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';
import { A1, A2, A3, A4, P, PKG, PKG2, PKG3, SECRETS, SELLER, address, detailOf, order, pickup, platform, seq, service, sku } from './support/order-ship-more-platform.mjs';

const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const TODAY = '2026-10-08';        // the harness's NOW is Beijing 2026-10-08 14:35
// the account's address record has town_name "" and its service rows activity_id 0: the page copies both as they are
const sender = { name: 'SECRET-CONTACT', phone: 'SECRET-SENDER-PHONE', province: 'SECRET-SENDER-PROVINCE', city: 'SECRET-SENDER-CITY', district: 'SECRET-SENDER-COUNTY', town: '', street: 'SECRET-STREET', address: 'SECRET-FULL-ADDRESS' };
const alloc = (o = {}) => ({
    reserve_express_company_code: 'zto', reserve_express_company_product_code: 'standard', reserve_date_start: '2026-10-08 16:00:00', reserve_date_end: '2026-10-08 18:00:00', sender_info: { ...sender },
    activity_id: 0, estimate_weight: 1.5, ...o,
});
const post = (path, b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(b) });
const BASE = { service: 'zto', 'pickup-date': TODAY, 'pickup-hours': '16-18', weight: '1.5', 'agree-pickup-agreement': true };
const two = () => [order(PKG), order(PKG2, { skus: [sku(A3)] })];

const run = async (opts, cfg = {}) => {
    const p = platform({ orders: [order(PKG)], ...cfg });
    const h = harness(p.handler);
    const out = await cmd.run({ 'package-id': PKG, ...BASE, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const runMerge = (opts, cfg = {}) => run({ 'package-id': undefined, 'package-ids': [`${PKG},${PKG2}`], ...opts }, { orders: two(), groups: [[PKG, PKG2]], ...cfg });
const DETAIL = 'POST fulfillment/order/detail';
const UNSHIPPED = 'POST after-sales/get_unshipped_aftersale/v1';
const ADDRESSES = 'GET fulfillment/delivery_address';
const SERVICES = 'GET fulfillment/online_express_company';
const PICKUPS = 'POST pickup/order/list';
const MERGE_PAGE = 'POST fulfillment/merge/page';
const SINGLE = 'POST fulfillment/single_online_delivery';
const SPLIT = 'POST fulfillment/split_online_delivery';
const MERGE_ONLINE = 'POST fulfillment/merge_online_delivery';
const READS = [DETAIL, UNSHIPPED, ADDRESSES, SERVICES, PICKUPS];

// ════════ what the caller gives ════════

test('weight, slot and day: kg above 0 with one decimal; a slot of whole hours; a day as a date or 今天 / 明天 / 后天 (Beijing)', () => {
    assert.equal(checkWeight('1.5'), 1.5);
    assert.equal(checkWeight(2), 2);
    assert.equal(checkWeight('0.1'), 0.1);
    for (const bad of [undefined, '', '0', '0.0', '-1', 'x', '1.25', '1e2', '1001', ' ']) assert.throws(() => checkWeight(bad), usage, String(bad));
    assert.match(String((() => { try { checkWeight('1.25'); } catch (e) { return e.message; } return ''; })()), /the page rounds to one decimal \(1.3\)/);
    assert.deepEqual(checkHours('14-16'), { hourStart: 14, hourEnd: 16 });
    assert.deepEqual(checkHours(' 22 - 24 '), { hourStart: 22, hourEnd: 24 });
    for (const bad of [undefined, '', '16', '16-16', '18-16', '24-25', '1-2-3', 'a-b']) assert.throws(() => checkHours(bad), usage, String(bad));
    assert.equal(dayOf('2026-10-08', TODAY), '2026-10-08');
    assert.deepEqual(['今天', '明天', '后天', 'today', 'tomorrow'].map((x) => dayOf(x, TODAY)), ['2026-10-08', '2026-10-09', '2026-10-10', '2026-10-08', '2026-10-09']);
    assert.equal(dayOf('2026-10-31', '2026-10-30'), '2026-10-31');
    assert.equal(dayOf('明天', '2026-10-31'), '2026-11-01', 'across a month');
    assert.equal(dayOf('2026-02-30', TODAY), null);
    assert.equal(dayOf('soon', TODAY), null);
    assert.equal(checkPickupDay('明天', TODAY), '2026-10-09');
    assert.throws(() => checkPickupDay('2026-13-01', TODAY), usage);
    assert.throws(() => checkPickupDay(undefined, TODAY), usage);
    // the page's default appointment day: today, tomorrow from 18:00 (Beijing)
    assert.equal(defaultAppointDate(new Date('2026-10-08T06:35:50Z')), '2026-10-08');
    assert.equal(defaultAppointDate(new Date('2026-10-08T10:00:00Z')), '2026-10-09', '18:00 Beijing');
    assert.equal(defaultAppointDate(new Date('2026-10-08T09:59:59Z')), '2026-10-08');
    assert.equal(defaultAppointDate(new Date('2026-10-07T16:30:00Z')), '2026-10-08', '00:30 Beijing is the new day, an early hour');
});

test('parseOnlineParts: no list is one parcel of every SKU; --skus one parcel of those; --part one parcel each with its own weight; each SKU once', () => {
    assert.deepEqual(parseOnlineParts({ weight: '1.5' }), [{ skuIds: null, weight: 1.5 }]);
    assert.deepEqual(parseOnlineParts({ skus: [A1, A2], weight: '2' }), [{ skuIds: [A1, A2], weight: 2 }]);
    assert.deepEqual(parseOnlineParts({ parts: [`${A1},${A2}:2.5`, A3], weight: '1' }), [{ skuIds: [A1, A2], weight: 2.5 }, { skuIds: [A3], weight: 1 }]);
    // --weight is the default of a parcel that gives none: not needed when every --part gives its own
    assert.deepEqual(parseOnlineParts({ parts: [`${A1}:1`, `${A2}:1.5`] }), [{ skuIds: [A1], weight: 1 }, { skuIds: [A2], weight: 1.5 }]);
    assert.deepEqual(parseOnlineParts({ parts: [`${A1}:1`, `${A2}:1.5`], weight: '3' }), [{ skuIds: [A1], weight: 1 }, { skuIds: [A2], weight: 1.5 }], 'a default that is given is not used here');
    for (const [why, bad] of [
        ['no weight', { skus: [A1] }], ['no weight at all', {}], ['one part without a weight and no default', { parts: [`${A1}:1`, A2] }], ['a bad default even when every part has its own', { parts: [`${A1}:1`], weight: 'abc' }], ['skus and parts', { skus: [A1], parts: [A2], weight: '1' }], ['a SKU twice', { parts: [A1, `${A1},${A2}`], weight: '1' }],
        ['a SKU with a space', { parts: ['a b'], weight: '1' }], ['a bad part weight', { parts: [`${A1}:abc`], weight: '1' }], ['a zero part weight', { parts: [`${A1}:0`], weight: '1' }],
        ['eleven parts', { parts: Array.from({ length: 11 }, (_, i) => `S${i}`), weight: '1' }], ['a SKU twice in --skus', { skus: [A1, A1], weight: '1' }],
    ]) assert.throws(() => parseOnlineParts(bad), usage, why);
    assert.equal(onlineFormOf([{ skuIds: null, weight: 1 }]), 'single');
    assert.equal(onlineFormOf([{ skuIds: [A1], weight: 1 }]), 'split');
    assert.equal(onlineFormOf([{ skuIds: [A1], weight: 1 }, { skuIds: [A2], weight: 1 }]), 'split');
});

// ════════ the requests and the guard ════════

test('allocate_express_info: the form\'s key order in snake_case; the slot as "<day> HH:00:00"; the sender from the address record (street = the record\'s address, address = its full address); an absent value is a missing key', () => {
    const addr = readAddresses({ address_list: [address(7001, { town_name: 'SECRET-TOWN' })], total: 1 })[0];
    const svc = readServices({ pickup_service_info_list: [service('zto', { activity_id: 'ACT1', discount_instance_code: 'DISC1' })] }, TODAY)[0];
    const a = allocateInfo({ service: svc, address: addr, day: '2026-10-08', hourStart: 9, hourEnd: 11, weight: 1.5 });
    assert.deepEqual(Object.keys(a), ['reserve_express_company_code', 'reserve_express_company_product_code', 'reserve_date_start', 'reserve_date_end', 'sender_info', 'activity_id', 'discount_instance_code', 'estimate_weight']);
    assert.deepEqual(a, {
        reserve_express_company_code: 'zto', reserve_express_company_product_code: 'standard', reserve_date_start: '2026-10-08 09:00:00', reserve_date_end: '2026-10-08 11:00:00',
        sender_info: {
            name: 'SECRET-CONTACT', phone: 'SECRET-SENDER-PHONE', province: 'SECRET-SENDER-PROVINCE', city: 'SECRET-SENDER-CITY', district: 'SECRET-SENDER-COUNTY', town: 'SECRET-TOWN',
            street: 'SECRET-STREET', address: 'SECRET-FULL-ADDRESS',
        },
        activity_id: 'ACT1', discount_instance_code: 'DISC1', estimate_weight: 1.5,
    });
    assert.deepEqual(Object.keys(a.sender_info), ['name', 'phone', 'province', 'city', 'district', 'town', 'street', 'address']);
    const plain = allocateInfo({ service: readServices({ pickup_service_info_list: [service('zto')] }, TODAY)[0], address: readAddresses({ address_list: [address()], total: 1 })[0], day: '2026-10-08', hourStart: 22, hourEnd: 24, weight: 2 });
    assert.equal(plain.activity_id, 0, 'the account\'s activity_id 0 is sent as it is: the page copies the service\'s value');
    assert.equal('discount_instance_code' in plain, false, 'a service without a code has no key: an absent value is not sent');
    assert.equal(plain.sender_info.town, '', 'the record\'s empty town is sent as it is: the page copies townName');
    assert.equal(plain.reserve_date_end, '2026-10-08 24:00:00');
    assert.equal(JSON.stringify(allocateInfo({ service: svc, address: null, day: '2026-10-08', hourStart: 9, hourEnd: 11, weight: 1 })).includes('"sender_info":null'), true, 'the preview\'s null');
});

test('allocate_express_info copies the service\'s three values AS THEY ARE (the page: reserveExpressCompanyProductCode: service.serviceProductCode, activityId, discountInstanceCode): "" and 0 are sent, null is sent, an absent key is not', () => {
    const addr = readAddresses({ address_list: [address()], total: 1 })[0];
    const form = (over) => allocateInfo({ service: readServices({ pickup_service_info_list: [service('zto', over)] }, TODAY)[0], address: addr, day: '2026-10-08', hourStart: 16, hourEnd: 18, weight: 1 });
    const empty = form({ service_product_code: '', activity_id: 0 });
    assert.equal(empty.reserve_express_company_product_code, '', 'the account\'s service_product_code "" is sent as ""');
    assert.equal(empty.activity_id, 0);
    assert.equal(JSON.stringify(empty).includes('"reserve_express_company_product_code":""'), true);
    assert.equal(JSON.stringify(empty).includes('"activity_id":0'), true);
    const nulls = form({ service_product_code: null, activity_id: null, discount_instance_code: null });
    assert.equal(nulls.reserve_express_company_product_code, null);
    assert.equal(nulls.activity_id, null);
    assert.equal(nulls.discount_instance_code, null);
    const gone = form({ service_product_code: undefined, activity_id: undefined, discount_instance_code: undefined });
    for (const k of ['reserve_express_company_product_code', 'activity_id', 'discount_instance_code']) assert.equal(k in gone, false, `${k} is not sent when the service has none`);
    // a text activity id and a code come through as text
    const withCode = form({ activity_id: 'ACT1', discount_instance_code: 'DISC1' });
    assert.equal(withCode.activity_id, 'ACT1');
    assert.equal(withCode.discount_instance_code, 'DISC1');
    // every one of these is a body the guard lets through
    for (const f of [empty, nulls, gone, withCode]) assert.equal(onlineSingleProblem({ order_id: PKG, allocate_express_info: f }), null);
    // the service's key is the code and the product code ('' → "zto#"), a service with no product code is still one
    assert.equal(readServices({ pickup_service_info_list: [service('zto', { service_product_code: '' })] }, TODAY)[0].key, 'zto#');
});

test('the three bodies are the page\'s; the reads\' queries are the page\'s: the address list {page_index, page_size}, the services read with the sender\'s place and the receiver\'s REGION', () => {
    const a = alloc();
    assert.equal(JSON.stringify(singleOnlineBody({ packageId: PKG, allocate: a })), JSON.stringify({ order_id: PKG, allocate_express_info: a }));
    assert.equal(JSON.stringify(splitOnlineBody({ packageId: PKG, parts: [{ allocate: a, skuIds: [A1] }, { allocate: a, skuIds: [A2] }] })),
        JSON.stringify({ order_id: PKG, split_infos: [{ allocate_express_info: a, sku_ids: [A1] }, { allocate_express_info: a, sku_ids: [A2] }] }));
    assert.equal(JSON.stringify(mergeOnlineBody({ packageIds: [PKG, PKG2], allocate: a })), JSON.stringify({ order_ids: [PKG, PKG2], allocate_express_info: a }));
    assert.deepEqual(addressesQuery(), { page_index: 1, page_size: 200 });
    const addr = readAddresses({ address_list: [address()], total: 1 })[0];
    const q = servicesQuery({ sellerId: SELLER, packageId: PKG, address: addr, region: { province: 'SECRET-P', city: 'SECRET-C', district: 'SECRET-D' }, weight: 1.5, appointDate: TODAY, privacy: false });
    assert.deepEqual(Object.keys(q), ['seller_id', 'package_id', 'sender_province', 'sender_city', 'sender_county', 'sender_address_detail', 'receiver_province', 'receiver_city', 'receiver_county', 'weight', 'appoint_date', 'privacy_encrypted']);
    assert.equal('package_id' in servicesQuery({ sellerId: SELLER, address: addr, region: null, weight: 1, appointDate: TODAY, privacy: true }), false, 'a merge has no order id');
    assert.equal(servicesQuery({ sellerId: SELLER, address: addr, region: null, weight: 1, appointDate: TODAY, privacy: true }).receiver_province, '');
    assert.equal(MORE_PATHS.singleOnline, 'edith:/fulfillment/single_online_delivery');
    assert.deepEqual(cmd.WRITE_IDS, ['order.ship.online.single', 'order.ship.online.split', 'order.ship.online.merge']);
});

test('the guard holds each body to the page\'s: the allocate form with a carrier, a whole-hour slot on one day, the sender\'s place, a weight above 0 with one decimal; never the 商品识别码 form, never a continue flag', () => {
    const good = { order_id: PKG, allocate_express_info: alloc() };
    assert.equal(assertWriteRequest(post(MORE_PATHS.singleOnline.replace('edith:', '/api/edith'), good), 'order.ship.online.single').id, 'order.ship.online.single');
    assert.equal(assertWriteRequest(post('/api/edith/fulfillment/single_online_delivery', { order_id: PKG, allocate_express_info: alloc({ activity_id: 7, discount_instance_code: 'D' }) }), 'order.ship.online.single').id, 'order.ship.online.single');
    for (const raw of [{ reserve_express_company_product_code: '' }, { reserve_express_company_product_code: null, activity_id: null, discount_instance_code: null }, { discount_instance_code: '' }]) {
        assert.equal(assertWriteRequest(post('/api/edith/fulfillment/single_online_delivery', { order_id: PKG, allocate_express_info: alloc(raw) }), 'order.ship.online.single').id, 'order.ship.online.single', JSON.stringify(raw));
    }
    assert.equal(assertWriteRequest(post('/api/edith/fulfillment/split_online_delivery', { order_id: PKG, split_infos: [{ allocate_express_info: alloc(), sku_ids: [A1] }, { allocate_express_info: alloc(), sku_ids: [A2] }] }), 'order.ship.online.split').id, 'order.ship.online.split');
    assert.equal(assertWriteRequest(post('/api/edith/fulfillment/merge_online_delivery', { order_ids: [PKG, PKG2], allocate_express_info: alloc() }), 'order.ship.online.merge').id, 'order.ship.online.merge');
    const single = (b) => post('/api/edith/fulfillment/single_online_delivery', b);
    const withAlloc = (o) => ({ order_id: PKG, allocate_express_info: alloc(o) });
    const without = (k) => { const a = alloc(); delete a[k]; return { order_id: PKG, allocate_express_info: a }; };
    for (const [why, bad, re] of [
        ['confirm_delivery', { ...good, confirm_delivery: true }, /confirm_delivery is a continue/], ['confirmDelivery', { ...good, confirmDelivery: true }, /confirmDelivery is a continue/],
        ['a flag inside the allocate form', withAlloc({ confirm_delivery: true }), /confirm_delivery is a continue/], ['the 商品识别码 form', { ...good, sku_identify_code_info: { bar_code: '1' } }, /商品识别码.*not built/],
        ['no order', { allocate_express_info: alloc() }, /order_id must be/], ['no form', { order_id: PKG }, /allocate_express_info must be an object/],
        ['a key the form does not build', withAlloc({ pickup_time: 'x' }), /carries pickup_time/], ['a carrier with a space', withAlloc({ reserve_express_company_code: 'a b' }), /carrier code/],
        ['no carrier', without('reserve_express_company_code'), /carrier code/], ['a product code that is not a text', withAlloc({ reserve_express_company_product_code: 5 }), /product_code must be a text/],
        ['a slot that is not a whole hour', withAlloc({ reserve_date_start: '2026-10-08 16:30:00' }), /reserve_date_start must be "YYYY-MM-DD HH:00:00"/],
        ['a slot on two days', withAlloc({ reserve_date_end: '2026-10-09 18:00:00' }), /one day/], ['a slot that ends first', withAlloc({ reserve_date_end: '2026-10-08 15:00:00' }), /after reserve_date_start/],
        ['no sender', withAlloc({ sender_info: undefined }), /sender_info must be the sender's place/], ['the preview\'s null sender', withAlloc({ sender_info: null }), /sender_info must be the sender's place/],
        ['an incomplete sender', withAlloc({ sender_info: { ...sender, phone: '' } }), /sender_info.phone must be a non-empty text/], ['a sender key the form does not build', withAlloc({ sender_info: { ...sender, id: 1 } }), /sender_info carries id/],
        ['a zero weight', withAlloc({ estimate_weight: 0 }), /estimate_weight must be a number above 0/], ['a text weight', withAlloc({ estimate_weight: '1' }), /estimate_weight must be a number above 0/],
        ['two decimals', withAlloc({ estimate_weight: 1.25 }), /at most one decimal/], ['a bad activity', withAlloc({ activity_id: true }), /activity_id must be/], ['an activity with a decimal', withAlloc({ activity_id: 1.5 }), /activity_id must be/],
        ['a discount code that is not a text', withAlloc({ discount_instance_code: 7 }), /discount_instance_code must be a text/], ['a town that is not a text', withAlloc({ sender_info: { ...sender, town: 7 } }), /sender_info.town must be a text/],
        ['an unknown top key', { ...good, extra: 1 }, /body key\(s\) extra/], ['camelCase keys', { orderId: PKG, allocateExpressInfo: alloc() }, /order_id must be/],
    ]) assert.throws(() => assertWriteRequest(single(bad), 'order.ship.online.single'), (e) => refused(e) && re.test(e.message), why);
    const split = (b) => post('/api/edith/fulfillment/split_online_delivery', b);
    for (const [why, bad, re] of [
        ['no parts', { order_id: PKG, split_infos: [] }, /list of 1 to 10 parts/], ['a part with a key the page does not send', { order_id: PKG, split_infos: [{ allocate_express_info: alloc(), sku_ids: [A1], confirm_delivery: true }] }, /confirm_delivery is a continue/],
        ['a part without SKUs', { order_id: PKG, split_infos: [{ allocate_express_info: alloc(), sku_ids: [] }] }, /sku_ids must be a list of 1 to/],
        ['a SKU in two parts', { order_id: PKG, split_infos: [{ allocate_express_info: alloc(), sku_ids: [A1] }, { allocate_express_info: alloc(), sku_ids: [A1] }] }, /SKU .* is in two parts/],
        ['a bad form in a part', { order_id: PKG, split_infos: [{ allocate_express_info: alloc({ estimate_weight: 0 }), sku_ids: [A1] }] }, /split_infos\[0\]: estimate_weight/],
        ['an unknown part key', { order_id: PKG, split_infos: [{ allocate_express_info: alloc(), sku_ids: [A1], x: 1 }] }, /the part carries x/],
        ['the single form\'s key', { order_id: PKG, allocate_express_info: alloc(), split_infos: [] }, /list of 1 to 10 parts|body key/],
    ]) assert.throws(() => assertWriteRequest(split(bad), 'order.ship.online.split'), (e) => refused(e) && re.test(e.message), why);
    const merge = (b) => post('/api/edith/fulfillment/merge_online_delivery', b);
    for (const [why, bad, re] of [
        ['one order', { order_ids: [PKG], allocate_express_info: alloc() }, /order_ids must be a list of 2 to 10/], ['eleven', { order_ids: Array.from({ length: 11 }, (_, i) => `P${i}`), allocate_express_info: alloc() }, /2 to 10/],
        ['an order twice', { order_ids: [PKG, PKG], allocate_express_info: alloc() }, /twice/], ['a flag', { order_ids: [PKG, PKG2], allocate_express_info: alloc(), is_confirm_delivery: true }, /is_confirm_delivery is a continue/],
        ['no sender', { order_ids: [PKG, PKG2], allocate_express_info: alloc({ sender_info: null }) }, /sender_info must be/],
    ]) assert.throws(() => assertWriteRequest(merge(bad), 'order.ship.online.merge'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com/api/edith/fulfillment/single_online_delivery`, body: JSON.stringify(good) }, 'order.ship.online.single'), refused);
    assert.throws(() => assertWriteRequest(post('/api/edith/fulfillment/split_online_delivery', good), 'order.ship.online.single'), refused, 'another path');
    assert.throws(() => assertWriteRequest(post('/api/edith/fulfillment/batch/online_delivery', { order_ids: [PKG, PKG2], allocate_express_info: alloc() }), 'order.ship.online.merge'), refused, 'the batch form is not built');
    assert.equal(onlineSingleProblem(good), null);
    assert.equal(onlineSplitProblem({ order_id: PKG, split_infos: [{ allocate_express_info: alloc(), sku_ids: [A1] }] }), null);
    assert.equal(onlineMergeProblem({ order_ids: [PKG, PKG2], allocate_express_info: alloc() }), null);
});

test('the registry entries: buyer-contact, the undo is cancelling the pickup order, read through the pickup list, not live, the money said in the note; none of the three is a read', () => {
    for (const [id, path] of [['order.ship.online.single', '/api/edith/fulfillment/single_online_delivery'], ['order.ship.online.split', '/api/edith/fulfillment/split_online_delivery'],
        ['order.ship.online.merge', '/api/edith/fulfillment/merge_online_delivery']]) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path], [RISK.BUYER_CONTACT, 'pickup.order.cancel', 'shipping', null, 'POST', path], id);
        assert.deepEqual(e.keys, { 'order.ship.online.single': ['order_id', 'allocate_express_info'], 'order.ship.online.split': ['order_id', 'split_infos'], 'order.ship.online.merge': ['order_ids', 'allocate_express_info'] }[id],
            `${id}: the page's keys and no continue flag of any spelling`);
        assert.equal(e.http, undefined);
        assert.equal(isReadRequest('POST', path, '{}'), false, id);
        assert.match(e.note, /店铺余额自动扣|揽收后从店铺余额/, id);
    }
    assert.equal(isReadRequest('POST', '/api/edith/pickup/order/list', '{}'), true);
    assert.equal(isReadRequest('GET', '/api/edith/fulfillment/delivery_address'), true);
    assert.equal(isReadRequest('GET', '/api/edith/fulfillment/online_express_company'), true);
    assert.equal(isReadRequest('POST', '/api/edith/fulfillment/batch/online_delivery', '{}'), false);
});

// ════════ what the platform says: addresses, services, pickup orders ════════

test('readAddresses: seller_address_record_id and the texts of the sender form, strictly; the result view is the id and the default flag — never the contact or the place', () => {
    const rows = readAddresses({ address_list: [address(7001), address('7002', { delivery_default: 0 })], total: 2 });
    assert.deepEqual(rows.map((r) => [r.recordId, r.deliveryDefault]), [['7001', true], ['7002', false]]);
    assert.deepEqual(JSON.parse(JSON.stringify(rows[0])).sender, undefined);
    assert.equal(JSON.stringify(rows.map((r) => ({ ...r }))).includes('SECRET-CONTACT'), true, 'the form needs them (the request body)');
    assert.equal(JSON.stringify(rows.map((r) => ({ recordId: r.recordId, deliveryDefault: r.deliveryDefault }))).includes('SECRET'), false);
    for (const [why, bad] of [
        ['no data', null], ['no list', {}], ['a text list', { address_list: 'x' }], ['a row that is a text', { address_list: ['x'] }], ['no id', { address_list: [{ ...address(), seller_address_record_id: undefined }] }],
        ['no contact', { address_list: [address(7001, { contact_name: '' })] }], ['no phone', { address_list: [address(7001, { phone: undefined })] }], ['no full address', { address_list: [address(7001, { full_address: undefined })] }],
        ['an id twice', { address_list: [address(7001), address(7001)] }],
    ]) assert.throws(() => readAddresses(bad), mismatch, why);
    assert.deepEqual(chooseAddress(rows, '7002').address.recordId, '7002');
    assert.match(chooseAddress(rows, '9').conflict, /--sender-address-id 9 is not one of the shop's 发货地址 records \(they are: 7001, 7002\)/);
    assert.match(chooseAddress(rows, undefined).conflict, /the shop has 2 发货地址 records \(7001, 7002; 发货默认: 7001\).*does not guess/);
    assert.equal(chooseAddress([rows[0]], undefined).address.recordId, '7001');
    assert.match(chooseAddress([], undefined).conflict, /lists no 发货地址/);
});

test('readServices / readTimeMap: company_code and the typed rest; the time map\'s keys are days or 今天 / 明天 / 后天; a service the options name must be in the offer with a slot and a weight it takes', () => {
    const list = readServices({ pickup_service_info_list: [
        service('zto'), service('shunfeng', { service_product_code: 'fast', max_weight: 20, price: 22, discount_price: 18, activity_id: 9, discount_instance_code: 'DISC' }),
        service('shunfeng', { service_product_code: 'standard', available_time_map: {} }), service('yuantong', { service_product_code: null, max_weight: null }),
    ] }, TODAY);
    assert.deepEqual(list.map((s) => s.key), ['zto#standard', 'shunfeng#fast', 'shunfeng#standard', 'yuantong#']);
    assert.deepEqual(list[0].days.map((d) => [d.day, d.slots.map((x) => `${x.hourStart}-${x.hourEnd}`)]), [['2026-10-08', ['16-18', '18-20']], ['2026-10-09', ['9-11']]], '明天 is 2026-10-09 and the days are sorted');
    assert.equal(chooseService(list, 'zto').service.key, 'zto#standard');
    assert.equal(chooseService(list, 'shunfeng#fast').service.price, 22);
    assert.match(chooseService(list, 'shunfeng').conflict, /"shunfeng" names 2 services \(shunfeng#fast, shunfeng#standard\): say company#product/);
    assert.match(chooseService(list, 'sf').conflict, /lists no service "sf" for this parcel and address \(it lists: zto#standard/);
    assert.equal(chooseService(list, 'yuantong#').service.key, 'yuantong#');
    assert.equal(chooseService(list, 'yuantong').service.key, 'yuantong#');
    const zto = list[0];
    assert.deepEqual(chooseSlot(zto, '2026-10-08', { hourStart: 16, hourEnd: 18 }), { slot: { day: '2026-10-08', hourStart: 16, hourEnd: 18 } });
    assert.match(chooseSlot(zto, '2026-10-08', { hourStart: 10, hourEnd: 12 }).conflict, /no 10-12 slot on 2026-10-08 \(its slots that day: 16-18, 18-20\)/);
    assert.match(chooseSlot(zto, '2026-10-20', { hourStart: 16, hourEnd: 18 }).conflict, /no pickup on 2026-10-20 \(it lists: 2026-10-08, 2026-10-09\)/);
    assert.match(chooseSlot(list[2], '2026-10-08', { hourStart: 16, hourEnd: 18 }).conflict, /it lists: no day/);
    assert.equal(weightConflict(zto, 5), null);
    assert.match(weightConflict(zto, 5.1), /5.1 kg is over the maximum weight of zto#standard \(5 kg\)/);
    assert.equal(weightConflict(list[3], 2), null, 'a service with no maxWeight takes the page\'s default 2');
    assert.match(weightConflict(list[3], 2.1), /\(2 kg\)/);
    assert.equal(DEFAULT_MAX_WEIGHT, 2);
    assert.match(lateNote({ day: '2026-10-10', hourStart: 9, hourEnd: 11 }, new Date('2026-10-08T06:35:50Z')), /24小时|24h|24 hours/);
    assert.equal(lateNote({ day: '2026-10-08', hourStart: 16, hourEnd: 18 }, new Date('2026-10-08T06:35:50Z')), null);
    assert.deepEqual(readTimeMap({ '2026-10-09': { hourStart: 9, hourEnd: 11 } }, TODAY, 'x').map((d) => d.slots), [[{ hourStart: 9, hourEnd: 11 }]], 'one slot given as an object');
    assert.deepEqual(readTimeMap(undefined, TODAY, 'x'), []);
    for (const [why, bad] of [['no data', null], ['no list', {}], ['a text list', { pickup_service_info_list: 'x' }], ['a service that is a text', { pickup_service_info_list: ['x'] }],
        ['no company code', { pickup_service_info_list: [{ service_product_code: 'a' }] }], ['a text max weight', { pickup_service_info_list: [service('zto', { max_weight: '5' })] }],
        ['a bad time-map key', { pickup_service_info_list: [service('zto', { available_time_map: { soon: [{ hour_start: 1, hour_end: 2 }] } })] }],
        ['a slot with a text hour', { pickup_service_info_list: [service('zto', { available_time_map: { '2026-10-08': [{ hour_start: '9', hour_end: 11 }] } })] }],
        ['a slot that ends first', { pickup_service_info_list: [service('zto', { available_time_map: { '2026-10-08': [{ hour_start: 11, hour_end: 9 }] } })] }],
        ['an activity that is an object', { pickup_service_info_list: [service('zto', { activity_id: {} })] }],
        ['a product code that is a number', { pickup_service_info_list: [service('zto', { service_product_code: 5 })] }], ['a discount code that is a number', { pickup_service_info_list: [service('zto', { discount_instance_code: 5 })] }],
        ['service_available a text', { pickup_service_info_list: [service('zto', { service_available: 'yes' })] }]]) assert.throws(() => readServices(bad, TODAY), mismatch, why);
});

test('service_available is the platform\'s word the order page never reads: not a gate, shown (the offer\'s `available`, a warning, the report) — the platform answers a booking it cannot take', async () => {
    const list = readServices({ pickup_service_info_list: [service('zto', { service_available: false }), service('shunfeng', { service_available: true }), service('yuantong', { service_available: undefined })] }, TODAY);
    assert.deepEqual(list.map((s) => s.serviceAvailable), [false, true, null]);
    assert.equal(chooseService(list, 'zto').service.key, 'zto#standard', 'not a gate: the page offers it');
    assert.match(unavailableNote(list[0]), /zto#standard service_available: false; the order page does not read that field/);
    assert.equal(unavailableNote(list[1]), null);
    assert.equal(unavailableNote(list[2]), null);
    assert.deepEqual(list.map((s) => serviceView(s).available), [false, true, null]);
    // hasActivity: the account's activity_id 0 is no activity; an id or a discount instance code is one
    const act = (o) => serviceView(readServices({ pickup_service_info_list: [service('zto', o)] }, TODAY)[0]).hasActivity;
    assert.equal(act({}), false, 'activity_id 0, no code');
    assert.equal(act({ activity_id: null }), false);
    assert.equal(act({ activity_id: '' }), false);
    assert.equal(act({ activity_id: 7 }), true);
    assert.equal(act({ activity_id: 'ACT1' }), true);
    assert.equal(act({ discount_instance_code: 'DISC1' }), true);
    assert.equal(act({ discount_instance_code: '' }), false);
    const c = await run({ check: true }, { services: [service('zto', { service_available: false })] });
    assert.equal(c.r.check.executeWould.outcome, 'SEND');
    assert.equal(c.r.check.offers[0][0].available, false);
    assert.equal(c.r.check.warnings.length, 1);
    assert.match(c.r.check.warnings[0], /service_available: false/);
    const e = await run({ execute: true }, { services: [service('zto', { service_available: false })] });
    assert.equal(e.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(e.it.state.pickup.serviceMarkedUnavailable, ['zto#standard']);
});

test('readPickupRows: the page\'s row (business_no, order{order_no, status, company_code | company_platform, express_no, extend_fields.allow_resend}, sku_list[{biz_no, sku_id}]); empty next to count 0 only; newPickups counts what a send created', () => {
    const data = { count: 2, order_list: [pickup(PKG, 'PK1', { skuIds: [A1, A2] }), { ...pickup('M-1', 'PK2'), order: { ...pickup('M-1', 'PK2').order, company_platform: 'zto', company_code: undefined, status: 998 }, sku_list: [{ biz_no: PKG, sku_id: A1 }, { biz_no: PKG2, sku_id: A3 }] }] };
    const rows = readPickupRows(data);
    assert.deepEqual(rows.map((r) => [r.businessNo, r.orderNo, r.status, r.companyCode, r.allowResend, r.skuIds, r.bizNos]),
        [[PKG, 'PK1', 1, 'zto', true, [A1, A2], [PKG]], ['M-1', 'PK2', 998, 'zto', true, [A1, A3], [PKG, PKG2]]]);
    assert.deepEqual(readPickupRows({ count: 0 }), []);
    for (const [why, bad] of [['no data', null], ['no list next to a count', { count: 3 }], ['a text list', { count: 1, order_list: 'x' }], ['a row that is a text', { count: 1, order_list: ['x'] }],
        ['no business_no', { count: 1, order_list: [{ order: { order_no: 'a', status: 1 } }] }], ['no order', { count: 1, order_list: [{ business_no: 'a' }] }],
        ['no order_no', { count: 1, order_list: [{ business_no: 'a', order: { status: 1 } }] }], ['a text status', { count: 1, order_list: [{ business_no: 'a', order: { order_no: 'x', status: '1' } }] }],
        ['allow_resend a text', { count: 1, order_list: [{ business_no: 'a', order: { order_no: 'x', status: 1, extend_fields: { allow_resend: 'yes' } } }] }]]) assert.throws(() => readPickupRows(bad), mismatch, why);
    const before = readPickupRows({ count: 1, order_list: [pickup(PKG, 'PK1')] });
    const after = readPickupRows({ count: 3, order_list: [pickup(PKG, 'PK1'), pickup(PKG, 'PK2'), { ...pickup(PKG, 'PK3'), order: { ...pickup(PKG, 'PK3').order, status: 998 } }] });
    assert.deepEqual(newPickups({ before, after, businessNos: [PKG], orderIds: [PKG] }).map((r) => r.orderNo), ['PK2'], 'a cancelled one is not a booking');
    assert.match(onlineUndoHint({ pickups: [{ businessNo: PKG, orderNo: 'PK2' }] }), /xhs pickup-cancel --business-no P100000000000000001 --pickup-order-no PK2 --execute/);
    assert.match(onlineUndoHint({ pickups: null }), /xhs pickup-cancel --business-no <the order's number>/);
    assert.equal(ONLINE_PROMPTS[402].continuable, true);
    assert.match(AGREEMENT.title, /RED在线寄件服务协议/);
});

test('judgeOnlineOrder / judgeOnlineMerge: the page\'s gates and the page\'s own choice of form; each refusal in words', () => {
    const read = (o) => readOrder(detailOf(o), o.id);
    const one = (o, parts = [{ skuIds: null, weight: 1 }]) => judgeOnlineOrder({ order: read(o), parts });
    const good = one(order(PKG));
    assert.deepEqual([good.ready, good.form, good.deliveryPackageId, good.shipIds, good.leftIds], [true, 'single', PKG, [A1, A2], []]);
    const c = (o, parts) => { const r = one(o, parts); assert.equal(r.ready, undefined); return r.conflict; };
    assert.match(c(order(PKG, { forbidOnline: true })), /forbids 在线寄件 for this order \(forbid_online_pickup_delivery is true/);
    assert.match(c(order(PKG, { status: 6 })), /offers 发货 for/);
    assert.match(c(order(PKG, { logisticsType: 52 })), /order-ship-virtual/);
    assert.match(c(order(PKG, { qic: true })), /QIC order/);
    assert.match(c(order(PKG, { tags: ['COUNTRY_SUBSIDY_SUPPLY_SALE'] })), /商品识别码/);
    assert.match(c(order(PKG, { skus: [sku(A1, { canShip: false })] })), /can_ship is false/);
    assert.match(c(order(PKG), [{ skuIds: [A3], weight: 1 }]), /SKU00000000000000000A3 is not in the un-shipped delivery package/);
    assert.equal(one(order(PKG, { privacy: true })).ready, true, 'a privacy order may be sent on its own');
    // the page's choice of form
    const subset = one(order(PKG), [{ skuIds: [A2], weight: 1 }]);
    assert.deepEqual([subset.ready, subset.form, subset.leftIds], [true, 'split', [A1]]);
    assert.match(c(order(PKG), [{ skuIds: [A1, A2], weight: 1 }]), /those SKUs are all the order has not shipped yet, in one parcel: the page sends that as 整单/);
    const partial = order(PKG, { status: 55, skus: [sku(A1, { shipped: true, company: 'zto', no: 'N1' }), sku(A2), sku(A3)] });
    assert.match(c(partial), /this order is 部分发货 \(55\): the page ships what is left of it with the 拆单 form — name the SKUs that are left with --skus \(SKU00000000000000000A2, SKU00000000000000000A3\)/);
    assert.equal(one(partial, [{ skuIds: [A2, A3], weight: 1 }]).form, 'split');
    // a merge
    const m = (os) => judgeOnlineMerge({ orders: os.map(read) });
    assert.deepEqual(m(two()).perOrder.map((p) => [p.packageId, p.shipIds]), [[PKG, [A1, A2]], [PKG2, [A3]]]);
    assert.match(m([order(PKG), order(PKG2, { privacy: true })]).conflict, /P100000000000000002: a 隐私订单 \(PRIVACY_ENCRYPTED\) is skipped by the platform's merged pickup/);
    assert.match(m([order(PKG), order(PKG2, { forbidOnline: true })]).conflict, /P100000000000000002: the platform forbids 在线寄件/);
    assert.match(m([order(PKG), order(PKG2, { skus: [sku(A3, { shipped: true, company: 'zto', no: 'N' })], status: 6 })]).conflict, /P100000000000000002: the page offers 发货 for/);
});

// ════════ the command: preview and --check ════════

test('preview (整单): the exact request with the sender\'s place as null, the options echoed with the agreement and the fee note; nothing read, nothing sent, no header', async () => {
    const { r, it, h, out } = await run({ 'agree-pickup-agreement': undefined });
    assert.deepEqual([h.seen.length, r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.validatedLive], [0, false, 'PREVIEW_ONLY', 'order.ship.online.single', 'buyer-contact', false]);
    assert.deepEqual(it.request, {
        method: 'POST', url: `https://ark.xiaohongshu.com/api/edith/fulfillment/single_online_delivery`, headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        body: { order_id: PKG, allocate_express_info: { reserve_express_company_code: 'zto', reserve_date_start: '2026-10-08 16:00:00', reserve_date_end: '2026-10-08 18:00:00', sender_info: null, estimate_weight: 1.5 } },
    });
    assert.deepEqual([r.object, r.form, r.packageId, r.service, r.pickup, r.parcels], ['order-ship-online', 'single', PKG, 'zto', { day: '2026-10-08', hours: '16-18' }, [{ skuIds: 'every SKU the order has not shipped yet', weightKg: 1.5 }]]);
    assert.deepEqual([r.agreement.agreed, r.agreement.url], [false, AGREEMENT.url]);
    assert.match(r.fee, /运费在包裹被揽收后从店铺余额自动扣/);
    assert.match(r.note, /^nothing was read or sent\./);
    assert.match(it.undo, /xhs pickup-cancel/);
    assert.equal(out.exitCode, 0);
    // the preview is not a request that could be sent: the sender is not known yet
    assert.throws(() => assertWriteRequest({ method: 'POST', url: it.request.url, body: JSON.stringify(it.request.body) }, 'order.ship.online.single'), refused);
});

test('preview: the product the options name is in the body as named (company#product, company# is the empty product); a company alone has none until the services are read', async () => {
    const body = async (service) => (await run({ service })).it.request.body.allocate_express_info;
    assert.equal('reserve_express_company_product_code' in await body('zto'), false);
    assert.equal((await body('shunfeng#231')).reserve_express_company_product_code, '231');
    assert.equal((await body('yuantong#')).reserve_express_company_product_code, '', 'the account\'s empty product code, as the page would copy it');
    assert.equal((await body('shunfeng#231')).reserve_express_company_code, 'shunfeng');
});

test('preview of the other two forms: 拆单 names its parcels with their weights, 合并 the group; the write id follows the options', async () => {
    const split = await run({ part: [`${A1}:1.2`, A2] });
    assert.equal(split.r.write.id, 'order.ship.online.split');
    assert.equal(split.it.request.url, 'https://ark.xiaohongshu.com/api/edith/fulfillment/split_online_delivery');
    assert.deepEqual(split.it.request.body.split_infos.map((p) => [p.sku_ids, p.allocate_express_info.estimate_weight]), [[[A1], 1.2], [[A2], 1.5]]);
    assert.equal(split.h.seen.length, 0);
    const skus = await run({ skus: [A1, A2] });
    assert.deepEqual([skus.r.write.id, skus.it.request.body.split_infos.length, skus.it.request.body.split_infos[0].sku_ids], ['order.ship.online.split', 1, [A1, A2]]);
    const merge = await runMerge({});
    assert.deepEqual([merge.r.write.id, merge.r.form, merge.r.packageIds, merge.h.seen.length], ['order.ship.online.merge', 'merge', [PKG, PKG2], 0]);
    assert.deepEqual(merge.it.request.body.order_ids, [PKG, PKG2]);
    assert.equal('packageId' in merge.r, false);
});

test('--check reads the order, the pending applications, the 发货地址 list, the services (the page\'s query) and the pickup list, sends NOTHING, and shows the offer, the quote and what --execute would do', async () => {
    const { r, it, h, st, out } = await run({ check: true });
    assert.deepEqual(seq(h), READS);
    assert.deepEqual(st.writes, []);
    assert.deepEqual(st.detailBodies, [{ package_id: PKG, need_sku_electronic_pick_status: true }]);
    assert.deepEqual(st.addressQuery, { page_index: '1', page_size: '200' });
    assert.deepEqual(st.servicesQuery, {
        seller_id: SELLER, package_id: PKG, sender_province: 'SECRET-SENDER-PROVINCE', sender_city: 'SECRET-SENDER-CITY', sender_county: 'SECRET-SENDER-COUNTY', sender_address_detail: 'SECRET-STREET',
        receiver_province: 'SECRET-P', receiver_city: 'SECRET-C', receiver_county: 'SECRET-D', weight: '1.5', appoint_date: TODAY, privacy_encrypted: 'false',
    });
    assert.deepEqual(st.pickupBodies.map((b) => Object.keys(b)), [['page_no', 'page_size', 'delivery_start_time', 'delivery_end_time', 'business_no']]);
    const headers = Object.fromEntries(h.seen.map((s) => [s.pathname, 'bill-type' in s.headers ? s.headers['bill-type'] : null]));
    assert.deepEqual(headers, { [P.detail]: null, [P.unshipped]: 'xhs', [P.addresses]: 'xhs', [P.services]: 'xhs', [P.pickups]: 'xhs' });
    assert.deepEqual([r.executed, r.summary.overall, it.outcome, out.exitCode], [false, 'PREVIEW_ONLY', 'PREVIEW', 0]);
    assert.deepEqual(r.check.executeWould, { outcome: 'SEND', write: 'order.ship.online.single', form: 'single', parcels: 1, skusSent: 2 });
    assert.deepEqual(r.check.senderAddress, { recordId: '7001', deliveryDefault: true });
    assert.deepEqual(r.check.quote, [{ service: 'zto#standard', weightKg: 1.5, price: 12.5, discountPrice: null, payable: 12.5, original: null, discounted: false, maxWeightKg: 5 }]);
    assert.deepEqual(r.check.offers[0][0].slots, [{ day: '2026-10-08', hours: ['16-18', '18-20'] }, { day: '2026-10-09', hours: ['9-11'] }]);
    assert.deepEqual(r.check.orders, [{ packageId: PKG, status: '待配货 (4)', logistics: 'auto', logisticsType: 7, forbidOnlinePickup: false, privacyOrder: false, unshippedSkus: [A1, A2] }]);
    // the request is settled with the address record: the sender's place is in the body and shown as "***"
    assert.deepEqual(it.request.body.allocate_express_info.sender_info, Object.fromEntries(['name', 'phone', 'province', 'city', 'district', 'town', 'street', 'address'].map((k) => [k, '***'])));
    assert.equal(it.request.body.allocate_express_info.reserve_express_company_product_code, 'standard');
    const shown = JSON.stringify(r);
    for (const v of [...SECRETS, SELLER]) assert.equal(shown.includes(v), false, v);
    assert.deepEqual(h.notes, ['[READ] --check: reading the order(s), the pending 未发货仅退款 applications, the 发货地址 list, the services and the pickup list (read only); nothing is sent']);
    const raw = await run({ check: true, raw: true });
    assert.equal(raw.it.request.body.allocate_express_info.sender_info.name, 'SECRET-CONTACT');
    assert.equal(raw.out.sensitive, true);
});

test('--execute says the page\'s own warnings before it sends (a pickup more than 24 hours away is a 揽收超时 risk) and keeps them in the row; nothing is withheld', async () => {
    const far = service('zto', { available_time_map: { '2026-10-10': [{ hour_start: 9, hour_end: 11 }] } });
    const e = await run({ execute: true, 'pickup-date': '2026-10-10', 'pickup-hours': '9-11' }, { services: [far] });
    assert.equal(e.it.outcome, 'VERIFIED_SUCCESS');
    const warn = e.h.notes.filter((n) => n.startsWith('[WARN] '));
    assert.equal(warn.length, 1);
    assert.match(warn[0], /24h未揽收会构成揽收超时违规/);
    assert.deepEqual(e.it.state.pickup.warnings, [warn[0].slice('[WARN] '.length)]);
    const near = await run({ execute: true });
    assert.deepEqual(near.h.notes.filter((n) => n.startsWith('[WARN] ')), []);
    assert.equal('warnings' in near.it.state.pickup, false);
});

test('--check says STATE_CONFLICT with the reason at the first thing that is not in the offer, and stops reading there', async () => {
    const cases = [
        ['an order the platform forbids online pickup for', {}, { orders: [order(PKG, { forbidOnline: true })] }, /forbids 在线寄件/, 1],
        ['pending applications', {}, { pending: { [PKG]: [{ returns_id: 'R1' }] } }, /pending 未发货仅退款 application\(s\) \(R1\)/, 2],
        ['no address', {}, { addresses: [] }, /lists no 发货地址/, 3],
        ['two addresses', {}, { addresses: [address(7001), address(7002, { delivery_default: 0 })] }, /does not guess — name one with --sender-address-id/, 3],
        ['an address that is not the shop\'s', { 'sender-address-id': '999' }, {}, /is not one of the shop's 发货地址 records/, 3],
        ['a service the platform does not offer', { service: 'sf' }, {}, /lists no service "sf"/, 4],
        ['a day the service has no pickup', { 'pickup-date': '2026-10-20' }, {}, /has no pickup on 2026-10-20/, 4],
        ['a slot the service does not list', { 'pickup-hours': '10-12' }, {}, /has no 10-12 slot on 2026-10-08/, 4],
        ['a weight over the service\'s limit', { weight: '6' }, {}, /6 kg is over the maximum weight of zto#standard \(5 kg\)/, 4],
    ];
    for (const [why, opts, cfg, re, reads] of cases) {
        const { r, h } = await run({ check: true, ...opts }, cfg);
        assert.equal(r.check.executeWould.outcome, 'STATE_CONFLICT', why);
        assert.match(r.check.executeWould.why, re, why);
        assert.equal(h.seen.length, reads, why);
    }
});

// ════════ the command: --execute ════════

test('execute 整单: the order, the pending applications, the addresses, the services, the pickup list, ONE single_online_delivery as the page sends it (no header), the order and the pickups again → VERIFIED_SUCCESS', async () => {
    const { r, it, h, st, out } = await run({ execute: true });
    assert.deepEqual(seq(h), [...READS, SINGLE, DETAIL, PICKUPS]);
    const sent = h.seen[READS.length];
    assert.equal(sent.pathname, '/api/edith/fulfillment/single_online_delivery');
    assert.deepEqual(Object.keys(sent.body), ['order_id', 'allocate_express_info']);
    assert.deepEqual(sent.body, { order_id: PKG, allocate_express_info: alloc() });
    assert.deepEqual(Object.keys(sent.body.allocate_express_info), ['reserve_express_company_code', 'reserve_express_company_product_code', 'reserve_date_start', 'reserve_date_end', 'sender_info', 'activity_id', 'estimate_weight']);
    assert.equal('bill-type' in sent.headers, false, 'the launcher\'s own post carries no bill-type');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall, r.executed, r.write.id], ['VERIFIED_SUCCESS', 0, 1, PKG, 'VERIFIED', true, 'order.ship.online.single']);
    assert.deepEqual(it.readBack.matched, ['orderStatus', 'pickupOrders', A1, A2]);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.readBack.info.orders, { [PKG]: { orderStatus: 6, orderStatusDesc: '已发货未签收' } });
    assert.deepEqual(it.readBack.info.pickupOrders.map((p) => [p.businessNo, p.pickupOrderNo, p.status]), [[PKG, 'NEWPK1', 1]]);
    assert.equal(it.readBack.info.pickupOrders[0].expressNoTail, '***0001');
    assert.deepEqual(it.state.pickup, { form: 'single', parcels: 1, service: ['zto#standard'], orders: { [PKG]: { before: 4, after: 6 } } });
    assert.equal(it.undo, `the order is already 已发货 (a pickup order was created) and no page revokes that; before the courier takes the parcel the pickup order can be cancelled — the order then keeps its status and a waybill that is not the carrier's: xhs pickup-cancel --business-no ${PKG} --pickup-order-no NEWPK1 --execute`);
    const shown = JSON.stringify({ ...r, items: r.items.map(({ undo, ...x }) => x) });
    for (const v of [...SECRETS, SELLER]) assert.equal(shown.includes(v), false, v);
    assert.equal(h.notes.length, 1);
    assert.match(h.notes[0], /^\[WRITE\] one order detail read per order, one pending-aftersale read per order, the 发货地址 list, one services read per parcel, the pickup list, ONE single_online_delivery/);
});

test('execute 拆单: each parcel has its own services read (its weight) and its own pickup order; the SKUs left are not touched → VERIFIED_SUCCESS; the way back names every pickup order', async () => {
    const cfg = { orders: [order(PKG, { skus: [sku(A1), sku(A2), sku(A3), sku(A4)] })], services: [service('zto')] };
    const { it, h, st } = await run({ execute: true, part: [`${A1},${A2}:2`, `${A3}:1`] }, cfg);
    assert.deepEqual(seq(h), [DETAIL, UNSHIPPED, ADDRESSES, SERVICES, SERVICES, PICKUPS, SPLIT, DETAIL, PICKUPS]);
    assert.deepEqual(st.queries.map((q) => q.weight), ['2', '1']);
    const sent = h.seen.find((s) => s.pathname === '/api/edith/fulfillment/split_online_delivery');
    assert.deepEqual(Object.keys(sent.body), ['order_id', 'split_infos']);
    assert.deepEqual(sent.body.split_infos.map((p) => [Object.keys(p), p.sku_ids, p.allocate_express_info.estimate_weight]), [[['allocate_express_info', 'sku_ids'], [A1, A2], 2], [['allocate_express_info', 'sku_ids'], [A3], 1]]);
    assert.deepEqual([it.outcome, it.targetId, st.writes.length], ['VERIFIED_SUCCESS', PKG, 1]);
    assert.deepEqual(it.readBack.matched, ['orderStatus', 'pickupOrders', A1, A2, A3]);
    assert.deepEqual(it.state.pickup.orders, { [PKG]: { before: 4, after: 55 } });
    assert.match(it.undo, /pickup-cancel --business-no P100000000000000001 --pickup-order-no NEWPK1 --execute   or   xhs pickup-cancel --business-no P100000000000000001 --pickup-order-no NEWPK2 --execute/);
    assert.equal(st.orders.get(PKG).skus.find((s) => s.id === A4).shipped, false);
});

test('execute 合并: every order, the platform\'s group, the pending applications, one services read (no order id), ONE merge_online_delivery in the group\'s order → VERIFIED_SUCCESS', async () => {
    const { r, it, h, st, out } = await runMerge({ execute: true, 'package-ids': [`${PKG2},${PKG}`] });
    assert.deepEqual(seq(h), [DETAIL, DETAIL, MERGE_PAGE, UNSHIPPED, UNSHIPPED, ADDRESSES, SERVICES, PICKUPS, MERGE_ONLINE, DETAIL, DETAIL, PICKUPS]);
    assert.deepEqual(st.mergePageBodies, [{ order_id: PKG2 }]);
    assert.equal('package_id' in st.servicesQuery, false);
    assert.deepEqual(st.pickupBodies.map((b) => 'business_no' in b), [false, false], 'a merged pickup has no business number of its own');
    const sent = h.seen.find((s) => s.pathname === '/api/edith/fulfillment/merge_online_delivery');
    assert.deepEqual(Object.keys(sent.body), ['order_ids', 'allocate_express_info']);
    assert.deepEqual(sent.body.order_ids, [PKG, PKG2], 'the platform\'s group order');
    assert.deepEqual([it.outcome, out.exitCode, r.write.id, st.writes.length], ['VERIFIED_SUCCESS', 0, 'order.ship.online.merge', 1]);
    assert.deepEqual(it.readBack.matched, ['pickupOrders', `${PKG}/orderStatus`, `${PKG}/${A1}`, `${PKG}/${A2}`, `${PKG2}/orderStatus`, `${PKG2}/${A3}`]);
    assert.match(it.undo, /pickup-cancel --business-no MERGE-BIZ-1 --pickup-order-no NEWPK1 --execute/);
});

test('--agree-pickup-agreement is the page\'s agreement dialog: --execute without it is a usage error before anything is read; the flag is not in the body', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'package-id': PKG, ...BASE, 'agree-pickup-agreement': undefined, execute: true }, h.ctx), (e) => usage(e) && /--agree-pickup-agreement.*RED在线寄件服务协议/.test(e.message));
    assert.equal(h.seen.length, 0);
    const { st } = await run({ execute: true });
    assert.equal(JSON.stringify(st.writes[0].body).includes('agree'), false);
});

test('refused before sending (STATE_CONFLICT), each in the page\'s or the platform\'s words, nothing written', async () => {
    const cases = [
        ['an order the platform forbids online pickup for', {}, { orders: [order(PKG, { forbidOnline: true })] }, /forbids 在线寄件/],
        ['a shipped order', {}, { orders: [order(PKG, { status: 6 })] }, /offers 发货 for/],
        ['a QIC order', {}, { orders: [order(PKG, { qic: true })] }, /QIC order/],
        ['a SKU the server will not ship', {}, { orders: [order(PKG, { skus: [sku(A1, { canShip: false, reason: '已退款' })] })] }, /can_ship is false: 已退款/],
        ['pending applications', {}, { pending: { [PKG]: [{ returns_id: 'R1' }] } }, /--ack-unshipped-aftersale/],
        ['no address', {}, { addresses: [] }, /lists no 发货地址/],
        ['a service not in the offer', { service: 'yuantong' }, {}, /lists no service "yuantong"/],
        ['a slot not in the offer', { 'pickup-hours': '7-9' }, {}, /has no 7-9 slot/],
        ['a weight over the limit', { weight: '5.5' }, {}, /over the maximum weight/],
        ['the 整单 form for an order the page ships as 拆单', {}, { orders: [order(PKG, { status: 55, skus: [sku(A1, { shipped: true, company: 'zto', no: 'N' }), sku(A2)] })] }, /name the SKUs that are left with --skus/],
        ['an order that is not there', {}, { orders: [] }, /is not found/],
    ];
    for (const [why, opts, cfg, re] of cases) {
        const { r, st, out } = await run({ execute: true, ...opts }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode, r.summary.overall], ['STATE_CONFLICT', 0, 1, 'REFUSED'], why);
        assert.match(r.items[0].detail, /^nothing was sent: /, why);
        assert.match(r.items[0].detail, re, why);
        assert.equal('undo' in r.items[0], false, `${why}: nothing was sent, so no way back is offered`);
    }
    const merge = await runMerge({ execute: true }, { groups: [] });
    assert.match(merge.it.detail, /no merge group that holds/);
    const privacy = await runMerge({ execute: true }, { orders: [order(PKG), order(PKG2, { skus: [sku(A3)], privacy: true })] });
    assert.match(privacy.it.detail, /a 隐私订单 \(PRIVACY_ENCRYPTED\) is skipped by the platform's merged pickup/);
    assert.equal(privacy.st.writes.length, 0);
});

test('--ack-unshipped-aftersale ships over pending applications (the page\'s dialog; not in the body)', async () => {
    const { it, st } = await run({ execute: true, 'ack-unshipped-aftersale': true }, { pending: { [PKG]: [{ returns_id: 'R1' }] } });
    assert.deepEqual([it.outcome, st.writes.length], ['VERIFIED_SUCCESS', 1]);
    assert.equal(JSON.stringify(st.writes[0].body).includes('ack'), false);
});

// ════════ what the platform answers ════════

test('a platform that says ok without booking → ACCEPTED_UNVERIFIED with each field as the order and the pickup list show it, the reads repeated without re-sending; ONE POST', async () => {
    const { it, h, st, out, r } = await run({ execute: true }, { ignore: true });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode, r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, 'UNCERTAIN']);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.deepEqual(it.readBack.mismatched.map((m) => m.field), ['orderStatus', 'pickupOrders', A1, A2]);
    assert.deepEqual(it.readBack.mismatched[1], { field: 'pickupOrders', requested: 1, observed: 0 });
    assert.match(it.recheck, /a second send would book a second courier/);
    assert.match(it.undo, /^the order is already 已发货/, 'something may have changed: the hint stays');
});

test('a pickup list that cannot be read in full or at all → the shipment is read back from the order, the pickup order is said to be unconfirmed (ACCEPTED_UNVERIFIED), never a failure', async () => {
    // the list reports 25 pickup orders and gives a different row per page up to the page cap: it is never complete
    const p = platform({ orders: [order(PKG)] });
    const h = harness((r) => {
        if (r.pathname === P.pickups && p.st.writes.length) {
            const n = r.body.page_no;
            return { code: 200, success: true, msg: 'ok', data: { count: 25, order_list: Array.from({ length: 10 }, (_, i) => pickup(`P-OTHER-${n}-${i}`, `PK${n}-${i}`)) } };
        }
        return p.handler(r);
    });
    const out = await cmd.run({ 'package-id': PKG, ...BASE, execute: true }, h.ctx);
    const it = out.result.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.unverified, ['pickupOrders']);
    assert.match(it.detail, /the pickup list could not be read in full \(\d+ of 25/);
    assert.deepEqual(it.readBack.matched, ['orderStatus', A1, A2]);
    assert.equal(p.st.writes.length, 1);
    // a list that answers an error after the send: the shipment is still read back from the order
    const broken = platform({ orders: [order(PKG)] });
    const h2 = harness((r) => (r.pathname === P.pickups && broken.st.writes.length ? { code: -1, success: false, msg: '服务端处理失败' } : broken.handler(r)));
    const out2 = await cmd.run({ 'package-id': PKG, ...BASE, execute: true }, h2.ctx);
    assert.equal(out2.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(out2.result.items[0].detail, /the pickup list could not be read/);
    assert.deepEqual(out2.result.items[0].readBack.matched, ['orderStatus', A1, A2]);
    // a list whose page parameter is not honoured (the same first row twice) is a changed answer, said so
    const same = platform({ orders: [order(PKG)] });
    const h3 = harness((r) => (r.pathname === P.pickups && same.st.writes.length ? { code: 200, success: true, msg: 'ok', data: { count: 25, order_list: [pickup('P-OTHER-1', 'PKX')] } } : same.handler(r)));
    const out3 = await cmd.run({ 'package-id': PKG, ...BASE, execute: true }, h3.ctx);
    assert.equal(out3.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(out3.result.items[0].detail, /the pickup list could not be read/);
});

test('the platform says no: 402 is the page\'s confirm dialog (words, code, what the page would have asked; never the continue flag); 店铺余额不足 is named; failed orders by id; any other code is the plain no', async () => {
    const c402 = await run({ execute: true }, { answer: { code: 402, success: false, msg: '提示：确认寄件？' } });
    assert.equal(c402.it.outcome, 'FAILED');
    assert.deepEqual([c402.it.platformPrompt.code, c402.it.platformPrompt.continuable], [402, true]);
    assert.match(c402.it.detail, /code 402: 提示：确认寄件？ — the page would show 「提示 \/ 确认/);
    assert.equal(JSON.stringify(c402.st.writes).includes('confirm_delivery'), false);
    assert.equal(c402.st.writes.length, 1);
    assert.equal(c402.h.seen.filter((s) => s.pathname === P.detail).length, 1, 'the order is not read again: the platform said no');
    assert.equal('undo' in c402.it, false);
    const funds = await run({ execute: true }, { answer: { code: 500, success: false, msg: '店铺余额不足，无法寄件' } });
    assert.equal(funds.it.outcome, 'FAILED');
    assert.match(funds.it.detail, /the shop balance is not enough for the pickup .*does not move money/);
    const failed = await runMerge({ execute: true }, { answer: { code: 500, success: false, msg: '部分订单寄件失败', data: { failed_orders: [{ order_id: PKG2 }] } } });
    assert.deepEqual(failed.it.failedOrders, [PKG2]);
    const other = await run({ execute: true }, { answer: { code: 401, success: false, msg: 'x' } });
    assert.deepEqual([other.it.outcome, other.it.platformPrompt], ['FAILED', undefined]);
});

test('an ok answer that counts failed orders is read back all the same: not applied → FAILED with the platform\'s count; applied anyway → OBSERVED_DESIRED_STATE', async () => {
    const failed = await runMerge({ execute: true }, { ignore: true, data: { success_count: 1, failed_count: 1, failed_orders: [{ order_id: PKG2, reason: 'x' }] } });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: the platform could not ship 1 order\(s\) \(P100000000000000002\)/);
    const applied = await runMerge({ execute: true }, { data: { failed_count: 1 } });
    assert.equal(applied.it.outcome, 'OBSERVED_DESIRED_STATE');
});

test('what cannot be read before sending stops the run (FAILED, not sent) with the reason; a changed shape is a SCHEMA_MISMATCH row', async () => {
    const cases = [
        ['an address list that is not the page\'s', { addressesAnswer: ok({ data: [] }) }, /no address_list/],
        ['no services list', { servicesAnswer: ok({ not: 'a list' }) }, /no pickup_service_info_list/],
        ['a service without a company', { servicesAnswer: ok({ pickup_service_info_list: [{ service_product_code: 'x' }] }) }, /has no company_code/],
        ['a pickup row without an order number', { pickupsAnswer: { code: 200, success: true, msg: 'ok', data: { count: 1, order_list: [{ business_no: 'a', order: { status: 1 } }] } } }, /has no order.order_no/],
        ['no forbid_online_pickup_delivery', { detailOver: { [PKG]: { forbid_online_pickup_delivery: undefined } } }, /forbid_online_pickup_delivery is not stated/],
        ['no seller_id', { detailOver: { [PKG]: { seller_id: undefined } } }, /seller_id is not stated/],
    ];
    for (const [why, cfg, re] of cases) {
        const { it, st, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], why);
        assert.match(it.detail, /^not sent: the current state could not be read \(/, why);
        assert.match(it.detail, re, why);
    }
});

test('the sender\'s place, the seller and the buyers are never in a result — not in the preview, a check, a conflict, a send, a failure that echoes them, a read-back that differs', async () => {
    const runs = [await run({}), await run({ check: true }), await run({ execute: true }), await run({ execute: true }, { addresses: [] }), await run({ execute: true }, { ignore: true }),
        await run({ execute: true }, { answer: { code: 402, success: false, msg: '寄件失败' } }), await runMerge({ check: true }), await runMerge({ execute: true }), await run({ execute: true, part: [`${A1}`, `${A2}`] }),
        // a refusal that quotes the sender's phone, contact and address
        await run({ execute: true }, { answer: { code: 403, success: false, msg: '寄件人 SECRET-CONTACT 手机号 SECRET-SENDER-PHONE 地址 SECRET-STREET / SECRET-FULL-ADDRESS 有误' } }),
        await run({ execute: true }, { answer: { code: 402, success: false, msg: '请确认 SECRET-SENDER-PHONE' } })];
    // the words are the platform's, with the sender's values "***" in them
    assert.match(runs[runs.length - 2].it.answer?.message ?? runs[runs.length - 2].it.detail, /寄件人 \*\*\* 手机号 \*\*\* 地址 \*\*\* \/ \*\*\* 有误/);
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...SECRETS, SELLER]) assert.equal(text.includes(v), false, v);
    }
});

test('every request of the command is made as fulfillmentorderark, the application of the page — the reads and the write', async () => {
    const p = platform({ orders: [order(PKG)] });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run({ 'package-id': PKG, ...BASE, execute: true }, h.ctx);
    assert.equal(apps.length, 8);
    assert.deepEqual([...new Set(apps)], ['fulfillmentorderark']);
});

// ════════ usage and the CLI ════════

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const good = { 'package-id': PKG, ...BASE };
    const bad = [
        {}, { ...good, 'package-id': undefined }, { ...good, 'package-id': 'a b' }, { ...good, 'package-ids': [`${PKG},${PKG2}`] }, { ...good, 'package-id': undefined, 'package-ids': [PKG] },
        { ...good, 'package-id': undefined, 'package-ids': [`${PKG},${PKG2}`], skus: [A1] }, { ...good, service: undefined }, { ...good, service: 'a b' }, { ...good, service: 'a#b#c' },
        { ...good, 'pickup-date': undefined }, { ...good, 'pickup-date': '2026-02-30' }, { ...good, 'pickup-hours': undefined }, { ...good, 'pickup-hours': '18-16' }, { ...good, weight: undefined },
        { ...good, weight: '0' }, { ...good, skus: [A1], part: [A2] }, { ...good, 'sender-address-id': 'a b' }, { ...good, check: true, execute: true },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...good, execute: true, transport: 'http' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ ...good, check: true, transport: 'http' }, h.ctx), usage);
    const viaEnv = harness(() => { throw new Error('nothing should be sent'); });
    viaEnv.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ ...good, execute: true }, viaEnv.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes, viaEnv.seen.length], [0, [], 0]);
    await assert.rejects(() => cmd.run({ ...good, weight: '0' }, harness(() => ({})).ctx), usage, 'a preview with a typo still fails');
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --execute / --check over HTTP are refused; the command is listed with its help', async () => {
    const chrome = await fakeChrome();
    try {
        const base = ['order-ship-online', '--package-id', PKG, '--service', 'zto', '--pickup-date', '2026-10-09', '--pickup-hours', '14-16', '--weight', '1.5'];
        for (const argv of [['order-ship-online'], ['order-ship-online', '--package-id', PKG], [...base, '--bogus'], [...base, '--check', '--execute'], [...base, '--execute']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(base, { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const parsed = JSON.parse(pre.stdout);
        assert.equal(parsed.write.id, 'order.ship.online.single');
        assert.equal(parsed.items[0].request.body.allocate_express_info.reserve_date_start, '2026-10-09 14:00:00');
        assert.equal(chrome.count(), 0);
        for (const extra of [['--execute', '--agree-pickup-agreement', '--transport', 'http'], ['--check', '--transport', 'http']]) {
            assert.equal((await cli([...base, ...extra], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, extra.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  order-ship-online /);
        assert.match((await cli(['order-ship-online', '--help'], {})).stdout, /books a REAL courier/);
    } finally { await chrome.close(); }
});

// ════════ edges the first tests left open ════════

test('the options are echoed as given: --sender-address-id, --ack-unshipped-aftersale and the agreement', async () => {
    const a = await run({ 'sender-address-id': '7001', 'ack-unshipped-aftersale': true, 'agree-pickup-agreement': undefined });
    assert.deepEqual([a.r.senderAddressId, a.r.ackUnshippedAftersale, a.r.agreement.agreed], ['7001', true, false]);
    const b = await run({});
    assert.deepEqual([b.r.senderAddressId, 'ackUnshippedAftersale' in b.r, b.r.agreement.agreed], [undefined, false, true]);
});

test('a merged pickup reads the services without an order id and without privacy; --check shows each order\'s SKUs and the SKUs sent in all; a quote states the service\'s own limit or the page\'s 2 kg', async () => {
    const m = await runMerge({ check: true });
    assert.equal(m.st.servicesQuery.privacy_encrypted, 'false');
    assert.equal('package_id' in m.st.servicesQuery, false);
    assert.deepEqual(m.r.check.orders.map((o) => [o.packageId, o.unshippedSkus]), [[PKG, [A1, A2]], [PKG2, [A3]]]);
    assert.equal(m.r.check.executeWould.skusSent, 3);
    const q = await run({ check: true }, { services: [service('zto', { max_weight: null })] });
    assert.equal(q.r.check.quote[0].maxWeightKg, 2);
    const own = await run({ check: true }, { services: [service('zto', { max_weight: 5 })] });
    assert.equal(own.r.check.quote[0].maxWeightKg, 5);
});

test('a read-back that lists less than was sent leaves those SKUs unverified (no crash); one that fails for another reason than the platform\'s answer is the plan\'s read-back failure, in its words', async () => {
    const half = ok({ fulfillment_package: detailOf(order(PKG, { status: 55, skus: [sku(A2, { shipped: true, company: 'zto', no: 'AUTO-0001' })] })) });
    const lesser = await run({ execute: true }, { detailAnswer: half });
    assert.equal(lesser.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(lesser.it.readBack.unverified.includes(A1));
    assert.doesNotMatch(lesser.it.detail, /the read-back failed/);
    const q = platform({ orders: [order(PKG)] });
    const h = harness((r) => {
        if (r.pathname === P.pickups && q.st.writes.length) throw new Error('socket hang up');
        return q.handler(r);
    });
    const out = await cmd.run({ 'package-id': PKG, ...BASE, execute: true }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(out.result.items[0].detail, /sent and accepted, but the read-back failed/);
    assert.equal(q.st.writes.length, 1);
});

test('a status of 0 after the send is a status, not a missing one: it is shown as read', async () => {
    const { it } = await run({ execute: true }, { statusAfter: 0 });
    assert.equal(it.state.pickup.orders[PKG].after, 0);
});
