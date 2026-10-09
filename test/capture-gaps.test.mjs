import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchPatterns } from '../src/commands/capture.mjs';
import { launchChrome, removeDir } from '../tools/capture-e2e.mjs';
import { TAB, URL_, fakePage, miniChrome, runCapture, steady } from './capture-helpers.mjs';

// The gaps the third review's tests lens found (T-01 .. T-04): each test here fails on a mutant of the tool that the earlier tests let live. They are named
// after the reviewer's cases (G1 .. G17, F1) so the mutation table can point at them.
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];
const WRITE = { postData: '{"sku":1}' };
const LATE = { requestId: 'fetch-late', networkId: 'late', resourceType: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {}, ...WRITE } };

test('G1: the arming Fetch.enable of the tab fails: the run fails, [ARMED] is not printed, nothing claims an interception', async () => {
    const page = fakePage({ reject: { 'Fetch.enable': 'Fetch.enable: not allowed here' } });
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { page });
    assert.notEqual(r.code, 0, r.err);
    assert.doesNotMatch(r.err, /\[ARMED\]/);
    assert.doesNotMatch(r.err, /request\(s\) intercepted/);
});

test('G2: with no drainMs given (production), an answer that takes 150 ms is still awaited and confirmed', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { page.chrome.slow.set('fetch-w2', 150); },
        async (page) => { page.pageSends('w2', 'POST', URL_('/stock/update'), { extra: WRITE }); await page.wait(30); },
    ]);
    assert.equal(r.result.blockedRaw[0].answered, true);
    assert.deepEqual(r.result.blockWrites.notFailed, []);
    assert.equal(r.code, 0, r.err);
});

test('G3: only a navigation is answered 204; a beacon (Ping), an Other and a Fetch-typed write are failed', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.pageSends('b1', 'POST', URL_('/track/beacon'), { type: 'Ping', extra: WRITE });
        page.pageSends('o1', 'POST', URL_('/csp/report'), { type: 'Other', extra: WRITE });
        page.pageSends('f1', 'PUT', URL_('/a/put'), { type: 'Fetch', extra: WRITE });
        await page.wait(30);
    }]);
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.params.requestId).sort(), ['fetch-b1', 'fetch-f1', 'fetch-o1']);
    assert.equal(r.page.calls('Fetch.fulfillRequest').length, 0);
});

test('G4: a frame that attaches during the closing of the window is resumed and detached; it is not claimed', async () => {
    let done = false;
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.hooks.afterProcessed = (method, params, sid) => {
            if (!done && method === 'Fetch.enable' && !sid && params.patterns.length === 0) { done = true; page.attachChild({ sessionId: 'SLATE', url: 'https://other.example.com/late' }); }
        };
    }]);
    await new Promise((res) => setTimeout(res, 40));
    assert.equal(r.page.calls('Fetch.enable', 'SLATE').length, 0, 'no interception is set up in a child that arrives when the window is over');
    assert.equal(r.page.calls('Runtime.runIfWaitingForDebugger', 'SLATE').length, 1, 'it is let run');
    assert.deepEqual(r.page.sent.filter((s) => s.method === 'Target.detachFromTarget').map((s) => s.params.sessionId), ['SLATE'], 'and let go');
});

test('G5: a frame whose Network.enable fails is not listed as attached (its requests could not be seen)', async () => {
    const page = miniChrome({ targetInfos: [{ targetId: TAB, type: 'page', url: URL_('/a') }, { targetId: 'T-S1', type: 'iframe', url: 'https://other.example.com/frame', parentFrameId: TAB }], tab: { targetId: TAB, href: URL_('/a') } });
    const orig = page.conn.send.bind(page.conn);
    page.conn.send = (method, params, opts) => (method === 'Network.enable' && opts?.sessionId === 'S1' ? Promise.reject(new Error('Network.enable: nope')) : orig(method, params, opts));
    const r = await runCapture(ARGV, [async (p) => { p.attachChild({ sessionId: 'S1', url: 'https://other.example.com/frame' }); await p.wait(40); }, async () => {}], { page });
    assert.deepEqual(r.result.blockWrites.attached, []);
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.kind), ['out-of-process iframe']);
});

