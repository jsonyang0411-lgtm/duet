import { AsyncResource } from 'node:async_hooks';
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError, EXIT } from '../src/errors.mjs';
import { readJson } from '../src/read.mjs';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { OUTCOME as O, WRITE_PURPOSE, WriteSendError, recordDirectRequests, runWritePlan, sendWrite, writeAttempts, writeExit } from '../src/write-plan.mjs';
import { WRITE_REQUEST as REQ, WRITE_URL, insideSend, platformAnswer, readThrough, transportAnswer as ok, writeTransport } from './write-helpers.mjs';

// What makes the base's promises STRUCTURAL rather than a convention a module has to keep: a write request can only be made from the send()
// of a run, only once per run, and what send() hands back is only the platform's word if it is the very object sendWrite gave. Everything
// here is made up: ids, values, platform words. The transports are stand-ins that count what they are asked for.

const plan = (id, over = {}) => ({ id, current: '10', desired: '20', ...over });
const rowsShow20 = async (asked) => new Map(asked.map((p) => [p.id, '20']));
const outcomes = (run) => Object.fromEntries(run.items.map((it) => [it.targetId, it.outcome]));
const lost = { sent: true, networkError: true, networkFailure: { errorText: 'UND_ERR_SOCKET' } };
const wall = ok({}, { status: 429 });
const loginPage = ok({ code: 10008, msg: 'the login is gone' });
const answered = () => ok({ code: 0, msg: '', data: {} });
const LOGIN_STOP = { sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 302, responseURL: 'https://fxg-sso.jinritemai.com/login', redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: '/login' }, headerNames: [] } };

/** A transport that answers from a script, one entry per request (`'throw'` throws); like the real ones it counts a request only when it left. */
function scripted(script, extra = {}) {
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

/** Every unhandled rejection raised while `fn` runs and for a moment after it. */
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

// ---- a write request is made from the send() of a run and from nowhere else ---------------------------------------------------------

test('sendWrite outside the send() of a run sends nothing: not from a step before the run, not from a preview, not from a hook', async () => {
    const t = scripted([answered()]);
    const before = await sendWrite(t, SITES.fxg, REQ).then(() => null, (e) => e);
    assert.ok(before instanceof WriteSendError);
    assert.equal(before.kind, 'not-sent');
    assert.equal(before.sent, false);
    assert.match(before.message, /may only be made from the send\(\) of runWritePlan/);
    assert.equal(t.received, 0, 'the transport was not asked');
    assert.equal(writeAttempts(t), 1, 'but it was ENTERED, and the counter says so: a run that wires it and sees it move without a request on its record claims nothing');
    // a preview: describeRequest is called, send() never is — a describeRequest that writes is refused
    const seen = [];
    const preview = await runWritePlan({
        execute: false, plans: [plan('1')], send: () => platformAnswer(),
        describeRequest: () => { sendWrite(t, SITES.fxg, REQ).catch((e) => seen.push(e.kind)); return { method: 'POST', path: '/x' }; },
    });
    assert.equal(preview.platformWrites, 0);
    assert.equal(preview.summary.overall, 'PREVIEW_ONLY');
    // a run: the hooks of the run other than send() cannot write either — only the send() itself does
    const errors = [];
    const other = scripted([answered(), answered(), answered(), answered()]);
    const attempt = () => sendWrite(other, SITES.fxg, REQ).then(() => 'wrote', (e) => e.kind);
    const run = await runWritePlan({
        execute: true, plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => { errors.push(await attempt()); return '10'; } })],
        preSendCheck: async () => { errors.push(await attempt()); return null; },
        send: async () => platformAnswer(),
        verify: async (asked) => { errors.push(await attempt()); return rowsShow20(asked); },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(errors, ['not-sent', 'not-sent', 'not-sent'], 'the conflict re-read, the pre-send check and the read-back each tried to write and were refused');
    assert.equal(other.received, 0, 'nothing they tried reached a transport');
    assert.deepEqual(seen, ['not-sent']);
    assert.equal(run.items[0].outcome, O.VERIFIED_SUCCESS, 'the run itself is untouched by them');
});

// ---- the answer send() hands back is the platform's word only if it is the very object sendWrite gave ------------------------------

test('a sendWrite call that is refused for having no run around it still moves the counter: a run that wires writeAttempts(t) and sees it move without a request of its own on the record says INDETERMINATE, not "nothing was sent"', async () => {
    const t = scripted([answered()]);
    // a resource made before the run: what it runs is outside the run's send scope (a timer, a callback created earlier)
    const outside = new AsyncResource('made-before-the-run');
    const run = await runWritePlan({
        execute: true, plans: [plan('1')], attempts: () => writeAttempts(t), verify: readThrough(t),
        send: async () => {
            outside.runInAsyncScope(() => { sendWrite(t, SITES.fxg, REQ).catch(() => {}); });
            throw new Error('the module gave up');
        },
    });
    assert.equal(t.calls.filter((c) => c.options?.purpose === 'write').length, 0, 'nothing reached the transport: the call was refused');
    assert.equal(run.items[0].outcome, O.OBSERVED_DESIRED_STATE, 'the counter moved by more than the record holds, so nothing is claimed as "not sent"');
    assert.notEqual(run.items[0].notSent, true);
    assert.equal(run.platformWrites, 1);
    // the control: the same run with nothing made outside is provably not sent
    const control = await runWritePlan({ execute: true, plans: [plan('1')], attempts: () => writeAttempts(t), send: async () => { throw new Error('the module gave up'); } });
    assert.equal(control.items[0].notSent, true);
    assert.equal(control.platformWrites, 0);
});

test('what send() hands back must be the answer sendWrite gave it, itself: its data, a copy, a look-alike and an answer of its own are not the platform\'s word', async () => {
    const named = ok({ code: 0, msg: '', data: { list: [{ id: '2' }], errorCount: 1, errorDetails: [{ id: '1', msg: 'no stock left' }] } });
    const shapes = {
        'its data': async (t) => (await sendWrite(t, SITES.fxg, REQ)).data,
        'its envelope': async (t) => (await sendWrite(t, SITES.fxg, REQ)).envelope,
        'a copy': async (t) => ({ ...(await sendWrite(t, SITES.fxg, REQ)) }),
        'a look-alike': async (t) => { const a = await sendWrite(t, SITES.fxg, REQ); return { data: a.data, envelope: a.envelope, status: a.status }; },
        'one of its own': async (t) => { await sendWrite(t, SITES.fxg, REQ); return { data: { list: [{ id: '1' }, { id: '2' }] } }; },
    };
    for (const [label, shape] of Object.entries(shapes)) {
        const t = scripted([named]);
        const r = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: () => shape(t), verify: rowsShow20 });
        assert.deepEqual(outcomes(r), { 1: O.OBSERVED_DESIRED_STATE, 2: O.OBSERVED_DESIRED_STATE }, `${label}: unknown, and the read-back only observes`);
        assert.doesNotMatch(r.items[0].detail, /reported no error/, `${label}: the platform's named failure is not read as "no error"`);
        assert.match(r.anomalies.join(), /not the answer of a write request/, label);
        assert.equal(r.platformWrites, 1, label);
        assert.equal(r.restore.length, 2, `${label}: the way back is kept`);
        assert.equal(writeExit(r).exitCode, EXIT.FAILURE, label);
    }
    // the answer itself: the platform's named failure is read
    const t = scripted([named]);
    const r = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: () => sendWrite(t, SITES.fxg, REQ), verify: async (asked) => new Map(asked.map((p) => [p.id, p.id === '1' ? '10' : '20'])) });
    assert.deepEqual(outcomes(r), { 1: O.FAILED, 2: O.VERIFIED_SUCCESS });
    assert.match(r.items[0].detail, /no stock left/);
    // an answer no sendWrite call gave (a stub, a made-up object) is not one either, and neither is an answer that belongs to ANOTHER run
    const stub = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => ({ data: {} }), verify: rowsShow20 });
    assert.equal(stub.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.match(stub.anomalies.join(), /no write request was made through sendWrite/);
    let leaked;
    await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { leaked = await platformAnswer(); return leaked; }, verify: rowsShow20 });
    const second = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => leaked, verify: rowsShow20 });
    assert.equal(second.items[0].outcome, O.OBSERVED_DESIRED_STATE, 'an answer that belongs to another run is not this run\'s');
});

test('the one thing a send() may do with a failure is turn a BUSINESS refusal into per-target errors; a lost answer, a timeout, a wall and a login page are not answers it can turn into anything', async () => {
    const convert = (t) => async () => {
        await sendWrite(t, SITES.fxg, REQ).catch(() => undefined);
        return { data: { errorCount: 1, errorDetails: [{ id: '1', msg: 'made up by the module' }] } };
    };
    // a refusal is the platform's answer: the module's conversion is read, the platform's own words stay with the target
    const refusedByPlatform = scripted([ok({ code: 40001, msg: 'no stock left' })]);
    const a = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: convert(refusedByPlatform), verify: async (asked) => new Map(asked.map((p) => [p.id, '10'])) });
    assert.equal(a.items[0].outcome, O.FAILED);
    assert.equal(a.platformWrites, 1);
    // everything else that is thrown and swallowed leaves the row unknown: never VERIFIED, never "acknowledged"
    for (const [label, first] of [['a timeout', { sent: true, timedOut: true }], ['a lost connection', lost], ['an HTTP 500', ok({ code: 0, data: {} }, { status: 500 })], ['an answer that is not JSON', ok({}, { text: '<html>' })]]) {
        const t = scripted([first]);
        const r = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { await sendWrite(t, SITES.fxg, REQ).catch(() => undefined); return { data: {} }; }, verify: rowsShow20 });
        assert.equal(r.items[0].outcome, O.OBSERVED_DESIRED_STATE, `${label}: the read only observes`);
        assert.notEqual(r.items[0].outcome, O.VERIFIED_SUCCESS, label);
        assert.match(r.anomalies.join(), /did not get an answer from the platform/, label);
        assert.equal(r.platformWrites, 1, label);
        assert.equal(writeExit(r).exitCode, EXIT.FAILURE, label);
    }
});

