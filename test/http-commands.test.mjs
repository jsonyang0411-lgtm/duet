import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { writeSessionFile } from '../src/session.mjs';

// The platform is a stand-in fetch; the CDP endpoint is a closed port, so any attempt to reach a browser fails
// loudly. Every cookie, account and id here is made up.
const DEAD_CDP = 'http://127.0.0.1:9';

const cookie = (name, value, extra = {}) => ({
    name, value, domain: 'jinritemai.com', path: '/', hostOnly: false, secure: true, httpOnly: true, sameSite: null, expires: null, ...extra,
});
const entry = (over = {}) => ({
    source: 'chrome-cdp', exportedAt: '2026-09-29T01:00:00.000Z', browser: 'Chrome/153.0.0.0', userAgent: 'UA-TEST/1', context: {},
    cookies: [cookie('sessionid', 'FAKE-SESSION-VALUE'), cookie('csrf_session_id', 'FAKE-CSRF-VALUE')], ...over,
});

function sessionAt(sites) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-http-cmd-'));
    const file = path.join(dir, 'session.json');
    writeSessionFile(file, { sites });
    return file;
}

function fakeFetch(handler) {
    const calls = [];
    const fn = async (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers, body: init.body });
        const out = handler({ url: new URL(url), init, n: calls.length });
        if (out instanceof Response) return out;
        return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    fn.calls = calls;
    return fn;
}

async function run(argv, { fetch, env = {}, extra = {} } = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
        env: { DY_CDP_ENDPOINT: DEAD_CDP, DY_HTTP_MIN_INTERVAL_MS: '0', ...env }, fetch, ...extra,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const productsAnswer = (page, total, size) => ({
    st: 0, code: 0, msg: '', total, page, size,
    data: Array.from({ length: Math.max(0, Math.min(size, total - page * size)) }, (_, i) => ({ product_id: `p${page * size + i}`, name: 'n', status: 0, check_status: 3 })),
});

test('fxg products over HTTP runs with the browser unreachable, sends the session\'s cookies, and reports how it travelled', async () => {
    const file = sessionAt({ fxg: entry() });
    const fetch = fakeFetch(({ url }) => productsAnswer(Number(url.searchParams.get('page')), 3, 2));
    const r = await run(['fxg', 'products', '--transport', 'http', '--session-file', file, '--page-size', '2'], { fetch });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.rows.map((x) => x.productId), ['p0', 'p1', 'p2']);
    assert.equal(res.complete, true);
    assert.equal(fetch.calls.length, 2);
    for (const c of fetch.calls) {
        assert.equal(c.method, 'GET');
        assert.equal(c.headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
        assert.equal(c.headers['user-agent'], 'UA-TEST/1');
        assert.equal(c.headers.referer, 'https://fxg.jinritemai.com/');
        assert.match(c.url, /^https:\/\/fxg\.jinritemai\.com\/product\/tproduct\/list\?/);
    }
    assert.equal(res.transport.kind, 'http');
    assert.equal(res.transport.pageSignature, false);
    assert.equal(res.transport.platformRequests, 2);
    assert.equal(res.transport.session.source, 'file');
    assert.equal(res.transport.session.cookies, 2);
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/, 'no cookie value reaches the terminal');
});

