import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as audio from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';
import { Credentials } from '../src/commands/qianchuan/vod-secrets.mjs';
import { runVodStages } from '../src/commands/qianchuan/vod-stages.mjs';
import { FAKE, freshMedia, goMedia } from './media-platform.mjs';
import { fakeVodStore } from './media-fakes.mjs';
import { audioBytes, mp4Bytes, tempRoot, writeFile } from './media-fixtures.mjs';

// REVIEW FINDINGS S-12 and F2. (a) The page function says whether the frame's XMLHttpRequest is the browser's own (iframeXhrNative), and nothing looked at it: if the 千川 page's security SDK ever
// patched new frames, the "cookie-less, unrewritten" property the whole transport rests on would be lost silently. Each `requests` record now carries it, and the data requests — which carry the
// store's Auth and the file — are NOT sent once an answer has said it is false (the apply, which carries only the SigV4 headers, is sent to find out). (b) The help tail shared with the older
// commands says things that are false for these two (the page's SDK signs every request; X-CSRFToken is not added; a preview reads): they have their own paragraph.

const MIB = 1048576;
const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const VIDEO = writeFile(root, 'clip.mp4', mp4Bytes({ durationSeconds: 5, width: 1920, height: 1080, mdatBytes: 400000 }));
const AUDIO = writeFile(root, 'clip.mp3', audioBytes(300000));
const BIGAUDIO = writeFile(root, 'big.mp3', audioBytes(5 * MIB + 1));
const vodVideo = { meta: { Width: 1920, Height: 1080, Duration: 5, Size: fs.statSync(VIDEO).size, Bitrate: 4000000 } };
const vodAudio = (file) => ({ meta: { Duration: 31.2, Size: fs.statSync(file).size, Bitrate: 128000 } });

test('every record of the `requests` block carries whether the frame\'s XHR was native (as the page function said it) and the HTTP status; the 千川 requests, which have no frame, carry neither', async () => {
    const r = await goMedia(audio, 'asset-upload-audio', [`--file=${AUDIO}`, '--execute'], freshMedia(), vodAudio(AUDIO), { frameNative: true });
    assert.equal(r.code, 0, r.err);
    const vodRecords = r.json().requests.filter((q) => ['apply', 'upload', 'commit'].includes(q.stage));
    assert.equal(vodRecords.length, 3);
    for (const q of vodRecords) {
        assert.equal(q.iframeXhrNative, true, q.stage);
        assert.equal(q.status, 200, q.stage);
        assert.equal(q.fromRequestUrl, true, `${q.stage}: the answer came from the URL the request had`);
    }
    for (const q of r.json().requests.filter((x) => x.host === 'qianchuan')) assert.equal(q.iframeXhrNative, undefined, q.stage);
    const unsaid = await goMedia(audio, 'asset-upload-audio', [`--file=${AUDIO}`, '--execute'], freshMedia(), vodAudio(AUDIO));
    for (const q of unsaid.json().requests.filter((x) => x.host === 'vod-api' || x.host === 'store')) assert.equal(q.iframeXhrNative, null, `${q.stage}: not said by this stand-in`);
});

test('an apply whose frame XHR is not the browser\'s own is the last request: the data (the store\'s Auth, the file) is not sent, nothing is committed, and the result says why — direct and multipart, video and audio', async () => {
    for (const [name, module, file, vod] of [['asset-upload-audio', audio, AUDIO, vodAudio(AUDIO)], ['asset-upload-audio', audio, BIGAUDIO, vodAudio(BIGAUDIO)], ['asset-upload-video', video, VIDEO, vodVideo]]) {
        const state = freshMedia();
        const r = await goMedia(module, name, [`--file=${file}`, '--execute'], state, vod, { frameNative: false });
        const label = `${name} ${fs.statSync(file).size}`;
        assert.equal(r.code, 1, label);
        const res = r.json();
        assert.deepEqual(r.stages, ['apply'], `${label}: only the apply was sent`);
        assert.equal(res.failedAt.kind, 'local', label);
        assert.equal(res.failedAt.requestLeft, false, label);
        assert.equal(res.failedAt.stage, fs.statSync(file).size > 5 * MIB ? 'init' : 'upload', label);
        assert.match(res.items[0].detail, /XMLHttpRequest of the frame .* is not the browser's own/, label);
        assert.match(res.items[0].detail, /not sent/, label);
        assert.equal(res.requests.find((q) => q.stage === 'apply').iframeXhrNative, false, label);
        assert.equal(res.platformWrites, 0, label);
        assert.deepEqual([state.publics, state.binds, state.audioBinds], [[], [], []], label);
        assert.equal(r.violations.length, 0, label);
    }
});

test('the same holds in the stage machine whatever answer says it: a data request later in the run, after the frame was seen native, is not sent once an answer says it is not', async () => {
    const { credentials } = Credentials.fromTokenResult({ AccessKeyId: FAKE.AK, SecretAccessKey: FAKE.SK, SessionToken: FAKE.TOKEN });
    const vod = fakeVodStore();
    const sent = [];
    const bytes = Buffer.alloc(12 * MIB, 7);
    const result = await runVodStages({
        size: bytes.length, readRange: (start, end) => bytes.subarray(start, end), credentials, userId: FAKE.USER,
        send: async (request) => { sent.push(request.stage + (request.partNumber ?? '')); return { ...vod.handle(request), iframeXhrNative: !(request.stage === 'part' && request.partNumber === 1) }; },
    });
    assert.equal(result.status, 'failed');
    assert.deepEqual(sent, ['apply', 'init', 'part1'], 'part 2 is not sent once part 1 came back from a frame that was not native');
    assert.equal(result.failure.stage, 'part');
    assert.equal(result.failure.partNumber, 2);
    assert.equal(result.failure.kind, 'local');
});

test('the help of both commands has its OWN paragraph about what is sent and by what: the 千川 calls as asset-upload-image makes them (X-CSRFToken from the tab cookie, qc-* computed), the VOD and store calls cookie-less and unsigned by the page from a frame; and a preview sends nothing', () => {
    for (const [name, text] of [['video', video.help], ['audio', audio.help]]) {
        assert.match(text, /千川 API calls .*are made as asset-upload-image makes its calls/s, name);
        assert.match(text, /POSTs carry\s+the X-CSRFToken/, name);
        assert.match(text, /VOD and store calls .* cookie-less and NOT signed by the page/s, name);
        assert.match(text, /fresh iframe/, name);
        assert.match(text, /iframeXhrNative/, name);
        assert.doesNotMatch(text, /X-CSRFToken and qc-sid \(they come from a cookie, which needs the page\) are not added/, `${name}: the shared words that are false here`);
        assert.doesNotMatch(text, /A preview \(no --execute\) reads and prints the request/, name);
        assert.match(text, /A preview \(no --execute\) sends nothing/, name);
        assert.match(text, /--transport http is refused/, name);
        assert.match(text, /VERIFIED_SUCCESS/, `${name}: the outcome words stay`);
    }
});
