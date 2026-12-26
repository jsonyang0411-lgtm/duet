// `aftersale-intercept` (the 售后详情页's 「快递拦截」: logistic_intercept/create, sent on the server's button and the seller's --intercept) against a simulated platform. Shapes that
// were read live (2026-10-13, the account's 19 finished or cancelled orders): the list row and the detail's after_sale (no `actions`, no rems_logistic_intercept_order, no
// refund_only_delivery_status) and — by the existing arbitration view — the interception log of a never-intercepted return (HTTP 200, code 0, success false, "成功", an inner
// {success: false, message: "组装物流拦截异常日志失败", package_id}). The interception order, the in-transit status and the log's entries are the page code's: no order of the account is a
// shipped refund-only order in progress. The page's first step (logistic_intercept/validate) is not a registered read and is never sent by the command. What is asserted: that
// NOTHING is sent unless the platform offers the button, the parcel is recorded in transit and the seller said --intercept, what is read before and after, and every outcome that is
// not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { INTERCEPT_BUTTON_CODES, IN_TRANSIT, interceptBody, judgeIntercept, observedAfter, requestedAfter } from '../src/ark/aftersale-intercept.mjs';
import { NO_LIST_FLAGS, listFlagsOf, readLogisticsState } from '../src/ark/aftersale-logistics-write.mjs';
import { RISK, WRITES, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/aftersale-intercept.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, harness, ok, session, usage } from './support/http-harness.mjs';

const BASE = '/api/edith/after-sales';
const LIST = `${BASE}/returns/v3`;
const detailPath = (id) => `${BASE}/returns_v3/${id}`;
const VALIDATE = `${BASE}/logistic_intercept/validate`;
const CREATE = `${BASE}/logistic_intercept/create`;
const LOG = `${BASE}/logistic-status-logs`;
const ID = 'R9000000000000001';
const PKG = 'P900000000000001';
const USER = 'feedfacefeedfacefeedface';
const T0 = Date.parse('2026-10-10T10:00:00+08:00');
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

const PERSONAL = { nick_name: 'BUYER-NICK', return_phone: '13800001111', return_recipient: 'BUYER-NAME', return_address: 'BUYER-ADDRESS-9', desc: 'BUYER-TEXT-XYZ', seller_name: 'SHOP-NAME-Q' };
const act = (code, text = '快递拦截', blocked = false, extra = {}) => ({ code, text, blocked, ...extra });
const BUTTONS = Object.freeze([act('REFUND_ONLY_LOGISTIC_INTERCEPT', '快递拦截'), act('REFUND_ONLY_OPERATION_REFUND', '同意退款'), act('REFUND_ONLY_OPERATION_REJECT', '拒绝')]);

