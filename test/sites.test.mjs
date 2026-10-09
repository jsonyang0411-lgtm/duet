import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SITES, getSite, isLoginUrl, logoutPage, pathOnly, pickTab, readyTabs, tabSummary } from '../src/sites.mjs';

test('login pages are recognised by path and by single-sign-on host', () => {
    assert.equal(isLoginUrl('https://compass.jinritemai.com/login?btm_ppre=a'), true);
    assert.equal(isLoginUrl('https://fxg.jinritemai.com/login/common'), true);
    assert.equal(isLoginUrl('https://doudian-sso.jinritemai.com/passport/sso/x'), true);
    assert.equal(isLoginUrl('https://fxg-sso.jinritemai.com/x'), true);
    assert.equal(isLoginUrl('https://compass.jinritemai.com/shop/chance/product-rank'), false);
    assert.equal(isLoginUrl('https://compass.jinritemai.com/ecomauth/loginv1/sso_mode?x=1'), false);
    assert.equal(isLoginUrl('https://buyin.jinritemai.com/mpa/account/login'), true);
    assert.equal(isLoginUrl('https://example.com/login.html'), true);
    assert.equal(isLoginUrl('not a url'), false);
});

test('a tab on the origin is picked; a login tab is reported separately', () => {
    const pages = [
        { id: 'a', url: 'https://compass.jinritemai.com/login?x=1' },
        { id: 'b', url: 'https://one.alimama.com/index.html' },
        { id: 'c', url: 'https://compass.jinritemai.com/shop' },
    ];
    const { ready, login } = pickTab(pages, SITES.compass);
    assert.equal(ready.id, 'c');
    assert.equal(login.id, 'a');
    assert.deepEqual(pickTab(pages, SITES.fxg), { ready: null, login: null });
});

test('queries never leave pathOnly', () => {
    assert.equal(pathOnly('https://qianchuan.jinritemai.com/promotion?aavid=123'), 'https://qianchuan.jinritemai.com/promotion');
});

test('logout pages are matched by site and path, queries ignored', () => {
    assert.equal(logoutPage('fxg', 'https://fxg.jinritemai.com/ffa/govern-order-report/order_entry?x=1').label, '订单报备');
    assert.equal(logoutPage('fxg', 'https://fxg.jinritemai.com/ffa/g/list'), null);
    assert.equal(logoutPage('compass', 'https://fxg.jinritemai.com/ffa/govern-order-report/order_entry'), null);
});

test('unknown sites are a usage error', () => {
    assert.throws(() => getSite('taobao'), /unknown site/);
});

test('readyTabs lists every usable tab of the site in the browser\'s order, and tabSummary counts them — and, where the URL names the account, the accounts — never a value (G4-02)', () => {
    const q = 'https://qianchuan.jinritemai.com';
    const pages = [
        { id: 'login', url: `${q}/login?aavid=1111` },
        { id: 'other', url: 'https://compass.jinritemai.com/shop?aavid=9999' },
        { id: 'a', url: `${q}/uni-prom/list?aavid=1111` },
        { id: 'b', url: `${q}/tools/rules?aavid=2222&x=1` },
        { id: 'c', url: `${q}/home?aavid=1111` },
        { id: 'd', url: `${q}/home` },
        { id: 'e', url: 'not a url' },
    ];
    assert.deepEqual(readyTabs(pages, SITES.qianchuan).map((p) => p.id), ['a', 'b', 'c', 'd'], 'the login tab, another origin and a broken URL are not candidates');
    assert.equal(pickTab(pages, SITES.qianchuan).ready.id, 'a', 'pickTab still takes the first');
    assert.deepEqual(tabSummary(readyTabs(pages, SITES.qianchuan), SITES.qianchuan), { candidates: 4, accounts: 2 }, 'a tab with no aavid is no account');
    assert.deepEqual(tabSummary(readyTabs(pages.slice(2, 3), SITES.qianchuan), SITES.qianchuan), { candidates: 1, accounts: 1 });
    assert.deepEqual(tabSummary([], SITES.qianchuan), { candidates: 0, accounts: 0 });
    // other sites keep their account in the login, not in the URL: only the tabs are counted
    const fxg = [{ id: 'x', url: 'https://fxg.jinritemai.com/ffa?aavid=1' }, { id: 'y', url: 'https://fxg.jinritemai.com/ffa/g' }];
    assert.deepEqual(tabSummary(readyTabs(fxg, SITES.fxg), SITES.fxg), { candidates: 2, accounts: null });
    assert.doesNotMatch(JSON.stringify(tabSummary(readyTabs(pages, SITES.qianchuan), SITES.qianchuan)), /1111|2222/);
});

test('pickTab (G4-11): a tab on the site\'s own SSO host — where an expired session lands — is the login tab, not nothing; look-alike hosts, other schemes and ports are not the site\'s tabs', () => {
    const pages = [
        { id: 'sso', url: 'https://fxg-sso.jinritemai.com/login?x=1' },
        { id: 'doudian', url: 'https://doudian-sso.jinritemai.com/passport/sso/x' },
        { id: 'other', url: 'https://compass.jinritemai.com/shop' },
    ];
    assert.deepEqual(pickTab(pages, SITES.fxg), { ready: null, login: pages[0] }, 'a tab on fxg\'s SSO host is the login tab');
    assert.equal(pickTab(pages.slice(1), SITES.fxg).login.id, 'doudian');
    // a ready tab next to it is still the one to use; the login tab is reported beside it
    const both = pickTab([...pages, { id: 'ready', url: 'https://fxg.jinritemai.com/ffa/g/list' }], SITES.fxg);
    assert.equal(both.ready.id, 'ready');
    assert.equal(both.login.id, 'sso');
    // another site\'s SSO host is not this site\'s login (none is known for compass: nothing changes for it)
    assert.deepEqual(pickTab(pages, SITES.compass), { ready: pages[2], login: null });
    // the origin is compared whole: a look-alike host, another scheme or port is not the site's tab
    const lookalikes = ['https://fxg.jinritemai.com.other.example/x', 'http://fxg.jinritemai.com/x', 'https://fxg.jinritemai.com:8443/x', 'https://xfxg.jinritemai.com/x', 'https://fxg-jinritemai.com/x', 'https://fxg.jinritemai.com@evil.example/x'];
    assert.deepEqual(pickTab(lookalikes.map((url, i) => ({ id: String(i), url })), SITES.fxg), { ready: null, login: null });
    assert.deepEqual(readyTabs(lookalikes.map((url, i) => ({ id: String(i), url })), SITES.fxg), []);
    // passport hosts are login hosts whatever the site
    assert.equal(isLoginUrl('https://passport.jinritemai.com/x'), true);
    assert.equal(isLoginUrl('https://mypassport.jinritemai.com/x'), false);
    assert.equal(isLoginUrl('https://sso.jinritemai.com/x'), true);
    assert.equal(isLoginUrl('https://fxg.jinritemai.com/ssox/list'), false);
});
