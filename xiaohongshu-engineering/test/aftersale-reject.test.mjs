// `aftersale-reject` (the 售后详情页's 「拒绝」 dialog) against a simulated platform. Shapes read live (2026-10-13): the detail's after_sale / extra_info with audit_infos {audit_result,
// audit_reason, audit_description …}, update_at in 13-digit milliseconds, no `actions` on a finished order; the reject-reasons answer {rems_reject_reason_list: [{reject_reason_id,
// reject_reason_name, photo_needed, guidance, linked_operation_list, …}]} — where EVERY reason of the account's two orders read said photo_needed true. The buttons' own shape (blocked, hint)
// is the page code's. What is asserted: the request the page sends (snake_case; the audit form carries the id in the path AND the body, the receipt form in the path only; no
// reject_instruction, no photos, ignore_warning false), that NOTHING is sent unless the platform offers a refuse button and the reason is one of the order's own that needs no photo, what
// is read before and after, the platform's second confirmation (reject_dialog) as a FAILED row that is never answered, that no personal data is in the result, and every outcome that is
// not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import {
    DESCRIPTION_MAX, DESCRIPTION_MIN, FILL_EXPRESS_CODE, REASON_TYPE, REFUSED_STATUSES, REJECT_CODES, REJECT_KINDS, REJECT_KIND_NAMES, checkDescription, checkKind, checkReason, describeReject, dialogOf,
    judgeReason, judgeReject, movedUnasked, observedAfter, rejectBody, rejectPath, requestedAfter, stageOf, unverifiableOf,
} from '../src/ark/aftersale-reject.mjs';
import { readOrderState } from '../src/ark/aftersale-action-state.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/aftersale-reject.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, harness, mismatch, ok, session, usage } from './support/http-harness.mjs';

const BASE = '/api/edith/after-sales';
const LIST = `${BASE}/returns/v3`;
const detailPath = (id) => `${BASE}/returns_v3/${id}`;
const reasonsPath = (id) => `${BASE}/reject-reasons/${id}/v2`;
const auditRejectPath = (id) => `${BASE}/audit_with_dialog/${id}`;
const receiveRejectPath = (id) => `${BASE}/returns/${id}/reception/reject_with_dialog`;
const ID = 'R9000000000000001';
const T0 = Date.parse('2026-10-10T10:00:00+08:00');
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const WORDS = '货物与描述不符，已核对商品，无法同意此次申请';       // 22 characters

const PERSONAL = {
    nick_name: 'BUYER-NICK', user_id: 'USER-ID-0001', return_phone: '13800001111', return_recipient: 'BUYER-NAME', return_address: 'BUYER-ADDRESS-9', desc: 'BUYER-TEXT-XYZ',
    seller_name: 'SHOP-NAME-Q', return_express_no: 'SF0000000001',
};
const act = (code, text = '拒绝', blocked = false, extra = {}) => ({ code, text, blocked, ...extra });
const AUDIT_BUTTONS = Object.freeze([act('REFUND_ONLY_OPERATION_REFUND', '同意退款'), act('REFUND_ONLY_OPERATION_REJECT', '拒绝')]);
const RECEIVE_BUTTONS = Object.freeze([act('RETURN_WAIT_RECEIVE_CONFIRM_REFUND', '已收到货同意退款'), act('RETURN_WAIT_RECEIVE_REJECT', '拒绝')]);
const REASONS = Object.freeze([
    { reject_reason_id: 10120, reject_reason_name: '买家未退回商品', photo_needed: false, guidance: '请先联系买家', linked_operation_list: [{ code: 'TRACING_OPERATION_CONTACT_USER', text: '联系买家', blocked: false }], version: 1 },
    { reject_reason_id: 10170, reject_reason_name: '商品无质量问题', photo_needed: true, guidance: '', proof_examples: [{ title: 't', desc: 'd', image_url: 'http://x' }], linked_operation_list: [], version: 2 },
    { reject_reason_id: 10180, reject_reason_name: '其他原因', photo_needed: false, linked_operation_list: [] },
]);

const order = (over = {}) => ({
    status: 1, return_type: 4, sub_status: 101, update_at: T0 + 1000, time: T0, applied_amount: 12.34, expected_refund_amount: 12.34, refund_fee: 0, refunded: false, refund_status: 0,
    arbitrate_before_status: 0, reason: 10170, actions: AUDIT_BUTTONS, audit: { audit_reason: 0 }, ...over,
});
const common = (o, id) => ({
    returns_id: id, order_id: 'ORD0001', package_id: 'P900000000000001', status: o.status, sub_status: o.sub_status, return_type: o.return_type, time: o.time, update_at: o.update_at,
    applied_amount: o.applied_amount, expected_refund_amount: o.expected_refund_amount, reason: o.reason,
});
const rowOf = (o, id = ID) => ({ ...common(o, id), deadline_for_sort: T0 + 36 * 3_600_000, refund_fee: o.refund_fee, refunded: o.refunded, skus: [{ sku_id: 'd0d0d0d0d0d0d0d0d0d0d001', sku_name: 'Item 1 Alpha' }], ...PERSONAL });
const detailOf = (o, id = ID) => {
    const { actions, audit, ...rest } = o;
    return {
        after_sale: { ...rowOf(rest, id), refund_status: o.refund_status, arbitrate_before_status: o.arbitrate_before_status, ...(actions === undefined ? {} : { actions }) },
        extra_info: {
            progress_nodes: [{ sequence: 1, name: 'node', is_current_node: true, arrived: true, extends_infos: {} }],
            audit_infos: { audit_status: 15, audit_result: 200, audit_create_at: T0, audit_deadline: T0 + 36 * 3_600_000, ...audit },
            refund_info: { refund_fee: o.refund_fee, refund_status: o.refund_status },
        },
    };
};

/**
 * The simulated platform. `effect`: 'declared' (audit: status 9 with audit_reason / audit_description of the request; receive: status 9001), 'none' (ok and nothing), 'arbitrate' (status
 * 14), 'other-reason' (status 9 with another reason id), 'other-words' (status 9 with other words), 'no-audit-fields' (status 9, audit_infos unchanged), 'refund-too' (status 9 and refunded).
 * `reasons` the list (`reasonsAnswer` replaces the whole answer data); `lag`, `answer`, `data`, `listRows`, `readFailsAfter` as in the agree tests.
 */
