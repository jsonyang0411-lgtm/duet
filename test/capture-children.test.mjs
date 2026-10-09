import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAB, URL_, miniChrome, runCapture } from './capture-helpers.mjs';

// With --block-writes the tool asks Chrome to attach the child targets of the tab — out-of-process iframes (cross-site and sandboxed frames)
// and service workers — so that they get the interception the page has. Measured in Chrome 154 (tools/capture-e2e.mjs): without this, a write
// from a cross-site or sandboxed frame or from a service worker reached the server with nothing said; with it they are stopped. What could not
// be made to work — a service worker that STARTS while attached (idle when the run began) — is reported instead.
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];
const AUTO = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
const WRITE = { postData: '{"sku":1}' };
const FRAME = 'https://other.example.com/frame?token=zz';
const settle = (page) => page.wait(40);

test('auto-attach is asked for with --block-writes only, and turned off last', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}]);
    const auto = r.page.calls('Target.setAutoAttach');
    assert.deepEqual(auto.map((c) => c.params), [AUTO, { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }]);
    assert.equal(r.page.sent.at(-1).method, 'Target.setAutoAttach', 'after Fetch was disabled: what is left unanswered is not released by the detaching');
    assert.equal(r.page.sent.map((s) => s.method).indexOf('Target.setAutoAttach') > r.page.sent.map((s) => s.method).indexOf('Network.enable'), true);
    assert.deepEqual(r.result.blockWrites.autoAttach, { on: true });
    for (const argv of [['--block', 'modifySku', '--seconds', '3'], ['--seconds', '2']]) {
        const plain = await runCapture(argv, [async () => {}]);
        assert.equal(plain.page.calls('Target.setAutoAttach').length, 0, argv.join(' '));
    }
});

test('a frame of another site that exists before arming: Network on, no Fetch until armed, then the same patterns as the page; its write is failed IN ITS SESSION and recorded with where it came from', async () => {
    let child;
    const r = await runCapture(ARGV, [
        // (a frame that existed before auto-attach was turned on is not waiting for the debugger, and reports its url: measured)
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: FRAME, waiting: false }); await child.ready(); },
        async (page) => { child.pageSends('c1', 'POST', 'https://other.example.com/save?token=zz&x=1', { extra: WRITE }); await settle(page); },
    ], { targetInfos: [{ targetId: TAB, type: 'page', url: URL_('/a') }, { targetId: 'T-S1', type: 'iframe', url: FRAME, parentFrameId: TAB }], tab: { targetId: TAB, href: URL_('/a') } });
    const s1 = (m) => r.page.calls(m, 'S1');
    assert.equal(s1('Network.enable').length, 1);
    assert.equal(s1('Fetch.enable').length >= 2, true, 'armed, then narrowed');
    assert.deepEqual(s1('Fetch.enable')[0].params.patterns.map((p) => p.resourceType), ['XHR', 'Fetch', 'Ping', 'Other', 'Document', 'CSPViolationReport'], 'the first Fetch.enable of the child is the armed one: nothing was paused in it before');
    assert.deepEqual(s1('Target.setAutoAttach').map((c) => c.params), [AUTO], 'frames inside it are attached too');
    assert.equal(s1('Runtime.runIfWaitingForDebugger').length, 0, 'it was not waiting for the debugger');
    // C-01: while armed the frame's requests bypass service workers too (after its Fetch is armed), and the bypass is switched off again when the interception is narrowed
    assert.deepEqual(s1('Network.setBypassServiceWorker').map((c) => c.params.bypass), [true, false]);
    const order = r.page.sent.filter((c) => c.sessionId === 'S1').map((c) => c.method);
    assert.ok(order.indexOf('Fetch.enable') < order.indexOf('Network.setBypassServiceWorker'), 'the bypass follows the armed Fetch.enable');
    assert.deepEqual(s1('Fetch.failRequest').map((c) => c.params), [{ requestId: 'fetch-c1', errorReason: 'BlockedByClient' }]);
    assert.equal(r.page.calls('Fetch.failRequest', undefined).filter((c) => !c.sessionId).length, 0, 'nothing was answered in the page session');
    assert.deepEqual(r.page.chrome.leftBrowser, []);
    const b = r.result.blockedRaw[0];
    assert.deepEqual(b.context, { kind: 'iframe', url: 'https://other.example.com/frame' });
    assert.match(b.url, /\?token=<dropped, 2 chars>&x=1$/);
    assert.match(r.err, /\[BLOCKED\] POST https:\/\/other\.example\.com\/save \(in an iframe\) — recorded and failed/);
    assert.deepEqual(r.result.blockWrites.attached, [{ kind: 'iframe', url: 'https://other.example.com/frame' }]);
    assert.deepEqual(r.result.blockWrites.uncovered, [], 'it is covered, so it is not listed');
    assert.equal(r.result.blockWrites.interceptedWrites, 1);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err.split('\n').find((l) => l.startsWith('[ARMED]')), /attached now: 1 frame\(s\)\)/);
});

