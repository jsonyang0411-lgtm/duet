import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    IDENTITY_SOURCES, VERDICT, compareIdentity, crossSite, expectedFrom, maskId, unverifiedIdentity,
} from '../src/identity.mjs';
import { fakeFetch, run, sessionAt } from './http-helpers.mjs';

// Every id, name and answer here is made up. The shapes follow the answers the sites' own pages got in the
// 2026-09-28 captures (paths and field names only).
const SHOP = '100200300';
const USER = '2000000000000001';
const ADV = '3000000000000002';

const answers = {
    '/shopuser/cb/price/shopInfo': () => ({ st: 0, code: 0, msg: '', data: { shopId: SHOP } }),
    '/ecomauth/loginv1/get_account_info': () => ({ st: 0, code: 0, msg: '', data: { account_id: SHOP, uid: USER, account_name: 'shop-name' } }),
    '/ad/api/v1/account/user/info': () => ({ status_code: 0, message: 'success', data: { shopInfo: { shopId: SHOP, shopName: 'shop-name' }, accountInfo: { advId: ADV, advName: 'adv-name' }, userInfo: { userId: USER } } }),
    '/index/getUser': () => ({ st: 0, code: 0, msg: '', data: { shop_id: SHOP, login_user_id: USER, shop_name: 'shop-name', user_id: '9' } }),
};

const platform = (over = {}) => fakeFetch(({ url }) => {
    const handler = over[url.pathname] ?? answers[url.pathname];
    if (!handler) throw new Error(`unexpected path ${url.pathname}`);
    return handler(url);
});

const allSites = () => sessionAt(['fxg', 'compass', 'qianchuan', 'buyin'], { qianchuan: { aavid: ADV } });
const identityArgs = (file, ...more) => ['session', 'identity', '--transport', 'http', '--session-file', file, ...more];

// ---------------------------------------------------------------------------------------------------------------
// the model
// ---------------------------------------------------------------------------------------------------------------

test('the verdicts: only returned-against-expected verifies; could not check is never a pass', () => {
    const all = ['shopId', 'advertiserId', 'userId'];
    assert.equal(compareIdentity({ shopId: '1' }, {}, all).verdict, VERDICT.OBSERVED, 'answered, nothing expected: observed, not verified');
    assert.equal(compareIdentity({}, {}, all).verdict, VERDICT.UNVERIFIABLE, 'no usable answer');
    assert.deepEqual(compareIdentity({ shopId: '1' }, { shopId: '1' }, all), { verdict: VERDICT.MATCH, compared: ['shopId'], mismatched: [], missing: [] });
    assert.deepEqual(compareIdentity({ shopId: '2' }, { shopId: '1' }, all), { verdict: VERDICT.MISMATCH, compared: ['shopId'], mismatched: ['shopId'], missing: [] });
    // an expected field the answer lacks: unverifiable, even though the other field matched
    assert.deepEqual(compareIdentity({ shopId: '1' }, { shopId: '1', userId: '5' }, all), { verdict: VERDICT.UNVERIFIABLE, compared: ['shopId'], mismatched: [], missing: ['userId'] });
    // a mismatch outranks a missing field
    assert.equal(compareIdentity({ shopId: '2' }, { shopId: '1', userId: '5' }, all).verdict, VERDICT.MISMATCH);
    // expectations this site cannot carry are not held against it
    assert.equal(compareIdentity({ shopId: '1' }, { shopId: '1', advertiserId: '9' }, ['shopId']).verdict, VERDICT.MATCH);
});

