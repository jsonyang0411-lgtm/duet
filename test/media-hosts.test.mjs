import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MEDIA_MAX_BODY_BYTES, MEDIA_MAX_TEXT_BYTES, UPLOAD_HOST_SUFFIXES, VOD_ORIGINS, isAllowedUploadHost, mediaBodyProblem, mediaHeaderProblem, mediaRequestProblem, mediaUrlProblem,
} from '../src/media-hosts.mjs';
import { MAX_PART_BYTES, VOD } from '../src/commands/qianchuan/vod-protocol.mjs';

// What a request of the media upload may be (decision D5 of the media-upload build): the page transport gets a second way to send — a request to the VOD hosts or to the store host the
// ApplyUploadInner answer names, with a raw-bytes body — and it is NARROW: named origins, https only, no credentials in the URL, no port, a host pattern for the one name that is not known in
// advance, header names that are not the page's own or a browser's, bodies of a known kind and size. Every refusal here happens BEFORE anything is handed to the page. The suffix list is a
// first guess plus the hosts the first real runs showed (tos-… names under douyin.com and under bytedancevod.com, 2026-10-14): a host outside it stops a run after the apply, with nothing sent to that host.

test('the VOD origins are the page\'s two hosts, and are the same two the protocol module names', () => {
    assert.deepEqual([...VOD_ORIGINS], ['https://vod.bytedanceapi.com', 'https://open.bytedanceapi.com']);
    assert.ok(VOD_ORIGINS.includes(VOD.host) && VOD_ORIGINS.includes(VOD.fallbackHost));
    assert.ok(Object.isFrozen(VOD_ORIGINS) && Object.isFrozen(UPLOAD_HOST_SUFFIXES));
    assert.equal(MEDIA_MAX_BODY_BYTES, MAX_PART_BYTES, 'the largest body is the largest part of the largest file');
    assert.equal(MEDIA_MAX_BODY_BYTES, 20 * 1024 * 1024);
    assert.ok(MEDIA_MAX_TEXT_BYTES >= 4096 && MEDIA_MAX_TEXT_BYTES <= 1024 * 1024);
});

test('an upload host must be a plain DNS name under one of the listed suffixes, a proper subdomain of it', () => {
    for (const host of ['tos-hl-x.snssdk.com', 'tos-cn-i-abc123.ibytedtos.com', 'a.b.c.bytedance.com', 'tos-cn-beijing.volces.com', 'vod.bytedanceapi.com', 'TOS-HL-X.SNSSDK.COM', 'Tos-Hl-X.SnSsDk.Com', 'tos-nc2-slb1.douyin.com', 'tos-lq-x.bytedancevod.com']) {
        assert.equal(isAllowedUploadHost(host), true, host);
    }
    for (const [host, why] of [
        ['snssdk.com', 'the suffix itself, not a subdomain'], ['douyin.com', 'the suffix itself, not a subdomain'], ['bytedancevod.com', 'the suffix itself, not a subdomain'], ['evilbytedancevod.com', 'a longer name that merely ends with the same letters'], ['bytedancevod.com.evil.example', 'the suffix inside another name'], ['evildouyin.com', 'a longer name that merely ends with the same letters'], ['douyin.com.evil.example', 'the suffix inside another name'],
        ['tos-nc2-slb1.douyin.com.', 'a trailing dot'], ['tos-nc2-slb1.douyin.com:8443', 'a port'], ['xn--tos-9ra.douyin.com', 'punycode (look-alike names)'], ['evilsnssdk.com', 'a longer name that merely ends with the same letters'], ['snssdk.com.evil.example', 'the suffix inside another name'],
        ['tos.snssdk.com.', 'a trailing dot'], ['tos.snssdk.com:8443', 'a port'], ['tos.snssdk.com:443', 'a port, even the default'], ['user@tos.snssdk.com', 'user info'], ['tos.snssdk.com/upload', 'a path'],
        ['127.0.0.1', 'an address'], ['10.0.0.1.snssdk.com.example', 'digits and another suffix'], ['[::1]', 'an IPv6 literal'],
        ['localhost', 'a single label'], ['', 'empty'], ['tos snssdk.com', 'a space'], ['tos_x.snssdk.com', 'an underscore'], ['xn--tos-9ra.snssdk.com', 'punycode (look-alike names)'],
        ['-tos.snssdk.com', 'a label starting with a hyphen'], ['tos-.snssdk.com', 'a label ending with a hyphen'], ['tos..snssdk.com', 'an empty label'], ['a'.repeat(64) + '.snssdk.com', 'a label over 63 characters'],
        [`${'a.'.repeat(130)}snssdk.com`, 'a name over 253 characters'], [undefined, 'nothing'], [null, 'null'], [12, 'a number'], [['tos.snssdk.com'], 'a list'],
    ]) {
        assert.equal(isAllowedUploadHost(host), false, `${String(host).slice(0, 30)}: ${why}`);
    }
});

