import { test } from 'node:test';
import assert from 'node:assert/strict';
import { help, uncoveredTargets } from '../src/commands/capture.mjs';
import { TAB, URL_, fakePage, miniChrome, runCapture } from './capture-helpers.mjs';

// What this run cannot intercept is looked for and said — at arming, and again at the end — instead of being left for the operator to know.
// (Measured in Chrome 154, tools/capture-e2e.mjs: a cross-site or sandboxed iframe, a shared worker, a service worker, a window the tab opened
// all sent writes that reached the server with nothing said; an idle service worker that still controls the page is not a target at all.)
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];
const ORIGIN = 'https://fxg.jinritemai.com';
const INFOS = [
    { targetId: TAB, type: 'page', url: URL_('/a/b?x=1') },
    { targetId: 'F1', type: 'iframe', url: 'https://other.example.net/frame?token=zz', parentFrameId: TAB },
    { targetId: 'F2', type: 'iframe', url: 'https://other.example.net/of-another-tab', parentFrameId: 'SOMEONE-ELSE' },
    { targetId: 'W1', type: 'shared_worker', url: URL_('/sw.js') },
    { targetId: 'W2', type: 'service_worker', url: URL_('/service.js') },
    { targetId: 'W3', type: 'shared_worker', url: 'https://elsewhere.example.com/sw.js' },
    { targetId: 'W4', type: 'worker', url: URL_('/dedicated.js') },
    { targetId: 'P1', type: 'page', url: 'https://elsewhere.example.com/popup', openerId: TAB },
    { targetId: 'P2', type: 'page', url: URL_('/other/tab') },
    { targetId: 'P3', type: 'page', url: 'https://unrelated.example.com/' },
    { targetId: 'B1', type: 'browser_ui', url: 'chrome://omnibox-popup.top-chrome/' },
];

test('uncoveredTargets: this tab\'s out-of-process iframes, the site\'s shared and service workers, windows the tab opened, other tabs of the site — nothing else', () => {
    const list = uncoveredTargets(INFOS, { tabId: TAB, origin: ORIGIN });
    assert.deepEqual(list.map((u) => `${u.kind}|${u.url}`).sort(), [
        'other tab of the site|https://fxg.jinritemai.com/other/tab',
        'out-of-process iframe|https://other.example.net/frame',
        'service worker of the site|https://fxg.jinritemai.com/service.js',
        'shared worker of the site|https://fxg.jinritemai.com/sw.js',
        'window opened by this tab|https://elsewhere.example.com/popup',
    ]);
    assert.ok(list.every((u) => u.reason.length > 20 && u.targetId), 'each says why');
    assert.equal(JSON.stringify(list).includes('token=zz'), false, 'no query string');
    // a dedicated worker is covered by the page session; another site's shared worker, an unrelated page and browser UI are not ours
    assert.equal(list.some((u) => ['W3', 'W4', 'P3', 'B1', 'F2'].includes(u.targetId)), false);
    // without a tab id only what the origin identifies is found (and the tab itself can no longer be told from the others)
    assert.deepEqual(uncoveredTargets(INFOS, { origin: ORIGIN }).map((u) => u.targetId).sort(), [TAB, 'P2', 'W1', 'W2'].sort());
    // what this run holds a session for is not uncovered — except a service worker: what it sends itself is not reliably stopped, so it is never claimed
    assert.deepEqual(uncoveredTargets(INFOS, { tabId: TAB, origin: ORIGIN, covered: new Set(['F1', 'W2']) }).map((u) => u.targetId).sort(), ['P1', 'P2', 'W1', 'W2']);
    assert.deepEqual(uncoveredTargets(undefined, { tabId: TAB, origin: ORIGIN }), []);
});

test('C-04: a shared worker (or service worker) of the origin of a frame of another site this tab holds is named too — a cross-site iframe can create one', () => {
    const list = uncoveredTargets(INFOS, { tabId: TAB, origin: ORIGIN, covered: new Set(['F1']), frameOrigins: ['https://elsewhere.example.com'] });
    assert.deepEqual(list.map((u) => `${u.kind}|${u.url}`).sort(), [
        'other tab of the site|https://fxg.jinritemai.com/other/tab',
        'service worker of the site|https://fxg.jinritemai.com/service.js',
        'shared worker of a frame of this tab|https://elsewhere.example.com/sw.js',
        'shared worker of the site|https://fxg.jinritemai.com/sw.js',
        'window opened by this tab|https://elsewhere.example.com/popup',
    ]);
    const sw = uncoveredTargets([{ targetId: 'S9', type: 'service_worker', url: 'https://elsewhere.example.com/sw.js' }], { tabId: TAB, origin: ORIGIN, frameOrigins: ['https://elsewhere.example.com'] });
    assert.deepEqual(sw.map((u) => u.kind), ['service worker of a frame of this tab']);
    assert.deepEqual(uncoveredTargets([{ targetId: 'S9', type: 'shared_worker', url: 'https://unrelated.example.org/s.js' }], { tabId: TAB, origin: ORIGIN, frameOrigins: ['https://elsewhere.example.com'] }), []);
});

