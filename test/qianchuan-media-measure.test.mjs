import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as audio from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';
import { FAKE, freshMedia, goMedia } from './media-platform.mjs';
import { audioBytes, mp4Bytes, tempRoot, writeFile } from './media-fixtures.mjs';

// REVIEW FINDING S-05 (stricter, accepted): after the commit nothing compared the platform's own measure of the stored object (VideoMeta.Size) with the bytes this tool sent, and for an AUDIO the
// commit's VideoMeta was not looked at at all: a truncated or mis-stored object would have been committed, made public and — for an audio — permanently bound. Now, before set-public: when
// VideoMeta.Size is a number it must be the number of bytes sent (both commands); an audio whose commit carries no VideoMeta at all stops after the commit with a clear message (--until commit
// is how the first real audio run looks at what an audio commit answers).

const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const VIDEO = writeFile(root, 'clip.mp4', mp4Bytes({ durationSeconds: 5, width: 1920, height: 1080, mdatBytes: 400000 }));
const AUDIO = writeFile(root, 'clip.mp3', audioBytes(300000));
const vSize = fs.statSync(VIDEO).size;
const aSize = fs.statSync(AUDIO).size;
const videoMeta = (over = {}) => ({ Width: 1920, Height: 1080, Duration: 5, Size: vSize, Bitrate: Math.floor((8 * vSize) / 5), ...over });
const audioMeta = (over = {}) => ({ Duration: 31.2, Size: aSize, Bitrate: 128000, ...over });
const runVideo = (state, meta, argv = []) => goMedia(video, 'asset-upload-video', [`--file=${VIDEO}`, '--execute', ...argv], state, { meta });
const runAudio = (state, meta, argv = []) => goMedia(audio, 'asset-upload-audio', [`--file=${AUDIO}`, '--execute', ...argv], state, { meta });

test('a stored size that is not the number of bytes sent stops the run after the commit, before set-public: FAILED at the measure, the object committed, not public and in no library — for the video and for the audio', async () => {
    for (const [kind, run, meta, sent, state] of [['video', runVideo, videoMeta({ Size: vSize - 1 }), vSize, freshMedia()], ['audio', runAudio, audioMeta({ Size: aSize + 4096 }), aSize, freshMedia()]]) {
        const r = await run(state, meta);
        assert.equal(r.code, 1, kind);
        const res = r.json();
        assert.equal(res.items[0].outcome, 'FAILED', kind);
        assert.equal(res.failedAt.stage, 'meta', kind);
        assert.equal(res.failedAt.rule, 'stored-size', kind);
        assert.deepEqual([res.failedAt.storedBytes, res.failedAt.sentBytes], [meta.Size, sent], `${kind}: the two counts (a run of six digits in a text is masked, these are numbers)`);
        assert.match(res.items[0].detail, /VideoMeta\.Size/, kind);
        assert.match(res.items[0].detail, /not the file that was sent/, kind);
        assert.match(res.upload.exists, /committed, not public \(set-public was not sent\) and in no library/, kind);
        assert.deepEqual([state.publics, state.binds, state.audioBinds], [[], [], []], `${kind}: nothing was made public or bound`);
        assert.equal(res.platformWrites, 2, `${kind}: the upload and the commit left, nothing else`);
    }
});

test('a size that is a number as text, or that is the bytes sent, passes; a Size of zero is a wrong size; an audio VideoMeta with no Size stops before set-public (see the test below)', async () => {
    const text = await runAudio(freshMedia(), audioMeta({ Size: String(aSize) }));
    assert.equal(text.code, 0, text.err);
    const none = await runAudio(freshMedia(), { Duration: 31.2, Bitrate: 128000, Size: undefined });
    assert.equal(none.code, 1, 'an audio measure without a Size is no measure: nothing is made public or bound');
    assert.equal(none.json().failedAt.rule, 'no-video-meta');
    const zero = await runAudio(freshMedia(), audioMeta({ Size: 0 }));
    assert.equal(zero.code, 1);
    assert.equal(zero.json().failedAt.rule, 'stored-size');
});

test('--until commit shows the audio commit and stops there, whatever it measured: the way the first real audio run looks at what an audio commit answers; upload.metaPresent says whether VideoMeta came', async () => {
    const with_ = await runAudio(freshMedia(), audioMeta(), ['--until', 'commit']);
    assert.equal(with_.code, 0, with_.err);
    assert.equal(with_.json().overall, 'STOPPED_ON_REQUEST');
    assert.equal(with_.json().upload.metaPresent, true);
    const without = await runAudio(freshMedia(), null, ['--until', 'commit']);
    assert.equal(without.code, 0, without.err);
    assert.equal(without.json().overall, 'STOPPED_ON_REQUEST');
    assert.equal(without.json().upload.metaPresent, false);
    assert.equal(without.json().upload.vid, FAKE.VID);
    assert.deepEqual(without.json().items.map((i) => i.outcome), ['ACCEPTED_UNVERIFIED']);
});

test('an audio whose commit carries no VideoMeta at all is not made public or bound: the run stops after the commit with a clear message and the way to look (--until commit)', async () => {
    const state = freshMedia();
    const r = await runAudio(state, null);
    assert.equal(r.code, 1);
    const res = r.json();
    assert.equal(res.items[0].outcome, 'FAILED');
    assert.equal(res.failedAt.stage, 'meta');
    assert.equal(res.failedAt.rule, 'no-video-meta');
    assert.match(res.items[0].detail, /commit answer carries no VideoMeta/);
    assert.match(res.items[0].detail, /cannot check that the stored object is the file it sent/);
    assert.match(res.items[0].detail, /--until commit/);
    assert.equal(res.upload.metaPresent, false);
    assert.deepEqual([state.publics, state.audioBinds, state.audioReads], [[], [], []]);
    assert.equal(res.platformWrites, 2);
});

test('an audio whose commit carries a VideoMeta WITHOUT a Size (an empty object, only other measures) is not made public or bound either: an empty measure is no measure (the safety review S-05, tightened after the re-run)', async () => {
    for (const meta of [{ Duration: 1.04, Bitrate: 64000, Size: undefined }, { Size: undefined }, { Size: null }]) {
        const state = freshMedia();
        const r = await runAudio(state, meta);
        const label = JSON.stringify(meta, (k, v) => (v === undefined ? '(no Size)' : v));
        assert.equal(r.code, 1, label);
        const res = r.json();
        assert.equal(res.items[0].outcome, 'FAILED', label);
        assert.equal(res.failedAt.stage, 'meta', label);
        assert.equal(res.failedAt.rule, 'no-video-meta', label);
        assert.match(res.items[0].detail, /commit answer carries no VideoMeta\.Size/, label);
        assert.deepEqual([state.publics, state.audioBinds, state.audioReads], [[], [], []], label);
    }
    // a Size that equals the bytes sent goes on, as before
    const ok = await runAudio(freshMedia(), audioMeta({ Size: aSize }));
    assert.equal(ok.code, 0, ok.err);
});

test('the help of the audio says that an audio commit may or may not carry VideoMeta, that nothing is made public or bound without it, and that --until commit is the way to look', () => {
    assert.match(audio.help, /VideoMeta/);
    assert.match(audio.help, /--until commit/);
    assert.match(audio.help, /without it/);
});
