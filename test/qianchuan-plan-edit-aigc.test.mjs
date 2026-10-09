import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planEditAigc from '../src/commands/qianchuan/plan-edit-aigc.mjs';
import { aigcBody, aigcText, blockReasons, targetsOf, unsoundReasons } from '../src/commands/qianchuan/plan-edit-aigc.mjs';
import { editStateFrom, parseAigcAnswer } from '../src/commands/qianchuan/plan-edit-common.mjs';
import { attributeOutcome } from '../src/write-plan.mjs';
import {
    A, AAVID, AIGC_PATH, B, DELETED, GFVERSION, OTHER_AAVID, OTHER_SHOP, OTHER_WRITE_PATHS, SHOP, assertSignedPost, editDetailOf, editPlan, fresh, item, makeGo, noSecrets,
    otherWritesOf, pageFactory, raw, runAt, writesOf,
} from './qianchuan-plan-edit-helpers.mjs';

// The write `qianchuan plan-edit-aigc`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page transport and the request
// FIDELITY check — the request the command builds equals, literally, the one derived from the plan list's own action (uni-pmc index~160 @39945: POST
// /ad/api/creation/uni-prom/batch-update-aigc-creative-status with { UpdateAigcCreativeInfos: [{ ID, EnableAigcCreative: true }] }, aavid and gfversion in the
// QUERY only). Every id, name and number here is made up.

const NAME = 'plan-edit-aigc';
const go = makeGo(planEditAigc, NAME);
const off = (over = {}) => editPlan({ enableAigc: false, aigcEditable: true, ...over });
const on = (over = {}) => editPlan({ enableAigc: true, aigcEditable: true, ...over });
const plans = () => ({ [A]: off(), [B]: off({ name: '测试计划B' }) });
const stateOf = (p) => editStateFrom(editDetailOf(A, p), A, 'x', ['aigc']);
const bodyOf = (id) => JSON.stringify({ UpdateAigcCreativeInfos: [{ ID: id, EnableAigcCreative: true }] });

test('aigcBody is the card\'s `aB`: one element, ID and EnableAigcCreative true, in that key order; a plan id is required', () => {
    assert.equal(JSON.stringify(aigcBody({ id: A })), bodyOf(A));
    assert.deepEqual(Object.keys(aigcBody({ id: A })), ['UpdateAigcCreativeInfos']);
    assert.deepEqual(Object.keys(aigcBody({ id: A }).UpdateAigcCreativeInfos[0]), ['ID', 'EnableAigcCreative']);
    for (const bad of [{}, { id: 1 }, { id: '' }, { id: null }]) assert.throws(() => aigcBody(bad), /a plan id is needed/, JSON.stringify(bad));
});

test('editStateFrom reads the AIGC state from autoManageCmd.enableAigcCreative and refuses every other type; the flag aigcCreativeEditOperation.editable is read on its own', () => {
    assert.equal(aigcText(stateOf(off())), 'off');
    assert.equal(aigcText(stateOf(on())), 'on');
    const read = (mutate) => editStateFrom((() => { const d = editDetailOf(A, off()); mutate(d.data.adDetailInfo); return d; })(), A, 'x', ['aigc']);
    for (const bad of ['true', 1, 0, null, undefined, {}]) {
        assert.throws(() => read((i) => { if (bad === undefined) delete i.autoManageCmd.enableAigcCreative; else i.autoManageCmd.enableAigcCreative = bad; }), /SCHEMA_MISMATCH.*enableAigcCreative/, String(bad));
    }
    assert.throws(() => read((i) => { delete i.autoManageCmd; }), /SCHEMA_MISMATCH.*enableAigcCreative/);
    assert.throws(() => read((i) => { i.autoManageCmd = []; }), /SCHEMA_MISMATCH/);
    assert.equal(stateOf(off({ aigcEditable: false, aigcMessage: '暂不支持' })).flags.aigc.allowed, false);
    assert.equal(stateOf(off({ aigcEditable: false, aigcMessage: '暂不支持' })).flags.aigc.because, '暂不支持');
    assert.equal(stateOf(off({ aigcEditable: true })).flags.aigc.allowed, true);
    assert.equal(read((i) => { delete i.operation.aigcCreativeEditOperation; }).flags.aigc.allowed, null, 'a missing flag is unknown, not a lock');
});

