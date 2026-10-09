// Tests that kill the mutation survivors of the third independent review: the misuse lens (GAP-W01 .. GAP-L10, from its zz-gaps file), the
// send lens (S-11: X07, J15, A09, A10, R64, R55, C09) and the guards lens (G-14: A20, B10, A13, J07). Each test is named GAP-<mutant id>: it
// passes on the code as it is and fails on that mutant. Everything here is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { main } from '../src/cli.mjs';
import { HttpTransport } from '../src/http-transport.mjs';
import { runIdentityCheck } from '../src/identity-guard.mjs';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { requestAccounts } from '../src/identity-guard.mjs';
import { OUTCOMES_UNCERTAIN } from '../src/outcome.mjs';
import { PageTransport } from '../src/transport.mjs';
import { OUTCOME, attributeOutcome, classifyWriteAnswer, parseWriteResponse, runWritePlan, safeText, sendWrite, writeExit } from '../src/write-plan.mjs';
import { fakeFetch, run as runCli, sessionAt } from './http-helpers.mjs';
import { platformAnswer, scriptedTransport } from './write-helpers.mjs';

// ---- write-plan.mjs -------------------------------------------------------------------------------------------------
test('GAP-W01: a run of exactly six digits is masked (the rule says six or more), five are not', () => {
    assert.equal(safeText('shop 123456 refused'), 'shop <digits> refused');
    assert.equal(safeText('shop 12345 refused'), 'shop 12345 refused');
    assert.equal(safeText('shop 123456 refused', ['123456']), 'shop 123456 refused', 'a target id is kept');
});

test('GAP-W02: an error whose id is an empty text names nobody: it is an unattributed error, not an id that was never a target', () => {
    const p = parseWriteResponse({ errorCount: 1, errorDetails: [{ id: '', msg: 'boom' }] }, { expectedIds: ['1', '2'] });
    assert.equal(p.unattributedFailureCount, 1);
    assert.equal(p.failuresById.size, 0);
    assert.deepEqual(p.anomalies, []);
});

test('GAP-W05: an aborted request is "unknown" and says it was aborted', () => {
    const c = classifyWriteAnswer({ sent: true, aborted: true }, { siteId: 'fxg', requestUrl: 'https://fxg.jinritemai.com/x' });
    assert.equal(c.kind, 'unknown');
    assert.match(c.message, /was aborted/);
});

test('GAP-W06: HTTP 400 is an error status even when the body says code 0: unknown, never a success', () => {
    const c = classifyWriteAnswer({ sent: true, status: 400, text: '{"code":0,"msg":"","data":{}}', headerNames: [], redirect: null }, { siteId: 'fxg', requestUrl: 'https://fxg.jinritemai.com/x' });
    assert.equal(c.kind, 'unknown');
    assert.match(c.message, /HTTP 400/);
});

test('GAP-W18: a counter LOWER than the details it comes with is as untrustworthy as a higher one', () => {
    const p = parseWriteResponse({ errorCount: 0, errorDetails: [{ id: '1', msg: 'x' }] }, { expectedIds: ['1', '2'] });
    assert.ok(p.anomalies.some((a) => /errorCount is 0 but errorDetails carries 1/.test(a)), p.anomalies.join('|'));
});

test('GAP-W34: alsoRequested is looked at only when the main value read back right — a miss on the main value is not described as "shows the requested value"', async () => {
    const run = await runWritePlan({
        execute: true, plans: [{ id: '1', current: '10', desired: '20', alsoRequested: [{ field: 'b', desired: 5, matches: () => false, observed: () => 7 }] }],
        send: () => platformAnswer(), verify: async () => new Map([['1', { v: '10', b: 7 }]]), readValue: (row) => row.v,
    });
    assert.equal(run.items[0].outcome, OUTCOME.ACCEPTED_UNVERIFIED);
    assert.doesNotMatch(run.items[0].detail, /shows the requested value/);
    assert.match(run.items[0].detail, /still shows the previous value/);
});

