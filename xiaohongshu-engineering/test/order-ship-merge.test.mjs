// `order-ship-merge` (发货中心「合并订单」→ 合并发货: one group of orders, one carrier, one waybill) against a simulated platform. Asserted: the page's body (snake_case, the group's order, no
// header — the launcher's own post), the group being the PLATFORM's (never built here: a part, two groups, none, a group of one, too many), the page's gates applied to every order, the
// pending 未发货仅退款 gate, what is read before and after, that the page's continue flags are never sent (401 / 402 / 403 / 404 are FAILED with the platform's words, once), that the
// waybill number is masked and the buyers never appear, and every outcome that is not clean. The merge group's row shape is the page code's — the account has none.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MERGE_PROMPTS, MORE_PATHS, judgeMergeGroup, judgeMergeOrders, mergeBody, mergeDeliveryProblem, mergePageBody, mergeUndoHint, readMergeGroups, readOrder, requestedMerge,
} from '../src/ark/order-ship-more.mjs';
import { assertWriteRequest, writeEntry, RISK } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import { numberDigest } from '../src/ark/express-write.mjs';
import * as cmd from '../src/commands/order-ship-merge.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';
import { A1, A2, A3, NEW_NO, P, PKG, PKG2, PKG3, SECRETS, detailOf, order, platform, seq, sku } from './support/order-ship-more-platform.mjs';

