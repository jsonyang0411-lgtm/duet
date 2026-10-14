import { test } from 'node:test';
import assert from 'node:assert/strict';
import util from 'node:util';
import { Credentials, Redactor } from '../src/commands/qianchuan/vod-secrets.mjs';

// The temporary credentials of the 素材 uploader (the answer of GET /ad/api/creation/material/auth-key: AccessKeyId, SecretAccessKey, SessionToken — media-spec-A 2.3) live in memory for the
// length of ONE command (decision D2 of the media-upload build). They must never reach a result, a note, an error message, the request log or a file: the holder below has no field a
// serializer can see, prints as a placeholder however it is printed, and signs without ever handing a secret back; the redactor removes every secret value (and the opaque strings the
// platform hands out for one upload) from words that come from the platform before those words are shown. Every credential here is made up and says so.

const AK = 'AKFAKEACCESSKEYID0001';
const SK = 'FAKE-SECRET-ACCESS-KEY-FOR-TESTS-ONLY';
const TOKEN = 'FAKE-SESSION-TOKEN-FOR-TESTS-ONLY';
const result = (over = {}) => ({ AccessKeyId: AK, SecretAccessKey: SK, SessionToken: TOKEN, CurrentTime: '2026-10-13T07:15:30+08:00', ...over });

test('fromTokenResult: the three secrets the SDK reads (the key id may be spelled AccessKeyID), every one text that says something', () => {
    const ok = Credentials.fromTokenResult(result());
    assert.equal(ok.ok, true);
    assert.ok(ok.credentials instanceof Credentials);
    assert.equal(Credentials.fromTokenResult(result({ AccessKeyId: undefined, AccessKeyID: AK })).ok, true, 'the other spelling the SDK accepts');
    for (const [label, given] of [
        ['no key id', result({ AccessKeyId: undefined })], ['empty key id', result({ AccessKeyId: '' })], ['no secret', result({ SecretAccessKey: undefined })],
        ['no token', result({ SessionToken: undefined })], ['a number for the token', result({ SessionToken: 12345678 })], ['a line break in the token', result({ SessionToken: 'a\nb' })],
        ['a token of 5000 characters', result({ SessionToken: 'x'.repeat(5000) })], ['not an object', 'text'], ['a list', [1, 2]], ['null', null], ['nothing', undefined],
    ]) {
        const r = Credentials.fromTokenResult(given);
        assert.equal(r.ok, false, label);
        assert.ok(Array.isArray(r.problems) && r.problems.length >= 1, label);
        // the problems name the field, never a value
        for (const secret of [AK, SK, TOKEN]) assert.ok(!JSON.stringify(r.problems).includes(secret), `${label}: a secret is in the problems`);
    }
});

test('a Credentials value shows nothing however it is shown: JSON, util.inspect, string conversion, spread, Object.keys, structuredClone, a template string, an Error message', () => {
    const { credentials } = Credentials.fromTokenResult(result());
    const shown = [
        JSON.stringify(credentials), JSON.stringify({ wrapped: credentials, list: [credentials] }), util.inspect(credentials, { depth: 5, showHidden: true }), util.inspect({ a: { b: credentials } }, { depth: 9 }),
        String(credentials), `${credentials}`, JSON.stringify({ ...credentials }), JSON.stringify(Object.keys(credentials)), JSON.stringify(Object.getOwnPropertyNames(credentials)),
        JSON.stringify(Object.getOwnPropertySymbols(credentials).map(String)), JSON.stringify(structuredClone({ ...credentials })), new Error(`failed with ${credentials}`).message,
        util.format('%s %j %o %O', credentials, credentials, credentials, credentials),
    ];
    for (const text of shown) {
        for (const secret of [AK, SK, TOKEN]) assert.ok(!text.includes(secret), `a secret is in: ${text.slice(0, 80)}`);
    }
    assert.equal(String(credentials), '[credentials]');
    assert.equal(JSON.stringify(credentials), '"[credentials]"');
    assert.equal(util.inspect(credentials), '[credentials]');
});

