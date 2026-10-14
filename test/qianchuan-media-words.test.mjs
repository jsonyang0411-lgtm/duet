import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as audio from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';
import { namedCommandLines } from '../src/cli.mjs';
import { freshMedia, goMedia } from './media-platform.mjs';
import { audioBytes, mp4Bytes, tempRoot, writeFile } from './media-fixtures.mjs';

// REVIEW FINDINGS F5, F10 and F11 (small truths of the help and the preview): the default name is the file's own name only if it fits in 50 characters; the one line `dy --help` shows for the audio
// says the bind is irreversible; the list of what is never retried includes set-video-status-to-public (the page retries it three times, this tool once); a preview of these commands sends NOTHING
// (the shared words say "reads are made" and "The preview read each target as it is now"); and the page's audio list lacks audio/mp4, which some systems report for an .m4a.

const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const norm = (text) => text.replace(/\s+/g, ' ');

test('the help of --name says that the default is the file\'s own name only if it fits in 50 characters, else --name is needed', () => {
    for (const [name, help] of [['video', video.help], ['audio', audio.help]]) {
        assert.match(norm(help), /default: the file's own name if it fits in 50 characters, else give --name/, name);
        assert.doesNotMatch(norm(help), /default: the file's own name, as the page does\)/, name);
    }
});

test('the first line of the help of the audio — the one line `dy --help` lists — says THE BIND IS IRREVERSIBLE', () => {
    assert.match(audio.help.split('\n')[0], /THE BIND IS IRREVERSIBLE/);
    assert.match(audio.help.split('\n')[0], /^dy qianchuan asset-upload-audio — /);
    const line = namedCommandLines().find((l) => /qianchuan\s+asset-upload-audio/.test(l));
    assert.match(line, /THE BIND IS IRREVERSIBLE/, line);
    assert.doesNotMatch(video.help.split('\n')[0], /IRREVERSIBLE/, 'the video bind has a way back');
});

test('both helps list set-video-status-to-public among the requests that are never retried, and say that a preview sends nothing — in the --execute line too, not "reads are made"', () => {
    for (const [name, help] of [['video', video.help], ['audio', audio.help]]) {
        const text = norm(help);
        assert.match(text, /never retried[^.]*not set-video-status-to-public/, name);
        assert.doesNotMatch(text, /reads are made, the write request is not/, name);
        assert.match(text, /--execute\s+write it\. Without this flag nothing at all is sent/, name);
    }
});

test('a preview says in its note that it sent no request at all — the base\'s "The preview read each target as it is now" is not true of these commands', async () => {
    const file = writeFile(root, 'clip.mp3', audioBytes(300000));
    const r = await goMedia(audio, 'asset-upload-audio', [`--file=${file}`], freshMedia(), { meta: { Duration: 31.2, Size: 300000, Bitrate: 128000 } });
    assert.equal(r.code, 0, r.err);
    const { note } = r.json();
    assert.doesNotMatch(note, /The preview read each target as it is now/);
    assert.match(note, /nothing was written; add --execute to write\./);
    assert.match(note, /This preview sent no request at all \(not the token, not a library read\)/);
    assert.deepEqual(r.qc, []);
    const v = writeFile(root, 'clip.mp4', mp4Bytes({ durationSeconds: 5, width: 1920, height: 1080, mdatBytes: 400000 }));
    const rv = await goMedia(video, 'asset-upload-video', [`--file=${v}`], freshMedia(), { meta: { Width: 1920, Height: 1080, Duration: 5, Size: fs.statSync(v).size, Bitrate: 4000000 } });
    assert.match(rv.json().note, /This preview sent no request at all/);
});

test('the help of the audio says that the page\'s audio list lacks audio/mp4, which some systems report for an .m4a, and that this tool takes an .m4a by its extension', () => {
    const text = norm(audio.help);
    assert.match(text, /audio\/mp4/);
    assert.match(text, /\.m4a/);
    assert.match(text, /by its extension/);
});
