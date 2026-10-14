import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as upload from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import { uploadPlan } from '../src/commands/qianchuan/vod-protocol.mjs';
import { AAVID, FAKE, GFVERSION, OTHER_SHOP, PATHS, audioRow, freshMedia, goMedia } from './media-platform.mjs';
import { audioBytes, tempRoot, writeFile, writeSparseFile } from './media-fixtures.mjs';

// `qianchuan asset-upload-audio`: upload one audio file into the account's 我的音频 the way the 图文 form's 「本地上传」 tab does — the token, the VOD upload (the same uploader as a video, with
// the file type "video"), the page's own steps after it (set public, play info — no cover for an audio), and the BIND into the library, which cannot be undone: no request exists in the saved page
// code to rename, tag or delete an audio. A preview reads and checks only; a run sends each request once. EVIDENCE: built from saved page code (two independent offline readings), run for real
// only up to the commit (2026-10-14); the 千川 side here is a fake that answers in the shapes that code reads — and, for the audio list, the audio bind and the play info of an audio, in shapes the code only
// half shows (the notes in test/media-platform.mjs) — and the VOD side is the fake of test/media-fakes.mjs. Every id, name, number and file here is made up.

const MIB = 1048576;
const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const run = (argv, state = freshMedia(), vodOptions = {}, options = {}) => goMedia(upload, 'asset-upload-audio', argv, state, vodOptions, options);

const clip = (name = 'clip.mp3', size = 300000) => writeFile(root, name, audioBytes(size));
// what VOD's GetMeta might say of an audio: made up (the page reads none of it for an audio)
const vodFor = (file, over = {}) => ({ meta: { Duration: 31.2, Size: fs.statSync(file).size, Bitrate: 128000 }, ...over });
const printed = (r) => `${r.out}\n${r.err}`;
const SECRETS = [FAKE.AK, FAKE.SK, FAKE.TOKEN, FAKE.AUTH, FAKE.SESSION_KEY];
const outcomes = (res) => res.items.map((i) => i.outcome);

// ---- what the command says about itself -------------------------------------------------------------------------------------------------

test('the help says plainly what this is: built from saved page code, run for real only up to the commit, the bind is irreversible (in capitals), the 20 MiB is a note, the stages and --until commit (the last stage that leaves the object unpublished) are the way to test', () => {
    const { help } = upload;
    assert.match(help, /^dy qianchuan asset-upload-audio /);
    assert.match(help, /THE BIND IS IRREVERSIBLE/);
    assert.match(help, /saved page code/);
    assert.match(help, /ran only up to the commit/);
    assert.match(help, /NEVER run/);
    assert.match(help, /20 MiB/);
    assert.match(help, /--until commit/);
    assert.match(help, /--until public publishes it/);
    assert.match(help, /mp3/);
    assert.match(help, /m4a/);
    assert.match(help, /no (?:rename|request)/i);
    assert.doesNotMatch(help, /material-delete --type audio/, 'there is no such command to point to');
    assert.deepEqual(Object.keys(upload.options).sort(), Object.keys(video.options).sort(), 'the same options as the video command');
});

// ---- the preview -----------------------------------------------------------------------------------------------------------------

test('a preview reads and checks and sends NOTHING to any platform: no token (it is a credential), no VOD request, no 千川 request; it shows the file, the library name, the plan of requests (no cover step) and, in capitals, that the bind is irreversible', async () => {
    const file = clip();
    const state = freshMedia();
    const r = await run([`--file=${file}`], state, vodFor(file));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.executed, res.overall, res.platformWrites], ['qianchuan', 'asset-upload-audio', false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual(r.qc, [], 'not a single 千川 request');
    assert.equal(r.vod.state.requests.length, 0, 'not a single VOD or store request');
    assert.equal(state.tokenCalls, 0, 'the token is a credential: not requested in a preview');
    assert.deepEqual([res.items.length, res.items[0].targetId, res.items[0].outcome], [1, 'new-upload', 'PREVIEW']);
    assert.match(res.items[0].detail, /will upload "clip\.mp3" \(<digits> bytes\) and bind it into the 我的音频 as "clip\.mp3"/, 'a run of six digits or more in a text is masked by the result writer');
    assert.match(res.items[0].detail, /THE BIND IS IRREVERSIBLE/);
    assert.deepEqual(res.file, { name: 'clip.mp3', bytes: 300000, extension: '.mp3', typeByExtension: 'audio/mpeg', sha256: res.file.sha256 });
    assert.match(res.file.sha256, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(res).includes(file), 'the path of the file is not in the result');
    assert.deepEqual(res.library, { name: 'clip.mp3', maxPages: 3 });
    assert.deepEqual(res.plan.map((p) => p.stage), ['token', 'apply', 'upload', 'commit', 'public', 'play-info', 'read-before-bind', 'bind', 'read-back']);
    assert.equal(res.plan.find((p) => p.stage === 'play-info').path, PATHS.playInfo);
    assert.deepEqual(res.plan.find((p) => p.stage === 'bind'), { stage: 'bind', method: 'POST', host: 'qianchuan', path: PATHS.bindAudio, writeLike: true, irreversible: true });
    assert.equal(res.plan.find((p) => p.stage === 'read-before-bind').path, PATHS.audioList);
    assert.match(res.irreversible, /^THE BIND IS IRREVERSIBLE/);
    assert.match(res.irreversible, /--until commit/);
    assert.match(r.err, /note: THE BIND IS IRREVERSIBLE/);
    assert.match(res.evidence, /saved page code/);
    assert.match(res.evidence, /ran only up to the commit/);
    assert.match(res.evidence, /NEVER run/);
    assert.deepEqual(res.request, {
        method: 'POST', path: PATHS.bindAudio, query: { aavid: '<digits>', gfversion: GFVERSION },
        body: { audio_info: { source: 45, material_platform: 45, bind_infos: [{ audio_id: '<the Vid of the commit answer>', file_name: 'clip.mp3' }] }, aavid: '<digits>' },
    });
    assert.match(res.note, /nothing was written; add --execute/);
    assert.equal(res.transportCapability.rawBytes, true);
    assert.equal(res.fileNote, undefined, 'a small file has no note');
});

