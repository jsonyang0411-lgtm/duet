import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as boost from '../src/commands/qianchuan/boost.mjs';
import * as autoRules from '../src/commands/qianchuan/auto-rules.mjs';
import * as batchTasks from '../src/commands/qianchuan/batch-tasks.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// 千川 part B, the small lists: boost (QC-16), auto-rules (QC-17), batch-tasks (QC-18). The row fields of all three were never
// seen (the captured account had none), so the rows here are made-up objects that only prove "returned as sent". Every value is
// made up; the answers have the structure the 2026-09-28 captures showed.

const COMMANDS = { qianchuan: { boost, 'auto-rules': autoRules, 'batch-tasks': batchTasks } };

/** A transport that answers from a handler and records what was asked. `close` calls are counted. */
function fakeTransport(handler, pageContext = { aavid: '5550001', gfversion: '9.9.9.1' }) {
    const sent = [];
    const state = { closed: 0, made: 0 };
    return {
        sent, state,
        make: () => {
            state.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return pageContext; },
                close() { state.closed += 1; },
            };
        },
    };
}

async function run(argv, fake) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const path = (req) => new URL(req.url).pathname;
const row = (n) => ({ someField: `row-${n}`, nested: { flag: true, n } });

// ---------------------------------------------------------------------------------------------------------------
// What each command sends and reads, as the captures showed.

const BOOST_STATUS = '/ad/api/tool/agw/account/boost/status';
const SPEC = {
    boost: {
        mod: boost, list: '/ad/api/tool/agw/account/boost/list', sizeKey: 'pageSize', before: [BOOST_STATUS], code: 0, message: 'ok',
        /** The list answer: rows under data.raiseList; pagination with numeric page fields and a string totalNum. */
        answer: (rows, { total = rows.length, page = 1, pageSize = 10 } = {}) => ({
            data: { raiseList: rows, pagination: { page, pageSize, totalPage: Math.ceil(total / pageSize), totalNum: String(total) } }, status_code: 0, message: 'ok',
        }),
        answerWith: (data) => ({ data, status_code: 0, message: 'ok' }),
        good: () => ({ raiseList: [], pagination: { page: 1, pageSize: 10, totalPage: 0, totalNum: '0' } }),
        breakers: {
            'data missing': { status_code: 0, message: 'ok' },
            'data is a list': { status_code: 0, message: 'ok', data: [] },
            'list missing': { status_code: 0, message: 'ok', data: { pagination: { totalNum: '0' } } },
            'list is null': { status_code: 0, message: 'ok', data: { raiseList: null, pagination: { totalNum: '0' } } },
            'list is an object': { status_code: 0, message: 'ok', data: { raiseList: {}, pagination: { totalNum: '0' } } },
            'pagination missing': { status_code: 0, message: 'ok', data: { raiseList: [] } },
            'totalNum missing': { status_code: 0, message: 'ok', data: { raiseList: [], pagination: { page: 1 } } },
            'totalNum malformed': { status_code: 0, message: 'ok', data: { raiseList: [], pagination: { totalNum: 'several' } } },
            'totalNum negative': { status_code: 0, message: 'ok', data: { raiseList: [], pagination: { totalNum: '-3' } } },
        },
    },
    'auto-rules': {
        mod: autoRules, list: '/ad/ecom/marketing/api/v1/automaticRules/ruleList', sizeKey: 'pageSize', before: [], code: 0, message: 'success',
        answer: (rows, { total = rows.length, page = 1, pageSize = 10 } = {}) => ({
            data: {
                allowMaxCount: '10', advRuleCount: String(total), ruleList: rows,
                pagination: { page, pageSize, totalPage: Math.ceil(total / pageSize), totalNum: String(total) },
            }, status_code: 0, message: 'success',
        }),
        answerWith: (data) => ({ data, status_code: 0, message: 'success' }),
        good: () => ({ allowMaxCount: '10', advRuleCount: '0', ruleList: [], pagination: { page: 1, pageSize: 10, totalPage: 0, totalNum: '0' } }),
        breakers: {
            'data missing': { status_code: 0, message: 'success' },
            'data is a list': { status_code: 0, message: 'success', data: [] },
            'list missing': { status_code: 0, message: 'success', data: { allowMaxCount: '10', advRuleCount: '0', pagination: { totalNum: '0' } } },
            'list is null': { status_code: 0, message: 'success', data: { ruleList: null, pagination: { totalNum: '0' } } },
            'list is an object': { status_code: 0, message: 'success', data: { ruleList: {}, pagination: { totalNum: '0' } } },
            'list is a string': { status_code: 0, message: 'success', data: { ruleList: 'none', pagination: { totalNum: '0' } } },
            'pagination missing': { status_code: 0, message: 'success', data: { ruleList: [] } },
            'totalNum missing': { status_code: 0, message: 'success', data: { ruleList: [], pagination: { page: 1 } } },
            'totalNum malformed': { status_code: 0, message: 'success', data: { ruleList: [], pagination: { totalNum: 'x' } } },
        },
    },
    'batch-tasks': {
        mod: batchTasks, list: '/ad/api/tool/v1/task/center/get-batch-task-list', sizeKey: 'page_size', before: [], code: 0, message: 'success',
        /** The row list sits one level down, at data.data; the counters are strings. */
        answer: (rows, { total = rows.length, page = 1, pageSize = 10 } = {}) => ({
            data: { data: rows, totalCount: String(total), page: String(page), pageSize: String(pageSize) }, status_code: 0, message: 'success',
        }),
        answerWith: (data) => ({ data, status_code: 0, message: 'success' }),
        good: () => ({ data: [], totalCount: '0', page: '1', pageSize: '10' }),
        breakers: {
            'data missing': { status_code: 0, message: 'success' },
            'data is a list': { status_code: 0, message: 'success', data: [] },
            'row list missing': { status_code: 0, message: 'success', data: { totalCount: '0', page: '1', pageSize: '10' } },
            'row list is null': { status_code: 0, message: 'success', data: { data: null, totalCount: '0' } },
            'row list is an object': { status_code: 0, message: 'success', data: { data: {}, totalCount: '0' } },
            'row list is the outer list': { status_code: 0, message: 'success', data: [], totalCount: '0' },
            'totalCount missing': { status_code: 0, message: 'success', data: { data: [], page: '1', pageSize: '10' } },
            'totalCount malformed': { status_code: 0, message: 'success', data: { data: [], totalCount: 'a lot' } },
            'totalCount negative': { status_code: 0, message: 'success', data: { data: [], totalCount: '-1' } },
        },
    },
};

