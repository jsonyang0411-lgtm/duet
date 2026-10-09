import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildSignedPost, qcAuthHeaders, randomKey } from '../src/commands/qianchuan/create-signing.mjs';

// The per-request signature of the 千川 request layer (index~69.b64ad3b6.js @47414): qc-auth = md5(upper([key, [body, METHOD, path, date].join("M#N"), key].join("X&Y"))).
// The algorithm was reproduced against a POST the page itself made (a boolean check on a captured request, recorded in create-signing.mjs); these tests pin it
// with made-up values and check that the request the command builds signs exactly the bytes it sends.

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const SIGNED = (key, body, method, path, date) => md5([key, [body, method, path, date].join('M#N'), key].join('X&Y').toUpperCase());

test('qcAuthHeaders signs the documented string: the key twice around body, method, path and date joined by M#N, joined by X&Y, upper-cased, md5 in lower-case hex', () => {
    const h = qcAuthHeaders({ method: 'POST', path: '/ad/api/x/create', bodyText: '{"a":"b","n":1}', now: 1780000000123, key: 'k3y9zz01' });
    assert.deepEqual(Object.keys(h), ['qc-date', 'qc-key', 'qc-auth']);
    assert.equal(h['qc-date'], '1780000000123');
    assert.equal(h['qc-key'], 'k3y9zz01');
    assert.match(h['qc-auth'], /^[0-9a-f]{32}$/);
    assert.equal(h['qc-auth'], SIGNED('k3y9zz01', '{"a":"b","n":1}', 'POST', '/ad/api/x/create', '1780000000123'));
    // a fixed vector (computed once from the string above), so a change of the construction is a red test
    assert.equal(h['qc-auth'], md5('K3Y9ZZ01X&Y{"A":"B","N":1}M#NPOSTM#N/AD/API/X/CREATEM#N1780000000123X&YK3Y9ZZ01'));
});

test('every part of the signed text matters: another body byte, method, path, date or key gives another signature', () => {
    const base = { method: 'POST', path: '/p/a', bodyText: '{"a":1}', now: 1780000000000, key: 'abcd1234' };
    const sig = (over = {}) => qcAuthHeaders({ ...base, ...over })['qc-auth'];
    const all = new Set([sig(), sig({ bodyText: '{"a":2}' }), sig({ bodyText: '{"a": 1}' }), sig({ method: 'GET' }), sig({ path: '/p/b' }), sig({ now: 1780000000001 }), sig({ key: 'abcd1235' })]);
    assert.equal(all.size, 7);
    assert.equal(sig({ method: 'post' }), sig(), 'the method is upper-cased');
});

