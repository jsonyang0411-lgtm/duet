import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { MIB, readApplyAnswer, readCommitAnswer, readStoreAnswer } from '../src/commands/qianchuan/vod-protocol.mjs';
import { Credentials } from '../src/commands/qianchuan/vod-secrets.mjs';
import { runVodStages } from '../src/commands/qianchuan/vod-stages.mjs';
import { fakeVodStore } from './media-fakes.mjs';
import { LONG_SECRETS, fillerWords, longSecret } from './media-fixtures.mjs';

// REVIEW FINDING S-01 (high) of the media-upload build: the platform's refusal text was cut to 300 characters BEFORE the Redactor saw it, so a secret that the platform quotes and that
// straddles the cut was left as a PREFIX, which an exact-match Redactor cannot match: the front of the session token, the store's Auth or the session key reached the result. The words are
// now scrubbed WHOLE and cut afterwards. The secrets here are as long as real ones (a session token is hundreds of characters); the made-up strings say FAKE in them and mean nothing.

const LONG = LONG_SECRETS;
const OFFSETS = [0, 120, 280, 299];
const filler = fillerWords;

const FILES = new Map();
function fileOf(size) {
    if (!FILES.has(size)) {
        const bytes = crypto.randomBytes(Math.min(size, 65536));
        const whole = Buffer.alloc(size);
        for (let i = 0; i < size; i += bytes.length) bytes.copy(whole, i, 0, Math.min(bytes.length, size - i));
        FILES.set(size, whole);
    }
    const whole = FILES.get(size);
    return { size, readRange: (start, end) => whole.subarray(start, end) };
}
// 5 MiB + 1 byte is the smallest file that is uploaded in parts (init, ONE part, finish)
const MULTIPART = 5 * MIB + 1;

/** Which secrets a platform could quote at each stage: the credentials from the start, the store's Auth and the session key once the apply answered. */
const CASES = [
    { stage: 'apply', size: 3000, secrets: ['token', 'sk'] },
    { stage: 'init', size: MULTIPART, secrets: ['token', 'auth', 'sessionKey'] },
    { stage: 'upload', size: 3000, secrets: ['token', 'auth', 'sessionKey'] },
    { stage: 'part', size: MULTIPART, part: 1, secrets: ['token', 'auth', 'sessionKey'] },
    { stage: 'finish', size: MULTIPART, secrets: ['token', 'auth', 'sessionKey'] },
    { stage: 'commit', size: 3000, secrets: ['token', 'sk', 'auth', 'sessionKey'] },
];

/** Does `text` hold a piece of `secret` big enough to be a leak: its first 16 characters, its last 16 or the whole of it? */
const leaks = (text, secret) => text.includes(secret.slice(0, 16)) || text.includes(secret.slice(-16)) || text.includes(secret);

function machine(fault, size) {
    const vod = fakeVodStore({ faults: [fault], credentials: { sk: LONG.sk, token: LONG.token }, auth: LONG.auth, sessionKey: LONG.sessionKey });
    const { credentials } = Credentials.fromTokenResult({ AccessKeyId: LONG.ak, SecretAccessKey: LONG.sk, SessionToken: LONG.token });
    return runVodStages({ size, readRange: fileOf(size).readRange, credentials, userId: '1234567890123456', send: async (request) => vod.handle(request) });
}

test('a platform refusal that quotes a long secret at any offset of its words — 0, 120, 280, 299 — shows none of it, at every stage and for every secret it could know, in both fields a store uses', async () => {
    let checked = 0;
    for (const { stage, size, part, secrets } of CASES) {
        for (const name of secrets) {
            for (const offset of OFFSETS) {
                for (const field of stage === 'apply' || stage === 'commit' ? ['message'] : ['message', 'msg']) {
                    const text = `${filler(offset)}${LONG[name]} the end`;
                    const label = `${stage}${part ?? ''} / ${name} quoted at ${offset} / ${field}`;
                    const result = await machine({ stage, mode: 'refuse-text', text, field, ...(part ? { part } : {}) }, size);
                    assert.equal(result.status, 'failed', label);
                    assert.equal(result.failure.stage, stage, label);
                    assert.equal(result.failure.kind, 'refused', label);
                    const printed = JSON.stringify(result);
                    for (const [which, secret] of Object.entries(LONG)) assert.ok(!leaks(printed, secret), `${label}: a piece of ${which} is in the result`);
                    if (offset <= 120) assert.match(result.failure.message, /<credential>/, `${label}: the secret is shown as <credential>`);
                    assert.ok(result.failure.message.length <= 301, `${label}: the words are still cut`);
                    checked += 1;
                }
            }
        }
    }
    assert.equal(checked, 120, 'scenarios: 2 secrets at the apply, 3 at each of four stages in two fields, 4 at the commit, each at four offsets');
});

