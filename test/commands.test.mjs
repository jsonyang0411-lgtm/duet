import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { apiResult } from '../src/commands/api.mjs';
import { blockedBy, bodyKeys, groupCaptured, logoutCallsIn, unblockedWrite, withoutCredentials } from '../src/commands/capture.mjs';
import { SITES } from '../src/sites.mjs';

function io(env = {}) {
    const out = [];
    const err = [];
    return {
        io: { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env },
        out: () => out.join(''),
        err: () => err.join(''),
    };
}

// Nothing here may reach a browser: an unreachable endpoint makes any accidental connection fail loudly.
const OFFLINE = { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' };

test('api without --execute previews and touches no browser', async () => {
    const t = io(OFFLINE);
    const code = await main(['api', '--site', 'qianchuan', '--path', '/ad/api/pmc/v1/list_ads_required', '--body', '{"page":1}'], t.io);
    assert.equal(code, 0);
    const res = JSON.parse(t.out());
    assert.equal(res.executed, false);
    assert.equal(res.request.method, 'POST');
    assert.deepEqual(res.request.body, { page: 1 });
});

test('usage errors exit 2 before anything is sent', async () => {
    for (const argv of [
        ['api', '--path', '/x'],
        ['api', '--site', 'compass'],
        ['api', '--site', 'compass', '--path', '/x', '--bogus'],
        ['api', '--site', 'compass', '--path', '/x', '--query', '{bad'],
        ['sign-check', '--site', 'compass', '--path', '/x', '--method', 'POST', '--body', '{}', '--execute'],
        ['capture', '--site', 'compass', '--with-values'],
        ['nope'],
    ]) {
        const t = io(OFFLINE);
        assert.equal(await main(argv, t.io), 2, argv.join(' '));
    }
});

test('capture refuses a page seen to log the session out, before touching the browser', async () => {
    const t = io(OFFLINE);
    const code = await main(['capture', '--site', 'fxg', '--url', '/ffa/govern-order-report/order_entry'], t.io);
    assert.equal(code, 2);
    assert.match(t.err(), /订单报备.*log the 抖店 session out/);
});

test('an unreachable debugging endpoint is exit 1 with a hint', async () => {
    const t = io(OFFLINE);
    const code = await main(['doctor'], t.io);
    assert.equal(code, 1);
    assert.match(t.err(), /CDP_UNREACHABLE/);
    assert.match(t.err(), /hint: Start Chrome-Debug/);
});

test('api answer: 200 is kept apart from business success, and login words are 77', () => {
    const req = { method: 'GET', url: 'https://compass.jinritemai.com/x' };
    const ok = apiResult(SITES.compass, req, { sent: true, status: 200, text: '{"code":1,"msg":"参数错误"}', responseURL: 'https://compass.jinritemai.com/x', signing: {} });
    assert.equal(ok.exitCode, 0);
    assert.equal(ok.result.envelope.ok, false);
    const login = apiResult(SITES.compass, req, { sent: true, status: 200, text: '{"code":10008,"msg":"用户未登录"}', responseURL: '', signing: {} });
    assert.equal(login.exitCode, 77);
    const wall = apiResult(SITES.compass, req, { sent: true, status: 200, text: '<html></html>', responseURL: 'https://compass.jinritemai.com/login', signing: {} });
    assert.equal(wall.exitCode, 77);
});

test('api answer: a request to a login API that was not redirected is not a login wall', () => {
    // Seen live 2026-09-28: /ecomauth/loginv1/sso_mode answered code 0 and was misreported as SESSION_EXPIRED.
    const req = { method: 'GET', url: 'https://compass.jinritemai.com/ecomauth/loginv1/sso_mode?login_source=compass' };
    const r = apiResult(SITES.compass, req, {
        sent: true, status: 200, text: '{"code":0,"msg":"success","data":{}}',
        responseURL: 'https://compass.jinritemai.com/ecomauth/loginv1/sso_mode?login_source=compass&a_bogus=x', signing: {},
    });
    assert.equal(r.exitCode, 0);
    assert.equal(r.warning, null);
});

test('api answer: a followed redirect to a verification page (a page transport: only responseURL shows it) is a wall — exit 76, not exit 0 with no risk marker (G4-03)', () => {
    const req = { method: 'GET', url: 'https://compass.jinritemai.com/x?a=1' };
    for (const responseURL of ['https://compass.jinritemai.com/captcha/page?x=1', 'https://verify.zijieapi.com/captcha/index.html']) {
        const r = apiResult(SITES.compass, req, { sent: true, status: 200, text: '<html>captcha</html>', responseURL, signing: {} });
        assert.equal(r.exitCode, 76, responseURL);
        assert.equal(r.result.envelope.risk, 'verification', responseURL);
        assert.match(r.warning, /\[RISK_CONTROL\] verification — redirect to a verification page/);
        assert.doesNotMatch(r.warning, /x=1/);
    }
    // the request's own path with the signature parameters appended is not a redirect
    const same = apiResult(SITES.compass, req, { sent: true, status: 200, text: '{"code":0,"msg":"ok","data":{}}', responseURL: 'https://compass.jinritemai.com/x?a=1&a_bogus=zzz', signing: {} });
    assert.equal(same.exitCode, 0);
    assert.equal(same.result.envelope.risk, null);
});

test('api answer: sent without an answer is possibly sent, exit 1; not sent throws', () => {
    const req = { method: 'POST', url: 'https://qianchuan.jinritemai.com/x' };
    const lost = apiResult(SITES.qianchuan, req, { sent: true, timedOut: true, signing: {} });
    assert.equal(lost.exitCode, 1);
    assert.match(lost.warning, /OUTCOME_UNKNOWN/);
    assert.throws(() => apiResult(SITES.qianchuan, req, { sent: false, error: 'bad header' }), /NOT_SENT/);
});

test('capture --block needs --out and matches by substring', async () => {
    assert.equal(blockedBy('https://fxg.jinritemai.com/product/tproduct/modifySku?x=1', ['updateStock', 'modifySku']), 'modifySku');
    assert.equal(blockedBy('https://fxg.jinritemai.com/product/tproduct/list', ['modifySku']), null);
    // A save can send more than the blocked path: every other non-GET request is reported as having gone out.
    assert.equal(unblockedWrite({ method: 'POST', url: 'https://fxg.jinritemai.com/product/tproduct/updateStock' }, ['modifySku']), true);
    assert.equal(unblockedWrite({ method: 'POST', url: 'https://fxg.jinritemai.com/product/tproduct/modifySku' }, ['modifySku']), false);
    assert.equal(unblockedWrite({ method: 'GET', url: 'https://fxg.jinritemai.com/x' }, ['modifySku']), false);
    assert.equal(unblockedWrite({ method: 'POST', url: 'https://fxg.jinritemai.com/x' }, []), false);
    const t = io(OFFLINE);
    assert.equal(await main(['capture', '--site', 'fxg', '--block', 'modifySku'], t.io), 2);
    assert.match(t.err(), /add --out/);
});

test('credential header values never survive capture', () => {
    const h = withoutCredentials({ Cookie: 'sessionid=abc', 'x-secsdk-csrf-token': 'tok', Accept: '*/*' });
    assert.deepEqual(h, { Cookie: '<dropped, 13 chars>', 'x-secsdk-csrf-token': '<dropped, 3 chars>', Accept: '*/*' });
});

test('capture spots logout calls', () => {
    assert.deepEqual(logoutCallsIn([
        { url: 'https://fxg-sso.jinritemai.com/aff/logout/?x=1' },
        { url: 'https://fxg.jinritemai.com/ecomauth/loginv1/logout' },
        { url: 'https://fxg.jinritemai.com/product/tproduct/list' },
        { url: 'https://fxg.jinritemai.com/logoutable/x' },
    ]), ['fxg-sso.jinritemai.com/aff/logout/', 'fxg.jinritemai.com/ecomauth/loginv1/logout']);
});

test('capture keeps names only and groups by endpoint', () => {
    assert.deepEqual(bodyKeys('{"b":1,"a":{"x":2}}'), { kind: 'json', keys: ['a', 'b'] });
    assert.deepEqual(bodyKeys('promotion_ids=3&is_h5=1'), { kind: 'form', keys: ['is_h5', 'promotion_ids'] });
    assert.deepEqual(bodyKeys('hello world'), { kind: 'text', bytes: 11 });
    const g = groupCaptured([
        { method: 'GET', type: 'XHR', url: 'https://compass.jinritemai.com/a?x=1&a_bogus=secret', headers: { Accept: '*/*' }, status: 200 },
        { method: 'GET', type: 'XHR', url: 'https://compass.jinritemai.com/a?y=2', headers: {}, status: 200 },
    ]);
    assert.equal(g.length, 1);
    assert.equal(g[0].count, 2);
    assert.deepEqual(g[0].queryKeys, ['a_bogus', 'x', 'y']);
    assert.ok(!JSON.stringify(g).includes('secret'));
});