test('the preview of a file that needs a multipart upload lists init, the parts with their sizes, and finish', async () => {
    const file = clip('big.mp3', 12 * MIB);
    const r = await run([`--file=${file}`], freshMedia(), vodFor(file));
    const res = r.json();
    assert.deepEqual(res.plan.map((p) => p.stage), ['token', 'apply', 'init', 'part', 'finish', 'commit', 'public', 'play-info', 'read-before-bind', 'bind', 'read-back']);
    assert.deepEqual(res.plan.find((p) => p.stage === 'part'), { stage: 'part', method: 'POST', host: 'store', count: 2, bytes: [5 * MIB, 7 * MIB], writeLike: true });
    assert.deepEqual(r.qc, []);
});

test('--name is the library name (the page\'s default is the file\'s own name with its extension); the request shows it; the type is taken from the extension in any case', async () => {
    const file = clip('源文件.MP3');
    const r = await run([`--file=${file}`, '--name', '测试音频A'], freshMedia(), vodFor(file));
    const res = r.json();
    assert.deepEqual(res.library, { name: '测试音频A', maxPages: 3 });
    assert.equal(res.request.body.audio_info.bind_infos[0].file_name, '测试音频A');
    assert.deepEqual([res.file.name, res.file.extension, res.file.typeByExtension], ['源文件.MP3', '.mp3', 'audio/mpeg']);
    const m4a = clip('voice.m4a');
    const second = await run([`--file=${m4a}`], freshMedia(), vodFor(m4a));
    assert.deepEqual([second.json().file.typeByExtension, second.json().library.name], ['audio/x-m4a', 'voice.m4a']);
});

test('a file of a type the page filters out is blocked in the preview and FAILED in a run, with the page\'s own words — nothing is sent either way; an mp4 is not an audio and a name with no extension is not a type', async () => {
    for (const name of ['voice.wav', 'clip.mp4', 'noextension', 'clip.mp3.txt', '.mp3']) {
        const file = clip(name);
        const preview = await run([`--file=${file}`], freshMedia(), vodFor(file));
        assert.equal(preview.code, 0, `${name}: a preview never fails`);
        const p = preview.json();
        assert.equal(p.items[0].blocked, true, name);
        assert.match(p.items[0].detail, /当前上传文件存在不支持的格式，已为您自动过滤/, name);
        const executed = await run([`--file=${file}`, '--execute'], freshMedia(), vodFor(file));
        assert.equal(executed.code, 1, name);
        const x = executed.json();
        assert.deepEqual([x.executed, x.overall, x.platformWrites, x.items[0].outcome, x.items[0].notSent], [true, 'FAILED', 0, 'FAILED', true], name);
        assert.deepEqual(x.refusedBy, { rule: 'format', source: 'page', words: '当前上传文件存在不支持的格式，已为您自动过滤' }, name);
        assert.deepEqual([executed.qc, executed.vod.state.requests.length], [[], 0], name);
    }
});

test('the 20 MiB the page states is a NOTE, not a rule: a file over it is previewed and run all the same, with the note in the result and on stderr; at exactly 20 MiB there is no note', async () => {
    const exact = writeSparseFile(root, 'exact.mp3', 20 * MIB);
    const a = await run([`--file=${exact}`], freshMedia(), vodFor(exact));
    assert.equal(a.json().fileNote, undefined);
    assert.doesNotMatch(a.err, /20 MiB/);
    const over = writeSparseFile(root, 'over.mp3', 20 * MIB + 1);
    const b = await run([`--file=${over}`], freshMedia(), vodFor(over));
    assert.equal(b.code, 0, b.err);
    const res = b.json();
    assert.notEqual(res.items[0].blocked, true, 'not blocked');
    assert.match(res.fileNote, /20 MiB/);
    assert.match(res.fileNote, /not enforced/);
    assert.match(res.fileNote, /the platform may refuse it/);
    assert.match(b.err, /note: .*20 MiB/);
    assert.equal(res.refusedBy, undefined);
});

test('a big audio is uploaded in parts all the same: a run of a 21 MiB file puts the very file in the store and is VERIFIED, with the note carried in the result', async () => {
    const file = clip('large.mp3', 21 * MIB);
    const state = freshMedia();
    const r = await run([`--file=${file}`, '--execute'], state, vodFor(file));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.violations, []);
    assert.ok(r.vod.state.assembled.equals(fs.readFileSync(file)), 'the store holds the very file');
    const res = r.json();
    assert.equal(res.upload.parts, uploadPlan(21 * MIB).parts.length);
    assert.equal(res.overall, 'VERIFIED');
    assert.match(res.fileNote, /20 MiB/);
});

