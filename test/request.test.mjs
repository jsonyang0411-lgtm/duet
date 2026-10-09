import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRequest, parseHeaders, parseJsonOption } from '../src/request.mjs';
import { SITES, resolveRequestUrl } from '../src/sites.mjs';

test('a bare path goes to the site origin and query objects are JSON-encoded', () => {
    const r = buildRequest({ site: SITES.compass, path: '/business_api/x?a=1', query: { b: 2, c: { d: 1 }, e: 'z' } });
    const u = new URL(r.url);
    assert.equal(u.origin, 'https://compass.jinritemai.com');
    assert.equal(u.searchParams.get('a'), '1');
    assert.equal(u.searchParams.get('b'), '2');
    assert.equal(u.searchParams.get('c'), '{"d":1}');
    assert.equal(r.method, 'GET');
    assert.equal(r.body, null);
    assert.deepEqual(r.sentQueryKeys, ['a', 'b', 'c', 'e']);
});

test('an absolute URL must be on an origin the site page calls', () => {
    const ok = buildRequest({ site: SITES.haohuo, path: 'https://ec.snssdk.com/product/getstock', query: { id: '1' } });
    assert.equal(new URL(ok.url).origin, 'https://ec.snssdk.com');
    assert.throws(() => buildRequest({ site: SITES.compass, path: 'https://fxg.jinritemai.com/x' }), /not an origin the compass page calls/);
    assert.throws(() => buildRequest({ site: SITES.compass, path: 'business_api/x' }), /must start with/);
});

