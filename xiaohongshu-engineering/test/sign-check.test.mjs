// sign-check and what "signed" means on the wire (2026-09-29 review):
//   1. "signed" is relative to the app's profile — promotionark signs X-s/X-t/Authorization and no X-S-Common, so a
//      correctly signed promotionark request must not be reported as unsigned;
//   2. two answers that look alike are not evidence unless the signed one succeeded — two login failures, two
//      risk-control stops or two identical business errors are INCONCLUSIVE, never UNSIGNED_ACCEPTED, and after a login
//      failure or a risk-control stop on the signed request the unsigned one is not even sent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport, httpResult } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import { SIGN_PROFILES, getProfile, signingHeaderNames, wireSigning } from '../src/sign.mjs';
import { PageTransport, describeWire } from '../src/transport.mjs';
import { judgeSignCheck, run } from '../src/commands/sign-check.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const ark = getSite('ark');
const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });
const OK = '{"code":0,"success":true,"msg":"ok","data":{"a":1}}';

// ── 1. "signed" relative to the profile ──

test('the headers an app signs with come from its profile', () => {
    assert.deepEqual(signingHeaderNames(getProfile('ads-cf')), ['x-s', 'x-t', 'x-s-common']);
    assert.deepEqual(signingHeaderNames(getProfile('activityark')), ['x-s', 'x-t', 'x-s-common']);
    assert.deepEqual(signingHeaderNames(getProfile('itemark')), ['x-s', 'x-t', 'x-s-common']);
    assert.deepEqual(signingHeaderNames(getProfile('promotionark')), ['x-s', 'x-t'], 'promotionark sends no X-S-Common');
    assert.deepEqual(signingHeaderNames({ format: 'unsigned' }), []);
    assert.deepEqual(signingHeaderNames(undefined), ['x-s', 'x-t', 'x-s-common'], 'no profile means the default one, as in signHeaders');
});

test('wireSigning: signed only when every header of THAT profile is present; the carried set is reported either way', () => {
    const promo = getProfile('promotionark');
    const ads = getProfile('ads-cf');
    const names = ['X-s', 'X-t', 'Authorization', 'x-b3-traceid'];
    assert.equal(wireSigning(names, promo).signed, true);
    assert.equal(wireSigning(names, ads).signed, false, 'the same headers are not enough for an app that also sends X-S-Common');
    assert.deepEqual(wireSigning(names, promo).signingHeaders, ['x-s', 'x-t', 'authorization']);
    assert.deepEqual(wireSigning(names, promo).expectedSigningHeaders, ['x-s', 'x-t']);
    assert.equal(wireSigning([], promo).signed, false);
    assert.deepEqual(wireSigning([], promo).signingHeaders, []);
    assert.equal(wireSigning(['x-s', 'x-t'], { format: 'unsigned' }).signed, false, 'a profile that signs nothing is never "signed"');
    assert.deepEqual(wireSigning(['X-s', 'X-t'], ads).signingHeaders, ['x-s', 'x-t'], 'a partly signed request shows which headers it did carry');
});

test('describeWire (page transport): signed is relative to the profile', () => {
    const url = 'https://ark.xiaohongshu.com/api/edith/pricing/low/pricing/count';
    const observed = [{ requestId: '1', url, method: 'GET', headerNames: ['X-s', 'X-t', 'Authorization', ':path'] }];
    assert.equal(describeWire(observed, url, 'GET', getProfile('promotionark')).signed, true);
    assert.equal(describeWire(observed, url, 'GET', getProfile('ads-cf')).signed, false);
    assert.equal(describeWire(observed, url, 'GET').signed, false, 'without a profile the default (X-S-Common included) applies');
    const full = [{ requestId: '1', url, method: 'GET', headerNames: ['X-s', 'X-t', 'X-S-Common', 'Authorization'] }];
    assert.equal(describeWire(full, url, 'GET').signed, true);
    assert.deepEqual(describeWire(full, url, 'GET', getProfile('promotionark')).signingHeaders, ['x-s', 'x-t', 'x-s-common', 'authorization']);
});

