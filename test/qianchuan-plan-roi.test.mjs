import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planRoi from '../src/commands/qianchuan/plan-roi.mjs';
import { blockReasons, canonicalDecimal, parseRoi, roiBody, roiText, sortedCostItems } from '../src/commands/qianchuan/plan-roi.mjs';
import { planStateFrom } from '../src/commands/qianchuan/plan-state.mjs';
import {
    A, AAVID, B, C, DELETED, DETAIL_PATH, GFVERSION, OFF, OTHER_AAVID, OTHER_SHOP, ROI_PATH, SHOP, assertSignedPost, detailOf, fresh, item, makeGo, noSecrets,
    pageFactory, plan, platform, raw, runCommand, writesOf,
} from './qianchuan-plan-helpers.mjs';

// The write `qianchuan plan-roi`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page transport, the
// goal's format and bounds at their edges, and the request FIDELITY check — the request the command builds equals, literally, the one the
// plan table's inline ROI cell builds (uni-pmc index~32 @36087 `eF`: POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi,
// { UpdateRoi2Infos: [{ value, ID, deepExternalAction, OverallROICostItems }] }, aavid and gfversion in the QUERY only). The plans here are
// 控成本 plans (smartBidType 0) with an ROI goal; the fixture's default plan is a 放量 plan, which has none. Every id and number is made up.

const NAME = 'plan-roi';
const go = makeGo(planRoi, NAME);
const writes = writesOf;
const roiPlan = (over = {}) => plan({ smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, ...over });
const freshRoi = (write = 'ok', extra = {}) => fresh(write, { [A]: roiPlan(), [B]: roiPlan({ name: '测试计划B', ecpRoi2Goal: 3.75 }) }, extra);
const bodyOf = (id, value, action = 576, items = []) => ({ UpdateRoi2Infos: [{ value, ID: id, deepExternalAction: action, OverallROICostItems: items }] });

test('canonicalDecimal: a plain decimal in canonical form (no sign, exponent, spaces or leading zero; no trailing decimal zeros); a finite number is its shortest text', () => {
    for (const [v, text] of [['2.5', '2.5'], ['2.50', '2.5'], ['2.000', '2'], ['0', '0'], ['0.05', '0.05'], ['10', '10'], [2.5, '2.5'], [3, '3'], [0.01, '0.01'], ['100.10', '100.1'], ['1234567.891', '1234567.891']]) {
        assert.equal(canonicalDecimal(v), text, String(v));
    }
    for (const bad of ['', ' 2.5', '2.5 ', '-2.5', '+2.5', '1e3', '1E3', '0x1', '02', '2.', '.5', '2,5', 'abc', '２.５', null, undefined, true, {}, [], NaN, Infinity, 1e21, 1e-7, 10n]) {
        assert.equal(canonicalDecimal(bad), null, String(bad));
    }
});

test('parseRoi: plain digits, at most two decimals, at least 0.01 and below 10000 — each at its boundary; a baseline takes more decimals and no bounds', () => {
    const ok = (v, o = {}) => parseRoi(v, { label: '--to', ...o });
    assert.deepEqual(ok('2.6'), { text: '2.6', hundredths: 260, number: 2.6 });
    assert.deepEqual(ok('3'), { text: '3', hundredths: 300, number: 3 });
    assert.deepEqual(ok('0.01'), { text: '0.01', hundredths: 1, number: 0.01 });
    assert.deepEqual(ok('9999.99'), { text: '9999.99', hundredths: 999999, number: 9999.99 });
    assert.deepEqual(ok('2.60'), { text: '2.6', hundredths: 260, number: 2.6 }, '2.60 is 2.6');
    assert.deepEqual(ok('2.500'), { text: '2.5', hundredths: 250, number: 2.5 }, 'a trailing zero is not a third decimal');
    assert.equal(ok(2.6).number, 2.6);
    assert.equal(ok(3.25).text, '3.25');
    for (const bad of ['0', '0.00', '0.001', '10000', '10000.00', '10000.01', '99999', '-1', '+2', ' 2', '2 ', '1e3', '2.', '.5', '02', 'abc', '', '2.555', '3.141', '2,5']) {
        assert.throws(() => ok(bad), /must be|decimals|at least 0\.01|below 10000/, JSON.stringify(bad));
    }
    for (const bad of [0, -1, 10000, 1e21, 1e-7, NaN, Infinity, 0.1 + 0.2, true, null, undefined, {}, []]) assert.throws(() => ok(bad), /must be|decimals|at least 0\.01|below 10000/, String(bad));
    assert.throws(() => ok('9'.repeat(200)), /below 10000|plain digits/);
    // a baseline (--from): up to six decimals, zero allowed, no upper bound, never rounded
    const from = (v) => parseRoi(v, { label: '--from', maxDecimals: 6, bounded: false });
    assert.equal(from('2.123456').text, '2.123456');
    assert.equal(from('2.123456').hundredths, null, 'not a whole number of hundredths');
    assert.equal(from('0').text, '0');
    assert.equal(from('20000').text, '20000');
    assert.throws(() => from('2.1234567'), /has 7 decimals; at most 6/);
    // a baseline that no JSON number can hold exactly is refused, not rounded into another value
    for (const big of ['12345678901234567890', '9007199254740993', '123456789.123456789']) assert.throws(() => from(big), /decimals|cannot be written exactly as a JSON number/, big);
    assert.throws(() => from('12345678901234567890'), /cannot be written exactly as a JSON number/);
    assert.equal(from('9007199254740991').text, '9007199254740991');
    assert.throws(() => from('-1'), /plain digits/);
    // the label is in the message
    assert.throws(() => parseRoi('x', { label: 'agreement target 5: "to"' }), /agreement target 5: "to" must be plain digits/);
});

