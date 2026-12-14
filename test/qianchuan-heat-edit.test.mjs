import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as heatEdit from '../src/commands/qianchuan/heat-edit.mjs';
import { editBody, editWords } from '../src/commands/qianchuan/heat-edit.mjs';
import { liveAd, liveAnswer, roomEntry } from './qianchuan-live-helpers.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, CONFIG_PATH, DETAIL_PATH, IDENTITY, LIST_PATH, LIVE, OTHER_SHOP, OTHER_TASK, SHOP, T1, T2, T3, T4, UPDATE_PATH, WHITELIST_PATH, freshHeat, get, heatPlatform, item, noSecrets, post,
    runningOps, seenOf, sentTo, task, writesOf,
} from './qianchuan-heat-tasks-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';
import { pageFactory, runCommand } from './qianchuan-write-helpers.mjs';

// The write `qianchuan heat-edit`: a fake 千川 platform behind the real page transport, and the request FIDELITY check — the body equals, literally, the one the task modal's Edit submit
// builds for a 放量追投 task of a live plan (uni-pmc as served 2026-12-02: index~161 eX @23658 / @26481 → update-uni-prom-assist-task): { MarGoal, PrimaryAID, AssistTaskID, Scene,
// SmartBidType 7, the task's own materials, Budget, Duration, Name }. The fake answers only in shapes that code reads; nothing of it was ever seen on the wire. Every id and name is made up.
// T3 of the fake is the 放量追投 task: 500 yuan, 2 hours (startTime 1795000000, endTime 1795007200), one video; the plan LIVE has a budget of 500 yuan.

// The fake of qianchuan-heat-tasks-helpers.mjs (heatPlatform) answers the task list, the configuration, the whitelist and the edit. What heat-edit asks besides — only for a video that
// --videos ADDS — is answered here, in the shapes heat-common.mjs reads (as qianchuan-heat-helpers.mjs answers them for heat-start): the plan table's own search (list-required without
// UseNewChain), its list-optional (the row and its adRoomInfoMap, which names the 抖音号) and the video picker's material list-optional (data.materialInfoMap[<id>].canMaterialHeat).
//   state.heat[<materialId>]: { enable, reason } | null (an entry without canMaterialHeat) | 'absent' (no entry); a video the map does not name can be boosted
//   state.heatMode 'error': material list-optional answers a business error; state.noRooms: list-optional names no 抖音号; state.rowMode 'error': the plan table's search
//   (list-required) answers a business error
//   state.updateAnswer(body, apply): replaces the edit's answer (`apply()` is the fake's own handling: it applies the edit and gives its answer)
const OPTIONAL_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-optional';
const MATERIAL_PATH = '/ad/api/pmc/v1/uni-promotion/material/list-optional';
const AWEME = '6600000000000000001';
const QUOTA_FLAG = 'live_r2_assist_task_material_heat_quota';
function editPlatform(state) {
    const inner = heatPlatform(state);
    state.materialBodies = [];
    return (req) => {
        const { url, body } = req;
        const p = url.pathname;
        const planRow = () => liveAd(LIVE, { smartBidType: state.plans[LIVE].smartBidType });
        if (p === LIST_PATH && body?.UseNewChain !== true) {
            if (state.rowMode === 'error') return { status_code: 40002, message: '服务繁忙' };
            return liveAnswer([planRow()]);
        }
        if (p === OPTIONAL_PATH) {
            const rooms = { [LIVE]: [{ ...roomEntry(1)[0], anchor: { ...roomEntry(1)[0].anchor, id: AWEME } }] };
            return { status_code: 0, message: 'success', data: { adInfos: [planRow()], ...(state.noRooms ? {} : { adRoomInfoMap: rooms }), moduleErrors: {} } };
        }
        if (p === MATERIAL_PATH) {
            state.materialBodies.push(body);
            if (state.heatMode === 'error') return { status_code: 40002, message: '服务繁忙' };
            const map = {};
            for (const mid of body.LegoMidList) {
                const h = Object.hasOwn(state.heat ?? {}, mid) ? state.heat[mid] : { enable: true };
                if (h !== 'absent') map[mid] = h === null ? {} : { canMaterialHeat: h, materialHeatInfo: {} };
            }
            return { status_code: 0, message: 'success', data: { materialInfoMap: map } };
        }
        if (p === UPDATE_PATH && state.updateAnswer) return state.updateAnswer(body, () => inner(req));
        return inner(req);
    };
}
/** One run; every run asserts its cleanup, as makeHeatGo does: the COMMAND closed every transport it made, and a usage error (expectMade 0) made none. */
async function go(argv, state, { expectMade = 1 } = {}) {
    const factory = pageFactory(editPlatform(state));
    const w = watch(factory);
    const r = await runCommand(argv, w.wrap(heatEdit), 'heat-edit', factory, {});
    assert.equal(w.unclosed(), 0, `the command closed every transport it made (${argv.join(' ')})`);
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory, seen: seenOf(factory), state };
}
const VIDEO_READS = [post(LIST_PATH), post(OPTIONAL_PATH), post(MATERIAL_PATH)];
const BASE = ['--id', LIVE, '--task', T3];
const ARGS = [...BASE, '--budget', '400', '--duration', '3'];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const READS = [get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH)];
const MID = `74000000000${T3.slice(-8)}`;
const taskOf = (state, id = T3) => state.tasks[LIVE].find((tk) => tk.id === id);
const nobid = (over = {}) => task({ id: T3, name: '测试追投任务C', smartBidType: 7, budget: '50000000', bid: '', ecpRoi2Goal: null, externalAction: null, deepExternalAction: null, deepBidType: null, endTime: '1795007200', ...over });
const only = (tk, over = {}) => freshHeat({ tasks: { [LIVE]: [tk] }, ...over });

test('the help says what is edited, what is not, the request, the page\'s rules and how it is judged', () => {
    const help = heatEdit.help;
    assert.match(help.split('\n')[0], /^dy qianchuan heat-edit — change the budget and duration \(放量追投\), budget and bid \(控成本 · 直播间成交\), or budget and ROI goal \(控成本 · 净成交ROI\) of a 素材追投 task of a 推直播间 plan \(编辑任务\) \(WRITE: a preview unless --execute\)$/);
    assert.match(help, /POST \/ad\/api\/pmc\/v1\/uni-promotion\/ad\/update-uni-prom-assist-task/);
    assert.match(help, /\{ MarGoal: 2, PrimaryAID: <plan id>, AssistTaskID: <task id>, Scene: 2, SmartBidType: 7, <materials>, Budget \(yuan × 100000\), Duration \(hours × 3600\), Name \}/);
    assert.match(help, /「预算需大于100元」/);
    assert.match(help, /「预算修改幅度不能小于10」/);
    assert.match(help, /「不得超出全域投放预算」/);
    assert.match(help, /SmartBidType: 0, <materials>, ExternalAction: 169, DeepExternalAction: 0, Budget, Bid, Name, Audience \}/);
    assert.match(help, /SmartBidType: 0, <materials>, ExternalAction: 169, DeepExternalAction: 576, EcpRoi2Goal, Budget, Name, Audience \}/);
    assert.match(help, /「预算建议高于5倍出价」/);
    assert.match(help, /「支持范围: 0\.01-100，最多两位小数」/);
    assert.match(help, /EcomGuestType is omitted when 0 \(不限\) and appended when 1 \(店铺新客\); GuestShopID is Create-only and is NOT sent in Edit mode/);
    assert.match(help, /OwnAwemeNumber \(排除本号粉丝\) is appended last when the row carries it/);
    assert.match(help, /SEEN ON THE WIRE/);
    assert.match(help, /Editing EcpRoi2Goal \(--roi\) and live-room AggregateCids on 净成交ROI follow the modal's code \(index~161\) and have NOT been seen on the wire/);
    assert.match(help, /\(3\) real execution authorized: NO;/);
    for (const flag of ['--id', '--task', '--budget', '--duration', '--bid', '--roi', '--execute', '--out', '--aavid', '--expect-shop-id']) assert.ok(help.includes(flag), flag);
});

test('the body is the modal\'s Edit submit: its keys in the page\'s order, ids as text, the amounts as whole numbers; videos twice, live-room items once', () => {
    assert.equal(
        JSON.stringify(editBody({ planId: LIVE, taskId: T3, materials: { key: 'Mids', ids: [MID] }, budgetUnits: 20000000, durationSeconds: 21600, name: '任务' })),
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","AssistTaskID":"${T3}","Scene":2,"SmartBidType":7,"Mids":["${MID}"],"VideoLegoMids":["${MID}"],"Budget":20000000,"Duration":21600,"Name":"任务"}`,
    );
    assert.equal(
        JSON.stringify(editBody({ planId: LIVE, taskId: T3, materials: { key: 'AggregateCids', ids: ['7300000000000000009'] }, budgetUnits: 10000000, durationSeconds: 1800, name: '任务' })),
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","AssistTaskID":"${T3}","Scene":2,"SmartBidType":7,"AggregateCids":["7300000000000000009"],"Budget":10000000,"Duration":1800,"Name":"任务"}`,
    );
    assert.throws(() => editBody({ planId: LIVE, taskId: T3, materials: { key: 'Other', ids: [] }, budgetUnits: 1, durationSeconds: 1, name: 'x' }), /materials is/);
    assert.equal(editWords('50000000', 7200), 'budget 500 yuan, 2 h');
    assert.equal(editWords('10050000', 5400), 'budget 100.5 yuan, 1.5 h');
});

