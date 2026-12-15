import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as heatBid from '../src/commands/qianchuan/heat-bid.mjs';
import { QUOTA_FLAG, bidBody, bidOption, bidState } from '../src/commands/qianchuan/heat-bid.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, BID_PATH, CONFIG_PATH, DETAIL_PATH, IDENTITY, LIST_PATH, LIVE, OTHER_SHOP, OTHER_TASK, OVERALL, PRODUCT, SHOP, T1, T2, T3, T4, WHITELIST_PATH, freshHeat, get, item, makeHeatGo,
    noSecrets, overallHeatConfig, post, sentTo, task, writesOf,
} from './qianchuan-heat-tasks-helpers.mjs';

// The write `qianchuan heat-bid`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page transport, and the request FIDELITY check — the body equals,
// literally, the one the 调控 tab's inline 出价 cell builds (uni-pmc as served 2026-11-25: AdDetailTabs~14 module 289602 @64406 → AdDetailTabs~26 @29544 → index~144 @10629: POST
// /ad/api/promotion/v1/batch_update_bid { updateBidInfos: [{ id: <task id as text>, value: <yuan × 100000> }] }, aavid and gfversion in the QUERY only, the request layer's signature headers).
// The fake answers only in shapes that code reads (the answer is read with batch_update_operation's parser); nothing of it was ever seen on the wire. Every id, name and number is made up.
// The fixture's T1 is a 控成本 直播间成交 task with a budget of 300 yuan and a bid of 30.

const go = makeHeatGo(heatBid, 'heat-bid');
const ARGS = ['--id', LIVE, '--task', T1];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const READS = [get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH), get(WHITELIST_PATH)];
const bidOf = (state, id = T1) => state.tasks[LIVE].find((tk) => tk.id === id).bid;
const only = (over) => freshHeat({ tasks: { [LIVE]: [task(over)] } });

