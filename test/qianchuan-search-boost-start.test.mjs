import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as searchBoostStart from '../src/commands/qianchuan/search-boost-start.mjs';
import { observeSearchBoostStart } from '../src/commands/qianchuan/search-boost-start.mjs';
import { searchBoostCreateBody } from '../src/commands/qianchuan/search-boost-common.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, BUDGET_LIMIT_PATH, CHECK_TEXT_PATH, CONFIG_PATH, CREATED, CREATE_PATH, DETAIL_PATH, GRAB_LIMIT_PATH, IDENTITY, LIST_PATH, LIVE, LIVE_NOBID,
    NAME_EXISTS_PATH, OPTIONAL_PATH, OTHER_SHOP, OVERALL, PRODUCT, SHOP, T1, WHITELIST_PATH,
    freshSearchBoost, get, item, makeSearchBoostGo, noSecrets, post, searchTask, sentTo, writesOf,
} from './qianchuan-search-boost-helpers.mjs';

const go = makeSearchBoostGo(searchBoostStart, 'search-boost-start');
const BASE_ARGS = ['--id', LIVE, '--budget', '200', '--roi', '5.8', '--name', '搜索抢首屏测试'];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];

test('help contract mentions WRITE preview, shared Scene 2 daily quota, ROI guarantee warning and no list-output options', () => {
    const first = searchBoostStart.help.split('\n')[0];
    assert.match(first, /^dy qianchuan search-boost-start — .+ \(WRITE: a preview unless --execute\)$/);
    assert.equal(Object.hasOwn(searchBoostStart.options, 'fields'), false);
    assert.equal(Object.hasOwn(searchBoostStart.options, 'format'), false);
    assert.match(searchBoostStart.help, /2400/);
    assert.match(searchBoostStart.help, /Scene 2/);
    assert.match(searchBoostStart.help, /保障资格/);
    assert.match(searchBoostStart.help, /http is refused for this command/);
});

test('searchBoostCreateBody matches 95-search-first-screen-create.json key order and types byte-for-byte', () => {
    const body = searchBoostCreateBody({ planId: LIVE, roiNumber: 5.8, budgetUnits: 20000000, name: '测试抢首屏' });
    assert.equal(
        JSON.stringify(body),
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","Scene":3,"EcpRoi2Goal":5.8,"ExternalAction":169,"DeepExternalAction":576,"Budget":20000000,"Name":"测试抢首屏"}`,
    );
    assert.throws(() => searchBoostCreateBody({ planId: 'bad', roiNumber: 5.8, budgetUnits: 20000000, name: 'x' }), /planId/);
    assert.throws(() => searchBoostCreateBody({ planId: LIVE, roiNumber: 0, budgetUnits: 20000000, name: 'x' }), /roiNumber/);
    assert.throws(() => searchBoostCreateBody({ planId: LIVE, roiNumber: 5.8, budgetUnits: 0, name: 'x' }), /budgetUnits/);
});

