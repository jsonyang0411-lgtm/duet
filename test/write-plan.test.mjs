import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError, EXIT } from '../src/errors.mjs';
import { makeItem } from '../src/outcome.mjs';
import { readJson } from '../src/read.mjs';
import { SITES } from '../src/sites.mjs';
import { finishWrite } from '../src/write-command.mjs';
import { insideSend, platformAnswer, readThrough, writeTransport } from './write-helpers.mjs';
import {
    OUTCOME, WRITE_PURPOSE, WriteSendError, attributeOutcome, classifyWriteAnswer, parseWriteResponse, platformId, runWritePlan, safeText,
    sendWrite, settleUndecided, stopOf, writeAttempts, writeExit,
} from '../src/write-plan.mjs';

// Everything here is made up: ids, values, platform words.
const O = OUTCOME;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const URL_ = 'https://fxg.jinritemai.com/stock/update';
const REQ = { method: 'POST', url: URL_, headers: [], body: '{}', bodyType: 'json' };

/** sendWrite made the only way a write can be made: from the send() of a run. */
const wrote = (t, site, request, options) => insideSend(() => sendWrite(writeTransport(t), site, request, options));

const plan = (id, over = {}) => ({ id, current: '10', desired: '20', ...over });
const outcomes = (run) => Object.fromEntries(run.items.map((it) => [it.targetId, it.outcome]));
/** The write requests a transport stand-in was handed (sendWrite labels them; the reads of a read-back are not among them). */
const writesOf = (t) => t.calls.filter((c) => c.options?.purpose === 'write');
const counter = () => {
    const c = { n: 0, last: undefined };
    const fn = (...a) => { c.n += 1; c.last = a; };
    Object.defineProperty(fn, 'last', { get: () => c.last });
    return Object.assign(fn, { calls: () => c.n });
};

/** A run whose send() answers `answer` and whose read-back returns `observed` (id -> value) — both counted. */
function harness({ answer = { data: {} }, observed = null, sendError = null, verifyError = null, ...over } = {}) {
    const sends = counter();
    const verifies = counter();
    const run = (args) => runWritePlan({
        execute: true,
        send: async (accepted) => { sends(accepted); if (sendError) throw sendError; return platformAnswer(answer.data ?? {}); },
        verify: async (plans) => { verifies(plans); if (verifyError) throw verifyError; return new Map(plans.filter((p) => observed?.[p.id] !== undefined).map((p) => [p.id, observed[p.id]])); },
        ...over, ...args,
    });
    return { run, sends, verifies };
}

// ---- preview --------------------------------------------------------------------------------------------------------

test('a preview sends and reads nothing: every target shows what it reads and what it would become', async () => {
    const h = harness();
    const conflict = counter();
    const r = await h.run({ execute: false, plans: [plan('1'), plan('2', { noChange: true, desired: '10' }), plan('3', { approvedCurrent: '10', conflictCheck: conflict })] });
    assert.equal(h.sends.calls(), 0);
    assert.equal(h.verifies.calls(), 0);
    assert.equal(conflict.calls(), 0, 'the conflict re-read is part of executing, not of previewing');
    assert.equal(r.platformWrites, 0);
    assert.deepEqual(outcomes(r), { 1: O.PREVIEW, 2: O.NO_CHANGE_NEEDED, 3: O.PREVIEW });
    assert.equal(r.summary.overall, 'PREVIEW_ONLY');
    assert.deepEqual(r.items[0].currentValue, '10');
    assert.deepEqual(r.items[0].desiredValue, '20');
    assert.deepEqual(r.restore, []);
});

test('with everything already at the requested value nothing is sent, even with execute', async () => {
    const h = harness();
    const r = await h.run({ plans: [plan('1', { noChange: true }), plan('2', { noChange: true })] });
    assert.equal(h.sends.calls(), 0);
    assert.equal(r.summary.overall, 'NO_CHANGE');
    assert.equal(r.platformWrites, 0);
});

test('a target that was not found or is blocked is never sent: the preview says why, a run reports FAILED with notSent', async () => {
    const plans = () => [plan('1'), plan('2', { located: false }), plan('3', { blocked: ['locked by the platform'], previewDetail: 'the switch is locked' })];
    const p = await harness().run({ execute: false, plans: plans() });
    assert.match(p.items[1].detail, /not found/);
    assert.equal(p.items[2].detail, 'the switch is locked');
    assert.equal(p.items[2].blocked, true);
    const h = harness({ observed: { 1: '20' } });
    const r = await h.run({ plans: plans() });
    assert.deepEqual(h.sends.last[0].map((p) => p.id), ['1'], 'only the target that was found and not blocked was sent');
    assert.deepEqual(outcomes(r), { 1: O.VERIFIED_SUCCESS, 2: O.FAILED, 3: O.FAILED });
    assert.equal(r.items[1].notSent, true);
    assert.equal(r.items[2].notSent, true);
    assert.equal(r.summary.overall, 'PARTIAL');
    assert.equal(r.platformWrites, 1);
});

// ---- the preview ----------------------------------------------------------------------------------------------------

test('a preview shows a target whose approved baseline no longer holds as STATE_CONFLICT — a run would refuse it — and still exits 0', async () => {
    const h = harness();
    const r = await h.run({ execute: false, plans: [plan('1', { approvedCurrent: '99' }), plan('2'), plan('3', { approvedCurrent: '10' })] });
    assert.deepEqual(outcomes(r), { 1: O.STATE_CONFLICT, 2: O.PREVIEW, 3: O.PREVIEW });
    assert.match(r.items[0].detail, /the approved baseline was 99, but this target currently reads 10; a run with --execute would not send it/);
    assert.equal(r.summary.overall, 'PREVIEW_ONLY');
    assert.equal(r.executed, false);
    assert.equal(r.platformWrites, 0);
    assert.equal(h.sends.calls(), 0);
    const exit = writeExit(r);
    assert.equal(exit.exitCode, EXIT.OK);
    assert.match(exit.warning, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute \(STATE_CONFLICT\)/);
    // nothing would be sent at all: the headline says REFUSED, the exit code still says the preview itself worked
    const all = await harness().run({ execute: false, plans: [plan('1', { approvedCurrent: '99' })] });
    assert.equal(all.summary.overall, 'REFUSED');
    assert.equal(writeExit(all).exitCode, EXIT.OK);
    // a preview with nothing wrong has no warning; an executed run with the same drift is still exit 1
    assert.equal(writeExit(await harness().run({ execute: false, plans: [plan('1')] })).warning, null);
    assert.equal(writeExit(await harness().run({ plans: [plan('1', { approvedCurrent: '99' })] })).exitCode, EXIT.FAILURE);
    // the immediate re-read is part of running, not of previewing
    const conflict = counter();
    await harness().run({ execute: false, plans: [plan('1', { approvedCurrent: '10', conflictCheck: conflict })] });
    assert.equal(conflict.calls(), 0);
});

test('a preview in which NOTHING would be sent says so on the warning line — every target not found, blocked or refused — and still exits 0 (SV-07)', async () => {
    const preview = (plans) => harness().run({ execute: false, plans });
    const warningOf = async (plans) => { const r = await preview(plans); assert.equal(writeExit(r).exitCode, EXIT.OK, 'a preview cannot fail'); return { r, warning: writeExit(r).warning }; };
    // nothing found
    const none = await warningOf([plan('1', { located: false }), plan('2', { located: false })]);
    assert.equal(none.r.summary.overall, 'PREVIEW_ONLY', 'the headline is what it was (the rows say why)');
    assert.equal(none.warning, '[PREVIEW] nothing would be written by a run with --execute: 2 target(s) not found; see each target\'s detail.');
    // blocked, and a mixture of all three kinds and an unchanged one
    assert.equal((await warningOf([plan('1', { blocked: ['locked'] })])).warning, '[PREVIEW] nothing would be written by a run with --execute: 1 blocked; see each target\'s detail.');
    const mixed = await warningOf([plan('1', { located: false }), plan('2', { blocked: true }), plan('3', { approvedCurrent: '99' }), plan('4', { noChange: true, desired: '10' })]);
    assert.equal(mixed.warning, '[PREVIEW] nothing would be written by a run with --execute: 1 target(s) not found, 1 blocked, 1 refused (STATE_CONFLICT); see each target\'s detail.');
    // every target would be refused by the approved baseline: the words the refusals have always had (the modules' tests pin them)
    assert.match((await warningOf([plan('1', { approvedCurrent: '99' })])).warning, /^\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute \(STATE_CONFLICT\)/);
    // ... and next to a target that is not found they are counted with it
    assert.equal((await warningOf([plan('1', { approvedCurrent: '99' }), plan('2', { located: false })])).warning, '[PREVIEW] nothing would be written by a run with --execute: 1 target(s) not found, 1 refused (STATE_CONFLICT); see each target\'s detail.');
    // something WOULD be written: the old words for the refused ones, and nothing for a target that is merely not found
    assert.match((await warningOf([plan('1'), plan('2', { approvedCurrent: '99' })])).warning, /^\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute \(STATE_CONFLICT\)/);
    assert.equal((await warningOf([plan('1'), plan('2', { located: false })])).warning, null);
    assert.equal((await warningOf([plan('1')])).warning, null);
    // nothing to change at all is not a warning: every target is at the requested value
    assert.equal((await warningOf([plan('1', { noChange: true, desired: '10' })])).warning, null);
    // an executed run is judged as before
    const ran = await harness({ observed: { 1: '20' } }).run({ plans: [plan('1'), plan('2', { located: false })] });
    assert.equal(writeExit(ran).exitCode, EXIT.FAILURE);
});

test('describeRequest: a preview shows what would be sent, a run what was sent — a plain { method, path, query, body }, masked, never headers or cookies', async () => {
    const T = '1876499997080579';
    const seen = [];
    const describeRequest = (accepted) => {
        seen.push(accepted.map((p) => p.id));
        return {
            method: 'POST', path: '/stock/update', query: { aavid: '9100000000000001', page: 1 },
            body: { items: accepted.map((p) => ({ id: p.id, numericId: Number(p.id), stock: Number(p.desired), owner: 9100000000000002, note: 'shop 9100000000000003' })) },
            headers: { cookie: 'sessionid=SECRET' }, cookie: 'sessionid=SECRET',
        };
    };
    const preview = await harness().run({ execute: false, describeRequest, plans: [plan(T), plan('2', { noChange: true }), plan('3', { located: false }), plan('4', { approvedCurrent: '99' }), plan('5', { blocked: ['x'] })] });
    assert.deepEqual(seen[0], [T], 'only what a run would send: not the unchanged, the unfound, the blocked or the conflicted');
    assert.deepEqual(preview.request, {
        method: 'POST', path: '/stock/update', query: { aavid: '<digits>', page: 1 },
        body: { items: [{ id: T, numericId: Number(T), stock: 20, owner: '<digits>', note: 'shop <digits>' }] },
    });
    assert.doesNotMatch(JSON.stringify(preview), /SECRET|cookie|9100000000000001|9100000000000002|9100000000000003/);
    // an executed run describes what it is about to send, before it sends it (so it is there even when the send fails)
    const h = harness({ observed: { [T]: '20' }, sendError: new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: 'lost' }) });
    const run = await h.run({ describeRequest, plans: [plan(T), plan('2', { approvedCurrent: '99' })] });
    assert.deepEqual(seen[1], [T]);
    assert.equal(run.request.path, '/stock/update');
    // nothing to send, nothing to describe
    const before = seen.length;
    const none = await harness().run({ describeRequest, plans: [plan('1', { noChange: true })] });
    assert.equal(none.request, undefined);
    assert.equal(seen.length, before);
    // no describeRequest: no request
    assert.equal((await harness().run({ execute: false, plans: [plan('1')] })).request, undefined);
    // a description that cannot be used is dropped with a note; the run is not affected
    for (const [label, bad] of [['a throw', () => { throw new Error('cannot describe 9100000000000001'); }], ['no path', () => ({ method: 'POST' })], ['text', () => 'POST /x'], ['null', () => null], ['an array', () => [1]]]) {
        const hh = harness({ observed: { 1: '20' } });
        const r = await hh.run({ describeRequest: bad, plans: [plan('1')] });
        assert.equal(r.request, undefined, label);
        assert.match(r.notes.join(), /describeRequest could not describe the request/, label);
        assert.doesNotMatch(JSON.stringify(r), /9100000000000001/, label);
        assert.equal(hh.sends.calls(), 1, `${label}: the run went on`);
        assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS, label);
    }
    await assert.rejects(harness().run({ plans: [plan('1')], describeRequest: 'x' }), /describeRequest must be a function or null/);
});

// ---- compare-and-set ------------------------------------------------------------------------------------------------

test('approvedCurrent: a target that no longer reads the approved value is STATE_CONFLICT and is not sent; only approved targets are constrained', async () => {
    const h = harness({ observed: { 2: '20' } });
    const r = await h.run({ plans: [plan('1', { approvedCurrent: '99' }), plan('2')] });
    assert.deepEqual(outcomes(r), { 1: O.STATE_CONFLICT, 2: O.VERIFIED_SUCCESS });
    assert.match(r.items[0].detail, /approved baseline was 99, but this target currently reads 10; nothing was sent/);
    assert.deepEqual(h.sends.last[0].map((p) => p.id), ['2']);
});

test('conflictCheck re-reads immediately before sending: drift, an unreadable target and a failing re-read are each STATE_CONFLICT', async () => {
    const cases = [
        ['drift', async () => '11', /state changed after approval \(approved 10, now 11\)/, '11'],
        ['bare null', async () => null, /could not be re-read immediately before writing/],
        ['conflictDetail', async () => ({ value: '10', conflictDetail: 'the plan moved to 3 hours ago' }), /the plan moved to 3 hours ago/],
        ['throws', async () => { throw new Error('read failed'); }, /could not re-confirm current state: read failed/],
    ];
    for (const [label, conflictCheck, detail, observed] of cases) {
        const h = harness();
        const r = await h.run({ plans: [plan('1', { approvedCurrent: '10', conflictCheck })] });
        assert.equal(r.items[0].outcome, O.STATE_CONFLICT, label);
        assert.match(r.items[0].detail, detail, label);
        assert.equal(r.items[0].observedValue, observed, label);
        assert.equal(h.sends.calls(), 0, `${label}: nothing was sent`);
    }
    const ok = harness({ observed: { 1: '20' } });
    const r = await ok.run({ plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => ({ value: 10 }) })] });
    assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS, 'a value that reads the same (string or number) is not a conflict');
});

test('a wall or a login problem met by the conflict re-read ends the run with nothing sent', async () => {
    const wall = new DyError('RISK_CONTROL', 'rate-limit — HTTP 429', { exitCode: EXIT.RISK });
    const h = harness();
    const r = await h.run({ plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => { throw wall; } }), plan('2')] });
    assert.equal(h.sends.calls(), 0);
    assert.equal(r.stop.kind, 'wall');
    assert.equal(r.stop.requestSent, false);
    assert.equal(writeExit(r).exitCode, EXIT.RISK);
});

// ---- batch guards ---------------------------------------------------------------------------------------------------

test('preSendCheck: a batch reason ends the whole batch, a per-target refusal only the named targets, both at once is a programming error', async () => {
    const a = harness();
    const ra = await a.run({ plans: [plan('1'), plan('2')], preSendCheck: async () => ({ reason: 'this would leave too few objects' }) });
    assert.deepEqual(outcomes(ra), { 1: O.STATE_CONFLICT, 2: O.STATE_CONFLICT });
    assert.equal(a.sends.calls(), 0);
    const b = harness({ observed: { 2: '20' } });
    const rb = await b.run({ plans: [plan('1'), plan('2')], preSendCheck: async () => ({ perTarget: new Map([['1', 'its premium moved']]) }) });
    assert.deepEqual(outcomes(rb), { 1: O.STATE_CONFLICT, 2: O.VERIFIED_SUCCESS });
    assert.match(rb.items[0].detail, /its premium moved/);
    assert.deepEqual(b.sends.last[0].map((p) => p.id), ['2']);
    const c = harness();
    const rc = await c.run({ plans: [plan('1')], preSendCheck: async () => ({ perTarget: new Map([['1', 'x']]) }) });
    assert.equal(rc.items[0].outcome, O.STATE_CONFLICT);
    assert.equal(c.sends.calls(), 0);
    await assert.rejects(harness().run({ plans: [plan('1')], preSendCheck: async () => ({ reason: 'a', perTarget: new Map() }) }), /either about the batch or about its targets/);
    const d = harness();
    const rd = await d.run({ plans: [plan('1')], preSendCheck: async () => { throw new Error('boom'); } });
    assert.match(rd.items[0].detail, /the pre-send check could not complete: boom/);
    assert.equal(d.sends.calls(), 0);
});

// ---- guards at the door: what is out of contract is refused before anything is sent --------------------------------

test('execute must be exactly true, or false / undefined: anything else is refused before a request is made', async () => {
    for (const execute of ['false', '0', 'true', '', 1, 0, {}, [], 'no', null, Number.NaN]) {
        const h = harness();
        await assert.rejects(h.run({ execute, plans: [plan('1')] }), (err) => err.exitCode === EXIT.USAGE && /execute must be true, false or undefined/.test(err.message), String(execute));
        assert.equal(h.sends.calls(), 0, `${String(execute)}: nothing sent`);
    }
    for (const execute of [false, undefined]) {
        const h = harness();
        const r = await h.run({ execute, plans: [plan('1')] });
        assert.equal(h.sends.calls(), 0);
        assert.equal(r.executed, false);
    }
    const h = harness({ observed: { 1: '20' } });
    const r = await h.run({ execute: true, plans: [plan('1')] });
    assert.equal(h.sends.calls(), 1);
    assert.equal(r.executed, true);
});

test('blocked and located: only undefined / false / [] mean "not blocked", only true (or no field) means "located" — any other blocked keeps the target from being sent, any other located is refused (see write-plan-guards.test.mjs)', async () => {
    const values = [
        ['a string reason', { blocked: 'locked by the platform' }, /blocked \(locked by the platform\); nothing was sent for it/],
        ['an array of reasons', { blocked: ['locked', 'frozen'] }, /blocked \(locked; frozen\); nothing was sent for it/],
        ['an object', { blocked: { reason: 'x' } }, /blocked \(blocked\)/],
        ['a number', { blocked: 1 }, /blocked/],
        ['true', { blocked: true }, /blocked/],
        ['null', { blocked: null }, /blocked/],
        ['an empty string', { blocked: '' }, /blocked/],
        ['located: false', { located: false }, /not found; nothing was sent for it/],
    ];
    for (const [label, over, detail] of values) {
        const h = harness({ observed: { 2: '20' } });
        const r = await h.run({ plans: [plan('1', over), plan('2')] });
        assert.deepEqual(h.sends.last[0].map((p) => p.id), ['2'], `${label}: only the other target was sent`);
        assert.equal(r.items[0].outcome, O.FAILED, label);
        assert.equal(r.items[0].notSent, true, label);
        assert.match(r.items[0].detail, detail, label);
        const preview = await harness().run({ execute: false, plans: [plan('1', over)] });
        assert.match(preview.items[0].detail, /nothing would be sent for it/, `${label}: the preview says so`);
    }
    for (const [label, over] of [['blocked: undefined', { blocked: undefined }], ['blocked: false', { blocked: false }], ['blocked: []', { blocked: [] }], ['located: true', { located: true }], ['located not given', {}]]) {
        const h = harness({ observed: { 1: '20' } });
        await h.run({ plans: [plan('1', over)] });
        assert.equal(h.sends.calls(), 1, label);
    }
});

test('preSendCheck: only null / undefined go on; { reason } refuses the batch, { perTarget: Map } those targets; any other shape refuses the batch as unusable and never sends', async () => {
    const unusable = [
        ['a string', 'too few objects would remain'], ['true', true], ['false', false], ['a number', 1], ['an array', ['x']], ['{}', {}],
        ['an empty reason', { reason: '' }], ['a blank reason', { reason: '   ' }], ['a reason that is not text', { reason: 5 }], ['a reason and no text', { reason: null }],
        ['a plain-object perTarget', { perTarget: { 1: 'x' } }], ['an array perTarget', { perTarget: [['1', 'x']] }], ['a perTarget null', { perTarget: null }],
        ['an unknown key', { block: true }], ['an empty reason beside a Map', { reason: '', perTarget: new Map() }],
    ];
    for (const [label, verdict] of unusable) {
        const h = harness();
        const r = await h.run({ plans: [plan('1'), plan('2')], preSendCheck: async () => verdict });
        assert.deepEqual(outcomes(r), { 1: O.STATE_CONFLICT, 2: O.STATE_CONFLICT }, label);
        assert.match(r.items[0].detail, /the pre-send check returned an unusable verdict/, label);
        assert.equal(h.sends.calls(), 0, `${label}: nothing sent`);
        assert.equal(r.summary.overall, 'REFUSED', label);
    }
    for (const verdict of [null, undefined]) {
        const h = harness({ observed: { 1: '20' } });
        await h.run({ plans: [plan('1')], preSendCheck: async () => verdict });
        assert.equal(h.sends.calls(), 1, String(verdict));
    }
    // A perTarget Map with nothing in it refuses nobody; keys are compared as text; a key that names no target of the batch is a guard that would do nothing.
    const empty = harness({ observed: { 1: '20' } });
    await empty.run({ plans: [plan('1')], preSendCheck: async () => ({ perTarget: new Map() }) });
    assert.equal(empty.sends.calls(), 1);
    const byNumber = harness({ observed: { 2: '20' } });
    const rn = await byNumber.run({ plans: [plan('1'), plan('2')], preSendCheck: async () => ({ perTarget: new Map([[1, 'its premium moved']]) }) });
    assert.deepEqual(outcomes(rn), { 1: O.STATE_CONFLICT, 2: O.VERIFIED_SUCCESS });
    assert.match(rn.items[0].detail, /its premium moved/);
    assert.deepEqual(byNumber.sends.last[0].map((p) => p.id), ['2']);
    const stranger = harness();
    const rs = await stranger.run({ plans: [plan('1')], preSendCheck: async () => ({ perTarget: new Map([['9', 'x']]) }) });
    assert.match(rs.items[0].detail, /the pre-send check returned an unusable verdict \(it names a target that is not in this batch\)/);
    assert.equal(stranger.sends.calls(), 0);
    // A reason is a reason whatever else the object carries.
    const extra = harness();
    const re = await extra.run({ plans: [plan('1')], preSendCheck: async () => ({ reason: 'too few objects', note: 'x' }) });
    assert.match(re.items[0].detail, /^too few objects$/);
});

