// `order-reship` (the 在线发货 list's row actions 「取消并重发」 / 「重新发货」: replace the waybill of an order shipped by 在线寄件 with a new booking or the seller's own waybill) against a
// simulated platform. Asserted: the page's two bodies (snake_case, `old_express_*` from the pickup order being replaced, `need_cancel_old_pick_up_order` by that pickup order's state, the
// header of the orders wrapper), which pickup order the platform lets be replaced (allow_resend, state 1 / 2 / 998) and that another booking of its SKUs refuses it, what is read
// before and after, that the page's continue flag is never sent, that the waybill numbers and the sender's place are masked, and every outcome that is not clean. The pickup ROW is the
// page code's shape — the account has no pickup order.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MORE_PATHS, ONLINE_PROMPTS, judgeReship, readPickupRows, requestedReship, reshipOnlineBody, reshipProblem, reshipSelfBody, reshipUndoHint,
} from '../src/ark/order-ship-more.mjs';
import { assertWriteRequest, writeEntry, RISK } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { numberDigest } from '../src/ark/express-write.mjs';
import * as cmd from '../src/commands/order-reship.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';
import { A1, A2, A3, NEW_NO, NO1, NO2, P, PKG, SECRETS, SELLER, order, pickup, platform, seq, service, sku } from './support/order-ship-more-platform.mjs';