test('unsoundReasons / blockReasons: a deleted plan cannot be compared; the platform\'s own flag blocks when it reads exactly false and no other flag does', () => {
    assert.deepEqual(unsoundReasons(stateOf(off())), []);
    assert.match(unsoundReasons(stateOf(off(DELETED))).join(), /reads as deleted \(adDeliveryType 4\)/);
    assert.deepEqual(blockReasons(stateOf(off())), []);
    assert.match(blockReasons(stateOf(off({ aigcEditable: false, aigcMessage: '暂不支持' }))).join(), /the platform says changing the AIGC dynamic creative is not allowed for this plan \(its permission flag reads false: 暂不支持\)/);
    assert.match(blockReasons(stateOf(off({ aigcEditable: false }))).join(), /reads false, no reason given/);
    assert.deepEqual(blockReasons(stateOf(off({ editEditable: false, hoursEditable: false }))), [], 'the other flags say nothing about AIGC');
});

test('parseAigcAnswer attributes the card\'s reading: results[0].flag true is done, flag false with words a failure; anything else an anomaly; the row is the one plan\'s', () => {
    const outcome = (data, expectedIds = [A]) => attributeOutcome(parseAigcAnswer(data, { expectedIds, idKind: 'id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [] }), A);
    assert.equal(outcome({ results: [{ flag: true }] }).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome({ results: [{ flag: true, error: null }] }).outcome, 'ACCEPTED_UNVERIFIED');
    const failed = outcome({ results: [{ flag: false, error: { errorMessage: '暂不支持' } }] });
    assert.deepEqual([failed.outcome, failed.detail], ['FAILED', '暂不支持']);
    assert.equal(outcome({ results: [{ flag: false }] }).outcome, 'FAILED', 'flag false without words: the default text stands in');
    for (const bad of [{ results: [{ flag: 'yes' }] }, { results: [{ flag: true, error: { errorMessage: '矛盾' } }] }, { results: [{ flag: true }, { flag: true }] }, { results: [null] }, { results: {} }, { results: [{}] }, { results: [] }]) {
        assert.equal(outcome(bad).outcome, 'INDETERMINATE', JSON.stringify(bad));
    }
    assert.equal(outcome({}).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome(undefined).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome({ results: [{ flag: true }] }, [A, B]).outcome, 'INDETERMINATE', 'several plans are not the card\'s reading');
});

test('a preview reads the plan and writes nothing: one GET, no write, off → on side by side, the request with its digits masked', async () => {
    const r = await go(['--id', A, '--to', 'on'], fresh('ok', plans()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/creation/v1/ad/ad-detail-plus']);
    assert.deepEqual(writesOf(r), []);
    const res = r.json();
    assert.equal(res.command, 'plan-edit-aigc');
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['off', 'on', 'PREVIEW']);
    assert.equal(res.request.path, AIGC_PATH);
    assert.deepEqual(res.request.query, { aavid: '<digits>', gfversion: GFVERSION });
    assert.deepEqual(res.request.body, { UpdateAigcCreativeInfos: [{ ID: A, EnableAigcCreative: true }] });
    assert.deepEqual(res.requested, [{ id: A, enableAigcCreative: true }]);
    assert.match(res.wayBack, /none through this tool/);
    assert.match(res.wayBack, /qianchuan plan-edit-form-aigc --to off turns it off through the plan edit form's whole-plan request/, 'the way back exists now, in another command');
    assert.doesNotMatch(res.wayBack, /not built here/);
    assert.deepEqual([res.state[0].aigc, res.state[0].aigcEditable, res.state[0].aigcLockedBecause], ['off', true, null]);
    assert.equal(res.evidence.grade, 'B');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('a plan that is already on says so and shows no request', async () => {
    const r = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: on() }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writesOf(r), []);
    assert.equal(r.json().request, undefined);
    assert.equal(r.json().platformWrites, 0);
    const locked = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: on({ aigcEditable: false }) }));
    assert.equal(item(locked).outcome, 'NO_CHANGE_NEEDED', 'a lock only says a write is not made now: already on needs none');
    assert.equal(item(locked).blocked, false, 'not blocked: nothing would be written');
});

test('turn it on for real, with the identity check first: identity, state, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, and NO way back', async () => {
    const state = fresh('ok', plans());
    const r = await go(['--id', A, '--to', 'on', '--from', 'off', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /ad/api/v1/account/user/info', 'GET /ad/api/creation/v1/ad/ad-detail-plus', 'GET /ad/api/creation/v1/ad/ad-detail-plus', `POST ${AIGC_PATH}`, 'GET /ad/api/creation/v1/ad/ad-detail-plus',
    ]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.equal(state.plans[A].enableAigc, true);
    assert.equal(state.plans[B].enableAigc, false, 'the plan that was not a target is untouched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'on');
    assert.match(item(r).detail, /Checked unchanged: name, budget, budgetMode, budgetModeView, smartBidType, ecpRoi2Goal, adOptType/);
    assert.deepEqual(res.restore, [], 'restore is empty on purpose');
    assert.match(res.notes.join(), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    noSecrets(r);
});

test('THE REQUEST FIDELITY: what is sent equals, literally, the request derived from the action card — method, path, content type, query, one element, boolean true, string id', async () => {
    const r = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', plans()));
    assert.equal(r.code, 0, r.err);
    const [w] = writesOf(r);
    assert.equal(writesOf(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, AIGC_PATH);
    assert.equal(AIGC_PATH, '/ad/api/creation/uni-prom/batch-update-aigc-creative-status');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedPost(w);
    assert.equal(w.body, bodyOf(A));
    assert.equal(JSON.parse(w.body).UpdateAigcCreativeInfos[0].EnableAigcCreative, true);
    assert.equal(JSON.parse(w.body).aavid, undefined, 'the account is in the query only');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: A, to: 'on', from: 'off' }] }));
    const agreed = await go(['--agreement', file, '--execute'], fresh('ok', plans()));
    assert.equal(agreed.code, 0, agreed.err);
    assert.equal(writesOf(agreed)[0].body, bodyOf(A));
    const two = path.join(dir, 'two.json');
    fs.writeFileSync(two, JSON.stringify({ targets: [{ id: A, to: 'on' }, { id: B, to: 'on' }] }));
    const refused = await go(['--agreement', two, '--execute'], fresh('ok', plans()), { expectMade: 0 });
    assert.equal(refused.code, 2, 'ONE plan per run');
    const named = await go(['--id', A, '--to', 'on', '--execute', '--aavid', OTHER_AAVID], fresh('ok', plans()));
    assert.deepEqual(writesOf(named)[0].query, { aavid: OTHER_AAVID, gfversion: GFVERSION });
    const preview = await go(['--id', A, '--to', 'on'], fresh('ok', plans()));
    assert.deepEqual(preview.json().request.body, JSON.parse(w.body));
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once and still goes out', async () => {
    const state = fresh('ok', plans(), { shop: OTHER_SHOP });
    const r = await go(['--id', A, '--to', 'on', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.plans[A].enableAigc, false);
    const plain = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', plans()));
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
});

test('the approved current state: a plan that no longer reads it is STATE_CONFLICT and nothing is sent; a re-read that moves before the write also stops it', async () => {
    const drift = await go(['--id', A, '--to', 'on', '--from', 'on', '--execute'], fresh('ok', plans()));
    assert.equal(drift.code, 1);
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.match(item(drift).detail, /approved baseline was on, but this target currently reads off/);
    assert.deepEqual(writesOf(drift), []);
    const state = fresh('ok', plans());
    let reads = 0;
    state.readBroken = (id) => { reads += 1; return editDetailOf(id, off({ enableAigc: reads >= 2 })); };
    const moved = await go(['--id', A, '--to', 'on', '--from', 'off', '--execute'], state);
    assert.equal(moved.code, 1);
    assert.match(item(moved).detail, /state changed after approval \(approved off, now on\)/);
    assert.deepEqual(writesOf(moved), []);
});

test('the platform\'s own flag and a deleted plan: FAILED with nothing sent, in a run and in a preview', async () => {
    const locked = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: off({ aigcEditable: false, aigcMessage: '暂不支持AIGC' }) }));
    assert.equal(item(locked).outcome, 'FAILED');
    assert.equal(item(locked).notSent, true);
    assert.match(item(locked).detail, /permission flag reads false: 暂不支持AIGC/);
    assert.deepEqual(writesOf(locked), []);
    assert.equal(locked.code, 1);
    assert.equal(locked.json().state[0].aigcEditable, false);
    assert.equal(locked.json().state[0].aigcLockedBecause, '暂不支持AIGC');
    const preview = await go(['--id', A, '--to', 'on'], fresh('ok', { [A]: off({ aigcEditable: false }) }));
    assert.equal(item(preview).blocked, true);
    assert.equal(preview.json().request, undefined);
    const gone = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: on({ ...DELETED }) }));
    assert.equal(item(gone).outcome, 'FAILED', 'a deleted plan reading "on" cannot be compared: never NO_CHANGE_NEEDED');
    assert.match(item(gone).detail, /reads as deleted/);
});

