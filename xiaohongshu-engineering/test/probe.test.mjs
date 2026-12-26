// `probe` and `probeRead`: the guarded way to explore. Whatever a script or a person asks, a request that is not a read never
// reaches a transport — and a create call is the case that happened (2026-09-29: POST coupon/templates/v2), so it is the one
// tested first, at the level a person runs it: the CLI, exit code and connections included.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as probe from '../src/commands/probe.mjs';
import { answerReport, probeRead } from '../src/platform.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const ark = getSite('ark');
const build = (p, method = 'GET', body) => buildRequest({ site: ark, path: p, method, query: {}, body, headers: [] });
const OK = JSON.stringify({ code: 0, success: true, msg: 'ok', data: { total: 0 } });
const wire = { observed: true, signed: true, signingHeaders: ['x-s', 'x-t', 'authorization'], expectedSigningHeaders: ['x-s', 'x-t'], authorization: true };
const raw = (req, text = OK, extra = {}) => ({ sent: true, status: 200, responseURL: req.url, text, wire, ...extra });

/** A transport that only counts what it is asked to send. */
function countingTransport(answer = (req) => raw(req)) {
    const calls = [];
    return { calls, request: async (req, opts) => { calls.push({ method: req.method, url: req.url, opts }); return answer(req); }, close() {} };
}

// The requests a probe must refuse: the create call that was sent by mistake, the other calls that end or change something,
// and a POST nobody registered as a read.
const REFUSED = [
    ['POST', 'edith:/coupon/templates/v2', { template_name: 'x' }],
    ['DELETE', 'edith:/coupon/templates/c0ffee00c0ffee00c0ffee01', undefined],
    ['PUT', 'edith:/live-flash/group/abc123/active', {}],
    ['PATCH', 'edith:/coupon/templates/c0ffee00c0ffee00c0ffee01', {}],
    ['POST', 'ad:/r2/ad/create', {}],
    ['POST', 'ad:/campaign/update/status', { actionType: 3, campaignIds: [1] }],
    ['POST', 'edith:/campaign/sign_protocol', {}],
    ['POST', 'edith:/some/query/nobody/registered', {}],
];

// ── probeRead (what scripts import) ──

test('probeRead refuses every request that is not a read before the transport is touched — exit 2, nothing sent', async () => {
    for (const [method, p, body] of REFUSED) {
        const t = countingTransport();
        await assert.rejects(() => probeRead(t, ark, build(p, method, body), {}),
            (e) => e.code === 'READ_GUARD' && e.exitCode === 2 && /nothing was sent/.test(e.message), `${method} ${p}`);
        assert.equal(t.calls.length, 0, `${method} ${p}: the transport must not have been asked`);
    }
});

test('probeRead sends a GET and a registered read POST once each, and reports the answer', async () => {
    const t = countingTransport();
    const get = await probeRead(t, ark, build('edith:/coupon/templates/v2'), { timeoutMs: 1000, app: 'promotionark' });
    assert.equal(get.exitCode, 0);
    assert.equal(get.result.envelope.ok, true);
    assert.equal(get.result.httpStatus, 200);
    assert.deepEqual(get.result.response, JSON.parse(OK));
    const post = await probeRead(t, ark, build('edith:/campaign/activity', 'POST', {}), {});
    assert.equal(post.result.method, 'POST');
    assert.equal(t.calls.length, 2);
    assert.deepEqual(t.calls.map((c) => c.method), ['GET', 'POST']);
});

test('probeRead reports an error answer instead of throwing it — that is what a probe is after', async () => {
    const t = countingTransport((req) => raw(req, JSON.stringify({ code: -1, success: false, msg: 'required param check: essential_info' }), { status: 400 }));
    const out = await probeRead(t, ark, build('edith:/coupon/templates/v2'), {});
    assert.equal(out.exitCode, 0, 'an answer is exit 0; whether it means success is envelope.ok');
    assert.equal(out.result.envelope.ok, false);
    assert.equal(out.result.httpStatus, 400);
    assert.match(out.result.envelope.message, /essential_info/);
});

test('probeRead reports the stop conditions like api: login (77), risk control (1), no answer (1, outcome unknown); a request that never left throws', async () => {
    const req = build('edith:/coupon/templates/v2');
    const login = await probeRead(countingTransport((r) => raw(r, '', { status: 401 })), ark, req, {});
    assert.equal(login.exitCode, 77);
    assert.match(login.warning, /SESSION_EXPIRED/);
    const risk = await probeRead(countingTransport((r) => raw(r, '{}', { status: 461, verify: { type: '124' } })), ark, req, {});
    assert.equal(risk.exitCode, 1);
    assert.match(risk.warning, /RISK_CONTROL/);
    const lost = await probeRead(countingTransport(() => ({ sent: true, timedOut: true, wire })), ark, req, {});
    assert.equal(lost.exitCode, 1);
    assert.match(lost.warning, /OUTCOME_UNKNOWN/);
    await assert.rejects(() => probeRead(countingTransport(() => ({ sent: false, error: 'no tab' })), ark, req, {}), (e) => e.code === 'NOT_SENT');
});

test('answerReport is the report api returns (the old name still works)', async () => {
    const { apiResult } = await import('../src/commands/api.mjs');
    assert.equal(apiResult, answerReport);
});

// ── the command ──

function ctxWith(factory, env = {}) {
    const notes = [];
    let built = 0;
    return { built: () => built, notes, ctx: { env, note: (m) => notes.push(m), transportFactory: (a) => { built += 1; return factory(a); } } };
}

