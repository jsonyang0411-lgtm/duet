import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as approve from '../src/commands/buyin/sample-audit-approve.mjs';
import * as reject from '../src/commands/buyin/sample-audit-reject.mjs';
import { SHOP, answered, assertWriteHelp, balanced, item, orderId, postCount, run } from './buyin-coop-harness.mjs';
import { ADDRESS, AUDIT_PATH, LIST_PATH, NICK, PHONE, order, orderFake } from './buyin-coop-sample-audit-fake.mjs';

// The two sample-application writes (pass, refuse) against a fake sample order list and a fake audit. The list's row shape is the one the page's code reads (no row was ever captured);
// the audit answers what the page reads of it: nothing. The fake rows carry a creator and a receiver (made-up text): the tests prove none of it reaches a result. Every id is made up.

const NOW = 1790000000 * 1000;
const O1 = orderId(1);
const O2 = orderId(2);
const O3 = orderId(3);
const orders = () => [order(1), order(2), order(3, {}, { status_info: { status: 2 } }), order(4, { free_reason: 1 }), order(5, {}, { status_info: { status: 6 } })];
const fake = (over = {}) => orderFake({ orders: orders(), ...over });
const rowOf = (p, id) => p.orders.find((o) => o.order_info.order_id === id);
const statusOf = (p, id) => rowOf(p, id).order_info.status_info.status;
const doApprove = (argv, p) => run('sample-audit-approve', approve, argv, p, { now: () => NOW });
const doReject = (argv, p) => run('sample-audit-reject', reject, argv, p, { now: () => NOW });
const noPersonal = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${NICK}|${PHONE}|${ADDRESS}|测试昵称`));

test('approve, a preview: each order is looked up by its own order_id, the request is printed, nothing is written, and nothing about the creator or receiver is in the result', async () => {
    const p = fake();
    const r = await doApprove(['--id', `${O1},${O2}`], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, [`GET ${LIST_PATH}`, `GET ${LIST_PATH}`]);
    assert.deepEqual(p.reads.map((q) => q.order_id).sort(), [O1, O2].sort());
    assert.deepEqual(Object.keys(p.reads[0]), ['page', 'pageSize', 'user_level', 'status', 'order_type', 'order_id']);
    assert.deepEqual({ ...p.reads[0], order_id: '-' }, { page: '1', pageSize: '10', user_level: '-1', status: '0', order_type: '3', order_id: '-' });
    assert.deepEqual(r.json().request, { method: 'POST', path: AUDIT_PATH, body: { is_pass: true, order_ids: `${O1},${O2}` } });
    assert.deepEqual([item(r, O1).currentValue, item(r, O1).desiredValue, item(r, O1).outcome], ['pending-audit', 'approved (pending-shipment or later)', 'PREVIEW']);
    noPersonal(r);
    assert.ok(balanced(r));
});

test('approve, a real write: identity, the reads, ONE POST with the JSON header, the reads again — both orders read 待发货: VERIFIED_SUCCESS; restore is empty on purpose', async () => {
    const p = fake();
    const r = await doApprove(['--id', `${O1},${O2}`, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.log.filter((l) => l.startsWith('POST')).length, 1);
    assert.equal(p.log.at(-1), `GET ${LIST_PATH}`);
    assert.deepEqual(p.writes[0].body, { is_pass: true, order_ids: `${O1},${O2}` });
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.equal(statusOf(p, O1), 2);
    assert.equal(item(r, O1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, O1).observedValue, 'pending-shipment');
    assert.deepEqual(r.json().restore, []);
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    noPersonal(r);
    assert.ok(balanced(r));
});

test('approve, the page\'s own rules: only an order pending audit that is not a 视频商家订单; others are blocked and left out of the request; an order that is not listed is not found', async () => {
    const p = fake();
    const r = await doApprove(['--id', `${O1},${O3},${orderId(4)},${orderId(5)},${orderId(9)}`, '--execute'], p);
    assert.equal(item(r, O1).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r, O3).detail, /only for an order pending audit \(this one is pending-shipment\)/);
    assert.match(item(r, orderId(4)).detail, /no audit for an order of a 视频商家订单 \(free_reason 1\)/);
    assert.match(item(r, orderId(5)).detail, /this one is cancelled/);
    assert.equal(item(r, orderId(9)).outcome, 'FAILED');
    assert.match(item(r, orderId(9)).detail, /is not in the 免费申样 order list/);
    for (const id of [O3, orderId(4), orderId(5), orderId(9)]) assert.equal(item(r, id).notSent, true);
    assert.equal(p.writes[0].body.order_ids, O1);
    assert.equal(r.json().overall, 'PARTIAL');
});

test('approve, the delivery-time prompt: a booked delivery time that has passed or is within the hour blocks the order until --delivery-confirmed; later ones and other order kinds are not asked', async () => {
    const now = NOW / 1000;
    const rows = [
        order(1, {}, { jsls_expected_receipt_time: now - 60 }), order(2, {}, { jsls_expected_receipt_time: now + 1800 }), order(3, {}, { jsls_expected_receipt_time: now + 3601 }),
        order(4, {}, { jsls_expected_receipt_time: now - 60, biz_type: 2 }), order(5, {}, { jsls_expected_receipt_time: now - 60, order_type: 1 }), order(6, {}, { jsls_expected_receipt_time: null }),
        order(7, {}, { jsls_expected_receipt_time: now - 60, order_type: 2 }),
    ];
    const all = rows.map((x) => x.order_info.order_id);
    const p = orderFake({ orders: rows });
    const r = await doApprove(['--id', all.join(','), '--execute'], p);
    assert.match(item(r, all[0]).detail, /its booked delivery time has passed: the page asks the shop to re-confirm the delivery time and address with the creator[^]*--delivery-confirmed/);
    assert.match(item(r, all[1]).detail, /within the hour/);
    assert.match(item(r, all[6]).detail, /has passed/, 'an offline sample order is asked too');
    for (const i of [2, 3, 4, 5]) assert.equal(item(r, all[i]).outcome, 'VERIFIED_SUCCESS', `order ${i + 1} is not asked`);
    assert.equal(p.writes[0].body.order_ids, [all[2], all[3], all[4], all[5]].join(','));
    const q = orderFake({ orders: rows });
    const yes = await doApprove(['--id', all.slice(0, 2).join(','), '--delivery-confirmed', '--execute'], q);
    assert.equal(yes.code, 0, yes.err);
    assert.deepEqual(yes.json().items.map((x) => x.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.match(item(yes, all[0]).detail, /the platform acknowledged this target/);
});

test('reject, a real write: the body carries refuse_info (a reason and an optional remark); the order reads 已取消: VERIFIED_SUCCESS; cannot be undone', async () => {
    const p = fake();
    const r = await doReject(['--id', `${O1},${O2}`, '--reason', '3', '--remark', '库存已售罄', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { is_pass: false, order_ids: `${O1},${O2}`, refuse_info: { type: 3, remark: '库存已售罄' } });
    assert.equal(statusOf(p, O1), 6);
    assert.equal(item(r, O1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, O1).observedValue, 'cancelled');
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(), /restore is empty on purpose \(restorable: false\)/);
    noPersonal(r);
    const bare = fake();
    const b = await doReject(['--id', O1, '--reason', '2', '--execute'], bare);
    assert.deepEqual(bare.writes[0].body, { is_pass: false, order_ids: O1, refuse_info: { type: 2 } });
    assert.equal(b.code, 0, b.err);
    assert.match(reject.help, /CANNOT BE UNDONE/);
});

test('reject, the page\'s own rules apply too (pending audit, not a 视频商家订单), and the delivery-time prompt is for passing only', async () => {
    const now = NOW / 1000;
    const p = orderFake({ orders: [order(1, {}, { jsls_expected_receipt_time: now - 60 }), order(3, {}, { status_info: { status: 2 } }), order(4, { free_reason: 1 })] });
    const r = await doReject(['--id', `${O1},${O3},${orderId(4)}`, '--reason', '1', '--execute'], p);
    assert.equal(item(r, O1).outcome, 'VERIFIED_SUCCESS', 'a refusal is not held back by the delivery time');
    assert.match(item(r, O3).detail, /only for an order pending audit/);
    assert.match(item(r, orderId(4)).detail, /视频商家订单/);
    assert.equal(p.writes[0].body.order_ids, O1);
});

test('accepted but the order still reads pending audit: ACCEPTED_UNVERIFIED (never a success); the wrong direction (a refusal read as approved) is not verified either', async () => {
    const ignored = await doApprove(['--id', O1, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, O1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored, O1).detail, /a later read still shows the previous value/);
    assert.equal(ignored.code, 1);
    const p = fake();
    const original = p.handle;
    p.handle = (payload) => { const out = original(payload); if (payload.method === 'POST') statusOf(p, O1); return out; };
    const flipped = fake();
    const o2 = flipped.handle;
    flipped.handle = (payload) => { const out = o2(payload); if (payload.method === 'POST') rowOf(flipped, O1).order_info.status_info.status = 6; return out; };
    const r = await doApprove(['--id', O1, '--execute'], flipped);
    assert.equal(item(r, O1).outcome, 'ACCEPTED_UNVERIFIED', 'an approved application that now reads cancelled is not "approved"');
    assert.match(item(r, O1).detail, /a later read shows cancelled/);
});

test('refusal / lost answer / empty 200 / st / strange part / wall / login / cannot-start end as the framework says, one write each', async () => {
    const refuse = await doApprove(['--id', O1, '--execute'], fake({ write: 'refuse' }));
    assert.equal(item(refuse, O1).outcome, 'FAILED');
    assert.match(item(refuse, O1).detail, /操作失败 <digits>/);
    assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
    const lost = await doApprove(['--id', O1, '--execute'], fake({ write: 'lost' }));
    assert.equal(item(lost, O1).outcome, 'OBSERVED_DESIRED_STATE');
    const empty = await doReject(['--id', O1, '--reason', '1', '--execute'], fake({ write: 'empty' }));
    assert.match(item(empty, O1).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const st = await doApprove(['--id', O1, '--execute'], fake({ write: 'st' }));
    assert.match(item(st, O1).detail, /st is 2001, not 0/);
    const strange = await doApprove(['--id', O1, '--execute'], fake({ write: 'strange' }));
    assert.match(item(strange, O1).detail, /"error_list"/);
    const wall = await doApprove(['--id', O1, '--execute'], fake({ write: 'wall' }));
    assert.equal(wall.code, 76);
    const login = await doReject(['--id', O1, '--reason', '1', '--execute'], fake({ write: 'login' }));
    assert.equal(login.code, 77);
    const unsent = await doApprove(['--id', O1, '--execute'], fake({ write: 'unsent' }));
    assert.equal(item(unsent, O1).notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    for (const r of [refuse, lost, empty, st, strange, wall, login, unsent]) { assert.ok(balanced(r)); assert.ok(postCount(r.platform) <= 1); noPersonal(r); }
});

test('an order the answer cannot settle is never sent: the filter ignored and a list longer than the answer shows', async () => {
    const many = Array.from({ length: 14 }, (_, i) => order(i + 1));
    const p = orderFake({ orders: many, honour: false });
    const r = await doApprove(['--id', orderId(13), '--execute'], p);
    assert.equal(item(r, orderId(13)).outcome, 'FAILED');
    assert.equal(item(r, orderId(13)).notSent, true);
    assert.match(item(r, orderId(13)).detail, /was not among the 10 rows of an answer that reports 14/);
    assert.equal(postCount(p), 0);
});

test('the list changed shape or is a login: the run stops before any write', async () => {
    const broken = [
        ['no orders', (a) => { delete a.data.orders; }],
        ['orders an object', (a) => { a.data.orders = {}; }],
        ['total missing', (a) => { delete a.data.total; }],
        ['order_info missing', (a) => { delete a.data.orders[0].order_info; }],
        ['status_info missing', (a) => { delete a.data.orders[0].order_info.status_info; }],
        ['status a word', (a) => { a.data.orders[0].order_info.status_info.status = 'pending'; }],
        ['order id not exact', (a) => { a.data.orders[0].order_info.order_id = 5000000000000000001; }],
        ['free_reason an object', (a) => { a.data.orders[0].free_reason = {}; }],
        ['more rows than the total', (a) => { a.data.total = 0; }],
    ];
    for (const [label, mutate] of broken) {
        const p = fake();
        p.override = (payload, url) => {
            if (url.pathname !== LIST_PATH) return undefined;
            const a = { st: 0, code: 0, msg: 'success', data: { orders: [order(1)], total: 1 } };
            mutate(a);
            return answered(payload, a);
        };
        const r = await doApprove(['--id', O1, '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
    const gone = fake();
    gone.override = (payload, url) => (url.pathname === LIST_PATH ? answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: null }) : undefined);
    const l = await doApprove(['--id', O1, '--execute'], gone);
    assert.equal(l.code, 77);
    assert.equal(postCount(gone), 0);
});

test('another login: exit 79 and nothing else is sent', async () => {
    const p = fake();
    p.shop = '9100000000000002';
    const r = await doApprove(['--id', O1, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
});

test('usage errors come before any transport is made: ids, reason, remark', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => orderId(i + 1)).join(',');
    const bad = [
        ['approve', []], ['approve', ['--id', 'x']], ['approve', ['--id', `${O1},${O1}`]], ['approve', ['--id', eleven]], ['reject', ['--id', eleven, '--reason', '1']], ['approve', ['--id', O1, '--transport', 'http']], ['approve', ['--id', O1, '--reason', '1']],
        ['reject', ['--id', O1]], ['reject', ['--id', O1, '--reason', '0']], ['reject', ['--id', O1, '--reason', '5']], ['reject', ['--id', O1, '--reason', 'constructor']], ['reject', ['--id', O1, '--reason', '1.0']],
        ['reject', ['--reason', '1']], ['reject', ['--id', O1, '--reason', '1', '--remark', 'x'.repeat(51)]], ['reject', ['--id', O1, '--reason', '1', '--transport', 'http']],
        ['reject', ['--id', O1, '--reason', '1', '--delivery-confirmed']],
    ];
    for (const [which, argv] of bad) {
        const p = fake();
        const r = which === 'approve' ? await doApprove(argv, p) : await doReject(argv, p);
        assert.equal(r.code, 2, `${which} ${argv.join(' ').slice(0, 60)}`);
        assert.equal(r.made, 0);
        assert.deepEqual(p.log, []);
    }
    // one page of the list (10 rows) is the most a run takes: the answer names no order, and both writes are irreversible
    const ten = Array.from({ length: 10 }, (_, i) => orderId(i + 1)).join(',');
    const ok = await doApprove(['--id', ten], orderFake({ orders: Array.from({ length: 10 }, (_, i) => order(i + 1)) }));
    assert.equal(ok.code, 0, ok.err.slice(0, 200));
    assert.equal(ok.json().request.body.order_ids.split(',').length, 10);
    const tooMany = await doApprove(['--id', eleven], fake());
    assert.equal(tooMany.code, 2);
    assert.match(tooMany.err, /at most 10/);
    for (const m of [approve, reject]) {
        assert.match(m.help, /at most 10 \(one page of the 样品管理 list, 10 rows: the answer names no order, so a failure in a bigger batch could not be attributed, and both writes are irreversible\)/);
        assert.doesNotMatch(m.help, /order ids>[^\n]*at most 50/, 'the remark\'s own limit of 50 characters is another thing');
    }
    const fifties = await doReject(['--id', O1, '--reason', '4', '--remark', '库'.repeat(50)], fake());
    assert.equal(fifties.code, 0, fifties.err);
    assert.equal(fifties.json().request.body.refuse_info.remark.length, 50);
});

test('--help states the platform function, what changes, that a refusal cannot be undone, and what is not verified', () => {
    assert.match(approve.help, /^dy buyin sample-audit-approve — .*\(WRITE: a preview unless --execute\)/);
    assert.match(approve.help, /OrderAudit/);
    assert.match(approve.help, /--delivery-confirmed/);
    assert.match(reject.help, /^dy buyin sample-audit-reject — REFUSE .*CANNOT BE UNDONE \(WRITE: a preview unless --execute\)/);
    assert.match(reject.help, /1 达人暂不符合合作要求, 2 商品已下架, 3 商品暂无库存, 4 其他/);
    for (const m of [approve, reject]) assert.match(m.help, /Not verified/);
    assertWriteHelp(approve.help, 'sample-audit-approve');
    assertWriteHelp(reject.help, 'sample-audit-reject');
});
