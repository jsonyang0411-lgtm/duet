// `aftersale-agree` (the 售后详情页's 「同意退款」 / 「已收到货同意退款」 / 「同意直接退款」 / 「同意退货」 / 「同意换货」) against a simulated platform. Shapes that were read live (2026-10-13, the account's 19
// finished or cancelled orders): the detail's after_sale / extra_info with update_at in 13-digit milliseconds, amounts in 元, refunded / refund_status / refund_fee, no `actions`, no
// biz_identity / new_reimbursement_window / promise_ship_fee; the return-address list ({code, success, msg, data: [rows], total}, camelCase rows). The buttons' own shape (blocked, confirm
// texts) is the page code's: no order is in progress. What is asserted: the request the page sends (snake_case, the id where the page puts it, the keys and nothing else), that NOTHING is
// sent unless the platform offers the button and the page's own rule sends the order through the kind asked for, what is read before and after, that the refund is held to the amount the
// page promised, that no personal data is in the result, and every outcome that is not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import {
    ADDRESS_PATH, AGREE_KINDS, AGREE_KIND_NAMES, EXPECTED_STATUS, addressQuery, alreadyRefunded, addressSummary, addressesOf, agreeBody, agreePath, checkKind, chooseAddress, decideRefund, describeAgree,
    endpointOf, judgeAgree, messageOf, movedUnasked, observedAfter, observedRefundCents, requestedAfter,
} from '../src/ark/aftersale-agree.mjs';
import { actionsOf, agreementProblems, cents, confirmOf, digestOf, readOrderState, refusalOf, shownRefundAmount, statusName, typeName } from '../src/ark/aftersale-action-state.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/aftersale-agree.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, harness, mismatch, ok, session, usage } from './support/http-harness.mjs';

const BASE = '/api/edith/after-sales';
const LIST = `${BASE}/returns/v3`;
const detailPath = (id) => `${BASE}/returns_v3/${id}`;
const auditPath = (id) => `${BASE}/audit/${id}`;
const TRANSFER = `${BASE}/returns/transfer`;
const receptionPath = (id) => `${BASE}/returns/${id}/reception_v2`;
const ADDRESS_LIST = '/api/edith/after_sales/seller_address';
const ID = 'R9000000000000001';
const T0 = Date.parse('2026-10-10T10:00:00+08:00');
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

const PERSONAL = {
    nick_name: 'BUYER-NICK', user_id: 'USER-ID-0001', return_phone: '13800001111', return_recipient: 'BUYER-NAME', return_address: 'BUYER-ADDRESS-9', desc: 'BUYER-TEXT-XYZ',
    seller_name: 'SHOP-NAME-Q', return_express_no: 'SF0000000001',
};
const ADDRESS = {
    sellerAddressRecordId: 7001, deliveryDefault: 1, sellerId: 'SELLER-ID-0001', phoneAreaCode: '86', landlinePhone: '', code: 'WH-A', version: 3, aftersaleDefault: 1, phone: '13900002222',
    countryName: '中国', cityName: '虚构市', address: '虚构路 1 号', fullAddress: '虚构省虚构市虚构区虚构路 1 号', toUserDescription: '请使用顺丰寄回', contactName: '联系人甲',
    provinceName: '虚构省', townName: '', landlineAreaCode: '', landlineExtensionNumber: '', countyName: '虚构区', shipNeeded: 1,
};
const ADDRESS_2 = { ...ADDRESS, sellerAddressRecordId: 7002, version: 5, code: 'CPartner', address: '虚构路 2 号', fullAddress: '虚构省虚构市虚构区虚构路 2 号', toUserDescription: '' };
const PERSONAL_VALUES = [...Object.values(PERSONAL), 'SELLER-ID-0001', '13900002222', '联系人甲', '虚构路 1 号', '虚构省虚构市虚构区虚构路 1 号', '虚构路 2 号'];

const act = (code, text = '同意', blocked = false, extra = {}) => ({ code, text, blocked, ...extra });
const REFUND_BUTTONS = Object.freeze([act('REFUND_ONLY_OPERATION_REFUND', '同意退款'), act('REFUND_ONLY_OPERATION_REJECT', '拒绝'), act('REFUND_ONLY_OPERATION_DELAY_HANDLE', '延长处理时间')]);
const RECEIVE_BUTTONS = Object.freeze([act('RETURN_WAIT_RECEIVE_CONFIRM_REFUND', '已收到货同意退款'), act('RETURN_WAIT_RECEIVE_REJECT', '拒绝')]);
const EXCHANGE_BUTTONS = Object.freeze([act('EXCHANGE_WAIT_RECEIVE_CONFIRM_REFUND', '同意直接退款'), act('EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', '确认收货')]);
const RETURN_BUTTONS = Object.freeze([act('RETURN_WAIT_AUDIT_CONFIRM_RETURN', '同意退货'), act('RETURN_WAIT_AUDIT_REFUND', '直接退款'), act('RETURN_WAIT_AUDIT_REJECT', '拒绝')]);

/** An order in progress (fictional amounts). `over` overrides after_sale fields; `extra` extra_info fields. */
const order = (over = {}) => ({
    status: 1, return_type: 4, sub_status: 101, update_at: T0 + 1000, time: T0, applied_amount: 12.34, expected_refund_amount: 12.34, exchange_transfer_return_price: 0, refund_fee: 0, refunded: false,
    refund_status: 0, arbitrate_before_status: 0, reason: 10170, actions: REFUND_BUTTONS, ...over,
});
const common = (o, id) => ({
    returns_id: id, order_id: 'ORD0001', package_id: 'P900000000000001', status: o.status, sub_status: o.sub_status, return_type: o.return_type, time: o.time, update_at: o.update_at,
    applied_amount: o.applied_amount, expected_refund_amount: o.expected_refund_amount, reason: o.reason,
});
const rowOf = (o, id = ID) => ({ ...common(o, id), deadline_for_sort: T0 + 36 * 3_600_000, refund_fee: o.refund_fee, refunded: o.refunded, skus: [{ sku_id: 'd0d0d0d0d0d0d0d0d0d0d001', sku_name: 'Item 1 Alpha' }], ...PERSONAL });
const detailOf = (o, id = ID) => {
    const { actions, return_to: returnTo, ...rest } = o;
    const afterSale = {
        ...rowOf(rest, id), exchange_transfer_return_price: o.exchange_transfer_return_price, refund_status: o.refund_status, arbitrate_before_status: o.arbitrate_before_status,
        ...(actions === undefined ? {} : { actions }),
        ...(returnTo ? { return_recipient: returnTo.recipient, return_phone: returnTo.phone, return_whcode: returnTo.whCode } : {}),
    };
    for (const k of ['biz_identity', 'new_reimbursement_window', 'promise_ship_fee']) if (o[k] !== undefined) afterSale[k] = o[k];
    return {
        after_sale: afterSale,
        extra_info: {
            progress_nodes: [{ sequence: 1, name: 'node', is_current_node: true, arrived: true, extends_infos: { autoAuditDeadline: '2026-10-11 22:00:00', ...(o.remark ? { crossBorderExportApplyAmountRemark: o.remark } : {}) } }],
            audit_infos: { audit_status: 15, audit_result: 200, audit_reason: 0, audit_create_at: T0, audit_deadline: T0 + 36 * 3_600_000 },
            refund_info: { refund_fee: o.refund_fee, refund_status: o.refund_status },
            confirm_recipient: 'BUYER-NAME',
        },
    };
};

/**
 * The simulated platform: the list, the detail, the address list and the three refund requests. `effect` says what a refund request does: 'declared' (the order completes, refunded, the fee is
 * the amount the page said), 'none' (ok and nothing), 'status-only' (completes, fee 0, not refunded), 'other-fee' (completes, a different amount), 'side' (also changes applied_amount);
 * `lag` is how many detail reads still show the old order; `answer` replaces a write's answer; `data` is its data; `addresses` the address rows; `listRows` replaces the list's rows.
 */
