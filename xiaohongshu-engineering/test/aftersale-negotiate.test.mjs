// `aftersale-negotiate` (the 售后详情页's 「协商修改售后」 drawer and the 协商方案 card's 「修改协商方案」) against a simulated platform. Shapes: the detail's after_sale / extra_info with
// update_at in 13-digit milliseconds and amounts in 元 (read live 2026-10-13 on 19 finished or cancelled orders: no actions, no negotiate_order, the scene template answers
// {success: true, error_code: 0} with no list); what an order IN PROGRESS shows — the *_NEGOTIATE_START buttons, the scene rows, the 协商方案 card — is the page code's, and so is
// every value here (fictitious). What is asserted: the request the page sends (the scene's own field set, snake_case, the page's key order, the envelope), that NOTHING is sent unless
// the platform offers the way in and the page's own checks of the scene's form pass, what is read before and after, what is held back from the result, and every outcome that is not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/aftersale-negotiate.mjs';
import {
    NEGOTIATE_SCENES, BUILT_SCENES, NEGOTIATE_SCENE_NUMBERS, NEGOTIATE_FORM_FIELDS, negotiateProblem,
} from '../src/ark/aftersale-forms-write.mjs';
import {
    buildNegotiation, changeText, currentTypeLabel, describeCard, judgeStart, negotiateOptions, negotiatePath, observedAfter, previewBody, reasonOptionsOf, sceneTemplateOf, selectType,
} from '../src/ark/aftersale-negotiate.mjs';
import { readFormsState } from '../src/ark/aftersale-forms-write.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';
import {
    ADDRESS, ADDRESS_2, ADDRESS_VALUES, BASE, ID, LIST, PERSONAL_VALUES, PKG, T0, act, detailOf, detailPath, order, post, refused, rowOf, seq,
} from './support/aftersale-forms-platform.mjs';

const CREATE = `${BASE}/create_negotiate`;
const UPDATE = `${BASE}/update_negotiate`;
const SCENES = `${BASE}/query_negotiate_scene_template`;
const REASONS = `${BASE}/ark_return_reasons`;
const STATUSES = `${BASE}/available_returns_status/list`;
const GATES = `${BASE}/gray/config/get_by_scene_keys`;
const ADDRESSES = '/api/edith/after_sales/seller_address';
const START = act('REFUND_ONLY_OPERATOR_NEGOTIATE_START', '协商修改售后');
const DETAIL = `GET returns_v3/${ID}`;

/** The platform's scene row (snake_case as the wire has it; fictitious values). */
const meta = (scene, over = {}) => ({
    negotiate_scene_type: scene, negotiate_scene_type_name: `场景${scene}`, origin_returns_type: 4, cargo_status: 2, origin_refund_amount: 12.34, can_apply_total_amount: 12.34, origin_returns_reason: 10170,
    merchant_comment: '您好，我们建议部分退款', negotiate_comment_desc: '该方案将发送给买家', package_id: PKG, ...over,
});
const REASON_ROWS = Object.freeze([
    { value: 10170, name: '拍错了', received_needed_v2: 2, return_types: [4] }, { value: 10171, name: '商品破损', received_needed_v2: 1, return_types: [4] },
    { value: 10172, name: '少件', received_needed_v2: 0, return_types: [4] }, { value: 10173, name: '不想要了', received_needed_v2: 2, return_types: [1, 4] },
]);
const STATUS_ROWS = Object.freeze([{ status: 1, status_name: '待商家审核' }, { status: 3, status_name: '待商家收货' }, { status: 5, status_name: '已取消' }]);
const CARD = (over = {}) => ({
    negotiate_id: 'N0001', negotiate_scene: 3, status: 1, status_name: '协商中', can_edit: true, negotiate_returns_type: 4, origin_negotiate_returns_type: 4, cargo_status: 2,
    negotiate_returns_amount: 10, origin_negotiate_returns_amount: 12.34, negotiate_scene_name: '部分退款', ...over,
});

/**
 * The simulated platform: the list, the detail, the scene template, the reasons, the status dictionary, the gray switch, the address list and the two negotiation calls.
 * `effect` says what a negotiation call does: 'declared' (the card shows what was sent), 'none' (ok and nothing), 'other-amount' (the card shows a different amount); `lag` is how
 * many detail reads after the send still show the old order; `answer` replaces a write's answer; `data` is its data.
 */
