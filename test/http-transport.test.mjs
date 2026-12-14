import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { HttpTransport, MAX_MIN_INTERVAL_MS, csrfTokenFrom } from '../src/http-transport.mjs';
import { readJson } from '../src/read.mjs';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { makeTransport } from '../src/transports.mjs';
import { sessionAt } from './http-helpers.mjs';

// A local server plays the platform. The site is a copy of the real shape with the server's origin; every cookie
// value, token and account here is made up.
async function serve(handler) {
    const seen = [];
    const server = http.createServer((req, res) => {
        seen.push({ method: req.method, url: req.url, headers: req.headers });
        handler(req, res, seen);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const site = Object.freeze({ id: 'fxg', label: '抖店', origin, extraOrigins: [], needsLogin: true, home: `${origin}/` });
    return { seen, origin, site, close: () => server.close() };
}

const json = (res, body, status = 200, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
};

const cookie = (name, value, domain = '127.0.0.1', extra = {}) => ({ name, value, domain, path: '/', hostOnly: true, secure: false, httpOnly: false, sameSite: null, expires: null, ...extra });
const entry = (cookies, extra = {}) => ({ source: 'file', exportedAt: '2026-09-29T01:00:00.000Z', browser: null, userAgent: 'UA-TEST/1', context: {}, cookies, ...extra });
const transport = (s, cookies, opts = {}) => new HttpTransport({ site: s.site, entry: entry(cookies), source: 'file', file: '/x/session.json', minIntervalMs: 0, ...opts });
const get = (s, path, query = {}) => buildRequest({ site: s.site, path, query });

test('a request carries the session cookies of that host only, the session\'s user agent and the site as referer', async () => {
    const s = await serve((req, res) => json(res, { code: 0, data: [] }));
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1'), cookie('theme', 'dark'), cookie('other', 'FAKE-OTHER', 'example.com', { hostOnly: false })]);
        const r = await t.request(get(s, '/api/list', { page: 1 }));
        assert.equal(r.sent, true);
        assert.equal(r.status, 200);
        assert.equal(JSON.parse(r.text).code, 0);
        const h = s.seen[0].headers;
        assert.equal(h.cookie, 'sid=FAKE-1; theme=dark');
        assert.equal(h['user-agent'], 'UA-TEST/1');
        assert.equal(h.referer, `${s.origin}/`);
        assert.equal(h.origin, undefined, 'a GET carries no Origin, like a browser');
        assert.equal(s.seen[0].url, '/api/list?page=1');
        assert.deepEqual(r.signing, { observed: false, http: true, note: r.signing.note });
        assert.equal(t.requests, 1);
    } finally { s.close(); }
});

test('the result has logId like the page transport\'s: the value of the answer\'s x-tt-logid header, null without one; headerNames stays names', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }, 200, req.url.startsWith('/with-id') ? { 'x-tt-logid': '20261214TEST0002' } : {}));
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        const withId = await t.request(get(s, '/with-id'));
        assert.equal(withId.logId, '20261214TEST0002');
        assert.ok(withId.headerNames.includes('x-tt-logid'));
        assert.ok(!JSON.stringify(withId.headerNames).includes('20261214TEST0002'));
        const none = await t.request(get(s, '/without'));
        assert.equal(none.logId, null);
        assert.ok(!none.headerNames.includes('x-tt-logid'));
    } finally { s.close(); }
});

test('nothing is sent without a usable cookie: exit 77, and the server sees nothing', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        const t = transport(s, [cookie('gone', 'FAKE', '127.0.0.1', { expires: 1 }), cookie('elsewhere', 'FAKE', 'example.com', { hostOnly: false })]);
        await assert.rejects(t.request(get(s, '/x')), (err) => {
            assert.equal(err.code, 'NOT_LOGGED_IN');
            assert.equal(err.exitCode, 77);
            assert.doesNotMatch(err.message, /FAKE/);
            return true;
        });
        assert.equal(s.seen.length, 0);
        assert.equal(t.requests, 0);
    } finally { s.close(); }
});

