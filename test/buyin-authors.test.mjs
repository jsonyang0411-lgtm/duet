import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as authorsRank from '../src/commands/buyin/authors-rank.mjs';
import * as peerShops from '../src/commands/buyin/peer-shops.mjs';
import * as peerCategories from '../src/commands/buyin/peer-categories.mjs';
import * as institutions from '../src/commands/buyin/institutions.mjs';
import * as authorsSearch from '../src/commands/buyin/authors-search.mjs';
import * as authorsLive from '../src/commands/buyin/authors-live.mjs';
import * as authorsSquare from '../src/commands/buyin/authors-square.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// 百应 part B, finding talents: 达人榜 (authors-rank), 同行店铺 (peer-shops), 机构 (institutions), the creator feeds (authors-search,
// authors-live, authors-square). All values below are made up; the shapes are the ones the
// 2026-09-28 page captures showed. These commands are not registered in SITE_COMMANDS by their own tests: io.commands
// runs the modules through the real dispatch (the same way a registered command runs).

const COMMANDS = {
    buyin: {
        'authors-rank': authorsRank, 'peer-shops': peerShops, 'peer-categories': peerCategories, institutions, 'authors-search': authorsSearch, 'authors-live': authorsLive, 'authors-square': authorsSquare,
    },
};

/**
 * A page transport that answers from a handler and records what was asked, how many transports the command made (`made`: a
 * usage error must come before makeTransport, which opens a background tab in the real page transport) and how many of them it
 * closed (`closed`: a command that forgets close() leaks the CDP connection, or the HTTP ledger, on every run).
 */
function fakeTransport(handler) {
    const sent = [];
    const fake = { sent, made: 0, closed: 0 };
    fake.make = () => {
        fake.made += 1;
        let closed = false;
        return {
            kind: 'page',
            async request(req) {
                sent.push(req);
                const out = handler(req, sent.length);
                const text = typeof out === 'string' ? out : JSON.stringify(out);
                return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
            },
            async evaluate() { return {}; },
            close() {
                if (!closed) {
                    closed = true;
                    fake.closed += 1;
                }
            },
        };
    };
    return fake;
}

async function run(argv, fake, extra = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS, ...extra,
    });
    // Whatever the run ended in (a result, a changed answer, a platform error, a login answer), every transport it made was closed.
    if (fake) assert.equal(fake.closed, fake.made, `every transport a command makes is closed (${argv.join(' ')})`);
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

/** A usage error is raised before anything is sent, and before a transport is even made. */
const assertNothingStarted = (fake, label) => {
    assert.equal(fake.sent.length, 0, `${label}: nothing was sent`);
    assert.equal(fake.made, 0, `${label}: no transport was made (usage errors come before makeTransport)`);
};

const flat = (text) => text.replace(/\s+/g, ' '); // help text is wrapped; compare it as running text
const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const p = (req) => new URL(req.url).pathname;

// ---- authors-rank ----------------------------------------------------------------------------------------------

// The uid is a per-request opaque token in the real answers, so the fixtures make it different on every call.
let token = 0;
const RANK_DIFFS = { 1: -5, 2: 0, 3: 7 };
const rankRow = (rank, extra = {}) => ({
    rank, rank_diff: RANK_DIFFS[rank] ?? 1, rank_freq: 2, rank_score: 900 - rank, uid: `TESTTOKEN-${rank}-${(token += 1)}`, nickname: `测试达人${rank}`,
    avatar: 'https://example.invalid/avatar.png', fans_num: 10000 + rank, indus_cate: ['测试类目'], institution: rank === 2 ? '测试机构' : '', is_bind_plaza: rank !== 3, ...extra,
});
const rankAnswer = (rows, { total = 200 } = {}) => ({
    st: 0, code: 0, msg: '', log_id: 'testlog',
    data: { rank_date: '2026-09-27', update_time: '2026-09-27', start_time: '2026-08-29', end_time: '2026-09-27', total_num: total, list: rows },
});

