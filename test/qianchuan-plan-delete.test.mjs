import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planDelete from '../src/commands/qianchuan/plan-delete.mjs';
import * as planSwitch from '../src/commands/qianchuan/plan-switch.mjs';
import { deletionText, nameText } from '../src/commands/qianchuan/plan-delete.mjs';
import { planStateFrom } from '../src/commands/qianchuan/plan-state.mjs';
import {
    A, AAVID, B, C, assertSignedPost, DELETED, DETAIL_PATH, GFVERSION, OFF, OP_PATH, OTHER_AAVID, OTHER_SHOP, SHOP, detailOf, fresh, item, makeGo, noSecrets, pageFactory,
    plan, platform, raw, runCommand, writesOf,
} from './qianchuan-plan-helpers.mjs';

// The write `qianchuan plan-delete`: a DELETE, kept apart from a pause. The whole matrix of test/write-reference.test.mjs against a fake 千川
// platform behind the real page transport (for a delete: the read-back is the plan's absence, i.e. the platform's own Delete state), and the
// request FIDELITY check — the request the command builds equals, literally, the one derived from the plan table's own code (uni-pmc
// index~36 @43902 the row delete: { objects: [{ objectID, type: 1 }], optType: 3 }; index~141 @62632 the batch bar: { objects: [{ type: 1,
// objectID }, …], optType: 3, isBatch: true }). Every id, name and number here is made up.

const NAME = 'plan-delete';
const go = makeGo(planDelete, NAME);
const writes = writesOf;
const goSwitch = makeGo(planSwitch, 'plan-switch');

