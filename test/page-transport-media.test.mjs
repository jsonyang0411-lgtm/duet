import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { HttpTransport } from '../src/http-transport.mjs';
import { PageTransport, mediaRequest, pageRequest } from '../src/transport.mjs';
import { SITES } from '../src/sites.mjs';
import { buildRequest } from '../src/request.mjs';
import { markWriteTransport } from '../src/write-transports.mjs';
import { writeMayHaveLeft } from '../src/write-plan.mjs';
import { MEDIA_MAX_BODY_BYTES } from '../src/media-hosts.mjs';

// The second way the page transport sends (decision D1/D5 of the media-upload build): a MEDIA request — to the VOD API hosts or the one store host the apply answer named, cookie-less, with
// a raw-bytes, text or empty-form body — made from inside the 千川 tab by the native XMLHttpRequest of a fresh iframe (so the page's security SDK cannot rewrite the URL a signature covers),
// one request per `Runtime.evaluate`, no network capture. `request()` and `pageRequest` are untouched (test/page-transport-differential.test.mjs holds that); this file holds the new part: what it
// refuses BEFORE anything is handed to the page, what it sends, how it counts and records, how it fails, and what the page function does. The page is a stand-in; nothing real is reached.

const HOST = 'tos-hl-x.snssdk.com';
const PREFIX = `(${mediaRequest.toString()})(`;

function transport({ execute = true, closed = false, scripted = null } = {}) {
    const calls = [];
    const ledger = [];
    const t = new PageTransport({ site: SITES.qianchuan, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (line) => ledger.push(line), note() {} });
    t.conn = {
        closed,
        on: () => () => {},
        close() {},
        async send(method, params) {
            calls.push({ method, params });
            if (scripted) return scripted({ method, params });
            return { result: { value: { sent: true, status: 200, responseURL: JSON.parse(params.expression.slice(PREFIX.length, -1)).url, contentType: 'application/json', text: '{"code":2000}', headerNames: ['content-type'] } } };
        },
    };
    if (execute !== null) markWriteTransport(t, { execute, independent: true });
    return { t, calls, ledger };
}

const apply = () => ({ method: 'GET', url: 'https://vod.bytedanceapi.com/?Action=ApplyUploadInner&Version=2020-11-19', headers: [['X-Amz-Date', '20261013T071530Z'], ['Authorization', 'AWS4-HMAC-SHA256 x']], body: { kind: 'none' } });
const part = (bytes = Buffer.from('hello')) => ({ method: 'POST', url: `https://${HOST}/upload/v1/tos-x/abc?uploadid=u1&part_number=1&phase=transfer`, headers: [['Authorization', 'AUTH'], ['Content-Type', 'application/octet-stream']], body: { kind: 'bytes', bytes } });
const payloadOf = (call) => JSON.parse(call.params.expression.slice(PREFIX.length, -1));

test('the transport says it can send raw bytes (supportsBinary), keeps saying it can send a file form (supportsMultipart), and the HTTP transport can do neither: a command checks the getter and blocks', () => {
    const { t } = transport();
    assert.equal(t.supportsBinary, true);
    assert.equal(t.supportsMultipart, true);
    assert.equal(Object.getOwnPropertyDescriptor(PageTransport.prototype, 'supportsBinary')?.get?.call(t), true);
    assert.equal(HttpTransport.prototype.supportsBinary, undefined);
    assert.equal(HttpTransport.prototype.requestMedia, undefined, 'a write never goes over HTTP');
    assert.equal(typeof PageTransport.prototype.requestMedia, 'function');
});

