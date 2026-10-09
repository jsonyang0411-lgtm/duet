import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as reportExportSubmit from '../src/commands/qianchuan/report-export-submit.mjs';
import { CLOCK_SLACK_MS, createdText, scanWindow, stillAbsent } from '../src/commands/qianchuan/report-export-submit.mjs';
import { READ_BACK_WAITS_MS } from '../src/commands/qianchuan/read-back.mjs';
import { buildCall, getParts, postParts } from '../src/commands/qianchuan/report-common.mjs';
import {
    AAVID, CONFIG_PATH, DATASET, GFVERSION, ID, LIST_PATH, NOW, OTHER_SHOP, OTHER_TAG, SHOP, STAT_PATH, TAG, assertSigned, configAnswer, fresh, item, makeGo, noSecrets, pageFactory, platform, raw, runCommand, task, writesOf, WRITE_PATHS,
} from './qianchuan-report-platform.mjs';
import { assertWriteMatrixExtras } from './qianchuan-report-matrix.mjs';
import { assertClosesItself } from './qianchuan-report-direct.mjs';

// `qianchuan report-export-submit`: CREATE one long-time export task (QC-15) against a fake platform behind the REAL page transport. The request is the 新建任务 dialog's,
// built from the page's own code (grade B; literally spelled out below); the created task is found in the LIST, never in the answer. The matrix of
// test/write-reference.test.mjs applies: a preview writes nothing, identity first, a refusal / a lost answer / an empty answer / an unapplied or ambiguous write / a wall / a login
// answer each end as their own outcome, and usage errors come before anything is made. Every id, name and number is made up.
// The read-back is PATIENT (read-back.mjs): while it shows no new task yet, the newest tasks are read again after 2.5 s, 4 s and 6 s — reads only. The runner records the waits a command asks for
// (r.waits, from ctx.sleep) and never waits; the fake's 'lag' / 'slowlag' / 'lostlag' write modes make its list show the task late.

const go = makeGo(reportExportSubmit, 'report-export-submit');
const ARGS = ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2026-09-01', '--end', '2026-09-20'];
const METRICS = ['stat_cost_for_roi2', 'pay_order_count', 'total_pay_order_gmv'];
/** Every wait the read-back has: the list was read four times and was still the list from before. */
const ALL_WAITS = [2500, 4000, 6000];
/** The requests that read the newest tasks (the list of the 下载任务 page). */
const listReads = (r) => r.factory.sent.filter((s) => s.path === LIST_PATH);

/** The body the page's builder produces for ARGS, spelled out from the page's code (see report-common.mjs) — the fidelity reference. */
const EXPECTED_BODY = {
    DataSetKey: DATASET,
    Metrics: METRICS,
    Dimensions: ['ecp_app_id', 'stat_time_day', 'anchor_show_id', 'marketing_goal'],
    refer: `ecp,7315033784376639515,7418098267902181426,${DATASET}`,
    StartTime: '2026-09-01 00:00:00',
    EndTime: '2026-09-20 23:59:59',
    Filters: {
        ConditionRelationshipType: 1,
        Conditions: [
            { Field: 'advertiser_id', Values: AAVID, Operator: 7 },
            { Field: 'marketing_goal', Values: ['2'], Operator: 7 },
            { Field: 'adlab_mode', Values: ['1'], Operator: 7 },
            { Field: 'pricing_category', Values: ['2'], Operator: 7 },
        ],
    },
    IsDownload: true,
    Extra: { download_type: '2', is_fill_time: 'false', download_tags: '["7418840603285848115"]', is_fill_dimension: 'false' },
    OrderBy: [{ Type: 2, Field: 'stat_time_day' }], // the page's OrderBy element: `this.Type = …; this.Field = …` (tools index~28.939a8b93.js @53387; the dialog calls `setOrderBy(field, "Desc")`, index~100 @57875)
    aavid: AAVID,
};

test('a preview reads the module configuration and the newest tasks and prints the request; it sends nothing (no export, no token, no identity read)', async () => {
    const state = fresh();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`POST ${CONFIG_PATH}`, `GET ${LIST_PATH}`]);
    assert.equal(state.bodies.length, 0, 'no export was sent');
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['absent', 'created', 'PREVIEW']);
    assert.equal(item(r).targetId, 'overall/live/day/2026-09-01..2026-09-20');
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, STAT_PATH);
    assert.deepEqual(res.request.query, { reqFrom: 'toolsDownloadTask', aavid: '<digits>', gfversion: GFVERSION });
    assert.deepEqual(res.request.body.Metrics, METRICS);
    assert.deepEqual(res.request.body.Dimensions, EXPECTED_BODY.Dimensions);
    assert.equal(res.request.body.IsDownload, true);
    assert.equal(res.request.body.aavid, '<digits>');
    assert.equal(res.request.body.Filters.Conditions[0].Values, '<digits>', 'the account in the filter is hidden as well');
    assert.equal(res.request.body.refer, `ecp,<digits>,<digits>,${DATASET}`);
    assert.deepEqual(res.export, {
        type: 'overall', label: '全域投放', grain: 'day', grainLabel: '分天', goal: 'live', goalLabel: '推直播间', window: { start: '2026-09-01', end: '2026-09-20' },
        dataSetKey: DATASET, metricCount: 3, duplicateMetrics: 0,
    });
    assert.match(res.note, /nothing was written; add --execute/);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.equal(res.restorable ?? false, false);
    assert.deepEqual(r.waits, [], 'a preview has no read-back to wait for');
    assert.equal(Object.hasOwn(res, 'readBack'), false);
    noSecrets(r);
    // the read of the newest tasks: the scene the dialog tags its exports with, yesterday and today, newest first, the page's page size
    assert.deepEqual(state.listQueries[0], {
        page: '1', pageSize: '10', sortField: 'createTime', sortType: '2', startTime: '2026-09-29 00:00:00', endTime: '2026-09-30 23:59:59', tag: TAG, aavid: AAVID, gfversion: GFVERSION,
    });
    assert.deepEqual(state.configReads[0], { ModuleId: '7418098267902181426', aavid: AAVID });
});

