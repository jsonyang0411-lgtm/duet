import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { CdpConnection, browserInfo, evaluate, isBrowserSocket, listPages, pageWsUrl } from '../src/cdp.mjs';
import { PageTransport } from '../src/transport.mjs';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeBrowserSocket } from './fake-browser-socket.mjs';

// Browser-socket mode (src/cdp.mjs): DY_CDP_ENDPOINT=ws://…/devtools/browser reaches a Chrome whose remote debugging was switched on at chrome://inspect —
// no /json/*, no tab sockets, only the browser's. Every tab is a flatten session on one socket the process shares. The real CdpConnection / PageTransport
// over a fake of that Chrome (test/fake-browser-socket.mjs; loopback, ephemeral port). Everything here is made up.
const QC = 'https://qianchuan.jinritemai.com/uni-prom';
const FXG = SITES.fxg;
const HERMETIC = path.resolve(import.meta.dirname, 'hermetic.mjs');
const CDP = path.resolve(import.meta.dirname, '../src/cdp.mjs');
const nextClose = (conn) => new Promise((resolve) => conn.ws.addEventListener('close', resolve, { once: true }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const failure = (promise) => promise.then(() => null, (err) => err); // (caught at once: a rejection nobody waits for yet would fail the test by itself)

async function within(options, fn) {
    const chrome = await fakeBrowserSocket(options);
    try {
        return await fn(chrome);
    } finally {
        await chrome.close();
    }
}

test('the mode is chosen by the endpoint alone: a ws:// endpoint is the browser socket, the HTTP endpoint is not', () => {
    assert.equal(isBrowserSocket('ws://127.0.0.1:9222/devtools/browser'), true);
    assert.equal(isBrowserSocket('WS://127.0.0.1:9222/devtools/browser/abc'), true);
    assert.equal(isBrowserSocket('http://127.0.0.1:9222'), false);
    assert.equal(pageWsUrl('http://127.0.0.1:9222', 'T1'), 'ws://127.0.0.1:9222/devtools/page/T1', 'the HTTP endpoint keeps the tab sockets');
});

test('listPages and browserInfo: the tab list comes from Target.getTargets (pages only), the addresses lead back to the shared socket, and one socket serves the whole run', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }, { targetId: 'W1', url: 'https://x.example/sw.js', type: 'service_worker' }, { targetId: 'T2', url: FXG.home }] }, async (chrome) => {
        const pages = await listPages(chrome.endpoint);
        assert.deepEqual(pages.map((p) => [p.id, p.type, p.url]), [['T1', 'page', QC], ['T2', 'page', FXG.home]], 'a service worker is not a tab');
        for (const p of pages) assert.equal(p.webSocketDebuggerUrl, pageWsUrl(chrome.endpoint, p.id), 'the address listPages gives is the one pageWsUrl builds');
        assert.match(pages[0].webSocketDebuggerUrl, /^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser#dy-shared-target=T1$/);
        const info = await browserInfo(chrome.endpoint);
        assert.equal(info.Browser, 'FakeChrome/154');
        assert.equal(info.webSocketDebuggerUrl, `${chrome.endpoint}#dy-shared`);
        const browser = await CdpConnection.open(info.webSocketDebuggerUrl);
        assert.deepEqual(await browser.send('Target.createTarget', { url: FXG.home, background: true }), { targetId: 'N4' });
        browser.close();
        const tab = await CdpConnection.open(pages[1].webSocketDebuggerUrl);
        tab.close();
        await listPages(chrome.endpoint);
        assert.equal(chrome.stats.upgrades, 1, 'one browser socket for every call of the run');
        assert.equal(chrome.stats.refused, 0, 'no tab socket was asked for');
        assert.equal(chrome.stats.http, 0, 'and no /json/* request');
    });
});

