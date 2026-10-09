import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { failureText, help, notSentReason, pauseAction, reconcileWrites } from '../src/commands/capture.mjs';
import { URL_, runCapture } from './capture-helpers.mjs';

// QP-E01 (docs/VALIDATION.md section 28): on 千川 /uni-prom, 19 XHRs to third-party telemetry hosts were listed as escaped after arming, while beacons to the same host, a third-party XHR
// whose CORS preflight works and same-site XHRs were intercepted. Measured in a throwaway headless Chrome 154 (tools/capture-e2e.mjs, the preflight-* rows; probes of 2026-10-09): Chrome
// sends a cross-origin request that needs a CORS preflight only after the preflight succeeded, and runs the preflight BEFORE the interception sees the request — one whose preflight does not
// succeed is reported by the network layer, never paused, and never sent. capture called each of them an escape.
//
// The rule these tests pin (the lab report of 2026-10-08, handoff/escape-proxy-repro.md): a request is notSent ONLY when all FOUR signals hold, each seen by the run —
//   (1) the network layer reported ONE request with initiator "preflight" that names it, in its own session (a dedicated worker's: in the session of the frame that made the worker);
//   (2) that preflight failed: Network.loadingFailed for it (and no 2xx answer), or an answer with a status outside 2xx, or the run failed it;
//   (3) the request itself ended in Network.loadingFailed with no answer (responseReceived) and no sending (requestWillBeSentExtraInfo);
//   (4) no Fetch.requestPaused ever carried its network id.
// A real escape is never relabelled: whatever is not paused and lacks one of the four stays what it was (escaped, beforeArming, afterWindow).
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];
const MCS = 'https://mcs.example.net/list?aid=1';
const WRITE = { postData: '{"events":[]}' };
const settle = (page) => page.wait(30);

// The events of a stream, spelled out one by one (the model's `preflight` option makes the ordinary ones; a test that takes one signal away writes the stream itself).
const isTrackedAs = (page, id, url = MCS, over = {}) => page.pageSends(id, 'POST', url, { noPause: true, extra: WRITE, ...over });
const preflightRecord = (page, pfId, forId, session) => page.emitEvent('Network.requestWillBeSent', { requestId: pfId, type: 'Other', initiator: { type: 'preflight', requestId: forId }, request: { method: 'OPTIONS', url: MCS, headers: {} } }, session);
const answeredWith = (page, id, status, session) => page.emitEvent('Network.responseReceived', { requestId: id, type: 'Preflight', response: { status, url: MCS } }, session);
const failedWith = (page, id, errorText, cors, session, type = 'XHR') => page.emitEvent('Network.loadingFailed', { requestId: id, type, errorText, canceled: false, ...(cors ? { corsErrorStatus: { corsError: cors, failedParameter: '' } } : {}) }, session);
const REFUSED = 'PreflightMissingAllowOriginHeader';

test('QP-E01: a cross-origin write whose CORS preflight the server refuses is neither paused nor sent — listed in notSent with the reason, not as escaped (exit 0); a beacon to the same host (no preflight) is intercepted as before', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            page.pageSends('x1', 'POST', MCS, { preflight: 'refused', extra: WRITE });
            page.pageSends('b1', 'POST', MCS, { type: 'Ping', extra: WRITE });
            await page.wait(30);
        },
    ]);
    const bw = r.result.blockWrites;
    assert.deepEqual(bw.escaped, [], `nothing escaped: ${r.err}`);
    assert.deepEqual(r.result.notSent.map((g) => [g.method, g.host, g.path, g.count, g.via]), [['POST', 'mcs.example.net', '/list', 1, ['page']]]);
    assert.deepEqual(r.result.notSent[0].why, ['its CORS preflight was refused (PreflightMissingAllowOriginHeader)']);
    assert.deepEqual(r.result.notSent[0].failures, ['net::ERR_FAILED (PreflightMissingAllowOriginHeader)']);
    assert.deepEqual(r.page.chrome.leftBrowser, [], 'the model agrees: nothing left the browser');
    assert.ok(r.page.calls('Fetch.continueRequest').some((c) => c.params.requestId === 'fetch-pf-x1'), 'the preflight (an OPTIONS: a read) was let go on');
    assert.deepEqual(r.result.blockedRaw.map((b) => [b.type, new URL(b.url).pathname]), [['Ping', '/list']], 'the beacon was intercepted');
    assert.deepEqual(r.result.notBlocked, [], 'it did not leave the browser: it is not in notBlocked');
    assert.equal(bw.complete, true, 'nothing left and nothing is uncovered');
    assert.match(r.err, /\[NOT_SENT\] 1 non-GET request\(s\) were reported by the network layer but neither paused nor sent: .*: POST mcs\.example\.net\/list \(page; net::ERR_FAILED \(PreflightMissingAllowOriginHeader\)\)$/m);
    assert.match(r.err, /\[NOT_SENT\].* the preflight of each of these failed, was refused or was failed by this run \(its own, seen by this run\).* \(the four signals; see notSent\), so by that order they did not leave the browser: /);
    assert.doesNotMatch(r.err, /given up/, 'the page giving a request up is no reason any more');
    for (const phrase of ['A request is there ONLY when all four signals hold, each seen by this run', '(1) one request with initiator "preflight" naming it, in its own session', '(2) that preflight failed (loadingFailed without a 2xx answer, an answer outside 2xx, or failed by this run)',
        '(3) the request itself ended in loadingFailed with no answer and nothing reported sent', '(4) no Fetch.requestPaused ever carried its network id', 'Anything else that was not paused stays what it was — escaped when it was seen while armed',
        'and why says how its preflight did not succeed (refused, answered with a status, failed, or failed by this run: a --block text matched it)', 'notSent (top level) lists the non-GET requests the network layer reported that the browser refused before they left, whenever they were seen (before arming too)',
        'it is assumed so of any request seen before arming that this run could not show to have been refused before it left']) assert.ok(bw.note.includes(phrase), `the note says: ${phrase}`);
    assert.doesNotMatch(r.err, /\[ESCAPED\]|\[NOT_BLOCKED\]/);
    assert.ok(!bw.note.includes('preflightsLetThrough'), 'the note speaks of no preflight let through any more');
    assert.equal(r.code, 0, r.err);
});

