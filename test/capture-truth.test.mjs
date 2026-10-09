import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchPatterns } from '../src/commands/capture.mjs';
import { KNOWN_TYPES, URL_, fakePage, miniChrome, paused, runCapture, will, steady } from './capture-helpers.mjs';

// `capture --block-writes` must say only what happened. These tests are about the moments where the first version said more:
// an answer that failed, the end of the window, a connection that closed, the order of arming, a request that was redirected.
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];
const WRITE = { postData: '{"sku":1}' };

test('arming order: a write Chrome pauses in the same chunk as the answer to the arming Fetch.enable is failed, not continued', async () => {
    const r = await runCapture(ARGV, [
        async (page) => {
            // the page sends a write the instant Fetch is enabled; its events are read together with the answer (Node runs the next
            // message of a chunk before the code that awaited the previous one)
            page.hooks.afterProcessed = (method, params) => {
                if (method === 'Fetch.enable' && params.patterns.some((p) => p.resourceType)) page.pageSends('race', 'POST', URL_('/stock/update'), { sameChunk: true, extra: WRITE });
            };
        },
        async () => {},
    ]);
    assert.deepEqual(r.page.chrome.leftBrowser, [], 'the write must not leave the browser');
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.params.requestId), ['fetch-race']);
    assert.equal(r.page.calls('Fetch.continueRequest').length, 0);
    assert.equal(r.result.blockWrites.interceptedWrites, 1);
});

test('a failRequest that fails is in the result (notFailed, escaped), is not counted as intercepted, exits 1, and has no "nothing sent" line', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { page.chrome.failFor.add('fetch-w1'); },
        async (page) => { page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE }); await page.wait(30); },
    ]);
    assert.equal(r.result.blockWrites.interceptedWrites, 0, 'a request whose failRequest failed is not counted as intercepted');
    assert.deepEqual(r.result.blockWrites.notFailed.map((n) => [n.method, n.path]), [['POST', '/stock/update']]);
    assert.match(r.result.blockWrites.notFailed[0].error, /Invalid InterceptionId/);
    assert.ok(r.result.blockWrites.escaped.some((g) => g.path === '/stock/update'), 'it may have left: it is listed with the escapes');
    assert.equal(r.result.blockedRaw[0].answered, false);
    assert.match(r.err, /\[RELEASED\] POST .*\/stock\/update/);
    assert.doesNotMatch(r.err, /\[BLOCKED\] POST .*\/stock\/update/, '"recorded and failed, nothing sent" is not said before the answer is confirmed');
    assert.match(r.err, /^0 request\(s\) intercepted \(confirmed failed, or a form post answered 204\);/m);
    assert.equal(r.code, 1);
});

test('end of the window: nothing is released by Fetch.disable — the patterns are narrowed first and every paused write is answered before it', async () => {
    let over = false;
    let late = 0;
    const r = await runCapture(ARGV, [
        async (page) => {
            // after the window: whatever command the tool sends, the page sends one more write ~1 ms later (Chrome pauses it if it still can)
            page.hooks.afterProcessed = () => { if (over) { const id = `late-${late += 1}`; setTimeout(() => page.pageSends(id, 'POST', URL_('/late'), { extra: { postData: '{}' } }), 1); } };
        },
        async (page) => { over = true; page.pageSends('last', 'POST', URL_('/stock/update'), { extra: WRITE }); },
    ]);
    assert.deepEqual(r.page.chrome.released, [], 'a paused request was released by Fetch.disable');
    assert.deepEqual(r.page.chrome.answeredAfterDisable, [], 'a paused request was answered after Fetch.disable');
    assert.deepEqual(r.result.blockWrites.notFailed, []);
    const methods = r.page.sent.map((s) => s.method);
    assert.ok(methods.lastIndexOf('Fetch.enable') < methods.indexOf('Fetch.disable'), 'the last Fetch.enable comes before Fetch.disable');
    assert.deepEqual(r.page.calls('Fetch.enable').at(-1).params.patterns, [], 'and it is the narrowing one: patterns [] pause nothing');
    assert.ok(methods.indexOf('Fetch.failRequest') < methods.indexOf('Fetch.disable'), 'the paused write was failed before the interception ended');
    // what the page sent after the narrowing left the browser, and is said to have: "after the window closed", not an escape
    assert.ok(r.result.blockWrites.afterWindow.length >= 1);
    assert.equal(r.result.blockWrites.escaped.length, 0);
});

