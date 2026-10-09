import { test } from 'node:test';
import assert from 'node:assert/strict';
import { help } from '../src/commands/capture.mjs';
import { TAB, URL_, miniChrome, runCapture, steady } from './capture-helpers.mjs';

// R2 of the second review. The tab a `capture --url` run opened was closed after the interception was off, and closing a tab runs its page's pagehide and unload handlers: the beacons and
// keepalive fetches they send reached the server unseen — at the normal end, and (since the interrupt closes the tab) on every Ctrl-C; plain --block too. Measured in Chrome 154
// (tools/capture-e2e.mjs, url-mode-close-unload and url-mode-interrupt-unload: 3 of 3 requests arrived, nothing in the result). Closing the target first does not help: the page's DevTools
// session is gone when the handlers send. A page that is left for about:blank while the interception is on has them paused like any other; with its scripts switched off first, a page that
// asks for confirmation before it is left does not hold the navigation. What the browser itself sends as a page goes (fetchLater) is not paused — it is seen.
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];
const URL_ARGV = ['--url', '/a/b', ...ARGV];
const WRITE = { postData: '{"x":1}' };
const TABPAGE = { tab: { targetId: TAB, href: URL_('/a/b') } };
const HANDLERS = ['pagehide-beacon', 'pagehide-fetch', 'unload-beacon'];

/** A tab of the run's own: closing it is recorded (with how many commands had been sent by then) and ends the connection; one attempt however many ask, as the real transport's. */
const ownTab = (opts = {}) => {
    const events = [];
    const page = miniChrome({ ...TABPAGE, ...opts });
    let closing = null;
    page.transport.closeCreatedTab = () => (closing ??= (async () => { events.push({ closed: true, after: page.sent.length }); page.conn.close(); return true; })());
    return { page, events };
};
/** What the page's handlers do as it is navigated away: they send (the model delivers the paused events after the answer to the navigation, as Chrome did). */
const handlersSendOnNavigate = (page, { names = HANDLERS, noPause = false } = {}) => {
    const prior = page.hooks.afterProcessed;
    page.hooks.afterProcessed = (method, params, sid) => {
        prior?.(method, params, sid);
        if (method === 'Page.navigate' && !sid) names.forEach((n, i) => page.pageSends(`u${i}`, 'POST', URL_(`/w/${n}`), { type: 'Ping', fetchType: 'Ping', noPause, extra: WRITE }));
    };
};
const methods = (page) => page.sent.map((s) => s.method);
const lastWindow = async () => {};

// ---- the normal end
test('R2: the tab a --url run opened is frozen and left for about:blank while the interception is on — what its handlers send as it goes is intercepted, recorded as leaving and failed — and only then is the interception ended and the tab closed', async () => {
    const { page, events } = ownTab();
    handlersSendOnNavigate(page);
    const r = await runCapture(URL_ARGV, [lastWindow, async (p) => { p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE }); await p.wait(20); }], { page, leaveQuietMs: 20 });
    const m = methods(page);
    const off = m.indexOf('Emulation.setScriptExecutionDisabled');
    const nav = m.indexOf('Page.navigate');
    assert.ok(off > 0 && nav > off, `frozen, then navigated: ${m.join(' ')}`);
    assert.equal(m.filter((x) => x === 'Page.navigate').length, 1, 'once');
    assert.deepEqual(page.sent[off].params, { value: true });
    assert.equal(page.sent[off].sessionId, undefined, 'the tab\'s own session');
    assert.deepEqual(page.sent[nav].params, { url: 'about:blank' });
    assert.equal(page.sent[nav].sessionId, undefined);
    const narrowing = m.findIndex((x, i) => i > nav && x === 'Fetch.enable');
    const fails = m.map((x, i) => (x === 'Fetch.failRequest' ? i : -1)).filter((i) => i >= 0);
    assert.equal(fails.length, 4, 'the write of the window and the three of the handlers were failed');
    assert.ok(fails.slice(1).every((i) => i > nav && i < narrowing), 'what the handlers sent was answered after the navigation and before the interception was narrowed');
    assert.deepEqual(page.sent[narrowing].params.patterns, [], 'the interception was narrowed only after that');
    assert.ok(m.lastIndexOf('Fetch.disable') > narrowing);
    assert.equal(events.length, 1);
    assert.ok(events[0].after >= m.lastIndexOf('Fetch.disable') + 1, 'the tab was closed after all of it');
    assert.deepEqual(page.chrome.leftBrowser, [], 'nothing left the browser');
    assert.deepEqual(page.chrome.released, []);
    const raw = r.result.blockedRaw;
    assert.equal(raw.length, 4);
    assert.equal(raw[0].leaving, undefined, 'a request of the window is not marked');
    assert.deepEqual(raw.slice(1).map((b) => [new URL(b.url).pathname.split('/').pop(), b.leaving, b.answered]), HANDLERS.map((n) => [n, true, true]));
    assert.deepEqual(r.result.blockWrites.leftPage, { navigated: true, scriptsOff: { in: 1, of: 1 }, frames: { navigated: 0, of: 0 }, intercepted: 3, error: null });
    assert.equal(r.result.blockWrites.complete, true);
    assert.deepEqual(r.result.blockWrites.uncovered, []);
    assert.equal(r.result.blockWrites.interceptedWrites, 4);
    assert.match(r.err, /\[LEAVING\] the tab this run opened was left for about:blank while the interception was still on: 3 request\(s\) its pagehide \/ unload handlers sent as it went were intercepted and recorded \(leaving: true in blockedRaw\)/);
    assert.doesNotMatch(r.err, /ESCAPED|RELEASED|NOT_COMPLETE/);
    assert.equal(r.code, 0, r.err);
});

