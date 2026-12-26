// `aftersale-evidence` (the 售后详情页's 「留言」 and 「补充举证」 of an order under platform intervention) against a simulated platform. Read live 2026-10-13 and relied on: the detail's
// shape (13-digit update_at, no actions on a finished order), an arbitration list with no record is an answer with no `data` key. What an order under intervention shows — the
// *_PLATFORM_INVOLVED_* buttons, a ticket_no, route_to_dispute, the dispute's record, the proof form's config — is the page code's, and so is every value here (fictitious).
// Asserted: the request the page sends (snake_case, the keys of the form, in the form's order), that NOTHING is sent unless the platform offers the button, the order is under
// intervention with its ticket and the form can be completed, what is read back, and every outcome that is not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/aftersale-evidence.mjs';
import { readFormsState, supplyProofProblem } from '../src/ark/aftersale-forms-write.mjs';
import {
    EVIDENCE_KINDS, evidenceGate, evidenceOptions, judgeEvidence, movedUnasked, observedAfter, previewBody, proofConfigOf, supplyProofBody,
} from '../src/ark/aftersale-evidence.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';
import {
    BASE, ID, LIST, PERSONAL_VALUES, act, detailOf, detailPath, order, post, refused, rowOf, seq,
} from './support/aftersale-forms-platform.mjs';

const SUPPLY = '/api/edith/after-sale/arbitrate/supply_proof';
const CONFIG = '/api/edith/after-sale/arbitrate/supply_proof/config';
const RECORDS = `/api/edith/after-sale/arbitrate/${ID}/list`;
const TICKET = 'T20261010001';
const DETAIL = `GET returns_v3/${ID}`;
const MESSAGE = act('RETURN_PLATFORM_INVOLVED_LEAVE_MESSAGE', '留言');
const PROOF = act('RETURN_PLATFORM_INVOLVED_REPLENISH', '补充举证');
const involved = (over = {}) => order({ status: 14, return_type: 1, arbitrate_before_status: 1, actions: [MESSAGE, PROOF], ticket_no: TICKET, route_to_dispute: true, ...over });

const record = (over = {}) => ({
    ticket_no: TICKET, ticket_status_name: '平台处理中', create_time: '2026-10-10 10:00:00', arbitrate_desc: 'BUYER-TEXT-XYZ', arbitrate_proof_photos: [], merchant_messages: [], user_messages: [], ...over,
});

/**
 * The simulated platform: the list, the detail, the dispute's record, the proof form's config and the one write. `record` is the dispute's current record (null: no record, the
 * answer has no data key); `effect` says what the write does: 'declared' (a message is added / the proof appears), 'none' (ok and nothing), 'side' (also moves the order's status).
 */