test('what is refused BEFORE anything is handed to the page: any other origin, a URL that is not https, an upload host nobody named, a header the browser or the 千川 page owns, a body above the limit, a GET with a body — and nothing is connected to, counted or recorded', async () => {
    const refusals = [
        ['the 千川 site\'s own origin', { ...apply(), url: 'https://qianchuan.jinritemai.com/ad/api/x' }, null],
        ['another site', { ...apply(), url: 'https://example.com/' }, null],
        ['a look-alike of a VOD host', { ...apply(), url: 'https://vod.bytedanceapi.com.evil.example/' }, null],
        ['http', { ...apply(), url: 'http://vod.bytedanceapi.com/' }, null],
        ['a store host nobody named', part(), null],
        ['a store host that was named but is not allowed', { ...part(), url: 'https://tos.evil.example.org/upload/v1/x?uploadid=u&part_number=1&phase=transfer' }, 'tos.evil.example.org'],
        ['a store host other than the one named', part(), 'tos-lf-x.snssdk.com'],
        ['user info in the URL', { ...apply(), url: 'https://user:pw@vod.bytedanceapi.com/' }, null],
        ['a port', { ...apply(), url: 'https://vod.bytedanceapi.com:8443/' }, null],
        ['a cookie header', { ...apply(), headers: [['Cookie', 'a=b']] }, null],
        ['the 千川 CSRF header', { ...apply(), headers: [['X-CSRFToken', 'c']] }, null],
        ['a qc- header', { ...apply(), headers: [['qc-auth', 'a']] }, null],
        ['a body above 20 MiB', part(new Uint8Array(MEDIA_MAX_BODY_BYTES + 1)), HOST],
        ['a GET with a body', { ...apply(), body: { kind: 'text', text: 'x' } }, null],
        ['a PUT', { ...apply(), method: 'PUT' }, null],
        ['a JSON body kind', { ...apply(), method: 'POST', body: { kind: 'json', json: {} } }, null],
        ['no body object', { ...apply(), body: undefined }, null],
    ];
    for (const [label, request, uploadHost] of refusals) {
        const { t, calls, ledger } = transport();
        await assert.rejects(t.requestMedia(request, uploadHost === null ? undefined : { uploadHost }), (err) => err.code === 'USAGE' && err.exitCode === 2 && /nothing was sent/.test(err.message), label);
        assert.deepEqual([calls.length, t.requests, ledger.length], [0, 0, 0], `${label}: nothing was handed to the page, counted or recorded`);
    }
});

test('a media request is sent only through a write transport made for a run started with --execute: a read command\'s transport, a transport nobody branded and one made for a preview all refuse, with nothing sent', async () => {
    for (const [label, options] of [['not a write transport', { execute: null }], ['made for a preview', { execute: false }]]) {
        const { t, calls } = transport(options);
        await assert.rejects(t.requestMedia(apply()), (err) => err.code === 'USAGE' && /write transport/.test(err.message) && /--execute/.test(err.message), label);
        assert.equal(calls.length, 0, label);
        assert.equal(t.requests, 0, label);
    }
});

test('a good request is ONE Runtime.evaluate of the page function with the payload — no Network capture, no cookies, no unsigned flag to switch off — counted once and recorded in the ledger with its label', async () => {
    const { t, calls, ledger } = transport();
    const result = await t.requestMedia(apply(), { timeoutMs: 30000, purpose: 'media-apply' });
    assert.deepEqual(calls.map((c) => c.method), ['Runtime.evaluate'], 'no Network.enable: nothing is captured for these hosts');
    assert.equal(calls[0].params.awaitPromise, true);
    assert.equal(calls[0].params.returnByValue, true);
    assert.ok(calls[0].params.expression.startsWith(PREFIX));
    assert.deepEqual(payloadOf(calls[0]), {
        method: 'GET', url: 'https://vod.bytedanceapi.com/?Action=ApplyUploadInner&Version=2020-11-19', headers: [['X-Amz-Date', '20261013T071530Z'], ['Authorization', 'AWS4-HMAC-SHA256 x']], timeoutMs: 30000,
        text: null, base64: null, emptyForm: false,
    });
    assert.deepEqual([result.sent, result.status, result.text], [true, 200, '{"code":2000}']);
    assert.equal(t.requests, 1);
    assert.deepEqual(ledger, [{ transport: 'page', site: 'qianchuan', method: 'GET', url: apply().url, status: 200, answered: true, purpose: 'media-apply' }]);
    assert.ok(!('withCredentials' in payloadOf(calls[0])) && !('unsigned' in payloadOf(calls[0])) && !('credentials' in payloadOf(calls[0])), 'no way to ask for cookies');
});

