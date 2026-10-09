import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DyError, EXIT } from '../src/errors.mjs';
import { DOWNLOAD_LIMITS, FILE_HOST_SUFFIXES, checkAddress, downloadFile, hostAllowed, parseHostList, verifyContent } from '../src/file-download.mjs';
import { parseTable } from '../src/table-file.mjs';
import { csvText, encodeText, xlsx, zip } from './table-fixtures.mjs';

// src/file-download.mjs: the one GET of a download link. The "file host" is a function (the `fetch` the dispatcher hands a command in tests), or — for the tests that need
// real sockets (a body that stalls, a connection that is cut) — a local HTTP server on 127.0.0.1 behind a fetch that sends the https address there. Every host, link and
// byte is made up. CANARY is in every link: a test that finds it in a message, a hint or a log has found a leak.

const CANARY = 'CANARY-SIG-91c2e7';
const HOSTS = ['byteimg.com'];
const link = (host = 'files.byteimg.com', extra = '') => `https://${host}/obj/some/export.xlsx?x-expires=1&x-signature=${CANARY}${extra}`;
const XLSX = xlsx({ sheets: [{ name: 'S', rows: [['a'], ['1']] }] });

/** A fetch that answers from a list of results (a function, a Response, or an Error to throw), one per request. */
function script(...answers) {
    const calls = [];
    const send = async (url, init) => {
        calls.push({ url: String(url), init });
        const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
        const out = typeof answer === 'function' ? await answer(new URL(url), init, calls.length) : answer;
        if (out instanceof Error) throw out;
        return out;
    };
    return { send, calls };
}
const ok = (bytes = XLSX, headers = {}) => new Response(bytes, { status: 200, headers: { 'content-type': 'application/octet-stream', ...headers } });
const redirect = (to, status = 302) => new Response(null, { status, headers: { location: to } });
const get = (fake, extra = {}) => downloadFile(link(), { suffixes: HOSTS, maxBytes: 10_000_000, timeoutMs: 5000, ctx: { fetch: fake.send, env: {}, command: 'qianchuan report-download-fetch' }, referer: 'https://qianchuan.jinritemai.com/', ...extra });

async function refuses(promise, code, pattern, exitCode = 1) {
    let error = null;
    try { await promise; } catch (e) { error = e; }
    assert.ok(error instanceof DyError, `a DyError was thrown (got ${error?.stack ?? 'nothing'})`);
    assert.equal(error.code, code, error.message);
    assert.equal(error.exitCode, exitCode);
    if (pattern) assert.match(error.message, pattern);
    assert.doesNotMatch(`${error.message}\n${error.hint}`, new RegExp(CANARY), 'the link\'s credential is not in the error');
    assert.doesNotMatch(`${error.message}\n${error.hint}`, /x-signature|x-expires|\/obj\/some/, 'no part of the link is in the error');
    return error;
}

// ---- the host list -------------------------------------------------------------------------------------------------------------------------------------

test('parseHostList: DNS names, lower-cased, trimmed, each once; a URL, a port, a wildcard, an IP address, a single label, a public suffix, nothing and too many are usage errors', () => {
    assert.deepEqual(parseHostList(' Files.Example.com , example.org,example.org '), ['files.example.com', 'example.org']);
    assert.deepEqual(parseHostList('a.cn'), ['a.cn']);
    for (const bad of ['https://example.com', 'example.com:443', 'example.com/path', '*.example.com', '.example.com', '127.0.0.1', '10.0.0.1', '[::1]', 'localhost', 'com', 'com.cn', 'co.uk', '', ' , ', 'exa mple.com', 'example..com', '-a.example.com']) {
        let error = null;
        try { parseHostList(bad); } catch (e) { error = e; }
        assert.ok(error instanceof DyError && error.exitCode === EXIT.USAGE, `${JSON.stringify(bad)} is a usage error`);
    }
    assert.throws(() => parseHostList(Array.from({ length: 21 }, (_, i) => `h${i}.example.com`).join(',')), /more than 20/);
    assert.throws(() => parseHostList('com.cn'), /public suffix/);
});