const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const post = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${P.merge}`, body: JSON.stringify(b) });
const body = (o = {}) => ({ order_ids: [PKG, PKG2], express_company_code: 'yuantong', express_no: NEW_NO, ...o });
const two = () => [order(PKG), order(PKG2, { skus: [sku(A3)] })];

const run = async (opts, cfg = {}) => {
    const p = platform({ orders: two(), groups: [[PKG, PKG2]], ...cfg });
    const h = harness(p.handler);
    const out = await cmd.run({ 'package-ids': [`${PKG},${PKG2}`], 'express-company-code': 'yuantong', 'express-no': NEW_NO, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const DETAIL = 'POST fulfillment/order/detail';
const MERGE_PAGE = 'POST fulfillment/merge/page';
const UNSHIPPED = 'POST after-sales/get_unshipped_aftersale/v1';
const COMPANIES = 'POST package/logistics/companies';
const WRITE = 'POST fulfillment/merge_delivery';
const READS = [DETAIL, DETAIL, MERGE_PAGE, UNSHIPPED, UNSHIPPED, COMPANIES];

// ════════ the request and the guard ════════

test('the request is the page\'s: the group\'s orders, the carrier, the number — three keys, no flag; the read of a group is the page\'s {orderId}', () => {
    assert.equal(JSON.stringify(mergeBody({ packageIds: [PKG, PKG2], companyCode: 'zto', expressNo: NEW_NO })), `{"order_ids":["${PKG}","${PKG2}"],"express_company_code":"zto","express_no":"${NEW_NO}"}`);
    assert.equal(JSON.stringify(mergePageBody(PKG)), `{"order_id":"${PKG}"}`);
    assert.throws(() => mergePageBody('a b'), usage);
    assert.equal(MORE_PATHS.merge, 'edith:/fulfillment/merge_delivery');
    assert.deepEqual(cmd.WRITE_IDS, ['order.ship.merge']);
});

test('the guard holds the body to the page\'s: 2 to 10 distinct orders, a carrier and a number without spaces, nothing else, no continue flag, never the 无物流发货 form', () => {
    assert.equal(assertWriteRequest(post(body()), 'order.ship.merge').id, 'order.ship.merge');
    assert.equal(assertWriteRequest(post(body({ order_ids: Array.from({ length: 10 }, (_, i) => `P${i}`) })), 'order.ship.merge').id, 'order.ship.merge');
    assert.equal(assertWriteRequest(post(body({ express_company_code: '小飞侠速递' })), 'order.ship.merge').id, 'order.ship.merge', 'a carrier code in Chinese');
    assert.equal(assertWriteRequest(post(body({ express_company_code: 'shunfeng#1' })), 'order.ship.merge').id, 'order.ship.merge', 'the platform\'s company#product notation');
    for (const [why, bad, re] of [
        ['one order', body({ order_ids: [PKG] }), /order_ids must be a list of 2 to 10/], ['no list', body({ order_ids: undefined }), /order_ids must be a list/],
        ['11 orders', body({ order_ids: Array.from({ length: 11 }, (_, i) => `P${i}`) }), /2 to 10/], ['an order twice', body({ order_ids: [PKG, PKG] }), /lists an id twice/],
        ['an id with a space', body({ order_ids: [PKG, 'a b'] }), /must hold ids/], ['an id that is a number', body({ order_ids: [PKG, 5] }), /must hold ids/],
        ['no carrier', body({ express_company_code: undefined }), /express_company_code must be a carrier code/], ['a carrier with a space', body({ express_company_code: 'a b' }), /carrier code/],
        ['selfdelivery', body({ express_company_code: 'selfdelivery' }), /无物流发货 form/], ['no number', body({ express_no: undefined }), /express_no must be a non-empty text/],
        ['a number with a space', body({ express_no: 'a b' }), /must not contain spaces/], ['a 65-character number', body({ express_no: 'x'.repeat(65) }), /at most 64/],
        ['confirm_delivery', body({ confirm_delivery: true }), /confirm_delivery is a continue/], ['confirmDelivery', body({ confirmDelivery: true }), /confirmDelivery is a continue/],
        ['bypass_express_no_verification', body({ bypass_express_no_verification: true }), /bypass_express_no_verification is a continue/],
        ['ignore_warning', body({ ignore_warning: true }), /ignore_warning is a continue/], ['is_confirm_delivery', body({ is_confirm_delivery: true }), /is_confirm_delivery is a continue/],
        ['force', body({ force: true }), /force is a continue/], ['skip_check', body({ skip_check: true }), /skip_check is a continue/],
        ['an unknown key', body({ extra: 1 }), /body key\(s\) extra/], ['the delivery package of the ordinary form', body({ delivery_package_id: PKG }), /body key\(s\) delivery_package_id/],
        ['camelCase keys', { orderIds: [PKG, PKG2], expressCompanyCode: 'zto', expressNo: NEW_NO }, /order_ids must be a list/],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'order.ship.merge'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com${P.merge}`, body: JSON.stringify(body()) }, 'order.ship.merge'), refused);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${P.merge}?x=1`, body: JSON.stringify(body()) }, 'order.ship.merge'), refused, 'no query');
    assert.throws(() => assertWriteRequest(post([1]), 'order.ship.merge'), refused);
    assert.throws(() => assertWriteRequest(post(body()), 'order.ship.whole'), refused, 'not the ordinary shipment');
    assert.equal(mergeDeliveryProblem(body()), null);
});

test('the registry entry: buyer-contact, the undo is the waybill correction, read through the order, not live, signed as the orders frontend; the write is not a read, merge/page is', () => {
    const e = writeEntry('order.ship.merge');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path], [RISK.BUYER_CONTACT, 'order.express.update', 'order', null, 'POST', P.merge]);
    assert.deepEqual(e.keys, ['order_ids', 'express_company_code', 'express_no'], 'the page\'s three keys and no continue flag of any spelling');
    assert.equal(e.http, undefined);
    assert.equal(isReadRequest('POST', P.merge, '{}'), false);
    assert.equal(profileForPath(P.merge).appId, 'fulfillmentorderark');
    assert.match(e.note, /没有页面调用点|无法撤销发货|不让只发其中几单/);
    assert.equal(isReadRequest('POST', P.mergePage, JSON.stringify(mergePageBody(PKG))), true);
});

// ════════ the group ════════

test('readMergeGroups: merge_orders[].orders[].order_id, strictly; the buyers and the SKUs are not read; an unseen shape is a SCHEMA_MISMATCH', () => {
    const g = readMergeGroups({ merge_orders: [{ orders: [{ order_id: PKG, skus: [{ sku_id: A1, sku_name: 'SECRET-TITLE' }], user_info: { name: 'SECRET-BUYER' } }, { order_id: PKG2 }], user_info: { name: 'SECRET-BUYER' } }], total: 1 });
    assert.deepEqual(g, [{ orderIds: [PKG, PKG2] }]);
    assert.equal(JSON.stringify(g).includes('SECRET'), false);
    assert.deepEqual(readMergeGroups({ merge_orders: [], total: 0 }), []);
    for (const [why, bad] of [['no data', null], ['a list', []], ['no merge_orders', { total: 0 }], ['a text list', { merge_orders: 'x' }], ['a group that is a text', { merge_orders: ['x'] }],
        ['no orders', { merge_orders: [{}] }], ['an order without order_id', { merge_orders: [{ orders: [{ package_id: PKG }] }] }], ['an empty order_id', { merge_orders: [{ orders: [{ order_id: '' }] }] }],
        ['an order twice', { merge_orders: [{ orders: [{ order_id: PKG }, { order_id: PKG }] }] }]]) assert.throws(() => readMergeGroups(bad), mismatch, why);
});

test('judgeMergeGroup: exactly one group of the platform\'s, as a whole, of 2 to 10 orders — a part, two groups, none, a group of one and a group of eleven are each refused in words', () => {
    const groups = [{ orderIds: [PKG, PKG2] }, { orderIds: [PKG3] }];
    assert.deepEqual(judgeMergeGroup({ groups, packageIds: [PKG2, PKG] }), { group: [PKG, PKG2] }, 'the platform\'s order, whatever order was named');
    assert.match(judgeMergeGroup({ groups, packageIds: [PKG] }).conflict, /the platform's merge group has 2 orders \(P100000000000000001, P100000000000000002\) and 1 were named/);
    assert.match(judgeMergeGroup({ groups: [{ orderIds: [PKG, PKG2, PKG3] }], packageIds: [PKG, PKG2] }).conflict, /has 3 orders .* and 2 were named: the page merges a group as a whole/);
    assert.match(judgeMergeGroup({ groups, packageIds: [PKG, PKG3] }).conflict, /in 2 different groups/);
    assert.match(judgeMergeGroup({ groups, packageIds: ['P9', 'P8'] }).conflict, /no merge group that holds P9: it is in none of the groups read/);
    assert.match(judgeMergeGroup({ groups: [], packageIds: ['P9', 'P8'] }).conflict, /it has no order that can be merged with it/);
    assert.match(judgeMergeGroup({ groups: [{ orderIds: [PKG, PKG2] }], packageIds: [PKG, PKG3] }).conflict, /P100000000000000003 is not in the platform's merge group of P100000000000000001/);
    assert.match(judgeMergeGroup({ groups: [{ orderIds: [PKG] }], packageIds: [PKG, PKG2] }).conflict, /is not in the platform's merge group/);
    const eleven = Array.from({ length: 11 }, (_, i) => `P${i}`);
    assert.match(judgeMergeGroup({ groups: [{ orderIds: eleven }], packageIds: eleven }).conflict, /has 11 orders; this tool merges at most 10/);
    assert.match(judgeMergeGroup({ groups: [{ orderIds: [PKG] }], packageIds: [PKG] }).conflict, /a group of one is an ordinary order|the group is one order/);
});

test('judgeMergeOrders: every order the page would ship, or the first reason it would not; already so is decided before the gates', () => {
    const read = (os) => os.map((o) => readOrder(detailOf(o), o.id));
    const want = { companyCode: 'yuantong', expressNo: NEW_NO };
    const good = judgeMergeOrders({ orders: read(two()), want });
    assert.deepEqual(good.perOrder.map((p) => [p.packageId, p.shipIds]), [[PKG, [A1, A2]], [PKG2, [A3]]]);
    const c = (o2) => { const r = judgeMergeOrders({ orders: read([order(PKG), o2]), want }); assert.equal(r.ready, undefined); return r.conflict; };
    assert.match(c(order(PKG2, { status: 6, skus: [sku(A3, { shipped: true, company: 'zto', no: 'N9' })] })), /P100000000000000002: no delivery package|P100000000000000002: the page offers 发货 for/);
    assert.match(c(order(PKG2, { logisticsType: 52 })), /P100000000000000002: 虚拟充值订单 \(logistics_type 52\) is shipped by its own flow \(order-ship-virtual\)/);
    assert.match(c(order(PKG2, { tags: ['API_RECHARGE'] })), /P100000000000000002: the order is tagged API_RECHARGE/);
    assert.match(c(order(PKG2, { tagInfo: [{ code: 'VIRTUAL_COUPON' }] })), /P100000000000000002: 卡券订单/);
    assert.match(c(order(PKG2, { qic: true })), /P100000000000000002: this is a QIC order/);
    assert.match(c(order(PKG2, { tags: ['DRONE_ORDER'] })), /P100000000000000002: this order needs 商品识别码/);
    assert.match(c(order(PKG2, { logistics: 'self' })), /P100000000000000002: the page offers 发货 for logistics/);
    assert.match(c(order(PKG2, { skus: [sku(A3, { canShip: false, afterSale: 3 })] })), /P100000000000000002: the page would not let SKU00000000000000000A3 be shipped/);
    const shipped = [order(PKG, { status: 6, skus: [sku(A1, { shipped: true, company: 'yuantong', no: NEW_NO }), sku(A2, { shipped: true, company: 'yuantong', no: NEW_NO })] }),
        order(PKG2, { status: 6, skus: [sku(A3, { shipped: true, company: 'yuantong', no: NEW_NO })] })];
    assert.equal(judgeMergeOrders({ orders: read(shipped), want }).atDesired, true);
    assert.equal(judgeMergeOrders({ orders: read(shipped), want: { companyCode: 'zto', expressNo: NEW_NO } }).atDesired, undefined, 'the same number under another carrier is another waybill');
    assert.deepEqual(requestedMerge(good.perOrder, want), {
        [`${PKG}/orderStatus`]: 6, [`${PKG}/${A1}`]: { shipped: true, companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) }, [`${PKG}/${A2}`]: { shipped: true, companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) },
        [`${PKG2}/orderStatus`]: 6, [`${PKG2}/${A3}`]: { shipped: true, companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) },
    });
    assert.match(mergeUndoHint({ packageIds: [PKG, PKG2], deliveryPackages: { [PKG]: ['D1'], [PKG2]: ['D2', 'D3'] } }),
        /order-express-set --package-id P100000000000000001 --delivery-package-id D1 .* ; xhs order-express-set --package-id P100000000000000002 --delivery-package-id D2 .*   or   .* --delivery-package-id D3/);
    assert.match(mergeUndoHint({ packageIds: [PKG], deliveryPackages: null }), /--delivery-package-id <"xhs order --package-id P100000000000000001" shows it>/);
});

// ════════ the command: preview and --check ════════

test('preview: the exact request with the number masked, nothing read, nothing sent, no header; --raw shows the number and marks the result sensitive', async () => {
    const { r, it, h, out } = await run({});
    assert.deepEqual([h.seen.length, r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.validatedLive], [0, false, 'PREVIEW_ONLY', 'order.ship.merge', 'buyer-contact', false]);
    assert.deepEqual(it.request, {
        method: 'POST', url: `https://ark.xiaohongshu.com${P.merge}`, headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        body: { order_ids: [PKG, PKG2], express_company_code: 'yuantong', express_no: '***9012' },
    });
    assert.deepEqual([r.object, r.packageIds, r.expressCompanyCode, r.expressNoTail], ['order-ship-merge', [PKG, PKG2], 'yuantong', '***9012']);
    assert.equal(JSON.stringify(r).includes(NEW_NO), false);
    assert.match(r.note, /^nothing was read or sent\./);
    assert.match(it.undo, /^a shipment cannot be revoked/);
    assert.equal(out.exitCode, 0);
    assert.equal(out.sensitive, undefined);
    const raw = await run({ raw: true });
    assert.equal(raw.it.request.body.express_no, NEW_NO);
    assert.equal(raw.out.sensitive, true);
    assert.match(raw.h.notes.join('\n'), /\[RAW\].*in full/);
});

