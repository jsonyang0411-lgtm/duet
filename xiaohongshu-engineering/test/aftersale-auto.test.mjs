// `aftersale-auto` (the 售后详情页's 物流签收自动退 / 直接退款 / 省心拦截退 / 拦拒自动退 and the refuse dialog's 开启自动拒绝) against a simulated platform. Shapes that were read live
// (2026-10-13, the account's 19 finished or cancelled orders): the list row (sign_auto_receive_type 0 on all, no agree_auto_reject_audit), the detail's after_sale (user_id a 24-hex
// text, refund_fee / refunded / refund_status, no `actions`), the reject reasons of one finished return (4 reasons, every one photo_needed true, linked_operation_list of
// TRACING_OPERATION_CONTACT_USER / _ENTER_CHAT), the gray switch after_sale_ark_negotiate = 1. The buttons' own shape and every flag a write sets are the page code's: no order of the
// account is in progress. What is asserted: the request the page sends (snake_case, the id where the page puts it, the keys and nothing else, no continue flag), that NOTHING is sent
// unless the platform offers the button and the page's table has it for the order, what is read before and after, that the buyer's account id is in the request and nowhere else,
// and every outcome that is not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import {
    AUTO_KINDS, AUTO_KIND_NAMES, NEGOTIATE_GRAY_KEY, UNVERIFIABLE_SUBSCRIPTION, autoBody, autoPath, checkKind, judgeAuto, judgeAutoReject, judgeAutoRejectReason, observedAfter, requestedReject, sideEffectsOf,
    unverifiableOf,
} from '../src/ark/aftersale-auto.mjs';
import { directRefundProblem, autoRejectProblem, readLogisticsState } from '../src/ark/aftersale-logistics-write.mjs';
import { rejectReasonsOf } from '../src/ark/aftersale-negotiation.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/aftersale-auto.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, harness, mismatch, ok, session, usage } from './support/http-harness.mjs';

const BASE = '/api/edith/after-sales';
const LIST = `${BASE}/returns/v3`;
const detailPath = (id) => `${BASE}/returns_v3/${id}`;
const REASONS_PATH = (id) => `${BASE}/reject-reasons/${id}/v2`;
const GRAY = `${BASE}/gray/config/get_by_scene_keys`;
const SIGN = `${BASE}/sign_auto_receive`;
const DIRECT = `${BASE}/return/direct_refund`;
const AFTER_BACK = `${BASE}/agree_auto_refund_after_logistics_back`;
const BACK_REFUND = `${BASE}/logistic_back_refund`;
const AUTO_REJECT = `${BASE}/agree_auto_reject_audit`;
const WRITE_PATHS = [SIGN, DIRECT, AFTER_BACK, BACK_REFUND, AUTO_REJECT];
const ID = 'R9000000000000001';
const USER = 'feedfacefeedfacefeedface';
const T0 = Date.parse('2026-10-10T10:00:00+08:00');
const WORDS = '商品已确认无质量问题，申请不予退款';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

const PERSONAL = { nick_name: 'BUYER-NICK', return_phone: '13800001111', return_recipient: 'BUYER-NAME', return_address: 'BUYER-ADDRESS-9', desc: 'BUYER-TEXT-XYZ', seller_name: 'SHOP-NAME-Q' };
const act = (code, text = '动作', blocked = false, extra = {}) => ({ code, text, blocked, ...extra });
const SIGN_BUTTONS = Object.freeze([act('RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE', '物流签收自动退'), act('RETURN_WAIT_RECEIVE_REJECT', '拒绝')]);
const DIRECT_BUTTONS = Object.freeze([act('RETURN_WAIT_AUDIT_REFUND', '直接退款'), act('RETURN_WAIT_AUDIT_CONFIRM_RETURN', '同意退货'), act('RETURN_WAIT_AUDIT_REJECT', '拒绝')]);
const BACK_BUTTONS = Object.freeze([act('REFUND_ONLY_LOGISTIC_BACK_REFUND_OPERATION', '拦拒自动退'), act('REFUND_ONLY_OPERATION_REFUND', '同意退款'), act('REFUND_ONLY_OPERATION_REJECT', '拒绝')]);
const AFTER_BACK_BUTTONS = Object.freeze([act('REFUND_ONLY_AGREE_AUTO_REFUND_AFTER_LOGISTICS_BACK_OPERATION', '省心拦截退'), act('REFUND_ONLY_OPERATION_REFUND', '同意退款')]);
const REJECT_BUTTONS = Object.freeze([act('RETURN_WAIT_AUDIT_REJECT', '拒绝'), act('RETURN_WAIT_AUDIT_CONFIRM_RETURN', '同意退货')]);
const op = (code, blocked = false) => ({ code, text: code, ...(blocked === undefined ? {} : { blocked }) });
const REASONS = [
    { reject_reason_id: 10080, reject_reason_name: '商品无质量问题', photo_needed: false, guidance: 'g', version: 1, linked_operation_list: [op('AGREE_AUTO_REJECT'), op('TRACING_OPERATION_CONTACT_USER')] },
    { reject_reason_id: 10110, reject_reason_name: '需要凭证的原因', photo_needed: true, guidance: 'g', version: 1, linked_operation_list: [op('AGREE_AUTO_REJECT')] },
    { reject_reason_id: 10120, reject_reason_name: '没有自动拒绝的原因', photo_needed: false, guidance: 'g', version: 1, linked_operation_list: [op('TRACING_OPERATION_ENTER_CHAT')] },
    { reject_reason_id: 10130, reject_reason_name: '自动拒绝被置灰的原因', photo_needed: false, guidance: 'g', version: 1, linked_operation_list: [op('AGREE_AUTO_REJECT', true)] },
    { reject_reason_id: 10140, reject_reason_name: '没有 blocked 的原因', photo_needed: false, guidance: 'g', version: 1, linked_operation_list: [{ code: 'AGREE_AUTO_REJECT', text: 'x' }] },
    { reject_reason_id: 10150, reject_reason_name: '没有 photo_needed 的原因', guidance: 'g', version: 1, linked_operation_list: [op('AGREE_AUTO_REJECT')] },
    { reject_reason_id: 10160, reject_reason_name: '没有关联操作的原因', photo_needed: false, guidance: 'g', version: 1 },
];

/** An order in progress (fictional values). */
const order = (over = {}) => ({
    status: 1, return_type: 1, sub_status: 101, update_at: T0 + 1000, time: T0, applied_amount: 12.34, expected_refund_amount: 12.34, exchange_transfer_return_price: 0, refund_fee: 0, refunded: false,
    refund_status: 0, arbitrate_before_status: 0, reason: 10170, package_id: 'P900000000000001', user_id: USER, sign_auto_receive_type: 0, actions: DIRECT_BUTTONS, ...over,
});
const strip = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const rowOf = (o, id = ID) => strip({
    returns_id: id, order_id: 'ORD0001', package_id: o.package_id, status: o.status, sub_status: o.sub_status, return_type: o.return_type, time: o.time, update_at: o.update_at,
    applied_amount: o.applied_amount, expected_refund_amount: o.expected_refund_amount, reason: o.reason, deadline_for_sort: T0 + 36 * 3_600_000, refund_fee: o.refund_fee, refunded: o.refunded,
    skus: [{ sku_id: 'd0d0d0d0d0d0d0d0d0d0d001', sku_name: 'Item 1 Alpha' }], user_id: o.user_id, sign_auto_receive_type: o.sign_auto_receive_type, agree_auto_reject_audit: o.agree_auto_reject_audit, ...PERSONAL,
});
const detailOf = (o, id = ID) => {
    const { actions, sign_auto_receive_type: _s, agree_auto_reject_audit: _a, ...rest } = o;
    const afterSale = strip({
        ...rowOf(rest, id), exchange_transfer_return_price: o.exchange_transfer_return_price, refund_status: o.refund_status, arbitrate_before_status: o.arbitrate_before_status, actions, need_receive_and_ship: false,
    });
    delete afterSale.sign_auto_receive_type;
    delete afterSale.agree_auto_reject_audit;
    for (const k of ['biz_identity', 'new_reimbursement_window', 'promise_ship_fee']) if (o[k] !== undefined) afterSale[k] = o[k];
    return {
        after_sale: afterSale,
        extra_info: {
            progress_nodes: [{ sequence: 1, name: 'node', is_current_node: true, arrived: true, extends_infos: { autoAuditDeadline: '2026-10-11 22:00:00' } }],
            audit_infos: { audit_status: 15, audit_result: 200, audit_reason: 0, audit_create_at: T0, audit_deadline: T0 + 36 * 3_600_000 },
            refund_info: { refund_fee: o.refund_fee, refund_status: o.refund_status },
            confirm_recipient: 'BUYER-NAME',
        },
    };
};
const stateOf = (o) => readLogisticsState(detailOf(o), ID, rowOf(o));

