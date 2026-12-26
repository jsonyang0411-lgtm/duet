// `order-ship-virtual` (the 订单管理 row's 「发货」 of a 虚拟充值 order: the page's confirm dialog, then the order id with the fixed content 充值成功) against a simulated platform. Asserted: the page's
// body (snake_case, the three keys, the orders wrapper's `bill-type: xhs`), the guard's refusals (any other key, any other value, every continue flag), the page's gates applied to what
// is read before anything is sent, that the page's confirm dialog is a flag of the command, what is read before and after, every outcome that is not clean, and that the buyer never
// appears in a result. The order's shape is the real one of 2026-10-13 (test/fixtures/order-ship-order-detail.json); that an order has logistics_type 52 is the page code's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MORE_PATHS, VIRTUAL_CONTENT, WRAPPER_HEADERS, allShippedAs, judgeVirtual, readOrder, requestedVirtual, virtualBody, virtualRechargeProblem } from '../src/ark/order-ship-more.mjs';
import { assertWriteRequest, writeEntry, RISK } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import { numberDigest } from '../src/ark/express-write.mjs';
import * as cmd from '../src/commands/order-ship-virtual.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';
import { A1, A2, A3, P, PKG, SECRETS, detailOf, order, platform, seq, sku } from './support/order-ship-more-platform.mjs';