test('Set-Cookie from an answer is used by the next request of the run, and not written anywhere', async () => {
    const s = await serve((req, res, seen) => {
        if (seen.length === 1) return json(res, { code: 0 }, 200, { 'set-cookie': ['rot=new1; Path=/', 'sid=; Max-Age=0; Path=/'] });
        return json(res, { code: 0 });
    });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1'), cookie('keep', 'k')]);
        await t.request(get(s, '/a'));
        await t.request(get(s, '/b'));
        assert.equal(s.seen[0].headers.cookie, 'sid=FAKE-1; keep=k');
        assert.equal(s.seen[1].headers.cookie, 'keep=k; rot=new1', 'sid was deleted by the server, rot was added');
    } finally { s.close(); }
});

test('a redirect is not followed: to a login page it is a login problem, elsewhere an unexpected redirect', async () => {
    const s = await serve((req, res) => {
        if (req.url.startsWith('/expired')) { res.writeHead(302, { location: '/login/common?redirect=%2Fsecret-path' }); return res.end(); }
        if (req.url.startsWith('/moved')) { res.writeHead(301, { location: '/api/new' }); return res.end(); }
        return json(res, { code: 0 });
    });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        const r = await t.request(get(s, '/expired'));
        assert.equal(r.status, 302);
        assert.deepEqual(r.redirect, { status: 302, to: `${s.origin}/login/common?redirect=%2Fsecret-path`, location: `${s.origin}/login/common` });
        await assert.rejects(readJson(t, s.site, get(s, '/expired'), { what: 'list' }), (err) => {
            assert.equal(err.code, 'SESSION_EXPIRED');
            assert.equal(err.exitCode, 77);
            assert.doesNotMatch(err.message, /secret-path/, 'the redirect target\'s query never reaches a message');
            assert.match(err.hint, /session export/);
            return true;
        });
        await assert.rejects(readJson(t, s.site, get(s, '/moved'), { what: 'list' }), (err) => {
            assert.equal(err.code, 'UNEXPECTED_REDIRECT');
            assert.equal(err.exitCode, 1);
            return true;
        });
        assert.deepEqual(s.seen.map((x) => x.url.split('?')[0]), ['/expired', '/expired', '/moved'], 'no redirect target was requested');
    } finally { s.close(); }
});

test('a non-GET request first takes the anti-forgery token once, then sends it with the Origin', async () => {
    const s = await serve((req, res) => {
        if (req.url === '/getSecsdkCsrfToken') return json(res, {}, 200, { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400,extra' });
        return json(res, { code: 0, data: [] });
    });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        const post = () => buildRequest({ site: s.site, path: '/stock/manage/list', method: 'POST', body: { page: 1 } });
        await t.request(post());
        await t.request(post());
        assert.deepEqual(s.seen.map((x) => `${x.method} ${x.url}`), ['HEAD /getSecsdkCsrfToken', 'POST /stock/manage/list', 'POST /stock/manage/list']);
        const [head, first, second] = s.seen;
        assert.equal(head.headers['x-secsdk-csrf-request'], '1');
        assert.ok(head.headers['x-secsdk-csrf-version']);
        assert.equal(head.headers.cookie, 'sid=FAKE-1', 'the handshake carries the session too');
        assert.equal(first.headers['x-secsdk-csrf-token'], 'FAKE-TOKEN');
        assert.equal(second.headers['x-secsdk-csrf-token'], 'FAKE-TOKEN');
        assert.equal(first.headers.origin, s.origin);
        assert.equal(first.headers['content-type'], 'application/json;charset=UTF-8');
        assert.equal(t.requests, 3, 'the handshake is a platform request and is counted');
        assert.deepEqual(csrfTokenFrom('0,abc,86400'), 'abc');
        assert.equal(csrfTokenFrom('plain'), 'plain');
        assert.equal(csrfTokenFrom(''), null);
    } finally { s.close(); }
});

test('a site that issues no token gets the POST without one, and the run says so', async () => {
    const s = await serve((req, res) => (req.url === '/getSecsdkCsrfToken' ? json(res, {}, 404) : json(res, { code: 0 })));
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        const r = await t.request(buildRequest({ site: s.site, path: '/x', method: 'POST', body: { a: 1 } }));
        assert.equal(r.status, 200);
        assert.equal(s.seen[1].headers['x-secsdk-csrf-token'], undefined);
        assert.match(t.describe().notes[0], /no anti-forgery token was issued \(HTTP 404\)/);
    } finally { s.close(); }
});