const order = (over = {}) => ({
    status: 1, return_type: 4, sub_status: 101, update_at: T0 + 1000, time: T0, applied_amount: 12.34, expected_refund_amount: 12.34, exchange_transfer_return_price: 0, refund_fee: 0, refunded: false,
    refund_status: 0, arbitrate_before_status: 0, reason: 10170, package_id: PKG, user_id: USER, delivery: 1, actions: BUTTONS, ...over,
});
const strip = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const rowOf = (o, id = ID) => strip({
    returns_id: id, order_id: 'ORD0001', package_id: o.package_id, status: o.status, sub_status: o.sub_status, return_type: o.return_type, time: o.time, update_at: o.update_at,
    applied_amount: o.applied_amount, expected_refund_amount: o.expected_refund_amount, reason: o.reason, deadline_for_sort: T0 + 36 * 3_600_000, refund_fee: o.refund_fee, refunded: o.refunded,
    skus: [{ sku_id: 'd0d0d0d0d0d0d0d0d0d0d001', sku_name: 'Item 1 Alpha' }], user_id: o.user_id, sign_auto_receive_type: 0, hide_logistics_intercept: o.hide, ...PERSONAL,
});
const detailOf = (o, id = ID) => {
    const { actions, rems, delivery, hide: _hide, ...rest } = o;
    const afterSale = strip({
        ...rowOf(rest, id), exchange_transfer_return_price: o.exchange_transfer_return_price, refund_status: o.refund_status, arbitrate_before_status: o.arbitrate_before_status, actions, need_receive_and_ship: false,
        rems_logistic_intercept_order: rems, refund_only_delivery_status: delivery,
    });
    delete afterSale.hide_logistics_intercept;
    return {
        after_sale: afterSale,
        extra_info: {
            progress_nodes: [{ sequence: 1, name: 'node', is_current_node: true, arrived: true, extends_infos: { autoAuditDeadline: '2026-10-11 22:00:00' } }],
            audit_infos: { audit_status: 15, audit_result: 200, audit_reason: 0, audit_create_at: T0, audit_deadline: T0 + 36 * 3_600_000 },
            refund_info: { refund_fee: o.refund_fee, refund_status: o.refund_status },
        },
    };
};
const stateOf = (o) => readLogisticsState(detailOf(o), ID, rowOf(o));
const NEVER_LOGGED = { code: 0, success: false, msg: '成功', data: { success: false, message: '组装物流拦截异常日志失败', express_no: 'X', package_id: PKG, skus: [] } };
const LOGGED = { code: 0, success: true, msg: 'ok', data: { logistic_intercept_status_logs: [{ status: 1, desc: 'x' }], package_id: PKG } };

/**
 * The simulated platform: the list, the detail, the create and the interception log (the validation is not simulated: a request to it throws, so a test notices it). `effect` says what
 * the create does: 'declared' (the detail gets an interception order and the log an entry), 'log-only' (only the log has entries), 'none' (ok and nothing), 'refund'.
 */
function platform({ ord = order(), effect = 'declared', lag = 0, answer, data, listRows, logAnswer, readFailsAfter = false } = {}) {
    const st = { order: { ...ord }, old: null, stale: 0, writes: [], logReads: 0, logged: false };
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
        if (r.pathname === CREATE) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            st.old = { ...st.order };
            st.stale = lag;
            if (effect !== 'none') {
                if (effect === 'declared') st.order.rems = { order_no: 'IC0001', status: 1 };
                if (effect === 'declared' || effect === 'log-only') st.logged = true;
                if (effect === 'refund') { st.order.refunded = true; st.order.refund_status = 2; st.order.refund_fee = 12.34; st.order.rems = { order_no: 'IC0001' }; }
                st.order.update_at += 1000;
            }
            return ok(data === undefined ? {} : data);
        }
        if (r.pathname === LOG) {
            st.logReads += 1;
            if (logAnswer) return logAnswer;
            return st.logged ? LOGGED : NEVER_LOGGED;
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ id: ID, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(`${BASE}/`, '')}`);
const DETAIL = `GET returns_v3/${ID}`;
const post = (path, body, method = 'POST') => ({ method, url: `https://ark.xiaohongshu.com${path}`, body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body) });

// ════════ the pure parts ════════