test('roiText reads the goal as canonical text — a number or a plain decimal text — null for a plan without one, SCHEMA_MISMATCH for anything else', () => {
    const s = (ecpRoi2Goal) => planStateFrom(detailOf(A, roiPlan({ ecpRoi2Goal })), A, 'x');
    assert.equal(roiText(s(2.5), 'x'), '2.5');
    assert.equal(roiText(s('2.50'), 'x'), '2.5');
    assert.equal(roiText(s(3), 'x'), '3');
    assert.equal(roiText(s(12.345), 'x'), '12.345');
    assert.equal(roiText(s(null), 'x'), null);
    const noGoal = detailOf(A, roiPlan());
    delete noGoal.data.adDetailInfo.ecpRoi2Goal;
    assert.equal(roiText(planStateFrom(noGoal, A, 'x'), 'x'), null);
    for (const bad of [true, 'abc', '-2.5', '1e3', { a: 1 }, [1], 1e21]) assert.throws(() => roiText(s(bad), 'x'), /SCHEMA_MISMATCH.*"ecpRoi2Goal"/, String(JSON.stringify(bad)));
});

test('sortedCostItems is the cell\'s `eW`: a copy of the plan\'s list, ascending by number (not by text); absent is []; a non-integer makes it null', () => {
    const st = (overallRoiCostItems) => planStateFrom(detailOf(A, roiPlan({ overallRoiCostItems })), A, 'x');
    assert.deepEqual(sortedCostItems(st([30, 5, 12])), [5, 12, 30]);
    assert.deepEqual(sortedCostItems(st([10, 9, 100, 1])), [1, 9, 10, 100], 'numeric order, not text order');
    assert.deepEqual(sortedCostItems(st([])), []);
    assert.deepEqual(sortedCostItems(st(undefined)), []);
    for (const bad of [[1.5], ['3'], [null], [1, 'x'], [true]]) assert.equal(sortedCostItems(st(bad)), null, JSON.stringify(bad));
    const original = [3, 1, 2];
    const state = st(original);
    sortedCostItems(state);
    assert.deepEqual(state.overallRoiCostItems, [3, 1, 2], 'the plan\'s own list is not sorted in place');
    const notList = detailOf(A, roiPlan());
    notList.data.adDetailInfo.overallRoiCostItems = { 0: 1 };
    assert.throws(() => planStateFrom(notList, A, 'x'), /SCHEMA_MISMATCH.*overallRoiCostItems/);
});

test('roiBody is the cell\'s request body: one element with value, ID, deepExternalAction and OverallROICostItems in that order; its inputs are checked', () => {
    assert.equal(JSON.stringify(roiBody({ id: A, value: 2.6, deepExternalAction: 576, costItems: [1, 5] })), `{"UpdateRoi2Infos":[{"value":2.6,"ID":"${A}","deepExternalAction":576,"OverallROICostItems":[1,5]}]}`);
    assert.deepEqual(Object.keys(roiBody({ id: A, value: 3, deepExternalAction: 1, costItems: [] }).UpdateRoi2Infos[0]), ['value', 'ID', 'deepExternalAction', 'OverallROICostItems']);
    for (const bad of [{ id: 1 }, { value: '2.6' }, { value: NaN }, { deepExternalAction: '576' }, { deepExternalAction: 1.5 }, { costItems: null }, { costItems: 'x' }]) {
        assert.throws(() => roiBody({ id: A, value: 2.6, deepExternalAction: 576, costItems: [], ...bad }), /needed/, JSON.stringify(bad));
    }
});

test('blockReasons: a ROI goal exists only on a 控成本 plan that has one, with an integer deepExternalAction and integer cost items, and is not deleted', () => {
    const b = (over) => blockReasons(planStateFrom(detailOf(A, roiPlan(over)), A, 'x'), 'x');
    assert.deepEqual(b({}), []);
    assert.deepEqual(b({ ...OFF }), [], 'the switch has nothing to do with it');
    assert.match(b({ smartBidType: 7 }).join(), /not a 控成本 plan \(smartBidType 7\).*a 放量 plan has no ROI goal/);
    assert.match(b({ smartBidType: 9 }).join(), /smartBidType 9/);
    assert.match(b({ ecpRoi2Goal: null }).join(), /carries no ecpRoi2Goal/);
    assert.match(b(DELETED).join(), /reads as deleted \(adDeliveryType 4\)/);
    assert.match(b({ deepExternalAction: null }).join(), /no integer deepExternalAction/);
    assert.match(b({ deepExternalAction: '576' }).join(), /no integer deepExternalAction/);
    assert.match(b({ overallRoiCostItems: [1.5] }).join(), /not an integer/);
    const noBid = detailOf(A, roiPlan());
    delete noBid.data.adDetailInfo.smartBidType;
    assert.match(blockReasons(planStateFrom(noBid, A, 'x'), 'x').join(), /smartBidType missing/);
    // each condition is its own block: a deleted 放量 plan carries both
    assert.equal(b({ ...DELETED, smartBidType: 7 }).length, 2);
});

