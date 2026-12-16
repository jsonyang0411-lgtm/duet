import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as heatStart from '../src/commands/qianchuan/heat-start.mjs';
import { failedVideosOf, observeHeatStart, parseCreateAnswer } from '../src/commands/qianchuan/heat-start.mjs';
import { VIDEO_OPTIONAL_MODULES, audienceBackModel, audienceForBody, audienceForPrecheck, liveOptionalModules, parseAudience } from '../src/commands/qianchuan/heat-common.mjs';
import { liveBody } from '../src/commands/qianchuan/live-common.mjs';
import { beijingDate } from '../src/read.mjs';
import {
    AAVID, AWEME, CAT1, CID, CREATE_PATH, DETAIL_PATH, EXISTS_PATH, FAN1, FAN2, IDENTITY_PATH, L, LIMIT_PATH, LIST_PATH, MATERIAL_PATH, N, OPTIONAL_PATH, OTHER_SHOP, P, PRECHECK_PATH,
    QUOTA_PATH, SHOP, SUGGEST_PATH, TEXT_PATH, V1, V2, WHITELIST_PATH, CONFIG_PATH, DELETED, assertSignedPost, freshHeat, item, makeHeatGo, noSecrets, openEntry, plan, raw, rowSearches, sentTo, taskReads, writesOf,
    ROI_SUGGEST_PATH, SHOPS_PATH, GSHOP1, GSHOP2,
} from './qianchuan-heat-helpers.mjs';
import { overallHeatConfig } from './qianchuan-heat-tasks-helpers.mjs';

// The write `qianchuan heat-start` (素材追投 on a 推直播间 plan): the request FIDELITY — each body the command builds equals, literally and in key order, the one derived from the plan table's own
// code (uni-pmc as served 2026-11-25: the modal's submit index~160 @23658 → wrapper index~144 @58455) —, the page's validators at their boundaries, every block (nothing sent), the write
// matrix of test/write-reference.test.mjs against a fake platform behind the real page transport, and the read-back through the REAL task-list reader (heat-tasks-common.mjs readHeatTasks)
// against the heat-tasks fake (qianchuan-heat-tasks-helpers.mjs, delegated to by qianchuan-heat-helpers.mjs). The fake
// answers only in shapes the page's code reads; NOTHING of it was ever seen on the wire. Every id, name and number is made up.

const go = makeHeatGo();
const NAME = '测试素材追投';
// 放量追投 is a TASK mode; the plan is a 控成本 plan (L): a 放量 plan's row carries no 素材追投 entry (the page asks module 30 in a 控成本 view only), so it is blocked (see its own test)
const NOBID = ['--id', L, '--mode', 'nobid', '--material', 'live', '--budget', '123.45', '--duration', '1.5', '--name', NAME];
const CUSTOM = ['--id', L, '--mode', 'custom', '--goal', 'deal', '--material', 'live', '--budget', '300', '--bid', '30', '--name', NAME];
const AUDIENCE = ['--gender', 'female', '--age', '31-40,24-30', '--fan-accounts', `${FAN1},${FAN2}`, '--fan-categories', CAT1, '--fan-behaviors', 'LIVE_WATCH,FOLLOWED_USER', '--fan-days', '30', '--exclude-own-fans'];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const today = () => beijingDate(0);
const get = (p) => `GET ${p}`;
const post = (p) => `POST ${p}`;
const ROW_READS = [get(DETAIL_PATH), get(WHITELIST_PATH), post(LIST_PATH), post(OPTIONAL_PATH)];
const NAME_READS = [get(TEXT_PATH), post(EXISTS_PATH)];
/** The read-back's requests: the baseline (the column configuration, then the task list — today, every status) and one list read after the write. */
const BASELINE = [post(CONFIG_PATH), post(LIST_PATH)];
const AFTER = [post(LIST_PATH)];
const with_ = (argv, flag, value) => { const i = argv.indexOf(flag); const out = [...argv]; if (value === undefined) out.splice(i, 2); else out[i + 1] = value; return out; };

const BODY_NOBID_LIVE = { MarGoal: 2, PrimaryAID: L, Scene: 2, SmartBidType: 7, AggregateCids: [CID], Budget: 12345000, Duration: 5400, Name: NAME };
const BODY_NOBID_VIDEOS = { MarGoal: 2, PrimaryAID: L, Scene: 2, SmartBidType: 7, Mids: [V1, V2], VideoLegoMids: [V1, V2], Budget: 12345000, Duration: 5400, Name: NAME };
const AUDIENCE_SENT = {
    District: 'all', QcLimitedRegion: 1, Gender: 2, Age: [3, 4], AwemeFanCategories: [CAT1], AwemeFanAccounts: [FAN1, FAN2], AwemeFanBehaviors: [1, 5], AwemeFanTimeScope: 2, EcomGuestType: 0,
    OwnAwemeNumber: AWEME,
};
const BODY_CUSTOM_AUDIENCE = {
    MarGoal: 2, PrimaryAID: L, Scene: 2, SmartBidType: 0, Mids: [V1], VideoLegoMids: [V1], ExternalAction: 169, DeepExternalAction: 0, Budget: 30000000, Bid: 3000000, Name: NAME, Audience: AUDIENCE_SENT,
};
const BODY_CUSTOM_LIVE = { MarGoal: 2, PrimaryAID: L, Scene: 2, SmartBidType: 0, AggregateCids: [CID], ExternalAction: 169, DeepExternalAction: 0, Budget: 30000000, Bid: 3000000, Name: NAME };
/** The list-optional modules of the live table for this fake's flags (heat-common.mjs liveOptionalModules; index~163 @40613). */
const MODULES_CUSTOM = [22, 28, 29, 34, 50, 9, 17, 18, 25, 37, 38, 40, 42, 43, 24, 41, 54, 55, 32, 35, 30, 21, 36];
const MODULES_NOBID = [22, 50, 9, 17, 18, 25, 37, 38, 40, 42, 43, 24, 41, 54, 55, 33];

/** The one create sent, checked literally: path, the account in the query only, the body text in the page's key order, the request layer's signature. */
function assertCreate(r, expected) {
    const sent = writesOf(r);
    assert.equal(sent.length, 1, 'exactly one create');
    const [create] = sent;
    assert.equal(create.method, 'POST');
    assert.equal(create.path, '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task');
    assert.deepEqual(create.query, { aavid: AAVID, gfversion: '1.0.0.1' }, 'the account is in the query');
    assert.equal(create.body, JSON.stringify(expected), 'the body, literally, keys in the page\'s order');
    assert.ok(!create.body.includes(AAVID), 'a plan-table write names the account once, in the query only');
    assertSignedPost(create);
}