test('the default list is the families the page code names, and a host matches only if it IS the suffix or ends with ".<suffix>"', () => {
    assert.deepEqual([...FILE_HOST_SUFFIXES], ['jinritemai.com', 'oceanengine.com', 'byteadverts.com', 'byteimg.com', 'ibytedtos.com', 'bytescm.com', 'bytetos.com']);
    assert.ok(Object.isFrozen(FILE_HOST_SUFFIXES));
    assert.ok(hostAllowed('byteimg.com', HOSTS));
    assert.ok(hostAllowed('p3-sign.byteimg.com', HOSTS));
    assert.ok(hostAllowed('a.b.c.byteimg.com', HOSTS));
    for (const no of ['evilbyteimg.com', 'byteimg.com.evil.com', 'byteimg.co', 'xbyteimg.com', 'byteimg.com.', 'evil.com', 'byteimg.com@evil.com']) assert.ok(!hostAllowed(no, HOSTS), no);
});

// ---- the address -----------------------------------------------------------------------------------------------------------------------------------------

test('checkAddress: https on the standard port to an allowed DNS name; the first link may start with http:// and is upgraded, as the page does; nothing else passes', () => {
    const good = checkAddress(link(), HOSTS, { first: true });
    assert.equal(good.url.hostname, 'files.byteimg.com');
    assert.equal(good.upgraded, false);
    const upgraded = checkAddress(link().replace('https:', 'http:'), HOSTS, { first: true });
    assert.equal(upgraded.url.protocol, 'https:');
    assert.equal(upgraded.upgraded, true);
    assert.equal(checkAddress('HTTP://files.byteimg.com/x', HOSTS, { first: true }).upgraded, true);
    assert.equal(checkAddress('https://files.byteimg.com:443/x', HOSTS, { first: true }).url.port, '');
    const cases = [
        ['http redirect', link().replace('https:', 'http:'), { first: false }, 'DOWNLOAD_LINK_INVALID', /uses the scheme http, not https/],
        ['file:', 'file:///etc/passwd', {}, 'DOWNLOAD_LINK_INVALID', /scheme file/],
        ['javascript:', 'javascript:alert(1)', {}, 'DOWNLOAD_LINK_INVALID', /scheme javascript/],
        ['data:', 'data:text/csv,a,b', {}, 'DOWNLOAD_LINK_INVALID', /scheme data/],
        ['ftp:', 'ftp://files.byteimg.com/x', {}, 'DOWNLOAD_LINK_INVALID', /scheme ftp/],
        ['not a URL', 'just some text', {}, 'DOWNLOAD_LINK_INVALID', /not a URL/],
        ['credentials', 'https://user:pass@files.byteimg.com/x', {}, 'DOWNLOAD_LINK_INVALID', /user name or password/],
        ['user only', 'https://user@files.byteimg.com/x', {}, 'DOWNLOAD_LINK_INVALID', /user name or password/],
        ['another port', 'https://files.byteimg.com:8443/x', {}, 'DOWNLOAD_HOST_NOT_ALLOWED', /port 8443/],
        ['an IPv4 address', 'https://203.0.113.7/x', {}, 'DOWNLOAD_HOST_NOT_ALLOWED', /IP address/],
        ['an IPv6 address', 'https://[2001:db8::1]/x', {}, 'DOWNLOAD_HOST_NOT_ALLOWED', /IP address/],
        ['a host not on the list', 'https://files.evil.example/x', {}, 'DOWNLOAD_HOST_NOT_ALLOWED', /files\.evil\.example, which is not on the list/],
        ['a look-alike', 'https://byteimg.com.evil.example/x', {}, 'DOWNLOAD_HOST_NOT_ALLOWED', /not on the list/],
        ['userinfo that hides the host', 'https://files.byteimg.com@evil.example/x', {}, 'DOWNLOAD_LINK_INVALID', /user name or password/],
        ['too long', `https://files.byteimg.com/${'a'.repeat(5000)}`, {}, 'DOWNLOAD_LINK_INVALID', /characters long/],
    ];
    for (const [label, address, options, code, pattern] of cases) {
        let error = null;
        try { checkAddress(address, HOSTS, { first: true, ...options }); } catch (e) { error = e; }
        assert.ok(error instanceof DyError, label);
        assert.equal(error.code, code, `${label}: ${error.message}`);
        assert.match(error.message, pattern, label);
        assert.match(error.message, /nothing was requested|characters long|not a URL/, label);
        assert.doesNotMatch(`${error.message}${error.hint}`, /x-signature|x-expires|\/obj\/some|user:pass|user@|:pw@/, `${label}: no secret in the error`);
    }
});