test('a preview reads the plan and writes nothing: one GET, the current goal and the requested one, the request the inline cell would send, the exact value beside it', async () => {
    const r = await go(['--id', A, '--to', '2.6'], freshRoi());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${DETAIL_PATH}`]);
    assert.deepEqual(writes(r), []);
    assert.deepEqual(r.state.bodies, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['2.5', '2.6', 'PREVIEW']);
    assert.equal(res.command, 'plan-roi');
    assert.deepEqual(res.request, { method: 'POST', path: ROI_PATH, query: { aavid: '<digits>', gfversion: GFVERSION }, body: bodyOf(A, 2.6) });
    assert.deepEqual(res.requested, [{ id: A, roi: '2.6', value: 2.6 }]);
    assert.deepEqual(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.equal(res.evidence.dataSeen, true);
    assert.deepEqual(res.state.map((s) => [s.id, s.roi, s.smartBidType, s.deepExternalAction, s.costItems, s.deleted, s.roiEditable, s.roiLockedBecause]), [[A, '2.5', 0, 576, [], false, true, null]]);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('a preview of a plan already at the requested goal says so and shows no request (2.50 is 2.5)', async () => {
    for (const to of ['2.5', '2.50']) {
        const r = await go(['--id', A, '--to', to], freshRoi());
        assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED', to);
        assert.equal(r.json().request, undefined);
        assert.equal(r.json().evidence, null);
        assert.deepEqual(r.json().requested, []);
    }
    const real = await go(['--id', A, '--to', '2.5', '--execute'], freshRoi());
    assert.equal(real.code, 0, real.err);
    assert.deepEqual(writes(real), []);
    assert.equal(real.json().platformWrites, 0);
});

test('change an ROI goal for real, with the identity check first: identity, state, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, and the way back', async () => {
    const state = freshRoi();
    const r = await go(['--id', A, '--to', '2.6', '--from', '2.5', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /ad/api/v1/account/user/info', `GET ${DETAIL_PATH}`, `GET ${DETAIL_PATH}`, `POST ${ROI_PATH}`, `GET ${DETAIL_PATH}`,
    ]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.equal(state.plans[A].ecpRoi2Goal, 2.6);
    assert.equal(state.plans[B].ecpRoi2Goal, 3.75, 'the other plan is untouched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, '2.6');
    assert.match(item(r).detail, /Checked unchanged: name, budget, budgetMode, budgetModeView, smartBidType, deepExternalAction, adOptType/);
    assert.match(item(r).detail, /Expected change also observed: modifyTime: 1789500000 -> 1789500999/);
    assert.deepEqual(res.restore, [{ targetId: A, to: '2.5', from: '2.6' }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.answer.isAsync, false);
    assert.equal(res.answer.results, 1);
    noSecrets(r);
});

test('THE REQUEST FIDELITY: what is sent equals, literally, the request derived from the page code — method, path, signed headers, query, the one element with value, ID, deepExternalAction and the sorted cost items', async () => {
    const r = await go(['--id', A, '--to', '2.6', '--execute'], fresh('ok', { [A]: roiPlan({ overallRoiCostItems: [30, 5, 12], deepExternalAction: 6 }), [B]: roiPlan() }));
    assert.equal(r.code, 0, r.err);
    const [w] = writes(r);
    assert.equal(writes(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, ROI_PATH);
    assert.equal(ROI_PATH, '/ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi', 'bL "/ad/api/pmc/v1" + "/uni-promotion/ad/update_uni_promotion_roi"');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedPost(w);
    assert.equal(w.body, JSON.stringify(bodyOf(A, 2.6, 6, [5, 12, 30])));
    const sent = JSON.parse(w.body);
    assert.deepEqual(Object.keys(sent), ['UpdateRoi2Infos']);
    assert.deepEqual(Object.keys(sent.UpdateRoi2Infos[0]), ['value', 'ID', 'deepExternalAction', 'OverallROICostItems']);
    assert.equal(typeof sent.UpdateRoi2Infos[0].value, 'number', 'the goal travels as a number');
    assert.equal(typeof sent.UpdateRoi2Infos[0].ID, 'string');
    assert.equal(sent.aavid, undefined, 'the account is in the query only');
    assert.equal(sent.OptType, undefined, 'the inline cell sends no OptType');
    // the goal is written as typed, whatever the decimals
    for (const [to, value] of [['3', 3], ['0.01', 0.01], ['9999.99', 9999.99], ['3.25', 3.25], ['12.3', 12.3]]) {
        const one = await go(['--id', A, '--to', to, '--execute'], freshRoi());
        assert.equal(one.code, 0, `${to}: ${one.err}`);
        assert.equal(JSON.parse(writes(one)[0].body).UpdateRoi2Infos[0].value, value, to);
        assert.equal(one.state.plans[A].ecpRoi2Goal, value, to);
    }
    const named = await go(['--id', A, '--to', '2.6', '--execute', '--aavid', OTHER_AAVID], freshRoi());
    assert.deepEqual(writes(named)[0].query, { aavid: OTHER_AAVID, gfversion: GFVERSION });
    assert.equal(writes(named)[0].body.includes(OTHER_AAVID), false);
    const preview = await go(['--id', A, '--to', '2.6'], freshRoi());
    assert.deepEqual(preview.json().request.body, bodyOf(A, 2.6));
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once, and still goes out', async () => {
    const state = freshRoi('ok', { shop: OTHER_SHOP });
    const r = await go(['--id', A, '--to', '2.6', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.plans[A].ecpRoi2Goal, 2.5);
    const plain = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
});

test('the approved current goal: --from 2.50 is 2.5, six decimals are exact, a plan that no longer reads it is STATE_CONFLICT and nothing is sent, a goal that moves between the read and the write is caught', async () => {
    const ok = await go(['--id', A, '--to', '2.6', '--from', '2.50', '--execute'], freshRoi());
    assert.equal(ok.code, 0, ok.err);
    const drift = await go(['--id', A, '--to', '2.6', '--from', '2.500001', '--execute'], freshRoi());
    assert.equal(drift.code, 1);
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.match(item(drift).detail, /approved baseline was 2\.500001, but this target currently reads 2\.5/);
    assert.deepEqual(writes(drift), []);
    const preview = await go(['--id', A, '--to', '2.6', '--from', '2'], freshRoi());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    const moved = freshRoi();
    let reads = 0;
    moved.readBroken = (id) => { reads += 1; return detailOf(id, roiPlan({ ecpRoi2Goal: reads >= 2 ? 2.7 : 2.5 })); };
    const late = await go(['--id', A, '--to', '2.6', '--from', '2.5', '--execute'], moved);
    assert.equal(late.code, 1);
    assert.match(item(late).detail, /state changed after approval \(approved 2\.5, now 2\.7\)/);
    assert.deepEqual(writes(late), []);
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms the goal did not change, ONE write', async () => {
    const state = freshRoi('refuse');
    const r = await go(['--id', A, '--to', '2.6', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(writes(r).length, 1);
    assert.equal(state.plans[A].ecpRoi2Goal, 2.5);
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
});

test('the platform fails the plan by name (flag false with its words): FAILED, the goal unchanged, exit 1', async () => {
    const state = freshRoi('partial');
    const r = await go(['--id', A, '--to', '2.6', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /^计划状态不允许操作/);
    assert.equal(state.plans[A].ecpRoi2Goal, 2.5);
    assert.equal(writes(r).length, 1);
});

test('an unnamed failure, a lost answer, an empty 200, an accepted-but-ignored write, a missing results list, a stranger, an id above 2^53, and anomalies: each is the outcome the evidence earns', async () => {
    const unnamed = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi('unnamed'));
    assert.equal(item(unnamed).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(unnamed.json().overall, 'UNCERTAIN');
    assert.match(unnamed.err, /系统繁忙/);
    const lost = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi('lost'));
    assert.equal(lost.state.plans[A].ecpRoi2Goal, 2.6);
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(writes(lost).length, 1);
    assert.deepEqual(lost.json().restore, [{ targetId: A, to: '2.5', from: '2.6' }]);
    const empty = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    for (const mode of ['noresults', 'emptyresults']) {
        const r = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi(mode));
        assert.equal(r.code, 0, `${mode}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', mode);
    }
    const stranger = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi('stranger'));
    assert.equal(item(stranger).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(stranger.json().anomalies.join('; '), /which was not a target of this write/);
    const big = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi('bignum'));
    assert.match(item(big).detail, /could not be read|too large to be read exactly/);
    assert.notEqual(item(big).outcome, 'VERIFIED_SUCCESS');
    for (const [mode, words] of [['notlist', /results is present but is not a list/], ['nullrow', /not an object/], ['flagtext', /neither true nor false/], ['flagerror', /flag true and also carries an error/], ['asynctext', /isAsync is present but is not true or false/]]) {
        const r = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi(mode));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(r.json().anomalies.join('; '), words, mode);
        assert.notEqual(r.json().overall, 'VERIFIED', mode);
    }
});

