import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SITE_COMMANDS, main } from '../src/cli.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';
import { makeTransport } from '../src/transports.mjs';
import { accountsBeyondCheck, requestAccounts, requestAavid } from '../src/identity-guard.mjs';
import { stripComments } from './scan-helpers.mjs';
import { fakeFetch, run, sessionAt } from './http-helpers.mjs';

// The identity precheck (docs/IDENTITY-PLAN.md section 9 B). The platform is a stand-in fetch (HTTP path) or a fake
// transport (page path); every id, cookie and answer here is made up.
const SHOP = '9100000000000001';
const OTHER_SHOP = '9100000000000002';
const USER = '9200000000000001';
const OTHER_USER = '9200000000000002';
const AAVID = '9300000000000001';
const OTHER_AAVID = '9300000000000002';

const IDENTITY_PATH = {
    fxg: '/shopuser/cb/price/shopInfo', compass: '/ecomauth/loginv1/get_account_info',
    qianchuan: '/ad/api/v1/account/user/info', buyin: '/index/getUser',
};

/** The identity answer of each site; `advId` echoes the aavid of the request unless overridden. */
const identityAnswer = (site, { shop = SHOP, user = USER, adv, aavid, noUser = false } = {}) => ({
    fxg: { code: 0, msg: '', data: { shopId: shop, isCbConsignSelfOperating: false } },
    compass: { st: 0, msg: '', code: 0, data: { account_id: shop, ...(noUser ? {} : { uid: user }), account_name: 'x' } },
    qianchuan: { status_code: 0, message: 'success', data: { shopInfo: { shopId: shop }, accountInfo: { advId: adv ?? aavid }, userInfo: { userId: user } } },
    buyin: { st: 0, code: 0, msg: '', data: { shop_id: shop, login_user_id: user } },
})[site];

const productsAnswer = (page, total, size) => ({
    st: 0, code: 0, msg: '', total, page, size,
    data: Array.from({ length: Math.max(0, Math.min(size, total - page * size)) }, (_, i) => ({ product_id: `p${page * size + i}`, name: 'n', status: 0, check_status: 3 })),
});

/** A platform that knows the identity endpoints (with the given per-site options) and the 抖店 product list. */
function platform({ total = 2, size = 20, identity = {}, override = {} } = {}) {
    return fakeFetch(({ url }) => {
        for (const [site, p] of Object.entries(IDENTITY_PATH)) {
            if (url.pathname === p) return override[site] ?? identityAnswer(site, { ...(identity[site] ?? {}), aavid: url.searchParams.get('aavid') });
        }
        if (url.pathname === '/product/tproduct/list') return productsAnswer(Number(url.searchParams.get('page')), total, size);
        return { code: 999, msg: `unexpected ${url.pathname}` };
    });
}

