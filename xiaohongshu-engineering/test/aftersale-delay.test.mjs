// `aftersale-delay` (the 售后详情页's 「延长处理时间」 / 「延期」) against a simulated platform that copies what the real one does for a finished order (no `actions` at all, audit_infos with a
// 36-hour window, every time in epoch milliseconds — read live 2026-10-13) and what the page code says for an order in progress (the server sends `actions[]`, a code the page maps to
// the request, `blocked` disables it). What is asserted: the request the page sends (snake_case, one id, nothing else), that nothing is sent unless the platform offers the button,
// what is read before and after, that the deadline is judged against the amount the page states, that none of the buyer's data is in the result, and every outcome that is not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import {
    DAY_MS, DECLARED_MS, DELAY_KINDS, beijing, checkKind, delayBody, delayPath, describeDelay, judgeDelay, movedUnasked, observedAfter, readDelayState, refusalOf, requestedAfter,
} from '../src/ark/aftersale-delay-write.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/aftersale-delay.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, harness, mismatch, ok, session, usage } from './support/http-harness.mjs';

const BASE = '/api/edith/after-sales';
const LIST = `${BASE}/returns/v3`;
const detailPath = (id) => `${BASE}/returns_v3/${id}`;
const HANDLE = `${BASE}/delay/handle`;
const receivePath = (id) => `${BASE}/returns/${id}/reception/delay`;
const ID = 'R9000000000000001';
const H = 3_600_000;
const T0 = Date.parse('2026-10-10T10:00:00+08:00');
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

const PERSONAL = { nick_name: 'BUYER-NICK', user_id: 'USER-ID-0001', return_phone: '13800001111', return_recipient: 'BUYER-NAME', return_address: 'SECRET-ADDRESS-9', desc: 'BUYER-TEXT-XYZ', seller_name: 'SHOP-NAME-Q', return_express_no: 'SF0000000001' };
const act = (code, text, blocked = false, extra = {}) => ({ code, text, blocked, ...extra });
const HANDLE_ACTIONS = Object.freeze([act('REFUND_ONLY_OPERATION_DELAY_HANDLE', '延长处理时间'), act('3', '延长处理时间'), act('REFUND_ONLY_OPERATION_REJECT', '拒绝')]);
const RECEIVE_ACTIONS = Object.freeze([act('RETURN_WAIT_RECEIVE_CONFIRM_REFUND', '已收到货同意退款'), act('RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE', '延长处理时间'), act('5', '延期')]);

/** A 已发货仅退款 order waiting for the audit: a 36-hour window from T0; the platform's countdown (deadline_for_sort) is the audit deadline. */
const handleOrder = (over = {}) => ({
    status: 1, return_type: 4, audit_create_at: T0, audit_deadline: T0 + 36 * H, window: 36, auto_receive_deadline: 0, deadline_for_sort: T0 + 36 * H, actions: HANDLE_ACTIONS, ...over,
});
/** A 退货退款 order waiting for the seller to receive: the auto-receive deadline 5 days after T0. */
const receiveOrder = (over = {}) => ({
    status: 3, return_type: 1, audit_create_at: T0, audit_deadline: T0 + 36 * H, window: 36, auto_receive_deadline: T0 + 5 * 24 * H, deadline_for_sort: T0 + 5 * 24 * H, actions: RECEIVE_ACTIONS, ...over,
});
/** A finished order, as read live: no `actions`, no countdown. */
const finishedOrder = (over = {}) => handleOrder({ status: 4, deadline_for_sort: 0, actions: undefined, ...over });

const rowOf = (o, id = ID) => ({
    returns_id: id, order_id: 'ORD0001', package_id: 'P900000000000001', status: o.status, return_type: o.return_type, time: T0, update_at: T0 + 1000, deadline_for_sort: o.deadline_for_sort,
    audit_deadline: '2026-10-11 22:00:00', auto_receive_deadline: o.auto_receive_deadline, applied_amount: o.applied_amount ?? 12.34, expected_refund_amount: 12.34, refunded: false,
    skus: [{ sku_id: 'd0d0d0d0d0d0d0d0d0d0d001', sku_name: 'Item 1 Alpha', price: 12.34 }], ...PERSONAL,
});
const detailOf = (o, id = ID) => ({
    after_sale: { ...rowOf(o, id), update_at: o.update_at ?? T0 + 1000, ...(o.actions === undefined ? {} : { actions: o.actions }) },
    extra_info: {
        progress_name: 'ReturnToB', progress_nodes: [], action_logs: [],
        audit_infos: { audit_status: 15, audit_result: 200, audit_create_at: o.audit_create_at, audit_deadline: o.audit_deadline, audit_deadline_duration_hours: o.window, appealed: false, arbitrated: false, audit_reason: 'AUDIT-TEXT' },
        confirm_recipient: 'BUYER-NAME',
    },
});

/**
 * The simulated platform: the list (a keyword search), the detail, and the two delay requests. `extend` says what the platform does with a delay: 'declared' (handle → audit start + 7 days,
 * receive → +7 days), 'other' (+3 days), 'none' (answers ok and does nothing); `then` what the button becomes ('blocked' | 'same'); `lag` the number of detail reads that still show the
 * old order; `answer` replaces the write's answer; `data` is the answer's data; `moveAmount` also changes the refund amount; `readFailsAfter` makes the detail an error once written.
 */