test('--check reads every order, the platform\'s group (merge/page with the page\'s body and header), the pending applications and the carrier list, sends NOTHING, and says what --execute would do', async () => {
    const { r, it, h, st, out } = await run({ check: true });
    assert.deepEqual(seq(h), READS);
    assert.deepEqual(st.writes, []);
    assert.deepEqual(st.detailBodies, [{ package_id: PKG, need_sku_electronic_pick_status: true }, { package_id: PKG2, need_sku_electronic_pick_status: true }]);
    assert.deepEqual(st.mergePageBodies, [{ order_id: PKG }]);
    assert.equal(h.seen.find((s) => s.pathname === P.mergePage).headers['bill-type'], 'xhs');
    assert.equal(h.seen.filter((s) => s.pathname === P.unshipped).every((s) => s.headers['bill-type'] === 'xhs'), true);
    assert.equal('bill-type' in h.seen.find((s) => s.pathname === P.companies).headers, false);
    assert.deepEqual(st.companiesBody, { send_from: '001', package_id_list: [PKG, PKG2], plan_info_id: 'PLAN-1' });
    assert.deepEqual([r.executed, r.summary.overall, it.outcome, out.exitCode], [false, 'PREVIEW_ONLY', 'PREVIEW', 0]);
    assert.deepEqual(r.check.executeWould, { outcome: 'SEND', write: 'order.ship.merge', orders: 2, orderIds: [PKG, PKG2], skusSent: 3 });
    assert.deepEqual(r.check.orders.map((o) => [o.packageId, o.status, o.unshippedSkus]), [[PKG, '待配货 (4)', [A1, A2]], [PKG2, '待配货 (4)', [A3]]]);
    assert.equal(r.check.mergeGroupsOfTheFirstOrder, 1);
    assert.match(r.note, /the orders and the group were read \(read only\); nothing was sent/);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    assert.equal(JSON.stringify(r).includes(NEW_NO), false);
    assert.deepEqual(h.notes, ['[READ] --check: reading the orders, the platform\'s merge group, the pending 未发货仅退款 applications and the carrier list (read only); nothing is sent']);

    const part = await run({ check: true, 'package-ids': [`${PKG},${PKG2}`] }, { groups: [[PKG, PKG2, PKG3]], orders: [...two(), order(PKG3)] });
    assert.match(part.r.check.executeWould.why, /has 3 orders .* and 2 were named: the page merges a group as a whole/);
    assert.deepEqual(seq(part.h), [DETAIL, DETAIL, MERGE_PAGE], 'nothing more is read once the group is not the named orders');
    const gate = await run({ check: true }, { pending: { [PKG2]: [{ returns_id: 'R1' }] } });
    assert.match(gate.r.check.executeWould.why, /P100000000000000002: the order has 1 pending 未发货仅退款 application\(s\) \(R1\).*--ack-unshipped-aftersale/);
    assert.deepEqual(Object.keys(gate.r.check.pendingAftersaleApplications), [PKG, PKG2]);
    const unknown = await run({ check: true, 'express-company-code': 'nope' });
    assert.match(unknown.r.check.executeWould.why, /"nope" is not in the platform's list/);
    const none = await run({ check: true }, { groups: [] });
    assert.match(none.r.check.executeWould.why, /no merge group that holds P100000000000000001/);
    const gone = await run({ check: true }, { orders: [order(PKG)] });
    assert.match(gone.r.check.executeWould.why, /package P100000000000000002 is not found/);
    assert.deepEqual(seq(gone.h), [DETAIL, DETAIL]);
});

// ════════ the command: --execute ════════

test('execute: every order, the group, the pending applications, the carriers, ONE merge_delivery as the page sends it (the group\'s order, no header), every order again → VERIFIED_SUCCESS; the way back is order by order', async () => {
    const { r, it, h, st, out } = await run({ execute: true, 'package-ids': [`${PKG2},${PKG}`] }, { groups: [[PKG, PKG2]] });
    assert.deepEqual(seq(h), [...READS, WRITE, DETAIL, DETAIL]);
    const sent = h.seen[READS.length];
    assert.equal(sent.pathname, P.merge);
    assert.deepEqual(Object.keys(sent.body), ['order_ids', 'express_company_code', 'express_no']);
    assert.deepEqual(sent.body, body(), 'the platform\'s group order, not the order the caller typed');
    assert.equal('bill-type' in sent.headers, false, 'the launcher\'s own post carries no bill-type');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, r.summary.overall, r.executed, r.write.id], ['VERIFIED_SUCCESS', 0, 1, 'VERIFIED', true, 'order.ship.merge']);
    assert.deepEqual(it.readBack.matched, [`${PKG}/orderStatus`, `${PKG}/${A1}`, `${PKG}/${A2}`, `${PKG2}/orderStatus`, `${PKG2}/${A3}`]);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.state.merge, { orders: 2, skusSent: 3, orderStatus: { [PKG]: { before: 4, after: 6 }, [PKG2]: { before: 4, after: 6 } } });
    assert.match(it.undo, /order-express-set --package-id P100000000000000001 --delivery-package-id D100000000000000001 .*xhs order-express-set --package-id P100000000000000002 --delivery-package-id D100000000000000001 /);
    const shown = JSON.stringify({ ...r, items: r.items.map(({ undo, ...x }) => x) });
    for (const secret of [NEW_NO, ...SECRETS]) assert.equal(shown.includes(secret), false, secret);
    assert.equal(it.request.body.express_no, '***9012');
    assert.equal(h.notes.length, 1);
    assert.match(h.notes[0], /^\[WRITE\] one order detail read per order \(2\), the merge group, .*ONE merge_delivery/);
});