test('the readers hand the platform\'s words on whole (cut only far above what a message can be, for memory): the cut for the eye is made AFTER the scrub, by the one who shows them', () => {
    const words = `${filler(100)}${LONG.token}`;
    const apply = readApplyAnswer({ ResponseMetadata: { Error: { CodeN: 100026, Code: 'InvalidParameter', Message: words } } });
    assert.equal(apply.kind, 'refused');
    assert.equal(apply.error.message, words, 'a refusal of the apply is not cut at 300 characters');
    const commit = readCommitAnswer({ ResponseMetadata: { Error: { CodeN: 1, Code: 'X', Message: words } } });
    assert.equal(commit.error.message, words);
    const store = readStoreAnswer({ code: 4024, message: words });
    assert.equal(store.message, words, 'nor is the store\'s');
    assert.equal(readStoreAnswer({ code: 4024, msg: words }).message, words);
    const huge = readStoreAnswer({ code: 4024, message: 'z '.repeat(500000) });
    assert.ok(huge.message.length > 100000 && huge.message.length <= 262145, `a message of a million characters is cut for memory only (${huge.message.length})`);
});

// ---- REVIEW FINDING S-02 (medium): the Redactor removed only the exact strings it was given -------------------------------------------------------------------------------------------------
// A platform that quotes a secret URL-encoded, in base64, JSON-escaped, in another case, or quotes the Authorization header of the request (the SigV4 signature in it) or the multipart upload id,
// showed it. The Redactor now learns the forms; it also learns the Authorization header of every signed request and the upload id, and the words masks a run of 24 or more base64 or hex
// characters that has a digit, a plus or an equals sign in it (an error code that is a long word is left alone).

import { Redactor } from '../src/commands/qianchuan/vod-secrets.mjs';

