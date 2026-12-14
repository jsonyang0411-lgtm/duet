// Shared by the differential test of the media-upload work on the page transport (not a test file: no ".test." in the name): the scenarios in which EXISTING requests go through the page
// transport and through a few commands that use it, and the digests of everything that left the process.
//
// The digests in test/page-transport-differential.fixture.json were recorded from the source tree of main a8ed545 (`git archive a8ed545`, this file copied into its test/ directory, and
// `node --import ./test/hermetic.mjs test/page-transport-differential.mjs > test/page-transport-differential.fixture.json`): BEFORE the page transport grew `requestMedia`, `supportsBinary`
// and the page function `mediaRequest`. The test that compares them (page-transport-differential.test.mjs) is the proof that every existing request stays what it was:
//   * the source text of the code that runs in the page (pageRequest, pageStateProbe) and of describeSigning and of the methods of PageTransport that existed — what is sent to the tab as
//     an expression is built from it, so an expression for an existing request is byte for byte the same iff these are;
//   * for each of 24 scenarios, EVERY message to the DevTools connection (method, parameters, and the digest and length of each expression), the result or the error the caller got, the
//     transport's request count and its ledger lines — GET, POST with a JSON / form / raw / multipart body, unsigned, credentials, timeouts, the ways a request fails;
//   * pageRequest run against a stand-in XMLHttpRequest (in a sandbox) for a battery of payloads: what it opens, which headers it sets, what it sends, and what it resolves with;
//   * a few commands through the real dispatch against the fake 千川 platform of test/qianchuan-asset-helpers.mjs (materials, material-detail, material-delete, asset-upload-image): the
//     requests that left (method, URL, headers, body), stdout, stderr and the exit code.
// A SECOND INTENDED DIFFERENCE from a8ed545 (2026-12, the shared change "S1" of fxg stock-set / sku-list): the result pageRequest resolves for an answered request also has `logId`, the value of
// the answer's x-tt-logid header. That is ONE line of pageRequest (LOGID_LINE below). The fixture is NOT recorded again (it would stop being the proof against a8ed545): the line is taken out
// of the source text before the digests (pageRequestAsOnMain, and the expression of each Runtime.evaluate), and `logId` out of what the sandbox scenarios resolve; the test pins the line and
// the new key on their own. On the tree of a8ed545 none of this does anything: the line is not there.
// The clock and the random draw of the request signatures are fixed while a scenario runs, so the bytes are the same on every run. Every id, name and number here is made up.
import crypto from 'node:crypto';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { PageTransport, describeSigning, pageRequest, pageStateProbe } from '../src/transport.mjs';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { main } from '../src/cli.mjs';
import { AAVID, assetFactory, assetPlatform, freshAssets, pngBytes, tempRoot, writeFile } from './qianchuan-asset-helpers.mjs';

export const FIXED_NOW = Date.UTC(2026, 9, 13, 2, 0, 0);

const sha = (text) => crypto.createHash('sha256').update(String(text)).digest('base64url');