test('json and form bodies get their content type unless one was given', () => {
    const j = buildRequest({ site: SITES.qianchuan, path: '/ad/x', method: 'POST', body: { a: 1 } });
    assert.equal(j.body, '{"a":1}');
    assert.deepEqual(j.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    const f = buildRequest({ site: SITES.haohuo, path: '/aweme/v2/shop/promotion/pack/h5/', method: 'POST', bodyType: 'form', body: { promotion_ids: '3', ui_params: { a: 1 } } });
    assert.equal(f.body, 'promotion_ids=3&ui_params=%7B%22a%22%3A1%7D');
    assert.equal(f.headers[0][1], 'application/x-www-form-urlencoded;charset=UTF-8');
    const own = buildRequest({ site: SITES.qianchuan, path: '/ad/x', method: 'POST', body: { a: 1 }, headers: [['content-type', 'text/plain']] });
    assert.deepEqual(own.headers, [['content-type', 'text/plain']]);
});

test('a GET cannot carry a body, and unknown methods and body types are refused', () => {
    assert.throws(() => buildRequest({ site: SITES.fxg, path: '/x', method: 'GET', body: { a: 1 } }), /cannot carry a body/);
    assert.throws(() => buildRequest({ site: SITES.fxg, path: '/x', method: 'TRACE' }), /unsupported method/);
    assert.throws(() => buildRequest({ site: SITES.fxg, path: '/x', method: 'POST', body: {}, bodyType: 'xml' }), /--body-type/);
});

test('headers parse as "Name: value" and keep colons in the value', () => {
    assert.deepEqual(parseHeaders(['X-A: 1', 'X-B: a:b']), [['X-A', '1'], ['X-B', 'a:b']]);
    assert.throws(() => parseHeaders(['nocolon']), /Name: value/);
});

test('parseJsonOption: a whole number JSON would change is refused, naming the option; what is exact, or not a whole number, or text, is not', () => {
    for (const text of ['{"a":7290000000000000001}', '[7290000000000000001]', '{"a":{"b":[1,{"c":-7290000000000000001}]}}', '9007199254740993']) {
        assert.throws(() => parseJsonOption('body', text), (err) => err.exitCode === 2 && /--body holds a whole number that JSON would round to another number/.test(err.message), text);
    }
    assert.throws(() => parseJsonOption('query', '{"id":9223372036854775807}'), /--query holds a whole number/);
    assert.throws(() => parseJsonOption('body-file', '[123456789012345678901234567890]'), /--body-file holds a whole number/);
    assert.deepEqual(parseJsonOption('body', '{"a":"7290000000000000001","b":9300000000000002,"c":9007199254740991,"d":1.5,"e":1e21,"f":-3,"g":0,"h":12345678.5,"i":null,"j":true}'),
        { a: '7290000000000000001', b: 9300000000000002, c: 9007199254740991, d: 1.5, e: 1e21, f: -3, g: 0, h: 12345678.5, i: null, j: true });
    assert.equal(parseJsonOption('body', undefined), undefined);
    assert.throws(() => parseJsonOption('body', '{'), /--body is not valid JSON/);
    assert.deepEqual(parseJsonOption('body', '"7290000000000000001"'), '7290000000000000001');
    assert.doesNotThrow(() => parseJsonOption('body', '-0'), 'minus zero is zero, not a rounded number');
    // a number too large to be a number at all would be sent as null
    for (const text of ['{"a":1e999}', `{"a":${'9'.repeat(400)}}`]) assert.throws(() => parseJsonOption('body', text), (err) => err.exitCode === 2 && /holds a number too large to be a number/.test(err.message), text.slice(0, 12));
});

test('parseJsonOption (G4-08): a number whose text JSON would not send as typed is refused — a 19-digit id written with a fraction or an exponent, more digits than a double keeps, a huge integer that would go out in exponent form — and the spellings that are the same number are left alone', () => {
    const refused = [
        ['an id written with a fraction', '{"id":7290000000000000001.0}', /holds a number that JSON cannot carry as typed/],
        ['an id written with an exponent', '{"id":7.290000000000000001e18}', /holds a number that JSON cannot carry as typed/],
        ['a long decimal', '{"a":0.1234567890123456789}', /holds a number that JSON cannot carry as typed/],
        ['a 17-digit decimal a double rounds to 1', '{"a":1.0000000000000001}', /holds a number that JSON cannot carry as typed/],
        ['a long decimal with an exponent', '{"a":12345678901234567890.5e2}', /holds a number that JSON cannot carry as typed/],
        ['a 22-digit integer a double holds exactly, which goes out as 1e+21', '{"id":1000000000000000000000}', /holds a whole number that JSON would send in exponent form/],
        ['the same in the query', '{"id":1000000000000000000000}', /holds a whole number that JSON would send in exponent form/],
        ['a negative one', '{"id":-7290000000000000001.0}', /holds a number that JSON cannot carry as typed/],
        ['in a list', '[[1,2,{"x":7290000000000000001.50}]]', /holds a number that JSON cannot carry as typed/],
    ];
    for (const [label, text, pattern] of refused) {
        assert.throws(() => parseJsonOption(label === 'the same in the query' ? 'query' : 'body', text), (err) => err.exitCode === 2 && pattern.test(err.message) && /as a string/.test(err.hint), label);
    }
    // the same number in another spelling is the same number: nothing changes that matters, nothing is refused
    for (const text of ['{"a":1.50}', '{"a":-0}', '{"a":-0.0}', '{"a":1e3}', '{"a":1E3}', '{"a":0.1}', '{"a":100}', '{"a":1.5e2}', '{"a":0.000001}', '{"a":0.0000001}', '{"a":1e-7}', '{"a":123456789.123456}', '{"a":1.7976931348623157e308}',
        '{"a":9007199254740991}', '{"a":1e21}', '{"a":10.000}', '{"a":0.5}', '{"a":3.14159}']) {
        assert.doesNotThrow(() => parseJsonOption('body', text), text);
    }
    // the values that get through are what a double says, as before
    assert.deepEqual(parseJsonOption('body', '{"a":1.50,"b":1e3,"c":-0.0}'), { a: 1.5, b: 1000, c: -0 });
});

test('resolveRequestUrl (G4-09): a path that starts with // or /\\ (or hides them in a tab) is another host, not a path on the site — refused; an absolute URL is held to the same origins', () => {
    const site = SITES.fxg;
    for (const path of ['//other.example/collect', '///other.example/collect', '/\\other.example/collect', '/\\/other.example/collect', '/\t/other.example/collect', '//fxg.jinritemai.com.other.example/x', '//user@other.example/x', '//other.example:8443/x']) {
        assert.throws(() => resolveRequestUrl(site, path), (err) => err.exitCode === 2 && /is not an origin the fxg page calls/.test(err.message), JSON.stringify(path));
        assert.throws(() => buildRequest({ site, path }), /is not an origin the fxg page calls/, `buildRequest ${JSON.stringify(path)}`);
    }
    // what is a path on the site stays one: double slashes inside it, in the query, encoded, and the site's own host in any spelling of a path
    for (const path of ['/a//b', '/a/b?next=//other.example/x', '/%2F%2Fother.example/x', '/x?u=https://other.example/', '/']) {
        assert.equal(resolveRequestUrl(site, path).origin, site.origin, path);
    }
    assert.equal(resolveRequestUrl(site, `${site.origin}/p?a=1`).href, `${site.origin}/p?a=1`);
    assert.equal(resolveRequestUrl(SITES.haohuo, 'https://ec.snssdk.com/x').origin, 'https://ec.snssdk.com');
    assert.throws(() => resolveRequestUrl(site, 'https://other.example/x'), /is not an origin the fxg page calls/);
    assert.throws(() => resolveRequestUrl(site, 'http://fxg.jinritemai.com/x'), /is not an origin the fxg page calls/, 'another scheme is another origin');
    assert.throws(() => resolveRequestUrl(site, ''), /--path is required/);
    assert.throws(() => resolveRequestUrl(site, 'x/y'), /must start with/);
});
