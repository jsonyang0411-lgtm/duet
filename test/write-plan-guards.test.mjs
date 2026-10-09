import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXIT } from '../src/errors.mjs';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { OUTCOME as O, DEFAULT_WRITE_CONTRACT, parseWriteResponse, runWritePlan, sendWrite, writeAttempts, writeExit } from '../src/write-plan.mjs';
import { WRITE_REQUEST as REQ, WRITE_URL, insideSend, platformAnswer, readThrough, scriptedTransport, transportAnswer as ok } from './write-helpers.mjs';

// What a plan may say and what a hook may do with it. Ids, values and answers here are made up.

const plan = (id, over = {}) => ({ id, current: '10', desired: '20', ...over });
const rowsShow20 = async (asked) => new Map(asked.map((p) => [p.id, '20']));
const answered = () => ok({ code: 0, msg: '', data: {} });
const refused = (over) => (err) => err.exitCode === EXIT.USAGE && err.code === 'WRITE_PLAN_INVALID' && over.test(err.message);

async function unhandledWhile(fn) {
    const seen = [];
    const on = (e) => seen.push(e);
    process.on('unhandledRejection', on);
    try {
        await fn();
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
        process.off('unhandledRejection', on);
    }
    return seen;
}

// ---- what a plan may say ------------------------------------------------------------------------------------------------------------

test('located is true, false or not given: a lookup that found nothing (undefined, null, anything else) is refused before anything is asked, in a preview and in a run', async () => {
    for (const located of [undefined, null, 0, 1, '', 'yes', {}, [], () => true]) {
        for (const execute of [false, true]) {
            let sent = 0;
            await assert.rejects(runWritePlan({ execute, plans: [plan('1', { located })], send: async () => { sent += 1; return platformAnswer(); } }), refused(/target 1: located is given but is .*, not true or false/), `${String(located)} ${execute}`);
            assert.equal(sent, 0);
        }
    }
    // the fields that are fine
    const found = await runWritePlan({ execute: true, plans: [plan('1', { located: true }), plan('2')], send: () => platformAnswer({ list: [{ id: '1' }, { id: '2' }] }), verify: rowsShow20 });
    assert.deepEqual(found.items.map((i) => i.outcome), [O.VERIFIED_SUCCESS, O.VERIFIED_SUCCESS]);
    const missing = await runWritePlan({ execute: true, plans: [plan('1', { located: false }), plan('2')], send: () => platformAnswer({ list: [{ id: '2' }] }), verify: rowsShow20 });
    assert.equal(missing.items[0].outcome, O.FAILED);
    assert.equal(missing.items[0].unlocated, true);
    assert.equal(missing.items[1].outcome, O.VERIFIED_SUCCESS);
});

test('noChange is true, false or not given: a truthy word, a list, a number is not "nothing to do" and is refused before anything is sent', async () => {
    for (const noChange of ['false', 'no', [], {}, 1, 0, null]) {
        let sent = 0;
        await assert.rejects(runWritePlan({ execute: true, plans: [plan('1', { noChange })], send: async () => { sent += 1; return platformAnswer(); } }), refused(/target 1: noChange must be true or false/), String(noChange));
        assert.equal(sent, 0);
    }
    const same = await runWritePlan({ execute: true, plans: [plan('1', { noChange: true }), plan('2', { noChange: false }), plan('3', { noChange: undefined })], send: () => platformAnswer({ list: [{ id: '2' }, { id: '3' }] }), verify: rowsShow20 });
    assert.deepEqual(same.items.map((i) => i.outcome), [O.NO_CHANGE_NEEDED, O.VERIFIED_SUCCESS, O.VERIFIED_SUCCESS]);
});

test('desired is given: a target whose requested value was forgotten (undefined, or no field at all) is refused — a delete says so with null or "deleted"', async () => {
    const forgotten = { id: '1', current: '10' };
    for (const p of [forgotten, { ...forgotten, desired: undefined }]) {
        let sent = 0;
        await assert.rejects(runWritePlan({ execute: true, plans: [p], send: async () => { sent += 1; return platformAnswer(); }, verify: async () => new Map([['1', null]]) }), refused(/target 1: desired is not given/));
        assert.equal(sent, 0);
        await assert.rejects(runWritePlan({ execute: false, plans: [p], send: () => platformAnswer() }), refused(/desired is not given/), 'a preview refuses what a run would refuse');
    }
    // a delete says what it wants: nothing (null), or "deleted"
    for (const desired of [null, 'deleted']) {
        const r = await runWritePlan({ execute: true, plans: [plan('1', { desired })], send: () => platformAnswer({ list: [{ id: '1' }] }), verify: async () => new Map([['1', null]]), restorable: false });
        assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS, String(desired));
    }
});

