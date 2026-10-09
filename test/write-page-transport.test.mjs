import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError, EXIT } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';
import { OUTCOME, WriteSendError, runWritePlan, sendWrite, writeAttempts, writeExit } from '../src/write-plan.mjs';
import { insideSend, writeTransport } from './write-helpers.mjs';
import { buildRequest } from '../src/request.mjs';

// The REAL page transport, with a stand-in for the debugging connection (nothing is opened, no browser is reached): what a write
// sees from it — a request that was answered, one the page refused before it started, one whose connection was lost after it
// started — in the result shapes transport.mjs and pageRequest() build. Every id and value here is made up.
const O = OUTCOME;
const SITE = SITES.fxg;
const URL_ = `${SITE.origin}/stock/probe/write`;
const request = () => buildRequest({ site: SITE, path: '/stock/probe/write', method: 'POST', body: { items: [{ id: '1', stock: 20 }, { id: '2', stock: 20 }] } });
const plans = () => [{ id: '1', current: '10', desired: '20' }, { id: '2', current: '10', desired: '20' }];
const answer = (body, extra = {}) => ({
    // what pageRequest's onload resolves, plus the `iframeXhrNative` it adds
    sent: true, status: 200, responseURL: URL_, contentType: 'application/json', text: JSON.stringify(body), headerNames: ['content-type'], iframeXhrNative: null, ...extra,
});

/** A page transport whose connection answers Runtime.evaluate (the request itself) with `evaluate(params)`. */
function pageWith(evaluate) {
    const lines = [];
    const evaluated = [];
    const t = writeTransport(new PageTransport({ site: SITE, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (l) => lines.push(l), note() {} }));
    t.conn = {
        on: () => () => {},
        close() {},
        async send(method, params) {
            if (method !== 'Runtime.evaluate') return {};
            evaluated.push(params.expression);
            return evaluate(params);
        },
    };
    return { t, lines, evaluated };
}
const value = (v) => ({ result: { value: v } });

/** runWritePlan over `t` (its own counter is looked at directly, not through the run); the read-back shows `observed` for every target. */
const runOver = (t, observed = '20') => runWritePlan({
    execute: true, plans: plans(),
    send: () => sendWrite(t, SITE, request()),
    verify: async (asked) => new Map(asked.map((p) => [p.id, observed])),
});
const outcomes = (r) => Object.fromEntries(r.items.map((it) => [it.targetId, it.outcome]));

test('answered: the page returns the platform\'s answer — the write is counted, labelled "write", attributed per target and read back', async () => {
    const { t, lines, evaluated } = pageWith(() => value(answer({ code: 0, msg: '', data: { list: [{ id: '1' }, { id: '2' }], errorCount: 0, errorDetails: [] } })));
    const r = await runOver(t);
    assert.deepEqual(outcomes(r), { 1: O.VERIFIED_SUCCESS, 2: O.VERIFIED_SUCCESS });
    assert.equal(r.platformWrites, 1);
    assert.equal(t.requests, 1);
    assert.equal(writeAttempts(t), 1);
    assert.equal(evaluated.length, 1, 'one request was handed to the page');
    assert.deepEqual(lines.map((l) => [l.transport, l.method, l.purpose, l.answered]), [['page', 'POST', 'write', true]]);
    // a per-target failure named in data.errorDetails, through the same transport
    const named = pageWith(() => value(answer({ code: 0, msg: '', data: { list: [{ id: '2' }], errorCount: 1, errorDetails: [{ id: '1', msg: 'no stock left' }] } })));
    const r2 = await runOver(named.t, '10');
    assert.equal(r2.items[0].outcome, O.FAILED);
    assert.match(r2.items[0].detail, /^no stock left/);
});

test('refused before it started: the page could not even make the request (sent:false) — FAILED, notSent, nothing counted, no write', async () => {
    const { t, lines } = pageWith(() => value({ sent: false, error: 'could not create the request: Failed to execute open on XMLHttpRequest', iframeXhrNative: null }));
    const r = await runOver(t);
    assert.deepEqual(outcomes(r), { 1: O.FAILED, 2: O.FAILED });
    assert.equal(r.items[0].notSent, true);
    assert.equal(r.platformWrites, 0);
    assert.equal(r.summary.wroteToPlatform, false);
    assert.equal(t.requests, 0, 'a request the page refused counts for nothing');
    assert.equal(writeAttempts(t), 1, 'sendWrite was still entered once');
    assert.deepEqual(lines, []);
    assert.equal(writeExit(r).exitCode, EXIT.FAILURE);
    // the transport cannot even reach a tab: it throws before anything was handed over (no outcomeUnknown), the count did not move
    const unreachable = writeTransport(new PageTransport({ site: SITE, endpoint: 'http://127.0.0.1:9', openIfMissing: false, note() {} }));
    const r2 = await runOver(unreachable);
    assert.deepEqual(outcomes(r2), { 1: O.FAILED, 2: O.FAILED });
    assert.equal(r2.items[0].notSent, true);
    assert.equal(r2.platformWrites, 0);
    assert.match(r2.items[0].detail, /CDP_UNREACHABLE/);
});