test('G6: a WebSocket opened during the window is named at the end, next to the one named at arming', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { page.emitEvent('Network.webSocketCreated', { requestId: 'ws1', url: 'wss://push.example.com/one' }); await page.wait(20); },
        async (page) => { page.emitEvent('Network.webSocketCreated', { requestId: 'ws2', url: 'wss://push.example.com/two' }); await page.wait(20); },
    ]);
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.url).sort(), ['wss://push.example.com/one', 'wss://push.example.com/two']);
});

test('G7: every glob character of a --block text is escaped (a ? or a backslash is matched literally)', () => {
    assert.deepEqual(fetchPatterns({ blocks: ['a?b\\c*d'] }), [{ urlPattern: '*a\\?b\\\\c\\*d*', requestStage: 'Request' }]);
});

test('G8 (T-04): a POST that matches a --block text after arming is a write whose failing was confirmed: interceptedWrites counts it, and so does the closing line', async () => {
    const r = await runCapture(['--block-writes', '--block', 'modifySku', '--seconds', '4', '--arm-after', '1'], [async () => {}, async (page) => {
        page.pageSends('w', 'POST', URL_('/x/modifySku'), { extra: WRITE });
        await page.wait(30);
    }]);
    assert.equal(r.result.blockedRaw.length, 1);
    assert.equal(r.result.blockedRaw[0].answered, true);
    assert.equal(r.result.blockWrites.interceptedWrites, 1, 'the note says: counts the non-GET requests whose failing the browser confirmed');
    assert.match(r.err, /^1 request\(s\) intercepted \(confirmed failed/m);
});

test('G10 (C-02): a page write that escaped is not "served by a service worker" because an iframe had an identical request intercepted', async () => {
    let child;
    const r = await runCapture(ARGV, [
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: 'https://other.example.com/frame' }); await child.ready(); },
        async (page) => {
            child.pageSends('c1', 'POST', URL_('/a/save?x=1'), { extra: WRITE });
            page.pageSends('p1', 'POST', URL_('/a/save?x=1'), { noPause: true, extra: WRITE });
            await page.wait(40);
        },
    ]);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path), ['/a/save']);
    assert.deepEqual(r.result.blockWrites.servedByServiceWorker, []);
    assert.equal(r.code, 1);
});

test('G11: a request that could not be failed is listed in notBlocked as well, and not counted twice in [NOT_BLOCKED]', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { page.chrome.failFor.add('fetch-w1'); },
        async (page) => { page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE }); await page.wait(30); },
    ]);
    assert.deepEqual(r.result.notBlocked.map((g) => g.path), ['/stock/update']);
    assert.match(r.err, /\[RELEASED\] 1 intercepted request/);
    assert.doesNotMatch(r.err, /\[NOT_BLOCKED\]/, 'the released one is not counted twice');
});

test('G12: a Document write in a child session is answered 204 in that session (a form post inside a frame of another site is a navigation of that frame)', async () => {
    let child;
    const r = await runCapture(ARGV, [
        async (page) => { child = page.attachChild({ sessionId: 'S1', url: 'https://other.example.com/frame' }); await child.ready(); },
        async (page) => { child.pageSends('n1', 'POST', 'https://other.example.com/form', { type: 'Document', extra: { postData: 'k=v' } }); await page.wait(40); },
    ]);
    assert.deepEqual(r.page.calls('Fetch.fulfillRequest', 'S1').map((c) => [c.params.requestId, c.params.responseCode]), [['fetch-n1', 204]]);
    assert.equal(r.page.calls('Fetch.failRequest').length, 0);
});

// ---- T-01: the end of the window and the events Chrome reports after the answer to the narrowing

