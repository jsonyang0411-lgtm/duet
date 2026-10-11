import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditFormAigc from '../src/commands/qianchuan/plan-edit-form-aigc.mjs';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import * as planEditStart from '../src/commands/qianchuan/plan-edit-start.mjs';
import {
    AWEME, AWEME2, AWEME3, BLOCKS, DATED_END, FIRST, OVERALL_READS, P1, PLAN, SECTIONAL, UPDATE, awemeRow, bj, bodyText, fresh, item, makeGo, noSecrets, overallPlan, pair, pageFactory, runAt, updatesOf,
} from './qianchuan-edit-overall-helpers.mjs';

// plan-edit-form-aigc and plan-edit-start on a 乘方 plan: the multi page's AIGC lock rule (the switch is editable only when a chosen 抖音号 is 官方 or 自运营 or the auto-pull is open, and the key is in
// the body only when the account's A/B parameter shows the switch) and the start date (unlocked by the whitelist flag uni_modify_delivery_date). Built offline, never run for real.
// Every id, name and number here is made up.

const aigcGo = makeGo(planEditFormAigc, 'plan-edit-form-aigc');
const startGo = makeGo(planEditStart, 'plan-edit-start');
const qcpxGo = makeGo(planEditQcpx, 'plan-edit-qcpx');
const READS_AND_SEND = [...OVERALL_READS, SECTIONAL, BLOCKS, UPDATE, SECTIONAL];
/** A 乘方 plan whose only 抖音号 is a cooperator one (authTypes [3]): neither 官方 nor 自运营. */
const cooperator = (over = {}) => fresh({
    plans: { [PLAN]: overallPlan({ pairs: [pair(P1, AWEME3)], ...over }) },
});