test('each site\'s answer is read into shop / advertiser / user ids, and only plain identifiers are kept', () => {
    assert.deepEqual(IDENTITY_SOURCES.fxg.read(answers['/shopuser/cb/price/shopInfo']()).ids, { shopId: SHOP });
    assert.deepEqual(IDENTITY_SOURCES.compass.read(answers['/ecomauth/loginv1/get_account_info']()).ids, { shopId: SHOP, userId: USER });
    assert.deepEqual(IDENTITY_SOURCES.qianchuan.read(answers['/ad/api/v1/account/user/info']()).ids, { shopId: SHOP, advertiserId: ADV, userId: USER });
    assert.deepEqual(IDENTITY_SOURCES.buyin.read(answers['/index/getUser']()).ids, { shopId: SHOP, userId: USER });
    // numbers become strings
    assert.deepEqual(IDENTITY_SOURCES.fxg.read({ data: { shopId: 123456789 } }), { ids: { shopId: '123456789' }, problems: [] });
    // absent is not a problem; a name is not an identifier; a number above 2^53 was rounded by JSON.parse and cannot be compared
    assert.deepEqual(IDENTITY_SOURCES.fxg.read({ data: { shopId: '' } }), { ids: {}, problems: [] });
    assert.deepEqual(IDENTITY_SOURCES.compass.read({ data: null }), { ids: {}, problems: [] });
    assert.deepEqual(IDENTITY_SOURCES.qianchuan.read(undefined), { ids: {}, problems: [] });
    assert.deepEqual(IDENTITY_SOURCES.fxg.read({ data: { shopId: 'my shop' } }), { ids: {}, problems: [{ field: 'shopId', reason: 'not a plain identifier' }] });
    const big = IDENTITY_SOURCES.fxg.read(JSON.parse('{"data":{"shopId":12345678901234567890}}'));
    assert.deepEqual(big.ids, {});
    assert.deepEqual(big.problems.map((p) => p.field), ['shopId']);
    assert.match(big.problems[0].reason, /too large to be read exactly/);
    for (const [id, src] of Object.entries(IDENTITY_SOURCES)) {
        assert.equal(src.http, 'answered', `${id}: answered a request without the page signature in the 2026-09-29 live run (one observation)`);
        assert.match(src.path, /^\//);
    }
});

test('sites of one account agree; a disagreement is reported per field, one site alone is not compared', () => {
    assert.deepEqual(crossSite({ fxg: { shopId: '1' }, compass: { shopId: '1', userId: '7' }, buyin: { shopId: '1', userId: '7' } }), {
        shopId: { sites: ['fxg', 'compass', 'buyin'], agree: true }, userId: { sites: ['compass', 'buyin'], agree: true },
    });
    assert.deepEqual(crossSite({ fxg: { shopId: '1' }, compass: { shopId: '2' } }), { shopId: { sites: ['fxg', 'compass'], agree: false } });
    assert.deepEqual(crossSite({ fxg: { shopId: '1' } }), {});
    assert.deepEqual(crossSite({ fxg: { shopId: '1' }, compass: {} }), {});
});

test('expectations come from flags, then the environment, digits only, and say where each came from', () => {
    assert.deepEqual(expectedFrom({ 'expect-shop-id': '123' }, { DY_EXPECT_SHOP_ID: '999', DY_EXPECT_AAVID: '456' }),
        { expected: { shopId: '123', advertiserId: '456' }, from: { shopId: 'flag', advertiserId: 'env' }, badEnv: [] });
    assert.deepEqual(expectedFrom({}, {}), { expected: {}, from: {}, badEnv: [] });
    // a malformed environment value is reported, not thrown: the caller decides whether it matters for the sites asked
    assert.deepEqual(expectedFrom({}, { DY_EXPECT_AAVID: 'abc' }), { expected: {}, from: {}, badEnv: ['advertiserId'] });
    assert.throws(() => expectedFrom({ 'expect-shop-id': 'my-shop' }, {}), (err) => err.exitCode === 2 && /--expect-shop-id must be digits/.test(err.message) && !/my-shop/.test(err.message));
    assert.equal(maskId('100200300'), '***300');
    assert.equal(maskId('12'), '***');
});

test('an ordinary run states that identity was not checked, and lists a saved aavid as a claim without showing it', () => {
    const b = unverifiedIdentity({ source: 'file', exportedAt: '2026-09-29T01:00:00.000Z', ageMinutes: 30, context: { aavid: ADV, gfversion: '1.0.0.1' } });
    assert.equal(b.verdict, VERDICT.NOT_CHECKED);
    assert.deepEqual(Object.keys(b.claimed), ['advertiserId']);
    assert.match(b.claimed.advertiserId, /not verified/);
    assert.equal(JSON.stringify(b).includes(ADV), false);
    assert.deepEqual(unverifiedIdentity({ source: 'page tab' }).claimed, {});
});

// ---------------------------------------------------------------------------------------------------------------
// the command
// ---------------------------------------------------------------------------------------------------------------

test('session identity: every site answers and the expectation holds → MATCH, read-only, ids shown by their last three characters', async () => {
    const file = allSites();
    const fetch = platform();
    const r = await run(identityArgs(file, '--expect-shop-id', SHOP, '--expect-user-id', USER, '--expect-aavid', ADV), { fetch });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.verdict, VERDICT.MATCH);
    assert.deepEqual(res.expectation.fields, ['shopId', 'advertiserId', 'userId']);
    assert.deepEqual(Object.keys(res.sites), ['fxg', 'compass', 'qianchuan', 'buyin']);
    assert.deepEqual(res.sites.fxg.returned, { shopId: '***300' });
    assert.equal(res.sites.fxg.verdict, VERDICT.MATCH);
    assert.deepEqual(res.sites.qianchuan.compared, ['shopId', 'advertiserId', 'userId']);
    const claim = res.sites.qianchuan.claimed.advertiserId;
    assert.deepEqual([claim.value, claim.from, claim.platformAnswer], ['***002', 'the session (taken from the 千川 tab URL when it was exported)', 'same']);
    assert.match(claim.caveat, /not independent proof/, '"same" is the platform answering for the aavid the request carried, not proof');
    assert.equal(res.sites.qianchuan.claimed.advertiserId.confirmedByPlatform, undefined);
    assert.ok(res.transport.every((t) => !('identity' in t)), 'this command asked the platform, so its transports do not say NOT_CHECKED');
    assert.deepEqual(Object.keys(res.sites.fxg.sessionSource), ['source', 'origin', 'exportedAt', 'ageMinutes']);
    assert.equal(res.sites.fxg.sessionSource.source, 'file', 'how this run loaded it');
    assert.equal(res.sites.fxg.sessionSource.origin, 'chrome-cdp', 'how the content was first obtained');
    assert.deepEqual(res.sites.compass.expected, { shopId: 'given', userId: 'given' }, 'expectations are shown as given, not echoed');
    assert.deepEqual(res.crossSite.shopId, { sites: ['fxg', 'compass', 'qianchuan', 'buyin'], agree: true });
    assert.equal(res.requests, 4);
    for (const id of [SHOP, USER, ADV]) assert.doesNotMatch(r.out + r.err, new RegExp(id), 'a full account, shop or user id never reaches the output');
    // read-only, one GET per site
    assert.deepEqual(fetch.calls.map((c) => c.method), ['GET', 'GET', 'GET', 'GET']);
    assert.deepEqual(fetch.calls.map((c) => new URL(c.url).pathname), ['/shopuser/cb/price/shopInfo', '/ecomauth/loginv1/get_account_info', '/ad/api/v1/account/user/info', '/index/getUser']);
    const qc = new URL(fetch.calls[2].url);
    assert.equal(qc.searchParams.get('aavid'), ADV, 'the 千川 request carries the claimed account');
    assert.equal(new URL(fetch.calls[0].url).searchParams.get('_bid'), 'ecom_market_shop');
});