test('the four signals hold in whatever order the events came: the paused event of the preflight before its requestWillBeSent (measured), the request failing before the preflight does', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            // (measured, Chrome 154: the paused event of the preflight comes before its requestWillBeSent now and then)
            page.pageSends('first', 'POST', MCS, { preflight: 'refused', preflightFirst: true, extra: WRITE });
            // the request fails BEFORE the failure of its preflight is reported
            isTrackedAs(page, 'late');
            preflightRecord(page, 'pf-late', 'late');
            failedWith(page, 'late', 'net::ERR_CONNECTION_REFUSED');
            await settle(page);
            failedWith(page, 'pf-late', 'net::ERR_CONNECTION_REFUSED', null, undefined, 'Preflight');
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockWrites.escaped, [], r.err);
    assert.deepEqual(r.result.notSent[0].why.sort(), ['its CORS preflight failed (net::ERR_CONNECTION_REFUSED)', 'its CORS preflight was refused (PreflightMissingAllowOriginHeader)'], 'the preflight is judged as it ended, not as it stood when the request failed');
    assert.equal(r.result.notSent[0].count, 2);
    assert.equal(r.code, 0, r.err);
});

test('signal 2 by every form: a preflight that FAILS at the network level (nothing listening), one the server REDIRECTS (a failure too), one answered with a status outside 2xx — each is notSent with its reason', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            page.pageSends('u1', 'POST', 'https://mon.example.net/monitor_browser/collect/batch/', { preflight: 'unreachable', extra: WRITE });
            page.pageSends('d1', 'POST', 'https://mon.example.net/redirected', { preflight: 'redirected', extra: WRITE });
            page.pageSends('r1', 'POST', MCS, { preflight: 'refused', extra: WRITE });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockWrites.escaped, [], r.err);
    const why = Object.fromEntries(r.result.notSent.map((g) => [g.path, g.why]));
    assert.deepEqual(why, {
        '/monitor_browser/collect/batch/': ['its CORS preflight failed (net::ERR_CONNECTION_REFUSED)'],
        '/redirected': ['its CORS preflight failed (net::ERR_INVALID_REDIRECT)'],
        '/list': ['its CORS preflight was refused (PreflightMissingAllowOriginHeader)'],
    });
    assert.deepEqual(r.page.chrome.leftBrowser, []);
    assert.equal(r.code, 0, r.err);
});

test('signal 2 by a status that is no CORS error of the preflight: the request\'s failure is quoted with the status of the preflight', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            isTrackedAs(page, 'five');
            preflightRecord(page, 'pf-five', 'five');
            answeredWith(page, 'pf-five', 500);
            failedWith(page, 'five', 'net::ERR_FAILED');
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.notSent.map((g) => g.why), [['its CORS preflight was answered 500 (net::ERR_FAILED)']]);
    assert.equal(r.code, 0, r.err);
});

test('signal 1 missing — the request has no preflight of its own on record: a CORS error of the preflight family alone, a record that names another request, two records, a cached preflight, a redirected request — each stays an escape (exit 1)', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            // a CORS error of the preflight family on the request and nothing else (no preflight record at all)
            isTrackedAs(page, 'nopf', URL_('/a/nopf'));
            failedWith(page, 'nopf', 'net::ERR_FAILED', REFUSED);
            // a preflight record that names another request
            isTrackedAs(page, 'other', URL_('/a/other'));
            preflightRecord(page, 'pf-x', 'somebody-else');
            answeredWith(page, 'pf-x', 403);
            failedWith(page, 'other', 'net::ERR_FAILED', REFUSED);
            // a request that names this one in its initiator but is no preflight (the initiator is a script)
            isTrackedAs(page, 'scr', URL_('/a/script'));
            page.emitEvent('Network.requestWillBeSent', { requestId: 'pf-scr', type: 'Other', initiator: { type: 'script', requestId: 'scr' }, request: { method: 'OPTIONS', url: MCS, headers: {} } });
            answeredWith(page, 'pf-scr', 403);
            failedWith(page, 'scr', 'net::ERR_FAILED', REFUSED);
            // a preflight that was reported twice (it was redirected): two records
            isTrackedAs(page, 'twice', URL_('/a/twice'));
            preflightRecord(page, 'pf-twice', 'twice');
            preflightRecord(page, 'pf-twice', 'twice');
            failedWith(page, 'pf-twice', 'net::ERR_INVALID_REDIRECT', null, undefined, 'Preflight');
            failedWith(page, 'twice', 'net::ERR_FAILED', 'PreflightDisallowedRedirect');
            // two preflight records for one request
            isTrackedAs(page, 'two', URL_('/a/two'));
            preflightRecord(page, 'pf-two-a', 'two');
            preflightRecord(page, 'pf-two-b', 'two');
            answeredWith(page, 'pf-two-a', 403);
            answeredWith(page, 'pf-two-b', 403);
            failedWith(page, 'two', 'net::ERR_FAILED', REFUSED);
            // a cached preflight: the first request had one (answered, and the request paused and failed); the second has none, and it was not paused
            page.pageSends('c1', 'POST', URL_('/a/cached'), { preflight: 'ok', extra: WRITE });
            await settle(page);
            isTrackedAs(page, 'c2', URL_('/a/cached'));
            failedWith(page, 'c2', 'net::ERR_CONNECTION_RESET');
            // a redirected request: its first hop left; the preflight of the last hop was refused
            isTrackedAs(page, 'rd', URL_('/a/first'), { sentInfo: true });
            page.pageSends('rd', 'POST', URL_('/a/second'), { preflight: 'refused', redirectResponse: { status: 307, url: URL_('/a/first') }, extra: WRITE });
            // the same, and nothing was reported of the sending of the first hop (the hop count alone says that the request was redirected)
            isTrackedAs(page, 'rd2', URL_('/a/first-quiet'));
            page.pageSends('rd2', 'POST', URL_('/a/second-quiet'), { preflight: 'refused', redirectResponse: { status: 307, url: URL_('/a/first-quiet') }, extra: WRITE });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.notSent, [], `none of them is said not to have left: ${JSON.stringify(r.result.notSent)}`);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path).sort(), ['/a/cached', '/a/first', '/a/first-quiet', '/a/nopf', '/a/other', '/a/script', '/a/second', '/a/second-quiet', '/a/twice', '/a/two']);
    assert.deepEqual(r.result.blockedRaw.map((b) => new URL(b.url).pathname), ['/a/cached'], 'the first of the two requests with one preflight was paused and failed');
    assert.equal(r.code, 1);
    assert.equal(r.result.blockWrites.complete, false);
});