test('an asynchronous answer (isAsync true, a task id, no results) acknowledges nobody: the read-back still shows the old goal — ACCEPTED_UNVERIFIED, exit 1, a note, the task in the answer summary', async () => {
    const state = freshRoi('async');
    const r = await go(['--id', A, '--to', '2.6', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(state.plans[A].ecpRoi2Goal, 2.5);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(r.json().answer, { isAsync: true, taskId: '7300000000000000001', results: null });
    assert.match(r.err, /processes this ROI change asynchronously \(isAsync true\)/);
    assert.deepEqual(r.json().restore, [{ targetId: A, to: '2.5', from: '2.6' }]);
});

test('a wall in the write\'s answer: exit 76, INDETERMINATE, the write was sent; the login words: exit 77; the page could not start the request: FAILED notSent', async () => {
    const wall = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), `POST ${ROI_PATH}`);
    const login = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi('login'));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    const state = freshRoi();
    const factory = pageFactory((req) => (req.url.pathname === ROI_PATH ? raw({ sent: false, error: 'could not create the request' }) : platform(state)(req)));
    const r = await runCommand(['--id', A, '--to', '2.6', '--execute'], planRoi, NAME, factory);
    assert.equal(r.code, 1);
    assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.equal(r.json().items[0].notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(factory.closed, factory.made);
});