function platform({ ord = order(), effect = 'declared', lag = 0, answer, data, addresses = [ADDRESS], listRows, total, readFailsAfter = false } = {}) {
    const st = { order: { ...ord }, old: null, stale: 0, writes: [], addressReads: [] };
    const finish = (path) => {
        const o = st.order;
        st.old = { ...o };
        st.stale = lag;
        if (effect === 'none') return;
        o.status = EXPECTED_STATUS.refund;
        o.update_at += 1000;
        delete o.actions;
        const fee = path === TRANSFER ? o.exchange_transfer_return_price : (o.expected_refund_amount || o.applied_amount);
        if (effect === 'status-only') { o.refunded = false; o.refund_fee = 0; o.refund_status = 0; return; }
        o.refunded = true;
        o.refund_status = 2;
        o.refund_fee = effect === 'other-fee' ? fee + 1 : fee;
        if (effect === 'side') o.applied_amount += 5;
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
        if (r.pathname === ADDRESS_LIST) {
            st.addressReads.push(r.query);
            return { code: 0, success: true, msg: 'ok', data: addresses, total: total ?? 0 };
        }
        if (r.method === 'POST' && [auditPath(ID), TRANSFER, receptionPath(ID)].includes(r.pathname)) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            if (!(r.pathname === auditPath(ID) && r.body.ship_needed === 1)) finish(r.pathname);
            else {
                st.old = { ...st.order };
                st.stale = lag;
                if (effect !== 'none') {
                    st.order.status = EXPECTED_STATUS.return;
                    st.order.update_at += 1000;
                    delete st.order.actions;
                    if (effect !== 'no-address') st.order.return_to = effect === 'other-address' ? { recipient: '另一个人', phone: '13900009999', whCode: 'WH-Z' } : { recipient: r.body.receiver_name, phone: r.body.receiver_phone, whCode: r.body.wh_code };
                }
                if (effect === 'refund-too') { st.order.refunded = true; st.order.refund_status = 2; }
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
    const out = await cmd.run({ id: ID, kind: 'refund', ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(`${BASE}/`, '')}`);
const DETAIL = `GET returns_v3/${ID}`;

// ════════ the pure parts ════════

test('checkKind / agreePath / agreeBody: four forms; the wire body has the page\'s keys in the page\'s order; the id is checked before it reaches a path; a preview carries null for what is read at --execute', () => {
    assert.deepEqual(AGREE_KIND_NAMES, ['refund', 'exchange-refund', 'receive-refund', 'return']);
    assert.deepEqual(AGREE_KIND_NAMES.map((k) => AGREE_KINDS[k].write), ['aftersale.audit.agree_refund', 'aftersale.transfer.exchange_to_refund', 'aftersale.reception.confirm_refund', 'aftersale.audit.agree_return']);
    assert.deepEqual(AGREE_KIND_NAMES.map((k) => AGREE_KINDS[k].money), [true, true, true, false]);
    assert.equal(checkKind(' refund '), 'refund');
    for (const bad of [undefined, '', 'both', 'Refund', 'agree', 3, null]) assert.throws(() => checkKind(bad), (e) => usage(e) && /--kind is required: refund .*exchange-refund .*receive-refund .*return /.test(e.message), String(bad));
    assert.equal(agreePath('refund', ID), `edith:/after-sales/audit/${ID}`);
    assert.equal(agreePath('return', ID), `edith:/after-sales/audit/${ID}`);
    assert.equal(agreePath('exchange-refund', ID), 'edith:/after-sales/returns/transfer');
    assert.equal(agreePath('receive-refund', ID), `edith:/after-sales/returns/${ID}/reception_v2`);
    assert.deepEqual(agreeBody('refund', ID, { updateAt: T0 }), { audit_result: 200, returns_id: ID, ship_needed: 0, update_at: T0 });
    assert.deepEqual(Object.keys(agreeBody('refund', ID)), ['audit_result', 'returns_id', 'ship_needed', 'update_at']);
    assert.equal(agreeBody('refund', ID).update_at, null);
    assert.deepEqual(agreeBody('exchange-refund', ID), { returns_id: ID, goods: [] });
    assert.deepEqual(agreeBody('receive-refund', ID), { returns_id: ID, goods: [] });
    const rec = addressesOf([ADDRESS])[0];
    const b = agreeBody('return', ID, { updateAt: T0, address: rec, message: 'm' });
    assert.deepEqual(Object.keys(b), ['returns_id', 'audit_result', 'wh_code', 'ship_needed', 'audit_message', 'receiver_name', 'receiver_phone', 'street', 'province', 'city', 'district', 'town', 'address',
        'seller_address_record_id', 'seller_address_record_version', 'update_at']);
    assert.deepEqual([b.wh_code, b.ship_needed, b.audit_result, b.receiver_name, b.receiver_phone, b.street, b.province, b.city, b.district, b.town, b.address, b.seller_address_record_id, b.seller_address_record_version],
        ['WH-A', 1, 200, '联系人甲', '13900002222', '虚构路 1 号', '虚构省', '虚构市', '虚构区', '', '虚构省虚构市虚构区虚构路 1 号', 7001, 3], 'street is the record\'s address, address its fullAddress, district its countyName');
    assert.equal(agreeBody('return', ID).receiver_name, null);
    for (const [part, key] of [['whCode', 'wh_code'], ['receiverName', 'receiver_name'], ['receiverPhone', 'receiver_phone'], ['street', 'street'], ['province', 'province'], ['city', 'city'], ['district', 'district'], ['town', 'town'], ['address', 'address']]) {
        const empty = agreeBody('return', ID, { updateAt: T0, address: { ...rec, [part]: '' }, message: '' });
        assert.equal(empty[key], '', `${key}: an empty part is carried as it is — it is not turned into a null`);
        if (key !== 'town') assert.throws(() => assertWriteRequest(post(auditPath(ID), empty), 'aftersale.audit.agree_return'), (e) => refused(e) && new RegExp(`${key} must be`).test(e.message), key);
    }
    assert.equal(agreeBody('return', ID).audit_message, null, 'a preview does not know the chosen address\'s own text');
    for (const bad of ['', 'a b', 'R1', 'R1/../x', 'R?x=1&aaaa', 'x'.repeat(33), undefined]) {
        assert.throws(() => agreePath('refund', bad), usage, String(bad));
        assert.throws(() => agreeBody('refund', bad), usage, String(bad));
        assert.throws(() => agreePath('exchange-refund', bad), usage, String(bad));
    }
    assert.throws(() => agreePath('nope', ID), usage);
});

test('readOrderState: the order as the detail says it; strict about status, type, the lock time (13-digit milliseconds), the amounts, the flags the decision stands on; the buyer is not carried', () => {
    const s = readOrderState(detailOf(order({ actions: [act('REFUND_ONLY_OPERATION_REFUND', '同意退款', false, { hint: 'H', before_action_title: 'T', before_action_text: 'BODY', before_action_warn_info: 'W', before_action_agreement: { agreementText: 'x' } }), { text: 'no code' }] })), ID);
    assert.deepEqual([s.returnsId, s.status, s.returnType, s.updateAt, s.refunded, s.refundStatus, s.refundFee, s.refundInfoFee, s.appliedAmount, s.expectedRefundAmount, s.exchangeTransferReturnPrice, s.arbitrateBeforeStatus],
        [ID, 1, 4, T0 + 1000, false, 0, 0, 0, 12.34, 12.34, 0, 0]);
    assert.deepEqual(s.actions[0], { code: 'REFUND_ONLY_OPERATION_REFUND', text: '同意退款', blocked: false, hint: 'H', beforeAction: { title: 'T', text: 'BODY', warnInfo: 'W' }, agreementRequired: true });
    assert.deepEqual(s.actions[1], { code: null, text: 'no code', blocked: null, hint: null, beforeAction: null, agreementRequired: false });
    assert.deepEqual([s.bizIdentity, s.reimbursement, s.crossBorderRemark], [null, { window: null, promise: null }, null]);
    for (const v of Object.values(PERSONAL)) assert.equal(JSON.stringify(s).includes(v), false, v);
    // a finished order: no actions at all → null (not "no button offered")
    assert.equal(readOrderState(detailOf(order({ status: 4, actions: undefined })), ID).actions, null);
    // the cross-border remark is read off the current node, camelCase or snake_case
    assert.equal(readOrderState(detailOf(order({ remark: '含税' })), ID).crossBorderRemark, '含税');
    const snake = detailOf(order());
    snake.extra_info.progress_nodes[0].extends_infos = { cross_border_export_apply_amount_remark: 'R' };
    assert.equal(readOrderState(snake, ID).crossBorderRemark, 'R');
    const other = detailOf(order({ remark: 'not current' }));
    other.extra_info.progress_nodes[0].is_current_node = false;
    assert.equal(readOrderState(other, ID).crossBorderRemark, null, 'only the current node counts');
    // an absent update_at is not a time (null): only a write that sends it needs it
    const noTime = detailOf(order());
    delete noTime.after_sale.update_at;
    assert.equal(readOrderState(noTime, ID).updateAt, null);
    const bad = (mut) => { const d = detailOf(order()); mut(d); return d; };
    for (const [d, why] of [
        [null, 'no data'], [{}, 'no after_sale'],
        [bad((d) => { d.after_sale.returns_id = 'R_OTHER'; }), 'another order'],
        [bad((d) => { d.after_sale.status = '1'; }), 'text status'], [bad((d) => { delete d.after_sale.status; }), 'no status'], [bad((d) => { d.after_sale.status = 1.5; }), 'fractional status'],
        [bad((d) => { delete d.after_sale.return_type; }), 'no return type'],
        [bad((d) => { d.after_sale.update_at = Math.floor(T0 / 1000); }), 'update_at in seconds'], [bad((d) => { d.after_sale.update_at = `${T0}`; }), 'update_at as text'],
        [bad((d) => { d.after_sale.update_at = 1e14; }), 'update_at beyond year 5000'], [bad((d) => { d.after_sale.update_at = T0 + 0.5; }), 'update_at fractional'],
        [bad((d) => { d.after_sale.actions = {}; }), 'actions an object'], [bad((d) => { d.after_sale.actions = null; }), 'actions null'], [bad((d) => { d.after_sale.actions = ['x']; }), 'an action that is a text'],
        [bad((d) => { d.after_sale.applied_amount = '12.34'; }), 'amount as text'], [bad((d) => { d.after_sale.expected_refund_amount = -1; }), 'a negative amount'], [bad((d) => { d.after_sale.refund_fee = NaN; }), 'NaN fee'],
        [bad((d) => { d.after_sale.arbitrate_before_status = '9'; }), 'text arbitrate_before_status'], [bad((d) => { d.after_sale.biz_identity = 3; }), 'a biz_identity that is not text'],
        [bad((d) => { d.after_sale.refunded = 'yes'; }), 'a refunded that is not a boolean'], [bad((d) => { d.after_sale.refund_status = 1.5; }), 'fractional refund_status'],
        [bad((d) => { d.after_sale.new_reimbursement_window = 'yes'; }), 'a window flag that is text'], [bad((d) => { d.after_sale.promise_ship_fee = '1'; }), 'a promise flag that is text'],
        [bad((d) => { d.extra_info.refund_info = 'x'; }), 'refund_info a text'], [bad((d) => { d.extra_info.audit_infos = []; }), 'audit_infos a list'], [bad((d) => { d.extra_info.progress_nodes = {}; }), 'progress_nodes an object'],
        [bad((d) => { d.extra_info.progress_nodes[0].extends_infos = { crossBorderExportApplyAmountRemark: 5 }; }), 'a remark that is not text'],
        [bad((d) => { d.after_sale.return_recipient = 5; }), 'a recipient that is not text'], [bad((d) => { d.after_sale.return_phone = 13800001111; }), 'a phone that is a number'],
        [bad((d) => { d.after_sale.return_whcode = {}; }), 'a warehouse code that is an object'],
    ]) assert.throws(() => readOrderState(d, ID), mismatch, why);
    const emptyReturn = bad((d) => { d.after_sale.return_recipient = ''; d.after_sale.return_phone = ''; delete d.after_sale.return_whcode; });
    assert.deepEqual(readOrderState(emptyReturn, ID).returnTo, { recipient: null, phone: null, whCode: null }, 'an empty or absent part is not stated');
    assert.deepEqual(readOrderState(bad((d) => { d.after_sale.return_whcode = 'WH-A'; }), ID).returnTo.whCode, digestOf('WH-A'));
    assert.equal(readOrderState(bad((d) => { d.after_sale.update_at = 1e12; }), ID).updateAt, 1e12, 'the lowest 13-digit time');
    assert.equal(readOrderState(bad((d) => { d.after_sale.update_at = 1e14 - 1; }), ID).updateAt, 1e14 - 1);
    assert.deepEqual(actionsOf(undefined, ID), null);
    assert.throws(() => actionsOf('x', ID), mismatch);
    // the agreement of the list row and the detail
    const d = detailOf(order());
    assert.deepEqual(agreementProblems(rowOf(order()), d.after_sale), []);
    assert.deepEqual(agreementProblems({ ...rowOf(order()), status: 3, update_at: 1 }, d.after_sale), ['status', 'update_at']);
});

test('confirmOf: the platform\'s confirm text is shown cut (title 80, text and warning 300 characters); a button without one has none; the digest of an address part is 16 hex characters', () => {
    const a = actionsOf([{ code: 'X', text: 't', blocked: false, before_action_title: 'T'.repeat(81), before_action_text: 'B'.repeat(301), before_action_warn_info: 'W'.repeat(301) }], ID)[0];
    const c = confirmOf(a);
    assert.deepEqual([c.title, c.message, c.warning], [`${'T'.repeat(80)}…`, `${'B'.repeat(300)}…`, `${'W'.repeat(300)}…`]);
    const exact = confirmOf(actionsOf([{ code: 'X', blocked: false, before_action_title: 'T'.repeat(80), before_action_text: 'B'.repeat(300), before_action_warn_info: 'W'.repeat(300) }], ID)[0]);
    assert.deepEqual([exact.title.length, exact.message.length, exact.warning.length], [80, 300, 300]);
    assert.deepEqual(confirmOf(actionsOf([{ code: 'X', text: 't', blocked: false }], ID)[0]), { code: 'X', text: 't', title: null, message: null, warning: null, agreementRequired: false });
    // any one of the three texts is a confirm step by itself
    for (const [key, field] of [['before_action_title', 'title'], ['before_action_text', 'message'], ['before_action_warn_info', 'warning']]) {
        const only = confirmOf(actionsOf([{ code: 'X', blocked: false, [key]: 'only' }], ID)[0]);
        assert.deepEqual([only[field], ...['title', 'message', 'warning'].filter((f) => f !== field).map((f) => only[f])], ['only', null, null], key);
    }
    assert.equal(confirmOf(null), null);
    assert.equal(confirmOf(undefined), null);
    assert.match(digestOf('联系人甲'), /^[0-9a-f]{16}$/);
    assert.notEqual(digestOf('a'), digestOf('b'));
});

test('decideRefund / endpointOf: the refund modal\'s own rule — status 1, or 14 that began from 1 or 9 → audit; else an exchange → transfer; else the receipt call; handleAgreeRefund always audits', () => {
    const st = (status, return_type, before = 0) => readOrderState(detailOf(order({ status, return_type, arbitrate_before_status: before })), ID);
    const cases = [
        [1, 4, 0, 'refund'], [1, 5, 0, 'refund'], [1, 1, 0, 'refund'], [1, 2, 0, 'refund'],
        [14, 4, 1, 'refund'], [14, 5, 9, 'refund'], [14, 2, 1, 'refund'], [14, 1, 9, 'refund'],
        [14, 1, 3, 'receive-refund'], [14, 4, 0, 'receive-refund'], [14, 2, 3, 'exchange-refund'], [14, 2, 0, 'exchange-refund'],
        [3, 1, 0, 'receive-refund'], [3, 2, 0, 'exchange-refund'], [3, 4, 0, 'receive-refund'], [9, 4, 0, 'receive-refund'], [9, 2, 0, 'exchange-refund'], [12, 2, 0, 'exchange-refund'],
    ];
    for (const [status, type, before, want] of cases) assert.equal(decideRefund(st(status, type, before)), want, `${status}/${type}/${before}`);
    // an unknown history of an intervention is not "neither"
    const noBefore = readOrderState((() => { const d = detailOf(order({ status: 14 })); delete d.after_sale.arbitrate_before_status; return d; })(), ID);
    assert.throws(() => decideRefund(noBefore), (e) => mismatch(e) && /arbitrate_before_status is not stated/.test(e.message));
    // handleAgreeRefund always audits, whatever the status; the modal's codes follow the state
    assert.equal(endpointOf('REFUND_ONLY_AUDIT_REJECT_OPERATION_REFUND', st(9, 4)), 'refund');
    assert.equal(endpointOf('REFUND_ONLY_OPERATION_REFUND', st(9, 4)), 'receive-refund');
    assert.equal(endpointOf('RETURN_WAIT_RECEIVE_CONFIRM_REFUND', st(1, 1)), 'refund');
});

test('shownRefundAmount: exchange → exchange_transfer_return_price; a cross-border remark → applied_amount; else expected_refund_amount || applied_amount (the page\'s `||`); an amount that is not stated is SCHEMA_MISMATCH', () => {
    const s = (over, remark) => readOrderState(detailOf(order({ ...over, ...(remark ? { remark } : {}) })), ID);
    assert.deepEqual(shownRefundAmount(s({ return_type: 4 })), { value: 12.34, source: 'expected_refund_amount' });
    assert.equal(shownRefundAmount(s({ return_type: 4, expected_refund_amount: 0, applied_amount: 20 })).value, 20, 'a zero expected amount falls back to the applied one, as the page\'s || does');
    assert.match(shownRefundAmount(s({ expected_refund_amount: 0, applied_amount: 20 })).source, /^applied_amount \(expected_refund_amount is 0/);
    assert.deepEqual(shownRefundAmount(s({ return_type: 2, exchange_transfer_return_price: 30, expected_refund_amount: 12.34 })), { value: 30, source: 'exchange_transfer_return_price' });
    assert.deepEqual(shownRefundAmount(s({ expected_refund_amount: 9, applied_amount: 20 }, 'remark')).value, 20);
    const none = readOrderState((() => { const d = detailOf(order()); delete d.after_sale.applied_amount; delete d.after_sale.expected_refund_amount; return d; })(), ID);
    assert.throws(() => shownRefundAmount(none), (e) => mismatch(e) && /not stated/.test(e.message));
    const noExchange = readOrderState((() => { const d = detailOf(order({ return_type: 2 })); delete d.after_sale.exchange_transfer_return_price; return d; })(), ID);
    assert.throws(() => shownRefundAmount(noExchange), (e) => mismatch(e) && /exchange_transfer_return_price/.test(e.message));
    assert.equal(cents(12.34), 1234);
    assert.equal(cents(12.340000000000002), 1234);
    assert.equal(cents(0.1 + 0.2), 30);
});

const stateOf = (o) => readOrderState(detailOf(o), ID);
const judge = (kind, o) => judgeAgree({ state: stateOf(o), kind });

test('judgeAgree (refund): the button is the server\'s, and the page\'s rule must send this order through the kind asked for; each way out is a named conflict, and what is unreadable is SCHEMA_MISMATCH', () => {
    const j = judge('refund', order());
    assert.deepEqual([j.conflict, j.kind, j.action.code, j.amount, j.alternatives], [undefined, 'refund', 'REFUND_ONLY_OPERATION_REFUND', { value: 12.34, source: 'expected_refund_amount' }, []]);
    assert.deepEqual(j.requested, { returnsId: ID, status: 4, refunded: true, refundFeeCents: 1234 });
    assert.equal(j.confirm.code, 'REFUND_ONLY_OPERATION_REFUND');
    // no buttons at all: a finished order
    assert.match(judge('refund', order({ status: 4, actions: undefined })).conflict, /sent no action buttons for this order \(售后已完成, status 4; a finished or cancelled order has none\).*「同意退款」/);
    assert.match(judge('refund', order({ status: 77, actions: undefined })).conflict, /\(status 77, status 77;/, 'a status the tool has no name for is shown by its number');
    assert.deepEqual([statusName(1), statusName(14), statusName(9001), statusName(77), typeName(2), typeName(5), typeName(9)], ['待商家审核', '平台介入中', '售后已拒绝（STATUS_WAITING_RECEIVE_REJECTED）', 'status 77', '换货', '未发货仅退款', 'type 9']);
    // buttons, but not a refund one: the order's own others are named, and a different request is said so
    const reject = judge('refund', order({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝')] })).conflict;
    assert.match(reject, /does not offer 「同意退款」/);
    assert.match(judge('refund', order({ status: 1, return_type: 1, actions: RETURN_BUTTONS })).conflict, /; it does carry RETURN_WAIT_AUDIT_CONFIRM_RETURN \(enabled\), RETURN_WAIT_AUDIT_REFUND \(enabled\); return\/direct_refund \(直接退款\): xhs aftersale-auto --kind refund-direct is a different request, not sent by this command; the platform offers a button of another form: --kind return$/);
    // blocked, with the platform's words (cut at 160)
    const blocked = (hint) => judge('refund', order({ actions: [act('REFUND_ONLY_OPERATION_REFUND', '同意退款', true, hint === undefined ? {} : { hint })] })).conflict;
    assert.equal(blocked('买家处理中'), 'the platform shows 「同意退款」 (REFUND_ONLY_OPERATION_REFUND) disabled (blocked): 买家处理中');
    assert.match(blocked(undefined), /\(REFUND_ONLY_OPERATION_REFUND\) disabled \(blocked\)$/);
    assert.match(blocked('x'.repeat(161)), /blocked\): x{160}…$/);
    assert.match(blocked('x'.repeat(160)), /blocked\): x{160}$/, 'exactly 160 is not cut');
    // an enabled button next to a blocked one of the same family is enough
    assert.equal(judge('refund', order({ actions: [act('REFUND_ONLY_OPERATION_REFUND', 'a', true), act('REFUND_ONLY_AUDIT_REJECT_OPERATION_REFUND', 'b', false)] })).action.code, 'REFUND_ONLY_AUDIT_REJECT_OPERATION_REFUND');
    // no blocked flag: not known
    assert.throws(() => judge('refund', order({ actions: [{ code: 'REFUND_ONLY_OPERATION_REFUND', text: '同意退款' }] })), (e) => mismatch(e) && /no boolean blocked flag/.test(e.message));
    // cross-border
    assert.match(judge('refund', order({ biz_identity: 'crab' })).conflict, /cross-border \(crab\).*audit_with_dialog/);
    assert.throws(() => judge('refund', order({ biz_identity: 'other' })), (e) => mismatch(e) && /biz_identity is "other"/.test(e.message));
    assert.equal(judge('refund', order({ biz_identity: '' })).conflict, undefined, 'an empty identity is an ordinary order, as the page reads it');
    // the freight-reimbursement window
    assert.match(judge('refund', order({ new_reimbursement_window: true, promise_ship_fee: true })).conflict, /freight-reimbursement window open.*promiss\/express\/agree.*xhs aftersale-freight-claim/);
    assert.match(judge('refund', order({ new_reimbursement_window: true, promise_ship_fee: 1 })).conflict, /freight-reimbursement window/);
    assert.equal(judge('refund', order({ new_reimbursement_window: true, promise_ship_fee: false })).conflict, undefined);
    assert.equal(judge('refund', order({ new_reimbursement_window: false, promise_ship_fee: true })).conflict, undefined);
    assert.throws(() => judge('refund', order({ new_reimbursement_window: true })), (e) => mismatch(e) && /promise_ship_fee is not stated/.test(e.message));
    // the kind must be the page's
    assert.match(judge('receive-refund', order()).conflict, /through --kind refund, not --kind receive-refund: that is another request \(aftersale\.audit\.agree_refund\)/);
    assert.match(judge('exchange-refund', order()).conflict, /through --kind refund, not --kind exchange-refund/);
    // an amount of nothing, and an amount nobody states
    assert.match(judge('refund', order({ expected_refund_amount: 0, applied_amount: 0 })).conflict, /would show is 0\.00 元.*nothing to refund/);
    // one 分 is an amount; nothing is not
    const cent = judge('refund', order({ expected_refund_amount: 0.01, applied_amount: 0.01 }));
    assert.deepEqual([cent.conflict, cent.requested.refundFeeCents], [undefined, 1]);
    assert.match(judge('refund', order({ expected_refund_amount: 0.004, applied_amount: 0.004 })).conflict, /would show is 0\.00 元/, 'under half a 分 rounds to nothing');
    // the lock time is needed by the audit form only
    assert.throws(() => judge('refund', order({ update_at: undefined })), (e) => mismatch(e) && /no update_at/.test(e.message));
    // a cross-border remark (a current node's) makes the shown amount the applied one
    assert.equal(judge('refund', order({ expected_refund_amount: 9, applied_amount: 20, remark: 'R' })).amount.value, 20);
});

test('judgeAgree (receive-refund and exchange-refund): the receipt call for a 退货退款 whose goods are back, the transfer for an exchange — chosen by the order\'s state, not by the button drawn', () => {
    const r = judge('receive-refund', order({ status: 3, return_type: 1, actions: RECEIVE_BUTTONS }));
    assert.deepEqual([r.conflict, r.kind, r.action.code, r.warnings.some((w) => /确认收货/.test(w))], [undefined, 'receive-refund', 'RETURN_WAIT_RECEIVE_CONFIRM_REFUND', true]);
    assert.equal(r.requested.refundFeeCents, 1234);
    // no update_at needed: the receipt call does not carry it
    assert.equal(judge('receive-refund', order({ status: 3, return_type: 1, actions: RECEIVE_BUTTONS, update_at: undefined })).conflict, undefined);
    assert.match(judge('refund', order({ status: 3, return_type: 1, actions: RECEIVE_BUTTONS })).conflict, /through --kind receive-refund, not --kind refund: that is another request \(aftersale\.reception\.confirm_refund\)/);
    const x = judge('exchange-refund', order({ status: 3, return_type: 2, exchange_transfer_return_price: 30, actions: EXCHANGE_BUTTONS }));
    assert.deepEqual([x.conflict, x.amount.value, x.action.code, x.requested.refundFeeCents], [undefined, 30, 'EXCHANGE_WAIT_RECEIVE_CONFIRM_REFUND', 3000]);
    // an exchange's 确认收货 is NOT a refund: only the refund family counts
    assert.match(judge('exchange-refund', order({ status: 3, return_type: 2, actions: [act('EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', '确认收货')] })).conflict,
        /does not offer.*it does carry EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT \(enabled\); reception_v2 of an exchange \(确认收货, no refund\): xhs aftersale-exchange --kind receive is a different request/);
    // the same receipt call for a return that is not an exchange is not the transfer
    assert.match(judge('exchange-refund', order({ status: 3, return_type: 1, actions: RECEIVE_BUTTONS })).conflict, /through --kind receive-refund, not --kind exchange-refund/);
    // handleAgreeRefund's button: always audit, even at status 9 (the receipt call would be the modal's choice)
    const after = judge('refund', order({ status: 9, return_type: 4, actions: [act('REFUND_ONLY_AUDIT_REJECT_OPERATION_REFUND', '同意退款')] }));
    assert.deepEqual([after.conflict, after.action.code], [undefined, 'REFUND_ONLY_AUDIT_REJECT_OPERATION_REFUND']);
    // a platform intervention: the status before it decides
    const plat = (before, type = 4) => order({ status: 14, return_type: type, arbitrate_before_status: before, exchange_transfer_return_price: 30, actions: [act('RETURN_ONLY_PLATFORM_INVOLVED_CONFIRM_REFUND', '同意退款'), act('EXCHANGE_PLATFORM_INVOLVED_CONFIRM_REFUND', '同意直接退款')] });
    assert.equal(judge('refund', plat(1)).conflict, undefined);
    assert.equal(judge('refund', plat(9)).conflict, undefined);
    assert.equal(judge('receive-refund', plat(3)).conflict, undefined);
    assert.equal(judge('exchange-refund', plat(3, 2)).conflict, undefined);
    assert.ok(judge('refund', plat(1)).warnings.some((w) => /平台介入/.test(w)));
    const stated = /new_reimbursement_window and promise_ship_fee are not stated/;
    assert.equal(judge('refund', order()).warnings.some((w) => stated.test(w)), true, 'both absent: said');
    assert.equal(judge('refund', order({ new_reimbursement_window: false })).warnings.some((w) => stated.test(w)), false, 'one of them stated: not said');
    assert.equal(judge('refund', order({ promise_ship_fee: false })).warnings.some((w) => stated.test(w)), false);
});

test('judgeAgree (return): 同意退货 / 同意换货 — the audit with the seller\'s address; a status the page\'s buttons were not seen for is SCHEMA_MISMATCH; it is the other form of the same path', () => {
    const j = judge('return', order({ status: 1, return_type: 1, actions: RETURN_BUTTONS }));
    assert.deepEqual([j.conflict, j.kind, j.action.code, j.requested], [undefined, 'return', 'RETURN_WAIT_AUDIT_CONFIRM_RETURN', { returnsId: ID, status: 2, returnRecipient: 'as sent', returnPhone: 'as sent', returnWhCode: 'as sent' }]);
    assert.equal(judge('return', order({ status: 1, return_type: 2, actions: [act('EXCHANGE_AUDIT_CONFIRM', '同意换货')] })).action.code, 'EXCHANGE_AUDIT_CONFIRM');
    const two = judge('return', order({ status: 1, actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN'), act('RETURN_PLATFORM_INVOLVED_CONFIRM_RETURN'), act('EXCHANGE_AUDIT_CONFIRM', 'x', true)] }));
    assert.deepEqual([two.action.code, two.alternatives], ['RETURN_WAIT_AUDIT_CONFIRM_RETURN', ['RETURN_PLATFORM_INVOLVED_CONFIRM_RETURN']]);
    assert.match(judge('return', order({ status: 1, actions: REFUND_BUTTONS })).conflict, /does not offer 「同意退货 \/ 同意换货.*; it does carry REFUND_ONLY_OPERATION_REFUND \(enabled\); the platform offers a button of another form: --kind refund \| exchange-refund \| receive-refund$/);
    assert.match(judge('return', order({ actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN', '同意退货', true, { hint: 'H' })] })).conflict, /disabled \(blocked\): H$/);
    assert.throws(() => judge('return', order({ status: 3, actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN')] })), (e) => mismatch(e) && /status 3, which has not been seen/.test(e.message));
    assert.throws(() => judge('return', order({ status: 1, actions: RETURN_BUTTONS, update_at: undefined })), (e) => mismatch(e) && /no update_at/.test(e.message));
    assert.match(judge('return', order({ status: 1, actions: RETURN_BUTTONS, biz_identity: 'crab' })).conflict, /cross-border/);
    assert.match(judge('return', order({ status: 4, actions: undefined })).conflict, /sent no action buttons.*「同意退货/);
    // the refund forms do not take the return's buttons
    assert.match(judge('refund', order({ status: 1, return_type: 1, actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN')] })).conflict, /does not offer 「同意退款」.*another form: --kind return$/);
});

test('requestedAfter / observedAfter / observedRefundCents / movedUnasked / describeAgree: the refund is held to completion, the refunded flag and the promised amount in 分; a field the platform does not state is not a match', () => {
    const amount = { value: 12.34, source: 'expected_refund_amount' };
    assert.deepEqual(requestedAfter({ kind: 'refund', amount }, ID), { returnsId: ID, status: 4, refunded: true, refundFeeCents: 1234 });
    assert.deepEqual(requestedAfter({ kind: 'exchange-refund', amount: { value: 30 } }, ID), { returnsId: ID, status: 4, refunded: true, refundFeeCents: 3000 });
    assert.deepEqual(requestedAfter({ kind: 'return' }, ID), { returnsId: ID, status: 2, returnRecipient: 'as sent', returnPhone: 'as sent', returnWhCode: 'as sent' });
    const done = stateOf(order({ status: 4, refunded: true, refund_status: 2, refund_fee: 12.34, actions: undefined }));
    assert.deepEqual(observedAfter(done, { kind: 'refund' }), { returnsId: ID, status: 4, refunded: true, refundFeeCents: 1234 });
    assert.deepEqual(observedAfter(done, { kind: 'return' }), { returnsId: ID, status: 4 });
    // the refund_info's fee is read when the detail's own is not stated; a populated one beats a zero
    const noFee = detailOf(order({ status: 4, refunded: true, refund_fee: 0 }));
    delete noFee.after_sale.refund_fee;
    noFee.extra_info.refund_info.refund_fee = 12.34;
    assert.equal(observedRefundCents(readOrderState(noFee, ID)), 1234);
    assert.equal(observedRefundCents(stateOf(order({ status: 4, refund_fee: 0.5 }))), 50, 'a fee under 1 元 is a fee');
    const zeroVsFee = detailOf(order({ status: 4, refunded: true, refund_fee: 0 }));
    zeroVsFee.extra_info.refund_info.refund_fee = 5;
    assert.equal(observedRefundCents(readOrderState(zeroVsFee, ID)), 500);
    const nothing = detailOf(order());
    delete nothing.after_sale.refund_fee;
    delete nothing.extra_info.refund_info.refund_fee;
    assert.equal(observedRefundCents(readOrderState(nothing, ID)), undefined);
    assert.equal('refundFeeCents' in observedAfter(readOrderState(nothing, ID), { kind: 'refund' }), false);
    assert.equal('refunded' in observedAfter(readOrderState((() => { const d = detailOf(order()); delete d.after_sale.refunded; return d; })(), ID), { kind: 'refund' }), false);
    // what moved unasked
    const before = stateOf(order());
    assert.deepEqual(movedUnasked(before, done, 'refund'), []);
    assert.deepEqual(movedUnasked(before, { ...done, appliedAmount: 99, returnType: 1 }, 'refund'), ['applied_amount', 'return_type']);
    assert.deepEqual(movedUnasked(before, { ...done, returnType: 1 }, 'exchange-refund'), [], 'an exchange turned into a refund may change its type');
    assert.deepEqual(movedUnasked(before, { ...before, refunded: true, expectedRefundAmount: 1 }, 'return'), ['refunded', 'expected_refund_amount']);
    // the row's description
    const judged = judge('refund', order());
    const d = describeAgree({ before, after: done, judged, kind: 'refund' });
    assert.deepEqual(d.status, { before: 1, beforeName: '待商家审核', after: 4, afterName: '售后已完成' });
    assert.deepEqual(d.refund.shown, { value: 12.34, text: '12.34', source: 'expected_refund_amount' });
    assert.deepEqual([d.refund.feeMatchesShown, d.refund.refunded, d.refund.refundStatus], [true, { before: false, after: true }, { before: 0, after: 2 }]);
    assert.deepEqual(d.actions, { before: ['REFUND_ONLY_OPERATION_REFUND', 'REFUND_ONLY_OPERATION_REJECT', 'REFUND_ONLY_OPERATION_DELAY_HANDLE'], after: null });
    assert.equal(describeAgree({ before, after: stateOf(order({ status: 4, refund_fee: 99 })), judged, kind: 'refund' }).refund.feeMatchesShown, false);
    assert.equal(describeAgree({ before, after: stateOf(order({ status: 4, refund_fee: 0 })), judged, kind: 'refund' }).refund.feeMatchesShown, false, 'a fee of 0 is not the promised amount');
    assert.equal(describeAgree({ before, after: stateOf(nothingOrder()), judged, kind: 'refund' }).refund.feeMatchesShown, null);
    assert.equal('refund' in describeAgree({ before, after: done, judged: { ...judged, kind: 'return' }, kind: 'return' }), false);
    // the platform's no inside an ok answer
    assert.equal(refusalOf({ success: false, message: '不能退款' }), '不能退款');
    assert.equal(refusalOf({ success: false }), '(no message)');
    assert.equal(refusalOf({ success: false, msg: '无权限' }), '无权限');
    assert.equal(refusalOf({ success: false, message: '', msg: 'm' }), 'm');
    assert.equal(refusalOf({ success: false, message: 5, msg: 'm' }), 'm');
    assert.match(refusalOf({ reject_dialog: { title: '确认', content: '内容' } }), /second confirmation \(reject_dialog: 确认 — 内容\); this tool never presses 继续/);
    for (const fine of [null, undefined, {}, { success: true }, { success: 'false' }, [], 'x']) assert.equal(refusalOf(fine), null, JSON.stringify(fine));
});
function nothingOrder() {
    return order({ status: 4, refund_fee: undefined });
}

test('addressesOf / chooseAddress / messageOf / addressSummary: the page\'s selection (the first record; the select is open only when its code is CPartner), the record\'s parts, the 60-character message', () => {
    const rows = addressesOf([ADDRESS, ADDRESS_2]);
    assert.deepEqual(rows.map((r) => [r.recordId, r.recordVersion, r.whCode]), [[7001, 3, 'WH-A'], [7002, 5, 'CPartner']]);
    assert.equal(rows[0].street, '虚构路 1 号');
    assert.equal(JSON.stringify(rows).includes('SELLER-ID-0001'), false, 'the seller\'s id is not carried');
    assert.deepEqual(addressQuery(ID), { pageSize: 200, pageIndex: 1, returnsId: ID });
    assert.equal(ADDRESS_PATH, 'edith:/after_sales/seller_address');
    // the first record is the page's default; the select is locked unless it is CPartner's
    assert.deepEqual([chooseAddress(rows).record.recordId, chooseAddress(rows).locked], [7001, true]);
    assert.match(chooseAddress(rows, 7002).conflict, /locks the return address of this order.*only address 7001 is sent/);
    assert.equal(chooseAddress(rows, 7001).record.recordId, 7001);
    assert.match(chooseAddress(rows, 9).conflict, /address 9 is not among the 2 return address\(es\).*ids: 7001, 7002/);
    const open = addressesOf([ADDRESS_2, ADDRESS]);
    assert.deepEqual([chooseAddress(open).record.recordId, chooseAddress(open).locked], [7002, false]);
    assert.equal(chooseAddress(open, 7001).record.recordId, 7001, 'the select is open for CPartner');
    assert.match(chooseAddress([]).conflict, /lists no return address/);
    // the message: the record's own text by default, at most 60
    assert.equal(messageOf(undefined, rows[0]), '请使用顺丰寄回');
    assert.equal(messageOf('自己的话', rows[0]), '自己的话');
    assert.equal(messageOf('', rows[0]), '', 'an empty message is the seller\'s choice, not the default');
    assert.equal(messageOf('字'.repeat(60), rows[0]).length, 60);
    assert.throws(() => messageOf('字'.repeat(61), rows[0]), usage);
    // the platform's own prefill is not cut by the typed box's 60; a text of another kind (over 200) is not sent to a buyer
    assert.equal(messageOf(undefined, { toUserDescription: '字'.repeat(120) }).length, 120);
    assert.equal(messageOf(undefined, { toUserDescription: '字'.repeat(200) }).length, 200);
    assert.throws(() => messageOf(undefined, { toUserDescription: '字'.repeat(201) }), (e) => mismatch(e) && /give --message/.test(e.message));
    assert.equal(assertWriteRequest(post(auditPath(ID), { ...agreeBody('return', ID, { updateAt: T0, address: addressesOf([ADDRESS])[0], message: '字'.repeat(120) }) }), 'aftersale.audit.agree_return').id, 'aftersale.audit.agree_return');
    assert.deepEqual(addressSummary(rows[0]), { recordId: 7001, recordVersion: 3, whCode: 'WH-A', parts: ['receiverName', 'receiverPhone', 'street', 'province', 'city', 'district', 'address'] });
    // strict about the list and the rows
    assert.throws(() => addressesOf(undefined), mismatch);
    assert.throws(() => addressesOf({}), mismatch);
    assert.deepEqual(addressesOf([]), []);
    // the answer's `total` is not a count (it was 0 beside one row, read live): only a full page is refused, because the list may go on
    assert.equal(addressesOf(Array.from({ length: 199 }, (_, i) => ({ ...ADDRESS, sellerAddressRecordId: i + 1 }))).length, 199);
    assert.throws(() => addressesOf(Array.from({ length: 200 }, (_, i) => ({ ...ADDRESS, sellerAddressRecordId: i + 1 }))), (e) => mismatch(e) && /a full page of 200 rows/.test(e.message));
    for (const bad of ['x', null, [], 5]) assert.throws(() => addressesOf([bad]), (e) => mismatch(e) && /row 1 is not an object/.test(e.message), JSON.stringify(bad));
    assert.equal(addressesOf([{ ...ADDRESS, version: 0 }])[0].recordVersion, 0, 'version 0 is a version');
    for (const [row, why] of [
        ['x', 'a row that is a text'], [{ ...ADDRESS, sellerAddressRecordId: '7001' }, 'a text id'], [{ ...ADDRESS, sellerAddressRecordId: 0 }, 'id 0'], [{ ...ADDRESS, version: undefined }, 'no version'],
        [{ ...ADDRESS, version: -1 }, 'negative version'], [{ ...ADDRESS, code: '' }, 'empty code'], [{ ...ADDRESS, contactName: ' ' }, 'blank contact'], [{ ...ADDRESS, phone: undefined }, 'no phone'],
        [{ ...ADDRESS, address: '' }, 'no address'], [{ ...ADDRESS, provinceName: undefined }, 'no province'], [{ ...ADDRESS, cityName: undefined }, 'no city'], [{ ...ADDRESS, countyName: undefined }, 'no county'],
        [{ ...ADDRESS, fullAddress: undefined }, 'no full address'], [{ ...ADDRESS, townName: undefined }, 'no town text'], [{ ...ADDRESS, townName: null }, 'null town'],
        [{ ...ADDRESS, toUserDescription: 5 }, 'a description that is not text'],
    ]) assert.throws(() => addressesOf([row]), mismatch, why);
    assert.throws(() => addressesOf([ADDRESS, ADDRESS]), (e) => mismatch(e) && /listed twice/.test(e.message));
    assert.equal(addressesOf([{ ...ADDRESS, toUserDescription: undefined }])[0].toUserDescription, '');
    assert.equal(addressesOf([{ ...ADDRESS, townName: '' }])[0].town, '');
});

// ════════ the registry holds each write to the page's request ════════

const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body) });

test('the registry: aftersale.audit.agree_refund is exactly {audit_result: 200, returns_id, ship_needed: 0, update_at} on the path of the same id; anything else is refused before it is sent', () => {
    const good = { audit_result: 200, returns_id: ID, ship_needed: 0, update_at: T0 };
    assert.equal(assertWriteRequest(post(auditPath(ID), good), 'aftersale.audit.agree_refund').id, 'aftersale.audit.agree_refund');
    assert.equal(assertWriteRequest(post(auditPath(ID), JSON.stringify(good)), 'aftersale.audit.agree_refund').id, 'aftersale.audit.agree_refund');
    for (const [bad, why, re] of [
        [{ ...good, audit_result: 500 }, 'the refusal\'s value', /audit_result must be 200/], [{ ...good, audit_result: '200' }, 'a text result', /audit_result must be 200/], [{ ...good, ship_needed: 1 }, 'the return form', /ship_needed must be 0/],
        [{ ...good, ship_needed: -1 }, 'the refusal\'s shipNeeded', /ship_needed must be 0/], [{ ...good, returns_id: 'R9000000000000002' }, 'another order in the body', /the id in the path/],
        [{ ...good, returns_id: 'a b' }, 'an id with a space', /returns_id must be/], [{ ...good, returns_id: 7 }, 'a number id', /returns_id must be/],
        [{ ...good, update_at: null }, 'no lock time', /update_at must be/], [{ ...good, update_at: Math.floor(T0 / 1000) }, 'a lock time in seconds', /update_at must be/],
        [{ ...good, update_at: `${T0}` }, 'a lock time as text', /update_at must be/], [{ ...good, update_at: 0 }, 'zero', /update_at must be/],
        [{ ...good, ignore_warning: false }, 'a warning flag', /continue \/ bypass flag/], [{ ...good, ignoreWarning: true }, 'the camelCase flag', /continue \/ bypass flag/],
        [{ ...good, confirm_delivery: true }, 'a delivery flag', /continue \/ bypass flag/], [{ ...good, force: true }, 'force', /continue \/ bypass flag/], [{ ...good, skip_check: 1 }, 'skip', /continue \/ bypass flag/],
        [{ ...good, bypass_express_no_verification: true }, 'bypass', /continue \/ bypass flag/], [{ ...good, ignore_notice: true }, 'ignore_notice', /continue \/ bypass flag/],
        [{ ...good, goods: [] }, 'a key of the receipt call', /goods/], [{ ...good, reason: 10100 }, 'a key of the refusal', /reason/], [{ audit_result: 200, returns_id: ID, ship_needed: 0 }, 'no lock', /update_at must be/],
    ]) assert.throws(() => assertWriteRequest(post(auditPath(ID), bad), 'aftersale.audit.agree_refund'), (e) => refused(e) && re.test(e.message), why);
    // camelCase is not the wire
    assert.throws(() => assertWriteRequest(post(auditPath(ID), { auditResult: 200, returnsId: ID, shipNeeded: 0, updateAt: T0 }), 'aftersale.audit.agree_refund'), refused);
    // the lock time is 13 digits: the edges of that
    for (const [ms, passes] of [[1e12, true], [1e12 - 1, false], [1e14 - 1, true], [1e14, false], [T0 + 0.5, false]]) {
        const body = { ...good, update_at: ms };
        if (passes) assert.equal(assertWriteRequest(post(auditPath(ID), body), 'aftersale.audit.agree_refund').id, 'aftersale.audit.agree_refund', String(ms));
        else assert.throws(() => assertWriteRequest(post(auditPath(ID), body), 'aftersale.audit.agree_refund'), refused, String(ms));
    }
    // the path: another id segment's shape, extra segments, a query, the wrong method
    for (const path of [`${BASE}/audit/a b`, `${BASE}/audit/${ID}/x`, `${BASE}/audit/default-address/v1`, `${BASE}/audit/`, `${BASE}/audit_with_dialog/${ID}`, `${BASE}/audit`]) {
        assert.throws(() => assertWriteRequest(post(path, good), 'aftersale.audit.agree_refund'), refused, path);
    }
    assert.throws(() => assertWriteRequest(post(`${auditPath(ID)}?x=1`, good), 'aftersale.audit.agree_refund'), refused, 'a query the page does not send');
    assert.throws(() => assertWriteRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${auditPath(ID)}` }, 'aftersale.audit.agree_refund'), refused);
    assert.throws(() => assertWriteRequest(post(auditPath(ID), undefined), 'aftersale.audit.agree_refund'), refused);
    assert.throws(() => assertWriteRequest(post(auditPath(ID), [good]), 'aftersale.audit.agree_refund'), refused, 'a list body');
    assert.throws(() => assertWriteRequest(post(auditPath(ID), 'not json'), 'aftersale.audit.agree_refund'), refused);
    // the paths of the other writes of the family are not this one's
    for (const p of [TRANSFER, receptionPath(ID), `${BASE}/delay/handle`]) assert.throws(() => assertWriteRequest(post(p, good), 'aftersale.audit.agree_refund'), refused, p);
});