const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const TODAY = '2026-10-08';
// the account's address record has town_name "" and its service rows activity_id 0: the page copies both as they are
const sender = { name: 'SECRET-CONTACT', phone: 'SECRET-SENDER-PHONE', province: 'SECRET-SENDER-PROVINCE', city: 'SECRET-SENDER-CITY', district: 'SECRET-SENDER-COUNTY', town: '', street: 'SECRET-STREET', address: 'SECRET-FULL-ADDRESS' };
const alloc = (o = {}) => ({
    reserve_express_company_code: 'zto', reserve_express_company_product_code: 'standard', reserve_date_start: '2026-10-08 16:00:00', reserve_date_end: '2026-10-08 18:00:00', sender_info: { ...sender },
    activity_id: 0, estimate_weight: 1.5, ...o,
});
const post = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${P.reship}`, body: JSON.stringify(b) });
const onlineBody = (o = {}) => ({
    order_id: PKG, resend_type: 'ONLINE_ORDER', resend_info: { allocate_express_info: alloc(), sku_ids: [A1, A2] }, old_express_code: 'zto', old_express_no: NO1, need_cancel_old_pick_up_order: true, ...o,
});
const selfBody = (o = {}) => ({
    order_id: PKG, resend_type: 'SELF_DELIVERY', self_delivery_express_no: NEW_NO, self_delivery_company_code: 'yuantong', self_delivery_company_name: '圆通速递', old_express_code: 'zto', old_express_no: NO1,
    need_cancel_old_pick_up_order: true, ...o,
});
const row = (orderNo, o = {}) => pickup(PKG, orderNo, { skuIds: o.skuIds ?? [A1, A2], order: { express_no: NO1, company_code: 'zto', ...(o.order ?? {}) } });
const shippedOrder = (o = {}) => order(PKG, { status: 6, skus: [sku(A1, { shipped: true, company: 'zto', no: NO1 }), sku(A2, { shipped: true, company: 'zto', no: NO1 })], ...o });

const BOOK = { online: true, service: 'zto', 'pickup-date': TODAY, 'pickup-hours': '16-18', weight: '1.5', 'agree-pickup-agreement': true };
const run = async (opts, cfg = {}) => {
    const p = platform({ orders: [shippedOrder()], pickups: [row('PK1')], ...cfg });
    const h = harness(p.handler);
    const out = await cmd.run({ 'package-id': PKG, ...BOOK, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const runSelf = (opts, cfg) => run({ online: undefined, 'self-company-code': 'yuantong', 'self-express-no': NEW_NO, service: undefined, 'pickup-date': undefined, 'pickup-hours': undefined, weight: undefined, 'agree-pickup-agreement': undefined, ...opts }, cfg);
const DETAIL = 'POST fulfillment/order/detail';
const ADDRESSES = 'GET fulfillment/delivery_address';
const SERVICES = 'GET fulfillment/online_express_company';
const PICKUPS = 'POST pickup/order/list';
const COMPANIES = 'POST package/logistics/companies';
const RESHIP = 'POST fulfillment/order/resendallocatexpresselivery';

// ════════ the requests and the guard ════════

test('the two bodies are the page\'s, in its key order, snake_case (needCancelOldPickUpOrder → need_cancel_old_pick_up_order)', () => {
    const a = alloc();
    assert.equal(JSON.stringify(reshipOnlineBody({ packageId: PKG, allocate: a, skuIds: [A1, A2], oldCode: 'zto', oldNo: NO1, cancelOld: true })),
        JSON.stringify({ order_id: PKG, resend_type: 'ONLINE_ORDER', resend_info: { allocate_express_info: a, sku_ids: [A1, A2] }, old_express_code: 'zto', old_express_no: NO1, need_cancel_old_pick_up_order: true }));
    assert.equal(JSON.stringify(reshipSelfBody({ packageId: PKG, companyCode: 'yuantong', companyName: '圆通速递', expressNo: NEW_NO, oldCode: 'zto', oldNo: NO1, cancelOld: false })),
        JSON.stringify({ order_id: PKG, resend_type: 'SELF_DELIVERY', self_delivery_express_no: NEW_NO, self_delivery_company_code: 'yuantong', self_delivery_company_name: '圆通速递', old_express_code: 'zto', old_express_no: NO1, need_cancel_old_pick_up_order: false }));
    assert.equal(MORE_PATHS.reship, 'edith:/fulfillment/order/resendallocatexpresselivery');
    assert.deepEqual(cmd.WRITE_IDS, ['order.reship']);
});

test('the guard holds each form to its own keys: ONLINE_ORDER with resend_info, SELF_DELIVERY with the seller\'s waybill, the old waybill when stated, never a continue flag, never the forms mixed', () => {
    assert.equal(assertWriteRequest(post(onlineBody()), 'order.reship').id, 'order.reship');
    assert.equal(assertWriteRequest(post(selfBody()), 'order.reship').id, 'order.reship');
    assert.equal(assertWriteRequest(post(onlineBody({ need_cancel_old_pick_up_order: false })), 'order.reship').id, 'order.reship');
    const without = (b, ...ks) => { const c = { ...b }; for (const k of ks) delete c[k]; return c; };
    assert.equal(assertWriteRequest(post(without(onlineBody(), 'old_express_code', 'old_express_no')), 'order.reship').id, 'order.reship', 'the page drops an old waybill it does not have');
    for (const [why, bad, re] of [
        ['confirm_delivery', onlineBody({ confirm_delivery: true }), /confirm_delivery is a continue/], ['confirmDelivery', selfBody({ confirmDelivery: true }), /confirmDelivery is a continue/],
        ['ignore_warning', onlineBody({ ignore_warning: true }), /ignore_warning is a continue/], ['a flag inside the allocate form', onlineBody({ resend_info: { allocate_express_info: alloc({ confirm_delivery: true }), sku_ids: [A1] } }), /confirm_delivery is a continue/],
        ['no order', onlineBody({ order_id: undefined }), /order_id must be/], ['no resend_type', onlineBody({ resend_type: undefined }), /resend_type must be ONLINE_ORDER or SELF_DELIVERY/],
        ['another resend_type', onlineBody({ resend_type: 'BATCH' }), /resend_type must be/], ['no cancel flag', onlineBody({ need_cancel_old_pick_up_order: undefined }), /need_cancel_old_pick_up_order must be true or false/],
        ['the preview\'s null cancel flag', onlineBody({ need_cancel_old_pick_up_order: null }), /need_cancel_old_pick_up_order must be true or false/],
        ['a text cancel flag', onlineBody({ need_cancel_old_pick_up_order: 'true' }), /must be true or false/],
        ['a null old waybill (the preview\'s)', onlineBody({ old_express_no: null }), /old_express_no must be a waybill number/], ['an old number with a space', onlineBody({ old_express_no: 'a b' }), /old_express_no must be a waybill number/],
        ['a bad old carrier', onlineBody({ old_express_code: 'a b' }), /old_express_code must be a carrier code/],
        ['the seller\'s own waybill in the online form', onlineBody({ self_delivery_express_no: NEW_NO }), /belong to the SELF_DELIVERY form/],
        ['resend_info in the self form', selfBody({ resend_info: { allocate_express_info: alloc(), sku_ids: [A1] } }), /belongs to the ONLINE_ORDER form/],
        ['no resend_info', without(onlineBody(), 'resend_info'), /resend_info must be/], ['a resend_info key the page does not send', onlineBody({ resend_info: { allocate_express_info: alloc(), sku_ids: [A1], x: 1 } }), /resend_info carries x/],
        ['no SKUs', onlineBody({ resend_info: { allocate_express_info: alloc(), sku_ids: [] } }), /sku_ids must be a list of 1 to/], ['a SKU twice', onlineBody({ resend_info: { allocate_express_info: alloc(), sku_ids: [A1, A1] } }), /lists an id twice/],
        ['a bad allocate form', onlineBody({ resend_info: { allocate_express_info: alloc({ sender_info: null }), sku_ids: [A1] } }), /resend_info: sender_info must be the sender's place/],
        ['selfdelivery as the own carrier', selfBody({ self_delivery_company_code: 'selfdelivery' }), /无物流发货 form/], ['a number with a space', selfBody({ self_delivery_express_no: 'a b' }), /must not contain spaces/],
        ['no company name', selfBody({ self_delivery_company_name: undefined }), /self_delivery_company_name must be a text/], ['an unknown key', onlineBody({ extra: 1 }), /body key\(s\) extra/],
        ['camelCase keys', { orderId: PKG, resendType: 'ONLINE_ORDER' }, /order_id must be/],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'order.reship'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com${P.reship}`, body: JSON.stringify(onlineBody()) }, 'order.reship'), refused);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${P.reship}?x=1`, body: JSON.stringify(onlineBody()) }, 'order.reship'), refused, 'no query');
    assert.throws(() => assertWriteRequest(post([1]), 'order.reship'), refused);
    assert.equal(reshipProblem(onlineBody()), null);
    assert.equal(reshipProblem(selfBody()), null);
});

test('the registry entry: buyer-contact, no undo, read through the pickup list, not live, the cancel-by-success said in the note; the write is not a read', () => {
    const e = writeEntry('order.reship');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path], [RISK.BUYER_CONTACT, null, 'shipping', null, 'POST', P.reship]);
    assert.deepEqual(e.keys, ['order_id', 'resend_type', 'resend_info', 'old_express_code', 'old_express_no', 'need_cancel_old_pick_up_order',
        'self_delivery_express_no', 'self_delivery_company_code', 'self_delivery_company_name'], 'the page\'s keys of both forms and no continue flag');
    assert.equal(e.http, undefined);
    assert.equal(isReadRequest('POST', P.reship, '{}'), false);
    assert.match(e.note, /重发成功后系统取消原发货运单/);
    assert.match(e.note, /店铺余额自动扣/);
});

// ════════ the judgement ════════

test('judgeReship: the pickup order the page offers a row action on — 取消并重发 for 1 / 2, 重新发货 for 998, only with allow_resend; another booking of its SKUs refuses it', () => {
    const rows = (...rs) => readPickupRows({ count: rs.length, order_list: rs });
    const base = (orderNo, o = {}) => row(orderNo, o);
    const active = judgeReship({ rows: rows(base('PK1')), businessNo: PKG });
    assert.deepEqual([active.ready, active.cancelOld, active.target.orderNo, active.target.companyCode, active.target.expressNo], [true, true, 'PK1', 'zto', NO1]);
    const allocated = judgeReship({ rows: rows(base('PK1', { order: { status: 2 } })), businessNo: PKG });
    assert.equal(allocated.cancelOld, true);
    const cancelled = judgeReship({ rows: rows(base('PK1', { order: { status: 998, status_desc: '已取消' } })), businessNo: PKG });
    assert.deepEqual([cancelled.ready, cancelled.cancelOld], [true, false]);
    const c = (rs, o = {}) => { const r = judgeReship({ rows: rows(...rs), businessNo: PKG, ...o }); assert.equal(r.ready, undefined); return r.conflict; };
    assert.match(c([]), /no pickup order of business number P100000000000000001 was found/);
    assert.match(c([base('PK1', { order: { status: 3, status_desc: '已揽收' } })]), /none of the 1 pickup order\(s\) of P100000000000000001 can be sent again \(PK1: 已揽收 \(3\)\)/);
    assert.match(c([base('PK1', { order: { extend_fields: { allow_resend: false } } })]), /none of the 1 pickup order\(s\)/);
    assert.match(c([base('PK1'), base('PK2', { skuIds: [A3] })]), /2 pickup orders of P100000000000000001 can be sent again .*name one with --pickup-order-no/);
    assert.equal(judgeReship({ rows: rows(base('PK1'), base('PK2', { skuIds: [A3] })), businessNo: PKG, pickupOrderNo: 'PK2' }).target.orderNo, 'PK2', 'a named pickup order (a parcel of a split shipment)');
    assert.match(c([base('PK1')], { pickupOrderNo: 'PK9' }), /PK9 is not a pickup order of business number/);
    assert.match(c([base('PK1', { order: { status: 3, status_desc: '已揽收' } })], { pickupOrderNo: 'PK1' }), /the page offers 取消并重发 only before the courier takes the parcel \(1 \/ 2\) and 重新发货 after it was cancelled \(998\)/);
    assert.match(c([base('PK1', { order: { extend_fields: { allow_resend: false } } })], { pickupOrderNo: 'PK1' }), /does not allow 重发 for the pickup order PK1 \(allow_resend is false/);
    // another booking holds the SKUs: a second booking is refused
    assert.match(c([base('PK1', { order: { status: 998 } }), base('PK2', { skuIds: [A1] })], { pickupOrderNo: 'PK1' }), /the pickup order PK2 \(.* 1\) already holds SKU00000000000000000A1 of the SKUs of PK1: a 重发 would book a second courier/);
    assert.equal(judgeReship({ rows: rows(base('PK1', { order: { status: 998 } }), base('PK2', { skuIds: [A3] })), businessNo: PKG, pickupOrderNo: 'PK1' }).ready, true, 'another booking of OTHER SKUs does not stop it');
    assert.equal(judgeReship({ rows: rows(base('PK1', { order: { status: 998 } }), base('PK2', { skuIds: [A1], order: { status: 998 } })), businessNo: PKG, pickupOrderNo: 'PK1' }).ready, true, 'a cancelled one holds nothing');
    // rows of other business numbers are not this order's
    assert.match(judgeReship({ rows: rows(pickup('P-OTHER', 'PK1')), businessNo: PKG }).conflict, /no pickup order of business number/);
    // what the platform does not state is a changed answer
    assert.throws(() => judgeReship({ rows: rows({ business_no: PKG, order: { order_no: 'PK1', status: 1, company_code: 'zto', express_no: NO1 }, sku_list: [] }), businessNo: PKG }), mismatch);
    assert.throws(() => judgeReship({ rows: rows({ business_no: PKG, order: { order_no: 'PK1', status: 1, extend_fields: { allow_resend: true } }, sku_list: [] }), businessNo: PKG }), (e) => mismatch(e) && /states no carrier or waybill number/.test(e.message));
    assert.deepEqual(requestedReship({ mode: 'online', cancelOld: true, skuIds: [A1] }), { oldPickupStatus: 998, newPickupOrders: 1 });
    assert.deepEqual(requestedReship({ mode: 'online', cancelOld: false, skuIds: [A1] }), { newPickupOrders: 1 });
    assert.deepEqual(requestedReship({ mode: 'self', cancelOld: true, skuIds: [A1, A2], companyCode: 'yuantong', expressNo: NEW_NO }), {
        oldPickupStatus: 998, [A1]: { shipped: true, companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) }, [A2]: { shipped: true, companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) },
    });
    assert.match(reshipUndoHint({ pickups: [{ businessNo: PKG, orderNo: 'PK2' }] }), /cannot be taken back.*the NEW booking can be cancelled before the courier takes the parcel: xhs pickup-cancel --business-no P100000000000000001 --pickup-order-no PK2/);
    assert.match(reshipUndoHint({ pickups: [] }), /^a 重发 cannot be taken back/);
    assert.equal(ONLINE_PROMPTS[402].continuable, true);
});

// ════════ the command: preview and --check ════════

test('preview (--online): the exact request with the old waybill and the cancel flag as null (read at --execute), the sender as null, the options echoed; nothing read, nothing sent', async () => {
    const { r, it, h, out } = await run({ 'agree-pickup-agreement': undefined });
    assert.deepEqual([h.seen.length, r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.validatedLive], [0, false, 'PREVIEW_ONLY', 'order.reship', 'buyer-contact', false]);
    assert.deepEqual(it.request, {
        method: 'POST', url: `https://ark.xiaohongshu.com${P.reship}`, headers: { 'bill-type': 'xhs', 'Content-Type': 'application/json;charset=UTF-8' },
        body: {
            order_id: PKG, resend_type: 'ONLINE_ORDER',
            resend_info: { allocate_express_info: { reserve_express_company_code: 'zto', reserve_date_start: '2026-10-08 16:00:00', reserve_date_end: '2026-10-08 18:00:00', sender_info: null, estimate_weight: 1.5 }, sku_ids: ['(the SKUs of the pickup order)'] },
            old_express_code: null, old_express_no: null, need_cancel_old_pick_up_order: null,
        },
    });
    assert.deepEqual([r.object, r.mode, r.packageId, r.service, r.pickup, r.weightKg, r.agreement.agreed], ['order-reship', 'online', PKG, 'zto', { day: TODAY, hours: '16-18' }, 1.5, false]);
    assert.match(r.fee, /运费在包裹被揽收后从店铺余额自动扣/);
    assert.match(r.note, /^nothing was read or sent\./);
    assert.match(it.undo, /^a 重发 cannot be taken back/);
    assert.equal(out.exitCode, 0);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: it.request.url, body: JSON.stringify(it.request.body) }, 'order.reship'), refused, 'the preview is not a request that could be sent');
});