test('a host that is refused is named in the hint exactly, so that the operator can allow that one — and the link is not shown', async () => {
    const error = await refuses(get(script(ok()), { suffixes: ['jinritemai.com'] }), 'DOWNLOAD_HOST_NOT_ALLOWED', /files\.byteimg\.com, which is not on the list of file hosts \(jinritemai\.com\)/);
    assert.match(error.hint, /--download-host files\.byteimg\.com/);
    assert.match(error.hint, /credential/);
});

// ---- the content ----------------------------------------------------------------------------------------------------------------------------------------

test('verifyContent: what is a report — a workbook, an archive, an old workbook, delimited text — and what is not', () => {
    const book = verifyContent(XLSX, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.deepEqual(book, { kind: 'xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', sheets: 1, entries: 6 });
    assert.equal(verifyContent(XLSX, 'application/octet-stream').kind, 'xlsx');
    assert.equal(verifyContent(XLSX, undefined).kind, 'xlsx');
    assert.equal(verifyContent(XLSX, 'application/zip; charset=binary').type, 'application/zip');
    assert.deepEqual(verifyContent(zip([{ name: 'a.csv', data: 'x,y\n1,2\n' }]), 'application/zip'), { kind: 'zip', type: 'application/zip', entries: 1 });
    assert.equal(verifyContent(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3]), 'application/vnd.ms-excel').kind, 'xls');
    for (const [encoding, type] of [['utf8', 'text/csv; charset=utf-8'], ['utf8-bom', 'text/csv'], ['gbk', 'application/octet-stream'], ['utf16le-bom', 'text/plain'], ['utf8', undefined]]) {
        assert.equal(verifyContent(encodeText(csvText([['日期', '消耗'], ['2026-09-01', '1']]), encoding), type).kind, 'csv', encoding);
    }
    assert.equal(verifyContent(Buffer.from('a\tb\n1\t2\n'), 'text/tab-separated-values').kind, 'csv');
    // the two other delimiters the CSV reader finds (a semicolon, a pipe) make a CSV as well
    assert.equal(verifyContent(Buffer.from('a;b\n1;2\n'), 'text/csv').kind, 'csv');
    assert.equal(verifyContent(Buffer.from('a|b\n1|2\n'), 'text/plain').kind, 'csv');
    // a header line of a wide report is several KiB before the first line break
    const wide = Buffer.from(`${Array.from({ length: 800 }, (_, i) => `column-name-${i}`).join(',')}\r\n${Array.from({ length: 800 }, (_, i) => i).join(',')}\r\n`);
    assert.ok(wide.indexOf('\r') > 8192);
    assert.equal(verifyContent(wide, 'text/csv').kind, 'csv');
});

test('verifyContent: a workbook packed by a writer that deflates its directory entries (the Java class library does) is a workbook, and reads as a table', () => {
    const directories = ['_rels/', 'xl/', 'xl/_rels/', 'xl/worksheets/'].map((name) => ({ name, rawData: Buffer.from([3, 0]) }));
    const book = xlsx({ sheets: [{ name: 'S', rows: [['a'], ['1']] }], extraParts: directories });
    assert.deepEqual(verifyContent(book, 'application/octet-stream'), { kind: 'xlsx', type: 'application/octet-stream', sheets: 1, entries: 10 });
    const table = parseTable(book);
    assert.deepEqual([table.header, table.rows], [['a'], [['1']]]);
});