test('what the page sends between Chrome applying the narrowing and the tool hearing the answer is "after the window", not an escape', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.hooks.afterProcessed = (method, params, sid) => {
            // Chrome has processed the narrowing (nothing is paused any more); the page's next request is reported by the network layer BEFORE the answer arrives
            if (method === 'Fetch.enable' && params.patterns.length === 0 && !sid) page.pageSends('gap', 'POST', URL_('/a/gap'), { noPause: true, front: true, extra: WRITE });
        };
    }]);
    assert.deepEqual(r.result.blockWrites.afterWindow.map((g) => g.path), ['/a/gap']);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.equal(r.code, 0, r.err);
});

test('the connection to the tab closes during the window: said at once, in the result, and exit 1; nothing more is sent over it', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => { page.closeWs(); },
    ]);
    assert.equal(r.result.blockWrites.connectionLost, true);
    assert.match(r.err, /\[CONNECTION_LOST\] the connection to the tab closed:/);
    assert.match(r.err, /\[CONNECTION_LOST\] the connection to the tab closed before the window ended/);
    assert.equal(r.code, 1);
    assert.equal(r.page.calls('Fetch.disable').length, 0, 'no command over a closed connection');
    // (records F10, mutant B02: a lost connection is also an incomplete run — the JSON, the list of what was not covered and the closing line say it, not only connectionLost)
    assert.equal(r.result.blockWrites.complete, false);
    assert.deepEqual(r.result.blockWrites.notCovered, ['the connection to the tab was lost']);
    assert.match(r.err, /\[NOT_COMPLETE\] the interception did NOT cover: the connection to the tab was lost — an exit code of 0 does not mean/);
});

test('a normal close of the connection at the end is not reported as a loss', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}]);
    assert.doesNotMatch(r.err, /CONNECTION_LOST/);
    assert.equal(r.result.blockWrites.connectionLost, false);
    assert.equal(r.code, 0);
});

test('a redirect chain that left the browser is listed hop by hop (same network id, the later events carry redirectResponse)', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            page.pageSends('rd', 'POST', URL_('/form/save'), { type: 'Document', noPause: true });
            page.pageSends('rd', 'POST', URL_('/form/save-final'), { type: 'Document', noPause: true, redirectResponse: { status: 307 } });
            await page.wait(30);
        },
    ]);
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path).sort(), ['/form/save', '/form/save-final']);
});

test('exit code: 0 when nothing escaped; 1 for an escape, an unanswered fail and a lost connection; plain --block only for a matching request that was not paused', async () => {
    const clean = await runCapture(ARGV, [async () => {}, async (page) => { page.pageSends('w', 'POST', URL_('/a'), { extra: WRITE }); await page.wait(30); }]);
    assert.equal(clean.code, 0, clean.err);
    assert.equal(clean.result.blockWrites.interceptedWrites, 1);
    const escaped = await runCapture(ARGV, [async () => {}, async (page) => { page.pageSends('e', 'POST', URL_('/a'), { noPause: true, extra: WRITE }); await page.wait(30); }]);
    assert.equal(escaped.code, 1);
    const before = await runCapture(ARGV, [async (page) => { page.pageSends('b', 'POST', URL_('/track'), { noPause: true, extra: WRITE }); await page.wait(30); }, async () => {}]);
    assert.equal(before.code, 0, 'a request sent before arming is expected (page tracking), not an escape');
    const plain = await runCapture(['--block', 'modifySku', '--seconds', '3'], [async (page) => {
        page.pageSends('p1', 'POST', URL_('/other'), { noPause: true, extra: WRITE }); // does not match, and was not paused: not an escape
        await page.wait(30);
    }]);
    assert.equal(plain.code, 0);
    const plainMissed = await runCapture(['--block', 'modifySku', '--seconds', '3'], [async (page) => {
        page.pageSends('p2', 'POST', URL_('/a/modifySku'), { noPause: true, extra: WRITE }); // matches, but Chrome never paused it
        await page.wait(30);
    }]);
    assert.equal(plainMissed.code, 1, 'a request that matches a --block text and was not paused is an escape');
});

