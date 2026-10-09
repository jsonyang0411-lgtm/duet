import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageRequest, PageTransport, describeSigning } from '../src/transport.mjs';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeDevtools } from './fake-devtools.mjs';

// What the page transport promises about the operator's browser, each pinned against the mutant that survived the whole suite (G4-12): which tab it takes and refuses, that it opens
// only a background tab and only when it may, that cookies go only to the tab's own origin unless asked, what the network events say about a request. The REAL PageTransport over a
// fake debugging endpoint (loopback, ephemeral port; nothing real is reached). Everything here is made up.
const SITE = SITES.fxg;
const PREFIX = `(${pageRequest.toString()})(`;
const payloadOf = (expression) => JSON.parse(expression.slice(PREFIX.length, -1));
const result = { sent: true, status: 200, responseURL: `${SITE.origin}/x`, contentType: 'application/json', text: '{"code":0,"data":{}}', headerNames: [], iframeXhrNative: null };

async function within(options, fn) {
    const cdp = await fakeDevtools({ home: SITE.home, withTab: options.withTab ?? true, request: (expression) => { cdp.payloads.push(expression.startsWith(PREFIX) ? payloadOf(expression) : null); return result; } });
    cdp.payloads = [];
    for (const tab of options.tabs ?? []) cdp.tabs.push({ id: `T${cdp.tabs.length + 1}`, type: 'page', ...tab });
    const notes = [];
    const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: options.openIfMissing ?? true, allowLoginPage: options.allowLoginPage ?? false, settleMs: 30, note: (m) => notes.push(m) });
    try {
        return await fn({ t, cdp, notes });
    } finally {
        t.close();
        await cdp.close();
    }
}

test('a tab that is only a login page is refused — never used, never replaced by a new tab — and so is a tab on another site: NOT_LOGGED_IN (77) and nothing is opened or sent', async () => {
    // the only tab of the site is its login page
    await within({ withTab: false, tabs: [{ url: `${SITE.origin}/login/common` }] }, async ({ t, cdp, notes }) => {
        for (const attempt of [1, 2]) {
            await assert.rejects(t.request(buildRequest({ site: SITE, path: '/x' })), (err) => err.code === 'NOT_LOGGED_IN' && err.exitCode === 77, `attempt ${attempt}`);
        }
        assert.equal(cdp.stats.createTarget, 0, 'no background tab is opened next to the login page');
        assert.equal(cdp.stats.pageSockets, 0, 'and the login page is not connected to without --login-page');
        assert.equal(t.requests, 0);
        assert.deepEqual(notes, []);
    });
    // a login tab is not chosen over a site tab, whatever the order the browser lists them in
    await within({ withTab: false, tabs: [{ url: `${SITE.origin}/login/common` }, { url: SITE.home }] }, async ({ t, cdp }) => {
        assert.equal((await t.request(buildRequest({ site: SITE, path: '/x' }))).sent, true);
        assert.equal(cdp.stats.pageSockets, 1);
        assert.equal(cdp.stats.createTarget, 0);
    });
    // another site's tab is not this site's tab: with --no-open there is none
    await within({ withTab: false, tabs: [{ url: 'https://compass.jinritemai.com/shop' }], openIfMissing: false }, async ({ t, cdp }) => {
        await assert.rejects(t.request(buildRequest({ site: SITE, path: '/x' })), (err) => err.code === 'NO_SITE_TAB');
        assert.equal(cdp.stats.pageSockets, 0);
    });
});

test('--no-open: with no tab of the site the transport says so and opens nothing; without it, it opens ONE background tab — never a foreground tab or a new window (G4-12)', async () => {
    await within({ withTab: false, openIfMissing: false }, async ({ t, cdp }) => {
        await assert.rejects(t.request(buildRequest({ site: SITE, path: '/x' })), (err) => err.code === 'NO_SITE_TAB' && err.exitCode === 1 && /Open the site in Chrome-Debug/.test(err.hint));
        assert.equal(cdp.stats.createTarget, 0);
        assert.equal(cdp.stats.browserSockets, 0, 'not even a connection to the browser');
    });
    await within({ withTab: false, openIfMissing: true }, async ({ t, cdp, notes }) => {
        assert.equal((await t.request(buildRequest({ site: SITE, path: '/x' }))).sent, true);
        assert.equal(cdp.stats.createTarget, 1);
        assert.deepEqual(cdp.stats.createParams, [{ url: SITE.home, background: true, newWindow: false }], 'a background tab on the site\'s home, in the window there is');
        assert.equal(notes.filter((m) => /opened a background tab/.test(m)).length, 1);
    });
});

test('an entry of the debugging list that is not a page (a worker, an extension, an iframe) is never a tab of the site, however its URL looks (G4-12)', async () => {
    await within({ withTab: false, tabs: [{ type: 'service_worker', url: SITE.home }, { type: 'iframe', url: SITE.home }, { type: 'background_page', url: SITE.home }, { type: 'browser', url: SITE.home }], openIfMissing: false }, async ({ t, cdp }) => {
        await assert.rejects(t.request(buildRequest({ site: SITE, path: '/x' })), (err) => err.code === 'NO_SITE_TAB');
        assert.equal(cdp.stats.pageSockets, 0);
    });
    await within({ withTab: false, tabs: [{ type: 'service_worker', url: SITE.home }, { type: 'page', url: SITE.home }], openIfMissing: false }, async ({ t, cdp }) => {
        assert.equal((await t.request(buildRequest({ site: SITE, path: '/x' }))).sent, true);
        assert.equal(cdp.stats.pageSockets, 1, 'the page is used');
    });
});

test('cookies go to the tab\'s own origin only, unless the caller asks for them (credentials include): the XMLHttpRequest of the page is told so (G4-12)', async () => {
    await within({}, async ({ t, cdp }) => {
        await t.request(buildRequest({ site: SITE, path: '/x' }));
        await t.request(buildRequest({ site: SITE, path: '/y' }), { credentials: 'same-origin' });
        await t.request(buildRequest({ site: SITE, path: '/z' }), { credentials: 'include' });
        const sent = cdp.payloads.filter(Boolean);
        assert.deepEqual(sent.map((p) => [new URL(p.url).pathname, p.withCredentials]), [['/x', false], ['/y', false], ['/z', true]]);
    });
});

test('what the network events say about a request: seen once, seen twice (ambiguous: the page may have sent it twice), not seen (G4-12)', () => {
    const url = 'https://fxg.jinritemai.com/stock/update?x=1';
    const event = (extra = {}) => ({ method: 'POST', url: `${url}&a_bogus=zz`, headerNames: ['content-type'], requestId: '1', ...extra });
    assert.equal(describeSigning([event()], url, 'POST').ambiguous, false);
    assert.equal(describeSigning([event(), event({ requestId: '2' })], url, 'POST').ambiguous, true);
    assert.equal(describeSigning([event(), event({ url: 'https://fxg.jinritemai.com/other?x=1&a_bogus=zz', requestId: '2' })], url, 'POST').ambiguous, false, 'another URL is another request');
    assert.equal(describeSigning([event(), event({ method: 'GET', requestId: '2' })], url, 'POST').ambiguous, false, 'another method is another request');
    assert.equal(describeSigning([], url, 'POST').observed, false);
});