test('refused before sending (STATE_CONFLICT), each in the platform\'s or the page\'s words, nothing written, no more reads than needed', async () => {
    const cases = [
        ['a part of the group', { 'package-ids': [`${PKG},${PKG2}`] }, { groups: [[PKG, PKG2, PKG3]], orders: [...two(), order(PKG3)] }, /has 3 orders .* and 2 were named/, 3],
        ['orders of two groups', {}, { groups: [] }, /no merge group that holds/, 3],
        ['an order that is shipped', {}, { orders: [order(PKG), order(PKG2, { status: 6, skus: [sku(A3, { shipped: true, company: 'zto', no: 'N9' })] })] }, /P100000000000000002: the page offers 发货 for|P100000000000000002: no delivery package/, 2],
        ['an order of a virtual recharge', {}, { orders: [order(PKG), order(PKG2, { logisticsType: 52 })] }, /order-ship-virtual/, 2],
        ['a SKU the server will not ship', {}, { orders: [order(PKG), order(PKG2, { skus: [sku(A3, { canShip: false, reason: '已退款' })] })] }, /can_ship is false: 已退款/, 2],
        ['pending applications', {}, { pending: { [PKG]: [{ returns_id: 'R1' }] } }, /P100000000000000001: the order has 1 pending 未发货仅退款 application\(s\) \(R1\).*--ack-unshipped-aftersale/, 5],
        ['a carrier the platform does not list', {}, { carriers: [{ code: 'zto', name: '中通速递' }] }, /"yuantong" is not in the platform's list for this order \(1 carriers/, 6],
        ['an order that is not there', {}, { orders: [order(PKG)] }, /package P100000000000000002 is not found/, 2],
    ];
    for (const [why, opts, cfg, re, reads] of cases) {
        const { r, st, out, h } = await run({ execute: true, ...opts }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode, r.summary.overall, h.seen.length], ['STATE_CONFLICT', 0, 1, 'REFUSED', reads], why);
        assert.match(r.items[0].detail, /^nothing was sent: /, why);
        assert.match(r.items[0].detail, re, why);
        assert.equal('undo' in r.items[0], false, `${why}: nothing was sent, so no way back is offered`);
    }
});