test('a number in a plan is a number: NaN and Infinity are refused in current, desired, approvedCurrent and watched (NaN read back as NaN is not "the requested value")', async () => {
    for (const [field, over] of [
        ['desired', { desired: NaN }], ['desired', { desired: Infinity }], ['current', { current: -Infinity }], ['approvedCurrent', { approvedCurrent: NaN }], ['watched.sold', { watched: { sold: NaN } }],
    ]) {
        await assert.rejects(runWritePlan({ execute: true, plans: [plan('1', over)], send: () => platformAnswer(), verify: async () => new Map([['1', NaN]]) }), refused(new RegExp(`target 1: ${field.replace('.', '\\.')} is not a finite number`)), field);
    }
    const r = await runWritePlan({ execute: true, plans: [plan('1', { current: 10, desired: 20.5, approvedCurrent: 10, watched: { sold: 0 } })], send: () => platformAnswer({ list: [{ id: '1' }] }), verify: async () => new Map([['1', 20.5]]) });
    assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS);
});

test('previewDetail is text or not given', async () => {
    for (const previewDetail of [42, {}, ['x'], true]) {
        await assert.rejects(runWritePlan({ execute: true, plans: [plan('1', { previewDetail })], send: () => platformAnswer() }), refused(/target 1: previewDetail must be text/), String(previewDetail));
    }
    const r = await runWritePlan({ execute: false, plans: [plan('1', { previewDetail: 'says why', blocked: 'locked' })], send: () => platformAnswer() });
    assert.equal(r.items[0].detail, 'says why');
    // nothing to say is null, undefined or not given
    for (const previewDetail of [null, undefined]) {
        const n = await runWritePlan({ execute: false, plans: [plan('1', { previewDetail, blocked: 'locked' })], send: () => platformAnswer() });
        assert.match(n.items[0].detail, /blocked \(locked\)/);
    }
});

test('transport is the transport a run reads through, or not given: anything else is refused before anything is sent', async () => {
    for (const transport of ['a transport', 5, true]) {
        let sent = 0;
        await assert.rejects(runWritePlan({ execute: true, plans: [plan('1')], transport, send: async () => { sent += 1; return platformAnswer(); } }), refused(/transport must be the transport the run's reads and its write go through/), String(transport));
        assert.equal(sent, 0);
    }
    for (const transport of [null, undefined, scriptedTransport([answered()])]) {
        await runWritePlan({ execute: false, plans: [plan('1')], transport, send: () => platformAnswer() });
    }
});

test('a Promise where a plan wants a value (a forgotten await) is refused or read as what it is — and its rejection is never left unhandled', async () => {
    const late = () => Promise.reject(new Error('late failure'));
    const seen = await unhandledWhile(async () => {
        for (const over of [
            { desired: late() }, { current: late() }, { approvedCurrent: late() }, { watched: { sold: late() } }, { previewDetail: late() }, { located: late() }, { noChange: late() },
            { blocked: [late()] }, { blocked: late() }, { matches: late() }, { conflictCheck: late() },
        ]) {
            try {
                await runWritePlan({ execute: true, plans: [plan('1', over)], send: () => platformAnswer(), verify: rowsShow20 });
            } catch { /* refused: the call is out of contract */ }
        }
        // a conflictCheck that returns { value, conflictDetail: Promise }
        const r = await runWritePlan({
            execute: true, plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => ({ value: '10', conflictDetail: late() }) })], send: () => platformAnswer(), verify: rowsShow20,
        });
        assert.ok(r.items[0].outcome === O.STATE_CONFLICT || r.items[0].outcome === O.VERIFIED_SUCCESS);
    });
    assert.deepEqual(seen, []);
});

// ---- what a hook may do with the plans it is handed -----------------------------------------------------------------------------------

