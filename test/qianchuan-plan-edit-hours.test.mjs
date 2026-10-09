import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planEditHours from '../src/commands/qianchuan/plan-edit-hours.mjs';
import { blockReasons, currentHours, hoursBody, hoursText, parseHours, targetsOf, unsoundReasons } from '../src/commands/qianchuan/plan-edit-hours.mjs';
import { editStateFrom, parseHoursAnswer } from '../src/commands/qianchuan/plan-edit-common.mjs';
import { attributeOutcome } from '../src/write-plan.mjs';
import {
    A, AAVID, B, DELETED, GFVERSION, HOURS_PATH, NOW, OTHER_AAVID, OTHER_SHOP, OTHER_WRITE_PATHS, SHOP, assertSignedPost, editDetailOf, editPlan, fresh, item, makeGo, noSecrets,
    otherWritesOf, pageFactory, raw, runAt, seenOf, writesOf,
} from './qianchuan-plan-edit-helpers.mjs';

// The write `qianchuan plan-edit-hours`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page transport, the exact
// hours → seconds arithmetic at its boundaries, and the request FIDELITY check — the request the command builds equals, literally, the one derived from the
// row editor's own code (uni-pmc index~37 @6920: POST /ad/api/creation/agw/batchUpdateAdDailyDeliverySeconds with { adsData: [{ adId, dailyDeliverySeconds }] },
// aavid and gfversion in the QUERY only). Every id, name and number here is made up.

const NAME = 'plan-edit-hours';
const go = makeGo(planEditHours, NAME);
// A 推直播间 放量 plan running 8 hours a day: the list row's field, and a fixed-duration field of its own value.
const live = (over = {}) => editPlan({ marGoal: 2, smartBidType: 7, dailyDeliverySeconds: '28800', deliverySeconds: '5400', ecpRoi2Goal: undefined, ...over });
const stateOf = (over = {}) => editStateFrom(editDetailOf(A, live(over)), A, 'x', ['hours']);
const livePlans = () => ({ [A]: live(), [B]: live({ name: '测试计划B', dailyDeliverySeconds: '3600' }) });
const bodyOf = (id, seconds) => JSON.stringify({ adsData: [{ adId: id, dailyDeliverySeconds: seconds }] });