test('httpResult (HTTP transport): signed is relative to the profile', () => {
    const sent = { cookie: 'x', 'x-s': 's', 'x-t': 't', authorization: 'AT' };
    const answer = { statusCode: 200, headers: {}, body: OK };
    const url = 'https://ark.xiaohongshu.com/api/edith/coupon/templates/v2';
    assert.equal(httpResult({ requestUrl: url, sentHeaders: sent, res: answer, signedWith: {}, profile: getProfile('promotionark') }).wire.signed, true);
    assert.equal(httpResult({ requestUrl: url, sentHeaders: sent, res: answer, signedWith: {}, profile: getProfile('ads-cf') }).wire.signed, false);
    assert.equal(httpResult({ requestUrl: url, sentHeaders: sent, res: answer, signedWith: {} }).wire.signed, false);
});

test('over HTTP every md5 app is reported as signed with exactly its own headers, and an unsigned request as carrying none', async () => {
    const cases = [
        ['edith:/coupon/templates/v2', 'promotionark', ['x-s', 'x-t', 'authorization']],
        ['edith:/pricing/low/pricing/count', 'promotionark', ['x-s', 'x-t', 'authorization']],
        ['edith:/mkt/metric_config_list', 'promotionark', ['x-s', 'x-t', 'authorization']],
        ['edith:/campaign/activity', 'activityark', ['x-s', 'x-t', 'x-s-common', 'authorization']],
        ['ad:/advertiser/balance', 'ads-cf', ['x-s', 'x-t', 'x-s-common', 'authorization']],
        ['edith:/fulfillment/order/page', 'fulfillmentorderark', ['x-s', 'x-t', 'x-s-common', 'authorization']],
    ];
    for (const [path, app, carried] of cases) {
        const t = new HttpTransport({ session, send: async () => ({ statusCode: 200, headers: {}, body: OK }) });
        const req = buildRequest({ site: ark, path, method: 'GET', query: {}, headers: [] });
        const signed = await t.request(req);
        assert.equal(signed.wire.signed, true, `${app} ${path} is correctly signed`);
        assert.deepEqual(signed.wire.signingHeaders, carried, path);
        const bare = await t.request(req, { sign: false });
        assert.equal(bare.wire.signed, false);
        assert.deepEqual(bare.wire.signingHeaders, [], `${path} unsigned carries no signing header`);
    }
});

// ── 2. the verdict ──

const promoWire = { observed: true, signed: true, signingHeaders: ['x-s', 'x-t', 'authorization'], expectedSigningHeaders: ['x-s', 'x-t'], authorization: true };
const bareWire = { observed: true, signed: false, signingHeaders: [], expectedSigningHeaders: ['x-s', 'x-t'], authorization: false };
const ans = (text, wire, status = 200, extra = {}) => ({ sent: true, status, text, wire, ...extra });
const LOGIN_WORDS = '{"code":-1,"success":false,"msg":"请登录"}';
const BIZ_ERROR = '{"code":10002,"success":false,"msg":"列表页未指定查询列"}';

test('promotionark: both answers ok and alike is UNSIGNED_ACCEPTED (it was INCONCLUSIVE while "signed" demanded an X-S-Common)', () => {
    const j = judgeSignCheck(ans(OK, promoWire), ans(OK, bareWire));
    assert.equal(j.verdict, 'UNSIGNED_ACCEPTED');
    assert.equal(j.stop, null);
});

