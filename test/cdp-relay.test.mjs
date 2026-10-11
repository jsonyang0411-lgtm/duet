import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CdpConnection, evaluate, listPages } from '../src/cdp.mjs';
import { startRelay } from '../src/cdp-relay.mjs';
import { fakeBrowserSocket } from './fake-browser-socket.mjs';

// The relay (src/cdp-relay.mjs): ONE connection to the everyday Chrome, shared by every dy run, so that Chrome asks "Allow remote debugging?" once. The
// real relay between real WebSocket clients and the fake of such a Chrome (test/fake-browser-socket.mjs; loopback, ephemeral ports). Everything here is
// made up.
const QC = 'https://qianchuan.jinritemai.com/uni-prom';
const FXG = 'https://fxg.jinritemai.com/ffa/mshop/homepage/index';
const settle = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

/** A DevTools client of its own (Node's WebSocket): call() answers by id, `events` keeps every event it got. */
async function client(endpoint) {
    const ws = new WebSocket(endpoint);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('refused')); });
    const waiting = new Map();
    const events = [];
    const closed = new Promise((resolve) => { ws.onclose = resolve; });
    ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id !== undefined) { waiting.get(msg.id)?.(msg); waiting.delete(msg.id); } else events.push(msg);
    };
    return {
        events, closed,
        call(id, method, params = {}, sessionId) {
            return new Promise((resolve) => { waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
        },
        close() { ws.close(); return closed; },
    };
}

async function within(options, fn) {
    const chrome = await fakeBrowserSocket(options);
    const relay = await startRelay({ upstream: chrome.endpoint, port: 0, retryMs: 100 });
    try {
        await relay.ready();
        return await fn({ chrome, relay });
    } finally {
        await relay.close();
        await chrome.close();
    }
}

test('two clients over one connection to Chrome: each keeps its own command ids and gets its own answers', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }] }, async ({ chrome, relay }) => {
        const a = await client(relay.endpoint);
        const b = await client(relay.endpoint);
        const [ra, rb] = await Promise.all([a.call(1, 'Browser.getVersion'), b.call(1, 'Target.getTargets')]);
        assert.equal(ra.result.product, 'FakeChrome/154');
        assert.equal(rb.result.targetInfos[0].targetId, 'T1');
        assert.equal(chrome.stats.upgrades, 1, 'Chrome saw one connection: the relay\'s');
        assert.equal(relay.status().clients, 2);
        await a.close();
        await b.close();
    });
});

test('a session belongs to the client that attached it: another client\'s command for it is refused before Chrome sees it, its events and its children\'s go to its owner only, a browser event to everyone', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }, { targetId: 'T2', url: FXG }] }, async ({ chrome, relay }) => {
        const a = await client(relay.endpoint);
        const b = await client(relay.endpoint);
        const { result: { sessionId } } = await a.call(1, 'Target.attachToTarget', { targetId: 'T1', flatten: true });
        const refused = await b.call(7, 'Runtime.evaluate', { expression: '1' }, sessionId);
        assert.equal(refused.error.message, 'Session with given id not found.');
        assert.equal(chrome.calls('Runtime.evaluate').length, 0, 'the refused command never reached Chrome');
        assert.equal((await a.call(2, 'Runtime.evaluate', { expression: '1' }, sessionId)).result.result.value, 'evaluated in T1');

        chrome.emit('Network.requestWillBeSent', { n: 1 }, sessionId);
        chrome.emit('Target.attachedToTarget', { sessionId: 'C1', targetInfo: { type: 'iframe' } }, sessionId);
        chrome.emit('Network.requestWillBeSent', { n: 2 }, 'C1');
        chrome.emit('Network.requestWillBeSent', { n: 3 }, 'S99'); // a session of nobody
        chrome.emit('Target.targetCreated', { targetInfo: { targetId: 'X' } }); // the browser's own
        await settle();
        const seen = (c) => c.events.map((e) => `${e.method}:${e.params.n ?? e.params.sessionId ?? e.params.targetInfo?.targetId}:${e.sessionId ?? '-'}`);
        assert.deepEqual(seen(a), [`Network.requestWillBeSent:1:${sessionId}`, `Target.attachedToTarget:C1:${sessionId}`, 'Network.requestWillBeSent:2:C1', 'Target.targetCreated:X:-']);
        assert.deepEqual(seen(b), ['Target.targetCreated:X:-']);
        chrome.sessions.set('C1', 'T1');
        assert.ok((await a.call(3, 'Runtime.runIfWaitingForDebugger', {}, 'C1')).result, 'a child of its session is the client\'s too');
        assert.equal((await b.call(8, 'Runtime.runIfWaitingForDebugger', {}, 'C1')).error.message, 'Session with given id not found.');
        await a.close();
        await b.close();
    });
});

