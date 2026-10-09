// Tests that kill the mutation survivors of the FOURTH independent review (F-08, SV-11 of the base, G4-12 of the transports; docs/VALIDATION.md section 14, round 4). Each test is
// named after what it pins and passes on the code as it is and fails on the mutant that survived the suite. Everything here is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXIT } from '../src/errors.mjs';
import { OUTCOME as O, makeItem, summarize } from '../src/outcome.mjs';
import { readAgreement } from '../src/write-command.mjs';
import {
    attributeOutcome, classifyWriteAnswer, jsonSafe, parseWriteResponse, runWritePlan, sendWrite, writeExit,
} from '../src/write-plan.mjs';
import { SITES } from '../src/sites.mjs';
import { WRITE_REQUEST as REQ, WRITE_URL, platformAnswer, readThrough, scriptedTransport, transportAnswer as ok } from './write-helpers.mjs';

const plan = (id, over = {}) => ({ id, current: '10', desired: '20', ...over });
const rowsShow20 = async (asked) => new Map(asked.map((p) => [p.id, '20']));
const outcomes = (run) => Object.fromEntries(run.items.map((it) => [it.targetId, it.outcome]));

// ---- F-08: the attribution promise in its simplest forms -----------------------------------------------------------------------------------------------

test('F-08 P05: an answer that says "1 error" and names nobody leaves nobody accepted — {errorCount: 1} with no details at all is not a clean answer', async () => {
    const parsed = parseWriteResponse({ errorCount: 1 }, { expectedIds: ['1', '2'] });
    assert.equal(parsed.hasUnattributedError, true);
    assert.equal(parsed.trustworthy, false);
    for (const id of ['1', '2']) assert.equal(attributeOutcome(parsed, id).outcome, O.INDETERMINATE);
    // through a run whose read-back shows the requested value: observed at most, never VERIFIED
    const t = scriptedTransport([ok({ code: 0, msg: '', data: { errorCount: 1 } })]);
    const run = await runWritePlan({ execute: true, plans: [plan('1'), plan('2')], send: () => sendWrite(t, SITES.fxg, REQ), verify: readThrough(t) });
    assert.deepEqual(Object.values(outcomes(run)), [O.OBSERVED_DESIRED_STATE, O.OBSERVED_DESIRED_STATE]);
    assert.equal(writeExit(run).exitCode, EXIT.FAILURE);
    // the count is what counts: two errors named by one detail leave one unattributed; as many details as errors attribute them all
    assert.equal(parseWriteResponse({ errorCount: 2, errorDetails: [{ id: '1', msg: 'x' }] }, { expectedIds: ['1', '2'] }).hasUnattributedError, true);
    assert.equal(parseWriteResponse({ errorCount: 1, errorDetails: [{ id: '1', msg: 'x' }] }, { expectedIds: ['1', '2'] }).hasUnattributedError, false);
});

test('F-08 P04: an errorCount that is an empty text is not a count of zero: it is an anomaly, and nobody is accepted on it', () => {
    for (const bad of ['', '   ']) {
        const p = parseWriteResponse({ errorCount: bad }, { expectedIds: ['1'] });
        assert.match(p.anomalies.join(), /errorCount is present but is not a number of errors/, JSON.stringify(bad));
        assert.equal(p.trustworthy, false, JSON.stringify(bad));
        assert.equal(attributeOutcome(p, '1').outcome, O.INDETERMINATE, JSON.stringify(bad));
    }
    // a count as a text of digits is a count; null and absent are nothing
    assert.deepEqual(parseWriteResponse({ errorCount: '0' }, { expectedIds: ['1'] }).anomalies, []);
    assert.deepEqual(parseWriteResponse({ errorCount: null }, { expectedIds: ['1'] }).anomalies, []);
    assert.deepEqual(parseWriteResponse({}, { expectedIds: ['1'] }).anomalies, []);
});