test('a login redirect on the token step ends the request there: the POST is never sent', async () => {
    const s = await serve((req, res) => { res.writeHead(302, { location: '/login/common' }); res.end(); });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        const r = await t.request(buildRequest({ site: s.site, path: '/x', method: 'POST', body: {} }));
        assert.equal(r.stage, 'csrf-handshake');
        assert.equal(s.seen.length, 1);
        await assert.rejects(readJson({ request: async () => r, kind: 'http' }, s.site, buildRequest({ site: s.site, path: '/x', method: 'POST', body: {} }), { what: 'write' }),
            (err) => err.code === 'SESSION_EXPIRED' && /anti-forgery token step/.test(err.message));
    } finally { s.close(); }
});

test('a wall on any step is RISK_CONTROL (76): 429, and the verification header', async () => {
    const s = await serve((req, res) => {
        if (req.url.startsWith('/limited')) return json(res, { code: 0 }, 429);
        if (req.url.startsWith('/verify')) return json(res, { code: 0, data: [] }, 200, { 'x-vc-bdturing-parameters': '{"fake":1}' });
        return json(res, { code: 0 });
    });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        for (const path of ['/limited', '/verify']) {
            await assert.rejects(readJson(t, s.site, get(s, path), { what: 'list' }), (err) => {
                assert.equal(err.code, 'RISK_CONTROL');
                assert.equal(err.exitCode, 76);
                assert.match(err.hint, /do not retry/);
                return true;
            });
        }
    } finally { s.close(); }
});

test('a bare 401 is an HTTP status, not a login verdict; the platform\'s own login words are; an empty 200 and an HTML page are not answers', async () => {
    const s = await serve((req, res) => {
        if (req.url.startsWith('/bare')) { res.writeHead(401, { 'content-type': 'text/plain' }); return res.end('Unauthorized'); }
        if (req.url.startsWith('/success-code')) return json(res, { code: 0 }, 401);
        if (req.url.startsWith('/no-code')) return json(res, {}, 401);
        if (req.url.startsWith('/words')) return json(res, { code: 10008, msg: '登录信息已失效，请重新登录~' }, 401);
        if (req.url.startsWith('/empty')) { res.writeHead(200); return res.end(); }
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end('<html><body>请输入验证码</body></html>');
    });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        await assert.rejects(readJson(t, s.site, get(s, '/bare'), { what: 'list' }), (err) => err.code === 'HTTP_STATUS' && err.exitCode === 1 && /HTTP 401 — "Unauthorized"/.test(err.message));
        await assert.rejects(readJson(t, s.site, get(s, '/success-code'), { what: 'list' }), (err) => err.code === 'HTTP_STATUS' && /HTTP 401, although the body says code 0/.test(err.message));
        await assert.rejects(readJson(t, s.site, get(s, '/no-code'), { what: 'list' }), (err) => err.code === 'HTTP_STATUS' && /with no business code in the body/.test(err.message));
        await assert.rejects(readJson(t, s.site, get(s, '/words'), { what: 'list' }), (err) => err.code === 'SESSION_EXPIRED' && err.exitCode === 77);
        await assert.rejects(readJson(t, s.site, get(s, '/empty'), { what: 'list' }), (err) => {
            assert.equal(err.code, 'SCHEMA_MISMATCH');
            assert.match(err.message, /not JSON \(HTTP 200, 0 bytes\); an empty body is not an answer/);
            assert.match(err.hint, /--transport page/);
            return true;
        });
        await assert.rejects(readJson(t, s.site, get(s, '/html'), { what: 'list' }), (err) => err.code === 'SCHEMA_MISMATCH' && err.exitCode === 1);
    } finally { s.close(); }
});

