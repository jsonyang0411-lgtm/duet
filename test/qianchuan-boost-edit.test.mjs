import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as boostEdit from '../src/commands/qianchuan/boost-edit.mjs';
import { budgetValue, durationValue, targetEndTime } from '../src/commands/qianchuan/boost-edit.mjs';
import { editBudgetBody, editScheduleBody } from '../src/commands/qianchuan/boost-common.mjs';
import { detailOf } from './qianchuan-plan-helpers.mjs';
import {
    A, AAVID, DETAIL_PATH, LIST_PATH, LIVE, OTHER_SHOP, SHOP, TASK, TASK_2, UPDATE_BUDGET_PATH, UPDATE_SCHEDULE_PATH,
    assertSignedPost, endedRaiseRow, freshBoost, item, makeBoostGo, noSecrets, plan, raiseRow, sentTo, writesOf,
} from './qianchuan-boost-helpers.mjs';

// The write `qianchuan boost-edit`: inline budget and / or duration edit of a running 一键起量 task in a live plan's 调控 → 一键调速 tab.
// Request bodies and answers match the 2026-12-03 wire captures (batch_update_budget and batch_update_schedule_type). All ids, names and numbers are made up.

const boostGo = makeBoostGo(boostEdit, 'boost-edit');
const START_TS = '1795000000';
/** The run's clock: a minute after the tasks' made-up start, so a new EndTime of start + 0.5 h or more is after it (a test that needs another moment gives its own). */
const NOW = () => (Number(START_TS) + 60) * 1000;
const editGo = (argv, state, opts = {}) => boostGo(argv, state, { now: NOW, ...opts });
const END_1_5H = String(1795000000 + 5400);
const END_2H = String(1795000000 + 7200);
const END_3H = String(1795000000 + 10800);
const RUNNING = () => raiseRow({ id: TASK, name: '测试一键起量', budget: '30000000', startTime: START_TS, endTime: END_1_5H });
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const get = (p) => `GET ${p}`;
const post = (p) => `POST ${p}`;
const IDENTITY = get('/ad/api/v1/account/user/info');

function stateWith(rows = [RUNNING(), endedRaiseRow({ id: TASK_2, name: '更早结束的' })], write = 'ok', over = {}) {
    return freshBoost(write, { liveRaise: { [LIVE]: rows }, ...over });
}

function overallLive(state) {
    state.readBroken = (asked) => {
        if (asked !== LIVE) return null;
        const out = detailOf(asked, state.plans[asked]);
        out.data.adDetailInfo.autoManageCmd = { adlabScene: 1 };
        return out;
    };
    return state;
}

// ---- pure helpers and help

test('the help line, flags, request paths and availability match the contract', () => {
    const { help } = boostEdit;
    assert.match(help.split('\n')[0], /^dy qianchuan boost-edit — .* \(WRITE: a preview unless --execute\)$/);
    assert.match(help, /POST \/ad\/api\/pmc\/v1\/batch_update_budget/);
    assert.match(help, /POST \/ad\/api\/pmc\/v1\/batch_update_schedule_type/);
    assert.match(help, /STRICTLY SERIALLY/);
    assert.match(help, /8063/);
    assert.match(help, /Evidence grade A/);
    for (const flag of ['--id', '--task', '--budget', '--duration', '--execute', '--out', '--aavid', '--expect-shop-id']) {
        assert.ok(help.includes(flag), flag);
    }
    assert.ok(!Object.hasOwn(boostEdit.options, 'fields'));
    assert.ok(!Object.hasOwn(boostEdit.options, 'format'));
});

