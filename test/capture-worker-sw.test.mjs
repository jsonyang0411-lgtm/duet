import { test } from 'node:test';
import assert from 'node:assert/strict';
import { help } from '../src/commands/capture.mjs';
import { TAB, URL_, runCapture } from './capture-helpers.mjs';

// Measured in a throwaway headless Chrome 154 (tools/capture-e2e.mjs, url-mode-service-worker-worker; probes of the QP-E01 investigation): on a page a service worker controls, a
// dedicated worker's OWN requests go to the service worker whatever the page's bypass says — the page's Network.setBypassServiceWorker does not reach the worker — and what the service
// worker forwards is not reliably stopped: with a service worker a navigation started, the worker's first POST after arming reached the server in 6 runs of 6 (5 probes, with --url and
// on an open tab, and the e2e row url-mode-service-worker-worker) and the later ones were stopped in the service worker's session; one that register() had just started stopped even
// the first there (service-worker-worker-first). Told in its own session, the worker's requests bypass the service worker and are paused in the session of its frame (12 of 12). And a dedicated worker's
// request that was NOT paused was invisible: its network events, which come in the worker's own session, were dropped (it is paused in the frame's session under the same id).
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];
const WRITE = { postData: '{"a":1}' };
const MCS = 'https://mcs.example.net/list?aid=1';
const settle = (page) => page.wait(30);
const worker = (page, o = {}) => page.attachChild({ sessionId: 'W1', kind: 'worker', url: URL_('/w.js'), ...o });

test('a dedicated worker\'s own session is told to bypass service workers while armed — one that starts while armed before it is let run — and back at the end', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { await worker(page).ready(); },
        async (page) => { await page.attachChild({ sessionId: 'W2', kind: 'worker', url: URL_('/w2.js') }).ready(); await settle(page); },
    ]);
    const bypass = (sid) => r.page.calls('Network.setBypassServiceWorker', sid).map((c) => c.params.bypass);
    assert.deepEqual(bypass('W1'), [true, false]);
    assert.deepEqual(bypass('W2'), [true, false]);
    const w2 = r.page.sent.filter((s) => s.sessionId === 'W2').map((s) => s.method);
    assert.ok(w2.indexOf('Network.enable') < w2.indexOf('Network.setBypassServiceWorker') && w2.indexOf('Network.setBypassServiceWorker') < w2.indexOf('Runtime.runIfWaitingForDebugger'), w2.join(', '));
    assert.deepEqual(r.page.calls('Fetch.enable', 'W1'), [], 'still no Fetch in a worker: its requests are paused in its frame\'s session');
    assert.equal(r.code, 0, r.err);
});

test('a dedicated worker of a page a service worker controls: its write bypasses the service worker and is paused in the frame\'s session (it went to the service worker, where it is not reliably stopped, and nothing was said)', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { await worker(page).ready(); },
        async (page) => { page.pageSends('wk1', 'POST', URL_('/a/save'), { session: 'W1', pauseIn: null, viaServiceWorker: true, extra: WRITE }); await settle(page); },
    ], { controller: URL_('/sw.js'), tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => [c.sessionId ?? 'page', c.params.requestId]), [['page', 'fetch-wk1']]);
    assert.deepEqual(r.result.blockedRaw.map((b) => [new URL(b.url).pathname, b.answered]), [['/a/save', true]]);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.deepEqual(r.page.chrome.leftBrowser, []);
});

test('a dedicated worker\'s write that is not paused is an escape, via worker; one before arming is beforeArming, via worker — they were invisible (the worker\'s network events were dropped)', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { await worker(page).ready(); page.pageSends('wk0', 'POST', URL_('/a/track'), { session: 'W1', pauseIn: null, noPause: true, extra: WRITE }); await settle(page); },
        async (page) => { page.pageSends('wk2', 'POST', URL_('/a/save'), { session: 'W1', pauseIn: null, noPause: true, extra: WRITE }); await settle(page); },
    ]);
    assert.deepEqual(r.result.blockWrites.beforeArming.map((g) => [g.path, g.via]), [['/a/track', ['worker']]]);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => [g.path, g.via]), [['/a/save', ['worker']]]);
    assert.match(r.err, /\[ESCAPED\] 1 non-GET request\(s\).*POST fxg\.jinritemai\.com\/a\/save \(worker\)/);
    assert.equal(r.code, 1);
});

