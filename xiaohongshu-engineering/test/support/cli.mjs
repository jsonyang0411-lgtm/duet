// Helpers for tests that run a command the way a person does — through the CLI entry point — and need to prove that a run
// never touched the browser: a local TCP server stands in for the Chrome debugging port and counts every connection.

import http from 'node:http';
import { main } from '../../src/cli.mjs';

/** A stand-in for the debugging port. `count()` is how many connections it saw; a run that must not use the browser leaves it at 0. */
export async function fakeChrome() {
    let connections = 0;
    const server = http.createServer((req, res) => { connections += 1; res.statusCode = 500; res.end('not a browser'); });
    server.on('connection', () => { connections += 1; });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { endpoint: `http://127.0.0.1:${server.address().port}`, count: () => connections, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** `xhs <argv>` in this process: { code, stdout, stderr }. `env` is the whole environment the run sees. */
export async function cli(argv, env) {
    const out = [];
    const err = [];
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env });
    return { code, stdout: out.join(''), stderr: err.join('') };
}