test('a refusal send() swallowed into an answer that does not name a target as refused never reads as an acknowledgement: no such target is ACCEPTED_UNVERIFIED, none is VERIFIED — the platform\'s recorded words stand for it (SV-02)', async () => {
    const refusal = () => scripted([ok({ code: 40001, msg: 'refused by the platform' })]);
    const swallowInto = (answer) => (t) => async () => { try { return await sendWrite(t, SITES.fxg, REQ); } catch (e) { if (e.kind === 'refused') return answer; throw e; } };
    const shows = (value) => async (asked) => new Map(asked.map((p) => [p.id, value]));
    const forms = [
        ['an empty data', { data: {} }],
        ['an acknowledgement list with errorCount 0', { data: { list: [{ id: '1' }, { id: '2' }], errorCount: 0 } }],
        ['an answer with no data at all', { envelope: { code: 0 } }],
        ['a flag of its own', { data: {}, refused: true, reason: 'the platform said no' }],
    ];
    for (const [label, answer] of forms) {
        for (const value of ['20', '10']) {
            const t = refusal();
            const r = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: swallowInto(answer)(t), attempts: () => writeAttempts(t), verify: async (asked) => { await t.request({ method: 'GET', url: WRITE_URL, headers: [], body: null, bodyType: null }); return shows(value)(asked); } });
            const said = `${label}, read-back ${value}`;
            for (const it of r.items) {
                assert.notEqual(it.outcome, O.VERIFIED_SUCCESS, `${said}: target ${it.targetId}: ${it.detail}`);
                assert.notEqual(it.outcome, O.ACCEPTED_UNVERIFIED, `${said}: target ${it.targetId}: ${it.detail}`);
                assert.doesNotMatch(it.detail, /no reported error|reported no error|accepted by the platform/, `${said}: ${it.detail}`);
                assert.match(it.detail, /refused by the platform/, `${said}: the platform's own words stay with the target`);
            }
            // the old value is a refusal the object confirms; the requested value is a refusal the object contradicts
            assert.deepEqual(outcomes(r), value === '10' ? { 1: O.FAILED, 2: O.FAILED } : { 1: O.INDETERMINATE, 2: O.INDETERMINATE }, said);
            assert.match(r.anomalies.join(), /turned the platform's refusal into an answer that does not name 2 target\(s\)/, said);
            assert.equal(r.platformWrites, 1, said);
            assert.equal(writeExit(r).exitCode, EXIT.FAILURE, said);
        }
    }
    // SOME targets of the one refused request are named: the ones the conversion leaves out are not acknowledged either, the named one keeps its own words
    const t = refusal();
    const part = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: swallowInto({ data: { errorCount: 1, errorDetails: [{ id: '1', msg: 'made up by the module' }] } })(t), attempts: () => writeAttempts(t), verify: async (asked) => { await t.request({ method: 'GET', url: WRITE_URL, headers: [], body: null, bodyType: null }); return shows('20')(asked); } });
    assert.equal(part.items[0].outcome, O.INDETERMINATE, 'named FAILED by the module, contradicted by the object');
    assert.match(part.items[0].detail, /made up by the module/);
    assert.equal(part.items[1].outcome, O.INDETERMINATE);
    assert.match(part.items[1].detail, /refused by the platform/);
    assert.match(part.anomalies.join(), /does not name 1 target\(s\)/);
    // a conversion whose own answer is unusable (an error it does not attribute to anyone) keeps reading as unknown: only an acknowledgement is overridden
    const u = refusal();
    const unattributed = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: swallowInto({ data: { errorCount: 1, errorDetails: [{ msg: 'system busy' }] } })(u), attempts: () => writeAttempts(u), verify: async (asked) => { await u.request({ method: 'GET', url: WRITE_URL, headers: [], body: null, bodyType: null }); return shows('10')(asked); } });
    assert.deepEqual(outcomes(unattributed), { 1: O.INDETERMINATE, 2: O.INDETERMINATE });
    assert.match(unattributed.items[0].detail, /did not attribute to any target/);
    assert.doesNotMatch(unattributed.anomalies.join(), /turned the platform's refusal into an answer/);
    // controls: the compliant conversion (every target named) is read as before, without an anomaly; so is the plain refusal
    const c = refusal();
    const both = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: swallowInto({ data: { errorCount: 2, errorDetails: [{ id: '1', msg: 'refused' }, { id: '2', msg: 'refused' }] } })(c), verify: shows('10') });
    assert.deepEqual(outcomes(both), { 1: O.FAILED, 2: O.FAILED });
    assert.deepEqual(both.anomalies, []);
    const plainT = refusal();
    const plain = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: () => sendWrite(plainT, SITES.fxg, REQ), verify: shows('10') });
    assert.deepEqual(outcomes(plain), { 1: O.FAILED, 2: O.FAILED });
    assert.equal(plain.platformWrites, 1);
});

test('a wall or a login page met by a write whose failure send() swallowed stops the run all the same (76 / 77): nothing is read further, and the row is unknown', async () => {
    for (const [label, first, kind, exit, sent] of [
        ['a wall', wall, 'wall', EXIT.RISK, true],
        ['a login page', loginPage, 'login', EXIT.AUTH, true],
        ['a login page at the token step (the write itself never left)', LOGIN_STOP, 'login', EXIT.AUTH, false],
    ]) {
        const t = scripted([first]);
        let reads = 0;
        const r = await runWritePlan({
            execute: true, plans: [plan('1'), plan('2')], send: async () => { await sendWrite(t, SITES.fxg, REQ).catch(() => undefined); return { data: {} }; },
            verify: async (asked) => { reads += 1; return rowsShow20(asked); },
        });
        assert.equal(r.stop?.kind, kind, label);
        assert.equal(r.stop?.requestSent, sent, label);
        assert.equal(reads, 0, `${label}: the platform is not read after it said stop`);
        assert.deepEqual(outcomes(r), { 1: O.INDETERMINATE, 2: O.INDETERMINATE }, label);
        assert.equal(writeExit(r).exitCode, exit, label);
    }
    // ... and when send() swallows it and then throws something of its own
    const t = scripted([wall]);
    const r = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { await sendWrite(t, SITES.fxg, REQ).catch(() => undefined); throw new Error('my own error'); }, verify: rowsShow20 });
    assert.equal(r.stop?.kind, 'wall');
    assert.equal(writeExit(r).exitCode, EXIT.RISK);
});

// ---- one run, one write request ---------------------------------------------------------------------------------------------------

test('a run that made a request and then tries another says so: INDETERMINATE for every target, with the reason, whatever send() then returns or throws', async () => {
    const t = scripted([answered(), answered()]);
    // the first one's own answer is returned, the retry was refused and swallowed
    const r = await runWritePlan({
        execute: true, plans: [plan('1'), plan('2')], verify: rowsShow20,
        send: async () => { const first = await sendWrite(t, SITES.fxg, REQ); await sendWrite(t, SITES.fxg, REQ).catch(() => undefined); return first; },
    });
    assert.equal(t.received, 1);
    assert.deepEqual(outcomes(r), { 1: O.OBSERVED_DESIRED_STATE, 2: O.OBSERVED_DESIRED_STATE });
    assert.match(r.items[0].detail, /tried to make 1 more write request\(s\) after one that may already have left/);
    assert.match(r.anomalies.join(), /tried to make 1 more write request\(s\)/);
    assert.equal(r.platformWrites, 1);
    // a per-target loop (one request per target): the first goes, the second is refused — the targets of the second were never written
    const loop = scripted([answered(), answered()]);
    const l = await runWritePlan({
        execute: true, plans: [plan('1'), plan('2')], verify: async (asked) => new Map(asked.map((p) => [p.id, p.id === '1' ? '20' : '10'])),
        send: async (accepted) => { let last; for (const p of accepted) last = await sendWrite(loop, SITES.fxg, { ...REQ, body: JSON.stringify({ id: p.id }) }).catch((e) => e); return last; },
    });
    assert.equal(loop.received, 1, 'one request left');
    assert.deepEqual(outcomes(l), { 1: O.OBSERVED_DESIRED_STATE, 2: O.INDETERMINATE });
    assert.equal(l.platformWrites, 1);
});

// ---- a write made around sendWrite is on the record too ---------------------------------------------------------------------------

