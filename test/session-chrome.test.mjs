import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readChromeSession } from '../src/session-chrome.mjs';
import { SITES } from '../src/sites.mjs';

// A stand-in for the debugging port. It records every CDP method asked, so the test can say what was NOT asked.
function fakeCdp({ pages, cookies = [], context = { aavid: '5550001', gfversion: '1.2.3.4' }, ua = 'UA-TEST/1' }) {
    const asked = [];
    return {
        asked,
        listPages: async () => pages,
        browserInfo: async () => ({ Browser: 'Chrome/153.0.0.0' }),
        CdpConnection: { open: async () => ({ send: async (method, params) => { asked.push({ method, params }); return { cookies }; }, close() {} }) },
        evaluate: async (conn, expr) => (expr === 'navigator.userAgent' ? ua : context),
    };
}

const tab = (url) => ({ id: 't1', type: 'page', url, webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/t1' });
const cdpCookie = (name, value, domain, extra = {}) => ({ name, value, domain, path: '/', expires: -1, session: true, secure: true, httpOnly: true, sameSite: 'Lax', ...extra });
const NOW = Date.parse('2026-09-29T02:00:00Z');

test('only the site\'s own URLs are asked for cookies: no browser-wide cookie call is ever made', async () => {
    const cdp = fakeCdp({
        pages: [tab('https://fxg.jinritemai.com/ffa/mshop/homepage/index?x=1#frag'), tab('https://compass.jinritemai.com/shop')],
        cookies: [cdpCookie('sid', 'FAKE-1', '.jinritemai.com'), cdpCookie('t', 'FAKE-2', 'fxg.jinritemai.com', { expires: 1_790_000_000, session: false })],
    });
    const { entry, tab: seen } = await readChromeSession(SITES.fxg, { endpoint: 'http://127.0.0.1:1', now: () => NOW, cdp });
    assert.deepEqual(cdp.asked, [{ method: 'Network.getCookies', params: { urls: ['https://fxg.jinritemai.com/', 'https://fxg.jinritemai.com/ffa/mshop/homepage/index?x=1'] } }]);
    assert.equal(seen, 'https://fxg.jinritemai.com/ffa/mshop/homepage/index');
    assert.equal(entry.source, 'chrome-cdp');
    assert.equal(entry.exportedAt, '2026-09-29T02:00:00.000Z');
    assert.equal(entry.browser, 'Chrome/153.0.0.0');
    assert.equal(entry.userAgent, 'UA-TEST/1');
    assert.deepEqual(entry.context, {}, 'only 千川 has a page context');
    assert.deepEqual(entry.cookies.map((c) => [c.name, c.domain, c.hostOnly, c.expires]), [['sid', 'jinritemai.com', false, null], ['t', 'fxg.jinritemai.com', true, 1_790_000_000]]);
});

test('千川 takes its account and front-end version from the page, and only in a safe form', async () => {
    const pages = [tab('https://qianchuan.jinritemai.com/uni-prom?aavid=5550001')];
    const good = await readChromeSession(SITES.qianchuan, { endpoint: 'x', cdp: fakeCdp({ pages, cookies: [cdpCookie('sid', 'FAKE', '.jinritemai.com')] }) });
    assert.deepEqual(good.entry.context, { aavid: '5550001', gfversion: '1.2.3.4' });
    const odd = await readChromeSession(SITES.qianchuan, { endpoint: 'x', cdp: fakeCdp({ pages, cookies: [cdpCookie('sid', 'FAKE', '.jinritemai.com')], context: { aavid: '12; DROP', gfversion: null } }) });
    assert.deepEqual(odd.entry.context, {});
});

test('no tab, a tab on a login page, and a tab with no cookies are each named, and nothing is opened', async () => {
    const none = fakeCdp({ pages: [tab('https://compass.jinritemai.com/shop')] });
    await assert.rejects(readChromeSession(SITES.fxg, { endpoint: 'x', cdp: none }), (err) => err.code === 'NO_SITE_TAB' && err.exitCode === 1);
    assert.deepEqual(none.asked, []);
    const login = fakeCdp({ pages: [tab('https://fxg.jinritemai.com/login/common')] });
    await assert.rejects(readChromeSession(SITES.fxg, { endpoint: 'x', cdp: login }), (err) => err.code === 'NOT_LOGGED_IN' && err.exitCode === 77);
    assert.deepEqual(login.asked, []);
    const bare = fakeCdp({ pages: [tab('https://fxg.jinritemai.com/ffa/x')], cookies: [] });
    await assert.rejects(readChromeSession(SITES.fxg, { endpoint: 'x', cdp: bare }), (err) => err.code === 'NOT_LOGGED_IN' && /holds no cookie/.test(err.message));
});