test('R2: a tab that is not the run\'s own is never frozen or left — the operator\'s tab (no --url), --keep-tab, a run that intercepts nothing — and none of them has a leftPage', async () => {
    const plain = ownTab();
    const r1 = await runCapture(ARGV, [lastWindow, lastWindow], { page: plain.page });
    const kept = ownTab();
    const r2 = await runCapture([...URL_ARGV, '--keep-tab'], [lastWindow, lastWindow], { page: kept.page });
    const none = ownTab();
    const r3 = await runCapture(['--url', '/a/b', '--seconds', '2'], [lastWindow], { page: none.page });
    for (const [what, page] of [['plain', plain.page], ['--keep-tab', kept.page], ['nothing intercepted', none.page]]) {
        assert.equal(page.calls('Page.navigate').length, 0, `${what}: not navigated`);
        assert.equal(page.calls('Emulation.setScriptExecutionDisabled').length, 0, `${what}: not frozen`);
    }
    assert.equal('leftPage' in r1.result.blockWrites, false);
    assert.equal('leftPage' in r2.result.blockWrites, false);
    assert.doesNotMatch(r1.err + r2.err + r3.err, /\[LEAVING\]/);
    assert.deepEqual(plain.events.concat(kept.events), [], 'and none of them closed a tab');
});

test('R2: plain --block with --url leaves the page too: what its handlers send and a --block text matches is intercepted', async () => {
    const { page } = ownTab();
    handlersSendOnNavigate(page);
    const r = await runCapture(['--url', '/a/b', '--seconds', '2', '--block', '/w/'], [lastWindow], { page });
    assert.equal(page.calls('Page.navigate').length, 1);
    assert.deepEqual(page.chrome.leftBrowser, []);
    assert.deepEqual(r.result.blockedRaw.map((b) => b.leaving), [true, true, true]);
    assert.match(r.err, /\[LEAVING\] .* 3 request\(s\)/);
    assert.equal(r.code, 0, r.err);
});

