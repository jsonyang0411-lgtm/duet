import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as canCreate from '../src/commands/fxg/create-can-create-good.mjs';
import { canCreateRequest, readVerdict } from '../src/commands/fxg/create-can-create-good.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, SOURCE, answered, makePlatform, runCli } from './fxg-create-helpers.mjs';

// fxg can-create-good: whether the platform lets this shop create a product now (read only). The request is the page's own (grade B: nothing of it or its
// answer was captured); the answer here has the fields the page's code reads (can_create, limit_reason.*) — in `data`, or one level deeper in `data.data`, which is where
// the page's own expression `data?.data?.can_create` reads it. Every id and text is made up.

const COMMANDS = { fxg: { 'can-create-good': canCreate } };
const PATH = '/product/tproduct/canCreateGood';
const LIMIT = { limit_title: '暂时不能新建商品', limit_text: '店铺存在未处理的违规', button_text: '去处理', url_path: '/ffa/g/penalty', cancel_button_text: '取消' };

function platform(answer) {
    const p = makePlatform(({ url }) => {
        if (url.pathname !== PATH) return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        const out = answer(url);
        return out.sent === undefined && out.text === undefined && out.status === undefined ? answered(url.href, out) : out;
    });
    return p;
}
const ok = (data) => () => ({ code: 0, msg: 'success', data });
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');
const go = async (argv, p = platform(ok({ can_create: 1 }))) => {
    const r = await runCli(['fxg', 'can-create-good', ...argv], p, COMMANDS);
    closedAll(p);
    return { r, p };
};

test('the request is the page\'s: a GET with is_create 1 for a fresh create, copyid + entrance + is_create 0 for a copy, then what the goods request class adds — and no body', async () => {
    const fresh = await go([]);
    assert.equal(fresh.r.code, 0, fresh.r.err);
    assert.equal(fresh.p.requests.length, 1);
    const sent = fresh.p.requests[0];
    assert.equal(sent.method, 'GET');
    assert.equal(sent.url, 'https://fxg.jinritemai.com/product/tproduct/canCreateGood?is_create=1&appid=1&_bid=ffa_goods');
    assert.equal(sent.body, null);
    const copy = await go(['--copy-id', SOURCE]);
    assert.equal(copy.p.requests[0].url, `https://fxg.jinritemai.com/product/tproduct/canCreateGood?copyid=${SOURCE}&entrance=copy&is_create=0&appid=1&_bid=ffa_goods`);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(new URL(sent.url).searchParams.has(added), false, added);
    assert.equal(canCreateRequest(SITES.fxg).url, sent.url);
    assert.equal(canCreateRequest(SITES.fxg, SOURCE).url, copy.p.requests[0].url);
    assert.deepEqual(fresh.p.ledger.map((l) => l.purpose), ['request']);
});

test('the verdict: the page blocks creating only when can_create is 0, and then shows the platform\'s own words; any other whole number is passed on as it is', async () => {
    const yes = await go([]);
    assert.deepEqual(yes.r.json(), { ...yes.r.json(), site: 'fxg', command: 'can-create-good', mode: 'new', canCreate: 1, allowed: true, limit: null });
    const no = await go([], platform(ok({ can_create: 0, limit_reason: LIMIT })));
    assert.equal(no.r.code, 0, 'the answer is a fact, not a failure of the command');
    assert.deepEqual([no.r.json().canCreate, no.r.json().allowed], [0, false]);
    assert.deepEqual(no.r.json().limit, { title: LIMIT.limit_title, text: LIMIT.limit_text, buttonText: LIMIT.button_text, urlPath: LIMIT.url_path, cancelText: LIMIT.cancel_button_text });
    const other = await go(['--copy-id', SOURCE], platform(ok({ can_create: 2 })));
    assert.deepEqual([other.r.json().canCreate, other.r.json().allowed, other.r.json().mode, other.r.json().copyId], [2, true, 'copy', SOURCE], 'only 0 is known to mean "not allowed"');
    const partial = await go([], platform(ok({ can_create: 0, limit_reason: { limit_title: 'only a title' } })));
    assert.deepEqual(partial.r.json().limit, { title: 'only a title', text: null, buttonText: null, urlPath: null, cancelText: null });
    const negative = await go([], platform(ok({ can_create: -1 })));
    assert.deepEqual([negative.r.json().canCreate, negative.r.json().allowed], [-1, true]);
    assert.equal((await go([], platform(ok({ can_create: 1, limit_reason: null })))).r.json().limit, null);
    assert.equal((await go([], platform(ok({ can_create: 1, other: 'x' })))).r.json().other, undefined, 'nothing else is projected');
});

test('--raw hands on the whole answer untouched, even one the verdict would refuse', async () => {
    const answer = { code: 0, msg: 'ok', data: { can_create: 'nonsense', extra: [1] } };
    const { r } = await go(['--raw'], platform(() => answer));
    assert.equal(r.code, 0);
    assert.deepEqual(r.json().answer, answer);
    assert.equal(r.json().canCreate, undefined);
    assert.equal((await go([], platform(() => answer))).r.code, 1);
});

