import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describeSigning } from '../src/transport.mjs';
import { main } from '../src/cli.mjs';
import { judgeSignCheck } from '../src/commands/sign-check.mjs';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeDevtools } from './fake-devtools.mjs';

const SENT = 'https://compass.jinritemai.com/compass_api/x?date=2026-09-27&page=1';

test('the matching wire request is found by path and sent values; added names are reported', () => {
    const observed = [
        { method: 'GET', url: 'https://compass.jinritemai.com/compass_api/x?date=2026-09-26&page=1&a_bogus=zz', headerNames: ['Accept'] },
        { method: 'GET', url: 'https://compass.jinritemai.com/compass_api/x?date=2026-09-27&page=1&_lid=1&verifyFp=v&fp=f&a_bogus=zz', headerNames: ['x-secsdk-csrf-token', 'Accept'] },
    ];
    const s = describeSigning(observed, SENT, 'GET');
    assert.equal(s.observed, true);
    assert.equal(s.ambiguous, false);
    assert.deepEqual(s.addedParams, ['_lid', 'verifyFp', 'fp', 'a_bogus']);
    assert.equal(s.aBogus, true);
    assert.deepEqual(s.headerNames, ['Accept', 'x-secsdk-csrf-token']);
});

test('no matching wire request is reported as not observed', () => {
    assert.deepEqual(describeSigning([], SENT, 'GET'), { observed: false, candidates: 0 });
    assert.equal(describeSigning([{ method: 'POST', url: SENT, headerNames: [] }], SENT, 'GET').observed, false);
});

const answer = (text, aBogus, extra = {}) => ({
    sent: true, status: 200, text,
    signing: { observed: true, aBogus, addedParams: aBogus ? ['a_bogus'] : [], headerNames: [] }, ...extra,
});

test('same code and structure without a_bogus is UNSIGNED_ACCEPTED', () => {
    const body = '{"code":0,"data":{"list":[{"id":1}],"total":1}}';
    const j = judgeSignCheck(answer(body, true), answer(body, false, { iframeXhrNative: true }), 'compass');
    assert.equal(j.verdict, 'UNSIGNED_ACCEPTED');
});

test('a well-formed but empty unsigned answer is UNSIGNED_DIFFERS, not accepted', () => {
    const j = judgeSignCheck(
        answer('{"code":0,"data":{"list":[{"id":1}],"total":1}}', true),
        answer('{"code":0,"data":{"list":[],"total":0}}', false),
        'compass',
    );
    assert.equal(j.verdict, 'UNSIGNED_DIFFERS');
    assert.match(j.reason, /different structure/);
});

test('a refusal is UNSIGNED_DIFFERS with the platform words', () => {
    const j = judgeSignCheck(answer('{"code":0,"data":{}}', true), answer('{"code":4001,"msg":"非法请求"}', false), 'fxg');
    assert.equal(j.verdict, 'UNSIGNED_DIFFERS');
    assert.match(j.reason, /code 0 vs 4001.*非法请求/);
});

test('paths the page does not sign, a signed iframe, and missing answers are not verdicts about enforcement', () => {
    const body = '{"code":0}';
    assert.equal(judgeSignCheck(answer(body, false), answer(body, false), 'compass').verdict, 'NOT_SIGNED_BY_PAGE');
    assert.equal(judgeSignCheck(answer(body, true), answer(body, true), 'compass').verdict, 'INCONCLUSIVE');
    assert.equal(judgeSignCheck(answer(body, true), { sent: true, timedOut: true }, 'compass').verdict, 'INCONCLUSIVE');
    assert.equal(judgeSignCheck(answer(body, true), { ...answer(body, false), signing: { observed: false } }, 'compass').verdict, 'INCONCLUSIVE');
});

// ---- a wall or a login answer to the signed request stops sign-check (F-03, G4-13) ---------------------------------------------------------------------

const OKBODY = '{"code":0,"msg":"ok","data":{"list":[{"id":1}],"total":1}}';
const asAnswer = (text, aBogus, extra = {}) => ({ ...answer(text, aBogus), headerNames: [], ...extra });
const WALLED = { status: 429 };
const VERIFY_HEADER = { headerNames: ['content-type', 'x-vc-bdturing-parameters'] };