test('R2: the frames of other sites the run attached to are frozen too (their own scripts live in their own process); a worker is not a frame and is left alone', async () => {
    const { page } = ownTab();
    const r = await runCapture(URL_ARGV, [lastWindow, async (p) => {
        p.attachChild({ sessionId: 'S1', targetId: 'F1', kind: 'iframe', url: 'https://elsewhere.example.com/f', waiting: false });
        p.attachChild({ sessionId: 'S2', targetId: 'W1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false });
        await p.wait(30);
    }], { page });
    assert.deepEqual(page.calls('Emulation.setScriptExecutionDisabled', 'S1').map((c) => c.params), [{ value: true }]);
    assert.equal(page.calls('Emulation.setScriptExecutionDisabled', 'S2').length, 0);
    assert.equal(page.calls('Emulation.setScriptExecutionDisabled').length, 2, 'the tab and the frame');
    assert.deepEqual(r.result.blockWrites.leftPage.scriptsOff, { in: 2, of: 2 });
    assert.equal(page.calls('Page.navigate', 'S2').length, 0, 'a worker is not navigated');
});

// ---- the frames of other sites: left by themselves first
// Measured (Chrome 154, a cross-site iframe whose pagehide and unload handlers send): left with the page, 3 of 3 requests arrived and the run saw none of them (released with the frame, no
// network event); the frame navigated away by its own session first, while that session still had the interception: all three paused, answered, none arrived.
const FRAME = 'https://elsewhere.example.com/frame';
const attachFrames = (p, ...ids) => ids.map((n, i) => p.attachChild({ sessionId: `S${n}`, targetId: `F${n}`, kind: 'iframe', url: `${FRAME}${n}`, waiting: false, ...(i > 0 ? {} : {}) }));
/**
 * What a frame's handlers do as the frame is navigated away by its own session: they send, and the frame's session goes (the process of the frame is replaced) — once what they sent has been
 * answered, not after a fixed time: on a slow machine a fixed time can come before the answer, and the model then lets the paused request go with the session, as Chrome does (the run that
 * measured it: 3 of 12 under load with a fixed 5 ms). The fallback timer only keeps a run that never answers from hanging; it does not hold the process.
 */
const frameHandlersSend = (page, sessions, { detach = true } = {}) => {
    const prior = page.hooks.afterProcessed;
    const waiting = new Set();
    const goes = (sid) => { if (waiting.delete(sid)) page.detachChild(sid); };
    page.hooks.afterProcessed = (method, params, sid) => {
        prior?.(method, params, sid);
        if (method === 'Page.navigate' && sid && sessions.includes(sid)) {
            page.pageSends(`${sid}-u0`, 'POST', URL_(`/w/frame-pagehide-${sid}`), { type: 'Ping', fetchType: 'Ping', session: sid, extra: WRITE });
            if (detach) { waiting.add(sid); setTimeout(() => goes(sid), 1500).unref(); }
        }
        if (method === 'Fetch.failRequest' && sid && waiting.has(sid)) setTimeout(() => goes(sid), 0);
    };
};

test('R2: a frame of another site is navigated away by its own session before the page is: what its handlers send is paused in its session, failed and recorded as leaving — and the frame going is no loss', async () => {
    const { page } = ownTab();
    frameHandlersSend(page, ['S1']);
    const r = await runCapture(URL_ARGV, [lastWindow, async (p) => { attachFrames(p, 1); await p.wait(30); }], { page, leaveQuietMs: 30 });
    const order = page.sent.filter((c) => c.method === 'Page.navigate').map((c) => c.sessionId ?? 'top');
    assert.deepEqual(order, ['S1', 'top'], 'the frame first, the page after');
    assert.deepEqual(page.sent.find((c) => c.method === 'Page.navigate' && c.sessionId === 'S1').params, { url: 'about:blank' });
    assert.deepEqual(page.chrome.leftBrowser, [], 'nothing the frame sent reached the platform');
    assert.deepEqual(page.calls('Fetch.failRequest', 'S1').map((c) => c.params.requestId), ['fetch-S1-u0']);
    const raw = r.result.blockedRaw;
    assert.deepEqual(raw.map((b) => [b.leaving, b.answered, b.context?.kind]), [[true, true, 'iframe']]);
    assert.deepEqual(r.result.blockWrites.leftPage, { navigated: true, scriptsOff: { in: 2, of: 2 }, frames: { navigated: 1, of: 1 }, intercepted: 1, error: null });
    assert.deepEqual(r.result.blockWrites.uncovered, [], 'the frame that went was left by itself under the interception: not named');
    assert.equal(r.result.blockWrites.complete, true);
    assert.match(r.err, /\[LEAVING\] .*\(1 of its 1 frame\(s\) of other sites were left first, each by itself\): 1 request\(s\)/);
    assert.equal(r.code, 0, r.err);
});

test('R2: frames are left deepest first — a frame attaches after its parent — and each only once; frames whose interception does not work are not navigated by themselves (they have nothing to protect them) and go with the page, named', async () => {
    const { page } = ownTab();
    const r = await runCapture(URL_ARGV, [lastWindow, async (p) => {
        attachFrames(p, 1, 2);
        p.attachChild({ sessionId: 'S3', targetId: 'F3', kind: 'iframe', url: `${FRAME}3`, waiting: false, enableFails: true });
        await p.wait(30);
    }], { page });
    assert.deepEqual(page.sent.filter((c) => c.method === 'Page.navigate').map((c) => c.sessionId ?? 'top'), ['S2', 'S1', 'top']);
    assert.equal(r.result.blockWrites.leftPage.frames.of, 2);
    assert.equal(page.calls('Page.navigate', 'S3').length, 0, 'the frame whose Fetch could not be enabled is left to go with the page');
});

test('R2: before the window is armed no frame has an interception to protect its handlers — Ctrl-C then leaves the page, and a frame is not navigated away by itself (it has nothing to be paused by)', async () => {
    const { page } = ownTab();
    const r = await runCapture(URL_ARGV, [async (p, ms, { interrupt }) => { attachFrames(p, 1); await p.wait(30); await interrupt(); }, async () => {}], { page });
    assert.equal(page.calls('Page.navigate', 'S1').length, 0, 'the frame has no Fetch interception yet');
    assert.deepEqual(page.sent.filter((c) => c.method === 'Page.navigate').map((c) => c.sessionId ?? 'top'), ['top'], 'the page itself is left; the frame goes with it');
    assert.ok(r.err.includes('[LEAVING]'));
});

test('R2: a frame that cannot be navigated away (no answer, an errorText) goes with the page — named, with the others of its kind — and is said in the [LEAVING] line', async () => {
    const { page } = ownTab({ hang: ['Page.navigate@S1'] });
    page.hooks.afterProcessed = (method, params, sid) => { if (method === 'Page.navigate' && !sid) setTimeout(() => page.detachChild('S1'), 5); };
    const r = await runCapture(URL_ARGV, [lastWindow, async (p) => { attachFrames(p, 1); await p.wait(30); }], { page, leaveMs: 700 });
    assert.deepEqual(r.result.blockWrites.leftPage.frames, { navigated: 0, of: 1, error: 'did not answer' });
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.kind), ['frame closed when the run left the page']);
    assert.match(r.result.blockWrites.uncovered[0].reason, /^1 frame\(s\) of other sites went with the page when this run left the tab it opened \(https:\/\/elsewhere\.example\.com\/frame1\)/);
    assert.match(r.err, /\(0 of its 1 frame\(s\) of other sites were left first, each by itself; the others: did not answer\)/);
    assert.equal(r.result.blockWrites.complete, false);
});