test('the write changes something it was not asked to (the budget): CHANGED_WITH_SIDE_EFFECT, exit 1', async () => {
    const r = await go(['--id', A, '--to', '2.6', '--execute'], freshRoi('sideeffect'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /budget: 9900000 -> 1234500/);
});

test('a plan with no ROI goal (a 放量 plan, no ecpRoi2Goal), no integer deepExternalAction, odd cost items, or that reads as deleted is BLOCKED: shown, FAILED and never sent', async () => {
    const cases = [
        [plan(), /not a 控成本 plan \(smartBidType 7\)/], [roiPlan({ ecpRoi2Goal: null }), /carries no ecpRoi2Goal/], [roiPlan(DELETED), /reads as deleted/],
        [roiPlan({ deepExternalAction: null }), /no integer deepExternalAction/], [roiPlan({ overallRoiCostItems: [1.5] }), /not an integer/],
    ];
    for (const [p, words] of cases) {
        const state = fresh('ok', { [A]: p, [B]: roiPlan() });
        const preview = await go(['--id', A, '--to', '2.6'], state);
        assert.equal(item(preview).blocked, true, String(words));
        assert.match(item(preview).detail, words);
        assert.equal(preview.json().request, undefined);
        const r = await go(['--id', A, '--to', '2.6', '--execute'], state);
        assert.equal(r.code, 1, String(words));
        assert.equal(item(r).outcome, 'FAILED');
        assert.equal(item(r).notSent, true);
        assert.deepEqual(writes(r), []);
        assert.equal(r.json().platformWrites, 0);
    }
});

test('a plan that is blocked is never "already at the requested goal": a 放量 plan that carries an ecpRoi2Goal, and a deleted 控成本 plan, whose goal NUMBER equals the request are FAILED with their reason, and in a preview they are blocked — never NO_CHANGE_NEEDED; a plan that cannot be REQUESTED but already has the goal needs no request', async () => {
    for (const [p, words] of [[plan({ smartBidType: 7, ecpRoi2Goal: 2.5 }), /not a 控成本 plan \(smartBidType 7\)/], [roiPlan(DELETED), /reads as deleted/]]) {
        const label = String(words);
        const state = fresh('ok', { [A]: p });
        const preview = await go(['--id', A, '--to', '2.5'], state);
        assert.equal(item(preview).blocked, true, label);
        assert.notEqual(item(preview).outcome, 'NO_CHANGE_NEEDED', label);
        assert.match(item(preview).detail, words, label);
        assert.doesNotMatch(item(preview).detail, /already at the requested value/, label);
        assert.equal(preview.json().request, undefined, label);
        const r = await go(['--id', A, '--to', '2.5', '--execute'], state);
        assert.equal(r.code, 1, label);
        assert.equal(item(r).outcome, 'FAILED', label);
        assert.equal(item(r).notSent, true, label);
        assert.match(item(r).detail, words, label);
        assert.deepEqual(writes(r), [], label);
        assert.equal(r.json().overall, 'FAILED', label);
    }
    // the request cannot be built as the page builds it (no integer deepExternalAction), but there is nothing to request: the goal is already the one asked for
    const same = await go(['--id', A, '--to', '2.5', '--execute'], fresh('ok', { [A]: roiPlan({ deepExternalAction: null }) }));
    assert.equal(same.code, 0, same.err);
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writes(same), []);
});

