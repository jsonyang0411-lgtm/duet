import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ALGORITHM, amzDateOf, canonicalHeaders, canonicalQueryString, canonicalRequest, encodeRfc3986, sha256Hex, signV4, signingKey, stringToSign,
} from '../src/sigv4.mjs';

// AWS Signature Version 4, as the 千川 素材 uploader's VOD client signs ApplyUploadInner and CommitUploadInner (media-spec-A 3.5, saved page code C435 @14099-17930): service `vod`, region `cn`,
// the signed headers `x-amz-date;x-amz-security-token` (and `x-amz-content-sha256` when there is a body), `host` and `content-type` NOT signed.
//
// Where the expected values come from — none of them from the module under test:
//   * two signatures that AWS PUBLISHES: the `get-vanilla` case of the SigV4 test suite (5fa00fa3…) and the IAM ListUsers example of the AWS documentation (5d672d79…, signing key c4afb1cc…);
//   * everything else was derived with a from-scratch python3 implementation (hashlib, hmac, urllib.parse) that reproduces those two published signatures to the last digit; the credentials
//     in the VOD-shaped cases are made up and say so (AKFAKE…, FAKE-…).

const AWS_AK = 'AKIDEXAMPLE';
const AWS_SK = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY'; // the documentation's example secret, published by AWS
const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const AK = 'AKFAKEACCESSKEYID0001';
const SK = 'FAKE-SECRET-ACCESS-KEY-FOR-TESTS-ONLY';
const TOKEN = 'FAKE-SESSION-TOKEN-FOR-TESTS-ONLY';
const AMZ = '20261013T071530Z';

const APPLY_QUERY = [['Action', 'ApplyUploadInner'], ['Version', '2020-11-19'], ['SpaceName', 'ecom_markting'], ['FileType', 'video'], ['IsInner', 1], ['NeedFallback', true], ['FileSize', 1234567], ['s', 'k3j2h1g0f9d']];
const COMMIT_QUERY = [['Action', 'CommitUploadInner'], ['Version', '2020-11-19'], ['SpaceName', 'ecom_markting']];
const COMMIT_BODY = '{"SessionKey":"FAKE-SESSION-KEY-0001","Functions":[{"name":"GetMeta"},{"name":"Snapshot","input":{"SkipBlackDetect":true}}]}';
const COMMIT_BODY_SHA = 'cbd59b3f1cd4cc2be7dd879b1d7d8ae7a7d2265e79b5afdd02fe23bee45960bd';

test('sha256Hex: the digest of text (UTF-8) or bytes, as lower-case hex', () => {
    assert.equal(sha256Hex(''), EMPTY_SHA);
    assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    assert.equal(sha256Hex(Buffer.from('abc')), sha256Hex('abc'));
    assert.equal(sha256Hex(COMMIT_BODY), COMMIT_BODY_SHA);
    assert.equal(sha256Hex('视频'), sha256Hex(Buffer.from('视频', 'utf8')));
    assert.throws(() => sha256Hex(12), TypeError);
    assert.throws(() => sha256Hex(undefined), TypeError);
});

test('amzDateOf: ISO-8601 in UTC without separators or milliseconds, from a Date or a number of milliseconds', () => {
    assert.equal(amzDateOf(new Date('2026-10-13T07:15:30.123Z')), AMZ); // the known answer of media-spec-A 3.12
    assert.equal(amzDateOf(Date.UTC(2026, 9, 13, 7, 15, 30, 999)), AMZ);
    assert.equal(amzDateOf(Date.UTC(2015, 7, 30, 12, 36, 0)), '20150830T123600Z');
    assert.equal(amzDateOf(Date.UTC(2028, 1, 29, 23, 59, 59)), '20280229T235959Z', 'a leap day');
    assert.equal(amzDateOf(Date.UTC(2027, 0, 1, 0, 0, 0)), '20270101T000000Z', 'the first second of a year');
    assert.equal(amzDateOf(new Date('2026-10-13T00:00:00+08:00')), '20261012T160000Z', 'a time with an offset is converted to UTC');
    for (const bad of [NaN, 'now', null, undefined, new Date(NaN), {}]) assert.throws(() => amzDateOf(bad), TypeError);
});