const statusAnswer = (over = {}) => ({ data: { status: 1, authForAdLab: true, guideToAccountBoostSwitch: false, guideText: '测试引导文案', ...over }, status_code: 0, message: 'ok' });

/** A handler for a command: the status read (boost only) answers the status, the list read answers `list(req)`. */
const handler = (spec, list, status = statusAnswer()) => (req) => (spec.before.includes(path(req)) ? status : list(req));

/** The requests of a run that were list reads. */
const listReads = (fake, spec) => fake.sent.filter((x) => path(x) === spec.list);

// ---------------------------------------------------------------------------------------------------------------
// qianchuan boost — status first, then the list, as the page sends them

test('boost: status then list, each with the page\'s query; the status is projected, the empty list is complete', async () => {
    const spec = SPEC.boost;
    const fake = fakeTransport(handler(spec, () => spec.answer([])));
    const r = await run(['qianchuan', 'boost'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => [x.method, path(x)]), [['GET', BOOST_STATUS], ['GET', spec.list]]);
    assert.deepEqual(q(fake.sent[0]), { aavid: '5550001', gfversion: '9.9.9.1' });
    assert.deepEqual(q(fake.sent[1]), { page: '1', pageSize: '10', aavid: '5550001', gfversion: '9.9.9.1' });
    assert.equal(fake.sent[0].body, null);
    const res = r.json();
    assert.deepEqual(res.status, { status: 1, authForAdLab: true, guideToAccountBoostSwitch: false, guideText: '测试引导文案' });
    assert.deepEqual(res.rows, []);
    assert.equal(res.total, 0);
    assert.equal(res.returned, 0);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.equal(fake.state.closed, 1);
});