test('pure body builders match the 2026-12-03 wire captures byte-for-byte (key order and types included)', () => {
    assert.equal(
        JSON.stringify(editBudgetBody(TASK, 40000000)),
        `{"ForceAsync":false,"AdsData":[{"AdId":"${TASK}","AdBudget":40000000}]}`,
    );
    assert.equal(
        JSON.stringify(editScheduleBody(TASK, Number(END_2H))),
        `{"ForceAsync":false,"AdsData":[{"AdId":"${TASK}","Schedule":{"ScheduleType":2,"EndTime":${END_2H}}}]}`,
    );
    assert.equal(targetEndTime(START_TS, 7200), Number(END_2H));
    assert.equal(targetEndTime(null, 7200), null);
    // the values are what --budget / --duration take (so a restore can be given back as it is); what they could not set is in brackets (no restore)
    assert.equal(budgetValue({ budgetUnits: '40000000' }), '400');
    assert.equal(budgetValue({ budgetUnits: '12345000' }), '123.45');
    assert.match(budgetValue({ budgetUnits: '9999000' }), /^\(99\.99 yuan: not a budget --budget can set\)$/);
    assert.match(budgetValue({ budgetUnits: '12345678' }), /^\(.*not a budget --budget can set\)$/);
    assert.equal(durationValue({ startTime: START_TS, endTime: END_2H }), '2');
    assert.equal(durationValue({ startTime: START_TS, endTime: END_1_5H }), '1.5');
    assert.match(durationValue({ startTime: START_TS, endTime: String(Number(START_TS) + 4000) }), /^\(end \d+, 4000 s after the start: not a duration --duration can set\)$/);
    assert.match(durationValue({ startTime: START_TS, endTime: String(Number(START_TS) + 90000) }), /not a duration --duration can set/);
    assert.match(durationValue({ startTime: null, endTime: END_2H }), /no startTime/);
    assert.throws(() => editBudgetBody('bad', 10000000), TypeError);
    assert.throws(() => editBudgetBody(TASK, 0), TypeError);
    assert.throws(() => editScheduleBody(TASK, -1), TypeError);
});

// ---- usage errors before transport