test('F1: the page sends the plan\'s OWN id only for a 控成本 plan (for any other plan its card sends the brother plan\'s id, which the detail does not carry): a 放量 plan, a plan of a kind the cards are not for, or a bid type nobody knows is FAILED with nothing sent — in a run and in a preview', async () => {
    assert.deepEqual(blockReasons(stateOf(off())), []);
    assert.deepEqual(blockReasons(stateOf(off({ marGoal: 2 }))), [], 'a 推直播间 控成本 plan: the live banner sends the picked plan\'s own id');
    for (const [label, over] of [['推商品 放量', { smartBidType: 7 }], ['推直播间 放量', { marGoal: 2, smartBidType: 7 }], ['a bid type nobody knows', { smartBidType: 3 }]]) {
        assert.match(blockReasons(stateOf(off(over))).join(), /own id only for a 控成本 plan \(smartBidType 0\).*AvailableBrotherAdID/s, label);
        const r = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: off(over) }));
        assert.equal(item(r).outcome, 'FAILED', label);
        assert.equal(item(r).notSent, true, label);
        assert.match(item(r).detail, new RegExp(`smartBidType ${over.smartBidType} here`), label);
        assert.match(item(r).detail, /own id only for a 控成本 plan/, label);
        assert.match(item(r).detail, /brother plan/, label);
        assert.deepEqual(writesOf(r), [], `${label}: nothing is sent, in particular not the plan's own id`);
        assert.equal(r.state.plans[A].enableAigc, false, label);
        assert.equal(r.code, 1, label);
        const p = await go(['--id', A, '--to', 'on'], fresh('ok', { [A]: off(over) }));
        assert.equal(item(p).blocked, true, label);
        assert.equal(p.json().request, undefined, label);
    }
    // the kinds the page has a card for: 推商品 and 推直播间, 控成本 — written with the plan's own id, which is what the page's `L` hands over
    for (const marGoal of [1, 2]) {
        const r = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: off({ marGoal }) }));
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', `marGoal ${marGoal}`);
        assert.equal(writesOf(r)[0].body, bodyOf(A), `marGoal ${marGoal}`);
    }
    // a kind the cards are not for (3, brand exposure, or anything else)
    assert.match(blockReasons(stateOf(off({ marGoal: 3 }))).join(), /推商品 \(marGoal 1\) and 推直播间 \(marGoal 2\).*marGoal 3 here/s);
    const other = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: off({ marGoal: 3 }) }));
    assert.equal(item(other).outcome, 'FAILED');
    assert.deepEqual(writesOf(other), []);
    // a plan that already reads "on" needs no write, so nothing is blocked (and nothing is sent)
    const already = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: on({ smartBidType: 7 }) }));
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(already).blocked, false);
    assert.deepEqual(writesOf(already), []);
    // a deleted 放量 plan is still "cannot be compared", first
    const gone = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: on({ smartBidType: 7, ...DELETED }) }));
    assert.equal(item(gone).outcome, 'FAILED');
    assert.match(item(gone).detail, /reads as deleted/);
});