test('the platform\'s own lock on the goal (operation.roi2GoalOperation.editable false, with its reason) BLOCKS the plan — the page\'s ROI cell is not editable for it and its batch dialog filters it out: shown, FAILED and never sent; another lock is not this one; an unknown lock is not a lock; a locked plan that already has the goal needs nothing', async () => {
    const LOCKED = { roiEditable: false, roiLockMessage: '计划审核中，暂不可修改ROI' };
    const state = fresh('ok', { [A]: roiPlan(LOCKED), [B]: roiPlan() });
    const preview = await go(['--id', A, '--to', '2.6'], state);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).blocked, true);
    assert.equal(item(preview).outcome, 'PREVIEW');
    assert.match(item(preview).detail, /blocked \(the platform locks the ROI goal edit of this plan \(operation\.roi2GoalOperation\.editable false: 计划审核中，暂不可修改ROI\)/);
    assert.match(item(preview).detail, /the plan table disables it for such a plan/);
    assert.equal(preview.json().request, undefined, 'a plan that would not be sent has no request in the preview');
    assert.deepEqual(preview.json().state.map((s) => [s.roiEditable, s.roiLockedBecause]), [[false, '计划审核中，暂不可修改ROI']], 'the lock is still shown');
    const r = await go(['--id', A, '--to', '2.6', '--execute'], state);
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.match(item(r).detail, /blocked \(the platform locks the ROI goal edit of this plan.*nothing was sent for it/);
    assert.deepEqual(writes(r), []);
    assert.deepEqual(state.bodies, []);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(state.plans[A].ecpRoi2Goal, 2.5, 'the locked plan is untouched');
    assert.deepEqual(r.json().restore, []);
    // another lock is not this one: a locked switch or budget edit does not stop an ROI change
    const others = fresh('ok', { [A]: roiPlan({ editable: false, lockMessage: '开关锁', budgetEditable: false, budgetLockMessage: '预算锁' }) });
    const passed = await go(['--id', A, '--to', '2.6', '--execute'], others);
    assert.equal(passed.code, 0, passed.err);
    assert.equal(item(passed).outcome, 'VERIFIED_SUCCESS');
    // a lock nobody stated (the flag is null: unknown) is not a lock: the platform decides
    const free = await go(['--id', A, '--to', '2.6', '--execute'], fresh('ok', { [A]: roiPlan({ roiEditable: null }) }));
    assert.equal(free.code, 0, free.err);
    assert.equal(free.json().state[0].roiEditable, null);
    assert.equal(writes(free).length, 1);
    // a lock only stops a WRITE: a plan that already has the goal needs none — NO_CHANGE_NEEDED, not a failure
    const already = await go(['--id', A, '--to', '2.5', '--execute'], fresh('ok', { [A]: roiPlan(LOCKED) }));
    assert.equal(already.code, 0, already.err);
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(already).blocked, false);
    assert.deepEqual(writes(already), []);
});

test('the platform\'s lock reason is platform text and is masked like the rest: an account or shop id it repeats never reaches the output — stdout, stderr or a block\'s detail — and the plan\'s own id does', async () => {
    const said = `账户${AAVID}已冻结，店铺${SHOP}，计划${A}`;
    const masked = `账户<digits>已冻结，店铺<digits>，计划${A}`;
    for (const extra of [[], ['--execute']]) {
        const r = await go(['--id', A, '--to', '2.6', ...extra], fresh('ok', { [A]: roiPlan({ roiEditable: false, roiLockMessage: said }) }));
        noSecrets(r);
        assert.equal(r.json().state[0].roiLockedBecause, masked, extra.join());
        assert.ok(item(r).detail.includes(masked), item(r).detail);
    }
});

test('a goal that is not a plain decimal, and an answer that is ANOTHER plan\'s detail, are SCHEMA_MISMATCH before any write; after the write the read-back that cannot be trusted verifies nothing', async () => {
    for (const bad of [true, 'lots', { a: 1 }]) {
        const state = freshRoi();
        state.readBroken = (id) => { const j = detailOf(id, roiPlan()); j.data.adDetailInfo.ecpRoi2Goal = bad; return j; };
        const r = await go(['--id', A, '--to', '2.6', '--execute'], state);
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH.*"ecpRoi2Goal"/);
        assert.deepEqual(writes(r), []);
    }
    const other = freshRoi();
    other.readBroken = () => detailOf(B, roiPlan({ name: '测试计划B' }));
    const r = await go(['--id', A, '--to', '2.6', '--execute'], other);
    assert.match(r.err, /SCHEMA_MISMATCH.*not the plan asked for/);
    assert.deepEqual(writes(r), []);
    const later = freshRoi();
    let reads = 0;
    later.readBroken = (id) => { reads += 1; return reads === 1 ? detailOf(id, roiPlan()) : detailOf(B, roiPlan({ name: '测试计划B', ecpRoi2Goal: 2.6 })); };
    const w = await go(['--id', A, '--to', '2.6', '--execute'], later);
    assert.equal(writes(w).length, 1);
    assert.equal(item(w).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(w).detail, /verification read failed: .*not the plan asked for/);
    const unknown = await go(['--id', C, '--to', '2.6', '--execute'], freshRoi());
    assert.match(unknown.err, /PLATFORM_ERROR.*计划不存在/);
});

