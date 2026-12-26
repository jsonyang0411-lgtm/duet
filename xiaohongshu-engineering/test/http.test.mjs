import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHttpHeaders, httpResult, HttpTransport } from '../src/http.mjs';
import { DEFAULT_USER_AGENT, normalizeSession, sessionFileContent, sessionFromEnv } from '../src/session.mjs';
import { getProfile, decodeXsCommon } from '../src/sign.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';

const ark = getSite('ark');
const session = normalizeSession({ cookie: 'a1=synthetic; access-token-ark.xiaohongshu.com=AT-x', a1: 'synthetic', b1: 'b1v', b1b1: '1', accessToken: 'AT-x', userAgent: DEFAULT_USER_AGENT });

test('a session needs a cookie; the rest is filled in', () => {
    assert.throws(() => normalizeSession({}), /no cookie/);
    assert.throws(() => normalizeSession({ cookie: '   ' }), /no cookie/);
    const s = normalizeSession({ cookie: 'a1=x' });
    assert.equal(s.platform, 'Mac OS', 'derived from the default UA');
    assert.equal(s.signCount, 0);
    assert.equal(s.b1, null);
});

test('env session is null without XHS_COOKIE, and normalized with it', () => {
    assert.equal(sessionFromEnv({}), null);
    const s = sessionFromEnv({ XHS_COOKIE: 'a1=x', XHS_A1: 'x', XHS_ACCESS_TOKEN: 'AT-y' });
    assert.equal(s.cookie, 'a1=x');
    assert.equal(s.accessToken, 'AT-y');
});

test('the export file warns and nests the session', () => {
    const c = sessionFileContent(session);
    assert.match(c._warning, /keep it out/i);
    assert.equal(c.session.cookie, session.cookie);
});

test('md5 apps are signed locally over HTTP: cookie, X-s/X-t/X-S-Common and Authorization go out', () => {
    const req = buildRequest({ site: ark, path: 'ad:/advertiser/balance' });
    const { headers, signedWith } = buildHttpHeaders(req, session, { profile: getProfile('ads-cf'), now: 1790580560528 });
    assert.equal(headers.cookie, session.cookie);
    assert.equal(headers['x-t'], '1790580560528');
    assert.match(headers['x-s'], /.{40,}/);
    assert.equal(decodeXsCommon(headers['x-s-common']).x3, 'ads-cf');
    assert.equal(headers.authorization, 'AT-x');
    assert.equal(headers.referer, 'https://ark.xiaohongshu.com/');
    assert.equal(headers['sec-fetch-site'], 'same-origin');
    assert.deepEqual(signedWith, { app: 'ads-cf', format: 'md5', signedLocally: true, authorization: true, accessToken: true });
});

test('an XYS app\'s WRITE (its acceptance run, authorized 2026-10-19) is the page\'s request minus only the signature: Authorization goes with it on /api/edith/*, a read does not get it', () => {
    const post = buildRequest({ site: ark, path: 'edith:/product/create_product_drafts', method: 'POST', body: { draft: {} } });
    const profile = getProfile('itemark');
    const read = buildHttpHeaders(post, session, { profile });
    assert.equal('authorization' in read.headers, false, 'a read (or any request not sent as a write) stays as it was validated: cookie only');
    assert.equal(read.signedWith.authorization, undefined);
    const write = buildHttpHeaders(post, session, { profile, asWrite: true });
    assert.equal(write.headers.authorization, 'AT-x');
    assert.deepEqual(['x-s', 'x-t', 'x-s-common'].filter((h) => h in write.headers), [], 'and still no signature header');
    assert.deepEqual(write.signedWith, { app: 'itemark', format: 'xys', signedLocally: false, unsigned: true, needsBrowserForSignature: true, authorization: true });
    // no token in the session, or a path the interceptor does not give one to: nothing to add
    const noToken = buildHttpHeaders(post, { ...session, accessToken: null }, { profile, asWrite: true });
    assert.equal('authorization' in noToken.headers, false);
    assert.equal(noToken.signedWith.authorization, false);
    const other = buildHttpHeaders(buildRequest({ site: ark, path: '/some/other/path', method: 'POST', body: {} }), session, { profile, asWrite: true });
    assert.equal('authorization' in other.headers, false);
    // an md5 write is unchanged: signed locally, Authorization from the signing
    const md5 = buildHttpHeaders(buildRequest({ site: ark, path: 'ad:/campaign/update/status', method: 'POST', body: { actionType: 2, campaignIds: [1] } }), session, { profile: getProfile('ads-cf'), asWrite: true, now: 1790580560528 });
    assert.equal(md5.headers.authorization, 'AT-x');
    assert.equal(md5.signedWith.signedLocally, true);
});

test('XYS apps are sent UNSIGNED over HTTP and say so (x3 needs the page)', () => {
    const req = buildRequest({ site: ark, path: 'edith:/product/seller_item_count', method: 'POST', body: {} });
    const { headers, signedWith } = buildHttpHeaders(req, session, { profile: getProfile('itemark') });
    assert.equal('x-s' in headers, false);
    assert.equal(headers.cookie, session.cookie);
    assert.equal(headers['content-type'], 'application/json;charset=UTF-8');
    assert.deepEqual(signedWith, { app: 'itemark', format: 'xys', signedLocally: false, unsigned: true, needsBrowserForSignature: true });
});