test('C-04 in a run: the origins of the frames of other sites the tab holds come from the frames the run attached and from the target list, and a shared worker of such an origin is named', async () => {
    const infos = [
        { targetId: TAB, type: 'page', url: URL_('/a/b') },
        { targetId: 'F1', type: 'iframe', url: 'https://elsewhere.example.com/frame', parentFrameId: TAB },
        { targetId: 'W3', type: 'shared_worker', url: 'https://elsewhere.example.com/sw.js' },
        { targetId: 'W4', type: 'shared_worker', url: 'https://unrelated.example.org/sw.js' },
    ];
    let frame;
    const r = await runCapture(ARGV, [async (page) => { frame = page.attachChild({ sessionId: 'S1', targetId: 'F1', url: 'https://elsewhere.example.com/frame', waiting: false }); await frame.ready(); await page.wait(40); }, async () => {}],
        { targetInfos: infos, tab: { targetId: TAB, href: URL_('/a/b') } });
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => `${u.kind}|${u.url}`), ['shared worker of a frame of this tab|https://elsewhere.example.com/sw.js']);
    assert.equal(r.result.blockWrites.complete, false);
});

test('the run names them at arming ([UNCOVERED], blockWrites.uncovered with the reason), without query strings, and the go-ahead is conditional on them', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { targetInfos: INFOS, tab: { targetId: TAB, href: URL_('/a/b?x=1') } });
    assert.equal(r.result.blockWrites.uncovered.length, 5);
    assert.match(r.err, /\[UNCOVERED\] 5 item\(s\) are outside the interception or could not be checked; what they send is neither stopped nor seen, and may reach the platform: /);
    assert.match(r.err, /out-of-process iframe https:\/\/other\.example\.net\/frame/);
    assert.doesNotMatch(r.err, /token=zz/);
    const armed = r.err.split('\n').find((l) => l.startsWith('[ARMED]'));
    assert.match(armed, /^\[ARMED\] after 1s, 3s left: the non-GET requests of this tab's page, its same-site frames and its dedicated workers and — attached automatically — its frames of other sites \(attached now: 0 frame\(s\)\) are now intercepted and failed \(a form post is answered 204\); while armed its requests bypass service workers; the POSTs that only read fail too\. NOT stopped: a request with a huge body \(from about 110 MiB of text: Chrome cannot report it, holds it and lets it go when the interception ends\), what a service worker sends itself, shared workers, windows this tab opened, other tabs, WebSocket messages; make the change in the page now only if you accept that what the \[UNCOVERED\] items above send reaches the platform$/);
    assert.doesNotMatch(armed, /every non-GET|all non-GET/i);
    assert.doesNotMatch(armed, /\bEVERY\b/);
    assert.ok(r.err.indexOf('[UNCOVERED]') < r.err.indexOf('[ARMED]'), 'the warnings come before the go-ahead: [ARMED] ("make the change now") is the last line before the window');
    assert.equal(r.result.blockWrites.complete, false, 'C-11: the JSON says that the interception did not cover it');
    assert.deepEqual([...r.result.blockWrites.notCovered].sort(), ['other tab of the site', 'out-of-process iframe', 'service worker of the site', 'shared worker of the site', 'window opened by this tab']);
    assert.match(r.err, /\[NOT_COMPLETE\] the interception did NOT cover: .*window opened by this tab.* — an exit code of 0 does not mean that nothing left the browser \(blockWrites\.complete is false\)/);
    assert.equal(r.code, 0, 'the tool cannot see those classes: not an escape, exit 0 — and said plainly');
});

test('nothing uncovered: no [UNCOVERED] and no [NOT_COMPLETE] line, an empty list, complete: true, and the go-ahead is unconditional', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { targetInfos: [{ targetId: TAB, type: 'page', url: URL_('/a/b') }], tab: { targetId: TAB, href: URL_('/a/b') } });
    assert.deepEqual(r.result.blockWrites.uncovered, []);
    assert.deepEqual(r.result.blockWrites.notCovered, []);
    assert.equal(r.result.blockWrites.complete, true);
    assert.doesNotMatch(r.err, /UNCOVERED|NOT_COMPLETE/);
    assert.match(r.err.split('\n').find((l) => l.startsWith('[ARMED]')), /WebSocket messages; make the change in the page now$/);
});

test('what appears during the window is found by the end: a window the tab opened is said once more, once', async () => {
    const infos = [{ targetId: TAB, type: 'page', url: URL_('/a/b') }, { targetId: 'W1', type: 'shared_worker', url: URL_('/sw.js') }];
    const r = await runCapture(ARGV, [async () => {}, async () => { infos.push({ targetId: 'P1', type: 'page', url: URL_('/new/window?x=1'), openerId: TAB }); }],
        { targetInfos: () => infos, tab: { targetId: TAB, href: URL_('/a/b') } });
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.kind), ['shared worker of the site', 'window opened by this tab']);
    const lines = r.err.split('\n').filter((l) => l.startsWith('[UNCOVERED]'));
    assert.equal(lines.length, 3, 'at arming, what was found by the end, and one line over the whole run');
    assert.match(lines[0], /^\[UNCOVERED\] 1 item\(s\).*shared worker/);
    assert.match(lines[1], /^\[UNCOVERED\] \(found by the end of the window\) 1 item\(s\).*window opened by this tab https:\/\/fxg\.jinritemai\.com\/new\/window/);
    assert.match(lines[2], /^\[UNCOVERED\] over the whole run 2 item\(s\) were outside the interception or could not be checked \(blockWrites\.uncovered\): shared worker of the site; window opened by this tab$/);
    assert.doesNotMatch(r.err, /x=1/);
});

