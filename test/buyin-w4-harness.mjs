// Harness for the tests of the 百应 batch-four read commands (test/buyin-w4-*.test.mjs). Not a test file (no ".test." in the name).
//
// A page-transport stand-in answers from a handler and records every request, how many transports the command made (a usage error must come before the transport:
// the real page transport opens a background tab) and how many it closed. The commands run through the REAL dispatch (main() with io.commands): they are not
// registered in SITE_COMMANDS by their own tests. Every id, name and number here is made up; the debugging endpoint is always a closed port.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';

/** The environment every run gets: a closed debugging port, a session file that does not exist. A run that reached for a browser or a session would fail loudly. */
const NO_SESSION = path.join(os.tmpdir(), 'dy-w4-no-such-dir', 'no-session.json');
export const OFFLINE_ENV = Object.freeze({ DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: NO_SESSION });

/** The 百应 envelope around `data` (as the captured answers carry it); `top` adds keys beside data (total, current, log_id …). */
export const envelope = (data, top = {}) => ({ st: 0, code: 0, msg: 'success', data, extra: { log_id: 'log-made-up', now: 1790000000 }, ...top });

/**
 * A page transport that answers from `handler(req, n)` — an object (sent as JSON), a text (sent as it is), or a full transport result `{ result: {...} }` (status,
 * headerNames, responseURL …) — and records what was asked.
 */
export function fakeTransport(handler) {
    const sent = [];
    const fake = { sent, made: 0, closed: 0 };
    fake.make = () => {
        fake.made += 1;
        let closed = false;
        return {
            kind: 'page',
            async request(req) {
                sent.push(req);
                const out = handler(req, sent.length);
                if (out && typeof out === 'object' && out.result) return { sent: true, status: 200, responseURL: req.url, signing: {}, headerNames: [], ...out.result };
                const text = typeof out === 'string' ? out : JSON.stringify(out);
                return { sent: true, status: 200, text, responseURL: req.url, signing: {}, headerNames: [] };
            },
            async evaluate() { return {}; },
            close() {
                if (!closed) {
                    closed = true;
                    fake.closed += 1;
                }
            },
        };
    };
    return fake;
}

/** Run `dy buyin <name> …argv` through main() with `module` injected; every transport the command made must have been closed. */
export async function run(name, module, argv, fake, { now, env = {}, extra = {} } = {}) {
    const out = [];
    const err = [];
    const code = await main(['buyin', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { ...OFFLINE_ENV, ...env },
        makeTransport: fake?.make, commands: { buyin: { [name]: module } }, ...(now === undefined ? {} : { now: () => now }), ...extra,
    });
    if (fake) assert.equal(fake.closed, fake.made, `every transport a command makes is closed (${name} ${argv.join(' ')})`);
    const text = out.join('');
    return { code, out: text, err: err.join(''), json: () => JSON.parse(text) };
}

/** A usage error is raised before anything is sent, and before a transport is even made. */
export function assertNothingStarted(fake, label) {
    assert.equal(fake.sent.length, 0, `${label}: nothing was sent`);
    assert.equal(fake.made, 0, `${label}: no transport was made (usage errors come before makeTransport)`);
}

export const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
export const keys = (req) => [...new URL(req.url).searchParams.keys()];
export const p = (req) => new URL(req.url).pathname;
export const flat = (text) => text.replace(/\s+/g, ' ');

/** A Beijing noon of the given day, as a clock for `now` (calendar dates in the tests do not depend on the machine's time zone). */
export const beijingNoon = (day) => Date.parse(`${day}T04:00:00Z`);

/**
 * The answers every read command must handle the same way, each with the exit code and the error code it must end in: the platform's own business error, a
 * login answer, a wall (HTTP 429 and 百应's verification header), an empty 200 (how 百应 answers an unsigned request), and a body that is not JSON.
 */
export const COMMON_FAILURES = Object.freeze([
    { label: 'a business error', answer: () => ({ st: 50001, code: 50001, msg: '参数错误', data: null }), exit: 1, code: 'PLATFORM_ERROR' },
    { label: 'a login answer', answer: () => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: null }), exit: 77, code: 'SESSION_EXPIRED' },
    { label: 'HTTP 429', answer: () => ({ result: { status: 429, text: '' } }), exit: 76, code: 'RISK_CONTROL' },
    { label: 'the verification header', answer: () => ({ result: { status: 200, text: '{}', headerNames: ['x-buyin-sec-verify-code'] } }), exit: 76, code: 'RISK_CONTROL' },
    { label: 'an empty 200', answer: () => '', exit: 1, code: 'SCHEMA_MISMATCH' },
    { label: 'a body that is not JSON', answer: () => '<html>oops</html>', exit: 1, code: 'SCHEMA_MISMATCH' },
]);

/** A scratch directory for --out files (removed when the process ends: the hermetic loader removes dy- directories). */
export const scratchDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dy-w4-'));