test('hoursText is exact: whole hours, half hours, none set, and a count that is no multiple of half-hours is text no request asks for', () => {
    for (const [seconds, text] of [['0', '0'], ['1800', '0.5'], ['3600', '1'], ['5400', '1.5'], ['28800', '8'], ['30600', '8.5'], ['86400', '24'], ['90000', '25'], ['00003600', '1'], [3600, '1']]) assert.equal(hoursText(seconds), text, String(seconds));
    for (const [seconds, text] of [['1', '(1 seconds)'], ['3601', '(3601 seconds)'], ['900', '(900 seconds)'], ['86401', '(86401 seconds)']]) {
        assert.equal(hoursText(seconds), text, seconds);
    }
    assert.match(hoursText(null), /^\(unknown: the detail carries no daily delivery time\)$/);
    assert.match(hoursText(undefined), /^\(unknown/);
    for (const bad of ['-1', '1.5', 'abc', '', ' ', ' 60', '1e3', 1.5, -1, NaN, {}, [], true, 10n]) assert.throws(() => hoursText(bad), /takes a whole number of seconds/, String(bad));
});

test('parseHours: plain digits in steps of half an hour, 0.5 to 24 to write, exact seconds; sign, unit, exponent, spaces, other decimals and the bounds are decided', () => {
    const ok = (v, o = {}) => parseHours(v, { label: 'x', ...o });
    assert.deepEqual(ok('8'), { text: '8', halves: 16, seconds: 28800 });
    assert.deepEqual(ok('8.5'), { text: '8.5', halves: 17, seconds: 30600 });
    assert.deepEqual(ok('0.5'), { text: '0.5', halves: 1, seconds: 1800 });
    assert.deepEqual(ok('24'), { text: '24', halves: 48, seconds: 86400 });
    assert.deepEqual(ok('8.50'), { text: '8.5', halves: 17, seconds: 30600 }, 'trailing zeros are the same hours');
    assert.deepEqual(ok('8.0'), { text: '8', halves: 16, seconds: 28800 });
    assert.equal(ok(8.5).seconds, 30600, 'a JSON number reads as its shortest text');
    assert.equal(ok(24).text, '24');
    assert.deepEqual(ok('0', { bounded: false }), { text: '0', halves: 0, seconds: 0 }, 'a baseline (--from) may be "none set"');
    assert.equal(ok('24', { bounded: false }).seconds, 86400);
    for (const bad of ['0', '0.0', '24.5', '25', '100', '1000', '8.25', '8.3', '8.75', '8.05', '0.25', '-1', '+8', ' 8', '8 ', '8.', '.5', '08', '8h', '8小时', '1e1', '0x8', '', 'abc', '８']) {
        assert.throws(() => ok(bad), /usage|must be|multiple of 0\.5|between 0\.5 and 24|far above/i, JSON.stringify(bad));
    }
    for (const bad of [0, -1, 24.5, 0.1 + 0.2, NaN, Infinity, 1e21, true, false, null, undefined, {}, [], 10n]) assert.throws(() => ok(bad), /must be|multiple|between/i, String(bad));
    for (const bad of ['24.5', '25', '8.25', '-1', '1e1']) assert.throws(() => ok(bad, { bounded: false }), /usage|must be|multiple|above 24|far above/i, `unbounded ${bad}`);
    assert.throws(() => ok('9'.repeat(200)), /^.*x.*…/s, 'a long value is cut in the message');
    assert.equal(ok('0.5').seconds / 3600, 0.5);
});

test('hoursBody is the row editor\'s `P`: one plan, { adsData: [{ adId, dailyDeliverySeconds }] }, the seconds a whole number of half-hours between 0.5 and 24 hours; refusals', () => {
    assert.equal(JSON.stringify(hoursBody({ id: A, seconds: 30600 })), bodyOf(A, 30600));
    assert.deepEqual(Object.keys(hoursBody({ id: A, seconds: 1800 })), ['adsData']);
    assert.deepEqual(Object.keys(hoursBody({ id: A, seconds: 1800 }).adsData[0]), ['adId', 'dailyDeliverySeconds']);
    for (const bad of [{ id: 1, seconds: 3600 }, { id: A, seconds: 0 }, { id: A, seconds: 1799 }, { id: A, seconds: 1801 }, { id: A, seconds: 86401 }, { id: A, seconds: 88200 }, { id: A, seconds: -1800 }, { id: A, seconds: '3600' },
        { id: A, seconds: 3600.5 }, { id: A }, { id: '', seconds: 3600 }, { seconds: 3600 }]) {
        assert.throws(() => hoursBody(bad), /a plan id and whole half-hours/, JSON.stringify(bad));
    }
});

test('the fixture tells its fields apart: the list field and the fixed-duration field hold different values, and the daily hours differ from every other number in the plan', () => {
    const s = stateOf();
    assert.deepEqual([s.dailySeconds, s.dailySecondsFrom], ['28800', 'dailyDeliverySeconds']);
    assert.equal(editDetailOf(A, live()).data.adDetailInfo.deliverySeconds, '5400');
    assert.notEqual(live().dailyDeliverySeconds, live().deliverySeconds);
    assert.deepEqual([s.marGoal, s.smartBidType, s.adOptType], [2, 7, 0]);
});

test('editStateFrom reads the daily hours from dailyDeliverySeconds ONLY — the detail\'s deliverySeconds is the page\'s fixed duration, a different quantity, and is never taken for the hours (EV-1); absent is unknown (null); a value of another type is SCHEMA_MISMATCH; the permission flag is read on its own', () => {
    assert.deepEqual([stateOf().dailySeconds, stateOf().dailySecondsFrom], ['28800', 'dailyDeliverySeconds']);
    // EV-1: no dailyDeliverySeconds next to a deliverySeconds (of whatever value, even one that would make a fine number of hours): the hours are UNKNOWN
    for (const over of [{ dailyDeliverySeconds: undefined }, { dailyDeliverySeconds: undefined, deliverySeconds: '28800' }, { dailyHidden: true, deliverySeconds: '28800' }]) {
        const only = stateOf(over);
        assert.deepEqual([only.dailySeconds, only.dailySecondsFrom], [null, null], JSON.stringify(over));
        assert.equal(currentHours(only), '(unknown: the detail carries no daily delivery time)', JSON.stringify(over));
    }
    assert.equal(editDetailOf(A, live({ dailyHidden: true, deliverySeconds: '28800' })).data.adDetailInfo.deliverySeconds, '28800', 'the fixture keeps the fixed-duration field when it hides the hours');
    const none = stateOf({ hoursHidden: true });
    assert.deepEqual([none.dailySeconds, none.dailySecondsFrom], [null, null]);
    assert.equal(currentHours(none), '(unknown: the detail carries no daily delivery time)');
    const read = (mutate) => editStateFrom((() => { const d = editDetailOf(A, live()); mutate(d.data.adDetailInfo); return d; })(), A, 'x', ['hours']);
    assert.equal(read((i) => { i.dailyDeliverySeconds = 1800; }).dailySeconds, '1800');
    for (const bad of ['abc', -5, 1.5, true, {}]) assert.throws(() => read((i) => { i.dailyDeliverySeconds = bad; }), /SCHEMA_MISMATCH.*dailyDeliverySeconds/, String(bad));
    assert.equal(stateOf({ hoursEditable: false, hoursMessage: '直播计划不可修改' }).flags.hours.allowed, false);
    assert.equal(stateOf({ hoursEditable: false, hoursMessage: '直播计划不可修改' }).flags.hours.because, '直播计划不可修改');
    assert.equal(stateOf({ hoursEditable: true }).flags.hours.allowed, true);
});

test('unsoundReasons / blockReasons: only a deleted plan cannot be compared; the editor is for 推直播间 放量 only; the platform\'s own flag blocks when it reads exactly false; each is read from its own field', () => {
    assert.deepEqual(unsoundReasons(stateOf()), []);
    assert.match(unsoundReasons(stateOf(DELETED)).join(), /reads as deleted \(adDeliveryType 4\)/);
    assert.deepEqual(blockReasons(stateOf()), []);
    assert.match(blockReasons(stateOf({ marGoal: 1 })).join(), /推直播间 plans with 放量 only \(marGoal 1, smartBidType 7 here\)/);
    assert.match(blockReasons(stateOf({ smartBidType: 0 })).join(), /\(marGoal 2, smartBidType 0 here\)/);
    assert.match(blockReasons(stateOf({ marGoal: 1, smartBidType: 0 })).join(), /marGoal 1, smartBidType 0/);
    assert.match(blockReasons(stateOf({ hoursEditable: false, hoursMessage: '不可修改' })).join(), /the platform says changing the daily delivery hours is not allowed for this plan \(its permission flag reads false: 不可修改\)/);
    assert.match(blockReasons(stateOf({ hoursEditable: false })).join(), /its permission flag reads false, no reason given/);
    assert.deepEqual(blockReasons(stateOf({ editEditable: false, aigcEditable: false })), [], 'the other flags say nothing about the hours');
    assert.equal(blockReasons(stateOf({ marGoal: 1, hoursEditable: false })).length, 2);
});

test('parseHoursAnswer attributes the editor\'s reading: results[0] status 2 without an error is done, status 3 is a failure with its words; the row is the one plan\'s (no id needed); anything else is an anomaly', () => {
    const outcome = (data) => attributeOutcome(parseHoursAnswer(data, { expectedIds: [A], idKind: 'id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [] }), A);
    assert.equal(outcome({ results: [{ status: 2, error: null }] }).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome({ results: [{ status: 2 }] }).outcome, 'ACCEPTED_UNVERIFIED');
    const failed = outcome({ results: [{ status: 3, error: { errorMessage: '超出范围' } }] });
    assert.deepEqual([failed.outcome, failed.detail], ['FAILED', '超出范围']);
    assert.equal(outcome({ results: [{ status: 3 }] }).outcome, 'FAILED', 'status 3 without words: the default text stands in');
    for (const bad of [{ results: [{ status: 9 }] }, { results: [{ status: 2, error: { errorMessage: '矛盾' } }] }, { results: [{ status: 2 }, { status: 2 }] }, { results: [null] }, { results: {} },
        { results: [[]] }, { results: [{}] }, { results: [{ status: '2' }] }]) {
        assert.equal(outcome(bad).outcome, 'INDETERMINATE', JSON.stringify(bad));
    }
    assert.equal(outcome({}).outcome, 'ACCEPTED_UNVERIFIED', 'no results at all acknowledges nobody: the read-back decides');
    assert.equal(outcome({ results: [] }).outcome, 'INDETERMINATE', 'an empty list is not "one result"');
    assert.equal(outcome(undefined).outcome, 'ACCEPTED_UNVERIFIED');
    const two = attributeOutcome(parseHoursAnswer({ results: [{ status: 2 }] }, { expectedIds: [A, B], idKind: 'id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [] }), A);
    assert.equal(two.outcome, 'INDETERMINATE', 'a request that named several plans is not read as the editor\'s');
});

test('a preview reads the plan and writes nothing: one GET, no write, the current and requested hours side by side, the request with its digits masked', async () => {
    const r = await go(['--id', A, '--to', '10.5'], fresh('ok', livePlans()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/creation/v1/ad/ad-detail-plus']);
    assert.deepEqual(writesOf(r), []);
    const res = r.json();
    assert.equal(res.command, 'plan-edit-hours');
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['8', '10.5', 'PREVIEW']);
    assert.equal(res.request.path, HOURS_PATH);
    assert.deepEqual(res.request.query, { aavid: '<digits>', gfversion: GFVERSION });
    assert.deepEqual(res.request.body, { adsData: [{ adId: A, dailyDeliverySeconds: 37800 }] });
    assert.deepEqual(res.requested, [{ id: A, hours: '10.5', dailyDeliverySeconds: 37800 }]);
    assert.deepEqual([res.state[0].hours, res.state[0].dailySecondsFrom, res.state[0].marGoal, res.state[0].smartBidType, res.state[0].hoursEditable], ['8', 'dailyDeliverySeconds', 2, 7, true]);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.readBackFieldGrade, 'C');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('a plan already at the requested hours says so and shows no request', async () => {
    const r = await go(['--id', A, '--to', '8', '--execute'], fresh('ok', livePlans()));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writesOf(r), []);
    assert.equal(r.json().request, undefined);
    assert.equal(r.json().evidence, null);
    const same = await go(['--id', A, '--to', '8.0'], fresh('ok', livePlans()));
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED', '8.0 is 8');
});

test('change the hours for real, with the identity check first: identity, state, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, and the way back', async () => {
    const state = fresh('ok', livePlans());
    const r = await go(['--id', A, '--to', '10.5', '--from', '8', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /ad/api/v1/account/user/info', 'GET /ad/api/creation/v1/ad/ad-detail-plus', 'GET /ad/api/creation/v1/ad/ad-detail-plus', `POST ${HOURS_PATH}`, 'GET /ad/api/creation/v1/ad/ad-detail-plus',
    ]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.equal(state.plans[A].dailyDeliverySeconds, '37800');
    assert.equal(state.plans[B].dailyDeliverySeconds, '3600', 'the plan that was not a target is untouched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, '10.5');
    assert.match(item(r).detail, /Checked unchanged: name, budget, budgetMode, budgetModeView, smartBidType, ecpRoi2Goal, adOptType/);
    assert.deepEqual(res.restore, [{ targetId: A, to: '8', from: '10.5' }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(res.answer, { isAsync: null, taskId: null, results: 1 });
    noSecrets(r);
});

test('THE REQUEST FIDELITY: what is sent equals, literally, the request derived from the row editor — method, path, content type, query, one adsData element, integer seconds, string id', async () => {
    const r = await go(['--id', A, '--to', '0.5', '--execute'], fresh('ok', livePlans()));
    assert.equal(r.code, 0, r.err);
    const [w] = writesOf(r);
    assert.equal(writesOf(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, HOURS_PATH);
    assert.equal(HOURS_PATH, '/ad/api/creation/agw/batchUpdateAdDailyDeliverySeconds');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedPost(w);
    assert.equal(w.body, bodyOf(A, 1800));
    assert.equal(JSON.parse(w.body).aavid, undefined, 'the account is in the query only');
    for (const [hours, seconds] of [['0.5', 1800], ['1', 3600], ['7.5', 27000], ['8', 28800], ['12', 43200], ['23.5', 84600], ['24', 86400]]) {
        const one = await go(['--id', A, '--to', hours, '--execute'], fresh('ok', { [A]: live({ dailyDeliverySeconds: '7200' }) }));
        assert.equal(one.code, 0, `${hours}: ${one.err}`);
        assert.equal(writesOf(one)[0].body, bodyOf(A, seconds), hours);
        assert.equal(one.state.plans[A].dailyDeliverySeconds, String(seconds), hours);
    }
    // the agreement (exactly one plan)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: A, to: 9.5, from: '8' }] }));
    const agreed = await go(['--agreement', file, '--execute'], fresh('ok', livePlans()));
    assert.equal(agreed.code, 0, agreed.err);
    assert.equal(writesOf(agreed)[0].body, bodyOf(A, 34200));
    const two = path.join(dir, 'two.json');
    fs.writeFileSync(two, JSON.stringify({ targets: [{ id: A, to: 9 }, { id: B, to: 9 }] }));
    const refused = await go(['--agreement', two, '--execute'], fresh('ok', livePlans()), { expectMade: 0 });
    assert.equal(refused.code, 2, 'ONE plan per run');
    // the account is the one the command was told
    const named = await go(['--id', A, '--to', '9', '--execute', '--aavid', OTHER_AAVID], fresh('ok', livePlans()));
    assert.deepEqual(writesOf(named)[0].query, { aavid: OTHER_AAVID, gfversion: GFVERSION });
    // what a preview requests is what a run sends
    const preview = await go(['--id', A, '--to', '9'], fresh('ok', livePlans()));
    assert.deepEqual(preview.json().request.body, { adsData: [{ adId: A, dailyDeliverySeconds: 32400 }] });
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once and still goes out', async () => {
    const state = fresh('ok', livePlans(), { shop: OTHER_SHOP });
    const r = await go(['--id', A, '--to', '9', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.plans[A].dailyDeliverySeconds, '28800');
    const plain = await go(['--id', A, '--to', '9', '--execute'], fresh('ok', livePlans()));
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
    assert.equal(plain.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the approved current hours: a plan that no longer reads them is STATE_CONFLICT and nothing is sent; --from 0 is "none set"; a re-read that moves before the write also stops it', async () => {
    const drift = await go(['--id', A, '--to', '9', '--from', '7', '--execute'], fresh('ok', livePlans()));
    assert.equal(drift.code, 1);
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.match(item(drift).detail, /approved baseline was 7, but this target currently reads 8/);
    assert.deepEqual(writesOf(drift), []);
    const none = await go(['--id', A, '--to', '9', '--from', '0', '--execute'], fresh('ok', { [A]: live({ dailyDeliverySeconds: '0', deliverySeconds: '0' }) }));
    assert.equal(none.code, 0, none.err);
    assert.equal(item(none).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(none).currentValue, '0');
    assert.equal(item(none).restore, null, 'no hours set before: nothing this command writes');
    assert.match(none.json().notes.join(), /no restore entry for .*none set/);
    const state = fresh('ok', livePlans());
    let reads = 0;
    state.readBroken = (id) => { reads += 1; return editDetailOf(id, live({ dailyDeliverySeconds: reads >= 2 ? '36000' : '28800' })); };
    const moved = await go(['--id', A, '--to', '9', '--from', '8', '--execute'], state);
    assert.equal(moved.code, 1);
    assert.match(item(moved).detail, /state changed after approval \(approved 8, now 10\)/);
    assert.deepEqual(writesOf(moved), []);
});

test('the page\'s own blocks: a 推商品 plan, a 控成本 live plan, a deleted plan and a plan whose permission flag reads false are FAILED with nothing sent, in a run and in a preview', async () => {
    for (const [label, over, reason] of [
        ['推商品', { marGoal: 1 }, /推直播间 plans with 放量 only \(marGoal 1, smartBidType 7 here\)/],
        ['live 控成本', { smartBidType: 0 }, /\(marGoal 2, smartBidType 0 here\)/],
        ['deleted', { ...DELETED }, /reads as deleted/],
        ['flag false', { hoursEditable: false, hoursMessage: '不可修改' }, /permission flag reads false: 不可修改/],
    ]) {
        const r = await go(['--id', A, '--to', '9', '--execute'], fresh('ok', { [A]: live(over) }));
        assert.equal(item(r).outcome, 'FAILED', label);
        assert.equal(item(r).notSent, true, label);
        assert.match(item(r).detail, reason, label);
        assert.deepEqual(writesOf(r), [], label);
        assert.equal(r.code, 1, label);
        const p = await go(['--id', A, '--to', '9'], fresh('ok', { [A]: live(over) }));
        assert.equal(item(p).blocked, true, label);
        assert.equal(p.json().request, undefined, label);
    }
    // a deleted plan reading the requested hours is FAILED (the value cannot be compared), a locked one that already reads them needs nothing
    const gone = await go(['--id', A, '--to', '8', '--execute'], fresh('ok', { [A]: live({ ...DELETED }) }));
    assert.equal(item(gone).outcome, 'FAILED');
    const locked = await go(['--id', A, '--to', '8', '--execute'], fresh('ok', { [A]: live({ hoursEditable: false }) }));
    assert.equal(item(locked).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(locked).blocked, false, 'not blocked: nothing would be written');
});

test('a plan whose detail carries no daily hours reads "(unknown)": it is still written, and ends ACCEPTED_UNVERIFIED when the read-back can never show the hours', async () => {
    const r = await go(['--id', A, '--to', '9', '--execute'], fresh('ok', { [A]: live({ hoursHidden: true }) }));
    assert.equal(item(r).currentValue, '(unknown: the detail carries no daily delivery time)');
    assert.equal(writesOf(r).length, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read (reported no value|shows \(unknown)/);
    assert.equal(r.json().state[0].dailySecondsFrom, null);
    assert.equal(r.code, 1);
    assert.equal(item(r).restore, null);
    assert.match(r.json().notes.join('\n'), /no restore entry for .*unknown/, 'F5(b): a written plan without a restore entry says why');
});

test('EV-1: the detail\'s deliverySeconds is never taken for the daily hours — with no dailyDeliverySeconds the hours are UNKNOWN: no NO_CHANGE_NEEDED, --from is not matched on an invented value, no restore entry, and the result says so', async () => {
    // the page's fixed-duration field happens to equal the requested hours (28800 seconds = 8 hours); the detail never carries dailyDeliverySeconds
    const fixedOnly = () => ({ [A]: live({ dailyDeliverySeconds: undefined, dailyHidden: true, deliverySeconds: '28800' }) });
    const unknown = '(unknown: the detail carries no daily delivery time)';
    const same = await go(['--id', A, '--to', '8', '--execute'], fresh('ok', fixedOnly()));
    assert.notEqual(item(same).outcome, 'NO_CHANGE_NEEDED', '8 hours asked for, deliverySeconds 28800: still not "already there"');
    assert.equal(writesOf(same).length, 1, 'the plan is written: its real hours were never read');
    assert.equal(item(same).currentValue, unknown);
    assert.equal(item(same).outcome, 'ACCEPTED_UNVERIFIED', 'the read-back cannot show hours the detail never carries');
    assert.equal(item(same).restore, null);
    assert.deepEqual(same.json().restore, []);
    assert.equal(same.json().state[0].hoursKnown, false);
    assert.equal(same.json().state[0].dailySecondsFrom, null);
    const notes = same.json().notes.join('\n');
    assert.match(notes, new RegExp(`${A}.*carries no dailyDeliverySeconds.*current daily hours are unknown`), 'the result says the hours are unknown');
    assert.match(notes, /deliverySeconds is a different field/, 'and says what deliverySeconds is');
    assert.match(notes, /no restore entry/);
    // --from 8 is NOT matched on the invented value: a conflict, nothing sent
    const from = await go(['--id', A, '--to', '10', '--from', '8', '--execute'], fresh('ok', fixedOnly()));
    assert.equal(item(from).outcome, 'STATE_CONFLICT');
    assert.match(item(from).detail, /approved baseline was 8, but this target currently reads \(unknown/);
    assert.deepEqual(writesOf(from), []);
    // a preview shows the hours as unknown (never "8") and carries the note
    const preview = await go(['--id', A, '--to', '10'], fresh('ok', fixedOnly()));
    assert.equal(item(preview).currentValue, unknown);
    assert.equal(preview.json().state[0].hoursKnown, false);
    assert.match(preview.json().notes.join('\n'), /current daily hours are unknown/);
    assert.match(preview.err, /current daily hours are unknown/, 'the note is also printed');
    // control: with the field there the hours are known, and there is no such note
    const known = await go(['--id', A, '--to', '10'], fresh('ok', livePlans()));
    assert.equal(known.json().state[0].hoursKnown, true);
    assert.equal(known.json().notes, undefined);
    // nothing to write (a blocked plan) says nothing about the hours of a request that is not made
    const blocked = await go(['--id', A, '--to', '10'], fresh('ok', { [A]: live({ dailyDeliverySeconds: undefined, dailyHidden: true, marGoal: 1 }) }));
    assert.equal(item(blocked).blocked, true);
    assert.equal(blocked.json().notes, undefined);
});

test('F5(b): every written plan that ends without a restore entry says why — a count that is no multiple of half-hours, hours that are unknown, none set — and a plan that has one says nothing', async () => {
    for (const [label, over, read] of [['odd seconds', { dailyDeliverySeconds: '28801' }, /28801 seconds/], ['unknown', { dailyHidden: true }, /unknown/], ['none set', { dailyDeliverySeconds: '0' }, /it read 0 before/]]) {
        const r = await go(['--id', A, '--to', '9', '--execute'], fresh('ok', { [A]: live(over) }));
        assert.equal(item(r).restore, null, label);
        assert.deepEqual(r.json().restore, [], label);
        const notes = (r.json().notes ?? []).join('\n');
        assert.match(notes, new RegExp(`no restore entry for ${A}`), label);
        assert.match(notes, read, `${label}: what it read before is in the note`);
    }
    const ok = await go(['--id', A, '--to', '9', '--execute'], fresh('ok', livePlans()));
    assert.equal(ok.json().restore.length, 1);
    assert.doesNotMatch((ok.json().notes ?? []).join('\n'), /no restore entry/);
    // a plan that was not written (conflict, blocked, already there) has no restore entry to explain
    const conflict = await go(['--id', A, '--to', '9', '--from', '7', '--execute'], fresh('ok', livePlans()));
    assert.doesNotMatch((conflict.json().notes ?? []).join('\n'), /no restore entry/);
});

test('F5(a): a result row that names ANOTHER plan is not attributed to the one plan (an anomaly: nothing is acknowledged); a row that names the plan is; a row with no id is the page\'s reading', async () => {
    const outcome = (data) => attributeOutcome(parseHoursAnswer(data, { expectedIds: [A], idKind: 'id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [] }), A);
    assert.equal(outcome({ results: [{ status: 2, objId: '1000000000000000099', error: null }] }).outcome, 'INDETERMINATE', 'a stranger\'s row acknowledges nobody');
    assert.equal(outcome({ results: [{ status: 3, objId: '1000000000000000099', error: { errorMessage: '不允许' } }] }).outcome, 'INDETERMINATE', 'nor does a stranger\'s failure fail the plan');
    assert.equal(outcome({ results: [{ status: 2, objId: A, error: null }] }).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome({ results: [{ status: 3, objId: A, error: { errorMessage: '不允许' } }] }).outcome, 'FAILED');
    assert.equal(outcome({ results: [{ status: 2, error: null }] }).outcome, 'ACCEPTED_UNVERIFIED', 'no id: the page\'s reading — the row is the one plan\'s');
    const stranger = await go(['--id', A, '--to', '9', '--execute'], fresh('stranger', livePlans()));
    assert.equal(item(stranger).outcome, 'OBSERVED_DESIRED_STATE', 'the read-back shows the hours, the answer was not clean');
    assert.match(stranger.json().anomalies.join('; '), /which was not a target of this write/);
    assert.notEqual(stranger.json().overall, 'VERIFIED');
    assert.equal(stranger.code, 1);
    assert.equal(writesOf(stranger).length, 1, 'never re-sent');
    const named = await go(['--id', A, '--to', '9', '--execute'], fresh('named', livePlans()));
    assert.equal(named.code, 0, named.err);
    assert.equal(item(named).outcome, 'VERIFIED_SUCCESS');
    assert.equal(named.json().anomalies, undefined);
});

test('the platform refuses the write with its words, fails the plan by name, or answers something the page never reads: each is the outcome the evidence earns, ONE write, never re-sent', async () => {
    const refuse = await go(['--id', A, '--to', '9', '--execute'], fresh('refuse', livePlans()));
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.match(item(refuse).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(refuse).detail, /A later read confirms the value did not change/);
    assert.deepEqual(refuse.json().restore, []);
    noSecrets(refuse);
    const failed = await go(['--id', A, '--to', '9', '--execute'], fresh('failed', livePlans()));
    assert.equal(item(failed).outcome, 'FAILED');
    assert.match(item(failed).detail, /^每日投放时长超出范围/);
    assert.equal(failed.state.plans[A].dailyDeliverySeconds, '28800');
    assert.deepEqual(failed.json().restore, []);
    for (const [mode, words] of [['badstatus', /status is neither 2 nor 3/], ['status2error', /status 2 \(done\) and also carries an error/], ['extrarows', /answer lists 2 results/], ['notlist', /results is present but is not a list/], ['nullrow', /not an object/]]) {
        const r = await go(['--id', A, '--to', '9', '--execute'], fresh(mode, livePlans()));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(r.json().anomalies.join('; '), words, mode);
        assert.equal(r.code, 1, mode);
        assert.equal(writesOf(r).length, 1, `${mode}: never re-sent`);
    }
    const none = await go(['--id', A, '--to', '9', '--execute'], fresh('noresults', livePlans()));
    assert.equal(item(none).outcome, 'VERIFIED_SUCCESS', 'no results list: acceptance without a list, the read-back is what makes it VERIFIED');
    const ignored = await go(['--id', A, '--to', '9', '--execute'], fresh('ignored', livePlans()));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    const side = await go(['--id', A, '--to', '9', '--execute'], fresh('sideeffect', livePlans()));
    assert.equal(item(side).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side).detail, /budget: 9900000 -> 1234500/);
});

test('a lost answer, an empty 200, an asynchronous answer, a wall and a login answer: OBSERVED_DESIRED_STATE / ACCEPTED_UNVERIFIED with a note / INDETERMINATE with exit 76 / exit 77', async () => {
    const lost = await go(['--id', A, '--to', '9', '--execute'], fresh('lost', livePlans()));
    assert.equal(lost.state.plans[A].dailyDeliverySeconds, '32400');
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(writesOf(lost).length, 1);
    assert.deepEqual(lost.json().restore, [{ targetId: A, to: '8', from: '9' }]);
    const empty = await go(['--id', A, '--to', '9', '--execute'], fresh('empty', livePlans()));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const async = await go(['--id', A, '--to', '9', '--execute'], fresh('async', livePlans()));
    assert.equal(async.code, 1);
    assert.equal(item(async).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(async.json().answer.isAsync, true);
    assert.match(async.err, /processes this change asynchronously \(isAsync true\)/);
    const wall = await go(['--id', A, '--to', '9', '--execute'], fresh('wall', livePlans()));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), `POST ${HOURS_PATH}`, 'nothing was read after the wall');
    const login = await go(['--id', A, '--to', '9', '--execute'], fresh('login', livePlans()));
    assert.equal(login.code, 77);
    const readWall = fresh('ok', livePlans());
    readWall.readBroken = () => raw({ sent: true, status: 429, text: '{}', headerNames: [] });
    const stopped = await go(['--id', A, '--to', '9', '--execute'], readWall);
    assert.equal(stopped.code, 76);
    assert.deepEqual(writesOf(stopped), []);
});

test('the way back: a run\'s restore, written as an agreement, is accepted by the same command; a stale one is a conflict; hours it read that it does not write have no way back', async () => {
    const state = fresh('ok', livePlans());
    const first = await go(['--id', A, '--to', '10', '--from', '8', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const back = path.join(dir, 'back.json');
    fs.writeFileSync(back, JSON.stringify({ targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }));
    const undone = await go(['--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(state.plans[A].dailyDeliverySeconds, '28800', 'restored');
    assert.deepEqual(undone.json().restore, [{ targetId: A, to: '10', from: '8' }]);
    state.plans[A].dailyDeliverySeconds = '14400';
    const stale = await go(['--agreement', back, '--execute'], state);
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.equal(state.plans[A].dailyDeliverySeconds, '14400');
    // a count that is no multiple of half-hours: written over, no way back
    const odd = await go(['--id', A, '--to', '9', '--execute'], fresh('ok', { [A]: live({ dailyDeliverySeconds: '4000' }) }));
    assert.equal(odd.code, 0, odd.err);
    assert.equal(item(odd).currentValue, '(4000 seconds)');
    assert.equal(item(odd).restore, null);
});

test('usage errors come before anything is opened or sent: ids, hours, agreement and account are checked before a transport exists', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, JSON.stringify({ targets: [{ id: A, to: '8.25' }] }));
    for (const argv of [
        [], ['--to', '8'], ['--id', A], ['--id', 'abc', '--to', '8'], ['--id', `${A},${B}`, '--to', '8'], ['--id', '0', '--to', '8'], ['--id', A, '--to', '0'], ['--id', A, '--to', '24.5'],
        ['--id', A, '--to', '8.25'], ['--id', A, '--to', '1e1'], ['--id', A, '--to', '-1'], ['--id', A, '--to', '8h'], ['--id', A, '--to', '8', '--from', '25'], ['--id', A, '--to', '8', '--from', 'x'],
        ['--agreement', '/nonexistent.json'], ['--agreement', bad], ['--id', A, '--to', '8', '--agreement', bad], ['--id', A, '--to', '8', '--aavid', 'abc'],
        ['--id', A, '--to', '8', '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], ['--id', A, '--to', '8', '--transport', 'http'],
    ]) {
        const r = await go(argv, fresh('ok', livePlans()), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.factory.sent, [], `${argv.join(' ')}: nothing was sent`);
    }
});

test('DY_TRANSPORT never turns this write into an HTTP write; the command reaches no write path but its own', async () => {
    const state = fresh('ok', livePlans());
    const r = await go(['--id', A, '--to', '9', '--execute'], state, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.transports[0].kind, 'page');
    assert.deepEqual(otherWritesOf(r), []);
    assert.deepEqual(r.factory.sent.filter((s) => s.method === 'POST' && s.path !== HOURS_PATH), []);
    for (const p of OTHER_WRITE_PATHS) assert.equal(r.seen.some((s) => s.endsWith(p)), false, p);
    const refused = await go(['--id', A, '--to', '9', '--execute', '--transport', 'http'], fresh('ok', livePlans()), { env: { DY_TRANSPORT: 'http' }, expectMade: 0 });
    assert.equal(refused.code, 2);
    assert.match(refused.err, /--transport http is not available for this write command/);
});

test('help: the first line names what it changes, the page function, the grade and the unverified read-back field are stated, the transport paragraph is the write one', async () => {
    const r = await runAt(['--help'], planEditHours, NAME, pageFactory(() => ({})));
    assert.equal(r.code, 0);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(r.out.split('\n')[0], /^dy qianchuan plan-edit-hours — change the daily delivery hours of ONE 推直播间 放量 plan \(WRITE: a preview unless --execute\)$/);
    assert.match(flat, /POST \/ad\/api\/creation\/agw\/batchUpdateAdDailyDeliverySeconds \{ adsData: \[\{ adId, dailyDeliverySeconds \}\] \}/);
    assert.match(flat, /WHETHER THE PLAN DETAIL CARRIES THE DAILY HOURS IS NOT SEEN for a 推直播间 plan/);
    // EV-1: only dailyDeliverySeconds is the hours; deliverySeconds is another quantity and is not read
    assert.match(flat, /reads the detail's dailyDeliverySeconds ONLY/);
    assert.match(flat, /deliverySeconds is the page's fixed duration, a different quantity, and is never read as the hours/);
    assert.match(flat, /hours are unknown: nothing is compared with --to or --from, there is no restore entry/);
    assert.doesNotMatch(flat, /dailyDeliverySeconds, else deliverySeconds/);
    // like F4 for AIGC: the help promises what the request carries, not what the platform does with the plan
    assert.doesNotMatch(flat, /hours and nothing else/);
    assert.match(flat, /its request carries nothing else \(what the platform does besides is compared before and after/);
    assert.match(flat, /grade B \(the plan table's row editor code; no native request capture; the detail field of the hours is grade C\)/);
    assert.match(flat, /--transport <t> page \(the only one a write has\)/);
    assert.doesNotMatch(r.out, /--session-file|--session-from|sent by this process with the cookies|with --transport http/);
    assert.match(flat, /0\.5 to 24 in steps of 0\.5/);
    assert.match(flat, /Restore: the same command with --to/);
});

test('targetsOf on its own: the flags, the agreement, and every refusal', () => {
    assert.deepEqual(targetsOf({ id: A, to: '8.5', from: '8' }).map((x) => [x.id, x.to.text, x.from.text]), [[A, '8.5', '8']]);
    assert.equal(targetsOf({ id: A, to: '8' })[0].from, null);
    assert.throws(() => targetsOf({ id: A, to: '8', agreement: '/x.json' }), /give --agreement or --id\/--to\/--from, not both/);
    assert.throws(() => targetsOf({ to: '8' }), /--id is required/);
    assert.throws(() => targetsOf({ id: A }), /--to is required/);
    assert.throws(() => targetsOf({ id: `${A},${B}`, to: '8' }), /at most 1|takes at most 1/);
    assert.equal(seenOf({ sent: [] }).length, 0);
    assert.equal(NOW > 0, true);
});