test('mediaUrlProblem: https only, the two VOD hosts or the one upload host that was named and passes the pattern; no credentials, no port, no fragment', () => {
    const ok = (url, options) => assert.equal(mediaUrlProblem(url, options), null, url);
    const refused = (url, options, match) => {
        const problem = mediaUrlProblem(url, options);
        assert.equal(typeof problem, 'string', url);
        if (match) assert.match(problem, match, url);
    };
    ok('https://vod.bytedanceapi.com/?Action=ApplyUploadInner&Version=2020-11-19');
    ok('https://open.bytedanceapi.com/?Action=CommitUploadInner');
    ok('https://tos-hl-x.snssdk.com/upload/v1/tos-cn-v-0000/abc?uploadid=1&part_number=2&phase=transfer', { uploadHost: 'tos-hl-x.snssdk.com' });
    // the upload host has to be NAMED: a host that only matches the pattern is not enough
    refused('https://tos-hl-x.snssdk.com/upload/v1/x', undefined, /origin/);
    refused('https://tos-hl-x.snssdk.com/upload/v1/x', { uploadHost: 'tos-lf-x.snssdk.com' }, /origin/);
    // and the one that was named has to pass the pattern
    refused('https://evil.example.com/upload/v1/x', { uploadHost: 'evil.example.com' }, /pattern|allowed|suffix/);
    refused('https://127.0.0.1/upload/v1/x', { uploadHost: '127.0.0.1' });
    // the page's own origin and everything else
    refused('https://qianchuan.jinritemai.com/ad/api/creation/material/auth-key', undefined, /origin/);
    refused('https://example.com/', undefined, /origin/);
    refused('https://vod.bytedanceapi.com.evil.example/', undefined, /origin/);
    refused('https://evilvod.bytedanceapi.com/', undefined, /origin/);
    // not https
    refused('http://vod.bytedanceapi.com/', undefined, /https/);
    refused('ftp://vod.bytedanceapi.com/', undefined, /https/);
    refused('//vod.bytedanceapi.com/', undefined);
    refused('wss://vod.bytedanceapi.com/', undefined, /https/);
    refused('data:text/plain,hello', undefined);
    refused('javascript:alert(1)', undefined);
    refused('/relative/path', undefined);
    refused('', undefined);
    // credentials, port, fragment
    refused('https://user:pass@vod.bytedanceapi.com/', undefined, /credential|user/);
    refused('https://user@vod.bytedanceapi.com/', undefined, /credential|user/);
    refused('https://vod.bytedanceapi.com:8443/', undefined, /port/);
    ok('https://vod.bytedanceapi.com:443/x'); // the URL parser drops the default port: it is the same URL as without it
    refused('https://vod.bytedanceapi.com/#frag', undefined, /fragment/);
    // not text
    for (const bad of [undefined, null, 12, {}, ['https://vod.bytedanceapi.com/']]) assert.equal(typeof mediaUrlProblem(bad), 'string', String(bad));
});