test('a wall or a login met by the pre-send check stops the run like one met by a re-read: nothing sent, exit 76 / 77', async () => {
    for (const [kind, exit, err] of [
        ['wall', EXIT.RISK, new DyError('RISK_CONTROL', 'rate-limit — HTTP 429', { exitCode: EXIT.RISK })],
        ['login', EXIT.AUTH, new DyError('SESSION_EXPIRED', 'the answer came from a login page', { exitCode: EXIT.AUTH })],
    ]) {
        const h = harness();
        const r = await h.run({ plans: [plan('1'), plan('2')], preSendCheck: async () => { throw err; } });
        assert.deepEqual(outcomes(r), { 1: O.STATE_CONFLICT, 2: O.STATE_CONFLICT }, kind);
        assert.equal(r.stop.kind, kind);
        assert.equal(r.stop.requestSent, false);
        assert.equal(h.sends.calls(), 0);
        assert.equal(writeExit(r).exitCode, exit);
    }
});

test('plans that are out of contract are refused at entry: none, not a list, duplicates, a bad id, too many, functions that are not functions', async () => {
    const refused = async (over, pattern, label) => {
        const h = harness();
        await assert.rejects(h.run(over), (err) => err.exitCode === EXIT.USAGE && pattern.test(err.message), label);
        assert.equal(h.sends.calls(), 0, `${label}: nothing sent`);
    };
    await refused({ plans: [] }, /no targets/, 'empty');
    for (const plans of [undefined, null, {}, 'x']) await refused({ plans }, /plans must be a list of targets/, String(plans));
    await refused({ plans: [plan('1'), plan('1', { desired: '30' })] }, /the plans name target 1 twice/, 'duplicate ids');
    for (const id of [1, '', undefined, null, {}]) await refused({ plans: [plan('1'), { ...plan('2'), id }] }, /target 1: id must be a non-empty string/, `id ${String(id)}`);
    await refused({ plans: [plan('1'), null] }, /target 1 is not an object/, 'a null target');
    await refused({ plans: Array.from({ length: 201 }, (_, i) => plan(String(i + 1))) }, /201 targets; this write takes at most 200 at a time/, 'over the default limit');
    await refused({ plans: [plan('1'), plan('2'), plan('3')], maxTargets: 2 }, /3 targets; this write takes at most 2 at a time/, 'over maxTargets');
    for (const maxTargets of [0, -1, 1.5, '3', null, Number.NaN]) await refused({ plans: [plan('1')], maxTargets }, /maxTargets must be a whole number of 1 or more/, `maxTargets ${String(maxTargets)}`);
    // exactly at the limit is fine, in a preview and in a run
    const many = Array.from({ length: 200 }, (_, i) => plan(String(i + 1)));
    const preview = await harness().run({ execute: false, plans: many });
    assert.equal(preview.items.length, 200);
    // what a plan carries must be what the flow calls
    await refused({ plans: [plan('1', { conflictCheck: 'read it again' })] }, /target 1: conflictCheck must be a function/, 'conflictCheck');
    await refused({ plans: [plan('1', { matches: 'x' })] }, /target 1: matches must be a function/, 'matches');
    await refused({ plans: [plan('1', { watched: 'x' })] }, /target 1: watched must be an object/, 'watched');
    await refused({ plans: [plan('1', { alsoRequested: 'x' })] }, /target 1: alsoRequested must be a list/, 'alsoRequested');
    await refused({ plans: [plan('1', { alsoRequested: [{ field: 'roi', matches: (r) => r.roi === 3 }] })] }, /target 1: every alsoRequested entry needs a field, matches\(\) and observed\(\)/, 'alsoRequested entry');
    await refused({ plans: [plan('1')], verify: 'x' }, /verify must be a function or null/, 'verify');
    await refused({ plans: [plan('1')], preSendCheck: {} }, /preSendCheck must be a function or null/, 'preSendCheck');
    await refused({ plans: [plan('1')], watchFields: 'sold' }, /watchFields must be a list of field names/, 'watchFields');
    await refused({ plans: [plan('1')], expectFields: [1] }, /expectFields must be a list of field names/, 'expectFields');
    await refused({ plans: [plan('1')], parse: 'x' }, /parse must be a function/, 'parse');
    await refused({ plans: [plan('1')], send: null }, /send must be a function/, 'send');
});

test('run.anomalies are masked like every other platform text: an account id the answer names never reaches the result; a target\'s own id stays readable', async () => {
    const ACCT = '9100000000000001';
    const { run } = await throughSendWrite({ code: 0, msg: '', data: { list: [{ id: '1' }, { id: ACCT }] } }, { plans: [plan('1')], observed: { 1: '20' } });
    assert.match(run.anomalies[0], /names id <digits>, which was not a target of this write/);
    assert.doesNotMatch(JSON.stringify(run), new RegExp(ACCT));
    const T = '1876499997080579';
    const own = await throughSendWrite({ code: 0, msg: '', data: { list: [{ id: T }, { id: T }] } }, { plans: [plan(T)], observed: { [T]: '20' } });
    assert.match(own.run.anomalies[0], new RegExp(`names id ${T} more than once`));
});

test('platform text is masked wherever a result carries it: per-target words, stop messages, unnamed errors, not-sent details, re-read errors, read-back failures', async () => {
    const ACCT = '9100000000000001';
    const T = '1876499997080579';
    const clean = (run, label) => assert.doesNotMatch(JSON.stringify(run), new RegExp(ACCT), label);
    // the words of a target the platform named
    const named = await throughSendWrite({ code: 0, msg: '', data: { errorCount: 1, errorDetails: [{ id: T, msg: `frozen for account ${ACCT} (plan ${T})` }] } }, { plans: [plan(T)], observed: { [T]: '10' } });
    assert.match(named.run.items[0].detail, new RegExp(`frozen for account <digits> \\(plan ${T}\\)`));
    clean(named.run, 'per-target words');
    // a stop the answer carries
    const stopped = await throughSendWrite(null, { plans: [plan(T)], transport: fakeTransport(ok({ code: 40001, msg: `请求过于频繁，账号 ${ACCT}` })) });
    assert.match(stopped.run.stop.message, /账号 <digits>/);
    assert.match(stopped.run.items[0].detail, /账号 <digits>/);
    clean(stopped.run, 'stop message');
    // an error that names nobody: the note and the item
    const unnamed = await throughSendWrite({ code: 0, msg: '', data: { errorCount: 1, errorDetails: [{ msg: `system busy for ${ACCT}` }] } }, { plans: [plan(T)], observed: { [T]: '10' } });
    assert.match(unnamed.run.notes.join(), /system busy for <digits>/);
    clean(unnamed.run, 'unnamed error');
    const direct = parseWriteResponse({ errorCount: 1, errorDetails: [{ msg: `system busy for ${ACCT}` }] }, { expectedIds: [T] });
    assert.deepEqual(direct.unattributedMessages, ['system busy for <digits>']);
    // a custom parse that hands over unmasked words: the run masks them again
    const loose = { ...parseWriteResponse({}, { expectedIds: [T] }), unattributedMessages: [`raw ${ACCT}`], hasExplicitFailure: true };
    const viaCustom = await runWritePlan({ execute: true, plans: [plan(T)], send: () => platformAnswer(), parse: () => loose });
    assert.match(viaCustom.notes.join(), /raw <digits>/);
    clean(viaCustom, 'custom parse words');
    // a request that never left
    const notSent = await harness({ sendError: new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: `no route for account ${ACCT}` }) }).run({ plans: [plan('1')] });
    assert.match(notSent.items[0].detail, /account <digits>/);
    clean(notSent, 'not-sent detail');
    // the re-read before sending fails
    const reread = await harness().run({ plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => { throw new Error(`read of account ${ACCT} failed`); } })] });
    assert.match(reread.items[0].detail, /account <digits> failed/);
    clean(reread, 're-read error');
    // a wall met by the re-read
    const wall = await harness().run({ plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => { throw new DyError('RISK_CONTROL', `rate-limit for ${ACCT}`, { exitCode: EXIT.RISK }); } })] });
    assert.match(wall.stop.message, /rate-limit for <digits>/);
    clean(wall, 're-read wall');
    // the pre-send check fails
    const guard = await harness().run({ plans: [plan('1')], preSendCheck: async () => { throw new Error(`check of ${ACCT} failed`); } });
    assert.match(guard.items[0].detail, /check of <digits> failed/);
    clean(guard, 'pre-send check error');
    const guardWall = await harness().run({ plans: [plan('1')], preSendCheck: async () => { throw new DyError('RISK_CONTROL', `rate-limit for ${ACCT}`, { exitCode: EXIT.RISK }); } });
    assert.match(guardWall.stop.message, /rate-limit for <digits>/);
    clean(guardWall, 'pre-send check wall');
    // the read-back fails, and a wall met by it
    const failed = await harness({ verifyError: new Error(`read of ${ACCT} failed`) }).run({ plans: [plan('1')] });
    assert.match(failed.items[0].detail, /read of <digits> failed/);
    clean(failed, 'verification failure');
    const walled = await harness({ verifyError: new DyError('RISK_CONTROL', `rate-limit for ${ACCT}`, { exitCode: EXIT.RISK }) }).run({ plans: [plan('1')] });
    assert.match(walled.items[0].detail, /rate-limit for <digits>/);
    assert.match(walled.stop.message, /rate-limit for <digits>/);
    clean(walled, 'verification wall');
    // an unreadable answer and an unexpected error while sending
    const unreadable = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), parse: () => { throw new Error(`cannot read ${ACCT}`); } });
    assert.match(unreadable.items[0].detail, /cannot read <digits>/);
    clean(unreadable, 'unreadable answer');
    const odd = await harness({ sendError: new Error(`odd failure for ${ACCT}`) }).run({ plans: [plan('1')] });
    assert.match(odd.items[0].detail, /odd failure for <digits>/);
    clean(odd, 'unexpected error');
    // a request that may have left with an answer nobody could use, and a not-sent stop with its own words
    const unknown = await harness({ sendError: new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: `lost for account ${ACCT}` }), observed: { 1: '10' } }).run({ plans: [plan('1')] });
    assert.match(unknown.items[0].detail, /lost for account <digits>/);
    clean(unknown, 'unknown-answer detail');
    const tokenWall = await harness({ sendError: new WriteSendError({ kind: 'not-sent', sent: false, stop: 'wall', message: `token step stopped for ${ACCT}` }) }).run({ plans: [plan('1')] });
    assert.match(tokenWall.stop.message, /token step stopped for <digits>/);
    clean(tokenWall, 'not-sent stop message');
    // the words a re-read, a pre-send check and a per-target guard hand over
    const conflict = await harness().run({ plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => ({ value: '10', conflictDetail: `plan of account ${ACCT} moved` }) })] });
    assert.match(conflict.items[0].detail, /plan of account <digits> moved/);
    clean(conflict, 'conflictDetail');
    const batch = await harness().run({ plans: [plan('1')], preSendCheck: async () => ({ reason: `too few objects for ${ACCT}` }) });
    assert.match(batch.items[0].detail, /too few objects for <digits>/);
    clean(batch, 'batch reason');
    const perTarget = await harness().run({ plans: [plan('1')], preSendCheck: async () => ({ perTarget: new Map([['1', `premium of ${ACCT} moved`]]) }) });
    assert.match(perTarget.items[0].detail, /premium of <digits> moved/);
    clean(perTarget, 'per-target refusal');
    // a preview's own text, and the same words in a run that does not send the target
    const preview = await harness().run({ execute: false, plans: [plan('1', { previewDetail: `locked for ${ACCT}` })] });
    assert.match(preview.items[0].detail, /locked for <digits>/);
    clean(preview, 'preview detail');
    const notSentRow = await harness().run({ plans: [plan('1', { located: false, previewDetail: `gone for ${ACCT}` })] });
    assert.match(notSentRow.items[0].detail, /gone for <digits>/);
    clean(notSentRow, 'not-processed detail');
});

// ---- what an answer means -------------------------------------------------------------------------------------------

const ok = (body, extra = {}) => ({ sent: true, status: 200, text: JSON.stringify(body), responseURL: URL_, headerNames: [], redirect: null, ...extra });
/** A transport that answers whatever URL it was asked for with `body`, and says the answer came from that URL (as a transport does). */
const answersFor = (body) => (req) => ok(body, { responseURL: req.url });
const CLASSIFY = [
    ['a business success', ok({ code: 0, msg: 'ok', data: {} }), 'ok', true],
    ['a business refusal', ok({ code: 40001, msg: '库存不足' }), 'refused', true],
    ['never sent', { sent: false, error: 'the request was refused locally' }, 'not-sent', false],
    ['the token step stopped it', { sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 200, redirect: { to: 'https://fxg.jinritemai.com/login/common', location: '/login/common' }, headerNames: [] } }, 'not-sent', false],
    ['the token step met a wall', { sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 429, headerNames: [] } }, 'not-sent', false, 'wall'],
    ['the token request was not sent', { sent: false, stage: 'csrf-handshake', handshake: { sent: false, error: 'ECONNREFUSED' } }, 'not-sent', false],
    ['a network error', { sent: true, networkError: true }, 'unknown', true],
    ['a timeout', { sent: true, timedOut: true }, 'unknown', true],
    ['an abort', { sent: true, aborted: true }, 'unknown', true],
    ['a body that could not be read', { sent: true, status: 200, incomplete: { reason: 'connection-lost', bytesRead: 3 }, headerNames: [] }, 'unknown', true],
    ['HTTP 429', ok({}, { status: 429 }), 'stopped', true, 'wall'],
    ['a verification header on a cut body', { sent: true, status: 200, incomplete: { reason: 'connection-lost', bytesRead: 3 }, headerNames: ['x-vc-bdturing-parameters'] }, 'stopped', true, 'wall'],
    ['the platform saying the login is gone', ok({ code: 10008, msg: '登录信息已失效，请重新登录~' }), 'stopped', true, 'login'],
    ['a redirect to a login page', { sent: true, status: 302, text: '', responseURL: 'https://fxg-sso.jinritemai.com/login', redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: '/login' }, headerNames: [] }, 'stopped', true, 'login'],
    ['another redirect', { sent: true, status: 302, text: '', responseURL: URL_, redirect: { to: 'https://fxg.jinritemai.com/other', location: '/other' }, headerNames: [] }, 'unknown', true],
    ['an empty 200', ok('', { text: '' }), 'unknown', true],
    ['not JSON', ok('x', { text: '<html>busy</html>' }), 'unknown', true],
    ['an error status without a business code', ok({}, { status: 502, text: '{"oops":1}' }), 'unknown', true],
    ['HTTP 502 although the body says success', ok({ code: 0, msg: 'ok', data: {} }, { status: 502 }), 'unknown', true],
    ['HTTP 500 with a business code', ok({ code: 500, msg: 'internal error' }, { status: 500 }), 'unknown', true],
    ['HTTP 504 with a business code', ok({ code: 504, msg: 'gateway timeout' }, { status: 504 }), 'unknown', true],
    ['a result that does not say whether it was sent', { status: 200, text: '{"code":0,"data":{}}', responseURL: URL_, headerNames: [], redirect: null }, 'unknown', true],
    ['sent: "yes" (truthy, not true)', ok({ code: 0, data: {} }, { sent: 'yes' }), 'unknown', true],
    ['sent: 1 (truthy, not true)', ok({ code: 0, data: {} }, { sent: 1 }), 'unknown', true],
    ['a token-step stop that does not say sent:false', { sent: true, stage: 'csrf-handshake', handshake: { sent: true, status: 200, headerNames: [] } }, 'unknown', true],
    ['sent: null', ok({ code: 0, data: {} }, { sent: null }), 'unknown', true],
    ['sent: 0 (falsy, not false)', ok({ code: 0, data: {} }, { sent: 0 }), 'unknown', true],
    ['HTTP 404 although the body says success', ok({ code: 0, msg: 'ok', data: {} }, { status: 404 }), 'unknown', true],
    ['HTTP 403 without a business code', ok({}, { status: 403, text: '{"oops":1}' }), 'unknown', true],
    ['HTTP 403 with a business code', ok({ code: 40301, msg: 'no permission' }, { status: 403 }), 'refused', true],
    ['HTTP 400 with a business code', ok({ code: 40001, msg: 'bad request' }, { status: 400 }), 'refused', true],
    ['JSON without any business code', ok({ data: {} }, { text: '{"data":{}}' }), 'unknown', true],
    ['an answer from another URL (the page followed a redirect: a POST that came back as a GET of something else)', ok({ code: 0, msg: 'ok', data: {} }, { responseURL: 'https://fxg.jinritemai.com/other' }), 'unknown', true],
    ['an answer from another host', ok({ code: 0, msg: 'ok', data: {} }, { responseURL: 'https://elsewhere.jinritemai.com/stock/update' }), 'unknown', true],
    ['an answer from the request\'s own path (the query does not matter)', ok({ code: 0, msg: 'ok', data: {} }, { responseURL: `${URL_}?a_bogus=1&x=2` }), 'ok', true],
    ['an answer that names no URL at all', ok({ code: 0, msg: 'ok', data: {} }, { responseURL: undefined }), 'ok', true],
    // a PAGE followed the redirect (its XMLHttpRequest does): there is no `redirect` key, only where the answer ended (G4-03)
    ['a followed redirect that ended on a verification page of the site', ok('x', { text: '<html>captcha</html>', responseURL: 'https://fxg.jinritemai.com/captcha/page?x=1' }), 'stopped', true, 'wall'],
    ['a followed redirect that ended on a verification host', ok('x', { text: '<html>captcha</html>', responseURL: 'https://verify.zijieapi.com/captcha/index.html' }), 'stopped', true, 'wall'],
    ['a followed redirect that ended on a verification page and the body is a business answer', ok({ code: 0, msg: 'ok', data: {} }, { responseURL: 'https://rmc.bytedance.com/verifycenter/captcha/v1' }), 'stopped', true, 'wall'],
    ['a followed redirect that ended on a verification page with an empty body', ok('', { text: '', responseURL: 'https://fxg.jinritemai.com/captcha/page' }), 'stopped', true, 'wall'],
];

test('classifyWriteAnswer: whether the request left, and what the platform answered, from the transport result', () => {
    for (const [label, result, kind, sent, stop = null] of CLASSIFY) {
        const c = classifyWriteAnswer(result, { siteId: 'fxg', requestUrl: URL_ });
        assert.equal(c.kind, kind, label);
        assert.equal(c.sent, sent, `${label}: sent`);
        assert.equal(c.stop, stop, `${label}: stop`);
    }
    assert.equal(classifyWriteAnswer(ok({ code: 40001, msg: '库存不足' }), { siteId: 'fxg', requestUrl: URL_ }).platformCode, 40001);
    assert.match(classifyWriteAnswer(ok({ code: 40001, msg: '库存不足' }), { siteId: 'fxg', requestUrl: URL_ }).message, /code 40001 — 库存不足/);
});

test('classifyWriteAnswer agrees with readJson on every answer: what readJson refuses, a write reads the same way', async () => {
    // readJson folds "did it leave?" into its messages; this pins that the two never disagree about what an answer IS.
    const expectFrom = { ok: null, refused: 'PLATFORM_ERROR', 'not-sent': ['NOT_SENT', 'RISK_CONTROL', 'SESSION_EXPIRED', 'NO_ANSWER', 'UNEXPECTED_REDIRECT'], stopped: ['RISK_CONTROL', 'SESSION_EXPIRED'], unknown: ['NO_ANSWER', 'ANSWER_INCOMPLETE', 'UNEXPECTED_REDIRECT', 'SCHEMA_MISMATCH', 'HTTP_STATUS'] };
    // The one deliberate difference: JSON with no business code at all is a PLATFORM_ERROR for a read, but for a write it is
    // "unknown" — the absence of a code is not a refusal, and the write may have been applied.
    // Likewise a server error (5xx) that carries a business code is a PLATFORM_ERROR for a read, but for a write it is "unknown":
    // a server that failed may have changed something first, so it is not the platform saying no to this write.
    // And a result whose `sent` is neither true nor false: a read takes any truthy value as "sent" and any falsy one as "not sent"; a write
    // never calls a request "not sent" unless the transport said false, and calls one it cannot vouch for unknown.
    const deliberate = {
        'JSON without any business code': ['PLATFORM_ERROR'], 'HTTP 500 with a business code': ['PLATFORM_ERROR'], 'HTTP 504 with a business code': ['PLATFORM_ERROR'],
        'a result that does not say whether it was sent': ['NOT_SENT'], 'sent: "yes" (truthy, not true)': [null], 'sent: 1 (truthy, not true)': [null],
        'sent: null': ['NOT_SENT'], 'sent: 0 (falsy, not false)': ['NOT_SENT'], 'a token-step stop that does not say sent:false': ['NOT_SENT'],
        // a read may be answered from a URL the page was redirected to; a write that was redirected did not get ITS answer
        'an answer from another URL (the page followed a redirect: a POST that came back as a GET of something else)': [null],
        'an answer from another host': [null],
    };
    for (const [label, result, kind] of CLASSIFY) {
        const t = { kind: 'http', request: async () => result };
        let code = null;
        try { await readJson(t, SITES.fxg, REQ, { what: 'w' }); } catch (err) { code = err.code; }
        const allowed = deliberate[label] ?? expectFrom[kind];
        if (kind === 'ok') assert.equal(code, null, label);
        else assert.ok(Array.isArray(allowed) ? allowed.includes(code) : code === allowed, `${label}: readJson says ${code}, the write reading says ${kind}`);
    }
});

test('sendWrite sends ONCE: a success returns the data, anything else is a WriteSendError of the right kind and is never retried', async () => {
    for (const [label, result, kind] of CLASSIFY) {
        let n = 0;
        const t = { request: async () => { n += 1; return result; } };
        if (kind === 'ok') {
            const got = await wrote(t, SITES.fxg, REQ);
            // `data` is what sits INSIDE the answer's own `data` (this answer has none); the whole answer is `envelope`.
            assert.deepEqual(got.data, {});
            assert.deepEqual(got.envelope, { code: 0, msg: 'ok', data: {} });
        } else {
            const err = await wrote(t, SITES.fxg, REQ).then(() => null, (e) => e);
            assert.ok(err instanceof WriteSendError, label);
            assert.equal(err.kind, kind, label);
        }
        assert.equal(n, 1, `${label}: one request`);
    }
    // A transport that throws before it handed anything over (its own request count did not move): not sent, with the stop it implies.
    const noCookies = { requests: 0, request: async () => { throw new DyError('NOT_LOGGED_IN', 'no cookies', { exitCode: EXIT.AUTH }); } };
    const a = await wrote(noCookies, SITES.fxg, REQ).then(() => null, (e) => e);
    assert.equal(a.kind, 'not-sent');
    assert.equal(a.stop, 'login');
    // The page transport losing its connection after the hand-over: sent, outcome unknown.
    const lost = { requests: 1, request: async () => { throw Object.assign(new Error('gone'), { outcomeUnknown: true }); } };
    const b = await wrote(lost, SITES.fxg, REQ).then(() => null, (e) => e);
    assert.equal(b.kind, 'unknown');
    assert.equal(b.sent, true);
});