test('GAP-W44: a counter that reads negative is unreadable, so it vetoes nothing (a send() that failed before any request stays "not sent")', async () => {
    // asked three times: once at the start (which transport does it name?), then before and after send()
    const readings = [-9, -5, -3];
    const run = await runWritePlan({
        execute: true, plans: [{ id: '1', current: '10', desired: '20' }], attempts: () => readings.shift() ?? -3,
        send: async () => { throw new Error('the builder refused its input'); }, verify: async () => new Map(),
    });
    assert.equal(run.items[0].outcome, OUTCOME.FAILED);
    assert.equal(run.items[0].notSent, true);
});

test('GAP-W60: a notice is recognised by its own words, not by containing them: a longer error that merely mentions one stays an error', () => {
    const p = parseWriteResponse({ errorCount: 1, errorDetails: [{ msg: 'system busy, item 3 failed' }] }, { expectedIds: ['1'], knownNotices: ['busy'] });
    assert.deepEqual(p.notices, []);
    assert.equal(p.unattributedFailureCount, 1);
});

// ---- identity-guard.mjs ---------------------------------------------------------------------------------------------
test('GAP-I10: an identity check that compared nothing is not a MATCH (a plan with no expectation cannot be shown to hold)', async () => {
    const t = { kind: 'http', requests: 0, request: async (req) => ({ sent: true, status: 200, responseURL: req.url, contentType: 'application/json', headerNames: [], redirect: null, text: JSON.stringify({ code: 0, msg: '', data: { shopId: '9100000000000001' } }) }) };
    await assert.rejects(runIdentityCheck(t, SITES.fxg, { expected: {}, from: {} }, {}, { note() {} }), (err) => err.code === 'IDENTITY_UNVERIFIABLE');
    assert.equal(t.identityCheck, undefined);
});

// ---- http-transport.mjs ---------------------------------------------------------------------------------------------
async function serve(handler) {
    const seen = [];
    const server = http.createServer((req, res) => { seen.push({ method: req.method, url: req.url, headers: req.headers }); handler(req, res, seen); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const site = Object.freeze({ id: 'fxg', label: '抖店', origin, extraOrigins: [], needsLogin: true, home: `${origin}/` });
    return { seen, origin, site, close: () => server.close() };
}
const json = (res, body, status = 200, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
const cookie = (name, value, extra = {}) => ({ name, value, domain: '127.0.0.1', path: '/', hostOnly: true, secure: false, httpOnly: false, sameSite: null, expires: null, ...extra });
const entry = (cookies) => ({ source: 'file', exportedAt: '2026-09-29T01:00:00.000Z', browser: null, userAgent: 'UA-TEST/1', context: {}, cookies });
const transport = (s, cookies, opts = {}) => new HttpTransport({ site: s.site, entry: entry(cookies), source: 'file', file: '/x/session.json', minIntervalMs: 0, ...opts });
const post = (s, path = '/x', headers = []) => buildRequest({ site: s.site, path, method: 'POST', body: { a: 1 }, headers });

test('GAP-H09: a request that already carries an anti-forgery token keeps it: no token request, the caller\'s value goes out', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }, 200, req.url === '/getSecsdkCsrfToken' ? { 'x-ware-csrf-token': '0,THEIRS,86400' } : {}));
    try {
        const t = transport(s, [cookie('sid', 'FAKE')]);
        await t.request(post(s, '/x', [['x-secsdk-csrf-token', 'MINE']]));
        assert.deepEqual(s.seen.map((x) => `${x.method} ${x.url}`), ['POST /x']);
        assert.equal(s.seen[0].headers['x-secsdk-csrf-token'], 'MINE');
    } finally { s.close(); }
});

test('GAP-H14: an answer of exactly the size cap is read whole; one byte more is too large', async () => {
    const s = await serve((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('x'.repeat(req.url === '/exact' ? 1000 : 1001)); });
    try {
        const t = transport(s, [cookie('sid', 'FAKE')], { maxBytes: 1000 });
        const exact = await t.request(buildRequest({ site: s.site, path: '/exact' }));
        assert.equal(exact.incomplete, undefined);
        assert.equal(exact.text.length, 1000);
        const over = await t.request(buildRequest({ site: s.site, path: '/over' }));
        assert.equal(over.incomplete?.reason, 'too-large');
    } finally { s.close(); }
});

