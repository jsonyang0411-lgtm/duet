import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SITES } from '../src/sites.mjs';
import { finishWrite, makeWriteTransport } from '../src/write-command.mjs';
import { OUTCOME as O, recordDirectRequests, runWritePlan, sendWrite, writeAttempts, writeExit } from '../src/write-plan.mjs';
import { WRITE_REQUEST, WRITE_URL, dispatched } from './write-helpers.mjs';

// The runtime marker behind the write base (G4-01, F-02, F-04): a write goes only through a transport makeWriteTransport made for an invocation started
// with --execute, and a run that never named its transport is still held to "the read-back and the re-read before the write asked the platform through
// the transport the write went through" — whatever the module wired and whatever its source text looks like. Everything is made up: a stand-in platform
// behind the transport of a command, reached through the same hook the command tests use.

const SITE = SITES.fxg;
const plan = (over = {}) => ({ id: '1', current: '10', desired: '20', ...over });
const GET = { method: 'GET', url: 'https://fxg.jinritemai.com/stock/read', headers: [], body: null, bodyType: null };
const answer = (body) => ({ sent: true, status: 200, text: JSON.stringify(body), responseURL: undefined, headerNames: [], redirect: null });

/** A platform with one stock value: it accepts every write (`applies: false`: and ignores it) and answers reads with what it holds. */
function platform({ stock = '10', applies = false, readsLeave = true } = {}) {
    const state = { stock, writes: 0, reads: 0 };
    const t = {
        kind: 'fake', site: SITE, requests: 0, calls: [],
        async request(req, options) {
            t.calls.push({ method: req.method, purpose: options?.purpose });
            const url = req.url;
            if (req.method === 'GET' && !readsLeave) return { sent: false, error: 'the request could not be made (refused locally)' }; // never handed to the network: not counted
            t.requests += 1;
            if (req.method === 'GET') {
                state.reads += 1;
                return { ...answer({ code: 0, msg: '', data: { stock: state.stock } }), responseURL: url };
            }
            state.writes += 1;
            if (applies) state.stock = '20';
            return { ...answer({ code: 0, msg: '', data: { list: [{ id: '1' }], errorCount: 0, errorDetails: [] } }), responseURL: WRITE_URL };
        },
        close() {},
    };
    return { t, state };
}

/**
 * The transport of a command, as a command gets it: from makeWriteTransport (the hook is the command tests' stand-in for the page), with the ctx of a dispatch for `opts`
 * (the dispatcher's record of the command line is what says whether it is a transport for --execute: R4R-01).
 */
const commandTransport = (fake, opts = { execute: true }) => makeWriteTransport(SITE, opts, dispatched({ env: {}, note() {}, command: 'fxg probe', transports: [], makeTransport: () => fake }, opts));

const stubVerify = async (asked) => new Map(asked.map((p) => [p.id, '20']));
const honestVerify = (t) => async (asked) => { await t.request(GET, { purpose: 'request' }); return new Map(asked.map((p) => [p.id, '20'])); };

// ---- a transport put under the record with no word about what it is for is held to the most (G4-01, F-02) ------------------------------------------------

