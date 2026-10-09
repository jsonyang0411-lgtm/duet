// Shared helpers for the HTTP transport tests. Not a test file (no ".test." in the name): node --test test/*.test.mjs
// does not run it. Every cookie value, token and account here is made up.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { HttpTransport } from '../src/http-transport.mjs';
import { buildRequest } from '../src/request.mjs';
import { writeSessionFile } from '../src/session.mjs';

/** A local server plays the platform. The site is the real shape with the server's origin. */
export async function serve(handler) {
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

/**
 * A site whose origin nothing listens on, shaped like what serve() returns: a connection to it is refused, always. Port 8 is a low
 * port that fetch does not block (port 1, for one, is on its list of bad ports and fails before any connection) and that no test server
 * holds (they all bind an ephemeral port), and the client has no pooled socket to it. A server that was just closed is not the same
 * thing: a request can ride a socket the client still holds to it, which the closing server answers by closing ("other side closed":
 * sent, no answer) instead of refusing the connection — a test built on that fails about one run in a hundred when the machine is busy.
 */
export function deadSite() {
    const origin = 'http://127.0.0.1:8';
    const site = Object.freeze({ id: 'fxg', label: '抖店', origin, extraOrigins: [], needsLogin: true, home: `${origin}/` });
    return { seen: [], origin, site, close() {} };
}

export const json = (res, body, status = 200, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
};

export const cookie = (name, value, domain = '127.0.0.1', extra = {}) => ({
    name, value, domain, path: '/', hostOnly: true, secure: false, httpOnly: false, sameSite: null, expires: null, ...extra,
});

export const entry = (cookies, extra = {}) => ({
    source: 'file', exportedAt: '2026-09-29T01:00:00.000Z', browser: null, userAgent: 'UA-TEST/1', context: {}, cookies, ...extra,
});

export const transport = (s, cookies, opts = {}) => new HttpTransport({
    site: s.site, entry: entry(cookies), source: 'file', file: '/x/session.json', minIntervalMs: 0, ...opts,
});

export const get = (s, p, query = {}) => buildRequest({ site: s.site, path: p, query });
export const post = (s, p, body = {}) => buildRequest({ site: s.site, path: p, method: 'POST', body });

/** A Response whose body delivers `first` and then fails with exactly `error` (no cause unless the caller gives one). */
export function brokenBody(error, { status = 200, headers = {}, first = 'abc' } = {}) {
    const stream = new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode(first)); },
        pull(controller) { controller.error(error); },
    });
    return new Response(stream, { status, headers: { 'content-type': 'application/json', ...headers } });
}

/** A fetch stand-in that records what it was given and answers from a handler. */
export function fakeFetch(handler) {
    const calls = [];
    const fn = async (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers, body: init.body });
        const out = handler({ url: new URL(url), init, n: calls.length });
        if (out instanceof Response) return out;
        return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    fn.calls = calls;
    return fn;
}

const siteCookie = (name, value) => ({
    name, value, domain: 'jinritemai.com', path: '/', hostOnly: false, secure: true, httpOnly: true, sameSite: null, expires: null,
});

/** A session file (0600, in a fresh temp dir) holding the same fake cookies for the given real sites. */
/** One directory per process for every session file the tests make (made when the first is asked for, removed when the process ends): a suite run must not leave a hundred directories in the system's temporary folder. */
let sessionRoot = null;
let sessionCount = 0;
export function sessionAt(siteIds, contexts = {}) {
    if (sessionRoot === null) {
        sessionRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-http-stage-'));
        process.on('exit', () => { try { fs.rmSync(sessionRoot, { recursive: true, force: true }); } catch { /* best effort */ } });
    }
    sessionCount += 1;
    const dir = path.join(sessionRoot, String(sessionCount));
    fs.mkdirSync(dir);
    const file = path.join(dir, 'session.json');
    const sites = {};
    for (const id of siteIds) {
        sites[id] = entry([siteCookie('sessionid', 'FAKE-SESSION-VALUE'), siteCookie('csrf_session_id', 'FAKE-CSRF-VALUE')],
            { source: 'chrome-cdp', context: contexts[id] ?? {} });
    }
    writeSessionFile(file, { sites });
    return file;
}

const DEAD_CDP = 'http://127.0.0.1:9';

/** Run the CLI with an injected fetch; the debugging endpoint is a closed port, so a fallback to a page would fail loudly. */
export async function run(argv, { fetch, env = {}, extra = {} } = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
        // httpUnsupported: {} — the HTTP FORM of a command that the platform refused without the page signature is still exercised here
        // (the request it builds, the SCHEMA_MISMATCH on an empty 200); the refusal itself is tested in http-unsupported.test.mjs
        env: { DY_CDP_ENDPOINT: DEAD_CDP, DY_HTTP_MIN_INTERVAL_MS: '0', ...env }, fetch, httpUnsupported: {}, ...extra,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}