test('F1 (T-01): a write that Chrome paused before it applied the narrowing, reported just after the narrowing answer, is still failed before Fetch.disable — the Network.disable round trip is what waits for it', async () => {
    let injected = false;
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.hooks.afterProcessed = (method, params, sid) => {
            if (injected || method !== 'Fetch.enable' || sid || params.patterns.length !== 0) return;
            injected = true;
            // paused by Chrome before it processed the narrowing; its event follows the answer (the answer was queued before this hook ran)
            page.chrome.paused.set('fetch-late', { method: 'POST' });
            page.emitEvent('Network.requestWillBeSent', { requestId: 'late', type: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {}, ...WRITE } });
            page.emitEvent('Fetch.requestPaused', LATE);
        };
    }]);
    assert.equal(injected, true);
    assert.deepEqual(r.page.chrome.released, [], 'the late paused write was not released by Fetch.disable');
    assert.deepEqual(r.page.chrome.leftBrowser, []);
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.params.requestId), ['fetch-late']);
    assert.deepEqual(r.result.blockWrites.notFailed, []);
    assert.equal(r.code, 0, r.err);
});

test('F1c (T-01): the same for plain --block (no service worker bypass round trip after the narrowing): the Network.disable round trip is what waits for the late paused request, and the wait after it is what waits for its (slow) answer', async () => {
    let injected = false;
    const r = await runCapture(['--block', 'modifySku', '--seconds', '3'], [async (page) => {
        page.hooks.afterProcessed = (method, params, sid) => {
            if (injected || method !== 'Fetch.enable' || sid || params.patterns.length !== 0) return;
            injected = true;
            page.chrome.paused.set('fetch-late', { method: 'POST' });
            page.chrome.slow.set('fetch-late', 120);
            const rq = { method: 'POST', url: URL_('/a/modifySku'), headers: {}, ...WRITE };
            page.emitEvent('Network.requestWillBeSent', { requestId: 'late', type: 'XHR', request: rq });
            page.emitEvent('Fetch.requestPaused', { requestId: 'fetch-late', networkId: 'late', resourceType: 'XHR', request: rq });
        };
    }], { drainMs: 2000 });
    assert.equal(injected, true);
    assert.deepEqual(r.page.chrome.released, [], 'the late paused request that matches the --block text was not released by Fetch.disable');
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.params.requestId), ['fetch-late']);
    assert.equal(r.result.blockedRaw[0].answered, true);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.page.calls('Network.setBypassServiceWorker').length, 0, 'no bypass round trip in plain --block: the barrier here is Network.disable alone');
});

test('F1b (T-01): a late paused request whose answer is slow is also confirmed before anything is disabled (the wait after the barrier)', async () => {
    let injected = false;
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.hooks.afterProcessed = (method, params, sid) => {
            if (injected || method !== 'Fetch.enable' || sid || params.patterns.length !== 0) return;
            injected = true;
            page.chrome.paused.set('fetch-late', { method: 'POST' });
            page.chrome.slow.set('fetch-late', 120);
            page.emitEvent('Network.requestWillBeSent', { requestId: 'late', type: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {}, ...WRITE } });
            page.emitEvent('Fetch.requestPaused', LATE);
        };
    }], { drainMs: 2000 });
    assert.equal(r.result.blockedRaw[0].answered, true, 'the run waited for the answer');
    assert.deepEqual(r.page.chrome.released, []);
    assert.deepEqual(r.result.blockWrites.notFailed, []);
});

