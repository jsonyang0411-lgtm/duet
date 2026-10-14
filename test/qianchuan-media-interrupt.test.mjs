import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import * as audio from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';
import { EXIT } from '../src/errors.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import { FAKE, PATHS, freshMedia, goMedia } from './media-platform.mjs';
import { audioBytes, mp4Bytes, tempRoot, writeFile } from './media-fixtures.mjs';

// REVIEW FINDING S-08 (medium): Ctrl-C was answered with a specific, truthful line only while ONE VOD request or ONE 千川 write was in flight. At every other moment of a run — the pauses of the
// play-info loop, the whole patient read-back after the bind, the library reads — the operator got only the generic "[INTERRUPTED] stopped; a request already handed to the page may still have
// reached the platform", with no result and no --out file to read: the audio IS bound, permanently, and nothing says so. One hook now lives from the token on and says, from a small progress
// variable, where the run is: before the commit, committed, public, bind sent — and for the audio, in capitals, that the bind is irreversible and that the command must not be run again.

const ROOT = path.resolve(import.meta.dirname, '..');
const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const VIDEO = writeFile(root, 'clip.mp4', mp4Bytes({ durationSeconds: 5, width: 1920, height: 1080, mdatBytes: 400000 }));
const AUDIO = writeFile(root, 'clip.mp3', audioBytes(300000));
const SECRETS = [FAKE.AK, FAKE.SK, FAKE.TOKEN, FAKE.AUTH, FAKE.SESSION_KEY];
const SUBJECTS = {
    video: {
        module: video, command: 'asset-upload-video', file: VIDEO, bind: 'bindVideo', list: PATHS.videoList, bindPath: PATHS.bindVideo, library: '视频库', read: 'qianchuan materials --type video',
        vod: () => ({ meta: { Width: 1920, Height: 1080, Duration: 5, Size: fs.statSync(VIDEO).size, Bitrate: 4000000 } }),
    },
    audio: {
        module: audio, command: 'asset-upload-audio', file: AUDIO, bind: 'bindAudio', list: PATHS.audioList, bindPath: PATHS.bindAudio, library: '我的音频', read: 'qianchuan materials --type audio',
        vod: () => ({ meta: { Duration: 31.2, Size: fs.statSync(AUDIO).size, Bitrate: 128000 } }),
    },
};

/**
 * One run of `kind` in which the interrupt hooks are run (as bin/dy.mjs runs them on a signal) at the moment `where` names — `qc(path, n)` at the n-th request to 千川 for `path`, `media(request)`
 * at a VOD or store request, `sleep(ms, n)` in a pause of the flow — and what they said.
 */
async function interrupted(kind, where, { state = freshMedia(), argv = [] } = {}) {
    const s = SUBJECTS[kind];
    const lines = [];
    const before = interruptRegistry().hooks.length;
    const counts = {};
    let fired = false;
    let hooksWhile = null;
    const fire = async () => {
        if (fired) return;
        fired = true;
        hooksWhile = interruptRegistry().hooks.length - before;
        await runInterruptHooks(500, (text) => lines.push(text));
    };
    const r = await goMedia(s.module, s.command, [`--file=${s.file}`, '--execute', ...argv], state, s.vod(), {
        onQc: async ({ path: p }) => { counts[p] = (counts[p] ?? 0) + 1; if (where.qc?.(p, counts[p])) await fire(); },
        onMedia: async (request) => { if (where.media?.(request)) await fire(); },
        onSleep: async (ms, n) => { if (where.sleep?.(ms, n)) await fire(); },
    });
    assert.equal(fired, true, 'the moment came');
    assert.equal(interruptRegistry().hooks.length, before, 'and no hook is left behind when the run is over');
    return { r, lines, text: lines.join(''), hooksWhile };
}
const action = (request) => new URL(request.url).searchParams.get('Action');
// the lines that say where the RUN is (the others say which REQUEST was in flight: the stage machine's own and the write base's)
const stateLine = (lines) => lines.filter((l) => !/a request of this .* run was in flight/.test(l) && !/a write request of this run was in flight/.test(l));