const paths = (fetch) => fetch.calls.map((c) => new URL(c.url).pathname);
const httpArgs = (file) => ['--transport', 'http', '--session-file', file];
const noIds = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${SHOP}|${OTHER_SHOP}|${USER}|${OTHER_USER}|${AAVID}|${OTHER_AAVID}`), 'no identifier reaches the terminal');

test('no expectation: nothing is asked, the run is what it was and says NOT_CHECKED', async () => {
    const file = sessionAt(['fxg']);
    const fetch = platform();
    const r = await run(['fxg', 'products', ...httpArgs(file)], { fetch });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(fetch), ['/product/tproduct/list']);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('a MATCH asks once, before the command\'s own request, and the run says what was checked (no values)', async () => {
    const file = sessionAt(['fxg']);
    const fetch = platform();
    const r = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(fetch), [IDENTITY_PATH.fxg, '/product/tproduct/list'], 'the identity request comes first');
    const { transport } = r.json();
    assert.deepEqual(transport.identity, {
        verdict: 'MATCH', checked: ['shopId'], endpoint: `GET ${IDENTITY_PATH.fxg}`, via: 'http',
        note: transport.identity.note,
    });
    assert.equal(transport.platformRequests, 2, 'the identity request is a counted request');
    noIds(r);
});

test('a MISMATCH is exit 79 and the command\'s own request is never sent', async () => {
    const file = sessionAt(['fxg']);
    const fetch = platform({ identity: { fxg: { shop: OTHER_SHOP } } });
    const r = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch });
    assert.equal(r.code, 79);
    assert.match(r.err, /\[IDENTITY_MISMATCH\] this login is not the one expected \(fxg: shopId differs from what was expected\); the request itself was not sent/);
    assert.match(r.err, /had sent 1 platform request/);
    assert.match(r.err, /session identity --site fxg --transport http --session-file/, 'the hint asks over the transport this run used');
    assert.deepEqual(paths(fetch), [IDENTITY_PATH.fxg]);
    noIds(r);
});

test('an expectation that cannot be checked is exit 1 and nothing but the identity request goes out — never a pass', async () => {
    const file = sessionAt(['fxg', 'compass']);
    const cases = [
        ['a business error in the identity answer', 'fxg', { code: 40001, msg: 'no' }, ['--expect-shop-id', SHOP]],
        ['an answer without the identity field', 'fxg', { code: 0, msg: '', data: {} }, ['--expect-shop-id', SHOP]],
        ['a field that was expected but is not in the answer', 'compass', identityAnswer('compass', { noUser: true }), ['--expect-user-id', USER]],
    ];
    for (const [label, site, answer, flags] of cases) {
        const fetch = platform({ override: { [site]: answer } });
        const argv = site === 'fxg' ? ['fxg', 'products'] : ['api', '--site', 'compass', '--path', '/compass_api/x', '--execute'];
        const r = await run([...argv, ...httpArgs(file), ...flags], { fetch });
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[IDENTITY_UNVERIFIABLE\] the expected identity could not be checked on/, label);
        assert.match(r.err, /the request itself was not sent/, label);
        assert.deepEqual(paths(fetch), [IDENTITY_PATH[site]], label);
        noIds(r);
    }
    // No body at all (an unsigned 百应-style empty 200) and a connection that cannot be made are not passes either.
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const a = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: empty });
    assert.equal(a.code, 1);
    assert.match(a.err, /IDENTITY_UNVERIFIABLE.*SCHEMA_MISMATCH/);
    assert.equal(empty.calls.length, 1, 'no retry');
    const refused = fakeFetch(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });
    const b = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: refused });
    assert.equal(b.code, 1);
    assert.match(b.err, /IDENTITY_UNVERIFIABLE.*NOT_SENT/);
});

test('a wall (76) and a login that is gone (77) stop the run at the identity request, as they always do', async () => {
    const file = sessionAt(['fxg']);
    const wall = fakeFetch(() => new Response('{}', { status: 429 }));
    const a = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: wall });
    assert.equal(a.code, 76);
    assert.match(a.err, /RISK_CONTROL/);
    assert.equal(wall.calls.length, 1);
    const gone = fakeFetch(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' }));
    const b = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: gone });
    assert.equal(b.code, 77);
    assert.match(b.err, /SESSION_EXPIRED/);
    assert.equal(gone.calls.length, 1);
});

test('flags: one this site cannot check, or a malformed one, is a usage error before anything is sent', async () => {
    const file = sessionAt(['fxg']);
    const fetch = platform();
    const a = await run(['fxg', 'products', ...httpArgs(file), '--expect-user-id', USER], { fetch });
    assert.equal(a.code, 2);
    assert.match(a.err, /--expect-user-id cannot be checked on fxg \(only compass, qianchuan, buyin can\)/);
    const b = await run(['fxg', 'products', ...httpArgs(file), '--expect-aavid', AAVID], { fetch });
    assert.equal(b.code, 2);
    const c = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', 'my-shop'], { fetch });
    assert.equal(c.code, 2);
    assert.match(c.err, /--expect-shop-id must be digits/);
    assert.equal(fetch.calls.length, 0);
});

test('environment: DY_EXPECT_* applies when this site can check it, is left out (and said so) when it cannot, flags win', async () => {
    const file = sessionAt(['fxg']);
    // A variable this site cannot check does not stop a run that set it for every run: the command runs unchecked.
    const f1 = platform();
    const a = await run(['fxg', 'products', ...httpArgs(file)], { fetch: f1, env: { DY_EXPECT_USER_ID: USER } });
    assert.equal(a.code, 0, a.err);
    assert.match(a.err, /DY_EXPECT_USER_ID is set but fxg cannot check it/);
    assert.deepEqual(paths(f1), ['/product/tproduct/list']);
    assert.equal(a.json().transport.identity.verdict, 'NOT_CHECKED');
    // One it can check is a check.
    const f2 = platform();
    const b = await run(['fxg', 'products', ...httpArgs(file)], { fetch: f2, env: { DY_EXPECT_SHOP_ID: SHOP } });
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(paths(f2), [IDENTITY_PATH.fxg, '/product/tproduct/list']);
    // The flag wins over the variable.
    const f3 = platform();
    const c = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', OTHER_SHOP], { fetch: f3, env: { DY_EXPECT_SHOP_ID: SHOP } });
    assert.equal(c.code, 79);
    assert.deepEqual(paths(f3), [IDENTITY_PATH.fxg]);
    // A malformed variable matters only where the site could have checked that field.
    const f4 = platform();
    const d = await run(['fxg', 'products', ...httpArgs(file)], { fetch: f4, env: { DY_EXPECT_SHOP_ID: 'x' } });
    assert.equal(d.code, 2);
    assert.match(d.err, /DY_EXPECT_SHOP_ID is set but is empty or not digits/);
    const e = await run(['fxg', 'products', ...httpArgs(file)], { fetch: f4, env: { DY_EXPECT_AAVID: 'x' } });
    assert.equal(e.code, 0, e.err);
    assert.match(e.err, /DY_EXPECT_AAVID is set but is empty or not digits; fxg cannot check it/);
    // Set but EMPTY is not "no expectation": DY_EXPECT_SHOP_ID="$SHOP" with $SHOP unset must not switch the check off.
    const f5 = platform();
    const empty = await run(['fxg', 'products', ...httpArgs(file)], { fetch: f5, env: { DY_EXPECT_SHOP_ID: '' } });
    assert.equal(empty.code, 2);
    assert.match(empty.err, /DY_EXPECT_SHOP_ID is set but is empty or not digits/);
    assert.equal(f5.calls.length, 0, 'nothing was sent');
    const emptyOther = await run(['fxg', 'products', ...httpArgs(file)], { fetch: f5, env: { DY_EXPECT_USER_ID: '' } });
    assert.equal(emptyOther.code, 0, 'an empty variable this site cannot check is left out, like a filled one');
    assert.match(emptyOther.err, /DY_EXPECT_USER_ID is set but is empty or not digits; fxg cannot check it/);
});

test('a paging run asks who the session is once, not once per page', async () => {
    const file = sessionAt(['fxg']);
    const fetch = platform({ total: 5, size: 2 });
    const r = await run(['fxg', 'products', ...httpArgs(file), '--page-size', '2', '--expect-shop-id', SHOP], { fetch });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(fetch), [IDENTITY_PATH.fxg, '/product/tproduct/list', '/product/tproduct/list', '/product/tproduct/list']);
    assert.equal(r.json().transport.platformRequests, 4);
});

test('the request ledger labels the identity request; counting lines without an event gives the run\'s request count', async () => {
    const file = sessionAt(['fxg']);
    const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-guard-')), 'requests.jsonl');
    const r = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: platform(), env: { DY_REQUEST_LOG: log } });
    assert.equal(r.code, 0, r.err);
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => !l.event);
    // The ledger records origin + path (never the query string).
    assert.deepEqual(lines.map((l) => [new URL(l.path).pathname, l.purpose]), [[IDENTITY_PATH.fxg, 'identity-precheck'], ['/product/tproduct/list', 'request']]);
    assert.ok(lines.every((l) => !l.path.includes('?')));
    assert.equal(lines.length, r.json().transport.platformRequests);
});

test('api --execute: the same check, and the request goes only after it; a preview validates the flags and sends nothing', async () => {
    const file = sessionAt(['fxg']);
    const ok = platform();
    const a = await run(['api', '--site', 'fxg', '--path', '/product/tproduct/list', '--execute', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: ok });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(paths(ok), [IDENTITY_PATH.fxg, '/product/tproduct/list']);
    assert.equal(a.json().transport.identity.verdict, 'MATCH');
    const bad = platform({ identity: { fxg: { shop: OTHER_SHOP } } });
    const b = await run(['api', '--site', 'fxg', '--path', '/product/tproduct/list', '--execute', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: bad });
    assert.equal(b.code, 79);
    assert.deepEqual(paths(bad), [IDENTITY_PATH.fxg]);
    const none = platform();
    const p = await run(['api', '--site', 'fxg', '--path', '/product/tproduct/list', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: none });
    assert.equal(p.code, 0, p.err);
    assert.equal(none.calls.length, 0);
    assert.deepEqual(p.json().identityPrecheck.fields, ['shopId']);
    noIds(p);
    const wrong = await run(['api', '--site', 'fxg', '--path', '/x', ...httpArgs(file), '--expect-user-id', USER], { fetch: none });
    assert.equal(wrong.code, 2, 'a preview refuses what the real run would refuse');
});

test('compass and buyin: the user id is checked where the site carries it', async () => {
    const file = sessionAt(['compass', 'buyin']);
    for (const site of ['compass', 'buyin']) {
        const match = platform();
        const a = await run(['api', '--site', site, '--path', `/${site}_probe`, '--execute', ...httpArgs(file), '--expect-user-id', USER, '--expect-shop-id', SHOP], { fetch: match });
        assert.equal(a.code, 0, `${site}: ${a.err}`);
        assert.deepEqual(a.json().transport.identity.checked.sort(), ['shopId', 'userId']);
        assert.deepEqual(paths(match), [IDENTITY_PATH[site], `/${site}_probe`]);
        const other = platform({ identity: { [site]: { user: OTHER_USER } } });
        const b = await run(['api', '--site', site, '--path', `/${site}_probe`, '--execute', ...httpArgs(file), '--expect-user-id', USER], { fetch: other });
        assert.equal(b.code, 79, site);
        assert.match(b.err, new RegExp(`${site}: userId differs`));
        assert.deepEqual(paths(other), [IDENTITY_PATH[site]]);
        noIds(b);
    }
});

test('千川: the identity request carries the claimed aavid; the shop id is the independent part, an aavid alone is an echo and says so', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: '1.0.0.1' } });
    // (the request names the account it acts as, in its body — which `api` does not print: under an identity check a 千川 request that names none is refused, see the test of accountsBeyondCheck)
    const base = ['api', '--site', 'qianchuan', '--path', '/ad/probe', '--body', JSON.stringify({ aavid: AAVID }), '--execute', ...httpArgs(file)];
    const f1 = platform();
    const a = await run([...base, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], { fetch: f1 });
    assert.equal(a.code, 0, a.err);
    const first = new URL(f1.calls[0].url);
    assert.equal(first.pathname, IDENTITY_PATH.qianchuan);
    assert.equal(first.searchParams.get('aavid'), AAVID);
    assert.equal(first.searchParams.get('gfversion'), '1.0.0.1');
    assert.deepEqual(a.json().transport.identity.checked.sort(), ['advertiserId', 'shopId']);
    assert.equal(a.json().transport.identity.caveat, undefined, 'with the shop id it is independent');
    // The aavid alone: MATCH, but it is an echo of what the request carried.
    const f2 = platform();
    const b = await run([...base, '--expect-aavid', AAVID], { fetch: f2 });
    assert.equal(b.code, 0, b.err);
    assert.match(b.err, /--expect-aavid alone is compared with the aavid this request carried/);
    assert.match(b.json().transport.identity.caveat, /an echo/);
    // Another aavid expected than the one the session acts as: the echo differs.
    const f3 = platform();
    const c = await run([...base, '--expect-aavid', OTHER_AAVID], { fetch: f3 });
    assert.equal(c.code, 79);
    assert.match(c.err, /qianchuan: advertiserId differs/);
    assert.deepEqual(paths(f3), [IDENTITY_PATH.qianchuan]);
    // The shop differs.
    const f4 = platform({ identity: { qianchuan: { shop: OTHER_SHOP } } });
    const d = await run([...base, '--expect-shop-id', SHOP], { fetch: f4 });
    assert.equal(d.code, 79);
    assert.deepEqual(paths(f4), [IDENTITY_PATH.qianchuan]);
    // The platform answering for another advertiser than the one acted as is a mismatch by itself.
    const f5 = platform({ identity: { qianchuan: { adv: OTHER_AAVID } } });
    const e = await run([...base, '--expect-shop-id', SHOP], { fetch: f5 });
    assert.equal(e.code, 79);
    assert.match(e.err, /another advertiser account than the aavid this run acted as/);
    assert.deepEqual(paths(f5), [IDENTITY_PATH.qianchuan]);
    for (const r of [a, b, c, d, e]) noIds(r);
});

test('千川 with no advertiser account to ask about is the usage error the command itself would give; nothing is sent', async () => {
    const file = sessionAt(['qianchuan']);
    const fetch = platform();
    const r = await run(['api', '--site', 'qianchuan', '--path', '/ad/probe', '--execute', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch });
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account/);
    assert.equal(fetch.calls.length, 0);
});

test('session identity is not checked twice: it is the identity request, one GET per site, with or without --expect-*', async () => {
    const file = sessionAt(['fxg']);
    const fetch = platform();
    const r = await run(['session', 'identity', '--site', 'fxg', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(fetch), [IDENTITY_PATH.fxg]);
    assert.equal(r.json().verdict, 'MATCH');
});

// The page path: a fake transport that answers canned JSON and counts close().
function fakePage(handler, pageContext = {}) {
    const sent = [];
    let closed = 0;
    return {
        sent, closes: () => closed,
        make: () => ({
            async request(req, o) {
                sent.push({ path: new URL(req.url).pathname, purpose: o?.purpose ?? 'request' });
                return { sent: true, status: 200, text: JSON.stringify(handler(new URL(req.url))), responseURL: req.url, signing: {} };
            },
            async evaluate() { return pageContext; },
            close() { closed += 1; },
        }),
    };
}
// The debugging port is closed in every page-path test: a regression that bypasses the injected transport must fail here,
// not reach the operator's Chrome-Debug on 127.0.0.1:9222.
const DEAD = 'http://127.0.0.1:9';
async function runPage(argv, fake, env = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: DEAD, ...env }, makeTransport: fake.make });
    return { code, out: out.join(''), err: err.join('') };
}
const pageHandler = (shop) => (url) => (url.pathname === IDENTITY_PATH.fxg ? identityAnswer('fxg', { shop }) : productsAnswer(0, 1, 20));

test('page transport: the identity request is labelled, comes first, and a MISMATCH closes the transport before the command can send', async () => {
    const ok = fakePage(pageHandler(SHOP));
    const a = await runPage(['fxg', 'products', '--expect-shop-id', SHOP], ok);
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.sent, [{ path: IDENTITY_PATH.fxg, purpose: 'identity-precheck' }, { path: '/product/tproduct/list', purpose: 'request' }]);
    const bad = fakePage(pageHandler(OTHER_SHOP));
    const b = await runPage(['fxg', 'products', '--expect-shop-id', SHOP], bad);
    assert.equal(b.code, 79);
    assert.deepEqual(bad.sent.map((s) => s.path), [IDENTITY_PATH.fxg]);
    assert.equal(bad.closes(), 1, 'the transport is closed before the error leaves makeTransport');
});


// ---- gaps found by the independent review of the first version ---------------------------------------------------

/** A platform where aavid AAVID belongs to SHOP and every other aavid to OTHER_SHOP (千川 answers per the aavid it is asked about). */
function twoAccounts() {
    return fakeFetch(({ url }) => {
        if (url.pathname === IDENTITY_PATH.qianchuan) {
            const aavid = url.searchParams.get('aavid');
            return identityAnswer('qianchuan', { shop: aavid === AAVID ? SHOP : OTHER_SHOP, aavid });
        }
        return { status_code: 0, message: 'success', data: {} };
    });
}

test('api on 千川: the check asks about the aavid the REQUEST carries (query, JSON body, form body), not the one the session holds', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: '1.0.0.1' } });
    const base = ['api', '--site', 'qianchuan', '--path', '/ad/probe', '--execute', ...httpArgs(file)];
    const identityAavid = (fetch) => new URL(fetch.calls[0].url).searchParams.get('aavid');
    // The session holds AAVID (SHOP); the request acts as OTHER_AAVID (another shop).
    const f1 = twoAccounts();
    const a = await run([...base, '--query', JSON.stringify({ aavid: OTHER_AAVID }), '--expect-shop-id', SHOP], { fetch: f1 });
    assert.equal(a.code, 79, a.err);
    assert.equal(identityAavid(f1), OTHER_AAVID, 'the identity request carries the account the request acts as');
    assert.deepEqual(paths(f1), [IDENTITY_PATH.qianchuan], 'the request itself is not sent');
    // The shop of THAT account is the right expectation, and then the request goes.
    const f2 = twoAccounts();
    const b = await run([...base, '--query', JSON.stringify({ aavid: OTHER_AAVID }), '--expect-shop-id', OTHER_SHOP], { fetch: f2 });
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(paths(f2), [IDENTITY_PATH.qianchuan, '/ad/probe']);
    // The same in a JSON body (a 19-digit id is read from the text, not from a rounded number) and in a form body.
    const f3 = twoAccounts();
    const c = await run([...base, '--body', `{"aavid":${OTHER_AAVID},"x":1}`, '--expect-shop-id', SHOP], { fetch: f3 });
    assert.equal(c.code, 79, c.err);
    assert.equal(identityAavid(f3), OTHER_AAVID);
    assert.deepEqual(paths(f3), [IDENTITY_PATH.qianchuan]);
    const f4 = twoAccounts();
    const d = await run([...base, '--body', JSON.stringify({ aavid: OTHER_AAVID, x: 1 }), '--body-type', 'form', '--expect-shop-id', SHOP], { fetch: f4 });
    assert.equal(d.code, 79, d.err);
    assert.equal(identityAavid(f4), OTHER_AAVID);
    // A request that carries no aavid is asked about with the session's, as before — and is then not covered by what was asked (G4-07): nothing says it acts as that account
    const f5 = twoAccounts();
    const e = await run([...base, '--expect-shop-id', SHOP], { fetch: f5 });
    assert.equal(e.code, 2, e.err);
    assert.equal(identityAavid(f5), AAVID);
    assert.deepEqual(paths(f5), [IDENTITY_PATH.qianchuan], 'only the identity request was sent');
    // (`api` prints the request URL, which carries the aavid its caller typed; the runs that stopped print no identifier.)
    for (const r of [a, c, d]) noIds(r);
});

test('api on 千川: an aavid that is not an account id, or no aavid anywhere, is a usage error that names what to do — nothing is sent', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID } });
    const bare = sessionAt(['qianchuan']);
    const base = (f) => ['api', '--site', 'qianchuan', '--path', '/ad/probe', '--execute', ...httpArgs(f), '--expect-shop-id', SHOP];
    const f1 = twoAccounts();
    const a = await run([...base(file), '--query', '{"aavid":"abc"}'], { fetch: f1 });
    assert.equal(a.code, 2);
    assert.match(a.err, /the request carries an aavid that is not an advertiser account id/);
    const f2 = twoAccounts();
    const b = await run(base(bare), { fetch: f2 });
    assert.equal(b.code, 2);
    assert.match(b.err, /no advertiser account to ask about: the request carries no aavid/);
    assert.match(b.err, /--query/);
    assert.doesNotMatch(b.err, /--aavid/, '`api` has no --aavid, so the hint must not send the caller there');
    assert.equal(f1.calls.length + f2.calls.length, 0);
});

test('shop and user both expected, the user missing from the answer: exit 1 — never a partial pass', async () => {
    const file = sessionAt(['compass']);
    const fetch = platform({ override: { compass: identityAnswer('compass', { noUser: true }) } });
    const r = await run(['api', '--site', 'compass', '--path', '/compass_api/x', '--execute', ...httpArgs(file), '--expect-shop-id', SHOP, '--expect-user-id', USER], { fetch });
    assert.equal(r.code, 1);
    assert.match(r.err, /IDENTITY_UNVERIFIABLE.*does not carry userId/);
    assert.deepEqual(paths(fetch), [IDENTITY_PATH.compass], 'the shop matched, but the check as a whole did not, so nothing else was sent');
});

test('the hint says what was sent: nothing when the connection could not be made, only the identity request when it was', async () => {
    const file = sessionAt(['fxg']);
    const refused = fakeFetch(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });
    const a = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: refused });
    assert.equal(a.code, 1);
    assert.match(a.err, /hint: An expectation that cannot be checked is not a pass\. Nothing was sent\./);
    assert.doesNotMatch(a.err, /had sent \d+ platform request/);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const b = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: empty });
    assert.equal(b.code, 1);
    assert.match(b.err, /hint: An expectation that cannot be checked is not a pass\. Only the identity request was sent\./);
    assert.match(b.err, /had sent 1 platform request/);
});

test('text the platform sent back is masked before it goes into an error: a long digit run never reaches the terminal', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => ({ code: 40001, msg: `shop ${SHOP} is not allowed` }));
    const r = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch });
    assert.equal(r.code, 1);
    assert.match(r.err, /IDENTITY_UNVERIFIABLE/);
    assert.match(r.err, /shop <digits> is not allowed/);
    noIds(r);
});

test('a session file with no cookies for the site is the login error every command gives (77, nothing sent), expectation or not', async () => {
    const file = sessionAt(['compass']); // no 抖店 entry
    const fetch = platform();
    for (const flags of [[], ['--expect-shop-id', SHOP]]) {
        const r = await run(['fxg', 'products', ...httpArgs(file), ...flags], { fetch });
        assert.equal(r.code, 77);
        assert.match(r.err, /NOT_LOGGED_IN/);
    }
    assert.equal(fetch.calls.length, 0);
});

test('a wall or a login that is gone at the identity request: the run says it had sent one request', async () => {
    const file = sessionAt(['fxg']);
    const wall = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: fakeFetch(() => new Response('{}', { status: 429 })) });
    assert.equal(wall.code, 76);
    assert.match(wall.err, /had sent 1 platform request/);
    const gone = await run(['fxg', 'products', ...httpArgs(file), '--expect-shop-id', SHOP], { fetch: fakeFetch(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })) });
    assert.equal(gone.code, 77);
    assert.match(gone.err, /had sent 1 platform request/);
});

test('sign-check: its two requests go out only after the identity check; another login is 79 and nothing else is sent; a preview validates the flags', async () => {
    const argv = ['sign-check', '--site', 'fxg', '--path', '/product/tproduct/list', '--execute', '--expect-shop-id', SHOP];
    const ok = fakePage(pageHandler(SHOP));
    const a = await runPage(argv, ok);
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.sent.map((s) => s.path), [IDENTITY_PATH.fxg, '/product/tproduct/list', '/product/tproduct/list']);
    assert.equal(JSON.parse(a.out).identityPrecheck.verdict, 'MATCH');
    const bad = fakePage(pageHandler(OTHER_SHOP));
    const b = await runPage(argv, bad);
    assert.equal(b.code, 79);
    assert.deepEqual(bad.sent.map((s) => s.path), [IDENTITY_PATH.fxg]);
    assert.equal(bad.closes(), 1);
    const preview = fakePage(pageHandler(SHOP));
    const p = await runPage(['sign-check', '--site', 'fxg', '--path', '/x', '--expect-shop-id', SHOP], preview);
    assert.equal(p.code, 0, p.err);
    assert.equal(preview.sent.length, 0);
    assert.deepEqual(JSON.parse(p.out).identityPrecheck.fields, ['shopId']);
    const wrong = await runPage(['sign-check', '--site', 'fxg', '--path', '/x', '--expect-user-id', USER], preview);
    assert.equal(wrong.code, 2, 'a flag this site cannot check is refused in a preview too');
    // Without an expectation: what it always was (no identity request).
    const plain = fakePage(pageHandler(SHOP));
    const c = await runPage(['sign-check', '--site', 'fxg', '--path', '/product/tproduct/list', '--execute'], plain);
    assert.equal(c.code, 0, c.err);
    assert.deepEqual(plain.sent.map((s) => s.path), ['/product/tproduct/list', '/product/tproduct/list']);
});

// a file for the two upload commands: they check the argument (it must exist and not be empty) before a transport exists; the page's rules about its content come after the identity precheck
const MEDIA_FIXTURES = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-identity-media-'));
const mediaFixture = (name) => {
    const file = path.join(MEDIA_FIXTURES, name);
    fs.writeFileSync(file, 'made up: the content of this file is never read before the identity precheck');
    return file;
};
const daysAgo = (n) => new Date(Date.now() + 8 * 3600e3 - n * 86400e3).toISOString().slice(0, 10); // Beijing date, as the command computes it
/** Arguments a command needs to get past its own option checks (those run before the transport is made). */
const MIN_ARGS = {
    'qianchuan async-task-status': ['--id', '7300000000000000011'],
    'qianchuan async-plan-pause': ['--id', '1000000000000000001,1000000000000000002,1000000000000000003,1000000000000000004,1000000000000000005,1000000000000000006,1000000000000000007,1000000000000000008,1000000000000000009,1000000000000000010,1000000000000000011'],
    'qianchuan async-plan-delete': ['--id', '1000000000000000001,1000000000000000002,1000000000000000003,1000000000000000004,1000000000000000005,1000000000000000006,1000000000000000007,1000000000000000008,1000000000000000009,1000000000000000010,1000000000000000011'],
    'qianchuan async-plan-delete-inefficient': ['--id', '1000000000000000001'],
    'qianchuan report-download-status': ['--id', '7400000000000000011'],
    'qianchuan report-download-delete': ['--id', '7400000000000000011'],
    'qianchuan report-download-regenerate': ['--id', '7400000000000000011'],
    'qianchuan report-export-config': ['--type', 'overall'],
    'qianchuan report-export-submit': ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', daysAgo(10), '--end', daysAgo(9)],
    'qianchuan report-detail': ['--view', 'audience-eight'],
    'qianchuan auto-rule-detail': ['--id', '1000000000000000001'],
    'qianchuan auto-rule-availability': [],
    'qianchuan auto-rule-targets': [],
    'qianchuan auto-rule-records': [],
    'qianchuan auto-rule-create': ['--spec', 'docs/examples/qianchuan-rule-spec.json'],
    'qianchuan auto-rule-update': ['--id', '1000000000000000001', '--spec', 'docs/examples/qianchuan-rule-spec.json'],
    'qianchuan auto-rule-switch': ['--id', '1000000000000000001', '--to', 'off'],
    'qianchuan auto-rule-delete': ['--id', '1000000000000000001'],
    'qianchuan audience-package-detail': ['--id', '1000000000000000001'],
    'qianchuan audience-package-ads': ['--id', '1000000000000000001'],
    'qianchuan audience-package-create': ['--spec', 'docs/examples/qianchuan-audience-spec.json'],
    'qianchuan audience-package-update': ['--id', '1000000000000000001', '--spec', 'docs/examples/qianchuan-audience-spec.json'],
    'qianchuan audience-package-delete': ['--id', '1000000000000000001'],
    'fxg chance-rank': ['--first-cid', '1000000001', '--second-cid', '1000000002'],
    'fxg chance-user-select': ['--first-cid', '1000000001'],
    'fxg chance-peer-goods': ['--shop-id', '1000000003', '--industry-id', '1000000004', '--first-cid', '1000000001', '--second-cid', '1000000002'],
    'fxg stock-diagnose': ['--product-id', '3000000000000000001', '--sku-ids', '3100000000000000001'],
    'qianchuan report': ['--view', 'overview-goal'],
    'qianchuan campaign-detail': ['--id', '1000000000000000001'],
    'qianchuan material-detail': ['--type', 'video', '--id', '1000000000000000001'],
    'qianchuan material-rename': ['--type', 'video', '--id', '1000000000000000001', '--to', 'x'],
    'qianchuan material-tag-create': ['--name', 'x'],
    'qianchuan material-tag-delete': ['--name', 'x'],
    'qianchuan material-tags-set': ['--type', 'video', '--id', '1000000000000000001', '--add', 'x'],
    'qianchuan material-delete': ['--type', 'video', '--id', '1000000000000000001'],
    'qianchuan plan-switch': ['--id', '1000000000000000001', '--to', 'off'],
    'qianchuan plan-budget': ['--id', '1000000000000000001', '--to', '400'],
    'qianchuan plan-roi': ['--id', '1000000000000000001', '--to', '2.6'],
    'qianchuan plan-roi-batch': ['--id', '1000000000000000001', '--to', '2.6'],
    'qianchuan plan-rename': ['--id', '1000000000000000001', '--to', 'test'],
    'qianchuan plan-delete': ['--id', '1000000000000000001'],
    'qianchuan plan-create-uni-product': ['--name', 'test', '--aweme', '9200000000000011', '--product', '1000000000000000011', '--budget', '300', '--roi', '2.5', '--qcpx', 'off'],
    'qianchuan plan-create-uni-live': ['--aweme', '9200000000000011', '--budget', '300', '--roi', '2.5', '--qcpx', 'off'],
    'fxg order-remark': ['--order-id', '1000000000000000101', '--star', '3'],
    'fxg order-remarks': ['--order-id', '1000000000000000101'],
    'fxg product-delete': ['--product-id', '2000000000000000201'],
    'fxg product-offline': ['--product-id', '2000000000000000201'],
    'fxg product-online': ['--product-id', '2000000000000000201'],
    'fxg product-purge': ['--product-id', '2000000000000000201'],
    'fxg product-recover': ['--product-id', '2000000000000000201'],
    'fxg product-status': ['--product-id', '2000000000000000201'],
    'qianchuan plan-edit-schedule': ['--id', '1000000000000000001', '--to', 'long-term'],
    'qianchuan plan-edit-hours': ['--id', '1000000000000000001', '--to', '8'],
    'qianchuan plan-edit-aigc': ['--id', '1000000000000000001', '--to', 'on'],
    'fxg sku-list': ['--product-id', '3000000000000000001'],
    'fxg sku-prices': ['--product-id', '3000000000000000001'],
    'fxg stock-set': ['--product-id', '3000000000000000001', '--sku-id', '3100000000000000001', '--to', '5'],
    'fxg price-set': ['--product-id', '3000000000000000001', '--sku-id', '3100000000000000001', '--to', '19.90'],
    'fxg stock-refill': ['--to', 'on'],
    'fxg stock-refill-exchange': ['--to', 'on'],
    'fxg stock-alarm-set': ['--product-id', '3000000000000000001', '--stock-below', '5'],
    'fxg stock-alarm-delete': ['--product-id', '3000000000000000001'],
    'fxg stock-alarm-switch': ['--to', 'on'],
    'fxg stock-hot-alarm-set': ['--product-id', '3000000000000000001', '--alarm-count', '1500'],
    'fxg stock-hot-alarm-delete': ['--product-id', '3000000000000000001'],
    'fxg stock-hot-alarm-global': ['--to', 'on'],
    'fxg product-publish-cancel': ['--product-id', '2000000000000000201'],
    'qianchuan plan-create-shop': ['--budget', '300', '--roi', '2.5'],
    'qianchuan audience-package-bind': ['--id', '1000000000000000001', '--ads', '1000000000000000002'],
    'qianchuan audience-package-unbind': ['--id', '1000000000000000001', '--ad', '1000000000000000002'],
    'qianchuan audience-package-copy': ['--source', '1000000000000000001'],
    'qianchuan audience-package-bindable-ads': ['--id', '1000000000000000001'],
    'qianchuan audience-package-inactive-crowds': ['--id', '1000000000000000001'],
    'qianchuan audience-districts-reverse': ['--codes', '310000', '--region-ver', 'v1'],
    'qianchuan audience-package-name-check': ['--name', 'Example'],
    'qianchuan asset-upload-image': ['--file', 'test/qianchuan-asset-fixture.png'],
    'qianchuan asset-upload-video': ['--file', mediaFixture('identity.mp4')],
    'qianchuan asset-upload-audio': ['--file', mediaFixture('identity.mp3')],
    'qianchuan asset-create-atlas': ['--name', 'x', '--images', '1000000000000000001,1000000000000000002'],
    'qianchuan boost-start': ['--id', '1000000000000000001', '--budget', '100', '--duration', '1', '--name', 'x'],
    'qianchuan boost-stop': ['--id', '1000000000000000001'],
    'qianchuan boost-edit': ['--id', '1000000000000000001', '--budget', '300'],
    'qianchuan boost-tasks': ['--id', '1000000000000000001'],
    'qianchuan heat-start': ['--id', '1000000000000000001', '--mode', 'nobid', '--material', 'live', '--budget', '100', '--duration', '1', '--name', 'x'],
    'qianchuan heat-tasks': ['--id', '1000000000000000001'],
    'qianchuan heat-stop': ['--id', '1000000000000000001', '--task', '1800000000000000001'],
    'qianchuan heat-bid': ['--id', '1000000000000000001', '--task', '1800000000000000001', '--to', '30'],
    'qianchuan heat-switch': ['--id', '1000000000000000001', '--task', '1800000000000000001', '--to', 'off'],
    'qianchuan heat-edit': ['--id', '1000000000000000001', '--task', '1800000000000000001', '--budget', '200'],
    'qianchuan plan-live-video-add': ['--id', '1000000000000000001', '--item', '7700000000000000001'],
    'qianchuan plan-live-video-remove': ['--id', '1000000000000000001', '--item', '7700000000000000001'],
    'qianchuan plan-live-videos': ['--id', '1000000000000000001'],
    'qianchuan plan-live-video-candidates': ['--id', '1000000000000000001'],
    'qianchuan search-boost-tasks': ['--id', '1000000000000000001'],
    'qianchuan product-videos': ['--product', '3800000000000000001', '--aweme', '6600000000000000001'],
    'qianchuan search-boost-start': ['--id', '1000000000000000001', '--budget', '200', '--roi', '5.8', '--name', '测试搜索抢首屏'],
    'qianchuan search-boost-edit-roi': ['--id', '1000000000000000001', '--task', '1800000000000000001', '--to', '4.8'],
    'qianchuan search-boost-switch': ['--id', '1000000000000000001', '--task', '1800000000000000001', '--to', 'off'],
    'qianchuan heating-list': [],
    'qianchuan heating-create': ['--mode', 'nobid', '--name', '测试直播加热', '--aweme', '3900000000000001', '--budget', '500', '--videos', '7800000000000001001'],
    'qianchuan heating-switch': ['--id', '1900000000000001001', '--to', 'off'],
    'qianchuan heating-bid': ['--id', '1900000000000001001', '--to', '2.68'],
    'qianchuan heating-edit': ['--id', '1900000000000001001', '--budget', '600'],
    'qianchuan dict-audience-estimate': ['--mar-goal', '2', '--external-action', '167'],
    'qianchuan dict-fan-targets': ['--view', 'categories'],
    'fxg category-detail': ['--leaf-id', '77001'],
    'fxg category-search': ['--key', 'test'],
    'fxg product-create': ['--copy-id', '3000000000000000001', '--mode', 'draft'],
    'fxg product-draft-delete': ['--product-id', '3000000000000000601'],
    'fxg product-edit': ['--product-id', '3000000000000000001', '--mode', 'draft', '--set', 'title="x"'],
    'fxg product-image-upload': ['--file', 'docs/examples/fxg-image-example.png'],
    'fxg product-schema': ['--copy-id', '3000000000000000001'],
    'buyin promotion-cos-ratio': ['--id', '1000000000000000001', '--to', '25'],
    'buyin promotion-close': ['--id', '1000000000000000001'],
    'buyin promotion-recover': ['--id', '1000000000000000001'],
    'buyin promotion-open': ['--id', '1000000000000000001'],
    'buyin promotion-delete': ['--id', '1000000000000000001'],
    'buyin promotion-create': ['--id', '1000000000000000001'],
    'buyin promotion-strategy-create': ['--id', '1000000000000000001', '--to', '30'],
    'buyin promotion-auto-launch': ['--to', 'off'],
    'buyin promotion-auto-recover': ['--to', 'on'],
    'buyin promotion-strategies': ['--id', '1000000000000000001'],
    'buyin promotion-strategy-state': ['--product', '1000000000000000001'],
    'buyin promotion-strategy-close': ['--product', '1000000000000000001', '--id', '4000000000000000001'],
    'buyin promotion-strategy-recover': ['--product', '1000000000000000001', '--id', '4000000000000000001'],
    'buyin promotion-strategy-delete': ['--product', '1000000000000000001', '--id', '4000000000000000001'],
    'buyin promotion-risk-shield': ['--id', '1000000000000000001', '--to', 'all'],
    'buyin promotion-highlights': ['--id', '1000000000000000001', '--text', 'x'],
    'buyin promotion-strategy-cos-ratio': ['--product', '1000000000000000001', '--id', '4000000000000000001', '--to', '25'],
    'buyin promotion-low-cos-edit': ['--id', '4000000000000000001', '--to', '15'],
    'buyin sample-free-rule': ['--id', '1000000000000000001', '--apply', 'on'],
    'buyin sample-buy-rule': ['--id', '1000000000000000001', '--buy', 'off'],
    'buyin sample-auto-free-close': ['--id', '1000000000000000001'],
    'buyin sample-audit-approve': ['--id', '1000000000000000001'],
    'buyin sample-audit-reject': ['--id', '1000000000000000001', '--reason', '1'],
    'buyin plan-targeting-stop': ['--id', '1000000000000000001'],
    'buyin plan-targeting-resume': ['--id', '1000000000000000001'],
    'buyin plan-targeting-delete': ['--id', '1000000000000000001'],
    'buyin plan-targeting-end-time': ['--id', '1000000000000000001', '--long-term'],
    'buyin plan-stepped-delete': ['--id', '1000000000000000001'],
    'buyin plan-stepped-settings': ['--id', '1000000000000000001', '--apply', 'none'],
    'buyin coop-exclusive-author-status': ['--id', '1000000000000000001', '--to', 'promotable'],
    'buyin coop-exclusive-author-delete': ['--id', '1000000000000000001'],
    'buyin plan-exclusive-create': ['--id', '1000000000000000001', '--cos-ratio', '20', '--buy-sample', 'on', '--buy-threshold', '10'],
    'buyin coop-crm-auto-enter': ['--set', 'connected=on'],
    'buyin coop-crm-tag-create': ['--name', 'x'],
    'buyin coop-crm-tag-rename': ['--id', '1000000000000000001', '--name', 'x'],
    'buyin coop-crm-tag-delete': ['--id', '1000000000000000001'],
    'buyin coop-crm-author-add': ['--aweme-id', 'dy_test_new'],
    'buyin author-invite': ['--aweme-id', 'dy_test_new', '--product', '1000000000000000001', '--content', '测试邀约', '--wechat', 'shop_test_wx'],
    'buyin coop-crm-author-remove': ['--id', '1000000000000000001'],
    'buyin coop-crm-author-follower': ['--id', '1000000000000000001', '--follower', '1000000000000000002'],
    'buyin coop-crm-author-tags-add': ['--id', '1000000000000000001', '--tag', '1000000000000000002'],
    'buyin coop-crm-author-tags-set': ['--id', '1000000000000000001', '--tag', '1000000000000000002'],
    'buyin coop-shop-orien-status': ['--id', '1000000000000000001', '--to', 'open'],
    'buyin coop-shop-orien-delete': ['--id', '1000000000000000001'],
    'buyin coop-shop-orien-cos-ratio': ['--id', '1000000000000000001', '--cos-ratio', '20'],
    'buyin plan-targeting-edit': ['--id', '1000000000000000001', '--cos-ratio', '20'],
    'compass account-trade': ['--author-id', '1000000000000000001'],
    'compass account-trade-trend': ['--author-id', '1000000000000000001'],
    'compass category-price-bands': ['--industry-id', '1000000001', '--category-id', '1000000002,1000000003'],
    'compass category-price-products': ['--industry-id', '1000000001', '--category-id', '1000000002,1000000003', '--price-band', '0-50'],
    'compass index-config': ['--scene', 'shop_test_scene'],
    'compass category-dig-cards': ['--industry-id', '4', '--first-cate-id', '1000000001'],
    'compass live-review': ['--author-id', '1000000000000000001'],
    'compass follow-product': ['--id', '1000000000000000001'],
    'compass unfollow-product': ['--id', '1000000000000000001'],
    'compass track-competitor': ['--type', 'shop', '--id', '1000000000000000001'],
    'compass competitor-feature': ['--to', 'on'],
    'compass product-thresholds-set': ['--kind', 'pay', '--mode', 'default'],
    'compass index-config-set': ['--scene', 'shop_test_scene', '--indexes', 'view_traffic'],
    'compass homepage-modules-set': ['--indexes', 'view_traffic'],
    'compass date-windows': ['--biz', 'shop_test_picker'],
    'fxg moneyoff-detail': ['--id', '7100000000000000001'],
    'fxg moneyoff-disable': ['--id', '7100000000000000001'],
    'fxg limitsales-disable': ['--id', '7300000000000000001'],
    'fxg coupon-detail': ['--id', '7500000000000000001'],
    'fxg coupon-disable': ['--id', '7500000000000000001'],
    'fxg products-tab': ['--tab', 'offline'],
    'buyin peer-favorite-set': ['--sec-shop-id', 'sec-test-token-1', '--to', 'favorited'],
    'qianchuan plan-product-candidates': ['--aweme', '9200000000000011'],
    'qianchuan plan-edit-detail': ['--id', '1000000000000000001'],
    'qianchuan plan-edit-products': ['--id', '1000000000000000001', '--add', '1000000000000000011'],
    'qianchuan plan-edit-form-aigc': ['--id', '1000000000000000001', '--to', 'off'],
    'qianchuan plan-edit-qcpx': ['--id', '1000000000000000001', '--to', 'off'],
    'qianchuan plan-edit-materials': ['--id', '1000000000000000001', '--product', '1000000000000000011', '--add-video', '1000000000000000021', '--title', '测试自选素材标题一二三四五'],
    'qianchuan plan-edit-start': ['--id', '1000000000000000001', '--to', daysAgo(-10)],
    'qianchuan report-download-fetch': ['--id', '7400000000000000011', '--to', '/tmp/dy-min-args-fetch.xlsx'],
    'qianchuan report-export': ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', daysAgo(10), '--end', daysAgo(9), '--to', '/tmp/dy-min-args-export.xlsx'],
    'qianchuan plan-create-batch': ['--products-each', '1000000000000000011,1000000000000000012', '--name-template', 'DY最小{n}', '--aweme', '9200000000000011', '--budget', '300', '--roi', '2.5', '--qcpx', 'off'],
    'qianchuan plan-brothers': ['--id', '1000000000000000001'],
    'qianchuan plan-roi-log': ['--id', '1000000000000000001'],
    'qianchuan audit-progress': ['--id', '1000000000000000001'],
    'qianchuan audit-suggestions': ['--id', '1000000000000000001'],
    'qianchuan account-budget-set': ['--to', '2000'],
    'qianchuan ai-repair-auto-approve': ['--to', 'off'],
    'qianchuan plan-upgrade-overall': ['--id', '1000000000000000001'],
    'qianchuan plan-downgrade-uni': ['--id', '1000000000000000001', '--roi', '2.5'],
    'qianchuan plan-create-overall-product': ['--name', 'test', '--product', '1000000000000000011', '--aweme', '9200000000000011', '--budget', '300', '--roi', '2.5', '--qcpx', 'off'],
    'qianchuan aweme-auth-apply': ['--aweme', '9200000000000011', '--goal', 'live'],
    'buyin promotion-strategy-create-designated': ['--id', '1000000000000000001', '--uid', '7100000000000001', '--to', '25'],
    'fxg channel-goods-create': ['--product-id', '3000000000000000001', '--sale-channel', 'kol'],
    'fxg channel-goods-bind': ['--product-id', '3000000000000000001', '--channel-id', '7200000000000001', '--uid', '5100000000000001'],
    'fxg channel-goods-status': ['--product-id', '3000000000000000001', '--channel-id', '7200000000000001', '--to', 'offline'],
    'fxg channel-goods-delete': ['--product-id', '3000000000000000001', '--channel-id', '7200000000000001'],
    'fxg channel-goods-update': ['--product-id', '3000000000000000001', '--channel-id', '7200000000000001', '--stock-to', '50'],
    'buyin promotion-strategy-edit-designated': ['--product', '1000000000000000001', '--id', '4000000000000000001', '--add-uid', '7100000000000001'],
};

test('EVERY named command runs the precheck: given an expectation and another login it sends the identity request and nothing else (79)', async () => {
    const problems = [];
    let count = 0;
    for (const [site, commands] of Object.entries(SITE_COMMANDS)) {
        // (`overview products` reads three sites, so one expectation makes it send three identity requests, one per site, before any list: test/overview-products.test.mjs holds it to that)
        if (site === 'session' || site === 'overview') continue;
        for (const name of Object.keys(commands)) {
            // a local command (it reads a file and never talks to the platform: LOCAL_ONLY) has no transport, so no identity to check
            if (commands[name].LOCAL_ONLY === true) continue;
            count += 1;
            const seen = [];
            const fake = {
                make: () => ({
                    async request(req, o) {
                        const u = new URL(req.url);
                        seen.push(`${u.pathname} [${o?.purpose ?? 'request'}]`);
                        const body = u.pathname === IDENTITY_PATH[site]
                            ? identityAnswer(site, { shop: OTHER_SHOP, aavid: u.searchParams.get('aavid') })
                            : { code: 999, msg: 'a request the precheck should have prevented' };
                        return { sent: true, status: 200, text: JSON.stringify(body), responseURL: req.url, signing: {} };
                    },
                    async evaluate() { return { aavid: AAVID, gfversion: '1.0.0.1' }; },
                    close() {},
                }),
            };
            const r = await runPage([site, name, ...(MIN_ARGS[`${site} ${name}`] ?? []), '--expect-shop-id', SHOP], { make: fake.make });
            if (r.code === 2) { problems.push(`${site} ${name}: a usage error before the transport — add its minimal arguments to MIN_ARGS (${r.err.split('\n')[0]})`); continue; }
            if (r.code !== 79) problems.push(`${site} ${name}: exit ${r.code}, expected 79`);
            if (seen.length !== 1 || !seen[0].endsWith('[identity-precheck]')) problems.push(`${site} ${name}: the platform saw ${JSON.stringify(seen)}`);
        }
    }
    assert.deepEqual(problems, []);
    assert.ok(count >= 10, `the named commands were found (${count})`);
});

/**
 * What is wrong with the command modules under `root`: a module that names a transport class or module (commands get theirs from makeTransport), reaches
 * ctx.makeTransport directly or turns the guard off. `seen` is each module's code without its comments (the shared stripper: a /* in a string is not a comment).
 */
function scanCommandModules(root) {
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
        .flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.endsWith('.mjs') ? [path.join(dir, d.name)] : []));
    const problems = [];
    const seen = new Map();
    for (const file of walk(root)) {
        const rel = path.relative(root, file);
        const code = stripComments(fs.readFileSync(file, 'utf8'));
        seen.set(rel, code);
        // sign-check, capture and doctor drive a page transport themselves (sign-check runs the check; capture and doctor send
        // no request of their own — asserted below).
        if (/\b(PageTransport|HttpTransport)\b|http-transport\.mjs|\.\.\/transport\.mjs/.test(code) && !['sign-check.mjs', 'capture.mjs', 'doctor.mjs'].includes(rel)) {
            problems.push(`${rel} names a transport class or module: commands get theirs from makeTransport`);
        }
        // (sign-check and capture take the tests' stand-in for the page from ctx.makeTransport; every other command uses makeTransport.)
        if (/ctx\.makeTransport\b/.test(code) && !['sign-check.mjs', 'capture.mjs'].includes(rel)) problems.push(`${rel} reaches ctx.makeTransport directly`);
        if (/guard\s*:\s*false/.test(code) && rel !== path.join('session', 'identity.mjs')) problems.push(`${rel} turns the identity guard off`);
    }
    return { problems, seen };
}

test('no command module builds its own transport, reaches ctx.makeTransport or turns the guard off (session identity, which IS the identity request, aside)', () => {
    const { problems, seen } = scanCommandModules(path.resolve(import.meta.dirname, '../src/commands'));
    assert.deepEqual(problems, []);
    assert.match(seen.get('sign-check.mjs'), /runIdentityCheck\(/, 'sign-check builds the transport itself, so it must run the check itself');
    assert.doesNotMatch(seen.get('capture.mjs'), /\.request\(/, 'capture sends no request of its own (its help says the check does not apply)');
    assert.doesNotMatch(seen.get('doctor.mjs'), /\.request\(/, 'doctor sends no platform request');
    assert.ok(seen.size >= 15, `the command modules were found (${seen.size})`);
});

test('the scan of the command modules is not blinded by a /* or a // in a string: a transport class named after an Accept header or a glob is found (F-04)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-idscan-'));
    try {
        fs.writeFileSync(path.join(root, 'blinded.mjs'), "export const accept = 'application/json, text/plain, */*';\nexport const t = new PageTransport({});\n/* the end of a comment */\n");
        fs.writeFileSync(path.join(root, 'glob.mjs'), "const g = '/api/*'; const x = ctx.makeTransport(1); // test/*.test.mjs\n/* end */\n");
        fs.writeFileSync(path.join(root, 'clean.mjs'), "// new PageTransport( and ctx.makeTransport and guard: false in a comment\n/* HttpTransport */\nexport const ok = 1;\n");
        const { problems } = scanCommandModules(root);
        assert.deepEqual(problems.sort(), ['blinded.mjs names a transport class or module: commands get theirs from makeTransport', 'glob.mjs reaches ctx.makeTransport directly']);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

// The page transport itself, with a stand-in for the debugging connection (nothing is opened).
function realPage(site, answerFor, lines, { context } = {}) {
    const t = new PageTransport({ site, endpoint: DEAD, ledger: (l) => lines.push(l), note() {} });
    t.asked = [];
    t.conn = {
        on: () => () => {},
        close() { t.closedConn = true; },
        async send(method, params) {
            if (method !== 'Runtime.evaluate') return {};
            const m = params.expression.match(/\)\((\{.*\})\)$/s);
            if (!m) return { result: { value: context ?? {} } };
            const p = JSON.parse(m[1]);
            const u = new URL(p.url);
            t.asked.push(u);
            return { result: { value: { sent: true, status: 200, text: JSON.stringify(answerFor(u)), responseURL: p.url, contentType: 'application/json' } } };
        },
    };
    return t;
}
const pageCtx = (t) => ({ env: { DY_CDP_ENDPOINT: DEAD }, note() {}, command: 'fxg products', transports: [], makeTransport: () => t });

test('the real page transport labels the identity request in its ledger, counts it, and reports the check in describe()', async () => {
    const lines = [];
    const t = realPage(SITES.fxg, (u) => (u.pathname === IDENTITY_PATH.fxg ? identityAnswer('fxg') : productsAnswer(0, 1, 20)), lines);
    const got = await makeTransport(SITES.fxg, { 'expect-shop-id': SHOP }, pageCtx(t));
    assert.equal(got, t);
    assert.deepEqual(t.describe().identity, {
        verdict: 'MATCH', checked: ['shopId'], endpoint: `GET ${IDENTITY_PATH.fxg}`, via: 'page', note: t.describe().identity.note,
    });
    await got.request({ url: 'https://fxg.jinritemai.com/product/tproduct/list', method: 'GET', headers: [], body: null }, {});
    assert.deepEqual(lines.map((l) => [new URL(l.url).pathname, l.purpose]), [[IDENTITY_PATH.fxg, 'identity-precheck'], ['/product/tproduct/list', 'request']]);
    assert.equal(t.requests, 2);
    // No expectation: describe() is what it always was.
    const plain = realPage(SITES.fxg, () => ({}), []);
    await makeTransport(SITES.fxg, {}, pageCtx(plain));
    assert.equal(plain.describe().identity.verdict, 'NOT_CHECKED');
    assert.equal(plain.asked.length, 0);
});

test('the real page transport: a MISMATCH and an unusable answer both close the connection before makeTransport lets go, and nothing else is sent', async () => {
    for (const [label, answer, code] of [
        ['another shop', () => identityAnswer('fxg', { shop: OTHER_SHOP }), 79],
        ['no identity field', () => ({ code: 0, msg: '', data: {} }), 1],
    ]) {
        const t = realPage(SITES.fxg, answer, []);
        await assert.rejects(makeTransport(SITES.fxg, { 'expect-shop-id': SHOP }, pageCtx(t)), (err) => err.exitCode === code, label);
        assert.equal(t.closedConn, true, `${label}: the connection is closed`);
        assert.deepEqual(t.asked.map((u) => u.pathname), [IDENTITY_PATH.fxg], label);
    }
});

test('the real page transport on 千川: the identity request carries the tab\'s aavid and gfversion; the answer is checked against the shop', async () => {
    const t = realPage(SITES.qianchuan, (u) => identityAnswer('qianchuan', { aavid: u.searchParams.get('aavid') }), [], { context: { aavid: AAVID, gfversion: '1.0.0.1' } });
    const ctx = { ...pageCtx(t), command: 'qianchuan campaigns' };
    await makeTransport(SITES.qianchuan, { 'expect-shop-id': SHOP, 'expect-aavid': AAVID }, ctx);
    assert.equal(t.asked.length, 1);
    assert.equal(t.asked[0].pathname, IDENTITY_PATH.qianchuan);
    assert.equal(t.asked[0].searchParams.get('aavid'), AAVID);
    assert.equal(t.asked[0].searchParams.get('gfversion'), '1.0.0.1');
    assert.deepEqual(t.describe().identity.checked.sort(), ['advertiserId', 'shopId']);
});

test('the identity check remembers, in memory only, which advertiser account it asked about (a write can refuse to act as another one); it never reaches a result', async () => {
    const OTHER = '9300000000000002';
    const answer = (u) => identityAnswer('qianchuan', { aavid: u.searchParams.get('aavid') });
    // the tab's account
    const t = realPage(SITES.qianchuan, answer, [], { context: { aavid: AAVID, gfversion: '1.0.0.1' } });
    await makeTransport(SITES.qianchuan, { 'expect-shop-id': SHOP }, { ...pageCtx(t), command: 'qianchuan campaigns' });
    assert.equal(t.identityCheck.askedAavid, AAVID);
    assert.equal(Object.keys(t.identityCheck).includes('askedAavid'), false, 'not enumerable: it is not part of what is printed');
    assert.doesNotMatch(JSON.stringify(t.describe()), new RegExp(AAVID));
    // --aavid overrides the tab: the check asks about THAT account
    const o = realPage(SITES.qianchuan, answer, [], { context: { aavid: AAVID, gfversion: '1.0.0.1' } });
    await makeTransport(SITES.qianchuan, { 'expect-shop-id': SHOP, aavid: OTHER }, { ...pageCtx(o), command: 'qianchuan campaigns' });
    assert.equal(o.identityCheck.askedAavid, OTHER);
    // a site with no advertiser account records none
    const f = realPage(SITES.fxg, () => identityAnswer('fxg'), []);
    await makeTransport(SITES.fxg, { 'expect-shop-id': SHOP }, pageCtx(f));
    assert.equal(f.identityCheck.askedAavid, undefined);
    // over HTTP the same
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: '1.0.0.1' } });
    const fetch = platform();
    const http = await makeTransport(SITES.qianchuan, { transport: 'http', 'session-file': file, 'expect-shop-id': SHOP }, { env: { DY_HTTP_MIN_INTERVAL_MS: '0' }, note() {}, fetch, command: 'qianchuan campaigns', transports: [] });
    assert.equal(http.identityCheck.askedAavid, AAVID);
    assert.doesNotMatch(JSON.stringify(http.describe()), new RegExp(AAVID));
});

test('requestAccounts: every account a 千川 request names, wherever it names one — and a problem, never a silence, where it cannot read', () => {
    const base = 'https://qianchuan.jinritemai.com/ad/x';
    const req = (over) => ({ method: 'POST', url: base, headers: [], body: null, bodyType: null, ...over });
    // where they can be
    assert.deepEqual(requestAccounts(req({ url: `${base}?aavid=${AAVID}&x=1&AAVID=${OTHER_AAVID}` })), { accounts: [AAVID, OTHER_AAVID], problem: null });
    assert.deepEqual(requestAccounts(req({ body: `aavid=${AAVID}&Aavid=${OTHER_AAVID}`, bodyType: 'form' })), { accounts: [AAVID, OTHER_AAVID], problem: null });
    assert.deepEqual(requestAccounts(req({ body: `{"aavid":${AAVID},"items":[{"aavid":"${OTHER_AAVID}"},{"n":{"AAVID":"${AAVID}"}}],"note":"aavid=1"}`, bodyType: 'json' })), { accounts: [AAVID, OTHER_AAVID, AAVID], problem: null });
    assert.deepEqual(requestAccounts(req({ body: '{"aav\\u0069d":"5"}', bodyType: 'json' })), { accounts: ['5'], problem: null }, 'an escaped spelling is the same key');
    assert.deepEqual(requestAccounts(req()), { accounts: [], problem: null });
    // what it cannot read
    assert.equal(requestAccounts(req({ url: 'not a url' })).problem, 'its URL cannot be read');
    assert.equal(requestAccounts(req({ body: { aavid: 1 }, bodyType: 'json' })).problem, 'its body is not text, so the accounts it names cannot be read');
    assert.equal(requestAccounts(req({ body: 'x AaViD y', bodyType: 'raw' })).problem, 'its body (of a kind this guard cannot read) mentions an aavid');
    assert.equal(requestAccounts(req({ body: 'nothing here', bodyType: 'raw' })).problem, null);
    assert.equal(requestAccounts(req({ body: '{', bodyType: 'json' })).problem, 'its JSON body is not valid JSON');
    assert.match(requestAccounts(req({ body: '{"aavid":[1]}', bodyType: 'json' })).problem, /holds something that is not an account id/);
    assert.match(requestAccounts(req({ body: `${'['.repeat(70)}${']'.repeat(70)}`, bodyType: 'json' })).problem, /nested too deeply/);
    assert.equal(requestAccounts(req({ body: `${'['.repeat(60)}${']'.repeat(60)}`, bodyType: 'json' })).problem, null, 'a deep body that fits is read');
    // JSON held in a string (G4-06): a value of the query or of a form, a string inside a JSON body, nested — the keys are read there too
    const inner = JSON.stringify({ aavid: OTHER_AAVID });
    assert.deepEqual(requestAccounts(req({ url: `${base}?aavid=${AAVID}&filter=${encodeURIComponent(inner)}` })), { accounts: [AAVID, OTHER_AAVID], problem: null });
    assert.deepEqual(requestAccounts(req({ body: new URLSearchParams({ aavid: AAVID, filter: inner }).toString(), bodyType: 'form' })), { accounts: [AAVID, OTHER_AAVID], problem: null });
    assert.deepEqual(requestAccounts(req({ body: JSON.stringify({ aavid: AAVID, filter: inner }), bodyType: 'json' })), { accounts: [AAVID, OTHER_AAVID], problem: null });
    assert.deepEqual(requestAccounts(req({ body: JSON.stringify({ aavid: AAVID, a: JSON.stringify({ b: inner }) }), bodyType: 'json' })), { accounts: [AAVID, OTHER_AAVID], problem: null });
    assert.deepEqual(requestAccounts(req({ body: JSON.stringify({ list: JSON.stringify([{ AAVID: OTHER_AAVID }]) }), bodyType: 'json' })), { accounts: [OTHER_AAVID], problem: null });
    // text that only looks like JSON is text, and JSON without an account names none
    assert.deepEqual(requestAccounts(req({ body: JSON.stringify({ aavid: AAVID, note: '{ not json aavid: 1', other: '[1,2', ok: JSON.stringify({ status: 1 }) }), bodyType: 'json' })), { accounts: [AAVID], problem: null });
    // an account key inside that holds something that is not an id is a problem there too; nested deeper than it is read is a problem, not a silence
    assert.match(requestAccounts(req({ body: JSON.stringify({ a: JSON.stringify({ aavid: [1] }) }), bodyType: 'json' })).problem, /holds something that is not an account id/);
    const deep = [1, 2, 3, 4, 5, 6].reduce((text) => JSON.stringify({ x: text }), JSON.stringify({ aavid: OTHER_AAVID }));
    assert.match(requestAccounts(req({ body: JSON.stringify({ aavid: AAVID, a: deep }), bodyType: 'json' })).problem, /JSON held in strings nested too deeply/);
    // a problem found in a value of the URL or of a form is not lost whatever kind of body follows it (none, raw, JSON, form)
    const tooDeep = encodeURIComponent(deep);
    assert.match(requestAccounts(req({ url: `${base}?filter=${tooDeep}` })).problem, /nested too deeply/, 'no body');
    assert.match(requestAccounts(req({ url: `${base}?filter=${tooDeep}`, body: 'hello', bodyType: 'raw' })).problem, /nested too deeply/, 'a raw body that says nothing');
    assert.match(requestAccounts(req({ url: `${base}?filter=${tooDeep}`, body: '{"x":1}', bodyType: 'json' })).problem, /nested too deeply/, 'a JSON body with no problem of its own');
    assert.match(requestAccounts(req({ body: `filter=${tooDeep}`, bodyType: 'form' })).problem, /nested too deeply/, 'a form');
    assert.match(requestAccounts(req({ url: `${base}?filter=${tooDeep}`, body: '{"a":', bodyType: 'json' })).problem, /its JSON body is not valid JSON/, 'the body\'s own problem comes first');
    // hostile text ends quickly and says so
    const t0 = Date.now();
    assert.notEqual(requestAccounts(req({ body: `{"a":"${'\\"'.repeat(200000)}`, bodyType: 'json' })).problem, null);
    assert.ok(Date.now() - t0 < 2000);
    // `api` still asks about the FIRST account it finds; that is what requestAavid is for
    assert.equal(requestAavid(req({ url: `${base}?aavid=${AAVID}&aavid=${OTHER_AAVID}` })), AAVID);
});