test('preview (--self…): the seller\'s own waybill masked to its last four, the carrier\'s name as null (the platform\'s list names it); --raw shows the number and marks the result sensitive', async () => {
    const { r, it, h } = await runSelf({});
    assert.deepEqual(it.request.body, {
        order_id: PKG, resend_type: 'SELF_DELIVERY', self_delivery_express_no: '***9012', self_delivery_company_code: 'yuantong', self_delivery_company_name: null,
        old_express_code: null, old_express_no: null, need_cancel_old_pick_up_order: null,
    });
    assert.deepEqual([h.seen.length, r.mode, r.selfCompanyCode, r.selfExpressNoTail], [0, 'self', 'yuantong', '***9012']);
    assert.equal(JSON.stringify(r).includes(NEW_NO), false);
    const raw = await runSelf({ raw: true });
    assert.equal(raw.it.request.body.self_delivery_express_no, NEW_NO);
    assert.equal(raw.out.sensitive, true);
});

test('--check (--online) reads the pickup orders of the order (the page\'s own request), the order, the addresses and the services, sends NOTHING, and shows what would be replaced and the offer', async () => {
    const { r, it, h, st, out } = await run({ check: true });
    assert.deepEqual(seq(h), [PICKUPS, DETAIL, ADDRESSES, SERVICES]);
    assert.deepEqual(st.writes, []);
    assert.deepEqual(st.pickupBodies.map((b) => [b.business_no, b.page_no, b.page_size]), [[PKG, 1, 10]]);
    assert.deepEqual(st.servicesQuery.appoint_date, TODAY);
    assert.deepEqual(Object.fromEntries(h.seen.map((s) => [s.pathname, 'bill-type' in s.headers ? s.headers['bill-type'] : null])), { [P.pickups]: 'xhs', [P.detail]: null, [P.addresses]: 'xhs', [P.services]: 'xhs' });
    assert.deepEqual([r.executed, r.summary.overall, it.outcome, out.exitCode], [false, 'PREVIEW_ONLY', 'PREVIEW', 0]);
    assert.deepEqual(r.check.executeWould, { outcome: 'SEND', write: 'order.reship', mode: 'online', cancelOldPickupOrder: true, replaces: 'PK1' });
    assert.deepEqual(r.check.replaces, { businessNo: PKG, pickupOrderNo: 'PK1', status: 1, statusDesc: '已创建', company: { code: 'zto', name: '中通速递' }, expressNoTail: '***0001', allowResend: true, willCancelOld: true });
    assert.deepEqual(r.check.pickupOrders, { read: 1, total: 1, complete: true, rows: [r.check.replaces ? { ...r.check.replaces, willCancelOld: undefined } : null].map(({ willCancelOld, ...x }) => x) });
    assert.deepEqual(r.check.senderAddress, { recordId: '7001', deliveryDefault: true });
    assert.deepEqual(it.request.body.resend_info.sku_ids, [A1, A2]);
    assert.deepEqual([it.request.body.old_express_code, it.request.body.old_express_no, it.request.body.need_cancel_old_pick_up_order], ['zto', '***0001', true]);
    assert.equal(it.request.body.resend_info.allocate_express_info.sender_info.name, '***');
    const shown = JSON.stringify(r);
    for (const v of [...SECRETS, SELLER, NO1]) assert.equal(shown.includes(v), false, v);
    assert.deepEqual(h.notes, ['[READ] --check: reading the pickup orders of the order, the order, and the addresses and services (--online) or the carrier list (read only); nothing is sent']);
});