test('EV-3: the result says where the page builds this request from (two banners, not a row action), that the tab cannot be read from the detail, and — when the flag is absent — that the page reads the permission flag only in the plan drawer\'s info-bar switch, not in the banner cards the request is copied from; a flag that reads true adds nothing', async () => {
    const r = await go(['--id', A, '--to', 'on'], fresh('ok', plans()));
    const notes = r.json().notes.join('\n');
    assert.match(notes, /from two places only.*推直播间 banner.*推商品 全店托管 banner/s);
    assert.match(notes, /the plan drawer calls it from two more: its info-bar switch and its 素材-tab tip/, 'the wrapper has four call sites: the note says the drawer has the other two');
    assert.match(notes, /商品自选/);
    assert.match(notes, /neither the detail nor the list row says which tab a plan is in/);
    assert.doesNotMatch(notes, /is absent from the detail/, 'the flag is there: no note about it');
    assert.match(r.err, /from two places only/, 'the note is printed too');
    const hidden = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: off({ aigcFlagHidden: true }) }));
    assert.equal(hidden.code, 0, hidden.err);
    assert.equal(writesOf(hidden).length, 1, 'an absent flag is unknown, not a lock: the write goes out, as it always did');
    assert.equal(hidden.json().state[0].aigcEditable, null);
    assert.match(hidden.json().notes.join('\n'), new RegExp(`aigcCreativeEditOperation.editable is absent from the detail of plan ${A}.*the page reads this flag only in the plan drawer's info-bar switch, not in the banner cards this request is copied from.*cannot be undone`, 's'));
    assert.doesNotMatch(hidden.json().notes.join('\n'), /never reads this flag|no reference to it in its front-end code/, 'the drawer reads the flag: the old sentence was false');
    // nothing described (a blocked plan, a plan already on): no note about a request that is not made
    const blocked = await go(['--id', A, '--to', 'on'], fresh('ok', { [A]: off({ aigcEditable: false }) }));
    assert.equal(blocked.json().notes, undefined);
    const already = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: on({ aigcFlagHidden: true }) }));
    assert.equal(already.json().notes, undefined);
});