test('two login failures are INCONCLUSIVE, not UNSIGNED_ACCEPTED (HTTP 401, and the platform saying so in words)', () => {
    for (const [a, b] of [
        [ans('', promoWire, 401), ans('', bareWire, 401)],
        [ans(LOGIN_WORDS, promoWire, 401), ans(LOGIN_WORDS, bareWire, 401)],
        [ans(LOGIN_WORDS, promoWire), ans(LOGIN_WORDS, bareWire)],   // login words at HTTP 200
    ]) {
        const j = judgeSignCheck(a, b);
        assert.equal(j.verdict, 'INCONCLUSIVE');
        assert.equal(j.stop, 'login');
        assert.match(j.reason, /login failure/);
    }
});

test('a redirect to a login page is a login failure (the request is passed for the comparison)', () => {
    const request = { url: 'https://ark.xiaohongshu.com/api/edith/coupon/templates/v2' };
    const login = { responseURL: 'https://ark.xiaohongshu.com/login?redirectPath=x' };
    const j = judgeSignCheck(ans('<html>', promoWire, 200, login), ans('<html>', bareWire, 200, login), request);
    assert.equal(j.verdict, 'INCONCLUSIVE');
    assert.equal(j.stop, 'login');
});

test('two risk-control stops are INCONCLUSIVE with stop risk-control; so is a stop on the unsigned request alone', () => {
    for (const status of [461, 471]) {
        const j = judgeSignCheck(ans('{}', promoWire, status, { verify: { type: '124' } }), ans('{}', bareWire, status, { verify: { type: '124' } }));
        assert.equal(j.verdict, 'INCONCLUSIVE', String(status));
        assert.equal(j.stop, 'risk-control');
        assert.match(j.reason, /anti-spam/);
    }
    const onlyUnsigned = judgeSignCheck(ans(OK, promoWire), ans('{}', bareWire, 461, { verify: { type: '124' } }));
    assert.equal(onlyUnsigned.verdict, 'INCONCLUSIVE');
    assert.equal(onlyUnsigned.stop, 'risk-control');
    assert.match(onlyUnsigned.reason, /unsigned request was stopped/);
});

test('two identical business errors, or two answers with no verdict at all, are INCONCLUSIVE (no stop: nobody has to act)', () => {
    for (const body of [BIZ_ERROR, '{}', '{"data":{"a":1}}', 'not json']) {
        const j = judgeSignCheck(ans(body, promoWire), ans(body, bareWire));
        assert.equal(j.verdict, 'INCONCLUSIVE', body);
        assert.equal(j.stop, null);
        assert.match(j.reason, /not answered ok/);
    }
});

test('a login failure on the signed request is INCONCLUSIVE whatever the unsigned request got', () => {
    const j = judgeSignCheck(ans('', promoWire, 401), ans(OK, bareWire));
    assert.equal(j.verdict, 'INCONCLUSIVE');
    assert.equal(j.stop, 'login');
});

test('signed ok but unsigned refused is a real finding: UNSIGNED_DIFFERS, and it is not a session failure', () => {
    for (const bare of [ans('', bareWire, 401), ans(LOGIN_WORDS, bareWire, 401), ans(BIZ_ERROR, bareWire), ans('{"code":0,"success":true,"data":{}}', bareWire)]) {
        const j = judgeSignCheck(ans(OK, promoWire), bare);
        assert.equal(j.verdict, 'UNSIGNED_DIFFERS');
        assert.equal(j.stop, null);
    }
    assert.match(judgeSignCheck(ans(OK, promoWire), ans(LOGIN_WORDS, bareWire, 401)).reason, /HTTP 200 vs 401/);
});

