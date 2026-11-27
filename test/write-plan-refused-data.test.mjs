import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OUTCOME } from '../src/outcome.mjs';
import { SITES } from '../src/sites.mjs';
import { finishWrite } from '../src/write-command.mjs';
import { WriteSendError, classifyWriteAnswer, runWritePlan, sendWrite } from '../src/write-plan.mjs';
import { WRITE_REQUEST as REQ, WRITE_URL as URL_, readThrough, scriptedTransport, transportAnswer as ok } from './write-helpers.mjs';

// The base's one addition for heat-start (src/write-plan.mjs): a REFUSED write answer keeps its own `data` member — classifyWriteAnswer's refusal carries it as `data`, and the
// WriteSendError made from that classification as `refusedData`, deep-frozen and NOT enumerable — so that a command can report the platform's per-item words (the per-video
// failedReason of a 素材追投 create). Nothing in the base reads it: these tests pin that it is set for a refusal only, cannot be changed, does not travel with the error when it is
// serialised or spread, never reaches a command's result or stderr through the base, and that every other kind of answer is classified exactly as before. Everything here is made up.

const MARK = 'REFUSED-DATA-MARK-本条不应出现';
const refusal = (data) => ok({ code: 40011, msg: '部分素材无法追投', data });
const classify = (result) => classifyWriteAnswer(result, { siteId: 'fxg', requestUrl: URL_ });

/** The cases of the reference matrix (test/write-plan.test.mjs CLASSIFY) other than a refusal, each with the kind it is classified as and the keys its classification had before. */
const BEFORE = [
    ['a business success', ok({ code: 0, msg: 'ok', data: { a: 1 } }), 'ok', ['kind', 'sent', 'stop', 'message', 'data', 'envelope', 'status']],
    ['never sent', { sent: false, error: 'the request was refused locally' }, 'not-sent', ['kind', 'sent', 'stop', 'message']],
    ['the token step met a wall', { sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 429, headerNames: [] } }, 'not-sent', ['kind', 'sent', 'stop', 'message']],
    ['a network error', { sent: true, networkError: true }, 'unknown', ['kind', 'sent', 'stop', 'message']],
    ['a timeout', { sent: true, timedOut: true }, 'unknown', ['kind', 'sent', 'stop', 'message']],
    ['a body that could not be read', { sent: true, status: 200, incomplete: { reason: 'connection-lost', bytesRead: 3 }, headerNames: [] }, 'unknown', ['kind', 'sent', 'stop', 'message']],
    ['HTTP 429', ok({}, { status: 429 }), 'stopped', ['kind', 'sent', 'stop', 'message']],
    ['the platform saying the login is gone', ok({ code: 10008, msg: '登录信息已失效，请重新登录~', data: { x: MARK } }), 'stopped', ['kind', 'sent', 'stop', 'message']],
    ['an empty 200', ok('', { text: '' }), 'unknown', ['kind', 'sent', 'stop', 'message']],
    ['not JSON', ok('x', { text: '<html>busy</html>' }), 'unknown', ['kind', 'sent', 'stop', 'message']],
    ['HTTP 500 with a business code', ok({ code: 500, msg: 'internal error', data: { x: MARK } }, { status: 500 }), 'unknown', ['kind', 'sent', 'stop', 'message']],
    ['HTTP 404 although the body says success', ok({ code: 0, msg: 'ok', data: {} }, { status: 404 }), 'unknown', ['kind', 'sent', 'stop', 'message']],
    ['JSON without any business code', ok({ data: { x: MARK } }, { text: `{"data":{"x":"${MARK}"}}` }), 'unknown', ['kind', 'sent', 'stop', 'message']],
    ['an answer from another URL', ok({ code: 0, msg: 'ok', data: {} }, { responseURL: 'https://fxg.jinritemai.com/other' }), 'unknown', ['kind', 'sent', 'stop', 'message']],
];

test('a refusal\'s classification carries its own data member (an object, else {}), beside the words and the code it always had', () => {
    const c = classify(refusal({ failedReason: { 7400000000000000501: { reason: '素材已删除' } } }));
    assert.equal(c.kind, 'refused');
    assert.deepEqual(Object.keys(c), ['kind', 'sent', 'stop', 'message', 'platformCode', 'data']);
    assert.equal(c.platformCode, 40011);
    assert.match(c.message, /code 40011 — 部分素材无法追投/);
    assert.deepEqual(c.data, { failedReason: { 7400000000000000501: { reason: '素材已删除' } } });
    for (const data of [undefined, null, [1, 2], 'text', 5]) assert.deepEqual(classify(refusal(data)).data, {}, `data ${JSON.stringify(data)}: no object, so {}`);
    const status = classify(ok({ code: 40301, msg: 'no permission', data: { why: 1 } }, { status: 403 }));
    assert.equal(status.kind, 'refused', 'a 4xx with a business code is a refusal too');
    assert.deepEqual(status.data, { why: 1 });
});