function platform({ order = handleOrder(), extend = 'declared', then = 'blocked', lag = 0, answer, data, moveAmount = false, readFailsAfter = false, listRows } = {}) {
    const st = { order: { ...order }, old: null, stale: 0, writes: [] };
    const handler = (r) => {
        if (r.pathname === LIST) {
            const q = new URLSearchParams(r.search).get('keywords');
            const rows = listRows ?? (q === ID ? [rowOf(st.order)] : []);
            return ok({ after_sales: rows, total_count: rows.length });
        }
        if (r.pathname === detailPath(ID)) {
            if (readFailsAfter && st.writes.length) return { code: -1, success: false, msg: '[服务端处理失败] 用户区域路由失败:getAfterSaleDetailById' };
            const shown = st.stale > 0 ? st.old : st.order;
            if (st.stale > 0) st.stale -= 1;
            return ok(detailOf(shown));
        }
        if (r.method === 'POST' && (r.pathname === HANDLE || r.pathname === receivePath(ID))) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            st.old = { ...st.order };
            st.stale = lag;
            const by = extend === 'declared' ? 7 * 24 * H : 3 * 24 * H;
            if (extend !== 'none') {
                if (r.pathname === HANDLE) {
                    st.order.audit_deadline = st.order.audit_create_at + by;
                    st.order.window = by / H;
                    st.order.deadline_for_sort = st.order.audit_deadline;
                } else {
                    st.order.auto_receive_deadline += by;
                    st.order.deadline_for_sort = st.order.auto_receive_deadline;
                }
                st.order.update_at = T0 + 9000;
                if (then === 'blocked') st.order.actions = st.order.actions.map((a) => (/DELAY|^[35]$/.test(a.code) ? { ...a, blocked: true } : a));
            }
            if (moveAmount) st.order.applied_amount = 99;
            return ok(data === undefined ? {} : data);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ id: ID, kind: 'handle', ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(`${BASE}/`, '')}`);
const DETAIL_SEQ = `GET returns_v3/${ID}`;

// ════════ the pure parts ════════

test('checkKind / delayPath / delayBody: two forms; the page\'s {returnsId} is {returns_id} on the wire, the receive form has an empty body and the id in the path; ids are checked before they reach a path', () => {
    assert.deepEqual([checkKind('handle'), checkKind(' receive ')], ['handle', 'receive']);
    for (const bad of [undefined, '', 'both', 'Handle', 'delay', 3, null]) assert.throws(() => checkKind(bad), (e) => usage(e) && /--kind is required: handle .* or receive/.test(e.message), String(bad));
    assert.equal(delayPath('handle', ID), 'edith:/after-sales/delay/handle');
    assert.equal(delayPath('receive', ID), `edith:/after-sales/returns/${ID}/reception/delay`);
    assert.deepEqual(delayBody('handle', ID), { returns_id: ID });
    assert.deepEqual(delayBody('receive', ID), {});
    for (const bad of ['', 'a b', 'R1', 'R1/../x', 'R?x=1&aaaa', 'x'.repeat(33), undefined]) {
        assert.throws(() => delayPath('receive', bad), usage, String(bad));
        assert.throws(() => delayBody('handle', bad), usage, String(bad));
    }
    assert.throws(() => delayPath('nope', ID), usage);
    assert.throws(() => delayBody('nope', ID), usage);
    assert.deepEqual(Object.keys(DELAY_KINDS), ['handle', 'receive']);
    assert.deepEqual([DELAY_KINDS.handle.write, DELAY_KINDS.receive.write], ['aftersale.delay.handle', 'aftersale.delay.receive']);
    assert.deepEqual([DECLARED_MS, DAY_MS], [7 * 24 * H, 24 * H]);
});

test('readDelayState: the order as the detail says it — status, type, actions (null when the platform sent none), five deadlines in milliseconds, the audit window; the buyer is not carried', () => {
    const s = readDelayState(detailOf(handleOrder({ actions: [act('REFUND_ONLY_OPERATION_DELAY_HANDLE', '延长处理时间', false, { hint: 'H', extendsInfos: [1] }), { code: 'X', blocked: 'yes' }, { text: 'no code' }] })), ID);
    assert.deepEqual([s.returnsId, s.status, s.returnType, s.updateAt, s.refunded, s.appliedAmount, s.expectedRefundAmount, s.auditWindowHours], [ID, 1, 4, T0 + 1000, false, 12.34, 12.34, 36]);
    assert.deepEqual(s.deadlines, { deadline_for_sort: T0 + 36 * H, auto_receive_deadline: 0, fill_express_no_deadline: null, audit_deadline: T0 + 36 * H, audit_create_at: T0 });
    assert.deepEqual(s.actions, [
        { code: 'REFUND_ONLY_OPERATION_DELAY_HANDLE', text: '延长处理时间', blocked: false, hint: 'H' },
        { code: 'X', text: null, blocked: null, hint: null },
        { code: null, text: 'no code', blocked: null, hint: null },
    ]);
    assert.equal(JSON.stringify(s).includes('BUYER'), false);
    assert.equal(JSON.stringify(s).includes('SECRET'), false);
    const finished = readDelayState(detailOf(finishedOrder()), ID);
    assert.deepEqual([finished.actions, finished.deadlines.deadline_for_sort], [null, 0]);
    // lenient where it is only watched: a missing update_at / refund flag / amounts are null
    const bare = detailOf(handleOrder());
    for (const k of ['update_at', 'refunded', 'applied_amount', 'expected_refund_amount']) delete bare.after_sale[k];
    delete bare.extra_info.audit_infos.audit_deadline_duration_hours;
    const b = readDelayState(bare, ID);
    assert.deepEqual([b.updateAt, b.refunded, b.appliedAmount, b.expectedRefundAmount, b.auditWindowHours], [null, null, null, null, null]);
    const odd = detailOf(handleOrder());
    Object.assign(odd.after_sale, { update_at: NaN, applied_amount: Infinity, expected_refund_amount: '12.34', refunded: 1 });
    odd.extra_info.audit_infos.audit_deadline_duration_hours = NaN;
    const o = readDelayState(odd, ID);
    assert.deepEqual([o.updateAt, o.refunded, o.appliedAmount, o.expectedRefundAmount, o.auditWindowHours], [null, null, null, null, null], 'a number that is not finite, or not a number, is not carried');
    const noAudit = detailOf(handleOrder());
    delete noAudit.extra_info.audit_infos;
    assert.deepEqual([readDelayState(noAudit, ID).deadlines.audit_deadline, readDelayState({ ...noAudit, extra_info: { ...noAudit.extra_info, audit_infos: null } }, ID).deadlines.audit_create_at], [null, null]);
});

test('readDelayState is strict about what the decision stands on: the order is the one asked for, status and type whole numbers, actions a list, every deadline milliseconds — a changed shape is SCHEMA_MISMATCH', () => {
    const base = () => detailOf(handleOrder());
    const cases = [
        [null, 'no data'], [{}, 'no after_sale'], [{ after_sale: {}, extra_info: {} }, 'empty'],
        [(() => { const d = base(); d.after_sale.returns_id = 'R_OTHER'; return d; })(), 'another order'],
        [(() => { const d = base(); d.after_sale.status = '1'; return d; })(), 'text status'],
        [(() => { const d = base(); delete d.after_sale.status; return d; })(), 'no status'],
        [(() => { const d = base(); d.after_sale.status = 1.5; return d; })(), 'fractional status'],
        [(() => { const d = base(); delete d.after_sale.return_type; return d; })(), 'no return_type'],
        [(() => { const d = base(); d.after_sale.actions = {}; return d; })(), 'actions an object'],
        [(() => { const d = base(); d.after_sale.actions = null; return d; })(), 'actions null'],
        [(() => { const d = base(); d.after_sale.actions = ['x']; return d; })(), 'an action that is a text'],
        [(() => { const d = base(); d.extra_info.audit_infos = 'x'; return d; })(), 'audit_infos a text'],
        [(() => { const d = base(); d.after_sale.deadline_for_sort = Math.floor(T0 / 1000) + 36 * 3600; return d; })(), 'a deadline in seconds'],
        [(() => { const d = base(); d.after_sale.auto_receive_deadline = '1790000000000'; return d; })(), 'a deadline as a text'],
        [(() => { const d = base(); d.after_sale.fill_express_no_deadline = -1; return d; })(), 'a negative deadline'],
        [(() => { const d = base(); d.extra_info.audit_infos.audit_deadline = 1e14; return d; })(), 'a deadline beyond year 5000'],
        [(() => { const d = base(); d.extra_info.audit_infos.audit_create_at = 999999999999; return d; })(), 'a 12-digit time'],
        [(() => { const d = base(); d.after_sale.deadline_for_sort = NaN; return d; })(), 'NaN'],
        [(() => { const d = base(); d.after_sale.deadline_for_sort = Infinity; return d; })(), 'Infinity'],
        [(() => { const d = base(); d.after_sale.auto_receive_deadline = -Infinity; return d; })(), '-Infinity'],
        [(() => { const d = base(); d.after_sale.auto_receive_deadline = true; return d; })(), 'a boolean'],
    ];
    for (const [data, why] of cases) assert.throws(() => readDelayState(data, ID), mismatch, why);
    assert.equal(readDelayState((() => { const d = base(); d.after_sale.deadline_for_sort = 1e12; return d; })(), ID).deadlines.deadline_for_sort, 1e12, 'the lowest 13-digit time');
    assert.equal(readDelayState((() => { const d = base(); d.after_sale.deadline_for_sort = 1e14 - 1; return d; })(), ID).deadlines.deadline_for_sort, 1e14 - 1);
});

const stateOf = (o) => readDelayState(detailOf(o), ID);
const judge = (kind, o) => judgeDelay({ state: stateOf(o), kind });

test('judgeDelay (handle): sent only when the platform offers REFUND_ONLY_OPERATION_DELAY_HANDLE with blocked false; the read-back target is audit start + 7 days; a window already that long is at desired', () => {
    const j = judge('handle', handleOrder());
    assert.deepEqual(j.expected, { field: 'audit_deadline', before: T0 + 36 * H, value: T0 + 7 * 24 * H });
    assert.equal(j.atDesired, undefined);
    assert.equal(j.action.code, 'REFUND_ONLY_OPERATION_DELAY_HANDLE');
    assert.deepEqual(j.mirror, { code: '3', text: '延长处理时间', blocked: false, hint: null });
    // the window against the declared 7 days, at the boundary
    const w = (ms) => judge('handle', handleOrder({ audit_deadline: T0 + ms }));
    assert.equal(w(DECLARED_MS - 1).atDesired, undefined);
    assert.equal(w(DECLARED_MS).atDesired, true);
    assert.equal(w(DECLARED_MS + 1).atDesired, true);
    assert.equal(w(DECLARED_MS).conflict, undefined);
    // no buttons at all (a finished order has none): not offered, and said so
    assert.match(judge('handle', finishedOrder()).conflict, /sent no action buttons for this order \(status 4; a finished or cancelled order has none\).*「延长处理时间」 button is not offered/);
    // buttons, but not this one
    assert.match(judge('handle', handleOrder({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝')] })).conflict, /does not offer 「延长处理时间」 \(REFUND_ONLY_OPERATION_DELAY_HANDLE\) for this order$/);
    // only the generic numbered entry is not the page's button
    assert.match(judge('handle', handleOrder({ actions: [act('3', '延长处理时间')] })).conflict, /does not offer.*; it does carry 3 \(enabled\)$/);
    assert.match(judge('handle', handleOrder({ actions: [act('3', '延长处理时间', true)] })).conflict, /it does carry 3 \(blocked\)$/);
    // blocked, with the platform's words (cut at 120 characters)
    const blocked = (hint) => judge('handle', handleOrder({ actions: [act('REFUND_ONLY_OPERATION_DELAY_HANDLE', '延长处理时间', true, hint === undefined ? {} : { hint })] })).conflict;
    assert.equal(blocked('已延长过'), 'the platform shows 「延长处理时间」 (REFUND_ONLY_OPERATION_DELAY_HANDLE) disabled (blocked): 已延长过');
    assert.match(blocked(undefined), /^the platform shows 「延长处理时间」 \(REFUND_ONLY_OPERATION_DELAY_HANDLE\) disabled \(blocked\)$/);
    assert.match(blocked('x'.repeat(120)), /blocked\): x{120}$/);
    assert.match(blocked('x'.repeat(121)), /blocked\): x{120}…$/);
    // no blocked flag: not known
    assert.throws(() => judge('handle', handleOrder({ actions: [{ code: 'REFUND_ONLY_OPERATION_DELAY_HANDLE', text: '延长处理时间' }] })), (e) => mismatch(e) && /no boolean blocked flag/.test(e.message));
    // the audit window cannot be read
    assert.throws(() => judge('handle', handleOrder({ audit_deadline: null })), (e) => mismatch(e) && /no audit_deadline and audit_create_at/.test(e.message));
    assert.throws(() => judge('handle', handleOrder({ audit_create_at: null })), mismatch);
    assert.match(judge('handle', handleOrder({ audit_deadline: 0 })).conflict, /audit deadline is 0/);
    assert.match(judge('handle', handleOrder({ audit_create_at: 0 })).conflict, /audit deadline is 0/);
    assert.throws(() => judge('handle', handleOrder({ audit_deadline: T0 - 1 })), (e) => mismatch(e) && /earlier than audit_create_at/.test(e.message));
    assert.equal(judge('handle', handleOrder({ audit_deadline: T0 })).atDesired, undefined, 'a zero-length window is a window (and not at desired)');
});

test('judgeDelay (receive): RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE or EXCHANGE_WAIT_RECEIVE_DELAY enabled; the read-back target is the auto-receive deadline + 7 days; the other form\'s button is named', () => {
    const j = judge('receive', receiveOrder());
    assert.deepEqual(j.expected, { field: 'auto_receive_deadline', before: T0 + 5 * 24 * H, value: T0 + 12 * 24 * H });
    assert.equal(j.action.code, 'RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE');
    assert.deepEqual(j.mirror, { code: '5', text: '延期', blocked: false, hint: null });
    const ex = judge('receive', receiveOrder({ return_type: 2, actions: [act('EXCHANGE_WAIT_RECEIVE_DELAY', '延长处理时间')] }));
    assert.deepEqual([ex.action.code, ex.mirror], ['EXCHANGE_WAIT_RECEIVE_DELAY', null]);
    assert.equal(judge('receive', receiveOrder({ actions: [act('RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE', 'x', true), act('EXCHANGE_WAIT_RECEIVE_DELAY', 'y', false)] })).action.code, 'EXCHANGE_WAIT_RECEIVE_DELAY');
    assert.match(judge('receive', receiveOrder({ actions: [act('RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE', '延长处理时间', true, { hint: '收货延长只能申请一次' })] })).conflict, /disabled \(blocked\): 收货延长只能申请一次$/);
    assert.throws(() => judge('receive', receiveOrder({ auto_receive_deadline: null })), (e) => mismatch(e) && /no auto_receive_deadline/.test(e.message));
    assert.match(judge('receive', receiveOrder({ auto_receive_deadline: 0 })).conflict, /auto_receive_deadline is 0/);
    // the other form is offered: say which --kind
    assert.match(judge('handle', receiveOrder()).conflict, /does not offer 「延长处理时间」.*; it does carry RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE \(enabled\), 5 \(enabled\); the platform offers the other form for this order: --kind receive \(延期\)$/);
    assert.match(judge('receive', handleOrder()).conflict, /does not offer 「延期」.*--kind handle \(延长处理时间\)$/);
    // the other form is there but blocked: no suggestion to switch
    assert.doesNotMatch(judge('handle', receiveOrder({ actions: [act('RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE', 'x', true)] })).conflict, /--kind/);
    // a mixed pair is an error only for a button with no flag
    assert.throws(() => judge('receive', receiveOrder({ actions: [act('RETURN_WAIT_RECEIVE_OPERATION_DELAY_RECEIVE', 'x'), { code: 'EXCHANGE_WAIT_RECEIVE_DELAY' }] })), mismatch);
});

test('requestedAfter / observedAfter / describeDelay / movedUnasked / refusalOf / beijing', () => {
    const j = judge('handle', handleOrder());
    assert.deepEqual(requestedAfter(j, ID), { returnsId: ID, audit_deadline: T0 + 7 * 24 * H });
    const before = stateOf(handleOrder());
    const after = stateOf(handleOrder({ audit_deadline: T0 + 7 * 24 * H, window: 168, update_at: T0 + 9000, actions: HANDLE_ACTIONS.map((a) => (a.code === 'REFUND_ONLY_OPERATION_DELAY_HANDLE' ? { ...a, blocked: true } : a)) }));
    assert.deepEqual(observedAfter(after, j), { returnsId: ID, audit_deadline: T0 + 7 * 24 * H });
    const d = describeDelay({ before, after, judged: j, kind: 'handle' });
    assert.deepEqual(d.deadline, { field: 'audit_deadline', before: T0 + 36 * H, beforeAt: '2026-10-11 22:00:00', after: T0 + 7 * 24 * H, afterAt: '2026-10-17 10:00:00', extendedHours: 132, declaredHours: 132 });
    assert.deepEqual(d.auditWindowHours, { before: 36, after: 168 });
    assert.deepEqual(d.genericButtonBefore, { code: '3', blocked: false });
    assert.deepEqual(d.button, { stated: true, offered: true, blocked: true });
    assert.deepEqual(d.updatedAt, { before: T0 + 1000, after: T0 + 9000 });
    assert.equal(d.deadlinesAfter.audit_deadline, T0 + 7 * 24 * H);
    // a finished order after: the button is not stated; a deadline that is not there is no hours
    const gone = describeDelay({ before, after: stateOf(finishedOrder({ audit_deadline: null })), judged: j, kind: 'handle' });
    assert.deepEqual([gone.button, gone.deadline.extendedHours, gone.deadline.after, gone.deadline.afterAt], [{ stated: false }, null, null, null]);
    assert.deepEqual(describeDelay({ before, after: stateOf(handleOrder({ actions: [] })), judged: j, kind: 'handle' }).button, { stated: true, offered: false, blocked: null });
    const later = describeDelay({ before, after: stateOf(handleOrder({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝', false), act('X', 'x', false), { text: 'no code' }, act('REFUND_ONLY_OPERATION_DELAY_HANDLE', '延长处理时间', true)] })), judged: j, kind: 'handle' });
    assert.deepEqual(later.button, { stated: true, offered: true, blocked: true }, 'the button of this kind among the others, not the first button');
    assert.deepEqual(describeDelay({ before, after: stateOf(handleOrder({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝', false), { text: 'no code' }] })), judged: j, kind: 'handle' }).button, { stated: true, offered: false, blocked: null });
    assert.equal(describeDelay({ before, after, judged: { ...j, mirror: null }, kind: 'handle' }).genericButtonBefore, null);
    assert.equal(describeDelay({ before, after: stateOf(handleOrder({ audit_deadline: T0 + 36 * H + 1800000 })), judged: j, kind: 'handle' }).deadline.extendedHours, 0.5);
    // what moved that nobody asked to move
    assert.deepEqual(movedUnasked(before, after), []);
    assert.deepEqual(movedUnasked(before, { ...after, status: 4, returnType: 1, refunded: true, appliedAmount: 99, expectedRefundAmount: 98 }), ['status', 'return_type', 'refunded', 'applied_amount', 'expected_refund_amount']);
    // the platform's no inside an ok answer
    assert.equal(refusalOf({ success: false, message: '已延长过' }), '已延长过');
    assert.equal(refusalOf({ success: false, msg: '无权限' }), '无权限');
    assert.equal(refusalOf({ success: false, message: '', msg: 'm' }), 'm');
    assert.equal(refusalOf({ success: false }), '(no message)');
    for (const fine of [null, undefined, {}, { success: true }, { success: 'false' }, [], 'x']) assert.equal(refusalOf(fine), null, JSON.stringify(fine));
    assert.equal(beijing(Date.parse('2026-10-10T10:00:00+08:00')), '2026-10-10 10:00:00');
    assert.deepEqual([beijing(0), beijing(null), beijing(undefined), beijing(NaN), beijing(-1), beijing('1')], [null, null, null, null, null, null]);
    assert.equal(beijing(1), '1970-01-01 08:00:00');
});

// ════════ the registry holds the write to the page's request ════════

test('the registry: handle is exactly {returns_id}, receive is {} on a path with one id; the page\'s other keys (updateAt, a continue flag) and the camelCase form are refused; both are signed as the after-sales app', () => {
    const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body) });
    assert.equal(assertWriteRequest(post(HANDLE, { returns_id: ID }), 'aftersale.delay.handle').id, 'aftersale.delay.handle');
    for (const [bad, why] of [
        [{}, 'no id'], [{ returnsId: ID }, 'camelCase'], [{ returns_id: ID, update_at: 1 }, 'the audit calls\' token'], [{ returns_id: ID, updateAt: 1 }, 'the camelCase token'],
        [{ returns_id: ID, confirm_delivery: true }, 'a continue flag'], [{ returns_id: ID, ignore_warning: true }, 'a warning flag'], [{ returns_id: 7 }, 'a number'], [{ returns_id: '' }, 'empty'],
        [{ returns_id: 'a b' }, 'a space'], [{ returns_id: 'R1' }, 'too short'], [{ returns_id: `${ID}/x` }, 'a slash'], [{ returns_id: [ID] }, 'a list'], [[ID], 'a list body'],
    ]) assert.throws(() => assertWriteRequest(post(HANDLE, bad), 'aftersale.delay.handle'), refused, why);
    assert.throws(() => assertWriteRequest(post(HANDLE, undefined), 'aftersale.delay.handle'), refused, 'no body');
    assert.throws(() => assertWriteRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${HANDLE}` }, 'aftersale.delay.handle'), refused);
    assert.throws(() => assertWriteRequest(post(`${BASE}/delay/handle?x=1`, { returns_id: ID }), 'aftersale.delay.handle'), refused, 'a query the page does not send');

    assert.equal(assertWriteRequest(post(receivePath(ID), {}), 'aftersale.delay.receive').id, 'aftersale.delay.receive');
    assert.equal(assertWriteRequest(post(receivePath(ID), '{}'), 'aftersale.delay.receive').id, 'aftersale.delay.receive');
    for (const [bad, why] of [[{ returns_id: ID }, 'the id in the body'], [{ a: 1 }, 'a key'], [undefined, 'no body'], [[], 'a list'], ['not json', 'text']]) {
        assert.throws(() => assertWriteRequest(post(receivePath(ID), bad), 'aftersale.delay.receive'), refused, why);
    }
    assert.throws(() => assertWriteRequest(post(`${BASE}/returns/${ID}/reception/reject`, {}), 'aftersale.delay.receive'), refused, 'another path of the same family');
    assert.throws(() => assertWriteRequest(post(`${BASE}/returns/${ID}/reception_v2`, {}), 'aftersale.delay.receive'), refused, 'the confirm-receipt call');
    assert.throws(() => assertWriteRequest(post(`${BASE}/returns/reception/delay`, {}), 'aftersale.delay.receive'), refused, 'no id segment');
    assert.throws(() => assertWriteRequest(post(`${BASE}/returns/a/b/reception/delay`, {}), 'aftersale.delay.receive'), refused, 'two segments');
    // one id's write is not the other's request
    assert.throws(() => assertWriteRequest(post(receivePath(ID), {}), 'aftersale.delay.handle'), refused);
    assert.throws(() => assertWriteRequest(post(HANDLE, { returns_id: ID }), 'aftersale.delay.receive'), refused);
    // the other after-sales calls are not these writes (the audit, receipt, direct refund, batch and one-click calls are not registered)
    for (const p of ['audit/R1', 'returns/transfer', 'return/direct_refund', 'batch/audit', 'batch/reception', 'one/click/reception', 'sign_auto_receive', 'agree_auto_refund_after_logistics_back']) {
        assert.throws(() => assertWriteRequest(post(`${BASE}/${p}`, {}), 'aftersale.delay.handle'), refused, p);
        assert.throws(() => assertWriteRequest(post(`${BASE}/${p}`, {}), 'aftersale.delay.receive'), refused, p);
    }
    for (const id of ['aftersale.delay.handle', 'aftersale.delay.receive']) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method], [RISK.BUYER_VISIBLE, null, 'aftersale', null, 'POST'], id);
        assert.equal(isReadRequest('POST', e.path.replace('*', 'x'), '{}'), false, id);
    }
    assert.equal(profileForPath(HANDLE).appId, 'fulfillmentaftersaleark');
    assert.equal(profileForPath(receivePath(ID)).appId, 'fulfillmentaftersaleark');
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.delay.handle', 'aftersale.delay.receive']);
});