test('a real export: identity first, the configuration, the newest tasks, the ONE signed POST exactly as the page\'s builder makes it, the newest tasks again — VERIFIED_SUCCESS with the created task and how to remove it', async () => {
    const state = fresh();
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `POST ${CONFIG_PATH}`, `GET ${LIST_PATH}`, `POST ${STAT_PATH}`, `GET ${LIST_PATH}`]);
    const [sent] = writesOf(r);
    assert.equal(sent.method, 'POST');
    assert.equal(sent.path, STAT_PATH);
    assert.deepEqual([...new URL(sent.url).searchParams], [['reqFrom', 'toolsDownloadTask'], ['aavid', AAVID], ['gfversion', GFVERSION]]);
    assert.deepEqual(JSON.parse(sent.body), EXPECTED_BODY, 'the request equals, field by field, what the page\'s code builds');
    assert.deepEqual(Object.keys(JSON.parse(sent.body)), Object.keys(EXPECTED_BODY), 'and in the page\'s key order (aavid last)');
    assert.equal(sent.body, JSON.stringify(EXPECTED_BODY), 'the body TEXT is the page\'s, key order at every depth included (deepEqual cannot see the order of keys)');
    assert.equal(JSON.stringify(JSON.parse(sent.body).OrderBy), '[{"Type":2,"Field":"stat_time_day"}]', 'an OrderBy element is { Type, Field }, in that order, as the page\'s OrderBy class and every captured body have it');
    assert.deepEqual(Object.keys(JSON.parse(sent.body).Extra), ['download_type', 'is_fill_time', 'download_tags', 'is_fill_dimension'], 'the Extra keys in the page\'s order too (index~100 @58812-58900)');
    assert.deepEqual(Object.keys(JSON.parse(sent.body).Filters), ['ConditionRelationshipType', 'Conditions']);
    assert.equal(typeof JSON.parse(sent.body).Filters.Conditions[0].Values, 'string');
    assertSigned(sent);
    assert.equal(state.bodies.length, 1);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'created');
    const created = state.tasks.at(-1);
    assert.deepEqual(res.created, { downloadId: created.downloadId, fileName: '新建导出.csv', status: { code: 1, name: 'Generating', label: '生成中' }, createdAt: '2026-09-30 12:00:00' });
    assert.match(res.undo, new RegExp(`^qianchuan report-download-delete --id ${created.downloadId} --from "<created\\.fileName>" `), 'the undo names the delete command with its file-name guard');
    assert.match(res.undo, /only new task of the scene.*presumably this run's.*made an export at the same time/s);
    assert.match(res.createdBasis, /the only new task of the scene read after the write — presumably the task this run made; the list cannot tell it from an export someone else made at the same moment/);
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(res.baseline, { scene: TAG, window: { start: '2026-09-29', end: '2026-09-30' }, newestRead: 3 });
    // the task was in the list at once: nothing was waited for, the newest tasks were read once before and once after the write, and the result says nothing about reads
    assert.deepEqual(r.waits, []);
    assert.equal(listReads(r).length, 2);
    assert.equal(Object.hasOwn(res, 'readBack'), false);
    noSecrets(r);
});

test('every choice reaches the body the page would build: 标准投放 sends no goal, no OrderBy for a summary and its own condition; 全域 · 汇总 sorts by cost; 推商品 changes the goal and the dimensions', async () => {
    const standard = fresh();
    const r = await go(['--type', 'standard', '--grain', 'total', '--start', '2026-09-01', '--end', '2026-09-20', '--execute'], standard);
    assert.equal(r.code, 0, r.err);
    const body = JSON.parse(writesOf(r)[0].body);
    assert.deepEqual(body.Dimensions, ['marketing_goal', 'anchor_show_id', 'ad_id', 'ecp_app_id']);
    assert.equal(Object.hasOwn(body, 'OrderBy'), false);
    assert.deepEqual(body.Filters.Conditions, [{ Field: 'advertiser_id', Values: AAVID, Operator: 7 }, { Field: 'pricing_category', Operator: 7, Values: ['2'] }]);
    assert.equal(body.refer, `ecp,7315033784376639515,7315033784376623131,${DATASET}`);
    assert.equal(r.json().items[0].targetId, 'standard/-/total/2026-09-01..2026-09-20');
    assert.deepEqual(standard.configReads[0], { ModuleId: '7315033784376623131', aavid: AAVID });
    const overall = await go(['--type', 'overall', '--grain', 'total', '--goal', 'product', '--start', '2026-09-01', '--end', '2026-09-20', '--execute'], fresh());
    const b2 = JSON.parse(writesOf(overall)[0].body);
    assert.deepEqual(b2.Dimensions, ['ecp_app_id', 'marketing_goal', 'ad_id']);
    assert.equal(JSON.stringify(b2.OrderBy), '[{"Type":2,"Field":"stat_cost_for_roi2"}]');
    assert.deepEqual(b2.Filters.Conditions[1], { Field: 'marketing_goal', Values: ['1'], Operator: 7 });
});