test('a write made around sendWrite (t.request, readJson with a POST) is detected: the run is INDETERMINATE and read back — never "nothing was sent"', async () => {
    const post = buildRequest({ site: SITES.fxg, path: '/stock/probe/write', method: 'POST', body: { items: [{ id: '1' }] } });
    const ways = {
        't.request': (t) => t.request(post),
        'readJson': (t) => readJson(t, SITES.fxg, post, { what: 'the write' }),
    };
    for (const [label, way] of Object.entries(ways)) {
        for (const [what, script] of [['the answer was lost', [lost]], ['an empty answer', [ok({}, { text: '' })]], ['it answered', [answered()]]]) {
            const t = recordDirectRequests(scripted(script, { site: SITES.fxg }));
            let reads = 0;
            const reading = readThrough(t);
            const r = await runWritePlan({
                execute: true, plans: [plan('1')], attempts: () => writeAttempts(t),
                describeRequest: () => ({ method: 'POST', path: '/stock/probe/write', body: { items: [{ id: '1' }] } }),
                send: async () => { await way(t).catch(() => undefined); throw new Error('the module gave up'); },
                verify: async (asked) => { reads += 1; return reading(asked); },
            });
            const said = `${label}, ${what}`;
            assert.equal(r.items[0].notSent, undefined, `${said}: never "not sent"`);
            assert.equal(r.items[0].outcome, O.OBSERVED_DESIRED_STATE, said);
            assert.equal(r.platformWrites, 1, said);
            assert.equal(reads, 1, `${said}: read back`);
            assert.equal(r.restore.length, 1, said);
            assert.equal(r.sentAsDescribed, true, `${said}: the request that left is the one that was compared with the description`);
        }
    }
    // the answer of a direct request is not the platform's word: a send() that returns it (or whatever it made of it) is not believed
    const t = recordDirectRequests(scripted([answered()], { site: SITES.fxg }));
    const r = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { const raw = await t.request(post); return { data: JSON.parse(raw.text).data }; }, verify: rowsShow20 });
    assert.equal(r.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.match(r.anomalies.join(), /not the answer of a write request/);
    // a wall met by a direct request that the module swallowed still stops the run
    const w = recordDirectRequests(scripted([wall], { site: SITES.fxg }));
    const rw = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { await w.request(post).catch(() => undefined); return {}; }, verify: rowsShow20 });
    assert.equal(rw.stop?.kind, 'wall');
    assert.equal(writeExit(rw).exitCode, EXIT.RISK);
    // reads are not writes: a GET made inside send() is not on the record (send() failing before any write is still provably "not sent")
    const g = recordDirectRequests(scripted([answered()], { site: SITES.fxg }));
    const rg = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { await g.request(buildRequest({ site: SITES.fxg, path: '/stock/probe/read' })); throw new Error('nothing was written'); } });
    assert.equal(rg.items[0].outcome, O.FAILED);
    assert.equal(rg.items[0].notSent, true);
    assert.equal(rg.platformWrites, 0);
    // outside send() the wrapper is not there at all: a POST read made by the command is an ordinary request
    const o = recordDirectRequests(scripted([answered()], { site: SITES.fxg }));
    await o.request(post);
    assert.equal(o.received, 1);
    assert.equal(recordDirectRequests(o), o, 'wrapping twice is wrapping once');
    // and once a request of the run may have left, no other goes: a direct one after sendWrite is refused before the transport, a sendWrite after a direct one too
    const both = recordDirectRequests(scripted([answered(), answered()], { site: SITES.fxg }));
    const b1 = await runWritePlan({
        execute: true, plans: [plan('1')], verify: rowsShow20,
        send: async () => { const first = await sendWrite(both, SITES.fxg, REQ); await both.request(post).catch(() => undefined); return first; },
    });
    assert.equal(both.received, 1);
    assert.equal(b1.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    const both2 = recordDirectRequests(scripted([answered(), answered()], { site: SITES.fxg }));
    const b2 = await runWritePlan({
        execute: true, plans: [plan('1')], verify: rowsShow20,
        send: async () => { await both2.request(post); return sendWrite(both2, SITES.fxg, REQ); },
    });
    assert.equal(both2.received, 1);
    assert.equal(b2.items[0].outcome, O.OBSERVED_DESIRED_STATE);
});

// A request that carries the ledger's label (purpose: 'write' — the label sendWrite puts on its own request and WRITE_PURPOSE exports) is not thereby
// sendWrite's: the record is told sendWrite's request from any other by a mark only sendWrite has, never by a string a module can copy (F-01, SV-09).
for (const label of [undefined, WRITE_PURPOSE]) {
    const how = label === undefined ? 'unlabelled (control)' : `labelled purpose:'${label}'`;
    const options = label === undefined ? undefined : { purpose: label };
    const POST = () => buildRequest({ site: SITES.fxg, path: '/stock/probe/write', method: 'POST', body: { items: [{ id: '1' }] } });
    const direct = (script) => recordDirectRequests(scripted(script, { site: SITES.fxg }));
    const reached = (t) => t.calls.filter((c) => c.req.method === 'POST').length;

    test(`${how} direct POST before sendWrite: at most ONE write reaches the platform, and the run says it saw a second one`, async () => {
        const t = direct([answered(), answered()]);
        const run = await runWritePlan({ execute: true, plans: [plan('1')], verify: rowsShow20, send: async () => { await t.request(POST(), options); return sendWrite(t, SITES.fxg, REQ); } });
        assert.equal(reached(t), 1, 'a run sends ONE write request');
        assert.notEqual(run.items[0].outcome, O.VERIFIED_SUCCESS, 'never a clean verdict after a second request was attempted');
        assert.equal(run.anomalies.length > 0, true, 'and it says so');
        assert.equal(writeExit(run).exitCode, EXIT.FAILURE);
    });

    test(`${how} direct POST after sendWrite: the second one is refused before the transport, and the run is not VERIFIED`, async () => {
        const t = direct([answered(), answered()]);
        const run = await runWritePlan({
            execute: true, plans: [plan('1')], verify: rowsShow20,
            send: async () => { const first = await sendWrite(t, SITES.fxg, REQ); await t.request(POST(), options).catch(() => undefined); return first; },
        });
        assert.equal(reached(t), 1, 'a run sends ONE write request');
        assert.notEqual(run.items[0].outcome, O.VERIFIED_SUCCESS);
        assert.equal(run.anomalies.length > 0, true);
    });

    test(`${how} direct POST, then send() throws: the run must not say "nothing was sent" — the platform got the POST`, async () => {
        const t = direct([answered()]);
        const run = await runWritePlan({ execute: true, plans: [plan('1')], verify: rowsShow20, send: async () => { await t.request(POST(), options); throw new Error('the module gave up'); } });
        assert.equal(reached(t), 1);
        assert.notEqual(run.items[0].notSent, true, 'never a proof of "not sent" for a request that reached the platform');
        assert.equal(run.platformWrites, 1);
    });

    test(`${how} direct POST that meets a wall (answer swallowed): the run stops with 76 and nothing more is sent`, async () => {
        const t = direct([wall, answered(), answered()]);
        const run = await runWritePlan({ execute: true, plans: [plan('1')], verify: rowsShow20, send: async () => { await t.request(POST(), options).catch(() => undefined); return sendWrite(t, SITES.fxg, REQ); } });
        assert.equal(run.stop?.kind, 'wall');
        assert.equal(writeExit(run).exitCode, EXIT.RISK);
        assert.equal(t.received, 1, 'nothing more reached the platform after the wall: not a second write, not the read-back');
    });

    test(`${how} direct POST made after send() has returned (a timer): refused before the transport — "nothing was sent" stays true`, async () => {
        const t = direct([answered()]);
        const late = [];
        const run = await runWritePlan({
            execute: true, plans: [plan('1')],
            send: async () => { setTimeout(() => { t.request(POST(), options).then(() => late.push('sent'), (e) => late.push(e.kind)); }, 10); throw new Error('the module gave up'); },
        });
        assert.equal(run.items[0].notSent, true);
        await new Promise((resolve) => setTimeout(resolve, 40));
        assert.deepEqual(late, ['not-sent']);
        assert.equal(t.received, 0);
    });
}

test('sendWrite\'s own request is still its own: the mark is carried by the options it passes, invisibly (not enumerable, not copied by a spread), and the ledger label stays a label', async () => {
    const seen = [];
    const t = recordDirectRequests(scripted([answered()], { site: SITES.fxg }));
    const inner = t.request;
    // a layer under the wrapper records the options sendWrite handed it
    const probe = scripted([answered()], { site: SITES.fxg });
    const original = probe.request;
    probe.request = (req, options) => { seen.push(options); return original(req, options); };
    const wrapped = recordDirectRequests(probe);
    const run = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(wrapped, SITES.fxg, REQ), verify: rowsShow20 });
    assert.equal(run.platformWrites, 1);
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0], { timeoutMs: 30000, purpose: WRITE_PURPOSE }, 'what a transport reads from the options is unchanged');
    assert.deepEqual(Object.keys(seen[0]), ['timeoutMs', 'purpose']);
    assert.deepEqual({ ...seen[0] }, { timeoutMs: 30000, purpose: WRITE_PURPOSE });
    assert.equal(typeof inner, 'function');
});

// ---- a wall or a login halts the transport for whatever is written through it next ---------------------------------------------------

test('after a wall or a login page, nothing more is written through that transport — the next run on it is refused before it asks', async () => {
    const t = scripted([wall, answered()]);
    const first = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(t, SITES.fxg, REQ), verify: rowsShow20 });
    assert.equal(first.stop?.kind, 'wall');
    const next = await runWritePlan({ execute: true, plans: [plan('2')], send: () => sendWrite(t, SITES.fxg, REQ), verify: rowsShow20 });
    assert.equal(t.received, 1, 'the second chunk was not sent into the wall');
    assert.equal(next.stop?.kind, 'wall', 'and it says why');
    assert.equal(next.items[0].outcome, O.FAILED);
    assert.equal(next.items[0].notSent, true);
    assert.equal(next.platformWrites, 0);
    assert.equal(writeExit(next).exitCode, EXIT.RISK);
    // another transport is another session: it is not halted by this one
    const other = scripted([answered()]);
    const fine = await runWritePlan({ execute: true, plans: [plan('3')], send: () => sendWrite(other, SITES.fxg, REQ), verify: rowsShow20 });
    assert.equal(fine.items[0].outcome, O.VERIFIED_SUCCESS);
});

// ---- a request still on its way when send() returns ------------------------------------------------------------------------------

