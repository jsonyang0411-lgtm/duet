// The pure helpers the five 售后 form commands share (src/ark/aftersale-forms-write.mjs): money in and out (元 typed ↔ whole 分, a platform's 元 number → 分), the seller's own words and
// the box they go into, the detail's negotiation card and the keys these forms read, the platform's second-confirmation dialog, and the registry's shape checks. Each command's
// own test file drives the helpers through the command; this one holds each to its boundary directly. Every value is fictitious.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    APPEAL_IN_PROGRESS, APPEAL_STATUS, APPEAL_WAIT, ASSISTANT_ACTIONS, FREIGHT_MAX_FEN, MESSAGE_APPLY_CODES, NEGOTIATE_SCENES, NEGOTIATE_SCENE_NUMBERS, NEGOTIATE_START_CODES, PROOF_APPLY_CODES,
    PROOF_CONFLICT, appealProblem, assistantChangeProblem, dialogFailure, either, fenText, fenToYuan, freightProblem, negotiateOrderOf, negotiateProblem, platformYuanToFen, readFormsState,
    supplyProofProblem, wordsOf, yuanToFen,
} from '../src/ark/aftersale-forms-write.mjs';
import { negotiateOptions } from '../src/ark/aftersale-negotiate.mjs';
import { withhold } from '../src/commands/aftersale-forms.mjs';
import { mismatch, usage } from './support/http-harness.mjs';
import { ID, PKG, detailOf, order } from './support/aftersale-forms-platform.mjs';

// ════════ money ════════

test('yuanToFen: 元 typed is whole 分 — digits, at most two decimals, no sign, no exponent, no float arithmetic; a number is read as its shortest text', () => {
    const cases = [['0', 0], ['0.5', 50], ['0.05', 5], ['12.3', 1230], ['12.34', 1234], ['1000', 100_000], ['999999999.99', 99_999_999_999], [' 5 ', 500], [12.5, 1250], [0.1, 10], [1.15, 115], [8.2, 820], ['0.07', 7]];
    for (const [input, fen] of cases) assert.equal(yuanToFen(input), fen, String(input));
    for (const bad of ['', ' ', '1.234', '-1', '+1', '1e2', '01', '.5', '5.', '1,000', '１２', '1000000000', '99999999999', 'abc', null, undefined, NaN, Infinity, -1, {}, [], true]) {
        assert.throws(() => yuanToFen(bad), usage, JSON.stringify(bad));
    }
    // the message names the option and shows what was given (cut)
    assert.throws(() => yuanToFen('x'.repeat(40), '--amount'), (e) => usage(e) && /^\[USAGE\] --amount takes 元 with at most two decimals, such as 12\.34 \(got "x{24}"\)/.test(e.message));
    assert.throws(() => yuanToFen('-1'), (e) => /^\[USAGE\] the amount takes 元/.test(e.message), 'the default name');
});

test('platformYuanToFen: a platform\'s 元 number is whole 分 or a changed answer — never rounded away', () => {
    assert.deepEqual([12.34, 0.1 + 0.2, 0, 1000, 8.2, 86.5, 0.01, 258.0].map((v) => platformYuanToFen(v)), [1234, 30, 0, 100_000, 820, 8650, 1, 25_800]);
    for (const bad of [10.005, 0.001, 12.345, '12', null, undefined, NaN, Infinity, {}]) assert.throws(() => platformYuanToFen(bad, 'the card amount'), mismatch, String(bad));
    assert.throws(() => platformYuanToFen('x', 'the card amount'), (e) => /^\[SCHEMA_MISMATCH\] the card amount is not a number \(元\)/.test(e.message));
    assert.throws(() => platformYuanToFen(10.005, 'the card amount'), (e) => /^\[SCHEMA_MISMATCH\] the card amount \(10\.005\) is not a whole number of 分/.test(e.message));
});

test('fenToYuan / fenText: the 元 number a body carries and the text a message shows', () => {
    assert.deepEqual([1234, 0, 5, 100_000, 820, 8650].map(fenToYuan), [12.34, 0, 0.05, 1000, 8.2, 86.5]);
    assert.deepEqual([1234, 0, 5, 100_000, 820, 8650].map(fenText), ['12.34', '0.00', '0.05', '1000.00', '8.20', '86.50']);
    assert.equal(fenToYuan(1234) * 100, 1234);
});

// ════════ words ════════