test('a tab is a session: its commands carry its id, its events reach the handler without one, a child it attached keeps its own id, and nothing of another session or of the browser reaches it', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }, { targetId: 'T2', url: FXG.home }] }, async (chrome) => {
        const one = await CdpConnection.open(pageWsUrl(chrome.endpoint, 'T1'));
        const two = await CdpConnection.open(pageWsUrl(chrome.endpoint, 'T2'));
        assert.deepEqual(chrome.calls('Target.attachToTarget').map((c) => c.params), [{ targetId: 'T1', flatten: true }, { targetId: 'T2', flatten: true }]);
        assert.equal(await evaluate(one, '1 + 1'), 'evaluated in T1');
        assert.equal(await evaluate(two, '1 + 1'), 'evaluated in T2');
        assert.deepEqual(chrome.calls('Runtime.evaluate').map((c) => c.sessionId), ['S1', 'S2']);

        const seen = { one: [], two: [] };
        for (const [name, conn] of [['one', one], ['two', two]]) {
            for (const method of ['Network.requestWillBeSent', 'Target.attachedToTarget', 'Target.targetCreated']) conn.on(method, (params, sid) => seen[name].push([method, params.n ?? params.sessionId ?? null, sid]));
        }
        chrome.emit('Network.requestWillBeSent', { n: 1 }, 'S1');
        chrome.emit('Target.attachedToTarget', { sessionId: 'C1', targetInfo: { type: 'iframe' } }, 'S1');
        chrome.emit('Network.requestWillBeSent', { n: 2 }, 'C1');
        chrome.emit('Network.requestWillBeSent', { n: 3 }, 'S2');
        chrome.emit('Network.requestWillBeSent', { n: 4 }, 'C9'); // a child of nobody here
        chrome.emit('Target.targetCreated', { n: 5 }); // the browser's own event
        await settle();
        assert.deepEqual(seen.one, [['Network.requestWillBeSent', 1, undefined], ['Target.attachedToTarget', 'C1', undefined], ['Network.requestWillBeSent', 2, 'C1']]);
        assert.deepEqual(seen.two, [['Network.requestWillBeSent', 3, undefined]]);

        chrome.sessions.set('C1', 'T1'); // (the fake answers a command of the child as of its tab)
        await one.send('Runtime.runIfWaitingForDebugger', {}, { sessionId: 'C1' });
        assert.equal(chrome.calls('Runtime.runIfWaitingForDebugger')[0].sessionId, 'C1', 'a command for a child goes with the child\'s id');
        one.close();
        two.close();
    });
});

test('close(): the session is detached, a command in flight ends as on a closed connection, ws says close, nothing more is delivered, a later command is refused', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }], hold: (msg) => msg.method === 'Runtime.evaluate' && String(msg.params?.expression) === 'held' }, async (chrome) => {
        const conn = await CdpConnection.open(pageWsUrl(chrome.endpoint, 'T1'));
        const heard = [];
        conn.on('Network.requestWillBeSent', (p) => heard.push(p.n));
        const inFlight = evaluate(conn, 'held');
        await settle();
        const closed = nextClose(conn);
        conn.close();
        await assert.rejects(inFlight, (err) => err.code === 'CDP_CLOSED' && /closed before Runtime\.evaluate answered/.test(err.message));
        await closed;
        assert.equal(conn.closed, true);
        await settle();
        assert.deepEqual(chrome.calls('Target.detachFromTarget').map((c) => c.params), [{ sessionId: 'S1' }]);
        chrome.emit('Network.requestWillBeSent', { n: 1 }, 'S1');
        await settle();
        assert.deepEqual(heard, [], 'no event after close');
        await assert.rejects(conn.send('Runtime.evaluate', { expression: '1' }), (err) => err.code === 'CDP_CLOSED');
        conn.close(); // a second close does nothing
        assert.equal(chrome.calls('Target.detachFromTarget').length, 1);
    });
});

test('the tab closed under the session (Chrome detaches it): ws says close and the commands in flight end, without a detach of its own; the browser socket stays for the others', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }, { targetId: 'T2', url: FXG.home }], hold: (msg) => String(msg.params?.expression) === 'held' }, async (chrome) => {
        const conn = await CdpConnection.open(pageWsUrl(chrome.endpoint, 'T1'));
        const other = await CdpConnection.open(pageWsUrl(chrome.endpoint, 'T2'));
        const inFlight = failure(evaluate(conn, 'held'));
        await settle();
        const closed = nextClose(conn);
        const browser = await CdpConnection.open((await browserInfo(chrome.endpoint)).webSocketDebuggerUrl);
        await browser.send('Target.closeTarget', { targetId: 'T1' });
        browser.close();
        await closed;
        assert.equal((await inFlight)?.code, 'CDP_CLOSED');
        assert.equal(chrome.calls('Target.detachFromTarget').length, 0, 'a session Chrome detached is not detached again');
        assert.equal(await evaluate(other, '1'), 'evaluated in T2', 'the other tab\'s session goes on');
        other.close();
        assert.equal(chrome.stats.upgrades, 1);
    });
});

