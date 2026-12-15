import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as boostTasks from '../src/commands/qianchuan/boost-tasks.mjs';
import { RAISE_TARGETS, projectEntry, projectLiveRaiseTask } from '../src/commands/qianchuan/boost-tasks.mjs';
import { LIVE_RAISE_DATASET, LIVE_RAISE_METRICS } from '../src/commands/qianchuan/boost-common.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { detailOf } from './qianchuan-plan-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';
import {
    A, AAVID, B, DETAIL_PATH, GFVERSION, LATEST_PATH, LIST_PATH, LIVE, TASK, TASK_2, boostPlatform, endedRaiseRow, freshBoost, historyEntry, makeBoostGo, noSecrets, pageFactory, raiseRow, raiseStats,
    raw, runCommand, sentTo,
} from './qianchuan-boost-helpers.mjs';

// `qianchuan boost-tasks` (QC-16, read only):
//   - 推直播间 plan (全域, marGoal 2): reads the 调控 → 一键调速 list (POST /ad/api/pmc/v1/uni-promotion/ad/list-required, dataset live_roi2_onekeyspeed, AssistTaskScene 1; evidence grade A, captured 2026-12-02 / 2026-12-07).
//   - 推商品 plan (marGoal 1): reads the legacy data panel list (POST /ad/api/data/agw/uni/prom/get-ad-lab-interfere-list; evidence grade B).
// First reads GET /ad/api/creation/v1/ad/ad-detail-plus to tell the plan kind apart. Every id, name and number here is made up.

const NAME = 'boost-tasks';
const go = makeBoostGo(boostTasks, NAME);
const DAY = '2026-09-20';
const LIVE_DAY = '2026-12-07';
const at = (day, h, m, over = {}) => historyEntry({ StartTime: `${day} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`, EndTime: `${day} ${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`, ...over });
const bodies = (r) => sentTo(r, LATEST_PATH).map((s) => JSON.parse(s.body));
const liveBodies = (r) => sentTo(r, LIST_PATH).map((s) => JSON.parse(s.body));

test('the help states both paths (live grade A list-required + product grade B get-ad-lab-interfere-list), units, empty semantics and HTTP status', () => {
    const help = boostTasks.help;
    assert.match(help.split('\n')[0], /^dy qianchuan boost-tasks — the 起量任务 of one 全域推广 plan: start, end, extra budget \(read only\)$/);
    assert.match(help, /ad-detail-plus/);
    assert.match(help, /live_roi2_onekeyspeed/);
    assert.match(help, /\/ad\/api\/pmc\/v1\/uni-promotion\/ad\/list-required/);
    assert.match(help, /EVIDENCE GRADE A/);
    assert.match(help, /get-ad-lab-interfere-list/);
    assert.match(help, /budgetUnits \(1\/100000 yuan, digits\)/);
    assert.match(help, /An empty result means "the platform lists no 起量任务 for this plan \(on that day\)"/);
    assert.match(help, /EVIDENCE GRADE B/);
    assert.match(help, /The HTTP form has not been sampled/);
    assert.match(help, /--transport <t>/);
    assert.deepEqual(RAISE_TARGETS, { 0: 'UnKnow', 1: 'LiveRoomBuy', 2: 'LiveRoomHeat' });
});

test('usage errors come before a transport exists — the account first — and nothing is sent: the id, --date, --max-pages, an unknown option', async () => {
    const cases = [
        [['--aavid', 'abc'], /--aavid must be digits/],
        [[], /--id is required/],
        [['--id', 'abc'], /not an id/],
        [['--id', `${A},${B}`], /at most 1|takes at most 1/],
        [['--id', A, '--date', '2026-9-20'], /--date must be a date/],
        [['--id', A, '--date', '2026-02-30'], /--date must be a date/],
        [['--id', A, '--date', '2999-01-01'], /--date is after tomorrow/],
        [['--id', A, '--max-pages', '0'], /--max-pages/],
        [['--id', A, '--max-pages', 'x'], /--max-pages/],
        [['--id', A, '--bogus'], /unknown option --bogus/],
        [['--id', A, '--execute'], /unknown option --execute/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshBoost(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, [], `nothing was asked: ${argv.join(' ')}`);
    }
});

// ---- 推商品 plan (marGoal 1): legacy get-ad-lab-interfere-list path

test('推商品 plan without --date reads ad-detail-plus then asks newest task (PageSize 1, no range) and its start day in full (PageSize 100)', async () => {
    const state = freshBoost('ok', { history: { [A]: [at(DAY, 10, 0, { Budget: 12345000 }), at(DAY, 8, 30, { Budget: 5000000, RaiseTarget: 1 }), at('2026-09-19', 9, 0)] } });
    const r = await go(['--id', A], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(sentTo(r, DETAIL_PATH).length, 1);
    assert.equal(sentTo(r, LIST_PATH).length, 0, 'product plan never calls live list-required');
    assert.deepEqual(bodies(r), [
        { AdID: A, InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 1, PageSize: 1 } },
        { AdID: A, InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 1, PageSize: 100 }, StartTimeRange: { StartTime: `${DAY} 00:00:00`, EndTime: `${DAY} 23:59:59` } },
    ]);
    for (const s of sentTo(r, LATEST_PATH)) {
        assert.equal(s.method, 'POST');
        assert.equal(s.path, '/ad/api/data/agw/uni/prom/get-ad-lab-interfere-list');
        assert.deepEqual(s.query, { aavid: AAVID, gfversion: GFVERSION }, 'the account in the query only');
        assert.ok(!s.body.includes(AAVID), 'and never in the body');
        assert.ok(!s.headers.some(([k]) => /^qc-/i.test(k)), 'a read carries no request-layer signature');
    }
    const res = r.json();
    assert.equal(res.source, 'interfere-list');
    assert.deepEqual([res.plan.id, res.plan.marGoal, res.plan.kind], [A, 1, 'product']);
    assert.equal(res.day, DAY);
    assert.equal(res.returned, 2, 'the other day is not listed');
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.equal(res.rowShape, 'unverified');
    assert.deepEqual(res.newest, { startTime: `${DAY} 10:00:00`, endTime: `${DAY} 11:00:00`, budgetUnits: '12345000', budgetYuan: '123.45', raiseTarget: 0, raiseTargetName: 'UnKnow' });
    assert.deepEqual(res.rows[1], { startTime: `${DAY} 08:30:00`, endTime: `${DAY} 09:30:00`, budgetUnits: '5000000', budgetYuan: '50', raiseTarget: 1, raiseTargetName: 'LiveRoomBuy' });
});

