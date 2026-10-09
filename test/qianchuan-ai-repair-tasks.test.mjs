import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as aiRepairTasks from '../src/commands/qianchuan/ai-repair-tasks.mjs';
import {
    COUNT_STATUSES, LIST_STATUSES, MATERIAL_DIM, PAGE_SIZES, PATHS, READ_FIELDS, SECTIONS, STATUS_WORDS, WINDOW_DAYS, countBody, countOf, taskRow, tasksBody, tasksPage,
    windowOf,
} from '../src/commands/qianchuan/ai-repair-tasks.mjs';
import { CONTEXT, NOW, assertClosed, assertRefusedEarly, fakeTransport, pathOf, raw, runWith } from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan ai-repair-tasks` (QC-10 / QC-11), grade B: the tools app's 近7日修复记录 page — POST audit/list-repair-tasks { Filter { StatusList [1, 2, 6], ApproveTimeFrom,
// ApproveTimeEnd }, PageParams, aavid } → data { repairTasks, pagination { totalNum } }, and POST audit/get-count-repair-task { Filter, NeedCountDims [2], aavid } →
// data { uniqueNums { "2": n } }, as the page's code reads them. No answer has been captured: every answer below is made up in that shape (ids, names, texts and URLs are fake).
// The clock is the shared test clock: 2026-09-30 12:00 Beijing time, so the window is 2026-09-24 … 2026-09-30.

const COMMANDS = { qianchuan: { 'ai-repair-tasks': aiRepairTasks } };
const run = (argv, fake, { now = NOW } = {}) => runWith(['qianchuan', 'ai-repair-tasks', ...argv], fake, COMMANDS, { now });
// 2026-09-29 10:00:00 Beijing time
const T1 = 1790647200;
const task = (over = {}) => ({
    taskId: '7100000000000000001', repairStatus: 1, approveTime: T1, reasonText: '测试拒绝理由',
    videoMaterial: { legoMid: '1000000000000000071', title: '测试视频', videoId: 'v0200orig', coverImage: { webUrl: 'https://example.invalid/cover.png' } },
    repairContent: { videoId: 'v0200fixed', legoMaterialMid: '1000000000000000072', changeDetails: [{ startTime: 1.5, endTime: 3, text: '测试修改说明' }] },
    repairAdInfo: {
        adId: '1000000000000000001', adName: '测试计划', marGoal: 1, smartBidType: 0, isOverallRoi: true,
        userInfo: { name: '测试抖音号', smallAvatar: { urlList: ['https://example.invalid/avatar.png'] } },
    },
    ...over,
});
const tasksAnswer = (rows, total = rows.length) => ({ status_code: 0, message: 'success', data: { repairTasks: rows, pagination: { totalNum: total, page: 1 } } });
const countAnswer = (n) => ({ status_code: 0, message: 'success', data: { uniqueNums: { [MATERIAL_DIM]: n } } });
/** A fake platform: the list from `rows` (paged as asked), the counts from `today` / `week`. */
const platform = ({ rows = [task()], today = 2, week = 5, total } = {}) => (req) => {
    const body = JSON.parse(req.body);
    if (pathOf(req) === PATHS.tasks) {
        const { Page, PageSize } = body.PageParams;
        return tasksAnswer(rows.slice((Page - 1) * PageSize, Page * PageSize), total ?? rows.length);
    }
    if (pathOf(req) === PATHS.count) return countAnswer(body.Filter.ApproveTimeFrom.startsWith('2026-09-30') ? today : week);
    return { status_code: 999, message: 'unexpected' };
};

test('the requests are the page\'s: POST with the account in the query and LAST in the body, the fixed statuses and the last 7 Beijing days, list first, then today\'s and the 7 days\' counts', async () => {
    const fake = fakeTransport(platform());
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 3);
    for (const req of fake.sent) {
        assert.equal(req.method, 'POST');
        assert.deepEqual([...new URL(req.url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
        assert.deepEqual(req.headers, [['Content-Type', 'application/json']]);
    }
    assert.deepEqual(fake.sent.map(pathOf), [PATHS.tasks, PATHS.count, PATHS.count]);
    assert.deepEqual(PATHS, { tasks: '/ad/api/pmc/v1/audit/list-repair-tasks', count: '/ad/api/pmc/v1/audit/get-count-repair-task' });
    assert.equal(fake.sent[0].body,
        `{"Filter":{"StatusList":[1,2,6],"ApproveTimeFrom":"2026-09-24 00:00:00","ApproveTimeEnd":"2026-09-30 23:59:59"},"PageParams":{"Page":1,"PageSize":10},"aavid":"${CONTEXT.aavid}"}`);
    assert.equal(fake.sent[1].body,
        `{"Filter":{"StatusList":[1,2],"ApproveTimeFrom":"2026-09-30 00:00:00","ApproveTimeEnd":"2026-09-30 23:59:59"},"NeedCountDims":[2],"aavid":"${CONTEXT.aavid}"}`);
    assert.equal(fake.sent[2].body,
        `{"Filter":{"StatusList":[1,2],"ApproveTimeFrom":"2026-09-24 00:00:00","ApproveTimeEnd":"2026-09-30 23:59:59"},"NeedCountDims":[2],"aavid":"${CONTEXT.aavid}"}`);
    const j = r.json();
    assert.deepEqual(j.window, { firstDay: '2026-09-24', lastDay: '2026-09-30', days: 7, timeZone: 'Beijing (the page uses the browser\'s clock)' });
    assert.deepEqual(j.sections, ['tasks', 'counts']);
    assert.deepEqual(j.statuses, [{ code: 1, name: 'HasConfirmed' }, { code: 2, name: 'HasReplace' }, { code: 6, name: 'ApproveFail' }]);
    assertClosed(fake);
    assert.deepEqual([LIST_STATUSES, COUNT_STATUSES, MATERIAL_DIM, WINDOW_DAYS, SECTIONS, PAGE_SIZES], [[1, 2, 6], [1, 2], 2, 7, ['tasks', 'counts'], [10, 20, 50, 100]]);
});

test('the days are Beijing days: just after midnight in Beijing it is already the next day, whatever the machine\'s clock says', () => {
    assert.deepEqual(windowOf(Date.parse('2026-09-30T16:30:00Z')).days, { first: '2026-09-25', last: '2026-10-01' });
    assert.deepEqual(windowOf(Date.parse('2026-09-30T15:59:59Z')).days, { first: '2026-09-24', last: '2026-09-30' });
    const w = windowOf(NOW);
    assert.deepEqual([w.from, w.end, w.todayFrom], ['2026-09-24 00:00:00', '2026-09-30 23:59:59', '2026-09-30 00:00:00']);
    assert.deepEqual(tasksBody({ from: 'a', end: 'b', page: 3, pageSize: 50 }), { Filter: { StatusList: [1, 2, 6], ApproveTimeFrom: 'a', ApproveTimeEnd: 'b' }, PageParams: { Page: 3, PageSize: 50 } });
    assert.deepEqual(countBody({ from: 'a', end: 'b' }), { Filter: { StatusList: [1, 2], ApproveTimeFrom: 'a', ApproveTimeEnd: 'b' }, NeedCountDims: [2] });
});

test('--only picks the sections: tasks is the list only, counts the two counts only; --page-size takes the page\'s sizes', async () => {
    const tasks = fakeTransport(platform());
    const rt = await run(['--only', 'tasks', '--page-size', '50'], tasks);
    assert.equal(rt.code, 0, rt.err);
    assert.deepEqual(tasks.sent.map(pathOf), [PATHS.tasks]);
    assert.equal(JSON.parse(tasks.sent[0].body).PageParams.PageSize, 50);
    assert.equal(rt.json().counts, undefined);
    const counts = fakeTransport(platform());
    const rc = await run(['--only', 'counts'], counts);
    assert.equal(rc.code, 0, rc.err);
    assert.deepEqual(counts.sent.map(pathOf), [PATHS.count, PATHS.count]);
    assert.deepEqual([rc.json().tasks, rc.json().total], [undefined, undefined]);
    assert.deepEqual([rc.json().counts.repairedVideosToday, rc.json().counts.repairedVideosLast7Days, rc.json().counts.note], [2, 5, undefined]);
});

test('a task is projected as the cells read it: the status with the page\'s words, the failure reason, Beijing time, the rejected and the repaired video, the AI\'s changes, the plan — no URL', async () => {
    const r = await run(['--only', 'tasks'], fakeTransport(platform({ rows: [task({ extraKey: 1 })] })));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual([j.total, j.returned, j.complete, j.pages], [1, 1, true, 1]);
    assert.deepEqual(j.tasks[0], {
        taskId: '7100000000000000001',
        status: { code: 1, name: 'HasConfirmed', words: '修复成功' },
        failReason: null,
        repairTime: '2026-09-29 10:00:00', approveTime: String(T1),
        rejected: { materialId: '1000000000000000071', videoId: 'v0200orig', title: '测试视频', reason: '测试拒绝理由' },
        repaired: { videoId: 'v0200fixed', materialId: '1000000000000000072', changes: [{ from: 1.5, to: 3, text: '测试修改说明' }] },
        plan: {
            adId: '1000000000000000001', adName: '测试计划', marGoal: 1, marGoalName: 'VideoPromGoods', smartBidType: 0, smartBidTypeName: 'CUSTOM', isOverallRoi: true,
            awemeName: '测试抖音号',
        },
        otherFields: ['extraKey'],
    });
    assert.doesNotMatch(r.out, /example\.invalid/, 'no cover or avatar URL in the projection');
    assert.match(j.rowShape, /unverified/);
    assert.equal(j.evidence.grade, 'B');
    const rawRun = await run(['--only', 'tasks', '--raw'], fakeTransport(platform({ rows: [task()] })));
    assert.deepEqual(rawRun.json().tasks, [task()], '--raw keeps the task as sent, URLs included');
});

test('statuses, a failed adoption with its reason, a bare task, numeric ids and texts of times: what the cells would read, nothing invented', () => {
    assert.deepEqual(STATUS_WORDS, { 1: '修复成功', 2: '修复成功', 6: '修复失败' });
    const failed = taskRow(task({ repairStatus: 6, approveFailReason: '测试失败原因' }), 'x', 0);
    assert.deepEqual([failed.status, failed.failReason], [{ code: 6, name: 'ApproveFail', words: '修复失败' }, '测试失败原因']);
    assert.deepEqual(taskRow(task({ repairStatus: 2 }), 'x', 0).status, { code: 2, name: 'HasReplace', words: '修复成功' });
    assert.deepEqual(taskRow(task({ repairStatus: 0 }), 'x', 0).status, { code: 0, name: 'FixCompleted', words: null });
    assert.deepEqual(taskRow(task({ repairStatus: 77 }), 'x', 0).status, { code: 77, name: null, words: null });
    const bare = taskRow({ taskId: 42 }, 'x', 0);
    assert.deepEqual(bare, {
        taskId: '42', status: { code: null, name: null, words: null }, failReason: null, repairTime: null, approveTime: null,
        rejected: { materialId: null, videoId: null, title: null, reason: null }, repaired: { videoId: null, materialId: null, changes: null }, plan: null, otherFields: [],
    });
    assert.equal(taskRow(task({ approveTime: String(T1) }), 'x', 0).repairTime, '2026-09-29 10:00:00');
    assert.equal(taskRow(task({ approveTime: 0 }), 'x', 0).repairTime, null, '0 is no time');
    // the page's column is 「修复时间」 for every row, a failed adoption (status 6) too: the name says repair time, not adoption
    assert.equal(taskRow(task({ repairStatus: 6, approveTime: T1 }), 'x', 0).repairTime, '2026-09-29 10:00:00');
    const live = taskRow(task({ repairAdInfo: { adId: 1000000000000001, marGoal: 2, smartBidType: 7 } }), 'x', 0).plan;
    assert.deepEqual(live, { adId: '1000000000000001', adName: null, marGoal: 2, marGoalName: 'LivePromGoods', smartBidType: 7, smartBidTypeName: 'NO_BID', isOverallRoi: null, awemeName: null });
    assert.deepEqual(taskRow(task({ repairContent: { videoId: 'v1', changeDetails: [{ startTime: '2', text: 'x' }] } }), 'x', 0).repaired.changes, [{ from: '2', to: null, text: 'x' }]);
    assert.equal(taskRow(task({ repairContent: {} }), 'x', 0).repaired.changes, null);
    assert.deepEqual(READ_FIELDS, ['taskId', 'repairStatus', 'approveFailReason', 'approveTime', 'reasonText', 'videoMaterial', 'repairContent', 'repairAdInfo']);
});

test('no tasks: an empty list with a count of 0, and an absent list beside a count of 0, are none; a list without a pagination block reads the count as unknown', async () => {
    const empty = await run(['--only', 'tasks'], fakeTransport(() => tasksAnswer([], 0)));
    assert.deepEqual([empty.json().total, empty.json().returned, empty.json().complete, empty.json().tasks, empty.json().rowShape], [0, 0, true, [], undefined]);
    const absent = await run(['--only', 'tasks'], fakeTransport(() => ({ status_code: 0, message: 'ok', data: { pagination: { totalNum: '0' } } })));
    assert.equal(absent.code, 0, absent.err);
    assert.deepEqual([absent.json().total, absent.json().returned, absent.json().complete], [0, 0, true]);
    const noCount = tasksPage({ data: { repairTasks: [task()] } }, 'x');
    assert.deepEqual([noCount.total, noCount.rows.length], [null, 1]);
    const short = await run(['--only', 'tasks'], fakeTransport(() => ({ status_code: 0, message: 'ok', data: { repairTasks: [task()] } })));
    assert.deepEqual([short.json().total, short.json().returned, short.json().complete], [null, 1, true], 'a short page ends the list; the count stays unknown');
});

test('paging: Page from 1 to the platform\'s count; --limit and --max-pages end it incomplete; a task seen twice makes it incomplete; a repeated first row is refused', async () => {
    const all = Array.from({ length: 25 }, (_, i) => task({ taskId: String(7100000000000000100n + BigInt(i)) }));
    const fake = fakeTransport(platform({ rows: all }));
    const r = await run(['--only', 'tasks'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().pages], [25, 25, true, 3]);
    assert.deepEqual(fake.sent.map((q) => JSON.parse(q.body).PageParams.Page), [1, 2, 3]);
    const limited = (await run(['--only', 'tasks', '--limit', '15'], fakeTransport(platform({ rows: all })))).json();
    assert.deepEqual([limited.returned, limited.complete], [15, false]);
    assert.equal((await run(['--only', 'tasks', '--max-pages', '1'], fakeTransport(platform({ rows: all })))).json().complete, false);
    const shifted = [...all.slice(0, 10), all[9], ...all.slice(10, 24)];
    const twice = (await run(['--only', 'tasks'], fakeTransport(platform({ rows: shifted, total: 25 })))).json();
    assert.deepEqual([twice.complete, twice.duplicateIds], [false, [all[9].taskId]]);
    const repeating = await run(['--only', 'tasks'], fakeTransport(() => tasksAnswer(all.slice(0, 10), 25)));
    assert.equal(repeating.code, 1);
    assert.match(repeating.err, /same first row/);
    // a LATER page that comes back empty beside a positive count ends the list as an incomplete read (only the first page may not be empty)
    const cut = fakeTransport((req) => (JSON.parse(req.body).PageParams.Page === 1 ? tasksAnswer(all.slice(0, 10), 25) : tasksAnswer([], 25)));
    const short = await run(['--only', 'tasks'], cut);
    assert.equal(short.code, 0, short.err);
    assert.deepEqual([short.json().total, short.json().returned, short.json().complete, short.json().pages], [25, 10, false, 2]);
    assert.equal(tasksPage(tasksAnswer([], 25), 'x', { page: 2 }).rows.length, 0);
    assert.throws(() => tasksPage(tasksAnswer([], 25), 'x', { page: 1 }), /SCHEMA_MISMATCH.*empty list although the count is 25/);
    assert.throws(() => tasksPage(tasksAnswer([], 25), 'x'), /SCHEMA_MISMATCH.*empty list although the count is 25/, 'a page not named is the first');
});

test('counts: digits are counts too; an answer without the dimension-2 count, or without uniqueNums, is null with a note (the page would show 0)', async () => {
    assert.equal(countOf(countAnswer('12'), 'x'), 12);
    assert.equal(countOf({ data: { uniqueNums: { 0: 3, 1: 4 } } }, 'x'), null);
    assert.equal(countOf({ data: {} }, 'x'), null);
    const r = await run(['--only', 'counts'], fakeTransport(() => ({ status_code: 0, message: 'ok', data: { uniqueNums: {} } })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().counts.repairedVideosToday, r.json().counts.repairedVideosLast7Days], [null, null]);
    assert.match(r.json().counts.note, /page would show 0/);
    assert.match(r.json().counts.meaning, /unique materials/);
    assert.deepEqual([r.json().evidence.grade, r.json().evidence.seenOnTheWire], ['B', false], 'no answer of this request was ever seen');
    // one count without the dimension is enough for the note: today's answered, the 7 days' did not (or the other way round)
    for (const [first, second] of [[{ 2: 5 }, {}], [{}, { 2: 7 }]]) {
        let n = 0;
        const half = await run(['--only', 'counts'], fakeTransport(() => ({ status_code: 0, message: 'ok', data: { uniqueNums: n++ === 0 ? first : second } })));
        assert.equal(half.code, 0, half.err);
        assert.deepEqual([half.json().counts.repairedVideosToday, half.json().counts.repairedVideosLast7Days], [first[2] ?? null, second[2] ?? null]);
        assert.match(half.json().counts.note, /page would show 0/);
    }
    const whole = await run(['--only', 'counts'], fakeTransport(platform()));
    assert.deepEqual([whole.json().counts.repairedVideosToday, whole.json().counts.repairedVideosLast7Days, whole.json().counts.note], [2, 5, undefined]);
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never "no repairs" — with or without --raw', async () => {
    const list = (rows, total) => tasksAnswer(rows, total);
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data a list': { status_code: 0, message: 'ok', data: [] },
        'list an object': { status_code: 0, message: 'ok', data: { repairTasks: {}, pagination: { totalNum: 1 } } },
        'list missing beside a count': { status_code: 0, message: 'ok', data: { pagination: { totalNum: 2 } } },
        'list and count missing': { status_code: 0, message: 'ok', data: {} },
        'pagination a list': { status_code: 0, message: 'ok', data: { repairTasks: [], pagination: [] } },
        'count text': list([], 'many'),
        'count negative': list([], -1),
        'first page empty beside a count': list([], 3),
        'more tasks than the count': list([task(), task({ taskId: '7100000000000000002' })], 1),
        'task null': list([null]),
        'task without taskId': list([task({ taskId: undefined })]),
        'taskId empty': list([task({ taskId: '' })]),
        'taskId above 2^53': list([task({ taskId: 2 ** 60 })]),
        'taskId an object': list([task({ taskId: {} })]),
        'status text': list([task({ repairStatus: '1' })]),
        'fail reason a number': list([task({ approveFailReason: 7 })]),
        'reason text a list': list([task({ reasonText: ['x'] })]),
        'time in milliseconds': list([task({ approveTime: T1 * 1000 })]),
        'time a date text': list([task({ approveTime: '2026-09-29 10:00:00' })]),
        'time before 2001': list([task({ approveTime: 100 })]),
        'video material a list': list([task({ videoMaterial: [] })]),
        'material id true': list([task({ videoMaterial: { legoMid: true } })]),
        'title a number': list([task({ videoMaterial: { title: 3 } })]),
        'repair content text': list([task({ repairContent: 'done' })]),
        'changes an object': list([task({ repairContent: { changeDetails: {} } })]),
        'a change that is text': list([task({ repairContent: { changeDetails: ['x'] } })]),
        'a change time that is text': list([task({ repairContent: { changeDetails: [{ startTime: 'soon' }] } })]),
        'a change text that is a number': list([task({ repairContent: { changeDetails: [{ text: 5 }] } })]),
        'plan a list': list([task({ repairAdInfo: [] })]),
        'plan id an object': list([task({ repairAdInfo: { adId: {} } })]),
        'plan name a number': list([task({ repairAdInfo: { adName: 9 } })]),
        'goal text': list([task({ repairAdInfo: { marGoal: '1' } })]),
        'bid type a fraction': list([task({ repairAdInfo: { smartBidType: 0.5 } })]),
        'overall a number': list([task({ repairAdInfo: { isOverallRoi: 1 } })]),
        'user info text': list([task({ repairAdInfo: { userInfo: 'x' } })]),
        'aweme name a number': list([task({ repairAdInfo: { userInfo: { name: 1 } } })]),
    };
    for (const [label, body] of Object.entries(broken)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => body);
            const r = await run(['--only', 'tasks', ...extra], fake);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, label);
            assert.equal(r.out, '', label);
            assertClosed(fake, label);
        }
    }
    const counts = {
        'uniqueNums a list': { status_code: 0, message: 'ok', data: { uniqueNums: [] } },
        'count a fraction': countAnswer(1.5),
        'count negative': countAnswer(-2),
        'count words': countAnswer('few'),
        'count data missing': { status_code: 0, message: 'ok' },
    };
    for (const [label, body] of Object.entries(counts)) {
        const fake = fakeTransport(() => body);
        const r = await run(['--only', 'counts'], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assertClosed(fake, label);
    }
});

test('a refusal is the platform\'s own error; login 77; a wall 76 stops the run at its request; usage errors come before any transport', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    const r = await run([], refused);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*40003.*无权限/);
    assert.equal(refused.sent.length, 1, 'nothing more after a refusal');
    assertClosed(refused);
    assert.equal((await run([], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run([], wall)).code, 76);
    assert.equal(wall.sent.length, 1, 'no count is asked after a wall');
    assertClosed(wall);
    for (const argv of [
        ['--only', 'bogus'], ['--only', ''], ['--page-size', '30'], ['--page-size', '0'], ['--page-size', '200'], ['--limit', '0'], ['--max-pages', 'x'],
        ['--aavid', 'x1'], ['--id', '1'], ['--bogus'], ['--transport', 'carrier-pigeon'],
    ]) {
        const fake = fakeTransport(platform());
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
});

test('over HTTP the same POSTs go through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch((c) => (new URL(c.url).pathname === PATHS.tasks ? tasksAnswer([]) : countAnswer(0)));
    const r = await httpRun(['qianchuan', 'ai-repair-tasks', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    const posts = ok.calls.filter((c) => [PATHS.tasks, PATHS.count].includes(new URL(c.url).pathname));
    assert.equal(posts.length, 3);
    assert.ok(posts.every((c) => c.method === 'POST'));
    assert.equal(JSON.parse(posts[0].body).aavid, CONTEXT.aavid);
    const empty = fakeFetch((c) => (new URL(c.url).pathname === PATHS.tasks ? new Response('', { status: 200, headers: { 'content-type': 'application/json' } }) : {}));
    const r2 = await httpRun(['qianchuan', 'ai-repair-tasks', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.filter((c) => new URL(c.url).pathname === PATHS.tasks).length, 1);
});

test('--help says which page it is, the fixed window and statuses, the evidence grade, what is not offered and that the HTTP form is unsampled', async () => {
    const r = await runWith(['qianchuan', 'ai-repair-tasks', '--help'], null, COMMANDS);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan ai-repair-tasks — /);
    assert.match(r.out, /近7日修复记录/);
    assert.match(r.out, /last 7 days including today/);
    assert.match(r.out, /repairTime \(the page's 修复时间, Beijing time\)/, 'the help names the field the result has, the column\'s own name');
    assert.doesNotMatch(r.out, /adoptedAt/);
    assert.match(r.out, /EVIDENCE GRADE B/);
    assert.match(r.out, /a write this tool does not offer/);
    assert.match(r.out, /HTTP form has not been sampled/);
});
