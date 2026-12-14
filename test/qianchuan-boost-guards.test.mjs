import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as boostStart from '../src/commands/qianchuan/boost-start.mjs';
import * as boostStop from '../src/commands/qianchuan/boost-stop.mjs';
import * as boostEdit from '../src/commands/qianchuan/boost-edit.mjs';
import { BOOST_SCENE_ENTRY, LIVE_RAISE_FAILED, liveRaisePage, readAllLiveRaiseTasks } from '../src/commands/qianchuan/boost-common.mjs';
import { liveStopValue } from '../src/commands/qianchuan/boost-stop.mjs';
import { detailOf } from './qianchuan-plan-helpers.mjs';
import {
    A, CREATE_PATH, LIST_PATH, LIVE, OP_PATH, TASK, TASK_2, UPDATE_BUDGET_PATH, UPDATE_SCHEDULE_PATH,
    endedRaiseRow, freshBoost, item, makeBoostGo, raiseRow, sentTo, taskEntry, writesOf,
} from './qianchuan-boost-helpers.mjs';

// The guards of the 一键起量 writes on a 推直播间 plan's 一键调速 list (review 2026-12-14): the 乘方 live plan is blocked in boost-stop as in boost-start / boost-edit; the list is read to its
// end (never "no running task" of a list read in part); a row's own finish flag decides before a finish is sent; 41 (调控失败) is not running; a live create is confirmed only by a row that carries
// every compared field and is not ended / deleted / failed; boost-edit's values, locks, EndTime, isAsync and side effects. Every id, name and number here is made up.

const startGo = makeBoostGo(boostStart, 'boost-start');
const stopGo = makeBoostGo(boostStop, 'boost-stop');
const boostEditGo = makeBoostGo(boostEdit, 'boost-edit');
const START_TS = '1795000000';
const END_1_5H = String(1795000000 + 5400);
const NOW = () => (Number(START_TS) + 60) * 1000;
const editGo = (argv, state, opts = {}) => boostEditGo(argv, state, { now: NOW, ...opts });
const NAME = '测试起量';
const START_ARGS = ['--id', LIVE, '--budget', '123.45', '--duration', '1.5', '--name', NAME, '--execute'];
const RUNNING = (over = {}) => raiseRow({ id: TASK, name: '测试一键起量', budget: '30000000', startTime: START_TS, endTime: END_1_5H, ...over });
/** `n` ended rows with made-up ids (newest first, as the list orders them). */
const endedRows = (n, from = 300) => Array.from({ length: n }, (_, i) => endedRaiseRow({ id: String(2000000000000000000n + BigInt(from + i)), name: `更早的${i}` }));
const pagesAsked = (state) => state.raiseLists.map((b) => b.Params.PageParams.Page);

/** A fake whose detail of LIVE says the 乘方 scene (adlabScene 1). */
function overallLive(state) {
    state.readBroken = (asked) => {
        if (asked !== LIVE) return null;
        const out = detailOf(asked, state.plans[asked]);
        out.data.adDetailInfo.autoManageCmd = { adlabScene: 1 };
        return out;
    };
    return state;
}

// ---- boost-common: the list's states and its reading to the end

test('liveRaisePage: 41 (调控失败) is failed, not running; 119 (已暂停) and 0 stay running; 51 / 12 / 56 ended; 4 deleted; 100 (Error, no known meaning on a task row) is left as it was', () => {
    assert.equal(LIVE_RAISE_FAILED, 41);
    const codes = [0, 41, 51, 12, 56, 4, 119, 100];
    const rows = codes.map((code, i) => raiseRow({ id: String(2000000000000000500n + BigInt(i)), adDeliveryType: code }));
    const { tasks } = liveRaisePage({ data: { adInfos: rows } }, LIVE, 'test');
    const flags = Object.fromEntries(tasks.map((x) => [x.deliveryType, [x.running, x.ended, x.deleted, x.failed]]));
    assert.deepEqual(flags, {
        0: [true, false, false, false], 41: [false, false, false, true], 51: [false, true, false, false], 12: [false, true, false, false], 56: [false, true, false, false],
        4: [false, false, true, false], 119: [true, false, false, false], 100: [true, false, false, false],
    });
    // operationSeen: the row carried assistTaskInfoMap["1"].operation
    const seen = liveRaisePage({ data: { adInfos: [raiseRow(), raiseRow({ id: TASK_2, assistTaskInfoMap: undefined })] } }, LIVE, 'test').tasks;
    assert.deepEqual(seen.map((x) => x.operationSeen), [true, false]);
});