test('F2 (T-01): the quiet period — an event that reaches the tool 20 ms after the narrowing answer (later than one round trip) is still handled when the production quiet moment (40 ms) is left; one that reaches it only after Fetch.disable was sent is lost (the residual)', async () => {
    const run = (quietMs, { at = 'narrowing' } = {}) => {
        let injected = false;
        const deliver = (page) => { page.emitEvent('Network.requestWillBeSent', { requestId: 'late', type: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {}, ...WRITE } }); page.emitEvent('Fetch.requestPaused', LATE); };
        return runCapture(ARGV, [async () => {}, async (page) => {
            page.hooks.afterProcessed = (method, params, sid) => {
                if (sid) return;
                if (method === 'Fetch.enable' && params.patterns.length === 0 && !injected) {
                    injected = true;
                    page.chrome.paused.set('fetch-late', { method: 'POST' }); // Chrome paused it before it applied the narrowing; its event is still on the way
                    if (at === 'narrowing') setTimeout(() => deliver(page), 20);
                } else if (method === 'Fetch.disable' && at === 'disable') deliver(page); // (by the time the event arrives the disable has been processed: Chrome released the request)
            };
        }], { quietMs });
    };
    const waited = await run(40);
    assert.deepEqual(waited.page.chrome.released, [], 'the quiet moment covered it');
    assert.deepEqual(waited.page.calls('Fetch.failRequest').map((c) => c.params.requestId), ['fetch-late']);
    assert.deepEqual(waited.result.blockWrites.notFailed, []);
    // The control does not depend on how fast the tool is (a timer of a few milliseconds would: on a loaded machine the tool's own round trips take longer and the event arrives in time):
    // what reaches the tool after it has sent Fetch.disable was released by it, and the run cannot say so — nothing about that request had been reported to it when it finished.
    // This is the residual the quiet moment narrows and does not close.
    const late = await run(40, { at: 'disable' });
    assert.deepEqual(late.page.chrome.released, ['fetch-late'], 'the model shows what Chrome does: the request is released by Fetch.disable');
});

test('F3 (T-01): the quiet moment is extended by every paused request that arrives during it — requests at 300, 500, 700 and 900 ms after the narrowing answer, each less than the quiet moment (600 ms) after the one before, are all handled although the last two are later than the quiet moment alone', async () => {
    await steady(3, async () => { // (a stall of the whole machine longer than the quiet moment between two events is not what this test is about)
        let injected = 0;
        const r = await runCapture(ARGV, [async () => {}, async (page) => {
            page.hooks.afterProcessed = (method, params, sid) => {
                if (injected || method !== 'Fetch.enable' || sid || params.patterns.length !== 0) return;
                injected = 1;
                for (const [i, at] of [300, 500, 700, 900].entries()) {
                    page.chrome.paused.set(`fetch-l${i}`, { method: 'POST' });
                    setTimeout(() => { page.emitEvent('Network.requestWillBeSent', { requestId: `l${i}`, type: 'XHR', request: { method: 'POST', url: URL_(`/stock/update/${i}`), headers: {}, ...WRITE } }); page.emitEvent('Fetch.requestPaused', { ...LATE, requestId: `fetch-l${i}`, networkId: `l${i}`, request: { ...LATE.request, url: URL_(`/stock/update/${i}`) } }); }, at);
                }
            };
        }], { quietMs: 600 });
        assert.deepEqual(r.page.chrome.released, []);
        assert.equal(r.page.calls('Fetch.failRequest').length, 4);
        assert.deepEqual(r.result.blockWrites.notFailed, []);
    });
});