test('the registry: transfer and reception_v2 are exactly {returns_id, goods: []} (the receipt\'s path carries the same id); a goods list is a partial refund and is refused', () => {
    const good = { returns_id: ID, goods: [] };
    assert.equal(assertWriteRequest(post(TRANSFER, good), 'aftersale.transfer.exchange_to_refund').id, 'aftersale.transfer.exchange_to_refund');
    assert.equal(assertWriteRequest(post(receptionPath(ID), good), 'aftersale.reception.confirm_refund').id, 'aftersale.reception.confirm_refund');
    for (const [id, path] of [['aftersale.transfer.exchange_to_refund', TRANSFER], ['aftersale.reception.confirm_refund', receptionPath(ID)]]) {
        for (const [bad, why] of [
            [{ returns_id: ID, goods: [{ sku_id: 'S1', count: 1 }] }, 'a goods list'], [{ returns_id: ID }, 'no goods'], [{ returns_id: ID, goods: null }, 'goods null'], [{ returns_id: ID, goods: {} }, 'goods an object'],
            [{ goods: [] }, 'no id'], [{ returns_id: 'a b', goods: [] }, 'a bad id'], [{ returnsId: ID, goods: [] }, 'camelCase'], [{ ...good, update_at: T0 }, 'a lock the page does not send here'],
            [{ ...good, ignore_warning: true }, 'a flag'], [{ ...good, confirm_delivery: true }, 'a delivery flag'], [{ ...good, audit_result: 200 }, 'the audit\'s key'], [{ ...good, refund_amount: 12.34 }, 'an amount'],
        ]) assert.throws(() => assertWriteRequest(post(path, bad), id), refused, `${id}: ${why}`);
        for (const flagged of [{ ...good, ignore_warning: true }, { ...good, confirm_delivery: true }, { ...good, force: true }, { ...good, bypass_express_no_verification: true }]) {
            assert.throws(() => assertWriteRequest(post(path, flagged), id), (e) => refused(e) && /continue \/ bypass flag/.test(e.message), `${id}: ${Object.keys(flagged).pop()}`);
        }
        assert.throws(() => assertWriteRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${path}` }, id), refused);
        assert.throws(() => assertWriteRequest(post(path, undefined), id), refused);
    }
    // the receipt call's path id is the body's; its segment shape is held
    assert.throws(() => assertWriteRequest(post(receptionPath('R9000000000000002'), good), 'aftersale.reception.confirm_refund'), (e) => refused(e) && /the id in the path/.test(e.message));
    for (const id of ['%20;x', 'ab', 'a b c d e f', 'x'.repeat(40), 'ok1234;rm', 'ok1234%2Fx']) {
        assert.throws(() => assertWriteRequest(post(receptionPath(id), { returns_id: id, goods: [] }), 'aftersale.reception.confirm_refund'), (e) => refused(e) && /returns_id must be/.test(e.message), id);
    }
    for (const p of [`${BASE}/returns/reception_v2`, `${BASE}/returns/a/b/reception_v2`, `${BASE}/returns/${ID}/reception/reject`, `${BASE}/returns/${ID}/reception/delay`, `${BASE}/returns/${ID}/reception`]) {
        assert.throws(() => assertWriteRequest(post(p, good), 'aftersale.reception.confirm_refund'), refused, p);
    }
    assert.throws(() => assertWriteRequest(post(`${TRANSFER}/x`, good), 'aftersale.transfer.exchange_to_refund'), refused);
    // not each other's
    assert.throws(() => assertWriteRequest(post(TRANSFER, good), 'aftersale.reception.confirm_refund'), refused);
    assert.throws(() => assertWriteRequest(post(receptionPath(ID), good), 'aftersale.transfer.exchange_to_refund'), refused);
});

test('the registry: aftersale.audit.agree_return is the audit with the seller\'s address — ship_needed 1, the sixteen keys, the parts a record gives; the refund body is not it and it is not the refund', () => {
    const rec = addressesOf([ADDRESS])[0];
    const good = agreeBody('return', ID, { updateAt: T0, address: rec, message: '留言' });
    assert.equal(assertWriteRequest(post(auditPath(ID), good), 'aftersale.audit.agree_return').id, 'aftersale.audit.agree_return');
    assert.equal(assertWriteRequest(post(auditPath(ID), { ...good, town: '' , audit_message: '' }), 'aftersale.audit.agree_return').id, 'aftersale.audit.agree_return', 'an empty town and an empty message are the page\'s');
    assert.equal(assertWriteRequest(post(auditPath(ID), { ...good, seller_address_record_id: 1, seller_address_record_version: 0 }), 'aftersale.audit.agree_return').id, 'aftersale.audit.agree_return', 'record id 1 and version 0 are values');
    assert.equal(assertWriteRequest(post(auditPath(ID), { ...good, audit_message: '字'.repeat(200) }), 'aftersale.audit.agree_return').id, 'aftersale.audit.agree_return', 'the platform\'s own prefill is sent as it is, up to 200');
    assert.throws(() => assertWriteRequest(post(auditPath(ID), { ...good, seller_address_record_id: 0 }), 'aftersale.audit.agree_return'), refused);
    for (const [bad, why, re] of [
        [{ ...good, ship_needed: 0 }, 'the refund form', /ship_needed must be 1/], [{ ...good, audit_result: 500 }, 'the refusal', /audit_result must be 200/], [{ ...good, receiver_name: '' }, 'no name', /receiver_name must be/],
        [{ ...good, receiver_phone: null }, 'no phone', /receiver_phone must be/], [{ ...good, street: ' ' }, 'a blank street', /street must be/], [{ ...good, province: undefined }, 'no province', /province must be/],
        [{ ...good, wh_code: '' }, 'no warehouse code', /wh_code must be/], [{ ...good, town: null }, 'a null town', /town must be a text/], [{ ...good, audit_message: 5 }, 'a message that is a number', /audit_message must be a text/],
        [{ ...good, audit_message: '字'.repeat(201) }, 'a message over 200', /not seen above 200/], [{ ...good, seller_address_record_id: '7001' }, 'a text record id', /seller_address_record_id/],
        [{ ...good, seller_address_record_version: -1 }, 'a negative version', /seller_address_record_version/], [{ ...good, update_at: Math.floor(T0 / 1000) }, 'seconds', /update_at must be/],
        [{ ...good, returns_id: 'R9000000000000002' }, 'another order', /the id in the path/], [{ ...good, ignore_warning: false }, 'a flag', /continue \/ bypass flag/],
        [{ ...good, goods: [] }, 'a key of the receipt call', /goods/], [{ ...good, sellerId: 'S' }, 'a key the page never sends', /sellerId/],
    ]) assert.throws(() => assertWriteRequest(post(auditPath(ID), bad), 'aftersale.audit.agree_return'), (e) => refused(e) && re.test(e.message), why);
    // the two writes of one path refuse each other's body
    assert.throws(() => assertWriteRequest(post(auditPath(ID), good), 'aftersale.audit.agree_refund'), refused);
    assert.throws(() => assertWriteRequest(post(auditPath(ID), { audit_result: 200, returns_id: ID, ship_needed: 0, update_at: T0 }), 'aftersale.audit.agree_return'), refused);
    assert.throws(() => assertWriteRequest(post(TRANSFER, good), 'aftersale.audit.agree_return'), refused);
});

test('the registry entries: money for the three refunds, buyer-contact for the return; none can be undone; each is read back by `aftersale`; none is a registered read; all are signed as the after-sales app', () => {
    for (const [id, risk] of [['aftersale.audit.agree_refund', RISK.MONEY], ['aftersale.transfer.exchange_to_refund', RISK.MONEY], ['aftersale.reception.confirm_refund', RISK.MONEY], ['aftersale.audit.agree_return', RISK.BUYER_CONTACT]]) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method], [risk, null, 'aftersale', null, 'POST'], id);
        assert.equal(isReadRequest('POST', e.path.replace('*', 'x'), '{}'), false, id);
        assert.match(e.note, /没有撤销|只能后续协商修改/, id);
        assert.ok(e.evidence.length > 100, id);
    }
    assert.equal(profileForPath(auditPath(ID)).appId, 'fulfillmentaftersaleark');
    assert.equal(profileForPath(TRANSFER).appId, 'fulfillmentaftersaleark');
    assert.equal(profileForPath(receptionPath(ID)).appId, 'fulfillmentaftersaleark');
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.audit.agree_refund', 'aftersale.transfer.exchange_to_refund', 'aftersale.reception.confirm_refund', 'aftersale.audit.agree_return']);
});

// ════════ the command ════════

test('preview: the exact request of each kind, nothing read, nothing sent; the audit forms show null for what is read at --execute', async () => {
    for (const [kind, url, body, id, risk] of [
        ['refund', `https://ark.xiaohongshu.com${auditPath(ID)}`, { audit_result: 200, returns_id: ID, ship_needed: 0, update_at: null }, 'aftersale.audit.agree_refund', 'money'],
        ['exchange-refund', `https://ark.xiaohongshu.com${TRANSFER}`, { returns_id: ID, goods: [] }, 'aftersale.transfer.exchange_to_refund', 'money'],
        ['receive-refund', `https://ark.xiaohongshu.com${receptionPath(ID)}`, { returns_id: ID, goods: [] }, 'aftersale.reception.confirm_refund', 'money'],
    ]) {
        const x = await run({ kind }, {});
        assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall, x.r.write.id, x.r.write.risk, x.r.write.undo, x.out.exitCode], [0, false, 'PREVIEW_ONLY', id, risk, null, 0], kind);
        assert.deepEqual(x.it.request, { method: 'POST', url, headers: { 'Content-Type': 'application/json;charset=UTF-8' }, body }, kind);
        assert.equal('undo' in x.it, false);
        assert.match(x.r.note, /nothing was read or sent.*cannot be undone/, kind);
        assert.match(x.r.moves, /^MONEY/);
        assert.match(x.r.units.refundFeeCents, /^分 \(元 × 100/);
    }
    const ret = await run({ kind: 'return' }, {});
    assert.equal(ret.h.seen.length, 0);
    assert.equal(ret.it.request.body.receiver_name, null);
    assert.equal(ret.it.request.body.ship_needed, 1);
    assert.match(ret.r.moves, /^nothing/);
});