test('C-03: a window the tab opened and that closed again before the window ended is named (Target.setDiscoverTargets sees it while it lives)', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.openWindow({ targetId: 'POP1', url: URL_('/popup?x=1') });
        await page.wait(20);
        page.navigateWindow('POP1', URL_('/popup/result?x=2'));
        await page.wait(20);
        page.closeWindow('POP1');
        page.openWindow({ targetId: 'POP2', url: 'https://elsewhere.example.com/other' });
        await page.wait(20);
    }], { targetInfos: [{ targetId: TAB, type: 'page', url: URL_('/a/b') }], tab: { targetId: TAB, href: URL_('/a/b') } });
    assert.deepEqual(r.page.calls('Target.setDiscoverTargets').map((c) => c.params.discover), [true, false], 'asked for at the start (with the network capture), switched off at the end');
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => `${u.kind}|${u.url}`).sort(), [
        'window opened by this tab (already closed)|https://fxg.jinritemai.com/popup/result',
        'window opened by this tab|https://elsewhere.example.com/other',
    ].sort());
    assert.equal(r.result.blockWrites.complete, false);
    assert.doesNotMatch(r.err, /x=[12]/);
    assert.equal(r.code, 0);
});

test('C-03: a window another tab opened is not "opened by this tab" — it is named as a window whose opener is not known; and when Target.setDiscoverTargets fails the run says it could not check for closed windows', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => { page.openWindow({ targetId: 'POP9', url: URL_('/x'), openerId: 'SOME-OTHER-TAB' }); page.closeWindow('POP9'); await page.wait(20); }],
        { targetInfos: [{ targetId: TAB, type: 'page', url: URL_('/a/b') }], tab: { targetId: TAB, href: URL_('/a/b') } });
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.kind), ['new window while armed (opener not known, already closed)']);
    const failing = await runCapture(ARGV, [async () => {}, async () => {}], { discoverError: 'not allowed', targetInfos: [{ targetId: TAB, type: 'page', url: URL_('/a/b') }], tab: { targetId: TAB, href: URL_('/a/b') } });
    assert.deepEqual(failing.result.blockWrites.uncovered.map((u) => u.kind), ['could not check: windows this tab opened, and workers, that came and went again (Target.setDiscoverTargets)']);
    assert.equal(failing.result.blockWrites.complete, false);
    assert.equal(failing.page.calls('Target.setDiscoverTargets').length, 1, 'nothing to switch off');
});

test('an idle service worker that still controls the page is named (it is not a target, but navigator.serviceWorker.controller is set)', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { controller: URL_('/sw.js?v=1'), tab: { targetId: TAB, href: URL_('/a/b') } });
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => `${u.kind}|${u.url}`), ['service worker controlling this page|https://fxg.jinritemai.com/sw.js']);
    assert.match(r.err, /\[UNCOVERED\] 1 item\(s\).*service worker controlling this page/);
    // one service worker is one line: a running one that is also the controller is not listed twice
    const both = await runCapture(ARGV, [async () => {}, async () => {}], { controller: URL_('/service.js'), targetInfos: INFOS, tab: { targetId: TAB, href: URL_('/a/b') } });
    assert.equal(both.result.blockWrites.uncovered.filter((u) => u.kind.startsWith('service worker')).length, 1);
});

test('a connection that cannot list targets does not break the run — and does not pretend that nothing was found: each check that did not answer is an item, and the run is not complete', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { page: fakePage({ reject: { 'Target.getTargets': 'not allowed', 'Runtime.evaluate': 'not allowed' } }) });
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.kind).sort(), ['could not check: the service worker that controls this page', 'could not check: the targets of this tab and site (Target.getTargets)']);
    assert.match(r.result.blockWrites.uncovered[0].reason, /the check did not answer \(not allowed\); treat what it looks for as not covered/);
    assert.equal(r.result.blockWrites.complete, false);
    assert.match(r.err, /\[UNCOVERED\] 2 item\(s\).*could not check: the targets of this tab and site/);
    assert.equal(r.code, 0, r.err);
});