test('judgeSignCheck: the signed request meeting a wall or a login answer is INCONCLUSIVE — two identical walls or two identical "not logged in" answers are never "unsigned accepted"', () => {
    const page = (text, extra) => asAnswer(text, true, extra);
    const plain = (text, extra) => asAnswer(text, false, extra);
    const cases = [
        ['HTTP 429 twice', page(OKBODY, WALLED), plain(OKBODY, WALLED), /wall/],
        ['a verification header twice', page(OKBODY, VERIFY_HEADER), plain(OKBODY, VERIFY_HEADER), /wall/],
        ['the platform\'s words "not logged in" twice', page('{"code":10008,"msg":"用户未登录"}'), plain('{"code":10008,"msg":"用户未登录"}'), /login/],
        ['a redirect to a login page (the page followed it), twice', page('<html></html>', { responseURL: 'https://compass-sso.jinritemai.com/login' }), plain('<html></html>', { responseURL: 'https://compass-sso.jinritemai.com/login' }), /login/],
        ['a followed redirect to a verification page, twice', page('<html></html>', { responseURL: 'https://compass.jinritemai.com/captcha/page' }), plain('<html></html>', { responseURL: 'https://compass.jinritemai.com/captcha/page' }), /wall/],
    ];
    for (const [label, signed, unsigned, why] of cases) {
        const j = judgeSignCheck(signed, unsigned, 'compass', 'https://compass.jinritemai.com/compass_api/x');
        assert.equal(j.verdict, 'INCONCLUSIVE', label);
        assert.match(j.reason, why, label);
        assert.notEqual(j.verdict, 'UNSIGNED_ACCEPTED', label);
    }
    // the signed request itself fine, the unsigned one walled: the answers differ, and that is a finding about the signature
    assert.equal(judgeSignCheck(asAnswer(OKBODY, true), asAnswer(OKBODY, false, WALLED), 'compass').verdict, 'UNSIGNED_DIFFERS');
    // a healthy pair is what it always was
    assert.equal(judgeSignCheck(asAnswer(OKBODY, true), asAnswer(OKBODY, false), 'compass').verdict, 'UNSIGNED_ACCEPTED');
    // the wall is visible in the summary, by kind and never by a header value
    const j = judgeSignCheck(asAnswer(OKBODY, true, VERIFY_HEADER), asAnswer(OKBODY, false), 'compass');
    assert.equal(j.signed.risk, 'verification');
    assert.equal(j.unsigned.risk, null);
});

/** A page stand-in for sign-check: `answerFor(n, unsigned)` is the transport result of the n-th request. */
function signPage(answerFor) {
    const sent = [];
    return {
        sent,
        make: () => ({
            kind: 'page', requests: 0, state: { sdk: { bdms: true } },
            async request(req, o) { sent.push({ method: req.method, unsigned: Boolean(o?.unsigned) }); return answerFor(sent.length, Boolean(o?.unsigned), req); },
            close() {},
        }),
    };
}
async function runSign(argv, page) {
    const out = [];
    const err = [];
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' }, makeTransport: page.make });
    const text = out.join('');
    return { code, err: err.join(''), json: text ? JSON.parse(text) : null };
}
const ARGV = ['sign-check', '--site', 'compass', '--path', '/compass_api/x', '--execute'];
const as = (aBogus) => (text, extra = {}) => ({ sent: true, status: 200, text, responseURL: 'https://compass.jinritemai.com/compass_api/x', headerNames: [], signing: { observed: true, aBogus, addedParams: aBogus ? ['a_bogus'] : [], headerNames: [] }, ...extra });