// Measured (headless Chrome 154.0.8037.99, a probe of 2026-10-10 and the e2e row worker-preflight-across-arming): of a dedicated worker's request the worker's own session reports the request, its
// answer (responseReceived) and its failure; requestWillBeSentExtraInfo — what the network stack says when it SENDS the request — comes in the session of the frame that made the worker, under the
// worker's request id, where its preflight and the pause are. The second review of the branch found that the run looked for it in the worker's own session, so it never saw a worker's request being sent.
test('F1: a dedicated worker\'s write that the page started BEFORE arming (it waited for its CORS preflight) and the browser sent while armed went out unpaused — an escape (startedBeforeArming), not beforeArming: its sending is reported in the frame\'s session', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { await worker(page).ready(); page.pageSends('slow', 'POST', MCS, { session: 'W1', pauseIn: null, held: true, extra: WRITE }); await settle(page); },
        async (page) => { page.networkSends('slow', { session: 'W1', pauseIn: null, answer: 200, url: MCS }); await settle(page); },
    ]);
    const bw = r.result.blockWrites;
    assert.deepEqual(bw.beforeArming, [], 'it did not go out before arming');
    assert.deepEqual(bw.escaped.map((g) => [g.path, g.via, g.count, g.startedBeforeArming, g.statuses]), [['/list', ['worker'], 1, 1, [200]]]);
    assert.match(r.err, /\[ESCAPED\] 1 non-GET request\(s\).*POST mcs\.example\.net\/list \(worker; answered 200; 1 started before arming and sent while armed\)$/m);
    assert.deepEqual(r.page.chrome.leftBrowser, ['slow'], 'the model agrees: it left');
    assert.equal(bw.complete, false);
    assert.equal(r.code, 1);
});

test('F1, the control: a request of a frame of another site is reported sent in the frame\'s own session (measured: row rv-iframe-across-arming of the review) — the same stream is an escape (startedBeforeArming) there too', async () => {
    let frame;
    const r = await runCapture(ARGV, [
        async (page) => { frame = page.attachChild({ sessionId: 'S1', url: 'https://other.example.com/frame' }); await frame.ready(); frame.pageSends('slow', 'POST', MCS, { held: true, extra: WRITE }); await settle(page); },
        async (page) => { page.networkSends('slow', { session: 'S1', answer: 200, url: MCS }); await settle(page); },
    ]);
    assert.deepEqual(r.result.blockWrites.beforeArming, []);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => [g.path, g.via, g.startedBeforeArming, g.statuses]), [['/list', ['iframe'], 1, [200]]]);
    assert.equal(r.code, 1);
});

test('F1, signal 3 for a worker: its sending is reported in the frame\'s session, and a request the network stack sent is not notSent although every other signal holds (a preflight on record, refused, a failure, never paused)', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { await worker(page).ready(); },
        async (page) => {
            // a refused preflight, the request failed with no answer — and the network stack reported sending it (a stream no healthy Chrome produces: the cross-check must still hold for a worker)
            page.pageSends('w1', 'POST', MCS, { session: 'W1', pauseIn: null, preflight: 'refused', extra: WRITE });
            page.networkSends('w1', { session: 'W1', pauseIn: null });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.notSent, [], 'it was reported sent: not notSent');
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => [g.path, g.via]), [['/list', ['worker']]]);
    assert.equal(r.code, 1);
});

test('a dedicated worker\'s write paused in its frame\'s session is recognised by its id (the same id in both sessions) — also the next hop of a redirect, by the worker\'s own count of hops', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { await worker(page).ready(); page.pageSends('wr', 'POST', URL_('/a/one'), { session: 'W1', pauseIn: null, noPause: true, extra: WRITE }); await settle(page); },
        async (page) => {
            page.pageSends('wk3', 'POST', URL_('/a/save'), { session: 'W1', pauseIn: null, extra: WRITE });
            page.pageSends('wr', 'POST', URL_('/a/two'), { session: 'W1', pauseIn: null, redirectResponse: { status: 307, url: URL_('/a/one') }, extra: WRITE });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.params.requestId).sort(), ['fetch-wk3', 'fetch-wr']);
    assert.deepEqual(r.result.blockWrites.escaped, [], 'neither is an escape');
    assert.deepEqual(r.result.blockWrites.beforeArming.map((g) => g.path), ['/a/one'], 'the first hop went out before arming');
    assert.equal(r.code, 0, r.err);
});