test('--ack-unshipped-aftersale ships over pending applications (the flag is the page\'s dialog, it is not in the body)', async () => {
    const { it, st } = await run({ execute: true, 'ack-unshipped-aftersale': true }, { pending: { [PKG]: [{ returns_id: 'R1' }], [PKG2]: [{ returns_id: 'R2' }] } });
    assert.deepEqual([it.outcome, st.writes.length], ['VERIFIED_SUCCESS', 1]);
    assert.deepEqual(st.writes[0].body, body());
});

test('already so → NO_CHANGE_NEEDED and only the orders are read; the same number under another carrier is a conflict, not a second shipment', async () => {
    const shipped = (company) => [order(PKG, { status: 6, skus: [sku(A1, { shipped: true, company, no: NEW_NO }), sku(A2, { shipped: true, company, no: NEW_NO })] }), order(PKG2, { status: 6, skus: [sku(A3, { shipped: true, company, no: NEW_NO })] })];
    const same = await run({ execute: true }, { orders: shipped('yuantong') });
    assert.deepEqual([same.it.outcome, same.st.writes.length, same.out.exitCode, seq(same.h), same.r.summary.overall], ['NO_CHANGE_NEEDED', 0, 0, [DETAIL, DETAIL], 'NO_CHANGE']);
    assert.match(same.it.detail, /already at the requested value; nothing was sent/);
    const other = await run({ execute: true }, { orders: shipped('zto') });
    assert.deepEqual([other.it.outcome, other.st.writes.length], ['STATE_CONFLICT', 0]);
});