function platform({ ord = order(), effect = 'declared', lag = 0, answer, data, reasons = REASONS, reasonsAnswer, listRows, readFailsAfter = false } = {}) {
    const st = { order: { ...ord }, old: null, stale: 0, writes: [], reasonReads: [] };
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
        if (r.pathname === reasonsPath(ID)) {
            st.reasonReads.push(r.query);
            return ok(reasonsAnswer ?? { rems_reject_reason_list: reasons });
        }
        if (r.method === 'POST' && [auditRejectPath(ID), receiveRejectPath(ID)].includes(r.pathname)) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            st.old = { ...st.order };
            st.stale = lag;
            const o = st.order;
            if (effect !== 'none') {
                o.status = effect === 'arbitrate' ? 14 : r.pathname === receiveRejectPath(ID) ? 9001 : 9;
                o.update_at += 1000;
                delete o.actions;
                if (r.pathname === auditRejectPath(ID) && effect !== 'no-audit-fields') {
                    o.audit = { audit_reason: effect === 'other-reason' ? 10180 : r.body.reason, audit_description: effect === 'other-words' ? '另一段话，与发送的不同，不是这一次的说明' : r.body.audit_description };
                }
                if (effect === 'refund-too') { o.refunded = true; o.refund_status = 2; }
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
    const out = await cmd.run({ id: ID, kind: 'audit', reason: '10120', description: WORDS, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(`${BASE}/`, '')}`);
const DETAIL = `GET returns_v3/${ID}`;
const REASONS_SEQ = `GET reject-reasons/${ID}/v2`;
const RECEIVE_ORDER = () => order({ status: 3, return_type: 1, actions: RECEIVE_BUTTONS });

// ════════ the pure parts ════════

test('checkKind / checkReason / checkDescription: two forms; a reason is the platform\'s whole-number id; the words are 10–100 characters (trimmed minimum, the box\'s maximum); usage errors say what is asked', () => {
    assert.deepEqual(REJECT_KIND_NAMES, ['audit', 'receive']);
    assert.deepEqual(REJECT_KIND_NAMES.map((k) => REJECT_KINDS[k].write), ['aftersale.audit.reject', 'aftersale.reception.reject']);
    assert.equal(checkKind(' audit '), 'audit');
    for (const bad of [undefined, '', 'both', 'Audit', 3, null]) assert.throws(() => checkKind(bad), (e) => usage(e) && /--kind is required: audit .*receive /.test(e.message), String(bad));
    assert.equal(checkReason('10120'), 10120);
    assert.equal(checkReason(' 7 '), 7);
    assert.equal(checkReason(10120), 10120);
    for (const bad of [undefined, '', '0', '-1', '1.5', 'abc', '10120a', '12345678901', null]) assert.throws(() => checkReason(bad), (e) => usage(e) && /--reason is required/.test(e.message), String(bad));
    assert.deepEqual([DESCRIPTION_MIN, DESCRIPTION_MAX], [10, 100]);
    assert.equal(checkDescription('一二三四五六七八九十'), '一二三四五六七八九十');
    assert.equal(checkDescription('字'.repeat(100)).length, 100);
    assert.throws(() => checkDescription('一二三四五六七八九'), (e) => usage(e) && /9 characters after a trim.*at least 10/.test(e.message));
    assert.throws(() => checkDescription('字'.repeat(101)), (e) => usage(e) && /101 characters.*at most 100/.test(e.message));
    assert.throws(() => checkDescription(`   ${'字'.repeat(9)}   `), usage, 'spaces do not count');
    assert.equal(checkDescription(`  ${'字'.repeat(10)}  `), `  ${'字'.repeat(10)}  `, 'sent as typed: the page sends the box\'s value, not the trimmed one');
    assert.throws(() => checkDescription('😀'.repeat(5)), usage, 'five emoji are five characters, not ten UTF-16 units');
    assert.throws(() => checkDescription('😀'.repeat(51)), usage, 'the box counts UTF-16 units: 102');
    assert.equal(checkDescription('😀'.repeat(10)).length, 20);
    assert.throws(() => checkDescription(undefined), usage);
    assert.throws(() => checkDescription(12345678901234), usage);
});

test('rejectPath / rejectBody: the audit form carries the id in the path AND the body, the receipt form in the path only; no reject_instruction, no photos, ignore_warning false; the page\'s key order', () => {
    assert.equal(rejectPath('audit', ID), `edith:/after-sales/audit_with_dialog/${ID}`);
    assert.equal(rejectPath('receive', ID), `edith:/after-sales/returns/${ID}/reception/reject_with_dialog`);
    assert.deepEqual(rejectBody('audit', ID, { reason: 10120, description: WORDS, updateAt: T0 }),
        { audit_result: 500, returns_id: ID, reason: 10120, audit_description: WORDS, ship_needed: -1, reject_proof_photos: [], update_at: T0, ignore_warning: false });
    assert.deepEqual(Object.keys(rejectBody('audit', ID, { reason: 1, description: WORDS })), ['audit_result', 'returns_id', 'reason', 'audit_description', 'ship_needed', 'reject_proof_photos', 'update_at', 'ignore_warning']);
    assert.equal(rejectBody('audit', ID, { reason: 1, description: WORDS }).update_at, null);
    assert.deepEqual(rejectBody('receive', ID, { reason: 10120, description: WORDS }), { reason: 10120, description: WORDS, reject_proof_photos: [], ignore_warning: false });
    assert.deepEqual(Object.keys(rejectBody('receive', ID, { reason: 1, description: WORDS })), ['reason', 'description', 'reject_proof_photos', 'ignore_warning']);
    for (const bad of ['', 'a b', 'R1', 'R1/../x', 'x'.repeat(33), undefined]) {
        assert.throws(() => rejectPath('audit', bad), usage, String(bad));
        assert.throws(() => rejectBody('receive', bad, { reason: 1, description: WORDS }), usage, String(bad));
    }
    assert.throws(() => rejectPath('nope', ID), usage);
    assert.deepEqual([stageOf(1), stageOf(3), stageOf(9), stageOf(12), stageOf(14)], ['audit', 'receive', 'audit', 'audit', 'audit']);
    assert.deepEqual(REASON_TYPE, { audit: 1, receive: 2 });
    assert.deepEqual(REFUSED_STATUSES, [9, 9001, 14]);
    assert.equal(FILL_EXPRESS_CODE, 'CANCEL_ORDER_AUDIT_REJECT_FILL_EXPRESS');
    assert.deepEqual(Object.entries(REJECT_CODES).filter(([, s]) => s === 'receive').map(([c]) => c), ['RETURN_WAIT_RECEIVE_REJECT', 'EXCHANGE_WAIT_RECEIVE_REJECT']);
});

const stateOf = (o) => readOrderState(detailOf(o), ID);
const judge = (kind, o) => judgeReject({ state: stateOf(o), kind });

test('judgeReject: the dialog\'s button is the server\'s, the stage is the page\'s (status 3 → the receipt), each way out is a named conflict, and what cannot be read is SCHEMA_MISMATCH', () => {
    const j = judge('audit', order());
    assert.deepEqual([j.conflict, j.stage, j.action.code, j.kind, j.alternatives], [undefined, 'audit', 'REFUND_ONLY_OPERATION_REJECT', 'audit', []]);
    const r = judge('receive', RECEIVE_ORDER());
    assert.deepEqual([r.conflict, r.stage, r.action.code], [undefined, 'receive', 'RETURN_WAIT_RECEIVE_REJECT']);
    // every one of the six buttons, at the stage it is drawn for
    for (const [code, stage] of Object.entries(REJECT_CODES)) {
        const status = stage === 'receive' ? 3 : 1;
        assert.equal(judge(stage, order({ status, actions: [act(code)] })).action.code, code, code);
    }
    // finished: no buttons at all
    assert.match(judge('audit', order({ status: 4, actions: undefined })).conflict, /sent no action buttons for this order \(售后已完成, status 4; a finished or cancelled order has none\).*「拒绝」/);
    // no refuse button
    assert.match(judge('audit', order({ actions: [act('REFUND_ONLY_OPERATION_REFUND', '同意退款')] })).conflict, /does not offer 「拒绝」 \(REFUND_ONLY_OPERATION_REJECT \/ .*\) for this order$/);
    // the other flows
    assert.match(judge('audit', order({ actions: [act('REFUND_ONLY_WAIT_AUDIT_REJECT_RECOMMEND', '拒绝')] })).conflict,
        /does not offer 「拒绝」.*; it does carry REFUND_ONLY_WAIT_AUDIT_REJECT_RECOMMEND \(enabled\); the platform offers the refusal through another flow \(REFUND_ONLY_WAIT_AUDIT_REJECT_RECOMMEND: the recommended-solution read/);
    assert.match(judge('audit', order({ return_type: 1, actions: [act('RETURN_WAIT_AUDIT_REJECT_GUIDANCE', '拒绝')] })).conflict, /another flow \(RETURN_WAIT_AUDIT_REJECT_GUIDANCE/);
    // 未发货仅退款: no refuse request exists
    const fill = judge('audit', order({ return_type: 5, actions: [act('CANCEL_ORDER_AUDIT_CONFIRM', '同意退款'), act(FILL_EXPRESS_CODE, '拒绝')] })).conflict;
    assert.match(fill, /CANCEL_ORDER_AUDIT_REJECT_FILL_EXPRESS.*the refuse dialog does not exist for it.*the only way to refuse it is to ship the order \(the shipping command, order-ship, is not built yet\)/);
    // the fill-express button next to a real refuse button does not hide it
    assert.equal(judge('audit', order({ return_type: 5, actions: [act(FILL_EXPRESS_CODE, '拒绝'), act('CANCEL_ORDER_AUDIT_REJECT', '拒绝并上传凭证')] })).action.code, 'CANCEL_ORDER_AUDIT_REJECT');
    // blocked with the platform's words (cut at 160); no flag; an enabled one beside a blocked one
    const blocked = (hint) => judge('audit', order({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝', true, hint === undefined ? {} : { hint })] })).conflict;
    assert.equal(blocked('已被平台介入'), 'the platform shows 「拒绝」 (REFUND_ONLY_OPERATION_REJECT) disabled (blocked): 已被平台介入');
    assert.match(blocked(undefined), /disabled \(blocked\)$/);
    assert.match(blocked('x'.repeat(161)), /blocked\): x{160}…$/);
    assert.match(blocked('x'.repeat(160)), /blocked\): x{160}$/, 'exactly 160 is not cut');
    assert.throws(() => judge('audit', order({ actions: [{ code: 'REFUND_ONLY_OPERATION_REJECT', text: '拒绝' }] })), (e) => mismatch(e) && /no boolean blocked flag/.test(e.message));
    // two enabled refuse buttons of the stage: the first is the one, the second is named
    const two = judge('audit', order({ actions: [act('REFUND_ONLY_OPERATION_REJECT'), act('RETURN_WAIT_AUDIT_REJECT'), act('EXCHANGE_AUDIT_REJECT', '拒绝', true)] }));
    assert.deepEqual([two.action.code, two.alternatives], ['REFUND_ONLY_OPERATION_REJECT', ['RETURN_WAIT_AUDIT_REJECT']]);
    assert.equal(judge('audit', order({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝', true), act('RETURN_WAIT_AUDIT_REJECT', '拒绝', false)] })).action.code, 'RETURN_WAIT_AUDIT_REJECT');
    // the stage the order is in must be the kind asked for
    assert.match(judge('receive', order()).conflict, /through the audit refusal \(--kind audit, 拒绝申请\), not --kind receive/);
    assert.match(judge('audit', RECEIVE_ORDER()).conflict, /through the receipt refusal \(--kind receive, 拒绝收货\), not --kind audit/);
    // a button drawn for the other stage than the order's
    assert.match(judge('audit', order({ status: 1, actions: [act('RETURN_WAIT_RECEIVE_REJECT')] })).conflict, /drawn for the receive stage and the order is in 待商家审核 \(status 1\): they disagree/);
    // a status the dialog was not seen for
    assert.throws(() => judge('audit', order({ status: 12, actions: AUDIT_BUTTONS })), (e) => mismatch(e) && /status 12 \(待商家发货\), which has not been seen/.test(e.message));
    assert.throws(() => judge('audit', order({ status: 14, actions: AUDIT_BUTTONS })), mismatch);
    // the audit form needs the order's update time; the receipt form does not
    assert.throws(() => judge('audit', order({ update_at: undefined })), (e) => mismatch(e) && /no update_at/.test(e.message));
    assert.equal(judge('receive', { ...RECEIVE_ORDER(), update_at: undefined }).conflict, undefined);
    assert.equal(judge('audit', order({ biz_identity: 'crab' })).conflict, undefined, 'the refuse dialog has no cross-border variant: the page sends the same request');
});

test('an audit refusal that is already in place with this reason and these words is NO_CHANGE_NEEDED (nothing sent, no reasons read); other words, another reason, the receipt form and a finished order are not', async () => {
    const refusedOrder = (over = {}) => order({ status: 9, actions: undefined, audit: { audit_reason: 10120, audit_description: WORDS }, ...over });
    for (const status of [9, 9001, 14]) {
        const x = await run({ kind: 'audit', execute: true }, { ord: refusedOrder({ status }) });
        assert.deepEqual([x.it.outcome, x.out.exitCode, x.r.summary.overall, x.st.writes.length, seq(x.h)], ['NO_CHANGE_NEEDED', 0, 'NO_CHANGE', 0, ['GET returns/v3', DETAIL]], String(status));
        assert.match(x.it.detail, /already at the requested value; nothing was sent/);
    }
    for (const [ord, opts, why] of [
        [refusedOrder({ audit: { audit_reason: 10120, audit_description: '别的说明，与这一次发送的不一样，所以不算已经做过' } }), {}, 'other words'],
        [refusedOrder({ audit: { audit_reason: 10180, audit_description: WORDS } }), {}, 'another reason'], [refusedOrder({ audit: { audit_reason: 10120 } }), {}, 'no words'],
        [refusedOrder({ status: 4 }), {}, 'completed, not refused'], [refusedOrder({ status: 1 }), {}, 'not refused'], [refusedOrder(), { kind: 'receive' }, 'the receipt form'],
    ]) {
        const x = await run({ kind: 'audit', execute: true, ...opts }, { ord });
        assert.deepEqual([x.it.outcome, x.st.writes.length], ['STATE_CONFLICT', 0], why);
    }
});

test('judgeReason: the reason must be one the platform lists for the order and must not need proof photos; a photo_needed that is not a boolean is SCHEMA_MISMATCH, not "no"', () => {
    const reasons = [
        { rejectReasonId: 10120, rejectReasonName: '买家未退回商品', photoNeeded: false, linkedOperations: [{ code: 'TRACING_OPERATION_CONTACT_USER' }] },
        { rejectReasonId: 10170, rejectReasonName: '商品无质量问题', photoNeeded: true },
        { rejectReasonId: 10199, rejectReasonName: '没有说明' },
    ];
    const ok1 = judgeReason({ reasons, reasonId: 10120 });
    assert.deepEqual([ok1.conflict, ok1.reason.rejectReasonId], [undefined, 10120]);
    assert.match(judgeReason({ reasons, reasonId: 10170 }).conflict, /^该原因要凭证图片，本命令不支持上传: the reason 10170 \(商品无质量问题\) needs proof photos \(photo_needed true\).*another write/);
    assert.match(judgeReason({ reasons, reasonId: 5 }).conflict, /reason 5 is not one the platform offers for this order \(10120 买家未退回商品; 10170 商品无质量问题; 10199 没有说明\)/);
    assert.match(judgeReason({ reasons: [], reasonId: 5 }).conflict, /it offers none/);
    assert.throws(() => judgeReason({ reasons, reasonId: 10199 }), (e) => mismatch(e) && /does not say whether it needs proof photos/.test(e.message));
    assert.throws(() => judgeReason({ reasons: [{ rejectReasonId: 1, rejectReasonName: 'x', photoNeeded: 'false' }], reasonId: 1 }), mismatch);
});

test('requestedAfter / observedAfter / unverifiableOf / movedUnasked / describeReject: refused means 9, 9001 or 14; the audit form reads the reason and the words back from audit_infos; the receipt form cannot', () => {
    assert.deepEqual(requestedAfter({ kind: 'audit', reasonId: 10120, description: WORDS }, ID), { returnsId: ID, refused: true, reason: 10120, description: 'as sent' });
    assert.deepEqual(requestedAfter({ kind: 'receive', reasonId: 10120, description: WORDS }, ID), { returnsId: ID, refused: true });
    for (const [status, want] of [[9, true], [9001, true], [14, true], [1, false], [3, false], [4, false], [5, false]]) {
        assert.equal(observedAfter(stateOf(order({ status, actions: undefined })), { kind: 'receive' }).refused, want, String(status));
    }
    const audited = stateOf(order({ status: 9, actions: undefined, audit: { audit_reason: 10120, audit_description: WORDS } }));
    assert.deepEqual(observedAfter(audited, { kind: 'audit', description: WORDS }), { returnsId: ID, refused: true, reason: 10120, description: 'as sent' });
    assert.equal(observedAfter(stateOf(order({ status: 9, audit: { audit_reason: 10120, audit_description: 'x' } })), { kind: 'audit', description: WORDS }).description, 'differs');
    assert.equal('description' in observedAfter(stateOf(order({ status: 9, audit: { audit_reason: 10120 } })), { kind: 'audit', description: WORDS }), false, 'a missing text is not a match');
    assert.equal('reason' in observedAfter(stateOf(order({ status: 9, audit: { audit_reason: 'x' } })), { kind: 'audit', description: WORDS }), false);
    assert.deepEqual(unverifiableOf('audit'), []);
    assert.deepEqual(unverifiableOf('receive').map((u) => u.field), ['reason', 'description']);
    const before = stateOf(order());
    assert.deepEqual(movedUnasked(before, audited), []);
    assert.deepEqual(movedUnasked(before, { ...audited, returnType: 1, appliedAmount: 1, refunded: true }), ['return_type', 'applied_amount', 'refunded']);
    const j = judge('audit', order());
    const d = describeReject({ before, after: audited, judged: { ...j }, reason: { rejectReasonId: 10120, rejectReasonName: '买家未退回商品' } });
    assert.deepEqual(d.status, { before: 1, beforeName: '待商家审核', after: 9, afterName: '售后已拒绝' });
    assert.deepEqual([d.refused, d.reason, d.auditInfos], [true, { id: 10120, name: '买家未退回商品', observed: 10120 }, { result: 200, hasDescription: true }]);
    assert.deepEqual(d.actions, { before: ['REFUND_ONLY_OPERATION_REFUND', 'REFUND_ONLY_OPERATION_REJECT'], after: null });
    assert.equal(JSON.stringify(d).includes(WORDS), false, 'the words are not echoed');
});

test('dialogOf: the page reads reject_dialog from err.data or err.data.data and its code from the same places; no dialog is null; texts are cut, the operations are code and text only', () => {
    const dialog = { title: 'T', content: 'C', operations: [{ code: 'A', text: 'a', platform: 'app', extra: 1 }, 'x', { code: 5, text: '' }] };
    assert.deepEqual(dialogOf({ code: 106, data: { reject_dialog: dialog } }), { code: 106, title: 'T', content: 'C', operations: [{ code: 'A', text: 'a' }, { code: null, text: null }] });
    assert.deepEqual(dialogOf({ reject_dialog: dialog, code: 107 }).code, 107);
    assert.deepEqual(dialogOf({ data: { data: { reject_dialog: dialog }, code: 12 } }).code, 12, 'the body\'s data code, as the page reads it');
    assert.equal(dialogOf({ code: 0, data: { reject_dialog: dialog, code: 13 } }).code, 13, 'a 0 falls through, as the page\'s || does');
    assert.equal(dialogOf({ code: 106, data: { reject_dialog: dialog, code: 13 } }).code, 106, 'the body\'s code first');
    assert.equal(dialogOf({ data: { data: { reject_dialog: dialog, code: 13 } } }).code, null, 'a code two levels down is not where the page looks');
    assert.equal(dialogOf({ code: 106, data: { reject_dialog: { content: 'x'.repeat(500) } } }).content.length, 401);
    assert.deepEqual(dialogOf({ data: { reject_dialog: {} } }), { code: null, title: null, content: null, operations: [] });
    for (const none of [null, undefined, {}, { data: {} }, { data: { reject_dialog: 'x' } }, { data: [] }, 'x', { reject_dialog: [] }]) assert.equal(dialogOf(none), null, JSON.stringify(none));
});

// ════════ the registry holds each write to the page's request ════════

const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body) });

test('the registry: aftersale.audit.reject is the page\'s refusal body on audit_with_dialog/<id> — 500, -1, a reason id, 10–100 characters, no photos, ignore_warning false, no reject_instruction', () => {
    const good = rejectBody('audit', ID, { reason: 10120, description: WORDS, updateAt: T0 });
    assert.equal(assertWriteRequest(post(auditRejectPath(ID), good), 'aftersale.audit.reject').id, 'aftersale.audit.reject');
    for (const [bad, why, re] of [
        [{ ...good, audit_result: 200 }, 'the agreement', /audit_result must be 500/], [{ ...good, ship_needed: 0 }, 'the refund\'s ship_needed', /ship_needed must be -1/], [{ ...good, ship_needed: 1 }, 'the return\'s', /ship_needed must be -1/],
        [{ ...good, returns_id: 'R9000000000000002' }, 'another order', /the id in the path/], [{ ...good, returns_id: 'a b' }, 'a bad id', /returns_id must be/],
        [{ ...good, reason: '10120' }, 'a text reason', /reason must be the platform's/], [{ ...good, reason: 0 }, 'reason 0', /reason must be/], [{ ...good, reason: 1.5 }, 'a fractional reason', /reason must be/],
        [{ ...good, reason: undefined }, 'no reason', /reason must be/],
        [{ ...good, audit_description: '一二三四五六七八九' }, 'nine characters', /at least 10/], [{ ...good, audit_description: '字'.repeat(101) }, '101 characters', /at most 100/],
        [{ ...good, audit_description: `    ${'字'.repeat(9)}    ` }, 'spaces', /at least 10/], [{ ...good, audit_description: 12 }, 'a number', /must be a text/],
        [{ ...good, reject_proof_photos: [{ fileId: 'f' }] }, 'a photo', /reject_proof_photos must be \[\]/], [{ ...good, reject_proof_photos: undefined }, 'no list', /reject_proof_photos must be \[\]/],
        [{ ...good, ignore_warning: true }, 'the continue flag', /ignore_warning must be false/], [{ ...good, ignore_warning: undefined }, 'no flag', /ignore_warning must be false/],
        [{ ...good, ignore_warning: 0 }, 'a falsy non-false', /ignore_warning must be false/],
        [{ ...good, update_at: null }, 'no lock', /update_at must be/], [{ ...good, update_at: Math.floor(T0 / 1000) }, 'a lock in seconds', /update_at must be/],
        [{ ...good, reject_instruction: '' }, 'the warning check\'s echo, even empty', /reject_instruction/], [{ ...good, reject_instruction: '警示文案' }, 'the warning text', /reject_instruction/],
        [{ ...good, confirm_delivery: true }, 'a delivery flag', /continue \/ bypass flag/], [{ ...good, ignore_notice: true }, 'ignore_notice', /continue \/ bypass flag/],
        [{ ...good, force: true }, 'force', /continue \/ bypass flag/], [{ ...good, description: WORDS }, 'the receipt form\'s key', /description/],
    ]) assert.throws(() => assertWriteRequest(post(auditRejectPath(ID), bad), 'aftersale.audit.reject'), (e) => refused(e) && re.test(e.message), why);
    assert.equal(assertWriteRequest(post(auditRejectPath(ID), { ...good, audit_description: '字'.repeat(100) }), 'aftersale.audit.reject').id, 'aftersale.audit.reject');
    assert.equal(assertWriteRequest(post(auditRejectPath(ID), { ...good, reason: 1 }), 'aftersale.audit.reject').id, 'aftersale.audit.reject', 'reason 1 is an id');
    for (const [ms, passes] of [[1e12, true], [1e12 - 1, false], [1e14 - 1, true], [1e14, false]]) {
        if (passes) assert.equal(assertWriteRequest(post(auditRejectPath(ID), { ...good, update_at: ms }), 'aftersale.audit.reject').id, 'aftersale.audit.reject', String(ms));
        else assert.throws(() => assertWriteRequest(post(auditRejectPath(ID), { ...good, update_at: ms }), 'aftersale.audit.reject'), refused, String(ms));
    }
    assert.equal(assertWriteRequest(post(auditRejectPath(ID), { ...good, audit_description: '字'.repeat(10) }), 'aftersale.audit.reject').id, 'aftersale.audit.reject');
    for (const p of [`${BASE}/audit_with_dialog/`, `${BASE}/audit_with_dialog/${ID}/x`, `${BASE}/audit/${ID}`, `${BASE}/audit_with_dialog`]) assert.throws(() => assertWriteRequest(post(p, good), 'aftersale.audit.reject'), refused, p);
    assert.throws(() => assertWriteRequest(post(`${auditRejectPath(ID)}?x=1`, good), 'aftersale.audit.reject'), refused);
    assert.throws(() => assertWriteRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${auditRejectPath(ID)}` }, 'aftersale.audit.reject'), refused);
    assert.throws(() => assertWriteRequest(post(auditRejectPath(ID), undefined), 'aftersale.audit.reject'), refused);
    // the agreement's path and body are not the refusal's, and the refusal's are not the agreement's
    assert.throws(() => assertWriteRequest(post(`${BASE}/audit/${ID}`, { audit_result: 200, returns_id: ID, ship_needed: 0, update_at: T0 }), 'aftersale.audit.reject'), refused);
    assert.throws(() => assertWriteRequest(post(`${BASE}/audit/${ID}`, good), 'aftersale.audit.agree_refund'), refused);
});