test('session identity: with nothing expected it observes, and says nothing was verified', async () => {
    const r = await run(identityArgs(allSites()), { fetch: platform() });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.verdict, VERDICT.OBSERVED);
    assert.equal(res.expectation, null);
    assert.ok(Object.values(res.sites).every((s) => s.verdict === VERDICT.OBSERVED && s.compared.length === 0));
    assert.match(res.note, /A saved aavid is a claim/);
});

test('session identity: a shop other than the one expected is MISMATCH, exit 79 (not the login-gone code), and says which field', async () => {
    const r = await run(identityArgs(allSites(), '--expect-shop-id', '999888777'), { fetch: platform() });
    assert.equal(r.code, 79, '77 stays "the login is gone"');
    const res = r.json();
    assert.equal(res.verdict, VERDICT.MISMATCH);
    assert.ok(Object.values(res.sites).every((s) => s.verdict === VERDICT.MISMATCH && s.mismatched.includes('shopId')));
    assert.match(r.err, /\[IDENTITY_MISMATCH\] this login is not the one expected \(fxg: shopId differs from what was expected; compass: shopId/);
    assert.match(r.err, /Do not send business requests with it/);
    assert.doesNotMatch(r.out + r.err, /999888777|100200300/);
});

test('session identity: the sites disagreeing with each other is a mismatch even when nothing was expected', async () => {
    const other = platform({ '/index/getUser': () => ({ st: 0, code: 0, msg: '', data: { shop_id: '555666777', login_user_id: USER } }) });
    const r = await run(identityArgs(allSites()), { fetch: other });
    assert.equal(r.code, 79);
    const res = r.json();
    assert.equal(res.verdict, VERDICT.MISMATCH);
    assert.equal(res.crossSite.shopId.agree, false);
    assert.match(r.err, /the sites disagree on shopId/);
});

test('session identity: an aavid the platform contradicts is a mismatch — a saved aavid is only a claim', async () => {
    const other = platform({ '/ad/api/v1/account/user/info': () => ({ status_code: 0, message: 'success', data: { shopInfo: { shopId: SHOP }, accountInfo: { advId: '4000000000000003' }, userInfo: { userId: USER } } }) });
    const r = await run(identityArgs(allSites(), '--site', 'qianchuan'), { fetch: other });
    assert.equal(r.code, 79);
    const site = r.json().sites.qianchuan;
    assert.equal(site.verdict, VERDICT.MISMATCH);
    assert.equal(site.claimContradicted, true);
    assert.equal(site.claimed.advertiserId.platformAnswer, 'different');
    assert.match(r.err, /qianchuan: the platform returned a different advertiser account than the one claimed/);
    // --aavid overrides the saved claim and is reported as the claim's source
    const ok = await run(identityArgs(allSites(), '--site', 'qianchuan', '--aavid', '4000000000000003'), { fetch: other });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().sites.qianchuan.claimed.advertiserId.from, '--aavid');
    assert.equal(ok.json().sites.qianchuan.claimed.advertiserId.platformAnswer, 'same');
});