test('a client that goes has its sessions detached (what they paused is let go); the other client goes on', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }, { targetId: 'T2', url: FXG }] }, async ({ chrome, relay }) => {
        const a = await client(relay.endpoint);
        const b = await client(relay.endpoint);
        const sa = (await a.call(1, 'Target.attachToTarget', { targetId: 'T1', flatten: true })).result.sessionId;
        const sb = (await b.call(1, 'Target.attachToTarget', { targetId: 'T2', flatten: true })).result.sessionId;
        await a.close();
        await settle();
        assert.deepEqual(chrome.calls('Target.detachFromTarget').map((c) => c.params), [{ sessionId: sa }]);
        assert.equal((await b.call(2, 'Runtime.evaluate', { expression: '1' }, sb)).result.result.value, 'evaluated in T2');
        assert.deepEqual([relay.status().clients, relay.status().sessions], [1, 1]);
        await b.close();
        await settle();
        assert.equal(relay.status().sessions, 0);
        assert.equal(chrome.stats.upgrades, 1);
    });
});

test('a process that exits without a close frame (a dy run ending, or killed) is gone at once: its sessions are detached, the count says so', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }] }, async ({ chrome, relay }) => {
        const code = `const ws = new WebSocket(${JSON.stringify(relay.endpoint)});
            ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'T1', flatten: true } }));
            ws.onmessage = () => process.exit(0);`;
        const { spawn } = await import('node:child_process');
        const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore' });
        await new Promise((resolve) => child.on('exit', resolve));
        for (let i = 0; i < 40 && relay.status().clients > 0; i += 1) await settle(25);
        assert.deepEqual([relay.status().clients, relay.status().sessions], [0, 0]);
        await settle();
        assert.deepEqual(chrome.calls('Target.detachFromTarget').map((c) => c.params), [{ sessionId: 'S1' }], 'the session it left attached was let go');
    });
});

test('dy through the relay: the browser-socket mode of src/cdp.mjs works unchanged — list, attach, evaluate, close', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }] }, async ({ chrome, relay }) => {
        const [page] = await listPages(relay.endpoint);
        assert.equal(page.url, QC);
        const conn = await CdpConnection.open(page.webSocketDebuggerUrl);
        assert.equal(await evaluate(conn, 'document.title'), 'evaluated in T1');
        conn.close();
        await settle(100);
        assert.equal(chrome.calls('Target.detachFromTarget').length, 1);
        assert.equal(chrome.stats.upgrades, 1);
    });
});

test('Chrome drops the connection: every client is closed, a new one is refused while the relay cannot reconnect, and works once it has — over ONE new connection', async () => {
    await within({ tabs: [{ targetId: 'T1', url: QC }] }, async ({ chrome, relay }) => {
        const a = await client(relay.endpoint);
        chrome.refuse = true; // (Chrome will not take the relay back yet: the operator has not allowed it)
        chrome.drop();
        await a.closed;
        await settle(30);
        assert.equal(relay.status().connected, false);
        await assert.rejects(client(relay.endpoint), /refused/, 'no client while the relay is not connected (HTTP 503)');
        chrome.refuse = false;
        await relay.ready();
        const b = await client(relay.endpoint);
        assert.equal((await b.call(1, 'Browser.getVersion')).result.product, 'FakeChrome/154');
        assert.equal(chrome.stats.upgrades, 2, 'one more connection, not one per client');
        assert.ok(relay.status().attempts >= 3, 'the first, the refused one(s), the one that took');
        await b.close();
    });
});

test('the relay connects only to a loopback browser socket and answers its status on 127.0.0.1', async () => {
    await assert.rejects(startRelay({ upstream: 'ws://10.0.0.1:9222/devtools/browser', port: 0 }), /only to a loopback/);
    await assert.rejects(startRelay({ upstream: 'http://127.0.0.1:9222', port: 0 }), /only to a loopback ws:/);
    await within({ tabs: [] }, async ({ relay }) => {
        const s = await (await fetch(`http://127.0.0.1:${relay.port}/relay/status`)).json();
        assert.equal(s.connected, true);
        assert.match(s.upstream, /^ws:\/\/127\.0\.0\.1:\d+\/devtools\/…$/);
        assert.equal((await fetch(`http://127.0.0.1:${relay.port}/json/list`)).status, 404);
    });
});
