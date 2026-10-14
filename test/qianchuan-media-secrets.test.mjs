import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as audio from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';
import { requestLedger } from '../src/ledger.mjs';
import { AAVID, FAKE, freshMedia, goMedia } from './media-platform.mjs';
import { LONG_SECRETS, audioBytes, fillerWords, mp4Bytes, tempRoot, writeFile, writeSparseMp4 } from './media-fixtures.mjs';

// Decision D2 of the media-upload build (for BOTH commands, asset-upload-video and asset-upload-audio): the temporary credentials of the uploader (the key id, the secret key, the session token) and the opaque strings the platform hands out for one upload (the
// store's Auth, the session key) live in memory for the length of ONE command and reach NO output: not stdout, not stderr, not the file --out writes, not the ledger of requests, not the request
// log (DY_REQUEST_LOG), not an error message — in a run that succeeds, in a run that stops at every stage, and in a run where the PLATFORM quotes them back in its refusal. The advertiser id is
// in no record of the requests either. This file scans every output of every scenario for the fake strings.

const MIB = 1048576;
const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const FILE = writeFile(root, 'clip.mp4', mp4Bytes({ durationSeconds: 5, width: 1920, height: 1080, mdatBytes: 400000 }));
const BIG = writeSparseMp4(root, 'big.mp4', 12 * MIB, { durationSeconds: 10 });
const AUDIO_FILE = writeFile(root, 'clip.mp3', audioBytes(300000));
const AUDIO_BIG = writeFile(root, 'big.mp3', audioBytes(12 * MIB, 7));
const SECRETS = [FAKE.AK, FAKE.SK, FAKE.TOKEN, FAKE.AUTH, FAKE.SESSION_KEY];

/** The two commands, each with a small file (the direct upload) and a big one (the multipart upload), and the way its fake VOD measures a file. */
const SUBJECTS = [
    {
        kind: 'video', module: video, command: 'asset-upload-video', small: FILE, big: BIG, bind: 'bindVideo',
        meta: (file) => { const size = fs.statSync(file).size; const duration = file === BIG ? 10 : 5; return { Width: 1920, Height: 1080, Duration: duration, Size: size, Bitrate: Math.floor((8 * size) / duration) }; },
    },
    {
        kind: 'audio', module: audio, command: 'asset-upload-audio', small: AUDIO_FILE, big: AUDIO_BIG, bind: 'bindAudio',
        meta: (file) => ({ Duration: 31.2, Size: fs.statSync(file).size, Bitrate: 128000 }),
    },
];

/** Runs a scenario with every output captured: the result, stderr, the --out file, the transport's ledger and a real request log file. Returns all of them as one string and the pieces. */
async function scan(subject, label, file, vodOptions, state = freshMedia(), argv = [], options = {}) {
    const tag = `${subject.kind}-${label.replace(/\W+/g, '-')}`;
    const outFile = path.join(root, `out-${tag}.json`);
    const logFile = path.join(root, `log-${tag}.log`);
    const ledger = requestLedger({ DY_REQUEST_LOG: logFile }, { command: subject.command });
    const lines = [];
    const r = await goMedia(subject.module, subject.command, [`--file=${file}`, '--execute', '--out', outFile, ...argv], state, { meta: subject.meta(file), ...vodOptions }, {
        ledger: (line) => { lines.push(line); ledger(line); }, ...options,
    });
    const written = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
    const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
    // what a person or a file can end up holding: stdout, stderr, the --out file and the request log; the raw lines the transport hands its ledger hook are in-process (their URLs carry the query by design)
    const shown = [r.out, r.err, written, log].join('\n=====\n');
    const everything = [shown, JSON.stringify(lines), JSON.stringify(r.factory.ledger)].join('\n=====\n');
    return { r, written, res: written ? JSON.parse(written) : null, log, lines, shown, everything, label: `${subject.kind} ${label}` };
}

const nothingSecret = (s) => {
    for (const secret of SECRETS) assert.ok(!s.everything.includes(secret), `${s.label}: a secret reached an output: ${secret}`);
    assert.ok(!s.shown.includes(AAVID), `${s.label}: the advertiser id is in an output`);
};

test('a clean run, direct and multipart, of a video and of an audio: no secret in stdout, stderr, the --out file, the ledger or the request log; the log has paths and no queries', async () => {
    for (const subject of SUBJECTS) {
        for (const [label, file] of [['direct', subject.small], ['multipart', subject.big]]) {
            const s = await scan(subject, label, file, {});
            assert.equal(s.r.code, 0, `${s.label}: ${s.r.err}`);
            nothingSecret(s);
            assert.equal(s.res.command, subject.command, `${s.label}: the result is in the --out file`);
            assert.match(s.r.err, /^wrote .*out-/m, `${s.label}: stderr says where the result went`);
            const entries = s.log.trim().split('\n').map((l) => JSON.parse(l));
            assert.ok(entries.length >= 9, `${s.label}: ${entries.length} requests in the log`);
            for (const e of entries) {
                assert.ok(!('url' in e) && !e.path.includes('?'), `${s.label}: the log holds the path without its query`);
                assert.deepEqual(Object.keys(e).filter((k) => /header|body|auth|cookie|token/i.test(k)), [], `${s.label}: no header, body or credential field`);
            }
            assert.ok(entries.some((e) => e.purpose === 'media-apply') && entries.some((e) => e.purpose === 'media-commit'), `${s.label}: the media requests are labelled`);
            assert.equal(entries.filter((e) => e.purpose?.startsWith('media-')).every((e) => e.site === 'qianchuan'), true);
        }
    }
});

