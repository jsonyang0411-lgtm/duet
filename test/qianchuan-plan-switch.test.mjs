import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planSwitch from '../src/commands/qianchuan/plan-switch.mjs';
import { main } from '../src/cli.mjs';
import { preCheckVerdict } from '../src/commands/qianchuan/plan-switch.mjs';
import {
    A, AAVID, B, C, assertSignedPost, DETAIL_PATH, GFVERSION, OFF, ON, OP_PATH, OTHER_AAVID, OTHER_SHOP, PRECHECK_PATH, SHOP, DELETED, detailOf, fresh, item, makeGo, noSecrets, pageFactory,
    plan, platform, raw, runCommand, writesOf,
} from './qianchuan-plan-helpers.mjs';

// The write `qianchuan plan-switch`: the whole matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page
// transport, and the request FIDELITY check — the request the command builds equals, literally, the one derived from the plan
// table's own code (uni-pmc index~162 @75238 the row switch: { objects: [{ objectID, type: 1 }], optType }; index~141 @62632 the batch
// bar: { objects: [{ type: 1, objectID }, …], optType, isBatch: true }; POST /ad/api/pmc/v1/batch_update_operation with aavid and
// gfversion in the QUERY only). The platform's answers use only what that code reads (status_code and data.results[{ flag,
// object: { objectId }, error: { errorMessage } }]); every id, name and number here is made up.

const NAME = 'plan-switch';
const go = makeGo(planSwitch, NAME);
const writes = writesOf;

test('the fixture tells its fields apart: every text / number field the command reads has its own value, in both states', () => {
    for (const s of [ON, OFF]) {
        const p = plan(s);
        const values = ['name', 'budget', 'smartBidType', 'ecpRoi2Goal', 'adDeliveryType', 'adDeliveryName', 'modifyTime', 'marGoal'].map((f) => String(p[f]));
        assert.equal(new Set(values).size, values.length, values.join(' | '));
    }
    // the two plans of the default platform differ from each other in what a swapped read would show
    const a = plan();
    const b = plan({ name: '测试计划B', budget: '5500000' });
    assert.notEqual(a.name, b.name);
    assert.notEqual(a.budget, b.budget);
});

