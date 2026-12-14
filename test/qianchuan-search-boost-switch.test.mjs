import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as searchBoostSwitch from '../src/commands/qianchuan/search-boost-switch.mjs';
import { OFF, ON, searchBoostSwitchState } from '../src/commands/qianchuan/search-boost-switch.mjs';
import { searchBoostSwitchBody } from '../src/commands/qianchuan/search-boost-common.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, CONFIG_PATH, DETAIL_PATH, IDENTITY, LIST_PATH, LIVE, OP_PATH, OTHER_SHOP, OTHER_TASK, SHOP, T1, T2, T3,
    assertHelpOptionsExist, freshSearchBoost, get, item, makeSearchBoostGo, noSecrets, pausedSearchOps, pausedSearchTask, post, runningSearchOps, searchTask, sentTo, writesOf,
} from './qianchuan-search-boost-helpers.mjs';

const go = makeSearchBoostGo(searchBoostSwitch, 'search-boost-switch');
const OFF_ARGS = ['--id', LIVE, '--task', T1, '--to', 'off'];
const ON_ARGS = ['--id', LIVE, '--task', T2, '--to', 'on'];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const READS = [get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH)];
const taskRowOfUnknown = () => ({ status: { name: '已暂停', detail: '关联直播间未开播', code: 114, group: 'paused' }, adOptType: undefined, operations: null });
const taskOf = (state, id) => state.tasks[LIVE].find((tk) => tk.id === id);

test('help contract mentions WRITE preview, pause optType 2 (grade A), resume optType 1 (grade B) and no list-output options', () => {
    const first = searchBoostSwitch.help.split('\n')[0];
    assert.match(first, /^dy qianchuan search-boost-switch — .+ \(WRITE: a preview unless --execute\)$/);
    assert.equal(Object.hasOwn(searchBoostSwitch.options, 'fields'), false);
    assert.equal(Object.hasOwn(searchBoostSwitch.options, 'format'), false);
    assert.match(searchBoostSwitch.help, /optType 2/);
    assert.match(searchBoostSwitch.help, /optType 1/);
    assert.match(searchBoostSwitch.help, /490-search-pause\.json/);
    assert.match(searchBoostSwitch.help, /grade B/);
    assert.match(searchBoostSwitch.help, /http is refused for this command/);
    assertHelpOptionsExist(searchBoostSwitch);
});

test('searchBoostSwitchBody matches 490-search-pause.json (optType 2) and module 117122 Enable (optType 1)', () => {
    assert.equal(JSON.stringify(searchBoostSwitchBody(T1, OFF)), `{"objects":[{"objectID":"${T1}","type":1}],"optType":2}`);
    assert.equal(JSON.stringify(searchBoostSwitchBody(T2, ON)), `{"objects":[{"objectID":"${T2}","type":1}],"optType":1}`);
    assert.throws(() => searchBoostSwitchBody(T1, 'stop'), /to is "on" or "off"/);
    assert.throws(() => searchBoostSwitchBody(123, OFF), /taskId must be an id as text/);
});