test('F4 (T-01): the quiet moment is capped by drainMs — a storm that never goes quiet does not hold the end of the window for its whole length', async () => {
    await steady(3, async () => {
        let started = false;
        let t0 = 0;
        let elapsed = null;
        let n = 0;
        const r = await runCapture(ARGV, [async () => {}, async (page) => {
            page.hooks.afterProcessed = (method, params, sid) => {
                if (started || method !== 'Fetch.enable' || sid || params.patterns.length !== 0) return;
                started = true;
                t0 = Date.now();
                // a paused request every 10 ms for 3 s after the narrowing (a request is paused only while Fetch is still enabled, as in Chrome)
                const iv = setInterval(() => { n += 1; page.pageSends(`s${n}`, 'POST', URL_(`/storm/${n}`), { forcePause: page.chrome.enabled, noPause: !page.chrome.enabled, extra: WRITE }); }, 10);
                iv.unref();
                setTimeout(() => clearInterval(iv), 3000).unref();
            };
        // (quietMs 1000: the storm has no gap the quiet moment could end in, however slowly a loaded machine fires its timer; only the cap of drainMs ends the wait)
        }], { quietMs: 1000, drainMs: 100, onNote: (line) => { if (/^\d+ request\(s\) intercepted \(confirmed failed/.test(line)) elapsed = Date.now() - t0; } });
        assert.ok(n >= 5, `the storm was running while the window ended (${n} requests so far)`);
        assert.ok(elapsed !== null && elapsed < 2500, `the end did not wait for the storm to stop: it took ${elapsed} ms although drainMs is 100 (the storm lasts 3000 ms)`);
        assert.ok(r.code === 0 || r.code === 1, r.err);
    });
});

test('G13: a write paused before the narrowing answer, whose failRequest answer is slow, is still confirmed', async () => {
    let injected = false;
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.hooks.afterProcessed = (method, params, sid) => {
            if (injected || method !== 'Fetch.enable' || sid || params.patterns.length !== 0) return;
            injected = true;
            page.chrome.paused.set('fetch-early', { method: 'POST' });
            page.chrome.slow.set('fetch-early', 120);
            page.emitEvent('Network.requestWillBeSent', { requestId: 'early', type: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {}, ...WRITE } }, undefined, false, true);
            page.emitEvent('Fetch.requestPaused', { ...LATE, requestId: 'fetch-early', networkId: 'early' }, undefined, false, true);
        };
    }], { drainMs: 2000 });
    assert.equal(injected, true);
    assert.equal(r.result.blockedRaw[0].answered, true, 'the run waited for the answer');
    assert.deepEqual(r.result.blockWrites.notFailed, []);
    assert.deepEqual(r.page.chrome.released, []);
});

test('G14: the frames are narrowed together with the page, not after the wait for the page\'s slow answers', async () => {
    const page = miniChrome();
    const times = [];
    const orig = page.conn.send.bind(page.conn);
    page.conn.send = (method, params, opts) => { times.push({ method, params, sid: opts?.sessionId, t: Date.now() }); return orig(method, params, opts); };
    let child;
    await runCapture(ARGV, [
        async (p) => { child = p.attachChild({ sessionId: 'S1', url: 'https://other.example.com/frame' }); await child.ready(); p.chrome.slow.set('fetch-slow', 300); },
        async (p) => { p.pageSends('slow', 'POST', URL_('/a/save'), { extra: WRITE }); await p.wait(20); },
    ], { page, drainMs: 2000 });
    const narrow = (sid) => times.filter((c) => c.method === 'Fetch.enable' && c.sid === sid && c.params.patterns.length === 0).map((c) => c.t)[0];
    assert.ok(narrow(undefined) !== undefined && narrow('S1') !== undefined);
    assert.ok(narrow('S1') - narrow(undefined) < 250, `the frame was narrowed ${narrow('S1') - narrow(undefined)} ms after the page (a slow answer of 300 ms was pending)`);
});

test('G15: Ctrl-C while the normal end of the window is already waiting for a late answer: the hook waits for that same end, so the file it leaves shows the confirmed answer', async () => {
    let hookDone = null;
    let saved = null;
    let file = null;
    const r = await runCapture(ARGV, [async () => {}, async (page, ms, { interrupt }) => {
        page.chrome.slow.set('fetch-w9', 250);
        page.pageSends('w9', 'POST', URL_('/stock/update'), { extra: WRITE });
        await page.wait(10);
        page.hooks.afterProcessed = (method, params, sid) => {
            // the normal end is now narrowing the patterns (and will wait for the slow answer of the write): Ctrl-C arrives
            if (!hookDone && method === 'Fetch.enable' && !sid && params.patterns.length === 0) hookDone = interrupt().then(() => { saved = JSON.parse(fs.readFileSync(file, 'utf8')); });
        };
    }], { drainMs: 3000, onFile: (f) => { file = f; } });
    await hookDone;
    assert.ok(saved, 'the interrupt hook ran and saved');
    assert.equal(saved.interrupted, true);
    assert.equal(saved.blockedRaw[0].answered, true, 'the file the hook left was written after the answer was confirmed');
    assert.equal(r.result.blockedRaw[0].answered, true);
});

