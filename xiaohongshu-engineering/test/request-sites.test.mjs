import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRequest, parseHeaders } from '../src/request.mjs';
import { getSite, isCaptchaUrl, isLoginUrl, isSiteUrl, pickTab, resolveRequestUrl, siteOrigins } from '../src/sites.mjs';

const ark = getSite('ark');

test('"ad:/" is the 乘风 base on ark', () => {
    assert.equal(resolveRequestUrl(ark, 'ad:/r2/ad/create').toString(), 'https://ark.xiaohongshu.com/api/edith/ad/r2/ad/create');
    assert.equal(resolveRequestUrl(ark, 'edith:/seller/info/v2').toString(), 'https://ark.xiaohongshu.com/api/edith/seller/info/v2');
    assert.throws(() => resolveRequestUrl(ark, 'nope:/x'), /unknown path prefix/);
    assert.throws(() => resolveRequestUrl(ark, 'https://evil.example/x'), /not an origin/);
    assert.throws(() => resolveRequestUrl(ark, 'api/x'), /must start with/);
});

test('a JSON body given as text goes out re-serialised, so the wire matches what is signed', () => {
    const r = buildRequest({ site: ark, path: 'ad:/x', method: 'POST', body: '{ "a" : 1 }' });
    assert.equal(r.body, '{"a":1}');
    assert.deepEqual(r.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
});

test('signing headers cannot be set by hand', () => {
    assert.throws(() => buildRequest({ site: ark, path: 'ad:/x', headers: parseHeaders(['X-s: forged']) }), /set by the signer/);
    assert.throws(() => buildRequest({ site: ark, path: 'ad:/x', headers: parseHeaders(['authorization: AT-x']) }), /set by the signer/);
});

test('a GET cannot carry a body; query values are appended', () => {
    assert.throws(() => buildRequest({ site: ark, path: 'ad:/x', method: 'GET', body: {} }), /cannot carry a body/);
    const r = buildRequest({ site: ark, path: 'ad:/x', query: { a: 1, b: [1, 2] } });
    assert.equal(r.url, 'https://ark.xiaohongshu.com/api/edith/ad/x?a=1&b=%5B1%2C2%5D');
});

test('login and captcha pages', () => {
    assert.equal(isLoginUrl('https://ark.xiaohongshu.com/login?redirectPath=x'), true);
    assert.equal(isLoginUrl('https://ark.xiaohongshu.com/support-login'), true);
    assert.equal(isLoginUrl('https://customer.xiaohongshu.com/login?service=x'), true);
    assert.equal(isLoginUrl('https://ark.xiaohongshu.com/app-ad/ad/new-customer-trial/create'), false);
    assert.equal(isLoginUrl('https://ark.xiaohongshu.com/api/edith/open/seller/login'), false, 'an API path is not a login page');
    assert.equal(isCaptchaUrl('https://www.xiaohongshu.com/web-login/captcha?redirectPath=x'), true);
    assert.equal(isLoginUrl('https://www.xiaohongshu.com/website-login/captcha?x=1'), false);
});

test('pickTab takes an on-site tab and keeps a login tab apart', () => {
    const pages = [
        { url: 'https://ark.xiaohongshu.com/login' },
        { url: 'https://www.xiaohongshu.com/explore' },
        { url: 'https://ark.xiaohongshu.com/app-ad/ad/manage' },
    ];
    const { ready, login } = pickTab(pages, ark);
    assert.equal(ready.url, 'https://ark.xiaohongshu.com/app-ad/ad/manage');
    assert.equal(login.url, 'https://ark.xiaohongshu.com/login');
});

test('pickTab: the login page on its own host is the login tab of a site that needs a login — and only that host\'s, so another site\'s /login is never taken for it', () => {
    const asLogin = pickTab([{ url: 'https://customer.xiaohongshu.com/login?redirectPath=%2F' }], ark);
    assert.deepEqual([asLogin.ready, asLogin.login?.url], [null, 'https://customer.xiaohongshu.com/login?redirectPath=%2F']);
    // a tab on the site wins as `ready`; the login tab is still reported beside it
    const both = pickTab([{ url: 'https://customer.xiaohongshu.com/login' }, { url: 'https://ark.xiaohongshu.com/app-order/order/query' }], ark);
    assert.deepEqual([both.ready.url, both.login.url], ['https://ark.xiaohongshu.com/app-order/order/query', 'https://customer.xiaohongshu.com/login']);
    // other sites' login pages and other pages of that host are not it
    for (const url of ['https://github.com/login', 'https://www.xiaohongshu.com/login', 'https://customer.xiaohongshu.com/', 'https://evil-customer.xiaohongshu.com.example/login']) {
        assert.deepEqual(pickTab([{ url }], ark), { ready: null, login: null }, url);
    }
    // a site that needs no login never has a login tab on another host
    assert.equal(pickTab([{ url: 'https://customer.xiaohongshu.com/login' }], { ...ark, needsLogin: false }).login, null);
});

test('a path can never name another host: "//host", "///host", a backslash and a tab (the URL parser turns them into "//host") are refused, and the covered origins are the site\'s own', () => {
    for (const p of ['//other.example/x', '///other.example/x', '/\\other.example/x', '/\t/other.example/x', '/\n/other.example/x', '//other.example\\@ark.xiaohongshu.com/x']) {
        assert.throws(() => resolveRequestUrl(ark, p), (e) => e.code === 'USAGE', JSON.stringify(p));
    }
    // a prefix path with "//" after it stays a path of the site (the prefix's base comes first)
    assert.equal(resolveRequestUrl(ark, 'ad://other.example/x').origin, 'https://ark.xiaohongshu.com');
    // what the same site's own paths still resolve to
    assert.equal(resolveRequestUrl(ark, '/api/edith/x?a=1').origin, 'https://ark.xiaohongshu.com');
    assert.equal(resolveRequestUrl(ark, 'https://ark.xiaohongshu.com/api/edith/x').origin, 'https://ark.xiaohongshu.com');
    assert.deepEqual([...siteOrigins()], ['https://ark.xiaohongshu.com']);
    assert.equal(isSiteUrl('https://ark.xiaohongshu.com/api/edith/x'), true);
    for (const u of ['https://other.example/api/edith/x', 'http://ark.xiaohongshu.com/api/edith/x', 'https://ark.xiaohongshu.com.evil.example/x', '/api/edith/x', '', undefined, null]) assert.equal(isSiteUrl(u), false, String(u));
});

test('an empty path is a usage error of its own, and a backslash or control character is refused even where the path would stay on the site', () => {
    for (const p of ['', '   ']) assert.throws(() => resolveRequestUrl(ark, p), (e) => e.code === 'USAGE' && /--path is required/.test(e.message), JSON.stringify(p));
    for (const p of ['/api/edith/a\\b', '/api/edith/a\tb', '/api/edith/a\nb', '/api/edith/a\u0000b', '/api/edith/a\u007fb']) {
        assert.throws(() => resolveRequestUrl(ark, p), (e) => e.code === 'USAGE' && /backslash or a control character/.test(e.message), JSON.stringify(p));
    }
});

