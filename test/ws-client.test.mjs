import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { CdpConnection } from '../src/cdp.mjs';
import { MAX_MESSAGE_BYTES, RawWebSocket } from '../src/ws-client.mjs';

// The client of a run that intercepts requests (src/ws-client.mjs) against a small WebSocket server of this file (loopback only): framing in both directions, fragmentation,
// ping / pong, close, the message size limit, a handshake that fails — and a message bigger than the 128 MiB that Node's built-in WebSocket refuses.
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MIB = 1024 * 1024;

/** A server that takes one WebSocket connection and hands the test `send*` helpers and what the client sent. */
async function server(onConnection, { tail = null } = {}) {
    const srv = http.createServer((req, res) => { res.writeHead(404); res.end(); });
    const sockets = new Set(); // (an upgraded socket is no longer the HTTP server's: it has to be ended by hand, or the test process would not end)
    srv.on('upgrade', (req, socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}${GUID}`).digest('base64');
        const response = `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`;
        // `tail`: a frame that goes out in the very write of the handshake answer (the client gets it as the `head` of the upgrade)
        socket.write(tail ? Buffer.concat([Buffer.from(response), tail]) : response);
        const received = [];
        let buf = Buffer.alloc(0);
        socket.on('data', (d) => {
            buf = Buffer.concat([buf, d]);
            for (;;) {
                if (buf.length < 2) return;
                let len = buf[1] & 0x7f;
                let off = 2;
                if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
                const masked = (buf[1] & 0x80) !== 0;
                if (buf.length < off + (masked ? 4 : 0) + len) return;
                const mask = masked ? buf.subarray(off, off + 4) : null;
                const payload = Buffer.from(buf.subarray(off + (masked ? 4 : 0), off + (masked ? 4 : 0) + len));
                if (mask) for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i & 3];
                received.push({ opcode: buf[0] & 0x0f, fin: (buf[0] & 0x80) !== 0, masked, payload });
                buf = buf.subarray(off + (masked ? 4 : 0) + len);
            }
        });
        socket.on('error', () => {});
        const frame = (opcode, payload, { fin = true, mask = false } = {}) => {
            const len = payload.length;
            const head = len < 126 ? Buffer.from([(fin ? 0x80 : 0) | opcode, len | (mask ? 0x80 : 0)]) : len < 65536
                ? Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | opcode, 126 | (mask ? 0x80 : 0)]), Buffer.from([len >> 8, len & 255])])
                : (() => { const h = Buffer.alloc(10); h[0] = (fin ? 0x80 : 0) | opcode; h[1] = 127 | (mask ? 0x80 : 0); h.writeBigUInt64BE(BigInt(len), 2); return h; })();
            return mask ? Buffer.concat([head, Buffer.from([1, 2, 3, 4]), payload]) : Buffer.concat([head, payload]);
        };
        onConnection({
            socket, received, frame,
            sendText: (text, opts) => socket.write(frame(0x1, Buffer.from(text), opts)),
            /** a text frame of `bytes` bytes, written in 1 MiB pieces (the client has to put a frame that arrives in many chunks together) */
            async sendBig(bytes) {
                socket.write(frame(0x1, Buffer.alloc(0)).subarray(0, 0));
                const head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(bytes), 2);
                socket.write(head);
                const piece = Buffer.alloc(MIB, 'x');
                for (let sent = 0; sent < bytes; sent += MIB) {
                    if (!socket.write(sent + MIB <= bytes ? piece : piece.subarray(0, bytes - sent))) await new Promise((r) => socket.once('drain', r));
                }
            },
        });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    return { url: `ws://127.0.0.1:${srv.address().port}/devtools/page/X`, close: () => { for (const sk of sockets) sk.destroy(); srv.closeAllConnections?.(); srv.close(); } };
}

const events = (ws) => {
    const log = { open: false, messages: [], closes: [], errors: [] };
    ws.addEventListener('open', () => { log.open = true; });
    ws.addEventListener('message', (e) => log.messages.push(e.data));
    ws.addEventListener('close', (e) => log.closes.push(e.code));
    ws.addEventListener('error', (e) => log.errors.push(e.message));
    return log;
};
const until = async (fn, ms = 20000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 5)); } };