test('the same command on the page transport reports itself as page, and a missing --transport means page', async () => {
    const page = { async request() { return { sent: true, status: 200, text: JSON.stringify(productsAnswer(0, 1, 20)), responseURL: '', signing: {} }; }, close() {}, kind: 'page', requests: 1, describe() { return { kind: 'page', pageSignature: true, platformRequests: 1 }; } };
    const r = await run(['fxg', 'products'], { extra: { makeTransport: () => page } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().transport, { kind: 'page', pageSignature: true, platformRequests: 1 });
});

test('a wall stops a paging run at once: exit 76, and no further request goes out', async () => {
    const file = sessionAt({ fxg: entry() });
    const fetch = fakeFetch(({ url, n }) => (n === 2 ? new Response('{}', { status: 429 }) : productsAnswer(Number(url.searchParams.get('page')), 10, 1)));
    const r = await run(['fxg', 'products', '--transport', 'http', '--session-file', file, '--page-size', '1'], { fetch });
    assert.equal(r.code, 76);
    assert.match(r.err, /RISK_CONTROL.*rate-limit.*429/);
    assert.match(r.err, /do not retry/);
    assert.match(r.err, /had sent 2 platform requests/);
    assert.equal(fetch.calls.length, 2);
});

test('a login problem stops the run: a redirect to the login page is 77; a bare 401 is reported as HTTP 401 (exit 1)', async () => {
    const file = sessionAt({ fxg: entry() });
    const redirect = fakeFetch(() => new Response(null, { status: 302, headers: { location: 'https://fxg.jinritemai.com/login/common?x=SECRET-Q' } }));
    const a = await run(['fxg', 'products', '--transport', 'http', '--session-file', file], { fetch: redirect });
    assert.equal(a.code, 77);
    assert.match(a.err, /SESSION_EXPIRED.*login page \(https:\/\/fxg\.jinritemai\.com\/login\/common\)/);
    assert.doesNotMatch(a.err, /SECRET-Q/);
    assert.match(a.err, /session export/);
    assert.equal(redirect.calls.length, 1);
    const unauthorized = fakeFetch(() => new Response('{}', { status: 401 }));
    const b = await run(['fxg', 'products', '--transport', 'http', '--session-file', file], { fetch: unauthorized });
    assert.equal(b.code, 1, 'a 401 alone is not the platform saying the login is gone');
    assert.match(b.err, /HTTP_STATUS.*HTTP 401 with no business code/);
    const words = fakeFetch(() => new Response(JSON.stringify({ code: 10008, msg: '登录信息已失效，请重新登录~' }), { status: 200 }));
    assert.equal((await run(['fxg', 'products', '--transport', 'http', '--session-file', file], { fetch: words })).code, 77);
});

test('an empty body, a missing list and an HTML page are failures with a way to compare, never "no data"', async () => {
    const file = sessionAt({ fxg: entry() });
    const empty = await run(['fxg', 'products', '--transport', 'http', '--session-file', file], { fetch: fakeFetch(() => new Response('', { status: 200 })) });
    assert.equal(empty.code, 1);
    assert.match(empty.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(empty.err, /--transport page/);
    const noList = await run(['fxg', 'products', '--transport', 'http', '--session-file', file], { fetch: fakeFetch(() => ({ st: 0, code: 0, msg: '', total: 5 })) });
    assert.equal(noList.code, 1);
    assert.match(noList.err, /SCHEMA_MISMATCH.*"data" is missing/);
    assert.match(noList.err, /over HTTP no page signature is sent/, 'the note says an HTTP run\'s odd answer may be the session or the signature');
    assert.equal(noList.out, '', 'nothing is printed as a result');
    const html = await run(['fxg', 'products', '--transport', 'http', '--session-file', file],
        { fetch: fakeFetch(() => new Response('<html>hello</html>', { status: 200, headers: { 'content-type': 'text/html' } })) });
    assert.equal(html.code, 1);
    assert.match(html.err, /SCHEMA_MISMATCH/);
});

test('the platform\'s own refusal is passed through with its words', async () => {
    const file = sessionAt({ fxg: entry() });
    const r = await run(['fxg', 'products', '--transport', 'http', '--session-file', file], { fetch: fakeFetch(() => ({ code: 500, msg: '商品查询失败' })) });
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*code 500 — 商品查询失败/);
});

test('no session file, a file without the site, and an unsafe file each stop before anything is sent', async () => {
    const fetch = fakeFetch(() => { throw new Error('must not send'); });
    const missing = await run(['fxg', 'products', '--transport', 'http', '--session-file', path.join(os.tmpdir(), 'dy-none', 'session.json')], { fetch });
    assert.equal(missing.code, 2);
    assert.match(missing.err, /NO_SESSION_FILE/);
    assert.match(missing.err, /session export/);
    const wrongSite = sessionAt({ compass: entry() });
    const noSite = await run(['fxg', 'products', '--transport', 'http', '--session-file', wrongSite], { fetch });
    assert.equal(noSite.code, 77);
    assert.match(noSite.err, /NOT_LOGGED_IN.*no 抖店 \(fxg\) cookies/);
    const open = sessionAt({ fxg: entry() });
    fs.chmodSync(open, 0o644);
    const unsafe = await run(['fxg', 'products', '--transport', 'http', '--session-file', open], { fetch });
    assert.equal(unsafe.code, 2);
    assert.match(unsafe.err, /SESSION_FILE_PERMISSIONS/);
    assert.equal(fetch.calls.length, 0);
});

test('DY_SESSION_FILE names the default session file', async () => {
    const file = sessionAt({ fxg: entry() });
    const fetch = fakeFetch(({ url }) => productsAnswer(Number(url.searchParams.get('page')), 1, 20));
    const r = await run(['fxg', 'products', '--transport', 'http'], { fetch, env: { DY_SESSION_FILE: file } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().transport.session.file, file);
});

test('--transport flags: unknown value, page-only options with http, http-only options with page, both session sources', async () => {
    const file = sessionAt({ fxg: entry() });
    const fetch = fakeFetch(() => { throw new Error('must not send'); });
    const cases = [
        [['--transport', 'browser'], /--transport must be one of: page, http/],
        [['--transport', 'http', '--no-open', '--session-file', file], /--no-open applies to the page transport only/],
        [['--transport', 'page', '--session-file', file], /--session-file applies to --transport http only/],
        [['--session-from', 'chrome'], /--session-from applies to --transport http only/],
        [['--transport', 'http', '--session-file', file, '--session-from', 'chrome'], /not both/],
        [['--transport', 'http', '--session-from', 'firefox'], /takes "chrome"/],
    ];
    for (const [flags, message] of cases) {
        const r = await run(['fxg', 'products', ...flags], { fetch });
        assert.equal(r.code, 2, flags.join(' '));
        assert.match(r.err, message);
    }
    // Only `api` takes --login-page (for the public calls a login page itself makes); it is a page tab option.
    const login = await run(['api', '--site', 'fxg', '--path', '/x', '--transport', 'http', '--login-page', '--session-file', file, '--execute'], { fetch });
    assert.equal(login.code, 2);
    assert.match(login.err, /--login-page applies to the page transport only/);
    assert.equal(fetch.calls.length, 0);
    for (const argv of [['sign-check', '--site', 'compass', '--path', '/x', '--transport', 'http'], ['capture', '--site', 'fxg', '--transport', 'http'], ['doctor', '--transport', 'http']]) {
        assert.equal((await run(argv)).code, 2, `${argv[0]} has no HTTP form and takes no --transport`);
    }
});

test('DY_TRANSPORT=http sets the default for the named read commands but never for api', async () => {
    const file = sessionAt({ fxg: entry() });
    const fetch = fakeFetch(({ url }) => productsAnswer(Number(url.searchParams.get('page')), 1, 20));
    const named = await run(['fxg', 'products', '--session-file', file], { fetch, env: { DY_TRANSPORT: 'http' } });
    assert.equal(named.code, 0, named.err);
    assert.equal(named.json().transport.kind, 'http');
    // api can send anything, so it needs the flag itself: without it, it takes the page transport and finds no browser.
    const api = await run(['api', '--site', 'fxg', '--path', '/x', '--execute'], { fetch, env: { DY_TRANSPORT: 'http' } });
    assert.equal(api.code, 1);
    assert.match(api.err, /CDP_UNREACHABLE/);
    assert.equal(fetch.calls.length, 1, 'only the named command sent anything');
});

test('a command with no HTTP form is refused before anything is sent; the page transport is unaffected', async () => {
    const file = sessionAt({ buyin: entry() });
    const fetch = fakeFetch(() => { throw new Error('must not send'); });
    const unsupported = { 'buyin promotions': 'answers a request without the page signature with an empty 200' };
    const r = await run(['buyin', 'promotions', '--transport', 'http', '--session-file', file], { fetch, extra: { httpUnsupported: unsupported } });
    assert.equal(r.code, 2);
    assert.match(r.err, /buyin promotions has no HTTP form yet: answers a request without the page signature/);
    assert.match(r.err, /--transport page/);
    assert.equal(fetch.calls.length, 0);
    const page = { async request() { return { sent: true, status: 200, text: JSON.stringify({ st: 0, code: 0, data: [], total: 0 }), responseURL: '', signing: {} }; }, close() {} };
    const ok = await run(['buyin', 'promotions'], { extra: { httpUnsupported: unsupported, makeTransport: () => page } });
    assert.equal(ok.code, 0, ok.err);
});

test('api --transport http: a preview needs no session; an execution posts with the token step and says nothing was signed', async () => {
    const preview = await run(['api', '--site', 'fxg', '--path', '/x', '--transport', 'http', '--session-file', '/nowhere/session.json']);
    assert.equal(preview.code, 0);
    assert.equal(preview.json().executed, false);
    assert.equal(preview.json().transport, 'http');

    const file = sessionAt({ fxg: entry() });
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken'
        ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
        : { code: 0, msg: 'ok', data: { echo: 1 } }));
    const r = await run(['api', '--site', 'fxg', '--path', '/some/read', '--body', '{"page":1}', '--transport', 'http', '--session-file', file, '--execute'], { fetch });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['HEAD /getSecsdkCsrfToken', 'POST /some/read']);
    assert.equal(fetch.calls[1].headers['x-secsdk-csrf-token'], 'FAKE-TOKEN');
    const res = r.json();
    assert.equal(res.httpStatus, 200);
    assert.equal(res.signing.http, true);
    assert.equal(res.envelope.ok, true);
    assert.equal(res.transport.platformRequests, 2);
    assert.doesNotMatch(r.out + r.err, /FAKE-TOKEN|FAKE-SESSION-VALUE/);
});