// ---- the survivors of the first mutation run: each of these kills a mutant the first tests let live ----

test('--arm-after defaults to 10 seconds, and the rest of --seconds follows', async () => {
    const r = await runCapture(['--block-writes', '--seconds', '30'], [async () => {}, async () => {}]);
    assert.deepEqual(r.sleeps, [10000, 20000]);
    assert.equal(r.result.blockWrites.armAfterSeconds, 10);
});

test('a write is failed with BlockedByClient, on the request the browser paused', async () => {
    const page = fakePage();
    await runCapture(ARGV, [async () => {}, async () => {
        page.emit('Network.requestWillBeSent', will('w', 'POST', URL_('/a/save'), { postData: '{}' }));
        page.emit('Fetch.requestPaused', paused('w', 'POST', URL_('/a/save'), { postData: '{}' }));
    }], { page });
    assert.deepEqual(page.calls('Fetch.failRequest').map((c) => c.params), [{ requestId: 'fetch-w', errorReason: 'BlockedByClient' }]);
});

test('a body that comes only as postDataEntries (base64) is decoded into the record', async () => {
    const page = fakePage();
    const r = await runCapture(ARGV, [async () => {}, async () => {
        page.emit('Network.requestWillBeSent', will('w', 'POST', URL_('/a/save')));
        page.emit('Fetch.requestPaused', paused('w', 'POST', URL_('/a/save'), { hasPostData: true, postDataEntries: [{ bytes: Buffer.from('{"sku":1,').toString('base64') }, { bytes: Buffer.from('"n":2}').toString('base64') }] }));
    }], { page });
    assert.equal(r.result.blockedRaw[0].postData, '{"sku":1,"n":2}');
});

test('interceptedWrites counts the writes failed after arming, not a GET failed because it matched a --block text', async () => {
    const page = fakePage();
    const r = await runCapture(['--block-writes', '--block', 'modifySku', '--seconds', '4', '--arm-after', '1'], [async () => {}, async () => {
        page.emit('Network.requestWillBeSent', will('g', 'GET', URL_('/x/modifySku')));
        page.emit('Fetch.requestPaused', paused('g', 'GET', URL_('/x/modifySku')));
        page.emit('Network.requestWillBeSent', will('w', 'POST', URL_('/a/save'), { postData: '{}' }));
        page.emit('Fetch.requestPaused', paused('w', 'POST', URL_('/a/save'), { postData: '{}' }));
    }], { page });
    assert.equal(r.result.blockedRaw.length, 2);
    assert.equal(r.result.blockWrites.interceptedWrites, 1);
});

test('a failRequest that is rejected is said on stderr; so is a continueRequest that is rejected (a read the page waits for)', async () => {
    const failing = fakePage({ reject: { 'Fetch.failRequest': 'Invalid InterceptionId.' } });
    const r1 = await runCapture(ARGV, [async () => {}, async () => {
        failing.emit('Fetch.requestPaused', paused('w', 'POST', URL_('/a/save'), { postData: '{}' }));
        await new Promise((res) => setImmediate(res));
    }], { page: failing });
    assert.match(r1.err, /\[RELEASED\] POST .*\/a\/save — could not be failed \(Invalid InterceptionId\.\)/);
    const reading = fakePage({ reject: { 'Fetch.continueRequest': 'Invalid InterceptionId.' } });
    const r2 = await runCapture(ARGV, [async () => {}, async () => {
        reading.emit('Fetch.requestPaused', paused('g', 'GET', URL_('/a/read')));
        await new Promise((res) => setImmediate(res));
    }], { page: reading });
    assert.match(r2.err, /\[BLOCK_FAILED\] could not let a read go on \(Invalid InterceptionId\.\)/);
});