test('the registry: aftersale.reception.reject is {reason, description, reject_proof_photos: [], ignore_warning: false} on returns/<id>/reception/reject_with_dialog — the id in the path only', () => {
    const good = rejectBody('receive', ID, { reason: 10120, description: WORDS });
    assert.equal(assertWriteRequest(post(receiveRejectPath(ID), good), 'aftersale.reception.reject').id, 'aftersale.reception.reject');
    for (const [bad, why, re] of [
        [{ ...good, returns_id: ID }, 'the id in the body', /returns_id/], [{ ...good, update_at: T0 }, 'a lock the page does not send here', /update_at/], [{ ...good, audit_result: 500 }, 'the audit form\'s key', /audit_result/],
        [{ ...good, audit_description: WORDS }, 'the audit form\'s words key', /audit_description/], [{ ...good, reason: 'x' }, 'a text reason', /reason must be/],
        [{ ...good, description: '短' }, 'short words', /at least 10/], [{ ...good, description: '字'.repeat(101) }, 'long words', /at most 100/], [{ ...good, description: undefined }, 'no words', /must be a text/],
        [{ ...good, reject_proof_photos: ['p'] }, 'a photo', /reject_proof_photos must be \[\]/], [{ ...good, ignore_warning: true }, 'the continue flag', /ignore_warning must be false/],
        [{ ...good, reject_instruction: 'w' }, 'the warning text', /reject_instruction/], [{ ...good, confirm_delivery: true }, 'a delivery flag', /continue \/ bypass flag/],
        [{ ...good, ignoreWarning: true }, 'camelCase', /continue \/ bypass flag/], [{ ...good, bypass_express_no_verification: true }, 'bypass', /continue \/ bypass flag/],
    ]) assert.throws(() => assertWriteRequest(post(receiveRejectPath(ID), bad), 'aftersale.reception.reject'), (e) => refused(e) && re.test(e.message), why);
    for (const id of ['%20;x', 'ab', 'a b c d e f', 'x'.repeat(40), 'ok1234;rm', 'ok1234%2Fx']) {
        assert.throws(() => assertWriteRequest(post(receiveRejectPath(id), good), 'aftersale.reception.reject'), (e) => refused(e) && /letters and digits/.test(e.message), id);
    }
    for (const p of [`${BASE}/returns/reception/reject_with_dialog`, `${BASE}/returns/a/b/reception/reject_with_dialog`, `${BASE}/returns/${ID}/reception/reject`, `${BASE}/returns/${ID}/reception/delay`, `${BASE}/returns/${ID}/reception_v2`]) {
        assert.throws(() => assertWriteRequest(post(p, good), 'aftersale.reception.reject'), refused, p);
    }
    assert.throws(() => assertWriteRequest(post(receiveRejectPath(ID), good), 'aftersale.audit.reject'), refused);
    assert.throws(() => assertWriteRequest(post(receiveRejectPath(ID), good), 'aftersale.delay.receive'), refused);
    assert.throws(() => assertWriteRequest(post(`${BASE}/returns/${ID}/reception/delay`, {}), 'aftersale.reception.reject'), refused);
    assert.throws(() => assertWriteRequest(post(receiveRejectPath(ID), undefined), 'aftersale.reception.reject'), refused);
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com${receiveRejectPath(ID)}`, body: JSON.stringify(good) }, 'aftersale.reception.reject'), refused);
});

test('the registry entries: buyer-contact, no undo, read back by `aftersale`, not registered reads, signed as the after-sales app; reject-warning-check is not registered as anything', () => {
    for (const id of ['aftersale.audit.reject', 'aftersale.reception.reject']) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method], [RISK.BUYER_CONTACT, null, 'aftersale', null, 'POST'], id);
        assert.equal(isReadRequest('POST', e.path.replace('*', 'x'), '{}'), false, id);
        assert.match(e.note, /没有撤销|只能后续协商修改/, id);
        assert.ok(e.evidence.length > 100, id);
    }
    assert.equal(profileForPath(auditRejectPath(ID)).appId, 'fulfillmentaftersaleark');
    assert.equal(profileForPath(receiveRejectPath(ID)).appId, 'fulfillmentaftersaleark');
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.audit.reject', 'aftersale.reception.reject']);
    // the page's warning check takes the seller's typed words and is neither a registered read nor a registered write
    assert.equal(isReadRequest('POST', `${BASE}/reject-warning-check`, JSON.stringify({ returns_id: ID, description: WORDS })), false);
    assert.throws(() => assertWriteRequest(post(`${BASE}/reject-warning-check`, { returns_id: ID, description: WORDS }), 'aftersale.audit.reject'), refused);
    assert.throws(() => assertWriteRequest(post(`${BASE}/reject-warning-check`, { returns_id: ID, description: WORDS }), 'aftersale.reception.reject'), refused);
});

// ════════ the command ════════

test('preview: the exact request of each form, nothing read, nothing sent; the audit form shows null for the update time that is read at --execute', async () => {
    const audit = await run({ kind: 'audit' }, {});
    assert.deepEqual([audit.h.seen.length, audit.r.executed, audit.r.summary.overall, audit.r.write.id, audit.r.write.risk, audit.r.write.undo, audit.out.exitCode], [0, false, 'PREVIEW_ONLY', 'aftersale.audit.reject', 'buyer-contact', null, 0]);
    assert.deepEqual(audit.it.request, {
        method: 'POST', url: `https://ark.xiaohongshu.com${auditRejectPath(ID)}`, headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        body: { audit_result: 500, returns_id: ID, reason: 10120, audit_description: WORDS, ship_needed: -1, reject_proof_photos: [], update_at: null, ignore_warning: false },
    });
    assert.deepEqual(audit.it.cannotVerify, undefined);
    assert.match(audit.r.note, /nothing was read or sent.*cannot be taken back/);
    assert.deepEqual([audit.r.reasonId, audit.r.descriptionLength, audit.r.kind], [10120, 22, 'audit']);
    const receive = await run({ kind: 'receive' }, {});
    assert.equal(receive.h.seen.length, 0);
    assert.deepEqual(receive.it.request.body, { reason: 10120, description: WORDS, reject_proof_photos: [], ignore_warning: false });
    assert.equal(receive.it.request.url, `https://ark.xiaohongshu.com${receiveRejectPath(ID)}`);
    assert.deepEqual(receive.it.cannotVerify.map((c) => c.field), ['reason', 'description']);
});