const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const virtual = (o = {}) => order(PKG, { logisticsType: 52, ...o });
const post = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${P.delivering}`, body: JSON.stringify(b) });
const body = (o = {}) => ({ package_id: PKG, express_company_code: 'selfdelivery', express_no: VIRTUAL_CONTENT, ...o });

const run = async (opts, cfg = {}) => {
    const p = platform({ orders: [virtual()], ...cfg });
    const h = harness(p.handler);
    const out = await cmd.run({ 'package-id': PKG, 'confirm-recharged': true, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const READS = ['POST fulfillment/order/detail', 'POST after-sales/get_unshipped_aftersale/v1'];
const WRITE = 'POST fulfillment/order_delivering_api';

// ════════ the request ════════

test('the request is the page\'s: the order, selfdelivery, 充值成功 — three keys, the page\'s order, nothing else; the paths are the registered ones', () => {
    assert.equal(JSON.stringify(virtualBody(PKG)), `{"package_id":"${PKG}","express_company_code":"selfdelivery","express_no":"充值成功"}`);
    assert.throws(() => virtualBody('a b'), usage);
    assert.deepEqual(WRAPPER_HEADERS, [['bill-type', 'xhs']]);
    assert.equal(VIRTUAL_CONTENT, '充值成功');
    assert.equal(MORE_PATHS.delivering, 'edith:/fulfillment/order_delivering_api');
    assert.deepEqual(cmd.WRITE_IDS, ['order.ship.virtual_recharge']);
});

test('the guard holds the body to exactly that: the fixed company and content, no delivery package, no delivery_group, no continue flag of any spelling', () => {
    assert.equal(assertWriteRequest(post(body()), 'order.ship.virtual_recharge').id, 'order.ship.virtual_recharge');
    for (const [why, bad, re] of [
        ['a carrier', body({ express_company_code: 'zto' }), /must be "selfdelivery"/],
        ['another content', body({ express_no: '已充值' }), /must be "充值成功"/],
        ['an empty content', body({ express_no: '' }), /must be "充值成功"/],
        ['the delivery package of the ordinary form', body({ delivery_package_id: PKG }), /body key\(s\) delivery_package_id/],
        ['delivery_group', body({ delivery_group: false }), /body key\(s\) delivery_group/],
        ['a plan id', body({ plan_info_id: 'P' }), /body key\(s\) plan_info_id/],
        ['no package', body({ package_id: undefined }), /package_id must be/],
        ['a bad package', body({ package_id: 'a b' }), /package_id must be/],
        ['confirm_delivery', body({ confirm_delivery: true }), /confirm_delivery is a continue/],
        ['bypass_express_no_verification', body({ bypass_express_no_verification: true }), /bypass_express_no_verification is a continue/],
        ['is_confirm_delivery', body({ is_confirm_delivery: true }), /is_confirm_delivery is a continue/],
        ['ignoreWarning', body({ ignoreWarning: true }), /ignoreWarning is a continue/],
        ['force', body({ force: true }), /force is a continue/],
        ['skipCheck', body({ skipCheck: true }), /skipCheck is a continue/],
        ['camelCase keys', { packageId: PKG, expressCompanyCode: 'selfdelivery', expressNo: VIRTUAL_CONTENT }, /package_id must be/],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'order.ship.virtual_recharge'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com${P.delivering}`, body: JSON.stringify(body()) }, 'order.ship.virtual_recharge'), refused);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${P.delivering}?x=1`, body: JSON.stringify(body()) }, 'order.ship.virtual_recharge'), refused, 'no query');
    assert.throws(() => assertWriteRequest(post([1]), 'order.ship.virtual_recharge'), refused);
    assert.equal(virtualRechargeProblem(body()), null);
    // the ordinary shipment's registered write refuses this body (no delivery package): the two never stand in for each other
    assert.throws(() => assertWriteRequest(post(body()), 'order.ship.whole'), refused);
});

test('the registry entry: buyer-contact, no undo, read through the order, not live, signed as the orders frontend; the write is not a read, the two reads are', () => {
    const e = writeEntry('order.ship.virtual_recharge');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path], [RISK.BUYER_CONTACT, null, 'order', null, 'POST', P.delivering]);
    assert.deepEqual(e.keys, ['package_id', 'express_company_code', 'express_no'], 'the page\'s three keys and no continue flag of any spelling');
    assert.equal(e.http, undefined);
    assert.equal(isReadRequest('POST', P.delivering, '{}'), false);
    assert.equal(profileForPath(P.delivering).appId, 'fulfillmentorderark');
    assert.match(e.note, /没有「撤销发货」接口/);
    assert.equal(isReadRequest('POST', P.detail), true);
    assert.equal(isReadRequest('POST', P.unshipped), true);
});

// ════════ the judgement ════════

test('judgeVirtual: a 虚拟充值 order (logistics_type 52) the page offers 发货 for is ready with the SKUs it will ship; each other order is refused in the page\'s or the platform\'s words', () => {
    const j = (o, over) => judgeVirtual({ order: readOrder(detailOf(virtual(o), over), PKG) });
    const ready = j();
    assert.deepEqual([ready.ready, ready.shipIds, ready.deliveryPackageId], [true, [A1, A2], PKG]);
    assert.equal(j({ status: 55, skus: [sku(A1, { shipped: true, company: 'zto', no: 'N1' }), sku(A2)] }).ready, true, '部分发货 is offered too');
    const c = (o, over) => { const r = j(o, over); assert.equal(r.ready, undefined); return r.conflict; };
    assert.match(c({ logisticsType: 7 }), /not a 虚拟充值 order \(logistics_type 7.*order-ship/);
    assert.match(c({ status: 6 }), /offers 发货 for 待发货 \(4\), 待发货 \(5\), 部分发货 \(55\) only; this order is 已发货未签收 \(6\)/);
    assert.match(c({ logistics: 'self' }), /logistics auto \/ bonded only; this order is "self"/);
    assert.match(c({ tags: ['API_RECHARGE'] }), /tagged API_RECHARGE: the page disables 发货/);
    assert.match(c({ tagInfo: [{ code: 'VIRTUAL_COUPON' }] }), /卡券订单仅支持三方系统发货/);
    assert.match(c({ skus: [sku(A1, { canShip: false })] }), /can_ship is false/);
    assert.match(c({ skus: [sku(A1, { afterSale: 3 })] }), /售后完成 \(after_sale_status 3\)/);
    assert.match(c({ skus: [sku(A1, { afterSale: 6 })] }), /平台介入中/);
    // two un-shipped delivery packages: which would ship is not known
    const two = detailOf(virtual());
    two.delivery_packages = [{ ...two.delivery_packages[0], skus: [two.delivery_packages[0].skus[0]] }, { ...two.delivery_packages[0], delivery_package_id: 'D9', status: 5, skus: [two.delivery_packages[0].skus[1]] }];
    assert.match(judgeVirtual({ order: readOrder(two, PKG) }).conflict, /2 delivery packages of this order are un-shipped/);
    // nothing left to ship
    assert.match(c({ status: 55, skus: [sku(A1, { shipped: true, company: 'zto', no: 'N1' })] }), /no delivery package of this order has an un-shipped SKU/);
});

test('judgeVirtual: an order that already shows selfdelivery with the content is "already so" (decided before the status gate); another waybill, or one SKU short, is not', () => {
    const done = (extra = {}) => virtual({ status: 6, skus: [sku(A1, { shipped: true, company: 'selfdelivery', no: VIRTUAL_CONTENT }), sku(A2, { shipped: true, company: 'selfdelivery', no: VIRTUAL_CONTENT })], ...extra });
    assert.equal(judgeVirtual({ order: readOrder(detailOf(done()), PKG) }).atDesired, true);
    assert.equal(judgeVirtual({ order: readOrder(detailOf(done({ status: 65 })), PKG) }).atDesired, true, 'whatever the status now is');
    const other = virtual({ status: 6, skus: [sku(A1, { shipped: true, company: 'zto', no: 'N1' }), sku(A2, { shipped: true, company: 'zto', no: 'N1' })] });
    assert.match(judgeVirtual({ order: readOrder(detailOf(other), PKG) }).conflict, /this order is 已发货未签收 \(6\)/);
    const short = virtual({ status: 55, skus: [sku(A1, { shipped: true, company: 'selfdelivery', no: VIRTUAL_CONTENT }), sku(A2)] });
    assert.equal(judgeVirtual({ order: readOrder(detailOf(short), PKG) }).atDesired, undefined);
    assert.equal(allShippedAs([], []), false, 'an order with no SKU shows nothing');
    assert.deepEqual(requestedVirtual([A1]), { [A1]: { shipped: true, companyCode: 'selfdelivery', expressNoDigest: numberDigest(VIRTUAL_CONTENT) } });
});

// ════════ the command: preview ════════

test('preview: the exact request with the page\'s header, nothing read, nothing sent, no browser; the undo says there is none', async () => {
    const { r, it, h, out } = await run({ 'confirm-recharged': undefined });
    assert.deepEqual([h.seen.length, r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.validatedLive], [0, false, 'PREVIEW_ONLY', 'order.ship.virtual_recharge', 'buyer-contact', false]);
    assert.deepEqual(it.request, {
        method: 'POST', url: `https://ark.xiaohongshu.com${P.delivering}`, headers: { 'bill-type': 'xhs', 'Content-Type': 'application/json;charset=UTF-8' },
        body: { package_id: PKG, express_company_code: 'selfdelivery', express_no: '充值成功' },
    });
    assert.deepEqual([r.object, r.packageId, r.content], ['order-ship-virtual', PKG, '充值成功']);
    assert.match(r.note, /^nothing was read or sent\./);
    assert.match(it.undo, /^a shipment cannot be revoked/);
    assert.equal(out.exitCode, 0);
    // the preview IS a sendable request (nothing in it is unknown): the guard takes it
    assert.equal(assertWriteRequest({ method: 'POST', url: it.request.url, body: JSON.stringify(it.request.body) }, 'order.ship.virtual_recharge').id, 'order.ship.virtual_recharge');
});