/** A transport stand-in: counts the requests it is asked for and answers from `answer` (a transport result, or a function of the request). */
function fakeTransport(answer, extra = {}) {
    const t = {
        kind: 'fake', requests: 0, calls: [],
        async request(req, options) {
            t.calls.push({ req, options });
            t.requests += 1;
            return typeof answer === 'function' ? answer(req, t) : answer;
        },
        ...extra,
    };
    return writeTransport(t);
}

/** runWritePlan wired the way a command wires it: the REAL sendWrite over a stand-in transport, then a read-back of `observed`. */
async function throughSendWrite(body, { plans = [plan('1'), plan('2')], observed = {}, transport = null, ...over } = {}) {
    const t = transport ?? fakeTransport(ok(body));
    const verifies = counter();
    // a run that names its transport (`attempts: () => writeAttempts(t)`) reads back through it, as a command does
    const reading = readThrough(t, (asked) => new Map(asked.filter((p) => observed[p.id] !== undefined).map((p) => [p.id, observed[p.id]])));
    const run = await runWritePlan({
        execute: true, plans,
        send: () => sendWrite(t, SITES.fxg, REQ),
        verify: async (asked) => {
            verifies(asked);
            if (over.attempts !== undefined || over.transport !== undefined) return reading(asked);
            return new Map(asked.filter((p) => observed[p.id] !== undefined).map((p) => [p.id, observed[p.id]]));
        },
        ...over,
    });
    return { run, t, verifies };
}

test('sendWrite hands back the answer\'s inner data and the whole envelope: the per-target fields live in data, the business code beside it', async () => {
    const body = { code: 0, msg: 'ok', data: { list: [{ id: '2' }], errorCount: 1 }, extra: 'x' };
    const got = await wrote(fakeTransport(ok(body)), SITES.fxg, REQ);
    assert.deepEqual(got.data, { list: [{ id: '2' }], errorCount: 1 });
    assert.deepEqual(got.envelope, body);
    assert.equal(got.status, 200);
    // No data, or a data that is not an object: an empty object for the parser, the raw answer still in the envelope.
    for (const inner of [undefined, null, 5, 'x', [1]]) {
        const raw = { code: 0, msg: 'ok', ...(inner === undefined ? {} : { data: inner }) };
        const r = await wrote(fakeTransport(ok(raw)), SITES.fxg, REQ);
        assert.deepEqual(r.data, {}, JSON.stringify(inner));
        assert.deepEqual(r.envelope, raw, JSON.stringify(inner));
    }
});

test('through the real sendWrite an error named inside data.errorDetails fails THAT target, and one that names nobody leaves nobody accepted', async () => {
    const named = await throughSendWrite({ code: 0, msg: '', data: { list: [{ id: '2' }], errorCount: 1, errorDetails: [{ msg: 'no stock left', id: '1' }] } }, { observed: { 1: '10', 2: '20' } });
    assert.deepEqual(outcomes(named.run), { 1: O.FAILED, 2: O.VERIFIED_SUCCESS });
    assert.match(named.run.items[0].detail, /^no stock left/);
    assert.doesNotMatch(named.run.items[0].detail, /reported no error/, 'the platform DID report an error for this target');
    assert.equal(named.run.summary.overall, 'PARTIAL');
    // Unnamed: even a read-back that shows the requested value everywhere cannot make either target a success.
    const unnamed = await throughSendWrite({ code: 0, msg: '', data: { errorCount: 1, errorDetails: [{ msg: 'system busy' }] } }, { observed: { 1: '20', 2: '20' } });
    assert.deepEqual(outcomes(unnamed.run), { 1: O.OBSERVED_DESIRED_STATE, 2: O.OBSERVED_DESIRED_STATE });
    assert.equal(unnamed.run.summary.overall, 'UNCERTAIN');
    assert.equal(writeExit(unnamed.run).exitCode, EXIT.FAILURE);
    assert.match(unnamed.run.items[0].detail, /did not attribute to any target/);
    assert.match(unnamed.run.notes[0], /system busy/);
    const stillOld = await throughSendWrite({ code: 0, msg: '', data: { errorCount: 1, errorDetails: [{ msg: 'system busy' }] } }, { observed: { 1: '10', 2: '10' } });
    assert.deepEqual(outcomes(stillOld.run), { 1: O.INDETERMINATE, 2: O.INDETERMINATE });
    // A clean per-target list is acknowledged the way it always was.
    const clean = await throughSendWrite({ code: 0, msg: '', data: { list: [{ id: '1' }, { id: '2' }], errorCount: 0, errorDetails: [] } }, { observed: { 1: '20', 2: '20' } });
    assert.deepEqual(outcomes(clean.run), { 1: O.VERIFIED_SUCCESS, 2: O.VERIFIED_SUCCESS });
});

test('parse is handed the inner data and, in its options, the whole envelope — so an endpoint that answers in another shape can read it', async () => {
    const seen = [];
    const parse = (data, options) => {
        seen.push({ data, options });
        return parseWriteResponse({ list: options.envelope.doneIds.map((id) => ({ id })) }, { expectedIds: options.expectedIds });
    };
    const { run } = await throughSendWrite({ code: 0, msg: '', doneIds: ['1', '2'], data: {} }, { parse, observed: { 1: '20', 2: '20' } });
    assert.deepEqual(outcomes(run), { 1: O.VERIFIED_SUCCESS, 2: O.VERIFIED_SUCCESS });
    assert.deepEqual(seen[0].data, {});
    assert.deepEqual(seen[0].options.envelope.doneIds, ['1', '2']);
    assert.deepEqual(seen[0].options.expectedIds, ['1', '2']);
    assert.equal(seen[0].options.idKind, 'id');
});

test('the default parse refuses an answer whose per-target fields sit BESIDE data: it would otherwise read "no error reported" — INDETERMINATE, and it says to pass a parse', async () => {
    const beside = { code: 0, msg: '', list: [{ id: '2' }], errorCount: 1, errorDetails: [{ msg: 'no stock left', id: '1' }], data: {} };
    const { run } = await throughSendWrite(beside, { observed: { 1: '10', 2: '20' } });
    assert.deepEqual(outcomes(run), { 1: O.INDETERMINATE, 2: O.OBSERVED_DESIRED_STATE });
    assert.match(run.items[0].detail, /list, errorCount, errorDetails beside data, not inside it/);
    assert.match(run.anomalies[0], /pass its own parse/);
    // The same fields INSIDE data are the normal case; a field that is in both is the answer's own business.
    const inside = await throughSendWrite({ code: 0, msg: '', data: { list: [{ id: '1' }, { id: '2' }] } }, { observed: { 1: '20', 2: '20' } });
    assert.deepEqual(inside.run.anomalies, []);
    // Called without an envelope (a direct call, a custom send) it has nothing to compare and does not invent an anomaly.
    assert.deepEqual(parseWriteResponse({ list: [{ id: '1' }] }, { expectedIds: ['1'] }).anomalies, []);
});

test('a target the platform names as failed is FAILED however it words it — an empty or blank message gets the default text, never a kinder outcome', async () => {
    for (const msg of ['', '   ', undefined, null]) {
        const parsed = parseWriteResponse({ errorCount: 1, errorDetails: [{ id: '1', msg }] }, { expectedIds: ['1', '2'] });
        assert.equal(parsed.failuresById.has('1'), true, JSON.stringify(msg));
        const a = attributeOutcome(parsed, '1');
        assert.equal(a.outcome, O.FAILED, JSON.stringify(msg));
        assert.equal(a.detail, 'unspecified platform error', JSON.stringify(msg));
        const { run } = await throughSendWrite({ code: 0, msg: '', data: { errorCount: 1, errorDetails: [{ id: '1', msg }] } }, { verify: null });
        assert.equal(run.items[0].outcome, O.FAILED, `${JSON.stringify(msg)} through a run`);
    }
    // With a message it is the message; with a list beside it the other target is still only acknowledged.
    const parsed = parseWriteResponse({ list: [{ id: '2' }], errorCount: 1, errorDetails: [{ id: '1', msg: '' }] }, { expectedIds: ['1', '2'] });
    assert.equal(attributeOutcome(parsed, '1').outcome, O.FAILED);
    assert.equal(attributeOutcome(parsed, '2').outcome, O.ACCEPTED_UNVERIFIED);
    // A custom parse may hand over an EMPTY message for a target it names: naming decides, the default text stands in.
    const custom = { failuresById: new Map([['1', '']]), acknowledgedIds: new Set(), anomalies: [], hasUnattributedError: false, hasExplicitFailure: true, listEnumerates: false };
    assert.deepEqual(attributeOutcome(custom, '1'), { outcome: O.FAILED, detail: 'unspecified platform error' });
    // A blank message with no id at all reaches the note as the default text, never as an empty string.
    assert.deepEqual(parseWriteResponse({ errorCount: 1, errorDetails: [{ msg: ' ' }] }, { expectedIds: ['1'] }).unattributedMessages, ['unspecified platform error']);
    // The first of msg / message that says anything is the platform's word.
    assert.equal(parseWriteResponse({ errorCount: 1, errorDetails: [{ id: '1', msg: '', message: 'frozen' }] }, { expectedIds: ['1'] }).failuresById.get('1'), 'frozen');
});

test('shapes the parser does not know are an anomaly, never ignored: errorDetails or list that is not a list, a row that is not an object, a count that is not a count', () => {
    const p = (data, expectedIds = ['1', '2']) => parseWriteResponse(data, { expectedIds });
    for (const [label, data] of [
        ['errorDetails as an object map', { errorDetails: { 1: 'no stock' } }],
        ['errorDetails as text', { errorDetails: 'system busy' }],
        ['errorDetails as a number', { errorDetails: 1 }],
        ['list as an object map', { list: { 1: { id: '1' } } }],
        ['list as text', { list: 'ok' }],
    ]) {
        const r = p(data);
        assert.equal(r.trustworthy, false, label);
        assert.match(r.anomalies[0], /is present but is not a list/, label);
        assert.equal(attributeOutcome(r, '1').outcome, O.INDETERMINATE, label);
    }
    // null means "nothing", the way platforms send it for an empty list.
    assert.deepEqual(p({ errorDetails: null, list: null }).anomalies, []);
    for (const [label, row] of [['null', null], ['a bare string', '2'], ['a bare number', 2], ['an array', ['2']], ['a boolean', true]]) {
        const r = p({ list: [{ id: '1' }, row] });
        assert.equal(r.acknowledgedIds.has('2'), false, label);
        assert.equal(r.trustworthy, false, label);
        assert.match(r.anomalies[0], /a row that is not an object/, label);
        // Even the id that IS acknowledged is not accepted next to it: the answer contradicts itself.
        assert.equal(attributeOutcome(r, '1').outcome, O.INDETERMINATE, label);
    }
    // One target: an OBJECT row without an id is still its acknowledgement; a bare row never is.
    assert.equal(p({ list: [{}] }, ['7']).acknowledgedIds.has('7'), true);
    for (const row of [null, '5', 5]) {
        const r = p({ list: [row] }, ['7']);
        assert.equal(r.acknowledgedIds.has('7'), false, JSON.stringify(row));
        assert.equal(r.trustworthy, false, JSON.stringify(row));
    }
    // An errorCount that is not a count of errors.
    for (const v of ['many', -1, 1.5, true, {}, []]) {
        const r = p({ errorCount: v });
        assert.match(r.anomalies[0], /errorCount is present but is not a number/, JSON.stringify(v));
        assert.equal(r.trustworthy, false, JSON.stringify(v));
    }
    assert.deepEqual(p({ errorCount: 0 }).anomalies, []);
    assert.deepEqual(p({ errorCount: '0' }).anomalies, []);
    assert.deepEqual(p({ errorCount: null }).anomalies, []);
});

// ---- what the run does with a send that failed ----------------------------------------------------------------------

test('a send that never left: FAILED with notSent, no write counted, no read-back', async () => {
    const h = harness({ sendError: new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: 'ECONNREFUSED: the connection could not be made' }) });
    const r = await h.run({ plans: [plan('1'), plan('2')] });
    assert.deepEqual(outcomes(r), { 1: O.FAILED, 2: O.FAILED });
    assert.equal(r.items[0].notSent, true);
    assert.equal(r.platformWrites, 0);
    assert.equal(r.summary.wroteToPlatform, false);
    assert.equal(h.verifies.calls(), 0);
    assert.equal(h.sends.calls(), 1, 'sent once, not retried');
    assert.deepEqual(r.restore, []);
});

test('the token step meeting a wall or a login page: nothing sent, and the run stops (76 / 77)', async () => {
    for (const [stop, exit] of [['wall', EXIT.RISK], ['login', EXIT.AUTH]]) {
        const h = harness({ sendError: new WriteSendError({ kind: 'not-sent', sent: false, stop, message: 'the anti-forgery token step stopped it' }) });
        const r = await h.run({ plans: [plan('1')] });
        assert.equal(r.stop.kind, stop);
        assert.equal(r.stop.requestSent, false);
        assert.equal(r.items[0].notSent, true);
        assert.equal(writeExit(r).exitCode, exit);
    }
});

test('a followed redirect to a verification page (a PAGE transport: the XMLHttpRequest followed it, only responseURL shows where it ended) stops the run as a wall: 76, no read-back, and the next write through that transport is refused (G4-03)', async () => {
    const walled = ok('x', { text: '<html>captcha</html>', responseURL: 'https://fxg.jinritemai.com/captcha/page?x=1' });
    const { run, t, verifies } = await throughSendWrite({}, { transport: fakeTransport((req) => (req.method === 'POST' ? walled : ok({ code: 0, data: {} }))), observed: { 1: '20', 2: '20' }, attempts: undefined });
    assert.equal(run.stop?.kind, 'wall');
    assert.equal(run.stop?.requestSent, true);
    assert.match(run.stop?.message ?? '', /redirect to a verification page \(https:\/\/fxg\.jinritemai\.com\/captcha\/page\)/);
    assert.doesNotMatch(JSON.stringify(run), /x=1/, 'the query of the page it was sent to is not quoted');
    assert.deepEqual(outcomes(run), { 1: O.INDETERMINATE, 2: O.INDETERMINATE });
    assert.equal(verifies.calls(), 0, 'nothing is read while the run is stopped');
    assert.equal(run.platformWrites, 1);
    assert.equal(writeExit(run).exitCode, EXIT.RISK);
    assert.equal(t.calls.length, 1, 'one request reached the transport: the write; no read-back was sent into the wall');
    // the transport is halted: the next write through it is refused before it is asked
    const again = await throughSendWrite({ code: 0, msg: '', data: {} }, { transport: t, observed: { 1: '20', 2: '20' } });
    assert.equal(t.calls.length, 1, 'the second write never reached the transport');
    assert.equal(again.run.platformWrites, 0);
    assert.equal(again.run.stop?.kind, 'wall');
    // the same redirect to an ordinary page is not a wall: it is an answer that is not this write's (unknown), as before
    const other = await throughSendWrite({}, { transport: fakeTransport(ok('x', { text: '<html></html>', responseURL: 'https://fxg.jinritemai.com/ffa/mshop/homepage/index' })), observed: { 1: '20', 2: '20' } });
    assert.equal(other.run.stop, null);
    assert.equal(writeExit(other.run).exitCode, EXIT.FAILURE);
});

test('a send() that fails before it made a single sendWrite call (a builder refused its input) left nothing behind, with or without a counter; a counter that MOVED is a veto', async () => {
    // Nothing can have gone out through sendWrite when sendWrite was never called: no counter is needed to say so.
    const bare = harness({ sendError: new RangeError('the value is out of range'), observed: { 1: '10' } });
    const a = await bare.run({ plans: [plan('1')] });
    assert.equal(a.items[0].outcome, O.FAILED);
    assert.equal(a.items[0].notSent, true);
    assert.equal(a.platformWrites, 0);
    assert.equal(bare.verifies.calls(), 0);
    // A counter that did not move agrees.
    let requests = 0;
    const same = harness({ attempts: () => requests, sendError: new RangeError('the value is out of range') });
    const b = await same.run({ plans: [plan('1')] });
    assert.equal(b.items[0].outcome, O.FAILED);
    assert.equal(b.items[0].notSent, true);
    assert.equal(b.platformWrites, 0);
    // A counter that MOVED while send() made no sendWrite call: the module went around sendWrite, and something may have left.
    const moved = harness({
        attempts: () => requests,
        send: async () => { requests += 1; throw new TypeError('post-processing failed'); },
        observed: { 1: '10' },
    });
    const c = await moved.run({ plans: [plan('1')] });
    assert.equal(c.items[0].outcome, O.INDETERMINATE);
    assert.equal(c.items[0].notSent, undefined);
    assert.match(c.items[0].detail, /the request may or may not have gone out/);
    assert.equal(c.platformWrites, 1);
    assert.equal(moved.verifies.calls(), 1, 'read back');
    // A WriteSendError that says it left, thrown by a send() that never called sendWrite, is taken at its word.
    const claims = harness({ sendError: new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: 'lost' }), observed: { 1: '10' } });
    const d = await claims.run({ plans: [plan('1')] });
    assert.equal(d.items[0].outcome, O.INDETERMINATE);
    assert.equal(d.platformWrites, 1);
});

test('a business refusal is FAILED with the platform\'s words; the read-back can confirm nothing moved — or contradict the refusal', async () => {
    const refusal = () => new WriteSendError({ kind: 'refused', sent: true, stop: null, message: 'code 40001 — 库存不足', platformCode: 40001 });
    const same = harness({ sendError: refusal(), observed: { 1: '10' } });
    const r1 = await same.run({ plans: [plan('1')] });
    assert.equal(r1.items[0].outcome, O.FAILED);
    assert.match(r1.items[0].detail, /the platform refused this write and said why: code 40001 — 库存不足/);
    assert.match(r1.items[0].detail, /A later read confirms the value did not change/);
    assert.equal(same.verifies.calls(), 1, 'a refusal is read back too, so that it can be contradicted');
    assert.deepEqual(r1.restore, []);

    const moved = harness({ sendError: refusal(), observed: { 1: '20' } });
    const r2 = await moved.run({ plans: [plan('1')] });
    assert.equal(r2.items[0].outcome, O.INDETERMINATE);
    assert.match(r2.items[0].detail, /REFUSED this write.*shows the requested value.*The refusal and the object disagree/s);
    assert.equal(r2.restore.length, 1, 'the object may have changed, so what it read before is kept');

    const noValue = harness({ sendError: refusal(), observed: { 1: null } });
    const r3 = await noValue.run({ plans: [plan('1')] });
    assert.match(r3.items[0].detail, /neither confirms nor contradicts the refusal/);
});

test('a wall or a login problem in the ANSWER: the write was sent, every target is INDETERMINATE, nothing is read further, the run stops', async () => {
    for (const [stop, exit] of [['wall', EXIT.RISK], ['login', EXIT.AUTH]]) {
        const h = harness({ sendError: new WriteSendError({ kind: 'stopped', sent: true, stop, message: 'rate-limit — HTTP 429' }), observed: { 1: '20' } });
        const r = await h.run({ plans: [plan('1'), plan('2')] });
        assert.deepEqual(outcomes(r), { 1: O.INDETERMINATE, 2: O.INDETERMINATE });
        assert.equal(h.verifies.calls(), 0, 'the same wall would meet the read');
        assert.equal(r.stop.kind, stop);
        assert.equal(r.stop.requestSent, true);
        assert.match(r.items[0].detail, /WAS SENT and the platform answered with a stop condition/);
        assert.equal(writeExit(r).exitCode, exit);
        assert.match(writeExit(r).warning, /The write was sent/);
    }
});

test('no usable answer (lost, cut, not JSON): INDETERMINATE, read back — the requested value is OBSERVED_DESIRED_STATE, never a success', async () => {
    const lost = () => new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: 'the request was handed to the network and timed out without an answer' });
    const applied = harness({ sendError: lost(), observed: { 1: '20' } });
    const r1 = await applied.run({ plans: [plan('1')] });
    assert.equal(r1.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.match(r1.items[0].detail, /it does not clear the problem above/);
    const notApplied = harness({ sendError: lost(), observed: { 1: '10' } });
    const r2 = await notApplied.run({ plans: [plan('1')] });
    assert.equal(r2.items[0].outcome, O.INDETERMINATE);
    assert.match(r2.items[0].detail, /a later read still shows the previous value; the write may not have applied/);
    assert.equal(r2.platformWrites, 1);
    assert.equal(r2.restore.length, 1);
    assert.equal(applied.sends.calls() + notApplied.sends.calls(), 2, 'sent once each, never re-sent');
});

// ---- the evidence for "nothing was sent" ---------------------------------------------------------------------------

test('sendWrite counts itself the moment it is ENTERED, before its first await: nothing that happens afterwards can look like "nothing was sent"', async () => {
    await insideSend(async () => {
        const t = fakeTransport(ok({ code: 0, msg: '', data: {} }));
        assert.equal(writeAttempts(t), 0);
        const pending = sendWrite(t, SITES.fxg, REQ);
        assert.equal(writeAttempts(t), 1, 'counted synchronously, while the transport has not answered');
        await pending;
        await sendWrite(t, SITES.fxg, REQ).catch(() => undefined); // refused (a run sends one write request) — but it was entered, and counted
        assert.equal(writeAttempts(t), 2);
        assert.equal(t.requests, 1, 'the second one never reached the transport');
        assert.equal(writeAttempts(fakeTransport(ok({}))), 0, 'every transport has its own count');
    });
    await assert.rejects(sendWrite(null, SITES.fxg, REQ), TypeError);
});

test('a module that puts its own timeout around the write: the request is on the wire, so the run is INDETERMINATE and reads back — never "not sent"', async () => {
    // The run waits for a write request that send() gave up on (its own timeout and the page transport's 5000 ms: F-05), and this stand-in's answer never comes until
    // the test lets it go — so the two clocks are the test's: the module's own timeout fires when the test says, and so does the end of the run's wait (no real waiting).
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        let received = 0;
        // Like the HTTP transport, this one counts a request only when its answer arrives: at the moment the module gives up the count has not moved.
        let release;
        const answerComes = new Promise((resolve) => { release = resolve; });
        const t = fakeTransport(null, {
            async request() { received += 1; await answerComes; t.requests += 1; return ok({ code: 0, msg: '', data: {} }); },
        });
        const turns = async (n = 20) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
        const pending = throughSendWrite(null, {
            transport: t, plans: [plan('1')], observed: { 1: '20' },
            send: () => Promise.race([sendWrite(t, SITES.fxg, REQ), sleep(5).then(() => { throw new Error('the module\'s own write timeout'); })]),
        });
        await turns();
        assert.equal(received, 1, 'the request was made');
        mock.timers.tick(5); // the module gives up
        await turns();
        assert.equal(t.requests, 0, 'and the transport had not counted it yet when the module gave up');
        mock.timers.tick(35001); // the run has waited as long as the request may take (its own 30000 ms and the 5000 of the page transport)
        const { run, verifies } = await pending;
        assert.equal(run.items[0].outcome, O.OBSERVED_DESIRED_STATE);
        assert.equal(run.items[0].notSent, undefined);
        assert.match(run.items[0].detail, /may or may not have gone out/);
        assert.equal(run.platformWrites, 1);
        assert.equal(verifies.calls(), 1, 'it is read back, not abandoned');
        assert.equal(run.restore.length, 1);
        release(); // the late answer arrives after the run is over; nothing is waiting for it
        await turns(1);
        assert.equal(t.requests, 1, 'and it is counted when it does arrive');
    } finally {
        mock.timers.reset();
    }
});