test('a send() that returns while its write request is still on its way (no await, no return) is unknown, and a failure that comes later is not an unhandled rejection', async () => {
    const slow = writeTransport({ kind: 'fake', requests: 0, async request() { await new Promise((resolve) => setTimeout(resolve, 15)); throw new Error('the connection failed late'); } });
    let run;
    const unhandled = await unhandledWhile(async () => {
        run = await runWritePlan({
            execute: true, plans: [plan('1')], verify: rowsShow20,
            send: async () => { sendWrite(slow, SITES.fxg, REQ); return { data: {} }; },
        });
    });
    assert.deepEqual(unhandled, []);
    assert.equal(run.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.match(run.anomalies.join(), /returned while 1 write request\(s\) of this run had not finished/);
    assert.equal(run.platformWrites, 1);
});

test('a send() that forgot its await or its return still stops the run at a wall that arrives a moment later: 76, no read-back — the run waits for the requests it knows are still on their way (F-05)', async () => {
    // a platform that answers the write with a wall after 20 ms
    const slowWall = (verdict) => {
        const t = scripted([ok({ code: 0, msg: '', data: {} })]);
        const original = t.request;
        t.request = async (req, options) => {
            if (options?.purpose === 'write') { await new Promise((resolve) => setTimeout(resolve, 20)); return verdict; }
            return original(req, options);
        };
        return t;
    };
    for (const [label, verdict, stop, exit] of [['a 429', wall, 'wall', EXIT.RISK], ['the login words', loginPage, 'login', EXIT.AUTH]]) {
        for (const [how, send] of [
            ['a braced arrow without its return', (t) => async () => { sendWrite(t, SITES.fxg, REQ); }],
            ['a send() that returns something else while the request is on its way', (t) => async () => { sendWrite(t, SITES.fxg, REQ); return { data: {}, envelope: {}, status: 200 }; }],
        ]) {
            const t = slowWall(verdict);
            let reads = 0;
            const r = await runWritePlan({
                execute: true, plans: [plan('1')], send: send(t),
                verify: async (asked) => { reads += 1; return rowsShow20(asked); },
            });
            const said = `${label}, ${how}`;
            assert.equal(r.stop?.kind, stop, `${said}: the wall that came late is this run's stop`);
            assert.equal(writeExit(r).exitCode, exit, said);
            assert.equal(reads, 0, `${said}: nothing was read into the platform that is walling`);
            assert.equal(r.platformWrites, 1, said);
            assert.equal(r.items[0].outcome, O.INDETERMINATE, said);
            assert.match(r.anomalies.join(), /returned while 1 write request\(s\) of this run had not finished/, `${said}: and the run says it was not awaited`);
        }
    }
    // the wait's own timer does not outlive the wait: it is cleared when the requests have ended (and was made not to keep the process alive)
    const cleared = mock.method(globalThis, 'clearTimeout');
    try {
        const tc = slowWall(wall);
        await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { sendWrite(tc, SITES.fxg, REQ); }, verify: rowsShow20 });
        assert.ok(cleared.mock.calls.length >= 1, 'clearTimeout was called for the timer of the wait');
    } finally {
        cleared.mock.restore();
    }
    // the same platform with the await in place: what it always was
    const t = slowWall(wall);
    const awaited = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(t, SITES.fxg, REQ), verify: rowsShow20 });
    assert.equal(awaited.stop?.kind, 'wall');
    assert.equal(writeExit(awaited).exitCode, EXIT.RISK);
});

test('the wait for a request send() did not await is bounded by its own timeout: one that never settles ends the wait and is judged as still on its way (F-05)', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const never = writeTransport({ kind: 'fake', requests: 0, async request() { return new Promise(() => {}); } });
        const pending = runWritePlan({ execute: true, plans: [plan('1')], verify: rowsShow20, send: async () => { sendWrite(never, SITES.fxg, REQ, { timeoutMs: 2000 }); return { data: {} }; } });
        for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); // the run gets as far as waiting
        mock.timers.tick(6999);
        for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
        let settled = false;
        pending.then(() => { settled = true; });
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(settled, false, 'its timeout (2000 ms) and the 5000 the page transport adds are not over yet');
        mock.timers.tick(2);
        const r = await pending;
        assert.equal(r.items[0].outcome, O.OBSERVED_DESIRED_STATE, 'still on its way: unknown, and the read only observes');
        assert.match(r.anomalies.join(), /returned while 1 write request\(s\) of this run had not finished/);
        assert.match(r.items[0].detail, /still on its way/);
        assert.equal(r.platformWrites, 1);
    } finally {
        mock.timers.reset();
    }
});

// ---- the platform a write goes to is the transport's own ----------------------------------------------------------------------------

test('a write that names another site than its transport belongs to is refused before the transport is asked', async () => {
    const t = scripted([answered()], { site: SITES.fxg });
    const r = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(t, SITES.qianchuan, REQ) });
    assert.equal(t.received, 0);
    assert.equal(r.items[0].outcome, O.FAILED);
    assert.equal(r.items[0].notSent, true);
    assert.match(r.items[0].detail, /the write names qianchuan but the transport belongs to fxg/);
    for (const site of [undefined, null, { id: 'qianchuan' }]) {
        const u = scripted([answered()], { site: SITES.fxg });
        const ru = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(u, site, REQ) });
        assert.equal(u.received, 0, `site ${JSON.stringify(site)}`);
        assert.equal(ru.items[0].notSent, true);
    }
    // the same site (or a transport that names none, like a stand-in) is fine
    const ok1 = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(scripted([answered()], { site: SITES.fxg }), SITES.fxg, REQ), verify: rowsShow20 });
    assert.equal(ok1.items[0].outcome, O.VERIFIED_SUCCESS);
});

test('a request that names a target this run did not accept is refused before it is sent: a target that was refused, unchanged or not found is not written', async () => {
    const A = '1000000000000000001';
    const B = '1000000000000000002';
    const C = '1000000000000000003';
    const D = '1000000000000000004';
    const named = (ids) => ({ ...REQ, body: JSON.stringify({ ids }) });
    const plans = () => [plan(A), plan(B, { approvedCurrent: '4' }), plan(C, { blocked: 'locked by the platform' }), plan(D, { noChange: true, desired: '10' })];
    // built from ALL the plans instead of from what was accepted: refused, and the targets that were accepted say nothing was sent
    const t = scripted([answered()]);
    const bad = await runWritePlan({ execute: true, plans: plans(), send: () => sendWrite(t, SITES.fxg, named([A, B, C, D])), verify: rowsShow20 });
    assert.equal(t.received, 0);
    assert.equal(bad.items[0].outcome, O.FAILED);
    assert.equal(bad.items[0].notSent, true);
    assert.match(bad.items[0].detail, /names 3 target\(s\) that are not part of this batch/);
    assert.equal(bad.items[1].outcome, O.STATE_CONFLICT);
    assert.equal(bad.platformWrites, 0);
    // built from what was accepted: sent
    const good = scripted([answered()]);
    const g = await runWritePlan({ execute: true, plans: plans(), send: (accepted) => sendWrite(good, SITES.fxg, named(accepted.map((p) => p.id))), verify: rowsShow20 });
    assert.equal(good.received, 1);
    assert.equal(g.items[0].outcome, O.VERIFIED_SUCCESS);
    // the id has to be named as a whole number: a longer number that contains it is another number
    const longer = scripted([answered()]);
    const l = await runWritePlan({ execute: true, plans: plans(), send: (accepted) => sendWrite(longer, SITES.fxg, { ...REQ, body: JSON.stringify({ ids: accepted.map((p) => p.id), token: `9${B}9` }) }), verify: rowsShow20 });
    assert.equal(longer.received, 1);
    assert.equal(l.items[0].outcome, O.VERIFIED_SUCCESS);
    // ids that do not look like ids (short numbers, words) are never searched for: a stock of 1000 is not a target
    const short = scripted([answered()]);
    const s = await runWritePlan({ execute: true, plans: [plan('7'), plan('1000', { noChange: true, desired: '10' })], send: () => sendWrite(short, SITES.fxg, { ...REQ, body: JSON.stringify({ id: 7, stock: 1000 }) }), verify: rowsShow20 });
    assert.equal(short.received, 1);
    assert.equal(s.items[0].outcome, O.VERIFIED_SUCCESS);
    // the boundary is 8 digits: an 8-digit id is an id (an amount of ten million is not a target's id by accident), a 7-digit one is not searched for without the declaration
    const EIGHT = ['12345678', '87654321'];
    const eight = scripted([answered()]);
    const e8 = await runWritePlan({ execute: true, plans: [plan(EIGHT[0]), plan(EIGHT[1], { blocked: 'locked by the platform' })], send: () => sendWrite(eight, SITES.fxg, named(EIGHT)), verify: rowsShow20 });
    assert.equal(eight.received, 0, 'an 8-digit id is guarded without any declaration');
    assert.equal(e8.items[0].notSent, true);
    // ... unless the plan says its id is what a request names (idInRequest): a short id is then as good a name as a long one, and a request that names a target that is not part of the
    // batch is refused all the same (F-12) — a short number in a request is as likely an amount as an id, so a plan that does not say so is not searched for
    const SHORT = ['1234567', '7654321'];
    const declared = scripted([answered()]);
    const d = await runWritePlan({ execute: true, plans: [plan(SHORT[0], { idInRequest: true }), plan(SHORT[1], { idInRequest: true, blocked: 'locked by the platform' })], send: () => sendWrite(declared, SITES.fxg, named(SHORT)), verify: rowsShow20 });
    assert.equal(declared.received, 0, 'a request built from all the plans is not sent, also with 7-digit ids');
    assert.equal(d.items[0].notSent, true);
    assert.match(d.items[0].detail, /names 1 target\(s\) that are not part of this batch/);
    assert.equal(d.platformWrites, 0);
    const undeclared = scripted([answered()]);
    await runWritePlan({ execute: true, plans: [plan(SHORT[0]), plan(SHORT[1], { blocked: 'locked by the platform' })], send: () => sendWrite(undeclared, SITES.fxg, named(SHORT)), verify: rowsShow20 });
    assert.equal(undeclared.received, 1, 'without the declaration a 7-digit number may be an amount: what it always was');
    const fromAccepted = scripted([answered()]);
    const f = await runWritePlan({ execute: true, plans: [plan(SHORT[0], { idInRequest: true }), plan(SHORT[1], { idInRequest: true, blocked: 'locked by the platform' })], send: (accepted) => sendWrite(fromAccepted, SITES.fxg, named(accepted.map((p) => p.id))), verify: rowsShow20 });
    assert.equal(fromAccepted.received, 1);
    assert.equal(f.items[0].outcome, O.VERIFIED_SUCCESS);
    // only NUMBERS are looked for that way: an id that is a word is never searched for in the text of a request (the letter o is in "stock")
    const words = scripted([answered()]);
    const w = await runWritePlan({ execute: true, plans: [plan('y', { idInRequest: true }), plan('o', { idInRequest: true, blocked: 'locked by the platform' })], send: () => sendWrite(words, SITES.fxg, { ...REQ, body: JSON.stringify({ ids: ['y'], stock: 20 }) }), verify: rowsShow20 });
    assert.equal(words.received, 1);
    assert.equal(w.items[0].outcome, O.VERIFIED_SUCCESS);
    // a declared short id that is also the id of a target of the batch (several SKUs of one product) is named because the batch has it
    const shared = scripted([answered()]);
    const sh = await runWritePlan({ execute: true, plans: [plan('9:1', { idInRequest: true }), plan('9:2', { idInRequest: true, noChange: true, desired: '10' })], platformIdOf: () => '4242424', idKind: 'product', send: () => sendWrite(shared, SITES.fxg, { ...REQ, body: JSON.stringify({ product: '4242424' }) }), verify: rowsShow20, parse: () => ({ failuresById: new Map(), acknowledgedIds: new Set(['4242424']), anomalies: [], hasUnattributedError: false, hasExplicitFailure: false, listEnumerates: false, trustworthy: true }) });
    assert.equal(shared.received, 1);
    assert.equal(sh.items[0].outcome, O.VERIFIED_SUCCESS);
    // many targets that map to one platform id (the SKUs of a product): the product id is named because a target of the batch has it
    const sku = scripted([answered()]);
    const P = '9000000000000000009';
    const k = await runWritePlan({
        execute: true, plans: [plan('1:5'), plan('1:6', { noChange: true, desired: '10' })], platformIdOf: () => P, idKind: 'product',
        send: () => sendWrite(sku, SITES.fxg, { ...REQ, body: JSON.stringify({ product: P }) }),
        verify: rowsShow20, parse: () => ({ failuresById: new Map(), acknowledgedIds: new Set([P]), anomalies: [], hasUnattributedError: false, hasExplicitFailure: false, listEnumerates: false, trustworthy: true }),
    });
    assert.equal(sku.received, 1);
    assert.equal(k.items[0].outcome, O.VERIFIED_SUCCESS);
});

