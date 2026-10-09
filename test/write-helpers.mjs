// Helpers the write tests share. Not a test file (no ".test." in the name): node --test test/*.test.mjs does not run it.
// Everything here is made up: ids, values, platform words.

import { SITES } from '../src/sites.mjs';
import { recordDirectRequests, runWritePlan, sendWrite } from '../src/write-plan.mjs';
import { declareInvocation } from '../src/write-transports.mjs';

export const WRITE_URL = 'https://fxg.jinritemai.com/stock/update';
export const WRITE_REQUEST = { method: 'POST', url: WRITE_URL, headers: [], body: '{}', bodyType: 'json' };

/** A transport result for the business answer `body` (HTTP 200 unless `extra` says otherwise). */
export const transportAnswer = (body, extra = {}) => ({ sent: true, status: 200, text: JSON.stringify(body), responseURL: WRITE_URL, headerNames: [], redirect: null, ...extra });

/**
 * What a real send() hands back: the answer sendWrite gives for a business success whose own `data` is `data` (anything the platform puts
 * beside it in `beside`). Call it from inside send(): a write request is only ever made there, and the run only takes for the platform's
 * answer what sendWrite itself returned.
 */
export function platformAnswer(data = {}, beside = {}, site = SITES.fxg) {
    const t = writeTransport({ kind: 'fake', requests: 0, async request() { t.requests += 1; return transportAnswer({ code: 0, msg: '', ...beside, data }); } });
    return sendWrite(t, site, WRITE_REQUEST);
}

/**
 * A hand-made ctx as a dispatch makes it: main() declares the command line's `--execute` against the ctx it hands a command (write-transports.mjs declareInvocation), and
 * makeWriteTransport takes the brand of its transport from that record, refusing a ctx without one. A test that builds the ctx of a command itself says what the command line
 * said — `opts.execute === true`, or `execute` for a bare call — the way the dispatcher does. Returns the ctx.
 */
export const dispatched = (ctx, opts) => {
    declareInvocation(ctx, { execute: opts?.execute === true });
    return ctx;
};

/**
 * A stand-in transport as a write goes through one: under the record of the run and marked a write transport (what makeWriteTransport does to the transport of a
 * command), so that sendWrite takes it. Only what makeWriteTransport adds for a real command is left out: `independent` (the run holds a real command's re-reads and
 * read-back to having asked the platform through it), which is what the tests of the base that want it say, by going through makeWriteTransport themselves.
 */
export const writeTransport = (t, options = {}) => recordDirectRequests(t, { execute: true, independent: false, ...options });

/**
 * Runs `fn` as the send() of a real run — a write request is only ever made there — and gives back what `fn` gave back, or throws what it
 * threw. For the tests of sendWrite itself; the run around it (one target, nothing read back) is of no interest to them.
 */
export async function insideSend(fn) {
    let out;
    let threw = false;
    await runWritePlan({
        execute: true, plans: [{ id: '1', current: '10', desired: '20' }],
        send: async () => {
            try { out = await fn(); } catch (err) { threw = true; out = err; }
            return out;
        },
    });
    if (threw) throw out;
    return out;
}

/**
 * A read-back the way a command makes one: it asks the platform through the transport (a GET), then hands back what it read (`rows(asked)`, by
 * default the requested value 20 for every target). A run that wires its transport (`attempts: () => writeAttempts(t)`, or `transport: t`)
 * is asking for exactly this to be true of its verify(): a read-back that asked nothing is not used.
 */
export const readThrough = (t, rows = (asked) => new Map(asked.map((p) => [p.id, '20']))) => async (asked) => {
    await t.request({ method: 'GET', url: WRITE_URL, headers: [], body: null, bodyType: null }, { purpose: 'request' });
    return rows(asked);
};

/**
 * A transport stand-in that answers from a script, one entry per request (`'throw'` throws), and — like the real ones — counts a request in
 * `requests` only when it left (`sent !== false`). Reads (GET) go through it too and are counted, so a read-back that goes through it moves
 * the count, exactly as it does on a real transport.
 */
export function scriptedTransport(script, extra = {}) {
    const t = {
        kind: 'fake', requests: 0, received: 0, calls: [],
        async request(req, options) {
            t.calls.push({ req, options });
            const r = script[Math.min(t.received, script.length - 1)];
            t.received += 1;
            if (r === 'throw') throw new Error('no tab');
            if (r.sent !== false) t.requests += 1;
            return r;
        },
        ...extra,
    };
    return writeTransport(t);
}
