#!/usr/bin/env node
// tools/cdp-relay.mjs — hold ONE DevTools connection to the everyday Chrome (chrome://inspect/#remote-debugging) and let every dy run share it,
// so Chrome asks "Allow remote debugging?" once instead of once per run. The relay is src/cdp-relay.mjs; this is its command line.
//
//   node tools/cdp-relay.mjs [--upstream ws://127.0.0.1:9222/devtools/browser] [--port 9223] [--retry-seconds 30]
//   node tools/cdp-relay.mjs --status [--port 9223]
//
// Then, in every terminal that runs dy:  export DY_CDP_ENDPOINT=ws://127.0.0.1:9223/devtools/browser
// It runs until stopped (Ctrl-C, SIGTERM). Not a dy command; it sends no platform request of its own and reads no cookie.

import { parseArgs } from 'node:util';
import { startRelay } from '../src/cdp-relay.mjs';

const { values } = parseArgs({
    options: {
        upstream: { type: 'string', default: 'ws://127.0.0.1:9222/devtools/browser' },
        port: { type: 'string', default: '9223' },
        'retry-seconds': { type: 'string', default: '30' },
        status: { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
    },
});

if (values.help) {
    process.stdout.write(`node tools/cdp-relay.mjs [--upstream <ws://127.0.0.1:9222/devtools/browser>] [--port <9223>] [--retry-seconds <30>]
node tools/cdp-relay.mjs --status [--port <9223>]

Holds one connection to the Chrome whose remote debugging was switched on at chrome://inspect/#remote-debugging (Chrome asks once:
allow it) and lets dy runs share it: export DY_CDP_ENDPOINT=ws://127.0.0.1:<port>/devtools/browser. Listens on 127.0.0.1 only.
--status prints the running relay's state (connected, waiting for Chrome, clients) and exits 0 when it is connected, 1 otherwise.
`);
    process.exit(0);
}

const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) { process.stderr.write('--port: a port number\n'); process.exit(2); }

if (values.status) {
    try {
        const res = await fetch(`http://127.0.0.1:${port}/relay/status`, { signal: AbortSignal.timeout(3000) });
        const s = await res.json();
        process.stdout.write(`${JSON.stringify(s, null, 2)}\n`);
        process.exit(s.connected ? 0 : 1);
    } catch {
        process.stderr.write(`no relay answers on 127.0.0.1:${port}\n`);
        process.exit(1);
    }
}

const retrySeconds = Number(values['retry-seconds']);
if (!(retrySeconds >= 1 && retrySeconds <= 3600)) { process.stderr.write('--retry-seconds: 1 to 3600\n'); process.exit(2); }
const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const relay = await startRelay({ upstream: values.upstream, port, retryMs: retrySeconds * 1000, log: (line) => process.stderr.write(`[${stamp()}] ${line}\n`) });
process.stderr.write(`[${stamp()}] relay listening: export DY_CDP_ENDPOINT=${relay.endpoint}\n`);
const stop = async () => { await relay.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
