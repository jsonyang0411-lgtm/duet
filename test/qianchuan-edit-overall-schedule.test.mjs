import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditSchedule from '../src/commands/qianchuan/plan-edit-schedule.mjs';
import {
    AWEME, BLOCKS, BROTHER_AD, DATED_END, DATED_START, DETAIL_PLUS, OTHER_PLAN, OVERALL_READS, PLAN, SCHEDULE_PATH, SECTIONAL, UPDATE, bj, bodyText, formPlan, fresh, item, makeGo, noSecrets, overallPlan, pageFactory, runAt,
    updatesOf,
} from './qianchuan-edit-overall-helpers.mjs';

// `qianchuan plan-edit-schedule` for ONE 乘方 plan: the 商品乘方 plan table has no 修改投放时间 (its batch bar offers 开启 / 暂停 / 删除 / 预算 / 修改ROI目标), so the end date and the long-term choice go through the plan's
// edit FORM (the multi 乘方 edit page's whole-plan request, built offline from the saved page code, never run for real). The plan table's batch request stays the 全域 plans' way, untouched. Every id,
// name and number here is made up.

const go = makeGo(planEditSchedule, 'plan-edit-schedule');
const PLAN2 = '1000000000000000004';
/** The reads of a form-route preview: the plan table's detail (it tells the scene), the sectional detail, then the multi page's reads. */
const SCHEDULE_READS = [DETAIL_PLUS, ...OVERALL_READS.slice(1)];
const SEND = [SECTIONAL, BLOCKS, UPDATE, SECTIONAL];
const END = bj('2026-11-05', '23:59:59');
const longTerm = (over = {}) => overallPlan({ scheduleType: 1, startTime: String(DATED_START), endTime: '1924991999', ...over });
const noBatchRequest = (r) => assert.equal(r.factory.sent.some((s) => s.path === SCHEDULE_PATH), false, 'the plan table\'s batch request is not sent for a 乘方 plan');

test('a new end date for real: ONE POST ad/update whose body differs from the unchanged form at endTime only; read back; no plan-table request; the restore puts the old end back', async () => {
    const state = fresh();
    const r = await go(['--id', PLAN, '--to', '2026-11-05', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...SCHEDULE_READS, ...SEND]);
    assert.equal(updatesOf(r).length, 1);
    assert.equal(updatesOf(r)[0].body, bodyText({ schedule: [2, DATED_START, END] }));
    noBatchRequest(r);
    const res = r.json();
    assert.equal(res.command, 'plan-edit-schedule');
    assert.equal(res.overall, 'VERIFIED');
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).observedValue, item(r).outcome], ['2026-10-30', '2026-11-05', '2026-11-05', 'VERIFIED_SUCCESS']);
    assert.deepEqual(res.bodyDiff.changed, ['orderInfo.adUpdateInfo.endTime']);
    assert.deepEqual(res.readBack.intended, ['adDetailInfo.endTime']);
    assert.deepEqual(res.readBack.unexpected, []);
    assert.deepEqual(res.restore, [{ targetId: PLAN, to: '2026-10-30', from: '2026-11-05' }]);
    assert.equal(res.state.scene, 'overall');
    assert.match(res.notes.join('\n'), /for real on 2026-10-11/);
    assert.equal(state.plans[PLAN].endTime, String(END));
    noSecrets(r);
    // a preview reads the same and writes nothing
    const p = await go(['--id', PLAN, '--to', '2026-11-05'], fresh());
    assert.deepEqual(p.seen, SCHEDULE_READS);
    assert.equal(p.json().overall, 'PREVIEW_ONLY');
    assert.deepEqual(updatesOf(p), []);
});

