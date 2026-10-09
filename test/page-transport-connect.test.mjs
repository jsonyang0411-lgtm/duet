import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';
import { mapLimit } from '../src/write-command.mjs';
import { fakeDevtools } from './fake-devtools.mjs';

// The REAL PageTransport against a fake debugging endpoint (loopback, ephemeral port, no browser): several requests started together
// on a fresh transport — what a write command's reads through mapLimit do — must share ONE connection and at most ONE background tab.
const SITE = SITES.fxg;
const reads = (n) => Array.from({ length: n }, (_, i) => i + 1);
// Waits for something that happens on the other side of a socket (the fake browser noticing a close), as long as it takes up to a
// deadline — never a fixed pause, which a busy machine outlasts.
const until = async (condition, ms = 5000) => {
    const end = Date.now() + ms;
    while (!condition() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
};

test('six reads started together on a fresh page transport share one connection when a site tab is open', async () => {
    const cdp = await fakeDevtools({ home: SITE.home, withTab: true });
    const notes = [];
    const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: true, note: (m) => notes.push(m) });
    try {
        const results = await mapLimit(reads(6), (i) => t.request(buildRequest({ site: SITE, path: '/x', query: { i } })));
        assert.equal(results.filter((r) => r.sent).length, 6, 'all six were answered');
        assert.equal(cdp.stats.pageSockets, 1, 'one websocket to the tab, not one per read');
        assert.equal(cdp.stats.listCalls, 1, 'the tabs were listed once');
        assert.equal(cdp.stats.createTarget, 0);
        assert.equal(t.requests, 6);
        assert.deepEqual(notes, []);
        t.close();
        await until(() => cdp.stats.openSockets === 0);
        assert.equal(cdp.stats.openSockets, 0, 'nothing is left open after close()');
    } finally {
        t.close();
        await cdp.close();
    }
});

test('with no site tab open, six reads started together open ONE background tab and keep it for reuse', async () => {
    const cdp = await fakeDevtools({ home: SITE.home, withTab: false });
    const notes = [];
    const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: true, settleMs: 30, note: (m) => notes.push(m) });
    // The waits the transport asks for are recorded, not timed: a busy machine stretches any stopwatch, but the number of polls (one every
    // 300 ms until the tab's URL has stayed put for settleMs) does not change.
    const realSetTimeout = globalThis.setTimeout;
    const delays = [];
    try {
        globalThis.setTimeout = (fn, ms, ...args) => { delays.push(ms); return realSetTimeout(fn, ms, ...args); };
        let results;
        try {
            results = await mapLimit(reads(6), (i) => t.request(buildRequest({ site: SITE, path: '/x', query: { i } })));
        } finally { globalThis.setTimeout = realSetTimeout; }
        assert.equal(delays.filter((ms) => ms === 300).length, 1, 'the new tab settled after settleMs (30 ms here) — one poll — not after the default two seconds (about seven)');
        assert.equal(results.filter((r) => r.sent).length, 6);
        assert.equal(cdp.stats.createTarget, 1, 'one background tab was created, not one per read');
        assert.equal(cdp.stats.browserSockets, 1);
        assert.equal(cdp.stats.pageSockets, 1);
        assert.equal(cdp.tabs.length, 1);
        assert.equal(notes.filter((m) => /opened a background tab/.test(m)).length, 1, 'and said so once');
        // the tab stays; a second transport on the same endpoint finds and reuses it
        t.close();
        const again = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: true, note() {} });
        await again.request(buildRequest({ site: SITE, path: '/x' }));
        assert.equal(cdp.stats.createTarget, 1, 'no second tab');
        again.close();
    } finally {
        globalThis.setTimeout = realSetTimeout;
        t.close();
        await cdp.close();
    }
});

test('a connection attempt that fails is shared by the reads that were waiting for it, and the next call tries again', async () => {
    const cdp = await fakeDevtools({ home: SITE.home, withTab: true });
    cdp.stats.failList = 1;
    const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: false, note() {} });
    try {
        const outcomes = await Promise.allSettled(reads(3).map((i) => t.request(buildRequest({ site: SITE, path: '/x', query: { i } }))));
        assert.deepEqual(outcomes.map((o) => o.status), ['rejected', 'rejected', 'rejected']);
        assert.ok(outcomes.every((o) => o.reason.code === 'CDP_UNREACHABLE'), 'the same failure for each');
        assert.equal(cdp.stats.listCalls, 1, 'one attempt served all three');
        assert.equal(t.requests, 0, 'nothing was requested');
        // a failure is not remembered: the next call connects
        const r = await t.request(buildRequest({ site: SITE, path: '/x' }));
        assert.equal(r.sent, true);
        assert.equal(cdp.stats.listCalls, 2);
        assert.equal(cdp.stats.pageSockets, 1);
    } finally {
        t.close();
        await cdp.close();
    }
});