test('the help says what is and is not intercepted by class, with the measured limits, and no longer says "every"', () => {
    const p = help.slice(help.indexOf('  --block-writes'), help.indexOf('  --arm-after')).replace(/\s+/g, ' ');
    assert.doesNotMatch(p, /every non-GET|all non-GET/i, 'no claim of completeness');
    assert.doesNotMatch(p, /\bEVERY\b/, 'no shouted "EVERY"');
    for (const phrase of [
        // R-01: what the first line and the [ARMED] line mean
        'Nothing is intercepted until --arm-after seconds have passed (a timer: it does not check that the page has loaded) and the [ARMED] line is printed: change nothing in the page before that line (the first line says so too)',
        'load everything the form needs before it, because from then on the POSTs that only read (list, search) fail as well',
        'From then on the non-GET requests of the classes below are intercepted BEFORE they leave the browser, recorded (needs --out) and failed; a form post, which navigates, is answered 204 so the page stays as it is',
        'Intercepted (measured in headless Chrome 154 over plain http on loopback; https, HTTP/2 and the headed Chrome-Debug were not measured): XHR, fetch (also keepalive), sendBeacon, <a ping>, CSP violation reports and form posts of the page, its same-site frames and its dedicated workers and — attached automatically — of its frames of other sites (sandboxed ones too)',
        // C-01
        'While armed the page\'s own requests bypass service workers (Network.setBypassServiceWorker), so a page a service worker controls is intercepted in the page',
        'The bypass is a setting of the tab (whoever else is connected to it gets it too, and the page uses the network instead of its worker\'s cache while armed); it is switched off when the window ends and is gone when the connection closes (measured)',
        'what a service worker sends itself (messages, push, background sync): not reliably — Chrome ignores the interception for a worker that a page navigation started, and the tool cannot tell how this one was started',
        // C-06 / R-03
        'a request with a huge body: the message Chrome sends when it pauses a request carries the body twice (as base64 and as text; every zero byte of a binary body is six characters of the text) and can take tens of seconds to arrive',
        'Chrome\'s DevTools server drops a message over 256 MiB (its own log says "Too large write data is pending"). Such a request is never reported: Chrome holds it while the interception is on and lets it go when the interception ends, so it reaches the platform after the window and is listed as escaped ([ESCAPED], exit 1)',
        'reported: text 104 MiB, random binary 100 MiB, zero-filled binary 32 MiB; held: text 112 MiB, random binary 150 MiB, zero-filled binary 40 MiB — that is, from about 110 MiB of text or random binary, about 35 MiB of zero-filled binary',
        'Node\'s built-in WebSocket would already drop the connection at a message of 128 MiB, 56 MiB of text, so a run that intercepts uses a client of its own.) Do not upload huge files while armed',
        // C-03 / C-04 / C-05
        'shared workers (and service workers) — also ones that started while armed and ended again before the window did, which no target list shows: they are noticed as they start and named with their origin only and when they started and ended —, windows this tab opened (also ones that closed again; a window that appears while armed with no opener this tab knows — a noopener popup, another tab — is named as such), other tabs, and what a frame of another site sends in its last moments when the page removes it: named in blockWrites.uncovered ([UNCOVERED])',
        'but what they send is neither stopped nor seen, so an empty escaped says nothing about them',
        'WebSocket messages, also from dedicated workers: counted per connection in blockWrites.websocketFrames, not stopped; other channels than HTTP requests and WebSockets (WebTransport, WebRTC data channels) are not looked for',
        'anything sent before arming (beforeArming) or after the window; and, when this command dies (SIGKILL, a crash) or the connection to the tab drops, a request that is paused at that moment: Chrome lets it go',
        // C-11
        'blockWrites.complete is false whenever something of that list was found inside the window (items in uncovered, WebSocket messages, escapes, requests that could not be failed, a lost connection, a run that was never armed or was interrupted; the closing line says [NOT_COMPLETE]); what went out before arming or after the window is listed apart (beforeArming, afterWindow) and does not change it. The exit code does not change for it: 0 does not mean that nothing left the browser',
        'What the page and the frames it intercepts sent after arming without being stopped is in blockWrites.escaped ([ESCAPED])',
        'Use the ONE tab that [TAB] names (a second intercepting dy capture on the same tab, by this user account, is refused)',
        'Ctrl-C, SIGTERM, SIGHUP or SIGQUIT answers the paused requests and saves what was recorded (interrupted: true; exit 130); a second Ctrl-C exits at once, and Chrome lets a paused request go',
        // F2 of the safety review (and S-F10): what an interrupt does about the tab of a --url run, and that the protection ends at the signal
        'The protection ends the moment the signal arrives: what the page sends before the process exits is not stopped. With --url the tab this run opened is then closed before the process exits (over the browser\'s own connection, before the page\'s is dropped: what is paused is let go when that connection closes), or the notes say which tab is still open — a page that retries a failed save would complete it',
        'A request counts as intercepted only once the browser confirmed the answer ([BLOCKED]); otherwise [RELEASED], listed in blockWrites.notFailed',
        'Exit 1 when something escaped, could not be failed, or the connection was lost (plain --block too; it comes before 77)',
        'WebSocket messages do not change the exit code (a page with a heartbeat would make 1 the normal result): read blockWrites.websocketFrames',
        // R-04 / R-02 / R-06
        'The file: created 0600, written when the run ends (a placeholder says "running" from the start; a copy goes to the temp directory if the path stopped working, and that run exits 1 whatever it found — as every command does whose --out was not written; 77 stays 77); a warning is printed when --out lies inside a git working tree',
        'the headers the page set (Chrome adds a few later), the body as handed over: a file part of a multipart body is not, and is marked postDataMissing / postDataPartsMissing; postDataBytes is the number of bytes recorded',
        'In blockedRaw the url and the Referer lose the values of credential-named query parameters and the password of user:password@, and the values of credential-named headers are dropped (the names stay)',
        'split into words at anything that is not a letter or digit and inside camelCase',
        'author_id and needSingleVideoAuth are not credential names',
        'Not covered: other names (sid, s_v_web_id, X-Sign …), a value nested in another URL, the whole body; the urls in raw with --with-values are whole']) {
        assert.ok(p.includes(phrase), `the help says: ${phrase}`);
    }
    assert.doesNotMatch(p, /only the request types listed in the result/, 'the result lists no request types, so the help does not point there');
    assert.doesNotMatch(p, /CSP reports \(listed as escaped\)|CSP reports are not/, 'CSP violation reports are intercepted now (measured: Fetch type CSPViolationReport), not listed as escaping');
    assert.doesNotMatch(p, /Chrome does not pause it|not paused by Chrome at all|Chrome close the DevTools/, 'Chrome pauses every one of these requests (measured with a client that has no message limit); what was lost was the client\'s connection');
    assert.doesNotMatch(p, /a service worker that was running when this command began/, 'no service worker is claimed');
});