test('the way back: a run\'s restore, written as an agreement, is accepted and executed by the same command; a goal with more than two decimals gets no restore entry, and says so', async () => {
    const state = freshRoi();
    const first = await go(['--id', A, '--to', '2.6', '--from', '2.5', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const back = path.join(dir, 'back.json');
    fs.writeFileSync(back, JSON.stringify({ targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }));
    const undone = await go(['--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(state.plans[A].ecpRoi2Goal, 2.5, 'restored');
    assert.deepEqual(undone.json().restore, [{ targetId: A, to: '2.6', from: '2.5' }]);
    const already = await go(['--agreement', back, '--execute'], state);
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    state.plans[A].ecpRoi2Goal = 4.2;
    const stale = await go(['--agreement', back, '--execute'], state);
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.deepEqual(writes(stale), []);
    const odd = fresh('ok', { [A]: roiPlan({ ecpRoi2Goal: 2.345 }), [B]: roiPlan() });
    const r = await go(['--id', A, '--to', '3', '--execute'], odd);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).currentValue, '2.345');
    assert.deepEqual(r.json().restore, []);
    assert.equal(item(r).restore ?? null, null);
    assert.match(r.json().notes.join(), /no restore entry for 1000000000000000001: the ROI goal it read before has more than two decimals/);
});

test('a goal the detail carries as text ("2.50") reads as 2.5, and a write to 2.5 is then no change', async () => {
    const state = fresh('ok', { [A]: roiPlan({ ecpRoi2Goal: '2.50' }), [B]: roiPlan() });
    const r = await go(['--id', A, '--to', '2.5'], state);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r).currentValue, '2.5');
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const write = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); return f; };
    const two = write('two.json', { targets: [{ id: A, to: 2.6 }, { id: B, to: 2.7 }] });
    const badTo = write('badto.json', { targets: [{ id: A, to: 'high' }] });
    const zero = write('zero.json', { targets: [{ id: A, to: 0 }] });
    const big = write('big.json', { targets: [{ id: A, to: 10000 }] });
    const bool = write('bool.json', { targets: [{ id: A, to: true }] });
    const badFrom = write('badfrom.json', { targets: [{ id: A, to: 2.6, from: '-1' }] });
    const ok = write('ok.json', { targets: [{ id: A, to: 2.6 }] });
    const cases = [
        [[], '--id is required'], [['--id', A], '--to is required'], [['--to', '2.6'], '--id is required'],
        [['--id', 'abc', '--to', '2.6'], 'not an id'], [['--id', `${A},${B}`, '--to', '2.6'], 'at most 1'], [['--id', 'constructor', '--to', '2.6'], 'not an id'],
        [['--id', A, '--to', '0'], '--to must be at least 0.01'], [['--id', A, '--to', '10000'], '--to must be below 10000'], [['--id', A, '--to', '-2'], '--to must be plain digits'],
        [['--id', A, '--to', '1e3'], '--to must be plain digits'], [['--id', A, '--to', ' 2.6'], '--to must be plain digits'], [['--id', A, '--to', '2.555'], '--to has 3 decimals'],
        [['--id', A, '--to', ''], '--to must be plain digits'], [['--id', A, '--to', 'constructor'], '--to must be plain digits'],
        [['--id', A, '--to', '2.6', '--from', 'x'], '--from must be plain digits'], [['--id', A, '--to', '2.6', '--from', '2.1234567'], '--from has 7 decimals'],
        [['--id', A, '--to', '2.6', '--aavid', 'abc'], '--aavid must be digits'], [['--id', A, '--to', '2.6', '--transport', 'http'], '--transport http is not available for this write command'],
        [['--id', A, '--to', '2.6', '--expect-shop-id', 'abc'], 'digits'], [['--id', A, '--to', '2.6', '--bogus'], 'unknown option'],
        [['--id', A, '--to', '2.6', '--out', '/nonexistent-dy-dir/result.json'], '--out /nonexistent-dy-dir/result.json: its directory does not exist'],
        [['--agreement', two], 'at most 1'], [['--agreement', badTo], '"to" must be plain digits'], [['--agreement', zero], '"to" must be at least 0.01'], [['--agreement', big], '"to" must be below 10000'],
        [['--agreement', bool], '"to" must be an ROI goal (got boolean)'], [['--agreement', badFrom], '"from" must be plain digits'], [['--agreement', '/nonexistent/agreement.json'], 'cannot read --agreement'],
        [['--agreement', ok, '--id', A], 'not both'], [['--agreement', ok, '--to', '2.6'], 'not both'], [['--agreement', ok, '--from', '2'], 'not both'],
    ];
    for (const [argv, words] of cases) {
        const r = await go(argv, freshRoi(), { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.ok(r.err.includes(words) || new RegExp(words).test(r.err), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, [], `nothing was sent (${argv.join(' ')})`);
    }
    const first = await go(['--aavid', 'abc'], freshRoi(), { expectMade: 0 });
    assert.match(first.err, /--aavid must be digits/);
});

