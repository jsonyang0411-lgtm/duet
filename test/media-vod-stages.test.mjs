import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Credentials, Redactor } from '../src/commands/qianchuan/vod-secrets.mjs';
import { MIB, uploadPlan } from '../src/commands/qianchuan/vod-protocol.mjs';
import { runVodStages } from '../src/commands/qianchuan/vod-stages.mjs';
import { FAKE, fakeVodStore } from './media-fakes.mjs';

// The stage machine of the VOD upload: apply -> data (one direct request, or init + parts + finish) -> commit, over an injected `send`. Pure apart from `send`, `readRange` (the file), the
// clock and the random draw. Each request is sent ONCE and never retried; the first failure stops the run and says which stage failed, what the platform answered (by kind and words, with
// every secret removed) and what exists on the platform. The platform here is test/media-fakes.mjs: made up from the specs, it checks every header, CRC and part the way a real one could
// be expected to and records disagreements in `violations`. Nothing in this file has met a real platform.

const { credentials } = Credentials.fromTokenResult({ AccessKeyId: FAKE.AK, SecretAccessKey: FAKE.SK, SessionToken: FAKE.TOKEN });
const SECRETS = [FAKE.AK, FAKE.SK, FAKE.TOKEN, FAKE.AUTH, FAKE.SESSION_KEY];

/** A file of `size` bytes of a repeating, non-trivial pattern, and the reader of it a command would pass. `ranges` records the reads. */
function fileOf(size) {
    const bytes = crypto.randomBytes(Math.min(size, 65536));
    const whole = Buffer.alloc(size);
    for (let i = 0; i < size; i += bytes.length) bytes.copy(whole, i, 0, Math.min(bytes.length, size - i));
    const ranges = [];
    return { size, whole, ranges, readRange: (start, end) => { ranges.push([start, end]); return whole.subarray(start, end); } };
}

function go(file, vodOptions = {}, over = {}) {
    const vod = fakeVodStore(vodOptions);
    const sent = [];
    const redactor = new Redactor();
    const run = runVodStages({
        size: file.size, readRange: file.readRange, credentials, userId: FAKE.USER, redactor, now: Date.now, random: Math.random,
        send: async (request, context) => { sent.push([request.stage, context]); return vod.handle(request); }, ...over,
    });
    return run.then((result) => ({ result, vod, sent, redactor }));
}

const stagesOf = (r) => r.vod.state.requests.map((q) => q.stage + (q.partNumber ? `:${q.partNumber}` : ''));

test('a direct upload (a file up to 5 MiB): apply, ONE data request, commit; the store holds the very bytes; nothing the fake can object to', async () => {
    const file = fileOf(3000);
    const r = await go(file);
    assert.equal(r.result.status, 'completed');
    assert.deepEqual(stagesOf(r), ['apply', 'upload', 'commit']);
    assert.deepEqual(r.vod.violations, []);
    assert.ok(r.vod.state.directBytes.equals(file.whole));
    assert.deepEqual([r.result.reached, r.result.failure, r.result.stoppedOnRequest], ['commit', null, false]);
    assert.deepEqual(r.result.commit, { vid: FAKE.VID, meta: { width: 1920, height: 1080, duration: 12.5, size: 4000000, bitrate: 2560000 }, isDuplicate: false });
    assert.deepEqual(r.result.apply, { host: FAKE.HOST, storeUri: FAKE.STORE_URI, nodeCount: 1, uploadHeaderNames: [] });
    assert.deepEqual(r.result.upload, { direct: true, parts: 1, bytes: 3000, acceptedParts: 1 });
    assert.deepEqual([r.result.writes, r.result.requests.length], [2, 3], 'the upload and the commit are writes; the apply is a GET that opens a session');
    assert.deepEqual(r.result.requests.map((q) => [q.stage, q.writeLike, q.left, q.outcome, q.status]), [['apply', true, true, 'ok', 200], ['upload', true, true, 'ok', 200], ['commit', true, true, 'ok', 200]]);
    assert.match(r.result.exists, /VOD video/);
    assert.deepEqual(file.ranges, [[0, 3000]]);
});