test('G4-01 / F-02: recordDirectRequests(t, { execute: true }) with nothing said about the read-back makes a write transport like a command\'s own — independent — so the wiring pattern of the review (wrap, name nothing) gets no VERIFIED from a stub read-back nor a write over a value a cached re-read missed; only a caller that says `independent: false` gets the lax one (a bare call is for a preview: R4R-01, see write-invocation.test.mjs)', async () => {
    // a stub read-back that hands the desired value back
    const stub = platform({ applies: false });
    assert.equal(recordDirectRequests(stub.t, { execute: true }), stub.t);
    const run = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(stub.t, SITE, WRITE_REQUEST), verify: stubVerify });
    assert.equal(stub.state.writes, 1);
    assert.equal(stub.state.stock, '10');
    assert.equal(run.items[0].outcome, O.ACCEPTED_UNVERIFIED, run.items[0].detail);
    assert.match(run.anomalies.join(), /the read-back made no request to the platform/);
    // a conflictCheck that answers from memory while the platform moved
    const moved = platform({ stock: '33', applies: true });
    recordDirectRequests(moved.t, { execute: true });
    const cached = plan({ approvedCurrent: '10', conflictCheck: async () => '10' });
    const r2 = await runWritePlan({ execute: true, plans: [cached], send: () => sendWrite(moved.t, SITE, WRITE_REQUEST), verify: honestVerify(moved.t) });
    assert.equal(moved.state.writes, 0, 'nothing was written over the 33');
    assert.equal(r2.items[0].notSent, true);
    // it is also a transport for --execute: the same wrapper is not one for a preview run's transport, and sendWrite from a run that is a preview never happens
    const honest = platform({ applies: true });
    recordDirectRequests(honest.t, { execute: true });
    const r3 = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(honest.t, SITE, WRITE_REQUEST), verify: honestVerify(honest.t) });
    assert.equal(r3.items[0].outcome, O.VERIFIED_SUCCESS, 'an honest read-back through it is believed');
    // what the base tests say about their stand-ins: no claim about the read-back
    const lax = platform({ applies: false });
    recordDirectRequests(lax.t, { execute: true, independent: false });
    recordDirectRequests(lax.t); // wrapping it again with no word about what it is for keeps what it is: a transport already under the record is not upgraded by a bare call
    const r4 = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(lax.t, SITE, WRITE_REQUEST), verify: stubVerify });
    assert.equal(r4.items[0].outcome, O.VERIFIED_SUCCESS, 'nothing is claimed for a stand-in that said so');
    assert.deepEqual(r4.anomalies, []);
});

// ---- a read-back that asked the platform nothing is not a read-back, also when the run never said which transport it reads through ----------------------

test('G4-01 / F-02: a command whose run names no transport — or one that wires a counter that names none — still gets no VERIFIED from a verify() that asked the platform nothing', async () => {
    const wirings = {
        'nothing wired': () => ({}),
        'attempts: () => t.requests (a count, not a transport)': (t) => ({ attempts: () => t.requests }),
        'attempts: () => 0 (a dead counter)': () => ({ attempts: () => 0 }),
        'attempts: () => writeAttempts(t)': (t) => ({ attempts: () => writeAttempts(t) }),
        'transport: t': (t) => ({ transport: t }),
    };
    for (const [label, wire] of Object.entries(wirings)) {
        const { t: fake, state } = platform({ applies: false });
        const t = await commandTransport(fake);
        const run = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(t, SITE, WRITE_REQUEST), verify: stubVerify, ...wire(t) });
        assert.equal(state.writes, 1, `${label}: one write reached the platform`);
        assert.equal(state.reads, 0, `${label}: and the stub read nothing`);
        assert.equal(state.stock, '10', `${label}: the platform accepted the write and did not apply it`);
        assert.equal(run.items[0].outcome, O.ACCEPTED_UNVERIFIED, `${label}: the echoed value is not a read-back: ${run.items[0].detail}`);
        assert.notEqual(run.items[0].outcome, O.VERIFIED_SUCCESS, label);
        assert.match(run.anomalies.join(), /the read-back made no request to the platform/, `${label}: and the run says so`);
        assert.equal(writeExit(run).exitCode, 1, label);
    }
});

test('G4-01 / F-02: an honest read-back through the same transport is used however the run is wired; a read-back through it that shows the old value is the old value', async () => {
    for (const wire of [() => ({}), (t) => ({ attempts: () => t.requests }), (t) => ({ attempts: () => writeAttempts(t) }), (t) => ({ transport: t })]) {
        const { t: fake } = platform({ applies: true });
        const t = await commandTransport(fake);
        const run = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(t, SITE, WRITE_REQUEST), verify: honestVerify(t), ...wire(t) });
        assert.equal(run.items[0].outcome, O.VERIFIED_SUCCESS, run.items[0].detail);
        assert.deepEqual(run.anomalies, []);
        assert.equal(writeExit(run).exitCode, 0);
    }
    const { t: fake, state } = platform({ applies: false });
    const t = await commandTransport(fake);
    const run = await runWritePlan({
        execute: true, plans: [plan()], send: () => sendWrite(t, SITE, WRITE_REQUEST),
        verify: async (asked) => { const r = await t.request(GET); return new Map(asked.map((p) => [p.id, JSON.parse(r.text).data.stock])); },
    });
    assert.equal(state.stock, '10');
    assert.equal(run.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(run.items[0].detail, /still shows the previous value/);
});