test('T-06: the model releases what is paused when the connection closes, and a child of a child keeps its paused request through Target.setAutoAttach {autoAttach: false} — the tool ends the interception in every session itself', async () => {
    const page = miniChrome();
    await page.conn.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await page.conn.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    const direct = page.attachChild({ sessionId: 'D1', url: 'https://other.example.com/d', waiting: false });
    const nested = page.attachChild({ sessionId: 'N1', url: 'https://third.example.com/n', waiting: false, nestedIn: 'D1' });
    await page.wait(10);
    await page.conn.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, { sessionId: 'N1' });
    page.pageSends('n', 'POST', 'https://third.example.com/save', { session: 'N1' });
    await page.conn.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true });
    await page.wait(10);
    assert.deepEqual(page.chrome.gone, ['D1'], 'only the direct child was detached');
    assert.equal(nested.state.paused.size, 1, 'the nested child still holds its paused request');
    page.pageSends('p', 'POST', URL_('/a/save'));
    await page.wait(10);
    assert.equal(page.chrome.paused.size, 1);
    page.closeWs();
    assert.deepEqual([...page.chrome.released].sort(), ['N1/fetch-n', 'fetch-p'].sort(), 'the connection closing let both go');
    assert.equal(direct.sessionId, 'D1');
});

test('T-06: a child that waits for the debugger reports an empty url in its targetInfo, one that existed before reports it', async () => {
    const page = miniChrome();
    await page.conn.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    const seen = [];
    page.conn.on('Target.attachedToTarget', (p) => seen.push([p.sessionId, p.targetInfo.url, p.waitingForDebugger]));
    page.attachChild({ sessionId: 'A', url: 'https://other.example.com/a', waiting: true });
    page.attachChild({ sessionId: 'B', url: 'https://other.example.com/b', waiting: false });
    await page.wait(10);
    assert.deepEqual(seen, [['A', '', true], ['B', 'https://other.example.com/b', false]]);
});

// ---- the e2e tool's two guards (G16, G17)

test('G16: removeDir retries ten times by default (Chrome\'s helpers hold files for a moment after the kill)', async () => {
    let calls = 0;
    assert.equal(await removeDir('/x', { rm: () => { calls += 1; throw new Error('busy'); }, wait: async () => {} }), false);
    assert.equal(calls, 10);
});

