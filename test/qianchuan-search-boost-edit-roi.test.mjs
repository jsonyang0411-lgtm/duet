import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as searchBoostEditRoi from '../src/commands/qianchuan/search-boost-edit-roi.mjs';
import { searchBoostRoiBody } from '../src/commands/qianchuan/search-boost-common.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, CONFIG_PATH, DETAIL_PATH, IDENTITY, LIST_PATH, LIVE, OTHER_SHOP, OTHER_TASK, ROI_PATH, SHOP, T1, T2, T3,
    assertHelpOptionsExist, freshSearchBoost, get, item, makeSearchBoostGo, noSecrets, post, searchTask, sentTo, writesOf,
} from './qianchuan-search-boost-helpers.mjs';

const go = makeSearchBoostGo(searchBoostEditRoi, 'search-boost-edit-roi');
const BASE_ARGS = ['--id', LIVE, '--task', T1, '--to', '4.8'];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const READS = [get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH)];
const taskOf = (state, id = T1) => state.tasks[LIVE].find((tk) => tk.id === id);

test('help contract mentions WRITE preview, guarantee warning and no list-output options', () => {
    const first = searchBoostEditRoi.help.split('\n')[0];
    assert.match(first, /^dy qianchuan search-boost-edit-roi — .+ \(WRITE: a preview unless --execute\)$/);
    assert.equal(Object.hasOwn(searchBoostEditRoi.options, 'fields'), false);
    assert.equal(Object.hasOwn(searchBoostEditRoi.options, 'format'), false);
    assert.match(searchBoostEditRoi.help, /UpdateRoi2Infos.*DeepExternalAction: 576/);
    assert.match(searchBoostEditRoi.help, /保障资格/);
    assert.match(searchBoostEditRoi.help, /http is refused for this command/);
    // 单目标命令没有 --agreement：帮助不得指向不存在的选项。
    assert.equal(Object.hasOwn(searchBoostEditRoi.options, 'agreement'), false);
    assert.doesNotMatch(searchBoostEditRoi.help, /--agreement/);
    assert.match(searchBoostEditRoi.help, /Restore: the same command with --task <targetId> --to .+ --from /);
    assertHelpOptionsExist(searchBoostEditRoi);
});

test('searchBoostRoiBody matches 470-search-roi-4.8.json key order and types byte-for-byte', () => {
    assert.equal(
        JSON.stringify(searchBoostRoiBody({ taskId: T1, value: 4.8 })),
        `{"UpdateRoi2Infos":[{"ID":"${T1}","Value":4.8,"DeepExternalAction":576}]}`,
    );
    assert.throws(() => searchBoostRoiBody({ taskId: 'bad', value: 4.8 }), /taskId/);
    assert.throws(() => searchBoostRoiBody({ taskId: T1, value: 0 }), /value/);
});

