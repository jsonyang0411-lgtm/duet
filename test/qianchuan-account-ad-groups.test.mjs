import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as accountAdGroups from '../src/commands/qianchuan/account-ad-groups.mjs';
import { CAPTURED, groupPage } from '../src/commands/qianchuan/account-ad-groups.mjs';
import {
    CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, queryOf, raw, runWith,
} from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan account-ad-groups` (QC-18, 计划组): the creation form's group picker. Only an EMPTY answer was ever captured (structure: data { campaignInfos [], campaignStatsMap {},
// pagination { page, pageSize, totalPage, totalNum "<n>" } }), so the rows below are made-up objects that only prove "returned as sent".

const COMMANDS = { qianchuan: { 'account-ad-groups': accountAdGroups } };
const PATH = '/ad/api/creation/v1/ad/search-ad-group';
const row = (n) => ({ someField: `group-${n}`, nested: { flag: n % 2 === 0, n } });
const answer = (rows, { total = rows.length, page = 1, pageSize = 20, stats = {} } = {}) => ({
    status_code: 0, message: 'success', data: { campaignInfos: rows, campaignStatsMap: stats, pagination: { page, pageSize, totalPage: Math.ceil(total / pageSize), totalNum: String(total) } },
});
const run = (argv, fake) => runWith(['qianchuan', 'account-ad-groups', ...argv], fake, COMMANDS);

test('the request is the creation page\'s captured one: the captured combination (推直播间, FEED, no scene), the page\'s own key order, page size 20, an empty keyword', async () => {
    const fake = fakeTransport(() => answer([]));
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(pathOf(req), PATH);
    assert.deepEqual([...new URL(req.url).searchParams], [
        ['marGoal', '2'], ['campaignType', '1'], ['campaignScene', '0'], ['page', '1'], ['pageSize', '20'], ['keyword', ''], ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion],
    ]);
    assert.equal(req.body, null);
    assert.deepEqual(CAPTURED, { marGoal: '2', campaignType: '1', campaignScene: '0' });
    assert.deepEqual(r.json().scope, { goal: 'live (marGoal 2)', campaignType: 'FEED (1)', campaignScene: 0 });
    assertClosed(fake);
    const searched = fakeTransport(() => answer([]));
    await run(['--keyword', '测试组', '--page-size', '5'], searched);
    assert.deepEqual([queryOf(searched.sent[0]).keyword, queryOf(searched.sent[0]).pageSize], ['测试组', '5']);
});

test('the empty answer is a complete result with no rows; rows come back exactly as sent and the result says their shape is unverified', async () => {
    const empty = await run([], fakeTransport(() => answer([])));
    assert.deepEqual([empty.code, empty.json().rows, empty.json().total, empty.json().complete, empty.json().empty, empty.json().rowShape], [0, [], 0, true, true, undefined]);
    const rows = [row(1), row(2), row(3)];
    const r = await run([], fakeTransport(() => answer(rows, { stats: { a: 1, b: 2 } })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().rowShape, r.json().statsEntries], [3, 3, true, 'unverified', 2]);
    assert.match(r.json().evidence.grade, /empty answer captured/);
});

test('paging: several pages of the platform\'s own count, --limit and --max-pages end it incomplete, a repeated first row is refused, a short page does not end it while the count says more', async () => {
    const all = Array.from({ length: 45 }, (_, i) => row(i));
    const handler = (req) => {
        const q = queryOf(req);
        const size = Number(q.pageSize);
        return answer(all.slice((Number(q.page) - 1) * size, Number(q.page) * size), { total: all.length, page: Number(q.page), pageSize: size });
    };
    const fake = fakeTransport(handler);
    const r = await run([], fake);
    assert.deepEqual([r.json().returned, r.json().complete, r.json().pages], [45, true, 3]);
    assert.deepEqual(fake.sent.map((q) => queryOf(q).page), ['1', '2', '3']);
    assert.deepEqual((await run(['--limit', '25'], fakeTransport(handler))).json().returned, 25);
    assert.equal((await run(['--limit', '25'], fakeTransport(handler))).json().complete, false);
    assert.deepEqual([(await run(['--max-pages', '1'], fakeTransport(handler))).json().complete], [false]);
    const repeating = await run([], fakeTransport(() => answer(all.slice(0, 20), { total: 45 })));
    assert.equal(repeating.code, 1);
    assert.match(repeating.err, /same first row/);
    const short = await run([], fakeTransport((req) => (queryOf(req).page === '1' ? answer(all.slice(0, 4), { total: 45 }) : answer([], { total: 45 }))));
    assert.deepEqual([short.code, short.json().returned, short.json().complete], [0, 4, false]);
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never "no groups"', async () => {
    const mk = (data) => ({ status_code: 0, message: 'ok', data });
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data is a list': mk([]),
        'list missing': mk({ campaignStatsMap: {}, pagination: { totalNum: '0' } }),
        'list is null': mk({ campaignInfos: null, campaignStatsMap: {}, pagination: { totalNum: '0' } }),
        'list is an object': mk({ campaignInfos: {}, campaignStatsMap: {}, pagination: { totalNum: '0' } }),
        'a row is text': mk({ campaignInfos: ['x'], campaignStatsMap: {}, pagination: { totalNum: '1' } }),
        'a row is null': mk({ campaignInfos: [null], campaignStatsMap: {}, pagination: { totalNum: '1' } }),
        'a row is an empty object': mk({ campaignInfos: [{}], campaignStatsMap: {}, pagination: { totalNum: '1' } }),
        'stats map missing': mk({ campaignInfos: [], pagination: { totalNum: '0' } }),
        'stats map is a list': mk({ campaignInfos: [], campaignStatsMap: [], pagination: { totalNum: '0' } }),
        'pagination missing': mk({ campaignInfos: [], campaignStatsMap: {} }),
        'totalNum missing': mk({ campaignInfos: [], campaignStatsMap: {}, pagination: { page: 1 } }),
        'totalNum malformed': mk({ campaignInfos: [], campaignStatsMap: {}, pagination: { totalNum: 'some' } }),
        'totalNum negative': mk({ campaignInfos: [], campaignStatsMap: {}, pagination: { totalNum: '-2' } }),
        'more rows than the count': mk({ campaignInfos: [row(1), row(2)], campaignStatsMap: {}, pagination: { totalNum: '1' } }),
        'no rows on the first page although the platform counts some (an empty list beside a positive totalNum)': mk({ campaignInfos: [], campaignStatsMap: {}, pagination: { totalNum: '5' } }),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await run([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
    }
    assert.deepEqual(groupPage(answer([row(1)]), 'x').list, [row(1)]);
    // an empty FIRST page beside a positive count contradicts itself: refused, never "no groups" (empty: true beside total 5); a later page that is empty stays an honest incomplete read
    assert.throws(() => groupPage(answer([], { total: 5 }), 'x'), /SCHEMA_MISMATCH.*"campaignInfos" is an empty list although totalNum is 5/);
    assert.throws(() => groupPage(answer([], { total: 5 }), 'x', { page: 1 }), /SCHEMA_MISMATCH/);
    assert.deepEqual(groupPage(answer([], { total: 5 }), 'x', { page: 2 }).list, []);
    assert.deepEqual(groupPage(answer([], { total: 0 }), 'x').list, []);
});

test('a platform error passes through with its code and words; a login answer is 77; a wall is 76 and stops; usage errors come before any transport', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    assert.match((await run([], refused)).err, /PLATFORM_ERROR.*40003.*无权限/);
    assertClosed(refused);
    assert.equal((await run([], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run([], wall)).code, 76);
    assert.equal(wall.sent.length, 1);
    for (const argv of [['--keyword', 'x'.repeat(101)], ['--page-size', '0'], ['--page-size', '51'], ['--limit', '0'], ['--max-pages', 'x'], ['--aavid', 'x1'], ['--goal', 'product'], ['--bogus']]) {
        const fake = fakeTransport(() => answer([]));
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
});

test('over HTTP the same request goes through fetch; an empty 200 is SCHEMA_MISMATCH with exactly ONE request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => answer([]));
    const r = await httpRun(['qianchuan', 'account-ad-groups', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    assert.equal(new URL(ok.calls[0].url).pathname, PATH);
    assert.equal(new URL(ok.calls[0].url).searchParams.get('marGoal'), '2');
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'account-ad-groups', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1);
});