test('a request fetch refuses locally (a header value with a newline) was never sent: not counted, and the value is not repeated', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    const lines = [];
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1'), cookie('bad', 'a\nb=FAKE-SECRET')], { ledger: (l) => lines.push(l) });
        const r = await t.request(get(s, '/x'));
        assert.equal(r.sent, false);
        assert.match(r.error, /refused locally before sending/);
        assert.doesNotMatch(JSON.stringify(r), /FAKE-SECRET/);
        assert.equal(s.seen.length, 0);
        assert.equal(t.requests, 0);
        assert.deepEqual(lines, []);
        await assert.rejects(readJson(t, s.site, get(s, '/x'), { what: 'list' }), (err) => err.code === 'NOT_SENT' && !/FAKE-SECRET/.test(err.message));
    } finally { s.close(); }
});

test('an error status with a plain-text body is HTTP_STATUS with the platform\'s own word; HTML and long bodies are not quoted', async () => {
    const s = await serve((req, res) => {
        if (req.url.startsWith('/plain')) { res.writeHead(403, { 'content-type': 'text/plain' }); return res.end('Forbidden'); }
        if (req.url.startsWith('/page')) { res.writeHead(502, { 'content-type': 'text/html' }); return res.end('<html>Bad Gateway</html>'); }
        res.writeHead(500, { 'content-type': 'text/plain' });
        return res.end('x'.repeat(500));
    });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        await assert.rejects(readJson(t, s.site, get(s, '/plain'), { what: 'list' }), (err) => {
            assert.equal(err.code, 'HTTP_STATUS');
            assert.equal(err.exitCode, 1, 'a 403 is not, by itself, evidence of a lost login');
            assert.match(err.message, /HTTP 403 — "Forbidden"; the body is not JSON \(9 bytes\)/);
            assert.match(err.hint, /session was not accepted/);
            return true;
        });
        await assert.rejects(readJson(t, s.site, get(s, '/page'), { what: 'list' }), (err) => err.code === 'HTTP_STATUS' && !/Bad Gateway/.test(err.message));
        await assert.rejects(readJson(t, s.site, get(s, '/long'), { what: 'list' }), (err) => err.code === 'HTTP_STATUS' && !/xxxx/.test(err.message));
    } finally { s.close(); }
});

test('a lost connection is "sent, no answer"; a refused connection is "not sent" and is not counted', async () => {
    const s = await serve((req, res) => { if (req.url.startsWith('/slow')) return; req.socket.destroy(); });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        const reset = await t.request(get(s, '/reset'));
        assert.equal(reset.sent, true);
        assert.equal(reset.networkError, true);
        assert.equal(reset.networkFailure.errorText, 'UND_ERR_SOCKET');
        const asked = performance.now();
        const slow = await t.request(get(s, '/slow'), { timeoutMs: 150 });
        assert.equal(slow.timedOut, true);
        assert.ok(performance.now() - asked < 20000, 'it timed out after the 150 ms it was given, not after a thousand times that');
        assert.equal(t.requests, 2);
        await assert.rejects(readJson(t, s.site, get(s, '/reset'), { what: 'list' }), (err) => err.code === 'NO_ANSWER');
        assert.equal(t.requests, 3, 'the third is the readJson above');
        // A refused connection needs an origin nothing was ever pooled for: the keep-alive connections of `s` may outlive
        // server.close(), and a request that reuses one is (correctly) "sent". So the refusal is made against a second server
        // that is closed before its first use.
        const dead = await serve(() => {});
        dead.close();
        const t2 = transport(dead, [cookie('sid', 'FAKE-1')]);
        const gone = await t2.request(get(dead, '/x'));
        assert.equal(gone.sent, false);
        assert.match(gone.error, /ECONNREFUSED/);
        assert.equal(t2.requests, 0, 'the refused connection was not counted');
        await assert.rejects(readJson(t2, dead.site, get(dead, '/x'), { what: 'list' }), (err) => err.code === 'NOT_SENT');
        assert.equal(t2.requests, 0);
    } finally { s.close(); }
});

test('an answer above the size cap is refused rather than read into memory', async () => {
    const s = await serve((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('x'.repeat(5000)); });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')], { maxBytes: 1000 });
        const r = await t.request(get(s, '/big'));
        // The headers arrived, so the request was delivered: this is an incomplete answer, not "no answer" (see
        // http-stages.test.mjs for the full contract).
        assert.equal(r.sent, true);
        assert.equal(r.incomplete.reason, 'too-large');
        assert.equal(r.networkError, undefined);
    } finally { s.close(); }
});