test('a message in both directions: the client sends masked text frames, the server\'s text arrives whole (short, 16-bit and 64-bit lengths)', async () => {
    let conn;
    const s = await server((c) => { conn = c; });
    try {
        const ws = new RawWebSocket(s.url);
        const log = events(ws);
        await until(() => log.open && conn);
        assert.equal(ws.readyState, 1);
        for (const n of [5, 300, 70000]) conn.sendText('a'.repeat(n));
        await until(() => log.messages.length === 3);
        assert.deepEqual(log.messages.map((m) => m.length), [5, 300, 70000]);
        ws.send('héllo — 你好');
        ws.send('x'.repeat(70000));
        await until(() => conn.received.length === 2);
        assert.ok(conn.received.every((f) => f.masked && f.opcode === 1 && f.fin), 'client frames are masked text frames');
        assert.equal(conn.received[0].payload.toString('utf8'), 'héllo — 你好');
        assert.equal(conn.received[1].payload.length, 70000);
        ws.close();
        await until(() => log.closes.length === 1);
    } finally { s.close(); }
});

test('the socket of the client is set to send small writes at once (no Nagle delay between commands)', async () => {
    const original = net.Socket.prototype.setNoDelay;
    const calls = [];
    net.Socket.prototype.setNoDelay = function (value) { calls.push([this, value]); return original.call(this, value); };
    let conn;
    const s = await server((c) => { conn = c; });
    try {
        const ws = new RawWebSocket(s.url);
        const log = events(ws);
        await until(() => log.open && conn);
        assert.ok(calls.some(([socket, value]) => socket === ws.socket && value === true), 'setNoDelay(true) on the client\'s own socket');
    } finally { net.Socket.prototype.setNoDelay = original; s.close(); }
});

test('a message in fragments (a text frame, a continuation, a final continuation) is one message; a ping is answered with a pong of the same payload', async () => {
    let conn;
    const s = await server((c) => { conn = c; });
    try {
        const ws = new RawWebSocket(s.url);
        const log = events(ws);
        await until(() => log.open && conn);
        conn.socket.write(conn.frame(0x1, Buffer.from('one-'), { fin: false }));
        conn.socket.write(conn.frame(0x9, Buffer.from('ping!'))); // a control frame between the fragments is allowed
        conn.socket.write(conn.frame(0x0, Buffer.from('two-'), { fin: false }));
        conn.socket.write(conn.frame(0x0, Buffer.from('three')));
        await until(() => log.messages.length === 1);
        assert.deepEqual(log.messages, ['one-two-three']);
        await until(() => conn.received.some((f) => f.opcode === 0xa));
        assert.equal(conn.received.find((f) => f.opcode === 0xa).payload.toString(), 'ping!');
        ws.close();
    } finally { s.close(); }
});

test('a message bigger than the 128 MiB that Node\'s built-in WebSocket refuses arrives whole, put together from many chunks', async () => {
    let conn;
    const s = await server((c) => { conn = c; });
    try {
        const ws = new RawWebSocket(s.url);
        const log = events(ws);
        await until(() => log.open && conn);
        await conn.sendBig(135 * MIB);
        await until(() => log.messages.length === 1 || log.closes.length > 0, 60000);
        assert.deepEqual(log.closes, [], 'the connection is still there');
        assert.equal(log.messages[0].length, 135 * MIB);
        assert.equal(log.messages[0][0], 'x');
        ws.close();
    } finally { s.close(); }
});