test('api on 千川: a request that ALSO names another account than the one the identity check asked about is not covered by it — usage error, nothing but the identity request is sent', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: '1.0.0.1' } });
    const argv = (path, ...extra) => ['api', '--site', 'qianchuan', '--path', path, '--method', 'POST', '--execute', ...httpArgs(file), '--expect-shop-id', SHOP, ...extra];
    for (const [label, args] of [
        ['the query names one account, the body another', argv('/ad/probe', '--query', JSON.stringify({ aavid: AAVID }), '--body', JSON.stringify({ aavid: OTHER_AAVID, x: 1 }))],
        ['the same key twice in the URL', argv(`/ad/probe?aavid=${AAVID}&aavid=${OTHER_AAVID}`, '--body', JSON.stringify({ x: 1 }))],
        ['the key in another case in the body, the query holds the checked one', argv('/ad/probe', '--query', JSON.stringify({ aavid: AAVID }), '--body', JSON.stringify({ AAVID: OTHER_AAVID }))],
    ]) {
        const f = platform();
        const r = await run(args, { fetch: f });
        assert.equal(r.code, 2, `${label}: ${r.err}`);
        assert.deepEqual(paths(f), [IDENTITY_PATH.qianchuan], `${label}: only the identity request was sent`);
        assert.match(r.err, /does not cover this request/, label);
    }
    // a body this guard cannot read that mentions an aavid: already the identity check cannot say which account to ask about — nothing is sent at all
    const raw = platform();
    const rr = await run(argv('/ad/probe', '--query', JSON.stringify({ aavid: AAVID }), '--body-type', 'raw', '--body', 'x aavid y'), { fetch: raw });
    assert.equal(rr.code, 2, rr.err);
    assert.deepEqual(paths(raw), [], 'nothing was sent');
    // one account, in the query or in the body, is what it was
    const ok = platform();
    const r = await run(argv('/ad/probe', '--query', JSON.stringify({ aavid: AAVID }), '--body', JSON.stringify({ aavid: AAVID, x: 1 })), { fetch: ok });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(ok), [IDENTITY_PATH.qianchuan, '/getSecsdkCsrfToken', '/ad/probe'], 'the identity request, the anti-forgery token request, the request');
    // ... but a request that names NONE is not covered: the identity check asked about the account of the session, and nothing says this request acts as it (G4-07) — usage error,
    // nothing but the identity request is sent (WRITE-PLAN section 4 item 9: "at least one aavid; api --execute the same")
    const only = platform();
    const r2 = await run(argv('/ad/probe', '--body', JSON.stringify({ x: 1 })), { fetch: only });
    assert.equal(r2.code, 2, r2.err);
    assert.match(r2.err, /the identity check does not cover this request: it names no advertiser account, so the identity check cannot be shown to cover it; nothing but the identity request was sent/);
    assert.deepEqual(paths(only), [IDENTITY_PATH.qianchuan]);
    // another site, or no --expect-*: no identity check was made for an account, so there is nothing to be beyond
    const none = platform();
    const r3 = await run(['api', '--site', 'qianchuan', '--path', '/ad/probe', '--method', 'POST', '--execute', ...httpArgs(file), '--query', JSON.stringify({ aavid: AAVID }), '--body', JSON.stringify({ aavid: OTHER_AAVID })], { fetch: none });
    assert.equal(r3.code, 0, r3.err);
});