test('usage errors come first, before anything is made or sent', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', LIVE, '--budget', '200'], /--task is required/],
        [BASE, /give --budget <yuan>, --duration <hours> \(放量追投\), --bid <yuan> \(控成本 · 直播间成交\), --roi <n> \(控成本 · 净成交ROI\) and \/ or --videos <id,…>/],
        [[...BASE, '--budget', '99'], /--budget is below 100 yuan/],
        [[...BASE, '--budget', '200.123'], /--budget/],
        [[...BASE, '--duration', '0.3'], /--duration must be whole or half hours/],
        [[...BASE, '--duration', '25'], /between 0\.5 and 24 hours/],
        [['--id', LIVE, '--task', `${T3},${T1}`, '--budget', '200'], /at most 1|one/i],
        [['--id', LIVE, '--task', LIVE, '--budget', '200'], /--task names the plan's own id/],
        [[...ARGS, '--transport', 'http'], /--transport http is not available for this write command/],
        [[...ARGS, '--bid', '30'], /--duration is a 放量追投 task's and --bid a 控成本追投 task's/],
        [[...ARGS, '--roi', '3.25'], /--duration is a 放量追投 task's and --roi a 控成本追投 \(净成交ROI\) task's/],
        [[...BASE, '--bid', '30', '--roi', '3.25'], /--bid is a 控成本追投 \(直播间成交\) task's and --roi a 控成本追投 \(净成交ROI\) task's/],
        [[...BASE, '--bid', '0.05'], /--bid is below 0\.1 yuan/],
        [[...BASE, '--bid', '10001'], /--bid is above 10000 yuan/],
        [[...BASE, '--roi', ''], /--roi must be a 净成交ROI goal/],
        [[...BASE, '--budget', '300', '--roi', ''], /--roi must be a 净成交ROI goal/],
        [[...BASE, '--roi', '0'], /--roi 0 is outside 0\.01 to 100/],
        [[...BASE, '--roi', '100.01'], /--roi 100\.01 is outside 0\.01 to 100/],
        [[...BASE, '--roi', '3.255'], /--roi must be plain digits with at most two decimals/],
        [[...BASE, '--roi', 'abc'], /--roi must be plain digits with at most two decimals/],
        [[...BASE, '--videos', '7400000000000000599,7400000000000000599'], /--videos names the same id twice/],
        [[...BASE, '--videos', `7400000000000000599,${LIVE}`], /--videos names the plan's own id/],
        [[...BASE, '--videos', `${T3},7400000000000000599`], /--videos names the task's own id/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeat(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, [], `nothing was asked: ${argv.join(' ')}`);
    }
});

test('a preview reads only (the plan, the configuration, the list of every status) and prints the request the modal would send', async () => {
    const state = freshHeat();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, READS);
    assert.equal(writesOf(r).length, 0);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r, T3).outcome, item(r, T3).currentValue, item(r, T3).desiredValue], ['PREVIEW', 'budget 500 yuan, 2 h', 'budget 400 yuan, 3 h']);
    assert.deepEqual(res.request.body, { MarGoal: 2, PrimaryAID: '<digits>', AssistTaskID: T3, Scene: 2, SmartBidType: 7, Mids: ['<digits>'], VideoLegoMids: ['<digits>'], Budget: 40000000, Duration: 10800, Name: '测试追投任务C' });
    assert.equal(res.request.path, UPDATE_PATH);
    assert.deepEqual(res.to, { budgetYuan: '400', durationHours: '3' });
    assert.equal(res.plan.budgetYuan, '500');
    assert.deepEqual([res.task.budgetYuan, res.task.durationHours, res.task.mode.name], ['500', '2', '放量追投']);
    assert.match(res.warnings.join(' '), /text check of the task's \(unchanged\) name is not repeated/);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(taskOf(state).budget, '50000000', 'nothing changed');
    noSecrets(r);
});

test('REQUEST FIDELITY and a real edit with the identity check: ONE update-uni-prom-assist-task with the modal\'s body, then the list read back — VERIFIED_SUCCESS', async () => {
    const state = freshHeat();
    const r = await go([...ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, ...READS, post(UPDATE_PATH), post(LIST_PATH)]);
    const [write] = writesOf(r);
    assert.equal(
        write.body,
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","AssistTaskID":"${T3}","Scene":2,"SmartBidType":7,"Mids":["${MID}"],"VideoLegoMids":["${MID}"],"Budget":40000000,"Duration":10800,"Name":"测试追投任务C"}`,
        'the modal\'s keys, order and types',
    );
    assert.deepEqual(write.query, { aavid: AAVID, gfversion: '1.0.0.1' });
    assert.ok(!write.body.includes(AAVID), 'the account is in the query only');
    assertSignedPost(write);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.deepEqual([item(r, T3).outcome, item(r, T3).observedValue], ['VERIFIED_SUCCESS', 'budget 400 yuan, 3 h']);
    assert.deepEqual([res.readBack.task.budgetYuan, res.readBack.task.durationHours], ['400', '3']);
    assert.equal(res.readBack.movedBesides, undefined);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual([taskOf(state).budget, taskOf(state).endTime], ['40000000', '1795010800']);
    assert.equal(sentTo(r, UPDATE_PATH).length, 1);
    assert.deepEqual(r.waits, [], 'a read-back that shows the change does not wait');
    noSecrets(r);
});

test('one of the two is enough: the other is sent as the task has it; a live-room task sends its AggregateCids', async () => {
    const hours = freshHeat();
    const r = await go([...BASE, '--duration', '6', '--execute'], hours);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([JSON.parse(writesOf(r)[0].body).Budget, JSON.parse(writesOf(r)[0].body).Duration], [50000000, 21600]);
    assert.equal(item(r, T3).observedValue, 'budget 500 yuan, 6 h');
    const room = freshHeat({ materials: { [T3]: [{ materialId: '7300000000000000009', roomMaterial: { roomId: '7300000000000000010' } }] } });
    const live = await go([...BASE, '--budget', '300', '--execute'], room);
    assert.equal(live.code, 0, live.err);
    assert.equal(
        writesOf(live)[0].body,
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","AssistTaskID":"${T3}","Scene":2,"SmartBidType":7,"AggregateCids":["7300000000000000009"],"Budget":30000000,"Duration":7200,"Name":"测试追投任务C"}`,
    );
    assert.equal(item(live, T3).outcome, 'VERIFIED_SUCCESS');
});

test('a video marked 调控失效 is left out, as the modal\'s Edit mode leaves it out', async () => {
    const state = freshHeat({ materials: { [T3]: [
        { materialId: '7400000000000000601', videoMaterial: { videoId: 'v1' } },
        { materialId: '7400000000000000602', videoMaterial: { videoId: 'v2' }, hint: { text: '调控失效' } },
    ] } });
    const r = await go([...BASE, '--budget', '300'], state);
    assert.deepEqual(r.json().request.body.Mids.length, 1);
    const allBad = freshHeat({ materials: { [T3]: [{ materialId: '7400000000000000602', videoMaterial: { videoId: 'v2' }, hint: { text: '调控失效' } }] } });
    const blocked = await go([...BASE, '--budget', '300'], allBad);
    assert.match(item(blocked, T3).detail, /every video of the task is marked 调控失效/);
});

test('a task that already has the requested budget and duration needs nothing (NO_CHANGE_NEEDED, nothing sent)', async () => {
    for (const extra of [[], ['--execute']]) {
        const r = await go([...BASE, '--budget', '500', '--duration', '2', ...extra], freshHeat());
        assert.equal(r.code, 0, r.err);
        assert.equal(item(r, T3).outcome, 'NO_CHANGE_NEEDED');
        assert.equal(writesOf(r).length, 0);
    }
});