test('judgeIntercept: the server\'s button (待商家审核, or the finished refund-only order\'s) for a parcel recorded in transit; an interception order that is already there; the list row that hides the tool; a state that is not stated is not guessed', () => {
    assert.deepEqual(INTERCEPT_BUTTON_CODES, ['REFUND_ONLY_LOGISTIC_INTERCEPT', 'REFUND_ONLY_LOGISTIC_INTERCEPT_COMPLETED']);
    assert.equal(IN_TRANSIT, 1);
    const j = judgeIntercept({ state: stateOf(order()) });
    assert.deepEqual([j.conflict, j.atDesired, j.action.code, j.alternatives], [undefined, undefined, 'REFUND_ONLY_LOGISTIC_INTERCEPT', []]);
    assert.equal(judgeIntercept({ state: stateOf(order({ return_type: 3 })) }).action.code, 'REFUND_ONLY_LOGISTIC_INTERCEPT', 'type 3 (未收到货) is one of the two shipped refund-only types');
    const done = judgeIntercept({ state: stateOf(order({ status: 4, refunded: true, actions: [act('REFUND_ONLY_LOGISTIC_INTERCEPT_COMPLETED')] })) });
    assert.equal(done.action.code, 'REFUND_ONLY_LOGISTIC_INTERCEPT_COMPLETED');
    assert.equal(judgeIntercept({ state: stateOf(order({ rems: { order_no: 'IC0001' } })) }).atDesired, true, 'an interception order exists: a second one is not made');
    assert.equal(judgeIntercept({ state: stateOf(order({ rems: { order_no: 'IC0001' }, actions: undefined })) }).atDesired, true, 'also when the button is gone');
    assert.match(judgeIntercept({ state: stateOf(order({ status: 4, actions: undefined })) }).conflict, /sent no action buttons.*「快递拦截」/);
    assert.match(judgeIntercept({ state: stateOf(order({ actions: [act('REFUND_ONLY_LOGISTIC_INTERCEPT', '快递拦截', true, { hint: '物流已签收' })] })) }).conflict, /disabled \(blocked\): 物流已签收/);
    assert.match(judgeIntercept({ state: stateOf(order({ actions: [act('REFUND_ONLY_OPERATION_REFUND', '同意退款')] })) }).conflict, /does not offer 「快递拦截」.*→ xhs aftersale-agree/);
    assert.throws(() => judgeIntercept({ state: stateOf(order({ return_type: 1 })) }), (e) => e.code === 'SCHEMA_MISMATCH' && /退货退款/.test(e.message));
    assert.throws(() => judgeIntercept({ state: stateOf(order({ status: 4 })) }), (e) => e.code === 'SCHEMA_MISMATCH', 'the status-1 button of a finished order is off its row');
    // the old page's conditions: in transit, and the list row does not hide the tool
    assert.match(judgeIntercept({ state: stateOf(order({ hide: true })) }).conflict, /hides the interception tool.*hide_logistics_intercept/);
    assert.equal(judgeIntercept({ state: stateOf(order({ hide: false })) }).action.code, 'REFUND_ONLY_LOGISTIC_INTERCEPT');
    assert.match(judgeIntercept({ state: stateOf(order({ delivery: 2 })) }).conflict, /refund_only_delivery_status is 2, not 1 \(in transit\)/);
    assert.throws(() => judgeIntercept({ state: stateOf(order({ delivery: undefined })) }), (e) => e.code === 'SCHEMA_MISMATCH' && /does not state refund_only_delivery_status/.test(e.message));
    // read-back
    assert.deepEqual(requestedAfter(ID), { returnsId: ID, interceptionRecorded: true });
    assert.deepEqual(observedAfter(stateOf(order({ rems: { order_no: 'IC0001' } })), null), { returnsId: ID, interceptionRecorded: true });
    assert.deepEqual(observedAfter(stateOf(order()), { logged: true, entries: 2 }), { returnsId: ID, interceptionRecorded: true });
    assert.deepEqual(observedAfter(stateOf(order()), { logged: true, entries: 0 }), { returnsId: ID, interceptionRecorded: false });
    assert.deepEqual(observedAfter(stateOf(order()), { logged: false, platformSaid: 'x' }), { returnsId: ID, interceptionRecorded: false });
    assert.deepEqual(observedAfter(stateOf(order()), null), { returnsId: ID, interceptionRecorded: false });
    assert.deepEqual(interceptBody(ID), { returns_id: ID, request_header: {} });
    // the list row's own flag
    assert.deepEqual(listFlagsOf({ returns_id: ID, hide_logistics_intercept: true }).hideLogisticsIntercept, true);
    assert.equal(NO_LIST_FLAGS.hideLogisticsIntercept, null);
    assert.throws(() => listFlagsOf({ returns_id: ID, hide_logistics_intercept: 'yes' }), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('the registry: aftersale.intercept.create is {returns_id, request_header: {}} — nothing else; the validation is NOT a registered read and not a registered write; money, undone by nothing', () => {
    const good = { returns_id: ID, request_header: {} };
    assert.equal(assertWriteRequest(post(CREATE, good), 'aftersale.intercept.create').id, 'aftersale.intercept.create');
    assert.equal(assertWriteRequest(post(CREATE, JSON.stringify(good)), 'aftersale.intercept.create').id, 'aftersale.intercept.create');
    for (const [bad, why, re] of [
        [{ returns_id: ID }, 'no request_header', /request_header must be/], [{ returns_id: ID, request_header: null }, 'a null header', /request_header must be/], [{ returns_id: ID, request_header: { a: 1 } }, 'a header with a key', /request_header must be \{\}/],
        [{ returns_id: ID, request_header: [] }, 'a list header', /request_header must be/], [{ ...good, ignore_warning: false }, 'a flag', /continue \/ bypass flag/], [{ ...good, confirm_delivery: true }, 'a delivery flag', /continue \/ bypass flag/],
        [{ ...good, express_no: 'N1' }, 'a waybill', /express_no/], [{ ...good, returns_id: 'a b' }, 'a bad id', /returns_id must be/], [{ returnsId: ID, requestHeader: {} }, 'camelCase', /returnsId|returns_id/],
        [{ returns_id: ID, request_header: {}, after_sale_id: ID }, 'another write\'s key', /after_sale_id/],
    ]) assert.throws(() => assertWriteRequest(post(CREATE, bad), 'aftersale.intercept.create'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest(post(`${CREATE}?x=1`, good), 'aftersale.intercept.create'), refused, 'a query');
    assert.throws(() => assertWriteRequest(post(VALIDATE, good), 'aftersale.intercept.create'), refused, 'the validation is not the create');
    assert.throws(() => assertWriteRequest(post(CREATE, good, 'PUT'), 'aftersale.intercept.create'), refused, 'PUT');
    assert.throws(() => assertWriteRequest(post(CREATE, undefined), 'aftersale.intercept.create'), refused);
    const e = writeEntry('aftersale.intercept.create');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method], [RISK.MONEY, null, 'aftersale', null, 'POST']);
    assert.equal(isReadRequest('POST', CREATE, JSON.stringify(good)), false, 'the create is not a read');
    assert.equal(isReadRequest('POST', VALIDATE, JSON.stringify(good)), false, 'the validation is not a registered read (test/aftersale-negotiation.test.mjs holds it so): this command never asks it');
    assert.equal(WRITES.some((w) => /logistic_intercept\/validate/.test(w.path)), false, 'nor is it a registered write');
    assert.equal(profileForPath(CREATE).appId, 'fulfillmentaftersaleark');
    assert.match(e.note, /费用结算/);
    assert.match(e.note, /本命令只发第二步 create，不问 validate/);
    assert.ok(e.evidence.length > 150);
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.intercept.create']);
});

// ════════ the command ════════

test('preview: the exact create request, nothing read, nothing sent', async () => {
    const x = await run({}, {});
    assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall, x.r.write.id, x.r.write.risk, x.r.write.undo, x.out.exitCode], [0, false, 'PREVIEW_ONLY', 'aftersale.intercept.create', 'money', null, 0]);
    assert.deepEqual(x.it.request, { method: 'POST', url: `https://ark.xiaohongshu.com${CREATE}`, headers: { 'Content-Type': 'application/json;charset=UTF-8' }, body: { returns_id: ID, request_header: {} } });
    assert.match(x.r.note, /nothing was read or sent.*the page's validation dialog is not asked.*cannot be taken back/);
    assert.equal('undo' in x.it, false);
    assert.match(x.r.units.validation, /is NOT asked by this tool/);
    const withFlag = await run({ intercept: true }, {});
    assert.equal(withFlag.h.seen.length, 0);
    assert.equal(withFlag.r.intercept, true);
});

test('--execute alone: the order is read, the platform\'s offer is reported on the row, NOTHING is sent and the validation is not asked (STATE_CONFLICT: --intercept was not given)', async () => {
    const { it, st, h, out, r } = await run({ execute: true }, { ord: order({ actions: [act('REFUND_ONLY_LOGISTIC_INTERCEPT', '快递拦截', false, { before_action_text: '拦截后无法撤回' })] }) });
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL]);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, r.summary.overall], ['STATE_CONFLICT', 1, 0, 'REFUSED']);
    assert.match(it.detail, /^nothing was sent: the platform offers 「快递拦截」 \(REFUND_ONLY_LOGISTIC_INTERCEPT, enabled\) for this order and the parcel is recorded in transit\. --intercept was not given, so nothing was sent: run again with --intercept/);
    assert.match(it.detail, /The platform's confirm text of the button: 拦截后无法撤回/);
    assert.equal(h.seen.some((s) => s.pathname === VALIDATE), false);
    assert.equal(h.notes.some((n) => /\[CONFIRM\]/.test(n)), false, 'nothing is about to go');
});

