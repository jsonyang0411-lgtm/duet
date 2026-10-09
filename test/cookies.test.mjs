import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CookieJar, cookieRecord, domainMatches, parseSetCookie, pathMatches } from '../src/cookies.mjs';

// Every cookie value here is made up.
const NOW = Date.parse('2026-09-29T00:00:00Z');
const jar = (cookies) => new CookieJar(cookies, { now: () => NOW });
const c = (name, value, domain, extra = {}) => ({ name, value, domain, ...extra });

test('a domain cookie reaches its subdomains, a look-alike domain never does', () => {
    const dom = cookieRecord(c('a', '1', '.jinritemai.com'));
    assert.equal(domainMatches('fxg.jinritemai.com', dom), true);
    assert.equal(domainMatches('jinritemai.com', dom), true);
    assert.equal(domainMatches('notjinritemai.com', dom), false);
    assert.equal(domainMatches('jinritemai.com.evil.example', dom), false);
    assert.equal(domainMatches('evil-jinritemai.com', dom), false);
});

test('a host-only cookie goes to exactly its host, and an IP host is matched exactly', () => {
    const host = cookieRecord(c('a', '1', 'fxg.jinritemai.com'));
    assert.equal(host.hostOnly, true);
    assert.equal(domainMatches('fxg.jinritemai.com', host), true);
    assert.equal(domainMatches('compass.jinritemai.com', host), false);
    assert.equal(domainMatches('x.fxg.jinritemai.com', host), false);
    const dom = cookieRecord(c('a', '1', '.4.5'));
    assert.equal(domainMatches('10.20.4.5', dom), false, 'a domain cookie never suffix-matches an IP address');
});

test('path matching follows RFC 6265', () => {
    assert.equal(pathMatches('/a/b', '/a'), true);
    assert.equal(pathMatches('/a', '/a'), true);
    assert.equal(pathMatches('/a/', '/a'), true);
    assert.equal(pathMatches('/ab', '/a'), false);
    assert.equal(pathMatches('/a', '/a/'), false);
    assert.equal(pathMatches('/anything', '/'), true);
});

test('the Cookie header lists only what applies: domain, path, https-only, expiry; longer paths first', () => {
    const j = jar([
        c('root', 'r', '.jinritemai.com'),
        c('host', 'h', 'fxg.jinritemai.com', { path: '/product' }),
        c('deep', 'd', '.jinritemai.com', { path: '/product/tproduct' }),
        c('other', 'o', 'compass.jinritemai.com'),
        c('lookalike', 'l', '.notjinritemai.com'),
        c('secure', 's', '.jinritemai.com', { secure: true }),
        c('gone', 'g', '.jinritemai.com', { expires: NOW / 1000 - 10 }),
        c('later', 'x', '.jinritemai.com', { expires: NOW / 1000 + 3600 }),
    ]);
    assert.equal(j.header('https://fxg.jinritemai.com/product/tproduct/list'), 'deep=d; host=h; root=r; secure=s; later=x');
    assert.equal(j.header('https://fxg.jinritemai.com/api/order'), 'root=r; secure=s; later=x');
    assert.equal(j.header('http://fxg.jinritemai.com/api/order'), 'root=r; later=x', 'a Secure cookie is not sent over plain http');
    assert.equal(j.header('https://example.com/'), null);
    // The host-only cookie of another host and the look-alike domain are absent; equal paths keep insertion order.
    assert.deepEqual(j.namesFor('https://compass.jinritemai.com/x'), ['root', 'other', 'secure', 'later']);
});

test('Set-Cookie: stored with the host as domain unless Domain is given; Domain must cover the host', () => {
    const own = parseSetCookie('sid=abc; Path=/; HttpOnly; Secure; SameSite=Lax', 'https://fxg.jinritemai.com/x/y', NOW / 1000);
    assert.deepEqual({ ...own.cookie, value: undefined }, {
        name: 'sid', value: undefined, domain: 'fxg.jinritemai.com', path: '/', hostOnly: true, secure: true, httpOnly: true, sameSite: 'Lax', expires: null,
    });
    const dom = parseSetCookie('t=1; Domain=.jinritemai.com', 'https://fxg.jinritemai.com/', NOW / 1000);
    assert.equal(dom.cookie.hostOnly, false);
    assert.equal(dom.cookie.domain, 'jinritemai.com');
    assert.equal(dom.cookie.path, '/', 'default-path of "/" is "/"');
    const nested = parseSetCookie('t=1', 'https://fxg.jinritemai.com/a/b/c', NOW / 1000);
    assert.equal(nested.cookie.path, '/a/b', 'default-path is the directory of the request path');
    assert.match(parseSetCookie('t=1; Domain=evil.example', 'https://fxg.jinritemai.com/', NOW / 1000).rejected, /does not cover/);
    assert.match(parseSetCookie('t=1; Domain=com', 'https://fxg.jinritemai.com/', NOW / 1000).rejected, /single label/);
    assert.match(parseSetCookie('t=1; Secure', 'http://fxg.jinritemai.com/', NOW / 1000).rejected, /plain http/);
    assert.match(parseSetCookie('__Host-t=1; Secure; Path=/x', 'https://fxg.jinritemai.com/', NOW / 1000).rejected, /__Host-/);
    assert.match(parseSetCookie('novalue', 'https://fxg.jinritemai.com/', NOW / 1000).rejected, /name=value/);
});

test('Max-Age beats Expires; a Max-Age that is not a number is ignored like a browser does', () => {
    const t = NOW / 1000;
    const a = parseSetCookie('a=1; Max-Age=60; Expires=Thu, 01 Jan 1970 00:00:01 GMT', 'https://x.example/', t);
    assert.equal(a.cookie.expires, t + 60);
    const b = parseSetCookie('b=1; Max-Age=abc', 'https://x.example/', t);
    assert.equal(b.cookie.expires, null, 'kept as a session cookie');
    const d = parseSetCookie('d=1; Expires=Thu, 01 Jan 1970 00:00:01 GMT', 'https://x.example/', t);
    assert.ok(d.cookie.expires <= t, 'a date in the past is a deletion');
});

test('the jar follows the server: replace by name+domain+path, delete on Max-Age=0, several headers at once', () => {
    const j = jar([c('sid', 'old', 'fxg.jinritemai.com'), c('keep', 'k', 'fxg.jinritemai.com'), c('scoped', 's', 'fxg.jinritemai.com', { path: '/x' })]);
    const url = 'https://fxg.jinritemai.com/product/list';
    const counts = j.store([
        'sid=new; Path=/',
        'keep=; Path=/; Max-Age=0',
        'scoped=t; Path=/x/y',
        'evil=1; Domain=evil.example',
    ], url);
    assert.deepEqual(counts, { stored: 2, deleted: 1, rejected: 1 });
    assert.equal(j.header(url), 'sid=new');
    assert.equal(j.header('https://fxg.jinritemai.com/x/y/z'), 'scoped=t; scoped=s; sid=new', 'same name on two paths coexist, the longer path first');
    assert.equal(j.size, 3);
});

test('the jar never exposes values through its listing helpers', () => {
    const j = jar([c('sid', 'TOPSECRET', '.jinritemai.com')]);
    assert.deepEqual(j.namesFor('https://fxg.jinritemai.com/'), ['sid']);
    assert.ok(!JSON.stringify(j.namesFor('https://fxg.jinritemai.com/')).includes('TOPSECRET'));
});