// ---- usage errors: nothing is made ------------------------------------------------------------------------------------------------

test('every problem with the arguments is a usage error (exit 2) and no transport is made', async () => {
    const file = clip('usage.mp3');
    const longName = `${'x'.repeat(60)}.mp3`;
    const cases = [
        [[], /--file is required/], [['--file', path.join(root, 'nothing.mp3')], /cannot be read/], [['--file', root], /not a regular file/], [['--file', writeFile(root, 'empty.mp3', '')], /is empty/],
        [[`--file=${file}`, '--name', 'x'.repeat(51)], /51 characters/], [[`--file=${file}`, '--name', '   '], /name must not be empty/], [[`--file=${writeFile(root, longName, audioBytes(1000))}`], /give --name/],
        [[`--file=${file}`, '--until', 'everything'], /--until must be one of/], [[`--file=${file}`, '--until', ''], /--until must be one of/],
        [[`--file=${file}`, '--transport', 'http'], /not available for this write command/], [[`--file=${file}`, '--aavid', 'abc'], /--aavid must be digits/],
        [[`--file=${file}`, '--max-pages', '0'], /max-pages/], [[`--file=${file}`, '--out', path.join(root, 'nodir', 'out.json')], /directory/],
    ];
    for (const [argv, match] of cases) {
        const r = await run(argv, freshMedia(), vodFor(file), { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, match, argv.join(' '));
        assert.deepEqual(r.qc, []);
    }
    const out = path.join(root, 'exists.json');
    fs.writeFileSync(out, '{}');
    const r = await run([`--file=${file}`, '--out', out, '--execute'], freshMedia(), vodFor(file), { expectMade: 0 });
    assert.equal(r.code, 2);
    assert.match(r.err, /already exists/);
});

// ---- capability: a transport that cannot send raw bytes, a tab without the csrf cookie, an identity ------------------------------

test('a transport that cannot send raw bytes makes the target BLOCKED with the reason and sends nothing; so does a tab with no csrftoken cookie', async () => {
    const file = clip('blocked.mp3');
    const noBinary = await run([`--file=${file}`, '--execute'], freshMedia(), vodFor(file), { binary: false });
    assert.equal(noBinary.code, 1);
    const a = noBinary.json();
    assert.deepEqual([a.items[0].outcome, a.items[0].notSent, a.platformWrites], ['FAILED', true, 0]);
    assert.match(a.items[0].detail, /cannot send raw bytes|supportsBinary|raw-bytes/);
    assert.deepEqual([noBinary.qc, noBinary.vod.state.requests.length], [[], 0]);
    assert.equal(a.transportCapability.rawBytes, false);
    const noCsrf = await run([`--file=${file}`, '--execute'], freshMedia(), vodFor(file), { csrf: null });
    assert.equal(noCsrf.code, 1);
    assert.match(noCsrf.json().items[0].detail, /csrftoken/);
    assert.deepEqual([noCsrf.qc, noCsrf.vod.state.requests.length], [[], 0]);
});

test('an identity that is not the expected one stops the run before anything is sent but the identity request itself (79)', async () => {
    const file = clip('identity.mp3');
    const state = freshMedia({ shop: OTHER_SHOP });
    const r = await run([`--file=${file}`, '--execute', '--expect-shop-id', '9100000000000001', '--expect-aavid', AAVID], state, vodFor(file));
    assert.equal(r.code, 79);
    assert.deepEqual(r.qc, ['GET /ad/api/v1/account/user/info']);
    assert.equal(r.vod.state.requests.length, 0);
    assert.equal(state.tokenCalls, 0);
});

// ---- a whole run -------------------------------------------------------------------------------------------------------------------

test('a run of a small audio: token, apply, ONE direct upload, commit, set public, play info, the library before, the bind, the library again — each request once, in this order — and both items VERIFIED_SUCCESS; no cover, no rules over a measure, no way back', async () => {
    const file = clip('run.mp3');
    const state = freshMedia();
    const r = await run([`--file=${file}`, '--execute', '--name', '测试音频run'], state, vodFor(file));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.violations, [], 'the fake platform found nothing wrong with any request');
    assert.deepEqual(r.timeline, [
        'qc GET auth-key', 'vod GET ApplyUploadInner', 'vod POST upload', 'vod POST CommitUploadInner', 'qc POST set-video-status-to-public', 'qc GET get-video-play-info',
        'qc GET get-my-audio-list', 'qc POST bind-audio-to-owner', 'qc GET get-my-audio-list',
    ]);
    assert.deepEqual(r.waits, [1000], 'the page waits 1 s before its first play-info read');
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [true, 'VERIFIED', 4]);
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome]), [['new-upload', 'VERIFIED_SUCCESS'], ['new-audio', 'VERIFIED_SUCCESS']]);
    assert.deepEqual(res.restore, []);
    assert.equal(res.undo, undefined, 'there is no way back to offer');
    assert.match(res.irreversible, /^THE BIND IS IRREVERSIBLE/);
    assert.match(r.err, /note: THE BIND IS IRREVERSIBLE/);
    assert.deepEqual(state.audioBinds, [{ audio_info: { source: 45, material_platform: 45, bind_infos: [{ audio_id: FAKE.VID, file_name: '测试音频run' }] }, aavid: AAVID }]);
    assert.deepEqual(state.binds, [], 'the video bind was not used');
    assert.deepEqual(state.publics, [{ vid: FAKE.VID, aavid: AAVID }]);
    assert.deepEqual(state.playInfoReads.map((q) => [q.vid, q.supportFresh]), [[FAKE.VID, undefined]], 'the audio asks for the play info without supportFresh');
    assert.deepEqual(state.coverReads, [], 'an audio has no cover');
    const search = { page: '1', limit: '20', file_name: '测试音频run', source: '45', aavid: AAVID, gfversion: GFVERSION };
    assert.deepEqual(state.audioReads, [search, search], 'ONE window before and after the bind: the page\'s own search (review findings S-04 and F3)');
    assert.equal(res.upload.vid, FAKE.VID);
    assert.deepEqual([res.upload.direct, res.upload.parts, res.upload.storeUri, res.upload.isDuplicate], [true, 1, FAKE.STORE_URI, false]);
    assert.equal(res.upload.platformMeta, undefined, 'no rules are applied to the platform\'s measure of an audio');
    assert.equal(res.upload.metaFrom, undefined);
    assert.equal(res.createdRow.audioId, FAKE.VID);
    assert.equal(res.createdRow.fileName, '测试音频run');
    assert.deepEqual(res.library.beforeWindow, { pages: 1, complete: true, searched: true });
    assert.deepEqual(res.library.afterWindow, { pages: 1, complete: true, searched: true });
    assert.equal(res.file.sha256, res.file.sha256.toLowerCase());
    for (const secret of SECRETS) assert.ok(!printed(r).includes(secret), `a secret is in the output: ${secret}`);
    // the requests block: names and sizes, never a value
    assert.deepEqual(res.requests.map((q) => q.stage), ['token', 'apply', 'upload', 'commit', 'public', 'play-info', 'read-before-bind', 'bind', 'read-back']);
    assert.deepEqual(res.requests.map((q) => q.host), ['qianchuan', 'vod-api', 'store', 'vod-api', 'qianchuan', 'qianchuan', 'qianchuan', 'qianchuan', 'qianchuan']);
    assert.deepEqual(res.requests.find((q) => q.stage === 'upload').body, { kind: 'bytes', bytes: fs.statSync(file).size });
    assert.equal(res.requests.find((q) => q.stage === 'bind').path, PATHS.bindAudio);
    assert.deepEqual(res.requests.find((q) => q.stage === 'read-back').queryKeys, ['page', 'limit', 'file_name', 'source', 'aavid', 'gfversion']);
    assert.deepEqual(res.requests.find((q) => q.stage === 'read-before-bind').queryKeys, ['page', 'limit', 'file_name', 'source', 'aavid', 'gfversion']);
});