test('verifyContent refuses: empty, an error page by its type or by its bytes (the bytes decide), JSON, binary data, text that is no table, text in no encoding it reads, a damaged archive', () => {
    const code = (fn, expected, pattern) => {
        let error = null;
        try { fn(); } catch (e) { error = e; }
        assert.ok(error instanceof DyError, `a DyError (got ${error?.stack})`);
        assert.equal(error.code, expected, error.message);
        if (pattern) assert.match(error.message, pattern);
        assert.match(error.message, /nothing was saved|damaged|corrupt|checksum|inflate|end-of-archive|truncated|central directory|local header|entry|part|archive/i);
        assert.doesNotMatch(error.message, /secret|12345/, 'the content is never quoted');
    };
    code(() => verifyContent(Buffer.alloc(0), 'text/csv'), 'DOWNLOAD_EMPTY');
    for (const type of ['text/html', 'text/html; charset=utf-8', 'application/json', 'application/xml', 'text/xml', 'application/xhtml+xml', 'application/problem+json'.replace('json', 'xml'), 'text/javascript', 'image/png', 'application/pdf', 'video/mp4']) {
        code(() => verifyContent(XLSX, type), 'DOWNLOAD_NOT_REPORT', /not a report file/);
    }
    // the server called an error page a spreadsheet: the bytes win
    code(() => verifyContent(Buffer.from('<!doctype html><html><body>secret 12345</body></html>'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), 'DOWNLOAD_NOT_REPORT', /HTML or XML page/);
    code(() => verifyContent(Buffer.from('{"code":10008,"msg":"secret 12345"}'), 'application/octet-stream'), 'DOWNLOAD_NOT_REPORT', /JSON/);
    code(() => verifyContent(Buffer.from([1, 2, 0, 3, 4, 5]), 'application/octet-stream'), 'DOWNLOAD_FORMAT_UNKNOWN');
    code(() => verifyContent(Buffer.from('just a sentence without any table in it'), 'text/plain'), 'DOWNLOAD_FORMAT_UNKNOWN');
    code(() => verifyContent(Buffer.from('one,line,no,break'), 'text/csv'), 'DOWNLOAD_FORMAT_UNKNOWN');
    code(() => verifyContent(Buffer.from([0x61, 0x2c, 0xff, 0x62, 0x0a]), 'text/csv'), 'DOWNLOAD_FORMAT_UNKNOWN', /no encoding this tool reads/);
    const truncated = XLSX.subarray(0, XLSX.length - 30);
    code(() => verifyContent(truncated, 'application/octet-stream'), 'FILE_CORRUPT');
    const noWorkbook = zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: '<d/>' }]);
    code(() => verifyContent(noWorkbook, 'application/octet-stream'), 'FILE_NOT_A_TABLE', /not a spreadsheet/);
    // an Office package that names its main part and is no spreadsheet at all (a Word document): no worksheet, so no report — it is not saved as a workbook of 0 sheets
    const wordDocument = zip([
        { name: '[Content_Types].xml', data: '<Types/>' },
        { name: '_rels/.rels', data: '<Relationships><Relationship Id="r" Type="http://x/officeDocument" Target="word/document.xml"/></Relationships>' },
        { name: 'word/document.xml', data: '<w:document xmlns:w="x"><w:body/></w:document>' },
    ]);
    code(() => verifyContent(wordDocument, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), 'DOWNLOAD_NOT_REPORT', /no worksheet/);
    code(() => verifyContent(zip([{ name: '../evil.csv', data: 'a,b\n' }]), 'application/zip'), 'FILE_UNSAFE');
});

// ---- the request ----------------------------------------------------------------------------------------------------------------------------------------

