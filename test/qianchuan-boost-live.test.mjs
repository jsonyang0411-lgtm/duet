import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as boostStart from '../src/commands/qianchuan/boost-start.mjs';
import * as boostStop from '../src/commands/qianchuan/boost-stop.mjs';
import * as boostTasks from '../src/commands/qianchuan/boost-tasks.mjs';
import { LIVE_CREATE_NOTE, observeLiveStart, observeStart } from '../src/commands/qianchuan/boost-start.mjs';
import { LIVE_STOP_NOTE } from '../src/commands/qianchuan/boost-stop.mjs';
import { RAISE_TARGET_LABELS, projectEntry, raiseTargetLabels } from '../src/commands/qianchuan/boost-tasks.mjs';
import {
    BOOST_AVAILABILITY_HELP, DEFAULT_LIVE_TARGET, INTERFERE_TYPES, LIVE_RAISE_METRICS, LIVE_TARGETS, createBody, interfereEntry, parseLiveTarget, taskOf,
} from '../src/commands/qianchuan/boost-common.mjs';
import { liveOptionalModules } from '../src/commands/qianchuan/heat-common.mjs';
import { detailOf } from './qianchuan-plan-helpers.mjs';
import {
    A, AAVID, CHILD, CREATE_PATH, DETAIL_PATH, EXISTS_PATH, LATEST_PATH, LIST_PATH, LIVE, LIVE_FLAGS, LIVE_NOBID, OFF, OPTIONAL_PATH, OP_PATH, OTHER_TOOL_PATHS, SHOP, TASK, TEXT_PATH, WHITELIST_PATH,
    assertSignedPost, bj, endedRaiseRow, freshBoost, historyEntry, item, liveRow, makeBoostGo, noSecrets, plan, raiseEntry, raiseRow, sentTo, taskEntry, writesOf,
} from './qianchuan-boost-helpers.mjs';

// The 一键起量 commands on a 全域推广 · 推直播间 plan (marGoal 2): the plan table's 「一键调速」 in its RAISE mode, as the plan-table app's code served 2026-11-25 builds it (uni-pmc index~160.c061ef5c.js:
// the form object `eV` @21612 and the submit `eX` @23658-26800 → POST create-uni-prom-assist-task; boost-common.mjs point 4). The FIDELITY test pins the body literally, key order included:
//   { MarGoal: 2, PrimaryAID, Scene: 1, InterfereType: 1, ExternalAction: 169 | 492, DeepExternalAction: 0, Budget, Duration, Name }.
// Nothing of it was seen on the wire; the fake answers in the shapes the page reads (qianchuan-boost-helpers.mjs). 一键控量 (the slow mode, another endpoint) and the older 一键调速 panel's stop are
// never sent. Every id, name and number here is made up.

const startGo = makeBoostGo(boostStart, 'boost-start');
const stopGo = makeBoostGo(boostStop, 'boost-stop');
const tasksGo = makeBoostGo(boostTasks, 'boost-tasks');
const NAME = '测试起量';
const ARGS = ['--id', LIVE, '--budget', '123.45', '--duration', '1.5', '--name', NAME];
const PRODUCT = ['--id', A, '--budget', '123.45', '--duration', '1.5', '--name', NAME];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const liveBody = (externalAction = 169) => ({
    MarGoal: 2, PrimaryAID: LIVE, Scene: 1, InterfereType: 1, ExternalAction: externalAction, DeepExternalAction: 0, Budget: 12345000, Duration: 5400, Name: NAME,
});
/** The body as text, written out by hand: the order of the page's form object, the numbers as numbers, the plan id as text. */
const LIVE_BODY_TEXT = `{"MarGoal":2,"PrimaryAID":"${LIVE}","Scene":1,"InterfereType":1,"ExternalAction":169,"DeepExternalAction":0,"Budget":12345000,"Duration":5400,"Name":"${NAME}"}`;
const get = (p) => `GET ${p}`;
const post = (p) => `POST ${p}`;
const IDENTITY = get('/ad/api/v1/account/user/info');
/** The reads of the plan's row before the name checks (heat-common.mjs readHeatRow): the account's flags, the live view's search, list-optional. */
const ROW_READS = [get(WHITELIST_PATH), post(LIST_PATH), post(OPTIONAL_PATH)];
const neverOtherTool = (r) => assert.ok(!r.factory.sent.some((s) => OTHER_TOOL_PATHS.test(s.path)), 'neither 一键控量 nor the older panel\'s stop is ever sent');

/** A fake whose detail of `id` says the plan's scene (adlabScene 1: the 乘方 scene), the task map added as the fake adds it. */
function overallScene(state, id) {
    state.readBroken = (asked) => {
        if (asked !== id) return null;
        const out = detailOf(asked, state.plans[asked]);
        if (state.tasks[asked]) out.data.adDetailInfo.assistTaskInfoMap = { 1: state.tasks[asked] };
        out.data.adDetailInfo.autoManageCmd = { adlabScene: 1 };
        return out;
    };
    return state;
}

// ---- the pure parts

test('the live constants are the page\'s own: 调控方式 Raise 1 / Slow 2, 起量探索目标 buy 169 (the default) and popularity 492, RaiseTarget 1 / 2', () => {
    assert.deepEqual(INTERFERE_TYPES, { Raise: 1, Slow: 2 });
    assert.deepEqual(JSON.parse(JSON.stringify(LIVE_TARGETS)), {
        buy: { externalAction: 169, raiseTarget: 1, label: '直播间购买' }, popularity: { externalAction: 492, raiseTarget: 2, label: '直播间人气' },
    });
    assert.equal(DEFAULT_LIVE_TARGET, 'buy');
    assert.ok(Object.isFrozen(LIVE_TARGETS) && Object.isFrozen(LIVE_TARGETS.buy));
});

test('parseLiveTarget: buy or popularity, nothing else (case, spaces, the numbers, the Chinese words are usage errors); not given is null', () => {
    assert.equal(parseLiveTarget(undefined), null);
    assert.equal(parseLiveTarget('buy'), 'buy');
    assert.equal(parseLiveTarget('popularity'), 'popularity');
    for (const bad of ['', 'BUY', ' buy', 'buy ', '169', '492', '人气', 'heat', 'slow', '__proto__', 'constructor', true, 5]) {
        assert.throws(() => parseLiveTarget(bad), (e) => e.exitCode === 2 && /--target must be buy .* or popularity/.test(e.message), JSON.stringify(bad));
    }
});

