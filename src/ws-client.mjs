// A minimal WebSocket client (RFC 6455, ws:// only) for the DevTools connection of a run that intercepts requests (`dy capture --block-writes`, `--block`).
//
// Why: Node's built-in WebSocket drops the connection when ONE message is larger than 128 MiB. The message Chrome sends when it pauses a request carries the request body
// twice (its bytes as base64 and its text, JSON-escaped: a zero byte becomes six characters), so a request with a body of about 56 MiB of text, or 20 MiB of binary with many zero
// bytes, produces a message over that limit: the connection is lost, the paused request is let go, and nothing is intercepted afterwards. Measured against a real Chrome 154 with
// a client that has no such limit: Chrome pauses these requests all the same (events of 154 and 235 MB) and they can be failed. Chrome itself sends at most 256 MiB per message (its
// DevTools server logs "Too large write data is pending" and drops a bigger one: the request is held, never reported, and let go when the interception ends); this client takes
// more than that (MAX_MESSAGE_BYTES), because a message has to fit in memory as a string and the limit of the client must not be the one that decides.
//
// Only what a DevTools connection needs: text messages (fragmented or not), ping / pong, close, masked frames from the client; no extensions, no TLS, no subprotocols. The surface is
// the part of the WebSocket API that src/cdp.mjs uses: addEventListener('open' | 'message' | 'close' | 'error'), send(text), close(), readyState — and ref() / unref(), which the
// built-in client does not have.

import crypto from 'node:crypto';
import http from 'node:http';

/** The largest message this client takes (bytes): more than the 256 MiB Chrome can send. JSON.parse of a message this size needs a few times as much memory again. */
export const MAX_MESSAGE_BYTES = 400 * 1024 * 1024;
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const EMPTY = Buffer.alloc(0);

