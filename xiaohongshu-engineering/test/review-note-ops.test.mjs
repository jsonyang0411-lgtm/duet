// `review-note-ops` (置顶 / 精选 of a 晒单笔记, single and 批量精选 — the 评价管理 page's 晒单笔记 tab) against a simulated platform: the page's bodies (snake_case, operator_type from the
// button's status), the page's own gate (the shop's NOTE_MATERIAL switch: "true" = the feature is offline), the platform's buttons (missing or disabled), the read-back of the button's
// status, and what is never printed (the notes' titles and words, the link token). The note answers with buttons have never been seen on the real platform: the simulator is the page
// code's reading of them; the real answers seen are the config ("true" for this account), the empty list and the bare stub of an unknown note.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    BATCH_MAX, NOTE_OFFLINE, batchSelectBody, checkItemId, checkNoteId, checkOp, judgeSelectBatch, judgeToggle, noteBatchSelectProblem, noteDetailQuery, noteToggleProblem, observedToggle,
    otherToggle, parseNoteRefs, readNoteDetail, readNoteMaterial, toggleBody,
} from '../src/ark/review-ops.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/review-note-ops.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, usage } from './support/http-harness.mjs';
import { noteRow, platform } from './support/review-ops-platform.mjs';

const ITEM = 'item-0001';
const NOTE = 'note-0001';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const two = () => ({ 'note-0001': noteRow(), 'note-0002': noteRow() });

