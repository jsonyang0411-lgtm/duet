import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planEditSchedule from '../src/commands/qianchuan/plan-edit-schedule.mjs';
import {
    LONG_TERM, blockReasons, endOfDayUnix, endText, endTimeOf, parseEnd, scheduleBody, scheduleTypeOf, startDay, targetsOf, unsoundReasons,
} from '../src/commands/qianchuan/plan-edit-schedule.mjs';
import { editStateFrom, parseScheduleAnswer } from '../src/commands/qianchuan/plan-edit-common.mjs';
import { attributeOutcome } from '../src/write-plan.mjs';
import {
    A, AAVID, B, C, FAR_END, GFVERSION, NOW, OFF, OTHER_AAVID, OTHER_SHOP, OTHER_WRITE_PATHS, SCHEDULE_PATH, SHOP, TODAY, DELETED, assertSignedPost, bj, editDetailOf, editPlan,
    fresh, item, makeGo, noSecrets, otherWritesOf, pageFactory, raw, runAt, writesOf,
} from './qianchuan-plan-edit-helpers.mjs';

// The write `qianchuan plan-edit-schedule`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page transport,
// the page's own rules one by one, and the request FIDELITY check — the request the command builds equals, literally, the one derived from the plan
// table's own code (uni-pmc index~22 `schedule` @50848 → `P_E({ forceAsync, adsData })` @52781 → POST /ad/api/pmc/v1/batch_update_schedule_type with
// { forceAsync, adsData: [{ adId, schedule: { scheduleType, endTime } }] }, endTime = the Unix seconds of 23:59:59 of the date, aavid and gfversion in the
// QUERY only). The clock is pinned (2026-10-01 12:00 Beijing). Every id, name and number here is made up.

const NAME = 'plan-edit-schedule';
const go = makeGo(planEditSchedule, NAME);
const D1 = '2026-10-12';
const D2 = '2026-11-03';
const end = (date) => bj(date, '23:59:59');
const bodyOf = (entries) => JSON.stringify({ forceAsync: false, adsData: entries.map(([id, scheduleType, endTime]) => ({ adId: id, schedule: { scheduleType, endTime } })) });

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// units

test('parseEnd: long-term or a real calendar day, nothing else; a day to WRITE is not before today; every bad value is a usage error; "constructor" and "__proto__" are just bad text', () => {
    assert.deepEqual(parseEnd('long-term', { label: 'x' }), { text: 'long-term', kind: 'long-term', date: null });
    assert.deepEqual(parseEnd('2026-10-12', { label: 'x' }), { text: '2026-10-12', kind: 'date', date: '2026-10-12' });
    assert.equal(parseEnd(TODAY, { label: 'x', today: TODAY }).date, TODAY, 'today itself passes the validator');
    assert.equal(parseEnd('2028-02-29', { label: 'x', today: TODAY }).date, '2028-02-29', 'a leap day');
    assert.equal(parseEnd('2026-09-01', { label: 'x' }).date, '2026-09-01', 'a baseline (--from) may lie in the past');
    assert.throws(() => parseEnd('2026-09-30', { label: '--to', today: TODAY }), /--to 2026-09-30 is before today \(2026-10-01, Beijing\).*投放结束时间需>=当天/);
    for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '2027-02-29', '2026-10-32', ' 2026-10-12', '2026-10-12 ', '2026/10/12', '20261012', '2026-1-2', 'Long-Term', 'LONG-TERM', 'longterm',
        'long term', 'none', '', ' ', '2026-10-12T00:00:00', '2026-10-12 23:59:59', 'constructor', '__proto__', 'toString', '１２', '2026-10-12\n']) {
        assert.throws(() => parseEnd(bad, { label: 'x' }), /usage|must be a real date/i, JSON.stringify(bad));
    }
    for (const bad of [20261012, 1, 0, null, undefined, true, false, {}, [], ['2026-10-12'], 10n]) {
        assert.throws(() => parseEnd(bad, { label: 'x' }), /must be text/, String(bad));
    }
    assert.throws(() => parseEnd('9'.repeat(200), { label: '--to' }), /^.*--to.*…/s, 'a long value is cut in the message');
});

test('endOfDayUnix is 23:59:59 Beijing time of the day, exactly (the page\'s dayjs(date).endOf("day").unix() on a Beijing clock): month ends, a leap day, the year end, refusals', () => {
    assert.equal(endOfDayUnix('2026-10-20'), Date.UTC(2026, 9, 20, 15, 59, 59) / 1000);
    assert.equal(endOfDayUnix('2026-10-20'), bj('2026-10-20', '23:59:59'));
    assert.equal(endOfDayUnix('2028-02-29'), Date.UTC(2028, 1, 29, 15, 59, 59) / 1000);
    assert.equal(endOfDayUnix('2026-12-31'), Date.UTC(2026, 11, 31, 15, 59, 59) / 1000);
    assert.equal(endOfDayUnix('2026-01-01') - endOfDayUnix('2025-12-31'), 86400, 'consecutive days are 86400 seconds apart');
    for (const bad of ['2026-02-30', '', 'today', 20261012, null, undefined, '2026-10-12 ']) assert.throws(() => endOfDayUnix(bad), /takes a real date/, String(bad));
});

test('endTimeOf / scheduleTypeOf: a date is STARTEND with the end of that day; long-term is FROMTIME with the end of TODAY (the page sends it: dayjs(undefined) is now)', () => {
    assert.equal(scheduleTypeOf({ kind: 'date', date: D1 }), 2);
    assert.equal(scheduleTypeOf({ kind: 'long-term', date: null }), 1);
    assert.equal(endTimeOf({ kind: 'date', date: D1 }, TODAY), end(D1));
    assert.equal(endTimeOf({ kind: 'long-term', date: null }, TODAY), end(TODAY));
    assert.notEqual(end(D1), end(TODAY), 'the fixture tells the two days apart');
});

test('endText reads long-term (type 1), the Beijing date of endTime (type 2: 23:59:59 and 00:00:00 fall on their own days), an unknown type as a text no plan is "at"; a bad endTime is SCHEMA_MISMATCH — or "(unreadable end)" for a plan that will not be written', () => {
    const at = (over) => ({ scheduleType: 2, endSeconds: String(end('2026-10-20')), ...over });
    assert.equal(endText(at({ scheduleType: 1 }), 'x'), 'long-term');
    assert.equal(endText(at({ scheduleType: 1, endSeconds: FAR_END }), 'x'), 'long-term', 'the far end a long-term plan carries is not read');
    assert.equal(endText(at({}), 'x'), '2026-10-20');
    assert.equal(endText(at({ endSeconds: String(bj('2026-10-20', '00:00:00')) }), 'x'), '2026-10-20');
    assert.equal(endText(at({ endSeconds: String(bj('2026-10-21', '00:00:00') - 1) }), 'x'), '2026-10-20');
    assert.equal(endText(at({ endSeconds: String(bj('2026-10-21', '00:00:00')) }), 'x'), '2026-10-21');
    assert.equal(endText(at({ scheduleType: 3 }), 'x'), '(unknown: scheduleType 3)');
    assert.equal(endText(at({ scheduleType: 4 }), 'x'), '(unknown: scheduleType 4)');
    for (const bad of ['0', '-5', 'abc', '', null, undefined]) {
        assert.throws(() => endText(at({ endSeconds: bad }), 'x'), /SCHEMA_MISMATCH.*"endTime"/, String(bad));
        assert.equal(endText(at({ endSeconds: bad }), 'x', { strict: false }), '(unreadable end)', String(bad));
    }
});

test('startDay is the start date in Beijing time, null when the start is not a positive number of seconds', () => {
    assert.equal(startDay({ startSeconds: String(bj('2026-09-20')) }), '2026-09-20');
    assert.equal(startDay({ startSeconds: String(bj('2026-09-20', '23:59:59')) }), '2026-09-20');
    assert.equal(startDay({ startSeconds: '0' }), null);
    assert.equal(startDay({ startSeconds: null }), null);
});

