import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageRequest } from '../src/transport.mjs';

// pageRequest() is the code that really sends a request inside the site tab (the default transport, and the only one a write uses).
// Every other test hands the transport a canned result; this one RUNS it, against a stand-in XMLHttpRequest, so that what the base builds
// "not sent" on — `sent: false` only when nothing was dispatched — is checked where it is produced.
function stub(script) {
    const log = { opened: [], headers: [], dispatched: [], instances: [] };
    globalThis.XMLHttpRequest = class {
        constructor() { this.status = 0; this.responseText = ''; this.responseURL = ''; log.instances.push(this); }
        open(method, url, async) { if (script.openThrows) throw new Error('open failed'); log.opened.push({ method, url, async }); }
        setRequestHeader(k, v) { if (script.headerThrows) throw new Error('header failed'); log.headers.push([k, v]); }
        getResponseHeader(name) { return /^content-type$/i.test(name) ? 'application/json' : null; }
        getAllResponseHeaders() { return 'Content-Type: application/json\r\nX-Vc-Bdturing-Parameters: 1\r\n'; }
        send(body) {
            if (script.sendThrows) throw new Error('send failed');
            log.dispatched.push(body);
            queueMicrotask(() => {
                if (script.event === 'load') { this.status = 200; this.responseText = '{"code":0}'; this.responseURL = 'https://x.test/w'; this.onload(); }
                if (script.event === 'error') this.onerror();
                if (script.event === 'timeout') this.ontimeout();
                if (script.event === 'abort') this.onabort();
            });
        }
    };
    return log;
}
const payload = (extra = {}) => ({ method: 'POST', url: 'https://x.test/w', headers: [['Content-Type', 'application/json'], ['X-A', '1']], body: '{"a":1}', timeoutMs: 1234, unsigned: false, withCredentials: false, ...extra });

test('pageRequest: a request that was never started says sent:false; one that was started never does', async () => {
    const saved = globalThis.XMLHttpRequest;
    try {
        for (const [why, script] of [['open() throws', { openThrows: true, event: 'load' }], ['a header is refused', { headerThrows: true, event: 'load' }], ['send() throws', { sendThrows: true, event: 'load' }]]) {
            const log = stub(script);
            const r = await pageRequest(payload());
            assert.equal(r.sent, false, why);
            assert.equal(log.dispatched.length, 0, `${why}: nothing was dispatched`);
            assert.equal(typeof r.error, 'string');
        }
        for (const [event, flag] of [['error', 'networkError'], ['timeout', 'timedOut'], ['abort', 'aborted']]) {
            const log = stub({ event });
            const r = await pageRequest(payload());
            assert.equal(r.sent, true, `${event}: it was dispatched, whatever came back`);
            assert.equal(r[flag], true);
            assert.equal(log.dispatched.length, 1);
        }
        const log = stub({ event: 'load' });
        const r = await pageRequest(payload());
        assert.deepEqual([r.sent, r.status, r.text, r.contentType], [true, 200, '{"code":0}', 'application/json']);
        assert.deepEqual(r.headerNames, ['content-type', 'x-vc-bdturing-parameters'], 'names only, lower case');
    } finally { globalThis.XMLHttpRequest = saved; }
});

test('pageRequest: an asynchronous request with the caller\'s headers, body and timeout; cookies only to the tab\'s own origin unless asked', async () => {
    const saved = globalThis.XMLHttpRequest;
    try {
        const log = stub({ event: 'load' });
        await pageRequest(payload());
        assert.deepEqual(log.opened, [{ method: 'POST', url: 'https://x.test/w', async: true }]);
        assert.deepEqual(log.headers, [['Content-Type', 'application/json'], ['X-A', '1']]);
        assert.deepEqual(log.dispatched, ['{"a":1}']);
        assert.equal(log.instances[0].timeout, 1234);
        assert.equal(log.instances[0].withCredentials, false);
        const again = stub({ event: 'load' });
        await pageRequest(payload({ withCredentials: true, body: null }));
        assert.equal(again.instances[0].withCredentials, true);
        assert.deepEqual(again.dispatched, [null], 'no body is sent as null');
    } finally { globalThis.XMLHttpRequest = saved; }
});