test('the wire is checked against the profile: signed missing a header of its app, unsigned carrying any signing header, an app that signs nothing', () => {
    const activityWire = { observed: true, signed: false, signingHeaders: ['x-s', 'x-t', 'authorization'], expectedSigningHeaders: ['x-s', 'x-t', 'x-s-common'] };
    const missing = judgeSignCheck(ans(OK, activityWire), ans(OK, bareWire));
    assert.equal(missing.verdict, 'INCONCLUSIVE');
    assert.match(missing.reason, /x-s \/ x-t \/ x-s-common/);
    for (const carried of [['x-s', 'x-t'], ['authorization'], ['x-s-common']]) {
        const j = judgeSignCheck(ans(OK, promoWire), ans(OK, { ...bareWire, signingHeaders: carried }));
        assert.equal(j.verdict, 'INCONCLUSIVE', carried.join());
        assert.match(j.reason, /carried signing headers/);
    }
    const nothing = judgeSignCheck(ans(OK, { ...promoWire, signed: false, expectedSigningHeaders: [] }), ans(OK, bareWire));
    assert.equal(nothing.verdict, 'INCONCLUSIVE');
    assert.match(nothing.reason, /sends no signing headers/);
    assert.equal(judgeSignCheck(ans(OK, { observed: false }), ans(OK, bareWire)).verdict, 'INCONCLUSIVE');
});

test('no answer at all is INCONCLUSIVE', () => {
    assert.equal(judgeSignCheck({ sent: true, timedOut: true }, ans(OK, bareWire)).verdict, 'INCONCLUSIVE');
    assert.equal(judgeSignCheck(ans(OK, promoWire), { sent: true, networkError: true }).verdict, 'INCONCLUSIVE');
    assert.equal(judgeSignCheck(ans(OK, promoWire), undefined).verdict, 'INCONCLUSIVE');
});

// ── the command: what is sent, what is not, the exit code ──

function harness(answer) {
    const seen = [];
    const notes = [];
    let built = 0;
    const ctx = {
        env: {},
        note: (m) => notes.push(m),
        transportFactory: () => {
            built += 1;
            return new HttpTransport({
                session,
                send: async (r) => {
                    const names = Object.keys(r.headers);
                    seen.push({ path: new URL(r.url).pathname, signed: names.includes('x-s'), names });
                    const a = answer({ signed: names.includes('x-s'), n: seen.length });
                    if (a.timedOut) return { timedOut: true };
                    return { statusCode: a.status ?? 200, headers: a.headers ?? {}, body: a.body };
                },
            });
        },
    };
    return { ctx, seen, notes, built: () => built };
}

test('sign-check on a promotionark endpoint reaches UNSIGNED_ACCEPTED: two requests, the first signed as its own page signs, the second bare', async () => {
    const { ctx, seen } = harness(() => ({ body: OK }));
    const out = await run({ path: 'edith:/coupon/templates/v2', execute: true }, ctx);
    assert.equal(out.result.verdict, 'UNSIGNED_ACCEPTED');
    assert.equal(out.exitCode, 0);
    assert.equal(seen.length, 2);
    assert.deepEqual(seen[0].names.filter((h) => ['x-s', 'x-t', 'x-s-common', 'authorization'].includes(h)).sort(), ['authorization', 'x-s', 'x-t']);
    assert.deepEqual(seen[1].names.filter((h) => ['x-s', 'x-t', 'x-s-common', 'authorization'].includes(h)), []);
    assert.equal(out.result.signed.wire.signed, true);
});

test('sign-check on an activityark endpoint still expects its X-S-Common', async () => {
    const { ctx, seen } = harness(() => ({ body: OK }));
    const out = await run({ path: 'edith:/campaign/activity', body: '{}', execute: true, 'read-only': true }, ctx);
    assert.equal(out.result.verdict, 'UNSIGNED_ACCEPTED');
    assert.ok(seen[0].names.includes('x-s-common'));
});

test('a login failure on the signed request: the unsigned request is NOT sent, INCONCLUSIVE, exit 77', async () => {
    for (const a of [{ status: 401, body: '' }, { body: LOGIN_WORDS }]) {
        const { ctx, seen, notes } = harness(() => a);
        const out = await run({ path: 'edith:/coupon/templates/v2', execute: true }, ctx);
        assert.equal(seen.length, 1, 'no second request into a session the platform says is gone');
        assert.equal(out.result.verdict, 'INCONCLUSIVE');
        assert.equal(out.result.stop, 'login');
        assert.equal(out.exitCode, 77);
        assert.match(out.result.unsigned.reason, /not sent/);
        assert.ok(notes.some((m) => /SESSION_EXPIRED/.test(m)));
    }
});