// ---- the re-read before the write asked the platform through the transport the write goes through --------------------------------------------------------

test('F-02: an unwired run whose conflictCheck answers from memory does not write over a value that moved after the approval — the write is refused before anything is sent', async () => {
    const wirings = {
        'nothing wired': () => ({}),
        'attempts: () => t.requests': (t) => ({ attempts: () => t.requests }),
        'attempts: () => 0': () => ({ attempts: () => 0 }),
    };
    for (const [label, wire] of Object.entries(wirings)) {
        const { t: fake, state } = platform({ stock: '33', applies: true }); // the platform moved from the approved 10 to 33 after the plan was read
        const t = await commandTransport(fake);
        const cached = plan({ approvedCurrent: '10', conflictCheck: async () => '10' });
        const run = await runWritePlan({ execute: true, plans: [cached], send: () => sendWrite(t, SITE, WRITE_REQUEST), verify: honestVerify(t), ...wire(t) });
        assert.equal(state.writes, 0, `${label}: nothing was written over the 33`);
        assert.equal(state.stock, '33', label);
        assert.equal(run.platformWrites, 0, label);
        assert.equal(run.items[0].outcome, O.FAILED, label);
        assert.equal(run.items[0].notSent, true, label);
        assert.match(run.items[0].detail, /re-read immediately before writing.*(made no request|did not go through)/, label);
        assert.equal(writeExit(run).exitCode, 1, label);
    }
});

test('F-02: a conflictCheck that really reads through the transport is believed, unwired or not: the drift is STATE_CONFLICT, the unmoved value is written and verified; wired runs keep their STATE_CONFLICT for a cached re-read', async () => {
    const reading = (t) => async () => JSON.parse((await t.request(GET)).text).data.stock;
    for (const wire of [() => ({}), (t) => ({ attempts: () => t.requests })]) {
        const moved = platform({ stock: '33', applies: true });
        const t1 = await commandTransport(moved.t);
        const a = await runWritePlan({ execute: true, plans: [plan({ approvedCurrent: '10', conflictCheck: reading(t1) })], send: () => sendWrite(t1, SITE, WRITE_REQUEST), verify: honestVerify(t1), ...wire(t1) });
        assert.equal(a.items[0].outcome, O.STATE_CONFLICT);
        assert.match(a.items[0].detail, /state changed after approval \(approved 10, now 33\)/);
        assert.equal(moved.state.writes, 0);
        const still = platform({ stock: '10', applies: true });
        const t2 = await commandTransport(still.t);
        const b = await runWritePlan({ execute: true, plans: [plan({ approvedCurrent: '10', conflictCheck: reading(t2) })], send: () => sendWrite(t2, SITE, WRITE_REQUEST), verify: honestVerify(t2), ...wire(t2) });
        assert.equal(b.items[0].outcome, O.VERIFIED_SUCCESS, b.items[0].detail);
        assert.equal(still.state.writes, 1);
    }
    // wired: the cached re-read is STATE_CONFLICT before the send (what it always was)
    for (const wire of [(t) => ({ attempts: () => writeAttempts(t) }), (t) => ({ transport: t })]) {
        const { t: fake, state } = platform({ stock: '33', applies: true });
        const t = await commandTransport(fake);
        const run = await runWritePlan({ execute: true, plans: [plan({ approvedCurrent: '10', conflictCheck: async () => '10' })], send: () => sendWrite(t, SITE, WRITE_REQUEST), ...wire(t) });
        assert.equal(run.items[0].outcome, O.STATE_CONFLICT);
        assert.match(run.items[0].detail, /the re-read immediately before writing made no request to the platform/);
        assert.equal(state.writes, 0);
    }
    // a target with no baseline of its own needs no re-read: a cached one for ANOTHER target does not stop it
    const { t: fake, state } = platform({ stock: '10', applies: true });
    const t = await commandTransport(fake);
    const run = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(t, SITE, WRITE_REQUEST), verify: honestVerify(t) });
    assert.equal(run.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.equal(state.writes, 1);
});