function platform({ ord = involved(), rec = record(), history = [], config, effect = 'declared', lag = 0, answer, data, listRows, configAnswer } = {}) {
    const st = { order: { ...ord }, record: rec ? { ...rec } : null, old: null, stale: 0, writes: [], configReads: [] };
    const handler = (r) => {
        if (r.pathname === LIST) {
            const rows = listRows ?? (r.query.keywords === ID ? [rowOf(st.order)] : []);
            return ok({ after_sales: rows, total_count: rows.length });
        }
        if (r.pathname === detailPath()) return ok(detailOf(st.order));
        if (r.pathname === RECORDS) {
            const shown = st.stale > 0 ? st.old : st.record;
            if (st.stale > 0) st.stale -= 1;
            return shown === null ? { code: 0, success: true, msg: 'ok' } : ok({ current_arbitrate_order: shown, history_arbitrate_order_list: history });
        }
        if (r.pathname === CONFIG) {
            st.configReads.push(r.query);
            return configAnswer ?? ok(config ?? { proof_examples: [{ title: 'x' }], arbitrate_supply_proof_reject_reasons: [{ name: '商品无问题' }, { name: '买家未寄回' }], arbitrate_concat_user_types: [{ name: '电话联系' }, { name: '平台联系' }], require_proof_desc: '请说明情况' });
        }
        if (r.method === 'POST' && r.pathname === SUPPLY) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            st.old = st.record ? { ...st.record } : null;
            st.stale = lag;
            if (effect !== 'none' && st.record) {
                if (r.body.supply_proof_type === 2) st.record.merchant_messages = [...st.record.merchant_messages, { content: 'x' }];
                else st.record.merchant_supply_proof = { supply_proof_desc: 'x' };
                if (effect === 'side') { st.order.status = 4; st.order.refunded = true; }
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
    const out = await cmd.run({ id: ID, kind: 'message', text: '请核实物流签收记录', ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};

// ════════ the pure parts ════════

test('evidenceOptions: both kinds take the words (required, at most 200); the two values of the non-gray form belong to the proof only', () => {
    assert.deepEqual(evidenceOptions({ kind: 'message', text: '说明' }), { kind: 'message', text: '说明', rejectReason: null, concatUserType: null });
    assert.deepEqual(evidenceOptions({ kind: 'evidence', text: '说明', 'reject-reason': '商品无问题', 'concat-user-type': '电话联系' }), { kind: 'evidence', text: '说明', rejectReason: '商品无问题', concatUserType: '电话联系' });
    for (const [o, re] of [
        [{ text: 'x' }, /--kind is required/], [{ kind: 'both', text: 'x' }, /--kind is required/], [{ kind: 'message' }, /--text is required/], [{ kind: 'message', text: ' ' }, /--text is required/],
        [{ kind: 'message', text: '字'.repeat(201) }, /at most 200/], [{ kind: 'message', text: 'x', 'reject-reason': 'a' }, /belong to --kind evidence/], [{ kind: 'message', text: 'x', 'concat-user-type': 'a' }, /belong to --kind evidence/],
        [{ kind: 'evidence', text: 'x', 'reject-reason': '' }, /--reject-reason takes one of/], [{ kind: 'evidence', text: 'x', 'concat-user-type': 'x'.repeat(101) }, /--concat-user-type takes one of/],
    ]) assert.throws(() => evidenceOptions(o), (e) => usage(e) && re.test(e.message), JSON.stringify(o));
    assert.equal(evidenceOptions({ kind: 'message', text: '字'.repeat(200) }).text.length, 200);
    // the last of a repeated option; a name of 100 characters is the limit and is allowed
    assert.deepEqual(evidenceOptions({ kind: 'evidence', text: ['a', 'b'], 'reject-reason': ['r1', 'r2'], 'concat-user-type': ['c1', 'c2'] }), { kind: 'evidence', text: 'b', rejectReason: 'r2', concatUserType: 'c2' });
    assert.equal(evidenceOptions({ kind: 'evidence', text: 'x', 'reject-reason': 'r'.repeat(100), 'concat-user-type': 'c'.repeat(100) }).rejectReason.length, 100);
});

test('supplyProofBody: the message is {desc, ticket, returns id, type 2, [], []} (the new drawer builds the same keys in its own order); the gray proof is the words only, the other form adds the reason twice and the contact type', () => {
    const msg = supplyProofBody({ kind: 'message', text: 'W', ticketNo: TICKET, returnsId: ID });
    assert.deepEqual(msg.wire, { supply_proof_desc: 'W', ticket_no: TICKET, returns_id: ID, supply_proof_type: 2, proof_photos: [], proof_files: [] });
    assert.deepEqual(Object.keys(msg.wire), ['supply_proof_desc', 'ticket_no', 'returns_id', 'supply_proof_type', 'proof_photos', 'proof_files']);
    assert.deepEqual(Object.keys(supplyProofBody({ kind: 'message', text: 'W', ticketNo: TICKET, returnsId: ID, newDrawer: true }).wire), ['supply_proof_desc', 'proof_photos', 'proof_files', 'supply_proof_type', 'ticket_no', 'returns_id']);
    const gray = supplyProofBody({ kind: 'evidence', text: 'W', ticketNo: TICKET, returnsId: ID, gray: true });
    assert.deepEqual(gray.wire, { supply_proof_desc: 'W', proof_photos: [], proof_files: [], supply_proof_type: 1, ticket_no: TICKET, returns_id: ID });
    const full = supplyProofBody({ kind: 'evidence', text: 'W', ticketNo: TICKET, returnsId: ID, gray: false, rejectReason: '商品无问题', concatUserType: '电话联系' });
    assert.deepEqual(full.wire, {
        reject_reason_desc: '商品无问题', reject_reason_name: '商品无问题', supply_proof_desc: 'W', proof_photos: [], proof_files: [], concat_user_type: '电话联系', supply_proof_type: 1, ticket_no: TICKET, returns_id: ID,
    });
    assert.equal(full.page.rejectReasonDesc, '商品无问题', 'the page object is camelCase; the wire is its snake_case');
    assert.deepEqual(previewBody({ kind: 'message', text: 'W', returnsId: ID }), { supply_proof_desc: 'W', ticket_no: null, returns_id: ID, supply_proof_type: 2, proof_photos: [], proof_files: [] });
});

test('proofConfigOf: the config\'s lists are typed where the page maps them; a missing list is "not stated" (null), never an empty one; requireProofDesc is the platform\'s banner, not a flag', () => {
    const c = proofConfigOf({ proof_examples: [{}, {}], arbitrate_supply_proof_reject_reasons: [{ name: 'A' }], arbitrate_concat_user_types: [{ name: 'B' }], require_proof_desc: { type: 'DynamicString' } });
    assert.deepEqual(c, { examples: 2, rejectReasons: ['A'], concatUserTypes: ['B'], bannerStated: true });
    assert.deepEqual(proofConfigOf({}), { examples: null, rejectReasons: null, concatUserTypes: null, bannerStated: false });
    assert.equal(proofConfigOf({ requireProofDesc: '' }).bannerStated, false);
    for (const [bad, why] of [[null, 'no data'], [[], 'a list'], [{ arbitrate_supply_proof_reject_reasons: 'x' }, 'reasons as text'], [{ arbitrate_supply_proof_reject_reasons: [{}] }, 'a reason with no name'],
        [{ arbitrate_concat_user_types: [5] }, 'a type that is a number'], [{ proof_examples: {} }, 'examples as an object'], [{ arbitrate_supply_proof_reject_reasons: [null] }, 'a null entry'],
        [{ arbitrate_concat_user_types: [{ name: 5 }] }, 'a name that is a number']]) assert.throws(() => proofConfigOf(bad), mismatch, why);
});

const stateOf = (o = {}) => readFormsState(detailOf(involved(o)), ID);
const cur = (o = {}) => ({ ticketNo: TICKET, merchantMessages: 0, merchantSupplyProof: false, ...o });

test('evidenceGate: the server\'s button of the kind with blocked false, the order under intervention (14), the ticket on the detail — each its own conflict, in that order', () => {
    assert.equal(evidenceGate({ kind: 'message', state: stateOf() }).action.code, 'RETURN_PLATFORM_INVOLVED_LEAVE_MESSAGE');
    assert.equal(evidenceGate({ kind: 'evidence', state: stateOf() }).action.code, 'RETURN_PLATFORM_INVOLVED_REPLENISH');
    assert.match(evidenceGate({ kind: 'message', state: stateOf({ actions: undefined, status: 4 }) }).conflict, /sent no action buttons.*「留言」/);
    assert.match(evidenceGate({ kind: 'message', state: stateOf({ actions: [PROOF] }) }).conflict, /does not offer 「留言」.*it does carry RETURN_PLATFORM_INVOLVED_REPLENISH \(enabled\)/);
    // a button with no code is not "related", and nothing else is named when nothing is related
    const codeless = evidenceGate({ kind: 'message', state: stateOf({ actions: [{ text: '无码', blocked: false }, PROOF] }) }).conflict;
    assert.match(codeless, /it does carry RETURN_PLATFORM_INVOLVED_REPLENISH \(enabled\)$/);
    assert.equal(/null/.test(codeless), false);
    assert.equal(/it does carry/.test(evidenceGate({ kind: 'message', state: stateOf({ actions: [act('RETURN_WAIT_AUDIT_CONFIRM_RETURN', '同意退货')] }) }).conflict), false);
    // the other enabled buttons of the kind are named
    const two = evidenceGate({ kind: 'message', state: stateOf({ actions: [MESSAGE, act('EXCHANGE_PLATFORM_INVOLVED_LEAVE_MESSAGE', '留言'), act('RETURN_ONLY_PLATFORM_INVOLVED_LEAVE_MESSAGE', '留言', true)] }) });
    assert.deepEqual([two.action.code, two.alternatives], ['RETURN_PLATFORM_INVOLVED_LEAVE_MESSAGE', ['EXCHANGE_PLATFORM_INVOLVED_LEAVE_MESSAGE']]);
    assert.match(evidenceGate({ kind: 'message', state: stateOf({ actions: [act('RETURN_PLATFORM_INVOLVED_LEAVE_MESSAGE', '留言', true, { hint: '工单已关闭' })] }) }).conflict, /disabled \(blocked\): 工单已关闭/);
    assert.throws(() => evidenceGate({ kind: 'message', state: stateOf({ actions: [{ code: 'RETURN_PLATFORM_INVOLVED_LEAVE_MESSAGE', text: 'x' }] }) }), (e) => mismatch(e) && /no boolean blocked flag/.test(e.message));
    assert.match(evidenceGate({ kind: 'message', state: stateOf({ status: 1 }) }).conflict, /not under intervention \(status 1, not 14 平台介入中\)/);
    assert.match(evidenceGate({ kind: 'message', state: stateOf({ ticket_no: undefined }) }).conflict, /no ticket_no/);
    assert.equal(EVIDENCE_KINDS.message.type, 2);
    assert.equal(EVIDENCE_KINDS.evidence.type, 1);
});

test('judgeEvidence: the gray form needs only the words; the other form needs a reason and a contact type from the platform\'s lists; the record\'s ticket must be the detail\'s; the read-back is a count / a flag', () => {
    const inputs = (o = {}) => evidenceOptions({ kind: 'evidence', text: '说明', ...o });
    const cfg = proofConfigOf({ arbitrate_supply_proof_reject_reasons: [{ name: 'R1' }, { name: 'R2' }], arbitrate_concat_user_types: [{ name: 'C1' }] });
    // gray
    const g = judgeEvidence({ kind: 'evidence', state: stateOf({ route_to_dispute: true }), inputs: inputs(), current: cur() });
    assert.equal(g.conflict, undefined);
    assert.deepEqual([g.gray, g.requested], [true, { returnsId: ID, merchantSupplyProof: true }]);
    assert.deepEqual(g.unverifiable.map((u) => u.field), ['supply_proof_desc']);
    assert.match(judgeEvidence({ kind: 'evidence', state: stateOf({ route_to_dispute: true }), inputs: inputs({ 'reject-reason': 'R1' }), current: cur() }).conflict, /route_to_dispute is true: the gray proof form has only the words/);
    // non-gray (false or not stated)
    for (const flag of [false, undefined]) {
        const state = stateOf({ route_to_dispute: flag });
        const full = judgeEvidence({ kind: 'evidence', state, inputs: inputs({ 'reject-reason': 'R2', 'concat-user-type': 'C1' }), config: cfg, current: cur() });
        assert.equal(full.conflict, undefined, String(flag));
        assert.deepEqual([full.gray, full.wire.reject_reason_name, full.wire.concat_user_type], [false, 'R2', 'C1']);
        assert.deepEqual(full.unverifiable.map((u) => u.field), ['supply_proof_desc', 'reject_reason_name', 'concat_user_type']);
        assert.match(judgeEvidence({ kind: 'evidence', state, inputs: inputs(), config: cfg, current: cur() }).conflict, /--reject-reason must be one of the platform's reasons for this form: R1 \/ R2/);
        assert.match(judgeEvidence({ kind: 'evidence', state, inputs: inputs({ 'reject-reason': 'R9', 'concat-user-type': 'C1' }), config: cfg, current: cur() }).conflict, /--reject-reason must be one of/);
        assert.match(judgeEvidence({ kind: 'evidence', state, inputs: inputs({ 'reject-reason': 'R1' }), config: cfg, current: cur() }).conflict, /--concat-user-type must be one of the platform's contact types for this form: C1/);
        assert.match(judgeEvidence({ kind: 'evidence', state, inputs: inputs({ 'reject-reason': 'R1', 'concat-user-type': 'C1' }), config: proofConfigOf({}), current: cur() }).conflict, /lists 0 reject reason\(s\) and 0 contact type\(s\)/);
        assert.throws(() => judgeEvidence({ kind: 'evidence', state, inputs: inputs(), config: null, current: cur() }), (e) => mismatch(e) && /needs the platform's supply_proof\/config/.test(e.message));
    }
    // the judge asks the gate itself
    assert.match(judgeEvidence({ kind: 'message', state: stateOf({ actions: [] }), inputs: evidenceOptions({ kind: 'message', text: 'x' }), current: cur() }).conflict, /does not offer 「留言」/);
    // exactly one reason and one contact type is a complete form; one list empty is not; a contact type that is not listed is refused
    const one = proofConfigOf({ arbitrate_supply_proof_reject_reasons: [{ name: 'R1' }], arbitrate_concat_user_types: [{ name: 'C1' }] });
    const plain = stateOf({ route_to_dispute: false });
    assert.equal(judgeEvidence({ kind: 'evidence', state: plain, inputs: inputs({ 'reject-reason': 'R1', 'concat-user-type': 'C1' }), config: one, current: cur() }).conflict, undefined);
    const noContacts = proofConfigOf({ arbitrate_supply_proof_reject_reasons: [{ name: 'R1' }] });
    assert.match(judgeEvidence({ kind: 'evidence', state: plain, inputs: inputs({ 'reject-reason': 'R1', 'concat-user-type': 'C1' }), config: noContacts, current: cur() }).conflict, /lists 1 reject reason\(s\) and 0 contact type\(s\)/);
    const noReasons = proofConfigOf({ arbitrate_concat_user_types: [{ name: 'C1' }] });
    assert.match(judgeEvidence({ kind: 'evidence', state: plain, inputs: inputs({ 'reject-reason': 'R1', 'concat-user-type': 'C1' }), config: noReasons, current: cur() }).conflict, /lists 0 reject reason\(s\) and 1 contact type\(s\)/);
    assert.match(judgeEvidence({ kind: 'evidence', state: plain, inputs: inputs({ 'reject-reason': 'R1', 'concat-user-type': 'C9' }), config: one, current: cur() }).conflict, /--concat-user-type must be one of the platform's contact types for this form: C1/);
    // a message of the old drawer (route_to_dispute false) has its own key order; the new one (true) the other
    const oldDrawer = judgeEvidence({ kind: 'message', state: stateOf({ route_to_dispute: false }), inputs: evidenceOptions({ kind: 'message', text: 'x' }), current: cur() });
    assert.deepEqual(Object.keys(oldDrawer.wire), ['supply_proof_desc', 'ticket_no', 'returns_id', 'supply_proof_type', 'proof_photos', 'proof_files']);
    // the ticket of the record
    assert.match(judgeEvidence({ kind: 'message', state: stateOf(), inputs: evidenceOptions({ kind: 'message', text: 'x' }), current: cur({ ticketNo: 'T999999' }) }).conflict, /current record is ticket T999999, not the detail's T20261010001/);
    // the message: one more message than there is; an earlier proof is said
    const m = judgeEvidence({ kind: 'message', state: stateOf(), inputs: evidenceOptions({ kind: 'message', text: 'x' }), current: cur({ merchantMessages: 2 }) });
    assert.deepEqual(m.requested, { returnsId: ID, merchantMessages: 3 });
    assert.deepEqual(judgeEvidence({ kind: 'message', state: stateOf(), inputs: evidenceOptions({ kind: 'message', text: 'x' }), current: null }).requested, { returnsId: ID, merchantMessages: 1 });
    const again = judgeEvidence({ kind: 'evidence', state: stateOf({ route_to_dispute: true }), inputs: inputs(), current: cur({ merchantSupplyProof: true }) });
    assert.match(again.notes[0], /already showed a merchant proof before/);
    // the message of the new drawer (route_to_dispute) has its own key order
    assert.deepEqual(Object.keys(judgeEvidence({ kind: 'message', state: stateOf({ route_to_dispute: true }), inputs: evidenceOptions({ kind: 'message', text: 'x' }), current: cur() }).wire).slice(0, 3),
        ['supply_proof_desc', 'proof_photos', 'proof_files']);
    // read-back helpers
    assert.deepEqual(observedAfter({ state: stateOf(), current: cur({ merchantMessages: 1, merchantSupplyProof: true }) }), { returnsId: ID, merchantMessages: 1, merchantSupplyProof: true });
    assert.deepEqual(observedAfter({ state: stateOf(), current: null }), { returnsId: ID });
    assert.deepEqual(movedUnasked({ status: 14, returnType: 1, refunded: false, appliedAmount: 1 }, { status: 4, returnType: 1, refunded: true, appliedAmount: 1 }), ['status', 'refunded']);
});

// ════════ the registry ════════

test('the registry: both are POST supply_proof — the message is type 2 with no form keys, the proof is type 1 with the three form keys together or none; photos and files are []; no flag', () => {
    const msg = supplyProofBody({ kind: 'message', text: 'W', ticketNo: TICKET, returnsId: ID }).wire;
    const gray = supplyProofBody({ kind: 'evidence', text: 'W', ticketNo: TICKET, returnsId: ID }).wire;
    const full = supplyProofBody({ kind: 'evidence', text: 'W', ticketNo: TICKET, returnsId: ID, gray: false, rejectReason: 'R', concatUserType: 'C' }).wire;
    assert.equal(assertWriteRequest(post(SUPPLY, msg), 'aftersale.arbitrate.message').id, 'aftersale.arbitrate.message');
    assert.equal(assertWriteRequest(post(SUPPLY, JSON.stringify(gray)), 'aftersale.arbitrate.evidence').id, 'aftersale.arbitrate.evidence');
    assert.equal(assertWriteRequest(post(SUPPLY, full), 'aftersale.arbitrate.evidence').id, 'aftersale.arbitrate.evidence');
    for (const [bad, id, re, why] of [
        [{ ...msg, supply_proof_type: 1 }, 'aftersale.arbitrate.message', /supply_proof_type must be 2/, 'the proof\'s type under the message'], [{ ...gray, supply_proof_type: 2 }, 'aftersale.arbitrate.evidence', /supply_proof_type must be 1/, 'the message\'s type under the proof'],
        [{ ...msg, supply_proof_desc: '' }, 'aftersale.arbitrate.message', /supply_proof_desc must be the words/, 'no words'], [{ ...msg, supply_proof_desc: ' ' }, 'aftersale.arbitrate.message', /supply_proof_desc must be/, 'blank words'],
        [{ ...msg, supply_proof_desc: 'x'.repeat(201) }, 'aftersale.arbitrate.message', /supply_proof_desc must be/, 'words over 200'], [{ ...msg, ticket_no: 'a' }, 'aftersale.arbitrate.message', /ticket_no must be/, 'a short ticket'],
        [{ ...msg, ticket_no: null }, 'aftersale.arbitrate.message', /ticket_no must be/, 'no ticket'], [{ ...msg, returns_id: 'a b' }, 'aftersale.arbitrate.message', /returns_id must be/, 'a bad id'],
        [{ ...msg, proof_photos: [{ url: 'x' }] }, 'aftersale.arbitrate.message', /proof_photos must be \[\]/, 'a photo'], [{ ...msg, proof_files: [{ url: 'x' }] }, 'aftersale.arbitrate.message', /proof_files must be \[\]/, 'a file'],
        [{ ...msg, proof_photos: undefined }, 'aftersale.arbitrate.message', /proof_photos must be \[\]/, 'no photo list'], [{ ...msg, reject_reason_desc: 'R' }, 'aftersale.arbitrate.message', /a message has no/, 'the form\'s key on a message'],
        [{ ...full, concat_user_type: undefined }, 'aftersale.arbitrate.evidence', /go together/, 'two of the three'], [{ ...full, reject_reason_name: '' }, 'aftersale.arbitrate.evidence', /reject_reason_name must be a value the platform/, 'an empty reason'],
        [{ ...msg, ignore_warning: false }, 'aftersale.arbitrate.message', /continue \/ bypass flag/, 'a flag'], [{ ...msg, confirm_delivery: true }, 'aftersale.arbitrate.message', /continue \/ bypass flag/, 'a delivery flag'],
        [{ ...msg, attachment_type: 'image' }, 'aftersale.arbitrate.message', /attachment_type/, 'a key the form never sends'], [{ supplyProofDesc: 'W', ticketNo: TICKET, returnsId: ID, supplyProofType: 2 }, 'aftersale.arbitrate.message', /supply_proof_type must be 2/, 'camelCase'],
    ]) assert.throws(() => assertWriteRequest(post(SUPPLY, bad), id), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${SUPPLY}` }, 'aftersale.arbitrate.message'), refused);
    assert.throws(() => assertWriteRequest(post(SUPPLY, '[1]'), 'aftersale.arbitrate.message'), refused);
    assert.equal(supplyProofProblem(msg, 2), null);
    assert.match(supplyProofProblem(msg, 1), /supply_proof_type must be 1/);
});

test('the registry entries: buyer-contact, no undo, read by aftersale-arbitration; neither is a registered read; the proof\'s keys are the message\'s plus the form\'s three', () => {
    for (const id of ['aftersale.arbitrate.message', 'aftersale.arbitrate.evidence']) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path], ['buyer-contact', null, 'aftersale-arbitration', null, 'POST', SUPPLY], id);
        assert.equal(isReadRequest('POST', e.path, '{}'), false, id);
        assert.match(e.note, /不可撤回.*没有撤销/s, id);
        assert.ok(e.evidence.length > 200, id);
    }
    assert.deepEqual(writeEntry('aftersale.arbitrate.evidence').keys.filter((k) => !writeEntry('aftersale.arbitrate.message').keys.includes(k)), ['reject_reason_desc', 'reject_reason_name', 'concat_user_type']);
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.arbitrate.message', 'aftersale.arbitrate.evidence']);
});

// ════════ the command ════════

test('preview: the exact request, nothing read, nothing sent; the ticket is read at --execute', async () => {
    for (const [kind, type, id] of [['message', 2, 'aftersale.arbitrate.message'], ['evidence', 1, 'aftersale.arbitrate.evidence']]) {
        const x = await run({ kind }, {});
        assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall, x.r.write.id, x.r.write.risk, x.r.write.undo, x.out.exitCode], [0, false, 'PREVIEW_ONLY', id, 'buyer-contact', null, 0], kind);
        assert.equal(x.it.request.body.supply_proof_type, type);
        assert.equal(x.it.request.body.ticket_no, null);
        assert.equal('reject_reason_desc' in x.it.request.body, false, 'the other form\'s keys are not in the preview');
        assert.equal('concat_user_type' in x.it.request.body, false);
        assert.equal(x.it.request.body.supply_proof_desc, '请核实物流签收记录', 'the words are the seller\'s own: shown in the preview');
        assert.match(x.r.note, /nothing was read or sent.*cannot be taken back/s);
        assert.match(x.r.reaches, /arbitration/);
    }
});

test('execute a message: list, detail, the dispute\'s record, ONE POST with the page\'s bytes, detail and record again → ACCEPTED_UNVERIFIED with the message count read back and the words not verifiable', async () => {
    const { r, it, h, st, out } = await run({ execute: true }, {});
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, `GET after-sale/arbitrate/${ID}/list`, 'POST after-sale/arbitrate/supply_proof', DETAIL, `GET after-sale/arbitrate/${ID}/list`]);
    const sent = h.seen.find((s) => s.method === 'POST');
    assert.equal(sent.rawBody, JSON.stringify({ supply_proof_desc: '请核实物流签收记录', proof_photos: [], proof_files: [], supply_proof_type: 2, ticket_no: TICKET, returns_id: ID }),
        'route_to_dispute is true on the detail: the new drawer\'s key order');
    assert.equal('bill-type' in sent.headers, false);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, ID, 'UNCERTAIN']);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'merchantMessages']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.readBack.cannotVerify.map((c) => c.field), ['supply_proof_desc']);
    assert.deepEqual(it.state.record, { ticketNo: TICKET, messages: 1, proof: false });
    assert.deepEqual(it.state.recordBefore, { messages: 0, proof: false });
    assert.equal('undo' in it, false);
    assert.match(it.recheck, /^xhs aftersale-arbitration --id R9000000000000001 --view records,photos .*read before sending anything again/);
    assert.equal(h.notes.some((n) => /\[CONFIRM\] R9000000000000001: 留言 to the platform \(ticket T20261010001\) — words only/.test(n)), true);
});

test('execute a proof: the gray form is the words only (route_to_dispute true); the other form reads the platform\'s config and sends the chosen reason twice and the contact type', async () => {
    const gray = await run({ kind: 'evidence', execute: true }, {});
    assert.equal(gray.h.seen.some((s) => s.pathname === CONFIG), false, 'the gray form needs no config');
    assert.equal(gray.h.seen.find((s) => s.method === 'POST').rawBody, JSON.stringify({ supply_proof_desc: '请核实物流签收记录', proof_photos: [], proof_files: [], supply_proof_type: 1, ticket_no: TICKET, returns_id: ID }));
    assert.deepEqual([gray.it.outcome, gray.it.readBack.matched], ['ACCEPTED_UNVERIFIED', ['returnsId', 'merchantSupplyProof']]);
    const full = await run({ kind: 'evidence', 'reject-reason': '买家未寄回', 'concat-user-type': '平台联系', execute: true }, { ord: involved({ route_to_dispute: false }) });
    assert.deepEqual(full.st.configReads, [{ ticket_no: TICKET, after_sale_id: ID, supply_proof_type: '1' }], 'the page\'s query');
    assert.equal(full.h.seen.find((s) => s.method === 'POST').rawBody,
        JSON.stringify({ reject_reason_desc: '买家未寄回', reject_reason_name: '买家未寄回', supply_proof_desc: '请核实物流签收记录', proof_photos: [], proof_files: [], concat_user_type: '平台联系', supply_proof_type: 1, ticket_no: TICKET, returns_id: ID }));
    assert.equal(full.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(full.it.readBack.cannotVerify.map((c) => c.field), ['supply_proof_desc', 'reject_reason_name', 'concat_user_type']);
});

test('nothing is sent unless the platform offers the button and the order is under intervention with its ticket: no buttons, another kind\'s, blocked, wrong status, no ticket, another ticket, a form that cannot be completed → STATE_CONFLICT, no POST', async () => {
    const cases = [
        [{}, { ord: order({ status: 4, actions: undefined }) }, /sent no action buttons/, 'finished'],
        [{}, { ord: involved({ actions: [PROOF] }) }, /does not offer 「留言」/, 'no message button'],
        [{ kind: 'evidence' }, { ord: involved({ actions: [MESSAGE] }) }, /does not offer 「补充举证」/, 'no proof button'],
        [{}, { ord: involved({ actions: [act('RETURN_PLATFORM_INVOLVED_LEAVE_MESSAGE', '留言', true, { hint: '工单已关闭' })] }) }, /disabled \(blocked\): 工单已关闭/, 'blocked'],
        [{}, { ord: involved({ status: 3 }) }, /not under intervention \(status 3/, 'not under intervention'],
        [{}, { ord: involved({ ticket_no: undefined }) }, /no ticket_no/, 'no ticket'],
        [{}, { rec: record({ ticket_no: 'T999999' }) }, /current record is ticket T999999/, 'another ticket'],
        [{ kind: 'evidence' }, { ord: involved({ route_to_dispute: false }), config: {} }, /lists 0 reject reason\(s\) and 0 contact type\(s\)/, 'no lists'],
        [{ kind: 'evidence', 'reject-reason': '没有这个原因', 'concat-user-type': '平台联系' }, { ord: involved({ route_to_dispute: false }) }, /--reject-reason must be one of the platform's reasons for this form: 商品无问题 \/ 买家未寄回/, 'a reason that is not listed'],
        [{ kind: 'evidence' }, { ord: involved({ route_to_dispute: false }) }, /--reject-reason must be one of/, 'no reason given'],
        [{ kind: 'evidence', 'reject-reason': '商品无问题' }, { ord: involved({ route_to_dispute: false }) }, /--concat-user-type must be one of/, 'no contact type'],
        [{ kind: 'evidence', 'reject-reason': '商品无问题' }, { ord: involved({ route_to_dispute: true }) }, /gray proof form has only the words/, 'the other form\'s value on the gray form'],
        [{}, { listRows: [] }, /the after-sales list has no order R9000000000000001/, 'unknown id'],
        [{}, { listRows: [{ ...rowOf(involved()), status: 3 }] }, /list row and the detail disagree on status/, 'row and detail disagree'],
    ];
    for (const [opts, cfg, re, why] of cases) {
        const { it, st, h, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        assert.equal(h.seen.every((s) => s.method === 'GET'), true, why);
    }
    const early = await run({ execute: true }, { ord: order({ status: 4, actions: undefined }) });
    assert.deepEqual(seq(early.h), ['GET returns/v3', DETAIL], 'the dispute\'s record is not asked for an order with no button');
});

test('what cannot be read is refused before sending (FAILED, not sent), never guessed: a button with no blocked flag, a record with no ticket, a list that is not a list, a config list that is not a list', async () => {
    const cases = [
        [{ ord: involved({ actions: [{ code: 'RETURN_PLATFORM_INVOLVED_LEAVE_MESSAGE', text: '留言' }] }) }, /no boolean blocked flag/],
        [{ rec: { merchant_messages: [] } }, /has no ticketNo/],
        [{ rec: record({ merchant_messages: 'x' }) }, /merchantMessages is not a list/],
    ];
    for (const [cfg, re] of cases) {
        const p = platform(cfg);
        const h = harness(p.handler);
        const out = await cmd.run({ id: ID, kind: 'message', text: 'x', execute: true }, h.ctx);
        const it = out.result.items[0];
        assert.deepEqual([it.outcome, it.notSent, p.st.writes.length, out.exitCode], ['FAILED', true, 0, 1]);
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
    const bad = await run({ kind: 'evidence', 'reject-reason': '商品无问题', 'concat-user-type': '平台联系', execute: true }, { ord: involved({ route_to_dispute: false }), config: { arbitrate_supply_proof_reject_reasons: 'x' } });
    assert.deepEqual([bad.it.outcome, bad.it.notSent, bad.st.writes.length], ['FAILED', true, 0]);
    assert.match(bad.it.detail, /arbitrate_supply_proof_reject_reasons is not a list/);
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with the record as it is, the reads repeated without re-sending; a proof that was already there is said; a lagging record is read again', async () => {
    const none = await run({ execute: true }, { effect: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.out.exitCode, none.h.sleeps], ['ACCEPTED_UNVERIFIED', 1, 1, [2000, 2000, 2000]]);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'merchantMessages', requested: 1, observed: 0 }]);
    assert.match(none.it.detail, /read back differently: merchantMessages/);
    const had = await run({ kind: 'evidence', execute: true }, { rec: record({ merchant_supply_proof: { supply_proof_desc: 'earlier' } }) });
    assert.equal(had.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(had.it.detail, /already showed a merchant proof before this one was sent/);
    const lag = await run({ execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads, lag.h.sleeps], ['ACCEPTED_UNVERIFIED', 1, 3, [2000, 2000]]);
    assert.deepEqual(lag.it.readBack.matched, ['returnsId', 'merchantMessages']);
});

test('the platform\'s no — at the top (FAILED, one request, no undo), inside an ok answer (read back all the same), as a second confirmation (its words shown, nothing pressed); an order that moved beside the write is reported', async () => {
    const top = await run({ execute: true }, { answer: { code: -1, success: false, msg: '工单已关闭' } });
    assert.deepEqual([top.it.outcome, top.out.exitCode, top.st.writes.length], ['FAILED', 1, 1]);
    assert.match(top.it.detail, /the platform said no: 工单已关闭/);
    assert.equal('undo' in top.it, false);
    const inner = await run({ execute: true }, { effect: 'none', data: { success: false, message: '已超时' } });
    assert.equal(inner.it.outcome, 'FAILED');
    assert.match(inner.it.detail, /refused the object: 已超时; the read-back shows the requested state was not reached/);
    const dialog = await run({ execute: true }, { answer: { code: 0, success: false, msg: 'ok', data: { reject_dialog: { title: '提示', content: '请确认', operations: [{ code: 'GO', text: '继续' }] } } } });
    assert.equal(dialog.it.outcome, 'FAILED');
    assert.match(dialog.it.detail, /second confirmation — reject_dialog: 提示 — 请确认; this tool does not press 继续/);
    assert.equal(dialog.st.writes.length, 1);
    const side = await run({ execute: true }, { effect: 'side' });
    assert.deepEqual(side.it.readBack.sideEffects, ['status', 'refunded']);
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
                if (r.method === 'POST') return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ id: ID, kind: 'message', text: 'x', execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(seen.filter((s) => s.startsWith('POST')).length, 1);
});

test('the buyer\'s data is never in the result (the dispute record\'s buyer text included); every request is made as fulfillmentaftersaleark', async () => {
    const runs = [await run({}, {}), await run({ execute: true }, {}), await run({ execute: true }, { ord: order({ status: 4, actions: undefined }) }), await run({ execute: true }, { effect: 'none' })];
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
    await cmd.run({ id: ID, kind: 'message', text: 'x', execute: true }, h.ctx);
    assert.ok(apps.length >= 5);
    assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{ id: '' }, { id: 'a b' }, { id: undefined }, { kind: undefined }, { kind: 'both' }, { text: undefined }, { text: '字'.repeat(201) }, { 'reject-reason': 'x' }, { 'concat-user-type': 'x' }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ id: ID, kind: 'message', text: 'x', ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        for (const kind of ['message', 'evidence']) {
            const h = harness(() => { throw new Error('nothing should be sent'); });
            h.ctx.env = via.env;
            await assert.rejects(() => cmd.run({ id: ID, kind, text: 'x', execute: true, ...via.opts }, h.ctx), usage, kind);
            assert.deepEqual([h.seen.length, h.notes], [0, []]);
        }
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --transport http is refused; the command is listed with its warning', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-evidence'], ['aftersale-evidence', '--id', ID], ['aftersale-evidence', '--id', ID, '--kind', 'message'], ['aftersale-evidence', '--id', ID, '--kind', 'both', '--text', 'x'],
            ['aftersale-evidence', '--id', ID, '--kind', 'message', '--text', 'x', '--bogus'], ['aftersale-evidence', '--id', ID, '--kind', 'message', '--text', 'x', '--reject-reason', 'a']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['aftersale-evidence', '--id', ID, '--kind', 'evidence', '--text', '说明'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.supply_proof_type, 1);
        assert.equal(chrome.count(), 0);
        const http = await cli(['aftersale-evidence', '--id', ID, '--kind', 'message', '--text', 'x', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  aftersale-evidence .*cannot be taken back/);
        assert.match((await cli(['aftersale-evidence', '--help'], {})).stdout, /--kind <k>/);
    } finally { await chrome.close(); }
});