test('a frame created AFTER arming: Fetch is enabled in it BEFORE it is let run, so even its very first request is stopped', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            const child = page.attachChild({ sessionId: 'S2', url: FRAME });
            await child.ready(); // the tool handles the attachment; the child does not run before it has
            child.pageSends('first', 'POST', 'https://other.example.com/save', { extra: WRITE }); // throws unless it was resumed
            await settle(page);
        },
    ]);
    const order = r.page.sent.filter((s) => s.sessionId === 'S2').map((s) => s.method);
    assert.ok(order.indexOf('Fetch.enable') >= 0 && order.indexOf('Fetch.enable') < order.indexOf('Runtime.runIfWaitingForDebugger'), order.join(','));
    assert.ok(order.indexOf('Network.enable') < order.indexOf('Runtime.runIfWaitingForDebugger'));
    assert.deepEqual(r.page.chrome.leftBrowser, []);
    assert.equal(r.result.blockWrites.interceptedWrites, 1);
});

test('a frame that attaches while the arming is in flight ends up armed too', async () => {
    let child;
    const r = await runCapture(ARGV, [
        async (page) => {
            page.hooks.afterProcessed = (method, params, sid) => { if (method === 'Fetch.enable' && !sid && params.patterns.length && !child) child = page.attachChild({ sessionId: 'S3', url: FRAME }); };
        },
        async (page) => { await child.ready(); child.pageSends('late', 'POST', 'https://other.example.com/save', { extra: WRITE }); await settle(page); },
    ]);
    assert.deepEqual(r.page.chrome.leftBrowser, []);
    assert.equal(r.page.calls('Fetch.enable', 'S3')[0].params.patterns.length, 6);
    assert.equal(r.result.blockWrites.interceptedWrites, 1);
});

test('the end of the window covers every session: all are narrowed before any Fetch.disable, a write paused in a frame is answered first, nothing is released', async () => {
    let child;
    let over = false;
    const r = await runCapture(ARGV, [
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: FRAME }); await child.ready(); page.hooks.afterProcessed = (m, p, sid) => { if (over && sid === 'S1' && m === 'Fetch.enable') setTimeout(() => child.pageSends('after', 'POST', 'https://other.example.com/x', { extra: WRITE }), 1); }; },
        async (page) => { over = true; child.pageSends('last', 'POST', 'https://other.example.com/save', { extra: WRITE }); page.pageSends('lastp', 'POST', URL_('/a/save'), { extra: WRITE }); },
    ]);
    const m = r.page.sent.map((s, i) => [i, s.method, s.sessionId ?? '']);
    const idx = (method, sid, nth = 0) => m.filter((x) => x[1] === method && x[2] === sid).map((x) => x[0])[nth];
    const narrowings = [idx('Fetch.enable', '', 1), r.page.sent.map((s, i) => [i, s]).filter(([, s]) => s.method === 'Fetch.enable' && s.sessionId === 'S1').at(-1)[0]];
    const firstDisable = Math.min(...m.filter((x) => x[1] === 'Fetch.disable').map((x) => x[0]));
    assert.ok(narrowings.every((i) => i < firstDisable), 'every session was narrowed before the first Fetch.disable');
    assert.deepEqual(r.page.calls('Fetch.enable', 'S1').at(-1).params.patterns, []);
    assert.equal(r.page.calls('Network.disable', 'S1').length, 1, 'the network capture of the frame is switched off too');
    assert.ok(idx('Network.disable', 'S1') > narrowings[1] && idx('Network.disable', 'S1') < firstDisable, 'after the frame was narrowed, before any interception ended');
    assert.ok(idx('Fetch.failRequest', 'S1') < firstDisable, 'the frame\'s paused write was answered before any interception ended');
    assert.deepEqual(r.page.chrome.released, []);
    assert.deepEqual(r.page.chrome.answeredAfterDisable, []);
    assert.deepEqual(r.result.blockWrites.notFailed, []);
    assert.equal(r.result.blockWrites.interceptedWrites, 2);
    assert.equal(r.page.sent.at(-1).method, 'Target.setAutoAttach');
    assert.deepEqual(r.page.chrome.gone, ['S1'], 'auto-attach off detached the frame after everything was answered');
});

test('a write of a frame that the network layer saw but nothing paused is an escape (children feed the reconciliation), and exit is 1', async () => {
    let child;
    const r = await runCapture(ARGV, [
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: FRAME }); await child.ready(); },
        async (page) => { child.pageSends('e1', 'POST', 'https://other.example.com/save', { extra: WRITE, noPause: true }); await settle(page); },
    ]);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path), ['/save']);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.via), [['iframe']], 'the source is named');
    assert.equal(r.code, 1);
});

test('the same request id in two sessions is two requests', async () => {
    let child;
    const r = await runCapture(ARGV, [
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: FRAME }); await child.ready(); },
        async (page) => {
            page.pageSends('same', 'POST', URL_('/a/one'), { extra: WRITE });
            child.pageSends('same', 'POST', 'https://other.example.com/two', { extra: WRITE });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockedRaw.map((b) => new URL(b.url).pathname).sort(), ['/a/one', '/two']);
    assert.equal(r.result.blockWrites.escaped.length, 0);
    assert.equal(r.result.requests, 2, 'and both are in the requests the run recorded');
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.sessionId ?? 'page').sort(), ['S1', 'page']);
});

