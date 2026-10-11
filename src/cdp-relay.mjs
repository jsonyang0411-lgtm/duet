// A relay that holds ONE DevTools connection to the operator's everyday Chrome and lets every dy run share it.
//
// Why: a Chrome whose remote debugging was switched on at chrome://inspect/#remote-debugging asks the operator ("Allow remote debugging?") for EVERY
// new connection — by design, with no "always allow" (chrome-devtools-mcp issue #825, closed as not planned). Every dy run is a new process, so every run
// was one more dialog to click (2026-10-10: the 1.5–2.8 s each opening took was the operator clicking Allow). The relay asks once, when it starts (and
// again only after Chrome or the relay restarts); dy runs connect to the relay (DY_CDP_ENDPOINT=ws://127.0.0.1:<port>/devtools/browser, the browser-socket
// mode of src/cdp.mjs) and Chrome never sees them.
//
// What a client sees is a browser socket of its own:
// - its command ids are its own (each command goes upstream under a relay id and the answer comes back under the client's);
// - a session is the client's that attached it (Target.attachToTarget), and so are the children it auto-attached: their events go to that client only,
//   and a command for a session of another client is refused as Chrome refuses an unknown one;
// - when a client goes, the relay detaches its sessions — what they paused (Fetch) is let go, as when a client's own socket closes;
// - when the upstream connection drops, every client is closed, and new ones are refused (HTTP 503) until the relay is connected again. A lost connection
//   is reopened once at a time (one dialog at a time, never a stack of them); while Chrome does not answer at all it is retried every `retryMs`.
// Only loopback: the relay listens on 127.0.0.1 and connects only to a loopback Chrome. It reads no cookie and writes nothing to disk.
// Not for web pages: a page of ANY web site can open a WebSocket to a loopback port — no same-origin rule stops it, and here no dialog would ask the operator —
// so a handshake that carries an Origin header (every page's does; no DevTools client sends one, and Chrome's own endpoint refuses it too) is refused with 403,
// and so is a request under a Host that is not a loopback one (a DNS name pointed at 127.0.0.1). Without this any page open in any browser of the machine
// could drive the everyday Chrome — every tab and login — through the relay. What it does NOT keep out: another program of this machine (any local user's),
// which can connect to 127.0.0.1 as dy does; Chrome's dialog kept those out, and the relay answers it once for all of them.

import crypto from 'node:crypto';
import http from 'node:http';
import { RawWebSocket } from './ws-client.mjs';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
/** The Host a loopback client names — 127.0.0.1, localhost or [::1], with or without a port. A name that merely resolves to 127.0.0.1 is not one. */
const loopbackHost = (host) => typeof host === 'string' && LOOPBACK.has(host.trim().toLowerCase().replace(/:\d+$/, ''));
const FORBIDDEN = 'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n';