const run = async (opts, cfg = {}, tweak) => {
    const p = platform({ noteMaterial: 'false', notes: two(), ...cfg });
    const h = harness(p.handler);
    if (tweak) tweak(h);
    const out = await cmd.run({ op: 'topping', 'item-id': ITEM, 'note-id': NOTE, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/review/', '').replace('/api/edith/', '')}`);
const CONFIG = 'POST product/get_common_config';
const DETAIL = 'GET seller/show_note_manager/show_note_detail';
const TOPPING = 'POST topping/operator';
const SELECTED = 'POST selected/operator';
const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com/api/edith/review/${path}/operator`, body: JSON.stringify(body) });
const detail = (o = {}) => ({ show_note: { note_id: NOTE, xsec_token: 'SECRET-TOKEN', title: 'SECRET-NOTE-TITLE', ...o.show_note }, button_list: [{ button_type: 1, status: 0, disabled: 0, text: '置顶笔记' }, { button_type: 2, status: 0, disabled: 0, text: '精选笔记' }], ...o.top });
const note = (o) => readNoteDetail(detail(o), { noteId: NOTE });

// ════════ the pure parts ════════

test('checkOp / checkNoteId / checkItemId / parseNoteRefs: the two operations, ids of the platform\'s kind, <noteId>:<mainItemId> pairs, at most 10 (this tool\'s own limit), none twice', () => {
    assert.deepEqual([checkOp('topping'), checkOp('selected')], ['topping', 'selected']);
    for (const bad of [undefined, '', 'pin', 'select', 'TOPPING']) assert.throws(() => checkOp(bad), usage, String(bad));
    assert.equal(checkNoteId(NOTE), NOTE);
    assert.equal(checkItemId(ITEM), ITEM);
    for (const bad of [undefined, '', 'a b', 'ab', 'x'.repeat(65), 7]) {
        assert.throws(() => checkNoteId(bad), usage, String(bad));
        assert.throws(() => checkItemId(bad), usage, String(bad));
    }
    assert.deepEqual(parseNoteRefs(['note-0001:item-0001', ' note-0002 : item-0002 ']), [{ noteId: 'note-0001', itemId: 'item-0001' }, { noteId: 'note-0002', itemId: 'item-0002' }]);
    const ten = Array.from({ length: BATCH_MAX }, (_, i) => `note-${1000 + i}:item-0001`);
    assert.equal(parseNoteRefs(ten).length, 10);
    for (const bad of [undefined, [], ['note-0001'], ['note-0001:'], [':item-0001'], ['note-0001:item-0001:x'], ['no te:item-0001'], ['note-0001:item-0001', 'note-0001:item-0002'], [...ten, 'note-9999:item-0001']]) {
        assert.throws(() => parseNoteRefs(bad), usage, JSON.stringify(bad)?.slice(0, 60));
    }
});

test('the bodies are the page\'s, as the request layer sends them: main_item_id, note_id, operator_type; the batch has operator_type 1 and note_id_list only', () => {
    assert.equal(JSON.stringify(toggleBody({ mainItemId: ITEM, noteId: NOTE, operatorType: 1 })), '{"main_item_id":"item-0001","note_id":"note-0001","operator_type":1}');
    assert.equal(JSON.stringify(toggleBody({ mainItemId: ITEM, noteId: NOTE, operatorType: 0 })), '{"main_item_id":"item-0001","note_id":"note-0001","operator_type":0}');
    assert.equal(JSON.stringify(batchSelectBody({ noteIds: ['note-0001', 'note-0002'] })), '{"operator_type":1,"note_id_list":["note-0001","note-0002"]}');
    assert.deepEqual(noteDetailQuery({ itemId: ITEM, noteId: NOTE }), { item_id: ITEM, note_id: NOTE });
    for (const bad of [2, -1, '1', undefined, null]) assert.throws(() => toggleBody({ mainItemId: ITEM, noteId: NOTE, operatorType: bad }), usage, String(bad));
    assert.throws(() => batchSelectBody({ noteIds: [] }), usage);
    assert.throws(() => toggleBody({ mainItemId: 'a b', noteId: NOTE, operatorType: 1 }), usage);
});

test('readNoteMaterial: "true" = the page has the feature offline, "false" = offered; anything else — missing, other values — is not known (SCHEMA_MISMATCH), and the inner verdict is read', () => {
    const cfg = (v, extra = {}) => ({ response: { success: true, msg: '', code: 0 }, configInfo: { NOTE_MATERIAL: v }, ...extra });
    assert.deepEqual(readNoteMaterial(cfg('true')), { noteMaterial: 'true', offered: false });
    assert.deepEqual(readNoteMaterial(cfg('false')), { noteMaterial: 'false', offered: true });
    assert.deepEqual(readNoteMaterial({ configInfo: { NOTE_MATERIAL: 'false' } }), { noteMaterial: 'false', offered: true }, 'an answer without the inner verdict is read by the outer one');
    for (const bad of [null, [], {}, { configInfo: {} }, cfg(undefined), cfg(true), cfg('TRUE'), cfg(''), { response: 'ok', configInfo: { NOTE_MATERIAL: 'true' } }, { response: {}, configInfo: { NOTE_MATERIAL: 'true' } }]) {
        assert.throws(() => readNoteMaterial(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readNoteMaterial({ response: { success: false, code: 5, msg: '服务异常' }, configInfo: { NOTE_MATERIAL: 'false' } }),
        (e) => e.code === 'PLATFORM_ERROR' && /服务异常/.test(e.message) && e.platformStated === true && e.responseReceived === true);
    assert.match(NOTE_OFFLINE, /NOTE_MATERIAL 为 "true"/);
});

test('readNoteDetail: the note asked for, its buttons (type, text, disabled 0/1, status); an unknown note\'s bare stub has no button list (null, not "none"); titles, words and the link token are not carried', () => {
    const n = note();
    assert.deepEqual(n.buttons, [{ type: 1, text: '置顶笔记', disabled: 0, status: 0 }, { type: 2, text: '精选笔记', disabled: 0, status: 0 }]);
    assert.equal(JSON.stringify(n).includes('SECRET'), false);
    assert.deepEqual(readNoteDetail({ show_note: { note_id: NOTE, xsec_token: 'SECRET' } }, { noteId: NOTE }), { noteId: NOTE, buttons: null });
    assert.deepEqual(note({ top: { button_list: [] } }).buttons, []);
    assert.deepEqual(note({ top: { button_list: [{ button_type: 4, disabled: 0, link: 'https://x.example/n' }] } }).buttons, [{ type: 4, text: null, disabled: 0, status: null }]);
    for (const [bad, why] of [
        [null, 'null'], [{}, 'no show_note'], [{ show_note: 'x' }, 'show_note not an object'], [{ show_note: { note_id: 'OTHER' } }, 'another note'], [{ show_note: {} }, 'no note id'],
        [detail({ top: { button_list: 'x' } }), 'button_list not a list'], [detail({ top: { button_list: [{ disabled: 0 }] } }), 'a button without a type'],
        [detail({ top: { button_list: [{ button_type: 1 }] } }), 'a button without disabled'], [detail({ top: { button_list: [{ button_type: 1, disabled: 2 }] } }), 'disabled 2'],
        [detail({ top: { button_list: [{ button_type: '1', disabled: 0 }] } }), 'a text type'], [detail({ top: { button_list: [null] } }), 'a null button'],
    ]) assert.throws(() => readNoteDetail(bad, { noteId: NOTE }), mismatch, why);
});

test('judgeToggle: the platform sends the button — missing or disabled is a conflict, its status says if it IS on; the direction is --cancel; an odd status is not guessed', () => {
    const d = (buttons) => ({ noteId: NOTE, buttons });
    const btn = (type, status, disabled = 0) => ({ type, text: type === 1 ? '置顶笔记' : '精选笔记', disabled, status });
    assert.deepEqual(judgeToggle({ detail: d([btn(1, 0)]), op: 'topping' }), { operatorType: 1, active: false });
    assert.deepEqual(judgeToggle({ detail: d([btn(1, 1)]), op: 'topping', cancel: true }), { operatorType: 0, active: true });
    assert.deepEqual(judgeToggle({ detail: d([btn(1, 1)]), op: 'topping' }), { atDesired: true, active: true });
    assert.deepEqual(judgeToggle({ detail: d([btn(2, 0)]), op: 'selected', cancel: true }), { atDesired: true, active: false });
    assert.deepEqual(judgeToggle({ detail: d([btn(2, true)]), op: 'selected', cancel: true }), { operatorType: 0, active: true }, 'a boolean status is read too');
    assert.match(judgeToggle({ detail: d(null), op: 'topping' }).conflict, /no button list/);
    assert.match(judgeToggle({ detail: d([btn(2, 0)]), op: 'topping' }).conflict, /no 置顶 button/);
    assert.match(judgeToggle({ detail: d([btn(1, 0, 1)]), op: 'topping' }).conflict, /置顶笔记 button of note note-0001 disabled/);
    assert.match(judgeToggle({ detail: d([btn(1, 0, 1)]), op: 'topping', cancel: true }).conflict, /disabled/, 'a disabled button cannot be pressed in either direction, even when it is already at the state');
    for (const odd of [2, null, 'on', undefined]) assert.throws(() => judgeToggle({ detail: d([btn(1, odd)]), op: 'topping' }), mismatch, String(odd));
});

test('judgeSelectBatch: ready, already selected (left out), conflict (the whole run stops); nothing ready and no conflict is "already"', () => {
    const n = (noteId, status, disabled = 0, withButton = true) => ({ ref: { noteId, itemId: ITEM }, detail: { noteId, buttons: withButton ? [{ type: 2, text: '精选笔记', disabled, status }] : [] } });
    const ok = judgeSelectBatch({ notes: [n('note-0001', 0), n('note-0002', 1)] });
    assert.deepEqual([ok.rows.map((r) => r.state), ok.ready.map((r) => r.noteId), ok.conflict, ok.atDesired], [['ready', 'already'], ['note-0001'], undefined, undefined]);
    const none = judgeSelectBatch({ notes: [n('note-0001', 1), n('note-0002', 1)] });
    assert.deepEqual([none.atDesired, none.ready.length], [true, 0]);
    const bad = judgeSelectBatch({ notes: [n('note-0001', 0), n('note-0002', 0, 1), n('note-0003', 0, 0, false)] });
    assert.match(bad.conflict, /2 of 3 note\(s\) cannot be selected/);
    assert.match(bad.conflict, /note-0002 disabled/);
    assert.match(bad.conflict, /no 精选 button on note note-0003/);
});

test('observedToggle / otherToggle: the button\'s state after (undefined when it is not sent: not found, not "off"), and the other toggle\'s state', () => {
    const d = (buttons) => ({ noteId: NOTE, buttons });
    const btn = (type, status) => ({ type, text: 'x', disabled: 0, status });
    assert.deepEqual(observedToggle({ detail: d([btn(1, 1), btn(2, 0)]), op: 'topping' }), { active: true });
    assert.deepEqual(observedToggle({ detail: d([btn(1, 1), btn(2, 0)]), op: 'selected' }), { active: false });
    assert.deepEqual(observedToggle({ detail: d([btn(2, 0)]), op: 'topping' }), { active: undefined });
    assert.deepEqual(observedToggle({ detail: d(null), op: 'topping' }), { active: undefined });
    assert.deepEqual(otherToggle({ detail: d([btn(1, 1), btn(2, 0)]), op: 'topping' }), { op: 'selected', active: false });
    assert.deepEqual(otherToggle({ detail: d([btn(1, 1), btn(2, 1)]), op: 'selected' }), { op: 'topping', active: true });
    assert.equal(otherToggle({ detail: d([btn(1, 1)]), op: 'topping' }), null);
    assert.equal(otherToggle({ detail: d(null), op: 'topping' }), null);
    assert.equal(otherToggle({ detail: d([btn(1, 1), btn(2, 7)]), op: 'topping' }), null, 'a status that is not 0 / 1 is not reported');
    assert.deepEqual(otherToggle({ detail: d([btn(1, 1), btn(2, true)]), op: 'topping' }), { op: 'selected', active: true }, 'a boolean status is read too');
    assert.deepEqual(otherToggle({ detail: d([btn(1, 1), btn(2, false)]), op: 'topping' }), { op: 'selected', active: false });
});

test('the registry holds each form to the page\'s body: topping and selected take {main_item_id, note_id, operator_type 1|0}, the batch {operator_type: 1, note_id_list}; the two selected forms refuse each other', () => {
    const one = (o = {}) => ({ main_item_id: ITEM, note_id: NOTE, operator_type: 1, ...o });
    assert.equal(assertWriteRequest(post('topping', one()), 'review.note.topping').id, 'review.note.topping');
    assert.equal(assertWriteRequest(post('selected', one({ operator_type: 0 })), 'review.note.selected').id, 'review.note.selected');
    const batch = (o = {}) => ({ operator_type: 1, note_id_list: ['note-0001', 'note-0002'], ...o });
    assert.equal(assertWriteRequest(post('selected', batch()), 'review.note.selected_batch').id, 'review.note.selected_batch');
    const ten = Array.from({ length: 10 }, (_, i) => `note-${1000 + i}`);
    assert.equal(assertWriteRequest(post('selected', batch({ note_id_list: ten })), 'review.note.selected_batch').id, 'review.note.selected_batch');
    const T = 'topping';
    const S = 'selected';
    for (const [path, bad, id, re, why] of [
        [T, one({ operator_type: 2 }), 'review.note.topping', /operator_type/, 'an operator type that is not 1 / 0'],
        [T, one({ operator_type: '1' }), 'review.note.topping', /operator_type/, 'a text operator type'],
        [T, one({ main_item_id: undefined }), 'review.note.topping', /main_item_id/, 'no item'],
        [S, one({ note_id: 'a b' }), 'review.note.selected', /note_id/, 'a bad note id'],
        [S, one({ note_id_list: ['note-0001'] }), 'review.note.selected', /note_id_list|key/, 'a list on the single form'],
        [T, one({ mainItemId: ITEM }), 'review.note.topping', /mainItemId|key/, 'the camelCase spelling the page code uses'],
        [T, one({ ignoreWarning: true }), 'review.note.topping', /ignoreWarning|continue/, 'a continue flag'],
        [S, one({ force: true }), 'review.note.selected', /force|continue/, 'force'],
        [S, batch({ operator_type: 0 }), 'review.note.selected_batch', /operator_type must be 1/, 'a batch of 取消 (the page has none)'],
        [S, batch({ note_id_list: [] }), 'review.note.selected_batch', /note_id_list/, 'no note'],
        [S, batch({ note_id_list: [...ten, 'note-9999'] }), 'review.note.selected_batch', /at most 10/, 'eleven notes'],
        [S, batch({ note_id_list: ['note-0001', 'note-0001'] }), 'review.note.selected_batch', /twice/, 'a note twice'],
        [S, batch({ note_id_list: 'note-0001' }), 'review.note.selected_batch', /note_id_list/, 'an id, not a list'],
        [S, batch({ note_id_list: [7] }), 'review.note.selected_batch', /note id/, 'a number id'],
        [S, batch({ main_item_id: ITEM }), 'review.note.selected_batch', /main_item_id|key/, 'an item on the batch form'],
        [S, batch({ confirmDelivery: true }), 'review.note.selected_batch', /confirmDelivery|continue|key/, 'a continue flag in the batch'],
        [S, batch(), 'review.note.selected', /note_id_list|key/, 'the batch body under the single form'],
        [S, one(), 'review.note.selected_batch', /main_item_id|operator_type|key/, 'the single body under the batch form'],
    ]) assert.throws(() => assertWriteRequest(post(path, bad), id), (e) => refused(e) && re.test(e.message), why);
    // the topping path takes no batch at all
    assert.throws(() => assertWriteRequest(post('topping', batch()), 'review.note.selected_batch'), refused, 'the batch id is for selected/operator only');
    assert.throws(() => assertWriteRequest(post('topping', batch()), 'review.note.topping'), refused);
    assert.equal(noteToggleProblem(one()), null);
    assert.equal(noteBatchSelectProblem(batch()), null);
    // the checks on their own (the key list would refuse most of these too, with another message): a continue flag by its name, the other form's keys, a batch of one, a text that is no id
    for (const k of ['ignoreWarning', 'confirm_delivery', 'bypassCheck', 'force', 'skipCheck']) {
        assert.match(noteToggleProblem({ ...one(), [k]: true }), /continue \/ bypass flag/, k);
        assert.match(noteBatchSelectProblem({ ...batch(), [k]: true }), /continue \/ bypass flag/, k);
    }
    assert.match(noteToggleProblem({ ...one(), note_id_list: ['note-0001'] }), /note_id_list is the 批量精选 form/);
    assert.match(noteBatchSelectProblem({ ...batch(), main_item_id: ITEM }), /single-note form/);
    assert.match(noteBatchSelectProblem({ ...batch(), note_id: NOTE }), /single-note form/);
    assert.equal(noteBatchSelectProblem(batch({ note_id_list: ['note-0001'] })), null, 'a batch of one note is the batch form');
    assert.match(noteBatchSelectProblem(batch({ note_id_list: ['a b c d e f'] })), /note id/, 'a text that is no id');
    assert.match(noteBatchSelectProblem(batch({ note_id_list: ['note-0001', 7] })), /note id/, 'a number among ids');
    assert.equal(assertWriteRequest(post('selected', batch({ note_id_list: ['note-0001'] })), 'review.note.selected_batch').id, 'review.note.selected_batch');
    for (const id of ['review.note.topping', 'review.note.selected', 'review.note.selected_batch']) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.live, e.read, e.method], ['buyer-visible', null, 'review-note-ops', 'POST'], id);
        assert.equal(isReadRequest('POST', e.path, '{}'), false, id);
    }
    assert.deepEqual([writeEntry('review.note.topping').undo, writeEntry('review.note.selected').undo, writeEntry('review.note.selected_batch').undo], ['self', 'self', 'review.note.selected']);
    assert.equal(writeEntry('review.note.topping').path, '/api/edith/review/topping/operator');
    assert.equal(writeEntry('review.note.selected').path, '/api/edith/review/selected/operator');
    assert.equal(writeEntry('review.note.selected_batch').path, '/api/edith/review/selected/operator');
});

// ════════ the command ════════

test('preview: the exact request — the single body (operator_type 1, or 0 with --cancel) and the batch body — nothing read, nothing sent; the undo hint is the opposite direction', async () => {
    const top = await run({});
    assert.deepEqual([top.h.seen.length, top.r.executed, top.r.summary.overall, top.r.write.id, top.out.exitCode], [0, false, 'PREVIEW_ONLY', 'review.note.topping', 0]);
    assert.deepEqual(top.r.items[0].request.body, { main_item_id: ITEM, note_id: NOTE, operator_type: 1 });
    assert.equal(top.r.items[0].request.url, 'https://ark.xiaohongshu.com/api/edith/review/topping/operator');
    assert.equal(top.r.items[0].undo, `xhs review-note-ops --op topping --item-id ${ITEM} --note-id ${NOTE} --cancel --execute`);
    const cancel = await run({ op: 'selected', cancel: true });
    assert.deepEqual(cancel.r.items[0].request.body, { main_item_id: ITEM, note_id: NOTE, operator_type: 0 });
    assert.equal(cancel.r.items[0].request.url, 'https://ark.xiaohongshu.com/api/edith/review/selected/operator');
    assert.equal(cancel.r.items[0].undo, `xhs review-note-ops --op selected --item-id ${ITEM} --note-id ${NOTE} --execute`);
    assert.equal(cancel.r.write.id, 'review.note.selected');
    const batch = await run({ op: 'selected', batch: ['note-0001:item-0001,note-0002:item-0002'], 'item-id': undefined, 'note-id': undefined });
    assert.deepEqual(batch.r.items[0].request.body, { operator_type: 1, note_id_list: ['note-0001', 'note-0002'] });
    assert.equal(batch.r.write.id, 'review.note.selected_batch');
    assert.deepEqual([batch.r.count, batch.r.limit.perRun], [2, 10]);
    assert.equal(batch.r.items[0].undo, `xhs review-note-ops --op selected --item-id item-0001 --note-id note-0001 --cancel --execute ; xhs review-note-ops --op selected --item-id item-0002 --note-id note-0002 --cancel --execute`);
});

test('a site that is not one of the tool\'s is refused before anything is read (preview included)', async () => {
    await assert.rejects(() => run({ site: '' }), usage);
});

test('the feature is OFFLINE (config NOTE_MATERIAL "true", as on the real account): STATE_CONFLICT after reading the config, the note is not read, nothing is sent', async () => {
    const { r, st, h, out } = await run({ execute: true }, { noteMaterial: 'true' });
    assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode, seq(h)], ['STATE_CONFLICT', 0, 1, [CONFIG]]);
    assert.match(r.items[0].detail, /页面已下线该功能.*NOTE_MATERIAL 为 "true"/);
    assert.deepEqual(h.seen[0].body, {}, 'the page\'s get_common_config body');
    const batch = await run({ execute: true, op: 'selected', batch: ['note-0001:item-0001'], 'item-id': undefined, 'note-id': undefined }, { noteMaterial: 'true' });
    assert.deepEqual([batch.r.items[0].outcome, seq(batch.h)], ['STATE_CONFLICT', [CONFIG]]);
});

test('--check of a batch: each note\'s verdict and how many are left out', async () => {
    const on = { 1: { status: 0, disabled: 0, text: '置顶笔记' }, 2: { status: 1, disabled: 0, text: '取消精选' } };
    const notes = { 'note-0001': noteRow(), 'note-0002': noteRow({ buttons: on }), 'note-0003': noteRow() };
    const { r, h, st } = await run({ check: true, op: 'selected', batch: ['note-0001:item-0001,note-0002:item-0002,note-0003:item-0003'], 'item-id': undefined, 'note-id': undefined }, { notes });
    assert.deepEqual(seq(h), [CONFIG, DETAIL, DETAIL, DETAIL]);
    assert.equal(st.writes.length, 0);
    assert.deepEqual(r.check.notes.map((n) => [n.noteId, n.verdict]), [['note-0001', 'ready'], ['note-0002', 'already'], ['note-0003', 'ready']]);
    assert.deepEqual(r.check.executeWould, { outcome: 'SEND', write: 'review.note.selected_batch', notes: 2, skipped: 1 });
    assert.deepEqual(r.items[0].request.body, { operator_type: 1, note_id_list: ['note-0001', 'note-0003'] });
});

test('a note that moves its other button, or loses it, or gains it: the side effect is reported only when both states were read and differ', async () => {
    const both = { 1: { status: 0, disabled: 0, text: '置顶笔记' }, 2: { status: 0, disabled: 0, text: '精选笔记' } };
    // the other button vanishes with the write: nothing to compare, no side effect, no crash
    const lost = await run({ execute: true }, { afterWrite: { 'note-0001': { 1: { status: 1, disabled: 0, text: '取消置顶' } } } });
    assert.deepEqual([lost.r.items[0].outcome, lost.r.items[0].readBack.sideEffects], ['VERIFIED_SUCCESS', undefined]);
    assert.equal(lost.r.items[0].readBack.info.other, null);
    // the other button was not there before and appears with the write
    const gained = await run({ execute: true }, { notes: { 'note-0001': noteRow({ buttons: { 1: both[1] } }) }, afterWrite: { 'note-0001': { 1: { status: 1, disabled: 0, text: '取消置顶' }, 2: both[2] } } });
    assert.deepEqual([gained.r.items[0].outcome, gained.r.items[0].readBack.sideEffects], ['VERIFIED_SUCCESS', undefined]);
    assert.deepEqual(gained.r.items[0].readBack.info.other, { op: 'selected', active: false });
    assert.equal(gained.r.items[0].readBack.info.otherBefore, null);
});

test('--check: the config and the note are read (read only), the buttons and what --execute would do are shown, nothing is sent; no title, words or token is printed', async () => {
    const { r, h, st } = await run({ check: true });
    assert.deepEqual(seq(h), [CONFIG, DETAIL]);
    assert.equal(st.writes.length, 0);
    assert.deepEqual(h.seen[1].query, { item_id: ITEM, note_id: NOTE });
    assert.deepEqual(r.check.executeWould, { outcome: 'SEND', write: 'review.note.topping', operatorType: 1 });
    assert.deepEqual([r.check.noteMaterial, r.check.pageOffers], ['false', true]);
    assert.deepEqual(r.check.note.buttons, [{ type: 1, text: '置顶笔记', status: 0, disabled: 0 }, { type: 2, text: '精选笔记', status: 0, disabled: 0 }]);
    for (const secret of ['SECRET-NOTE-TITLE', 'SECRET-NOTE-WORDS', 'SECRET-TOKEN']) assert.equal(JSON.stringify(r).includes(secret), false, secret);
    const off = await run({ check: true }, { noteMaterial: 'true' });
    assert.equal(off.r.check.executeWould.outcome, 'STATE_CONFLICT');
    assert.equal(off.r.check.pageOffers, false);
});

test('execute 置顶: the config and the note read, ONE POST as the page sends it, the note read again with the button on → VERIFIED_SUCCESS; the undo is the opposite direction', async () => {
    const { r, h, st, out } = await run({ execute: true });
    assert.deepEqual(seq(h), [CONFIG, DETAIL, TOPPING, DETAIL]);
    assert.equal(st.writes.length, 1);
    assert.equal(h.seen[2].rawBody, '{"main_item_id":"item-0001","note_id":"note-0001","operator_type":1}');
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, it.targetId], ['VERIFIED_SUCCESS', 0, NOTE]);
    assert.deepEqual(it.readBack.matched, ['active']);
    assert.deepEqual(it.readBack.info.button, { before: false, after: true });
    assert.equal(it.undo, `xhs review-note-ops --op topping --item-id ${ITEM} --note-id ${NOTE} --cancel --execute`);
    assert.deepEqual(it.state, { button: { op: 'topping', before: false, requested: true } });
    const printed = JSON.stringify(r) + h.notes.join('\n');
    for (const secret of ['SECRET-NOTE-TITLE', 'SECRET-NOTE-WORDS', 'SECRET-TOKEN']) assert.equal(printed.includes(secret), false, secret);
});

test('execute 取消精选: the button is on (status 1) → operator_type 0 → off; already off with --cancel → NO_CHANGE_NEEDED; already on without it → NO_CHANGE_NEEDED', async () => {
    const on = { 'note-0001': noteRow({ buttons: { 1: { status: 0, disabled: 0, text: '置顶笔记' }, 2: { status: 1, disabled: 0, text: '取消精选' } } }) };
    const a = await run({ execute: true, op: 'selected', cancel: true }, { notes: on });
    assert.equal(a.h.seen[2].rawBody, '{"main_item_id":"item-0001","note_id":"note-0001","operator_type":0}');
    assert.deepEqual([a.r.items[0].outcome, a.r.items[0].readBack.info.button, a.r.items[0].undo], ['VERIFIED_SUCCESS', { before: true, after: false }, `xhs review-note-ops --op selected --item-id ${ITEM} --note-id ${NOTE} --execute`]);
    const b = await run({ execute: true, op: 'selected', cancel: true });
    assert.deepEqual([b.r.items[0].outcome, b.st.writes.length, b.out.exitCode, seq(b.h), 'undo' in b.r.items[0]], ['NO_CHANGE_NEEDED', 0, 0, [CONFIG, DETAIL], false]);
    const c = await run({ execute: true, op: 'selected' }, { notes: on });
    assert.deepEqual([c.r.items[0].outcome, c.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('refused before sending (STATE_CONFLICT, nothing written): the button missing, disabled, no button list at all (an unknown note\'s stub), or a status that is not 0 / 1 (SCHEMA_MISMATCH → not sent)', async () => {
    const conflict = async (notes, re) => {
        const x = await run({ execute: true }, { notes });
        assert.deepEqual([x.r.items[0].outcome, x.st.writes.length, x.out.exitCode, 'undo' in x.r.items[0]], ['STATE_CONFLICT', 0, 1, false]);
        assert.match(x.r.items[0].detail, re);
    };
    await conflict({ 'note-0001': noteRow({ buttons: { 2: { status: 0, disabled: 0, text: '精选笔记' } } }) }, /no 置顶 button/);
    await conflict({ 'note-0001': noteRow({ buttons: { 1: { status: 0, disabled: 1, text: '置顶笔记' } } }) }, /disabled/);
    await conflict({ 'note-0001': noteRow({ unknown: true }) }, /no button list/);
    await conflict({}, /no button list/);
    const odd = await run({ execute: true }, { notes: { 'note-0001': noteRow({ buttons: { 1: { status: 5, disabled: 0, text: '置顶笔记' } } }) } });
    assert.deepEqual([odd.r.items[0].outcome, odd.r.items[0].notSent, odd.st.writes.length], ['FAILED', true, 0]);
    assert.match(odd.r.items[0].detail, /could not be read/);
});

test('a platform that says ok without changing the button: ACCEPTED_UNVERIFIED with the recheck read, the button read back as it was; one that says no: FAILED with its words', async () => {
    const ignored = await run({ execute: true }, { ignoreNotes: ['note-0001'] });
    const it = ignored.r.items[0];
    assert.deepEqual([it.outcome, ignored.out.exitCode, ignored.st.writes.length, it.readBack.reads], ['ACCEPTED_UNVERIFIED', 1, 1, 4]);
    assert.deepEqual(it.readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['active', true, false]]);
    assert.match(it.recheck, /xhs review-note-ops --op topping --item-id item-0001 --note-id note-0001 --check .*read before sending anything again/);
    const no = await run({ execute: true }, { noteAnswer: { code: 500, success: false, msg: '笔记已被删除' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode, no.st.writes.length], ['FAILED', 1, 1]);
    assert.match(no.r.items[0].detail, /笔记已被删除/);
    assert.equal('undo' in no.r.items[0], false, 'nothing changed: no way back is offered');
});

test('a second-confirmation answer is FAILED with its words and its own text on the row; the toggle is not pressed again', async () => {
    const { r, st, out } = await run({ execute: true, op: 'selected' }, { noteAnswer: { code: 402, success: false, msg: '请确认', data: { title: '确认精选', content: '精选后排序会更靠前' } } });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, 'undo' in it], ['FAILED', 1, 1, false]);
    assert.deepEqual(it.platformPrompt, { title: '确认精选', content: '精选后排序会更靠前' });
    assert.match(it.detail, /请确认.*确认精选 \/ 精选后排序会更靠前/);
});

test('a read that lags the write is read again, with a wait; the POST is sent once', async () => {
    const { r, st, h } = await run({ execute: true }, { noteLag: 1 });
    assert.deepEqual([r.items[0].outcome, st.writes.length, r.items[0].readBack.reads, h.sleeps], ['VERIFIED_SUCCESS', 1, 2, [2000]]);
});

test('a write that moves the other button too (selecting also topped the note) is CHANGED_WITH_SIDE_EFFECT, said in words', async () => {
    const { r } = await run({ execute: true, op: 'selected' }, { alsoMoves: 1 });
    assert.equal(r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(r.items[0].readBack.sideEffects[0], /置顶 button of the note moved \(false → true\) unasked/);
});

test('the answer for another note stops the run before anything is sent', async () => {
    const { r, st } = await run({ execute: true }, { noteAnswerFor: 'note-9999' });
    assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
    assert.match(r.items[0].detail, /could not be read/);
});

test('批量精选: the notes are read through their items, ONE POST with the ids of the ones that are ready, every note read again → VERIFIED_SUCCESS; one already selected is left out', async () => {
    const notes = {
        'note-0001': noteRow(), 'note-0002': noteRow(),
        'note-0003': noteRow({ buttons: { 1: { status: 0, disabled: 0, text: '置顶笔记' }, 2: { status: 1, disabled: 0, text: '取消精选' } } }),
    };
    const refs = ['note-0001:item-0001', 'note-0002:item-0002', 'note-0003:item-0003'];
    const { r, h, st, out } = await run({ execute: true, op: 'selected', batch: refs, 'item-id': undefined, 'note-id': undefined }, { notes });
    assert.deepEqual(seq(h), [CONFIG, DETAIL, DETAIL, DETAIL, SELECTED, DETAIL, DETAIL]);
    assert.deepEqual(h.seen.filter((s) => s.pathname.endsWith('show_note_detail')).map((s) => s.query), [
        { item_id: 'item-0001', note_id: 'note-0001' }, { item_id: 'item-0002', note_id: 'note-0002' }, { item_id: 'item-0003', note_id: 'note-0003' },
        { item_id: 'item-0001', note_id: 'note-0001' }, { item_id: 'item-0002', note_id: 'note-0002' }]);
    assert.equal(h.seen[4].rawBody, '{"operator_type":1,"note_id_list":["note-0001","note-0002"]}');
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId], ['VERIFIED_SUCCESS', 0, 1, 'note-0001,note-0002,note-0003']);
    assert.deepEqual(it.readBack.matched, ['active:note-0001', 'active:note-0002']);
    assert.deepEqual(it.state, { notes: { named: 3, sent: 2, leftOut: 1 } });
    assert.match(it.undo, /--item-id item-0001 --note-id note-0001 --cancel --execute ; xhs review-note-ops --op selected --item-id item-0002 --note-id note-0002 --cancel --execute/);
    assert.equal(st.notes['note-0003'].buttons[2].status, 1, 'the note that was already selected is untouched');
});

test('批量精选: one note whose button is disabled stops the whole run; every note already selected is NO_CHANGE_NEEDED; one the platform ignores is named in the read-back', async () => {
    const refs = ['note-0001:item-0001', 'note-0002:item-0002'];
    const batch = { execute: true, op: 'selected', batch: refs, 'item-id': undefined, 'note-id': undefined };
    const blocked = await run(batch, { notes: { 'note-0001': noteRow(), 'note-0002': noteRow({ buttons: { 2: { status: 0, disabled: 1, text: '精选笔记' } } }) } });
    assert.deepEqual([blocked.r.items[0].outcome, blocked.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(blocked.r.items[0].detail, /1 of 2 note\(s\) cannot be selected/);
    const on = { 1: { status: 0, disabled: 0, text: '置顶笔记' }, 2: { status: 1, disabled: 0, text: '取消精选' } };
    const all = await run(batch, { notes: { 'note-0001': noteRow({ buttons: on }), 'note-0002': noteRow({ buttons: on }) } });
    assert.deepEqual([all.r.items[0].outcome, all.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const ignored = await run(batch, { ignoreNotes: ['note-0002'] });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.info.notes, [{ noteId: 'note-0001', selected: true }, { noteId: 'note-0002', selected: false }]);
    assert.deepEqual(ignored.r.items[0].readBack.mismatched.map((m) => [m.field, m.observed]), [['active:note-0002', false]]);
    assert.deepEqual(ignored.r.items[0].readBack.matched, ['active:note-0001']);
});

test('--batch is the 批量精选 form only: not with --op topping, not with --cancel, not with --item-id / --note-id; the usage mistakes are found before anything is read', async () => {
    const bad = [
        { op: 'topping', batch: ['note-0001:item-0001'], 'item-id': undefined, 'note-id': undefined },
        { op: 'selected', batch: ['note-0001:item-0001'], cancel: true, 'item-id': undefined, 'note-id': undefined },
        { op: 'selected', batch: ['note-0001:item-0001'] },
        { op: 'selected', batch: ['note-0001'], 'item-id': undefined, 'note-id': undefined },
        { op: 'selected', batch: [], 'item-id': undefined, 'note-id': undefined },
        { op: undefined }, { op: 'pin' }, { 'item-id': undefined }, { 'note-id': undefined }, { 'item-id': 'a b' }, { 'note-id': 'x' }, { check: true, execute: true },
    ];
    bad.push({ op: 'selected', batch: ['note-0001:item-0001'], 'item-id': ITEM, 'note-id': undefined }, { op: 'selected', batch: ['note-0001:item-0001'], 'item-id': undefined, 'note-id': NOTE }, { site: '' });
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ op: 'topping', 'item-id': ITEM, 'note-id': NOTE, execute: true, ...o }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
});

test('a write (and its --check) never goes over direct HTTP, from the flag or from XHS_TRANSPORT; every request is made as ark-app-item', async () => {
    for (const o of [{ execute: true, transport: 'http' }, { check: true, transport: 'http' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ op: 'topping', 'item-id': ITEM, 'note-id': NOTE, ...o }, h.ctx), usage, JSON.stringify(o));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
    const env = harness(() => { throw new Error('nothing should be sent'); });
    env.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ op: 'topping', 'item-id': ITEM, 'note-id': NOTE, execute: true }, env.ctx), usage);
    assert.equal(env.seen.length, 0);
    const apps = [];
    const { st } = await run({ execute: true }, {}, (h) => {
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => {
            const t = make(...a);
            const request = t.request.bind(t);
            t.request = (rq, opts) => { apps.push(opts?.app); return request(rq, opts); };
            return t;
        };
    });
    assert.equal(st.writes.length, 1);
    assert.deepEqual([apps.length, [...new Set(apps)]], [4, ['ark-app-item']]);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['review-note-ops'], ['review-note-ops', '--op', 'topping'], ['review-note-ops', '--op', 'topping', '--item-id', ITEM], ['review-note-ops', '--op', 'pin', '--item-id', ITEM, '--note-id', NOTE],
            ['review-note-ops', '--op', 'selected', '--batch', 'note-0001', '--execute'], ['review-note-ops', '--op', 'topping', '--item-id', ITEM, '--note-id', NOTE, '--transport', 'http', '--execute']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['review-note-ops', '--op', 'selected', '--item-id', ITEM, '--note-id', NOTE, '--cancel'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { main_item_id: ITEM, note_id: NOTE, operator_type: 0 });
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  review-note-ops /);
        assert.match((await cli(['review-note-ops', '--help'], {})).stdout, /OFFLINE when the shop's config NOTE_MATERIAL is "true"/);
    } finally { await chrome.close(); }
});