test('what the command described is compared with the request that was sent: only where they differ is said, by name — never a value, never the request itself', async () => {
    const T = '1000000000000000001';
    const ACCOUNT = '7000000000000000001';
    const A = '1000000000000000011';
    const B = '1000000000000000012';
    const requestOf = (over = {}) => buildRequest({ site: SITES.fxg, path: '/stock/update', method: 'POST', query: { aavid: ACCOUNT, page: 1 }, body: { items: [{ id: T, stock: 1000000 }], aavid: ACCOUNT }, ...over });
    const run = (describeRequest, request = requestOf()) => runWritePlan({ execute: true, plans: [plan(T)], verify: rowsShow20, describeRequest, send: () => sendWrite(scripted([answered()]), SITES.fxg, request) });
    const said = { method: 'POST', path: '/stock/update', query: { page: 1, aavid: ACCOUNT }, body: { aavid: ACCOUNT, items: [{ stock: 1000000, id: T }] } };
    // a description that is not the request: said, with the names of what differs — and the request itself is not on the result (a command
    // keeps out of its description what it will not print: the token, the signed URL, the shop; this result must not bring it back)
    const r = await run(() => ({ method: 'POST', path: '/stock/update', body: { described: true } }));
    assert.deepEqual(r.request, { method: 'POST', path: '/stock/update', body: { described: true } }, 'what the command described before sending stays what it is');
    assert.equal(r.sentRequest, undefined);
    assert.equal(r.sentAsDescribed, false);
    assert.match(r.anomalies.join(), /is not the request that was sent: they differ in query\.aavid, query\.page, body\.described, body\.items, body\.aavid$/);
    assert.doesNotMatch(JSON.stringify(r), /7000000000000000001|"stock":/);
    // the description that IS the request (query values compare as text, the body as JSON, the order of keys does not matter)
    const same = await run(() => said);
    assert.equal(same.sentAsDescribed, true);
    assert.equal(same.anomalies.length, 0);
    assert.equal(same.sentRequest, undefined);
    // values are compared, not only names: an amount, or an account, that the description has wrong is found — and is not printed
    const amount = await run(() => ({ ...said, body: { aavid: ACCOUNT, items: [{ stock: 2000000, id: T }] } }));
    assert.equal(amount.sentAsDescribed, false);
    assert.match(amount.anomalies.join(), /they differ in body\.items\[0\]\.stock$/);
    const account = await run(() => ({ ...said, query: { page: 1, aavid: '7000000000000000002' } }));
    assert.match(account.anomalies.join(), /they differ in query\.aavid$/);
    assert.doesNotMatch(JSON.stringify(account), /700000000000000000[12]/);
    // the method is compared as the page writes it (upper case), and a query described as text is the same query as the object of it
    assert.equal((await run(() => ({ ...said, method: 'post' }))).sentAsDescribed, true);
    assert.equal((await run(() => ({ ...said, query: `page=1&aavid=${ACCOUNT}` }))).sentAsDescribed, true);
    assert.match((await run(() => ({ ...said, query: `page=2&aavid=${ACCOUNT}` }))).anomalies.join(), /they differ in query\.page$/);
    // what a command leaves out of its description on purpose agrees with anything: a placeholder, an outline, a whole body it will not print
    const hidden = await run(() => ({ method: 'POST', path: '/stock/update', query: { aavid: '<not printed: the account>', page: '<digits>' }, body: { items: '<not printed: 30000 rows>', aavid: '<digits>' } }));
    assert.equal(hidden.sentAsDescribed, true);
    assert.equal(hidden.anomalies.length, 0);
    assert.equal((await run(() => ({ ...said, body: { outline: true, fields: ['items', 'aavid'] } }))).sentAsDescribed, true);
    assert.equal((await run(() => ({ ...said, body: '<not printed: it encodes the shop>' }))).sentAsDescribed, true);
    // ... but it is not a way to leave a field out: a placeholder for a key that was not sent is a difference, and so is a body that was sent when none was described
    const missing = await run(() => ({ ...said, body: { items: '<rows>', aavid: '<digits>', token: '<not printed>' } }));
    assert.match(missing.anomalies.join(), /they differ in body\.token$/);
    const unannounced = await run(() => ({ method: 'POST', path: '/stock/update', query: said.query }));
    assert.match(unannounced.anomalies.join(), /they differ in body$/);
    // a file upload is not text: what the command says of it is not held to the bytes (the request is a multipart)
    const upload = await run(() => ({ method: 'POST', path: '/stock/update', body: { form: 'multipart/form-data', fileName: 'a.png' } }), { ...REQ, body: null, bodyType: 'multipart', multipart: { fields: [] } });
    assert.equal(upload.sentAsDescribed, true);
    // a body that is not text at all (an object handed over as it is) is not something a description can be held to either
    const objectBody = await run(() => ({ method: 'POST', path: '/stock/update', body: { a: 1 } }), { ...REQ, body: { a: 1 } });
    assert.equal(objectBody.sentAsDescribed, true);
    // no body sent and none described is the same request; a body that is not JSON where JSON was said, and a URL that is not one, are not
    const noBody = await run(() => ({ method: 'POST', path: '/stock/update' }), { ...REQ, body: null, bodyType: null });
    assert.equal(noBody.sentAsDescribed, true);
    assert.equal(noBody.anomalies.length, 0);
    assert.match((await run(() => ({ method: 'POST', path: '/stock/update', body: { a: 1 } }), { ...REQ, body: '{oops' })).anomalies.join(), /they differ in body$/);
    assert.match((await run(() => ({ method: 'POST', path: '/stock/update', body: {} }), { ...REQ, url: 'not a url' })).anomalies.join(), /they differ in url$/);
    // a comparison that cannot be made (a method that throws when it is read as text) is said; the result is not lost and no verdict changes
    // (a method that cannot be read as text at all never gets past the write transport's own record of the request; one that can be read there and then
    // not any more is what reaches the comparison)
    let reads = 0;
    const hostile = await run(() => said, { ...requestOf(), method: { toString() { reads += 1; if (reads > 1) throw new Error('no text'); return 'POST'; } } });
    assert.equal(hostile.sentAsDescribed, undefined);
    assert.match(hostile.anomalies.join(), /could not be compared with the one that was sent/);
    assert.equal(hostile.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.equal(hostile.platformWrites, 1);
    // JSON: a list is compared element by element and as a list (not as whatever has the same length), an object is not a list, numbers and their text agree, and a
    // placeholder may contain a ">"
    const jsonSent = (body) => ({ ...REQ, body: JSON.stringify(body) });
    const jsonRun = (described, sent) => run(() => ({ method: 'POST', path: '/stock/update', body: described }), jsonSent(sent));
    assert.match((await jsonRun({ ids: ['a'] }, { ids: ['a', 'b'] })).anomalies.join(), /they differ in body\.ids$/, 'more elements were sent');
    assert.match((await jsonRun({ ids: ['a', 'b', 'c'] }, { ids: ['a', 'b'] })).anomalies.join(), /they differ in body\.ids$/, 'fewer elements were sent');
    assert.match((await jsonRun({ ids: ['x'] }, { ids: 'x' })).anomalies.join(), /they differ in body\.ids$/, 'a text is not a list of one');
    assert.match((await jsonRun({ items: {} }, { items: [] })).anomalies.join(), /they differ in body\.items$/, 'a list is not an object');
    assert.match((await jsonRun({ items: [] }, { items: {} })).anomalies.join(), /they differ in body\.items$/, 'an object is not a list');
    assert.equal((await jsonRun({ n: 5, m: '6' }, { n: '5', m: 6 })).sentAsDescribed, true, 'a number and its text are the same value');
    assert.equal((await jsonRun({ items: '<not printed: a > b>', n: 1 }, { items: [1, 2, 3], n: 1 })).sentAsDescribed, true, 'a placeholder may hold a ">"');
    // a description that cannot be compared with anything is not compared: nothing is claimed
    const none = await runWritePlan({ execute: true, plans: [plan(T)], verify: rowsShow20, send: () => platformAnswer() });
    assert.equal(none.sentAsDescribed, undefined);
    assert.equal(none.request, undefined);
    // nothing was sent, nothing to say: a preview, a refused request, a run that stopped before its send
    const preview = await runWritePlan({ execute: false, plans: [plan(T)], send: () => platformAnswer(), describeRequest: () => said });
    assert.equal(preview.sentAsDescribed, undefined);
    const refused = await runWritePlan({ execute: true, plans: [plan(T)], describeRequest: () => said, send: () => sendWrite(scripted([{ sent: false, error: 'refused locally' }]), SITES.fxg, REQ) });
    assert.equal(refused.sentAsDescribed, undefined);
    // a text body that is not JSON or a form is compared as the text it is
    const rawSend = (body) => ({ ...REQ, bodyType: 'raw', body });
    assert.equal((await run(() => ({ method: 'POST', path: '/stock/update', body: 'a=1&b=2' }), rawSend('a=1&b=2'))).sentAsDescribed, true);
    assert.match((await run(() => ({ method: 'POST', path: '/stock/update', body: 'a=1&b=3' }), rawSend('a=1&b=2'))).anomalies.join(), /they differ in body$/);
    // a body too big to print is still compared (and is not printed)
    const big = { ...REQ, body: JSON.stringify({ items: Array.from({ length: 30000 }, (_, i) => ({ n: i })) }) };
    const huge = await run(() => ({ method: 'POST', path: '/stock/update', body: { items: '<not printed: 30000 rows>' } }), big);
    assert.equal(huge.sentAsDescribed, true);
    assert.ok(JSON.stringify(huge).length < 20000);
    const hugeOther = await run(() => ({ method: 'POST', path: '/stock/update', body: { rows: '<not printed: 30000 rows>' } }), big);
    assert.match(hugeOther.anomalies.join(), /they differ in body\.rows, body\.items$/);
    // a description that is itself JSON text is that JSON; text that is not JSON is text
    assert.equal((await run(() => ({ ...said, body: JSON.stringify(said.body) }))).sentAsDescribed, true);
    assert.match((await run(() => ({ ...said, body: 'not json at all' }))).anomalies.join(), /they differ in body$/);
    // a form body is compared with its description as text fields (the page's own encoding: numbers and booleans are their text)
    const formOf = (body) => buildRequest({ site: SITES.fxg, path: '/order/remark', method: 'POST', bodyType: 'form', body });
    const formSame = await run(() => ({ method: 'POST', path: '/order/remark', body: { remark: 'x y', star: 4, order: T } }), formOf({ order: T, star: 4, remark: 'x y' }));
    assert.equal(formSame.sentAsDescribed, true);
    const formOther = await run(() => ({ method: 'POST', path: '/order/remark', body: { remark: 'x y', star: 5, order: T } }), formOf({ order: T, star: 4, remark: 'x y' }));
    assert.equal(formOther.sentAsDescribed, false);
    assert.match(formOther.anomalies.join(), /they differ in body\.star$/);
    // a list or an object in a query or a form is written the way the page writes it: the key repeated, `k[]`, `k[0]`, `k[sub]`, or its JSON text in one field (what buildRequest does)
    const queryOf = (query) => buildRequest({ site: SITES.fxg, path: '/stock/update', method: 'POST', query, body: {} });
    for (const [label, sentQuery, describedQuery, sameQuery] of [
        ['a list written as JSON text (buildRequest)', { ids: [A, B], n: 1 }, { ids: [A, B], n: 1 }, true],
        ['a list as JSON text, another element', { ids: [A, B] }, { ids: [A, T] }, false],
        ['an object written as JSON text', { filter: { a: 1, b: [2] } }, { filter: { a: 1, b: [2] } }, true],
        ['an object, another value', { filter: { a: 1 } }, { filter: { a: 2 } }, false],
    ]) {
        const result = await run(() => ({ method: 'POST', path: '/stock/update', query: describedQuery, body: {} }), queryOf(sentQuery));
        assert.equal(result.sentAsDescribed, sameQuery, label);
    }
    const queryText = (text) => ({ ...REQ, url: `${WRITE_URL}?${text}` });
    for (const [label, text, describedQuery, sameQuery] of [
        ['a key repeated', `ids=${A}&ids=${B}`, { ids: [A, B] }, true],
        ['brackets', `ids[]=${A}&ids[]=${B}`, { ids: [A, B] }, true],
        ['indices', `ids[0]=${A}&ids[1]=${B}`, { ids: [A, B] }, true],
        ['indices in another order', `ids[0]=${A}&ids[1]=${B}`, { ids: [B, A] }, false],
        ['an object, nested', 'filter[a]=1&filter[b]=2', { filter: { a: 1, b: 2 } }, true],
        ['an object, nested, another value', 'filter[a]=1&filter[b]=2', { filter: { a: 1, b: 3 } }, false],
        ['a placeholder for a whole object', 'filter[a]=1&filter[b]=2&x=1', { filter: '<not printed>', x: 1 }, true],
        ['a placeholder for a whole list', `ids[]=${A}&ids[]=${B}`, { ids: '<rows>' }, true],
        ['a placeholder for a name that was not sent', 'x=1', { x: 1, filter: '<not printed>' }, false],
        ['a field that is sent and not described', 'x=1&y=2', { x: 1 }, false],
        ['the whole query as a placeholder', 'x=1&y=2', '<not printed: it is signed>', true],
    ]) {
        const result = await run(() => ({ method: 'POST', path: '/stock/update', query: describedQuery, body: '{}' }), queryText(text));
        assert.equal(result.sentAsDescribed, sameQuery, label);
    }
    // a form with objects: nested fields (`k[sub]`) or the JSON text of the object in one field; a placeholder stands for all the fields under its name
    const nestedForm = (text, described) => run(() => ({ method: 'POST', path: '/stock/update', body: described }), { ...REQ, bodyType: 'form', body: text });
    assert.equal((await nestedForm('meta[a]=1&meta[b]=2&x=3', { meta: { a: 1, b: 2 }, x: 3 })).sentAsDescribed, true);
    assert.equal((await nestedForm(`meta=${encodeURIComponent('{"a":1,"b":2}')}&x=3`, { meta: { a: 1, b: 2 }, x: 3 })).sentAsDescribed, true);
    assert.equal((await nestedForm('meta[a]=1&meta[b]=2&x=3', { meta: '<not printed>', x: 3 })).sentAsDescribed, true);
    assert.match((await nestedForm('meta[a]=1&meta[b]=2&x=3', { meta: { a: 1, b: 9 }, x: 3 })).anomalies.join(), /they differ in body\.meta\[b\]$/);
    assert.match((await nestedForm('x=3', { meta: '<not printed>', x: 3 })).anomalies.join(), /they differ in body\.meta$/);
    // a field the command gives as a placeholder (the token it will not print) agrees with whatever was sent there, and a nested one is a field of its own
    const formHidden = await run(() => ({ method: 'POST', path: '/order/remark', body: { remark: 'x y', order: '<digits>', csrf: '<not printed>', meta: { a: 1 } } }), formOf({ order: T, csrf: 'tok-1', remark: 'x y', 'meta[a]': 1 }));
    assert.equal(formHidden.sentAsDescribed, true);
    // a form field that is a list is written the page's way (`k[]=a&k[]=b`, or the key repeated) and described as { k: [a, b] }: the same fields —
    // the order of a list matters, the order of the fields does not, and a list that the page writes as JSON text in one field is that list too
    const listRun = (body, described) => runWritePlan({
        execute: true, plans: [plan(A), plan(B)], verify: rowsShow20, send: () => sendWrite(scripted([answered()]), SITES.fxg, { ...REQ, bodyType: 'form', body }),
        describeRequest: () => ({ method: 'POST', path: '/stock/update', body: described }),
    });
    for (const [label, text, described, sameRequest] of [
        ['brackets', `product_ids[]=${A}&product_ids[]=${B}&channel=10`, { product_ids: [A, B], channel: 10 }, true],
        ['brackets, one element', `product_ids[]=${A}&channel=10`, { channel: '10', product_ids: [A] }, true],
        ['the key repeated', `ids=${A}&ids=${B}`, { ids: [A, B] }, true],
        ['the list as JSON text in one field', `ids=${encodeURIComponent(JSON.stringify([A, B]))}`, { ids: [A, B] }, true],
        ['a list in another order', `product_ids[]=${A}&product_ids[]=${B}`, { product_ids: [B, A] }, false],
        ['another element', `product_ids[]=${A}&product_ids[]=${B}`, { product_ids: [A, A] }, false],
        ['a field that is not there', `product_ids[]=${A}&product_ids[]=${B}&extra=1`, { product_ids: [A, B] }, false],
        ['a field that is described and not sent', `product_ids[]=${A}`, { product_ids: [A], extra: '1' }, false],
        ['a list that is only a value', `product_ids[]=${A}`, { product_ids: A }, true],
        ['a list that differs only in a value that is not its last', `ids=${A}&ids=${B}`, { ids: [B, B] }, false],
        ['fewer elements than were sent', `product_ids[]=${A}&product_ids[]=${B}`, { product_ids: [A] }, false],
        ['more elements than were sent', `product_ids[]=${A}`, { product_ids: [A, B] }, false],
        ['a placeholder for one element of a list', `ids=${A}&ids=${B}`, { ids: ['<not printed>', B] }, true],
        ['a placeholder for one element of a list, another element after it', `ids=${A}&ids=${T}`, { ids: ['<not printed>', B] }, false],
        ['a form described as the text it is', `product_ids[]=${A}&channel=10`, `product_ids[]=${A}&channel=10`, true],
        ['a form described as text that is another form', `product_ids[]=${A}&channel=10`, `product_ids[]=${A}&channel=11`, false],
    ]) {
        const result = await listRun(text, described);
        assert.equal(result.sentAsDescribed, sameRequest, label);
        assert.equal(result.anomalies.some((a) => /they differ in body/.test(a)), !sameRequest, label);
    }
});

// ---- what sendWrite gives back is the platform's word as it was read ------------------------------------------------------------------------

test('what sendWrite returns is frozen, all the way down: a send() that alters the platform\'s word before handing it back has failed after the write left — INDETERMINATE, never the altered answer', async () => {
    const t = scripted([ok({ code: 0, msg: '', data: { list: [], errorCount: 1, errorDetails: [{ id: '1', msg: 'no stock left' }] } })]);
    const frozen = [];
    const run = await runWritePlan({
        execute: true, plans: [plan('1')], verify: rowsShow20,
        send: async () => {
            const a = await sendWrite(t, SITES.fxg, REQ);
            frozen.push(Object.isFrozen(a), Object.isFrozen(a.data), Object.isFrozen(a.envelope), Object.isFrozen(a.data.errorDetails), Object.isFrozen(a.data.errorDetails[0]));
            a.data.errorCount = 0;
            a.data.errorDetails.length = 0;
            return a;
        },
    });
    assert.deepEqual(frozen, [true, true, true, true, true]);
    assert.equal(run.items[0].outcome, O.OBSERVED_DESIRED_STATE, 'unknown, and the read-back only observes');
    assert.match(run.items[0].detail, /an unexpected error came while sending \(Cannot assign to read only property 'errorCount'/);
    assert.equal(run.platformWrites, 1);
    assert.equal(run.restore.length, 1);
    // the unaltered answer is read as it always was: the platform named the target as failed
    const honest = await runWritePlan({ execute: true, plans: [plan('1')], verify: async (asked) => new Map(asked.map((p) => [p.id, '10'])), send: () => sendWrite(scripted([ok({ code: 0, msg: '', data: { list: [], errorCount: 1, errorDetails: [{ id: '1', msg: 'no stock left' }] } })]), SITES.fxg, REQ) });
    assert.equal(honest.items[0].outcome, O.FAILED);
    assert.match(honest.items[0].detail, /no stock left/);
});

// ---- a write that comes after the run is over, or from inside another run ----------------------------------------------------------------------

test('a write request made after send() has returned (a timer, a callback that outlived it) is refused: the run said "nothing was sent" and that must stay true — nothing reaches the transport', async () => {
    const t = scripted([answered(), answered()]);
    const late = [];
    const run = await runWritePlan({
        execute: true, plans: [plan('1')],
        // send() fails at once; the write is attempted a moment later, from a timer that keeps the run's async context
        send: async () => { setTimeout(() => { sendWrite(t, SITES.fxg, REQ).then(() => late.push('sent'), (e) => late.push(e.kind)); }, 10); throw new Error('the module gave up'); },
    });
    assert.equal(run.items[0].notSent, true, 'at the end of the run nothing had been sent');
    assert.equal(run.platformWrites, 0);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(late, ['not-sent'], 'refused before the transport was asked');
    assert.equal(t.received, 0, 'so "nothing was sent" is still true');
    assert.equal(writeAttempts(t), 1, 'and it is counted as an entry, like every call that reaches sendWrite');
    // the same for a request made around sendWrite through a transport under the record
    const d = recordDirectRequests(scripted([answered()], { site: SITES.fxg }));
    const lateDirect = [];
    await runWritePlan({
        execute: true, plans: [plan('1')],
        send: async () => { setTimeout(() => { d.request(buildRequest({ site: SITES.fxg, path: '/stock/probe/write', method: 'POST', body: {} })).then(() => lateDirect.push('sent'), (e) => lateDirect.push(e.kind)); }, 10); throw new Error('the module gave up'); },
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(lateDirect, ['not-sent']);
    assert.equal(d.received, 0);
    // a read made late is a read: it goes
    const r = recordDirectRequests(scripted([answered()], { site: SITES.fxg }));
    let read;
    await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { setTimeout(() => { read = r.request(buildRequest({ site: SITES.fxg, path: '/stock/probe/read' })); }, 10); throw new Error('the module gave up'); } });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal((await read).sent, true);
});

test('a run started from inside the send() of another run is refused: its write would be on nobody\'s record — a preview there is harmless', async () => {
    const t = scripted([answered(), answered()]);
    let inner;
    const outer = await runWritePlan({
        execute: true, plans: [plan('1')], verify: rowsShow20,
        send: async () => {
            inner = await runWritePlan({ execute: true, plans: [plan('2')], send: () => sendWrite(t, SITES.fxg, REQ) }).catch((e) => e);
            throw new Error('the outer send gave up');
        },
    });
    assert.equal(inner.exitCode, EXIT.USAGE);
    assert.match(inner.message, /runWritePlan with execute: true may not be called from the send\(\) of another run/);
    assert.equal(t.received, 0, 'nothing was sent');
    assert.equal(outer.items[0].notSent, true, 'the outer run made no request either');
    const preview = await runWritePlan({
        execute: true, plans: [plan('1')], verify: rowsShow20,
        send: async () => { const p = await runWritePlan({ execute: false, plans: [plan('2')], send: () => platformAnswer() }); assert.equal(p.platformWrites, 0); return platformAnswer({ list: [{ id: '1' }] }); },
    });
    assert.equal(preview.items[0].outcome, O.VERIFIED_SUCCESS);
});

// ---- what the guards look at in a request, and what counts as a write ------------------------------------------------------------------------

test('a request whose fields throw when read is refused with proof — no transport can send it — and is FAILED, notSent, not "may have left"', async () => {
    const hostile = () => ({ method: 'POST', headers: [], bodyType: 'json', get url() { throw new Error('a getter that throws'); }, get body() { throw new Error('a getter that throws'); } });
    const t = scripted([answered()]);
    const e = await insideSend(() => sendWrite(t, SITES.fxg, hostile())).then(() => null, (x) => x);
    assert.ok(e instanceof WriteSendError);
    assert.equal(e.kind, 'not-sent');
    assert.match(e.message, /the request cannot be read \(a getter that throws\); nothing was sent/);
    assert.equal(t.received, 0);
    // through a run, with something to check the request against (a target that is not in the batch) and without
    for (const plans of [[plan('1')], [plan('1000000000000000001'), plan('1000000000000000002', { blocked: 'locked' })]]) {
        const u = scripted([answered()]);
        const run = await runWritePlan({ execute: true, plans, send: () => sendWrite(u, SITES.fxg, hostile()) });
        assert.equal(run.items[0].outcome, O.FAILED);
        assert.equal(run.items[0].notSent, true);
        assert.equal(run.platformWrites, 0);
        assert.equal(u.received, 0);
    }
});

test('a target outside the batch is found in the URL of the request as well as in its body', async () => {
    const A = '1000000000000000001';
    const B = '1000000000000000002';
    for (const [label, request] of [
        ['in the query', { ...REQ, url: `${WRITE_URL}?id=${B}`, body: JSON.stringify({ ids: [A] }) }],
        ['in the path', { ...REQ, url: `https://fxg.jinritemai.com/stock/${B}/update`, body: JSON.stringify({ ids: [A] }) }],
        ['in the body', { ...REQ, body: JSON.stringify({ ids: [A, B] }) }],
    ]) {
        const t = scripted([answered()]);
        const run = await runWritePlan({ execute: true, plans: [plan(A), plan(B, { blocked: 'locked' })], send: () => sendWrite(t, SITES.fxg, request) });
        assert.equal(t.received, 0, label);
        assert.match(run.items[0].detail, /names 1 target\(s\) that are not part of this batch/, label);
    }
});

test('reads are not writes: a GET, a HEAD and a request with no method made through a transport under the record inside send() are not on the record; a POST is', async () => {
    for (const method of ['GET', 'get', 'HEAD', undefined]) {
        const t = recordDirectRequests(scripted([answered(), answered()], { site: SITES.fxg }));
        const run = await runWritePlan({
            execute: true, plans: [plan('1')],
            send: async () => { await t.request({ url: `${WRITE_URL}?read=1`, ...(method === undefined ? {} : { method }), headers: [], body: null, bodyType: null }); throw new Error('nothing was written'); },
        });
        assert.equal(run.items[0].notSent, true, String(method));
        assert.equal(run.platformWrites, 0, String(method));
        assert.equal(t.received, 1, `${method}: the read went`);
    }
    const t = recordDirectRequests(scripted([answered()], { site: SITES.fxg }));
    const run = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { await t.request({ method: 'POST', url: WRITE_URL, headers: [], body: '{}', bodyType: 'json' }); throw new Error('gave up'); } });
    assert.equal(run.platformWrites, 1);
    // wrapping a transport twice is wrapping it once: a request goes through both layers and is one request, not a second one refused by the first
    const twice = recordDirectRequests(recordDirectRequests(scripted([answered()], { site: SITES.fxg })));
    const r2 = await runWritePlan({ execute: true, plans: [plan('1')], verify: rowsShow20, send: async () => { await twice.request({ method: 'POST', url: WRITE_URL, headers: [], body: '{}', bodyType: 'json' }); throw new Error('gave up'); } });
    assert.equal(twice.received, 1, 'the request reached the transport once');
    assert.equal(r2.platformWrites, 1);
});