test('session identity: a site that gives no usable answer is UNVERIFIABLE (exit 1), never a pass; the others are still reported', async () => {
    const file = allSites();
    // 百应 answers an unsigned request with an empty 200; 罗盘 lacks the fields
    const partly = platform({
        '/index/getUser': () => new Response('', { status: 200 }),
        '/ecomauth/loginv1/get_account_info': () => ({ st: 0, code: 0, msg: '', data: {} }),
    });
    const r = await run(identityArgs(file, '--expect-shop-id', SHOP), { fetch: partly });
    assert.equal(r.code, 1);
    const res = r.json();
    assert.equal(res.verdict, VERDICT.UNVERIFIABLE);
    assert.equal(res.sites.fxg.verdict, VERDICT.MATCH);
    assert.equal(res.sites.qianchuan.verdict, VERDICT.MATCH);
    assert.equal(res.sites.buyin.verdict, VERDICT.UNVERIFIABLE);
    assert.equal(res.sites.buyin.error.code, 'SCHEMA_MISMATCH');
    assert.match(res.sites.buyin.error.message, /empty 200 is how 百应 answers a request without the page signature/);
    assert.deepEqual(res.sites.buyin.missing, ['shopId']);
    assert.equal(res.sites.compass.verdict, VERDICT.UNVERIFIABLE);
    assert.equal(res.sites.compass.error.code, 'NO_IDENTITY_FIELDS');
    assert.match(r.err, /\[IDENTITY_UNVERIFIABLE\].*that is not a pass/);
});