const TRICKY = 'Zk+/9aQ=Abc"d\\e_é-12345678'; // plus, slash, equals, a quote, a backslash, a non-ASCII letter
const formsOf = (secret) => {
    const b64 = Buffer.from(secret, 'utf8').toString('base64');
    const json = JSON.stringify(secret).slice(1, -1);
    return {
        raw: secret, upper: secret.toUpperCase(), lower: secret.toLowerCase(), url: encodeURIComponent(secret), urlSlash: encodeURIComponent(secret).replace(/%2F/g, '/'),
        base64: b64, base64NoPad: b64.replace(/=+$/, ''), base64url: b64.replace(/\+/g, '-').replace(/\//g, '_'), json, jsonSlash: json.replace(/\//g, '\\/'),
        jsonAscii: json.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`),
    };
};

test('the Redactor learns every secret in its other spellings: URL-encoded (also with the slashes left), base64 (padded or not, and the URL-safe one), JSON-escaped (also with the slashes escaped and with \\u escapes), and any case', () => {
    for (const secret of [TRICKY, LONG.token, LONG.auth]) {
        const r = new Redactor().add(secret);
        for (const [form, text] of Object.entries(formsOf(secret))) {
            const said = r.scrub(`before ${text} after`);
            assert.equal(said, 'before <credential> after', `${form} of ${secret.slice(0, 6)}…: ${said.slice(0, 80)}`);
        }
    }
    const mixed = new Redactor().add(LONG.token);
    const half = LONG.token.slice(0, 40).toLowerCase() + LONG.token.slice(40).toUpperCase();
    assert.equal(mixed.scrub(`x ${half} y`), 'x <credential> y', 'a mixed-case spelling too');
    assert.equal(new Redactor().add('short').scrub('short'), 'short', 'a secret under 8 characters is still not learned: it would eat ordinary words');
});

test('the Redactor learns the Authorization header of every signed request and its 64-hex signature, and the multipart upload id', () => {
    const signature = 'c'.repeat(32) + 'beef'.repeat(8);
    const header = `AWS4-HMAC-SHA256 Credential=AKFAKEFAKEFAKEFAKE01/20261013/cn/vod/aws4_request, SignedHeaders=x-amz-date;x-amz-security-token, Signature=${signature}`;
    const r = new Redactor();
    r.learnHeaders([['X-Amz-Date', '20261013T071530Z'], ['x-amz-security-token', 'whatever-token-value'], ['authorization', header]]);
    assert.equal(r.scrub(`the signature ${signature} is wrong`), 'the signature <credential> is wrong');
    assert.equal(r.scrub(`you sent ${header} to us`), 'you sent <credential> to us');
    assert.equal(r.scrub('the date 20261013T071530Z is fine'), 'the date 20261013T071530Z is fine', 'what is not secret is left');
    assert.equal(new Redactor().learnHeaders([['Authorization', 'plain store auth value']]).scrub('x plain store auth value y'), 'x <credential> y');
    assert.equal(new Redactor().learnHeaders([['Content-Type', 'application/octet-stream']]).scrub('application/octet-stream'), 'application/octet-stream');
});

test('the words mask a run of 24 or more base64 or hex characters that has a digit, a plus or an equals sign in it — a secret in a spelling nobody listed — and leave a long word alone', () => {
    const r = new Redactor();
    const b64 = 'Q2hhbmdlZCtUb2tlbiBzcGVsbGluZy9ub3RMaXN0ZWQ=';
    assert.equal(r.words(`bad token ${b64} sent`), 'bad token <token> sent');
    assert.equal(r.words(`digest ${'0123456789abcdef'.repeat(4)}`), 'digest <token>');
    assert.equal(r.words('abcdefghij1234567890ABCDEFGH'), '<token>', '24+ with digits');
    assert.equal(r.words('abcdefghij+bcdefghijklmnop'), '<token>', 'a plus');
    assert.equal(r.words('InvalidParameterCombinationException'), 'InvalidParameterCombinationException', 'a long word of letters is an error code, not a secret');
    assert.equal(r.words('abcdefghij12345abcdefgh'), 'abcdefghij12345abcdefgh', '23 characters are below the line');
    assert.equal(r.words('abcdefghij12345abcdefghi'), '<token>', 'and 24 are on it');
    assert.equal(r.words('the key tos-cn-v-0000 was not found'), 'the key tos-cn-v-0000 was not found', 'ordinary text is untouched');
});

/** The stage machine with the real signing: the fake VOD checks the signature, so the Authorization header it quotes is the genuine one. */
function machineWith(fault, size, vodOptions = {}) {
    const vod = fakeVodStore({ faults: [fault], credentials: { sk: LONG.sk, token: LONG.token }, auth: LONG.auth, sessionKey: LONG.sessionKey, ...vodOptions });
    const { credentials } = Credentials.fromTokenResult({ AccessKeyId: LONG.ak, SecretAccessKey: LONG.sk, SessionToken: LONG.token });
    return runVodStages({ size, readRange: fileOf(size).readRange, credentials, userId: '1234567890123456', send: async (request) => vod.handle(request) });
}

test('a refusal that quotes the Authorization header of the apply or the commit — the SigV4 signature in it — shows neither the header nor the signature', async () => {
    for (const stage of ['apply', 'commit']) {
        const result = await machineWith({ stage, mode: 'refuse-echo-auth' }, 3000);
        assert.equal(result.failure.stage, stage);
        const printed = JSON.stringify(result);
        assert.doesNotMatch(printed, /Signature=[0-9a-f]{20}/i, `${stage}: a signature is in the result`);
        assert.doesNotMatch(printed, /[0-9a-f]{40}/, `${stage}: a long hex run is in the result`);
        assert.doesNotMatch(printed, /AWS4-HMAC-SHA256 Credential/, `${stage}: the header is in the result`);
        assert.match(result.failure.message, /SignatureDoesNotMatch/, `${stage}: and the error code is still there to read`);
    }
});

test('a refusal that quotes the multipart upload id of the init answer shows nothing of it', async () => {
    const uploadId = longSecret('FAKEUPLOAD', 80).replace(/[+/]/g, '-');
    for (const stage of ['part', 'finish']) {
        const result = await machineWith({ stage, mode: 'refuse-text', text: `${filler(30)}the upload ${uploadId} is unknown to us` }, MULTIPART, { uploadId });
        assert.equal(result.failure.stage, stage);
        assert.ok(!JSON.stringify(result).includes(uploadId.slice(0, 16)), `${stage}: the upload id is in the result`);
    }
});

test('a refusal that quotes a SHORT multipart upload id — nothing for the long-run mask to catch — shows nothing of it at the part, the finish and the commit: the stage machine teaches it to the redactor when the init answers', async () => {
    const uploadId = 'upl-4f7a19c2d8';
    for (const stage of ['part', 'finish', 'commit']) {
        const result = await machineWith({ stage, mode: 'refuse-text', text: `${filler(30)}the upload ${uploadId} is unknown to us` }, MULTIPART, { uploadId });
        assert.equal(result.failure.stage, stage);
        assert.match(result.failure.message, /is unknown to us/, `${stage}: the platform's other words are still there`);
        assert.ok(!JSON.stringify(result).includes(uploadId), `${stage}: the upload id is in the result`);
    }
});

test('a refusal that quotes the secrets URL-encoded, in base64, lower-cased or JSON-escaped shows none of them, at the apply, the data and the commit', async () => {
    const quoters = {
        url: (s) => encodeURIComponent(s), base64: (s) => Buffer.from(s, 'utf8').toString('base64'), lower: (s) => s.toLowerCase(), json: (s) => JSON.stringify(s).slice(1, -1).replace(/\//g, '\\/'),
    };
    for (const { stage, size, part, secrets } of CASES) {
        for (const name of secrets) {
            for (const [how, quote] of Object.entries(quoters)) {
                const text = `${filler(40)}${quote(LONG[name])} the end`;
                const label = `${stage}${part ?? ''} / ${name} as ${how}`;
                const result = await machineWith({ stage, mode: 'refuse-text', text, ...(part ? { part } : {}) }, size);
                assert.equal(result.failure.stage, stage, label);
                const printed = JSON.stringify(result);
                for (const [which, secret] of Object.entries(LONG)) {
                    for (const [form, spelled] of Object.entries(formsOf(secret))) assert.ok(!leaks(printed, spelled), `${label}: the ${form} form of ${which} is in the result`);
                }
            }
        }
    }
});