test('execute audit: list, detail, reasons (type 1), ONE POST as the page sends it, detail again → VERIFIED_SUCCESS; the reason and the words are read back from audit_infos; no undo', async () => {
    const { r, it, h, st, out } = await run({ kind: 'audit', execute: true }, {});
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, REASONS_SEQ, `POST audit_with_dialog/${ID}`, DETAIL]);
    assert.deepEqual(st.reasonReads, [{ returns_id: ID, reject_reason_type: '1' }]);
    assert.equal(h.seen[3].rawBody, JSON.stringify({ audit_result: 500, returns_id: ID, reason: 10120, audit_description: WORDS, ship_needed: -1, reject_proof_photos: [], update_at: T0 + 1000, ignore_warning: false }));
    assert.equal('bill-type' in h.seen[3].headers, false);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, ID, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'refused', 'reason', 'description']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.state, { status: { before: 1, after: 9 }, refused: true, reason: { id: 10120, name: '买家未退回商品', observed: 10120 } });
    assert.equal('undo' in it, false);
    assert.equal('recheck' in it, false);
    assert.equal(JSON.stringify(it.readBack).includes(WORDS), false, 'the words are only in the request');
});

test('execute receive: the receipt refusal (reasons type 2); the platform keeps the reason and words somewhere unknown, so the row is ACCEPTED_UNVERIFIED with what could not be verified named — never VERIFIED', async () => {
    const { it, h, st, out } = await run({ kind: 'receive', execute: true }, { ord: RECEIVE_ORDER() });
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, REASONS_SEQ, `POST returns/${ID}/reception/reject_with_dialog`, DETAIL]);
    assert.deepEqual(st.reasonReads, [{ returns_id: ID, reject_reason_type: '2' }]);
    assert.equal(h.seen[3].rawBody, JSON.stringify({ reason: 10120, description: WORDS, reject_proof_photos: [], ignore_warning: false }));
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'refused']);
    assert.match(it.detail, /sent but not verifiable: reason, description/);
    assert.deepEqual(it.state.status, { before: 3, after: 9001 });
    assert.equal(it.state.refused, true);
});