test('an export the platform accepts and does not create, or creates without the scene, is ACCEPTED_UNVERIFIED (absent) — after every wait the read-back has (the newest tasks are read four times in all, reads only); the tasks of other exports are never mistaken for it', async () => {
    const ignored = await go([...ARGS, '--execute'], fresh('ignored'));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(ignored).observedValue, 'absent');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    assert.equal(ignored.json().created, undefined);
    assert.equal(ignored.json().undo, undefined, 'nothing was created, nothing to undo');
    // (e) accepted and never applied: the read-back shows the state from before every time, so every wait is used and the verdict is the one it always was
    assert.deepEqual(ignored.waits, ALL_WAITS);
    assert.equal(listReads(ignored).length, 5, 'the newest tasks before the write, then the read-back four times');
    assert.deepEqual(ignored.json().readBack, { reads: 4 });
    assert.equal(ignored.json().platformWrites, 1);
    assert.equal(writesOf(ignored).length, 1, 'the export was sent once, however long the read-back waited');
    assert.equal(ignored.state.bodies.length, 1);
    // a task made without the scene is not in the scene's list: the same
    const notag = await go([...ARGS, '--execute'], fresh('notag'));
    assert.equal(item(notag).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(notag).observedValue, 'absent');
    assert.deepEqual(notag.waits, ALL_WAITS);
    assert.equal(writesOf(notag).length, 1);
});

test('two new tasks appeared (an export made meanwhile, or a double): the created task cannot be told — ACCEPTED_UNVERIFIED with the count, no created, no undo; it is something else than "no task yet", so nothing is waited for', async () => {
    for (const write of ['double', 'concurrent']) {
        const r = await go([...ARGS, '--execute'], fresh(write));
        assert.equal(r.code, 1, write);
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', write);
        assert.match(item(r).observedValue, /^\(ambiguous: 2 new task\(s\) appeared, 2 of the export scene/, write);
        assert.equal(r.json().created, undefined, write);
        assert.equal(r.json().undo, undefined, write);
        assert.deepEqual(r.waits, [], `${write}: the read-back shows something other than "no new task yet"`);
        assert.equal(listReads(r).length, 2, write);
        assert.equal(Object.hasOwn(r.json(), 'readBack'), false, write);
    }
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back shows nothing was created, ONE write, exit 1 — and nothing is waited for: a refused export applied nothing', async () => {
    const state = fresh('refuse');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(r.seen.filter((s) => s === `POST ${STAT_PATH}`).length, 1, 'never retried');
    assert.equal(state.tasks.length, 3);
    assert.deepEqual(r.json().restore, []);
    assert.equal(r.json().undo, undefined);
    noSecrets(r);
    // (c) the read-back shows "no new task" and would be repeated for any other answer; for a refusal it is read once
    assert.deepEqual(r.waits, []);
    assert.equal(listReads(r).length, 2, 'the newest tasks before the write and one read-back');
    assert.equal(Object.hasOwn(r.json(), 'readBack'), false);
});

test('the answer is lost after the platform created the task: INDETERMINATE → read back → OBSERVED_DESIRED_STATE with the task and the undo, never re-sent; an empty 200 the same', async () => {
    const lost = fresh('lost');
    const r = await go([...ARGS, '--execute'], lost);
    assert.equal(lost.tasks.length, 4, 'the fake platform did create it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(r.seen.filter((s) => s === `POST ${STAT_PATH}`).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().created.downloadId, lost.tasks.at(-1).downloadId);
    assert.match(r.json().undo, /report-download-delete --id 74000000000000009/);
    assert.deepEqual(r.waits, [], 'the task was in the list at once: a lost answer is not waited for either');
    const empty = await go([...ARGS, '--execute'], fresh('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.deepEqual(empty.waits, []);
});

test('the list shows the new task only a moment after the write (a lagging list): the newest tasks are read again after ONE wait of 2.5 s and the run ends as if the task had been there at once — VERIFIED_SUCCESS with the created task and the undo, says it took two reads, and the export was sent once', async () => {
    const state = fresh('lag');
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, [2500], 'one wait between the two read-backs');
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'created');
    const created = state.tasks.at(-1);
    assert.deepEqual(r.json().created, { downloadId: created.downloadId, fileName: '新建导出.csv', status: { code: 1, name: 'Generating', label: '生成中' }, createdAt: '2026-09-30 12:00:00' });
    assert.match(r.json().undo, new RegExp(`^qianchuan report-download-delete --id ${created.downloadId} --from "<created\\.fileName>" `));
    assert.match(r.json().createdBasis, /presumably the task this run made/);
    assert.deepEqual(r.json().readBack, { reads: 2 }, 'the result says how many reads it took');
    assert.deepEqual(r.json().baseline, { scene: TAG, window: { start: '2026-09-29', end: '2026-09-30' }, newestRead: 3 }, 'the rest of the result is what it is for a task that was there at once');
    // READS ONLY: the newest tasks before the write, the ONE export, the newest tasks twice — nothing else
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `POST ${CONFIG_PATH}`, `GET ${LIST_PATH}`, `POST ${STAT_PATH}`, `GET ${LIST_PATH}`, `GET ${LIST_PATH}`]);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(writesOf(r).length, 1);
    assert.equal(state.bodies.length, 1);
    assert.equal(state.tasks.length, 4, 'the fake platform made exactly one task');
    noSecrets(r);
});

test('a list that lags for longer than the waits cover (the task shows from the tenth read): the newest tasks are read four times in all, every wait is used, and the run ends as it always ended — ACCEPTED_UNVERIFIED, absent, nothing created, nothing to undo — with ONE export', async () => {
    const state = fresh('slowlag');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r).observedValue, 'absent');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.deepEqual(r.waits, ALL_WAITS);
    assert.deepEqual(r.json().readBack, { reads: 4 });
    assert.equal(r.json().created, undefined);
    assert.equal(r.json().undo, undefined, 'nothing was seen, so nothing is offered to delete');
    assert.deepEqual(r.seen, [`POST ${CONFIG_PATH}`, `GET ${LIST_PATH}`, `POST ${STAT_PATH}`, ...Array(4).fill(`GET ${LIST_PATH}`)], 'the export once, then reads and nothing else');
    assert.equal(r.json().platformWrites, 1);
    assert.equal(writesOf(r).length, 1, 'never a second export, however long the wait');
    assert.equal(state.bodies.length, 1);
    assert.equal(state.tasks.length, 3, 'the platform had not shown the task when the read-back ended');
});

