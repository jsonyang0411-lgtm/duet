import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchPatterns, pauseAction } from '../src/commands/capture.mjs';
import { logoutRequest } from '../src/capture-script.mjs';
import { TAB, URL_, miniChrome, runCapture } from './capture-helpers.mjs';
import { ACT, DONE, fakeDriver, runScript, scriptArgv, scriptFile } from './capture-script-helpers.mjs';

// `capture --script`, I5: while a script runs a request of ANY method whose path says logout, and a navigation to a page of LOGOUT_PAGES, is failed by the interception (a navigation is
// answered 204 so that the page stays). The page driver refuses a link, a form or a control that says so, but cannot stop a button whose own script sends the tab there — and --block-writes lets
// a GET through. And I8: a capture without --script is what it was.
const PAGE = () => miniChrome({ tab: { targetId: TAB, href: URL_('/a/b') } });
const ORDER_ENTRY = '/ffa/govern-order-report/order_entry';
const answered = (page, method) => page.sent.filter((s) => s.method === method).map((s) => s.params.requestId);

test('logoutRequest: a path that says logout, whatever the case, the method or the escapes — and a navigation to a LOGOUT_PAGES page of the run\'s own site; the query, the host and other words are not the path', () => {
    for (const url of ['https://fxg.jinritemai.com/passport/web/logout/', 'https://x.example.com/a/LogOut', 'https://x.example.com/a/%6Cogout', 'https://x.example.com/ecomauth/loginv1/logout?x=1', 'https://x.example.com/logout', 'https://x.example.com/a/logout.json']) {
        for (const type of ['XHR', 'Document', 'Fetch', 'Ping', 'Other', undefined]) assert.deepEqual(logoutRequest(url, 'fxg', type), { why: 'a request that says logout' }, `${url} as ${type}`);
    }
    for (const url of ['https://x.example.com/a/list?next=/logout', 'https://logout.example.com/a/list', 'https://x.example.com/a/log-out', 'https://x.example.com/a/log_out', 'https://x.example.com/', 'not a url', '']) {
        assert.equal(logoutRequest(url, 'fxg', 'XHR'), null, url);
    }
    const page = `https://fxg.jinritemai.com${ORDER_ENTRY}`;
    assert.deepEqual(logoutRequest(page, 'fxg', 'Document'), { why: 'a page that logs the session out when it is opened' });
    assert.deepEqual(logoutRequest(`${page}/x?y=1`, 'fxg', 'Document'), { why: 'a page that logs the session out when it is opened' });
    assert.deepEqual(logoutRequest(`http://127.0.0.1:1234${ORDER_ENTRY}`, 'fxg', 'Document'), { why: 'a page that logs the session out when it is opened' }, 'the path decides, not the origin (the real-browser table serves it locally)');
    assert.equal(logoutRequest(page, 'fxg', 'XHR'), null, 'only a navigation: the page logs out when it is OPENED');
    assert.equal(logoutRequest(page, 'qianchuan', 'Document'), null, 'the page is a page of another site\'s list');
    assert.equal(logoutRequest(`${page}2`, 'fxg', 'Document'), null, 'a path that merely starts with it');
});

test('pauseAction: with the logout guard on a request that says logout is failed whatever its method — a --block text and a write after arming keep their own reasons — and with the guard off nothing is new', () => {
    const guard = { logoutGuard: true, siteId: 'fxg' };
    assert.deepEqual(pauseAction({ method: 'GET', url: 'https://x.example.com/a/logout', type: 'XHR', ...guard }), { action: 'fail', reason: 'logout', pattern: null });
    assert.deepEqual(pauseAction({ method: 'OPTIONS', url: 'https://x.example.com/a/logout', type: 'Other', writesArmed: true, ...guard }), { action: 'fail', reason: 'logout', pattern: null });
    assert.deepEqual(pauseAction({ method: 'GET', url: `https://fxg.jinritemai.com${ORDER_ENTRY}`, type: 'Document', ...guard }), { action: 'fail', reason: 'logout', pattern: null });
    assert.deepEqual(pauseAction({ method: 'GET', url: 'https://x.example.com/a/list', type: 'XHR', ...guard }), { action: 'continue', reason: 'read', pattern: null }, 'a read goes on');
    assert.deepEqual(pauseAction({ method: 'POST', url: 'https://x.example.com/a/logout', type: 'XHR', writesArmed: true, ...guard }), { action: 'fail', reason: 'write', pattern: null }, 'a write after arming is a write');
    assert.deepEqual(pauseAction({ method: 'GET', url: 'https://x.example.com/a/logout', type: 'XHR', blocks: ['/logout'], ...guard }), { action: 'fail', reason: 'pattern', pattern: '/logout' }, 'a --block text names itself first');
    assert.deepEqual(pauseAction({ method: 'GET', url: 'https://x.example.com/a/logout', type: 'XHR' }), { action: 'continue', reason: 'read', pattern: null }, 'no guard: as it always was');
    assert.deepEqual(pauseAction({ method: 'GET', url: 'https://x.example.com/a/logout', type: 'XHR', logoutGuard: false, siteId: 'fxg' }), { action: 'continue', reason: 'read', pattern: null });
    assert.deepEqual(pauseAction({ method: 'POST', url: 'https://x.example.com/a/list', writesArmed: true }), { action: 'fail', reason: 'write', pattern: null });
    assert.deepEqual(pauseAction({ method: 'GET', url: undefined, ...guard }), { action: 'continue', reason: 'read', pattern: null }, 'a request with no address is not a logout');
});