/** One WebSocket peer of the relay's own server (client frames are masked; text, continuation, ping, close — what a DevTools client sends). */
class ServerSocket {
    constructor(socket, { onMessage, onClose }) {
        this.socket = socket;
        this.onMessage = onMessage;
        this.onClose = onClose;
        this.buf = Buffer.alloc(0);
        this.parts = null;
        this.closed = false;
        socket.setNoDelay(true);
        socket.on('data', (d) => this.#data(d));
        // An http.Server keeps a socket half-open when the peer ends it (allowHalfOpen): a dy run that simply exits sends no close frame, only its end — and
        // without this the relay counted it as connected and kept its sessions attached (2026-10-10, seen live).
        socket.on('end', () => { socket.end(); this.#gone(); });
        socket.on('close', () => this.#gone());
        socket.on('error', () => { /* close follows */ });
    }

    #data(chunk) {
        this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
        for (;;) {
            if (this.buf.length < 2) return;
            const fin = (this.buf[0] & 0x80) !== 0;
            const opcode = this.buf[0] & 0x0f;
            const masked = (this.buf[1] & 0x80) !== 0;
            let len = this.buf[1] & 0x7f;
            let off = 2;
            if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
            const maskLen = masked ? 4 : 0;
            if (this.buf.length < off + maskLen + len) return;
            const payload = Buffer.from(this.buf.subarray(off + maskLen, off + maskLen + len));
            if (masked) { const mask = this.buf.subarray(off, off + 4); for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i & 3]; }
            this.buf = this.buf.subarray(off + maskLen + len);
            if (opcode === 0x8) { this.close(1000); return; }
            if (opcode === 0x9) { this.#frame(0xa, payload); continue; }
            if (opcode === 0xa) continue;
            if (opcode === 0x1 || opcode === 0x2) this.parts = [payload];
            else if (opcode === 0x0 && this.parts) this.parts.push(payload);
            else continue;
            if (fin) {
                const whole = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
                this.parts = null;
                this.onMessage(whole.toString('utf8'));
            }
        }
    }

    #frame(opcode, payload) {
        if (this.closed || this.socket.destroyed) return;
        const len = payload.length;
        let head;
        if (len < 126) head = Buffer.from([0x80 | opcode, len]);
        else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
        else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
        this.socket.write(Buffer.concat([head, payload]));
    }

    send(text) { this.#frame(0x1, Buffer.from(text, 'utf8')); }

    close(code = 1000) {
        if (this.closed) return;
        const b = Buffer.alloc(2);
        b.writeUInt16BE(code);
        this.#frame(0x8, b);
        this.closed = true;
        this.socket.end();
        setTimeout(() => this.socket.destroy(), 1000).unref();
        this.#gone();
    }

    #gone() {
        if (this.gone) return;
        this.gone = true;
        this.closed = true;
        this.onClose();
    }
}

/**
 * Start a relay.
 * @param {object} p
 * @param {string} p.upstream    the Chrome browser socket, ws://127.0.0.1:9222/devtools/browser (loopback only)
 * @param {number} [p.port]      the port to listen on (127.0.0.1; 0 picks a free one)
 * @param {number} [p.retryMs]   wait before reopening when Chrome refused or was not there (default 30 s)
 * @param {function} [p.log]     one line per state change (connected, lost, client count); never a message's content
 * @returns {Promise<{endpoint: string, port: number, status: () => object, close: () => Promise<void>}>}
 */
export async function startRelay({ upstream, port = 9223, retryMs = 30000, log = () => {} }) {
    const up = new URL(upstream);
    if (up.protocol !== 'ws:' || !LOOPBACK.has(up.hostname)) throw new Error(`the relay connects only to a loopback ws:// browser socket (${up.protocol}//${up.hostname})`);
    const state = { conn: null, connecting: null, connectedAt: null, attempts: 0, lastError: null, stopped: false, retryTimer: null };
    const clients = new Set();
    const pending = new Map(); // relay id → { client, id, method }
    const owner = new Map(); // session id → client
    let nextId = 1;

    const sendUp = (msg) => state.conn.send(JSON.stringify(msg));

    function connect() {
        if (state.stopped || state.conn || state.connecting) return;
        state.attempts += 1;
        log(`connecting to Chrome (attempt ${state.attempts}): allow the connection in Chrome if it asks`);
        state.connecting = new Promise((resolve) => {
            const ws = new RawWebSocket(upstream);
            let opened = false;
            ws.addEventListener('open', () => {
                opened = true;
                state.conn = ws;
                state.connecting = null;
                state.connectedAt = new Date().toISOString();
                state.lastError = null;
                log('connected to Chrome');
                resolve();
            }, { once: true });
            ws.addEventListener('message', (ev) => fromUpstream(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')));
            ws.addEventListener('close', () => {
                if (!opened) {
                    state.connecting = null;
                    state.lastError = 'Chrome refused the connection or is not running';
                    log(`could not connect: ${state.lastError}; trying again in ${Math.round(retryMs / 1000)} s`);
                    if (!state.stopped) state.retryTimer = setTimeout(connect, retryMs);
                    resolve();
                    return;
                }
                state.conn = null;
                state.connectedAt = null;
                state.lastError = 'the connection to Chrome was lost';
                pending.clear(); // (every client is closed next: a command it had in flight ends with its connection, as on a socket of its own)
                owner.clear();
                for (const c of [...clients]) c.socket.close(1001);
                log('lost the connection to Chrome; reconnecting');
                connect();
            });
        });
    }

    function fromUpstream(text) {
        let msg;
        try { msg = JSON.parse(text); } catch { return; }
        if (msg.id !== undefined) {
            const p = pending.get(msg.id);
            if (!p) return; // (a detach the relay sent for a client that has gone)
            pending.delete(msg.id);
            if (p.method === 'Target.attachToTarget' && msg.result?.sessionId && clients.has(p.client)) owner.set(msg.result.sessionId, p.client);
            if (!clients.has(p.client)) {
                // the client went while its attach was on its way: the session is nobody's, so it is let go at once
                if (p.method === 'Target.attachToTarget' && msg.result?.sessionId) detach(msg.result.sessionId);
                return;
            }
            p.client.socket.send(JSON.stringify({ ...msg, id: p.id }));
            return;
        }
        const sid = msg.sessionId;
        const params = msg.params ?? {};
        if (sid !== undefined) {
            const c = owner.get(sid);
            if (!c) return;
            if (msg.method === 'Target.attachedToTarget' && params.sessionId) owner.set(params.sessionId, c);
            if (msg.method === 'Target.detachedFromTarget' && params.sessionId) owner.delete(params.sessionId);
            c.socket.send(text);
            return;
        }
        // an event of the browser itself: the ones about a session go to its client; anything else to every client
        if (params.sessionId !== undefined) {
            const c = owner.get(params.sessionId);
            if (msg.method === 'Target.detachedFromTarget') owner.delete(params.sessionId);
            if (c) c.socket.send(text);
            return;
        }
        for (const c of clients) c.socket.send(text);
    }

    function detach(sessionId) {
        if (!state.conn) return;
        const id = nextId++;
        pending.set(id, { client: null, id: null, method: 'Target.detachFromTarget' });
        sendUp({ id, method: 'Target.detachFromTarget', params: { sessionId } });
    }

    function fromClient(client, text) {
        let msg;
        try { msg = JSON.parse(text); } catch { return; }
        if (typeof msg.id !== 'number') return;
        const refuse = (message) => client.socket.send(JSON.stringify({ id: msg.id, error: { code: -32001, message }, ...(msg.sessionId ? { sessionId: msg.sessionId } : {}) }));
        if (!state.conn) return refuse('the relay is not connected to Chrome');
        if (msg.sessionId !== undefined && owner.get(msg.sessionId) !== client) return refuse('Session with given id not found.');
        const id = nextId++;
        pending.set(id, { client, id: msg.id, method: msg.method });
        sendUp({ ...msg, id });
        return undefined;
    }

    const server = http.createServer((req, res) => {
        if (!loopbackHost(req.headers.host)) { res.writeHead(403, { 'content-length': 0, connection: 'close' }); res.end(); return; }
        if (req.url === '/relay/status') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(status()));
            return;
        }
        res.writeHead(404);
        res.end();
    });
    server.on('upgrade', (req, socket) => {
        // (before anything else: a web page's handshake — it always names its Origin — and a rebound DNS name's never get a browser socket)
        if (req.headers.origin !== undefined || !loopbackHost(req.headers.host)) {
            log(`refused a handshake ${req.headers.origin !== undefined ? 'that carries an Origin header (a web page)' : 'under a Host that is not a loopback one'}`);
            socket.end(FORBIDDEN);
            return;
        }
        if (!req.url.startsWith('/devtools/browser')) { socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n'); return; }
        if (!state.conn) { socket.end('HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n'); return; }
        const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}${GUID}`).digest('base64');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        const client = {};
        client.socket = new ServerSocket(socket, {
            onMessage: (text) => fromClient(client, text),
            onClose: () => {
                clients.delete(client);
                for (const [sid, c] of [...owner]) {
                    if (c !== client) continue;
                    owner.delete(sid);
                    detach(sid); // (a child goes with its parent; a detach Chrome refuses for it is answered to nobody)
                }
                for (const [id, p] of pending) if (p.client === client) pending.set(id, { ...p, client: null });
                log(`client left (${clients.size} connected)`);
            },
        });
        clients.add(client);
        log(`client connected (${clients.size} connected)`);
    });

    function status() {
        return { upstream: upstream.replace(/\/devtools\/.*/, '/devtools/…'), connected: state.conn !== null, connectedAt: state.connectedAt, waitingForChrome: state.connecting !== null,
            attempts: state.attempts, lastError: state.lastError, clients: clients.size, sessions: owner.size };
    }

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
    });
    const bound = server.address().port;
    connect();
    return {
        port: bound,
        endpoint: `ws://127.0.0.1:${bound}/devtools/browser`,
        status,
        /** Resolves when the relay is connected to Chrome (or at once if it is). */
        ready: async () => { while (!state.conn && !state.stopped) await (state.connecting ?? new Promise((r) => setTimeout(r, 50))); },
        async close() {
            state.stopped = true;
            clearTimeout(state.retryTimer);
            for (const c of [...clients]) c.socket.close(1001);
            state.conn?.close();
            server.closeAllConnections?.();
            await new Promise((resolve) => server.close(resolve));
        },
    };
}