test('GAP-H16: an HTTP 400 that carries a Location header is an error status, not a redirect', async () => {
    const s = await serve((req, res) => { res.writeHead(400, { 'content-type': 'application/json', location: '/elsewhere' }); res.end('{"code":1}'); });
    try {
        const t = transport(s, [cookie('sid', 'FAKE')]);
        const r = await t.request(buildRequest({ site: s.site, path: '/x' }));
        assert.equal(r.status, 400);
        assert.equal(r.redirect, null);
        assert.equal(JSON.parse(r.text).code, 1);
    } finally { s.close(); }
});

test('GAP-H18: a token header on a token request that answered with an error status is not a token: the POST goes without one, and the note says so', async () => {
    const s = await serve((req, res) => (req.url === '/getSecsdkCsrfToken' ? json(res, {}, 500, { 'x-ware-csrf-token': '0,BAD,86400' }) : json(res, { code: 0 })));
    try {
        const t = transport(s, [cookie('sid', 'FAKE')]);
        await t.request(post(s));
        assert.equal(s.seen[1].headers['x-secsdk-csrf-token'], undefined);
        assert.match(t.describe().notes[0], /no anti-forgery token was issued \(HTTP 500\)/);
    } finally { s.close(); }
});

test('GAP-H19: the token request needs a cookie of its own: when the session has none for /getSecsdkCsrfToken it is not sent (NOT_LOGGED_IN), even though the request itself has one', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        const t = transport(s, [cookie('scoped', 'FAKE', { path: '/x' })]);
        await assert.rejects(t.request(post(s, '/x/y')), (err) => err.code === 'NOT_LOGGED_IN');
        assert.deepEqual(s.seen, [], 'nothing reached the server: no token request without a cookie, no POST');
    } finally { s.close(); }
});

test('GAP-H21: a request the session has no cookie for is refused before anything else is sent — not even the token request', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        const t = transport(s, [cookie('scoped', 'FAKE', { path: '/getSecsdkCsrfToken' })]);
        await assert.rejects(t.request(post(s, '/x')), (err) => err.code === 'NOT_LOGGED_IN');
        assert.deepEqual(s.seen, [], 'the token request was not sent either');
    } finally { s.close(); }
});