test('session identity: a login problem or a wall stops the run at once — later sites are not asked, earlier answers are kept', async () => {
    const file = allSites();
    // 10008 is 抖店's own "not logged in" code, so the login stop is shown on the first site.
    const fxgGone = platform({ '/shopuser/cb/price/shopInfo': () => ({ code: 10008, msg: '登录信息已失效，请重新登录~' }) });
    const a = await run(identityArgs(file), { fetch: fxgGone });
    assert.equal(a.code, 77);
    assert.match(a.err, /SESSION_EXPIRED/);
    assert.match(a.err, /\[IDENTITY_STOPPED\] the run stopped at fxg; 0 sites answered before that and are reported; compass, qianchuan, buyin were not asked/);
    assert.equal(fxgGone.calls.length, 1, 'stopped at the first site');
    assert.equal(a.json().stopped.site, 'fxg');
    assert.deepEqual(a.json().sites, {});

    // The second site hits a wall: the first site's answer is not thrown away.
    const wall = platform({ '/ecomauth/loginv1/get_account_info': () => new Response('{}', { status: 429 }) });
    const b = await run(identityArgs(file), { fetch: wall });
    assert.equal(b.code, 76);
    assert.match(b.err, /RISK_CONTROL/);
    assert.equal(wall.calls.length, 2, 'fxg answered, compass hit the wall, qianchuan and buyin were not asked');
    const res = b.json();
    assert.equal(res.sites.fxg.verdict, VERDICT.OBSERVED, 'what fxg said is still reported');
    assert.equal(res.stopped.site, 'compass');
    assert.equal(res.stopped.exitCode, 76);
    assert.deepEqual(res.notAsked, ['qianchuan', 'buyin']);
    assert.equal(res.verdict, VERDICT.UNVERIFIABLE);
    assert.equal(res.requests, 2);
});

test('session identity: a mismatch found before a later site stops the run is still reported, with the stop\'s exit code', async () => {
    const file = allSites();
    const wall = platform({ '/ecomauth/loginv1/get_account_info': () => new Response('{}', { status: 429 }) });
    const r = await run(identityArgs(file, '--expect-shop-id', '999888777'), { fetch: wall });
    assert.equal(r.code, 76, 'the wall is the more urgent thing to know');
    assert.equal(r.json().verdict, VERDICT.MISMATCH);
    assert.equal(r.json().sites.fxg.verdict, VERDICT.MISMATCH);
});

test('session identity: an expectation no chosen site can carry, or a name instead of digits, is a usage error before anything is sent', async () => {
    const file = allSites();
    const fetch = fakeFetch(() => { throw new Error('must not send'); });
    const a = await run(identityArgs(file, '--site', 'fxg', '--expect-aavid', ADV), { fetch });
    assert.equal(a.code, 2);
    assert.match(a.err, /--expect-aavid can only be checked on qianchuan; none of the chosen sites carries it/);
    const b = await run(identityArgs(file, '--expect-shop-id', 'my-shop'), { fetch });
    assert.equal(b.code, 2);
    assert.doesNotMatch(b.err, /my-shop/);
    const c = await run(identityArgs(file, '--site', 'haohuo'), { fetch });
    assert.equal(c.code, 2);
    assert.match(c.err, /no identity request is known for haohuo/);
    assert.equal(fetch.calls.length, 0);
});

