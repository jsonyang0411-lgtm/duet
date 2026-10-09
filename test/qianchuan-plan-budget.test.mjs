import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planBudget from '../src/commands/qianchuan/plan-budget.mjs';
import { MAX_UNITS, blockReasons, budgetBody, budgetUnits, pageRules, parseYuan, unitsToYuan } from '../src/commands/qianchuan/plan-budget.mjs';
import { planStateFrom } from '../src/commands/qianchuan/plan-state.mjs';
import {
    A, AAVID, B, BUDGET_PATH, assertSignedPost, C, DETAIL_PATH, GFVERSION, OFF, OTHER_AAVID, OTHER_SHOP, SHOP, DELETED, detailOf, fresh, item, makeGo, noSecrets, pageFactory,
    plan, platform, raw, runCommand, writesOf,
} from './qianchuan-plan-helpers.mjs';

// The write `qianchuan plan-budget`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page
// transport, exact yuan → 1/100000-yuan arithmetic at its boundaries, and the request FIDELITY check — the request the command builds
// equals, literally, the one derived from the plan table's own code (uni-pmc index~161 module 692226 `VV`/`p`/`h`, index~162 `ee`:
// POST /ad/api/data/v1/creation/batch_update_budget with { UpdateBudgetInfos: [el], AdsData: [el], ForceAsync }, el = { ID, AdId, Value,
// AdBudget, DeliveryExtra: null }, aavid and gfversion in the QUERY only). Every id, name and number here is made up.

const NAME = 'plan-budget';
const go = makeGo(planBudget, NAME);
const writes = writesOf;
const el = (id, value) => ({ ID: id, AdId: id, Value: value, AdBudget: value, DeliveryExtra: null });
const bodyOf = (entries) => ({ UpdateBudgetInfos: entries.map(([id, v]) => el(id, v)), AdsData: entries.map(([id, v]) => el(id, v)), ForceAsync: false });

test('unitsToYuan is exact: whole yuan, cents, five decimals, leading zeros, zero; anything that is not digits is refused', () => {
    for (const [units, yuan] of [
        ['0', '0'], ['1', '0.00001'], ['1000', '0.01'], ['100000', '1'], ['12050000', '120.5'], ['9900000', '99'], ['1234500', '12.345'],
        ['000123', '0.00123'], ['00', '0'], ['99999999999999', '999999999.99999'], ['123456789012345678', '1234567890123.45678'], ['10', '0.0001'],
    ]) assert.equal(unitsToYuan(units), yuan, units);
    for (const bad of ['', '-1', '1.5', ' 1', '1e3', 'abc', null, undefined, 12, 1n]) assert.throws(() => unitsToYuan(bad), /takes a string of digits/, String(bad));
});

test('parseYuan: plain digits with at most the allowed decimals, exact units; sign, unit, exponent, spaces, leading zeros, zero and the absolute maximum are decided', () => {
    const ok = (v, opts = {}) => parseYuan(v, { label: 'x', ...opts });
    assert.deepEqual(ok('120'), { units: 12000000, unitsText: '12000000', text: '120' });
    assert.deepEqual(ok('120.5'), { units: 12050000, unitsText: '12050000', text: '120.5' });
    assert.deepEqual(ok('0.01'), { units: 1000, unitsText: '1000', text: '0.01' });
    assert.deepEqual(ok('120.50'), { units: 12050000, unitsText: '12050000', text: '120.5' }, 'trailing decimal zeros are the same amount');
    assert.deepEqual(ok('999999999.99'), { units: MAX_UNITS, unitsText: '99999999999000', text: '999999999.99' });
    assert.equal(MAX_UNITS, 99999999999000, '999999999.99 yuan x 100000');
    assert.ok(Number.isSafeInteger(MAX_UNITS));
    // JSON numbers (an agreement): their shortest text
    assert.equal(ok(120.5).units, 12050000);
    assert.equal(ok(99).text, '99');
    assert.equal(ok('0.00001', { maxDecimals: 5, allowZero: true }).units, 1);
    assert.equal(ok('0', { allowZero: true }).units, 0);
    assert.equal(ok('99.12345', { maxDecimals: 5 }).text, '99.12345');
    for (const bad of [
        '0', '0.00', '-5', '+5', ' 12', '12 ', ' 12 ', '1e3', '1E3', '0x10', '012', '00', '12.', '.5', '1,000', '１２', '12.345', '12.001', '', 'abc', '12元', '12 yuan',
        '1000000000', '999999999.991', '9999999999999999999999',
    ]) assert.throws(() => ok(bad), /usage|must be|decimals|greater than 0|above the page's maximum|plain digits/i, JSON.stringify(bad));
    for (const bad of [0, -1, 1e21, 1e-7, 0.1 + 0.2, NaN, Infinity, 1e9, true, false, null, undefined, {}, [], 10n]) {
        assert.throws(() => ok(bad), /must be|decimals|greater than 0|above the page's maximum|plain digits/i, String(bad));
    }
    assert.throws(() => parseYuan('1', { label: 'x', maxDecimals: 6 }), /at most five decimals/);
    assert.throws(() => parseYuan('1', { label: 'x', maxDecimals: -1 }), /at most five decimals/);
    // the label is in the message; a long value is cut
    assert.throws(() => parseYuan('9'.repeat(200), { label: '--to' }), /^.*--to.*…/s);
    // the exactness that a float product would lose: 0.07 * 100000 is 7000.000000000001 in floats
    assert.equal(ok('0.07').units, 7000);
    assert.equal(ok('1.15').units, 115000);
    assert.equal(ok('4.35').units, 435000);
});

test('budgetUnits reads the digit string the detail carries (any leading zeros dropped) and refuses every other type', () => {
    const state = (budget) => ({ budget });
    assert.equal(budgetUnits(state('9900000'), 'x'), '9900000');
    assert.equal(budgetUnits(state('0'), 'x'), '0');
    assert.equal(budgetUnits(state('00120'), 'x'), '120');
    assert.equal(budgetUnits(state('123456789012345678901'), 'x'), '123456789012345678901', 'no float on the way');
    for (const bad of [null, 9900000, '99.5', '', ' 1', '-5', true, '1e5']) assert.throws(() => budgetUnits(state(bad), 'x'), /SCHEMA_MISMATCH.*"budget"/, String(bad));
});

test('budgetBody is the page\'s `h`: the SAME element list twice, Value and AdBudget equal integers, DeliveryExtra null, ForceAsync from the count', () => {
    const body = budgetBody([{ id: A, units: 12050000 }, { id: B, units: 1000 }]);
    assert.equal(JSON.stringify(body), `{"UpdateBudgetInfos":[{"ID":"${A}","AdId":"${A}","Value":12050000,"AdBudget":12050000,"DeliveryExtra":null},{"ID":"${B}","AdId":"${B}","Value":1000,"AdBudget":1000,"DeliveryExtra":null}],"AdsData":[{"ID":"${A}","AdId":"${A}","Value":12050000,"AdBudget":12050000,"DeliveryExtra":null},{"ID":"${B}","AdId":"${B}","Value":1000,"AdBudget":1000,"DeliveryExtra":null}],"ForceAsync":false}`);
    assert.deepEqual(Object.keys(body), ['UpdateBudgetInfos', 'AdsData', 'ForceAsync']);
    assert.deepEqual(Object.keys(body.AdsData[0]), ['ID', 'AdId', 'Value', 'AdBudget', 'DeliveryExtra']);
    assert.equal(budgetBody(Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), units: 1000 }))).ForceAsync, false);
    assert.throws(() => budgetBody([]), /takes 1 to 10 plans/);
    assert.throws(() => budgetBody(Array.from({ length: 11 }, (_, i) => ({ id: String(i + 1), units: 1000 }))), /takes 1 to 10 plans/);
    for (const bad of [{ id: 1, units: 1000 }, { id: A, units: 0 }, { id: A, units: -1 }, { id: A, units: 1.5 }, { id: A, units: '1000' }, { id: A, units: MAX_UNITS + 1 }, { id: A }]) {
        assert.throws(() => budgetBody([bad]), /needs a plan id and a budget in units/, JSON.stringify(bad));
    }
});

