import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planRoiLog from '../src/commands/qianchuan/plan-roi-log.mjs';
import { PATH, READ_FIELDS, ROI2_TYPES, entryOf, logOf } from '../src/commands/qianchuan/plan-roi-log.mjs';
import { CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, raw, runWith } from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan plan-roi-log` (QC-08), grade B: the plan table's ROI editor sends GET get_uni_prom_roi_opt_log { AggAID } and reads data.optLogs[{ modifyTs,
// beforeType, afterType, beforeEcpRoi2Goal }], the last entry being the newest. No answer has been captured: every answer below is made up in that shape.

const COMMANDS = { qianchuan: { 'plan-roi-log': planRoiLog } };
const A = '1000000000000000001';
const run = (argv, fake) => runWith(['qianchuan', 'plan-roi-log', ...argv], fake, COMMANDS);
const answer = (optLogs) => ({ status_code: 0, message: 'success', data: optLogs === undefined ? {} : { optLogs } });
// 2026-09-29 10:00:00 and 2026-09-30 12:30:00 Beijing time
const T1 = 1790647200;
const T2 = 1790742600;
const log = (over = {}) => ({ modifyTs: String(T1), beforeType: 2, afterType: 2, beforeEcpRoi2Goal: '2.5', ...over });

test('the request is the ROI editor\'s: GET with AggAID (the plan id) first, then the account; no body', async () => {
    const fake = fakeTransport(() => answer([]));
    const r = await run(['--id', A], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(pathOf(req), PATH);
    assert.equal(PATH, '/ad/api/pmc/v1/get_uni_prom_roi_opt_log');
    assert.deepEqual([...new URL(req.url).searchParams], [['AggAID', A], ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.equal(req.body, null);
    assertClosed(fake);
});

test('entries are projected with Beijing times, the ROI type names, the goal as a number and the keys nobody reads listed; the last entry is the newest', async () => {
    const r = await run(['--id', A], fakeTransport(() => answer([log(), log({ modifyTs: T2, beforeType: 1, afterType: 2, beforeEcpRoi2Goal: 3, afterEcpRoi2Goal: 3.2 })])));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual([j.planId, j.listKey, j.returned, j.rowShape], [A, 'present', 2, 'unverified (no answer of this request has been seen)']);
    assert.deepEqual(j.rows[0], {
        modifiedAt: '2026-09-29 10:00:00', modifyTs: String(T1), beforeType: 2, beforeTypeName: 'PurePayROI', afterType: 2, afterTypeName: 'PurePayROI',
        typeChanged: false, beforeRoi2Goal: 2.5, otherFields: [],
    });
    assert.deepEqual(j.rows[1], {
        modifiedAt: '2026-09-30 12:30:00', modifyTs: String(T2), beforeType: 1, beforeTypeName: 'LivePayROI', afterType: 2, afterTypeName: 'PurePayROI',
        typeChanged: true, beforeRoi2Goal: 3, otherFields: ['afterEcpRoi2Goal'],
    });
    assert.deepEqual(j.newest, { modifiedAt: '2026-09-30 12:30:00', beforeTypeName: 'LivePayROI', afterTypeName: 'PurePayROI', beforeRoi2Goal: 3 });
    assert.deepEqual([j.evidence.grade, j.evidence.seenOnTheWire], ['B', false], 'no answer of this request was ever seen');
    assert.deepEqual(ROI2_TYPES, { 0: 'Unknown', 1: 'LivePayROI', 2: 'PurePayROI', 3: 'OverallROI', 4: 'OverallMarketing' });
    assert.deepEqual(READ_FIELDS, ['modifyTs', 'beforeType', 'afterType', 'beforeEcpRoi2Goal']);
});

test('an empty list and a missing list are "no log" — the missing one says so (the page reads it as an empty list); null fields stay unknown', async () => {
    const empty = (await run(['--id', A], fakeTransport(() => answer([])))).json();
    assert.deepEqual([empty.listKey, empty.returned, empty.newest, empty.rows, empty.note, empty.rowShape], ['present', 0, null, [], undefined, undefined]);
    const absent = (await run(['--id', A], fakeTransport(() => answer(undefined)))).json();
    assert.deepEqual([absent.listKey, absent.returned, absent.rows], ['absent', 0, []]);
    assert.match(absent.note, /no optLogs list/);
    assert.equal(logOf({ data: { optLogs: null } }, 'x').listKey, 'absent');
    const bare = entryOf({ modifyTs: T1 }, 'x', 0);
    assert.deepEqual([bare.beforeType, bare.beforeTypeName, bare.afterType, bare.typeChanged, bare.beforeRoi2Goal], [null, null, null, null, null]);
    assert.equal(entryOf(log({ beforeType: 77 }), 'x', 0).beforeTypeName, null, 'an unknown code keeps its number and no name');
    assert.equal(entryOf(log({ modifyTs: '0' + String(T1) }), 'x', 0).modifyTs, String(T1), 'leading zeros are dropped');
    // exactly one entry is the newest one, with the word about its shape
    const one = (await run(['--id', A], fakeTransport(() => answer([log()])))).json();
    assert.deepEqual(one.newest, { modifiedAt: '2026-09-29 10:00:00', beforeTypeName: 'PurePayROI', afterTypeName: 'PurePayROI', beforeRoi2Goal: 2.5 });
    assert.equal(one.rowShape, 'unverified (no answer of this request has been seen)');
    // a type code of 0 is a code (named Unknown); with one of the two types unknown, whether it changed is unknown too
    const zero = entryOf(log({ beforeType: 0, afterType: 0 }), 'x', 0);
    assert.deepEqual([zero.beforeType, zero.beforeTypeName, zero.afterType, zero.afterTypeName, zero.typeChanged], [0, 'Unknown', 0, 'Unknown', false]);
    assert.equal(entryOf(log({ beforeType: 1, afterType: null }), 'x', 0).typeChanged, null);
    assert.equal(entryOf(log({ beforeType: null, afterType: 2 }), 'x', 0).typeChanged, null);
});

test('the time of an entry is Unix seconds from 2001-01-01 to 2100-01-01 UTC, both ends included', () => {
    assert.equal(entryOf(log({ modifyTs: 978307200 }), 'x', 0).modifyTs, '978307200');
    assert.equal(entryOf(log({ modifyTs: '4102444800' }), 'x', 0).modifyTs, '4102444800');
    for (const bad of [978307199, 4102444801, '978307199', '4102444801']) assert.throws(() => entryOf(log({ modifyTs: bad }), 'x', 0), /SCHEMA_MISMATCH.*"modifyTs"/, String(bad));
});

test('--raw gives the entries exactly as sent', async () => {
    const entries = [log({ extra: { nested: true } })];
    const r = await run(['--id', A, '--raw'], fakeTransport(() => answer(entries)));
    assert.deepEqual(r.json().rows, entries);
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never "no change"', async () => {
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data a list': { status_code: 0, message: 'ok', data: [] },
        'optLogs an object': answer({}),
        'optLogs text': answer('none'),
        'entry null': answer([null]),
        'entry a list': answer([[]]),
        'modifyTs missing': answer([{ beforeType: 1 }]),
        'modifyTs in milliseconds': answer([log({ modifyTs: String(T1 * 1000) })]),
        'modifyTs in milliseconds as a number': answer([log({ modifyTs: T1 * 1000 })]),
        'modifyTs after 2100 (12 digits)': answer([log({ modifyTs: '410244480000' })]),
        'modifyTs a date text': answer([log({ modifyTs: '2026-09-29 10:00:00' })]),
        'modifyTs before 2001': answer([log({ modifyTs: 100 })]),
        'modifyTs a fraction': answer([log({ modifyTs: T1 + 0.5 })]),
        'beforeType text': answer([log({ beforeType: '2' })]),
        'afterType a fraction': answer([log({ afterType: 1.5 })]),
        'goal not a number': answer([log({ beforeEcpRoi2Goal: 'abc' })]),
        'goal empty text': answer([log({ beforeEcpRoi2Goal: '' })]),
        'goal an object': answer([log({ beforeEcpRoi2Goal: {} })]),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await run(['--id', A], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
    }
});

test('a refusal is the platform\'s own error; login 77; a wall 76 with one request; usage errors before any transport', async () => {
    const refused = fakeTransport(() => ({ status_code: 40004, message: '计划不存在' }));
    const r = await run(['--id', A], refused);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*40004.*计划不存在/);
    assertClosed(refused);
    assert.equal((await run(['--id', A], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run(['--id', A], wall)).code, 76);
    assert.equal(wall.sent.length, 1);
    for (const argv of [[], ['--id', ''], ['--id', 'x'], ['--id', `${A},1000000000000000002`], ['--id', '0'], ['--id', A, '--aavid', 'x1'], ['--id', A, '--bogus']]) {
        const fake = fakeTransport(() => answer([]));
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
    for (const argv of [[], ['--id', '']]) {
        assert.match((await run(argv, fakeTransport(() => answer([])))).err, /--id is required: the plan whose ROI-goal change log to read/, `${argv.join(' ')}: the missing id is named`);
    }
});

test('over HTTP the same GET goes through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => answer([log()]));
    const r = await httpRun(['qianchuan', 'plan-roi-log', '--id', A, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    assert.equal(new URL(ok.calls[0].url).pathname, PATH);
    assert.equal(new URL(ok.calls[0].url).searchParams.get('AggAID'), A);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'plan-roi-log', '--id', A, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1);
});

test('--help says the evidence grade, the fields the page reads, what is not offered and that the HTTP form is unsampled', async () => {
    const r = await runWith(['qianchuan', 'plan-roi-log', '--help'], null, COMMANDS);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan plan-roi-log — /);
    assert.match(r.out, /EVIDENCE GRADE B/);
    assert.match(r.out, /AggAID/);
    assert.match(r.out, /POST form/);
    assert.match(r.out, /HTTP form has not been sampled/);
});
