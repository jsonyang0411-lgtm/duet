import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as inefficientPlans from '../src/commands/qianchuan/async-inefficient-plans.mjs';
import * as deleteInefficient from '../src/commands/qianchuan/async-plan-delete-inefficient.mjs';
import { candidatePage, candidateRow, candidatesBody } from '../src/commands/qianchuan/async-inefficient-plans.mjs';
import { targetsOf } from '../src/commands/qianchuan/async-plan-delete-inefficient.mjs';
import {
    CONTEXT, NOW as READ_NOW, assertClosed, assertRefusedEarly, fakeTransport, pathOf, raw, runWith,
} from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import {
    AAVID, CAND_PATH, DELETE_PATH, DETAIL_PATH, ID, NOW, OTHER_SHOP, SHOP, TASK_ID, WRITE_PATHS, assertSignedPost, candidateReadsOf, candidateRowOf, detailReadsOf, fresh, idsOf, item, listAnswer,
    makeGo, noSecrets, plan, plans, platform, runCommand, statsOf, writesOf,
} from './qianchuan-async-inefficient-platform.mjs';
import { pageFactory } from './qianchuan-async-platform.mjs';
import { assertWriteMatrixExtras } from './qianchuan-report-matrix.mjs';
import { assertClosesItself } from './qianchuan-report-direct.mjs';

// `qianchuan async-inefficient-plans` (a read) and `qianchuan async-plan-delete-inefficient` (a WRITE), QC-18: the 一键删除低效计划 dialog of the 全域推广 plan table. GRADE B — the requests
// are the dialog's own code (uni-pmc index~11.bf37012b.js); no answer to the list body or to the delete was ever captured, so every answer below is a made-up object of the shape that code
// reads (the list family is captured for other bodies of the same endpoint). Every id, name and number is invented; each field of a row has its own value.

const COMMANDS = { qianchuan: { 'async-inefficient-plans': inefficientPlans } };
const read = (argv, fake) => runWith(['qianchuan', 'async-inefficient-plans', ...argv], fake, COMMANDS, { now: READ_NOW });
const PID = (n) => String(2000000000000000000n + BigInt(n));
const cell = (value, valueStr, controlType = 0) => ({ value, controlType, ...(valueStr === undefined ? {} : { valueStr }) });
const answerOf = (rows, stats = {}, pagination = { page: 1, pageSize: 100, totalPage: 1, totalNum: String(rows.length) }) => ({
    status_code: 0, message: 'success', data: { adInfos: rows, adStatsMap: stats, adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination },
});

// ---------------------------------------------------------------------------------------------------------------------------- the read