test('G17: launchChrome leaves a process exit hook that kills the browser\'s process group if the tool dies without its finally — while the browser lives; once it is killed the hook is gone (records F2: a late exit must not signal a process group id that may be somebody else\'s)', async () => {
    const http = await import('node:http');
    const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ Browser: 'Fake/1', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' })); });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-g17-'));
    const killed = [];
    const PID = 2 ** 22;
    const fake = (portLine) => (bin, args) => {
        const profile = args.find((a) => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
        fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), `${portLine}\n/devtools/browser/x\n`);
        return { pid: PID, kill() {} };
    };
    const newHooks = (before) => process.listeners('exit').filter((l) => !before.includes(l));
    const before = process.listeners('exit');
    let added = [];
    try {
        // a browser that lives: one exit hook, which kills its process group if the tool dies without its finally
        const chrome = await launchChrome({ chrome: '/fake/chrome', spawn: fake(srv.address().port), profileRoot: root, killGroup: (pid) => killed.push(pid), removeProfile: async (dir) => { fs.rmSync(dir, { recursive: true, force: true }); return true; } });
        added = newHooks(before);
        assert.equal(added.length, 1, 'one exit hook was registered');
        killed.length = 0;
        added[0]();
        assert.deepEqual(killed, [PID], 'it kills the process group of the browser');
        // once the browser is killed the hook is gone
        await chrome.kill();
        assert.deepEqual(newHooks(before), [], 'no exit hook is left after kill()');
        // a launch that fails after the browser "started" (refused port 9222): killed at once, and no hook is left either
        killed.length = 0;
        await assert.rejects(launchChrome({ chrome: '/fake/chrome', spawn: fake(9222), profileRoot: root, killGroup: (pid) => killed.push(pid), removeProfile: async () => true }), /refusing port 9222/);
        assert.deepEqual(killed, [PID], 'the browser of the failed launch was killed');
        assert.deepEqual(newHooks(before), [], 'and no exit hook is left');
    } finally { for (const l of newHooks(before)) process.removeListener('exit', l); srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

// ---- the two facts the model lacked (C-12): a body whose paused event Chrome cannot send (it holds the request), a service worker that ignores the interception

test('C-06: a request whose paused event Chrome cannot send (over 256 MiB: from about 110 MiB of text) is never reported — Chrome holds it and lets it go when the interception ends: listed as escaped, exit 1, the connection is kept — and the [ARMED] line said so beforehand; a body of 100 MiB is stopped and recorded', async () => {
    const MIB = 1024 * 1024;
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.pageSends('ok', 'PUT', URL_('/upload/a'), { bodySize: 100 * MIB, extra: WRITE });
        await page.wait(30);
        page.pageSends('big', 'PUT', URL_('/upload/b'), { bodySize: 120 * MIB, extra: WRITE });
        await page.wait(30);
        assert.deepEqual(page.chrome.leftBrowser, [], 'while the interception is on the big request is held: it has not left the browser');
    }]);
    assert.deepEqual(r.result.blockedRaw.map((b) => new URL(b.url).pathname), ['/upload/a'], 'the 100 MiB body was stopped and recorded');
    assert.equal(r.result.blockedRaw[0].answered, true);
    assert.equal(r.result.blockWrites.connectionLost, false, 'the connection is not what was lost');
    assert.deepEqual(r.page.chrome.leftBrowser, ['fetch-big'], 'it went when the interception ended (Fetch.disable)');
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path), ['/upload/b'], 'the network layer had seen it: it is listed as escaped');
    assert.match(r.err, /\[ESCAPED\]/);
    assert.ok(r.err.indexOf('NOT stopped: a request with a huge body') < r.err.indexOf('[ESCAPED]'), 'the limit was stated at arming, before it happened');
    assert.equal(r.code, 1);
    assert.equal(r.result.blockWrites.complete, false);
});

test('C-01: a service worker that a navigation started ignores the interception of its own requests although it was attached running: the write arrives, is reported as escaped (exit 1), and the worker is named', async () => {
    let sw;
    const r = await runCapture(ARGV, [
        async (page) => { sw = page.attachChild({ sessionId: 'SW1', kind: 'service_worker', url: URL_('/sw.js'), waiting: false, ignoresFetch: true }); await page.wait(40); },
        async (page) => { sw.pageSends('own1', 'POST', URL_('/a/own'), { extra: WRITE }); await page.wait(40); },
    ], { controller: URL_('/sw.js'), tab: { targetId: TAB, href: URL_('/a') } });
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path), ['/a/own']);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.via), [['service_worker']], 'and it says the worker sent it, not the page: a worker\'s own analytics can be told from the page\'s write');
    assert.match(r.err, /\[ESCAPED\] 1 non-GET request\(s\).*\(see blockWrites\.escaped\): POST fxg\.jinritemai\.com\/a\/own \(service_worker\)$/m, 'the terminal line names it — method, host, path (no query) and the source');
    assert.deepEqual(r.result.blockWrites.attached.map((a) => a.ownRequests), ['not reliably stopped'], 'attached, and not claimed');
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.kind), ['service worker of the site']);
    assert.equal(r.code, 1);
});