test('api --body / --query: a whole number JSON would round to another number is refused before anything is sent — a 19-digit id typed as a number is not the id that would go out', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: '1.0.0.1' } });
    const f = platform();
    for (const [flag, value] of [['--body', '{"ad_id":7290000000000000001,"aavid":7000000000000000001}'], ['--query', '{"id":7290000000000000001}'], ['--body', '{"items":[{"n":[-7290000000000000001]}]}']]) {
        const r = await run(['api', '--site', 'qianchuan', '--path', '/ad/probe', '--method', 'POST', '--execute', ...httpArgs(file), '--expect-shop-id', SHOP, flag, value], { fetch: f });
        assert.equal(r.code, 2, `${flag} ${value}: ${r.err}`);
        assert.match(r.err, /holds a whole number that JSON would round to another number/);
        assert.match(r.err, /as a string/);
    }
    assert.equal(f.calls.length, 0, 'not even the identity request went out');
    // the same for a preview: a dry run of a command line is a dry run of the real one
    const p = await run(['api', '--site', 'fxg', '--path', '/x', '--method', 'POST', '--body', '{"id":7290000000000000001}'], {});
    assert.equal(p.code, 2);
    // an id as a string, a number that is exact (even ones above 2^53 that a double can hold), and everything that is not a whole number, are left alone
    const fine = platform();
    const r2 = await run(['api', '--site', 'qianchuan', '--path', '/ad/probe', '--method', 'POST', '--execute', ...httpArgs(file), '--body', '{"id":"7290000000000000001","even":9300000000000002,"small":12,"frac":1.5,"exp":1e21,"neg":-3,"list":[1,2]}'], { fetch: fine });
    assert.equal(r2.code, 0, r2.err);
    const sent = fine.calls.at(-1);
    assert.equal(JSON.parse(sent.body).even, 9300000000000002);
    assert.equal(JSON.parse(sent.body).id, '7290000000000000001');
});