test('a run of an audio that needs a multipart upload: init, the parts one after the other, finish, then the same steps — and the store holds the very file', async () => {
    const file = clip('bigrun.mp3', 12 * MIB);
    const state = freshMedia();
    const r = await run([`--file=${file}`, '--execute'], state, vodFor(file));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.violations, []);
    assert.deepEqual(r.stages, ['apply', 'init', 'part:1', 'part:2', 'finish', 'commit']);
    assert.ok(r.vod.state.assembled.equals(fs.readFileSync(file)), 'the store holds the very file');
    const res = r.json();
    assert.equal(res.platformWrites, 7, 'init, two parts, finish, commit, set public, bind');
    assert.deepEqual([res.upload.direct, res.upload.parts], [false, 2]);
    assert.equal(res.overall, 'VERIFIED');
});

test('nothing about the platform\'s measure of an audio matters, and neither does a missing cover: a commit that measured 480x360 for half a second and a play info with no cover address still end VERIFIED, and an upload VOD calls a duplicate is said so', async () => {
    const file = clip('measure.mp3');
    const state = freshMedia({ playInfo: 'nocover' });
    const r = await run([`--file=${file}`, '--execute'], state, vodFor(file, { meta: { Width: 480, Height: 360, Duration: 0.5, Size: fs.statSync(file).size, Bitrate: 1 }, isDuplicate: true }));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(r.json().upload.isDuplicate, true);
    assert.deepEqual(state.coverReads, []);
    assert.ok(!r.timeline.includes('qc GET MGetPlayInfosV2'));
});

// ---- --until ------------------------------------------------------------------------------------------------------------------------

const UNTIL = {
    token: { timeline: ['qc GET auth-key'], writes: 0, exists: /credential/ },
    apply: { timeline: ['qc GET auth-key', 'vod GET ApplyUploadInner'], writes: 0, exists: /upload session/ },
    upload: { timeline: ['qc GET auth-key', 'vod GET ApplyUploadInner', 'vod POST upload'], writes: 1, exists: /not committed|no VOD video/ },
    commit: { timeline: ['qc GET auth-key', 'vod GET ApplyUploadInner', 'vod POST upload', 'vod POST CommitUploadInner'], writes: 2, exists: /VOD video/ },
    public: {
        timeline: ['qc GET auth-key', 'vod GET ApplyUploadInner', 'vod POST upload', 'vod POST CommitUploadInner', 'qc POST set-video-status-to-public', 'qc GET get-video-play-info'], writes: 3, exists: /public/,
    },
};