test('usage errors come first before any transport is created', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', LIVE, '--to', 'off'], /--task is required/],
        [['--id', LIVE, '--task', LIVE, '--to', 'off'], /--task names the plan's own id/],
        [['--id', LIVE, '--task', T1], /--to is required/],
        [['--id', LIVE, '--task', T1, '--to', 'pause'], /--to is required/],
        [['--id', LIVE, '--task', `${T1},${T2}`, '--to', 'off'], /at most 1/],
        [[...OFF_ARGS, '--aavid', 'abc'], /--aavid must be digits/],
        [[...OFF_ARGS, '--transport', 'http'], /--transport http is not available for this write command/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshSearchBoost(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('preview reads only (0 writes) and reports evidence grade A for pause (off) and grade B for start (on)', async () => {
    const pOff = await go(OFF_ARGS, freshSearchBoost());
    assert.equal(pOff.code, 0, pOff.err);
    assert.deepEqual(pOff.seen, READS);
    assert.equal(writesOf(pOff).length, 0);
    const jOff = pOff.json();
    assert.deepEqual([jOff.executed, jOff.overall, jOff.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual(jOff.request.body, { objects: [{ objectID: T1, type: 1 }], optType: 2 });
    assert.equal(jOff.evidence.grade, 'A');
    assert.equal(jOff.evidence.seenOnTheWire, true);
    noSecrets(pOff);

    const pOn = await go(ON_ARGS, freshSearchBoost());
    assert.equal(pOn.code, 0, pOn.err);
    assert.equal(writesOf(pOn).length, 0);
    const jOn = pOn.json();
    assert.deepEqual(jOn.request.body, { objects: [{ objectID: T2, type: 1 }], optType: 1 });
    assert.equal(jOn.evidence.grade, 'B');
    assert.equal(jOn.evidence.seenOnTheWire, false);
    noSecrets(pOn);
});

test('REQUEST FIDELITY and execute: pause (optType 2) and start/resume (optType 1) roundtrip — VERIFIED_SUCCESS', async () => {
    const state = freshSearchBoost();
    const rOff = await go([...OFF_ARGS, ...EXEC], state);
    assert.equal(rOff.code, 0, rOff.err);
    assert.deepEqual(rOff.seen, [IDENTITY, ...READS, post(OP_PATH), post(LIST_PATH)]);
    const [wOff] = writesOf(rOff);
    assert.equal(wOff.body, `{"objects":[{"objectID":"${T1}","type":1}],"optType":2}`);
    assertSignedPost(wOff);
    assert.deepEqual([item(rOff, T1).outcome, item(rOff, T1).currentValue, item(rOff, T1).observedValue], ['VERIFIED_SUCCESS', ON, OFF]);
    assert.equal(taskOf(state, T1).adOptType, 1);
    assert.equal(taskOf(state, T1).adDeliveryType, 5);
    noSecrets(rOff);

    const rOn = await go(['--id', LIVE, '--task', T1, '--to', 'on', ...EXEC], state);
    assert.equal(rOn.code, 0, rOn.err);
    const [wOn] = writesOf(rOn);
    assert.equal(wOn.body, `{"objects":[{"objectID":"${T1}","type":1}],"optType":1}`);
    assertSignedPost(wOn);
    assert.deepEqual([item(rOn, T1).outcome, item(rOn, T1).currentValue, item(rOn, T1).observedValue], ['VERIFIED_SUCCESS', OFF, ON]);
    assert.equal(taskOf(state, T1).adOptType, 0);
    assert.equal(taskOf(state, T1).adDeliveryType, 0);
});

test('NO_CHANGE_NEEDED when task is already at requested switch state (0 writes)', async () => {
    for (const extra of [[], ['--execute']]) {
        const alreadyOff = await go(['--id', LIVE, '--task', T2, '--to', 'off', ...extra], freshSearchBoost());
        assert.equal(alreadyOff.code, 0, alreadyOff.err);
        assert.equal(item(alreadyOff, T2).outcome, 'NO_CHANGE_NEEDED');
        assert.equal(writesOf(alreadyOff).length, 0);

        const alreadyOn = await go(['--id', LIVE, '--task', T1, '--to', 'on', ...extra], freshSearchBoost());
        assert.equal(alreadyOn.code, 0, alreadyOn.err);
        assert.equal(item(alreadyOn, T1).outcome, 'NO_CHANGE_NEEDED');
        assert.equal(writesOf(alreadyOn).length, 0);
    }
});

test('switchState reads adOptType first, then operation flags, then status, and warns on status 119', async () => {
    assert.deepEqual(searchBoostSwitchState({ row: { status: { code: 114, group: 'paused', name: '已暂停', detail: '关联直播间未开播' }, adOptType: 0, operations: null } }), { value: ON, basis: 'adOptType' });
    assert.deepEqual(searchBoostSwitchState({ row: { status: { code: 114, group: 'paused', name: '已暂停', detail: '关联直播间未开播' }, adOptType: null, operations: pausedSearchOps() } }), { value: OFF, basis: 'operation flags' });
    assert.deepEqual(searchBoostSwitchState({ row: { status: { code: 5, group: 'paused', name: '已暂停', detail: '手动暂停' }, adOptType: null, operations: null } }), { value: OFF, basis: 'status' });

    const s119 = freshSearchBoost({
        tasks: { [LIVE]: [pausedSearchTask({ id: T2, adDeliveryType: 119, adOptType: 1, assistTaskInfoMap: { 3: { operation: pausedSearchOps() } } })] },
    });
    const r = await go(ON_ARGS, s119);
    assert.equal(r.code, 0, r.err);
    assert.ok(r.json().warnings.some((w) => w.includes('119')));
});

test('blocks prevent writing on missing/deleted/ended/unrecognised/platform-stop/missing-op-key/disabled-op rows', async () => {
    const cases = [
        ['not listed', ['--id', LIVE, '--task', OTHER_TASK, '--to', 'off', '--execute'], freshSearchBoost(), OTHER_TASK, /not in plan/],
        ['ended task', ['--id', LIVE, '--task', T3, '--to', 'on', '--execute'], freshSearchBoost(), T3, /调控结束/],
        ['deleted task', [...OFF_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [searchTask({ adDeliveryType: 4 })] } }), T1, /已删除/],
        ['unrecognised row', [...OFF_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [searchTask({ assistTaskInfoMap: { 2: { operation: {} } } })] } }), T1, /not recognised/],
        ['platform adOptType stop', [...ON_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [pausedSearchTask({ adOptType: 5, adDeliveryType: 55 })] } }), T2, /adOptType 5/],
        ['operations present without pause key', [...OFF_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [searchTask({ assistTaskInfoMap: { 3: { operation: { statistics: { visible: true, editable: true } } } } })] } }), T1, /without "pause"/],
        ['start disabled by platform', [...ON_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [pausedSearchTask({ assistTaskInfoMap: { 3: { operation: { start: { visible: true, editable: false, reason: '主计划暂停中' } } } } })] } }), T2, /主计划暂停中/],
    ];
    for (const [label, argv, state, targetId, pattern] of cases) {
        const r = await go(argv, state);
        assert.equal(r.code, 1, label);
        assert.equal(writesOf(r).length, 0, `${label}: 0 writes`);
        assert.equal(item(r, targetId).outcome, 'FAILED', label);
        assert.match(item(r, targetId).detail, pattern, label);
    }
});