test('a multipart upload: apply, init, the parts in order one at a time (the file is read part by part), finish with the merge text, commit; the store reassembles the very file', async () => {
    const file = fileOf(12 * MIB);
    const r = await go(file);
    assert.equal(r.result.status, 'completed');
    assert.deepEqual(stagesOf(r), ['apply', 'init', 'part:1', 'part:2', 'finish', 'commit']);
    assert.deepEqual(r.vod.violations, []);
    assert.ok(r.vod.state.assembled.equals(file.whole), 'the parts put together are the file');
    assert.deepEqual(file.ranges, [[0, 5 * MIB], [5 * MIB, 12 * MIB]], 'read part by part, in order, once each');
    assert.deepEqual(r.result.upload, { direct: false, parts: 2, bytes: 12 * MIB, acceptedParts: 2 });
    assert.equal(r.result.writes, 5, 'init, two parts, finish, commit');
    assert.deepEqual(r.sent.map(([stage, context]) => [stage, context.partNumber ?? null, context.partCount ?? null]), [
        ['apply', null, null], ['init', null, null], ['part', 1, 2], ['part', 2, 2], ['finish', null, null], ['commit', null, null],
    ]);
});

test('one part over 5 MiB is init, ONE part, finish; 21 MiB is four parts', async () => {
    const one = await go(fileOf(5 * MIB + 1));
    assert.deepEqual(stagesOf(one), ['apply', 'init', 'part:1', 'finish', 'commit']);
    assert.deepEqual(one.vod.violations, []);
    const four = await go(fileOf(21 * MIB));
    assert.deepEqual(stagesOf(four), ['apply', 'init', 'part:1', 'part:2', 'part:3', 'part:4', 'finish', 'commit']);
    assert.deepEqual(four.vod.violations, []);
    assert.deepEqual(uploadPlan(21 * MIB).parts.map((p) => p.bytes), [5 * MIB, 5 * MIB, 5 * MIB, 6 * MIB]);
});

test('--until: the machine stops after the apply or after the upload, cleanly, and says so; nothing later is sent', async () => {
    const apply = await go(fileOf(3000), {}, { stopAfter: 'apply' });
    assert.deepEqual(stagesOf(apply), ['apply']);
    assert.deepEqual([apply.result.status, apply.result.reached, apply.result.stoppedOnRequest, apply.result.failure, apply.result.commit], ['stopped', 'apply', true, null, null]);
    assert.match(apply.result.exists, /upload session/);
    assert.match(apply.result.exists, /no data/);
    const upload = await go(fileOf(12 * MIB), {}, { stopAfter: 'upload' });
    assert.deepEqual(stagesOf(upload), ['apply', 'init', 'part:1', 'part:2', 'finish']);
    assert.deepEqual([upload.result.status, upload.result.reached, upload.result.stoppedOnRequest, upload.result.commit], ['stopped', 'upload', true, null]);
    assert.match(upload.result.exists, /not committed|no VOD video/);
    const direct = await go(fileOf(3000), {}, { stopAfter: 'upload' });
    assert.deepEqual(stagesOf(direct), ['apply', 'upload']);
    assert.equal(direct.result.status, 'stopped');
    await assert.rejects(runVodStages({ size: 1, readRange: () => Buffer.alloc(1), credentials, userId: FAKE.USER, send: async () => ({}), stopAfter: 'public' }), /stopAfter/);
});

// ---- every failure at every stage ---------------------------------------------------------------------------------------------