/**
 * The simulated platform: the list, the detail, the reject reasons, the gray switches and the five writes. `effect`: 'declared' (what the page says it leads to), 'none' (ok and nothing),
 * 'other-fee' (a refund of another amount), 'refund-now' (the subscription completes and refunds the order at once), 'refused-now' (the order is refused at once); `gray` the value of
 * after_sale_ark_negotiate (undefined: not named); `lag` how many reads still show the old order.
 */
function platform({ ord = order(), effect = 'declared', lag = 0, answer, data, reasons = REASONS, gray = 0, listRows, readFailsAfter = false } = {}) {
    const st = { order: { ...ord }, old: null, stale: 0, writes: [], reasonReads: 0, grayReads: 0 };
    const apply = (r) => {
        const o = st.order;
        st.old = { ...o };
        st.stale = lag;
        if (effect === 'none') return;
        o.update_at += 1000;
        if (r.pathname === DIRECT) {
            o.status = 4; o.refunded = true; o.refund_status = 2; o.refund_fee = effect === 'other-fee' ? 13.34 : (o.expected_refund_amount || o.applied_amount); delete o.actions;
        } else if (r.pathname === SIGN) {
            if (effect === 'refund-now') { o.status = 4; o.refunded = true; o.refund_status = 2; o.refund_fee = o.expected_refund_amount; delete o.actions; } else { o.sign_auto_receive_type = 1; delete o.actions; }
        } else if (r.pathname === AUTO_REJECT) {
            if (effect === 'refused-now') { o.status = 9; delete o.actions; } else o.agree_auto_reject_audit = true;
        } else {
            o.actions = o.actions.filter((a) => !/AUTO_REFUND|LOGISTIC_BACK/.test(a.code));
        }
    };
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
        if (r.pathname === REASONS_PATH(ID)) { st.reasonReads += 1; st.reasonQuery = r.query; return ok({ rems_reject_reason_list: reasons }); }
        if (r.pathname === GRAY) {
            st.grayReads += 1;
            st.grayBody = r.body;
            return ok({ success: true, code: 0, configs: gray === 'unnamed' ? { other_key: 1 } : { [NEGOTIATE_GRAY_KEY]: gray, other_key: 1 } });
        }
        if (WRITE_PATHS.includes(r.pathname) && r.method === 'POST') {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            apply(r);
            return ok(data === undefined ? {} : data);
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
const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body) });
const REJECT = { kind: 'reject', reason: '10080', description: WORDS };

// ════════ the pure parts ════════

test('checkKind / autoPath / autoBody: five kinds; the wire body has the page\'s keys in the page\'s order; the id is checked before it reaches a body; a preview carries null for what is read at --execute', () => {
    assert.deepEqual(AUTO_KIND_NAMES, ['sign-receive', 'refund-direct', 'refund-after-back', 'back-refund', 'reject']);
    assert.deepEqual(AUTO_KIND_NAMES.map((k) => AUTO_KINDS[k].write), ['aftersale.auto.sign_receive', 'aftersale.auto.refund_direct', 'aftersale.auto.refund_after_logistics_back', 'aftersale.auto.logistic_back_refund', 'aftersale.auto.reject']);
    assert.deepEqual(AUTO_KIND_NAMES.map((k) => AUTO_KINDS[k].money), [true, true, true, true, false]);
    assert.equal(checkKind(' reject '), 'reject');
    for (const bad of [undefined, '', 'both', 'Reject', 3, null]) assert.throws(() => checkKind(bad), (e) => usage(e) && /--kind is required: sign-receive .*refund-direct .*refund-after-back .*back-refund .*reject /.test(e.message), String(bad));
    assert.equal(autoPath('sign-receive', ID), 'edith:/after-sales/sign_auto_receive');
    assert.equal(autoPath('refund-direct', ID), 'edith:/after-sales/return/direct_refund');
    assert.equal(autoPath('refund-after-back', ID), 'edith:/after-sales/agree_auto_refund_after_logistics_back');
    assert.equal(autoPath('back-refund', ID), 'edith:/after-sales/logistic_back_refund');
    assert.equal(autoPath('reject', ID), 'edith:/after-sales/agree_auto_reject_audit');
    for (const k of ['sign-receive', 'refund-after-back', 'back-refund']) assert.deepEqual(autoBody(k, ID), { returns_id: ID }, k);
    assert.deepEqual(autoBody('refund-direct', ID, { userId: USER }), { after_sale_id: ID, user_id: USER });
    assert.deepEqual(Object.keys(autoBody('refund-direct', ID)), ['after_sale_id', 'user_id']);
    assert.equal(autoBody('refund-direct', ID).user_id, null);
    assert.deepEqual(autoBody('reject', ID, { reason: 10080, description: WORDS, updateAt: T0 }), { after_sale_id: ID, audit_result: 500, reason: 10080, audit_description: WORDS, ship_needed: -1, reject_proof_photos: [], update_at: T0 });
    assert.deepEqual(Object.keys(autoBody('reject', ID)), ['after_sale_id', 'audit_result', 'reason', 'audit_description', 'ship_needed', 'reject_proof_photos', 'update_at']);
    for (const bad of ['', 'a b', 'R1', 'R?x=1&aaaa', 'x'.repeat(33), undefined]) {
        assert.throws(() => autoPath('sign-receive', bad), usage, String(bad));
        assert.throws(() => autoBody('reject', bad), usage, String(bad));
    }
    assert.deepEqual(unverifiableOf('refund-after-back'), UNVERIFIABLE_SUBSCRIPTION);
    assert.deepEqual(unverifiableOf('back-refund'), UNVERIFIABLE_SUBSCRIPTION);
    for (const k of ['sign-receive', 'refund-direct', 'reject']) assert.deepEqual(unverifiableOf(k), [], k);
});