test('a risk-control stop on the signed request: the unsigned request is NOT sent, exit 1', async () => {
    const { ctx, seen, notes } = harness(() => ({ status: 461, headers: { verifytype: '124' }, body: '{}' }));
    const out = await run({ path: 'edith:/coupon/templates/v2', execute: true }, ctx);
    assert.equal(seen.length, 1);
    assert.equal(out.result.verdict, 'INCONCLUSIVE');
    assert.equal(out.result.stop, 'risk-control');
    assert.equal(out.exitCode, 1);
    assert.ok(notes.some((m) => /RISK_CONTROL/.test(m)));
});

test('a signed request that got no answer at all: INCONCLUSIVE, and no second request is sent after it', async () => {
    const { ctx, seen } = harness(() => ({ timedOut: true }));
    const out = await run({ path: 'edith:/coupon/templates/v2', execute: true }, ctx);
    assert.equal(seen.length, 1);
    assert.equal(out.result.verdict, 'INCONCLUSIVE');
    assert.equal(out.result.stop, null);
    assert.equal(out.exitCode, 0);
    assert.match(out.result.unsigned.reason, /not sent: the signed request got no answer/);
});

test('a risk-control stop on the unsigned request: exit 1 after two requests', async () => {
    const { ctx, seen } = harness(({ signed }) => (signed ? { body: OK } : { status: 461, headers: { verifytype: '124' }, body: '{}' }));
    const out = await run({ path: 'edith:/coupon/templates/v2', execute: true }, ctx);
    assert.equal(seen.length, 2);
    assert.equal(out.result.stop, 'risk-control');
    assert.equal(out.exitCode, 1);
});

test('the same business error twice: INCONCLUSIVE after two requests, exit 0 (the verdict says it)', async () => {
    const { ctx, seen } = harness(() => ({ body: BIZ_ERROR }));
    const out = await run({ path: 'edith:/coupon/templates/v2', execute: true }, ctx);
    assert.equal(seen.length, 2);
    assert.equal(out.result.verdict, 'INCONCLUSIVE');
    assert.equal(out.result.stop, null);
    assert.equal(out.exitCode, 0);
});

test('signed ok, unsigned answered 401: UNSIGNED_DIFFERS and exit 0, not a login failure', async () => {
    const { ctx, seen } = harness(({ signed }) => (signed ? { body: OK } : { status: 401, body: '' }));
    const out = await run({ path: 'edith:/coupon/templates/v2', execute: true }, ctx);
    assert.equal(seen.length, 2);
    assert.equal(out.result.verdict, 'UNSIGNED_DIFFERS');
    assert.equal(out.exitCode, 0);
});

test('without --execute nothing is built or sent; a non-GET needs --read-only', async () => {
    const h = harness(() => ({ body: OK }));
    const preview = await run({ path: 'edith:/coupon/templates/v2' }, h.ctx);
    assert.equal(preview.result.executed, false);
    assert.equal(h.built(), 0);
    assert.equal(h.seen.length, 0);
    await assert.rejects(() => run({ path: 'edith:/campaign/activity', body: '{}', execute: true }, harness(() => ({ body: OK })).ctx), (e) => e.code === 'USAGE');
});

// ── the read guard: --read-only is the caller's word, not evidence (2026-09-29: POST coupon/templates/v2 CREATES a coupon) ──