test('every hook is handed frozen copies of the plans: writing into one throws inside the hook and changes nothing the run judges, restores or sends', async () => {
    const original = [plan('1', { watched: { sold: '1' }, alsoRequested: [{ field: 'name', desired: 'x', matches: () => true, observed: () => 'x' }], blocked: [] })];
    const handed = {};
    const record = (name) => (accepted) => { handed[name] = accepted; return undefined; };
    const run = await runWritePlan({
        execute: true, plans: original,
        preSendCheck: async (accepted) => { record('preSendCheck')(accepted); return null; },
        describeRequest: (accepted) => { record('describeRequest')(accepted); return { method: 'POST', path: '/x' }; },
        send: async (accepted) => { record('send')(accepted); return platformAnswer({ list: [{ id: '1' }] }); },
        verify: async (asked) => { record('verify')(asked); return new Map(asked.map((p) => [p.id, '20'])); },
    });
    assert.equal(run.items[0].outcome, O.ACCEPTED_UNVERIFIED, 'the other field it also set could not be checked against a bare value, so not verified — as before');
    for (const [name, list] of Object.entries(handed)) {
        assert.equal(list.length, 1, name);
        const p = list[0];
        assert.notEqual(p, original[0], `${name}: a copy, not the module's own object`);
        assert.ok(Object.isFrozen(p), `${name}: frozen`);
        assert.ok(Object.isFrozen(p.watched), `${name}: its snapshot is frozen`);
        assert.ok(Object.isFrozen(p.alsoRequested) && Object.isFrozen(p.alsoRequested[0]), `${name}: what else it also set is frozen`);
        assert.ok(Object.isFrozen(p.blocked), `${name}: and so is a list of reasons`);
        assert.throws(() => { p.desired = 'x'; }, TypeError, name);
        assert.throws(() => { p.watched.sold = '9'; }, TypeError, name);
        assert.equal(p.id, '1');
        assert.equal(p.desired, '20');
        assert.equal(typeof p.alsoRequested[0].matches, 'function', `${name}: functions come along`);
    }
    // the module's own objects are its own: untouched, and still writable
    assert.equal(Object.isFrozen(original[0]), false);
    original[0].desired = 'anything';
    assert.deepEqual(run.restore, [{ targetId: '1', to: '10', from: '20' }]);
});

