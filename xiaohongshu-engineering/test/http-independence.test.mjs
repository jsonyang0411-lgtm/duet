// "Independent HTTP" means what it says: with a session file the browser is never asked, and a session file that cannot be
// used is an error — not a reason to quietly borrow the browser's login instead. A local TCP server stands in for the
// Chrome debugging port and counts every connection made to it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as coupons from '../src/commands/coupons.mjs';
import * as coupon from '../src/commands/coupon.mjs';
import * as activitySignup from '../src/commands/activity-signup.mjs';
import * as shareGift from '../src/commands/share-gift.mjs';
import * as promotions from '../src/commands/promotions.mjs';

const OK = JSON.stringify({ code: 0, success: true, msg: 'ok', data: { templates: [], total_count: 0 } });

async function fakeChrome() {
    let connections = 0;
    const server = http.createServer((req, res) => { connections += 1; res.statusCode = 500; res.end('not a browser'); });
    server.on('connection', () => { connections += 1; });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { endpoint: `http://127.0.0.1:${server.address().port}`, count: () => connections, close: () => new Promise((resolve) => server.close(resolve)) };
}

function sessionFile(body) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-indep-'));
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body), { mode: 0o600 });
    return f;
}
const GOOD = { session: { cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' } };

function ctxFor(chrome, send, env = {}) {
    const notes = [];
    return { ctx: { env: { XHS_CDP_ENDPOINT: chrome.endpoint, ...env }, note: (m) => notes.push(m), httpSend: send }, notes };
}
const answer = (body, statusCode = 200) => async () => ({ statusCode, headers: {}, body });

test('a session file + an unreachable-or-live debug port: the browser is never contacted, and the request is sent by this process', async () => {
    const chrome = await fakeChrome();
    try {
        const sent = [];
        const { ctx } = ctxFor(chrome, async (r) => { sent.push(r); return { statusCode: 200, headers: {}, body: OK }; });
        const out = await coupons.run({ transport: 'http', 'session-file': sessionFile(GOOD) }, ctx);
        assert.equal(out.result.total, 0);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].headers.cookie.includes('a1=A1VALUE0123456789abc'), true, 'the session file\'s cookie went out');
        assert.equal(chrome.count(), 0, 'the debug port was not touched');
    } finally { await chrome.close(); }
});

test('every new marketing command runs on a session file without touching the browser', async () => {
    const chrome = await fakeChrome();
    try {
        const platform = async (r) => {
            const p = new URL(r.url).pathname;
            const body = p.endsWith('/tool_list') ? { code: 0, success: true, data: { success: true, code: 0, data: { tool_groups: [], recommend_tools: [] } } }
                : p.includes('/sub_activity/') && !p.endsWith('/pool-item') ? { code: 0, success: true, data: { id: 'b0b0b0b0b0b0b0b0b0b0b001', activity_id: 'x', name: 'n' } }
                    : p.endsWith('/pool-item') || p.endsWith('/search-signup-target') ? { code: 0, success: true, data: { total: 0 } }
                        : p.endsWith('/seller/info/v2') ? { code: 0, success: true, data: { seller_id: 'SELLER' } }
                            : p.endsWith('/review/v2/activity_list') ? { code: 0, success: true, data: { total: 0, activity_list: [] } }
                                : p.endsWith('/activity_search') ? { code: 0, success: true, data: { total: 0 } }
                                    : { code: 0, success: true, data: { templates: [], total_count: 0 } };
            return { statusCode: 200, headers: {}, body: JSON.stringify(body) };
        };
        const file = sessionFile(GOOD);
        const runs = [
            [coupons, { tool: undefined }],
            [activitySignup, { 'sub-activity-id': 'b0b0b0b0b0b0b0b0b0b0b001' }],
            [activitySignup, { 'sub-activity-id': 'b0b0b0b0b0b0b0b0b0b0b001', view: 'registered' }],
            [shareGift, {}],
            [promotions, {}],
        ];
        for (const [cmd, opts] of runs) await cmd.run({ ...opts, transport: 'http', 'session-file': file }, ctxFor(chrome, platform).ctx);
        await assert.rejects(() => coupon.run({ 'template-id': ['c0ffee00c0ffee00c0ffee01'], transport: 'http', 'session-file': file }, ctxFor(chrome, platform).ctx), (e) => e.code === 'NOT_FOUND');
        assert.equal(chrome.count(), 0);
    } finally { await chrome.close(); }
});

test('a session file that cannot be used is an error — the browser is not asked instead', async () => {
    const chrome = await fakeChrome();
    try {
        const never = async () => { throw new Error('nothing may be sent'); };
        const cases = [
            [path.join(os.tmpdir(), 'xhs-does-not-exist.json'), 'USAGE', /cannot read --session-file/],
            [sessionFile('this is not json'), 'USAGE', /not valid JSON/],
            [sessionFile('[]'), 'SESSION_INVALID', null],
            [sessionFile({ session: { a1: 'x' } }), 'SESSION_INVALID', /no cookie/],
            [sessionFile({ session: { cookie: '   ' } }), 'SESSION_INVALID', null],
        ];
        for (const [file, code, msg] of cases) {
            const { ctx } = ctxFor(chrome, never);
            await assert.rejects(() => coupons.run({ transport: 'http', 'session-file': file }, ctx), (e) => e.code === code && (msg === null || msg.test(e.message)), `${code} for ${path.basename(file)}`);
        }
        assert.equal(chrome.count(), 0, 'none of them fell back to the browser');
    } finally { await chrome.close(); }
});

test('a session the platform refuses (HTTP 401) is a login failure (77), not a reason to retry with the browser\'s session', async () => {
    const chrome = await fakeChrome();
    try {
        let sent = 0;
        const { ctx } = ctxFor(chrome, async () => { sent += 1; return { statusCode: 401, headers: {}, body: '' }; });
        await assert.rejects(() => coupons.run({ transport: 'http', 'session-file': sessionFile(GOOD) }, ctx), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
        assert.equal(sent, 1, 'one request, no retry');
        assert.equal(chrome.count(), 0);
    } finally { await chrome.close(); }
});

test('XHS_COOKIE is a session source of its own: it does not open the browser either', async () => {
    const chrome = await fakeChrome();
    try {
        const { ctx } = ctxFor(chrome, answer(OK), { XHS_COOKIE: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', XHS_ACCESS_TOKEN: 'AT-TOKEN0123456789' });
        await coupons.run({ transport: 'http' }, ctx);
        assert.equal(chrome.count(), 0);
    } finally { await chrome.close(); }
});

test('with no session source at all the default is the running browser — and it says so; that is the one path that talks to it', async () => {
    const chrome = await fakeChrome();
    try {
        const { ctx, notes } = ctxFor(chrome, answer(OK));
        await assert.rejects(() => coupons.run({ transport: 'http' }, ctx), (e) => e.code === 'CDP_UNREACHABLE' && /answered HTTP 500/.test(e.message), 'the fake debug port is not a browser, so that is the error');
        assert.ok(chrome.count() > 0, 'the browser was asked, because nothing else was given');
        assert.equal(notes.some((n) => /session source/.test(n)), false, 'the run never got as far as announcing a session');
    } finally { await chrome.close(); }
});
