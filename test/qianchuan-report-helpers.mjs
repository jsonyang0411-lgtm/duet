// Shared by the 千川 report / async-task / account read-command tests of this package (not a test file: no ".test." in the name).
// A fake transport that answers from a handler and counts how many were made and closed (a run that leaves a transport open, or a usage
// error that made one, is a defect the tests must see), plus the small readers every test of these commands uses. Every id, name and number
// a test puts behind it is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';

export const CONTEXT = { aavid: '5550001', gfversion: '9.9.9.1' };
/** The clock of the tests: 2026-09-30 12:00 Beijing time. */
export const NOW = Date.parse('2026-09-30T12:00:00+08:00');

/**
 * A transport double. `handler(req, n)` answers each request: a plain object / string is a 200 answer, `{ __raw: {...} }` is the transport's own
 * result shape (a wall, an empty 200, a request that never left …), a thrown error is a lost connection. `context` is what the tab says
 * (null: the tab holds no account). `state.made` / `state.closed` count the transports of the run.
 */
export function fakeTransport(handler, context = CONTEXT) {
    const sent = [];
    const state = { made: 0, closed: 0 };
    return {
        sent, state,
        make: () => {
            state.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = await handler(req, sent.length);
                    if (out !== null && typeof out === 'object' && Object.hasOwn(out, '__raw')) return { signing: {}, responseURL: req.url, ...out.__raw };
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return context; },
                close() { state.closed += 1; },
            };
        },
    };
}

/** A handler result that is the transport's raw result (see fakeTransport). */
export const raw = (result) => ({ __raw: result });

/** `dy <argv>` through the real dispatch, with `commands` standing in for the modules under test (they need not be registered). */
export async function runWith(argv, fake, commands, { env = {}, now } = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, makeTransport: fake?.make, commands,
        ...(now === undefined ? {} : { now: () => now }),
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

export const queryOf = (req) => Object.fromEntries(new URL(req.url).searchParams);
export const pathOf = (req) => new URL(req.url).pathname;

/** Every transport that was made was closed — whatever the run ended with. */
export function assertClosed(fake, label = '') {
    assert.equal(fake.state.closed, fake.state.made, `every transport that was made was closed ${label}`.trim());
}

/** A usage error is refused before anything is opened or asked. */
export function assertRefusedEarly(r, fake, label = '') {
    assert.equal(r.code, 2, `${label}: exit code 2 (${r.err.slice(0, 200)})`);
    assert.equal(fake.state.made, 0, `${label}: no transport was made`);
    assert.equal(fake.sent.length, 0, `${label}: nothing was sent`);
}