test('the platform quotes every secret back in its refusal, at every VOD stage: the result shows the words with them removed', async () => {
    for (const subject of SUBJECTS) {
        for (const [stage, file, part] of [['apply', subject.small], ['upload', subject.small], ['commit', subject.small], ['init', subject.big], ['part', subject.big, 2], ['finish', subject.big]]) {
            const s = await scan(subject, `echo-${stage}${part ?? ''}`, file, { faults: [{ stage, mode: 'refuse-echo', ...(part ? { part } : {}) }] });
            assert.equal(s.r.code, 1, `${s.label}: ${s.r.err}`);
            nothingSecret(s);
            const { res } = s;
            assert.equal(res.failedAt.stage, stage);
            assert.match(res.items[0].detail, /<credential>/, `${s.label}: the secrets are shown as <credential>`);
            assert.match(res.items[0].detail, /<digits>/, `${s.label}: a run of digits (an account) is masked`);
            assert.ok(!res.items[0].detail.includes('7777777777'));
        }
    }
});

test('a run that stops at any --until stage, and runs that fail at the 千川 stages, show no secret either', async () => {
    for (const subject of SUBJECTS) {
        for (const stage of ['token', 'apply', 'upload', 'commit', 'public']) {
            nothingSecret(await scan(subject, `until-${stage}`, subject.small, {}, freshMedia(), ['--until', stage]));
        }
        for (const [label, state] of [['token-refuse', freshMedia({ token: 'refuse' })], ['public-lost', freshMedia({ setPublic: 'lost' })], ['playinfo-never', freshMedia({ playInfo: 'never' })],
            ['bind-lost', freshMedia({ [subject.bind]: 'lost' })], ['bind-slowlag', freshMedia({ [subject.bind]: 'slowlag' })], ['token-extra', freshMedia({ token: 'extra-keys' })]]) {
            nothingSecret(await scan(subject, label, subject.small, {}, state));
        }
    }
});

test('the preview shows no secret, no path of the file, and writes the --out file once', async () => {
    for (const subject of SUBJECTS) {
        const outFile = path.join(root, `preview-out-${subject.kind}.json`);
        const r = await goMedia(subject.module, subject.command, [`--file=${subject.small}`, '--out', outFile], freshMedia(), { meta: subject.meta(subject.small) });
        assert.equal(r.code, 0);
        const written = fs.readFileSync(outFile, 'utf8');
        const text = `${r.out}\n${r.err}\n${written}`;
        for (const secret of SECRETS) assert.ok(!text.includes(secret));
        assert.ok(!written.includes(subject.small), `${subject.kind}: the path of the file is not in the result`);
        assert.ok(!written.includes(root), `${subject.kind}: nor the directory it is in`);
        assert.ok(!r.err.split('\n').filter((line) => !line.startsWith('wrote ')).join('\n').includes(root), `${subject.kind}: nor in what is said on stderr (but the dispatcher's own "wrote <file>" line)`);
    }
});

test('an existing --out file is never overwritten by a run (a usage error before anything is made), so the result of an earlier run is not lost', async () => {
    for (const subject of SUBJECTS) {
        const existing = path.join(root, `existing-out-${subject.kind}.json`);
        fs.writeFileSync(existing, '{"earlier":true}');
        const r = await goMedia(subject.module, subject.command, [`--file=${subject.small}`, '--execute', '--out', existing], freshMedia(), { meta: subject.meta(subject.small) }, { expectMade: 0 });
        assert.equal(r.code, 2);
        assert.equal(fs.readFileSync(existing, 'utf8'), '{"earlier":true}');
        assert.deepEqual(r.qc, []);
    }
});

test('long secrets quoted deep in a refusal — the cut of the words lies inside them — reach no output: a session token of 704 characters, the store Auth, the session key, with --out, for both commands', async () => {
    const L = LONG_SECRETS;
    const creds = { AccessKeyId: L.ak, SecretAccessKey: L.sk, SessionToken: L.token };
    const leaks = (text, secret) => text.includes(secret.slice(0, 16)) || text.includes(secret.slice(-16));
    let checked = 0;
    for (const subject of SUBJECTS) {
        for (const [stage, name, part, file] of [['apply', 'token', 0, subject.small], ['upload', 'auth', 0, subject.small], ['commit', 'sessionKey', 0, subject.small], ['part', 'token', 2, subject.big], ['init', 'sessionKey', 0, subject.big]]) {
            for (const offset of [0, 120, 280, 299]) {
                const text = `${fillerWords(offset)}${L[name]} the end`;
                const s = await scan(subject, `long-${stage}-${name}-${offset}`, file, {
                    faults: [{ stage, mode: 'refuse-text', text, ...(part ? { part } : {}) }], credentials: { sk: L.sk, token: L.token }, auth: L.auth, sessionKey: L.sessionKey,
                }, freshMedia({ creds }));
                assert.equal(s.r.code, 1, `${s.label}: ${s.r.err}`);
                assert.equal(s.res.failedAt.stage, stage, s.label);
                for (const [which, secret] of Object.entries(L)) assert.ok(!leaks(s.everything, secret), `${s.label}: a piece of ${which} reached an output`);
                assert.ok(!s.everything.includes(L.token), `${s.label}: the whole token`);
                checked += 1;
            }
        }
    }
    assert.equal(checked, SUBJECTS.length * 5 * 4);
});