// What sign-check would send twice if the guard let it: the create call and the other requests that change or end something.
const NOT_READS = [
    ['POST', 'edith:/coupon/templates/v2', '{"template_name":"x"}'],
    ['DELETE', 'edith:/coupon/templates/c0ffee00c0ffee00c0ffee01', undefined],
    ['PUT', 'edith:/live-flash/group/abc123/active', '{}'],
    ['PATCH', 'edith:/coupon/templates/c0ffee00c0ffee00c0ffee01', '{}'],
    ['POST', 'ad:/r2/ad/create', '{}'],
    ['POST', 'ad:/campaign/update/status', '{"actionType":3,"campaignIds":[1]}'],
    ['POST', 'edith:/campaign/sign_protocol', '{}'],
    ['POST', 'edith:/some/query/nobody/registered', '{}'],   // an unregistered POST: no evidence that it is a read
];

test('sign-check refuses the create-coupon request even with --read-only: exit 2, no transport built, nothing sent', async () => {
    const h = harness(() => ({ body: OK }));
    await assert.rejects(
        () => run({ path: 'edith:/coupon/templates/v2', method: 'POST', body: '{"template_name":"x"}', 'read-only': true, execute: true }, h.ctx),
        (e) => e.code === 'READ_GUARD' && e.exitCode === 2 && /nothing was sent/.test(e.message));
    assert.equal(h.built(), 0, 'not even a transport was made');
    assert.equal(h.seen.length, 0, 'not one request went out — not the signed one, not the unsigned one');
});

test('sign-check refuses every request that is not a read, with --read-only and without, executed or previewed: nothing is built or sent', async () => {
    for (const [method, p, body] of NOT_READS) {
        for (const flags of [{ 'read-only': true, execute: true }, { 'read-only': true }, { execute: true }, {}]) {
            const h = harness(() => ({ body: OK }));
            await assert.rejects(() => run({ path: p, method, body, ...flags }, h.ctx), (e) => e.exitCode === 2 && ['READ_GUARD', 'USAGE'].includes(e.code), `${method} ${p} ${JSON.stringify(flags)}`);
            assert.equal(h.built(), 0, `${method} ${p}`);
            assert.equal(h.seen.length, 0, `${method} ${p}`);
        }
        // with --read-only the reason is the guard, never a pass
        const g = harness(() => ({ body: OK }));
        await assert.rejects(() => run({ path: p, method, body, 'read-only': true, execute: true }, g.ctx), (e) => e.code === 'READ_GUARD', `${method} ${p}`);
    }
});

test('sign-check still sends what is a read twice: a GET, and a registered read POST with --read-only', async () => {
    const get = harness(() => ({ body: OK }));
    const a = await run({ path: 'edith:/coupon/templates/v2', execute: true }, get.ctx);
    assert.equal(get.seen.length, 2);
    assert.equal(a.result.verdict, 'UNSIGNED_ACCEPTED');
    const post = harness(() => ({ body: OK }));
    const b = await run({ path: 'edith:/campaign/activity', body: '{}', 'read-only': true, execute: true }, post.ctx);
    assert.equal(post.seen.length, 2);
    assert.equal(b.result.verdict, 'UNSIGNED_ACCEPTED');
});