test('the help says what it changes, the page\'s rules, how the answer is judged, and the four availability levels', () => {
    const help = heatBid.help;
    assert.match(help.split('\n')[0], /^dy qianchuan heat-bid — change the bid of a 控成本 素材追投 task \(直播间成交\) of a 推直播间 plan \(WRITE: a preview unless --execute\)$/);
    assert.match(help, /\{ updateBidInfos: \[\{ id: <task id>, value: <yuan × 100000> \}\] \} \(the cell's own conversion: 30\.5 yuan is 3050000\)/);
    assert.match(help, /the page's cell says 「修改成功」 from status_code alone, even when the item failed; this command judges status_code AND the item's flag/);
    assert.match(help, /the same validator as the create modal's, so no rule is left out/);
    assert.match(help, new RegExp(`account flag ${QUOTA_FLAG} on, 5 × the bid not above the budget`));
    assert.match(help, /\(3\) real execution authorized: NO; \(4\) really run and read back: NO/);
    assert.match(help, /Restore: the same command with --to <the value it read before> and --from <the value it wrote>/);
    for (const flag of ['--id', '--task', '--to', '--from', '--execute', '--out', '--aavid']) assert.ok(help.includes(flag), flag);
});

test('usage errors come first, before anything is made or sent: the page\'s own range and decimals among them', async () => {
    const cases = [
        [['--id', LIVE, '--task', T1], /--to is required/],
        [['--task', T1, '--to', '33'], /--id is required/],
        [['--id', LIVE, '--to', '33'], /--task is required/],
        [[...ARGS, '--to', '0.09'], /below 0\.1 yuan.*出价不能低于0\.1元/],
        [[...ARGS, '--to', '10000.01'], /above 10000 yuan.*出价不能高于10,000元/],
        [[...ARGS, '--to', '30.555'], /has 3 decimals; at most 2/],
        [[...ARGS, '--to', '-5'], /plain digits/],
        [[...ARGS, '--to', '3e1'], /plain digits/],
        [[...ARGS, '--to', '0'], /greater than 0|below 0\.1/],
        [[...ARGS, '--to', '33', '--from', 'x'], /--from must be plain digits/],
        [['--id', LIVE, '--task', `${T1},${T2}`, '--to', '33'], /at most 1/],
        [['--id', LIVE, '--task', LIVE, '--to', '33'], /--task is the plan's own id/],
        [[...ARGS, '--to', '33', '--transport', 'http'], /--transport http is not available for this write command/],
        [[...ARGS, '--to', '33', '--budget', '400'], /unknown option --budget/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeat(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, [], `nothing was asked: ${argv.join(' ')}`);
    }
});

test('a preview reads only (the plan, the configuration, the list of every status, the whitelist) and prints the request the inline cell would send', async () => {
    const state = freshHeat();
    const r = await go([...ARGS, '--to', '33'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, READS);
    assert.equal(writesOf(r).length, 0);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r).outcome, item(r).currentValue, item(r).desiredValue], ['PREVIEW', '30', '33']);
    assert.deepEqual(res.request, { method: 'POST', path: BID_PATH, query: { aavid: '<digits>', gfversion: '1.0.0.1' }, body: { updateBidInfos: [{ id: T1, value: 3300000 }] } });
    assert.deepEqual(res.requested, { yuan: '33', value: 3300000 });
    assert.deepEqual(res.rules, { budgetYuan: '300', notAboveBudget: true, quotaFlag: null, fiveTimesBid: 'not applied (the account flag is not on)' });
    assert.deepEqual(res.task, {
        id: T1, name: '测试追投任务A', status: { code: 0, group: 'running', name: '调控中', detail: null }, mode: { code: 0, name: '控成本追投' }, goal: '直播间成交', budgetYuan: '300', bidYuan: '30',
        editOperation: { editable: true, msg: null },
    });
    assert.equal(bidOf(state), '3000000', 'nothing changed');
    noSecrets(r);
});

test('REQUEST FIDELITY and a real change with the identity check: ONE batch_update_bid with the cell\'s body — the id as text, the value a number of 1/100000 yuan — then the list read back: VERIFIED_SUCCESS with a way back', async () => {
    const state = freshHeat();
    const r = await go([...ARGS, '--to', '33.5', ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, ...READS, post(BID_PATH), post(LIST_PATH)]);
    const [write] = writesOf(r);
    assert.equal(write.body, `{"updateBidInfos":[{"id":"${T1}","value":3350000}]}`);
    assert.deepEqual(write.query, { aavid: AAVID, gfversion: '1.0.0.1' });
    assert.ok(!write.body.includes(AAVID) && !write.body.includes(LIVE));
    assertSignedPost(write);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.deepEqual([item(r).outcome, item(r).observedValue], ['VERIFIED_SUCCESS', '33.5']);
    assert.match(item(r).detail, /Checked unchanged: name, smartBidType, goalCode, budgetYuan, ecpRoi2Goal/);
    assert.deepEqual(res.restore, [{ targetId: T1, to: '30', from: '33.5' }]);
    assert.equal(res.readBack.task.bidYuan, '33.5');
    assert.equal(bidOf(state), '3350000');
    assert.equal(sentTo(r, BID_PATH).length, 1);
    assert.deepEqual(r.waits, []);
    noSecrets(r);
});

test('the conversion is the cell\'s: yuan × 100000 exactly, a JSON number; the page\'s limits 0.1 and 10000', () => {
    for (const [yuan, units] of [['0.1', 10000], ['30.55', 3055000], ['30.5', 3050000], ['99.99', 9999000], ['10000', 1000000000], ['1', 100000]]) {
        assert.equal(bidOption(yuan, '--to').units, units, yuan);
        assert.deepEqual(bidBody(T1, units), { updateBidInfos: [{ id: T1, value: units }] });
    }
    assert.throws(() => bidBody(T1, 9999), TypeError);
    assert.throws(() => bidBody(1800000000000000301, 10000), TypeError);
    const row = { bidYuan: '30', name: 'n', mode: { code: 0 }, goal: { code: 169 }, budgetYuan: '300', ecpRoi2Goal: 0, status: { code: 0 } };
    assert.deepEqual(bidState(row), { value: '30', name: 'n', smartBidType: 0, goalCode: 169, budgetYuan: '300', ecpRoi2Goal: 0, statusCode: 0 });
    assert.deepEqual(bidState({ bidYuan: null, name: null, mode: { code: null }, goal: { code: null }, budgetYuan: null, ecpRoi2Goal: null, status: { code: null } }),
        { value: '(no bid)', name: null, smartBidType: null, goalCode: null, budgetYuan: null, ecpRoi2Goal: null, statusCode: null }, 'never undefined: every watched field can be compared');
});

test('THE MATRIX — refused with flag false although status_code is 0: FAILED with the platform\'s words, not the page\'s 「修改成功」, no wait; refused with status_code ≠ 0: FAILED; each sent once', async () => {
    const flagged = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ write: 'flagfalse' }));
    assert.equal(flagged.code, 1);
    assert.equal(item(flagged).outcome, 'FAILED');
    assert.match(item(flagged).detail, /^任务状态不允许操作/);
    assert.deepEqual(flagged.waits, []);
    assert.equal(sentTo(flagged, BID_PATH).length, 1);
    const refuse = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ write: 'refuse' }));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.match(item(refuse).detail, /status_code 40001 — 操作失败 <digits>/);
    assert.equal(sentTo(refuse, BID_PATH).length, 1, 'never retried');
    noSecrets(refuse);
});