test('the task shows at the LAST read the read-back has (the fourth): every wait was used and the task is found — VERIFIED_SUCCESS after four reads; one read later (the fifth) it is too late and the run ends unverified', async () => {
    const last = await go([...ARGS, '--execute'], fresh('lag', undefined, { lagAfter: 3 }));
    assert.equal(last.code, 0, last.err);
    assert.equal(item(last).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(last).observedValue, 'created');
    assert.deepEqual(last.waits, ALL_WAITS);
    assert.deepEqual(last.json().readBack, { reads: 4 });
    assert.equal(listReads(last).length, 5, 'the newest tasks before the write, then the read-back four times');
    assert.equal(writesOf(last).length, 1);
    const late = await go([...ARGS, '--execute'], fresh('lag', undefined, { lagAfter: 4 }));
    assert.equal(late.code, 1);
    assert.equal(item(late).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(late).observedValue, 'absent');
    assert.deepEqual(late.waits, ALL_WAITS);
    assert.deepEqual(late.json().readBack, { reads: 4 });
    assert.equal(late.json().created, undefined);
    assert.equal(writesOf(late).length, 1);
});

test('a read-back that cannot be read at all ends at once: SCHEMA_MISMATCH at the first read after the write is the run\'s report (the export stays ACCEPTED_UNVERIFIED, sent once) and nothing is waited for', async () => {
    const state = fresh('ok');
    state.listBroken = () => (state.bodies.length === 0 ? undefined : { status_code: 0, message: 'success', data: { downloadTaskDtOs: 'none', pagination: { totalNum: '0' } } });
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed/);
    assert.deepEqual(r.waits, []);
    assert.equal(listReads(r).length, 2, 'the newest tasks before the write and the one read that failed');
    assert.equal(Object.hasOwn(r.json(), 'readBack'), false);
    assert.equal(writesOf(r).length, 1);
});

test('an export whose answer was lost and whose task shows a moment later: it IS waited for (the outcome is unknown, not refused) — the read finds the task: OBSERVED_DESIRED_STATE with the created task after one wait, ONE export', async () => {
    const state = fresh('lostlag');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.deepEqual(r.waits, [2500]);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', 'the task is there, the answer was lost: observed, not verified');
    assert.equal(r.json().created.downloadId, state.tasks.at(-1).downloadId);
    assert.deepEqual(r.json().readBack, { reads: 2 });
    assert.equal(writesOf(r).length, 1);
    assert.equal(state.bodies.length, 1);
});

test('a wall met by a later read of the read-back ends the run with 76 and the export\'s own outcome: the read that failed is the command\'s to report, the export stays sent once, and no key claims a read that did not finish', async () => {
    const state = fresh('lag');
    let afterWrite = 0;
    state.listBroken = () => {
        if (state.bodies.length === 0) return undefined; // the newest tasks before the write
        afterWrite += 1;
        return afterWrite === 2 ? raw({ sent: true, status: 429, text: '{}', headerNames: [] }) : undefined;
    };
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 76);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', 'what the send gave the row stays');
    assert.match(item(r).detail, /verification read stopped/);
    assert.deepEqual(r.waits, [2500], 'one wait, then the read that met the wall');
    assert.equal(Object.hasOwn(r.json(), 'readBack'), false);
    assert.equal(writesOf(r).length, 1);
    assert.equal(r.json().platformWrites, 1);
});

test('a read-back that fails at a LATER read still says how many reads it had completed before it — a wall (76), a login that is gone (77), a list the tool cannot read: the count is what was read, not what was tried, and the export was sent once', async () => {
    const answers = {
        wall: [76, () => raw({ sent: true, status: 429, text: '{}', headerNames: [] })],
        login: [77, () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })],
        unreadable: [1, () => ({ status_code: 0, message: 'success', data: { downloadTaskDtOs: 'none', pagination: { totalNum: '0' } } })],
    };
    // the read-back the failure falls on (1 = the first read after the write); the waits made before it (one after each read that completed and showed no new task); the reads that completed
    const positions = [[1, [], undefined], [2, [2500], undefined], [3, [2500, 4000], 2], [4, ALL_WAITS, 3]];
    for (const [kind, [code, broken]] of Object.entries(answers)) {
        for (const [failAt, waits, completed] of positions) {
            const label = `${kind} at read-back ${failAt}`;
            // 'ignored': the platform never shows the task, so every read that completes is waited for and the failure is the only thing that ends the read-back
            const state = fresh('ignored');
            let afterWrite = 0;
            state.listBroken = () => {
                if (state.bodies.length === 0) return undefined; // the newest tasks before the write
                afterWrite += 1;
                return afterWrite === failAt ? broken() : undefined;
            };
            const r = await go([...ARGS, '--execute'], state);
            assert.equal(r.code, code, label);
            assert.deepEqual(r.waits, waits, `${label}: a wait after each read that completed, none after the one that failed`);
            assert.equal(afterWrite, failAt, `${label}: no read after the one that failed`);
            assert.equal(listReads(r).length, 1 + failAt, label);
            assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', `${label}: what the send gave the row stays`);
            assert.match(item(r).detail, kind === 'unreadable' ? /verification read failed/ : /verification read stopped/, label);
            // the reads that completed, counted as they complete; a run that completed one prints nothing about reads, as a run that needed one always did
            assert.equal(Object.hasOwn(r.json(), 'readBack'), completed !== undefined, label);
            assert.deepEqual(r.json().readBack, completed === undefined ? undefined : { reads: completed }, label);
            assert.equal(writesOf(r).length, 1, `${label}: the export is never sent again`);
            assert.equal(r.json().platformWrites, 1, label);
            assert.equal(r.json().created, undefined, label);
        }
    }
});