test('--to on / --to off for real: enableAigcCreative is the only difference from the unchanged form; read back; the restore puts the other state back', async () => {
    const state = fresh();
    const on = await aigcGo(['--id', PLAN, '--to', 'on', '--execute'], state);
    assert.equal(on.code, 0, on.err);
    assert.deepEqual(on.seen, READS_AND_SEND);
    assert.equal(updatesOf(on)[0].body, bodyText({ aigc: true }));
    assert.deepEqual(on.json().bodyDiff.changed, ['orderInfo.adUpdateInfo.enableAigcCreative']);
    assert.equal(item(on).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([item(on).currentValue, item(on).desiredValue, item(on).observedValue], ['off', 'on', 'on']);
    assert.deepEqual(on.json().readBack.intended, ['adDetailInfo.autoManageCmd.enableAigcCreative']);
    assert.deepEqual(on.json().restore, [{ targetId: PLAN, to: 'off', from: 'on' }]);
    assert.equal(state.plans[PLAN].aigc, true);
    const off = await aigcGo(['--id', PLAN, '--to', 'off', '--execute'], state);
    assert.equal(updatesOf(off)[0].body, bodyText({ aigc: false }));
    assert.equal(item(off).outcome, 'VERIFIED_SUCCESS');
    assert.match(off.json().platformEffects.join('\n'), /turning AIGC动态创意 off stops the platform from generating AIGC creatives/);
    assert.match(off.json().platformEffects.join('\n'), /the page's AIGC switch turns AIGC动态创意 ON by itself every time .*so a plan switched off here shows as ON again/);
    noSecrets(on);
});

test('the lock: with no 官方 / 自运营 抖音号 chosen and the auto-pull closed the page disables the switch ("未选择官方或自运营抖音号，AIGC能力无法开启") — on and off alike; a plan already at the requested state needs no write', async () => {
    const on = await aigcGo(['--id', PLAN, '--to', 'on', '--execute'], cooperator());
    assert.equal(item(on).outcome, 'FAILED');
    assert.match(item(on).detail, /未选择官方或自运营抖音号，AIGC能力无法开启.*locks its AIGC switch.*index~96 @58949/);
    assert.deepEqual(updatesOf(on), []);
    // a locked plan that holds AIGC on (the auto-pull field is not shown on this account, so the page leaves the value): the switch cannot be turned off either
    const state = cooperator({ aigc: true });
    state.whitelist.inAutoAwemeMaterial = false;
    const off = await aigcGo(['--id', PLAN, '--to', 'off', '--execute'], state);
    assert.equal(item(off).outcome, 'FAILED');
    assert.match(item(off).detail, /未选择官方或自运营抖音号/);
    assert.deepEqual(updatesOf(off), []);
    // the lock is read from the 抖音号 rows: a 自运营 one (authTypes [2]) unlocks it
    const self = fresh({ plans: { [PLAN]: overallPlan({ pairs: [pair(P1, AWEME2)] }) } });
    const ok = await aigcGo(['--id', PLAN, '--to', 'on', '--execute'], self);
    assert.equal(item(ok).outcome, 'VERIFIED_SUCCESS');
    const already = await aigcGo(['--id', PLAN, '--to', 'off', '--execute'], cooperator());
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(already.seen, [FIRST, SECTIONAL]);
});

test('an account without the AIGC switch (the A/B parameter is not version 1) is refused: the form sends nothing about AIGC; the platform\'s own flag false blocks out of caution', async () => {
    const none = await aigcGo(['--id', PLAN, '--to', 'on', '--execute'], fresh({ abParams: {} }));
    assert.equal(item(none).outcome, 'FAILED');
    assert.match(item(none).detail, /shows no AIGC switch on this account.*qianchuan-product-roi2-aigc-default-open is not version 1.*index~96 @66863/);
    assert.deepEqual(updatesOf(none), []);
    const flag = await aigcGo(['--id', PLAN, '--to', 'on', '--execute'], fresh({ plans: { [PLAN]: overallPlan({ aigcEditable: false }) } }));
    assert.match(item(flag).detail, /operation\.aigcCreativeEditOperation\.editable false: 暂不支持AIGC.*out of caution/);
    assert.deepEqual(updatesOf(flag), []);
});

test('a plan whose AIGC the form would switch off by itself on load (a cooperator 抖音号 with the auto-pull field shown, or the pre-check\'s authorization change) is refused by every command: the unchanged form is not the plan', async () => {
    const forced = await qcpxGo(['--id', PLAN, '--to', 'off', '--execute'], cooperator({ aigc: true }));
    assert.equal(item(forced).outcome, 'FAILED');
    assert.match(item(forced).detail, /autoManageCmd\.enableAigcCreative \(the form switches AIGC off on load/);
    assert.deepEqual(updatesOf(forced), []);
    // the AIGC command itself meets the lock first (the switch is disabled): it names that
    const lockedFirst = await aigcGo(['--id', PLAN, '--to', 'off', '--execute'], cooperator({ aigc: true }));
    assert.match(item(lockedFirst).detail, /未选择官方或自运营抖音号/);
    const changed = await aigcGo(['--id', PLAN, '--to', 'off', '--execute'], fresh({ plans: { [PLAN]: overallPlan({ aigc: true }) }, preCheck: { availableType: 1, authTypeChange: { hasChanged: true } } }));
    assert.match(item(changed).detail, /autoManageCmd\.enableAigcCreative/);
    assert.deepEqual(updatesOf(changed), []);
});

test('the other commands say the page\'s AIGC default when it would apply, and do not for a locked switch or an account without it', async () => {
    const q = await qcpxGo(['--id', PLAN, '--to', 'off'], fresh());
    assert.match(q.json().notes.join('\n'), /the page's AIGC switch turns AIGC动态创意 ON by itself every time .*this request keeps the plan's AIGC as it is/);
    const locked = await qcpxGo(['--id', PLAN, '--to', 'off'], cooperator());
    assert.doesNotMatch(locked.json().notes.join('\n'), /AIGC switch turns/, 'a locked switch is not switched on by the page');
    const none = await qcpxGo(['--id', PLAN, '--to', 'off'], fresh({ abParams: {} }));
    assert.doesNotMatch(none.json().notes.join('\n'), /AIGC switch turns/);
    const on = await qcpxGo(['--id', PLAN, '--to', 'off'], fresh({ plans: { [PLAN]: overallPlan({ aigc: true }) } }));
    assert.doesNotMatch(on.json().notes.join('\n'), /AIGC switch turns/, 'a plan whose AIGC is on has nothing to switch on');
});

test('the start date for real: startTime is the only difference from the unchanged form (00:00:00 Beijing time of the day); read back to the second; the restore puts the old day back', async () => {
    const state = fresh();
    const r = await startGo(['--id', PLAN, '--to', '2026-10-12', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, READS_AND_SEND);
    assert.equal(updatesOf(r)[0].body, bodyText({ schedule: [2, bj('2026-10-12'), DATED_END] }));
    assert.deepEqual(r.json().bodyDiff.changed, ['orderInfo.adUpdateInfo.startTime']);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).observedValue], ['2026-10-10', '2026-10-12', '2026-10-12']);
    assert.deepEqual(r.json().readBack.intended, ['adDetailInfo.startTime']);
    assert.deepEqual(r.json().restore, [{ targetId: PLAN, to: '2026-10-10', from: '2026-10-12' }]);
    assert.equal(state.plans[PLAN].startTime, String(bj('2026-10-12')));
    const shifted = await startGo(['--id', PLAN, '--to', '2026-10-12', '--execute'], fresh({ write: 'startshift' }));
    assert.equal(item(shifted).outcome, 'ACCEPTED_UNVERIFIED', 'the platform keeps the day but another second of it: not verified');
    const moved = await startGo(['--id', PLAN, '--to', '2026-10-12', '--execute'], fresh({ write: 'endshift' }));
    assert.equal(item(moved).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(moved.json().readBack.unexpected, ['adDetailInfo.endTime']);
    noSecrets(r);
});

test('the start date is refused where the page locks it or cannot: no uni_modify_delivery_date, a start after the plan\'s end, a long-term plan (no start in its form); a day before today or after 2038-01-01 is a usage error before anything is opened', async () => {
    const locked = await startGo(['--id', PLAN, '--to', '2026-10-12', '--execute'], fresh({ whitelist: { uni_modify_delivery_date: false } }));
    assert.equal(item(locked).outcome, 'FAILED');
    assert.match(item(locked).detail, /locks the start date on this account.*uni_modify_delivery_date.*index~106 @71133/);
    assert.deepEqual(updatesOf(locked), []);
    const after = await startGo(['--id', PLAN, '--to', '2026-11-12', '--execute'], fresh());
    assert.match(item(after).detail, /would be after the plan's end.*picker would then move the end date too/);
    const long = await startGo(['--id', PLAN, '--to', '2026-10-12', '--execute'], fresh({ plans: { [PLAN]: overallPlan({ scheduleType: 1, startTime: String(bj('2026-10-10')), endTime: '1924991999' }) } }));
    assert.match(item(long).detail, /schedule type is long-term \(1\): its form has no start date to change/);
    const same = await startGo(['--id', PLAN, '--to', '2026-10-10', '--execute'], fresh());
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    for (const argv of [['--id', PLAN, '--to', '2026-09-30'], ['--id', PLAN, '--to', '2038-01-02']]) {
        const r = await startGo(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
    }
});

test('help: the 乘方 branch of plan-edit-form-aigc and plan-edit-start says it is run for real on 2026-10-11, and what the multi page does', async () => {
    for (const [module, name, words] of [
        [planEditFormAigc, 'plan-edit-form-aigc', [/乘方 plan/, /未选择官方或自运营抖音号/, /for real on 2026-10-11/]],
        [planEditStart, 'plan-edit-start', [/乘方 plan/, /uni_modify_delivery_date/, /for real on 2026-10-11/]],
        [planEditQcpx, 'plan-edit-qcpx', [/乘方 plan/, /for real on 2026-10-11/, /a plan that already was long-term was edited \(智能优惠券 on\) and made dated again .*section 56/]],
    ]) {
        const r = await runAt(['--help'], module, name, pageFactory(() => ({})));
        const flat = r.out.replace(/\s+/g, ' ');
        for (const w of words) assert.match(flat, w, `${name}: ${w}`);
    }
});
