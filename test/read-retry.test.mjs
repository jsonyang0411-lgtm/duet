import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError, EXIT, authRequired, riskStop, usageError } from '../src/errors.mjs';
import { readJson } from '../src/read.mjs';
import {
    READ_RETRIES_MAX, READ_RETRY_WAITS_MS, TRANSIENT_PLATFORM_CODES, currentReadRetries, isTransientReadError, readRetryPolicy, retryRead, withReadRetries,
} from '../src/read-retry.mjs';

// The read-retry scope (src/read-retry.mjs): a read that fails with the platform's own stumble is asked again, inside a scope only; a wall, a login, a redirect and an answer of another shape are never asked again;
// a stand-in transport answers from a list. Everything here is made up.

const SITE = { id: 'qianchuan', label: '千川' };
const REQ = { method: 'GET', url: 'https://qianchuan.example.test/api/x' };
/** A transport whose n-th request gets the n-th answer (the last answer repeats); `t.calls` counts the requests. */
const script = (...answers) => {
    const t = { kind: 'page', calls: 0, async request() { const a = answers[Math.min(t.calls, answers.length - 1)]; t.calls += 1; return { sent: true, status: 200, headerNames: [], ...a }; } };
    return t;
};
const OK = { text: '{"code":0,"message":"ok","data":{"n":1}}' };
const policyOf = (retries) => { const waits = []; const told = []; const p = readRetryPolicy({ retries, pause: async (ms) => { waits.push(ms); }, onRetry: (i) => told.push(i) }); return { p, waits, told }; };

test('what is transient: the platform\'s own stumbles — no answer, an unreadable body, HTTP 500 and above, an empty body, the business codes that were SEEN to be its hiccups (-1, 1604, 2001) — and nothing that says what is wrong with us', () => {
    const e = (code, extra = {}, exitCode = EXIT.FAILURE) => new DyError(code, 'x', { exitCode, ...extra });
    assert.deepEqual([...TRANSIENT_PLATFORM_CODES], ['-1', '1604', '2001']);
    for (const yes of [
        e('NO_ANSWER'), e('ANSWER_INCOMPLETE'), e('PLATFORM_ERROR', { platformCode: -1 }), e('PLATFORM_ERROR', { platformCode: 1604 }), e('PLATFORM_ERROR', { platformCode: '2001', platformMessage: '获取绑定抖音号信息失败' }),
        e('HTTP_STATUS', { httpStatus: 500 }), e('HTTP_STATUS', { httpStatus: 515 }), e('SCHEMA_MISMATCH', { emptyBody: true }),
    ]) {
        assert.equal(isTransientReadError(yes), true, yes.code);
    }
    for (const no of [
        e('HTTP_STATUS', { httpStatus: 404 }), e('HTTP_STATUS', { httpStatus: 429 }), e('HTTP_STATUS'), e('SCHEMA_MISMATCH'), e('SCHEMA_MISMATCH', { emptyBody: false }), e('NOT_SENT'), e('UNEXPECTED_REDIRECT'),
        riskStop('wall'), authRequired('SESSION_EXPIRED', 'login'), usageError('usage'), e('IDENTITY_MISMATCH', {}, EXIT.IDENTITY), e('PLATFORM_ERROR', { platformCode: -1 }, EXIT.RISK), e('PLATFORM_ERROR', { platformCode: -1 }, EXIT.AUTH), e('PLATFORM_ERROR', { platformCode: -1 }, EXIT.IDENTITY),
        new TypeError('x'), new Error('x'), null, undefined, 'x',
        // a business error of the platform that is not one of the hiccups seen is an ANSWER (a refusal the flow carries on from, a rule, a limit): not asked again
        e('PLATFORM_ERROR'), e('PLATFORM_ERROR', { platformCode: 40001 }), e('PLATFORM_ERROR', { platformCode: 0 }), e('PLATFORM_ERROR', { platformCode: 1 }), e('PLATFORM_ERROR', { platformCode: 16040 }),
        // … and one worded as a limit or a risk is not asked again whatever its code
        e('PLATFORM_ERROR', { platformCode: -1, platformMessage: '操作频繁，请稍后再试' }), e('PLATFORM_ERROR', { platformCode: -1, platformMessage: '当前操作存在风险，请稍后再试' }),
        e('PLATFORM_ERROR', { platformCode: 2001, platformMessage: 'Too Many Requests' }), e('PLATFORM_ERROR', { platformCode: 1604, platformMessage: '请完成验证' }), e('PLATFORM_ERROR', { platformCode: -1, platformMessage: 'rate limit exceeded' }),
    ]) {
        assert.equal(isTransientReadError(no), false, String(no?.code ?? no));
    }
});