test('execute refund: list, detail, ONE POST {audit_result, returns_id, ship_needed, update_at} as the page sends it, detail again → VERIFIED_SUCCESS; the refund is held to the amount the page promised; no undo', async () => {
    const { r, it, h, st, out } = await run({ kind: 'refund', execute: true }, {});
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, `POST audit/${ID}`, DETAIL]);
    const q = new URLSearchParams(h.seen[0].search);
    assert.deepEqual([q.get('keywords'), q.get('page'), q.get('number'), q.getAll('goods_source[]')], [ID, '1', '20', ['1', '2']]);
    const sent = h.seen[2];
    assert.equal(sent.rawBody, JSON.stringify({ audit_result: 200, returns_id: ID, ship_needed: 0, update_at: T0 + 1000 }), 'the bytes of the page\'s request: the order\'s own update time, in the page\'s key order');
    assert.equal('bill-type' in sent.headers, false, 'the after-sales wrapper does not send bill-type');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, ID, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'status', 'refunded', 'refundFeeCents']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.state.status, { before: 1, after: 4 });
    assert.deepEqual(it.state.refund, { shown: 12.34, refundFee: { before: 0, after: 12.34, refundInfoAfter: 12.34 }, units: '元' });
    assert.equal(it.readBack.info.refund.feeMatchesShown, true);
    assert.deepEqual(it.readBack.info.actions.after, null);
    assert.equal(it.readBack.info.button.code, 'REFUND_ONLY_OPERATION_REFUND');
    assert.equal('undo' in it, false);
    assert.equal('recheck' in it, false);
    assert.equal(it.answer.ok, true);
    assert.equal(h.notes.some((n) => /\[WRITE\] MONEY — a refund that cannot be undone/.test(n)), true);
    assert.equal(h.notes.filter((n) => /^\[CONFIRM\] R9000000000000001: 同意退款 — refunds 12\.34 元 \(expected_refund_amount\)$/.test(n)).length, 1, 'the amount and its source are in the log before the send');
    assert.deepEqual(it.state.pageWarnings.length, 1);
});