const KINDS = { refuse: 'refused', http500: 'unknown', lost: 'unknown', timeout: 'unknown', empty: 'unknown', garbage: 'unknown', shape: 'shape', wall: 'unknown', redirect: 'unknown', notsent: 'not-sent' };
const STAGES = [
    { stage: 'apply', size: 3000 }, { stage: 'init', size: 12 * MIB }, { stage: 'upload', size: 3000 }, { stage: 'part', size: 12 * MIB, part: 1 }, { stage: 'part', size: 12 * MIB, part: 2 },
    { stage: 'finish', size: 12 * MIB }, { stage: 'commit', size: 3000 }, { stage: 'commit', size: 12 * MIB },
];
const ORDER = ['apply', 'init', 'upload', 'part', 'finish', 'commit'];

test('a failure at ANY stage, in ANY of ten ways, ends the run there: one request for that stage and none after it, the kind, the stage and what exists named, no retry, no secret', async () => {
    let checked = 0;
    for (const { stage, size, part } of STAGES) {
        for (const [mode, kind] of Object.entries(KINDS)) {
            const label = `${stage}${part ? `:${part}` : ''} / ${mode} / ${size}`;
            const r = await go(fileOf(size), { faults: [{ stage, mode, ...(part ? { part } : {}) }] });
            const res = r.result;
            assert.equal(res.status, 'failed', label);
            assert.equal(res.failure.stage, stage, label);
            assert.equal(res.failure.kind, kind, label);
            if (part) assert.equal(res.failure.partNumber, part, label);
            assert.equal(res.failure.left, mode !== 'notsent', `${label}: left`);
            assert.equal(res.failure.wall === true, mode === 'wall', `${label}: an HTTP 429 is a wall (the caller stops everything and exits 76); nothing else is`);
            assert.equal(typeof res.failure.message, 'string', label);
            assert.ok(res.failure.message.length > 5, label);
            assert.equal(res.commit, null, label);
            // exactly one request for the failing stage and nothing after it
            const seen = r.vod.state.requests.filter((q) => q.stage === stage && (!part || q.partNumber === part));
            assert.equal(seen.length, 1, `${label}: ${seen.length} requests for the failing stage (no retry)`);
            const lastIndex = r.vod.state.requests.findLastIndex((q) => q.stage === stage && (!part || q.partNumber === part));
            assert.equal(lastIndex, r.vod.state.requests.length - 1, `${label}: nothing is sent after the failure`);
            assert.equal(res.requests.length, r.vod.state.requests.length, label);
            assert.equal(res.requests.at(-1).outcome, kind, label);
            assert.ok(ORDER.includes(res.failure.stage), label);
            assert.equal(typeof res.exists, 'string', label);
            assert.ok(res.exists.length > 10, label);
            // no secret anywhere in what a caller may print
            const printed = JSON.stringify(res);
            for (const secret of SECRETS) assert.ok(!printed.includes(secret), `${label}: a secret is in the result: ${secret}`);
            assert.deepEqual(r.vod.violations, [], label);
            checked += 1;
        }
    }
    assert.equal(checked, STAGES.length * Object.keys(KINDS).length);
});

test('what exists on the platform after a failure is said for the stage it stopped at', async () => {
    const at = async (stage, mode, size, part) => (await go(fileOf(size), { faults: [{ stage, mode, ...(part ? { part } : {}) }] })).result.exists;
    assert.match(await at('apply', 'refuse', 3000), /nothing/);
    assert.match(await at('apply', 'notsent', 3000), /nothing/);
    assert.match(await at('apply', 'lost', 3000), /upload session.*may/s);
    assert.match(await at('init', 'refuse', 12 * MIB), /upload session/);
    assert.match(await at('init', 'refuse', 12 * MIB), /no part/);
    assert.match(await at('part', 'refuse', 12 * MIB, 2), /1 of 2 parts/);
    assert.match(await at('part', 'lost', 12 * MIB, 2), /part 2.*partly reached the store/s);
    assert.match(await at('part', 'refuse', 12 * MIB, 1), /0 of 2 parts/);
    assert.match(await at('upload', 'lost', 3000), /may have (partly )?reached the store/);
    assert.match(await at('finish', 'lost', 12 * MIB), /all 2 parts.*merge/s);
    assert.match(await at('commit', 'refuse', 3000), /merged|stored/);
    assert.match(await at('commit', 'refuse', 3000), /no VOD video/);
    assert.match(await at('commit', 'lost', 3000), /VOD video may exist/);
});