test('mediaHeaderProblem: header names are tokens and not the browser\'s, not the cookie, not the 千川 page\'s own (X-CSRFToken, qc-*, App); values are single lines of bounded size', () => {
    for (const pair of [['Authorization', 'AWS4-HMAC-SHA256 Credential=x'], ['Content-CRC32', 'cbf43926'], ['X-Storage-U', '1234'], ['X-Amz-Date', '20261013T071530Z'], ['x-amz-security-token', 'abc'],
        ['X-Amz-Content-Sha256', 'a'.repeat(64)], ['Content-Type', 'application/octet-stream'], ['Content-Disposition', 'attachment; filename="undefined"'], ['x-storage-mode', 'gateway']]) {
        assert.equal(mediaHeaderProblem(pair), null, pair[0]);
    }
    for (const name of ['Cookie', 'cookie2', 'Host', 'Origin', 'Referer', 'Content-Length', 'Connection', 'Transfer-Encoding', 'Upgrade', 'Expect', 'Via', 'Date', 'Keep-Alive', 'TE', 'Trailer',
        'Accept-Encoding', 'Accept-Charset', 'Proxy-Authorization', 'Sec-Fetch-Mode', 'Access-Control-Request-Method', 'DNT', 'User-Agent',
        'X-CSRFToken', 'x-csrftoken', 'App', 'qc-date', 'qc-key', 'qc-auth', 'QC-SID', 'qc-record-id', 'qc-tea-project-id']) {
        assert.match(mediaHeaderProblem([name, 'v']), /header/, name);
    }
    for (const pair of [['bad name', 'v'], ['', 'v'], ['a:b', 'v'], ['na\nme', 'v'], ['x'.repeat(65), 'v'], [12, 'v'], ['X-Ok', 'line\nbreak'], ['X-Ok', 'nul\u0000'], ['X-Ok', 'x'.repeat(8193)], ['X-Ok', 12], ['X-Ok', undefined], 'X-Ok', null]) {
        assert.equal(typeof mediaHeaderProblem(pair), 'string', JSON.stringify(pair)?.slice(0, 40));
    }
});

test('mediaBodyProblem: none, a bounded text, bytes up to 20 MiB, or an empty form — nothing else, and nothing bigger', () => {
    assert.equal(mediaBodyProblem({ kind: 'none' }), null);
    assert.equal(mediaBodyProblem({ kind: 'empty-form' }), null);
    assert.equal(mediaBodyProblem({ kind: 'text', text: '{"SessionKey":"x"}' }), null);
    assert.equal(mediaBodyProblem({ kind: 'text', text: 'x'.repeat(MEDIA_MAX_TEXT_BYTES) }), null);
    assert.match(mediaBodyProblem({ kind: 'text', text: 'x'.repeat(MEDIA_MAX_TEXT_BYTES + 1) }), /text/);
    assert.match(mediaBodyProblem({ kind: 'text', text: '视'.repeat(MEDIA_MAX_TEXT_BYTES) }), /text/, 'the limit is in bytes (UTF-8), not characters');
    assert.equal(mediaBodyProblem({ kind: 'bytes', bytes: Buffer.alloc(1) }), null);
    assert.equal(mediaBodyProblem({ kind: 'bytes', bytes: new Uint8Array(MEDIA_MAX_BODY_BYTES) }), null);
    assert.match(mediaBodyProblem({ kind: 'bytes', bytes: new Uint8Array(MEDIA_MAX_BODY_BYTES + 1) }), /bytes|body|limit/);
    for (const bad of [{ kind: 'bytes', bytes: Buffer.alloc(0) }, { kind: 'bytes', bytes: 'text' }, { kind: 'bytes' }, { kind: 'bytes', bytes: new ArrayBuffer(4) }, { kind: 'text' }, { kind: 'text', text: 5 },
        { kind: 'form' }, { kind: 'json', json: {} }, { kind: 'multipart', parts: [] }, {}, null, undefined, 'text', 5]) {
        assert.equal(typeof mediaBodyProblem(bad), 'string', JSON.stringify(bad)?.slice(0, 40));
    }
});