// ════════ what the platform answers ════════

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED with each field as the orders show it, the reads repeated without re-sending; the POST is sent once', async () => {
    const { it, h, st, out, r } = await run({ execute: true }, { ignore: true });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode, r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, 'UNCERTAIN']);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.deepEqual(it.readBack.mismatched.map((m) => m.field), [`${PKG}/orderStatus`, `${PKG}/${A1}`, `${PKG}/${A2}`, `${PKG2}/orderStatus`, `${PKG2}/${A3}`]);
    assert.deepEqual(it.readBack.mismatched[0], { field: `${PKG}/orderStatus`, requested: 6, observed: 4 });
    assert.equal(JSON.stringify(it.readBack).includes(NEW_NO), false, 'a digest, not the number');
    assert.match(it.recheck, /^xhs order --package-id <each of P100000000000000001, P100000000000000002>/);
    assert.match(it.undo, /^a shipment cannot be revoked/);
});

test('the platform says no (401 / 402 / 403 / 404): sent ONCE with no continue flag, FAILED with its words and code and what the page would have asked, never retried', async () => {
    for (const code of [401, 402, 403, 404]) {
        const { r, st, out, h, it } = await run({ execute: true }, { answer: { code, success: false, msg: `快递单号 ${NEW_NO} 可能有误` } });
        assert.deepEqual([it.outcome, out.exitCode, r.summary.overall, st.writes.length], ['FAILED', 1, 'FAILED', 1], `code ${code}`);
        assert.equal(h.seen.filter((s) => s.pathname === P.detail).length, 2, 'the orders are not read again: the platform said no');
        assert.deepEqual([it.platformPrompt.code, it.platformPrompt.page.includes('发货')], [code, true]);
        assert.equal(it.platformPrompt.continuable, MERGE_PROMPTS[code].continuable);
        assert.match(it.detail, new RegExp(`code ${code}: 快递单号 \\*\\*\\*9012 可能有误`));
        assert.match(it.detail, /nothing was applied/);
        assert.equal(JSON.stringify(r).includes(NEW_NO), false, 'the words that echo the number are masked too');
        assert.equal(JSON.stringify(st.writes).includes('confirm_delivery'), false);
        assert.equal('undo' in it, false);
    }
    const raw = await run({ execute: true, raw: true }, { answer: { code: 402, success: false, msg: `快递单号 ${NEW_NO} 可能有误` } });
    assert.match(raw.it.detail, new RegExp(`快递单号 ${NEW_NO} 可能有误`));
    assert.equal(raw.out.sensitive, true);
    const other = await run({ execute: true }, { answer: { code: 500, success: false, msg: 'busy' } });
    assert.deepEqual([other.it.outcome, other.it.platformPrompt, other.it.detail], ['FAILED', undefined, 'the platform said no: busy']);
});