test('the platform\'s own words in a refusal are shown (cut) with every secret removed, and so is a number that could be an account', async () => {
    const vod = fakeVodStore({ faults: [] });
    const handle = (request) => {
        if (request.stage === 'commit') {
            return { sent: true, status: 400, contentType: 'application/json', responseURL: request.url, headerNames: [], text: JSON.stringify({ ResponseMetadata: { Error: { CodeN: 100026, Code: 'InvalidParameter', Message: `the key ${FAKE.AK} and the secret ${FAKE.SK} of advertiser 1234567890 are refused (${FAKE.AUTH}, ${FAKE.SESSION_KEY})` } } }) };
        }
        return vod.handle(request);
    };
    const redactor = new Redactor();
    const result = await runVodStages({ size: 3000, readRange: fileOf(3000).readRange, credentials, userId: FAKE.USER, redactor, send: async (request) => handle(request) });
    assert.equal(result.failure.kind, 'refused');
    assert.equal(result.failure.stage, 'commit');
    assert.equal(result.failure.platformCode, 100026);
    assert.match(result.failure.message, /InvalidParameter/);
    assert.match(result.failure.message, /<credential>/);
    assert.match(result.failure.message, /<digits>/);
    for (const secret of [...SECRETS, '1234567890']) assert.ok(!result.failure.message.includes(secret), secret);
});

test('an apply answer that names a host outside the allow-list is a failure of the apply: no data is sent to it, and the message names the host so that a first real run can say what to allow', async () => {
    const r = await go(fileOf(3000), { host: 'tos.evil.example.org' });
    assert.equal(r.result.status, 'failed');
    assert.deepEqual(stagesOf(r), ['apply'], 'nothing was sent to that host');
    assert.deepEqual([r.result.failure.stage, r.result.failure.kind], ['apply', 'shape']);
    assert.match(r.result.failure.message, /tos\.evil\.example\.org is not an allowed upload host/);
    assert.match(r.result.exists, /upload session/);
});

test('UploadHeader entries of the apply answer are sent with every store request, in the order given; the other nodes are counted and never used', async () => {
    const r = await go(fileOf(12 * MIB), { uploadHeader: [{ Key: 'X-Storage-Mode', Value: 'gateway' }], nodes: 3 });
    assert.equal(r.result.status, 'completed');
    assert.deepEqual(r.vod.violations, []);
    assert.deepEqual(r.result.apply.uploadHeaderNames, ['x-storage-mode']);
    assert.equal(r.result.apply.nodeCount, 3);
    assert.ok(r.result.requests.filter((q) => q.host === 'store').every((q) => q.headerNames.includes('x-storage-mode')));
    assert.ok(!JSON.stringify(r.result).includes('gateway'));
});

test('a file that cannot be read for a part ends the run at that part with kind local, nothing of that part sent; a read of the wrong length is the same', async () => {
    const file = fileOf(12 * MIB);
    const broken = (start, end) => { if (start > 0) throw Object.assign(new Error('EIO: the disk went away'), { code: 'EIO' }); return file.whole.subarray(start, end); };
    const r = await go(file, {}, { readRange: broken });
    assert.deepEqual([r.result.status, r.result.failure.stage, r.result.failure.kind, r.result.failure.partNumber, r.result.failure.left], ['failed', 'part', 'local', 2, false]);
    assert.deepEqual(stagesOf(r), ['apply', 'init', 'part:1'], 'part 2 was never sent');
    assert.match(r.result.failure.message, /EIO/);
    assert.match(r.result.exists, /1 of 2 parts/);
    const short = await go(file, {}, { readRange: (start, end) => file.whole.subarray(start, end - 1) });
    assert.deepEqual([short.result.failure.kind, short.result.failure.stage, short.result.failure.partNumber], ['local', 'part', 1]);
    assert.deepEqual(stagesOf(short), ['apply', 'init']);
});

