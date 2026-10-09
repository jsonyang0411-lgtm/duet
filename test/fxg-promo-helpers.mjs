// Shared helpers for the w4-fx read-command tests (满减, 单品直降 / 限时限量购, 优惠券, the other product tabs, the warehouse list). Not a test file (no ".test." in the name):
// node --test test/*.test.mjs does not run it. Every id, name, number and text the tests build with these is made up.

import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { fakeFetch } from './http-helpers.mjs';

/**
 * A page-transport stand-in: answers from a handler (with the HTTP status given) and records what was asked; `made` counts the transports created and `closed` the ones closed, so a
 * leaked transport or a usage error that got as far as making one is visible.
 */
export function fakeTransport(handler, { status = 200 } = {}) {
    const sent = [];
    const fake = {
        sent,
        made: 0,
        closed: 0,
        make: () => {
            fake.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: typeof status === 'function' ? status(req, sent.length) : status, text, responseURL: req.url, signing: {} };
                },
                close() { fake.closed += 1; },
            };
        },
    };
    return fake;
}

/** Run the CLI over a stand-in with the commands under test (they are not registered in src/cli.mjs yet). Every transport that was made must have been closed. */
export async function runWith(commands, argv, fake, { env = {} } = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, makeTransport: fake?.make, commands,
    });
    if (fake) assert.equal(fake.closed, fake.made, `${argv.join(' ')}: every transport that was made was closed`);
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

export const neverSent = () => fakeTransport(() => { throw new Error('must not send'); });

/** A usage error stops before anything else happens: nothing sent, and no transport made (so none opened, none left open). */
export function assertUntouched(fake, label) {
    assert.equal(fake.sent.length, 0, `${label}: nothing was sent`);
    assert.equal(fake.made, 0, `${label}: no transport was made (usage errors come before makeTransport)`);
    assert.equal(fake.closed, 0, `${label}: and none was closed`);
}

export const pathOf = (req) => new URL(req.url).pathname;
export const queryPairs = (req) => [...new URL(req.url).searchParams];

export const LOGIN = { code: 10008, msg: '登录信息已失效，请重新登录~' };

/** The anti-forgery token step of the HTTP transport, then `answer` for the request itself. */
export const tokenOr = (answer) => ({ url }) => (url.pathname === '/getSecsdkCsrfToken'
    ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
    : answer);
export const emptyOk = () => fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken'
    ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
    : new Response('', { status: 200 })));

/**
 * The paths every read command must take the same way: a result, a changed answer, a platform error, a login answer (77) and a wall (76) — each one request, no retry, the transport
 * closed. `ok` is an answer the command accepts; `changed` one it must refuse as SCHEMA_MISMATCH.
 */
export async function assertCommonPaths(commands, argv, ok, changed = { code: 0, msg: '' }) {
    for (const [label, handler, status, code] of [
        ['a result', () => ok, 200, 0],
        ['a changed answer', () => changed, 200, 1],
        ['a platform error', () => ({ code: 500, msg: '测试错误', st: 500 }), 200, 1],
        ['a login answer', () => LOGIN, 200, 77],
        ['a wall', () => ok, 429, 76],
    ]) {
        const fake = fakeTransport(handler, { status });
        const r = await runWith(commands, argv, fake);
        assert.equal(r.code, code, `${argv.join(' ')} / ${label}: ${r.err}`);
        assert.equal(fake.made, 1, `${label}: one transport was made`);
        assert.equal(fake.sent.length, 1, `${label}: one request, no retry`);
        if (code === 1 && label === 'a changed answer') assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        if (label === 'a platform error') assert.match(r.err, /\[PLATFORM_ERROR\].*测试错误/, label);
        if (code !== 0) assert.equal(r.out, '', `${label}: no result is printed`);
    }
}
