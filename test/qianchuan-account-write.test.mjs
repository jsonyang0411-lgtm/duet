import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { qianchuanContext, qianchuanWriteContext, QIANCHUAN_CSRF_PROBE, accountQuery } from '../src/qianchuan-account.mjs';
import { SITES } from '../src/sites.mjs';
import { planWriteParts, buildPlanWrite } from '../src/commands/qianchuan/plan-common.mjs';

test('write-only context copies the exact native cookie invisibly; read/export context never probes cookies', async () => {
    const probes = [], token = 'TEST-secret';
    const t = { kind: 'page', evaluate: async (expression) => {
        probes.push(expression);
        return expression === QIANCHUAN_CSRF_PROBE ? token : { aavid: '9300000000000001', gfversion: 'test' };
    } };
    await qianchuanContext(t, {});
    assert.deepEqual(probes, [SITES.qianchuan.contextProbe]);
    const account = await qianchuanWriteContext(t, {});
    const parts = planWriteParts(account, '/ad/example', { pkgId: '123' });
    assert.equal(Object.fromEntries(buildPlanWrite(parts).headers)['X-CSRFToken'], token);
    assert.doesNotMatch(JSON.stringify({ account, query: accountQuery(account), parts }), /TEST-secret|csrf/);
    const http = { kind: 'http', storedContext: () => ({ aavid: '123', csrf: token }), evaluate: () => assert.fail('HTTP does not probe page') };
    assert.equal((await qianchuanWriteContext(http, {})).csrf, undefined);
});

test('CSRF probe is origin bound and returns only the named cookie, never the cookie jar', () => {
    const read = (cookie, origin = SITES.qianchuan.origin) => vm.runInNewContext(QIANCHUAN_CSRF_PROBE, { document: { cookie }, location: { origin } });
    assert.equal(read('other=private; fakecsrftoken=bad; csrftoken=TEST%2Dsecret; tail=hidden'), 'TEST-secret');
    assert.equal(read('csrftoken=TEST-secret', 'https://example.com'), null);
    assert.equal(read('csrftoken=bad%'), null);
    assert.equal(read('fakecsrftoken=bad'), null);
});