test('--check reads the order and the pending applications as --execute would, applies every gate, sends NOTHING, and says what --execute would do', async () => {
    const good = await run({ check: true, 'confirm-recharged': undefined });
    assert.deepEqual(seq(good.h), READS);
    assert.deepEqual(good.st.writes, []);
    assert.deepEqual(good.st.detailBodies, [{ package_id: PKG, need_sku_electronic_pick_status: true }]);
    assert.deepEqual(good.st.unshippedBodies, [{ package_id: PKG, after_sale_types: [4, 5], after_sale_status_list: [0, 1] }]);
    assert.equal(good.h.seen.find((s) => s.pathname === P.unshipped).headers['bill-type'], 'xhs');
    assert.equal('bill-type' in good.h.seen.find((s) => s.pathname === P.detail).headers, false, 'the launcher\'s own post carries none');
    assert.deepEqual([good.r.executed, good.r.summary.overall, good.it.outcome, good.out.exitCode], [false, 'PREVIEW_ONLY', 'PREVIEW', 0]);
    assert.deepEqual(good.r.check.executeWould, { outcome: 'SEND', write: 'order.ship.virtual_recharge', skusSent: 2, deliveryPackageId: PKG });
    assert.deepEqual(good.r.check.order, { status: '待配货 (4)', logistics: 'auto', logisticsType: 52, unshippedSkus: [A1, A2] });
    assert.deepEqual(good.r.check.pendingAftersaleApplications, { count: 0, returnsIds: [], fieldNames: [] });
    assert.equal(good.r.check.confirmRechargedNeeded, true);
    assert.match(good.r.note, /the order was read \(read only\); nothing was sent/);
    assert.deepEqual(good.h.notes, ['[READ] --check: reading the order and its pending 未发货仅退款 applications (read only); nothing is sent']);

    const ordinary = await run({ check: true }, { orders: [order(PKG)] });
    assert.equal(ordinary.r.check.executeWould.outcome, 'STATE_CONFLICT');
    assert.match(ordinary.r.check.executeWould.why, /not a 虚拟充值 order/);
    assert.deepEqual(seq(ordinary.h), [READS[0]], 'nothing more is read once the order is not shippable');
    const gate = await run({ check: true }, { pending: { [PKG]: [{ returns_id: 'R1' }] } });
    assert.match(gate.r.check.executeWould.why, /pending 未发货仅退款 application\(s\) \(R1\).*--ack-unshipped-aftersale/);
    assert.deepEqual(gate.r.check.pendingAftersaleApplications, { count: 1, returnsIds: ['R1'], fieldNames: ['returns_id'] });
    const done = await run({ check: true }, { orders: [virtual({ status: 6, skus: [sku(A1, { shipped: true, company: 'selfdelivery', no: VIRTUAL_CONTENT })] })] });
    assert.equal(done.r.check.executeWould.outcome, 'NO_CHANGE_NEEDED');
    const missing = await run({ check: true }, { orders: [] });
    assert.match(missing.r.check.executeWould.why, /is not found/);
});

