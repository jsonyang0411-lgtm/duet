// Preloaded by the child processes of the tests that must see what a process LEAVES BEHIND (test/capture-e2e-cleanup.test.mjs). It is the connection guard of test/hermetic.mjs — only
// loopback is reachable, and never port 9222 (the operator's Chrome-Debug) — without that file's clean-up at exit: hermetic.mjs removes the temporary directories a process made when it
// exits, which would hide exactly what those tests look for (a profile, an output directory). Not a test file (no ".test." in the name).

import net from 'node:net';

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
net.Socket.prototype.connect = function guardedConnect(...args) {
    const target = endpoint(args);
    if (target.path === undefined && (!LOOPBACK.has(target.host) || target.port === DEBUG_PORT)) {
        throw new Error(`connect guard: a test process is offline; refusing to connect to ${target.host}:${target.port}`);
    }
    return connect.apply(this, args);
};