test('a send that throws instead of answering is an unknown outcome with words that carry no stack and no secret', async () => {
    const r = await go(fileOf(3000), {}, { send: async () => { throw Object.assign(new Error(`socket closed while sending ${FAKE.TOKEN}`), { stack: `at secret ${FAKE.SK}` }); } });
    assert.equal(r.result.status, 'failed');
    assert.deepEqual([r.result.failure.stage, r.result.failure.kind], ['apply', 'unknown']);
    assert.ok(!JSON.stringify(r.result).includes(FAKE.TOKEN) && !JSON.stringify(r.result).includes(FAKE.SK));
    assert.doesNotMatch(r.result.failure.message, /at secret/);
});

test('the clock is read for each signed request, so a long upload does not sign its commit with the time of its apply', async () => {
    let clock = Date.UTC(2026, 9, 13, 7, 15, 30);
    const vod = fakeVodStore({ now: () => clock });
    const result = await runVodStages({
        size: 3000, readRange: fileOf(3000).readRange, credentials, userId: FAKE.USER, now: () => clock,
        // ten minutes pass while the data is on its way: the fake allows two minutes of skew, so a commit signed with the time of the apply would be found
        send: async (request) => { const answer = vod.handle(request); if (request.stage === 'upload') clock += 10 * 60 * 1000; return answer; },
    });
    assert.equal(result.status, 'completed');
    assert.deepEqual(vod.violations, []);
});

test('the masked records name no value: no secret, no advertiser id, no store URI, no host, no upload id, no header value', async () => {
    const r = await go(fileOf(12 * MIB), { uploadHeader: [{ Key: 'X-Storage-Mode', Value: 'gateway-VALUE' }] });
    const printed = JSON.stringify(r.result.requests);
    for (const value of [...SECRETS, FAKE.USER, FAKE.STORE_URI, FAKE.HOST, FAKE.UPLOAD_ID, 'gateway-VALUE', 'v0d00fg10000']) assert.ok(!printed.includes(value), `a value is in the records: ${value}`);
    assert.deepEqual(r.result.requests.map((q) => q.stage), ['apply', 'init', 'part', 'part', 'finish', 'commit']);
    assert.deepEqual(r.result.requests.find((q) => q.stage === 'apply').queryKeys, ['Action', 'Version', 'SpaceName', 'FileType', 'IsInner', 'NeedFallback', 'FileSize', 's']);
    const apply = r.result.requests[0];
    assert.ok(apply.answerShape.Result.InnerUploadAddress, 'the shape of the answer is evidence for a first real run');
    assert.ok(!JSON.stringify(apply.answerShape).includes(FAKE.AUTH));
});

test('the redactor given to the machine learns the store\'s Auth and the session key as soon as the apply answer names them, and the credentials from the start', async () => {
    const file = fileOf(3000);
    const redactor = new Redactor();
    await runVodStages({ size: 3000, readRange: file.readRange, credentials, userId: FAKE.USER, redactor, send: async (q) => fakeVodStore().handle(q) });
    const scrubbed = redactor.scrub(`${FAKE.AK} ${FAKE.SK} ${FAKE.TOKEN} ${FAKE.AUTH} ${FAKE.SESSION_KEY}`);
    assert.equal(scrubbed, '<credential> <credential> <credential> <credential> <credential>');
});