test('the help names the platform function, what it spends (a DAILY budget for custom), the four availability levels, evidence B, roi not built and the way back', () => {
    const help = heatStart.help;
    assert.match(help.split('\n')[0], /^dy qianchuan heat-start — create a 素材追投 task on a 推直播间 plan \(WRITE: a preview unless --execute\)$/);
    assert.match(help, /Platform function: the plan table's 调控工具 → 「素材\/人群追投」 → 创建/);
    assert.match(help, /This SPENDS MONEY/);
    assert.match(help, /a DAILY budget — the task keeps spending up to it EVERY DAY until it is ended/);
    assert.match(help, /With --mode custom it is a DAILY budget with no end date/);
    assert.match(help, /\(1\) registered and previewable; \(2\) .*OFFLINE.*\(3\) real execution: NOT authorized; \(4\) never run against the real platform/s);
    assert.match(help, /Evidence grade B/);
    assert.match(help, /支付ROI is NOT built/);
    assert.match(help, /net-roi 净成交ROI/);
    assert.match(help, /The way back: ending the task is a separate command, qianchuan heat-stop --id <plan> --task <task id> \(结束调控/);
    assert.match(help, /today's, every status \(AdStatusFilterType 30\); a listing that is not complete — before or after the write — confirms nothing/);
    assert.doesNotMatch(help, /to be ended in the page/);
    assert.match(help, /do NOT run this command again first — a second run\s+creates a second task/);
    assert.match(help, /http is refused for this command/);
    for (const flag of ['--id', '--mode', '--goal', '--material', '--videos', '--budget', '--duration', '--bid', '--roi', '--name', '--gender', '--age', '--fan-accounts', '--fan-categories', '--fan-behaviors', '--fan-days', '--exclude-own-fans', '--new-customers', '--guest-shop', '--execute', '--expect-shop-id', '--out', '--aavid']) {
        assert.ok(help.includes(flag), flag);
        if (!['--execute', '--expect-shop-id'].includes(flag)) assert.ok(Object.hasOwn(heatStart.options, flag.slice(2)), `option ${flag}`);
    }
});

test('usage errors come first and before anything is made or sent', async () => {
    const twentyOne = Array.from({ length: 21 }, (_, i) => String(7400000000000000600n + BigInt(i))).join(',');
    const thirtyOne = Array.from({ length: 31 }, (_, i) => String(7500000000000000700n + BigInt(i))).join(',');
    const cases = [
        [[], /--id is required/],
        [['--id', L], /--mode is required.*no default for what spends money differently/],
        [with_(NOBID, '--mode', 'fast'), /--mode must be nobid or custom/],
        [with_(CUSTOM, '--goal'), /--goal is required/],
        [with_(CUSTOM, '--goal', 'roi'), /--goal roi is ambiguous: use --goal net-roi/],
        [with_(with_(CUSTOM, '--goal', 'net-roi'), '--bid'), /--roi is required with --goal net-roi/],
        [[...with_(with_(CUSTOM, '--goal', 'net-roi'), '--bid'), '--roi', '0'], /outside 0\.01 to 100/],
        [[...with_(with_(CUSTOM, '--goal', 'net-roi'), '--bid'), '--roi', '100.01'], /outside 0\.01 to 100/],
        [[...with_(with_(CUSTOM, '--goal', 'net-roi'), '--bid'), '--roi', '1.234'], /at most two decimals/],
        [[...with_(CUSTOM, '--goal', 'net-roi'), '--roi', '3'], /--bid goes with --goal deal only: a 净成交ROI task has an ROI goal/],
        [[...CUSTOM, '--roi', '3'], /--roi goes with --mode custom --goal net-roi only/],
        [[...CUSTOM, '--new-customers', 'brand'], /--new-customers brand is not built/],
        [[...CUSTOM, '--new-customers', 'all'], /--new-customers must be shop/],
        [[...CUSTOM, '--guest-shop', GSHOP1], /--guest-shop goes with --new-customers shop only/],
        [[...NOBID, '--new-customers', 'shop'], /the audience \(定向人群\) goes with --mode custom only/],
        [with_(CUSTOM, '--goal', 'gmv'), /--goal must be deal/],
        [[...NOBID, '--goal', 'deal'], /--goal goes with --mode custom only/],
        [with_(NOBID, '--material'), /--material is required/],
        [with_(NOBID, '--material', 'image'), /--material must be live or video/],
        [with_(NOBID, '--material', 'video'), /--videos is required with --material video/],
        [[...NOBID, '--videos', V1], /--videos goes with --material video only/],
        [[...with_(NOBID, '--material', 'video'), '--videos', twentyOne], /names 21 videos: at most 20/],
        [[...with_(NOBID, '--material', 'video'), '--videos', `${V1},${V1}`], /the same id twice/],
        [[...with_(NOBID, '--material', 'video'), '--videos', 'abc'], /not an id/],
        [with_(NOBID, '--budget'), /--budget is required: the 调控总预算: a TOTAL budget/],
        [with_(CUSTOM, '--budget'), /--budget is required: the 调控日预算: a DAILY budget/],
        [with_(NOBID, '--budget', '99.99'), /below 100 yuan/],
        [with_(NOBID, '--budget', '100.001'), /decimals/],
        [with_(NOBID, '--budget', '1e3'), /plain digits/],
        [with_(NOBID, '--duration'), /--duration is required/],
        [with_(NOBID, '--duration', '0.25'), /whole or half hours/],
        [with_(NOBID, '--duration', '24.5'), /between 0.5 and 24 hours/],
        [with_(NOBID, '--duration', '0'), /between 0.5 and 24 hours/],
        [[...NOBID, '--bid', '30'], /--bid goes with --mode custom --goal deal only/],
        [[...CUSTOM, '--duration', '2'], /--duration goes with --mode nobid only: 控成本追投 has no duration — its budget is a DAILY budget/],
        [with_(CUSTOM, '--bid'), /--bid is required with --goal deal/],
        [with_(CUSTOM, '--bid', '0.09'), /below 0\.1 yuan/],
        [with_(CUSTOM, '--bid', '10000.01'), /above 10000 yuan/],
        [with_(CUSTOM, '--bid', '300.01'), /--bid 300\.01 is above --budget 300.*出价不能高于预算/],
        [with_(CUSTOM, '--bid', '1.234'), /decimals/],
        [with_(NOBID, '--name'), /--name is required.*素材追投/],
        [with_(NOBID, '--name', ''), /--name is empty|--name is required/],
        [with_(NOBID, '--name', ' x'), /leading or trailing spaces/],
        [with_(NOBID, '--name', '追投😀'), /emoji/],
        [with_(NOBID, '--name', '中'.repeat(51)), /weighted length 102/],
        [[...NOBID, '--gender', 'female'], /--gender: the audience \(定向人群\) goes with --mode custom only/],
        [[...NOBID, '--exclude-own-fans'], /the audience \(定向人群\) goes with --mode custom only/],
        [[...CUSTOM, '--gender', 'other'], /--gender must be male or female/],
        [[...CUSTOM, '--age', '18-25'], /is not a band of the panel/],
        [[...CUSTOM, '--age', '18-23,18-23'], /the same band twice/],
        [[...CUSTOM, '--fan-behaviors', 'LIVE_WATCH'], /go with --fan-accounts and \/ or --fan-categories/],
        [[...CUSTOM, '--fan-days', '30'], /go with --fan-accounts/],
        [[...CUSTOM, '--fan-accounts', FAN1], /--fan-behaviors is required.*请至少选择一个达人场景/],
        [[...CUSTOM, '--fan-accounts', FAN1, '--fan-behaviors', 'LIVE_WATCH'], /--fan-days is required/],
        [[...CUSTOM, '--fan-accounts', FAN1, '--fan-behaviors', 'WATCHING', '--fan-days', '30'], /is not a behaviour of the panel/],
        [[...CUSTOM, '--fan-accounts', FAN1, '--fan-behaviors', 'LIVE_WATCH', '--fan-days', '45'], /--fan-days must be 15, 30 or 60/],
        [[...CUSTOM, '--fan-accounts', FAN1, '--fan-behaviors', 'FOLLOWED_USER', '--fan-days', '30'], /must be 15 when FOLLOWED_USER is the only behaviour/],
        [[...CUSTOM, '--fan-accounts', thirtyOne, '--fan-behaviors', 'LIVE_WATCH', '--fan-days', '30'], /31 targets: at most 30 together/],
        [[...CUSTOM, '--fan-accounts', FAN1, '--fan-categories', FAN1, '--fan-behaviors', 'LIVE_WATCH', '--fan-days', '30'], /both as a fan account and as a fan category/],
        [[...NOBID, '--aavid', 'abc'], /--aavid must be digits/],
        [[...NOBID, '--transport', 'http'], /--transport http is not available for this write command/],
        [[...NOBID, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], /--out/],
        [[...NOBID, '--bogus'], /unknown option --bogus/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeat(), { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, [], `nothing was asked: ${argv.join(' ')}`);
        assert.equal(r.out, '', 'nothing on stdout');
    }
});

test('a preview makes reads only — the plan, the flags, the row (list-required, then list-optional) and the two name checks — writes nothing and prints the page\'s request', async () => {
    const state = freshHeat();
    const r = await go(NOBID, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...ROW_READS, ...NAME_READS]);
    assert.ok(r.factory.sent.every((s) => s.method === 'GET' || s.path !== CREATE_PATH));
    assert.equal(writesOf(r).length, 0);
    assert.equal(state.bodies.length, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.equal(item(r, L).outcome, 'PREVIEW');
    assert.match(item(r, L).detail, /will create a 素材追投 task \(放量追投\) on plan 1000000000000000201 for 直播间画面: a TOTAL budget of 123\.45 yuan within 1\.5 hour\(s\)/);
    assert.deepEqual(res.request.query, { aavid: '<digits>', gfversion: '1.0.0.1' });
    assert.deepEqual(Object.keys(res.request.body), Object.keys(BODY_NOBID_LIVE), 'the printed body has the sent body\'s keys in its order (long digit runs are masked in print)');
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.equal(res.taskListBefore, undefined, 'a preview reads no baseline of the task list');
    assert.equal(taskReads(r).length, 0);
    assert.equal(sentTo(r, CONFIG_PATH).length, 0);
    assert.deepEqual(res.restore, []);
    assert.equal(res.undo, undefined);
    noSecrets(r);
});

test('FIDELITY 1 — 放量追投 (a task on a 控成本 plan) on the live-room picture: { MarGoal, PrimaryAID, Scene 2, SmartBidType 7, AggregateCids [the row\'s aggregateCid as text], Budget, Duration, Name }, after the page\'s reads', async () => {
    const r = await go([...NOBID, ...EXEC], freshHeat());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [get(IDENTITY_PATH), ...ROW_READS, ...NAME_READS, ...BASELINE, post(CREATE_PATH), ...AFTER]);
    assertCreate(r, BODY_NOBID_LIVE);
    // the row as the table reads it: its own search, needRequestOptional true; then list-optional with the session and the live 放量 modules
    const [list] = rowSearches(r);
    assert.equal(list.body, JSON.stringify({ ...liveBody({ aavid: AAVID, smartBidType: 0, start: today(), end: today(), page: 1, pageSize: 10, search: L, searchType: 1 }), needRequestOptional: true }));
    assert.equal(JSON.parse(list.body).needRequestOptional, true);
    assert.equal(sentTo(r, OPTIONAL_PATH)[0].body, JSON.stringify({ _origin_ajax_: 1, SessionID: 'fake-session-id', ListAdsModules: MODULES_CUSTOM, aavid: AAVID }), 'the plan\'s own view (控成本) decides the modules, not the task\'s mode');
    assert.deepEqual(sentTo(r, TEXT_PATH)[0].query, { text: NAME, aavid: AAVID, gfversion: '1.0.0.1' });
    assert.deepEqual(JSON.parse(sentTo(r, EXISTS_PATH)[0].body), { name: NAME });
    for (const p of [LIMIT_PATH, SUGGEST_PATH, MATERIAL_PATH, PRECHECK_PATH, QUOTA_PATH]) assert.equal(sentTo(r, p).length, 0, `${p}: not a read of a 放量 live-room task`);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(item(r, L).outcome, 'VERIFIED_SUCCESS');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(res.readBack.compared, ['name', 'mode', 'budget', 'duration']);
    assert.equal(res.readBack.lookup, 'taskId');
    assert.match(res.taskId, /^80000000000000000\d\d$/);
    assert.equal(res.readBack.createdId, res.taskId);
    assert.equal(res.undo, `qianchuan heat-stop --id ${L} --task ${res.taskId} (结束调控 of this task; a separate command)`);
    assert.equal(res.next, undefined);
    assert.deepEqual(res.answerShape, { status_code: 'int', message: 'text(7)', data: { id: 'text(19)' } });
    assert.equal(res.checks.aggregateCid, 'text');
    noSecrets(r);
});

test('FIDELITY 2 — 放量追投 on videos: Mids and VideoLegoMids (the same ids, twice), after the picker\'s canMaterialHeat read (its body and query literally)', async () => {
    const argv = [...with_(NOBID, '--material', 'video'), '--videos', `${V1},${V2}`];
    const r = await go([...argv, '--execute'], freshHeat());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...ROW_READS, post(MATERIAL_PATH), ...NAME_READS, ...BASELINE, post(CREATE_PATH), ...AFTER]);
    assertCreate(r, BODY_NOBID_VIDEOS);
    const [m] = sentTo(r, MATERIAL_PATH);
    assert.deepEqual(m.query, { reqFrom: 'video-material-material-select-table', aavid: AAVID, gfversion: '1.0.0.1' });
    assert.equal(m.body, JSON.stringify({
        ObjectType: 1, ObjectID: AWEME, LegoMidList: [V1, V2], OptionalModules: [...VIDEO_OPTIONAL_MODULES], MaterialType: 3, MarGoal: 2, AggregateAid: L,
        StartTime: `${beijingDate(-7)} 00:00:00`, EndTime: `${today()} 23:59:59`,
    }));
    assert.equal(item(r, L).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().checks.videos.map((v) => [v.materialId, v.enable]), [[V1, true], [V2, true]]);
});

test('FIDELITY 3 — 控成本追投 · 直播间成交 with a full audience: ExternalAction 169, DeepExternalAction 0, Bid, no Duration, and the Audience as the panel\'s back model builds it (capitalised, OwnAwemeNumber last)', async () => {
    const argv = [...with_(CUSTOM, '--material', 'video'), '--videos', V1, ...AUDIENCE];
    const r = await go([...argv, '--execute'], freshHeat());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        ...ROW_READS, post(MATERIAL_PATH), get(LIMIT_PATH), get(PRECHECK_PATH), post(SUGGEST_PATH), ...NAME_READS, ...BASELINE, post(CREATE_PATH), ...AFTER,
    ]);
    assertCreate(r, BODY_CUSTOM_AUDIENCE);
    assert.equal(sentTo(r, OPTIONAL_PATH)[0].body, JSON.stringify({ _origin_ajax_: 1, SessionID: 'fake-session-id', ListAdsModules: MODULES_CUSTOM, aavid: AAVID }));
    assert.deepEqual(sentTo(r, LIMIT_PATH)[0].query, { PrimaryAID: L, AssistTaskScene: '2', MarGoal: '2', SmartBidType: '0', aavid: AAVID, gfversion: '1.0.0.1' });
    // the precheck gets the panel's capitalised back model as it is: FilterOwnAweme, not OwnAwemeNumber
    assert.deepEqual(sentTo(r, PRECHECK_PATH)[0].query, {
        Audience: JSON.stringify({ District: 'all', QcLimitedRegion: 1, Gender: 2, Age: [3, 4], AwemeFanCategories: [CAT1], AwemeFanAccounts: [FAN1, FAN2], AwemeFanBehaviors: [1, 5], AwemeFanTimeScope: 2, EcomGuestType: 0, FilterOwnAweme: 1 }),
        aavid: AAVID, gfversion: '1.0.0.1',
    });
    assert.equal(sentTo(r, SUGGEST_PATH)[0].body, JSON.stringify({ primaryAID: L, assistTaskScene: 2, marGoal: 2, externalAction: 169, legoMids: [V1], awemeId: AWEME }));
    const res = r.json();
    assert.equal(item(r, L).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(res.readBack.compared, ['name', 'mode', 'budget', 'bid', 'goal']);
    assert.equal(res.checks.suggestedBidHint, '建议出价不低于 25 元/成交，过低可能影响跑量 (the page\'s hint, not a check)');
    assert.deepEqual(res.checks.budgetLimit, { upperLimitYuan: '1000', inUseYuan: '200', remainYuan: '800' });
    assert.match(res.warnings.join(' '), /DAILY budget of 300 yuan and no end: once created it spends up to 300 yuan EVERY DAY until it is ended/);
    assert.match(r.err, /note: this 控成本追投 task has a DAILY budget of 300 yuan/);
    assert.equal(res.requestedValues.budgetKind, 'DAILY (spent every day until the task is ended)');
});