test('signal 2 missing — the preflight did not fail: answered 2xx (the request never paused is an escape), answered 2xx but not allowing a header, never reporting anything (the page gave the request up), answered 2xx and failed afterwards — each stays an escape (exit 1)', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            // the preflight succeeded and the request was still not paused, and failed later: that IS an escape
            page.pageSends('ok', 'POST', URL_('/a/ok'), { preflight: 'ok', noPause: true, extra: WRITE });
            await settle(page);
            failedWith(page, 'ok', 'net::ERR_CONNECTION_RESET');
            // answered 204 that does not allow a header of the request: the request's CORS error is its only word (the preflight finished)
            page.pageSends('hdr', 'POST', URL_('/a/hdr'), { preflight: 'header-refused', extra: WRITE });
            // the page gave the request up while the preflight waited: the preflight reported nothing
            page.pageSends('gone', 'POST', URL_('/a/gone'), { preflight: 'abandoned', extra: WRITE });
            // answered 200, then failed
            isTrackedAs(page, 'late', URL_('/a/late'));
            preflightRecord(page, 'pf-late', 'late');
            answeredWith(page, 'pf-late', 200);
            failedWith(page, 'pf-late', 'net::ERR_CONNECTION_RESET', null, undefined, 'Preflight');
            failedWith(page, 'late', 'net::ERR_FAILED', REFUSED);
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.notSent, [], `${JSON.stringify(r.result.notSent)}`);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path).sort(), ['/a/gone', '/a/hdr', '/a/late', '/a/ok']);
    const failures = Object.fromEntries(r.result.blockWrites.escaped.map((g) => [g.path, g.failures]));
    assert.deepEqual(failures, {
        '/a/ok': ['net::ERR_CONNECTION_RESET'], '/a/hdr': ['net::ERR_FAILED (HeaderDisallowedByPreflightResponse)'], '/a/gone': ['net::ERR_ABORTED'], '/a/late': ['net::ERR_FAILED (PreflightMissingAllowOriginHeader)'],
    });
    assert.match(r.err, /\[ESCAPED\] 4 non-GET request\(s\)/);
    assert.equal(r.code, 1);
});

test('signal 3 missing — the request itself: it was answered, the network stack reported sending it, or it never failed — stays an escape although its preflight was refused (exit 1)', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            const refusedPreflight = (id) => { preflightRecord(page, `pf-${id}`, id); answeredWith(page, `pf-${id}`, 403); };
            // answered (and failed after that)
            isTrackedAs(page, 'ans', URL_('/a/answered'));
            refusedPreflight('ans');
            page.emitEvent('Network.responseReceived', { requestId: 'ans', type: 'XHR', response: { status: 200, url: URL_('/a/answered') } });
            failedWith(page, 'ans', 'net::ERR_FAILED', REFUSED);
            // answered, the answer carrying no status
            isTrackedAs(page, 'anx', URL_('/a/answered-no-status'));
            refusedPreflight('anx');
            page.emitEvent('Network.responseReceived', { requestId: 'anx', type: 'XHR', response: { url: URL_('/a/answered-no-status') } });
            failedWith(page, 'anx', 'net::ERR_FAILED', REFUSED);
            // sent
            isTrackedAs(page, 'snt', URL_('/a/sent'), { sentInfo: true });
            refusedPreflight('snt');
            failedWith(page, 'snt', 'net::ERR_FAILED', REFUSED);
            // never reported failed (nothing is known of what became of it)
            isTrackedAs(page, 'nof', URL_('/a/nofailure'));
            refusedPreflight('nof');
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.notSent, []);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path).sort(), ['/a/answered', '/a/answered-no-status', '/a/nofailure', '/a/sent']);
    assert.equal(r.code, 1);
});

test('signal 4 missing — a paused event carried its network id (in another session than the one that tracks it), or carried none and has its method and address: not notSent', async () => {
    let frame;
    const r = await runCapture(ARGV, [
        async (page) => { frame = page.attachChild({ sessionId: 'S1', url: 'https://other.example.com/frame' }); await frame.ready(); },
        async (page) => {
            // the request is tracked in the frame's session; a paused event with its id came in the page's session (the frame's own interception never saw it)
            frame.pageSends('f1', 'POST', URL_('/a/paused'), { noPause: true, extra: WRITE });
            preflightRecord(page, 'pf-f1', 'f1', 'S1');
            answeredWith(page, 'pf-f1', 403, 'S1');
            failedWith(page, 'f1', 'net::ERR_FAILED', REFUSED, 'S1');
            page.chrome.paused.set('fetch-f1', { method: 'POST' });
            page.emitEvent('Fetch.requestPaused', { requestId: 'fetch-f1', networkId: 'f1', resourceType: 'XHR', request: { method: 'POST', url: URL_('/a/paused'), headers: {}, ...WRITE } });
            // a paused event with no network id for the same method and address (its address has a fragment: the one the request was reported with has not)
            frame.pageSends('f2', 'POST', URL_('/a/anon'), { noPause: true, extra: WRITE });
            preflightRecord(page, 'pf-f2', 'f2', 'S1');
            answeredWith(page, 'pf-f2', 403, 'S1');
            failedWith(page, 'f2', 'net::ERR_FAILED', REFUSED, 'S1');
            page.chrome.paused.set('fetch-anon', { method: 'POST' });
            page.emitEvent('Fetch.requestPaused', { requestId: 'fetch-anon', resourceType: 'XHR', request: { method: 'POST', url: `${URL_('/a/anon')}#top`, headers: {}, ...WRITE } });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.notSent, []);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path).sort(), ['/a/anon', '/a/paused']);
    assert.equal(r.code, 1);
});

test('a request that is paused AND has a refused preflight (an impossible stream: the request is paused only after its preflight succeeded) is the interception\'s — intercepted, neither notSent nor escaped', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            page.pageSends('both', 'POST', URL_('/a/both'), { extra: WRITE });
            preflightRecord(page, 'pf-both', 'both');
            answeredWith(page, 'pf-both', 403);
            failedWith(page, 'both', 'net::ERR_FAILED', REFUSED);
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockedRaw.map((b) => [new URL(b.url).pathname, b.answered]), [['/a/both', true]]);
    assert.deepEqual(r.result.notSent, []);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.equal(r.code, 0, r.err);
});

