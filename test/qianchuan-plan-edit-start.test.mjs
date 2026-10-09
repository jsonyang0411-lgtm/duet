import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditStart from '../src/commands/qianchuan/plan-edit-start.mjs';
import { parseStart, startOfDayUnix, startText, targetsOf } from '../src/commands/qianchuan/plan-edit-start.mjs';
import { BLOCKS, DETAIL, FORM_READS, NOW, PLAN, TODAY, UPDATE, bj, formPlan, fresh, item, makeGo, noSecrets, pageFactory, runAt, updatesOf } from './qianchuan-edit-form-helpers.mjs';

// The write `qianchuan plan-edit-start`: the start date of a plan with dates, through the edit form's whole-plan request — only on an account whose whitelist has
// uni_modify_delivery_date (the form locks the start date in edit mode otherwise). Every id, name and number here is made up.

const NAME = 'plan-edit-start';
const go = makeGo(planEditStart, NAME);

test('parseStart, startOfDayUnix, startText: a real date from today to 2038-01-01; 00:00:00 Beijing time of the day; a long-term plan has no start date', () => {
    assert.equal(parseStart('2026-10-20', { label: '--to', today: TODAY }), '2026-10-20');
    assert.equal(parseStart(TODAY, { label: '--to', today: TODAY }), TODAY, 'today is offered by the picker');
    assert.throws(() => parseStart('2026-09-30', { label: '--to', today: TODAY }), /before today \(2026-10-01, Beijing\)/);
    assert.throws(() => parseStart('2038-01-02', { label: '--to', today: TODAY }), /after 2038-01-01/);
    for (const bad of ['2026-02-30', '2026-10-20 10:00', '20261020', 20261020, null]) assert.throws(() => parseStart(bad, { label: '--to', today: TODAY }), /must be a real date/);
    assert.equal(parseStart('2026-09-01', { label: '--from' }), '2026-09-01', 'a --from may be in the past');
    assert.equal(startOfDayUnix('2026-10-20'), bj('2026-10-20'));
    assert.equal(startText({ scheduleType: 2, startTime: String(bj('2026-10-10', '08:30:00')) }), '2026-10-10');
    assert.equal(startText({ scheduleType: 1, startTime: '1789000000' }), 'long-term');
    assert.equal(startText({ scheduleType: 3 }), '(unknown: scheduleType 3)');
    assert.deepEqual(targetsOf({ id: PLAN, to: '2026-10-12', from: '2026-10-10' }, { today: TODAY }), { id: PLAN, change: { to: '2026-10-12' }, from: '2026-10-10' });
});

test('change the start for real: only startTime differs from the unchanged form (00:00:00 Beijing of the day, the end as the plan has it); read back; the restore writes the old date', async () => {
    const state = fresh();
    const r = await go(['--id', PLAN, '--to', '2026-10-12', '--from', '2026-10-10', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...FORM_READS, DETAIL, DETAIL, BLOCKS, UPDATE, DETAIL]);
    assert.deepEqual(r.json().bodyDiff.changed, ['orderInfo.adUpdateInfo.startTime']);
    const u = JSON.parse(updatesOf(r)[0].body).orderInfo.adUpdateInfo;
    assert.deepEqual([u.scheduleType, u.startTime, u.endTime], [2, String(bj('2026-10-12')), String(bj('2026-10-30', '23:59:59'))]);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[PLAN].startTime, String(bj('2026-10-12')));
    assert.deepEqual(r.json().restore, [{ targetId: PLAN, to: '2026-10-10', from: '2026-10-12' }]);
    const back = await go(['--id', PLAN, '--to', '2026-10-10', '--from', '2026-10-12', '--execute'], state);
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    noSecrets(r);
});

test('the form locks the start date without uni_modify_delivery_date; a long-term plan has none; a start after the end would move the end — each FAILED with nothing sent', async () => {
    const locked = await go(['--id', PLAN, '--to', '2026-10-12', '--execute'], fresh({ whitelist: { ...fresh().whitelist, uni_modify_delivery_date: false } }));
    assert.equal(item(locked).outcome, 'FAILED');
    assert.match(item(locked).detail, /locks the start date on this account: its whitelist has no uni_modify_delivery_date/);
    assert.deepEqual(updatesOf(locked), []);
    const longTerm = await go(['--id', PLAN, '--to', '2026-10-12', '--execute'], fresh({ plans: { [PLAN]: formPlan({ scheduleType: 1 }) } }));
    assert.match(item(longTerm).detail, /long-term \(1\): its form has no start date to change/);
    assert.deepEqual(longTerm.seen, [DETAIL]);
    const pastEnd = await go(['--id', PLAN, '--to', '2026-10-31', '--execute'], fresh());
    assert.match(item(pastEnd).detail, /would be after the plan's end \(2026-10-30\).*move the end date too/);
    assert.deepEqual(updatesOf(pastEnd), []);
    const same = await go(['--id', PLAN, '--to', '2026-10-10', '--execute'], fresh());
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
});

test('a start date before today has no restore entry (the picker does not offer it), and the result says so', async () => {
    const state = fresh({ plans: { [PLAN]: formPlan({ startTime: String(bj('2026-09-25')) }) } });
    const r = await go(['--id', PLAN, '--to', '2026-10-05', '--execute'], state, { now: NOW });
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join('\n'), new RegExp(`no restore entry for ${PLAN}: the start date it read before is earlier than today`));
    const past = await go(['--id', PLAN, '--to', '2026-09-30'], fresh(), { expectMade: 0 });
    assert.equal(past.code, 2);
});