test('a preview reads each plan and writes nothing: one GET each, no write, the plan\'s name as the current value, "deleted" as the requested one, the ROW delete\'s request, restorable false', async () => {
    const r = await go(['--id', A], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${DETAIL_PATH}`]);
    assert.deepEqual(writes(r), []);
    assert.deepEqual(r.state.bodies, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['测试计划A', 'deleted', 'PREVIEW']);
    assert.equal(res.command, 'plan-delete');
    assert.equal(res.optType, 3);
    assert.equal(res.restorable, false);
    assert.deepEqual(res.request, {
        method: 'POST', path: OP_PATH, query: { aavid: '<digits>', gfversion: GFVERSION },
        body: { objects: [{ objectID: A, type: 1 }], optType: 3 },
    });
    assert.deepEqual(res.evidence, {
        grade: 'B', request: 'row', seenOnTheWire: false,
        basis: 'one plan: the plan table\'s row delete builds exactly this (uni-pmc index~36 @43902, index~31 @60564)',
    });
    assert.equal(res.platformEffects.length, 2);
    assert.match(res.platformEffects[0], /cannot be undone/);
    assert.match(res.note, /nothing was written; add --execute/);
    assert.deepEqual(res.state.map((s) => [s.id, s.name, s.switch, s.adDeliveryType, s.deleted]), [[A, '测试计划A', 'on', 45, false]]);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noSecrets(r);
});

test('a preview of SEVERAL plans shows the BATCH BAR\'s request with optType 3 and isBatch true', async () => {
    const r = await go(['--id', `${A},${B}`], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().request.body, { objects: [{ type: 1, objectID: A }, { type: 1, objectID: B }], optType: 3, isBatch: true });
    assert.equal(r.json().evidence.request, 'batch-bar');
});

test('a plan that already reads as deleted (adDeliveryType 4) needs nothing: NO_CHANGE_NEEDED, no request, in a preview and in a run', async () => {
    const state = fresh('ok', { [A]: plan(DELETED), [B]: plan() });
    const preview = await go(['--id', A], state);
    assert.equal(item(preview).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(preview.json().request, undefined);
    assert.equal(preview.json().evidence, null);
    const real = await go(['--id', A, '--execute'], state);
    assert.equal(real.code, 0, real.err);
    assert.equal(item(real).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writes(real), []);
    assert.equal(real.json().platformWrites, 0);
    // a deleted plan next to a live one: the request carries the live one alone, in the ROW shape
    const both = await go(['--id', `${A},${B}`, '--execute'], fresh('ok', { [A]: plan(DELETED), [B]: plan({ name: '测试计划B' }) }));
    assert.equal(writes(both)[0].body, JSON.stringify({ objects: [{ objectID: B, type: 1 }], optType: 3 }));
    assert.equal(item(both, A).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(both, B).outcome, 'VERIFIED_SUCCESS');
});

test('the page offers 删除 only for 推商品 plans (marGoal 1): a plan of another kind is BLOCKED — shown, FAILED and never sent — a deleted one still needs nothing, and the other plans of the run are deleted', async () => {
    const live = plan({ marGoal: 2, name: '测试直播计划' });
    // a preview shows the block and no request (nothing would be sent)
    const preview = await go(['--id', A], fresh('ok', { [A]: live }));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'PREVIEW');
    assert.equal(item(preview).blocked, true);
    assert.match(item(preview).detail, /blocked \(the plan is a 推直播间 plan \(marGoal 2\) and the page's own code offers 删除 only for 推商品 plans \(marGoal 1\)/);
    assert.match(item(preview).detail, /nothing would be sent for it/);
    // the way a 推直播间 plan IS stopped by this tool is said where the delete is refused (plan-create-uni-live's way back names a delete for it)
    assert.match(item(preview).detail, /a 推直播间 plan can be paused with qianchuan plan-switch --id <id> --to off, but this tool has no delete for it/);
    assert.equal(preview.json().request, undefined, 'a blocked plan is not in any request');
    assert.equal(preview.json().evidence, null);
    assert.deepEqual(preview.json().state.map((s) => [s.id, s.marGoal]), [[A, 2]]);
    // a run: FAILED, notSent, exit 1, no write
    const state = fresh('ok', { [A]: live });
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.match(item(r).detail, /the page's own code offers 删除 only for 推商品 plans/);
    assert.deepEqual(writes(r), []);
    assert.deepEqual(state.bodies, []);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(state.plans[A].adDeliveryType, 45, 'untouched');
    // another kind of plan, whatever its code: only marGoal 1 is a plan the page deletes
    for (const marGoal of [0, 3, 10, 99]) {
        const other = await go(['--id', A, '--execute'], fresh('ok', { [A]: plan({ marGoal }) }));
        assert.equal(item(other).outcome, 'FAILED', String(marGoal));
        assert.match(item(other).detail, /a plan of another kind \(marGoal \d+\) and the page's own code offers 删除 only for 推商品 plans/, String(marGoal));
        assert.deepEqual(writes(other), [], String(marGoal));
    }
    // a batch: the 推商品 plan is deleted alone, in the ROW shape; the 推直播间 plan is not in the request — PARTIAL
    const both = fresh('ok', { [A]: live, [B]: plan({ name: '测试计划B' }) });
    const mixed = await go(['--id', `${A},${B}`, '--execute'], both);
    assert.equal(mixed.code, 1);
    assert.equal(item(mixed, A).outcome, 'FAILED');
    assert.equal(item(mixed, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(mixed.json().overall, 'PARTIAL');
    assert.deepEqual(both.bodies, [{ objects: [{ objectID: B, type: 1 }], optType: 3 }], 'only the 推商品 plan is in the request');
    assert.equal(both.plans[A].adDeliveryType, 45);
    assert.equal(both.plans[B].adDeliveryType, 4);
    // a 推直播间 plan that already reads as deleted needs nothing: not blocked, not sent
    const gone = await go(['--id', A, '--execute'], fresh('ok', { [A]: plan({ ...DELETED, marGoal: 2 }) }));
    assert.equal(gone.code, 0, gone.err);
    assert.equal(item(gone).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(gone).blocked, false);
    assert.deepEqual(writes(gone), []);
    // a written agreement gets the same block
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'agreement.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: A, to: 'deleted' }] }));
    const agreed = await go(['--agreement', file, '--execute'], fresh('ok', { [A]: live }));
    assert.equal(item(agreed).outcome, 'FAILED');
    assert.deepEqual(writes(agreed), []);
});

test('delete a plan for real, with the identity check first: identity, state, ONE write, read-back — the plan reads as deleted, VERIFIED_SUCCESS, and NO way back', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${DETAIL_PATH}`, `POST ${OP_PATH}`, `GET ${DETAIL_PATH}`]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    assert.equal(state.plans[A].adDeliveryType, 4, 'the fake platform deleted it');
    assert.equal(state.plans[B].adDeliveryType, 45, 'the plan that was not a target is untouched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'deleted');
    assert.deepEqual(res.restore, [], 'a delete has no way back');
    assert.equal(item(r).restore, undefined);
    assert.match(res.notes.join(), /restore is empty on purpose \(restorable: false\)/);
    assert.match(r.err, /restore is empty on purpose/);
    assert.equal(item(r).currentValue, '测试计划A', 'what it read before, kept');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.match(res.note, /request: what was sent/);
    noSecrets(r);
});

test('THE REQUEST FIDELITY: what is sent equals, literally, the request derived from the page code — optType 3 (Delete), never 2 (Pause); the row shape for one plan, the batch bar\'s for several', async () => {
    const one = await go(['--id', A, '--execute'], fresh());
    const [w] = writes(one);
    assert.equal(writes(one).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, OP_PATH);
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedPost(w);
    assert.equal(w.body, JSON.stringify({ objects: [{ objectID: A, type: 1 }], optType: 3 }));
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['objects', 'optType'], 'no isBatch, no aavid');
    const many = await go(['--id', `${A},${B}`, '--execute'], fresh());
    assert.equal(writes(many)[0].body, JSON.stringify({ objects: [{ type: 1, objectID: A }, { type: 1, objectID: B }], optType: 3, isBatch: true }));
    assert.equal(writes(many).length, 1);
    assert.equal(many.json().items.every((it) => it.outcome === 'VERIFIED_SUCCESS'), true);
    // a delete is not a pause and a pause is not a delete: the other command's request differs exactly in optType
    const pause = await goSwitch(['--id', A, '--to', 'off', '--execute'], fresh());
    assert.equal(JSON.parse(writes(pause)[0].body).optType, 2);
    assert.equal(JSON.parse(w.body).optType, 3);
    assert.notEqual(JSON.parse(writes(pause)[0].body).optType, JSON.parse(w.body).optType);
    assert.equal(pause.state.plans[A].adDeliveryType, 5, 'a pause leaves the plan, paused');
    assert.equal(one.state.plans[A].adDeliveryType, 4, 'a delete deletes it');
    // the account
    const named = await go(['--id', A, '--execute', '--aavid', OTHER_AAVID], fresh());
    assert.deepEqual(writes(named)[0].query, { aavid: OTHER_AAVID, gfversion: GFVERSION });
    assert.equal(writes(named)[0].body.includes(OTHER_AAVID), false);
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real delete says so once, and still goes out', async () => {
    const state = fresh('ok', undefined, { shop: OTHER_SHOP });
    const r = await go(['--id', A, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.plans[A].adDeliveryType, 45);
    const plain = await go(['--id', A, '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
    assert.equal(plain.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the expected name (--from) guards the delete: a plan with another name is STATE_CONFLICT and nothing is sent; a name that moves between the read and the write is caught too', async () => {
    const ok = await go(['--id', A, '--from', '测试计划A', '--execute'], fresh());
    assert.equal(ok.code, 0, ok.err);
    assert.equal(item(ok).outcome, 'VERIFIED_SUCCESS');
    const state = fresh();
    const wrong = await go(['--id', A, '--from', '测试计划X', '--execute'], state);
    assert.equal(wrong.code, 1);
    assert.equal(item(wrong).outcome, 'STATE_CONFLICT');
    assert.match(item(wrong).detail, /approved baseline was 测试计划X, but this target currently reads 测试计划A/);
    assert.deepEqual(writes(wrong), []);
    assert.equal(state.plans[A].adDeliveryType, 45);
    assert.equal(wrong.json().overall, 'REFUSED');
    const preview = await go(['--id', A, '--from', '测试计划X'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    const moved = fresh();
    let reads = 0;
    moved.readBroken = (id) => { reads += 1; return detailOf(id, plan({ name: reads >= 2 ? '测试计划Y' : '测试计划A' })); };
    const late = await go(['--id', A, '--from', '测试计划A', '--execute'], moved);
    assert.equal(late.code, 1);
    assert.match(item(late).detail, /state changed after approval \(approved 测试计划A, now 测试计划Y\)/);
    assert.deepEqual(writes(late), []);
    // a plan without a name reads "(no name)", which an operator can name as expected
    const bare = fresh('ok', { [A]: plan({ name: null }) });
    const preview2 = await go(['--id', A], bare);
    assert.equal(item(preview2).currentValue, '(no name)');
});

test('a written agreement: each plan with its expected name; the one that drifted is refused, the other is deleted and is the only object in the request', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: A, to: 'deleted', from: '测试计划A' }, { id: B, to: 'deleted', from: '别的名字' }] }));
    const state = fresh();
    const r = await go(['--agreement', file, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, A).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, B).outcome, 'STATE_CONFLICT');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.deepEqual(state.bodies, [{ objects: [{ objectID: A, type: 1 }], optType: 3 }]);
    assert.equal(state.plans[B].adDeliveryType, 45, 'the drifted one is untouched');
});