test('a policy: 0 to 5 retries, the waits are 2.5, 5, 7.5, 10 and 12.5 seconds, and no retries is no scope at all', async () => {
    assert.deepEqual([...READ_RETRY_WAITS_MS], [2500, 5000, 7500, 10000, 12500]);
    assert.equal(READ_RETRIES_MAX, 5);
    assert.deepEqual(readRetryPolicy({ retries: 3 }).waitsMs, [2500, 5000, 7500]);
    for (const bad of [-1, 6, 1.5, '2', undefined, NaN]) assert.throws(() => readRetryPolicy({ retries: bad }), RangeError, String(bad));
    assert.equal(currentReadRetries(), null);
    // no retries: fn runs as it would have, with no scope
    const inside = await withReadRetries(readRetryPolicy({ retries: 0 }), async () => currentReadRetries());
    assert.equal(inside, null);
    assert.equal(await withReadRetries(null, async () => currentReadRetries()), null);
    const { p } = policyOf(2);
    assert.equal(await withReadRetries(p, async () => currentReadRetries()), p);
    assert.equal(currentReadRetries(), null, 'the scope ends with the function');
});

test('retryRead: a transient failure is asked again after the wait and the value comes back; the stats and onRetry say what happened', async () => {
    const { p, waits, told } = policyOf(3);
    let n = 0;
    const value = await retryRead(async () => { n += 1; if (n < 3) throw new DyError('HTTP_STATUS', 'x', { httpStatus: 515 }); return 'answer'; }, p, 'the pause read-back');
    assert.equal(value, 'answer');
    assert.equal(n, 3);
    assert.deepEqual(waits, [2500, 5000]);
    assert.deepEqual(told, [
        { what: 'the pause read-back', retry: 1, of: 3, waitMs: 2500, code: 'HTTP_STATUS', httpStatus: 515 }, { what: 'the pause read-back', retry: 2, of: 3, waitMs: 5000, code: 'HTTP_STATUS', httpStatus: 515 },
    ]);
    assert.deepEqual(p.stats, { retried: 2, byCode: { HTTP_STATUS: 2 }, gaveUp: 0 });
});

test('retryRead: after the last retry the LAST error passes on unchanged (gaveUp counts it); an error that is not transient passes at once with no wait', async () => {
    const { p, waits } = policyOf(2);
    let n = 0;
    const last = new DyError('PLATFORM_ERROR', 'last', { platformCode: -1 });
    await assert.rejects(retryRead(async () => { n += 1; throw n < 3 ? new DyError('NO_ANSWER', `n${n}`) : last; }, p), (err) => err === last);
    assert.equal(n, 3, 'one read and two retries');
    assert.deepEqual(waits, [2500, 5000]);
    assert.equal(p.stats.gaveUp, 1);
    const q = policyOf(2);
    let m = 0;
    const wall = riskStop('wall');
    await assert.rejects(retryRead(async () => { m += 1; throw wall; }, q.p), (err) => err === wall);
    assert.equal(m, 1);
    assert.deepEqual(q.waits, []);
    assert.deepEqual(q.p.stats, { retried: 0, byCode: {}, gaveUp: 0 });
    // a note that throws does not stop the read
    const loud = readRetryPolicy({ retries: 1, pause: async () => {}, onRetry: () => { throw new Error('the terminal is gone'); } });
    let k = 0;
    assert.equal(await retryRead(async () => { k += 1; if (k === 1) throw new DyError('NO_ANSWER', 'x'); return 'ok'; }, loud), 'ok');
});

test('readJson inside a scope asks a read that failed with HTTP 515 and an empty body again; outside the scope it is one read, as it always was', async () => {
    const stumble = { status: 515, text: '' };
    const t = script(stumble, OK);
    await assert.rejects(readJson(t, SITE, REQ, { what: 'x' }), (err) => err.code === 'HTTP_STATUS' && err.httpStatus === 515);
    assert.equal(t.calls, 1);
    const { p, waits } = policyOf(2);
    const t2 = script(stumble, OK);
    assert.deepEqual(await withReadRetries(p, () => readJson(t2, SITE, REQ, { what: 'x' })), { code: 0, message: 'ok', data: { n: 1 } });
    assert.equal(t2.calls, 2);
    assert.deepEqual(waits, [2500]);
});

test('readJson inside a scope: an empty 200, a business error such as the name check\'s -1, a lost answer and an unreadable body are asked again; a read that keeps failing ends with its last error, after retries + 1 reads', async () => {
    for (const first of [{ text: '' }, { text: '{"status_code":-1,"message":"Cannot read properties of undefined (reading \'status\')"}' }, { sent: true, timedOut: true, text: '' }, { incomplete: { reason: 'aborted', bytesRead: 3 }, text: '{"a' }]) {
        const { p } = policyOf(2);
        const t = script(first, OK);
        const answer = await withReadRetries(p, () => readJson(t, SITE, REQ, { what: 'x' }));
        assert.equal(answer.data.n, 1, JSON.stringify(first));
        assert.equal(t.calls, 2);
    }
    const { p, waits } = policyOf(2);
    const t = script({ text: '{"code":1604,"message":"failed to get the info"}' });
    await assert.rejects(withReadRetries(p, () => readJson(t, SITE, REQ, { what: 'x' })), (err) => err.code === 'PLATFORM_ERROR' && err.platformCode === 1604);
    assert.equal(t.calls, 3);
    assert.deepEqual(waits, [2500, 5000]);
    assert.deepEqual(p.stats, { retried: 2, byCode: { PLATFORM_ERROR: 2 }, gaveUp: 1 });
});

