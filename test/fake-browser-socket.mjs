// A stand-in for a Chrome whose remote debugging was switched on at chrome://inspect/#remote-debugging (browser-socket mode, src/cdp.mjs): every HTTP
// request answers 404 (no /json/*), a WebSocket upgrade is accepted only under /devtools/browser and refused for /devtools/page/<id> — as measured on
// Chrome 154 (2026-10-10) — and over the browser socket it answers the few Target / Browser methods the tool uses, and Runtime.evaluate on a flatten
// session. Loopback, ephemeral port; nothing real is reached. Not a test file (no ".test." in the name). Everything here is made up.

import crypto from 'node:crypto';
import http from 'node:http';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(obj) {
    const body = Buffer.from(JSON.stringify(obj));
    let head;
    if (body.length < 126) head = Buffer.from([0x81, body.length]);
    else if (body.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(body.length, 2); }
    else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(body.length), 2); }
    return Buffer.concat([head, body]);
}

/**
 * @param {object} p
 * @param {{targetId: string, url: string, type?: string}[]} [p.tabs]   the targets the browser lists (type "page" unless said)
 * @param {function} [p.hold]      (msg) => true: that command is taken and never answered
 * @param {function} [p.request]   (expression, tab) => the value Runtime.evaluate returns for an expression that is not the state probe
 */
export async function fakeBrowserSocket({ tabs = [], hold = () => false, request = null } = {}) {
    const stats = { upgrades: 0, refused: 0, http: 0 };
    const commands = []; // { method, params, sessionId }
    const sessions = new Map(); // sessionId → targetId
    const sockets = new Set();
    let nextSession = 1;
    let nextTarget = tabs.length + 1;
    const server = http.createServer((req, res) => { stats.http += 1; res.statusCode = 404; res.end(); });
    server.on('upgrade', (req, socket) => {
        if (!req.url.startsWith('/devtools/browser') || api.refuse) { // (`refuse`: the operator denied the connection, or Chrome is not taking any)
            stats.refused += 1;
            socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
            return;
        }
        stats.upgrades += 1;
        sockets.add(socket);
        const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}${GUID}`).digest('base64');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        const send = (obj) => { if (!socket.destroyed) socket.write(frame(obj)); };
        const detached = (sessionId, targetId) => {
            sessions.delete(sessionId);
            for (const s of sockets) if (!s.destroyed) s.write(frame({ method: 'Target.detachedFromTarget', params: { sessionId, targetId } }));
        };
        const answer = (msg) => {
            const { id, method, params = {}, sessionId } = msg;
            const reply = (result) => send({ id, result, ...(sessionId ? { sessionId } : {}) });
            const fail = (message) => send({ id, error: { code: -32602, message }, ...(sessionId ? { sessionId } : {}) });
            if (sessionId !== undefined) {
                const targetId = sessions.get(sessionId);
                const tab = tabs.find((t) => t.targetId === targetId);
                if (!tab) return fail(`Session with given id not found.`);
                if (method !== 'Runtime.evaluate') return reply({});
                const expression = String(params.expression);
                const value = expression.includes('readyState')
                    ? { href: tab.url, ready: 'complete', sdk: { bdms: true, glue: true, fetchPatched: true } }
                    : (request ? request(expression, tab) : `evaluated in ${targetId}`);
                return reply({ result: { value } });
            }
            switch (method) {
                case 'Browser.getVersion': return reply({ product: 'FakeChrome/154', protocolVersion: '1.3' });
                case 'Target.getTargets': return reply({ targetInfos: tabs.map((t) => ({ targetId: t.targetId, type: t.type ?? 'page', url: t.url, title: 'fake', attached: false })) });
                case 'Target.attachToTarget': {
                    if (!tabs.some((t) => t.targetId === params.targetId)) return fail('No target with given id found');
                    const sid = `S${nextSession++}`;
                    sessions.set(sid, params.targetId);
                    return reply({ sessionId: sid });
                }
                case 'Target.detachFromTarget': {
                    const targetId = sessions.get(params.sessionId);
                    if (targetId === undefined) return fail('No session with given id');
                    reply({});
                    return detached(params.sessionId, targetId);
                }
                case 'Target.createTarget': {
                    const targetId = `N${nextTarget++}`;
                    tabs.push({ targetId, url: params.url });
                    return reply({ targetId });
                }
                case 'Target.closeTarget': {
                    const at = tabs.findIndex((t) => t.targetId === params.targetId);
                    if (at < 0) return fail('No target with given id found');
                    tabs.splice(at, 1);
                    reply({ success: true });
                    for (const [sid, targetId] of [...sessions]) if (targetId === params.targetId) detached(sid, targetId);
                    return undefined;
                }
                default: return reply({});
            }
        };
        let buf = Buffer.alloc(0);
        socket.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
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
                if (opcode === 0x8) { socket.end(); return; }
                if (opcode !== 0x1) continue;
                const msg = JSON.parse(payload.toString('utf8'));
                commands.push({ method: msg.method, params: msg.params ?? {}, sessionId: msg.sessionId });
                if (!hold(msg)) answer(msg);
            }
        });
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => {});
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const api = {
        endpoint: `ws://127.0.0.1:${port}/devtools/browser`,
        http: `http://127.0.0.1:${port}`,
        stats, commands, tabs, sessions,
        calls: (method) => commands.filter((c) => c.method === method),
        /** Send an event over every browser socket (`sessionId`: as an event of that flatten session). */
        emit(method, params, sessionId) { for (const s of sockets) s.write(frame({ method, params, ...(sessionId ? { sessionId } : {}) })); },
        /** true: every new browser socket is refused (as a denied connection is) until it is set back to false. */
        refuse: false,
        /** Drop every browser socket (Chrome went away under its clients); the server keeps listening. */
        drop() { for (const s of sockets) s.destroy(); sessions.clear(); },
        async close() {
            for (const s of sockets) s.destroy();
            server.closeAllConnections?.();
            await new Promise((resolve) => server.close(resolve));
        },
    };
    return api;
}