test('scheduleBody is the page\'s `_`: forceAsync first, then adsData of { adId, schedule: { scheduleType, endTime } }, in that key order; integers; refusals', () => {
    const body = scheduleBody([{ id: A, scheduleType: 2, endTime: end(D1) }, { id: B, scheduleType: 1, endTime: end(TODAY) }]);
    assert.equal(JSON.stringify(body), bodyOf([[A, 2, end(D1)], [B, 1, end(TODAY)]]));
    assert.deepEqual(Object.keys(body), ['forceAsync', 'adsData']);
    assert.deepEqual(Object.keys(body.adsData[0]), ['adId', 'schedule']);
    assert.deepEqual(Object.keys(body.adsData[0].schedule), ['scheduleType', 'endTime']);
    assert.equal(scheduleBody(Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), scheduleType: 2, endTime: end(D1) }))).forceAsync, false);
    assert.throws(() => scheduleBody([]), /takes 1 to 10 plans/);
    assert.throws(() => scheduleBody(Array.from({ length: 11 }, (_, i) => ({ id: String(i + 1), scheduleType: 2, endTime: end(D1) }))), /takes 1 to 10 plans/);
    for (const bad of [{ id: 1, scheduleType: 2, endTime: end(D1) }, { id: A, scheduleType: 3, endTime: end(D1) }, { id: A, scheduleType: 0, endTime: end(D1) }, { id: A, scheduleType: '2', endTime: end(D1) },
        { id: A, scheduleType: 2, endTime: 0 }, { id: A, scheduleType: 2, endTime: -1 }, { id: A, scheduleType: 2, endTime: 1.5 }, { id: A, scheduleType: 2, endTime: String(end(D1)) }, { id: A, scheduleType: 2 }, { id: '', scheduleType: 2, endTime: 1 }]) {
        assert.throws(() => scheduleBody([bad]), /needs a plan id, a schedule type of 1 or 2 and an end in Unix seconds/, JSON.stringify(bad));
    }
});

const stateOf = (over = {}) => editStateFrom(editDetailOf(A, editPlan(over)), A, 'x', ['schedule']);
const target = (to) => ({ id: A, to: parseEnd(to, { label: 'x' }) });

test('the fixture tells its fields apart: start, end, modify time, budget and ids are all different values', () => {
    const p = editPlan();
    const values = [p.startTime, p.endTime, p.modifyTime, p.budget, FAR_END, A, B, C];
    assert.equal(new Set(values.map(String)).size, values.length);
    const s = stateOf();
    assert.deepEqual([s.scheduleType, s.smartBidType, s.marGoal, s.adOptType], [2, 0, 1, 0], 'small codes coincide (0 / 0): the truth-table rows below move each one on its own');
});

test('unsoundReasons: only a deleted plan and a schedule type other than 1 / 2 cannot be compared; each is read from its own field', () => {
    assert.deepEqual(unsoundReasons(stateOf()), []);
    assert.deepEqual(unsoundReasons(stateOf({ scheduleType: 1 })), []);
    assert.deepEqual(unsoundReasons(stateOf({ ...OFF })), [], 'the on/off switch has nothing to do with the schedule');
    assert.match(unsoundReasons(stateOf(DELETED)).join(), /reads as deleted \(adDeliveryType 4\)/);
    assert.match(unsoundReasons(stateOf({ scheduleType: 3 })).join(), /schedule type is DAYS \(scheduleType 3\), neither long-term \(1\) nor a date \(2\)/);
    assert.match(unsoundReasons(stateOf({ scheduleType: 4 })).join(), /is WEEKLY \(scheduleType 4\)/);
    assert.match(unsoundReasons(stateOf({ scheduleType: 9 })).join(), /is unknown \(scheduleType 9\)/);
    assert.match(unsoundReasons({ deleted: false, scheduleType: 'constructor' }).join(), /is unknown \(scheduleType constructor\)/, 'a code sent as text has no name');
});