test('F5(a): a result row that names ANOTHER plan is not attributed to the one plan (an anomaly: nothing is acknowledged); a row that names the plan is; a row with no id is the card\'s reading', async () => {
    const outcome = (data) => attributeOutcome(parseAigcAnswer(data, { expectedIds: [A], idKind: 'id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [] }), A);
    const stranger = '1000000000000000099';
    assert.equal(outcome({ results: [{ flag: true, ID: stranger }] }).outcome, 'INDETERMINATE');
    assert.equal(outcome({ results: [{ flag: true, objId: stranger }] }).outcome, 'INDETERMINATE');
    assert.equal(outcome({ results: [{ flag: true, object: { objectId: stranger } }] }).outcome, 'INDETERMINATE');
    assert.equal(outcome({ results: [{ flag: false, ID: stranger, error: { errorMessage: '不允许' } }] }).outcome, 'INDETERMINATE', 'a stranger\'s failure does not fail the plan');
    assert.equal(outcome({ results: [{ flag: true, ID: A }] }).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome({ results: [{ flag: true, objId: A }] }).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome({ results: [{ flag: true, object: { objectId: A } }] }).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome({ results: [{ flag: false, ID: A, error: { errorMessage: '不允许' } }] }).outcome, 'FAILED');
    assert.equal(outcome({ results: [{ flag: true }] }).outcome, 'ACCEPTED_UNVERIFIED', 'no id: the card\'s reading — the row is the one plan\'s');
    const r = await go(['--id', A, '--to', 'on', '--execute'], fresh('stranger', plans()));
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', 'the read-back shows it on, the answer was not clean');
    assert.match(r.json().anomalies.join('; '), /which was not a target of this write/);
    assert.notEqual(r.json().overall, 'VERIFIED');
    assert.equal(r.code, 1);
    assert.equal(writesOf(r).length, 1, 'never re-sent');
    const named = await go(['--id', A, '--to', 'on', '--execute'], fresh('named', plans()));
    assert.equal(named.code, 0, named.err);
    assert.equal(item(named).outcome, 'VERIFIED_SUCCESS');
    assert.equal(named.json().anomalies, undefined);
});

test('the platform refuses, fails the plan with its words, or answers something the page never reads: each is the outcome the evidence earns, ONE write, never re-sent', async () => {
    const refuse = await go(['--id', A, '--to', 'on', '--execute'], fresh('refuse', plans()));
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.match(item(refuse).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(refuse).detail, /A later read confirms the value did not change/);
    noSecrets(refuse);
    const failed = await go(['--id', A, '--to', 'on', '--execute'], fresh('failed', plans()));
    assert.equal(item(failed).outcome, 'FAILED');
    assert.match(item(failed).detail, /^该计划暂不支持AIGC动态创意/);
    assert.equal(failed.state.plans[A].enableAigc, false);
    for (const [mode, words] of [['badstatus', /flag is neither true nor false/], ['status2error', /flag true and also carries an error/], ['extrarows', /answer lists 2 results/], ['notlist', /results is present but is not a list/], ['nullrow', /not an object/]]) {
        const r = await go(['--id', A, '--to', 'on', '--execute'], fresh(mode, plans()));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(r.json().anomalies.join('; '), words, mode);
        assert.equal(r.code, 1, mode);
        assert.equal(writesOf(r).length, 1, `${mode}: never re-sent`);
    }
    const none = await go(['--id', A, '--to', 'on', '--execute'], fresh('noresults', plans()));
    assert.equal(item(none).outcome, 'VERIFIED_SUCCESS');
    const ignored = await go(['--id', A, '--to', 'on', '--execute'], fresh('ignored', plans()));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    const side = await go(['--id', A, '--to', 'on', '--execute'], fresh('sideeffect', plans()));
    assert.equal(item(side).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side).detail, /budget: 9900000 -> 1234500/);
    // whatever the answer, a write that may have changed the plan has NO restore entry: this command has no way to turn it off
    for (const r of [failed, refuse, none, side, ignored]) assert.deepEqual(r.json().restore, []);
});

test('a lost answer, an empty 200, a wall and a login answer: OBSERVED_DESIRED_STATE / INDETERMINATE with exit 76 / exit 77; a wall or login in the plan read stops the run with nothing sent', async () => {
    const lost = await go(['--id', A, '--to', 'on', '--execute'], fresh('lost', plans()));
    assert.equal(lost.state.plans[A].enableAigc, true);
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(writesOf(lost).length, 1);
    const empty = await go(['--id', A, '--to', 'on', '--execute'], fresh('empty', plans()));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const wall = await go(['--id', A, '--to', 'on', '--execute'], fresh('wall', plans()));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), `POST ${AIGC_PATH}`);
    const login = await go(['--id', A, '--to', 'on', '--execute'], fresh('login', plans()));
    assert.equal(login.code, 77);
    const readWall = fresh('ok', plans());
    readWall.readBroken = () => raw({ sent: true, status: 429, text: '{}', headerNames: [] });
    const stopped = await go(['--id', A, '--to', 'on', '--execute'], readWall);
    assert.equal(stopped.code, 76);
    assert.deepEqual(writesOf(stopped), []);
});