test('api --transport http reports a wall as 76 and a login redirect as 77 without hiding the answer', async () => {
    const file = sessionAt({ fxg: entry() });
    const wall = await run(['api', '--site', 'fxg', '--path', '/x', '--transport', 'http', '--session-file', file, '--execute'],
        { fetch: fakeFetch(() => new Response('{"code":0}', { status: 200, headers: { 'x-vc-bdturing-parameters': '{}' } })) });
    assert.equal(wall.code, 76);
    assert.match(wall.err, /RISK_CONTROL\] verification/);
    assert.equal(wall.json().envelope.risk, 'verification');
    const login = await run(['api', '--site', 'fxg', '--path', '/x', '--transport', 'http', '--session-file', file, '--execute'],
        { fetch: fakeFetch(() => new Response(null, { status: 302, headers: { location: 'https://fxg.jinritemai.com/login/common' } })) });
    assert.equal(login.code, 77);
    assert.deepEqual(login.json().redirect, { status: 302, location: 'https://fxg.jinritemai.com/login/common' });
});

test('--session-from chrome takes the cookies from the browser for this run only, and says so', async () => {
    const fetch = fakeFetch(({ url }) => productsAnswer(Number(url.searchParams.get('page')), 1, 20));
    let asked = null;
    const readChromeSession = async (site, opts) => { asked = { site: site.id, endpoint: opts.endpoint }; return { tab: 'x', entry: entry({ source: 'chrome-cdp' }) }; };
    const r = await run(['fxg', 'products', '--transport', 'http', '--session-from', 'chrome'], { fetch, extra: { readChromeSession } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(asked, { site: 'fxg', endpoint: DEAD_CDP });
    assert.equal(r.json().transport.session.source, 'chrome');
    assert.equal(r.json().transport.session.file, undefined);
    assert.equal(fetch.calls[0].headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
});

test('千川 over HTTP takes the account and front-end version from the session; --aavid overrides; none is a usage error', async () => {
    const answer = { data: { adInfos: [], adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 10, totalNum: '0' } }, status_code: 0, message: 'success' };
    const stored = sessionAt({ qianchuan: entry({ context: { aavid: '5550001', gfversion: '9.9.9.1' } }) });
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,1' } }) : answer));
    const ok = await run(['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--transport', 'http', '--session-file', stored], { fetch });
    assert.equal(ok.code, 0, ok.err);
    const post = fetch.calls.find((c) => c.method === 'POST');
    assert.equal(new URL(post.url).searchParams.get('aavid'), '5550001');
    assert.equal(new URL(post.url).searchParams.get('gfversion'), '9.9.9.1');
    assert.equal(JSON.parse(post.body).aavid, '5550001');
    assert.equal(post.headers['x-secsdk-csrf-token'], 'FAKE-TOKEN');
    assert.equal(ok.json().transport.platformRequests, 2);

    const over = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? new Response(null, { status: 200 }) : answer));
    await run(['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--aavid', '777', '--transport', 'http', '--session-file', stored], { fetch: over });
    assert.equal(new URL(over.calls.find((c) => c.method === 'POST').url).searchParams.get('aavid'), '777');

    const bare = sessionAt({ qianchuan: entry() });
    const none = fakeFetch(() => { throw new Error('must not send'); });
    const r = await run(['qianchuan', 'uni-campaigns', '--transport', 'http', '--session-file', bare], { fetch: none });
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account: the session holds none/);
    assert.equal(none.calls.length, 0);
});