test('a hook that tries to rewrite a plan cannot change the value that is written, the verdict or the way back — the module\'s own objects changed under the run do not either', async () => {
    const original = [plan('1')];
    const notes = [];
    // describeRequest "converts" plan.desired for display: the assignment throws, is said, and the request is still built from the right value
    const sentBodies = [];
    const r1 = await runWritePlan({
        execute: true, plans: original,
        describeRequest: (accepted) => { accepted.forEach((x) => { x.desired = String(Number(x.desired) * 100000); }); return { method: 'POST', path: '/x' }; },
        send: (accepted) => { sentBodies.push(accepted[0].desired); return platformAnswer({ list: [{ id: '1' }] }); },
        verify: rowsShow20,
    });
    assert.deepEqual(sentBodies, ['20'], 'the value written is the plan\'s');
    assert.equal(r1.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.match((r1.notes ?? []).join(), /describeRequest could not describe the request \(Cannot assign to read only property 'desired'/);
    assert.equal(r1.request, undefined);
    // verify "keeps the plan fresh": the assignment throws, the read-back fails, the rows keep what the send gave them, the way back is what was read before
    const r2 = await runWritePlan({
        execute: true, plans: [plan('1')], send: () => platformAnswer({ list: [{ id: '1' }] }),
        verify: async (asked) => { asked.forEach((x) => { x.current = '20'; }); return new Map(asked.map((p) => [p.id, '20'])); },
    });
    assert.equal(r2.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(r2.items[0].detail, /verification read failed: Cannot assign to read only property 'current'/);
    assert.deepEqual(r2.restore, [{ targetId: '1', to: '10', from: '20' }]);
    // the module changes its own plan object while the run is going: the run works from what it was given
    const own = [plan('1')];
    const r3 = await runWritePlan({
        execute: true, plans: own, send: () => { own[0].desired = '99'; own[0].current = '99'; return platformAnswer({ list: [{ id: '1' }] }); }, verify: rowsShow20,
    });
    assert.equal(r3.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.equal(r3.items[0].desiredValue, '20');
    assert.deepEqual(r3.restore, [{ targetId: '1', to: '10', from: '20' }]);
});

// ---- a read-back or a re-read that asked the platform nothing ---------------------------------------------------------------------------

test('a plan whose desired is an object: the run works from a frozen clone — a hook cannot change what is reported as asked for or as the way back; an object it cannot clone is the module\'s own', async () => {
    const asked = { amount: 12345678901234567890n, nested: { list: [1, 2] } };
    const original = [plan('1', { desired: asked, matches: (v) => v?.amount === 12345678901234567890n })];
    let handed;
    const run = await runWritePlan({
        execute: true, plans: original, readValue: (row) => row,
        send: (accepted) => { handed = accepted[0].desired; return platformAnswer({ list: [{ id: '1' }] }); },
        verify: async () => new Map([['1', { amount: 12345678901234567890n }]]),
    });
    assert.notEqual(handed, asked, 'a clone, not the module\'s object');
    assert.ok(Object.isFrozen(handed) && Object.isFrozen(handed.nested) && Object.isFrozen(handed.nested.list));
    assert.throws(() => { handed.amount = 1n; }, TypeError);
    assert.throws(() => { handed.nested.list.push(3); }, TypeError);
    assert.equal(run.items[0].outcome, O.VERIFIED_SUCCESS);
    // the module changing its own object while the run goes on changes nothing the run reports
    asked.nested.list.push(99);
    assert.deepEqual(run.restore[0].from.nested.list, [1, 2]);
    // one that refers to itself is cloned with its cycle and frozen (deepFreeze does not run for ever)
    const cyc = { name: 'x' };
    cyc.self = cyc;
    let cycHanded;
    const cr = await runWritePlan({ execute: true, plans: [plan('1', { desired: cyc, matches: () => true })], send: (accepted) => { cycHanded = accepted[0].desired; return platformAnswer({ list: [{ id: '1' }] }); }, verify: async () => new Map([['1', 'x']]) });
    assert.notEqual(cycHanded, cyc);
    assert.equal(cycHanded.self, cycHanded, 'the clone has the cycle too');
    assert.ok(Object.isFrozen(cycHanded));
    assert.equal(cr.items[0].outcome, O.VERIFIED_SUCCESS);
    // one that has a function in it cannot be cloned: shared as it is, and still accepted
    const fn = { keep: 'a', call: () => 1 };
    let shared;
    await runWritePlan({ execute: true, plans: [plan('1', { desired: fn, matches: () => true })], send: (accepted) => { shared = accepted[0].desired; return platformAnswer({ list: [{ id: '1' }] }); }, verify: async () => new Map([['1', 'x']]) });
    assert.equal(shared, fn);
});

/** A run over a transport the module wires the template's way (`attempts: () => writeAttempts(t)`), with `transport: t`, or with nothing. */
function wiredRun(t, { wire = 'attempts', verify, plans = [plan('1')], ...over } = {}) {
    const get = () => buildRequest({ site: SITES.fxg, path: '/stock/read' });
    return runWritePlan({
        execute: true, plans, ...(wire === 'attempts' ? { attempts: () => writeAttempts(t) } : wire === 'transport' ? { transport: t } : {}),
        send: () => sendWrite(t, SITES.fxg, REQ),
        verify: verify ?? (async (asked) => { await t.request(get()); return new Map(asked.map((p) => [p.id, '20'])); }),
        ...over,
    });
}

test('a read-back that asked the platform nothing (it hands back the value it was asked to check) cannot make a target verified — through attempts, or through transport', async () => {
    for (const wire of ['attempts', 'transport']) {
        // it reads: verified
        const reads = scriptedTransport([answered()]);
        assert.equal((await wiredRun(reads, { wire })).items[0].outcome, O.VERIFIED_SUCCESS, wire);
        // it hands back what it was asked to confirm: the row keeps what the send gave it, and the run says why
        const lies = scriptedTransport([answered()]);
        const r = await wiredRun(lies, { wire, verify: async (asked) => new Map(asked.map((p) => [p.id, p.desired])) });
        assert.equal(r.items[0].outcome, O.ACCEPTED_UNVERIFIED, wire);
        assert.match(r.items[0].detail, /verify\(\) returned a value for this target without asking the platform anything/, wire);
        assert.equal(r.items[0].observedValue ?? null, null, wire);
        assert.match(r.anomalies.join(), /the read-back made no request/, wire);
        assert.equal(writeExit(r).exitCode, EXIT.FAILURE, wire);
        assert.equal(r.restore.length, 1, wire);
    }
    // a read-back that hands back NOTHING has nothing to say about: no anomaly is made of it
    const silent = scriptedTransport([answered()]);
    const s0 = await wiredRun(silent, { verify: async () => new Map() });
    assert.equal(s0.anomalies.some((a) => /the read-back made no request/.test(a)), false);
    assert.match(s0.items[0].detail, /re-read did not return this target/);
    // two transports are known (the one the run names and the one its counter names): one of them asking is enough
    const named = scriptedTransport([answered()]);
    const counted = scriptedTransport([answered()]);
    const both = await runWritePlan({
        execute: true, plans: [plan('1')], transport: named, attempts: () => writeAttempts(counted), send: () => sendWrite(counted, SITES.fxg, REQ),
        verify: readThrough(named),
    });
    assert.equal(both.items[0].outcome, O.VERIFIED_SUCCESS, 'the read went through one of the two');
    // a row the read-back would not have promoted keeps its verdict: the platform said no and the "read" agrees with the refusal
    const refusedByPlatform = scriptedTransport([ok({ code: 40001, msg: 'no stock left' })]);
    const rf = await wiredRun(refusedByPlatform, { verify: async (asked) => new Map(asked.map((p) => [p.id, '10'])) });
    assert.equal(rf.items[0].outcome, O.FAILED);
    // a transport that keeps no count cannot be checked, and nothing is claimed about it
    const uncounted = scriptedTransport([answered()]);
    Object.defineProperty(uncounted, 'requests', { get: () => undefined, set: () => {} });
    const u = await wiredRun(uncounted, { verify: async (asked) => new Map(asked.map((p) => [p.id, p.desired])) });
    assert.equal(u.items[0].outcome, O.VERIFIED_SUCCESS);
    // no wiring at all: nothing to look at
    const bare = scriptedTransport([answered()]);
    const b = await wiredRun(bare, { wire: 'none', verify: async (asked) => new Map(asked.map((p) => [p.id, p.desired])) });
    assert.equal(b.items[0].outcome, O.VERIFIED_SUCCESS);
});

test('a conflict re-read that asked the platform nothing (every target answered from a cache) is not a re-read: those targets are STATE_CONFLICT and are not sent', async () => {
    for (const wire of ['attempts', 'transport']) {
        const cached = scriptedTransport([answered()]);
        const cas = () => [plan('1', { approvedCurrent: '10', conflictCheck: async () => '10' }), plan('2', { approvedCurrent: '10', conflictCheck: async () => '10' })];
        const r = await wiredRun(cached, { wire, plans: cas() });
        assert.equal(cached.received, 0, `${wire}: nothing was sent`);
        assert.deepEqual(r.items.map((i) => i.outcome), [O.STATE_CONFLICT, O.STATE_CONFLICT], wire);
        assert.match(r.items[0].detail, /the re-read immediately before writing made no request to the platform/, wire);
        assert.equal(r.platformWrites, 0, wire);
        // a target with no baseline of its own is not a re-read that did not happen: it goes on
        const mixed = scriptedTransport([answered()]);
        const m = await wiredRun(mixed, { wire, plans: [...cas(), plan('3')] });
        assert.deepEqual(m.items.map((i) => i.outcome), [O.STATE_CONFLICT, O.STATE_CONFLICT, O.VERIFIED_SUCCESS], wire);
        assert.equal(mixed.calls.filter((c) => c.options?.purpose === 'write').length, 1, `${wire}: the one target without a baseline was written`);
        // one re-read among them that asked the platform is enough: a command may read once per product and share the answer between its SKUs
        const shared = scriptedTransport([answered()]);
        const reread = async () => { await shared.request(buildRequest({ site: SITES.fxg, path: '/stock/read' })); return '10'; };
        const ok2 = await wiredRun(shared, { wire, plans: [plan('1', { approvedCurrent: '10', conflictCheck: reread }), plan('2', { approvedCurrent: '10', conflictCheck: async () => '10' })] });
        assert.deepEqual(ok2.items.map((i) => i.outcome), [O.VERIFIED_SUCCESS, O.VERIFIED_SUCCESS], wire);
    }
    // no wiring, nothing to look at
    const bare = scriptedTransport([answered()]);
    const b = await wiredRun(bare, { wire: 'none', plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => '10' })], verify: rowsShow20 });
    assert.equal(b.items[0].outcome, O.VERIFIED_SUCCESS);
});

// ---- a 19-digit id that went through a Number ---------------------------------------------------------------------------------------

test('a request that carries a target\'s id only as the rounded number it became (JSON.stringify of Number(id), or its exact digits) is refused before it is sent — the write would land on another object', async () => {
    const A = '1234567890123456789'; // Number(A) is 1234567890123456768 exactly, and JSON.stringify writes it as 1234567890123456800
    const B = '1000000000000000003';
    const SIXTEEN = '9007199254740993'; // 2^53 + 1
    const attempt = async (make, plans = [plan(A)]) => {
        const t = scriptedTransport([answered()]);
        const r = await runWritePlan({ execute: true, plans, send: (accepted) => sendWrite(t, SITES.fxg, make(accepted)), verify: rowsShow20 });
        return { t, r };
    };
    assert.equal(JSON.stringify({ id: Number(A) }), '{"id":1234567890123456800}');
    assert.equal(BigInt(Number(A)).toString(), '1234567890123456768');
    // Number(id) in the body, as JSON.stringify writes it
    const rounded = await attempt((accepted) => ({ ...REQ, body: JSON.stringify({ items: accepted.map((p) => ({ id: Number(p.id), stock: 20 })) }) }));
    assert.equal(rounded.t.received, 0);
    assert.equal(rounded.r.items[0].outcome, O.FAILED);
    assert.equal(rounded.r.items[0].notSent, true);
    assert.match(rounded.r.items[0].detail, /carries 1 target id\(s\) only as a rounded number/);
    // the exact digits of the number it became
    const exactDigits = await attempt(() => ({ ...REQ, body: `{"id":${BigInt(Number(A))}}` }));
    assert.equal(exactDigits.t.received, 0);
    // in the URL as well
    const inUrl = await attempt(() => ({ ...REQ, url: `${WRITE_URL}?id=${Number(A)}`, body: null }));
    assert.equal(inUrl.t.received, 0);
    // a 16-digit id above 2^53
    const sixteen = await attempt(() => ({ ...REQ, body: `{"id":${Number(SIXTEEN)}}` }), [plan(SIXTEEN)]);
    assert.equal(sixteen.t.received, 0);
    // the id as text, as the digits themselves, or beside its rounded form, goes
    for (const text of [`{"items":[{"id":"${A}"}]}`, `{"items":[{"id":${A}}]}`, `{"items":[{"id":${Number(A)},"also":"${A}"}]}`]) {
        const good = await attempt(() => ({ ...REQ, body: text }));
        assert.equal(good.t.received, 1, text);
    }
    // an id a double holds exactly and JSON.stringify writes back whole, and ids that are safe integers, are nothing to check — and neither is a request that cannot be read then
    const exact = await attempt(() => ({ ...REQ, body: '{"id":1000000000000000000}' }), [plan('1000000000000000000')]);
    assert.equal(exact.t.received, 1);
    const small = await attempt(() => ({ ...REQ, body: '{"id":12345678}' }), [plan('12345678')]);
    assert.equal(small.t.received, 1);
    // the rounded neighbour being ANOTHER target's exact id is not this rule's business (another rule names it)
    const two = await attempt(() => ({ ...REQ, body: `{"ids":["${A}","${B}"]}` }), [plan(A), plan(B)]);
    assert.equal(two.t.received, 1);
    // a number of 22 digits or more is written by JSON.stringify in exponent form: that is looked for too
    const HUGE = '1234567890123456789012';
    const huge = await attempt(() => ({ ...REQ, body: JSON.stringify({ id: Number(HUGE) }) }), [plan(HUGE)]);
    assert.equal(JSON.stringify({ id: Number(HUGE) }), '{"id":1.2345678901234568e+21}');
    assert.equal(huge.t.received, 0);
});

test('a plan can ask for its id to be named verbatim in the request (idInRequest): a request that leaves it out is refused before it is sent', async () => {
    const A = '1000000000000000001';
    const run = (text, over = {}) => {
        const t = scriptedTransport([answered()]);
        return runWritePlan({ execute: true, plans: [plan(A, over)], send: () => sendWrite(t, SITES.fxg, { ...REQ, body: text }), verify: rowsShow20 }).then((r) => ({ r, t }));
    };
    const missing = await run('{"items":[{"stock":20}]}', { idInRequest: true });
    assert.equal(missing.t.received, 0);
    assert.equal(missing.r.items[0].notSent, true);
    assert.match(missing.r.items[0].detail, /does not name 1 target\(s\) of this batch by their id/);
    assert.equal((await run(`{"items":[{"id":"${A}"}]}`, { idInRequest: true })).t.received, 1);
    assert.equal((await run('{"items":[{"stock":20}]}')).t.received, 1, 'without the flag a creation, whose target is not in its request, goes');
    await assert.rejects(runWritePlan({ execute: true, plans: [plan(A, { idInRequest: 'yes' })], send: () => platformAnswer() }), refused(/idInRequest must be true or false/));
});

// ---- a custom parse that says less than it means -------------------------------------------------------------------------------------------

test('a parse whose failures are keyed by numbers, or that says it does not trust its own reading, is not read as "no error"', async () => {
    const parsed = (over = {}) => ({ failuresById: new Map(), acknowledgedIds: new Set(['1']), anomalies: [], hasUnattributedError: false, hasExplicitFailure: false, listEnumerates: false, trustworthy: true, ...over });
    const run = (parse) => runWritePlan({ execute: true, plans: [plan('1')], parse, send: () => platformAnswer({ list: [{ id: '1' }] }), verify: async (asked) => new Map(asked.map((p) => [p.id, '10'])) });
    assert.equal((await run(() => parsed())).items[0].outcome, O.ACCEPTED_UNVERIFIED, 'the honest one: no error, and the read-back shows the old value');
    for (const [label, parse, why, unreadable] of [
        ['failures keyed by a number', () => parsed({ failuresById: new Map([[1, 'no stock left']]), hasExplicitFailure: true }), /failuresById keyed by something that is not text/, true],
        ['acknowledged ids that are numbers', () => parsed({ acknowledgedIds: new Set([1]) }), /acknowledgedIds holding something that is not text/, true],
        ['trustworthy: false', () => parsed({ trustworthy: false }), /the parser says the answer is not trustworthy/, false],
    ]) {
        const r = await run(parse);
        assert.equal(r.items[0].outcome, O.INDETERMINATE, label);
        assert.match(r.items[0].detail, why, label);
        assert.equal(r.responseUnreadable !== undefined, unreadable, label);
    }
    // the default reading does say so when a documented counter is missing
    const p = parseWriteResponse({ list: [{ id: '1' }] }, { expectedIds: ['1'], contract: { ...DEFAULT_WRITE_CONTRACT, counters: 'required' }, endpointName: 'stock' });
    assert.match(p.anomalies.join(), /stock is documented to return errorCount and did not/);
    assert.equal(p.trustworthy, false);
    const nulled = parseWriteResponse({ list: [{ id: '1' }], errorCount: null }, { expectedIds: ['1'], contract: { ...DEFAULT_WRITE_CONTRACT, counters: 'required' }, endpointName: 'stock' });
    assert.match(nulled.anomalies.join(), /stock is documented to return errorCount and did not/, 'a null counter is not one');
    const fine = parseWriteResponse({ list: [{ id: '1' }], errorCount: 0 }, { expectedIds: ['1'], contract: { ...DEFAULT_WRITE_CONTRACT, counters: 'required' } });
    assert.deepEqual(fine.anomalies, []);
    const unknown = parseWriteResponse({ list: [{ id: '1' }] }, { expectedIds: ['1'] });
    assert.deepEqual(unknown.anomalies, [], 'an unknown contract makes no claim about counters');
});

// ---- a write endpoint that answers in another dialect than { code: 0 } (what readJson already reads) --------------------------------

test('sendWrite reads an endpoint that keeps its code inside data (nested) or answers success with another code (okCodes) as readJson does; a bad option is refused before anything is asked', async () => {
    const send = (body, options) => {
        const t = scriptedTransport([ok(body)]);
        // the read-back still shows the old value: an acceptance stays "accepted, not verified", a refusal stays a refusal
        return runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(t, SITES.fxg, REQ, options), verify: async (asked) => new Map(asked.map((p) => [p.id, '10'])) }).then((run) => ({ run, t }));
    };
    // success code 200 with no words: only where the endpoint is said to answer so
    assert.equal((await send({ code: 200, message: '' }, { okCodes: [200] })).run.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    const plain = await send({ code: 200, message: '' }, {});
    assert.equal(plain.run.items[0].outcome, O.FAILED, 'without okCodes 200 is a refusal, in the platform\'s words');
    assert.match(plain.run.items[0].detail, /code 200/);
    // a listed code with a complaint is still a failure
    assert.equal((await send({ code: 200, message: 'no stock left' }, { okCodes: [200] })).run.items[0].outcome, O.FAILED);
    // the code inside data
    const inside = await send({ data: { status: 0, msg: 'success' } }, { nested: 'data' });
    assert.equal(inside.run.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    const without = await send({ data: { status: 0, msg: 'success' } }, {});
    assert.equal(without.run.items[0].outcome, O.INDETERMINATE, 'no business code at the top: neither a success nor a refusal');
    const refusedInside = await send({ data: { status: 1, msg: 'busy' } }, { nested: 'data' });
    assert.equal(refusedInside.run.items[0].outcome, O.FAILED);
    // options that are not what they say are a mistake in the call, refused before the transport is asked (and so provably not sent)
    for (const options of [{ okCodes: ['200'] }, { okCodes: 200 }, { okCodes: [1.5] }, { nested: 7 }]) {
        const t = scriptedTransport([answered()]);
        const run = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(t, SITES.fxg, REQ, options) });
        assert.equal(t.received, 0, JSON.stringify(options));
        assert.equal(run.items[0].notSent, true, JSON.stringify(options));
        assert.equal(run.platformWrites, 0, JSON.stringify(options));
    }
});