test('the request is the dialog\'s, key for key: the plan table\'s request layer (the account in the query, not in the body), the last 30 days ending today, page 1 of 100, the inefficient filter', async () => {
    const fake = fakeTransport(() => answerOf([]));
    const r = await read([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), '/ad/api/pmc/v1/uni-promotion/ad/list-required');
    assert.deepEqual([...new URL(req.url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    const body = JSON.parse(req.body);
    assert.deepEqual(body, {
        mar_goal: 1, page: 1, page_size: 100, order_by_type: 2, order_by_field: 'create_time',
        metrics: ['stat_cost_for_roi2', 'total_prepay_and_pay_settle_roi2_1h', 'total_prepay_and_pay_settle_overall_roi2_1h'],
        start_time: '2026-08-31 00:00:00', end_time: '2026-09-30 23:59:59', listModules: [10], uniPromShopView: 1, CustomFilterType: 1, ad_cost_status: 2,
        dataSetKey: 'overall_roi_promotion_list_for_product',
    });
    assert.deepEqual(Object.keys(body), ['mar_goal', 'page', 'page_size', 'order_by_type', 'order_by_field', 'metrics', 'start_time', 'end_time', 'listModules', 'uniPromShopView', 'CustomFilterType', 'ad_cost_status', 'dataSetKey']);
    assert.equal(Object.hasOwn(body, 'aavid'), false, 'the account is in the query only');
    assert.equal(Object.hasOwn(body, '_origin_ajax_'), false);
    assert.deepEqual(candidatesBody(Date.parse('2026-03-01T00:30:00+08:00')).start_time, '2026-01-30 00:00:00', 'the window follows the clock (Beijing time, across a month end)');
    assertClosed(fake);
});

test('the projection reads every field from its own place: isOverall by the page\'s own test, the roi column by it, a cell\'s text by `valueStr ?? value ?? "-"`, a plan without stats shows null', async () => {
    const rows = [
        { id: PID(1), name: '低效甲', autoManageCmd: { adlabScene: 1 } }, // overall by autoManageCmd
        { id: PID(2), name: '低效乙', adlabScene: 1 }, // overall by adlabScene alone
        { id: PID(3), name: '低效丙', autoManageCmd: { adlabScene: 0 }, adlabScene: 1 }, // autoManageCmd wins (`??`): not overall
        { id: PID(4) }, // no name, no stats entry
        { id: PID(5), name: '低效戊', adlabScene: '1' }, // the page reads it with Number()
        { id: PID(6), name: '低效己', autoManageCmd: {} }, // nothing: scene 0
    ];
    const stats = {
        [PID(1)]: { metrics: { statCostForRoi2: cell(12, '12.50'), totalPrepayAndPaySettleRoi21H: cell(2, '2.00'), totalPrepayAndPaySettleOverallRoi21H: cell(3.2, '3.20') } },
        [PID(2)]: { metrics: { statCostForRoi2: cell(0, '0.00'), totalPrepayAndPaySettleOverallRoi21H: cell(7) } }, // no valueStr: the number as text
        [PID(3)]: { metrics: { statCostForRoi2: cell(5, '5.00'), totalPrepayAndPaySettleRoi21H: cell(1.5, '1.50'), totalPrepayAndPaySettleOverallRoi21H: cell(9, '9.00') } },
        [PID(5)]: { metrics: { statCostForRoi2: cell(null), totalPrepayAndPaySettleOverallRoi21H: cell(4, '4.00') } }, // a cell without a value: "-"
        [PID(6)]: { metrics: null },
    };
    const r = await read([], fakeTransport(() => answerOf(rows, stats)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().candidates, [
        { id: PID(1), name: '低效甲', isOverall: true, cost: { value: 12, text: '12.50' }, roi: { value: 3.2, text: '3.20' } },
        { id: PID(2), name: '低效乙', isOverall: true, cost: { value: 0, text: '0.00' }, roi: { value: 7, text: '7' } },
        { id: PID(3), name: '低效丙', isOverall: false, cost: { value: 5, text: '5.00' }, roi: { value: 1.5, text: '1.50' } },
        { id: PID(4), name: null, isOverall: false, cost: null, roi: null },
        { id: PID(5), name: '低效戊', isOverall: true, cost: { value: null, text: '-' }, roi: { value: 4, text: '4.00' } },
        { id: PID(6), name: '低效己', isOverall: false, cost: null, roi: null },
    ]);
    const res = r.json();
    assert.deepEqual([res.total, res.returned, res.complete, res.empty, res.pageSize], [6, 6, true, false, 100]);
    assert.deepEqual(res.window, { start: '2026-08-31', end: '2026-09-30' });
    assert.equal(res.evidence.grade, 'B');
    // the fixture tells its fields apart: the three cells of the first plan hold three different numbers
    assert.equal(new Set([12, 2, 3.2]).size, 3);
    // the platform counted more than the dialog lists: complete is false, the count is the platform's
    const more = await read([], fakeTransport(() => answerOf(rows.slice(0, 2), {}, { page: 1, pageSize: 100, totalPage: 3, totalNum: '250' })));
    assert.deepEqual([more.json().total, more.json().returned, more.json().complete], [250, 2, false]);
});

test('a legitimately empty answer — the captured form has no totalNum — is a complete result with no rows', async () => {
    for (const pagination of [{ page: 1, pageSize: 100 }, { page: 1, pageSize: 100, totalPage: 0, totalNum: '0' }, { page: 1, pageSize: 100, totalNum: 0 }]) {
        const r = await read([], fakeTransport(() => answerOf([], {}, pagination)));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual([r.json().returned, r.json().complete, r.json().empty, r.json().candidates], [0, true, true, []]);
    }
    assert.equal((await read([], fakeTransport(() => answerOf([], {}, { page: 1, pageSize: 100 })))).json().total, null, 'no count from the platform: null, not 0');
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never "no inefficient plans" — with --raw too', async () => {
    const row = (n, over = {}) => ({ id: PID(n), name: `低效${n}`, ...over });
    const pg = (n) => ({ page: 1, pageSize: 100, totalPage: 1, totalNum: String(n) });
    const mk = (data) => ({ status_code: 0, message: 'ok', data });
    const base = { adInfos: [row(1)], adStatsMap: {}, pagination: pg(1) };
    const without = (key) => { const d = { ...base }; delete d[key]; return mk(d); };
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data is a list': mk([]),
        'adInfos missing': without('adInfos'),
        'adInfos null': mk({ ...base, adInfos: null }),
        'adInfos is an object': mk({ ...base, adInfos: {} }),
        'adStatsMap missing': without('adStatsMap'),
        'adStatsMap is a list': mk({ ...base, adStatsMap: [] }),
        'pagination missing': without('pagination'),
        'pagination is a list': mk({ ...base, pagination: [] }),
        'rows but no totalNum': mk({ ...base, pagination: { page: 1, pageSize: 100 } }),
        'totalNum malformed': mk({ ...base, pagination: { ...pg(1), totalNum: 'some' } }),
        'totalNum negative': mk({ ...base, pagination: { ...pg(1), totalNum: '-1' } }),
        'more rows than totalNum': mk({ ...base, adInfos: [row(1), row(2)], pagination: pg(1) }),
        'no rows although the platform counts some (an empty list with a positive totalNum)': mk({ ...base, adInfos: [], pagination: pg(5) }),
        'a row is text': mk({ ...base, adInfos: [PID(1)], pagination: pg(1) }),
        'a row is null': mk({ ...base, adInfos: [null] }),
        'a row is an empty object': mk({ ...base, adInfos: [{}] }),
        'a row without an id': mk({ ...base, adInfos: [{ name: '无编号' }] }),
        'an id that is a float': mk({ ...base, adInfos: [row(1, { id: 1.5 })] }),
        'an id that is not digits': mk({ ...base, adInfos: [row(1, { id: 'abc' })] }),
        'a name that is a number': mk({ ...base, adInfos: [row(1, { name: 7 })] }),
        'autoManageCmd is a list': mk({ ...base, adInfos: [row(1, { autoManageCmd: [] })] }),
        'adlabScene is text': mk({ ...base, adInfos: [row(1, { adlabScene: 'one' })] }),
        'autoManageCmd.adlabScene is a fraction': mk({ ...base, adInfos: [row(1, { autoManageCmd: { adlabScene: 1.5 } })] }),
        'two rows with the same id': mk({ ...base, adInfos: [row(1), row(1)], pagination: pg(2) }),
        'a stats entry that is text': mk({ ...base, adStatsMap: { [PID(1)]: 'x' } }),
        'a stats entry whose metrics is a list': mk({ ...base, adStatsMap: { [PID(1)]: { metrics: [] } } }),
        'a cell that is text': mk({ ...base, adStatsMap: { [PID(1)]: { metrics: { statCostForRoi2: '12.5' } } } }),
        'a cell whose valueStr is a number': mk({ ...base, adStatsMap: { [PID(1)]: { metrics: { statCostForRoi2: { value: 1, valueStr: 12 } } } } }),
        'a cell whose value is an object': mk({ ...base, adStatsMap: { [PID(1)]: { metrics: { statCostForRoi2: { value: {} } } } } }),
    };
    for (const [label, body] of Object.entries(broken)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => body);
            const r = await read(extra, fake);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, /SCHEMA_MISMATCH|ID_PRECISION_LOST/, label);
            assert.equal(r.out, '', label);
            assertClosed(fake, label);
        }
    }
    assert.equal(candidatePage(answerOf([row(1)]), 'x').rows.length, 1);
    // an empty list beside a positive count contradicts itself: refused by the page checker, not read as "no inefficient plans"; a count of 0 (or none) with no rows is the legitimate empty form
    assert.throws(() => candidatePage(answerOf([], {}, pg(5)), 'x'), /SCHEMA_MISMATCH.*"adInfos" is an empty list although totalNum is 5/);
    assert.equal(candidatePage(answerOf([], {}, pg(0)), 'x').total, 0);
    assert.equal(candidatePage(answerOf([], {}, { page: 1, pageSize: 100 }), 'x').total, null);
    // the page checker itself refuses a bad row, whoever calls it (not only the projection that follows)
    for (const bad of [null, 'x', {}, { name: '无编号' }]) assert.throws(() => candidatePage(answerOf([bad], {}, pg(1)), 'x'), /SCHEMA_MISMATCH/, JSON.stringify(bad));
    assert.throws(() => candidatePage(answerOf([row(1), row(1)], {}, pg(2)), 'x'), /same plan id/);
    assert.equal(candidateRow(row(1), {}, 'x').id, PID(1));
    const big = fakeTransport(() => '{"status_code":0,"message":"ok","data":{"adInfos":[{"id":9300000000000001}],"adStatsMap":{},"pagination":{"totalNum":"1"}}}');
    const rb = await read([], big);
    assert.equal(rb.code, 1);
    assert.match(rb.err, /ID_PRECISION_LOST/);
});

