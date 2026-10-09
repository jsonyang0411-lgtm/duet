import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCapture } from './capture-helpers.mjs';

// A property test for the rule that matters most (test/capture-preflight.test.mjs pins the rule case by case): a request that really left the browser is NEVER called notSent, and is never
// left out of the report. The ground truth is the model of Chrome itself (test/capture-helpers.mjs, built from what a real Chrome 154 was measured to do): `chrome.leftBrowser` lists every
// write that was neither paused nor refused before it left. The streams are made up from a seeded generator — the outcomes of a preflight the model knows (ok, refused, header-refused,
// unreachable, redirected, abandoned), requests that are paused or not, before and after arming, in the page, an iframe and a dedicated worker, with and without --block, the preflight's
// events in a different order or silent — plus hand-made oddities that no healthy Chrome produces and that a loose reading of "the preflight failed" would turn into a false notSent: a
// preflight reported twice, a request with no preflight at all that fails with a CORS error of the preflight family, a preflight answered 2xx that fails afterwards, a preflight reported in
// another session, a request that is reported sent or answered although its preflight failed (the ground truth then is that it left), one that a paused event carries all the same, a request
// whose first hop left and whose next hop's preflight was refused — and, in about one stream in six, a request the page started BEFORE arming that the network stack sends only while armed (it waited for
// its CORS preflight), in the page, a frame and a dedicated worker (whose sending is reported in the session of its frame, as Chrome does). Each stream is a scenario of its own (its number is its seed: a failure names it, and the same number replays it).
//   I1  nothing that left the browser is ever listed in notSent;
//   I2  nothing that left the browser goes unreported: it is in beforeArming, afterWindow, escaped, servedByServiceWorker or notBlocked;
//   I3  a request listed in notSent was never paused (it is not in blockedRaw), and a run that lists an escape exits 1;
//   I4  a request that a paused event carried is never listed in notSent, whatever was done with it;
//   I5  a request the page started BEFORE arming and the network stack sent while armed (it waited for its CORS preflight) is listed as escaped, never as beforeArming — in the page, a frame and a
//       dedicated worker, whose sending is reported in the session of its frame (the second review found that the run looked for it in the worker's own).
const WRITE = { postData: '{"x":1}' };
const HOSTS = ['https://fxg.jinritemai.com', 'https://mcs.example.net', 'https://mon.example.net'];
const SCENARIOS = 48;

const lcg = (seed) => {
    let s = seed;
    return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
};

/** The scenario with this number: the options of the run, and the requests it sends. */
function scenario(n) {
    const rnd = lcg(1000 + n);
    const pick = (list) => list[Math.floor(rnd() * list.length)];
    const withBlock = rnd() < 0.35;
    const blockWrites = withBlock ? rnd() < 0.5 : true;
    const argv = [...(blockWrites ? ['--block-writes', '--seconds', '4', '--arm-after', '1'] : ['--seconds', '3']), ...(withBlock ? ['--block', '/blk/'] : [])];
    const reqs = [];
    const count = 1 + Math.floor(rnd() * 5);
    for (let i = 0; i < count; i += 1) {
        reqs.push({
            id: `r${i}`, where: pick(['page', 'page', 'iframe', 'worker']), when: blockWrites ? pick(['before', 'armed', 'armed']) : 'armed',
            host: pick(HOSTS), blk: withBlock && rnd() < 0.5,
            preflight: pick([null, null, 'ok', 'ok', 'refused', 'header-refused', 'unreachable', 'redirected', 'abandoned']),
            noPause: rnd() < 0.25, first: rnd() < 0.3, silent: rnd() < 0.3,
            hand: pick([null, null, null, 'twice', 'other-session', 'no-record', 'late-ok-fail', 'sent', 'answered', 'paused', 'hop', 'across', 'across']),
            method: pick(['POST', 'POST', 'PUT', 'DELETE']),
        });
    }
    return { argv, reqs, blockWrites };
}

