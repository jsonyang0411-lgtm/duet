// Helpers for the tests of reading pages a few at a time (src/paging.mjs readNumberedPages, src/read.mjs readList and the commands that offer --concurrency).
// Not a test file (no ".test." in the name): node --test test/*.test.mjs does not run it. Nothing here is a platform value; every row, id and total is made up.

/** Let the event loop go idle once: every promise reaction that can run has run. */
export const flush = () => new Promise((resolve) => setImmediate(resolve));

/** A small seeded generator (mulberry32): the same seed, the same run. */
export function seeded(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * A page reader that the test settles by hand. `readPage(page)` answers a promise that stays pending until `answer(page, value)` or `fail(page, error)`.
 * The gate keeps what the tests ask about: the order requests were started in (`started`), a log of starts and settlements (`log`), how many were in
 * flight (`inFlight`) and the most there ever were (`most`). A page asked for twice while it is still pending is a bug of the reader and throws at once.
 */
export function makeGate() {
    const pending = new Map();
    const started = [];
    const log = [];
    let inFlight = 0;
    let most = 0;
    const settle = (page, how, value) => {
        const request = pending.get(page);
        if (!request) throw new Error(`page ${page} is not pending (pending: ${[...pending.keys()].join(', ') || 'none'})`);
        pending.delete(page);
        inFlight -= 1;
        log.push(`${how} ${page}`);
        request[how === 'answer' ? 'resolve' : 'reject'](value);
    };
    return {
        started, log,
        get inFlight() { return inFlight; },
        get most() { return most; },
        get pendingPages() { return [...pending.keys()].sort((a, b) => a - b); },
        readPage(page) {
            if (pending.has(page)) throw new Error(`page ${page} was asked for again while its first request is still pending`);
            started.push(page);
            log.push(`start ${page}`);
            inFlight += 1;
            most = Math.max(most, inFlight);
            return new Promise((resolve, reject) => pending.set(page, { resolve, reject }));
        },
        answer: (page, value) => settle(page, 'answer', value),
        fail: (page, error) => settle(page, 'fail', error),
    };
}

/**
 * Run `reading` (a promise made over gate.readPage) to its end by settling the pending requests one at a time. Each round lets the event loop go idle,
 * then settles the page `choose(pendingPages, round)` names with `outcome(page)`: an Error fails the request, anything else answers it.
 * Resolves { value } or { error } (what the read ended with); rejects when the read waits for an answer that no request is pending for. A read whose consumer takes turns of the
 * event loop of its own (an `onPage` that awaits a write callback) is not waiting for nothing while it does: `patience` is how many idle turns are given before that is concluded (1 by default).
 */
export async function drive(gate, reading, { outcome, choose = (pages) => pages[0], patience = 1 }) {
    let result = null;
    reading.then((value) => { result = { value }; }, (error) => { result = { error }; });
    for (let round = 0; round < 100000; round += 1) {
        await flush();
        if (result !== null) return result;
        let pages = gate.pendingPages;
        for (let idle = 1; pages.length === 0 && idle < patience; idle += 1) {
            await flush();
            if (result !== null) return result;
            pages = gate.pendingPages;
        }
        if (pages.length === 0) throw new Error('the read waits and no request is pending');
        const page = choose(pages, round);
        const out = outcome(page);
        if (out instanceof Error) gate.fail(page, out);
        else gate.answer(page, out);
    }
    throw new Error('the read did not end in 100000 rounds');
}

/** A platform failure stand-in: the page it came from, and the exit code a real one would carry (76 for a wall, 77 for a login answer, 1 otherwise). */
export class PageFailure extends Error {
    constructor(page, exitCode = 1) {
        super(`page ${page} failed (exit ${exitCode})`);
        this.name = 'PageFailure';
        this.page = page;
        this.exitCode = exitCode;
    }
}

/** n made-up rows with ids from `from`. */
export const rows = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from + i }));

/**
 * Hold some of a stand-in transport's requests until the test lets them through. `make` is the stand-in's factory; `pageOf(req)` names the page a request asks for (or null for
 * a request that is answered at once: the account's start-up reads, a category tree). A held request waits on the gate (answer(page) lets it go, fail(page, error) makes it
 * throw) and is then answered by the wrapped transport as it always is: the gate decides WHEN a page answers, the stand-in decides WHAT.
 */
export function gateRequests(make, pageOf) {
    const gate = makeGate();
    return {
        gate,
        make: (...args) => {
            const inner = make(...args);
            const held = Object.create(inner);
            held.request = async (req, ...rest) => {
                const page = pageOf(req);
                if (page !== null) await gate.readPage(page);
                return inner.request(req, ...rest);
            };
            return held;
        },
    };
}