test('--until <stage> stops cleanly after that stage: exit 0, the headline says so, the result names the Vid and the store URI (no secret) and what is left on the platform; nothing later is sent, the audio is never bound', async () => {
    const file = clip('until.mp3');
    for (const [stage, want] of Object.entries(UNTIL)) {
        const state = freshMedia();
        const r = await run([`--file=${file}`, '--execute', '--until', stage], state, vodFor(file));
        assert.equal(r.code, 0, `${stage}: ${r.err}`);
        assert.deepEqual(r.timeline, want.timeline, stage);
        const res = r.json();
        assert.deepEqual([res.executed, res.overall, res.platformWrites], [true, 'STOPPED_ON_REQUEST', want.writes], stage);
        assert.equal(res.stoppedOnRequest.after, stage);
        assert.equal(res.items.length, 1, stage);
        assert.equal(res.items[0].outcome, 'ACCEPTED_UNVERIFIED', stage);
        assert.match(res.items[0].detail, new RegExp(`^stopped on request after ${stage} \\(--until ${stage}\\)`), stage);
        assert.match(res.stoppedOnRequest.exists, want.exists, stage);
        assert.deepEqual([state.audioBinds, state.binds], [[], []], `${stage}: nothing was bound`);
        assert.deepEqual(state.audioReads, [], `${stage}: the library was not read`);
        if (['commit', 'public'].includes(stage)) assert.equal(res.upload.vid, FAKE.VID, stage);
        if (['apply', 'upload', 'commit', 'public'].includes(stage)) assert.equal(res.upload.storeUri, FAKE.STORE_URI, stage);
        assert.match(res.irreversible, /^THE BIND IS IRREVERSIBLE/, `${stage}: said even when the run stops before the bind`);
        for (const secret of SECRETS) assert.ok(!printed(r).includes(secret), `${stage}: a secret is in the output: ${secret}`);
        assert.match(r.err, /stopped on request after/, 'and stderr says so once');
    }
});

test('--until bind is the whole run; --until in a preview is shown in the plan (the stages that would not run are marked, there is no cover among them) and sends nothing', async () => {
    const file = clip('untilbind.mp3');
    const a = await run([`--file=${file}`, '--execute', '--until', 'bind'], freshMedia(), vodFor(file));
    assert.equal(a.code, 0, a.err);
    assert.equal(a.json().overall, 'VERIFIED');
    assert.equal(a.json().stoppedOnRequest, undefined);
    const b = await run([`--file=${file}`, '--until', 'public'], freshMedia(), vodFor(file));
    const res = b.json();
    assert.equal(res.stopsAfter, 'public');
    assert.deepEqual(res.plan.filter((p) => p.skipped).map((p) => p.stage), ['read-before-bind', 'bind', 'read-back']);
    assert.deepEqual(b.qc, []);
});

// ---- the library --------------------------------------------------------------------------------------------------------------------

test('the same audio uploaded again while its row is still in the library: the Vid is already listed, nothing is bound (NO_CHANGE_NEEDED), the upload could not be proven new — UNCERTAIN, exit 1', async () => {
    const file = clip('again.mp3');
    const state = freshMedia({ audios: [audioRow(9, { audioId: FAKE.VID, fileName: 'again.mp3' }), audioRow(2), audioRow(1)] });
    const r = await run([`--file=${file}`, '--execute'], state, vodFor(file));
    assert.equal(r.code, 1);
    const res = r.json();
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome]), [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-audio', 'NO_CHANGE_NEEDED']]);
    assert.equal(res.overall, 'UNCERTAIN');
    assert.equal(res.platformWrites, 3, 'upload, commit, set public — no bind');
    assert.deepEqual(state.audioBinds, []);
    assert.equal(res.alreadyInLibrary.length, 1);
    assert.equal(res.alreadyInLibrary[0].fileName, 'again.mp3');
    assert.match(res.next, /already in the 我的音频/);
});

test('ONE window before the irreversible bind and after it — the page\'s own search — so a row with the Vid that is older than 100 unrelated rows is SEEN: nothing is bound, whatever the bind would have done (review findings S-04 and F3)', async () => {
    const file = clip('old.mp3');
    const unrelated = Array.from({ length: 100 }, (_, i) => audioRow(100 + i));
    for (const mode of ['ok', 'ignored']) {
        const state = freshMedia({ audios: [...unrelated, audioRow(9, { audioId: FAKE.VID, fileName: 'old.mp3' })], bindAudio: mode });
        const r = await run([`--file=${file}`, '--execute'], state, vodFor(file, { isDuplicate: true }));
        assert.equal(r.code, 1, mode);
        const res = r.json();
        assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome]), [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-audio', 'NO_CHANGE_NEEDED']], mode);
        assert.notEqual(res.overall, 'VERIFIED', mode);
        assert.deepEqual(state.audioBinds, [], `${mode}: no second bind`);
        assert.equal(res.alreadyInLibrary.length, 1, mode);
    }
});