test('session identity over the page transport names the operator\'s tab as the source and asks the same endpoints', async () => {
    const asked = [];
    const page = () => ({
        kind: 'page', requests: 0,
        async request(req) { this.requests += 1; asked.push(new URL(req.url).pathname); return { sent: true, status: 200, text: JSON.stringify(answers[new URL(req.url).pathname]()), responseURL: req.url, signing: {} }; },
        async evaluate() { return { aavid: ADV, gfversion: '1.0.0.1' }; },
        close() {}, describe() { return { kind: 'page' }; },
    });
    const r = await run(['session', 'identity', '--expect-shop-id', SHOP], { extra: { makeTransport: page } });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.verdict, VERDICT.MATCH);
    assert.equal(res.sites.fxg.sessionSource.source, 'page tab');
    assert.equal(res.sites.qianchuan.claimed.advertiserId.from, 'the open 千川 tab URL');
    assert.equal(asked.length, 4);
});

test('an ordinary HTTP run carries identity NOT_CHECKED in its transport block, and the saved aavid only as a claim', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: ADV } });
    const list = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? new Response(null, { status: 200 })
        : { data: { adInfos: [], adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 10, totalNum: '0' } }, status_code: 0, message: 'success' }));
    const r = await run(['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--transport', 'http', '--session-file', file], { fetch: list });
    assert.equal(r.code, 0, r.err);
    const id = r.json().transport.identity;
    assert.equal(id.verdict, VERDICT.NOT_CHECKED);
    assert.deepEqual([id.sessionSource.kind, id.sessionSource.origin], ['file', 'chrome-cdp']);
    assert.deepEqual(Object.keys(id.claimed), ['advertiserId']);
    assert.match(id.claimed.advertiserId, /not verified/);
    assert.match(id.note, /session identity/);
    assert.doesNotMatch(r.out, new RegExp(ADV));
});

test('session status marks the saved aavid as a claim and identity as not checked', async () => {
    const file = sessionAt(['qianchuan', 'fxg'], { qianchuan: { aavid: ADV } });
    const r = await run(['session', 'status', '--session-file', file]);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.sites.qianchuan.identity, { verdict: 'NOT_CHECKED', claimed: ['advertiserId'] });
    assert.deepEqual(res.sites.fxg.identity, { verdict: 'NOT_CHECKED', claimed: [] });
    assert.match(res.note, /claim, not an identity/);
    assert.doesNotMatch(r.out, new RegExp(ADV));
    fs.rmSync(file, { force: true });
});

test('session identity: an expectation from the environment that no chosen site can carry is left out and said so; as a flag it is refused', async () => {
    const file = allSites();
    const fetch = platform();
    const r = await run(identityArgs(file, '--site', 'fxg'), { fetch, env: { DY_EXPECT_USER_ID: USER } });
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /note: DY_EXPECT_USER_ID is set but does not apply to the chosen sites \(only compass, qianchuan, buyin can check it\); it was not checked/);
    const res = r.json();
    assert.equal(res.verdict, VERDICT.OBSERVED, 'nothing that applied was expected');
    assert.equal(res.expectation, null);
    assert.deepEqual(res.ignoredExpectations, [{ field: 'userId', from: 'DY_EXPECT_USER_ID', reason: 'none of the chosen sites carries it (only compass, qianchuan, buyin do)' }]);
    // an expectation that does apply is still enforced when the same environment is used
    const both = await run(identityArgs(file, '--site', 'fxg,compass'), { fetch: platform(), env: { DY_EXPECT_USER_ID: '5' } });
    assert.equal(both.code, 79);
    // typed as a flag, it is a mistake to refuse
    const flag = await run(identityArgs(file, '--site', 'fxg', '--expect-user-id', USER), { fetch });
    assert.equal(flag.code, 2);
    assert.match(flag.err, /--expect-user-id can only be checked on compass, qianchuan, buyin/);
});

