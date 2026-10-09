// A fake Chrome debugging endpoint on loopback, for the tests that run the real bin/dy.mjs as a child process (not a test file).
// It answers /json/list and /json/version, accepts a DevTools websocket for the one page it lists, records every command it is sent,
// answers each with {} (Runtime.evaluate answers the page state the transport asks for), and lets the test emit events.
// Nothing here touches a real browser: DY_CDP_ENDPOINT of the child points at this server.
import crypto from 'node:crypto';
import http from 'node:http';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(text) {
    const body = Buffer.from(text);
    const head = body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
    return Buffer.concat([head, body]);
}

export async function startFakeChrome({ pageUrl = 'https://fxg.jinritemai.com/a/b', pages = [{ id: 'PAGE1', url: pageUrl }], respond = {}, ignore = () => false } = {}) {
    const commands = [];
    const handshakes = []; // the request headers of every WebSocket upgrade, and its `url` (which client made it: Node's built-in one offers an extension, the tool's own does not)
    const sockets = new Set();
    let waiters = [];
    const server = http.createServer((req, res) => {
        const base = `ws://127.0.0.1:${server.address().port}`;
        if (req.url === '/json/list') {
            res.writeHead(200, { 'content-type': 'application/json' });
            // (`attachedElsewhere`: another DevTools client holds the tab — Chrome then lists it without a webSocketDebuggerUrl)
            res.end(JSON.stringify(pages.map((p) => ({ id: p.id, type: 'page', url: p.url, title: 'fake', ...(p.attachedElsewhere ? {} : { webSocketDebuggerUrl: `${base}/devtools/page/${p.id}` }) }))));
        } else if (req.url === '/json/version') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ Browser: 'FakeChrome/1', webSocketDebuggerUrl: `${base}/devtools/browser/B1` }));
        } else { res.writeHead(404); res.end(); }
    });
    server.on('upgrade', (req, socket) => {
        handshakes.push({ ...req.headers, url: req.url });
        const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}${GUID}`).digest('base64');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        sockets.add(socket);
        const page = pages.find((p) => req.url.endsWith(`/${p.id}`)) ?? pages[0];
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => {});
        let buf = Buffer.alloc(0);
        socket.on('data', (d) => {
            buf = Buffer.concat([buf, d]);
            for (;;) {
                if (buf.length < 2) return;
                const opcode = buf[0] & 0x0f;
                let len = buf[1] & 0x7f;
                let off = 2;
                if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
                if (buf.length < off + 4 + len) return;
                const mask = buf.subarray(off, off + 4);
                const payload = Buffer.from(buf.subarray(off + 4, off + 4 + len));
                for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
                buf = buf.subarray(off + 4 + len);
                if (opcode === 8) { socket.end(); return; }
                if (opcode !== 1) continue;
                const msg = JSON.parse(payload.toString('utf8'));
                commands.push({ method: msg.method, params: msg.params ?? {}, sessionId: msg.sessionId });
                const wake = () => { const ready = waiters.filter((w) => w.test(commands)); waiters = waiters.filter((w) => !ready.includes(w)); for (const w of ready) w.resolve(); };
                if (ignore(msg, commands)) { wake(); continue; } // a command that is never answered
                let result = {};
                if (msg.method === 'Runtime.evaluate') result = { result: { value: { href: page.url, ready: 'complete', sdk: { bdms: false, glue: false, fetchPatched: false } } } };
                if (respond[msg.method]) result = respond[msg.method](msg.params ?? {}, msg) ?? result;
                socket.write(frame(JSON.stringify({ id: msg.id, result, ...(msg.sessionId ? { sessionId: msg.sessionId } : {}) })));
                wake();
            }
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
        endpoint: `http://127.0.0.1:${server.address().port}`,
        commands, handshakes,
        calls: (method) => commands.filter((c) => c.method === method),
        /** Send an event to every connected DevTools websocket. */
        emit(method, params, sessionId) { for (const s of sockets) s.write(frame(JSON.stringify({ method, params, ...(sessionId ? { sessionId } : {}) }))); },
        /** Resolves once `n` commands named `method` have arrived (rejects after `timeoutMs`). */
        waitFor(method, n = 1, timeoutMs = 10000) {
            return new Promise((resolve, reject) => {
                const test = (list) => list.filter((c) => c.method === method).length >= n;
                if (test(commands)) return resolve();
                const timer = setTimeout(() => reject(new Error(`timeout waiting for ${n} x ${method}; got ${commands.map((c) => c.method).join(',')}`)), timeoutMs);
                waiters.push({ test, resolve: () => { clearTimeout(timer); resolve(); } });
                return undefined;
            });
        },
        async close() { for (const s of sockets) s.destroy(); await new Promise((resolve) => server.close(resolve)); },
    };
}