test('--check (--online): the platform\'s service_available: false is shown as a warning and in the offer — the order page never reads it, so it is not a gate', async () => {
    const { r } = await run({ check: true }, { services: [service('zto', { service_available: false })] });
    assert.equal(r.check.executeWould.outcome, 'SEND');
    assert.equal(r.check.offers[0][0].available, false);
    assert.equal(r.check.warnings.length, 1);
    assert.match(r.check.warnings[0], /service_available: false/);
    const plain = await run({ check: true });
    assert.deepEqual(plain.r.check.warnings, []);
});

test('--execute (--online) says the page\'s own warning before it sends (a pickup more than 24 hours away) and keeps it in the row', async () => {
    const far = service('zto', { available_time_map: { '2026-10-10': [{ hour_start: 9, hour_end: 11 }] } });
    const e = await run({ execute: true, 'pickup-date': '2026-10-10', 'pickup-hours': '9-11' }, { services: [far] });
    assert.equal(e.it.outcome, 'VERIFIED_SUCCESS');
    const warn = e.h.notes.filter((n) => n.startsWith('[WARN] '));
    assert.equal(warn.length, 1);
    assert.match(warn[0], /24h未揽收会构成揽收超时违规/);
    assert.deepEqual(e.it.state.reship.warnings, [warn[0].slice('[WARN] '.length)]);
    const near = await run({ execute: true });
    assert.deepEqual(near.h.notes.filter((n) => n.startsWith('[WARN] ')), []);
    assert.equal('warnings' in near.it.state.reship, false);
});