test('authors-rank: sends the ranking page\'s request and projects the rows (no avatar; the uid token is passed on)', async () => {
    const fake = fakeTransport(() => rankAnswer([rankRow(1), rankRow(2), rankRow(3)], { total: 3 }));
    const r = await run(['buyin', 'authors-rank'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const [req] = fake.sent;
    assert.equal(req.method, 'GET');
    assert.equal(p(req), '/square_pc_api/rank/author/list');
    assert.deepEqual(q(req), { rank_type: '1', date_type: '2', rank_date: '', page_size: '20', page_no: '1' });
    assert.equal(req.body, null);
    const res = r.json();
    assert.equal(res.command, 'authors-rank');
    assert.equal(res.rankType, 1);
    assert.equal(res.dateType, 2);
    assert.deepEqual(res.board, { rankDate: '2026-09-27', updateTime: '2026-09-27', startTime: '2026-08-29', endTime: '2026-09-27' });
    assert.equal(res.total, 3);
    assert.equal(res.returned, 3);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.deepEqual(Object.keys(res.rows[0]).sort(), ['authorUid', 'fansNum', 'industries', 'institution', 'isBindPlaza', 'nickname', 'rank', 'rankDiff', 'rankFreq', 'rankScore']);
    assert.deepEqual({ ...res.rows[1], authorUid: 'x' }, {
        rank: 2, rankDiff: 0, rankFreq: 2, rankScore: 898, authorUid: 'x', nickname: '测试达人2', fansNum: 10002,
        industries: ['测试类目'], institution: '测试机构', isBindPlaza: true,
    });
    assert.match(res.rows[0].authorUid, /^TESTTOKEN-1-/);
    assert.deepEqual(res.rows.map((x) => x.rankDiff), [-5, 0, 7], 'the sign is passed on and a real 0 stays 0');
    assert.equal(res.rows[2].isBindPlaza, false, 'a false stays false');
    assert.equal(res.rows[0].institution, '', 'no institution is the platform\'s empty string, kept as sent');
    assert.doesNotMatch(r.out, /avatar/);
});

test('authors-rank: --rank-type 5 is the only other type sent; the request keeps the ranking page\'s other fields', async () => {
    const fake = fakeTransport(() => rankAnswer([rankRow(1)], { total: 1 }));
    const r = await run(['buyin', 'authors-rank', '--rank-type', '5'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(q(fake.sent[0]), { rank_type: '5', date_type: '2', rank_date: '', page_size: '20', page_no: '1' });
    assert.equal(r.json().rankType, 5);
});

test('authors-rank: a board that really answers an empty list is an empty result, with its date and total', async () => {
    const fake = fakeTransport(() => rankAnswer([], { total: 0 }));
    const r = await run(['buyin', 'authors-rank'], fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.rows, []);
    assert.equal(res.total, 0);
    assert.equal(res.returned, 0);
    assert.equal(res.complete, true);
    assert.equal(res.board.rankDate, '2026-09-27');
    assert.equal(fake.sent.length, 1);
});

test('authors-rank: a changed answer is SCHEMA_MISMATCH (exit 1) and prints no result, never an empty board', async () => {
    const good = rankAnswer([rankRow(1)], { total: 1 });
    const broken = {
        'list missing': (a) => { delete a.data.list; },
        'list null': (a) => { a.data.list = null; },
        'list is an object': (a) => { a.data.list = { 0: rankRow(1) }; },
        'row without rank': (a) => { delete a.data.list[0].rank; },
        'row without uid': (a) => { a.data.list[0].uid = ''; },
        'row is not an object': (a) => { a.data.list[0] = 'x'; },
        'uid is an object': (a) => { a.data.list[0].uid = { token: 'x' }; },
        'uid is a list': (a) => { a.data.list[0].uid = ['x']; },
        'uid is a number': (a) => { a.data.list[0].uid = 12345; },
        'rank is text': (a) => { a.data.list[0].rank = '1'; },
        'rank is a fraction': (a) => { a.data.list[0].rank = 1.5; },
        'rank is an object': (a) => { a.data.list[0].rank = { n: 1 }; },
        'total missing': (a) => { delete a.data.total_num; },
        'total is text': (a) => { a.data.total_num = 'many'; },
        'total is negative': (a) => { a.data.total_num = -1; },
        'total is smaller than the rows of the same answer': (a) => { a.data.total_num = 0; },
        'data missing': (a) => { delete a.data; },
        'data is a list': (a) => { a.data = []; },
    };
    for (const [label, mutate] of Object.entries(broken)) {
        const answer = structuredClone(good);
        mutate(answer);
        const r = await run(['buyin', 'authors-rank'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', `${label}: nothing is printed as a result`);
    }
    const html = await run(['buyin', 'authors-rank'], fakeTransport(() => '<html>busy</html>'));
    assert.equal(html.code, 1);
    assert.match(html.err, /SCHEMA_MISMATCH/);
    const empty = await run(['buyin', 'authors-rank'], fakeTransport(() => ''));
    assert.equal(empty.code, 1);
    assert.match(empty.err, /SCHEMA_MISMATCH.*empty 200 is how 百应 answers a request without the page signature/);
});

test('authors-rank: a total smaller than the rows of the same answer is refused (it would end the read at page 1 and call it complete)', async () => {
    const fake = fakeTransport(() => rankAnswer([rankRow(1), rankRow(2), rankRow(3)], { total: 2 }));
    const r = await run(['buyin', 'authors-rank'], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*the answer holds 3 rows but reports a total of 2/);
    assert.equal(r.out, '');
    assert.equal(fake.sent.length, 1);
    // A total equal to the rows is an ordinary answer: the boundary is "more rows than the total", not "as many".
    const ok = await run(['buyin', 'authors-rank'], fakeTransport(() => rankAnswer([rankRow(1), rankRow(2)], { total: 2 })));
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().complete, true);
});

test('authors-rank: a key field of the wrong kind is refused, and the message names the kind and the row, never the value', async () => {
    const cases = [
        [{ uid: { secret: 'TESTTOKEN-SECRET-A' } }, /row 0 has "uid" as an object, not a text/],
        [{ uid: 987654321 }, /row 0 has "uid" as a number, not a text/],
        [{ rank: 'TESTTOKEN-SECRET-B' }, /row 0 has "rank" as a string, not a whole number/],
    ];
    for (const [extra, expected] of cases) {
        const r = await run(['buyin', 'authors-rank'], fakeTransport(() => rankAnswer([rankRow(1, extra)], { total: 1 })));
        assert.equal(r.code, 1);
        assert.match(r.err, expected);
        assert.doesNotMatch(r.err + r.out, /SECRET|987654321/, 'a value never reaches the message');
        assert.equal(r.out, '');
    }
});

test('authors-rank: a platform business error keeps its code and words (exit 1); a login answer is exit 77', async () => {
    const busy = await run(['buyin', 'authors-rank'], fakeTransport(() => ({ st: 5012, code: 5012, msg: '榜单暂不可用', data: null })));
    assert.equal(busy.code, 1);
    assert.match(busy.err, /PLATFORM_ERROR.*code 5012 — 榜单暂不可用/);
    const login = await run(['buyin', 'authors-rank'], fakeTransport(() => ({ code: 4001, st: 4001, msg: '登录信息已失效，请重新登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    assert.match(login.err, /Log in to 巨量百应/);
});

test('authors-rank: numbered pages from 1, a short last page ends the read at the total, ids come once', async () => {
    const fake = fakeTransport((req) => {
        const page = Number(q(req).page_no);
        const size = Number(q(req).page_size);
        const from = (page - 1) * size;
        const rows = [];
        for (let i = from + 1; i <= Math.min(from + size, 5); i += 1) rows.push(rankRow(i));
        return rankAnswer(rows, { total: 5 });
    });
    const r = await run(['buyin', 'authors-rank', '--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => `${q(x).page_no}/${q(x).page_size}`), ['1/2', '2/2', '3/2']);
    const res = r.json();
    assert.deepEqual(res.rows.map((x) => x.rank), [1, 2, 3, 4, 5]);
    assert.equal(res.total, 5);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 3);
});

test('authors-rank: --limit and --max-pages end the read early and the result says it is not complete', async () => {
    const answer = (req) => {
        const page = Number(q(req).page_no);
        return rankAnswer([rankRow(page * 2 - 1), rankRow(page * 2)], { total: 200 });
    };
    const limited = fakeTransport(answer);
    const a = await run(['buyin', 'authors-rank', '--page-size', '2', '--limit', '3'], limited);
    assert.equal(a.code, 0, a.err);
    assert.equal(limited.sent.length, 2, 'two requests are enough for 3 rows of 2');
    assert.deepEqual(a.json().rows.map((x) => x.rank), [1, 2, 3]);
    assert.equal(a.json().returned, 3);
    assert.equal(a.json().complete, false);
    assert.equal(a.json().total, 200);
    const capped = fakeTransport(answer);
    const b = await run(['buyin', 'authors-rank', '--page-size', '2', '--max-pages', '3'], capped);
    assert.equal(capped.sent.length, 3);
    assert.equal(b.json().returned, 6);
    assert.equal(b.json().complete, false);
    // Without --max-pages a bare run is at most 5 requests here (a public board of 200 is not read whole by default).
    const bare = fakeTransport(answer);
    const c = await run(['buyin', 'authors-rank', '--page-size', '2'], bare);
    assert.equal(bare.sent.length, 5);
    assert.equal(c.json().complete, false);
});

test('authors-rank: a platform that ignores page_no repeats the first ranks — refused although every uid token is new', async () => {
    const fake = fakeTransport(() => rankAnswer([rankRow(1), rankRow(2)], { total: 200 }));
    const r = await run(['buyin', 'authors-rank', '--page-size', '2'], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*page 2 opens with the same first row as page 1.*not being honoured/);
    assert.equal(fake.sent.length, 2, 'the second request is the last one');
    assert.equal(r.out, '');
});

test('authors-rank: overlapping pages are listed as duplicate ranks and the read is not complete', async () => {
    const fake = fakeTransport((req) => rankAnswer(Number(q(req).page_no) === 1 ? [rankRow(1), rankRow(2)] : [rankRow(3), rankRow(2)], { total: 4 }));
    const r = await run(['buyin', 'authors-rank', '--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().duplicateIds, ['2']);
    assert.equal(r.json().complete, false);
    assert.equal(r.json().returned, 4);
});

test('authors-rank: usage errors are raised before anything is sent or opened', async () => {
    const cases = [
        ['--rank-type', '2'], ['--rank-type', 'goods'], ['--rank-type', ''], ['--rank-type', 'toString'], ['--rank-type', '01'], ['--page-size', '21'], ['--page-size', '0'], ['--limit', '0'],
        ['--max-pages', '-1'], ['--transport', 'carrier-pigeon'], ['--session-file', '/nowhere/session.json'], ['--nope'],
    ];
    for (const extra of cases) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['buyin', 'authors-rank', ...extra], fake);
        assert.equal(r.code, 2, extra.join(' '));
        assertNothingStarted(fake, extra.join(' '));
    }
    const rankErr = await run(['buyin', 'authors-rank', '--rank-type', '3'], fakeTransport(() => ''));
    assert.match(rankErr.err, /--rank-type must be 1 or 5/);
});

test('authors-rank: --raw keeps every field the platform sent', async () => {
    const rows = [rankRow(1, { extra_field: 'kept' })];
    const fake = fakeTransport(() => rankAnswer(rows, { total: 1 }));
    const r = await run(['buyin', 'authors-rank', '--raw'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    assert.equal(r.json().board.rankDate, '2026-09-27');
});

test('authors-rank: help states the enumerations that were seen and what was not verified', () => {
    assert.ok(authorsRank.help.startsWith('dy buyin authors-rank — '));
    assert.match(authorsRank.help.split('\n')[0], / \(read only\)$/);
    assert.match(flat(authorsRank.help), /--transport <t>/);
    assert.match(flat(authorsRank.help), /empty result means/);
    assert.match(flat(authorsRank.help), /--page-size <n> rows per request \(default 20, at most 20/);
    assert.match(flat(authorsRank.help), /--max-pages <n> stop after this many requests \(default 5\)/);
    assert.doesNotMatch(flat(authorsRank.help), /default 50/, 'the shared LIST_HELP line says 50 pages; this command\'s default is 5');
    assert.match(flat(authorsRank.help), /not verified|were not seen/);
});

test('authors-rank over HTTP: the same request through fetch with the session\'s cookies; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(() => rankAnswer([rankRow(1)], { total: 1 }));
    const ok = await runHttp(['buyin', 'authors-rank', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const call = fetch.calls[0];
    assert.equal(call.method, 'GET');
    const url = new URL(call.url);
    assert.equal(url.origin + url.pathname, 'https://buyin.jinritemai.com/square_pc_api/rank/author/list');
    assert.deepEqual(Object.fromEntries(url.searchParams), { rank_type: '1', date_type: '2', rank_date: '', page_size: '20', page_no: '1' });
    assert.equal(call.headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
    assert.equal(ok.json().transport.kind, 'http');
    assert.equal(ok.json().transport.pageSignature, false);
    assert.doesNotMatch(ok.out + ok.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);

    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', 'authors-rank', '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(r.err, /--transport page/);
    assert.equal(blank.calls.length, 1, 'no retry');
    assert.equal(r.out, '');
});

// ---- peer-shops ------------------------------------------------------------------------------------------------

const shop = (n, extra = {}) => ({
    shop_id: 0, sec_shop_id: `TESTSEC-${n}-${(token += 1)}`, name: `测试店铺${n}`, avatar: 'https://example.invalid/shop.png', main_cate: ['测试类目'],
    is_flag_ship: n === 2, sale: { status: 0, low: 1000000, high: 2500000, value: 0 }, sale_settle: { status: 0, low: 30000000 - n, high: n === 1 ? 0 : 40000000, value: 0 },
    author_num: 100 + n, promotion_num: 200 + n, collect_status: 0, ...extra,
});
const peerAnswer = (rows, { total = 2000, hasMore = true } = {}) => ({
    st: 0, code: 0, msg: '', log_id: 'testlog', data: { shop_list: rows, total_count: total, has_more: hasMore, log_id: 'testlog' },
});
const cateAnswer = (shopCate = [{ id: 7, label: '测试类目', value: 0 }]) => ({
    st: 0, code: 0, msg: '', log_id: 'testlog',
    data: { main_cate: [{ id: 7, label: '测试类目', value: 7 }], first_cate: { 7: [{ id: 701, label: '测试子类', value: 701 }] }, shop_cate: shopCate },
});
/** Answers the category lookup with `cate` and every list request with `list(req, page)`. */
const peerTransport = (list, cate = cateAnswer()) => fakeTransport((req) => (p(req).endsWith('/commonMainCate') ? cate : list(req, Number(q(req).page_no))));

test('peer-shops: asks the page\'s category lookup first, then the list of the shop\'s own category, sorted as the page sorts', async () => {
    const fake = peerTransport(() => peerAnswer([shop(1), shop(2), shop(3)], { hasMore: false, total: 3 }));
    const r = await run(['buyin', 'peer-shops'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 2);
    const [lookup, list] = fake.sent;
    assert.equal(lookup.method, 'GET');
    assert.equal(p(lookup), '/square_pc_api/peer/commonMainCate');
    assert.deepEqual(q(lookup), { scene: '0' });
    assert.equal(list.method, 'GET');
    assert.equal(p(list), '/square_pc_api/peer/shopPeerList');
    assert.deepEqual(q(list), {
        page_no: '1', page_size: '20', query: '', log_id: '', main_cate: '7', first_cate: '', sort_field: 'sale_settle', sort_type: '1',
    });
    const res = r.json();
    assert.deepEqual(res.mainCate, { value: '7', source: 'shop category' });
    assert.deepEqual(res.sort, { field: 'sale_settle', type: 1, order: 'descending' });
    assert.equal(res.total, 3);
    assert.equal(res.complete, true);
    assert.deepEqual(Object.keys(res.rows[0]).sort(), ['authorNum', 'collectStatus', 'isFlagShip', 'mainCate', 'name', 'promotionNum', 'sale30d', 'saleSettle30d', 'secShopId', 'shopId']);
    assert.deepEqual({ ...res.rows[0], secShopId: 'x' }, {
        secShopId: 'x', shopId: 0, name: '测试店铺1', mainCate: ['测试类目'], isFlagShip: false,
        sale30d: { status: 0, statusName: 'NORMAL', low: 1000000, high: 2500000 },
        saleSettle30d: { status: 0, statusName: 'NORMAL', low: 29999999, high: 0 },
        authorNum: 101, promotionNum: 201, collectStatus: 0,
    });
    assert.equal(res.rows[1].isFlagShip, true);
    assert.doesNotMatch(r.out, /avatar/);
});

test('peer-shops: --main-cate skips the lookup; "all" sends an empty main_cate; --first-cate and --query go out as given', async () => {
    const fake = peerTransport(() => peerAnswer([shop(1)], { hasMore: false, total: 1 }));
    const a = await run(['buyin', 'peer-shops', '--main-cate', '12', '--first-cate', '1201', '--query', '测试关键词'], fake);
    assert.equal(a.code, 0, a.err);
    assert.equal(fake.sent.length, 1, 'no lookup');
    assert.deepEqual(q(fake.sent[0]), {
        page_no: '1', page_size: '20', query: '测试关键词', log_id: '', main_cate: '12', first_cate: '1201', sort_field: 'sale_settle', sort_type: '1',
    });
    assert.deepEqual(a.json().mainCate, { value: '12', source: 'option' });
    assert.equal(a.json().firstCate, '1201');
    assert.equal(a.json().query, '测试关键词');
    const all = peerTransport(() => peerAnswer([], { hasMore: false, total: 0 }));
    const b = await run(['buyin', 'peer-shops', '--main-cate', 'all'], all);
    assert.equal(b.code, 0, b.err);
    assert.equal(all.sent.length, 1);
    assert.equal(q(all.sent[0]).main_cate, '');
});

test('peer-shops: a shop with no own category (an empty shop_cate) asks all categories, and says so', async () => {
    const fake = peerTransport(() => peerAnswer([shop(1)], { hasMore: false, total: 1 }), cateAnswer([]));
    const r = await run(['buyin', 'peer-shops'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(q(fake.sent[1]).main_cate, '');
    assert.match(r.json().mainCate.source, /^none/);
});

test('peer-shops: a short page does not end the read while has_more is true; has_more false does, even on a full page', async () => {
    const fake = peerTransport((req, page) => (page === 1 ? peerAnswer([shop(1), shop(2), shop(3)]) : peerAnswer([shop(4), shop(5), shop(6), shop(7)], { hasMore: false })));
    const r = await run(['buyin', 'peer-shops', '--main-cate', '7', '--page-size', '4'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => q(x).page_no), ['1', '2'], 'page 1 held 3 of 4 rows and has_more was true');
    const res = r.json();
    assert.equal(res.returned, 7);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 2);
    assert.equal(res.total, 2000, 'the platform\'s own total_count is reported as it is and does not decide completeness');
});

test('peer-shops: --limit and --max-pages end the read early and the result says it is not complete', async () => {
    const list = (req, page) => peerAnswer([shop(page * 10 + 1), shop(page * 10 + 2)]);
    const a = peerTransport(list);
    const limited = await run(['buyin', 'peer-shops', '--main-cate', '7', '--page-size', '2', '--limit', '3'], a);
    assert.equal(a.sent.length, 2);
    assert.equal(limited.json().returned, 3);
    assert.equal(limited.json().complete, false);
    const b = peerTransport(list);
    const capped = await run(['buyin', 'peer-shops', '--main-cate', '7', '--page-size', '2', '--max-pages', '3'], b);
    assert.equal(b.sent.length, 3);
    assert.equal(capped.json().returned, 6);
    assert.equal(capped.json().complete, false);
    const c = peerTransport(list);
    await run(['buyin', 'peer-shops', '--main-cate', '7', '--page-size', '2'], c);
    assert.equal(c.sent.length, 5, 'a bare run is at most 5 list requests');
});

test('peer-shops: a listing that really is empty is an empty result; has_more true on an empty page stops the read and is not complete', async () => {
    const empty = peerTransport(() => peerAnswer([], { hasMore: false, total: 0 }));
    const a = await run(['buyin', 'peer-shops', '--main-cate', '7'], empty);
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(a.json().rows, []);
    assert.equal(a.json().complete, true);
    assert.equal(a.json().total, 0);
    const odd = peerTransport((req, page) => (page === 1 ? peerAnswer([shop(1), shop(2)]) : peerAnswer([], { hasMore: true })));
    const b = await run(['buyin', 'peer-shops', '--main-cate', '7', '--page-size', '2'], odd);
    assert.equal(b.code, 0, b.err);
    assert.equal(odd.sent.length, 2, 'the read does not go on forever');
    assert.equal(b.json().returned, 2);
    assert.equal(b.json().complete, false);
    assert.match(b.json().stopped, /page 2 was empty although the platform said there is more/);
});

test('peer-shops: a platform that ignores page_no is refused although every token is new; an overlapping row is listed as a duplicate', async () => {
    const same = peerTransport(() => peerAnswer([shop(1), shop(2)]));
    const a = await run(['buyin', 'peer-shops', '--main-cate', '7', '--page-size', '2'], same);
    assert.equal(a.code, 1);
    assert.match(a.err, /SCHEMA_MISMATCH.*page 2 opens with the same first row as page 1/);
    assert.equal(a.out, '');
    const overlap = peerTransport((req, page) => (page === 1 ? peerAnswer([shop(1), shop(2)]) : peerAnswer([shop(3), shop(2)], { hasMore: false })));
    const b = await run(['buyin', 'peer-shops', '--main-cate', '7', '--page-size', '2'], overlap);
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().duplicateIds, ['测试店铺2|102|202']);
    assert.equal(b.json().complete, false);
});

test('peer-shops: a changed answer is SCHEMA_MISMATCH (exit 1) and prints no result', async () => {
    const list = {
        'shop_list missing': (a) => { delete a.data.shop_list; },
        'shop_list is an object': (a) => { a.data.shop_list = {}; },
        'shop_list is null': (a) => { a.data.shop_list = null; },
        'row without sec_shop_id': (a) => { delete a.data.shop_list[0].sec_shop_id; },
        'sec_shop_id is an object': (a) => { a.data.shop_list[0].sec_shop_id = { token: 'x' }; },
        'sec_shop_id is a list': (a) => { a.data.shop_list[0].sec_shop_id = ['x']; },
        'sec_shop_id is a number': (a) => { a.data.shop_list[0].sec_shop_id = 12345; },
        'has_more missing': (a) => { delete a.data.has_more; },
        'has_more is text': (a) => { a.data.has_more = 'true'; },
        'total_count missing': (a) => { delete a.data.total_count; },
        'total_count is text': (a) => { a.data.total_count = 'many'; },
        'data missing': (a) => { delete a.data; },
    };
    for (const [label, mutate] of Object.entries(list)) {
        // has_more false: the read ends after this one page, so an answer that is still accepted cannot fail on page 2 instead
        // (with has_more true the same page comes back for page 2 and the repeat guard would "catch" a mutation nothing else caught).
        const answer = peerAnswer([shop(1)], { hasMore: false, total: 1 });
        mutate(answer);
        const r = await run(['buyin', 'peer-shops', '--main-cate', '7'], peerTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.doesNotMatch(r.err, /opens with the same first row/, `${label}: caught by the mutation itself, not by the repeat guard`);
        assert.equal(r.out, '', label);
    }
    const lookup = {
        'shop_cate missing': (a) => { delete a.data.shop_cate; },
        'shop_cate is an object': (a) => { a.data.shop_cate = {}; },
        'shop_cate id is not a category id': (a) => { a.data.shop_cate[0].id = 'abc'; },
        'data is a list': (a) => { a.data = []; },
    };
    for (const [label, mutate] of Object.entries(lookup)) {
        const cate = cateAnswer();
        mutate(cate);
        const fake = peerTransport(() => peerAnswer([shop(1)]), cate);
        const r = await run(['buyin', 'peer-shops'], fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(fake.sent.length, 1, `${label}: the list is not asked after a lookup that failed`);
    }
});

test('peer-shops: business errors keep their words (exit 1), a login answer is exit 77, an empty 200 is not "no shops"', async () => {
    const busy = await run(['buyin', 'peer-shops', '--main-cate', '7'], peerTransport(() => ({ st: 6001, code: 6001, msg: '同行数据暂不可用', data: null })));
    assert.equal(busy.code, 1);
    assert.match(busy.err, /PLATFORM_ERROR.*code 6001 — 同行数据暂不可用/);
    const lookup = await run(['buyin', 'peer-shops'], peerTransport(() => peerAnswer([]), { st: 6002, code: 6002, msg: '类目服务异常' }));
    assert.equal(lookup.code, 1);
    assert.match(lookup.err, /PLATFORM_ERROR.*code 6002 — 类目服务异常/);
    const login = await run(['buyin', 'peer-shops'], fakeTransport(() => ({ code: 4001, msg: '登录信息已失效，请重新登录' })));
    assert.equal(login.code, 77);
    const blank = await run(['buyin', 'peer-shops'], fakeTransport(() => ''));
    assert.equal(blank.code, 1);
    assert.match(blank.err, /SCHEMA_MISMATCH/);
});

test('peer-shops: usage errors are raised before anything is sent', async () => {
    const cases = [
        ['--main-cate', 'x'], ['--main-cate', '1.5'], ['--main-cate', ''], ['--first-cate', 'a'], ['--first-cate', ''], ['--page-size', '21'], ['--limit', 'x'],
        ['--max-pages', '0'], ['--transport', 'http', '--no-open'], ['--session-from', 'chrome'],
    ];
    for (const extra of cases) {
        const fake = peerTransport(() => { throw new Error('must not send'); });
        const r = await run(['buyin', 'peer-shops', ...extra], fake);
        assert.equal(r.code, 2, extra.join(' '));
        assertNothingStarted(fake, extra.join(' '));
    }
});

test('peer-shops: --raw keeps every field of the platform\'s rows', async () => {
    const rows = [shop(1, { extra_field: 'kept' })];
    const r = await run(['buyin', 'peer-shops', '--main-cate', '7', '--raw'], peerTransport(() => peerAnswer(rows, { hasMore: false, total: 1 })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
});

test('peer-shops over HTTP: both requests go through fetch with the session cookies; an empty 200 stops after the first request', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(({ url }) => (url.pathname.endsWith('/commonMainCate') ? cateAnswer() : peerAnswer([shop(1)], { hasMore: false, total: 1 })));
    const ok = await runHttp(['buyin', 'peer-shops', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(fetch.calls.map((c) => new URL(c.url).pathname), ['/square_pc_api/peer/commonMainCate', '/square_pc_api/peer/shopPeerList']);
    assert.ok(fetch.calls.every((c) => c.method === 'GET' && c.headers.cookie === 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE'));
    assert.equal(ok.json().transport.platformRequests, 2);
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', 'peer-shops', '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(blank.calls.length, 1, 'no retry, and the list is not asked after a failed lookup');
});

test('peer-shops: help names what is unverified', () => {
    assert.ok(peerShops.help.startsWith('dy buyin peer-shops — '));
    assert.match(peerShops.help.split('\n')[0], / \(read only\)$/);
    assert.match(flat(peerShops.help), /--transport <t>/);
    assert.match(flat(peerShops.help), /empty result means/);
    assert.match(flat(peerShops.help), /--max-pages <n> stop after this many requests \(default 5\)/);
    assert.doesNotMatch(flat(peerShops.help), /default 50/);
    assert.match(flat(peerShops.help), /not verified/);
});

// ---- institutions ----------------------------------------------------------------------------------------------

// 19-digit ids are beyond 2^53 as numbers; the platform sends them as strings and they must stay strings.
const instId = (n) => `1000000000000000${String(n).padStart(3, '0')}`;
const inst = (n, extra = {}) => ({
    inst_img: 'https://example.invalid/inst.png', inst_name: `测试机构${n}`, is_super_captain: 0, inst_id: instId(n), category_list: ['测试类目', '测试类目二'],
    avg_approve_time: '平均1天内审核', ongoing_activity_count: 3, product_count: 100 + n, order_product_count: 50 + n, avg_product_order_count: 7, avg_cosratio: 12.5,
    pay_amt_30d_low: 30000000 - n, pay_amt_30d_high: -1, trade_tags: [{ category_id: 5, category_name: '测试品类', rank: 2 }], order_daren_count: 9, captain_level: 2,
    can_trusteeship: n !== 2, cannot_trusteeship_reason: n === 2 ? '测试原因' : '', can_contact: true, captain_ability_tags: '1',
    captain_ability_data: { new_product_ability: 11, live_ability: 0, video_ability: 0 }, ...extra,
});
const plazaAnswer = (rows, { total = rows.length } = {}) => ({ st: 0, code: 0, msg: 'success', extra: { now: 1790000000000, log_id: 'testlog' }, data: rows, total });
const tradeInst = (n, extra = {}) => ({
    rank: n, rank_diff: [0, 1, -1][n % 3], institution_id: instId(n), institution_name: `测试机构${n}`, institution_img: 'https://example.invalid/inst.png',
    category_list: ['测试类目'], pay_product_num: 900 - n, pay_daren_num: 80 - n, pay_sales_low: 50000000 + n, pay_sales_high: 100000000 + n, captain_level: 0, ...extra,
});
const tradeAnswer = (rows, { total = 50 } = {}) => ({
    st: 0, code: 0, msg: 'success', extra: { now: 1790000000000, log_id: 'testlog' }, data: { rank_date: '2026/09/27', total_num: total, list: rows },
});

test('institutions plaza: the widget\'s request, rows projected with ids kept as strings and bands kept as sent', async () => {
    const fake = fakeTransport(() => plazaAnswer([inst(1), inst(2), inst(3, { trade_tags: undefined })], { total: 3 }));
    const r = await run(['buyin', 'institutions'], fake);
    assert.equal(r.code, 0, r.err);
    const [req] = fake.sent;
    assert.equal(req.method, 'GET');
    assert.equal(p(req), '/api/institution/plaza');
    assert.deepEqual(q(req), { page: '1', pageSize: '20', order_field: '5', order_by: '2', super_captain: '0', trade_top: '0' });
    const res = r.json();
    assert.equal(res.view, 'plaza');
    assert.deepEqual(res.sort, { order_field: 5, order_by: 2 });
    assert.equal(res.total, 3);
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows[0], {
        institutionId: '1000000000000000001', name: '测试机构1', categories: ['测试类目', '测试类目二'], isSuperCaptain: 0, captainLevel: 2,
        avgApproveTime: '平均1天内审核', ongoingActivityCount: 3, productCount: 101, orderProductCount: 51, avgProductOrderCount: 7, avgCosRatio: 12.5,
        payAmt30d: { low: 29999999, high: -1 }, orderDarenCount: 9, tradeTags: [{ categoryId: 5, categoryName: '测试品类', rank: 2 }],
        canTrusteeship: true, cannotTrusteeshipReason: '', canContact: true, captainAbilityTags: '1', captainAbility: { newProduct: 11, live: 0, video: 0 },
    });
    assert.equal(res.rows[1].canTrusteeship, false);
    assert.equal(res.rows[1].cannotTrusteeshipReason, '测试原因');
    assert.equal(res.rows[2].tradeTags, null, 'a row without trade_tags is unknown, not an empty list');
    assert.doesNotMatch(r.out, /inst_img|example\.invalid/);
});

test('institutions plaza: numbered pages, a total that is a real count ends the read, --limit / --max-pages / the default bound', async () => {
    const answer = (req) => {
        const page = Number(q(req).page);
        const size = Number(q(req).pageSize);
        const rows = [];
        for (let i = (page - 1) * size + 1; i <= Math.min(page * size, 5); i += 1) rows.push(inst(i));
        return plazaAnswer(rows, { total: 5 });
    };
    const a = fakeTransport(answer);
    const all = await run(['buyin', 'institutions', '--page-size', '2'], a);
    assert.deepEqual(a.sent.map((x) => q(x).page), ['1', '2', '3']);
    assert.equal(all.json().returned, 5);
    assert.equal(all.json().complete, true);
    assert.deepEqual(all.json().rows.map((x) => x.institutionId), [1, 2, 3, 4, 5].map(instId));
    const big = (req) => plazaAnswer([inst(Number(q(req).page) * 2 - 1), inst(Number(q(req).page) * 2)], { total: 16000 });
    const b = fakeTransport(big);
    const limited = await run(['buyin', 'institutions', '--page-size', '2', '--limit', '3'], b);
    assert.equal(b.sent.length, 2);
    assert.equal(limited.json().returned, 3);
    assert.equal(limited.json().complete, false);
    assert.equal(limited.json().total, 16000);
    const c = fakeTransport(big);
    await run(['buyin', 'institutions', '--page-size', '2'], c);
    assert.equal(c.sent.length, 5, 'a bare run stops after 5 requests although the platform has thousands of pages');
    const d = fakeTransport(big);
    await run(['buyin', 'institutions', '--page-size', '2', '--max-pages', '8'], d);
    assert.equal(d.sent.length, 8);
});

test('institutions plaza: an empty list is an empty result; a repeated page and overlapping ids are caught by the ids, not by the row text', async () => {
    const empty = await run(['buyin', 'institutions'], fakeTransport(() => plazaAnswer([], { total: 0 })));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows, []);
    assert.equal(empty.json().complete, true);
    const same = fakeTransport(() => plazaAnswer([inst(1, { avg_cosratio: Math.random() }), inst(2)], { total: 100 }));
    const a = await run(['buyin', 'institutions', '--page-size', '2'], same);
    assert.equal(a.code, 1);
    assert.match(a.err, /SCHEMA_MISMATCH.*page 2 opens with the same first row as page 1/);
    const overlap = fakeTransport((req) => plazaAnswer(Number(q(req).page) === 1 ? [inst(1), inst(2)] : [inst(3), inst(2)], { total: 4 }));
    const b = await run(['buyin', 'institutions', '--page-size', '2'], overlap);
    assert.deepEqual(b.json().duplicateIds, [instId(2)]);
    assert.equal(b.json().complete, false);
});

test('institutions plaza: a changed answer is SCHEMA_MISMATCH', async () => {
    const broken = {
        'data missing': (a) => { delete a.data; },
        'data is an object': (a) => { a.data = { list: [] }; },
        'data is null': (a) => { a.data = null; },
        'row without inst_id': (a) => { delete a.data[0].inst_id; },
        'inst_id is an object': (a) => { a.data[0].inst_id = { id: '1' }; },
        'inst_id is a list': (a) => { a.data[0].inst_id = ['1']; },
        'inst_id is a number (a 19-digit id would have lost digits in JSON.parse)': (a) => { a.data[0].inst_id = 1000000000000000001; },
        'total missing': (a) => { delete a.total; },
        'total is text': (a) => { a.total = 'many'; },
        'total is smaller than the rows of the same answer': (a) => { a.total = 0; },
    };
    for (const [label, mutate] of Object.entries(broken)) {
        const answer = plazaAnswer([inst(1)], { total: 1 });
        mutate(answer);
        const r = await run(['buyin', 'institutions'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
});

test('institutions trade-rank: one request with rank_type 1, rows projected, the platform\'s larger total means not complete', async () => {
    const fake = fakeTransport(() => tradeAnswer([tradeInst(1), tradeInst(2), tradeInst(3)], { total: 50 }));
    const r = await run(['buyin', 'institutions', '--view', 'trade-rank'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(p(fake.sent[0]), '/api/institution/trade_rank/list');
    assert.deepEqual(q(fake.sent[0]), { rank_type: '1' });
    const res = r.json();
    assert.equal(res.view, 'trade-rank');
    assert.equal(res.rankType, 1);
    assert.equal(res.rankDate, '2026/09/27');
    assert.equal(res.total, 50);
    assert.equal(res.returned, 3);
    assert.equal(res.complete, false, 'the answer holds fewer rows than its own total and there is no way to ask for more');
    assert.equal(res.pages, 1);
    assert.deepEqual(res.rows[1], {
        rank: 2, rankDiff: -1, institutionId: instId(2), name: '测试机构2', categories: ['测试类目'], payProductNum: 898, payDarenNum: 78,
        paySales: { low: 50000002, high: 100000002 }, captainLevel: 0,
    });
    assert.deepEqual(res.rows.map((x) => x.rankDiff), [1, -1, 0], 'signs are passed on and a real 0 stays 0');
    assert.doesNotMatch(r.out, /institution_img|example\.invalid/);
    const whole = await run(['buyin', 'institutions', '--view', 'trade-rank'], fakeTransport(() => tradeAnswer([tradeInst(1), tradeInst(2)], { total: 2 })));
    assert.equal(whole.json().complete, true);
    const limited = await run(['buyin', 'institutions', '--view', 'trade-rank', '--limit', '1'], fakeTransport(() => tradeAnswer([tradeInst(1), tradeInst(2)], { total: 2 })));
    assert.equal(limited.json().returned, 1);
    assert.equal(limited.json().complete, false);
    const raw = await run(['buyin', 'institutions', '--view', 'trade-rank', '--raw'], fakeTransport(() => tradeAnswer([tradeInst(1, { extra_field: 1 })], { total: 1 })));
    assert.deepEqual(raw.json().rows, [tradeInst(1, { extra_field: 1 })]);
});

test('institutions trade-rank: empty board, changed answers, platform errors and login', async () => {
    const empty = await run(['buyin', 'institutions', '--view', 'trade-rank'], fakeTransport(() => tradeAnswer([], { total: 0 })));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows, []);
    assert.equal(empty.json().complete, true);
    const broken = {
        'list missing': (a) => { delete a.data.list; },
        'list is an object': (a) => { a.data.list = {}; },
        'row without institution_id': (a) => { delete a.data.list[0].institution_id; },
        'institution_id is an object': (a) => { a.data.list[0].institution_id = { id: '1' }; },
        'institution_id is a list': (a) => { a.data.list[0].institution_id = ['1']; },
        'institution_id is a number': (a) => { a.data.list[0].institution_id = 1000000000000000001; },
        'total_num missing': (a) => { delete a.data.total_num; },
        'total_num is smaller than the rows of the same answer': (a) => { a.data.total_num = 0; },
        'data is a list': (a) => { a.data = []; },
        'data missing': (a) => { delete a.data; },
    };
    for (const [label, mutate] of Object.entries(broken)) {
        const answer = tradeAnswer([tradeInst(1)]);
        mutate(answer);
        const r = await run(['buyin', 'institutions', '--view', 'trade-rank'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    const busy = await run(['buyin', 'institutions', '--view', 'trade-rank'], fakeTransport(() => ({ st: 7001, code: 7001, msg: '机构榜暂不可用', data: null })));
    assert.equal(busy.code, 1);
    assert.match(busy.err, /PLATFORM_ERROR.*code 7001 — 机构榜暂不可用/);
    const login = await run(['buyin', 'institutions'], fakeTransport(() => ({ code: 4001, msg: '未登录，请重新登录' })));
    assert.equal(login.code, 77);
});

test('institutions: usage errors are raised before anything is sent; the trade board has no paging', async () => {
    const cases = [
        ['--view', 'rank'], ['--view', ''], ['--view', 'trade-rank', '--page-size', '10'], ['--view', 'trade-rank', '--max-pages', '2'],
        ['--view', 'trade-rank', '--limit', '0'], ['--page-size', '21'], ['--page-size', 'x'], ['--limit', '-3'], ['--max-pages', '0'],
    ];
    for (const extra of cases) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['buyin', 'institutions', ...extra], fake);
        assert.equal(r.code, 2, extra.join(' '));
        assertNothingStarted(fake, extra.join(' '));
    }
    const refused = await run(['buyin', 'institutions', '--view', 'trade-rank', '--page-size', '10'], fakeTransport(() => ''));
    assert.match(refused.err, /--page-size does not apply to --view trade-rank/);
});

test('institutions: help names both views and what is unverified', () => {
    assert.ok(institutions.help.startsWith('dy buyin institutions — '));
    assert.match(institutions.help.split('\n')[0], / \(read only\)$/);
    assert.match(flat(institutions.help), /--transport <t>/);
    assert.match(flat(institutions.help), /plaza/);
    assert.match(flat(institutions.help), /trade-rank/);
    assert.match(flat(institutions.help), /empty result means/);
    assert.match(flat(institutions.help), /--max-pages <n> stop after this many requests \(default 5\)/);
    assert.doesNotMatch(flat(institutions.help), /default 50/);
    assert.match(flat(institutions.help), /not verified/);
});

// ---- authors-search / authors-live / authors-square ------------------------------------------------------------

const creator = (n, extra = {}) => ({
    author_base: {
        uid: `TESTTOKEN-C${n}-${(token += 1)}`, nickname: `测试达人${n}`, avatar: 'https://example.invalid/avatar.png', fans_num: 10000 + n, gender: 2,
        city: '测试城市', author_level: 3, avatar_big: 'https://example.invalid/big.png', aweme_id: `test${n}`,
    },
    author_tag: {
        work_cate: ['测试品类'], main_cate: ['测试类目'], dark_horse: '', contact_icon: '测试联系提示', high_reply: '测试高回复', invitation_status: 0, invite_status: 0,
        satisfy_requirement: 2, already_cooperated: false, is_star: true, high_settlement: '', cooperation_level: '测试等级',
    },
    author_contact: { phone: 'TEST-PHONE-VALUE', wechat: 'TEST-WECHAT-VALUE', lark: '', douyin: 'TEST-DOUYIN-VALUE' },
    author_live: {
        watching_number: 1234, sale_status: 0, sale_low: 10000, sale_high: 25000, GPM_status: 1, GPM_low: 0, GPM_high: 0,
        sale_status_settle: 0, sale_low_settle: 8000, sale_high_settle: 20000, GPM_status_settle: 2, GPM_low_settle: 0, GPM_high_settle: 0,
    },
    author_video: {
        play_median: 500, GPM_status: 0, GPM_low: 100, GPM_high: 300, video_sale_status: 0, video_sale_low: 5000, video_sale_high: 0,
        GPM_status_settle: 0, GPM_low_settle: 80, GPM_high_settle: 250, video_sale_status_settle: 2, video_sale_low_settle: 0, video_sale_high_settle: 0,
    },
    author_conf: { sale_requirement: { type: 0, value: '', price_type: 0 } },
    author_score: { expr_score: { score: 0, level: '', percentage: 0 } },
    author_sale: { sale_status: 0, sale_d30_low: 100000, sale_d30_high: 250000, main_sale_type: '测试类型', sale_status_settle: 1, sale_d30_low_settle: 0, sale_d30_high_settle: 0 },
    ...extra,
});
const feedAnswer = (rows, { total = 2000, hasMore = true } = {}) => ({
    st: 0, code: 0, msg: 'success', extra: { now: 1790000000000, log_id: 'testlog' }, data: { has_more: hasMore, res_source: 1, list: rows, total, event_track_log_id: 'testtrack' },
});
const CONTACT_LEAK = /TEST-PHONE-VALUE|TEST-WECHAT-VALUE|TEST-DOUYIN-VALUE|avatar\.png|big\.png|测试联系提示|author_contact/;

// A search_feed_author row as the 2026-09-28 capture spells it (made-up values, the captured key names): the settled GPM bands are
// LOWERCASE gpm_*_settle (seekAuthor spells them GPM_*_settle); author_tag has no work_cate and no high_settlement, has
// high_response_rate and high_settlement_rate, and keeps a high_reply key that is empty; and there are fields only this feed sends.
// Written out in full, not derived from creator(): the first version of authors-square was tested with seekAuthor-shaped rows, so
// it passed while returning null for every settled GPM band of the real answer.
const squareCreator = (n, extra = {}) => ({
    author_base: {
        uid: `TESTTOKEN-Q${n}-${(token += 1)}`, author_id: 0, nickname: `测试达人${n}`, avatar: 'https://example.invalid/avatar.png', fans_num: 10000 + n,
        gender: 2, city: '测试城市', author_level: 3, avatar_big: 'https://example.invalid/big.png', aweme_id: `test${n}`,
    },
    author_tag: {
        main_cate: ['测试类目'], dark_horse: '', contact_icon: '测试联系提示', high_reply: '', invitation_status: 0, invite_status: 0, satisfy_requirement: 2,
        already_cooperated: false, is_star: true, high_response_rate: '测试回复率标签', is_open_invoice: true, author_rec_reasons: ['测试推荐理由'],
        author_label_rec_reasons: ['测试标签理由'], personalize_rec_reasons: [], cooperation_level: '测试等级', high_settlement_rate: '测试结算率标签',
    },
    author_contact: { phone: 'TEST-PHONE-VALUE', wechat: 'TEST-WECHAT-VALUE', lark: '', douyin: 'TEST-DOUYIN-VALUE' },
    author_live: {
        watching_number: 1234, sale_status: 0, sale_low: 10000, sale_high: 25000, GPM_status: 1, GPM_low: 0, GPM_high: 0, watching_times: 5678, all_live_num_30d: 9,
        sale_status_settle: 0, sale_low_settle: 8000, sale_high_settle: 20000, gpm_status_settle: 0, gpm_low_settle: 70, gpm_high_settle: 200,
    },
    author_video: {
        play_median: 500, GPM_status: 0, GPM_low: 100, GPM_high: 300, video_sale_status: 0, video_sale_low: 5000, video_sale_high: 0, watching_times: 4321, all_video_num_30d: 7,
        gpm_status_settle: 2, gpm_low_settle: 0, gpm_high_settle: 0, video_sale_status_settle: 2, video_sale_low_settle: 0, video_sale_high_settle: 0,
    },
    author_conf: { sale_requirement: { type: 0, value: '', price_type: 0 } },
    author_score: { expr_score: { score: 0, level: '', percentage: 0 } },
    author_sale: {
        sale_status: 0, sale_d30_low: 100000, sale_d30_high: 250000, main_sale_type: '测试类型', promotion_num: 3, cooperate_content_num: 4, cooperate_product_num: 5,
        sale_status_settle: 1, sale_d30_low_settle: 0, sale_d30_high_settle: 0,
    },
    sale_info: { total_sales: { sale_status: 0, sale_value: 0, sale_low: 1, sale_high: 2 } },
    author_window: { product_num: 3, order_low: 0, order_high: 0, status: 0 },
    ...extra,
});

test('authors-search: sends only the page\'s first request, once, whatever has_more says; rows projected without contact or avatar', async () => {
    const fake = fakeTransport(() => feedAnswer([creator(1), creator(2)]));
    const r = await run(['buyin', 'authors-search'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1, 'has_more is true, and there is still no page 2: the search-session parameters are not understood');
    const [req] = fake.sent;
    assert.equal(req.method, 'GET');
    assert.equal(p(req), '/api/authorStatData/seekAuthor');
    assert.deepEqual(q(req), { type: '2', page: '1', refresh: 'true', req_source: '0', query: '', search_id: '', search_source: '1', act_id: '' });
    assert.equal(req.body, null);
    const res = r.json();
    assert.equal(res.command, 'authors-search');
    assert.deepEqual(res.search, { type: 2, query: '', refresh: true, reqSource: 0, searchSource: 1 });
    assert.equal(res.total, 2000);
    assert.equal(res.hasMore, true);
    assert.equal(res.returned, 2);
    assert.equal(res.complete, false);
    assert.equal(res.pages, 1);
    assert.deepEqual({ ...res.rows[0], authorUid: 'x' }, {
        awemeId: 'test1', authorUid: 'x', nickname: '测试达人1', fansNum: 10001, gender: 2, city: '测试城市', authorLevel: 3,
        mainCate: ['测试类目'], workCate: ['测试品类'],
        tags: {
            darkHorse: '', highReply: '测试高回复', highSettlement: '', cooperationLevel: '测试等级', alreadyCooperated: false, isStar: true,
            invitationStatus: 0, inviteStatus: 0, satisfyRequirement: 2,
        },
        sale30d: {
            sale: { status: 0, statusName: 'NORMAL', low: 100000, high: 250000 },
            settle: { status: 1, statusName: 'UNAUTHORIZED', low: 0, high: 0 },
            mainSaleType: '测试类型',
        },
        live: {
            watchingNumber: 1234,
            sale: { status: 0, statusName: 'NORMAL', low: 10000, high: 25000 },
            saleSettle: { status: 0, statusName: 'NORMAL', low: 8000, high: 20000 },
            gpm: { status: 1, statusName: 'UNAUTHORIZED', low: 0, high: 0 },
            gpmSettle: { status: 2, statusName: 'NODATA', low: 0, high: 0 },
        },
        video: {
            playMedian: 500,
            sale: { status: 0, statusName: 'NORMAL', low: 5000, high: 0 },
            saleSettle: { status: 2, statusName: 'NODATA', low: 0, high: 0 },
            gpm: { status: 0, statusName: 'NORMAL', low: 100, high: 300 },
            gpmSettle: { status: 0, statusName: 'NORMAL', low: 80, high: 250 },
        },
    });
    assert.match(res.rows[0].authorUid, /^TESTTOKEN-C1-/);
    assert.doesNotMatch(r.out, CONTACT_LEAK);
});

test('authors-search: a status the enum does not know keeps its number with a null name; a missing block is null, a real 0 stays 0', async () => {
    const odd = creator(1, { author_sale: { sale_status: 9, sale_d30_low: 0, sale_d30_high: 0, main_sale_type: '' } });
    delete odd.author_live;
    delete odd.author_video;
    delete odd.author_tag;
    const r = await run(['buyin', 'authors-search'], fakeTransport(() => feedAnswer([odd], { hasMore: false, total: 1 })));
    assert.equal(r.code, 0, r.err);
    const [x] = r.json().rows;
    assert.deepEqual(x.sale30d.sale, { status: 9, statusName: null, low: 0, high: 0 });
    assert.equal(x.sale30d.settle, null, 'a band the platform did not send is null');
    assert.equal(x.sale30d.mainSaleType, '');
    assert.equal(x.live, null);
    assert.equal(x.video, null);
    assert.equal(x.tags, null);
    assert.equal(x.mainCate, null);
    assert.equal(x.fansNum, 10001);
});

test('authors-search and authors-square: a value of the wrong type is null in the projection, never passed on as it is (only the aweme id is a key); a band without a status has no status name', async () => {
    for (const [command, row] of [['authors-search', creator], ['authors-square', squareCreator]]) {
        const odd = row(1);
        Object.assign(odd.author_base, { uid: { token: 'x' }, nickname: ['x'], fans_num: '5', gender: '2', city: 7, author_level: null });
        Object.assign(odd.author_tag, { main_cate: 'x', dark_horse: 5, already_cooperated: 'yes', is_star: 1, satisfy_requirement: '2' });
        Object.assign(odd.author_live, { watching_number: 'many' });
        delete odd.author_live.sale_status; // a band with low / high but no status: the status stays unknown
        const r = await run(['buyin', command], fakeTransport(() => feedAnswer([odd])));
        assert.equal(r.code, 0, `${command}: ${r.err}`);
        const [x] = r.json().rows;
        assert.equal(x.awemeId, 'test1', command);
        assert.deepEqual([x.authorUid, x.nickname, x.fansNum, x.gender, x.city, x.authorLevel], [null, null, null, null, null, null], command);
        assert.equal(x.mainCate, null, command);
        assert.deepEqual([x.tags.darkHorse, x.tags.alreadyCooperated, x.tags.isStar, x.tags.satisfyRequirement], [null, null, null, null], command);
        assert.equal(x.live.watchingNumber, null, command);
        assert.deepEqual(x.live.sale, { status: null, statusName: null, low: 10000, high: 25000 }, command);
    }
});

test('authors-search: --limit cuts the batch, --raw is the platform\'s rows as sent, complete follows the platform\'s own has_more', async () => {
    const rows = [creator(1), creator(2), creator(3)];
    const limited = await run(['buyin', 'authors-search', '--limit', '2'], fakeTransport(() => feedAnswer(rows, { hasMore: false, total: 3 })));
    assert.equal(limited.json().returned, 2);
    assert.equal(limited.json().complete, false, 'rows were cut');
    const whole = await run(['buyin', 'authors-search'], fakeTransport(() => feedAnswer(rows, { hasMore: false, total: 3 })));
    assert.equal(whole.json().returned, 3);
    assert.equal(whole.json().complete, true, 'the platform said there is no more and nothing was cut');
    const raw = await run(['buyin', 'authors-search', '--raw'], fakeTransport(() => feedAnswer(rows)));
    assert.deepEqual(raw.json().rows, rows);
    assert.match(raw.out, /TEST-PHONE-VALUE/, '--raw is the whole answer, contact fields included');
});

test('authors-search: an empty feed is an empty result; the same creator twice in one answer is reported by its aweme id', async () => {
    const empty = await run(['buyin', 'authors-search'], fakeTransport(() => feedAnswer([], { hasMore: false, total: 0 })));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows, []);
    assert.equal(empty.json().complete, true);
    const dup = await run(['buyin', 'authors-search'], fakeTransport(() => feedAnswer([creator(1), creator(2), creator(1)], { hasMore: false, total: 3 })));
    assert.deepEqual(dup.json().duplicateIds, ['test1']);
    assert.equal(dup.json().complete, false);
});

test('authors-search and authors-square: a changed answer is SCHEMA_MISMATCH and prints nothing', async () => {
    const broken = {
        'list missing': (a) => { delete a.data.list; },
        'list is an object': (a) => { a.data.list = {}; },
        'row is not an object': (a) => { a.data.list[0] = 'x'; },
        'row without author_base': (a) => { delete a.data.list[0].author_base; },
        'author_base without aweme_id': (a) => { delete a.data.list[0].author_base.aweme_id; },
        'aweme_id is a number': (a) => { a.data.list[0].author_base.aweme_id = 12345; },
        'has_more missing': (a) => { delete a.data.has_more; },
        'has_more is text': (a) => { a.data.has_more = 'true'; },
        'total missing': (a) => { delete a.data.total; },
        'total is text': (a) => { a.data.total = 'many'; },
        'data is a list': (a) => { a.data = []; },
    };
    // Each feed is tested with rows in its OWN spelling: a fixture in the other feed's spelling would fail for that reason alone
    // and every mutation below would look caught.
    const ownRow = { 'authors-search': creator, 'authors-square': squareCreator };
    for (const command of ['authors-search', 'authors-square']) {
        const untouched = await run(['buyin', command], fakeTransport(() => feedAnswer([ownRow[command](1)])));
        assert.equal(untouched.code, 0, `${command}: the unmodified answer passes: ${untouched.err}`);
        for (const [label, mutate] of Object.entries(broken)) {
            const answer = feedAnswer([ownRow[command](1)]);
            mutate(answer);
            const r = await run(['buyin', command], fakeTransport(() => answer));
            assert.equal(r.code, 1, `${command}: ${label}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, `${command}: ${label}`);
            assert.doesNotMatch(r.err, /spells the settled GPM keys/, `${command}: ${label}: caught by the mutation, not by the spelling check`);
            assert.equal(r.out, '', `${command}: ${label}`);
        }
    }
});

test('authors-search and authors-square: platform errors keep their words, a login answer is 77, an empty 200 is not "no creators"', async () => {
    for (const command of ['authors-search', 'authors-square', 'authors-live']) {
        const busy = await run(['buyin', command], fakeTransport(() => ({ st: 9001, code: 9001, msg: '推荐服务繁忙', data: null })));
        assert.equal(busy.code, 1, command);
        assert.match(busy.err, /PLATFORM_ERROR.*code 9001 — 推荐服务繁忙/, command);
        const login = await run(['buyin', command], fakeTransport(() => ({ code: 4001, msg: '登录信息已失效，请重新登录' })));
        assert.equal(login.code, 77, command);
        const blank = await run(['buyin', command], fakeTransport(() => ''));
        assert.equal(blank.code, 1, command);
        assert.match(blank.err, /SCHEMA_MISMATCH.*empty 200 is how 百应 answers a request without the page signature/, command);
    }
});

test('authors-search, authors-live and authors-square take no keyword, page or filter: those are usage errors before anything is sent', async () => {
    const cases = [
        ['--query', '测试'], ['--page', '2'], ['--page-size', '5'], ['--max-pages', '2'], ['--search-id', 'x'], ['--refresh', 'false'], ['--limit', '0'], ['--limit', 'x'],
        ['--transport', 'http', '--no-open'], ['--session-file', '/nowhere/session.json'],
    ];
    for (const command of ['authors-search', 'authors-live', 'authors-square']) {
        for (const extra of cases) {
            const fake = fakeTransport(() => { throw new Error('must not send'); });
            const r = await run(['buyin', command, ...extra], fake);
            assert.equal(r.code, 2, `${command} ${extra.join(' ')}`);
            assertNothingStarted(fake, `${command} ${extra.join(' ')}`);
        }
    }
});

const liveRow = (n, extra = {}) => ({
    uid: `${n}`.padStart(32, 'a'), nickname: `测试达人${n}`, avatar: 'https://example.invalid/avatar.png', fans_sum: 20000 + n, gender: 0, city: '', level: 2, work_cate: null,
    goods_main_cate: ['测试类目'], viewer_median: 0, viewer_peak_median: 0, work_day: 0, promotion_sum: 0, promotion_main_price_range: '', video_sum: 0,
    contact_phone: 'TEST-PHONE-VALUE', contact_wechat: 'TEST-WECHAT-VALUE', special_price: 0, join_price: 0, bargaining: 0, duration: 0, in_business: 0, live_count: 0,
    recommend_reason: '', live_watching_number: 0, average_online_number: 0, author_level: 0, video_work_cate: null, content_cate: null, live_sale_status: 0,
    live_sale_low: 0, live_sale_high: 0, convert_rate: 0, contact_icon: null, reply_icon: null, dark_horse_icon: null, sell_requirement: null, recommend_reasons: null,
    phone_permission: false, wechat_permission: false, contact_status: 0, bind_status: false, invitaiton_status: 0, ...extra,
});
const liveAnswer = (rows, total = 0) => ({
    st: 0, code: 0, msg: 'success', log_id: 'testlog',
    data: { total, auto_feed: 0, refresh: false, search_id: 'testsearch', list: rows, res_instruction: '', is_institution: false, exposure_id: 'testexposure' },
});

test('authors-live: the widget\'s request, five populated fields projected, the platform\'s own total (0 with rows) reported but not believed', async () => {
    const row = liveRow;
    const answer = liveAnswer;
    const fake = fakeTransport(() => answer([row(1), row(2), row(3)]));
    const r = await run(['buyin', 'authors-live'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(p(fake.sent[0]), '/api/authorStatData/authorListLive');
    assert.deepEqual(q(fake.sent[0]), { page: '1', pageSize: '6', filter_has_live_price: 'false', source: '1' });
    const res = r.json();
    assert.equal(res.command, 'authors-live');
    assert.equal(res.total, null, 'a total of 0 next to 3 rows is not a count');
    assert.equal(res.reportedTotal, 0);
    assert.equal(res.hasMore, null);
    assert.equal(res.returned, 3);
    assert.equal(res.complete, false);
    assert.deepEqual(res.rows[0], { authorUid: `${1}`.padStart(32, 'a'), nickname: '测试达人1', fansSum: 20001, level: 2, goodsMainCate: ['测试类目'] });
    assert.doesNotMatch(r.out, /TEST-PHONE-VALUE|TEST-WECHAT-VALUE|avatar\.png|contact|viewer|exposure|searchId/);
    const limited = await run(['buyin', 'authors-live', '--limit', '2'], fakeTransport(() => answer([row(1), row(2), row(3)])));
    assert.equal(limited.json().returned, 2);
    const raw = await run(['buyin', 'authors-live', '--raw'], fakeTransport(() => answer([row(1)], 1)));
    assert.deepEqual(raw.json().rows, [row(1)]);
    assert.equal(raw.json().reportedTotal, 1);
    const empty = await run(['buyin', 'authors-live'], fakeTransport(() => answer([])));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows, []);
    assert.equal(empty.json().complete, false, 'the feed never says there is no more');
    const broken = { 'list missing': (a) => { delete a.data.list; }, 'list is an object': (a) => { a.data.list = {}; }, 'row without uid': (a) => { a.data.list[0].uid = ''; }, 'uid is an object': (a) => { a.data.list[0].uid = { hex: 'a' }; }, 'uid is a list': (a) => { a.data.list[0].uid = ['a']; }, 'uid is a number': (a) => { a.data.list[0].uid = 12345; }, 'total missing': (a) => { delete a.data.total; }, 'total is text': (a) => { a.data.total = 'x'; } };
    for (const [label, mutate] of Object.entries(broken)) {
        const a = answer([row(1)]);
        mutate(a);
        const b = await run(['buyin', 'authors-live'], fakeTransport(() => a));
        assert.equal(b.code, 1, label);
        assert.match(b.err, /\[SCHEMA_MISMATCH\]/, label);
    }
});

test('authors-square: POSTs the page\'s exact default body once; rows are read under this feed\'s own spellings and carry only what it sends', async () => {
    const fake = fakeTransport(() => feedAnswer([squareCreator(1), squareCreator(2)]));
    const r = await run(['buyin', 'authors-square'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const [req] = fake.sent;
    assert.equal(req.method, 'POST');
    assert.equal(p(req), '/square_pc_api/square/search_feed_author');
    assert.deepEqual(q(req), {});
    assert.equal(req.body, '{"page":1,"refresh":true,"type":1,"search_id":"","filters":{}}');
    assert.deepEqual(req.headers.find(([k]) => k.toLowerCase() === 'content-type'), ['Content-Type', 'application/json;charset=UTF-8']);
    const res = r.json();
    assert.equal(res.command, 'authors-square');
    assert.deepEqual(res.search, { page: 1, type: 1, refresh: true, filters: {} });
    assert.equal(res.returned, 2);
    assert.equal(res.complete, false);
    assert.equal(res.hasMore, true);
    assert.equal(res.rows[1].awemeId, 'test2');
    assert.equal(res.rows[1].live.sale.statusName, 'NORMAL');
    // The whole projected row, so that no column can go missing or null unnoticed: settled GPM bands from the lowercase gpm_*_settle
    // keys (a different band from the unsettled GPM_* ones), the tags under this feed's own keys, no workCate, no highSettlement.
    assert.deepEqual({ ...res.rows[0], authorUid: 'x' }, {
        awemeId: 'test1', authorUid: 'x', nickname: '测试达人1', fansNum: 10001, gender: 2, city: '测试城市', authorLevel: 3,
        mainCate: ['测试类目'],
        tags: {
            darkHorse: '', highReply: '', highResponseRate: '测试回复率标签', highSettlementRate: '测试结算率标签', cooperationLevel: '测试等级',
            alreadyCooperated: false, isStar: true, invitationStatus: 0, inviteStatus: 0, satisfyRequirement: 2,
        },
        sale30d: {
            sale: { status: 0, statusName: 'NORMAL', low: 100000, high: 250000 },
            settle: { status: 1, statusName: 'UNAUTHORIZED', low: 0, high: 0 },
            mainSaleType: '测试类型',
        },
        live: {
            watchingNumber: 1234,
            sale: { status: 0, statusName: 'NORMAL', low: 10000, high: 25000 },
            saleSettle: { status: 0, statusName: 'NORMAL', low: 8000, high: 20000 },
            gpm: { status: 1, statusName: 'UNAUTHORIZED', low: 0, high: 0 },
            gpmSettle: { status: 0, statusName: 'NORMAL', low: 70, high: 200 },
        },
        video: {
            playMedian: 500,
            sale: { status: 0, statusName: 'NORMAL', low: 5000, high: 0 },
            saleSettle: { status: 2, statusName: 'NODATA', low: 0, high: 0 },
            gpm: { status: 0, statusName: 'NORMAL', low: 100, high: 300 },
            gpmSettle: { status: 2, statusName: 'NODATA', low: 0, high: 0 },
        },
    });
    assert.equal('workCate' in res.rows[0], false, 'this feed sends no work_cate; a null would say it sent nothing under a name it does not use');
    assert.equal('highSettlement' in res.rows[0].tags, false);
    assert.doesNotMatch(r.out, CONTACT_LEAK);
    assert.doesNotMatch(r.out, /测试推荐理由|测试标签理由|is_open_invoice|author_window|sale_info/, 'the fields only this feed has are left out of the projection');
    const raw = await run(['buyin', 'authors-square', '--raw'], fakeTransport(() => feedAnswer([squareCreator(1)])));
    assert.equal(raw.json().rows[0].author_window.product_num, 3, '--raw keeps the fields only this feed has');
    assert.equal(raw.json().rows[0].author_live.gpm_low_settle, 70);
    assert.equal(raw.json().rows[0].author_tag.high_settlement_rate, '测试结算率标签');
});

test('authors-square: every settled GPM band and settlement / response-rate tag the platform sent reaches the output (the captured answer\'s pattern: all statuses, some tags empty)', async () => {
    // The 2026-09-28 capture returned null for all of these when the projection read seekAuthor's spellings (20 of 20 rows, live and video).
    const rows = [
        squareCreator(1),
        squareCreator(2, {
            author_live: { ...squareCreator(2).author_live, gpm_status_settle: 1, gpm_low_settle: 0, gpm_high_settle: 0 },
            author_video: { ...squareCreator(2).author_video, gpm_status_settle: 0, gpm_low_settle: 40, gpm_high_settle: 0 },
            author_tag: { ...squareCreator(2).author_tag, high_response_rate: '', high_settlement_rate: '' },
        }),
    ];
    const r = await run(['buyin', 'authors-square'], fakeTransport(() => feedAnswer(rows)));
    assert.equal(r.code, 0, r.err);
    const out = r.json().rows;
    assert.deepEqual(out.map((x) => x.live.gpmSettle), [
        { status: 0, statusName: 'NORMAL', low: 70, high: 200 }, { status: 1, statusName: 'UNAUTHORIZED', low: 0, high: 0 },
    ]);
    assert.deepEqual(out.map((x) => x.video.gpmSettle), [
        { status: 2, statusName: 'NODATA', low: 0, high: 0 }, { status: 0, statusName: 'NORMAL', low: 40, high: 0 },
    ]);
    assert.deepEqual(out.map((x) => x.tags.highSettlementRate), ['测试结算率标签', ''], 'an empty tag stays the empty string the platform sent');
    assert.deepEqual(out.map((x) => x.tags.highResponseRate), ['测试回复率标签', '']);
    assert.deepEqual(out.map((x) => x.tags.highReply), ['', ''], 'high_reply is sent (empty) and passed on as sent; it is not merged with high_response_rate');
    assert.ok(out.every((x) => x.live.gpmSettle !== null && x.video.gpmSettle !== null));
});

test('authors-search and authors-square: an answer in the OTHER feed\'s spelling of the settled GPM keys is SCHEMA_MISMATCH, --raw included', async () => {
    const searchAnswerFromSquare = feedAnswer([squareCreator(1)]);
    const squareAnswerFromSearch = feedAnswer([creator(1)]);
    for (const extra of [[], ['--raw']]) {
        const a = await run(['buyin', 'authors-search', ...extra], fakeTransport(() => searchAnswerFromSquare));
        assert.equal(a.code, 1, extra.join(' '));
        assert.match(a.err, /SCHEMA_MISMATCH.*row 0 spells the settled GPM keys of "author_live" as gpm_status_settle….*seekAuthor sends GPM_status_settle…/);
        assert.equal(a.out, '');
        const b = await run(['buyin', 'authors-square', ...extra], fakeTransport(() => squareAnswerFromSearch));
        assert.equal(b.code, 1, extra.join(' '));
        assert.match(b.err, /SCHEMA_MISMATCH.*row 0 spells the settled GPM keys of "author_live" as GPM_status_settle….*search_feed_author sends gpm_status_settle…/);
        assert.equal(b.out, '');
    }
    // The video block is checked too.
    const video = feedAnswer([squareCreator(1)]);
    const v = video.data.list[0].author_video;
    for (const k of ['status', 'low', 'high']) { v[`GPM_${k}_settle`] = v[`gpm_${k}_settle`]; delete v[`gpm_${k}_settle`]; }
    const c = await run(['buyin', 'authors-square'], fakeTransport(() => video));
    assert.equal(c.code, 1);
    assert.match(c.err, /row 0 spells the settled GPM keys of "author_video"/);
});

test('authors-search and authors-square: a settled GPM band in neither spelling is null, not an error (the page itself reads a missing band as no data); one in both is read under the command\'s own spelling', async () => {
    const strip = (row, ...names) => {
        for (const block of ['author_live', 'author_video']) for (const k of names) delete row[block][k];
        return row;
    };
    const search = strip(creator(1), 'GPM_status_settle', 'GPM_low_settle', 'GPM_high_settle');
    const square = strip(squareCreator(1), 'gpm_status_settle', 'gpm_low_settle', 'gpm_high_settle');
    const a = await run(['buyin', 'authors-search'], fakeTransport(() => feedAnswer([search])));
    assert.equal(a.code, 0, a.err);
    assert.equal(a.json().rows[0].live.gpmSettle, null);
    assert.equal(a.json().rows[0].video.gpmSettle, null);
    assert.notEqual(a.json().rows[0].live.gpm, null, 'the other bands of the same block are still read');
    const b = await run(['buyin', 'authors-square'], fakeTransport(() => feedAnswer([square])));
    assert.equal(b.code, 0, b.err);
    assert.equal(b.json().rows[0].live.gpmSettle, null);
    assert.equal(b.json().rows[0].video.gpmSettle, null);
    // Both spellings in one row: not the other feed's dialect (its own keys are there), so no refusal, and only the own keys are read.
    const both = (row, twin) => {
        for (const block of ['author_live', 'author_video']) for (const k of ['status', 'low', 'high']) row[block][`${twin}_${k}_settle`] = 9;
        return row;
    };
    const c = await run(['buyin', 'authors-search'], fakeTransport(() => feedAnswer([both(creator(1), 'gpm')])));
    assert.equal(c.code, 0, c.err);
    assert.deepEqual(c.json().rows[0].live.gpmSettle, { status: 2, statusName: 'NODATA', low: 0, high: 0 });
    const d = await run(['buyin', 'authors-square'], fakeTransport(() => feedAnswer([both(squareCreator(1), 'GPM')])));
    assert.equal(d.code, 0, d.err);
    assert.deepEqual(d.json().rows[0].live.gpmSettle, { status: 0, statusName: 'NORMAL', low: 70, high: 200 });
});

test('authors-square over HTTP: the token step, then the same POST body; an empty 200 is SCHEMA_MISMATCH and the POST is sent once', async () => {
    const file = sessionAt(['buyin']);
    const token = () => new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,1' } });
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? token() : feedAnswer([squareCreator(1)])));
    const ok = await runHttp(['buyin', 'authors-square', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['HEAD /getSecsdkCsrfToken', 'POST /square_pc_api/square/search_feed_author']);
    assert.equal(fetch.calls[1].body, '{"page":1,"refresh":true,"type":1,"search_id":"","filters":{}}');
    assert.equal(fetch.calls[1].headers['x-secsdk-csrf-token'], 'FAKE-TOKEN');
    assert.equal(ok.json().transport.csrfHandshakes, 1);
    const blank = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? token() : new Response('', { status: 200, headers: { 'content-type': 'application/json' } })));
    const r = await runHttp(['buyin', 'authors-square', '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(blank.calls.filter((c) => c.method === 'POST').length, 1, 'no retry');
    assert.equal(r.out, '');
});

test('authors-search over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(() => feedAnswer([creator(1)]));
    const ok = await runHttp(['buyin', 'authors-search', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const url = new URL(fetch.calls[0].url);
    assert.equal(url.origin + url.pathname, 'https://buyin.jinritemai.com/api/authorStatData/seekAuthor');
    assert.deepEqual(Object.fromEntries(url.searchParams), { type: '2', page: '1', refresh: 'true', req_source: '0', query: '', search_id: '', search_source: '1', act_id: '' });
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', 'authors-search', '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(blank.calls.length, 1);
});

test('authors-search, authors-live and authors-square: help says what is fixed, that side effects are unverified, and that contact information is never asked', () => {
    for (const [name, mod] of [['authors-search', authorsSearch], ['authors-live', authorsLive], ['authors-square', authorsSquare]]) {
        assert.ok(mod.help.startsWith(`dy buyin ${name} — `), name);
        assert.match(mod.help.split('\n')[0], / \(read only\)$/, name);
        assert.match(flat(mod.help), /--transport <t>/, name);
        assert.match(flat(mod.help), /empty result means/, name);
        assert.match(flat(mod.help), /not verified/, name);
        assert.match(flat(mod.help), /never asks for\s+contact information|never asks for contact information/, name);
    }
    assert.match(flat(authorsSearch.help), /recommendation\s+state or usage counters/);
    // The two feeds do NOT share their key spellings (checked on the captured answers), and the help no longer says they do.
    assert.match(flat(authorsSquare.help), /spells some keys differently from authors-search's/);
    assert.match(flat(authorsSquare.help), /lowercase gpm_\*_settle keys/);
    assert.match(flat(authorsSquare.help), /highResponseRate and highSettlementRate/);
    assert.doesNotMatch(flat(authorsSquare.help), /Rows are the same as authors-search/);
    assert.match(flat(authorsSearch.help), /authors-square's feed spells some of these keys differently/);
});

// ---- peer-categories -------------------------------------------------------------------------------------------

test('peer-categories: the page\'s lookup request, the tree with sub-categories joined by main id, the shop\'s own category', async () => {
    const answer = {
        st: 0, code: 0, msg: '', log_id: 'testlog',
        data: {
            main_cate: [{ id: 7, label: '测试类目', value: 7 }, { id: 8, label: '测试类目二', value: 0 }],
            first_cate: { 7: [{ id: 701, label: '测试子类一', value: 701 }, { id: 702, label: '测试子类二', value: 3 }], 8: [] },
            shop_cate: [{ id: 8, label: '测试类目二', value: 0 }],
        },
    };
    const fake = fakeTransport(() => answer);
    const r = await run(['buyin', 'peer-categories'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(p(fake.sent[0]), '/square_pc_api/peer/commonMainCate');
    assert.deepEqual(q(fake.sent[0]), { scene: '0' });
    assert.deepEqual(r.json().mainCates, [
        { id: 7, label: '测试类目', subCates: [{ id: 701, label: '测试子类一' }, { id: 702, label: '测试子类二' }] },
        { id: 8, label: '测试类目二', subCates: [] },
    ]);
    assert.deepEqual(r.json().shopCate, { id: 8, label: '测试类目二' });
    assert.doesNotMatch(r.out, /"value"/, 'the platform\'s value field is not the id and is only in --raw');
    const raw = await run(['buyin', 'peer-categories', '--raw'], fakeTransport(() => answer));
    assert.deepEqual(raw.json().response, answer);
    const none = structuredClone(answer);
    none.data.shop_cate = [];
    none.data.first_cate = {};
    const b = await run(['buyin', 'peer-categories'], fakeTransport(() => none));
    assert.equal(b.code, 0, b.err);
    assert.equal(b.json().shopCate, null);
    assert.equal(b.json().mainCates[0].subCates, null, 'a main category the platform gave no sub-category key for is unknown, not empty');
});

test('peer-categories: a changed answer is SCHEMA_MISMATCH; platform errors and login pass through; usage errors send nothing', async () => {
    const broken = {
        'main_cate missing': (a) => { delete a.data.main_cate; },
        'main_cate is an object': (a) => { a.data.main_cate = {}; },
        'main category without id': (a) => { delete a.data.main_cate[0].id; },
        'first_cate missing': (a) => { delete a.data.first_cate; },
        'first_cate is a list': (a) => { a.data.first_cate = []; },
        'a sub-category list is an object': (a) => { a.data.first_cate['7'] = {}; },
        'shop_cate missing': (a) => { delete a.data.shop_cate; },
        'data missing': (a) => { delete a.data; },
    };
    for (const [label, mutate] of Object.entries(broken)) {
        const answer = cateAnswer();
        mutate(answer);
        const r = await run(['buyin', 'peer-categories'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
    const busy = await run(['buyin', 'peer-categories'], fakeTransport(() => ({ st: 6003, code: 6003, msg: '类目服务异常', data: null })));
    assert.match(busy.err, /PLATFORM_ERROR.*code 6003 — 类目服务异常/);
    const login = await run(['buyin', 'peer-categories'], fakeTransport(() => ({ code: 4001, msg: '未登录，请重新登录' })));
    assert.equal(login.code, 77);
    for (const extra of [['--limit', '1'], ['--page-size', '5'], ['--main-cate', '7'], ['--transport', 'http', '--no-open']]) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['buyin', 'peer-categories', ...extra], fake);
        assert.equal(r.code, 2, extra.join(' '));
        assertNothingStarted(fake, extra.join(' '));
    }
    assert.ok(peerCategories.help.startsWith('dy buyin peer-categories — '));
    assert.match(peerCategories.help.split('\n')[0], / \(read only\)$/);
    assert.match(flat(peerCategories.help), /--transport <t>/);
    assert.match(flat(peerCategories.help), /not verified/);
});

// ---- every command closes what it makes; the HTTP form of the commands that had no HTTP test ---------------------------

test('every command makes one transport and closes it: after an answer, after a changed answer, after a platform error and after a login answer', async () => {
    const CASES = [
        [['authors-rank'], () => rankAnswer([rankRow(1)], { total: 1 })],
        [['peer-shops'], (req) => (p(req).endsWith('/commonMainCate') ? cateAnswer() : peerAnswer([shop(1)], { hasMore: false, total: 1 }))],
        [['peer-categories'], () => cateAnswer()],
        [['institutions'], () => plazaAnswer([inst(1)], { total: 1 })],
        [['institutions', '--view', 'trade-rank'], () => tradeAnswer([tradeInst(1)], { total: 1 })],
        [['authors-search'], () => feedAnswer([creator(1)])],
        [['authors-live'], () => liveAnswer([liveRow(1)])],
        [['authors-square'], () => feedAnswer([squareCreator(1)])],
    ];
    const changed = { st: 0, code: 0, msg: '', data: {} }; // passes the JSON / business-code read, fails every page validator
    const refused = { st: 5001, code: 5001, msg: '测试拒绝', data: null }; // a platform business error
    const login = { code: 4001, msg: '登录信息已失效，请重新登录' };
    for (const [argv, good] of CASES) {
        const label = argv.join(' ');
        const kinds = [['an answer', good, 0], ['a changed answer', () => changed, 1], ['a platform error', () => refused, 1], ['a login answer', () => login, 77]];
        for (const [kind, answer, code] of kinds) {
            const fake = fakeTransport(answer);
            const r = await run(['buyin', ...argv], fake);
            assert.equal(r.code, code, `${label}: ${kind}: ${r.err}`);
            assert.equal(fake.made, 1, `${label}: ${kind}: one transport was made`);
            assert.equal(fake.closed, 1, `${label}: ${kind}: and it was closed`);
        }
    }
});

test('institutions (both views), authors-live and peer-categories over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request, never an empty list', async () => {
    const file = sessionAt(['buyin']);
    const cases = [
        {
            argv: ['institutions', '--max-pages', '1'], path: '/api/institution/plaza', good: () => plazaAnswer([inst(1)], { total: 1 }),
            query: { page: '1', pageSize: '20', order_field: '5', order_by: '2', super_captain: '0', trade_top: '0' },
        },
        { argv: ['institutions', '--view', 'trade-rank'], path: '/api/institution/trade_rank/list', good: () => tradeAnswer([tradeInst(1)], { total: 1 }), query: { rank_type: '1' } },
        {
            argv: ['authors-live'], path: '/api/authorStatData/authorListLive', good: () => liveAnswer([liveRow(1)]),
            query: { page: '1', pageSize: '6', filter_has_live_price: 'false', source: '1' },
        },
        { argv: ['peer-categories'], path: '/square_pc_api/peer/commonMainCate', good: () => cateAnswer(), query: { scene: '0' } },
    ];
    for (const c of cases) {
        const label = c.argv.join(' ');
        const argv = ['buyin', ...c.argv, '--transport', 'http', '--session-file', file];
        const fetch = fakeFetch(() => c.good());
        const ok = await runHttp(argv, { fetch, extra: { commands: COMMANDS } });
        assert.equal(ok.code, 0, `${label}: ${ok.err}`);
        assert.equal(fetch.calls.length, 1, label);
        assert.equal(fetch.calls[0].method, 'GET', label);
        const url = new URL(fetch.calls[0].url);
        assert.equal(url.origin + url.pathname, `https://buyin.jinritemai.com${c.path}`, label);
        assert.deepEqual(Object.fromEntries(url.searchParams), c.query, label);
        assert.equal(fetch.calls[0].headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE', label);
        assert.equal(ok.json().transport.kind, 'http', label);
        assert.doesNotMatch(ok.out + ok.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/, label);
        const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
        const r = await runHttp(argv, { fetch: blank, extra: { commands: COMMANDS } });
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/, label);
        assert.match(r.err, /--transport page/, label);
        assert.equal(blank.calls.length, 1, `${label}: no retry`);
        assert.equal(r.out, '', label);
    }
});