test('the CDP connection with raw: true sends commands, gets their answers and delivers a 135 MiB event to its handler; the default connection is still Node\'s', async () => {
    let conn;
    const s = await server((c) => { conn = c; });
    try {
        const cdp = await CdpConnection.open(s.url, { raw: true });
        assert.ok(cdp.ws instanceof RawWebSocket);
        let big = null;
        cdp.on('Fetch.requestPaused', (p) => { big = p.request.postData.length; });
        const answered = cdp.send('Runtime.evaluate', { expression: '1' });
        await until(() => conn.received.length === 1);
        const sent = JSON.parse(conn.received[0].payload.toString('utf8'));
        assert.equal(sent.method, 'Runtime.evaluate');
        conn.sendText(JSON.stringify({ id: sent.id, result: { result: { value: 1 } } }));
        assert.deepEqual(await answered, { result: { value: 1 } });
        // an event whose JSON is over 128 MiB
        const head = Buffer.from('{"method":"Fetch.requestPaused","params":{"request":{"postData":"');
        const tail = Buffer.from('"}}}');
        const body = 135 * MIB;
        const total = head.length + body + tail.length;
        const hdr = Buffer.alloc(10); hdr[0] = 0x81; hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(total), 2);
        conn.socket.write(Buffer.concat([hdr, head]));
        const piece = Buffer.alloc(MIB, 'y');
        for (let n = 0; n < body; n += MIB) if (!conn.socket.write(piece)) await new Promise((r) => conn.socket.once('drain', r));
        conn.socket.write(tail);
        await until(() => big !== null, 60000);
        assert.equal(big, 135 * MIB);
        cdp.close();
        assert.equal(typeof MAX_MESSAGE_BYTES, 'number');
        const plain = await CdpConnection.open(s.url.replace('/X', '/Y'), { timeoutMs: 3000 }).catch(() => null);
        if (plain) { assert.ok(!(plain.ws instanceof RawWebSocket)); plain.close(); }
    } finally { s.close(); }
});

test('a message over the client\'s own limit fails the connection with 1009 (a close frame goes to the server, the close event carries the code)', async () => {
    let conn;
    const s = await server((c) => { conn = c; });
    try {
        const ws = new RawWebSocket(s.url, { maxMessageBytes: MIB });
        const log = events(ws);
        await until(() => log.open && conn);
        conn.sendBig(2 * MIB).catch(() => {}); // (the client drops the socket at the frame header: the server's writes end with it, they are not waited for)
        await until(() => log.closes.length === 1);
        assert.deepEqual(log.closes, [1009]);
        assert.deepEqual(log.messages, []);
        assert.equal(ws.readyState, 3);
    } finally { s.close(); }
    // fragments that add up to more than the limit fail the same way
    let conn2;
    const s2 = await server((c) => { conn2 = c; });
    try {
        const ws = new RawWebSocket(s2.url, { maxMessageBytes: 1000 });
        const log = events(ws);
        await until(() => log.open && conn2);
        conn2.socket.write(conn2.frame(0x1, Buffer.alloc(600, 'a'), { fin: false }));
        conn2.socket.write(conn2.frame(0x0, Buffer.alloc(600, 'b')));
        await until(() => log.closes.length === 1);
        assert.deepEqual(log.closes, [1009]);
        assert.deepEqual(log.messages, []);
        await until(() => conn2.received.some((f) => f.opcode === 0x8));
        assert.equal(conn2.received.find((f) => f.opcode === 0x8).payload.readUInt16BE(0), 1009, 'the server was told why');
    } finally { s2.close(); }
});

test('a frame that DECLARES more than the limit fails at its header, before any payload has arrived (no memory is spent on what will be refused)', async () => {
    let conn;
    const s = await server((c) => { conn = c; });
    try {
        const ws = new RawWebSocket(s.url, { maxMessageBytes: MIB });
        const log = events(ws);
        await until(() => log.open && conn);
        const head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(64 * MIB), 2); // a text frame of 64 MiB: only the header is sent, and 10 bytes of payload
        conn.socket.write(Buffer.concat([head, Buffer.alloc(10, 'x')]));
        await until(() => log.closes.length === 1, 3000);
        assert.deepEqual(log.closes, [1009]);
        assert.deepEqual(log.messages, []);
    } finally { s.close(); }
});

test('a binary message arrives as bytes, not as a string; a frame the server sends in the same write as the handshake answer is not lost', async () => {
    let conn;
    const tail = Buffer.concat([Buffer.from([0x81, 5]), Buffer.from('early')]);
    const s = await server((c) => { conn = c; }, { tail });
    try {
        const ws = new RawWebSocket(s.url);
        const log = events(ws);
        await until(() => log.open && conn);
        await until(() => log.messages.length === 1);
        assert.equal(log.messages[0], 'early', 'the bytes that came with the upgrade answer are the first message');
        conn.socket.write(conn.frame(0x2, Buffer.from([0, 1, 2, 255])));
        await until(() => log.messages.length === 2);
        assert.ok(Buffer.isBuffer(log.messages[1]), 'a binary frame is not turned into a string');
        assert.deepEqual([...log.messages[1]], [0, 1, 2, 255]);
    } finally { s.close(); }
});