test('"nothing was sent" is decided by what send() did through sendWrite, not by a counter the module wired: no counter, a dead one, another transport\'s or a broken one cannot turn "the write left" into "nothing was sent"', async () => {
    const other = fakeTransport(ok({}));
    const wirings = [
        ['no attempts at all', () => ({})],
        ['a dead counter (always 0)', () => ({ attempts: () => 0 })],
        ['another transport\'s counter', () => ({ attempts: () => writeAttempts(other) }), true],
        ['a counter that throws', () => ({ attempts: () => { throw new Error('no counter'); } })],
        ['a counter that is not a number', () => ({ attempts: () => 'x' })],
        ['NaN', () => ({ attempts: () => Number.NaN })],
        ['the right counter', (t) => ({ attempts: () => writeAttempts(t) })],
    ];
    for (const [label, wire, misWired = false] of wirings) {
        const t = fakeTransport(ok({ code: 0, msg: '', data: {} }));
        const verifies = counter();
        const reading = readThrough(t);
        const r = await runWritePlan({
            execute: true, plans: [plan('1')], ...wire(t),
            // the module's own code fails AFTER the write was answered
            send: async () => { await sendWrite(t, SITES.fxg, REQ); throw new TypeError('post-processing after the write was answered'); },
            verify: async (asked) => { verifies(asked); return reading(asked); },
        });
        assert.equal(writesOf(t).length, 1, `${label}: the transport received the write`);
        // a counter that names ANOTHER transport tells the run to look for the read-back there: it finds none, and the read-back is not used
        assert.equal(r.items[0].outcome, misWired ? O.INDETERMINATE : O.OBSERVED_DESIRED_STATE, label);
        assert.equal(r.items[0].notSent, undefined, label);
        assert.match(r.items[0].detail, /the request may or may not have gone out/, label);
        assert.equal(r.platformWrites, 1, label);
        assert.equal(r.restore.length, 1, `${label}: the way back is kept`);
        assert.equal(verifies.calls(), 1, `${label}: read back`);
        assert.equal(writeExit(r).exitCode, EXIT.FAILURE, label);
    }
});

test('a transport that throws is "not sent" only when its own request count did not move; otherwise the request may have left', async () => {
    const boom = async () => { throw new Error('no tab'); };
    const a = await wrote({ requests: 3, request: boom }, SITES.fxg, REQ).then(() => null, (e) => e);
    assert.equal(a.kind, 'not-sent');
    assert.equal(a.sent, false);
    const moved = { requests: 3, request: async () => { moved.requests += 1; throw new Error('after the hand-over'); } };
    const b = await wrote(moved, SITES.fxg, REQ).then(() => null, (e) => e);
    assert.equal(b.kind, 'unknown');
    assert.equal(b.sent, true);
    for (const requests of [undefined, null, 'x', 1.5, -1, Number.NaN]) {
        const e = await wrote({ requests, request: boom }, SITES.fxg, REQ).then(() => null, (x) => x);
        assert.equal(e.kind, 'unknown', `a count of ${String(requests)} proves nothing`);
        assert.equal(e.sent, true);
    }
    const login = { requests: 0, request: async () => { login.requests += 1; throw new DyError('NOT_LOGGED_IN', 'gone', { exitCode: EXIT.AUTH }); } };
    const c = await wrote(login, SITES.fxg, REQ).then(() => null, (e) => e);
    assert.equal(c.kind, 'unknown');
    assert.equal(c.stop, 'login', 'the stop it implies is kept');
});

test('a result that is not an object, or that the classifier cannot read, is "unknown" — the request may have left — unless the transport itself said it did not', async () => {
    for (const result of [undefined, null, 5, 'ok']) {
        const e = await wrote({ requests: 0, request: async () => result }, SITES.fxg, REQ).then(() => null, (x) => x);
        assert.equal(e.kind, 'unknown', String(result));
        assert.equal(e.sent, true);
    }
    const odd = { requests: 1, request: async () => ({ ...ok({ code: 0 }), headerNames: 'not a list' }) };
    const a = await wrote(odd, SITES.fxg, REQ).then(() => null, (x) => x);
    assert.equal(a.kind, 'unknown');
    assert.match(a.message, /could not be read/);
    // The token step stopped the request (the transport says sent:false); a message the classifier cannot build does not undo that.
    const stopped = { requests: 1, request: async () => ({ sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 200, redirect: { to: 'https://x.example/login', location: '/login' }, headerNames: [] } }) };
    const b = await wrote(stopped, SITES.fxg, { ...REQ, url: 'not a url' }).then(() => null, (x) => x);
    assert.equal(b.kind, 'not-sent');
    assert.equal(b.sent, false);
});

// ---- what send() did, as the base saw it: every sendWrite call is on record ---------------------------------------------

/** A transport that answers from a script, one entry per request; like the real ones it counts a request only when it left. */
function scripted(script) {
    const t = {
        kind: 'http', requests: 0, received: 0, calls: [],
        async request(req, options) {
            t.calls.push({ req, options });
            const r = script[Math.min(t.received, script.length - 1)];
            t.received += 1;
            if (r === 'throw') throw new Error('no tab');
            if (r.sent !== false) t.requests += 1;
            return r;
        },
    };
    return writeTransport(t);
}
const answered = () => ok({ code: 0, msg: '', data: {} });
const LOGIN_STOP = () => ({ sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 302, responseURL: 'https://fxg-sso.jinritemai.com/login', redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: '/login' }, headerNames: [] } });
/** send(): two write requests; the first one's failure does not stop the second. */
const twice = (t, request = REQ) => async () => {
    await sendWrite(t, SITES.fxg, request).catch(() => undefined);
    return sendWrite(t, SITES.fxg, request);
};

test('one run, ONE write request: whatever the first one met, a second (a retry, a second chunk, a concurrent duplicate) is refused before it reaches the transport — INDETERMINATE, read back, the way back kept', async () => {
    const rows = [
        // [label, script for the first request, outcome after a read-back that shows the requested value, verify calls, stop]
        ['the first was answered', [answered()], O.OBSERVED_DESIRED_STATE, 1, null],
        ['the first was refused by the platform (business code)', [ok({ code: 40001, msg: 'no' })], O.OBSERVED_DESIRED_STATE, 1, null],
        ['the first timed out', [{ sent: true, timedOut: true }], O.OBSERVED_DESIRED_STATE, 1, null],
        ['the first was lost with the connection', [{ sent: true, networkError: true, networkFailure: { errorText: 'UND_ERR_SOCKET' } }], O.OBSERVED_DESIRED_STATE, 1, null],
        ['the first met a wall', [ok({}, { status: 429 })], O.INDETERMINATE, 0, 'wall'],
        ['the first met a login page', [ok({ code: 10008, msg: 'login is gone' })], O.INDETERMINATE, 0, 'login'],
    ];
    for (const [label, script, outcome, verifyCalls, stop] of rows) {
        for (const wired of [false, true]) {
            const t = scripted([...script, answered()]);
            const verifies = counter();
            const reading = readThrough(t);
            const r = await runWritePlan({
                execute: true, plans: [plan('1')], ...(wired ? { attempts: () => writeAttempts(t) } : {}), send: twice(t),
                verify: async (asked) => { verifies(asked); return wired ? reading(asked) : new Map(asked.map((p) => [p.id, '20'])); },
            });
            const what = `${label}${wired ? ' (with the template counter)' : ''}`;
            assert.equal(writesOf(t).length, 1, `${what}: the second request never reached the transport`);
            assert.equal(r.items[0].outcome, outcome, what);
            assert.equal(r.items[0].notSent, undefined, `${what}: never called "not sent"`);
            assert.equal(r.platformWrites, 1, `${what}: one request may have left`);
            assert.equal(r.restore.length, 1, `${what}: the way back is kept`);
            assert.equal(verifies.calls(), verifyCalls, `${what}: read back only when nothing stops the run`);
            assert.equal(r.stop?.kind ?? null, stop, what);
            assert.match(r.anomalies.join(), /send\(\) tried to make 1 more write request\(s\)/, what);
        }
    }
    // a concurrent duplicate: the second is refused in the same breath, the transport is asked once
    const t = scripted([answered(), answered()]);
    const r = await runWritePlan({
        execute: true, plans: [plan('1')], send: async () => { const [a] = await Promise.all([sendWrite(t, SITES.fxg, REQ), sendWrite(t, SITES.fxg, REQ)]); return a; },
        verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
    });
    assert.equal(t.received, 1);
    assert.equal(r.items[0].outcome, O.OBSERVED_DESIRED_STATE, 'the duplicate was refused, and a module that made one is told so: not VERIFIED');
    // a first request that was refused BEFORE it left (nothing was made) is no reason to refuse the next: a retry after a local refusal is safe
    for (const first of [{ sent: false, error: 'refused locally' }, 'throw']) {
        const u = scripted([first, answered()]);
        const ru = await runWritePlan({ execute: true, plans: [plan('1')], send: twice(u), verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])) });
        assert.equal(u.received, 2, 'both were made: the first never left');
        assert.equal(ru.items[0].outcome, O.VERIFIED_SUCCESS);
        assert.equal(ru.platformWrites, 1);
        assert.deepEqual(ru.anomalies, []);
    }
});

test('a send() that swallows the failure of every request it made and returns an answer of its own: nothing reached the platform, so that answer is not the platform\'s — INDETERMINATE, never "accepted"', async () => {
    const swallow = (script, then) => {
        const t = scripted(script);
        return runWritePlan({
            execute: true, plans: [plan('1')],
            send: async () => { for (let i = 0; i < script.length; i += 1) await sendWrite(t, SITES.fxg, REQ).catch(() => undefined); return then; },
            verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
        });
    };
    // an answer of the shape a success has, and one that names the target as done: made up by the module, not said by the platform
    for (const answer of [{ data: {} }, { data: { list: [{ id: '1' }], errorCount: 0 } }]) {
        for (const script of [[{ sent: false, error: 'refused locally' }], [{ sent: false, error: 'refused' }, 'throw']]) {
            const r = await swallow(script, answer);
            const it = r.items[0];
            assert.equal(it.outcome, O.OBSERVED_DESIRED_STATE, `${script.length} refused request(s), read-back shows the requested value: an observation only, never VERIFIED`);
            assert.match(it.detail, /send\(\) returned an answer, but every write request it made was refused before it went/);
            assert.equal(it.notSent, undefined);
            assert.match(r.anomalies.join(), /send\(\) returned an answer although every sendWrite call it made was refused before it went/);
            assert.equal(r.platformWrites, 1, 'nothing left, but an answer came back: a write may have been made around sendWrite');
            assert.equal(r.restore.length, 1, 'the way back is kept: a bypass cannot be ruled out');
            assert.equal(writeExit(r).exitCode, EXIT.FAILURE);
        }
    }
    // a request that DID leave and then failed is not this case: the module may have made sense of it (a business refusal turned into per-target errors)
    const refusal = ok({ code: 40001, msg: 'no' });
    const t = scripted([refusal]);
    const converted = await runWritePlan({
        execute: true, plans: [plan('1')],
        send: async () => { await sendWrite(t, SITES.fxg, REQ).catch(() => undefined); return { data: { errorCount: 1, errorDetails: [{ id: '1', msg: 'no' }] } }; },
        verify: async (asked) => new Map(asked.map((p) => [p.id, '10'])),
    });
    assert.equal(converted.items[0].outcome, O.FAILED);
    assert.doesNotMatch(converted.items[0].detail, /every write request it made was refused before it went/);
    // one request refused before it left and another answered: a safe retry, not a swallowed failure — the answer is the second's and the run trusts it
    const tw = scripted([{ sent: false, error: 'refused locally' }, answered()]);
    const mixed = await runWritePlan({ execute: true, plans: [plan('1')], send: twice(tw), verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])) });
    assert.equal(mixed.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.doesNotMatch(mixed.items[0].detail, /every write request it made was refused before it went/);
    // and a send() that fails after its requests were refused, while a counter says something else was requested: its own error, not an answer it never gave
    const t3 = scripted([{ sent: false, error: 'refused locally' }]);
    let moved = 0;
    const vetoed = await runWritePlan({
        execute: true, plans: [plan('1')], attempts: () => { moved += 3; return moved; },
        send: async () => { await sendWrite(t3, SITES.fxg, REQ).catch(() => undefined); throw new Error('post-processing failed'); },
        verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
    });
    assert.equal(vetoed.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.match(vetoed.items[0].detail, /an unexpected error came while sending \(post-processing failed\)/);
    assert.doesNotMatch(vetoed.items[0].detail, /returned an answer/);
    assert.doesNotMatch(vetoed.anomalies.join(), /returned an answer/);
    // and an answer with no sendWrite call at all is the module's own business (it may have gone around sendWrite)
    const none = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])) });
    assert.equal(none.items[0].outcome, O.VERIFIED_SUCCESS);
});

test('only requests that provably did not leave read as "not sent": every sendWrite call of the run was refused before it went, or there was none', async () => {
    for (const [label, script, request, made] of [
        ['both refused locally', [{ sent: false, error: 'refused' }, { sent: false, error: 'refused again' }], REQ, 2],
        ['refused locally, then thrown by the transport with its count unmoved', [{ sent: false, error: 'refused' }, 'throw'], REQ, 2],
        // a login page met at the token step halts the transport: the second request is not even tried (nothing is written through a transport that met a stop)
        ['stopped at the token step, then the second is not made', [LOGIN_STOP(), LOGIN_STOP()], REQ, 1],
        // the transport says sent:false, but its result cannot be read to the end (the URL the message needs is broken): its word stands
        ['both refused, with a result the classifier cannot read to the end', [LOGIN_STOP(), LOGIN_STOP()], { ...REQ, url: 'not a url' }, 2],
    ]) {
        for (const wired of [false, true]) {
            const t = scripted(script);
            const verifies = counter();
            const r = await runWritePlan({
                execute: true, plans: [plan('1')], send: twice(t, request), ...(wired ? { attempts: () => writeAttempts(t) } : {}),
                verify: async (asked) => { verifies(asked); return new Map(); },
            });
            const what = `${label}${wired ? ' (with the template counter)' : ''}`;
            assert.equal(t.received, made, what);
            assert.equal(t.requests, 0, `${what}: nothing was answered`);
            assert.equal(r.items[0].outcome, O.FAILED, what);
            assert.equal(r.items[0].notSent, true, what);
            assert.equal(r.platformWrites, 0, what);
            assert.deepEqual(r.restore, [], what);
            assert.equal(verifies.calls(), 0, what);
        }
    }
    // one that left, then a module error of its own that claims "not sent" (a WriteSendError it built itself): the record says something left
    const t = scripted([answered()]);
    const r = await runWritePlan({
        execute: true, plans: [plan('1')], verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
        send: async () => { await sendWrite(t, SITES.fxg, REQ); throw new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: 'the module says so' }); },
    });
    assert.equal(r.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.equal(r.items[0].notSent, undefined);
    assert.equal(r.platformWrites, 1);
    // a request refused locally and then a module error of its own: nothing left, so it is still "not sent"
    const u = scripted([{ sent: false, error: 'refused' }]);
    const ru = await runWritePlan({ execute: true, plans: [plan('1')], send: async () => { await sendWrite(u, SITES.fxg, REQ).catch(() => undefined); throw new TypeError('after the refusal'); } });
    assert.equal(ru.items[0].outcome, O.FAILED);
    assert.equal(ru.items[0].notSent, true);
    assert.equal(ru.platformWrites, 0);
    // a request refused locally and then another that left, then a module error: something left
    const v = scripted([{ sent: false, error: 'refused' }, answered()]);
    const rv = await runWritePlan({
        execute: true, plans: [plan('1')], verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
        send: async () => { await sendWrite(v, SITES.fxg, REQ).catch(() => undefined); await sendWrite(v, SITES.fxg, REQ); throw new TypeError('after the second'); },
    });
    assert.equal(rv.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.equal(rv.items[0].notSent, undefined);
    assert.equal(rv.platformWrites, 1, 'the first never left; the second may have');
});

test('a wall or a login met by the read-back after a send() whose second request was refused ends the run (76 / 77), keeps every row INDETERMINATE and says a write was sent', async () => {
    for (const [kind, exit, err] of [
        ['wall', EXIT.RISK, new DyError('RISK_CONTROL', 'rate-limit — HTTP 429', { exitCode: EXIT.RISK })],
        ['login', EXIT.AUTH, new DyError('SESSION_EXPIRED', 'the answer came from a login page', { exitCode: EXIT.AUTH })],
    ]) {
        const t = scripted([answered(), answered()]);
        const r = await runWritePlan({
            execute: true, plans: [plan('1'), plan('2')], send: twice(t), verify: async () => { throw err; },
        });
        assert.equal(r.platformWrites, 1, kind);
        assert.deepEqual(outcomes(r), { 1: O.INDETERMINATE, 2: O.INDETERMINATE }, kind);
        assert.equal(r.stop.kind, kind);
        assert.equal(r.stop.requestSent, false, 'it is the READ that met it');
        assert.match(r.items[0].detail, /verification read stopped/, kind);
        assert.equal(r.restore.length, 2, kind);
        const exitInfo = writeExit(r);
        assert.equal(exitInfo.exitCode, exit, kind);
        assert.match(exitInfo.warning, /A write was sent earlier in this run: read the object back/, `${kind}: the warning says a write was sent`);
    }
});

test('the exit code of a run that ends with several kinds of failure is the most urgent one: a wall (76), then a login (77), then any target not confirmed (1), then the rest (1)', async () => {
    const mixed = async (over = {}) => runWritePlan({
        execute: true, send: () => platformAnswer(), verify: async () => new Map(),
        plans: [plan('1', { approvedCurrent: '99' }), plan('2', { blocked: ['locked'] }), plan('3')],
        ...over,
    });
    // a conflict, a target that was blocked, and one that was accepted but never read back: not confirmed => 1 with the unknown-outcome warning
    const a = await mixed();
    assert.deepEqual(outcomes(a), { 1: O.STATE_CONFLICT, 2: O.FAILED, 3: O.ACCEPTED_UNVERIFIED });
    assert.deepEqual([writeExit(a).exitCode, /OUTCOME_UNKNOWN/.test(writeExit(a).warning)], [EXIT.FAILURE, true]);
    // only refusals and failures, nothing unconfirmed: 1, named by the headline
    const b = await mixed({ plans: [plan('1', { approvedCurrent: '99' }), plan('2', { blocked: ['locked'] })] });
    assert.equal(b.summary.overall, 'FAILED');
    assert.deepEqual([writeExit(b).exitCode, /WRITE_FAILED/.test(writeExit(b).warning)], [EXIT.FAILURE, true]);
    // a wall or a login over all of it
    const wall = new DyError('RISK_CONTROL', 'rate-limit — HTTP 429', { exitCode: EXIT.RISK });
    const login = new DyError('SESSION_EXPIRED', 'login page', { exitCode: EXIT.AUTH });
    const c = await mixed({ verify: async () => { throw wall; } });
    assert.equal(c.items[2].outcome, O.ACCEPTED_UNVERIFIED);
    assert.equal(writeExit(c).exitCode, EXIT.RISK);
    const d = await mixed({ verify: async () => { throw login; } });
    assert.equal(writeExit(d).exitCode, EXIT.AUTH);
    // the run ends at the first stop: a login met by a re-read is not overtaken by anything the later targets would have met
    const e = await runWritePlan({
        execute: true, send: () => platformAnswer(),
        plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => { throw login; } }), plan('2', { approvedCurrent: '10', conflictCheck: async () => { throw wall; } })],
    });
    assert.equal(e.stop.kind, 'login');
    assert.equal(writeExit(e).exitCode, EXIT.AUTH);
    assert.equal(e.items[1].outcome, O.FAILED, 'the second re-read was never made');
    // a stop that comes with an answer beats the read-back it prevents
    const f = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: async () => { throw new WriteSendError({ kind: 'stopped', sent: true, stop: 'wall', message: 'rate-limit — HTTP 429' }); } });
    assert.equal(writeExit(f).exitCode, EXIT.RISK);
});

test('a send() that splices the batch it was given cannot lose a row: it was given a copy, and the target it took out ends INDETERMINATE (unknown) — never "not sent"', async () => {
    const r = await runWritePlan({
        execute: true, plans: [plan('1'), plan('2')],
        send: async (batch) => { batch.splice(1, 1); return platformAnswer({ list: [{ id: '1' }] }); },
        verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
    });
    assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.equal(r.items[1].outcome, O.INDETERMINATE);
    assert.equal(r.items[1].notSent, undefined);
    assert.match(r.items[1].detail, /the run ended without a verdict for this target after the write was sent/);
    assert.match(r.anomalies.join(), /send\(\) took 1 target\(s\) out of the batch it was given/);
    assert.equal(r.platformWrites, 1);
    assert.equal(r.restore.length, 2, 'the way back of the target it took out is kept too');
});

test('preSendCheck, send and describeRequest are given copies of the batch: what they do to it changes nothing — nothing is lost, nothing is sent empty', async () => {
    const sent = [];
    const described = [];
    const r = await runWritePlan({
        execute: true, plans: [plan('1'), plan('2')],
        preSendCheck: async (batch) => { batch.length = 0; return null; },
        describeRequest: (batch) => { described.push(batch.map((p) => p.id)); batch.length = 0; return { method: 'POST', path: '/x' }; },
        send: async (batch) => { sent.push(batch.map((p) => p.id)); return platformAnswer({ list: [{ id: '1' }, { id: '2' }] }); },
        verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
    });
    assert.deepEqual(sent, [['1', '2']], 'send() got the whole batch, not what the pre-send check made of its copy');
    assert.deepEqual(described, [['1', '2']]);
    assert.deepEqual(outcomes(r), { 1: O.VERIFIED_SUCCESS, 2: O.VERIFIED_SUCCESS });
    // a pre-send check that refuses every target sends nothing at all
    const none = harness();
    const rn = await none.run({ plans: [plan('1'), plan('2')], preSendCheck: async () => ({ perTarget: new Map([['1', 'a'], ['2', 'b']]) }) });
    assert.equal(none.sends.calls(), 0);
    assert.deepEqual(outcomes(rn), { 1: O.STATE_CONFLICT, 2: O.STATE_CONFLICT });
});