test('an error answer that names failed orders (data.failed_orders) shows their ids and nothing else; an ok answer that counts failures is read back all the same', async () => {
    const failed = await run({ execute: true }, { answer: { code: 500, success: false, msg: '部分订单发货失败', data: { failed_orders: [{ order_id: PKG2, reason: 'x' }] } } });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.deepEqual(failed.it.failedOrders, [PKG2]);
    const counted = await run({ execute: true }, { ignore: true, data: { success_count: 1, failed_count: 1, failed_orders: [{ order_id: PKG2 }] } });
    assert.equal(counted.it.outcome, 'FAILED');
    assert.match(counted.it.detail, /refused the object: the platform could not ship 1 order\(s\) \(P100000000000000002\); the read-back shows the requested state was not reached/);
    const applied = await run({ execute: true }, { data: { failed_count: 1 } });
    assert.equal(applied.it.outcome, 'OBSERVED_DESIRED_STATE');
});

test('a detail that lags the write is read again with a wait; an order that was not sent and moved anyway → CHANGED_WITH_SIDE_EFFECT without the number; a vanished order is ACCEPTED_UNVERIFIED', async () => {
    const lag = await run({ execute: true }, { lag: 3 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.h.sleeps.length > 0], ['VERIFIED_SUCCESS', 1, true]);
    const partOrder = order(PKG, { status: 55, skus: [sku(A1, { shipped: true, company: 'zto', no: 'ZT1' }), sku(A2)] });
    const move = (st) => { st.orders.get(PKG).skus[0].no = 'ZT-MOVED'; };
    const moved = await run({ execute: true }, { orders: [partOrder, order(PKG2, { skus: [sku(A3)] })], move });
    assert.equal(moved.it.outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(moved.it.readBack.sideEffects, [`${PKG}: SKU ${A1}: carrier or waybill number changed`]);
    assert.equal(JSON.stringify(moved.r).includes('ZT-MOVED'), false);
    const gone = await run({ execute: true }, { vanish: true });
    assert.equal(gone.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(gone.it.detail, /the order P100000000000000001 was not found in the read-back/);
    const down = await run({ execute: true }, { detailAnswer: { code: -1, success: false, msg: '服务端处理失败' } });
    assert.equal(down.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
});

test('what cannot be read before sending stops the run (FAILED, not sent) with the reason; a changed group shape is a SCHEMA_MISMATCH row', async () => {
    const cases = [
        ['no merge_orders', { mergePageAnswer: ok({ total: 0 }) }, /no merge_orders list/],
        ['a group row without order_id', { mergePageAnswer: ok({ merge_orders: [{ orders: [{ package_id: PKG }] }], total: 1 }) }, /has no order_id/],
        ['no carrier list', { companiesAnswer: ok({ not: 'a list' }) }, /not a list/],
        ['pending applications that are no list', { unshippedAnswer: ok({}) }, /after_sales is not a list/],
        ['an order without logistics_type', { detailOver: { [PKG2]: { logistics_type: undefined } } }, /logistics_type is not stated/],
    ];
    for (const [why, cfg, re] of cases) {
        const { it, st, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], why);
        assert.match(it.detail, /^not sent: the current state could not be read \(/, why);
        assert.match(it.detail, re, why);
    }
});

test('the buyers\' data is never in a result — not in the preview, a check, a conflict, a send, a read-back that differs', async () => {
    const runs = [await run({}), await run({ check: true }), await run({ execute: true }), await run({ execute: true }, { groups: [] }), await run({ execute: true }, { ignore: true }),
        await run({ execute: true }, { answer: { code: 402, success: false, msg: `x ${NEW_NO}` } })];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...SECRETS, NEW_NO]) assert.equal(text.includes(v), false, v);
    }
});