test('the three body kinds reach the page as base64 bytes, text, or an empty form, byte for byte; the wait for the page is the request\'s timeout plus the page transport\'s five seconds', async () => {
    const bytes = crypto.randomBytes(100000);
    const { t, calls } = transport();
    await t.requestMedia(part(bytes), { uploadHost: HOST, timeoutMs: 1800000 });
    await t.requestMedia({ ...part(), body: { kind: 'text', text: '1:cbf43926,2:352441c2' }, url: `https://${HOST}/upload/v1/tos-x/abc?uploadmode=part&phase=finish&uploadid=u1` }, { uploadHost: HOST });
    await t.requestMedia({ ...part(), body: { kind: 'empty-form' }, url: `https://${HOST}/upload/v1/tos-x/abc?uploadmode=part&phase=init` }, { uploadHost: HOST });
    const [a, b, c] = calls.map(payloadOf);
    assert.ok(Buffer.from(a.base64, 'base64').equals(bytes), 'every byte arrives');
    assert.deepEqual([a.text, a.emptyForm], [null, false]);
    assert.deepEqual([b.text, b.base64, b.emptyForm], ['1:cbf43926,2:352441c2', null, false]);
    assert.deepEqual([c.text, c.base64, c.emptyForm], [null, null, true]);
    assert.equal(a.timeoutMs, 1800000);
    assert.equal(b.timeoutMs, 30000, 'the default');
});

test('a body that is a VIEW on a bigger buffer (a part cut from a pooled or shared buffer) arrives as the view\'s own bytes, not as the buffer behind it', async () => {
    const backing = crypto.randomBytes(5000);
    const view = backing.subarray(1234, 1234 + 100);
    assert.notEqual(view.byteOffset, 0);
    assert.ok(view.buffer.byteLength > view.length);
    const small = Buffer.allocUnsafe(40); // from Node's pool when small: a view on the shared 8 KiB buffer
    crypto.randomFillSync(small);
    const { t, calls } = transport();
    await t.requestMedia(part(view), { uploadHost: HOST });
    await t.requestMedia(part(small), { uploadHost: HOST });
    const [a, b] = calls.map(payloadOf);
    assert.ok(Buffer.from(a.base64, 'base64').equals(view), 'exactly the view');
    assert.ok(Buffer.from(b.base64, 'base64').equals(small), 'exactly the small buffer');
});

test('the largest body, 20 MiB, is one evaluate expression of about 28 MB — far under the 128 MiB a DevTools message may be for the built-in client', async () => {
    const bytes = Buffer.alloc(MEDIA_MAX_BODY_BYTES, 7);
    const { t, calls } = transport();
    await t.requestMedia(part(bytes), { uploadHost: HOST });
    const size = calls[0].params.expression.length;
    assert.ok(size > Math.ceil((MEDIA_MAX_BODY_BYTES * 4) / 3), `${size}`);
    assert.ok(size < Math.ceil((MEDIA_MAX_BODY_BYTES * 4) / 3) + 12000, `${size}: base64 plus the page function and a small envelope`);
    assert.ok(size < 128 * 1024 * 1024 / 4);
});

test('how it fails: a result that says sent:false is not counted; a lost answer is; a connection that fails after the hand-over is outcomeUnknown and counted; no result at all is PAGE_NO_RESULT; a closed connection is CDP_CLOSED with nothing sent', async () => {
    const answer = (value) => ({ scripted: () => ({ result: { value } }) });
    const notSent = transport(answer({ sent: false, error: 'could not start' }));
    assert.equal((await notSent.t.requestMedia(apply())).sent, false);
    assert.deepEqual([notSent.t.requests, notSent.ledger.length], [0, 0]);
    for (const [flag, value] of [['networkError', { sent: true, networkError: true, status: 0 }], ['timedOut', { sent: true, timedOut: true }], ['aborted', { sent: true, aborted: true }]]) {
        const lost = transport(answer(value));
        const r = await lost.t.requestMedia(apply());
        assert.equal(r[flag], true);
        assert.deepEqual([lost.t.requests, lost.ledger.length, lost.ledger[0].answered], [1, 1, false], flag);
    }
    const thrown = transport({ scripted: () => { throw Object.assign(new Error('the connection dropped'), { code: 'CDP_CLOSED' }); } });
    await assert.rejects(thrown.t.requestMedia(apply()), (err) => err.outcomeUnknown === true && err.code === 'CDP_CLOSED');
    assert.deepEqual([thrown.t.requests, thrown.ledger.length], [1, 1], 'the request was handed over: it counts');
    const nothing = transport(answer(null));
    await assert.rejects(nothing.t.requestMedia(apply()), (err) => err.code === 'PAGE_NO_RESULT' && err.outcomeUnknown === true);
    assert.equal(nothing.t.requests, 1);
    const closed = transport({ closed: true });
    await assert.rejects(closed.t.requestMedia(apply()), (err) => err.code === 'CDP_CLOSED' && /nothing was sent/.test(err.message));
    assert.deepEqual([closed.calls.length, closed.t.requests], [0, 0]);
});