test('--check (--self…) reads the carrier list and takes the carrier\'s name from it; an unknown carrier or a pickup order that cannot be replaced is the reason, in words', async () => {
    const { r, it, h } = await runSelf({ check: true });
    assert.deepEqual(seq(h), [PICKUPS, DETAIL, COMPANIES]);
    assert.deepEqual(r.check.executeWould, { outcome: 'SEND', write: 'order.reship', mode: 'self', cancelOldPickupOrder: true, replaces: 'PK1' });
    assert.equal(it.request.body.self_delivery_company_name, '圆通速递');
    const unknown = await runSelf({ check: true, 'self-company-code': 'nope' });
    assert.match(unknown.r.check.executeWould.why, /"nope" is not in the platform's list/);
    const picked = await run({ check: true }, { pickups: [row('PK1', { order: { status: 3, status_desc: '已揽收' } })] });
    assert.match(picked.r.check.executeWould.why, /none of the 1 pickup order\(s\)/);
    assert.deepEqual(seq(picked.h), [PICKUPS], 'nothing more is read once nothing can be replaced');
    const none = await run({ check: true }, { pickups: [] });
    assert.match(none.r.check.executeWould.why, /no pickup order of business number/);
});

// ════════ the command: --execute ════════

test('execute --online, 取消并重发: the pickup list, the order, the addresses, the services, ONE resendallocatexpresselivery as the page sends it (with the header and the old waybill), the list again → VERIFIED_SUCCESS', async () => {
    const { r, it, h, st, out } = await run({ execute: true });
    assert.deepEqual(seq(h), [PICKUPS, DETAIL, ADDRESSES, SERVICES, RESHIP, PICKUPS]);
    const sent = h.seen[4];
    assert.equal(sent.pathname, P.reship);
    assert.deepEqual(Object.keys(sent.body), ['order_id', 'resend_type', 'resend_info', 'old_express_code', 'old_express_no', 'need_cancel_old_pick_up_order']);
    assert.deepEqual(sent.body, onlineBody());
    assert.equal(sent.headers['bill-type'], 'xhs');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall, r.executed, r.write.id], ['VERIFIED_SUCCESS', 0, 1, PKG, 'VERIFIED', true, 'order.reship']);
    assert.deepEqual(it.readBack.matched, ['oldPickupStatus', 'newPickupOrders']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.readBack.info.oldPickupOrder.status, 998);
    assert.deepEqual(it.readBack.info.newPickupOrders.map((p) => [p.pickupOrderNo, p.status]), [['NEWPK1', 1]]);
    assert.deepEqual(it.state.reship, { mode: 'online', cancelOldPickupOrder: true, oldPickupOrder: { orderNo: 'PK1', before: 1, after: 998 }, newPickupOrders: ['NEWPK1'] });
    const shown = JSON.stringify({ ...r, items: r.items.map(({ undo, ...x }) => x) });
    for (const v of [...SECRETS, SELLER, NO1, NEW_NO]) assert.equal(shown.includes(v), false, v);
    assert.equal(h.notes.length, 1);
    assert.match(h.notes[0], /^\[WRITE\] the pickup list of the order read, one order detail read, the 发货地址 list, one services read, ONE resendallocatexpresselivery/);
});

test('execute --online, 重新发货 (the old pickup order is cancelled already): need_cancel_old_pick_up_order is false, the new booking is the one thing read back', async () => {
    const cfg = { pickups: [row('PK1', { order: { status: 998, status_desc: '已取消' } })] };
    const { it, st } = await run({ execute: true }, cfg);
    assert.equal(st.writes[0].body.need_cancel_old_pick_up_order, false);
    assert.deepEqual([it.outcome, it.readBack.matched], ['VERIFIED_SUCCESS', ['newPickupOrders']]);
    const only = await run({ execute: true, skus: [A2] }, cfg);
    assert.deepEqual(only.st.writes[0].body.resend_info.sku_ids, [A2]);
});

test('execute --self…: the carrier list gives the name, the seller\'s own waybill goes in, every SKU of the pickup order must show it → VERIFIED_SUCCESS; the old booking is cancelled', async () => {
    const { r, it, h, st, out } = await runSelf({ execute: true });
    assert.deepEqual(seq(h), [PICKUPS, DETAIL, COMPANIES, RESHIP, PICKUPS, DETAIL]);
    assert.deepEqual(st.writes[0].body, selfBody());
    assert.deepEqual([it.outcome, out.exitCode, r.write.id], ['VERIFIED_SUCCESS', 0, 'order.reship']);
    assert.deepEqual(it.readBack.matched, ['oldPickupStatus', A1, A2]);
    assert.deepEqual(it.readBack.info.orderStatus, 6);
    assert.equal(JSON.stringify(r).includes(NEW_NO), false);
    assert.equal(it.request.body.self_delivery_express_no, '***9012');
    assert.equal(it.request.body.old_express_no, '***0001');
});

test('--agree-pickup-agreement is the page\'s agreement dialog for --online: --execute without it is a usage error before anything is read; the seller\'s own waybill needs none', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'package-id': PKG, ...BOOK, 'agree-pickup-agreement': undefined, execute: true }, h.ctx), (e) => usage(e) && /--agree-pickup-agreement.*RED在线寄件服务协议/.test(e.message));
    assert.equal(h.seen.length, 0);
    const { it } = await runSelf({ execute: true });
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
});

test('refused before sending (STATE_CONFLICT), each in the platform\'s or the page\'s words, nothing written, no more reads than needed', async () => {
    const cases = [
        ['an order with no pickup order', run, {}, { pickups: [] }, /no pickup order of business number/, 1],
        ['a parcel the courier has taken', run, {}, { pickups: [row('PK1', { order: { status: 3, status_desc: '已揽收' } })] }, /none of the 1 pickup order\(s\)/, 1],
        ['a pickup order the platform does not let be sent again', run, {}, { pickups: [row('PK1', { order: { extend_fields: { allow_resend: false } } })] }, /allow_resend/, 1],
        ['two pickup orders that can', run, {}, { pickups: [row('PK1'), row('PK2', { skuIds: [A3], order: { express_no: NO2 } })] }, /name one with --pickup-order-no/, 1],
        ['a booking that already holds the SKUs', run, { 'pickup-order-no': 'PK1' }, { pickups: [row('PK1', { order: { status: 998 } }), row('PK2', { skuIds: [A1], order: { express_no: NO2 } })] }, /would book a second courier/, 1],
        ['an order that is not there', run, {}, { orders: [] }, /is not found/, 2],
        ['no address', run, {}, { addresses: [] }, /lists no 发货地址/, 3],
        ['a service not in the offer', run, { service: 'yuantong' }, {}, /lists no service "yuantong"/, 4],
        ['a slot not in the offer', run, { 'pickup-hours': '7-9' }, {}, /has no 7-9 slot/, 4],
        ['a weight over the limit', run, { weight: '6' }, {}, /over the maximum weight/, 4],
        ['a SKU that is not the pickup order\'s', run, { skus: [A3] }, {}, /is not a SKU of the pickup order PK1/, 2],
        ['a carrier the platform does not list', runSelf, { 'self-company-code': 'nope' }, {}, /"nope" is not in the platform's list/, 3],
    ];
    for (const [why, fn, opts, cfg, re, reads] of cases) {
        const { r, st, out, h } = await fn({ execute: true, ...opts }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode, r.summary.overall, h.seen.length], ['STATE_CONFLICT', 0, 1, 'REFUSED', reads], why);
        assert.match(r.items[0].detail, /^nothing was sent: /, why);
        assert.match(r.items[0].detail, re, why);
        assert.equal('undo' in r.items[0], false, `${why}: nothing was sent, so no way back is offered`);
    }
});