test('the session of the preflight: one reported in ANOTHER session than the request\'s is not its preflight (a frame\'s request, a worker\'s request with the preflight in an unrelated frame) — an escape; a worker\'s own, reported in the session of its frame, is (the model of Chrome measured so)', async () => {
    let frame;
    let other;
    let wk;
    const r = await runCapture(ARGV, [
        async (page) => {
            frame = page.attachChild({ sessionId: 'S1', url: 'https://one.example.com/frame' });
            other = page.attachChild({ sessionId: 'S2', url: 'https://two.example.com/frame' });
            wk = page.attachChild({ sessionId: 'W1', kind: 'worker', url: URL_('/w.js') });
            await Promise.all([frame.ready(), other.ready(), wk.ready()]);
        },
        async (page) => {
            // a frame's request whose preflight was reported in the page's session
            frame.pageSends('f1', 'POST', URL_('/a/frame'), { noPause: true, extra: WRITE });
            preflightRecord(page, 'pf-f1', 'f1');
            answeredWith(page, 'pf-f1', 403);
            failedWith(page, 'f1', 'net::ERR_FAILED', REFUSED, 'S1');
            // a worker's request whose preflight was reported in a frame that did not make the worker
            wk.pageSends('w1', 'POST', URL_('/a/worker'), { pauseIn: null, noPause: true, extra: WRITE });
            preflightRecord(page, 'pf-w1', 'w1', 'S2');
            answeredWith(page, 'pf-w1', 403, 'S2');
            failedWith(page, 'w1', 'net::ERR_FAILED', REFUSED, 'W1');
            // the same, with the preflight where it belongs: the frame that made the worker (the page here), and the frame's own session
            wk.pageSends('w2', 'POST', URL_('/a/worker-ok'), { pauseIn: null, preflight: 'refused', extra: WRITE });
            frame.pageSends('f2', 'POST', URL_('/a/frame-ok'), { preflight: 'refused', extra: WRITE });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => [g.path, g.via]).sort(), [['/a/frame', ['iframe']], ['/a/worker', ['worker']]]);
    assert.deepEqual(r.result.notSent.map((g) => [g.path, g.via]).sort(), [['/a/frame-ok', ['iframe']], ['/a/worker-ok', ['worker']]]);
    assert.equal(r.code, 1);
});

test('a worker nested in a worker in a frame: its preflight may be in the session of the frame at the top of the chain (the workers in between are walked), not in an unrelated one', async () => {
    let frame;
    let other;
    let w1;
    let w2;
    const r = await runCapture(ARGV, [
        async (page) => {
            frame = page.attachChild({ sessionId: 'S1', url: 'https://one.example.com/frame' });
            other = page.attachChild({ sessionId: 'S2', url: 'https://two.example.com/frame' });
            await Promise.all([frame.ready(), other.ready()]);
            // the worker is made by the frame S1 (the event comes in its session), the nested one by the worker
            w1 = page.attachChild({ sessionId: 'W1', kind: 'worker', url: 'https://one.example.com/w1.js', nestedIn: 'S1' });
            await w1.ready();
            w2 = page.attachChild({ sessionId: 'W2', kind: 'worker', url: 'https://one.example.com/w2.js', nestedIn: 'W1' });
            await w2.ready();
        },
        async (page) => {
            // the preflight in the frame's session (the top of the chain): the request is notSent
            w2.pageSends('n1', 'POST', URL_('/a/nested'), { pauseIn: 'S1', preflight: 'refused', extra: WRITE });
            // the preflight in an unrelated frame's session, the page's, or the middle worker's own: only the chain counts — the middle worker is in it, the others are not
            w2.pageSends('n2', 'POST', URL_('/a/nested-other'), { pauseIn: 'S1', noPause: true, extra: WRITE });
            preflightRecord(page, 'pf-n2', 'n2', 'S2');
            answeredWith(page, 'pf-n2', 403, 'S2');
            failedWith(page, 'n2', 'net::ERR_FAILED', REFUSED, 'W2');
            w2.pageSends('n3', 'POST', URL_('/a/nested-page'), { pauseIn: 'S1', noPause: true, extra: WRITE });
            preflightRecord(page, 'pf-n3', 'n3');
            answeredWith(page, 'pf-n3', 403);
            failedWith(page, 'n3', 'net::ERR_FAILED', REFUSED, 'W2');
            w2.pageSends('n4', 'POST', URL_('/a/nested-middle'), { pauseIn: 'S1', noPause: true, extra: WRITE });
            preflightRecord(page, 'pf-n4', 'n4', 'W1');
            answeredWith(page, 'pf-n4', 403, 'W1');
            failedWith(page, 'n4', 'net::ERR_FAILED', REFUSED, 'W2');
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.notSent.map((g) => [g.path, g.via]).sort(), [['/a/nested', ['worker']], ['/a/nested-middle', ['worker']]]);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path).sort(), ['/a/nested-other', '/a/nested-page'], 'the page\'s session is not in the chain of a worker made by a frame of another site');
    assert.equal(r.code, 1);
});

test('a request that was paused and let go on (Chrome paused it just before the interception was on: a write, before arming) is not notSent although a refused preflight and a failure are on record — "ever carried" counts the pauses that were not failed too', async () => {
    const r = await runCapture(ARGV, [
        async (page) => {
            page.pageSends('fp', 'POST', URL_('/a/forced'), { forcePause: true, extra: WRITE });
            await settle(page);
            preflightRecord(page, 'pf-fp', 'fp');
            answeredWith(page, 'pf-fp', 403);
            failedWith(page, 'fp', 'net::ERR_FAILED', REFUSED);
            await settle(page);
        },
        async (page) => { await settle(page); },
    ]);
    assert.deepEqual(r.page.calls('Fetch.continueRequest').map((c) => c.params.requestId), ['fetch-fp'], 'before arming a write that is paused goes on');
    assert.deepEqual(r.result.notSent, []);
    assert.deepEqual(r.result.blockWrites.beforeArming.map((g) => g.path), ['/a/forced']);
    assert.equal(r.code, 0, r.err);
});

test('before arming: a request the four signals show was never sent is notSent, not "went out" (it is no part of beforeArming or notBlocked); every other stays beforeArming, with the word "went out"', async () => {
    const r = await runCapture(ARGV, [
        async (page) => {
            page.pageSends('quiet', 'POST', URL_('/track'), { noPause: true, extra: WRITE });
            page.pageSends('dead', 'POST', 'https://mcs.example.net/dead', { preflight: 'unreachable', extra: WRITE });
            // the page gave this one up while its preflight waited: nothing shows that it did not leave
            page.pageSends('gone', 'POST', 'https://mcs.example.net/gone', { preflight: 'abandoned', extra: WRITE });
            // a CORS error of the preflight family, and no preflight on record
            isTrackedAs(page, 'cors', 'https://mcs.example.net/cors');
            failedWith(page, 'cors', 'net::ERR_FAILED', REFUSED);
            await settle(page);
        },
        async (page) => { await settle(page); },
    ]);
    assert.deepEqual(r.result.blockWrites.beforeArming.map((g) => g.path).sort(), ['/cors', '/gone', '/track']);
    assert.deepEqual(r.result.notSent.map((g) => g.path), ['/dead']);
    assert.deepEqual(r.result.notBlocked.map((g) => g.path).sort(), ['/cors', '/gone', '/track']);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.match(r.err, /\[NOT_BLOCKED\] 3 non-GET request\(s\) from this tab went out \(3 before arming: /);
    assert.match(r.err, /\[NOT_SENT\] 1 non-GET request\(s\)/);
    assert.equal(r.code, 0, r.err);
});

test('a write sent before arming stays beforeArming, with what the network layer said of it (an answer, or a failure)', async () => {
    const r = await runCapture(ARGV, [
        async (page) => {
            page.pageSends('early', 'POST', URL_('/track'), { noPause: true, sentInfo: true, answer: 200, extra: WRITE });
            page.pageSends('dead', 'POST', 'https://mcs.example.net/list', { preflight: 'unreachable', extra: WRITE });
            await page.wait(20);
        },
        async (page) => { await page.wait(20); },
    ]);
    assert.deepEqual(r.result.blockWrites.beforeArming.map((g) => [g.path, g.statuses]), [['/track', [200]]]);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.deepEqual(r.result.notSent.map((g) => g.path), ['/list'], 'one that was refused before it left is not said to have gone out before arming');
    assert.match(r.err, /\[NOT_BLOCKED\] 1 non-GET request\(s\) from this tab went out \(1 before arming: POST fxg\.jinritemai\.com\/track;/);
    assert.equal(r.code, 0, r.err);
});

test('QP-E01, the other half: a write the page started before arming that waited for its CORS preflight and was SENT while armed went out unpaused — an escape (startedBeforeArming), not beforeArming', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { page.pageSends('slow', 'POST', MCS, { noPause: true, extra: WRITE }); await page.wait(10); },
        async (page) => {
            // the preflight was answered now, after arming: the network stack sends the request (and it is answered)
            page.emitEvent('Network.requestWillBeSentExtraInfo', { requestId: 'slow', headers: {}, associatedCookies: [] });
            page.emitEvent('Network.responseReceived', { requestId: 'slow', type: 'XHR', response: { status: 200, url: MCS } });
            await page.wait(30);
        },
    ]);
    const bw = r.result.blockWrites;
    assert.deepEqual(bw.beforeArming, [], 'it did not go out before arming');
    assert.deepEqual(bw.escaped.map((g) => [g.path, g.count, g.startedBeforeArming, g.statuses]), [['/list', 1, 1, [200]]]);
    assert.match(r.err, /\[ESCAPED\] 1 non-GET request\(s\).*POST mcs\.example\.net\/list \(page; answered 200; 1 started before arming and sent while armed\)$/m);
    assert.equal(bw.complete, false);
    assert.equal(r.code, 1);
});

