import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as audio from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';
import { freshMedia, goMedia } from './media-platform.mjs';
import { LONG_SECRETS, audioBytes, longSecret, mp4Bytes, tempRoot, writeFile } from './media-fixtures.mjs';

// REVIEW FINDING F14 (accepted in its cheap form): the temporary credentials are fetched once, before the apply, and also sign the commit, however long the upload took. A very long upload over a
// slow link may outlive them (their life is not known; the page keeps one for ten minutes at most), and a commit refused for that reason leaves every byte on the store and no VOD video. Now the
// token is fetched AGAIN — a read — right before the commit when more than five minutes have passed since it was fetched.

const MINUTE = 60 * 1000;
const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const AUDIO = writeFile(root, 'clip.mp3', audioBytes(300000));
const VIDEO = writeFile(root, 'clip.mp4', mp4Bytes({ durationSeconds: 5, width: 1920, height: 1080, mdatBytes: 400000 }));
const FIRST = { AccessKeyId: 'AKFAKEFIRSTFIRSTFIRST1', SecretAccessKey: LONG_SECRETS.sk, SessionToken: LONG_SECRETS.token };
const SECOND = { AccessKeyId: 'AKFAKESECONDSECONDSEC2', SecretAccessKey: longSecret('FAKEKEYTWO', 44), SessionToken: longSecret('FAKETOKENTWO', 704) };
const creds = (n) => (n === 1 ? FIRST : SECOND);
const SUBJECTS = {
    audio: { module: audio, command: 'asset-upload-audio', file: AUDIO, vod: () => ({ meta: { Duration: 31.2, Size: fs.statSync(AUDIO).size, Bitrate: 128000 } }) },
    video: { module: video, command: 'asset-upload-video', file: VIDEO, vod: () => ({ meta: { Width: 1920, Height: 1080, Duration: 5, Size: fs.statSync(VIDEO).size, Bitrate: 4000000 } }) },
};
/** A run in which `minutes` pass during the upload of the data; the platform signs the apply with the first credentials and requires the commit to be signed with the second. */
function slow(kind, minutes, { state = freshMedia({ creds }), argv = [], vodOptions = {} } = {}) {
    const s = SUBJECTS[kind];
    let clock = Date.UTC(2026, 9, 14, 8, 0, 0);
    return goMedia(s.module, s.command, [`--file=${s.file}`, '--execute', ...argv], state, {
        ...s.vod(), credentials: { sk: FIRST.SecretAccessKey, token: FIRST.SessionToken }, commitCredentials: { sk: SECOND.SecretAccessKey, token: SECOND.SessionToken }, ...vodOptions,
    }, {
        now: () => clock,
        onMedia: async (request) => { if (new URL(request.url).pathname.startsWith('/upload/v1/')) clock += minutes * MINUTE; return undefined; },
    }).then((r) => ({ r, state }));
}

test('more than five minutes after the token, it is fetched again right before the commit and the commit is signed with the fresh credentials — for both commands', async () => {
    for (const kind of ['audio', 'video']) {
        const { r, state } = await slow(kind, 6);
        assert.equal(r.code, 0, `${kind}: ${r.err}`);
        assert.deepEqual(r.violations, [], `${kind}: the platform accepted the commit only if it was signed with the second credentials`);
        assert.equal(state.tokenCalls, 2, kind);
        assert.deepEqual(r.timeline.slice(0, 5), ['qc GET auth-key', 'vod GET ApplyUploadInner', 'vod POST upload', 'qc GET auth-key', 'vod POST CommitUploadInner'], `${kind}: the second token is a read between the data and the commit`);
        const res = r.json();
        assert.equal(res.upload.credentialsRefreshed, true, kind);
        assert.deepEqual(res.requests.map((q) => q.stage).slice(0, 5), ['token', 'apply', 'upload', 'token', 'commit'], `${kind}: the record is where the request was made`);
        assert.equal(res.requests[3].again, true, kind);
        assert.equal(res.platformWrites, 4, `${kind}: the refresh is a read: upload, commit, set-public, bind`);
    }
});

test('five minutes or less after the token it is not fetched again; and --until upload never fetches it again (there is no commit)', async () => {
    for (const kind of ['audio', 'video']) {
        const { state, r } = await slow(kind, 5, { vodOptions: { commitCredentials: null } });
        assert.equal(state.tokenCalls, 1, kind);
        assert.equal(r.json().upload.credentialsRefreshed, undefined, kind);
    }
    const { state } = await slow('audio', 30, { argv: ['--until', 'upload'], vodOptions: { commitCredentials: null } });
    assert.equal(state.tokenCalls, 1);
});

test('a token that cannot be fetched again leaves the data on the store and the commit unsent: FAILED at the commit, kind local, with the reason — and a wall or a login met there stops the run (76, 77)', async () => {
    for (const kind of ['audio', 'video']) {
        const refused = await slow(kind, 6, { state: freshMedia({ creds, tokenOn: { 2: 'refuse' } }) });
        assert.equal(refused.r.code, 1, kind);
        const res = refused.r.json();
        assert.deepEqual([res.failedAt.stage, res.failedAt.kind, res.failedAt.requestLeft], ['commit', 'local', false], kind);
        assert.match(res.items[0].detail, /credentials could not be fetched again before the commit/, kind);
        assert.match(res.items[0].detail, /all the data is stored on the store but NOT committed/, kind);
        assert.ok(!refused.r.stages.includes('commit'), `${kind}: the commit was not sent`);
        assert.equal(res.platformWrites, 1, `${kind}: only the data left`);
        for (const [mode, code, stop] of [['wall', 76, 'wall'], ['login', 77, 'login']]) {
            const r2 = await slow(kind, 6, { state: freshMedia({ creds, tokenOn: { 2: mode } }) });
            assert.equal(r2.r.code, code, `${kind} / ${mode}`);
            assert.equal(r2.r.json().stop.kind, stop, `${kind} / ${mode}`);
        }
    }
});

test('the fresh credentials are secrets too: a commit refusal that quotes them shows nothing of them', async () => {
    const { r } = await slow('audio', 6, {
        vodOptions: { faults: [{ stage: 'commit', mode: 'refuse-text', text: `refused ${SECOND.SessionToken} and ${SECOND.SecretAccessKey}` }] },
    });
    assert.equal(r.code, 1);
    const printed = `${r.out}\n${r.err}`;
    for (const secret of [FIRST.SessionToken, SECOND.SessionToken, SECOND.SecretAccessKey]) assert.ok(!printed.includes(secret.slice(0, 20)), 'a piece of a secret is in the output');
    assert.match(r.json().items[0].detail, /<credential>/);
});