test('bad arguments are refused before anything is sent: a size, a reader, credentials, a user id, a send', async () => {
    const base = { size: 10, readRange: () => Buffer.alloc(10), credentials, userId: FAKE.USER, send: async () => ({}) };
    for (const bad of [{ size: 0 }, { size: 1.5 }, { readRange: null }, { credentials: null }, { userId: '' }, { send: null }, { stopAfter: 'commit' }, { stopAfter: 'bind' }]) {
        await assert.rejects(runVodStages({ ...base, ...bad }), TypeError, JSON.stringify(Object.keys(bad)));
    }
});

test('beforeCommit: asked after the data is up and before the commit is built; a text from it stops the run there as a local failure — the commit is never sent — and says all the data is on the store', async () => {
    const file = fileOf(12 * MIB);
    let asked = 0;
    const stop = await go(file, {}, { beforeCommit: async () => { asked += 1; return 'the bytes that were sent are not the bytes that were checked'; } });
    assert.equal(asked, 1);
    assert.deepEqual([stop.result.status, stop.result.failure.stage, stop.result.failure.kind, stop.result.failure.left], ['failed', 'commit', 'local', false]);
    assert.match(stop.result.failure.message, /bytes that were sent are not the bytes that were checked/);
    assert.match(stop.result.exists, /not committed/i);
    assert.deepEqual(stagesOf(stop), ['apply', 'init', 'part:1', 'part:2', 'finish'], 'no commit request was made');
    assert.equal(stop.result.upload.acceptedParts, 2);
    // null (or nothing) lets the commit go; it is not asked after a failure, nor when the run stops after the upload
    const fine = await go(fileOf(3000), {}, { beforeCommit: () => null });
    assert.equal(fine.result.status, 'completed');
    let never = 0;
    await go(fileOf(3000), { faults: [{ stage: 'upload', mode: 'refuse' }] }, { beforeCommit: () => { never += 1; return null; } });
    await go(fileOf(3000), {}, { stopAfter: 'upload', beforeCommit: () => { never += 1; return null; } });
    assert.equal(never, 0);
    await assert.rejects(runVodStages({ size: 10, readRange: () => Buffer.alloc(10), credentials, userId: FAKE.USER, send: async () => ({}), beforeCommit: 'yes' }), TypeError);
    // the text is cleaned like any other words that come from outside
    const dirty = await go(fileOf(3000), {}, { beforeCommit: () => `changed 1234567890 ${FAKE.SK}` });
    assert.ok(!dirty.result.failure.message.includes(FAKE.SK) && !dirty.result.failure.message.includes('1234567890'));
});

test('the writes count only the POST requests that left: the one that never left is not counted, and the apply (a GET that opens a session) never is', async () => {
    // [stage, size, part, how many POSTs were sent before the failing request]
    for (const [stage, size, part, before] of [
        ['apply', 3000, 0, 0], ['upload', 3000, 0, 0], ['commit', 3000, 0, 1], ['init', 12 * MIB, 0, 0], ['part', 12 * MIB, 1, 1], ['part', 12 * MIB, 2, 2], ['finish', 12 * MIB, 0, 3], ['commit', 12 * MIB, 0, 4],
    ]) {
        for (const mode of ['notsent', 'refuse', 'lost']) {
            const r = await go(fileOf(size), { faults: [{ stage, mode, ...(part ? { part } : {}) }] });
            assert.equal(r.result.writes, before + (stage !== 'apply' && mode !== 'notsent' ? 1 : 0), `${stage}${part || ''} / ${mode}`);
        }
    }
});

test('each way a request can end is said in its own words, at the apply and at the data (a first real run reads them)', async () => {
    const words = {
        refuse: /refused/, http500: /server error.*may have been processed/, lost: /failed at the network level/, timeout: /timed out/, empty: /empty body/, garbage: /not JSON/,
        shape: /not in a shape the page's code reads/, wall: /may have been processed/, redirect: /another URL/, notsent: /refused before it left/,
    };
    for (const stage of ['apply', 'upload']) {
        for (const [mode, match] of Object.entries(words)) {
            const r = await go(fileOf(3000), { faults: [{ stage, mode }] });
            assert.match(r.result.failure.message, match, `${stage} / ${mode}: ${r.result.failure.message}`);
        }
    }
});