test('blockReasons: a daily budget only — every other mode, mode view or a deleted plan is blocked; each code is read from its own field', () => {
    const state = (over) => planStateFrom(detailOf(A, plan(over)), A, 'x');
    assert.deepEqual(blockReasons(state({})), []);
    assert.deepEqual(blockReasons(state({ ...OFF })), [], 'the on/off switch has nothing to do with the budget mode (adOptType 1 next to budgetMode 0)');
    assert.match(blockReasons(state({ budgetMode: -1 })).join(), /budget mode is INFINITE \(budgetMode -1\), not a daily budget/);
    assert.match(blockReasons(state({ budgetMode: 1 })).join(), /budget mode is TOTAL \(budgetMode 1\)/);
    assert.match(blockReasons(state({ budgetMode: 9 })).join(), /budget mode is unknown \(budgetMode 9\)/);
    assert.match(blockReasons(state({ budgetModeView: 1001 })).join(), /budget view is DeliveryPackage7Day \(budgetModeView 1001\)/);
    assert.match(blockReasons(state({ budgetModeView: 2 })).join(), /budget view is unknown \(budgetModeView 2\)/);
    assert.equal(blockReasons(state({ budgetModeView: 0, budgetMode: 0 })).length, 0);
    assert.match(blockReasons(state(DELETED)).join(), /reads as deleted \(adDeliveryType 4\)/);
    const noMode = detailOf(A, plan());
    delete noMode.data.adDetailInfo.budgetMode;
    assert.match(blockReasons(planStateFrom(noMode, A, 'x')).join(), /carries no budgetMode/);
    const noView = detailOf(A, plan());
    delete noView.data.adDetailInfo.budgetModeView;
    assert.deepEqual(blockReasons(planStateFrom(noView, A, 'x')), [], 'an absent view is not a block: the mode says PERDAY');
    for (const odd of ['constructor', '__proto__', 'toString']) {
        assert.match(blockReasons({ budgetMode: 0, budgetModeView: odd, deleted: false }).join(), /budget view is unknown/, odd);
    }
});

test('pageRules: the page\'s own minimums by plan kind, computed exactly — advice, never a gate', () => {
    const rules = (bid, current, to) => pageRules(bid, current, to);
    assert.deepEqual(rules(7, '9900000', 12050000), { kind: '放量 (smartBidType 7)', minYuan: 30, minChangeYuan: 10, belowMinimum: false, changeBelowMinimum: false });
    assert.deepEqual(rules(0, '9900000', 12050000), { kind: 'other than 放量', minYuan: 300, minChangeYuan: 100, belowMinimum: true, changeBelowMinimum: true });
    assert.equal(rules(7, '3000000', 2999999).belowMinimum, true, 'one unit below 30 yuan');
    assert.equal(rules(7, '3000000', 3000000).belowMinimum, false);
    assert.equal(rules(7, '5000000', 6000000).changeBelowMinimum, false, 'exactly 10 yuan is enough');
    assert.equal(rules(7, '5000000', 5999999).changeBelowMinimum, true);
    assert.equal(rules(7, '6000000', 5000001).changeBelowMinimum, true, 'a decrease counts by its size');
    assert.equal(rules(0, '90000000', 100000000).changeBelowMinimum, false);
    assert.equal(rules(0, '90000000', 99999999).changeBelowMinimum, true);
    assert.equal(rules(null, '1', 1).minYuan, 300, 'an unknown bid type is judged as "other"');
});