test('sign-check --execute: a wall or a login answer to the SIGNED request ends the run — one request, exit 76 / 77, no second request to a platform that has just walled the first', async () => {
    const cases = [
        ['HTTP 429', (u) => as(!u)(OKBODY, WALLED), 76, /\[RISK_CONTROL\] rate-limit — HTTP 429/],
        ['the verification header', (u) => as(!u)(OKBODY, VERIFY_HEADER), 76, /\[RISK_CONTROL\] verification — the answer carries the verification header x-vc-bdturing-parameters/],
        ['a followed redirect to a verification page', (u) => as(!u)('<html></html>', { responseURL: 'https://compass.jinritemai.com/captcha/page?x=1' }), 76, /\[RISK_CONTROL\] verification — redirect to a verification page/],
        ['the platform saying the login is gone', (u) => as(!u)('{"code":10008,"msg":"用户未登录"}'), 77, /\[SESSION_EXPIRED\] the platform said: 用户未登录/],
        ['a redirect to a login page', (u) => as(!u)('<html></html>', { responseURL: 'https://compass-sso.jinritemai.com/login' }), 77, /\[SESSION_EXPIRED\] the answer came from a login page/],
    ];
    for (const [label, answerFor, code, warning] of cases) {
        const page = signPage((n, unsigned) => answerFor(unsigned));
        const r = await runSign(ARGV, page);
        assert.equal(page.sent.length, 1, `${label}: one request only`);
        assert.equal(page.sent[0].unsigned, false, `${label}: it was the signed one`);
        assert.equal(r.code, code, `${label}: ${r.err}`);
        assert.match(r.err, warning, label);
        assert.equal(r.json.verdict, 'INCONCLUSIVE', label);
        assert.notEqual(r.json.verdict, 'UNSIGNED_ACCEPTED', label);
        assert.equal(r.json.unsigned.answered, false, label);
        assert.equal(r.json.unsigned.sent, false, `${label}: the unsigned side says it was not sent`);
        assert.match(r.json.unsigned.reason, /not sent/, label);
        assert.doesNotMatch(r.err + JSON.stringify(r.json), /x=1/, `${label}: no query in the output`);
    }
});

test('sign-check --execute: the unsigned request meeting a wall is 76 and keeps the comparison; login words there are an answer to an unsigned request, not a lost session', async () => {
    const wallOnUnsigned = signPage((n, unsigned) => (unsigned ? as(false)(OKBODY, WALLED) : as(true)(OKBODY)));
    const a = await runSign(ARGV, wallOnUnsigned);
    assert.equal(wallOnUnsigned.sent.length, 2);
    assert.equal(a.code, 76);
    assert.equal(a.json.verdict, 'UNSIGNED_DIFFERS');
    assert.match(a.err, /\[RISK_CONTROL\] rate-limit — HTTP 429/);
    const loginOnUnsigned = signPage((n, unsigned) => (unsigned ? as(false)('{"code":10008,"msg":"用户未登录"}') : as(true)(OKBODY)));
    const b = await runSign(ARGV, loginOnUnsigned);
    assert.equal(b.code, 0, 'the same session answered the signed request a moment earlier');
    assert.equal(b.json.verdict, 'UNSIGNED_DIFFERS');
    // a healthy pair is what it always was: two requests, exit 0, UNSIGNED_ACCEPTED
    const healthy = signPage((n, unsigned) => (unsigned ? as(false)(OKBODY) : as(true)(OKBODY)));
    const c = await runSign(ARGV, healthy);
    assert.equal(healthy.sent.length, 2);
    assert.deepEqual(healthy.sent.map((s) => s.unsigned), [false, true]);
    assert.equal(c.code, 0, c.err);
    assert.equal(c.json.verdict, 'UNSIGNED_ACCEPTED');
});