test('推商品 plan with --date asks only that day (one request per page), and an empty plan answers an empty list', async () => {
    const state = freshBoost('ok', { history: { [A]: [at(DAY, 10, 0), at('2026-09-19', 9, 0)] } });
    const r = await go(['--id', A, '--date', DAY], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(bodies(r).length, 1);
    assert.deepEqual(bodies(r)[0].StartTimeRange, { StartTime: `${DAY} 00:00:00`, EndTime: `${DAY} 23:59:59` });
    assert.equal(r.json().returned, 1);
    const none = await go(['--id', A], freshBoost());
    assert.equal(none.code, 0, none.err);
    assert.equal(bodies(none).length, 1, 'no newest task: no day to list');
    assert.deepEqual(none.json().rows, []);
    assert.equal(none.json().day, null);
    assert.equal(none.json().complete, true);
    assert.equal(none.json().newest, null);
    assert.equal(none.json().source, 'interfere-list');
    const quiet = await go(['--id', A, '--date', '2026-08-01'], state);
    assert.deepEqual(quiet.json().rows, []);
    assert.equal(quiet.json().complete, true);
    assert.equal(quiet.json().rowShape, undefined, 'no rows: no row shape to be unsure about');
});

test('推商品 plan paging: more than one page is read up to TotalPage; --max-pages ends it as not complete', async () => {
    const many = Array.from({ length: 230 }, (_, i) => at(DAY, 0, 0, { StartTime: `${DAY} ${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:59`, EndTime: `${DAY} 23:59:59`, Budget: 1000000 + i }));
    const state = freshBoost('ok', { history: { [A]: many } });
    const full = await go(['--id', A, '--date', DAY], state);
    assert.equal(full.code, 0, full.err);
    assert.equal(full.json().returned, 230);
    assert.equal(full.json().pages, 3);
    assert.equal(full.json().totalPages, 3);
    assert.equal(full.json().complete, true);
    assert.deepEqual(bodies(full).map((b) => b.PageParams), [{ Page: 1, PageSize: 100 }, { Page: 2, PageSize: 100 }, { Page: 3, PageSize: 100 }]);
    const cut = await go(['--id', A, '--date', DAY, '--max-pages', '2'], state);
    assert.equal(cut.json().returned, 200);
    assert.equal(cut.json().pages, 2);
    assert.equal(cut.json().complete, false, 'the platform said there was more');
    assert.equal(bodies(cut).length, 2);
});

test('推商品 plan: repeated row is counted and not complete; empty page promising more is SCHEMA_MISMATCH', async () => {
    const same = at(DAY, 10, 0);
    const dup = await go(['--id', A, '--date', DAY], freshBoost('ok', { history: { [A]: [same, { ...same }] } }));
    assert.equal(dup.code, 0, dup.err);
    assert.equal(dup.json().repeatedRows, 1);
    assert.equal(dup.json().complete, false);
    assert.equal(dup.json().returned, 2);
    const empty = await go(['--id', A, '--date', DAY], freshBoost('ok', { latestBroken: () => ({ status_code: 0, message: 'success', data: { InterfereInfos: [], Pagination: { TotalPage: 2 } } }) }));
    assert.equal(empty.code, 1);
    assert.match(empty.err, /SCHEMA_MISMATCH.*reports 2 pages but page 1 has no entries/s);
    assert.equal(empty.out, '');
});

test('推商品 plan --raw returns the entries exactly as the platform sent them', async () => {
    const entry = at(DAY, 10, 0, { Extra: 'kept', RaiseTarget: 2 });
    const r = await go(['--id', A, '--date', DAY, '--raw'], freshBoost('ok', { history: { [A]: [entry] } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [entry]);
    assert.equal(r.json().returned, 1);
});

test('推商品 plan: answer shape violations are SCHEMA_MISMATCH (exit 1, nothing on stdout), never "no tasks"', async () => {
    const answer = (data) => () => ({ status_code: 0, message: 'success', data });
    const cases = [
        ['no data', () => ({ status_code: 0, message: 'success' }), /"data" is missing or not an object/],
        ['no Pagination', answer({ InterfereInfos: [] }), /"Pagination" is missing or not an object/],
        ['a list that is not a list', answer({ InterfereInfos: {}, Pagination: { TotalPage: 1 } }), /"InterfereInfos" is not a list/],
        ['a missing list with pages', answer({ Pagination: { TotalPage: 1 } }), /"InterfereInfos" is missing although the platform reports 1 page/],
        ['an entry that is not an object', answer({ InterfereInfos: [null], Pagination: { TotalPage: 1 } }), /entry 0.*not an object/],
        ['an entry without times', answer({ InterfereInfos: [{ Budget: 1 }], Pagination: { TotalPage: 1 } }), /StartTime/],
        ['an entry with a budget that is text', answer({ InterfereInfos: [{ StartTime: `${DAY} 10:00:00`, EndTime: `${DAY} 11:00:00`, Budget: 'lots' }], Pagination: { TotalPage: 1 } }), /"Budget"/],
        ['a page count that is text', answer({ InterfereInfos: [], Pagination: { TotalPage: '1' } }), /TotalPage/],
    ];
    for (const [label, latestBroken, pattern] of cases) {
        const r = await go(['--id', A, '--date', DAY], freshBoost('ok', { latestBroken }));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: nothing on stdout`);
    }
    // the newest entry's day cannot be read
    const odd = await go(['--id', A], freshBoost('ok', { history: { [A]: [historyEntry({ StartTime: 'soon' })] } }));
    assert.equal(odd.code, 1);
    assert.match(odd.err, /SCHEMA_MISMATCH.*StartTime is not text that begins with a date/s);
});

// ---- 推直播间 plan (marGoal 2): captured 调控 → 一键调速 list-required path

test('推直播间 plan: reads ad-detail-plus then POST list-required (live_roi2_onekeyspeed, AssistTaskScene 1, PageSize 10) — exact captured body, never calls get-ad-lab-interfere-list', async () => {
    const runningTask = raiseRow({
        id: TASK, name: '直播测试起量_运行中', budget: '40000000', startTime: '1796608800', endTime: '1796617800', dailyDeliverySeconds: '5400',
        createTime: '1796608700', modifyTime: '1796609000', externalAction: 169, externalActionName: '直播间支付',
    });
    const endedTask = endedRaiseRow({
        id: TASK_2, name: '直播测试起量_已终止', budget: '25000000', startTime: '1796176800', endTime: '1796184000', dailyDeliverySeconds: '7200',
        createTime: '1796176700', modifyTime: '1796180000', externalAction: 492, externalActionName: '直播间人气',
    });
    const state = freshBoost('ok', {
        liveRaise: { [LIVE]: [runningTask, endedTask] },
        liveRaiseStats: { [LIVE]: { [TASK]: raiseStats(), [TASK_2]: raiseStats({ statCostForRoi2Assist: { value: 0, controlType: 1, valueStr: '0.00' } }) } },
    });
    const r = await go(['--id', LIVE, '--date', LIVE_DAY], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(sentTo(r, DETAIL_PATH).length, 1);
    assert.equal(sentTo(r, LATEST_PATH).length, 0, 'live plan never asks legacy get-ad-lab-interfere-list');
    assert.equal(liveBodies(r).length, 1);
    assert.deepEqual(liveBodies(r)[0], {
        _origin_ajax_: 1,
        UseNewChain: true,
        Params: {
            SophonxDataSetKey: LIVE_RAISE_DATASET,
            AdFilter: {
                MarGoal: 2,
                DataTimeRange: { StartTime: `${LIVE_DAY} 00:00:00`, EndTime: `${LIVE_DAY} 23:59:59` },
                AssistTaskFilter: { PrimaryAID: LIVE, AssistTaskScene: 1 },
            },
            OrderBy: { Type: 2, Field: 'create_time' },
            PageParams: { Page: 1, PageSize: 10 },
            Metrics: [...LIVE_RAISE_METRICS],
            ListAdsModules: [10, 31],
        },
        aavid: AAVID,
    });
    // Verify exact key order matches the 2026-12-07 capture
    assert.deepEqual(Object.keys(liveBodies(r)[0]), ['_origin_ajax_', 'UseNewChain', 'Params', 'aavid']);
    assert.deepEqual(Object.keys(liveBodies(r)[0].Params), ['SophonxDataSetKey', 'AdFilter', 'OrderBy', 'PageParams', 'Metrics', 'ListAdsModules']);
    assert.deepEqual(sentTo(r, LIST_PATH)[0].query, { aavid: AAVID, gfversion: GFVERSION });
    assert.ok(!sentTo(r, LIST_PATH)[0].headers.some(([k]) => /^qc-/i.test(k)), 'a read carries no write signature');

    const res = r.json();
    assert.equal(res.source, 'live-raise-list');
    assert.deepEqual([res.plan.id, res.plan.marGoal, res.plan.kind], [LIVE, 2, 'live']);
    assert.equal(res.day, LIVE_DAY);
    assert.equal(res.dataSetKey, 'live_roi2_onekeyspeed');
    assert.equal(res.metrics.length, 14);
    assert.equal(res.total, 2);
    assert.equal(res.totalPages, 1);
    assert.equal(res.returned, 2);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.equal(res.tasksWithoutStats, 0);
    assert.equal(res.rowShape, undefined, 'live shape is grade A, not unverified');
    assert.deepEqual([res.evidence.grade, res.evidence.seenOnTheWire], ['A', true]);

    const [row0, row1] = res.rows;
    assert.equal(row0.id, TASK);
    assert.equal(row0.name, '直播测试起量_运行中');
    assert.deepEqual(row0.status, { code: 0, name: '调控中', running: true, ended: false, deleted: false, failed: false });
    assert.equal(row0.adOptType, 0);
    assert.equal(row0.smartBidType, 7);
    assert.equal(row0.budgetUnits, '40000000');
    assert.equal(row0.budgetYuan, '400');
    assert.equal(row0.durationSeconds, 9000, 'computed from endTime - startTime (2.5h), even when dailyDeliverySeconds was 5400');
    assert.equal(row0.durationHours, '2.5');
    assert.equal(row0.startTime, '1796608800');
    assert.match(row0.startTimeText, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.equal(row0.externalAction, 169);
    assert.equal(row0.externalActionName, '直播间支付');
    assert.deepEqual(row0.target, { name: 'buy', label: '直播间购买' });
    assert.equal(row0.metrics.stat_cost_for_roi2_assist.value, 123.45);
    assert.equal(row0.metrics.stat_cost_for_roi2_assist.valueStr, '123.45');
    assert.equal(row0.metrics.stat_cost_for_roi2_assist.label, '调控消耗');
    assert.equal(row0.metrics.stat_cost_for_roi2_assist.unit, 'Yuan');
    assert.equal(row0.metrics.stat_cost_for_roi2_assist.known, true);
    assert.equal(row0.metrics.total_prepay_and_pay_settle_roi2_1h_assist.valueStr, '4.37');
    assert.equal(row0.operations.finish.visible, true);
    assert.deepEqual(row0.editOperation, { editable: true, msg: null });

    assert.equal(row1.id, TASK_2);
    assert.deepEqual(row1.status, { code: 51, name: '已终止', running: false, ended: true, deleted: false, failed: false });
    assert.equal(row1.adOptType, 1);
    assert.equal(row1.budgetYuan, '250');
    assert.equal(row1.durationHours, '2');
    assert.equal(row1.externalAction, 492);
    assert.deepEqual(row1.target, { name: 'popularity', label: '直播间人气' });
    assert.equal(row1.operations.finish, undefined);
    assert.equal(row1.operations.delete.visible, true);
    assert.deepEqual(row1.editOperation, { editable: false, msg: '已删除或调控结束的任务无法编辑' });
    noSecrets(r);
});

test('推直播间 plan without --date defaults DataTimeRange to today (Beijing); an empty live list returns 0 rows cleanly', async () => {
    const empty = await go(['--id', LIVE], freshBoost());
    assert.equal(empty.code, 0, empty.err);
    assert.equal(liveBodies(empty).length, 1);
    assert.match(liveBodies(empty)[0].Params.AdFilter.DataTimeRange.StartTime, /^\d{4}-\d{2}-\d{2} 00:00:00$/);
    assert.match(liveBodies(empty)[0].Params.AdFilter.DataTimeRange.EndTime, /^\d{4}-\d{2}-\d{2} 23:59:59$/);
    const res = empty.json();
    assert.equal(res.source, 'live-raise-list');
    assert.deepEqual(res.rows, []);
    assert.equal(res.total, 0);
    assert.equal(res.returned, 0);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.match(res.note, /lists no 一键起量 tasks/);
    // Also succeeds if platform reports totalPage: 1 with totalNum: "0" and adInfos: []
    const emptyPage1 = await go(['--id', LIVE, '--date', LIVE_DAY], freshBoost('ok', {
        liveRaiseBroken: () => ({ status_code: 0, message: 'success', data: { adInfos: [], adStatsMap: {}, moduleErrors: {}, pagination: { page: 1, pageSize: 10, totalPage: 1, totalNum: '0' } } }),
    }));
    assert.equal(emptyPage1.code, 0, emptyPage1.err);
    assert.equal(emptyPage1.json().complete, true);
    assert.equal(emptyPage1.json().returned, 0);
});

test('推直播间 plan paging: reads multiple pages of 10 up to totalPage; --max-pages stops early as not complete', async () => {
    const many = Array.from({ length: 25 }, (_, i) => endedRaiseRow({ id: String(2000000000000000100n + BigInt(i)), name: `测试起量_${i}` }));
    const stats = Object.fromEntries(many.map((row) => [row.id, raiseStats()]));
    const state = freshBoost('ok', { liveRaise: { [LIVE]: many }, liveRaiseStats: { [LIVE]: stats } });

    const full = await go(['--id', LIVE, '--date', LIVE_DAY], state);
    assert.equal(full.code, 0, full.err);
    assert.deepEqual(liveBodies(full).map((b) => b.Params.PageParams), [{ Page: 1, PageSize: 10 }, { Page: 2, PageSize: 10 }, { Page: 3, PageSize: 10 }]);
    assert.equal(full.json().total, 25);
    assert.equal(full.json().totalPages, 3);
    assert.equal(full.json().returned, 25);
    assert.equal(full.json().pages, 3);
    assert.equal(full.json().complete, true);

    const cut = await go(['--id', LIVE, '--date', LIVE_DAY, '--max-pages', '2'], state);
    assert.equal(cut.code, 0, cut.err);
    assert.equal(cut.json().returned, 20);
    assert.equal(cut.json().pages, 2);
    assert.equal(cut.json().total, 25);
    assert.equal(cut.json().totalPages, 3);
    assert.equal(cut.json().complete, false);
    assert.equal(liveBodies(cut).length, 2);
});

test('推直播间 plan edge cases: absent adStatsMap reads unknown (never zero), extra metric keys recorded, renamed metric keys throw SCHEMA_MISMATCH, duplicateIds / totalExceeded / missing pagination / moduleErrors / --raw', async () => {
    // Missing adStatsMap entry -> statsSent false, metricsUnknown, tasksWithoutStats = 1, known false
    const noStats = await go(['--id', LIVE, '--date', LIVE_DAY], freshBoost('ok', { liveRaise: { [LIVE]: [endedRaiseRow()] } }));
    assert.equal(noStats.code, 0, noStats.err);
    assert.equal(noStats.json().tasksWithoutStats, 1);
    assert.equal(noStats.json().rows[0].statsSent, false);
    assert.equal(noStats.json().rows[0].metrics.stat_cost_for_roi2_assist.known, false);
    assert.equal(noStats.json().rows[0].metrics.stat_cost_for_roi2_assist.value, null);
    assert.equal(noStats.json().rows[0].metricsUnknown.length, 14);
    assert.match(noStats.err, /adStatsMap carried no entry for 1 of 1 task/);

    // Extra unknown metric key alongside all 14 expected keys -> succeeds and records unmatchedMetricKeys
    const extraKey = await go(['--id', LIVE, '--date', LIVE_DAY], freshBoost('ok', {
        liveRaise: { [LIVE]: [endedRaiseRow()] },
        liveRaiseStats: { [LIVE]: { [TASK]: raiseStats({ brandNewPlatformMetric: { value: 9, controlType: 1, valueStr: '9' } }) } },
    }));
    assert.equal(extraKey.code, 0, extraKey.err);
    assert.deepEqual(extraKey.json().rows[0].unmatchedMetricKeys, ['brandNewPlatformMetric']);

    // Renamed metric key (missing expected key + unknown key present) -> SCHEMA_MISMATCH
    const renamed = await go(['--id', LIVE, '--date', LIVE_DAY], freshBoost('ok', {
        liveRaise: { [LIVE]: [endedRaiseRow()] },
        liveRaiseStats: { [LIVE]: { [TASK]: { metrics: { renamedCostKey: { value: 50, controlType: 1, valueStr: '50.00' } } } } },
    }));
    assert.equal(renamed.code, 1);
    assert.match(renamed.err, /SCHEMA_MISMATCH.*no number is read as zero/);
    assert.equal(renamed.out, '');

    // Duplicate task id across pages -> duplicateIds, complete false
    const dup = await go(['--id', LIVE, '--date', LIVE_DAY], freshBoost('ok', {
        liveRaiseBroken: (body) => ({
            status_code: 0, message: 'success',
            data: {
                adInfos: [endedRaiseRow({ id: TASK })], adStatsMap: { [TASK]: raiseStats() }, moduleErrors: {},
                pagination: { page: body.Params.PageParams.Page, pageSize: 10, totalPage: 2, totalNum: '2' },
            },
        }),
    }));
    assert.equal(dup.code, 0, dup.err);
    assert.deepEqual(dup.json().duplicateIds, [TASK]);
    assert.equal(dup.json().complete, false);

    // totalNum smaller than returned rows -> totalExceeded, complete false
    const lagged = await go(['--id', LIVE, '--date', LIVE_DAY], freshBoost('ok', {
        liveRaiseBroken: () => ({
            status_code: 0, message: 'success',
            data: {
                adInfos: [endedRaiseRow({ id: TASK }), endedRaiseRow({ id: TASK_2 })],
                adStatsMap: { [TASK]: raiseStats(), [TASK_2]: raiseStats() }, moduleErrors: {},
                pagination: { page: 1, pageSize: 10, totalPage: 1, totalNum: '1' },
            },
        }),
    }));
    assert.equal(lagged.code, 0, lagged.err);
    assert.deepEqual(lagged.json().totalExceeded, { reported: 1, returned: 2 });
    assert.equal(lagged.json().complete, false);
    assert.equal(lagged.json().returned, 2);

    // Missing pagination + non-empty moduleErrors -> ends on short page, records moduleErrors & notes
    const noPag = await go(['--id', LIVE, '--date', LIVE_DAY], freshBoost('ok', {
        liveRaiseBroken: () => ({
            status_code: 0, message: 'success',
            data: { adInfos: [endedRaiseRow()], adStatsMap: { [TASK]: raiseStats() }, moduleErrors: { 10: 'stats degraded' } },
        }),
    }));
    assert.equal(noPag.code, 0, noPag.err);
    assert.equal(noPag.json().total, null);
    assert.equal(noPag.json().complete, true);
    assert.deepEqual(noPag.json().moduleErrors, [{ page: 1, moduleErrors: { 10: 'stats degraded' } }]);

    // --raw preserves raw ad, stats and dimensions
    const row = endedRaiseRow({ ExtraField: 'raw-kept' });
    const rawRes = await go(['--id', LIVE, '--date', LIVE_DAY, '--raw'], freshBoost('ok', {
        liveRaise: { [LIVE]: [row] },
        liveRaiseStats: { [LIVE]: { [TASK]: raiseStats() } },
    }));
    assert.equal(rawRes.code, 0, rawRes.err);
    assert.equal(rawRes.json().rows[0].ad.ExtraField, 'raw-kept');
    assert.equal(rawRes.json().rows[0].stats.metrics.statCostForRoi2Assist.value, 123.45);
    assert.equal(rawRes.json().rows[0].dimensions.dimensions.assistAid.value, TASK);
});

test('推直播间 plan: 乘方 live plan (adlabScene 1) reads the 乘方 detail page\'s 一键调速 list (dataset overall_live_roi2_onekeyspeed, 17 metrics, no _origin_ajax_ / aavid in the body — captured 2026-12-15); malformed live answers are SCHEMA_MISMATCH', async () => {
    const overallState = freshBoost('ok', { liveRaise: { [LIVE]: [endedRaiseRow()] } });
    overallState.readBroken = (asked) => {
        if (asked !== LIVE) return null;
        const out = detailOf(asked, overallState.plans[asked]);
        out.data.adDetailInfo.autoManageCmd = { adlabScene: 1 };
        return out;
    };
    const overall = await go(['--id', LIVE, '--date', LIVE_DAY], overallState);
    assert.equal(overall.code, 0, overall.err);
    const [body] = liveBodies(overall);
    assert.deepEqual(Object.keys(body), ['UseNewChain', 'Params']);
    assert.equal(body.Params.SophonxDataSetKey, 'overall_live_roi2_onekeyspeed');
    assert.deepEqual(body.Params.AdFilter.AssistTaskFilter, { PrimaryAID: LIVE, AssistTaskScene: 1 });
    assert.deepEqual(body.Params.ListAdsModules, [10, 31]);
    assert.equal(body.Params.Metrics.length, 17);
    assert.deepEqual(body.Params.Metrics.slice(11, 14), ['stat_cost_for_overall_roi2_assist', 'total_prepay_and_pay_settle_overall_roi2_1h_assist', 'total_cost_per_pay_order_settle_for_overall_roi2_1h_assist']);
    const res = overall.json();
    assert.equal(res.dataSetKey, 'overall_live_roi2_onekeyspeed');
    assert.equal(res.plan.adlabScene, 1);
    assert.equal(res.returned, 1);
    assert.equal(res.metrics.length, 17);
    assert.match(res.evidence.basis, /乘方详情页/);
    assert.equal(sentTo(overall, LATEST_PATH).length, 0);

    const ans = (data) => () => ({ status_code: 0, message: 'success', data });
    const badCases = [
        ['missing data', () => ({ status_code: 0, message: 'success' }), /"data" is missing or not an object/],
        ['missing adInfos', ans({ pagination: { page: 1, pageSize: 10, totalPage: 0, totalNum: '0' } }), /"data\.adInfos" is missing or not a list/],
        ['adInfos object', ans({ adInfos: {}, pagination: { page: 1, pageSize: 10, totalPage: 1, totalNum: '1' } }), /"data\.adInfos" is missing or not a list/],
        ['row is plan itself', ans({ adInfos: [endedRaiseRow({ id: LIVE })], pagination: { page: 1, pageSize: 10, totalPage: 1, totalNum: '1' } }), /did not apply AssistTaskFilter/],
        ['row missing id', ans({ adInfos: [{ name: 'no id' }], pagination: { page: 1, pageSize: 10, totalPage: 1, totalNum: '1' } }), /carries no id/],
        ['bad pagination.totalNum', ans({ adInfos: [], pagination: { page: 1, pageSize: 10, totalPage: 0, totalNum: 'many' } }), /totalNum/],
        ['bad adStatsMap', ans({ adInfos: [], adStatsMap: [], pagination: { page: 1, pageSize: 10, totalPage: 0, totalNum: '0' } }), /adStatsMap/],
        ['empty page promising more', ans({ adInfos: [], pagination: { page: 1, pageSize: 10, totalPage: 2, totalNum: '15' } }), /reports 2 pages but page 1 has no entries/],
    ];
    for (const [label, liveRaiseBroken, pattern] of badCases) {
        const r = await go(['--id', LIVE, '--date', LIVE_DAY], freshBoost('ok', { liveRaiseBroken }));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', label);
    }
});

test('platform errors pass through; login words are 77; a wall is 76; one failed request is never retried (both product and live paths)', async () => {
    const busy = await go(['--id', A], freshBoost('ok', { latest: 'error' }));
    assert.equal(busy.code, 1);
    assert.match(busy.err, /PLATFORM_ERROR.*40002.*数据服务繁忙/s);
    assert.equal(sentTo(busy, LATEST_PATH).length, 1, 'never retried');
    const login = await go(['--id', A], freshBoost('ok', { latestBroken: () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }) }));
    assert.equal(login.code, 77);
    const wall = await go(['--id', A], freshBoost('ok', { latestBroken: () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }) }));
    assert.equal(wall.code, 76);
    assert.equal(sentTo(wall, LATEST_PATH).length, 1);

    const liveBusy = await go(['--id', LIVE, '--date', LIVE_DAY], freshBoost('ok', { liveRaiseBroken: () => ({ status_code: 40002, message: '数据服务繁忙' }) }));
    assert.equal(liveBusy.code, 1);
    assert.match(liveBusy.err, /PLATFORM_ERROR.*40002.*数据服务繁忙/s);
    assert.equal(sentTo(liveBusy, LIST_PATH).length, 1, 'never retried');
    const liveWall = await go(['--id', LIVE, '--date', LIVE_DAY], freshBoost('ok', { liveRaiseBroken: () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }) }));
    assert.equal(liveWall.code, 76);
    assert.equal(sentTo(liveWall, LIST_PATH).length, 1);

    const missingPlan = await go(['--id', '999999999999999999'], freshBoost());
    assert.equal(missingPlan.code, 1);
    assert.match(missingPlan.err, /PLATFORM_ERROR.*40004.*计划不存在/s);
    assert.equal(sentTo(missingPlan, LIST_PATH).length, 0);
    assert.equal(sentTo(missingPlan, LATEST_PATH).length, 0);
});

test('the account: the tab holds none → a usage error before any request; --aavid overrides the tab', async () => {
    const factory = pageFactory(boostPlatform(freshBoost()), { context: { aavid: null, gfversion: GFVERSION } });
    const w = watch(factory);
    const r = await runCommand(['--id', A], w.wrap(boostTasks), NAME, factory);
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account: the open 千川 tab has no aavid in its URL/);
    assert.equal(factory.sent.length, 0);
    assert.equal(w.unclosed(), 0, 'the command closed the transport it made');
    assert.equal(factory.closed, factory.made);
    const given = await go(['--id', A, '--aavid', '9300000000000002', '--date', DAY], freshBoost(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(given.code, 0, given.err);
    assert.ok(given.factory.sent.every((s) => s.query.aavid === '9300000000000002'));
});

test('projectEntry and projectLiveRaiseTask project fields accurately and safely', () => {
    const e = (over) => ({ startTime: 's', endTime: 'e', budgetUnits: '100000', raiseTarget: null, ...over });
    assert.deepEqual(projectEntry(e()), { startTime: 's', endTime: 'e', budgetUnits: '100000', budgetYuan: '1', raiseTarget: null, raiseTargetName: null });
    assert.equal(projectEntry(e({ raiseTarget: 2 })).raiseTargetName, 'LiveRoomHeat');
    assert.equal(projectEntry(e({ raiseTarget: 0 })).raiseTargetName, 'UnKnow', 'a real 0 is a code with a name');
    assert.equal(projectEntry(e({ raiseTarget: 9 })).raiseTargetName, null, 'an unknown code stays a code');
    assert.equal(projectEntry(e({ budgetUnits: '99999999999000' })).budgetYuan, '999999999.99');
    assert.equal(projectEntry(e({ raiseTarget: '__proto__' })).raiseTargetName, null, 'never a prototype lookup');

    const liveProjected = projectLiveRaiseTask({
        id: TASK, name: '测试', budgetUnits: '30000000', startTime: '1795000000', endTime: '1795005400',
        createTime: '1794999900', modifyTime: '1795000100', adOptType: 0, smartBidType: 7,
        externalAction: 492, externalActionName: '直播间人气',
        deliveryType: 0, deliveryName: '调控中', running: true, ended: false, deleted: false,
        operation: {}, editOperation: null, budgetEditOperation: null,
    });
    assert.equal(liveProjected.budgetYuan, '300');
    assert.equal(liveProjected.durationSeconds, 5400);
    assert.equal(liveProjected.durationHours, '1.5');
    assert.deepEqual(liveProjected.target, { name: 'popularity', label: '直播间人气' });
    assert.equal(liveProjected.operations, null);
    // Out-of-range epoch never throws RangeError
    const huge = projectLiveRaiseTask({
        id: TASK, name: null, budgetUnits: null, startTime: '999999999999999', endTime: '999999999999999',
        deliveryType: null, deliveryName: null, running: false, ended: false, deleted: false,
        externalAction: 999, operation: {},
    });
    assert.equal(huge.startTimeText, null);
    assert.equal(huge.target, null);
});

test('over HTTP: both product and live paths work through fetch; an empty 200 is SCHEMA_MISMATCH after exactly ONE request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const extra = { commands: { qianchuan: { [NAME]: boostTasks } } };
    const seen = [];
    const posted = [];
    const baseState = freshBoost('ok', {
        liveRaise: { [LIVE]: [endedRaiseRow()] },
        liveRaiseStats: { [LIVE]: { [TASK]: raiseStats() } },
    });
    const handler = (onPost) => ({ url, init }) => {
        seen.push(`${init.method} ${url.pathname}`);
        if (url.pathname === '/getSecsdkCsrfToken') return new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } });
        if (url.pathname === DETAIL_PATH) {
            const id = url.searchParams.get('adid');
            return detailOf(id, baseState.plans[id]);
        }
        return onPost(init, url);
    };

    // Product plan over HTTP
    const okProduct = await runHttp(['qianchuan', NAME, '--id', A, '--date', DAY, '--transport', 'http', '--session-file', file], {
        fetch: fakeFetch(handler((init, url) => {
            posted.push([url.pathname, url.search, init.body]);
            return { status_code: 0, message: 'success', data: { InterfereInfos: [], Pagination: { TotalPage: 0 } } };
        })),
        extra,
    });
    assert.equal(okProduct.code, 0, okProduct.err);
    assert.ok(seen.includes(`GET ${DETAIL_PATH}`));
    assert.ok(seen.includes(`POST ${LATEST_PATH}`));
    assert.equal(posted.length, 1);
    assert.deepEqual(JSON.parse(posted[0][2]), { AdID: A, InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 1, PageSize: 100 }, StartTimeRange: { StartTime: `${DAY} 00:00:00`, EndTime: `${DAY} 23:59:59` } });
    assert.match(posted[0][1], new RegExp(`aavid=${AAVID}`));
    assert.deepEqual(okProduct.json().rows, []);

    // Live plan over HTTP
    seen.length = 0;
    posted.length = 0;
    const okLive = await runHttp(['qianchuan', NAME, '--id', LIVE, '--date', LIVE_DAY, '--transport', 'http', '--session-file', file], {
        fetch: fakeFetch(handler((init, url) => {
            posted.push([url.pathname, url.search, init.body]);
            return {
                status_code: 0, message: 'success',
                data: {
                    adInfos: [endedRaiseRow()], adStatsMap: { [TASK]: raiseStats() }, moduleErrors: {},
                    pagination: { page: 1, pageSize: 10, totalPage: 1, totalNum: '1' },
                },
            };
        })),
        extra,
    });
    assert.equal(okLive.code, 0, okLive.err);
    assert.ok(seen.includes(`GET ${DETAIL_PATH}`));
    assert.ok(seen.includes(`POST ${LIST_PATH}`));
    assert.equal(posted.length, 1);
    assert.equal(JSON.parse(posted[0][2]).Params.SophonxDataSetKey, LIVE_RAISE_DATASET);
    assert.equal(okLive.json().returned, 1);

    // Empty 200 on list POST -> SCHEMA_MISMATCH after 1 request, no retry
    seen.length = 0;
    const empty = await runHttp(['qianchuan', NAME, '--id', A, '--date', DAY, '--transport', 'http', '--session-file', file], {
        fetch: fakeFetch(handler(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }))),
        extra,
    });
    assert.equal(empty.code, 1);
    assert.match(empty.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(seen.filter((x) => x.startsWith('POST')).length, 1, 'exactly one request, no retry');
    assert.equal(empty.out, '');
});