test('session identity: 千川 without an advertiser account cannot be checked, but that does not stop or hide the other sites', async () => {
    const file = sessionAt(['fxg', 'qianchuan']);
    const r = await run(identityArgs(file, '--site', 'fxg,qianchuan'), { fetch: platform() });
    assert.equal(r.code, 1);
    const res = r.json();
    assert.equal(res.sites.fxg.verdict, VERDICT.OBSERVED);
    assert.equal(res.sites.qianchuan.verdict, VERDICT.UNVERIFIABLE);
    assert.equal(res.sites.qianchuan.error.code, 'NO_ADVERTISER_ACCOUNT');
    assert.match(res.sites.qianchuan.error.message, /no advertiser account/);
});

test('session identity: an id the platform sent as a number too large to be exact is reported as unusable, not as "no fields"', async () => {
    // Raw text, so that the number reaches JSON.parse exactly as the platform wrote it.
    const big = platform({ '/shopuser/cb/price/shopInfo': () => new Response('{"st":0,"code":0,"msg":"","data":{"shopId":12345678901234567890}}', { status: 200, headers: { 'content-type': 'application/json' } }) });
    const r = await run(identityArgs(allSites(), '--site', 'fxg'), { fetch: big });
    assert.equal(r.code, 1);
    const site = r.json().sites.fxg;
    assert.equal(site.verdict, VERDICT.UNVERIFIABLE);
    assert.deepEqual(site.unusable.map((p) => p.field), ['shopId']);
    assert.match(site.error.message, /no usable identity field \(shopId: a number too large to be read exactly/);
});

test('the page transport of this command does not print NOT_CHECKED either', async () => {
    const page = () => ({
        kind: 'page', requests: 0,
        async request(req) { this.requests += 1; return { sent: true, status: 200, text: JSON.stringify(answers[new URL(req.url).pathname]()), responseURL: req.url, signing: {} }; },
        async evaluate() { return { aavid: ADV, gfversion: '1.0.0.1' }; },
        close() {},
        describe() { return { kind: 'page', ...(this.identityAsked ? {} : { identity: { verdict: 'NOT_CHECKED' } }) }; },
    });
    const r = await run(['session', 'identity', '--site', 'fxg'], { extra: { makeTransport: page } });
    assert.equal(r.code, 0, r.err);
    assert.equal('identity' in r.json().transport, false);
});

test('an id of zero is an anonymous or unset session, not an identity: it is unusable, and two sites cannot "agree" on it', () => {
    for (const zero of [0, '0', '000']) {
        const r = IDENTITY_SOURCES.fxg.read({ data: { shopId: zero } });
        assert.deepEqual(r.ids, {}, `${JSON.stringify(zero)}`);
        assert.match(r.problems[0].reason, /an id of zero/);
    }
    assert.deepEqual(IDENTITY_SOURCES.fxg.read({ data: { shopId: '10' } }).ids, { shopId: '10' }, 'a zero inside a number is fine');
});

test('a malformed DY_EXPECT_* value matters only if a chosen site could have checked that field', async () => {
    const file = allSites();
    const ok = await run(identityArgs(file, '--site', 'fxg'), { fetch: platform(), env: { DY_EXPECT_AAVID: 'abc' } });
    assert.equal(ok.code, 0, ok.err);
    assert.match(ok.err, /note: DY_EXPECT_AAVID is set but is not digits; none of the chosen sites could have checked it, so it was left out/);
    assert.equal(ok.json().ignoredExpectations[0].field, 'advertiserId');
    const bad = await run(identityArgs(file, '--site', 'qianchuan'), { fetch: platform(), env: { DY_EXPECT_AAVID: 'abc' } });
    assert.equal(bad.code, 2);
    assert.match(bad.err, /DY_EXPECT_AAVID must be digits/);
});

test('the most urgent exit code wins: a mismatch found earlier is not lost to a later login problem, and a wall outranks both', async () => {
    const file = allSites();
    // fxg answers a different shop; compass then says the login is gone (the platform's own words).
    const gone = platform({ '/ecomauth/loginv1/get_account_info': () => ({ st: 1, msg: '用户未登录，请先登录' }) });
    const a = await run(identityArgs(file, '--expect-shop-id', '999888777'), { fetch: gone });
    assert.equal(a.code, 79, 'the wrong-shop finding is not swallowed by the 77 that followed');
    const ra = a.json();
    assert.equal(ra.verdict, VERDICT.MISMATCH);
    assert.equal(ra.stopped.code, 'SESSION_EXPIRED');
    assert.equal(ra.stopped.exitCode, 77, 'the stop is still reported as what it was');
    assert.match(a.err, /\[IDENTITY_MISMATCH\]/);
    assert.match(a.err, /\[IDENTITY_STOPPED\] the run stopped at compass/);
    // with no mismatch before it, the login problem is the exit code
    const b = await run(identityArgs(file), { fetch: platform({ '/ecomauth/loginv1/get_account_info': () => ({ st: 1, msg: '用户未登录，请先登录' }) }) });
    assert.equal(b.code, 77);
    // a wall outranks a mismatch
    const wall = platform({ '/ecomauth/loginv1/get_account_info': () => new Response('{}', { status: 429 }) });
    const c = await run(identityArgs(file, '--expect-shop-id', '999888777'), { fetch: wall });
    assert.equal(c.code, 76);
});

test('a site with no cookies in the session file is UNVERIFIABLE and does not stop the others; the platform saying the login is gone does', async () => {
    const file = sessionAt(['fxg', 'qianchuan'], { qianchuan: { aavid: ADV } });   // no compass, no buyin
    const fetch = platform();
    const r = await run(identityArgs(file, '--site', 'fxg,compass,qianchuan'), { fetch });
    assert.equal(r.code, 1, 'not a pass, and not a "login gone" 77 either: nothing was requested for compass');
    const res = r.json();
    assert.equal(res.stopped, undefined, 'the run went on');
    assert.equal(res.sites.fxg.verdict, VERDICT.OBSERVED);
    assert.equal(res.sites.compass.verdict, VERDICT.UNVERIFIABLE);
    assert.equal(res.sites.compass.error.code, 'NOT_LOGGED_IN');
    assert.equal(res.sites.compass.sessionSource, null);
    assert.equal(res.sites.qianchuan.verdict, VERDICT.OBSERVED, 'asked after compass');
    assert.deepEqual(fetch.calls.map((c) => new URL(c.url).pathname), ['/shopuser/cb/price/shopInfo', '/ad/api/v1/account/user/info']);
});

test('any other failure after something was collected stops the run but keeps what was collected', async () => {
    const answered = { kind: 'page', requests: 0, async request(req) { this.requests += 1; return { sent: true, status: 200, text: JSON.stringify(answers[new URL(req.url).pathname]()), responseURL: req.url, signing: {} }; }, async evaluate() { return {}; }, close() {}, describe() { return { kind: 'page' }; } };
    const { usageError } = await import('../src/errors.mjs');
    const broken = { ...answered, requests: 0, async request() { throw usageError('something the transport refuses'); } };
    let n = 0;
    const r = await run(['session', 'identity', '--site', 'fxg,compass'], { extra: { makeTransport: () => { n += 1; return n === 1 ? { ...answered } : broken; } } });
    assert.equal(r.code, 2);
    const res = r.json();
    assert.equal(res.sites.fxg.verdict, VERDICT.OBSERVED, 'the first site is kept');
    assert.equal(res.stopped.site, 'compass');
    assert.equal(res.stopped.exitCode, 2);
    // with nothing collected yet, the same failure is just the error
    n = 0;
    const first = await run(['session', 'identity', '--site', 'compass'], { extra: { makeTransport: () => broken } });
    assert.equal(first.code, 2);
    assert.equal(first.out, '');
});