test('R2: a frame that goes after the leave has ended and before the interception is narrowed is still the leave\'s doing — "closed when the run left the page", never "closed while armed"; a frame the run navigated away itself is no loss even then', async () => {
    const { page } = ownTab({ hang: ['Page.navigate@S1'] });
    let asked = 0;
    page.hooks.afterProcessed = (method, params, sid) => {
        // Target.getTargets: at arming, at the end of the window, and once more after the leave (what it changed is looked for): the frames go while that last look is being taken
        if (method === 'Target.getTargets' && !sid && (asked += 1) === 3) { page.detachChild('S1'); page.detachChild('S2'); }
    };
    const r = await runCapture(URL_ARGV, [lastWindow, async (p) => { attachFrames(p, 1, 2); await p.wait(30); }], { page, leaveMs: 400 });
    assert.equal(asked, 3);
    const u = r.result.blockWrites.uncovered.filter((x) => x.kind.startsWith('frame closed'));
    assert.deepEqual(u.map((x) => x.kind), ['frame closed when the run left the page']);
    assert.match(u[0].reason, /^1 frame\(s\) .*\(https:\/\/elsewhere\.example\.com\/frame1\)/, 'S1 could not be navigated away; S2 was, and its going is no loss');
});

// ---- the page cannot be left
test('R2: a navigation that is never answered (a prompt for leaving the page that nobody answers) is waited for within the limit only — the tab is closed all the same, and the run says it was not left and is not complete', async () => {
    const { page, events } = ownTab({ hang: ['Page.navigate'] });
    const t0 = Date.now();
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page, leaveMs: 300 });
    const took = Date.now() - t0;
    // (the limit is 300 ms in all; a step that was held to its own 1 s instead took over a second — retried, as the suite's other timing assertions are: a stalled machine is not a defect)
    await steady(3, async () => {
        const again = ownTab({ hang: ['Page.navigate'] });
        const s = Date.now();
        await runCapture(URL_ARGV, [lastWindow, lastWindow], { page: again.page, leaveMs: 300 });
        assert.ok(Date.now() - s < 900, `bounded by the limit of the whole leave, not by the limit of each step (${Date.now() - s} ms)`);
    });
    assert.ok(took < 3000);
    assert.equal(r.result.blockWrites.leftPage.navigated, false);
    assert.match(r.result.blockWrites.leftPage.error, /^Page\.navigate did not answer within \d+ ms \(a prompt for leaving the page may be open\)$/);
    assert.equal(r.result.blockWrites.complete, false);
    assert.ok(r.result.blockWrites.notCovered.some((n) => /^the tab this run opened was closed without having been left under the interception \(Page\.navigate did not answer within \d+ ms/.test(n)), JSON.stringify(r.result.blockWrites.notCovered));
    assert.match(r.err, /\[LEAVING\] the tab this run opened could NOT be left under the interception \(Page\.navigate did not answer within \d+ ms \(a prompt for leaving the page may be open\)\): it is closed next, and what its pagehide \/ unload handlers send as it closes is not stopped/);
    assert.match(r.err, /\[NOT_COMPLETE\] the interception did NOT cover: .*closed without having been left/);
    assert.equal(events.length, 1, 'the tab was closed all the same');
    assert.ok(methods(page).includes('Fetch.disable'), 'and the interception was ended');
    assert.equal(r.code, 0, 'the exit code of an incomplete run does not change');
});

test('R2: a navigation that answers with an errorText is not "left"', async () => {
    const { page } = ownTab({ navigateErrorText: 'net::ERR_ABORTED' });
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page });
    assert.deepEqual(r.result.blockWrites.leftPage, { navigated: false, scriptsOff: { in: 1, of: 1 }, frames: { navigated: 0, of: 0 }, intercepted: 0, error: 'net::ERR_ABORTED' });
    assert.equal(r.result.blockWrites.complete, false);
    assert.match(r.err, /could NOT be left under the interception \(net::ERR_ABORTED\)/);
});

