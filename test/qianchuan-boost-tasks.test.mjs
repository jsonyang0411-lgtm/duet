import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as boostTasks from '../src/commands/qianchuan/boost-tasks.mjs';
import { RAISE_TARGETS, projectEntry } from '../src/commands/qianchuan/boost-tasks.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';
import {
    A, AAVID, B, GFVERSION, LATEST_PATH, boostPlatform, freshBoost, historyEntry, makeBoostGo, pageFactory, raw, runCommand, sentTo,
} from './qianchuan-boost-helpers.mjs';

// `qianchuan boost-tasks` (QC-16, read only): the plan table's own 「一键起量」 data panel list (POST get-ad-lab-interfere-list) behind the real page transport. The request is the page's
// (index~30 @69519: the newest task first with PageSize 1 and no range, then that day with the day's range, PageSize 100); the answer is what the panel reads (data.InterfereInfos[{ StartTime, EndTime,
// Budget, RaiseTarget }], data.Pagination.TotalPage) — NEVER SEEN for a plan with a task. Every id and number here is made up.

const NAME = 'boost-tasks';
const go = makeBoostGo(boostTasks, NAME);
const DAY = '2026-09-20';
const at = (day, h, m, over = {}) => historyEntry({ StartTime: `${day} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`, EndTime: `${day} ${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`, ...over });
const bodies = (r) => sentTo(r, LATEST_PATH).map((s) => JSON.parse(s.body));