test('a wall or a login the transport throws at a request made around sendWrite, or answers to it, stops the run all the same and halts the transport for the next write', async () => {
    const post = buildRequest({ site: SITES.fxg, path: '/stock/probe/write', method: 'POST', body: {} });
    for (const [label, err, kind, exit] of [
        ['a wall thrown', new DyError('RISK_CONTROL', 'a wall', { exitCode: EXIT.RISK }), 'wall', EXIT.RISK],
        ['a login thrown', new DyError('SESSION_EXPIRED', 'the login is gone', { exitCode: EXIT.AUTH }), 'login', EXIT.AUTH],
    ]) {
        const t = recordDirectRequests({ kind: 'fake', site: SITES.fxg, requests: 0, async request() { t.requests += 1; throw err; } }, { execute: true });
        let reads = 0;
        const run = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { await t.request(post).catch(() => undefined); return {}; }, verify: async (asked) => { reads += 1; return rowsShow20(asked); } });
        assert.equal(run.stop?.kind, kind, label);
        assert.equal(reads, 0, `${label}: nothing is read after it`);
        assert.equal(writeExit(run).exitCode, exit, label);
    }
    // a wall ANSWERED to a direct request: the transport is halted for the next run (its write is refused before the transport is asked)
    const w = recordDirectRequests(scripted([wall, answered()], { site: SITES.fxg }));
    await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { await w.request(post).catch(() => undefined); return {}; } });
    const before = w.received;
    const next = await runWritePlan({ execute: true, plans: [plan('2')], send: () => sendWrite(w, SITES.fxg, REQ) });
    assert.equal(w.received, before, 'the next write never reached the transport');
    assert.equal(next.stop?.kind, 'wall');
    assert.equal(next.items[0].notSent, true);
});