test('THE MATRIX — a lost or empty answer after the platform applied it: OBSERVED_DESIRED_STATE, never re-sent; a wall is 76 and nothing is read after it; the login words are 77', async () => {
    for (const write of ['lost', 'empty']) {
        const state = freshHeat({ write });
        const r = await go([...ARGS, '--to', '33', '--execute'], state);
        assert.equal(bidOf(state), '3300000', write);
        assert.equal(r.code, 1, write);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.equal(sentTo(r, BID_PATH).length, 1, write);
        assert.match(r.json().next, /the bid may or may not have changed\. Nothing was retried/);
    }
    const wall = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.deepEqual(wall.seen, [...READS, post(BID_PATH)]);
    const login = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ write: 'login' }));
    assert.equal(login.code, 77);
});

test('the read-back is patient and only reads: a lag is waited out; an ignored write ends ACCEPTED_UNVERIFIED after four reads; an answer naming another object is only observed; a moved budget is a side effect', async () => {
    const lag = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ lagReads: 2 }));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lag.waits, [2500, 4000]);
    assert.equal(lag.json().readBack.reads, 3);
    const ignored = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.equal(sentTo(ignored, BID_PATH).length, 1);
    const stranger = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ write: 'stranger' }));
    assert.equal(item(stranger).outcome, 'OBSERVED_DESIRED_STATE');
    const side = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ sideEffect: true }));
    assert.equal(item(side).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side).detail, /budgetYuan: 300 -> 400/);
});

test('BLOCKS — nothing is sent, in a preview and in a run: not the plan\'s task, deleted, ended, a 放量 task, a 支付ROI task, no bid, editing disabled, no budget', async () => {
    const cases = [
        [['--id', LIVE, '--task', OTHER_TASK, '--to', '33'], freshHeat(), /is not in plan <digits>'s 素材追投 task list as read now \(every status, the deleted ones included\): another plan's task, or not listed yet; nothing was sent — read qianchuan heat-tasks --id <the plan> --status all-including-deleted again shortly/],
        [[...ARGS, '--to', '33'], only({ adDeliveryType: 4 }), /reads as deleted/],
        [['--id', LIVE, '--task', T4, '--to', '33'], freshHeat(), /reads 调控结束: this tool does not change a task that is over/],
        [['--id', LIVE, '--task', T3, '--to', '33'], freshHeat(), /is not a 控成本追投 task \(smartBidType 7\)/],
        [['--id', LIVE, '--task', T2, '--to', '33'], freshHeat(), /goal is 支付ROI: only a 直播间成交 task has a bid/],
        [[...ARGS, '--to', '33'], only({ bid: '' }), /carries no bid: the tab's 出价 cell shows "-"/],
        [[...ARGS, '--to', '33'], only({ operation: { editOperation: { editable: false, msg: '任务审核中，暂不支持修改' } } }), /disables the edits .*the platform's msg: 任务审核中，暂不支持修改/],
        [[...ARGS, '--to', '33'], only({ budget: null }), /carries no budget, so the page's rule 「出价不能高于预算」 cannot be checked/],
    ];
    for (const [argv, state, pattern] of cases) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...argv, ...extra], state);
            const it = r.json().items[0];
            assert.equal(it.outcome, extra.length ? 'FAILED' : 'PREVIEW', String(pattern));
            assert.match(it.detail, pattern);
            assert.equal(writesOf(r).length, 0, `nothing sent: ${pattern}`);
        }
    }
});