test('timeoutMs is checked like the other options: a whole number of milliseconds a timer can hold — NaN, 0, a negative, Infinity, text, a fraction and 2^40 are a TypeError before anything is asked (SV-10, F-09)', async () => {
    // What the page transport does with the number (cdp.send arms setTimeout(timeoutMs + 5000)): a value the timer cannot hold fires at once, the write that was handed
    // to the page is declared "outcome unknown" while it is still in flight, and the read-back follows within milliseconds.
    for (const timeoutMs of [Number.NaN, 0, -5, Infinity, -Infinity, 'soon', '30000', 1.5, 2 ** 40, 2 ** 31, null, {}, [], true]) {
        const t = scriptedTransport([answered()]);
        const run = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(t, SITES.fxg, REQ, { timeoutMs }) });
        const said = `timeoutMs ${String(timeoutMs)}`;
        assert.equal(t.received, 0, `${said}: the transport was not asked`);
        assert.equal(run.items[0].notSent, true, said);
        assert.equal(run.platformWrites, 0, said);
        assert.match(run.items[0].detail, /timeoutMs is a whole number of milliseconds/, said);
    }
    // the TypeError itself
    await assert.rejects(insideSend(() => sendWrite(scriptedTransport([answered()]), SITES.fxg, REQ, { timeoutMs: Number.NaN })), TypeError);
    // what is fine: the bounds and the values the commands use
    for (const timeoutMs of [1, 30000, 60000, 120000, 2 ** 31 - 1 - 5000]) {
        const t = scriptedTransport([answered()]);
        const run = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(t, SITES.fxg, REQ, { timeoutMs }), verify: rowsShow20 });
        assert.equal(t.received, 1, `timeoutMs ${timeoutMs} is sent`);
        assert.equal(t.calls[0].options.timeoutMs, timeoutMs);
        assert.equal(run.platformWrites, 1);
    }
    const dflt = scriptedTransport([answered()]);
    await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(dflt, SITES.fxg, REQ), verify: rowsShow20 });
    assert.equal(dflt.calls[0].options.timeoutMs, 30000, 'the default is unchanged');
});

