import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as audio from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';
import { FAKE, freshMedia, goMedia } from './media-platform.mjs';
import { audioBytes, mp4Bytes, tempRoot, writeFile } from './media-fixtures.mjs';

// REVIEW FINDING S-07 (medium): `upload.exists` — the one field of the result that says what is left on the platform — was computed at the COMMIT ("a VOD video exists … it is in no library yet") and
// carried unchanged into every result that went on, including a VERIFIED run and a run in which an irreversible bind was sent. It is now said again at every phase: public, bind sent (row seen or
// not seen), bind refused, bind not sent. The generic note of the base, "restore lists what each written target read before, to write back the other way", is replaced for these commands, whose
// restore is empty on purpose: the audio bind cannot be undone, the video bind is undone by material-delete.

const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const VIDEO = writeFile(root, 'clip.mp4', mp4Bytes({ durationSeconds: 5, width: 1920, height: 1080, mdatBytes: 400000 }));
const AUDIO = writeFile(root, 'clip.mp3', audioBytes(300000));
const meta = (file, duration) => ({ Width: 1920, Height: 1080, Duration: duration, Size: fs.statSync(file).size, Bitrate: Math.floor((8 * fs.statSync(file).size) / duration) });
const SUBJECTS = {
    video: { module: video, command: 'asset-upload-video', file: VIDEO, vod: () => ({ meta: meta(VIDEO, 5) }), bind: 'bindVideo', library: /视频库/ },
    audio: { module: audio, command: 'asset-upload-audio', file: AUDIO, vod: () => ({ meta: { Duration: 31.2, Size: fs.statSync(AUDIO).size, Bitrate: 128000 } }), bind: 'bindAudio', library: /我的音频/ },
};
const go = (kind, state, argv = [], vodOptions = {}) => {
    const s = SUBJECTS[kind];
    return goMedia(s.module, s.command, [`--file=${s.file}`, '--execute', ...argv], state, { ...s.vod(), ...vodOptions });
};

test('a VERIFIED run says on the platform that the bound object IS in the library — the audio that it is IRREVERSIBLE, the video its way back — and never "in no library yet"', async () => {
    const a = (await go('audio', freshMedia())).json();
    assert.equal(a.overall, 'VERIFIED');
    assert.match(a.upload.exists, /bind-audio-to-owner was sent/);
    assert.match(a.upload.exists, /IS in 我的音频/);
    assert.match(a.upload.exists, /THE BIND IS IRREVERSIBLE/);
    assert.doesNotMatch(a.upload.exists, /in no library/);
    const v = (await go('video', freshMedia())).json();
    assert.equal(v.overall, 'VERIFIED');
    assert.match(v.upload.exists, /bind-video-to-owner was sent/);
    assert.match(v.upload.exists, /IS in the 视频库/);
    assert.match(v.upload.exists, new RegExp(`material-delete --type video --id ${v.createdRow.materialId}`));
    assert.doesNotMatch(v.upload.exists, /in no library/);
});

test('when the bind was sent and no new row was seen — slow list, accepted and ignored, two rows, a lost answer, a wall, a login — the platform may hold the object: MAY be in the library, read it before anything else; never "in no library yet"', async () => {
    for (const kind of ['audio', 'video']) {
        const s = SUBJECTS[kind];
        for (const mode of ['slowlag', 'ignored', 'dup', 'wall', 'login']) {
            const r = await go(kind, freshMedia({ [s.bind]: mode }));
            const res = r.json();
            const label = `${kind} / ${mode}`;
            assert.match(res.upload.exists, new RegExp(`bind-${kind}-to-owner was sent`), label);
            assert.doesNotMatch(res.upload.exists, /in no library/, label);
            if (mode === 'dup') assert.match(res.upload.exists, /MAY be in|2 new rows|more than one/, label);
            else assert.match(res.upload.exists, /MAY be in/, label);
            assert.match(res.upload.exists, /read it before anything else/, label);
            if (kind === 'audio') assert.match(res.upload.exists, /IRREVERSIBLE/, label);
        }
    }
});

test('a bind the platform REFUSED, one refused before it was sent, and a Vid already in the library each say what is true: sent and refused / not sent — the object is committed, public and in no library, or was there already', async () => {
    for (const kind of ['audio', 'video']) {
        const s = SUBJECTS[kind];
        const refused = (await go(kind, freshMedia({ [s.bind]: 'refuse' }))).json();
        assert.match(refused.upload.exists, /REFUSED/, kind);
        assert.match(refused.upload.exists, new RegExp(`in no ${kind === 'audio' ? '我的音频' : '视频库'}`), kind);
        assert.doesNotMatch(refused.upload.exists, /IS in|MAY be in/, kind);
    }
    const again = (await go('audio', freshMedia({ audios: [{ audioId: FAKE.VID, fileName: 'clip.mp3', source: 45 }] }))).json();
    assert.match(again.upload.exists, /already held a row with the Vid/);
    assert.match(again.upload.exists, /no bind was sent/);
    assert.doesNotMatch(again.upload.exists, /in no library/);
});

test('before the bind the sentence is still true: --until public and a play info that never comes say the object is committed AND public, in no library; a set-public that was refused or lost says it may or may not be public', async () => {
    for (const kind of ['audio', 'video']) {
        const label = SUBJECTS[kind].library;
        const stopped = (await go(kind, freshMedia(), ['--until', 'public'])).json();
        assert.match(stopped.upload.exists, /committed and public/, kind);
        assert.match(stopped.upload.exists, label, kind);
        const never = (await go(kind, freshMedia({ playInfo: 'never' }))).json();
        assert.match(never.upload.exists, /committed and public/, kind);
        for (const mode of ['refuse', 'lost']) {
            const r = (await go(kind, freshMedia({ setPublic: mode }))).json();
            assert.match(r.upload.exists, mode === 'refuse' ? /set-video-status-to-public was refused/ : /set-video-status-to-public may have been applied/, `${kind} / ${mode}`);
            assert.doesNotMatch(r.upload.exists, /committed and public/, `${kind} / ${mode}`);
        }
    }
});

test('the generic note of the base about restore is replaced for these commands: their restore is empty on purpose — the audio bind cannot be undone, the video bind is undone by material-delete', async () => {
    const a = (await go('audio', freshMedia())).json();
    assert.doesNotMatch(a.note, /restore lists what each written target read before/);
    assert.match(a.note, /restore is empty/);
    assert.match(a.note, /THE BIND IS IRREVERSIBLE/);
    const v = (await go('video', freshMedia())).json();
    assert.doesNotMatch(v.note, /restore lists what each written target read before/);
    assert.match(v.note, /restore is empty/);
    assert.match(v.note, /material-delete/);
    assert.match(v.note, /each target has its own outcome/, 'the rest of the base note stays');
});