test('qcAuthHeaders refuses what the page could not have produced: a path with a query, a body that is not text, a key that is not 8 of [0-9a-z], a date that is not whole milliseconds', () => {
    const ok = { path: '/p', bodyText: '{}', now: 1, key: 'abcd1234' };
    assert.throws(() => qcAuthHeaders({ ...ok, path: '/p?x=1' }), /without a query/);
    assert.throws(() => qcAuthHeaders({ ...ok, path: '' }), /without a query/);
    assert.throws(() => qcAuthHeaders({ ...ok, bodyText: { a: 1 } }), /JSON text/);
    assert.throws(() => qcAuthHeaders({ ...ok, bodyText: undefined }), /JSON text/);
    for (const key of ['ABCD1234', 'abcd123', 'abcd12345', 'abcd-234', '']) assert.throws(() => qcAuthHeaders({ ...ok, key }), /8 characters/, key);
    for (const now of [1.5, -1, NaN, '1780000000000', Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => qcAuthHeaders({ ...ok, now }), /whole number/, String(now));
});

test('randomKey is 8 characters of [0-9a-z], like Math.random().toString(36).substr(2, 8); a short draw is padded', () => {
    for (let i = 0; i < 200; i += 1) assert.match(randomKey(), /^[0-9a-z]{8}$/);
    assert.equal((0.5).toString(36).slice(2, 10), 'i', 'the draw 0.5 has one digit in base 36');
    assert.equal(randomKey(() => 0.5), 'iiiiiiii', 'a short draw is padded with further draws');
    assert.equal(randomKey(() => 0.123456789012345), (0.123456789012345).toString(36).slice(2, 10));
    assert.equal(new Set(Array.from({ length: 50 }, () => randomKey())).size > 45, true, 'draws differ');
});

test('buildSignedPost: query aavid + gfversion, the JSON string is the body and is what is signed, Content-Type application/json, the three signature headers, no other header', () => {
    const body = { aavid: '9300000000000001', orderName: '测试', deliveryCmds: [{ a: 1 }] };
    const r = buildSignedPost({ aavid: '9300000000000001', gfversion: '1.0.0.1' }, '/ad/api/creation/v1/ad/create', body, { now: 1780000000000, key: 'abcd1234' });
    assert.equal(r.method, 'POST');
    const url = new URL(r.url);
    assert.equal(url.origin, 'https://qianchuan.jinritemai.com');
    assert.equal(url.pathname, '/ad/api/creation/v1/ad/create');
    assert.deepEqual(Object.fromEntries(url.searchParams), { aavid: '9300000000000001', gfversion: '1.0.0.1' });
    assert.equal(r.body, JSON.stringify(body));
    assert.equal(r.bodyType, 'json');
    const headers = Object.fromEntries(r.headers);
    assert.deepEqual(r.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth'], 'no header the page\'s layer does not set, and no duplicate Content-Type');
    assert.equal(headers['Content-Type'], 'application/json', 'axios\' default, without a charset');
    assert.equal(headers['qc-auth'], SIGNED('abcd1234', r.body, 'POST', '/ad/api/creation/v1/ad/create', '1780000000000'));
    // without a gfversion (no page probe) only the account is in the query
    const bare = buildSignedPost({ aavid: '9300000000000001', gfversion: null }, '/p', { a: 1 });
    assert.deepEqual([...new URL(bare.url).searchParams.keys()], ['aavid']);
});

test('the signature is over the JSON text that is sent: a body with non-ASCII text and a key order is signed byte for byte', () => {
    const body = { z: 1, a: '中文', n: [1, 2] };
    const r = buildSignedPost({ aavid: '9300000000000001', gfversion: '1' }, '/ad/api/x', body, { now: 1780000000000, key: 'abcd1234' });
    const auth = Object.fromEntries(r.headers)['qc-auth'];
    assert.equal(r.body, '{"z":1,"a":"中文","n":[1,2]}');
    assert.equal(auth, SIGNED('abcd1234', '{"z":1,"a":"中文","n":[1,2]}', 'POST', '/ad/api/x', '1780000000000'));
    const reordered = buildSignedPost({ aavid: '9300000000000001', gfversion: '1' }, '/ad/api/x', { a: '中文', z: 1, n: [1, 2] }, { now: 1780000000000, key: 'abcd1234' });
    assert.notEqual(Object.fromEntries(reordered.headers)['qc-auth'], auth, 'another key order is another text, so another signature');
});

test('X-CSRFToken: sent (last) only when the account context carries csrf — the page copies the csrftoken cookie into it; never enumerable data, never in the URL or the body, never for an empty value', () => {
    const plain = { aavid: '9300000000000001', gfversion: '1.0.0.1' };
    const hidden = Object.defineProperty({ ...plain }, 'csrf', { value: 'ceshi-csrf-value', enumerable: false });
    const shown = { ...plain, csrf: 'ceshi-csrf-value' };
    const opts = { now: 1780000000000, key: 'abcd1234' };
    const without = buildSignedPost(plain, '/ad/api/x', { a: 1 }, opts);
    assert.deepEqual(without.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth'], 'no csrf on the account: the header is not sent');
    for (const account of [hidden, shown]) {
        const r = buildSignedPost(account, '/ad/api/x', { a: 1 }, opts);
        assert.deepEqual(r.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', 'X-CSRFToken']);
        assert.equal(Object.fromEntries(r.headers)['X-CSRFToken'], 'ceshi-csrf-value');
        assert.doesNotMatch(r.url + r.body, /ceshi-csrf-value/, 'not in the query, not in the body');
        assert.equal(Object.fromEntries(r.headers)['qc-auth'], Object.fromEntries(without.headers)['qc-auth'], 'the signature does not cover headers');
    }
    for (const csrf of ['', undefined, null, 5, {}]) assert.equal(buildSignedPost({ ...plain, csrf }, '/ad/api/x', { a: 1 }, opts).headers.length, 4, `csrf ${JSON.stringify(csrf)} is not a token`);
    assert.doesNotMatch(JSON.stringify(hidden), /ceshi-csrf-value/, 'a non-enumerable csrf is in no JSON of the account');
});