test('the registry: the three {returns_id} writes are exactly that — the merged refuse form, a flag, another id, a camelCase key are refused; the buyer\'s account id is the direct refund\'s second key and must look like one', () => {
    for (const [id, path] of [['aftersale.auto.sign_receive', SIGN], ['aftersale.auto.refund_after_logistics_back', AFTER_BACK], ['aftersale.auto.logistic_back_refund', BACK_REFUND]]) {
        const good = { returns_id: ID };
        assert.equal(assertWriteRequest(post(path, good), id).id, id);
        assert.equal(assertWriteRequest(post(path, JSON.stringify(good)), id).id, id);
        for (const [bad, why, re] of [
            [{ returns_id: ID, reason: 10080, description: WORDS, reject_proof_photos: [] }, 'the refuse form merged in (the gray form)', /carries reason/], [{ returns_id: ID, ignore_warning: false }, 'ignore_warning', /continue \/ bypass flag/],
            [{ returns_id: ID, ignoreWarning: true }, 'ignoreWarning', /continue \/ bypass flag/], [{ returns_id: ID, confirm_delivery: true }, 'confirm_delivery', /continue \/ bypass flag/],
            [{ returnsId: ID }, 'camelCase', /returns_id/], [{}, 'empty', /returns_id must be/], [{ returns_id: 'a b' }, 'a bad id', /returns_id must be/], [{ returns_id: 7 }, 'a number id', /returns_id must be/],
            [{ returns_id: ID, update_at: T0 }, 'a lock time', /carries update_at/], [{ after_sale_id: ID }, 'the direct refund\'s key', /after_sale_id/],
        ]) assert.throws(() => assertWriteRequest(post(path, bad), id), (e) => refused(e) && re.test(e.message), `${id}: ${why}`);
        assert.throws(() => assertWriteRequest(post(`${path}?x=1`, good), id), refused, 'a query');
        assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(good) }, id), refused, 'PUT');
        assert.throws(() => assertWriteRequest(post(path, undefined), id), refused);
        assert.throws(() => assertWriteRequest(post(path, [good]), id), refused, 'a list body');
    }
    // not each other's
    assert.throws(() => assertWriteRequest(post(SIGN, { returns_id: ID }), 'aftersale.auto.logistic_back_refund'), refused);
    assert.throws(() => assertWriteRequest(post(BACK_REFUND, { returns_id: ID }), 'aftersale.auto.sign_receive'), refused);
    // the direct refund
    const good = { after_sale_id: ID, user_id: USER };
    assert.equal(assertWriteRequest(post(DIRECT, good), 'aftersale.auto.refund_direct').id, 'aftersale.auto.refund_direct');
    for (const [bad, why, re] of [
        [{ after_sale_id: ID }, 'no user id', /user_id must be/], [{ after_sale_id: ID, user_id: null }, 'a null user id (a preview)', /user_id must be/], [{ after_sale_id: ID, user_id: '' }, 'an empty user id', /user_id must be/],
        [{ after_sale_id: ID, user_id: 'a b' }, 'a user id with a space', /user_id must be/], [{ after_sale_id: ID, user_id: 7 }, 'a number', /user_id must be/], [{ user_id: USER }, 'no id', /after_sale_id must be/],
        [{ ...good, returns_id: ID }, 'the other writes\' key', /the body carries returns_id: the page's has after_sale_id, user_id/], [{ ...good, ignore_warning: true }, 'a flag', /continue \/ bypass flag/],
        [{ ...good, amount: 12.34 }, 'an amount (the page sends none)', /the body carries amount/],
        [{ ...good, afterSaleId: ID }, 'camelCase', /afterSaleId/],
    ]) assert.throws(() => assertWriteRequest(post(DIRECT, bad), 'aftersale.auto.refund_direct'), (e) => refused(e) && re.test(e.message), why);
    assert.equal(directRefundProblem(good), null);
});

test('the registry: aftersale.auto.reject is {after_sale_id, audit_result: 500, reason, audit_description, ship_needed: -1, reject_proof_photos: [], update_at} — no ignore_warning, 10 to 100 characters, no photos, a 13-digit lock', () => {
    const good = { after_sale_id: ID, audit_result: 500, reason: 10080, audit_description: WORDS, ship_needed: -1, reject_proof_photos: [], update_at: T0 };
    assert.equal(assertWriteRequest(post(AUTO_REJECT, good), 'aftersale.auto.reject').id, 'aftersale.auto.reject');
    for (const [bad, why, re] of [
        [{ ...good, ignore_warning: false }, 'ignore_warning false (the page sends it on its first call; this tool does not)', /continue \/ bypass flag/], [{ ...good, ignore_warning: true }, 'ignore_warning true', /continue \/ bypass flag/],
        [{ ...good, reject_instruction: 'x' }, 'the warning check\'s text', /the body carries reject_instruction: the page's has/], [{ ...good, audit_result: 200 }, 'the agreement', /audit_result must be 500/], [{ ...good, ship_needed: 0 }, 'the refund form', /ship_needed must be -1/],
        [{ ...good, reason: '10080' }, 'a text reason', /reason must be/], [{ ...good, reason: 0 }, 'reason 0', /reason must be/], [{ ...good, reason: null }, 'a null reason (a preview)', /reason must be/],
        [{ ...good, audit_description: '太短了' }, 'under 10 characters', /at least 10/], [{ ...good, audit_description: '字'.repeat(101) }, 'over 100', /at most 100/], [{ ...good, audit_description: null }, 'a null text', /audit_description must be a text/],
        [{ ...good, reject_proof_photos: [{ url: 'x' }] }, 'a photo', /reject_proof_photos must be \[\]/], [{ ...good, reject_proof_photos: null }, 'no photo list', /reject_proof_photos must be/],
        [{ ...good, update_at: Math.floor(T0 / 1000) }, 'a lock in seconds', /update_at must be/], [{ ...good, update_at: null }, 'no lock', /update_at must be/], [{ ...good, update_at: `${T0}` }, 'a text lock', /update_at must be/],
        [{ ...good, after_sale_id: 'a b' }, 'a bad id', /after_sale_id must be/], [{ ...good, returns_id: ID }, 'the other writes\' key', /returns_id/],
    ]) assert.throws(() => assertWriteRequest(post(AUTO_REJECT, bad), 'aftersale.auto.reject'), (e) => refused(e) && re.test(e.message), why);
    assert.equal(assertWriteRequest(post(AUTO_REJECT, { ...good, audit_description: '字'.repeat(100) }), 'aftersale.auto.reject').id, 'aftersale.auto.reject');
    assert.equal(assertWriteRequest(post(AUTO_REJECT, { ...good, audit_description: '字'.repeat(10) }), 'aftersale.auto.reject').id, 'aftersale.auto.reject');
    assert.throws(() => assertWriteRequest(post(AUTO_REJECT, { ...good, audit_description: ` ${'字'.repeat(9)} ` }), 'aftersale.auto.reject'), refused, '10 characters with the trim');
    for (const ms of [1e12, 1e14 - 1]) assert.equal(assertWriteRequest(post(AUTO_REJECT, { ...good, update_at: ms }), 'aftersale.auto.reject').id, 'aftersale.auto.reject');
    for (const ms of [1e12 - 1, 1e14, T0 + 0.5]) assert.throws(() => assertWriteRequest(post(AUTO_REJECT, { ...good, update_at: ms }), 'aftersale.auto.reject'), refused, String(ms));
    assert.equal(autoRejectProblem(good), null);
    // the entries: money for the four, buyer-contact for the refusal; none undone; each read back by `aftersale`; none is a registered read; all signed as the after-sales app
    for (const [id, risk] of [['aftersale.auto.sign_receive', RISK.MONEY], ['aftersale.auto.refund_direct', RISK.MONEY], ['aftersale.auto.refund_after_logistics_back', RISK.MONEY],
        ['aftersale.auto.logistic_back_refund', RISK.MONEY], ['aftersale.auto.reject', RISK.BUYER_CONTACT]]) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method], [risk, null, 'aftersale', null, 'POST'], id);
        assert.equal(isReadRequest('POST', e.path.replace('*', 'x'), '{}'), false, id);
        assert.match(e.note, /没有撤销|所以没有撤销/, id);
        assert.ok(e.evidence.length > 150, id);
        assert.equal(profileForPath(e.path).appId, 'fulfillmentaftersaleark', id);
    }
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.auto.sign_receive', 'aftersale.auto.refund_direct', 'aftersale.auto.refund_after_logistics_back', 'aftersale.auto.logistic_back_refund', 'aftersale.auto.reject']);
});