test('readAllLiveRaiseTasks reads page by page to the end (PageSize 10 as captured), says when it did not, and a list of one page costs one request', async () => {
    const make = (rows, over = {}) => freshBoost('ok', { liveRaise: { [LIVE]: rows }, ...over });
    // via boost-stop's preview, which reads the list of a live plan whose detail lists no task
    const one = make([RUNNING()]);
    await stopGo(['--id', LIVE], one);
    assert.deepEqual(pagesAsked(one), [1], 'one page: one request, as before');
    const eleven = make([...endedRows(10), RUNNING()]);
    await stopGo(['--id', LIVE], eleven);
    assert.deepEqual(pagesAsked(eleven), [1, 2]);
    assert.ok(eleven.raiseLists.every((b) => b.Params.PageParams.PageSize === 10), 'the captured page size, never a larger one');
    // the pure reader: a list longer than maxPages pages is not complete
    const long = make(endedRows(60));
    const read = await stopGo(['--id', LIVE], long);
    assert.deepEqual(pagesAsked(long), [1, 2, 3, 4, 5]);
    assert.deepEqual([read.json().liveList.listed, read.json().liveList.total, read.json().liveList.complete], [50, 60, false]);
    assert.equal(typeof readAllLiveRaiseTasks, 'function');
});

// ---- boost-stop

test('boost-stop on a 推直播间 plan of the 乘方 scene is BLOCKED (nothing read of the list, nothing sent), never NO_CHANGE_NEEDED — and without the 商品乘方 table note', async () => {
    for (const rows of [[], [RUNNING()]]) {
        for (const execute of [false, true]) {
            const state = overallLive(freshBoost('ok', { liveRaise: { [LIVE]: rows } }));
            const r = await stopGo(['--id', LIVE, ...(execute ? ['--execute'] : [])], state);
            assert.equal(item(r, LIVE).blocked, true, `${rows.length} rows, execute ${execute}`);
            assert.notEqual(item(r, LIVE).outcome, 'NO_CHANGE_NEEDED');
            assert.match(item(r, LIVE).detail, /推直播间 plan of the 乘方 scene \(adlabScene 1\).*end the task in the page/s);
            assert.equal(writesOf(r).length, 0);
            assert.equal(state.raiseLists.length, 0, 'the 一键调速 list is not read');
            assert.equal(state.latests.length, 0, 'the 起量任务 list is not read either');
            assert.ok(!(r.json().notes ?? []).some((n) => n.includes(BOOST_SCENE_ENTRY)), 'the 商品乘方 table note is not said of a live plan');
            if (execute) assert.equal(r.code, 1);
        }
    }
    // a 推商品 plan of the 乘方 scene is not blocked by it (its note is still said)
    const product = freshBoost('ok', { tasks: { [A]: taskEntry() } });
    product.readBroken = (asked) => {
        if (asked !== A) return null;
        const out = detailOf(asked, product.plans[asked]);
        out.data.adDetailInfo.assistTaskInfoMap = { 1: product.tasks[asked] };
        out.data.adDetailInfo.autoManageCmd = { adlabScene: 1 };
        return out;
    };
    const pr = await stopGo(['--id', A], product);
    assert.equal(item(pr, A).blocked, false);
});