async function reproducibly(fn) {
    const realNow = Date.now;
    const realRandom = Math.random;
    let n = 0;
    Date.now = () => FIXED_NOW;
    Math.random = () => { n += 1; return ((n * 0.6180339887498949) % 1) || 0.5; };
    try {
        return await fn();
    } finally {
        Date.now = realNow;
        Math.random = realRandom;
    }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 1. the source text of what exists

const methodSource = (name) => {
    const d = Object.getOwnPropertyDescriptor(PageTransport.prototype, name);
    if (d === undefined) return null;
    return sha([d.value, d.get, d.set].filter(Boolean).map((f) => f.toString()).join('\n'));
};

/** The one line pageRequest has that it did not have at main a8ed545 (whole, with its indentation and its line end), and its source text without it. */
export const LOGID_LINE = "            logId: x.getResponseHeader('x-tt-logid') || null,\n";
export const pageRequestAsOnMain = () => pageRequest.toString().split(LOGID_LINE).join('');

export function sources() {
    return {
        pageRequest: sha(pageRequestAsOnMain()), pageRequestLength: pageRequestAsOnMain().length, pageStateProbe: sha(pageStateProbe.toString()), describeSigning: sha(describeSigning.toString()),
        methods: Object.fromEntries(['connect', 'openFresh', 'closeCreatedTab', 'pageState', 'evaluate', 'request', 'supportsMultipart', 'describe', 'close'].map((name) => [name, methodSource(name)])),
    };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 2. the transport, over a stand-in for the DevTools connection

const PREFIX = `(${pageRequest.toString()})(`;
/** An expression as it was at a8ed545: the page function without LOGID_LINE, the payload untouched. */
const expressionAsOnMain = (expression) => (expression.startsWith(PREFIX) ? `(${pageRequestAsOnMain()})(${expression.slice(PREFIX.length)}` : expression);

function fakeConnection(script) {
    const calls = [];
    const handlers = new Map();
    const conn = {
        closed: false,
        on(name, fn) {
            if (!handlers.has(name)) handlers.set(name, new Set());
            handlers.get(name).add(fn);
            return () => handlers.get(name).delete(fn);
        },
        emit(name, params) { for (const fn of handlers.get(name) ?? []) fn(params); },
        close() {},
        async send(method, params) {
            calls.push({ method, params });
            return script({ method, params, conn });
        },
    };
    return { conn, calls };
}

const callRecord = ({ method, params }) => (method === 'Runtime.evaluate'
    ? {
        method, evalDigest: sha(expressionAsOnMain(params.expression)), evalLength: expressionAsOnMain(params.expression).length, awaitPromise: params.awaitPromise, returnByValue: params.returnByValue,
        payload: params.expression.startsWith(PREFIX) ? JSON.parse(params.expression.slice(PREFIX.length, -1)) : null,
    }
    : { method, params });

export const okResult = (url) => ({ sent: true, status: 200, responseURL: url, contentType: 'application/json', text: '{"status_code":0,"data":{}}', headerNames: ['content-type'], iframeXhrNative: null });

/** Runs one scenario: `act(t)` on a PageTransport whose connection answers from `script`; records everything. */
export async function transportScenario({ site = SITES.qianchuan, script, act, closed = false }) {
    const ledger = [];
    const { conn, calls } = fakeConnection(script);
    conn.closed = closed;
    const t = new PageTransport({ site, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (line) => ledger.push(line), note() {} });
    t.conn = conn;
    let outcome;
    try {
        outcome = { value: await act(t) };
    } catch (err) {
        outcome = { error: { name: err?.name, code: err?.code ?? null, message: String(err?.message), exitCode: err?.exitCode ?? null, outcomeUnknown: err?.outcomeUnknown === true, hint: err?.hint ?? null } };
    }
    return JSON.parse(JSON.stringify({ calls: calls.map(callRecord), outcome, requests: t.requests, ledger, describe: t.describe(), supportsMultipart: t.supportsMultipart }));
}

export const answering = (result, { before = () => {} } = {}) => ({ method, params, conn }) => {
    if (method !== 'Runtime.evaluate') return {};
    before({ params, conn });
    return { result: { value: typeof result === 'function' ? result(params) : result } };
};

const urlOf = (params) => JSON.parse(params.expression.slice(PREFIX.length, -1)).url;
export const qc = (path, extra = {}) => buildRequest({ site: SITES.qianchuan, path, ...extra });

const multipartRequest = () => ({
    ...qc('/ad/api/creation/v1/material/upload-image-by-mode', { method: 'POST', query: { aavid: '9300000000000001' } }),
    headers: [['App', 'a'], ['X-CSRFToken', 'c'], ['qc-date', '1760320800000'], ['qc-key', 'abcdefgh'], ['qc-auth', 'f'.repeat(32)]],
    bodyType: 'multipart',
    multipart: { parts: [{ name: 'fileName', value: '图.png' }, { name: 'imageMode', value: '3,16,2,155,216' }, { name: 'Filedata', file: { name: '图.png', type: 'image/png', base64: Buffer.from(Array.from({ length: 300 }, (_, i) => i % 256)).toString('base64') } }, { name: 'aavid', value: '9300000000000001' }] },
});

export const TRANSPORT_SCENARIOS = {
    'get/plain': () => transportScenario({ script: answering((p) => okResult(urlOf(p))), act: (t) => t.request(qc('/ad/api/x', { query: { a: 1, b: 'two', c: { d: 1 } } })) }),
    'get/with-headers': () => transportScenario({ script: answering((p) => okResult(urlOf(p))), act: (t) => t.request(qc('/ad/api/x', { headers: [['qc-date', '1'], ['qc-key', 'k'], ['qc-auth', 'a']] })) }),
    'post/json': () => transportScenario({
        script: answering((p) => okResult(urlOf(p))),
        act: (t) => t.request(qc('/ad/api/y', { method: 'POST', body: { a: 1, b: [1, 2], aavid: '9300000000000001' }, headers: [['X-CSRFToken', 'c']] }), { timeoutMs: 45000, purpose: 'write' }),
    }),
    'post/form': () => transportScenario({ script: answering((p) => okResult(urlOf(p))), act: (t) => t.request(qc('/ad/api/y', { method: 'POST', body: { a: 1, b: 'x y' }, bodyType: 'form' })) }),
    'post/raw': () => transportScenario({ script: answering((p) => okResult(urlOf(p))), act: (t) => t.request(qc('/ad/api/y', { method: 'POST', body: '{"raw":true}', bodyType: 'raw' })) }),
    'post/multipart': () => transportScenario({ script: answering((p) => okResult(urlOf(p))), act: (t) => t.request(multipartRequest(), { timeoutMs: 120000, purpose: 'write' }) }),
    'request/unsigned': () => transportScenario({ script: answering((p) => ({ ...okResult(urlOf(p)), iframeXhrNative: true })), act: (t) => t.request(qc('/ad/api/x'), { unsigned: true }) }),
    'request/credentials-include': () => transportScenario({ script: answering((p) => okResult(urlOf(p))), act: (t) => t.request(qc('/ad/api/x'), { credentials: 'include' }) }),
    'request/credentials-same-origin': () => transportScenario({ script: answering((p) => okResult(urlOf(p))), act: (t) => t.request(qc('/ad/api/x'), { credentials: 'same-origin', timeoutMs: 1000 }) }),
    'result/network-error': () => transportScenario({ script: answering({ sent: true, networkError: true, status: 0 }), act: (t) => t.request(qc('/ad/api/x')) }),
    'result/timed-out': () => transportScenario({ script: answering({ sent: true, timedOut: true }), act: (t) => t.request(qc('/ad/api/x')) }),
    'result/aborted': () => transportScenario({ script: answering({ sent: true, aborted: true }), act: (t) => t.request(qc('/ad/api/x')) }),
    'result/not-sent': () => transportScenario({ script: answering({ sent: false, error: 'could not start' }), act: (t) => t.request(qc('/ad/api/x', { method: 'POST', body: { a: 1 } })) }),
    'result/null': () => transportScenario({ script: answering(null), act: (t) => t.request(qc('/ad/api/x', { method: 'POST', body: { a: 1 } })) }),
    'evaluate/throws': () => transportScenario({
        script: ({ method }) => { if (method === 'Runtime.evaluate') throw Object.assign(new Error('the connection dropped'), { code: 'CDP_CLOSED' }); return {}; },
        act: (t) => t.request(qc('/ad/api/x', { method: 'POST', body: { a: 1 } })),
    }),
    'events/signing-observed': () => transportScenario({
        script: answering((p) => okResult(urlOf(p)), {
            before: ({ params, conn }) => {
                const url = urlOf(params);
                conn.emit('Network.requestWillBeSent', { requestId: '7', request: { url: `${url}&a_bogus=zz`, method: 'GET', headers: { Accept: '*/*', 'X-Extra': '1' } } });
            },
        }),
        act: (t) => t.request(qc('/ad/api/x', { query: { k: 'v' } })),
    }),
    'events/loading-failed': () => transportScenario({
        script: answering({ sent: true, networkError: true, status: 0 }, {
            before: ({ params, conn }) => {
                conn.emit('Network.requestWillBeSent', { requestId: '9', request: { url: urlOf(params), method: 'POST', headers: {} } });
                conn.emit('Network.loadingFailed', { requestId: '9', errorText: 'net::ERR_FAILED', corsErrorStatus: { corsError: 'PreflightMissingAllowOriginHeader' } });
            },
        }),
        act: (t) => t.request(qc('/ad/api/x', { method: 'POST', body: { a: 1 } })),
    }),
    'events/not-sent-contradicted': () => transportScenario({
        script: answering({ sent: false, error: 'threw after dispatch' }, {
            before: ({ params, conn }) => conn.emit('Network.requestWillBeSent', { requestId: '3', request: { url: urlOf(params), method: 'POST', headers: {} } }),
        }),
        act: (t) => t.request(qc('/ad/api/x', { method: 'POST', body: { a: 1 } })),
    }),
    'refused/foreign-origin': () => transportScenario({ script: answering({}), act: (t) => t.request({ method: 'GET', url: 'https://example.com/x', headers: [], body: null }) }),
    'refused/closed-connection': () => transportScenario({ script: answering({}), closed: true, act: (t) => t.request(qc('/ad/api/x')) }),
    'site/extra-origin': () => transportScenario({
        site: SITES.haohuo, script: answering((p) => okResult(urlOf(p))), act: (t) => t.request({ method: 'GET', url: 'https://ec.snssdk.com/api/x?a=1', headers: [], body: null }),
    }),
    'evaluate/context': () => transportScenario({ script: ({ method }) => (method === 'Runtime.evaluate' ? { result: { value: { aavid: '1', gfversion: '2' } } } : {}), act: (t) => t.evaluate(SITES.qianchuan.contextProbe) }),
    'sequence/three': () => transportScenario({
        script: answering((p) => okResult(urlOf(p))),
        act: async (t) => [await t.request(qc('/ad/api/a')), await t.request(qc('/ad/api/b', { method: 'POST', body: { a: 1 } })), await t.request(multipartRequest())].map((r) => r.status),
    }),
};

// ---------------------------------------------------------------------------------------------------------------------------------
// 3. pageRequest itself, in a sandbox, against a stand-in XMLHttpRequest

/**
 * `logIdHeader` is the value of the answer's x-tt-logid header (null: the answer has none). `raw` returns what pageRequest resolved as it is; without it `logId` is taken out, so that the
 * result compares with the fixture of a8ed545 (the second intended difference, above).
 */
export async function pageRequestScenario(payload, { event = 'load', openThrows = false, headerThrows = false, sendThrows = false, unsigned = false, logIdHeader = null, raw = false } = {}) {
    const events = { opened: [], headers: [], sent: [], instances: 0, frames: 0, removed: 0 };
    const make = (tag) => class FakeXHR {
        constructor() { events.instances += 1; this.tag = tag; this.status = 0; this.responseText = ''; this.responseURL = ''; }
        open(method, url, asynchronous) { if (openThrows) throw new Error('open failed'); events.opened.push([tag, method, url, asynchronous]); }
        setRequestHeader(k, v) { if (headerThrows) throw new Error('header failed'); events.headers.push([k, v]); }
        send(body) {
            if (sendThrows) throw new Error('send failed');
            let shown = body;
            if (body !== null && body !== undefined && typeof body === 'object') shown = { kind: body.constructor.name, entries: body.entries ?? null, view: body instanceof Uint8Array ? Buffer.from(body).toString('base64') : null };
            events.sent.push(shown);
            queueMicrotask(() => {
                if (event === 'load') { this.status = 200; this.responseText = '{"code":0}'; this.responseURL = 'https://qianchuan.jinritemai.com/x'; this.onload(); }
                if (event === 'error') this.onerror();
                if (event === 'timeout') this.ontimeout();
                if (event === 'abort') this.onabort();
            });
        }
        // By name, as a browser answers: null for a header the answer does not have.
        getResponseHeader(name) {
            const k = String(name).toLowerCase();
            if (k === 'content-type') return 'application/json';
            return k === 'x-tt-logid' ? logIdHeader : null;
        }
        getAllResponseHeaders() { return `Content-Type: application/json\r\nX-Vc-Bdturing-Parameters: 1\r\n${logIdHeader === null ? '' : `X-Tt-Logid: ${logIdHeader}\r\n`}`; }
        set withCredentials(v) { events.withCredentials = v; }
        set timeout(v) { events.timeout = v; }
    };
    class FakeFormData { constructor() { this.entries = []; } append(name, value) { this.entries.push([name, value && value.constructor?.name === 'FakeFile' ? { file: value.name, type: value.type, bytes: Buffer.from(value.parts[0]).toString('base64') } : value]); } }
    class FakeFile { constructor(parts, name, options) { this.parts = parts; this.name = name; this.type = options?.type; } }
    const frame = { style: {}, contentWindow: { XMLHttpRequest: make('frame') }, remove() { events.removed += 1; } };
    const context = vm.createContext({
        XMLHttpRequest: make('page'), FormData: FakeFormData, File: FakeFile, atob: (s) => Buffer.from(s, 'base64').toString('latin1'), Uint8Array, Promise, setTimeout, Function, String, queueMicrotask,
        document: { createElement: () => { events.frames += 1; return frame; }, documentElement: { appendChild() {} } },
    });
    const run = vm.runInContext(`(${pageRequest.toString()})`, context);
    const result = await run({ ...payload, ...(unsigned ? { unsigned: true } : {}) });
    if (!raw) delete result.logId;
    return JSON.parse(JSON.stringify({ events, result }));
}

export const base = { method: 'POST', url: 'https://qianchuan.jinritemai.com/ad/api/x', headers: [['Content-Type', 'application/json'], ['X-A', '1']], body: '{"a":1}', timeoutMs: 1234, unsigned: false, withCredentials: false };
const png = Buffer.from(Array.from({ length: 200 }, (_, i) => (i * 7) % 256)).toString('base64');

export const PAGE_REQUEST_SCENARIOS = {
    'page/post-text': () => pageRequestScenario(base),
    'page/get-no-body': () => pageRequestScenario({ ...base, method: 'GET', body: null, headers: [] }),
    'page/credentials-include': () => pageRequestScenario({ ...base, withCredentials: true, body: null }),
    'page/multipart': () => pageRequestScenario({ ...base, headers: [['App', 'a'], ['Content-Type', 'application/x-www-form-urlencoded'], ['X-CSRFToken', 'c']], body: null, multipart: { parts: [{ name: 'fileName', value: 'a.png' }, { name: 'Filedata', file: { name: 'a.png', type: 'image/png', base64: png } }, { name: 'aavid', value: '1' }] } }),
    'page/multipart-broken': () => pageRequestScenario({ ...base, multipart: { parts: null } }),
    'page/unsigned': () => pageRequestScenario(base, { unsigned: true }),
    'page/error': () => pageRequestScenario(base, { event: 'error' }),
    'page/timeout': () => pageRequestScenario(base, { event: 'timeout' }),
    'page/abort': () => pageRequestScenario(base, { event: 'abort' }),
    'page/open-throws': () => pageRequestScenario(base, { openThrows: true }),
    'page/header-throws': () => pageRequestScenario(base, { headerThrows: true }),
    'page/send-throws': () => pageRequestScenario(base, { sendThrows: true }),
    'page/unsigned-open-throws': () => pageRequestScenario(base, { unsigned: true, openThrows: true }),
};

// ---------------------------------------------------------------------------------------------------------------------------------
// 4. commands through the real dispatch

/**
 * The one INTENDED difference from main a8ed545 in what a command prints: `materials --type` also takes audio now (2026-10-13), so its usage message names three types where it named two. It is
 * put back to the old words before the digest, so that the fixture (recorded from a8ed545) still compares everything else of that scenario; the test pins the new words on their own.
 * (On the tree of a8ed545 this does nothing: the new words are not there.)
 */
export const NEW_WORDS = '--type must be video, image or audio';
export const OLD_WORDS = '--type must be video or image';
export const asOnMain = (text) => text.split(NEW_WORDS).join(OLD_WORDS);

async function commandScenario(argv, { state = freshAssets(), env = {}, setup = null } = {}) {
    const root = tempRoot('dy-ptd-');
    const files = setup ? setup(root) : {};
    const handler = assetPlatform(state);
    const factory = assetFactory(handler);
    const out = [];
    const err = [];
    const waits = [];
    const code = await main(['qianchuan', ...argv.map((a) => (typeof a === 'function' ? a(files) : a))], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, sleep: async (ms) => { waits.push(ms); }, makeTransport: factory.make,
    });
    const clean = (text) => text.split(root).join('<dir>');
    return JSON.parse(JSON.stringify({
        code, stdout: sha(clean(out.join(''))), stderr: sha(clean(asOnMain(err.join('')))), stdoutLength: out.join('').length, waits,
        requests: factory.sent.map((s) => ({ method: s.method, url: s.url, headers: s.headers, body: s.body, multipart: s.multipart })), made: factory.made, closed: factory.closed,
    }));
}

const videoRow = (n) => ({
    materialId: String(1000000000000000300n + BigInt(n)), itemId: `v0d00fg1000000test${n}`, title: `测试视频${n}.mp4`, duration: 12.5, width: 1920, height: 1080, imageMode: 5, source: 45, auditStatus: 1,
    materialDeliveryStatus: 0, aigc: false, createTime: `2026-09-19T09:0${n}:00+08:00`,
});
const videoState = () => freshAssets({
    custom: ({ path, url }) => {
        if (path !== '/ad/api/creation/material/video-list') return undefined;
        const page = Number(url.searchParams.get('page'));
        const rows = [videoRow(3), videoRow(2), videoRow(1)];
        return { status_code: 0, message: 'success', data: { personalVideos: rows.slice((page - 1) * 50, page * 50), total: String(rows.length), hasMore: false, isHitWhiteList: false } };
    },
});

export const COMMAND_SCENARIOS = {
    'cmd/materials-image': () => commandScenario(['materials', '--type', 'image', '--aavid', AAVID]),
    'cmd/materials-image-page-size': () => commandScenario(['materials', '--type', 'image', '--page-size', '2', '--limit', '3']),
    'cmd/materials-video': () => commandScenario(['materials', '--type', 'video', '--aavid', AAVID], { state: videoState() }),
    'cmd/materials-default-type': () => commandScenario(['materials'], { state: videoState() }),
    'cmd/materials-bad-type': () => commandScenario(['materials', '--type', 'atlas']),
    'cmd/material-detail-image': () => commandScenario(['material-detail', '--type', 'image', '--id', '1000000000000000201']),
    'cmd/material-detail-bad-type': () => commandScenario(['material-detail', '--type', 'sound', '--id', '1']),
    'cmd/material-delete-preview-video': () => commandScenario(['material-delete', '--type', 'video', '--id', '1000000000000000301'], { state: videoState() }),
    'cmd/material-rename-preview-image': () => commandScenario(['material-rename', '--type', 'image', '--id', '1000000000000000201', '--to', '新名字']),
    'cmd/material-tags-set-bad-type': () => commandScenario(['material-tags-set', '--type', 'music', '--id', '1', '--add', 'x']),
    'cmd/upload-image-preview': () => commandScenario(['asset-upload-image', (f) => `--file=${f.png}`], { setup: (root) => ({ png: writeFile(root, 'a.png', pngBytes(800, 800, 100)) }) }),
    'cmd/upload-image-run': () => commandScenario(['asset-upload-image', (f) => `--file=${f.png}`, '--execute'], { setup: (root) => ({ png: writeFile(root, 'a.png', pngBytes(800, 800, 100)) }) }),
    'cmd/upload-image-run-lag': () => commandScenario(['asset-upload-image', (f) => `--file=${f.png}`, '--execute'], { state: freshAssets({ bind: 'lag' }), setup: (root) => ({ png: writeFile(root, 'a.png', pngBytes(800, 800, 100)) }) }),
};

export const SCENARIOS = { ...TRANSPORT_SCENARIOS, ...PAGE_REQUEST_SCENARIOS, ...COMMAND_SCENARIOS };

export async function recordAll() {
    const out = { sources: sources() };
    for (const [id, scenario] of Object.entries(SCENARIOS)) out[id] = await reproducibly(scenario);
    return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.stdout.write(`${JSON.stringify(await recordAll(), null, 1)}\n`);
}