test('boost: a status without its code is SCHEMA_MISMATCH after ONE request (the list is not read); other status fields may be absent', async () => {
    const spec = SPEC.boost;
    const bad = {
        'data missing': { status_code: 0, message: 'ok' },
        'data is null': { status_code: 0, message: 'ok', data: null },
        'data is a list': { status_code: 0, message: 'ok', data: [] },
        'status missing': statusAnswer({ status: undefined }),
        'status is a string': statusAnswer({ status: '1' }),
        'status is an object': statusAnswer({ status: {} }),
    };
    for (const [name, answer] of Object.entries(bad)) {
        const fake = fakeTransport(handler(spec, () => spec.answer([]), answer));
        const r = await run(['qianchuan', 'boost'], fake);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', name);
        assert.equal(fake.sent.length, 1, name);
        assert.equal(fake.state.closed, 1, name);
    }
    const sparse = fakeTransport(handler(spec, () => spec.answer([]), { status_code: 0, message: 'ok', data: { status: 0 } }));
    const r = await run(['qianchuan', 'boost'], sparse);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().status, { status: 0, authForAdLab: null, guideToAccountBoostSwitch: null, guideText: null }, 'a real status 0 stays 0; absent fields are null');
});

test('boost: a status field of another type than the captured one is SCHEMA_MISMATCH after ONE request; a null one is null, and "" is no text', async () => {
    const spec = SPEC.boost;
    const bad = {
        'authForAdLab text': [{ authForAdLab: 'yes' }, '一键起量 status: "authForAdLab" is "yes", not true/false'],
        'authForAdLab a number': [{ authForAdLab: 1 }, '"authForAdLab" is a number (1), not true/false'],
        'guideToAccountBoostSwitch text': [{ guideToAccountBoostSwitch: 'false' }, '"guideToAccountBoostSwitch" is "false", not true/false'],
        'guideText a number': [{ guideText: 5 }, '"guideText" is a number (5), not text'],
        'guideText an object': [{ guideText: {} }, '"guideText" is an object, not text'],
        'guideText a list': [{ guideText: [] }, '"guideText" is a list, not text'],
    };
    for (const [name, [over, says]] of Object.entries(bad)) {
        const fake = fakeTransport(handler(spec, () => spec.answer([]), statusAnswer(over)));
        const r = await run(['qianchuan', 'boost'], fake);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.ok(r.err.includes(says), `${name}: the message says «${says}», got: ${r.err.split('\n')[0]}`);
        assert.equal(r.out, '', name);
        assert.equal(fake.sent.length, 1, `${name}: the list is not read`);
        assert.equal(fake.state.closed, 1, name);
    }
    // What the message shows of a value of the wrong kind: a string is quoted and cut after 40 characters.
    for (const [field, expected, values] of [
        ['authForAdLab', 'true/false', [[5, 'a number (5)'], [[], 'a list'], [{}, 'an object'], ['a'.repeat(40), `"${'a'.repeat(40)}"`], ['a'.repeat(41), `"${'a'.repeat(40)}…"`]]],
        ['guideText', 'text', [[true, 'a boolean (true)'], [5, 'a number (5)'], [[], 'a list'], [{}, 'an object']]],
    ]) {
        for (const [value, shown] of values) {
            const fake = fakeTransport(handler(spec, () => spec.answer([]), statusAnswer({ [field]: value })));
            const r = await run(['qianchuan', 'boost'], fake);
            assert.equal(r.code, 1, `${field} ${shown}`);
            assert.ok(r.err.includes(`一键起量 status: "${field}" is ${shown}, not ${expected}`), `${field} ${shown}: ${r.err.split('\n')[0]}`);
            assert.match(r.err, /Nothing was concluded from this answer/, `${field} ${shown}`);
        }
    }
    const nulls = await run(['qianchuan', 'boost'], fakeTransport(handler(spec, () => spec.answer([]), statusAnswer({ authForAdLab: null, guideToAccountBoostSwitch: null, guideText: '' }))));
    assert.equal(nulls.code, 0, nulls.err);
    assert.deepEqual(nulls.json().status, { status: 1, authForAdLab: null, guideToAccountBoostSwitch: null, guideText: null });
    const flipped = await run(['qianchuan', 'boost'], fakeTransport(handler(spec, () => spec.answer([]), statusAnswer({ authForAdLab: false, guideToAccountBoostSwitch: true }))));
    assert.deepEqual(flipped.json().status, { status: 1, authForAdLab: false, guideToAccountBoostSwitch: true, guideText: '测试引导文案' }, 'each flag is read from its own field');
});