test('every other kind of answer is classified exactly as before: the same kind, the same keys — no `data` where there was none', () => {
    for (const [label, result, kind, keys] of BEFORE) {
        const c = classify(result);
        assert.equal(c.kind, kind, label);
        assert.deepEqual(Object.keys(c), keys, label);
        if (kind !== 'ok') assert.equal(Object.hasOwn(c, 'data'), false, `${label}: no data`);
        assert.doesNotMatch(JSON.stringify(c), new RegExp(MARK), `${label}: the answer's data does not ride along`);
    }
});

test('WriteSendError.refusedData: set for a refusal only, deeply frozen, not enumerable — not in Object.keys, a spread, JSON.stringify or structuredClone of the error', () => {
    const err = new WriteSendError(classify(refusal({ failedReason: { 1: { reason: MARK } }, list: [{ a: 1 }] })));
    assert.equal(err.kind, 'refused');
    assert.deepEqual(err.refusedData, { failedReason: { 1: { reason: MARK } }, list: [{ a: 1 }] });
    const d = Object.getOwnPropertyDescriptor(err, 'refusedData');
    assert.equal(d.enumerable, false);
    assert.equal(d.writable, false);
    assert.equal(d.configurable, false);
    assert.ok(Object.isFrozen(err.refusedData) && Object.isFrozen(err.refusedData.failedReason) && Object.isFrozen(err.refusedData.failedReason[1]) && Object.isFrozen(err.refusedData.list[0]), 'frozen all the way down');
    assert.throws(() => { 'use strict'; err.refusedData.failedReason[1].reason = 'x'; }, TypeError);
    assert.throws(() => { 'use strict'; err.refusedData = {}; }, TypeError);
    assert.ok(!Object.keys(err).includes('refusedData'));
    assert.equal(Object.hasOwn({ ...err }, 'refusedData'), false, 'a spread leaves it out');
    assert.doesNotMatch(JSON.stringify(err), new RegExp(MARK));
    assert.doesNotMatch(JSON.stringify({ ...err, message: err.message }), new RegExp(MARK));
    assert.deepEqual(Object.keys(err).sort(), ['kind', 'name', 'platformCode', 'sent', 'stop'], 'the error\'s own visible fields are what they were');
    // every other kind: no refusedData at all
    for (const [label, result] of BEFORE) {
        const c = classify(result);
        if (c.kind === 'ok') continue;
        assert.equal(Object.hasOwn(new WriteSendError(c), 'refusedData'), false, label);
    }
    assert.equal(Object.hasOwn(new WriteSendError({ kind: 'refused', sent: true, stop: null, message: 'x' }), 'refusedData'), false, 'a refusal classification without data carries none');
});

test('through the base: sendWrite\'s refusal carries refusedData to send(), and none of it reaches the run, the command\'s result JSON or stderr', async () => {
    const t = scriptedTransport([refusal({ failedReason: { 1: { reason: MARK } } }), ok({ code: 0, msg: 'ok', data: {} })]);
    let seen = null;
    const run = await runWritePlan({
        execute: true, plans: [{ id: '1', current: '10', desired: '20' }],
        send: async () => {
            try { return await sendWrite(t, SITES.fxg, REQ); } catch (err) { seen = err; throw err; }
        },
        verify: readThrough(t, (asked) => new Map(asked.map((p) => [p.id, '10']))),
    });
    assert.equal(seen.kind, 'refused');
    assert.equal(seen.refusedData.failedReason[1].reason, MARK, 'the command can read it in send()');
    assert.equal(run.items[0].outcome, OUTCOME.FAILED, 'a refusal stays a refusal');
    const notes = [];
    const out = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run, ctx: { note: (m) => notes.push(m) } });
    assert.equal(out.exitCode, 1);
    assert.doesNotMatch(JSON.stringify(run), new RegExp(MARK), 'not in the run');
    assert.doesNotMatch(JSON.stringify(out.result), new RegExp(MARK), 'not in the result JSON');
    assert.doesNotMatch(notes.join('\n'), new RegExp(MARK), 'not on stderr');
    assert.match(out.result.items[0].detail, /code 40011 — 部分素材无法追投/, 'the refusal\'s words are, as before');
});