test('an answer that is not a plain success is not read as one: an HTTP 400 whose body says success is unknown, and a connection to the page that failed after the hand-over is unknown in those words', async () => {
    const vod = fakeVodStore();
    const a = await runVodStages({ size: 3000, readRange: fileOf(3000).readRange, credentials, userId: FAKE.USER, send: async (request) => ({ ...vod.handle(request), status: 400 }) });
    assert.deepEqual([a.status, a.failure.stage, a.failure.kind], ['failed', 'apply', 'unknown']);
    assert.match(a.failure.message, /HTTP 400, although the body says success/);
    const b = await runVodStages({ size: 3000, readRange: fileOf(3000).readRange, credentials, userId: FAKE.USER, send: async () => ({ sent: true, outcomeUnknown: true, error: 'the tab went away' }) });
    assert.deepEqual([b.failure.stage, b.failure.kind, b.failure.left], ['apply', 'unknown', true]);
    assert.match(b.failure.message, /the connection to the page failed after the request was handed over \(the tab went away\)/);
});

// ---- REVIEW FINDING S-06 (medium): an HTTP 2xx in a shape the reader does not know ---------------------------------------------------------------------------------------------------------
// The likeliest failure of the first real run: the protocol comes from an OLD copy of the SDK, so an answer in a slightly different shape is to be expected. A 2xx answer whose JSON is in no
// shape the reader knows is precisely the request that was probably processed and whose answer cannot be read. The exists sentence of every stage must not say it was not.

test('an HTTP 2xx whose JSON is in no shape the reader knows is told like an unknown outcome at EVERY stage: it may have been processed — read the platform before running again — and never "no VOD video exists", "did not take the file", "was not accepted" or "did not complete"', async () => {
    const cases = [
        { stage: 'apply', size: 3000 }, { stage: 'init', size: 12 * MIB }, { stage: 'upload', size: 3000 }, { stage: 'part', size: 12 * MIB, part: 1 }, { stage: 'part', size: 12 * MIB, part: 2 },
        { stage: 'finish', size: 12 * MIB }, { stage: 'commit', size: 3000 }, { stage: 'commit', size: 12 * MIB },
    ];
    for (const { stage, size, part } of cases) {
        const label = `${stage}${part ?? ''} / ${size}`;
        const r = await go(fileOf(size), { faults: [{ stage, mode: 'shape', ...(part ? { part } : {}) }] });
        const { exists, failure } = r.result;
        assert.equal(failure.kind, 'shape', label);
        assert.match(exists, /answered 2xx in a shape this tool does not read: it may have been processed/, label);
        assert.match(exists, /read the platform before running again/, label);
        assert.doesNotMatch(exists, /did not take the file|was not accepted|did not complete|was not started|but its answer could not be used/, `${label}: ${exists}`);
        if (stage === 'commit') assert.match(exists, /a VOD video may exist/, label);
        if (stage === 'commit') assert.doesNotMatch(exists, /no VOD video exists/, label);
        assert.ok(failure.answerShape !== undefined && typeof failure.answerShape === 'object', `${label}: the shape of the answer is in the failure (key names and kinds)`);
        assert.deepEqual(failure.answerShape, { '<key>': 'boolean' }, label);
    }
});

test('the other kinds keep their sentences, and a refusal carries no answerShape of a kind that is not asked for: a refused answer says what the platform said, an unknown one that it may have been processed', async () => {
    const lost = await go(fileOf(3000), { faults: [{ stage: 'commit', mode: 'lost' }] });
    assert.match(lost.result.exists, /a VOD video may exist/);
    assert.doesNotMatch(lost.result.exists, /answered 2xx/);
    const refused = await go(fileOf(3000), { faults: [{ stage: 'commit', mode: 'refuse' }] });
    assert.match(refused.result.exists, /no VOD video exists/);
    assert.doesNotMatch(refused.result.exists, /answered 2xx/);
});