test('a write whose URL matches a --block text but that was never paused is an escape, even before arming', async () => {
    const page = fakePage();
    const r = await runCapture(['--block-writes', '--block', 'modifySku', '--seconds', '4', '--arm-after', '1'], [async () => {
        page.emit('Network.requestWillBeSent', will('m', 'POST', URL_('/x/modifySku'), { postData: '{}' }));
    }, async () => {}], { page });
    assert.deepEqual(r.result.blockWrites.escaped.map((g) => g.path), ['/x/modifySku']);
    assert.deepEqual(r.result.blockWrites.beforeArming, []);
});

test('the network capture is switched off at the end, after the interception has been narrowed', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}]);
    assert.equal(r.page.calls('Network.disable').length, 1);
    const m = r.page.sent.map((s) => s.method);
    assert.ok(m.indexOf('Network.enable') < m.indexOf('Fetch.enable') && m.lastIndexOf('Fetch.enable') < m.indexOf('Network.disable') && m.indexOf('Network.disable') < m.indexOf('Fetch.disable'));
});

test('an answer that never comes back is not counted as confirmed: the run waits for it, then says notFailed ("no answer before the run ended") and exits 1', async () => {
    await steady(3, async () => { // (the elapsed time below is compared with real time: a stall of the whole machine must not fail it)
        const t0 = Date.now();
        const r = await runCapture(ARGV, [
            async (page) => { page.chrome.silent.add('fetch-w1'); },
            async (page) => { page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE }); await page.wait(30); },
        ], { drainMs: 80 });
        assert.equal(r.result.blockedRaw[0].answered, null);
        assert.deepEqual(r.result.blockWrites.notFailed.map((n) => [n.path, n.error]), [['/stock/update', 'no answer before the run ended']]);
        assert.equal(r.result.blockWrites.interceptedWrites, 0);
        assert.match(r.err, /\[RELEASED\] 1 intercepted request\(s\) could not be failed/);
        assert.match(r.err, /^0 request\(s\) intercepted \(confirmed failed, or a form post answered 204\);/m);
        assert.equal(r.code, 1);
        assert.ok(Date.now() - t0 < 2500, 'the wait is drainMs, not the default');
    });
});

test('an answer that is late but comes within the wait is confirmed: the end of the window waits for it before it disables anything', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { page.chrome.slow.set('fetch-w2', 150); },
        async (page) => { page.pageSends('w2', 'POST', URL_('/stock/update'), { extra: WRITE }); await page.wait(30); },
    ], { drainMs: 3000 });
    assert.equal(r.result.blockedRaw[0].answered, true);
    assert.deepEqual(r.result.blockWrites.notFailed, []);
    assert.equal(r.result.blockWrites.interceptedWrites, 1);
    assert.equal(r.code, 0, r.err);
});