test('sign-check sends the same request twice, so it takes only what can be read twice: GET, and POST with --read-only; PUT, PATCH and DELETE are refused even with --read-only, before anything is sent (G4-13)', async () => {
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
        for (const flags of [['--read-only'], []]) {
            const page = signPage(() => as(true)(OKBODY));
            const r = await runSign([...ARGV, '--method', method, ...flags], page);
            assert.equal(r.code, 2, `${method} ${flags.join(' ')}: ${r.err}`);
            assert.equal(page.sent.length, 0, `${method}: nothing was sent`);
            assert.match(r.err, /sign-check sends the same request twice/, method);
        }
        // the dry run of the same command line refuses it too
        const preview = await runSign(['sign-check', '--site', 'compass', '--path', '/compass_api/x', '--method', method, '--read-only'], signPage(() => as(true)(OKBODY)));
        assert.equal(preview.code, 2, `${method} preview`);
    }
    // POST-shaped reads stay (the 千川 list endpoints are read that way), with the caller's --read-only; without it POST is refused, as before
    const post = signPage((n, unsigned) => as(!unsigned)(OKBODY));
    const ok = await runSign([...ARGV, '--method', 'POST', '--body', '{}', '--read-only'], post);
    assert.equal(ok.code, 0, ok.err);
    assert.equal(post.sent.length, 2);
    const noFlag = await runSign([...ARGV, '--method', 'POST', '--body', '{}'], signPage(() => as(true)(OKBODY)));
    assert.equal(noFlag.code, 2);
    // GET needs nothing
    const get = signPage((n, unsigned) => as(!unsigned)(OKBODY));
    assert.equal((await runSign(ARGV, get)).code, 0);
    assert.equal(get.sent.length, 2);
});

// ---- sign-check is on the record of the run like every command (F-03, the part the review called optional) -------------------------------------------------

test('sign-check: its transport is one of the run\'s (the `transport` block of the result), and when it fails the note says how many requests it had sent', async () => {
    const out = [];
    const err = [];
    let made = null;
    const io = (n) => ({
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' },
        makeTransport: () => {
            made = {
                kind: 'page', requests: 0, state: { sdk: { bdms: true } },
                describe() { return { kind: 'page', requests: made.requests }; },
                async request(req, o) {
                    if (made.requests >= n) throw new DyError('CDP_CLOSED', 'the connection went away; nothing was sent', { exitCode: 1 });
                    made.requests += 1;
                    return as(!o?.unsigned)(OKBODY);
                },
                close() {},
            };
            return made;
        },
    });
    // a run that finishes: the block is in the result, and says what was sent
    assert.equal(await main(ARGV, io(2)), 0);
    assert.deepEqual(JSON.parse(out.join('')).transport, { kind: 'page', requests: 2 });
    // a run that fails on its second request: the failure note counts the first
    out.length = 0;
    err.length = 0;
    assert.equal(await main(ARGV, io(1)), 1);
    assert.match(err.join(''), /note: this run had sent 1 platform request when it stopped/);
});

test('sign-check, through the real page transport: each of its requests is a line of DY_REQUEST_LOG — the unsigned one under its own label — and a wall on the signed one leaves one line, not two', async () => {
    const site = SITES.compass;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-signcheck-'));
    const log = path.join(dir, 'requests.jsonl');
    const page = (status) => () => ({ sent: true, status, responseURL: `${site.origin}/compass_api/x`, contentType: 'application/json', text: OKBODY, headerNames: [], iframeXhrNative: null });
    const run = async (status) => {
        fs.rmSync(log, { force: true });
        const cdp = await fakeDevtools({ home: `${site.origin}/home`, withTab: true, request: page(status) });
        try {
            const out = [];
            const err = [];
            const code = await main(ARGV, { stdout: { write: (x) => out.push(x) }, stderr: { write: (x) => err.push(x) }, env: { DY_CDP_ENDPOINT: cdp.endpoint, DY_REQUEST_LOG: log } });
            const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
            return { code, lines, json: out.length ? JSON.parse(out.join('')) : null, err: err.join('') };
        } finally {
            await cdp.close();
        }
    };
    const healthy = await run(200);
    assert.equal(healthy.code, 0, healthy.err);
    assert.deepEqual(healthy.lines.map((l) => [l.command, l.transport, l.site, l.method, l.purpose, l.answered]), [
        ['sign-check', 'page', 'compass', 'GET', 'request', true],
        ['sign-check', 'page', 'compass', 'GET', 'unsigned-request', true],
    ]);
    assert.equal(healthy.json.transport.platformRequests, 2, 'the transport block counts both');
    const walled = await run(429);
    assert.equal(walled.code, 76, walled.err);
    assert.deepEqual(walled.lines.map((l) => [l.purpose, l.status]), [['request', 429]], 'the unsigned request was never sent, and the one that was is on the record');
    assert.equal(walled.json.transport.platformRequests, 1);
});