test('R2: a freeze that is never answered holds the run up for its own limit only — the page is left all the same', async () => {
    const { page } = ownTab({ hang: ['Emulation.setScriptExecutionDisabled'] });
    const t0 = Date.now();
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page, leaveMs: 600 });
    assert.ok(Date.now() - t0 < 4000, 'bounded');
    assert.equal(page.calls('Page.navigate').length, 1);
    assert.deepEqual(r.result.blockWrites.leftPage, { navigated: true, scriptsOff: { in: 0, of: 1 }, frames: { navigated: 0, of: 0 }, intercepted: 0, error: null });
    assert.match(r.err, /could be switched off in 0 of 1 places/);
});

test('R2: a step of the leave that throws is said as the reason the page was not left — it never takes the run down', async () => {
    const { page, events } = ownTab();
    const send = page.conn.send;
    page.conn.send = (method, ...rest) => { if (method === 'Page.navigate') throw new Error('the connection object broke'); return send(method, ...rest); };
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page });
    assert.equal(r.result.blockWrites.leftPage.navigated, false);
    assert.equal(r.result.blockWrites.leftPage.error, 'the connection object broke');
    assert.equal(r.result.blockWrites.complete, false);
    assert.match(r.err, /\[LEAVING\] .* could NOT be left under the interception \(the connection object broke\)/);
    assert.equal(events.length, 1, 'the tab was still closed');
    assert.equal(r.code, 0, r.err);
});

// ---- the order: what was paused is answered before the page goes
test('R2: a request the page sent as the scripts were switched off — its paused event arrives after the answer — is answered before the navigation: it would be cancelled with the page, and its answer would fail (a false "released")', async () => {
    const { page } = ownTab();
    let fired = false;
    page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Emulation.setScriptExecutionDisabled' && !sid && !fired) { fired = true; page.pageSends('late1', 'POST', URL_('/w/late'), { extra: WRITE }); }
    };
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page, quietMs: 30 });
    assert.ok(fired);
    const m = methods(page);
    const failedAt = page.sent.findIndex((s) => s.method === 'Fetch.failRequest' && s.params.requestId === 'fetch-late1');
    assert.ok(failedAt > 0 && failedAt < m.indexOf('Page.navigate'), `answered before the navigation: ${m.join(' ')}`);
    assert.deepEqual(page.chrome.cancelled, [], 'the navigation cancelled nothing');
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.deepEqual(r.result.blockWrites.notFailed, []);
    assert.equal(r.code, 0, r.err);
});

test('R2: the quiet moment after the page has gone is waited for — a request its handlers send a little late is still paused and answered before the interception is narrowed — and what the run waits for is the last request, not the clock', async () => {
    const { page } = ownTab();
    let late = false;
    page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Page.navigate' && !sid) {
            page.pageSends('u0', 'POST', URL_('/w/pagehide-beacon'), { type: 'Ping', fetchType: 'Ping', extra: WRITE });
            setTimeout(() => { late = true; page.pageSends('u1', 'POST', URL_('/w/unload-beacon'), { type: 'Ping', fetchType: 'Ping', extra: WRITE }); }, 40);
        }
    };
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page, leaveQuietMs: 120 });
    await new Promise((resolve) => setTimeout(resolve, 300)); // (a request that comes after the run is over is the run's loss: the model counts it as left)
    assert.ok(late, 'the second request was sent after the first');
    assert.equal(r.result.blockWrites.leftPage.intercepted, 2);
    assert.deepEqual(page.chrome.leftBrowser, []);
    assert.equal(r.code, 0, r.err);
});

test('R2: a request the browser sends itself as the page goes (not paused: only the network layer reports it) also extends the quiet moment — a request that comes after it is still paused and answered before the interception is narrowed', async () => {
    const { page } = ownTab();
    page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Page.navigate' && !sid) {
            setTimeout(() => page.pageSends('l0', 'POST', URL_('/w/fetch-later'), { type: 'Fetch', noPause: true, extra: WRITE }), 70);
            setTimeout(() => page.pageSends('l1', 'POST', URL_('/w/unload-beacon'), { type: 'Ping', fetchType: 'Ping', extra: WRITE }), 160);
        }
    };
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page, leaveQuietMs: 100 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(page.chrome.leftBrowser, ['l0'], 'only the first one left: it is the browser\'s own and cannot be stopped; the second was paused and answered, not released');
    assert.equal(r.result.blockWrites.leftPage.intercepted, 1);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path), ['/w/fetch-later']);
});