// ════════ the command ════════

test('preview: the exact request of each kind, nothing read, nothing sent', async () => {
    const handle = await run({ kind: 'handle' }, {});
    assert.deepEqual([handle.h.seen.length, handle.r.executed, handle.r.summary.overall, handle.r.write.id, handle.r.write.undo], [0, false, 'PREVIEW_ONLY', 'aftersale.delay.handle', null]);
    assert.deepEqual(handle.it.request, { method: 'POST', url: `https://ark.xiaohongshu.com${HANDLE}`, headers: { 'Content-Type': 'application/json;charset=UTF-8' }, body: { returns_id: ID } });
    assert.equal('undo' in handle.it, false);
    assert.deepEqual([handle.r.kind, handle.r.button, handle.r.returnsId], ['handle', '延长处理时间', ID]);
    assert.match(handle.r.note, /nothing was read or sent/);
    assert.equal(handle.out.exitCode, 0);
    const receive = await run({ kind: 'receive' }, {});
    assert.deepEqual([receive.h.seen.length, receive.r.write.id], [0, 'aftersale.delay.receive']);
    assert.deepEqual(receive.it.request, { method: 'POST', url: `https://ark.xiaohongshu.com${receivePath(ID)}`, headers: { 'Content-Type': 'application/json;charset=UTF-8' }, body: {} });
    // the preview request is a request the registry passes
    for (const x of [handle, receive]) {
        assert.equal(assertWriteRequest({ method: 'POST', url: x.it.request.url, body: JSON.stringify(x.it.request.body) }, x.r.write.id).id, x.r.write.id);
    }
});