test('a search that shows more rows than --max-pages reads is not complete: unless the commit says IsDuplicate is false the bind is REFUSED before it is sent — nothing sent, --max-pages named, the reason said — and with IsDuplicate false it goes on and its new row is the proof', async () => {
    const file = clip('window.mp3');
    const crowd = () => Array.from({ length: 45 }, (_, i) => audioRow(100 + i, { fileName: `window.mp3 ${i}` }));
    for (const isDuplicate of [true, null]) {
        const state = freshMedia({ audios: crowd() });
        const r = await run([`--file=${file}`, '--execute', '--max-pages', '2'], state, vodFor(file, { isDuplicate }));
        assert.equal(r.code, 1, String(isDuplicate));
        const res = r.json();
        assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome]), [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-audio', 'FAILED']], String(isDuplicate));
        assert.equal(res.platformWrites, 3, 'the upload, the commit and set-public were sent; the bind was not');
        assert.deepEqual(state.audioBinds, [], String(isDuplicate));
        assert.equal(res.bind.sent, false);
        assert.match(res.items[1].detail, /--max-pages/);
        assert.match(res.items[1].detail, isDuplicate === true ? /duplicate of an earlier one/ : /did not say whether/);
        assert.match(res.items[1].detail, /cannot be undone/);
        assert.match(res.next, /--max-pages/);
        assert.match(res.next, /second upload/);
        assert.deepEqual(res.library.beforeWindow, { pages: 2, complete: false, searched: true });
    }
    const state = freshMedia({ audios: crowd() });
    const ok = await run([`--file=${file}`, '--execute', '--max-pages', '2'], state, vodFor(file, { isDuplicate: false }));
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().overall, 'VERIFIED');
    assert.equal(state.audioBinds.length, 1, 'a Vid the platform says is new cannot be in the library already: the bind goes on');
});