test('close() while the connection is still being made: the connection is closed when it arrives and the request that asked for it is refused — no websocket is left open (G-12a)', async () => {
    for (const withTab of [true, false]) {
        const cdp = await fakeDevtools({ home: SITE.home, withTab });
        const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: true, settleMs: 30, note() {} });
        try {
            // close() is called while the tabs are still being listed (the attempt runs synchronously up to its first await)
            const asked = t.request(buildRequest({ site: SITE, path: '/x' })).then(() => 'answered', (err) => err.code);
            t.close();
            assert.equal(await asked, 'CDP_CLOSED', `${withTab ? 'a tab is open' : 'a background tab is opened'}: the request was not made`);
            await until(() => cdp.stats.openSockets === 0);
            assert.equal(cdp.stats.openSockets, 0, 'nothing is left open');
            assert.equal(t.conn, null);
            assert.equal(t.requests, 0, 'and nothing was counted: it never went');
            // the transport is not spoiled: the next request connects and goes
            const again = await t.request(buildRequest({ site: SITE, path: '/x' }));
            assert.equal(again.sent, true);
            assert.equal(t.requests, 1);
        } finally {
            t.close();
            await until(() => cdp.stats.openSockets === 0);
            await cdp.close();
        }
    }
});

test('an open site tab that Chrome has frozen is reported as TAB_UNRESPONSIVE: nothing is sent, no other tab is used or opened, the tab is left alone, and the next call tries again', async () => {
    const cdp = await fakeDevtools({ home: SITE.home, withTab: true, frozen: ['T1'] });
    cdp.tabs.push({ id: 'T2', type: 'page', url: SITE.home }); // a second, healthy tab of the site: it must NOT be used in place of the frozen one
    const notes = [];
    const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: true, stateTimeoutMs: 150, note: (m) => notes.push(m) });
    try {
        await assert.rejects(t.request(buildRequest({ site: SITE, path: '/x' })), (err) => {
            assert.equal(err.code, 'TAB_UNRESPONSIVE');
            assert.equal(err.exitCode, 1);
            assert.match(err.message, /the open .* tab T1 did not answer a read of its own address within 150 ms/);
            assert.match(err.message, /nothing was sent/);
            assert.match(err.hint, /--transport http/);
            assert.match(err.hint, /does not wake, close or replace the tab/);
            return true;
        });
        assert.equal(t.requests, 0, 'nothing was counted as handed to the network');
        assert.equal(cdp.stats.frozenEvaluates, 1, 'the address of the tab was asked for once');
        assert.equal(cdp.stats.evaluates, 0, 'no request reached any page');
        assert.equal(cdp.stats.createTarget, 0, 'no background tab was opened instead');
        assert.equal(cdp.stats.pageSockets, 1, 'the healthy second tab was not connected to');
        assert.equal(cdp.tabs.length, 2, 'both tabs are as they were');
        assert.deepEqual(notes, []);
        assert.equal(t.conn, null, 'the connection to the frozen tab was dropped');
        assert.equal(t.tab, null, 'and the transport does not believe it has a tab');
        await until(() => cdp.stats.openSockets === 0);
        assert.equal(cdp.stats.openSockets, 0, 'and closed');
        // the failed attempt is not remembered: once the tab answers again the next call works
        cdp.frozenTabs.delete('T1');
        const again = await t.request(buildRequest({ site: SITE, path: '/x' }));
        assert.equal(again.sent, true);
        assert.equal(t.requests, 1);
    } finally {
        t.close();
        await cdp.close();
    }
});

test('reads started together on a frozen tab share ONE attempt and all get TAB_UNRESPONSIVE', async () => {
    const cdp = await fakeDevtools({ home: SITE.home, withTab: true, frozen: ['T1'] });
    const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: true, stateTimeoutMs: 150, note() {} });
    try {
        const outcomes = await Promise.allSettled(reads(4).map((i) => t.request(buildRequest({ site: SITE, path: '/x', query: { i } }))));
        assert.deepEqual(outcomes.map((o) => o.status), ['rejected', 'rejected', 'rejected', 'rejected']);
        assert.ok(outcomes.every((o) => o.reason.code === 'TAB_UNRESPONSIVE'));
        assert.equal(cdp.stats.frozenEvaluates, 1, 'one attempt, shared');
        assert.equal(cdp.stats.pageSockets, 1);
        assert.equal(t.requests, 0);
    } finally {
        t.close();
        await cdp.close();
    }
});