export class RawWebSocket extends EventTarget {
    /** @param {string} url ws://host:port/path @param {{ maxMessageBytes?: number }} [options] */
    constructor(url, { maxMessageBytes = MAX_MESSAGE_BYTES } = {}) {
        super();
        this.url = url;
        this.readyState = 0; // 0 connecting, 1 open, 2 closing, 3 closed (the WebSocket API's numbers)
        this.maxMessageBytes = maxMessageBytes;
        this.socket = null;
        this.head = EMPTY; // bytes of a frame header that arrived in pieces
        this.frame = null; // the frame whose payload is being collected: { fin, opcode, length, got, chunks }
        this.message = null; // the fragments of a message: { opcode, chunks, bytes }
        this.closeCode = 1006;
        this.closeSent = false;
        this.closedEmitted = false;
        const u = new URL(url);
        if (u.protocol !== 'ws:') throw new Error(`only ws:// is supported (${u.protocol})`);
        const key = crypto.randomBytes(16).toString('base64');
        const req = http.request({
            host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || 80, path: `${u.pathname}${u.search}`, // (an IPv6 address comes with its brackets: ws://[::1]:port)
            headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13', Host: u.host },
        });
        this.req = req; // (close() while connecting destroys it: a handshake answered late would otherwise open a socket nobody holds, and keep the process alive)
        req.on('upgrade', (res, socket, head) => {
            const accept = crypto.createHash('sha1').update(`${key}${GUID}`).digest('base64');
            if (res.headers['sec-websocket-accept'] !== accept) { socket.destroy(); this.#failOpen('the server did not accept the WebSocket handshake'); return; }
            this.socket = socket;
            this.readyState = 1;
            socket.setNoDelay(true); // small commands go out at once (as the built-in client does), not after the previous one is acknowledged
            socket.on('data', (d) => this.#onData(d));
            socket.on('error', () => { /* the close event follows */ });
            socket.on('close', () => this.#closed());
            this.dispatchEvent(new Event('open'));
            if (head?.length) this.#onData(head);
        });
        req.on('response', (res) => { res.resume(); this.#failOpen(`the server answered HTTP ${res.statusCode} instead of switching protocols`); });
        req.on('error', (err) => this.#failOpen(err.message));
        req.end();
    }

    #failOpen(why) {
        if (this.readyState !== 0) return;
        this.readyState = 3;
        const ev = new Event('error');
        ev.message = why;
        this.dispatchEvent(ev);
        this.#emitClose(1006);
    }

    #emitClose(code) {
        if (this.closedEmitted) return;
        this.closedEmitted = true;
        const ev = new Event('close');
        ev.code = code;
        ev.wasClean = code === 1000;
        this.dispatchEvent(ev);
    }

    #closed() {
        this.readyState = 3;
        this.frame = null;
        this.message = null;
        this.#emitClose(this.closeCode);
    }

    /** Take what the socket delivered; a frame's payload is collected in pieces (concatenating on every chunk would copy a big message thousands of times). */
    #onData(data) {
        let buf = data;
        while (buf.length > 0 && this.readyState !== 3) {
            if (!this.frame) {
                buf = this.head.length > 0 ? Buffer.concat([this.head, buf]) : buf;
                if (buf.length < 2) { this.head = buf; return; }
                const len7 = buf[1] & 0x7f;
                const masked = (buf[1] & 0x80) !== 0;
                const need = 2 + (len7 === 126 ? 2 : len7 === 127 ? 8 : 0) + (masked ? 4 : 0);
                if (buf.length < need) { this.head = buf; return; }
                let length = len7;
                if (len7 === 126) length = buf.readUInt16BE(2);
                else if (len7 === 127) length = Number(buf.readBigUInt64BE(2));
                this.head = EMPTY;
                if (masked) { this.#fail(1002); return; } // a server must not mask
                if (length > this.maxMessageBytes) { this.#fail(1009); return; }
                this.frame = { fin: (buf[0] & 0x80) !== 0, opcode: buf[0] & 0x0f, length, got: 0, chunks: [] };
                buf = buf.subarray(need);
            }
            const take = Math.min(buf.length, this.frame.length - this.frame.got);
            if (take > 0) { this.frame.chunks.push(buf.subarray(0, take)); this.frame.got += take; buf = buf.subarray(take); }
            if (this.frame.got === this.frame.length) {
                const f = this.frame;
                this.frame = null;
                this.#onFrame(f);
            }
        }
    }

    #onFrame({ fin, opcode, chunks, length }) {
        const payload = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, length);
        if (opcode === 0x8) { // close: answer it and let the socket end
            this.closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
            this.#sendFrame(0x8, payload.subarray(0, 2));
            this.readyState = 2;
            this.socket?.end();
            // the peer is expected to end the connection after its close frame; one that does not is not waited for
            setTimeout(() => { if (this.socket && !this.socket.destroyed) this.socket.destroy(); }, 1000).unref();
            return;
        }
        if (opcode === 0x9) { this.#sendFrame(0xa, payload); return; } // ping -> pong
        if (opcode === 0xa) return; // pong
        if (opcode === 0x1 || opcode === 0x2) {
            if (this.message) { this.#fail(1002); return; }
            this.message = { opcode, chunks: [], bytes: 0 };
        } else if (opcode !== 0x0 || !this.message) { this.#fail(1002); return; }
        this.message.chunks.push(payload);
        this.message.bytes += payload.length;
        if (this.message.bytes > this.maxMessageBytes) { this.#fail(1009); return; }
        if (!fin) return;
        const { opcode: kind, chunks: parts, bytes } = this.message;
        this.message = null;
        let data;
        try {
            const whole = parts.length === 1 ? parts[0] : Buffer.concat(parts, bytes);
            data = kind === 0x1 ? whole.toString('utf8') : whole;
        } catch { this.#fail(1009); return; } // (a string this long cannot be made)
        const ev = new Event('message');
        ev.data = data;
        this.dispatchEvent(ev);
    }

    /** Fail the connection: a close frame with the code, and the socket is dropped. */
    #fail(code) {
        this.closeCode = code;
        this.#sendFrame(0x8, (() => { const b = Buffer.alloc(2); b.writeUInt16BE(code); return b; })());
        this.readyState = 3;
        this.socket?.destroy();
        this.#closed();
    }

    #sendFrame(opcode, payload) {
        if (!this.socket || this.socket.destroyed || (this.closeSent && opcode === 0x8)) return;
        if (opcode === 0x8) this.closeSent = true;
        const mask = crypto.randomBytes(4);
        const len = payload.length;
        const head = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
        head[0] = 0x80 | opcode;
        if (len < 126) head[1] = 0x80 | len;
        else if (len < 65536) { head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); } else { head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); }
        const body = Buffer.from(payload);
        for (let i = 0; i < body.length; i += 1) body[i] ^= mask[i & 3];
        this.socket.write(Buffer.concat([head, mask, body]));
    }

    /** An open connection that nobody uses keeps the process alive (ref, the default) or not (unref): the shared browser socket of src/cdp.mjs between its users. */
    ref() { this.socket?.ref(); }

    unref() { this.socket?.unref(); }

    send(text) {
        if (this.readyState !== 1) throw new Error('the WebSocket is not open');
        this.#sendFrame(0x1, Buffer.from(String(text), 'utf8'));
    }

    close() {
        if (this.readyState >= 2) return;
        if (this.readyState === 0) { // still connecting (CdpConnection.open gives up after its time limit): the request is stopped, nothing will open
            this.readyState = 3;
            try { this.req?.destroy(); } catch { /* gone */ }
            this.#emitClose(1006);
            return;
        }
        this.readyState = 2;
        this.closeCode = 1000;
        this.#sendFrame(0x8, (() => { const b = Buffer.alloc(2); b.writeUInt16BE(1000); return b; })());
        // the peer answers the close frame and ends the socket; a peer that does not is not waited for
        setTimeout(() => { if (this.socket && !this.socket.destroyed) this.socket.destroy(); }, 1000).unref();
    }
}