test('at every moment of a run after the token, the interrupt says where the run is — one line, no secret — for both commands: before the commit, with the commit sent, committed, with set-public sent, public, with the bind sent', async () => {
    for (const kind of ['video', 'audio']) {
        const s = SUBJECTS[kind];
        const moments = [
            ['an apply in flight', { media: (rq) => action(rq) === 'ApplyUploadInner' }, /no VOD video was committed by this run that it knows of/],
            ['the data in flight', { media: (rq) => new URL(rq.url).pathname.startsWith('/upload/v1/') }, /no VOD video was committed by this run that it knows of/],
            ['the commit in flight', { media: (rq) => action(rq) === 'CommitUploadInner' }, /the commit was sent and its answer is not known: a VOD video may exist \(its Vid is unknown\)/],
            ['set-public in flight', { qc: (p) => p === PATHS.setPublic }, new RegExp(`a VOD video \\(Vid ${FAKE.VID}\\) is committed; set-video-status-to-public may have been sent`)],
            ['the pause before the first play info', { sleep: (ms, n) => n === 1 }, new RegExp(`a VOD video \\(Vid ${FAKE.VID}\\) is committed and public; the bind has NOT been sent`)],
            ['the play info read', { qc: (p) => p === PATHS.playInfo }, /is committed and public; the bind has NOT been sent/],
            ['the library read before the bind', { qc: (p, n) => p === s.list && n === 1 }, /is committed and public; the bind has NOT been sent/],
        ];
        for (const [label, where, match] of moments) {
            const { lines, text } = await interrupted(kind, where);
            assert.match(text, new RegExp(`\\[INTERRUPTED\\] ${s.command}: `), `${kind} / ${label}: ${text}`);
            assert.match(text, match, `${kind} / ${label}: ${text}`);
            assert.match(text, new RegExp(`${s.library}`), `${kind} / ${label}`);
            assert.equal(stateLine(lines).length, 1, `${kind} / ${label}: one state line, ${lines.length} lines in all`);
            assert.ok(stateLine(lines).every((l) => l.endsWith('\n') && l.split('\n').filter(Boolean).length === 1), `${kind} / ${label}: a line`);
            for (const secret of SECRETS) assert.ok(!text.includes(secret), `${kind} / ${label}: a secret is in what the interrupt says`);
        }
    }
});

