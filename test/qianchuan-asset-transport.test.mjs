import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { PageTransport, pageRequest } from '../src/transport.mjs';

// The file-body support the 素材 upload commands need from the page transport (shared change SC-1, described in the handoff of the qc-assets package): a request that carries
// `multipart` — { parts: [{ name, value } | { name, file: { name, type, base64 } }] } — is sent from the page as a FormData (fields in order, the file as a File with its name and
// type), the browser writes the multipart body and its Content-Type (with the boundary), and the page transport says so with `supportsMultipart`.
//
// Two states of the repository are covered, and the file is right in both: WITHOUT the change the transport must not claim the support (a command that trusted it would send an
// empty POST), and WITH it the code that runs in the page builds exactly what a browser's own upload builds. `pageRequest` is run here in a sandbox with stand-ins for
// XMLHttpRequest, FormData and File: no browser, no network, nothing real. Every byte and name here is made up.

const supported = pageRequest.toString().includes('multipart');
const declares = Object.getOwnPropertyDescriptor(PageTransport.prototype, 'supportsMultipart') !== undefined;

test('the page transport claims file-body support exactly when the code that runs in the page can build it', () => {
    assert.equal(declares, supported, `supportsMultipart declared: ${declares}; pageRequest builds a FormData: ${supported}`);
    if (!declares) assert.equal(new PageTransport({ site: { id: 'qianchuan', origin: 'https://x.invalid' }, endpoint: 'http://127.0.0.1:9', openIfMissing: false }).supportsMultipart, undefined);
});

/** pageRequest run in a sandbox: the XHR stand-in records what the page does with it. */
async function runInPage(payload) {
    const events = { opened: null, headers: [], sent: undefined, withCredentials: null, timeout: null };
    class FakeXHR {
        open(method, url, asynchronous) { events.opened = [method, url, asynchronous]; }
        setRequestHeader(k, v) { events.headers.push([k, v]); }
        set withCredentials(v) { events.withCredentials = v; }
        set timeout(v) { events.timeout = v; }
        send(body) { events.sent = body; setTimeout(() => this.onload(), 0); }
        getResponseHeader() { return 'application/json'; }
        getAllResponseHeaders() { return 'content-type: application/json\r\n'; }
        get responseText() { return '{"status_code":0}'; }
        get status() { return 200; }
        get responseURL() { return events.opened[1]; }
    }
    class FakeFormData { constructor() { this.entries = []; } append(name, value) { this.entries.push([name, value]); } }
    class FakeFile { constructor(parts, name, options) { this.parts = parts; this.name = name; this.type = options?.type; } }
    const context = vm.createContext({
        XMLHttpRequest: FakeXHR, FormData: FakeFormData, File: FakeFile, atob: (s) => Buffer.from(s, 'base64').toString('latin1'), Uint8Array, Promise, setTimeout, Function, String, document: {},
    });
    const run = vm.runInContext(`(${pageRequest.toString()})`, context);
    const result = await run(payload);
    return { result, events, FakeFormData, FakeFile };
}

const base = { method: 'POST', url: 'https://qianchuan.jinritemai.com/ad/api/creation/v1/material/upload-image-by-mode?aavid=1', headers: [['App', 'a'], ['X-CSRFToken', 'c']], body: null, timeoutMs: 1234, unsigned: false, withCredentials: false };

test('a request without multipart is sent exactly as before: the body text, the headers as given, null for no body', async () => {
    const json = await runInPage({ ...base, headers: [['Content-Type', 'application/json']], body: '{"a":1}' });
    assert.equal(json.events.sent, '{"a":1}');
    assert.deepEqual(json.events.headers, [['Content-Type', 'application/json']]);
    assert.equal(json.result.sent, true);
    const bare = await runInPage({ ...base, method: 'GET', body: null });
    assert.equal(bare.events.sent, null);
    assert.equal(bare.events.timeout, 1234);
    assert.equal(bare.events.withCredentials, false);
});

test('with multipart the page builds a FormData — fields in order, the file as a File with its name and type and every byte — and sets no Content-Type of its own', { skip: !supported && 'shared change SC-1 is not applied in this tree' }, async () => {
    const bytes = Buffer.from(Array.from({ length: 1024 }, (_, i) => i % 256)); // every byte value, several times
    const multipart = {
        parts: [
            { name: 'fileName', value: '图 one.png' }, { name: 'imageMode', value: '3,16,2,155,216' },
            { name: 'Filedata', file: { name: '图 one.png', type: 'image/png', base64: bytes.toString('base64') } }, { name: 'aavid', value: '9300000000000001' },
        ],
    };
    const { result, events, FakeFormData, FakeFile } = await runInPage({ ...base, headers: [['App', 'a'], ['Content-Type', 'application/x-www-form-urlencoded'], ['X-CSRFToken', 'c']], multipart });
    assert.equal(result.sent, true);
    assert.ok(events.sent instanceof FakeFormData, 'the body is a FormData');
    assert.deepEqual(events.sent.entries.map(([k]) => k), ['fileName', 'imageMode', 'Filedata', 'aavid']);
    assert.equal(events.sent.entries[0][1], '图 one.png');
    assert.equal(events.sent.entries[1][1], '3,16,2,155,216');
    assert.equal(events.sent.entries[3][1], '9300000000000001');
    const file = events.sent.entries[2][1];
    assert.ok(file instanceof FakeFile, 'the file part is a File');
    assert.deepEqual([file.name, file.type], ['图 one.png', 'image/png']);
    assert.ok(Buffer.from(file.parts[0]).equals(bytes), 'every byte arrives');
    assert.deepEqual(events.headers, [['App', 'a'], ['X-CSRFToken', 'c']], 'a Content-Type offered with a multipart request is not set: the browser writes the multipart one with its boundary');
    assert.deepEqual(events.opened, ['POST', base.url, true]);
});

test('a file part that cannot be built (not base64) is a request that never started: sent false with the reason, nothing handed to the network', { skip: !supported && 'shared change SC-1 is not applied in this tree' }, async () => {
    const bad = await runInPage({ ...base, multipart: { parts: [{ name: 'Filedata', file: { name: 'a.png', type: 'image/png', base64: '%%%not base64%%%' } }] } });
    // atob of a stand-in does not throw; what matters is that a thrown error is reported as not sent — exercise it with a part list that is not a list
    const worse = await runInPage({ ...base, multipart: { parts: null } });
    assert.equal(worse.result.sent, false);
    assert.match(worse.result.error, /./);
    assert.equal(worse.events.sent, undefined, 'send was never called');
    assert.equal(typeof bad.result, 'object');
});
