// `aftersale-freight-claim` (answer the buyer's claim for the return freight: agree / modify / reject) against a simulated platform. Read live 2026-10-13 and relied on: the
// reimbursement card (null for 18 of 19 returns; one paid, the amount in 分), the dialog's detail (fee_detail_info amounts as 元 text, min_change_amount_fen) and its "报销单不存在"
// answer, a finished order's detail with no actions. What an order WITH an open window shows — new_reimbursement_window, promise_ship_fee, the refund button — is the page code's, and
// so is every value here (fictitious). Asserted: the request the page sends (snake_case, 分), that NOTHING is sent unless the window is open and the platform offers the dialog's
// refund button, that modify and reject are refused for want of a proof photo, what is read back, and every outcome that is not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/aftersale-freight-claim.mjs';
import { readFormsState, freightProblem, FREIGHT_MAX_FEN, PROOF_CONFLICT } from '../src/ark/aftersale-forms-write.mjs';
import {
    FREIGHT_EXCHANGE_CODES, FREIGHT_KINDS, FREIGHT_REFUND_CODES, MODIFY_MAX_YUAN, checkKind, freightBody, freightGate, freightOptions, judgeFreight, maybeDone, movedUnasked, observedAfter,
} from '../src/ark/aftersale-freight-claim.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';
import {
    ID, LIST, PERSONAL_VALUES, T0, act, detailOf, detailPath, order, post, refused, rowOf, seq,
} from './support/aftersale-forms-platform.mjs';

const BASE = '/api/edith';
const AGREE = `${BASE}/promiss/express/agree`;
const MODIFY = `${BASE}/promiss/express/modify`;
const REJECT = `${BASE}/promiss/express/reject`;
const CARD = `${BASE}/after-sales/reimbursement`;
const FEE_DETAIL = `${BASE}/promiss/express/detail`;
const DETAIL = `GET returns_v3/${ID}`;
const REFUND = act('RETURN_WAIT_RECEIVE_CONFIRM_REFUND', '同意退款');

// the dialog's detail (the amounts are TEXT in 元; made-up values) and the card after a paid claim (分)
const FEE = {
    success: true, code: 0, message: 'ok',
    detail_info: {
        support_negotiation: true, negotiation_tip: '请先与买家协商', top_notice: '平台提供便捷处理链路', negotiation_config: { negotiation_type: 1, new_post_fee: 0 },
        fee_detail_info: {
            total_refund_amount: '94.70', is_combine_post: false, compensation_amount_supplement: '本单含退货补运费', compensate_buyer_return_express_fee: '8.20', promise_reimburse_express_fee: '0.00',
            min_change_amount_fen: 0, order_refund_amount: '86.50', original_compensation_amount: '8.20',
        },
    },
};
const feeWith = (over) => ({ ...FEE, detail_info: { ...FEE.detail_info, fee_detail_info: { ...FEE.detail_info.fee_detail_info, ...over } } });
const DTO = { reimbursement_status: 401, apply_express_amount: 0, reimbursement_amount: 820, reimbursement_time: T0 + 5000, reimbursement_text: '平台识别到本次售后存在商家责任', reimbursement_status_text: '审核通过, 打款成功' };
const PAID = { seller_express_fee_reimbursement_d_t_o: DTO };
const NO_ORDER = { code: -1, success: false, msg: '报销单不存在', data: { success: false, code: -1, message: '报销单不存在' } };

const inWindow = (over = {}) => order({ status: 3, return_type: 1, new_reimbursement_window: true, promise_ship_fee: true, applied_amount: 86.5, expected_refund_amount: 86.5, actions: [REFUND], ...over });
const finished = (over = {}) => order({ status: 4, return_type: 1, refunded: true, refund_fee: 86.5, refund_status: 1, applied_amount: 86.5, expected_refund_amount: 86.5, actions: undefined, ...over });
const stateOf = (o = {}) => readFormsState(detailOf(inWindow(o)), ID);
const feeOf = (d = FEE) => ({ exists: true, feeDetail: { yuan: Object.fromEntries(Object.entries(d.detail_info.fee_detail_info).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k.replace(/_(\w)/g, (_, c) => c.toUpperCase()), Number(v)])) } });
const cardOf = (fen = 820) => ({ present: true, reimbursement: { amount: { fen, yuan: fen / 100 } } });

/**
 * The simulated platform: list, detail, the dialog's detail, the card and the three answers. `effect` says what an agree does: 'agree' (the order is completed, refunded and the
 * card shows the freight), 'none' (ok and nothing), 'refund-only' (refunded, no card), 'side' (also changes the buyer's applied amount). `lag` makes the next N reads of the detail
 * and the card show the old state.
 */