test('F-02: a re-read the transport never handed to the network is no re-read: a conflictCheck whose request was refused locally and answered from memory does not clear the write', async () => {
    const { t: fake, state } = platform({ stock: '33', applies: true, readsLeave: false });
    const t = await commandTransport(fake);
    const cached = plan({ approvedCurrent: '10', conflictCheck: async () => { await t.request(GET); return '10'; } });
    const run = await runWritePlan({ execute: true, plans: [cached], send: () => sendWrite(t, SITE, WRITE_REQUEST), verify: honestVerify(t) });
    assert.equal(state.writes, 0);
    assert.equal(run.items[0].notSent, true);
    assert.match(run.items[0].detail, /re-read immediately before writing/);
});

test('F-02: a transport the run names is held to its re-reads before the send (STATE_CONFLICT, not the refusal at the send), and a re-read through the named transport is believed even when the write goes through another', async () => {
    const reader = platform({ stock: '10', applies: false });
    const writer = platform({ stock: '10', applies: true });
    const readT = await commandTransport(reader.t);
    const writeT = await commandTransport(writer.t);
    const reading = async () => JSON.parse((await readT.request(GET)).text).data.stock;
    const run = await runWritePlan({
        execute: true, plans: [plan({ approvedCurrent: '10', conflictCheck: reading })], transport: readT,
        send: () => sendWrite(writeT, SITE, WRITE_REQUEST), verify: honestVerify(writeT),
    });
    assert.equal(writer.state.writes, 1, 'the named transport asked: the re-read is believed');
    assert.equal(run.items[0].outcome, O.VERIFIED_SUCCESS, run.items[0].detail);
    // named, and the re-read answered from memory: refused before the send, as STATE_CONFLICT
    const cachedRun = await runWritePlan({
        execute: true, plans: [plan({ approvedCurrent: '10', conflictCheck: async () => '10' })], transport: readT,
        send: () => sendWrite(writeT, SITE, WRITE_REQUEST),
    });
    assert.equal(cachedRun.items[0].outcome, O.STATE_CONFLICT);
    assert.equal(writer.state.writes, 1, 'nothing more was written');
});

// ---- a write goes only through a transport makeWriteTransport made, for an invocation that was given --execute ----------------------------------------------

test('F-04: sendWrite refuses, as proven not sent, a transport that is not a write transport — a module that made one of its own, or that set the flag by hand, writes nothing', async () => {
    const raw = platform().t; // what a module gets by making a transport of its own
    const forged = platform().t;
    forged.directRequestsRecorded = true; // the old, forgeable flag
    const bare = { kind: 'fake', site: SITE, requests: 0, calls: [], async request() { bare.requests += 1; bare.calls.push(1); return answer({ code: 0, data: {} }); } };
    for (const [label, t] of [['a transport of its own', raw], ['one that carries the old flag by hand', forged], ['a bare stand-in', bare]]) {
        const run = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(t, SITE, WRITE_REQUEST), verify: stubVerify });
        assert.equal(t.calls.length, 0, `${label}: the transport was not asked`);
        assert.equal(run.platformWrites, 0, label);
        assert.equal(run.items[0].outcome, O.FAILED, label);
        assert.equal(run.items[0].notSent, true, label);
        assert.match(run.items[0].detail, /not a write transport/, label);
        assert.equal(writeExit(run).exitCode, 1, label);
    }
    // the old flag decides nothing either way: putting that same transport under the record makes it a write transport (the wrapper is installed too), whatever the flag says
    const beforeWrapping = forged.request;
    recordDirectRequests(forged, { execute: true });
    assert.notEqual(forged.request, beforeWrapping, 'the wrapper is installed although the old flag was set');
    const now = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(forged, SITE, WRITE_REQUEST), verify: stubVerify });
    assert.equal(now.platformWrites, 1, 'recorded for real: the write goes through it');
    assert.equal(forged.calls.length, 1);
    assert.doesNotMatch(now.items[0].detail, /not a write transport/);
});