// ════════ the command: --execute ════════

test('execute: the order, the pending applications, ONE order_delivering_api as the page sends it (with the header), the order again → VERIFIED_SUCCESS; the way back is the page\'s', async () => {
    const { r, it, h, st, out } = await run({ execute: true });
    assert.deepEqual(seq(h), [...READS, WRITE, 'POST fulfillment/order/detail']);
    const sent = h.seen[2];
    assert.deepEqual(Object.keys(sent.body), ['package_id', 'express_company_code', 'express_no']);
    assert.deepEqual(sent.body, body());
    assert.equal(sent.headers['bill-type'], 'xhs');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall, r.executed], ['VERIFIED_SUCCESS', 0, 1, PKG, 'VERIFIED', true]);
    assert.deepEqual(it.readBack.matched, [A1, A2]);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.readBack.info, { orderStatus: 6, orderStatusDesc: '已发货未签收' });
    assert.deepEqual(it.state, { shipment: { skusSent: 2, orderStatus: { before: 4, after: 6 } } });
    assert.match(it.undo, /^a shipment cannot be revoked/);
    assert.equal(h.notes.length, 1);
    assert.match(h.notes[0], /^\[WRITE\] one order detail read, one pending-aftersale read, ONE order_delivering_api/);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
});

test('execute needs --confirm-recharged (the page\'s confirm dialog) — before anything is read; and a part shipment of a 虚拟充值 order is shipped the same way', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'package-id': PKG, execute: true }, h.ctx), (e) => usage(e) && /--confirm-recharged/.test(e.message));
    assert.equal(h.seen.length, 0);
    const part = await run({ execute: true }, { orders: [virtual({ status: 55, skus: [sku(A1, { shipped: true, company: 'zto', no: 'ZT1' }), sku(A2), sku(A3)] })] });
    assert.equal(part.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(part.it.readBack.matched, [A2, A3]);
    assert.equal(part.st.orders.get(PKG).skus.find((s) => s.id === A1).no, 'ZT1', 'the SKU shipped before is as it was');
});