test('escaped says what the network layer reported of each group (answers, failures); a request with no word of the network layer is listed as before', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            page.pageSends('e1', 'POST', URL_('/a/left'), { noPause: true, sentInfo: true, answer: 200, extra: WRITE });
            page.pageSends('e2', 'POST', URL_('/a/left'), { noPause: true, sentInfo: true, answer: 500, extra: WRITE });
            page.pageSends('e3', 'POST', URL_('/a/quiet'), { noPause: true, extra: WRITE });
            await page.wait(30);
        },
    ]);
    const g = Object.fromEntries(r.result.blockWrites.escaped.map((x) => [x.path, [x.count, x.statuses, x.failures, x.startedBeforeArming]]));
    assert.deepEqual(g, { '/a/left': [2, [200, 500], [], 0], '/a/quiet': [1, [], [], 0] });
    assert.match(r.err, /POST fxg\.jinritemai\.com\/a\/left x2 \(page; answered 200\/500\)/);
    assert.match(r.err, /POST fxg\.jinritemai\.com\/a\/quiet \(page\)/);
    assert.equal(r.code, 1);
});

test('a redirected request: what the network layer said of it belongs to its last hop — the first hop (sent before arming, answered with the redirect) stays beforeArming with no answer of its own; the next hop, sent while armed and answered, is the escape', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { page.pageSends('rd', 'POST', URL_('/a/first'), { noPause: true, sentInfo: true, extra: WRITE }); await page.wait(10); },
        async (page) => {
            page.pageSends('rd', 'POST', URL_('/a/second'), { noPause: true, sentInfo: true, answer: 200, redirectResponse: { status: 307, url: URL_('/a/first') }, extra: WRITE });
            await page.wait(30);
        },
    ]);
    const bw = r.result.blockWrites;
    assert.deepEqual(bw.beforeArming.map((g) => [g.path, g.statuses]), [['/a/first', []]]);
    assert.deepEqual(bw.escaped.map((g) => [g.path, g.statuses, g.startedBeforeArming]), [['/a/second', [200], 0]]);
    assert.equal(r.code, 1);
});

test('a frame of another site: its request whose preflight was refused is notSent, named as the frame\'s (the outcome is kept per session)', async () => {
    let child;
    const r = await runCapture(ARGV, [
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: 'https://other.example.com/frame' }); await child.ready(); },
        async (page) => { child.pageSends('f1', 'POST', MCS, { preflight: 'refused', extra: WRITE }); await page.wait(30); },
    ]);
    assert.deepEqual(r.result.notSent.map((g) => [g.path, g.via]), [['/list', ['iframe']]]);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.equal(r.code, 0, r.err);
});