// ---- what a run prints is bounded (F-10) ---------------------------------------------------------------------------------------------------------------

test('one answer with 100,000 duplicated error rows is 20 anomalies and a note, not 100,000 strings and megabytes of result — the targets are still not accepted', async () => {
    const big = { code: 0, msg: '', data: { list: [{ id: '1' }], errorCount: 100000, errorDetails: Array.from({ length: 100000 }, () => ({ id: '1', msg: 'dup' })) } };
    const parsed = parseWriteResponse(big.data, { expectedIds: ['1'] });
    assert.ok(parsed.anomalies.length <= 21, `the parser lists ${parsed.anomalies.length}`);
    assert.match(parsed.anomalies.at(-1), /^\(and \d+ more anomalies not listed\)$/);
    assert.equal(parsed.trustworthy, false, 'still untrustworthy: a cap on the list is not a cap on what it says');
    const t = scriptedTransport([ok(big)]);
    const run = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(t, SITES.fxg, REQ), verify: rowsShow20 });
    assert.ok(run.anomalies.length <= 51, `the result lists ${run.anomalies.length}`);
    assert.ok(JSON.stringify(run).length < 100_000, `the result is ${JSON.stringify(run).length} bytes`);
    assert.notEqual(run.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.notEqual(run.items[0].outcome, O.ACCEPTED_UNVERIFIED);
});