/** Run one scenario through the real `capture` and the model; returns what the invariants say went wrong, and what the run looked like. */
async function play(n) {
    const sc = scenario(n);
    const problems = [];
    const byPath = new Map();
    const pausedByHand = new Set(); // the ids of the requests a paused event was made up for
    const acrossLater = []; // the requests the page started before arming that the network stack sends while armed (I5)
    let frame;
    let worker;
    const send = (page, r) => {
        const sess = r.where === 'iframe' ? frame : r.where === 'worker' ? worker : null;
        const url = `${r.host}${r.blk ? '/blk' : ''}/f/${r.id}`;
        byPath.set(`/f/${r.id}`, r);
        const opts = { extra: WRITE, noPause: r.noPause, preflightFirst: r.first, preflightSilent: r.silent };
        const emit = (id, method, u, o) => (sess ? sess.pageSends(id, method, u, { ...o, ...(r.where === 'worker' ? { pauseIn: null } : {}) }) : page.pageSends(id, method, u, o));
        const failedIn = sess?.sessionId;
        const preflightRecord = (pfId) => page.emitEvent('Network.requestWillBeSent', { requestId: pfId, type: 'Other', initiator: { type: 'preflight', requestId: r.id }, request: { method: 'OPTIONS', url, headers: {} } });
        if (r.hand === 'twice' && r.preflight) {
            // a preflight reported twice (a redirected one, were it reported as a chain): two records, and two are not ONE
            emit(r.id, r.method, url, { ...opts, noPause: true });
            preflightRecord(`pf-${r.id}`); preflightRecord(`pf-${r.id}`);
            page.emitEvent('Network.loadingFailed', { requestId: `pf-${r.id}`, type: 'Preflight', errorText: 'net::ERR_INVALID_REDIRECT' });
            page.emitEvent('Network.loadingFailed', { requestId: r.id, type: 'XHR', errorText: 'net::ERR_FAILED', corsErrorStatus: { corsError: 'PreflightDisallowedRedirect' } }, failedIn);
            return;
        }
        if (r.hand === 'across' && r.when === 'before' && !r.blk) {
            // the page started it before arming and it waits (for its CORS preflight); the network stack sends it later, while armed (the step `second` does): see `acrossLater`
            emit(r.id, r.method, url, { ...opts, preflight: null, noPause: false, held: true });
            acrossLater.push(r);
            return;
        }
        if (r.hand === 'no-record') {
            // a CORS error of the preflight family on a request that has no preflight on record at all
            emit(r.id, r.method, url, { ...opts, preflight: null, noPause: true });
            page.emitEvent('Network.loadingFailed', { requestId: r.id, type: 'XHR', errorText: 'net::ERR_FAILED', corsErrorStatus: { corsError: 'PreflightMissingAllowOriginHeader' } }, failedIn);
            return;
        }
        if (r.hand === 'late-ok-fail') {
            // a preflight answered 2xx, whose failure is reported afterwards
            emit(r.id, r.method, url, { ...opts, preflight: 'ok', noPause: true });
            page.emitEvent('Network.loadingFailed', { requestId: `pf-${r.id}`, type: 'Preflight', errorText: 'net::ERR_CONNECTION_RESET' });
            page.emitEvent('Network.loadingFailed', { requestId: r.id, type: 'XHR', errorText: 'net::ERR_FAILED', corsErrorStatus: { corsError: 'PreflightInvalidStatus' } }, failedIn);
            return;
        }
        const failedPreflight = r.preflight !== null && r.preflight !== 'ok';
        if ((r.hand === 'sent' || r.hand === 'answered') && failedPreflight) {
            // the preflight failed and the request is reported sent (ExtraInfo) or answered all the same: the ground truth is that it left, whatever the preflight says
            emit(r.id, r.method, url, { ...opts, preflight: r.preflight });
            page.emitEvent(r.hand === 'sent' ? 'Network.requestWillBeSentExtraInfo' : 'Network.responseReceived',
                r.hand === 'sent' ? { requestId: r.id, headers: {}, associatedCookies: [] } : { requestId: r.id, type: 'XHR', response: { status: 200, url } }, failedIn);
            page.chrome.leftBrowser.push(r.id);
            return;
        }
        if (r.hand === 'paused' && failedPreflight) {
            // the preflight failed, and a paused event carries the request's id all the same (an impossible stream: capture answers it like any other)
            emit(r.id, r.method, url, { ...opts, preflight: r.preflight });
            page.chrome.paused.set(`fetch-${r.id}`, { method: r.method });
            page.emitEvent('Fetch.requestPaused', { requestId: `fetch-${r.id}`, networkId: r.id, resourceType: 'XHR', request: { method: r.method, url, headers: {}, ...WRITE } });
            pausedByHand.add(r.id);
            return;
        }
        if (r.hand === 'hop' && failedPreflight) {
            // the first hop left (and nothing was reported of its sending: only the hop count says that the request was redirected); the preflight of the next hop (the same request id) was refused
            emit(r.id, r.method, url, { ...opts, preflight: null, noPause: true });
            emit(r.id, r.method, url, { ...opts, preflight: r.preflight, redirectResponse: { status: 307, url } });
            return;
        }
        emit(r.id, r.method, url, { ...opts, preflight: r.preflight, preflightSession: r.hand === 'other-session' ? null : undefined });
    };
    const first = async (page) => {
        frame = page.attachChild({ sessionId: 'S1', url: 'https://other.example.com/frame' });
        worker = page.attachChild({ sessionId: 'W1', kind: 'worker', url: 'https://fxg.jinritemai.com/w.js' });
        await Promise.all([frame?.ready(), worker?.ready()]);
        for (const r of sc.reqs.filter((x) => x.when === 'before')) send(page, r);
        await page.wait(10);
    };
    const second = async (page) => {
        for (const r of acrossLater) {
            // (a dedicated worker's sending is reported in the session of its frame — measured — a frame's in its own; the answer comes in the session that reported the request)
            const sess = r.where === 'iframe' ? frame : r.where === 'worker' ? worker : null;
            page.networkSends(r.id, { session: sess?.sessionId, ...(r.where === 'worker' ? { pauseIn: null } : {}), answer: r.method === 'POST' ? 200 : null, url: `${r.host}/f/${r.id}` });
        }
        for (const r of sc.reqs.filter((x) => x.when === 'armed')) send(page, r);
        await page.wait(15);
    };
    // (a plain --block run has one wait only)
    const run = await runCapture(sc.argv, sc.blockWrites ? [first, second] : [async (page) => { await first(page); await second(page); }], { latencyMs: 1 });
    const bw = run.result.blockWrites;
    const paths = (list) => new Set((list ?? []).map((g) => g.path));
    const notSent = paths(run.result.notSent);
    const reported = [bw?.escaped, bw?.beforeArming, bw?.afterWindow, bw?.servedByServiceWorker, run.result.notBlocked].map(paths);
    const blockedPaths = new Set((run.result.blockedRaw ?? []).filter((b) => b.method !== 'OPTIONS').map((b) => new URL(b.url).pathname));
    const left = new Set(run.page.chrome.leftBrowser.map((l) => l.split('/').pop()).filter((id) => byPath.has(`/f/${id}`)));
    const names = (id) => [`/f/${id}`, `/blk/f/${id}`];
    for (const id of left) {
        if (names(id).some((p) => notSent.has(p))) problems.push(`I1 scenario ${n}: ${JSON.stringify(byPath.get(`/f/${id}`))} left the browser and is listed as notSent (argv ${sc.argv.join(' ')})`);
        if (!names(id).some((p) => reported.some((set) => set.has(p)))) problems.push(`I2 scenario ${n}: ${JSON.stringify(byPath.get(`/f/${id}`))} left the browser and is not reported (argv ${sc.argv.join(' ')})`);
    }
    for (const p of notSent) if (blockedPaths.has(p)) problems.push(`I3 scenario ${n}: ${p} is listed as notSent and was paused`);
    for (const id of pausedByHand) if (names(id).some((p) => notSent.has(p))) problems.push(`I4 scenario ${n}: ${JSON.stringify(byPath.get(`/f/${id}`))} was carried by a paused event and is listed as notSent (argv ${sc.argv.join(' ')})`);
    if (bw && bw.escaped.length > 0 && run.code !== 1) problems.push(`I3 scenario ${n}: the run lists an escape and exits ${run.code}`);
    for (const r of acrossLater) {
        if (!paths(bw?.escaped).has(`/f/${r.id}`) || paths(bw?.beforeArming).has(`/f/${r.id}`)) problems.push(`I5 scenario ${n}: ${JSON.stringify(r)} was started before arming and sent while armed and is not listed as escaped (argv ${sc.argv.join(' ')})`);
    }
    return { problems, notSent: notSent.size, escaped: bw?.escaped.length ?? 0, intercepted: blockedPaths.size, left: left.size, across: acrossLater.length };
}

test('property: whatever the model says left the browser is never listed as notSent and is never left out of the report, and a request started before arming and sent while armed is an escape — 48 seeded streams of preflights in every outcome, in the page, a frame and a worker, with --block and without', async () => {
    const stats = { notSent: 0, escaped: 0, intercepted: 0, left: 0, across: 0 };
    const problems = [];
    for (let n = 0; n < SCENARIOS; n += 1) {
        const r = await play(n);
        problems.push(...r.problems);
        for (const k of Object.keys(stats)) stats[k] += r[k];
    }
    assert.deepEqual(problems, []);
    // (the streams are not vacuous: some requests were refused before they left, some left, some were intercepted)
    assert.ok(stats.notSent >= 10 && stats.escaped >= 10 && stats.intercepted >= 10 && stats.left >= 30 && stats.across >= 6, JSON.stringify(stats));
});

test('the generator is deterministic: a scenario number is its seed', () => {
    assert.deepEqual(scenario(7), scenario(7));
    assert.notDeepEqual(scenario(7), scenario(8));
    assert.ok(scenario(3).reqs.length >= 1 && scenario(3).reqs.length <= 5);
});