test('a tab that holds no account is a usage error after the transport is made — closed, nothing sent; --aavid supplies one', async () => {
    const r = await go(['--id', A, '--to', '2.6'], freshRoi(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account/);
    assert.deepEqual(r.factory.sent, []);
    const given = await go(['--id', A, '--to', '2.6', '--aavid', AAVID], freshRoi(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(given.code, 0, given.err);
});

test('DY_TRANSPORT never turns this write into an HTTP write: a real run with DY_TRANSPORT=http goes over the page transport (one made, one closed); --transport http is refused before anything is made', async () => {
    const state = freshRoi();
    const r = await go(['--id', A, '--to', '2.6', '--execute'], state, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().transport.kind, 'page');
    assert.equal(r.factory.made, 1);
    assert.equal(writes(r).length, 1);
    assert.equal(state.plans[A].ecpRoi2Goal, 2.6);
    const refused = await go(['--id', A, '--to', '2.6', '--execute', '--transport', 'http'], freshRoi(), { env: { DY_TRANSPORT: 'http' }, expectMade: 0 });
    assert.equal(refused.code, 2);
    assert.match(refused.err, /--transport http is not available for this write command/);
    assert.deepEqual(refused.factory.sent, []);
});

test('the scope is said where the id is asked for: the 全域推广 table\'s id (qianchuan uni-campaigns); 标准推广 plans (qianchuan campaigns) are NOT covered — in the help and in the usage hint', async () => {
    const help = await go(['--help'], freshRoi(), { expectMade: 0 });
    const flat = help.out.replace(/\s+/g, ' ');
    assert.doesNotMatch(flat, /uni-campaigns \/ campaigns/);
    assert.match(flat, /--id <id> the plan's id \(digits; ONE plan per run, as the page's inline cell edits one\) — the "id" of a row of qianchuan uni-campaigns/);
    assert.match(flat, /Scope: the requests are the 全域推广 plan table's own\. Plans of the 标准推广 table \(qianchuan campaigns\) are NOT covered/);
    const hint = await go(['--to', '2.6'], freshRoi(), { expectMade: 0 });
    assert.equal(hint.code, 2);
    assert.match(hint.err, /uni-campaigns \(全域推广 plans; 标准推广 plans are not covered\)/);
});

test('--help says what the command is: one 控成本 plan, the platform function and the request, what is weaker about its evidence, the page\'s rules, the availability levels, no HTTP', async () => {
    const r = await go(['--help'], freshRoi(), { expectMade: 0 });
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan plan-roi — change the ROI goal of ONE 控成本 plan \(WRITE: a preview unless --execute\)/);
    assert.match(r.out, /POST \/ad\/api\/pmc\/v1\/uni-promotion\/ad\/update_uni_promotion_roi/);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /Platform function: the ROI cell of a 控成本 plan row in the 全域推广 plan table \(its inline editor\)/);
    assert.match(flat, /One plan per run: the batch dialog's request needs an OptType for the kind of goal, which this command cannot choose/);
    assert.match(flat, /Seen: accepted writes read back as VERIFIED_SUCCESS \(docs\/VALIDATION\.md sections 21, 33, 44\) and a 控成本 plan's detail; not recorded: an asynchronous answer, a refusal's words/);
    assert.doesNotMatch(flat, /Not seen: a 控成本 plan's detail, the answer of this endpoint/, 'both have been seen: sections 21, 33, 44');
    assert.match(flat, /at least 0\.01 and below 10000/);
    // the platform's own lock is a block (the page's ROI cell is not editable for such a plan and its batch dialog filters it out)
    assert.match(flat, /The platform's own lock on the goal \(operation\.roi2GoalOperation\.editable false, with its reason\) BLOCKS the plan: the plan table's ROI cell is not editable for it/);
    assert.match(flat, /a lock that is not stated \(no flag\) is not a lock/);
    assert.match(flat, /a plan that already has the requested goal needs no write, so it is NO_CHANGE_NEEDED whatever its lock/);
    assert.doesNotMatch(flat, /is shown in "state" and is not enforced/);
    // a blocked plan is never "already at the requested goal"
    assert.match(flat, /A blocked plan whose goal number equals the request is still blocked \(FAILED\), never NO_CHANGE_NEEDED: a 放量 plan has no ROI goal to be at/);
    // which kinds of plan have the cell was not checked kind by kind
    assert.match(flat, /Whether the ROI cell appears for every kind of plan that has a goal was not checked kind by kind: this command does not refuse a 推直播间 plan; the platform decides/);
    assert.match(flat, /Availability: registered and previewable; execution path implemented and verified OFFLINE .* Run for real \(authorized runs, each on test objects this tool had made itself and each read back; the section of docs\/VALIDATION\.md that records an item is named after it\): changing the ROI goal of one future-scheduled 控成本 test plan, 2\.5 → 2\.6 \(sections 21, 33\), and of one 乘方 test plan with the React table's body, 2\.5 → 2\.6 \(section 44\)\. Not run for real: lowering a goal \(every real change was a raise\), a plan with spend, a 推直播间 plan, the batch bar's 修改ROI目标 request \(this command does not send it\), a Vue 乘方 table\. See docs\/QIANCHUAN-CRUD\.md\./);
    assert.doesNotMatch(flat, /Other variants remain unverified|An authorized real test on 2026-09-30 independently verified/, 'the 2026-09-30 sentence was overtaken by the runs of sections 21 to 44');
    assert.match(flat, /Request-source evidence: the request is grade B/);
    assert.match(flat, /HTTP writes have never been verified/);
    assert.match(flat, /--transport <t> page \(the only one a write has\)/);
    assert.doesNotMatch(r.out, /--session-file|--session-from|sent by this process with the cookies|with --transport http/);
    assert.match(flat, /Restore: the same command with --to/);
    assert.doesNotMatch(flat, /STAGED|not registered/i);
});