test('--raw keeps the platform\'s rows and stats untouched; a platform error passes through; a login answer is 77; a wall is 76; usage errors come before any transport', async () => {
    const rows = [{ id: PID(1), name: '低效甲', extra: { k: 1 } }];
    const stats = { [PID(1)]: statsOf(3) };
    const r = await read(['--raw'], fakeTransport(() => answerOf(rows, stats)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().raw, { adInfos: rows, adStatsMap: stats });
    assert.equal(r.json().candidates, undefined);
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    assert.match((await read([], refused)).err, /PLATFORM_ERROR.*40003.*无权限/);
    assertClosed(refused);
    const login = fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }));
    assert.equal((await read([], login)).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await read([], wall)).code, 76);
    assertClosed(wall);
    for (const argv of [['--aavid', 'x1'], ['--limit', '5'], ['--page-size', '10'], ['--bogus'], ['--transport', 'carrier-pigeon']]) {
        const fake = fakeTransport(() => answerOf([]));
        assertRefusedEarly(await read(argv, fake), fake, argv.join(' '));
    }
});

test('over HTTP the same request goes through fetch (the list is a POST: a token request first, then the POST once); an empty 200 is SCHEMA_MISMATCH and the POST is not retried', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const token = ({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } }) : null);
    const ok = fakeFetch((req) => token(req) ?? answerOf([]));
    const r = await httpRun(['qianchuan', 'async-inefficient-plans', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: () => READ_NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(ok.calls.map((c) => c.method), ['HEAD', 'POST']);
    assert.equal(new URL(ok.calls[1].url).pathname, '/ad/api/pmc/v1/uni-promotion/ad/list-required');
    assert.equal(JSON.parse(ok.calls[1].body).dataSetKey, 'overall_roi_promotion_list_for_product');
    assert.equal(JSON.parse(ok.calls[1].body).start_time, '2026-08-31 00:00:00');
    const empty = fakeFetch((req) => token(req) ?? new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'async-inefficient-plans', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.filter((c) => c.method === 'POST').length, 1, 'the POST is sent once and never retried');
});

// ---------------------------------------------------------------------------------------------------------------------------- the write

const go = makeGo(deleteInefficient, 'async-plan-delete-inefficient');
const SIX = idsOf(6);
const ARGS = ['--id', SIX.join(',')];
const agreementFile = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-ineff-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};
const bodyOf = (sent) => JSON.parse(sent.body);