test('the help states the function, the units, what an empty result means and that nothing was verified on the wire', () => {
    const help = boostTasks.help;
    assert.match(help.split('\n')[0], /^dy qianchuan boost-tasks — the 起量任务 of one 全域推广 plan: start, end, extra budget \(read only\)$/);
    assert.match(help, /get-ad-lab-interfere-list/);
    assert.match(help, /budgetUnits \(1\/100000 yuan, digits\)/);
    assert.match(help, /An empty result means "the platform lists no 起量任务 for this plan \(on that day\)"/);
    assert.match(help, /EVIDENCE GRADE B/);
    assert.match(help, /no request of this command has been captured/);
    assert.match(help, /The HTTP form has\s+not been sampled/);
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

test('without --date the newest task is asked for first (PageSize 1, no range), then its start day is listed in full (PageSize 100, the day\'s range) — the page\'s own two requests', async () => {
    const state = freshBoost('ok', { history: { [A]: [at(DAY, 10, 0, { Budget: 12345000 }), at(DAY, 8, 30, { Budget: 5000000, RaiseTarget: 1 }), at('2026-09-19', 9, 0)] } });
    const r = await go(['--id', A], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(bodies(r), [
        { AdID: A, InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 1, PageSize: 1 } },
        { AdID: A, InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 1, PageSize: 100 }, StartTimeRange: { StartTime: `${DAY} 00:00:00`, EndTime: `${DAY} 23:59:59` } },
    ]);
    for (const s of r.factory.sent) {
        assert.equal(s.method, 'POST');
        assert.equal(s.path, '/ad/api/data/agw/uni/prom/get-ad-lab-interfere-list');
        assert.deepEqual(s.query, { aavid: AAVID, gfversion: GFVERSION }, 'the account in the query only');
        assert.ok(!s.body.includes(AAVID), 'and never in the body');
        assert.ok(!s.headers.some(([k]) => /^qc-/i.test(k)), 'a read carries no request-layer signature');
    }
    const res = r.json();
    assert.equal(res.day, DAY);
    assert.equal(res.returned, 2, 'the other day is not listed');
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.equal(res.rowShape, 'unverified');
    assert.deepEqual(res.newest, { startTime: `${DAY} 10:00:00`, endTime: `${DAY} 11:00:00`, budgetUnits: '12345000', budgetYuan: '123.45', raiseTarget: 0, raiseTargetName: 'UnKnow' });
    assert.deepEqual(res.rows[1], { startTime: `${DAY} 08:30:00`, endTime: `${DAY} 09:30:00`, budgetUnits: '5000000', budgetYuan: '50', raiseTarget: 1, raiseTargetName: 'LiveRoomBuy' });
});

test('with --date only that day is asked for (one request per page), and a plan that never had a task answers an empty list that is an empty list', async () => {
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
    const quiet = await go(['--id', A, '--date', '2026-08-01'], state);
    assert.deepEqual(quiet.json().rows, []);
    assert.equal(quiet.json().complete, true);
    assert.equal(quiet.json().rowShape, undefined, 'no rows: no row shape to be unsure about');
});

test('paging: a day of more than one page is read page after page up to the platform\'s own page count; --max-pages ends it as not complete', async () => {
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

test('a row the listing repeats is counted and the listing is not complete; a page that promises more and is empty is SCHEMA_MISMATCH', async () => {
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

test('--raw returns the entries exactly as the platform sent them', async () => {
    const entry = at(DAY, 10, 0, { Extra: 'kept', RaiseTarget: 2 });
    const r = await go(['--id', A, '--date', DAY, '--raw'], freshBoost('ok', { history: { [A]: [entry] } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [entry]);
    assert.equal(r.json().returned, 1);
});

test('the answer is checked against what the page reads: any other shape is SCHEMA_MISMATCH (exit 1, nothing on stdout), never "no tasks"', async () => {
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

test('a platform error passes through with its words; login words are 77; a wall is 76; one failed request is one failed request', async () => {
    const busy = await go(['--id', A], freshBoost('ok', { latest: 'error' }));
    assert.equal(busy.code, 1);
    assert.match(busy.err, /PLATFORM_ERROR.*40002.*数据服务繁忙/s);
    assert.equal(sentTo(busy, LATEST_PATH).length, 1, 'never retried');
    const login = await go(['--id', A], freshBoost('ok', { latestBroken: () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }) }));
    assert.equal(login.code, 77);
    const wall = await go(['--id', A], freshBoost('ok', { latestBroken: () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }) }));
    assert.equal(wall.code, 76);
    assert.equal(sentTo(wall, LATEST_PATH).length, 1);
});

test('the account: the tab holds none → a usage error before any request; --aavid overrides the tab and only the query carries it', async () => {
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
    assert.equal(given.factory.sent[0].query.aavid, '9300000000000002');
});

test('projectEntry keeps the platform\'s words for times, gives the budget in units and in yuan exactly, and names a target only when the front end has a name for it', () => {
    const e = (over) => ({ startTime: 's', endTime: 'e', budgetUnits: '100000', raiseTarget: null, ...over });
    assert.deepEqual(projectEntry(e()), { startTime: 's', endTime: 'e', budgetUnits: '100000', budgetYuan: '1', raiseTarget: null, raiseTargetName: null });
    assert.equal(projectEntry(e({ raiseTarget: 2 })).raiseTargetName, 'LiveRoomHeat');
    assert.equal(projectEntry(e({ raiseTarget: 0 })).raiseTargetName, 'UnKnow', 'a real 0 is a code with a name');
    assert.equal(projectEntry(e({ raiseTarget: 9 })).raiseTargetName, null, 'an unknown code stays a code');
    assert.equal(projectEntry(e({ budgetUnits: '99999999999000' })).budgetYuan, '999999999.99');
    assert.equal(projectEntry(e({ raiseTarget: '__proto__' })).raiseTargetName, null, 'never a prototype lookup');
});

test('over HTTP: the same POST through fetch — the same body, and an empty 200 is SCHEMA_MISMATCH after exactly ONE request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const extra = { commands: { qianchuan: { [NAME]: boostTasks } } };
    const seen = [];
    const posted = [];
    const handler = (make) => ({ url, init }) => {
        seen.push(`${init.method} ${url.pathname}`);
        if (url.pathname === '/getSecsdkCsrfToken') return new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } });
        return make(init, url);
    };
    const answer = () => ({ status_code: 0, message: 'success', data: { InterfereInfos: [], Pagination: { TotalPage: 0 } } });
    const ok = await runHttp(['qianchuan', NAME, '--id', A, '--date', DAY, '--transport', 'http', '--session-file', file], { fetch: fakeFetch(handler((init, url) => { posted.push([url.search, init.body]); return answer(); })), extra });
    assert.equal(ok.code, 0, ok.err);
    assert.ok(seen.includes('POST /ad/api/data/agw/uni/prom/get-ad-lab-interfere-list'));
    assert.equal(posted.length, 1);
    assert.deepEqual(JSON.parse(posted[0][1]), { AdID: A, InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 1, PageSize: 100 }, StartTimeRange: { StartTime: `${DAY} 00:00:00`, EndTime: `${DAY} 23:59:59` } });
    assert.match(posted[0][0], new RegExp(`aavid=${AAVID}`));
    assert.deepEqual(ok.json().rows, []);
    seen.length = 0;
    const empty = await runHttp(['qianchuan', NAME, '--id', A, '--date', DAY, '--transport', 'http', '--session-file', file], {
        fetch: fakeFetch(handler(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }))), extra,
    });
    assert.equal(empty.code, 1);
    assert.match(empty.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(seen.filter((x) => x.startsWith('POST')).length, 1, 'exactly one request, no retry');
    assert.equal(empty.out, '');
});