test('a 千川 write that acts as another advertiser account than the identity check asked about is refused BEFORE it is sent (not-sent, provable)', async () => {
    const AAVID = '9300000000000001';
    const OTHER = '9300000000000002';
    const withCheck = (asked, extra = {}) => {
        const check = { verdict: 'MATCH', checked: ['shopId'], endpoint: 'GET /x', via: 'http', note: 'n' };
        if (asked !== undefined) Object.defineProperty(check, 'askedAavid', { value: asked, enumerable: false });
        return fakeTransport(answersFor({ code: 0, msg: '', data: {} }), { identityCheck: check, ...extra });
    };
    const q = (aavid) => ({ ...REQ, url: `https://qianchuan.jinritemai.com/ad/x${aavid === undefined ? '' : `?aavid=${aavid}`}` });
    const attempt = (t, request, site = SITES.qianchuan) => wrote(t, site, request).then(() => null, (e) => e);
    // the account the check asked about: it goes
    const same = withCheck(AAVID);
    assert.equal(await attempt(same, q(AAVID)), null);
    assert.equal(same.calls.length, 1);
    // another account: refused before the transport is called, and provably not sent
    const other = withCheck(AAVID);
    const e = await attempt(other, q(OTHER));
    assert.equal(e.kind, 'not-sent');
    assert.equal(e.sent, false);
    assert.match(e.message, /the identity check was made for another advertiser account than the one this request acts as/);
    assert.doesNotMatch(e.message, new RegExp(`${AAVID}|${OTHER}`), 'no account id in the message');
    assert.equal(other.calls.length, 0, 'the transport was never asked');
    assert.equal(writeAttempts(other), 1, 'the call still counts');
    // a check whose account was not recorded cannot be told to cover this one
    const unrecorded = withCheck(undefined);
    assert.equal((await attempt(unrecorded, q(AAVID))).kind, 'not-sent');
    assert.equal(unrecorded.calls.length, 0);
    // nothing to contradict: no identity check ran, or the site has no advertiser account
    assert.equal(await attempt(fakeTransport(answersFor({ code: 0, msg: '', data: {} })), q(OTHER)), null);
    assert.equal(await attempt(fakeTransport(answersFor({ code: 0, msg: '', data: {} })), q(undefined)), null, 'no check, no claim to contradict');
    assert.equal(await attempt(withCheck(AAVID), q(OTHER), SITES.fxg), null);
    assert.equal(await attempt(withCheck(AAVID), q(undefined), SITES.fxg), null);
    // an aavid that is not an account id is refused before sending, like any request the guard cannot read
    const junk = withCheck(AAVID);
    assert.equal((await attempt(junk, q('abc'))).kind, 'not-sent');
    assert.equal(junk.calls.length, 0);
    // through a run: FAILED, notSent, no write counted — with and without the template's counter
    for (const wired of [false, true]) {
        const t = withCheck(AAVID);
        const { run } = await throughSendWrite(null, { transport: t, plans: [plan('1')], ...(wired ? { attempts: () => writeAttempts(t) } : {}), send: () => sendWrite(t, SITES.qianchuan, q(OTHER)) });
        assert.equal(run.items[0].outcome, O.FAILED);
        assert.equal(run.items[0].notSent, true);
        assert.equal(run.platformWrites, 0);
    }
});

test('the acting-as guard looks at EVERY place a 千川 request names an account: all of them must be the account the check asked about, and there must be at least one', async () => {
    const CHECKED = '7000000000000000001';
    const OTHER = '7000000000000000002';
    const T = '1000000000000000009';
    const base = 'https://qianchuan.jinritemai.com/ad/api/x/write';
    const json = (body, url = base) => ({ ...REQ, url, body, bodyType: 'json' });
    const form = (body, url = base) => ({ ...REQ, url, body, bodyType: 'form' });
    const raw = (body, url = base) => ({ ...REQ, url, body, bodyType: 'raw' });
    const scenarios = [
        // [label, request, goes?]
        ['query = checked', json(`{"ids":["${T}"]}`, `${base}?aavid=${CHECKED}`), true],
        ['query = other', json(`{"ids":["${T}"]}`, `${base}?aavid=${OTHER}`), false],
        ['query = checked, body json aavid = other', json(`{"aavid":"${OTHER}","ids":["${T}"]}`, `${base}?aavid=${CHECKED}`), false],
        ['query = checked, body json aavid = checked', json(`{"aavid":"${CHECKED}","ids":["${T}"]}`, `${base}?aavid=${CHECKED}`), true],
        ['body json aavid = checked only, no query', json(`{"aavid":"${CHECKED}","ids":["${T}"]}`), true],
        ['body json aavid = checked as a 19-digit number', json(`{"aavid":${CHECKED},"ids":["${T}"]}`), true],
        ['body json aavid = other (string)', json(`{"aavid":"${OTHER}","ids":["${T}"]}`), false],
        ['body json aavid = other (19-digit number, not rounded)', json(`{"aavid":${OTHER},"ids":["${T}"]}`), false],
        ['body json: nested aavid = checked first, top-level = other', json(`{"items":[{"aavid":"${CHECKED}"}],"aavid":"${OTHER}"}`), false],
        ['body json: nested aavid = other, top-level = checked', json(`{"aavid":"${CHECKED}","items":[{"aavid":"${OTHER}"}]}`), false],
        ['body json: several aavid keys at depth, all = checked', json(`{"aavid":"${CHECKED}","items":[{"aavid":"${CHECKED}"},{"deeper":{"aavid":"${CHECKED}"}}]}`), true],
        ['body json: the key spelled with a unicode escape = other', json(`{"aav\\u0069d":"${OTHER}","ids":["${T}"]}`), false],
        ['body json: the key spelled with a unicode escape = checked', json(`{"aav\\u0069d":"${CHECKED}","ids":["${T}"]}`), true],
        ['body json: key in another case (Aavid) = other', json(`{"Aavid":"${OTHER}","aavid":"${CHECKED}"}`), false],
        ['body json: a repeated key, checked then other', json(`{"aavid":"${CHECKED}","aavid":"${OTHER}"}`), false],
        ['body json: a repeated key, both checked', json(`{"aavid":"${CHECKED}","aavid":"${CHECKED}"}`), true],
        ['body json: the word aavid only inside a string VALUE, query = checked', json(`{"note":"aavid=${OTHER}"}`, `${base}?aavid=${CHECKED}`), true],
        // JSON held in a string is read too (G4-06): a filter field, a JSON string inside a JSON string, a query or a form value
        ['body json: a JSON string value names another account (a filter field)', json(`{"aavid":"${CHECKED}","filter":${JSON.stringify(JSON.stringify({ aavid: OTHER }))}}`), false],
        ['body json: a JSON string value names the checked account', json(`{"aavid":"${CHECKED}","filter":${JSON.stringify(JSON.stringify({ aavid: CHECKED }))}}`), true],
        ['body json: a JSON string inside a JSON string inside a JSON body, names another account', json(JSON.stringify({ aavid: CHECKED, a: JSON.stringify({ b: JSON.stringify({ aavid: OTHER }) }) })), false],
        ['body json: a JSON array string names another account', json(JSON.stringify({ aavid: CHECKED, list: JSON.stringify([{ aavid: OTHER }]) })), false],
        ['body json: a string that only looks like JSON is text', json(JSON.stringify({ aavid: CHECKED, note: '{ not json aavid: 1' })), true],
        ['body json: a JSON string with no aavid in it', json(JSON.stringify({ aavid: CHECKED, filter: JSON.stringify({ status: 1 }) })), true],
        ['body json: a JSON string nested deeper than it is read is a problem, never a silence', json(JSON.stringify({ aavid: CHECKED, a: [1, 2, 3, 4, 5, 6].reduce((inner) => JSON.stringify({ x: inner }), JSON.stringify({ aavid: OTHER })) })), false],
        ['query value that is JSON names another account', json('{}', `${base}?aavid=${CHECKED}&filter=${encodeURIComponent(JSON.stringify({ aavid: OTHER }))}`), false],
        ['query value that is JSON names the checked account', json('{}', `${base}?aavid=${CHECKED}&filter=${encodeURIComponent(JSON.stringify({ aavid: CHECKED }))}`), true],
        ['form value that is JSON names another account', form(`aavid=${CHECKED}&filter=${encodeURIComponent(JSON.stringify({ aavid: OTHER }))}`), false],
        ['body json: aavid holds an exponent number', json(`{"aavid":7e18}`, `${base}?aavid=${CHECKED}`), false],
        ['body json: aavid holds an object', json(`{"aavid":{"id":"${CHECKED}"}}`, `${base}?aavid=${CHECKED}`), false],
        ['body json: aavid holds null', json('{"aavid":null}', `${base}?aavid=${CHECKED}`), false],
        ['body json: aavid holds an array', json(`{"aavid":["${CHECKED}"]}`, `${base}?aavid=${CHECKED}`), false],
        ['body that is not JSON although it says it is', json('{"aavid":', `${base}?aavid=${CHECKED}`), false],
        ['body json nested 100 deep', json(`${'['.repeat(100)}${']'.repeat(100)}`, `${base}?aavid=${CHECKED}`), false],
        ['form body aavid = checked', form(`aavid=${CHECKED}&ids=${T}`), true],
        ['form body aavid = other', form(`aavid=${OTHER}&ids=${T}`), false],
        ['form body aavid = checked & aavid = other (repeated)', form(`aavid=${CHECKED}&aavid=${OTHER}&ids=${T}`), false],
        ['form body key percent-encoded (aa%76id) = other', form(`aa%76id=${OTHER}`, `${base}?aavid=${CHECKED}`), false],
        ['form body key in another case (AAVID) = other', form(`AAVID=${OTHER}`, `${base}?aavid=${CHECKED}`), false],
        ['raw body carrying aavid = other', raw(`{"aavid":"${OTHER}"}`, `${base}?aavid=${CHECKED}`), false],
        ['raw body carrying AAVID in capitals', raw(`AAVID=${OTHER}`, `${base}?aavid=${CHECKED}`), false],
        ['raw body that does not mention an aavid, query = checked', raw('{"ids":[1]}', `${base}?aavid=${CHECKED}`), true],
        ['a body of a type nobody knows that mentions an aavid', { ...REQ, url: `${base}?aavid=${CHECKED}`, body: 'aavid: x', bodyType: 'xml' }, false],
        ['a body that is not text', { ...REQ, url: `${base}?aavid=${CHECKED}`, body: { aavid: OTHER }, bodyType: 'json' }, false],
        ['query repeated: aavid=checked&aavid=other', json(`{"ids":[1]}`, `${base}?aavid=${CHECKED}&aavid=${OTHER}`), false],
        ['query key in another case: AAVID = other', json(`{"ids":[1]}`, `${base}?AAVID=${OTHER}`), false],
        ['query key percent-encoded: aa%76id = other', json(`{"ids":[1]}`, `${base}?aa%76id=${OTHER}&aavid=${CHECKED}`), false],
        ['query aavid = checked with a leading zero', json(`{"ids":[1]}`, `${base}?aavid=0${CHECKED}`), false],
        ['query aavid empty', json(`{"ids":[1]}`, `${base}?aavid=`), false],
        ['no aavid anywhere', json(`{"ids":["${T}"]}`), false],
        ['no aavid anywhere, no body', { ...REQ, url: base, body: null, bodyType: null }, false],
    ];
    for (const [label, request, goes] of scenarios) {
        const check = { verdict: 'MATCH', checked: ['shopId'], endpoint: 'GET /x', via: 'http', note: 'n' };
        Object.defineProperty(check, 'askedAavid', { value: CHECKED, enumerable: false });
        const t = fakeTransport(answersFor({ code: 0, msg: '', data: {} }), { identityCheck: check });
        const e = await wrote(t, SITES.qianchuan, request).then(() => null, (x) => x);
        if (goes) {
            assert.equal(e, null, `${label}: it goes`);
            assert.equal(t.calls.length, 1, label);
        } else {
            assert.ok(e instanceof WriteSendError, `${label}: refused`);
            assert.equal(e.kind, 'not-sent', label);
            assert.equal(e.sent, false, label);
            assert.equal(t.calls.length, 0, `${label}: the transport was never asked`);
            assert.doesNotMatch(e.message, new RegExp(`${CHECKED}|${OTHER}`), `${label}: no account id in the message`);
        }
    }
    // what is said about it: another account, none at all, one that cannot be read
    const said = async (request) => {
        const check = { verdict: 'MATCH', checked: ['shopId'], endpoint: 'GET /x', via: 'http', note: 'n' };
        Object.defineProperty(check, 'askedAavid', { value: CHECKED, enumerable: false });
        return (await wrote(fakeTransport(ok({}), { identityCheck: check }), SITES.qianchuan, request).then(() => null, (x) => x)).message;
    };
    assert.match(await said({ ...REQ, url: `${base}?aavid=${CHECKED}`, body: { aavid: OTHER }, bodyType: 'json' }), /the accounts this request names cannot be read \(its body is not text, so the accounts it names cannot be read\)/);
    assert.match(await said(json('{}', `${base}?aavid=${OTHER}`)), /another advertiser account than the one this request acts as/);
    assert.match(await said(json('{}')), /the request names no advertiser account/);
    const hostile = { ...REQ, url: `${base}?aavid=${CHECKED}` };
    Object.defineProperty(hostile, 'body', { get() { throw new Error('a getter that throws'); } });
    assert.match(await said(hostile), /the accounts this request names cannot be read \(a getter that throws\)/);
    assert.match(await said(json('{"aavid":{"a":1}}')), /the accounts this request names cannot be read \(an aavid key in its JSON body holds something that is not an account id\)/);
    assert.match(await said(raw('aavid')), /the accounts this request names cannot be read \(its body \(of a kind this guard cannot read\) mentions an aavid\)/);
    assert.match(await said(json('{"aavid":')), /cannot be read \(its JSON body is not valid JSON\)/);
    assert.match(await said(json(`${'['.repeat(100)}${']'.repeat(100)}`)), /cannot be read \(its JSON body cannot be read for the accounts it names/);
});

test('the write request is labelled purpose "write" for the transport, so the ledger can tell a write from a read', async () => {
    const t = fakeTransport(ok({ code: 0, msg: '', data: {} }));
    await wrote(t, SITES.fxg, REQ, { timeoutMs: 1234 });
    assert.equal(WRITE_PURPOSE, 'write');
    assert.equal(t.calls[0].options.purpose, 'write');
    assert.equal(t.calls[0].options.timeoutMs, 1234);
});

test('platformWrites is the number of write requests that MAY HAVE LEFT, counted by the base itself — with a counter, a wrong one or none; a second request is refused before it counts', async () => {
    const answer = ok({ code: 0, msg: '', data: { list: [{ id: '1' }, { id: '2' }] } });
    for (const [label, wire] of [['no counter', () => ({})], ['a dead counter', () => ({ attempts: () => 0 })], ['the right counter', (t) => ({ attempts: () => writeAttempts(t) })]]) {
        const two = fakeTransport(answer);
        const a = await throughSendWrite(null, {
            transport: two, ...wire(two), observed: { 1: '20', 2: '20' },
            send: async () => { const first = await sendWrite(two, SITES.fxg, REQ); await sendWrite(two, SITES.fxg, REQ).catch(() => undefined); return first; },
        });
        assert.equal(a.run.platformWrites, 1, `${label}: one request left, the other was refused`);
        assert.equal(writesOf(two).length, 1, label);
        assert.deepEqual(outcomes(a.run), { 1: O.OBSERVED_DESIRED_STATE, 2: O.OBSERVED_DESIRED_STATE }, `${label}: the run says a second request was tried, so it is not VERIFIED`);
        assert.match(a.run.anomalies.join(), /send\(\) tried to make 1 more write request\(s\)/, label);
    }
    const one = fakeTransport(answer);
    const b = await throughSendWrite(null, { transport: one, attempts: () => writeAttempts(one), observed: { 1: '20', 2: '20' } });
    assert.equal(b.run.platformWrites, 1);
    assert.deepEqual(outcomes(b.run), { 1: O.VERIFIED_SUCCESS, 2: O.VERIFIED_SUCCESS });
    assert.deepEqual(b.run.anomalies, []);
    // A send() that answered without going through sendWrite at all still made one write: an answer came back (and it is not the platform's).
    const c = await harness({ observed: { 1: '20' }, send: async () => ({ data: {} }) }).run({ plans: [plan('1')] });
    assert.equal(c.platformWrites, 1);
    assert.equal(c.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    const d = await harness({ observed: { 1: '20' }, attempts: () => 0, send: async () => ({ data: {} }) }).run({ plans: [plan('1')] });
    assert.equal(d.platformWrites, 1, 'an answer came back, so a write was made whatever the counter says');
});

test('send() that returns nothing usable after the write could have left: every target is INDETERMINATE, never PREVIEW, and the run says so', async () => {
    for (const [label, ret] of [['undefined', undefined], ['null', null], ['a number', 5], ['a string', 'ok'], ['an array', [1]]]) {
        const verifies = counter();
        const r = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: async () => ret, verify: async (asked) => { verifies(asked); return new Map(); } });
        assert.deepEqual(outcomes(r), { 1: O.INDETERMINATE, 2: O.INDETERMINATE }, label);
        assert.equal(r.platformWrites, 1, label);
        assert.equal(r.summary.overall, 'UNCERTAIN', label);
        assert.equal(writeExit(r).exitCode, EXIT.FAILURE, label);
        assert.match(r.items[0].detail, /send\(\) returned no answer/, label);
        assert.equal(r.restore.length, 2, `${label}: the objects may have changed`);
        assert.equal(verifies.calls(), 0, `${label}: not read back on the strength of an answer nobody read`);
    }
    // An object without `data` is still an answer (nothing in it): the parser reads {}.
    const bare = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer() });
    assert.equal(bare.items[0].outcome, O.ACCEPTED_UNVERIFIED);
});

test('a parse that returns nothing, or a structure the attribution cannot use, never lets the run reject after the send: INDETERMINATE for every target', async () => {
    const good = parseWriteResponse({}, { expectedIds: ['1', '2'] });
    const cases = [
        ['undefined', () => undefined], ['null', () => null], ['a string', () => 'x'], ['an empty object', () => ({})],
        ['no booleans', () => ({ failuresById: new Map(), acknowledgedIds: new Set(), anomalies: [] })],
        ['failuresById a plain object', () => ({ ...good, failuresById: {} })],
        ['acknowledgedIds an array', () => ({ ...good, acknowledgedIds: [] })],
        ['anomalies not a list', () => ({ ...good, anomalies: 'x' })],
        ['hasUnattributedError missing', () => ({ ...good, hasUnattributedError: undefined })],
    ];
    for (const [label, parse] of cases) {
        const r = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: () => platformAnswer(), parse });
        assert.deepEqual(outcomes(r), { 1: O.INDETERMINATE, 2: O.INDETERMINATE }, label);
        assert.match(r.items[0].detail, /the answer parser returned/, label);
        assert.equal(r.platformWrites, 1, label);
    }
});

test('a wall or a login met by a conflict re-read stops the run: what was never processed says so (FAILED, notSent) — no row is left as PREVIEW', async () => {
    for (const [kind, exit] of [['wall', EXIT.RISK], ['login', EXIT.AUTH]]) {
        const err = kind === 'wall'
            ? new DyError('RISK_CONTROL', 'rate-limit — HTTP 429', { exitCode: EXIT.RISK })
            : new DyError('SESSION_EXPIRED', 'the answer came from a login page', { exitCode: EXIT.AUTH });
        const h = harness();
        const r = await h.run({ plans: [
            plan('1', { approvedCurrent: '10', conflictCheck: async () => '10' }),
            plan('2', { approvedCurrent: '10', conflictCheck: async () => { throw err; } }),
            plan('3', { approvedCurrent: '10', conflictCheck: async () => '10' }),
            plan('4'),
        ] });
        assert.equal(h.sends.calls(), 0);
        assert.deepEqual(outcomes(r), { 1: O.FAILED, 2: O.STATE_CONFLICT, 3: O.FAILED, 4: O.FAILED }, kind);
        for (const id of ['1', '3', '4']) {
            const it = r.items.find((x) => x.targetId === id);
            assert.equal(it.notSent, true, `${kind} ${id}`);
            assert.match(it.detail, /^not processed: the run stopped \(/, `${kind} ${id}`);
        }
        assert.equal(r.stop.kind, kind);
        assert.equal(r.stop.requestSent, false);
        assert.equal(r.platformWrites, 0);
        assert.equal(r.summary.wroteToPlatform, false);
        assert.equal(writeExit(r).exitCode, exit);
    }
});

test('settleUndecided: a row nothing decided was never processed — or, once the write could have left, is unknown; decided rows are left alone', () => {
    const rows = () => [makeItem('id', '1'), makeItem('id', '2', { outcome: O.VERIFIED_SUCCESS, detail: 'kept' }), makeItem('id', '3', { outcome: O.NO_CHANGE_NEEDED })];
    const before = rows();
    settleUndecided(before, { sendStarted: false, stopMessage: 'rate-limit — HTTP 429' });
    assert.equal(before[0].outcome, O.FAILED);
    assert.equal(before[0].notSent, true);
    assert.equal(before[0].detail, 'not processed: the run stopped (rate-limit — HTTP 429); nothing was sent for it');
    const quiet = rows();
    settleUndecided(quiet, { sendStarted: false });
    assert.equal(quiet[0].detail, 'not processed: the run ended before this target was handled; nothing was sent for it');
    const after = rows();
    settleUndecided(after, { sendStarted: true, stopMessage: 'ignored: a write may have gone out' });
    assert.equal(after[0].outcome, O.INDETERMINATE);
    assert.equal(after[0].notSent, undefined, 'never claimed as not sent once the write could have left');
    assert.match(after[0].detail, /the run ended without a verdict for this target after the write was sent/);
    for (const set of [before, quiet, after]) {
        assert.deepEqual([set[1].outcome, set[1].detail, set[2].outcome], [O.VERIFIED_SUCCESS, 'kept', O.NO_CHANGE_NEEDED]);
    }
});

test('a WriteSendError that contradicts itself about whether it left is not proof of anything: the run reads it as may-have-left', async () => {
    for (const [label, classification] of [
        ['"not sent" while saying it was sent', { kind: 'not-sent', sent: true, stop: null, message: 'x' }],
        ['sent:false while calling itself an answer that was not understood', { kind: 'unknown', sent: false, stop: null, message: 'x' }],
        ['sent:false while calling itself a refusal', { kind: 'refused', sent: false, stop: null, message: 'x' }],
    ]) {
        const h = harness({ sendError: new WriteSendError(classification), observed: { 1: '10' } });
        const r = await h.run({ plans: [plan('1')] });
        assert.equal(r.items[0].outcome, label.includes('refusal') ? O.FAILED : O.INDETERMINATE, label);
        assert.equal(r.items[0].notSent, undefined, label);
        assert.equal(r.platformWrites, 1, label);
    }
});

test('an attribution that throws after the send leaves every target INDETERMINATE — the run does not reject', async () => {
    class Hostile extends Map { has() { throw new Error('the structure is booby-trapped'); } }
    const good = parseWriteResponse({}, { expectedIds: ['1', '2'] });
    const r = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: () => platformAnswer(), parse: () => ({ ...good, failuresById: new Hostile() }) });
    assert.deepEqual(outcomes(r), { 1: O.INDETERMINATE, 2: O.INDETERMINATE });
    assert.match(r.items[0].detail, /could not be attributed \(the structure is booby-trapped\)/);
    assert.equal(r.platformWrites, 1);
    // A platformIdOf that throws for the SECOND target cannot leave the first one attributed on its own.
    let calls = 0;
    const late = await runWritePlan({
        execute: true, plans: [plan('1'), plan('2')], send: () => platformAnswer(),
        platformIdOf: (id) => { calls += 1; if (calls > 5) throw new Error('mapping failed'); return id; },
    });
    assert.deepEqual(outcomes(late), { 1: O.INDETERMINATE, 2: O.INDETERMINATE });
});