test('the timeout is a whole number of milliseconds a timer can hold; anything else is refused before the page is asked', async () => {
    for (const bad of [0, -1, 1.5, NaN, '30000', 2 ** 31]) {
        const { t, calls } = transport();
        await assert.rejects(t.requestMedia(apply(), { timeoutMs: bad }), (err) => err.code === 'USAGE', String(bad));
        assert.equal(calls.length, 0);
    }
});

test('request() is NOT widened: a VOD origin or an upload host is still refused by the ordinary request(), as any origin the site\'s page does not call', async () => {
    const { t, calls } = transport({ scripted: () => ({ result: { value: { sent: true, status: 200, responseURL: 'https://qianchuan.jinritemai.com/ad/api/x', contentType: 'application/json', text: '{}', headerNames: [] } } }) });
    for (const url of ['https://vod.bytedanceapi.com/?a=1', `https://${HOST}/upload/v1/x`]) {
        await assert.rejects(t.request({ method: 'GET', url, headers: [], body: null }), (err) => err.code === 'USAGE' && /is not an origin the qianchuan page calls/.test(err.message), url);
    }
    assert.equal(calls.length, 0, 'nothing reached the page');
    await t.request(buildRequest({ site: SITES.qianchuan, path: '/ad/api/x', method: 'POST', body: { a: 1 } }));
    assert.equal(calls.filter((c) => c.method === 'Runtime.evaluate' && c.params.expression.startsWith(PREFIX)).length, 0, 'no media expression came out of request()');
});

// ---- the page function ----------------------------------------------------------------------------------------------------------

async function inPage(payload, { event = 'load', openThrows = false, headerThrows = false, sendThrows = false, frameThrows = false, responseText = '{"code":2000}', nativeLooking = false } = {}) {
    const seen = { xhr: [], opened: [], headers: [], sent: [], withCredentials: null, timeout: null, frames: 0, removed: 0, mainXhrUsed: 0 };
    const make = (tag) => class FakeXHR {
        constructor() { seen.xhr.push(tag); if (tag === 'page') seen.mainXhrUsed += 1; this.status = 0; this.responseText = ''; this.responseURL = ''; }
        open(method, url, asynchronous) { if (openThrows) throw new Error('open failed'); seen.opened.push([method, url, asynchronous]); }
        setRequestHeader(k, v) { if (headerThrows) throw new Error('header failed'); seen.headers.push([k, v]); }
        set withCredentials(v) { seen.withCredentials = v; }
        set timeout(v) { seen.timeout = v; }
        send(body) {
            if (sendThrows) throw new Error('send failed');
            seen.sent.push(body === null ? null : typeof body === 'string' ? body : body instanceof Uint8Array ? { bytes: Buffer.from(body).toString('base64') } : { form: body.constructor.name, entries: body.entries });
            queueMicrotask(() => {
                if (event === 'load') { this.status = 200; this.responseText = responseText; this.responseURL = payload.url; this.onload(); }
                if (event === 'error') this.onerror();
                if (event === 'timeout') this.ontimeout();
                if (event === 'abort') this.onabort();
            });
        }
        getResponseHeader() { return 'application/json'; }
        getAllResponseHeaders() { return 'Content-Type: application/json\r\nX-Tt-Logid: 1\r\n'; }
    };
    class FakeFormData { constructor() { this.entries = []; } append(n, v) { this.entries.push([n, v]); } }
    const FrameXHR = make('frame');
    // a callable Proxy prints as `function () { [native code] }` for Function.prototype.toString, and passes `this` through: the closest a stand-in gets to a built-in
    if (nativeLooking) for (const name of ['open', 'send']) FrameXHR.prototype[name] = new Proxy(FrameXHR.prototype[name], {});
    const frame = { style: {}, contentWindow: { XMLHttpRequest: FrameXHR }, remove() { seen.removed += 1; } };
    const context = vm.createContext({
        XMLHttpRequest: make('page'), FormData: FakeFormData, atob: (s) => Buffer.from(s, 'base64').toString('latin1'), Uint8Array, Promise, setTimeout, Function, String, queueMicrotask,
        document: { createElement: () => { if (frameThrows) throw new Error('no frame'); seen.frames += 1; return frame; }, documentElement: { appendChild() {} } },
    });
    const run = vm.runInContext(`(${mediaRequest.toString()})`, context);
    const result = await run(payload);
    return { result, seen };
}
const body = { method: 'POST', url: `https://${HOST}/upload/v1/x?phase=transfer`, headers: [['Authorization', 'A'], ['Content-CRC32', 'cbf43926'], ['Content-Type', 'application/octet-stream']], timeoutMs: 1800000, text: null, base64: null, emptyForm: false };