test('a dedicated worker\'s request whose CORS preflight (reported in its frame\'s session) was refused is notSent, via worker', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { await worker(page).ready(); },
        async (page) => { page.pageSends('wp', 'POST', MCS, { session: 'W1', pauseIn: null, preflight: 'refused', extra: WRITE }); await settle(page); },
    ]);
    assert.deepEqual(r.result.notSent.map((g) => [g.path, g.via, g.why]), [['/list', ['worker'], ['its CORS preflight was refused (PreflightMissingAllowOriginHeader)']]]);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.equal(r.code, 0, r.err);
});

test('a dedicated worker whose session cannot bypass service workers is named as not covered; its write that a service worker took over and whose own request was stopped there is no escape (servedByServiceWorker)', async () => {
    let sw;
    const r = await runCapture(ARGV, [
        async (page) => {
            await worker(page, { bypassFails: 'not here' }).ready();
            sw = page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false });
            await settle(page);
        },
        async (page) => {
            page.pageSends('wk4', 'POST', URL_('/a/save'), { session: 'W1', pauseIn: null, viaServiceWorker: true, extra: WRITE });
            sw.pageSends('sw4', 'POST', URL_('/a/save'), { extra: WRITE });
            await settle(page);
        },
    ], { tab: { targetId: TAB, href: URL_('/a') } });
    const item = r.result.blockWrites.uncovered.find((u) => u.kind === 'dedicated worker not bypassing service workers');
    assert.ok(item, JSON.stringify(r.result.blockWrites.uncovered.map((u) => u.kind)));
    assert.match(item.reason, /Network\.setBypassServiceWorker failed in its session \(Network\.setBypassServiceWorker: not here\)/);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.deepEqual(r.result.blockWrites.servedByServiceWorker.map((g) => [g.path, g.count]), [['/a/save', 1]]);
    assert.equal(r.result.blockWrites.complete, false);
    assert.match(r.err, /\[UNCOVERED\].*dedicated worker not bypassing service workers/);
});

test('F3: a dedicated worker\'s write that was not paused while its own session bypassed service workers is an escape although a service worker session stopped a write of the same method and address — it cannot have been taken over by that worker', async () => {
    let sw;
    const r = await runCapture(ARGV, [
        async (page) => {
            await worker(page).ready();
            sw = page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false });
            await settle(page);
        },
        async (page) => {
            // not paused (a real escape: the worker's session bypasses service workers, so no service worker had it) ...
            page.pageSends('wk6', 'POST', URL_('/a/save'), { session: 'W1', pauseIn: null, noPause: true, extra: WRITE });
            // ... and the service worker's own write to the same address, which its session paused and failed (the credit of main explains ONE page request by one such write)
            sw.pageSends('sw6', 'POST', URL_('/a/save'), { extra: WRITE });
            await settle(page);
        },
    ], { tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.page.calls('Network.setBypassServiceWorker', 'W1').map((c) => c.params.bypass), [true, false], 'the worker\'s own session bypassed service workers while armed');
    assert.deepEqual(r.result.blockWrites.servedByServiceWorker, [], 'the worker\'s request was not explained away');
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => [g.path, g.via]), [['/a/save', ['worker']]]);
    assert.match(r.err, /\[ESCAPED\] 1 non-GET request\(s\).*POST fxg\.jinritemai\.com\/a\/save \(worker\)/);
    assert.equal(r.code, 1);
});

test('the help says that a dedicated worker\'s own requests bypass service workers too, told in its own session, and why', () => {
    const p = help.slice(help.indexOf('  --block-writes'), help.indexOf('  --arm-after')).replace(/\s+/g, ' ');
    assert.ok(p.includes('While armed the page\'s own requests bypass service workers (Network.setBypassServiceWorker), so a page a service worker controls is intercepted in the page'), 'the pinned sentence stays');
    assert.ok(p.includes('So do the requests of its dedicated workers, each told in its own session: the page\'s bypass does not reach them (measured: a worker\'s POST went to the service worker, and what that forwards is not reliably stopped)'), p);
});