test('the platform refuses the whole batch: FAILED with its own words (an account id it repeats is masked), the read-back confirms the plan is still there, ONE write', async () => {
    const state = fresh('refuse');
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(writes(r).length, 1, 'never retried');
    assert.equal(state.plans[A].adDeliveryType, 45);
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
});

test('the platform fails ONE plan by name and deletes the other — PARTIAL, exit 1, ONE write', async () => {
    const state = fresh('partial');
    const r = await go(['--id', `${A},${B}`, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(state.plans[A].adDeliveryType, 45);
    assert.equal(state.plans[B].adDeliveryType, 4);
    assert.equal(item(r, A).outcome, 'FAILED');
    assert.match(item(r, A).detail, /^计划状态不允许操作/);
    assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(writes(r).length, 1);
});

test('an unnamed failure, a lost answer, an empty 200, an accepted-but-ignored delete, a missing results list, a stranger, an id above 2^53 and anomalies: each is the outcome the evidence earns', async () => {
    const unnamed = await go(['--id', `${A},${B}`, '--execute'], fresh('unnamed'));
    assert.deepEqual(unnamed.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(unnamed.json().overall, 'UNCERTAIN');
    assert.match(unnamed.err, /系统繁忙/);
    const lost = await go(['--id', A, '--execute'], fresh('lost'));
    assert.equal(lost.state.plans[A].adDeliveryType, 4);
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(writes(lost).length, 1, 'never re-sent');
    assert.deepEqual(lost.json().restore, []);
    const empty = await go(['--id', A, '--execute'], fresh('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await go(['--id', A, '--execute'], fresh('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read shows not deleted \(on\), which is neither the previous value \(测试计划A\) nor the requested deleted/);
    // the base compares the read-back text with the plan's NAME (currentValue, what --from guards); a note says what the two texts are, so the sentence above is not read as "the state moved somewhere"
    const note = ignored.json().notes.join(' ');
    assert.match(note, /"not deleted \(on\)" is what the read-back showed: the plan's detail does not read as deleted \(the text in brackets is its on\/off switch\)/);
    assert.match(note, /the "previous value" a detail mentions is the plan's name \(currentValue\), not its state/);
    assert.match(ignored.err, /note: "not deleted \(on\)" is what the read-back showed/, 'the note is printed too');
    // a delete that read back as deleted has no such note; a plan that is still there reads its own switch
    const good = await go(['--id', A, '--execute'], fresh());
    assert.doesNotMatch((good.json().notes ?? []).join(' '), /not deleted/);
    const offPlan = await go(['--id', A, '--execute'], fresh('ignored', { [A]: plan(OFF) }));
    assert.match(offPlan.json().notes.join(' '), /"not deleted \(off\)" is what the read-back showed/);
    for (const mode of ['noresults', 'emptyresults']) {
        const r = await go(['--id', A, '--execute'], fresh(mode));
        assert.equal(r.code, 0, `${mode}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', mode);
    }
    const stranger = await go(['--id', A, '--execute'], fresh('stranger'));
    assert.equal(item(stranger).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(stranger.json().anomalies.join('; '), /which was not a target of this write/);
    const big = await go(['--id', A, '--execute'], fresh('bignum'));
    assert.match(item(big).detail, /could not be read|too large to be read exactly/);
    assert.notEqual(item(big).outcome, 'VERIFIED_SUCCESS');
    for (const [mode, words] of [['notlist', /results is present but is not a list/], ['nullrow', /not an object/], ['flagtext', /neither true nor false/], ['flagerror', /flag true and also carries an error/]]) {
        const r = await go(['--id', A, '--execute'], fresh(mode));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(r.json().anomalies.join('; '), words, mode);
        assert.notEqual(r.json().overall, 'VERIFIED', mode);
    }
});

test('the read-back of a deleted plan is an ERROR answer (the plan does not exist): the absence is never assumed — ACCEPTED_UNVERIFIED with the platform\'s words, exit 1, ONE write', async () => {
    const state = fresh('ok', undefined, { deletedDetail: 'error' });
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(state.plans[A].adDeliveryType, 4, 'the fake platform did delete it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*PLATFORM_ERROR.*计划不存在|verification read failed: .*40004.*计划不存在/);
    assert.equal(writes(r).length, 1);
    assert.deepEqual(r.json().restore, [], 'still no way back');
    // the same answer BEFORE the write (a plan the platform does not know) ends the run with nothing sent
    const unknown = await go(['--id', C, '--execute'], fresh());
    assert.equal(unknown.code, 1);
    assert.match(unknown.err, /PLATFORM_ERROR.*计划不存在/);
    assert.deepEqual(writes(unknown), []);
});

test('a wall in the write\'s answer: exit 76, INDETERMINATE, the write was sent; the login words: exit 77; the page could not start the request: FAILED notSent', async () => {
    const wall = await go(['--id', A, '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), `POST ${OP_PATH}`);
    const login = await go(['--id', A, '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    const state = fresh();
    const factory = pageFactory((req) => (req.url.pathname === OP_PATH ? raw({ sent: false, error: 'could not create the request' }) : platform(state)(req)));
    const r = await runCommand(['--id', A, '--execute'], planDelete, NAME, factory);
    assert.equal(r.code, 1);
    assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.equal(r.json().items[0].notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(factory.closed, factory.made);
});

test('an answer that is ANOTHER plan\'s detail is SCHEMA_MISMATCH before any write, and in the read-back it leaves the write as sent and never verified', async () => {
    const other = fresh();
    other.readBroken = () => detailOf(B, plan({ name: '测试计划B' }));
    for (const argv of [['--id', A], ['--id', A, '--execute']]) {
        const r = await go(argv, other);
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH.*not the plan asked for/);
        assert.deepEqual(writes(r), []);
    }
    const later = fresh();
    let reads = 0;
    later.readBroken = (id) => { reads += 1; return reads === 1 ? detailOf(id, plan()) : detailOf(B, plan({ ...DELETED, name: '测试计划B' })); };
    const r = await go(['--id', A, '--execute'], later);
    assert.equal(writes(r).length, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', 'B reading deleted is not A reading deleted');
    assert.match(item(r).detail, /verification read failed: .*not the plan asked for/);
});

test('nameText and deletionText say what the run shows, from each field\'s own place', () => {
    const s = (over) => planStateFrom(detailOf(A, plan(over)), A, 'x');
    assert.equal(nameText(s({ name: '测试计划Q' })), '测试计划Q');
    assert.equal(nameText(s({ name: null })), '(no name)');
    assert.equal(nameText(s({ name: 12345 })), '12345');
    assert.equal(deletionText(s(DELETED)), 'deleted');
    assert.equal(deletionText(s({})), 'not deleted (on)');
    assert.equal(deletionText(s(OFF)), 'not deleted (off)');
    assert.equal(deletionText(s({ adOptType: 5 })), 'not deleted ((unknown: adOptType 5))');
    // a paused plan is not a deleted one, whatever its delivery text says
    assert.equal(deletionText(s({ ...OFF, adDeliveryName: '已删除' })), 'not deleted (off)');
});

test('the reads before a delete are made a few at a time: ten plans, at most four requests in flight, one request for all ten', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => String(2000000000000000001n + BigInt(i)));
    const state = fresh('ok', Object.fromEntries(ids.map((id) => [id, plan()])));
    let inFlight = 0;
    let peak = 0;
    const inner = platform(state);
    const factory = pageFactory(async (req) => {
        if (req.url.pathname !== DETAIL_PATH) return inner(req);
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 4));
        inFlight -= 1;
        return inner(req);
    });
    const r = await runCommand(['--id', ids.join(',')], planDelete, NAME, factory);
    assert.equal(r.code, 0, r.err);
    assert.ok(peak >= 2 && peak <= 4, `reads overlapped, but never more than four at a time (peak ${peak})`);
    assert.equal(r.json().request.body.objects.length, 10);
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const write = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); return f; };
    const pauseTo = write('pause.json', { targets: [{ id: A, to: 'off' }] });
    const numeric = write('numeric.json', { targets: [{ id: A, to: 1 }] });
    const ok = write('ok.json', { targets: [{ id: A, to: 'deleted' }] });
    const many = write('many.json', { targets: Array.from({ length: 11 }, (_, i) => ({ id: String(3000000000000000001n + BigInt(i)), to: 'deleted' })) });
    const cases = [
        [[], '--id is required'], [['--id', 'abc'], 'not an id'], [['--id', `${A},${A}`], 'the same id twice'],
        [['--id', Array.from({ length: 11 }, (_, i) => String(3000000000000000001n + BigInt(i))).join(',')], 'at most 10'],
        [['--id', `${A},${B}`, '--from', '测试计划A'], '--from names ONE plan'], [['--id', A, '--from', ''], 'cannot be empty'],
        [['--id', A, '--to', 'off'], 'unknown option'], [['--id', 'constructor'], 'not an id'],
        [['--id', A, '--aavid', 'abc'], '--aavid must be digits'], [['--id', A, '--transport', 'http'], '--transport http is not available for this write command'],
        [['--id', A, '--expect-shop-id', 'abc'], 'digits'], [['--id', A, '--bogus'], 'unknown option'],
        [['--id', A, '--out', '/nonexistent-dy-dir/result.json'], '--out /nonexistent-dy-dir/result.json: its directory does not exist'],
        [['--agreement', pauseTo], '"to" must be "deleted" (this command deletes; a pause is qianchuan plan-switch)'], [['--agreement', numeric], '"to" must be "deleted"'],
        [['--agreement', many], 'at most 10'], [['--agreement', '/nonexistent/agreement.json'], 'cannot read --agreement'],
        [['--agreement', ok, '--id', A], 'not both'], [['--agreement', ok, '--from', 'x'], 'not both'],
    ];
    for (const [argv, words] of cases) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.ok(r.err.includes(words) || new RegExp(words).test(r.err), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, [], `nothing was sent (${argv.join(' ')})`);
    }
    const first = await go(['--aavid', 'abc'], fresh(), { expectMade: 0 });
    assert.match(first.err, /--aavid must be digits/);
});

test('a tab that holds no account is a usage error after the transport is made — closed, nothing sent; --aavid supplies one', async () => {
    const r = await go(['--id', A], fresh(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account/);
    assert.deepEqual(r.factory.sent, []);
    const given = await go(['--id', A, '--aavid', AAVID], fresh(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(given.code, 0, given.err);
});

test('DY_TRANSPORT never turns this write into an HTTP write: a real run with DY_TRANSPORT=http goes over the page transport (one made, one closed); --transport http is refused before anything is made', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--execute'], state, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().transport.kind, 'page');
    assert.equal(r.factory.made, 1);
    assert.equal(writes(r).length, 1);
    assert.equal(state.plans[A].adDeliveryType, 4);
    const refused = await go(['--id', A, '--execute', '--transport', 'http'], fresh(), { env: { DY_TRANSPORT: 'http' }, expectMade: 0 });
    assert.equal(refused.code, 2);
    assert.match(refused.err, /--transport http is not available for this write command/);
    assert.deepEqual(refused.factory.sent, []);
});

test('the scope is said where the ids are asked for: the 全域推广 table\'s ids (qianchuan uni-campaigns); 标准推广 plans (qianchuan campaigns) are NOT covered — in the help and in the usage hint; and only 推商品 plans can be deleted', async () => {
    const help = await go(['--help'], fresh(), { expectMade: 0 });
    const flat = help.out.replace(/\s+/g, ' ');
    assert.doesNotMatch(flat, /uni-campaigns \/ campaigns/, 'campaigns lists 标准推广 plans, whose own table requests were not read');
    assert.match(flat, /--id <id>\[,<id>…\] the plans' ids \(digits; at most 10 per run\) — the "id" of a row of qianchuan uni-campaigns/);
    assert.match(flat, /Scope: the requests are the 全域推广 plan table's own\. Plans of the 标准推广 table \(qianchuan campaigns\) are NOT covered/);
    assert.match(flat, /Only 推商品 plans \(marGoal 1\) are deleted here: the page's own code lists 删除 for no other kind \(the plan table's row menu, the plan detail's actions and the batch bar offer it for 推商品 plans only\); a plan of another kind, 推直播间 included, is BLOCKED/);
    const hint = await go([], fresh(), { expectMade: 0 });
    assert.equal(hint.code, 2);
    assert.match(hint.err, /uni-campaigns \(全域推广 plans; 标准推广 plans are not covered\)/);
    assert.doesNotMatch(hint.err, /uni-campaigns \/ campaigns/);
});

test('the header says what ran for real on a 乘方 plan: two plans in one request (section 44) and one plan on its own, twice (sections 49 and 51, 2026-10-10: the plan a 乘方 create had made each time) — and no longer lists one 乘方 plan on its own as not run', () => {
    const head = fs.readFileSync(new URL('../src/commands/qianchuan/plan-delete.mjs', import.meta.url), 'utf8').split('\n').slice(0, 12).join('\n').replace(/\n\/\/ ?/g, ' ');
    assert.match(head, /sections 21, 23, 33, 35, 37, 38, 39, 44, 49 and 51, each on test plans this tool had made itself/);
    assert.match(head, /two 乘方 test plans in one request with the React table's batch body \(section 44\), and one 乘方 test plan on its own, twice \(sections 49 and 51, 2026-10-10: the plan a 乘方 create had made each time, VERIFIED_SUCCESS both times\)\./);
    assert.match(head, /NOT run for real: a plan with spend, 推直播间 plans \(refused by this command\), three to ten 乘方 plans in one request, four to ten 全域 plans in one request, the asynchronous path for more than ten plans, a Vue 乘方 table\./);
    assert.doesNotMatch(head, /one 乘方 plan on its own, three to ten/);
});

test('--help says what the command is: a DELETE that cannot be undone and is not a pause, the platform function, the request and its grade, no restore, what the read-back can and cannot show, the availability levels', async () => {
    const r = await go(['--help'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan plan-delete — DELETE plans; this cannot be undone \(WRITE: a preview unless --execute\)/);
    assert.match(r.out, /POST \/ad\/api\/pmc\/v1\/batch_update_operation/);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /Platform function: the 删除 of a plan row in the 全域推广 plan table \(one plan\) or its batch bar 删除 \(two to ten plans\)\. It DELETES the plan; it is not a pause \(qianchuan plan-switch --to off pauses\) and the page says it cannot be undone/);
    assert.match(flat, /This command has no restore: restorable is false, "restore" is empty and says so/);
    assert.match(flat, /One real deleted test plan returned adDeliveryType 4 on 2026-09-30. If another deleted plan answers an error instead, the plan is ACCEPTED_UNVERIFIED with the platform's words — the absence is never assumed/);
    assert.match(flat, /Availability: registered and previewable; execution path implemented and verified OFFLINE .* Run for real \(authorized runs, each on test objects this tool had made itself and each read back; the section of docs\/VALIDATION\.md that records an item is named after it\): deleting one test plan \(控成本 and 放量: sections 21, 23, 33, 35, 37, 39\), two plans in one request \(section 21\), three in one request \(section 38\), two 乘方 test plans in one request with the React table's batch body \(section 44\), and one 乘方 test plan on its own, twice \(sections 49 and 51: the plan a 乘方 create had made each time\); each read back as deleted, adDeliveryType 4\. Not run for real: a plan with spend, a 推直播间 plan \(refused by this command\), three to ten 乘方 plans in one request, four to ten 全域 plans in one request, the asynchronous path for more than ten plans, a Vue 乘方 table\. See docs\/QIANCHUAN-CRUD\.md\./);
    assert.doesNotMatch(flat, /Other variants remain unverified|An authorized real test on 2026-09-30 independently verified/, 'the 2026-09-30 sentence was overtaken by the runs of sections 21 to 44');
    assert.match(flat, /Request-source evidence: the request is grade B/);
    assert.match(flat, /HTTP writes have never been verified/);
    assert.match(flat, /--transport <t> page \(the only one a write has\)/);
    assert.doesNotMatch(r.out, /--session-file|--session-from|sent by this process with the cookies|with --transport http/);
    assert.match(flat, /the request is grade B \(the plan table's own code: the row delete and the batch bar, for 推商品 plans\)/);
    assert.doesNotMatch(flat, /STAGED|not registered/i);
    assert.doesNotMatch(flat, /Restore: the same command with --to/, 'a delete has no restore paragraph');
});