test('boost: --raw gives the status as the whole platform answer', async () => {
    const spec = SPEC.boost;
    const status = statusAnswer();
    status.data.somethingNew = [1, 2];
    const r = await run(['qianchuan', 'boost', '--raw'], fakeTransport(handler(spec, () => spec.answer([]), status)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().status, status);
});

test('boost: a login answer on the status read is 77 and the list is never read', async () => {
    const fake = fakeTransport(() => ({ status_code: 40001, message: '登录失效，请重新登录' }));
    const r = await run(['qianchuan', 'boost'], fake);
    assert.equal(r.code, 77);
    assert.match(r.err, /SESSION_EXPIRED/);
    assert.equal(fake.sent.length, 1);
});

test('boost: a business error on the list read passes through with its code and words, after the status was read', async () => {
    const spec = SPEC.boost;
    const fake = fakeTransport(handler(spec, () => ({ status_code: 2001, message: '服务器开小差' })));
    const r = await run(['qianchuan', 'boost'], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*一键起量 list page 1.*status_code 2001 — 服务器开小差/);
    assert.equal(fake.sent.length, 2);
});

// ---------------------------------------------------------------------------------------------------------------
// The three small lists share their rules: rows as the platform sent them, checked lists, honest paging, usage errors first.

for (const [name, spec] of Object.entries(SPEC)) {
    const cmd = ['qianchuan', name];

    test(`${name}: rows are returned exactly as the platform sent them (nothing is projected), with the platform total`, async () => {
        const rows = [row(1), row(2)];
        const fake = fakeTransport(handler(spec, () => spec.answer(rows, { total: 2 })));
        const r = await run(cmd, fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().rows, rows);
        assert.equal(r.json().total, 2);
        assert.equal(r.json().returned, 2);
        assert.equal(r.json().complete, true);
        assert.equal(r.json().rowShape, 'unverified', 'no row of this list has been seen live, and a result with rows says so');
        const raw = await run([...cmd, '--raw'], fakeTransport(handler(spec, () => spec.answer(rows, { total: 2 }))));
        assert.deepEqual(raw.json().rows, rows, '--raw changes nothing for rows that are already as sent');
        assert.equal(raw.json().rowShape, 'unverified');
    });

    test(`${name}: the list request is the page's (method, path, page and size keys) and an empty answer is complete`, async () => {
        const fake = fakeTransport(handler(spec, () => spec.answerWith(spec.good())));
        const r = await run(cmd, fake);
        assert.equal(r.code, 0, r.err);
        const [req] = listReads(fake, spec);
        assert.equal(req.method, 'GET');
        assert.equal(req.body, null);
        assert.deepEqual(q(req), { page: '1', [spec.sizeKey]: '10', aavid: '5550001', gfversion: '9.9.9.1' });
        const res = r.json();
        assert.deepEqual(res.rows, []);
        assert.equal(res.total, 0);
        assert.equal(res.complete, true);
        assert.equal('rowShape' in res, false, 'an empty list has no rows to say anything about');
        assert.equal(listReads(fake, spec).length, 1);
    });

    test(`${name}: an answer that is not the seen shape is SCHEMA_MISMATCH (exit 1), never an empty list`, async () => {
        for (const [why, answer] of Object.entries(spec.breakers)) {
            const fake = fakeTransport(handler(spec, () => answer));
            const r = await run(cmd, fake);
            assert.equal(r.code, 1, `${name} / ${why}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, `${name} / ${why}`);
            assert.equal(r.out, '', `${name} / ${why}: nothing is printed as a result`);
            assert.equal(fake.state.closed, 1, `${name} / ${why}: the transport is closed on failure too`);
        }
    });

    test(`${name}: a business error passes through with its code and words; a login answer is 77`, async () => {
        const business = fakeTransport(handler(spec, () => ({ status_code: 3001, message: '会话缓存信息已失效', data: {} })));
        const a = await run(cmd, business);
        assert.equal(a.code, 1);
        assert.match(a.err, /\[PLATFORM_ERROR\].*status_code 3001 — 会话缓存信息已失效/);
        const login = await run(cmd, fakeTransport(handler(spec, () => ({ status_code: 40001, message: '请先登录' }))));
        assert.equal(login.code, 77);
        assert.match(login.err, /SESSION_EXPIRED/);
        assert.match(login.err, /请先登录/);
    });

    test(`${name}: several pages, the platform total decides when to stop, and a short last page ends the read`, async () => {
        const all = [1, 2, 3, 4, 5].map(row);
        const fake = fakeTransport(handler(spec, (req) => {
            const p = q(req);
            const size = Number(p[spec.sizeKey]);
            const from = (Number(p.page) - 1) * size;
            return spec.answer(all.slice(from, from + size), { total: 5, page: Number(p.page), pageSize: size });
        }));
        const r = await run([...cmd, '--page-size', '2'], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(listReads(fake, spec).map((x) => [q(x).page, q(x)[spec.sizeKey]]), [['1', '2'], ['2', '2'], ['3', '2']]);
        assert.deepEqual(r.json().rows, all);
        assert.equal(r.json().total, 5);
        assert.equal(r.json().complete, true);
        assert.equal(r.json().pages, 3);
    });

    test(`${name}: a short page does not end the read while the platform total says more rows exist; an empty page before the total is reached leaves it incomplete`, async () => {
        // Total 4 at page size 3, but page 1 answers only 2 rows: the read goes on to page 2 and reaches the total.
        const short = fakeTransport(handler(spec, (req) => {
            const page = Number(q(req).page);
            return spec.answer(page === 1 ? [row('s1'), row('s2')] : [row('s3'), row('s4')], { total: 4, page, pageSize: 3 });
        }));
        const a = await run([...cmd, '--page-size', '3'], short);
        assert.equal(a.code, 0, a.err);
        assert.deepEqual(a.json().rows.map((x) => x.nested.n), ['s1', 's2', 's3', 's4']);
        assert.equal(a.json().complete, true);
        assert.equal(listReads(short, spec).length, 2);
        // The platform says 4 rows but page 2 is empty: the read stops there and does not claim to be complete.
        const gap = fakeTransport(handler(spec, (req) => {
            const page = Number(q(req).page);
            return spec.answer(page === 1 ? [row('g1'), row('g2')] : [], { total: 4, page, pageSize: 3 });
        }));
        const b = await run([...cmd, '--page-size', '3'], gap);
        assert.equal(b.code, 0, b.err);
        assert.equal(b.json().returned, 2);
        assert.equal(b.json().total, 4);
        assert.equal(b.json().complete, false, 'fewer rows than the platform\'s own total is not a complete read');
        assert.equal(listReads(gap, spec).length, 2);
    });

    test(`${name}: --limit and --max-pages end the read early and say it is not complete`, async () => {
        const pageOf = (page) => [row(`${page}a`), row(`${page}b`)];
        const make = () => fakeTransport(handler(spec, (req) => spec.answer(pageOf(Number(q(req).page)), { total: 40, page: Number(q(req).page), pageSize: 2 })));
        const limitedFake = make();
        const limited = await run([...cmd, '--page-size', '2', '--limit', '3'], limitedFake);
        assert.equal(limited.code, 0, limited.err);
        assert.equal(listReads(limitedFake, spec).length, 2, 'ceil(3 / 2) list reads');
        assert.equal(limited.json().returned, 3);
        assert.equal(limited.json().complete, false);
        assert.equal(limited.json().total, 40);
        const cappedFake = make();
        const capped = await run([...cmd, '--page-size', '2', '--max-pages', '2'], cappedFake);
        assert.equal(capped.code, 0, capped.err);
        assert.equal(listReads(cappedFake, spec).length, 2);
        assert.equal(capped.json().returned, 4);
        assert.equal(capped.json().complete, false);
        assert.equal(capped.json().pages, 2);
    });

    test(`${name}: a page that opens with the same first row as an earlier page is refused`, async () => {
        const fake = fakeTransport(handler(spec, () => spec.answer([row('same'), row('other')], { total: 6, pageSize: 2 })));
        const r = await run([...cmd, '--page-size', '2'], fake);
        assert.equal(r.code, 1);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*page 2 opens with the same first row as page 1/);
        assert.equal(listReads(fake, spec).length, 2);
    });

    test(`${name}: usage errors are raised before any request is sent`, async () => {
        const cases = [
            [['--page-size', '0'], /--page-size must be a positive integer/],
            [['--page-size', '51'], /--page-size must be at most 50/],
            [['--limit', 'abc'], /--limit must be a positive integer/],
            [['--max-pages', '0'], /--max-pages must be a positive integer/],
            [['--aavid', 'abc'], /--aavid must be digits/],
            [['--nonsense'], /unknown option --nonsense/],
            [['--goal', 'live'], /unknown option --goal/],
        ];
        for (const [flags, message] of cases) {
            const fake = fakeTransport(() => { throw new Error('must not send'); });
            const r = await run([...cmd, ...flags], fake);
            assert.equal(r.code, 2, `${name} ${flags.join(' ')}`);
            assert.match(r.err, message, `${name} ${flags.join(' ')}`);
            assert.equal(fake.sent.length, 0, `${name} ${flags.join(' ')}: nothing was sent`);
            assert.equal(fake.state.made, 0, `${name} ${flags.join(' ')}: not even the transport was made`);
        }
        const noTab = fakeTransport(() => { throw new Error('must not send'); }, { aavid: null });
        const r = await run(cmd, noTab);
        assert.equal(r.code, 2);
        assert.match(r.err, /no advertiser account/);
        assert.equal(noTab.sent.length, 0);
    });

    test(`${name}: --aavid overrides the tab, and a tab without gfversion sends the account only`, async () => {
        const fake = fakeTransport(handler(spec, () => spec.answerWith(spec.good())), { aavid: '5550001', gfversion: null });
        const r = await run([...cmd, '--aavid', '777'], fake);
        assert.equal(r.code, 0, r.err);
        for (const req of fake.sent) {
            assert.equal(q(req).aavid, '777');
            assert.equal('gfversion' in q(req), false);
        }
    });

    test(`${name}: a bad --aavid is refused before the transport is made: the usage error, not a missing session file or an unreachable Chrome`, async () => {
        for (const how of [['--session-file', '/nonexistent/dy-session.json'], ['--session-from', 'chrome']]) {
            const none = fakeFetch(() => { throw new Error('must not send'); });
            const r = await httpRun([...cmd, '--transport', 'http', ...how, '--aavid', 'abc'], { fetch: none, extra: { commands: COMMANDS } });
            assert.equal(r.code, 2, how[0]);
            assert.match(r.err, /--aavid must be digits/, how[0]);
            assert.doesNotMatch(r.err, /NO_SESSION_FILE|CDP_UNREACHABLE/, `${how[0]}: nothing about the environment was tried first`);
            assert.equal(none.calls.length, 0, how[0]);
        }
    });

    test(`${name} over HTTP: the same GET through fetch with the session's account; an empty 200 is SCHEMA_MISMATCH after exactly one request`, async () => {
        const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '9.9.9.1' } });
        const fetch = fakeFetch(({ url }) => (spec.before.includes(url.pathname) ? statusAnswer() : spec.answer([row(1)])));
        const ok = await httpRun([...cmd, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
        assert.equal(ok.code, 0, ok.err);
        assert.deepEqual(fetch.calls.map((c) => c.method), fetch.calls.map(() => 'GET'), 'reads only');
        const list = fetch.calls.find((c) => new URL(c.url).pathname === spec.list);
        assert.equal(new URL(list.url).origin, 'https://qianchuan.jinritemai.com');
        assert.deepEqual(Object.fromEntries(new URL(list.url).searchParams), { page: '1', [spec.sizeKey]: '10', aavid: '5550001', gfversion: '9.9.9.1' });
        assert.equal(list.body, undefined);
        assert.equal(ok.json().transport.kind, 'http');
        assert.equal(ok.json().transport.platformRequests, fetch.calls.length);
        assert.deepEqual(ok.json().rows, [row(1)]);

        const empty = fakeFetch(() => new Response('', { status: 200 }));
        const bad = await httpRun([...cmd, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
        assert.equal(bad.code, 1);
        assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
        assert.match(bad.err, /--transport page/);
        assert.equal(bad.out, '', 'no result is printed');
        assert.equal(empty.calls.length, 1, 'no retry, and nothing after the first read is tried');

        const noAccount = sessionAt(['qianchuan']);
        const none = fakeFetch(() => { throw new Error('must not send'); });
        const r = await httpRun([...cmd, '--transport', 'http', '--session-file', noAccount], { fetch: none, extra: { commands: COMMANDS } });
        assert.equal(r.code, 2);
        assert.match(r.err, /no advertiser account: the session holds none/);
        assert.equal(none.calls.length, 0);
    });
}

// ---------------------------------------------------------------------------------------------------------------
// Command-specific

test('auto-rules: the two counters come from the first answer as whole numbers, each read from its own field', async () => {
    const spec = SPEC['auto-rules'];
    const fake = fakeTransport(handler(spec, () => spec.answerWith({ ...spec.good(), allowMaxCount: '20', advRuleCount: '3' })));
    const r = await run(['qianchuan', 'auto-rules'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().allowMaxCount, 20);
    assert.equal(r.json().advRuleCount, 3);
    const numbers = await run(['qianchuan', 'auto-rules'], fakeTransport(handler(spec, () => spec.answerWith({ ...spec.good(), allowMaxCount: 20, advRuleCount: 3 }))));
    assert.deepEqual([numbers.json().allowMaxCount, numbers.json().advRuleCount], [20, 3], 'a JSON number is as good as a string of digits');
    const zero = await run(['qianchuan', 'auto-rules'], fakeTransport(handler(spec, () => spec.answerWith({ ...spec.good(), allowMaxCount: '0', advRuleCount: '0' }))));
    assert.deepEqual([zero.json().allowMaxCount, zero.json().advRuleCount], [0, 0], 'a real 0 stays 0');
});

test('auto-rules: a message shows what it got, and a long text is cut after 40 characters', async () => {
    const spec = SPEC['auto-rules'];
    const base = { ruleList: [], pagination: { page: 1, pageSize: 10, totalPage: 0, totalNum: '0' } };
    const said = [
        [undefined, 'missing'], [null, 'null'], [[], 'a list'], [{}, 'an object'], [true, 'a boolean (true)'], [5.5, 'a number (5.5)'],
        ['a'.repeat(40), `"${'a'.repeat(40)}"`], ['a'.repeat(41), `"${'a'.repeat(40)}…"`],
    ];
    for (const [value, shown] of said) {
        const fake = fakeTransport(handler(spec, () => spec.answerWith({ ...base, allowMaxCount: '20', advRuleCount: value })));
        const r = await run(['qianchuan', 'auto-rules'], fake);
        assert.equal(r.code, 1, shown);
        assert.ok(r.err.includes(`自动规则 page 1: "advRuleCount" is ${shown}, not a whole number`), `${shown}: ${r.err.split('\n')[0]}`);
        assert.match(r.err, /Nothing was concluded from this answer/, shown);
    }
});

test('auto-rules: both counters were in the captured answer, so a missing, malformed or negative one is SCHEMA_MISMATCH — never a null that reads as "none reported"', async () => {
    const spec = SPEC['auto-rules'];
    const base = { ruleList: [], pagination: { page: 1, pageSize: 10, totalPage: 0, totalNum: '0' } };
    const cases = {
        'both missing': [{}, '自动规则 page 1: "allowMaxCount" is missing, not a whole number'],
        'allowMaxCount missing': [{ advRuleCount: '3' }, '"allowMaxCount" is missing, not a whole number'],
        'advRuleCount missing': [{ allowMaxCount: '20' }, '"advRuleCount" is missing, not a whole number'],
        'allowMaxCount renamed': [{ allowMaxCountX: '20', advRuleCount: '3' }, '"allowMaxCount" is missing, not a whole number'],
        'allowMaxCount null': [{ allowMaxCount: null, advRuleCount: '3' }, '"allowMaxCount" is null, not a whole number'],
        'allowMaxCount malformed': [{ allowMaxCount: 'many', advRuleCount: '3' }, '"allowMaxCount" is "many", not a whole number'],
        'advRuleCount an object': [{ allowMaxCount: '20', advRuleCount: {} }, '"advRuleCount" is an object, not a whole number'],
        'allowMaxCount negative': [{ allowMaxCount: '-1', advRuleCount: '3' }, '"allowMaxCount" is "-1", not a whole number'],
        'advRuleCount a negative number': [{ allowMaxCount: '20', advRuleCount: -2 }, '"advRuleCount" is a number (-2), not a whole number'],
        'advRuleCount a fraction': [{ allowMaxCount: '20', advRuleCount: 1.5 }, '"advRuleCount" is a number (1.5), not a whole number'],
    };
    for (const [name, [counters, says]] of Object.entries(cases)) {
        const fake = fakeTransport(handler(spec, () => spec.answerWith({ ...base, ...counters })));
        const r = await run(['qianchuan', 'auto-rules'], fake);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.ok(r.err.includes(says), `${name}: the message says «${says}», got: ${r.err.split('\n')[0]}`);
        assert.equal(r.out, '', name);
        assert.equal(fake.sent.length, 1, name);
        assert.equal(fake.state.closed, 1, name);
    }
});

test('auto-rules: the counters of the first page are the ones reported when there are several pages', async () => {
    const spec = SPEC['auto-rules'];
    const fake = fakeTransport(handler(spec, (req) => {
        const page = Number(q(req).page);
        return spec.answerWith({
            allowMaxCount: '10', advRuleCount: page === 1 ? '3' : '4', ruleList: page === 1 ? [row(1), row(2)] : [row(3)],
            pagination: { page, pageSize: 2, totalPage: 2, totalNum: '3' },
        });
    }));
    const r = await run(['qianchuan', 'auto-rules', '--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().advRuleCount, 3);
    assert.equal(r.json().returned, 3);
});

test('batch-tasks: the page size key is page_size (not pageSize) and the row list is read from data.data', async () => {
    const spec = SPEC['batch-tasks'];
    const fake = fakeTransport(handler(spec, () => spec.answer([row(1)])));
    const r = await run(['qianchuan', 'batch-tasks', '--page-size', '20'], fake);
    assert.equal(r.code, 0, r.err);
    const req = listReads(fake, spec)[0];
    assert.equal(q(req).page_size, '20');
    assert.equal('pageSize' in q(req), false);
    assert.deepEqual(r.json().rows, [row(1)]);
    // A list at the outer level (as the other two endpoints have it) is not this endpoint's shape.
    const wrongLevel = await run(['qianchuan', 'batch-tasks'], fakeTransport(handler(spec, () => ({ status_code: 0, message: 'success', data: { totalCount: '1', list: [row(1)] } }))));
    assert.equal(wrongLevel.code, 1);
    assert.match(wrongLevel.err, /row list at data\.data.*"data" is missing, not a list/, 'the message says which "data" is meant');
});

test('boost: rows past the first page are read and the status is read only once', async () => {
    const spec = SPEC.boost;
    const fake = fakeTransport(handler(spec, (req) => {
        const page = Number(q(req).page);
        return spec.answer(page === 1 ? [row(1), row(2)] : [row(3)], { total: 3, page, pageSize: 2 });
    }));
    const r = await run(['qianchuan', 'boost', '--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.filter((x) => path(x) === BOOST_STATUS).length, 1);
    assert.equal(listReads(fake, spec).length, 2);
    assert.deepEqual(r.json().rows, [row(1), row(2), row(3)]);
});

// ---------------------------------------------------------------------------------------------------------------
// The help text

test('help: each list command says only an empty list has been seen, that rows carry rowShape "unverified", what --raw does, and names the paging and transport options; --help sends nothing', async () => {
    const rawLine = {
        boost: /^ {2}--raw +the status becomes the whole platform answer; the rows are never projected/m,
        'auto-rules': /^ {2}--raw +accepted like the other lists; the rows are never projected, so it changes nothing$/m,
        'batch-tasks': /^ {2}--raw +accepted like the other lists; the rows are never projected, so it changes nothing$/m,
    };
    for (const name of ['boost', 'auto-rules', 'batch-tasks']) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['qianchuan', name, '--help'], fake);
        assert.equal(r.code, 0, name);
        assert.match(r.out, new RegExp(`^dy qianchuan ${name} — .*\\(read only\\)`), name);
        assert.match(r.out, /EMPTY/, `${name}: says only an empty list has been seen`);
        assert.match(r.out, /rowShape: "unverified"/, `${name}: says what a result with rows carries`);
        assert.match(r.out, rawLine[name], `${name}: says what --raw does (the shared line about projected columns does not apply)`);
        assert.doesNotMatch(r.out, /instead of the projected columns/, `${name}: no projection is offered`);
        for (const flag of ['--page-size', '--limit', '--max-pages', '--raw', '--transport <t>', '--aavid <id>']) assert.ok(r.out.includes(flag), `${name}: ${flag}`);
        assert.equal(fake.sent.length, 0, name);
    }
    assert.match((await run(['qianchuan', 'auto-rules', '--help'], fakeTransport(() => ({})))).out, /a missing or\nmalformed one is a SCHEMA_MISMATCH, not a null/, 'auto-rules: the counters are required');
    assert.match((await run(['qianchuan', 'boost', '--help'], fakeTransport(() => ({})))).out, /another type than the captured one is a SCHEMA_MISMATCH \(a missing one is null\)/, 'boost: the status typing is stated');
});