test('a pickup list that cannot be read in full stops a send that depends on it (STATE_CONFLICT, in words); one that cannot be read after the send is ACCEPTED_UNVERIFIED, never a failure', async () => {
    const p = platform({ orders: [shippedOrder()], pickups: [row('PK1')] });
    const h = harness((r) => {
        if (r.pathname === P.pickups) return { code: 200, success: true, msg: 'ok', data: { count: 25, order_list: Array.from({ length: 10 }, (_, i) => pickup(PKG, `PK${r.body.page_no}-${i}`)) } };
        return p.handler(r);
    });
    const out = await cmd.run({ 'package-id': PKG, ...BOOK, execute: true }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'STATE_CONFLICT');
    assert.match(out.result.items[0].detail, /could not be read in full|can be sent again/);
    assert.equal(p.st.writes.length, 0);
    const q = platform({ orders: [shippedOrder()], pickups: [row('PK1')] });
    const h2 = harness((r) => (r.pathname === P.pickups && q.st.writes.length ? { code: -1, success: false, msg: '服务端处理失败' } : q.handler(r)));
    const out2 = await cmd.run({ 'package-id': PKG, ...BOOK, execute: true }, h2.ctx);
    assert.equal(out2.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(out2.result.items[0].detail, /the pickup list could not be read/);
    assert.deepEqual(out2.result.items[0].readBack.unverified, ['oldPickupStatus', 'newPickupOrders']);
});

// ════════ what the platform answers ════════

test('a platform that says ok without doing it → ACCEPTED_UNVERIFIED with each field as the pickup list shows it, the reads repeated without re-sending; ONE POST', async () => {
    const { it, h, st, out, r } = await run({ execute: true }, { ignore: true });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode, r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, 'UNCERTAIN']);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.deepEqual(it.readBack.mismatched, [{ field: 'oldPickupStatus', requested: 998, observed: 1 }, { field: 'newPickupOrders', requested: 1, observed: 0 }]);
    assert.match(it.recheck, /a second send would book a second courier/);
    assert.match(it.undo, /^a 重发 cannot be taken back/, 'something may have changed: the hint stays');
    const self = await runSelf({ execute: true }, { ignore: true });
    assert.match(self.it.recheck, /the seller's own waybill would be sent twice/);
});

test('the platform says no: 402 is the page\'s confirm dialog (words, code, never the continue flag); 店铺余额不足 is named; any other code is the plain no; nothing is read again', async () => {
    const c402 = await run({ execute: true }, { answer: { code: 402, success: false, msg: `原单号 ${NO1} 与新单号 ${NEW_NO} 不一致` } });
    assert.equal(c402.it.outcome, 'FAILED');
    assert.deepEqual([c402.it.platformPrompt.code, c402.it.platformPrompt.continuable], [402, true]);
    assert.match(c402.it.detail, /code 402: 原单号 \*\*\*0001 与新单号 ?\S* 不一致|code 402: 原单号 \*\*\*0001/);
    assert.equal(JSON.stringify(c402.st.writes).includes('confirm_delivery'), false);
    assert.equal(c402.st.writes.length, 1);
    assert.equal(c402.h.seen.filter((s) => s.pathname === P.pickups).length, 1, 'the pickup list is not read again: the platform said no');
    assert.equal(JSON.stringify(c402.r).includes(NO1), false, 'the old number is masked in the platform\'s words too');
    assert.equal('undo' in c402.it, false);
    const funds = await run({ execute: true }, { answer: { code: 500, success: false, msg: '店铺余额不足' } });
    assert.match(funds.it.detail, /the shop balance is not enough for the pickup/);
    const other = await run({ execute: true }, { answer: { code: 401, success: false, msg: 'x' } });
    assert.deepEqual([other.it.outcome, other.it.platformPrompt], ['FAILED', undefined]);
});