test('usage errors are rejected before any transport is opened (exit 2)', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', LIVE], /give at least one of --budget or --duration/],
        [['--id', LIVE, '--task', LIVE, '--budget', '400'], /--task names the plan's own id/],
        [['--id', LIVE, '--budget', '99'], /below 100 yuan/],
        [['--id', LIVE, '--duration', '0.3'], /whole or half hours/],
        [['--id', LIVE, '--duration', '25'], /between 0\.5 and 24 hours/],
        [['--id', LIVE, '--budget', '400', '--transport', 'http'], /--transport http is not available/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await editGo(argv, stateWith(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

// ---- previews (zero writes)

test('preview: budget-only, duration-only, and both (serial preview) send zero writes and show exact captured bodies', async () => {
    const pBudget = await editGo(['--id', LIVE, '--budget', '400'], stateWith());
    assert.equal(pBudget.code, 0, pBudget.err);
    assert.deepEqual(pBudget.seen, [get(DETAIL_PATH), post(LIST_PATH)]);
    assert.equal(writesOf(pBudget).length, 0);
    assert.deepEqual(pBudget.json().request.path, UPDATE_BUDGET_PATH);
    assert.deepEqual(pBudget.json().request.body, { ForceAsync: false, AdsData: [{ AdId: TASK, AdBudget: 40000000 }] });
    assert.equal(pBudget.json().steps.budget.outcome, 'PREVIEW');
    assert.equal(pBudget.json().steps.duration, undefined);

    const pDur = await editGo(['--id', LIVE, '--duration', '2'], stateWith());
    assert.equal(pDur.code, 0, pDur.err);
    assert.equal(writesOf(pDur).length, 0);
    assert.deepEqual(pDur.json().request.path, UPDATE_SCHEDULE_PATH);
    assert.deepEqual(pDur.json().request.body, { ForceAsync: false, AdsData: [{ AdId: TASK, Schedule: { ScheduleType: 2, EndTime: Number(END_2H) } }] });
    assert.equal(pDur.json().steps.duration.outcome, 'PREVIEW');
    assert.equal(pDur.json().steps.budget, undefined);

    const pBoth = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2'], stateWith());
    assert.equal(pBoth.code, 0, pBoth.err);
    assert.equal(writesOf(pBoth).length, 0);
    assert.equal(pBoth.json().overall, 'PREVIEW_ONLY');
    assert.equal(pBoth.json().items.length, 2);
    assert.deepEqual(pBoth.json().steps.budget.request.body, { ForceAsync: false, AdsData: [{ AdId: TASK, AdBudget: 40000000 }] });
    assert.deepEqual(pBoth.json().steps.duration.request.body, { ForceAsync: false, AdsData: [{ AdId: TASK, Schedule: { ScheduleType: 2, EndTime: Number(END_2H) } }] });
    assert.deepEqual([pBoth.json().evidence.grade, pBoth.json().evidence.seenOnTheWire], ['A', true]);
    noSecrets(pBoth);
});

// ---- real executions on fake platform

test('REQUEST FIDELITY: budget-only sends only batch_update_budget and verifies via readLiveRaiseTasks', async () => {
    const state = stateWith();
    const r = await editGo(['--id', LIVE, '--budget', '400', ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, get(DETAIL_PATH), post(LIST_PATH), post(UPDATE_BUDGET_PATH), post(LIST_PATH)]);
    const [w] = writesOf(r);
    assert.equal(w.path, UPDATE_BUDGET_PATH);
    assert.equal(w.body, `{"ForceAsync":false,"AdsData":[{"AdId":"${TASK}","AdBudget":40000000}]}`);
    assertSignedPost(w);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.deepEqual([item(r, TASK).outcome, item(r, TASK).observedValue], ['VERIFIED_SUCCESS', '400']);
    assert.equal(res.readBack.task.budgetYuan, '400');
    assert.equal(res.readBack.after, 'budget');
    assert.deepEqual(res.restore, [{ targetId: TASK, to: '300', from: '400' }], 'the restore is what --budget takes');
    noSecrets(r);
});

test('REQUEST FIDELITY: duration-only sends only batch_update_schedule_type (EndTime = startTime + newDuration) and verifies via readLiveRaiseTasks', async () => {
    const state = stateWith();
    const r = await editGo(['--id', LIVE, '--task', TASK, '--duration', '3', ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, get(DETAIL_PATH), post(LIST_PATH), post(UPDATE_SCHEDULE_PATH), post(LIST_PATH)]);
    const [w] = writesOf(r);
    assert.equal(w.path, UPDATE_SCHEDULE_PATH);
    assert.equal(w.body, `{"ForceAsync":false,"AdsData":[{"AdId":"${TASK}","Schedule":{"ScheduleType":2,"EndTime":${END_3H}}}]}`);
    assertSignedPost(w);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.deepEqual([item(r, TASK).outcome, item(r, TASK).observedValue], ['VERIFIED_SUCCESS', '3']);
    assert.equal(res.readBack.task.endTime, END_3H);
    assert.deepEqual(res.restore, [{ targetId: TASK, to: '1.5', from: '3' }], 'the restore is what --duration takes');
    noSecrets(r);
});

test('REQUEST FIDELITY: budget + duration runs STRICTLY SERIALLY (budget write → read-back → duration write → read-back) and verifies both', async () => {
    const state = stateWith();
    const r = await editGo(['--id', LIVE, '--budget', '500', '--duration', '3', ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        IDENTITY, get(DETAIL_PATH), post(LIST_PATH),
        post(UPDATE_BUDGET_PATH), post(LIST_PATH),
        post(UPDATE_SCHEDULE_PATH), post(LIST_PATH),
    ]);
    const [wb, wd] = writesOf(r);
    assert.equal(wb.body, `{"ForceAsync":false,"AdsData":[{"AdId":"${TASK}","AdBudget":50000000}]}`);
    assert.equal(wd.body, `{"ForceAsync":false,"AdsData":[{"AdId":"${TASK}","Schedule":{"ScheduleType":2,"EndTime":${END_3H}}}]}`);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 2);
    assert.deepEqual(res.items.map((x) => x.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(res.readBack.task.budgetYuan, '500');
    assert.equal(res.readBack.task.endTime, END_3H);
    assert.equal(res.readBack.after, 'duration');
    assert.deepEqual(res.restore.map((x) => [x.to, x.from]), [['300', '500'], ['1.5', '3']]);
    assert.equal(res.steps.budget.readBack.task.budgetYuan, '500');
    assert.equal(res.steps.budget.readBack.task.endTime, END_1_5H, 'the budget step\'s own read-back, made before the duration write');
    assert.equal(res.steps.duration.readBack.task.endTime, END_3H);
    assert.deepEqual([res.steps.budget.isAsync, res.steps.duration.isAsync], [false, false]);
    noSecrets(r);
});

test('NO_CHANGE_NEEDED when values already match; only the changed step is sent when the other already matches', async () => {
    const sameBoth = await editGo(['--id', LIVE, '--budget', '300', '--duration', '1.5', '--execute'], stateWith());
    assert.equal(sameBoth.code, 0, sameBoth.err);
    assert.equal(sameBoth.json().overall, 'NO_CHANGE');
    assert.equal(writesOf(sameBoth).length, 0);

    const onlyDurChanged = await editGo(['--id', LIVE, '--budget', '300', '--duration', '2', '--execute'], stateWith());
    assert.equal(onlyDurChanged.code, 0, onlyDurChanged.err);
    assert.equal(writesOf(onlyDurChanged).length, 1);
    assert.equal(writesOf(onlyDurChanged)[0].path, UPDATE_SCHEDULE_PATH);
    assert.equal(onlyDurChanged.json().overall, 'VERIFIED');

    const onlyBudgetChanged = await editGo(['--id', LIVE, '--budget', '400', '--duration', '1.5', '--execute'], stateWith());
    assert.equal(onlyBudgetChanged.code, 0, onlyBudgetChanged.err);
    assert.equal(writesOf(onlyBudgetChanged).length, 1);
    assert.equal(writesOf(onlyBudgetChanged)[0].path, UPDATE_BUDGET_PATH);
    assert.equal(onlyBudgetChanged.json().overall, 'VERIFIED');
});

// ---- blocks

test('BLOCKS — nothing is sent for wrong plan kind, over-cap budget, no running task, multiple running tasks without --task, ended task, disabled editOperation, missing startTime', async () => {
    const cases = [
        ['product plan', ['--id', A, '--budget', '400'], stateWith(), A, /推商品 plan.*boost-edit is built for a 全域 推直播间 plan/],
        ['budget above plan budget', ['--id', LIVE, '--budget', '500.01'], stateWith(), LIVE, /above the plan's own daily budget 500 yuan/],
        ['no running task', ['--id', LIVE, '--budget', '400'], stateWith([endedRaiseRow()]), LIVE, /no running 一键起量 task/],
        ['two running tasks without --task', ['--id', LIVE, '--budget', '400'], stateWith([RUNNING(), raiseRow({ id: TASK_2 })]), LIVE, /shows 2 running tasks.*pass --task/],
        ['--task not in list', ['--id', LIVE, '--task', '2000000000000000999', '--budget', '400'], stateWith(), '2000000000000000999', /is not in plan .*一键调速 list/],
        ['ended task via --task', ['--id', LIVE, '--task', TASK_2, '--budget', '400'], stateWith(), TASK_2, /reads as ended/],
        ['editOperation disabled', ['--id', LIVE, '--budget', '400'], stateWith([raiseRow({ id: TASK, operation: { editOperation: { editable: false, msg: '当前不可编辑' } } })]), TASK, /editOperation\.editable false: 当前不可编辑/],
        ['budgetEditOperation disabled', ['--id', LIVE, '--budget', '400'], stateWith([raiseRow({ id: TASK, operation: { budgetEditOperation: { editable: false, msg: '预算锁定' } } })]), TASK, /budgetEditOperation\.editable false: 预算锁定/],
        ['missing startTime for duration', ['--id', LIVE, '--duration', '2'], stateWith([raiseRow({ id: TASK, startTime: '' })]), TASK, /carries no usable startTime/],
    ];
    for (const [label, argv, state, id, pattern] of cases) {
        const r = await editGo([...argv, '--execute'], state);
        assert.equal(r.code, 1, label);
        assert.equal(item(r, id).outcome, 'FAILED', label);
        assert.equal(item(r, id).notSent, true, label);
        assert.match(item(r, id).detail, pattern, label);
        assert.equal(writesOf(r).length, 0, label);
    }
    // Two running tasks WITH --task succeeds
    const picked = await editGo(['--id', LIVE, '--task', TASK_2, '--budget', '400', '--execute'], stateWith([RUNNING(), raiseRow({ id: TASK_2, budget: '20000000' })]));
    assert.equal(picked.code, 0, picked.err);
    assert.equal(writesOf(picked).length, 1);
    assert.equal(JSON.parse(writesOf(picked)[0].body).AdsData[0].AdId, TASK_2);
});

test('a 推直播间 plan of the 乘方 scene: the 乘方 一键调速 dataset is read and the 全域 budget body is sent, marked INFERRED', async () => {
    const state = overallLive(stateWith());
    const r = await editGo(['--id', LIVE, '--budget', '400', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(state.raiseLists[0].Params.SophonxDataSetKey, 'overall_live_roi2_onekeyspeed');
    assert.equal(writesOf(r).length, 1);
    assert.deepEqual(Object.keys(JSON.parse(writesOf(r)[0].body)), ['ForceAsync', 'AdsData']);
    assert.equal(r.json().evidence.grade, 'inferred');
    assert.ok(r.json().warnings.some((w) => /INFERRED for a 乘方推直播间 plan/.test(w)));
});

// ---- failure matrix and stop guarantees

test('THE MATRIX — step 1 failure/wall/login/unverified stops immediately and NEVER sends step 2; lag waits patiently; lost/empty → OBSERVED_DESIRED_STATE; wrong identity → 79', async () => {
    // Refusal on step 1 → step 2 not sent, no wait
    const refused = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2', '--execute'], stateWith([RUNNING()], 'refuse'));
    assert.equal(refused.code, 1);
    assert.equal(writesOf(refused).length, 1);
    assert.equal(sentTo(refused, UPDATE_SCHEDULE_PATH).length, 0);
    assert.equal(refused.json().steps.duration.sent, false);
    assert.deepEqual(refused.waits, []);

    // Per-object status 3 failure on step 1 → step 2 not sent, no wait
    const resFail = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2', '--execute'], stateWith([RUNNING()], 'resultfail'));
    assert.equal(resFail.code, 1);
    assert.equal(sentTo(resFail, UPDATE_SCHEDULE_PATH).length, 0);
    assert.match(resFail.json().items[0].detail, /预算不可修改/);
    assert.deepEqual(resFail.waits, []);

    // Wall (76) on step 1 → exit 76, step 2 never sent
    const wall1 = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2', '--execute'], stateWith([RUNNING()], 'wall'));
    assert.equal(wall1.code, 76);
    assert.equal(sentTo(wall1, UPDATE_SCHEDULE_PATH).length, 0);

    // Login loss (77) on step 2 → exit 77, step 1 still accounted in platformWrites
    const login2 = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2', '--execute'], stateWith([RUNNING()], 'ok', { scheduleWrite: 'login' }));
    assert.equal(login2.code, 77);
    assert.equal(login2.json().platformWrites, 2);
    assert.equal(login2.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(login2.json().items[1].outcome, 'INDETERMINATE');

    // Step 1 ignored (ACCEPTED_UNVERIFIED after 4 reads) → step 2 not sent
    const ignored1 = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2', '--execute'], stateWith([RUNNING()], 'ignored'));
    assert.equal(ignored1.code, 1);
    assert.equal(ignored1.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(sentTo(ignored1, UPDATE_SCHEDULE_PATH).length, 0);
    assert.deepEqual(ignored1.waits, [2500, 4000, 6000]);

    // Patient wait on lag
    const lagged = await editGo(['--id', LIVE, '--budget', '400', '--execute'], stateWith([RUNNING()], 'ok', { lagReads: 2 }));
    assert.equal(lagged.code, 0, lagged.err);
    assert.equal(item(lagged, TASK).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lagged.waits, [2500, 4000]);
    assert.equal(writesOf(lagged).length, 1);

    // Lost / empty answer after applied → OBSERVED_DESIRED_STATE, sent once
    for (const write of ['lost', 'empty']) {
        const r = await editGo(['--id', LIVE, '--budget', '400', '--execute'], stateWith([RUNNING()], write));
        assert.equal(r.code, 1, write);
        assert.equal(item(r, TASK).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.equal(writesOf(r).length, 1, write);
    }

    // Wrong identity → exit 79, zero other requests
    const wrongShop = await editGo(['--id', LIVE, '--budget', '400', ...EXEC], stateWith([RUNNING()], 'ok', { shop: OTHER_SHOP }));
    assert.equal(wrongShop.code, 79);
    assert.deepEqual(wrongShop.seen, [IDENTITY]);
    noSecrets(wrongShop);
});