test('the --block help says a request counts as intercepted only when the browser confirmed it, what happens otherwise, and what changed since the first version (R-08)', () => {
    const p = help.slice(help.indexOf('  --block <text>'), help.indexOf('  --block-writes')).replace(/\s+/g, ' ');
    assert.ok(p.includes('A request counts as intercepted only once the browser confirmed the failure ([BLOCKED]); one it could not fail is [RELEASED] (also in notBlocked, exit 1)'), p);
    for (const phrase of ['Changed since the first version of --block:', 'a matching form post is answered 204 (it used to be failed, which replaced the page with an error page and lost its state)',
        'the values of credential-named query parameters and headers are dropped from the recording (rule below)',
        'the exit code is 1 when a matching request was not paused, could not be failed or the connection was lost (it used to stay 0)',
        'every entry of blockedRaw has answered and reason (and postDataBytes when the body came as bytes)']) {
        assert.ok(p.includes(phrase), `the --block help says: ${phrase}`);
    }
});

test('blockWrites.note says what the fields mean and where the guarantee ends: no claim of completeness, the released request, the two type vocabularies, the sizes, the end of the window', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}]);
    const note = r.result.blockWrites.note;
    assert.doesNotMatch(note, /\bevery\b/i);
    for (const phrase of ['complete is false whenever notCovered is not empty: the interception did not cover it, and exit code 0 does not mean that nothing left the browser',
        'interceptedWrites counts the non-GET requests whose failing (or, for a form post, answering 204) the browser confirmed', 'beforeArming went out before the window was armed',
        'escaped is a non-GET request the browser sent after arming and this run did not stop — it was not paused, or it was paused and could not be failed (notFailed)',
        'uncovered lists what it cannot intercept or could not check, with the reason (a worker that started while armed also says when it started and, if it is gone, ended; "(already gone)" in its kind means no target list could show it)', 'websocketFrames counts the WebSocket messages sent after arming, per connection (they cannot be stopped and do not change the exit code)',
        'A request that is paused when this command is killed or the connection drops may be released by Chrome.',
        'A request with a huge body — Chrome drops a paused event over 256 MiB, from about 110 MiB of text — is never reported: Chrome holds it and lets it go when the interception ends, so it shows as escaped.',
        'type is the Fetch-domain resource type in blockedRaw (fetch() is XHR there) and the network layer\'s in escaped and notBlocked (fetch() is Fetch)',
        'postDataMissing marks a request whose body Chrome did not hand over whole (a stream, or a file part of a multipart body: postDataPartsMissing counts them); postDataBytes is the number of bytes recorded',
        'The interception ends when the window has ended and the answers are in; after that the tab is not protected', 'Read the object back before concluding that nothing changed']) {
        assert.ok(note.includes(phrase), `the note says: ${phrase}`);
    }
});

test('the closing line says the interception is now off (what the page sends afterwards is not stopped), what the count counts, and where the requests are', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}]);
    assert.match(r.err, /^0 request\(s\) intercepted \(confirmed failed, or a form post answered 204\); the interception is now off, so what the page sends from here on is not stopped — a page may resend a request that failed: reload it or close the form now; the requests, as Chrome handed them over, are in .*out-.*\.json — keep it out of any repository$/m);
});

test('looking for what is not covered has a short time limit: a page stopped at an alert() does not answer Runtime.evaluate, and the arming must not wait 30 s for it', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { controller: null, targetInfos: [] });
    const asked = [...r.page.calls('Target.getTargets'), ...r.page.calls('Runtime.evaluate')];
    assert.ok(asked.length >= 4, 'asked at arming and at the end');
    for (const c of asked) assert.equal(c.timeoutMs, 3000, `${c.method} carries a 3 s limit`);
});