test('refused before sending (STATE_CONFLICT) in the page\'s or the platform\'s words, with nothing written and no more reads than needed', async () => {
    const cases = [
        ['an ordinary order', { orders: [order(PKG)] }, /not a 虚拟充值 order/, 1],
        ['a shipped order', { orders: [virtual({ status: 6 })] }, /this order is 已发货未签收 \(6\)/, 1],
        ['an API recharge order', { orders: [virtual({ tags: ['API_RECHARGE'] })] }, /API_RECHARGE/, 1],
        ['a card order', { orders: [virtual({ tagInfo: [{ code: 'VIRTUAL_COUPON' }] })] }, /卡券订单仅支持三方系统发货/, 1],
        ['a SKU the server will not ship', { orders: [virtual({ skus: [sku(A1, { canShip: false })] })] }, /can_ship is false/, 1],
        ['pending applications', { pending: { [PKG]: [{ returns_id: 'R1' }, { returns_id: 'R2' }] } }, /2 pending 未发货仅退款 application\(s\) \(R1, R2\).*--ack-unshipped-aftersale/, 2],
        ['an order that is not there', { orders: [] }, /is not found/, 1],
    ];
    for (const [why, cfg, re, reads] of cases) {
        const { r, st, out, h } = await run({ execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode, r.summary.overall, h.seen.length], ['STATE_CONFLICT', 0, 1, 'REFUSED', reads], why);
        assert.match(r.items[0].detail, /^nothing was sent: /, why);
        assert.match(r.items[0].detail, re, why);
        assert.equal('undo' in r.items[0], false, `${why}: nothing was sent, so no way back is offered`);
    }
});

test('--ack-unshipped-aftersale ships over pending applications (the flag is the page\'s dialog, it is not sent in the body)', async () => {
    const { it, st } = await run({ execute: true, 'ack-unshipped-aftersale': true }, { pending: { [PKG]: [{ returns_id: 'R1' }] } });
    assert.deepEqual([it.outcome, st.writes.length], ['VERIFIED_SUCCESS', 1]);
    assert.deepEqual(st.writes[0].body, body());
});

test('already so → NO_CHANGE_NEEDED and only the order is read', async () => {
    const cfg = { orders: [virtual({ status: 6, skus: [sku(A1, { shipped: true, company: 'selfdelivery', no: VIRTUAL_CONTENT }), sku(A2, { shipped: true, company: 'selfdelivery', no: VIRTUAL_CONTENT })] })] };
    const { it, st, out, h, r } = await run({ execute: true }, cfg);
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode, seq(h), r.summary.overall], ['NO_CHANGE_NEEDED', 0, 0, ['POST fulfillment/order/detail'], 'NO_CHANGE']);
    assert.match(it.detail, /already at the requested value; nothing was sent/);
});