test('the answer\'s data.success false is the platform\'s no and is read back all the same; a pickup list that lags is read again; another pickup order that moved is a side effect', async () => {
    const failed = await run({ execute: true }, { ignore: true, data: { success: false, message: '该寄件单不允许重发' } });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: 该寄件单不允许重发; the read-back shows the requested state was not reached/);
    const applied = await run({ execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(applied.it.outcome, 'OBSERVED_DESIRED_STATE');
    const lag = await run({ execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads], ['VERIFIED_SUCCESS', 1, 3]);
    const cfg = { pickups: [row('PK1'), row('PK2', { skuIds: [A3], order: { express_no: NO2 } })] };
    const move = (st) => { st.pickups.find((x) => x.order.order_no === 'PK2').order.status = 998; };
    const moved = await run({ execute: true, 'pickup-order-no': 'PK1' }, { ...cfg, move });
    assert.equal(moved.it.outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(moved.it.readBack.sideEffects, ['pickup order PK2: status 1 → 998']);
});

test('what cannot be read before sending stops the run (FAILED, not sent) with the reason; a changed shape is a SCHEMA_MISMATCH row', async () => {
    const cases = [
        ['a pickup row without an order number', { pickupsAnswer: { code: 200, success: true, msg: 'ok', data: { count: 1, order_list: [{ business_no: PKG, order: { status: 1 } }] } } }, /has no order.order_no/],
        ['no allow_resend', { pickups: [{ ...row('PK1'), order: { ...row('PK1').order, extend_fields: {} } }] }, /allow_resend is not stated/],
        ['no old waybill on the pickup order', { pickups: [{ ...row('PK1'), order: { ...row('PK1').order, express_no: undefined } }] }, /states no carrier or waybill number/],
        ['no seller_id', { detailOver: { [PKG]: { seller_id: undefined } } }, /seller_id is not stated/],
        ['no services list', { servicesAnswer: ok({ not: 'a list' }) }, /no pickup_service_info_list/],
    ];
    for (const [why, cfg, re] of cases) {
        const { it, st, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], why);
        assert.match(it.detail, /^not sent: the current state could not be read \(/, why);
        assert.match(it.detail, re, why);
    }
});

test('the sender\'s place, the seller, the buyers and the waybill numbers are never in a result — not in the preview, a check, a conflict, a send, a failure that echoes them, a read-back that differs', async () => {
    const runs = [await run({}), await run({ check: true }), await run({ execute: true }), await run({ execute: true }, { addresses: [] }), await run({ execute: true }, { ignore: true }),
        await run({ execute: true }, { answer: { code: 402, success: false, msg: `x ${NO1}` } }), await runSelf({ execute: true }, { answer: { code: 402, success: false, msg: `x ${NO1} ${NEW_NO}` } }), await runSelf({}), await runSelf({ check: true }), await runSelf({ execute: true }), await runSelf({ execute: true }, { ignore: true })];
    // a refusal that quotes the sender's phone, contact and address
    const echo = await run({ execute: true }, { answer: { code: 403, success: false, msg: '寄件人 SECRET-CONTACT 手机号 SECRET-SENDER-PHONE 地址 SECRET-STREET / SECRET-FULL-ADDRESS 有误' } });
    runs.push(echo);
    assert.match(echo.it.answer?.message ?? echo.it.detail, /寄件人 \*\*\* 手机号 \*\*\* 地址 \*\*\* \/ \*\*\* 有误/);
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...SECRETS, SELLER, NO1, NEW_NO]) assert.equal(text.includes(v), false, v);
    }
});

test('every request of the command is made as fulfillmentorderark, the application of the page — the reads and the write', async () => {
    const p = platform({ orders: [shippedOrder()], pickups: [row('PK1')] });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run({ 'package-id': PKG, ...BOOK, execute: true }, h.ctx);
    assert.equal(apps.length, 6);
    assert.deepEqual([...new Set(apps)], ['fulfillmentorderark']);
});