test('I5: while a script runs — and until the interception ends — a GET that says logout is failed (XHR) and a navigation to a LOGOUT_PAGES page is answered 204, recorded as they are paused; reads go on; what was stopped is no logout call (exit stays 0)', async () => {
    const page = PAGE();
    const f = fakeDriver({ run: async () => {
        page.pageSends('l1', 'GET', URL_('/passport/web/logout/'));
        page.pageSends('l2', 'GET', URL_('/ecomauth/loginv1/LOGOUT?x=1'), { type: 'Fetch', fetchType: 'XHR' });
        page.pageSends('n1', 'GET', URL_(ORDER_ENTRY), { type: 'Document', fetchType: 'Document' });
        page.pageSends('r1', 'GET', URL_('/stock/list'));
        page.pageSends('w1', 'POST', URL_('/passport/web/logout/'));
        await page.wait(30);
        return { ...DONE };
    } });
    const r = await runScript(scriptArgv(scriptFile(ACT)), [async () => {}, async (p) => {
        // after the script: the interception is still on and so is the guard
        p.pageSends('late', 'GET', URL_('/passport/web/logout/'));
        await p.wait(20);
    }], { page, pageDriver: f.pageDriver });
    assert.equal(r.code, 0, r.err);
    const failed = answered(page, 'Fetch.failRequest');
    const fulfilled = answered(page, 'Fetch.fulfillRequest');
    const continued = answered(page, 'Fetch.continueRequest');
    assert.deepEqual(failed.sort(), ['fetch-l1', 'fetch-l2', 'fetch-late', 'fetch-w1'], 'the GETs that say logout and the POST: failed');
    assert.deepEqual(fulfilled, ['fetch-n1'], 'the navigation to the order-report page: answered, so the page stays');
    assert.equal(page.sent.find((s) => s.method === 'Fetch.fulfillRequest').params.responseCode, 204);
    assert.deepEqual(continued, ['fetch-r1'], 'the read went on');
    const byReason = (reason) => r.result.blockedRaw.filter((b) => b.reason === reason).map((b) => `${b.method} ${new URL(b.url).pathname}`).sort();
    assert.deepEqual(byReason('logout'), ['GET /ecomauth/loginv1/LOGOUT', 'GET /passport/web/logout/', 'GET /passport/web/logout/', `GET ${ORDER_ENTRY}`].sort(), 'recorded with the reason that names the guard');
    assert.deepEqual(byReason('write'), ['POST /passport/web/logout/']);
    assert.ok(r.result.blockedRaw.every((b) => b.answered === true));
    assert.deepEqual(r.result.blockWrites.logoutGuard, { active: true, intercepted: 4 });
    assert.equal(r.result.logoutCalls, undefined, 'a logout this run failed logged nobody out');
    assert.match(r.err, /\[BLOCKED\] GET https:\/\/fxg\.jinritemai\.com\/passport\/web\/logout\/ — recorded and failed, nothing sent to the platform — a request that says logout: the page tried to end the session, the logout guard of the script stopped it/);
    assert.match(r.err, new RegExp(`\\[BLOCKED\\] GET https://fxg\\.jinritemai\\.com${ORDER_ENTRY} — recorded and answered 204 \\(the page stays\\), nothing sent to the platform — a page that logs the session out when it is opened: the page tried to end the session, the logout guard of the script stopped it`));
    assert.deepEqual(page.chrome.leftBrowser, [], 'nothing of it left the browser (the model counts every request it did not pause)');
});

test('I5: a request that says logout and could NOT be failed is not counted as stopped: it is released, listed in notFailed, the run says so and exits 1 — the guard does not claim what the browser did not confirm', async () => {
    const page = PAGE();
    page.chrome.failFor.add('fetch-l1'); // the browser refuses the answer that would fail it: Invalid InterceptionId
    const f = fakeDriver({ run: async () => { page.pageSends('l1', 'GET', URL_('/passport/web/logout/')); await page.wait(30); return { ...DONE }; } });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page, pageDriver: f.pageDriver });
    assert.equal(r.code, 1, 'a paused request that could not be failed may have reached the platform');
    assert.deepEqual(r.result.blockWrites.logoutGuard, { active: true, intercepted: 0 }, 'not confirmed: not counted');
    assert.equal(r.result.blockedRaw[0].answered, false);
    assert.equal(r.result.blockWrites.notFailed.length, 1);
    assert.match(r.err, /\[RELEASED\] GET https:\/\/fxg\.jinritemai\.com\/passport\/web\/logout\/ — could not be failed/);
});