test('the registry: each automatic write\'s path is exactly its own — the same method and the entry\'s own good body at a changed last segment, an extra segment, a trailing slash or another prefix are refused', () => {
    const own = [
        ['aftersale.auto.sign_receive', SIGN, { returns_id: ID }],
        ['aftersale.auto.refund_direct', DIRECT, { after_sale_id: ID, user_id: USER }],
        ['aftersale.auto.refund_after_logistics_back', AFTER_BACK, { returns_id: ID }],
        ['aftersale.auto.logistic_back_refund', BACK_REFUND, { returns_id: ID }],
        ['aftersale.auto.reject', AUTO_REJECT, { after_sale_id: ID, audit_result: 500, reason: 10080, audit_description: WORDS, ship_needed: -1, reject_proof_photos: [], update_at: T0 }],
    ];
    for (const [id, path, good] of own) {
        assert.equal(assertWriteRequest(post(path, good), id).id, id, `${id}: its own path takes its own good body`);
        const variants = [path.replace(/[^/]+$/, 'x_other'), `${path}/x_other`, `${path}/`, path.replace(/^\/api\/edith\//, '/api/x_other/')];
        for (const p of variants) assert.throws(() => assertWriteRequest(post(p, good), id), refused, `${id}: ${p}`);
    }
});

test('judgeAuto: the server\'s button for the order\'s type and status; the refund amount the page would promise; the freight window only where the page diverts; the gray form; and what is already so', () => {
    // sign-receive
    const s = judgeAuto({ state: stateOf(order({ status: 3, actions: SIGN_BUTTONS })), kind: 'sign-receive' });
    assert.deepEqual([s.conflict, s.action.code, s.requested], [undefined, 'RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE', { returnsId: ID, status: 3, signAutoReceiveSet: true }]);
    assert.equal(judgeAuto({ state: stateOf(order({ status: 3, actions: undefined, sign_auto_receive_type: 1 })), kind: 'sign-receive' }).atDesired, true, 'the list row already says it is set');
    assert.equal(judgeAuto({ state: stateOf(order({ status: 3, actions: undefined, sign_auto_receive_type: 2 })), kind: 'sign-receive' }).atDesired, true);
    assert.match(judgeAuto({ state: stateOf(order({ status: 3, actions: undefined })), kind: 'sign-receive' }).conflict, /sent no action buttons/);
    assert.throws(() => judgeAuto({ state: stateOf(order({ status: 1, actions: SIGN_BUTTONS })), kind: 'sign-receive' }), (e) => mismatch(e) && /status 1.*status 3/.test(e.message));
    assert.throws(() => judgeAuto({ state: stateOf(order({ status: 3, return_type: 2, actions: SIGN_BUTTONS })), kind: 'sign-receive' }), mismatch);
    // refund-direct
    const d = judgeAuto({ state: stateOf(order()), kind: 'refund-direct' });
    assert.deepEqual([d.conflict, d.action.code, d.amount, d.requested], [undefined, 'RETURN_WAIT_AUDIT_REFUND', { value: 12.34, source: 'expected_refund_amount' }, { returnsId: ID, status: 4, refunded: true, refundFeeCents: 1234 }]);
    for (const [status, code, extra] of [[2, 'RETURN_WAIT_EXPRESS_REFUND', {}], [14, 'RETURN_PLATFORM_INVOLVED_DIRECT_REFUND', {}], [9001, 'RETURN_MERCHANT_RECEIVE_REJECTED_REFUND', {}]]) {
        const j = judgeAuto({ state: stateOf(order({ status, actions: [act(code)], ...extra })), kind: 'refund-direct' });
        assert.equal(j.action.code, code, code);
    }
    // the platform intervention carries the page's warning; the status-1 button is off its row at status 14
    const involved = judgeAuto({ state: stateOf(order({ status: 14, actions: [act('RETURN_PLATFORM_INVOLVED_DIRECT_REFUND')] })), kind: 'refund-direct' });
    assert.match(involved.warnings.join(' '), /platform intervention/);
    assert.throws(() => judgeAuto({ state: stateOf(order({ status: 14, actions: DIRECT_BUTTONS })), kind: 'refund-direct' }), (e) => mismatch(e) && /status 14/.test(e.message));
    assert.throws(() => judgeAuto({ state: stateOf(order({ return_type: 4 })), kind: 'refund-direct' }), (e) => mismatch(e) && /退款（已发货仅退款）/.test(e.message));
    // the buyer's account id and the amount are needed before the send
    assert.throws(() => judgeAuto({ state: stateOf(order({ user_id: undefined })), kind: 'refund-direct' }), (e) => mismatch(e) && /no user_id/.test(e.message));
    assert.match(judgeAuto({ state: stateOf(order({ expected_refund_amount: 0, applied_amount: 0 })), kind: 'refund-direct' }).conflict, /would show is 0\.00 元.*nothing to refund/);
    // one 分 is an amount; under half a 分 is nothing
    const cent = judgeAuto({ state: stateOf(order({ expected_refund_amount: 0.01, applied_amount: 0.01 })), kind: 'refund-direct' });
    assert.deepEqual([cent.conflict, cent.requested.refundFeeCents], [undefined, 1]);
    assert.match(judgeAuto({ state: stateOf(order({ expected_refund_amount: 0.004, applied_amount: 0.004 })), kind: 'refund-direct' }).conflict, /would show is 0\.00 元/);
    assert.throws(() => judgeAuto({ state: stateOf(order({ expected_refund_amount: undefined, applied_amount: undefined })), kind: 'refund-direct' }), mismatch);
    assert.equal(judgeAuto({ state: stateOf(order({ expected_refund_amount: 0, applied_amount: 20 })), kind: 'refund-direct' }).amount.value, 20, 'a zero expected amount falls back to the applied one, as the page\'s || does');
    // the window: only RETURN_MERCHANT_RECEIVE_REJECTED_REFUND is diverted by the page
    const window = { new_reimbursement_window: true, promise_ship_fee: true };
    assert.match(judgeAuto({ state: stateOf(order({ status: 9001, actions: [act('RETURN_MERCHANT_RECEIVE_REJECTED_REFUND')], ...window })), kind: 'refund-direct' }).conflict, /freight-reimbursement window/);
    assert.equal(judgeAuto({ state: stateOf(order({ ...window })), kind: 'refund-direct' }).conflict, undefined, 'the other three codes are not diverted');
    // already refunded: completed, refunded, the fee the page would promise
    const done = order({ status: 4, refunded: true, refund_status: 2, refund_fee: 12.34, actions: undefined });
    assert.deepEqual(judgeAuto({ state: stateOf(done), kind: 'refund-direct' }), { atDesired: true, kind: 'refund-direct', amount: { value: 12.34, source: 'expected_refund_amount' }, feeCents: 1234 });
    assert.match(judgeAuto({ state: stateOf({ ...done, refund_fee: 10 }), kind: 'refund-direct' }).conflict, /sent no action buttons/, 'another fee is not claimed');
    // refund-after-back needs the gray switch: asked for first, then read
    const ab = stateOf(order({ return_type: 4, actions: AFTER_BACK_BUTTONS }));
    assert.deepEqual(judgeAuto({ state: ab, kind: 'refund-after-back' }), { needGray: true, kind: 'refund-after-back' });
    const off = judgeAuto({ state: ab, kind: 'refund-after-back', gray: 0 });
    assert.deepEqual([off.conflict, off.action.code, off.requested], [undefined, 'REFUND_ONLY_AGREE_AUTO_REFUND_AFTER_LOGISTICS_BACK_OPERATION', { returnsId: ID }]);
    assert.match(judgeAuto({ state: ab, kind: 'refund-after-back', gray: 1 }).conflict, new RegExp(`gray switch ${NEGOTIATE_GRAY_KEY} is on.*refuse form.*not build`));
    assert.throws(() => judgeAuto({ state: ab, kind: 'refund-after-back', gray: null }), (e) => mismatch(e) && /is not named by the platform's answer/.test(e.message));
    // the gray switch is asked only once the button is there
    assert.match(judgeAuto({ state: stateOf(order({ return_type: 4, actions: undefined })), kind: 'refund-after-back' }).conflict, /sent no action buttons/);
    // back-refund
    const br = judgeAuto({ state: stateOf(order({ return_type: 3, actions: BACK_BUTTONS })), kind: 'back-refund' });
    assert.deepEqual([br.conflict, br.action.code, br.requested], [undefined, 'REFUND_ONLY_LOGISTIC_BACK_REFUND_OPERATION', { returnsId: ID }]);
    assert.throws(() => judgeAuto({ state: stateOf(order({ return_type: 1, actions: BACK_BUTTONS })), kind: 'back-refund' }), mismatch);
    assert.match(judgeAuto({ state: stateOf(order({ return_type: 4, actions: [act('REFUND_ONLY_LOGISTIC_BACK_REFUND_OPERATION', '拦拒自动退', true, { hint: '物流已签收' })] })), kind: 'back-refund' }).conflict, /disabled \(blocked\): 物流已签收/);
    assert.throws(() => judgeAuto({ state: stateOf(order()), kind: 'reject' }), /judgeAutoReject/);
});

test('judgeAutoReject / judgeAutoRejectReason: the refuse dialog\'s own button, an order the list page\'s text names, the reason that lists the operation enabled and needs no photos', () => {
    // before the reasons
    const j = judgeAutoReject({ state: stateOf(order({ actions: REJECT_BUTTONS })) });
    assert.deepEqual([j.conflict, j.action.code, j.alternatives], [undefined, 'RETURN_WAIT_AUDIT_REJECT', []]);
    assert.equal(judgeAutoReject({ state: stateOf(order({ status: 3, actions: [act('RETURN_WAIT_RECEIVE_REJECT')] })) }).action.code, 'RETURN_WAIT_RECEIVE_REJECT');
    // the button of the stage the order is in: the other stage's button is not the dialog's, and the confirm text is the chosen one's
    const both = judgeAutoReject({ state: stateOf(order({ actions: [act('RETURN_WAIT_RECEIVE_REJECT', '拒绝', false, { before_action_text: 'RECEIVE TEXT' }), act('RETURN_WAIT_AUDIT_REJECT', '拒绝', false, { before_action_text: 'AUDIT TEXT' }), act('REFUND_ONLY_OPERATION_REJECT', '拒绝')] })) });
    assert.deepEqual([both.action.code, both.confirm.message, both.alternatives], ['RETURN_WAIT_AUDIT_REJECT', 'AUDIT TEXT', ['REFUND_ONLY_OPERATION_REJECT']]);
    assert.match(judgeAutoReject({ state: stateOf(order({ status: 3, actions: [act('RETURN_WAIT_AUDIT_REJECT')] })) }).conflict, /drawn for the audit stage and the order is in 待商家收货 \(status 3\): they disagree/);
    assert.equal(judgeAutoReject({ state: stateOf(order({ actions: undefined, agree_auto_reject_audit: true })) }).atDesired, true, 'the list row already says it');
    assert.match(judgeAutoReject({ state: stateOf(order({ status: 4, actions: undefined })) }).conflict, /sent no action buttons.*「拒绝」/);
    assert.match(judgeAutoReject({ state: stateOf(order({ actions: [act('RETURN_WAIT_AUDIT_REJECT', '拒绝', true, { hint: '买家处理中' })] })) }).conflict, /disabled \(blocked\): 买家处理中/);
    assert.match(judgeAutoReject({ state: stateOf(order({ actions: [act('CANCEL_ORDER_AUDIT_REJECT_FILL_EXPRESS', '拒绝')] })) }).conflict, /does not offer 「拒绝」/);
    assert.throws(() => judgeAutoReject({ state: stateOf(order({ return_type: 2, actions: [act('EXCHANGE_AUDIT_REJECT')] })) }), (e) => mismatch(e) && /exchange.*excludes type 2/.test(e.message));
    assert.throws(() => judgeAutoReject({ state: stateOf(order({ status: 14, actions: REJECT_BUTTONS })) }), (e) => mismatch(e) && /status 14/.test(e.message));
    assert.throws(() => judgeAutoReject({ state: stateOf(order({ actions: REJECT_BUTTONS, update_at: undefined })) }), (e) => mismatch(e) && /no update_at/.test(e.message));
    // the reason
    const reasons = rejectReasonsOf({ rems_reject_reason_list: REASONS }).reasons;
    assert.equal(judgeAutoRejectReason({ reasons, reasonId: 10080 }).reason.rejectReasonId, 10080);
    assert.match(judgeAutoRejectReason({ reasons, reasonId: 99 }).conflict, /reason 99 is not one the platform offers for this order \(10080 商品无质量问题; /);
    assert.match(judgeAutoRejectReason({ reasons, reasonId: 10110 }).conflict, /该原因要凭证图片.*needs proof photos/);
    assert.match(judgeAutoRejectReason({ reasons, reasonId: 10120 }).conflict, /does not offer 「开启自动拒绝」 \(AGREE_AUTO_REJECT\) for reason 10120.*its linked operations are TRACING_OPERATION_ENTER_CHAT/);
    assert.match(judgeAutoRejectReason({ reasons, reasonId: 10130 }).conflict, /「AGREE_AUTO_REJECT」 \(AGREE_AUTO_REJECT\) of reason 10130 disabled|of reason 10130 disabled \(blocked\)/);
    assert.throws(() => judgeAutoRejectReason({ reasons, reasonId: 10140 }), (e) => mismatch(e) && /operation AGREE_AUTO_REJECT has no boolean blocked flag/.test(e.message));
    assert.throws(() => judgeAutoRejectReason({ reasons, reasonId: 10150 }), (e) => mismatch(e) && /does not say whether it needs proof photos/.test(e.message));
    assert.match(judgeAutoRejectReason({ reasons, reasonId: 10160 }).conflict, /its linked operations are none/);
    // what is asked and what is read back
    const before = stateOf(order());
    assert.deepEqual(requestedReject(before), { returnsId: ID, status: 1, agreeAutoRejectAudit: true });
    assert.deepEqual(observedAfter(stateOf(order({ agree_auto_reject_audit: true })), { kind: 'reject' }), { returnsId: ID, status: 1, agreeAutoRejectAudit: true });
    assert.deepEqual(observedAfter(stateOf(order()), { kind: 'reject' }), { returnsId: ID, status: 1 }, 'a flag the row does not state is not off');
    assert.deepEqual(observedAfter(stateOf(order({ sign_auto_receive_type: 2 })), { kind: 'sign-receive' }), { returnsId: ID, status: 1, signAutoReceiveSet: true });
    assert.deepEqual(observedAfter(stateOf(order({ status: 4, refunded: true, refund_fee: 12.34 })), { kind: 'refund-direct' }), { returnsId: ID, status: 4, refunded: true, refundFeeCents: 1234 });
    assert.deepEqual(observedAfter(stateOf(order()), { kind: 'back-refund' }), { returnsId: ID });
    assert.deepEqual(sideEffectsOf(before, stateOf(order({ applied_amount: 99, return_type: 4, refunded: true })), 'reject'), ['applied_amount', 'return_type', 'refunded']);
    assert.deepEqual(sideEffectsOf(before, stateOf(order({ refunded: true })), 'sign-receive'), [], 'the refund is what the subscription is for');
    assert.equal(AUTO_KINDS.reject.codes.length, 6);
});

// ════════ the command ════════

test('preview: the exact request of each kind, nothing read, nothing sent; the reject form shows its words and null for the lock read at --execute; the direct refund shows null for the buyer\'s account id (read at --execute)', async () => {
    for (const [opts, path, body, id, risk] of [
        [{ kind: 'sign-receive' }, SIGN, { returns_id: ID }, 'aftersale.auto.sign_receive', 'money'],
        [{ kind: 'refund-direct' }, DIRECT, { after_sale_id: ID, user_id: null }, 'aftersale.auto.refund_direct', 'money'],
        [{ kind: 'refund-after-back' }, AFTER_BACK, { returns_id: ID }, 'aftersale.auto.refund_after_logistics_back', 'money'],
        [{ kind: 'back-refund' }, BACK_REFUND, { returns_id: ID }, 'aftersale.auto.logistic_back_refund', 'money'],
        [REJECT, AUTO_REJECT, { after_sale_id: ID, audit_result: 500, reason: 10080, audit_description: WORDS, ship_needed: -1, reject_proof_photos: [], update_at: null }, 'aftersale.auto.reject', 'buyer-contact'],
    ]) {
        const x = await run(opts, {});
        assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall, x.r.write.id, x.r.write.risk, x.r.write.undo, x.out.exitCode], [0, false, 'PREVIEW_ONLY', id, risk, null, 0], opts.kind);
        assert.deepEqual(x.it.request, { method: 'POST', url: `https://ark.xiaohongshu.com${path}`, headers: { 'Content-Type': 'application/json;charset=UTF-8' }, body }, opts.kind);
        assert.equal('undo' in x.it, false);
        assert.match(x.r.note, /nothing was read or sent/, opts.kind);
        assert.match(x.r.moves, /MONEY|reaches the buyer/, opts.kind);
    }
});

test('execute sign-receive: list, detail, ONE POST {returns_id}, then the detail AND the list row again (the flag is only on the row) → VERIFIED_SUCCESS; no undo (the page has no switch)', async () => {
    const { r, it, h, st, out } = await run({ kind: 'sign-receive', execute: true }, { ord: order({ status: 3, actions: SIGN_BUTTONS }) });
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, `POST sign_auto_receive`, DETAIL, 'GET returns/v3']);
    assert.equal(h.seen[2].rawBody, JSON.stringify({ returns_id: ID }));
    assert.equal('bill-type' in h.seen[2].headers, false);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'status', 'signAutoReceiveSet']);
    assert.deepEqual(it.readBack.info.signAutoReceiveType, { before: 0, after: 1 });
    assert.equal('undo' in it, false);
    assert.equal(h.notes.some((n) => /\[WRITE\] MONEY — nothing here is undone by this tool/.test(n)), true);
    // already set (the row says so): NO_CHANGE_NEEDED, nothing sent
    const done = await run({ kind: 'sign-receive', execute: true }, { ord: order({ status: 3, actions: undefined, sign_auto_receive_type: 1 }) });
    assert.deepEqual([done.it.outcome, done.st.writes.length, done.h.seen.length], ['NO_CHANGE_NEEDED', 0, 2]);
    assert.equal(done.h.notes.some((n) => /\[CONFIRM\]/.test(n)), false, 'nothing is about to go');
    // ok and nothing → ACCEPTED_UNVERIFIED, the reads repeated, never re-sent
    const none = await run({ kind: 'sign-receive', execute: true }, { ord: order({ status: 3, actions: SIGN_BUTTONS }), effect: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.h.sleeps], ['ACCEPTED_UNVERIFIED', 1, [2000, 2000, 2000]]);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'signAutoReceiveSet', requested: true, observed: false }]);
    // the platform completes and refunds at once: the flag is not set and the order moved — said, not claimed
    const now = await run({ kind: 'sign-receive', execute: true }, { ord: order({ status: 3, actions: SIGN_BUTTONS }), effect: 'refund-now' });
    assert.equal(now.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(now.it.readBack.mismatched.map((m) => m.field), ['status', 'signAutoReceiveSet']);
    assert.equal(now.it.readBack.sideEffects, undefined, 'a refund is what a subscription is for');
});

