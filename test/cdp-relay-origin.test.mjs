import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { startRelay } from '../src/cdp-relay.mjs';
import { fakeBrowserSocket } from './fake-browser-socket.mjs';

// The relay hands out the operator's everyday Chrome with no dialog. A page of ANY web site can open a WebSocket to a loopback port (no same-origin rule
// stops it), and its handshake always carries an Origin header; a DNS name that was pointed at 127.0.0.1 reaches the port under its own Host. Neither may
// get a browser socket: no DevTools client sends an Origin, and a loopback client names a loopback Host. Raw handshakes here, so that the headers are
// exactly the ones the test writes. Everything is made up.
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

/** One HTTP request written by hand; resolves with the status line of the answer ('' when the socket closed without one). */
function statusLine(port, path, headers) {
    return new Promise((resolve, reject) => {
        const s = net.connect(port, '127.0.0.1');
        let buf = '';
        const done = () => { resolve(buf.split('\r\n')[0]); s.destroy(); };
        s.on('connect', () => s.write(`GET ${path} HTTP/1.1\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`));
        s.on('data', (d) => { buf += d.toString('latin1'); if (buf.includes('\r\n\r\n')) done(); });
        s.on('error', reject);
        s.on('close', done);
        setTimeout(done, 2000).unref();
    });
}
const upgrade = (port, extra = {}, host = `127.0.0.1:${port}`) => statusLine(port, '/devtools/browser', {
    Host: host, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13', ...extra,
});

async function within(fn) {
    const chrome = await fakeBrowserSocket({ tabs: [] });
    const relay = await startRelay({ upstream: chrome.endpoint, port: 0, retryMs: 100 });
    try {
        await relay.ready();
        return await fn(relay);
    } finally {
        await relay.close();
        await chrome.close();
    }
}

test('a DevTools client (no Origin, a loopback Host) gets its browser socket', async () => {
    await within(async (relay) => {
        assert.match(await upgrade(relay.port), /^HTTP\/1\.1 101 /);
        assert.match(await upgrade(relay.port, {}, `localhost:${relay.port}`), /^HTTP\/1\.1 101 /);
        assert.match(await upgrade(relay.port, {}, `[::1]:${relay.port}`), /^HTTP\/1\.1 101 /);
    });
});

test('a handshake that carries an Origin header — what every web page sends — is refused (403) and never becomes a client', async () => {
    await within(async (relay) => {
        for (const origin of ['https://evil.example', 'http://127.0.0.1:8080', 'http://localhost', 'null', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop']) {
            assert.match(await upgrade(relay.port, { Origin: origin }), /^HTTP\/1\.1 403 /, `Origin: ${origin}`);
        }
        await settle();
        assert.equal(relay.status().clients, 0);
    });
});

test('a handshake under a Host that is not a loopback one — a DNS name pointed at 127.0.0.1 — is refused (403)', async () => {
    await within(async (relay) => {
        for (const host of [`evil.example:${relay.port}`, 'evil.example', `127.0.0.1.evil.example:${relay.port}`, `localhost.evil.example:${relay.port}`]) {
            assert.match(await upgrade(relay.port, {}, host), /^HTTP\/1\.1 403 /, `Host: ${host}`);
        }
        await settle();
        assert.equal(relay.status().clients, 0);
    });
});

test('/relay/status answers a loopback Host only', async () => {
    await within(async (relay) => {
        assert.match(await statusLine(relay.port, '/relay/status', { Host: `127.0.0.1:${relay.port}`, Connection: 'close' }), /^HTTP\/1\.1 200 /);
        assert.match(await statusLine(relay.port, '/relay/status', { Host: `evil.example:${relay.port}`, Connection: 'close' }), /^HTTP\/1\.1 403 /);
    });
});