// ════════ usage and the CLI ════════

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const good = { 'package-id': PKG, ...BOOK };
    const self = { 'package-id': PKG, 'self-company-code': 'yuantong', 'self-express-no': NEW_NO };
    const bad = [
        {}, { ...good, 'package-id': 'a b' }, { ...good, 'package-id': undefined }, { 'package-id': PKG }, { ...good, 'self-company-code': 'zto', 'self-express-no': NO1 }, { ...self, 'self-express-no': undefined },
        { ...self, 'self-company-code': undefined }, { ...self, 'self-company-code': 'selfdelivery' }, { ...self, 'self-express-no': 'a b' }, { ...self, weight: '1' }, { ...self, service: 'zto' },
        { ...self, skus: [A1] }, { ...good, service: undefined }, { ...good, service: 'a b' }, { ...good, 'pickup-date': undefined }, { ...good, 'pickup-hours': '18-16' }, { ...good, weight: '0' },
        { ...good, 'pickup-order-no': 'a b' }, { ...good, skus: ['a b'] }, { ...good, 'sender-address-id': 'a b' }, { ...good, check: true, execute: true },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...good, execute: true, transport: 'http' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ ...good, check: true, transport: 'http' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ ...self, execute: true, transport: 'http' }, h.ctx), usage);
    const viaEnv = harness(() => { throw new Error('nothing should be sent'); });
    viaEnv.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ ...good, execute: true }, viaEnv.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes, viaEnv.seen.length], [0, [], 0]);
    await assert.rejects(() => cmd.run({ ...good, weight: '0' }, harness(() => ({})).ctx), usage, 'a preview with a typo still fails');
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; --execute / --check over HTTP are refused; the command is listed with its help', async () => {
    const chrome = await fakeChrome();
    try {
        const online = ['order-reship', '--package-id', PKG, '--online', '--service', 'zto', '--pickup-date', '2026-10-09', '--pickup-hours', '14-16', '--weight', '1.5'];
        const self = ['order-reship', '--package-id', PKG, '--self-company-code', 'yuantong', '--self-express-no', NEW_NO];
        for (const argv of [['order-reship'], ['order-reship', '--package-id', PKG], [...online, '--bogus'], [...online, '--check', '--execute'], [...online, '--execute'], [...self, '--online']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        for (const argv of [online, self]) {
            const pre = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(pre.code, 0, argv.join(' '));
            assert.equal(JSON.parse(pre.stdout).write.id, 'order.reship');
        }
        assert.equal(chrome.count(), 0);
        for (const extra of [['--execute', '--agree-pickup-agreement', '--transport', 'http'], ['--check', '--transport', 'http']]) {
            assert.equal((await cli([...online, ...extra], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, extra.join(' '));
        }
        assert.equal((await cli([...self, '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  order-reship /);
        assert.match((await cli(['order-reship', '--help'], {})).stdout, /NO page takes this back/);
    } finally { await chrome.close(); }
});

// ════════ edges the first tests left open ════════

test('usage details: the seller\'s own carrier and number go together (either alone says so); --sender-address-id and --pickup-order-no are echoed; the agreement is shown as given', async () => {
    const h = harness(platform().handler);
    for (const only of [{ 'self-company-code': 'yuantong' }, { 'self-express-no': NEW_NO }]) {
        await assert.rejects(() => cmd.run({ 'package-id': PKG, ...only }, h.ctx), (e) => usage(e) && /go together/.test(e.message));
    }
    assert.equal(h.seen.length, 0);
    const a = await run({ 'sender-address-id': '7001', 'pickup-order-no': 'PK1', 'agree-pickup-agreement': undefined });
    assert.deepEqual([a.r.senderAddressId, a.r.pickupOrderNo, a.r.agreement.agreed], ['7001', 'PK1', false]);
    const b = await run({});
    assert.deepEqual([b.r.senderAddressId, b.r.pickupOrderNo, b.r.agreement.agreed], [undefined, undefined, true]);
    await assert.rejects(() => run({ 'sender-address-id': 'a b' }), usage);
});

test('--check: a pickup list that was not read in full is a STATE_CONFLICT, never a send, and says how much was read; a cancelled pickup order is 重新发货; one SKU is a booking; no SKU anywhere is nothing to send', async () => {
    const listOf = (rows, count) => {
        const p = platform({ orders: [shippedOrder()], pickups: [] });
        const h = harness((r) => (r.pathname === P.pickups ? { code: 200, success: true, msg: 'ok', data: { count, order_list: r.body.page_no === 1 ? rows : [] } } : p.handler(r)));
        return cmd.run({ 'package-id': PKG, ...BOOK, check: true }, h.ctx);
    };
    // one valid target on a list of 25 that gave one row: ready on what was read, but not certain
    const partial = (await listOf([pickup(PKG, 'PK1', { skuIds: [A1, A2] })], 25)).result;
    assert.equal(partial.check.executeWould.outcome, 'STATE_CONFLICT');
    assert.match(partial.check.executeWould.why, /could not be read in full, so whether another booking already holds these SKUs is not certain — only 1 of the 25 pickup orders could be read/);
    // no pickup order of this order on an incomplete list: the conflict names how much was read; on a complete one it does not
    const noneIncomplete = (await listOf([pickup('OTHER', 'PK7')], 25)).result;
    assert.match(noneIncomplete.check.executeWould.why, /no pickup order of business number .* was found.* — only 1 of the 25 pickup orders could be read/);
    const noneComplete = (await listOf([pickup('OTHER', 'PK7')], 1)).result;
    assert.match(noneComplete.check.executeWould.why, /no pickup order of business number/);
    assert.doesNotMatch(noneComplete.check.executeWould.why, /could be read/);
    // the cancelled one is replaced without cancelling anything
    const gone = await run({ check: true }, { pickups: [row('PK1', { order: { status: 998 } })] });
    assert.deepEqual([gone.r.check.executeWould.outcome, gone.r.check.executeWould.cancelOldPickupOrder, gone.r.check.replaces.willCancelOld], ['SEND', false, false]);
    const live = await run({ check: true });
    assert.deepEqual([live.r.check.executeWould.cancelOldPickupOrder, live.r.check.replaces.willCancelOld], [true, true]);
    // one SKU is enough; none anywhere is nothing to send
    const one = await run({ check: true }, { pickups: [row('PK1', { skuIds: [A1] })] });
    assert.equal(one.r.check.executeWould.outcome, 'SEND');
    assert.deepEqual(one.it.request.body.resend_info.sku_ids, [A1]);
    const nothing = await run({ check: true }, { pickups: [row('PK1', { skuIds: [] })], orders: [shippedOrder({ skus: [] })] });
    assert.equal(nothing.r.check.executeWould.outcome, 'STATE_CONFLICT');
    assert.match(nothing.r.check.executeWould.why, /neither the pickup order PK1 nor the order states its SKUs: there is nothing to send/);
});

test('failed orders named by an error answer are shown by id, and only then; the old pickup order is found by its own number; a vanished old row is unverified in words, not a crash', async () => {
    const failed = await run({ execute: true }, { answer: { code: 500, success: false, msg: 'x', data: { failed_orders: [{ order_id: PKG }, { order_id: 'P2' }] } } });
    assert.deepEqual(failed.it.failedOrders, [PKG, 'P2']);
    const plain = await run({ execute: true }, { answer: { code: 500, success: false, msg: 'x' } });
    assert.equal('failedOrders' in plain.it, false);
    // another pickup order of the same business number that sits earlier in the list is not the old one
    const other = row('PK0', { skuIds: [A3], order: { status: 3, express_no: NO2 } });
    const found = await run({ execute: true, 'pickup-order-no': 'PK1' }, { pickups: [other, row('PK1')] });
    assert.equal(found.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([found.it.readBack.info.oldPickupOrder.pickupOrderNo, found.it.readBack.info.oldPickupOrder.status], ['PK1', 998]);
    // the old row is gone from the list after the send: the status of the old pickup order is not observed, and the read-back does not fail
    const vanished = await run({ execute: true }, { move: (st) => { st.pickups = st.pickups.filter((p) => p.order.order_no !== 'PK1'); } });
    assert.equal(vanished.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(vanished.it.readBack.unverified, ['oldPickupStatus']);
    assert.doesNotMatch(vanished.it.detail, /the read-back failed/);
});

test('a read-back that fails for a reason that is not the platform\'s answer is the plan\'s read-back failure, in its words (the send was accepted)', async () => {
    const q = platform({ orders: [shippedOrder()], pickups: [row('PK1')] });
    const h = harness((r) => {
        if (r.pathname === P.pickups && q.st.writes.length) throw new Error('socket hang up');
        return q.handler(r);
    });
    const out = await cmd.run({ 'package-id': PKG, ...BOOK, execute: true }, h.ctx);
    const it = out.result.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(it.detail, /sent and accepted, but the read-back failed/);
    assert.equal(q.st.writes.length, 1);
});

test('a pickup order status of 0 after the send is a status, not a missing one: it is shown as read', async () => {
    const { it } = await run({ execute: true }, { move: (st) => { st.pickups.find((p) => p.order.order_no === 'PK1').order.status = 0; } });
    assert.equal(it.state.reship.oldPickupOrder.after, 0);
});