test('BLOCKS — nothing is sent: the page\'s rules, a task of another kind or state, edits the tab disables', async () => {
    const cases = [
        [[...BASE, '--budget', '495'], freshHeat(), T3, /would change by 5 yuan \(500 → 495\): the page refuses a change smaller than 10 yuan \(预算修改幅度不能小于10\)/],
        [[...BASE, '--budget', '600'], freshHeat(), T3, /the 调控总预算 600 yuan is above the plan's own budget 500 yuan \(the page: 不得超出全域投放预算，请正确填写\)/],
        [['--id', LIVE, '--task', T1, '--duration', '3'], freshHeat(), T1, /is a 控成本追投 task: it has no 调控时长/],
        [[...BASE, '--bid', '30'], freshHeat(), T3, /is a 放量追投 task: it has no bid/],
        [[...BASE, '--roi', '3.25'], freshHeat(), T3, /is a 放量追投 task: it has no ROI goal/],
        [['--id', LIVE, '--task', T1, '--roi', '3.25'], freshHeat(), T1, /is a 控成本追投 \(直播间成交\) task: it has a bid, not an ROI goal/],
        [['--id', LIVE, '--task', T2, '--budget', '400'], freshHeat(), T2, /is a 控成本追投 task of the goal 支付ROI, not 直播间成交 or 净成交ROI \(externalAction 169, deepExternalAction 326\)/],
        [['--id', LIVE, '--task', T1, '--budget', '400'], only(task({ deepExternalAction: 999 })), T1, /is a 控成本追投 task whose goal carries externalAction 169, deepExternalAction 999, which this command has not seen/],
        [['--id', LIVE, '--task', T1, '--bid', '70'], freshHeat({ whitelist: { [QUOTA_FLAG]: true } }), T1, /the budget 300 yuan is below 5 × the bid 70 yuan.*预算建议高于5倍出价/],
        [['--id', LIVE, '--task', T1, '--bid', '350'], freshHeat(), T1, /the bid 350 yuan is above the budget 300 yuan: the page refuses it \(出价不能高于预算\)/],
        [['--id', LIVE, '--task', T1, '--budget', '305'], freshHeat(), T1, /would change by 5 yuan \(300 → 305\)/],
        [['--id', LIVE, '--task', T1, '--budget', '400'], only(task({ audience: { gender: '2', district: 'all', guestShopId: '1' } })), T1, /its audience carries "guestShopId", which this command has not seen the modal send back/],
        [['--id', LIVE, '--task', T1, '--budget', '400'], only(task({ audience: undefined })), T1, /its row carries no audience/],
        [['--id', LIVE, '--task', T4, '--budget', '400'], freshHeat(), T4, /reads 调控结束: an ended task is not edited/],
        [['--id', LIVE, '--task', OTHER_TASK, '--budget', '400'], freshHeat(), OTHER_TASK, /is not in plan <digits>'s 素材追投 task list as read now/],
        [[...BASE, '--budget', '400'], only(nobid({ adDeliveryType: 4 })), T3, /reads as deleted \(已删除\): there is nothing to edit/],
        [[...BASE, '--budget', '400'], only(nobid({ operation: { editOperation: { editable: false, msg: '任务审核中，暂不支持修改' } } })), T3, /disables the edits of task \d+ \(operation\.editOperation\.editable false; the platform's msg: 任务审核中，暂不支持修改\)/],
        [[...BASE, '--budget', '400'], only(nobid({ assistTaskInfoMap: { 2: { operation: { edit: { visible: true, editable: false, reason: '调控中的任务不可编辑' } } } } })), T3, /disables 编辑任务 .*the platform's reason: 调控中的任务不可编辑/],
        [[...BASE, '--budget', '400'], only(nobid({ endTime: '1795004000' })), T3, /the task's duration reads 1\.1111 hours, not whole half hours between 0\.5 and 24 .*give --duration/],
        [[...BASE, '--budget', '400'], only(nobid({ endTime: undefined })), T3, /carries no start and end time/],
        [[...BASE, '--budget', '400'], freshHeat({ materials: { [T3]: [{ materialId: '1', videoMaterial: { videoId: 'v' } }, { materialId: '2', roomMaterial: { roomId: '3' } }] } }), T3, /not all live-room items or all videos/],
    ];
    for (const [argv, state, id, pattern] of cases) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...argv, ...extra], state);
            const it = item(r, id);
            assert.equal(it.outcome, extra.length ? 'FAILED' : 'PREVIEW', String(pattern));
            assert.match(it.detail, pattern);
            assert.equal(writesOf(r).length, 0, `nothing sent: ${pattern}`);
            assert.equal(r.code, extra.length ? 1 : 0);
        }
    }
});

test('a duration that is not whole half hours is no obstacle when --duration says what it should be', async () => {
    const r = await go([...BASE, '--duration', '4', '--execute'], only(nobid({ endTime: '1795004000' })));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, T3).outcome, 'VERIFIED_SUCCESS');
    assert.equal(JSON.parse(writesOf(r)[0].body).Duration, 14400);
});