test('L-06: a write that escaped is what the exit code says (1) even when the page also logged out; a logout alone is 77', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.pageSends('lg', 'GET', URL_('/ecomauth/loginv1/logout'), { noPause: true });
        page.pageSends('e', 'POST', URL_('/a/save'), { noPause: true, extra: WRITE });
        await page.wait(30);
    }]);
    assert.equal(r.result.blockWrites.escaped.length, 1);
    assert.match(r.err, /\[LOGOUT_CALLED\]/);
    assert.equal(r.code, 1, 'a re-login rerun (77) would repeat a write that already left the browser');
    const only = await runCapture(ARGV, [async () => {}, async (page) => {
        page.pageSends('lg', 'GET', URL_('/ecomauth/loginv1/logout'), { noPause: true });
        await page.wait(30);
    }]);
    assert.match(only.err, /\[LOGOUT_CALLED\]/);
    assert.equal(only.code, 77);
    const released = await runCapture(ARGV, [async (page) => { page.chrome.failFor.add('fetch-r'); }, async (page) => {
        page.pageSends('lg', 'GET', URL_('/ecomauth/loginv1/logout'), { noPause: true });
        page.pageSends('r', 'POST', URL_('/a/save'), { extra: WRITE });
        await page.wait(30);
    }]);
    assert.equal(released.code, 1, 'a request that could not be failed comes before the login problem too');
    const lost = await runCapture(ARGV, [async () => {}, async (page) => {
        page.pageSends('lg', 'GET', URL_('/ecomauth/loginv1/logout'), { noPause: true });
        await page.wait(30);
        page.closeWs();
    }]);
    assert.equal(lost.code, 1, 'and so does a lost connection');
});

test('a request the network layer reports while the arming is in flight (sent before Fetch was applied) is "before arming": not an escape, and not lost', async () => {
    const r = await runCapture(ARGV, [async (page) => {
        page.hooks.afterProcessed = (method, params, sid) => {
            if (method === 'Fetch.enable' && !sid && params.patterns.length > 0) page.pageSends('during', 'POST', URL_('/track'), { noPause: true, front: true, extra: WRITE });
        };
    }, async () => {}]);
    assert.deepEqual(r.result.blockWrites.beforeArming.map((g) => g.path), ['/track']);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.equal(r.code, 0, r.err);
});

test('a request that matches a --block text and is sent while the window is being closed is "after the window", not an escape', async () => {
    const r = await runCapture(['--block-writes', '--block', 'modifySku', '--seconds', '4', '--arm-after', '1'], [async () => {}, async (page) => {
        page.hooks.afterProcessed = (method, params, sid) => {
            if (method === 'Fetch.enable' && !sid && params.patterns.length === 0) page.pageSends('gap', 'POST', URL_('/a/modifySku'), { noPause: true, front: true, extra: WRITE });
        };
    }]);
    assert.deepEqual(r.result.blockWrites.afterWindow.map((g) => g.path), ['/a/modifySku']);
    assert.deepEqual(r.result.blockWrites.escaped, []);
});

test('the Chrome model refuses a resource type Chrome does not know in a Fetch pattern, so a typo in the type list fails the suite and not only a real browser', async () => {
    const page = miniChrome();
    await assert.rejects(page.conn.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'FedCM', requestStage: 'Request' }] }), /Unknown resource type in fetch filter: 'FedCM'/);
    await assert.rejects(page.conn.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'CSPViolationReports', requestStage: 'Request' }] }), /Unknown resource type/);
    await page.conn.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'CSPViolationReport', requestStage: 'Request' }, { urlPattern: '*' }] });
    assert.equal(page.chrome.enabled, true);
});

test('T-05: the model accepts exactly the twelve resource types a real Chrome 154 accepted, and rejects the seven it rejected; every type the tool asks for is one of the twelve', async () => {
    const { conn } = miniChrome();
    for (const t of ['Preflight', 'Prefetch', 'WebSocket', 'Manifest', 'SignedExchange', 'TextTrack', 'FedCM']) {
        await assert.rejects(conn.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: t, requestStage: 'Request' }] }), /Unknown resource type in fetch filter/, t);
    }
    assert.equal(KNOWN_TYPES.size, 12);
    for (const t of KNOWN_TYPES) await conn.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: t, requestStage: 'Request' }] });
    for (const p of fetchPatterns({ blocks: ['x'], armed: true }).filter((q) => q.resourceType)) assert.ok(KNOWN_TYPES.has(p.resourceType), p.resourceType);
});

// ---- the fourth-reader review of round 3 (the lost verdict, logout requests this run stopped, the hop of a paused redirect, notes that throw)