test('execute receive-refund and exchange-refund: the receipt call / the transfer, ONE request with {returns_id, goods: []}; the exchange\'s refund is held to exchange_transfer_return_price', async () => {
    const rec = await run({ kind: 'receive-refund', execute: true }, { ord: order({ status: 3, return_type: 1, actions: RECEIVE_BUTTONS }) });
    assert.deepEqual(seq(rec.h), ['GET returns/v3', DETAIL, `POST returns/${ID}/reception_v2`, DETAIL]);
    assert.equal(rec.h.seen[2].rawBody, JSON.stringify({ returns_id: ID, goods: [] }));
    assert.deepEqual([rec.it.outcome, rec.out.exitCode, rec.st.writes.length, rec.it.readBack.matched], ['VERIFIED_SUCCESS', 0, 1, ['returnsId', 'status', 'refunded', 'refundFeeCents']]);
    assert.ok(rec.it.state.pageWarnings.some((w) => /确认收货/.test(w)));
    const ex = await run({ kind: 'exchange-refund', execute: true }, { ord: order({ status: 3, return_type: 2, exchange_transfer_return_price: 30, actions: EXCHANGE_BUTTONS }) });
    assert.deepEqual(seq(ex.h), ['GET returns/v3', DETAIL, 'POST returns/transfer', DETAIL]);
    assert.equal(ex.h.seen[2].rawBody, JSON.stringify({ returns_id: ID, goods: [] }));
    assert.deepEqual([ex.it.outcome, ex.it.state.refund.shown, ex.it.state.refund.refundFee.after], ['VERIFIED_SUCCESS', 30, 30]);
});