test('a dedicated worker is kept for its WebSocket events only; a shared worker and a page are not ours: resumed and detached; none has Fetch enabled or is listed as attached', async () => {
    const r = await runCapture(ARGV, [
        async (page) => {
            page.attachChild({ sessionId: 'W1', kind: 'worker', url: 'https://other.example.com/w.js' });
            page.attachChild({ sessionId: 'W2', kind: 'shared_worker', url: URL_('/shared.js') });
            page.attachChild({ sessionId: 'W3', kind: 'page', url: 'https://elsewhere.example.com/popup' });
            await settle(page);
        },
        async () => {},
    ]);
    for (const sid of ['W1', 'W2', 'W3']) {
        assert.equal(r.page.calls('Fetch.enable', sid).length, 0, sid);
        assert.equal(r.page.calls('Runtime.runIfWaitingForDebugger', sid).length, 1, sid);
    }
    // its requests are paused in the session of the frame that made it (measured); its WebSocket messages exist only in its own session (C-07)
    assert.equal(r.page.calls('Network.enable', 'W1').length, 1);
    assert.deepEqual(r.page.calls('Target.setAutoAttach', 'W1').map((c) => c.params), [AUTO], 'workers it starts are attached too');
    assert.equal(r.page.calls('Network.disable', 'W1').length, 1, 'and its network capture is switched off at the end');
    assert.deepEqual(r.page.sent.filter((s) => s.method === 'Target.detachFromTarget').map((s) => s.params.sessionId).sort(), ['W2', 'W3']);
    assert.deepEqual(r.result.blockWrites.attached, []);
    assert.equal(r.code, 0, r.err);
});

test('C-07: WebSocket messages of a dedicated worker are counted (its Network events exist only in its own session), named by connection, and do not decide the exit code', async () => {
    let worker;
    const r = await runCapture(ARGV, [
        async (page) => { worker = page.attachChild({ sessionId: 'W1', kind: 'worker', url: 'https://other.example.com/w.js' }); await worker.ready(); },
        async (page) => {
            page.emitEvent('Network.webSocketCreated', { requestId: 'ws9', url: 'wss://push.example.com/w?token=abc' }, 'W1');
            page.emitEvent('Network.webSocketFrameSent', { requestId: 'ws9', response: { opcode: 1, payloadData: '{"op":"save"}' } }, 'W1');
            page.emitEvent('Network.webSocketFrameSent', { requestId: 'ws9', response: { opcode: 1, payloadData: 'x' } }, 'W1');
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockWrites.websocketFrames, [{ url: 'wss://push.example.com/w', frames: 2, bytes: 14 }]);
    assert.equal(r.result.blockWrites.complete, false);
    assert.match(r.err, /\[WEBSOCKET\] 2 message\(s\) were sent after arming over 1 WebSocket connection\(s\)/);
    assert.doesNotMatch(r.err, /token=abc/);
    assert.equal(r.code, 0, `a WebSocket message is reported, it does not turn the run into a failure (${r.err})`);
});

test('a request the network layer reports in a dedicated worker\'s session is not an escape: it is paused in the session of the frame that made the worker', async () => {
    let worker;
    const r = await runCapture(ARGV, [
        async (page) => { worker = page.attachChild({ sessionId: 'W1', kind: 'worker', url: 'https://other.example.com/w.js' }); await worker.ready(); },
        async (page) => { page.pageSends('wk1', 'POST', URL_('/a/save'), { session: 'W1', pauseIn: null, extra: WRITE }); await settle(page); },
    ]);
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => [c.sessionId ?? 'page', c.params.requestId]), [['page', 'fetch-wk1']]);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.deepEqual(r.page.chrome.leftBrowser, []);
    assert.equal(r.code, 0, r.err);
});

test('Fetch cannot be enabled in a frame: it is still let run, is not "attached", and is listed as not covered with the reason', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { page.attachChild({ sessionId: 'S1', url: FRAME, enableFails: true }); await settle(page); },
        async () => {},
    ], { targetInfos: [{ targetId: TAB, type: 'page', url: URL_('/a') }, { targetId: 'T-S1', type: 'iframe', url: FRAME, parentFrameId: TAB }], tab: { targetId: TAB, href: URL_('/a') } });
    assert.equal(r.page.calls('Runtime.runIfWaitingForDebugger', 'S1').length, 1);
    assert.deepEqual(r.result.blockWrites.attached, []);
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => `${u.kind}|${u.url}`), ['out-of-process iframe|https://other.example.com/frame']);
});

test('Target.setAutoAttach fails on the tab: said in uncovered, [ARMED] does not claim frames of other sites or service workers', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { autoAttachError: 'not supported here' });
    assert.deepEqual(r.result.blockWrites.autoAttach, { on: false, error: 'Target.setAutoAttach: not supported here' });
    assert.match(r.result.blockWrites.uncovered[0].reason, /could not be attached \(Target\.setAutoAttach: Target\.setAutoAttach: not supported here\)/);
    const armed = r.err.split('\n').find((l) => l.startsWith('[ARMED]'));
    assert.doesNotMatch(armed, /attached automatically/);
    assert.match(armed, /NOT stopped:.*frames of other sites, shared workers, windows this tab opened, other tabs, WebSocket messages/);
    assert.match(r.err, /\[UNCOVERED\] 1 item\(s\).*frames of other sites and service workers/);
    assert.equal(r.page.calls('Target.setAutoAttach').length, 1, 'nothing to turn off');
});