test('blockReasons: the page\'s own rules, one by one — kind (推商品 控成本 only), frozen, 整体支付ROI, fixed duration, 7-day budget, end not after start; each read from its own field', () => {
    assert.deepEqual(blockReasons(stateOf(), target(D1)), []);
    assert.deepEqual(blockReasons(stateOf(), target('long-term')), []);
    assert.match(blockReasons(stateOf({ marGoal: 2 }), target(D1)).join(), /推商品 plans with 控成本 投放 only \(marGoal 2, smartBidType 0 here\)/);
    assert.match(blockReasons(stateOf({ smartBidType: 7 }), target(D1)).join(), /\(marGoal 1, smartBidType 7 here\)/);
    assert.match(blockReasons(stateOf({ adDeliveryType: 51, adDeliveryName: '已冻结' }), target(D1)).join(), /reads as frozen \(adDeliveryType 51\)/);
    assert.deepEqual(blockReasons(stateOf({ adDeliveryType: 5 }), target(D1)), [], 'a different delivery state is not frozen');
    assert.match(blockReasons(stateOf({ deepExternalAction: 326 }), target(D1)).join(), /整体支付ROI.*deepExternalAction 326/);
    assert.deepEqual(blockReasons(stateOf({ deepExternalAction: 326, authorPureBlockHitGray: true }), target(D1)), [], 'the platform\'s block-gray flag lifts the page\'s filter');
    assert.deepEqual(blockReasons(stateOf({ deepExternalAction: 576 }), target(D1)), []);
    assert.match(blockReasons(stateOf({ deliverySeconds: '1800' }), target(D1)).join(), /固定时长无法设置开始结束时间/);
    assert.deepEqual(blockReasons(stateOf({ deliverySeconds: '0' }), target(D1)), []);
    assert.deepEqual(blockReasons(stateOf({ deliverySeconds: undefined }), target(D1)), [], 'an absent deliverySeconds is unknown, not a fixed duration');
    assert.match(blockReasons(stateOf({ budgetModeView: 1001 }), target(D1)).join(), /7日周期预算计划无法设置开始结束时间/);
    assert.deepEqual(blockReasons(stateOf({ budgetModeView: 1 }), target(D1)), [], 'budget mode view 1 (TOTAL) is not the 7-day package');
    assert.match(blockReasons(stateOf(), target('2026-09-20')).join(), /结束时间不能小于等于开始时间.*not after the plan's start date 2026-09-20/);
    assert.match(blockReasons(stateOf(), target('2026-09-19')).join(), /结束时间不能小于等于开始时间/);
    assert.deepEqual(blockReasons(stateOf(), target('2026-09-21')), []);
    assert.deepEqual(blockReasons(stateOf({ scheduleType: 1, startTime: String(bj('2026-11-30')) }), target('long-term')), [], 'no end date, no start rule');
    assert.equal(blockReasons(stateOf({ marGoal: 2, adDeliveryType: 51, deliverySeconds: '1', budgetModeView: 1001 }), target(D1)).length, 4, 'every rule that applies is listed');
});

test('editStateFrom checks the schedule fields against the shapes seen: a field every capture has is required, anything of another type is SCHEMA_MISMATCH, nothing turns into a null', () => {
    const detail = (mutate) => { const d = editDetailOf(A, editPlan()); mutate(d.data.adDetailInfo); return d; };
    const read = (mutate, want = ['schedule']) => editStateFrom(detail(mutate), A, 'x', want);
    const s = read(() => {});
    assert.deepEqual([s.scheduleType, s.startSeconds, s.endSeconds, s.deliverySeconds, s.authorPureBlockHitGray], [2, String(bj('2026-09-20')), String(end('2026-10-20')), '0', false]);
    for (const [field, bad] of [['scheduleType', undefined], ['scheduleType', null], ['scheduleType', '2'], ['scheduleType', 2.5], ['startTime', undefined], ['startTime', null], ['startTime', 'abc'], ['startTime', -1], ['startTime', {}],
        ['endTime', undefined], ['endTime', '1e9'], ['endTime', true], ['deliverySeconds', 'abc'], ['deliverySeconds', -3], ['deliverySeconds', 1.5], ['authorPureBlockHitGray', 'yes'], ['authorPureBlockHitGray', 0]]) {
        assert.throws(() => read((i) => { if (bad === undefined) delete i[field]; else i[field] = bad; }), /SCHEMA_MISMATCH/, `${field} = ${JSON.stringify(bad)}`);
    }
    assert.equal(read((i) => { delete i.deliverySeconds; }).deliverySeconds, null, 'an absent deliverySeconds is unknown (null), not a fixed duration');
    assert.equal(read((i) => { i.deliverySeconds = 7200; }).deliverySeconds, '7200', 'a safe whole number reads as its digits');
    assert.equal(read((i) => { delete i.authorPureBlockHitGray; }).authorPureBlockHitGray, null);
    assert.equal(read((i) => { i.startTime = '0009'; }).startSeconds, '9', 'leading zeros are dropped');
    // a command that did not ask for the schedule is not stopped by its fields
    assert.doesNotThrow(() => read((i) => { delete i.scheduleType; delete i.startTime; }, []));
    // the permission flags: a lock only when the flag reads exactly false; a missing one is unknown
    const flags = read((i) => { i.operation.editOperation.editable = false; delete i.operation.dailyDeliverySecondsOperation; }).flags;
    assert.equal(flags.edit.allowed, false);
    assert.equal(flags.hours.allowed, null);
    assert.equal(flags.copy.allowed, false, 'copyOperation.copyable false in the fixture, as in every capture');
    assert.equal(flags.bid.allowed, false);
    assert.equal(flags.aigc.allowed, true);
    assert.equal(read((i) => { delete i.operation; }).flags.edit.allowed, null);
});

test('parseScheduleAnswer attributes the page\'s reading: status 2 done, status 3 or any words a failure, anything else an anomaly — and nothing unreadable is accepted', () => {
    const expected = [A, B];
    const outcome = (data, id) => attributeOutcome(parseScheduleAnswer(data, { expectedIds: expected, idKind: 'id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [] }), id);
    const good = { results: [{ status: 2, objId: A, error: null }, { status: 2, objId: B }], taskId: '0', isAsync: false };
    assert.equal(outcome(good, A).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome({ results: [{ status: 2, objId: A, error: null }, { status: 3, objId: B, error: { errorMessage: '不允许' } }] }, B).outcome, 'FAILED');
    assert.equal(outcome({ results: [{ status: 2, objId: A, error: null }, { status: 3, objId: B, error: { errorMessage: '不允许' } }] }, A).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(outcome({ results: [{ status: 2, objId: A }, { status: 3, objId: B, error: { errorMessage: '不允许' } }] }, B).detail, /^不允许/);
    assert.equal(outcome({ results: [{ status: 3, objId: B }, { status: 2, objId: A }] }, B).outcome, 'FAILED', 'status 3 without words is still a failure (the default text stands in)');
    assert.equal(outcome({ results: [{ status: 7, objId: B, error: { errorMessage: '换了说法' } }, { status: 2, objId: A }] }, B).outcome, 'FAILED', 'any status that carries the platform\'s words');
    for (const bad of [{ results: [{ status: 9, objId: A }, { status: 2, objId: B }] }, { results: [{ status: 2, objId: A, error: { errorMessage: '矛盾' } }, { status: 2, objId: B }] }, { results: [null] }, { results: {} },
        { results: [{ status: 2, objId: A }, { status: 2, objId: B }], isAsync: 'yes' }, { results: [{ status: 3, error: { errorMessage: '系统繁忙' } }] }, { results: [{ status: 2, objId: A }] },
        { results: [{ status: 2, objId: A }, { status: 2, objId: A }, { status: 2, objId: B }] }, { results: [{ status: 2, objId: A }, { status: 2, objId: B }, { status: 2, objId: C }] }]) {
        assert.equal(outcome(bad, A).outcome, 'INDETERMINATE', JSON.stringify(bad));
    }
    assert.equal(outcome({}, A).outcome, 'ACCEPTED_UNVERIFIED', 'an answer without a results list acknowledges nobody: the read-back decides');
    assert.equal(outcome({ results: [] }, A).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome(undefined, A).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome({ isAsync: true, taskId: '7' }, A).outcome, 'ACCEPTED_UNVERIFIED');
    assert.throws(() => outcome({ results: [{ status: 2, objId: 1000000000000000001 }] }, A), /ID_PRECISION_LOST|too large to be read exactly/, 'an id above 2^53 cannot be attributed');
    assert.equal(outcome({ results: [{ status: 2, objId: Number(A.slice(0, 15)) }] }, A).outcome, 'INDETERMINATE', 'a safe JSON number is a different id from the target');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the command against the fake platform

test('a preview reads each plan and writes nothing: one GET each, no write, the current and requested end side by side, the request with its digits masked, pageRules', async () => {
    const r = await go(['--id', `${A},${B}`, '--to', D1], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([...r.seen].sort(), [`GET ${'/ad/api/creation/v1/ad/ad-detail-plus'}`, `GET ${'/ad/api/creation/v1/ad/ad-detail-plus'}`]);
    assert.deepEqual(writesOf(r), []);
    assert.deepEqual(r.state.bodies, []);
    const res = r.json();
    assert.equal(res.command, 'plan-edit-schedule');
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['2026-10-20', D1, 'PREVIEW']);
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, SCHEDULE_PATH);
    assert.deepEqual(res.request.query, { aavid: '<digits>', gfversion: GFVERSION });
    assert.deepEqual(res.request.body, JSON.parse(bodyOf([[A, 2, end(D1)], [B, 2, end(D1)]])), 'amounts and times are shown; only identifiers are hidden');
    assert.deepEqual(res.requested.map((q) => [q.id, q.end, q.scheduleType, q.endTime]), [[A, D1, 2, end(D1)], [B, D1, 2, end(D1)]]);
    assert.equal(res.pageRules.pickerOffersNothingBefore, '2026-10-02');
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.deepEqual(res.state.map((s) => [s.id, s.end, s.scheduleType, s.scheduleTypeName, s.startDate, s.deliverySeconds, s.budgetModeView, s.marGoal, s.smartBidType, s.deleted, s.editEditable]),
        [[A, '2026-10-20', 2, 'STARTEND', '2026-09-20', '0', 0, 1, 0, false, true], [B, '2026-10-20', 2, 'STARTEND', '2026-09-20', '0', 0, 1, 0, false, true]]);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noSecrets(r);
});

test('a plan already at the requested end says so and shows no request — for a date and for long-term', async () => {
    const same = await go(['--id', A, '--to', '2026-10-20'], fresh());
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(same.json().request, undefined);
    assert.equal(same.json().evidence, null);
    assert.deepEqual(same.json().requested, []);
    const long = await go(['--id', A, '--to', 'long-term', '--execute'], fresh('ok', { [A]: editPlan({ scheduleType: 1, endTime: FAR_END }) }));
    assert.equal(long.code, 0, long.err);
    assert.equal(item(long).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writesOf(long), []);
    assert.equal(long.json().platformWrites, 0);
});

test('change an end date for real, with the identity check first: identity, state, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, and the way back', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', D1, '--from', '2026-10-20', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /ad/api/v1/account/user/info', 'GET /ad/api/creation/v1/ad/ad-detail-plus', 'GET /ad/api/creation/v1/ad/ad-detail-plus', `POST ${SCHEDULE_PATH}`, 'GET /ad/api/creation/v1/ad/ad-detail-plus',
    ]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.equal(state.plans[A].endTime, String(end(D1)));
    assert.equal(state.plans[B].endTime, String(end('2026-10-20')), 'the plan that was not a target is untouched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, D1);
    assert.match(item(r).detail, /Checked unchanged: name, budget, budgetMode, budgetModeView, smartBidType, ecpRoi2Goal, adOptType, startSeconds/);
    assert.match(item(r).detail, /Expected change also observed: modifyTime: 1789500000 -> 1789500999/);
    assert.deepEqual(res.restore, [{ targetId: A, to: '2026-10-20', from: D1 }], 'the way back: write the old end, with the new one as the approved current value');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.match(res.note, /request: what was sent/);
    assert.deepEqual(res.answer, { isAsync: false, taskId: '0', results: 1 });
    noSecrets(r);
});

test('THE REQUEST FIDELITY: what is sent equals, literally, the request derived from the page code — method, path, content type, query, body keys in order, integer endTime of 23:59:59 Beijing, string ids, scheduleType from the choice', async () => {
    const r = await go(['--id', `${A},${B}`, '--to', D1, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = writesOf(r);
    assert.equal(writesOf(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, SCHEDULE_PATH);
    assert.equal(SCHEDULE_PATH, '/ad/api/pmc/v1/batch_update_schedule_type');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION }, 'the request layer writes params.aavid and params.gfversion, nothing else');
    assertSignedPost(w);
    assert.equal(w.body, bodyOf([[A, 2, end(D1)], [B, 2, end(D1)]]));
    const sent = JSON.parse(w.body);
    assert.equal(sent.aavid, undefined, 'the account is in the query only');
    assert.equal(sent.adsData.every((e) => typeof e.adId === 'string' && Number.isSafeInteger(e.schedule.endTime)), true);
    assert.equal(sent.adsData[0].schedule.endTime % 86400, 15 * 3600 + 59 * 60 + 59, '23:59:59 Beijing is 15:59:59 UTC');
    // long-term: scheduleType 1 and the end of TODAY (the page's own quirk)
    const long = await go(['--id', A, '--to', 'long-term', '--execute'], fresh());
    assert.equal(long.code, 0, long.err);
    assert.equal(writesOf(long)[0].body, bodyOf([[A, 1, end(TODAY)]]));
    assert.equal(item(long).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(long).observedValue, 'long-term');
    assert.equal(long.state.plans[A].scheduleType, 1);
    assert.match(long.json().requested[0].endTimeIs, /the end of TODAY/);
    // from long-term back to a date
    const back = await go(['--id', A, '--to', D2, '--execute'], fresh('ok', { [A]: editPlan({ scheduleType: 1, endTime: FAR_END }) }));
    assert.equal(back.code, 0, back.err);
    assert.equal(writesOf(back)[0].body, bodyOf([[A, 2, end(D2)]]));
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(back.json().restore, [{ targetId: A, to: 'long-term', from: D2 }]);
    // an agreement: one value per plan
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: A, to: D2 }, { id: B, to: 'long-term', from: '2026-10-20' }] }));
    const agreed = await go(['--agreement', file, '--execute'], fresh());
    assert.equal(agreed.code, 0, agreed.err);
    assert.equal(writesOf(agreed)[0].body, bodyOf([[A, 2, end(D2)], [B, 1, end(TODAY)]]));
    assert.deepEqual(agreed.json().items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    // the account is the one the command was told (--aavid), in the query
    const named = await go(['--id', A, '--to', D1, '--execute', '--aavid', OTHER_AAVID], fresh());
    assert.deepEqual(writesOf(named)[0].query, { aavid: OTHER_AAVID, gfversion: GFVERSION });
    assert.equal(writesOf(named)[0].body.includes(OTHER_AAVID), false);
    // what a preview requests is what a run sends
    const preview = await go(['--id', `${A},${B}`, '--to', D1], fresh());
    assert.deepEqual(preview.json().request.body, sent);
});

test('the clock is the run\'s: at another day the long-term request carries the end of THAT day, and a date before it is refused', async () => {
    const later = Date.UTC(2026, 9, 5, 4, 0, 0);
    const r = await go(['--id', A, '--to', 'long-term', '--execute'], fresh(), { now: later });
    assert.equal(writesOf(r)[0].body, bodyOf([[A, 1, end('2026-10-05')]]));
    const past = await go(['--id', A, '--to', D1.replace('10-12', '10-04'), '--execute'], fresh(), { now: later, expectMade: 0 });
    assert.equal(past.code, 2);
    assert.match(past.err, /is before today \(2026-10-05, Beijing\)/);
});

test('ten plans in one request is the most: forceAsync stays false, every element is there; eleven is a usage error before anything is made', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => String(2000000000000000001n + BigInt(i)));
    const r = await go(['--id', ids.join(','), '--to', D1, '--execute'], fresh('ok', Object.fromEntries(ids.map((id) => [id, editPlan()]))));
    assert.equal(r.code, 0, r.err);
    const sent = JSON.parse(writesOf(r)[0].body);
    assert.equal(sent.adsData.length, 10);
    assert.equal(sent.forceAsync, false);
    assert.equal(r.json().items.every((it) => it.outcome === 'VERIFIED_SUCCESS'), true);
    const eleven = await go(['--id', [...ids, '2000000000000000011'].join(','), '--to', D1], fresh(), { expectMade: 0 });
    assert.equal(eleven.code, 2);
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once and still goes out', async () => {
    const state = fresh('ok', undefined, { shop: OTHER_SHOP });
    const r = await go(['--id', A, '--to', D1, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.plans[A].endTime, String(end('2026-10-20')));
    const plain = await go(['--id', A, '--to', D1, '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
    assert.equal(plain.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the approved current end: a plan that no longer reads it is STATE_CONFLICT and nothing is sent; the preview shows it; a re-read that moves between the plan read and the write also stops it', async () => {
    const drift = await go(['--id', A, '--to', D1, '--from', '2026-10-19', '--execute'], fresh());
    assert.equal(drift.code, 1);
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.match(item(drift).detail, /approved baseline was 2026-10-19, but this target currently reads 2026-10-20/);
    assert.deepEqual(writesOf(drift), []);
    assert.equal(drift.json().overall, 'REFUSED');
    const preview = await go(['--id', A, '--to', D1, '--from', 'long-term'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(preview.json().request, undefined);
    const state = fresh();
    let reads = 0;
    state.readBroken = (id) => { reads += 1; return editDetailOf(id, editPlan({ endTime: String(reads >= 2 ? end('2026-10-25') : end('2026-10-20')) })); };
    const moved = await go(['--id', A, '--to', D1, '--from', '2026-10-20', '--execute'], state);
    assert.equal(moved.code, 1);
    assert.match(item(moved).detail, /state changed after approval \(approved 2026-10-20, now 2026-10-25\)/);
    assert.deepEqual(writesOf(moved), []);
});

test('the page\'s own blocks: a 放量 plan, a 推直播间 plan, a deleted, a frozen, a fixed-duration, a 7-day and a 整体支付ROI plan are FAILED with nothing sent; the plan next to them is written as usual', async () => {
    const cases = [
        ['放量 (smartBidType 7)', { smartBidType: 7 }, /推商品 plans with 控成本 投放 only \(marGoal 1, smartBidType 7 here\)/],
        ['推直播间 (marGoal 2)', { marGoal: 2 }, /\(marGoal 2, smartBidType 0 here\)/],
        ['deleted', { ...DELETED }, /reads as deleted \(adDeliveryType 4\)/],
        ['frozen', { adDeliveryType: 51, adDeliveryName: '已冻结' }, /reads as frozen \(adDeliveryType 51\)/],
        ['fixed duration', { deliverySeconds: '3600' }, /固定时长无法设置开始结束时间/],
        ['7-day budget', { budgetModeView: 1001 }, /7日周期预算计划无法设置开始结束时间/],
        ['整体支付ROI', { deepExternalAction: 326 }, /整体支付ROI/],
        ['schedule type DAYS', { scheduleType: 3 }, /schedule type is DAYS \(scheduleType 3\)/],
    ];
    for (const [label, over, reason] of cases) {
        const state = fresh('ok', { [A]: editPlan(over), [B]: editPlan({ name: '测试计划B' }) });
        const r = await go(['--id', `${A},${B}`, '--to', D1, '--execute'], state);
        assert.equal(item(r, A).outcome, 'FAILED', label);
        assert.equal(item(r, A).notSent, true, label);
        assert.match(item(r, A).detail, reason, label);
        assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS', `${label}: the plan next to it is written`);
        assert.equal(JSON.parse(writesOf(r)[0].body).adsData.length, 1, `${label}: only B is in the request`);
        assert.equal(r.json().overall, 'PARTIAL', label);
        assert.equal(r.state.plans[A].endTime, over.scheduleType === undefined ? String(end('2026-10-20')) : editPlan(over).endTime, `${label}: untouched`);
        // and a preview says the same, with no request for the blocked plan
        const p = await go(['--id', A, '--to', D1], fresh('ok', { [A]: editPlan(over) }));
        assert.equal(item(p).blocked, true, label);
        assert.equal(p.json().request, undefined, label);
    }
    // a date not after the start
    const early = await go(['--id', A, '--to', '2026-09-20', '--execute'], fresh('ok', { [A]: editPlan({ startTime: String(bj('2026-09-20')) }) }), { now: Date.UTC(2026, 8, 1, 4, 0, 0) });
    assert.equal(item(early).outcome, 'FAILED');
    assert.match(item(early).detail, /结束时间不能小于等于开始时间/);
    // the block that only says a write is not made now does not turn "already at the value" into a failure: a plan with a fixed duration that is already long-term needs nothing
    const same = await go(['--id', A, '--to', 'long-term', '--execute'], fresh('ok', { [A]: editPlan({ scheduleType: 1, endTime: FAR_END, deliverySeconds: '3600' }) }));
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(same).blocked, false, 'not blocked: nothing would be written');
    // but one that says the value cannot be compared does: a deleted plan reading the same end is FAILED, never NO_CHANGE_NEEDED
    const gone = await go(['--id', A, '--to', '2026-10-20', '--execute'], fresh('ok', { [A]: editPlan({ ...DELETED }) }));
    assert.equal(item(gone).outcome, 'FAILED');
    assert.match(item(gone).detail, /reads as deleted/);
});

test('a plan whose end cannot be read is a block for a plan that will not be written and SCHEMA_MISMATCH (nothing sent) for one that would be', async () => {
    const bad = editPlan({ endTime: '0' });
    const stops = await go(['--id', `${A},${B}`, '--to', D1, '--execute'], fresh('ok', { [A]: bad, [B]: editPlan() }));
    assert.equal(stops.code, 1);
    assert.match(stops.err, /SCHEMA_MISMATCH.*"endTime"/);
    assert.deepEqual(writesOf(stops), []);
    const blockedToo = await go(['--id', `${A},${B}`, '--to', D1, '--execute'], fresh('ok', { [A]: editPlan({ endTime: '0', smartBidType: 7 }), [B]: editPlan() }));
    assert.equal(blockedToo.code, 1);
    assert.equal(item(blockedToo, A).outcome, 'FAILED');
    assert.equal(item(blockedToo, A).currentValue, '(unreadable end)');
    assert.equal(item(blockedToo, B).outcome, 'VERIFIED_SUCCESS');
});

test('the platform refuses the whole batch: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write', async () => {
    const r = await go(['--id', A, '--to', D1, '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(writesOf(r).length, 1);
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
});

test('the platform fails ONE plan by name and applies the other — PARTIAL, exit 1, ONE write, only the applied one keeps a way back; every plan failed by name is FAILED', async () => {
    const state = fresh('partial');
    const r = await go(['--id', `${A},${B}`, '--to', D1, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(state.plans[A].endTime, String(end('2026-10-20')));
    assert.equal(state.plans[B].endTime, String(end(D1)));
    assert.equal(item(r, A).outcome, 'FAILED');
    assert.match(item(r, A).detail, /^计划状态不允许操作/);
    assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.deepEqual(r.json().restore, [{ targetId: B, to: '2026-10-20', from: D1 }]);
    const all = await go(['--id', `${A},${B}`, '--to', D1, '--execute'], fresh('failed'));
    assert.deepEqual(all.json().items.map((it) => it.outcome), ['FAILED', 'FAILED']);
    assert.deepEqual(all.json().restore, []);
});

test('an unnamed failure, a lost answer, an empty 200, an accepted-but-ignored write, a missing or empty results list, a stranger, an id above 2^53 and anomalies: each is the outcome the evidence earns, never VERIFIED_SUCCESS where it is not', async () => {
    const unnamed = await go(['--id', `${A},${B}`, '--to', D1, '--execute'], fresh('unnamed'));
    assert.deepEqual(unnamed.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(unnamed.json().overall, 'UNCERTAIN');
    assert.match(unnamed.err, /系统繁忙/);
    const lost = await go(['--id', A, '--to', D1, '--execute'], fresh('lost'));
    assert.equal(lost.state.plans[A].endTime, String(end(D1)));
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(writesOf(lost).length, 1);
    assert.deepEqual(lost.json().restore, [{ targetId: A, to: '2026-10-20', from: D1 }]);
    const empty = await go(['--id', A, '--to', D1, '--execute'], fresh('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await go(['--id', A, '--to', D1, '--execute'], fresh('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    for (const mode of ['noresults', 'emptyresults']) {
        const r = await go(['--id', A, '--to', D1, '--execute'], fresh(mode));
        assert.equal(r.code, 0, `${mode}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', mode);
    }
    const stranger = await go(['--id', A, '--to', D1, '--execute'], fresh('stranger'));
    assert.equal(item(stranger).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(stranger.json().anomalies.join('; '), /which was not a target of this write/);
    const big = await go(['--id', A, '--to', D1, '--execute'], fresh('bignum'));
    assert.equal(item(big).outcome, 'INDETERMINATE');
    assert.match(item(big).detail, /could not be read|too large to be read exactly/);
    for (const [mode, words] of [
        ['notlist', /results is present but is not a list/], ['nullrow', /not an object/], ['badstatus', /neither 2 nor 3 and carries no words/],
        ['status2error', /status 2 \(done\) and also carries an error/], ['asynctext', /isAsync is present but is not true or false/],
    ]) {
        const r = await go(['--id', A, '--to', D1, '--execute'], fresh(mode));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(r.json().anomalies.join('; '), words, mode);
        assert.notEqual(r.json().overall, 'VERIFIED', mode);
        assert.equal(r.code, 1, mode);
        assert.equal(writesOf(r).length, 1, `${mode}: never re-sent`);
    }
    const side = await go(['--id', A, '--to', D1, '--execute'], fresh('sideeffect'));
    assert.equal(item(side).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side).detail, /startSeconds: \d+ -> \d+/);
});

test('an asynchronous answer (isAsync true, no results) acknowledges nobody: the read-back still shows the old end, ACCEPTED_UNVERIFIED, and a note says to read the plan again later', async () => {
    const r = await go(['--id', A, '--to', D1, '--execute'], fresh('async'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(r.json().answer.isAsync, true);
    assert.equal(r.json().answer.taskId, '7300000000000000001');
    assert.match(r.err, /processes this schedule change asynchronously \(isAsync true\)/);
    assert.equal(writesOf(r).length, 1);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76 (the write was sent); a login answer: exit 77; a wall or login in the plan read stops the run with nothing sent', async () => {
    const wall = await go(['--id', A, '--to', D1, '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.json().stop.requestSent, true);
    assert.match(wall.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(wall.seen.at(-1), `POST ${SCHEDULE_PATH}`, 'nothing was read after the wall');
    const login = await go(['--id', A, '--to', D1, '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    const readWall = fresh();
    readWall.readBroken = () => raw({ sent: true, status: 429, text: '{}', headerNames: [] });
    const stopped = await go(['--id', A, '--to', D1, '--execute'], readWall);
    assert.equal(stopped.code, 76);
    assert.deepEqual(writesOf(stopped), []);
    assert.equal(stopped.state.bodies.length, 0);
    const readLogin = fresh();
    readLogin.readBroken = () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' });
    const gone = await go(['--id', A, '--to', D1, '--execute'], readLogin);
    assert.equal(gone.code, 77);
    assert.deepEqual(writesOf(gone), []);
});

test('a plan the platform does not know, and answers of the detail read that are not the shape seen, stop the run with nothing sent (a business error keeps its words, a broken shape is SCHEMA_MISMATCH)', async () => {
    const unknown = await go(['--id', C, '--to', D1, '--execute'], fresh());
    assert.equal(unknown.code, 1);
    assert.match(unknown.err, /PLATFORM_ERROR.*40004.*计划不存在/);
    assert.deepEqual(writesOf(unknown), []);
    for (const [label, mutate] of [['no scheduleType', (i) => { delete i.scheduleType; }], ['startTime text', (i) => { i.startTime = 'soon'; }], ['gray flag text', (i) => { i.authorPureBlockHitGray = 'no'; }]]) {
        const state = fresh();
        state.readBroken = (id) => { const d = editDetailOf(id, editPlan()); mutate(d.data.adDetailInfo); return d; };
        const r = await go(['--id', A, '--to', D1, '--execute'], state);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.deepEqual(writesOf(r), [], label);
    }
});

test('the way back: a run\'s restore, written as an agreement, is accepted and executed by the same command — the write goes back, from the value it wrote; a stale one is a conflict', async () => {
    const state = fresh();
    const first = await go(['--id', A, '--to', D1, '--from', '2026-10-20', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const back = path.join(dir, 'back.json');
    fs.writeFileSync(back, JSON.stringify({ targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }));
    const undone = await go(['--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(state.plans[A].endTime, String(end('2026-10-20')), 'restored');
    assert.equal(item(undone).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(undone.json().restore, [{ targetId: A, to: D1, from: '2026-10-20' }], 'and that write can be undone the same way');
    state.plans[A].endTime = String(end('2026-10-30'));
    const stale = await go(['--agreement', back, '--execute'], state);
    assert.equal(stale.code, 1);
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.equal(state.plans[A].endTime, String(end('2026-10-30')));
    // long-term has a way back too, and so does a date on the way to it
    const lt = await go(['--id', A, '--to', 'long-term', '--execute'], fresh());
    assert.deepEqual(lt.json().restore, [{ targetId: A, to: '2026-10-20', from: 'long-term' }]);
});

test('a way back the command would refuse (an end before today) is not offered, and the result says so', async () => {
    const past = editPlan({ endTime: String(end('2026-09-25')) });
    const r = await go(['--id', A, '--to', D1, '--execute'], fresh('ok', { [A]: past }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).currentValue, '2026-09-25');
    assert.equal(item(r).restore, null);
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(), /no restore entry for .*the end date it read before is earlier than today/);
});

test('an agreement several plans wide: each plan has its own value and baseline; the one that drifted is refused, the other is written', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: A, to: D1, from: '2026-10-20' }, { id: B, to: D2, from: '2026-10-01' }] }));
    const state = fresh();
    const r = await go(['--agreement', file, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, A).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, B).outcome, 'STATE_CONFLICT');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(writesOf(r)[0].body, bodyOf([[A, 2, end(D1)]]), 'only the agreed, still-matching plan was in the request');
    assert.equal(state.plans[B].endTime, String(end('2026-10-20')));
});

test('usage errors come before anything is opened or sent: ids, values, agreement and account are checked before a transport exists', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const numberTo = path.join(dir, 'n.json');
    fs.writeFileSync(numberTo, JSON.stringify({ targets: [{ id: A, to: 20261012 }] }));
    const pastTo = path.join(dir, 'p.json');
    fs.writeFileSync(pastTo, JSON.stringify({ targets: [{ id: A, to: '2026-09-01' }] }));
    const unknownKey = path.join(dir, 'u.json');
    fs.writeFileSync(unknownKey, JSON.stringify({ targets: [{ id: A, to: D1, extra: 1 }] }));
    for (const argv of [
        [], ['--to', D1], ['--id', A], ['--id', 'abc', '--to', D1], ['--id', `${A},${A}`, '--to', D1], ['--id', '0', '--to', D1], ['--id', '007', '--to', D1],
        ['--id', A, '--to', '2026-02-30'], ['--id', A, '--to', 'Long-Term'], ['--id', A, '--to', '2026-09-30'], ['--id', A, '--to', D1, '--from', 'soon'], ['--id', A, '--to', ''],
        ['--id', A, '--to', D1, '--agreement', numberTo], ['--agreement', '/nonexistent.json'], ['--agreement', numberTo], ['--agreement', pastTo], ['--agreement', unknownKey],
        ['--id', A, '--to', D1, '--aavid', 'abc'], ['--id', A, '--to', D1, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'],
        ['--id', A, '--to', D1, '--transport', 'http'], ['--id', A, '--to', D1, '--bogus'],
    ]) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.factory.sent, [], `${argv.join(' ')}: nothing was sent`);
    }
});

test('DY_TRANSPORT never turns this write into an HTTP write: a real run with DY_TRANSPORT=http goes over the page transport (one made, one closed); --transport http is refused before anything is made', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', D1, '--execute'], state, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.transports[0].kind, 'page');
    assert.equal(state.plans[A].endTime, String(end(D1)));
    const refused = await go(['--id', A, '--to', D1, '--execute', '--transport', 'http'], fresh(), { env: { DY_TRANSPORT: 'http' }, expectMade: 0 });
    assert.equal(refused.code, 2);
    assert.match(refused.err, /--transport http is not available for this write command/);
});

test('the command reaches no write path but its own: no budget, ROI, name, switch, edit-form or pre-check request, in a preview or a run', async () => {
    for (const argv of [['--id', `${A},${B}`, '--to', D1], ['--id', `${A},${B}`, '--to', D1, '--execute'], ['--id', A, '--to', 'long-term', '--execute']]) {
        const r = await go(argv, fresh());
        assert.deepEqual(otherWritesOf(r), [], argv.join(' '));
        assert.deepEqual(r.factory.sent.filter((s) => s.method === 'POST' && s.path !== SCHEDULE_PATH), [], argv.join(' '));
        for (const p of OTHER_WRITE_PATHS) assert.equal(r.seen.some((s) => s.endsWith(p)), false, p);
    }
});

test('EV-2 / F2: the detail cannot tell a 商品自选 plan from a 全店托管 plan and the page has no 修改投放时间 in the 全店托管 bar — the result, the block text and the help say so and claim no more than the evidence', async () => {
    const scope = /cannot tell a 商品自选 plan from a 全店托管 plan/;
    // a preview and a run that describe a request carry the scope note (and print it)
    for (const argv of [['--id', A, '--to', D1], ['--id', A, '--to', D1, '--execute']]) {
        const r = await go(argv, fresh());
        const notes = r.json().notes.join('\n');
        assert.match(notes, scope, argv.join(' '));
        assert.match(notes, /全店托管 tab has no 修改投放时间/, argv.join(' '));
        assert.match(notes, /neither the plan's detail nor its list row carries a flag/, argv.join(' '));
        assert.match(r.err, scope, `${argv.join(' ')}: the note is printed too`);
    }
    // nothing described (already at the value, every plan blocked): no note about a request that is not made
    const same = await go(['--id', A, '--to', '2026-10-20'], fresh());
    assert.equal(same.json().notes, undefined);
    const blocked = await go(['--id', A, '--to', D1], fresh('ok', { [A]: editPlan({ smartBidType: 7 }) }));
    assert.equal(blocked.json().request, undefined);
    assert.equal(blocked.json().notes, undefined);
    // the block text of the kind check no longer promises that a plan that passes is one the page builds the request for
    const reason = blockReasons(stateOf({ smartBidType: 7 }), target(D1)).join();
    assert.doesNotMatch(reason, /sends no request the page never builds/);
    assert.match(reason, /商品自选 tab/);
    assert.match(reason, /this tool does not send it for such a plan/);
    // the help
    const flat = (await runAt(['--help'], planEditSchedule, NAME, pageFactory(() => ({})))).out.replace(/\s+/g, ' ');
    assert.doesNotMatch(flat, /sends no request the page never builds/);
    assert.match(flat, /NOT CHECKED: a plan of the 全店托管 tab/);
    assert.match(flat, /index~39 @68330/);
    assert.match(flat, /the caller's responsibility/);
    assert.match(flat, /商品自选 tab of the 推商品 table/);
});

test('F3: the START date — the request carries none; the help says what the one real run saw (a plan that had not started got the day of the write as its start), a long-term write warns in its notes, a plan that has not started yet is warned about, the restore says it does not undo a moved start', async () => {
    const future = () => ({ [A]: editPlan({ startTime: String(bj('2026-10-10')), endTime: String(end('2026-10-30')) }) });
    // a preview of long-term on a plan that has not started yet: a warning on the plan and the general note
    const p = await go(['--id', A, '--to', 'long-term'], fresh('ok', future()));
    assert.equal(p.code, 0, p.err);
    // the plan's own warning and the general note say what the one real run of 2026-10-08 saw (docs/VALIDATION.md section 33), not that it "may" happen or "was not seen"
    const warning = item(p).detail;
    assert.match(warning, /has not started yet: its start date 2026-10-10 is after today \(2026-10-01\)/);
    assert.match(warning, /the one real run \(2026-10-08, docs\/VALIDATION\.md section 33\) gave a plan that had not started the day of the write as its start/);
    assert.match(warning, /the request carries no start date; a plan whose switch is on would start delivering at once \(an inference: that plan was paused\) — pause it first, or give an end date instead of long-term/);
    assert.doesNotMatch(warning, /may start it today|handling of it was not seen/);
    const notes = p.json().notes.join('\n');
    assert.match(notes, /long-term: the request carries no start date; the one real run \(2026-10-08, docs\/VALIDATION\.md section 33\) gave a plan that had not started the day of the write as its start/);
    assert.match(notes, /\(the create page calls long-term 从今天起长期投放\), so one whose switch is on would start delivering at once \(an inference: that plan was paused\); what the platform does with the start of a plan that has started was not seen/);
    assert.match(notes, /the start is read before and after and a move is reported as CHANGED_WITH_SIDE_EFFECT, but it is not restored \(plan-edit-start can set a start date again, on an account the platform allows it for\)/);
    assert.doesNotMatch(notes, /a plan made long-term \(the create page calls it 从今天起长期投放\) was not seen/);
    assert.match(notes, new RegExp(`plan ${A} has not started yet \\(its start date 2026-10-10 is after today, 2026-10-01\\): the long-term schedule gave a plan like this the day of the write as its start in the one real run \\(2026-10-08\\), and one whose switch is on would start delivering at once`));
    assert.doesNotMatch(notes, /the long-term schedule may start it today/);
    // a plan that has started gets the general note and no warning of its own
    const started = await go(['--id', A, '--to', 'long-term'], fresh());
    assert.equal(item(started).detail, '');
    assert.match(started.json().notes.join('\n'), /long-term: the request carries no start date/);
    assert.doesNotMatch(started.json().notes.join('\n'), /has not started yet/);
    // a date, not long-term, says nothing about the start
    const date = await go(['--id', A, '--to', D1], fresh('ok', future()));
    assert.doesNotMatch(date.json().notes.join('\n'), /long-term: the request carries no start date|has not started yet/);
    assert.equal(item(date).detail, '', 'no warning on the plan either: a date is not "from today on"');
    // a plan that is blocked says why it is blocked, not that it has not started
    const blockedFuture = await go(['--id', A, '--to', 'long-term'], fresh('ok', { [A]: editPlan({ smartBidType: 7, startTime: String(bj('2026-10-10')), endTime: String(end('2026-10-30')) }) }));
    assert.equal(item(blockedFuture).blocked, true);
    assert.match(item(blockedFuture).detail, /^blocked \(/);
    assert.doesNotMatch(item(blockedFuture).detail, /has not started yet/);
    // a run: the request is what it was (no start in it), the start that moves anyway is CHANGED_WITH_SIDE_EFFECT and the restore note says it is not undone
    const r = await go(['--id', A, '--to', 'long-term', '--execute'], fresh('ok', future()));
    assert.equal(writesOf(r)[0].body, bodyOf([[A, 1, end(TODAY)]]), 'no start date in the request');
    assert.match(r.json().notes.join('\n'), /long-term: the request carries no start date/);
    const moved = await go(['--id', A, '--to', 'long-term', '--execute'], fresh('sideeffect', future()));
    assert.equal(item(moved).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(moved).detail, /startSeconds: \d+ -> \d+/);
    assert.equal(moved.json().restore.length, 1, 'a restore of the end is offered');
    assert.match(moved.json().notes.join('\n'), /restore entry writes back the end only.*start date this write moved is not restored/s);
    assert.doesNotMatch(moved.json().notes.join('\n'), /time of day/, 'an old end of 23:59:59 is restored exactly: no clause about the time of day');
    // the help
    const flat = (await runAt(['--help'], planEditSchedule, NAME, pageFactory(() => ({})))).out.replace(/\s+/g, ' ');
    assert.doesNotMatch(flat, /never changed by it/);
    assert.match(flat, /The request carries no start date/);
    // what the one real run of 2026-10-08 saw (docs/VALIDATION.md section 33): the help says it, and no longer says that it was not seen
    assert.match(flat, /从今天起长期投放 — was seen once \(2026-10-08, docs\/VALIDATION\.md section 33\): a plan that had not started yet \(paused, its start days away\) got the day of the write as its start/);
    assert.match(flat, /one whose switch is on would start delivering at once \(an inference: the plan of that run was paused\); pause it first, or give an end date instead of long-term/);
    assert.match(flat, /What happens to a plan that has started was not seen/);
    assert.doesNotMatch(flat, /从今天起长期投放 — was not seen/);
    assert.doesNotMatch(flat, /Not run for real: making a plan long-term/);
    assert.match(flat, /on 2026-10-08 \(section 33\) the end date of another such plan was changed by a day \(VERIFIED_SUCCESS\) and the plan was then made long-term: CHANGED_WITH_SIDE_EFFECT — the long-term schedule took effect and the platform moved the plan's start date, days away, to the day of the write/);
    assert.match(flat, /Not run for real: a 放量 or 推直播间 plan \(this command refuses them\), several plans in one request, a plan whose switch is on\./);
    assert.match(flat, /a start date this write moved is not restored/);
});

test('the file header says the same as the help: long-term was run once (section 33) and moved the start of a plan that had not started, so it is no longer listed as not run for real', () => {
    const header = fs.readFileSync(new URL('../src/commands/qianchuan/plan-edit-schedule.mjs', import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.replace(/^\/\/\s?/, '')).join(' ').replace(/\s+/g, ' ');
    assert.match(header, /as of 2026-10-09/);
    assert.match(header, /the plan was then made LONG-TERM — CHANGED_WITH_SIDE_EFFECT: the long-term schedule took effect and the platform moved the plan's start date \(paused, days away\) to the day of the write/);
    assert.match(header, /was seen once \(2026-10-08, docs\/VALIDATION\.md section 33\): a plan that had NOT STARTED yet/);
    assert.match(header, /pause it first, or give an end date instead of long-term/);
    assert.doesNotMatch(header, /Not run for real: making a plan long-term/);
    assert.doesNotMatch(header, /was NOT seen/);
});

test('F6 / EV-3(c): the end is compared by its Beijing calendar DATE only (a plan that ends D 00:00:00 reads as D), the state shows the time of day, and the result and the help say the old time of day is not restored and that the source of the 整体支付ROI flag is not verified', async () => {
    const midnight = () => ({ [A]: editPlan({ endTime: String(bj('2026-10-20', '00:00:00')) }) });
    const same = await go(['--id', A, '--to', '2026-10-20', '--execute'], fresh('ok', midnight()));
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED', 'by date: 00:00:00 of the 20th is the 20th');
    assert.deepEqual(same.json().state.map((s) => [s.end, s.endClock]), [['2026-10-20', '00:00:00']], 'the state shows what the date hides');
    assert.equal((await go(['--id', A, '--to', D1], fresh())).json().state[0].endClock, '23:59:59');
    const long = await go(['--id', A, '--to', D1], fresh('ok', { [A]: editPlan({ scheduleType: 1, endTime: FAR_END }) }));
    assert.deepEqual([long.json().state[0].end, long.json().state[0].endClock], ['long-term', null], 'a long-term plan has no end clock to show');
    // the restore of a date is 23:59:59 of it, not the old time of day: the result says so
    const r = await go(['--id', A, '--to', D1, '--execute'], fresh('ok', midnight()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().restore, [{ targetId: A, to: '2026-10-20', from: D1 }]);
    assert.match(r.json().notes.join('\n'), /time of day of an old end date is not restored \(a date is written as 23:59:59 Beijing time\)/);
    // no restore, no restore note
    const none = await go(['--id', A, '--to', D1, '--execute'], fresh('refuse', midnight()));
    assert.doesNotMatch((none.json().notes ?? []).join('\n'), /restore entry writes back/);
    // the help
    const flat = (await runAt(['--help'], planEditSchedule, NAME, pageFactory(() => ({})))).out.replace(/\s+/g, ' ');
    assert.match(flat, /compared by calendar date only \(Beijing time\)/);
    assert.match(flat, /the time of day of an old end date is not restored/);
    assert.match(flat, /the page's own filter runs on the list row while this tool reads authorPureBlockHitGray from the plan's detail, so the source of the flag is not verified/);
    // the state carries the flag the rule reads
    assert.equal((await go(['--id', A, '--to', D1], fresh('ok', { [A]: editPlan({ authorPureBlockHitGray: true }) }))).json().state[0].authorPureBlockHitGray, true);
});

test('help: the first line names what it changes, the page function and the evidence grade are stated, the transport paragraph is the write one, the units and limits are said', async () => {
    const r = await runAt(['--help'], planEditSchedule, NAME, pageFactory(() => ({})));
    assert.equal(r.code, 0);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(r.out.split('\n')[0], /^dy qianchuan plan-edit-schedule — change the delivery end date of plans, or make them long-term \(WRITE: a preview unless --execute\)$/);
    assert.match(flat, /Platform function: 修改投放时间 in the batch bar of the 全域推广 plan table/);
    assert.match(flat, /POST \/ad\/api\/pmc\/v1\/batch_update_schedule_type \{ forceAsync, adsData: \[\{ adId, schedule: \{ scheduleType, endTime \} \}\] \}/);
    assert.match(flat, /grade B \(the plan table's own dialog code; no native request capture\)/);
    assert.match(flat, /--transport <t> page \(the only one a write has\)/);
    assert.doesNotMatch(r.out, /--session-file|--session-from|sent by this process with the cookies|with --transport http/);
    assert.match(flat, /YYYY-MM-DD, Beijing time, not before today/);
    assert.match(flat, /The request carries no start date/, 'the START date: what the request does, not a promise about what the platform does');
    assert.match(flat, /Restore: the same command with --to/);
    assert.match(flat, /Scope: the requests are the 全域推广 plan table's own/);
    assert.equal(LONG_TERM, 'long-term');
});

test('targetsOf on its own: the flags, the agreement, and every refusal', () => {
    assert.deepEqual(targetsOf({ id: `${A},${B}`, to: D1 }, TODAY).map((x) => [x.id, x.to.text, x.from]), [[A, D1, null], [B, D1, null]]);
    assert.deepEqual(targetsOf({ id: A, to: 'long-term', from: '2026-10-20' }, TODAY).map((x) => [x.id, x.to.kind, x.from.text]), [[A, 'long-term', '2026-10-20']]);
    assert.throws(() => targetsOf({ id: A, to: D1, agreement: '/x.json' }, TODAY), /give --agreement or --id\/--to\/--from, not both/);
    assert.throws(() => targetsOf({ to: D1 }, TODAY), /--id is required/);
    assert.throws(() => targetsOf({ id: A }, TODAY), /--to is required/);
    assert.throws(() => targetsOf({ id: A, to: '2026-09-30' }, TODAY), /is before today/);
});

// -- a 乘方 plan that is not a 推商品 plan: no edit form to read (audit P1-D7) ---------------------------------------------------------------------------------------------

test('a 乘方 推直播间 plan (adlabScene 1, marGoal 2) is not sent to the 乘方 商品 edit form: no form read, blocked in a preview, FAILED / notSent with --execute, and a 全域 plan in the same run is written as usual', async () => {
    const overallLive = (state) => {
        state.readBroken = (id) => {
            const d = editDetailOf(id, state.plans[id]);
            if (id === A) d.data.adDetailInfo.autoManageCmd.adlabScene = 1;
            return d;
        };
        return state;
    };
    const noFormRead = (r, label) => assert.deepEqual(r.factory.sent.filter((s) => /sectional/i.test(s.path)).map((s) => s.path), [], `${label}: the 乘方 商品 form is not read for a plan that has none`);
    const p = await go(['--id', A, '--to', D1], overallLive(fresh('ok', { [A]: editPlan({ marGoal: 2 }) })));
    assert.equal(p.code, 0);
    assert.equal(item(p).blocked, true);
    assert.match(item(p).detail, /乘方 plan \(adlabScene 1\)/);
    assert.equal(p.json().request, undefined);
    noFormRead(p, 'preview');
    assert.deepEqual(writesOf(p), []);
    const x = await go(['--id', A, '--to', D1, '--execute'], overallLive(fresh('ok', { [A]: editPlan({ marGoal: 2 }) })));
    assert.equal(x.code, 1);
    assert.equal(item(x).outcome, 'FAILED');
    assert.equal(item(x).notSent, true);
    noFormRead(x, 'execute');
    assert.deepEqual(writesOf(x), []);
    assert.deepEqual(otherWritesOf(x), []);
    // with a 全域 plan next to it: per-plan blocked, not the "乘方 plans run alone" usage error; the other one is written
    const mixed = await go(['--id', `${A},${B}`, '--to', D1, '--execute'], overallLive(fresh('ok', { [A]: editPlan({ marGoal: 2 }), [B]: editPlan({ name: '测试计划B' }) })));
    assert.equal(item(mixed, A).outcome, 'FAILED');
    assert.equal(item(mixed, A).notSent, true);
    assert.equal(item(mixed, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(JSON.parse(writesOf(mixed)[0].body).adsData.length, 1);
    noFormRead(mixed, 'mixed');
});