test('boost-stop reads the 一键调速 list to its end: a running task on page 2 is found and ended; a list read in part with none running is BLOCKED, never "nothing to stop"', async () => {
    const state = freshBoost('ok', { liveRaise: { [LIVE]: [...endedRows(10), RUNNING()] } });
    const r = await stopGo(['--id', LIVE, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.equal(JSON.parse(writesOf(r)[0].body).objects[0].objectID, TASK);
    assert.deepEqual(r.json().liveList.running, [TASK]);
    assert.equal(r.json().liveList.complete, true);
    assert.equal(sentTo(r, OP_PATH).length, 1);

    // longer than five pages and none running: not read to its end — BLOCKED, exit 1, nothing sent
    const long = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: endedRows(55) } }));
    assert.equal(long.code, 1);
    assert.equal(item(long, LIVE).blocked, true);
    assert.match(item(long, LIVE).detail, /not read to its end \(50 of 55 read \(5 pages\)\)/);
    assert.equal(writesOf(long).length, 0);

    // an answer without pagination that repeats its page (the platform did not page): not complete either
    const noPaging = freshBoost('ok', {
        liveRaiseBroken: () => ({ status_code: 0, message: 'success', data: { adInfos: endedRows(10), adStatsMap: {}, moduleErrors: {} } }),
    });
    const np = await stopGo(['--id', LIVE, '--execute'], noPaging);
    assert.equal(np.code, 1);
    assert.equal(item(np, LIVE).blocked, true);
    assert.match(item(np, LIVE).detail, /not read to its end \(10 read \(2 pages\)\)/);
    assert.equal(writesOf(np).length, 0);
});

test('boost-stop: a row that reads 41 (调控失败) is not running — alone it is NO_CHANGE_NEEDED (said), beside a running one the running one is ended', async () => {
    const failed = (over = {}) => raiseRow({ id: TASK_2, adDeliveryType: 41, adDeliveryName: '调控失败', ...over });
    const alone = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [failed()] } }));
    assert.equal(alone.code, 0, alone.err);
    assert.equal(item(alone, LIVE).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(writesOf(alone).length, 0);
    assert.deepEqual(alone.json().liveList.failed, [TASK_2]);
    // the result says which rows were failed (a NO_CHANGE item's own detail is the base's fixed words)
    const preview = await stopGo(['--id', LIVE], freshBoost('ok', { liveRaise: { [LIVE]: [failed()] } }));
    assert.deepEqual([preview.json().liveList.running, preview.json().liveList.failed], [[], [TASK_2]]);
    const both = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [RUNNING(), failed()] } }));
    assert.equal(both.code, 0, both.err);
    assert.equal(item(both, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.equal(JSON.parse(writesOf(both)[0].body).objects[0].objectID, TASK);
    assert.match(liveStopValue({ ended: false, deleted: false, failed: true, deliveryType: 41, deliveryName: '调控失败' }), /reads as failed, not ended/);
});

test('boost-stop: the list row\'s own finish flag decides first — not offered / disabled BLOCKS, a row with operations but no finish (a 119 已暂停 row) BLOCKS, a row with no operations is warned of and sent once', async () => {
    const withFinish = (finish) => RUNNING({ assistTaskInfoMap: { 1: { operation: { statistics: { visible: true, editable: true }, ...(finish === undefined ? {} : { finish }) } } } });
    for (const [label, row, pattern] of [
        ['not visible', withFinish({ visible: false, editable: false, reason: '任务不支持结束' }), /does not offer 结束调控 .*visible false, editable false; the platform's reason: 任务不支持结束/],
        ['not editable', withFinish({ visible: true, editable: false }), /disables 结束调控 .*editable false/],
        ['119 without finish', withFinish(undefined), /carries its operations but no 结束调控 among them/],
    ]) {
        const r = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [label.startsWith('119') ? { ...row, adDeliveryType: 119, adDeliveryName: '已暂停' } : row] } }));
        assert.equal(r.code, 1, label);
        assert.equal(item(r, LIVE).blocked, true, label);
        assert.notEqual(item(r, LIVE).outcome, 'NO_CHANGE_NEEDED', label);
        assert.match(item(r, LIVE).detail, pattern, label);
        assert.equal(writesOf(r).length, 0, label);
    }
    const bare = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [RUNNING({ assistTaskInfoMap: undefined })] } }));
    assert.equal(bare.code, 0, bare.err);
    assert.equal(sentTo(bare, OP_PATH).length, 1);
    assert.match(bare.json().warnings.join(' '), /carries no operation flags at all/);
    assert.match(bare.err, /carries no operation flags at all/);
    assert.equal(item(bare, LIVE).outcome, 'VERIFIED_SUCCESS');
});