test('a service worker attached while running is intercepted but never claimed (what it sends itself is not reliably stopped); a page request it took over is not an escape when the worker\'s own request was intercepted', async () => {
    let sw;
    const r = await runCapture(ARGV, [
        async (page) => { sw = page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false }); await settle(page); },
        async (page) => {
            // the page's request goes to the worker (not paused in the page's session); the worker makes its own, which is paused in its session
            page.pageSends('p1', 'POST', URL_('/a/save?x=1'), { type: 'Fetch', noPause: true, extra: WRITE });
            sw.pageSends('w1', 'POST', URL_('/a/save?x=1'), { extra: WRITE });
            await settle(page);
        },
    ], { controller: URL_('/sw.js'), tab: { targetId: TAB, href: URL_('/a') } });
    assert.equal(r.page.calls('Runtime.runIfWaitingForDebugger', 'SW1').length, 0, 'it was not waiting');
    assert.equal(r.page.calls('Target.setAutoAttach', 'SW1').length, 0, 'a worker gets no nested auto-attach');
    assert.deepEqual(r.result.blockedRaw.map((b) => b.context.kind), ['service_worker']);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.deepEqual(r.result.blockWrites.servedByServiceWorker.map((g) => [g.path, g.count]), [['/a/save', 1]]);
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.kind), ['service worker of the site'], 'named although it is attached: what it sends itself is not reliably stopped');
    assert.match(r.result.blockWrites.uncovered[0].reason, /not reliably stopped/);
    assert.deepEqual(r.result.blockWrites.attached, [{ kind: 'service_worker', url: 'https://fxg.jinritemai.com/sw.js', ownRequests: 'not reliably stopped' }]);
    assert.equal(r.result.blockWrites.complete, false);
    assert.match(r.err, /\[BLOCKED\] POST .*\/a\/save \(in a service worker\)/);
    assert.match(r.err, /\[NOT_COMPLETE\].*service worker of the site/);
    assert.equal(r.code, 0, r.err);
});

test('a service worker that was not running (so not attached): the page\'s write escapes and the worker\'s own request is not paused — one write, listed once, and the run says why', async () => {
    let sw;
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            // the worker starts now, while attached: measured — interception in a worker that starts under the debugger does not take
            sw = page.attachChild({ sessionId: 'SW2', kind: 'service_worker', url: URL_('/sw.js'), waiting: true });
            await sw.ready();
            page.pageSends('p1', 'POST', URL_('/a/save'), { type: 'Fetch', noPause: true, extra: WRITE });
            sw.pageSends('w1', 'POST', URL_('/a/save'), { noPause: true, extra: WRITE });
            await settle(page);
        },
    ], { controller: URL_('/sw.js'), tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.page.calls('Fetch.enable', 'SW2'), [], 'no Fetch in a worker that started under the debugger: it does not take (measured), so it is not claimed');
    assert.equal(r.page.calls('Network.enable', 'SW2').length, 1, 'but its requests are watched');
    assert.equal(r.page.calls('Runtime.runIfWaitingForDebugger', 'SW2').length, 1, 'and it is let run');
    assert.deepEqual(r.result.blockWrites.attached, []);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => [g.path, g.count]), [['/a/save', 1]], 'one write, not two legs');
    assert.match(r.result.blockWrites.uncovered.map((u) => u.reason).join(''), /Chrome ignores the interception for a worker that a page navigation started \(measured\)/);
    assert.equal(r.code, 1);
});

test('a service worker that starts for its installation answers no command until it runs: the run lets it run together with its Network.enable, not after the answer — it used to wait for ever, and the worker (and the register() of the page) stayed stuck until the run ended, when its first requests went out unseen', async () => {
    let sw;
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            sw = page.attachChild({ sessionId: 'SW3', kind: 'service_worker', url: URL_('/sw.js'), waiting: true, holdsCommands: true });
            await page.wait(60); // (a run that waits for the answer of Network.enable before it lets the worker run is still waiting now)
            assert.equal(sw.state.resumed, true, 'the worker was let run at once');
            sw.pageSends('w1', 'POST', URL_('/a/save'), { noPause: true, extra: WRITE }); // its install / activate handlers post: seen, so listed
            await settle(page);
        },
    ], { tab: { targetId: TAB, href: URL_('/a') } });
    assert.equal(r.page.calls('Network.enable', 'SW3').length, 1, 'its requests are watched, from its first');
    assert.equal(r.page.calls('Runtime.runIfWaitingForDebugger', 'SW3').length, 1, 'and it is let run exactly once');
    assert.deepEqual(r.page.calls('Fetch.enable', 'SW3'), [], 'no Fetch in it: a worker that starts under the debugger does not take it');
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => [g.path, g.via]), [['/a/save', ['service_worker']]], 'what it sent is an escape, in the window — not a write that goes out unseen when the run is over');
    assert.equal(r.code, 1);
});

