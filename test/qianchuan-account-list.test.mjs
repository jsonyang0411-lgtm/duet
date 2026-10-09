import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as accountList from '../src/commands/qianchuan/account-list.mjs';
import { DEFAULT_MAX_PAGES, PATHS, accountPage, accountRow, switchFlag } from '../src/commands/qianchuan/account-list.mjs';
import {
    CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, queryOf, raw, runWith,
} from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan account-list` (QC-01): the advertiser accounts the page header's account switcher lists. GRADE B — no answer of either request was ever captured, so the answers below are
// made-up objects of the shape the page's code reads (qc_vmok_module 770.4cd5186a.js: data { userAccountInfos, totalPages, totalCount, currentPage }; a row { id, advid?, name,
// advertiserRole | clueRole }; is-show-account-switch data { isShow }). Every id, name and number is invented; each field of a row has its own value.

const COMMANDS = { qianchuan: { 'account-list': accountList } };
const run = (argv, fake) => runWith(['qianchuan', 'account-list', ...argv], fake, COMMANDS);

const ME = CONTEXT.aavid; // the account this run acts as: 5550001
const row = (n, over = {}) => ({ id: String(5550000 + n), name: `测试账户${n}`, advertiserRole: 100, ...over });
const answer = (rows, { total = rows.length, page = 1, size = 10, asNumbers = false } = {}) => ({
    status_code: 0, message: 'success',
    data: {
        userAccountInfos: rows,
        totalPages: asNumbers ? Math.ceil(total / size) : String(Math.ceil(total / size)),
        totalCount: asNumbers ? total : String(total),
        currentPage: asNumbers ? page : String(page),
    },
});
const flag = (isShow) => ({ status_code: 0, message: 'success', data: { isShow } });
const both = (req) => (pathOf(req) === PATHS.switch ? flag(true) : answer([row(1)]));

test('the two requests are the header module\'s: the switch flag with the account alone, the list with the page\'s own keys in its own order (page, limit, keyword — empty when none)', async () => {
    const fake = fakeTransport(both);
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 2);
    const [a, b] = fake.sent;
    assert.deepEqual([a.method, pathOf(a), a.body], ['GET', PATHS.switch, null]);
    assert.deepEqual([...new URL(a.url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.deepEqual([b.method, pathOf(b), b.body], ['GET', PATHS.list, null]);
    assert.deepEqual([...new URL(b.url).searchParams], [['page', '1'], ['limit', '10'], ['keyword', ''], ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.deepEqual(PATHS, { switch: '/ad/api/v1/account/is-show-account-switch', list: '/ad/api/v1/account/user-list' });
    assertClosed(fake);
    const searched = fakeTransport(both);
    await run(['--keyword', '测试账户', '--page-size', '5', '--only', 'accounts'], searched);
    assert.equal(searched.sent.length, 1, '--only accounts asks for the list alone');
    assert.deepEqual([queryOf(searched.sent[0]).keyword, queryOf(searched.sent[0]).limit], ['测试账户', '5']);
    const flagOnly = fakeTransport(both);
    await run(['--only', 'switch'], flagOnly);
    assert.deepEqual(flagOnly.sent.map(pathOf), [PATHS.switch]);
});

test('the projection reads every field from its own place: the page\'s badge (advertiserRole || clueRole), the id the page switches to (advid || id), the current account, names from the enum only', async () => {
    const rows = [
        row(1), // the account this run acts as
        { id: '5550002', advid: '5550902', name: '测试账户乙', clueRole: 102 }, // advid differs from id; only a clueRole
        { id: '5550003', name: '测试账户丙', advertiserRole: 104, clueRole: 100 }, // both roles: the page shows advertiserRole
        { id: '5550004', advertiserRole: 999 }, // a role outside the enum keeps its number; no name
        { id: '5550005', name: '测试账户戊', advertiserRole: 0, clueRole: 102 }, // a role of 0 is no role: the page falls through to clueRole
        { id: '5550006', name: '', advertiserRole: null }, // nothing: no badge, an empty name reads as none
    ];
    const r = await run(['--only', 'accounts', '--page-size', '50'], fakeTransport(() => answer(rows)));
    assert.equal(r.code, 0, r.err);
    const accounts = r.json().accounts;
    assert.deepEqual(accounts.rows, [
        { id: '5550001', aavid: '5550001', name: '测试账户1', role: { source: 'advertiserRole', code: 100, name: 'zhiKe' }, current: true },
        { id: '5550002', aavid: '5550902', name: '测试账户乙', role: { source: 'clueRole', code: 102, name: 'xuKe' }, current: false },
        { id: '5550003', aavid: '5550003', name: '测试账户丙', role: { source: 'advertiserRole', code: 104, name: 'neiGuang' }, current: false },
        { id: '5550004', aavid: '5550004', name: null, role: { source: 'advertiserRole', code: 999, name: null }, current: false },
        { id: '5550005', aavid: '5550005', name: '测试账户戊', role: { source: 'clueRole', code: 102, name: 'xuKe' }, current: false },
        { id: '5550006', aavid: '5550006', name: null, role: null, current: false },
    ]);
    assert.deepEqual([accounts.total, accounts.returned, accounts.complete, accounts.empty, accounts.keyword], [6, 6, true, false, '']);
    assert.equal(r.json().evidence.grade, 'B');
    // the fixture tells its fields apart: no two fields of the special row share a value
    const special = rows[1];
    assert.equal(new Set(Object.values(special).map(String)).size, Object.keys(special).length);
    // counts may be numbers or strings of digits (the page reads them with Number())
    const numbers = await run(['--only', 'accounts'], fakeTransport(() => answer([row(1), row(2)], { asNumbers: true })));
    assert.deepEqual([numbers.code, numbers.json().accounts.returned, numbers.json().accounts.complete], [0, 2, true]);
    // current is judged against the account the run ACTS as (--aavid), never against a row position
    const other = await run(['--only', 'accounts', '--aavid', '5550002'], fakeTransport(() => answer([row(1), row(2)])));
    assert.deepEqual(other.json().accounts.rows.map((x) => x.current), [false, true]);
});

test('the switch flag: true, false, and an answer that does not say (null — unknown, not "no")', async () => {
    const seen = {};
    for (const [label, body] of [['yes', flag(true)], ['no', flag(false)], ['silent', { status_code: 0, message: 'ok', data: {} }]]) {
        const r = await run(['--only', 'switch'], fakeTransport(() => body));
        assert.equal(r.code, 0, r.err);
        seen[label] = r.json().switch.visible;
    }
    assert.deepEqual(seen, { yes: true, no: false, silent: null });
    assert.deepEqual(switchFlag(flag(true), 'x'), { visible: true });
    for (const bad of [{ status_code: 0, message: 'ok' }, flag('yes'), flag(1), { status_code: 0, message: 'ok', data: [] }]) {
        const fake = fakeTransport(() => bad);
        const r = await run(['--only', 'switch'], fake);
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, /SCHEMA_MISMATCH/);
        assertClosed(fake);
    }
});

test('a legitimately empty answer is a complete result with no rows — an empty list, or NO list, only when the platform\'s own count is 0', async () => {
    for (const data of [
        { userAccountInfos: [], totalPages: '0', totalCount: '0', currentPage: '1' },
        { userAccountInfos: [], totalPages: 0, totalCount: 0, currentPage: 0 },
        { totalPages: '0', totalCount: '0', currentPage: '0' },
        { userAccountInfos: null, totalPages: '0', totalCount: '0', currentPage: '1' },
    ]) {
        const r = await run(['--only', 'accounts'], fakeTransport(() => ({ status_code: 0, message: 'ok', data })));
        assert.equal(r.code, 0, `${JSON.stringify(data)}: ${r.err}`);
        assert.deepEqual([r.json().accounts.rows, r.json().accounts.total, r.json().accounts.complete, r.json().accounts.empty], [[], 0, true, true]);
    }
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never "no accounts": data, the three counts, the list, a row, an id, a name, a role, the page that came back', async () => {
    const mk = (data) => ({ status_code: 0, message: 'ok', data });
    const base = { userAccountInfos: [row(1)], totalPages: '1', totalCount: '1', currentPage: '1' };
    const without = (key) => { const d = { ...base }; delete d[key]; return mk(d); };
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data is a list': mk([]),
        'totalCount missing': without('totalCount'),
        'totalCount malformed': mk({ ...base, totalCount: 'many' }),
        'totalCount negative': mk({ ...base, totalCount: '-1' }),
        'totalCount is a fraction': mk({ ...base, totalCount: 1.5 }),
        'totalCount is null': mk({ ...base, totalCount: null }),
        'totalPages missing': without('totalPages'),
        'totalPages malformed': mk({ ...base, totalPages: 'x' }),
        'currentPage missing': without('currentPage'),
        'currentPage malformed': mk({ ...base, currentPage: '1st' }),
        'the page that came back is another one': mk({ ...base, currentPage: '2' }),
        'list missing although the count is 1': without('userAccountInfos'),
        'list is null although the count is 1': mk({ ...base, userAccountInfos: null }),
        'list is an object': mk({ ...base, userAccountInfos: {} }),
        'a row is text': mk({ ...base, userAccountInfos: ['5550001'] }),
        'a row is null': mk({ ...base, userAccountInfos: [null] }),
        'a row is a list': mk({ ...base, userAccountInfos: [[]] }),
        'a row is an empty object': mk({ ...base, userAccountInfos: [{}] }),
        'a row without an id': mk({ ...base, userAccountInfos: [{ advid: '5550901', name: '无编号' }] }),
        'an id that is not digits': mk({ ...base, userAccountInfos: [row(1, { id: 'abc' })] }),
        'an id that is a float': mk({ ...base, userAccountInfos: [row(1, { id: 5550001.5 })] }),
        'an advid that is not digits': mk({ ...base, userAccountInfos: [row(1, { advid: 'x1' })] }),
        'a name that is not text': mk({ ...base, userAccountInfos: [row(1, { name: 12 })] }),
        'a role that is text': mk({ ...base, userAccountInfos: [row(1, { advertiserRole: '100' })] }),
        'a role that is a fraction': mk({ ...base, userAccountInfos: [row(1, { advertiserRole: 100.5 })] }),
        'a clueRole that is an object': mk({ ...base, userAccountInfos: [row(1, { clueRole: {} })] }),
        'more rows than the count': mk({ ...base, userAccountInfos: [row(1), row(2)], totalCount: '1' }),
        'no rows on the first page although the platform counts some (an empty list beside a positive totalCount)': mk({ ...base, userAccountInfos: [], totalCount: '3' }),
    };
    for (const [label, body] of Object.entries(broken)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => body);
            const r = await run(['--only', 'accounts', ...extra], fake);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, label);
            assert.equal(r.out, '', label);
            assertClosed(fake, label);
        }
    }
    assert.deepEqual(accountPage(answer([row(1)]), 'x', { page: 1 }).list, [row(1)]);
    // an empty FIRST page beside a positive count contradicts itself: refused, never "no accounts" (empty: true beside total 3); a later page that is empty stays an honest incomplete read
    assert.throws(() => accountPage(answer([], { total: 3 }), 'x', { page: 1 }), /SCHEMA_MISMATCH.*"userAccountInfos" is an empty list although totalCount is 3/);
    assert.deepEqual(accountPage(answer([], { total: 3, page: 2 }), 'x', { page: 2 }), { list: [], total: 3 });
    assert.deepEqual(accountPage(answer([], { total: 0 }), 'x', { page: 1 }), { list: [], total: 0 });
    assert.equal(accountRow(row(1), 'x', { asked: ME }).current, true);
});

test('an id above 2^53 as a JSON number is refused (its digits are already lost): ID_PRECISION_LOST, exit 1, nothing returned', async () => {
    const body = '{"status_code":0,"message":"ok","data":{"userAccountInfos":[{"id":9300000000000001,"name":"x"}],"totalPages":"1","totalCount":"1","currentPage":"1"}}';
    const fake = fakeTransport(() => body);
    const r = await run(['--only', 'accounts'], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /ID_PRECISION_LOST/);
    assert.equal(r.out, '');
    assertClosed(fake);
});

test('--raw keeps the platform\'s rows untouched (fields the projection does not read included) and still checks the answer', async () => {
    const rows = [row(1, { avatar: 'a.png', extra: { k: 1 } }), row(2)];
    const r = await run(['--only', 'switch,accounts', '--raw'], fakeTransport((req) => (pathOf(req) === PATHS.switch ? flag(true) : answer(rows))));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().accounts.rows, rows);
    assert.deepEqual(r.json().switch, { raw: { isShow: true } });
});

test('paging: several pages of the platform\'s own count, a short page, --limit and --max-pages end it incomplete, a repeated first row is refused, and five pages are the default bound', async () => {
    const all = Array.from({ length: 95 }, (_, i) => row(i + 1));
    const handler = (req) => {
        const q = queryOf(req);
        const size = Number(q.limit);
        const page = Number(q.page);
        return answer(all.slice((page - 1) * size, page * size), { total: all.length, page, size });
    };
    const small = fakeTransport(handler);
    const r = await run(['--only', 'accounts', '--max-pages', '20'], small);
    assert.deepEqual([r.json().accounts.returned, r.json().accounts.complete, r.json().accounts.pages], [95, true, 10]);
    assert.deepEqual(small.sent.map((q) => queryOf(q).page), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    // the default stops at five pages — never every account of an agency login
    const dflt = fakeTransport(handler);
    const d = await run(['--only', 'accounts'], dflt);
    assert.equal(DEFAULT_MAX_PAGES, 5);
    assert.deepEqual([d.json().accounts.returned, d.json().accounts.complete, d.json().accounts.pages, dflt.sent.length], [50, false, 5, 5]);
    assert.equal(d.json().accounts.total, 95, 'the platform\'s own count is still shown');
    // --limit is honoured as given (it bounds the pages itself) and ends the read incomplete
    const limited = await run(['--only', 'accounts', '--limit', '25'], fakeTransport(handler));
    assert.deepEqual([limited.json().accounts.returned, limited.json().accounts.complete], [25, false]);
    const one = await run(['--only', 'accounts', '--max-pages', '1', '--page-size', '50'], fakeTransport(handler));
    assert.deepEqual([one.json().accounts.returned, one.json().accounts.complete], [50, false]);
    const repeating = await run(['--only', 'accounts'], fakeTransport(() => answer(all.slice(0, 10), { total: 95, page: 1 })));
    assert.equal(repeating.code, 1);
    assert.match(repeating.err, /same first row|page 2/);
    const short = await run(['--only', 'accounts'], fakeTransport((req) => (queryOf(req).page === '1' ? answer(all.slice(0, 4), { total: 95 }) : answer([], { total: 95, page: 2 }))));
    assert.deepEqual([short.code, short.json().accounts.returned, short.json().accounts.complete], [0, 4, false]);
    const twice = await run(['--only', 'accounts'], fakeTransport((req) => answer([all[0], all[1]], { total: 3, page: Number(queryOf(req).page) })));
    assert.equal(twice.code, 1, 'a page that opens with the same first row as an earlier one is refused');
});

test('a platform error passes through with its code and words; a login answer is 77; a wall is 76 and stops after one request', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    const r = await run([], refused);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*40003.*无权限/);
    assertClosed(refused);
    const login = fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }));
    assert.equal((await run([], login)).code, 77);
    assertClosed(login);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run([], wall)).code, 76);
    assert.equal(wall.sent.length, 1, 'a wall stops the run: the second section is not asked');
    assertClosed(wall);
});

test('usage errors come before any transport is made: unknown or empty --only (prototype keys included), a long keyword, bad paging, a bad account, an unknown option', async () => {
    for (const argv of [
        ['--only', 'nothing'], ['--only', ''], ['--only', 'constructor'], ['--only', '__proto__'], ['--only', 'toString'], ['--only', 'accounts,bogus'],
        ['--keyword', 'x'.repeat(101)], ['--page-size', '0'], ['--page-size', '51'], ['--page-size', 'x'], ['--limit', '0'], ['--max-pages', '0'], ['--max-pages', 'x'],
        ['--aavid', 'x1'], ['--bogus'], ['--transport', 'carrier-pigeon'],
    ]) {
        const fake = fakeTransport(both);
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
});

test('over HTTP the same requests go through fetch; an empty 200 is SCHEMA_MISMATCH with exactly ONE request (not "no accounts", not retried)', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(both);
    const r = await httpRun(['qianchuan', 'account-list', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [PATHS.switch, PATHS.list]);
    assert.equal(new URL(ok.calls[1].url).searchParams.get('limit'), '10');
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'account-list', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1);
});