test('what the result reports of the list is what the LAST read of the read-back made of it: an older task only an earlier read pulled into the newest ten is not counted, and one the later reads saw is counted once, beside the task the write made or without it', async () => {
    const eleven = () => Array.from({ length: 11 }, (_, i) => task(i + 1));
    // Eleven tasks of the scene: the newest ten are read before the write, so the eleventh (the oldest, dated hours before the write) is not among them. The operator deletes the newest `count` tasks
    // in the page at the list request number `at` (1 = the read before the write); from then on the eleventh is in the newest ten as a "new" task — an OLDER one, left out and counted.
    const operatorDeletes = (state, at, count) => {
        const gone = new Set(Array.from({ length: count }, (_, i) => ID(i + 1)));
        let requests = 0;
        state.listBroken = () => {
            requests += 1;
            if (requests === at) state.tasks = state.tasks.filter((t) => !gone.has(t.downloadId));
            return undefined; // answered as a list is, from the tasks as they are now
        };
    };
    // (forward) the first read-back sees the older task; the task the write made is there at the second read-back, and pushes it out of the newest ten again
    const forward = fresh('lag', eleven());
    operatorDeletes(forward, 2, 1);
    const a = await go([...ARGS, '--execute'], forward);
    assert.equal(a.code, 0, a.err);
    assert.equal(item(a).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(a).observedValue, 'created');
    assert.deepEqual(a.waits, [2500]);
    assert.deepEqual(a.json().readBack, { reads: 2 });
    assert.equal(a.json().created.downloadId, forward.tasks.at(-1).downloadId);
    assert.deepEqual(a.json().baseline, { scene: TAG, window: { start: '2026-09-29', end: '2026-09-30' }, newestRead: 10 }, 'the last read saw no older task: the first read\'s is not in the result');
    // (reverse) the first read-back sees the list as it was; the older task is pulled in from the second read-back on, at every read that is left, and the export created nothing
    const reverse = fresh('ignored', eleven());
    operatorDeletes(reverse, 3, 1);
    const b = await go([...ARGS, '--execute'], reverse);
    assert.equal(b.code, 1);
    assert.equal(item(b).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(b).observedValue, 'absent');
    assert.deepEqual(b.waits, ALL_WAITS);
    assert.deepEqual(b.json().readBack, { reads: 4 });
    assert.equal(b.json().created, undefined);
    assert.deepEqual(b.json().baseline, { scene: TAG, window: { start: '2026-09-29', end: '2026-09-30' }, newestRead: 10, ignoredOlder: 1 }, 'three reads saw the one older task: it is counted once, as the last read counted it');
    assert.equal(listReads(b).length, 5);
    assert.equal(writesOf(b).length, 1);
    // (both) the first read-back sees nothing new; at the second the task the write made is there AND two newer tasks are gone, so the older eleventh is in the newest ten beside it: the created task is
    // the one the write made (never the older one), and the older one is left out and counted
    const both = fresh('lag', eleven());
    operatorDeletes(both, 3, 2);
    const c = await go([...ARGS, '--execute'], both);
    assert.equal(c.code, 0, c.err);
    assert.equal(item(c).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(c.waits, [2500]);
    assert.deepEqual(c.json().readBack, { reads: 2 });
    assert.equal(c.json().created.downloadId, both.tasks.at(-1).downloadId, 'the task the write made');
    assert.notEqual(c.json().created.downloadId, ID(11), 'not the older task');
    assert.deepEqual(c.json().baseline, { scene: TAG, window: { start: '2026-09-29', end: '2026-09-30' }, newestRead: 10, ignoredOlder: 1 });
    assert.equal(writesOf(c).length, 1);
});

test('the patient read-back is about the state from before the write and nothing else: "no new task yet" is waited for; the created task, several new tasks, anything unjudged and any other value are not', () => {
    const plan = { id: 'k', current: 'absent', desired: 'created' };
    assert.equal(stillAbsent(plan, 'absent'), true);
    assert.equal(stillAbsent(plan, 'created'), false);
    assert.equal(stillAbsent(plan, '(ambiguous: 2 new task(s) appeared, 2 of the export scene, so the created task cannot be told)'), false);
    assert.equal(stillAbsent(plan, undefined), false, 'a target the read could not judge is not waited for');
    assert.equal(stillAbsent(plan, null), false);
    assert.equal(stillAbsent(plan, 'Absent'), false);
    // it is the plan's own "before" that counts, not a word of this file
    assert.equal(stillAbsent({ ...plan, current: 'something else' }, 'absent'), false);
    assert.equal(stillAbsent({ ...plan, current: 'something else' }, 'something else'), true);
    // and it agrees with what createdText says for "no new task" (the read-back's value in that case is the plan's current value)
    const snap = (rows) => ({ rows, ids: new Set(rows.map((r) => r.downloadId)) });
    const before = snap([{ downloadId: ID(1), tags: [TAG] }]);
    assert.equal(stillAbsent(plan, createdText(before, snap([{ downloadId: ID(1), tags: [TAG] }])).text), true);
    assert.equal(stillAbsent(plan, createdText(before, snap([{ downloadId: ID(9), tags: [TAG] }, { downloadId: ID(1), tags: [TAG] }])).text), false);
});

test('the help says what the read-back does now — the waits (the constant\'s own), that it only reads, that a refused export is not waited for, where the count of reads is — and nothing about the platform that is not known', () => {
    const waits = READ_BACK_WAITS_MS.map((ms) => `${ms / 1000} s`);
    assert.equal(waits.join(', '), '2.5 s, 4 s, 6 s', 'the waits this help describes are the ones the read-back has');
    const help = reportExportSubmit.help.replace(/\s+/g, ' ');
    assert.ok(help.includes(`it is read again after ${waits.slice(0, -1).join(', ')} and ${waits.at(-1)} — reads only: the export request is never repeated, and an export the platform refused is not waited for`), help);
    assert.match(help, /a run that read the list more than once says how many reads it completed in readBack\.reads \(also when a later read met a wall, a login problem or a list it could not read\)/);
    assert.doesNotMatch(help, /list lags|lags behind|may lag/i, 'whether this list lags has not been observed, and the help does not say it does');
});

test('an export someone else made at the same moment reads as "the only new task of the scene": the result says it is PRESUMED to be this run\'s, names the file-name guard for the undo, and never calls it certain', async () => {
    // our write is acknowledged but the platform created nothing ('ignored'); meanwhile another export appears in the list: the list cannot tell whose it is
    const state = fresh('ignored');
    let reads = 0;
    state.listBroken = (q) => {
        reads += 1;
        const rows = [...state.tasks, ...(reads >= 2 ? [task(0, { downloadId: ID(950), downloadStatus: 1, createTime: NOW / 1000, downloadFileName: '别人的导出.csv', downloadTags: [TAG] })] : [])]
            .sort((a, b) => b.createTime - a.createTime).slice(0, Number(q.pageSize));
        return { status_code: 0, message: 'success', data: { downloadTaskDtOs: rows, pagination: { totalNum: String(rows.length) } } };
    };
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.json().created.fileName, '别人的导出.csv', 'the list cannot tell: this is what the read-back can see');
    assert.deepEqual(r.waits, [], 'a task shows at the first read-back: the read-back is not repeated');
    assert.equal(reads, 2, 'the newest tasks before the write and once after it');
    assert.match(r.json().createdBasis, /presumably the task this run made/);
    assert.match(r.json().undo, /--from "<created\.fileName>".*check created\.fileName and createdAt/s, 'the undo asks for the guard and for a look at the file name before deleting');
    assert.doesNotMatch(r.json().undo, /别人的导出/, 'no file name is pasted into a command line (a name may hold shell characters)');
});

