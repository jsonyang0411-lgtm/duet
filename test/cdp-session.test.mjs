import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CdpConnection } from '../src/cdp.mjs';

// A child target attached with Target.setAutoAttach {flatten: true} shares the page's websocket: its commands carry a sessionId, its
// events come back with one. The page's own traffic has none and must stay exactly as it was.
function fakeSocket() {
    const listeners = new Map();
    const sent = [];
    const ws = {
        addEventListener: (ev, fn) => { (listeners.get(ev) ?? listeners.set(ev, []).get(ev)).push(fn); },
        send: (text) => { sent.push(JSON.parse(text)); },
        close() { for (const fn of listeners.get('close') ?? []) fn(); },
    };
    const receive = (msg) => { for (const fn of listeners.get('message') ?? []) fn({ data: JSON.stringify(msg) }); };
    return { ws, sent, receive };
}

test('a command with a sessionId carries it; one without does not (the page\'s own commands are unchanged)', async () => {
    const { ws, sent, receive } = fakeSocket();
    const conn = new CdpConnection(ws);
    const a = conn.send('Fetch.enable', { patterns: [] });
    const b = conn.send('Fetch.enable', { patterns: [] }, { sessionId: 'S1' });
    const c = conn.send('Runtime.evaluate', { expression: '1' }, { timeoutMs: 5000 });
    assert.deepEqual(sent, [
        { id: 1, method: 'Fetch.enable', params: { patterns: [] } },
        { id: 2, method: 'Fetch.enable', params: { patterns: [] }, sessionId: 'S1' },
        { id: 3, method: 'Runtime.evaluate', params: { expression: '1' } },
    ]);
    receive({ id: 1, result: { a: 1 } });
    receive({ id: 2, result: { b: 2 }, sessionId: 'S1' });
    receive({ id: 3, result: { c: 3 } });
    assert.deepEqual(await Promise.all([a, b, c]), [{ a: 1 }, { b: 2 }, { c: 3 }]);
});

test('an event is handed to its handlers with the sessionId of the child it came from (none for the page itself)', () => {
    const { ws, receive } = fakeSocket();
    const conn = new CdpConnection(ws);
    const seen = [];
    conn.on('Fetch.requestPaused', (params, sessionId) => seen.push([params.requestId, sessionId]));
    conn.on('Fetch.requestPaused', (params) => seen.push(['one-argument handler', params.requestId]));
    receive({ method: 'Fetch.requestPaused', params: { requestId: 'r1' } });
    receive({ method: 'Fetch.requestPaused', params: { requestId: 'r2' }, sessionId: 'S1' });
    receive({ method: 'Fetch.requestPaused' });
    assert.deepEqual(seen, [['r1', undefined], ['one-argument handler', 'r1'], ['r2', 'S1'], ['one-argument handler', 'r2'], [undefined, undefined], ['one-argument handler', undefined]]);
});

test('an error answer of a child rejects that command only; a closed connection rejects everything pending and later sends', async () => {
    const { ws, receive } = fakeSocket();
    const conn = new CdpConnection(ws);
    const bad = conn.send('Fetch.failRequest', { requestId: 'x' }, { sessionId: 'S1' });
    const ok = conn.send('Fetch.enable', {}, { sessionId: 'S2' });
    receive({ id: 1, error: { message: 'Session with given id not found.' }, sessionId: 'S1' });
    receive({ id: 2, result: {}, sessionId: 'S2' });
    await assert.rejects(bad, /Fetch\.failRequest: Session with given id not found\./);
    assert.deepEqual(await ok, {});
    const pending = conn.send('Fetch.enable', {}, { sessionId: 'S1' });
    ws.close();
    await assert.rejects(pending, /connection closed before Fetch\.enable answered/);
    await assert.rejects(conn.send('Fetch.enable', {}, { sessionId: 'S1' }), /connection is closed/);
});

test('a message the connection cannot read closes it (Chrome sends JSON only: an unreadable message may have been an answer or an event that a run depends on), and what was waiting for an answer is told', async () => {
    const { CdpConnection } = await import('../src/cdp.mjs');
    const ws = Object.assign(new EventTarget(), { closed: false, sent: [], send(m) { this.sent.push(m); }, close() { this.closed = true; this.dispatchEvent(new Event('close')); } });
    const conn = new CdpConnection(ws);
    const waiting = conn.send('Runtime.evaluate', { expression: '1' }, { timeoutMs: 5000 });
    const bad = new Event('message');
    bad.data = '{"id": 1, "result": {cut';
    ws.dispatchEvent(bad);
    assert.equal(ws.closed, true);
    assert.ok(conn.unreadable instanceof Error);
    await assert.rejects(waiting, /the DevTools connection closed before Runtime\.evaluate answered/);
    // a readable message still works
    const ws2 = Object.assign(new EventTarget(), { sent: [], send(m) { this.sent.push(m); }, close() {} });
    const ok = new CdpConnection(ws2);
    const p = ok.send('X.y');
    const good = new Event('message');
    good.data = JSON.stringify({ id: 1, result: { v: 1 } });
    ws2.dispatchEvent(good);
    assert.deepEqual(await p, { v: 1 });
});

// ---- REG-04 of the regression review: what the client of its own does that Node's built-in one does not

test('REG-04 (a): a socket that refuses the send — the client of its own while the peer has sent its close frame and not yet closed TCP — ends that command as a closed connection at once, with nothing left pending (no plain Error, no timer kept for 30 s)', async () => {
    const ws = Object.assign(new EventTarget(), { send() { throw new Error('the WebSocket is not open'); }, close() {} });
    const conn = new CdpConnection(ws);
    const t0 = Date.now();
    const timersBefore = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    await assert.rejects(conn.send('Runtime.evaluate', { expression: '1' }), (err) => err.code === 'CDP_CLOSED' && /the DevTools connection is closing \(Runtime\.evaluate\); nothing was sent/.test(err.message));
    assert.ok(Date.now() - t0 < 1000, 'at once');
    assert.equal(conn.pending.size, 0, 'the entry is gone');
    assert.equal(process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length, timersBefore, 'and so is the time limit of the command (a timer kept for 30 s would keep the process alive)');
    // the ids go on counting and a healthy socket works afterwards (nothing was poisoned)
    const ok = new CdpConnection(Object.assign(new EventTarget(), { sent: [], send(m) { this.sent.push(m); }, close() {} }));
    const p = ok.send('X.y');
    const good = new Event('message');
    good.data = JSON.stringify({ id: 1, result: { v: 1 } });
    ok.ws.dispatchEvent(good);
    assert.deepEqual(await p, { v: 1 });
});

test('REG-04 (c): an address the client of its own cannot open (wss:, not a URL) is a CDP_UNREACHABLE error like every other reason the DevTools socket cannot be opened — not a plain Error', async () => {
    for (const url of ['wss://127.0.0.1:1/devtools/page/x', 'not a url']) {
        for (const raw of [true, false]) {
            await assert.rejects(CdpConnection.open(url, { raw, timeoutMs: 500 }), (err) => err.code === 'CDP_UNREACHABLE' && /(cannot|could not) open the DevTools socket /.test(err.message), `${url} raw=${raw}`);
        }
    }
});