test('the page\'s budget rules: not above the task\'s budget; 5 × the bid not above it only when the account flag is on (off or absent: not applied, as the page reads it)', async () => {
    const above = await go([...ARGS, '--to', '300.01', '--execute'], freshHeat());
    assert.equal(item(above).outcome, 'FAILED');
    assert.match(item(above).detail, /above the task's budget 300: the page refuses it \(「出价不能高于预算」\)/);
    assert.equal(writesOf(above).length, 0);
    const equal = await go([...ARGS, '--to', '300', '--execute'], freshHeat());
    assert.equal(item(equal).outcome, 'VERIFIED_SUCCESS', 'a bid equal to the budget passes `Number(bid) > Number(budget)`');
    const five = await go([...ARGS, '--to', '60.01', '--execute'], freshHeat({ whitelist: { [QUOTA_FLAG]: true } }));
    assert.equal(item(five).outcome, 'FAILED');
    assert.match(item(five).detail, /the budget 300 yuan is below 5 × the bid 60\.01 yuan: with the account's flag live_r2_assist_task_material_heat_quota the page blocks it .*预算建议高于5倍出价/);
    assert.deepEqual(five.json().rules, { budgetYuan: '300', notAboveBudget: true, quotaFlag: true, fiveTimesBid: false });
    assert.equal(writesOf(five).length, 0);
    const fiveOk = await go([...ARGS, '--to', '60', '--execute'], freshHeat({ whitelist: { [QUOTA_FLAG]: true } }));
    assert.equal(item(fiveOk).outcome, 'VERIFIED_SUCCESS');
    assert.equal(fiveOk.json().rules.fiveTimesBid, true);
    for (const whitelist of [{ [QUOTA_FLAG]: false }, {}]) {
        const off = await go([...ARGS, '--to', '200', '--execute'], freshHeat({ whitelist }));
        assert.equal(item(off).outcome, 'VERIFIED_SUCCESS', JSON.stringify(whitelist));
        assert.equal(off.json().rules.fiveTimesBid, 'not applied (the account flag is not on)');
    }
    const broken = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ whitelistMode: 'error' }));
    assert.equal(broken.code, 1, 'the whitelist cannot be read: the 5 × rule cannot be decided, the run stops before any write');
    assert.equal(writesOf(broken).length, 0);
});

test('a task that already has the bid needs nothing (NO_CHANGE_NEEDED) — even with its edits disabled; an editOperation the row does not carry is said and the write goes out', async () => {
    const same = await go([...ARGS, '--to', '30.00', '--execute'], only({ operation: { editOperation: { editable: false, msg: '审核中' } } }));
    assert.equal(same.code, 0, same.err);
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(writesOf(same).length, 0);
    const unknown = await go([...ARGS, '--to', '33', '--execute'], only({ operation: undefined }));
    assert.equal(unknown.code, 0, unknown.err);
    assert.match(unknown.err, /carries no editOperation: whether the tab lets its cells be edited is unknown; the platform decides/);
    assert.equal(sentTo(unknown, BID_PATH).length, 1);
});