test('no row of an executed run is ever left as PREVIEW, whatever send, parse, verify and the checks do', async () => {
    const wall = new DyError('RISK_CONTROL', 'rate-limit — HTTP 429', { exitCode: EXIT.RISK });
    const sendErr = (kind, sent = kind !== 'not-sent', stop = null) => ({ sendError: new WriteSendError({ kind, sent, stop, message: 'x' }) });
    const shapes = [
        ['a clean run', {}],
        ['not sent', sendErr('not-sent')], ['unknown', sendErr('unknown')], ['refused', sendErr('refused')], ['stopped', sendErr('stopped', true, 'wall')],
        ['a plain error', { sendError: new Error('x') }],
        ['send returns nothing', { send: async () => undefined }],
        ['parse throws', { parse: () => { throw new Error('x'); } }],
        ['parse returns nothing', { parse: () => null }],
        ['verify throws', { verifyError: new Error('x') }],
        ['verify meets a wall', { verifyError: wall }],
        ['verify returns nothing', { verify: async () => undefined }],
        ['verify returns a plain object', { verify: async () => ({ 1: '20' }) }],
        ['the second conflict re-read meets a wall', { plansFor: () => [plan('1', { approvedCurrent: '10', conflictCheck: async () => '10' }), plan('2', { approvedCurrent: '10', conflictCheck: async () => { throw wall; } }), plan('3')] }],
        ['a pre-send check that throws', { preSendCheck: async () => { throw new Error('x'); } }],
        ['a pre-send check that meets a wall', { preSendCheck: async () => { throw wall; } }],
        ['a pre-send check that returns nonsense', { preSendCheck: async () => 'no' }],
        ['a pre-send check that refuses a target', { preSendCheck: async () => ({ perTarget: new Map([['1', 'x']]) }) }],
        ['a description that throws', { describeRequest: () => { throw new Error('x'); } }],
    ];
    for (const [label, over] of shapes) {
        const { plansFor, ...rest } = over;
        const h = harness({ observed: { 1: '20', 2: '10', 3: '20' }, ...rest });
        const r = await h.run({ plans: plansFor ? plansFor() : [plan('1'), plan('2'), plan('3', { located: false }), plan('4', { noChange: true }), plan('5', { blocked: ['locked'] })] });
        assert.deepEqual(r.items.filter((it) => it.outcome === O.PREVIEW).map((it) => it.targetId), [], label);
        assert.ok(h.sends.calls() <= 1, label);
    }
});

// ---- attribution of a batch answer ----------------------------------------------------------------------------------

test('a clean answer is ACCEPTED_UNVERIFIED until a read-back shows the value: then VERIFIED_SUCCESS', async () => {
    const h = harness({ observed: { 1: '20', 2: '10' } });
    const r = await h.run({ plans: [plan('1'), plan('2')] });
    assert.deepEqual(outcomes(r), { 1: O.VERIFIED_SUCCESS, 2: O.ACCEPTED_UNVERIFIED });
    assert.match(r.items[1].detail, /reported no error for this target, but a later read still shows the previous value/);
    assert.equal(r.summary.overall, 'UNCERTAIN');
    assert.equal(writeExit(r).exitCode, EXIT.FAILURE);
    assert.match(writeExit(r).warning, /OUTCOME_UNKNOWN/);
});

test('an error the answer pins to one target fails that target only; an error it cannot pin makes every target INDETERMINATE', async () => {
    const pinned = harness({ answer: { data: { list: [{ id: '2' }], errorCount: 1, errorDetails: [{ msg: 'no stock left', id: '1' }] } }, observed: { 1: '10', 2: '20' } });
    const r1 = await pinned.run({ plans: [plan('1'), plan('2')] });
    assert.deepEqual(outcomes(r1), { 1: O.FAILED, 2: O.VERIFIED_SUCCESS });
    assert.match(r1.items[0].detail, /^no stock left\. A later read confirms the value did not change/);
    assert.equal(pinned.verifies.last[0].map((p) => p.id).join(), '1,2', 'a target the platform refused by name is read back too, so that the refusal can be contradicted');

    const loose = harness({ answer: { data: { errorCount: 1, errorDetails: [{ msg: 'system busy' }] } }, observed: { 1: '10', 2: '10' } });
    const r2 = await loose.run({ plans: [plan('1'), plan('2')] });
    assert.deepEqual(outcomes(r2), { 1: O.INDETERMINATE, 2: O.INDETERMINATE });
    assert.match(r2.items[0].detail, /did not attribute to any target/);
    assert.match(r2.notes[0], /system busy/);
});

test('an answer that cannot account for itself is untrustworthy as a whole: duplicates, strangers, counters that disagree, targets that vanish', async () => {
    const p = (data, over = {}) => parseWriteResponse(data, { expectedIds: ['1', '2'], ...over });
    assert.match(p({ list: [{ id: '1' }, { id: '1' }, { id: '2' }] }).anomalies[0], /names id 1 more than once/);
    assert.match(p({ list: [{ id: '1' }, { id: '2' }, { id: '9' }] }).anomalies[0], /names id 9, which was not a target/);
    assert.match(p({ errorCount: 2, errorDetails: [{ msg: 'x', id: '1' }] }).anomalies[0], /errorCount is 2 but errorDetails carries 1/);
    assert.match(p({ errorCount: 'many' }).anomalies[0], /errorCount is present but is not a number/);
    assert.match(p({ list: [{ id: '1' }] }).anomalies[0], /id 2 was a target of this write but appears nowhere/);
    assert.deepEqual(p({ list: [] }).anomalies, [], 'an empty list on an unknown contract says nothing');
    assert.match(p({ list: [] }, { contract: { successList: 'required', counters: 'unknown' } }).anomalies[0], /appears nowhere/);
    assert.match(p({}, { contract: { successList: 'required', counters: 'unknown' }, endpointName: 'stock/update' }).anomalies[0], /stock\/update is documented to return a per-target list/);
    assert.equal(p({ list: [{ id: '1' }, { id: '2' }] }).trustworthy, true);
    assert.equal(attributeOutcome(p({ list: [{ id: '1' }] }), '2').outcome, O.INDETERMINATE);
    assert.equal(attributeOutcome(p({ list: [{ id: '1' }, { id: '2' }] }), '2').outcome, O.ACCEPTED_UNVERIFIED);
    // A target the answer DOES acknowledge is still not accepted when the answer contradicts itself somewhere else.
    for (const [label, data] of [
        ['a duplicate row', { list: [{ id: '1' }, { id: '1' }, { id: '2' }] }],
        ['a stranger in the list', { list: [{ id: '1' }, { id: '2' }, { id: '9' }] }],
    ]) {
        const a = attributeOutcome(p(data), '1');
        assert.equal(a.outcome, O.INDETERMINATE, label);
        assert.match(a.detail, /structurally inconsistent/, label);
    }
    // The default parser reports a target a list never mentions as an anomaly first; attribution is the second line of defence for a
    // custom parse whose structure says "the list enumerates" without saying which target is missing.
    const custom = { failuresById: new Map(), acknowledgedIds: new Set(['1']), anomalies: [], hasUnattributedError: false, hasExplicitFailure: false, listEnumerates: true };
    assert.equal(attributeOutcome(custom, '2').outcome, O.INDETERMINATE);
    assert.match(attributeOutcome(custom, '2').detail, /the answer listed other targets but never mentioned this one/);
    assert.equal(attributeOutcome(custom, '1').outcome, O.ACCEPTED_UNVERIFIED);
    const viaRun = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: () => platformAnswer(), parse: () => custom });
    assert.deepEqual(outcomes(viaRun), { 1: O.ACCEPTED_UNVERIFIED, 2: O.INDETERMINATE });
    // More errors counted than were attributed: the answer says something failed without saying which target.
    const more = attributeOutcome(p({ list: [{ id: '1' }, { id: '2' }], errorCount: 3, errorDetails: [{ msg: 'x', id: '2' }] }), '1');
    assert.equal(more.outcome, O.INDETERMINATE);
    assert.match(more.detail, /did not attribute to any target/);
});

test('the id-less rows: an acknowledgement row is the sole target\'s, an id-less ERROR is never attributed to anyone', () => {
    const one = { expectedIds: ['7'] };
    assert.equal(parseWriteResponse({ list: [{}] }, one).acknowledgedIds.has('7'), true);
    assert.deepEqual(parseWriteResponse({ list: [{}] }, one).anomalies, []);
    assert.match(parseWriteResponse({ list: [{}, {}] }, one).anomalies[0], /a row with no id/);
    assert.match(parseWriteResponse({ list: [{}] }, { expectedIds: ['7', '8'] }).anomalies[0], /a row with no id/);
    const err = parseWriteResponse({ errorCount: 1, errorDetails: [{ msg: 'busy' }] }, one);
    assert.equal(err.hasUnattributedError, true);
    assert.equal(err.failuresById.size, 0);
    assert.equal(attributeOutcome(err, '7').outcome, O.INDETERMINATE);
    const notice = parseWriteResponse({ errorCount: 1, errorDetails: [{ msg: 'plan is already off' }] }, { ...one, knownNotices: ['plan is already off'] });
    assert.equal(notice.hasUnattributedError, false);
    assert.deepEqual(notice.notices, ['plan is already off']);
});

test('ids: a number the platform rounded cannot attribute anything (the run reports INDETERMINATE), platformIdOf maps a plan id to the platform\'s', async () => {
    assert.equal(platformId('123'), '123');
    assert.equal(platformId(123), '123');
    assert.equal(platformId(null), null);
    assert.throws(() => platformId(2 ** 60, 'campaignId'), (e) => e.code === 'ID_PRECISION_LOST');
    const h = harness({ answer: { data: { errorDetails: [{ msg: 'x', id: 2 ** 60 }] } }, observed: { 1: '20' } });
    const r = await h.run({ plans: [plan('1')] });
    assert.equal(r.items[0].outcome, O.INDETERMINATE);
    assert.match(r.items[0].detail, /could not be read.*too large to be read exactly/);
    assert.equal(h.verifies.calls(), 0, 'an unreadable answer is not read back on its strength');
    const mapped = harness({ answer: { data: { list: [{ id: '55' }] } }, observed: { '1:5': '20' }, platformIdOf: (id) => id.split(':')[1] === '5' ? '55' : id });
    const r2 = await mapped.run({ plans: [plan('1:5')] });
    assert.equal(r2.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.deepEqual(r2.anomalies, []);
});

test('a command whose endpoint answers in another shape passes its own parse; whatever it returns is attributed by the same rules', async () => {
    const parse = (data, { expectedIds }) => parseWriteResponse({ list: data.done.map((id) => ({ id })), errorDetails: data.failed.map(([id, msg]) => ({ id, msg })), errorCount: data.failed.length }, { expectedIds });
    const h = harness({ parse, answer: { data: { done: ['2'], failed: [['1', 'not editable']] } }, observed: { 1: '10', 2: '20' } });
    const r = await h.run({ plans: [plan('1'), plan('2')] });
    assert.deepEqual(outcomes(r), { 1: O.FAILED, 2: O.VERIFIED_SUCCESS });
    assert.equal(r.items[0].detail, 'not editable. A later read confirms the value did not change.');
});

// ---- the read-back --------------------------------------------------------------------------------------------------

test('read-back: a target the re-read did not return keeps its outcome and says so; no verify function leaves ACCEPTED_UNVERIFIED', async () => {
    const h = harness({ observed: { 1: '20' } });
    const r = await h.run({ plans: [plan('1'), plan('2')] });
    assert.equal(r.items[1].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(r.items[1].detail, /re-read did not return this target/);
    const none = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer() });
    assert.equal(none.items[0].outcome, O.ACCEPTED_UNVERIFIED);
});

test('read-back: watched fields that moved make CHANGED_WITH_SIDE_EFFECT, expected changes are only reported, a missing value is never a match', async () => {
    const rows = { 1: { stock: 20, sold: 5, alarm: 1 }, 2: { stock: 20, sold: 4, alarm: 0 }, 3: { stock: null, sold: 4, alarm: 0 } };
    const watched = { sold: 4, alarm: 0 };
    const h = harness({ observed: rows, readValue: (row) => row.stock, watchFields: ['sold'], expectFields: ['alarm'] });
    const r = await h.run({ plans: [plan('1', { watched }), plan('2', { watched }), plan('3', { watched, desired: 0, matches: (v) => Number(v) === 0 })] });
    assert.equal(r.items[0].outcome, O.CHANGED_WITH_SIDE_EFFECT);
    assert.match(r.items[0].detail, /ALSO changed 1 field\(s\).*sold: 4 -> 5.*Expected change: alarm: 0 -> 1/s);
    assert.equal(r.items[1].outcome, O.VERIFIED_SUCCESS);
    assert.match(r.items[1].detail, /Checked unchanged: sold/);
    assert.equal(r.items[2].outcome, O.ACCEPTED_UNVERIFIED, 'null is not 0: Number(null) === 0 must not read as the requested value');
    assert.match(r.items[2].detail, /reported no value for the field this write changed/);
});

test('a moved watched field never turns "no usable answer" or "an error nobody owns" into "the requested change applied": the row stays an observation and keeps the platform\'s words', async () => {
    const rows = { 1: { stock: 20, sold: 9 }, 2: { stock: 20, sold: 9 } };
    const watched = { sold: 4 };
    const args = { observed: rows, readValue: (row) => row.stock, watchFields: ['sold'] };
    // (a) the platform answered "something failed" and said for nobody: every target is unknown, whatever the read shows next to it
    const unowned = await harness({ ...args, answer: { data: { errorCount: 1, errorDetails: [{ msg: 'system busy' }] } } }).run({ plans: [plan('1', { watched }), plan('2', { watched })] });
    // (b) the answer was lost
    const lost = await harness({ ...args, sendError: new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: 'the connection was reset' }) }).run({ plans: [plan('1', { watched }), plan('2', { watched })] });
    for (const [label, r, words] of [['an error nobody owns', unowned, /did not attribute to any target/], ['a lost answer', lost, /no usable answer|reset/]]) {
        for (const it of r.items) {
            assert.equal(it.outcome, O.OBSERVED_DESIRED_STATE, `${label}: an observation, not a success and not a verdict about a side effect`);
            assert.match(it.detail, words, `${label}: the platform's words are still there`);
            assert.match(it.detail, /sold: 4 -> 9/, `${label}: the field that moved is named`);
            assert.doesNotMatch(it.detail, /the requested change applied/, label);
        }
        assert.equal(writeExit(r).exitCode, EXIT.FAILURE, label);
    }
    // the control: the answer was clean and acknowledged the target — then a moved field IS a side effect of a change that applied
    const clean = await harness({ ...args, answer: { data: { list: [{ id: '1' }, { id: '2' }] } } }).run({ plans: [plan('1', { watched }), plan('2', { watched })] });
    assert.deepEqual(outcomes(clean), { 1: O.CHANGED_WITH_SIDE_EFFECT, 2: O.CHANGED_WITH_SIDE_EFFECT });
    // and a refusal the platform named, that the read contradicts, stays a contradiction
    const named = await harness({ ...args, answer: { data: { list: [{ id: '2' }], errorCount: 1, errorDetails: [{ id: '1', msg: 'no stock left' }] } } }).run({ plans: [plan('1', { watched }), plan('2', { watched })] });
    assert.equal(named.items[0].outcome, O.INDETERMINATE);
    assert.match(named.items[0].detail, /REFUSED this write \(no stock left\)/);
});

test('read-back: a delete is confirmed by absence, and only a delete', async () => {
    const h = harness({ observed: { 1: null, 2: null }, readValue: (v) => v });
    const r = await h.run({ plans: [plan('1', { desired: 'deleted' }), plan('2', { desired: '20' })] });
    assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.equal(r.items[1].outcome, O.ACCEPTED_UNVERIFIED);
});

test('read-back: other fields the same request set (alsoRequested) must read right too, or the target is only partly written', async () => {
    const also = [{ field: 'roi', desired: 3, matches: (row) => row.roi === 3, observed: (row) => row.roi }];
    const h = harness({ observed: { 1: { v: '20', roi: 2 }, 2: { v: '20', roi: 3 } }, readValue: (row) => row.v });
    const r = await h.run({ plans: [plan('1', { alsoRequested: also }), plan('2', { alsoRequested: also })] });
    assert.equal(r.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(r.items[0].detail, /1 other field\(s\) this request also set read differently — roi: requested 3, read 2/);
    assert.equal(r.items[1].outcome, O.VERIFIED_SUCCESS);
});

test('read-back: the transport\'s own "nothing was sent" is about the READ-BACK request — the row of a write that was sent never says both "sent" and "nothing was sent" (SV-05)', async () => {
    for (const [label, runOver] of [
        ['the answer was lost, then the read-back could not be handed over', { sendError: new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: 'the connection to the page failed after the request was handed over' }) }],
        ['the write was answered, then the read-back could not be handed over', {}],
    ]) {
        const gone = new DyError('CDP_CLOSED', 'the DevTools connection to the tab was closed before the request was handed over; nothing was sent', {});
        const r = await harness({ verifyError: gone, ...runOver }).run({ plans: [plan('1')] });
        const detail = r.items[0].detail;
        assert.match(detail, /verification read failed: .*the DevTools connection to the tab was closed before the request was handed over; the read-back request itself was not sent — the write WAS sent$/, label);
        assert.doesNotMatch(detail, /nothing was sent/, `${label}: the row of a write that may have left does not say nothing was sent`);
        assert.equal(r.platformWrites, 1, label);
    }
    // a read-back failure that does not end like that is reported as it is — also one that says the words in the middle of its message
    const plain = await harness({ verifyError: new Error('the list is not a list') }).run({ plans: [plan('1')] });
    assert.match(plain.items[0].detail, /verification read failed: the list is not a list$/);
    const middle = await harness({ verifyError: new Error('no tab; nothing was sent, and the page said: try again') }).run({ plans: [plan('1')] });
    assert.match(middle.items[0].detail, /verification read failed: no tab; nothing was sent, and the page said: try again$/);
    // the closing clause is found in any case
    const upper = await harness({ verifyError: new Error('the tab is gone; Nothing was sent') }).run({ plans: [plan('1')] });
    assert.match(upper.items[0].detail, /verification read failed: the tab is gone; the read-back request itself was not sent — the write WAS sent$/);
    // a read-back that was stopped by a wall says the same about its own request
    const walled = await harness({ verifyError: new DyError('RISK_CONTROL', 'rate-limit — HTTP 429; nothing was sent', { exitCode: EXIT.RISK }) }).run({ plans: [plan('1')] });
    assert.match(walled.items[0].detail, /verification read stopped \(.*HTTP 429; the read-back request itself was not sent — the write WAS sent\); the write was still sent/);
});