test('once the bind has been sent — in flight, in the read-back waits, in the library reads after it — the interrupt says so: the audio MAY BE in 我的音频, THE BIND IS IRREVERSIBLE, read it first, do NOT run again; the video names its way back', async () => {
    for (const kind of ['video', 'audio']) {
        const s = SUBJECTS[kind];
        const lag = () => freshMedia({ [s.bind]: 'slowlag' });
        const moments = [
            ['the bind in flight', { qc: (p) => p === s.bindPath }, lag()],
            ['the library read after the bind', { qc: (p, n) => p === s.list && n === 2 }, lag()],
            ['the first wait of the read-back', { sleep: (ms) => ms === 2500 }, lag()],
            ['the second wait of the read-back', { sleep: (ms) => ms === 4000 }, lag()],
            ['the third wait of the read-back', { sleep: (ms) => ms === 6000 }, lag()],
        ];
        for (const [label, where, state] of moments) {
            const { text, lines } = await interrupted(kind, where, { state });
            assert.match(text, new RegExp(`bind-${kind}-to-owner has been sent`), `${kind} / ${label}: ${text}`);
            assert.match(text, /MAY BE in/, `${kind} / ${label}`);
            assert.match(text, /do NOT run the command again/, `${kind} / ${label}`);
            assert.match(text, new RegExp(s.read.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')), `${kind} / ${label}: names what to read`);
            if (kind === 'audio') {
                assert.match(text, /THE BIND IS IRREVERSIBLE/, label);
                assert.match(text, /a second irreversible bind/, label);
            } else {
                assert.match(text, /qianchuan material-delete --type video --id/, label);
            }
            assert.equal(stateLine(lines).length, 1, `${kind} / ${label}`);
        }
    }
});

test('the token read comes before the hook: nothing of the command is said there, the generic line stands alone', async () => {
    for (const kind of ['video', 'audio']) {
        const { lines } = await interrupted(kind, { qc: (p) => p.endsWith('/auth-key') });
        assert.deepEqual(lines, [], `${kind}: no line of the command at the token read`);
    }
});

test('the line of a VOD request in flight stays beside the state line: a part of an audio in flight gives both', async () => {
    const big = writeFile(root, 'big.mp3', audioBytes(5 * 1048576 + 1)); // the smallest file that goes in parts: init, ONE part, finish
    const s = SUBJECTS.audio;
    const lines = [];
    let fired = false;
    await goMedia(s.module, s.command, [`--file=${big}`, '--execute'], freshMedia(), { meta: { Duration: 31.2, Size: 5 * 1048576 + 1, Bitrate: 128000 } }, {
        onMedia: async (request) => {
            if (!fired && new URL(request.url).searchParams.get('part_number') === '1') { fired = true; await runInterruptHooks(500, (text) => lines.push(text)); }
            return undefined;
        },
    });
    assert.equal(lines.length, 2, lines.join(''));
    assert.equal(lines.filter((l) => /a request of this asset-upload-audio run was in flight \(VOD upload, stage part 1 of 1\)/.test(l)).length, 1);
    assert.equal(stateLine(lines).length, 1);
    assert.match(stateLine(lines)[0], /no VOD video was committed by this run that it knows of/);
});

// ---- real signals -----------------------------------------------------------------------------------------------------------------------

/** Runs media-interrupt-child.mjs, waits until it says PAUSED at `moment`, sends it `signal` and returns what it printed and how it ended. */
function signalled(kind, file, moment, signal = 'SIGINT') {
    return new Promise((resolve, reject) => {
        const home = fs.mkdtempSync(path.join(root, 'home-'));
        const child = spawn(process.execPath, ['--import', path.join(ROOT, 'test/hermetic.mjs'), path.join(ROOT, 'test/media-interrupt-child.mjs'), kind, file, moment], {
            cwd: ROOT, env: { PATH: process.env.PATH, HOME: home, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', LANG: 'en_US.UTF-8' }, stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        let err = '';
        let sent = false;
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`the child did not get to ${moment}: ${out} ${err}`)); }, 30000);
        child.stdout.on('data', (d) => {
            out += d;
            if (!sent && out.includes('PAUSED')) { sent = true; child.kill(signal); }
        });
        child.stderr.on('data', (d) => { err += d; });
        child.on('close', (code, sig) => { clearTimeout(timer); resolve({ code, sig, out, err }); });
    });
}

test('REAL signals: a SIGINT sent to a running command in the pause before the play info, in the third wait of the read-back and in the library read after the bind is answered with the generic line AND the state line, and the process ends with the interrupted exit code', async () => {
    const cases = [
        ['audio', AUDIO, 'sleep:1000', /is committed and public; the bind has NOT been sent/],
        ['audio', AUDIO, 'sleep:6000', /bind-audio-to-owner has been sent.*THE BIND IS IRREVERSIBLE.*do NOT run the command again/s],
        ['audio', AUDIO, `qc:${PATHS.audioList.split('/').pop()}:2`, /bind-audio-to-owner has been sent.*THE BIND IS IRREVERSIBLE/s],
        ['video', VIDEO, 'sleep:2500', /bind-video-to-owner has been sent.*material-delete --type video/s],
    ];
    for (const [kind, file, moment, match] of cases) {
        const { code, out, err } = await signalled(kind, file, moment);
        assert.equal(code, EXIT.INTERRUPTED, `${kind} / ${moment}: exit ${code}\n${err}`);
        assert.ok(!out.includes('FINISHED'), `${kind} / ${moment}: it did not finish`);
        assert.match(err, /\[INTERRUPTED\] stopped; a request already handed to the page may still have reached the platform/, `${kind} / ${moment}: the generic line`);
        assert.match(err, new RegExp(`\\[INTERRUPTED\\] asset-upload-${kind}: `), `${kind} / ${moment}: the state line\n${err}`);
        assert.match(err, match, `${kind} / ${moment}\n${err}`);
        for (const secret of SECRETS) assert.ok(!err.includes(secret), `${kind} / ${moment}: a secret on stderr`);
    }
});