test('the browser socket drops: every session says close and its commands in flight end', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }], hold: (msg) => String(msg.params?.expression) === 'held' }, async (chrome) => {
        const conn = await CdpConnection.open(pageWsUrl(chrome.endpoint, 'T1'));
        const inFlight = failure(evaluate(conn, 'held'));
        await settle();
        const closed = nextClose(conn);
        await chrome.close();
        await closed;
        assert.equal((await inFlight)?.code, 'CDP_CLOSED');
        assert.equal(conn.closed, true);
    });
});

test('a tab that is gone cannot be attached: CDP_UNREACHABLE naming chrome://inspect; a browser that refuses the socket, and the 404 of such a Chrome\'s HTTP endpoint, say what to set', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }] }, async (chrome) => {
        await assert.rejects(CdpConnection.open(pageWsUrl(chrome.endpoint, 'GONE')), (err) => err.code === 'CDP_UNREACHABLE' && /could not attach to the tab/.test(err.message) && /chrome:\/\/inspect/.test(err.hint));
        // the socket of a tab is refused by such a Chrome: an endpoint that names one gets no socket at all
        await assert.rejects(listPages(chrome.endpoint.replace('/devtools/browser', '/devtools/page/T1')), (err) => err.code === 'CDP_UNREACHABLE' && /chrome:\/\/inspect\/#remote-debugging/.test(err.hint));
        assert.equal(chrome.stats.refused, 1);
        // its HTTP endpoint answers 404: the hint names the ws:// endpoint to set
        await assert.rejects(listPages(chrome.http), (err) => err.code === 'CDP_UNREACHABLE' && /HTTP 404/.test(err.message)
            && err.hint.includes(`DY_CDP_ENDPOINT=ws://${new URL(chrome.http).host}/devtools/browser`));
        await assert.rejects(browserInfo(chrome.http), (err) => err.code === 'CDP_UNREACHABLE' && err.hint.includes('/devtools/browser'));
    });
});

test('the shared socket does not keep a finished run alive: a process that listed, attached, evaluated and closed ends on its own', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }] }, async (chrome) => {
        const code = `const m = await import(${JSON.stringify(CDP)});
            const [page] = await m.listPages(${JSON.stringify(chrome.endpoint)});
            const conn = await m.CdpConnection.open(page.webSocketDebuggerUrl);
            console.log(await m.evaluate(conn, 'document.title'));
            conn.close();`;
        const child = spawn(process.execPath, ['--import', HERMETIC, '--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        const t0 = Date.now();
        const exit = await new Promise((resolve) => {
            const timer = setTimeout(() => { child.kill('SIGKILL'); resolve('hung'); }, 8000);
            child.on('exit', (c) => { clearTimeout(timer); resolve(c); });
        });
        assert.equal(exit, 0, `the child ended by itself (stderr: ${err})`);
        assert.ok(Date.now() - t0 < 8000);
        assert.equal(out.trim(), 'evaluated in T1');
        assert.deepEqual(chrome.calls('Target.detachFromTarget').map((c) => c.params), [{ sessionId: 'S1' }], 'the detach went out before it ended');
    });
});

test('PageTransport end to end: it takes the open tab of its site, opens ONE background tab for a site with none, and both runs share one browser socket', async () => {
    const answer = { sent: true, status: 200, responseURL: `${FXG.origin}/x`, contentType: 'application/json', text: '{"code":0,"data":{}}', headerNames: [], iframeXhrNative: null };
    await within({ tabs: [{ targetId: 'T1', url: FXG.home }], request: () => answer }, async (chrome) => {
        const notes = [];
        const fxg = new PageTransport({ site: FXG, endpoint: chrome.endpoint, settleMs: 30, note: (m) => notes.push(m) });
        const compass = new PageTransport({ site: SITES.compass, endpoint: chrome.endpoint, settleMs: 30, note: (m) => notes.push(m) });
        try {
            assert.equal((await fxg.request(buildRequest({ site: FXG, path: '/x' }))).sent, true);
            assert.equal(fxg.tab.targetId, 'T1');
            assert.equal(fxg.tab.created, false);
            assert.equal((await compass.request(buildRequest({ site: SITES.compass, path: '/x' }))).sent, true);
            assert.equal(compass.tab.created, true);
            assert.deepEqual(chrome.calls('Target.createTarget').map((c) => c.params), [{ url: SITES.compass.home, background: true, newWindow: false }]);
            assert.ok(notes.some((m) => /opened a background tab/.test(m)));
        } finally {
            fxg.close();
            compass.close();
        }
        await settle();
        assert.equal(chrome.stats.upgrades, 1, 'one browser socket for both');
        assert.equal(chrome.stats.refused + chrome.stats.http, 0);
        assert.equal(chrome.sessions.size, 0, 'both sessions were detached at close');
    });
});