test('read-back: a failing read keeps the sent outcome and says why; a wall met by the read ends the run', async () => {
    const h = harness({ verifyError: new Error('read failed') });
    const r = await h.run({ plans: [plan('1')] });
    assert.equal(r.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(r.items[0].detail, /verification read failed: read failed/);
    assert.equal(r.stop, null);
    const wall = harness({ verifyError: new DyError('RISK_CONTROL', 'rate-limit — HTTP 429', { exitCode: EXIT.RISK }) });
    const r2 = await wall.run({ plans: [plan('1')] });
    assert.equal(r2.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(r2.items[0].detail, /verification read stopped.*the write was still sent, and nothing was retried or read further/);
    assert.equal(r2.stop.kind, 'wall');
    assert.equal(r2.stop.requestSent, false, 'it is the READ that met the wall');
    assert.equal(writeExit(r2).exitCode, EXIT.RISK);
    assert.equal(r2.platformWrites, 1);
});

test('read-back: a check that cannot run is neither run silently nor claimed — no snapshot, a field the snapshot or the re-read lacks, a bare value where a row is needed', async () => {
    const rowOf = (extra = {}) => ({ stock: 20, ...extra });
    const watching = (observed, over = {}) => harness({ observed, readValue: (row) => (row !== null && typeof row === 'object' ? row.stock : row), watchFields: ['sold'], ...over });
    // sold went from 4 to 99 and nothing was ever looked at: no `watched` snapshot at all
    const a = await watching({ 1: rowOf({ sold: 99 }) }).run({ plans: [plan('1')] });
    assert.equal(a.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(a.items[0].detail, /could not be run: sold \(nothing was read before the write\)/);
    assert.doesNotMatch(a.items[0].detail, /Checked unchanged/);
    assert.equal(writeExit(a).exitCode, EXIT.FAILURE);
    // the snapshot has other fields, not this one
    const b = await watching({ 1: rowOf({ sold: 99 }) }).run({ plans: [plan('1', { watched: { alarm: 0 } })] });
    assert.equal(b.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(b.items[0].detail, /sold \(nothing was read before the write\)/);
    // the re-read row does not carry the field
    const c = await watching({ 1: rowOf() }).run({ plans: [plan('1', { watched: { sold: 4 } })] });
    assert.equal(c.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(c.items[0].detail, /sold \(the re-read does not carry it\)/);
    // the re-read is a bare value
    const d = await watching({ 1: '20' }).run({ plans: [plan('1', { watched: { sold: 4 } })] });
    assert.equal(d.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(d.items[0].detail, /sold \(the re-read does not carry it\)/);
    // one field compared and one not: only the compared one is named as checked, and the target is still not verified
    const e = await watching({ 1: rowOf({ sold: 4 }) }, { watchFields: ['sold', 'alarm'] }).run({ plans: [plan('1', { watched: { sold: 4 } })] });
    assert.equal(e.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(e.items[0].detail, /alarm \(nothing was read before the write\)/);
    assert.match(e.items[0].detail, /Checked unchanged: sold \(these fields only/);
    assert.doesNotMatch(e.items[0].detail, /Checked unchanged: sold, alarm/);
    // everything compared: verified, and only those fields are named
    const f = await watching({ 1: rowOf({ sold: 4, alarm: 0 }) }, { watchFields: ['sold', 'alarm'] }).run({ plans: [plan('1', { watched: { sold: 4, alarm: 0 } })] });
    assert.equal(f.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.match(f.items[0].detail, /Checked unchanged: sold, alarm \(these fields only/);
    // a field that DID move is still reported as such, next to a check that could not run
    const g = await watching({ 1: rowOf({ sold: 5 }) }, { watchFields: ['sold', 'alarm'] }).run({ plans: [plan('1', { watched: { sold: 4 } })] });
    assert.equal(g.items[0].outcome, O.CHANGED_WITH_SIDE_EFFECT);
    assert.match(g.items[0].detail, /sold: 4 -> 5/);
    // alsoRequested needs a row to read from: a bare value cannot confirm the other field
    const also = [{ field: 'roi', desired: 3, matches: (row) => row.roi === 3, observed: (row) => row.roi }];
    const h = await harness({ observed: { 1: '20' } }).run({ plans: [plan('1', { alsoRequested: also })] });
    assert.equal(h.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(h.items[0].detail, /could not be run: the other field\(s\) this request also set \(roi\)/);
    // an EXPECTED change is reported only where there is a before and an after to compare
    const expecting = (watched, row) => harness({ observed: { 1: row }, readValue: (r) => r.stock, expectFields: ['alarm'] }).run({ plans: [plan('1', { watched })] });
    const known = await expecting({ alarm: 0 }, rowOf({ alarm: 1 }));
    assert.equal(known.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.match(known.items[0].detail, /Expected change also observed: alarm: 0 -> 1/);
    const noBaseline = await expecting({ sold: 4 }, rowOf({ alarm: 1 }));
    assert.equal(noBaseline.items[0].outcome, O.VERIFIED_SUCCESS, 'an expected field is only reported, never checked');
    assert.doesNotMatch(noBaseline.items[0].detail, /Expected change/);
    const noAfter = await expecting({ alarm: 0 }, rowOf());
    assert.doesNotMatch(noAfter.items[0].detail, /Expected change/);
    // no watchFields, no alsoRequested: nothing to say about unrun checks
    const i = await harness({ observed: { 1: '20' } }).run({ plans: [plan('1')] });
    assert.equal(i.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.doesNotMatch(i.items[0].detail, /Checked unchanged|could not be run/);
});

// ---- a predicate that answers later than now is out of contract ------------------------------------------------------

test('matches() must answer exactly true or false, now: anything else — a Promise, nothing, 1, "yes" — leaves the row "cannot be checked" (never VERIFIED), even when the read-back shows the OLD value', async () => {
    const answers = [
        ['an async function (a Promise)', async () => true],
        ['an async function that says false', async () => false],
        ['a thenable', () => ({ then() {} })],
        ['nothing (forgot to return)', () => undefined],
        ['null', () => null],
        ['1', () => 1],
        ['"yes"', () => 'yes'],
    ];
    for (const [label, matches] of answers) {
        for (const observed of ['10', '20']) {
            const h = harness({ observed: { 1: observed } });
            const r = await h.run({ plans: [plan('1', { matches })] });
            assert.equal(r.items[0].outcome, O.ACCEPTED_UNVERIFIED, `${label}, read-back ${observed}`);
            assert.match(r.items[0].detail, /the read-back could not be checked: matches\(\) returned (a Promise|nothing|null|number 1|string yes), not true or false/, label);
            assert.equal(writeExit(r).exitCode, EXIT.FAILURE, label);
            assert.equal(r.restore.length, 1, `${label}: the way back is kept`);
        }
    }
    // exactly true and false behave as before
    const yes = await harness({ observed: { 1: '20' } }).run({ plans: [plan('1', { matches: (v) => v === '20' })] });
    assert.equal(yes.items[0].outcome, O.VERIFIED_SUCCESS);
    const no = await harness({ observed: { 1: '10' } }).run({ plans: [plan('1', { matches: (v) => v === '20' })] });
    assert.equal(no.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(no.items[0].detail, /a later read still shows the previous value/);
    // a row that was INDETERMINATE stays that, and says the check could not be made
    const lost = await runWritePlan({
        execute: true, plans: [plan('1', { matches: async () => true })],
        send: async () => { throw new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: 'lost' }); },
        verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
    });
    assert.equal(lost.items[0].outcome, O.INDETERMINATE);
    assert.match(lost.items[0].detail, /the read-back could not be checked: matches\(\) returned a Promise/);
    // a refusal the platform named: it stays FAILED, and the read-back could not be held against it
    const refused = await runWritePlan({
        execute: true, plans: [plan('1', { matches: async () => true })],
        send: () => platformAnswer({ errorCount: 1, errorDetails: [{ id: '1', msg: 'no stock left' }] }),
        verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
    });
    assert.equal(refused.items[0].outcome, O.FAILED);
    assert.match(refused.items[0].detail, /^no stock left\. A later read could not be checked against the refusal: matches\(\) returned a Promise/);
    // a Promise that rejects later is not left to crash the process
    const unhandled = [];
    const onRejection = (e) => unhandled.push(e);
    process.on('unhandledRejection', onRejection);
    await harness({ observed: { 1: '20' } }).run({ plans: [plan('1', { matches: async () => { throw new Error('async matcher failed'); } })] });
    await sleep(20);
    process.off('unhandledRejection', onRejection);
    assert.deepEqual(unhandled, []);
});

test('alsoRequested matches() must answer exactly true or false, now: a Promise cannot confirm the other field, so the target is not called verified', async () => {
    const also = (matches) => [{ field: 'roi', desired: 3, matches, observed: (row) => row.roi }];
    const rows = { 1: { v: '20', roi: 9 } };
    for (const [label, matches] of [['async false', async () => false], ['async true', async () => true], ['nothing', () => undefined], ['"no"', () => 'no']]) {
        const r = await harness({ observed: rows, readValue: (row) => row.v }).run({ plans: [plan('1', { alsoRequested: also(matches) })] });
        assert.equal(r.items[0].outcome, O.ACCEPTED_UNVERIFIED, label);
        assert.match(r.items[0].detail, /these checks could not be run: roi: matches\(\) returned/, label);
        assert.doesNotMatch(r.items[0].detail, /other field\(s\) this request also set read differently/, label);
    }
    const good = await harness({ observed: { 1: { v: '20', roi: 3 } }, readValue: (row) => row.v }).run({ plans: [plan('1', { alsoRequested: also((row) => row.roi === 3) })] });
    assert.equal(good.items[0].outcome, O.VERIFIED_SUCCESS);
    const bad = await harness({ observed: rows, readValue: (row) => row.v }).run({ plans: [plan('1', { alsoRequested: also((row) => row.roi === 3) })] });
    assert.match(bad.items[0].detail, /1 other field\(s\) this request also set read differently — roi: requested 3, read 9/);
});

test('readValue, platformIdOf and describeRequest must answer now too: a Promise from readValue cannot be compared, one from platformIdOf is refused at entry, one from describeRequest is dropped with a note', async () => {
    // readValue: never compared as "[object Promise]"
    const rv = await harness({ observed: { 1: '20' }, readValue: async (row) => row }).run({ plans: [plan('1')] });
    assert.equal(rv.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(rv.items[0].detail, /the read-back could not be checked: readValue\(\) returned a Promise/);
    assert.equal(rv.items[0].observedValue, null);
    assert.doesNotMatch(rv.items[0].detail, /object Promise/);
    // ... and nothing is asked about a value that is only a Promise (not even a matcher for "no value")
    const asked = counter();
    await harness({ observed: { 1: '20' }, readValue: async (row) => row }).run({ plans: [plan('1', { desired: 'deleted', matches: (v) => { asked(v); return true; } })] });
    assert.equal(asked.calls(), 0);
    // platformIdOf: refused before anything is sent
    for (const platformIdOf of [async (id) => id, () => ({ then() {} }), () => undefined, () => ({ id: '1' }), () => null]) {
        const h = harness();
        await assert.rejects(h.run({ plans: [plan('1')], platformIdOf }), (err) => err.exitCode === EXIT.USAGE && /platformIdOf must return the platform's id itself/.test(err.message));
        assert.equal(h.sends.calls(), 0);
    }
    // ... a number is an id too
    const num = harness({ answer: { data: { list: [{ id: 55 }] } }, observed: { 1: '20' } });
    const rn = await num.run({ plans: [plan('1')], platformIdOf: () => 55 });
    assert.equal(rn.items[0].outcome, O.VERIFIED_SUCCESS);
    // describeRequest: dropped, with a note; the run goes on
    const dr = await harness({ observed: { 1: '20' } }).run({ plans: [plan('1')], describeRequest: async () => ({ method: 'POST', path: '/x' }) });
    assert.equal(dr.request, undefined);
    assert.match(dr.notes.join(), /describeRequest could not describe the request \(describeRequest must be synchronous: it returned a Promise\)/);
    assert.equal(dr.items[0].outcome, O.VERIFIED_SUCCESS);
});

test('a pre-send verdict that hands over a Promise where text is needed is unusable: nothing is sent', async () => {
    for (const [label, verdict] of [
        ['a Promise as the reason', { reason: Promise.resolve('too few objects') }],
        ['a Promise as a target\'s detail', { perTarget: new Map([['1', Promise.resolve('its premium moved')]]) }],
        ['a thenable as the reason', { reason: { then() {} } }],
    ]) {
        const h = harness();
        const r = await h.run({ plans: [plan('1')], preSendCheck: async () => verdict });
        assert.equal(r.items[0].outcome, O.STATE_CONFLICT, label);
        assert.match(r.items[0].detail, /the pre-send check returned an unusable verdict/, label);
        assert.equal(h.sends.calls(), 0, label);
    }
});

// ---- a Promise that is turned away must not end the process later ------------------------------------------------------------

/** What `unhandledRejection` reports while `fn` runs and for a moment after it (the event comes once the microtasks have drained). */
async function unhandledWhile(fn) {
    const seen = [];
    const onRejection = (e) => seen.push(e);
    process.on('unhandledRejection', onRejection);
    try {
        await fn().catch(() => {}); // a refusal at entry is fine here: the point is what is left behind
        await new Promise((resolve) => setImmediate(resolve));
        await sleep(20);
    } finally {
        process.off('unhandledRejection', onRejection);
    }
    return seen;
}

test('a Promise the flow turns away is given a catch: a hook that answers later than now and then fails cannot end the process with an unhandled rejection — least of all after the write', async () => {
    const later = () => Promise.reject(new Error('failed later'));
    const row = { 1: { v: '20', roi: 9 } };
    const cases = [
        ['matches()', () => harness({ observed: { 1: '20' } }).run({ plans: [plan('1', { matches: later })] })],
        ['alsoRequested matches()', () => harness({ observed: row, readValue: (r) => r.v }).run({ plans: [plan('1', { alsoRequested: [{ field: 'roi', desired: 3, matches: later, observed: (r) => r.roi }] })] })],
        ['alsoRequested observed()', () => harness({ observed: row, readValue: (r) => r.v }).run({ plans: [plan('1', { alsoRequested: [{ field: 'roi', desired: 3, matches: () => false, observed: later }] })] })],
        ['readValue()', () => harness({ observed: { 1: '20' }, readValue: later }).run({ plans: [plan('1')] })],
        ['platformIdOf()', () => harness().run({ plans: [plan('1')], platformIdOf: later })],
        ['describeRequest()', () => harness().run({ plans: [plan('1')], describeRequest: later })],
        ['a pre-send verdict: its reason', () => harness().run({ plans: [plan('1')], preSendCheck: async () => ({ reason: later() }) })],
        ['a pre-send verdict: its perTarget', () => harness().run({ plans: [plan('1')], preSendCheck: async () => ({ perTarget: later() }) })],
        ['a pre-send verdict: a target\'s detail', () => harness().run({ plans: [plan('1')], preSendCheck: async () => ({ perTarget: new Map([['1', later()]]) }) })],
        ['conflictCheck(): a value that is a Promise', () => harness().run({ plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => ({ value: later() }) })] })],
        ['parse() — after the write', () => harness({ observed: { 1: '20' } }).run({ plans: [plan('1')], parse: later })],
        ['attempts()', () => harness().run({ plans: [plan('1')], attempts: later })],
        ['a row that verify() hands over as a Promise', () => harness({ readValue: (r) => r.stock, verify: async (asked) => new Map(asked.map((p) => [p.id, later()])) }).run({ plans: [plan('1')] })],
    ];
    for (const [label, run] of cases) {
        assert.deepEqual(await unhandledWhile(run), [], label);
    }
});

test('alsoRequested observed() and a custom parse() must answer now too: a Promise is named as one, not printed as "[object Promise]", and a parse that answers later leaves the target unknown', async () => {
    const unmet = await harness({ observed: { 1: { v: '20', roi: 9 } }, readValue: (r) => r.v }).run({
        plans: [plan('1', { alsoRequested: [{ field: 'roi', desired: 3, matches: () => false, observed: async (r) => r.roi }] })],
    });
    assert.match(unmet.items[0].detail, /roi: requested 3, read a Promise \(observed\(\) must answer now\)/);
    assert.doesNotMatch(unmet.items[0].detail, /object Promise/);
    // verify() that forgets to resolve what it puts in its Map: the row is a Promise, not the object, and the target is not called verified
    for (const readValue of [undefined, (row) => row.stock]) {
        const rows = await runWritePlan({
            execute: true, plans: [plan('1')], send: () => platformAnswer(), ...(readValue ? { readValue } : {}),
            verify: async (asked) => new Map(asked.map((p) => [p.id, Promise.resolve({ stock: '20' })])),
        });
        assert.equal(rows.items[0].outcome, O.ACCEPTED_UNVERIFIED);
        assert.match(rows.items[0].detail, /the read-back could not be checked: verify\(\) returned a Promise for this target where the row was expected/);
        assert.doesNotMatch(rows.items[0].detail, /object Promise/);
    }
    for (const parse of [async () => parseWriteResponse({}), () => ({ then() {} })]) {
        const h = harness({ observed: { 1: '20' } });
        const r = await h.run({ plans: [plan('1')], parse });
        assert.equal(r.items[0].outcome, O.INDETERMINATE);
        assert.match(r.items[0].detail, /the answer parser returned a Promise \(a parse must answer now, not later\)/);
        assert.equal(h.verifies.calls(), 0, 'no read-back follows an answer nobody could read');
        assert.equal(r.platformWrites, 1);
    }
});

// ---- values that cannot be compared, values that cannot be printed ------------------------------------------------------

test('current, approvedCurrent and the watched values must be plain values (text, a number, true / false, nothing): an object would compare as "[object Object]" and turn the compare-and-set into a no-op', async () => {
    const cyc = {}; cyc.self = cyc;
    const bad = [
        ['an object', { a: 1 }], ['a cyclic object', cyc], ['an array', [1]], ['a BigInt', 10n], ['a function', () => 1], ['a symbol', Symbol('x')], ['a Date', new Date(0)],
    ];
    for (const [label, value] of bad) {
        for (const field of ['current', 'approvedCurrent']) {
            const h = harness();
            await assert.rejects(h.run({ plans: [plan('1', { [field]: value })] }), (err) => err.exitCode === EXIT.USAGE && new RegExp(`target 1: ${field} must be a plain value`).test(err.message), `${field} as ${label}`);
            await assert.rejects(h.run({ execute: false, plans: [plan('1', { [field]: value })] }), /must be a plain value/, `a preview refuses it too: ${field} as ${label}`);
            assert.equal(h.sends.calls(), 0);
        }
        await assert.rejects(harness().run({ plans: [plan('1', { watched: { sold: value } })] }), /target 1: watched\.sold must be a plain value/, `watched as ${label}`);
    }
    // the exact case of the re-review: two different objects were "the same value"
    const h = harness();
    await assert.rejects(h.run({ plans: [plan('1', { current: { a: 1 }, approvedCurrent: { a: 2 }, desired: 'x' })] }), /must be a plain value/);
    assert.equal(h.sends.calls(), 0);
    // plain values are what they were: text, numbers, booleans, null and nothing
    for (const value of ['10', 10, true, false, null, undefined, '(unknown)']) {
        const ok1 = harness({ observed: { 1: '20' } });
        await ok1.run({ plans: [plan('1', { current: value })] });
        assert.equal(ok1.sends.calls(), 1, String(value));
    }
    await harness().run({ plans: [plan('1', { watched: { sold: 4, name: 'x', flag: false, none: null, unset: undefined } })] });
});

test('conflictCheck must return a plain value: an object, a BigInt or a Promise is a STATE_CONFLICT (nothing is sent), never compared as text', async () => {
    const cyc = {}; cyc.self = cyc;
    for (const [label, answer] of [
        ['an object', () => ({ a: 999 })], ['an object under value', () => ({ value: { a: 1 } })], ['a BigInt', () => 10n], ['a BigInt under value', () => ({ value: 10n })],
        ['a cyclic object', () => cyc], ['an array', () => [10]], ['a Promise under value', () => ({ value: Promise.resolve('10') })],
    ]) {
        const h = harness();
        const r = await h.run({ plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => answer() })] });
        assert.equal(r.items[0].outcome, O.STATE_CONFLICT, label);
        assert.match(r.items[0].detail, /the re-read returned something that is not a plain value, so it cannot be compared with the approved one; nothing was sent/, label);
        assert.equal(h.sends.calls(), 0, label);
        assert.equal(JSON.stringify(r).includes('[object'), false, label);
    }
    // a plain value that matches goes; one that differs is the drift it always was
    const good = harness({ observed: { 1: '20' } });
    assert.equal((await good.run({ plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => 10 })] })).items[0].outcome, O.VERIFIED_SUCCESS);
    const drift = await harness().run({ plans: [plan('1', { approvedCurrent: '10', conflictCheck: async () => ({ value: 11, conflictDetail: '' }) })] });
    assert.match(drift.items[0].detail, /state changed after approval \(approved 10, now 11\)/);
});

test('everything a run returns can be printed as JSON: a BigInt becomes its digits, a cycle "[circular]", functions and symbols are dropped — in the values of the items and in the way back', async () => {
    const cyc = { name: 'x' }; cyc.self = cyc;
    const desired = { amount: 12345678901234567890n, keep: 'a', fn: () => 1, sym: Symbol('s'), when: new Date(0), nested: { deep: [1n, undefined, () => 2] }, self: cyc };
    const matches = () => true;
    const r = await runWritePlan({
        execute: true, plans: [plan('1', { desired, matches })],
        send: () => platformAnswer(),
        verify: async () => new Map([['1', cyc]]), readValue: (row) => row,
    });
    const out = finishWrite({ site: { id: 'fxg' }, command: 'x', execute: true, run: r, ctx: {} });
    const text = JSON.stringify(out.result);              // this is what cli.mjs does after the write: it must not throw
    const back = JSON.parse(text);
    assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.equal(back.items[0].desiredValue.amount, '12345678901234567890');
    assert.equal(back.items[0].desiredValue.keep, 'a');
    assert.equal(back.items[0].desiredValue.fn, undefined);
    assert.equal(back.items[0].desiredValue.sym, undefined);
    assert.equal(back.items[0].desiredValue.when, '1970-01-01T00:00:00.000Z');
    assert.deepEqual(back.items[0].desiredValue.nested, { deep: ['1', null, null] });
    assert.equal(back.items[0].desiredValue.self.self, '[circular]');
    assert.equal(back.items[0].observedValue.self, '[circular]');
    assert.equal(back.restore[0].from.amount, '12345678901234567890', 'the way back is printable too');
    assert.equal(back.items[0].restore.from.amount, '12345678901234567890');
    // a value that is a number but not a finite one prints as its text (JSON would turn it into null): what a read-back shows can be one (a plan cannot hold one)
    const nan = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), verify: async () => new Map([['1', Number.NaN]]), readValue: (v) => v });
    assert.equal(JSON.parse(JSON.stringify(nan.items[0])).observedValue, 'NaN');
    // a BigInt read back
    const big = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), verify: async () => new Map([['1', 20n]]), readValue: (v) => v });
    const b = JSON.parse(JSON.stringify(finishWrite({ site: { id: 'fxg' }, command: 'x', execute: true, run: big, ctx: {} }).result));
    assert.equal(b.items[0].observedValue, '20');
    assert.equal(b.items[0].outcome, O.VERIFIED_SUCCESS, 'a BigInt 20 reads as the text 20: the default comparison is on text');
    // a value that is not JSON-able at the top level is null, not an exception; non-finite numbers are their text
    const odd = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), verify: async () => new Map([['1', () => 1]]), readValue: (v) => v });
    assert.equal(odd.items[0].observedValue, null);
    const inf = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), verify: async () => new Map([['1', Number.POSITIVE_INFINITY]]), readValue: (v) => v });
    assert.equal(inf.items[0].observedValue, 'Infinity');
    // an unreadable getter is a marker, not an exception
    const hostile = {};
    Object.defineProperty(hostile, 'x', { enumerable: true, get() { throw new Error('boom'); } });
    const h = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), verify: async () => new Map([['1', hostile]]), readValue: (v) => v });
    assert.equal(h.items[0].observedValue, '[unreadable]');
    // very deep values are cut
    let deep = 'x';
    for (let i = 0; i < 100; i += 1) deep = { d: deep };
    const dr = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), verify: async () => new Map([['1', deep]]), readValue: (v) => v });
    assert.match(JSON.stringify(dr.items[0].observedValue), /\[too deep\]/);
});