test('FIDELITY 4 — 控成本追投 · 直播间成交 on the live-room picture without audience options: NO Audience key (the panel never opened), no precheck, no Duration', async () => {
    const state = freshHeat();
    const preview = await go(CUSTOM, state);
    assert.equal(preview.code, 0, preview.err);
    assert.deepEqual(preview.seen, [...ROW_READS, get(LIMIT_PATH), post(SUGGEST_PATH), ...NAME_READS], 'a preview reads what the page reads, writes nothing');
    assert.match(item(preview).detail, /a DAILY budget of 300 yuan, EVERY DAY until it is ended, bid 30 yuan per 成交/);
    assert.match(preview.json().warnings.join(' '), /EVERY DAY/, 'the daily budget is said in the preview too');
    const r = await go([...CUSTOM, '--execute'], freshHeat());
    assert.equal(r.code, 0, r.err);
    assertCreate(r, BODY_CUSTOM_LIVE);
    assert.equal(sentTo(r, PRECHECK_PATH).length, 0);
    assert.equal(sentTo(r, SUGGEST_PATH)[0].body, JSON.stringify({ primaryAID: L, assistTaskScene: 2, marGoal: 2, externalAction: 169, awemeId: AWEME }), 'no legoMids for the live-room picture');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

test('the aggregateCid is sent AS THE PLATFORM SENT IT: a 19-digit text stays text, a safe JSON number stays a number; a number above 2^53 (rounded when read) and a row without one BLOCK', async () => {
    const asNumber = await go([...CUSTOM, '--execute'], freshHeat('ok', { rows: { [L]: { assistTaskInfoMap: { 2: openEntry() }, aggregateCid: 123456789012345, budget: '50000000' } } }));
    assert.equal(asNumber.code, 0, asNumber.err);
    assert.match(writesOf(asNumber)[0].body, /"AggregateCids":\[123456789012345\]/);
    assert.equal(asNumber.json().checks.aggregateCid, 'a JSON number (sent as the platform sent it)');
    // a big JSON number in the answer text: the tool's JSON reading rounds it (as the page's would) — blocked, nothing sent
    const big = freshHeat();
    big.broken = { [OPTIONAL_PATH]: () => raw({ sent: true, status: 200, contentType: 'application/json', headerNames: [], text: `{"status_code":0,"message":"success","data":{"adInfos":[{"id":"${L}","assistTaskInfoMap":{"2":{"showStatus":1,"operation":{"create":{"visible":true,"editable":true,"reason":""}}}},"aggregateCid":7300000000000000301}],"adRoomInfoMap":{}}}` }) };
    const rounded = await go([...CUSTOM, '--execute'], big);
    assert.equal(rounded.code, 1);
    assert.equal(item(rounded).notSent, true);
    assert.match(item(rounded).detail, /aggregateCid is a JSON number above 2\^53/);
    assert.equal(writesOf(rounded).length, 0);
    for (const cid of [undefined, '', '0123']) {
        const r = await go(CUSTOM, freshHeat('ok', { rows: { [L]: { assistTaskInfoMap: { 2: openEntry() }, aggregateCid: cid, budget: '50000000' } } }));
        assert.equal(item(r).blocked, true, String(cid));
        assert.match(item(r).detail, cid === '0123' ? /text that is not an id/ : /carries no aggregateCid/);
    }
    // videos do not need it
    const videos = await go([...with_(CUSTOM, '--material', 'video'), '--videos', V1], freshHeat('ok', { rows: { [L]: { assistTaskInfoMap: { 2: openEntry() }, budget: '50000000' } } }));
    assert.equal(item(videos).blocked, false);
});

test('unit boundaries: budget 100 passes, 99.99 does not; bid 0.1 and 10000 pass; duration 0.5 and 24 pass; exact units (yuan × 100000, hours × 3600)', async () => {
    for (const [budget, duration, units, seconds] of [['100', '0.5', 10000000, 1800], ['100.01', '24', 10001000, 86400], ['299.99', '12.5', 29999000, 45000], ['300', '8', 30000000, 28800]]) {
        const r = await go(with_(with_(NOBID, '--budget', budget), '--duration', duration), freshHeat());
        assert.equal(r.code, 0, `${budget} ${duration}: ${r.err}`);
        assert.equal(item(r, L).blocked, false, `${budget} ${duration}`);
        assert.deepEqual([r.json().request.body.Budget, r.json().request.body.Duration], [units, seconds]);
    }
    for (const [bid, units] of [['0.1', 10000], ['10000', 1000000000], ['12.34', 1234000]]) {
        const r = await go(with_(with_(CUSTOM, '--budget', '10000'), '--bid', bid), freshHeat('ok', { limit: { currentBudget: 0, budgetUpperLimit: 10000000000 } }));
        assert.equal(r.code, 0, `${bid}: ${r.err}`);
        assert.equal(item(r).blocked, false, bid);
        assert.equal(r.json().request.body.Bid, units);
    }
    const sameAsBudget = await go(with_(with_(CUSTOM, '--budget', '100'), '--bid', '100'), freshHeat());
    assert.equal(item(sameAsBudget).blocked, false, 'a bid equal to the budget passes without the quota flag (the page: bid > budget is the error)');
});

test('5 × bid ≤ budget only with the flag live_r2_assist_task_material_heat_quota (the page\'s own float comparison): 100 / 20 passes, 100 / 20.01 is blocked; without the flag 100 / 50 passes', async () => {
    const flagged = (extra = {}) => freshHeat('ok', { flags: { roi2_live_add_assist_audience: true, live_r2_assist_task_material_heat_quota: true }, ...extra });
    const fits = await go(with_(with_(CUSTOM, '--budget', '100'), '--bid', '20'), flagged());
    assert.equal(item(fits).blocked, false, fits.err);
    for (const [budget, bid] of [['100', '20.01'], ['100.04', '20.01'], ['300', '60.01']]) {
        const r = await go([...with_(with_(CUSTOM, '--budget', budget), '--bid', bid), '--execute'], flagged());
        assert.equal(r.code, 1, `${budget} / ${bid}`);
        assert.equal(item(r).notSent, true);
        assert.match(item(r).detail, /below 5 × the bid.*预算建议高于5倍出价/s);
        assert.equal(writesOf(r).length, 0);
    }
    // the page's own arithmetic, not the exact one: 5 * 20.01 is 100.05000000000001 in JS, so the page blocks a budget of 100.05 for a bid of 20.01 — and so does this tool; 100.06 passes
    assert.match(item(await go(with_(with_(CUSTOM, '--budget', '100.05'), '--bid', '20.01'), flagged())).detail, /below 5 × the bid/);
    assert.equal(item(await go(with_(with_(CUSTOM, '--budget', '100.06'), '--bid', '20.01'), flagged())).blocked, false);
    const noFlag = await go(with_(with_(CUSTOM, '--budget', '100'), '--bid', '50'), freshHeat());
    assert.equal(item(noFlag).blocked, false, 'without the flag the page does not ask for 5 ×');
    // with the flag the page also reads the day's quota (a warning only): its own condition, and this tool's line when the quota is used up
    const quota = await go(with_(with_(CUSTOM, '--budget', '100'), '--bid', '20'), flagged({ quota: { maxQuota: 30, currentQuota: 12 } }));
    assert.deepEqual(sentTo(quota, QUOTA_PATH)[0].query, { BizScene: '5', AnchorID: AWEME, AddQuotaCount: '1', aavid: AAVID, gfversion: '1.0.0.1' });
    assert.match(quota.json().warnings.join(' '), /您今日新建的素材追投任务已达12个，每天最多创建30个/);
    assert.equal(item(quota).blocked, false);
    const usedUp = await go(with_(with_(CUSTOM, '--budget', '100'), '--bid', '20'), flagged({ quota: { maxQuota: 30, currentQuota: 30 } }));
    assert.match(usedUp.json().warnings.join(' '), /the day's quota is used up.*This is a warning, not a block/s);
    const plenty = await go(with_(with_(CUSTOM, '--budget', '100'), '--bid', '20'), flagged({ quota: { maxQuota: 100, currentQuota: 10 } }));
    assert.doesNotMatch((plenty.json().warnings ?? []).join(' '), /今日新建/);
});

test('20 videos pass, 21 are a usage error; 30 fan targets pass, 31 are a usage error', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => String(7400000000000000600n + BigInt(i)));
    const heat = Object.fromEntries(twenty.map((v) => [v, { enable: true, reason: '' }]));
    const r = await go([...with_(NOBID, '--material', 'video'), '--videos', twenty.join(',')], freshHeat('ok', { heat }));
    assert.equal(item(r, L).blocked, false, r.err);
    assert.equal(r.json().request.body.Mids.length, 20);
    const thirty = Array.from({ length: 30 }, (_, i) => String(7500000000000000700n + BigInt(i)));
    const fans = await go([...CUSTOM, '--fan-accounts', thirty.slice(0, 20).join(','), '--fan-categories', thirty.slice(20).join(','), '--fan-behaviors', 'LIVE_WATCH', '--fan-days', '60'], freshHeat());
    assert.equal(item(fans).blocked, false, fans.err);
    assert.equal(fans.json().request.body.Audience.AwemeFanTimeScope, 3);
});

test('blocks before the row: a 推商品 plan, a deleted plan, a bid type that is neither 0 nor 7 — nothing else is read, nothing is sent (FAILED notSent)', async () => {
    const cases = [
        [P, freshHeat(), /a 推商品 plan \(marGoal 1\).*qianchuan boost-start/s],
        [N, freshHeat('ok', { plans: { [N]: plan({ marGoal: 2, smartBidType: 7, budget: '30000000', ...DELETED }) } }), /reads as deleted \(adDeliveryType 4\)/],
        [N, freshHeat('ok', { plans: { [N]: plan({ marGoal: 2, smartBidType: 106, budget: '30000000' }) } }), /smartBidType reads 106, neither 0 \(控成本\) nor 7 \(放量\)/],
    ];
    for (const [id, state, pattern] of cases) {
        const argv = with_(NOBID, '--id', id);
        const preview = await go(argv, state);
        assert.equal(preview.code, 0, preview.err);
        assert.equal(item(preview, id).blocked, true);
        assert.match(item(preview, id).detail, pattern);
        assert.equal(preview.json().request, undefined, 'a blocked plan has no request to show');
        const r = await go([...argv, '--execute'], state);
        assert.equal(r.code, 1);
        assert.equal(item(r, id).outcome, 'FAILED');
        assert.equal(item(r, id).notSent, true);
        assert.deepEqual(r.seen, [get(DETAIL_PATH)], 'the plan\'s detail only');
        assert.equal(r.json().platformWrites, 0);
    }
});

test('a 放量 plan takes no 素材追投 task: the page asks no AssistTaskMaterialHeat module in a 放量 view, so its row carries no entry — BLOCKED with that reason, in either mode, nothing sent', async () => {
    for (const argv of [with_(NOBID, '--id', N), with_(with_(CUSTOM, '--id', N), '--budget', '200')]) {
        const state = freshHeat();
        const preview = await go(argv, state);
        assert.equal(preview.code, 0, preview.err);
        assert.equal(item(preview, N).blocked, true, argv.join(' '));
        assert.match(item(preview, N).detail, /carries no 素材追投 entry \(assistTaskInfoMap\["2"\]: the row has no assistTaskInfoMap at all\).*asks the AssistTaskMaterialHeat module for a 控成本 view only/s);
        assert.equal(sentTo(preview, OPTIONAL_PATH)[0].body, JSON.stringify({ _origin_ajax_: 1, SessionID: 'fake-session-id', ListAdsModules: MODULES_NOBID, aavid: AAVID }), 'the 放量 view\'s modules: no 30');
        const r = await go([...argv, '--execute'], freshHeat());
        assert.equal(r.code, 1);
        assert.equal(item(r, N).outcome, 'FAILED');
        assert.equal(item(r, N).notSent, true);
        assert.equal(writesOf(r).length, 0);
        assert.equal(taskReads(r).length, 0, 'no baseline for a blocked run');
        assert.deepEqual(r.seen, ROW_READS, 'the plan, the flags and the row: nothing of the task itself is read');
    }
    // the same entry on a 控成本 plan's row IS answered (the view asks module 30): the create is offered there
    const offered = await go(NOBID, freshHeat());
    assert.equal(item(offered).blocked, false);
    assert.deepEqual(offered.json().checks.createFlag.state, 'entry');
});

test('the row the cell reads BLOCKS — not found, no session, list-optional refused or without the row, no entry, a list, showStatus 2, a create that is not visible + editable — with the platform\'s reason, nothing sent', async () => {
    const entry = (e) => ({ rows: { [L]: { assistTaskInfoMap: e, aggregateCid: CID, budget: '50000000' } } });
    const cases = [
        ['not found', { hidden: [L] }, /not found by the plan table's own search in its live view \(控成本投放\)/],
        ['no session', { noSession: true }, /list-required answered no sessionId/],
        ['list-optional refused', { broken: { [OPTIONAL_PATH]: () => ({ status_code: 50001, message: '服务繁忙' }) } }, /drawn only from the row list-optional answers, and it did not: .*50001.*服务繁忙/],
        ['list-optional without the row', { optionalHidden: [L] }, /list-optional answered no row for this plan/],
        ['no map', entry(undefined), /carries no 素材追投 entry \(assistTaskInfoMap\["2"\]: the row has no assistTaskInfoMap at all\)/],
        ['no entry 2', entry({ 1: openEntry() }), /carries no 素材追投 entry/],
        ['a list', entry({ 2: [openEntry()] }), /as a list \(1 entries\)/],
        ['CanNot', entry({ 2: { showStatus: 2, reason: '直播间未开播' } }), /showStatus 2, CanNot\): 直播间未开播/],
        ['CanNot without reason', entry({ 2: { showStatus: 2 } }), /CanNot\): 当前状态暂不支持新建素材\/人群追投/],
        ['create disabled', entry({ 2: openEntry({ operation: { create: { visible: true, editable: false, reason: '今日任务数已达上限' } } }) }), /visible true, editable false; the platform's reason: 今日任务数已达上限/],
        ['create hidden', entry({ 2: openEntry({ operation: { create: { visible: false, editable: true } } }) }), /visible false, editable true/],
        ['create not stated', entry({ 2: { showStatus: 1, operation: { statistics: { visible: true, editable: true } } } }), /not stated \(the entry carries no operation\.create\)/],
    ];
    for (const [label, over, pattern] of cases) {
        const preview = await go(CUSTOM, freshHeat('ok', over));
        assert.equal(preview.code, 0, `${label}: ${preview.err}`);
        assert.equal(item(preview).blocked, true, label);
        assert.match(item(preview).detail, pattern, label);
        const r = await go([...CUSTOM, '--execute'], freshHeat('ok', over));
        assert.equal(r.code, 1, label);
        assert.equal(item(r).notSent, true, label);
        assert.equal(writesOf(r).length, 0, label);
        assert.equal(taskReads(r).length, 0, `${label}: no baseline read for a blocked run`);
        assert.ok(!r.seen.includes(post(SUGGEST_PATH)) && !r.seen.includes(get(LIMIT_PATH)), `${label}: the task's own reads are not made for a plan that cannot take one`);
    }
});

test('the task\'s own checks BLOCK — a video the picker would not offer, the 控成本 budget limit, the 放量 cap, an invalid fan target, the audience flag, the own fans without a 抖音号, the name checks — every problem at once, nothing sent', async () => {
    const video = await go([...with_(CUSTOM, '--material', 'video'), '--videos', `${V1},${V2},7400000000000000999`, '--execute'],
        freshHeat('ok', { heat: { [V1]: { enable: false, reason: '素材审核未通过' }, [V2]: null } }));
    assert.equal(video.code, 1);
    assert.match(item(video).detail, /video #1 of --videos \(<digits>\) cannot be boosted \(canMaterialHeat\.enable is false\): 素材审核未通过/);
    assert.match(item(video).detail, /video #2 of --videos \(<digits>\) cannot be boosted \(its entry carries no canMaterialHeat\.enable\): 该素材状态不支持追投/);
    assert.match(item(video).detail, /video #3 of --videos \(<digits>\) cannot be boosted \(the platform's answer has no entry for it\)/);
    assert.deepEqual(video.json().checks.videos.map((v) => [v.materialId, v.enable, v.listed]), [[V1, false, true], [V2, null, true], ['7400000000000000999', null, false]], 'the ids are in checks.videos');
    assert.equal(writesOf(video).length, 0);
    const over = await go(with_(CUSTOM, '--budget', '800.01'), freshHeat());
    assert.match(item(over).detail, /the daily budget 800\.01 yuan is above what may still be added, 800 yuan.*不得超过当前可用预算/s);
    assert.equal(item(await go(with_(CUSTOM, '--budget', '800'), freshHeat())).blocked, false, 'exactly the remainder passes');
    const none = await go(CUSTOM, freshHeat('ok', { limit: { currentBudget: '100000000', budgetUpperLimit: '90000000' } }));
    assert.match(item(none).detail, /no 素材追投 budget left to add.*设置的调控预算超过当前可用预算/s);
    const cap = await go(with_(NOBID, '--budget', '500.01'), freshHeat());
    assert.match(item(cap, L).detail, /调控总预算 500\.01 yuan is above the plan's own budget 500 yuan.*不得超出全域投放预算/s);
    assert.equal(item(await go(with_(NOBID, '--budget', '500'), freshHeat())).blocked, false, 'exactly the plan\'s budget passes');
    const rowCap = await go(with_(NOBID, '--budget', '250'), freshHeat('ok', { rows: { [L]: { assistTaskInfoMap: { 2: openEntry() }, aggregateCid: CID, budget: '20000000' } } }));
    assert.match(item(rowCap, L).detail, /above the plan's own budget 200 yuan/, 'the row\'s budget (the page\'s primaryAdInfo.budget) caps it too');
    const invalid = await go([...CUSTOM, ...AUDIENCE, '--execute'], freshHeat('ok', { invalidFans: [FAN2] }));
    assert.equal(invalid.code, 1);
    assert.match(item(invalid).detail, /PrecheckRetargetFans calls 1 of the 抖音达人 targets invalid \(their ids are in checks\.fanPrecheck\).*this tool sends nothing/s);
    assert.deepEqual(invalid.json().checks.fanPrecheck, { invalid: [FAN2] });
    assert.equal(writesOf(invalid).length, 0);
    for (const value of [false, undefined]) {
        const flags = value === undefined ? { live_r2_assist_task_material_heat_quota: false } : { roi2_live_add_assist_audience: false };
        const r = await go([...CUSTOM, '--gender', 'male'], freshHeat('ok', { flags }));
        assert.match(item(r).detail, /the audience options \(--gender\) need the account flag roi2_live_add_assist_audience, which reads (false|absent).*assist_show_audience\.value is 1, which this tool cannot read/s);
    }
    const own = await go([...CUSTOM, '--exclude-own-fans'], freshHeat('ok', { noRooms: true }));
    assert.match(item(own).detail, /--exclude-own-fans sends the plan's 抖音号 as OwnAwemeNumber.*names none/s);
    const names = await go(CUSTOM, freshHeat('ok', { taken: new Set([NAME]), flagged: ['词甲'] }));
    assert.match(item(names).detail, /flags 1 word\(s\) of the name/);
    assert.match(item(names).detail, /the name already exists.*任务名称重复，请修改/s, 'both name problems are shown at once');
    assert.deepEqual(names.json().checks.flaggedWords, ['词甲']);
});

test('the write matrix: refused (FAILED, the read-back confirms nothing moved), refused naming videos (failedVideos), lost and empty (INDETERMINATE → OBSERVED_DESIRED_STATE), wall 76, login 77 — ONE create each, never retried', async () => {
    const refused = await go([...NOBID, '--execute'], freshHeat('refuse'));
    assert.equal(refused.code, 1);
    assert.equal(item(refused, L).outcome, 'FAILED');
    assert.match(item(refused, L).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>.*A later read confirms the value did not change/s);
    assert.equal(writesOf(refused).length, 1);
    assert.equal(refused.json().undo, undefined);
    assert.equal(taskReads(refused).length, 2, 'the baseline and ONE read-back: a refusal is not waited for');
    noSecrets(refused);
    const reasons = await go([...with_(NOBID, '--material', 'video'), '--videos', `${V1},${V2}`, '--execute'], freshHeat('refusereason'));
    assert.equal(item(reasons, L).outcome, 'FAILED');
    assert.deepEqual(reasons.json().failedVideos, [{ materialId: V1, reason: '素材已删除' }]);
    for (const write of ['lost', 'empty']) {
        const state = freshHeat(write);
        const r = await go([...NOBID, '--execute'], state);
        assert.equal(state.tasks[L].length, 1, `${write}: the fake applied it`);
        assert.equal(r.code, 1, write);
        assert.equal(item(r, L).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.equal(writesOf(r).length, 1, write);
        assert.match(r.json().undo, /^qianchuan heat-stop --id 1000000000000000201 --task 8/, write);
        assert.match(r.json().next, /Do NOT run this command again first: a second run creates a second task/);
    }
    const wall = await go([...NOBID, '--execute'], freshHeat('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall, L).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.seen.at(-1), post(CREATE_PATH), 'nothing is read after a wall');
    const login = await go([...NOBID, '--execute'], freshHeat('login'));
    assert.equal(login.code, 77);
    assert.equal(login.seen.at(-1), post(CREATE_PATH));
    assert.equal(writesOf(login).length, 1);
});

test('accepted and not applied: ACCEPTED_UNVERIFIED after the patient read-back (4 reads, waits 2.5 / 4 / 6 s), exit 1, the result says not to run it again first', async () => {
    const r = await go([...NOBID, '--execute'], freshHeat('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r, L).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, L).detail, /no new task with the requested name in the plan's 素材追投 task list/);
    assert.deepEqual(r.waits, [2500, 4000, 6000]);
    assert.equal(taskReads(r).length, 5, 'the baseline and four reads');
    assert.equal(sentTo(r, CONFIG_PATH).length, 1, 'the column configuration is read once: the read-back reuses the baseline\'s');
    assert.equal(writesOf(r).length, 1, 'the create is never sent again');
    assert.match(r.json().next, /qianchuan heat-tasks --id 1000000000000000201.*Do NOT run this command again first/s);
    assert.match(r.json().undo, /^qianchuan heat-stop --id 1000000000000000201 --task <task id> once the plan's 素材追投 task list shows the new task/);
});

test('a task list that lags: the new task shows on the third read — VERIFIED_SUCCESS after two waits, reads only', async () => {
    const state = freshHeat('ok', { taskList: { lagReads: 2 } });
    const r = await go([...NOBID, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, L).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, [2500, 4000]);
    assert.equal(r.json().readBack.reads, 3);
    assert.equal(writesOf(r).length, 1);
});

test('a status_code 0 answer with a failedReason is not trusted (OBSERVED_DESIRED_STATE, an anomaly, the videos named); a read-back that differs from the request is never a success', async () => {
    const r = await go([...with_(NOBID, '--material', 'video'), '--videos', V1, '--execute'], freshHeat('failedreason'));
    assert.equal(r.code, 1);
    assert.equal(item(r, L).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.json().anomalies.join(' '), /failedReason although its status_code says success/);
    assert.deepEqual(r.json().failedVideos, [{ materialId: V1, reason: '素材不可用' }]);
    const differ = async (taskTamper, pattern, argv = NOBID) => {
        const x = await go([...argv, '--execute'], freshHeat('ok', { taskTamper }));
        assert.equal(x.code, 1, String(pattern));
        assert.equal(item(x, argv[1]).outcome, 'ACCEPTED_UNVERIFIED', String(pattern));
        assert.match(item(x, argv[1]).detail, pattern);
    };
    await differ((t) => ({ ...t, budget: '1' }), /its budget is not the requested one/);
    await differ((t) => ({ ...t, smartBidType: 0 }), /its 追投方式 is SmartBidType 0, not 7/);
    await differ((t) => ({ ...t, endTime: String(Number(t.endTime) + 60) }), /its duration \(end − start\) is not the requested one/);
    await differ((t) => ({ ...t, bid: '2999999' }), /its bid is not the requested one/, CUSTOM);
    await differ((t) => ({ ...t, deepExternalAction: 576 }), /its 优化目标 is ExternalAction 169 \/ DeepExternalAction 576, not 直播间成交/, CUSTOM);
    await differ((t) => ({ ...t, budget: '' }), /its row carries no budget to compare/);
    await differ((t) => ({ ...t, endTime: '' }), /its row carries no duration to compare/);
    await differ((t) => ({ ...t, externalAction: null }), /its row carries no goal to compare/, CUSTOM);
});

test('the read-back confirms nothing without a usable baseline when create returns no task id: unreadable or incomplete baseline → ACCEPTED_UNVERIFIED; when create returns data.id, direct lookup by id still verifies', async () => {
    const state = freshHeat('ok', { createNoId: true, taskListBroken: (n) => (n === 1 ? { status_code: 40002, message: '数据服务繁忙' } : undefined) });
    const r = await go([...NOBID, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, L).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.json().taskListBefore.unavailable, /40002/);
    assert.equal(r.json().readBack.baseline, 'unavailable');
    assert.equal(r.json().readBack.lookup, 'name');
    assert.equal(r.json().readBack.listedWithName.length, 1, 'the task with the name is reported');
    assert.equal(r.json().taskId, undefined, 'and not claimed');
    assert.deepEqual(r.waits, [], 'nothing to wait for: no baseline');
    assert.equal(sentTo(r, CONFIG_PATH).length, 2, 'a baseline that failed hands over no configuration: the read-back reads it again');
    // a listing whose rows never reach the answer's own total is not complete: before the write it is no baseline (when create returns no id)
    const partial = await go([...NOBID, '--execute'], freshHeat('ok', { createNoId: true, taskList: { totalMode: 'more' } }));
    assert.equal(partial.code, 1);
    assert.equal(item(partial, L).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(partial.json().taskListBefore.complete, false);
    assert.equal(partial.json().readBack.baseline, 'incomplete');
    assert.match(item(partial, L).detail, /read before the write was not complete .* so no task can be called new/);
    assert.equal(partial.json().taskId, undefined);
    assert.deepEqual(partial.waits, []);
    // when create returns data.id (real platform behaviour), a broken baseline does not prevent single-task read-back verification
    const withId = await go([...NOBID, '--execute'], freshHeat('ok', { taskListBroken: (n) => (n === 1 ? { status_code: 40002, message: '数据服务繁忙' } : undefined) }));
    assert.equal(withId.code, 0, withId.err);
    assert.equal(item(withId, L).outcome, 'VERIFIED_SUCCESS');
    assert.equal(withId.json().readBack.lookup, 'taskId');
    assert.match(withId.json().taskId, /^80000000000000000\d\d$/);
});

test('a listing after the write that stays incomplete (without data.id) calls no task new and none absent: ACCEPTED_UNVERIFIED after patient retries, the task with the name reported', async () => {
    const r = await go([...NOBID, '--execute'], freshHeat('ok', { createNoId: true, taskList: { listHook: (n, sub) => { if (n >= 2) sub.totalMode = 'more'; } } }));
    assert.equal(r.code, 1);
    assert.equal(item(r, L).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(r.json().taskListBefore.complete, true);
    assert.equal(r.json().readBack.listing, 'incomplete');
    assert.match(item(r, L).detail, /read after the write is not complete .*on a partial list no task is called new or absent — it lists 1 with this name now/);
    assert.equal(r.json().readBack.listedWithName.length, 1);
    assert.equal(r.json().taskId, undefined);
    assert.deepEqual(r.waits, [2500, 4000, 6000], 'waits patiently through transient total lag before giving up');
    const missing = await go([...NOBID, '--execute'], freshHeat('ignored', { createNoId: true, taskList: { listHook: (n, sub) => { if (n >= 2) sub.totalMode = 'more'; } } }));
    assert.equal(item(missing, L).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(missing, L).detail, /it lists none with this name now/, 'and nothing is called absent either');
});

test('the read-back uses targeted queries — SearchFilter for baseline, AssistTaskIDs for created task (and SearchFilter fallback when no id) — and carries the task\'s id and the way back', async () => {
    const r = await go([...CUSTOM, '--execute'], freshHeat());
    assert.equal(r.code, 0, r.err);
    const reads = taskReads(r).map((x) => JSON.parse(x.body));
    assert.equal(reads.length, 2);
    const res = r.json();
    // baseline: SearchFilter by task name, PageSize 100 (a name search may match many tasks: one page of ten is not the whole answer), the 消耗 metric alone
    assert.equal(reads[0].UseNewChain, true);
    assert.deepEqual(reads[0].Params.AdFilter, { MarGoal: 2, AdStatusFilterType: 30, DataTimeRange: { StartTime: `${today()} 00:00:00`, EndTime: `${today()} 23:59:59` }, AssistTaskFilter: { PrimaryAID: L, AssistTaskScene: 2 } });
    assert.deepEqual(reads[0].Params.SearchFilter, { Type: 1, Keyword: NAME });
    assert.equal(reads[0].Params.PageParams.PageSize, 100);
    for (const read of reads) assert.deepEqual(read.Params.Metrics, ['stat_cost_for_roi2_assist'], 'a write\'s reads use no number');
    // read-back: AssistTaskFilter.AssistTaskIDs with the created task id, PageSize 10
    assert.deepEqual(reads[1].Params.AdFilter, { MarGoal: 2, AdStatusFilterType: 30, DataTimeRange: { StartTime: `${today()} 00:00:00`, EndTime: `${today()} 23:59:59` }, AssistTaskFilter: { PrimaryAID: L, AssistTaskScene: 2, AssistTaskIDs: [res.taskId] } });
    assert.equal(reads[1].Params.SearchFilter, undefined);
    assert.equal(reads[1].Params.PageParams.PageSize, 10);
    assert.deepEqual(res.taskListBefore, { tasks: 0, total: 0, complete: true, status: 'all-including-deleted' });
    assert.equal(res.readBack.task.id, res.taskId);
    assert.deepEqual([res.readBack.task.smartBidType, res.readBack.task.budgetUnits, res.readBack.task.bidUnits, res.readBack.task.externalAction, res.readBack.task.deepExternalAction], [0, '30000000', '3000000', 169, 0]);
    assert.equal(res.readBack.task.status.group, 'running');
    assert.equal(res.undo, `qianchuan heat-stop --id ${L} --task ${res.taskId} (结束调控 of this task; a separate command)`);
    // 回归：计划下已有 120 条历史任务（含 60 条空素材列表），精准读回不受 >50 / >100 行和旧任务干扰，直接 VERIFIED_SUCCESS（分别验证有 data.id 与无 data.id 兜底）
    const { task: makeTask } = await import('./qianchuan-heat-tasks-helpers.mjs');
    const history120 = Array.from({ length: 120 }, (_, i) => makeTask({ id: String(1800000000000005000n + BigInt(i)), name: `历史追投任务${i}` }));
    const emptyHalf = Object.fromEntries(history120.slice(0, 60).map((tk) => [tk.id, []]));
    for (const createNoId of [false, true]) {
        const busy = freshHeat('ok', { createNoId, tasks: { [L]: structuredClone(history120) }, taskList: { materials: emptyHalf } });
        const withOld = await go([...CUSTOM, '--execute'], busy);
        assert.equal(withOld.code, 0, `createNoId=${createNoId}: ${withOld.err}`);
        assert.equal(item(withOld).outcome, 'VERIFIED_SUCCESS', `createNoId=${createNoId}`);
        assert.equal(withOld.json().taskListBefore.tasks, 0, 'SearchFilter 排除无关旧任务');
        assert.equal(taskReads(withOld).length, 2, '精准单查只读 1 页基线 + 1 页读回，绝不翻页拉 120 条');
        assert.equal(withOld.json().readBack.lookup, createNoId ? 'name' : 'taskId');
    }
    // 回归：写后第 1 次读回出现 total 滞后（total=1 但行尚未出，complete=false），第 2 次恢复正常 → 耐心等待后 VERIFIED_SUCCESS
    for (const createNoId of [false, true]) {
        const lagState = freshHeat('ok', {
            createNoId,
            taskListBroken: (n) => (n === 2 ? { status_code: 0, message: 'success', data: { adInfos: [], adStatsMap: {}, assistTaskMaterialInfoMap: {}, suggestedRoi2GoalMap: {}, pagination: { page: 1, pageSize: 10, totalNum: 1 } } } : undefined),
        });
        const lagged = await go([...NOBID, '--execute'], lagState);
        assert.equal(lagged.code, 0, `lag createNoId=${createNoId}: ${lagged.err}`);
        assert.equal(item(lagged, L).outcome, 'VERIFIED_SUCCESS');
        assert.deepEqual(lagged.waits, [2500]);
        assert.equal(lagged.json().readBack.reads, 2);
    }
});

test('another login than expected: exit 79 and NOTHING else is sent', async () => {
    const state = freshHeat('ok', { shop: OTHER_SHOP });
    const r = await go([...NOBID, ...EXEC], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, [get(IDENTITY_PATH)]);
    assert.equal(state.bodies.length, 0);
});

test('an answer of another shape before the write is SCHEMA_MISMATCH and nothing is created; a refused gating read passes through with its words; a refused hint is kept', async () => {
    const cases = [
        ['a flag of create that is not true/false', { rows: { [L]: { assistTaskInfoMap: { 2: openEntry({ operation: { create: { visible: 'yes', editable: true } } }) }, aggregateCid: CID } } }, /operation\.create"\.visible is a string, not true\/false/],
        ['a map that is not an object', { rows: { [L]: { assistTaskInfoMap: 'x', aggregateCid: CID } } }, /"assistTaskInfoMap" is a string, not an object/],
        ['a limit without amounts', { limit: {} }, /"currentBudget" is missing, not an amount/],
        ['canMaterialHeat.enable as text', { heat: { [V1]: { enable: 'yes' } } }, /canMaterialHeat\.enable of a video is a string, not true\/false/, ['--material', 'video', '--videos', V1]],
        ['an invalid list that is not a list', { broken: { [PRECHECK_PATH]: () => ({ status_code: 0, message: 'success', data: { InvalidAwemeInfos: {} } }) } }, /"InvalidAwemeInfos" is an object, not a list/, ['--fan-accounts', FAN1, '--fan-behaviors', 'LIVE_WATCH', '--fan-days', '30']],
    ];
    for (const [label, over, pattern, extra = []] of cases) {
        const argv = extra[0] === '--material' ? [...with_(CUSTOM, '--material', 'video'), ...extra.slice(2)] : [...CUSTOM, ...extra];
        const r = await go([...argv, '--execute'], freshHeat('ok', over));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.match(r.err, pattern, label);
        assert.equal(writesOf(r).length, 0, label);
        assert.equal(r.out, '', label);
    }
    const limitRefused = await go([...CUSTOM, '--execute'], freshHeat('ok', { broken: { [LIMIT_PATH]: () => ({ status_code: 50002, message: '预算服务繁忙' }) } }));
    assert.equal(limitRefused.code, 1);
    assert.match(limitRefused.err, /50002.*预算服务繁忙/s);
    assert.equal(writesOf(limitRefused).length, 0, 'a limit that could not be read is not a limit that passed');
    const hintRefused = await go(CUSTOM, freshHeat('ok', { broken: { [SUGGEST_PATH]: () => ({ status_code: 50003, message: '建议服务繁忙' }) } }));
    assert.equal(hintRefused.code, 0, hintRefused.err);
    assert.match(hintRefused.json().checks.suggestedBid.unavailable, /50003/);
    assert.equal(item(hintRefused).blocked, false, 'a hint that could not be read blocks nothing');
});

test('the audience as the panel\'s back model builds it: key order, sorted ages, 关注 alone is 15 days, the own fans excluded only by OwnAwemeNumber in the body and FilterOwnAweme in the precheck', () => {
    const a = parseAudience({ gender: 'male', age: '50+,18-23', 'fan-accounts': FAN1, 'fan-behaviors': 'FOLLOWED_USER' });
    assert.deepEqual(a.age, [2, 6]);
    const back = audienceBackModel(a);
    assert.deepEqual(Object.keys(back), ['district', 'qcLimitedRegion', 'gender', 'age', 'awemeFanCategories', 'awemeFanAccounts', 'awemeFanBehaviors', 'awemeFanTimeScope', 'ecomGuestType', 'filterOwnAweme']);
    assert.equal(back.awemeFanTimeScope, 1);
    assert.deepEqual(audienceForBody(back, AWEME), { District: 'all', QcLimitedRegion: 1, Gender: 1, Age: [2, 6], AwemeFanCategories: [], AwemeFanAccounts: [FAN1], AwemeFanBehaviors: [1], AwemeFanTimeScope: 1, EcomGuestType: 0 });
    assert.equal(audienceForPrecheck(back).FilterOwnAweme, 0);
    const genderOnly = audienceForBody(audienceBackModel(parseAudience({ gender: 'female' })), AWEME);
    assert.equal(JSON.stringify(genderOnly), '{"District":"all","QcLimitedRegion":1,"Gender":2,"EcomGuestType":0}');
    const ownOnly = audienceForBody(audienceBackModel(parseAudience({ 'exclude-own-fans': true })), AWEME);
    assert.equal(JSON.stringify(ownOnly), `{"District":"all","QcLimitedRegion":1,"EcomGuestType":0,"OwnAwemeNumber":"${AWEME}"}`);
    assert.equal(parseAudience({}), null, 'no option: no audience (no key)');
});

test('the live table\'s list-optional modules follow the account\'s flags as the page builds them (index~163 @40613)', () => {
    const flags = (o) => new Map(Object.entries(o));
    assert.deepEqual(liveOptionalModules(0, flags({})), [22, 28, 29, 34, 50, 9, 17, 18, 25, 37, 38, 40, 42, 43, 24, 41, 54, 55, 57, 32, 35, 30, 21, 36], 'a flag the map does not hold: AwemeUserCofundedAd is asked (`?? !0`)');
    assert.deepEqual(liveOptionalModules(0, flags({ hitAssisTaskRisk: true, inOverallMarketingWhiteList: true, isHitLiveCofundedAdWhiteList: false, uni_net_roi: true, qc_aisemi_support: true })),
        [22, 29, 34, 50, 9, 17, 18, 25, 37, 38, 40, 42, 43, 24, 41, 54, 55, 52, 32, 35, 46, 30, 21, 36, 56]);
    assert.deepEqual(liveOptionalModules(7, flags({ isHitLiveCofundedAdWhiteList: true })), [22, 50, 9, 17, 18, 25, 37, 38, 40, 42, 43, 24, 41, 54, 55, 57, 33], 'a 放量 view asks no assist-task module');
});

test('parseCreateAnswer and failedVideosOf: status_code 0 is the only success; a failedReason makes it untrusted; the base\'s failure words are passed on', () => {
    const opts = { expectedIds: [L], idKind: 'id' };
    assert.deepEqual(parseCreateAnswer({}, opts).anomalies, []);
    assert.deepEqual(parseCreateAnswer(undefined, opts).anomalies, []);
    assert.deepEqual(parseCreateAnswer({ failedReason: {} }, opts).anomalies, []);
    assert.equal(parseCreateAnswer({ failedReason: { [V1]: { reason: 'x' } } }, opts).trustworthy, false);
    assert.equal(parseCreateAnswer({ errorCount: 1, errorDetails: [{ msg: '失败' }] }, opts).hasUnattributedError, true);
    assert.deepEqual(failedVideosOf({ [V1]: { reason: '素材 1234567 已删除' }, [V2]: 'x' }), [{ materialId: V1, reason: '素材 <digits> 已删除' }, { materialId: V2, reason: null }]);
    assert.deepEqual(failedVideosOf(null), []);
    assert.match(failedVideosOf([]).at(0).reason, /a list, not a map/);
});

test('observeHeatStart: a NEW task with the requested name, every carried field compared; no baseline, no claim; two new tasks with the name, no claim', () => {
    const req = { name: NAME, smartBidType: 7, budgetUnits: 12345000, bidUnits: null, durationSeconds: 5400, externalAction: null };
    const task = (over = {}) => ({ id: '8000000000000000001', name: NAME, smartBidType: 7, budgetUnits: '12345000', bidUnits: null, externalAction: null, deepExternalAction: null, startTime: '1790000000', endTime: '1790005400', ...over });
    const list = (tasks, complete = true) => ({ tasks, complete, total: complete ? tasks.length : tasks.length + 1, returned: tasks.length });
    assert.equal(observeHeatStart({ baseline: list([]), after: list([task()]), request: req }).value, `heat:${NAME}`);
    assert.match(observeHeatStart({ baseline: list([task()]), after: list([task()]), request: req }).value, /^\(no new task with the requested name/, 'a task that was there before is not new');
    assert.match(observeHeatStart({ baseline: list([]), after: list([task({ name: '别的名字' })]), request: req }).value, /1 other new task\(s\) are listed/);
    assert.match(observeHeatStart({ baseline: list([], false), after: list([task()]), request: req }).value, /was not complete .*no task can be called new/, 'a partial baseline');
    assert.match(observeHeatStart({ baseline: list([]), after: list([task()], false), request: req }).value, /not complete .*no task is called new or absent/, 'a partial listing after the write');
    assert.match(observeHeatStart({ baseline: { tasks: [] }, after: list([task()]), request: req }).value, /was not complete/, 'a list that does not say it is complete is not');
    const two = observeHeatStart({ baseline: list([]), after: list([task(), task({ id: '8000000000000000002' })]), request: req });
    assert.match(two.value, /2 new tasks carry the requested name/);
    for (const baseline of [null, { unavailable: 'x' }]) {
        const blind = observeHeatStart({ baseline, after: list([task()]), request: req });
        assert.notEqual(blind.value, `heat:${NAME}`);
        assert.equal(blind.task, null);
        assert.deepEqual(blind.listedWithName, ['8000000000000000001']);
    }
    const big = observeHeatStart({ baseline: list([]), after: list([task({ budgetUnits: '99999999999000' })]), request: { ...req, budgetUnits: 99999999999000 } });
    assert.equal(big.value, `heat:${NAME}`, 'amounts compare exactly, as integers');
    // createdId direct lookup path
    assert.equal(observeHeatStart({ baseline: null, after: list([task()]), request: req, createdId: '8000000000000000001' }).value, `heat:${NAME}`);
    assert.match(observeHeatStart({ baseline: list([]), after: list([task({ name: '别的名字' })]), request: req, createdId: '8000000000000000001' }).value, /its name is not the requested one/);
    assert.match(observeHeatStart({ baseline: list([task()]), after: list([task()]), request: req, createdId: '8000000000000000001' }).value, /already listed before the write/);
    assert.match(observeHeatStart({ baseline: list([]), after: list([task({ recognised: false })]), request: req, createdId: '8000000000000000001' }).value, /not recognised/);
    assert.match(observeHeatStart({ baseline: list([]), after: list([]), request: req, createdId: '8000000000000000001' }).value, /is not listed/);
});

test('the cleanup is observed: every run — preview, real, refused, blocked, wall, login, schema mismatch, usage error — closed as many transports as it made; none is made for a usage error', async () => {
    let made = 0;
    for (const [argv, state, expectMade] of [
        [NOBID, freshHeat(), 1], [[...NOBID, '--execute'], freshHeat('refuse'), 1], [[...NOBID, '--execute'], freshHeat('wall'), 1], [[...NOBID, '--execute'], freshHeat('login'), 1],
        [[...CUSTOM, '--execute'], freshHeat('ok', { limit: {} }), 1], [with_(NOBID, '--id', P), freshHeat(), 1], [['--id', 'x'], freshHeat(), 0],
    ]) {
        const r = await go(argv, state, { expectMade });
        made += r.factory.made;
    }
    assert.equal(made, 6);
});

test('a wall or the platform\'s login words in a read BEFORE the write stop the run there (76 / 77): nothing more is read, nothing is created — a hint read included', async () => {
    const wall = () => raw({ sent: true, status: 429, text: '{}', headerNames: [] });
    const login = () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' });
    for (const [path, answer, code, argv] of [
        [OPTIONAL_PATH, wall, 76, CUSTOM], [WHITELIST_PATH, login, 77, CUSTOM], [MATERIAL_PATH, wall, 76, [...with_(CUSTOM, '--material', 'video'), '--videos', V1]],
        [SUGGEST_PATH, wall, 76, CUSTOM], [PRECHECK_PATH, login, 77, [...CUSTOM, '--fan-accounts', FAN1, '--fan-behaviors', 'LIVE_WATCH', '--fan-days', '30']], [CONFIG_PATH, wall, 76, CUSTOM],
    ]) {
        const r = await go([...argv, '--execute'], freshHeat('ok', { broken: { [path]: answer } }));
        assert.equal(r.code, code, `${path}: ${r.err.split('\n')[0]}`);
        assert.equal(writesOf(r).length, 0, `${path}: nothing created`);
        assert.equal(r.seen.at(-1), r.seen.find((s) => s.endsWith(path)), `${path}: the stop is the last request`);
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// 净成交ROI 与店铺新客（2026-12-04：页面自己真实建成一条，请求体 A 级；这里的 id、店铺、数字都是编的）

const NET_ROI = ['--id', L, '--mode', 'custom', '--goal', 'net-roi', '--material', 'video', '--videos', V1, '--budget', '150', '--roi', '4.68', '--name', NAME];
const NEW_CUSTOMER = ['--gender', 'female', '--age', '24-30,31-40,41-49', '--new-customers', 'shop', '--exclude-own-fans'];
/** The 2026-12-04 capture's body, key by key, with made-up ids. */
const BODY_NET_ROI_NEW_CUSTOMER = {
    MarGoal: 2, PrimaryAID: L, Scene: 2, SmartBidType: 0, Mids: [V1], VideoLegoMids: [V1], ExternalAction: 169, DeepExternalAction: 576, EcpRoi2Goal: 4.68, Budget: 15000000, Name: NAME,
    GuestShopID: GSHOP1, Audience: { District: 'all', QcLimitedRegion: 1, Gender: 2, Age: [3, 4, 5], EcomGuestType: 1, OwnAwemeNumber: AWEME },
};

test('FIDELITY 5 — 控成本追投 · 净成交ROI with 店铺新客 and own fans excluded: the 2026-12-04 page create key by key (EcpRoi2Goal, no Bid, GuestShopID before Audience), ROI suggestion read as the page reads it', async () => {
    const r = await go([...NET_ROI, ...NEW_CUSTOMER, '--execute'], freshHeat());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        ...ROW_READS, post(MATERIAL_PATH), get(LIMIT_PATH), get(SHOPS_PATH), post(ROI_SUGGEST_PATH), ...NAME_READS, ...BASELINE, post(CREATE_PATH), ...AFTER,
    ], 'no suggested-bid read (no bid), no precheck (no 达人 targets)');
    assertCreate(r, BODY_NET_ROI_NEW_CUSTOMER);
    assert.deepEqual(sentTo(r, SHOPS_PATH)[0].query, { page: '1', aavid: AAVID, gfversion: '1.0.0.1' });
    assert.equal(sentTo(r, ROI_SUGGEST_PATH)[0].body, JSON.stringify({ getSuggestedRoiGoalInputs: [
        { PrimaryAID: L, AssistTaskScene: 2, AuthorId: AWEME, MarGoal: 2, DeepExternalAction: 0 },
        { PrimaryAID: L, AssistTaskScene: 2, AuthorId: AWEME, MarGoal: 2, DeepExternalAction: 576 },
    ] }));
    const res = r.json();
    assert.equal(item(r, L).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(res.readBack.compared, ['name', 'mode', 'budget', 'goal', 'roi']);
    assert.equal(res.checks.roiSuggestionHint, '建议目标值不超过 5.31 (the page\'s hint)');
    assert.equal(res.checks.roiSuggestion.platformCode, 3001, 'the 3001 the platform answers with its outputs is kept, not taken for a refusal');
    assert.deepEqual(res.checks.guestShops, { count: 1, complete: true, chosen: GSHOP1 });
    assert.equal(res.evidence.grade, 'A');
    assert.equal(res.evidence.seenOnTheWire, true);
    assert.equal(res.requestedValues.roi, 4.68);
    assert.equal(res.requestedValues.bidYuan, undefined);
    assert.equal(res.requestedValues.audience.newCustomers, 'shop');
    assert.equal(res.warnings.some((w) => /above the platform's suggestion/.test(w)), false, '4.68 is below the suggestion 5.31');
    noSecrets(r);
});

test('net-roi without audience options: no Audience, no GuestShopID, no shop read; the preview names the ROI goal', async () => {
    const r = await go(with_(NET_ROI, '--material', 'live').filter((x, i, a) => !(x === '--videos' || a[i - 1] === '--videos')), freshHeat());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...ROW_READS, get(LIMIT_PATH), post(ROI_SUGGEST_PATH), ...NAME_READS]);
    assert.match(item(r).detail, /控成本追投 · 净成交ROI.*净成交ROI goal 4\.68/);
    const body = r.json().request.body;
    assert.deepEqual(Object.keys(body), ['MarGoal', 'PrimaryAID', 'Scene', 'SmartBidType', 'AggregateCids', 'ExternalAction', 'DeepExternalAction', 'EcpRoi2Goal', 'Budget', 'Name']);
});

test('the ROI suggestion: above it is the page\'s orange tip (a warning, sent); above roi2UpperBound BLOCKS only with whiteListMap.dualCommissionCreationDeliveryLogic; a refused read is kept as unavailable', async () => {
    const above = await go(with_(NET_ROI, '--roi', '6'), freshHeat());
    assert.equal(above.code, 0, above.err);
    assert.match(above.json().warnings.join(' '), /the ROI goal 6 is above the platform's suggestion 5\.31 \(the page: 当前设置偏高，建议最大不超过5\.31/);
    assert.equal(item(above).outcome, 'PREVIEW');

    const capped = freshHeat('ok', { roiSuggest: { ecpRoi2Goal: 5.31, roi2UpperBound: 8.32, whiteListMap: { dualCommissionCreationDeliveryLogic: true } } });
    const blocked = await go([...with_(NET_ROI, '--roi', '9'), '--execute'], capped);
    assert.notEqual(blocked.code, 0);
    assert.match(item(blocked).detail, /above 8\.32 \(the page: 当前设置过高，为保障基本的跑量能力，最大不超过8\.32\)/);
    assert.equal(writesOf(blocked).length, 0);
    const fine = await go(with_(NET_ROI, '--roi', '8'), capped);
    assert.equal(fine.code, 0, fine.err);

    const refused = await go(NET_ROI, freshHeat('ok', { roiCode: 50000 }));
    assert.equal(refused.code, 0, refused.err);
    assert.match(refused.json().checks.roiSuggestion.unavailable, /提示项场景错误/);
});

test('店铺新客 needs one authorised shop: none BLOCKS, two need --guest-shop, a shop that is not authorised BLOCKS, a named authorised one is sent', async () => {
    const none = await go([...NET_ROI, ...NEW_CUSTOMER], freshHeat('ok', { guestShops: [] }));
    assert.match(item(none).detail, /no authorised shop for 店铺新客 \(the page: 店铺选择不能为空/);
    const two = await go([...NET_ROI, ...NEW_CUSTOMER], freshHeat('ok', { guestShops: [GSHOP1, GSHOP2] }));
    assert.match(item(two).detail, /has 2 authorised shops: name the one .* --guest-shop/);
    const other = await go([...NET_ROI, ...NEW_CUSTOMER, '--guest-shop', '900000199'], freshHeat('ok', { guestShops: [GSHOP1, GSHOP2] }));
    assert.match(item(other).detail, /--guest-shop <digits> is not one of the account's 2 authorised shop\(s\)/);
    for (const r of [none, two, other]) assert.equal(writesOf(r).length, 0);
    const named = await go([...NET_ROI, ...NEW_CUSTOMER, '--guest-shop', GSHOP2, '--execute'], freshHeat('ok', { guestShops: [GSHOP1, GSHOP2] }));
    assert.equal(named.code, 0, named.err);
    assert.equal(JSON.parse(writesOf(named)[0].body).GuestShopID, GSHOP2);
    // 店铺新客 with a 直播间成交 task: the same Audience and GuestShopID, the bid kept
    const deal = await go([...CUSTOM, '--new-customers', 'shop', '--execute'], freshHeat());
    assert.equal(deal.code, 0, deal.err);
    assert.equal(writesOf(deal)[0].body, JSON.stringify({ ...BODY_CUSTOM_LIVE, GuestShopID: GSHOP1, Audience: { District: 'all', QcLimitedRegion: 1, EcomGuestType: 1 } }));
});

test('the read-back of a net-roi task compares the goal (169 / 576) and the ROI goal: a task listed with another ROI goal is not a success', async () => {
    const state = freshHeat('ok', { taskTamper: (row) => ({ ...row, ecpRoi2Goal: 4.5 }) });
    const r = await go([...NET_ROI, '--execute'], state);
    assert.notEqual(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r).detail ?? JSON.stringify(r.json().readBack), /its ROI goal is 4\.5, not 4\.68/);
});

// ---- the audit of 2026-12-14 ---------------------------------------------------------------------------------------------------------------------------------------------------------

test('the name search (the baseline, and the read-back when the create named no task) is read to its end among tasks of the same name stem: 9, 10 or 100 of them do not hide the new task; more than its pages hold is not complete', async () => {
    const { task: makeTask } = await import('./qianchuan-heat-tasks-helpers.mjs');
    const sameStem = (n) => Array.from({ length: n }, (_, i) => makeTask({ id: String(1800000000000007000n + BigInt(i)), name: `${NAME}旧${i}` }));
    for (const n of [9, 10, 100]) {
        const r = await go([...CUSTOM, '--execute'], freshHeat('ok', { createNoId: true, tasks: { [L]: sameStem(n) } }));
        assert.equal(r.code, 0, `${n}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', `${n} tasks of the same name stem`);
        assert.deepEqual([r.json().taskListBefore.tasks, r.json().taskListBefore.complete], [n, true], `${n}`);
        assert.equal(r.json().readBack.lookup, 'name');
        assert.deepEqual(r.waits, [], `${n}: the new task is seen at once`);
        assert.equal(writesOf(r).length, 1);
        for (const read of taskReads(r).map((x) => JSON.parse(x.body))) {
            assert.deepEqual(read.Params.SearchFilter, { Type: 1, Keyword: NAME });
            assert.equal(read.Params.PageParams.PageSize, 100);
        }
    }
    // with the id the create answers (the platform's normal answer) the read-back is one task on one page, whatever the plan holds
    const withId = await go([...CUSTOM, '--execute'], freshHeat('ok', { tasks: { [L]: sameStem(100) } }));
    assert.equal(item(withId).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(JSON.parse(taskReads(withId).at(-1).body).Params.PageParams, { Page: 1, PageSize: 10 });
    // more matches than the pages hold: no baseline, so no task is called new (never a guess)
    const many = await go([...CUSTOM, '--execute'], freshHeat('ok', { createNoId: true, tasks: { [L]: sameStem(300) } }));
    assert.equal(many.code, 1);
    assert.equal(item(many).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(many.json().taskListBefore.complete, false);
    assert.equal(many.json().readBack.baseline, 'incomplete');
    assert.equal(writesOf(many).length, 1, 'the create is never sent again');
});

test('a new task whose row is not recognised yet (the list gives it without its material entry for a moment) is read again — reads only; one that stays unrecognised is not a success', async () => {
    const NEW_ID = '8000000000000000001';
    // the first two reads after the create lack the task's assistTaskMaterialInfoMap entry (list reads: 1 the baseline, 2 and 3 the read-back), the third has it
    const state = freshHeat('ok', { taskList: { materials: { [NEW_ID]: null }, listHook: (n, sub) => { if (n === 4) delete sub.materials[NEW_ID]; } } });
    const r = await go([...CUSTOM, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().taskId, NEW_ID);
    assert.deepEqual(r.waits, [2500, 4000]);
    assert.equal(r.json().readBack.reads, 3);
    assert.equal(writesOf(r).length, 1, 'the create is never sent again');
    const never = await go([...CUSTOM, '--execute'], freshHeat('ok', { taskList: { materials: { [NEW_ID]: null } } }));
    assert.equal(never.code, 1);
    assert.equal(item(never).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(never.waits, [2500, 4000, 6000]);
    assert.equal(writesOf(never).length, 1);
});

test('店铺新客: the shop list is complete only when read to its end — a page count the answer does not carry (null, "", missing, 0) is unknown, not "one page"; a shop id that is not an id is SCHEMA_MISMATCH', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => String(900000201 + i));
    const eleventh = '900000299';
    const page = (pagination) => ({ q }) => {
        const n = Number(q.page);
        const rows = [...ten, eleventh].slice((n - 1) * 10, n * 10).map((shopId) => ({ ecpShopInfo: { shopId } }));
        return { status_code: 0, message: 'success', data: { ecpShopAuthorications: rows, ...(pagination === undefined ? {} : { pagination }) } };
    };
    for (const pagination of [{ totalPage: null }, { totalPage: '' }, {}, undefined, { totalPage: 0 }, { totalPage: '0' }, { totalPage: 'x' }, { totalPage: 1.5 }]) {
        const words = JSON.stringify(pagination);
        // nothing named: ten shops read and more may follow — never "has 10 authorised shops"
        const open = await go([...NET_ROI, ...NEW_CUSTOMER], freshHeat('ok', { broken: { [SHOPS_PATH]: page(pagination) } }));
        assert.deepEqual(open.json().checks.guestShops, { count: 10, complete: false }, words);
        assert.match(item(open).detail, /has 10\+ authorised shops: name the one .* --guest-shop/, words);
        assert.equal(sentTo(open, SHOPS_PATH).length, 1, words);
        // a shop on a page that was not read is not called "not authorised"
        const beyond = await go([...NET_ROI, ...NEW_CUSTOMER, '--guest-shop', eleventh, '--execute'], freshHeat('ok', { broken: { [SHOPS_PATH]: page(pagination) } }));
        assert.equal(beyond.code, 1, words);
        assert.match(item(beyond).detail, /is not among the 10 authorised shop\(s\) read, and the shop list was not read to its end/, words);
        assert.doesNotMatch(item(beyond).detail, /is not one of the account's/, words);
        assert.equal(writesOf(beyond).length, 0, words);
        // a single shop is not chosen by itself on a list whose end is not known; named, it is sent
        const single = () => ({ status_code: 0, message: 'success', data: { ecpShopAuthorications: [{ ecpShopInfo: { shopId: GSHOP1 } }], ...(pagination === undefined ? {} : { pagination }) } });
        const alone = await go([...NET_ROI, ...NEW_CUSTOMER], freshHeat('ok', { broken: { [SHOPS_PATH]: single } }));
        assert.match(item(alone).detail, /has 1\+ authorised shops: name the one/, words);
        const named = await go([...NET_ROI, ...NEW_CUSTOMER, '--guest-shop', GSHOP1, '--execute'], freshHeat('ok', { broken: { [SHOPS_PATH]: single } }));
        assert.equal(named.code, 0, `${words}: ${named.err}`);
        assert.equal(JSON.parse(writesOf(named)[0].body).GuestShopID, GSHOP1);
    }
    // a page count the answer carries is followed, as text or as a number
    for (const totalPage of ['2', 2]) {
        const found = await go([...NET_ROI, ...NEW_CUSTOMER, '--guest-shop', eleventh], freshHeat('ok', { broken: { [SHOPS_PATH]: page({ totalPage }) } }));
        assert.deepEqual(found.json().checks.guestShops, { count: 11, complete: true, chosen: eleventh }, String(totalPage));
        assert.equal(sentTo(found, SHOPS_PATH).length, 2);
    }
    // an empty page is the end, whatever the count says
    const none = await go([...NET_ROI, ...NEW_CUSTOMER], freshHeat('ok', { broken: { [SHOPS_PATH]: () => ({ status_code: 0, message: 'success', data: { ecpShopAuthorications: [] } }) } }));
    assert.deepEqual(none.json().checks.guestShops, { count: 0, complete: true });
    assert.match(item(none).detail, /no authorised shop for 店铺新客/);
    for (const shopId of ['0', '0900000101']) {
        const zero = await go([...NET_ROI, ...NEW_CUSTOMER, '--execute'], freshHeat('ok', { guestShops: [shopId] }));
        assert.equal(zero.code, 1, shopId);
        assert.match(zero.err, /SCHEMA_MISMATCH.*ecpShopAuthorications\[0\]\.ecpShopInfo\.shopId is a string, not an id/, shopId);
        assert.doesNotMatch(zero.err, /INTERNAL|TypeError/, shopId);
        assert.equal(writesOf(zero).length, 0, shopId);
    }
});


// ---- 千川乘方 · 推直播间（adlabScene 1）：2026-12-15 在乘方表「调控工具 → 素材/人群追投 → 创建」拦截下实抓的三个请求体（放量 / 综合营销ROI / 直播间成交）

test('乘方推直播间计划：计划行读乘方表（list-summary → list-required AdlabScene 1 → list-optional { SessionId, SessionID, ListAdsModules }），三种组合的请求体与实抓逐键一致', async () => {
    const O = '1883000000000000777';
    const state = () => freshHeat('ok', {
        plans: { ...freshHeat().plans, [O]: plan({ name: '测试乘方直播计划', marGoal: 2, smartBidType: 0, budget: '30000000000', adlabScene: 1 }) },
        rows: { ...freshHeat().rows, [O]: { assistTaskInfoMap: { 2: openEntry() }, aggregateCid: CID, budget: '30000000000' } },
        taskList: { configMode: overallHeatConfig },
    });
    const cases = [
        [['--id', O, '--mode', 'nobid', '--material', 'live', '--budget', '100', '--duration', '1', '--name', NAME],
            { MarGoal: 2, PrimaryAID: O, Scene: 2, SmartBidType: 7, AggregateCids: [CID], Budget: 10000000, Duration: 3600, Name: NAME }],
        [['--id', O, '--mode', 'custom', '--goal', 'net-roi', '--material', 'live', '--budget', '100', '--roi', '3', '--name', NAME],
            { MarGoal: 2, PrimaryAID: O, Scene: 2, SmartBidType: 0, AggregateCids: [CID], ExternalAction: 169, DeepExternalAction: 576, EcpRoi2Goal: 3, Budget: 10000000, Name: NAME }],
        [['--id', O, '--mode', 'custom', '--goal', 'deal', '--material', 'live', '--budget', '300', '--bid', '30', '--name', NAME],
            { MarGoal: 2, PrimaryAID: O, Scene: 2, SmartBidType: 0, AggregateCids: [CID], ExternalAction: 169, DeepExternalAction: 0, Budget: 30000000, Bid: 3000000, Name: NAME }],
    ];
    for (const [argv, want] of cases) {
        const st = state();
        const r = await go(argv, st);
        assert.equal(r.code, 0, r.err);
        assert.equal(item(r, O).blocked, false, item(r, O).detail);
        const body = r.json().request.body;
        assert.deepEqual(Object.keys(body), Object.keys(want), argv.join(' '));
        assert.deepEqual({ ...body, AggregateCids: body.AggregateCids?.length }, { ...want, AggregateCids: want.AggregateCids.length }, argv.join(' '));
        assert.equal(st.overallLists[0].Params.AdFilter.AdlabScene, 1);
        assert.deepEqual(Object.keys(st.optionalBodies.at(-1)), ['SessionId', 'SessionID', 'ListAdsModules']);
    }
});