test('nothing is sent unless the platform offers the button and the page\'s rule sends the order through this kind: no buttons, another kind\'s, blocked, crab, a reimbursement window, a list and a detail that disagree, an unknown id → STATE_CONFLICT, no POST', async () => {
    const cases = [
        [{ kind: 'refund' }, { ord: order({ status: 4, actions: undefined }) }, /sent no action buttons/, 'finished'],
        [{ kind: 'refund' }, { ord: order({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝')] }) }, /does not offer 「同意退款」/, 'no such button'],
        [{ kind: 'refund' }, { ord: order({ actions: [act('REFUND_ONLY_OPERATION_REFUND', '同意退款', true, { hint: '买家处理中' })] }) }, /disabled \(blocked\): 买家处理中/, 'blocked'],
        [{ kind: 'receive-refund' }, { ord: order() }, /through --kind refund, not --kind receive-refund/, 'the page would use another kind'],
        [{ kind: 'refund' }, { ord: order({ biz_identity: 'crab' }) }, /cross-border \(crab\)/, 'crab'],
        [{ kind: 'refund' }, { ord: order({ new_reimbursement_window: true, promise_ship_fee: true }) }, /freight-reimbursement window open/, 'reimbursement'],
        [{ kind: 'refund' }, { ord: order({ expected_refund_amount: 0, applied_amount: 0 }) }, /nothing to refund/, 'nothing to refund'],
        [{ kind: 'refund' }, { listRows: [] }, /the after-sales list has no order R9000000000000001/, 'unknown id'],
        [{ kind: 'refund' }, { listRows: [{ ...rowOf(order()), status: 3 }] }, /list row and the detail disagree on status/, 'disagree on status'],
        [{ kind: 'refund' }, { listRows: [{ ...rowOf(order()), update_at: T0 + 5 }] }, /disagree on update_at/, 'disagree on update_at'],
        [{ kind: 'refund' }, { listRows: [{ ...rowOf(order()), applied_amount: 99 }] }, /disagree on applied_amount/, 'disagree on the amount'],
        [{ kind: 'return' }, { ord: order({ actions: REFUND_BUTTONS }) }, /does not offer 「同意退货/, 'return with a refund button'],
    ];
    for (const [opts, cfg, re, why] of cases) {
        const { it, st, h, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        assert.equal(h.seen.every((s) => s.method === 'GET'), true, why);
    }
    const unknown = await run({ kind: 'refund', execute: true }, { listRows: [] });
    assert.deepEqual(seq(unknown.h), ['GET returns/v3'], 'the detail of an unknown id is a server error: it is not asked');
});

test('what cannot be read is refused before sending (FAILED, not sent), never guessed: a button with no blocked flag, a lock time in seconds, an amount not stated, a status 14 of unknown history, an unseen identity', async () => {
    const cases = [
        [order({ actions: [{ code: 'REFUND_ONLY_OPERATION_REFUND', text: '同意退款' }] }), /no boolean blocked flag/],
        [order({ update_at: Math.floor(T0 / 1000) }), /not epoch milliseconds/],
        [order({ update_at: undefined }), /no update_at/],
        [order({ biz_identity: 'other' }), /biz_identity is "other"/],
        [order({ new_reimbursement_window: true }), /promise_ship_fee is not stated/],
        [order({ applied_amount: undefined, expected_refund_amount: undefined }), /refund amount the page would show/],
        [order({ status: 14, arbitrate_before_status: undefined, actions: [act('RETURN_ONLY_PLATFORM_INVOLVED_CONFIRM_REFUND')] }), /arbitrate_before_status is not stated/],
    ];
    for (const [ord, re] of cases) {
        const p = platform({ ord });
        const h = harness(p.handler);
        const out = await cmd.run({ id: ID, kind: 'refund', execute: true }, h.ctx);
        const it = out.result.items[0];
        assert.deepEqual([it.outcome, it.notSent, p.st.writes.length, out.exitCode], ['FAILED', true, 0, 1]);
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
    const list = await run({ kind: 'refund', execute: true }, { listRows: [{ returns_id: ID }] });
    assert.deepEqual([list.it.outcome, list.it.notSent, list.st.writes.length], ['FAILED', true, 0]);
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with the order as it is, the reads repeated without re-sending, and the recheck command', async () => {
    const { it, st, h, out } = await run({ kind: 'refund', execute: true }, { effect: 'none' });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, `POST audit/${ID}`, DETAIL, DETAIL, DETAIL, DETAIL]);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.equal(it.readBack.reads, 4);
    assert.deepEqual(it.readBack.mismatched, [
        { field: 'status', requested: 4, observed: 1 }, { field: 'refunded', requested: true, observed: false }, { field: 'refundFeeCents', requested: 1234, observed: 0 },
    ]);
    assert.match(it.detail, /read back differently: status, refunded, refundFeeCents/);
    assert.match(it.recheck, /^xhs aftersale --id R9000000000000001 .*read before sending anything again/);
    assert.equal('undo' in it, false);
});

test('the order completes but the refund is not what the page promised, or not shown refunded → ACCEPTED_UNVERIFIED naming the field (never VERIFIED)', async () => {
    const other = await run({ kind: 'refund', execute: true }, { effect: 'other-fee' });
    assert.equal(other.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(other.it.readBack.mismatched, [{ field: 'refundFeeCents', requested: 1234, observed: 1334 }]);
    assert.equal(other.it.readBack.info.refund.feeMatchesShown, false);
    assert.equal(other.st.writes.length, 1);
    const statusOnly = await run({ kind: 'refund', execute: true }, { effect: 'status-only' });
    assert.equal(statusOnly.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(statusOnly.it.readBack.mismatched.map((m) => m.field), ['refunded', 'refundFeeCents']);
    assert.equal(statusOnly.out.exitCode, 1);
    // an order that does not state refund_fee at all is "not found in the read-back", not a match
    const p = platform({});
    const h = harness((r) => {
        const body = p.handler(r);
        if (r.pathname === detailPath(ID) && p.st.writes.length) { delete body.data.after_sale.refund_fee; delete body.data.extra_info.refund_info.refund_fee; }
        return body;
    });
    const out = await cmd.run({ id: ID, kind: 'refund', execute: true }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(out.result.items[0].readBack.unverified, ['refundFeeCents']);
    assert.match(out.result.items[0].detail, /not found in the read-back: refundFeeCents/);
});

test('the platform\'s no inside an ok answer (data.success false, or a reject_dialog) is read back all the same: nothing changed → FAILED with its words and no undo; the requested state read → OBSERVED_DESIRED_STATE', async () => {
    const failed = await run({ kind: 'exchange-refund', execute: true }, { ord: order({ status: 3, return_type: 2, exchange_transfer_return_price: 30, actions: EXCHANGE_BUTTONS }), effect: 'none', data: { success: false, message: '不能直接退款' } });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: 不能直接退款; the read-back shows the requested state was not reached/);
    assert.equal('undo' in failed.it, false);
    assert.equal(failed.st.writes.length, 1);
    assert.deepEqual(seq(failed.h).slice(0, 4), ['GET returns/v3', DETAIL, 'POST returns/transfer', DETAIL]);
    const dialog = await run({ kind: 'refund', execute: true }, { effect: 'none', data: { reject_dialog: { title: '二次确认', content: '请确认' } } });
    assert.equal(dialog.it.outcome, 'FAILED');
    assert.match(dialog.it.detail, /second confirmation \(reject_dialog: 二次确认 — 请确认\); this tool never presses 继续/);
    assert.equal(dialog.st.writes.length, 1, 'never re-sent');
    const observed = await run({ kind: 'refund', execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(observed.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(observed.it.detail, /failure rows do not mean nothing changed/);
    assert.equal(observed.out.exitCode, 1);
});

test('the platform says no at the top (code -1, success false) → FAILED, not read back, exit 1, ONE request; a lost answer is not re-sent', async () => {
    const { it, h, out, st } = await run({ kind: 'refund', execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, seq(h).length], ['FAILED', 1, 1, 3]);
    assert.match(it.detail, /the platform said no: 无权限/);
    assert.equal('undo' in it, false);
    assert.equal(it.answer.code, -1);
});

test('a detail that lags the write is read again with a wait; the POST is sent once; the read-back failing after the send is ACCEPTED_UNVERIFIED with the recheck command', async () => {
    const lag = await run({ kind: 'refund', execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const down = await run({ kind: 'refund', execute: true }, { readFailsAfter: true });
    assert.deepEqual([down.it.outcome, down.st.writes.length, down.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
    assert.match(down.it.recheck, /xhs aftersale --id/);
});

test('a field that moved unasked (the buyer\'s applied amount) beside the refund → CHANGED_WITH_SIDE_EFFECT, reported', async () => {
    const { it, out } = await run({ kind: 'refund', execute: true }, { effect: 'side' });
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
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ id: ID, kind: 'refund', execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.equal(seen.length, 3);
    assert.equal(seen.filter((s) => s.startsWith('POST')).length, 1);
});

// ── 同意退货 / 同意换货 ──

test('execute return: the order, the address list (the page\'s camelCase query), ONE audit POST with the first record\'s parts, the order read again → VERIFIED_SUCCESS (status 2); the seller\'s address is not in the result', async () => {
    const { r, it, h, st, out } = await run({ kind: 'return', execute: true }, { ord: order({ status: 1, return_type: 1, actions: RETURN_BUTTONS }), addresses: [ADDRESS] });
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, `GET ${ADDRESS_LIST}`, `POST audit/${ID}`, DETAIL]);
    const addr = h.seen[2];
    assert.equal(addr.pathname, ADDRESS_LIST);
    assert.equal(addr.search, `?pageSize=200&pageIndex=1&returnsId=${ID}`, 'camelCase, as the page sends it (transform false), in the page\'s order');
    assert.equal(h.seen[3].rawBody, JSON.stringify({
        returns_id: ID, audit_result: 200, wh_code: 'WH-A', ship_needed: 1, audit_message: '请使用顺丰寄回', receiver_name: '联系人甲', receiver_phone: '13900002222', street: '虚构路 1 号',
        province: '虚构省', city: '虚构市', district: '虚构区', town: '', address: '虚构省虚构市虚构区虚构路 1 号', seller_address_record_id: 7001, seller_address_record_version: 3, update_at: T0 + 1000,
    }));
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.readBack.matched], ['VERIFIED_SUCCESS', 0, 1, ['returnsId', 'status', 'returnRecipient', 'returnPhone', 'returnWhCode']]);
    assert.deepEqual(it.readBack.info.returnAddress, { recipientMatches: true, phoneMatches: true, whCodeMatches: true });
    assert.deepEqual(it.state.status, { before: 1, after: 2 });
    assert.deepEqual(it.state.address, { recordId: 7001, recordVersion: 3, whCode: 'WH-A', parts: ['receiverName', 'receiverPhone', 'street', 'province', 'city', 'district', 'address'], locked: true, listed: 1, messageLength: 7 });
    assert.equal('refund' in it.readBack.info, false);
    assert.equal(out.sensitive, undefined);
    const text = JSON.stringify(r);
    for (const v of PERSONAL_VALUES) assert.equal(text.includes(v), false, v);
    assert.equal(it.request.body.receiver_name.startsWith('(withheld'), true);
    assert.deepEqual([it.request.body.seller_address_record_id, it.request.body.wh_code], [7001, 'WH-A']);
});

test('execute return with --raw: the address is in the request the result shows, the result is marked sensitive; --address-id picks another record only when the page would let the seller; --message replaces the default', async () => {
    const raw = await run({ kind: 'return', execute: true, raw: true, message: '自己的留言' }, { ord: order({ actions: RETURN_BUTTONS }), addresses: [ADDRESS] });
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.it.request.body.receiver_name, '联系人甲');
    assert.equal(raw.it.request.body.audit_message, '自己的留言');
    assert.equal(raw.h.notes.some((n) => /\[RAW\].*return address/.test(n)), true);
    const open = await run({ kind: 'return', execute: true, 'address-id': '7001', raw: true }, { ord: order({ actions: RETURN_BUTTONS }), addresses: [ADDRESS_2, ADDRESS] });
    assert.equal(open.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([open.st.writes[0].body.seller_address_record_id, open.st.writes[0].body.wh_code], [7001, 'CPartner'], 'the warehouse code stays the FIRST record\'s, as the page keeps it');
    const locked = await run({ kind: 'return', execute: true, 'address-id': '7002' }, { ord: order({ actions: RETURN_BUTTONS }), addresses: [ADDRESS, ADDRESS_2] });
    assert.deepEqual([locked.it.outcome, locked.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(locked.it.detail, /locks the return address of this order/);
    const unknown = await run({ kind: 'return', execute: true, 'address-id': '9' }, { ord: order({ actions: RETURN_BUTTONS }), addresses: [ADDRESS] });
    assert.match(unknown.it.detail, /address 9 is not among the 1 return address/);
    const none = await run({ kind: 'return', execute: true }, { ord: order({ actions: RETURN_BUTTONS }), addresses: [] });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(none.it.detail, /lists no return address/);
    const full = Array.from({ length: 200 }, (_, i) => ({ ...ADDRESS, sellerAddressRecordId: i + 1 }));
    const tooMany = await run({ kind: 'return', execute: true }, { ord: order({ actions: RETURN_BUTTONS }), addresses: full });
    assert.deepEqual([tooMany.it.outcome, tooMany.it.notSent, tooMany.st.writes.length], ['FAILED', true, 0]);
    assert.match(tooMany.it.detail, /a full page of 200 rows came back/);
});

test('an order that already shows the refund — completed, refunded, the fee the page would promise — is NO_CHANGE_NEEDED and nothing is sent; anything short of that is the ordinary "no buttons" answer, never a claim', async () => {
    const done = (over = {}) => order({ status: 4, refunded: true, refund_status: 2, refund_fee: 12.34, actions: undefined, ...over });
    for (const kind of ['refund', 'exchange-refund', 'receive-refund']) {
        const ord = kind === 'exchange-refund' ? done({ return_type: 2, exchange_transfer_return_price: 30, refund_fee: 30 }) : done();
        const x = await run({ kind, execute: true }, { ord });
        assert.deepEqual([x.it.outcome, x.out.exitCode, x.r.summary.overall, x.st.writes.length, x.h.seen.length], ['NO_CHANGE_NEEDED', 0, 'NO_CHANGE', 0, 2], kind);
        assert.match(x.it.detail, /already at the requested value; nothing was sent/);
        assert.equal(x.h.notes.some((n) => /\[CONFIRM\]/.test(n)), false, 'nothing is about to go: no confirm line');
        assert.equal(x.h.sleeps.length, 0);
    }
    // a different amount, an order not refunded, a cancelled order, a fee of nothing, amounts that are not stated: none is claimed
    for (const [ord, re, why] of [
        [done({ refund_fee: 10 }), /sent no action buttons/, 'another fee'], [done({ refunded: false }), /sent no action buttons/, 'not refunded'], [done({ status: 5 }), /售后已取消/, 'cancelled'],
        [done({ refund_fee: 0 }), /sent no action buttons/, 'no fee'], [done({ applied_amount: undefined, expected_refund_amount: undefined }), /sent no action buttons/, 'no amounts'],
    ]) {
        const x = await run({ kind: 'refund', execute: true }, { ord });
        assert.deepEqual([x.it.outcome, x.st.writes.length], ['STATE_CONFLICT', 0], why);
        assert.match(x.it.detail, re, why);
    }
    // the return is not a refund: a completed order is "no buttons"
    const ret = await run({ kind: 'return', execute: true }, { ord: done() });
    assert.equal(ret.it.outcome, 'STATE_CONFLICT');
    // the pure function
    assert.deepEqual(alreadyRefunded(stateOf(done())), { amount: { value: 12.34, source: 'expected_refund_amount' }, feeCents: 1234 });
    assert.equal(alreadyRefunded(stateOf(done({ status: 3 }))), null);
    assert.equal(alreadyRefunded(stateOf(done({ refund_fee: 12.35 }))), null);
    assert.equal(alreadyRefunded(stateOf(done({ applied_amount: undefined, expected_refund_amount: undefined }))), null, 'amounts not stated: not a claim and not an error');
    assert.equal(alreadyRefunded(stateOf(done({ refund_fee: 0, expected_refund_amount: 0, applied_amount: 0 }))), null, 'nothing refunded is not a refund');
});

test('return: --message of exactly 60 characters is accepted; an order that is in conflict is not asked for its addresses', async () => {
    const sixty = await run({ kind: 'return', message: '字'.repeat(60) }, {});
    assert.deepEqual([sixty.r.executed, sixty.h.seen.length], [false, 0]);
    const conflict = await run({ kind: 'return', execute: true }, { ord: order({ actions: REFUND_BUTTONS }), addresses: [ADDRESS] });
    assert.equal(conflict.it.outcome, 'STATE_CONFLICT');
    assert.deepEqual(seq(conflict.h), ['GET returns/v3', DETAIL], 'no address list is read for an order that cannot be agreed');
    assert.deepEqual(conflict.st.addressReads, []);
    const blocked = await run({ kind: 'return', execute: true }, { ord: order({ actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN', '同意退货', true)] }), addresses: [ADDRESS] });
    assert.deepEqual([blocked.it.outcome, blocked.st.addressReads.length], ['STATE_CONFLICT', 0]);
});

test('return: the order that does not move to 2 is ACCEPTED_UNVERIFIED; a refund that happened beside it is CHANGED_WITH_SIDE_EFFECT; the platform not changing anything is read back, not re-sent', async () => {
    const both = await run({ kind: 'return', execute: true }, { ord: order({ actions: RETURN_BUTTONS }), effect: 'refund-too' });
    assert.deepEqual([both.it.outcome, both.it.readBack.sideEffects, both.out.exitCode], ['CHANGED_WITH_SIDE_EFFECT', ['refunded'], 1]);
    const none = await run({ kind: 'return', execute: true }, { ord: order({ actions: RETURN_BUTTONS }), effect: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.deepEqual(none.it.readBack.mismatched, [
        { field: 'status', requested: 2, observed: 1 }, { field: 'returnRecipient', requested: 'as sent', observed: 'differs' }, { field: 'returnPhone', requested: 'as sent', observed: 'differs' },
    ]);
    assert.deepEqual(none.it.readBack.unverified, ['returnWhCode'], 'the order states no warehouse code: not found, not a match');
    assert.equal(none.h.sleeps.length, 3);
    // the order moves to 2 but tells the buyer to send the goods to somewhere else → ACCEPTED_UNVERIFIED naming the parts, and no address text is echoed
    const other = await run({ kind: 'return', execute: true }, { ord: order({ actions: RETURN_BUTTONS }), effect: 'other-address' });
    assert.equal(other.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(other.it.readBack.mismatched.map((m) => [m.field, m.observed]), [['returnRecipient', 'differs'], ['returnPhone', 'differs'], ['returnWhCode', 'differs']]);
    assert.deepEqual(other.it.readBack.info.returnAddress, { recipientMatches: false, phoneMatches: false, whCodeMatches: false });
    for (const v of ['另一个人', '13900009999', 'WH-Z', ...PERSONAL_VALUES]) assert.equal(JSON.stringify(other.r).includes(v), false, v);
});

// ── usage, personal data, wiring ──

test('the buyer\'s data is never in the result — not in the preview, not in a conflict, not after a send', async () => {
    const runs = [
        await run({ kind: 'refund' }, {}),
        await run({ kind: 'refund', execute: true }, {}),
        await run({ kind: 'receive-refund', execute: true }, { ord: order({ status: 3, return_type: 1, actions: RECEIVE_BUTTONS }) }),
        await run({ kind: 'refund', execute: true }, { ord: order({ status: 4, actions: undefined }) }),
        await run({ kind: 'refund', execute: true }, { effect: 'none' }),
        await run({ kind: 'return', execute: true }, { ord: order({ actions: RETURN_BUTTONS }) }),
    ];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...PERSONAL_VALUES, 'Item 1 Alpha', 'ORD0001', 'P900000000000001']) assert.equal(text.includes(v), false, v);
    }
});

test('every request of the command is made as fulfillmentaftersaleark, the application of the page (the address list included: its path is not in the path profiles, the app is given)', async () => {
    const p = platform({ ord: order({ actions: RETURN_BUTTONS }) });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
        return t;
    };
    await cmd.run({ id: ID, kind: 'return', execute: true }, h.ctx);
    assert.equal(apps.length, 5);
    assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{ id: '' }, { id: 'a b' }, { id: undefined }, { kind: undefined }, { kind: '' }, { kind: 'both' }, { kind: 'Refund' }, { id: 'R1' }, { kind: 'refund', 'address-id': '7001' },
        { kind: 'refund', message: 'x' }, { kind: 'refund', raw: true }, { kind: 'return', 'address-id': '0' }, { kind: 'return', 'address-id': 'abc' }, { kind: 'return', message: '字'.repeat(61) }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ id: ID, kind: 'refund', ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const noSite = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ id: ID, kind: 'refund', site: '' }, noSite.ctx), usage, 'an empty --site is an unknown site, not the default one (also for a preview)');
    assert.equal(noSite.seen.length, 0);
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        for (const kind of AGREE_KIND_NAMES) {
            const h = harness(() => { throw new Error('nothing should be sent'); });
            h.ctx.env = via.env;
            await assert.rejects(() => cmd.run({ id: ID, kind, execute: true, ...via.opts }, h.ctx), usage, kind);
            assert.deepEqual([h.seen.length, h.notes], [0, []]);
        }
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --transport http is refused; the command is listed with its warning', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-agree'], ['aftersale-agree', '--id', ID], ['aftersale-agree', '--kind', 'refund'], ['aftersale-agree', '--id', ID, '--kind', 'both'], ['aftersale-agree', '--id', ID, '--kind', 'refund', '--bogus'],
            ['aftersale-agree', '--id', ID, '--kind', 'refund', '--address-id', '1']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['aftersale-agree', '--id', ID, '--kind', 'exchange-refund'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { returns_id: ID, goods: [] });
        assert.equal(chrome.count(), 0);
        const http = await cli(['aftersale-agree', '--id', ID, '--kind', 'refund', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        const listed = (await cli(['--help'], {})).stdout;
        assert.match(listed, /\n  aftersale-agree .*MONEY, cannot be undone/);
        assert.match((await cli(['aftersale-agree', '--help'], {})).stdout, /\[MONEY: refunds the buyer, cannot be undone\]/);
    } finally { await chrome.close(); }
});