test('千川 over HTTP never asks list-optional (it needs the page signature); the diagnosis stays unknown and the result says why', async () => {
    const ad = (id) => ({ id, name: 'plan', marGoal: 1, smartBidType: 0, budget: '1000000', adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中', createTime: '1790000000', modifyTime: '1790000000' });
    // adStatsMap: every captured list-required answer carries it, an empty one as {} — a fixture without it is read as "the answer has no stats map" and says so in the notes
    const answer = { data: { adInfos: [ad('11'), ad('12')], adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 10, totalNum: '2' } }, status_code: 0, message: 'success' };
    const file = sessionAt({ qianchuan: entry({ context: { aavid: '5550001' } }) });
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? new Response(null, { status: 200 }) : answer));
    const r = await run(['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--transport', 'http', '--session-file', file], { fetch });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fetch.calls.filter((c) => c.url.includes('/list-optional')), [], 'list-optional was not sent');
    const res = r.json();
    assert.equal(res.optional, 'not asked over HTTP: list-optional needs the page signature');
    assert.deepEqual(res.listings[0].rows.map((x) => [x.id, x.status.switch, x.status.delivery, x.status.diagnosis]), [['11', 'on', '投放中', null], ['12', 'on', '投放中', null]]);
    assert.equal(res.listings[0].notes, undefined, 'not an error: it was never asked');
});