test('R2: every request that is paused keeps the quiet moment going — a second one that comes after the first, within the moment, is paused and answered before the interception is narrowed', async () => {
    const { page } = ownTab();
    page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Page.navigate' && !sid) {
            setTimeout(() => page.pageSends('p0', 'POST', URL_('/w/pagehide-beacon'), { type: 'Ping', fetchType: 'Ping', extra: WRITE }), 70);
            setTimeout(() => page.pageSends('p1', 'POST', URL_('/w/unload-beacon'), { type: 'Ping', fetchType: 'Ping', extra: WRITE }), 160);
        }
    };
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page, leaveQuietMs: 100 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(page.chrome.leftBrowser, [], 'both were paused and answered');
    assert.equal(r.result.blockWrites.leftPage.intercepted, 2);
});

test('R2: a frame\'s handlers that send a little after the frame was navigated away are paused and answered before the page is navigated (the frame goes with the page: what it had paused is released)', async () => {
    const { page } = ownTab();
    let missed = false;
    page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Page.navigate' && sid === 'S1') setTimeout(() => { try { page.pageSends('f1', 'POST', URL_('/w/frame-late'), { type: 'Ping', fetchType: 'Ping', session: 'S1', extra: WRITE }); } catch { missed = true; } }, 60);
        if (method === 'Page.navigate' && !sid) page.detachChild('S1');
    };
    const r = await runCapture(URL_ARGV, [lastWindow, async (p) => { attachFrames(p, 1); await p.wait(30); }], { page, leaveQuietMs: 120 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(missed, false, 'the frame was still there when its handlers sent');
    assert.deepEqual(page.chrome.leftBrowser, [], 'and nothing it sent was released with it');
    assert.equal(r.result.blockWrites.leftPage.intercepted, 1);
});

test('R2: what the page\'s handlers sent is counted once the answers are confirmed — a confirmation that is late is waited for, one that never comes is not counted as intercepted', async () => {
    const late = ownTab();
    late.page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Page.navigate' && !sid) { late.page.chrome.slow.set('fetch-u0', 120); late.page.pageSends('u0', 'POST', URL_('/w/pagehide-beacon'), { type: 'Ping', fetchType: 'Ping', extra: WRITE }); }
    };
    const r1 = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page: late.page });
    assert.equal(r1.result.blockWrites.leftPage.intercepted, 1, 'the late confirmation was waited for');
    assert.match(r1.err, /\[LEAVING\] .*: 1 request\(s\) its pagehide/);
    const never = ownTab();
    never.page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Page.navigate' && !sid) { never.page.chrome.silent.add('fetch-u0'); never.page.pageSends('u0', 'POST', URL_('/w/pagehide-beacon'), { type: 'Ping', fetchType: 'Ping', extra: WRITE }); }
    };
    const r2 = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page: never.page, drainMs: 150 });
    assert.equal(r2.result.blockedRaw.filter((b) => b.leaving).length, 1);
    assert.equal(r2.result.blockWrites.leftPage.intercepted, 0, 'an answer that was never confirmed is not an interception');
    assert.match(r2.err, /\[LEAVING\] .*: 0 request\(s\) its pagehide/);
    assert.match(r2.err, /\[RELEASED\] 1 intercepted request\(s\) could not be failed/);
});

test('the quiet moment after the page has gone is a knob of the command (ctx.leaveQuietMs, which src/cli.mjs passes on): with none, a request that comes 40 ms late is missed — the tests of the quiet moment rely on it', async () => {
    const { page } = ownTab();
    page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Page.navigate' && !sid) setTimeout(() => page.pageSends('k1', 'POST', URL_('/w/unload-beacon'), { type: 'Ping', fetchType: 'Ping', extra: WRITE }), 40);
    };
    await runCapture(URL_ARGV, [lastWindow, lastWindow], { page, leaveQuietMs: 0 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(page.chrome.leftBrowser, ['k1'], 'nothing waited for it: it came after the interception had ended');
});

// ---- what leaving cannot stop, and what it changes
test('R2: a read the handlers make (a GET, which is paused and let go) keeps the quiet moment going too — a write that comes after it, within the moment, is still paused and answered', async () => {
    const { page } = ownTab();
    page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Page.navigate' && !sid) {
            setTimeout(() => page.pageSends('g0', 'GET', URL_('/w/read-something'), { type: 'XHR', fetchType: 'XHR' }), 70);
            setTimeout(() => page.pageSends('g1', 'POST', URL_('/w/unload-beacon'), { type: 'Ping', fetchType: 'Ping', extra: WRITE }), 160);
        }
    };
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page, leaveQuietMs: 100 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(page.chrome.leftBrowser, [], 'the write was paused and answered, not released');
    assert.equal(r.result.blockWrites.leftPage.intercepted, 1);
});

