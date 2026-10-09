import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as budgetMinLimits from '../src/commands/qianchuan/budget-min-limits.mjs';
import { PAGE_DEFAULTS, PATH, limitsOf } from '../src/commands/qianchuan/budget-min-limits.mjs';
import { CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, raw, runWith } from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan budget-min-limits` (QC-14 / QC-08): GET get-libra-min-budget-limit, seen on the wire on every 千川 page (2026-09-28): data { libraMinLimit: int,
// searchMinBudget: int }. Every number here is made up.

const COMMANDS = { qianchuan: { 'budget-min-limits': budgetMinLimits } };
const run = (argv, fake) => runWith(['qianchuan', 'budget-min-limits', ...argv], fake, COMMANDS);
const answer = (data) => ({ status_code: 0, message: 'success', data });

test('the request is the captured one: a GET of the path with the account\'s aavid and gfversion only, no body', async () => {
    const fake = fakeTransport(() => answer({ libraMinLimit: 333, searchMinBudget: 111 }));
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(pathOf(req), PATH);
    assert.equal(PATH, '/ad/api/creation/v1/ad/get-libra-min-budget-limit');
    assert.deepEqual([...new URL(req.url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.equal(req.body, null);
    assertClosed(fake);
});

test('the answer: both values in yuan as sent, and what the page would use beside each (its own default only for a 0)', async () => {
    const r = await run([], fakeTransport(() => answer({ libraMinLimit: 333, searchMinBudget: 111 })));
    const j = r.json();
    assert.deepEqual(j.libraMinLimit, { yuan: 333, pageWouldUse: 333 });
    assert.deepEqual(j.searchMinBudget, { yuan: 111, pageWouldUse: 111 });
    assert.match(j.units, /yuan/);
    assert.equal(j.raw, undefined);
    const zero = (await run([], fakeTransport(() => answer({ libraMinLimit: 0, searchMinBudget: 0 })))).json();
    assert.deepEqual(zero.libraMinLimit, { yuan: 0, pageWouldUse: PAGE_DEFAULTS.libraMinLimit });
    assert.deepEqual(zero.searchMinBudget, { yuan: 0, pageWouldUse: PAGE_DEFAULTS.searchMinBudget });
    assert.deepEqual(PAGE_DEFAULTS, { libraMinLimit: 300, searchMinBudget: 100 });
    const withRaw = (await run(['--raw'], fakeTransport(() => answer({ libraMinLimit: 300, searchMinBudget: 100 })))).json();
    assert.deepEqual(withRaw.raw, answer({ libraMinLimit: 300, searchMinBudget: 100 }));
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never "no minimum"', async () => {
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data null': { status_code: 0, message: 'ok', data: null },
        'data a list': answer([]),
        'libraMinLimit missing': answer({ searchMinBudget: 100 }),
        'searchMinBudget missing': answer({ libraMinLimit: 300 }),
        'libraMinLimit null': answer({ libraMinLimit: null, searchMinBudget: 100 }),
        'libraMinLimit text digits': answer({ libraMinLimit: '300', searchMinBudget: 100 }),
        'searchMinBudget a fraction': answer({ libraMinLimit: 300, searchMinBudget: 100.5 }),
        'libraMinLimit negative': answer({ libraMinLimit: -1, searchMinBudget: 100 }),
        'searchMinBudget a boolean': answer({ libraMinLimit: 300, searchMinBudget: true }),
        'libraMinLimit above 2^53': answer({ libraMinLimit: 2 ** 60, searchMinBudget: 100 }),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await run([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
    }
    assert.throws(() => limitsOf(answer({ libraMinLimit: 300 }), 'x'), /SCHEMA_MISMATCH.*"searchMinBudget" is missing/);
    assert.throws(() => limitsOf(answer({ libraMinLimit: -3, searchMinBudget: 1 }), 'x'), /"libraMinLimit" is the number -3/);
});

test('a platform error passes through; the login words are 77; a wall is 76 with one request; usage errors come before any transport', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    const r = await run([], refused);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*40003.*无权限/);
    assertClosed(refused);
    assert.equal((await run([], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run([], wall)).code, 76);
    assert.equal(wall.sent.length, 1);
    for (const argv of [['--aavid', 'x1'], ['--id', '1'], ['--bogus'], ['--transport', 'carrier-pigeon']]) {
        const fake = fakeTransport(() => answer({ libraMinLimit: 300, searchMinBudget: 100 }));
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
});

test('over HTTP the same GET goes through fetch with the session\'s account; an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => answer({ libraMinLimit: 300, searchMinBudget: 100 }));
    const r = await httpRun(['qianchuan', 'budget-min-limits', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    assert.equal(ok.calls[0].method, 'GET');
    assert.equal(new URL(ok.calls[0].url).pathname, PATH);
    assert.equal(new URL(ok.calls[0].url).searchParams.get('aavid'), CONTEXT.aavid);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'budget-min-limits', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1);
});

test('--help says what the numbers are, where they come from, the units and the page\'s defaults', async () => {
    const r = await runWith(['qianchuan', 'budget-min-limits', '--help'], null, COMMANDS);
    assert.equal(r.code, 0);
    const text = r.out;
    assert.match(text, /^dy qianchuan budget-min-limits — /);
    assert.match(text, /grade A/);
    assert.match(text, /yuan/);
    assert.match(text, /300/);
    assert.match(text, /HTTP form has not been sampled/);
});