// ---- REVIEW FINDING S-09 -------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('every store request is sent with the host the apply answer NAMED in its context (the transport compares the URL against that string), the VOD requests with none; and a redirect names the host the answer came from', async () => {
    const r = await go(fileOf(12 * MIB), {});
    const stores = r.sent.filter(([stage]) => ['init', 'part', 'finish', 'upload'].includes(stage));
    assert.ok(stores.length >= 4);
    for (const [stage, context] of stores) assert.equal(context.uploadHost, FAKE.HOST, `${stage}: the named host`);
    for (const [stage, context] of r.sent.filter(([stage]) => ['apply', 'commit'].includes(stage))) assert.equal(context.uploadHost, undefined, `${stage}: a VOD request names no upload host`);
    const upper = await go(fileOf(3000), { host: 'TOS-HL-X.SNSSDK.COM' });
    assert.equal(upper.result.status, 'completed', 'an upload host in capitals is a host');
    assert.equal(upper.sent.find(([stage]) => stage === 'upload')[1].uploadHost, 'tos-hl-x.snssdk.com');
    assert.deepEqual(upper.vod.violations, []);
    const moved = await go(fileOf(3000), { faults: [{ stage: 'upload', mode: 'redirect' }] });
    assert.match(moved.result.failure.message, /another URL than the request's/);
    assert.match(moved.result.failure.message, /example\.invalid/, 'the host the answer came from is named (it is not a secret)');
});

test('each record of a request that was answered also carries the NAMES of the response headers (lower case) — what the platform sends back, for a first real run to compare', async () => {
    const r = await go(fileOf(3000), {});
    for (const q of r.result.requests) assert.deepEqual(q.responseHeaderNames, ['content-type'], q.stage);
    const odd = await go(fileOf(3000), {}, { send: async (request) => ({ sent: true, status: 200, text: '', headerNames: ['Content-Type', 'X-Tt-Logid', 'bad name', 'a'.repeat(80), '', 5, 'x-ok'], responseURL: request.url }) });
    assert.deepEqual(odd.result.requests[0].responseHeaderNames, ['content-type', 'x-tt-logid', 'x-ok'], 'names only: lower case, tokens, of a sane length');
    const none = await go(fileOf(3000), { faults: [{ stage: 'apply', mode: 'notsent' }] });
    assert.equal(none.result.requests[0].responseHeaderNames, undefined, 'a request that never left has no answer');
});

test('a response header NAME that quotes a credential is not recorded — the names are the platform\'s words too, so they pass the redactor (a name that carried one is dropped, the others stay)', async () => {
    const mine = Credentials.fromTokenResult({ AccessKeyId: 'akid0123456789abcdef', SecretAccessKey: 'sk0123456789abcdefghij', SessionToken: 'tok-0123456789-abcdefghij' }).credentials;
    const echo = async (request) => ({
        sent: true, status: 200, text: '', responseURL: request.url,
        headerNames: ['content-type', 'x-echo-tok-0123456789-abcdefghij', 'sk0123456789abcdefghij', 'X-Echo-AKID0123456789ABCDEF', 'x-tos-server-side-encryption-customer-key-md5', 'x-ok'],
    });
    const r = await go(fileOf(3000), {}, { credentials: mine, send: echo });
    assert.deepEqual(r.result.requests[0].responseHeaderNames, ['content-type', 'x-tos-server-side-encryption-customer-key-md5', 'x-ok'], 'the three names that carry a credential are dropped, a long honest name stays');
    const printed = JSON.stringify(r.result);
    for (const secret of ['akid0123456789abcdef', 'sk0123456789abcdefghij', 'tok-0123456789-abcdefghij']) assert.ok(!printed.toLowerCase().includes(secret), `a credential is in the result: ${secret}`);
});