test('every request of the command is made as fulfillmentorderark, the application of the page — the reads and the write (the supplement and delivery paths are not in the signing tables by themselves)', async () => {
    const p = platform({ orders: two(), groups: [[PKG, PKG2]] });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run({ 'package-ids': [`${PKG},${PKG2}`], 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, h.ctx);
    assert.equal(apps.length, h.seen.length, 'every request went through the transport once');
    assert.ok(apps.length >= 3, `the reads and the write were made (${apps.length})`);
    assert.deepEqual([...new Set(apps)], ['fulfillmentorderark']);
});

// ════════ usage and the CLI ════════

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const good = { 'package-ids': [`${PKG},${PKG2}`], 'express-company-code': 'zto', 'express-no': 'ZT000000000001' };
    const bad = [
        {}, { ...good, 'package-ids': undefined }, { ...good, 'package-ids': [PKG] }, { ...good, 'package-ids': [`${PKG},${PKG}`] }, { ...good, 'package-ids': ['a b,c'] },
        { ...good, 'package-ids': [Array.from({ length: 11 }, (_, i) => `P${i}`).join(',')] }, { ...good, 'express-company-code': undefined }, { ...good, 'express-company-code': 'selfdelivery' },
        { ...good, 'express-company-code': 'a b' }, { ...good, 'express-no': undefined }, { ...good, 'express-no': 'a b' }, { ...good, 'express-no': 'x'.repeat(65) }, { ...good, check: true, execute: true },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: opts.check ? true : true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...good, execute: true, transport: 'http' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ ...good, check: true, transport: 'http' }, h.ctx), usage);
    const viaEnv = harness(() => { throw new Error('nothing should be sent'); });
    viaEnv.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ ...good, execute: true }, viaEnv.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes, viaEnv.seen.length], [0, [], 0]);
    await assert.rejects(() => cmd.run({ ...good, 'express-no': 'a b' }, harness(() => ({})).ctx), usage, 'a preview with a typo still fails');
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --execute / --check over HTTP are refused; the command is listed with its help', async () => {
    const chrome = await fakeChrome();
    try {
        const base = ['order-ship-merge', '--package-ids', `${PKG},${PKG2}`, '--express-company-code', 'zto', '--express-no', 'ZT000000000001'];
        for (const argv of [['order-ship-merge'], ['order-ship-merge', '--package-ids', PKG, '--express-company-code', 'zto', '--express-no', 'N1'], [...base, '--bogus'], [...base, '--check', '--execute']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(base, { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const parsed = JSON.parse(pre.stdout);
        assert.equal(parsed.write.id, 'order.ship.merge');
        assert.equal(parsed.items[0].request.body.express_no, '***0001');
        assert.equal(chrome.count(), 0);
        for (const extra of [['--execute', '--transport', 'http'], ['--check', '--transport', 'http']]) {
            assert.equal((await cli([...base, ...extra], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, extra.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  order-ship-merge /);
        assert.match((await cli(['order-ship-merge', '--help'], {})).stdout, /NO page can take it back/);
    } finally { await chrome.close(); }
});

// ════════ edges the first tests left open ════════

test('the options are echoed as given (--ack-unshipped-aftersale); the carrier list is read for the group\'s first order (its send_from and plan_info_id)', async () => {
    const a = await run({ 'ack-unshipped-aftersale': true });
    assert.equal(a.r.ackUnshippedAftersale, true);
    assert.equal('ackUnshippedAftersale' in (await run({})).r, false);
    const over = { [PKG]: { plan_info_id: 'PLAN-A', send_from: 'SEND-A' }, [PKG2]: { plan_info_id: 'PLAN-B', send_from: 'SEND-B' } };
    const d = await run({ check: true }, { detailOver: over });
    assert.deepEqual([d.st.companiesBody.plan_info_id, d.st.companiesBody.send_from, d.st.companiesBody.package_id_list], ['PLAN-A', 'SEND-A', [PKG, PKG2]]);
    const reversed = await run({ check: true, 'package-ids': [`${PKG2},${PKG}`] }, { detailOver: over });
    assert.deepEqual([reversed.st.companiesBody.plan_info_id, reversed.st.companiesBody.package_id_list], ['PLAN-A', [PKG, PKG2]], 'the platform\'s group order, not the order typed');
});

test('a status of 0 after the send is a status, not a missing one: it is shown as read', async () => {
    const { it } = await run({ execute: true }, { statusAfter: 0 });
    assert.deepEqual(Object.values(it.state.merge.orderStatus).map((s) => s.after), [0, 0]);
});