test('a noopener popup has no opener to recognise it by: any page that appears while armed is named — closed again, still open cross-site, still open same-site (named once, by the target list) — and one that existed before arming is not', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { page.openWindow({ targetId: 'OLD', url: 'https://elsewhere.example.com/old', openerId: null }); await page.wait(20); },
        async (page) => {
            page.openWindow({ targetId: 'N1', url: 'https://elsewhere.example.com/gone?x=1', openerId: null });
            page.closeWindow('N1');
            page.openWindow({ targetId: 'N2', url: 'https://elsewhere.example.com/stays?x=2', openerId: null });
            page.openWindow({ targetId: 'N3', url: URL_('/same/site?x=3'), openerId: null });
            await page.wait(30);
        },
    ], { targetInfos: [{ targetId: TAB, type: 'page', url: URL_('/a/b') }], tab: { targetId: TAB, href: URL_('/a/b') } });
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => `${u.kind}|${u.url}`).sort(), [
        'new window while armed (opener not known)|https://elsewhere.example.com/stays',
        'new window while armed (opener not known, already closed)|https://elsewhere.example.com/gone',
        'other tab of the site|https://fxg.jinritemai.com/same/site',
    ].sort());
    assert.doesNotMatch(r.err, /x=[123]/);
    assert.equal(r.result.blockWrites.complete, false);
    assert.equal(r.code, 0);
});

// ---- F1 of the safety review: a worker that lives only inside the window
// Target.getTargets is asked at arming and at the end; a SharedWorker (or a service worker) that starts after arming, sends its write and ends again before the end — the iframe that
// held it removed, the page navigated on — is in neither list, and Fetch interception does not stop what a shared worker sends. Measured in Chrome 154 (tools/capture-e2e.mjs,
// shared-worker-transient and three more): the write arrived and the run said complete: true, exit 0. With Target.setDiscoverTargets on, the same worker is reported as it is
// created (type shared_worker, its script url) and as it is destroyed (its target id only); discovery is browser-wide, so the origin decides whether it is this run's business.
const PAGE_ONLY = { targetInfos: [{ targetId: TAB, type: 'page', url: URL_('/a/b') }], tab: { targetId: TAB, href: URL_('/a/b') } };
const workerInfo = (targetId, type, url) => ({ targetId, type, url, attached: false });
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
/** A target of the browser appears and, after `lives` ms, goes (the model delivers discovery events browser-wide, as Chrome does). */
const comesAndGoes = async (page, info, { lives = 30, gone = true } = {}) => {
    page.emitEvent('Target.targetCreated', { targetInfo: info });
    await page.wait(lives);
    if (gone) page.emitEvent('Target.targetDestroyed', { targetId: info.targetId });
    await page.wait(20);
};

test('F1: a shared worker of the site that starts while armed and is gone before the window ends is named — origin only, when it started and when it ended — and the run says it is not complete (exit 0, as for every uncovered item)', async () => {
    const r = await runCapture(ARGV, [async () => {}, (page) => comesAndGoes(page, workerInfo('SW1', 'shared_worker', URL_('/shared.js?token=zz#frag')))], PAGE_ONLY);
    const u = r.result.blockWrites.uncovered;
    assert.deepEqual(u.map((x) => x.kind), ['shared worker of the site (already gone)']);
    assert.equal(u[0].targetId, 'SW1');
    assert.equal(u[0].url, ORIGIN, 'the origin only: no path, no query, no fragment');
    assert.match(u[0].createdAt, ISO);
    assert.match(u[0].destroyedAt, ISO);
    assert.ok(u[0].createdAt <= u[0].destroyedAt, 'it started before it ended');
    assert.match(u[0].reason, /started while armed and ended again before the window did/);
    assert.equal(r.result.blockWrites.complete, false);
    assert.deepEqual(r.result.blockWrites.notCovered, ['shared worker of the site (already gone)']);
    assert.match(r.err, /\[UNCOVERED\] \(found by the end of the window\) 1 item\(s\) are outside the interception or could not be checked; .*: shared worker of the site \(already gone\) https:\/\/fxg\.jinritemai\.com \(target SW1\)/);
    assert.match(r.err, /\[UNCOVERED\] over the whole run 1 item\(s\).*shared worker of the site \(already gone\)/);
    assert.match(r.err, /\[NOT_COMPLETE\] the interception did NOT cover: shared worker of the site \(already gone\) — an exit code of 0 does not mean that nothing left the browser/);
    assert.doesNotMatch(r.err + JSON.stringify(r.result), /token=zz|shared\.js|#frag/, 'nothing of the script\'s path or query is kept');
    assert.equal(r.code, 0, 'the exit code path of an incomplete run: unchanged');
});

test('F1: a service worker of the site that starts while armed and is gone again is named the same way; one that is still running at the end is named once (by the target list), not twice', async () => {
    const gone = await runCapture(ARGV, [async () => {}, (page) => comesAndGoes(page, workerInfo('SV1', 'service_worker', URL_('/service.js')))], PAGE_ONLY);
    assert.deepEqual(gone.result.blockWrites.uncovered.map((x) => `${x.kind}|${x.url}`), [`service worker of the site (already gone)|${ORIGIN}`]);
    assert.equal(gone.result.blockWrites.complete, false);
    const infos = [...PAGE_ONLY.targetInfos];
    const alive = await runCapture(ARGV, [async () => {}, async (page) => { infos.push(workerInfo('SW2', 'shared_worker', URL_('/shared.js'))); await comesAndGoes(page, infos[1], { gone: false }); }],
        { ...PAGE_ONLY, targetInfos: () => infos });
    assert.deepEqual(alive.result.blockWrites.uncovered.map((x) => x.kind), ['shared worker of the site'], 'named once, by Target.getTargets');
    assert.equal(alive.result.blockWrites.uncovered[0].destroyedAt, null, 'and it was still there when the window ended');
    assert.match(alive.result.blockWrites.uncovered[0].createdAt, ISO, 'the time it started is known from discovery');
});

test('F1: a worker that starts right after arming began is named by the target list (it is alive then) and its end is written into that item; it is not named again at the end', async () => {
    const infos = [...PAGE_ONLY.targetInfos];
    const page = miniChrome({ ...PAGE_ONLY, targetInfos: () => infos });
    let created = false;
    page.hooks.afterProcessed = (method, params, sid) => {
        // the write patterns of the tab were accepted, so the window is armed — and a worker starts before the target list is asked
        if (method === 'Fetch.enable' && !sid && params.patterns.some((p) => p.resourceType === 'XHR') && !created) {
            created = true;
            infos.push(workerInfo('SW4', 'shared_worker', URL_('/shared.js')));
            page.emitEvent('Target.targetCreated', { targetInfo: infos[1] });
        }
    };
    const r = await runCapture(ARGV, [async () => {}, async () => {
        infos.pop(); // (it ends during the window)
        page.emitEvent('Target.targetDestroyed', { targetId: 'SW4' });
        await page.wait(30);
    }], { page });
    assert.ok(created);
    const u = r.result.blockWrites.uncovered;
    assert.deepEqual(u.map((x) => `${x.kind}|${x.targetId}`), ['shared worker of the site|SW4'], 'once');
    assert.match(u[0].createdAt, ISO);
    assert.match(u[0].destroyedAt, ISO, 'its end, which came after it was named, is in the item');
    assert.equal(r.err.split('\n').filter((l) => l.startsWith('[UNCOVERED]')).length, 2, 'said at arming and once over the whole run — nothing new at the end');
});

test('F1: a worker\'s address is empty when Chrome creates it and is set a moment later (Target.targetInfoChanged): the item carries the origin of the address it got', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.emitEvent('Target.targetCreated', { targetInfo: workerInfo('SW7', 'shared_worker', '') });
        await page.wait(10);
        page.emitEvent('Target.targetInfoChanged', { targetInfo: workerInfo('SW7', 'shared_worker', URL_('/shared.js')) });
        await page.wait(10);
        page.emitEvent('Target.targetDestroyed', { targetId: 'SW7' });
        await page.wait(20);
    }], PAGE_ONLY);
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => `${u.kind}|${u.url}`), [`shared worker of the site (already gone)|${ORIGIN}`]);
});