test('help: the whitelist the form needs, the time of day, the end left alone', async () => {
    const r = await runAt(['--help'], planEditStart, NAME, pageFactory(() => ({})));
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(r.out.split('\n')[0], /^dy qianchuan plan-edit-start — change the start date of ONE 推商品 控成本 plan that runs between two dates, through its edit form \(WRITE: a preview unless --execute\)$/);
    assert.match(flat, /unless the account's whitelist has uni_modify_delivery_date/);
    assert.match(flat, /00:00:00 \(Beijing time\)/);
    assert.match(flat, /The read-back holds the start to the second: a plan that reads the requested day but another time of it is not called verified \(ACCEPTED_UNVERIFIED; nothing is sent again\)/);
    assert.match(flat, /qianchuan plan-edit-schedule/);
});

test('THE READ-BACK compares every field: a setting nobody asked for that moved (here the day budget) is CHANGED_WITH_SIDE_EFFECT with its path and never its value — the start field\'s own read-back prefix is adDetailInfo.startTime, not the whole plan', async () => {
    const state = fresh({ write: 'sideeffect' });
    const r = await go(['--id', PLAN, '--to', '2026-10-12', '--execute'], state);
    assert.equal(r.code, 1, r.err);
    assert.equal(state.plans[PLAN].startTime, String(bj('2026-10-12')), 'the change that was asked for applied');
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    const rb = r.json().readBack;
    assert.deepEqual(rb.intended, ['adDetailInfo.startTime']);
    assert.deepEqual(rb.unexpected, ['adDetailInfo.budget']);
    assert.equal(rb.unexpectedCount, 1);
    assert.doesNotMatch(JSON.stringify(rb), /45600000/, 'paths only');
    assert.equal(updatesOf(r).length, 1, 'never sent again');
    // the end is sent as the plan has it, and read back as such: a platform that moves it with the start is a side effect, not part of the change
    const moved = fresh({ write: 'endshift' });
    const m = await go(['--id', PLAN, '--to', '2026-10-12', '--execute'], moved);
    assert.equal(m.code, 1, m.err);
    assert.equal(moved.plans[PLAN].startTime, String(bj('2026-10-12')), 'the change that was asked for applied');
    assert.equal(item(m).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(m.json().readBack.unexpected, ['adDetailInfo.endTime']);
    assert.deepEqual(m.json().readBack.intended, ['adDetailInfo.startTime']);
});

test('the start is read back to the SECOND: a platform that keeps the day but not 00:00:00 (it stores the start one second late) does not verify — the date matches, the time the request carried does not', async () => {
    const state = fresh({ write: 'startshift' });
    const r = await go(['--id', PLAN, '--to', '2026-10-12', '--execute'], state);
    assert.equal(r.code, 1, r.err);
    assert.equal(updatesOf(r).length, 1, 'never sent again');
    assert.equal(state.plans[PLAN].startTime, String(bj('2026-10-12') + 1), 'what the fake platform kept');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r).observedValue, '2026-10-12', 'the date it reads is the requested one');
    assert.match(item(r).detail, /a re-read shows the requested value, but 1 other field\(s\) this request also set read differently — startTime: requested 2026-10-12 00:00:00, read 2026-10-12 00:00:01\./);
    assert.deepEqual(r.json().readBack.unexpected, [], 'a start that moved is the intended path: it is the check of the second that stops the verdict');
    // the same run on a platform that keeps what it is sent verifies
    const kept = await go(['--id', PLAN, '--to', '2026-10-12', '--execute'], fresh());
    assert.equal(item(kept).outcome, 'VERIFIED_SUCCESS');
    assert.equal(kept.code, 0, kept.err);
});

test('an old start of TODAY keeps its restore entry (the picker offers today); a long-term plan whose answer carries no times is refused with the plan-kind reason, not as a changed answer', async () => {
    const state = fresh({ plans: { [PLAN]: formPlan({ startTime: String(bj('2026-10-01')) }) } });
    const r = await go(['--id', PLAN, '--to', '2026-10-05', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().restore, [{ targetId: PLAN, to: '2026-10-01', from: '2026-10-05' }]);
    const longTerm = await go(['--id', PLAN, '--to', '2026-10-12', '--execute'], fresh({ plans: { [PLAN]: formPlan({ scheduleType: 1, startTime: '', endTime: '' }) } }));
    assert.equal(item(longTerm).outcome, 'FAILED');
    assert.match(item(longTerm).detail, /long-term \(1\): its form has no start date to change/);
    assert.deepEqual(updatesOf(longTerm), []);
});