test('a frame that goes away while a write of it is paused and unanswered: the write may have been released, and it is said', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { const child = page.attachChild({ sessionId: 'S1', url: FRAME }); await child.ready(); },
        async (page) => {
            page.pageSends('nav', 'POST', 'https://other.example.com/save', { extra: WRITE, session: 'S1' });
            page.detachChild('S1'); // the frame navigated: the browser released what it had paused, before the tool's answer got there
            await settle(page);
        },
    ]);
    assert.deepEqual(r.page.chrome.leftBrowser, ['S1/fetch-nav']);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.via), [['iframe']], 'a released request keeps the kind of session it was paused in');
    assert.equal(r.result.blockedRaw[0].answered, false);
    assert.match(r.result.blockedRaw[0].answerError, /Session with given id not found/);
    assert.deepEqual(r.result.blockWrites.notFailed.map((n) => n.path), ['/save']);
    assert.match(r.err, /\[RELEASED\] POST https:\/\/other\.example\.com\/save \(in an iframe\)/);
    assert.equal(r.code, 1);
});

test('WebSocket: an open connection is named at arming; the messages sent after arming are counted, control frames and earlier messages are not; reported, exit 0 (a heartbeat must not make 1 the normal result)', async () => {
    const r = await runCapture(ARGV, [
        async (page) => {
            page.emitEvent('Network.webSocketCreated', { requestId: 'ws1', url: 'wss://push.example.com/socket?token=abc' });
            page.emitEvent('Network.webSocketCreated', { requestId: 'ws2', url: 'wss://push.example.com/closed' });
            page.emitEvent('Network.webSocketClosed', { requestId: 'ws2' });
            page.emitEvent('Network.webSocketFrameSent', { requestId: 'ws1', response: { opcode: 1, payloadData: 'before-arming' } });
            await settle(page);
        },
        async (page) => {
            page.emitEvent('Network.webSocketFrameSent', { requestId: 'ws1', response: { opcode: 1, payloadData: '{"op":"save"}' } });
            page.emitEvent('Network.webSocketFrameSent', { requestId: 'ws1', response: { opcode: 2, payloadData: 'AAEC' } });
            page.emitEvent('Network.webSocketFrameSent', { requestId: 'ws1', response: { opcode: 9, payloadData: '' } }); // a ping
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => `${u.kind}|${u.url}`), ['open WebSocket|wss://push.example.com/socket']);
    assert.deepEqual(r.result.blockWrites.websocketFrames, [{ url: 'wss://push.example.com/socket', frames: 2, bytes: 16 }], 'bytes are the bytes of the messages: 13 of text, and the 3 that a binary frame\'s base64 stands for');
    assert.match(r.err, /\[WEBSOCKET\] 2 message\(s\) were sent after arming over 1 WebSocket connection\(s\); they cannot be stopped and do not change the exit code/);
    assert.doesNotMatch(r.err, /\[ESCAPED\]/, 'a message is not a request that escaped');
    assert.doesNotMatch(r.err, /token=abc/);
    assert.equal(r.result.blockWrites.complete, false);
    assert.deepEqual(r.result.blockWrites.notCovered, ['open WebSocket', 'WebSocket messages sent after arming (2 over 1 connection(s))']);
    assert.match(r.err, /\[NOT_COMPLETE\] the interception did NOT cover: open WebSocket; WebSocket messages sent after arming \(2 over 1 connection\(s\)\)/);
    assert.equal(r.code, 0, r.err);
});

test('--url: the tab the tool opens gets the same attachment (asked for before the page is navigated)', async () => {
    const r = await runCapture(['--block-writes', '--url', '/a/b', '--seconds', '4', '--arm-after', '1'], [async () => {}, async () => {}]);
    const m = r.page.sent.map((s) => s.method);
    assert.ok(m.indexOf('Target.setAutoAttach') >= 0 && m.indexOf('Target.setAutoAttach') < m.indexOf('Fetch.enable'));
    assert.match(r.err, /\[ARMED\] after 1s/);
});

test('with --with-values a frame\'s request bodies are fetched from the frame\'s own session', async () => {
    let child;
    const r = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1', '--with-values'], [
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: FRAME }); await child.ready(); },
        async (page) => { child.pageSends('big', 'POST', 'https://other.example.com/save', { extra: { hasPostData: true } }); await settle(page); },
    ]);
    assert.deepEqual(r.page.calls('Network.getRequestPostData', 'S1').map((c) => c.params), [{ requestId: 'big' }]);
    assert.equal(r.page.calls('Network.getRequestPostData', undefined).filter((c) => !c.sessionId).length, 0);
});

test('a frame that went away is not written to again: nothing is sent to a detached session', async () => {
    let at = 0;
    const r = await runCapture(ARGV, [
        async (page) => { const child = page.attachChild({ sessionId: 'S1', url: FRAME }); await child.ready(); },
        async (page) => { page.detachChild('S1'); await page.wait(30); at = page.sent.length; },
    ]);
    assert.deepEqual(r.page.sent.slice(at).filter((s) => s.sessionId === 'S1'), []);
    assert.deepEqual(r.result.blockWrites.attached.map((a) => a.kind), ['iframe'], 'the result still says it was attached');
});

test('a service worker took a page write over: it matches the worker\'s intercepted request by method and address — a PUT, and not a POST to the same address', async () => {
    let sw;
    const r = await runCapture(ARGV, [
        async (page) => { sw = page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false }); await settle(page); },
        async (page) => {
            page.pageSends('put1', 'PUT', URL_('/a/item'), { type: 'Fetch', noPause: true, extra: WRITE });
            sw.pageSends('put2', 'PUT', URL_('/a/item'), { extra: WRITE });
            page.pageSends('post1', 'POST', URL_('/a/item'), { type: 'Fetch', noPause: true, extra: WRITE }); // the worker intercepted a PUT, not this POST
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockWrites.servedByServiceWorker.map((g) => `${g.method} ${g.path}`), ['PUT /a/item']);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => `${g.method} ${g.path}`), ['POST /a/item']);
});