test('a stop the anti-forgery token step met (the write itself never left) still stops the run when send() swallowed it and threw something else', async () => {
    for (const [label, step, kind, exit] of [
        ['a login', LOGIN_STOP, 'login', EXIT.AUTH],
        ['a wall', { sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 429, headerNames: [] } }, 'wall', EXIT.RISK],
    ]) {
        const t = scripted([step]);
        const run = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { await sendWrite(t, SITES.fxg, REQ).catch(() => undefined); throw new Error('the module gave up'); } });
        assert.equal(run.stop?.kind, kind, label);
        assert.equal(run.stop?.requestSent, false, label);
        assert.equal(run.items[0].notSent, true, label);
        assert.equal(run.platformWrites, 0, label);
        assert.equal(writeExit(run).exitCode, exit, label);
    }
});

test('a business refusal is believed only when it is the only request the run tried: a send() that tried a second one and then threw the first one\'s refusal is unknown, not FAILED', async () => {
    const t = scripted([ok({ code: 40001, msg: 'no stock left' }), answered()]);
    const run = await runWritePlan({
        execute: true, plans: [plan('1')], verify: async (asked) => new Map(asked.map((p) => [p.id, '10'])),
        send: async () => { const first = await sendWrite(t, SITES.fxg, REQ).catch((e) => e); await sendWrite(t, SITES.fxg, REQ).catch(() => undefined); throw first; },
    });
    assert.equal(t.received, 1);
    assert.equal(run.items[0].outcome, O.INDETERMINATE, 'the read-back shows the old value, but the refusal is not what the run may say: a second request was tried');
    assert.match(run.anomalies.join(), /tried to make 1 more write request/);
    // the same refusal thrown by a send() that tried nothing else is the platform's word
    const single = await runWritePlan({ execute: true, plans: [plan('1')], verify: async (asked) => new Map(asked.map((p) => [p.id, '10'])), send: () => sendWrite(scripted([ok({ code: 40001, msg: 'no stock left' })]), SITES.fxg, REQ) });
    assert.equal(single.items[0].outcome, O.FAILED);
});