test('readJson inside a scope never asks again after a wall, a login, a redirect or an answer of another shape: one read each', async () => {
    const cases = [
        [{ status: 429, text: '{"code":0}' }, 76], [{ text: '{"code":200,"message":"请登录"}' }, 77], [{ status: 302, redirect: { location: '/elsewhere', to: null }, text: '' }, 1],
        [{ text: '<html>not json</html>' }, 1], [{ status: 404, text: '{"code":0,"message":"x"}' }, 1],
    ];
    for (const [answer, exitCode] of cases) {
        const { p, waits } = policyOf(3);
        const t = script(answer, OK);
        await assert.rejects(withReadRetries(p, () => readJson(t, SITE, REQ, { what: 'x' })), (err) => err.exitCode === exitCode, JSON.stringify(answer));
        assert.equal(t.calls, 1, JSON.stringify(answer));
        assert.deepEqual(waits, []);
    }
});

test('an empty 200 of 百应 is how it says "no page signature": no repeat cures it, so it is not asked again even inside a scope', async () => {
    const { p, waits } = policyOf(2);
    const t = script({ text: '' }, OK);
    await assert.rejects(withReadRetries(p, () => readJson(t, { id: 'buyin', label: '百应' }, REQ, { what: 'x' })), /SCHEMA_MISMATCH/);
    assert.equal(t.calls, 1);
    assert.deepEqual(waits, []);
});

test('the scope belongs to the flow that opened it: a read made at the same time outside it is not repeated', async () => {
    const { p } = policyOf(2);
    const stumble = { status: 515, text: '' };
    const inside = withReadRetries(p, async () => { const t = script(stumble, OK); await readJson(t, SITE, REQ, { what: 'in' }); return t.calls; });
    const outsideT = script(stumble, OK);
    const outside = readJson(outsideT, SITE, REQ, { what: 'out' }).then(() => 'ok', (err) => err.code);
    assert.equal(await inside, 2);
    assert.equal(await outside, 'HTTP_STATUS');
    assert.equal(outsideT.calls, 1);
});

test('readJson inside a scope: a business error that is not one of the hiccups seen (here 40001, and -1 worded as a limit) is ONE read — an answer, not a stumble — and 1604 and 2001 are asked again', async () => {
    const business = (code, message) => ({ text: JSON.stringify({ code, message }) });
    for (const answer of [business(40001, '名称已存在'), business(-1, '操作频繁，请稍后再试'), business(3, '系统繁忙，请稍后重试')]) {
        const t = script(answer, OK);
        const { p, waits } = policyOf(2);
        await assert.rejects(withReadRetries(p, () => readJson(t, SITE, REQ, { what: 'x' })), (err) => err instanceof DyError && err.code === 'PLATFORM_ERROR');
        assert.equal(t.calls, 1, JSON.stringify(answer));
        assert.deepEqual(waits, []);
    }
    for (const code of [1604, 2001]) {
        const t = script(business(code, '获取绑定抖音号信息失败'), OK);
        const { p, waits } = policyOf(2);
        const value = await withReadRetries(p, () => readJson(t, SITE, REQ, { what: 'x' }));
        assert.equal(value.data.n, 1, String(code));
        assert.deepEqual(waits, [2500]);
    }
});

test('an HTTP 502 whose JSON body carries a SUCCESS code is a transient HTTP_STATUS (the status is kept on the error) and is asked again inside a scope; outside one it is one read and the same error', async () => {
    const stumble = { status: 502, text: '{"code":0,"message":"ok"}' };
    const t = script(stumble, OK);
    const { p, waits } = policyOf(1);
    const value = await withReadRetries(p, () => readJson(t, SITE, REQ, { what: 'x' }));
    assert.equal(value.data.n, 1);
    assert.deepEqual([t.calls, waits], [2, [2500]]);
    const alone = script(stumble, OK);
    await assert.rejects(readJson(alone, SITE, REQ, { what: 'x' }), (err) => err instanceof DyError && err.code === 'HTTP_STATUS' && err.httpStatus === 502);
    assert.equal(alone.calls, 1);
});

test('the hint of an incomplete answer does not say "nothing was retried" inside a scope (the read may have been asked again), and still says it outside one', async () => {
    const cut = { incomplete: { reason: 'body-read-failed' } };
    const inside = script(cut);
    const { p } = policyOf(1);
    const err = await withReadRetries(p, () => readJson(inside, SITE, REQ, { what: 'x' })).catch((e) => e);
    assert.equal(err.code, 'ANSWER_INCOMPLETE');
    assert.doesNotMatch(err.hint, /nothing was retried/);
    assert.match(err.hint, /inside a read-retry scope it was asked again as often as the scope allows/);
    const outside = await readJson(script(cut), SITE, REQ, { what: 'x' }).catch((e) => e);
    assert.match(outside.hint, /Nothing was concluded from this answer and nothing was retried\./);
});