test('mediaRequest: always the native XMLHttpRequest of a fresh iframe, never the page\'s own; no credentials; the headers in the order given and none added; the timeout; asynchronous', async () => {
    const { result, seen } = await inPage({ ...body, base64: Buffer.from('123456789').toString('base64') });
    assert.deepEqual(seen.xhr, ['frame'], 'the page\'s own (rewritten) XMLHttpRequest is not used');
    assert.equal(seen.mainXhrUsed, 0);
    assert.deepEqual([seen.frames, seen.removed], [1, 1], 'the iframe is made and removed');
    assert.deepEqual(seen.opened, [['POST', body.url, true]]);
    assert.deepEqual(seen.headers, body.headers);
    assert.equal(seen.withCredentials, false);
    assert.equal(seen.timeout, 1800000);
    assert.deepEqual(seen.sent, [{ bytes: Buffer.from('123456789').toString('base64') }], 'the bytes, as a Uint8Array');
    assert.deepEqual([result.sent, result.status, result.text, result.responseURL, result.contentType], [true, 200, '{"code":2000}', body.url, 'application/json']);
    assert.deepEqual([...result.headerNames], ['content-type', 'x-tt-logid'], 'names only, lower case');
    assert.equal(result.iframeXhrNative, false, 'the stand-in\'s open and send are not native code, and the answer says so');
    const native = await inPage({ ...body, base64: Buffer.from('123456789').toString('base64') }, { nativeLooking: true });
    assert.equal(native.result.iframeXhrNative, true, 'native code in the frame\'s XHR is reported as such: the evidence that the page\'s security SDK has not rewritten it');
});

test('mediaRequest: a text body is the string, an empty form is a FormData with no field, no body is null, a GET sends none', async () => {
    assert.deepEqual((await inPage({ ...body, text: '1:cbf43926' })).seen.sent, ['1:cbf43926']);
    assert.deepEqual((await inPage({ ...body, emptyForm: true })).seen.sent, [{ form: 'FakeFormData', entries: [] }]);
    assert.deepEqual((await inPage({ ...body, method: 'GET' })).seen.sent, [null]);
});

test('mediaRequest: what ends it — an error, a time-out and an abort are "sent" (it was dispatched); a request that was never started says sent:false and dispatched nothing', async () => {
    for (const [event, flag] of [['error', 'networkError'], ['timeout', 'timedOut'], ['abort', 'aborted']]) {
        const { result, seen } = await inPage(body, { event });
        assert.deepEqual([result.sent, result[flag], seen.sent.length], [true, true, 1], event);
    }
    for (const [why, options] of [['open() throws', { openThrows: true }], ['a header is refused', { headerThrows: true }], ['send() throws', { sendThrows: true }], ['no iframe', { frameThrows: true }]]) {
        const { result, seen } = await inPage(body, options);
        assert.equal(result.sent, false, why);
        assert.equal(typeof result.error, 'string');
        assert.equal(seen.sent.length, 0, `${why}: nothing was dispatched`);
    }
    for (const [label, payload] of [['base64 that is not text', { ...body, base64: 12 }], ['text and bytes together', { ...body, text: 'x', base64: 'AAAA' }], ['text that is not text', { ...body, text: 5 }], ['bytes and a form', { ...body, base64: 'AAAA', emptyForm: true }]]) {
        const bad = await inPage(payload);
        assert.equal(bad.result.sent, false, `${label}: a body that cannot be built is a request that never started`);
        assert.equal(bad.seen.opened.length, 0, `${label}: and open() was not even called`);
    }
});