test('a preview reads the platform\'s list and every plan and writes nothing: the request the dialog would send (TargetAidList, never the empty body), each plan\'s name and what it would become, the warnings', async () => {
    const state = fresh('ok', { count: 6 });
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['POST ' + CAND_PATH, ...SIX.map(() => `GET ${DETAIL_PATH}`)]);
    assert.equal(state.bodies.length, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.request, { method: 'POST', path: DELETE_PATH, query: { aavid: '<digits>', gfversion: '1.0.0.1' }, body: { TargetAidList: SIX } });
    assert.deepEqual([item(r, ID(3)).currentValue, item(r, ID(3)).desiredValue, item(r, ID(3)).outcome], ['测试计划3', 'deleted', 'PREVIEW']);
    assert.deepEqual(res.restore, []);
    assert.equal(res.restorable, false);
    assert.equal(res.endpoint, DELETE_PATH);
    assert.deepEqual(res.candidates, { total: 6, listed: 6, pageSize: 100, lookbackDays: 30 });
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.match(res.platformEffects.join(' '), /删除后不可恢复/);
    assert.match(res.platformEffects.join(' '), /一键迁移/);
    assert.equal(res.task, undefined);
    assert.deepEqual(res.state.map((s) => s.offered), [true, true, true, true, true, true]);
    // the list request is the dialog's, with the test clock's window
    assert.deepEqual(state.candidateBodies[0].start_time, '2026-08-31 00:00:00');
    assert.deepEqual(state.candidateQueries[0].aavid, AAVID);
    noSecrets(r);
});

test('a real delete: identity first, the list, every plan read, the list AGAIN just before, the ONE signed POST exactly as the dialog builds it, every plan read back as deleted — VERIFIED_SUCCESS, no way back', async () => {
    const state = fresh('ok', { count: 6 });
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /ad/api/v1/account/user/info', `POST ${CAND_PATH}`, ...SIX.map(() => `GET ${DETAIL_PATH}`), `POST ${CAND_PATH}`, `POST ${DELETE_PATH}`, ...SIX.map(() => `GET ${DETAIL_PATH}`),
    ]);
    const [sent] = writesOf(r);
    assert.equal(sent.method, 'POST');
    assert.equal(sent.path, DELETE_PATH);
    assert.deepEqual(sent.query, { aavid: AAVID, gfversion: '1.0.0.1' }, 'the plan table\'s request layer carries the account in the query only');
    assert.deepEqual(bodyOf(sent), { TargetAidList: SIX });
    assert.deepEqual(Object.keys(bodyOf(sent)), ['TargetAidList']);
    assert.ok(bodyOf(sent).TargetAidList.every((id) => typeof id === 'string'));
    assertSignedPost(sent);
    assert.equal(state.syncBodies.length, 0);
    assert.ok(Object.values(state.plans).every((p) => p.adDeliveryType === 4));
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.ok(res.items.every((it) => it.outcome === 'VERIFIED_SUCCESS' && it.observedValue === 'deleted'));
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.equal(res.task.taskId, TASK_ID);
    assert.equal(res.task.poll, `qianchuan async-task-status --id ${TASK_ID}`);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    noSecrets(r);
});