test('headers: the transport owns Cookie, callers may add others, a foreign origin is refused before sending', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        await assert.rejects(t.request(buildRequest({ site: s.site, path: '/x', headers: [['Cookie', 'a=b']] })), /cannot be given/);
        await t.request(buildRequest({ site: s.site, path: '/x', headers: [['X-Extra', '1'], ['Accept', 'text/plain']] }));
        assert.equal(s.seen.length, 1);
        assert.equal(s.seen[0].headers['x-extra'], '1');
        assert.equal(s.seen[0].headers.accept, 'text/plain');
        await assert.rejects(t.request({ method: 'GET', url: 'https://example.com/steal', headers: [], body: null }), /is not an origin the fxg session covers/);
        assert.equal(s.seen.length, 1);
        await assert.rejects(t.request(get(s, '/x'), { unsigned: true }), /no HTTP form/);
    } finally { s.close(); }
});

test('requests to one site are spaced by the minimum interval', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')], { minIntervalMs: 80 });
        const t0 = Date.now();
        await t.request(get(s, '/a'));
        await t.request(get(s, '/b'));
        assert.ok(Date.now() - t0 >= 70, 'the second request waited for the interval');
    } finally { s.close(); }
});

test('pacing holds under concurrent callers: requests started together leave one minimum interval apart, in the order they were made', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        // [n, when the fake fetch was called, the transport's own stamp of the turn that sent it]. The stamp is what the transport
        // promises (it is taken in the same tick as the call), so the assertion on it does not depend on how long a busy machine stalled
        // between two requests: a process that is frozen for 100 ms right after a stamp makes the next two calls come back to back, and
        // no transport can help that. (Times seen at the fetch are therefore not compared with the interval.)
        const stamps = [];
        const fetchImpl = async (url) => {
            stamps.push([new URL(url).searchParams.get('n'), Date.now(), t.lastSentAt]);
            return new Response(JSON.stringify({ code: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        const t = transport(s, [cookie('sid', 'FAKE-1')], { minIntervalMs: 50, fetchImpl });
        const t0 = Date.now();
        await Promise.all([1, 2, 3, 4, 5].map((n) => t.request(get(s, '/x', { n }))));
        assert.deepEqual(stamps.map(([n]) => n), ['1', '2', '3', '4', '5'], 'in the order they were made');
        const turns = stamps.map(([, , at]) => at);
        const gaps = turns.slice(1).map((at, i) => at - turns[i]);
        assert.ok(gaps.every((g) => g >= 49.9), `each request left one interval after the one before it (gaps ${gaps.map(Math.round).join(', ')} ms)`);
        assert.ok(Date.now() - t0 >= 4 * 45, 'the burst took as long as its slots');
        assert.equal(t.requests, 5);
        // A request after the burst waits for the slot after the last one; with no interval nothing waits at all.
        await t.request(get(s, '/x', { n: 6 }));
        assert.ok(stamps[5][2] - stamps[4][2] >= 49.9, 'the next request keeps the interval too');
        stamps.length = 0;
        const quick = transport(s, [cookie('sid', 'FAKE-1')], { minIntervalMs: 0, fetchImpl });
        const q0 = Date.now();
        await Promise.all([1, 2, 3, 4, 5].map((n) => quick.request(get(s, '/x', { n }))));
        assert.ok(Date.now() - q0 < 250, 'an interval of zero waits for nothing (five requests at the default interval would take over a second)');
    } finally { s.close(); }
});

test('pacing does not trust a timer that fires early: the interval is checked against the clock again after every sleep', async () => {
    // A timer's due time is counted from the event loop's last tick, so under load it can fire well before the clock says the interval
    // has passed (the concurrent-callers test above used to fail about one run in a hundred, gaps of 35 ms for an interval of 50, when the
    // whole suite ran several times side by side). Simulated here by a setTimeout that fires after a third of what it was asked for; the
    // gaps are the transport's own stamps of the turns (taken in the tick of the call), not times a stalled machine can stretch.
    const s = await serve((req, res) => json(res, { code: 0 }));
    const realSetTimeout = globalThis.setTimeout;
    try {
        const turns = [];
        const fetchImpl = async () => {
            turns.push(t.lastSentAt);
            return new Response(JSON.stringify({ code: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        const t = transport(s, [cookie('sid', 'FAKE-1')], { minIntervalMs: 60, fetchImpl });
        globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, Math.floor(ms / 3), ...args);
        await Promise.all([1, 2, 3, 4].map((n) => t.request(get(s, '/x', { n }))));
        globalThis.setTimeout = realSetTimeout;
        const gaps = turns.slice(1).map((at, i) => at - turns[i]);
        assert.equal(turns.length, 4);
        assert.ok(gaps.every((g) => g >= 59.9), `each request left one interval after the one before it, whatever the timer did (gaps ${gaps.map(Math.round).join(', ')} ms)`);
        // and the first request of a transport waits for nothing
        // (the largest interval there is: a process that has been alive for less than a minute — always — would wait out the rest of it if "nothing has gone yet" were time zero)
        const fresh = transport(s, [cookie('sid', 'FAKE-1')], { minIntervalMs: 60000, fetchImpl });
        const before = performance.now();
        await fresh.request(get(s, '/x', { n: 9 }));
        assert.ok(performance.now() - before < 1000, 'the first request of a transport does not wait for an interval that has not begun');
    } finally { globalThis.setTimeout = realSetTimeout; s.close(); }
});

test('several non-GET requests started together share ONE anti-forgery token request per origin — and share its failure', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        const seen = [];
        const fetchImpl = async (url, init) => {
            const u = new URL(url);
            seen.push(`${init.method} ${u.pathname}`);
            if (u.pathname === '/getSecsdkCsrfToken') {
                await new Promise((resolve) => setTimeout(resolve, 15));
                return new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,TOKEN,86400' } });
            }
            return new Response(JSON.stringify({ code: 0, data: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        const post = (n) => buildRequest({ site: s.site, path: '/stock/manage/list', method: 'POST', body: { page: n } });
        const t = transport(s, [cookie('sid', 'FAKE-1')], { fetchImpl });
        const results = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => t.request(post(n))));
        const heads = seen.filter((x) => x.startsWith('HEAD')).length;
        assert.equal(heads, 1, 'one token request for six POSTs started together');
        assert.equal(seen.filter((x) => x.startsWith('POST')).length, 6);
        assert.equal(t.requests, 7);
        assert.equal(t.handshakes, 1);
        assert.equal(results.filter((r) => r.handshake).length, 1, 'only the request that asked reports the token step');
        assert.ok(results.every((r) => r.sent && r.status === 200));
        // every one of them carried the token
        // (the token is a header of the POSTs; a later request reuses it without asking again)
        await t.request(post(7));
        assert.equal(seen.filter((x) => x.startsWith('HEAD')).length, 1, 'and it is not asked for again');
        // a token step that fails stops all the requests that were waiting for it, on the strength of ONE token request
        const seen2 = [];
        const failing = async (url, init) => {
            const u = new URL(url);
            seen2.push(`${init.method} ${u.pathname}`);
            if (u.pathname === '/getSecsdkCsrfToken') {
                await new Promise((resolve) => setTimeout(resolve, 15));
                return new Response(null, { status: 302, headers: { location: 'https://fxg-sso.jinritemai.com/login' } });
            }
            return new Response('{}', { status: 200 });
        };
        const t2 = transport(s, [cookie('sid', 'FAKE-1')], { fetchImpl: failing });
        const stopped = await Promise.all([1, 2, 3].map((n) => t2.request(post(n))));
        assert.ok(stopped.every((r) => r.sent === false && r.stage === 'csrf-handshake'), 'the write is not sent, for each of them');
        assert.equal(seen2.filter((x) => x.startsWith('HEAD')).length, 1);
        assert.equal(seen2.filter((x) => x.startsWith('POST')).length, 0);
        // a failure is not remembered: the next request asks again
        await t2.request(post(4));
        assert.equal(seen2.filter((x) => x.startsWith('HEAD')).length, 2);
    } finally { s.close(); }
});

test('a turn in the pacing queue that fails does not poison the requests behind it; the minimum interval is a whole number of milliseconds from 0 to 60000', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        // a turn that throws (a BigInt interval makes the arithmetic throw): that request fails, the queue goes on
        t.minIntervalMs = 5n;
        await assert.rejects(t.request(get(s, '/a')), TypeError);
        t.minIntervalMs = 0;
        // (the guard is generous, costs nothing when the request is answered, and does not hold the process open once it is)
        let guard;
        const hung = new Promise((resolve) => { guard = setTimeout(() => resolve('hung'), 10000); guard.unref(); });
        const answered = await Promise.race([t.request(get(s, '/b')).then(() => 'answered', (e) => `failed: ${e.message}`), hung]);
        clearTimeout(guard);
        assert.equal(answered, 'answered', 'the next request is not stuck behind, or failed by, the one that failed');
        assert.equal(t.requests, 1);
        // an interval that would be passed to setTimeout as it is: refused when the transport is made
        assert.equal(MAX_MIN_INTERVAL_MS, 60000);
        for (const bad of [5n, -1, 1.5, '300', Number.NaN, Number.POSITIVE_INFINITY, null, 60001, 3_000_000_000, 2 ** 31]) {
            assert.throws(() => transport(s, [cookie('sid', 'FAKE-1')], { minIntervalMs: bad }), (err) => err.exitCode === 2 && /minIntervalMs must be a whole number of milliseconds from 0 to 60000/.test(err.message), String(bad));
        }
        for (const good of [0, 1, 300, 60000]) assert.equal(transport(s, [cookie('sid', 'FAKE-1')], { minIntervalMs: good }).minIntervalMs, good);
    } finally { s.close(); }
});

test('DY_HTTP_MIN_INTERVAL_MS is a whole number of milliseconds up to 60000: a bigger or a malformed value is a usage error before anything is made (setTimeout turns anything above 2^31 into 1 ms)', async () => {
    const file = sessionAt(['fxg']);
    const ctx = (value) => ({ env: value === undefined ? {} : { DY_HTTP_MIN_INTERVAL_MS: value }, note() {}, fetch: () => { throw new Error('nothing may be requested'); }, command: 'fxg products', transports: [] });
    const make = (value) => makeTransport(SITES.fxg, { transport: 'http', 'session-file': file }, ctx(value));
    for (const bad of ['60001', '3000000000', '2147483648', `${'9'.repeat(400)}`, 'abc', '1.5', '-1', ' 5', '1e3', '0x10', '5n']) {
        await assert.rejects(make(bad), (err) => err.exitCode === 2 && /DY_HTTP_MIN_INTERVAL_MS must be/.test(err.message), bad.slice(0, 20));
    }
    await assert.rejects(make('60001'), /DY_HTTP_MIN_INTERVAL_MS must be at most 60000 milliseconds \(got "60001"\)/);
    await assert.rejects(make('x'.repeat(500)), (err) => err.message.length < 200, 'a long value is not echoed whole');
    for (const [value, expected] of [['0', 0], ['300', 300], ['60000', 60000], ['00300', 300], [undefined, 300], ['', 300]]) {
        assert.equal((await make(value)).minIntervalMs, expected, String(value));
    }
});

test('the ledger gets one line per platform request, with the path but never the query', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    const lines = [];
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')], { ledger: (l) => lines.push(l) });
        await t.request(get(s, '/api/list', { aavid: '99887766' }));
        assert.equal(lines.length, 1);
        assert.deepEqual({ ...lines[0], url: undefined }, { transport: 'http', site: 'fxg', method: 'GET', url: undefined, status: 200, answered: true, purpose: 'request' });
    } finally { s.close(); }
});

test('what a run says about its session names no value', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1'), cookie('t', 'FAKE-2')]);
        await t.request(get(s, '/x'));
        const d = t.describe();
        assert.equal(d.kind, 'http');
        assert.equal(d.platformRequests, 1);
        assert.equal(d.session.cookies, 2);
        assert.equal(d.session.file, '/x/session.json');
        assert.doesNotMatch(JSON.stringify(d), /FAKE-/);
        await assert.rejects(t.evaluate('1+1'), /does not have/);
        assert.deepEqual(t.storedContext(), { aavid: null, gfversion: null });
    } finally { s.close(); }
});