test('a preview of ONE plan reads it and writes nothing: one GET, no write, no pre-check, exit 0, the current and requested switch side by side, and the ROW switch\'s request', async () => {
    const r = await go(['--id', A, '--to', 'off'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${DETAIL_PATH}`]);
    assert.deepEqual(writes(r), []);
    assert.deepEqual(r.state.bodies, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['on', 'off', 'PREVIEW']);
    assert.equal(res.command, 'plan-switch');
    assert.equal(res.to, 'off');
    assert.equal(res.optType, 2);
    assert.match(res.note, /nothing was written; add --execute/);
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.deepEqual(res.state.map((s) => [s.id, s.switch, s.adOptType, s.marGoal, s.name, s.delivery, s.deleted, s.switchEditable, s.switchLockedBecause]), [
        [A, 'on', 0, 1, '测试计划A', '投放中', false, true, null],
    ]);
    assert.deepEqual(res.request, {
        method: 'POST', path: OP_PATH, query: { aavid: '<digits>', gfversion: GFVERSION },
        body: { objects: [{ objectID: A, type: 1 }], optType: 2 },
    }, 'the preview shows the account masked, the plan id as it is, and NO aavid in the body (the plan table writes it into the query only)');
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.equal(res.platformEffects.length, 2, 'a pause: what it leaves undone, and what it ends for a 全店托管 plan');
    assert.match(res.platformEffects[1], /全店托管/);
    const start = await go(['--id', A, '--to', 'on'], fresh('ok', { [A]: plan(OFF) }));
    assert.equal(start.json().platformEffects.length, 1, 'a start: what it does to other plans');
    assert.match(start.json().platformEffects[0], /Starting a 全域 plan can make the platform pause conflicting standard plans/);
    noSecrets(r);
});

test('a preview of SEVERAL plans shows the BATCH BAR\'s request: type before objectID, and isBatch true', async () => {
    const r = await go(['--id', `${A},${B}`, '--to', 'off'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([...r.seen].sort(), [`GET ${DETAIL_PATH}`, `GET ${DETAIL_PATH}`]);
    assert.deepEqual([item(r, B).currentValue, item(r, B).desiredValue, item(r, B).outcome], ['on', 'off', 'PREVIEW']);
    assert.deepEqual(r.json().request, {
        method: 'POST', path: OP_PATH, query: { aavid: '<digits>', gfversion: GFVERSION },
        body: { objects: [{ type: 1, objectID: A }, { type: 1, objectID: B }], optType: 2, isBatch: true },
    });
    assert.deepEqual(Object.keys(r.json().request.body.objects[0]), ['type', 'objectID'], 'the batch bar\'s key order');
});

test('a preview of a plan that is already at the requested switch says so and shows no request (nothing would be sent)', async () => {
    const r = await go(['--id', A, '--to', 'on'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(r.json().request, undefined);
    assert.equal(r.json().evidence, null, 'nothing would be sent, so there is no request to grade');
    const real = await go(['--id', A, '--to', 'on', '--execute'], fresh());
    assert.equal(real.code, 0, real.err);
    assert.equal(item(real).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writes(real), [], 'nothing sent for a plan that is already on');
    assert.deepEqual(real.state.checks, [], 'and nothing asked of the platform\'s pre-check');
    assert.equal(real.json().platformWrites, 0);
});

test('pause a plan for real, with the identity check first: identity, state, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, and the way back', async () => {
    const r = await go(['--id', A, '--to', 'off', '--from', 'on', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /ad/api/v1/account/user/info', `GET ${DETAIL_PATH}`, `GET ${DETAIL_PATH}`, `POST ${OP_PATH}`, `GET ${DETAIL_PATH}`,
    ]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.equal(r.state.plans[A].adOptType, 1);
    assert.equal(r.state.plans[B].adOptType, 0, 'the plan that was not a target is untouched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'off');
    assert.match(item(r).detail, /Checked unchanged: name, budget, budgetMode, smartBidType, ecpRoi2Goal/);
    assert.match(item(r).detail, /Expected change also observed: adDeliveryType: 45 -> 5; adDeliveryName: 投放中 -> 已暂停; modifyTime: 1789500000 -> 1789500999/);
    assert.deepEqual(res.restore, [{ targetId: A, to: 'on', from: 'off' }], 'the way back: switch on, with off as the approved current value');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.match(res.note, /request: what was sent/);
    assert.equal(r.err.includes('小店随心推'), false, 'a pause prints no start warning on stderr');
    noSecrets(r);
});

test('start a 推商品 plan for real: the platform\'s pre-check is asked FIRST (a question, ledger label "request"), then ONE write, then the read-back', async () => {
    const state = fresh('ok', { [A]: plan(OFF), [B]: plan() });
    const r = await go(['--id', A, '--to', 'on', '--from', 'off', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /ad/api/v1/account/user/info', `GET ${DETAIL_PATH}`, `GET ${DETAIL_PATH}`, `POST ${PRECHECK_PATH}`, `POST ${OP_PATH}`, `GET ${DETAIL_PATH}`,
    ]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'request', 'write', 'request']);
    assert.equal(r.json().platformWrites, 1, 'the pre-check is not counted as a write');
    assert.equal(state.plans[A].adOptType, 0);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().preChecks, [{ id: A, availableType: 1, pass: true }]);
    assert.match(r.err, /Starting a 全域 plan can make the platform pause conflicting standard plans/, 'a real start says once what the page warns of');
    // the pre-check request, literally: the page's { adId, optType: Enable of the pre-check's own enum = 2 }, the account in the query only
    const check = r.factory.sent.find((s) => s.path === PRECHECK_PATH);
    assert.equal(check.method, 'POST');
    assert.equal(check.body, JSON.stringify({ adId: A, optType: 2 }));
    assert.deepEqual(check.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedPost(check);
    // and the write is the operation's own Enable = 1, not the pre-check's 2
    assert.equal(writes(r)[0].body, JSON.stringify({ objects: [{ objectID: A, type: 1 }], optType: 1 }));
});

test('THE REQUEST FIDELITY: what is sent equals, literally, the request derived from the page code — method, path, content type, query, body keys in order and encodings', async () => {
    // several plans: the batch bar
    const r = await go(['--id', `${A},${B}`, '--to', 'off', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = writes(r);
    assert.equal(writes(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, OP_PATH);
    assert.equal(OP_PATH, '/ad/api/pmc/v1/batch_update_operation', 'bL "/ad/api/pmc/v1" + "/batch_update_operation" (the plan table\'s, not the cleanup page\'s)');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION }, 'the request layer writes params.aavid and params.gfversion, nothing else');
    assertSignedPost(w);
    assert.equal(w.body, JSON.stringify({ objects: [{ type: 1, objectID: A }, { type: 1, objectID: B }], optType: 2, isBatch: true }));
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['objects', 'optType', 'isBatch']);
    assert.equal(JSON.parse(w.body).aavid, undefined, 'the account is in the query only, not in the body');
    assert.equal(JSON.parse(w.body).objects.every((o) => typeof o.objectID === 'string' && o.type === 1), true, 'ids travel as strings, type is the page\'s Ad = 1');
    // ONE plan: the row switch
    const one = await go(['--id', A, '--to', 'off', '--execute'], fresh());
    assert.equal(writes(one)[0].body, JSON.stringify({ objects: [{ objectID: A, type: 1 }], optType: 2 }));
    assert.deepEqual(Object.keys(JSON.parse(writes(one)[0].body)), ['objects', 'optType']);
    // starting is the same request with optType Enable = 1
    const on = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: plan(OFF), [B]: plan() }));
    assert.equal(on.code, 0, on.err);
    assert.equal(writes(on)[0].body, JSON.stringify({ objects: [{ objectID: A, type: 1 }], optType: 1 }));
    assert.equal(item(on).outcome, 'VERIFIED_SUCCESS');
    // the account is the one the command was told (--aavid), in the query
    const named = await go(['--id', A, '--to', 'off', '--execute', '--aavid', OTHER_AAVID], fresh());
    assert.deepEqual(writes(named)[0].query, { aavid: OTHER_AAVID, gfversion: GFVERSION });
    assert.equal(writes(named)[0].body.includes(OTHER_AAVID), false);
    // what a preview describes is what a run builds
    const preview = await go(['--id', `${A},${B}`, '--to', 'off'], fresh());
    assert.deepEqual(preview.json().request.body, JSON.parse(w.body));
    // a run that ends with one accepted plan (the other was already off) sends the ROW shape
    const mixed = await go(['--id', `${A},${B}`, '--to', 'off', '--execute'], fresh('ok', { [A]: plan(), [B]: plan(OFF) }));
    assert.equal(writes(mixed)[0].body, JSON.stringify({ objects: [{ objectID: A, type: 1 }], optType: 2 }));
});

test('the account of the write is the one the identity check asked about: --aavid changes both', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', 'off', '--execute', '--aavid', OTHER_AAVID, '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.sent[0].query.aavid, OTHER_AAVID, 'the identity request asked about the account the write acts as');
    assert.equal(writes(r)[0].query.aavid, OTHER_AAVID);
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the pre-check, not the write', async () => {
    const state = fresh('ok', undefined, { shop: OTHER_SHOP });
    const r = await go(['--id', A, '--to', 'off', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.plans[A].adOptType, 0);
    assert.deepEqual(state.bodies, []);
});

test('without --expect-* a real write says so once, and still goes out (the tool adds no gate)', async () => {
    const r = await go(['--id', A, '--to', 'off', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
    assert.equal(r.json().platformWrites, 1);
});

test('the approved current switch no longer holds: STATE_CONFLICT, and the write is not sent; a preview shows the same conflict and exits 0', async () => {
    const state = fresh('ok', { [A]: plan(OFF), [B]: plan() });
    const r = await go(['--id', A, '--to', 'on', '--from', 'on', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /approved baseline was on, but this target currently reads off/);
    assert.deepEqual(writes(r), []);
    assert.deepEqual(state.checks, [], 'the pre-check is asked only for a plan that survives the checks before it');
    assert.equal(r.json().overall, 'REFUSED');
    const preview = await go(['--id', A, '--to', 'on', '--from', 'on'], state);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(preview.json().request, undefined, 'nothing would be sent');
});

test('the switch moves between the read and the write (the compare-and-set re-read): STATE_CONFLICT, nothing sent', async () => {
    const state = fresh();
    let reads = 0;
    state.readBroken = (id) => {
        reads += 1;
        // the pre-read sees the plan on; by the re-read immediately before the write it has been switched off elsewhere
        return detailOf(id, plan(reads >= 2 ? OFF : ON));
    };
    const r = await go(['--id', A, '--to', 'off', '--from', 'on', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved on, now off\)/);
    assert.deepEqual(writes(r), []);
});

test('the platform refuses the whole batch: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const state = fresh('refuse');
    const r = await go(['--id', A, '--to', 'off', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(writes(r).length, 1, 'never retried');
    assert.deepEqual(r.json().restore, []);
    assert.equal(r.json().platformWrites, 1);
    noSecrets(r);
});

test('the platform fails ONE object by name and applies the other: that one is FAILED with its words, the other VERIFIED — PARTIAL, exit 1, ONE write', async () => {
    const state = fresh('partial');
    const r = await go(['--id', `${A},${B}`, '--to', 'off', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(state.plans[A].adOptType, 0, 'the fake platform did not apply the one it failed');
    assert.equal(state.plans[B].adOptType, 1);
    assert.equal(item(r, A).outcome, 'FAILED');
    assert.match(item(r, A).detail, /^计划状态不允许操作/);
    assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(writes(r).length, 1);
    assert.deepEqual(r.json().restore, [{ targetId: B, to: 'on', from: 'off' }], 'only the target that may have changed keeps its way back');
});

test('a failure that names no object while both plans read back as requested: nobody is a success — UNCERTAIN, exit 1, the platform\'s words in a note', async () => {
    const state = fresh('unnamed');
    const r = await go(['--id', `${A},${B}`, '--to', 'off', '--execute'], state);
    assert.equal(r.code, 1);
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.match(item(r).detail, /did not attribute to any target/);
    assert.match(r.err, /系统繁忙/);
    assert.match(r.err, /OUTCOME_UNKNOWN/);
});

test('the answer is lost after the platform applied the write: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never a success, never re-sent', async () => {
    const state = fresh('lost');
    const r = await go(['--id', A, '--to', 'off', '--execute'], state);
    assert.equal(state.plans[A].adOptType, 1, 'the fake platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(writes(r).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: A, to: 'on', from: 'off' }]);
});

test('an empty 200 is not an answer: INDETERMINATE, and what the read-back shows decides nothing more than "observed"', async () => {
    const applied = await go(['--id', A, '--to', 'off', '--execute'], fresh('empty'));
    assert.equal(item(applied).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(applied).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(applied.code, 1);
    assert.equal(writes(applied).length, 1);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows the old switch), exit 1', async () => {
    const r = await go(['--id', A, '--to', 'off', '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
});

test('an answer with no results list acknowledges nobody: the read-back is what makes it VERIFIED_SUCCESS; a stranger in the list makes it INDETERMINATE → OBSERVED', async () => {
    const clean = await go(['--id', A, '--to', 'off', '--execute'], fresh('noresults'));
    assert.equal(clean.code, 0, clean.err);
    assert.equal(item(clean).outcome, 'VERIFIED_SUCCESS');
    // an empty results list acknowledges nobody either; a JSON number the platform names an object with (a safe one) is the same id as its text
    const emptyList = await go(['--id', A, '--to', 'off', '--execute'], fresh('emptyresults'));
    assert.equal(emptyList.code, 0, emptyList.err);
    assert.equal(item(emptyList).outcome, 'VERIFIED_SUCCESS');
    const SAFE = '2000000000000001';
    const numeric = await go(['--id', SAFE, '--to', 'off', '--execute'], fresh('numericid', { [SAFE]: plan() }));
    assert.equal(numeric.code, 0, numeric.err);
    assert.equal(item(numeric, SAFE).outcome, 'VERIFIED_SUCCESS');
    const stranger = await go(['--id', A, '--to', 'off', '--execute'], fresh('stranger'));
    assert.equal(stranger.code, 1);
    assert.equal(item(stranger).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(stranger.json().anomalies.join('; '), /which was not a target of this write/);
    // an id the platform sent as a number above 2^53 cannot be told apart from its neighbours: the answer is unreadable, every target INDETERMINATE
    const big = await go(['--id', A, '--to', 'off', '--execute'], fresh('bignum'));
    assert.equal(big.code, 1);
    assert.match(item(big).detail, /could not be read|too large to be read exactly/);
    assert.notEqual(item(big).outcome, 'VERIFIED_SUCCESS');
    assert.equal(writes(big).length, 1);
});

test('a results list the page\'s own reader could not use — not a list, a null row, a flag that is not true/false, flag true with an error — makes the answer untrustworthy: nobody is a success, the read-back only observes', async () => {
    for (const [mode, words] of [
        ['notlist', /the answer's results is present but is not a list/],
        ['nullrow', /the answer's results contain a row that is not an object/],
        ['flagtext', /a result row whose flag is neither true nor false/],
        ['flagerror', /a result row says flag true and also carries an error/],
        ['asynctext', /isAsync is present but is not true or false/],
    ]) {
        const r = await go(['--id', A, '--to', 'off', '--execute'], fresh(mode));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(r.json().anomalies.join('; '), words, mode);
        assert.match(item(r).detail, /structurally inconsistent/, mode);
        assert.equal(writes(r).length, 1, mode);
        assert.notEqual(r.json().overall, 'VERIFIED', mode);
    }
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76, and the run says the write was sent', async () => {
    const r = await go(['--id', A, '--to', 'off', '--execute'], fresh('wall'));
    assert.equal(r.code, 76);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, true);
    assert.match(r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(r.seen.at(-1), `POST ${OP_PATH}`, 'nothing was read after the wall');
});

test('the platform says in words that the login is gone: exit 77, INDETERMINATE (the write was sent), nothing read afterwards', async () => {
    const r = await go(['--id', A, '--to', 'off', '--execute'], fresh('login'));
    assert.equal(r.code, 77);
    assert.equal(r.json().stop.kind, 'login');
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.seen.at(-1), `POST ${OP_PATH}`);
});

test('the page could not even start the request (sent:false): FAILED, notSent, no write counted — and the run still ends with its transport closed', async () => {
    const state = fresh();
    const factory = pageFactory((req) => (req.url.pathname === OP_PATH ? raw({ sent: false, error: 'could not create the request: Failed to execute open on XMLHttpRequest' }) : platform(state)(req)));
    const r = await runCommand(['--id', A, '--to', 'off', '--execute'], planSwitch, NAME, factory);
    assert.equal(r.code, 1);
    assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.equal(r.json().items[0].notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(factory.closed, factory.made);
});

test('the write changes something it was not asked to (the ROI goal): CHANGED_WITH_SIDE_EFFECT with the field named, exit 1', async () => {
    const r = await go(['--id', A, '--to', 'off', '--execute'], fresh('sideeffect'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /ecpRoi2Goal: 2.5 -> 3.5/);
});

test('a switch that reads a code other than 0 (on), 1 (off) or 4 (系统暂停) — the page\'s Unknown -1, Frozen 2, QuotaDisable 3, SystemDisable 5, or a code nobody knows — is BLOCKED: shown in a preview, FAILED and never sent in a run, in either direction, with no way back offered', async () => {
    for (const code of [-1, 2, 3, 5, 7]) {
        for (const to of ['on', 'off']) {
            const state = fresh('ok', { [A]: plan({ adOptType: code, editable: false, lockMessage: '计划审核中，暂不可操作' }), [B]: plan() });
            const preview = await go(['--id', A, '--to', to], state);
            assert.equal(preview.code, 0, `${code} ${to}: ${preview.err}`);
            assert.equal(item(preview).currentValue, `(unknown: adOptType ${code})`);
            assert.equal(item(preview).outcome, 'PREVIEW');
            assert.equal(item(preview).blocked, true, `${code} ${to}`);
            assert.equal(item(preview).unlocated, false);
            assert.match(item(preview).detail, new RegExp(`blocked \\(the switch reads adOptType ${code}`), `${code} ${to}: ${item(preview).detail}`);
            assert.equal(preview.json().request, undefined, 'a plan that would not be sent has no request in the preview');
            assert.deepEqual(preview.json().state.map((s) => [s.switchEditable, s.switchLockedBecause]), [[false, '计划审核中，暂不可操作']], 'the lock is still shown');
            const r = await go(['--id', A, '--to', to, '--execute'], state);
            assert.equal(r.code, 1, `${code} ${to}: ${r.err}`);
            assert.equal(item(r).outcome, 'FAILED');
            assert.equal(item(r).notSent, true);
            assert.match(item(r).detail, /blocked \(the switch reads adOptType .*nothing was sent for it/);
            assert.deepEqual(writes(r), [], `${code} ${to}: a plan in a state this tool cannot classify is never written to`);
            assert.deepEqual(state.bodies, []);
            assert.deepEqual(state.checks, [], 'and no pre-check either');
            assert.equal(r.json().platformWrites, 0);
            assert.deepEqual(r.json().restore, [], 'nothing was written, so nothing is offered back');
            assert.equal(item(r).restore ?? null, null);
            assert.equal(state.plans[A].adOptType, code, 'the plan is untouched');
        }
    }
});

test('系统暂停 (adOptType 4): --to on previews and executes with optType 1, explicitly marks previous state as 系统暂停, verifies read-back, and keeps restore empty for it', async () => {
    const SYS_PAUSED = { adOptType: 4, adDeliveryType: 52, adDeliveryName: '系统暂停' };
    const preview = await go(['--id', A, '--to', 'on'], fresh('ok', { [A]: plan(SYS_PAUSED), [B]: plan() }));
    assert.equal(preview.code, 0, preview.err);
    const pj = preview.json();
    assert.deepEqual([pj.executed, pj.overall, pj.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(preview).outcome, item(preview).blocked, item(preview).currentValue, item(preview).desiredValue], ['PREVIEW', false, '(系统暂停: adOptType 4)', 'on']);
    assert.match(item(preview).detail, /原状态为「系统暂停」\(adOptType 4\)，开启将恢复投放（optType 1）/);
    assert.match(item(preview).detail, /a run asks the platform's pre-check/);
    assert.deepEqual(pj.request.body, { objects: [{ objectID: A, type: 1 }], optType: 1 });
    assert.equal(pj.state[0].switch, '(系统暂停: adOptType 4)');
    assert.equal(pj.state[0].adOptType, 4);
    assert.equal(pj.state[0].delivery, '系统暂停');
    assert.match(pj.notes.join(' '), new RegExp(`计划 ${A} 原状态为「系统暂停」\\(adOptType 4\\)`));
    assert.equal(writes(preview).length, 0);

    // Execute: identity -> read -> pre-check -> ONE signed POST (optType 1) -> read-back on
    const state = fresh('ok', { [A]: plan(SYS_PAUSED), [B]: plan(OFF) });
    const exec = await go(['--id', A, '--to', 'on', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(exec.code, 0, exec.err);
    assert.deepEqual(exec.seen, [
        'GET /ad/api/v1/account/user/info', `GET ${DETAIL_PATH}`, `POST ${PRECHECK_PATH}`, `POST ${OP_PATH}`, `GET ${DETAIL_PATH}`,
    ]);
    assert.equal(writes(exec).length, 1);
    assert.equal(writes(exec)[0].body, JSON.stringify({ objects: [{ objectID: A, type: 1 }], optType: 1 }));
    assertSignedPost(writes(exec)[0]);
    const ej = exec.json();
    assert.equal(ej.overall, 'VERIFIED');
    assert.equal(ej.platformWrites, 1);
    assert.deepEqual([item(exec).outcome, item(exec).currentValue, item(exec).desiredValue, item(exec).observedValue], ['VERIFIED_SUCCESS', '(系统暂停: adOptType 4)', 'on', 'on']);
    assert.equal(item(exec).restore, null, 'cannot restore back to 系统暂停 (adOptType 4)');
    assert.deepEqual(ej.restore, []);
    assert.match(item(exec).detail, /adDeliveryType: 52 -> 45; adDeliveryName: 系统暂停 -> 投放中/);
    assert.match(ej.notes.join(' '), new RegExp(`计划 ${A} 原状态为「系统暂停」\\(adOptType 4\\).*restore 不含该计划`));
    assert.equal(state.plans[A].adOptType, 0);
    noSecrets(exec);

    // Mixed batch: B is manual off, A is 系统暂停 — both start together, restore contains ONLY B (manual off), notes names ONLY A
    const mixed = fresh('ok', { [A]: plan(SYS_PAUSED), [B]: plan({ ...OFF, name: '测试计划B', budget: '5500000' }) });
    const both = await go(['--id', `${A},${B}`, '--to', 'on', '--execute'], mixed);
    assert.equal(both.code, 0, both.err);
    assert.equal(item(both, A).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(both, A).currentValue, '(系统暂停: adOptType 4)');
    assert.equal(item(both, A).restore, null);
    assert.equal(item(both, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(both, B).currentValue, 'off');
    assert.deepEqual(both.json().restore, [{ targetId: B, to: 'off', from: 'on' }]);
    assert.match(both.json().notes.join(' '), new RegExp(`计划 ${A} 原状态为「系统暂停」`));
    assert.doesNotMatch(both.json().notes.join(' '), new RegExp(B));
});

test('系统暂停 (adOptType 4): --from system-paused compare-and-set, --to off is BLOCKED, and lock/deleted/invalid-material/pre-check/ignored/76/77/79 guards all still hold', async () => {
    const SYS_PAUSED = { adOptType: 4, adDeliveryType: 52, adDeliveryName: '系统暂停' };
    // --from system-paused matches adOptType 4 and catches drift before write
    const okCas = await go(['--id', A, '--to', 'on', '--from', 'system-paused', '--execute'], fresh('ok', { [A]: plan(SYS_PAUSED) }));
    assert.equal(okCas.code, 0, okCas.err);
    assert.equal(item(okCas).outcome, 'VERIFIED_SUCCESS');
    const wrongFrom = await go(['--id', A, '--to', 'on', '--from', 'off', '--execute'], fresh('ok', { [A]: plan(SYS_PAUSED) }));
    assert.equal(wrongFrom.code, 1);
    assert.equal(item(wrongFrom).outcome, 'STATE_CONFLICT');
    assert.match(item(wrongFrom).detail, /approved baseline was off, but this target currently reads \(系统暂停: adOptType 4\)/);
    assert.deepEqual(writes(wrongFrom), []);
    const drifted = fresh('ok', { [A]: plan(SYS_PAUSED) });
    let reads = 0;
    drifted.readBroken = (id) => { reads += 1; return detailOf(id, plan(reads >= 2 ? ON : SYS_PAUSED)); };
    const driftRes = await go(['--id', A, '--to', 'on', '--from', 'system-paused', '--execute'], drifted);
    assert.equal(driftRes.code, 1);
    assert.equal(item(driftRes).outcome, 'STATE_CONFLICT');
    assert.match(item(driftRes).detail, /state changed after approval \(approved \(系统暂停: adOptType 4\), now on\)/);
    assert.deepEqual(writes(driftRes), []);
    // --agreement with from: 'system-paused' works
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-sys-paused-'));
    const agreeFile = path.join(dir, 'resume.json');
    fs.writeFileSync(agreeFile, JSON.stringify({ targets: [{ id: A, to: 'on', from: 'system-paused' }] }));
    const agreed = await go(['--agreement', agreeFile, '--execute'], fresh('ok', { [A]: plan(SYS_PAUSED) }));
    assert.equal(agreed.code, 0, agreed.err);
    assert.equal(item(agreed).outcome, 'VERIFIED_SUCCESS');

    // --to off on 系统暂停 (adOptType 4): BLOCKED in preview and FAILED/notSent in execute, never sends optType 2
    for (const extra of [[], ['--execute']]) {
        const state = fresh('ok', { [A]: plan(SYS_PAUSED) });
        const off = await go(['--id', A, '--to', 'off', ...extra], state);
        assert.equal(off.code, extra.length ? 1 : 0, extra.join(' '));
        assert.equal(item(off).currentValue, '(系统暂停: adOptType 4)');
        assert.equal(item(off).outcome, extra.length ? 'FAILED' : 'PREVIEW');
        assert.equal(item(off).blocked, true);
        if (extra.length) assert.equal(item(off).notSent, true);
        else assert.equal(off.json().request, undefined);
        assert.match(item(off).detail, /adOptType 4 \(系统暂停 \/ UniPromDisable.*--to off.*--to on/);
        assert.deepEqual(writes(off), []);
        assert.equal(state.plans[A].adOptType, 4);
    }

    // Platform lock, deleted, invalid material (live), pre-check refusal still block adOptType 4 --to on
    const locked = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: plan({ ...SYS_PAUSED, editable: false, lockMessage: '系统锁定' }) }));
    assert.equal(locked.code, 1);
    assert.equal(item(locked).outcome, 'FAILED');
    assert.equal(item(locked).notSent, true);
    assert.match(item(locked).detail, /系统锁定/);
    assert.deepEqual(writes(locked), []);

    const deleted = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: plan({ adOptType: 4, adDeliveryType: 4, adDeliveryName: '已删除' }) }));
    assert.equal(deleted.code, 1);
    assert.equal(item(deleted).outcome, 'FAILED');
    assert.match(item(deleted).detail, /reads as deleted/);
    assert.deepEqual(writes(deleted), []);

    const invalidLive = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: plan({ ...SYS_PAUSED, marGoal: 2, hasInvalidMaterial: true }) }));
    assert.equal(invalidLive.code, 1);
    assert.equal(item(invalidLive).outcome, 'FAILED');
    assert.match(item(invalidLive).detail, /invalid materials/);
    assert.deepEqual(writes(invalidLive), []);

    const preRefused = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: plan(SYS_PAUSED) }, { precheck: { [A]: { availableType: 2, optUnavailableReason: '商品已下架' } } }));
    assert.equal(preRefused.code, 1);
    assert.equal(item(preRefused).outcome, 'STATE_CONFLICT');
    assert.match(item(preRefused).detail, /商品已下架/);
    assert.deepEqual(writes(preRefused), []);
    assert.doesNotMatch((preRefused.json().notes ?? []).join(' '), /本次按开启投放/, 'a plan the pre-check refused was not started by this run: the note does not say it was');
    // a mixed batch: A (系统暂停) is refused by the pre-check, B (manual off) is started — the note names nobody (A was not sent, B was not 系统暂停)
    const mixedRefused = await go(['--id', `${A},${B}`, '--to', 'on', '--execute'],
        fresh('ok', { [A]: plan(SYS_PAUSED), [B]: plan({ ...OFF, name: '测试计划B' }) }, { precheck: { [A]: { availableType: 2, optUnavailableReason: '商品已下架' } } }));
    assert.equal(item(mixedRefused, A).outcome, 'STATE_CONFLICT');
    assert.equal(item(mixedRefused, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(writes(mixedRefused).length, 1);
    assert.doesNotMatch((mixedRefused.json().notes ?? []).join(' '), /原状态为「系统暂停」/);
    // --from that the plan is not at: nothing sent, nothing said of a start
    const staleFrom = await go(['--id', A, '--to', 'on', '--from', 'off', '--execute'], fresh('ok', { [A]: plan(SYS_PAUSED) }));
    assert.deepEqual(writes(staleFrom), []);
    assert.doesNotMatch((staleFrom.json().notes ?? []).join(' '), /本次按开启投放/);
    // a preview still names the plan a run would start
    const previewNote = await go(['--id', A, '--to', 'on'], fresh('ok', { [A]: plan(SYS_PAUSED) }));
    assert.match(previewNote.json().notes.join(' '), new RegExp(`计划 ${A} 原状态为「系统暂停」\\(adOptType 4\\)，预览按开启投放`));

    // Platform accepts but read-back still shows adOptType 4: ACCEPTED_UNVERIFIED, sent once (no retry)
    const ignored = await go(['--id', A, '--to', 'on', '--execute'], fresh('ignored', { [A]: plan(SYS_PAUSED) }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(ignored).observedValue, '(系统暂停: adOptType 4)');
    assert.equal(writes(ignored).length, 1);

    // Exit codes 76 / 77 / 79 preserved
    assert.equal((await go(['--id', A, '--to', 'on', '--execute'], fresh('wall', { [A]: plan(SYS_PAUSED) }))).code, 76);
    assert.equal((await go(['--id', A, '--to', 'on', '--execute'], fresh('login', { [A]: plan(SYS_PAUSED) }))).code, 77);
    const badId = await go(['--id', A, '--to', 'on', '--execute', '--expect-shop-id', SHOP], fresh('ok', { [A]: plan(SYS_PAUSED) }, { shop: OTHER_SHOP }));
    assert.equal(badId.code, 79);
    assert.deepEqual(writes(badId), []);
});

test('a blocked plan does not hold the others back: the plan that reads on or off is written alone (with the ROW shape), the blocked one is FAILED and is not in the request — PARTIAL, exit 1', async () => {
    const plans = () => ({ [A]: plan({ adOptType: 5 }), [B]: plan({ name: '测试计划B', budget: '5500000' }) });
    const state = fresh('ok', plans());
    const r = await go(['--id', `${A},${B}`, '--to', 'off', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, A).outcome, 'FAILED');
    assert.equal(item(r, A).notSent, true);
    assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.deepEqual(state.bodies, [{ objects: [{ objectID: B, type: 1 }], optType: 2 }], 'only the plan that reads on is in the request');
    assert.equal(state.plans[A].adOptType, 5);
    const preview = await go(['--id', `${A},${B}`, '--to', 'off'], fresh('ok', plans()));
    assert.deepEqual(preview.json().request.body.objects, [{ objectID: B, type: 1 }], 'the preview describes the same request');
});

test('a plan that reads as DELETED (adDeliveryType 4) is blocked in BOTH directions: a deleted plan cannot be switched, and its switch reading "off" is not "already at the requested value" — FAILED with the reason, never NO_CHANGE_NEEDED', async () => {
    const state = fresh('ok', { [A]: plan(DELETED), [B]: plan() });
    for (const to of ['on', 'off']) {
        const preview = await go(['--id', A, '--to', to], state);
        assert.equal(item(preview).blocked, true, to);
        assert.notEqual(item(preview).outcome, 'NO_CHANGE_NEEDED', to);
        assert.match(item(preview).detail, /blocked \(the plan reads as deleted \(adDeliveryType 4\); a deleted plan cannot be switched/, to);
        assert.doesNotMatch(item(preview).detail, /already at the requested value/, to);
        const r = await go(['--id', A, '--to', to, '--execute'], state);
        assert.equal(r.code, 1, to);
        assert.equal(item(r).outcome, 'FAILED', to);
        assert.equal(item(r).notSent, true, to);
        assert.match(item(r).detail, /blocked \(the plan reads as deleted \(adDeliveryType 4\); a deleted plan cannot be switched/, to);
        assert.deepEqual(writes(r), [], to);
        assert.equal(r.json().state[0].deleted, true, to);
    }
});

test('the platform\'s own lock on the switch (operation.optStatusOperation.editable false, with its reason) BLOCKS the plan — the page disables the row switch for it: shown in a preview, FAILED and never sent in a run, in both directions and without a pre-check; the other plans of the run are written', async () => {
    const LOCKED = { editable: false, lockMessage: '计划审核中，暂不可操作' };
    for (const to of ['off', 'on']) {
        const before = to === 'off' ? ON : OFF;
        const plans = () => ({ [A]: plan({ ...before, ...LOCKED }), [B]: plan({ ...before, name: '测试计划B', budget: '5500000' }) });
        const preview = await go(['--id', `${A},${B}`, '--to', to], fresh('ok', plans()));
        assert.equal(preview.code, 0, `${to}: ${preview.err}`);
        assert.equal(item(preview, A).blocked, true, to);
        assert.equal(item(preview, A).outcome, 'PREVIEW', to);
        assert.match(item(preview, A).detail, /blocked \(the platform locks the on\/off switch of this plan \(operation\.optStatusOperation\.editable false: 计划审核中，暂不可操作\)/, to);
        assert.match(item(preview, A).detail, /the plan table disables it for such a plan/, to);
        assert.match(item(preview, A).detail, /nothing would be sent for it/, to);
        assert.equal(item(preview, B).blocked, false, to);
        assert.deepEqual(preview.json().request.body.objects, [{ objectID: B, type: 1 }], `${to}: the preview describes the request without the locked plan`);
        assert.deepEqual(preview.json().state.map((s) => [s.id, s.switchEditable, s.switchLockedBecause]), [[A, false, '计划审核中，暂不可操作'], [B, true, null]], 'the lock is still shown');
        const state = fresh('ok', plans());
        const r = await go(['--id', `${A},${B}`, '--to', to, '--execute'], state);
        assert.equal(r.code, 1, `${to}: ${r.err}`);
        assert.equal(item(r, A).outcome, 'FAILED', to);
        assert.equal(item(r, A).notSent, true, to);
        assert.match(item(r, A).detail, /blocked \(the platform locks the on\/off switch of this plan.*nothing was sent for it/, to);
        assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS', to);
        assert.equal(r.json().overall, 'PARTIAL', to);
        assert.deepEqual(state.bodies, [{ objects: [{ objectID: B, type: 1 }], optType: to === 'off' ? 2 : 1 }], `${to}: only the unlocked plan is in the request`);
        assert.deepEqual(state.checks.map((c) => c.adId), to === 'on' ? [B] : [], `${to}: the pre-check is not asked for a plan that is not going to be sent`);
        assert.equal(state.plans[A].adOptType, before.adOptType, `${to}: the locked plan is untouched`);
        assert.equal(r.json().restore.some((x) => x.targetId === A), false, to);
    }
    // another lock is not this one: a locked budget edit or ROI edit does not stop a switch
    const others = fresh('ok', { [A]: plan({ budgetEditable: false, budgetLockMessage: '预算锁', roiEditable: false, roiLockMessage: 'ROI锁' }) });
    const passed = await go(['--id', A, '--to', 'off', '--execute'], others);
    assert.equal(passed.code, 0, passed.err);
    assert.equal(item(passed).outcome, 'VERIFIED_SUCCESS');
    // a lock nobody stated (the flag is null: unknown) is not a lock: the platform decides
    const free = await go(['--id', A, '--to', 'off', '--execute'], fresh('ok', { [A]: plan({ editable: null }) }));
    assert.equal(free.code, 0, free.err);
    assert.equal(free.json().state[0].switchEditable, null);
    assert.equal(writes(free).length, 1);
    // a lock only stops a WRITE: a plan that already reads as requested needs none — NO_CHANGE_NEEDED, not a failure
    const already = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: plan({ ...LOCKED }) }));
    assert.equal(already.code, 0, already.err);
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(already).blocked, false);
    assert.deepEqual(writes(already), []);
});

test('the platform\'s lock reason is platform text and is masked like the rest: an account or shop id it repeats never reaches the output — stdout, stderr or a block\'s detail — and the plan\'s own id does', async () => {
    const said = `账户${AAVID}已冻结，店铺${SHOP}，计划${A}`;
    const masked = `账户<digits>已冻结，店铺<digits>，计划${A}`;
    for (const extra of [[], ['--execute']]) {
        const r = await go(['--id', A, '--to', 'off', ...extra], fresh('ok', { [A]: plan({ editable: false, lockMessage: said }) }));
        noSecrets(r);
        assert.equal(r.json().state[0].switchLockedBecause, masked, extra.join());
        assert.ok(item(r).detail.includes(masked), item(r).detail);
    }
});

test('a START is blocked for a 推直播间 plan the platform flags with invalid materials (the page warns that starting it deletes materials); a PAUSE is not, and a 推商品 plan is left to the pre-check', async () => {
    const state = fresh('ok', { [A]: plan({ ...OFF, marGoal: 2, hasInvalidMaterial: true }), [B]: plan({ marGoal: 2, hasInvalidMaterial: true }) });
    const start = await go(['--id', A, '--to', 'on', '--execute'], state);
    assert.equal(start.code, 1);
    assert.equal(item(start).outcome, 'FAILED');
    assert.equal(item(start).notSent, true);
    assert.match(item(start).detail, /blocked \(the platform flags invalid materials on this 推直播间 plan \(optStatusOperation\.hasUniPromInvalidMaterial\).*start it in the page/);
    assert.deepEqual(writes(start), []);
    assert.deepEqual(state.checks, []);
    const pause = await go(['--id', B, '--to', 'off', '--execute'], state);
    assert.equal(pause.code, 0, pause.err);
    assert.equal(item(pause, B).outcome, 'VERIFIED_SUCCESS');
    // a 推商品 plan with the same flag is not blocked by it: the platform's pre-check decides (here it passes)
    const product = fresh('ok', { [A]: plan({ ...OFF, marGoal: 1, hasInvalidMaterial: true }) });
    const started = await go(['--id', A, '--to', 'on', '--execute'], product);
    assert.equal(started.code, 0, started.err);
    assert.deepEqual(product.checks.map((c) => c.adId), [A]);
    assert.equal(item(started).outcome, 'VERIFIED_SUCCESS');
});

test('the pre-check of a START: Pass sends; a reason stops that plan with the platform\'s words; Fail / PartialPass without a reason stops it with the page\'s confirmation explained — the other plan is still started, in the ROW shape', async () => {
    const plans = () => ({ [A]: plan(OFF), [B]: plan({ ...OFF, name: '测试计划B', budget: '5500000' }), [C]: plan({ ...OFF, name: '测试计划C', budget: '4400000' }) });
    const state = fresh('ok', plans(), {
        precheck: {
            [A]: { availableType: 2, optUnavailableReason: '计划关联商品已下架 <b>', authTypeChange: { hasChanged: true } },
            [B]: { availableType: 3, authTypeChange: { hasChanged: true, oldAuthType: 1, newAuthType: 2 }, isShopOfficialUserChange: { hasChanged: true } },
            [C]: { availableType: 1 },
        },
    });
    const r = await go(['--id', `${A},${B},${C}`, '--to', 'on', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, A).outcome, 'STATE_CONFLICT');
    assert.match(item(r, A).detail, /the platform's pre-check does not let this plan start \(availableType 2 Fail\): 计划关联商品已下架 <b>/);
    assert.equal(item(r, B).outcome, 'STATE_CONFLICT');
    assert.match(item(r, B).detail, /the platform's pre-check \(availableType 3 PartialPass\) says starting this plan first changes it \(the Douyin account's authorization type changed; the Douyin account's mall-delivery permission changed\), which the page asks the operator to confirm — this tool cannot confirm for you: start the plan in the page/);
    assert.equal(item(r, C).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.checks.map((c) => c.adId).sort(), [A, B, C]);
    assert.deepEqual(state.bodies, [{ objects: [{ objectID: C, type: 1 }], optType: 1 }], 'only the plan whose pre-check passed is in the request');
    assert.equal(state.plans[A].adOptType, 1, 'the refused plans are untouched');
    assert.equal(state.plans[B].adOptType, 1);
    assert.deepEqual(r.json().preChecks.map((c) => [c.id, c.availableType, c.pass]).sort(), [[A, 2, false], [B, 3, false], [C, 1, true]]);
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(r.json().platformWrites, 1);
    // every plan refused: nothing at all is sent
    const none = fresh('ok', plans(), { precheck: { [A]: { availableType: 2 }, [B]: { availableType: 2 }, [C]: { availableType: 2 } } });
    const all = await go(['--id', `${A},${B},${C}`, '--to', 'on', '--execute'], none);
    assert.equal(all.code, 1);
    assert.deepEqual(writes(all), []);
    assert.equal(all.json().platformWrites, 0);
    assert.equal(all.json().overall, 'REFUSED');
});

test('a START of a 推直播间 plan is pre-checked like a 推商品 plan even when its own invalid-material flag reads false: a non-Pass answer stops that plan (the page\'s live start dialog explained), Pass sends — the other plans are still started', async () => {
    const plans = () => ({
        [A]: plan({ ...OFF, marGoal: 2, hasInvalidMaterial: false }),
        [B]: plan({ ...OFF, marGoal: 2, name: '测试计划B', budget: '5500000' }),
        [C]: plan({ ...OFF, marGoal: 1, name: '测试计划C', budget: '4400000' }),
    });
    const state = fresh('ok', plans(), {
        precheck: {
            [A]: { availableType: 3, authTypeChange: { hasChanged: true, oldAuthType: 1, newAuthType: 2 } },
            [B]: { availableType: 1 },
            [C]: { availableType: 1 },
        },
    });
    const r = await go(['--id', `${A},${B},${C}`, '--to', 'on', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, A).outcome, 'STATE_CONFLICT');
    assert.match(item(r, A).detail, /the platform's pre-check \(availableType 3 PartialPass\) says starting this 推直播间 plan first changes it \(the Douyin account's authorization type changed\)/);
    assert.match(item(r, A).detail, /删除非抖音主页的视频和标题/, 'the page\'s own words for what a live start would do');
    assert.match(item(r, A).detail, /this tool cannot confirm for you: start the plan in the page/);
    assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, C).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.checks.map((c) => c.adId).sort(), [A, B, C], 'every plan of the start is asked, the live ones too');
    assert.deepEqual(state.bodies, [{ objects: [{ type: 1, objectID: B }, { type: 1, objectID: C }], optType: 1, isBatch: true }], 'only the plans whose pre-check passed are in the request');
    assert.equal(state.plans[A].adOptType, 1, 'the refused live plan is untouched');
    assert.deepEqual(r.json().preChecks.map((c) => [c.id, c.availableType, c.pass]).sort(), [[A, 3, false], [B, 1, true], [C, 1, true]]);
    // a reason is the platform's words, whichever kind the plan is
    const reason = fresh('ok', { [A]: plan({ ...OFF, marGoal: 2 }) }, { precheck: { [A]: { availableType: 2, optUnavailableReason: '直播间授权已失效' } } });
    const stopped = await go(['--id', A, '--to', 'on', '--execute'], reason);
    assert.equal(stopped.code, 1);
    assert.equal(item(stopped).outcome, 'STATE_CONFLICT');
    assert.match(item(stopped).detail, /availableType 2 Fail\).*直播间授权已失效/);
    assert.deepEqual(writes(stopped), []);
    // a preview says a run would ask, for a live plan as for a product plan
    const preview = await go(['--id', A, '--to', 'on'], fresh('ok', { [A]: plan({ ...OFF, marGoal: 2 }) }));
    assert.match(item(preview).detail, /a run asks the platform's pre-check before it starts this plan/);
});

test('a live plan\'s pre-check that cannot be used stops the run before the write like a product plan\'s: nothing sent, every plan STATE_CONFLICT', async () => {
    const state = fresh('ok', { [A]: plan({ ...OFF, marGoal: 2 }), [B]: plan(OFF) }, { precheckMode: 'error' });
    const r = await go(['--id', `${A},${B}`, '--to', 'on', '--execute'], state);
    assert.equal(r.code, 1);
    assert.deepEqual(writes(r), []);
    for (const id of [A, B]) {
        assert.equal(item(r, id).outcome, 'STATE_CONFLICT');
        assert.match(item(r, id).detail, /the pre-send check could not complete/);
    }
    assert.deepEqual(state.checks.map((c) => c.adId).sort(), [A, B], 'the live plan\'s question was asked');
});

test('the pre-check is asked only of a run and only for a start — but of EVERY plan the start would write, 推直播间 plans (marGoal 2) as well as 推商品 plans (marGoal 1)', async () => {
    const live = fresh('ok', { [A]: plan({ ...OFF, marGoal: 2 }), [B]: plan(OFF) });
    const started = await go(['--id', `${A},${B}`, '--to', 'on', '--execute'], live);
    assert.equal(started.code, 0, started.err);
    assert.deepEqual(live.checks.map((c) => c.adId).sort(), [A, B], 'the 推直播间 plan is pre-checked too: the page asks the same question for it on its detail header (whitelist-gated) and a start can delete its videos and titles');
    assert.equal(item(started, A).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(started, B).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(started.json().preChecks.map((c) => [c.id, c.availableType, c.pass]).sort(), [[A, 1, true], [B, 1, true]]);
    assert.equal(started.json().platformWrites, 1, 'the two questions are not writes');
    const preview = fresh('ok', { [A]: plan(OFF) });
    const p = await go(['--id', A, '--to', 'on'], preview);
    assert.equal(p.code, 0, p.err);
    assert.deepEqual(preview.checks, [], 'a preview asks nothing but the reads');
    assert.deepEqual(p.seen, [`GET ${DETAIL_PATH}`]);
    assert.match(item(p).detail, /a run asks the platform's pre-check before it starts this plan/);
    const pause = fresh('ok', { [A]: plan() });
    await go(['--id', A, '--to', 'off', '--execute'], pause);
    assert.deepEqual(pause.checks, [], 'a pause is not pre-checked');
});

test('a pre-check that cannot be used stops the run before the write: an error answer, no data, a garbled availableType — nothing sent, every plan STATE_CONFLICT; a wall in it is exit 76', async () => {
    for (const [mode, words] of [['error', /预检服务繁忙/], ['nodata', /SCHEMA_MISMATCH|"data" is missing/], ['garbled', /"availableType" is a string/]]) {
        const state = fresh('ok', { [A]: plan(OFF), [B]: plan(OFF) }, { precheckMode: mode });
        const r = await go(['--id', `${A},${B}`, '--to', 'on', '--execute'], state);
        assert.equal(r.code, 1, mode);
        assert.deepEqual(writes(r), [], mode);
        assert.equal(r.json().platformWrites, 0, mode);
        for (const id of [A, B]) {
            assert.equal(item(r, id).outcome, 'STATE_CONFLICT', mode);
            assert.match(item(r, id).detail, /the pre-send check could not complete/, mode);
            assert.match(item(r, id).detail, words, mode);
        }
        assert.equal(state.plans[A].adOptType, 1, mode);
    }
    const wall = fresh('ok', { [A]: plan(OFF) }, { precheckMode: 'wall' });
    const r = await go(['--id', A, '--to', 'on', '--execute'], wall);
    assert.equal(r.code, 76);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'the write was not sent');
    assert.deepEqual(writes(r), []);
});

test('preCheckVerdict reads only what the page\'s code reads: availableType 1 / 2 / 3, optUnavailableReason as text; anything else is SCHEMA_MISMATCH', () => {
    const pass = preCheckVerdict({ data: { availableType: 1 } }, 'x');
    assert.deepEqual([pass.pass, pass.availableType, pass.reason, pass.detail], [true, 1, null, null]);
    assert.equal(preCheckVerdict({ data: { availableType: 1, optUnavailableReason: '仍然写了原因' } }, 'x').pass, true, 'Pass is Pass whatever else the answer says');
    assert.equal(preCheckVerdict({ data: { availableType: 2, optUnavailableReason: '  ' } }, 'x').reason, null, 'a blank reason is no reason');
    for (const bad of [undefined, null, 0, 4, -1, '1', true, [1], {}]) {
        assert.throws(() => preCheckVerdict({ data: { availableType: bad } }, 'x'), /SCHEMA_MISMATCH.*availableType/, String(JSON.stringify(bad)));
    }
    for (const bad of [1, true, {}, []]) {
        assert.throws(() => preCheckVerdict({ data: { availableType: 2, optUnavailableReason: bad } }, 'x'), /SCHEMA_MISMATCH.*optUnavailableReason/, String(JSON.stringify(bad)));
    }
    for (const bad of [undefined, null, [], 'x']) assert.throws(() => preCheckVerdict({ data: bad }, 'x'), /SCHEMA_MISMATCH/);
    // hasChanged only says more when it is exactly true
    const said = preCheckVerdict({ data: { availableType: 3, authTypeChange: { hasChanged: 'true' }, isShopOfficialUserChange: { hasChanged: 1 } } }, 'x');
    assert.deepEqual(said.changes, []);
    // for a 推直播间 plan the detail says what the page's live start dialog warns of (the verdict itself is read the same way)
    const live = preCheckVerdict({ data: { availableType: 3, authTypeChange: { hasChanged: true } } }, 'x', { live: true });
    assert.deepEqual([live.pass, live.availableType, live.reason], [false, 3, null]);
    assert.match(live.detail, /starting this 推直播间 plan first changes it \(the Douyin account's authorization type changed\)/);
    assert.match(live.detail, /删除非抖音主页的视频和标题/);
    assert.doesNotMatch(live.detail, /does not let this plan start/);
    assert.match(preCheckVerdict({ data: { availableType: 2, optUnavailableReason: '原因文本' } }, 'x', { live: true }).detail, /availableType 2 Fail\).*原因文本/);
    assert.equal(preCheckVerdict({ data: { availableType: 1 } }, 'x', { live: true }).pass, true);
    assert.throws(() => preCheckVerdict({ data: { availableType: 'pass' } }, 'x', { live: true }), /SCHEMA_MISMATCH.*availableType/);
});

test('the header says what ran for real on a 乘方 plan: --to on and --to off on ONE plan (section 57, 2026-10-11), two or more in one request not', () => {
    const head = fs.readFileSync(new URL('../src/commands/qianchuan/plan-switch.mjs', import.meta.url), 'utf8').split('\n').slice(0, 12).join('\n').replace(/\n\/\/ ?/g, ' ');
    assert.match(head, /and two or more 商品乘方 plans in one request\. On ONE 商品乘方 plan it ran for real on 2026-10-11 \(docs\/VALIDATION\.md section 57\): --to on and --to off, each VERIFIED_SUCCESS, on a tool-made test plan whose start lay two weeks ahead \(on, it read 不在投放时段; no other plan changed\)\./);
    assert.doesNotMatch(head, /and a start never/);
    assert.doesNotMatch(head, /was sent once for a 乘方 plan/);
    assert.match(head, /NOT run for real: /);
});

test('the result says how well the request is evidenced: grade B, and which of the page\'s two callers it copies — ONE plan the row switch, several the batch bar; never seen on the wire', async () => {
    const stop = await go(['--id', A, '--to', 'off'], fresh());
    assert.deepEqual(stop.json().evidence, {
        grade: 'B', request: 'row', seenOnTheWire: false,
        basis: 'one plan: the plan table\'s row switch xG(adId, false) builds exactly this (uni-pmc index~162 @75238)',
    });
    const start = await go(['--id', A, '--to', 'on'], fresh('ok', { [A]: plan(OFF), [B]: plan() }));
    assert.equal(start.json().evidence.grade, 'B', 'a start has the page\'s own request too');
    assert.match(start.json().evidence.basis, /xG\(adId, true\)/);
    const many = await go(['--id', `${A},${B}`, '--to', 'off'], fresh());
    assert.deepEqual(many.json().evidence, {
        grade: 'B', request: 'batch-bar', seenOnTheWire: false,
        basis: '2 plans: the plan table\'s batch bar builds exactly this shape, with isBatch (uni-pmc index~141 @62632)',
    });
    assert.doesNotMatch(many.err, /evidence grade C/);
});

test('an answer that is ANOTHER plan\'s detail is SCHEMA_MISMATCH before any write — in the pre-read, and in the read-back (where the write stays as sent and is never called verified)', async () => {
    const state = fresh();
    state.readBroken = () => detailOf(B, plan({ name: '测试计划B' })); // asked for A, answered with B (which reads on)
    for (const argv of [['--id', A, '--to', 'off'], ['--id', A, '--to', 'off', '--execute']]) {
        const r = await go(argv, state);
        assert.equal(r.code, 1, argv.join(' '));
        assert.match(r.err, /SCHEMA_MISMATCH.*not the plan asked for/);
        assert.deepEqual(writes(r), []);
    }
    // the pre-read is A's own; the read after the write is answered with B's detail, which reads off: that is not A reading off
    const later = fresh();
    let reads = 0;
    later.readBroken = (id) => {
        reads += 1;
        return reads === 1 ? detailOf(id, plan()) : detailOf(B, plan({ ...OFF, name: '测试计划B' }));
    };
    const r = await go(['--id', A, '--to', 'off', '--execute'], later);
    assert.equal(r.code, 1);
    assert.equal(writes(r).length, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', 'the write was sent and acknowledged; the read-back that could not be trusted verifies nothing');
    assert.match(item(r).detail, /verification read failed: .*not the plan asked for/);
});

test('a neighbouring id is not the plan: the platform answering a detail whose id is a prefix or an extension of the asked one is SCHEMA_MISMATCH', async () => {
    for (const other of [A.slice(0, -1), `${A}0`, `0${A}`]) {
        const state = fresh();
        state.readBroken = () => detailOf(other, plan());
        const r = await go(['--id', A, '--to', 'off', '--execute'], state);
        assert.equal(r.code, 1, other);
        assert.match(r.err, /SCHEMA_MISMATCH.*not the plan asked for/, other);
        assert.deepEqual(writes(r), [], other);
    }
});

test('a written agreement: several plans, each with its own approved switch; the one that drifted is refused, the other is written and is the only object in the request', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: A, to: 'off', from: 'on' }, { id: B, to: 'off', from: 'off' }] }));
    const state = fresh();
    const r = await go(['--agreement', file, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, A).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, B).outcome, 'STATE_CONFLICT');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.deepEqual(state.bodies, [{ objects: [{ objectID: A, type: 1 }], optType: 2 }], 'only the agreed, still-matching target was in the request');
    assert.equal(state.plans[B].adOptType, 0, 'the drifted one is untouched');
});

test('the way back: a run\'s restore, written as an agreement, is accepted and executed by the same command — and a plan in a state this tool cannot classify is not written to at all', async () => {
    const state = fresh();
    const first = await go(['--id', A, '--to', 'off', '--from', 'on', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const back = path.join(dir, 'back.json');
    fs.writeFileSync(back, JSON.stringify({ targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }));
    const undone = await go(['--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(state.plans[A].adOptType, 0, 'restored');
    assert.equal(item(undone).outcome, 'VERIFIED_SUCCESS');
    assert.equal(writes(undone)[0].body, JSON.stringify({ objects: [{ objectID: A, type: 1 }], optType: 1 }));
    assert.deepEqual(undone.json().restore, [{ targetId: A, to: 'off', from: 'on' }], 'and that write can be undone the same way');
    // A binary switch cannot drift to a third value: somebody else who already switched it back has done what the agreement asks
    // (NO_CHANGE_NEEDED, nothing sent); a state the platform reports with an unknown code is neither of the two the agreement names,
    // and a plan in a state this tool cannot classify is not written to at all (blocked, nothing sent).
    const already = await go(['--agreement', back, '--execute'], state);
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writes(already), []);
    state.plans[A].adOptType = -1;
    const stale = await go(['--agreement', back, '--execute'], state);
    assert.equal(stale.code, 1);
    assert.equal(item(stale).outcome, 'FAILED');
    assert.equal(item(stale).notSent, true);
    assert.match(item(stale).detail, /blocked \(the switch reads adOptType -1/);
    assert.deepEqual(writes(stale), []);
});

test('the restore list as the run prints it names each target "targetId"; an agreement file takes "id": the help says how to write the way back, and that spelling works', async () => {
    const help = await go(['--help'], fresh(), { expectMade: 0 });
    const flat = help.out.replace(/\s+/g, ' ');
    assert.match(flat, /[Ee]ach entry of the run's "restore" list is \{ targetId, to, from \}, and an agreement names the target "id"/);
    assert.match(flat, /\{ "targets": \[ \{ "id": <targetId>, "to": <to>, "from": <from> \} \] \}/);
    const state = fresh();
    const first = await go(['--id', A, '--to', 'off', '--from', 'on', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    const [entry] = first.json().restore;
    assert.deepEqual(Object.keys(entry), ['targetId', 'to', 'from'], 'the printed entry names the target "targetId"');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'back.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: entry.targetId, to: entry.to, from: entry.from }] }));
    const undone = await go(['--agreement', file, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(state.plans[A].adOptType, 0);
});

test('a read that fails ends the run before any write: an unknown plan, an answer without adOptType or marGoal, a business error — exit 1, transport closed, nothing sent', async () => {
    const unknown = await go(['--id', C, '--to', 'off', '--execute'], fresh());
    assert.equal(unknown.code, 1);
    assert.match(unknown.err, /PLATFORM_ERROR.*计划不存在/);
    assert.deepEqual(writes(unknown), []);
    for (const field of ['adOptType', 'marGoal']) {
        const state = fresh();
        state.readBroken = (id) => { const j = detailOf(id, plan()); delete j.data.adDetailInfo[field]; return j; };
        for (const argv of [['--id', A, '--to', 'off'], ['--id', A, '--to', 'off', '--execute']]) {
            const r = await go(argv, state);
            assert.equal(r.code, 1, `${field} ${argv.join(' ')}`);
            assert.match(r.err, new RegExp(`SCHEMA_MISMATCH.*${field}`));
            assert.deepEqual(writes(r), []);
        }
    }
});

test('the reads before a write are made a few at a time: ten plans, at most four requests in flight', async () => {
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
    const r = await runCommand(['--id', ids.join(','), '--to', 'off'], planSwitch, NAME, factory);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items.length, 10);
    assert.ok(peak >= 2 && peak <= 4, `reads overlapped, but never more than four at a time (peak ${peak})`);
    assert.equal(r.json().request.body.objects.length, 10);
    assert.equal(r.json().request.body.isBatch, true);
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const write = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); return f; };
    const mixed = write('mixed.json', { targets: [{ id: A, to: 'off' }, { id: B, to: 'on' }] });
    const badTo = write('badto.json', { targets: [{ id: A, to: 'paused' }] });
    const badFrom = write('badfrom.json', { targets: [{ id: A, to: 'off', from: 'running' }] });
    const numeric = write('numeric.json', { targets: [{ id: A, to: 1 }] });
    const tooMany = write('many.json', { targets: Array.from({ length: 11 }, (_, i) => ({ id: String(3000000000000000001n + BigInt(i)), to: 'off' })) });
    const cases = [
        [[], '--id is required'], [['--id', A], '--to is required'], [['--to', 'off'], '--id is required'],
        [['--id', 'abc', '--to', 'off'], 'not an id'], [['--id', `${A},${A}`, '--to', 'off'], 'the same id twice'],
        [['--id', Array.from({ length: 11 }, (_, i) => String(3000000000000000001n + BigInt(i))).join(','), '--to', 'off'], 'at most 10'],
        [['--id', A, '--to', 'paused'], '--to must be on or off'], [['--id', A, '--to', 'system-paused'], '--to must be on or off'], [['--id', A, '--to', ''], '--to must be on or off'],
        [['--id', A, '--to', 'constructor'], '--to must be on or off'], [['--id', A, '--to', '__proto__'], '--to must be on or off'], [['--id', A, '--to', 'toString'], '--to must be on or off'],
        [['--id', A, '--to', 'off', '--from', 'running'], '--from must be on, off or system-paused'], [['--id', A, '--to', 'off', '--from', 'hasOwnProperty'], '--from must be on, off or system-paused'],
        [['--id', 'constructor', '--to', 'off'], 'not an id'],
        [['--id', A, '--to', 'off', '--aavid', 'abc'], '--aavid must be digits'],
        [['--id', A, '--to', 'off', '--transport', 'http'], '--transport http is not available for this write command'],
        [['--id', A, '--to', 'off', '--transport', 'ftp'], '--transport must be one of'],
        [['--id', A, '--to', 'off', '--expect-shop-id', 'abc'], 'digits'],
        [['--id', A, '--to', 'off', '--bogus'], 'unknown option'],
        [['--id', A, '--to', 'off', '--out', '/nonexistent-dy-dir/result.json'], '--out /nonexistent-dy-dir/result.json: its directory does not exist'],
        [['--agreement', mixed], 'one run writes one direction'], [['--agreement', badTo], '"to" must be "on" or "off"'],
        [['--agreement', badFrom], '"from" must be "on", "off" or "system-paused"'], [['--agreement', numeric], '"to" must be "on" or "off"'],
        [['--agreement', tooMany], 'at most 10'], [['--agreement', '/nonexistent/agreement.json'], 'cannot read --agreement'],
        [['--agreement', mixed, '--id', A], 'not both'], [['--agreement', mixed, '--to', 'off'], 'not both'], [['--agreement', mixed, '--from', 'on'], 'not both'],
    ];
    for (const [argv, words] of cases) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.ok(r.err.includes(words) || new RegExp(words).test(r.err), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, [], `nothing was sent (${argv.join(' ')})`);
    }
    // a bad --aavid is refused before the other checks, like every other 千川 command
    const first = await go(['--aavid', 'abc'], fresh(), { expectMade: 0 });
    assert.match(first.err, /--aavid must be digits/);
});

test('a tab that holds no account is a usage error after the transport is made — closed, nothing sent; --aavid supplies one', async () => {
    const r = await go(['--id', A, '--to', 'off'], fresh(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account/);
    assert.deepEqual(r.factory.sent, []);
    const given = await go(['--id', A, '--to', 'off', '--aavid', AAVID], fresh(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(given.code, 0, given.err);
});

test('what a PAUSE says about other plans quotes the page\'s whole dialog sentence — the 小店随心推 clause the page ties to closing as well — and the way back from a pause is a START with its own pre-check and effects: not a clean undo', async () => {
    const r = await go(['--id', A, '--to', 'off'], fresh());
    const [general, shop] = r.json().platformEffects;
    assert.match(general, /关闭后，该抖音号下同商品的其他推商品计划投放需手动恢复（包括：全域投放、标准投放），小店随心推订单终止后不可恢复/);
    assert.match(general, /关闭后，该抖音号下其他直播推广需手动恢复\(包括:全域投放、标准投放\)，小店随心推订单终止后不可恢复/);
    assert.match(general, /whitelists this tool cannot read/, 'which variant the page shows depends on whitelists the tool cannot see');
    assert.match(general, /Money already billed stays deducted/);
    assert.match(shop, /关闭后，全店托管将不会再自动探索投放，请谨慎操作/);
    // a run: what it wrote can be started again, and the result says a start is not a clean undo
    const real = await go(['--id', A, '--to', 'off', '--execute'], fresh());
    assert.equal(real.code, 0, real.err);
    assert.deepEqual(real.json().restore, [{ targetId: A, to: 'on', from: 'off' }]);
    const note = real.json().notes.join(' ');
    assert.match(note, /the way back from this pause is a start \(--to on\)/);
    assert.match(note, /asks the platform's pre-check again/);
    assert.match(note, /not a clean undo/);
    assert.match(real.err, /note: the way back from this pause is a start/);
    assert.equal(real.err.includes('小店随心推'), false, 'the note about the way back is not the start warning');
    // nothing written, nothing to say about a way back
    const none = await go(['--id', A, '--to', 'off', '--execute'], fresh('refuse'));
    assert.equal(none.json().notes ?? null, null);
    // a start has no such note
    const start = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: plan(OFF) }));
    assert.doesNotMatch((start.json().notes ?? []).join(' '), /the way back from this pause/);
});

test('what a START says about other plans includes the whitelist variant of the page\'s own dialogs: on accounts the page whitelists — a flag this tool cannot read — starting also pauses the other 全域 plans of the same 抖音号 in the other bid mode; the note printed right before a real start says so too', async () => {
    const preview = await go(['--id', A, '--to', 'on'], fresh('ok', { [A]: plan(OFF) }));
    assert.equal(preview.json().platformEffects.length, 1);
    const [effect] = preview.json().platformEffects;
    assert.match(effect, /Starting a 全域 plan can make the platform pause conflicting standard plans of the same 抖音号 and end 小店随心推 orders/, 'the default variant stays');
    assert.match(effect, /小店随心推订单将被终止，终止后不可恢复/);
    // the whitelist variant: the table's dialog (SwitchAdModal) and the detail header's both say it, each in its own words
    assert.match(effect, /hitLiveNobidAllowList \/ hitProductNobidAllowList/);
    assert.match(effect, /乘方投放时，受到互斥影响的放量投放-全域投放计划、标准投放计划将会暂停（如有）/);
    assert.match(effect, /also pauses the other 全域 plans of the same 抖音号 \(for a 推商品 plan: of the same 商品\) that run in the other bid mode, 控成本 or 放量/);
    assert.match(effect, /This tool reads and changes only the plans you name/);
    // a real start prints the same wording once, before the write goes out
    const real = await go(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: plan(OFF) }));
    assert.match(real.err, /note: Starting a 全域 plan can make the platform pause conflicting standard plans/);
    assert.match(real.err, /乘方投放时，受到互斥影响的放量投放-全域投放计划、标准投放计划将会暂停（如有）/, 'the note printed before the write carries the whitelist variant');
    // a pause says nothing of it (its own dialog is another one)
    const pause = await go(['--id', A, '--to', 'off'], fresh());
    assert.doesNotMatch(pause.json().platformEffects.join(' '), /受到互斥影响的放量投放/);
});

test('the warning a real START prints comes BEFORE the write is handed to the page (a record for whoever watches the terminal, not a gate: the tool asks nobody), only once the plans are known to be sent, and never for a pause', async () => {
    const run = async (argv, state) => {
        const events = [];
        const handler = platform(state);
        const factory = pageFactory((req) => { events.push(`${req.method} ${req.url.pathname}`); return handler(req); });
        const code = await main(['qianchuan', NAME, ...argv], {
            stdout: { write() {} }, stderr: { write: (s) => events.push(`ERR ${s.trim()}`) }, env: {},
            makeTransport: factory.make, commands: { qianchuan: { [NAME]: planSwitch } },
        });
        return { code, events };
    };
    const at = (events, re) => events.findIndex((e) => re.test(e));
    const start = await run(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: plan(OFF) }));
    assert.equal(start.code, 0, start.events.join('\n'));
    const note = at(start.events, /^ERR note: Starting a 全域 plan can make the platform pause conflicting standard plans/);
    assert.ok(note >= 0, start.events.join('\n'));
    assert.ok(at(start.events, new RegExp(`^POST ${PRECHECK_PATH}`)) < note, 'after the pre-check that decides which plans go out');
    assert.ok(note < at(start.events, new RegExp(`^POST ${OP_PATH}`)), 'before the write is handed to the page');
    // every plan refused by the pre-check: nothing is sent, so the start warning is not printed at all
    const refused = await run(['--id', A, '--to', 'on', '--execute'], fresh('ok', { [A]: plan(OFF) }, { precheck: { [A]: { availableType: 2 } } }));
    assert.equal(at(refused.events, /Starting a 全域 plan/), -1, refused.events.join('\n'));
    assert.equal(at(refused.events, new RegExp(`^POST ${OP_PATH}`)), -1);
    // a pause prints no start warning
    const pause = await run(['--id', A, '--to', 'off', '--execute'], fresh());
    assert.equal(at(pause.events, /Starting a 全域 plan/), -1);
});

test('DY_TRANSPORT never turns this write into an HTTP write: a real run with DY_TRANSPORT=http goes over the page transport (one made, one closed); --transport http is refused before anything is made', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', 'off', '--execute'], state, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().transport.kind, 'page');
    assert.equal(r.factory.made, 1);
    assert.equal(writes(r).length, 1);
    assert.equal(state.plans[A].adOptType, 1);
    const refused = await go(['--id', A, '--to', 'off', '--execute', '--transport', 'http'], fresh(), { env: { DY_TRANSPORT: 'http' }, expectMade: 0 });
    assert.equal(refused.code, 2);
    assert.match(refused.err, /--transport http is not available for this write command/);
    assert.deepEqual(refused.factory.sent, []);
});

test('the scope is said where the ids are asked for: the 全域推广 table\'s ids (qianchuan uni-campaigns); 标准推广 plans (qianchuan campaigns) are NOT covered — in the help and in the usage hint', async () => {
    const help = await go(['--help'], fresh(), { expectMade: 0 });
    const flat = help.out.replace(/\s+/g, ' ');
    assert.doesNotMatch(flat, /uni-campaigns \/ campaigns/, 'campaigns lists 标准推广 plans, whose own table requests were not read');
    assert.match(flat, /--id <id>\[,<id>…\] the plans' ids \(digits; at most 10 per run\) — the "id" of a row of qianchuan uni-campaigns/);
    assert.match(flat, /Scope: the requests are the 全域推广 plan table's own\. Plans of the 标准推广 table \(qianchuan campaigns\) are NOT covered/);
    assert.match(flat, /a plan's detail has no field that tells the two kinds apart, so this command cannot refuse such an id for you/);
    const hint = await go(['--to', 'off'], fresh(), { expectMade: 0 });
    assert.equal(hint.code, 2);
    assert.match(hint.err, /uni-campaigns \(全域推广 plans; 标准推广 plans are not covered\)/);
    assert.doesNotMatch(hint.err, /uni-campaigns \/ campaigns/);
});

test('--help says what the command is: the platform function, a pause is not a delete, the request and its grade, the pre-check, the blocks, what a start does to other plans, the availability levels, no HTTP', async () => {
    const r = await go(['--help'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan plan-switch — start or pause plans: turn each plan's own on\/off switch \(WRITE: a preview unless --execute\)/);
    assert.match(r.out, /POST \/ad\/api\/pmc\/v1\/batch_update_operation/);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /Platform function: the switch of a plan row in the 全域推广 plan table \(one plan\) or its batch bar 开启 \/ 暂停 \(two to ten plans\)\. This is a start or a pause; a plan is NOT deleted \(qianchuan plan-delete deletes\)/);
    assert.match(flat, /Availability: registered and previewable; execution path implemented and verified OFFLINE .* Run for real \(authorized runs, each on test objects this tool had made itself and each read back; the section of docs\/VALIDATION\.md that records an item is named after it\): pausing one future-scheduled test plan \(控成本 and 放量: sections 21, 23, 33\), pausing two plans in one request \(section 21\), starting one future-scheduled 控成本 test plan \(the platform's pre-check passed and the plan read on: section 21\), pausing a 放量 test plan that had been on for three hours without spend \(section 37\), starting and pausing one future-scheduled 商品乘方 test plan \(the pre-check passed, the plan read on and 不在投放时段, no other plan changed: section 57\)\. Not run for real: a start or a pause of a plan with spend, a start of a 放量 plan, a 推直播间 plan, more than two plans in one request, the asynchronous path for more than ten plans, and two or more 商品乘方 plans in one request\. See docs\/QIANCHUAN-CRUD\.md\./);
    assert.doesNotMatch(flat, /Other variants remain unverified|An authorized real test on 2026-09-30 independently verified/, 'the 2026-09-30 sentence was overtaken by the runs of sections 21 to 44');
    assert.match(flat, /Request-source evidence: the request is grade B/);
    assert.match(flat, /Before a START the platform's own pre-check is asked for every plan the start would write — 推商品 and 推直播间 plans alike/);
    assert.match(flat, /for 推直播间 plans it asks it only on the plan detail header and only where its whitelist flag is set \(a flag this tool cannot read\)/);
    assert.match(flat, /the plan table's batch bar asks it for none/);
    assert.match(flat, /A 推直播间 plan the platform flags as having invalid materials .* is blocked for a start the same way/);
    assert.doesNotMatch(flat, /pre-check is asked for 推商品 plans/, 'the page also asks it for 推直播间 plans on its detail header');
    assert.match(flat, /any other code \(.*Frozen.*SystemDisable\) is shown as unknown and is NOT written to: the plan is blocked \(FAILED, nothing sent\)/);
    // the platform's own lock is a block: the page disables the switch for such a plan, so no request the page never builds is sent for it
    assert.match(flat, /The platform's own lock on a plan's switch \(operation\.optStatusOperation\.editable false, with its reason\) BLOCKS the plan: the plan table disables the switch for it/);
    assert.match(flat, /a lock that is not stated \(no flag\) is not a lock/);
    assert.match(flat, /a plan that already reads the requested switch needs no write, so it is NO_CHANGE_NEEDED whatever its lock/);
    assert.doesNotMatch(flat, /is shown in "state" and is not enforced/);
    assert.match(flat, /so is a plan that reads as deleted, in either direction/);
    assert.match(flat, /the whitelist variant of the page's dialogs/);
    assert.match(flat, /STARTING a 全域 plan makes the platform pause conflicting standard plans of the same 抖音号 and end 小店随心推 orders/);
    assert.match(flat, /HTTP writes have never been verified/);
    assert.match(flat, /Restore: the same command with --to/);
    assert.match(flat, /The way back from a PAUSE is a START: it is a start like any other — the platform's pre-check is asked again .* not a clean undo/);
    assert.match(flat, /关闭后，该抖音号下同商品的其他推商品计划投放需手动恢复（包括：全域投放、标准投放），小店随心推订单终止后不可恢复/, 'the page\'s pause dialog, with its 小店随心推 clause');
    // the transport block of a WRITE: page only, no http and no session options offered
    assert.match(flat, /--transport <t> page \(the only one a write has\)/);
    assert.doesNotMatch(r.out, /--session-file|--session-from|sent by this process with the cookies|with --transport http/);
    assert.match(flat, /--expect-shop-id <n> who this session must be/, 'the identity precheck flags stay');
    assert.doesNotMatch(flat, /STAGED|not registered/i);
});

// ---- several 千川 tabs on different advertiser accounts (G4-02) ----------------------------------------------------------------------------------------

test('G4-02: with 千川 tabs open on two different accounts and no --aavid, a write (and its preview, a dry run of the same command line) is refused before anything is sent; --aavid names the account and the write goes on', async () => {
    const tabs = { candidates: 2, accounts: 2 };
    for (const argv of [['--id', A, '--to', 'off', '--execute'], ['--id', A, '--to', 'off']]) {
        const r = await go(argv, fresh(), { tabs });
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, /2 千川 tabs are open on 2 different advertiser accounts, so the account this write acts as would be decided by whichever tab the browser lists first; nothing was sent/);
        assert.match(r.err, /hint: Pass --aavid <the account> to say which one/);
        assert.deepEqual(r.seen, [], `${argv.join(' ')}: not a request reached the platform`);
        assert.doesNotMatch(r.err + r.out, new RegExp(`${AAVID}|${OTHER_AAVID}`));
    }
    // --aavid is the caller's word: the write goes out as that account
    const pinned = await go(['--id', A, '--to', 'off', '--execute', '--aavid', OTHER_AAVID], fresh(), { tabs });
    assert.equal(pinned.code, 0, pinned.err);
    assert.deepEqual(writes(pinned)[0].query, { aavid: OTHER_AAVID, gfversion: GFVERSION });
    // two tabs on the SAME account (the home page and a Tools page), or one tab: the common case is untouched
    for (const same of [{ candidates: 2, accounts: 1 }, null]) {
        const r = await go(['--id', A, '--to', 'off', '--execute'], fresh(), { tabs: same });
        assert.equal(r.code, 0, r.err);
        assert.equal(writes(r).length, 1);
    }
});