test('the described request hides identifiers — the values of identity-like keys, long digit runs inside text, keys that are ids — and leaves amounts alone: stock, budget and price numbers stay visible', async () => {
    const T = '1876499997080579';
    const described = async (body, query = {}) => (await runWritePlan({
        execute: false, plans: [plan(T)], send: () => platformAnswer(),
        describeRequest: () => ({ method: 'POST', path: '/x', query, body }),
    })).request;
    // amounts are not identifiers, however many digits they have
    const amounts = await described({ items: [{ id: T, stock: 1000000, budget: 50000000, price: 1999.5, tiny: 99999, huge: 123456789012, negative: -5000000 }] });
    assert.deepEqual(amounts.body.items[0], { id: T, stock: 1000000, budget: 50000000, price: 1999.5, tiny: 99999, huge: 123456789012, negative: -5000000 });
    // identity-like keys: any case, camel or snake, string or number, at any depth; a list of ids under one
    const identities = await described({
        aavid: 7000000000000000001, advertiserId: '7000000000000000001', advertiser_id: 7000000000000000001, ADVERTISER_ID: 1, shopId: 9100000000000003, shop_id: '9100000000000003',
        userId: 9200000000000001, user_id: 9200000000000001, UID: 5, Uid: 6, uid: 7, accountId: 3, AccountID: 4, owner: 9100000000000002, sellerId: 8, openId: 'abc',
        aavids: [7000000000000000001, 7000000000000000002], advIds: [1234567], Uids: [7654321],
        nested: { deeper: { userIds: [9200000000000001, 9200000000000002], keep: 5000000 } },
    }, { aavid: '7000000000000000001', shopId: 9100000000000003 });
    for (const key of ['aavid', 'advertiserId', 'advertiser_id', 'ADVERTISER_ID', 'shopId', 'shop_id', 'userId', 'user_id', 'UID', 'Uid', 'uid', 'accountId', 'AccountID', 'owner', 'sellerId', 'openId']) {
        assert.equal(identities.body[key], '<digits>', key);
    }
    // the plural of the bare ones: a list of accounts is a list of identifiers
    for (const key of ['aavids', 'advIds', 'Uids']) assert.deepEqual(identities.body[key].map(String), identities.body[key].map(() => '<digits>'), key);
    assert.deepEqual(identities.body.nested, { deeper: { userIds: ['<digits>', '<digits>'], keep: 5000000 } });
    assert.deepEqual(identities.query, { aavid: '<digits>', shopId: '<digits>' });
    // text: long digit runs are hidden (a target's own id is kept), short ones are not
    const text = await described({ note: `plan ${T} of account 9100000000000001, 12345 units`, list: ['9100000000000001', 'x'] });
    assert.equal(text.body.note, `plan ${T} of account <digits>, 12345 units`);
    assert.deepEqual(text.body.list, ['<digits>', 'x']);
    // a key that is an id is hidden, its value is not (an amount)
    const keyed = await described({ 9100000000000001: { budget: 50000000 } });
    assert.deepEqual(keyed.body, { '<digits>': { budget: 50000000 } });
    // an identity key holding an object hides every value inside it; null and true / false say nothing and stay
    const inside = await described({ user: { name: 'somebody', id: 9200000000000001, flags: [true, null] } });
    assert.deepEqual(inside.body, { user: { name: '<digits>', id: '<digits>', flags: [true, null] } });
    // ... including the keys of that object
    const keysInside = await described({ user: { 9200000000000009: 'a', note: 'b' } });
    assert.deepEqual(keysInside.body, { user: { '<digits>': '<digits>', note: '<digits>' } });
    // the target's own id under an identity key is the target, and stays
    const own = await described({ shopId: T, shop_id: Number(T) });
    assert.deepEqual(own.body, { shopId: T, shop_id: Number(T) });
});

test('describeRequest with a BigInt or a cycle in it does not break the result: the digits, "[circular]" — and the result still prints', async () => {
    const cyc = { a: 1 }; cyc.self = cyc;
    const r = await runWritePlan({
        execute: false, plans: [plan('1')], send: () => platformAnswer(),
        describeRequest: () => ({ method: 'POST', path: '/x', query: { page: 2n }, body: { amount: 12n, ids: [1n, 2], loop: cyc } }),
    });
    const out = finishWrite({ site: { id: 'fxg' }, command: 'x', execute: false, run: r, ctx: {} });
    const back = JSON.parse(JSON.stringify(out.result));
    assert.deepEqual(back.request, { method: 'POST', path: '/x', query: { page: '2' }, body: { amount: '12', ids: ['1', 2], loop: { a: 1, self: '[circular]' } } });
    assert.equal(r.notes, undefined, 'a description with such values is still a description');
});

// ---- what a result says about a target and about the answer -------------------------------------------------------------

test('an item says whether its target was not found (unlocated) or blocked — a target that is both is "not found" — in a preview and in a run', async () => {
    const plans = () => [plan('1'), plan('2', { located: false }), plan('3', { blocked: ['locked'] }), plan('4', { located: false, blocked: ['x'] }), plan('5', { noChange: true }), plan('6', { located: false })];
    const flags = (r) => r.items.map((it) => [it.unlocated, it.blocked]);
    const expected = [[false, false], [true, false], [false, true], [true, false], [false, false], [true, false]];
    assert.deepEqual(flags(await harness().run({ execute: false, plans: plans() })), expected);
    assert.deepEqual(flags(await harness({ observed: { 1: '20' } }).run({ plans: plans() })), expected);
});

test('a platform notice the run recognises is described in notes and is not counted as an error: the target it names nobody for stays accepted', async () => {
    const r = await runWritePlan({
        execute: true, plans: [plan('1')], knownNotices: ['plan is already off'],
        send: () => platformAnswer({ errorCount: 1, errorDetails: [{ msg: 'plan is already off' }] }),
        verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
    });
    assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.equal(r.notes.length, 1);
    assert.match(r.notes[0], /^write: the platform's notice, recognised as a notice and not counted as an error: "plan is already off"$/);
    // the words are masked like every other platform text
    const masked = await runWritePlan({
        execute: true, plans: [plan('1')], knownNotices: ['account 9100000000000001 is already off'], endpointName: 'plan/switch',
        send: () => platformAnswer({ errorCount: 1, errorDetails: [{ msg: 'account 9100000000000001 is already off' }] }),
    });
    assert.match(masked.notes[0], /^plan\/switch: the platform's notice.*"account <digits> is already off"$/);
    // a message that is not a known notice is an error nobody owns, not a notice
    const unknown = await runWritePlan({ execute: true, plans: [plan('1')], knownNotices: ['x'], send: () => platformAnswer({ errorCount: 1, errorDetails: [{ msg: 'plan is already off' }] }) });
    assert.equal(unknown.items[0].outcome, O.INDETERMINATE);
    assert.doesNotMatch(unknown.notes.join(), /recognised as a notice/);
});

test('responseUnreadable is in the result when an answer was not read — and why, masked — and absent when it was', async () => {
    const ACCT = '9100000000000001';
    const good = parseWriteResponse({}, { expectedIds: ['1'] });
    const cases = [
        ['a parse that throws', { parse: () => { throw new Error(`cannot read the answer of account ${ACCT}`); } }, /^cannot read the answer of account <digits>$/],
        ['a send() that returns nothing', { send: async () => undefined }, /^send\(\) returned no answer object$/],
        ['a parse that returns nothing usable', { parse: () => null }, /^the answer parser returned nothing usable$/],
        ['an attribution that throws', { parse: () => ({ ...good, failuresById: new (class extends Map { has() { throw new Error(`boom ${ACCT}`); } })() }) }, /^attributing the answer failed \(boom <digits>\)$/],
    ];
    for (const [label, over, why] of cases) {
        const r = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), ...over });
        assert.match(r.responseUnreadable, why, label);
        assert.doesNotMatch(JSON.stringify(r), new RegExp(ACCT), label);
        assert.equal(r.items[0].outcome, O.INDETERMINATE, label);
    }
    const fine = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer() });
    assert.equal('responseUnreadable' in fine, false);
    const preview = await runWritePlan({ execute: false, plans: [plan('1')], send: () => platformAnswer() });
    assert.equal('responseUnreadable' in preview, false);
});

test('a plan whose desired value is an object must carry matches(): refused before anything is sent; the plain kinds need none', async () => {
    for (const desired of [{ a: 1 }, [1, 2], () => 1]) {
        const h = harness();
        await assert.rejects(h.run({ plans: [plan('1', { desired })] }), /target 1: desired is not a plain value and needs matches\(\)/);
        await assert.rejects(h.run({ execute: false, plans: [plan('1', { desired })] }), /needs matches\(\)/, 'a preview refuses what a run would refuse');
        assert.equal(h.sends.calls(), 0);
    }
    for (const desired of ['20', 20, true, false, null, 'deleted']) {
        const h = harness({ observed: { 1: null } });
        const r = await h.run({ plans: [plan('1', { desired })] });
        assert.equal(h.sends.calls(), 1, String(desired));
        assert.ok(r.items[0].outcome, String(desired));
    }
    const ok = await harness({ observed: { 1: { a: 1 } }, readValue: (v) => v }).run({ plans: [plan('1', { desired: { a: 1 }, matches: (v) => v.a === 1 })] });
    assert.equal(ok.items[0].outcome, O.VERIFIED_SUCCESS);
    const other = await harness({ observed: { 1: { a: 2 } }, readValue: (v) => v }).run({ plans: [plan('1', { desired: { a: 1 }, matches: (v) => v.a === 1 })] });
    assert.equal(other.items[0].outcome, O.ACCEPTED_UNVERIFIED, 'a different object is not a match');
});

test('a target the platform names as failed is read back like a whole-batch refusal: a read-back that contradicts it makes it INDETERMINATE (restore kept), one that agrees leaves it FAILED', async () => {
    const answer = { data: { list: [{ id: '2' }], errorCount: 1, errorDetails: [{ id: '1', msg: 'no stock left' }] } };
    const agrees = harness({ answer, observed: { 1: '10', 2: '20' } });
    const r1 = await agrees.run({ plans: [plan('1'), plan('2')] });
    assert.deepEqual(outcomes(r1), { 1: O.FAILED, 2: O.VERIFIED_SUCCESS });
    assert.equal(r1.items[0].detail, 'no stock left. A later read confirms the value did not change.');
    assert.deepEqual(agrees.verifies.last[0].map((p) => p.id), ['1', '2']);
    assert.deepEqual(r1.restore, [{ targetId: '2', to: '10', from: '20' }], 'a refusal the read-back confirms keeps no way back');
    assert.equal(r1.summary.overall, 'PARTIAL');

    const contradicts = harness({ answer, observed: { 1: '20', 2: '20' } });
    const r2 = await contradicts.run({ plans: [plan('1'), plan('2')] });
    assert.deepEqual(outcomes(r2), { 1: O.INDETERMINATE, 2: O.VERIFIED_SUCCESS });
    assert.match(r2.items[0].detail, /REFUSED this write \(no stock left\), but a later read shows the requested value\. The refusal and the object disagree/);
    assert.deepEqual(r2.restore.map((x) => x.targetId), ['1', '2'], 'the object may have changed, so what it read before is kept');
    assert.equal(r2.summary.overall, 'UNCERTAIN');
    assert.equal(writeExit(r2).exitCode, EXIT.FAILURE);

    // a field nobody asked to change that moved contradicts a refusal too, even when the requested value is not there
    const stray = harness({ answer, observed: { 1: { stock: 10, sold: 9 }, 2: { stock: 20, sold: 4 } }, readValue: (row) => row.stock, watchFields: ['sold'] });
    const rs = await stray.run({ plans: [plan('1', { watched: { sold: 4 } }), plan('2', { watched: { sold: 4 } })] });
    assert.equal(rs.items[0].outcome, O.INDETERMINATE);
    assert.match(rs.items[0].detail, /REFUSED this write \(no stock left\), but a later read shows other fields changed.*sold: 4 -> 9/s);
    assert.equal(rs.items[1].outcome, O.VERIFIED_SUCCESS);

    // a re-read that carries no value neither confirms nor contradicts it
    const silent = harness({ answer, observed: { 1: null, 2: '20' }, readValue: (v) => v });
    const r3 = await silent.run({ plans: [plan('1'), plan('2')] });
    assert.equal(r3.items[0].outcome, O.FAILED);
    assert.match(r3.items[0].detail, /neither confirms nor contradicts the refusal/);

    // no read-back at all: the platform's word stands, and there is no restore for it
    const none = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: () => platformAnswer(answer.data) });
    assert.deepEqual(outcomes(none), { 1: O.FAILED, 2: O.ACCEPTED_UNVERIFIED });
    assert.deepEqual(none.restore.map((x) => x.targetId), ['2']);

    // a name with no message is still a name: the read-back that shows the requested value makes it a contradiction, never a success
    const blank = harness({ answer: { data: { errorCount: 1, errorDetails: [{ id: '1', msg: '' }] } }, observed: { 1: '20', 2: '20' } });
    const r4 = await blank.run({ plans: [plan('1'), plan('2')] });
    assert.equal(r4.items[0].outcome, O.INDETERMINATE);
    assert.match(r4.items[0].detail, /REFUSED this write \(unspecified platform error\)/);
});

test('a server error (5xx) with a business code is not a refusal: INDETERMINATE, read back, the way back kept', async () => {
    const t = fakeTransport(ok({ code: 500, msg: 'internal error' }, { status: 500 }));
    const applied = await throughSendWrite(null, { transport: t, plans: [plan('1')], observed: { 1: '20' } });
    assert.equal(applied.run.items[0].outcome, O.OBSERVED_DESIRED_STATE);
    assert.match(applied.run.items[0].detail, /a server error is not a business refusal/);
    assert.equal(applied.run.restore.length, 1);
    const notApplied = await throughSendWrite(null, { transport: fakeTransport(ok({ code: 504, msg: 'gateway timeout' }, { status: 504 })), plans: [plan('1')], observed: { 1: '10' } });
    assert.equal(notApplied.run.items[0].outcome, O.INDETERMINATE);
    assert.equal(notApplied.run.restore.length, 1);
    // no read-back available: it still stays INDETERMINATE (before: FAILED "the platform refused", with no way back)
    const noRead = await throughSendWrite(null, { transport: fakeTransport(ok({ code: 500, msg: 'internal error' }, { status: 500 })), plans: [plan('1')], verify: null });
    assert.equal(noRead.run.items[0].outcome, O.INDETERMINATE);
    assert.equal(noRead.run.restore.length, 1);
    // A 4xx with a business code is still the platform saying no.
    const refused = await throughSendWrite(null, { transport: fakeTransport(ok({ code: 40001, msg: 'bad request' }, { status: 400 })), plans: [plan('1')], observed: { 1: '10' } });
    assert.equal(refused.run.items[0].outcome, O.FAILED);
});

test('a business refusal whose own words say the login is gone, or the rate is too high, is read as a stop — deliberately, exactly as a read does', async () => {
    // A stop is the costlier thing to miss (a dead session, a platform that is limiting us), so the tool does not try to tell a
    // refusal that MENTIONS a login from a session that died: it stops, and every target is INDETERMINATE.
    const cases = [
        ['未登录', { code: 40001, msg: '该达人未登录抖音，无法建立合作' }, 'login', EXIT.AUTH, 'SESSION_EXPIRED'],
        ['请求过于频繁', { code: 40001, msg: '当前账号请求过于频繁' }, 'wall', EXIT.RISK, 'RISK_CONTROL'],
    ];
    for (const [label, body, stop, exit, readCode] of cases) {
        const c = classifyWriteAnswer(ok(body), { siteId: 'buyin', requestUrl: 'https://buyin.jinritemai.com/x' });
        assert.equal(c.kind, 'stopped', label);
        assert.equal(c.stop, stop, label);
        const seen = await readJson({ kind: 'http', request: async () => ok(body, { responseURL: 'https://buyin.jinritemai.com/x' }) }, SITES.buyin, { ...REQ, url: 'https://buyin.jinritemai.com/x' }, { what: 'w' }).then(() => null, (e) => e);
        assert.equal(seen.code, readCode, `${label}: a read stops on the same words`);
        const verifies = counter();
        const r = await throughSendWrite(null, { transport: fakeTransport(ok(body)), plans: [plan('1'), plan('2')], observed: { 1: '20', 2: '20' }, verify: async (asked) => { verifies(asked); return new Map(); } });
        assert.deepEqual(outcomes(r.run), { 1: O.INDETERMINATE, 2: O.INDETERMINATE }, label);
        assert.equal(r.run.stop.kind, stop, label);
        assert.equal(r.run.stop.requestSent, true, label);
        assert.equal(writeExit(r.run).exitCode, exit, label);
        assert.equal(verifies.calls(), 0, `${label}: nothing is read while the run is stopped`);
    }
});

test('a read-back that throws part-way: rows already judged keep their text; only the rows not yet judged say the verification failed or stopped', async () => {
    const h = harness({ observed: { 1: '20', 2: '20', 3: '20' } });
    const r = await h.run({ plans: [plan('1'), plan('2', { matches: () => { throw new Error('matcher bug'); } }), plan('3')] });
    assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.doesNotMatch(r.items[0].detail, /verification read/, 'a verified row is not told its verification failed');
    for (const id of [1, 2]) {
        assert.equal(r.items[id].outcome, O.ACCEPTED_UNVERIFIED);
        assert.match(r.items[id].detail, /verification read failed: matcher bug/);
    }
    assert.equal(r.stop, null);
    // A wall met part-way ends the run; the rows judged before it are untouched.
    const wall = new DyError('RISK_CONTROL', 'rate-limit — HTTP 429', { exitCode: EXIT.RISK });
    let reads = 0;
    const w = harness({ observed: { 1: '20', 2: '20' }, readValue: (v) => { reads += 1; if (reads > 1) throw wall; return v; } });
    const rw = await w.run({ plans: [plan('1'), plan('2')] });
    assert.equal(rw.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.doesNotMatch(rw.items[0].detail, /verification read/);
    assert.match(rw.items[1].detail, /verification read stopped/);
    assert.equal(rw.stop.kind, 'wall');
    // verify() itself failing judges nobody: every row says so
    const all = await harness({ verifyError: new Error('read failed') }).run({ plans: [plan('1'), plan('2')] });
    assert.ok(all.items.every((it) => /verification read failed: read failed/.test(it.detail)));
    // ... and so does one that returns something that is not a Map
    const bad = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), verify: async () => ({ 1: '20' }) });
    assert.equal(bad.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.match(bad.items[0].detail, /verification read failed: verify\(\) must return a Map/);
});

test('restorable: false — a write that cannot be undone by writing the other way keeps no restore, and says so', async () => {
    const r = await harness({ observed: { 1: '20' } }).run({ plans: [plan('1'), plan('2')], restorable: false });
    assert.deepEqual(r.restore, []);
    assert.equal(r.items[0].restore, undefined);
    assert.match(r.notes.join(), /restorable: false/);
    assert.match(r.notes.join(), /cannot be undone by writing the other way/);
    const kept = await harness({ observed: { 1: '20' } }).run({ plans: [plan('1')] });
    assert.equal(kept.restore.length, 1);
    assert.equal(kept.notes, undefined);
    const nothingWritten = await harness().run({ plans: [plan('1', { approvedCurrent: '0' })], restorable: false });
    assert.equal(nothingWritten.notes, undefined, 'nothing was written, so nothing to say');
    await assert.rejects(harness().run({ plans: [plan('1')], restorable: 'no' }), /restorable must be true or false/);
});

// ---- restore, text, exit codes --------------------------------------------------------------------------------------

test('restore: what a target read before is kept for every target that may have changed — never for one that did not', async () => {
    const h = harness({ answer: { data: { list: [{ id: '1' }, { id: '2' }, { id: '3' }], errorCount: 0, errorDetails: [] } }, observed: { 1: '20', 2: '10', 3: '20' } });
    const r = await h.run({ plans: [plan('1'), plan('2'), plan('3', { current: '(unknown)' }), plan('4', { noChange: true }), plan('5', { approvedCurrent: '0' })] });
    assert.deepEqual(outcomes(r), { 1: O.VERIFIED_SUCCESS, 2: O.ACCEPTED_UNVERIFIED, 3: O.VERIFIED_SUCCESS, 4: O.NO_CHANGE_NEEDED, 5: O.STATE_CONFLICT });
    assert.deepEqual(r.restore, [{ targetId: '1', to: '10', from: '20' }, { targetId: '2', to: '10', from: '20' }]);
    assert.equal(r.items[2].restore, null, 'an unknown "before" is not invented');
    assert.deepEqual(r.items[0].restore, { to: '10', from: '20' });
    assert.equal(r.items[3].restore, undefined);
});

test('text from the platform is masked except the targets\' own ids: an account id the platform repeats never reaches a result', async () => {
    assert.equal(safeText('plan 1876499997080579 of account 9100000000000001', ['1876499997080579']), 'plan 1876499997080579 of account <digits>');
    assert.equal(safeText('short 12345 stays'), 'short 12345 stays');
    const h = harness({ sendError: new WriteSendError({ kind: 'refused', sent: true, stop: null, message: 'code 40001 — plan 1876499997080579 of account 9100000000000001 is frozen' }), observed: { 1876499997080579: '10' } });
    const r = await h.run({ plans: [plan('1876499997080579')] });
    assert.match(r.items[0].detail, /plan 1876499997080579 of account <digits> is frozen/);
    assert.doesNotMatch(JSON.stringify(r), /9100000000000001/);
});

test('writeExit: a preview, a verified write and nothing-to-change are 0; a stop is 76 / 77; everything else is 1 and never reads kinder than the worst row', async () => {
    const exit = async (run) => writeExit(await run).exitCode;
    assert.equal(await exit(harness().run({ execute: false, plans: [plan('1')] })), 0);
    assert.equal(await exit(harness({ observed: { 1: '20' } }).run({ plans: [plan('1')] })), 0);
    assert.equal(await exit(harness().run({ plans: [plan('1', { noChange: true })] })), 0);
    assert.equal(await exit(harness({ observed: { 1: '20', 2: '20' } }).run({ plans: [plan('1'), plan('2', { approvedCurrent: '0' })] })), 1, 'PARTIAL');
    assert.equal(await exit(harness().run({ plans: [plan('1', { approvedCurrent: '0' })] })), 1, 'REFUSED');
    assert.equal(await exit(harness({ sendError: new WriteSendError({ kind: 'refused', sent: true, stop: null, message: 'no' }), observed: { 1: '10' } }).run({ plans: [plan('1')] })), 1, 'FAILED');
    assert.equal(writeExit(await harness({ observed: { 1: '10' } }).run({ plans: [plan('1')] })).exitCode, 1, 'UNCERTAIN');
    assert.equal(stopOf(new DyError('X', 'x', { exitCode: EXIT.RISK })), 'wall');
    assert.equal(stopOf(new DyError('X', 'x', { exitCode: EXIT.AUTH })), 'login');
    assert.equal(stopOf(new Error('x')), null);
});

test('the flow never sends more than once, whatever happens', async () => {
    const shapes = [
        {}, { sendError: new WriteSendError({ kind: 'unknown', sent: true, stop: null, message: 'x' }) },
        { sendError: new WriteSendError({ kind: 'refused', sent: true, stop: null, message: 'x' }) },
        { sendError: new WriteSendError({ kind: 'stopped', sent: true, stop: 'wall', message: 'x' }) },
        { sendError: new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: 'x' }) },
        { answer: { data: { errorCount: 1, errorDetails: [{ msg: 'x' }] } } }, { verifyError: new Error('x') },
    ];
    for (const s of shapes) {
        const h = harness({ observed: { 1: '10' }, ...s });
        await h.run({ plans: [plan('1'), plan('2')] });
        assert.equal(h.sends.calls(), 1);
    }
});