test('lost after it started: the connection to the page failed once the request was handed over — INDETERMINATE (counted), read back, never "not sent"', async () => {
    const { t, lines } = pageWith(() => { throw new DyError('CDP_CLOSED', 'the DevTools connection closed before Runtime.evaluate answered'); });
    const r = await runOver(t, '20');
    assert.deepEqual(outcomes(r), { 1: O.OBSERVED_DESIRED_STATE, 2: O.OBSERVED_DESIRED_STATE });
    assert.equal(r.items[0].notSent, undefined);
    assert.equal(r.platformWrites, 1);
    assert.equal(t.requests, 1, 'counted: it may have gone out');
    assert.deepEqual(lines.map((l) => [l.purpose, l.answered, l.status]), [['write', false, null]]);
    assert.equal(r.restore.length, 2);
    // the read-back that finds the old value leaves it INDETERMINATE
    const again = pageWith(() => { throw new DyError('CDP_TIMEOUT', 'Runtime.evaluate did not answer within 35000 ms', { timedOut: true }); });
    const r2 = await runOver(again.t, '10');
    assert.deepEqual(outcomes(r2), { 1: O.INDETERMINATE, 2: O.INDETERMINATE });
    // the page threw while running the request: the request may or may not have been made
    const threw = pageWith(() => ({ exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: something in the page\n    at x' } } }));
    const r3 = await runOver(threw.t, '20');
    assert.equal(r3.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.equal(threw.t.requests, 1);
    // ... and a page that returns nothing at all is a lost outcome too — counted, not "not sent"
    const empty = pageWith(() => ({ result: {} }));
    const r4 = await runOver(empty.t, '20');
    assert.equal(r4.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.equal(r4.items[0].notSent, undefined);
    assert.equal(empty.t.requests, 1);
    assert.equal(r4.platformWrites, 1);
});

test('the transport itself says a request that may have left is a lost outcome: the error carries outcomeUnknown and the request is counted', async () => {
    for (const [label, evaluate] of [
        ['a lost connection', () => { throw new DyError('CDP_CLOSED', 'closed'); }],
        ['a page that threw', () => ({ exceptionDetails: { text: 'Uncaught' } })],
        ['a page that returned nothing', () => ({ result: {} })],
    ]) {
        const { t } = pageWith(evaluate);
        await assert.rejects(t.request(request(), { timeoutMs: 1000 }), (err) => err.outcomeUnknown === true, label);
        assert.equal(t.requests, 1, label);
    }
    // a request the page refused to start is a result, not an error, and counts for nothing
    const refused = pageWith(() => value({ sent: false, error: 'no' }));
    const r = await refused.t.request(request(), { timeoutMs: 1000 });
    assert.equal(r.sent, false);
    assert.equal(refused.t.requests, 0);
});

test('a page result that does not say whether the request was sent (no `sent`, or one that is not a boolean) is counted and read as "unknown" — never as "not sent"', async () => {
    const shapes = [
        ['an empty array', () => value([])], ['an empty object', () => value({})], ['{status:200,text} with no sent', () => value({ status: 200, text: '{"code":0,"data":{}}', headerNames: [] })],
        ['sent: "yes"', () => value({ sent: 'yes', status: 200, text: '{"code":0,"data":{}}', headerNames: [] })], ['sent: 1', () => value({ sent: 1, status: 200, text: '{"code":0,"data":{}}', headerNames: [] })],
        ['sent: null', () => value({ sent: null, status: 200, text: '{"code":0,"data":{}}', headerNames: [] })], ['sent: 0', () => value({ sent: 0 })],
    ];
    for (const [label, evaluate] of shapes) {
        const { t, lines } = pageWith(evaluate);
        const r = await runOver(t, '20');
        assert.equal(r.items[0].outcome, O.OBSERVED_DESIRED_STATE, label);
        assert.equal(r.items[0].notSent, undefined, label);
        assert.equal(r.platformWrites, 1, label);
        assert.equal(t.requests, 1, `${label}: counted, it may have left`);
        assert.equal(lines.length, 1, `${label}: on the ledger`);
        assert.equal(r.restore.length, 2, label);
    }
    // only `sent: false` is "not sent", and then nothing is counted
    const { t, lines } = pageWith(() => value({ sent: false, error: 'the page could not start it' }));
    const r = await runOver(t);
    assert.equal(r.items[0].notSent, true);
    assert.equal(t.requests, 0);
    assert.deepEqual(lines, []);
});

test('the page reports the request as sent without an answer: a timeout, an abort and a network error are "unknown" (sent) — exactly the shapes pageRequest builds', async () => {
    for (const [label, result] of [['a timeout', { sent: true, timedOut: true }], ['an abort', { sent: true, aborted: true }]]) {
        const { t } = pageWith(() => value({ ...result, iframeXhrNative: null }));
        const e = await insideSend(() => sendWrite(t, SITE, request())).then(() => null, (x) => x);
        assert.ok(e instanceof WriteSendError, label);
        assert.equal(e.kind, 'unknown', label);
        assert.equal(e.sent, true, label);
        assert.equal(t.requests, 1, label);
    }
    const wall = pageWith(() => value(answer({}, { status: 429 })));
    const e = await insideSend(() => sendWrite(wall.t, SITE, request())).then(() => null, (x) => x);
    assert.equal(e.kind, 'stopped');
    assert.equal(e.stop, 'wall');
    const login = pageWith(() => value(answer({ code: 10008, msg: '登录信息已失效，请重新登录~' })));
    const l = await insideSend(() => sendWrite(login.t, SITE, request())).then(() => null, (x) => x);
    assert.equal(l.kind, 'stopped');
    assert.equal(l.stop, 'login');
});

/** A page transport whose connection can be closed by the browser and tells the transport what the network saw while the page evaluated. */
function pageWithEvents(evaluate, { closed = false } = {}) {
    const handlers = new Map();
    const lines = [];
    const t = writeTransport(new PageTransport({ site: SITE, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (l) => lines.push(l), note() {} }));
    const conn = {
        closed,
        on: (name, fn) => { handlers.set(name, fn); return () => handlers.delete(name); },
        close() {},
        emit: (name, p) => handlers.get(name)?.(p),
        async send(method, params) {
            if (method !== 'Runtime.evaluate') return {};
            return evaluate(params, conn);
        },
    };
    t.conn = conn;
    return { t, lines, conn };
}
const seenOnTheWire = (conn, url = URL_) => conn.emit('Network.requestWillBeSent', { requestId: 'R1', request: { url, method: 'POST', headers: { 'content-type': 'x' } } });

test('a connection the browser already closed: nothing was handed over, so nothing is counted and the write is "not sent" — with proof, not INDETERMINATE', async () => {
    const { t, lines } = pageWithEvents(() => { throw new Error('the page must not be asked'); }, { closed: true });
    await assert.rejects(t.request(request(), { timeoutMs: 1000 }), (err) => err.code === 'CDP_CLOSED' && err.outcomeUnknown === undefined && /nothing was sent/.test(err.message));
    assert.equal(t.requests, 0);
    const r = await runOver(t);
    assert.equal(r.items[0].outcome, O.FAILED);
    assert.equal(r.items[0].notSent, true);
    assert.equal(r.platformWrites, 0);
    assert.deepEqual(lines, []);
    // a connection that is open is not affected; one that closes DURING the request is a lost outcome, as before
    const open = pageWithEvents(() => value(answer({ code: 0, msg: '', data: {} })));
    assert.equal((await open.t.request(request(), { timeoutMs: 1000 })).sent, true);
    const during = pageWithEvents(() => { throw new DyError('CDP_CLOSED', 'closed'); });
    await assert.rejects(during.t.request(request(), { timeoutMs: 1000 }), (err) => err.outcomeUnknown === true);
    assert.equal(during.t.requests, 1);
});

test('the page says it did not start the request but the network saw it go: it may have left — counted, unknown, never "not sent"', async () => {
    const contradicted = pageWithEvents((params, conn) => { seenOnTheWire(conn); return value({ sent: false, error: 'send failed after dispatch' }); });
    const raw = await contradicted.t.request(request(), { timeoutMs: 1000 });
    assert.equal(raw.sent, true);
    assert.equal(raw.networkError, true);
    assert.match(raw.contradictedNotSent, /the page reported sent:false, but the DevTools network events show the request/);
    assert.equal(contradicted.t.requests, 1);
    assert.equal(contradicted.lines.length, 1);
    const again = pageWithEvents((params, conn) => { seenOnTheWire(conn); return value({ sent: false, error: 'send failed after dispatch' }); });
    const r = await runOver(again.t, '20');
    assert.equal(r.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.equal(r.items[0].notSent, undefined);
    assert.equal(r.platformWrites, 1);
    assert.equal(r.restore.length, 2);
    // the page answered and the network saw the request, as it always does: an ordinary answer, not touched
    const normal = pageWithEvents((params, conn) => { seenOnTheWire(conn); return value(answer({ code: 0, msg: '', data: {} })); });
    const nr = await normal.t.request(request(), { timeoutMs: 1000 });
    assert.equal(nr.sent, true);
    assert.equal(nr.networkError, undefined);
    assert.equal(nr.contradictedNotSent, undefined);
    assert.equal(nr.signing.observed, true);
    assert.equal(nr.status, 200);
    // sent:false and the network saw a DIFFERENT request (another URL): nothing contradicts the page
    const other = pageWithEvents((params, conn) => { seenOnTheWire(conn, `${SITE.origin}/other/path`); return value({ sent: false, error: 'the page could not start it' }); });
    const o = await other.t.request(request(), { timeoutMs: 1000 });
    assert.equal(o.sent, false);
    assert.equal(other.t.requests, 0);
    // sent:false and the network saw nothing: the page's word stands
    const none = pageWithEvents(() => value({ sent: false, error: 'the page could not start it' }));
    assert.equal((await none.t.request(request(), { timeoutMs: 1000 })).sent, false);
    assert.equal(none.t.requests, 0);
});

test('requests in flight together share the network capture: the one that finishes first does not turn it off for the others — on once, off once, when the last is done (G-12c)', async () => {
    const t = new PageTransport({ site: SITE, endpoint: 'http://127.0.0.1:9', openIfMissing: false, note() {} });
    const listeners = new Map();
    const sent = [];
    const gates = [];
    const emit = (name, p) => { for (const fn of listeners.get(name) ?? []) fn(p); };
    t.conn = {
        closed: false,
        on(name, fn) { const set = listeners.get(name) ?? new Set(); set.add(fn); listeners.set(name, set); return () => set.delete(fn); },
        close() {},
        async send(method) {
            sent.push(method);
            if (method !== 'Runtime.evaluate') return {};
            await new Promise((resolve) => gates.push(resolve));
            return value(answer({ code: 0, msg: '', data: {} }));
        },
    };
    const get = (path) => buildRequest({ site: SITE, path });
    const first = t.request(get('/first'));
    const second = t.request(get('/second'));
    const waitFor = async (condition) => { const end = Date.now() + 5000; while (!condition() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 5)); };
    await waitFor(() => gates.length === 2);
    assert.equal(gates.length, 2, 'both requests were handed to the page');
    assert.equal(sent.filter((m) => m === 'Network.enable').length, 1, 'the capture was turned on once, for both');
    gates[0]();
    await first;
    assert.equal(sent.includes('Network.disable'), false, 'the second request is still in flight: the capture stays on for it');
    // what the network shows of the second request after the first is over is still seen
    emit('Network.requestWillBeSent', { requestId: 'R2', request: { url: `${SITE.origin}/second`, method: 'GET', headers: { 'x-a': '1' } } });
    gates[1]();
    const r2 = await second;
    assert.equal(r2.signing.observed, true, 'the second request was still watched');
    assert.deepEqual(sent.filter((m) => m.startsWith('Network.')), ['Network.enable', 'Network.disable'], 'off once, when the last one was done');
    // and a request after that turns it on again
    const third = t.request(get('/third'));
    await waitFor(() => gates.length === 3);
    gates[2]();
    await third;
    assert.deepEqual(sent.filter((m) => m.startsWith('Network.')), ['Network.enable', 'Network.disable', 'Network.enable', 'Network.disable']);
    // a capture that cannot be turned on is said once and does not stop the requests; the next one tries again
    const notes = [];
    const broken = new PageTransport({ site: SITE, endpoint: 'http://127.0.0.1:9', openIfMissing: false, note: (m) => notes.push(m) });
    let enables = 0;
    broken.conn = {
        closed: false, on: () => () => {}, close() {},
        async send(method) {
            if (method === 'Network.enable') { enables += 1; if (enables === 1) throw new Error('no network domain'); return {}; }
            if (method === 'Runtime.evaluate') return value(answer({ code: 0, msg: '', data: {} }));
            return {};
        },
    };
    const off = await broken.request(get('/x'));
    assert.deepEqual(off.signing, { observed: false, captureOff: true });
    assert.equal(notes.length, 1);
    const on = await broken.request(get('/x'));
    assert.equal(on.signing.observed, false);
    assert.equal(on.signing.captureOff, undefined, 'the second request turned it on');
    assert.equal(enables, 2);
});