test('nothing is sent unless the platform offers the dialog and the reason is the order\'s own and needs no photo: finished, no such button, another flow, blocked, the wrong stage, an unknown reason, a reason that needs photos → STATE_CONFLICT, no POST', async () => {
    const cases = [
        [{ kind: 'audit' }, { ord: order({ status: 4, actions: undefined }) }, /sent no action buttons/, 'finished'],
        [{ kind: 'audit' }, { ord: order({ actions: [act('REFUND_ONLY_OPERATION_REFUND', '同意退款')] }) }, /does not offer 「拒绝」/, 'no refuse button'],
        [{ kind: 'audit' }, { ord: order({ actions: [act('REFUND_ONLY_WAIT_AUDIT_REJECT_RECOMMEND', '拒绝')] }) }, /another flow/, 'the recommendation flow'],
        [{ kind: 'audit' }, { ord: order({ return_type: 5, actions: [act(FILL_EXPRESS_CODE, '拒绝')] }) }, /only way to refuse it is to ship the order/, 'undelivered refund'],
        [{ kind: 'audit' }, { ord: order({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝', true, { hint: '平台已介入' })] }) }, /disabled \(blocked\): 平台已介入/, 'blocked'],
        [{ kind: 'audit' }, { ord: RECEIVE_ORDER() }, /through the receipt refusal \(--kind receive/, 'the order awaits the receipt'],
        [{ kind: 'receive' }, { ord: order() }, /through the audit refusal \(--kind audit/, 'the order awaits the audit'],
        [{ kind: 'audit', reason: '99999' }, {}, /reason 99999 is not one the platform offers for this order \(10120 买家未退回商品; 10170 商品无质量问题; 10180 其他原因\)/, 'unknown reason'],
        [{ kind: 'audit', reason: '10170' }, {}, /该原因要凭证图片，本命令不支持上传/, 'photo needed'],
        [{ kind: 'audit' }, { listRows: [] }, /the after-sales list has no order R9000000000000001/, 'unknown id'],
        [{ kind: 'audit' }, { listRows: [{ ...rowOf(order()), status: 3 }] }, /list row and the detail disagree on status/, 'list and detail disagree'],
    ];
    for (const [opts, cfg, re, why] of cases) {
        const { it, st, h, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        assert.equal(h.seen.every((s) => s.method === 'GET'), true, why);
    }
    // the reasons are not asked when the button is not there; the detail of an unknown id is not asked
    const noButton = await run({ kind: 'audit', execute: true }, { ord: order({ status: 4, actions: undefined }) });
    assert.deepEqual(seq(noButton.h), ['GET returns/v3', DETAIL]);
    const unknown = await run({ kind: 'audit', execute: true }, { listRows: [] });
    assert.deepEqual(seq(unknown.h), ['GET returns/v3']);
});

test('what cannot be read is refused before sending (FAILED, not sent), never guessed: no blocked flag, a status the dialog was not seen for, a lock time in seconds, a photo_needed that is not stated, a reasons answer without its list', async () => {
    const cases = [
        [{ ord: order({ actions: [{ code: 'REFUND_ONLY_OPERATION_REJECT', text: '拒绝' }] }) }, /no boolean blocked flag/],
        [{ ord: order({ status: 12, actions: AUDIT_BUTTONS }) }, /status 12 .*has not been seen/],
        [{ ord: order({ update_at: Math.floor(T0 / 1000) }) }, /not epoch milliseconds/],
        [{ reasons: [{ reject_reason_id: 10120, reject_reason_name: '买家未退回商品' }] }, /does not say whether it needs proof photos/],
        [{ reasonsAnswer: {} }, /no rems_reject_reason_list/],
        [{ reasonsAnswer: { rems_reject_reason_list: [{ reject_reason_id: 'x', reject_reason_name: 'n' }] } }, /no numeric reject_reason_id/],
    ];
    for (const [cfg, re] of cases) {
        const p = platform(cfg);
        const h = harness(p.handler);
        const out = await cmd.run({ id: ID, kind: 'audit', reason: '10120', description: WORDS, execute: true }, h.ctx);
        const it = out.result.items[0];
        assert.deepEqual([it.outcome, it.notSent, p.st.writes.length, out.exitCode], ['FAILED', true, 0, 1]);
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
});

test('the platform asks for a second confirmation (reject_dialog): a top-level no is FAILED with its words and is not read back; the dialog inside an ok answer is read back all the same — never pressed, never re-sent', async () => {
    const top = await run({ kind: 'audit', execute: true }, { answer: { code: 106, success: false, msg: '该拒绝说明可能引发纠纷，请确认', data: { reject_dialog: { title: '温馨提示', content: '请确认是否继续', operations: [{ code: 'REFUSE_WITH_CONTINUE_SUBMIT', text: '继续提交' }] }, code: 106 } } });
    assert.deepEqual([top.it.outcome, top.out.exitCode, top.st.writes.length, seq(top.h).length], ['FAILED', 1, 1, 4]);
    assert.match(top.it.detail, /the platform said no: 该拒绝说明可能引发纠纷，请确认/);
    assert.match(top.it.detail, /\[the platform's second confirmation — reject_dialog: 温馨提示 — 请确认是否继续; this tool does not press 继续提交\]$/);
    assert.deepEqual(top.it.platformDialog, { code: 106, title: '温馨提示', content: '请确认是否继续', operations: [{ code: 'REFUSE_WITH_CONTINUE_SUBMIT', text: '继续提交' }] });
    assert.equal(top.it.answer.code, 106);
    assert.deepEqual(top.it.answer.dataKeys, ['code', 'reject_dialog']);
    assert.equal('undo' in top.it, false);
    assert.equal(top.st.writes.length, 1, 'ONE request: the "continue" request is never built');
    const inData = await run({ kind: 'audit', execute: true }, { effect: 'none', data: { reject_dialog: { title: '温馨提示', content: '请确认是否继续' } } });
    assert.equal(inData.it.outcome, 'FAILED');
    assert.match(inData.it.detail, /refused the object: the platform asks for a second confirmation \(reject_dialog: 温馨提示 — 请确认是否继续\); this tool never presses 继续.*requested state was not reached/);
    assert.deepEqual(inData.it.platformDialog, { code: null, title: '温馨提示', content: '请确认是否继续', operations: [] });
    assert.equal(inData.st.writes.length, 1);
    assert.deepEqual(seq(inData.h).slice(3, 5), [`POST audit_with_dialog/${ID}`, DETAIL]);
    // the refusal took effect although the answer said no → the read-back decides
    const observed = await run({ kind: 'audit', execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(observed.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(observed.out.exitCode, 1);
    // a dialog-looking object in a READ answer is not the platform's answer to the write
    const read = await run({ kind: 'audit', execute: true }, { reasonsAnswer: { rems_reject_reason_list: REASONS, reject_dialog: { title: '来自读取', content: '不是写的应答' } } });
    assert.deepEqual([read.it.outcome, 'platformDialog' in read.it], ['VERIFIED_SUCCESS', false]);
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with the order as it is, the reads repeated without re-sending, and the recheck command; a different reason or words read back are named', async () => {
    const none = await run({ kind: 'audit', execute: true }, { effect: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(seq(none.h), ['GET returns/v3', DETAIL, REASONS_SEQ, `POST audit_with_dialog/${ID}`, DETAIL, DETAIL, DETAIL, DETAIL]);
    assert.deepEqual(none.h.sleeps, [2000, 2000, 2000]);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'refused', requested: true, observed: false }, { field: 'reason', requested: 10120, observed: 0 }]);
    assert.deepEqual(none.it.readBack.unverified, ['description'], 'audit_infos carries audit_reason 0 and no words: the words are "not found"');
    assert.match(none.it.recheck, /^xhs aftersale --id R9000000000000001 .*read before sending anything again/);
    const reason = await run({ kind: 'audit', execute: true }, { effect: 'other-reason' });
    assert.equal(reason.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(reason.it.readBack.mismatched, [{ field: 'reason', requested: 10120, observed: 10180 }]);
    const words = await run({ kind: 'audit', execute: true }, { effect: 'other-words' });
    assert.equal(words.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(words.it.readBack.mismatched, [{ field: 'description', requested: 'as sent', observed: 'differs' }]);
    assert.equal(JSON.stringify(words.it).includes('另一段话'), false, 'what the platform shows is not echoed');
    const silent = await run({ kind: 'audit', execute: true }, { effect: 'no-audit-fields' });
    assert.equal(silent.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(silent.it.readBack.mismatched.map((m) => m.field), ['reason']);
    assert.deepEqual(silent.it.readBack.unverified, ['description']);
});

test('the order goes to platform intervention (14) at once: that is a refusal that took effect; a refund that happened beside the refusal is CHANGED_WITH_SIDE_EFFECT', async () => {
    const arb = await run({ kind: 'audit', execute: true }, { effect: 'arbitrate' });
    assert.deepEqual([arb.it.outcome, arb.it.state.status, arb.it.readBack.matched.includes('refused')], ['VERIFIED_SUCCESS', { before: 1, after: 14 }, true]);
    const side = await run({ kind: 'audit', execute: true }, { effect: 'refund-too' });
    assert.deepEqual([side.it.outcome, side.it.readBack.sideEffects, side.out.exitCode], ['CHANGED_WITH_SIDE_EFFECT', ['refunded'], 1]);
});

test('a detail that lags the write is read again with a wait; the read-back failing after the send is ACCEPTED_UNVERIFIED; a login that ended stops the run (77) with no second request', async () => {
    const lag = await run({ kind: 'audit', execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const down = await run({ kind: 'audit', execute: true }, { readFailsAfter: true });
    assert.deepEqual([down.it.outcome, down.st.writes.length, down.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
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
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: null, headers: r.headers, body: null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ id: ID, kind: 'audit', reason: '10120', description: WORDS, execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(seen.filter((s) => s.startsWith('POST')).length, 1);
    assert.equal(seen.length, 4);
});

test('the buyer\'s data is never in the result; the seller\'s own words appear only in the request that carries them', async () => {
    const runs = [
        await run({ kind: 'audit' }, {}),
        await run({ kind: 'audit', execute: true }, {}),
        await run({ kind: 'receive', execute: true }, { ord: RECEIVE_ORDER() }),
        await run({ kind: 'audit', execute: true }, { ord: order({ status: 4, actions: undefined }) }),
        await run({ kind: 'audit', execute: true }, { effect: 'none' }),
        await run({ kind: 'audit', reason: '10170', execute: true }, {}),
    ];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...Object.values(PERSONAL), 'Item 1 Alpha', 'ORD0001', 'P900000000000001']) assert.equal(text.includes(v), false, v);
        const stripped = JSON.stringify({ ...r, items: r.items.map((it) => ({ ...it, request: undefined })) });
        assert.equal(stripped.includes(WORDS), false, 'the words are in the request only');
    }
});

test('every request of the command is made as fulfillmentaftersaleark; usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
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
    await cmd.run({ id: ID, kind: 'audit', reason: '10120', description: WORDS, execute: true }, h.ctx);
    assert.equal(apps.length, 5);
    assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);

    const q = new URLSearchParams(h.seen[0].search);
    assert.deepEqual([q.get('keywords'), q.get('page'), q.get('number')], [ID, '1', '20'], 'the list is asked for this id, the page\'s way');
    const noSite = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ id: ID, kind: 'audit', reason: '10120', description: WORDS, site: '' }, noSite.ctx), usage, 'an empty --site is an unknown site, not the default one (also for a preview)');
    assert.equal(noSite.seen.length, 0);

    const bad = [{ id: '' }, { id: 'a b' }, { id: undefined }, { kind: undefined }, { kind: 'both' }, { reason: undefined }, { reason: '0' }, { reason: 'x' }, { description: undefined },
        { description: '太短了' }, { description: '字'.repeat(101) }, { id: 'R1' }];
    for (const o of bad) {
        const hh = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ id: ID, kind: 'audit', reason: '10120', description: WORDS, ...o, execute: true }, hh.ctx), usage, JSON.stringify(o));
        assert.equal(hh.seen.length, 0);
    }
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        for (const kind of REJECT_KIND_NAMES) {
            const hh = harness(() => { throw new Error('nothing should be sent'); });
            hh.ctx.env = via.env;
            await assert.rejects(() => cmd.run({ id: ID, kind, reason: '10120', description: WORDS, execute: true, ...via.opts }, hh.ctx), usage, kind);
            assert.deepEqual([hh.seen.length, hh.notes], [0, []]);
        }
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --transport http is refused; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        const base = ['aftersale-reject', '--id', ID, '--kind', 'audit', '--reason', '10120', '--description', WORDS];
        for (const argv of [['aftersale-reject'], ['aftersale-reject', '--id', ID], base.slice(0, 5), [...base, '--bogus'], ['aftersale-reject', '--id', ID, '--kind', 'audit', '--reason', '10120', '--description', '短']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(base, { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.ignore_warning, false);
        assert.equal(chrome.count(), 0);
        const http = await cli([...base, '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  aftersale-reject .*reaches the buyer at once/);
        assert.match((await cli(['aftersale-reject', '--help'], {})).stdout, /reject-warning-check, which takes the typed words\) is not called/);
    } finally { await chrome.close(); }
});