test('a service worker took a page write over: the POST that came FIRST is not the one the worker\'s PUT explains (the match is by method and address, whatever the order)', async () => {
    let sw;
    const r = await runCapture(ARGV, [
        async (page) => { sw = page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false }); await settle(page); },
        async (page) => {
            page.pageSends('post1', 'POST', URL_('/a/item'), { type: 'Fetch', noPause: true, extra: WRITE }); // first, and NOT what the worker intercepted
            page.pageSends('put1', 'PUT', URL_('/a/item'), { type: 'Fetch', noPause: true, extra: WRITE });
            sw.pageSends('put2', 'PUT', URL_('/a/item'), { extra: WRITE });
            await settle(page);
        },
    ]);
    assert.deepEqual(r.result.blockWrites.servedByServiceWorker.map((g) => `${g.method} ${g.path}`), ['PUT /a/item']);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => `${g.method} ${g.path}`), ['POST /a/item']);
    assert.equal(r.code, 1);
});

test('a stand-in page says its own origin: the shared workers "of the site" are the ones of that origin', async () => {
    const infos = [{ targetId: TAB, type: 'page', url: 'http://127.0.0.1:5555/page.html' }, { targetId: 'W1', type: 'shared_worker', url: 'http://127.0.0.1:5555/shared.js' }, { targetId: 'W2', type: 'shared_worker', url: URL_('/shared.js') }];
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { targetInfos: infos, tab: { targetId: TAB, href: 'http://127.0.0.1:5555/page.html', origin: 'http://127.0.0.1:5555' } });
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.url), ['http://127.0.0.1:5555/shared.js']);
});

// ---- round 3: service workers are bypassed while armed (C-01), the takeover accounting counts requests (C-02), a frame that goes away is named (C-05)

test('C-01: while armed the page bypasses service workers — Network.setBypassServiceWorker after the armed Fetch.enable, off again after the narrowing; the result and the [ARMED] line say so; plain --block never does it', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}]);
    const bypass = r.page.calls('Network.setBypassServiceWorker');
    assert.deepEqual(bypass.map((c) => c.params.bypass), [true, false]);
    const m = r.page.sent.map((s) => s.method);
    const armedEnable = m.findIndex((x, i) => x === 'Fetch.enable' && r.page.sent[i].params.patterns.length > 0);
    const narrowing = m.findIndex((x, i) => x === 'Fetch.enable' && r.page.sent[i].params.patterns.length === 0);
    const bypassOn = m.findIndex((x, i) => x === 'Network.setBypassServiceWorker' && r.page.sent[i].params.bypass === true);
    const bypassOff = m.findIndex((x, i) => x === 'Network.setBypassServiceWorker' && r.page.sent[i].params.bypass === false);
    assert.ok(armedEnable < bypassOn && bypassOn < narrowing && narrowing < bypassOff, m.join(','));
    assert.equal(r.result.blockWrites.bypassServiceWorker, true);
    assert.match(r.err.split('\n').find((l) => l.startsWith('[ARMED]')), /; while armed its requests bypass service workers;/);
    for (const argv of [['--block', 'modifySku', '--seconds', '3'], ['--seconds', '2']]) {
        const plain = await runCapture(argv, [async () => {}]);
        assert.equal(plain.page.calls('Network.setBypassServiceWorker').length, 0, argv.join(' '));
    }
});

test('C-01: a page write that a service worker controls is paused and failed in the page (bypass on): nothing reaches the worker, nothing escapes', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.pageSends('sw1', 'POST', URL_('/a/save'), { type: 'Fetch', viaServiceWorker: true, extra: WRITE });
        await settle(page);
    }], { controller: URL_('/sw.js'), tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.params.requestId), ['fetch-sw1']);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.equal(r.result.blockedRaw.length, 1);
    assert.deepEqual(r.page.chrome.leftBrowser, []);
    // the worker is still named: what it sends itself is not reliably stopped
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.kind), ['service worker controlling this page']);
    assert.equal(r.code, 0, r.err);
});

test('C-01: when the bypass could not be switched on the run says so — [ARMED] does not claim it, it is in uncovered, and a write the worker took is reported as escaped', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.pageSends('sw1', 'POST', URL_('/a/save'), { type: 'Fetch', viaServiceWorker: true, extra: WRITE });
        await settle(page);
    }], { bypassError: 'not supported here', controller: URL_('/sw.js'), tab: { targetId: TAB, href: URL_('/a') } });
    assert.equal(r.result.blockWrites.bypassServiceWorker, false);
    assert.match(r.err.split('\n').find((l) => l.startsWith('[ARMED]')), /its requests could NOT be made to bypass service workers, so a service worker may answer them unseen \(see \[UNCOVERED\]\)/);
    assert.doesNotMatch(r.err.split('\n').find((l) => l.startsWith('[ARMED]')), /while armed its requests bypass service workers/);
    assert.ok(r.result.blockWrites.uncovered.some((u) => u.kind === 'service workers are not bypassed' && /Network\.setBypassServiceWorker failed \(Network\.setBypassServiceWorker: not supported here\)/.test(u.reason)));
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path), ['/a/save'], 'the network layer saw a write that nothing paused');
    assert.equal(r.code, 1);
});