test('the page shuts an 优化师 login (pageRole 515) out of the download tasks — the help and EVERY result (preview and run) say that this tool does not check the role and sends the request the page would never build', async () => {
    assert.match(reportExportSubmit.help, /优化师[^\n]*pageRole 515/);
    assert.match(reportExportSubmit.help, /does not check the login's role/);
    const preview = await go(ARGS, fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.match(preview.json().roleLimit, /builds no[^\n]*button.*优化师[^\n]*pageRole 515.*does not check the login's role.*never been seen/s);
    const real = await go([...ARGS, '--execute'], fresh());
    assert.equal(typeof real.json().roleLimit, 'string');
    assert.equal(real.json().roleLimit, preview.json().roleLimit, 'the same words in the run as in the preview');
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer is exit 77; another login is exit 79 with nothing else sent', async () => {
    const wall = await go([...ARGS, '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.seen.at(-1), `POST ${STAT_PATH}`, 'nothing was read after the wall');
    assert.match(wall.err, /The write was sent/);
    assert.deepEqual(wall.waits, [], 'no read-back at all, so nothing to wait between');
    assert.equal(Object.hasOwn(wall.json(), 'readBack'), false, 'a run that read nothing back says nothing about reads');
    const login = await go([...ARGS, '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    assert.equal(login.seen.at(-1), `POST ${STAT_PATH}`);
    assert.deepEqual(login.waits, []);
    const other = fresh('ok', undefined, { shop: '9100000000000002' });
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], other);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(other.bodies.length, 0);
});

test('a request the page\'s own builder would refuse (全域 · 汇总 sorts by a metric the configuration does not list) is a local refusal: exit 2, and no write — not even a preview describes it', async () => {
    const state = fresh('ok', undefined, { metrics: ['pay_order_count'] });
    const r = await go(['--type', 'overall', '--grain', 'total', '--goal', 'live', '--start', '2026-09-01', '--end', '2026-09-20', '--execute'], state);
    assert.equal(r.code, 2);
    assert.match(r.err, /EXPORT_NOT_BUILDABLE.*stat_cost_for_roi2/);
    assert.deepEqual(r.seen, [`POST ${CONFIG_PATH}`], 'only the configuration was read');
    assert.equal(state.bodies.length, 0);
    const preview = await go(['--type', 'overall', '--grain', 'total', '--goal', 'live', '--start', '2026-09-01', '--end', '2026-09-20'], fresh('ok', undefined, { metrics: ['pay_order_count'] }));
    assert.equal(preview.code, 2);
});

test('a configuration or a list the tool cannot read is SCHEMA_MISMATCH before any write: nothing is sent', async () => {
    const noKey = fresh('ok', undefined, { configBroken: configAnswer(METRICS, '') });
    const r = await go([...ARGS, '--execute'], noKey);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(noKey.bodies.length, 0);
    assert.deepEqual(r.seen, [`POST ${CONFIG_PATH}`]);
    const badList = fresh('ok', undefined, { listBroken: () => ({ status_code: 0, message: 'success', data: { downloadTaskDtOs: 'none', pagination: { totalNum: '0' } } }) });
    const r2 = await go([...ARGS, '--execute'], badList);
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH/);
    assert.equal(badList.bodies.length, 0, 'no write when the baseline cannot be read');
    assert.deepEqual(r2.seen, [`POST ${CONFIG_PATH}`, `GET ${LIST_PATH}`]);
});

test('usage errors come before anything is made: missing or unknown choices (prototype keys included), a goal for 标准投放, dates the page\'s picker refuses, an unwritable --out; --transport http is refused', async () => {
    const base = ['--start', '2026-09-01', '--end', '2026-09-20'];
    for (const argv of [
        [], ['--type', 'overall', '--grain', 'day', '--goal', 'live'], ['--type', 'overall', '--grain', 'day', ...base], ['--type', 'overall', '--goal', 'live', ...base],
        ['--type', 'constructor', '--grain', 'day', '--goal', 'live', ...base], ['--type', 'overall', '--grain', '__proto__', '--goal', 'live', ...base], ['--type', 'overall', '--grain', 'day', '--goal', 'toString', ...base],
        ['--type', 'standard', '--grain', 'day', '--goal', 'live', ...base], ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2026-09-01', '--end', '2026-09-30'],
        ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2024-09-29', '--end', '2024-10-10'], ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2026-01-01', '--end', '2026-09-20'],
        ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2026-09-20', '--end', '2026-09-01'], [...ARGS, '--aavid', 'x1'], [...ARGS, '--bogus'],
        [...ARGS, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], [...ARGS, '--execute', '--transport', 'http'],
    ]) {
        const state = fresh();
        const r = await go(argv, state, { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.seen, [], argv.join(' '));
        assert.equal(state.bodies.length, 0);
    }
});

test('the newest-tasks comparison: the window is yesterday and today; exactly one new task carrying the scene is the created one — every other shape is unknown', () => {
    assert.deepEqual(scanWindow(NOW), { startTime: '2026-09-29 00:00:00', endTime: '2026-09-30 23:59:59' });
    const row = (n, tags = [TAG]) => ({ downloadId: ID(n), tags });
    const snap = (rows) => ({ rows, ids: new Set(rows.map((r) => r.downloadId)) });
    const before = snap([row(1), row(2)]);
    assert.deepEqual(createdText(before, snap([row(1), row(2)])), { text: 'absent', created: null });
    assert.deepEqual(createdText(before, snap([row(9), row(1), row(2)])), { text: 'created', created: row(9) });
    assert.match(createdText(before, snap([row(8), row(9), row(1)])).text, /ambiguous: 2 new task\(s\) appeared, 2 of the export scene/);
    assert.match(createdText(before, snap([row(9, [OTHER_TAG]), row(1)])).text, /ambiguous: 1 new task\(s\) appeared, 0 of the export scene/);
    assert.match(createdText(before, snap([row(9, null), row(1)])).text, /ambiguous: 1 new/);
    assert.equal(createdText(before, snap([row(9, [OTHER_TAG, TAG])])).text, 'created');
    // an old task that scrolled out of the top ten is not a new one: only ids that were not there before count
    assert.equal(createdText(snap([row(1), row(2), row(3)]), snap([row(4), row(1), row(2)])).text, 'created');
    const t = task(5);
    assert.equal(t.downloadId, ID(5));
    // with the moment the write was sent: a new task the platform dates EARLIER cannot be the one the write made — left out and counted; one dated at or after it stays a candidate
    const at = (n, seconds, tags = [TAG]) => ({ downloadId: ID(n), tags, createTime: seconds });
    const sent = 1_790_000_000_000; // ms
    const cutoff = sent - CLOCK_SLACK_MS;
    assert.equal(CLOCK_SLACK_MS, 120_000);
    const prior = snap([at(1, 1_789_990_000), at(2, 1_789_980_000)]);
    assert.deepEqual(createdText(prior, snap([at(3, 1_789_970_000), at(1, 1_789_990_000)]), { notBeforeMs: cutoff }), { text: 'absent', created: null, ignored: 1 }, 'an older task pulled into the newest ten is not new');
    assert.deepEqual(createdText(prior, snap([at(9, 1_790_000_001), at(3, 1_789_970_000)]), { notBeforeMs: cutoff }), { text: 'created', created: at(9, 1_790_000_001), ignored: 1 }, 'the older one does not make it ambiguous');
    assert.equal(createdText(prior, snap([at(9, cutoff / 1000)]), { notBeforeMs: cutoff }).text, 'created', 'exactly at the allowance still counts');
    assert.equal(createdText(prior, snap([at(9, cutoff / 1000 - 1)]), { notBeforeMs: cutoff }).text, 'absent', 'a second before it does not');
    assert.deepEqual(createdText(prior, snap([at(9, 1_790_000_001)]), { notBeforeMs: cutoff }), { text: 'created', created: at(9, 1_790_000_001) }, 'no `ignored` key when nothing was left out');
});

test('a platform clock a minute behind ours still counts the task the write made (the allowance for the two clocks), a clock five minutes behind does not', async () => {
    for (const [behindMs, expected] of [[60_000, 'created'], [300_000, 'absent']]) {
        // the platform dates the new task at NOW_S; our clock, when the write is sent, is `behindMs` ahead of that
        const r = await runCommand([...ARGS, '--execute'], reportExportSubmit, 'report-export-submit', pageFactory(platform(fresh('ok')), {}), { now: NOW + behindMs });
        assert.equal(r.json().items[0].observedValue, expected, `${behindMs} ms behind`);
        assert.equal(r.json().created === undefined, expected === 'absent', `${behindMs} ms behind: the created task is reported only when it is attributed`);
        // a task the write made but the clocks say is older reads as "no new task": that is the state from before, so it is waited for like any other absent task
        assert.deepEqual(r.waits, expected === 'absent' ? ALL_WAITS : [], `${behindMs} ms behind`);
    }
});

test('a task that scrolls into the newest ten because the operator deleted a newer one while the export ran is an OLDER task: it is never reported as created and the undo never points at it', async () => {
    // eleven tasks of the scene; before the write the newest ten are read; our write is acknowledged but creates nothing ('ignored'); meanwhile the newest task is deleted in the page,
    // so the second read shows the eleventh (the oldest) as "new" — dated hours before the write was sent
    const state = fresh('ignored', Array.from({ length: 11 }, (_, i) => task(i + 1)));
    let reads = 0;
    state.listBroken = (q) => {
        reads += 1;
        const all = [...state.tasks].sort((a, b) => b.createTime - a.createTime).filter((r) => q.tag === undefined || r.downloadTags.includes(q.tag));
        const visible = reads >= 2 ? all.filter((r) => r.downloadId !== ID(1)) : all;
        return { status_code: 0, message: 'success', data: { downloadTaskDtOs: visible.slice(0, Number(q.pageSize)), pagination: { totalNum: String(visible.length) } } };
    };
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.json().created, undefined, 'the old task is not "created"');
    assert.equal(r.json().undo, undefined, 'and the undo does not point at it');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r).observedValue, 'absent');
    assert.equal(r.json().baseline.ignoredOlder, 1, 'the older task the read-back pulled into the newest ten is left out of the comparison and counted, not reported as created');
    assert.equal(r.json().platformWrites, 1);
    // the older task is not a new task: the read-back still shows no task of this write, so it is repeated after every wait (four reads; the list hides the same task each time)
    assert.deepEqual(r.waits, ALL_WAITS);
    assert.equal(reads, 5, 'the newest tasks before the write and four read-backs');
    assert.deepEqual(r.json().readBack, { reads: 4 });
    assert.equal(writesOf(r).length, 1);
});

test('the tab\'s csrftoken cookie rides in X-CSRFToken on the write — and nowhere else: not on a read, not in the preview, the result, the ledger; without the cookie no header is sent', async () => {
    const token = 'TEST-csrf-7f3a9c';
    const preview = await go(ARGS, fresh(), { csrf: token });
    assert.equal(preview.code, 0, preview.err);
    assert.equal(writesOf(preview).length, 0, 'a preview sends no write');
    const real = await go([...ARGS, '--execute'], fresh(), { csrf: token });
    assert.equal(real.code, 0, real.err);
    assert.equal(writesOf(real).length, 1);
    assertSigned(writesOf(real)[0], { csrf: token });
    for (const read of real.factory.sent.filter((x) => !WRITE_PATHS.includes(x.path))) assert.doesNotMatch(JSON.stringify(read.headers ?? []), /TEST-csrf/, 'a read never carries the cookie');
    for (const run of [preview, real]) {
        assert.doesNotMatch(run.out + run.err + JSON.stringify(run.factory.ledger), new RegExp(token), 'the token is in no result, note, request description or ledger line');
    }
    assert.doesNotMatch(JSON.stringify(real.json().request ?? {}), /csrf/i);
    const none = await go([...ARGS, '--execute'], fresh(), { csrf: null });
    assert.equal(none.code, 0, none.err);
    assertSigned(writesOf(none)[0]);
});

test('the cookie rides on the request parts as a NON-enumerable property: not among the plain data\'s keys, not in its JSON — and still in the built request\'s header; no cookie, no property, no header', () => {
    const account = { aavid: AAVID, gfversion: GFVERSION };
    Object.defineProperty(account, 'csrf', { value: 'TEST-csrf-unit' });
    for (const parts of [postParts(account, '/ad/x', { k: 1 }), getParts(account, '/ad/y', { k: 2 })]) {
        assert.equal(Object.keys(parts).includes('csrf'), false, 'not an own enumerable key');
        assert.doesNotMatch(JSON.stringify(parts), /TEST-csrf-unit|csrf/);
        assert.equal(parts.csrf, 'TEST-csrf-unit', 'but the builder can read it');
        const built = buildCall(parts);
        assert.deepEqual(built.headers.at(-1), ['X-CSRFToken', 'TEST-csrf-unit']);
        assert.equal(built.headers.filter(([k]) => k === 'X-CSRFToken').length, 1);
    }
    for (const empty of [{ aavid: AAVID }, Object.defineProperty({ aavid: AAVID }, 'csrf', { value: '' })]) {
        const parts = postParts(empty, '/ad/x', { k: 1 });
        assert.equal(Object.hasOwn(parts, 'csrf'), false);
        assert.equal(buildCall(parts).headers.some(([k]) => k === 'X-CSRFToken'), false);
    }
});

test('the result says what the tab\'s page SDK does with this request — in the preview too, before --execute — and it gates nothing', async () => {
    for (const [label, answer, expected] of [
        ['protects', true, { sdk: 'present', protects: true }], ['does not', false, { sdk: 'present', protects: false }],
        ['no sdk', 'no-sdk', { sdk: 'absent', protects: null }], ['something odd', 'maybe', { sdk: 'unknown', protects: null }], ['a tab that cannot be asked', () => { throw new Error('tab gone'); }, { sdk: 'unknown', protects: null }],
    ]) {
        const preview = await go(ARGS, fresh(), { sdk: answer });
        assert.equal(preview.code, 0, `${label}: ${preview.err}`);
        assert.deepEqual(preview.json().sdk, { method: 'POST', path: STAT_PATH, ...expected }, label);
        assert.equal(writesOf(preview).length, 0, `${label}: the probe is JS state in the tab, not a request, and a preview writes nothing`);
        const real = await go([...ARGS, '--execute'], fresh(), { sdk: answer });
        assert.equal(real.code, 0, `${label}: a tab the SDK does not protect is still written from (a diagnostic, never a gate): ${real.err}`);
        assert.equal(writesOf(real).length, 1, label);
        assert.deepEqual(real.json().sdk, { method: 'POST', path: STAT_PATH, ...expected }, label);
    }
    // with no answer wired the fake tab answers its context object: that is not a boolean, so the SDK is unknown
    assert.equal((await go(ARGS, fresh())).json().sdk.protects, null);
});

test('the rows of the write-reference matrix that are left: the ledger tells the write from the reads; the account is the same everywhere and the one the identity check asked about; identity advice; DY_TRANSPORT never makes a write an HTTP write', async () => {
    await assertWriteMatrixExtras({ go, argv: ARGS, fresh: () => fresh(), writePath: STAT_PATH, method: 'POST', bodyAccount: true, shop: SHOP, name: 'report-export-submit', module: reportExportSubmit });
});

test('the command closes the connection it opened by itself — called directly, with no dispatcher to close a forgotten one: a preview, a write, a failure after the connection exists, a lost answer and a wrong identity expectation end with every connection closed, and a usage error opens none', async () => {
    await assertClosesItself({
        module: reportExportSubmit, name: 'report-export-submit', argv: ARGS, shop: SHOP, otherShop: OTHER_SHOP, now: NOW,
        factoryOf: ({ write = 'ok', ...page } = {}) => pageFactory(platform(fresh(write)), page),
    });
});