test('a preview reads each plan and writes nothing: one GET each, no write, the current and requested budget in yuan, the request (its digits masked) and the exact values beside it', async () => {
    const r = await go(['--id', `${A},${B}`, '--to', '120.5'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([...r.seen].sort(), [`GET ${DETAIL_PATH}`, `GET ${DETAIL_PATH}`]);
    assert.deepEqual(writes(r), []);
    assert.deepEqual(r.state.bodies, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['99', '120.5', 'PREVIEW']);
    assert.deepEqual([item(r, B).currentValue, item(r, B).desiredValue, item(r, B).outcome], ['55', '120.5', 'PREVIEW']);
    assert.equal(res.command, 'plan-budget');
    assert.deepEqual(res.requestedValues, [{ id: A, yuan: '120.5', value: 12050000 }, { id: B, yuan: '120.5', value: 12050000 }]);
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, BUDGET_PATH);
    assert.deepEqual(res.request.query, { aavid: '<digits>', gfversion: GFVERSION });
    assert.deepEqual(res.request.body.UpdateBudgetInfos.map((e) => [e.ID, e.AdId, e.Value, e.AdBudget, e.DeliveryExtra]), [[A, A, 12050000, 12050000, null], [B, B, 12050000, 12050000, null]],
        'amounts are shown in the printed request (only identifiers are hidden), and equal requestedValues');
    assert.equal(res.request.body.ForceAsync, false);
    assert.deepEqual(res.state.map((s) => [s.id, s.budgetYuan, s.budgetMode, s.budgetModeView, s.smartBidType, s.budgetEditable, s.budgetLockedBecause, s.deleted]), [
        [A, '99', 0, 0, 7, true, null, false], [B, '55', 0, 0, 7, true, null, false],
    ]);
    assert.deepEqual(res.state[0].pageRules, { kind: '放量 (smartBidType 7)', minYuan: 30, minChangeYuan: 10, belowMinimum: false, changeBelowMinimum: false });
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noSecrets(r);
});

test('a preview of a plan already at the requested budget says so and shows no request', async () => {
    const r = await go(['--id', A, '--to', '99'], fresh());
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(r.json().request, undefined);
    assert.equal(r.json().evidence, null);
    assert.deepEqual(r.json().requestedValues, []);
    const same = await go(['--id', A, '--to', '99.00'], fresh());
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED', '99.00 is 99');
    const real = await go(['--id', A, '--to', '99', '--execute'], fresh());
    assert.equal(real.code, 0, real.err);
    assert.deepEqual(writes(real), []);
    assert.equal(real.json().platformWrites, 0);
});

test('change a budget for real, with the identity check first: identity, state, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, and the way back', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', '120.5', '--from', '99', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /ad/api/v1/account/user/info', `GET ${DETAIL_PATH}`, `GET ${DETAIL_PATH}`, `POST ${BUDGET_PATH}`, `GET ${DETAIL_PATH}`,
    ]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.equal(state.plans[A].budget, '12050000');
    assert.equal(state.plans[B].budget, '5500000', 'the plan that was not a target is untouched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, '120.5');
    assert.match(item(r).detail, /Checked unchanged: name, budgetMode, budgetModeView, smartBidType, ecpRoi2Goal, adOptType/);
    assert.match(item(r).detail, /Expected change also observed: modifyTime: 1789500000 -> 1789500999/);
    assert.deepEqual(res.restore, [{ targetId: A, to: '99', from: '120.5' }], 'the way back: write 99, with 120.5 as the approved current value');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.match(res.note, /request: what was sent/);
    assert.equal(res.answer.isAsync, false);
    assert.equal(res.answer.taskId, '0');
    assert.equal(res.answer.results, 1);
    noSecrets(r);
});

test('THE REQUEST FIDELITY: what is sent equals, literally, the request derived from the page code — method, path, content type, query, body keys in order, the doubled element list, integer values, string ids', async () => {
    const r = await go(['--id', `${A},${B}`, '--to', '120.5', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = writes(r);
    assert.equal(writes(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, BUDGET_PATH);
    assert.equal(BUDGET_PATH, '/ad/api/data/v1/creation/batch_update_budget');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION }, 'the request layer writes params.aavid and params.gfversion, nothing else');
    assertSignedPost(w);
    assert.equal(w.body, JSON.stringify(bodyOf([[A, 12050000], [B, 12050000]])));
    const sent = JSON.parse(w.body);
    assert.deepEqual(Object.keys(sent), ['UpdateBudgetInfos', 'AdsData', 'ForceAsync']);
    assert.deepEqual(sent.UpdateBudgetInfos, sent.AdsData, 'the same list twice');
    assert.equal(sent.aavid, undefined, 'the account is in the query only');
    assert.equal(sent.UpdateBudgetInfos.every((e) => typeof e.ID === 'string' && e.ID === e.AdId && Number.isInteger(e.Value) && e.Value === e.AdBudget && e.DeliveryExtra === null), true);
    // the value is the yuan × 100000 exactly, whatever the decimals
    for (const [yuan, units] of [['0.01', 1000], ['1.15', 115000], ['4.35', 435000], ['1000', 100000000], ['999999999.99', 99999999999000], ['33.3', 3330000]]) {
        const one = await go(['--id', A, '--to', yuan, '--execute'], fresh());
        assert.equal(one.code, 0, `${yuan}: ${one.err}`);
        assert.equal(JSON.parse(writes(one)[0].body).UpdateBudgetInfos[0].Value, units, yuan);
        assert.equal(fresh() && one.state.plans[A].budget, String(units), yuan);
    }
    // an agreement: one value per plan
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: A, to: 120.5 }, { id: B, to: '80', from: '55' }] }));
    const agreed = await go(['--agreement', file, '--execute'], fresh());
    assert.equal(agreed.code, 0, agreed.err);
    assert.equal(writes(agreed)[0].body, JSON.stringify(bodyOf([[A, 12050000], [B, 8000000]])));
    // the account is the one the command was told (--aavid), in the query
    const named = await go(['--id', A, '--to', '120', '--execute', '--aavid', OTHER_AAVID], fresh());
    assert.deepEqual(writes(named)[0].query, { aavid: OTHER_AAVID, gfversion: GFVERSION });
    assert.equal(writes(named)[0].body.includes(OTHER_AAVID), false);
    // what a preview requests is what a run sends (the digits aside)
    const preview = await go(['--id', `${A},${B}`, '--to', '120.5'], fresh());
    assert.deepEqual(preview.json().requestedValues.map((v) => v.value), sent.UpdateBudgetInfos.map((e) => e.Value));
    assert.equal(preview.json().request.body.UpdateBudgetInfos.length, sent.UpdateBudgetInfos.length);
});