function platform({ ord = order({ actions: [START] }), scenes = [meta(3)], gov, gray = 1, addresses = [ADDRESS], reasons = REASON_ROWS, effect = 'declared', lag = 0, answer, data, listRows, templateAnswer } = {}) {
    const st = { order: { ...ord }, old: null, stale: 0, writes: [], reads: [] };
    const handler = (r) => {
        if (r.pathname === LIST) {
            const rows = listRows ?? (r.query.keywords === ID ? [rowOf(st.order)] : []);
            return ok({ after_sales: rows, total_count: rows.length });
        }
        if (r.pathname === detailPath()) {
            const shown = st.stale > 0 ? st.old : st.order;
            if (st.stale > 0) st.stale -= 1;
            return ok(detailOf(shown));
        }
        if (r.pathname === SCENES) {
            st.reads.push('scenes');
            return templateAnswer ?? ok({ success: true, error_code: 0, ...(scenes === null ? {} : { negotiate_scene_list: scenes }), ...(gov === undefined ? {} : { government_promotion_info: { government_promotion_type: gov } }) });
        }
        if (r.pathname === REASONS) {
            st.reads.push({ reasons: r.body });
            return ok({ success: true, message: '', reasons });
        }
        if (r.pathname === STATUSES) { st.reads.push('statuses'); return ok(STATUS_ROWS); }
        if (r.pathname === GATES) { st.reads.push('gates'); return ok({ success: true, code: 0, configs: { after_sale_ark_negotiate: gray } }); }
        if (r.pathname === ADDRESSES) { st.reads.push({ addresses: r.query }); return { code: 0, success: true, msg: 'ok', data: addresses, total: 0 }; }
        if (r.method === 'POST' && [CREATE, UPDATE].includes(r.pathname)) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            st.old = { ...st.order };
            st.stale = lag;
            if (effect !== 'none') {
                const first = st.order.negotiate_order?.[0];
                const amount = effect === 'other-amount' ? (r.body.negotiate_returns_amount ?? 0) + 1 : r.body.negotiate_returns_amount;
                st.order.negotiate_order = [r.pathname === UPDATE && first
                    ? { ...first, negotiate_returns_amount: amount, can_edit: false }
                    : CARD({ negotiate_scene: r.body.negotiate_scene, negotiate_returns_type: r.body.negotiate_returns_type, cargo_status: r.body.cargo_status, negotiate_returns_amount: amount })];
                st.order.update_at += 1000;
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
    const out = await cmd.run({ id: ID, scene: '3', 'template-comment': true, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};

// ════════ the pure parts ════════

test('the scene table: every scene of the page\'s switch, each one a form class with the fields its getFormData sends; scene 28 is the one no one builds', () => {
    assert.deepEqual(NEGOTIATE_SCENE_NUMBERS, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28]);
    assert.deepEqual(BUILT_SCENES, NEGOTIATE_SCENE_NUMBERS.filter((n) => n !== 28));
    const forms = Object.fromEntries(NEGOTIATE_SCENE_NUMBERS.map((n) => [n, NEGOTIATE_SCENES[n].form]));
    assert.deepEqual(forms, {
        1: 'amount', 2: 'amount', 3: 'amount', 4: 'status', 5: 'amount', 6: 'amount', 7: 'amount', 8: 'amount', 9: 'amount', 10: 'exchange-return', 11: 'exchange-return', 12: 'exchange-return',
        14: 'exchange-return', 15: 'exchange-delay', 16: 'exchange-delay', 17: 'exchange-delay', 19: 'exchange-delay', 20: 'exchange-choice', 21: 'exchange-choice', 22: 'exchange-choice',
        23: 'exchange-choice', 24: 'status', 25: 'status', 26: 'desc', 27: 'amount', 28: 'proof',
    });
    assert.deepEqual(NEGOTIATE_FORM_FIELDS.amount, ['cargo_status', 'negotiate_returns_type', 'negotiate_returns_amount', 'negotiate_returns_reason', 'negotiate_change_comment', 'merchant_comment', 'negotiate_comment_desc']);
    assert.deepEqual(NEGOTIATE_FORM_FIELDS['exchange-delay'], ['negotiate_returns_type', 'cargo_status', 'negotiate_change_comment', 'merchant_comment', 'negotiate_comment_desc', 'negotiate_delay_days']);
    assert.equal(NEGOTIATE_SCENES[28].proofRequired, true);
});

test('currentTypeLabel / changeText: the page\'s generated 变更说明, part by part — 未修改 when a part did not change, the original in brackets when it did, nothing for a part the platform does not name', () => {
    assert.deepEqual([currentTypeLabel(1, 0), currentTypeLabel(2, 0), currentTypeLabel(4, 1), currentTypeLabel(4, 2), currentTypeLabel(4, 0), currentTypeLabel(3, 1), currentTypeLabel(5, 0)],
        ['退货退款', '换货', '仅退款 未收到货', '仅退款 已收到货', undefined, undefined, undefined]);
    const base = { originLabel: '退货退款', originPrice: 12.34, typeLabel: '退货退款', typeChanged: false, refund: 12.34, refundChanged: false, reasonName: '拍错了', reasonChanged: false, defaultReasonName: '拍错了' };
    assert.equal(changeText(base), '售后类型：退货退款（未修改），售后原因：拍错了（未修改），退款金额：¥12.34（未修改）');
    assert.equal(changeText({ ...base, typeLabel: '仅退款 已收到货', typeChanged: true, reasonName: '商品破损', reasonChanged: true, refund: 10, refundChanged: true }),
        '售后类型：仅退款 已收到货（原退货退款），售后原因：商品破损（原拍错了），退款金额：¥10.00（原¥12.34）');
    assert.equal(changeText({ ...base, refund: 5, refundChanged: true }), '售后类型：退货退款（未修改），售后原因：拍错了（未修改），退款金额：¥5.00（原¥12.34）');
    // a part the platform does not name
    assert.equal(changeText({ ...base, originLabel: undefined, originPrice: 0, defaultReasonName: undefined, reasonName: undefined }), '售后类型：（未修改），售后原因：（未修改），退款金额：（未修改）');
    assert.equal(changeText({ ...base, originLabel: undefined, typeLabel: '退货退款', typeChanged: true }), '售后类型：退货退款，售后原因：拍错了（未修改），退款金额：¥12.34（未修改）');
    assert.equal(changeText({ ...base, originPrice: 0, refund: 5, refundChanged: true }), '售后类型：退货退款（未修改），售后原因：拍错了（未修改），退款金额：¥5.00');
    assert.equal(changeText({ ...base, reasonName: '商品破损', reasonChanged: true, defaultReasonName: undefined }), '售后类型：退货退款（未修改），售后原因：商品破损，退款金额：¥12.34（未修改）');
    // a refund the form holds as text is shown as it is
    assert.equal(changeText({ ...base, refund: '9.9', refundChanged: true }), '售后类型：退货退款（未修改），售后原因：拍错了（未修改），退款金额：¥9.9（原¥12.34）');
});

test('negotiateOptions: a repeated option is read as its last value', () => {
    const o = negotiateOptions({ scene: ['1', '3'], type: ['refund-not-received', 'return-refund'], amount: ['9', '10.5'], reason: ['10170', '10173'], comment: ['先', '后'] });
    assert.deepEqual(o, { scene: 3, update: false, type: 'return-refund', amountFen: 1050, reason: 10173, delayDays: null, addressId: null, comment: '后', templateComment: false });
    const x = negotiateOptions({ scene: '20', 'delay-days': ['4', '6'], 'address-id': ['7001', '7002'], 'template-comment': true });
    assert.deepEqual([x.delayDays, x.addressId], [6, 7002]);
});

test('negotiateOptions: the scene is required and known; what a scene\'s form does not have is refused by name; the words are one of --comment / --template-comment; money is 元 with two decimals', () => {
    const base = { scene: '3', comment: '好的' };
    assert.deepEqual(negotiateOptions(base), { scene: 3, update: false, type: null, amountFen: null, reason: null, delayDays: null, addressId: null, comment: '好的', templateComment: false });
    assert.deepEqual(negotiateOptions({ ...base, amount: '10.5', reason: '10171', type: 'return-refund', update: true }),
        { scene: 3, update: true, type: 'return-refund', amountFen: 1050, reason: 10171, delayDays: null, addressId: null, comment: '好的', templateComment: false });
    assert.equal(negotiateOptions({ scene: '3', 'template-comment': true }).templateComment, true);
    for (const [o, re] of [
        [{ comment: 'x' }, /--scene is required/], [{ scene: '13', comment: 'x' }, /not a scene of the page's table/], [{ scene: 'abc', comment: 'x' }, /whole number/], [{ scene: '0', comment: 'x' }, /at least 1/],
        [{ scene: '3' }, /--comment .* or --template-comment/], [{ scene: '3', comment: 'x', 'template-comment': true }, /not both/], [{ scene: '3', comment: ' ' }, /is required/],
        [{ scene: '3', comment: '字'.repeat(51) }, /at most 50/], [{ ...base, amount: '12.345' }, /at most two decimals/], [{ ...base, amount: '-1' }, /at most two decimals/], [{ ...base, amount: '1e3' }, /at most two decimals/],
        [{ ...base, type: 'both' }, /--type must be/], [{ ...base, reason: '0' }, /at least 1/], [{ scene: '4', comment: 'x', amount: '1' }, /--amount does not belong to scene 4/],
        [{ scene: '4', comment: 'x', reason: '1' }, /--reason does not belong to scene 4/], [{ scene: '4', comment: 'x', type: 'return-refund' }, /--type does not belong to scene 4/],
        [{ scene: '6', comment: 'x', type: 'return-refund' }, /--type does not belong to scene 6.*fixed/], [{ scene: '15', comment: 'x' }, /--delay-days is required for scene 15/],
        [{ scene: '15', comment: 'x', 'delay-days': '5', amount: '1' }, /--amount does not belong to scene 15/], [{ ...base, 'delay-days': '5' }, /--delay-days does not belong to scene 3/],
        [{ ...base, 'address-id': '7001' }, /--address-id does not belong to scene 3/], [{ scene: '10', comment: 'x', 'address-id': '0' }, /at least 1/],
    ]) assert.throws(() => negotiateOptions(o), (e) => usage(e) && re.test(e.message), JSON.stringify(o));
    assert.deepEqual(negotiateOptions({ scene: '20', comment: 'x', 'delay-days': '5', 'address-id': '7002', amount: '1.00' }).delayDays, 5);
    assert.equal(negotiateOptions({ scene: '28', comment: 'x' }).scene, 28, 'scene 28 is a scene: it is refused after the order is read, not as a usage error');
    assert.equal(negotiatePath(false), 'edith:/after-sales/create_negotiate');
    assert.equal(negotiatePath(true), 'edith:/after-sales/update_negotiate');
});

test('sceneTemplateOf: the platform\'s scene rows, typed where the page reads them; the finished-order answer ({success, error_code} with no list) is "no scene"; a scene row without its number is a changed answer', () => {
    const t = sceneTemplateOf({ success: true, error_code: 0, negotiate_scene_list: [meta(3), meta(26, { origin_returns_address: { seller_address_record_id: 7001 } })], government_promotion_info: { government_promotion_type: 1 } });
    assert.deepEqual([...t.scenes.keys()], [3, 26]);
    const m = t.scenes.get(3);
    assert.deepEqual([m.originReturnsType, m.cargoStatus, m.originRefundAmount, m.canApplyTotalAmount, m.originReturnsReason, m.merchantComment, m.negotiateCommentDesc, m.packageId],
        [4, 2, 12.34, 12.34, 10170, '您好，我们建议部分退款', '该方案将发送给买家', PKG]);
    assert.equal(t.scenes.get(26).originReturnsAddressId, 7001);
    assert.deepEqual([t.listPresent, t.governmentPromotionType], [true, 1]);
    // the finished order's answer
    const empty = sceneTemplateOf({ success: true, error_code: 0 });
    assert.deepEqual([empty.listPresent, empty.scenes.size, empty.governmentPromotionType], [false, 0, null]);
    for (const [bad, why] of [
        [null, 'no data'], [{ success: false, error_code: 0 }, 'inner success false'], [{ success: true, error_code: 5 }, 'inner error_code'], [{ success: true, negotiate_scene_list: {} }, 'a list that is not a list'],
        [{ success: true, negotiate_scene_list: ['x'] }, 'a scene that is not an object'], [{ success: true, negotiate_scene_list: [{ negotiate_scene_type_name: 'x' }] }, 'no number'],
        [{ success: true, negotiate_scene_list: [meta(3), meta(3)] }, 'twice'], [{ success: true, negotiate_scene_list: [meta(3, { can_apply_total_amount: '12' })] }, 'amount as text'],
        [{ success: true, negotiate_scene_list: [meta(3, { merchant_comment: 5 })] }, 'comment as number'], [{ success: true, negotiate_scene_list: [meta(3, { origin_returns_address: 'x' })] }, 'address as text'],
        [{ success: true, government_promotion_info: [] }, 'gov as list'],
    ]) assert.throws(() => sceneTemplateOf(bad), mismatch, why);
    assert.throws(() => sceneTemplateOf({ success: true, negotiate_scene_list: [meta(3), 'x'] }), (e) => mismatch(e) && /scene 2 is not an object/.test(e.message));
    // the order's own address record: a positive whole number or nothing
    const addr = (id) => sceneTemplateOf({ success: true, negotiate_scene_list: [meta(10, { origin_returns_address: { seller_address_record_id: id } })] }).scenes.get(10).originReturnsAddressId;
    assert.deepEqual([addr(1), addr(7001), addr(0), addr(-5), addr('7001'), addr(1.5)], [1, 7001, null, null, null, null]);
    assert.equal(sceneTemplateOf({ success: true, negotiate_scene_list: [meta(10, { origin_returns_address: null })] }).scenes.get(10).originReturnsAddressId, undefined);
});

test('selectType: choose / locked / return-refund / refund-only / the exchange forms — the order\'s own type is the default, the choice is held to the options, a type the form has no selection for is a conflict', () => {
    const state = (over = {}) => ({ shipWithoutLogistic: false, ...over });
    const m = meta(3);                       // origin 4 / cargo 2 → 仅退款 已收到货
    const sel = (scene, inputs, st = state(), mm = m) => selectType({ scene, meta: sceneTemplateOf({ success: true, negotiate_scene_list: [mm] }).scenes.get(mm.negotiate_scene_type), state: st, inputs: { type: null, ...inputs } });
    // choose (scenes 1 2 3 5 8): unchanged without --type, changed with another
    assert.deepEqual([sel(3, {}).label, sel(3, {}).changed, sel(3, {}).origin], ['仅退款 已收到货', false, '仅退款 已收到货']);
    const chosen = sel(3, { type: 'return-refund' });
    assert.deepEqual([chosen.label, chosen.negotiateReturnsType, chosen.cargoStatus, chosen.changed], ['退货退款', 1, 0, true]);
    assert.equal(sel(3, { type: 'refund-received' }).changed, false, 'the same type is not a change');
    // ships without logistics: 退货退款 is dropped from the form
    assert.match(sel(3, { type: 'return-refund' }, state({ shipWithoutLogistic: true })).conflict, /ships without logistics.*drops 退货退款/);
    // the order's own type is not an option (an exchange in a refund scene): the form has no selected type until one is chosen
    assert.match(sel(3, {}, state(), meta(3, { origin_returns_type: 2, cargo_status: undefined })).conflict, /--type is needed.*no selected 售后类型/);
    assert.equal(sel(3, { type: 'refund-not-received' }, state(), meta(3, { origin_returns_type: 2, cargo_status: undefined })).label, '仅退款 未收到货');
    // locked (6, 27): the order's own, or none
    assert.deepEqual([sel(6, {}).label, sel(6, {}).changed], ['仅退款 已收到货', false]);
    assert.match(sel(6, {}, state(), meta(6, { origin_returns_type: 2, cargo_status: undefined })).conflict, /locked at the order's own/);
    // return-refund (7): the one option
    assert.deepEqual([sel(7, {}).label, sel(7, {}).changed], ['退货退款', true]);
    assert.equal(sel(7, {}, state(), meta(7, { origin_returns_type: 1, cargo_status: 0 })).changed, false);
    // refund-only (9): from an exchange the form starts at 仅退款 已收到货
    const nine = meta(9, { origin_returns_type: 2, cargo_status: undefined });
    assert.deepEqual([sel(9, {}, state(), nine).label, sel(9, {}, state(), nine).changed], ['仅退款 已收到货', true]);
    assert.equal(sel(9, { type: 'refund-not-received' }, state(), nine).label, '仅退款 未收到货');
    // locked: the options are the same two (or three) as the choice's — an order that ships without logistics has no 退货退款 to be locked at
    const ownReturn = meta(6, { origin_returns_type: 1, cargo_status: 0 });
    assert.deepEqual([sel(6, {}, state(), ownReturn).label, sel(6, {}, state(), ownReturn).changed], ['退货退款', false]);
    assert.match(sel(6, {}, state({ shipWithoutLogistic: true }), ownReturn).conflict, /locked at the order's own, which is not an option of the form/);
    assert.equal(sel(6, {}, state({ shipWithoutLogistic: true })).label, '仅退款 已收到货');
    // refund-only (9): chosen or default, changed against the order's own
    assert.deepEqual([sel(9, { type: 'refund-received' }).label, sel(9, { type: 'refund-received' }).changed], ['仅退款 已收到货', false]);
    assert.deepEqual([sel(9, { type: 'refund-not-received' }).label, sel(9, { type: 'refund-not-received' }).changed], ['仅退款 未收到货', true]);
    assert.deepEqual([sel(9, {}).label, sel(9, {}).changed], ['仅退款 已收到货', false], 'the order\'s own 仅退款 is the form\'s start');
    // the exchange forms' constants
    const ten = sel(10, {}, state(), meta(10, { origin_returns_type: 2, cargo_status: undefined }));
    assert.deepEqual([ten.label, ten.negotiateReturnsType, ten.cargoStatus, ten.changed], ['退货退款', 1, 0, true]);
    const fifteen = sel(15, {}, state(), meta(15, { origin_returns_type: 2, cargo_status: undefined }));
    assert.deepEqual([fifteen.label, fifteen.negotiateReturnsType, fifteen.cargoStatus, fifteen.changed], ['换货', 2, 0, false]);
    assert.equal(sel(26, {}).negotiateReturnsType, null);
    assert.deepEqual([sel(26, {}).changed, sel(4, {}).changed, sel(24, {}).changed], [false, false, false], 'a words-only or status form has no type to change');
});

test('reasonOptionsOf: a 仅退款 with a goods state keeps the reasons whose receivedNeededV2 is 2 or the goods state\'s own (cargo 1 → 0, cargo 2 → 1); the other types keep them all', () => {
    const reasons = REASON_ROWS.map((r) => ({ value: r.value, name: r.name, receivedNeededV2: r.received_needed_v2 }));
    assert.deepEqual(reasonOptionsOf(reasons, { negotiateReturnsType: 4, cargoStatus: 2 }).map((r) => r.value), [10170, 10171, 10173]);
    assert.deepEqual(reasonOptionsOf(reasons, { negotiateReturnsType: 4, cargoStatus: 1 }).map((r) => r.value), [10170, 10172, 10173]);
    assert.equal(reasonOptionsOf(reasons, { negotiateReturnsType: 1, cargoStatus: 0 }).length, 4);
    assert.equal(reasonOptionsOf(reasons, { negotiateReturnsType: 4, cargoStatus: 0 }).length, 4, 'cargo 0 is "not applicable": no filter');
});

// ── the form builder ──

const stateOf = (o = {}) => readFormsState(detailOf(order({ actions: [START], ...o })), ID);
const sceneMeta = (n, over) => sceneTemplateOf({ success: true, negotiate_scene_list: [meta(n, over)] }).scenes.get(n);
const reasonsOf = () => REASON_ROWS.map((r) => ({ value: r.value, name: r.name, receivedNeededV2: r.received_needed_v2 }));
const inputsOf = (o = {}) => negotiateOptions({ scene: '3', 'template-comment': true, ...o });
const build = (scene, { metaOver, state, gov, update = false, reasons = reasonsOf(), statuses = null, timeoutModule = false, addressRows = null, ...opts } = {}) => buildNegotiation({
    scene, meta: sceneMeta(scene, metaOver), governmentPromotionType: gov ?? null, state: state ?? stateOf(), inputs: inputsOf({ scene: String(scene), ...opts }), update, reasons, statuses, timeoutModule, addressRows,
});

test('buildNegotiation (amount scenes): partial refund — the type and reason stay the order\'s, the amount changes; the body is the form\'s seven fields + the scene, the id, the timeout payload and the package, in the page\'s order', () => {
    const b = build(3, { amount: '10', timeoutModule: true });
    assert.equal(b.conflict, undefined);
    assert.deepEqual(Object.keys(b.wire), ['cargo_status', 'negotiate_returns_type', 'negotiate_returns_amount', 'negotiate_returns_reason', 'negotiate_change_comment', 'merchant_comment',
        'negotiate_comment_desc', 'negotiate_scene', 'returns_id', 'timeout_auto_reject_enabled', 'package_id']);
    assert.deepEqual(b.wire, {
        cargo_status: 2, negotiate_returns_type: 4, negotiate_returns_amount: 10, negotiate_returns_reason: 10170,
        negotiate_change_comment: '售后类型：仅退款 已收到货（未修改），售后原因：拍错了（未修改），退款金额：¥10.00（原¥12.34）', merchant_comment: '您好，我们建议部分退款',
        negotiate_comment_desc: '该方案将发送给买家', negotiate_scene: 3, returns_id: ID, timeout_auto_reject_enabled: 0, package_id: PKG,
    });
    assert.deepEqual(b.requested, { negotiateScene: 3, negotiateReturnsAmountFen: 1000, negotiateReturnsType: 4 });
    assert.deepEqual(b.unverifiable.map((u) => u.field).sort(), ['cargo_status', 'merchant_comment', 'negotiate_change_comment', 'negotiate_comment_desc', 'negotiate_returns_reason', 'timeout_auto_reject_enabled']);
    assert.equal(negotiateProblem(b.wire, false), null, 'what the builder makes passes the guard');
    // the update form: negotiate_id instead of package_id, and no module payload when the page would not add one
    const u = build(3, { amount: '10', update: true, state: stateOf({ negotiate_order: [CARD()] }) });
    assert.deepEqual(Object.keys(u.wire).slice(-3), ['negotiate_scene', 'returns_id', 'negotiate_id']);
    assert.equal(u.wire.negotiate_id, 'N0001');
    assert.equal('package_id' in u.wire, false);
    assert.equal(negotiateProblem(u.wire, true), null);
    assert.deepEqual(u.requested, { negotiateScene: 3, negotiateReturnsAmountFen: 1000, negotiateReturnsType: 4, negotiateId: 'N0001' });
});

test('buildNegotiation: the page\'s checks, each by its own words — nothing changed, the amount (missing, zero, above the ceiling, 国补), the reason, the words, the type change of scene 1', () => {
    // nothing changed → the page refuses 「当前方案与原方案一致」: here at desired
    assert.equal(build(3, { amount: '12.34' }).atDesired, true);
    assert.equal(build(3, {}).conflict, undefined, 'the platform\'s recommended amount is the default: with none it is the order\'s own, and that is unchanged');
    assert.equal(build(3, {}).atDesired, true);
    // a recommended amount below the ceiling is the page's default for a first offer
    const rec = build(3, { metaOver: { govern_recommend_amount: 8.8 } });
    assert.equal(rec.wire.negotiate_returns_amount, 8.8);
    assert.equal(rec.info.refund.source, 'the platform\'s recommended amount (the page\'s default)');
    assert.equal(build(3, { metaOver: { govern_recommend_amount: 99 } }).atDesired, true, 'a recommended amount above the ceiling is not used');
    assert.equal(build(3, { metaOver: { govern_recommend_amount: 8.8 }, update: true, state: stateOf({ negotiate_order: [CARD()] }) }).atDesired, true, 'the page applies it to a first offer only');
    // the amount
    assert.match(build(3, { amount: '0' }).conflict, /退款金额须大于 0/);
    assert.match(build(3, { amount: '12.35' }).conflict, /退货金额不能大于订单商品总金额 \(12\.35 元 > 12\.34 元, canApplyTotalAmount\)/);
    assert.match(build(3, { metaOver: { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 0 }, type: 'refund-received' }).conflict, /请输入退款金额/, 'an exchange order whose default is exactly 0 starts with no amount');
    // 国补: refund in full only
    const gov = build(3, { gov: 1, amount: '10' });
    assert.match(gov.conflict, /国家补贴订单仅支持全额退款/);
    assert.equal(build(3, { gov: 1, amount: '12.34', type: 'return-refund', reason: '10173' }).wire.negotiate_returns_amount, 12.34);
    // the words
    assert.match(build(3, { amount: '10', metaOver: { merchant_comment: undefined } }).conflict, /请输入协商文案/);
    assert.equal(build(3, { amount: '10', 'template-comment': false, comment: '自己的话' }).wire.merchant_comment, '自己的话');
    // scene 1 needs the type changed, and the reason chosen then
    assert.match(build(1, { amount: '10' }).conflict, /请修改售后类型/);
    const one = build(1, { type: 'return-refund', reason: '10173' });
    assert.deepEqual([one.wire.negotiate_returns_type, one.wire.cargo_status, one.wire.negotiate_returns_reason], [1, 0, 10173]);
    assert.match(one.wire.negotiate_change_comment, /^售后类型：退货退款（原仅退款 已收到货），售后原因：不想要了（原拍错了），退款金额：¥12\.34（未修改）$/);
    assert.match(build(1, { type: 'return-refund' }).conflict, /请选择售后原因/, 'a changed type clears the reason: it has to be chosen');
    // the reason is locked at the order's own until the type changes, and must be one of the platform's for the type
    assert.match(build(3, { amount: '10', reason: '10171' }).conflict, /--reason 10171 cannot be chosen: the form locks 售后原因.*until the 售后类型 is changed/);
    assert.match(build(3, { type: 'return-refund', reason: '99999' }).conflict, /--reason 99999 is not among the 4 reasons the platform lists/);
    assert.equal(build(3, { type: 'return-refund', reason: '10172' }).conflict, undefined, 'a type with no goods state keeps every reason');
    assert.match(build(3, { type: 'refund-not-received', reason: '10171' }).conflict, /--reason 10171 is not among the 3 reasons/, 'cargo 1 keeps needed 2 and 0 only');
    // several problems are said together
    assert.match(build(1, { amount: '99', 'template-comment': false, comment: '好' }).conflict, /请修改售后类型.*退货金额不能大于订单商品总金额/);
});

test('buildNegotiation (the locked and fixed forms): 退款变更 locks type and reason, 退货退款 has its one option and a free reason, 换货转仅退款 starts at 已收到货', () => {
    const six = build(6, { amount: '8' });
    assert.deepEqual([six.wire.negotiate_returns_type, six.wire.cargo_status, six.wire.negotiate_returns_reason], [4, 2, 10170]);
    assert.match(build(6, { amount: '8', reason: '10171' }).conflict, /locks 售后原因 at the order's own reason/);
    assert.equal(build(6, {}).atDesired, true);
    const twentySeven = build(27, { amount: '8' });
    assert.equal(twentySeven.wire.negotiate_scene, 27);
    const seven = build(7, { amount: '10', reason: '10173' });
    assert.deepEqual([seven.wire.negotiate_returns_type, seven.wire.cargo_status, seven.wire.negotiate_returns_reason], [1, 0, 10173]);
    assert.match(seven.wire.negotiate_change_comment, /^售后类型：退货退款（原仅退款 已收到货），售后原因：不想要了（原拍错了），退款金额：¥10\.00（原¥12\.34）$/);
    const nine = build(9, { metaOver: { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 12.34 }, amount: '10' });
    assert.deepEqual([nine.wire.negotiate_returns_type, nine.wire.cargo_status, nine.wire.negotiate_returns_reason], [4, 2, 10170]);
    assert.match(nine.wire.negotiate_change_comment, /^售后类型：仅退款 已收到货（原换货），/);
});

test('buildNegotiation (the exchange forms): 换货转退货 carries the address record whole, 换货延期或转退货 the days and the sentence of the days, 换货延期 only the days', () => {
    const exchange = { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 30, can_apply_total_amount: 30, origin_negotiate_delay_days: 3, origin_returns_address: { seller_address_record_id: 7002 }, merchant_comment: '商家签收X天后发货 或 退货退款' };
    const ten = build(10, { metaOver: exchange, amount: '30', reason: '10173', addressRows: [ADDRESS, ADDRESS_2] });
    assert.equal(ten.conflict, undefined);
    assert.deepEqual(Object.keys(ten.wire).slice(0, 8), ['cargo_status', 'negotiate_returns_type', 'negotiate_returns_amount', 'negotiate_returns_reason', 'negotiate_change_comment', 'merchant_comment', 'negotiate_comment_desc', 'returns_address']);
    assert.equal(ten.wire.returns_address.seller_address_record_id, 7002, 'the order\'s own record is the default');
    assert.deepEqual(Object.keys(ten.wire.returns_address).sort(), ['address', 'aftersale_default', 'city_name', 'code', 'contact_name', 'country_name', 'county_name', 'delivery_default', 'full_address',
        'landline_area_code', 'landline_extension_number', 'landline_phone', 'phone', 'phone_area_code', 'province_name', 'seller_address_record_id', 'seller_id', 'ship_needed', 'to_user_description', 'town_name', 'version']);
    assert.equal(ten.wire.negotiate_change_comment, '售后类型：退货退款（原换货），售后原因：不想要了（原拍错了），退款金额：¥30.00（未修改）');
    assert.equal(negotiateProblem(ten.wire, false), null);
    assert.equal(build(10, { metaOver: exchange, amount: '30', reason: '10173', addressRows: [ADDRESS, ADDRESS_2], 'address-id': '7001' }).wire.returns_address.seller_address_record_id, 7001);
    assert.match(build(10, { metaOver: exchange, amount: '30', reason: '10173', addressRows: [ADDRESS], 'address-id': '9' }).conflict, /--address-id 9 is not among the 1 return address/);
    assert.match(build(10, { metaOver: { ...exchange, origin_returns_address: undefined }, amount: '30', reason: '10173', addressRows: [] }).conflict, /请选择售后地址/);
    // the days: bounds from the platform (3 to 7 when it names none), the sentence follows the days, the template words follow it too
    const twenty = build(20, { metaOver: { ...exchange, max_negotiate_delay_days: 10, min_negotiate_delay_days: 2 }, amount: '30', reason: '10173', 'delay-days': '9', addressRows: [ADDRESS_2] });
    assert.equal(twenty.conflict, undefined);
    assert.deepEqual([twenty.wire.negotiate_delay_days, twenty.wire.negotiate_change_comment, twenty.wire.merchant_comment], [9, '商家签收9天后发货 或 退货退款', '商家签收9天后发货 或 退货退款']);
    assert.deepEqual(Object.keys(twenty.wire).slice(0, 9), NEGOTIATE_FORM_FIELDS['exchange-choice']);
    assert.match(build(20, { metaOver: exchange, amount: '30', reason: '10173', 'delay-days': '8', addressRows: [ADDRESS_2] }).conflict, /请输入3-7天/);
    assert.match(build(20, { metaOver: exchange, amount: '30', reason: '10173', 'delay-days': '2', addressRows: [ADDRESS_2] }).conflict, /请输入3-7天/);
    // the template's own number is replaced by the days; unchanged days keep the platform's number
    assert.equal(build(20, { metaOver: exchange, amount: '30', reason: '10173', 'delay-days': '3', addressRows: [ADDRESS_2] }).wire.merchant_comment, '商家签收3天后发货 或 退货退款');
    // 换货延期: days only; the form is changed only by the days
    const fifteen = build(15, { metaOver: { ...exchange, merchant_comment: '商家签收X天后发货' }, 'delay-days': '5' });
    assert.deepEqual(fifteen.wire, {
        negotiate_returns_type: 2, cargo_status: 0, negotiate_change_comment: '商家签收5天后发货', merchant_comment: '商家签收5天后发货', negotiate_comment_desc: '该方案将发送给买家', negotiate_delay_days: 5,
        negotiate_scene: 15, returns_id: ID, package_id: PKG,
    });
    assert.equal(negotiateProblem(fifteen.wire, false), null);
    assert.equal(build(15, { metaOver: { ...exchange, merchant_comment: '商家签收X天后发货' }, 'delay-days': '3' }).atDesired, true, 'days equal to the order\'s own: the form is not changed');
    assert.equal(build(15, { metaOver: { ...exchange, origin_negotiate_delay_days: 0, merchant_comment: '商家签收X天后发货' }, 'delay-days': '3' }).conflict, undefined, 'an order with no days yet: any days is a change');
});

test('buildNegotiation (the status and words-only forms): 物流慢 / 协商取消退货 / 协商补发 carry 已取消 with the sentence the dictionary gives; 邀请买家补充凭证 only the words, its change text null; scene 28 is refused for its proof photos', () => {
    const statuses = STATUS_ROWS.map((s) => ({ status: s.status, name: s.status_name }));
    const four = build(4, { metaOver: { origin_returns_status: 3 }, statuses });
    assert.deepEqual(four.wire, {
        negotiate_change_comment: '由【待商家收货】变更为【已取消】', merchant_comment: '您好，我们建议部分退款', negotiate_comment_desc: '该方案将发送给买家', negotiate_returns_status: 5,
        negotiate_scene: 4, returns_id: ID, package_id: PKG,
    });
    // no stated original status: the form has no status field, and the sentence is 取消售后
    const fourNoStatus = build(4, { statuses });
    assert.equal(fourNoStatus.wire.negotiate_change_comment, '取消售后');
    assert.equal('negotiate_returns_status' in fourNoStatus.wire, false);
    assert.equal(negotiateProblem(fourNoStatus.wire, false), null);
    // 24 / 25: the status is always there; no dictionary entry → no sentence
    const twentyFour = build(24, { metaOver: { origin_returns_status: 3 }, statuses: [] });
    assert.deepEqual([twentyFour.wire.negotiate_returns_status, twentyFour.wire.negotiate_change_comment], [5, '']);
    assert.equal(build(25, { metaOver: { origin_returns_status: 3 }, statuses }).wire.negotiate_change_comment, '由【待商家收货】变更为【已取消】');
    assert.deepEqual(build(25, { metaOver: { origin_returns_status: 3 }, statuses }).requested, { negotiateScene: 25, negotiateReturnsStatusName: '已取消' });
    const twentySix = build(26, {});
    assert.deepEqual(twentySix.wire, { negotiate_change_comment: null, merchant_comment: '您好，我们建议部分退款', negotiate_comment_desc: '该方案将发送给买家', negotiate_scene: 26, returns_id: ID, package_id: PKG });
    assert.equal(negotiateProblem(twentySix.wire, false), null);
    const proof = build(28, {});
    assert.match(proof.conflict, /^需要上传凭证，本命令不支持: scene 28 .*上传凭证/);
});

test('buildNegotiation (defaults and boundaries): what the order and the platform say is read as they say it — a zero is a zero, a recommended amount equal to the ceiling is usable, the bounds are inclusive', () => {
    // 国补 is a state of the template: false / 0 / '' are "not 国补"
    for (const gov of [false, 0, '']) {
        const b = build(3, { gov, amount: '10' });
        assert.equal(b.conflict, undefined, JSON.stringify(gov));
        assert.equal(b.info.refund.governmentSubsidy, false);
    }
    assert.equal(build(3, { gov: true, amount: '12.34' }).info.refund.governmentSubsidy, true);
    // no ceiling stated: the ceiling is 0, and nothing can be above it
    assert.match(build(3, { metaOver: { can_apply_total_amount: undefined }, amount: '0.5' }).conflict, /退货金额不能大于订单商品总金额 \(0\.50 元 > 0\.00 元/);
    // a default of 0 is refused as 0 (the page starts at the order's own amount, and 0 is not an amount)
    const zero = build(3, { metaOver: { origin_refund_amount: 0 } });
    assert.match(zero.conflict, /退款金额须大于 0/);
    assert.deepEqual([zero.info.refund.yuan, zero.info.refund.originalYuan], [0, 0]);
    // an exchange order that has an amount starts at it (only a default of exactly 0 starts empty)
    const fromExchange = build(9, { metaOver: { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 12.34 } });
    assert.equal(fromExchange.conflict, undefined);
    assert.equal(fromExchange.wire.negotiate_returns_amount, 12.34);
    // the recommended amount: usable up to and including the ceiling, from the smallest positive amount
    assert.equal(build(3, { metaOver: { govern_recommend_amount: 12.34, origin_refund_amount: 12.34 } }).info.refund.source, 'the platform\'s recommended amount (the page\'s default)');
    const small = build(3, { metaOver: { govern_recommend_amount: 0.5 } });
    assert.equal(small.wire.negotiate_returns_amount, 0.5);
    assert.equal(build(3, { metaOver: { govern_recommend_amount: 0 } }).info.refund.source, 'the order\'s own amount');
    // the reason: a 0 the platform states is kept, a name of '' is kept
    const noReason = build(3, { metaOver: { origin_returns_reason: 0 } });
    assert.match(noReason.conflict, /请选择售后原因/);
    assert.equal(noReason.info.reason.originalId, 0);
    const blankName = buildNegotiation({
        scene: 3, meta: sceneMeta(3), governmentPromotionType: null, state: stateOf(), inputs: inputsOf({ amount: '10' }), update: false, reasons: [{ value: 10170, name: '', receivedNeededV2: 2 }],
    });
    assert.equal(blankName.info.reason.name, '');
    // the days: the platform's bounds are inclusive
    const exchange = { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 30, can_apply_total_amount: 30, origin_negotiate_delay_days: 3, merchant_comment: '商家签收X天后发货' };
    assert.equal(build(15, { metaOver: exchange, 'delay-days': '3' }).atDesired, true, 'the lower bound is allowed (and is the order\'s own days here)');
    assert.equal(build(15, { metaOver: { ...exchange, origin_negotiate_delay_days: 5 }, 'delay-days': '3' }).wire.negotiate_delay_days, 3);
    assert.equal(build(15, { metaOver: exchange, 'delay-days': '7' }).wire.negotiate_delay_days, 7, 'the upper bound is allowed');
    assert.match(build(15, { metaOver: exchange, 'delay-days': '8' }).conflict, /请输入3-7天/);
    // a template's number that is not the days' placeholder is left alone when the days are the order's own
    const lead = build(20, { metaOver: { ...exchange, origin_negotiate_delay_days: 5, merchant_comment: '7天内，商家签收X天后发货', origin_returns_address: { seller_address_record_id: 7001 } }, amount: '30', reason: '10173', 'delay-days': '5', addressRows: [ADDRESS] });
    assert.equal(lead.wire.merchant_comment, '7天内，商家签收5天后发货');
    // …and the days replace the first number of the template when they are not
    const moved = build(20, { metaOver: { ...exchange, origin_negotiate_delay_days: 5, merchant_comment: '商家签收X天后发货', origin_returns_address: { seller_address_record_id: 7001 } }, amount: '30', reason: '10173', 'delay-days': '6', addressRows: [ADDRESS] });
    assert.equal(moved.wire.merchant_comment, '商家签收6天后发货');
    // the status scenes: where the status comes from and what is not verifiable of it
    const statuses = STATUS_ROWS.map((s) => ({ status: s.status, name: s.status_name }));
    const four = build(4, { metaOver: { origin_returns_status: 3 }, statuses });
    assert.deepEqual(four.info.status, { to: 5, fromStated: true });
    assert.equal(four.unverifiable.some((u) => u.field === 'negotiate_returns_status'), false, 'the status name is read back from the card');
    assert.equal(four.requested.negotiateReturnsStatusName, '已取消');
    assert.deepEqual(build(4, { statuses }).info.status, { to: null, fromStated: false });
    assert.deepEqual(build(24, { statuses }).info.status, { to: 5, fromStated: false });
    const noDictionary = build(24, { metaOver: { origin_returns_status: 3 }, statuses: [] });
    assert.equal(noDictionary.unverifiable.some((u) => u.field === 'negotiate_returns_status'), true);
    assert.equal('negotiateReturnsStatusName' in noDictionary.requested, false);
});

test('buildNegotiation (the days): none given is its own problem; the order\'s own days are said (null when it has none); a template\'s numbers are touched only where the days go', () => {
    const exchange = { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 30, can_apply_total_amount: 30, merchant_comment: '商家签收X天后发货' };
    const inputs = inputsOf({ scene: '15', 'delay-days': '5' });
    inputs.delayDays = null;
    const none = buildNegotiation({ scene: 15, meta: sceneMeta(15, { ...exchange, origin_negotiate_delay_days: 3 }), governmentPromotionType: null, state: stateOf(), inputs, update: false });
    assert.match(none.conflict, /请输入延长时间，可输入3-7天/);
    assert.equal(none.info.delay.days, null);
    // the order's own days, and none
    const own = build(15, { metaOver: { ...exchange, origin_negotiate_delay_days: 3 }, 'delay-days': '5' });
    assert.deepEqual([own.info.delay.originalDays, own.info.delay.changed, own.info.delay.days], [3, true, 5]);
    const noDays = build(15, { metaOver: { ...exchange, origin_negotiate_delay_days: 0 }, 'delay-days': '5' });
    assert.deepEqual([noDays.info.delay.originalDays, noDays.info.delay.changed], [null, true]);
    assert.deepEqual([build(15, { metaOver: { ...exchange, origin_negotiate_delay_days: 3 }, 'delay-days': '3' }).info.delay.changed], [false]);
    // a scene with no days leaves the template as it is, whatever the platform says of days
    const plain = build(3, { metaOver: { origin_negotiate_delay_days: 5, merchant_comment: '请X天内处理' }, amount: '10' });
    assert.equal(plain.wire.merchant_comment, '请X天内处理');
    // the days of 1 (the platform's own lower bound here) equal to the order's own days leave the template's other numbers alone
    const one = build(20, {
        metaOver: { ...exchange, origin_negotiate_delay_days: 1, min_negotiate_delay_days: 1, merchant_comment: '7天内，商家签收X天后发货', origin_returns_address: { seller_address_record_id: 7001 } },
        amount: '30', reason: '10173', 'delay-days': '1', addressRows: [ADDRESS],
    });
    assert.equal(one.wire.merchant_comment, '7天内，商家签收1天后发货');
});

test('buildNegotiation (called directly): the module that stays off is off unless the caller says the page would add it; a type the form cannot offer is a conflict; missing words are counted as 0 characters', () => {
    const direct = (over = {}) => buildNegotiation({
        scene: 3, meta: sceneMeta(3), governmentPromotionType: null, state: stateOf(), inputs: inputsOf({ amount: '10' }), update: false, reasons: reasonsOf(), ...over,
    });
    assert.equal('timeout_auto_reject_enabled' in direct().wire, false);
    assert.equal(direct({ timeoutModule: true }).wire.timeout_auto_reject_enabled, 0);
    const noType = direct({ state: stateOf({ ship_without_logistic: true }), inputs: inputsOf({ amount: '10', type: 'return-refund' }) });
    assert.match(noType.conflict, /ships without logistics, so the form drops 退货退款/);
    assert.equal('wire' in noType, false);
    const noWords = direct({ meta: sceneMeta(3, { merchant_comment: undefined }) });
    assert.match(noWords.conflict, /请输入协商文案/);
    assert.deepEqual(noWords.info.comment, { mode: 'template', characters: 0 });
});

test('buildNegotiation (the address): which record was chosen is said, a version of 0 is a version', () => {
    const exchange = { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 30, can_apply_total_amount: 30 };
    const own = build(10, { metaOver: { ...exchange, origin_returns_address: { seller_address_record_id: 7002 } }, amount: '30', reason: '10173', addressRows: [ADDRESS, ADDRESS_2] });
    assert.deepEqual([own.info.address.recordId, own.info.address.chosen], [7002, 'the order\'s own record']);
    const first = build(10, { metaOver: exchange, amount: '30', reason: '10173', addressRows: [ADDRESS, ADDRESS_2] });
    assert.deepEqual([first.info.address.recordId, first.info.address.chosen], [7001, 'the first record']);
    const picked = build(10, { metaOver: exchange, amount: '30', reason: '10173', addressRows: [ADDRESS, ADDRESS_2], 'address-id': '7002' });
    assert.deepEqual([picked.info.address.recordId, picked.info.address.chosen], [7002, 'by --address-id']);
    const v0 = build(10, { metaOver: exchange, amount: '30', reason: '10173', addressRows: [{ ...ADDRESS, version: 0 }] });
    assert.equal(v0.info.address.version, 0);
});

test('describeCard: the card as the platform shows it, and why there is none — no key at all or an empty list', () => {
    assert.deepEqual(describeCard(stateOf({})), { present: false, listed: 'no negotiate_order in the detail' });
    assert.deepEqual(describeCard(stateOf({ negotiate_order: [] })), { present: false, listed: 'an empty negotiate_order' });
    const c = describeCard(stateOf({ negotiate_order: [CARD()] }));
    assert.deepEqual([c.present, c.negotiateId, c.scene, c.sceneName, c.statusName, c.canEdit, c.amount, c.returnsType], [true, 'N0001', 3, '部分退款', '协商中', true, { now: 10, original: 12.34 }, { now: 4, original: 4, cargoStatus: 2 }]);
});

test('judgeStart: a first offer needs the server\'s *_NEGOTIATE_START button; an existing offer is changed once while the card says can_edit, in its own scene', () => {
    const st = (o) => stateOf(o);
    const inputs = (o = {}) => inputsOf(o);
    assert.equal(judgeStart({ state: st({}), scene: 3, update: false, inputs: inputs() }).action.code, 'REFUND_ONLY_OPERATOR_NEGOTIATE_START');
    assert.match(judgeStart({ state: st({ actions: undefined }), scene: 3, update: false, inputs: inputs() }).conflict, /sent no action buttons/);
    assert.match(judgeStart({ state: st({ actions: [act('REFUND_ONLY_OPERATION_REFUND')] }), scene: 3, update: false, inputs: inputs() }).conflict, /does not offer 「协商修改售后」/);
    assert.equal(/it does carry/.test(judgeStart({ state: st({ actions: [act('REFUND_ONLY_OPERATION_REFUND')] }), scene: 3, update: false, inputs: inputs() }).conflict), false, 'only negotiation buttons are named as related');
    assert.match(judgeStart({ state: st({ actions: [act('RETURN_WAIT_AUDIT_OPERATOR_NEGOTIATE_START_X')] }), scene: 3, update: false, inputs: inputs() }).conflict, /does not offer.*it does carry RETURN_WAIT_AUDIT_OPERATOR_NEGOTIATE_START_X \(enabled\)/);
    assert.match(judgeStart({ state: st({ actions: [act('REFUND_ONLY_OPERATOR_NEGOTIATE_START', '协商修改售后', true, { hint: '已发起过协商' })] }), scene: 3, update: false, inputs: inputs() }).conflict,
        /disabled \(blocked\): 已发起过协商/);
    assert.throws(() => judgeStart({ state: st({ actions: [{ code: 'REFUND_ONLY_OPERATOR_NEGOTIATE_START', text: 'x' }] }), scene: 3, update: false, inputs: inputs() }), (e) => mismatch(e) && /no boolean blocked flag/.test(e.message));
    // an existing offer
    const withCard = st({ negotiate_order: [CARD()] });
    assert.match(judgeStart({ state: withCard, scene: 3, update: false, inputs: inputs() }).conflict, /already has a negotiation \(id N0001, scene 3, 协商中\).*--update/);
    assert.equal(judgeStart({ state: withCard, scene: 3, update: false, inputs: inputs({ amount: '10' }) }).atDesired, true, 'the same scene and amount: already there');
    assert.match(judgeStart({ state: withCard, scene: 3, update: false, inputs: inputs({ amount: '9' }) }).conflict, /already has a negotiation/);
    assert.match(judgeStart({ state: withCard, scene: 5, update: false, inputs: inputs({ scene: '5', amount: '10' }) }).conflict, /already has a negotiation/);
    // the type of the offer is part of "the same": another type is another offer, the same type (with nothing else asked) is already there
    assert.equal(judgeStart({ state: withCard, scene: 3, update: false, inputs: inputs({ type: 'refund-received' }) }).atDesired, true);
    assert.match(judgeStart({ state: withCard, scene: 3, update: false, inputs: inputs({ type: 'return-refund' }) }).conflict, /already has a negotiation/);
    assert.match(judgeStart({ state: withCard, scene: 3, update: false, inputs: inputs({ amount: '10', type: 'return-refund' }) }).conflict, /already has a negotiation/);
    assert.equal(judgeStart({ state: withCard, scene: 3, update: false, inputs: inputs({ amount: '10', type: 'refund-received' }) }).atDesired, true);
    // the change
    assert.equal(judgeStart({ state: withCard, scene: 3, update: true, inputs: inputs() }).existing.negotiateId, 'N0001');
    assert.match(judgeStart({ state: st({}), scene: 3, update: true, inputs: inputs() }).conflict, /no negotiation to change/);
    assert.match(judgeStart({ state: st({ negotiate_order: [CARD({ can_edit: false })] }), scene: 3, update: true, inputs: inputs() }).conflict, /not editable \(can_edit false\).*协商方案只可修改 1 次/);
    assert.match(judgeStart({ state: st({ negotiate_order: [CARD({ can_edit: undefined })] }), scene: 3, update: true, inputs: inputs() }).conflict, /can_edit not stated/);
    assert.match(judgeStart({ state: withCard, scene: 5, update: true, inputs: inputs({ scene: '5' }) }).conflict, /the card's scene 3.*--scene 5 is not it/);
    assert.throws(() => judgeStart({ state: st({ negotiate_order: [CARD({ negotiate_id: undefined })] }), scene: 3, update: true, inputs: inputs() }), mismatch);
});

test('readFormsState: the keys these forms read are typed strictly; the buyer\'s fields are not carried; a missing negotiate_order is "none", a malformed one is SCHEMA_MISMATCH', () => {
    const s = stateOf({ ticket_no: 'T12345', route_to_dispute: true, ship_without_logistic: false, negotiate_order: [CARD()] });
    assert.deepEqual([s.packageId, s.ticketNo, s.routeToDispute, s.shipWithoutLogistic, s.negotiateOrder.length], [PKG, 'T12345', true, false, 1]);
    assert.deepEqual(s.negotiateOrder[0], {
        negotiateId: 'N0001', negotiateScene: 3, status: 1, statusName: '协商中', canEdit: true, negotiateReturnsType: 4, originNegotiateReturnsType: 4, cargoStatus: 2, negotiateReturnsAmount: 10,
        originNegotiateReturnsAmount: 12.34, negotiateReturnsStatusName: null, originNegotiateReturnsStatusName: null, negotiateSceneName: '部分退款',
    });
    for (const v of PERSONAL_VALUES) assert.equal(JSON.stringify(s).includes(v), false, v);
    const plain = stateOf({});
    assert.deepEqual([plain.ticketNo, plain.routeToDispute, plain.shipWithoutLogistic, plain.negotiateOrder], [null, null, null, null]);
    assert.equal(stateOf({ route_to_dispute: 1 }).routeToDispute, true);
    const bad = (mut) => { const d = detailOf(order({ actions: [START] })); mut(d.after_sale); return d; };
    for (const [d, why] of [
        [bad((a) => { delete a.package_id; }), 'no package id'], [bad((a) => { a.ticket_no = 5; }), 'ticket as number'], [bad((a) => { a.route_to_dispute = 'yes'; }), 'dispute flag as text'],
        [bad((a) => { a.ship_without_logistic = 2; }), 'logistics flag 2'], [bad((a) => { a.negotiate_order = {}; }), 'card as object'], [bad((a) => { a.negotiate_order = ['x']; }), 'card entry as text'],
        [bad((a) => { a.negotiate_order = [{ negotiate_scene: 'x' }]; }), 'scene as text'], [bad((a) => { a.negotiate_order = [{ negotiate_id: {} }]; }), 'id as object'],
        [bad((a) => { a.negotiate_order = [{ can_edit: 'yes' }]; }), 'can_edit as text'], [bad((a) => { a.negotiate_order = [{ negotiate_returns_amount: '10' }]; }), 'amount as text'],
    ]) assert.throws(() => readFormsState(d, ID), mismatch, why);
});

test('previewBody: the form\'s keys with null for what the order has to say; observedAfter reads the card\'s first entry in whole 分', () => {
    const p = previewBody({ scene: 3, update: false, inputs: inputsOf({ amount: '10', type: 'return-refund', reason: '10173', 'template-comment': false, comment: '好' }), returnsId: ID });
    assert.deepEqual(p, {
        cargo_status: 0, negotiate_returns_type: 1, negotiate_returns_amount: 10, negotiate_returns_reason: 10173, negotiate_change_comment: null, merchant_comment: '好', negotiate_comment_desc: null,
        negotiate_scene: 3, returns_id: ID, package_id: null,
    });
    assert.deepEqual(Object.keys(previewBody({ scene: 20, update: true, inputs: inputsOf({ scene: '20', 'delay-days': '5' }), returnsId: ID })), [
        'cargo_status', 'negotiate_returns_type', 'negotiate_returns_amount', 'negotiate_returns_reason', 'negotiate_change_comment', 'merchant_comment', 'negotiate_comment_desc',
        'negotiate_delay_days', 'returns_address', 'negotiate_scene', 'returns_id', 'negotiate_id']);
    // the exchange forms carry their constants: 退货退款 with no goods state (type 1, cargo 0); 换货延期 the exchange's (type 2, cargo 0)
    const ex = previewBody({ scene: 10, update: false, inputs: inputsOf({ scene: '10' }), returnsId: ID });
    assert.deepEqual([ex.cargo_status, ex.negotiate_returns_type], [0, 1]);
    const dl = previewBody({ scene: 15, update: false, inputs: inputsOf({ scene: '15', 'delay-days': '5' }), returnsId: ID });
    assert.deepEqual([dl.negotiate_returns_type, dl.cargo_status, dl.negotiate_delay_days], [2, 0, 5]);
    assert.deepEqual(observedAfter(stateOf({ negotiate_order: [CARD({ negotiate_returns_amount: 0.1 + 0.2 })] })), { returnsId: ID, negotiateScene: 3, negotiateReturnsAmountFen: 30, negotiateReturnsType: 4, negotiateId: 'N0001' });
    assert.deepEqual(observedAfter(stateOf({})), { returnsId: ID });
    assert.throws(() => observedAfter(stateOf({ negotiate_order: [CARD({ negotiate_returns_amount: 10.005 })] })), mismatch, 'a card amount that is not a whole number of 分 is not rounded away');
});

// ════════ the registry holds each write to the page's request ════════

test('the registry: create_negotiate is the scene\'s field set exactly — the envelope with package_id, no negotiate_id, no more, no fewer; the platform\'s numbers and the page\'s words are held to their shapes', () => {
    const good = build(3, { amount: '10', timeoutModule: true }).wire;
    assert.equal(assertWriteRequest(post(CREATE, good), 'aftersale.negotiate.create').id, 'aftersale.negotiate.create');
    assert.equal(assertWriteRequest(post(CREATE, JSON.stringify(good)), 'aftersale.negotiate.create').id, 'aftersale.negotiate.create');
    const without = (k) => Object.fromEntries(Object.entries(good).filter(([key]) => key !== k));
    for (const [bad, re, why] of [
        [{ ...good, negotiate_scene: 99 }, /negotiate_scene must be a scene number/, 'an unknown scene'], [{ ...good, negotiate_scene: '3' }, /negotiate_scene must be a scene number/, 'a text scene'],
        [{ ...good, negotiate_scene: 28 }, /requires proof photos/, 'scene 28'], [{ ...good, negotiate_proof_photos: [] }, /negotiate_proof_photos/, 'a proof key'],
        [{ ...good, returns_id: 'a b' }, /returns_id must be/, 'a bad id'], [without('package_id'), /package_id must be/, 'no package'], [{ ...good, negotiate_id: 'N1' }, /no negotiate_id/, 'the update\'s key'],
        [{ ...good, timeout_auto_reject_enabled: 1 }, /timeout_auto_reject_enabled must be 0/, 'the module on'], [{ ...good, reason: 10170 }, /reason/, 'the module\'s reason'],
        [{ ...good, audit_description: 'x'.repeat(12) }, /audit_description/, 'the module\'s words'], [{ ...good, reject_proof_photos: [] }, /reject_proof_photos/, 'the module\'s photos'],
        [{ ...good, ignore_warning: true }, /continue \/ bypass flag/, 'a flag'], [{ ...good, confirm_delivery: true }, /continue \/ bypass flag/, 'a delivery flag'], [{ ...good, force: true }, /continue \/ bypass flag/, 'force'],
        [{ ...good, negotiate_delay_days: 5 }, /has no field negotiate_delay_days/, 'another scene\'s field'], [{ ...good, returns_address: {} }, /has no field returns_address/, 'the address on a scene without one'],
        [without('merchant_comment'), /needs merchant_comment/, 'no words'], [{ ...good, merchant_comment: ' ' }, /merchant_comment must be/, 'blank words'], [{ ...good, merchant_comment: 'x'.repeat(301) }, /merchant_comment must be/, 'words over 300'],
        [{ ...good, negotiate_returns_amount: 0 }, /negotiate_returns_amount must be a number of 元 above 0/, 'zero'], [{ ...good, negotiate_returns_amount: '10' }, /negotiate_returns_amount must be/, 'a text amount'],
        [{ ...good, negotiate_returns_amount: 10.005 }, /at most two decimals/, 'three decimals'], [{ ...good, negotiate_returns_amount: 1000.5e3 }, /not above 1000000/, 'a million and more'],
        [{ ...good, negotiate_returns_amount: 1234 }, null, 'a big whole number is a number of 元 (the ceiling is the command\'s)'],
        [{ ...good, negotiate_returns_reason: 0 }, /negotiate_returns_reason must be/, 'reason 0'], [{ ...good, negotiate_returns_reason: '10170' }, /negotiate_returns_reason must be/, 'a text reason'],
        [{ ...good, negotiate_returns_type: 2, cargo_status: 0 }, /is not a choice of this scene's form/, 'an exchange type in a refund scene'], [{ ...good, cargo_status: 0 }, /not a choice/, 'a goods state that does not go with the type'],
        [{ ...good, negotiate_change_comment: 5 }, /negotiate_change_comment must be/, 'a number change text'], [{ ...good, negotiate_change_comment: null }, /negotiate_change_comment must be/, 'a null change text outside scene 26'],
        [{ ...good, negotiate_comment_desc: 5 }, /negotiate_comment_desc must be/, 'a number scene text'],
    ]) {
        if (re === null) { assert.equal(assertWriteRequest(post(CREATE, bad), 'aftersale.negotiate.create').id, 'aftersale.negotiate.create', why); continue; }
        assert.throws(() => assertWriteRequest(post(CREATE, bad), 'aftersale.negotiate.create'), (e) => refused(e) && re.test(e.message), why);
    }
    // camelCase is not the wire
    assert.throws(() => assertWriteRequest(post(CREATE, { negotiateScene: 3, returnsId: ID, packageId: PKG }), 'aftersale.negotiate.create'), refused);
    // the method, the other write's path and a body that is not an object
    assert.throws(() => assertWriteRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${CREATE}` }, 'aftersale.negotiate.create'), refused);
    assert.throws(() => assertWriteRequest(post(UPDATE, good), 'aftersale.negotiate.create'), refused);
    assert.throws(() => assertWriteRequest(post(CREATE, '[1]'), 'aftersale.negotiate.create'), refused);
    assert.throws(() => assertWriteRequest(post(CREATE, undefined), 'aftersale.negotiate.create'), refused);
    assert.throws(() => assertWriteRequest(post(`${CREATE}?x=1`, good), 'aftersale.negotiate.create'), refused, 'a query the page does not send');
});

test('the registry: update_negotiate carries negotiate_id (a whole number or an id text) and no package_id; every scene family\'s body passes its own entry and no other scene\'s field set', () => {
    const upd = build(3, { amount: '10', update: true, state: stateOf({ negotiate_order: [CARD()] }) }).wire;
    assert.equal(assertWriteRequest(post(UPDATE, upd), 'aftersale.negotiate.update').id, 'aftersale.negotiate.update');
    assert.equal(assertWriteRequest(post(UPDATE, { ...upd, negotiate_id: 12345 }), 'aftersale.negotiate.update').id, 'aftersale.negotiate.update');
    for (const [bad, re, why] of [
        [{ ...upd, package_id: PKG }, /carries no package_id/, 'the create\'s key'], [{ ...upd, negotiate_id: '' }, /negotiate_id must be/, 'empty id'], [{ ...upd, negotiate_id: 0 }, /negotiate_id must be/, 'id 0'],
        [{ ...upd, negotiate_id: { id: 1 } }, /negotiate_id must be/, 'an object id'], [{ ...upd, negotiate_id: 'a b' }, /negotiate_id must be/, 'a spaced id'],
    ]) assert.throws(() => assertWriteRequest(post(UPDATE, bad), 'aftersale.negotiate.update'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest(post(CREATE, upd), 'aftersale.negotiate.create'), refused, 'an update body under the create entry');
    // each family: what the builder makes passes; a field of another family is refused
    const exchange = { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 30, can_apply_total_amount: 30, origin_returns_address: { seller_address_record_id: 7002 }, merchant_comment: '商家签收X天后发货' };
    const statuses = STATUS_ROWS.map((s) => ({ status: s.status, name: s.status_name }));
    const bodies = {
        6: build(6, { amount: '8' }).wire, 7: build(7, { amount: '10', reason: '10173' }).wire, 9: build(9, { metaOver: exchange, amount: '10', reason: '10173' }).wire,
        10: build(10, { metaOver: exchange, amount: '10', reason: '10173', addressRows: [ADDRESS, ADDRESS_2] }).wire,
        20: build(20, { metaOver: { ...exchange, origin_negotiate_delay_days: 3 }, amount: '10', reason: '10173', 'delay-days': '5', addressRows: [ADDRESS, ADDRESS_2] }).wire,
        15: build(15, { metaOver: exchange, 'delay-days': '5' }).wire, 4: build(4, { metaOver: { origin_returns_status: 3 }, statuses }).wire, 24: build(24, { metaOver: { origin_returns_status: 3 }, statuses }).wire,
        26: build(26, {}).wire,
    };
    for (const [n, body] of Object.entries(bodies)) {
        assert.equal(negotiateProblem(body, false), null, `scene ${n}`);
        assert.equal(assertWriteRequest(post(CREATE, body), 'aftersale.negotiate.create').id, 'aftersale.negotiate.create', `scene ${n}`);
        // the same body under another form's scene number has the wrong field set
        const other = Number(n) === 26 ? 3 : 26;
        assert.match(negotiateProblem({ ...body, negotiate_scene: other }, false) ?? '', /has no field|needs|not a choice|negotiate_change_comment/, `scene ${n} as ${other}`);
    }
    // the address record: its keys are the seller's record's, its id a whole number
    const ten = bodies[10];
    for (const [addr, re] of [[{ ...ten.returns_address, extra_key: 1 }, /not a field of the seller's address record/], [{ ...ten.returns_address, seller_address_record_id: '7002' }, /seller_address_record_id/],
        [{ ...ten.returns_address, phone: {} }, /text, a number, a flag or null/], ['x', /must be the seller's return-address record/]]) {
        assert.match(negotiateProblem({ ...ten, returns_address: addr }, false), re);
    }
});

test('the registry entries: buyer-contact, no undo, read by `aftersale`, the keys are the union of the forms\' with the envelope; none is a registered read; both are signed as the after-sales app', () => {
    for (const id of ['aftersale.negotiate.create', 'aftersale.negotiate.update']) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method], ['buyer-contact', null, 'aftersale', null, 'POST'], id);
        assert.equal(isReadRequest('POST', e.path, '{}'), false, id);
        assert.match(e.note, /没有撤销|所以没有撤销/, id);
        assert.ok(e.evidence.length > 200, id);
        for (const k of ['negotiate_scene', 'returns_id', 'timeout_auto_reject_enabled', 'returns_address', 'negotiate_delay_days', 'negotiate_returns_status']) assert.ok(e.keys.includes(k), `${id} ${k}`);
        assert.equal(e.keys.includes('negotiate_proof_photos'), false, id);
    }
    assert.ok(writeEntry('aftersale.negotiate.create').keys.includes('package_id') && !writeEntry('aftersale.negotiate.create').keys.includes('negotiate_id'));
    assert.ok(writeEntry('aftersale.negotiate.update').keys.includes('negotiate_id') && !writeEntry('aftersale.negotiate.update').keys.includes('package_id'));
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.negotiate.create', 'aftersale.negotiate.update']);
});

// ════════ the command ════════

test('preview: the exact request, nothing read, nothing sent; what the order has to say is null in it; scene 28 says it is refused at --execute', async () => {
    const x = await run({ amount: '10', 'template-comment': false, comment: '好' }, {});
    assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall, x.r.write.id, x.r.write.risk, x.r.write.undo, x.out.exitCode], [0, false, 'PREVIEW_ONLY', 'aftersale.negotiate.create', 'buyer-contact', null, 0]);
    assert.deepEqual(x.it.request, {
        method: 'POST', url: `https://ark.xiaohongshu.com${CREATE}`, headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        body: {
            cargo_status: null, negotiate_returns_type: null, negotiate_returns_amount: 10, negotiate_returns_reason: null, negotiate_change_comment: null, merchant_comment: '好', negotiate_comment_desc: null,
            negotiate_scene: 3, returns_id: ID, package_id: null,
        },
    });
    assert.match(x.r.note, /nothing was read or sent.*cannot be taken back/);
    assert.match(x.r.reaches, /the buyer, at once/);
    assert.equal(x.r.mode, 'create (the first offer)');
    const u = await run({ update: true, amount: '10' }, {});
    assert.equal(u.r.write.id, 'aftersale.negotiate.update');
    assert.equal(u.it.request.body.negotiate_id, null);
    assert.equal('package_id' in u.it.request.body, false);
    const proof = await run({ scene: '28' }, {});
    assert.match(proof.r.note, /scene 28 is refused at --execute: 需要上传凭证，本命令不支持/);
    assert.equal(proof.h.seen.length, 0);
});

test('execute (create, scene 3): list, detail, scene template, reasons, gate, ONE POST with the page\'s bytes, detail again → ACCEPTED_UNVERIFIED with the card\'s scene, amount and type read back and the words not verifiable', async () => {
    const { r, it, h, st, out } = await run({ amount: '10', execute: true }, {});
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, 'GET query_negotiate_scene_template', 'POST ark_return_reasons', 'POST gray/config/get_by_scene_keys', 'POST create_negotiate', DETAIL]);
    const q = new URLSearchParams(h.seen[0].search);
    assert.deepEqual([q.get('keywords'), q.get('page'), q.get('number')], [ID, '1', '20']);
    assert.equal(h.seen[2].search, `?returns_id=${ID}`);
    assert.deepEqual(st.reads.find((x) => x.reasons).reasons, { returns_id: ID, package_id: PKG, return_types: [4], cargo_status: 2 }, 'the page asks for the reasons of the form\'s type and goods state');
    const sent = h.seen.find((s) => s.method === 'POST' && s.pathname === CREATE);
    assert.equal(sent.rawBody, JSON.stringify({
        cargo_status: 2, negotiate_returns_type: 4, negotiate_returns_amount: 10, negotiate_returns_reason: 10170,
        negotiate_change_comment: '售后类型：仅退款 已收到货（未修改），售后原因：拍错了（未修改），退款金额：¥10.00（原¥12.34）', merchant_comment: '您好，我们建议部分退款',
        negotiate_comment_desc: '该方案将发送给买家', negotiate_scene: 3, returns_id: ID, timeout_auto_reject_enabled: 0, package_id: PKG,
    }), 'the bytes of the page\'s request');
    assert.equal('bill-type' in sent.headers, false, 'the after-sales wrapper does not send bill-type');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, ID, 'UNCERTAIN']);
    assert.deepEqual(it.readBack.matched, ['negotiateScene', 'negotiateReturnsAmountFen', 'negotiateReturnsType']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.readBack.cannotVerify.map((c) => c.field).sort(), ['cargo_status', 'merchant_comment', 'negotiate_change_comment', 'negotiate_comment_desc', 'negotiate_returns_reason', 'timeout_auto_reject_enabled']);
    assert.match(it.detail, /sent but not verifiable: .*merchant_comment/);
    assert.equal(it.readBack.info.card.present, true);
    assert.deepEqual(it.readBack.info.card.amount, { now: 10, original: 12.34 });
    assert.equal('undo' in it, false, 'an offer cannot be taken back');
    assert.match(it.recheck, /^xhs aftersale --id R9000000000000001 .*read before sending anything again/);
    assert.equal(h.notes.some((n) => /\[CONFIRM\] R9000000000000001: make the offer of scene 3 \(部分退款\) — refund 10\.00 元 \(--amount\)/.test(n)), true);
    assert.deepEqual(it.state.status, { before: 1, after: 1 });
});

test('execute (update, scene 3): the card\'s id goes in the body, no package_id, the card must be editable and in the same scene; after it the card shows the new amount and can_edit false', async () => {
    const ord = order({ actions: [], negotiate_order: [CARD()] });
    const { it, h, st } = await run({ update: true, amount: '9', execute: true }, { ord });
    const sent = st.writes[0];
    assert.equal(sent.pathname, UPDATE);
    assert.equal(sent.body.negotiate_id, 'N0001');
    assert.equal('package_id' in sent.body, false);
    assert.equal(sent.body.negotiate_returns_amount, 9);
    assert.equal(sent.body.negotiate_change_comment, '售后类型：仅退款 已收到货（未修改），售后原因：拍错了（未修改），退款金额：¥9.00（原¥12.34）');
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.matched, ['negotiateScene', 'negotiateReturnsAmountFen', 'negotiateReturnsType', 'negotiateId']);
    assert.equal(it.readBack.info.card.canEdit, false);
    assert.equal(seq(h).filter((s) => s.startsWith('POST') && s.includes('negotiate')).length, 1);
});

test('nothing is sent unless the platform offers the way in and the page\'s checks pass: no buttons, another form\'s button, blocked, an offer already made, not editable, a scene the platform does not offer, a form that fails', async () => {
    const cases = [
        [{}, { ord: order({ actions: undefined, status: 4 }) }, /sent no action buttons/, 'finished'],
        [{}, { ord: order({ actions: [act('REFUND_ONLY_OPERATION_REJECT', '拒绝')] }) }, /does not offer 「协商修改售后」/, 'no such button'],
        [{}, { ord: order({ actions: [act('REFUND_ONLY_OPERATOR_NEGOTIATE_START', '协商修改售后', true, { hint: '买家处理中' })] }) }, /disabled \(blocked\): 买家处理中/, 'blocked'],
        [{ amount: '10' }, { ord: order({ actions: [START], negotiate_order: [CARD({ negotiate_returns_amount: 9 })] }) }, /already has a negotiation .*--update/, 'an offer exists'],
        [{ update: true, amount: '10' }, { ord: order({ actions: [], negotiate_order: [CARD({ can_edit: false })] }) }, /not editable/, 'not editable'],
        [{ update: true, amount: '10', scene: '5' }, { ord: order({ actions: [], negotiate_order: [CARD()] }) }, /the card's scene 3/, 'another scene'],
        [{ amount: '10' }, { scenes: [meta(5)] }, /does not offer scene 3 \(PARTIAL_REFUND\) for this order; it offers 5/, 'scene not offered'],
        [{ amount: '10' }, { scenes: null }, /offers no list at all \(the platform leaves the list out/, 'the finished order\'s answer: no list'],
        [{ amount: '10' }, { scenes: [] }, /offers no scene/, 'an empty list'],
        [{ amount: '99' }, {}, /退货金额不能大于订单商品总金额/, 'above the ceiling'],
        [{ amount: '10', reason: '10171' }, {}, /locks 售后原因/, 'a locked reason'],
        [{ scene: '1', amount: '10' }, { scenes: [meta(1)] }, /请修改售后类型/, 'scene 1 without a type change'],
        [{ scene: '28' }, { scenes: [meta(28, { origin_returns_type: 2, cargo_status: undefined })] }, /^nothing was sent: 需要上传凭证，本命令不支持/, 'proof photos'],
        [{ amount: '10' }, { listRows: [] }, /the after-sales list has no order R9000000000000001/, 'unknown id'],
        [{ amount: '10' }, { listRows: [{ ...rowOf(order()), status: 3 }] }, /list row and the detail disagree on status/, 'row and detail disagree'],
        [{ amount: '10' }, { scenes: [meta(3, { package_id: 'P000000000009' })] }, /the scene template names package P000000000009/, 'package disagreement'],
    ];
    for (const [opts, cfg, re, why] of cases) {
        const { it, st, h, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        assert.equal(h.seen.every((s) => s.method === 'GET' || [REASONS, GATES, STATUSES].includes(s.pathname)), true, `${why}: only reads`);
    }
    const unknown = await run({ amount: '10', execute: true }, { listRows: [] });
    assert.deepEqual(seq(unknown.h), ['GET returns/v3'], 'the detail of an unknown id is a server error: it is not asked');
    // a type the form cannot offer ends the run at once: only the list, the detail and the scene template are read
    const noType = await run({ amount: '10', type: 'return-refund', execute: true }, { ord: order({ actions: [START], ship_without_logistic: true }) });
    assert.equal(noType.it.outcome, 'STATE_CONFLICT');
    assert.match(noType.it.detail, /ships without logistics, so the form drops 退货退款/);
    assert.deepEqual(seq(noType.h), ['GET returns/v3', DETAIL, 'GET query_negotiate_scene_template']);
    // an offer equal to the order's own: the page's 「当前方案与原方案一致」, here at desired
    const same = await run({ amount: '12.34', execute: true }, {});
    assert.deepEqual([same.it.outcome, same.st.writes.length, same.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    assert.match(same.it.detail, /already at the requested value; nothing was sent/);
    // the same offer made already (a lost answer, a retry): the card shows it
    const again = await run({ amount: '10', execute: true }, { ord: order({ actions: [START], negotiate_order: [CARD()] }) });
    assert.deepEqual([again.it.outcome, again.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('what cannot be read is refused before sending (FAILED, not sent), never guessed: a button with no blocked flag, a scene row with a text amount, a gray switch the platform does not name, an address list with a hole', async () => {
    const cases = [
        [{ ord: order({ actions: [{ code: 'REFUND_ONLY_OPERATOR_NEGOTIATE_START', text: '协商修改售后' }] }) }, /no boolean blocked flag/, {}],
        [{ scenes: [meta(3, { can_apply_total_amount: '12.34' })] }, /can_apply_total_amount is not a number|canApplyTotalAmount is not a number/, {}],
        [{ templateAnswer: ok({ success: false }) }, /inner answer is not success true/, {}],
        [{ gray: undefined }, /is not named in the platform's answer/, {}],
    ];
    for (const [cfg, re] of cases) {
        const p = platform(cfg);
        const h = harness((r) => {
            const body = p.handler(r);
            if (cfg.gray === undefined && r.pathname === GATES) return ok({ success: true, code: 0, configs: {} });
            return body;
        });
        const out = await cmd.run({ id: ID, scene: '3', 'template-comment': true, amount: '10', execute: true }, h.ctx);
        const it = out.result.items[0];
        assert.deepEqual([it.outcome, it.notSent, p.st.writes.length, out.exitCode], ['FAILED', true, 0, 1]);
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
    // an exchange order: no gate is read (the page appends no module payload for it), and the body carries none
    const ex = await run({ scene: '9', amount: '10', reason: '10173', execute: true }, {
        ord: order({ return_type: 2, actions: [act('EXCHANGE_AUDIT_OPERATOR_NEGOTIATE_START', '协商修改售后')] }),
        scenes: [meta(9, { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 12.34 })],
    });
    assert.equal(ex.st.reads.includes('gates'), false);
    assert.equal('timeout_auto_reject_enabled' in ex.st.writes[0].body, false);
    assert.equal(ex.it.outcome, 'ACCEPTED_UNVERIFIED');
    // the gray off: no module payload either
    const off = await run({ amount: '10', execute: true }, { gray: 0 });
    assert.equal('timeout_auto_reject_enabled' in off.st.writes[0].body, false);
});

test('the address scenes: the address list is read with the page\'s camelCase query, the record goes into the body whole, and the result shows none of it — --raw shows it and is marked sensitive', async () => {
    const ord = order({ return_type: 2, actions: [act('EXCHANGE_AUDIT_OPERATOR_NEGOTIATE_START', '协商修改售后')] });
    const scenes = [meta(10, { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 30, can_apply_total_amount: 30, origin_returns_address: { sellerAddressRecordId: 7002 } })];
    const { r, it, h, st, out } = await run({ scene: '10', amount: '30', reason: '10173', execute: true }, { ord, scenes, addresses: [ADDRESS, ADDRESS_2] });
    const addr = h.seen.find((s) => s.pathname === ADDRESSES);
    assert.equal(addr.search, `?pageSize=200&pageIndex=1&returnsId=${ID}`);
    assert.equal(st.writes[0].body.returns_address.seller_address_record_id, 7002);
    assert.equal(st.writes[0].body.returns_address.seller_id, 'SELLER-ID-0001', 'the page sends the record as the platform gave it');
    assert.equal(it.request.body.returns_address.startsWith('(withheld'), true);
    assert.equal(out.sensitive, undefined);
    const text = JSON.stringify(r);
    for (const v of [...ADDRESS_VALUES, ...PERSONAL_VALUES]) assert.equal(text.includes(v), false, v);
    const raw = await run({ scene: '10', amount: '30', reason: '10173', execute: true, raw: true }, { ord, scenes, addresses: [ADDRESS, ADDRESS_2] });
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.it.request.body.returns_address.seller_address_record_id, 7002);
    assert.equal(raw.h.notes.some((n) => /\[RAW\].*return-address record/.test(n)), true);
    // a full page of 200 rows is a list that may go on: not read as complete
    const full = Array.from({ length: 200 }, (_, i) => ({ ...ADDRESS, sellerAddressRecordId: i + 1 }));
    const big = await run({ scene: '10', amount: '30', reason: '10173', execute: true }, { ord, scenes, addresses: full });
    assert.deepEqual([big.it.outcome, big.it.notSent, big.st.writes.length], ['FAILED', true, 0]);
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with the card as it is (no offer), the reads repeated without re-sending, and the recheck command', async () => {
    const { it, st, h, out } = await run({ amount: '10', execute: true }, { effect: 'none' });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.equal(it.readBack.reads, 4);
    assert.deepEqual(it.readBack.unverified, ['negotiateScene', 'negotiateReturnsAmountFen', 'negotiateReturnsType']);
    assert.match(it.detail, /not found in the read-back: negotiateScene, negotiateReturnsAmountFen, negotiateReturnsType/);
    assert.match(it.recheck, /^xhs aftersale --id/);
    assert.equal(it.readBack.info.card.present, false);
    // the card shows another amount: a mismatch, named
    const other = await run({ amount: '10', execute: true }, { effect: 'other-amount' });
    assert.equal(other.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(other.it.readBack.mismatched, [{ field: 'negotiateReturnsAmountFen', requested: 1000, observed: 1100 }]);
    assert.equal(other.st.writes.length, 1);
});

test('the platform\'s no — at the top (FAILED, one request), inside an ok answer (read back all the same), and as a second confirmation (reject_dialog: its words are shown, nothing is pressed)', async () => {
    const top = await run({ amount: '10', execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([top.it.outcome, top.out.exitCode, top.st.writes.length], ['FAILED', 1, 1]);
    assert.match(top.it.detail, /the platform said no: 无权限/);
    assert.equal('undo' in top.it, false);
    const inner = await run({ amount: '10', execute: true }, { effect: 'none', data: { success: false, message: '已发起过协商' } });
    assert.equal(inner.it.outcome, 'FAILED');
    assert.match(inner.it.detail, /refused the object: 已发起过协商; the read-back shows the requested state was not reached/);
    assert.equal(inner.st.writes.length, 1);
    const dialog = await run({ amount: '10', execute: true }, {
        answer: { code: 0, success: false, msg: 'ok', data: { reject_dialog: { title: '二次确认', content: '请确认', operations: [{ code: 'CONTINUE', text: '继续' }] } } },
    });
    // a body with no ok verdict is the platform's no: its dialog is on the row
    assert.equal(dialog.it.outcome, 'FAILED');
    assert.equal(dialog.st.writes.length, 1, 'never re-sent');
    assert.match(dialog.it.detail, /second confirmation — reject_dialog: 二次确认 — 请确认; this tool does not press 继续/);
    assert.deepEqual(dialog.it.platformDialog.operations, [{ code: 'CONTINUE', text: '继续' }]);
});

test('a detail that lags the write is read again with a wait; the POST is sent once; a read-back that fails after the send is ACCEPTED_UNVERIFIED with the recheck command', async () => {
    const lag = await run({ amount: '10', execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.h.sleeps], ['ACCEPTED_UNVERIFIED', 1, [2000, 2000]]);
    assert.deepEqual(lag.it.readBack.matched, ['negotiateScene', 'negotiateReturnsAmountFen', 'negotiateReturnsType']);
    const p = platform({ });
    const h = harness((r) => {
        if (r.pathname === detailPath() && p.st.writes.length) return { code: -1, success: false, msg: '[服务端处理失败] 用户区域路由失败' };
        return p.handler(r);
    });
    const out = await cmd.run({ id: ID, scene: '3', 'template-comment': true, amount: '10', execute: true }, h.ctx);
    const it = out.result.items[0];
    assert.deepEqual([it.outcome, p.st.writes.length, out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.match(it.detail, /sent and accepted, but the read-back failed/);
    assert.match(it.recheck, /xhs aftersale --id/);
});

test('the order\'s own status, type and amounts that moved beside the offer are reported (CHANGED_WITH_SIDE_EFFECT is not reachable while the words are unverifiable: they are listed on the row)', async () => {
    const p = platform({});
    const h = harness((r) => {
        const body = p.handler(r);
        if (r.pathname === detailPath() && p.st.writes.length) body.data.after_sale.applied_amount = 99;
        return body;
    });
    const out = await cmd.run({ id: ID, scene: '3', 'template-comment': true, amount: '10', execute: true }, h.ctx);
    const it = out.result.items[0];
    assert.deepEqual(it.readBack.sideEffects, ['applied_amount']);
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
});

test('the buyer\'s data is never in the result — not in the preview, not in a conflict, not after a send', async () => {
    const runs = [
        await run({ amount: '10' }, {}),
        await run({ amount: '10', execute: true }, {}),
        await run({ amount: '10', execute: true }, { ord: order({ actions: undefined, status: 4 }) }),
        await run({ amount: '10', execute: true }, { effect: 'none' }),
    ];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...PERSONAL_VALUES, 'Item 1 Alpha', 'ORD0001']) assert.equal(text.includes(v), false, v);
    }
});

test('every request of the command is made as fulfillmentaftersaleark, the application of the page (the address list and the gate included)', async () => {
    const p = platform({ ord: order({ actions: [act('EXCHANGE_AUDIT_OPERATOR_NEGOTIATE_START')], return_type: 2 }), scenes: [meta(10, { origin_returns_type: 2, cargo_status: undefined, origin_refund_amount: 30, can_apply_total_amount: 30 })], addresses: [ADDRESS] });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
        return t;
    };
    await cmd.run({ id: ID, scene: '10', amount: '30', reason: '10173', 'template-comment': true, execute: true }, h.ctx);
    assert.ok(apps.length >= 6);
    assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{ id: '' }, { id: 'a b' }, { id: undefined }, { scene: undefined }, { scene: '99' }, { comment: undefined, 'template-comment': undefined }, { amount: 'abc' }, { type: 'x' }, { scene: '4', amount: '1' },
        { 'delay-days': '5' }, { reason: '0' }, { 'address-id': '1' }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ id: ID, scene: '3', 'template-comment': true, ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const noSite = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ id: ID, scene: '3', 'template-comment': true, site: '' }, noSite.ctx), usage, 'an empty --site is an unknown site (also for a preview)');
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        for (const update of [false, true]) {
            const h = harness(() => { throw new Error('nothing should be sent'); });
            h.ctx.env = via.env;
            await assert.rejects(() => cmd.run({ id: ID, scene: '3', 'template-comment': true, amount: '10', update, execute: true, ...via.opts }, h.ctx), usage);
            assert.deepEqual([h.seen.length, h.notes], [0, []]);
        }
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --transport http is refused; the command is listed with its warning', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-negotiate'], ['aftersale-negotiate', '--id', ID], ['aftersale-negotiate', '--id', ID, '--scene', '3'], ['aftersale-negotiate', '--id', ID, '--scene', '99', '--template-comment'],
            ['aftersale-negotiate', '--id', ID, '--scene', '3', '--template-comment', '--bogus'], ['aftersale-negotiate', '--id', ID, '--scene', '4', '--template-comment', '--amount', '1']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['aftersale-negotiate', '--id', ID, '--scene', '3', '--amount', '10', '--comment', '好的'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.negotiate_returns_amount, 10);
        assert.equal(chrome.count(), 0);
        const http = await cli(['aftersale-negotiate', '--id', ID, '--scene', '3', '--amount', '10', '--comment', '好的', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        const listed = (await cli(['--help'], {})).stdout;
        assert.match(listed, /\n  aftersale-negotiate .*cannot be taken back/);
        const help = (await cli(['aftersale-negotiate', '--help'], {})).stdout;
        assert.match(help, /--scene <n>/);
        assert.match(help, /28 待商家收货时换货转退货  \(needs proof photos: not built\)/);
    } finally { await chrome.close(); }
});