test('accountsBeyondCheck: only a 千川 request under an identity check that names another account, or names accounts in a way the guard cannot read, is beyond it', () => {
    const check = { verdict: 'MATCH' };
    Object.defineProperty(check, 'askedAavid', { value: AAVID, enumerable: false });
    const t = { identityCheck: check };
    const req = (over) => ({ method: 'POST', url: 'https://qianchuan.jinritemai.com/ad/x', headers: [], body: null, bodyType: null, ...over });
    // nothing to be beyond: the account it asked about, none at all, another site, no check made
    assert.equal(accountsBeyondCheck(t, SITES.qianchuan, req({ url: `https://qianchuan.jinritemai.com/ad/x?aavid=${AAVID}` })), null);
    // (a request that names no account at all is not covered either, under a check that was made for an account — G4-07, see below)
    assert.equal(accountsBeyondCheck(t, SITES.fxg, req({ url: `https://qianchuan.jinritemai.com/ad/x?aavid=${OTHER_AAVID}` })), null, 'another site has no advertiser account');
    assert.equal(accountsBeyondCheck({}, SITES.qianchuan, req({ url: `https://qianchuan.jinritemai.com/ad/x?aavid=${OTHER_AAVID}` })), null, 'no identity check was made for an account');
    assert.equal(accountsBeyondCheck(undefined, SITES.qianchuan, req({ url: `https://qianchuan.jinritemai.com/ad/x?aavid=${OTHER_AAVID}` })), null);
    // beyond it
    assert.match(accountsBeyondCheck(t, SITES.qianchuan, req({ url: `https://qianchuan.jinritemai.com/ad/x?aavid=${AAVID}`, body: JSON.stringify({ aavid: OTHER_AAVID }), bodyType: 'json' })), /names an advertiser account other than the one the identity check asked about/);
    assert.match(accountsBeyondCheck(t, SITES.qianchuan, req({ url: `https://qianchuan.jinritemai.com/ad/x?aavid=${OTHER_AAVID}` })), /other than the one/);
    assert.match(accountsBeyondCheck(t, SITES.qianchuan, req({ body: 'x aavid y', bodyType: 'raw' })), /the accounts it names cannot be read \(its body \(of a kind this guard cannot read\) mentions an aavid\)/);
    assert.match(accountsBeyondCheck(t, SITES.qianchuan, req({ body: { aavid: 1 }, bodyType: 'json' })), /the accounts it names cannot be read \(its body is not text/);
    // a request that names NO account is not what the check vouched for: it asked about the account of the tab or the session, and this request does not say it acts as that one (G4-07)
    assert.match(accountsBeyondCheck(t, SITES.qianchuan, req()), /^it names no advertiser account, so the identity check cannot be shown to cover it$/);
    assert.match(accountsBeyondCheck(t, SITES.qianchuan, req({ body: '{"x":1}', bodyType: 'json' })), /names no advertiser account/);
    // ... and only under a check that was made for an account
    assert.equal(accountsBeyondCheck({ identityCheck: { verdict: 'MATCH' } }, SITES.qianchuan, req()), null, 'a check that asked about no account vouches for none');
    // a request the guard cannot even look at (a field that throws when read) is not covered either
    assert.equal(accountsBeyondCheck(t, SITES.qianchuan, { method: 'POST', url: 'https://qianchuan.jinritemai.com/ad/x', get body() { throw new Error('boom'); } }), 'the accounts it names cannot be read');
});