test('through the CLI: sign-check on the create-coupon call exits 2 and never connects to the browser', async () => {
    const chrome = await fakeChrome();
    try {
        for (const args of [
            ['--path', 'edith:/coupon/templates/v2', '--method', 'POST', '--body', '{"template_name":"x"}', '--read-only', '--execute'],
            ['--path', 'edith:/coupon/templates/v2', '--body', '{}', '--read-only', '--execute'],
            ['--path', 'edith:/coupon/templates/v2', '--body', '{}', '--read-only'],
            ['--path', 'edith:/coupon/templates/c0ffee00c0ffee00c0ffee01', '--method', 'DELETE', '--read-only', '--execute'],
        ]) {
            const r = await cli(['sign-check', ...args], { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, args.join(' '));
            assert.match(r.stderr, /READ_GUARD/);
            assert.match(r.stderr, /nothing was sent/);
            assert.equal(r.stdout, '', 'a refusal prints no result');
        }
        assert.equal(chrome.count(), 0, 'the debugging port was never touched: no tab, no connection');
    } finally { await chrome.close(); }
});

test('sign-check help says what --read-only does not do', async () => {
    const { help } = await import('../src/commands/sign-check.mjs');
    assert.match(help, /does NOT get a request past the read guard/);
});

test('every profile in SIGN_PROFILES has a defined set of signing headers', () => {
    for (const p of Object.values(SIGN_PROFILES)) {
        const names = signingHeaderNames(p);
        assert.ok(p.format === 'unsigned' ? names.length === 0 : names.includes('x-s') && names.includes('x-t'), p.appId);
    }
});

// ── the page transport itself, driven with a fake DevTools connection ──
// PageTransport.request() signs with the app's profile, sends through the page's XHR and reads the header NAMES back
// from the network events; the wire it reports has to be judged against that same profile.

function pageWith(answer) {
    const handlers = new Map();
    const conn = {
        on(event, fn) { handlers.set(event, fn); return () => handlers.delete(event); },
        async send(method, params) {
            if (method !== 'Runtime.evaluate') return {};
            const expr = params.expression;
            const payload = JSON.parse(expr.slice(expr.indexOf('{"method":'), expr.lastIndexOf(')')));
            handlers.get('Network.requestWillBeSent')?.({ requestId: '1', request: { url: payload.url, method: payload.method, headers: Object.fromEntries(payload.headers) } });
            return { result: { value: { sent: true, status: 200, responseURL: payload.url, contentType: 'application/json', verify: {}, text: answer } } };
        },
        close() {},
    };
    const t = new PageTransport({ site: ark, endpoint: 'http://127.0.0.1:1', openIfMissing: false, note() {} });
    t.conn = conn;
    t.connect = async () => t;
    t.signContext = async () => ({ a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789', platform: 'Mac OS' });
    return t;
}

test('PageTransport.request: the wire it reports is judged against the profile it signed with', async () => {
    const cases = [
        ['edith:/coupon/templates/v2', undefined, ['x-s', 'x-t', 'authorization']],          // promotionark, chosen from the path
        ['edith:/mkt/metric_config_list', undefined, ['x-s', 'x-t', 'authorization']],
        ['edith:/campaign/activity', undefined, ['x-s', 'x-t', 'x-s-common', 'authorization']],   // activityark
        ['ad:/advertiser/balance', undefined, ['x-s', 'x-t', 'x-s-common', 'authorization']],     // 乘风
        ['edith:/coupon/templates/v2', 'promotionark', ['x-s', 'x-t', 'authorization']],          // and when the app is named
    ];
    for (const [path, app, carried] of cases) {
        const t = pageWith(OK);
        const req = buildRequest({ site: ark, path, method: 'GET', query: {}, headers: [] });
        const signed = await t.request(req, { app });
        assert.equal(signed.wire.signed, true, `${path}: a correctly signed request is reported as signed`);
        assert.deepEqual(signed.wire.signingHeaders, carried, path);
        const bare = await t.request(req, { sign: false });
        assert.equal(bare.wire.signed, false);
        assert.deepEqual(bare.wire.signingHeaders, [], `${path}: unsigned means none of them`);
    }
});

test('sign-check through the page transport reaches UNSIGNED_ACCEPTED for promotionark, and INCONCLUSIVE stop=login when the session is gone', async () => {
    const good = await run({ path: 'edith:/coupon/templates/v2', execute: true }, { env: {}, note() {}, transportFactory: () => pageWith(OK) });
    assert.equal(good.result.verdict, 'UNSIGNED_ACCEPTED');
    const gone = await run({ path: 'edith:/coupon/templates/v2', execute: true }, { env: {}, note() {}, transportFactory: () => pageWith(LOGIN_WORDS) });
    assert.equal(gone.result.verdict, 'INCONCLUSIVE');
    assert.equal(gone.result.stop, 'login');
    assert.equal(gone.exitCode, 77);
});