test('a tab the tool opened itself that does not answer is not the operator\'s frozen tab: it waits for its load and ends as PAGE_LOAD_TIMEOUT', async () => {
    const cdp = await fakeDevtools({ home: SITE.home, withTab: false, frozen: ['T1'] }); // the tab the tool creates is T1
    const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: true, stateTimeoutMs: 80, loadTimeoutMs: 400, settleMs: 20, note() {} });
    try {
        await assert.rejects(t.request(buildRequest({ site: SITE, path: '/x' })), (err) => err.code === 'PAGE_LOAD_TIMEOUT');
        assert.equal(cdp.stats.createTarget, 1);
        assert.ok(cdp.stats.frozenEvaluates >= 1);
        assert.equal(t.requests, 0);
    } finally {
        t.close();
        await cdp.close();
    }
});

test('the default wait for a tab to read its own address stays 10 seconds (stateTimeoutMs only shortens it for a test)', () => {
    const t = new PageTransport({ site: SITE, endpoint: 'http://127.0.0.1:1', note() {} });
    assert.equal(t.stateTimeoutMs, 10000);
    t.close();
});


// ---- a failed attempt leaves nothing behind; a closed transport is not a checked one (G4-04, G4-05) ------------------------------------------------------

test('a tab that is refused after the socket opened (its live page is a login page, or another site) is not kept: the connection is closed, and the next request is refused again instead of being sent from it (G4-04)', async () => {
    for (const [label, live, code, exit] of [['a login page', `${SITE.origin}/login/common`, 'NOT_LOGGED_IN', 77], ['another site', 'https://elsewhere.example/home', 'OFF_SITE', 1]]) {
        // the list says the tab is on the site (that is how it was picked); what the page itself says is another thing
        const cdp = await fakeDevtools({ home: live, withTab: true });
        cdp.tabs[0].url = SITE.home;
        const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: false, note() {} });
        try {
            for (const attempt of [1, 2]) {
                await assert.rejects(t.request(buildRequest({ site: SITE, path: '/x' })), (err) => err.code === code && err.exitCode === exit, `${label}, attempt ${attempt}`);
                assert.equal(t.conn, null, `${label}, attempt ${attempt}: the connection to the refused tab was dropped`);
                assert.equal(t.tab, null, `${label}, attempt ${attempt}: and the transport does not believe it has a tab`);
            }
            assert.equal(t.requests, 0, `${label}: nothing was sent, not even the second time`);
            assert.equal(cdp.stats.pageSockets, 2, `${label}: each attempt made its own connection and closed it`);
            await until(() => cdp.stats.openSockets === 0);
            assert.equal(cdp.stats.openSockets, 0, `${label}: and nothing is left open`);
        } finally {
            t.close();
            await cdp.close();
        }
    }
});

test('a transport closed after its identity check was made refuses to reconnect: the check vouched for the connection it had, and a new one could be another tab — nothing is sent; one with no identity check reconnects as it always did (G4-05)', async () => {
    const cdp = await fakeDevtools({ home: SITE.home, withTab: true });
    const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: false, note() {} });
    try {
        await t.request(buildRequest({ site: SITE, path: '/x' }));
        assert.equal(cdp.stats.pageSockets, 1);
        // what the identity precheck records on a transport it checked (identity-guard.mjs)
        t.identityCheck = { verdict: 'MATCH', checked: ['shopId'] };
        t.close();
        await assert.rejects(t.request(buildRequest({ site: SITE, path: '/x' })), (err) => err.code === 'CDP_CLOSED' && /identity check was made on a connection that is closed/.test(err.message) && /nothing was sent/.test(err.message));
        assert.equal(t.requests, 1, 'the second request was not counted: it never went');
        assert.equal(cdp.stats.pageSockets, 1, 'and no new connection was made');
        assert.equal(t.describe().identity.verdict, 'MATCH', 'what the run said it checked is what it said');
    } finally {
        t.close();
        await cdp.close();
    }
    // no identity check: the transport is not spoiled by close(), as before
    const plain = await fakeDevtools({ home: SITE.home, withTab: true });
    const p = new PageTransport({ site: SITE, endpoint: plain.endpoint, openIfMissing: false, note() {} });
    try {
        await p.request(buildRequest({ site: SITE, path: '/x' }));
        p.close();
        const again = await p.request(buildRequest({ site: SITE, path: '/x' }));
        assert.equal(again.sent, true);
        assert.equal(p.requests, 2);
    } finally {
        p.close();
        await plain.close();
    }
});