test('usage errors come before anything is opened or sent: "off" is refused for --to (the page only turns it on), ids, agreement and account are checked before a transport exists', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, JSON.stringify({ targets: [{ id: A, to: 'off' }] }));
    for (const argv of [
        [], ['--to', 'on'], ['--id', A], ['--id', A, '--to', 'off'], ['--id', A, '--to', 'ON'], ['--id', A, '--to', 'true'], ['--id', A, '--to', ''], ['--id', 'abc', '--to', 'on'],
        ['--id', `${A},${B}`, '--to', 'on'], ['--id', A, '--to', 'on', '--from', 'maybe'], ['--id', A, '--to', 'on', '--from', ''], ['--agreement', '/nonexistent.json'], ['--agreement', bad],
        ['--id', A, '--to', 'on', '--agreement', bad], ['--id', A, '--to', 'on', '--aavid', 'abc'], ['--id', A, '--to', 'on', '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'],
        ['--id', A, '--to', 'on', '--transport', 'http'],
    ]) {
        const r = await go(argv, fresh('ok', plans()), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.factory.sent, [], `${argv.join(' ')}: nothing was sent`);
    }
    assert.match((await go(['--id', A, '--to', 'off'], fresh('ok', plans()), { expectMade: 0 })).err, /must be "on": the page turns AIGC动态创意 ON only; turn it off with qianchuan plan-edit-form-aigc --to off/);
});

test('DY_TRANSPORT never turns this write into an HTTP write; the command reaches no write path but its own', async () => {
    const r = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', plans()), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.transports[0].kind, 'page');
    assert.deepEqual(otherWritesOf(r), []);
    assert.deepEqual(r.factory.sent.filter((s) => s.method === 'POST' && s.path !== AIGC_PATH), []);
    for (const p of OTHER_WRITE_PATHS) assert.equal(r.seen.some((s) => s.endsWith(p)), false, p);
    const refused = await go(['--id', A, '--to', 'on', '--execute', '--transport', 'http'], fresh('ok', plans()), { env: { DY_TRANSPORT: 'http' }, expectMade: 0 });
    assert.equal(refused.code, 2);
    assert.match(refused.err, /--transport http is not available for this write command/);
});