// ════════ what the platform answers ════════

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED, the reads repeated without re-sending (one POST), with the read-first recheck', async () => {
    const { it, h, st, out, r } = await run({ execute: true }, { ignore: true });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode, r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, 'UNCERTAIN']);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.deepEqual(it.readBack.mismatched.map((m) => m.field), [A1, A2]);
    assert.deepEqual(it.readBack.mismatched[0], { field: A1, requested: { shipped: true, companyCode: 'selfdelivery', expressNoDigest: numberDigest(VIRTUAL_CONTENT) }, observed: { shipped: false } });
    assert.match(it.recheck, /^xhs order --package-id P100000000000000001 .*sends nothing when every SKU already shows selfdelivery with the content \(NO_CHANGE_NEEDED\)/);
    assert.match(it.undo, /^a shipment cannot be revoked/, 'something may have changed: the hint stays');
});

test('a detail that lags the write is read again with a wait; one that stays stale is ACCEPTED_UNVERIFIED; the POST is sent once', async () => {
    const lag = await run({ execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const stale = await run({ execute: true }, { lag: 4 });
    assert.deepEqual([stale.it.outcome, stale.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
});

test('the platform says no (402 / 403 / -22 / 401 / any code): sent ONCE with no continue flag, FAILED with its words, never retried, no way back offered', async () => {
    for (const code of [402, 403, -22, 401, 404, 204, 500]) {
        const { r, st, h, it } = await run({ execute: true }, { answer: { code, success: false, msg: '你输入的快递单号或快递公司可能有误' } });
        assert.deepEqual([it.outcome, st.writes.length, r.summary.overall], ['FAILED', 1, 'FAILED'], `code ${code}`);
        assert.equal(h.seen.filter((s) => s.pathname === P.detail).length, 1, 'the order is not read again: the platform said no');
        assert.match(it.detail, /^the platform said no: 你输入的快递单号或快递公司可能有误/);
        assert.equal(it.notSent, undefined, 'the request WAS sent');
        assert.equal('undo' in it, false);
        assert.equal(JSON.stringify(st.writes).includes('confirm_delivery'), false);
    }
});

test('the answer\'s data.success false is the platform\'s no and is read back all the same: not applied → FAILED with its words; applied anyway → OBSERVED_DESIRED_STATE', async () => {
    const failed = await run({ execute: true }, { ignore: true, data: { success: false, message: '充值订单状态不对' } });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: 充值订单状态不对; the read-back shows the requested state was not reached/);
    const applied = await run({ execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(applied.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(applied.it.detail, /failure rows do not mean nothing changed/);
});

test('a SKU that was not sent and moved anyway → CHANGED_WITH_SIDE_EFFECT; an order that vanished or is unreadable after the send is ACCEPTED_UNVERIFIED, never a failure', async () => {
    const move = (st) => { st.orders.get(PKG).skus.find((x) => x.id === A1).no = 'ZT-MOVED'; };
    const moved = await run({ execute: true }, { orders: [virtual({ status: 55, skus: [sku(A1, { shipped: true, company: 'zto', no: 'ZT1' }), sku(A2)] })], move });
    assert.equal(moved.it.outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(moved.it.readBack.sideEffects, [`SKU ${A1}: carrier or waybill number changed`]);
    assert.equal(moved.out.exitCode, 1);
    assert.equal(JSON.stringify(moved.r).includes('ZT-MOVED'), false);
    const gone = await run({ execute: true }, { vanish: true });
    assert.deepEqual([gone.it.outcome, gone.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.match(gone.it.detail, /the order was not found in the read-back/);
    const down = await run({ execute: true }, { detailAnswer: { code: -1, success: false, msg: '服务端处理失败' } });
    assert.equal(down.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
});

test('what cannot be read before sending stops the run (FAILED, not sent); a changed shape is a SCHEMA_MISMATCH row', async () => {
    const cases = [
        ['no logistics_type', { detailOver: { [PKG]: { logistics_type: undefined } } }, /logistics_type is not stated/],
        ['pending applications that are no list', { unshippedAnswer: ok({}) }, /after_sales is not a list/],
        ['a platform error on the gate read', { unshippedAnswer: { code: -1, success: false, msg: '服务端处理失败' } }, /服务端处理失败/],
        ['a SKU without can_ship', { detailOver: { [PKG]: { delivery_packages: [{ delivery_package_id: PKG, status: 4, skus: [{ sku_id: A1, shipped: false }] }] } } }, /no true \/ false can_ship/],
    ];
    for (const [why, cfg, re] of cases) {
        const { it, st, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], why);
        assert.match(it.detail, /^not sent: the current state could not be read \(/, why);
        assert.match(it.detail, re, why);
    }
});

test('the buyer\'s and the recharge account\'s data is never in a result — not in the preview, a check, a conflict, a send, a read-back that differs', async () => {
    const runs = [await run({}), await run({ check: true }), await run({ execute: true }), await run({ execute: true }, { orders: [order(PKG)] }), await run({ execute: true }, { ignore: true }),
        await run({ execute: true }, { answer: { code: 402, success: false, msg: 'm' } })];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of SECRETS) assert.equal(text.includes(v), false, v);
    }
});

test('every request of the command is made as fulfillmentorderark, the application of the page — the reads and the write (the supplement and delivery paths are not in the signing tables by themselves)', async () => {
    const p = platform({ orders: [virtual()] });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run({ 'package-id': PKG, 'confirm-recharged': true, execute: true }, h.ctx);
    assert.equal(apps.length, h.seen.length, 'every request went through the transport once');
    assert.ok(apps.length >= 3, `the reads and the write were made (${apps.length})`);
    assert.deepEqual([...new Set(apps)], ['fulfillmentorderark']);
});

// ════════ usage and the CLI ════════

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{}, { 'package-id': '' }, { 'package-id': 'a b' }, { check: true, execute: true }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ 'confirm-recharged': true, ...opts }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'package-id': PKG, 'confirm-recharged': true, execute: true, transport: 'http' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ 'package-id': PKG, check: true, transport: 'http' }, h.ctx), usage);
    const viaEnv = harness(() => { throw new Error('nothing should be sent'); });
    viaEnv.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ 'package-id': PKG, 'confirm-recharged': true, execute: true }, viaEnv.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes, viaEnv.seen.length], [0, [], 0]);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --execute / --check over HTTP are refused; the command is listed with its help', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['order-ship-virtual'], ['order-ship-virtual', '--package-id', 'a b'], ['order-ship-virtual', '--package-id', PKG, '--bogus'],
            ['order-ship-virtual', '--package-id', PKG, '--execute'], ['order-ship-virtual', '--package-id', PKG, '--check', '--execute', '--confirm-recharged']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['order-ship-virtual', '--package-id', PKG], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const parsed = JSON.parse(pre.stdout);
        assert.equal(parsed.write.id, 'order.ship.virtual_recharge');
        assert.deepEqual(parsed.items[0].request.body, body());
        assert.equal(chrome.count(), 0);
        for (const extra of [['--execute', '--confirm-recharged', '--transport', 'http'], ['--check', '--transport', 'http']]) {
            assert.equal((await cli(['order-ship-virtual', '--package-id', PKG, ...extra], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, extra.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  order-ship-virtual /);
        assert.match((await cli(['order-ship-virtual', '--help'], {})).stdout, /NO page can take it back/);
    } finally { await chrome.close(); }
});

// ════════ edges the first tests left open ════════

test('--check together with --execute is a usage error before anything is read; --ack-unshipped-aftersale is echoed as given', async () => {
    const h = harness(platform({ orders: [virtual()] }).handler);
    await assert.rejects(() => cmd.run({ 'package-id': PKG, 'confirm-recharged': true, check: true, execute: true }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
    const a = await run({ 'ack-unshipped-aftersale': true });
    assert.equal(a.r.ackUnshippedAftersale, true);
    assert.equal('ackUnshippedAftersale' in (await run({})).r, false);
});

test('a status of 0 after the send is a status, not a missing one: it is shown as read', async () => {
    const { it } = await run({ execute: true }, { statusAfter: 0 });
    assert.equal(it.state.shipment.orderStatus.after, 0);
});