test('I5: the guard is the script\'s: it is off for a script that was not run (here: refused for an uncovered item), and a request that is not paused is untouched', async () => {
    const page = miniChrome({ targetInfos: [{ targetId: 'SHARED1', type: 'shared_worker', url: URL_('/shared.js') }], tab: { targetId: TAB, href: URL_('/a/b') } });
    const f = fakeDriver();
    const r = await runScript(scriptArgv(scriptFile(ACT)), [async () => {}, async (p) => { p.pageSends('l1', 'GET', URL_('/passport/web/logout/')); await p.wait(20); }], { page, pageDriver: f.pageDriver });
    assert.equal(f.calls.length, 0);
    assert.deepEqual(answered(page, 'Fetch.continueRequest'), ['fetch-l1'], 'no script: a read goes on, as it always did');
    assert.equal(r.result.blockWrites.logoutGuard.active, false);
    assert.equal(r.result.blockWrites.logoutGuard.intercepted, 0);
});

// ---- REG-02: the guard in the sessions of other targets, and what the rule is (a substring, on purpose)

test('REG-02: the logout guard holds in the session of a frame of another site and for a dedicated worker too — a GET that says logout and a navigation to a LOGOUT_PAGES page, paused in the frame\'s own session, are failed and answered 204 there; a worker\'s GET (paused in the session of the frame that made it) is failed — and none of it leaves the browser', async () => {
    const page = PAGE();
    const f = fakeDriver({ run: async () => {
        const frame = page.attachChild({ sessionId: 'S1', kind: 'iframe', url: 'https://other.example.com/frame', targetId: 'FR1' });
        await frame.ready();
        const worker = page.attachChild({ sessionId: 'W1', kind: 'worker', url: URL_('/w.js'), targetId: 'WK1' });
        await worker.ready();
        frame.pageSends('fl1', 'GET', 'https://other.example.com/passport/web/logout/');
        frame.pageSends('fn1', 'GET', URL_(ORDER_ENTRY), { type: 'Document', fetchType: 'Document' });
        worker.pageSends('wl1', 'GET', URL_('/passport/web/logout/'), { pauseIn: null });
        frame.pageSends('fr1', 'GET', 'https://other.example.com/list');
        await page.wait(40);
        return { ...DONE };
    } });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page, pageDriver: f.pageDriver });
    assert.equal(r.code, 0, r.err);
    const inFrame = (method) => page.sent.filter((c) => c.method === method && c.sessionId === 'S1').map((c) => c.params.requestId).sort();
    assert.deepEqual(inFrame('Fetch.failRequest'), ['fetch-fl1'], 'in the frame\'s session: the GET that says logout is failed');
    assert.deepEqual(inFrame('Fetch.fulfillRequest'), ['fetch-fn1'], 'and the navigation to the page that logs out is answered 204');
    assert.deepEqual(inFrame('Fetch.continueRequest'), ['fetch-fr1'], 'a read goes on');
    assert.deepEqual(page.sent.filter((c) => c.method === 'Fetch.failRequest' && !c.sessionId).map((c) => c.params.requestId), ['fetch-wl1'], 'the worker\'s GET, paused in the page\'s session, is failed');
    assert.deepEqual(r.result.blockWrites.logoutGuard, { active: true, intercepted: 3 });
    assert.equal(r.result.logoutCalls, undefined);
    assert.deepEqual(page.chrome.leftBrowser, [], 'nothing of it left the browser');
    const reasons = r.result.blockedRaw.map((b) => `${b.reason}${b.context ? `:${b.context.kind}` : ''}`).sort();
    assert.deepEqual(reasons, ['logout', 'logout:iframe', 'logout:iframe']);
});