test('F-08 N63: an agreement names ids of at most 32 digits (as every id of this project is parsed): 33 is refused, 32 is taken', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = (name, id) => { const p = path.join(dir, name); fs.writeFileSync(p, JSON.stringify({ targets: [{ id, to: 1 }] })); return p; };
    try {
        assert.equal(readAgreement(file('a.json', '1'.repeat(32)))[0].id, '1'.repeat(32));
        assert.throws(() => readAgreement(file('b.json', '1'.repeat(33))), (err) => err.exitCode === EXIT.USAGE && /"id" must be an id/.test(err.message));
        assert.throws(() => readAgreement(file('c.json', '0123')), /"id" must be an id/);
        assert.equal(readAgreement(file('d.json', '1'))[0].id, '1');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('F-08 N05/N06: jsonSafe reads a value nested up to 31 levels and marks what is deeper — a result with a value that deep still prints', () => {
    const nest = (depth) => { let v = 'leaf'; for (let i = 0; i < depth; i += 1) v = { a: v }; return v; };
    const text = (v) => JSON.stringify(jsonSafe(v));
    assert.doesNotMatch(text(nest(30)), /too deep/, '30 levels of objects read whole');
    assert.match(text(nest(31)), /leaf/, '31 levels: the leaf is still there');
    assert.match(text(nest(33)), /\[too deep\]/, '33 levels: marked');
    assert.doesNotMatch(text(nest(33)), /leaf/, 'and what is under the mark is not printed');
    // the boundary itself, exactly: an object 32 levels down is the first thing that is marked (a string, which has no levels, is never)
    const levels = (v) => { let n = 0; let cur = jsonSafe(v); while (cur !== null && typeof cur === 'object') { cur = cur.a; n += 1; } return { n, end: cur }; };
    assert.deepEqual(levels(nest(31)), { n: 31, end: 'leaf' });
    assert.deepEqual(levels(nest(32)), { n: 32, end: 'leaf' }, '32 objects are read, and so is the text under them');
    assert.deepEqual(levels(nest(33)), { n: 32, end: '[too deep]' }, 'the 33rd object is the first one marked');
    const cycle = {};
    cycle.self = cycle;
    assert.deepEqual(jsonSafe(cycle), { self: '[circular]' });
});

test('F-08 Q04: the account guard holds under an echo-only identity check too (a 千川 check that compared only the aavid the request carried): it still names which account was asked about', async () => {
    const CHECKED = '7000000000000000001';
    const OTHER = '7000000000000000002';
    const check = { verdict: 'MATCH', checked: ['advertiserId'], endpoint: 'GET /x', via: 'http', note: 'n', caveat: 'advertiserId was compared with the aavid the request carried (an echo)' };
    Object.defineProperty(check, 'askedAavid', { value: CHECKED, enumerable: false });
    const base = 'https://qianchuan.jinritemai.com/ad/api/x/write';
    const request = (aavid) => ({ ...REQ, url: `${base}?aavid=${aavid}`, body: '{}', bodyType: 'json' });
    const attempt = async (aavid) => {
        const t = scriptedTransport([ok({ code: 0, msg: '', data: {} })], { identityCheck: check });
        const run = await runWritePlan({ execute: true, plans: [plan('1')], send: () => sendWrite(t, SITES.qianchuan, request(aavid)), verify: readThrough(t) });
        return { t, run };
    };
    const same = await attempt(CHECKED);
    assert.equal(same.t.received >= 1, true, 'the checked account goes');
    const other = await attempt(OTHER);
    assert.equal(other.t.calls.filter((c) => c.options?.purpose === 'write').length, 0, 'another account is refused before the transport is asked');
    assert.equal(other.run.items[0].notSent, true);
    assert.match(other.run.items[0].detail, /another advertiser account than the one this request acts as|identity check was made for another advertiser account/);
});

// ---- SV-11: what the base pins, and did not ---------------------------------------------------------------------------------------------------------------

test('SV-11 (1): the headline never reads kinder than a row — [VERIFIED, FAILED, INDETERMINATE] is UNCERTAIN, not PARTIAL (UNCERTAIN comes before PARTIAL)', () => {
    const item = (outcome, over = {}) => makeItem('id', outcome, { outcome, ...over });
    assert.equal(summarize([item(O.VERIFIED_SUCCESS), item(O.FAILED), item(O.INDETERMINATE)]).overall, 'UNCERTAIN');
    assert.equal(summarize([item(O.VERIFIED_SUCCESS), item(O.FAILED)]).overall, 'PARTIAL');
    assert.equal(summarize([item(O.VERIFIED_SUCCESS), item(O.STATE_CONFLICT), item(O.ACCEPTED_UNVERIFIED)]).overall, 'UNCERTAIN');
    assert.equal(summarize([item(O.VERIFIED_SUCCESS), item(O.STATE_CONFLICT)]).overall, 'PARTIAL');
});

test('SV-11 (2): verify() is handed only the targets that need a read-back — not the unchanged, the unfound, the blocked or the refused', async () => {
    let asked = null;
    const t = scriptedTransport([ok({ code: 0, msg: '', data: { list: [{ id: '1' }], errorCount: 1, errorDetails: [{ id: '3', msg: 'refused' }] } })]);
    const run = await runWritePlan({
        execute: true, send: () => sendWrite(t, SITES.fxg, REQ),
        plans: [plan('1'), plan('2', { noChange: true, desired: '10' }), plan('3'), plan('4', { located: false }), plan('5', { blocked: 'locked' }), plan('6', { approvedCurrent: '99' })].map((p) => ({ ...p })),
        verify: async (plans) => { asked = plans.map((p) => p.id); return readThrough(t)(plans); },
    });
    // 1 was acknowledged; 3 was named as failed (read too: a refusal the object contradicts must not be lost); the others are not read
    assert.deepEqual(asked, ['1', '3'].filter((id) => asked.includes(id)));
    assert.deepEqual(asked.sort(), ['1', '3']);
    assert.equal(run.items.find((i) => i.targetId === '2').outcome, O.NO_CHANGE_NEEDED);
});

test('SV-11 (3): a delete is confirmed by a read that reports no value — null or undefined — and only a delete is', async () => {
    for (const value of [null, undefined]) {
        const run = await runWritePlan({ execute: true, plans: [plan('1', { desired: null })], send: () => platformAnswer(), verify: async () => new Map([['1', value]]) });
        assert.equal(run.items[0].outcome, O.VERIFIED_SUCCESS, `a delete read back as ${String(value)}`);
    }
    const notDelete = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), verify: async () => new Map([['1', undefined]]) });
    assert.equal(notDelete.items[0].outcome, O.ACCEPTED_UNVERIFIED, 'a value that was asked for is not confirmed by no value');
    assert.match(notDelete.items[0].detail, /reported no value/);
});