test('A2: a connection that closes while the window is being ended is a lost connection — the verdict (JSON, [CONNECTION_LOST], exit 1) is taken from what is true at the end, not from what was true before it', async () => {
    let closed = false;
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.hooks.afterProcessed = (method, params, sid) => {
            // the narrowing has been answered; the tab goes away before the rest of the end (the barrier, Fetch.disable …) is done
            if (!closed && method === 'Fetch.enable' && !sid && params.patterns.length === 0) { closed = true; setTimeout(() => page.closeWs(), 0); }
        };
    }]);
    assert.equal(closed, true);
    assert.equal(r.result.blockWrites.connectionLost, true);
    assert.match(r.err, /\[CONNECTION_LOST\] the connection to the tab closed before the window ended/);
    assert.equal(r.code, 1, 'the exit code says what the JSON says');
    assert.equal(r.result.blockWrites.complete, false, 'and so does complete');
    assert.ok(r.result.blockWrites.notCovered.includes('the connection to the tab was lost'));
});

test('B7: a logout request this run failed logged nobody out — no [LOGOUT_CALLED], no 77; a logout that left the browser still does', async () => {
    const stopped = await runCapture(ARGV, [async () => {}, async (page) => { page.pageSends('lo', 'POST', URL_('/ecomauth/loginv1/logout'), { extra: WRITE }); await page.wait(30); }]);
    assert.equal(stopped.result.blockedRaw[0].answered, true);
    assert.equal(stopped.result.logoutCalls, undefined);
    assert.doesNotMatch(stopped.err, /LOGOUT_CALLED/);
    assert.equal(stopped.code, 0, stopped.err);
    const plain = await runCapture(['--block', 'logout', '--seconds', '3'], [async (page) => { page.pageSends('lo', 'POST', URL_('/ecomauth/loginv1/logout'), { extra: WRITE }); await page.wait(30); }]);
    assert.equal(plain.result.blockedRaw[0].answered, true);
    assert.doesNotMatch(plain.err, /LOGOUT_CALLED/);
    assert.equal(plain.code, 0, plain.err);
    const left = await runCapture(ARGV, [async () => {}, async (page) => { page.pageSends('lg', 'GET', URL_('/ecomauth/loginv1/logout'), { noPause: true }); await page.wait(30); }]);
    assert.match(left.err, /\[LOGOUT_CALLED\]/);
    assert.equal(left.code, 77);
});

test('B8: the hop of a paused request is the latest hop the network layer reported for its id — a first hop sent before arming stays "before arming", and the paused second hop is the one that was failed', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { page.pageSends('rd', 'POST', URL_('/form/save'), { type: 'XHR', noPause: true, extra: WRITE }); await page.wait(20); },
        async (page) => { page.pageSends('rd', 'POST', URL_('/form/save-final'), { type: 'XHR', redirectResponse: { status: 307 }, extra: WRITE }); await page.wait(30); },
    ]);
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.params.requestId), ['fetch-rd']);
    assert.deepEqual(r.result.blockWrites.escaped, [], 'the paused hop was failed: it did not escape');
    assert.deepEqual(r.result.blockWrites.beforeArming.map((g) => g.path), ['/form/save'], 'the hop that went out before arming is named as such, not explained away');
    assert.equal(r.code, 0, r.err);
});

test('C12: a note that throws (the terminal is gone) inside the answer handlers is not an unhandled rejection: the run ends normally and the request is recorded as answered', async () => {
    const rejections = [];
    const onRejection = (e) => rejections.push(e);
    process.on('unhandledRejection', onRejection);
    try {
        const r = await runCapture(ARGV, [async () => {}, async (page) => { page.pageSends('w1', 'POST', URL_('/a/save'), { extra: WRITE }); await page.wait(30); }], { onNote: (line) => { if (/^\[BLOCKED\]/.test(line)) throw new Error('EPIPE'); } });
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(r.result.blockedRaw[0].answered, true);
        assert.deepEqual(rejections, []);
        assert.equal(r.code, 0, r.err);
    } finally { process.removeListener('unhandledRejection', onRejection); }
});