test('one plain GET: no cookie, no credential, no authorization, redirects by hand, the page\'s Referer, the tool\'s user agent — and the bytes, the host, the type and the size come back', async () => {
    const fake = script(ok(XLSX, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-length': String(XLSX.length) }));
    const got = await get(fake);
    assert.equal(fake.calls.length, 1);
    const { url, init } = fake.calls[0];
    assert.equal(url, link(), 'the link is requested as given');
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.credentials, 'omit');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(Object.keys(init.headers).sort(), ['accept', 'referer', 'user-agent']);
    assert.equal(init.headers.accept, '*/*');
    assert.equal(init.headers.referer, 'https://qianchuan.jinritemai.com/');
    assert.match(init.headers['user-agent'], /^Mozilla\/5\.0/);
    assert.ok(!('cookie' in init.headers) && !('authorization' in init.headers) && !('origin' in init.headers));
    assert.ok(got.bytes.equals(XLSX));
    assert.deepEqual({ host: got.host, hops: got.hops, status: got.status, upgraded: got.upgraded, contentType: got.contentType, contentLength: got.contentLength },
        { host: 'files.byteimg.com', hops: 0, status: 200, upgraded: false, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', contentLength: XLSX.length });
    // no Referer asked for → none sent
    const bare = script(ok());
    await get(bare, { referer: undefined });
    assert.ok(!('referer' in bare.calls[0].init.headers));
});

test('an http:// link is requested as https:// (the page does the same); a redirect to http:// is refused', async () => {
    const fake = script(ok());
    const got = await downloadFile(link().replace('https:', 'http:'), { suffixes: HOSTS, maxBytes: 1e7, timeoutMs: 5000, ctx: { fetch: fake.send, env: {} } });
    assert.ok(fake.calls[0].url.startsWith('https://'));
    assert.equal(got.upgraded, true);
    const down = script(redirect('http://files.byteimg.com/other'), ok());
    await refuses(get(down), 'DOWNLOAD_LINK_INVALID', /redirect uses the scheme http/);
    assert.equal(down.calls.length, 1, 'the insecure address was never requested');
});

test('redirects are followed by hand and every address is checked BEFORE it is requested: an allowed host is followed, a host that is not allowed is not, nor an IP address or another port', async () => {
    const chain = script(redirect('https://cdn2.byteimg.com/a'), redirect('/relative/path?x=1', 301), ok());
    const got = await get(chain);
    assert.equal(got.hops, 2);
    assert.deepEqual(chain.calls.map((c) => new URL(c.url).host), ['files.byteimg.com', 'cdn2.byteimg.com', 'cdn2.byteimg.com']);
    assert.equal(chain.calls[2].url, 'https://cdn2.byteimg.com/relative/path?x=1', 'a relative Location is resolved against the address it came from');
    assert.equal(got.host, 'cdn2.byteimg.com', 'the host that delivered the file is the one reported');
    for (const [to, code] of [
        ['https://evil.example/x', 'DOWNLOAD_HOST_NOT_ALLOWED'], ['https://203.0.113.7/x', 'DOWNLOAD_HOST_NOT_ALLOWED'], ['https://files.byteimg.com:8443/x', 'DOWNLOAD_HOST_NOT_ALLOWED'],
        ['ftp://files.byteimg.com/x', 'DOWNLOAD_LINK_INVALID'], ['https://user:pw@files.byteimg.com/x', 'DOWNLOAD_LINK_INVALID'],
    ]) {
        const fake = script(redirect(to), ok());
        await refuses(get(fake), code, /redirect/);
        assert.equal(fake.calls.length, 1, `${to}: not requested`);
    }
    for (const status of [301, 302, 303, 307, 308]) {
        const fake = script(redirect('https://files.byteimg.com/next', status), ok());
        assert.equal((await get(fake)).hops, 1, `${status} is followed`);
    }
});

test('too many redirects, a redirect with no Location or an unusable one, and a redirect to a login page are each their own failure', async () => {
    const loop = script(redirect('https://files.byteimg.com/again'));
    await refuses(get(loop), 'DOWNLOAD_REDIRECT', /more than 4 redirects/);
    assert.equal(loop.calls.length, DOWNLOAD_LIMITS.maxRedirects + 1);
    await refuses(get(script(new Response(null, { status: 302 }))), 'DOWNLOAD_REDIRECT', /no Location/);
    await refuses(get(script(redirect('http://[bad'))), 'DOWNLOAD_REDIRECT', /not a URL/);
    for (const to of ['https://sso.jinritemai.com/login?back=1', 'https://qianchuan.jinritemai.com/login', 'https://passport.byteimg.com/x']) {
        const fake = script(redirect(to), ok());
        const error = await refuses(get(fake, { suffixes: ['byteimg.com', 'jinritemai.com'] }), 'DOWNLOAD_NEEDS_LOGIN', /needs a login, and the fetch sends none/);
        assert.match(error.hint, /report-download-status/);
        assert.equal(fake.calls.length, 1);
    }
});

test('a wall is exit 76 whoever sends it — 429, the verification headers, a redirect to a verification page — and the run stops there', async () => {
    await refuses(get(script(new Response('slow down', { status: 429 }))), 'RISK_CONTROL', /rate-limit — HTTP 429/, EXIT.RISK);
    await refuses(get(script(new Response('x', { status: 200, headers: { 'x-vc-bdturing-parameters': 'abc' } }))), 'RISK_CONTROL', /verification header/, EXIT.RISK);
    await refuses(get(script(redirect('https://verify.snssdk.com/captcha?x=1'))), 'RISK_CONTROL', /redirect to a verification page/, EXIT.RISK);
    const error = await refuses(get(script(new Response('x', { status: 429 }))), 'RISK_CONTROL', /files\.byteimg\.com/, EXIT.RISK);
    assert.match(error.hint, /do not retry/);
});

test('an error status is reported with its number and a reading of it, never with the body: 403 (an expired or login-bound link), 404 / 410 (gone), 5xx', async () => {
    await refuses(get(script(new Response('<html>secret page</html>', { status: 403 }))), 'DOWNLOAD_HTTP_STATUS', /HTTP 403.*expired, or it needs a login that this fetch does not carry/);
    await refuses(get(script(new Response('', { status: 401 }))), 'DOWNLOAD_HTTP_STATUS', /HTTP 401/);
    await refuses(get(script(new Response('', { status: 404 }))), 'DOWNLOAD_HTTP_STATUS', /HTTP 404: the file is gone/);
    await refuses(get(script(new Response('', { status: 410 }))), 'DOWNLOAD_HTTP_STATUS', /HTTP 410: the file is gone/);
    const server = await refuses(get(script(new Response('', { status: 503 }))), 'DOWNLOAD_HTTP_STATUS', /HTTP 503/);
    assert.match(server.hint, /Nothing was retried/);
    // 206, 204 and the like are not the file
    await refuses(get(script(new Response('abc', { status: 206 }))), 'DOWNLOAD_HTTP_STATUS', /HTTP 206/);
    await refuses(get(script(new Response(null, { status: 204 }))), 'DOWNLOAD_HTTP_STATUS', /HTTP 204/);
});

test('size: a declared length over the ceiling is refused without reading the body; a body that grows past it while it is counted is stopped; exactly the ceiling is accepted', async () => {
    let read = false;
    const big = new Response(new ReadableStream({ pull(c) { read = true; c.enqueue(new Uint8Array(10)); } }, { highWaterMark: 0 }), { status: 200, headers: { 'content-length': '5000' } });
    await refuses(get(script(big), { maxBytes: 1000 }), 'DOWNLOAD_TOO_LARGE', /says the file is 5000 bytes, more than the 1000 allowed/);
    assert.equal(read, false, 'the body of a file that announces itself too large is never read');
    // no length announced: counted as it comes
    // (a stream that is long but not endless: a reader that fails to stop it gets 40 000 bytes and no more, so a broken ceiling is a failed test and not a runaway process)
    let pulls = 0;
    const endless = new Response(new ReadableStream({ pull(c) { pulls += 1; if (pulls > 100) c.close(); else c.enqueue(new Uint8Array(400)); } }, { highWaterMark: 0 }), { status: 200 });
    await refuses(get(script(endless), { maxBytes: 1000 }), 'DOWNLOAD_TOO_LARGE', /larger than the 1000 bytes allowed/);
    assert.ok(pulls < 10, `the stream was cancelled soon after the ceiling (${pulls} pulls)`);
    // exactly at the ceiling, with and without a declared length
    const exact = XLSX.length;
    assert.equal((await get(script(ok(XLSX)), { maxBytes: exact })).bytes.length, exact);
    assert.equal((await get(script(ok(XLSX, { 'content-length': String(exact) })), { maxBytes: exact })).bytes.length, exact);
    await refuses(get(script(ok(XLSX)), { maxBytes: exact - 1 }), 'DOWNLOAD_TOO_LARGE');
});

test('a body that stops short of what the host announced is refused as incomplete; with a content encoding the announced length is of the encoded body and is not compared', async () => {
    const short = new Response(XLSX.subarray(0, 100), { status: 200, headers: { 'content-length': String(XLSX.length) } });
    await refuses(get(script(short)), 'DOWNLOAD_INCOMPLETE', new RegExp(`delivered 100 of the ${XLSX.length} bytes it announced`));
    const encoded = new Response(XLSX, { status: 200, headers: { 'content-length': '9999', 'content-encoding': 'gzip' } });
    assert.ok((await get(script(encoded))).bytes.equals(XLSX));
    assert.equal((await get(script(new Response(XLSX, { status: 200, headers: { 'content-length': String(XLSX.length), 'content-encoding': 'identity' } })))).contentLength, XLSX.length);
    // a body that breaks off with an error
    let turns = 0;
    const broken = new Response(new ReadableStream({ pull(c) { turns += 1; if (turns === 1) c.enqueue(new Uint8Array(10)); else c.error(Object.assign(new TypeError('terminated'), { cause: { code: 'UND_ERR_SOCKET' } })); } }, { highWaterMark: 0 }), { status: 200 });
    await refuses(get(script(broken)), 'DOWNLOAD_INCOMPLETE', /broke off after 10 bytes \(UND_ERR_SOCKET\)/);
});

test('no answer: a timeout of the request or of the body, a connection that cannot be made, a failure inside fetch whose own message quotes the link — none of them shows the link', async () => {
    const quiet = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    await refuses(get(script(quiet), { timeoutMs: 30 }), 'DOWNLOAD_TIMEOUT', /did not answer within/);
    const stalls = (url, init) => new Response(new ReadableStream({ pull: () => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))) }), { status: 200 });
    await refuses(get(script(stalls), { timeoutMs: 30 }), 'DOWNLOAD_TIMEOUT', /stopped sending within/);
    const refusedConnection = Object.assign(new TypeError(`fetch failed for ${link()}`), { cause: { code: 'ECONNREFUSED', message: link() } });
    await refuses(get(script(refusedConnection)), 'DOWNLOAD_FAILED', /failed \(ECONNREFUSED\); nothing was saved/);
    const reset = Object.assign(new TypeError(`fetch failed ${link()}`), { cause: { code: 'ECONNRESET' } });
    await refuses(get(script(reset)), 'DOWNLOAD_FAILED', /failed \(ECONNRESET\)/);
    await refuses(get(script(new Error(link()))), 'DOWNLOAD_FAILED', /failed \(network error\)/);
});