test('row without assistTaskInfoMap warns and lets read-back decide; lagReads, refusal, flagfalse, ignored, lost, 76/77/79', async () => {
    const bare = freshSearchBoost({
        tasks: { [LIVE]: [searchTask({ adOptType: undefined, adDeliveryType: 114, assistTaskInfoMap: undefined })] },
    });
    const rBare = await go([...OFF_ARGS, '--execute'], bare);
    assert.equal(rBare.code, 0, rBare.err);
    assert.equal(item(rBare, T1).outcome, 'VERIFIED_SUCCESS');
    assert.ok(rBare.json().warnings.some((w) => w.includes('no operation flags')));
    // 原状态未知：不给出不可执行的 restore（--to 只收 on / off）。
    assert.deepEqual(rBare.json().restore, []);
    assert.equal(item(rBare, T1).restore, null);
    const unknown = searchBoostSwitchState({ row: taskRowOfUnknown() });
    assert.equal(unknown.basis, 'unknown');
    assert.match(unknown.value, /^\(unknown; .*\)$/);
    const odd = searchBoostSwitchState({ row: { ...taskRowOfUnknown(), adOptType: 7 } });
    assert.match(odd.value, /^\(adOptType 7; .*\)$/);

    const lag = await go([...OFF_ARGS, '--execute'], freshSearchBoost({ lagReads: 2 }));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(lag.json().readBack.reads, 3);
    assert.equal(sentTo(lag, OP_PATH).length, 1);

    const refuse = await go([...OFF_ARGS, '--execute'], freshSearchBoost({ write: 'refuse' }));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse, T1).outcome, 'FAILED');
    assert.deepEqual(refuse.waits, []);

    const flagFalse = await go([...OFF_ARGS, '--execute'], freshSearchBoost({ write: 'flagfalse' }));
    assert.equal(flagFalse.code, 1);
    assert.equal(item(flagFalse, T1).outcome, 'FAILED');
    assert.deepEqual(flagFalse.waits, []);

    const ignored = await go([...OFF_ARGS, '--execute'], freshSearchBoost({ write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored, T1).outcome, 'ACCEPTED_UNVERIFIED');

    const lost = await go([...OFF_ARGS, '--execute'], freshSearchBoost({ write: 'lost' }));
    assert.equal(lost.code, 1);
    assert.equal(item(lost, T1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(sentTo(lost, OP_PATH).length, 1);

    const wall = await go([...OFF_ARGS, '--execute'], freshSearchBoost({ write: 'wall' }));
    assert.equal(wall.code, 76);

    const login = await go([...OFF_ARGS, '--execute'], freshSearchBoost({ write: 'login' }));
    assert.equal(login.code, 77);

    const badId = await go([...OFF_ARGS, '--execute', '--expect-shop-id', OTHER_SHOP], freshSearchBoost());
    assert.equal(badId.code, 79);
    assert.deepEqual(badId.seen, [IDENTITY]);
});

test('系统暂停 (adOptType 4, adDeliveryType 52): --to on allowed and marks previous state as 系统暂停; --to off blocked', async () => {
    const sysTask = (over = {}) => pausedSearchTask({
        id: T2,
        adOptType: 4,
        adDeliveryType: 52,
        adDeliveryName: '系统暂停',
        assistTaskInfoMap: { 3: { operation: pausedSearchOps() } },
        ...over,
    });

    const preview = await go(ON_ARGS, freshSearchBoost({ tasks: { [LIVE]: [sysTask()] } }));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(writesOf(preview).length, 0);
    assert.equal(item(preview, T2).currentValue, '(系统暂停: adOptType 4; adDeliveryType 52)');
    assert.match(item(preview, T2).detail, /原状态为「系统暂停」/);
    assert.match(preview.json().notes.join(' '), /原状态为「系统暂停」/);
    assert.deepEqual(preview.json().request.body, { objects: [{ objectID: T2, type: 1 }], optType: 1 });

    const state = freshSearchBoost({ tasks: { [LIVE]: [sysTask()] } });
    const exec = await go([...ON_ARGS, ...EXEC], state);
    assert.equal(exec.code, 0, exec.err);
    assert.equal(writesOf(exec).length, 1);
    assert.equal(writesOf(exec)[0].body, `{"objects":[{"objectID":"${T2}","type":1}],"optType":1}`);
    assert.deepEqual([item(exec, T2).outcome, item(exec, T2).currentValue, item(exec, T2).observedValue], ['VERIFIED_SUCCESS', '(系统暂停: adOptType 4; adDeliveryType 52)', ON]);
    assert.deepEqual(exec.json().restore, [], 'no un-executable restore entry back to 系统暂停');
    assert.equal(item(exec, T2).restore, null);
    assert.match(exec.json().notes.join(' '), /原状态为「系统暂停」/);
    assert.equal(taskOf(state, T2).adOptType, 0);

    const off = await go(['--id', LIVE, '--task', T2, '--to', 'off', '--execute'], freshSearchBoost({ tasks: { [LIVE]: [sysTask()] } }));
    assert.equal(off.code, 1);
    assert.equal(item(off, T2).outcome, 'FAILED');
    assert.equal(item(off, T2).notSent, true);
    assert.match(item(off, T2).detail, /原状态为「系统暂停」.*不支持再执行 --to off/);
    assert.equal(writesOf(off).length, 0);

    const locked = await go([...ON_ARGS, '--execute'], freshSearchBoost({
        tasks: { [LIVE]: [sysTask({ assistTaskInfoMap: { 3: { operation: { start: { visible: true, editable: false, reason: '主计划暂停中' } } } } })] },
    }));
    assert.equal(locked.code, 1);
    assert.equal(item(locked, T2).outcome, 'FAILED');
    assert.match(item(locked, T2).detail, /主计划暂停中/);
    assert.equal(writesOf(locked).length, 0);
});

test('adDeliveryType 41 (调控失败): no gate of this tool — the row\'s own operation flags decide (a row without "pause" is BLOCKED, nothing sent)', async () => {
    const state = freshSearchBoost({
        tasks: { [LIVE]: [searchTask({ adDeliveryType: 41, adDeliveryName: '调控失败', assistTaskInfoMap: { 3: { operation: { statistics: { visible: true, editable: true, reason: '' } } } } })] },
    });
    const r = await go([...OFF_ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(writesOf(r).length, 0);
    assert.match(item(r, T1).detail, /without "pause"/);
});