test('REG-02 / SW-04 (documented limits, pinned): the rule is a substring on purpose — a path that contains "logout" in any way is failed (/api/dialogOutput, /api/catalogoutput/list) — and the LOGOUT_PAGES rule is the run\'s own site and the path as the browser spells it: an escaped, differently cased or double-slashed spelling of the page, and the page under another --site, are not recognised', () => {
    for (const path of ['/api/dialogOutput', '/api/catalogoutput/list', '/doLogout', '/a/logoutAll', '/a/b/logout.json']) assert.deepEqual(logoutRequest(`https://x.example.com${path}`, 'fxg', 'XHR'), { why: 'a request that says logout' }, path);
    const at = (path, site = 'fxg', type = 'Document') => logoutRequest(`https://fxg.jinritemai.com${path}`, site, type);
    assert.notEqual(at(ORDER_ENTRY), null, 'the page as the list spells it');
    for (const path of ['/ffa/govern-order-report/order%5Fentry', '/FFA/Govern-Order-Report/ORDER_ENTRY', '/ffa/govern-order-report//order_entry', '//ffa/govern-order-report/order_entry']) assert.equal(at(path), null, `${path}: not recognised (documented: the path as the browser spells it)`);
    for (const site of ['qianchuan', 'compass', 'buyin', 'haohuo']) assert.equal(at(ORDER_ENTRY, site), null, `--site ${site}: the page list is the run's own site's`);
});

test('SW-03 (a documented limit, pinned): the interception pauses six request types — XHR, fetch, ping, other, navigations, CSP reports — so the logout guard sees only those; an image, a script, a stylesheet, a font, a media file, an EventSource, a prefetch from a logout address are not paused, and the help says so', () => {
    const types = fetchPatterns({ armed: true }).map((p) => p.resourceType);
    assert.deepEqual(types, ['XHR', 'Fetch', 'Ping', 'Other', 'Document', 'CSPViolationReport']);
    for (const type of ['Image', 'Script', 'Stylesheet', 'Font', 'Media', 'EventSource', 'Prefetch']) assert.equal(types.includes(type), false, `${type} is not paused`);
});

// ---- I8: nothing changes without --script

test('I8: a capture without --script never touches the page driver — not its functions, not the stand-in handed to the run — and its result has no driver, no logoutGuard and the blockWrites keys it always had', async () => {
    const trap = new Proxy({}, { get() { throw new Error('the page driver was touched'); }, has() { throw new Error('the page driver was touched'); }, ownKeys() { throw new Error('the page driver was touched'); } });
    const page = miniChrome();
    const r = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1'], [async () => {}, async (p) => { p.pageSends('l1', 'GET', URL_('/passport/web/logout/')); p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: { postData: '{"sku":1}' } }); await p.wait(20); }], { page, pageDriver: trap });
    assert.equal(r.code, 77, 'a GET that says logout went out (nothing stops it without a script): LOGOUT_CALLED, as it always was');
    assert.deepEqual(r.result.logoutCalls, ['fxg.jinritemai.com/passport/web/logout/']);
    assert.equal(Object.hasOwn(r.result, 'driver'), false);
    assert.equal(Object.hasOwn(r.result.blockWrites, 'logoutGuard'), false);
    assert.deepEqual(Object.keys(r.result.blockWrites), ['armAfterSeconds', 'armed', 'complete', 'notCovered', 'bypassServiceWorker', 'interceptedWrites', 'notFailed', 'connectionLost', 'autoAttach', 'attached', 'uncovered', 'beforeArming', 'escaped', 'servedByServiceWorker', 'afterWindow', 'websocketFrames', 'note']);
    // (notSent came with QP-E01 — the requests the browser refused before they left — for every run that intercepts, with a script or without: it is no part of the script's)
    assert.deepEqual(Object.keys(r.result), ['sensitive', 'site', 'seconds', 'filter', 'requests', 'endpoints', 'logoutCalls', 'blocked', 'blockedRaw', 'notBlocked', 'notSent', 'blockWrites']);
    assert.deepEqual(answered(page, 'Fetch.continueRequest'), ['fetch-l1'], 'a GET that says logout goes on: the guard belongs to a script');
    assert.deepEqual(answered(page, 'Fetch.failRequest'), ['fetch-w1']);
    assert.equal(r.result.blockedRaw[0].reason, 'write');
    assert.doesNotMatch(r.err, /\[SCRIPT|\[DRIVER|logout guard/);
    assert.match(r.err.split('\n').find((l) => l.startsWith('[ARMED]')), /; make the change in the page now$/, 'the [ARMED] line keeps its go-ahead');
    assert.match(r.err.split('\n')[0], /; NOTHING is intercepted yet: change nothing in the page until a line says "make the change in the page now" \(in about 1s\)$/, 'and the first line its words');
});

test('I8: the stand-in is only looked at when --script is given: --script-despite-uncovered alone is refused before the driver is touched, and a plain --url run takes no part in any of it', async () => {
    const trap = new Proxy({}, { get() { throw new Error('the page driver was touched'); }, has() { throw new Error('the page driver was touched'); }, ownKeys() { throw new Error('the page driver was touched'); } });
    const r = await runCapture(['--url', '/a/b', '--block-writes', '--seconds', '4', '--arm-after', '1'], [async () => {}, async () => {}], { page: PAGE(), pageDriver: trap });
    assert.equal(r.code, 0, r.err);
    assert.equal(Object.hasOwn(r.result, 'driver'), false);
});