test('createBody for a 推直播间 plan: the page\'s keys in the page\'s order — InterfereType and ExternalAction + DeepExternalAction between Scene and Budget; a target is required there and refused anywhere else', () => {
    const body = createBody({ planId: LIVE, marGoal: 2, budgetUnits: 12345000, durationSeconds: 5400, name: NAME, externalAction: 169 });
    assert.deepEqual(Object.keys(body), ['MarGoal', 'PrimaryAID', 'Scene', 'InterfereType', 'ExternalAction', 'DeepExternalAction', 'Budget', 'Duration', 'Name']);
    assert.equal(JSON.stringify(body), LIVE_BODY_TEXT);
    assert.equal(createBody({ planId: LIVE, marGoal: 2, budgetUnits: 12345000, durationSeconds: 5400, name: NAME, externalAction: 492 }).ExternalAction, 492);
    for (const k of ['aavid', 'SmartBidType', 'EcpRoi2Goal', 'Bid', 'Mids', 'AggregateCids', 'Audience', 'ItemCeilingWordsMap', 'adId', 'interfereOptType', 'budget', 'duration']) assert.ok(!Object.hasOwn(body, k), k);
    for (const externalAction of [null, undefined, 0, 167, '169', 576]) {
        assert.throws(() => createBody({ planId: LIVE, marGoal: 2, budgetUnits: 1, durationSeconds: 1, name: 'x', externalAction }), /needs externalAction 169 or 492/, String(externalAction));
    }
    assert.throws(() => createBody({ planId: A, marGoal: 1, budgetUnits: 1, durationSeconds: 1, name: 'x', externalAction: 169 }), /推商品 plan's form has no such field/);
    assert.throws(() => createBody({ planId: A, marGoal: 3, budgetUnits: 1, durationSeconds: 1, name: 'x' }), /marGoal 3 is neither 推商品 \(1\) nor 推直播间 \(2\)/);
    assert.deepEqual(Object.keys(createBody({ planId: A, marGoal: 1, budgetUnits: 1, durationSeconds: 1, name: 'x' })), ['MarGoal', 'PrimaryAID', 'Scene', 'Budget', 'Duration', 'Name'], 'the 推商品 body is unchanged');
});

test('taskOf reads a live task\'s externalAction when the entry carries one (a whole number), and has no such key otherwise; interfereEntry the same for ChildAdID (an id as text or a safe whole number)', () => {
    assert.equal(taskOf(taskEntry({ externalAction: 492 }), 'x').externalAction, 492);
    assert.ok(!Object.hasOwn(taskOf(taskEntry(), 'x'), 'externalAction'), 'a 推商品 entry: no key at all');
    assert.ok(!Object.hasOwn(taskOf(taskEntry({ externalAction: null }), 'x'), 'externalAction'));
    for (const bad of ['169', 1.5, true, {}]) assert.throws(() => taskOf(taskEntry({ externalAction: bad }), 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && /"externalAction" is not a whole number/.test(e.message), JSON.stringify(bad));
    const base = { StartTime: '2026-11-25 10:00:00', EndTime: '2026-11-25 11:30:00', Budget: 12345000, RaiseTarget: 2 };
    assert.equal(interfereEntry({ ...base, ChildAdID: CHILD }, 'x').childAdId, CHILD);
    assert.equal(interfereEntry({ ...base, ChildAdID: 3100000000000 }, 'x').childAdId, '3100000000000', 'a safe whole number is read as text');
    for (const none of [undefined, null, '', 0]) assert.ok(!Object.hasOwn(interfereEntry({ ...base, ChildAdID: none }, 'x'), 'childAdId'), `${JSON.stringify(none)} is none (the page passes on a truthy one only)`);
    for (const bad of ['abc', '0123', 2 ** 60, -1, 1.5, true, []]) {
        assert.throws(() => interfereEntry({ ...base, ChildAdID: bad }, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && /"ChildAdID"/.test(e.message), JSON.stringify(bad));
    }
});

test('observeStart with a target: the detail entry\'s externalAction and the list entry\'s RaiseTarget 1 / 2 are compared; an entry that carries neither (0, none, another code) does NOT confirm a live run (notCarried), while no target (推商品) compares nothing more and confirms as before', () => {
    const before = { assist: { raise: null } };
    const args = { budgetUnits: 12345000, durationSeconds: 5400, name: NAME };
    const task = (over = {}) => ({ id: TASK, name: NAME, budgetUnits: '12345000', startTime: '1790000000', endTime: '1790005400', showStatus: null, operation: {}, ...over });
    const after = (t) => ({ assist: { raise: t } });
    const buy = LIVE_TARGETS.buy;
    const ok = observeStart({ before, after: after(task({ externalAction: 169 })), ...args, target: buy });
    assert.deepEqual([ok.value, ok.compared], [`boost:${NAME}`, ['name', 'budget', 'duration', 'target']]);
    assert.equal(ok.task.externalAction, 169);
    const wrong = observeStart({ before, after: after(task({ externalAction: 492 })), ...args, target: buy });
    assert.match(wrong.value, /its 起量探索目标 \(externalAction\) is not the requested one/);
    const uncarried = observeStart({ before, after: after(task()), ...args, target: buy });
    assert.deepEqual([uncarried.compared, uncarried.notCarried, uncarried.problems], [['name', 'budget', 'duration'], ['target'], []], 'an entry without externalAction: the target is named, not assumed');
    assert.notEqual(uncarried.value, `boost:${NAME}`, 'not the requested state: never VERIFIED_SUCCESS');
    assert.equal(uncarried.value, `(a new task ${TASK} is listed with the requested name, budget, duration, but its entry carries no externalAction: its 起量探索目标 was not readable, so the requested 直播间购买 (169) is not confirmed)`);
    const both = observeStart({ before, after: after(task({ budgetUnits: '1' })), ...args, target: buy });
    assert.match(both.value, /^boost:.* \(but its budget is not the requested one\)$/, 'a mismatch is said first');
    const product = observeStart({ before, after: after(task({ externalAction: 492 })), ...args });
    assert.deepEqual([product.value, product.compared, product.notCarried], [`boost:${NAME}`, ['name', 'budget', 'duration'], undefined], 'no target (推商品): not compared, confirmed as before');
    const entry = (over) => ({ startTime: '2026-11-25 10:00:00', endTime: '2026-11-25 11:30:00', budgetUnits: '12345000', raiseTarget: 1, childAdId: CHILD, ...over });
    const list = (e, target) => observeStart({ before, after: after(null), latestBefore: { latest: null }, latestAfter: { latest: e }, ...args, target });
    const viaList = list(entry(), buy);
    assert.deepEqual([viaList.value, viaList.compared, viaList.entry.childAdId], [`boost:${NAME}`, ['budget', 'duration', 'target'], CHILD]);
    assert.match(list(entry({ raiseTarget: 2 }), buy).value, /its RaiseTarget is not the requested 起量探索目标/);
    assert.equal(list(entry({ raiseTarget: 2 }), LIVE_TARGETS.popularity).value, `boost:${NAME}`);
    for (const code of [0, null, 3]) {
        const r = list(entry({ raiseTarget: code }), buy);
        assert.deepEqual([r.compared, r.notCarried], [['budget', 'duration'], ['target']], `RaiseTarget ${code}: the target is not carried`);
        assert.match(r.value, new RegExp(`^\\(a new 起量任务 entry is listed with the requested budget and duration, but it carries no RaiseTarget 1 / 2 \\(${code === null ? 'none' : `RaiseTarget ${code}`}\\): its 起量探索目标 was not readable, so the requested 直播间购买 \\(169\\) is not confirmed\\)$`), String(code));
    }
    const productList = list(entry({ raiseTarget: 2 }));
    assert.deepEqual([productList.value, productList.compared, productList.notCarried], [`boost:${NAME}`, ['budget', 'duration'], undefined], 'no target: the 推商品 comparison, confirmed as before');
});

test('boost-tasks: projectEntry adds childAdId only when the entry has one; raiseTargetLabels gives the page\'s words for 1 and 2 only (its two maps disagree on 0)', () => {
    const e = (over) => ({ startTime: 's', endTime: 'e', budgetUnits: '100000', raiseTarget: null, ...over });
    assert.ok(!Object.hasOwn(projectEntry(e()), 'childAdId'));
    assert.equal(projectEntry(e({ childAdId: CHILD })).childAdId, CHILD);
    assert.deepEqual(RAISE_TARGET_LABELS, { 1: '购买 (直播间购买)', 2: '人气 (直播间人气)' });
    assert.equal(raiseTargetLabels([e(), e({ raiseTarget: 0 }), e({ raiseTarget: 9 })]), null);
    assert.deepEqual(raiseTargetLabels([e({ raiseTarget: 2 }), e({ raiseTarget: 1 }), e({ raiseTarget: 2 })]), { 1: '购买 (直播间购买)', 2: '人气 (直播间人气)' });
    assert.deepEqual(raiseTargetLabels([e({ raiseTarget: 2 })]), { 2: '人气 (直播间人气)' });
});

// ---- the help

test('the help says what is and is not covered for a 推直播间 plan, keeping the four availability levels (verified OFFLINE, never run, evidence grade B)', () => {
    const start = boostStart.help;
    assert.match(start, /--target <t>\s+推直播间 plans only — the 起量探索目标: buy \(直播间购买, ExternalAction 169; the default, as in the page\) \| popularity \(直播间人气, 492\)/);
    assert.match(start, /推直播间: \{ MarGoal: 2, PrimaryAID, Scene: 1, InterfereType: 1, ExternalAction: 169 \| 492, DeepExternalAction: 0, Budget, Duration, Name \}/);
    assert.match(start, /NOT OFFERED: 一键控量, the slow mode of a live plan's 一键调速 \(another request, set_roi2_budget_slow/);
    assert.match(start, /a 推直播间 plan of the 乘方 scene is read from the 乘方 table and its create body is INFERRED/);
    for (const help of [start, boostStop.help]) {
        assert.match(help, /verified OFFLINE against a fake platform/);
        assert.match(help, /NOT authorized for real execution and never run against the real platform/);
        assert.match(help, /Evidence grade B/);
        assert.match(help, /only its RAISE mode \(一键起量, with its 起量探索目标\) is covered \(page code as served 2026-11-25; never run either/);
        assert.match(help, /Not covered: 一键控量, the SLOW mode of a live plan's 一键调速/);
        assert.match(help, /older 一键调速 panel \(interfereToolInfo Raising \/ Slowing: stopped by set-roi2-raise \/ set_roi2_budget_slow on the plan id — end it in the\npage\)/);
        assert.match(help, /a live plan of the 乘方 scene \(adlabScene 1\)/);
    }
    assert.doesNotMatch(BOOST_AVAILABILITY_HELP, /Not covered: the same tool on a 推直播间 plan/, 'the old "not covered" line is gone');
    assert.match(boostStop.help, /NOT covered, and never sent: a live row that the plan table shows in its older 一键调速 panel/);
    assert.match(boostStop.help, /end it in the page/);
    assert.match(boostTasks.help, /live_roi2_onekeyspeed/);
    assert.match(boostTasks.help, /childAdId when the platform sends a ChildAdID/);
    assert.match(boostTasks.help, /1 购买 \(直播间购买\), 2 人气 \(直播间人气\)/);
    assert.match(boostTasks.help, /A 一键控量 task of a live plan is not in this list/);
    assert.ok(!Object.keys(boostStart.options).some((k) => /mode|interfere|slow/i.test(k)), 'no option asks for the slow mode');
});

// ---- boost-start

test('--target is checked before anything is made or sent: a value other than buy / popularity is a usage error', async () => {
    for (const value of ['', 'BUY', '169', 'slow', '人气']) {
        const r = await startGo([...ARGS, '--target', value], freshBoost(), { expectMade: 0 });
        assert.equal(r.code, 2, value);
        assert.match(r.err, /--target must be buy .* or popularity/, value);
        assert.deepEqual(r.seen, [], `nothing was asked: ${value}`);
    }
});

test('a preview on a 推直播间 plan reads the plan, its ROW as the plan table builds it (flags, the live view\'s search, list-optional with module 29) and the two name checks — not the 推商品 lists — and prints the live body with the default target, buy (169)', async () => {
    const state = freshBoost();
    const r = await startGo(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [get(DETAIL_PATH), ...ROW_READS, post(EXISTS_PATH), get(TEXT_PATH)], 'the exact reads, in order');
    assert.equal(state.rowReads.length, 0, 'no 推商品 list (mar_goal 1) is read for a live plan');
    const [search] = sentTo(r, LIST_PATH).map((x) => JSON.parse(x.body));
    assert.deepEqual([search.mar_goal, search.smartBidType, search.search_keyword, search.needRequestOptional], [2, 0, LIVE, true], 'the 控成本 live view, searched by the plan id');
    const [optional] = sentTo(r, OPTIONAL_PATH).map((x) => JSON.parse(x.body));
    assert.deepEqual(optional.ListAdsModules, liveOptionalModules(0, new Map(Object.entries(LIVE_FLAGS))), 'the table\'s own modules for a 控成本 view');
    assert.ok(optional.ListAdsModules.includes(29), 'AssistTaskROI2Raise is asked: the 一键调速 entry comes with it');
    assert.equal(writesOf(r).length, 0);
    const res = r.json();
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.deepEqual(res.request, { method: 'POST', path: CREATE_PATH, query: { aavid: '<digits>', gfversion: '1.0.0.1' }, body: liveBody(169) });
    assert.deepEqual(res.requestedValues.target, { name: 'buy', externalAction: 169, label: '直播间购买', given: false });
    assert.deepEqual([res.plan.marGoal, res.plan.kind, res.plan.dailyBudgetYuan], [2, 'live', '500']);
    assert.deepEqual(res.checks.createFlag, {
        source: 'the plan table row (list-required → list-optional)', view: '控成本投放', raiseModuleAsked: true, interfereToolStatusForShow: 1,
        state: 'entry', showStatus: 1, reason: null, create: { visible: true, editable: true, reason: null },
    });
    assert.deepEqual(res.checks.planBudget, { detailYuan: '500', rowYuan: '500' });
    assert.match(item(r, LIVE).detail, /will create a 一键调速 task in its raise mode \(一键起量\) on 推直播间 plan \d+: extra budget 123\.45 yuan, 1\.5 hour\(s\), 起量探索目标 直播间购买 \(ExternalAction 169, the page's default\)/);
    assert.ok(res.notes.includes(LIVE_CREATE_NOTE), 'the evidence of the live form and the unknown of its read-back are said');
    assert.equal(res.warnings, undefined);
    neverOtherTool(r);
    noSecrets(r);
});

test('the gates of the page\'s 一键调速 cell, read from the row, BLOCK a live plan before anything is sent (preview and run alike, nothing written): no row, an older-panel task running, no entry "1" (a 放量 plan), CanNot, create not offered, a budget above the row\'s', async () => {
    const withRow = (over, extra = {}) => freshBoost('ok', { liveRows: { [LIVE]: liveRow(over) }, ...extra });
    const cases = [
        ['the row is not found', ARGS, freshBoost('ok', { liveHidden: [LIVE] }), /not found by the plan table's own search in its live view \(控成本投放\)/, [get(DETAIL_PATH), get(WHITELIST_PATH), post(LIST_PATH)]],
        ['list-optional answers no row', ARGS, freshBoost('ok', { liveRows: {} }), /drawn only from the row list-optional answers, and it did not: list-optional answered no row for this plan/, null],
        ['Raising', ARGS, withRow({ interfereToolInfo: { interfereToolStatusForShow: 3 } }), /interfereToolStatusForShow 3 \(Raising\): a task of the older 一键调速 panel is running.*end that task in the page first/s, null],
        ['Slowing', ARGS, withRow({ interfereToolInfo: { interfereToolStatusForShow: 9 } }), /interfereToolStatusForShow 9 \(Slowing\)/, null],
        ['no entry "1" (a 放量 plan: module 29 is not asked)', ['--id', LIVE_NOBID, ...ARGS.slice(2)], freshBoost(), /carries no 一键调速 entry \(assistTaskInfoMap\["1"\]\), so the plan table's 一键调速 cell offers no 「创建」.*AssistTaskROI2Raise module \(29\) for a 控成本 view only.*a 放量 plan's row carries no such entry/s, null],
        ['no map at all', ARGS, withRow({ assistTaskInfoMap: undefined }), /carries no 一键调速 entry \(assistTaskInfoMap\["1"\]: the row has no assistTaskInfoMap at all\)/, null],
        ['CanNot with the platform\'s reason', ARGS, withRow({ assistTaskInfoMap: { 1: raiseEntry({ showStatus: 2, reason: '计划未投放' }) } }), /no 一键调速 task can be created on this plan now \(showStatus 2, CanNot\): 计划未投放/, null],
        ['CanNot without a reason', ARGS, withRow({ assistTaskInfoMap: { 1: raiseEntry({ showStatus: 2, reason: '' }) } }), /\(showStatus 2, CanNot\): 仅在投放中状态下支持开启一键调速\); nothing would be sent/, null],
        ['create not editable', ARGS, withRow({ assistTaskInfoMap: { 1: raiseEntry({ operation: { create: { visible: true, editable: false, reason: '已有调控任务' } } }) } }), /「创建」 of 一键调速 is not offered for this plan \(operation\.create: visible true, editable false; the platform's reason: 已有调控任务\)/, null],
        ['create not stated', ARGS, withRow({ assistTaskInfoMap: { 1: raiseEntry({ operation: {} }) } }), /operation\.create: not stated/, null],
        ['above the row\'s budget', ARGS, withRow({ budget: '12000000' }), /调控总预算 123\.45 yuan is above the plan's own budget 120 yuan as its plan table row carries it/, null],
        ['no budget anywhere', ARGS, withRow({ budget: undefined }, { plans: { [LIVE]: plan({ name: '测试直播计划', marGoal: 2, smartBidType: 0, budget: null, view: 1 }) } }), /neither the plan's detail nor its row carries the plan's budget/, null],
    ];
    for (const [label, argv, state, pattern, reads] of cases) {
        const id = argv[1];
        const preview = await startGo(argv, state);
        assert.equal(preview.code, 0, `${label}: ${preview.err}`);
        assert.equal(item(preview, id).blocked, true, label);
        assert.match(item(preview, id).detail, pattern, label);
        assert.equal(preview.json().request, undefined, `${label}: no request to show`);
        assert.deepEqual(preview.seen, reads ?? [get(DETAIL_PATH), ...ROW_READS], `${label}: the plan and its row only — no name check for a plan that is refused anyway`);
        const run = await startGo([...argv, '--execute'], state);
        assert.equal(run.code, 1, label);
        assert.equal(item(run, id).outcome, 'FAILED', label);
        assert.equal(item(run, id).notSent, true, label);
        assert.equal(run.json().platformWrites, 0, label);
        assert.equal(writesOf(run).length, 0, `${label}: nothing written`);
        assert.equal(sentTo(run, LATEST_PATH).length, 0, `${label}: not even the baseline of the read-back`);
        neverOtherTool(run);
    }
    // the 放量 view asks no module 29: that is why its row has no entry "1"
    const nobid = await startGo(['--id', LIVE_NOBID, ...ARGS.slice(2)], freshBoost());
    const [optional] = sentTo(nobid, OPTIONAL_PATH).map((x) => JSON.parse(x.body));
    assert.ok(!optional.ListAdsModules.includes(29));
    assert.equal(JSON.parse(sentTo(nobid, LIST_PATH)[0].body).smartBidType, 7);
    assert.deepEqual([nobid.json().checks.createFlag.view, nobid.json().checks.createFlag.raiseModuleAsked, nobid.json().checks.createFlag.state], ['放量投放', false, 'no-entry']);
    // an answer of another shape is SCHEMA_MISMATCH, never a pass
    const odd = await startGo([...ARGS, '--execute'], freshBoost('ok', { liveRows: { [LIVE]: liveRow({ interfereToolInfo: { interfereToolStatusForShow: '3' } }) } }));
    assert.equal(odd.code, 1);
    assert.match(odd.err, /SCHEMA_MISMATCH.*interfereToolStatusForShow" is not a whole number/s);
    assert.equal(sentTo(odd, CREATE_PATH).length, 0);
});

test('REQUEST FIDELITY on a 推直播间 plan: identity, the plan, the name checks, the 一键调速 list baseline, ONE create whose body is LITERALLY the page\'s (key order included), the read-back from 一键调速 list — VERIFIED_SUCCESS', async () => {
    const state = freshBoost();
    const r = await startGo([...ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, get(DETAIL_PATH), ...ROW_READS, post(EXISTS_PATH), get(TEXT_PATH), post(LIST_PATH), post(CREATE_PATH), post(LIST_PATH)]);
    assert.equal(sentTo(r, LATEST_PATH).length, 0, 'a live plan reads 一键调速 list (same as boost-stop), not the old 起量任务 list');
    const [create] = writesOf(r);
    assert.equal(create.method, 'POST');
    assert.equal(create.path, '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task');
    assert.deepEqual(create.query, { aavid: AAVID, gfversion: '1.0.0.1' }, 'the account is in the query only');
    assert.equal(create.body, LIVE_BODY_TEXT, 'the body, byte for byte: the keys of the page\'s form object in its order');
    assert.deepEqual(Object.keys(JSON.parse(create.body)), ['MarGoal', 'PrimaryAID', 'Scene', 'InterfereType', 'ExternalAction', 'DeepExternalAction', 'Budget', 'Duration', 'Name']);
    assert.ok(!create.body.includes(AAVID) && !create.body.includes('aavid'));
    assertSignedPost(create);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.equal(res.readBack.source, 'live-raise-list');
    assert.deepEqual(res.readBack.compared, ['name', 'budget', 'duration', 'target'], 'the 起量探索目标 is compared where the entry carries it');
    assert.equal(res.readBack.task.externalAction, 169);
    assert.equal(res.taskId, res.readBack.task.id);
    assert.match(res.evidence.basis, /一键调速 「新建调控任务」 modal of a 推直播间 plan, raise mode.*as served 2026-11-25.*index~160\.c061ef5c\.js/);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.match(res.undo, new RegExp(`^qianchuan boost-stop --id ${LIVE} --from 2000000000000000\\d{3} `));
    assert.deepEqual(res.restore, []);
    assert.equal(sentTo(r, CREATE_PATH).length, 1, 'sent once');
    neverOtherTool(r);
    noSecrets(r);
});

test('--target popularity sends ExternalAction 492 (and nothing else changes); the read-back from 一键调速 list compares it (with data.id or fallback by name when data.id is absent)', async () => {
    const r = await startGo([...ARGS, '--target', 'popularity', '--execute'], freshBoost());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(writesOf(r)[0].body), liveBody(492));
    assert.equal(writesOf(r)[0].body, LIVE_BODY_TEXT.replace('"ExternalAction":169', '"ExternalAction":492'));
    assert.deepEqual(r.json().requestedValues.target, { name: 'popularity', externalAction: 492, label: '直播间人气', given: true });
    assert.equal(item(r, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().readBack.source, 'live-raise-list');
    assert.equal(r.json().readBack.task.externalAction, 492);
    const preview = await startGo([...ARGS, '--target', 'popularity'], freshBoost());
    assert.match(item(preview, LIVE).detail, /起量探索目标 直播间人气 \(ExternalAction 492\), named as given$/, 'a given target is not called the page\'s default');
    // Answer carries no data.id: falls back to matching the new row by name against liveBefore
    const noId = await startGo([...ARGS, '--target', 'popularity', '--execute'], freshBoost('ok', { liveCreateNoId: true, detail: 'nomap' }));
    assert.equal(item(noId, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.equal(noId.json().readBack.source, 'live-raise-list');
    assert.deepEqual(noId.json().readBack.compared, ['name', 'budget', 'duration', 'target']);
    // --target buy given explicitly is the default's body
    const buy = await startGo([...ARGS, '--target', 'buy'], freshBoost());
    assert.deepEqual(buy.json().request.body, liveBody(169));
    assert.equal(buy.json().requestedValues.target.given, true);
});

test('--target on a 推商品 plan BLOCKS it (the plan\'s kind is known only after its detail is read): nothing else is asked, nothing sent, FAILED notSent — and without --target the 推商品 create is the one it always was', async () => {
    for (const value of ['buy', 'popularity']) {
        const preview = await startGo([...PRODUCT, '--target', value], freshBoost());
        assert.equal(preview.code, 0, preview.err);
        assert.equal(item(preview).blocked, true);
        assert.match(item(preview).detail, new RegExp(`--target ${value} was given, but the plan is a 推商品 plan: the 起量探索目标 is a field of the 推直播间 form only`));
        assert.equal(preview.json().request, undefined);
        const r = await startGo([...PRODUCT, '--target', value, '--execute'], freshBoost());
        assert.equal(r.code, 1);
        assert.equal(item(r).outcome, 'FAILED');
        assert.equal(item(r).notSent, true);
        assert.deepEqual(r.seen, [get(DETAIL_PATH)], 'the plan\'s detail only');
        assert.equal(r.json().platformWrites, 0);
        assert.deepEqual(r.json().requestedValues.target, { name: value, given: true, usable: false });
    }
    const plain = await startGo([...PRODUCT, '--execute'], freshBoost());
    assert.equal(plain.code, 0, plain.err);
    assert.equal(writesOf(plain)[0].body, JSON.stringify({ MarGoal: 1, PrimaryAID: A, Scene: 1, Budget: 12345000, Duration: 5400, Name: NAME }));
    assert.equal(plain.json().requestedValues.target, undefined, 'a 推商品 run says nothing of a target');
    assert.ok(!(plain.json().notes ?? []).includes(LIVE_CREATE_NOTE));
});

test('the live form\'s validators are the 推商品 ones: a budget above the plan\'s own daily budget is BLOCKED; 100 yuan and 0.5 / 24 hours pass with exact units; a name that exists or words flagged are BLOCKED', async () => {
    for (const [budget, duration, units, seconds] of [['100', '0.5', 10000000, 1800], ['500', '24', 50000000, 86400], ['499.99', '12.5', 49999000, 45000]]) {
        const r = await startGo(['--id', LIVE, '--budget', budget, '--duration', duration, '--name', NAME], freshBoost());
        assert.equal(r.code, 0, r.err);
        assert.deepEqual([r.json().request.body.Budget, r.json().request.body.Duration], [units, seconds], `${budget} yuan, ${duration} h`);
    }
    const over = await startGo(['--id', LIVE, '--budget', '500.01', '--duration', '1', '--name', NAME], freshBoost());
    assert.equal(item(over, LIVE).blocked, true);
    assert.match(item(over, LIVE).detail, /调控预算 500\.01 yuan is above the plan's own daily budget 500 yuan.*不得超出全域投放预算/s);
    for (const [label, over2, pattern] of [['taken', { taken: new Set([NAME]) }, /the name already exists.*任务名称重复，请修改/s], ['flagged', { flagged: ['词甲'] }, /flags 1 word\(s\) of the name/]]) {
        const run = await startGo([...ARGS, '--execute'], freshBoost('ok', over2));
        assert.equal(run.code, 1, label);
        assert.equal(item(run, LIVE).outcome, 'FAILED', label);
        assert.match(item(run, LIVE).detail, pattern, label);
        assert.equal(sentTo(run, CREATE_PATH).length, 0, label);
    }
});

test('a live plan\'s budget cap is the detail\'s and the row\'s: a detail without a budget is capped by the row (no warning), a row without one by the detail; a live plan that is off is warned of in the live words (一键调速); the 推商品 path is unchanged', async () => {
    const noDetail = freshBoost('ok', { plans: { [LIVE]: plan({ name: '测试直播计划', marGoal: 2, smartBidType: 0, budget: null, view: 1 }) } });
    const r = await startGo([...ARGS, '--execute'], noDetail);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().warnings, undefined);
    assert.deepEqual(r.json().checks.planBudget, { detailYuan: null, rowYuan: '500' });
    assert.equal(sentTo(r, CREATE_PATH).length, 1);
    const noRow = await startGo(ARGS, freshBoost('ok', { liveRows: { [LIVE]: liveRow({ budget: undefined }) } }));
    assert.equal(item(noRow, LIVE).blocked, false);
    assert.deepEqual(noRow.json().checks.planBudget, { detailYuan: '500', rowYuan: null });
    const productNoBudget = await startGo(PRODUCT, freshBoost('ok', { plans: { [A]: plan({ smartBidType: 0, budget: null, view: 1 }) } }));
    assert.equal(productNoBudget.json().warnings, undefined, 'the 推商品 path is unchanged');
    assert.equal(productNoBudget.json().checks.planBudget, undefined);
    assert.equal(productNoBudget.state.whitelistReads, 0, 'a 推商品 plan reads no whitelist and no live row');
    assert.equal(productNoBudget.state.optionalBodies.length, 0);
    const off = await startGo(ARGS, freshBoost('ok', { plans: { [LIVE]: plan({ ...OFF, name: '测试直播计划', marGoal: 2, smartBidType: 0, budget: '50000000', view: 1 }) } }));
    assert.equal(item(off, LIVE).blocked, false);
    assert.match(off.json().warnings.join(' '), /仅在投放中状态下支持开启一键调速/);
});

test('a 推直播间 plan of the 乘方 scene (adlabScene 1): its row is read from the 乘方 table (list-summary → list-required → list-optional with SessionId, no _origin_ajax_), the create body is the 全域 one, marked INFERRED, and the read-back reads the 乘方 一键调速 dataset', async () => {
    const state = overallScene(freshBoost(), LIVE);
    state.overallLive = [LIVE];
    const preview = await startGo(ARGS, state);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview, LIVE).blocked, false, item(preview, LIVE).detail);
    assert.ok(preview.json().warnings.some((w) => /INFERRED for a 乘方推直播间 plan/.test(w)));
    assert.equal(state.liveSearches.length, 0, 'the 全域 live search is not asked for a 乘方 plan');
    assert.equal(state.overallLists[0].Params.AdFilter.AdlabScene, 1);
    const opt = state.optionalBodies.at(-1);
    assert.deepEqual(Object.keys(opt), ['SessionId', 'SessionID', 'ListAdsModules']);
    assert.ok(opt.ListAdsModules.includes(29));
    const run = await startGo([...ARGS, '--execute'], (() => { const st = overallScene(freshBoost('ok', { detail: 'nomap' }), LIVE); st.overallLive = [LIVE]; return st; })());
    assert.equal(sentTo(run, CREATE_PATH).length, 1);
    assert.deepEqual(Object.keys(JSON.parse(sentTo(run, CREATE_PATH)[0].body)), ['MarGoal', 'PrimaryAID', 'Scene', 'InterfereType', 'ExternalAction', 'DeepExternalAction', 'Budget', 'Duration', 'Name']);
});

test('a live read-back from 一键调速 list is a success only when the target was read back and equals the request; lagging list waits patiently; missing or mismatched target/budget/duration is ACCEPTED_UNVERIFIED', async () => {
    const equal = await startGo([...ARGS, '--execute'], freshBoost('ok', { detail: 'nomap' }));
    assert.deepEqual([item(equal, LIVE).outcome, equal.json().readBack.source, equal.json().readBack.compared, equal.json().readBack.notCarried], ['VERIFIED_SUCCESS', 'live-raise-list', ['name', 'budget', 'duration', 'target'], undefined]);
    // Patient wait when list lags for 2 reads after create
    const lagged = await startGo([...ARGS, '--execute'], freshBoost('ok', { detail: 'nomap', lagReads: 2 }));
    assert.equal(item(lagged, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lagged.waits, [2500, 4000]);
    assert.equal(lagged.json().readBack.reads, 3);
    assert.equal(sentTo(lagged, CREATE_PATH).length, 1, 'never retried');
    // Even if baseline read before create failed, data.id from create answer still verifies accurately
    const noBaseline = await startGo([...ARGS, '--execute'], freshBoost('ok', { detail: 'nomap', liveRaiseBroken: (_body, n) => (n === 1 ? { status_code: 40002, message: '服务繁忙' } : undefined) }));
    assert.equal(item(noBaseline, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.match(noBaseline.json().liveListBefore.unavailable, /40002/);
    // Wrong externalAction / budget / duration → ACCEPTED_UNVERIFIED
    const wrongAction = await startGo([...ARGS, '--execute'], freshBoost('ok', { liveTamper: (e) => ({ ...e, externalAction: 492 }) }));
    assert.equal(item(wrongAction, LIVE).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(wrongAction, LIVE).detail, /its 起量探索目标 \(externalAction\) is not the requested one/);
    assert.equal(wrongAction.code, 1);
    const wrongBudget = await startGo([...ARGS, '--execute'], freshBoost('ok', { liveTamper: (e) => ({ ...e, budget: '10000000' }) }));
    assert.equal(item(wrongBudget, LIVE).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(wrongBudget, LIVE).detail, /its budget is not the requested one/);
    // Missing externalAction → notCarried: ['target'], never VERIFIED_SUCCESS
    const silent = await startGo([...ARGS, '--execute'], freshBoost('ok', { liveEcho: false }));
    assert.equal(item(silent, LIVE).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(silent.code, 1);
    assert.match(item(silent, LIVE).detail, /a new task \d+ is listed with the requested name, budget, duration, but its entry carries no externalAction: its 起量探索目标 was not readable, so the requested 直播间购买 \(169\) is not confirmed/);
    assert.deepEqual([silent.json().readBack.compared, silent.json().readBack.notCarried, silent.json().readBack.problems], [['name', 'budget', 'duration'], ['target'], []]);
    assert.match(silent.json().next, /Do NOT run this command again first: a second run creates a second task/);
    assert.match(silent.json().undo, /^qianchuan boost-stop --id \d+ --from \d+ /, 'the task exists: its way back is named');
    // the 推商品 create, which has no target, is confirmed as before by both reads
    for (const over of [{}, { detail: 'nomap' }]) {
        const product = await startGo([...PRODUCT, '--execute'], freshBoost('ok', over));
        assert.equal(item(product).outcome, 'VERIFIED_SUCCESS', JSON.stringify(over));
        assert.equal(product.json().readBack.notCarried, undefined);
    }
    // Task never appears in the 一键调速 list → ACCEPTED_UNVERIFIED after 4 reads
    const unseen = await startGo([...ARGS, '--execute'], freshBoost('ok', { detail: 'nomap', liveRaiseSkip: true }));
    assert.equal(item(unseen, LIVE).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(unseen.waits, [2500, 4000, 6000]);
    assert.match(unseen.json().next, /Do NOT run this command again first: a second run creates a second task/);
    // Pure observeLiveStart edge: no createdId and unavailable baseline
    const blind = observeLiveStart({ liveBefore: { unavailable: 'busy' }, liveAfter: { tasks: [] }, createdId: null, budgetUnits: 12345000, durationSeconds: 5400, name: NAME, target: LIVE_TARGETS.buy });
    assert.equal(blind.baseline, 'unavailable');
    for (const r of [equal, lagged, noBaseline, wrongAction, wrongBudget, silent, unseen]) neverOtherTool(r);
});

test('a live create the platform refuses, loses or walls behaves as every create: FAILED with its words (no wait), OBSERVED_DESIRED_STATE, 76 — sent once each', async () => {
    const refused = await startGo([...ARGS, '--execute'], freshBoost('refuse'));
    assert.equal(item(refused, LIVE).outcome, 'FAILED');
    assert.match(item(refused, LIVE).detail, /status_code 40001/);
    assert.deepEqual(refused.waits, [], 'a refused create is not waited for');
    const lost = await startGo([...ARGS, '--execute'], freshBoost('lost'));
    assert.equal(item(lost, LIVE).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(lost.json().readBack.source, 'live-raise-list');
    const wall = await startGo([...ARGS, '--execute'], freshBoost('wall'));
    assert.equal(wall.code, 76);
    for (const r of [refused, lost, wall]) assert.equal(sentTo(r, CREATE_PATH).length, 1);
});

// ---- boost-stop

test('boost-stop on a 推直播间 plan whose detail lists the task: the cell\'s 结束调控 body on the TASK id (optType 6), VERIFIED_SUCCESS, the live note — and the older panel\'s stop is never sent', async () => {
    const state = freshBoost('ok', { tasks: { [LIVE]: taskEntry({ externalAction: 169 }) } });
    const r = await stopGo(['--id', LIVE, '--from', TASK, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    const [op] = writesOf(r);
    assert.equal(op.path, OP_PATH);
    assert.equal(op.body, JSON.stringify({ objects: [{ objectID: TASK, type: 1 }], optType: 6 }), 'the task\'s id, not the plan\'s');
    assert.ok(!op.body.includes(LIVE), 'the plan id is not the object');
    assert.equal(item(r, LIVE).outcome, 'VERIFIED_SUCCESS');
    assert.ok(r.json().notes.includes(LIVE_STOP_NOTE));
    assert.equal(r.json().plan.kind, 'live');
    neverOtherTool(r);
});

test('boost-stop on a 推直播间 plan whose detail lists NO task reads the 一键调速 list (where the task was seen 2026-12-02): the one running row is ended with the captured body and read back FINISHED on 「已终止」', async () => {
    const state = freshBoost('ok', { liveRaise: { [LIVE]: [raiseRow(), endedRaiseRow({ id: '2000000000000000090', name: '更早的' })] } });
    const preview = await stopGo(['--id', LIVE], state);
    assert.equal(preview.code, 0, preview.err);
    assert.deepEqual([item(preview, LIVE).outcome, item(preview, LIVE).currentValue], ['PREVIEW', TASK]);
    assert.match(item(preview, LIVE).detail, /will end the plan's 一键起量 task \d+ 「测试起量任务」, read from the 一键调速 list \(结束调控\)/);
    assert.deepEqual(preview.json().request.body, { objects: [{ objectID: TASK, type: 1 }], optType: 6 });
    assert.equal(writesOf(preview).length, 0);
    // the list request is the captured one, key for key
    assert.deepEqual(state.raiseLists[0], {
        _origin_ajax_: 1, UseNewChain: true,
        Params: {
            SophonxDataSetKey: 'live_roi2_onekeyspeed',
            AdFilter: { MarGoal: 2, DataTimeRange: state.raiseLists[0].Params.AdFilter.DataTimeRange, AssistTaskFilter: { PrimaryAID: LIVE, AssistTaskScene: 1 } },
            OrderBy: { Type: 2, Field: 'create_time' }, PageParams: { Page: 1, PageSize: 10 }, Metrics: [...LIVE_RAISE_METRICS], ListAdsModules: [10, 31],
        },
        aavid: AAVID,
    });
    assert.match(state.raiseLists[0].Params.AdFilter.DataTimeRange.StartTime, /^\d{4}-\d{2}-\d{2} 00:00:00$/);
    const r = await stopGo(['--id', LIVE, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const [write] = writesOf(r);
    assert.equal(write.body, `{"objects":[{"objectID":"${TASK}","type":1}],"optType":6}`);
    assertSignedPost(write);
    assert.deepEqual([item(r, LIVE).outcome, item(r, LIVE).observedValue], ['VERIFIED_SUCCESS', 'finished']);
    const res = r.json();
    assert.deepEqual([res.evidence.grade, res.evidence.seenOnTheWire], ['A', true]);
    assert.deepEqual(res.liveList.running, [TASK]);
    assert.deepEqual([res.readBack.task.deliveryType, res.readBack.task.deliveryName], [51, '已终止']);
    assert.ok(res.notes.includes(LIVE_STOP_NOTE));
    assert.equal(sentTo(r, LATEST_PATH).length, 0, 'the 起量任务 history list is not what a live plan is judged on');
    neverOtherTool(r);
    noSecrets(r);
});

test('boost-stop on a live plan, the list decides: none running is NO_CHANGE_NEEDED; two running is BLOCKED; --from another id is STATE_CONFLICT; a row that stays or disappears is never called finished; a list that cannot be read stops the run', async () => {
    for (const liveRaise of [{}, { [LIVE]: [endedRaiseRow()] }]) {
        const r = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveRaise }));
        assert.equal(r.code, 0, r.err);
        assert.equal(item(r, LIVE).outcome, 'NO_CHANGE_NEEDED');
        assert.equal(writesOf(r).length, 0);
        assert.match(r.json().notes.join(' '), /A 一键控量 task is in neither read, so "no task" is said of 一键起量 only/);
    }
    const two = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [raiseRow(), raiseRow({ id: '2000000000000000091' })] } }));
    assert.equal(item(two, LIVE).blocked, true);
    assert.match(item(two, LIVE).detail, /shows 2 tasks that are not ended/);
    assert.equal(writesOf(two).length, 0);
    const other = await stopGo(['--id', LIVE, '--from', '2000000000000000077', '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [raiseRow()] } }));
    assert.equal(item(other, LIVE).outcome, 'STATE_CONFLICT');
    assert.equal(writesOf(other).length, 0);
    const right = await stopGo(['--id', LIVE, '--from', TASK, '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [raiseRow()] } }));
    assert.equal(item(right, LIVE).outcome, 'VERIFIED_SUCCESS');
    const stays = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveFinish: 'stay', liveRaise: { [LIVE]: [raiseRow()] } }));
    assert.equal(item(stays, LIVE).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(stays, LIVE).observedValue, /still listed as not ended \(adDeliveryType 0 调控中\)/);
    assert.equal(sentTo(stays, OP_PATH).length, 1, 'never sent again');
    const gone = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveFinish: 'gone', liveRaise: { [LIVE]: [raiseRow()] } }));
    assert.equal(item(gone, LIVE).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(gone, LIVE).observedValue, /not in the 一键调速 list any more/);
    const broken = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveRaiseBroken: () => ({ status_code: 40002, message: '数据服务繁忙' }) }));
    assert.notEqual(broken.code, 0);
    assert.equal(writesOf(broken).length, 0);
    const plansItself = await stopGo(['--id', LIVE, '--execute'], freshBoost('ok', { liveRaise: { [LIVE]: [raiseRow({ id: LIVE })] } }));
    assert.notEqual(plansItself.code, 0);
    assert.match(plansItself.err, /did not apply AssistTaskFilter/);
    assert.equal(writesOf(plansItself).length, 0);
    // a 推商品 plan gets no live note and never asks the 一键调速 list
    const productState = freshBoost();
    const product = await stopGo(['--id', A], productState);
    assert.ok(!(product.json().notes ?? []).includes(LIVE_STOP_NOTE));
    assert.equal(productState.raiseLists.length, 0);
});

// ---- boost-tasks

test('boost-tasks on a 推直播间 plan: reads ad-detail-plus then 调控 → 一键调速 list-required (live_roi2_onekeyspeed, AssistTaskScene 1), never get-ad-lab-interfere-list; product plan still reads get-ad-lab-interfere-list and checks ChildAdID', async () => {
    const day = '2026-12-07';
    const liveState = freshBoost('ok', {
        liveRaise: { [LIVE]: [raiseRow({ id: TASK, externalAction: 492, externalActionName: '直播间人气' }), endedRaiseRow({ id: '2000000000000000102', externalAction: 169 })] },
    });
    const r = await tasksGo(['--id', LIVE, '--date', day], liveState);
    assert.equal(r.code, 0, r.err);
    assert.equal(sentTo(r, LATEST_PATH).length, 0, 'live plan never asks legacy get-ad-lab-interfere-list');
    assert.equal(sentTo(r, LIST_PATH).length, 1);
    assert.deepEqual(JSON.parse(sentTo(r, LIST_PATH)[0].body), {
        _origin_ajax_: 1, UseNewChain: true,
        Params: {
            SophonxDataSetKey: 'live_roi2_onekeyspeed',
            AdFilter: { MarGoal: 2, DataTimeRange: { StartTime: `${day} 00:00:00`, EndTime: `${day} 23:59:59` }, AssistTaskFilter: { PrimaryAID: LIVE, AssistTaskScene: 1 } },
            OrderBy: { Type: 2, Field: 'create_time' }, PageParams: { Page: 1, PageSize: 10 }, Metrics: [...LIVE_RAISE_METRICS], ListAdsModules: [10, 31],
        },
        aavid: AAVID,
    });
    const res = r.json();
    assert.equal(res.source, 'live-raise-list');
    assert.equal(res.returned, 2);
    assert.deepEqual(res.rows[0].target, { name: 'popularity', label: '直播间人气' });
    assert.deepEqual(res.rows[1].target, { name: 'buy', label: '直播间购买' });
    assert.equal(res.rows[0].status.running, true);
    assert.equal(res.rows[1].status.ended, true);
    assert.equal(res.rowShape, undefined);

    // Product plan path still reads get-ad-lab-interfere-list, supports childAdId / raiseTargetLabels, and validates ChildAdID
    const prodDay = '2026-11-20';
    const entries = [
        historyEntry({ StartTime: `${prodDay} 10:00:00`, EndTime: `${prodDay} 11:30:00`, Budget: 12345000, RaiseTarget: 2, ChildAdID: CHILD }),
        historyEntry({ StartTime: `${prodDay} 08:00:00`, EndTime: `${prodDay} 08:30:00`, Budget: 10000000, RaiseTarget: 1, ChildAdID: 3100000000000202 }),
        historyEntry({ StartTime: `${prodDay} 07:00:00`, EndTime: `${prodDay} 07:30:00`, Budget: 10000000, RaiseTarget: 0 }),
    ];
    const prod = await tasksGo(['--id', A], freshBoost('ok', { history: { [A]: entries } }));
    assert.equal(prod.code, 0, prod.err);
    assert.equal(sentTo(prod, LIST_PATH).length, 0);
    assert.deepEqual(sentTo(prod, LATEST_PATH).map((s) => JSON.parse(s.body)), [
        { AdID: A, InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 1, PageSize: 1 } },
        { AdID: A, InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 1, PageSize: 100 }, StartTimeRange: { StartTime: `${prodDay} 00:00:00`, EndTime: `${prodDay} 23:59:59` } },
    ]);
    const prodRes = prod.json();
    assert.deepEqual(prodRes.rows[0], { startTime: `${prodDay} 10:00:00`, endTime: `${prodDay} 11:30:00`, budgetUnits: '12345000', budgetYuan: '123.45', raiseTarget: 2, raiseTargetName: 'LiveRoomHeat', childAdId: CHILD });
    assert.equal(prodRes.rows[1].childAdId, '3100000000000202', 'a whole number is shown as text');
    assert.ok(!Object.hasOwn(prodRes.rows[2], 'childAdId'), 'an entry without a ChildAdID has no such key');
    assert.deepEqual(prodRes.raiseTargetLabels, { 1: '购买 (直播间购买)', 2: '人气 (直播间人气)' });
    assert.equal(prodRes.newest.childAdId, CHILD);
    assert.equal(prodRes.rowShape, 'unverified');
    const plain = await tasksGo(['--id', A, '--date', prodDay], freshBoost('ok', { history: { [A]: [historyEntry({ StartTime: `${prodDay} 10:00:00`, EndTime: `${prodDay} 11:00:00` })] } }));
    assert.equal(plain.json().raiseTargetLabels, undefined, 'rows with RaiseTarget 0 only: no labels');
    const bad = await tasksGo(['--id', A, '--date', prodDay], freshBoost('ok', { history: { [A]: [historyEntry({ StartTime: `${prodDay} 10:00:00`, EndTime: `${prodDay} 11:00:00`, ChildAdID: 'x1' })] } }));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH.*"ChildAdID" is text that is not an id/s);
    assert.equal(bad.out, '');
});