test('help: the first line names what it changes, the page function and the grade are stated, "no way back" is said, the transport paragraph is the write one', async () => {
    const r = await runAt(['--help'], planEditAigc, NAME, pageFactory(() => ({})));
    assert.equal(r.code, 0);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(r.out.split('\n')[0], /^dy qianchuan plan-edit-aigc — turn ON the AIGC dynamic creative of ONE plan \(WRITE: a preview unless --execute\)$/);
    assert.match(flat, /POST \/ad\/api\/creation\/uni-prom\/batch-update-aigc-creative-status \{ UpdateAigcCreativeInfos: \[\{ ID, EnableAigcCreative: true \}\] \}/);
    assert.match(flat, /No way back: this command cannot turn AIGC dynamic creative off \(qianchuan plan-edit-form-aigc --to off does, through the plan edit form's whole-plan request, for a 推商品 控成本 智能优选 plan on an account whose A\/B parameter shows the switch\)/);
    assert.doesNotMatch(flat, /this tool does not build/);
    assert.match(flat, /grade B \(the plan table's banner card code; no native request capture\)/);
    // F4: the help promises what the request is, not what the platform does with the plan's creatives
    assert.doesNotMatch(flat, /and nothing else/);
    assert.match(flat, /sends only this request: what the platform does to the plan's creatives once AIGC is on is not known and is not read back/);
    // EV-3(a), F1: where the page builds the request from, and which id it sends
    assert.match(flat, /a suggestion card \("建议N"\) of the 推直播间 banner and of the 推商品 全店托管 banner/);
    assert.match(flat, /It is not a row action of the table/);
    assert.match(flat, /sends ID = the plan's own id only for a 控成本 plan; for a plan whose smartBidType is not 控成本 the card sends the id of the brother plan \(AvailableBrotherAdID\)/);
    // EV-2-like scope and EV-3(b): the tab is not readable, the flag is not the page's
    assert.match(flat, /NOT CHECKED: the table calls this request from those two banners only \(the plan drawer calls it from two more places: see above\); for a plan of the 推商品 商品自选 tab the table has no such action \(that setting is in the plan's edit form; the drawer's 素材-tab tip is the page's other entry\)/);
    assert.match(flat, /the page reads operation\.aigcCreativeEditOperation only in the plan drawer's info-bar switch \(for a 全店托管 控成本 plan\), not in the banner cards this request is copied from \(this tool treats false as a lock out of caution\)/);
    assert.doesNotMatch(flat, /the page never reads operation\.aigcCreativeEditOperation|it has no request to turn it off|the page has no request of its own to turn it off/, 'the page does read the flag (the drawer) and does have turn-OFF requests (the drawer\'s info-bar switch, the edit form)');
    assert.match(flat, /--to on the only value: the banner cards this request is copied from offer ON only \(the page's own turn-OFF requests are not sent by this command: see "No way back"\)/);
    assert.match(flat, /--transport <t> page \(the only one a write has\)/);
    assert.doesNotMatch(r.out, /--session-file|--session-from|sent by this process with the cookies|with --transport http/);
    assert.doesNotMatch(flat, /Restore: the same command/);
});

test('targetsOf on its own: the flags, the agreement, and every refusal', () => {
    assert.deepEqual(targetsOf({ id: A, to: 'on', from: 'off' }), [{ id: A, to: 'on', from: 'off' }]);
    assert.deepEqual(targetsOf({ id: A, to: 'on' }), [{ id: A, to: 'on', from: null }]);
    assert.throws(() => targetsOf({ id: A, to: 'on', agreement: '/x.json' }), /give --agreement or --id\/--to\/--from, not both/);
    assert.throws(() => targetsOf({ to: 'on' }), /--id is required/);
    assert.throws(() => targetsOf({ id: A }), /--to is required/);
    assert.throws(() => targetsOf({ id: A, to: 'off' }), /must be "on"/);
    assert.throws(() => targetsOf({ id: A, to: 'on', from: 'constructor' }), /must be "on" or "off"/);
    assert.throws(() => targetsOf({ id: A, to: '__proto__' }), /must be "on"/);
});