test('a frame that arrives in pieces (its header split, its payload in bytes) is one message; a pong is ignored and a ping between the fragments of a message does not break it', async () => {
    let conn;
    const s = await server((c) => { conn = c; });
    try {
        const ws = new RawWebSocket(s.url);
        const log = events(ws);
        await until(() => log.open && conn);
        const wire = conn.frame(0x1, Buffer.from('in pieces', 'utf8'));
        for (const b of wire) { conn.socket.write(Buffer.from([b])); await new Promise((r) => setTimeout(r, 2)); } // one byte per write: the 2-byte header and the payload all arrive split
        await until(() => log.messages.length === 1);
        assert.equal(log.messages[0], 'in pieces');
        // an extended (16-bit) length: the header is 4 bytes and arrives as 3 + the rest, so the client has more than the first two bytes of a header it cannot read yet
        const wide = conn.frame(0x1, Buffer.alloc(300, 'w'));
        conn.socket.write(wide.subarray(0, 3));
        await new Promise((r) => setTimeout(r, 20));
        conn.socket.write(wide.subarray(3));
        await until(() => log.messages.length === 2);
        assert.equal(log.messages[1], 'w'.repeat(300));
        conn.socket.write(conn.frame(0xa, Buffer.from('pong'))); // a pong: nothing to do
        conn.socket.write(conn.frame(0x1, Buffer.from('first '), { fin: false }));
        conn.socket.write(conn.frame(0x9, Buffer.from('mid'))); // a ping between the fragments
        conn.socket.write(conn.frame(0x0, Buffer.from('second')));
        await until(() => log.messages.length === 3);
        assert.equal(log.messages[2], 'first second');
        assert.deepEqual(log.closes, [], 'the connection is still open');
        await until(() => conn.received.some((f) => f.opcode === 0xa && f.payload.toString() === 'mid'));
    } finally { s.close(); }
});

test('a close frame from the server ends the connection with its code, once; a masked frame from the server is a protocol error (1002)', async () => {
    let conn;
    const s = await server((c) => { conn = c; });
    try {
        const ws = new RawWebSocket(s.url);
        const log = events(ws);
        await until(() => log.open && conn);
        const code = Buffer.alloc(2); code.writeUInt16BE(1001);
        conn.socket.write(conn.frame(0x8, code));
        await until(() => log.closes.length === 1);
        assert.deepEqual(log.closes, [1001]);
        assert.equal(ws.readyState, 3);
        assert.throws(() => ws.send('late'), /not open/);
        const echoed = conn.received.find((f) => f.opcode === 0x8);
        assert.ok(echoed, 'the client answered the close frame with one of its own (the close handshake)');
        assert.equal(echoed.payload.readUInt16BE(0), 1001);
    } finally { s.close(); }
    let conn2;
    const s2 = await server((c) => { conn2 = c; });
    try {
        const ws = new RawWebSocket(s2.url);
        const log = events(ws);
        await until(() => log.open && conn2);
        conn2.socket.write(conn2.frame(0x1, Buffer.from('nope'), { mask: true }));
        await until(() => log.closes.length === 1);
        assert.deepEqual(log.closes, [1002]);
    } finally { s2.close(); }
});