test('F1: a worker that discovery showed at arming and the target list did not (yet) is one item when the list shows it at the end — not two', async () => {
    const infos = [...PAGE_ONLY.targetInfos];
    const page = miniChrome({ ...PAGE_ONLY, targetInfos: () => infos });
    let created = false;
    page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Fetch.enable' && !sid && params.patterns.some((p) => p.resourceType === 'XHR') && !created) {
            created = true;
            page.emitEvent('Target.targetCreated', { targetInfo: workerInfo('SW5', 'shared_worker', URL_('/shared.js')) }); // (the list is asked before it shows the worker)
        }
    };
    const r = await runCapture(ARGV, [async () => {}, async () => { infos.push(workerInfo('SW5', 'shared_worker', URL_('/shared.js'))); }], { page });
    assert.ok(created);
    assert.deepEqual(r.result.blockWrites.uncovered.map((x) => `${x.kind}|${x.targetId}`), ['shared worker of the site (started while armed)|SW5'], 'one item, the first name');
});

test('F1: workers of other origins that come and go while armed — other tabs, other sites — are not this run\'s business; workers that started before arming are not tracked (nothing was intercepted then)', async () => {
    const r = await runCapture(ARGV, [
        async (page) => { await comesAndGoes(page, workerInfo('B1', 'shared_worker', URL_('/before-arming.js'))); },
        async (page) => {
            await comesAndGoes(page, workerInfo('O1', 'shared_worker', 'https://unrelated.example.com/shared.js'));
            await comesAndGoes(page, workerInfo('O2', 'service_worker', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/sw.js'));
            await comesAndGoes(page, workerInfo('O3', 'worker', 'https://unrelated.example.com/worker.js'));
            await comesAndGoes(page, { targetId: 'O4', type: 'worklet', url: URL_('/worklet.js') });
        },
    ], PAGE_ONLY);
    assert.deepEqual(r.result.blockWrites.uncovered, []);
    assert.equal(r.result.blockWrites.complete, true);
    assert.doesNotMatch(r.err, /UNCOVERED|NOT_COMPLETE/);
});

test('F1: a worker whose origin cannot be told (a data: script, an unreadable url) is named — it might be the page\'s; a blob: worker of the site has the site\'s origin', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        await comesAndGoes(page, workerInfo('D1', 'shared_worker', 'data:text/javascript,onconnect=function(){}'));
        await comesAndGoes(page, workerInfo('D2', 'shared_worker', 'not a url'));
        await comesAndGoes(page, workerInfo('D3', 'shared_worker', `blob:${ORIGIN}/2f1c7c1e-0000-0000-0000-000000000000`));
    }], PAGE_ONLY);
    assert.deepEqual(r.result.blockWrites.uncovered.map((x) => `${x.kind}|${x.url}`).sort(), [
        'shared worker of the site (already gone)|https://fxg.jinritemai.com',
        'shared worker of unknown origin (already gone)|null',
        'shared worker of unknown origin (already gone)|null',
    ]);
    assert.doesNotMatch(JSON.stringify(r.result), /onconnect|not a url/, 'the script text of a data: worker is not kept');
    assert.equal(r.result.blockWrites.complete, false);
});