test('boost-stop on a live plan reads back patiently (reads only, the finish sent once): a lagging list is waited for; one that stays is ACCEPTED_UNVERIFIED with next → boost-tasks; a refusal is not waited for', async () => {
    const lagged = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { lagReads: 2, liveRaise: { [LIVE]: [RUNNING()] } }));
    assert.equal(lagged.code, 0, lagged.err);
    assert.equal(item(lagged, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lagged.waits, [2500, 4000]);
    assert.equal(lagged.json().readBack.reads, 3);
    assert.equal(sentTo(lagged, OP_PATH).length, 1);
    const stays = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveFinish: 'stay', liveRaise: { [LIVE]: [RUNNING()] } }));
    assert.equal(item(stays, LIVE).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(stays.waits, [2500, 4000, 6000]);
    assert.equal(sentTo(stays, OP_PATH).length, 1);
    assert.match(stays.json().next, new RegExp(`qianchuan boost-tasks --id ${LIVE}`));
    assert.doesNotMatch(stays.json().next, /campaign-detail/);
    const refused = await stopGo(['--id', LIVE, '--execute'], freshBoost('refuse', { liveRaise: { [LIVE]: [RUNNING()] } }));
    assert.equal(item(refused, LIVE).outcome, 'FAILED');
    assert.deepEqual(refused.waits, []);
    // a 推商品 plan keeps its next (the detail)
    const product = await stopGo(['--id', A, '--execute'], freshBoost('ok', { finish: 'stay', tasks: { [A]: taskEntry() } }));
    assert.notEqual(item(product, A).outcome, 'VERIFIED_SUCCESS');
    assert.match(product.json().next, /campaign-detail/);
});

// ---- boost-start

test('boost-start on a live plan: the list row must carry name, budget and both times (else ACCEPTED_UNVERIFIED, notCarried names it); an ended / deleted / failed row never confirms; a 119 row with the right fields does', async () => {
    for (const [label, tamper, missing] of [
        ['no budget', (e) => ({ ...e, budget: undefined }), ['budget']],
        ['no start / end', (e) => ({ ...e, startTime: undefined, endTime: undefined }), ['duration']],
        ['no name', (e) => ({ ...e, name: undefined }), ['name']],
    ]) {
        const r = await startGo(START_ARGS, freshBoost('ok', { detail: 'nomap', liveTamper: tamper }));
        assert.equal(r.code, 1, label);
        assert.equal(item(r, LIVE).outcome, 'ACCEPTED_UNVERIFIED', label);
        assert.deepEqual(r.json().readBack.notCarried, missing, label);
        assert.match(item(r, LIVE).observedValue, new RegExp(`its row carries no ${missing[0]}`), label);
        assert.equal(sentTo(r, CREATE_PATH).length, 1, label);
    }
    for (const [code, name, how] of [[51, '已终止', 'ended'], [4, '已删除', 'deleted'], [41, '调控失败', 'failed']]) {
        const r = await startGo(START_ARGS, freshBoost('ok', { detail: 'nomap', liveTamper: (e) => ({ ...e, adDeliveryType: code, adDeliveryName: name }) }));
        assert.equal(r.code, 1, String(code));
        assert.notEqual(item(r, LIVE).outcome, 'VERIFIED_SUCCESS', String(code));
        assert.match(item(r, LIVE).observedValue, new RegExp(`reads ${how}`), String(code));
    }
    const paused = await startGo(START_ARGS, freshBoost('ok', { detail: 'nomap', liveTamper: (e) => ({ ...e, adDeliveryType: 119, adDeliveryName: '已暂停' }) }));
    assert.equal(paused.code, 0, paused.err);
    assert.equal(item(paused, LIVE).outcome, 'VERIFIED_SUCCESS');
});