test('--execute --intercept: ONE create {returns_id, request_header: {}}, then the detail and the interception log → VERIFIED_SUCCESS; the validation is never asked; no undo; money', async () => {
    const { it, st, h, out, r } = await run({ execute: true, intercept: true }, { ord: order({ actions: [act('REFUND_ONLY_LOGISTIC_INTERCEPT', '快递拦截', false, { before_action_text: '拦截后无法撤回' })] }) });
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, 'POST logistic_intercept/create', DETAIL, 'GET logistic-status-logs']);
    assert.equal(h.seen[2].rawBody, JSON.stringify({ returns_id: ID, request_header: {} }));
    assert.equal('bill-type' in h.seen[2].headers, false);
    assert.deepEqual(h.seen[4].query, { returns_id: ID, return_log: 'true' });
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'interceptionRecorded']);
    assert.deepEqual(it.readBack.info.interceptOrderPresent, { before: false, after: true });
    assert.deepEqual(it.readBack.info.log, { logged: true, entries: 1 });
    assert.deepEqual(it.readBack.info.refundOnlyDeliveryStatus, { before: 1, after: 1 });
    assert.equal('undo' in it, false);
    assert.equal(h.seen.some((s) => s.pathname === VALIDATE), false, 'the page\'s first step is not asked');
    assert.equal(h.notes.some((n) => /\[WRITE\] MONEY \(a fee may be due\)/.test(n)), true);
    assert.equal(h.notes.filter((n) => /^\[CONFIRM\] R9000000000000001: 快递拦截 — the platform offers REFUND_ONLY_LOGISTIC_INTERCEPT; the platform's confirm text: 拦截后无法撤回$/.test(n)).length, 1);
    // the finished refund-only order's button
    const done = await run({ execute: true, intercept: true }, { ord: order({ status: 4, refunded: true, refund_status: 2, refund_fee: 12.34, actions: [act('REFUND_ONLY_LOGISTIC_INTERCEPT_COMPLETED')] }) });
    assert.equal(done.it.outcome, 'VERIFIED_SUCCESS');
});