test('an interrupted run (Ctrl-C) judges with what the network layer has reported so far: the saved file lists as notSent what the four signals already show, and keeps as an escape what they do not show yet (a preflight that has not reported how it ended)', async () => {
    const r0 = {};
    const r = await runCapture(ARGV, [
        async () => {},
        async (page, ms, { interrupt }) => {
            page.pageSends('done', 'POST', MCS, { preflight: 'refused', extra: WRITE });
            // the request failed, its preflight is on record and has reported nothing more yet
            isTrackedAs(page, 'wait', URL_('/a/wait'));
            preflightRecord(page, 'pf-wait', 'wait');
            failedWith(page, 'wait', 'net::ERR_FAILED', REFUSED);
            await settle(page);
            await interrupt();
            const saved = JSON.parse(fs.readFileSync(r0.file, 'utf8'));
            assert.equal(saved.interrupted, true);
            assert.deepEqual(saved.notSent.map((g) => g.path), ['/list']);
            assert.deepEqual(saved.blockWrites.escaped.map((g) => g.path), ['/a/wait']);
            assert.equal(saved.blockWrites.complete, false);
        },
    ], { onFile: (f) => { r0.file = f; } });
    assert.match(r.err, /\[INTERRUPTED\]/);
});

// ---- --block <text>: the preflight of a matching request
//
// The first fix of this branch let the CORS preflight of a --block match go on (option A), so that the request behind it would be paused, recorded and failed. The two reviews of 2026-10-09 measured what that
// cost: the request is then held only as far as the pause holds, and the pause does not hold a window that ends, a connection that drops, or a huge body — a cross-site POST sent 1.2 s before the end of a
// window, its preflight answered 2.5 s later, reached the target after the command had returned, and a 120 MiB JSON body arrived whole (a real browser, plain `--block /w/blk-`: the reviews, and the e2e rows
// block-preflight-late and block-plain-preflight-late). A --block text keeps its meaning of before the branch: the preflight is a request of its own, to the
// same address; it matches the text, it is failed, and the request behind it is never sent. What the branch changes is what is SAID of that request: notSent, with the reason that THIS RUN failed its
// preflight (signal 2, "failed by the run"), not an escape (the "bonus defect" of the lab report: [ESCAPED], exit 1, for a request that never left).

test('--block: the CORS preflight of a matching cross-origin write matches the text too and is FAILED by this run — the request behind it is never sent: listed in notSent, with the reason that this run failed its preflight, not as an escape (exit 0); nothing is let through', async () => {
    const r = await runCapture(['--block', 'collect', '--seconds', '3'], [
        async (page) => { page.pageSends('m1', 'POST', 'https://mon.example.net/collect', { preflight: 'ok', extra: WRITE }); await settle(page); },
    ]);
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.params.requestId), ['fetch-pf-m1'], 'the preflight was failed');
    assert.deepEqual(r.page.calls('Fetch.continueRequest'), [], 'nothing was let go on: no preflight reached the platform');
    assert.deepEqual(r.result.blockedRaw.map((b) => [b.method, new URL(b.url).pathname, b.reason, b.pattern, b.answered]), [['OPTIONS', '/collect', 'pattern', 'collect', true]], 'the preflight is what was recorded');
    assert.deepEqual(r.result.notSent.map((g) => [g.method, g.path, g.via, g.why]), [['POST', '/collect', ['page'], ['its CORS preflight was failed by this run (net::ERR_BLOCKED_BY_CLIENT)']]]);
    assert.deepEqual(r.result.notBlocked, [], 'it did not leave the browser');
    assert.deepEqual(r.page.chrome.leftBrowser, [], 'the model agrees: neither the preflight nor the write left');
    assert.equal('preflightsLetThrough' in r.result, false, 'there is no such thing as a preflight let through any more');
    assert.match(r.err, /\[BLOCKED\] OPTIONS https:\/\/mon\.example\.net\/collect — recorded and failed/);
    assert.match(r.err, /\[NOT_SENT\] 1 non-GET request\(s\) were reported by the network layer but neither paused nor sent: .*: POST mon\.example\.net\/collect \(page; net::ERR_BLOCKED_BY_CLIENT\)$/m);
    assert.doesNotMatch(r.err, /\[ESCAPED\]|\[PREFLIGHT_PASSED\]|\[NOT_BLOCKED\]/);
    assert.equal(r.code, 0, r.err);
});