test('one plan is enough (there is no synchronous variant of this function): a single target is sent as a list of one', async () => {
    const state = fresh('ok', { count: 3 });
    const r = await go(['--id', ID(2), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(bodyOf(writesOf(r)[0]), { TargetAidList: [ID(2)] });
    assert.equal(state.plans[ID(2)].adDeliveryType, 4);
    assert.equal(state.plans[ID(1)].adDeliveryType, 45);
    assert.equal(state.plans[ID(3)].adDeliveryType, 45);
});

test('the task is not done at read-back: ACCEPTED_UNVERIFIED with what the read shows (never "deleted"); a task that skipped one plan leaves that plan unverified', async () => {
    const r = await go([...ARGS, '--execute'], fresh('deferred', { count: 6 }));
    assert.equal(r.code, 1);
    assert.ok(r.json().items.every((it) => it.outcome === 'ACCEPTED_UNVERIFIED'));
    assert.equal(item(r, ID(1)).observedValue, 'not deleted (on)');
    assert.match(r.json().notes.join(' '), /"not deleted \(on\)" is what the read-back showed/);
    assert.equal(r.json().task.taskId, TASK_ID);
    const partial = await go([...ARGS, '--execute'], fresh('partial', { count: 6 }));
    assert.equal(item(partial, ID(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(idsOf(5, 2).every((id) => item(partial, id).outcome === 'VERIFIED_SUCCESS'));
});

test('an answer that names no TaskId leaves every plan INDETERMINATE (read back deleted: OBSERVED_DESIRED_STATE); "0" and an unreadable TaskId are no task either; nothing done stays INDETERMINATE', async () => {
    const words = {
        notask: /names no task \(data\.TaskId is missing, empty or "0"\)/,
        // the dialog's own test is only `!taskId`: the string "0" passes it, so the words must not claim the page reads "0" as not submitted
        zerotask: /data\.TaskId is "0": the 一键删除 dialog only tests that TaskId is not empty.*names no task that can be polled/,
    };
    for (const write of ['notask', 'zerotask']) {
        const applied = await go([...ARGS, '--execute'], fresh(write, { count: 6 }));
        assert.ok(applied.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'), write);
        assert.equal(applied.json().task, undefined, write);
        assert.match(applied.json().anomalies.join(' '), words[write], write);
    }
    assert.doesNotMatch((await go([...ARGS, '--execute'], fresh('zerotask', { count: 6 }))).json().anomalies.join(' '), /which the page reads as "not submitted"/, 'the dialog does not read "0" as not submitted');
    const bad = await go([...ARGS, '--execute'], fresh('badtask', { count: 6 }));
    assert.ok(bad.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE' || it.outcome === 'INDETERMINATE'));
    assert.equal(bad.code, 1);
    assert.equal(detailReadsOf(bad).length, 6, 'an unreadable answer ends without a read-back');
});

test('the submit answer is read as the platform sent it: an error count, an error list or a per-plan list beside the TaskId is never "no reported error" — no plan is VERIFIED_SUCCESS on an answer that says something went wrong', async () => {
    const unattributed = await go([...ARGS, '--execute'], fresh('ok', { count: 6, answerExtra: { errorCount: 2, errorDetails: [{ msg: '部分计划不是低效计划' }] } }));
    assert.equal(unattributed.code, 1);
    assert.ok(unattributed.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'), JSON.stringify(unattributed.json().items.map((it) => it.outcome)));
    assert.notEqual(unattributed.json().overall, 'VERIFIED');
    assert.match(unattributed.json().notes.join(' '), /部分计划不是低效计划/);
    // one plan named as refused, and the task skipped it: FAILED with the platform's words; the others keep the verdict of their own read-back
    const named = await go([...ARGS, '--execute'], fresh('partial', { count: 6, answerExtra: { errorCount: 1, errorDetails: [{ msg: '计划不是低效计划', result: { id: ID(1) } }] } }));
    assert.equal(item(named, ID(1)).outcome, 'FAILED');
    assert.match(item(named, ID(1)).detail, /计划不是低效计划/);
    assert.ok(idsOf(5, 2).every((id) => item(named, id).outcome === 'VERIFIED_SUCCESS'));
    // a refusal the read-back contradicts (the plan reads deleted): INDETERMINATE, never a success
    const contradicted = await go([...ARGS, '--execute'], fresh('ok', { count: 6, answerExtra: { errorCount: 1, errorDetails: [{ msg: '计划不是低效计划', result: { id: ID(1) } }] } }));
    assert.equal(item(contradicted, ID(1)).outcome, 'INDETERMINATE');
    // a per-plan list naming only some of the plans
    const listed = await go([...ARGS, '--execute'], fresh('ok', { count: 6, answerExtra: { list: [{ id: ID(1) }] } }));
    assert.ok(listed.json().items.every((it) => it.outcome !== 'VERIFIED_SUCCESS' && it.outcome !== 'ACCEPTED_UNVERIFIED'), JSON.stringify(listed.json().items.map((it) => it.outcome)));
    assert.match(listed.json().anomalies.join(' '), /appears nowhere in the answer/);
});

test('a TaskId the platform sends as a JSON number beyond 2^53 has lost its digits: no task to poll, but the batch WAS sent — the plans are still read back and none is VERIFIED_SUCCESS', async () => {
    const r = await go([...ARGS, '--execute'], fresh('bigtask', { count: 6 }));
    assert.equal(r.code, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(detailReadsOf(r).length, 12, 'six reads before the write, six after: the read-back does not depend on the task id');
    assert.ok(r.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE' && it.observedValue === 'deleted'), JSON.stringify(r.json().items.map((it) => it.outcome)));
    assert.equal(r.json().task, undefined);
    assert.match(r.json().anomalies.join(' '), /data\.TaskId is a JSON number beyond 2\^53.*cannot be polled/);
});

test('an empty first page against a positive count stops the run before any write (preview and run): the list contradicts itself, so nothing about it is believed', async () => {
    const state = fresh('ok', { count: 6 });
    state.candidateBroken = () => answerOf([], {}, { page: 1, pageSize: 100, totalPage: 1, totalNum: '6' });
    for (const argv of [ARGS, [...ARGS, '--execute']]) {
        const r = await go(argv, state);
        assert.equal(r.code, 1, argv.join(' '));
        assert.match(r.err, /SCHEMA_MISMATCH.*"adInfos" is an empty list although totalNum is 6/);
        assert.equal(state.bodies.length, 0, 'nothing was written');
        assert.equal(detailReadsOf(r).length, 0, 'no plan was read after the list');
    }
});

test('a preview describes only the plans the platform\'s list shows (the ones a run would send), the others are blocked and left out of the request', async () => {
    const state = fresh('ok', { count: 6, offered: 4 });
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().request.body, { TargetAidList: SIX.slice(0, 4) });
    assert.ok(SIX.slice(4).every((id) => item(r, id).blocked === true));
});

test('only plans the platform\'s list shows are sent: any other plan is BLOCKED (FAILED, nothing sent) with the list\'s own counts; the rest goes; a deleted plan needs nothing; a live plan is blocked as in plan-delete', async () => {
    const model = plans(8, (n) => (n === 2 ? { marGoal: 2 } : n === 3 ? { adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除' } : {}));
    // the list shows plans 1, 2, 4 and 5 (the live plan 2 included); plan 3 is already deleted; 6 to 8 are not on the list
    const state = fresh('ok', { model, candidates: [ID(1), ID(2), ID(4), ID(5)] });
    const r = await go(['--id', idsOf(8).join(','), '--execute'], state);
    assert.equal(r.code, 1);
    assert.deepEqual(bodyOf(writesOf(r)[0]).TargetAidList, [ID(1), ID(4), ID(5)]);
    assert.equal(item(r, ID(2)).outcome, 'FAILED');
    assert.equal(item(r, ID(2)).notSent, true);
    assert.match(item(r, ID(2)).detail, /the plan is a 推直播间 plan \(marGoal 2\).*only for 推商品 plans/);
    assert.equal(item(r, ID(3)).outcome, 'NO_CHANGE_NEEDED');
    for (const id of [ID(6), ID(7), ID(8)]) {
        assert.equal(item(r, id).outcome, 'FAILED', id);
        assert.equal(item(r, id).notSent, true, id);
        assert.match(item(r, id).detail, /not among the 4 plan\(s\) of the platform's 低效计划 list.*qianchuan plan-delete or qianchuan async-plan-delete/, id);
        assert.equal(state.plans[id].adDeliveryType, 45, `${id} is untouched`);
    }
    assert.ok([ID(1), ID(4), ID(5)].every((id) => item(r, id).outcome === 'VERIFIED_SUCCESS'));
    // nothing on the list: nothing is sent at all
    const none = fresh('ok', { count: 4, candidates: [] });
    const r2 = await go(['--id', idsOf(4).join(','), '--execute'], none);
    assert.equal(r2.json().platformWrites, 0);
    assert.equal(none.bodies.length, 0);
    assert.ok(r2.json().items.every((it) => it.outcome === 'FAILED' && it.notSent === true));
    assert.equal(candidateReadsOf(r2).length, 1, 'no plan left to send: no second read of the list');
});

test('the dialog lists the first 100 of the platform\'s count: a plan beyond them is blocked and the words say so; the page\'s empty "every inefficient plan" body is never sent', async () => {
    const model = plans(105);
    const state = fresh('ok', { model, candidates: Object.keys(model), candidateTotal: 130, candidateRows: undefined });
    const r = await go(['--id', [ID(1), ID(101)].join(','), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, ID(101)).outcome, 'FAILED');
    assert.match(item(r, ID(101)).detail, /not among the 100 plan\(s\).*the dialog lists the first 100 of 130/);
    assert.deepEqual(bodyOf(writesOf(r)[0]), { TargetAidList: [ID(1)] });
    assert.equal(r.json().candidates.total, 130);
    assert.equal(r.json().candidates.listed, 100);
    // in EVERY run, whatever the answer, a delete body is exactly { TargetAidList: [non-empty list of strings] }
    for (const write of ['ok', 'deferred', 'partial', 'notask', 'zerotask', 'badtask', 'refuse', 'lost', 'empty', 'wall', 'login']) {
        const s = fresh(write, { count: 6 });
        await go([...ARGS, '--execute'], s);
        assert.equal(s.bodies.length, 1, write);
        assert.deepEqual(Object.keys(s.bodies[0].body), ['TargetAidList'], write);
        assert.ok(Array.isArray(s.bodies[0].body.TargetAidList) && s.bodies[0].body.TargetAidList.length > 0, write);
    }
});

test('the list is read again just before the send: a plan that dropped out of it is refused (STATE_CONFLICT) and the others go; a list that cannot be read stops the run before any write', async () => {
    const state = fresh('ok', { count: 6 });
    state.onCandidateRead = (n) => { if (n === 1) state.candidates = state.candidates.filter((id) => id !== ID(2)); };
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(item(r, ID(2)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, ID(2)).detail, /no longer in the platform's 低效计划 list just before the send/);
    assert.equal(state.plans[ID(2)].adDeliveryType, 45, 'that plan is untouched');
    assert.deepEqual(bodyOf(writesOf(r)[0]).TargetAidList, SIX.filter((id) => id !== ID(2)));
    assert.equal(candidateReadsOf(r).length, 2);
    // the second read comes back broken: nothing is sent, every plan says so
    const broken = fresh('ok', { count: 6 });
    broken.candidateBroken = (n) => (n === 1 ? undefined : { status_code: 0, message: 'ok', data: { adInfos: {} } });
    broken.candidateBroken = (n) => (n === 1 ? listAnswer(SIX.map((id) => candidateRowOf(id, broken.plans[id])), Object.fromEntries(SIX.map((id, i) => [id, statsOf(i)])), { total: 6 }) : { status_code: 0, message: 'ok', data: { adInfos: {} } });
    const r2 = await go([...ARGS, '--execute'], broken);
    assert.equal(r2.json().platformWrites, 0);
    assert.equal(broken.bodies.length, 0);
    assert.ok(r2.json().items.every((it) => it.outcome === 'STATE_CONFLICT'));
    assert.match(r2.json().items[0].detail, /pre-send check could not complete.*SCHEMA_MISMATCH/);
});

test('a first list that cannot be read, a login answer or a wall stops the run before any write and every transport is closed', async () => {
    const state = fresh('ok', { count: 6 });
    state.candidateBroken = () => ({ status_code: 0, message: 'ok', data: { adInfos: [], adStatsMap: [] } });
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(state.bodies.length, 0);
    assert.deepEqual(r.seen, [`POST ${CAND_PATH}`], 'nothing else was asked');
    const login = fresh('ok', { count: 6 });
    login.candidateBroken = () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' });
    assert.equal((await go([...ARGS, '--execute'], login)).code, 77);
    const wall = fresh('ok', { count: 6 });
    wall.candidateBroken = () => raw({ sent: true, status: 429, text: '{}', headerNames: [] });
    const rw = await go([...ARGS, '--execute'], wall);
    assert.equal(rw.code, 76);
    assert.equal(wall.bodies.length, 0);
});

test('an agreement guards each plan by its name: a plan whose name no longer reads it is STATE_CONFLICT and not deleted; "to" must be deleted; a rename between the read and the write is caught', async () => {
    const targets = SIX.map((id, i) => ({ id, to: 'deleted', from: `测试计划${i + 1}` }));
    targets[3] = { id: ID(4), to: 'deleted', from: '别的名字' };
    const state = fresh('ok', { count: 6 });
    const r = await go(['--agreement', agreementFile(targets), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, ID(4)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, ID(4)).detail, /approved baseline was 别的名字, but this target currently reads 测试计划4/);
    assert.equal(state.plans[ID(4)].adDeliveryType, 45);
    assert.deepEqual(bodyOf(writesOf(r)[0]).TargetAidList, SIX.filter((id) => id !== ID(4)));
    const renaming = fresh('ok', { count: 6 });
    renaming.onRead = (id, n) => { if (id === ID(3) && n === 1) renaming.plans[ID(3)] = plan(3, { name: '刚改的名字' }); };
    const r2 = await go(['--agreement', agreementFile(SIX.map((id, i) => ({ id, to: 'deleted', from: `测试计划${i + 1}` }))), '--execute'], renaming);
    assert.equal(item(r2, ID(3)).outcome, 'STATE_CONFLICT');
    assert.match(item(r2, ID(3)).detail, /state changed after approval \(approved 测试计划3, now 刚改的名字\)/);
    const pause = await go(['--agreement', agreementFile(SIX.map((id) => ({ id, to: 'off' })))], fresh('ok', { count: 6 }), { expectMade: 0 });
    assert.equal(pause.code, 2);
    assert.deepEqual(pause.seen, []);
    assert.throws(() => targetsOf({ id: idsOf(51).join(',') }), /at most 50/);
    assert.deepEqual(targetsOf({ id: ID(1) }), [{ id: ID(1), from: null }], 'a single plan is a valid run');
});

test('the platform refuses: FAILED with its words, the plans read back as they were, ONE write; a lost answer that was applied is OBSERVED_DESIRED_STATE, never re-sent; empty likewise', async () => {
    const refused = fresh('refuse', { count: 6 });
    const r = await go([...ARGS, '--execute'], refused);
    assert.equal(r.code, 1);
    assert.ok(r.json().items.every((it) => it.outcome === 'FAILED'));
    assert.match(item(r, ID(1)).detail, /status_code 40001 — 操作失败 <digits>/);
    assert.ok(Object.values(refused.plans).every((p) => p.adDeliveryType === 45));
    assert.equal(writesOf(r).length, 1);
    noSecrets(r);
    const lost = await go([...ARGS, '--execute'], fresh('lost', { count: 6 }));
    assert.ok(lost.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'));
    assert.equal(writesOf(lost).length, 1);
    assert.ok((await go([...ARGS, '--execute'], fresh('empty', { count: 6 }))).json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'));
});

test('a wall: every plan INDETERMINATE, no read-back, exit 76; a login answer is 77; another login is 79 with nothing else sent', async () => {
    const wall = await go([...ARGS, '--execute'], fresh('wall', { count: 6 }));
    assert.equal(wall.code, 76);
    assert.ok(wall.json().items.every((it) => it.outcome === 'INDETERMINATE'));
    assert.equal(wall.seen.at(-1), `POST ${DELETE_PATH}`);
    assert.equal((await go([...ARGS, '--execute'], fresh('login', { count: 6 }))).code, 77);
    const other = fresh('ok', { count: 6, shop: '9100000000000002' });
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], other);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(other.bodies.length, 0);
});

test('usage errors come before anything is made; --transport http is refused; the request never goes to the batch bar\'s endpoints or the synchronous one', async () => {
    for (const argv of [
        [], ['--id', ''], ['--id', idsOf(51).join(',')], ['--id', `${ID(1)},${ID(1)}`], ['--id', `${ID(1)},abc`], ['--id', '007'],
        [...ARGS, '--agreement', '/nonexistent.json'], [...ARGS, '--from', 'x'], [...ARGS, '--aavid', 'x1'], [...ARGS, '--bogus'],
        [...ARGS, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], [...ARGS, '--execute', '--transport', 'http'],
    ]) {
        const r = await go(argv, fresh('ok', { count: 6 }), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.seen, [], argv.join(' '));
    }
    for (const write of ['ok', 'lost', 'notask', 'partial', 'refuse']) {
        const state = fresh(write, { count: 6 });
        const r = await go([...ARGS, '--execute'], state);
        assert.equal(state.syncBodies.length, 0, write);
        assert.deepEqual(r.factory.sent.filter((s) => s.path.endsWith('/promotion/batch_delete_ad') || s.path.endsWith('/promotion/batch_update_ad_opt_status') || s.path.endsWith('/batch_update_operation')), [], write);
        assert.deepEqual(r.factory.sent.filter((s) => s.method === 'POST' && ![CAND_PATH, DELETE_PATH].includes(s.path)).map((s) => s.path), [], `${write}: the only POSTs are the list and the delete`);
    }
});

test('the tab\'s csrftoken cookie rides in X-CSRFToken on the write — and nowhere else: not on a read, not in the preview, the result, the ledger; without the cookie no header is sent', async () => {
    const token = 'TEST-csrf-7f3a9c';
    const preview = await go(ARGS, fresh('ok', { count: 6 }), { csrf: token });
    assert.equal(preview.code, 0, preview.err);
    assert.equal(writesOf(preview).length, 0, 'a preview sends no write');
    const real = await go([...ARGS, '--execute'], fresh('ok', { count: 6 }), { csrf: token });
    assert.equal(real.code, 0, real.err);
    assert.equal(writesOf(real).length, 1);
    assertSignedPost(writesOf(real)[0], { csrf: token });
    for (const readSent of real.factory.sent.filter((x) => !WRITE_PATHS.includes(x.path))) assert.doesNotMatch(JSON.stringify(readSent.headers ?? []), /TEST-csrf/, 'a read never carries the cookie');
    for (const run of [preview, real]) {
        assert.doesNotMatch(run.out + run.err + JSON.stringify(run.factory.ledger), new RegExp(token), 'the token is in no result, note, request description or ledger line');
    }
    assert.doesNotMatch(JSON.stringify(real.json().request ?? {}), /csrf/i);
    const none = await go([...ARGS, '--execute'], fresh('ok', { count: 6 }), { csrf: null });
    assert.equal(none.code, 0, none.err);
    assertSignedPost(writesOf(none)[0]);
});

test('the result says what the tab\'s page SDK does with this request — in the preview too, before --execute — and it gates nothing', async () => {
    for (const [label, answer, expected] of [
        ['protects', true, { sdk: 'present', protects: true }], ['does not', false, { sdk: 'present', protects: false }],
        ['no sdk', 'no-sdk', { sdk: 'absent', protects: null }], ['something odd', 'maybe', { sdk: 'unknown', protects: null }], ['a tab that cannot be asked', () => { throw new Error('tab gone'); }, { sdk: 'unknown', protects: null }],
    ]) {
        const preview = await go(ARGS, fresh('ok', { count: 6 }), { sdk: answer });
        assert.equal(preview.code, 0, `${label}: ${preview.err}`);
        assert.deepEqual(preview.json().sdk, { method: 'POST', path: DELETE_PATH, ...expected }, label);
        assert.equal(writesOf(preview).length, 0, `${label}: the probe is JS state in the tab, not a request, and a preview writes nothing`);
        const real = await go([...ARGS, '--execute'], fresh('ok', { count: 6 }), { sdk: answer });
        assert.equal(real.code, 0, `${label}: a tab the SDK does not protect is still written from (a diagnostic, never a gate): ${real.err}`);
        assert.equal(writesOf(real).length, 1, label);
        assert.deepEqual(real.json().sdk, { method: 'POST', path: DELETE_PATH, ...expected }, label);
    }
    // with no answer wired the fake tab answers its context object: that is not a boolean, so the SDK is unknown
    assert.equal((await go(ARGS, fresh('ok', { count: 6 }))).json().sdk.protects, null);
});

test('the rows of the write-reference matrix that are left: the ledger tells the write from the reads; the account is the same everywhere and the one the identity check asked about; identity advice; DY_TRANSPORT never makes a write an HTTP write', async () => {
    await assertWriteMatrixExtras({ go, argv: ARGS, fresh: () => fresh('ok', { count: 6 }), writePath: DELETE_PATH, method: 'POST', bodyAccount: false, shop: SHOP, name: 'async-plan-delete-inefficient', module: deleteInefficient });
});

test('a preview with a drifted name in the agreement shows STATE_CONFLICT (a run would refuse it), says so on stderr and still exits 0 — nothing is written', async () => {
    const targets = SIX.map((id, i) => ({ id, to: 'deleted', from: i === 2 ? '别的名字' : `测试计划${i + 1}` }));
    const state = fresh('ok', { count: 6 });
    const r = await go(['--agreement', agreementFile(targets)], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, ID(3)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, ID(3)).detail, /approved baseline was 别的名字, but this target currently reads 测试计划3.*a run with --execute would not send it/);
    assert.match(r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute \(STATE_CONFLICT\)/);
    assert.equal(state.bodies.length, 0);
});

test('the reads before and after a write are made a few at a time, not all at once: twelve plans, at most four requests in flight', async () => {
    const state = fresh('ok', { count: 12 });
    const base = platform(state);
    let open = 0;
    let most = 0;
    const handler = async (req) => {
        open += 1;
        most = Math.max(most, open);
        await new Promise((resolve) => setTimeout(resolve, 3));
        open -= 1;
        return base(req);
    };
    const factory = pageFactory(handler, {});
    const r = await runCommand(['--id', idsOf(12).join(','), '--execute'], deleteInefficient, 'async-plan-delete-inefficient', factory);
    assert.equal(r.code, 0, r.err);
    assert.equal(factory.closed, factory.made);
    assert.ok(most >= 2 && most <= 4, `requests in flight: ${most}`);
});

test('the command closes the connection it opened by itself — called directly, with no dispatcher to close a forgotten one: a preview, a write, a failure after the connection exists, a lost answer and a wrong identity expectation end with every connection closed, and a usage error opens none', async () => {
    await assertClosesItself({
        module: deleteInefficient, name: 'async-plan-delete-inefficient', argv: ['--id', ID(1)], shop: SHOP, otherShop: OTHER_SHOP, now: NOW,
        factoryOf: ({ write = 'ok', ...page } = {}) => pageFactory(platform(fresh(write)), page),
    });
});