test('usage errors come first before any transport is created', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', LIVE, '--roi', '5.8', '--name', '测试'], /--budget is required/],
        [['--id', LIVE, '--budget', '99', '--roi', '5.8', '--name', '测试'], /below 100 yuan/],
        [['--id', LIVE, '--budget', '200.123', '--roi', '5.8', '--name', '测试'], /at most 2/],
        [['--id', LIVE, '--budget', '200', '--name', '测试'], /--roi is required/],
        [['--id', LIVE, '--budget', '200', '--roi', '0', '--name', '测试'], /between 0.01 and 100/],
        [['--id', LIVE, '--budget', '200', '--roi', '100.01', '--name', '测试'], /between 0.01 and 100/],
        [['--id', LIVE, '--budget', '200', '--roi', '5.812', '--name', '测试'], /at most 2/],
        [['--id', LIVE, '--budget', '200', '--roi', '5.8'], /--name is required/],
        [['--id', LIVE, '--budget', '200', '--roi', '5.8', '--name', '  空格  '], /leading or trailing spaces/],
        [['--id', LIVE, '--budget', '200', '--roi', '5.8', '--name', '测试😀'], /emoji/],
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

test('preview reads only (0 writes), shows exact create payload and shared-quota / guarantee warnings', async () => {
    const state = freshSearchBoost();
    const r = await go(BASE_ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.equal(writesOf(r).length, 0);
    assert.deepEqual(r.seen, [
        get(DETAIL_PATH), get(WHITELIST_PATH), post(LIST_PATH), post(OPTIONAL_PATH),
        get(GRAB_LIMIT_PATH), get(BUDGET_LIMIT_PATH), get(CHECK_TEXT_PATH), post(NAME_EXISTS_PATH),
    ]);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.equal(item(r, LIVE).outcome, 'PREVIEW');
    assert.deepEqual(res.request.body, {
        MarGoal: 2, PrimaryAID: LIVE, Scene: 3, EcpRoi2Goal: 5.8,
        ExternalAction: 169, DeepExternalAction: 576, Budget: 20000000, Name: '搜索抢首屏测试',
    });
    assert.equal(res.checks.budgetLimit.upperLimitYuan, '2400');
    assert.equal(res.checks.budgetLimit.remainYuan, '1800');
    assert.ok(res.warnings.some((w) => w.includes('Scene 2')));
    assert.ok(res.warnings.some((w) => w.includes('保障资格')));
    assert.equal(res.evidence.grade, 'A');
    noSecrets(r);
});

test('REQUEST FIDELITY and execute with identity check: ONE signed create POST, verified by returned data.id — VERIFIED_SUCCESS', async () => {
    const state = freshSearchBoost();
    const r = await go([...BASE_ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    const [write] = writesOf(r);
    assert.equal(write.path, CREATE_PATH);
    assert.equal(
        write.body,
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","Scene":3,"EcpRoi2Goal":5.8,"ExternalAction":169,"DeepExternalAction":576,"Budget":20000000,"Name":"搜索抢首屏测试"}`,
    );
    assertSignedPost(write);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.equal(res.taskId, CREATED);
    assert.match(res.undo, new RegExp(`qianchuan search-boost-switch --id ${LIVE} --task ${CREATED} --to off`));
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(sentTo(r, CREATE_PATH).length, 1);
    noSecrets(r);
});

test('execute when answer omits data.id falls back to baseline diff and handles lagReads patiently without retrying write', async () => {
    const state = freshSearchBoost({ createReturnsId: false, lagReads: 2 });
    const r = await go([...BASE_ARGS, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.equal(sentTo(r, CREATE_PATH).length, 1, 'write is NEVER retried');
    assert.equal(r.json().readBack.reads, 3);
    assert.deepEqual(r.waits, [2500, 4000]);
});

test('read-back detects field mismatch or missing returned task -> ACCEPTED_UNVERIFIED (never VERIFIED_SUCCESS)', async () => {
    const wrongRoi = freshSearchBoost({ wrongReadBackRoi: 4.5 });
    const r1 = await go([...BASE_ARGS, '--execute'], wrongRoi);
    assert.equal(r1.code, 1);
    assert.equal(item(r1, LIVE).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r1.json().readBack.problems.join(' '), /4\.5.*5\.8/);

    const ignored = freshSearchBoost({ write: 'ignored' });
    const r2 = await go([...BASE_ARGS, '--execute'], ignored);
    assert.equal(r2.code, 1);
    assert.equal(item(r2, LIVE).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(sentTo(r2, CREATE_PATH).length, 1);
});

test('pre-write blocks prevent sending any write request across every guardrail', async () => {
    const cases = [
        ['non-live plan', ['--id', PRODUCT, '--budget', '200', '--roi', '5.8', '--name', '测试', '--execute'], freshSearchBoost(), /推商品 plan/],
        ['overall (乘方) plan', ['--id', OVERALL, '--budget', '200', '--roi', '5.8', '--name', '测试', '--execute'], freshSearchBoost(), /乘方 plan/],
        ['nobid live plan', ['--id', LIVE_NOBID, '--budget', '200', '--roi', '5.8', '--name', '测试', '--execute'], freshSearchBoost(), /not a 控成本 plan/],
        ['assist_pure_roi_allcut false', [...BASE_ARGS, '--execute'], freshSearchBoost({ whitelist: { assist_pure_roi_allcut: false } }), /assist_pure_roi_allcut is false/],
        ['already has task (create.editable false)', [...BASE_ARGS, '--execute'], freshSearchBoost({ rowCreate: { visible: true, editable: false, reason: '您已为当前计划创建搜索抢首屏调控' } }), /您已为当前计划创建搜索抢首屏调控/],
        ['showStatus 2 CanNot', [...BASE_ARGS, '--execute'], freshSearchBoost({ rowShowStatus: 2, rowReason: '当前计划暂停' }), /showStatus 2, CanNot/],
        ['missing scene 3 entry', [...BASE_ARGS, '--execute'], freshSearchBoost({ rowNoScene3: true }), /carries no 搜索抢首屏 entry/],
        ['budget exceeds plan budget', ['--id', LIVE, '--budget', '500', '--roi', '5.8', '--name', '搜索抢首屏测试', '--execute'], freshSearchBoost({ rowBudget: '40000000', plans: { [LIVE]: { ...freshSearchBoost().plans[LIVE], budget: '40000000' } } }), /above the plan's own budget/],
        ['check-grab-first-screen-limit false', [...BASE_ARGS, '--execute'], freshSearchBoost({ grabLimit: { canUse: false } }), /canUse: false/],
        ['shared daily budget exhausted', [...BASE_ARGS, '--execute'], freshSearchBoost({ budgetLimit: { currentBudget: '240000000', budgetUpperLimit: '240000000' } }), /no 搜索抢首屏 budget left/],
        ['budget exceeds shared remain', ['--id', LIVE, '--budget', '500', '--roi', '5.8', '--name', '搜索抢首屏测试', '--execute'], freshSearchBoost({ budgetLimit: { currentBudget: '210000000', budgetUpperLimit: '240000000' } }), /above what may still be added, 300 yuan/],
        ['danger words in name', [...BASE_ARGS, '--execute'], freshSearchBoost({ dangerWords: ['违禁词'] }), /text check flags/],
        ['duplicate task name', [...BASE_ARGS, '--execute'], freshSearchBoost({ nameExists: true }), /already exists/],
    ];
    for (const [label, argv, state, pattern] of cases) {
        const r = await go(argv, state);
        assert.equal(r.code, 1, label);
        assert.equal(writesOf(r).length, 0, `${label}: 0 writes`);
        assert.equal(item(r, argv[1]).outcome, 'FAILED', label);
        assert.match(item(r, argv[1]).detail, pattern, label);
    }
});

test('refusal, lost connection, wall (76), login expired (77) and identity mismatch (79) stop immediately without retry', async () => {
    const refused = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ write: 'refuse' }));
    assert.equal(refused.code, 1);
    assert.equal(item(refused, LIVE).outcome, 'FAILED');
    assert.equal(sentTo(refused, CREATE_PATH).length, 1);
    assert.deepEqual(refused.waits, []);

    const lost = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ write: 'lost' }));
    assert.equal(lost.code, 1);
    assert.equal(item(lost, LIVE).outcome, 'OBSERVED_DESIRED_STATE', 'lost connection after apply is OBSERVED_DESIRED_STATE');
    assert.equal(sentTo(lost, CREATE_PATH).length, 1);

    const wall = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(sentTo(wall, CREATE_PATH).length, 1);

    const login = await go([...BASE_ARGS, '--execute'], freshSearchBoost({ write: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(sentTo(login, CREATE_PATH).length, 1);

    const mismatchId = await go([...BASE_ARGS, '--execute', '--expect-shop-id', OTHER_SHOP], freshSearchBoost());
    assert.equal(mismatchId.code, 79);
    assert.deepEqual(mismatchId.seen, [IDENTITY]);
});

test('observeSearchBoostStart rejects incomplete baseline/after without createdId', () => {
    const req = { name: '测试任务', budgetUnits: 20000000, roiText: '5.8' };
    const noBase = observeSearchBoostStart({ baseline: { unavailable: 'err' }, after: { tasks: [], complete: true }, request: req });
    assert.equal(noBase.baseline, 'unavailable');
    const partAfter = observeSearchBoostStart({ baseline: { tasks: [], complete: true }, after: { tasks: [], complete: false, returned: 1, total: 2 }, request: req });
    assert.equal(partAfter.listing, 'incomplete');
});