test('R2: what the browser itself sends as the page goes (a fetchLater() request: not paused) is seen and listed as escaped — exit 1 — instead of leaving unseen as the tab closes', async () => {
    const { page } = ownTab();
    handlersSendOnNavigate(page, { names: ['fetch-later'], noPause: true });
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page });
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => `${g.method} ${g.path}`), ['POST /w/fetch-later']);
    assert.match(r.err, /\[ESCAPED\] 1 non-GET request\(s\)/);
    assert.equal(r.result.blockWrites.complete, false);
    assert.equal(r.code, 1);
});

test('R2: frames of other sites that go with the page (one that could not be navigated away by itself) are named — apart from the frames the page itself removed during the window', async () => {
    const { page } = ownTab({ hang: ['Page.navigate@S1'] });
    page.hooks.afterProcessed = (method, params, sid) => { if (method === 'Page.navigate' && !sid) page.detachChild('S1'); };
    const r = await runCapture(URL_ARGV, [lastWindow, async (p) => {
        p.attachChild({ sessionId: 'S1', targetId: 'F1', kind: 'iframe', url: 'https://elsewhere.example.com/leaves-with-the-page', waiting: false });
        p.attachChild({ sessionId: 'S2', targetId: 'F2', kind: 'iframe', url: 'https://elsewhere.example.com/removed-by-the-page', waiting: false });
        await p.wait(30);
        p.detachChild('S2');
        await p.wait(30);
    }], { page, leaveMs: 700 });
    const u = r.result.blockWrites.uncovered;
    assert.deepEqual(u.map((x) => x.kind).sort(), ['frame closed when the run left the page', 'frame closed while armed']);
    assert.match(u.find((x) => x.kind === 'frame closed while armed').reason, /^1 frame\(s\) of other sites went away during the window \(https:\/\/elsewhere\.example\.com\/removed-by-the-page\)/);
    assert.match(u.find((x) => x.kind === 'frame closed when the run left the page').reason, /^1 frame\(s\) of other sites went with the page when this run left the tab it opened \(https:\/\/elsewhere\.example\.com\/leaves-with-the-page\)/);
    assert.equal(r.result.blockWrites.complete, false);
    assert.match(r.err, /\[UNCOVERED\] \(found while the tab was left\) 1 item\(s\).*frame closed when the run left the page/);
});

// ---- Ctrl-C, a failure
test('R2: Ctrl-C leaves the page too: frozen, left, answered, the interception ended, and only then the tab closed — all before the hook returns', async () => {
    const { page, events } = ownTab();
    handlersSendOnNavigate(page);
    let atReturn = null;
    const r = await runCapture(URL_ARGV, [lastWindow, async (p, ms, { interrupt }) => {
        p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE });
        await p.wait(20);
        await interrupt();
        atReturn = { events: events.map((e) => ({ ...e })), methods: methods(p), sent: [...p.sent] };
    }], { page });
    const m = atReturn.methods;
    const nav = m.indexOf('Page.navigate');
    assert.ok(m.indexOf('Emulation.setScriptExecutionDisabled') > 0 && m.indexOf('Emulation.setScriptExecutionDisabled') < nav);
    const narrowing = m.findIndex((x, i) => i > nav && x === 'Fetch.enable');
    assert.ok(nav > 0 && narrowing > nav && m.lastIndexOf('Fetch.disable') > narrowing);
    assert.equal(atReturn.events.length, 1, 'the tab was closed by the time the hook returned');
    assert.ok(atReturn.events[0].after > m.lastIndexOf('Fetch.disable'));
    assert.deepEqual(page.chrome.leftBrowser, [], 'what the handlers sent as the tab went did not reach the platform');
    assert.equal(page.calls('Page.navigate').length, 1);
    assert.match(r.err, /\[LEAVING\] .* 3 request\(s\)/);
    assert.match(r.err, /\[INTERRUPTED\] the tab this run opened \(target ABCDEF12\) was closed/);
});

test('R2: Ctrl-C while the normal end is leaving the page waits for that leave — one navigation, however many ask', async () => {
    const { page } = ownTab();
    handlersSendOnNavigate(page);
    let intr = null;
    let hookDone = null;
    const prior = page.hooks.afterProcessed;
    page.hooks.afterProcessed = (method, params, sid) => { prior(method, params, sid); if (method === 'Page.navigate' && !sid) hookDone = intr(); };
    const r = await runCapture(URL_ARGV, [lastWindow, async (p, ms, { interrupt }) => { intr = interrupt; }], { page, leaveQuietMs: 20 });
    await hookDone;
    assert.equal(page.calls('Page.navigate').length, 1);
    assert.equal(page.calls('Emulation.setScriptExecutionDisabled').length, 1);
    assert.deepEqual(page.chrome.leftBrowser, []);
    assert.ok(r.result.blockWrites.leftPage.navigated);
});