test('--from is the bid approved NOW: re-read immediately before the write; a bid that no longer reads it, or changed between the read and the send, is STATE_CONFLICT and nothing is sent', async () => {
    const ok = await go([...ARGS, '--to', '33', '--from', '30', '--execute'], freshHeat());
    assert.equal(item(ok).outcome, 'VERIFIED_SUCCESS');
    assert.equal(sentTo(ok, LIST_PATH).length, 3, 'the state read, the re-read before the write, the read-back');
    const stale = await go([...ARGS, '--to', '33', '--from', '31', '--execute'], freshHeat());
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.equal(writesOf(stale).length, 0);
    const moved = await go([...ARGS, '--to', '33', '--from', '30', '--execute'], freshHeat({ listHook: (n, state) => { if (n === 2) state.tasks[LIVE][0].bid = '3100000'; } }));
    assert.equal(item(moved).outcome, 'STATE_CONFLICT');
    assert.match(item(moved).detail, /approved 30, now 31/);
    assert.equal(writesOf(moved).length, 0);
});

test('the plan must be a 推直播间 plan (NOT_MODELLED otherwise, only its detail read); a 乘方推直播间 plan reads its tasks with the 乘方 module and previews the body captured on the 乘方 detail page (2026-12-15); another login is 79 and nothing else is sent', async () => {
    const r = await go(['--id', PRODUCT, '--task', T1, '--to', '33', '--execute'], freshHeat());
    assert.equal(r.code, 1);
    assert.match(r.err, /NOT_MODELLED/);
    assert.deepEqual(r.seen, [get(DETAIL_PATH)]);
    const ov = await go(['--id', OVERALL, '--task', T1, '--to', '33'], freshHeat({ configMode: overallHeatConfig, tasks: { [OVERALL]: [task({ id: T1 })] } }));
    assert.equal(ov.code, 0, ov.err);
    assert.equal(item(ov).outcome, 'PREVIEW');
    assert.deepEqual(JSON.parse(sentTo(ov, CONFIG_PATH)[0].body), { ModuleId: '7600300037932597298' });
    assert.equal(Object.hasOwn(JSON.parse(sentTo(ov, LIST_PATH)[0].body), '_origin_ajax_'), false);
    assert.deepEqual(ov.json().request.body, { updateBidInfos: [{ id: T1, value: 3300000 }] }, 'the body captured on the 乘方 detail page has this shape');
    const other = await go([...ARGS, '--to', '33', ...EXEC], freshHeat({ shop: OTHER_SHOP }));
    assert.equal(other.code, 79);
    assert.deepEqual(other.seen, [IDENTITY]);
});

// ---- the review of 2026-11-25 (round 2): the probe scenarios as tests ------------------------------------------------------------------------------------------------------------

test('P4 — the 5 × rule in the page\'s own floating-point arithmetic: bid 20.01 against a budget of 100.05 is refused (5 × 20.01 = 100.05000000000001), 20 against 100 passes; the budget rule likewise', async () => {
    const flag = { whitelist: { [QUOTA_FLAG]: true } };
    const blocked = await go([...ARGS, '--to', '20.01', '--execute'], freshHeat({ ...flag, tasks: { [LIVE]: [task({ budget: '10005000', bid: '1500000' })] } }));
    assert.equal(item(blocked).outcome, 'FAILED');
    assert.match(item(blocked).detail, /the budget 100\.05 yuan is below 5 × the bid 20\.01 yuan/);
    assert.equal(blocked.json().rules.fiveTimesBid, false);
    assert.equal(writesOf(blocked).length, 0);
    const edge = await go([...ARGS, '--to', '20', '--execute'], freshHeat({ ...flag, tasks: { [LIVE]: [task({ budget: '10000000', bid: '1500000' })] } }));
    assert.equal(item(edge).outcome, 'VERIFIED_SUCCESS', '5 × 20 is not above 100');
    assert.equal(edge.json().rules.fiveTimesBid, true);
});