// (a dedicated worker too, since the QP-E01 investigation: the page's bypass does not reach a worker's own requests — measured, Chrome 154: on a page a service worker controls, a worker's
// POST went to the service worker, and the first one it forwarded after arming reached the server in 6 runs of 6 with a service worker a navigation started; tools/capture-e2e.mjs url-mode-service-worker-worker. The rows
// service-worker-worker and -nav-worker were stopped in the SERVICE WORKER's session, not in the page's: their worker's first request was a GET.)
test('C-01: the bypass is asked of the page, of frames of other sites and of dedicated workers, never of a service worker', async () => {
    let frame;
    const r = await runCapture(ARGV, [async (page) => {
        frame = page.attachChild({ sessionId: 'S1', url: FRAME, waiting: false });
        page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false });
        page.attachChild({ sessionId: 'W1', kind: 'worker', url: 'https://other.example.com/w.js', waiting: false });
        await frame.ready(); await settle(page);
    }, async () => {}], { tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.page.calls('Network.setBypassServiceWorker', 'S1').map((c) => c.params.bypass), [true, false]);
    assert.deepEqual(r.page.calls('Network.setBypassServiceWorker', 'W1').map((c) => c.params.bypass), [true, false]);
    assert.equal(r.page.calls('Network.setBypassServiceWorker', 'SW1').length, 0, 'SW1');
    assert.equal(r.page.calls('Network.setBypassServiceWorker', undefined).filter((c) => !c.sessionId).length, 2);
});

test('C-02: the takeover accounting counts requests — two identical page writes and one intercepted worker request explain ONE of them; the other is an escape', async () => {
    let sw;
    const r = await runCapture(ARGV, [
        async (page) => { sw = page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false }); await settle(page); },
        async (page) => {
            page.pageSends('p1', 'POST', URL_('/a/save?x=1'), { type: 'Fetch', noPause: true, extra: WRITE });
            page.pageSends('p2', 'POST', URL_('/a/save?x=1'), { type: 'Fetch', noPause: true, extra: WRITE });
            sw.pageSends('w1', 'POST', URL_('/a/save?x=1'), { extra: WRITE });
            await settle(page);
        },
    ], { controller: URL_('/sw.js'), tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.result.blockWrites.servedByServiceWorker.map((g) => [g.path, g.count]), [['/a/save', 1]]);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => [g.path, g.count]), [['/a/save', 1]]);
    assert.equal(r.code, 1);
    // two intercepted worker requests explain both
    const both = await runCapture(ARGV, [
        async (page) => { sw = page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false }); await settle(page); },
        async (page) => {
            page.pageSends('p1', 'POST', URL_('/a/save?x=1'), { type: 'Fetch', noPause: true, extra: WRITE });
            page.pageSends('p2', 'POST', URL_('/a/save?x=1'), { type: 'Fetch', noPause: true, extra: WRITE });
            sw.pageSends('w1', 'POST', URL_('/a/save?x=1'), { extra: WRITE });
            sw.pageSends('w2', 'POST', URL_('/a/save?x=1'), { extra: WRITE });
            await settle(page);
        },
    ], { controller: URL_('/sw.js'), tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(both.result.blockWrites.servedByServiceWorker.map((g) => g.count), [2]);
    assert.deepEqual(both.result.blockWrites.escaped, []);
    assert.equal(both.code, 0, both.err);
});

test('C-02: a write the service worker\'s own session saw and a write the page made are one write only when the worker leg was not intercepted; a worker-only write is not explained away by a page write', async () => {
    let sw;
    const r = await runCapture(ARGV, [
        async (page) => { sw = page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false }); await settle(page); },
        async (page) => { sw.pageSends('own1', 'POST', URL_('/a/own'), { extra: WRITE, noPause: true }); await settle(page); },
    ], { controller: URL_('/sw.js'), tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path), ['/a/own'], 'a worker request nothing paused is an escape of its own');
    assert.equal(r.code, 1);
});

test('C-05: a frame of another site that the page removes while armed is named — what it sent in its last moments (pagehide, unload beacons) may have been released and may not be in this result', async () => {
    let child;
    const r = await runCapture(ARGV, [
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: FRAME, waiting: false }); await child.ready(); },
        async (page) => { page.detachChild('S1'); await page.wait(30); },
    ], { tab: { targetId: TAB, href: URL_('/a') } });
    const gone = r.result.blockWrites.uncovered.filter((u) => u.kind === 'frame closed while armed');
    assert.equal(gone.length, 1);
    assert.match(gone[0].reason, /1 frame\(s\) of other sites went away during the window \(https:\/\/other\.example\.com\/frame\): a request one sent in its last moments \(pagehide, unload\) is released by Chrome and may not be in this result/);
    assert.equal(r.result.blockWrites.complete, false);
    assert.deepEqual(r.result.blockWrites.notCovered, ['frame closed while armed']);
    assert.match(r.err, /\[NOT_COMPLETE\].*frame closed while armed/);
    assert.equal(r.code, 0);
    // a frame that went away BEFORE arming is not armed, so nothing was at stake
    const early = await runCapture(ARGV, [
        async (page) => { const c = page.attachChild({ sessionId: 'S2', url: FRAME, waiting: false }); await c.ready(); page.detachChild('S2'); await page.wait(30); },
        async () => {},
    ], { tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(early.result.blockWrites.uncovered, []);
    // a frame that is still there at the end is not "gone"
    const stays = await runCapture(ARGV, [async (page) => { const c = page.attachChild({ sessionId: 'S3', url: FRAME, waiting: false }); await c.ready(); }, async () => {}], { tab: { targetId: TAB, href: URL_('/a') } });
    assert.equal(stays.result.blockWrites.uncovered.filter((u) => u.kind === 'frame closed while armed').length, 0);
});