test('usage errors come first before any transport is created', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', LIVE, '--to', '4.8'], /--task is required/],
        [['--id', LIVE, '--task', LIVE, '--to', '4.8'], /--task names the plan's own id/],
        [['--id', LIVE, '--task', T1], /--to is required/],
        [['--id', LIVE, '--task', T1, '--to', '0'], /between 0.01 and 100/],
        [['--id', LIVE, '--task', T1, '--to', '100.01'], /between 0.01 and 100/],
        [['--id', LIVE, '--task', T1, '--to', '4.812'], /at most 2/],
        [['--id', LIVE, '--task', T1, '--to', '4.8', '--from', 'abc'], /plain digits/],
        [[...BASE_ARGS, '--aavid', 'abc'], /--aavid must be digits/],
        [[...BASE_ARGS, '--transport', 'http'], /--transport http is not available for this write command/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshSearchBoost(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('preview reads only (0 writes), emits guarantee warning and prints exact update_uni_promotion_roi body', async () => {
    const state = freshSearchBoost();
    const r = await go(BASE_ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, READS);
    assert.equal(writesOf(r).length, 0);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r).outcome, item(r).currentValue, item(r).desiredValue], ['PREVIEW', '5.8', '4.8']);
    assert.deepEqual(res.request.body, { UpdateRoi2Infos: [{ ID: T1, Value: 4.8, DeepExternalAction: 576 }] });
    assert.ok(res.warnings.some((w) => w.includes('保障资格')));
    assert.equal(res.evidence.grade, 'A');
    assert.equal(taskOf(state).ecpRoi2Goal, 5.8);
    noSecrets(r);
});

test('REQUEST FIDELITY and execute with identity check: ONE signed POST, verified on read-back — VERIFIED_SUCCESS & restorable', async () => {
    const state = freshSearchBoost();
    const r = await go([...BASE_ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, ...READS, post(ROI_PATH), post(LIST_PATH)]);
    const [write] = writesOf(r);
    assert.equal(write.body, `{"UpdateRoi2Infos":[{"ID":"${T1}","Value":4.8,"DeepExternalAction":576}]}`);
    assertSignedPost(write);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.deepEqual([item(r).outcome, item(r).currentValue, item(r).observedValue], ['VERIFIED_SUCCESS', '5.8', '4.8']);
    assert.equal(item(r).restore.to, '5.8');
    assert.equal(res.readBack.task.roiGoalText, '4.8');
    assert.equal(taskOf(state).ecpRoi2Goal, 4.8);
    assert.deepEqual(r.waits, []);
    noSecrets(r);
});

test('NO_CHANGE_NEEDED when task already has requested ROI goal (0 writes, preview and execute)', async () => {
    for (const extra of [[], ['--execute']]) {
        const r = await go(['--id', LIVE, '--task', T1, '--to', '5.8', ...extra], freshSearchBoost());
        assert.equal(r.code, 0, r.err);
        assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
        assert.equal(writesOf(r).length, 0);
    }
});

test('--from conflict guard blocks write on STATE_CONFLICT when ROI drifted', async () => {
    const r = await go([...BASE_ARGS, '--from', '6.0', '--execute'], freshSearchBoost());
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.equal(writesOf(r).length, 0);
});

test('blocks prevent writing on missing/deleted/ended/unrecognised/wrong-goal/locked tasks', async () => {
    const cases = [
        ['not listed', ['--id', LIVE, '--task', OTHER_TASK, '--to', '4.8', '--execute'], freshSearchBoost(), OTHER_TASK, /not in plan/],
        ['ended task', ['--id', LIVE, '--task', T3, '--to', '4.8', '--execute'], freshSearchBoost(), T3, /调控结束/],
        ['deleted task', [...BASE_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [searchTask({ adDeliveryType: 4 })] } }), T1, /已删除/],
        ['unrecognised wrong scene', [...BASE_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [searchTask({ assistTaskInfoMap: { 2: { operation: {} } } })] } }), T1, /not recognised/],
        ['no ecpRoi2Goal', [...BASE_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [searchTask({ ecpRoi2Goal: null })] } }), T1, /no ecpRoi2Goal/],
        ['wrong deepExternalAction', [...BASE_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [searchTask({ deepExternalAction: 326 })] } }), T1, /not 576/],
        ['editOperation locked', [...BASE_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [searchTask({ operation: { editOperation: { editable: false, msg: '当前不可编辑' } } })] } }), T1, /当前不可编辑/],
        ['roi2GoalOperation locked', [...BASE_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [searchTask({ operation: { editOperation: { editable: true, msg: '' }, roi2GoalOperation: { editable: false, msg: 'ROI已锁定' } } })] } }), T1, /ROI已锁定/],
    ];
    for (const [label, argv, state, targetId, pattern] of cases) {
        const r = await go(argv, state);
        assert.equal(r.code, 1, label);
        assert.equal(writesOf(r).length, 0, `${label}: 0 writes`);
        assert.equal(item(r, targetId).outcome, 'FAILED', label);
        assert.match(item(r, targetId).detail, pattern, label);
    }
});

test('side effect (budget changed alongside ROI) is flagged as CHANGED_WITH_SIDE_EFFECT', async () => {
    const r = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ sideEffect: true }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.equal(sentTo(r, ROI_PATH).length, 1);
});

test('refusal, flagfalse, lagReads, ignored, lost, wall (76), login (77), identity (79) and >2-decimal old ROI restore drop', async () => {
    const refuse = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ write: 'refuse' }));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.deepEqual(refuse.waits, []);

    const flagFalse = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ write: 'flagfalse' }));
    assert.equal(flagFalse.code, 1);
    assert.equal(item(flagFalse).outcome, 'FAILED');
    assert.deepEqual(flagFalse.waits, [], 'flag false refuses without waiting');

    const lag = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ lagReads: 2 }));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS');
    assert.equal(lag.json().readBack.reads, 3);
    assert.equal(sentTo(lag, ROI_PATH).length, 1);

    const ignored = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(sentTo(ignored, ROI_PATH).length, 1);

    const lost = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ write: 'lost' }));
    assert.equal(lost.code, 1);
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(sentTo(lost, ROI_PATH).length, 1);

    const wall = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ write: 'wall' }));
    assert.equal(wall.code, 76);

    const login = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ write: 'login' }));
    assert.equal(login.code, 77);

    const badId = await go([...BASE_ARGS, '--execute', '--expect-shop-id', OTHER_SHOP], freshSearchBoost());
    assert.equal(badId.code, 79);
    assert.deepEqual(badId.seen, [IDENTITY]);

    const hiPrec = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ tasks: { [LIVE]: [searchTask({ ecpRoi2Goal: 5.125 })] } }));
    assert.equal(hiPrec.code, 0, hiPrec.err);
    assert.equal(item(hiPrec).restore, null);
    assert.ok(hiPrec.json().notes.some((n) => n.includes('more than two decimals')));
});