test('SV-11 (4): fields that were not to change are compared as text — 10 and "10" are the same value, not a side effect — and a real change is one', async () => {
    const rows = (v) => new Map([['1', { v: '20', stock: v }]]);
    const same = await runWritePlan({ execute: true, plans: [plan('1', { watched: { stock: 10 } })], watchFields: ['stock'], readValue: (row) => row.v, send: () => platformAnswer(), verify: async () => rows('10') });
    assert.equal(same.items[0].outcome, O.VERIFIED_SUCCESS, 'a number and its text agree');
    assert.match(same.items[0].detail, /Checked unchanged: stock/);
    const moved = await runWritePlan({ execute: true, plans: [plan('1', { watched: { stock: 10 } })], watchFields: ['stock'], readValue: (row) => row.v, send: () => platformAnswer(), verify: async () => rows('11') });
    assert.equal(moved.items[0].outcome, O.CHANGED_WITH_SIDE_EFFECT);
    assert.match(moved.items[0].detail, /stock: 10 -> 11/);
});

test('SV-11 (5): a request that was handed to the network and got no answer says why in the operator\'s words — timed out, was aborted, failed at the network level', () => {
    const c = (result) => classifyWriteAnswer({ sent: true, ...result }, { siteId: 'fxg', requestUrl: WRITE_URL });
    assert.match(c({ timedOut: true }).message, /timed out without an answer/);
    assert.match(c({ aborted: true }).message, /was aborted without an answer/);
    assert.match(c({ networkError: true }).message, /failed at the network level without an answer/);
    for (const result of [{ timedOut: true }, { aborted: true }, { networkError: true }]) {
        assert.equal(c(result).kind, 'unknown');
        assert.equal(c(result).sent, true);
    }
    // a timeout that also carries a body is still no answer (the words say timed out first)
    assert.match(c({ timedOut: true, aborted: true, networkError: true }).message, /timed out/);
});

test('SV-11 (6): the stop of a run whose send() swallowed a wall and threw something of its own carries the platform\'s words, not the thrown error\'s', async () => {
    const t = scriptedTransport([ok({}, { status: 429 })]);
    const run = await runWritePlan({
        execute: true, plans: [plan('1')], verify: rowsShow20,
        send: async () => { await sendWrite(t, SITES.fxg, REQ).catch(() => undefined); throw new Error('my own error about something else'); },
    });
    assert.equal(run.stop.kind, 'wall');
    assert.match(run.stop.message, /rate-limit — HTTP 429/);
    assert.doesNotMatch(run.stop.message, /my own error/);
    assert.match(run.items[0].detail, /rate-limit — HTTP 429/);
    assert.equal(run.stop.requestSent, true);
});

test('SV-11 (7): a run with no read-back says nothing about one — its rows do not claim a failed verification, and there is no anomaly', async () => {
    const run = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer() });
    assert.equal(run.items[0].outcome, O.ACCEPTED_UNVERIFIED);
    assert.doesNotMatch(run.items[0].detail, /verification read/);
    assert.deepEqual(run.anomalies, []);
    const withNull = await runWritePlan({ execute: true, plans: [plan('1')], verify: null, send: () => platformAnswer() });
    assert.doesNotMatch(withNull.items[0].detail, /verification read/);
});

test('SV-11 (8): a read-back that misses the requested value says what the target reported before the write — or, when that was a note and not a value, says so', async () => {
    const miss = (current) => runWritePlan({ execute: true, plans: [plan('1', { current })], send: () => platformAnswer(), verify: async () => new Map([['1', '25']]) });
    const known = await miss('10');
    assert.match(known.items[0].detail, /a later read shows 25, which is neither the previous value \(10\) nor the requested 20/);
    const unknown = await miss('(not found)');
    assert.match(unknown.items[0].detail, /a later read shows 25, not the requested 20; before the write the target reported \(not found\)/);
    const none = await miss(null);
    assert.match(none.items[0].detail, /a later read shows 25, not the requested 20; before the write the target reported no value/);
    // the old value again is said as that
    const same = await runWritePlan({ execute: true, plans: [plan('1')], send: () => platformAnswer(), verify: async () => new Map([['1', '10']]) });
    assert.match(same.items[0].detail, /a later read still shows the previous value/);
});