test('what was sent is compared the way it was sent: a repeated query key keeps every value, a number above 2^53 keeps its digits, and a description that differs in method or path is said to differ', async () => {
    const T = '1000000000000000001';
    const t = () => scripted([answered()]);
    const sent = { ...REQ, url: `${WRITE_URL}?a=1&a=2&b=3`, body: `{"n":${T},"m":7000000000000000001}` };
    const r = await runWritePlan({ execute: true, plans: [plan(T)], verify: rowsShow20, describeRequest: () => ({ method: 'PUT', path: '/other/path' }), send: () => sendWrite(t(), SITES.fxg, sent) });
    assert.equal(r.sentAsDescribed, false);
    assert.match(r.anomalies.join(), /they differ in method, path, query\.a, query\.b, body$/);
    const asSent = await runWritePlan({ execute: true, plans: [plan(T)], verify: rowsShow20, describeRequest: () => ({ method: 'POST', path: '/stock/update', query: { a: [1, 2], b: 3 }, body: { n: T, m: '7000000000000000001' } }), send: () => sendWrite(t(), SITES.fxg, sent) });
    assert.equal(asSent.sentAsDescribed, true, 'a repeated key is a list, and a number a double cannot hold is compared by its digits');
    const later = await runWritePlan({ execute: true, plans: [plan(T)], verify: rowsShow20, describeRequest: () => ({ method: 'POST', path: '/stock/update', query: { a: [1, 3], b: 3 }, body: { n: T, m: '7000000000000000001' } }), send: () => sendWrite(t(), SITES.fxg, sent) });
    assert.match(later.anomalies.join(), /they differ in query\.a$/);
    // a description that spells an id as the number a double made of it is not the request that went
    const rounded = await runWritePlan({ execute: true, plans: [plan(T)], verify: rowsShow20, describeRequest: () => ({ method: 'POST', path: '/stock/update', query: { a: [1, 2], b: 3 }, body: { n: T, m: 7000000000000000001 } }), send: () => sendWrite(t(), SITES.fxg, sent) });
    assert.match(rounded.anomalies.join(), /they differ in body\.m$/);
    // one difference at a time
    for (const [label, described, part] of [
        ['method', { method: 'PUT', path: '/stock/update', body: {} }, 'method'],
        ['path', { method: 'POST', path: '/stock/other', body: {} }, 'path'],
        ['query', { method: 'POST', path: '/stock/update', query: { a: 1 }, body: {} }, 'query\\.a'],
    ]) {
        const one = await runWritePlan({ execute: true, plans: [plan(T)], verify: rowsShow20, describeRequest: () => described, send: () => sendWrite(t(), SITES.fxg, REQ) });
        assert.equal(one.sentAsDescribed, false, label);
        assert.match(one.anomalies.join(), new RegExp(`they differ in ${part}$`), label);
    }
    // more than a few differences are counted, not all listed
    const many = await runWritePlan({ execute: true, plans: [plan(T)], verify: rowsShow20, describeRequest: () => ({ method: 'PUT', path: '/x', query: { p: 1, q: 2, r: 3 }, body: { s: 1, t: 2 } }), send: () => sendWrite(t(), SITES.fxg, REQ) });
    assert.match(many.anomalies.join(), /they differ in method, path, query\.p, query\.q, query\.r, body\.s \(and 1 more\)$/);
});

test('a write request the page\'s network events show more than once is said so, whatever the answer was — and no verdict changes: the read-back decides (S-07b)', async () => {
    const signing = (ambiguous) => ({ signing: { observed: true, ambiguous, addedParams: [], headerNames: [] } });
    const SAID = /network events show the write request more than once/;
    for (const [label, script, said] of [
        ['seen twice, answered', ok({ code: 0, msg: '', data: {} }, signing(true)), true],
        ['seen once, answered', ok({ code: 0, msg: '', data: {} }, signing(false)), false],
        ['no signing information (an HTTP transport)', answered(), false],
        ['seen twice, refused by the platform', ok({ code: 40001, msg: 'no stock left' }, signing(true)), true],
        ['seen twice, the answer lost', { ...lost, ...signing(true) }, true],
    ]) {
        const r = await runWritePlan({ execute: true, plans: [plan('1')], verify: rowsShow20, send: () => sendWrite(scripted([script]), SITES.fxg, REQ) });
        assert.equal(r.anomalies?.some((a) => SAID.test(a)) ?? false, said, label);
        assert.equal(r.platformWrites, 1, label);
    }
    // the verdict is the same as without it
    const twice = await runWritePlan({ execute: true, plans: [plan('1')], verify: rowsShow20, send: () => sendWrite(scripted([ok({ code: 0, msg: '', data: {} }, signing(true))]), SITES.fxg, REQ) });
    assert.equal(twice.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.equal(writeExit(twice).exitCode, 0);
    // one request of the run that was seen twice is enough, however many the run tried (the second was refused)
    const two = scripted([ok({ code: 0, msg: '', data: {} }, signing(true)), answered()]);
    const tried = await runWritePlan({ execute: true, plans: [plan('1')], verify: rowsShow20, send: async () => { const first = await sendWrite(two, SITES.fxg, REQ); await sendWrite(two, SITES.fxg, REQ).catch(() => undefined); return first; } });
    assert.equal(two.received, 1);
    assert.ok(tried.anomalies.some((a) => SAID.test(a)));
    // a request made around sendWrite says it too
    const post = buildRequest({ site: SITES.fxg, path: '/stock/probe/write', method: 'POST', body: { items: [{ id: '1' }] } });
    const direct = recordDirectRequests(scripted([ok({ code: 0, msg: '', data: {} }, signing(true))], { site: SITES.fxg }));
    const d = await runWritePlan({ execute: true, plans: [plan('1')], verify: rowsShow20, send: async () => { await direct.request(post).catch(() => undefined); throw new Error('the module gave up'); } });
    assert.ok(d.anomalies.some((a) => SAID.test(a)));
});

test('the URL of the platform the tests talk to is the one the helpers use', () => {
    assert.equal(WRITE_URL, REQ.url);
});