test('the real list of commands with no HTTP form refuses 百应 promotions before anything is sent', async () => {
    const file = sessionAt({ buyin: entry() });
    const fetch = fakeFetch(() => { throw new Error('must not send'); });
    const r = await run(['buyin', 'promotions', '--transport', 'http', '--session-file', file], { fetch });
    assert.equal(r.code, 2);
    assert.match(r.err, /buyin promotions has no HTTP form yet: 百应 enforces the page signature/);
    assert.match(r.err, /empty JSON body/);
    assert.equal(fetch.calls.length, 0);
    // api is not restricted: it sends what it is told to.
    const api = await run(['api', '--site', 'buyin', '--path', '/api/promotion/getList', '--transport', 'http', '--session-file', file, '--execute'], { fetch: fakeFetch(() => new Response('', { status: 200 })) });
    assert.equal(api.code, 0, api.err);
}
);

test('--credentials is a page-transport option and is refused with http; an old session earns a note, not a refusal', async () => {
    const file = sessionAt({ fxg: entry() });
    const none = fakeFetch(() => { throw new Error('must not send'); });
    const r = await run(['api', '--site', 'fxg', '--path', '/x', '--transport', 'http', '--credentials', 'include', '--session-file', file, '--execute'], { fetch: none });
    assert.equal(r.code, 2);
    assert.match(r.err, /--credentials applies to the page transport only/);
    assert.equal(none.calls.length, 0);

    const fetch = fakeFetch(({ url }) => productsAnswer(Number(url.searchParams.get('page')), 1, 20));
    const old = await run(['fxg', 'products', '--transport', 'http', '--session-file', file], { fetch, extra: { now: () => Date.parse('2026-09-30T05:00:00Z') } });
    assert.equal(old.code, 0, old.err);
    assert.match(old.err, /the fxg session was taken 28 hours ago; only a platform answer shows whether it still works/);
    const fresh = await run(['fxg', 'products', '--transport', 'http', '--session-file', file], { fetch, extra: { now: () => Date.parse('2026-09-29T02:00:00Z') } });
    assert.doesNotMatch(fresh.err, /hours ago/);
});

test('session status lists counts and ages, no values, and refuses an unsafe file', async () => {
    const file = sessionAt({ fxg: entry({ context: { aavid: '5550001' } }) });
    const r = await run(['session', 'status', '--session-file', file], { extra: { now: () => Date.parse('2026-09-29T03:00:00Z') } });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.exists, true);
    assert.equal(res.mode, '0600');
    assert.equal(res.sites.fxg.cookies, 2);
    assert.equal(res.sites.fxg.ageMinutes, 120);
    assert.deepEqual(res.sites.fxg.contextKeys, ['aavid']);
    assert.doesNotMatch(r.out, /FAKE-|5550001|UA-TEST/);
    const none = await run(['session', 'status', '--session-file', path.join(os.tmpdir(), 'dy-none-2', 's.json')]);
    assert.equal(none.code, 0);
    assert.equal(none.json().exists, false);
    fs.chmodSync(file, 0o666);
    assert.equal((await run(['session', 'status', '--session-file', file])).code, 2);
});

