import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as auditProgress from '../src/commands/qianchuan/audit-progress.mjs';
import { PATH, READ_FIELDS, progressOf } from '../src/commands/qianchuan/audit-progress.mjs';
import {
    AUDIT_PATHS, CONTENT_AUDIT, CONTENT_AUDIT_WORDS, EXT_URL_AUDIT, EXT_URL_AUDIT_WORDS, NO_PROGRESS_WORDS,
} from '../src/commands/qianchuan/audit-common.mjs';
import { CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, raw, runWith } from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan audit-progress` (QC-05), grade B: GET audit/progress { adId } → data { showExtUrlAuditType, showContentAuditType, startAuditTime, avgWaitTime }, as the
// plan row's 审核进度 popover and the audit drawer read it. No answer has been captured: every answer below is made up in that shape.

const COMMANDS = { qianchuan: { 'audit-progress': auditProgress } };
const A = '1000000000000000001';
const run = (argv, fake) => runWith(['qianchuan', 'audit-progress', ...argv], fake, COMMANDS);
const answer = (data) => ({ status_code: 0, message: 'success', data });

test('the request is the page\'s: GET audit/progress with adId (the plan id) first, then the account; no body', async () => {
    const fake = fakeTransport(() => answer({ showExtUrlAuditType: 0, showContentAuditType: 2 }));
    const r = await run(['--id', A], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(pathOf(req), PATH);
    assert.equal(PATH, '/ad/api/pmc/v1/audit/progress');
    assert.equal(AUDIT_PATHS.progress, PATH);
    assert.deepEqual([...new URL(req.url).searchParams], [['adId', A], ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.equal(req.body, null);
    assertClosed(fake);
});

test('both steps with code, front-end name and the page\'s words; the time and wait as sent; unread keys named', async () => {
    const r = await run(['--id', A], fakeTransport(() => answer({ showExtUrlAuditType: 0, showContentAuditType: 4, startAuditTime: '2026-09-30 10:00:00', avgWaitTime: 35, extraKey: { x: 1 } })));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual(j.productInfo, { title: '商品资质与信息审核', code: 0, name: 'Pass', words: '审核通过' });
    assert.deepEqual(j.planInfo, { title: '计划信息审核', code: 4, name: 'PartPass', words: '部分通过，优化内容可获得更多流量' });
    assert.deepEqual([j.startAuditTime, j.avgWaitTime, j.anyProgress, j.otherFields, j.note], ['2026-09-30 10:00:00', 35, true, ['extraKey'], undefined]);
    assert.match(j.answerShape, /unverified/);
    assert.deepEqual([j.evidence.grade, j.evidence.seenOnTheWire], ['B', false], 'no answer of this request was ever seen');
    assert.equal(j.raw, undefined);
    const withRaw = (await run(['--id', A, '--raw'], fakeTransport(() => answer({ showContentAuditType: 1 })))).json();
    assert.deepEqual(withRaw.raw, answer({ showContentAuditType: 1 }));
    assert.deepEqual(withRaw.planInfo, { title: '计划信息审核', code: 1, name: 'UnPass', words: '审核不通过' });
    assert.deepEqual([withRaw.anyProgress, withRaw.note], [true, undefined], 'one step is progress enough: no "暂无审核进度" note');
});

test('every code of both tables has the page\'s words; an unknown code keeps its number with no name; a missing step is 暂无审核进度, never "passed"', () => {
    for (const code of [0, 1, 2]) {
        const p = progressOf(answer({ showExtUrlAuditType: code }), 'x').productInfo;
        assert.deepEqual([p.code, p.name, p.words], [code, EXT_URL_AUDIT[code], EXT_URL_AUDIT_WORDS[code]]);
    }
    for (const code of [0, 1, 2, 3, 4]) {
        const p = progressOf(answer({ showContentAuditType: code }), 'x').planInfo;
        assert.deepEqual([p.code, p.name, p.words], [code, CONTENT_AUDIT[code], CONTENT_AUDIT_WORDS[code]]);
    }
    assert.deepEqual(CONTENT_AUDIT_WORDS, { 2: '审核中', 4: '部分通过，优化内容可获得更多流量', 0: '审核通过', 1: '审核不通过', 3: '待审核' });
    assert.deepEqual(EXT_URL_AUDIT_WORDS, { 2: '审核中', 0: '审核通过', 1: '审核不通过' });
    const unknown = progressOf(answer({ showExtUrlAuditType: 3, showContentAuditType: 9 }), 'x');
    assert.deepEqual([unknown.productInfo.name, unknown.productInfo.words, unknown.planInfo.name, unknown.planInfo.words], [null, NO_PROGRESS_WORDS, null, NO_PROGRESS_WORDS]);
    const none = progressOf(answer({}), 'x');
    assert.deepEqual([none.productInfo.code, none.productInfo.words, none.planInfo.code, none.anyProgress], [null, '暂无审核进度', null, false]);
    assert.equal(progressOf(answer({ avgWaitTime: '12.5' }), 'x').avgWaitTime, '12.5', 'a number as text is kept as sent');
    assert.equal(progressOf(answer({ startAuditTime: 1790647200 }), 'x').startAuditTime, 1790647200);
    // the time and the wait are shown as sent: a 0 or an empty text is what the platform said, only absent or null is unknown
    assert.deepEqual([progressOf(answer({ startAuditTime: 0, avgWaitTime: 0 }), 'x').startAuditTime, progressOf(answer({ startAuditTime: 0, avgWaitTime: 0 }), 'x').avgWaitTime], [0, 0]);
    assert.equal(progressOf(answer({ startAuditTime: '' }), 'x').startAuditTime, '');
    assert.deepEqual([progressOf(answer({}), 'x').startAuditTime, progressOf(answer({ startAuditTime: null, avgWaitTime: null }), 'x').avgWaitTime], [null, null]);
    assert.deepEqual(READ_FIELDS, ['showExtUrlAuditType', 'showContentAuditType', 'startAuditTime', 'avgWaitTime']);
});

test('an answer with none of the fields says the page would show no progress', async () => {
    const r = await run(['--id', A], fakeTransport(() => answer({})));
    assert.equal(r.code, 0, r.err);
    assert.match(r.json().note, /暂无审核进度/);
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never a progress', async () => {
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data null': answer(null),
        'data a list': answer([]),
        'ext code text': answer({ showExtUrlAuditType: '0' }),
        'content code fraction': answer({ showContentAuditType: 1.5 }),
        'content code boolean': answer({ showContentAuditType: true }),
        'start time an object': answer({ startAuditTime: {} }),
        'start time a boolean': answer({ startAuditTime: false }),
        'wait text': answer({ avgWaitTime: 'soon' }),
        'wait empty text': answer({ avgWaitTime: '' }),
        'wait a list': answer({ avgWaitTime: [] }),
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
    for (const argv of [[], ['--id', ''], ['--id', 'x'], ['--id', `${A},1000000000000000002`], ['--id', A, '--aavid', 'x1'], ['--id', A, '--bogus']]) {
        const fake = fakeTransport(() => answer({}));
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
    for (const argv of [[], ['--id', '']]) {
        assert.match((await run(argv, fakeTransport(() => answer({})))).err, /--id is required: the plan whose review progress to read/, `${argv.join(' ')}: the missing id is named`);
    }
});

test('over HTTP the same GET goes through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => answer({ showContentAuditType: 2 }));
    const r = await httpRun(['qianchuan', 'audit-progress', '--id', A, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    assert.equal(new URL(ok.calls[0].url).pathname, PATH);
    assert.equal(new URL(ok.calls[0].url).searchParams.get('adId'), A);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'audit-progress', '--id', A, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1);
});

test('--help says the two steps, the evidence grade and that the HTTP form is unsampled', async () => {
    const r = await runWith(['qianchuan', 'audit-progress', '--help'], null, COMMANDS);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan audit-progress — /);
    assert.match(r.out, /商品资质与信息审核/);
    assert.match(r.out, /计划信息审核/);
    assert.match(r.out, /EVIDENCE GRADE B/);
    assert.match(r.out, /HTTP form has not been sampled/);
});