test('execute refund-direct: the buyer\'s account id goes in the body and nowhere else; ONE POST {after_sale_id, user_id}; completed, refunded, the fee the page promised → VERIFIED_SUCCESS', async () => {
    const { r, it, h, st, out } = await run({ kind: 'refund-direct', execute: true }, {});
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, 'POST return/direct_refund', DETAIL]);
    assert.equal(h.seen[2].rawBody, JSON.stringify({ after_sale_id: ID, user_id: USER }), 'the id of the buyer, from the detail, in the bytes');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'status', 'refunded', 'refundFeeCents']);
    assert.deepEqual(it.state.refund, { shown: 12.34, refundFeeCents: 1234, units: '元 (shown) / 分 (refundFeeCents)' });
    assert.equal(it.readBack.info.refund.feeMatchesShown, true);
    assert.equal(it.request.body.user_id, '(withheld: the buyer\'s account id)');
    assert.equal(h.notes.filter((n) => /^\[CONFIRM\] R9000000000000001: 直接退款 — refunds 12\.34 元 \(expected_refund_amount\)$/.test(n)).length, 1);
    for (const where of [JSON.stringify(r), JSON.stringify(h.notes)]) assert.equal(where.includes(USER), false);
    // a different amount is not claimed
    const nothing = await run({ kind: 'refund-direct', execute: true }, { effect: 'none' });
    assert.deepEqual([nothing.it.outcome, nothing.it.state.refund.refundFeeCents], ['ACCEPTED_UNVERIFIED', 0], 'a refund fee of 0 is read as 0');
    const other = await run({ kind: 'refund-direct', execute: true }, { effect: 'other-fee' });
    assert.equal(other.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(other.it.readBack.mismatched, [{ field: 'refundFeeCents', requested: 1234, observed: 1334 }]);
    // already refunded: nothing is sent
    const done = await run({ kind: 'refund-direct', execute: true }, { ord: order({ status: 4, refunded: true, refund_status: 2, refund_fee: 12.34, actions: undefined }) });
    assert.deepEqual([done.it.outcome, done.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    assert.equal(done.h.notes.some((n) => /\[CONFIRM\]/.test(n)), false, 'nothing is about to go');
});

test('execute refund-after-back / back-refund: no field to read → the row is ACCEPTED_UNVERIFIED with the subscription listed as not verifiable and the buttons before and after; the gray form is STATE_CONFLICT', async () => {
    const a = await run({ kind: 'refund-after-back', execute: true }, { ord: order({ return_type: 4, actions: AFTER_BACK_BUTTONS }), gray: 0 });
    assert.deepEqual(seq(a.h), ['GET returns/v3', DETAIL, 'POST gray/config/get_by_scene_keys', 'POST agree_auto_refund_after_logistics_back', DETAIL]);
    assert.deepEqual(a.st.grayBody, { scene_keys: [NEGOTIATE_GRAY_KEY] });
    assert.equal(a.st.writes[0].rawBody, JSON.stringify({ returns_id: ID }));
    assert.equal(a.h.notes.some((n) => /^\[WRITE\] MONEY — nothing here is undone by this tool: the after-sales list and the order's detail read, the gray switch read, ONE POST/.test(n)), true);
    assert.equal(a.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(a.out.exitCode, 1);
    assert.deepEqual(a.it.readBack.cannotVerify, UNVERIFIABLE_SUBSCRIPTION);
    assert.deepEqual(a.it.readBack.matched, ['returnsId']);
    assert.match(a.it.detail, /sent but not verifiable: subscription/);
    assert.deepEqual(a.it.readBack.info.actions, { before: ['REFUND_ONLY_AGREE_AUTO_REFUND_AFTER_LOGISTICS_BACK_OPERATION', 'REFUND_ONLY_OPERATION_REFUND'], after: ['REFUND_ONLY_OPERATION_REFUND'] });
    assert.equal(a.h.sleeps.length, 0, 'there is nothing the read could still wait for');
    assert.match(a.it.recheck, /^xhs aftersale --id R9000000000000001/);
    const b = await run({ kind: 'back-refund', execute: true }, { ord: order({ return_type: 3, actions: BACK_BUTTONS }) });
    assert.deepEqual(seq(b.h), ['GET returns/v3', DETAIL, 'POST logistic_back_refund', DETAIL]);
    assert.equal(b.st.writes[0].rawBody, JSON.stringify({ returns_id: ID }));
    assert.deepEqual([b.it.outcome, b.it.readBack.cannotVerify.length], ['ACCEPTED_UNVERIFIED', 1]);
    // the gray switch is on: the page merges the refuse form in; that form is not built
    const gray = await run({ kind: 'refund-after-back', execute: true }, { ord: order({ return_type: 4, actions: AFTER_BACK_BUTTONS }), gray: 1 });
    assert.deepEqual([gray.it.outcome, gray.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(gray.it.detail, /^nothing was sent: the gray switch after_sale_ark_negotiate is on/);
    // the switch is not named: FAILED, not sent (nothing is guessed off)
    const unnamed = await run({ kind: 'refund-after-back', execute: true }, { ord: order({ return_type: 4, actions: AFTER_BACK_BUTTONS }), gray: 'unnamed' });
    assert.deepEqual([unnamed.it.outcome, unnamed.it.notSent, unnamed.st.writes.length], ['FAILED', true, 0]);
    assert.match(unnamed.it.detail, /is not named by the platform's answer/);
    // no button: the gray switch is not even asked
    const none = await run({ kind: 'refund-after-back', execute: true }, { ord: order({ status: 4, return_type: 4, actions: undefined }) });
    assert.deepEqual(seq(none.h), ['GET returns/v3', DETAIL]);
    assert.equal(none.st.grayReads, 0);
});

test('execute reject: the reasons of the order are read, the chosen one must list AGREE_AUTO_REJECT enabled and need no photos; ONE POST with the order\'s own update time; the list row\'s flag read back → VERIFIED_SUCCESS', async () => {
    const { r, it, h, st, out } = await run({ ...REJECT, execute: true }, { ord: order({ actions: REJECT_BUTTONS }) });
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, `GET reject-reasons/${ID}/v2`, 'POST agree_auto_reject_audit', DETAIL, 'GET returns/v3']);
    assert.deepEqual(st.reasonQuery, { returns_id: ID, reject_reason_type: '1' });
    assert.equal(h.seen[3].rawBody, JSON.stringify({ after_sale_id: ID, audit_result: 500, reason: 10080, audit_description: WORDS, ship_needed: -1, reject_proof_photos: [], update_at: T0 + 1000 }),
        'the order\'s own update time, in the page\'s key order, with no ignore_warning');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'status', 'agreeAutoRejectAudit']);
    assert.deepEqual(it.readBack.info.agreeAutoRejectAudit, { before: null, after: true });
    assert.equal('undo' in it, false);
    // a receipt-stage order asks the reasons of type 2
    const recv = await run({ ...REJECT, execute: true }, { ord: order({ status: 3, actions: [act('RETURN_WAIT_RECEIVE_REJECT')] }) });
    assert.deepEqual(recv.st.reasonQuery, { returns_id: ID, reject_reason_type: '2' });
    assert.equal(recv.it.outcome, 'VERIFIED_SUCCESS');
    // already set: nothing is asked or sent beyond the order
    const done = await run({ ...REJECT, execute: true }, { ord: order({ actions: undefined, agree_auto_reject_audit: true }) });
    assert.deepEqual([done.it.outcome, done.st.writes.length, done.st.reasonReads], ['NO_CHANGE_NEEDED', 0, 0]);
    // the reasons the platform does not offer for this order
    for (const [reason, re, why] of [
        ['99', /reason 99 is not one the platform offers/, 'unknown'], ['10110', /needs proof photos/, 'photos'], ['10120', /does not offer 「开启自动拒绝」/, 'no operation'], ['10130', /disabled \(blocked\)/, 'blocked'],
        ['10160', /linked operations are none/, 'no linked list'],
    ]) {
        const x = await run({ ...REJECT, reason, execute: true }, { ord: order({ actions: REJECT_BUTTONS }) });
        assert.deepEqual([x.it.outcome, x.st.writes.length], ['STATE_CONFLICT', 0], why);
        assert.match(x.it.detail, re, why);
    }
    for (const [reason, re] of [['10140', /no boolean blocked flag/], ['10150', /does not say whether it needs proof photos/]]) {
        const x = await run({ ...REJECT, reason, execute: true }, { ord: order({ actions: REJECT_BUTTONS }) });
        assert.deepEqual([x.it.outcome, x.it.notSent, x.st.writes.length], ['FAILED', true, 0]);
        assert.match(x.it.detail, re);
    }
    // ok and nothing → ACCEPTED_UNVERIFIED; refused at once → the refusal is a different thing and is said
    const none = await run({ ...REJECT, execute: true }, { ord: order({ actions: REJECT_BUTTONS }), effect: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.deepEqual(none.it.readBack.unverified, ['agreeAutoRejectAudit'], 'the row does not state the flag: not found, not off');
    const refusedNow = await run({ ...REJECT, execute: true }, { ord: order({ actions: REJECT_BUTTONS }), effect: 'refused-now' });
    assert.equal(refusedNow.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(refusedNow.it.readBack.mismatched, [{ field: 'status', requested: 1, observed: 9 }]);
});

test('nothing is sent unless the platform offers the button and the page\'s table has it for this order: no buttons, another kind\'s, blocked, a list and a detail that disagree, an unknown id → STATE_CONFLICT, no write', async () => {
    const cases = [
        [{ kind: 'sign-receive' }, { ord: order({ status: 4, actions: undefined }) }, /sent no action buttons/, 'finished'],
        [{ kind: 'sign-receive' }, { ord: order({ status: 3, actions: [act('RETURN_WAIT_RECEIVE_REJECT', '拒绝')] }) }, /does not offer 「物流签收自动退」.*RETURN_WAIT_RECEIVE_REJECT \(enabled\) → xhs aftersale-reject/, 'no such button'],
        [{ kind: 'sign-receive' }, { ord: order({ status: 3, actions: [act('RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE', '物流签收自动退', true, { hint: '物流未发出' })] }) }, /disabled \(blocked\): 物流未发出/, 'blocked'],
        [{ kind: 'refund-direct' }, { ord: order({ actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN', '同意退货')] }) }, /does not offer 「直接退款」.*→ xhs aftersale-agree --kind return/, 'the return button is the agree command\'s'],
        [{ kind: 'refund-direct' }, { ord: order({ new_reimbursement_window: true, promise_ship_fee: true, status: 9001, actions: [act('RETURN_MERCHANT_RECEIVE_REJECTED_REFUND')] }) }, /freight-reimbursement window open/, 'reimbursement'],
        [{ kind: 'refund-direct' }, { ord: order({ expected_refund_amount: 0, applied_amount: 0 }) }, /nothing to refund/, 'nothing to refund'],
        [{ kind: 'back-refund' }, { ord: order({ return_type: 4, actions: AFTER_BACK_BUTTONS }) }, /does not offer 「拦拒自动退」/, 'the other subscription'],
        [{ kind: 'sign-receive' }, { listRows: [] }, /the after-sales list has no order R9000000000000001/, 'unknown id'],
        [{ kind: 'sign-receive' }, { listRows: [{ ...rowOf(order({ status: 3, actions: SIGN_BUTTONS })), status: 1 }], ord: order({ status: 3, actions: SIGN_BUTTONS }) }, /list row and the detail disagree on status/, 'disagree on status'],
        [{ kind: 'refund-direct' }, { listRows: [{ ...rowOf(order()), applied_amount: 99 }] }, /disagree on applied_amount/, 'disagree on the amount'],
        [REJECT, { ord: order({ actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN')] }) }, /does not offer 「拒绝」/, 'reject with no refuse button'],
    ];
    for (const [opts, cfg, re, why] of cases) {
        const { it, st, h, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        assert.equal(h.seen.every((s) => s.method === 'GET' || s.pathname === GRAY), true, why);
        assert.equal(h.notes.some((n) => /\[CONFIRM\]/.test(n)), false, `${why}: nothing is about to go, so no confirm line`);
    }
    const unknown = await run({ kind: 'sign-receive', execute: true }, { listRows: [] });
    assert.deepEqual(seq(unknown.h), ['GET returns/v3'], 'the detail of an unknown id is a server error: it is not asked');
    // the reasons are asked only for an order that may be refused
    const noButton = await run({ ...REJECT, execute: true }, { ord: order({ actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN')] }) });
    assert.deepEqual([seq(noButton.h), noButton.st.reasonReads], [['GET returns/v3', DETAIL], 0]);
});

test('what cannot be read is refused before sending (FAILED, not sent), never guessed: a button with no blocked flag, a lock time in seconds, no account id, an amount not stated, a status-1 button on a status-14 order', async () => {
    const cases = [
        [{ kind: 'sign-receive' }, order({ status: 3, actions: [{ code: 'RETURN_WAIT_RECEIVE_OPERATION_SIGN_AUTO_RECEIVE', text: '物流签收自动退' }] }), /no boolean blocked flag/],
        [{ kind: 'sign-receive' }, order({ status: 3, actions: SIGN_BUTTONS, update_at: Math.floor(T0 / 1000) }), /not epoch milliseconds/],
        [{ kind: 'sign-receive' }, order({ status: 1, actions: SIGN_BUTTONS }), /status 1.*status 3/],
        [{ kind: 'refund-direct' }, order({ user_id: undefined }), /no user_id/],
        [{ kind: 'refund-direct' }, order({ applied_amount: undefined, expected_refund_amount: undefined }), /refund amount the page would show/],
        [{ kind: 'refund-direct' }, order({ status: 14 }), /status 14/],
        [REJECT, order({ actions: REJECT_BUTTONS, update_at: undefined }), /no update_at/],
        [REJECT, order({ return_type: 2, actions: [act('EXCHANGE_AUDIT_REJECT')] }), /excludes type 2/],
        [REJECT, order({ status: 12, actions: REJECT_BUTTONS }), /status 12/],
    ];
    for (const [opts, ord, re] of cases) {
        const p = platform({ ord });
        const h = harness(p.handler);
        const out = await cmd.run({ id: ID, ...opts, execute: true }, h.ctx);
        const it = out.result.items[0];
        assert.deepEqual([it.outcome, it.notSent, p.st.writes.length, out.exitCode], ['FAILED', true, 0, 1], JSON.stringify(opts));
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
});

test('the platform\'s no: a code at the top is FAILED with its words and ONE request; a second confirmation (reject_dialog) is shown and never pressed; a failure row is read back all the same', async () => {
    const no = await run({ kind: 'refund-direct', execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.it.outcome, no.out.exitCode, no.st.writes.length, seq(no.h).length], ['FAILED', 1, 1, 3]);
    assert.match(no.it.detail, /the platform said no: 无权限/);
    assert.equal('undo' in no.it, false);
    const prompt = await run({ kind: 'refund-direct', execute: true }, { answer: { code: 402, success: false, msg: '请确认' } });
    assert.match(prompt.it.detail, /code 402: the page's 发货确认/);
    assert.equal(prompt.st.writes.length, 1);
    const dialog = await run({ ...REJECT, execute: true }, { ord: order({ actions: REJECT_BUTTONS }), effect: 'none', data: { reject_dialog: { title: '二次确认', content: '请确认', operations: [{ code: 'AGREE_AUTO_REJECT', text: '开启自动拒绝' }, { code: 'REFUSE_WITH_CONTINUE_SUBMIT', text: '继续提交' }] } } });
    assert.equal(dialog.it.outcome, 'FAILED');
    assert.match(dialog.it.detail, /second confirmation \(reject_dialog: 二次确认 — 请确认\); this tool never presses 继续/);
    assert.equal(dialog.st.writes.length, 1, 'never re-sent');
    const failRow = await run({ kind: 'refund-direct', execute: true }, { effect: 'none', data: { success: false, message: '不能退款' } });
    assert.equal(failRow.it.outcome, 'FAILED');
    assert.match(failRow.it.detail, /refused the object: 不能退款; the read-back shows the requested state was not reached/);
    const seen = await run({ kind: 'refund-direct', execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(seen.it.outcome, 'OBSERVED_DESIRED_STATE');
});

test('a detail that lags the write is read again with a wait; the POST is sent once; a field that moved unasked (the buyer\'s application amount) is CHANGED_WITH_SIDE_EFFECT; the read-back failing is ACCEPTED_UNVERIFIED', async () => {
    const lag = await run({ kind: 'refund-direct', execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const down = await run({ kind: 'refund-direct', execute: true }, { readFailsAfter: true });
    assert.deepEqual([down.it.outcome, down.st.writes.length, down.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
    const p = platform();
    const h = harness((r) => {
        const body = p.handler(r);
        if (r.pathname === detailPath(ID) && p.st.writes.length) body.data.after_sale.applied_amount += 5;
        return body;
    });
    const out = await cmd.run({ id: ID, kind: 'refund-direct', execute: true }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(out.result.items[0].readBack.sideEffects, ['applied_amount']);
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
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ id: ID, kind: 'refund-direct', execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.equal(seen.length, 3);
    assert.equal(seen.filter((s) => s.startsWith('POST')).length, 1);
});

test('the buyer\'s data and account id are never in a result or a log — not in the preview, not in a conflict, not after a send', async () => {
    const runs = [
        await run({ kind: 'refund-direct' }, {}),
        await run({ kind: 'refund-direct', execute: true }, {}),
        await run({ kind: 'refund-direct', execute: true }, { ord: order({ status: 4, refunded: true, refund_status: 2, refund_fee: 12.34, actions: undefined }) }),
        await run({ kind: 'refund-direct', execute: true }, { effect: 'none' }),
        await run({ kind: 'sign-receive', execute: true }, { ord: order({ status: 3, actions: SIGN_BUTTONS }) }),
        await run({ ...REJECT, execute: true }, { ord: order({ actions: REJECT_BUTTONS }) }),
        await run({ kind: 'back-refund', execute: true }, { ord: order({ return_type: 3, actions: BACK_BUTTONS }) }),
        await run({ kind: 'refund-direct', execute: true }, { ord: order({ status: 4, actions: undefined }) }),
    ];
    for (const { r, h } of runs) {
        const text = JSON.stringify(r) + JSON.stringify(h.notes);
        for (const v of [...Object.values(PERSONAL), USER, 'Item 1 Alpha', 'ORD0001', 'P900000000000001']) assert.equal(text.includes(v), false, v);
    }
});

test('every request of the command is made as fulfillmentaftersaleark, the application of the page (the gray switch and the reasons included)', async () => {
    for (const [opts, ord] of [[{ kind: 'refund-after-back' }, order({ return_type: 4, actions: AFTER_BACK_BUTTONS })], [REJECT, order({ actions: REJECT_BUTTONS })]]) {
        const p = platform({ ord });
        const h = harness(p.handler);
        const apps = [];
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => {
            const t = make(...a);
            const request = t.request.bind(t);
            t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
            return t;
        };
        await cmd.run({ id: ID, ...opts, execute: true }, h.ctx);
        assert.ok(apps.length >= 5);
        assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);
    }
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{ id: '' }, { id: 'a b' }, { id: undefined }, { kind: undefined }, { kind: '' }, { kind: 'both' }, { kind: 'Reject' }, { id: 'R1' },
        { kind: 'sign-receive', reason: '10080' }, { kind: 'refund-direct', description: WORDS }, { kind: 'reject', reason: undefined }, { kind: 'reject', reason: 'abc' }, { kind: 'reject', reason: '0' },
        { kind: 'reject', description: undefined }, { kind: 'reject', description: '太短了' }, { kind: 'reject', description: '字'.repeat(101) }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ id: ID, ...REJECT, ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const noSite = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ id: ID, kind: 'sign-receive', site: '' }, noSite.ctx), usage, 'an empty --site is an unknown site, not the default one (also for a preview)');
    assert.equal(noSite.seen.length, 0);
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        for (const kind of AUTO_KIND_NAMES) {
            const h = harness(() => { throw new Error('nothing should be sent'); });
            h.ctx.env = via.env;
            await assert.rejects(() => cmd.run({ id: ID, kind, ...(kind === 'reject' ? { reason: '10080', description: WORDS } : {}), execute: true, ...via.opts }, h.ctx), usage, kind);
            assert.deepEqual([h.seen.length, h.notes], [0, []]);
        }
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --transport http is refused; the command is listed with its warning', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-auto'], ['aftersale-auto', '--id', ID], ['aftersale-auto', '--kind', 'sign-receive'], ['aftersale-auto', '--id', ID, '--kind', 'both'],
            ['aftersale-auto', '--id', ID, '--kind', 'reject'], ['aftersale-auto', '--id', ID, '--kind', 'sign-receive', '--bogus'], ['aftersale-auto', '--id', ID, '--kind', 'sign-receive', '--reason', '1']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['aftersale-auto', '--id', ID, '--kind', 'refund-direct'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { after_sale_id: ID, user_id: null });
        assert.equal(chrome.count(), 0);
        const http = await cli(['aftersale-auto', '--id', ID, '--kind', 'sign-receive', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        const listed = (await cli(['--help'], {})).stdout;
        assert.match(listed, /\n  aftersale-auto .*MONEY now or later, no page switches it off/);
        assert.match((await cli(['aftersale-auto', '--help'], {})).stdout, /\[MONEY: refunds the buyer, now or later; no page switches it off\]/);
    } finally { await chrome.close(); }
});