test('a tab on the site\'s SSO host (an expired session) is a login page: NOT_LOGGED_IN (77) even with --no-open, and no new tab is opened on every run — the tab is left alone (G4-11)', async () => {
    for (const openIfMissing of [true, false]) {
        const cdp = await fakeDevtools({ home: 'https://fxg-sso.jinritemai.com/login?from=x', withTab: true });
        const notes = [];
        const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing, note: (m) => notes.push(m) });
        try {
            for (const attempt of [1, 2]) {
                await assert.rejects(t.request(buildRequest({ site: SITE, path: '/x' })), (err) => err.code === 'NOT_LOGGED_IN' && err.exitCode === 77 && /is on a login page \(https:\/\/fxg-sso\.jinritemai\.com\/login\); nothing was requested/.test(err.message), `openIfMissing ${openIfMissing}, attempt ${attempt}`);
            }
            assert.equal(cdp.stats.createTarget, 0, `openIfMissing ${openIfMissing}: no background tab was opened`);
            assert.equal(cdp.tabs.length, 1, 'the operator\'s tab is the only one');
            assert.equal(cdp.stats.pageSockets, 0, 'and it was not connected to');
            assert.deepEqual(notes, []);
            assert.equal(t.requests, 0);
        } finally {
            t.close();
            await cdp.close();
        }
    }
});

test('a tab another DevTools client holds (it has no socket URL) is not picked: the next usable tab is, and with none a background tab is opened — never a TypeError ending the run (G4-11)', async () => {
    const cdp = await fakeDevtools({ home: SITE.home, withTab: true });
    cdp.tabs[0].noSocket = true;
    cdp.tabs.push({ id: 'T2', type: 'page', url: SITE.home });
    const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: true, note() {} });
    try {
        const r = await t.request(buildRequest({ site: SITE, path: '/x' }));
        assert.equal(r.sent, true);
        assert.equal(cdp.stats.pageSockets, 1, 'the second tab was connected to');
        assert.equal(cdp.stats.createTarget, 0);
        assert.equal(t.tabInfo.candidates, 1, 'the tab held by another client is not counted: one usable tab');
        assert.equal(Object.hasOwn(t.describe(), 'tabs'), false);
    } finally {
        t.close();
        await cdp.close();
    }
    // a socket URL that is an empty text is no socket URL either
    const empty = await fakeDevtools({ home: SITE.home, withTab: true });
    empty.tabs[0].socketUrl = '';
    empty.tabs.push({ id: 'T2', type: 'page', url: SITE.home });
    const e = new PageTransport({ site: SITE, endpoint: empty.endpoint, openIfMissing: false, note() {} });
    try {
        assert.equal((await e.request(buildRequest({ site: SITE, path: '/x' }))).sent, true);
        assert.equal(empty.stats.pageSockets, 1, 'the second tab');
    } finally {
        e.close();
        await empty.close();
    }
    // the only tab is held by another client: there is no usable site tab — a background tab is opened (or, with --no-open, NO_SITE_TAB), not an [INTERNAL] crash
    const held = await fakeDevtools({ home: SITE.home, withTab: true });
    held.tabs[0].noSocket = true;
    const h = new PageTransport({ site: SITE, endpoint: held.endpoint, openIfMissing: false, note() {} });
    try {
        await assert.rejects(h.request(buildRequest({ site: SITE, path: '/x' })), (err) => err.code === 'NO_SITE_TAB');
        assert.equal(held.stats.createTarget, 0);
    } finally {
        h.close();
        await held.close();
    }
});

test('--login-page uses a login tab on the SITE\'s own origin (what it is for: the public endpoints a login page calls) and never one on its SSO host, which is only reported (G4-11)', async () => {
    // a login page of the site itself: used
    const own = await fakeDevtools({ home: `${SITE.origin}/login/common`, withTab: true });
    own.tabs[0].url = `${SITE.origin}/login/common`;
    const a = new PageTransport({ site: SITE, endpoint: own.endpoint, openIfMissing: false, allowLoginPage: true, note() {} });
    try {
        assert.equal((await a.request(buildRequest({ site: SITE, path: '/x' }))).sent, true);
        assert.equal(own.stats.pageSockets, 1);
    } finally {
        a.close();
        await own.close();
    }
    // the SSO host: not connected to, NOT_LOGGED_IN
    const sso = await fakeDevtools({ home: 'https://fxg-sso.jinritemai.com/login', withTab: true });
    const b = new PageTransport({ site: SITE, endpoint: sso.endpoint, openIfMissing: false, allowLoginPage: true, note() {} });
    try {
        await assert.rejects(b.request(buildRequest({ site: SITE, path: '/x' })), (err) => err.code === 'NOT_LOGGED_IN');
        assert.equal(sso.stats.pageSockets, 0, 'the tab on the SSO host was not connected to');
        assert.equal(b.requests, 0);
    } finally {
        b.close();
        await sso.close();
    }
});