test('nothing is sent unless the platform offers the button for a parcel in transit: no buttons, blocked, another kind\'s, hidden, not in transit, not stated, an interception that already exists, a list and a detail that disagree, an unknown id', async () => {
    const cases = [
        [{ ord: order({ status: 4, actions: undefined }) }, /sent no action buttons/, 'finished'],
        [{ ord: order({ actions: [act('REFUND_ONLY_LOGISTIC_INTERCEPT', '快递拦截', true, { hint: '物流已签收' })] }) }, /disabled \(blocked\): 物流已签收/, 'blocked'],
        [{ ord: order({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝')] }) }, /does not offer 「快递拦截」/, 'no such button'],
        [{ ord: order({ hide: true }) }, /hides the interception tool/, 'hidden by the list row'],
        [{ ord: order({ delivery: 0 }) }, /refund_only_delivery_status is 0, not 1/, 'not in transit'],
        [{ listRows: [] }, /the after-sales list has no order R9000000000000001/, 'unknown id'],
        [{ listRows: [{ ...rowOf(order()), status: 3 }] }, /list row and the detail disagree on status/, 'disagree'],
    ];
    for (const [cfg, re, why] of cases) {
        const x = await run({ execute: true, intercept: true }, cfg);
        assert.deepEqual([x.it.outcome, x.st.writes.length, x.out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(x.it.detail, /^nothing was sent: /, why);
        assert.match(x.it.detail, re, why);
    }
    const unstated = platform({ ord: order({ delivery: undefined }) });
    const h = harness(unstated.handler);
    const out = await cmd.run({ id: ID, intercept: true, execute: true }, h.ctx);
    assert.deepEqual([out.result.items[0].outcome, out.result.items[0].notSent, unstated.st.writes.length], ['FAILED', true, 0]);
    assert.match(out.result.items[0].detail, /does not state refund_only_delivery_status/);
    const exists = await run({ execute: true, intercept: true }, { ord: order({ rems: { order_no: 'IC0001', status: 1 } }) });
    assert.deepEqual([exists.it.outcome, exists.st.writes.length, exists.h.seen.length], ['NO_CHANGE_NEEDED', 0, 2]);
    assert.match(exists.it.detail, /already at the requested value; nothing was sent/);
    const unknown = await run({ execute: true, intercept: true }, { listRows: [] });
    assert.deepEqual(seq(unknown.h), ['GET returns/v3']);
});

test('the read-back is the detail\'s interception order or the interception log: the log alone is enough; neither → ACCEPTED_UNVERIFIED with the reads repeated and no second send; a log that cannot be read is said, not hidden', async () => {
    const logOnly = await run({ execute: true, intercept: true }, { effect: 'log-only' });
    assert.equal(logOnly.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(logOnly.it.readBack.info.interceptOrderPresent, { before: false, after: false });
    const none = await run({ execute: true, intercept: true }, { effect: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.h.sleeps, none.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, [2000, 2000, 2000], 1]);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'interceptionRecorded', requested: true, observed: false }]);
    assert.deepEqual(none.it.readBack.info.log, { logged: false, entries: 0 }, 'a log that says "never intercepted" has no entries');
    assert.match(none.it.recheck, /aftersale-arbitration --id R9000000000000001 --view intercept-log/);
    assert.equal(none.st.logReads, 4);
    // a log answer in a form not seen: the read-back is the detail's alone, and the row says so
    const odd = await run({ execute: true, intercept: true }, { logAnswer: { code: 0, success: true, msg: 'ok', data: { something: 'else' } } });
    assert.equal(odd.it.outcome, 'VERIFIED_SUCCESS', 'the detail shows the interception order');
    assert.match(odd.it.readBack.info.logError, /no logisticInterceptStatusLogs list/);
    const oddNone = await run({ execute: true, intercept: true }, { effect: 'none', logAnswer: { code: 0, success: true, msg: 'ok', data: { something: 'else' } } });
    assert.equal(oddNone.it.outcome, 'ACCEPTED_UNVERIFIED');
    // a refund beside the interception is a side effect that is reported
    const refund = await run({ execute: true, intercept: true }, { effect: 'refund' });
    assert.equal(refund.it.outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(refund.it.readBack.sideEffects, ['refunded']);
});

test('the platform\'s no on the create: FAILED with its words, ONE request, not re-sent; a prompt (402 / 12) is shown and never answered; a failure row is read back all the same; the read-back failing after the send is ACCEPTED_UNVERIFIED', async () => {
    const no = await run({ execute: true, intercept: true }, { answer: { code: -1, success: false, msg: '拦截服务未开通' } });
    assert.deepEqual([no.it.outcome, no.out.exitCode, no.st.writes.length, seq(no.h).length], ['FAILED', 1, 1, 3]);
    assert.match(no.it.detail, /the platform said no: 拦截服务未开通/);
    assert.equal('undo' in no.it, false);
    const prompt = await run({ execute: true, intercept: true }, { answer: { code: 402, success: false, msg: '请确认' } });
    assert.match(prompt.it.detail, /code 402: the page's 发货确认/);
    assert.equal(prompt.st.writes.length, 1);
    const dialog = await run({ execute: true, intercept: true }, { effect: 'none', data: { reject_dialog: { title: '二次确认', content: '请确认', operations: [{ code: 'CONFIRM', text: '继续' }] } } });
    assert.equal(dialog.it.outcome, 'FAILED');
    assert.match(dialog.it.detail, /second confirmation \(reject_dialog: 二次确认 — 请确认\); this tool never presses 继续/);
    assert.equal(dialog.it.detail.includes('this tool does not press 继续'), false, 'the dialog is said once when the answer was ok');
    assert.deepEqual(dialog.it.platformDialog.operations, [{ code: 'CONFIRM', text: '继续' }], 'its buttons are shown');
    const failRow = await run({ execute: true, intercept: true }, { effect: 'none', data: { success: false, message: '包裹已签收，不能拦截' } });
    assert.equal(failRow.it.outcome, 'FAILED');
    assert.match(failRow.it.detail, /refused the object: 包裹已签收，不能拦截/);
    const down = await run({ execute: true, intercept: true }, { readFailsAfter: true });
    assert.deepEqual([down.it.outcome, down.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
    // the detail lags and the log does not say yet: the reads are repeated (never the write) until the detail shows the interception order
    const lag = await run({ execute: true, intercept: true }, { lag: 2, logAnswer: NEVER_LOGGED });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, [2000, 2000]]);
});

test('a login that ends while the interception log is read is the run\'s stop (exit 77), not a log that "could not be read"', async () => {
    const p = platform();
    const ctx = {
        env: {}, now: () => NOW, note: () => {}, sleep: async () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                if (u.pathname === LOG) return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ id: ID, intercept: true, execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.equal(p.st.writes.length, 1, 'the interception was sent once and is not sent again');
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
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
                if (u.pathname === CREATE) return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ id: ID, intercept: true, execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.equal(seen.filter((s) => s.endsWith(CREATE)).length, 1);
    assert.equal(seen.length, 3);
});

test('the buyer\'s data and account id are never in a result or a log, on any row', async () => {
    const runs = [
        await run({}, {}), await run({ execute: true }, {}), await run({ execute: true, intercept: true }, {}), await run({ execute: true, intercept: true }, { effect: 'none' }),
        await run({ execute: true, intercept: true }, { ord: order({ status: 4, actions: undefined }) }),
    ];
    for (const { r, h } of runs) {
        const text = JSON.stringify(r) + JSON.stringify(h.notes);
        for (const v of [...Object.values(PERSONAL), USER, 'Item 1 Alpha', 'ORD0001', PKG]) assert.equal(text.includes(v), false, v);
    }
});

test('every request of the command is made as fulfillmentaftersaleark, the application of the page (the log included)', async () => {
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
    await cmd.run({ id: ID, intercept: true, execute: true }, h.ctx);
    assert.equal(apps.length, 5);
    assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    for (const o of [{ id: '' }, { id: 'a b' }, { id: undefined }, { id: 'R1' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ intercept: true, execute: true, ...o }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const noSite = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ id: ID, site: '' }, noSite.ctx), usage);
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        h.ctx.env = via.env;
        await assert.rejects(() => cmd.run({ id: ID, intercept: true, execute: true, ...via.opts }, h.ctx), usage);
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --transport http is refused; the command is listed with its warning', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-intercept'], ['aftersale-intercept', '--id', 'a b'], ['aftersale-intercept', '--id', ID, '--bogus'], ['aftersale-intercept', '--id', ID, '--kind', 'x']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['aftersale-intercept', '--id', ID], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { returns_id: ID, request_header: {} });
        assert.equal(chrome.count(), 0);
        const http = await cli(['aftersale-intercept', '--id', ID, '--intercept', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  aftersale-intercept .*may cost a carrier fee, cannot be undone/);
        assert.match((await cli(['aftersale-intercept', '--help'], {})).stdout, /xhs aftersale-intercept — intercept the parcel of ONE shipped refund-only after-sales order/);
    } finally { await chrome.close(); }
});
