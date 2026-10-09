// Shared helpers for the 抖店 staged-write and reader tests. Not a test file (no ".test." in the name): node --test test/*.test.mjs does
// not run it. Every id, name, number and text here is made up.
//
// The platform is a stand-in that lives BEHIND the real PageTransport: a fake DevTools connection answers Runtime.evaluate, so the
// transport's own bookkeeping (request counting, the ledger, outcomeUnknown, the result shapes) is the real one. The fake reads
// the request the page would have made out of the evaluated expression, so a test sees exactly what the command sent.

import { DyError } from '../src/errors.mjs';
import { main } from '../src/cli.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';

export const SHOP = '9100000000000001';
export const OTHER_SHOP = '9100000000000002';
const SITE = SITES.fxg;

/** The request the page transport was asked to make, from the expression it evaluated. */
export function payloadOf(expression) {
    const at = expression.lastIndexOf(')({"method"');
    if (at < 0) throw new Error('not a pageRequest expression');
    return JSON.parse(expression.slice(at + 2, -1));
}

/** Decode an application/x-www-form-urlencoded body into [key, value] pairs, in order. */
export const formPairs = (body) => [...new URLSearchParams(body)];

/**
 * pageRequest's result for an answered request. `logId` (optional) is the x-tt-logid response header's value: today's transports do not put
 * it in their result (shared change request S1 of the fx-stock handoff), so only the tests of a command that reads it pass one.
 */
export function answered(url, body, { status = 200, text, logId } = {}) {
    return {
        sent: true, status, responseURL: url, contentType: 'application/json', text: text ?? JSON.stringify(body), headerNames: ['content-type'], iframeXhrNative: null,
        ...(logId !== undefined ? { logId } : {}),
    };
}

export const LOGIN_ANSWER = { code: 10008, msg: '登录信息已失效，请重新登录~' };

/**
 * A fake platform. `handle({ url, method, headers, body, payload })` answers one request with a pageRequest-shaped result (or
 * throws to lose the connection). `requests` lists every request in order. `transport()` makes a real PageTransport over it,
 * counted in `made` and `closed`.
 */
export function makePlatform(handle) {
    const requests = [];
    const ledger = [];
    const platform = {
        requests, ledger, made: 0, closed: 0,
        /** requests that are not GET (a write, or a POST read): method and path */
        get posts() { return requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${new URL(r.url).pathname}`); },
        transport() {
            platform.made += 1;
            const t = new PageTransport({ site: SITE, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (l) => ledger.push(l), note() {} });
            t.conn = {
                on: () => () => {},
                close() {},
                async send(method, params) {
                    if (method !== 'Runtime.evaluate') return {};
                    const payload = payloadOf(params.expression);
                    const record = { method: payload.method, url: payload.url, headers: payload.headers, body: payload.body };
                    requests.push(record);
                    const value = await handle({ ...record, url: new URL(payload.url), payload });
                    return { result: { value } };
                },
            };
            const close = t.close.bind(t);
            t.close = () => { platform.closed += 1; close(); };
            return t;
        },
    };
    return platform;
}

/** Run the CLI over a platform; `commands` is the io.commands hook (the staged commands are not registered). */
export async function runCli(argv, platform, commands, { env = {}, now = () => 1790000000000 } = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
        env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', ...env }, makeTransport: () => platform.transport(), commands, now,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

/** The identity answer of the fake platform (the identity precheck asks the shop-info endpoint). */
export const identityAnswer = (url, shop = SHOP) => answered(url.href, { code: 0, msg: '', data: { shopId: shop } });

/** A pageRequest result for a request the page refused to start. */
export const refusedBeforeStart = { sent: false, error: 'could not create the request: Failed to execute open on XMLHttpRequest', iframeXhrNative: null };

/** Lose the connection to the page after the request was handed over. */
export function loseConnection() {
    throw new DyError('CDP_CLOSED', 'the DevTools connection closed before Runtime.evaluate answered');
}