test('close() while the connection is still being made stops the request (a server that never answers the handshake sees its socket closed) and opens nothing afterwards', async () => {
    // a peer that accepts the connection and says nothing: what CdpConnection.open gives up on after its time limit — the socket must not stay behind (it would keep the process alive)
    const sockets = new Set();
    let accepted = 0;
    let closedByClient = 0;
    const srv = net.createServer((socket) => { accepted += 1; sockets.add(socket); socket.on('close', () => { closedByClient += 1; sockets.delete(socket); }); socket.on('error', () => {}); socket.on('data', () => {}); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    try {
        const ws = new RawWebSocket(`ws://127.0.0.1:${srv.address().port}/devtools/page/X`);
        const log = events(ws);
        await until(() => accepted === 1);
        assert.equal(ws.readyState, 0, 'the handshake has not been answered');
        ws.close();
        assert.equal(ws.readyState, 3);
        await until(() => closedByClient === 1, 3000);
        assert.deepEqual(log.closes, [1006]);
        assert.equal(log.open, false, 'nothing opened');
        assert.deepEqual(log.errors, [], 'a close the caller asked for is not an error');
        ws.close(); // and once more does nothing
        assert.deepEqual(log.closes, [1006]);
    } finally { for (const sk of sockets) sk.destroy(); srv.close(); }
});

test('CdpConnection.open with the client of its own gives up on a peer that never answers the handshake after its time limit, and leaves no socket behind', async () => {
    const sockets = new Set();
    let closedByClient = 0;
    const srv = net.createServer((socket) => { sockets.add(socket); socket.on('close', () => { closedByClient += 1; sockets.delete(socket); }); socket.on('error', () => {}); socket.on('data', () => {}); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    try {
        const t0 = Date.now();
        await assert.rejects(CdpConnection.open(`ws://127.0.0.1:${srv.address().port}/devtools/page/X`, { raw: true, timeoutMs: 300 }), (err) => err.code === 'CDP_UNREACHABLE' && /timed out opening the DevTools socket/.test(err.message));
        assert.ok(Date.now() - t0 < 3000);
        await until(() => closedByClient === 1, 3000);
    } finally { for (const sk of sockets) sk.destroy(); srv.close(); }
});

test('a handshake that does not succeed is an error event and a close (1006): a plain HTTP answer, a refused connection, a wrong accept key', async () => {
    const srv = http.createServer((req, res) => { res.writeHead(200); res.end('hi'); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    try {
        const ws = new RawWebSocket(`ws://127.0.0.1:${srv.address().port}/x`);
        const log = events(ws);
        await until(() => log.closes.length === 1);
        assert.deepEqual(log.closes, [1006]);
        assert.match(log.errors[0], /HTTP 200 instead of switching protocols/);
    } finally { srv.closeAllConnections?.(); srv.close(); }
    const refused = new RawWebSocket('ws://127.0.0.1:9/x');
    const log = events(refused);
    await until(() => log.closes.length === 1);
    assert.equal(log.errors.length, 1);
    const bad = http.createServer();
    const badSockets = new Set();
    bad.on('upgrade', (req, socket) => { badSockets.add(socket); socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: wrong\r\n\r\n'); });
    await new Promise((r) => bad.listen(0, '127.0.0.1', r));
    try {
        const ws = new RawWebSocket(`ws://127.0.0.1:${bad.address().port}/x`);
        const l = events(ws);
        await until(() => l.closes.length === 1);
        assert.match(l.errors[0], /did not accept the WebSocket handshake/);
        assert.equal(l.open, false);
    } finally { for (const sk of badSockets) sk.destroy(); bad.closeAllConnections?.(); bad.close(); }
    assert.throws(() => new RawWebSocket('wss://127.0.0.1:9/x'), /only ws:\/\/ is supported/);
});

test('REG-04 (b): an IPv6 address in brackets (ws://[::1]:port) is opened by the client of its own as it is by the built-in one — the brackets are not part of the host name', async () => {
    const srv = http.createServer((req, res) => { res.writeHead(404); res.end(); });
    srv.on('upgrade', (req, socket) => {
        const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}${GUID}`).digest('base64');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        socket.on('error', () => {});
        srv.once('close', () => socket.destroy());
        setTimeout(() => socket.destroy(), 3000).unref();
    });
    const listening = await new Promise((resolve) => { srv.once('error', () => resolve(false)); srv.listen(0, '::1', () => resolve(true)); });
    if (!listening) { srv.close(); return; } // (no IPv6 loopback on this machine: nothing to test)
    try {
        const ws = new RawWebSocket(`ws://[::1]:${srv.address().port}/devtools/page/X`);
        const log = events(ws);
        await until(() => log.open || log.errors.length > 0 || log.closes.length > 0);
        assert.equal(log.open, true, `errors: ${log.errors.join(', ')}`);
        ws.close();
    } finally { srv.closeAllConnections?.(); srv.close(); }
});