test('F1: the holder can be a frame of another site — its origin is learned from discovery while the frame lives (the address of a frame that waits for the debugger is empty when it attaches) — and the worker it started is named after the frame has gone', async () => {
    let frame;
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        // a cross-site iframe appears after arming: attached with an empty address, which discovery fills in a moment later
        frame = page.attachChild({ sessionId: 'S1', targetId: 'F1', url: 'https://elsewhere.example.com/frame', waiting: true });
        page.emitEvent('Target.targetCreated', { targetInfo: { targetId: 'F1', type: 'iframe', url: '', parentFrameId: TAB, attached: true } });
        page.emitEvent('Target.targetInfoChanged', { targetInfo: { targetId: 'F1', type: 'iframe', url: 'https://elsewhere.example.com/frame?x=1', parentFrameId: TAB, attached: true } });
        await frame.ready();
        await comesAndGoes(page, workerInfo('X1', 'shared_worker', 'https://elsewhere.example.com/shared.js'), { lives: 20 });
        page.detachChild('S1');
        await page.wait(20);
    }], PAGE_ONLY);
    const u = r.result.blockWrites.uncovered;
    assert.ok(u.some((x) => x.kind === 'shared worker of a frame of this tab (already gone)' && x.url === 'https://elsewhere.example.com' && x.targetId === 'X1'), JSON.stringify(u));
    assert.ok(u.some((x) => x.kind === 'frame closed while armed'), 'the removal of the frame is named as before');
    assert.equal(r.result.blockWrites.complete, false);
    assert.doesNotMatch(r.err + JSON.stringify(r.result), /x=1/);
});

test('F1: a frame of another tab is not this tab\'s frame — its origin does not make an unrelated worker this run\'s business; a frame nested in a frame of this tab is', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.emitEvent('Target.targetCreated', { targetInfo: { targetId: 'FO', type: 'iframe', url: 'https://other-tab.example.net/frame', parentFrameId: 'SOME-OTHER-TAB', attached: false } });
        await comesAndGoes(page, workerInfo('XO', 'shared_worker', 'https://other-tab.example.net/shared.js'));
        page.emitEvent('Target.targetCreated', { targetInfo: { targetId: 'FA', type: 'iframe', url: 'https://ours.example.com/a', parentFrameId: TAB, attached: false } });
        page.emitEvent('Target.targetCreated', { targetInfo: { targetId: 'FB', type: 'iframe', url: 'https://nested.example.com/b', parentFrameId: 'FA', attached: false } });
        await comesAndGoes(page, workerInfo('XB', 'shared_worker', 'https://nested.example.com/shared.js'));
    }], PAGE_ONLY);
    assert.deepEqual(r.result.blockWrites.uncovered.map((x) => `${x.kind}|${x.targetId}`), ['shared worker of a frame of this tab (already gone)|XB']);
});

test('F1: a dedicated worker the run attached to is covered (its requests are paused with its frame\'s) and is not named; one it never attached to is — it may belong to a window the run does not see', async () => {
    let worker;
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.emitEvent('Target.targetCreated', { targetInfo: workerInfo('WK1', 'worker', URL_('/worker.js')) });
        worker = page.attachChild({ sessionId: 'SW1', targetId: 'WK1', kind: 'worker', url: URL_('/worker.js'), waiting: true });
        await worker.ready();
        await page.wait(20);
        page.emitEvent('Target.targetDestroyed', { targetId: 'WK1' });
        await comesAndGoes(page, workerInfo('WK2', 'worker', URL_('/worker.js')));
    }], PAGE_ONLY);
    assert.deepEqual(r.result.blockWrites.uncovered.map((x) => `${x.kind}|${x.targetId}`), ['dedicated worker of the site (not attached, already gone)|WK2']);
});

test('F1: a worker that appears once the window has ended (the interception is being wound down) is not tracked, and a run whose discovery failed says that it could not look for workers that came and went', async () => {
    const page = miniChrome(PAGE_ONLY);
    let fired = false;
    page.hooks.afterProcessed = (method, params, sid) => {
        if (method === 'Fetch.enable' && !sid && params.patterns.length === 0 && !fired) { // the narrowing that begins the end
            fired = true;
            page.emitEvent('Target.targetCreated', { targetInfo: workerInfo('LATE', 'shared_worker', URL_('/late.js')) });
            page.emitEvent('Target.targetDestroyed', { targetId: 'LATE' });
        }
    };
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { page });
    assert.ok(fired);
    assert.deepEqual(r.result.blockWrites.uncovered, []);
    const failing = await runCapture(ARGV, [async () => {}, async () => {}], { discoverError: 'not allowed', ...PAGE_ONLY });
    assert.deepEqual(failing.result.blockWrites.uncovered.map((u) => u.kind), ['could not check: windows this tab opened, and workers, that came and went again (Target.setDiscoverTargets)']);
    assert.equal(failing.result.blockWrites.complete, false);
});