test('P2 / P7 for the bid: a listed row that is not a 素材追投 task as the tab knows one is BLOCKED; a task not listed says what is known', async () => {
    const OTHER_PLAN = '1000000000000000299';
    const s = freshHeat({ tasks: { [LIVE]: [task({ id: OTHER_PLAN })] }, materials: { [OTHER_PLAN]: null } });
    const r = await go(['--id', LIVE, '--task', OTHER_PLAN, '--to', '33', '--execute'], s);
    assert.equal(item(r, OTHER_PLAN).outcome, 'FAILED');
    assert.match(item(r, OTHER_PLAN).detail, /is not a 素材追投 task as the tab knows one/);
    assert.equal(writesOf(r).length, 0);
    const lag = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ totalMode: 'over' }));
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS', 'a lagging total does not stop a target the listing holds');
    assert.doesNotMatch(JSON.stringify(r.json()), /not this plan's task/);
});

/** A configuration that no longer lists the 净成交 ROI metric (one of heat-tasks' DEFAULT_METRICS): a write's reads ask for the 消耗 metric alone and must not depend on it. */
const withoutNetRoi = (conf) => {
    for (const g of conf.data.ModuleInfo.DataSetInfo.DataSetGroupInfos) g.MetricOrDimension = g.MetricOrDimension.filter((m) => m.Name !== 'total_prepay_and_pay_settle_roi2_1h_assist');
};
const listBodiesOf = (r) => sentTo(r, LIST_PATH).map((s) => JSON.parse(s.body));
/** A plan with more tasks than ten pages of 100 hold, the target the oldest of them (the last row of the whole table). */
const crowded = (target) => [...Array.from({ length: 1005 }, (_, i) => task({ id: String(1800000000000010000n + BigInt(i)), name: `历史任务${i}` })), target];

// ---- the audit of 2026-12-14 ---------------------------------------------------------------------------------------------------------------------------------------------------------

test('the state, the re-read before the write and the read-back are asked for THIS task alone (AssistTaskIDs, one page of 20, the 消耗 metric only): a plan with more than 1000 tasks is one read each', async () => {
    const state = freshHeat({ tasks: { [LIVE]: crowded(task()) } });
    const preview = await go([...ARGS, '--to', '33'], state);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).blocked, false);
    assert.equal(sentTo(preview, LIST_PATH).length, 1, 'one list read, not ten pages');
    const r = await go([...ARGS, '--to', '33', '--from', '30', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const bodies = listBodiesOf(r);
    assert.equal(bodies.length, 3, 'the state read, the re-read before the write, the read-back');
    for (const b of bodies) {
        assert.deepEqual(b.Params.AdFilter.AssistTaskFilter, { PrimaryAID: LIVE, AssistTaskScene: 2, AssistTaskIDs: [T1] });
        assert.equal(b.Params.AdFilter.AdStatusFilterType, 30);
        assert.deepEqual(b.Params.PageParams, { Page: 1, PageSize: 20 });
        assert.deepEqual(b.Params.Metrics, ['stat_cost_for_roi2_assist']);
    }
    assert.deepEqual([r.json().listing.total, r.json().listing.returned, r.json().listing.complete], [1, 1, true]);
    assert.equal(bidOf(state), '3300000');
    const other = await go(['--id', LIVE, '--task', OTHER_TASK, '--to', '33', '--execute'], state);
    assert.match(item(other, OTHER_TASK).detail, /is not in plan <digits>'s 素材追投 task list as read now/);
    assert.equal(writesOf(other).length, 0);
});

test('a configuration that does not list the 净成交 ROI metric does not stop the bid change: its reads ask for the 消耗 metric alone', async () => {
    const preview = await go([...ARGS, '--to', '33'], freshHeat({ configMutate: withoutNetRoi }));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'PREVIEW');
    const r = await go([...ARGS, '--to', '33', '--execute'], freshHeat({ configMutate: withoutNetRoi }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});