test('the request ledger (DY_REQUEST_LOG) gets one line per request, with the host and nothing of the link; a connection that could not be made is not counted', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-ledger-')), 'requests.jsonl');
    const env = { DY_REQUEST_LOG: file };
    const ctxOf = (fake) => ({ fetch: fake.send, env, command: 'qianchuan report-download-fetch' });
    await downloadFile(link(), { suffixes: HOSTS, maxBytes: 1e7, timeoutMs: 5000, ctx: ctxOf(script(redirect('https://cdn2.byteimg.com/a'), ok())) });
    await refuses(downloadFile(link(), { suffixes: HOSTS, maxBytes: 1e7, timeoutMs: 5000, ctx: ctxOf(script(new Response('', { status: 403 }))) }), 'DOWNLOAD_HTTP_STATUS');
    await refuses(downloadFile(link(), { suffixes: HOSTS, maxBytes: 1e7, timeoutMs: 5000, ctx: ctxOf(script(Object.assign(new TypeError('x'), { cause: { code: 'ENOTFOUND' } }))) }), 'DOWNLOAD_FAILED');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.transport, l.site, l.method, l.path, l.status, l.answered, l.purpose, l.command]), [
        ['file', 'qianchuan', 'GET', 'https://file.invalid/files.byteimg.com', 302, true, 'file-download', 'qianchuan report-download-fetch'],
        ['file', 'qianchuan', 'GET', 'https://file.invalid/cdn2.byteimg.com', 200, true, 'file-download', 'qianchuan report-download-fetch'],
        ['file', 'qianchuan', 'GET', 'https://file.invalid/files.byteimg.com', 403, true, 'file-download', 'qianchuan report-download-fetch'],
    ]);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), new RegExp(`${CANARY}|x-signature|obj/some`));
});