test('the library lags behind the bind: it is read again after 2.5 s, 4 s, 6 s (reads only, the bind is never repeated); a row that shows after one wait is VERIFIED, one that does not show at all is ACCEPTED_UNVERIFIED with the instruction not to run the command again', async () => {
    const file = clip('lag.mp3');
    const lag = freshMedia({ bindAudio: 'lag' });
    const a = await run([`--file=${file}`, '--execute'], lag, vodFor(file));
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(a.waits, [1000, 2500]);
    assert.deepEqual(outcomes(a.json()), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(a.json().library.afterWindow.reads, 2);
    assert.equal(lag.audioBinds.length, 1, 'the bind was sent once');
    const slow = freshMedia({ bindAudio: 'slowlag' });
    const b = await run([`--file=${file}`, '--execute'], slow, vodFor(file));
    assert.equal(b.code, 1);
    assert.deepEqual(b.waits, [1000, 2500, 4000, 6000]);
    const res = b.json();
    assert.deepEqual(outcomes(res), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.match(res.next, /Do NOT run this command again first/);
    assert.match(res.next, /qianchuan materials --type audio/);
    assert.doesNotMatch(res.next, /--limit/, 'the order of the audio list is not known: a short head of it proves nothing');
    assert.equal(res.undo, undefined);
    assert.equal(slow.audioBinds.length, 1);
});

test('the bind refused: the library row is FAILED, the upload ACCEPTED_UNVERIFIED (the file is on the platform and in no library), exit 1, and the library is read once, not waited for', async () => {
    const file = clip('refuse.mp3');
    const state = freshMedia({ bindAudio: 'refuse' });
    const r = await run([`--file=${file}`, '--execute'], state, vodFor(file));
    assert.equal(r.code, 1);
    const res = r.json();
    assert.deepEqual(outcomes(res), ['ACCEPTED_UNVERIFIED', 'FAILED']);
    assert.equal(res.platformWrites, 4);
    assert.deepEqual(r.waits, [1000]);
    assert.equal(res.requests.filter((q) => q.stage === 'read-back').length, 1);
    assert.equal(res.undo, undefined);
});

test('a bind whose answer is lost (the row is there) is OBSERVED_DESIRED_STATE for the row and the row proves the upload; one that the platform acknowledged and did not apply stays ACCEPTED_UNVERIFIED; a message that is not "success" with status_code 0 is a success — the page reads status_code alone', async () => {
    const file = clip('answers.mp3');
    const lost = await run([`--file=${file}`, '--execute'], freshMedia({ bindAudio: 'lost' }), vodFor(file));
    assert.equal(lost.code, 1);
    assert.deepEqual(outcomes(lost.json()), ['VERIFIED_SUCCESS', 'OBSERVED_DESIRED_STATE']);
    const ignored = await run([`--file=${file}`, '--execute'], freshMedia({ bindAudio: 'ignored' }), vodFor(file));
    assert.equal(ignored.code, 1);
    assert.deepEqual(outcomes(ignored.json()), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    const other = await run([`--file=${file}`, '--execute'], freshMedia({ bindAudio: 'othermessage' }), vodFor(file));
    assert.equal(other.code, 0, other.err);
    assert.deepEqual(outcomes(other.json()), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.deepEqual(other.json().anomalies ?? [], []);
});

test('a library that shows two rows for the Vid, or one under another name, is not VERIFIED: the value read says so', async () => {
    const file = clip('doubles.mp3');
    const dup = await run([`--file=${file}`, '--execute'], freshMedia({ bindAudio: 'dup' }), vodFor(file));
    assert.equal(dup.code, 1);
    assert.match(dup.json().items[1].detail, /2 new rows carry the uploaded audio id/);
    const renamed = await run([`--file=${file}`, '--execute'], freshMedia({ bindAudio: 'rename' }), vodFor(file));
    assert.equal(renamed.code, 1);
    assert.match(renamed.json().items[1].detail, /name is not the requested one/);
});

test('a login problem or a wall met by the bind stops the run (77, 76); an empty answer is not a success', async () => {
    const file = clip('stops.mp3');
    for (const [mode, code, kind] of [['login', 77, 'login'], ['wall', 76, 'wall']]) {
        const r = await run([`--file=${file}`, '--execute'], freshMedia({ bindAudio: mode }), vodFor(file));
        assert.equal(r.code, code, mode);
        assert.equal(r.json().stop.kind, kind, mode);
        assert.equal(r.json().platformWrites, 4, mode);
    }
    const empty = await run([`--file=${file}`, '--execute'], freshMedia({ bindAudio: 'empty' }), vodFor(file));
    assert.equal(empty.code, 1);
    assert.notEqual(empty.json().items[1].outcome, 'VERIFIED_SUCCESS');
});

test('the audio library cannot be read before the bind — a platform error, or an answer in another shape — and nothing is bound: the upload is ACCEPTED_UNVERIFIED with the Vid named, and the result says to read the library and run again only if the audio is not there', async () => {
    const file = clip('unreadable.mp3');
    for (const broken of [{ status_code: 50001, message: '服务异常' }, { status_code: 0, message: 'success', data: { rows: [] } }, { status_code: 0, message: 'success', data: { data: [], pageInfo: {} } }]) {
        const state = freshMedia({ listBroken: (kind) => (kind === 'audio' ? broken : undefined) });
        const r = await run([`--file=${file}`, '--execute'], state, vodFor(file));
        assert.equal(r.code, 1, JSON.stringify(broken));
        const res = r.json();
        assert.deepEqual([res.items.length, res.items[0].outcome, res.bind.sent, res.platformWrites], [1, 'ACCEPTED_UNVERIFIED', false, 3], JSON.stringify(broken));
        assert.match(res.items[0].detail, /could not be read before the bind/);
        assert.match(res.items[0].detail, new RegExp(`Vid ${FAKE.VID}`));
        assert.match(res.next, /run this command again only if the audio is not there/);
        assert.deepEqual(state.audioBinds, []);
    }
});

test('the read-back fails after the bind: the bind item keeps what the answer made of it (ACCEPTED_UNVERIFIED), the bind was sent once, and the upload is not proven', async () => {
    const file = clip('readback.mp3');
    let reads = 0;
    const state = freshMedia({ listBroken: (kind) => { if (kind !== 'audio') return undefined; reads += 1; return reads >= 2 ? { status_code: 50001, message: '服务异常' } : undefined; } });
    const r = await run([`--file=${file}`, '--execute'], state, vodFor(file));
    assert.equal(r.code, 1);
    const res = r.json();
    assert.equal(res.bind.sent, true);
    assert.deepEqual(outcomes(res), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.equal(state.audioBinds.length, 1);
});

// ---- failures that are the audio's own ------------------------------------------------------------------------------------------------

test('a play info with no address within eight reads ends the run FAILED at play-info with the Vid named as existing, public and in no library — an audio needs the address and nothing else', async () => {
    const file = clip('noplay.mp3');
    const state = freshMedia({ playInfo: 'never' });
    const r = await run([`--file=${file}`, '--execute'], state, vodFor(file));
    assert.equal(r.code, 1);
    const res = r.json();
    assert.equal(res.failedAt.stage, 'play-info');
    assert.match(res.items[0].detail, new RegExp(`Vid ${FAKE.VID}`));
    assert.match(res.items[0].detail, /in no library/);
    assert.deepEqual(state.audioBinds, []);
    assert.deepEqual(state.audioReads, []);
    assert.deepEqual(r.waits, [1000, 1000, 1000, 2500, 4000, 6000, 10000, 15000], 'the page\'s three reads, then the longer waits (reads only)');
    assert.match(res.items[0].detail, /no play address within 8 reads/);
    assert.match(res.upload.exists, /committed and public/);
});

test('a failure at the VOD stages names the stage and what exists, as for a video, and the irreversible bind is never reached', async () => {
    const file = clip('vodfail.mp3');
    const state = freshMedia();
    const r = await run([`--file=${file}`, '--execute'], state, vodFor(file, { faults: [{ stage: 'commit', mode: 'refuse' }] }));
    assert.equal(r.code, 1);
    const res = r.json();
    assert.equal(res.failedAt.stage, 'commit');
    assert.deepEqual(state.audioBinds, []);
    assert.deepEqual(r.qc.filter((q) => q.includes('library')), [], 'no library request');
});

// ---- an interrupt, a file that changes ---------------------------------------------------------------------------------------------------

test('an interrupt while a part is in flight prints ONE line that says which request, that it may have partly reached the store, that nothing is repeated and what to read (the audio library) — and the hook is gone when the request settles', async () => {
    const big = clip('interrupt.mp3', 12 * MIB);
    const lines = [];
    const before = interruptRegistry().hooks.length;
    let during = null;
    const r = await goMedia(upload, 'asset-upload-audio', [`--file=${big}`, '--execute'], freshMedia(), vodFor(big), {
        onMedia: async (request) => {
            if (new URL(request.url).searchParams.get('part_number') === '1') {
                during = interruptRegistry().hooks.length;
                await runInterruptHooks(500, (text) => lines.push(text));
            }
            return undefined;
        },
    });
    assert.equal(r.code, 0, r.err);
    assert.equal(during, before + 2, 'two hooks while the part was in flight: the run\'s state line and the line of the request');
    assert.equal(interruptRegistry().hooks.length, before, 'and none after');
    assert.equal(lines.length, 2, 'the line of the request and the state line of the run (review finding S-08)');
    assert.equal(lines.filter((l) => /^\[INTERRUPTED\] asset-upload-audio: no VOD video was committed by this run that it knows of/.test(l)).length, 1, 'the state line');
    const line = lines.find((l) => /a request of this asset-upload-audio run was in flight/.test(l));
    assert.equal(line.split('\n').filter(Boolean).length, 1, 'one line');
    assert.match(line, /^\[INTERRUPTED\] a request of this asset-upload-audio run was in flight \(VOD upload, stage part 1 of 2\)/);
    assert.match(line, /may have reached the platform in whole or in part/);
    assert.match(line, /no retry/);
    assert.match(line, /Do NOT run the command again before reading the 我的音频 \(qianchuan materials --type audio\)/);
    for (const secret of [...SECRETS, FAKE.USER, FAKE.STORE_URI]) assert.ok(!line.includes(secret), `a value is in the interrupt line: ${secret}`);
});

test('a file that changes while it is uploaded is found at the next part: kind local, nothing of that part sent, the upload not merged or committed, and nothing is bound', async () => {
    const big = clip('changing.mp3', 12 * MIB);
    const state = freshMedia();
    const r = await goMedia(upload, 'asset-upload-audio', [`--file=${big}`, '--execute'], state, vodFor(big), {
        onMedia: (request) => {
            if (new URL(request.url).searchParams.get('part_number') === '1') fs.truncateSync(big, 11 * MIB);
            return undefined;
        },
    });
    assert.equal(r.code, 1);
    const res = r.json();
    assert.deepEqual([res.failedAt.stage, res.failedAt.kind, res.failedAt.partNumber, res.failedAt.requestLeft], ['part', 'local', 2, false]);
    assert.match(res.items[0].detail, /changed/);
    assert.deepEqual(r.stages, ['apply', 'init', 'part:1']);
    assert.deepEqual(state.audioBinds, []);
});

test('a file whose bytes change under the upload while its size and its time stay the same is caught by the hash of what was sent: the data is stored, the commit is NOT sent, nothing is bound', async () => {
    const big = clip('samesize.mp3', 12 * MIB);
    fs.utimesSync(big, 1700000000, 1700000000);
    const state = freshMedia();
    const r = await goMedia(upload, 'asset-upload-audio', [`--file=${big}`, '--execute'], state, vodFor(big), {
        onMedia: (request) => {
            if (new URL(request.url).searchParams.get('part_number') === '1') {
                const bytes = fs.readFileSync(big);
                bytes[bytes.length - 1] ^= 0xff;
                fs.writeFileSync(big, bytes);
                fs.utimesSync(big, 1700000000, 1700000000);
            }
            return undefined;
        },
    });
    assert.equal(r.code, 1);
    const res = r.json();
    assert.deepEqual([res.failedAt.stage, res.failedAt.kind, res.failedAt.requestLeft], ['commit', 'local', false]);
    assert.match(res.items[0].detail, /not the bytes that were checked/);
    assert.match(res.items[0].detail, /NOT committed/);
    assert.deepEqual(r.stages, ['apply', 'init', 'part:1', 'part:2', 'finish'], 'every part was sent, the commit was not');
    assert.deepEqual(state.audioBinds, []);
});

test('an audio has an upper bound too — the video ceiling, 1000 MiB — refused before the file is hashed or anything is sent, in the tool\'s own words; and the 20 MiB note is in the detail of the preview item as well (review finding F9)', async () => {
    const huge = writeSparseFile(root, 'huge.mp3', 1000 * MIB + 1);
    const preview = await run([`--file=${huge}`], freshMedia(), vodFor(huge));
    assert.equal(preview.code, 0, 'a preview never fails');
    const p = preview.json();
    assert.equal(p.items[0].blocked, true);
    assert.match(p.items[0].detail, /1000 MiB/);
    assert.match(p.items[0].detail, /nothing is sent/);
    assert.equal(p.refusedBy.rule, 'size');
    assert.equal(p.refusedBy.source, 'tool');
    assert.equal(p.file.sha256, null, 'refused before it was hashed');
    const executed = await run([`--file=${huge}`, '--execute'], freshMedia(), vodFor(huge));
    assert.equal(executed.code, 1);
    assert.deepEqual([executed.qc, executed.vod.state.requests.length], [[], 0]);
    assert.equal(executed.json().items[0].notSent, true);
    const big = writeSparseFile(root, 'twentyone.mp3', 21 * MIB);
    const note = await run([`--file=${big}`], freshMedia(), vodFor(big));
    assert.notEqual(note.json().items[0].blocked, true);
    assert.match(note.json().items[0].detail, /20 MiB/, 'the note is in the preview item\'s detail');
    assert.match(note.json().items[0].detail, /not enforced/);
});