test('ten plans in one request is the most: ForceAsync stays false, every element is there', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => String(2000000000000000001n + BigInt(i)));
    const state = fresh('ok', Object.fromEntries(ids.map((id) => [id, plan()])));
    const r = await go(['--id', ids.join(','), '--to', '150', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const sent = JSON.parse(writes(r)[0].body);
    assert.equal(sent.UpdateBudgetInfos.length, 10);
    assert.equal(sent.ForceAsync, false);
    assert.equal(r.json().items.every((it) => it.outcome === 'VERIFIED_SUCCESS'), true);
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once and still goes out', async () => {
    const state = fresh('ok', undefined, { shop: OTHER_SHOP });
    const r = await go(['--id', A, '--to', '120', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.plans[A].budget, '9900000');
    const plain = await go(['--id', A, '--to', '120', '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
    assert.equal(plain.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the approved current budget: --from 99.0 is 99 (compared as an exact amount), five decimals are exact, a plan that no longer reads it is STATE_CONFLICT and nothing is sent', async () => {
    const ok = await go(['--id', A, '--to', '120', '--from', '99.0', '--execute'], fresh());
    assert.equal(ok.code, 0, ok.err);
    const drift = await go(['--id', A, '--to', '120', '--from', '99.00001', '--execute'], fresh());
    assert.equal(drift.code, 1);
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.match(item(drift).detail, /approved baseline was 99\.00001, but this target currently reads 99/);
    assert.deepEqual(writes(drift), []);
    assert.equal(drift.json().overall, 'REFUSED');
    const preview = await go(['--id', A, '--to', '120', '--from', '98'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(preview.json().request, undefined);
    // the budget moves between the read and the write (the re-read immediately before sending)
    const state = fresh();
    let reads = 0;
    state.readBroken = (id) => { reads += 1; return detailOf(id, plan({ budget: reads >= 2 ? '10000000' : '9900000' })); };
    const moved = await go(['--id', A, '--to', '120', '--from', '99', '--execute'], state);
    assert.equal(moved.code, 1);
    assert.match(item(moved).detail, /state changed after approval \(approved 99, now 100\)/);
    assert.deepEqual(writes(moved), []);
});

test('the platform refuses the whole batch: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write', async () => {
    const r = await go(['--id', A, '--to', '120', '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(writes(r).length, 1);
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
});

test('the platform fails ONE plan by name and applies the other — PARTIAL, exit 1, ONE write, only the applied one keeps a way back', async () => {
    const state = fresh('partial');
    const r = await go(['--id', `${A},${B}`, '--to', '120', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(state.plans[A].budget, '9900000');
    assert.equal(state.plans[B].budget, '12000000');
    assert.equal(item(r, A).outcome, 'FAILED');
    assert.match(item(r, A).detail, /^计划状态不允许操作/);
    assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.deepEqual(r.json().restore, [{ targetId: B, to: '55', from: '120' }]);
});

test('an unnamed failure, a lost answer, an empty 200, an accepted-but-ignored write, a missing results list, a stranger, an id above 2^53, and anomalies: each is the outcome the evidence earns, never VERIFIED_SUCCESS where it is not', async () => {
    const unnamed = await go(['--id', `${A},${B}`, '--to', '120', '--execute'], fresh('unnamed'));
    assert.deepEqual(unnamed.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(unnamed.json().overall, 'UNCERTAIN');
    assert.match(unnamed.err, /系统繁忙/);
    const lost = await go(['--id', A, '--to', '120', '--execute'], fresh('lost'));
    assert.equal(lost.state.plans[A].budget, '12000000');
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(writes(lost).length, 1);
    assert.deepEqual(lost.json().restore, [{ targetId: A, to: '99', from: '120' }]);
    const empty = await go(['--id', A, '--to', '120', '--execute'], fresh('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await go(['--id', A, '--to', '120', '--execute'], fresh('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    for (const mode of ['noresults', 'emptyresults']) {
        const r = await go(['--id', A, '--to', '120', '--execute'], fresh(mode));
        assert.equal(r.code, 0, `${mode}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', mode);
    }
    const stranger = await go(['--id', A, '--to', '120', '--execute'], fresh('stranger'));
    assert.equal(item(stranger).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(stranger.json().anomalies.join('; '), /which was not a target of this write/);
    const big = await go(['--id', A, '--to', '120', '--execute'], fresh('bignum'));
    assert.match(item(big).detail, /could not be read|too large to be read exactly/);
    assert.notEqual(item(big).outcome, 'VERIFIED_SUCCESS');
    for (const [mode, words] of [
        ['notlist', /results is present but is not a list/], ['nullrow', /not an object/], ['flagtext', /neither true nor false/],
        ['flagerror', /flag true and also carries an error/], ['asynctext', /isAsync is present but is not true or false/],
    ]) {
        const r = await go(['--id', A, '--to', '120', '--execute'], fresh(mode));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(r.json().anomalies.join('; '), words, mode);
        assert.notEqual(r.json().overall, 'VERIFIED', mode);
    }
});

test('an asynchronous answer (isAsync true, a task id, no results) acknowledges nobody: the read-back still shows the old budget — ACCEPTED_UNVERIFIED, exit 1, a note, and the task in the answer summary', async () => {
    const state = fresh('async');
    const r = await go(['--id', A, '--to', '120', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(state.plans[A].budget, '9900000');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.deepEqual(r.json().answer, { isAsync: true, taskId: '7300000000000000001', results: null });
    assert.match(r.err, /processes this budget change asynchronously \(isAsync true\)/);
    assert.equal(writes(r).length, 1);
    assert.deepEqual(r.json().restore, [{ targetId: A, to: '99', from: '120' }], 'it may have been applied by now, so the way back is kept');
});

test('a wall in the write\'s answer: exit 76, INDETERMINATE, the write was sent; the platform\'s login words: exit 77; the page could not start the request: FAILED notSent', async () => {
    const wall = await go(['--id', A, '--to', '120', '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), `POST ${BUDGET_PATH}`);
    const login = await go(['--id', A, '--to', '120', '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    assert.equal(login.seen.at(-1), `POST ${BUDGET_PATH}`);
    const state = fresh();
    const factory = pageFactory((req) => (req.url.pathname === BUDGET_PATH ? raw({ sent: false, error: 'could not create the request' }) : platform(state)(req)));
    const r = await runCommand(['--id', A, '--to', '120', '--execute'], planBudget, NAME, factory);
    assert.equal(r.code, 1);
    assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.equal(r.json().items[0].notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(factory.closed, factory.made);
});

test('the write changes something it was not asked to (the ROI goal): CHANGED_WITH_SIDE_EFFECT, exit 1', async () => {
    const r = await go(['--id', A, '--to', '120', '--execute'], fresh('sideeffect'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /ecpRoi2Goal: 2.5 -> 3.5/);
});

test('a plan whose budget is not a daily budget (mode -1 / 1, or a 7-day package view) or that reads as deleted is BLOCKED: shown, FAILED and never sent; the other plans are written', async () => {
    const cases = [[{ budgetMode: -1 }, /budget mode is INFINITE/], [{ budgetMode: 1 }, /budget mode is TOTAL/], [{ budgetModeView: 1001 }, /DeliveryPackage7Day/], [DELETED, /reads as deleted/]];
    for (const [over, words] of cases) {
        const state = fresh('ok', { [A]: plan(over), [B]: plan({ name: '测试计划B', budget: '5500000' }) });
        const preview = await go(['--id', `${A},${B}`, '--to', '120'], state);
        assert.equal(item(preview).blocked, true);
        assert.match(item(preview).detail, words);
        assert.deepEqual(preview.json().request.body.UpdateBudgetInfos.map((e) => e.ID), [B], 'the preview describes the request without the blocked plan');
        const r = await go(['--id', `${A},${B}`, '--to', '120', '--execute'], state);
        assert.equal(r.code, 1);
        assert.equal(item(r, A).outcome, 'FAILED');
        assert.equal(item(r, A).notSent, true);
        assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
        assert.equal(r.json().overall, 'PARTIAL');
        assert.deepEqual(state.bodies.map((b) => b.UpdateBudgetInfos.map((e) => e.ID)), [[B]]);
        assert.equal(state.plans[A].budget, '9900000');
    }
});

test('a plan that is blocked is not read for its budget: a detail with no budget at all (or one that is not digits) on a plan that is not a daily-budget plan is BLOCKED, as the help says — not a SCHEMA_MISMATCH that stops the run; the other plan is written, and a daily plan without a budget is still SCHEMA_MISMATCH', async () => {
    for (const [label, over, words] of [
        ['unlimited, no budget field', { budgetMode: -1, budget: undefined }, /budget mode is INFINITE/],
        ['total budget, no budget field', { budgetMode: 1, budget: undefined }, /budget mode is TOTAL/],
        ['7-day package view, no budget field', { budgetModeView: 1001, budget: undefined }, /DeliveryPackage7Day/],
        ['deleted, no budget field', { ...DELETED, budget: undefined }, /reads as deleted/],
        ['unlimited, a budget that is a number', { budgetMode: -1, budget: 9900000 }, /budget mode is INFINITE/],
    ]) {
        const state = fresh('ok', { [A]: plan(over), [B]: plan({ name: '测试计划B', budget: '5500000' }) });
        const preview = await go(['--id', `${A},${B}`, '--to', '120'], state);
        assert.equal(preview.code, 0, `${label}: ${preview.err}`);
        assert.equal(item(preview, A).blocked, true, label);
        assert.match(item(preview, A).detail, words, label);
        assert.equal(item(preview, A).currentValue, '(no budget)', label);
        assert.deepEqual(preview.json().request.body.UpdateBudgetInfos.map((e) => e.ID), [B], label);
        const shown = preview.json().state.find((x) => x.id === A);
        assert.deepEqual([shown.budgetYuan, shown.pageRules], [null, null], `${label}: nothing to show for a budget that is not there`);
        const r = await go(['--id', `${A},${B}`, '--to', '120', '--execute'], state);
        assert.equal(r.code, 1, label);
        assert.equal(item(r, A).outcome, 'FAILED', label);
        assert.equal(item(r, A).notSent, true, label);
        assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS', label);
        assert.equal(r.json().overall, 'PARTIAL', label);
        assert.deepEqual(state.bodies.map((b) => b.UpdateBudgetInfos.map((e) => e.ID)), [[B]], label);
        assert.equal(r.json().restore.some((x) => x.targetId === A), false, label);
    }
    // a well-formed budget on a blocked plan is still shown (and its page rules)
    const shown = await go(['--id', A, '--to', '120'], fresh('ok', { [A]: plan({ budgetMode: -1 }) }));
    assert.equal(shown.json().state[0].budgetYuan, '99');
    assert.equal(shown.json().state[0].pageRules.minYuan, 30);
    // a plan that WOULD be written must carry a budget: still SCHEMA_MISMATCH, nothing sent
    const state = fresh('ok', { [A]: plan({ budget: undefined }), [B]: plan({ name: '测试计划B', budget: '5500000' }) });
    const r = await go(['--id', `${A},${B}`, '--to', '120', '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*"budget"/);
    assert.deepEqual(writes(r), []);
});

test('a plan that is blocked is never "already at the requested value": a TOTAL-budget plan, an unlimited plan, a 7-day-package plan and a deleted plan whose budget NUMBER equals the request are FAILED with their reason — their daily budget is not that number — and in a preview they are blocked, never NO_CHANGE_NEEDED', async () => {
    for (const [over, words] of [[{ budgetMode: 1 }, /budget mode is TOTAL/], [{ budgetMode: -1 }, /budget mode is INFINITE/], [{ budgetModeView: 1001 }, /DeliveryPackage7Day/], [DELETED, /reads as deleted/]]) {
        const label = JSON.stringify(over);
        const state = fresh('ok', { [A]: plan(over), [B]: plan({ name: '测试计划B', budget: '5500000' }) }); // A reads 99 yuan: the request is 99
        const preview = await go(['--id', `${A},${B}`, '--to', '99'], state);
        assert.equal(item(preview, A).blocked, true, label);
        assert.notEqual(item(preview, A).outcome, 'NO_CHANGE_NEEDED', label);
        assert.match(item(preview, A).detail, words, label);
        assert.doesNotMatch(item(preview, A).detail, /already at the requested value/, label);
        assert.deepEqual(preview.json().request.body.UpdateBudgetInfos.map((e) => e.ID), [B], `${label}: the blocked plan is not in the request`);
        const r = await go(['--id', `${A},${B}`, '--to', '99', '--execute'], state);
        assert.equal(r.code, 1, label);
        assert.equal(item(r, A).outcome, 'FAILED', label);
        assert.equal(item(r, A).notSent, true, label);
        assert.match(item(r, A).detail, words, label);
        assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS', label);
        assert.equal(r.json().overall, 'PARTIAL', label);
        assert.deepEqual(state.bodies.map((b) => b.UpdateBudgetInfos.map((e) => e.ID)), [[B]], label);
    }
    // alone, a blocked plan is a failed run, not a run with nothing to do
    const alone = await go(['--id', A, '--to', '99', '--execute'], fresh('ok', { [A]: plan({ budgetMode: 1 }) }));
    assert.equal(alone.code, 1);
    assert.equal(alone.json().overall, 'FAILED');
    // an ordinary daily plan at the requested number IS no change
    const same = await go(['--id', A, '--to', '99', '--execute'], fresh());
    assert.equal(same.code, 0, same.err);
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
});

test('the platform\'s own lock on the budget (operation.budgetEditOperation.editable false, with its reason) BLOCKS the plan — the page disables the budget cell and its batch dialog filters the plan out: shown, FAILED and never sent; the other plans are written; another lock is not this one; an unknown lock is not a lock; a locked plan that already has the budget needs nothing', async () => {
    const LOCKED = { budgetEditable: false, budgetLockMessage: '计划审核中，暂不可修改预算' };
    const plans = () => ({ [A]: plan(LOCKED), [B]: plan({ name: '测试计划B', budget: '5500000' }) });
    const preview = await go(['--id', `${A},${B}`, '--to', '120'], fresh('ok', plans()));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview, A).blocked, true);
    assert.match(item(preview, A).detail, /blocked \(the platform locks the daily budget edit of this plan \(operation\.budgetEditOperation\.editable false: 计划审核中，暂不可修改预算\)/);
    assert.match(item(preview, A).detail, /the plan table disables it for such a plan/);
    assert.equal(item(preview, B).blocked, false);
    assert.deepEqual(preview.json().request.body.UpdateBudgetInfos.map((e) => e.ID), [B], 'the preview describes the request without the locked plan');
    assert.deepEqual(preview.json().state.map((s) => [s.id, s.budgetEditable, s.budgetLockedBecause]), [[A, false, '计划审核中，暂不可修改预算'], [B, true, null]], 'the lock is still shown');
    const state = fresh('ok', plans());
    const r = await go(['--id', `${A},${B}`, '--to', '120', '--execute'], state);
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r, A).outcome, 'FAILED');
    assert.equal(item(r, A).notSent, true);
    assert.match(item(r, A).detail, /blocked \(the platform locks the daily budget edit of this plan.*nothing was sent for it/);
    assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.deepEqual(state.bodies.map((b) => b.UpdateBudgetInfos.map((e) => e.ID)), [[B]], 'only the unlocked plan is in the request');
    assert.equal(state.plans[A].budget, '9900000', 'the locked plan is untouched');
    assert.equal(r.json().restore.some((x) => x.targetId === A), false);
    // a locked plan with no budget in its detail is blocked too — it does not stop the run with a SCHEMA_MISMATCH
    const bare = fresh('ok', { [A]: plan({ ...LOCKED, budget: undefined }), [B]: plan({ name: '测试计划B', budget: '5500000' }) });
    const rb = await go(['--id', `${A},${B}`, '--to', '120', '--execute'], bare);
    assert.equal(rb.code, 1, rb.err);
    assert.equal(item(rb, A).outcome, 'FAILED');
    assert.equal(item(rb, A).currentValue, '(no budget)');
    assert.equal(item(rb, B).outcome, 'VERIFIED_SUCCESS');
    // another lock is not this one: a locked switch or ROI edit does not stop a budget change
    const others = fresh('ok', { [A]: plan({ editable: false, lockMessage: '开关锁', roiEditable: false, roiLockMessage: 'ROI锁' }) });
    const passed = await go(['--id', A, '--to', '120', '--execute'], others);
    assert.equal(passed.code, 0, passed.err);
    assert.equal(item(passed).outcome, 'VERIFIED_SUCCESS');
    // a lock nobody stated (the flag is null: unknown) is not a lock: the platform decides
    const free = await go(['--id', A, '--to', '120', '--execute'], fresh('ok', { [A]: plan({ budgetEditable: null }) }));
    assert.equal(free.code, 0, free.err);
    assert.equal(free.json().state[0].budgetEditable, null);
    assert.equal(writes(free).length, 1);
    // a lock only stops a WRITE: a plan that already has the budget needs none — NO_CHANGE_NEEDED, not a failure
    const already = await go(['--id', A, '--to', '99', '--execute'], fresh('ok', { [A]: plan(LOCKED) }));
    assert.equal(already.code, 0, already.err);
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(already).blocked, false);
    assert.deepEqual(writes(already), []);
});

test('the platform\'s lock reason is platform text and is masked like the rest: an account or shop id it repeats never reaches the output — stdout, stderr or a block\'s detail — and the plan\'s own id does', async () => {
    const said = `账户${AAVID}已冻结，店铺${SHOP}，计划${A}`;
    const masked = `账户<digits>已冻结，店铺<digits>，计划${A}`;
    for (const extra of [[], ['--execute']]) {
        const r = await go(['--id', A, '--to', '120', ...extra], fresh('ok', { [A]: plan({ budgetEditable: false, budgetLockMessage: said }) }));
        noSecrets(r);
        assert.equal(r.json().state[0].budgetLockedBecause, masked, extra.join());
        assert.ok(item(r).detail.includes(masked), item(r).detail);
    }
});

test('the page\'s own minimums are advice: a budget under 300 yuan for a 控成本 plan (smartBidType 0) and a change under 10 yuan for a 放量 plan are SENT (the platform decides) with the advice in the result', async () => {
    const state = fresh('ok', { [A]: plan({ smartBidType: 0 }), [B]: plan({ name: '测试计划B', budget: '5500000' }) });
    const r = await go(['--id', `${A},${B}`, '--to', '60', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(writes(r).length, 1);
    const [a, b] = r.json().state;
    assert.deepEqual([a.pageRules.belowMinimum, a.pageRules.minYuan, a.pageRules.changeBelowMinimum], [true, 300, true]);
    assert.deepEqual([b.pageRules.belowMinimum, b.pageRules.minYuan, b.pageRules.changeBelowMinimum], [false, 30, true]);
});

test('an answer that is ANOTHER plan\'s detail, or a budget that is not a string of digits, is SCHEMA_MISMATCH before any write; after the write it leaves the write as sent and never verified', async () => {
    const other = fresh();
    other.readBroken = () => detailOf(B, plan({ name: '测试计划B' }));
    for (const argv of [['--id', A, '--to', '120'], ['--id', A, '--to', '120', '--execute']]) {
        const r = await go(argv, other);
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH.*not the plan asked for/);
        assert.deepEqual(writes(r), []);
    }
    for (const bad of [9900000, null, '99.5', '', undefined]) {
        const state = fresh();
        state.readBroken = (id) => { const j = detailOf(id, plan()); if (bad === undefined) delete j.data.adDetailInfo.budget; else j.data.adDetailInfo.budget = bad; return j; };
        const r = await go(['--id', A, '--to', '120', '--execute'], state);
        assert.equal(r.code, 1, String(bad));
        assert.match(r.err, /SCHEMA_MISMATCH.*"budget"/, String(bad));
        assert.deepEqual(writes(r), [], String(bad));
    }
    const later = fresh();
    let reads = 0;
    later.readBroken = (id) => { reads += 1; return reads === 1 ? detailOf(id, plan()) : detailOf(B, plan({ name: '测试计划B', budget: '12000000' })); };
    const r = await go(['--id', A, '--to', '120', '--execute'], later);
    assert.equal(writes(r).length, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*not the plan asked for/);
});

test('the way back: a run\'s restore, written as an agreement, is accepted and executed by the same command; a budget with more than two decimals gets no restore entry, and says so', async () => {
    const state = fresh();
    const first = await go(['--id', A, '--to', '120.5', '--from', '99', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const back = path.join(dir, 'back.json');
    fs.writeFileSync(back, JSON.stringify({ targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }));
    const undone = await go(['--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(state.plans[A].budget, '9900000', 'restored');
    assert.equal(item(undone).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(undone.json().restore, [{ targetId: A, to: '120.5', from: '99' }]);
    const already = await go(['--agreement', back, '--execute'], state);
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED', 'somebody who already put it back has done what the agreement asks');
    assert.deepEqual(writes(already), []);
    state.plans[A].budget = '7700000';
    const stale = await go(['--agreement', back, '--execute'], state);
    assert.equal(item(stale).outcome, 'STATE_CONFLICT', 'the budget is no longer the one the way back was written for');
    assert.deepEqual(writes(stale), []);
    assert.equal(state.plans[A].budget, '7700000');
    // a budget of 12.345 yuan cannot be typed back (two decimals): no restore entry, a note, the value it was is in currentValue
    const odd = fresh('ok', { [A]: plan({ budget: '1234500' }), [B]: plan() });
    const r = await go(['--id', A, '--to', '20', '--execute'], odd);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).currentValue, '12.345');
    assert.deepEqual(r.json().restore, []);
    assert.equal(item(r).restore ?? null, null);
    assert.match(r.json().notes.join(), /no restore entry for 1000000000000000001: the budget it read before has more than two decimals/);
    assert.match(r.err, /no restore entry for/);
    // both plans in one run: the one with two decimals keeps its entry
    const mixed = fresh('ok', { [A]: plan({ budget: '1234500' }), [B]: plan() });
    const both = await go(['--id', `${A},${B}`, '--to', '20', '--execute'], mixed);
    assert.deepEqual(both.json().restore, [{ targetId: B, to: '99', from: '20' }]);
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
    const r = await runCommand(['--id', ids.join(','), '--to', '150'], planBudget, NAME, factory);
    assert.equal(r.code, 0, r.err);
    assert.ok(peak >= 2 && peak <= 4, `reads overlapped, but never more than four at a time (peak ${peak})`);
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const write = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); return f; };
    const noTo = write('noto.json', { targets: [{ id: A, from: '99' }] });
    const badTo = write('badto.json', { targets: [{ id: A, to: 'lots' }] });
    const zero = write('zero.json', { targets: [{ id: A, to: 0 }] });
    const bool = write('bool.json', { targets: [{ id: A, to: true }] });
    const badFrom = write('badfrom.json', { targets: [{ id: A, to: 10, from: '-1' }] });
    const many = write('many.json', { targets: Array.from({ length: 11 }, (_, i) => ({ id: String(3000000000000000001n + BigInt(i)), to: 10 })) });
    const cases = [
        [[], '--id is required'], [['--id', A], '--to is required'], [['--to', '10'], '--id is required'],
        [['--id', 'abc', '--to', '10'], 'not an id'], [['--id', `${A},${A}`, '--to', '10'], 'the same id twice'],
        [['--id', Array.from({ length: 11 }, (_, i) => String(3000000000000000001n + BigInt(i))).join(','), '--to', '10'], 'at most 10'],
        [['--id', A, '--to', '0'], '--to must be greater than 0'], [['--id', A, '--to', '-5'], '--to must be plain digits'], [['--id', A, '--to', '1e3'], '--to must be plain digits'],
        [['--id', A, '--to', ' 12 '], '--to must be plain digits'], [['--id', A, '--to', '12.345'], '--to has 3 decimals'], [['--id', A, '--to', '1000000000'], "above the page's maximum"],
        [['--id', A, '--to', 'constructor'], '--to must be plain digits'], [['--id', A, '--to', ''], '--to must be plain digits'],
        [['--id', A, '--to', '10', '--from', 'abc'], '--from must be plain digits'], [['--id', A, '--to', '10', '--from', '1.234567'], '--from has 6 decimals'],
        [['--id', 'constructor', '--to', '10'], 'not an id'],
        [['--id', A, '--to', '10', '--aavid', 'abc'], '--aavid must be digits'],
        [['--id', A, '--to', '10', '--transport', 'http'], '--transport http is not available for this write command'],
        [['--id', A, '--to', '10', '--expect-shop-id', 'abc'], 'digits'], [['--id', A, '--to', '10', '--bogus'], 'unknown option'],
        [['--id', A, '--to', '10', '--out', '/nonexistent-dy-dir/result.json'], '--out /nonexistent-dy-dir/result.json: its directory does not exist'],
        [['--agreement', noTo], '"to" (the requested value) is required'], [['--agreement', badTo], 'agreement target 1000000000000000001: "to" must be plain digits'],
        [['--agreement', zero], '"to" must be greater than 0'], [['--agreement', bool], '"to" must be an amount in yuan (got boolean)'], [['--agreement', badFrom], '"from" must be plain digits'],
        [['--agreement', many], 'at most 10'], [['--agreement', '/nonexistent/agreement.json'], 'cannot read --agreement'],
        [['--agreement', noTo, '--id', A], 'not both'], [['--agreement', noTo, '--to', '10'], 'not both'], [['--agreement', noTo, '--from', '10'], 'not both'],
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
    const r = await go(['--id', A, '--to', '120'], fresh(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account/);
    assert.deepEqual(r.factory.sent, []);
    const given = await go(['--id', A, '--to', '120', '--aavid', AAVID], fresh(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(given.code, 0, given.err);
});

test('DY_TRANSPORT never turns this write into an HTTP write: a real run with DY_TRANSPORT=http goes over the page transport (one made, one closed); --transport http is refused before anything is made', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', '120', '--execute'], state, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().transport.kind, 'page');
    assert.equal(r.factory.made, 1);
    assert.equal(writes(r).length, 1);
    assert.equal(state.plans[A].budget, '12000000');
    const refused = await go(['--id', A, '--to', '120', '--execute', '--transport', 'http'], fresh(), { env: { DY_TRANSPORT: 'http' }, expectMade: 0 });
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
    const hint = await go(['--to', '120'], fresh(), { expectMade: 0 });
    assert.equal(hint.code, 2);
    assert.match(hint.err, /uni-campaigns \(全域推广 plans; 标准推广 plans are not covered\)/);
    assert.doesNotMatch(hint.err, /uni-campaigns \/ campaigns/);
});

test('--help says what the command is: the platform function, the request and its units, the page\'s rules as advice, the blocks, the availability levels, no HTTP', async () => {
    const r = await go(['--help'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan plan-budget — change the daily budget \(每日预算\) of plans \(WRITE: a preview unless --execute\)/);
    assert.match(r.out, /POST \/ad\/api\/data\/v1\/creation\/batch_update_budget/);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /Platform function: the inline 每日预算 editor of a plan row in the 全域推广 plan table \(and its batch dialog\)/);
    assert.match(flat, /Value and AdBudget are the budget in 1\/100000 yuan \(yuan × 100000, an exact integer\)/);
    assert.match(flat, /plain digits with at most two decimals, greater than 0, at most 999999999\.99/);
    assert.match(flat, /Availability: registered and previewable; execution path implemented and verified OFFLINE .* Run for real \(authorized runs, each on test objects this tool had made itself and each read back; the section of docs\/VALIDATION\.md that records an item is named after it\): raising the daily budget of one future-scheduled test plan, 300 → 400 yuan \(控成本: sections 21, 33; 放量: section 33\), of two plans in one request, → 500 \(section 21\), and of one 乘方 test plan with the React table's body, 300 → 400 \(section 44\); a 1-yuan change was refused \(2026-09-30\); the same request without the page's signature or the CSRF token once, sent by tools\/http-write-probe\.mjs, not by a `dy` write \(section 38\)\. Not run for real: lowering a budget \(every real change was a raise\), a plan with spend, a 推直播间 plan, more than two plans in one request, two to ten 乘方 plans in one request, the asynchronous path for more than ten plans, a Vue 乘方 table\. See docs\/QIANCHUAN-CRUD\.md\./);
    assert.doesNotMatch(flat, /Other variants remain unverified|An authorized real test on 2026-09-30 independently verified/, 'the 2026-09-30 sentence was overtaken by the runs of sections 21 to 44');
    assert.match(flat, /Request-source evidence: the request is grade B/);
    assert.match(flat, /at least 30 yuan for a 放量 plan \(smartBidType 7\) and 300 yuan for any other/);
    assert.match(flat, /advice, not a gate/);
    assert.match(flat, /is BLOCKED \(FAILED, nothing sent\)/);
    assert.match(flat, /A plan that is blocked is not read for its budget \(an unlimited plan may carry none\), so it never stops the other plans of the run/);
    // the platform's own lock is a block (the page disables the budget cell and filters such plans out of its batch dialog)
    assert.match(flat, /The platform's own lock on the budget \(operation\.budgetEditOperation\.editable false, with its reason\) BLOCKS the plan: the plan table disables the budget cell for it/);
    assert.match(flat, /a lock that is not stated \(no flag\) is not a lock/);
    assert.match(flat, /a plan that already has the requested budget needs no write, so it is NO_CHANGE_NEEDED whatever its lock/);
    assert.doesNotMatch(flat, /is shown in "state" and is not enforced/);
    // a blocked plan is never "already at the requested value": its budget number is not a daily budget
    assert.match(flat, /A blocked plan whose budget number equals the request is still blocked \(FAILED\), never NO_CHANGE_NEEDED: a TOTAL budget of 50 is not a daily budget of 50/);
    // which kinds of plan have the editor was not checked kind by kind
    assert.match(flat, /Whether the plan table offers this editor for every kind of plan was not checked kind by kind: the batch bar offers no budget change for 推直播间 plans \(its actions are start and pause only\), and this command does not refuse a 推直播间 plan; the platform decides/);
    assert.match(flat, /--transport <t> page \(the only one a write has\)/);
    assert.doesNotMatch(r.out, /--session-file|--session-from|sent by this process with the cookies|with --transport http/);
    assert.match(flat, /HTTP writes have never been verified/);
    assert.match(flat, /Restore: the same command with --to/);
    assert.match(flat, /more than two decimals before the write has no restore entry/);
    assert.doesNotMatch(flat, /STAGED|not registered/i);
    assert.equal(C.length > 0, true);
});