test('boost-start keeps the task id the create answered when the list lags behind it: taskId (taskIdSource create-answer) and undo --from; without one the undo points at boost-tasks', async () => {
    const lost = await startGo(START_ARGS, freshBoost('ok', { detail: 'nomap', liveRaiseSkip: true }));
    assert.equal(item(lost, LIVE).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(lost.json().taskId, /^2000000000000000\d{3}$/);
    assert.equal(lost.json().taskIdSource, 'create-answer');
    assert.match(lost.json().undo, new RegExp(`--from ${lost.json().taskId} `));
    const noId = await startGo(START_ARGS, freshBoost('ok', { detail: 'nomap', liveRaiseSkip: true, liveCreateNoId: true }));
    assert.equal(noId.json().taskId, undefined);
    assert.match(noId.json().undo, /once qianchuan boost-tasks lists it/);
    assert.doesNotMatch(noId.json().undo, /--from|the detail lists it/);
    const ok = await startGo(START_ARGS, freshBoost('ok', { detail: 'nomap' }));
    assert.equal(ok.json().taskIdSource, 'read-back');
});

// ---- boost-edit

test('boost-edit reads the list to its end: --task on page 2 is found and edited; a list read in part says "not among the rows read", never "not in the list" / "none running"', async () => {
    const rows = [...endedRows(10), RUNNING()];
    const r = await editGo(['--id', LIVE, '--task', TASK, '--budget', '400', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: rows } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, TASK).outcome, 'VERIFIED_SUCCESS');
    assert.equal(JSON.parse(writesOf(r)[0].body).AdsData[0].AdId, TASK);
    const found = await editGo(['--id', LIVE, '--budget', '400', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [...endedRows(10), RUNNING()] } }));
    assert.equal(found.code, 0, found.err);
    for (const [argv, id, pattern] of [
        [['--task', '2000000000000000999'], '2000000000000000999', /is not among the rows read .*not read to its end \(50 of 60 read \(5 pages\)\)/],
        [[], LIVE, /no running 一键起量 task is among the rows read .*not read to its end \(50 of 60 read \(5 pages\)\)/],
    ]) {
        const b = await editGo(['--id', LIVE, ...argv, '--budget', '400', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: endedRows(60) } }));
        assert.equal(b.code, 1);
        assert.match(item(b, id).detail, pattern);
        assert.equal(writesOf(b).length, 0);
    }
});

test('boost-edit: a 41 (调控失败) row is not running — beside a running one the running one is picked; named by --task it is BLOCKED', async () => {
    const rows = () => [RUNNING(), raiseRow({ id: TASK_2, adDeliveryType: 41, adDeliveryName: '调控失败' })];
    const picked = await editGo(['--id', LIVE, '--budget', '400', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: rows() } }));
    assert.equal(picked.code, 0, picked.err);
    assert.equal(JSON.parse(writesOf(picked)[0].body).AdsData[0].AdId, TASK);
    const named = await editGo(['--id', LIVE, '--task', TASK_2, '--budget', '400', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: rows() } }));
    assert.equal(named.code, 1);
    assert.match(item(named, TASK_2).detail, /reads as failed .*a failed task cannot be edited/);
    assert.equal(writesOf(named).length, 0);
});