test('--block: the same when the network layer does not report the failure of the preflight — the run\'s own failing of it (the browser confirmed) is the evidence of signal 2; a page\'s own OPTIONS to a matching address, with or without a body or the header of a preflight, is failed like any other match and is no notSent (it is a read, not a write)', async () => {
    const r = await runCapture(['--block', 'collect', '--seconds', '3'], [
        async (page) => {
            page.pageSends('s1', 'POST', 'https://mon.example.net/collect/silent', { preflight: 'ok', preflightSilent: true, extra: WRITE });
            // a preflight with none of the headers a browser sets, and a page's own OPTIONS with a body: all of them match and are failed
            page.pageSends('u1', 'POST', 'https://mon.example.net/collect/bare', { preflight: 'ok', preflightHeaders: false, extra: WRITE });
            page.pageSends('o1', 'OPTIONS', 'https://mon.example.net/collect/own', { extra: { postData: 'x' } });
            page.pageSends('o2', 'OPTIONS', 'https://mon.example.net/collect/own-two', { extra: { headers: { 'access-control-request-method': 'POST' }, postData: 'x', hasPostData: true } });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockedRaw.map((b) => [b.method, new URL(b.url).pathname, b.reason, b.answered]).sort(), [
        ['OPTIONS', '/collect/bare', 'pattern', true], ['OPTIONS', '/collect/own', 'pattern', true], ['OPTIONS', '/collect/own-two', 'pattern', true], ['OPTIONS', '/collect/silent', 'pattern', true]]);
    assert.deepEqual(r.result.notSent.map((g) => [g.path, g.why]).sort(), [['/collect/bare', ['its CORS preflight was failed by this run (net::ERR_BLOCKED_BY_CLIENT)']], ['/collect/silent', ['its CORS preflight was failed by this run (net::ERR_BLOCKED_BY_CLIENT)']]]);
    assert.deepEqual(r.page.calls('Fetch.continueRequest'), []);
    assert.doesNotMatch(r.err, /\[ESCAPED\]/);
    assert.equal(r.code, 0, r.err);
});

test('--block-writes together with --block: the preflight of a matching write is failed by the text, the preflight of any other write passes as the read it is and the write behind it is paused — only the second is recorded', async () => {
    const r = await runCapture(['--block-writes', '--block', 'collect', '--seconds', '4', '--arm-after', '1'], [
        async () => {},
        async (page) => {
            page.pageSends('m1', 'POST', 'https://mon.example.net/collect', { preflight: 'ok', extra: WRITE });
            page.pageSends('m2', 'POST', 'https://mon.example.net/other', { preflight: 'ok', extra: WRITE });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockedRaw.map((b) => [b.method, new URL(b.url).pathname, b.reason]).sort(), [['OPTIONS', '/collect', 'pattern'], ['POST', '/other', 'write']]);
    assert.deepEqual(r.page.calls('Fetch.continueRequest').map((c) => c.params.requestId), ['fetch-pf-m2'], 'only the preflight of the non-matching write went on');
    assert.deepEqual(r.result.notSent.map((g) => g.path), ['/collect']);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.deepEqual(r.page.chrome.leftBrowser, [], 'neither write left; only the one preflight, a read, reached the server');
    assert.equal(r.code, 0, r.err);
});

test('a request an extension blocked (net::ERR_BLOCKED_BY_CLIENT with blockedReason other, no preflight on record, never paused — the shape the lab report measured) stays an escape while armed and "went out" before arming: nothing shows that this run did not need to stop it', async () => {
    const r = await runCapture(ARGV, [
        async (page) => {
            isTrackedAs(page, 'ext0', URL_('/a/ext-before'));
            page.emitEvent('Network.loadingFailed', { requestId: 'ext0', type: 'XHR', errorText: 'net::ERR_BLOCKED_BY_CLIENT', canceled: false, blockedReason: 'other' });
            await settle(page);
        },
        async (page) => {
            isTrackedAs(page, 'ext1', URL_('/a/ext-armed'));
            page.emitEvent('Network.loadingFailed', { requestId: 'ext1', type: 'XHR', errorText: 'net::ERR_BLOCKED_BY_CLIENT', canceled: false, blockedReason: 'other' });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.notSent, []);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => [g.path, g.failures]), [['/a/ext-armed', ['net::ERR_BLOCKED_BY_CLIENT']]]);
    assert.deepEqual(r.result.blockWrites.beforeArming.map((g) => g.path), ['/a/ext-before']);
    assert.equal(r.code, 1);
});

// ---- the pieces, one by one

test('pauseAction: a --block text fails whatever the method, an OPTIONS (a preflight) too — nothing exempts the preflight of a match; the logout guard fails it as well; a write after arming is failed, a read goes on', () => {
    const u = 'https://mon.example.net/collect';
    assert.deepEqual(pauseAction({ method: 'OPTIONS', url: u, blocks: ['collect'] }), { action: 'fail', reason: 'pattern', pattern: 'collect' });
    assert.deepEqual(pauseAction({ method: 'OPTIONS', url: u, blocks: ['collect'], writesArmed: true }), { action: 'fail', reason: 'pattern', pattern: 'collect' });
    // (an old caller that still says the request is a preflight gets no exemption either)
    assert.deepEqual(pauseAction({ method: 'OPTIONS', url: u, blocks: ['collect'], preflight: true }), { action: 'fail', reason: 'pattern', pattern: 'collect' });
    assert.deepEqual(pauseAction({ method: 'POST', url: u, blocks: ['collect'] }), { action: 'fail', reason: 'pattern', pattern: 'collect' });
    assert.deepEqual(pauseAction({ method: 'GET', url: u, blocks: ['collect'] }), { action: 'fail', reason: 'pattern', pattern: 'collect' });
    // no text matches: a preflight is a read, as always
    assert.deepEqual(pauseAction({ method: 'OPTIONS', url: u }), { action: 'continue', reason: 'read', pattern: null });
    assert.deepEqual(pauseAction({ method: 'OPTIONS', url: u, blocks: ['other'], writesArmed: true }), { action: 'continue', reason: 'read', pattern: null });
    assert.deepEqual(pauseAction({ method: 'POST', url: u, blocks: ['other'], writesArmed: true }), { action: 'fail', reason: 'write', pattern: null });
    // the logout guard of a script run fails a preflight to a logout address
    assert.deepEqual(pauseAction({ method: 'OPTIONS', url: 'https://x.example.com/a/logout', logoutGuard: true, siteId: 'fxg', type: 'XHR' }), { action: 'fail', reason: 'logout', pattern: null });
});

test('notSentReason: all four signals, each taken away in turn', () => {
    const pf = (over = {}) => ({ status: 403, failure: null, stopped: false, ...over });
    const all = () => ({ hops: 1, preflights: [pf()], failed: { errorText: 'net::ERR_FAILED', corsError: REFUSED }, responded: false, sent: false, paused: false });
    assert.equal(notSentReason(all()), 'its CORS preflight was refused (PreflightMissingAllowOriginHeader)');
    // signal 2, by each form
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: null, failure: { errorText: 'net::ERR_CONNECTION_REFUSED' } })] }), 'its CORS preflight failed (net::ERR_CONNECTION_REFUSED)');
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: null, failure: null, stopped: true })] }), 'its CORS preflight was failed by this run (net::ERR_BLOCKED_BY_CLIENT)', 'failed by the run itself, the network layer saying nothing of it');
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: null, failure: { errorText: 'net::ERR_BLOCKED_BY_CLIENT.Inspector' }, stopped: true })] }), 'its CORS preflight was failed by this run (net::ERR_BLOCKED_BY_CLIENT.Inspector)', 'failed by the run, and the network layer said so: its words');
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: null, failure: { errorText: 'net::ERR_CONNECTION_REFUSED' }, stopped: false })] }), 'its CORS preflight failed (net::ERR_CONNECTION_REFUSED)', 'failed by itself: not said to be the run\'s doing');
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: 500 })], failed: { errorText: 'net::ERR_FAILED', corsError: null } }), 'its CORS preflight was answered 500 (net::ERR_FAILED)');
    // (a CORS error of the answer to a request that was sent has no Preflight in its name: it is not quoted as the preflight's refusal)
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: 500 })], failed: { errorText: 'net::ERR_FAILED', corsError: 'MissingAllowOriginHeader' } }), 'its CORS preflight was answered 500 (net::ERR_FAILED)');
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: 302 })], failed: { errorText: 'net::ERR_FAILED', corsError: 'PreflightDisallowedRedirect' } }), 'its CORS preflight was refused (PreflightDisallowedRedirect)');
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: null, failure: { errorText: 'net::ERR_ABORTED' } })], failed: { errorText: 'net::ERR_ABORTED', corsError: null } }), 'its CORS preflight failed (net::ERR_ABORTED)');
    // the edges of 2xx: 199 and 300 are outside it, 200 and 299 inside
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: 199 })] }), 'its CORS preflight was refused (PreflightMissingAllowOriginHeader)');
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: 300 })] }), 'its CORS preflight was refused (PreflightMissingAllowOriginHeader)');
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: 299 })] }), null);
    assert.equal(notSentReason({ ...all(), preflights: [pf({ status: 200 })] }), null);
    for (const [label, input] of [
        // signal 1
        ['no preflight on record', { ...all(), preflights: [] }], ['two preflights on record', { ...all(), preflights: [pf(), pf()] }], ['a redirected request', { ...all(), hops: 2 }],
        // signal 2
        ['a preflight answered 204', { ...all(), preflights: [pf({ status: 204 })] }], ['a preflight answered 200 and failed afterwards', { ...all(), preflights: [pf({ status: 200, failure: { errorText: 'net::ERR_CONNECTION_RESET' } })] }],
        ['a preflight that reported nothing', { ...all(), preflights: [pf({ status: null })] }], ['a preflight that was run by the tool and not stopped', { ...all(), preflights: [pf({ status: null, stopped: false })] }],
        ['a preflight that was failed by the tool and answered 2xx before', { ...all(), preflights: [pf({ status: 204, stopped: true })] }],
        // signal 3
        ['no failure', { ...all(), failed: null }], ['an answer', { ...all(), responded: true }], ['sent', { ...all(), sent: true }],
        // signal 4
        ['paused', { ...all(), paused: true }],
        // nothing at all
        ['an empty input', {}], ['no input', undefined],
    ]) assert.equal(notSentReason(input), null, label);
    // (a CORS error alone, however clearly it is of the preflight family, is not a preflight)
    assert.equal(notSentReason({ hops: 1, preflights: [], failed: { errorText: 'net::ERR_FAILED', corsError: 'HeaderDisallowedByPreflightResponse' } }), null);
    assert.equal(failureText({ errorText: 'net::ERR_FAILED', corsError: REFUSED }), 'net::ERR_FAILED (PreflightMissingAllowOriginHeader)');
    assert.equal(failureText(null), null);
});