test('R2: a hook that cannot leave the page returns within its limit — the tab is closed all the same and the notes say it was not left', async () => {
    const { page, events } = ownTab({ hang: ['Page.navigate'] });
    let hookMs = null;
    const r = await runCapture(URL_ARGV, [lastWindow, async (p, ms, { interrupt }) => { const s = Date.now(); await interrupt(); hookMs = Date.now() - s; }], { page, leaveMs: 250 });
    assert.ok(hookMs < 2500, `${hookMs} ms`);
    assert.equal(events.length, 1, 'closed');
    assert.match(r.err, /\[LEAVING\] the tab this run opened could NOT be left under the interception \(Page\.navigate did not answer/);
    assert.match(r.err, /\[INTERRUPTED\] the tab this run opened \(target ABCDEF12\) was closed/);
});

test('R2: the interrupt hook gives the leave at most 700 ms of its 4 s, whatever the limit of a normal end is', async () => {
    await steady(3, async () => {
        const { page } = ownTab({ hang: ['Page.navigate'] });
        let hookMs = null;
        await runCapture(URL_ARGV, [lastWindow, async (p, ms, { interrupt }) => { const s = Date.now(); await interrupt(); hookMs = Date.now() - s; }], { page, leaveMs: 1500, closeTabMs: 100 });
        assert.ok(hookMs < 900, `the navigation that is never answered held the hook for ${hookMs} ms (the limit of a normal end is 1.5 s; the hook\'s is 0.7 s)`);
    });
});

test('R2: a run that fails after it attached leaves the page before it ends the interception, and still closes the tab', async () => {
    const { page, events } = ownTab();
    handlersSendOnNavigate(page);
    await assert.rejects(runCapture(URL_ARGV, [lastWindow, async () => { throw new Error('the page broke'); }], { page }), /the page broke/);
    const m = methods(page);
    const nav = m.indexOf('Page.navigate');
    assert.ok(nav > 0 && m.lastIndexOf('Fetch.disable') > nav);
    assert.equal(events.length, 1);
    assert.deepEqual(page.chrome.leftBrowser, []);
});

test('R2: a connection that is gone cannot be used to leave the page: nothing is sent, the loss is what is said', async () => {
    const { page } = ownTab();
    const r = await runCapture(URL_ARGV, [lastWindow, async (p) => { p.closeWs(); await p.wait(10); }], { page });
    assert.equal(page.calls('Page.navigate').length, 0);
    assert.equal('leftPage' in r.result.blockWrites, false);
    assert.equal(r.result.blockWrites.connectionLost, true);
});

// ---- the words
test('R2: the help says how the tab of a --url run is left, what that does and does not stop (fetchLater), and that --keep-tab does not leave it', () => {
    const p = help.replace(/\s+/g, ' ');
    for (const phrase of [
        'Closing a tab runs its page\'s pagehide and unload handlers, and what they sent went out after the interception was off (measured: every beacon and keepalive fetch of such a page, at the end of a run and on every Ctrl-C)',
        'so with --url (--block alone too) the run first switches the scripts of the tab it opened off — no prompt for leaving the page (beforeunload, after a click) can hold it, nothing can retry — leaves it for about:blank while the interception is still on, waits for a quiet moment, and only then ends the interception and closes the tab',
        'what the handlers send as the page goes is intercepted, recorded (leaving: true in blockedRaw) and failed like anything else, and blockWrites.leftPage says how it went ([LEAVING])',
        'Each frame of another site is navigated away by its own session first (a frame that goes with the page releases what its handlers send, unseen — measured); one that cannot be goes with the page and is named ([UNCOVERED] frame closed when the run left the page)',
        'A page that cannot be left within the limit is closed all the same: the run says so, blockWrites.complete is false, and what its handlers send as it closes is not stopped',
        'a request the page queued with fetchLater(): the browser sends it itself when its delay is over or the page goes away, and does not pause it (measured, Chrome 154): it reaches the platform, and is listed as escaped ([ESCAPED], exit 1) when the run sees it go',
        '--keep-tab with --url: leave the new tab open afterwards (it is not frozen or left: the page stays as it is, with the interception off)',
    ]) assert.ok(p.includes(phrase), `the help says: ${phrase}`);
});

test('R2: blockWrites.note explains leftPage', async () => {
    const { page } = ownTab();
    const r = await runCapture(URL_ARGV, [lastWindow, lastWindow], { page });
    assert.ok(r.result.blockWrites.note.includes('leftPage (a --url run) says how the tab the run opened was left before it was closed: navigated is true when it was left for about:blank while the interception was still on, scriptsOff counts the places (the tab, its frames of other sites) whose scripts were switched off first, frames counts the frames of other sites that were navigated away by themselves before the page, intercepted counts the requests its pagehide / unload handlers sent as it went (leaving: true in blockedRaw), error says why it was not left (then the run is not complete)'));
});