function platform({ ord = inWindow(), fee = FEE, card = null, effect = 'agree', lag = 0, answer, data, listRows, feeAnswer, cardAfter, refundAfter = 86.5 } = {}) {
    const st = { order: { ...ord }, card, old: null, oldCard: null, stale: 0, writes: [], feeReads: 0, cardQueries: [] };
    const handler = (r) => {
        if (r.pathname === LIST) {
            const rows = listRows ?? (r.query.keywords === ID ? [rowOf(st.order)] : []);
            return ok({ after_sales: rows, total_count: rows.length });
        }
        if (r.pathname === detailPath()) return ok(detailOf(st.stale > 0 && st.old ? st.old : st.order));
        if (r.pathname === CARD) {
            st.cardQueries.push(r.query);
            const shown = st.stale > 0 ? st.oldCard : st.card;
            if (st.stale > 0) st.stale -= 1;
            return ok(shown);
        }
        if (r.method === 'POST' && r.pathname === FEE_DETAIL) {
            st.feeReads += 1;
            return feeAnswer ?? (fee === 'none' ? NO_ORDER : ok(fee));
        }
        if (r.method === 'POST' && [AGREE, MODIFY, REJECT].includes(r.pathname)) {
            st.writes.push({ path: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            st.old = { ...st.order };
            st.oldCard = st.card;
            st.stale = lag;
            if (effect !== 'none') {
                st.order.status = 4;
                st.order.refunded = true;
                st.order.refund_fee = refundAfter;
                st.order.refund_status = 1;
                st.order.actions = undefined;
                if (effect !== 'refund-only') st.card = cardAfter ?? PAID;
                if (effect === 'side') st.order.applied_amount = 70;
            }
            return ok(data === undefined ? {} : data);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ id: ID, kind: 'agree', ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};

// ════════ the pure parts ════════

test('checkKind and freightOptions: agree takes nothing; modify takes --amount (元, at most two decimals, 0 to 1000) and --reason (at most 100); reject takes --reason (at most 200)', () => {
    assert.deepEqual(['agree', 'modify', 'reject'].map(checkKind), ['agree', 'modify', 'reject']);
    for (const bad of [undefined, '', 'approve', 'AGREE', null]) assert.throws(() => checkKind(bad), usage, String(bad));
    assert.deepEqual(freightOptions({ kind: 'agree' }), { kind: 'agree', amountFen: null, reason: null });
    assert.deepEqual(freightOptions({ kind: 'modify', amount: '12.5', reason: '按实际运费' }), { kind: 'modify', amountFen: 1250, reason: '按实际运费' });
    assert.deepEqual(freightOptions({ kind: 'modify', amount: ['3', '4.05'], reason: ['x', 'y'] }), { kind: 'modify', amountFen: 405, reason: 'y' }, 'the last of a repeated option');
    assert.equal(freightOptions({ kind: 'modify', amount: '0', reason: 'r' }).amountFen, 0);
    assert.equal(freightOptions({ kind: 'modify', amount: String(MODIFY_MAX_YUAN), reason: 'r' }).amountFen, 100_000);
    assert.deepEqual(freightOptions({ kind: 'reject', reason: '商品已签收' }), { kind: 'reject', amountFen: null, reason: '商品已签收' });
    for (const [o, re] of [
        [{ kind: 'agree', amount: '1' }, /--amount belongs to --kind modify/], [{ kind: 'reject', amount: '1', reason: 'r' }, /--amount belongs to --kind modify/],
        [{ kind: 'agree', reason: 'r' }, /--reason belongs to --kind modify and --kind reject/], [{ kind: 'modify', reason: 'r' }, /--amount <元> is required/],
        [{ kind: 'modify', amount: '1' }, /--reason is required/], [{ kind: 'modify', amount: '1', reason: ' ' }, /--reason is required/], [{ kind: 'modify', amount: '1000.01', reason: 'r' }, /above 1000 元/],
        [{ kind: 'modify', amount: '1001', reason: 'r' }, /above 1000 元/], [{ kind: 'modify', amount: '1.234', reason: 'r' }, /at most two decimals/], [{ kind: 'modify', amount: '-1', reason: 'r' }, /at most two decimals/],
        [{ kind: 'modify', amount: '1e2', reason: 'r' }, /at most two decimals/], [{ kind: 'modify', amount: '', reason: 'r' }, /at most two decimals/], [{ kind: 'modify', amount: '1', reason: '字'.repeat(101) }, /at most 100/],
        [{ kind: 'reject' }, /--reason is required/], [{ kind: 'reject', reason: '字'.repeat(201) }, /at most 200/],
    ]) assert.throws(() => freightOptions(o), (e) => usage(e) && re.test(e.message), JSON.stringify(o));
    assert.equal(freightOptions({ kind: 'modify', amount: '1', reason: '字'.repeat(100) }).reason.length, 100);
    assert.equal(freightOptions({ kind: 'reject', reason: '字'.repeat(200) }).reason.length, 200);
});

test('freightBody: the page\'s keys in the page\'s order, in snake_case; the amounts are 分; the proof lists are []', () => {
    assert.deepEqual(freightBody('agree', ID, { approveFen: 820 }), { returns_id: ID, approve_amount: 820 });
    assert.deepEqual(Object.keys(freightBody('modify', ID, { amountFen: 500, reason: 'r' })), ['returns_id', 'modified_amount', 'modify_reason', 'modified_proof_photos']);
    assert.deepEqual(freightBody('modify', ID, { amountFen: 500, reason: 'r' }), { returns_id: ID, modified_amount: 500, modify_reason: 'r', modified_proof_photos: [] });
    assert.deepEqual(Object.keys(freightBody('reject', ID, { reason: 'r' })), ['returns_id', 'reject_reason', 'reject_proof_photos']);
    assert.deepEqual(freightBody('reject', ID, { reason: 'r' }).reject_proof_photos, []);
    assert.throws(() => freightBody('both', ID), usage);
});

test('freightGate: the window must be open (both flags), the platform\'s refund button of the dialog must be there with blocked false; each failure says which, nothing is guessed', () => {
    const g = freightGate({ kind: 'agree', state: stateOf() });
    assert.deepEqual([g.action.code, g.alternatives, g.conflict], ['RETURN_WAIT_RECEIVE_CONFIRM_REFUND', [], undefined]);
    // the buttons are the server's: a finished order has none
    assert.match(freightGate({ kind: 'agree', state: stateOf({ actions: undefined, status: 4 }) }).conflict, /sent no action buttons.*「同意（退款并承担退货运费）」/);
    // the window
    for (const [over, extra] of [[{ new_reimbursement_window: false }, false], [{ promise_ship_fee: false }, false], [{ new_reimbursement_window: undefined, promise_ship_fee: undefined }, true]]) {
        const c = freightGate({ kind: 'agree', state: stateOf(over) }).conflict;
        assert.match(c, /no open freight-reimbursement window \(new_reimbursement_window and promise_ship_fee are not both on\)/);
        assert.equal(/both flags are absent on the detail/.test(c), extra);
    }
    assert.throws(() => freightGate({ kind: 'agree', state: stateOf({ promise_ship_fee: undefined }) }), (e) => mismatch(e) && /promise_ship_fee is not stated/.test(e.message));
    // the button
    assert.match(freightGate({ kind: 'agree', state: stateOf({ actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN', '同意退货')] }) }).conflict, /offers no refund button of the freight dialog.*it carries RETURN_WAIT_AUDIT_CONFIRM_RETURN \(enabled\)/);
    assert.match(freightGate({ kind: 'agree', state: stateOf({ actions: [] }) }).conflict, /offers no refund button of the freight dialog/);
    assert.match(freightGate({ kind: 'agree', state: stateOf({ actions: [act('EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP', '确认收货并发货')] }) }).conflict, /exchange one \(EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP\).*which this tool does not build/);
    assert.match(freightGate({ kind: 'agree', state: stateOf({ actions: [act('RETURN_WAIT_RECEIVE_CONFIRM_REFUND', '同意退款', true, { hint: '请先收货' })] }) }).conflict, /disabled \(blocked\): 请先收货/);
    assert.throws(() => freightGate({ kind: 'agree', state: stateOf({ actions: [{ code: 'RETURN_WAIT_RECEIVE_CONFIRM_REFUND', text: 'x' }] }) }), (e) => mismatch(e) && /no boolean blocked flag/.test(e.message));
    // the first enabled one; the others are named
    const two = freightGate({ kind: 'agree', state: stateOf({ actions: [act('RETURN_WAIT_RECEIVE_CONFIRM_REFUND', '同意退款', true), act('REFUND_ONLY_OPERATION_REFUND', '同意退款'), act('RETURN_MERCHANT_RECEIVE_REJECTED_REFUND', '同意退款')] }) });
    assert.deepEqual([two.action.code, two.alternatives], ['REFUND_ONLY_OPERATION_REFUND', ['RETURN_MERCHANT_RECEIVE_REJECTED_REFUND']]);
    assert.ok(FREIGHT_REFUND_CODES.includes('RETURN_MERCHANT_RECEIVE_REJECTED_REFUND'));
    assert.equal(FREIGHT_EXCHANGE_CODES.length, 4);
});

test('judgeFreight: agree is the refund plus the freight the platform computed (分 = 元 text x 100); the amounts must add up; modify and reject are refused for want of a proof photo', () => {
    const inputs = freightOptions({ kind: 'agree' });
    const j = judgeFreight({ kind: 'agree', state: stateOf(), detail: feeOf(), existing: { present: false }, inputs });
    assert.equal(j.conflict, undefined);
    assert.deepEqual(j.body, { returns_id: ID, approve_amount: 820 });
    assert.deepEqual([j.approveFen, j.orderFen, j.totalFen], [820, 8650, 9470]);
    assert.deepEqual(j.requested, { returnsId: ID, status: 4, refunded: true, refundFeeCents: 8650, reimbursementAmountFen: 820 });
    assert.deepEqual(j.info.freight, { yuan: 8.2, fen: 820 });
    assert.equal(j.confirm.code, 'RETURN_WAIT_RECEIVE_CONFIRM_REFUND');
    // 12.34 is 1234, not 1233.9999
    assert.equal(judgeFreight({ kind: 'agree', state: stateOf(), detail: feeOf(feeWith({ compensate_buyer_return_express_fee: '12.34', total_refund_amount: '98.84' })), existing: { present: false }, inputs }).approveFen, 1234);
    assert.deepEqual(j.info.total, { yuan: 94.7, fen: 9470 });
    // the smallest freight (1 分) and the page's own bound (1000 元) are both fine; so is an order refund of 1 分
    const edge = (over) => judgeFreight({ kind: 'agree', state: stateOf(), detail: feeOf(feeWith(over)), existing: { present: false }, inputs });
    assert.deepEqual([edge({ compensate_buyer_return_express_fee: '0.01', total_refund_amount: '86.51' }).approveFen, edge({ compensate_buyer_return_express_fee: '0.01', total_refund_amount: '86.51' }).body], [1, { returns_id: ID, approve_amount: 1 }]);
    assert.equal(edge({ compensate_buyer_return_express_fee: '1000.00', total_refund_amount: '1086.50' }).approveFen, 100_000);
    assert.equal(edge({ order_refund_amount: '0.01', total_refund_amount: '8.21' }).orderFen, 1);
    // without a total the sum cannot be checked, and is not invented
    const noTotal = feeOf(feeWith({ total_refund_amount: undefined }));
    delete noTotal.feeDetail.yuan.totalRefundAmount;
    const noTotalJudged = judgeFreight({ kind: 'agree', state: stateOf(), detail: noTotal, existing: { present: false }, inputs });
    assert.deepEqual([noTotalJudged.totalFen, noTotalJudged.info.total], [null, { yuan: null, fen: null }]);
    // no reimbursement order
    assert.match(judgeFreight({ kind: 'agree', state: stateOf(), detail: null, existing: { present: false }, inputs }).conflict, /no reimbursement order for this return \(报销单不存在\)/);
    // the gate's conflict comes first
    assert.match(judgeFreight({ kind: 'agree', state: stateOf({ actions: [] }), detail: feeOf(), existing: { present: false }, inputs }).conflict, /offers no refund button/);
    // modify / reject
    for (const kind of ['modify', 'reject']) {
        const c = judgeFreight({ kind, state: stateOf(), detail: feeOf(), existing: { present: false }, inputs: freightOptions(kind === 'modify' ? { kind, amount: '5', reason: 'r' } : { kind, reason: 'r' }) });
        assert.ok(c.conflict.startsWith(`${PROOF_CONFLICT}: `), kind);
        assert.match(c.conflict, kind === 'modify' ? /请上传修改凭证/ : /请上传拒绝凭证/);
        assert.equal('body' in c, false);
    }
    // what the amounts must be
    const bad = (over, re, how = 'throws') => {
        const call = () => judgeFreight({ kind: 'agree', state: stateOf(), detail: feeOf(feeWith(over)), existing: { present: false }, inputs });
        if (how === 'throws') assert.throws(call, (e) => mismatch(e) && re.test(e.message), JSON.stringify(over));
        else assert.match(call().conflict, re, JSON.stringify(over));
    };
    bad({ total_refund_amount: '95.00' }, /total \(95.00 元\) is not the order refund \(86.50\) plus the freight \(8.20\)/);
    bad({ compensate_buyer_return_express_fee: '1000.01', total_refund_amount: '1086.51' }, /above 1000 元/);
    bad({ compensate_buyer_return_express_fee: '0.00', total_refund_amount: '86.50' }, /nothing to approve/, 'conflict');
    bad({ order_refund_amount: '0.00', total_refund_amount: '8.20' }, /nothing to refund/, 'conflict');
    const lacks = (key) => { const d = feeOf(); delete d.feeDetail.yuan[key]; return d; };
    assert.throws(() => judgeFreight({ kind: 'agree', state: stateOf(), detail: lacks('compensateBuyerReturnExpressFee'), existing: { present: false }, inputs }), (e) => mismatch(e) && /no fee_detail_info.compensate_buyer_return_express_fee/.test(e.message));
    assert.throws(() => judgeFreight({ kind: 'agree', state: stateOf(), detail: lacks('orderRefundAmount'), existing: { present: false }, inputs }), (e) => mismatch(e) && /no fee_detail_info.order_refund_amount/.test(e.message));
    assert.throws(() => judgeFreight({ kind: 'agree', state: stateOf(), detail: { exists: true, feeDetail: null }, existing: { present: false }, inputs }), mismatch);
    assert.equal(FREIGHT_MAX_FEN, MODIFY_MAX_YUAN * 100);
});

test('an agreement already done: the order is completed and refunded, its refund equals the dialog\'s order refund and the card shows the freight paid — nothing to do; anything less is the gate\'s "no"', () => {
    const inputs = freightOptions({ kind: 'agree' });
    const done = (stateOver, card, detail = feeOf()) => judgeFreight({ kind: 'agree', state: readFormsState(detailOf(finished(stateOver)), ID), detail, existing: card, inputs });
    const d = done({}, cardOf(820));
    assert.deepEqual([d.atDesired, d.approveFen, d.orderFen, d.conflict], [true, 820, 8650, undefined]);
    assert.match(d.info.note, /nothing to do/);
    // the smallest freight (1 分) already paid is done too
    assert.equal(done({}, cardOf(1), feeOf(feeWith({ compensate_buyer_return_express_fee: '0.01', total_refund_amount: '86.51' }))).atDesired, true);
    // the detail's extra_info.refund_info.refund_fee is read when the after_sale's own is absent
    const viaInfo = detailOf(finished());
    delete viaInfo.after_sale.refund_fee;
    assert.equal(judgeFreight({ kind: 'agree', state: readFormsState(viaInfo, ID), detail: feeOf(), existing: cardOf(820), inputs }).atDesired, true);
    // …and a refund stated nowhere cannot be compared: not "done"
    const noFee = detailOf(finished());
    delete noFee.after_sale.refund_fee;
    delete noFee.extra_info.refund_info.refund_fee;
    assert.match(judgeFreight({ kind: 'agree', state: readFormsState(noFee, ID), detail: feeOf(), existing: cardOf(820), inputs }).conflict, /no action buttons/);
    for (const [why, got] of [
        ['a card of another amount', done({}, cardOf(800))],
        ['no card', done({}, { present: false })],
        ['a refund of another amount', done({ refund_fee: 80 }, cardOf(820))],
        ['not refunded', done({ refunded: false }, cardOf(820))],
        ['no reimbursement order', done({}, cardOf(820), null)],
        ['a freight of 0', done({}, cardOf(0), feeOf(feeWith({ compensate_buyer_return_express_fee: '0.00', total_refund_amount: '86.50' })))],
        ['a card that is no card', done({}, null)],
    ]) {
        assert.equal(got.atDesired, undefined, why);
        assert.match(got.conflict, /no action buttons|no open freight-reimbursement window|no reimbursement order/, why);
    }
    // a platform that still shows the button on a completed, refunded order whose card already shows the freight: not sent again
    const shown = judgeFreight({ kind: 'agree', state: readFormsState(detailOf(finished({ actions: [REFUND], new_reimbursement_window: true, promise_ship_fee: true })), ID), detail: feeOf(), existing: cardOf(820), inputs });
    assert.deepEqual([shown.atDesired, shown.conflict, 'body' in shown], [true, undefined, false]);
    // …and the same order with another card amount is the ordinary path again (the platform's button decides)
    const shownOther = judgeFreight({ kind: 'agree', state: readFormsState(detailOf(finished({ actions: [REFUND], new_reimbursement_window: true, promise_ship_fee: true })), ID), detail: feeOf(), existing: cardOf(700), inputs });
    assert.deepEqual(shownOther.body, { returns_id: ID, approve_amount: 820 });
    // another kind never reads a finished order as done
    assert.equal(maybeDone('modify', readFormsState(detailOf(finished()), ID)), false);
    assert.equal(maybeDone('reject', readFormsState(detailOf(finished()), ID)), false);
    assert.equal(maybeDone('agree', readFormsState(detailOf(finished()), ID)), true);
    assert.equal(maybeDone('agree', stateOf()), false);
    assert.equal(maybeDone('agree', readFormsState(detailOf(finished({ refunded: false })), ID)), false);
    const modifyDone = judgeFreight({ kind: 'modify', state: readFormsState(detailOf(finished()), ID), detail: feeOf(), existing: cardOf(820), inputs: freightOptions({ kind: 'modify', amount: '1', reason: 'r' }) });
    assert.match(modifyDone.conflict, /no action buttons/);
});

test('observedAfter and movedUnasked: the fields the request was made of; the order\'s type and the applied amount are the only things that must not move', () => {
    const s = readFormsState(detailOf(finished()), ID);
    assert.deepEqual(observedAfter({ state: s, reimbursement: { present: true, reimbursement: { amount: { fen: 820 } } }, orderRefundCents: 8650 }), { returnsId: ID, status: 4, refunded: true, refundFeeCents: 8650, reimbursementAmountFen: 820 });
    assert.deepEqual(observedAfter({ state: s, reimbursement: { present: false } }), { returnsId: ID, status: 4, refunded: true });
    assert.deepEqual(observedAfter({ state: s, reimbursement: { present: true, reimbursement: { amount: null } }, orderRefundCents: 0 }), { returnsId: ID, status: 4, refunded: true, refundFeeCents: 0 });
    assert.deepEqual(movedUnasked({ returnType: 1, appliedAmount: 5 }, { returnType: 1, appliedAmount: 5 }), []);
    assert.deepEqual(movedUnasked({ returnType: 1, appliedAmount: 5 }, { returnType: 2, appliedAmount: 6 }), ['return_type', 'applied_amount']);
});

// ════════ the registry ════════

test('the registry: the three bodies are the page\'s — whole 分 from 0 (agree: above 0) to 1000 元, the words, photo lists [], and nothing else; every continue flag and the exchange form\'s waybill are refused', () => {
    const agree = { returns_id: ID, approve_amount: 820 };
    const modify = { returns_id: ID, modified_amount: 500, modify_reason: '按实际', modified_proof_photos: [] };
    const reject = { returns_id: ID, reject_reason: '已签收', reject_proof_photos: [] };
    assert.equal(assertWriteRequest(post(AGREE, agree), 'aftersale.freight_claim.agree').id, 'aftersale.freight_claim.agree');
    assert.equal(assertWriteRequest(post(MODIFY, JSON.stringify(modify)), 'aftersale.freight_claim.modify').id, 'aftersale.freight_claim.modify');
    assert.equal(assertWriteRequest(post(REJECT, reject), 'aftersale.freight_claim.reject').id, 'aftersale.freight_claim.reject');
    assert.equal(assertWriteRequest(post(MODIFY, { ...modify, modified_amount: 0 }), 'aftersale.freight_claim.modify').id, 'aftersale.freight_claim.modify');
    assert.equal(assertWriteRequest(post(AGREE, { ...agree, approve_amount: FREIGHT_MAX_FEN }), 'aftersale.freight_claim.agree').id, 'aftersale.freight_claim.agree');
    const cases = [
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, approve_amount: 8.2 }, /whole number of 分/, 'yuan as a decimal'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, approve_amount: '820' }, /whole number of 分/, 'text'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, approve_amount: 0 }, /must be above 0/, 'zero'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, approve_amount: -1 }, /whole number of 分/, 'negative'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, approve_amount: FREIGHT_MAX_FEN + 1 }, /from 0 to 100000/, 'above 1000 元'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, approve_amount: null }, /whole number of 分/, 'null'],
        [AGREE, 'aftersale.freight_claim.agree', { returns_id: ID }, /approve_amount is missing/, 'no amount'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, express_no: 'SF0001' }, /express_no \/ express_company_code are the exchange form's/, 'a waybill'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, express_company_code: 'sf' }, /the exchange form's/, 'a company'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, ignore_warning: true }, /continue \/ bypass flag/, 'the page\'s 继续 flag'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, ignoreWarning: false }, /continue \/ bypass flag/, 'camelCase flag, even false'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, force: true }, /continue \/ bypass flag/, 'force'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, returns_id: 'a' }, /returns_id must be/, 'a short id'],
        [AGREE, 'aftersale.freight_claim.agree', { ...agree, returns_id: 5 }, /returns_id must be/, 'a number id'],
        [AGREE, 'aftersale.freight_claim.agree', { returnsId: ID, approveAmount: 820 }, /returns_id must be/, 'camelCase keys'],
        [MODIFY, 'aftersale.freight_claim.modify', { ...modify, modified_amount: 12.5 }, /whole number of 分/, 'a decimal'],
        [MODIFY, 'aftersale.freight_claim.modify', { ...modify, modified_amount: FREIGHT_MAX_FEN + 1 }, /from 0 to 100000/, 'above 1000 元'],
        [MODIFY, 'aftersale.freight_claim.modify', { ...modify, modify_reason: ' ' }, /modify_reason must be the words/, 'blank'],
        [MODIFY, 'aftersale.freight_claim.modify', { ...modify, modify_reason: 'x'.repeat(101) }, /at most 100 characters/, 'over 100'],
        [MODIFY, 'aftersale.freight_claim.modify', { ...modify, modified_proof_photos: [{ url: 'x' }] }, /modified_proof_photos must be \[\]/, 'a photo'],
        [MODIFY, 'aftersale.freight_claim.modify', { returns_id: ID, modified_amount: 500, modify_reason: 'r' }, /modified_proof_photos is missing/, 'no photo list'],
        [MODIFY, 'aftersale.freight_claim.modify', { ...modify, reject_reason: 'x' }, /the body carries reject_reason/, 'another form\'s key'],
        [REJECT, 'aftersale.freight_claim.reject', { ...reject, reject_reason: '' }, /reject_reason must be the words/, 'empty'],
        [REJECT, 'aftersale.freight_claim.reject', { ...reject, reject_reason: 'x'.repeat(201) }, /at most 200 characters/, 'over 200'],
        [REJECT, 'aftersale.freight_claim.reject', { ...reject, reject_proof_photos: ['p'] }, /reject_proof_photos must be \[\]/, 'a photo'],
        [REJECT, 'aftersale.freight_claim.reject', { ...reject, modified_amount: 1 }, /the body carries modified_amount/, 'an amount on the reject'],
    ];
    for (const [path, id, body, re, why] of cases) assert.throws(() => assertWriteRequest(post(path, body), id), (e) => refused(e) && re.test(e.message), why);
    // another path under this id, a GET, a non-object body
    assert.throws(() => assertWriteRequest(post(MODIFY, agree), 'aftersale.freight_claim.agree'), refused);
    assert.throws(() => assertWriteRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${AGREE}` }, 'aftersale.freight_claim.agree'), refused);
    assert.throws(() => assertWriteRequest(post(AGREE, '[1]'), 'aftersale.freight_claim.agree'), refused);
    assert.equal(freightProblem(agree, 'agree'), null);
    assert.match(freightProblem(agree, 'reject'), /the body carries approve_amount: the reject form sends/);
});

test('the registry entries: money, no undo, read by aftersale-arbitration, none is a registered read, the evidence names the page code', () => {
    for (const [id, keys] of [['aftersale.freight_claim.agree', ['returns_id', 'approve_amount']], ['aftersale.freight_claim.modify', ['returns_id', 'modified_amount', 'modify_reason', 'modified_proof_photos']],
        ['aftersale.freight_claim.reject', ['returns_id', 'reject_reason', 'reject_proof_photos']]]) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.keys], ['money', null, 'aftersale-arbitration', null, 'POST', keys], id);
        assert.equal(isReadRequest('POST', e.path, '{}'), false, id);
        assert.equal(typeof e.check, 'function', id);
        assert.match(e.note, /不可撤回/, id);
        assert.match(e.evidence, /88388/, id);
    }
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.freight_claim.agree', 'aftersale.freight_claim.modify', 'aftersale.freight_claim.reject']);
    assert.deepEqual(Object.values(FREIGHT_KINDS).map((k) => k.money), [true, true, true]);
    assert.deepEqual(Object.values(FREIGHT_KINDS).map((k) => Boolean(k.proofRequired)), [false, true, true]);
});

// ════════ the command ════════

test('preview: the exact request in 分, nothing read, nothing sent; modify and reject say they are refused for want of a proof photo', async () => {
    const a = await run({}, {});
    assert.deepEqual([a.h.seen.length, a.r.executed, a.r.summary.overall, a.r.write.id, a.r.write.risk, a.r.write.undo, a.out.exitCode], [0, false, 'PREVIEW_ONLY', 'aftersale.freight_claim.agree', 'money', null, 0]);
    assert.deepEqual(a.it.request.body, { returns_id: ID, approve_amount: null }, 'the amount is read at --execute');
    assert.match(a.r.moves, /^MONEY: refunds the order and pays the buyer's return freight/);
    assert.match(a.r.note, /nothing was read or sent.*cannot be undone/s);
    const m = await run({ kind: 'modify', amount: '5.5', reason: '按实际运费' }, {});
    assert.deepEqual(m.it.request.body, { returns_id: ID, modified_amount: 550, modify_reason: '按实际运费', modified_proof_photos: [] });
    assert.match(m.r.moves, /refused here — the page requires a proof photo/);
    assert.match(m.r.note, /--kind modify is refused there/);
    const j = await run({ kind: 'reject', reason: '商品已签收' }, {});
    assert.deepEqual(j.it.request.body, { returns_id: ID, reject_reason: '商品已签收', reject_proof_photos: [] });
    assert.equal(j.h.seen.length, 0);
});

test('execute an agreement: list, detail, the dialog\'s detail, the card, ONE POST of {returns_id, approve_amount} in 分, detail and card again → VERIFIED_SUCCESS with all five fields matched', async () => {
    const { r, it, h, st, out } = await run({ execute: true }, {});
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, 'POST promiss/express/detail', 'GET reimbursement', 'POST promiss/express/agree', DETAIL, 'GET reimbursement']);
    const sent = h.seen.find((s) => s.method === 'POST' && s.pathname === AGREE);
    assert.equal(sent.rawBody, JSON.stringify({ returns_id: ID, approve_amount: 820 }));
    assert.equal('bill-type' in sent.headers, false);
    assert.deepEqual(h.seen.find((s) => s.pathname === FEE_DETAIL).body, { include_operation_logs: false, include_proof_photos: true, returns_id: ID });
    assert.deepEqual(st.cardQueries[0], { returns_id: ID, user_id: 'USER-ID-0001' }, 'the page\'s query: the buyer\'s id from the list row');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, ID, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'status', 'refunded', 'refundFeeCents', 'reimbursementAmountFen']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified, it.readBack.cannotVerify ?? []], [[], [], []]);
    assert.deepEqual(it.state.status, { before: 3, after: 4 });
    assert.deepEqual(it.state.refunded, { before: false, after: true });
    assert.deepEqual(it.state.refundFee.fen, 8650);
    assert.deepEqual(it.state.reimbursement, { status: 401, statusText: '审核通过, 打款成功', amountFen: 820 });
    assert.deepEqual(it.state.promised.freight, { yuan: 8.2, fen: 820 });
    assert.equal('undo' in it, false);
    assert.equal(it.recheck, undefined, 'a clean result needs no re-check');
    assert.equal(h.notes.some((n) => /\[CONFIRM\] R9000000000000001: 同意（退款并承担退货运费） — refunds the order 86.50 元 and pays the return freight 8.20 元 \(approve_amount 820 分\)/.test(n)), true);
});

test('nothing is sent unless the window is open and the platform offers the dialog\'s refund button: a finished order, no window, no refund button, an exchange button, a blocked button, no reimbursement order — STATE_CONFLICT, no POST', async () => {
    const cases = [
        [{}, { ord: order({ status: 4, actions: undefined }) }, /sent no action buttons/, 'a finished order of a return with no window'],
        [{}, { ord: inWindow({ new_reimbursement_window: false }) }, /no open freight-reimbursement window/, 'window off'],
        [{}, { ord: inWindow({ promise_ship_fee: false }) }, /no open freight-reimbursement window/, 'no promised freight'],
        [{}, { ord: inWindow({ actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN', '同意退货')] }) }, /offers no refund button of the freight dialog/, 'another button'],
        [{}, { ord: inWindow({ actions: [act('EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP', '确认收货并发货')] }) }, /exchange one/, 'the exchange dialog'],
        [{}, { ord: inWindow({ actions: [act('RETURN_WAIT_RECEIVE_CONFIRM_REFUND', '同意退款', true, { hint: '请先收货' })] }) }, /disabled \(blocked\): 请先收货/, 'blocked'],
        [{}, { fee: 'none' }, /no reimbursement order for this return \(报销单不存在\)/, 'no order'],
        [{ kind: 'modify', amount: '3', reason: '按实际运费' }, {}, /需要上传凭证，本命令不支持: 协商修改运费 的页面表单要求至少一张凭证图片（请上传修改凭证/, 'modify needs a proof photo'],
        [{ kind: 'reject', reason: '已签收' }, {}, /需要上传凭证，本命令不支持: 拒绝报销 的页面表单要求至少一张凭证图片（请上传拒绝凭证/, 'reject needs a proof photo'],
        [{}, { listRows: [] }, /the after-sales list has no order R9000000000000001/, 'unknown id'],
        [{}, { listRows: [{ ...rowOf(inWindow()), status: 2 }] }, /list row and the detail disagree on status/, 'row and detail disagree'],
    ];
    for (const [opts, cfg, re, why] of cases) {
        const { it, st, h, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        assert.equal(h.seen.every((s) => s.method === 'GET' || s.pathname === FEE_DETAIL), true, why);
    }
    // the request of a refused row stays the preview's (the amount is not filled in) and nothing was announced as about to be sent
    const refusedRow = await run({ execute: true }, { ord: inWindow({ new_reimbursement_window: false }) });
    assert.deepEqual(refusedRow.it.request.body, { returns_id: ID, approve_amount: null });
    assert.equal(refusedRow.h.notes.some((n) => /\[CONFIRM\]/.test(n)), false);
    const noOrder = await run({ execute: true }, { fee: 'none' });
    assert.deepEqual(noOrder.it.request.body, { returns_id: ID, approve_amount: null });
    assert.equal(noOrder.h.notes.some((n) => /\[CONFIRM\]/.test(n)), false);
    // a return with no window and not finished asks nothing beyond the detail
    const early = await run({ execute: true }, { ord: inWindow({ new_reimbursement_window: false }) });
    assert.deepEqual(seq(early.h), ['GET returns/v3', DETAIL]);
    const noButton = await run({ kind: 'modify', amount: '3', reason: 'r', execute: true }, { ord: order({ status: 4, actions: undefined }) });
    assert.deepEqual(seq(noButton.h), ['GET returns/v3', DETAIL], 'modify never probes a finished order for "done"');
});

test('a finished, refunded order whose card shows the freight paid is NO_CHANGE_NEEDED (exit 0, nothing sent); a finished order with another card amount, no card or no reimbursement order is the gate\'s no', async () => {
    const done = await run({ execute: true }, { ord: finished(), card: PAID });
    assert.deepEqual([done.it.outcome, done.out.exitCode, done.st.writes.length], ['NO_CHANGE_NEEDED', 0, 0]);
    assert.deepEqual(seq(done.h), ['GET returns/v3', DETAIL, 'POST promiss/express/detail', 'GET reimbursement']);
    assert.match(done.it.detail, /^already at the requested value; nothing was sent$/);
    assert.equal(done.h.notes.some((n) => /\[CONFIRM\]/.test(n)), false, 'nothing is announced as about to be sent');
    assert.deepEqual(done.it.request.body, { returns_id: ID, approve_amount: null }, 'no request was built');
    // a platform that still shows the refund button on that order is not asked again either
    const shown = await run({ execute: true }, { ord: finished({ actions: [REFUND], new_reimbursement_window: true, promise_ship_fee: true }), card: PAID });
    assert.deepEqual([shown.it.outcome, shown.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    for (const [why, cfg, re] of [
        ['another card amount', { ord: finished(), card: { seller_express_fee_reimbursement_d_t_o: { ...DTO, reimbursement_amount: 700 } } }, /no action buttons/],
        ['no card', { ord: finished(), card: null }, /no action buttons/],
        ['no reimbursement order', { ord: finished(), fee: 'none' }, /no action buttons/],
        ['another refund', { ord: finished({ refund_fee: 60 }), card: PAID }, /no action buttons/],
    ]) {
        const x = await run({ execute: true }, cfg);
        assert.deepEqual([x.it.outcome, x.st.writes.length], ['STATE_CONFLICT', 0], why);
        assert.match(x.it.detail, re, why);
    }
});

test('what cannot be read is refused before sending (FAILED, not sent), never guessed: a button with no blocked flag, a window with no promised-freight flag, a card of a changed shape, amounts that do not add up', async () => {
    const cases = [
        [{ ord: inWindow({ actions: [{ code: 'RETURN_WAIT_RECEIVE_CONFIRM_REFUND', text: '同意退款' }] }) }, /no boolean blocked flag/],
        [{ ord: inWindow({ promise_ship_fee: undefined }) }, /promise_ship_fee is not stated/],
        [{ card: 'x' }, /data is string, not null and not an object/],
        [{ fee: feeWith({ total_refund_amount: '99.00' }) }, /total \(99.00 元\) is not the order refund \(86.50\) plus the freight \(8.20\)/],
        [{ fee: feeWith({ compensate_buyer_return_express_fee: 8.2 }) }, /compensate_buyer_return_express_fee is not an amount text/],
        [{ feeAnswer: { code: -1, success: false, msg: '报销单不存在', data: { success: true } } }, /inner answer is not/],
    ];
    for (const [cfg, re] of cases) {
        const { it, st, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], JSON.stringify(cfg).slice(0, 80));
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with what was seen, the reads repeated without re-sending; a refund with no card is named; a lagging read is read again', async () => {
    const none = await run({ execute: true }, { effect: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.out.exitCode, none.h.sleeps, none.r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, [2000, 2000, 2000], 'UNCERTAIN']);
    assert.ok(none.it.readBack.mismatched.some((m) => m.field === 'status' && m.requested === 4 && m.observed === 3));
    assert.match(none.it.detail, /read back differently: .*status/);
    assert.match(none.it.recheck, /^xhs aftersale-arbitration --id R9000000000000001 --view reimbursement,reimbursement-detail .* and xhs aftersale --id R9000000000000001 — read before sending anything again/);
    assert.equal('undo' in none.it, false);
    const noCard = await run({ execute: true }, { effect: 'refund-only' });
    assert.equal(noCard.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(noCard.it.readBack.matched, ['returnsId', 'status', 'refunded', 'refundFeeCents']);
    assert.deepEqual([...noCard.it.readBack.mismatched.map((m) => m.field), ...noCard.it.readBack.unverified.map((u) => u.field ?? u)], ['reimbursementAmountFen']);
    assert.equal(noCard.it.state.reimbursement, null);
    // a refund and a card amount of 0 are read as 0, never as "not stated"
    assert.equal(none.it.state.refundFee.fen, 0);
    const zero = await run({ execute: true }, { cardAfter: { seller_express_fee_reimbursement_d_t_o: { ...DTO, reimbursement_amount: 0 } }, refundAfter: 0 });
    assert.equal(zero.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual([zero.it.state.refundFee.fen, zero.it.state.reimbursement.amountFen], [0, 0]);
    assert.deepEqual(zero.it.readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['refundFeeCents', 8650, 0], ['reimbursementAmountFen', 820, 0]]);
    const lag = await run({ execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, [2000, 2000]]);
    assert.equal(lag.it.readBack.reads, 3);
});

test('the platform\'s no — at the top (FAILED, one request, read back too), inside an ok answer, as a second confirmation (its words shown, nothing pressed); an order that moved beside the write is reported', async () => {
    const top = await run({ execute: true }, { answer: { code: -1, success: false, msg: '余额不足' } });
    assert.deepEqual([top.it.outcome, top.out.exitCode, top.st.writes.length], ['FAILED', 1, 1]);
    assert.match(top.it.detail, /the platform said no: 余额不足/);
    assert.equal('undo' in top.it, false);
    const inner = await run({ execute: true }, { effect: 'none', data: { success: false, message: '已超时' } });
    assert.equal(inner.it.outcome, 'FAILED');
    assert.match(inner.it.detail, /refused the object: 已超时; the read-back shows the requested state was not reached/);
    assert.equal(inner.st.writes.length, 1);
    // the platform refused in words but the order did move: read back, said
    const both = await run({ execute: true }, { data: { success: false, message: '提示' } });
    assert.equal(both.st.writes.length, 1);
    assert.equal(both.it.outcome, 'OBSERVED_DESIRED_STATE', 'a failure row is not "nothing changed": the read-back decides');
    assert.match(both.it.detail, /the platform reported a failure for the object \(提示\), yet the read-back shows the requested state/);
    assert.equal(both.out.exitCode, 1);
    const dialog = await run({ execute: true }, { answer: { code: 0, success: false, msg: 'ok', data: { reject_dialog: { title: '提示', content: '请确认运费', operations: [{ code: 'GO', text: '继续' }] } } } });
    assert.equal(dialog.it.outcome, 'FAILED');
    assert.match(dialog.it.detail, /second confirmation — reject_dialog: 提示 — 请确认运费; this tool does not press 继续/);
    assert.equal(dialog.st.writes.length, 1);
    const side = await run({ execute: true }, { effect: 'side' });
    assert.deepEqual(side.it.readBack.sideEffects, ['applied_amount']);
});

test('a login that ended stops the run (exit 77) and no second request goes out', async () => {
    const p = platform({});
    const seen = [];
    const { HttpTransport } = await import('../src/http.mjs');
    const { session, NOW } = await import('./support/http-harness.mjs');
    const ctx = {
        env: {}, now: () => NOW, note: () => {}, sleep: async () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                seen.push(`${r.method} ${u.pathname}`);
                if (r.method === 'POST' && u.pathname === AGREE) return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ id: ID, kind: 'agree', execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(seen.filter((s) => s === `POST ${AGREE}`).length, 1);
});

test('no personal data in any result (the buyer\'s id is only the card query\'s); every request is made as fulfillmentaftersaleark', async () => {
    const runs = [await run({}, {}), await run({ execute: true }, {}), await run({ execute: true }, { ord: finished(), card: PAID }), await run({ execute: true }, { effect: 'none' }),
        await run({ kind: 'reject', reason: 'x', execute: true }, {})];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...PERSONAL_VALUES, 'Item 1 Alpha', 'ORD0001']) assert.equal(text.includes(v), false, v);
    }
    const p = platform({});
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
        return t;
    };
    await cmd.run({ id: ID, kind: 'agree', execute: true }, h.ctx);
    assert.ok(apps.length >= 6);
    assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{ id: '' }, { id: 'a b' }, { id: undefined }, { kind: undefined }, { kind: 'both' }, { kind: 'modify' }, { kind: 'modify', amount: '1' }, { kind: 'modify', amount: '1001', reason: 'x' },
        { kind: 'reject' }, { kind: 'agree', amount: '1' }, { kind: 'agree', reason: 'x' }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ id: ID, kind: 'agree', ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        for (const kind of ['agree', 'modify', 'reject']) {
            const h = harness(() => { throw new Error('nothing should be sent'); });
            h.ctx.env = via.env;
            await assert.rejects(() => cmd.run({ id: ID, kind, amount: '1', reason: 'x', execute: true, ...via.opts }, h.ctx), usage, kind);
            assert.deepEqual([h.seen.length, h.notes], [0, []]);
        }
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --transport http is refused; the command is listed with its warning', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-freight-claim'], ['aftersale-freight-claim', '--id', ID], ['aftersale-freight-claim', '--id', ID, '--kind', 'both'], ['aftersale-freight-claim', '--id', ID, '--kind', 'modify'],
            ['aftersale-freight-claim', '--id', ID, '--kind', 'agree', '--amount', '1'], ['aftersale-freight-claim', '--id', ID, '--kind', 'agree', '--bogus']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['aftersale-freight-claim', '--id', ID, '--kind', 'modify', '--amount', '5', '--reason', '按实际'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.modified_amount, 500);
        assert.equal(chrome.count(), 0);
        const http = await cli(['aftersale-freight-claim', '--id', ID, '--kind', 'agree', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  aftersale-freight-claim .*MONEY/);
        assert.match((await cli(['aftersale-freight-claim', '--help'], {})).stdout, /--kind <k>/);
    } finally { await chrome.close(); }
});