// ---- cli.mjs --------------------------------------------------------------------------------------------------------
const io = (extra = {}) => { const out = []; const err = []; return { out, err, io: { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' }, ...extra } }; };

test('GAP-L04: a stray positional argument is a usage error (exit 2), not silently ignored', async () => {
    const { io: i, err } = io();
    const code = await main(['sites', 'stray'], i);
    assert.equal(code, 2);
    assert.match(err.join(''), /unexpected argument "stray"/);
});

test('GAP-L10: a command that crashes (not a DyError) exits 1 and says [INTERNAL], never 0', async () => {
    const { io: i, err } = io({ commands: { fxg: { boom: { options: {}, help: 'x', run: async () => { throw new TypeError('bug in a command'); } } } } });
    const code = await main(['fxg', 'boom'], i);
    assert.equal(code, 1);
    assert.match(err.join(''), /\[INTERNAL\]/);
});

// ---- the send lens (S-11) -------------------------------------------------------------------------------------------
const URL_ = 'https://fxg.jinritemai.com/stock/update';
const classify = (result) => classifyWriteAnswer(result, { siteId: 'fxg', requestUrl: URL_ });

test('GAP-X07: a run whose only unsettled row is CHANGED_WITH_SIDE_EFFECT is not a success: exit 1, and the summary is not NO_CHANGE', async () => {
    assert.ok(OUTCOMES_UNCERTAIN.has(OUTCOME.CHANGED_WITH_SIDE_EFFECT));
    const run = await runWritePlan({
        execute: true, plans: [{ id: '1', current: '10', desired: '20', watched: { sold: '1' } }], watchFields: ['sold'], readValue: (row) => row.v,
        send: () => platformAnswer({ list: [{ id: '1' }] }), verify: async () => new Map([['1', { v: '20', sold: '9' }]]),
    });
    assert.equal(run.items[0].outcome, OUTCOME.CHANGED_WITH_SIDE_EFFECT);
    const exit = writeExit(run);
    assert.equal(exit.exitCode, 1);
    assert.match(exit.warning, /OUTCOME_UNKNOWN/);
    assert.notEqual(run.summary.overall, 'NO_CHANGE');
    assert.notEqual(run.summary.overall, 'VERIFIED');
});

test('GAP-J15: a row that was already unknown stays unknown when the other field it also set reads differently — never kindly "accepted"', async () => {
    const t = scriptedTransport([{ sent: true, networkError: true }]);
    const run = await runWritePlan({
        execute: true,
        plans: [{ id: '1', current: '10', desired: '20', alsoRequested: [{ field: 'b', desired: 5, matches: (row) => row.b === 5, observed: (row) => row.b }] }],
        send: () => sendWrite(t, { id: 'fxg' }, { method: 'POST', url: URL_, headers: [], body: '{}', bodyType: 'json' }), readValue: (row) => row.v,
        verify: async () => new Map([['1', { v: '20', b: 7 }]]),
    });
    assert.equal(run.items[0].outcome, OUTCOME.INDETERMINATE);
    assert.match(run.items[0].detail, /1 other field\(s\) this request also set read differently/);
});

test('GAP-A09: an answer that names the same target as failed twice cannot be attributed: the other targets are not "accepted"', () => {
    const p = parseWriteResponse({ errorCount: 2, errorDetails: [{ id: '1', msg: 'x' }, { id: '1', msg: 'y' }] }, { expectedIds: ['1', '2'] });
    assert.ok(p.anomalies.some((a) => /errorDetails names id 1 more than once/.test(a)), p.anomalies.join('|'));
    assert.deepEqual(p.duplicateIds, ['1']);
    assert.equal(attributeOutcome(p, '2').outcome, OUTCOME.INDETERMINATE);
    assert.equal(attributeOutcome(p, '1').outcome, OUTCOME.FAILED);
});

test('GAP-A10: an answer that names a failure for something that was not a target cannot be attributed either — even when the counter agrees with the details', () => {
    const p = parseWriteResponse({ errorCount: 1, errorDetails: [{ id: '9', msg: 'x' }] }, { expectedIds: ['1', '2'] });
    assert.ok(p.anomalies.some((a) => /errorDetails names id 9, which was not a target of this write/.test(a)), p.anomalies.join('|'));
    assert.deepEqual(p.extraIds, ['9']);
    assert.equal(attributeOutcome(p, '1').outcome, OUTCOME.INDETERMINATE);
    // the same for an acknowledgement list
    const q = parseWriteResponse({ list: [{ id: '1' }, { id: '9' }] }, { expectedIds: ['1'] });
    assert.ok(q.anomalies.some((a) => /the answer list names id 9, which was not a target of this write/.test(a)));
});

test('GAP-R64: an answer that redirects to a verification page is a wall (76), not an unknown answer', () => {
    const c = classify({ sent: true, status: 302, text: '', responseURL: URL_, headerNames: [], redirect: { to: 'https://rmc.bytedance.com/verifycenter/captcha?x=1', location: 'https://rmc.bytedance.com/verifycenter/captcha?x=1' } });
    assert.equal(c.kind, 'stopped');
    assert.equal(c.stop, 'wall');
    assert.match(c.message, /redirect to a verification page/);
});

test('GAP-R55: the words of an error that comes as a bare string are kept, not lost', () => {
    const p = parseWriteResponse({ errorCount: 1, errorDetails: ['system busy, try later'] }, { expectedIds: ['1'] });
    assert.deepEqual(p.unattributedMessages, ['system busy, try later']);
    assert.equal(p.unattributedFailureCount, 1);
});

test('GAP-C09: a redirect that carries a perfectly good JSON body is still not the answer to the write: unknown', () => {
    const c = classify({ sent: true, status: 302, text: '{"code":0,"msg":"","data":{}}', responseURL: URL_, headerNames: [], redirect: { to: 'https://fxg.jinritemai.com/other', location: '/other' } });
    assert.equal(c.kind, 'unknown');
    assert.match(c.message, /redirecting to \/other; redirects are not followed/);
});

// ---- the guards lens (G-14) ------------------------------------------------------------------------------------------
const qcReq = (over) => ({ method: 'POST', url: 'https://qianchuan.jinritemai.com/ad/x', headers: [], body: null, bodyType: null, ...over });

test('GAP-A20: a request whose body is undefined has no body (not "a body that is not text")', () => {
    assert.deepEqual(requestAccounts(qcReq({ body: undefined })), { accounts: [], problem: null });
    assert.deepEqual(requestAccounts(qcReq({ body: null })), { accounts: [], problem: null });
});

test('GAP-A13: an aavid that is null names nobody: "not an account id", not "another account"', () => {
    const r = requestAccounts(qcReq({ body: '{"aavid":null}', bodyType: 'json' }));
    assert.match(r.problem, /holds something that is not an account id/);
});

test('GAP-B10: api with no --expect-* does not read the aavid out of the request: a request that carries one which is not an account id goes out as it was given', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '9300000000000001', gfversion: '1.0.0.1' } });
    const f = fakeFetch(() => ({ code: 0, msg: '', data: {} }));
    const r = await runCli(['api', '--site', 'qianchuan', '--path', '/ad/probe', '--method', 'POST', '--execute', '--transport', 'http', '--session-file', file, '--query', '{"aavid":"not-an-account"}', '--body', '{"x":1}'], { fetch: f });
    assert.equal(r.code, 0, r.err);
    assert.ok(f.calls.length >= 1);
});