test('mediaRequest: a long answer is cut at 256 KiB and says so; a short one is whole', async () => {
    const long = await inPage(body, { responseText: 'x'.repeat(300000) });
    assert.equal(long.result.text.length, 262144);
    assert.equal(long.result.truncated, true);
    const short = await inPage(body);
    assert.equal(short.result.truncated, false);
});

test('mediaRequest touches nothing the page owns: no cookie, no storage, no fetch, no navigation, no other window; it is self-contained source text', () => {
    const source = mediaRequest.toString();
    assert.doesNotMatch(source, /cookie|localStorage|sessionStorage|indexedDB|fetch\s*\(|navigator|location|\beval\s*\(|import\s*\(|WebSocket|sendBeacon|window\.open|postMessage|withCredentials\s*=\s*(true|1|!0)/i);
    assert.match(source, /withCredentials\s*=\s*false/);
    assert.notEqual(source, pageRequest.toString());
    // self-contained: it runs in a context that has nothing but what the page has
    assert.doesNotThrow(() => vm.runInNewContext(`(${source})`, {}));
});

// ---- REVIEW FINDING S-03 (low): a POST handed to the page may have left ----------------------------------------------------------------------------------------------------------------------
// requestMedia counted the request but never marked the transport as one a write may have left through, so a crash of the command after the VOD POSTs ended with "this run had sent N requests"
// and without the standing line "a write request of this run may have reached the platform … read the object back before acting or running it again".

test('every POST handed to the page marks the transport as one a write may have left through — also when the answer never came back; a GET (the apply) and a request refused before the hand-over do not', async () => {
    const fresh = () => transport();
    const post = fresh();
    assert.equal(writeMayHaveLeft(post.t), false, 'nothing sent yet');
    await post.t.requestMedia(part(), { uploadHost: HOST });
    assert.equal(writeMayHaveLeft(post.t), true, 'a data POST');
    const get = fresh();
    await get.t.requestMedia(apply());
    assert.equal(writeMayHaveLeft(get.t), false, 'the apply is a GET: the mark is for the POSTs');
    const refused = fresh();
    await assert.rejects(refused.t.requestMedia({ ...part(), url: 'https://example.org/x' }), (err) => err.code === 'USAGE');
    assert.equal(writeMayHaveLeft(refused.t), false, 'refused before anything was handed to the page');
    const lost = transport({ scripted: () => { throw new Error('the connection to the page broke'); } });
    await assert.rejects(lost.t.requestMedia(part(), { uploadHost: HOST }), (err) => err.outcomeUnknown === true);
    assert.equal(writeMayHaveLeft(lost.t), true, 'a POST that was handed over and whose answer was lost may have left');
    const closed = transport({ closed: true });
    await assert.rejects(closed.t.requestMedia(part(), { uploadHost: HOST }), (err) => err.code === 'CDP_CLOSED');
    assert.equal(writeMayHaveLeft(closed.t), false, 'a closed connection: nothing was handed over');
});

// ---- REVIEW FINDING S-09: what is validated is what is sent ------------------------------------------------------------------------------------------------------------------------------------

test('the URL handed to the page is the normalised href of the URL that was validated, not the caller\'s string', async () => {
    const { t, calls, ledger } = transport();
    await t.requestMedia({ ...apply(), url: 'https://VOD.BYTEDANCEAPI.COM/?Action=ApplyUploadInner&Version=2020-11-19' });
    await t.requestMedia({ ...part(), url: `https://${HOST.toUpperCase()}/upload/v1/tos-x/abc?uploadid=u1&part_number=1&phase=transfer` }, { uploadHost: HOST.toUpperCase() });
    assert.equal(payloadOf(calls[0]).url, 'https://vod.bytedanceapi.com/?Action=ApplyUploadInner&Version=2020-11-19');
    assert.equal(payloadOf(calls[1]).url, `https://${HOST}/upload/v1/tos-x/abc?uploadid=u1&part_number=1&phase=transfer`);
    assert.deepEqual(ledger.map((l) => l.url), [payloadOf(calls[0]).url, payloadOf(calls[1]).url], 'and the ledger says the same');
});