test('F-04: a transport made for a preview (no --execute) writes nothing, whatever the run it is handed to says: `execute: opts.execute !== false` is a preview all the same', async () => {
    for (const opts of [{}, { execute: undefined }]) {
        const { t: fake, state } = platform();
        const t = await commandTransport(fake, opts);
        // a module that decided to execute by itself
        const run = await runWritePlan({ execute: opts.execute !== false, plans: [plan()], send: () => sendWrite(t, SITE, WRITE_REQUEST), verify: honestVerify(t) });
        assert.equal(state.writes, 0, `${JSON.stringify(opts)}: nothing reached the platform`);
        assert.equal(run.executed, true);
        assert.equal(run.platformWrites, 0);
        assert.equal(run.items[0].outcome, O.FAILED);
        assert.equal(run.items[0].notSent, true);
        assert.match(run.items[0].detail, /made for a run started without --execute/);
        // and the result says the command and the run disagree, also when the command handed over `execute: undefined`
        const notes = [];
        const out = finishWrite({ site: SITE, command: 'probe', execute: opts.execute, run, ctx: { note: (m) => notes.push(m) } });
        assert.match(out.result.anomalies.join('\n'), /finishWrite was told execute=false but the run was executed/);
        assert.match(notes.join('\n'), /finishWrite was told execute=false/);
    }
    // a module that reads the option right (`execute: false` is a preview) sends nothing either
    const off = platform();
    const offT = await commandTransport(off.t, { execute: false });
    const offRun = await runWritePlan({ execute: false, plans: [plan()], send: () => sendWrite(offT, SITE, WRITE_REQUEST) });
    assert.equal(offRun.executed, false);
    assert.equal(off.state.writes, 0);
    // --execute given: the transport writes
    const { t: fake, state } = platform({ applies: true });
    const t = await commandTransport(fake, { execute: true });
    const run = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(t, SITE, WRITE_REQUEST), verify: honestVerify(t) });
    assert.equal(state.writes, 1);
    assert.equal(run.items[0].outcome, O.VERIFIED_SUCCESS);
    // a transport that was made for --execute does not write in a run that is a preview: the preview never enters send()
    const preview = await runWritePlan({ execute: false, plans: [plan()], send: () => sendWrite(t, SITE, WRITE_REQUEST) });
    assert.equal(preview.platformWrites, 0);
    assert.equal(state.writes, 1);
});

test('what a transport is for is what the latest caller says: a stand-in that was wrapped first and then handed to makeWriteTransport is a write transport of THAT invocation', async () => {
    const { t: fake, state } = platform({ applies: true });
    recordDirectRequests(fake, { execute: true }); // wrapped by a test for --execute, independent
    const t = await commandTransport(fake, {}); // the invocation of the command was started without --execute
    assert.equal(t, fake);
    const run = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(t, SITE, WRITE_REQUEST), verify: honestVerify(t) });
    assert.equal(state.writes, 0, 'made for a run without --execute now');
    assert.equal(run.items[0].notSent, true);
    // and the other way round: the invocation had --execute, and the stand-in is now held to its read-back
    const again = platform({ applies: false });
    recordDirectRequests(again.t, { execute: false, independent: false });
    const wrapper = again.t.request;
    const t2 = await commandTransport(again.t, { execute: true });
    assert.equal(t2.request, wrapper, 'putting a transport under the record again (with options) says what it is for and does not wrap it a second time');
    const r2 = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(t2, SITE, WRITE_REQUEST), verify: stubVerify });
    assert.equal(again.state.writes, 1);
    assert.equal(r2.items[0].outcome, O.ACCEPTED_UNVERIFIED, 'independent now: the echoed value is not a read-back');
    // a transport with no request() at all is not a write transport and is handed back as it is
    const bare = { kind: 'stub', close() {} };
    assert.equal(recordDirectRequests(bare), bare);
    const refused = await runWritePlan({ execute: true, plans: [plan()], send: () => sendWrite(bare, SITE, WRITE_REQUEST) });
    assert.equal(refused.items[0].notSent, true);
    assert.match(refused.items[0].detail, /not a write transport/);
});