test('THE MATRIX — refused: FAILED; ignored: ACCEPTED_UNVERIFIED after four reads; a lost answer after the platform applied it: OBSERVED_DESIRED_STATE; a wall: 76; each sent once', async () => {
    const refuse = await go([...ARGS, '--execute'], freshHeat({ write: 'refuse' }));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse, T3).outcome, 'FAILED');
    assert.match(item(refuse, T3).detail, /the platform refused this write and said why: status_code 40001/);
    assert.deepEqual(refuse.waits, [], 'a refusal is not waited for');
    const ignored = await go([...ARGS, '--execute'], freshHeat({ write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored, T3).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.equal(sentTo(ignored, UPDATE_PATH).length, 1, 'the write is never sent again');
    assert.match(ignored.json().next, /it may or may not have been edited\. Nothing was retried/);
    const lost = await go([...ARGS, '--execute'], freshHeat({ write: 'lost' }));
    assert.equal(lost.code, 1);
    assert.equal(item(lost, T3).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(sentTo(lost, UPDATE_PATH).length, 1);
    const wall = await go([...ARGS, '--execute'], freshHeat({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.deepEqual(wall.seen, [...READS, post(UPDATE_PATH)], 'nothing after the wall');
});

test('what else moved is a SIDE EFFECT, not a success: a task whose name changed with the edit ends CHANGED_WITH_SIDE_EFFECT, exit 1, the write sent once', async () => {
    const r = await go([...ARGS, '--execute'], freshHeat({ sideEffect: true }));
    assert.equal(r.code, 1);
    assert.equal(item(r, T3).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r, T3).detail, /name: 测试追投任务C -> 测试追投任务C改/);
    assert.notEqual(r.json().overall, 'VERIFIED');
    assert.deepEqual(r.json().readBack.movedBesides, ['name']);
    assert.equal(sentTo(r, UPDATE_PATH).length, 1);
});

// ---- 控成本追投 (直播间成交): the budget and the bid. The body is the one the page itself sent on 2026-12-02 (four captures; docs/VALIDATION.md section 85); ids and names here are made up.
const FANS = { gender: '2', awemeFanTimeScope: '1', age: [3, 4, 5], district: 'all', locationType: 0, awemeFanAccounts: ['900000000001', '900000000002'], awemeFanBehaviors: [2, 4, 6, 7, 9, 10, 11, 12], autoExtendEnabled: 0, qcLimitedRegion: 1, ecomGuestType: 0, audienceType: 2 };
const CID = '7300000000000000009';
const roomState = (over = {}) => freshHeat({ tasks: { [LIVE]: [task({ audience: { ...FANS, qcLimitedRegion: undefined }, ...over })] }, materials: { [T1]: [{ materialId: CID, roomMaterial: { roomId: '7300000000000000010' } }] } });
const C_ARGS = ['--id', LIVE, '--task', T1, '--budget', '350', '--bid', '63'];

test('控成本: the captured body — the row\'s audience sent back in its order, never EcomGuestType, QcLimitedRegion only when the row carries it', () => {
    const { qcLimitedRegion, ...bare } = FANS;
    assert.equal(qcLimitedRegion, 1);
    const entry = { raw: { ad: { audience: bare } } };
    const live = heatEdit.customBody({ planId: LIVE, taskId: T1, materials: { key: 'AggregateCids', ids: [CID] }, budgetUnits: 29700000, bidUnits: 5921000, name: '任务', audience: heatEdit.customAudience(entry).audience });
    assert.equal(
        JSON.stringify(live),
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","AssistTaskID":"${T1}","Scene":2,"SmartBidType":0,"AggregateCids":["${CID}"],"ExternalAction":169,"DeepExternalAction":0,"Budget":29700000,"Bid":5921000,"Name":"任务",`
        + '"Audience":{"Gender":"2","AwemeFanTimeScope":"1","Age":[3,4,5],"District":"all","LocationType":0,"AwemeFanAccounts":["900000000001","900000000002"],"AwemeFanBehaviors":[2,4,6,7,9,10,11,12],"AutoExtendEnabled":0,"AudienceType":2}}',
    );
    const video = heatEdit.customAudience({ raw: { ad: { audience: FANS } } }).audience;
    assert.deepEqual(Object.keys(video), ['Gender', 'AwemeFanTimeScope', 'Age', 'District', 'LocationType', 'AwemeFanAccounts', 'AwemeFanBehaviors', 'AutoExtendEnabled', 'QcLimitedRegion', 'AudienceType']);
    assert.equal(heatEdit.customWords('30000000', '3000000'), 'budget 300 yuan, bid 30 yuan');
});

test('控成本: a real edit of budget and bid — ONE request with the page\'s body, read back VERIFIED_SUCCESS; evidence grade A', async () => {
    const state = roomState();
    const r = await go([...C_ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, ...READS, get(WHITELIST_PATH), post(UPDATE_PATH), post(LIST_PATH)], 'a 直播间成交 task: the account\'s whitelist is read for the 5 × bid rule');
    const [write] = writesOf(r);
    assert.equal(
        write.body,
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","AssistTaskID":"${T1}","Scene":2,"SmartBidType":0,"AggregateCids":["${CID}"],"ExternalAction":169,"DeepExternalAction":0,"Budget":35000000,"Bid":6300000,"Name":"测试追投任务A",`
        + '"Audience":{"Gender":"2","AwemeFanTimeScope":"1","Age":[3,4,5],"District":"all","LocationType":0,"AwemeFanAccounts":["900000000001","900000000002"],"AwemeFanBehaviors":[2,4,6,7,9,10,11,12],"AutoExtendEnabled":0,"AudienceType":2}}',
    );
    assertSignedPost(write);
    const res = r.json();
    assert.deepEqual([item(r, T1).outcome, item(r, T1).currentValue, item(r, T1).observedValue], ['VERIFIED_SUCCESS', 'budget 300 yuan, bid 30 yuan', 'budget 350 yuan, bid 63 yuan']);
    assert.deepEqual(res.to, { budgetYuan: '350', bidYuan: '63' });
    assert.deepEqual([res.evidence.grade, res.evidence.seenOnTheWire], ['A', true]);
    assert.match(res.warnings.join(' '), /成本保障/);
    assert.deepEqual([taskOf(state, T1).budget, taskOf(state, T1).bid, taskOf(state, T1).endTime], ['35000000', '6300000', '1795086400']);
    noSecrets(r);
});

test('控成本: the budget alone keeps the bid; a video task sends Mids twice; a row that carries qcLimitedRegion sends it back; no 抖音达人 keys is warned of; the same values need nothing', async () => {
    const r = await go(['--id', LIVE, '--task', T1, '--budget', '500', '--execute'], freshHeat());
    assert.equal(r.code, 0, r.err);
    const body = JSON.parse(writesOf(r)[0].body);
    assert.deepEqual([body.Budget, body.Bid, body.Mids, body.VideoLegoMids, body.Duration], [50000000, 3000000, ['7400000000000000501'], ['7400000000000000501'], undefined]);
    assert.deepEqual(body.Audience, { Gender: '2', Age: [3, 4, 5], District: 'all', LocationType: 0, AutoExtendEnabled: 0, QcLimitedRegion: 1, AudienceType: 2 });
    assert.equal(item(r, T1).outcome, 'VERIFIED_SUCCESS');
    assert.match(r.json().warnings.join(' '), /without a 抖音达人 audience: .* was not itself seen on the wire/);
    assert.doesNotMatch(r.json().warnings.join(' '), /成本保障/);
    const same = await go(['--id', LIVE, '--task', T1, '--budget', '300', '--bid', '30', '--execute'], freshHeat());
    assert.equal(item(same, T1).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(writesOf(same).length, 0);
});

// ---- 控成本追投 (净成交ROI: ExternalAction 169 + DeepExternalAction 576): budget edit captured on 2026-12-07; ROI edit and live-room material inferred from modal code. Every id, name and figure is made up.
const T5 = '1800000000000000305';
const NET_MID = '7400000000000000505';
const FAKE_AWEME = '9100000000000001';
const FAKE_GUEST_SHOP = '810000001';
const NET_AUDIENCE = { gender: '2', ownAwemeNumber: FAKE_AWEME, age: [3, 4, 5], district: 'all', locationType: 0, autoExtendEnabled: 0, ecomGuestType: 1, audienceType: 2 };
const netRoiTask = (over = {}) => task({
    id: T5, name: '测试净成交追投任务E', smartBidType: 0, budget: '20000000', bid: undefined, ecpRoi2Goal: 3.25, externalAction: 169, deepExternalAction: 576, deepBidType: 1,
    guestShopId: FAKE_GUEST_SHOP, audience: { ...NET_AUDIENCE }, ...over,
});
const netRoiState = (taskOver = {}, stateOver = {}) => freshHeat({
    tasks: { [LIVE]: [netRoiTask(taskOver)] },
    materials: { [T5]: [{ materialId: NET_MID, videoMaterial: { videoId: 'v0d00fg10000madeup0505', title: '测试视频E' } }] },
    ...stateOver,
});
const NR_BASE = ['--id', LIVE, '--task', T5];

test('控成本 · 净成交ROI: customBody & customAudience match the 2026-12-07 captured key order (EcpRoi2Goal number, EcomGuestType 1 then OwnAwemeNumber at tail, no Bid / no GuestShopID)', () => {
    const aud = heatEdit.customAudience({ raw: { ad: { guestShopId: FAKE_GUEST_SHOP, audience: NET_AUDIENCE } } });
    assert.deepEqual([aud.fans, aud.shopNewCustomer, aud.excludeOwnFans], [false, true, true]);
    assert.deepEqual(Object.keys(aud.audience), ['Gender', 'Age', 'District', 'LocationType', 'AutoExtendEnabled', 'AudienceType', 'EcomGuestType', 'OwnAwemeNumber']);
    const body = heatEdit.customBody({
        planId: LIVE, taskId: T5, goal: 'net-roi', materials: { key: 'Mids', ids: [NET_MID] }, budgetUnits: 32000000, roi: 3.25, name: '测试净成交追投任务E', audience: aud.audience,
    });
    assert.equal(
        JSON.stringify(body),
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","AssistTaskID":"${T5}","Scene":2,"SmartBidType":0,"Mids":["${NET_MID}"],"VideoLegoMids":["${NET_MID}"],"ExternalAction":169,"DeepExternalAction":576,"EcpRoi2Goal":3.25,"Budget":32000000,"Name":"测试净成交追投任务E",`
        + `"Audience":{"Gender":"2","Age":[3,4,5],"District":"all","LocationType":0,"AutoExtendEnabled":0,"AudienceType":2,"EcomGuestType":1,"OwnAwemeNumber":"${FAKE_AWEME}"}}`,
    );
    assert.equal(Object.hasOwn(body, 'Bid'), false);
    assert.equal(Object.hasOwn(body, 'GuestShopID'), false);
    // ecomGuestType 0 with ownAwemeNumber: EcomGuestType dropped, OwnAwemeNumber appended last
    const ownOnly = heatEdit.customAudience({ raw: { ad: { audience: { ...NET_AUDIENCE, ecomGuestType: 0 } } } });
    assert.deepEqual(Object.keys(ownOnly.audience), ['Gender', 'Age', 'District', 'LocationType', 'AutoExtendEnabled', 'AudienceType', 'OwnAwemeNumber']);
    assert.deepEqual([ownOnly.shopNewCustomer, ownOnly.excludeOwnFans], [false, true]);
    // ecomGuestType 1 without ownAwemeNumber: EcomGuestType appended last
    const { ownAwemeNumber: _dropOwn, ...shopOnlyRaw } = NET_AUDIENCE;
    const shopOnly = heatEdit.customAudience({ raw: { ad: { audience: shopOnlyRaw } } });
    assert.deepEqual(Object.keys(shopOnly.audience), ['Gender', 'Age', 'District', 'LocationType', 'AutoExtendEnabled', 'AudienceType', 'EcomGuestType']);
    assert.deepEqual([shopOnly.shopNewCustomer, shopOnly.excludeOwnFans], [true, false]);
    // Live-room material uses AggregateCids
    const roomBody = heatEdit.customBody({
        planId: LIVE, taskId: T5, goal: 'net-roi', materials: { key: 'AggregateCids', ids: [CID] }, budgetUnits: 32000000, roi: 3.5, name: '测试净成交追投任务E', audience: shopOnly.audience,
    });
    assert.equal(
        JSON.stringify(roomBody),
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","AssistTaskID":"${T5}","Scene":2,"SmartBidType":0,"AggregateCids":["${CID}"],"ExternalAction":169,"DeepExternalAction":576,"EcpRoi2Goal":3.5,"Budget":32000000,"Name":"测试净成交追投任务E",`
        + '"Audience":{"Gender":"2","Age":[3,4,5],"District":"all","LocationType":0,"AutoExtendEnabled":0,"AudienceType":2,"EcomGuestType":1}}',
    );
    // Unseen ecomGuestType values and invalid ownAwemeNumber are rejected
    assert.match(heatEdit.customAudience({ raw: { ad: { audience: { ...NET_AUDIENCE, ecomGuestType: 2 } } } }).problem, /ecomGuestType 2: only 0 \(不限\) and 1 \(店铺新客\)/);
    assert.match(heatEdit.customAudience({ raw: { ad: { audience: { ...NET_AUDIENCE, ecomGuestType: 3 } } } }).problem, /ecomGuestType 3: only 0 \(不限\) and 1 \(店铺新客\)/);
    assert.match(heatEdit.customAudience({ raw: { ad: { audience: { ...NET_AUDIENCE, ownAwemeNumber: 'bad' } } } }).problem, /unusable ownAwemeNumber/);
    assert.equal(heatEdit.netRoiWords('20000000', '3.25'), 'budget 200 yuan, ROI 3.25');
    assert.equal(heatEdit.netRoiWords(null, null), 'budget unknown yuan, ROI unknown');
    assert.throws(() => heatEdit.customBody({ planId: LIVE, taskId: T5, goal: 'net-roi', materials: { key: 'Mids', ids: [NET_MID] }, budgetUnits: 20000000, roi: 0, name: 'x', audience: {} }), /needs roi/);
    assert.throws(() => heatEdit.customBody({ planId: LIVE, taskId: T5, goal: 'net-roi', materials: { key: 'Mids', ids: [NET_MID] }, budgetUnits: 20000000, bidUnits: 100000, roi: 3.25, name: 'x', audience: {} }), /has no bidUnits/);
    assert.throws(() => heatEdit.customBody({ planId: LIVE, taskId: T5, goal: 'deal', materials: { key: 'Mids', ids: [NET_MID] }, budgetUnits: 20000000, bidUnits: 100000, roi: 3.25, name: 'x', audience: {} }), /has no roi/);
});

test('控成本 · 净成交ROI: preview & execute budget edit — REQUEST FIDELITY, no GuestShopID, Audience preserved, evidence grade A, read-back VERIFIED_SUCCESS', async () => {
    const prevState = netRoiState();
    const preview = await go([...NR_BASE, '--budget', '320'], prevState);
    assert.equal(preview.code, 0, preview.err);
    assert.deepEqual(preview.seen, READS);
    assert.equal(writesOf(preview).length, 0);
    const pJson = preview.json();
    assert.deepEqual([pJson.executed, pJson.overall, pJson.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(preview, T5).outcome, item(preview, T5).currentValue, item(preview, T5).desiredValue], ['PREVIEW', 'budget 200 yuan, ROI 3.25', 'budget 320 yuan, ROI 3.25']);
    assert.deepEqual(pJson.to, { budgetYuan: '320', roi: '3.25' });
    assert.deepEqual([pJson.task.goal.code, pJson.task.goal.name, pJson.task.ecpRoi2Goal], [576, '净成交ROI', 3.25]);
    assert.deepEqual(pJson.request.body, {
        MarGoal: 2, PrimaryAID: '<digits>', AssistTaskID: T5, Scene: 2, SmartBidType: 0, Mids: ['<digits>'], VideoLegoMids: ['<digits>'],
        ExternalAction: 169, DeepExternalAction: 576, EcpRoi2Goal: 3.25, Budget: 32000000, Name: '测试净成交追投任务E',
        Audience: { Gender: '2', Age: [3, 4, 5], District: 'all', LocationType: 0, AutoExtendEnabled: 0, AudienceType: 2, EcomGuestType: 1, OwnAwemeNumber: '<digits>' },
    });
    assert.deepEqual([pJson.evidence.grade, pJson.evidence.seenOnTheWire], ['A', true]);
    assert.equal(pJson.warnings, undefined);
    assert.equal(taskOf(prevState, T5).budget, '20000000', 'preview changes nothing');
    noSecrets(preview);

    const execState = netRoiState();
    const r = await go([...NR_BASE, '--budget', '320', ...EXEC], execState);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, ...READS, post(UPDATE_PATH), post(LIST_PATH)]);
    const [write] = writesOf(r);
    assert.equal(
        write.body,
        `{"MarGoal":2,"PrimaryAID":"${LIVE}","AssistTaskID":"${T5}","Scene":2,"SmartBidType":0,"Mids":["${NET_MID}"],"VideoLegoMids":["${NET_MID}"],"ExternalAction":169,"DeepExternalAction":576,"EcpRoi2Goal":3.25,"Budget":32000000,"Name":"测试净成交追投任务E",`
        + `"Audience":{"Gender":"2","Age":[3,4,5],"District":"all","LocationType":0,"AutoExtendEnabled":0,"AudienceType":2,"EcomGuestType":1,"OwnAwemeNumber":"${FAKE_AWEME}"}}`,
    );
    assertSignedPost(write);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.deepEqual([item(r, T5).outcome, item(r, T5).currentValue, item(r, T5).observedValue], ['VERIFIED_SUCCESS', 'budget 200 yuan, ROI 3.25', 'budget 320 yuan, ROI 3.25']);
    assert.deepEqual([res.readBack.task.budgetYuan, res.readBack.task.ecpRoi2Goal], ['320', 3.25]);
    assert.deepEqual([res.evidence.grade, res.evidence.seenOnTheWire], ['A', true]);
    assert.equal(res.readBack.movedBesides, undefined);
    assert.deepEqual([taskOf(execState, T5).budget, taskOf(execState, T5).ecpRoi2Goal], ['32000000', 3.25]);
    noSecrets(r);
});

test('控成本 · 净成交ROI: editing --roi alone (lowering) and --budget + --roi together — sends EcpRoi2Goal as number, warns grade B (inferred) + 10% lowering tip + 成本保障, read-back VERIFIED_SUCCESS', async () => {
    // Lower ROI alone: budget unchanged (step 0 passes), evidence grade B + 10% lowering warning
    const lowerState = netRoiState();
    const lower = await go([...NR_BASE, '--roi', '2.8', ...EXEC], lowerState);
    assert.equal(lower.code, 0, lower.err);
    const lowerBody = JSON.parse(writesOf(lower)[0].body);
    assert.deepEqual([lowerBody.Budget, lowerBody.EcpRoi2Goal, lowerBody.ExternalAction, lowerBody.DeepExternalAction], [20000000, 2.8, 169, 576]);
    assert.equal(Object.hasOwn(lowerBody, 'Bid'), false);
    const lRes = lower.json();
    assert.deepEqual([item(lower, T5).outcome, item(lower, T5).currentValue, item(lower, T5).observedValue], ['VERIFIED_SUCCESS', 'budget 200 yuan, ROI 3.25', 'budget 200 yuan, ROI 2.8']);
    assert.deepEqual(lRes.to, { budgetYuan: '200', roi: '2.8' });
    assert.deepEqual([lRes.evidence.grade, lRes.evidence.seenOnTheWire], ['B', false]);
    assert.match(lRes.warnings.join(' '), /inferred from the 2026-12-07 budget-only capture/);
    assert.match(lRes.warnings.join(' '), /成本保障/);
    assert.match(lRes.warnings.join(' '), /at most 10%/);
    assert.deepEqual([taskOf(lowerState, T5).budget, taskOf(lowerState, T5).ecpRoi2Goal], ['20000000', 2.8]);

    // Raise budget + raise ROI together (no 10% lowering tip, still grade B + 成本保障 warning); budget > plan budget (500) is allowed for 控成本
    const bothState = netRoiState();
    const both = await go([...NR_BASE, '--budget', '600', '--roi', '3.6', '--execute'], bothState);
    assert.equal(both.code, 0, both.err);
    const bothBody = JSON.parse(writesOf(both)[0].body);
    assert.deepEqual([bothBody.Budget, bothBody.EcpRoi2Goal], [60000000, 3.6]);
    const bRes = both.json();
    assert.deepEqual([item(both, T5).outcome, item(both, T5).observedValue], ['VERIFIED_SUCCESS', 'budget 600 yuan, ROI 3.6']);
    assert.deepEqual([bRes.evidence.grade, bRes.evidence.seenOnTheWire], ['B', false]);
    assert.doesNotMatch(bRes.warnings.join(' '), /at most 10%/);
    assert.match(bRes.warnings.join(' '), /成本保障/);
});

test('控成本 · 净成交ROI: live-room AggregateCids warns inferred; string ecpRoi2Goal normalizes to number; unchanged budget/ROI is NO_CHANGE_NEEDED; >2-decimal row ROI is fixed by --roi', async () => {
    // Live-room material + string ecpRoi2Goal on row
    const roomStateNet = netRoiState({ ecpRoi2Goal: '3.20' }, { materials: { [T5]: [{ materialId: CID, roomMaterial: { roomId: '7300000000000000010' } }] } });
    const roomRes = await go([...NR_BASE, '--budget', '300', '--execute'], roomStateNet);
    assert.equal(roomRes.code, 0, roomRes.err);
    const roomBody = JSON.parse(writesOf(roomRes)[0].body);
    assert.deepEqual([roomBody.AggregateCids, roomBody.Mids, roomBody.EcpRoi2Goal, typeof roomBody.EcpRoi2Goal], [[CID], undefined, 3.2, 'number']);
    assert.match(roomRes.json().warnings.join(' '), /live-room material \(AggregateCids\)/);
    assert.equal(item(roomRes, T5).outcome, 'VERIFIED_SUCCESS');

    // NO_CHANGE_NEEDED (same budget, same ROI, trailing zero equivalence)
    for (const argv of [
        [...NR_BASE, '--budget', '200'],
        [...NR_BASE, '--roi', '3.25'],
        [...NR_BASE, '--budget', '200', '--roi', '3.25', '--execute'],
        [...NR_BASE, '--roi', '3.20', '--execute'],
    ]) {
        const st = argv.includes('3.20') ? netRoiState({ ecpRoi2Goal: 3.2 }) : netRoiState();
        const r = await go(argv, st);
        assert.equal(r.code, 0, r.err);
        assert.equal(item(r, T5).outcome, 'NO_CHANGE_NEEDED', argv.join(' '));
        assert.equal(writesOf(r).length, 0);
    }

    // Row ROI with >2 decimals is no obstacle when --roi gives a valid target
    const fix = await go([...NR_BASE, '--roi', '3.25', '--execute'], netRoiState({ ecpRoi2Goal: 3.255 }));
    assert.equal(fix.code, 0, fix.err);
    assert.equal(item(fix, T5).outcome, 'VERIFIED_SUCCESS');
    assert.equal(JSON.parse(writesOf(fix)[0].body).EcpRoi2Goal, 3.25);
});

test('控成本 · 净成交ROI: BLOCKS and write matrix (refused / ignored / lost / wall / sideEffect)', async () => {
    const blockedCases = [
        [[...NR_BASE, '--bid', '30'], netRoiState(), /is a 控成本追投 \(净成交ROI\) task: it has an ROI goal \(--roi\), not a bid/],
        [[...NR_BASE, '--duration', '2'], netRoiState(), /is a 控成本追投 task: it has no 调控时长/],
        [[...NR_BASE, '--budget', '205'], netRoiState(), /would change by 5 yuan \(200 → 205\): the page refuses a change smaller than 10 yuan/],
        [[...NR_BASE, '--budget', '300'], netRoiState({ ecpRoi2Goal: 0 }), /carries no ROI goal \(ecpRoi2Goal\)/],
        [[...NR_BASE, '--budget', '300'], netRoiState({ ecpRoi2Goal: null }), /carries no ROI goal \(ecpRoi2Goal\)/],
        [[...NR_BASE, '--budget', '300'], netRoiState({ ecpRoi2Goal: 3.255 }), /reads 3\.255, not 0\.01 to 100 with at most two decimals .*give --roi/],
        [[...NR_BASE, '--roi', '3.5'], netRoiState({ budget: '8000000' }), /budget would be 80 yuan, below 100/],
        [[...NR_BASE, '--budget', '300'], netRoiState({ audience: { ...NET_AUDIENCE, ecomGuestType: 2 } }), /ecomGuestType 2: only 0 \(不限\) and 1 \(店铺新客\)/],
        [[...NR_BASE, '--budget', '300'], netRoiState({ audience: { ...NET_AUDIENCE, ownAwemeNumber: '0' } }), /unusable ownAwemeNumber/],
        [[...NR_BASE, '--budget', '300'], netRoiState({ adDeliveryType: 51 }), /reads 调控结束/],
        [[...NR_BASE, '--budget', '300'], netRoiState({ operation: { editOperation: { editable: false, msg: '审核中不可修改' } } }), /disables the edits of task .*审核中不可修改/],
    ];
    for (const [argv, st, pattern] of blockedCases) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...argv, ...extra], st);
            assert.equal(item(r, T5).outcome, extra.length ? 'FAILED' : 'PREVIEW', String(pattern));
            assert.match(item(r, T5).detail, pattern);
            assert.equal(writesOf(r).length, 0);
            assert.equal(r.code, extra.length ? 1 : 0);
        }
    }

    const refuse = await go([...NR_BASE, '--budget', '320', '--execute'], netRoiState({}, { write: 'refuse' }));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse, T5).outcome, 'FAILED');
    assert.deepEqual(refuse.waits, []);
    const ignored = await go([...NR_BASE, '--budget', '320', '--execute'], netRoiState({}, { write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored, T5).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.equal(sentTo(ignored, UPDATE_PATH).length, 1);
    const lost = await go([...NR_BASE, '--roi', '3.6', '--execute'], netRoiState({}, { write: 'lost' }));
    assert.equal(lost.code, 1);
    assert.equal(item(lost, T5).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(sentTo(lost, UPDATE_PATH).length, 1);
    const wall = await go([...NR_BASE, '--budget', '320', '--execute'], netRoiState({}, { write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.deepEqual(wall.seen, [...READS, post(UPDATE_PATH)]);
    const moved = await go([...NR_BASE, '--budget', '320', '--execute'], netRoiState({}, { sideEffect: true }));
    assert.equal(moved.code, 1);
    assert.equal(item(moved, T5).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(moved.json().readBack.movedBesides, ['name']);
    assert.equal(sentTo(moved, UPDATE_PATH).length, 1);
});

test('控成本 · 直播间成交: audience with EcomGuestType 1 and OwnAwemeNumber also passes through in captured tail order', async () => {
    const state = freshHeat({
        tasks: { [LIVE]: [task({ audience: { ...NET_AUDIENCE } })] },
    });
    const r = await go(['--id', LIVE, '--task', T1, '--budget', '400', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const body = JSON.parse(writesOf(r)[0].body);
    assert.equal(Object.hasOwn(body, 'GuestShopID'), false);
    assert.deepEqual(body.Audience, { Gender: '2', Age: [3, 4, 5], District: 'all', LocationType: 0, AutoExtendEnabled: 0, AudienceType: 2, EcomGuestType: 1, OwnAwemeNumber: FAKE_AWEME });
    assert.deepEqual(Object.keys(body.Audience), ['Gender', 'Age', 'District', 'LocationType', 'AutoExtendEnabled', 'AudienceType', 'EcomGuestType', 'OwnAwemeNumber']);
    assert.equal(item(r, T1).outcome, 'VERIFIED_SUCCESS');
});

test('控成本 · customCrowdEnabled: 0 (after page UI edit) passes through; customCrowdEnabled: 1 stays blocked', async () => {
    const pageEditedAudience = { gender: '2', ownAwemeNumber: FAKE_AWEME, customCrowdEnabled: 0, age: [3, 4, 5], district: 'all', locationType: 0, autoExtendEnabled: 0, ecomGuestType: 1, audienceType: 2 };
    const ok = await go([...NR_BASE, '--budget', '280', '--execute'], netRoiState({ audience: pageEditedAudience }));
    assert.equal(ok.code, 0, ok.err);
    const body = JSON.parse(writesOf(ok)[0].body);
    assert.equal(body.Audience.CustomCrowdEnabled, 0);
    assert.equal(body.Audience.EcomGuestType, 1);
    assert.equal(body.Audience.OwnAwemeNumber, FAKE_AWEME);
    assert.equal(item(ok, T5).outcome, 'VERIFIED_SUCCESS');

    const bad = await go([...NR_BASE, '--budget', '280', '--execute'], netRoiState({ audience: { ...pageEditedAudience, customCrowdEnabled: 1 } }));
    assert.equal(bad.code, 1);
    assert.equal(writesOf(bad).length, 0);
    assert.equal(item(bad, T5).outcome, 'FAILED');
    assert.match(item(bad, T5).detail, /customCrowdEnabled 1: only 0/);
});

test('--videos replaces video Mids/VideoLegoMids on 控成本 & 放量 video tasks, detects NO_CHANGE_NEEDED, and blocks live-room tasks', async () => {
    const MID2 = '7400000000000000599';
    // 1) videos-only edit on 控成本 · 净成交ROI
    const onlyV = await go([...NR_BASE, '--videos', `${NET_MID},${MID2}`, '--execute'], netRoiState());
    assert.equal(onlyV.code, 0, onlyV.err);
    const b1 = JSON.parse(writesOf(onlyV)[0].body);
    assert.deepEqual(b1.Mids, [NET_MID, MID2]);
    assert.deepEqual(b1.VideoLegoMids, [NET_MID, MID2]);
    assert.equal(b1.Budget, 20000000);
    assert.equal(b1.EcpRoi2Goal, 3.25);
    assert.equal(item(onlyV, T5).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(onlyV.json().to.videos, [NET_MID, MID2]);

    // 2) videos + budget edit together
    const both = await go([...NR_BASE, '--budget', '280', '--videos', `${NET_MID},${MID2}`, '--execute'], netRoiState());
    assert.equal(both.code, 0, both.err);
    const b2 = JSON.parse(writesOf(both)[0].body);
    assert.equal(b2.Budget, 28000000);
    assert.deepEqual(b2.Mids, [NET_MID, MID2]);
    assert.equal(item(both, T5).outcome, 'VERIFIED_SUCCESS');

    // 3) identical videos -> NO_CHANGE_NEEDED
    const same = await go([...NR_BASE, '--videos', NET_MID, '--execute'], netRoiState());
    assert.equal(same.code, 0, same.err);
    assert.equal(writesOf(same).length, 0);
    assert.equal(item(same, T5).outcome, 'NO_CHANGE_NEEDED');

    // 4) live-room (AggregateCids) task -> BLOCKED
    const liveRoomState = freshHeat({
        tasks: { [LIVE]: [task({ id: T5, name: '画面控本', budget: '20000000', bid: '0', ecpRoi2Goal: 3.25, externalAction: 169, deepExternalAction: 576, audience: { ...NET_AUDIENCE } })] },
        materials: { [T5]: [{ materialId: CID, roomMaterial: { title: '直播画面' } }] },
    });
    const blocked = await go([...NR_BASE, '--videos', `${NET_MID},${MID2}`, '--execute'], liveRoomState);
    assert.equal(blocked.code, 1);
    assert.equal(writesOf(blocked).length, 0);
    assert.equal(item(blocked, T5).outcome, 'FAILED');
    assert.match(item(blocked, T5).detail, /--videos applies only to video tasks/);

    // 5) 放量追投 video task -> works too
    const VID1 = '7400000000000000501';
    const nobid = await go(['--id', LIVE, '--task', T3, '--videos', `${VID1},${MID2}`, '--execute'], freshHeat({
        materials: { [T3]: [{ materialId: VID1, videoMaterial: { title: '旧视频' } }] },
    }));
    assert.equal(nobid.code, 0, nobid.err);
    const b3 = JSON.parse(writesOf(nobid)[0].body);
    assert.deepEqual(b3.Mids, [VID1, MID2]);
    assert.deepEqual(b3.VideoLegoMids, [VID1, MID2]);
    assert.equal(item(nobid, T3).outcome, 'VERIFIED_SUCCESS');
});

// ---- Review of 2026-12-14: what the read-back must not let through, the video checks, the account's 5 × bid switch, the row's 编辑任务 flag, the one-task listing. Every id is made up.
const MID_NEW = '7400000000000000599';
const VID1 = '7400000000000000501';
const afterWrite = (fn) => (n, s) => { if (s.sinceWrite !== null) fn(s, s.sinceWrite); };
const dealOf = (st) => st.tasks[LIVE].find((tk) => tk.id === T1);

test('READ-BACK: an audience the platform emptied, or materials it swapped while --videos was not given, is CHANGED_WITH_SIDE_EFFECT (exit 1), never a success', async () => {
    const cleared = freshHeat();
    cleared.listHook = afterWrite((s) => { dealOf(s).audience = { district: 'all', audienceType: 2 }; });
    const a = await go([...C_ARGS, '--execute'], cleared);
    assert.equal(a.code, 1);
    assert.equal(item(a, T1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(a, T1).detail, /audienceKey/);
    assert.equal(sentTo(a, UPDATE_PATH).length, 1);

    const swapped = freshHeat();
    swapped.listHook = afterWrite((s) => { s.materials[T3] = [{ materialId: '7400000000000000777', videoMaterial: { videoId: 'v9' } }]; });
    const m = await go([...ARGS, '--execute'], swapped);
    assert.equal(m.code, 1);
    assert.equal(item(m, T3).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(m, T3).detail, /materialsKey/);
    assert.equal(sentTo(m, UPDATE_PATH).length, 1);
});

test('READ-BACK: what the edit itself does is no side effect — the 调控失效 video the modal leaves out, a customCrowdEnabled 0 or ecomGuestType 0 the row gains', async () => {
    const hinted = freshHeat({ materials: { [T3]: [
        { materialId: '7400000000000000601', videoMaterial: { videoId: 'v1' } },
        { materialId: '7400000000000000602', videoMaterial: { videoId: 'v2' }, hint: { text: '调控失效' } },
    ] } });
    const h = await go([...BASE, '--budget', '300', '--execute'], hinted);
    assert.equal(h.code, 0, h.err);
    assert.deepEqual(JSON.parse(writesOf(h)[0].body).Mids, ['7400000000000000601']);
    assert.equal(item(h, T3).outcome, 'VERIFIED_SUCCESS');

    const gained = freshHeat({ tasks: { [LIVE]: [task({ audience: { gender: '2', district: 'all', audienceType: 2 } })] } });
    gained.listHook = afterWrite((s) => { dealOf(s).audience = { customCrowdEnabled: 0, gender: '2', district: 'all', ecomGuestType: 0, audienceType: 2 }; });
    const g = await go(['--id', LIVE, '--task', T1, '--budget', '400', '--execute'], gained);
    assert.equal(g.code, 0, g.err);
    assert.equal(item(g, T1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(heatEdit.audienceKey({ raw: { ad: { audience: { gender: '2', ecomGuestType: 0, customCrowdEnabled: 0, age: [3] } } } }), '{"age":[3],"gender":"2"}');
    assert.equal(heatEdit.audienceKey({ raw: { ad: {} } }), '(none)');
});

test('READ-BACK waits while the task does not read ALL of the request yet: half of it first, a material list that is empty for a moment — reads only, the write sent once', async () => {
    const half = freshHeat();
    half.listHook = afterWrite((s, reads) => { taskOf(s).endTime = reads === 0 ? '1795007200' : '1795010800'; });
    const r = await go([...ARGS, '--execute'], half);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, T3).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, [2500]);
    assert.equal(r.json().readBack.reads, 2);
    assert.equal(sentTo(r, UPDATE_PATH).length, 1);

    // --videos: the list reads empty once after the write, then as written
    const blink = freshHeat({ materials: { [T3]: [{ materialId: VID1, videoMaterial: { videoId: 'a' } }] } });
    let kept = null;
    blink.listHook = afterWrite((s, reads) => { if (reads === 0) { kept = s.materials[T3]; s.materials[T3] = []; } else if (kept !== null) { s.materials[T3] = kept; kept = null; } });
    const v = await go([...BASE, '--videos', `${VID1},${MID_NEW}`, '--execute'], blink);
    assert.equal(v.code, 0, v.err);
    assert.equal(item(v, T3).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(v.waits, [2500]);
    assert.equal(sentTo(v, UPDATE_PATH).length, 1);

    // without --videos the materials are watched: a list that cannot be read is read again, and is "could not be checked" — not a success, not a side effect — when it stays so
    const gone = freshHeat();
    gone.listHook = afterWrite((s) => { s.materials[T3] = []; });
    const g = await go([...ARGS, '--execute'], gone);
    assert.equal(g.code, 1);
    assert.notEqual(item(g, T3).outcome, 'VERIFIED_SUCCESS');
    assert.notEqual(item(g, T3).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(g, T3).detail, /materialsKey \(the re-read does not carry it\)/);
    assert.deepEqual(g.waits, [2500, 4000, 6000]);
    assert.equal(sentTo(g, UPDATE_PATH).length, 1);
});

test('restore is empty on purpose (the compared value is a text of several fields): no restore entry, the note, and how to put the task back', async () => {
    const r = await go([...ARGS, '--execute'], freshHeat());
    const res = r.json();
    assert.deepEqual(res.restore, []);
    assert.ok(item(r, T3).restore === undefined || item(r, T3).restore === null);
    assert.match((res.notes ?? []).join(' '), /restorable: false/);
    assert.match(res.undo, /run qianchuan heat-edit again with what "task" shows/);
    assert.deepEqual([res.task.budgetYuan, res.task.durationHours], ['500', '2']);
    assert.equal((await go(ARGS, freshHeat())).json().undo, undefined, 'a preview wrote nothing');
});

test('STOPS: a login problem at the write is exit 77 with nothing after it; another shop than --expect-shop-id is exit 79 with nothing written', async () => {
    const login = await go([...ARGS, '--execute'], freshHeat({ write: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(sentTo(login, UPDATE_PATH).length, 1);
    assert.deepEqual(login.seen, [...READS, post(UPDATE_PATH)], 'nothing after the login stop');
    const other = await go([...ARGS, '--execute', '--expect-shop-id', OTHER_SHOP], freshHeat());
    assert.equal(other.code, 79);
    assert.equal(writesOf(other).length, 0);
    assert.equal(taskOf(other.state).budget, '50000000');
});

test('--videos: a video the task does not carry yet is asked of the video picker with the plan\'s 抖音号 — one that cannot be boosted BLOCKS; a video the task keeps is not asked', async () => {
    const start = () => freshHeat({ materials: { [T3]: [{ materialId: VID1, videoMaterial: { videoId: 'a' } }] } });
    const ok = await go([...BASE, '--videos', `${VID1},${MID_NEW}`, ...EXEC], start());
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.seen, [IDENTITY, ...READS, get(WHITELIST_PATH), ...VIDEO_READS, post(UPDATE_PATH), post(LIST_PATH)]);
    assert.equal(ok.state.materialBodies.length, 1);
    assert.deepEqual([ok.state.materialBodies[0].LegoMidList, ok.state.materialBodies[0].ObjectID, ok.state.materialBodies[0].AggregateAid], [[MID_NEW], AWEME, LIVE]);
    assert.deepEqual(ok.json().checks.videos, [{ materialId: MID_NEW, enable: true, reason: null, listed: true }]);
    assert.equal(item(ok, T3).outcome, 'VERIFIED_SUCCESS');
    noSecrets(ok);

    const cases = [
        [{ heat: { [MID_NEW]: { enable: false, reason: '素材审核未通过' } } }, /video #2 of --videos \(\S+\) cannot be boosted \(canMaterialHeat\.enable is false\): 素材审核未通过/],
        [{ heat: { [MID_NEW]: 'absent' } }, /video #2 of --videos \(\S+\) cannot be boosted \(the platform's answer has no entry for it\)/],
        [{ heat: { [MID_NEW]: null } }, /cannot be boosted \(its entry carries no canMaterialHeat\.enable\)/],
        [{ heatMode: 'error' }, /whether the 1 new video\(s\) of --videos can be boosted could not be read \(material list-optional was refused/],
    ];
    for (const [over, pattern] of cases) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...BASE, '--videos', `${VID1},${MID_NEW}`, ...extra], Object.assign(start(), over));
            assert.equal(item(r, T3).outcome, extra.length ? 'FAILED' : 'PREVIEW', String(pattern));
            assert.match(item(r, T3).detail, pattern);
            assert.equal(writesOf(r).length, 0, `nothing sent: ${pattern}`);
            assert.equal(r.code, extra.length ? 1 : 0);
        }
    }

    // removing a video adds none: the picker is not asked, whatever it would say of the one that stays
    const two = freshHeat({ materials: { [T3]: [{ materialId: VID1, videoMaterial: { videoId: 'a' } }, { materialId: MID_NEW, videoMaterial: { videoId: 'b' } }] }, heat: { [VID1]: { enable: false, reason: '投放中' } } });
    const less = await go([...BASE, '--videos', VID1, '--execute'], two);
    assert.equal(less.code, 0, less.err);
    assert.equal(less.state.materialBodies.length, 0);
    assert.deepEqual(less.seen, [...READS, post(UPDATE_PATH), post(LIST_PATH)]);
    assert.equal(item(less, T3).outcome, 'VERIFIED_SUCCESS');

    // a row list-optional names no 抖音号 for: asked without it, and said
    const noRoom = await go([...BASE, '--videos', `${VID1},${MID_NEW}`], Object.assign(start(), { noRooms: true }));
    assert.equal(noRoom.state.materialBodies[0].ObjectID, '0');
    assert.match(noRoom.json().warnings.join(' '), /抖音号 could not be read/);

    // a business refusal of the reads before the picker (the plan table's row, the whitelist) BLOCKS like the picker's own: nothing is sent, the picker is not asked, the run ends normally
    const before = [
        [{ rowMode: 'error' }, /could not be read \(the plan table's row \(list-required\) was refused: /],
        [{ whitelistMode: 'error' }, /could not be read \(get-whitelist was refused: /],
    ];
    for (const [over, pattern] of before) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...BASE, '--videos', `${VID1},${MID_NEW}`, ...extra], Object.assign(start(), over));
            assert.equal(item(r, T3).outcome, extra.length ? 'FAILED' : 'PREVIEW', String(pattern));
            assert.match(item(r, T3).detail, pattern);
            assert.equal(writesOf(r).length, 0, `nothing sent: ${pattern}`);
            assert.equal(r.state.materialBodies.length, 0, `the picker is not asked: ${pattern}`);
            assert.doesNotMatch(r.json().warnings.join(' '), /抖音号 could not be read/);
            assert.equal(r.code, extra.length ? 1 : 0);
        }
    }
});

test('--videos is compared with ALL the task\'s videos: naming only the healthy one removes the 调控失效 one; naming them all changes nothing', async () => {
    const mixed = () => freshHeat({ materials: { [T3]: [
        { materialId: VID1, videoMaterial: { videoId: 'ok' } },
        { materialId: '7400000000000000502', videoMaterial: { videoId: 'bad' }, hint: { text: '调控失效' } },
    ] } });
    const clean = await go([...BASE, '--videos', VID1, '--execute'], mixed());
    assert.equal(clean.code, 0, clean.err);
    assert.equal(writesOf(clean).length, 1);
    assert.deepEqual(JSON.parse(writesOf(clean)[0].body).Mids, [VID1]);
    assert.deepEqual([item(clean, T3).outcome, item(clean, T3).currentValue, item(clean, T3).observedValue],
        ['VERIFIED_SUCCESS', `budget 500 yuan, 2 h, videos ${VID1},7400000000000000502`, `budget 500 yuan, 2 h, videos ${VID1}`]);
    assert.equal(clean.state.materialBodies.length, 0, 'no video is added');
    const same = await go([...BASE, '--videos', `7400000000000000502,${VID1}`, '--execute'], mixed());
    assert.equal(item(same, T3).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(writesOf(same).length, 0);
});

test('the platform\'s words for single videos (data.failedReason) are shown: on a refusal (FAILED) and on an acknowledgement (not a success)', async () => {
    const start = () => freshHeat({ materials: { [T3]: [{ materialId: VID1, videoMaterial: { videoId: 'a' } }] } });
    const refused = start();
    refused.updateAnswer = () => ({ status_code: 40001, message: '部分视频不可追投', data: { failedReason: { [MID_NEW]: { reason: `视频 ${MID_NEW} 审核未通过` } } } });
    const r = await go([...BASE, '--videos', `${VID1},${MID_NEW}`, '--execute'], refused);
    assert.equal(r.code, 1);
    assert.equal(item(r, T3).outcome, 'FAILED');
    assert.deepEqual(r.json().failedVideos, [{ materialId: MID_NEW, reason: '视频 <digits> 审核未通过' }]);
    assert.deepEqual(r.waits, []);
    assert.equal(sentTo(r, UPDATE_PATH).length, 1);

    const acked = start();
    acked.updateAnswer = (body, apply) => { const out = apply(); out.data.failedReason = { [MID_NEW]: { reason: '素材状态不支持追投' } }; return out; };
    const a = await go([...BASE, '--videos', `${VID1},${MID_NEW}`, '--execute'], acked);
    assert.equal(a.code, 1);
    assert.notEqual(item(a, T3).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(a.json().failedVideos, [{ materialId: MID_NEW, reason: '素材状态不支持追投' }]);
    assert.equal(sentTo(a, UPDATE_PATH).length, 1);
});

test('控成本 · 直播间成交: the 5 × bid rule is the ACCOUNT\'s (get-whitelist) and is the page\'s floating-point test; the bid is never above the budget', async () => {
    const tight = (whitelist) => freshHeat({ tasks: { [LIVE]: [task({ budget: '10000000', bid: '5000000' })] }, materials: { [T1]: [{ materialId: VID1, videoMaterial: { videoId: 'a' } }] }, whitelist });
    const D = ['--id', LIVE, '--task', T1];
    // the flag off: a task of budget 100 / bid 50 is edited (here: its videos), as the page edits it
    const off = await go([...D, '--videos', `${VID1},${MID_NEW}`, '--execute'], tight({}));
    assert.equal(off.code, 0, off.err);
    assert.equal(off.state.whitelistReads, 1, 'read once, also for the video check');
    assert.equal(sentTo(off, UPDATE_PATH).length, 1);
    assert.equal(item(off, T1).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([off.json().checks.flags[QUOTA_FLAG], off.json().checks.fiveTimesBid], [null, 'not applied (the account flag is not on)']);
    const offFalse = await go([...D, '--budget', '120', '--execute'], tight({ [QUOTA_FLAG]: false }));
    assert.equal(item(offFalse, T1).outcome, 'VERIFIED_SUCCESS');
    // the flag on: the same task is blocked
    const on = await go([...D, '--videos', `${VID1},${MID_NEW}`, '--execute'], tight({ [QUOTA_FLAG]: true }));
    assert.equal(on.code, 1);
    assert.equal(writesOf(on).length, 0);
    assert.match(item(on, T1).detail, /the budget 100 yuan is below 5 × the bid 50 yuan/);
    assert.equal(on.json().checks.fiveTimesBid, 'applied');
    // the page's own arithmetic: 5 × 20.01 = 100.05000000000001 > 100.05
    const edge = await go([...D, '--budget', '100.05', '--bid', '20.01', '--execute'], freshHeat({ whitelist: { [QUOTA_FLAG]: true } }));
    assert.equal(edge.code, 1);
    assert.equal(writesOf(edge).length, 0);
    assert.match(item(edge, T1).detail, /the budget 100\.05 yuan is below 5 × the bid 20\.01 yuan/);
    const exact = await go([...D, '--budget', '100', '--bid', '20', '--execute'], freshHeat({ whitelist: { [QUOTA_FLAG]: true } }));
    assert.equal(exact.code, 0, exact.err);
    assert.equal(item(exact, T1).outcome, 'VERIFIED_SUCCESS');
    // the flag off: the bid above the budget is still the page's 「出价不能高于预算」
    const above = await go([...D, '--bid', '150', '--execute'], tight({}));
    assert.equal(above.code, 1);
    assert.equal(writesOf(above).length, 0);
    assert.match(item(above, T1).detail, /the bid 150 yuan is above the budget 100 yuan: the page refuses it \(出价不能高于预算\)/);
    // a whitelist that cannot be read stops the run: nothing is sent
    const broken = await go([...D, '--budget', '400', '--execute'], freshHeat({ whitelistMode: 'error' }));
    assert.notEqual(broken.code, 0);
    assert.equal(writesOf(broken).length, 0);
    // 放量 and 净成交ROI tasks have no bid: the whitelist is not asked
    const nb = await go([...ARGS, '--execute'], freshHeat());
    assert.equal(nb.state.whitelistReads, 0);
});

test('the row\'s 编辑任务 flag: an operation block WITHOUT "edit" BLOCKS (the row shows no icon); a row with no operation block at all is unknown — warned, and the platform decides', async () => {
    const without = () => { const ops = runningOps(); delete ops.edit; return { 2: { showStatus: 0, operation: ops } }; };
    const cases = [
        [ARGS, only(nobid({ assistTaskInfoMap: without() })), T3],
        [['--id', LIVE, '--task', T1, '--budget', '400'], only(task({ assistTaskInfoMap: without() })), T1],
        [[...NR_BASE, '--budget', '320'], netRoiState({ assistTaskInfoMap: without() }), T5],
    ];
    for (const [argv, state, id] of cases) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...argv, ...extra], state);
            assert.equal(item(r, id).outcome, extra.length ? 'FAILED' : 'PREVIEW');
            assert.match(item(r, id).detail, /the tab does not offer 编辑任务 for task \d+ \(assistTaskInfoMap\[2\]\.operation carries no "edit" flag\): nothing is sent/);
            assert.equal(writesOf(r).length, 0);
            assert.equal(r.code, extra.length ? 1 : 0);
        }
    }
    for (const [argv, state, id] of [
        [ARGS, only(nobid({ assistTaskInfoMap: undefined })), T3],
        [['--id', LIVE, '--task', T1, '--budget', '400'], only(task({ assistTaskInfoMap: undefined })), T1],
    ]) {
        const r = await go([...argv, '--execute'], state);
        assert.equal(r.code, 0, r.err);
        assert.match(r.json().warnings.join(' '), /carries no 编辑任务 flag \(assistTaskInfoMap\[2\]\.operation\.edit: the row carries no operation flags at all\)/);
        assert.equal(item(r, id).outcome, 'VERIFIED_SUCCESS');
    }
});

test('the list is asked for the ONE task (AssistTaskFilter.AssistTaskIDs, one page of 20), before the write and after it: a plan with 150 older tasks is not paged through', async () => {
    const older = Array.from({ length: 150 }, (_, i) => task({ id: `18000000000000${String(10000 + i)}`, name: `旧任务${i}`, adDeliveryType: 51, createTime: String(1795000200 + i) }));
    const state = freshHeat({ tasks: { [LIVE]: [...older, nobid({ createTime: '1795000050' })] } });
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, T3).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.seen, [...READS, post(UPDATE_PATH), post(LIST_PATH)]);
    assert.equal(state.lists.length, 2);
    for (const body of state.lists) {
        assert.deepEqual(body.Params.AdFilter.AssistTaskFilter, { PrimaryAID: LIVE, AssistTaskScene: 2, AssistTaskIDs: [T3] });
        assert.deepEqual(body.Params.PageParams, { Page: 1, PageSize: 20 });
        // as the other heat writes read: the 消耗 metric alone (WRITE_READ_METRICS), so a metric group the account is not shown cannot stop the read before the write or after it
        assert.deepEqual(body.Params.Metrics, ['stat_cost_for_roi2_assist']);
    }
    assert.deepEqual([r.json().listing.returned, r.json().listing.complete], [1, true]);
});

test('EVIDENCE: a request no capture shows is grade B whatever its kind — a changed video list, an Audience with CustomCrowdEnabled, the live-room material on 净成交ROI', async () => {
    const videos = await go(['--id', LIVE, '--task', T1, '--videos', `${VID1},${MID_NEW}`], freshHeat());
    assert.deepEqual([videos.json().evidence.grade, videos.json().evidence.seenOnTheWire], ['B', false]);
    assert.match(videos.json().evidence.basis, /NOT seen on the wire in this request: a changed video list/);
    const crowd = await go(['--id', LIVE, '--task', T1, '--budget', '350'], only(task({ audience: { gender: '2', district: 'all', customCrowdEnabled: 0, ecomGuestType: 0, audienceType: 2 } })));
    assert.deepEqual([crowd.json().evidence.grade, crowd.json().evidence.seenOnTheWire], ['B', false]);
    assert.match(crowd.json().evidence.basis, /an Audience that carries CustomCrowdEnabled/);
    assert.match(crowd.json().warnings.join(' '), /customCrowdEnabled 0: it is sent back as CustomCrowdEnabled 0.*not seen on the wire/);
    const room = await go([...NR_BASE, '--budget', '300'], netRoiState({}, { materials: { [T5]: [{ materialId: CID, roomMaterial: { roomId: '7300000000000000010' } }] } }));
    assert.deepEqual([room.json().evidence.grade, room.json().evidence.seenOnTheWire], ['B', false]);
    assert.match(room.json().evidence.basis, /the live-room material \(AggregateCids\) on a 净成交ROI task/);
    // what the captures show stays grade A
    const seen = await go(['--id', LIVE, '--task', T1, '--budget', '350'], freshHeat());
    assert.deepEqual([seen.json().evidence.grade, seen.json().evidence.seenOnTheWire], ['A', true]);
});

test('the help says what --videos takes, when the 5 × bid rule applies, and what the read-back watches', () => {
    assert.doesNotMatch(heatEdit.help, /deduplicated/);
    assert.match(heatEdit.help, /the same id twice,\s+the plan's id or the task's id is a usage error/);
    assert.match(heatEdit.help, /with the account flag live_r2_assist_task_material_heat_quota/);
    assert.match(heatEdit.help, /an operation block\s+that carries no "edit" flag/);
    assert.match(heatEdit.help, /CHANGED_WITH_SIDE_EFFECT \(exit 1\)/);
    assert.match(heatEdit.help, /"restore" is empty on purpose/);
});