test('without DY_REQUEST_LOG nothing is logged and the download still works', async () => {
    assert.equal((await get(script(ok()))).status, 200);
});

// ---- real sockets ---------------------------------------------------------------------------------------------------------------------------------------

/** A local HTTP server and a fetch that sends the https address of the file host to it. */
async function serve(handler) {
    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const send = (url, init) => {
        const u = new URL(url);
        return fetch(`http://127.0.0.1:${port}${u.pathname}${u.search}`, init);
    };
    return { send, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }), port };
}

test('over a real socket: a large body arrives whole, in pieces; a gzip body is decoded; a body cut off by the server is incomplete; a stalled body times out', async () => {
    const body = Buffer.concat([XLSX, Buffer.alloc(3_000_000, 7)]);
    const server = await serve((req, res) => {
        if (req.url.startsWith('/whole')) {
            res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(body.length) });
            for (let at = 0; at < body.length; at += 65_536) res.write(body.subarray(at, at + 65_536));
            res.end();
        } else if (req.url.startsWith('/gzip')) {
            res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-encoding': 'gzip' });
            res.end(zlib.gzipSync(XLSX));
        } else if (req.url.startsWith('/redir')) {
            res.writeHead(302, { location: 'https://cdn2.byteimg.com/whole?sig=2' });
            res.end();
        } else if (req.url.startsWith('/cut')) {
            res.writeHead(200, { 'content-length': String(body.length) });
            res.write(body.subarray(0, 100_000));
            setTimeout(() => res.destroy(), 20);
        } else {
            res.writeHead(200, { 'content-length': '1000000' });
            res.write(Buffer.alloc(10));
        }
    });
    try {
        const ctx = { fetch: server.send, env: {} };
        const options = { suffixes: HOSTS, maxBytes: 50_000_000, timeoutMs: 5000, ctx };
        const whole = await downloadFile('https://files.byteimg.com/whole?sig=1', options);
        assert.ok(whole.bytes.equals(body));
        assert.equal(whole.contentLength, body.length);
        assert.ok((await downloadFile('https://files.byteimg.com/gzip?sig=1', options)).bytes.equals(XLSX));
        // a redirect over a real socket: fetch with redirect: 'manual' hands back the 302 itself, and the second address is checked and requested
        const redirected = await downloadFile('https://files.byteimg.com/redir?sig=1', options);
        assert.equal(redirected.hops, 1);
        assert.equal(redirected.host, 'cdn2.byteimg.com');
        assert.ok(redirected.bytes.equals(body));
        await refuses(downloadFile('https://files.byteimg.com/cut?sig=1', options), 'DOWNLOAD_INCOMPLETE', /broke off|delivered/);
        await refuses(downloadFile('https://files.byteimg.com/stall?sig=1', { ...options, timeoutMs: 150 }), 'DOWNLOAD_TIMEOUT', /stopped sending within/);
    } finally {
        await server.close();
    }
});