test('wordsOf: the seller\'s own words — required, sent as typed, held to the box the page has (its limit counts UTF-16 units)', () => {
    const box = { name: 'the words', option: '--text', max: 5 };
    assert.equal(wordsOf('你好', box), '你好');
    assert.equal(wordsOf('  你好  ', { ...box, max: 8 }), '  你好  ', 'sent as typed: not trimmed');
    assert.equal(wordsOf('12345', box), '12345');
    assert.throws(() => wordsOf('123456', box), (e) => usage(e) && /^\[USAGE\] --text has 6 characters; the page's box takes at most 5/.test(e.message));
    // a blank, an absent value and a value that is not text have no words
    for (const bad of [undefined, null, '', '   ', '\n', 5, {}, []]) {
        assert.throws(() => wordsOf(bad, box), (e) => usage(e) && /^\[USAGE\] --text is required: the words \(not empty, at most 5\)/.test(e.message), JSON.stringify(bad));
    }
    // the name stands in when there is no option
    assert.throws(() => wordsOf('', { name: '修改说明', max: 100 }), (e) => /^\[USAGE\] 修改说明 is required: 修改说明 \(not empty, at most 100\)/.test(e.message));
    // an emoji is two units: the box counts units, so 3 of them do not fit 5
    assert.throws(() => wordsOf('😀😀😀', box), (e) => usage(e) && /has 6 characters/.test(e.message));
    assert.equal(wordsOf('😀😀', box), '😀😀');
});

// ════════ the order as the forms read it ════════

test('negotiateOrderOf: the card is null when the detail has none, a list of typed entries otherwise; an id is an id text or a positive whole number', () => {
    assert.equal(negotiateOrderOf(undefined, ID), null);
    assert.equal(negotiateOrderOf(null, ID), null);
    assert.deepEqual(negotiateOrderOf([], ID), []);
    const [c] = negotiateOrderOf([{
        negotiate_id: 'N-1_a', negotiate_scene: 3, status: 1, status_name: '协商中', can_edit: false, negotiate_returns_type: 4, origin_negotiate_returns_type: 1, cargo_status: 2,
        negotiate_returns_amount: 10.5, origin_negotiate_returns_amount: 12.34, negotiate_returns_status_name: '已取消', origin_negotiate_returns_status_name: '待商家收货', negotiate_scene_name: '部分退款',
    }], ID);
    assert.deepEqual(c, {
        negotiateId: 'N-1_a', negotiateScene: 3, status: 1, statusName: '协商中', canEdit: false, negotiateReturnsType: 4, originNegotiateReturnsType: 1, cargoStatus: 2, negotiateReturnsAmount: 10.5,
        originNegotiateReturnsAmount: 12.34, negotiateReturnsStatusName: '已取消', originNegotiateReturnsStatusName: '待商家收货', negotiateSceneName: '部分退款',
    });
    // camelCase is read too; a field that is absent is null (not 0, not false)
    const [camel] = negotiateOrderOf([{ negotiateId: 77, negotiateScene: 5 }], ID);
    assert.deepEqual([camel.negotiateId, camel.negotiateScene, camel.canEdit, camel.negotiateReturnsAmount, camel.statusName], [77, 5, null, null, null]);
    assert.equal(negotiateOrderOf([{ negotiate_id: null, negotiate_scene: 0, negotiate_returns_amount: 0 }], ID)[0].negotiateReturnsAmount, 0, 'a stated 0 is 0');
    assert.equal(negotiateOrderOf([{ negotiate_scene: 0 }], ID)[0].negotiateScene, 0);
    for (const [bad, why] of [
        [{}, 'not a list'], ['x', 'text'], [['x'], 'an entry that is text'], [[null], 'an entry that is null'], [[[]], 'an entry that is a list'],
        [[{ negotiate_id: 0 }], 'id 0'], [[{ negotiate_id: -3 }], 'a negative id'], [[{ negotiate_id: 1.5 }], 'a fraction id'], [[{ negotiate_id: '' }], 'an empty id text'], [[{ negotiate_id: 'a b' }], 'an id with a space'],
        [[{ negotiate_id: 'x'.repeat(65) }], 'an id text of 65'], [[{ negotiate_id: {} }], 'an object id'], [[{ can_edit: 'yes' }], 'can_edit text'], [[{ can_edit: 1 }], 'can_edit number'],
        [[{ status: '1' }], 'status text'], [[{ negotiate_returns_amount: '10' }], 'amount text'], [[{ negotiate_scene: NaN }], 'scene NaN'], [[{ status_name: 5 }], 'status_name number'],
    ]) assert.throws(() => negotiateOrderOf(bad, ID), mismatch, why);
    assert.throws(() => negotiateOrderOf([{ negotiate_id: 'a b' }], ID), (e) => /after-sales order R9000000000000001: negotiate_order\[0\]\.negotiate_id is neither a whole number nor an id text/.test(e.message));
    assert.throws(() => negotiateOrderOf([{}, { can_edit: 'x' }], ID), (e) => /negotiate_order\[1\]\.can_edit is not a boolean/.test(e.message));
    assert.equal(negotiateOrderOf([{ negotiate_id: 'x'.repeat(64) }], ID)[0].negotiateId.length, 64);
    assert.equal(negotiateOrderOf([{ negotiate_id: 'A' }], ID)[0].negotiateId, 'A');
    assert.equal(negotiateOrderOf([{ negotiate_id: 1 }], ID)[0].negotiateId, 1, 'the smallest whole-number id');
});

test('either: a value under its camelCase key or its snake_case one; the camelCase key wins; anything that is not an object has none', () => {
    assert.equal(either({ returnsId: 1 }, 'returnsId'), 1);
    assert.equal(either({ returns_id: 2 }, 'returnsId'), 2);
    assert.equal(either({ returnsId: 1, returns_id: 2 }, 'returnsId'), 1);
    assert.equal(either({ returnsId: 0, returns_id: 2 }, 'returnsId'), 0, 'a stated 0 is the value');
    assert.equal(either({}, 'returnsId'), undefined);
    for (const v of [null, undefined, 5, 'x', []]) assert.equal(either(v, 'returnsId'), undefined, JSON.stringify(v));
});

test('readFormsState: the package id is a non-empty text; the platform ticket, the dispute flag and the no-logistics flag are typed (a boolean, or 0 / 1); the buyer\'s fields are not carried', () => {
    const mutate = (fn) => { const d = detailOf(order({ status: 4 })); fn(d.after_sale); return readFormsState(d, ID); };
    const s = mutate((a) => { a.ticket_no = 'T0001'; a.route_to_dispute = 0; a.ship_without_logistic = 1; });
    assert.deepEqual([s.packageId, s.ticketNo, s.routeToDispute, s.shipWithoutLogistic], [PKG, 'T0001', false, true]);
    assert.equal(mutate((a) => { a.ticket_no = ''; }).ticketNo, null, 'an empty ticket is no ticket');
    assert.equal(mutate((a) => { a.ticket_no = null; }).ticketNo, null);
    assert.equal(mutate((a) => { a.route_to_dispute = true; }).routeToDispute, true);
    assert.equal(mutate((a) => { a.route_to_dispute = null; }).routeToDispute, null);
    for (const [fn, why] of [
        [(a) => { a.package_id = ''; }, 'an empty package id'], [(a) => { a.package_id = 5; }, 'a package id that is a number'], [(a) => { delete a.package_id; }, 'no package id'],
        [(a) => { a.ticket_no = 7; }, 'ticket as number'], [(a) => { a.route_to_dispute = 2; }, 'dispute flag 2'], [(a) => { a.route_to_dispute = 'true'; }, 'dispute flag text'],
        [(a) => { a.ship_without_logistic = 'no'; }, 'logistics flag text'], [(a) => { a.ship_without_logistic = -1; }, 'logistics flag -1'],
    ]) assert.throws(() => mutate(fn), mismatch, why);
    assert.throws(() => mutate((a) => { a.ship_without_logistic = 'no'; }), (e) => /after-sales order R9000000000000001: ship_without_logistic is neither a boolean nor 0 \/ 1/.test(e.message));
    assert.equal(JSON.stringify(s).includes('BUYER'), false, 'no buyer field is carried');
});

// ════════ the platform's second confirmation ════════

test('dialogFailure: a reject_dialog in the answer is shown on the row and never answered; no dialog is no failure row', () => {
    const answer = (json) => ({ env: { json } });
    assert.equal(dialogFailure(answer({ code: 0, success: true, data: {} })), null);
    assert.equal(dialogFailure(undefined), null);
    assert.equal(dialogFailure({}), null);
    assert.equal(dialogFailure({ env: {} }), null);
    const d = dialogFailure(answer({ code: -22, success: false, data: { reject_dialog: { title: '提示', content: '请确认', operations: [{ code: 'GO', text: '继续' }, 'x', { code: 'NO', text: '取消' }] } } }));
    assert.deepEqual(d.platformDialog, { code: -22, title: '提示', content: '请确认', operations: [{ code: 'GO', text: '继续' }, { code: 'NO', text: '取消' }] });
    assert.equal(d.detail, '[the platform\'s second confirmation — reject_dialog: 提示 — 请确认; this tool does not press 继续]');
    // nothing but the dialog: no title, no content
    const bare = dialogFailure(answer({ reject_dialog: {} }));
    assert.equal(bare.detail, '[the platform\'s second confirmation — reject_dialog; this tool does not press 继续]');
    assert.deepEqual(bare.platformDialog, { code: null, title: null, content: null, operations: [] });
    // the dialog under the body or under data.data is found too
    assert.equal(dialogFailure(answer({ reject_dialog: { title: 'a' } })).platformDialog.title, 'a');
    assert.equal(dialogFailure(answer({ data: { data: { reject_dialog: { title: 'b' } } } })).platformDialog.title, 'b');
    assert.equal(dialogFailure(answer({ data: { reject_dialog: 'text' } })), null, 'a dialog that is not an object is none');
});

// ════════ the page's tables ════════

test('the tables: the buttons of the forms, the scenes, the appeal statuses and the assistant\'s switch values are the page\'s', () => {
    assert.equal(NEGOTIATE_START_CODES.length, 7);
    assert.equal(PROOF_APPLY_CODES.length, 4);
    assert.equal(MESSAGE_APPLY_CODES.length, 4);
    assert.ok([...PROOF_APPLY_CODES].every((c) => /_PLATFORM_INVOLVED_REPLENISH$/.test(c)));
    assert.ok([...MESSAGE_APPLY_CODES].every((c) => /_PLATFORM_INVOLVED_LEAVE_MESSAGE$/.test(c)));
    assert.ok([...NEGOTIATE_START_CODES].every((c) => /NEGOTIATE_START$/.test(c)));
    assert.equal(NEGOTIATE_SCENE_NUMBERS.length, 26);
    assert.equal(Object.values(NEGOTIATE_SCENES).filter((s) => s.proofRequired).length, 1);
    assert.deepEqual([APPEAL_WAIT, APPEAL_IN_PROGRESS, APPEAL_STATUS[0], APPEAL_STATUS[1]], [0, 1, '可申诉', '申诉中']);
    assert.deepEqual(ASSISTANT_ACTIONS, { enable: 1, disable: 2, delete: 3 });
    assert.equal(FREIGHT_MAX_FEN, 100_000);
    assert.equal(PROOF_CONFLICT, '需要上传凭证，本命令不支持');
});

// ════════ the registry's shape checks, branch by branch ════════

const NEG = {
    cargo_status: 2, negotiate_returns_type: 4, negotiate_returns_amount: 10, negotiate_returns_reason: 10170, negotiate_change_comment: '售后类型：仅退款 已收到货（未修改）', merchant_comment: '您好',
    negotiate_comment_desc: '该方案将发送给买家', negotiate_scene: 3, returns_id: ID, package_id: PKG,
};

test('negotiateProblem: the scene\'s own field set, the values its form can give, the module that stays off, no continue flag — each refusal by its own words', () => {
    assert.equal(negotiateProblem(NEG, false), null);
    assert.equal(negotiateProblem({ ...NEG, timeout_auto_reject_enabled: 0 }, false), null);
    const { negotiate_comment_desc: _omit, ...withoutDesc } = NEG;
    assert.equal(negotiateProblem(withoutDesc, false), null);
    const update = { ...NEG, negotiate_id: 'N0001' };
    delete update.package_id;
    assert.equal(negotiateProblem(update, true), null);
    assert.equal(negotiateProblem({ ...update, negotiate_id: 42 }, true), null);
    const bad = (over, re, upd = false, base = NEG) => {
        const b = { ...base, ...over };
        for (const [k, v] of Object.entries(over)) if (v === undefined) delete b[k];
        const got = negotiateProblem(b, upd);
        assert.match(got, re, JSON.stringify(over));
    };
    bad({ ignore_warning: true }, /continue \/ bypass flag/);
    bad({ forceSubmit: 1 }, /continue \/ bypass flag/);
    bad({ negotiate_scene: 99 }, /negotiate_scene must be a scene number/);
    bad({ negotiate_scene: '3' }, /negotiate_scene must be a scene number/);
    bad({ negotiate_scene: 28 }, /requires proof photos/);
    bad({ returns_id: 'a' }, /returns_id must be/);
    bad({ returns_id: undefined }, /returns_id must be/);
    bad({ negotiate_id: 'N1' }, /create_negotiate carries no negotiate_id/);
    bad({ package_id: undefined }, /package_id must be/);
    bad({ package_id: 'a b' }, /package_id must be/);
    bad({ package_id: PKG }, /update_negotiate carries no package_id/, true, update);
    bad({ negotiate_id: undefined }, /negotiate_id must be the negotiation's id/, true, update);
    bad({ negotiate_id: 0 }, /negotiate_id must be/, true, update);
    bad({ timeout_auto_reject_enabled: 1 }, /timeout_auto_reject_enabled must be 0 or absent/);
    bad({ mystery: 1 }, /scene 3 \(PARTIAL_REFUND\) has no field mystery/);
    bad({ negotiate_returns_amount: undefined }, /needs negotiate_returns_amount/);
    bad({ negotiate_returns_type: 1, cargo_status: 2 }, /is not a choice of this scene's form/);
    bad({ negotiate_returns_amount: 0 }, /negotiate_returns_amount must be a number of 元 above 0/);
    bad({ negotiate_returns_amount: 10.005 }, /at most two decimals/);
    bad({ negotiate_returns_amount: 1_000_001 }, /not above 1000000/);
    bad({ negotiate_returns_amount: '10' }, /negotiate_returns_amount must be/);
    bad({ negotiate_returns_reason: 0 }, /negotiate_returns_reason must be the platform's reason id/);
    bad({ negotiate_returns_reason: '10170' }, /negotiate_returns_reason must be/);
    bad({ negotiate_change_comment: 5 }, /negotiate_change_comment must be the form's change text/);
    bad({ negotiate_change_comment: 'x'.repeat(301) }, /at most 300/);
    bad({ merchant_comment: '' }, /merchant_comment must be the 协商文案/);
    bad({ merchant_comment: '  ' }, /merchant_comment must be/);
    bad({ merchant_comment: 'x'.repeat(301) }, /merchant_comment must be/);
    bad({ negotiate_comment_desc: 'x'.repeat(1001) }, /negotiate_comment_desc must be the scene's own text/);
    bad({ negotiate_comment_desc: 5 }, /negotiate_comment_desc must be/);
    // the words-only form's change text is null; the status scenes carry 已取消; the delay scenes the days; the address scenes the record
    const desc = { negotiate_change_comment: null, merchant_comment: '请补充', negotiate_comment_desc: '说明', negotiate_scene: 26, returns_id: ID, package_id: PKG };
    assert.equal(negotiateProblem(desc, false), null);
    assert.match(negotiateProblem({ ...desc, negotiate_change_comment: '' }, false), /negotiate_change_comment must be null for this scene/);
    const status = { negotiate_change_comment: '取消售后', merchant_comment: '物流较慢', negotiate_returns_status: 5, negotiate_scene: 4, returns_id: ID, package_id: PKG };
    assert.equal(negotiateProblem(status, false), null);
    assert.match(negotiateProblem({ ...status, negotiate_returns_status: 3 }, false), /negotiate_returns_status must be 5 \(已取消\)/);
    const { negotiate_returns_status: _s, ...noStatus } = status;
    assert.equal(negotiateProblem(noStatus, false), null, 'scene 4: the status field is optional when the platform names no original status');
    assert.match(negotiateProblem({ ...noStatus, negotiate_scene: 24 }, false), /needs negotiate_returns_status/);
    const delay = { negotiate_returns_type: 2, cargo_status: 0, negotiate_change_comment: '商家签收5天后发货', merchant_comment: '好', negotiate_delay_days: 5, negotiate_scene: 15, returns_id: ID, package_id: PKG };
    assert.equal(negotiateProblem(delay, false), null);
    assert.equal(negotiateProblem({ ...delay, negotiate_delay_days: 1 }, false), null);
    assert.equal(negotiateProblem({ ...delay, negotiate_delay_days: 30 }, false), null);
    for (const d of [0, 31, 2.5, '5', null]) assert.match(negotiateProblem({ ...delay, negotiate_delay_days: d }, false), /negotiate_delay_days must be a whole number of days/, String(d));
    const address = { seller_address_record_id: 7001, version: 3, contact_name: '联系人', phone: '13900002222', ship_needed: 1, landline_phone: '', code: null };
    const ex = {
        cargo_status: 0, negotiate_returns_type: 1, negotiate_returns_amount: 30, negotiate_returns_reason: 10173, negotiate_change_comment: 'x', merchant_comment: '好', returns_address: address,
        negotiate_scene: 10, returns_id: ID, package_id: PKG,
    };
    assert.equal(negotiateProblem(ex, false), null);
    assert.match(negotiateProblem({ ...ex, returns_address: 'x' }, false), /returns_address must be the seller's return-address record/);
    assert.match(negotiateProblem({ ...ex, returns_address: { ...address, seller_address_record_id: 0 } }, false), /seller_address_record_id must be the record's whole-number id/);
    assert.match(negotiateProblem({ ...ex, returns_address: { ...address, mystery: 1 } }, false), /returns_address carries mystery/);
    assert.match(negotiateProblem({ ...ex, returns_address: { ...address, phone: {} } }, false), /returns_address\.phone must be a text, a number, a flag or null/);
    assert.match(negotiateProblem({ ...ex, returns_address: { ...address, phone: [] } }, false), /returns_address\.phone must be/);
});

test('supplyProofProblem / freightProblem / appealProblem / assistantChangeProblem: each shape check refuses by its own words (the commands\' registry tests drive these through the guard)', () => {
    const msg = { supply_proof_desc: '说明', ticket_no: 'T0001', returns_id: ID, supply_proof_type: 2, proof_photos: [], proof_files: [] };
    assert.equal(supplyProofProblem(msg, 2), null);
    assert.equal(supplyProofProblem({ ...msg, supply_proof_type: 1 }, 1), null);
    assert.equal(supplyProofProblem({ ...msg, supply_proof_type: 1, reject_reason_desc: 'R', reject_reason_name: 'R', concat_user_type: 'C' }, 1), null);
    assert.match(supplyProofProblem({ ...msg, supply_proof_type: 1 }, 2), /supply_proof_type must be 2 \(留言\) \(got 1\)/);
    assert.match(supplyProofProblem(msg, 1), /supply_proof_type must be 1 \(补充举证\) \(got 2\)/);
    assert.match(supplyProofProblem({ ...msg, ticket_no: 'abc' }, 2), /ticket_no must be the platform ticket/, 'three characters is not a ticket');
    assert.equal(supplyProofProblem({ ...msg, ticket_no: 'abcd' }, 2), null, 'four is');
    assert.equal(supplyProofProblem({ ...msg, ticket_no: 'a'.repeat(64) }, 2), null);
    assert.match(supplyProofProblem({ ...msg, ticket_no: 'a'.repeat(65) }, 2), /ticket_no must be/);
    assert.match(supplyProofProblem({ ...msg, supply_proof_desc: 'x'.repeat(201) }, 2), /at most 200 characters/);
    assert.equal(supplyProofProblem({ ...msg, supply_proof_desc: 'x'.repeat(200) }, 2), null);
    assert.match(supplyProofProblem({ ...msg, reject_reason_desc: 'x'.repeat(101), reject_reason_name: 'R', concat_user_type: 'C', supply_proof_type: 1 }, 1), /reject_reason_desc must be a value the platform/);
    assert.match(supplyProofProblem({ ...msg, supply_proof_type: 1, reject_reason_desc: 'R' }, 1), /go together/);
    assert.match(supplyProofProblem({ ...msg, mystery: 1 }, 2), /the body carries mystery, which the page's form never sends/);

    const agree = { returns_id: ID, approve_amount: 820 };
    assert.equal(freightProblem(agree, 'agree'), null);
    assert.equal(freightProblem({ returns_id: ID, modified_amount: 0, modify_reason: 'r', modified_proof_photos: [] }, 'modify'), null);
    assert.equal(freightProblem({ returns_id: ID, reject_reason: 'r', reject_proof_photos: [] }, 'reject'), null);
    assert.match(freightProblem({ returns_id: ID, approve_amount: 0 }, 'agree'), /must be above 0/);
    assert.match(freightProblem({ returns_id: ID, approve_amount: 1.5 }, 'agree'), /whole number of 分/);
    assert.equal(freightProblem({ returns_id: ID, approve_amount: FREIGHT_MAX_FEN }, 'agree'), null);
    assert.match(freightProblem({ returns_id: ID, approve_amount: FREIGHT_MAX_FEN + 1 }, 'agree'), /from 0 to 100000/);
    assert.match(freightProblem({ returns_id: ID, modified_amount: -1, modify_reason: 'r', modified_proof_photos: [] }, 'modify'), /modified_amount must be a whole number of 分/);
    assert.match(freightProblem({ returns_id: ID, modified_amount: 1, modify_reason: 'x'.repeat(101), modified_proof_photos: [] }, 'modify'), /at most 100 characters/);
    assert.equal(freightProblem({ returns_id: ID, modified_amount: 1, modify_reason: 'x'.repeat(100), modified_proof_photos: [] }, 'modify'), null);
    assert.match(freightProblem({ returns_id: ID, reject_reason: 'x'.repeat(201), reject_proof_photos: [] }, 'reject'), /at most 200 characters/);
    assert.equal(freightProblem({ returns_id: ID, reject_reason: 'x'.repeat(200), reject_proof_photos: [] }, 'reject'), null);
    assert.match(freightProblem({ returns_id: ID, approve_amount: 1, express_no: 'SF1' }, 'agree'), /express_no \/ express_company_code are the exchange form's/);
    assert.match(freightProblem({ returns_id: ID }, 'agree'), /approve_amount is missing/);
    assert.match(freightProblem({ returns_id: 'a', approve_amount: 1 }, 'agree'), /returns_id must be/);

    const appeal = { summaryReason: '商家无责', orderId: PKG, compensateIds: ['D1'], appealReason: '说明', channel: 2, sourceType: 'pc-aftersale', appealType: '1', attchs: [] };
    assert.equal(appealProblem(appeal), null);
    assert.equal(appealProblem({ ...appeal, summaryReason: 'x'.repeat(100) }), null);
    assert.match(appealProblem({ ...appeal, summaryReason: 'x'.repeat(101) }), /summaryReason must be one of the reasons/);
    assert.equal(appealProblem({ ...appeal, appealReason: 'x'.repeat(200) }), null);
    assert.match(appealProblem({ ...appeal, appealReason: 'x'.repeat(201) }), /appealReason must be the words/);
    assert.equal(appealProblem({ ...appeal, compensateIds: [1] }), null);
    assert.match(appealProblem({ ...appeal, compensateIds: [0] }), /exactly one duty id/);
    assert.match(appealProblem({ ...appeal, compensateIds: [1, 2] }), /exactly one duty id/);

    assert.equal(assistantChangeProblem({ strategy_id: 1, change_status_type: 3 }), null);
    assert.match(assistantChangeProblem({ strategy_id: 1, change_status_type: 4 }), /change_status_type must be 1 \(启用\), 2 \(停用\) or 3 \(删除\) \(got 4\)/);
    assert.match(assistantChangeProblem({ strategy_id: 0, change_status_type: 1 }), /strategy_id must be/);
    assert.match(assistantChangeProblem({ strategy_id: 1, change_status_type: 1, extra: 1 }), /the body carries extra/);
});

// ════════ the scene table, scene by scene (what each one's form has) ════════

/** [form, type, reason, address, delay] of each scene, written out from the page's switch (module 91253 updateForm); undefined where the form has none. */
const SCENE_TABLE = {
    1: ['amount', 'choose', 'follow', false, false], 2: ['amount', 'choose', 'follow', false, false], 3: ['amount', 'choose', 'follow', false, false], 4: ['status', undefined, undefined, false, false],
    5: ['amount', 'choose', 'follow', false, false], 6: ['amount', 'locked', 'locked', false, false], 7: ['amount', 'return-refund', 'free', false, false],
    8: ['amount', 'choose', 'follow', false, false], 9: ['amount', 'refund-only', 'free', false, false],
    10: ['exchange-return', 'exchange-return', 'free', true, false], 11: ['exchange-return', 'exchange-return', 'free', true, false], 12: ['exchange-return', 'exchange-return', 'free', true, false],
    14: ['exchange-return', 'exchange-return', 'free', true, false],
    15: ['exchange-delay', 'exchange', undefined, false, true], 16: ['exchange-delay', 'exchange', undefined, false, true], 17: ['exchange-delay', 'exchange', undefined, false, true],
    19: ['exchange-delay', 'exchange', undefined, false, true],
    20: ['exchange-choice', 'exchange-return', 'free', true, true], 21: ['exchange-choice', 'exchange-return', 'free', true, true], 22: ['exchange-choice', 'exchange-return', 'free', true, true],
    23: ['exchange-choice', 'exchange-return', 'free', true, true],
    24: ['status', undefined, undefined, false, false], 25: ['status', undefined, undefined, false, false], 26: ['desc', undefined, undefined, false, false],
    27: ['amount', 'locked', 'locked', false, false], 28: ['proof', 'exchange-return', 'free', true, false],
};

test('the scene table: each scene has the form, type lock, reason mode, address and days the page\'s switch gives it — and the options of the command follow the table', () => {
    assert.deepEqual(NEGOTIATE_SCENE_NUMBERS, Object.keys(SCENE_TABLE).map(Number));
    for (const [n, [form, type, reason, address, delay]] of Object.entries(SCENE_TABLE)) {
        const sc = NEGOTIATE_SCENES[n];
        assert.deepEqual([sc.form, sc.type, sc.reason, Boolean(sc.address), Boolean(sc.delay)], [form, type, reason, address, delay], `scene ${n}`);
        assert.equal(Boolean(sc.statusOptional), Number(n) === 4, `scene ${n} statusOptional`);
        assert.equal(Boolean(sc.typeChangeRequired), Number(n) === 1, `scene ${n} typeChangeRequired`);
        assert.equal(Boolean(sc.proofRequired), Number(n) === 28, `scene ${n} proofRequired`);
        // the command's options follow it: days are required exactly where there are days, an address id is taken only where there is an address, and so on
        const base = { scene: String(n), 'template-comment': true };
        const days = delay ? { 'delay-days': '5' } : {};
        const take = (extra) => { try { negotiateOptions({ ...base, ...days, ...extra }); return true; } catch (e) { if (e.code === 'USAGE') return false; throw e; } };
        assert.equal(take({}), true, `scene ${n}: plain options`);
        if (delay) assert.throws(() => negotiateOptions(base), (e) => usage(e) && /--delay-days is required/.test(e.message), `scene ${n}: --delay-days is required where there are days`);
        assert.equal(take({ 'address-id': '7001' }), address, `scene ${n}: --address-id`);
        assert.equal(take({ amount: '10' }), ['amount', 'exchange-return', 'exchange-choice'].includes(form), `scene ${n}: --amount`);
        assert.equal(take({ reason: '10170' }), reason !== undefined, `scene ${n}: --reason`);
        assert.equal(take({ type: 'return-refund' }), ['choose', 'refund-only'].includes(type), `scene ${n}: --type`);
        if (!delay) assert.equal(take({ 'delay-days': '5' }), false, `scene ${n}: --delay-days where there are none`);
    }
});

test('negotiateProblem: the (type, goods state) pairs each form can give — the grid, scene family by scene family', () => {
    const PAIRS = [[4, 1], [4, 2], [1, 0], [2, 0], [5, 1], [4, 0], [1, 1], [2, 1], [3, 0]];
    const ALLOWED = {
        1: [[4, 1], [4, 2], [1, 0]], 6: [[4, 1], [4, 2], [1, 0]], 7: [[1, 0]], 9: [[4, 1], [4, 2]], 10: [[1, 0]], 15: [[2, 0]],
    };
    const amount = (scene) => ({ ...NEG, negotiate_scene: scene });
    const exchangeReturn = { ...NEG, negotiate_scene: 10, returns_address: { seller_address_record_id: 7001 } };
    const exchangeDelay = { negotiate_returns_type: 2, cargo_status: 0, negotiate_change_comment: 'x', merchant_comment: '好', negotiate_delay_days: 5, negotiate_scene: 15, returns_id: ID, package_id: PKG };
    const bodies = { 1: amount(1), 6: amount(6), 7: amount(7), 9: amount(9), 10: exchangeReturn, 15: exchangeDelay };
    for (const [scene, allowed] of Object.entries(ALLOWED)) {
        for (const [t, c] of PAIRS) {
            const got = negotiateProblem({ ...bodies[scene], negotiate_returns_type: t, cargo_status: c }, false);
            const should = allowed.some(([at, ac]) => at === t && ac === c);
            assert.equal(got === null, should, `scene ${scene} type ${t} cargo ${c}: ${got}`);
        }
    }
});

test('the boundaries of the shape checks: the smallest and the largest value each form can give are allowed, one beyond is refused', () => {
    const okBody = (over) => negotiateProblem({ ...NEG, ...over }, false);
    // the refund amount: 元 above 0 (0.01 and 1 are amounts), at most 1000000
    for (const a of [0.01, 0.5, 1, 1_000_000]) assert.equal(okBody({ negotiate_returns_amount: a }), null, String(a));
    for (const a of [0, -1, 1_000_000.01]) assert.notEqual(okBody({ negotiate_returns_amount: a }), null, String(a));
    // the reason id: a positive whole number
    assert.equal(okBody({ negotiate_returns_reason: 1 }), null);
    assert.notEqual(okBody({ negotiate_returns_reason: 0 }), null);
    // the texts: 300 characters of change text and of 协商文案, 1000 of the scene's own text
    assert.equal(okBody({ negotiate_change_comment: 'x'.repeat(300) }), null);
    assert.notEqual(okBody({ negotiate_change_comment: 'x'.repeat(301) }), null);
    assert.equal(okBody({ merchant_comment: 'x'.repeat(300) }), null);
    assert.equal(okBody({ negotiate_comment_desc: 'x'.repeat(1000) }), null);
    assert.notEqual(okBody({ negotiate_comment_desc: 'x'.repeat(1001) }), null);
    // the change's id: a positive whole number, 1 included
    const update = { ...NEG, negotiate_id: 1 };
    delete update.package_id;
    assert.equal(negotiateProblem(update, true), null);
    assert.notEqual(negotiateProblem({ ...update, negotiate_id: 0 }, true), null);
    // the freight the dialog approves: 分, at least 1
    assert.equal(freightProblem({ returns_id: ID, approve_amount: 1 }, 'agree'), null);
    assert.notEqual(freightProblem({ returns_id: ID, approve_amount: 0 }, 'agree'), null);
});

test('withhold: named body keys of a row\'s request are replaced by a label; a row with no request, no body or a body that is not an object is left as it is', () => {
    const out = {
        exitCode: 0,
        result: {
            summary: 's',
            items: [
                { id: 'no request' },
                { id: 'no body', request: { method: 'POST' } },
                { id: 'text body', request: { method: 'POST', body: 'x' } },
                { id: 'body', request: { method: 'POST', body: { returns_address: { phone: '1' }, keep: 1, empty: null } } },
                { id: 'body without the key', request: { method: 'POST', body: { keep: 2 } } },
                { id: 'null value', request: { method: 'POST', body: { returns_address: null, keep: 3 } } },
            ],
        },
    };
    const w = withhold(out, ['returns_address'], '(withheld)');
    assert.deepEqual(w.result.items[0], { id: 'no request' });
    assert.deepEqual(w.result.items[1], { id: 'no body', request: { method: 'POST' } });
    assert.deepEqual(w.result.items[2], { id: 'text body', request: { method: 'POST', body: 'x' } });
    assert.deepEqual(w.result.items[3].request.body, { returns_address: '(withheld)', keep: 1, empty: null });
    assert.deepEqual(w.result.items[4].request.body, { keep: 2 });
    assert.deepEqual(w.result.items[5].request.body, { returns_address: null, keep: 3 }, 'a null stays null: there is nothing to withhold');
    assert.equal(w.result.summary, 's');
    assert.equal(w.exitCode, 0);
    assert.deepEqual(out.result.items[3].request.body.returns_address, { phone: '1' }, 'the input is not changed');
});