test('execute handle: list, detail, ONE POST {returns_id} as the page sends it, detail again → VERIFIED_SUCCESS; the deadline is read back as audit start + 7 days; no undo', async () => {
    const { r, it, h, st, out } = await run({ kind: 'handle', execute: true }, {});
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL_SEQ, 'POST delay/handle', DETAIL_SEQ]);
    const q = new URLSearchParams(h.seen[0].search);
    assert.deepEqual([q.get('keywords'), q.get('page'), q.get('number'), q.getAll('goods_source[]'), q.get('sort'), q.get('order'), [...q.keys()].length], [ID, '1', '20', ['1', '2'], 'deadline_for_sort_v1', 'asc', 7], 'the list is asked for this id, the page\'s way');
    const sent = h.seen[2];
    assert.equal(sent.rawBody, JSON.stringify({ returns_id: ID }));
    assert.equal('bill-type' in sent.headers, false, 'the after-sales wrapper does not send bill-type');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, ID, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'audit_deadline']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.state.deadline, { field: 'audit_deadline', before: T0 + 36 * H, beforeAt: '2026-10-11 22:00:00', after: T0 + 7 * 24 * H, afterAt: '2026-10-17 10:00:00', extendedHours: 132, declaredHours: 132 });
    assert.deepEqual(it.state.status, { before: 1, after: 1 });
    assert.deepEqual(it.readBack.info.auditWindowHours, { before: 36, after: 168 });
    assert.deepEqual(it.readBack.info.button, { stated: true, offered: true, blocked: true });
    assert.equal('undo' in it, false);
    assert.equal('recheck' in it, false);
    assert.deepEqual(it.answer.ok, true);
    assert.equal(h.notes.some((n) => /\[WRITE\]/.test(n)), true);
});