test('probe --execute on a GET sends one request through the transport and says which transport it was', async () => {
    const t = countingTransport();
    const h = ctxWith(() => t);
    const out = await probe.run({ path: 'edith:/coupon/templates/v2', query: '{"page":1,"page_size":10}', execute: true }, h.ctx);
    assert.equal(out.exitCode, 0);
    assert.equal(out.result.transport, 'page');
    assert.equal(out.result.envelope.ok, true);
    assert.equal(t.calls.length, 1);
    assert.equal(new URL(t.calls[0].url).searchParams.get('page_size'), '10');
    assert.equal(t.calls[0].opts.sign, true);
});

test('probe: without --execute nothing is built or sent, and a request that is not a read is refused even as a preview', async () => {
    const h = ctxWith(() => countingTransport());
    const preview = await probe.run({ path: 'edith:/coupon/templates/v2' }, h.ctx);
    assert.equal(preview.result.executed, false);
    assert.equal(preview.result.guarded, true);
    assert.equal(h.built(), 0);
    for (const [method, p, body] of REFUSED) {
        const g = ctxWith(() => countingTransport());
        await assert.rejects(() => probe.run({ path: p, method, body: body === undefined ? undefined : JSON.stringify(body) }, g.ctx), (e) => e.code === 'READ_GUARD' && e.exitCode === 2, `preview ${method} ${p}`);
        assert.equal(g.built(), 0);
    }
});

test('probe --execute on anything that is not a read: exit 2, no transport is even built', async () => {
    for (const [method, p, body] of REFUSED) {
        const t = countingTransport();
        const h = ctxWith(() => t);
        await assert.rejects(() => probe.run({ path: p, method, body: body === undefined ? undefined : JSON.stringify(body), execute: true }, h.ctx),
            (e) => e.code === 'READ_GUARD' && e.exitCode === 2, `${method} ${p}`);
        assert.equal(h.built(), 0, `${method} ${p}: no tab, no connection`);
        assert.equal(t.calls.length, 0);
    }
});

test('there is no flag that lets a create call through probe: --read-only, --no-sign, --credentials, --transport http change nothing', async () => {
    for (const extra of [{ 'read-only': true }, { credentials: 'include' }, { transport: 'http' }, { app: 'promotionark' }]) {
        const h = ctxWith(() => countingTransport());
        await assert.rejects(() => probe.run({ path: 'edith:/coupon/templates/v2', method: 'POST', body: '{}', execute: true, ...extra }, h.ctx), (e) => e.code === 'READ_GUARD', JSON.stringify(extra));
        assert.equal(h.built(), 0);
    }
    assert.equal(Object.keys(probe.options).includes('read-only'), false);
    assert.equal(Object.keys(probe.options).includes('no-sign'), false);
});

// ── through the CLI, against a local TCP server standing in for the Chrome debugging port ──

test('through the CLI: probe on the create-coupon call exits 2 and never connects to the browser', async () => {
    const chrome = await fakeChrome();
    try {
        for (const args of [
            ['--path', 'edith:/coupon/templates/v2', '--method', 'POST', '--body', '{"template_name":"x"}', '--execute'],
            ['--path', 'edith:/coupon/templates/v2', '--body', '{}', '--execute'],
            ['--path', 'edith:/coupon/templates/c0ffee00c0ffee00c0ffee01', '--method', 'DELETE', '--execute'],
        ]) {
            const r = await cli(['probe', ...args], { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, args.join(' '));
            assert.match(r.stderr, /READ_GUARD/);
            assert.match(r.stderr, /nothing was sent/);
            assert.equal(r.stdout, '', 'no result is printed for a refusal');
        }
        assert.equal(chrome.count(), 0, 'the debugging port was never touched');
    } finally { await chrome.close(); }
});

function sessionFile() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-probe-'));
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, JSON.stringify({ session: { cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' } }), { mode: 0o600 });
    return f;
}

test('probe over HTTP with a session file: sent by this process (one request), the browser is not contacted, a refusal still sends nothing', async () => {
    const chrome = await fakeChrome();
    try {
        const sent = [];
        const notes = [];
        const ctx = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note: (m) => notes.push(m), httpSend: async (r) => { sent.push(r); return { statusCode: 200, headers: {}, body: OK }; } };
        const file = sessionFile();
        const out = await probe.run({ path: 'edith:/coupon/templates/v2', execute: true, transport: 'http', 'session-file': file }, ctx);
        assert.equal(out.result.transport, 'http');
        assert.equal(out.result.envelope.ok, true);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].method, 'GET');
        assert.equal(chrome.count(), 0);
        await assert.rejects(() => probe.run({ path: 'edith:/coupon/templates/v2', method: 'POST', body: '{}', execute: true, transport: 'http', 'session-file': file }, ctx), (e) => e.code === 'READ_GUARD');
        assert.equal(sent.length, 1, 'the refused request was not sent');
        assert.equal(chrome.count(), 0);
    } finally { await chrome.close(); }
});

test('api is the general tool and says so: not read-only, not behind the guard, pointing to probe', async () => {
    const api = await import('../src/commands/api.mjs');
    assert.match(api.help, /NOT a read-only tool/);
    assert.match(api.help, /xhs probe/);
    const usage = (await import('../src/cli.mjs')).usage();
    assert.match(usage, /api .*NOT read-only/);
    assert.match(usage, /probe .*read request/);
});