test('sign: the headers of a signed VOD request — X-Amz-Date, x-amz-security-token, X-Amz-Content-Sha256 only with a body, and Authorization last — signed with the service and region it is told', () => {
    const { credentials } = Credentials.fromTokenResult(result());
    const now = Date.UTC(2026, 9, 13, 7, 15, 30, 123);
    const apply = credentials.sign({ method: 'GET', query: [['Action', 'ApplyUploadInner'], ['Version', '2020-11-19']], now, region: 'cn', service: 'vod' });
    assert.deepEqual(apply.map(([k]) => k), ['X-Amz-Date', 'x-amz-security-token', 'Authorization']);
    assert.equal(apply[0][1], '20261013T071530Z');
    assert.equal(apply[1][1], TOKEN, 'the session token travels in its header, as the protocol has it');
    assert.match(apply[2][1], new RegExp(`^AWS4-HMAC-SHA256 Credential=${AK}/20261013/cn/vod/aws4_request, SignedHeaders=x-amz-date;x-amz-security-token, Signature=[0-9a-f]{64}$`));
    const commit = credentials.sign({ method: 'POST', query: [['Action', 'CommitUploadInner']], body: '{"a":1}', now, region: 'cn', service: 'vod' });
    assert.deepEqual(commit.map(([k]) => k), ['X-Amz-Date', 'x-amz-security-token', 'X-Amz-Content-Sha256', 'Authorization']);
    assert.equal(commit[2][1], '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862', 'the SHA-256 of the body text (derived with python3)');
    assert.match(commit[3][1], /SignedHeaders=x-amz-content-sha256;x-amz-date;x-amz-security-token,/);
    // the secret key itself is in none of the headers
    for (const [, value] of [...apply, ...commit]) assert.ok(!value.includes(SK), 'the secret access key is not sent');
});

test('secretValues: the three values, for the redactor and for nothing else', () => {
    const { credentials } = Credentials.fromTokenResult(result());
    assert.deepEqual(credentials.secretValues().sort(), [AK, SK, TOKEN].sort());
});

test('Redactor.scrub replaces every secret it was given, wherever it sits and however often, longest first, and leaves the rest of the words alone', () => {
    const redactor = new Redactor();
    redactor.add(AK, SK, TOKEN, 'the-upload-Auth-string-0001', 'SESSIONKEY-0001');
    const said = `The Access Key Id ${AK} you provided is invalid (signature of ${SK} / ${TOKEN}); Auth the-upload-Auth-string-0001 and SESSIONKEY-0001, again ${AK}.`;
    const out = redactor.scrub(said);
    for (const s of [AK, SK, TOKEN, 'the-upload-Auth-string-0001', 'SESSIONKEY-0001']) assert.ok(!out.includes(s), s);
    assert.equal(out, 'The Access Key Id <credential> you provided is invalid (signature of <credential> / <credential>); Auth <credential> and <credential>, again <credential>.');
    // a secret that contains another: the longer one goes first, so no tail of it is left behind
    const nested = new Redactor();
    nested.add('abcdefgh', 'abcdefghijklmnop');
    assert.equal(nested.scrub('x abcdefghijklmnop y abcdefgh z'), 'x <credential> y <credential> z');
    // values too short to be a secret are not added (they would eat ordinary words); non-text is ignored
    const sloppy = new Redactor();
    sloppy.add('12', '', 'short', undefined, null, 5, {});
    assert.equal(sloppy.scrub('12 short words'), '12 short words');
    assert.equal(sloppy.size, 0);
    assert.equal(new Redactor().scrub(undefined), '');
    assert.equal(new Redactor().scrub(null), '');
});

test('Redactor.scrubDeep does the same to every string in a value (keys too), and returns a copy', () => {
    const redactor = new Redactor();
    redactor.add(SK, TOKEN);
    const value = { message: `bad ${SK}`, list: [`${TOKEN}`, 3, { [TOKEN]: 'x' }], n: 7, none: null };
    const copy = redactor.scrubDeep(value);
    assert.ok(!JSON.stringify(copy).includes(SK) && !JSON.stringify(copy).includes(TOKEN));
    assert.deepEqual(copy, { message: 'bad <credential>', list: ['<credential>', 3, { '<credential>': 'x' }], n: 7, none: null });
    assert.ok(JSON.stringify(value).includes(SK), 'the original is untouched');
});

test('a Redactor does not show what it holds either', () => {
    const redactor = new Redactor();
    redactor.add(SK, TOKEN);
    for (const text of [JSON.stringify(redactor), util.inspect(redactor, { depth: 5, showHidden: true }), String(redactor), JSON.stringify({ ...redactor })]) {
        assert.ok(!text.includes(SK) && !text.includes(TOKEN), text.slice(0, 60));
    }
});