test('--transport http with sign:false sends no signing headers even for md5 apps', () => {
    const req = buildRequest({ site: ark, path: 'ad:/advertiser/balance' });
    const { headers } = buildHttpHeaders(req, session, { profile: getProfile('ads-cf'), sign: false });
    assert.equal('x-s' in headers, false);
    assert.equal(headers.cookie, session.cookie);
});

test('httpResult mirrors the page transport shape and never reports a real send as "not sent"', () => {
    const sent = { cookie: 'x', 'x-s': 's', 'x-t': 't', 'x-s-common': 'c', authorization: 'AT' };
    const ok = httpResult({ requestUrl: 'https://ark.xiaohongshu.com/api/edith/ad/x', sentHeaders: sent, res: { statusCode: 200, headers: { 'content-type': 'application/json' }, body: '{"code":0,"success":true}' }, signedWith: { app: 'ads-cf' } });
    assert.equal(ok.sent, true);
    assert.equal(ok.status, 200);
    assert.equal(ok.responseURL, 'https://ark.xiaohongshu.com/api/edith/ad/x');
    assert.equal(ok.wire.signed, true);
    assert.equal(ok.wire.authorization, true);
    assert.equal(ok.wire.http, true);

    const redirected = httpResult({ requestUrl: 'https://ark.xiaohongshu.com/api/edith/ad/x', sentHeaders: sent, res: { statusCode: 302, headers: { location: 'https://customer.xiaohongshu.com/login?service=x' }, body: '' }, signedWith: {} });
    assert.equal(redirected.responseURL, 'https://customer.xiaohongshu.com/login?service=x');

    const verify = httpResult({ requestUrl: 'https://ark.xiaohongshu.com/x', sentHeaders: sent, res: { statusCode: 461, headers: { verifytype: '124' }, body: '' }, signedWith: {} });
    assert.equal(verify.verify.type, '124');

    const err = httpResult({ requestUrl: 'https://ark.xiaohongshu.com/x', sentHeaders: sent, res: { error: 'ECONNREFUSED' }, signedWith: {} });
    assert.equal(err.sent, true, 'a request that left this process is not "not sent"');
    assert.equal(err.networkError, true);

    const to = httpResult({ requestUrl: 'https://ark.xiaohongshu.com/x', sentHeaders: sent, res: { timedOut: true }, signedWith: {} });
    assert.equal(to.timedOut, true);
});

test('HttpTransport.request sends via the injected sender and returns the shared shape', async () => {
    const calls = [];
    const t = new HttpTransport({
        session,
        send: async (r) => { calls.push(r); return { statusCode: 200, headers: { 'content-type': 'application/json' }, body: '{"code":0,"success":true,"data":{"total":7}}' }; },
    });
    const req = buildRequest({ site: ark, path: 'ad:/advertiser/balance' });
    const r = await t.request(req, { app: 'ads-cf' });
    assert.equal(r.sent, true);
    assert.equal(r.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'GET');
    assert.equal(calls[0].headers['x-s'] !== undefined, true, 'md5 signed locally');
    assert.equal(r.signedWith.signedLocally, true);
});

test('HttpTransport picks the app from the path when the caller omits it (marketing wiring)', async () => {
    const seen = [];
    const t = new HttpTransport({ session, send: async (r) => { seen.push(r); return { statusCode: 200, headers: {}, body: '{"code":0,"success":true,"data":{"activities":[],"total":0}}' }; } });
    // /campaign/ → activityark (md5, signed); no app passed
    await t.request(buildRequest({ site: ark, path: 'edith:/campaign/activity', method: 'POST', body: {} }));
    assert.equal('x-s' in seen[0].headers, true, 'activityark signs md5');
    const { decodeXsCommon } = await import('../src/sign.mjs');
    assert.equal(decodeXsCommon(seen[0].headers['x-s-common']).x3, 'activityark');
    // /coupon/ → promotionark (md5 X-s/X-t/Authorization, no X-S-Common, as its native business requests); no app passed
    await t.request(buildRequest({ site: ark, path: 'edith:/coupon/templates/v2' }));
    assert.equal('x-s' in seen[1].headers, true, 'promotionark signs X-s');
    assert.equal('x-t' in seen[1].headers, true);
    assert.equal('x-s-common' in seen[1].headers, false, 'promotionark business requests carry no X-S-Common');
    assert.equal(seen[1].headers.cookie, session.cookie);
});

test('HttpTransport.request never puts the session on another origin, whatever guard sat above it: nothing is sent', async () => {
    const calls = [];
    const t = new HttpTransport({ session, send: async (r) => { calls.push(r); return { statusCode: 200, headers: {}, body: '{}' }; } });
    for (const url of ['https://other.example/api/edith/ad/advertiser/balance', 'http://ark.xiaohongshu.com/api/edith/ad/advertiser/balance']) {
        await assert.rejects(() => t.request({ method: 'GET', url, headers: [] }), (e) => e.code === 'USAGE' && /not a covered site/.test(e.message), url);
    }
    assert.equal(calls.length, 0, 'the sender was never reached');
});