test('session export merges into the file, reports a logged-out site without failing the others, and prints no value', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-export-'));
    const file = path.join(dir, 'nested', 'session.json');
    const { DyError } = await import('../src/errors.mjs');
    const readChromeSession = async (site) => {
        if (site.id === 'compass') throw new DyError('NOT_LOGGED_IN', 'the 抖音电商罗盘 (compass) tab is on a login page', { exitCode: 77 });
        return { tab: `https://${site.id}.jinritemai.com/home`, entry: entry() };
    };
    const r = await run(['session', 'export', '--site', 'fxg,compass,buyin', '--session-file', file], { extra: { readChromeSession } });
    assert.equal(r.code, 1, 'one failed, two worked: partial');
    const res = r.json();
    assert.equal(res.written, true);
    assert.deepEqual(res.sites.map((s) => s.site), ['fxg', 'buyin']);
    assert.deepEqual(res.failed.map((f) => [f.site, f.code]), [['compass', 'NOT_LOGGED_IN']]);
    assert.doesNotMatch(r.out + r.err, /FAKE-/);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).sites).sort(), ['buyin', 'fxg']);

    // A second export of another site keeps what is there.
    const again = await run(['session', 'export', '--site', 'qianchuan', '--session-file', file], { extra: { readChromeSession: async () => ({ tab: 'x', entry: entry() }) } });
    assert.equal(again.code, 0, again.err);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).sites).sort(), ['buyin', 'fxg', 'qianchuan']);

    // Nothing worked: exit 77 when every failure is a login problem, and no file is written.
    const fresh = path.join(dir, 'other.json');
    const none = await run(['session', 'export', '--site', 'compass', '--session-file', fresh], { extra: { readChromeSession } });
    assert.equal(none.code, 77);
    assert.equal(fs.existsSync(fresh), false);
});

test('session export with the browser unreachable is a plain failure and leaves the file alone', async () => {
    const file = sessionAt({ fxg: entry() });
    const before = fs.readFileSync(file, 'utf8');
    const r = await run(['session', 'export', '--site', 'fxg', '--session-file', file]);
    assert.equal(r.code, 1);
    assert.match(r.err, /CDP_UNREACHABLE/);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('session export says what reading the existing file dropped, before rewriting it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-export-warn-'));
    const file = path.join(dir, 'session.json');
    fs.writeFileSync(file, JSON.stringify({ format: 'dy-session/1', sites: { fxg: null, nosuchsite: { cookies: [] }, compass: { cookies: [{ name: 'a', value: 'b' }, { name: 'ok', value: 'v', domain: 'jinritemai.com' }] } } }), { mode: 0o600 });
    const r = await run(['session', 'export', '--site', 'buyin', '--session-file', file], { extra: { readChromeSession: async () => ({ tab: 'x', entry: entry() }) } });
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /fxg: the entry is not an object and was dropped; it is not kept when the file is rewritten/);
    assert.match(r.err, /ignored an entry for the unknown site "nosuchsite"/);
    assert.match(r.err, /compass: 1 malformed cookie entries were dropped/);
    assert.equal(r.json().droppedFromExistingFile.length, 3);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).sites).sort(), ['buyin', 'compass']);
});

test('an api preview validates the transport flags like the real run', async () => {
    for (const [flags, message] of [
        [['--transport', 'htpp'], /--transport must be one of: page, http/],
        [['--transport', 'page', '--session-file', '/x/s.json'], /--session-file applies to --transport http only/],
        [['--transport', 'http', '--no-open'], /--no-open applies to the page transport only/],
    ]) {
        const r = await run(['api', '--site', 'fxg', '--path', '/x', ...flags]);
        assert.equal(r.code, 2, flags.join(' '));
        assert.match(r.err, message);
        assert.equal(r.out, '', 'no preview is printed for a command line that would not run');
    }
    const ok = await run(['api', '--site', 'fxg', '--path', '/x', '--transport', 'http']);
    assert.equal(ok.code, 0);
    assert.equal(ok.json().transport, 'http');
    assert.equal((await run(['api', '--site', 'fxg', '--path', '/x'])).json().transport, 'page');
});
