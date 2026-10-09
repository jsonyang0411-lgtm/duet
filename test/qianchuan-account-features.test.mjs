import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as accountFeatures from '../src/commands/qianchuan/account-features.mjs';
import { featureFlags } from '../src/commands/qianchuan/account-features.mjs';
import {
    CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, queryOf, raw, runWith,
} from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan account-features` (QC-01): the flag map the pages keep as window.whiteList. The answer shape is CAPTURED (57 requests: 622 keys, 621 booleans and one whole number);
// the flag names below are made up. Each flag has its own name and value; the projection is a LIST so that no key can shadow another.

const COMMANDS = { qianchuan: { 'account-features': accountFeatures } };
const PATH = '/ad/api/v1/account/user/get-whitelist';
const FLAGS = { zeta_gate: true, alpha_gate: false, Mid_Gate: true, beta_switch: false, gamma_code: 7, alpha_two: true };
const answer = (data = FLAGS) => ({ status_code: 0, message: 'success', data });
const run = (argv, fake) => runWith(['qianchuan', 'account-features', ...argv], fake, COMMANDS);

test('the request is the page\'s start-up read: GET get-whitelist with the account alone', async () => {
    const fake = fakeTransport(() => answer());
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(pathOf(fake.sent[0]), PATH);
    assert.deepEqual(queryOf(fake.sent[0]), { aavid: CONTEXT.aavid }, 'the captured start-up request carries no gfversion');
    assert.equal(fake.sent[0].body, null);
    assertClosed(fake);
});

test('counts cover the whole map; the list is sorted by name; a whole-number flag stays a number', async () => {
    const r = await run([], fakeTransport(() => answer()));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.total, res.enabled, res.disabled, res.numeric, res.matched, res.returned], [6, 3, 2, 1, 6, 6]);
    assert.deepEqual(res.flags.map((f) => f.name), ['Mid_Gate', 'alpha_gate', 'alpha_two', 'beta_switch', 'gamma_code', 'zeta_gate']);
    assert.deepEqual(res.flags.find((f) => f.name === 'gamma_code'), { name: 'gamma_code', value: 7 });
    assert.deepEqual(res.filter, { name: null, enabled: false, disabled: false });
    assert.match(res.evidence.grade, /^A/);
});

test('the filters: a name (case-insensitive substring), only enabled, only disabled, a limit — the counts stay those of the whole map', async () => {
    const fake = () => fakeTransport(() => answer());
    const byName = (await run(['--name', 'GATE'], fake())).json();
    assert.deepEqual(byName.flags.map((f) => f.name), ['Mid_Gate', 'alpha_gate', 'zeta_gate']);
    assert.deepEqual([byName.total, byName.matched, byName.returned], [6, 3, 3]);
    const on = (await run(['--enabled'], fake())).json();
    assert.deepEqual(on.flags.map((f) => f.name), ['Mid_Gate', 'alpha_two', 'zeta_gate']);
    const off = (await run(['--disabled', '--name', 'alpha'], fake())).json();
    assert.deepEqual(off.flags, [{ name: 'alpha_gate', value: false }]);
    const limited = (await run(['--limit', '2'], fake())).json();
    assert.deepEqual([limited.matched, limited.returned, limited.flags.map((f) => f.name)], [6, 2, ['Mid_Gate', 'alpha_gate']]);
    assert.deepEqual((await run(['--name', 'no-such'], fake())).json().flags, []);
    // a number is neither enabled nor disabled
    assert.equal((await run(['--enabled', '--name', 'gamma'], fake())).json().flags.length, 0);
    assert.equal((await run(['--disabled', '--name', 'gamma'], fake())).json().flags.length, 0);
});

test('a flag named like a prototype key is a plain entry of the list (own keys only); --raw keeps the platform\'s data object', async () => {
    const text = '{"status_code":0,"message":"ok","data":{"__proto__":true,"constructor":false,"toString":true,"plain_flag":false}}';
    const r = await run([], fakeTransport(() => text));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().flags.map((f) => [f.name, f.value]), [['__proto__', true], ['constructor', false], ['plain_flag', false], ['toString', true]]);
    assert.deepEqual([r.json().total, r.json().enabled], [4, 2]);
    const rawRun = await run(['--raw'], fakeTransport(() => answer()));
    assert.deepEqual(rawRun.json().raw, FLAGS);
    assert.equal(rawRun.json().flags, undefined);
    assert.equal((await run(['--raw'], fakeTransport(() => answer({ a: 'x' })))).code, 1, '--raw still checks');
});

test('contract violations are SCHEMA_MISMATCH: no data, an empty map, a value that is neither a boolean nor a whole number', async () => {
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data is a list': answer([]),
        'data is null': answer(null),
        'an empty map': answer({}),
        'a text value': answer({ ok_flag: true, bad_flag: 'yes' }),
        'a float value': answer({ bad_flag: 1.5 }),
        'a null value': answer({ bad_flag: null }),
        'an object value': answer({ bad_flag: {} }),
        'a list value': answer({ bad_flag: [] }),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await run([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
    }
    assert.match((await run([], fakeTransport(() => answer({ bad_flag: 'yes' })))).err, /the flag "bad_flag" is a string, not a boolean or a whole number/);
    assert.throws(() => featureFlags(answer({ big: 2 ** 60 }), 'x'), /SCHEMA_MISMATCH/);
});

test('a platform error, a login answer and a wall behave as for every read; usage errors come before any transport', async () => {
    assert.match((await run([], fakeTransport(() => ({ status_code: 40003, message: '无权限' })))).err, /PLATFORM_ERROR.*40003/);
    assert.equal((await run([], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    assert.equal((await run([], fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] })))).code, 76);
    for (const argv of [['--enabled', '--disabled'], ['--name', ''], ['--name', 'x'.repeat(101)], ['--limit', '0'], ['--limit', 'many'], ['--aavid', 'x1'], ['--bogus']]) {
        const fake = fakeTransport(() => answer());
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
});

test('over HTTP the same request goes through fetch; an empty 200 is SCHEMA_MISMATCH with exactly ONE request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => answer());
    const r = await httpRun(['qianchuan', 'account-features', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    assert.deepEqual(Object.fromEntries(new URL(ok.calls[0].url).searchParams), { aavid: CONTEXT.aavid });
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'account-features', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1);
});
