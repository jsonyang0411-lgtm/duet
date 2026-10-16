import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { READ_RETRIES_DEFAULT, readRetriesOf } from '../src/commands/qianchuan/plan-create-batch.mjs';
import { interruptRegistry } from '../src/interrupt.mjs';
import {
    P, createsOf, freshOverallBatch, makeGoBatchOverall, overallCompactFlags, pausesOf, planIdOf, raw, writeRequests,
} from './qianchuan-create-batch-overall-helpers.mjs';

// THE READS OF A BATCH ARE ASKED AGAIN WHEN THE PLATFORM STUMBLES (src/read-retry.mjs, --read-retries, 2 by default for --scene overall): a bulk run of creates was ended by single answers of the platform — HTTP 515
// with an empty body for the read-back of a pause, status_code -1 from the name check — that the same read a few seconds later would have passed (2026-10-16, the first batch of 762 plans). Only READS are
// repeated; every write is sent once, as before. A wall, a login and an answer of another shape are never asked again. Every id, name and number here is made up.

const go = makeGoBatchOverall(batch);
const RUN = ['--execute'];
const PAUSE = ['--execute', '--pause-after-create'];
const FAST = ['--wait-between', '0'];
const statuses = (r) => r.json().targets.map((t) => t.status);
const rawStatus = (req, status) => ({ __raw: { sent: true, status, responseURL: req.url.href, contentType: 'text/plain', text: '', headerNames: [] } });
const NAME_CHECK_BROKEN = { status_code: -1, message: "Cannot read properties of undefined (reading 'status')" };

/** Answers the n-th request that `matches`, and only that one, with `make(req)`; every other request goes to the fake. */
const failNth = (matches, n, make) => {
    let seen = 0;
    return (req) => {
        if (!matches(req)) return undefined;
        seen += 1;
        return seen === n ? make(req) : undefined;
    };
};
const failFrom = (matches, n, make) => {
    let seen = 0;
    return (req) => {
        if (!matches(req)) return undefined;
        seen += 1;
        return seen >= n ? make(req) : undefined;
    };
};
const isCheckText = (req) => req.url.pathname === P.checkText;
const isDetailOf = (k) => (req) => req.method === 'GET' && req.url.pathname === P.detail && req.url.searchParams.get('adid') === planIdOf(k);

test('--read-retries: 0 to 5 as a plain whole number (a usage error before anything is made otherwise); the default is 2 for --scene overall and 0 for the 全域 batch', async () => {
    assert.deepEqual(READ_RETRIES_DEFAULT, { uni: 0, overall: 2 });
    assert.equal(readRetriesOf({}, { name: 'overall' }), 2);
    assert.equal(readRetriesOf({}, { name: 'uni' }), 0);
    for (const v of ['0', '1', '5']) assert.equal(readRetriesOf({ 'read-retries': v }, { name: 'overall' }), Number(v));
    for (const bad of ['6', '-1', '1.5', 'x', '', '01', '10', ' 2']) assert.throws(() => readRetriesOf({ 'read-retries': bad }, { name: 'overall' }), /--read-retries is a whole number from 0 to 5/, JSON.stringify(bad));
    for (const bad of ['6', 'x', '-1']) {
        const r = await go([...overallCompactFlags(), '--read-retries', bad], freshOverallBatch());
        assert.equal(r.code, 2, bad);
        assert.match(r.err, /--read-retries is a whole number from 0 to 5/);
        assert.equal(r.factory.sent.length, 0, 'nothing was asked');
        assert.equal(r.factory.made, 0, 'no transport was made');
    }
});

test('a name check that answers -1 once (a server-side exception of the platform) no longer refuses the batch: the read is asked again after 2.5 s, the preview reads clean, and the result and stderr say so', async () => {
    const r = await go(overallCompactFlags(), freshOverallBatch(), { override: failNth(isCheckText, 2, () => NAME_CHECK_BROKEN) });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(statuses(r), ['WOULD_CREATE', 'WOULD_CREATE', 'WOULD_CREATE']);
    assert.deepEqual(r.waits, [2500]);
    assert.match(r.err, /^note: \[2\/3\] a read was asked again \(PLATFORM_ERROR; retry 1 of 2, after 2\.5 s\): /m, 'said at the target it belongs to');
    assert.deepEqual(r.json().batch.readRetries, { allowed: 2, retried: 1, byCode: { PLATFORM_ERROR: 1 }, gaveUp: 0 });
    assert.deepEqual(writeRequests(r), []);
});