test('mediaRequestProblem: method GET or POST (a GET has no body), then the URL, the headers and the body, the first problem wins; a header named twice is refused', () => {
    const base = { method: 'POST', url: 'https://vod.bytedanceapi.com/?a=1', headers: [['Authorization', 'x']], body: { kind: 'text', text: '{}' } };
    assert.equal(mediaRequestProblem(base), null);
    assert.equal(mediaRequestProblem({ ...base, method: 'GET', body: { kind: 'none' } }), null);
    assert.match(mediaRequestProblem({ ...base, method: 'GET' }), /GET.*body/);
    for (const method of ['PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'post', '', undefined]) assert.match(mediaRequestProblem({ ...base, method }), /method/, String(method));
    assert.match(mediaRequestProblem({ ...base, url: 'https://example.com/' }), /origin/);
    assert.match(mediaRequestProblem({ ...base, headers: [['Cookie', 'a=b']] }), /header/);
    assert.match(mediaRequestProblem({ ...base, headers: [['X-A', '1'], ['x-a', '2']] }), /twice|more than once/);
    assert.match(mediaRequestProblem({ ...base, headers: 'Authorization: x' }), /headers/);
    assert.match(mediaRequestProblem({ ...base, body: { kind: 'bytes', bytes: new Uint8Array(MEDIA_MAX_BODY_BYTES + 1) } }), /bytes|body|limit/);
    assert.match(mediaRequestProblem({ ...base, headers: Array.from({ length: 65 }, (_, i) => [`X-H${i}`, '1']) }), /headers/);
    assert.equal(mediaRequestProblem({ ...base, url: 'https://tos-hl-x.snssdk.com/upload/v1/x' }, { uploadHost: 'tos-hl-x.snssdk.com' }), null);
    assert.match(mediaRequestProblem({ ...base, url: 'https://tos-hl-x.snssdk.com/upload/v1/x' }), /origin/);
    assert.match(mediaRequestProblem(null), /request/);
    assert.match(mediaRequestProblem('GET https://vod.bytedanceapi.com/'), /request/);
});

// ---- REVIEW FINDING S-09 (low): the host is normalised before the pattern, and compared against the string the apply answer named ----------------------------------------------------------------

test('the upload host is lower-cased before the suffix check (DNS is case-insensitive), a hostile name in any case is still refused, and the named host is compared in lower case with the URL\'s host', () => {
    for (const host of ['EVILSNSSDK.COM', 'SNSSDK.COM', 'TOS.SNSSDK.COM.EVIL.EXAMPLE', 'TOS.SNSSDK.COM:8443', 'XN--TOS-9RA.SNSSDK.COM', 'TOS.SNSSDK.COM.', 'LOCALHOST', 'TOS_X.SNSSDK.COM']) {
        assert.equal(isAllowedUploadHost(host), false, host);
    }
    assert.equal(mediaUrlProblem('https://tos-hl-x.snssdk.com/upload/v1/x', { uploadHost: 'TOS-HL-X.SNSSDK.COM' }), null, 'the named host in capitals names the host the URL has');
    assert.equal(mediaUrlProblem('https://TOS-HL-X.SNSSDK.COM/upload/v1/x', { uploadHost: 'tos-hl-x.snssdk.com' }), null, 'and the URL in capitals');
    assert.match(mediaUrlProblem('https://tos-hl-x.snssdk.com/upload/v1/x', { uploadHost: 'TOS-LF-X.SNSSDK.COM' }), /origin/, 'another named host is another host');
    assert.match(mediaUrlProblem('https://evilsnssdk.com/upload/v1/x', { uploadHost: 'EVILSNSSDK.COM' }), /pattern|allowed|suffix/);
});

// ---- the first real run (2026-10-14): the store host the apply named is a tos-… name under douyin.com ----------------------------------------------------------------------------------------

test('the store hosts the first real ApplyUploadInner answers named are allowed: a tos-… name under douyin.com (the first apply) and one under bytedancevod.com (the next), as the one named host, and only that name', () => {
    assert.ok(UPLOAD_HOST_SUFFIXES.includes('douyin.com') && UPLOAD_HOST_SUFFIXES.includes('bytedancevod.com'));
    assert.equal(isAllowedUploadHost('tos-nc2-slb1.douyin.com'), true);
    assert.equal(isAllowedUploadHost('tos-lq-x.bytedancevod.com'), true);
    assert.equal(mediaUrlProblem('https://tos-lq-x.bytedancevod.com/upload/v1/tos-cn-v-0000/abc?uploadid=1&part_number=2&phase=transfer', { uploadHost: 'tos-lq-x.bytedancevod.com' }), null);
    assert.equal(mediaUrlProblem('https://tos-nc2-slb1.douyin.com/upload/v1/tos-cn-v-0000/abc?uploadid=1&part_number=2&phase=transfer', { uploadHost: 'tos-nc2-slb1.douyin.com' }), null);
    // it has to be NAMED: the pattern alone does not let a request go to a host the apply did not name
    assert.match(mediaUrlProblem('https://tos-nc2-slb1.douyin.com/upload/v1/x'), /origin/);
    assert.match(mediaUrlProblem('https://tos-nc2-slb1.douyin.com/upload/v1/x', { uploadHost: 'tos-nc2-slb2.douyin.com' }), /origin/);
    // and a name that only looks like it is still refused
    for (const host of ['douyin.com', 'www.douyin.com.evil.example', 'tos-nc2-slb1.douyin.com.cn', 'evildouyin.com', 'tos-nc2-slb1.douyin.co', 'bytedancevod.com', 'tos-lq-x.bytedancevod.com.cn', 'tos-lq-x.bytedancevod.co']) {
        assert.equal(isAllowedUploadHost(host), false, host);
    }
});