test('reconcileWrites: notSent is apart from the rest, whenever it was seen; a request started before arming goes where the browser sent it — while armed (an escape), after the window', () => {
    const seen = [
        { requestId: 'a', phase: 'before', sentPhase: 'before' }, { requestId: 'b', phase: 'before', sentPhase: 'armed' }, { requestId: 'c', phase: 'armed', notSent: 'refused' },
        { requestId: 'd', phase: 'before', notSent: 'refused' }, { requestId: 'e', phase: 'armed' }, { requestId: 'f', phase: 'after' }, { requestId: 'g', phase: 'arming', sentPhase: 'armed' },
        { requestId: 'h', phase: 'before', sentPhase: 'after' }, { requestId: 'i', phase: 'arming', sentPhase: 'arming' }, { requestId: 'j', phase: 'armed', sentPhase: 'after' },
    ];
    const r = reconcileWrites(seen, new Set(['e']));
    assert.deepEqual(r.beforeArming.map((w) => w.requestId), ['a', 'i']);
    assert.deepEqual(r.escaped.map((w) => w.requestId), ['b', 'g', 'j'], 'one seen while armed stays an escape, whenever it was sent');
    assert.deepEqual(r.notSent.map((w) => w.requestId), ['c', 'd']);
    assert.deepEqual(r.afterWindow.map((w) => w.requestId), ['f', 'h']);
});

test('the help says that a request waiting for a CORS preflight reaches the interception only after it, the four signals that make a request notSent and what stays an escape, and of one sent while armed', () => {
    const p = help.slice(help.indexOf('  --block-writes'), help.indexOf('  --arm-after')).replace(/\s+/g, ' ');
    for (const phrase of [
        'a cross-origin request that needs a CORS preflight (a JSON content type, a custom header) reaches the interception only after its preflight succeeded: Chrome sends the preflight (an OPTIONS, a read: it passes) BEFORE the interception sees the request',
        'One whose preflight did not succeed is neither paused nor sent',
        'lists it in notSent ([NOT_SENT]) with the reason, not as an escape — ONLY when all four signals hold, each seen by this run',
        '(1) the network layer reported ONE request with the initiator "preflight" that names this request, in the request\'s own session (a dedicated worker\'s: in the session of the frame that made the worker, where its requests are paused)',
        '(2) that preflight failed: Network.loadingFailed for it (and no 2xx answer), or an answer with a status outside 2xx, or this run failed it',
        '(3) the request itself ended in Network.loadingFailed, with no answer (responseReceived) and no sending (requestWillBeSentExtraInfo) reported',
        '(4) no Fetch.requestPaused ever carried its network id (nor, without one, its method and address)',
        'Anything else that was not paused stays what it was — an escape ([ESCAPED], exit 1, complete false) when it was seen while armed; beforeArming or afterWindow (listed apart, exit 0) when it was seen before arming or after the window: a CORS error of the preflight family alone',
        'a preflight answered 2xx (also one that does not allow a header of the request: the request\'s CORS error is its only word), a preflight that never reported a failure (the page gave the request up while it waited), a redirected request',
        'The four signals are judged for a request seen before arming too: it is notSent when they show it, and otherwise stays in beforeArming, assumed to have gone out',
        'A request the page started BEFORE arming and the browser sent while armed (one that waited for a slow preflight: startedBeforeArming; the next hop of a redirect answered after arming) is not paused either: it is listed as escaped',
    ]) assert.ok(p.includes(phrase), `the help says: ${phrase}`);
    assert.ok(!p.includes('the page giving it up while the preflight waits'), 'the page giving a request up is no longer one of the reasons');
    assert.ok(!help.includes('PREFLIGHT_PASSED') && !help.includes('preflightsLetThrough') && !help.includes('is let through although its address matches'), 'a --block text no longer lets a preflight through');
    const b = help.slice(help.indexOf('  --block <text>'), help.indexOf('  --block-writes')).replace(/\s+/g, ' ');
    for (const phrase of [
        'A matching request that needs a CORS preflight (a request to another origin with a JSON content type or a custom header) reaches the interception only after its preflight succeeded',
        'The preflight is a request of its own — an OPTIONS to the same address — so it matches the text too and is failed: the request behind it is then never sent, and never recorded, because the interception never sees it',
        '--block-writes lets the preflight, a read, go on and pauses and records the request after it — but a text given with it still fails the matching preflight',
        'The run lists a request like that in notSent, not as an escape, with the reason that it failed the preflight, only when all four signals of --block-writes hold',
    ]) assert.ok(b.includes(phrase), `the help says: ${phrase}`);
});