test('a name check that keeps answering -1 is asked again twice and then ends that target\'s preview as before — PREVIEW_ERROR, the preview exits 1, and the result counts the retries and the read that gave up', async () => {
    const r = await go(overallCompactFlags(), freshOverallBatch(), { override: failFrom(isCheckText, 2, () => NAME_CHECK_BROKEN) });
    assert.equal(r.code, 1);
    assert.deepEqual(statuses(r), ['WOULD_CREATE', 'PREVIEW_ERROR', 'PREVIEW_ERROR']);
    assert.deepEqual(r.waits, [2500, 5000, 2500, 5000], 'target 2 and then target 3 each wait the two retries');
    assert.deepEqual(r.json().batch.readRetries, { allowed: 2, retried: 4, byCode: { PLATFORM_ERROR: 4 }, gaveUp: 2 });
});

test('a pause whose read-back meets an HTTP 515 with an empty body once is read again and the target is a verified success: ONE create and ONE pause were sent for it, never two', async () => {
    // the 515 comes for the first detail read of plan 2 — the create's own read-back — and the read is asked again
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST], freshOverallBatch(), { override: failNth(isDetailOf(2), 1, (req) => rawStatus(req, 515)) });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'CREATED_AND_PAUSED', 'CREATED_AND_PAUSED']);
    assert.equal(createsOf(r).length, 3);
    assert.equal(pausesOf(r).length, 3);
    assert.deepEqual(r.waits, [2500]);
    assert.deepEqual(r.json().batch.readRetries, { allowed: 2, retried: 1, byCode: { HTTP_STATUS: 1 }, gaveUp: 0 });
    assert.match(r.err, /a read was asked again \(HTTP_STATUS HTTP 515; retry 1 of 2, after 2\.5 s\)/);
    assert.equal(r.json().platformWrites, 6);
});

test('the pause\'s own read-back (the second detail read of the plan) meets the 515: asked again, the pause read as off — the exact failure of the first real batch (target 2 ACCEPTED_UNVERIFIED, the batch stopped)', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST], freshOverallBatch(), { override: failNth(isDetailOf(2), 2, (req) => rawStatus(req, 515)) });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'CREATED_AND_PAUSED', 'CREATED_AND_PAUSED']);
    assert.equal(createsOf(r).length, 3);
    assert.equal(pausesOf(r).length, 3);
    assert.equal(r.json().batch.readRetries.retried, 1);
});

test('--read-retries 0 is what the batch did before: the same 515 ends target 2 as ACCEPTED_UNVERIFIED, the batch stops, nothing is asked again and the result has no readRetries', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, '--read-retries', '0'], freshOverallBatch(), { override: failNth(isDetailOf(2), 2, (req) => rawStatus(req, 515)) });
    assert.equal(r.code, 1);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.deepEqual(r.waits, []);
    assert.equal(Object.hasOwn(r.json().batch, 'readRetries'), false);
    assert.equal(createsOf(r).length, 2);
    assert.doesNotMatch(r.err, /a read was asked again/);
});

test('a read that fails every time is asked again as often as --read-retries says and then ends the target as before (here 3: four reads of the same detail)', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, '--read-retries', '3'], freshOverallBatch(), { override: failFrom(isDetailOf(2), 1, (req) => rawStatus(req, 515)) });
    assert.equal(r.code, 1);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.ok(r.waits.includes(7500), 'the third wait is 7.5 s');
    assert.equal(r.json().batch.readRetries.allowed, 3);
    assert.ok(r.json().batch.readRetries.gaveUp >= 1);
    assert.equal(createsOf(r).length, 2, 'no create was repeated');
    assert.equal(pausesOf(r).length, 2, 'no pause was repeated');
});

test('a wall (HTTP 429) on a read is never asked again: one request, the batch stops with 76', async () => {
    const r = await go([...overallCompactFlags(), ...RUN, ...FAST], freshOverallBatch(), { override: failNth(isDetailOf(2), 1, (req) => rawStatus(req, 429)) });
    assert.equal(r.code, 76);
    assert.deepEqual(r.waits, []);
    assert.equal(r.factory.sent.filter((s) => s.method === 'GET' && s.path === P.detail && s.query.adid === planIdOf(2)).length, 1);
    assert.equal(createsOf(r).length, 2);
});

test('a WRITE is never repeated: a create that answers HTTP 515 stops the batch at that target with nothing asked again — one create request for it, no retry wait', async () => {
    const r = await go([...overallCompactFlags(), ...RUN, ...FAST], freshOverallBatch(), { override: failNth((req) => req.method === 'POST' && req.url.pathname === P.create, 2, (req) => rawStatus(req, 515)) });
    assert.equal(r.code, 1);
    assert.equal(createsOf(r).length, 2, 'target 1 and the one create of target 2');
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.doesNotMatch(r.err, /a read was asked again/, 'no read was asked again: the 515 was the answer of a write');
    assert.equal(interruptRegistry().hooks.length, 0);
});