test('boost-edit: a lock blocks only a field that is to change; nothing to change is NO_CHANGE_NEEDED whatever the locks read', async () => {
    const budgetLocked = RUNNING({ operation: { editOperation: { editable: true, code: 0, msg: '' }, budgetEditOperation: { editable: false, msg: '预算锁定' } } });
    const r = await editGo(['--id', LIVE, '--budget', '300', '--duration', '2', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [budgetLocked] } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(writesOf(r).map((w) => w.path), [UPDATE_SCHEDULE_PATH]);
    const allLocked = RUNNING({ operation: { editOperation: { editable: false, code: 0, msg: '当前不可编辑' }, budgetEditOperation: { editable: false, msg: '预算锁定' } } });
    const same = await editGo(['--id', LIVE, '--budget', '300', '--duration', '1.5', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [allLocked] } }));
    assert.equal(same.code, 0, same.err);
    assert.equal(same.json().overall, 'NO_CHANGE');
    assert.equal(writesOf(same).length, 0);
    // the budget that is to change and is locked still blocks
    const blocked = await editGo(['--id', LIVE, '--budget', '400', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [budgetLocked] } }));
    assert.equal(blocked.code, 1);
    assert.equal(writesOf(blocked).length, 0);
});

test('boost-edit: a new EndTime that is not after the present moment is BLOCKED (it would end the task): nothing sent; a later one is sent', async () => {
    const at2h = () => (Number(START_TS) + 7200) * 1000;
    const past = await editGo(['--id', LIVE, '--duration', '0.5', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [RUNNING()] } }), { now: at2h });
    assert.equal(past.code, 1);
    assert.match(item(past, TASK).detail, /is not after the present moment .*use qianchuan boost-stop/);
    assert.equal(writesOf(past).length, 0);
    const exact = await editGo(['--id', LIVE, '--duration', '2', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [RUNNING()] } }), { now: at2h });
    assert.equal(exact.code, 1, 'an end AT the present moment is not after it');
    assert.equal(writesOf(exact).length, 0);
    const later = await editGo(['--id', LIVE, '--duration', '3', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [RUNNING()] } }), { now: at2h });
    assert.equal(later.code, 0, later.err);
    assert.deepEqual(writesOf(later).map((w) => w.path), [UPDATE_SCHEDULE_PATH]);
});

test('boost-edit: step 2 that walls or loses the login leaves the budget step\'s own read-back in steps.budget and no top readBack that would pass for the final state; a refused step 2 is read back after it', async () => {
    for (const [mode, code] of [['wall', 76], ['login', 77]]) {
        const r = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [RUNNING()] }, scheduleWrite: mode }));
        assert.equal(r.code, code, mode);
        const res = r.json();
        assert.equal(res.items[0].outcome, 'VERIFIED_SUCCESS', mode);
        assert.equal(res.steps.budget.readBack.task.budgetYuan, '400', mode);
        assert.equal(res.steps.budget.readBack.task.endTime, END_1_5H, mode);
        assert.ok(!res.steps.duration.readBack, `${mode}: the duration step was not read back`);
        assert.equal(res.readBack, undefined, `${mode}: no top readBack`);
        assert.match(res.steps.duration.note, /sent but not read back/, mode);
    }
    // refused: the read-back after the duration write confirms nothing moved, and it is the top readBack (after: duration)
    const refused = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [RUNNING()] }, scheduleWrite: 'refuse' }));
    assert.equal(refused.code, 1);
    assert.deepEqual(refused.json().items.map((x) => x.outcome), ['VERIFIED_SUCCESS', 'FAILED']);
    assert.equal(refused.json().readBack.after, 'duration');
    assert.equal(refused.json().readBack.task.endTime, END_1_5H);
    assert.equal(refused.json().steps.budget.readBack.task.budgetYuan, '400');
});