test('an answer without a whole-number can_create — in data.data (where the page reads it) or in data — is SCHEMA_MISMATCH (exit 1): the level is not settled, so both are accepted and nothing else is guessed', async () => {
    const cases = {
        'no data': [() => ({ code: 0, msg: 'ok' }), /"data" is not an object/],
        'data is a list': [() => ({ code: 0, data: [] }), /"data" is not an object/],
        'data is text': [() => ({ code: 0, data: 'x' }), /"data" is not an object/],
        'no can_create': [ok({}), /"data.can_create" is missing, not a whole number/],
        'can_create is text': [ok({ can_create: '0' }), /"data.can_create" is "0", not a whole number/],
        'can_create is a fraction': [ok({ can_create: 0.5 }), /is 0.5, not a whole number/],
        'can_create is null': [ok({ can_create: null }), /is null, not a whole number/],
        'can_create is a boolean': [ok({ can_create: false }), /is false, not a whole number/],
        'the answer even deeper': [ok({ data: { data: { can_create: 1 } } }), /"data.can_create" is missing.*nor is "data.data.can_create"/],
        'data.data is a list': [ok({ data: [{ can_create: 1 }] }), /"data.can_create" is missing/],
        'the deeper one is text': [ok({ data: { can_create: '1' } }), /"data.data.can_create" is "1", not a whole number/],
        'the two levels disagree': [ok({ can_create: 1, data: { can_create: 0 } }), /"data.data.can_create" \(0\) and "data.can_create" \(1\) disagree/],
        'a limit reason that is a list, deeper': [ok({ data: { can_create: 0, limit_reason: [] } }), /"data.data.limit_reason" is not an object/],
        'a limit title that is a number, deeper': [ok({ data: { can_create: 0, limit_reason: { limit_title: 5 } } }), /"data.data.limit_reason.limit_title" is not text/],
        'limit_reason is a list': [ok({ can_create: 0, limit_reason: [] }), /"data.limit_reason" is not an object/],
        'limit_reason is text': [ok({ can_create: 0, limit_reason: 'no' }), /"data.limit_reason" is not an object/],
        'a limit title that is a number': [ok({ can_create: 0, limit_reason: { limit_title: 5 } }), /"data.limit_reason.limit_title" is not text/],
        'a limit path that is an object': [ok({ can_create: 0, limit_reason: { url_path: {} } }), /"data.limit_reason.url_path" is not text/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const { r } = await go([], platform(answer));
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: nothing on stdout`);
    }
    assert.deepEqual(readVerdict({ data: { can_create: 1 } }, 'x'), { canCreate: 1, allowed: true, limit: null, foundAt: 'data' });
    for (const [label, text, pattern] of [['an empty body', '', /the answer is not JSON \(HTTP 200, 0 bytes\)/], ['not JSON', '<html>', /the answer is not JSON/]]) {
        const { r } = await go([], makePlatform(({ url }) => answered(url.href, null, { text })));
        assert.equal(r.code, 1, label);
        assert.match(r.err, pattern, label);
    }
});

test('the page reads can_create one level deeper than data (data.data.can_create): that shape is read, its limit_reason from the same place, and the result says where it was found', async () => {
    const deeper = await go([], platform(ok({ data: { can_create: 0, limit_reason: LIMIT } })));
    assert.equal(deeper.r.code, 0, deeper.r.err);
    assert.deepEqual([deeper.r.json().canCreate, deeper.r.json().allowed, deeper.r.json().foundAt], [0, false, 'data.data']);
    assert.deepEqual(deeper.r.json().limit, { title: LIMIT.limit_title, text: LIMIT.limit_text, buttonText: LIMIT.button_text, urlPath: LIMIT.url_path, cancelText: LIMIT.cancel_button_text });
    const yes = await go(['--copy-id', SOURCE], platform(ok({ data: { can_create: 1 } })));
    assert.deepEqual([yes.r.json().canCreate, yes.r.json().allowed, yes.r.json().foundAt, yes.r.json().limit], [1, true, 'data.data', null]);
    // the same value at both levels is one answer; the deeper one is the page's
    const both = await go([], platform(ok({ can_create: 2, data: { can_create: 2 } })));
    assert.deepEqual([both.r.json().canCreate, both.r.json().foundAt], [2, 'data.data']);
    // a limit_reason next to a flat can_create is read at the flat level, not from a deeper object that has none
    const flat = await go([], platform(ok({ can_create: 0, limit_reason: LIMIT, data: { other: 1 } })));
    assert.deepEqual([flat.r.json().foundAt, flat.r.json().limit.title], ['data', LIMIT.limit_title]);
    // when neither level has it the mismatch names the members the answer does have, so the first real read settles the question
    const none = await go([], platform(ok({ status: 1, data: { note: 'x' } })));
    assert.equal(none.r.code, 1);
    assert.match(none.r.err, /\[SCHEMA_MISMATCH\].*"data.can_create" is missing, not a whole number \(nor is "data.data.can_create", where the page's own expression reads it; data has: status, data; data.data has: note\)/);
});

test('the platform\'s own refusal passes through with its code and words (exit 1); a login answer is 77; a wall is 76 — nothing is retried', async () => {
    const refused = await go([], platform(() => ({ code: 50010, msg: '店铺状态异常' })));
    assert.equal(refused.r.code, 1);
    assert.match(refused.r.err, /\[PLATFORM_ERROR\].*code 50010 — 店铺状态异常/);
    assert.equal(refused.p.requests.length, 1);
    const login = await go([], platform(() => LOGIN_ANSWER));
    assert.equal(login.r.code, 77);
    const wall = await go([], makePlatform(({ url }) => answered(url.href, {}, { status: 429 })));
    assert.equal(wall.r.code, 76);
    assert.equal(wall.p.requests.length, 1);
    const server = await go([], makePlatform(({ url }) => answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 })));
    assert.equal(server.r.code, 1);
    assert.equal(server.p.requests.length, 1);
});

test('usage errors come before anything is opened or sent', async () => {
    for (const [argv, pattern] of [
        [['--copy-id', ''], /--copy-id must be an id/], [['--copy-id', '007'], /--copy-id must be an id/], [['--copy-id', 'x'], /--copy-id must be an id/],
        [['--copy-id', '0'], /--copy-id must be an id/], [['--product-id', SOURCE], /unknown option --product-id/], [['stray'], /unexpected argument "stray"/],
    ]) {
        const p = platform(ok({ can_create: 1 }));
        const r = await runCli(['fxg', 'can-create-good', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `${argv.join(' ')}: no transport was made`);
    }
});

test('the help: first line as `dy` lists it, what is asked, the page\'s rule and the level it reads, the availability, what is not verified', () => {
    assert.match(canCreate.help.split('\n')[0], /^dy fxg can-create-good — .* \(read only\)$/);
    assert.match(canCreate.help, /GET \/product\/tproduct\/canCreateGood/);
    assert.match(canCreate.help, /only when it is 0/);
    assert.match(canCreate.help, /one level deeper than the answer's data/);
    assert.match(canCreate.help, /Availability: registered and previewable;.*never run against the platform, and its HTTP form is unverified/s);
    assert.match(canCreate.help, /Not verified: the request and the answer on the wire/);
});

test('over HTTP the same GET goes through fetch; a 200 with a 0-byte body is SCHEMA_MISMATCH and the read is sent exactly once', async () => {
    const good = fakeFetch(({ url }) => (url.pathname === PATH ? { code: 0, msg: 'success', data: { can_create: 1 } } : { code: 999 }));
    const r = await httpRun(['fxg', 'can-create-good', '--copy-id', SOURCE, '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch: good, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(good.calls.length, 1);
    assert.equal(good.calls[0].method, 'GET');
    assert.equal(good.calls[0].url, `https://fxg.jinritemai.com/product/tproduct/canCreateGood?copyid=${SOURCE}&entrance=copy&is_create=0&appid=1&_bid=ffa_goods`);
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().allowed, true);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['fxg', 'can-create-good', '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*0 bytes/);
    assert.equal(empty.calls.length, 1, 'one read, no retry');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Second round of tests, written from what an automated mutation check of the first round left alive.

test('--raw says which question it answered (a fresh create or a copy), and a failure names the question it was asked', async () => {
    const fresh = await go(['--raw']);
    assert.deepEqual([fresh.r.json().mode, fresh.r.json().copyId], ['new', undefined]);
    assert.equal(fresh.r.json().answer.data.can_create, 1);
    const copy = await go(['--copy-id', SOURCE, '--raw']);
    assert.equal(copy.r.json().mode, 'copy');
    assert.equal(copy.r.json().answer.data.can_create, 1);
    const refusedNew = await go([], platform(() => ({ code: 50001, msg: '系统繁忙' })));
    assert.match(refusedNew.r.err, /\[PLATFORM_ERROR\] 能否新建商品: code 50001 — 系统繁忙/);
    const refusedCopy = await go(['--copy-id', SOURCE], platform(() => ({ code: 50001, msg: '系统繁忙' })));
    assert.match(refusedCopy.r.err, new RegExp(`\\[PLATFORM_ERROR\\] 能否复制商品 ${SOURCE}: code 50001 — 系统繁忙`));
    const badNew = await go([], platform(ok({ can_create: 'x' })));
    assert.match(badNew.r.err, /\[SCHEMA_MISMATCH\] 能否新建商品:/);
    const badCopy = await go(['--copy-id', SOURCE], platform(ok({ can_create: 'x' })));
    assert.match(badCopy.r.err, new RegExp(`\\[SCHEMA_MISMATCH\\] 能否复制商品 ${SOURCE}:`));
});
