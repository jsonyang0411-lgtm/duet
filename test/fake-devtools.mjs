// A minimal stand-in for Chrome's debugging endpoint, for the tests that drive the REAL PageTransport / CdpConnection end to end:
// HTTP /json/list and /json/version, and a WebSocket server (handshake and frames written by hand) that answers the few CDP methods
// a page request uses. It listens on a loopback ephemeral port only (never the operator's 9222); no browser, no platform, nothing
// real is reached. Not a test file (no ".test." in the name): node --test test/*.test.mjs does not run it. Everything here is made up.

import crypto from 'node:crypto';
import http from 'node:http';

/**
 * @param {object} p
 * @param {string} p.home         the URL the fake tab is on (and the state probe reports)
 * @param {boolean} [p.withTab]   whether a site tab is open to begin with
 * @param {function} [p.request]  (expression) => the value Runtime.evaluate returns for a page request (the answer pageRequest builds)
 * @param {string[]} [p.frozen]   ids of tabs Chrome has "frozen": their Runtime.evaluate is never answered (the returned `frozenTabs` Set can be changed while the test runs)
 * @returns {Promise<{endpoint: string, stats: object, tabs: object[], frozenTabs: Set<string>, close: () => Promise<void>}>}
 */
export async function fakeDevtools({ home, withTab = true, request = null, frozen = [] }) {
    const stats = { listCalls: 0, versionCalls: 0, pageSockets: 0, browserSockets: 0, createTarget: 0, createParams: [], evaluates: 0, frozenEvaluates: 0, openSockets: 0, failList: 0 };
    const frozenTabs = new Set(frozen);
    const tabs = withTab ? [{ id: 'T1', type: 'page', url: home }] : [];
    const sockets = new Set();
    const server = http.createServer((req, res) => {
        const port = server.address().port;
        if (req.url === '/json/list') {
            stats.listCalls += 1;
            if (stats.failList > 0) {
                stats.failList -= 1;
                res.statusCode = 500;
                res.end('{}');
                return;
            }
            res.setHeader('content-type', 'application/json');
            // a tab another DevTools client is attached to has no webSocketDebuggerUrl (`noSocket: true` on the entry of `tabs` makes one like that)
            // (`socketUrl` on the entry sets that field to exactly that, an empty text for one)
            res.end(JSON.stringify(tabs.map(({ noSocket, socketUrl, ...t }) => (noSocket ? t : { ...t, webSocketDebuggerUrl: socketUrl ?? `ws://127.0.0.1:${port}/devtools/page/${t.id}` }))));
        } else if (req.url === '/json/version') {
            stats.versionCalls += 1;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ Browser: 'fake', webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/B` }));
        } else {
            res.statusCode = 404;
            res.end('{}');
        }
    });
    server.on('upgrade', (req, socket) => {
        sockets.add(socket);
        stats.openSockets += 1;
        const tabId = req.url.split('/').pop();
        if (req.url.startsWith('/devtools/browser')) stats.browserSockets += 1;
        else stats.pageSockets += 1;
        const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        let buf = Buffer.alloc(0);
        const send = (obj) => {
            const payload = Buffer.from(JSON.stringify(obj));
            const head = payload.length < 126 ? Buffer.from([0x81, payload.length]) : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255]);
            socket.write(Buffer.concat([head, payload]));
        };
        socket.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            for (;;) {
                if (buf.length < 2) return;
                const opcode = buf[0] & 0x0f;
                let len = buf[1] & 0x7f;
                let off = 2;
                if (len === 126) {
                    if (buf.length < 4) return;
                    len = buf.readUInt16BE(2);
                    off = 4;
                }
                const total = off + 4 + len;
                if (buf.length < total) return;
                const mask = buf.subarray(off, off + 4);
                const payload = Buffer.from(buf.subarray(off + 4, total));
                for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
                buf = buf.subarray(total);
                if (opcode === 0x8) { socket.end(); return; }
                if (opcode !== 0x1) continue;
                const msg = JSON.parse(payload.toString('utf8'));
                if (msg.method === 'Runtime.evaluate' && frozenTabs.has(tabId)) {
                    stats.frozenEvaluates += 1; // a frozen tab: the call is taken and never answered
                } else if (msg.method === 'Runtime.evaluate') {
                    stats.evaluates += 1;
                    const expression = String(msg.params.expression);
                    const value = expression.includes('readyState')
                        ? { href: home, ready: 'complete', sdk: { bdms: true, glue: true, fetchPatched: true } }
                        : (request ? request(expression) : { sent: true, status: 200, responseURL: `${new URL(home).origin}/x`, contentType: 'application/json', text: '{"code":0,"data":{}}', headerNames: [], iframeXhrNative: null });
                    send({ id: msg.id, result: { result: { value } } });
                } else if (msg.method === 'Target.createTarget') {
                    stats.createTarget += 1;
                    stats.createParams.push(msg.params); // what the tool asked for: a background tab, not a window
                    tabs.push({ id: `T${tabs.length + 1}`, type: 'page', url: home });
                    send({ id: msg.id, result: { targetId: `T${tabs.length}` } });
                } else {
                    send({ id: msg.id, result: {} });
                }
            }
        });
        socket.on('close', () => { sockets.delete(socket); stats.openSockets -= 1; });
        socket.on('error', () => {});
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
        endpoint: `http://127.0.0.1:${server.address().port}`,
        stats,
        tabs,
        frozenTabs,
        async close() {
            for (const socket of sockets) socket.destroy();
            server.closeAllConnections?.();
            await new Promise((resolve) => server.close(resolve));
        },
    };
}