test('boost-edit: a value that --duration could not set back offers no restore; isAsync true is said; a change to the field a step does not write is CHANGED_WITH_SIDE_EFFECT', async () => {
    const odd = RUNNING({ endTime: String(Number(START_TS) + 4000) });
    const r = await editGo(['--id', LIVE, '--duration', '2', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [odd] } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().restore ?? [], [], 'the old span is not a duration --duration takes');

    const asyncRun = await editGo(['--id', LIVE, '--budget', '400', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [RUNNING()] }, asyncAnswer: true }));
    assert.equal(asyncRun.json().steps.budget.isAsync, true);
    assert.match(asyncRun.err, /isAsync true/);
    assert.equal(item(asyncRun, TASK).outcome, 'VERIFIED_SUCCESS', 'the read-back decides');

    const side = await editGo(['--id', LIVE, '--budget', '400', '--execute'], freshBoost('ok', {
        liveRaise: { [LIVE]: [RUNNING()] },
        stepTamper: (row, path) => { if (path === UPDATE_BUDGET_PATH) row.endTime = String(Number(START_TS) + 9000); },
    }));
    assert.equal(item(side, TASK).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.notEqual(side.code, 0);
    assert.equal(writesOf(side).length, 1);
    assert.equal(sentTo(side, LIST_PATH).length >= 2, true);
});

// ---- read-backs stop at the task's own page (review R1); the duration step's watched budget (review R2)

test('a read-back looks for the task\'s own row only: the paging stops at its page — the counting reads before the write still read the list whole', async () => {
    const rows = () => [RUNNING(), ...endedRows(29)];
    const stop = freshBoost('ok', { liveRaise: { [LIVE]: rows() } });
    const s = await stopGo(['--id', LIVE, '--execute'], stop);
    assert.equal(s.code, 0, s.err);
    assert.equal(item(s, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(pagesAsked(stop), [1, 2, 3, 1], 'the running ones are counted on the whole list (3 pages); the read-back stops at page 1');
    // a lagging list: every patient re-read stops at page 1 too
    const lag = freshBoost('ok', { lagReads: 2, liveRaise: { [LIVE]: rows() } });
    const l = await stopGo(['--id', LIVE, '--execute'], lag);
    assert.equal(item(l, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(pagesAsked(lag), [1, 2, 3, 1, 1, 1]);
    // the task on page 2: the read-back reads pages 1 and 2, not page 3
    const second = freshBoost('ok', { liveRaise: { [LIVE]: [...endedRows(10), RUNNING(), ...endedRows(19, 400)] } });
    const s2 = await stopGo(['--id', LIVE, '--execute'], second);
    assert.equal(item(s2, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(pagesAsked(second), [1, 2, 3, 1, 2]);
    // boost-edit, both steps: each step's read-back stops at page 1
    const edit = freshBoost('ok', { liveRaise: { [LIVE]: rows() } });
    const e = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2', '--execute'], edit);
    assert.equal(e.code, 0, e.err);
    assert.deepEqual(e.json().items.map((x) => x.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.deepEqual(pagesAsked(edit), [1, 2, 3, 1, 1]);
});

test('boost-edit: the duration step watches the budget — a schedule edit that also moves the budget is CHANGED_WITH_SIDE_EFFECT; after a budget step it is compared with what that step read back, not the old budget', async () => {
    const tamper = freshBoost('ok', {
        liveRaise: { [LIVE]: [RUNNING()] },
        stepTamper: (row, path) => { if (path === UPDATE_SCHEDULE_PATH) row.budget = '99900000'; },
    });
    const only = await editGo(['--id', LIVE, '--duration', '2', '--execute'], tamper);
    assert.equal(item(only, TASK).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.notEqual(only.code, 0);
    assert.deepEqual(writesOf(only).map((w) => w.path), [UPDATE_SCHEDULE_PATH], 'sent once, never again');
    const both = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2', '--execute'], freshBoost('ok', {
        liveRaise: { [LIVE]: [RUNNING()] },
        stepTamper: (row, path) => { if (path === UPDATE_SCHEDULE_PATH) row.budget = '99900000'; },
    }));
    assert.deepEqual(both.json().items.map((x) => x.outcome), ['VERIFIED_SUCCESS', 'CHANGED_WITH_SIDE_EFFECT']);
    // both steps clean: the budget moved by the FIRST step (300 → 400) is not a side effect of the second
    const clean = await editGo(['--id', LIVE, '--budget', '400', '--duration', '2', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [RUNNING()] } }));
    assert.equal(clean.code, 0, clean.err);
    assert.deepEqual(clean.json().items.map((x) => x.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
});