test('execute receive: ONE POST {} on the path with the id → VERIFIED_SUCCESS when the auto-receive deadline moved by exactly 7 days', async () => {
    const { it, h, st, out } = await run({ kind: 'receive', execute: true }, { order: receiveOrder() });
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL_SEQ, `POST returns/${ID}/reception/delay`, DETAIL_SEQ]);
    assert.equal(h.seen[2].rawBody, '{}');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'auto_receive_deadline']);
    assert.deepEqual([it.state.deadline.extendedHours, it.state.deadline.declaredHours, it.state.deadline.field], [168, 168, 'auto_receive_deadline']);
    assert.deepEqual(it.readBack.info.genericButtonBefore, { code: '5', blocked: false });
});

test('nothing is sent unless the platform offers the button: a finished order (no actions), no such button, a blocked button, the other form\'s button, an unknown id, a list and a detail that disagree → STATE_CONFLICT, no POST', async () => {
    const cases = [
        [{ order: finishedOrder() }, /sent no action buttons/, 'finished'],
        [{ order: handleOrder({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝')] }) }, /does not offer 「延长处理时间」/, 'no such button'],
        [{ order: handleOrder({ actions: [act('REFUND_ONLY_OPERATION_DELAY_HANDLE', '延长处理时间', true, { hint: '已延长过' })] }) }, /disabled \(blocked\): 已延长过/, 'blocked'],
        [{ order: receiveOrder() }, /--kind receive/, 'the other form'],
        [{ listRows: [] }, /the after-sales list has no order R9000000000000001/, 'unknown id'],
        [{ listRows: [{ ...rowOf(handleOrder()), status: 3 }] }, /list row and the detail disagree on the order's state \(list: status 3, type 4; detail: status 1, type 4\)/, 'disagree on status'],
        [{ listRows: [{ ...rowOf(handleOrder()), return_type: 1 }] }, /disagree.*type 1; detail: status 1, type 4/, 'disagree on type'],
        [{ order: handleOrder({ audit_deadline: 0 }) }, /audit deadline is 0/, 'no deadline'],
    ];
    for (const [cfg, re, why] of cases) {
        const { it, st, h, out } = await run({ kind: 'handle', execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        assert.equal(h.seen.every((s) => s.method === 'GET'), true, why);
    }
    // the unknown id stops after the list: the detail of an unknown id is a server error
    const unknown = await run({ kind: 'handle', execute: true }, { listRows: [] });
    assert.deepEqual(seq(unknown.h), ['GET returns/v3']);
});

test('what cannot be read is refused before sending (FAILED, not sent), not guessed: a button with no blocked flag, no audit window, a deadline in seconds, an unreadable detail', async () => {
    const cases = [
        [{ order: handleOrder({ actions: [{ code: 'REFUND_ONLY_OPERATION_DELAY_HANDLE', text: '延长处理时间' }] }) }, /no boolean blocked flag/],
        [{ order: handleOrder({ audit_deadline: null }) }, /no audit_deadline and audit_create_at/],
        [{ order: handleOrder({ deadline_for_sort: Math.floor((T0 + 36 * H) / 1000) }) }, /is not epoch milliseconds/],
    ];
    for (const [cfg, re] of cases) {
        const { it, st, out } = await run({ kind: 'handle', execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1]);
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
    const list = await run({ kind: 'handle', execute: true }, { listRows: [{ returns_id: ID }] });
    assert.deepEqual([list.it.outcome, list.it.notSent, list.st.writes.length], ['FAILED', true, 0]);
});

test('a limit that is already what the page says it becomes (a 7-day audit window) → NO_CHANGE_NEEDED, nothing is sent', async () => {
    const { it, st, h, out, r } = await run({ kind: 'handle', execute: true }, { order: handleOrder({ audit_deadline: T0 + DECLARED_MS, window: 168 }) });
    assert.deepEqual([it.outcome, st.writes.length, h.seen.length, out.exitCode, r.summary.overall], ['NO_CHANGE_NEEDED', 0, 2, 0, 'NO_CHANGE']);
    assert.match(it.detail, /already at the requested value; nothing was sent/);
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with the deadline as it is, the reads repeated without re-sending, and the recheck command', async () => {
    const { it, st, h, out } = await run({ kind: 'handle', execute: true }, { extend: 'none' });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL_SEQ, 'POST delay/handle', DETAIL_SEQ, DETAIL_SEQ, DETAIL_SEQ, DETAIL_SEQ]);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.equal(it.readBack.reads, 4);
    assert.deepEqual(it.readBack.mismatched, [{ field: 'audit_deadline', requested: T0 + 7 * 24 * H, observed: T0 + 36 * H }]);
    assert.match(it.detail, /read back differently: audit_deadline/);
    assert.match(it.recheck, /^xhs aftersale --id R9000000000000001 .*read before sending anything again/);
    assert.equal('undo' in it, false);
    assert.equal(it.state.deadline.extendedHours, 0);
});

test('a deadline moved by another amount than the page states → ACCEPTED_UNVERIFIED with what was seen (handle: +3 days from the start; receive: +3 days)', async () => {
    const handle = await run({ kind: 'handle', execute: true }, { extend: 'other' });
    assert.equal(handle.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(handle.it.readBack.mismatched, [{ field: 'audit_deadline', requested: T0 + 7 * 24 * H, observed: T0 + 3 * 24 * H }]);
    assert.deepEqual([handle.it.state.deadline.extendedHours, handle.it.state.deadline.declaredHours], [36, 132]);
    assert.equal(handle.st.writes.length, 1);
    const receive = await run({ kind: 'receive', execute: true }, { order: receiveOrder(), extend: 'other' });
    assert.equal(receive.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual([receive.it.state.deadline.extendedHours, receive.it.state.deadline.declaredHours], [72, 168]);
});

test('the platform\'s no inside an ok answer (data.success false) is read back all the same: nothing changed → FAILED with its words and no undo; the requested state read → OBSERVED_DESIRED_STATE', async () => {
    const failed = await run({ kind: 'receive', execute: true }, { order: receiveOrder(), extend: 'none', data: { success: false, message: '已延期过，不能再次延期' } });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: 已延期过，不能再次延期; the read-back shows the requested state was not reached/);
    assert.equal('undo' in failed.it, false);
    assert.equal(failed.st.writes.length, 1);
    assert.deepEqual(seq(failed.h).slice(0, 4), ['GET returns/v3', DETAIL_SEQ, `POST returns/${ID}/reception/delay`, DETAIL_SEQ]);
    const observed = await run({ kind: 'receive', execute: true }, { order: receiveOrder(), data: { success: false, message: '处理中' } });
    assert.equal(observed.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(observed.it.detail, /failure rows do not mean nothing changed/);
    assert.equal(observed.out.exitCode, 1);
});

test('the platform says no at the top (HTTP 200, code -1, success false) → FAILED, not read back, exit 1; a lost answer is INDETERMINATE and the order is read, not re-sent', async () => {
    const { it, h, out, st } = await run({ kind: 'handle', execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, seq(h).length], ['FAILED', 1, 1, 3]);
    assert.match(it.detail, /the platform said no: 无权限/);
    assert.equal('undo' in it, false);
});

test('a detail that lags the write (the old order for a few reads) is read again with a wait; the POST is sent once; the read-back failing after the send is ACCEPTED_UNVERIFIED, not a failure', async () => {
    const lag = await run({ kind: 'handle', execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const down = await run({ kind: 'handle', execute: true }, { readFailsAfter: true });
    assert.deepEqual([down.it.outcome, down.st.writes.length, down.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
    assert.match(down.it.recheck, /xhs aftersale --id/);
});

test('a field that moved unasked (the refund amount) beside the deadline → CHANGED_WITH_SIDE_EFFECT, reported', async () => {
    const { it, out } = await run({ kind: 'handle', execute: true }, { moveAmount: true });
    assert.equal(it.outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(it.readBack.sideEffects, ['applied_amount']);
    assert.equal(out.exitCode, 1);
});

test('a login that ended stops the run at the send (exit 77), and no second request goes out', async () => {
    const p = platform();
    const seen = [];
    const ctx = {
        env: {}, now: () => NOW, note: () => {}, sleep: async () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                seen.push(`${r.method} ${u.pathname}`);
                if (r.method === 'POST') return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null })) };
            },
        }),
    };
    const out = await cmd.run({ id: ID, kind: 'handle', execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.equal(seen.length, 3);
    assert.equal(seen.filter((s) => s.startsWith('POST')).length, 1);
});

test('the buyer\'s data is never in the result — not in the preview, not in a conflict, not after a send', async () => {
    const runs = [
        await run({ kind: 'handle' }, {}),
        await run({ kind: 'handle', execute: true }, {}),
        await run({ kind: 'receive', execute: true }, { order: receiveOrder() }),
        await run({ kind: 'handle', execute: true }, { order: finishedOrder() }),
        await run({ kind: 'handle', execute: true }, { extend: 'none' }),
    ];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...Object.values(PERSONAL), 'Item 1 Alpha', 'AUDIT-TEXT', 'ORD0001', 'P900000000000001']) assert.equal(text.includes(v), false, v);
    }
});

test('every request of the command is made as fulfillmentaftersaleark, the application of the page', async () => {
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
    await cmd.run({ id: ID, kind: 'handle', execute: true }, h.ctx);
    assert.equal(apps.length, 4);
    assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{ id: '' }, { id: 'a b' }, { id: undefined }, { kind: undefined }, { kind: '' }, { kind: 'both' }, { kind: 'Handle' }, { id: 'R1' }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ id: ID, kind: 'handle', ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const noSite = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ id: ID, kind: 'handle', site: '' }, noSite.ctx), usage, 'an empty --site is an unknown site, not the default one (also for a preview)');
    await assert.rejects(() => cmd.run({ id: ID, kind: 'handle', site: '', execute: true }, noSite.ctx), usage);
    assert.equal(noSite.seen.length, 0);
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        h.ctx.env = via.env;
        await assert.rejects(() => cmd.run({ id: ID, kind: 'handle', execute: true, ...via.opts }, h.ctx), usage);
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-delay'], ['aftersale-delay', '--id', ID], ['aftersale-delay', '--kind', 'handle'], ['aftersale-delay', '--id', ID, '--kind', 'both'], ['aftersale-delay', '--id', ID, '--kind', 'handle', '--bogus']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['aftersale-delay', '--id', ID, '--kind', 'receive'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, {});
        assert.equal(chrome.count(), 0);
        const http = await cli(['aftersale-delay', '--id', ID, '--kind', 'handle', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  aftersale-delay /);
        assert.match((await cli(['aftersale-delay', '--help'], {})).stdout, /only pushes the deadline later/);
    } finally { await chrome.close(); }
});