test('what a run says in words is bounded: a detail, an anomaly and a note are cut at 2000 characters, a list at 50 entries — the values a restore needs are not cut', async () => {
    const huge = 'x'.repeat(5_000_000);
    const preview = await runWritePlan({ execute: false, plans: [plan('1', { previewDetail: huge, current: huge, desired: `${huge}y` })], send: () => platformAnswer() });
    assert.ok(preview.items[0].detail.length <= 2100, `${preview.items[0].detail.length}`);
    assert.match(preview.items[0].detail, /more characters cut\)$/);
    assert.equal(preview.items[0].currentValue.length, 5_000_000, 'the value the way back needs is whole');
    assert.equal(preview.items[0].desiredValue.length, 5_000_001);
    const plans = Array.from({ length: 50 }, (_, i) => plan(String(3000000000000000000n + BigInt(i)), { previewDetail: 'p'.repeat(100000) }));
    const wide = await runWritePlan({ execute: false, plans, send: () => platformAnswer() });
    assert.ok(JSON.stringify(wide).length < 300_000, `${JSON.stringify(wide).length}`);
    // a run that wrote: the same
    const t = scriptedTransport([ok({ code: 40001, msg: 'y'.repeat(100000) })]);
    const run = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(t, SITES.fxg, REQ), verify: rowsShow20 });
    assert.ok(run.items[0].detail.length <= 2100);
    // short texts are untouched
    const short = await runWritePlan({ execute: false, plans: [plan('1', { previewDetail: 'a short reason' })], send: () => platformAnswer() });
    assert.equal(short.items[0].detail, 'a short reason');
    assert.equal(short.anomalies.length, 0);
});

test('a parse that lists 200 anomalies is 50 and a line that says how many were left out; a describeRequest that fails with a huge message is a note cut at 2000 characters', async () => {
    const many = (data, options) => ({ ...parseWriteResponse(data, options), anomalies: Array.from({ length: 200 }, (_, i) => `anomaly ${i}`) });
    const t = scriptedTransport([ok({ code: 0, msg: '', data: {} })]);
    const run = await runWritePlan({ execute: true, plans: [plan('1')], parse: many, send: () => sendWrite(t, SITES.fxg, REQ), verify: rowsShow20 });
    assert.equal(run.anomalies.length, 51);
    assert.equal(run.anomalies[49], 'anomaly 49');
    assert.equal(run.anomalies[50], '(and 150 more, not shown)');
    const long = await runWritePlan({ execute: false, plans: [plan('1')], describeRequest: () => { throw new Error('y'.repeat(100000)); }, send: () => platformAnswer() });
    assert.equal(long.notes.length, 1);
    assert.ok(long.notes[0].length <= 2100, `${long.notes[0].length}`);
    assert.match(long.notes[0], /more characters cut\)$/);
});