/** The encoder of the SDK, written out as it is in the page code (C435 @7203): encodeURIComponent, then the leftovers through escape, then `*`. */
const sdkEncode = (e) => {
    try {
        return encodeURIComponent(e).replace(/[^A-Za-z0-9_.~\-%]+/g, escape).replace(/[*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    } catch {
        return '';
    }
};

test('encodeRfc3986: the encoding python3 gives (everything but A-Z a-z 0-9 - _ . ~ is percent-encoded in upper-case hex) and exactly the encoding of the page\'s signer', () => {
    const python = new Map([
        ["a b*c!d'e(f)g~h_i-j.k/l?m=n&o+p%q", 'a%20b%2Ac%21d%27e%28f%29g~h_i-j.k%2Fl%3Fm%3Dn%26o%2Bp%25q'],
        ['视频.mp4', '%E8%A7%86%E9%A2%91.mp4'], ['x,y;z:@$', 'x%2Cy%3Bz%3A%40%24'], ['ecom_markting', 'ecom_markting'], ['', ''], ['AaZz09', 'AaZz09'],
        ['!', '%21'], ["'", '%27'], ['(', '%28'], [')', '%29'], ['*', '%2A'], ['~', '~'], [' ', '%20'], ['+', '%2B'], ['/', '%2F'], ['%', '%25'], ['é', '%C3%A9'], ['😀', '%F0%9F%98%80'],
    ]);
    for (const [text, want] of python) assert.equal(encodeRfc3986(text), want, JSON.stringify(text));
    for (let code = 0x20; code < 0x7f; code += 1) {
        const ch = String.fromCharCode(code);
        assert.equal(encodeRfc3986(ch), sdkEncode(ch), `U+${code.toString(16)}`);
    }
    for (const text of ['日本語のテキスト', 'a=b&c=d', "it's (fine) *really* !", 'tab\there', 'line\nbreak', '%41%42', 'x'.repeat(300)]) assert.equal(encodeRfc3986(text), sdkEncode(text), text.slice(0, 20));
    assert.throws(() => encodeRfc3986('\ud800'), URIError, 'a lone surrogate cannot be encoded: refused, not turned into an empty string as the page\'s signer does');
    assert.throws(() => encodeRfc3986(12), TypeError);
});

test('canonicalQueryString: keys sorted, every key and value encoded, numbers and booleans as text, arrays repeated with sorted values, null and undefined left out', () => {
    assert.equal(canonicalQueryString(APPLY_QUERY),
        'Action=ApplyUploadInner&FileSize=1234567&FileType=video&IsInner=1&NeedFallback=true&SpaceName=ecom_markting&Version=2020-11-19&s=k3j2h1g0f9d');
    assert.equal(canonicalQueryString(Object.fromEntries(APPLY_QUERY)), canonicalQueryString(APPLY_QUERY), 'an object or a list of pairs');
    assert.equal(canonicalQueryString([...APPLY_QUERY].reverse()), canonicalQueryString(APPLY_QUERY), 'the order they are given in does not matter');
    assert.equal(canonicalQueryString(COMMIT_QUERY), 'Action=CommitUploadInner&SpaceName=ecom_markting&Version=2020-11-19');
    assert.equal(canonicalQueryString({ b: 2, a: [3, 1, 2], c: null, d: undefined }), 'a=1&a=2&a=3&b=2');
    // sorted by the ENCODED key (the AWS rule): '%C3%A9' sorts before 'k%20e%20y'. The page's client sorts the raw keys, which is the same for the plain ASCII keys the VOD calls use.
    assert.equal(canonicalQueryString({ 'k e y': 'v a l', 'é': '*' }), '%C3%A9=%2A&k%20e%20y=v%20a%20l');
    assert.equal(canonicalQueryString({}), '');
    assert.equal(canonicalQueryString([]), '');
    assert.equal(canonicalQueryString({ B: 1, a: 1, A: 1, b: 1 }), 'A=1&B=1&a=1&b=1', 'upper-case before lower-case: code unit order');
});

test('canonicalHeaders: lower-case names sorted, values trimmed and runs of whitespace made one space; the block ends with a newline; the signed list is joined by semicolons', () => {
    const c = canonicalHeaders({ 'x-amz-security-token': `  ${TOKEN}  `, 'X-Amz-Date': AMZ });
    assert.equal(c.block, `x-amz-date:${AMZ}\nx-amz-security-token:${TOKEN}\n`);
    assert.equal(c.signed, 'x-amz-date;x-amz-security-token');
    const wide = canonicalHeaders([['Content-Type', 'application/x-www-form-urlencoded;   charset=utf-8'], ['Host', ' iam.amazonaws.com\t'], ['X-Amz-Date', AMZ]]);
    assert.equal(wide.block, `content-type:application/x-www-form-urlencoded; charset=utf-8\nhost:iam.amazonaws.com\nx-amz-date:${AMZ}\n`);
    assert.equal(wide.signed, 'content-type;host;x-amz-date');
    assert.throws(() => canonicalHeaders({}), TypeError, 'a request with nothing to sign is not a signed request');
    assert.throws(() => canonicalHeaders([['A', '1'], ['a', '2']]), TypeError, 'a header named twice (by any spelling) is ambiguous');
    assert.throws(() => canonicalHeaders({ 'bad name': '1' }), TypeError);
    assert.throws(() => canonicalHeaders({ a: 'line\nbreak' }), TypeError);
});

test('canonicalRequest: the six parts joined by newlines, with the blank line after the header block (AWS get-vanilla, the IAM example and the two VOD-shaped requests)', () => {
    assert.equal(canonicalRequest({ method: 'GET', pathname: '/', query: [], headers: { Host: 'example.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' }, bodyHash: EMPTY_SHA }),
        `GET\n/\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\n${EMPTY_SHA}`);
    assert.equal(sha256Hex(canonicalRequest({ method: 'GET', pathname: '/', query: [], headers: { Host: 'example.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' }, bodyHash: EMPTY_SHA })),
        'bb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63');
    const iam = canonicalRequest({
        method: 'GET', pathname: '/', query: { Action: 'ListUsers', Version: '2010-05-08' },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8', Host: 'iam.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' }, bodyHash: EMPTY_SHA,
    });
    assert.equal(iam, `GET\n/\nAction=ListUsers&Version=2010-05-08\ncontent-type:application/x-www-form-urlencoded; charset=utf-8\nhost:iam.amazonaws.com\nx-amz-date:20150830T123600Z\n\ncontent-type;host;x-amz-date\n${EMPTY_SHA}`);
    assert.equal(sha256Hex(iam), 'f536975d06c0309214f805bb90ccff089219ecd68b2577efef23edd43b7e1a59');
    assert.equal(canonicalRequest({ method: 'GET', pathname: '/', query: APPLY_QUERY, headers: { 'X-Amz-Date': AMZ, 'x-amz-security-token': TOKEN }, bodyHash: EMPTY_SHA }),
        `GET\n/\nAction=ApplyUploadInner&FileSize=1234567&FileType=video&IsInner=1&NeedFallback=true&SpaceName=ecom_markting&Version=2020-11-19&s=k3j2h1g0f9d\nx-amz-date:${AMZ}\nx-amz-security-token:${TOKEN}\n\nx-amz-date;x-amz-security-token\n${EMPTY_SHA}`);
    assert.equal(canonicalRequest({
        method: 'POST', pathname: '/', query: COMMIT_QUERY, headers: { 'X-Amz-Content-Sha256': COMMIT_BODY_SHA, 'X-Amz-Date': AMZ, 'x-amz-security-token': TOKEN }, bodyHash: COMMIT_BODY_SHA,
    }), `POST\n/\nAction=CommitUploadInner&SpaceName=ecom_markting&Version=2020-11-19\nx-amz-content-sha256:${COMMIT_BODY_SHA}\nx-amz-date:${AMZ}\nx-amz-security-token:${TOKEN}\n\nx-amz-content-sha256;x-amz-date;x-amz-security-token\n${COMMIT_BODY_SHA}`);
    assert.equal(canonicalRequest({ method: 'get', pathname: '/', query: [], headers: { a: '1' }, bodyHash: EMPTY_SHA }).split('\n')[0], 'GET', 'the method is upper-cased');
    assert.throws(() => canonicalRequest({ method: 'GET', pathname: 'no-slash', query: [], headers: { a: '1' }, bodyHash: EMPTY_SHA }), TypeError);
    assert.throws(() => canonicalRequest({ method: 'GET', pathname: '/', query: [], headers: { a: '1' }, bodyHash: 'ABC' }), TypeError, 'the body hash is 64 lower-case hex digits');
});

test('signingKey: the HMAC chain AWS4+secret -> date -> region -> service -> aws4_request (the key AWS publishes for the IAM example, and one derived with python3)', () => {
    assert.equal(signingKey(AWS_SK, '20150830', 'us-east-1', 'iam').toString('hex'), 'c4afb1cc5771d871763a393e44b703571b55cc28424d1a5e86da6ed3c154a4b9');
    assert.equal(signingKey(SK, '20261013', 'cn', 'vod').toString('hex'), 'af12320a17f660e1b4624f960b907a348d355bed0e771b34d040afa7c10b1c88');
    for (const bad of [['', '20261013', 'cn', 'vod'], [SK, '2026-10-13', 'cn', 'vod'], [SK, '20261013', '', 'vod'], [SK, '20261013', 'cn', ''], [SK, '20261013', 'c n', 'vod']]) assert.throws(() => signingKey(...bad), TypeError);
});

test('stringToSign: the algorithm, the date, the scope and the hash of the canonical request, one to a line', () => {
    const text = stringToSign({ amzDate: '20150830T123600Z', region: 'us-east-1', service: 'service', canonicalRequestText: `GET\n/\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\n${EMPTY_SHA}` });
    assert.equal(text, 'AWS4-HMAC-SHA256\n20150830T123600Z\n20150830/us-east-1/service/aws4_request\nbb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63');
    assert.equal(ALGORITHM, 'AWS4-HMAC-SHA256');
});

test('signV4 reproduces the two signatures AWS publishes, to the last digit', () => {
    const vanilla = signV4({
        method: 'GET', pathname: '/', query: [], headers: { Host: 'example.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' }, accessKeyId: AWS_AK, secretAccessKey: AWS_SK,
        region: 'us-east-1', service: 'service', amzDate: '20150830T123600Z',
    });
    assert.equal(vanilla.signature, '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
    assert.equal(vanilla.authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
    assert.equal(vanilla.signedHeaders, 'host;x-amz-date');
    const iam = signV4({
        method: 'GET', pathname: '/', query: { Action: 'ListUsers', Version: '2010-05-08' },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8', Host: 'iam.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' },
        accessKeyId: AWS_AK, secretAccessKey: AWS_SK, region: 'us-east-1', service: 'iam', amzDate: '20150830T123600Z',
    });
    assert.equal(iam.signature, '5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7');
    assert.equal(iam.authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7');
});

test('signV4 on the two VOD-shaped requests (region cn, service vod, the signed headers the page signs) gives the signatures python3 derived', () => {
    const apply = signV4({
        method: 'GET', pathname: '/', query: APPLY_QUERY, headers: { 'X-Amz-Date': AMZ, 'x-amz-security-token': TOKEN }, accessKeyId: AK, secretAccessKey: SK, region: 'cn', service: 'vod', amzDate: AMZ,
    });
    assert.equal(apply.signature, '9d99b0442ae6882b221a244dbc79c337c9411627df45cb7e3ec21e9620e99a29');
    assert.equal(apply.authorization, `AWS4-HMAC-SHA256 Credential=${AK}/20261013/cn/vod/aws4_request, SignedHeaders=x-amz-date;x-amz-security-token, Signature=9d99b0442ae6882b221a244dbc79c337c9411627df45cb7e3ec21e9620e99a29`);
    const commit = signV4({
        method: 'POST', pathname: '/', query: COMMIT_QUERY, headers: { 'X-Amz-Content-Sha256': COMMIT_BODY_SHA, 'X-Amz-Date': AMZ, 'x-amz-security-token': TOKEN }, bodyHash: COMMIT_BODY_SHA,
        accessKeyId: AK, secretAccessKey: SK, region: 'cn', service: 'vod', amzDate: AMZ,
    });
    assert.equal(commit.signature, '878342b0e7fa42f5a605a38bbfb19ae03e3a2e6962b40a8c714bd509f9315150');
    assert.equal(commit.authorization, `AWS4-HMAC-SHA256 Credential=${AK}/20261013/cn/vod/aws4_request, SignedHeaders=x-amz-content-sha256;x-amz-date;x-amz-security-token, Signature=878342b0e7fa42f5a605a38bbfb19ae03e3a2e6962b40a8c714bd509f9315150`);
});

test('what the signature depends on: every part of the request changes it, the order the query is given in does not, and a header name\'s case does not', () => {
    const base = { method: 'GET', pathname: '/', query: APPLY_QUERY, headers: { 'X-Amz-Date': AMZ, 'x-amz-security-token': TOKEN }, accessKeyId: AK, secretAccessKey: SK, region: 'cn', service: 'vod', amzDate: AMZ };
    // the whole Authorization value: the key id is in it (the Credential= part) although it is not in the signature
    const sig = (over) => signV4({ ...base, ...over }).authorization;
    const want = sig({});
    assert.equal(sig({ query: [...APPLY_QUERY].reverse() }), want, 'query order');
    assert.equal(sig({ headers: { 'x-amz-date': AMZ, 'X-AMZ-SECURITY-TOKEN': TOKEN } }), want, 'header name case');
    assert.equal(sig({ headers: { 'X-Amz-Date': AMZ, 'x-amz-security-token': `  ${TOKEN} ` } }), want, 'header value padding');
    const changed = [
        sig({ method: 'POST' }), sig({ pathname: '/x' }), sig({ query: [...APPLY_QUERY.slice(0, 6), ['FileSize', 1234568], APPLY_QUERY[7]] }), sig({ query: [...APPLY_QUERY, ['extra', '1']] }),
        sig({ headers: { 'X-Amz-Date': AMZ, 'x-amz-security-token': `${TOKEN}x` } }), sig({ accessKeyId: `${AK}x` }), sig({ secretAccessKey: `${SK}x` }), sig({ region: 'cn2' }), sig({ service: 'vod2' }),
        sig({ amzDate: '20261013T071531Z', headers: { 'X-Amz-Date': '20261013T071531Z', 'x-amz-security-token': TOKEN } }), sig({ bodyHash: COMMIT_BODY_SHA }),
    ];
    assert.equal(new Set([want, ...changed]).size, changed.length + 1, 'eleven changes, eleven different signatures');
    // the date in the scope is the date of amzDate: the same instant is a different signature next day
    assert.notEqual(sig({ amzDate: '20261014T071530Z' }), want);
});

test('signV4 refuses what it cannot sign honestly: no secret, no key id, an amz date that is not one, a region or service that is not a plain token, a body hash that is not a hash', () => {
    const base = { method: 'GET', pathname: '/', query: [], headers: { a: '1' }, accessKeyId: AK, secretAccessKey: SK, region: 'cn', service: 'vod', amzDate: AMZ };
    for (const over of [
        { secretAccessKey: '' }, { secretAccessKey: undefined }, { accessKeyId: '' }, { accessKeyId: 'AK/with/slash' }, { amzDate: '2026-10-13T07:15:30Z' }, { amzDate: '20261013' },
        { region: '' }, { service: '' }, { region: 'c/n' }, { bodyHash: 'xyz' }, { method: '' }, { pathname: '' },
    ]) assert.throws(() => signV4({ ...base, ...over }), TypeError, JSON.stringify(over));
});

test('signV4 hands back the Authorization value and nothing that is a secret: not the secret key, not the session token, not the signing key', () => {
    const r = signV4({ method: 'GET', pathname: '/', query: APPLY_QUERY, headers: { 'X-Amz-Date': AMZ, 'x-amz-security-token': TOKEN }, accessKeyId: AK, secretAccessKey: SK, region: 'cn', service: 'vod', amzDate: AMZ });
    assert.deepEqual(Object.keys(r).sort(), ['authorization', 'signature', 'signedHeaders']);
    const seen = JSON.stringify(r);
    for (const secret of [SK, TOKEN, signingKey(SK, '20261013', 'cn', 'vod').toString('hex')]) assert.ok(!seen.includes(secret), 'a secret is in the result');
    assert.ok(r.authorization.includes(AK), 'the key id is on the wire in the Credential= part, as the protocol has it');
});