test('long-term: scheduleType 1 and NO startTime / endTime in the body (that is how the page says 长期); the start is compared before and after — a platform that moves it (as the 全域 batch request did once) is CHANGED_WITH_SIDE_EFFECT; the restore writes the end back', async () => {
    const r = await go(['--id', PLAN, '--to', 'long-term', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(updatesOf(r)[0].body, bodyText({ schedule: [1] }));
    assert.deepEqual(r.json().bodyDiff.changed, ['orderInfo.adUpdateInfo.scheduleType', 'orderInfo.adUpdateInfo.startTime', 'orderInfo.adUpdateInfo.endTime']);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).observedValue], ['2026-10-30', 'long-term', 'long-term']);
    assert.deepEqual(r.json().restore, [{ targetId: PLAN, to: '2026-10-30', from: 'long-term' }]);
    assert.match(r.json().notes.join('\n'), /long-term: the request is the form's \(scheduleType 1, no start or end/);
    noBatchRequest(r);
    const moved = await go(['--id', PLAN, '--to', 'long-term', '--execute'], fresh({ write: 'longtermmove' }));
    assert.equal(item(moved).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(moved.json().readBack.unexpected, ['adDetailInfo.startTime']);
    assert.equal(updatesOf(moved).length, 1);
});

test('from long-term to a date: the plan\'s own start is kept (the page would send today\'s 00:00 for a plan that remembers no dates; this tool changes the end only), scheduleType 2 and both times in the body', async () => {
    const state = fresh({ plans: { [PLAN]: longTerm() } });
    const r = await go(['--id', PLAN, '--to', '2026-11-05', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(updatesOf(r)[0].body, bodyText({ schedule: [2, DATED_START, END] }));
    assert.deepEqual(r.json().bodyDiff.changed, ['orderInfo.adUpdateInfo.scheduleType', 'orderInfo.adUpdateInfo.startTime', 'orderInfo.adUpdateInfo.endTime']);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([item(r).currentValue, item(r).desiredValue], ['long-term', '2026-11-05']);
    assert.deepEqual(r.json().readBack.intended, ['adDetailInfo.scheduleType', 'adDetailInfo.endTime']);
    assert.deepEqual(r.json().restore, [{ targetId: PLAN, to: 'long-term', from: '2026-11-05' }]);
    // the platform keeps the day but not the second of the end: not verified; a start that moved: a side effect
    const shifted = await go(['--id', PLAN, '--to', '2026-11-05', '--execute'], fresh({ plans: { [PLAN]: longTerm() }, write: 'endshift' }));
    assert.notEqual(item(shifted).outcome, 'VERIFIED_SUCCESS');
    const startMoved = await go(['--id', PLAN, '--to', '2026-11-05', '--execute'], fresh({ plans: { [PLAN]: longTerm() }, write: 'startshift' }));
    assert.notEqual(item(startMoved).outcome, 'VERIFIED_SUCCESS', 'a start that was kept from the plan and now reads another second is not a success');
    assert.deepEqual(startMoved.json().readBack.unexpected, ['adDetailInfo.startTime']);
});

test('the page\'s locks: without uni_modify_delivery_date the long-term / dates radios are disabled (only the END picker is live): a new end date of a dated plan is allowed, a change of kind is refused; a end that is not after the start, and a long-term plan with no start the form can read, are refused', async () => {
    const noFlag = { whitelist: { uni_modify_delivery_date: false } };
    const ok = await go(['--id', PLAN, '--to', '2026-11-05', '--execute'], fresh(noFlag));
    assert.equal(item(ok).outcome, 'VERIFIED_SUCCESS');
    const toLong = await go(['--id', PLAN, '--to', 'long-term', '--execute'], fresh(noFlag));
    assert.equal(item(toLong).outcome, 'FAILED');
    assert.match(item(toLong).detail, /locks the long-term \/ dates choice.*uni_modify_delivery_date.*index~106 @71133/);
    assert.deepEqual(updatesOf(toLong), []);
    const toDate = await go(['--id', PLAN, '--to', '2026-11-05', '--execute'], fresh({ ...noFlag, plans: { [PLAN]: longTerm() } }));
    assert.match(item(toDate).detail, /locks the long-term \/ dates choice/);
    const early = await go(['--id', PLAN, '--to', '2026-10-10', '--execute'], fresh());
    assert.equal(item(early).outcome, 'FAILED');
    assert.match(item(early).detail, /结束时间不能小于等于开始时间/);
    // the page's end picker stops at 2038-01-01 (F5 of the fidelity review): a later day is refused before anything is sent, the last day itself is not
    const late = await go(['--id', PLAN, '--to', '2040-12-31', '--execute'], fresh());
    assert.equal(item(late).outcome, 'FAILED');
    assert.match(item(late).detail, /after 2038-01-01/);
    assert.deepEqual(updatesOf(late), []);
    const lastDay = await go(['--id', PLAN, '--to', '2038-01-01'], fresh());
    assert.equal(item(lastDay).outcome, 'PREVIEW');
    const noStart = await go(['--id', PLAN, '--to', '2026-11-05', '--execute'], fresh({ plans: { [PLAN]: longTerm({ startTime: '0' }) } }));
    assert.equal(item(noStart).outcome, 'FAILED');
    assert.match(item(noStart).detail, /carries no start the form can read/);
    for (const r of [toLong, toDate, early, noStart]) assert.deepEqual(updatesOf(r), []);
    // a day before today is a usage error before anything is opened
    const past = await go(['--id', PLAN, '--to', '2026-09-30'], fresh(), { expectMade: 0 });
    assert.equal(past.code, 2);
});

test('--from guards the write and a plan already at the requested end needs no write: only the plan table\'s detail and the sectional detail are read', async () => {
    const already = await go(['--id', PLAN, '--to', '2026-10-30', '--execute'], fresh());
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(already.seen, [DETAIL_PLUS, SECTIONAL]);
    const alreadyLong = await go(['--id', PLAN, '--to', 'long-term', '--execute'], fresh({ plans: { [PLAN]: longTerm() } }));
    assert.equal(item(alreadyLong).outcome, 'NO_CHANGE_NEEDED');
    const drift = await go(['--id', PLAN, '--to', '2026-11-05', '--from', '2026-11-01', '--execute'], fresh());
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.deepEqual(updatesOf(drift), []);
    const ok = await go(['--id', PLAN, '--to', '2026-11-05', '--from', '2026-10-30', '--execute'], fresh());
    assert.equal(item(ok).outcome, 'VERIFIED_SUCCESS');
});

test('every refusal of the 乘方 form applies here too (a brother plan, auto-pull, a locked plan, a 抖音号 the lookup does not return …): nothing is sent', async () => {
    for (const over of [{ brother: BROTHER_AD }, { autoAweme: true }, { editable: false, editMsg: '计划审核中' }, { smartBidType: 7 }]) {
        const r = await go(['--id', PLAN, '--to', '2026-11-05', '--execute'], fresh({ plans: { [PLAN]: overallPlan(over) } }));
        assert.equal(item(r).outcome, 'FAILED', JSON.stringify(over));
        assert.deepEqual(updatesOf(r), []);
        noBatchRequest(r);
    }
    const lookup = await go(['--id', PLAN, '--to', '2026-11-05', '--execute'], fresh({ awemes: { [AWEME]: null } }));
    assert.match(item(lookup).detail, /does not return 1 of the plan's 抖音号/);
});

test('a run that names a 乘方 plan with another plan, or two 乘方 plans, is a USAGE ERROR after the plan table\'s detail reads and before any write: the form edits one plan per run', async () => {
    const world = () => fresh({ plans: { [PLAN]: overallPlan(), [PLAN2]: overallPlan({ name: '测试乘方计划B' }), [OTHER_PLAN]: formPlan({ name: '测试计划B' }) } });
    const mixed = await go(['--id', `${PLAN},${OTHER_PLAN}`, '--to', '2026-11-05', '--execute'], world());
    assert.equal(mixed.code, 2, mixed.err);
    assert.match(mixed.err, /this run names the 乘方 plan \d+ and plans that are not \(\d+\)/);
    assert.match(mixed.err, /one plan per run/);
    assert.match(mixed.err, /nothing was sent/);
    assert.deepEqual(mixed.seen, [DETAIL_PLUS, DETAIL_PLUS], 'only the plan table\'s details were read');
    const two = await go(['--id', `${PLAN},${PLAN2}`, '--to', '2026-11-05', '--execute'], world());
    assert.equal(two.code, 2, two.err);
    assert.match(two.err, /this run names 2 乘方 plans \(\d+, \d+\)/);
    assert.deepEqual(two.seen, [DETAIL_PLUS, DETAIL_PLUS]);
    for (const r of [mixed, two]) {
        assert.equal(r.factory.sent.some((s) => s.method === 'POST'), false, 'no write, no form read');
        noSecrets(r);
    }
    // a preview of the same run is the same usage error
    const preview = await go(['--id', `${PLAN},${PLAN2}`, '--to', '2026-11-05'], world());
    assert.equal(preview.code, 2);
});

test('a 全域 plan takes the plan table\'s batch request, byte for byte as ever — in a run on its own the 乘方 branch is not entered', async () => {
    const r = await go(['--id', OTHER_PLAN, '--to', '2026-11-05'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [DETAIL_PLUS]);
    assert.equal(r.json().request.path, SCHEDULE_PATH);
    assert.equal(r.json().request.body.adsData[0].schedule.scheduleType, 2);
    assert.equal(r.json().request.body.forceAsync, false);
});

test('help says it: a 乘方 plan is changed through its edit form, one plan per run, run for real on 2026-10-11; the 全域 batch request is the plan table\'s', async () => {
    const r = await runAt(['--help'], planEditSchedule, 'plan-edit-schedule', pageFactory(() => ({})));
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /A 乘方 plan \(adlabScene 1, the plans of `qianchuan uni-campaigns --scene overall`\) is not written with this request: the 商品乘方 plan table has no 修改投放时间/);
    assert.match(flat, /ONE 乘方 plan per run/);
    assert.match(flat, /for real on 2026-10-11/);
    assert.match(flat, /Long-term back to a date ran for real the same evening \(section 56\)/);
    assert.match(flat, /uni_modify_delivery_date/);
});