test('GAP-J07: the page is given the request\'s timeout, and the DevTools call that waits for it is given five seconds more', async () => {
    const seen = {};
    const t = new PageTransport({ site: SITES.fxg, endpoint: 'http://127.0.0.1:9', openIfMissing: false, note() {} });
    t.conn = {
        closed: false, on: () => () => {}, close() {},
        async send(method, params, options) {
            if (method === 'Runtime.evaluate') { seen.expression = params.expression; seen.timeoutMs = options?.timeoutMs; }
            return { result: { value: { sent: true, status: 200, responseURL: URL_, text: '{"code":0}', headerNames: [] } } };
        },
    };
    await t.request({ method: 'POST', url: URL_, headers: [], body: '{}', bodyType: 'json' }, { timeoutMs: 1234 });
    assert.match(seen.expression, /"timeoutMs":1234\b/);
    assert.equal(seen.timeoutMs, 6234);
});

test('GAP-J04: an abort of fetch is "sent, no answer" (aborted), never "not sent"', async () => {
    const abort = Object.assign(new Error('this operation was aborted'), { name: 'AbortError' });
    const site = Object.freeze({ id: 'fxg', label: '抖店', origin: 'http://127.0.0.1:8', extraOrigins: [], needsLogin: true, home: 'http://127.0.0.1:8/' });
    const t = new HttpTransport({
        site, entry: { source: 'file', exportedAt: '2026-09-29T01:00:00.000Z', browser: null, userAgent: 'UA-TEST/1', context: {}, cookies: [{ name: 'sid', value: 'FAKE', domain: '127.0.0.1', path: '/', hostOnly: true, secure: false, httpOnly: false, sameSite: null, expires: null }] },
        source: 'file', file: '/x/session.json', minIntervalMs: 0, fetchImpl: async () => { throw abort; },
    });
    const r = await t.request(buildRequest({ site, path: '/x' }));
    assert.equal(r.sent, true);
    assert.equal(r.aborted, true);
});

test('GAP-M69: the words of an unexpected error after the write was answered are masked like every other platform text', async () => {
    const run = await runWritePlan({
        execute: true, plans: [{ id: '1', current: '10', desired: '20' }],
        send: async () => { await platformAnswer(); throw new TypeError('post-processing failed for account 7000000000000000001'); },
        verify: async () => new Map([['1', '20']]),
    });
    assert.match(run.items[0].detail, /an unexpected error came while sending \(post-processing failed for account <digits>\)/);
    assert.doesNotMatch(JSON.stringify(run), /7000000000000000001/);
});