test('C-05: the interception is ended in EVERY session by the tool itself: a frame\'s child that Target.setAutoAttach {false} of the page does not detach is disabled and narrowed too', async () => {
    let child;
    let nested;
    const r = await runCapture(ARGV, [
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: FRAME, waiting: false }); await child.ready(); },
        async (page) => {
            // a frame inside the frame of another site: attached through the frame's own auto-attach (a grandchild), which the page-level "off" does not reach
            nested = page.attachChild({ sessionId: 'N1', url: 'https://third.example.com/n', waiting: true, nestedIn: 'S1' });
            await nested.ready();
            nested.pageSends('deep', 'POST', 'https://third.example.com/save', { extra: WRITE });
            await settle(page);
        },
    ], { tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.page.calls('Fetch.failRequest', 'N1').map((c) => c.params.requestId), ['fetch-deep']);
    assert.equal(r.page.calls('Fetch.disable', 'N1').length, 1, 'the grandchild\'s own Fetch is disabled by the tool');
    assert.equal(r.page.calls('Network.disable', 'N1').length, 1);
    assert.deepEqual(r.page.calls('Fetch.enable', 'N1').at(-1).params.patterns, [], 'and narrowed first');
    assert.deepEqual(r.page.chrome.released, []);
    assert.equal(r.result.blockWrites.interceptedWrites, 1);
});

test('C-05: a frame that was attached while it waited for the debugger has no address yet — the note says so instead of printing an empty list', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => { const c = page.attachChild({ sessionId: 'S1', url: FRAME, waiting: true }); await c.ready(); await settle(page); page.detachChild('S1'); await page.wait(30); },
    ], { tab: { targetId: TAB, href: URL_('/a') } });
    const gone = r.result.blockWrites.uncovered.find((u) => u.kind === 'frame closed while armed');
    assert.match(gone.reason, /went away during the window \(address not known\)/);
});

test('C-01: a frame whose service worker bypass could not be switched on is intercepted but not covered — named as an out-of-process iframe (the worker may answer its requests unseen)', async () => {
    let child;
    const infos = [{ targetId: TAB, type: 'page', url: URL_('/a') }, { targetId: 'T-S1', type: 'iframe', url: FRAME, parentFrameId: TAB }];
    const r = await runCapture(ARGV, [
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: FRAME, waiting: false }); await child.ready(); },
        async (page) => { child.pageSends('c1', 'POST', 'https://other.example.com/save', { extra: WRITE }); await settle(page); },
    ], { bypassError: 'not supported here', targetInfos: infos, tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.page.calls('Fetch.failRequest', 'S1').map((c) => c.params.requestId), ['fetch-c1'], 'its own writes are still stopped');
    assert.deepEqual(r.result.blockWrites.attached.map((a) => a.kind), ['iframe']);
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.kind).sort(), ['out-of-process iframe', 'service workers are not bypassed']);
    assert.equal(r.result.blockWrites.complete, false);
});

test('C-02: a write that a frame sent and nothing paused is not explained away by an identical request intercepted in a service worker (only a PAGE request can be taken over)', async () => {
    let sw;
    let frame;
    const r = await runCapture(ARGV, [
        async (page) => {
            sw = page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false });
            frame = page.attachChild({ sessionId: 'S1', url: FRAME, waiting: false });
            await frame.ready(); await settle(page);
        },
        async (page) => {
            sw.pageSends('w1', 'POST', URL_('/a/save?x=1'), { extra: WRITE });
            frame.pageSends('f1', 'POST', URL_('/a/save?x=1'), { noPause: true, extra: WRITE });
            await settle(page);
        },
    ], { controller: URL_('/sw.js'), tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => [g.path, g.via]), [['/a/save', ['iframe']]]);
    assert.deepEqual(r.result.blockWrites.servedByServiceWorker, []);
    assert.equal(r.code, 1);
});

test('C-05: a frame that went away BEFORE arming is not "closed while armed" — also when a --block text had already given it a Fetch session', async () => {
    const r = await runCapture(['--block-writes', '--block', 'modifySku', '--seconds', '4', '--arm-after', '1'], [
        async (page) => { const c = page.attachChild({ sessionId: 'S1', url: FRAME, waiting: false }); await c.ready(); await page.wait(30); assert.equal(page.calls('Fetch.enable', 'S1').length, 1, 'the --block text gave it a Fetch session'); page.detachChild('S1'); await page.wait(30); },
        async () => {},
    ], { tab: { targetId: TAB, href: URL_('/a') } });
    assert.equal(r.result.blockWrites.uncovered.filter((u) => u.kind === 'frame closed while armed').length, 0);
});
