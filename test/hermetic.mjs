// Preloaded for the whole suite (package.json: node --import ./test/hermetic.mjs --test …). Every test here is offline: a
// regression that reaches around an injected transport must fail loudly instead of connecting to the operator's
// Chrome-Debug (127.0.0.1:9222) or to a platform. Only loopback is reachable — the local servers the tests start — and
// never port 9222, the standard debugging port. (Port 9, the tests' "closed" port, needs no help: fetch refuses it itself.)
//
// Not a test file (no ".test." in the name), so `node --test test/*.test.mjs` does not run it as one.

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const LOOPBACK = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);
const DEBUG_PORT = 9222;

function endpoint(args) {
    let first = args[0];
    if (Array.isArray(first)) first = first[0]; // net.connect hands connect() its already normalized [options, callback]
    if (first && typeof first === 'object') {
        if (first.path) return { path: first.path };
        return { host: String(first.host ?? first.hostname ?? 'localhost'), port: Number(first.port) };
    }
    if (typeof first === 'number' || /^\d+$/.test(String(first))) return { host: typeof args[1] === 'string' ? args[1] : 'localhost', port: Number(first) };
    return { path: String(first) }; // a unix socket path: local
}

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function hermeticConnect(...args) {
    const target = endpoint(args);
    if (target.path === undefined && (!LOOPBACK.has(target.host) || target.port === DEBUG_PORT)) {
        throw new Error(`hermetic test guard: the suite is offline; refusing to connect to ${target.host}:${target.port}`);
    }
    return connect.apply(this, args);
};

// Every temporary directory a test makes (fs.mkdtempSync under the system's temporary folder, a name starting "dy-") is removed when the test process
// ends: a suite run used to leave over a hundred of them behind, and a few thousand runs (a mutation run, a stress loop) fill the folder with a million.
// (What they hold is made-up cookies and result files; nothing a test reads later.)
const made = [];
const mkdtemp = fs.mkdtempSync;
fs.mkdtempSync = function hermeticMkdtemp(prefix, options) {
    const dir = mkdtemp.call(this, prefix, options);
    if (typeof dir === 'string' && dir.startsWith(os.tmpdir()) && path.basename(dir).startsWith('dy-')) made.push(dir);
    return dir;
};
process.on('exit', () => {
    for (const dir of made) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
});
