// readPlatform's `verdictInData`: an endpoint whose answer was SEEN to carry no outer code or success flag, only data.success (2026-10-13: the pricing service's
// lowest/discount/get and redline/price/query). Every other caller keeps "an answer with no code or success flag is not success".

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPlatform } from '../src/platform.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';

const site = getSite('ark');
const request = buildRequest({ site, path: 'edith:/pricing/risk/seller/lowest/discount/get', method: 'GET', query: {}, body: undefined, headers: [] });
const answer = (body, status = 200, seen = []) => ({ request: async (_r, opts) => { seen.push(opts); return { sent: true, status, responseURL: request.url, text: typeof body === 'string' ? body : JSON.stringify(body), wire: {} }; } });
const isPlatformError = (e) => e.code === 'PLATFORM_ERROR';

test('data.success true with no outer verdict is an answer only for the caller that says it was seen; the option never reaches the transport', async () => {
    const body = { data: { success: true, totalCount: 0 } };
    await assert.rejects(() => readPlatform(answer(body), request, {}), (e) => isPlatformError(e) && /no code or success flag/.test(e.message));
    const seen = [];
    const out = await readPlatform(answer(body, 200, seen), request, { verdictInData: true, app: 'promotionark' });
    assert.deepEqual([out.data, out.env.ok], [{ success: true, totalCount: 0 }, null]);
    assert.deepEqual(seen[0], { app: 'promotionark' }, '`verdictInData` is for readPlatform, not for the transport');
});

test('with the option, everything but a true data.success is still an error: false, absent, not an object, a list, a login, a risk-control status', async () => {
    const opts = { verdictInData: true };
    for (const body of [{ data: { success: false } }, { data: {} }, { data: null }, { data: [{ success: true }] }, { data: { success: 'true' } }, {}, { data: 'ok' }]) {
        await assert.rejects(() => readPlatform(answer(body), request, opts), isPlatformError, JSON.stringify(body));
    }
    await assert.rejects(() => readPlatform(answer('', 401), request, opts), (e) => e.code === 'SESSION_EXPIRED');
    await assert.rejects(() => readPlatform(answer('', 461), request, opts), (e) => e.code === 'RISK_CONTROL');
});

test('an answer with an outer verdict is read as before, the option or not: success wins, an outer failure stays a failure', async () => {
    const good = { code: 0, success: true, msg: '成功', data: { success: false, x: 1 } };
    for (const opts of [{}, { verdictInData: true }]) {
        const out = await readPlatform(answer(good), request, opts);
        assert.equal(out.env.ok, true);
    }
    const bad = { code: 0, success: false, msg: '不行', data: { success: true } };
    await assert.rejects(() => readPlatform(answer(bad), request, { verdictInData: true }), (e) => isPlatformError(e) && /不行/.test(e.message));
});

test('the stock-out banner\'s shape — {data: {response: {success, code}, total}} with no outer verdict — is an answer with the option and an error without; a false or malformed response stays an error', async () => {
    const banner = { data: { response: { success: true, code: 200 }, total: 0 } };
    await assert.rejects(() => readPlatform(answer(banner), request, {}), (e) => isPlatformError(e) && /no code or success flag/.test(e.message));
    const out = await readPlatform(answer(banner), request, { verdictInData: true });
    assert.deepEqual([out.data.total, out.env.ok, out.env.innerOk], [0, null, true]);
    for (const body of [{ data: { response: { success: false, code: 500 }, total: 3 } }, { data: { response: {}, total: 3 } }, { data: { response: null, total: 3 } }, { data: { response: 'ok', total: 3 } },
        { data: { response: { success: 'true' }, total: 3 } }, { data: { response: [{ success: true }] , total: 3 } }]) {
        await assert.rejects(() => readPlatform(answer(body), request, { verdictInData: true }), isPlatformError, JSON.stringify(body));
    }
    // an outer verdict still wins: a banner shape under an outer failure is a failure
    await assert.rejects(() => readPlatform(answer({ code: 500, success: false, msg: '失败', data: { response: { success: true }, total: 1 } }), request, { verdictInData: true }), (e) => isPlatformError(e) && /失败/.test(e.message));
});

