import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as upload from '../src/commands/qianchuan/asset-upload-video.mjs';
import { AAVID, FAKE, OTHER_SHOP, PATHS, freshMedia, goMedia, videoRow } from './media-platform.mjs';
import { mp4Bytes, tempRoot, writeFile, writeSparseMp4 } from './media-fixtures.mjs';

// `qianchuan asset-upload-video`: upload one video file into the account's 素材库 (视频库) the way the 视频库 page's 「上传视频」 drawer does — the token, the VOD upload, the page's own steps after it
// (set public, play info, the cover), the bind into the library and a read of the library to find the new row. A preview reads and checks only; a run sends each request once. EVIDENCE: built
// from saved page code (two independent offline readings), run for real on 2026-10-14 (the video in full); the 千川 side here is a fake that answers in the shapes that code reads, and the VOD side is the fake
// of test/media-fakes.mjs. Every id, name, number and file here is made up.

const MIB = 1048576;
const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const run = (argv, state = freshMedia(), vodOptions = {}, options = {}) => goMedia(upload, 'asset-upload-video', argv, state, vodOptions, options);

/** A small video that fits the page's rules: 5 s, 1920x1080, a bit over 650 kbit/s. */
const clip = (name = 'clip.mp4', over = {}) => writeFile(root, name, mp4Bytes({ durationSeconds: 5, width: 1920, height: 1080, mdatBytes: 400000, ...over }));
const metaOf = (file, over = {}) => {
    const size = fs.statSync(file).size;
    return { Width: 1920, Height: 1080, Duration: 5, Size: size, Bitrate: Math.floor((8 * size) / 5), ...over };
};
const vodFor = (file, over = {}) => ({ meta: metaOf(file), ...over });
const printed = (r) => `${r.out}\n${r.err}`;
const SECRETS = [FAKE.AK, FAKE.SK, FAKE.TOKEN, FAKE.AUTH, FAKE.SESSION_KEY];

// ---- the preview -----------------------------------------------------------------------------------------------------------------

test('a preview reads and checks and sends NOTHING to any platform: no token (it is a credential), no VOD request, no 千川 request; it shows the file, the library name and the plan of requests', async () => {
    const file = clip();
    const state = freshMedia();
    const r = await run([`--file=${file}`], state, vodFor(file));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.executed, res.overall, res.platformWrites], ['qianchuan', 'asset-upload-video', false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual(r.qc, [], 'not a single 千川 request');
    assert.equal(r.vod.state.requests.length, 0, 'not a single VOD or store request');
    assert.equal(state.tokenCalls, 0, 'the token is a credential: not requested in a preview');
    assert.equal(res.items.length, 1);
    assert.deepEqual([res.items[0].targetId, res.items[0].outcome], ['new-upload', 'PREVIEW']);
    assert.match(res.items[0].detail, /will upload "clip\.mp4"/);
    assert.deepEqual(res.file, {
        name: 'clip.mp4', bytes: fs.statSync(file).size, container: 'mp4', majorBrand: 'isom', durationSeconds: 5, width: 1920, height: 1080, rotation: 0,
        bitrate: Math.floor((8 * fs.statSync(file).size) / 5), sha256: res.file.sha256,
    });
    assert.match(res.file.sha256, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(res).includes(file), 'the path of the file is not in the result');
    assert.deepEqual(res.library, { name: 'clip.mp4', maxPages: 3 });
    assert.deepEqual(res.plan.map((p) => p.stage), ['token', 'apply', 'upload', 'commit', 'public', 'play-info', 'cover', 'read-before-bind', 'bind', 'read-back']);
    assert.match(res.plan[0].note, /credential/);
    assert.deepEqual(res.plan.find((p) => p.stage === 'upload'), { stage: 'upload', method: 'POST', host: 'store', direct: true, bytes: fs.statSync(file).size, writeLike: true });
    assert.match(res.evidence, /saved page code/);
    assert.match(res.evidence, /RUN FOR REAL ON 2026-10-14/);
    assert.match(res.evidence, /VIDEO flow ran in full/);
    assert.deepEqual(res.request, { method: 'POST', path: PATHS.bindVideo, query: { aavid: '<digits>', gfversion: '1.0.0.1' }, body: { vids: [{ file_name: 'clip.mp4', video_id: '<the Vid of the commit answer>' }], aavid: '<digits>' } });
    assert.match(res.note, /nothing was written; add --execute/);
    assert.equal(res.transportCapability.rawBytes, true);
});

test('the preview of a file that needs a multipart upload lists init, the parts with their sizes, and finish', async () => {
    const file = writeSparseMp4(root, 'big.mp4', 12 * MIB, { durationSeconds: 10 });
    const r = await run([`--file=${file}`], freshMedia(), vodFor(file, { meta: metaOf(file, { Duration: 10 }) }));
    const res = r.json();
    assert.deepEqual(res.plan.map((p) => p.stage), ['token', 'apply', 'init', 'part', 'finish', 'commit', 'public', 'play-info', 'cover', 'read-before-bind', 'bind', 'read-back']);
    assert.deepEqual(res.plan.find((p) => p.stage === 'part'), { stage: 'part', method: 'POST', host: 'store', count: 2, bytes: [5 * MIB, 7 * MIB], writeLike: true });
    assert.deepEqual(r.qc, []);
});

test('--name is the library name (the page\'s default is the file\'s own name with its extension); the request shows it', async () => {
    const file = clip('源文件.mp4');
    const r = await run([`--file=${file}`, '--name', '测试视频A'], freshMedia(), vodFor(file));
    const res = r.json();
    assert.deepEqual(res.library, { name: '测试视频A', maxPages: 3 });
    assert.equal(res.request.body.vids[0].file_name, '测试视频A');
    assert.equal(res.file.name, '源文件.mp4');
});

test('a file the page\'s rules refuse is blocked in the preview and FAILED in a run, with the page\'s own words — and nothing is sent either way', async () => {
    const small = writeFile(root, 'small.mp4', mp4Bytes({ durationSeconds: 5, width: 1000, height: 720, mdatBytes: 400000 }));
    const preview = await run([`--file=${small}`], freshMedia(), vodFor(small));
    assert.equal(preview.code, 0, 'a preview never fails');
    const p = preview.json();
    assert.equal(p.overall, 'PREVIEW_ONLY');
    assert.equal(p.items[0].blocked, true);
    assert.match(p.items[0].detail, /素材尺寸（ 宽度 ）不符合规范，请检查后重新上传/);
    assert.match(preview.err, /blocked/);
    const executed = await run([`--file=${small}`, '--execute'], freshMedia(), vodFor(small));
    assert.equal(executed.code, 1);
    const x = executed.json();
    assert.deepEqual([x.executed, x.overall, x.platformWrites], [true, 'FAILED', 0]);
    assert.deepEqual([x.items[0].outcome, x.items[0].notSent], ['FAILED', true]);
    assert.match(x.items[0].detail, /素材尺寸（ 宽度 ）不符合规范/);
    assert.deepEqual(executed.qc, [], 'nothing was sent to 千川');
    assert.equal(executed.vod.state.requests.length, 0, 'nothing was sent to VOD');
    assert.equal(x.refusedBy.source, 'page');
    assert.equal(x.refusedBy.rule, 'width');
});

test('a file the tool cannot read the boxes of is refused in the tool\'s own words, and so is a type the page filters out', async () => {
    const text = writeFile(root, 'text.mp4', 'this is not a video at all, it is only text');
    const a = await run([`--file=${text}`, '--execute'], freshMedia(), {});
    assert.equal(a.code, 1);
    assert.match(a.json().items[0].detail, /cannot judge/);
    assert.equal(a.json().refusedBy.source, 'tool');
    const avi = writeFile(root, 'clip.avi', mp4Bytes({ mdatBytes: 400000 }));
    const b = await run([`--file=${avi}`, '--execute'], freshMedia(), {});
    assert.match(b.json().items[0].detail, /当前上传文件存在不支持的格式，已为您自动过滤/);
    assert.deepEqual([a.qc, b.qc, a.vod.state.requests.length + b.vod.state.requests.length], [[], [], 0]);
});

// ---- usage errors: nothing is made ------------------------------------------------------------------------------------------------

test('every problem with the arguments is a usage error (exit 2) and no transport is made', async () => {
    const file = clip('usage.mp4');
    const cases = [
        [[], /--file is required/], [['--file', path.join(root, 'nothing.mp4')], /cannot be read/], [['--file', root], /not a regular file/], [['--file', writeFile(root, 'empty.mp4', '')], /is empty/],
        [[`--file=${file}`, '--name', 'x'.repeat(51)], /51 characters/], [[`--file=${file}`, '--name', '   '], /name must not be empty/],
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

// ---- capability: a transport that cannot send raw bytes, a tab without the csrf cookie ---------------------------------------------

test('a transport that cannot send raw bytes makes the target BLOCKED with the reason and sends nothing; so does a tab with no csrftoken cookie', async () => {
    const file = clip('blocked.mp4');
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
    const preview = await run([`--file=${file}`], freshMedia(), vodFor(file), { binary: false });
    assert.equal(preview.code, 0);
    assert.match(preview.err, /note: .*raw bytes/);
});

test('an identity that is not the expected one stops the run before anything is sent but the identity request itself (79)', async () => {
    const file = clip('identity.mp4');
    const state = freshMedia({ shop: OTHER_SHOP });
    const r = await run([`--file=${file}`, '--execute', '--expect-shop-id', '9100000000000001', '--expect-aavid', AAVID], state, vodFor(file));
    assert.equal(r.code, 79);
    assert.deepEqual(r.qc, ['GET /ad/api/v1/account/user/info']);
    assert.equal(r.vod.state.requests.length, 0);
    assert.equal(state.tokenCalls, 0);
});

// ---- a whole run -------------------------------------------------------------------------------------------------------------------

test('a run of a small video: token, apply, ONE direct upload, commit, set public, play info, the library before, the bind, the library again — each request once, in this order — and both items VERIFIED_SUCCESS', async () => {
    const file = clip('run.mp4');
    const state = freshMedia();
    const r = await run([`--file=${file}`, '--execute', '--name', '测试视频run'], state, vodFor(file));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.violations, [], 'the fake platform found nothing wrong with any request');
    assert.deepEqual(r.timeline, [
        'qc GET auth-key', 'vod GET ApplyUploadInner', 'vod POST upload', 'vod POST CommitUploadInner', 'qc POST set-video-status-to-public', 'qc GET get-video-play-info',
        'qc GET video-list', 'qc POST bind-video-to-owner', 'qc GET video-list',
    ]);
    assert.deepEqual(r.waits, [1000], 'the page waits 1 s before its first play-info read');
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [true, 'VERIFIED', 4]);
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome]), [['new-upload', 'VERIFIED_SUCCESS'], ['new-video', 'VERIFIED_SUCCESS']]);
    assert.deepEqual(res.restore, []);
    assert.deepEqual(state.binds, [{ vids: [{ file_name: '测试视频run', video_id: FAKE.VID }], aavid: AAVID }]);
    assert.deepEqual(state.publics, [{ vid: FAKE.VID, aavid: AAVID }]);
    assert.deepEqual(state.playInfoReads.map((q) => [q.vid, q.supportFresh]), [[FAKE.VID, '1']]);
    assert.equal(res.upload.vid, FAKE.VID);
    assert.deepEqual([res.upload.direct, res.upload.parts, res.upload.storeUri, res.upload.isDuplicate, res.upload.metaFrom], [true, 1, FAKE.STORE_URI, false, 'platform']);
    assert.deepEqual(res.upload.platformMeta, { width: 1920, height: 1080, duration: 5, size: fs.statSync(file).size, bitrate: Math.floor((8 * fs.statSync(file).size) / 5) });
    assert.equal(res.createdRow.videoId, FAKE.VID);
    assert.match(res.undo, new RegExp(`qianchuan material-delete --type video --id ${res.createdRow.materialId}`));
    assert.match(res.undo, /unbinds the library row; the stored file stays/);
    assert.equal(res.file.sha256, res.file.sha256.toLowerCase());
    for (const secret of SECRETS) assert.ok(!printed(r).includes(secret), `a secret is in the output: ${secret}`);
    // the requests block: names and sizes, never a value
    assert.deepEqual(res.requests.map((q) => q.stage), ['token', 'apply', 'upload', 'commit', 'public', 'play-info', 'read-before-bind', 'bind', 'read-back']);
    assert.deepEqual(res.requests.map((q) => q.host), ['qianchuan', 'vod-api', 'store', 'vod-api', 'qianchuan', 'qianchuan', 'qianchuan', 'qianchuan', 'qianchuan']);
    assert.deepEqual(res.requests.find((q) => q.stage === 'upload').body, { kind: 'bytes', bytes: fs.statSync(file).size });
});

test('a run of a video that needs a multipart upload: init, the two parts one after the other, finish, then the same steps — and the store holds the very file', async () => {
    const file = writeSparseMp4(root, 'bigrun.mp4', 12 * MIB, { durationSeconds: 10 });
    const state = freshMedia();
    const r = await run([`--file=${file}`, '--execute'], state, vodFor(file, { meta: metaOf(file, { Duration: 10 }) }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.violations, []);
    assert.deepEqual(r.stages, ['apply', 'init', 'part:1', 'part:2', 'finish', 'commit']);
    assert.ok(r.vod.state.assembled.equals(fs.readFileSync(file)), 'the store holds the very file');
    const res = r.json();
    assert.equal(res.platformWrites, 7, 'init, two parts, finish, commit, set public, bind');
    assert.deepEqual([res.upload.direct, res.upload.parts], [false, 2]);
    assert.equal(res.overall, 'VERIFIED');
    assert.ok(Math.max(...r.factory.evaluations) < 12 * 1024 * 1024, 'no evaluate expression is as big as the file: a part at a time');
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

test('--until <stage> stops cleanly after that stage: exit 0, the headline says so, the result names the Vid and the store URI (no secret) and what is left on the platform; nothing later is sent', async () => {
    const file = clip('until.mp4');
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
        assert.match(res.note, /stopped on request/, stage);
        assert.deepEqual(state.binds, [], `${stage}: nothing was bound`);
        if (['commit', 'public'].includes(stage)) assert.equal(res.upload.vid, FAKE.VID, stage);
        if (['apply', 'upload', 'commit', 'public'].includes(stage)) assert.equal(res.upload.storeUri, FAKE.STORE_URI, stage);
        for (const secret of SECRETS) assert.ok(!printed(r).includes(secret), `${stage}: a secret is in the output: ${secret}`);
        assert.match(r.err, /stopped on request after/, 'and stderr says so once');
        assert.doesNotMatch(r.err, /OUTCOME_UNKNOWN/, 'a stop that was asked for is not an unknown outcome');
    }
});

test('--until bind is the whole run; --until with a value after the last stage is a usage error', async () => {
    const file = clip('untilbind.mp4');
    const a = await run([`--file=${file}`, '--execute', '--until', 'bind'], freshMedia(), vodFor(file));
    assert.equal(a.code, 0, a.err);
    assert.equal(a.json().overall, 'VERIFIED');
    assert.equal(a.json().stoppedOnRequest, undefined);
    const b = await run([`--file=${file}`, '--until', 'read-back'], freshMedia(), vodFor(file), { expectMade: 0 });
    assert.equal(b.code, 2);
});

test('--until in a preview is shown in the plan (the stages that would not run are marked) and sends nothing', async () => {
    const file = clip('untilpreview.mp4');
    const r = await run([`--file=${file}`, '--until', 'upload'], freshMedia(), vodFor(file));
    const res = r.json();
    assert.equal(res.stopsAfter, 'upload');
    assert.deepEqual(res.plan.filter((p) => p.skipped).map((p) => p.stage), ['commit', 'public', 'play-info', 'cover', 'read-before-bind', 'bind', 'read-back']);
    assert.deepEqual(r.qc, []);
});

test('the same video uploaded again while its row is still in the library: the Vid is already listed, nothing is bound (NO_CHANGE_NEEDED), the upload could not be proven new — UNCERTAIN, exit 1, and the way back is not offered for a row this run did not make', async () => {
    const file = clip('again.mp4');
    const state = freshMedia({ videos: [videoRow(9, { itemId: FAKE.VID, title: 'older name.mp4' }), videoRow(2), videoRow(1)] });
    const r = await run([`--file=${file}`, '--execute'], state, vodFor(file));
    assert.equal(r.code, 1);
    const res = r.json();
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome]), [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-video', 'NO_CHANGE_NEEDED']]);
    assert.equal(res.overall, 'UNCERTAIN');
    assert.equal(res.platformWrites, 3, 'upload, commit, set public — no bind');
    assert.deepEqual(state.binds, []);
    assert.equal(res.alreadyInLibrary.length, 1);
    assert.equal(res.undo, undefined);
    assert.match(res.next, /already in the 视频库/);
});

test('a library that shows more rows than --max-pages reads is not complete: unless the commit says IsDuplicate is false the bind is REFUSED before it is sent — nothing sent, --max-pages named — and with IsDuplicate false it goes on (review finding S-04)', async () => {
    const file = clip('window.mp4');
    const crowd = () => Array.from({ length: 60 }, (_, i) => videoRow(100 + i));
    for (const isDuplicate of [true, null]) {
        const state = freshMedia({ videos: crowd() });
        const r = await run([`--file=${file}`, '--execute', '--max-pages', '1'], state, vodFor(file, { isDuplicate }));
        assert.equal(r.code, 1, String(isDuplicate));
        const res = r.json();
        assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome]), [['new-upload', 'ACCEPTED_UNVERIFIED'], ['new-video', 'FAILED']], String(isDuplicate));
        assert.equal(res.platformWrites, 3, 'the upload, the commit and set-public were sent; the bind was not');
        assert.deepEqual(state.binds, [], String(isDuplicate));
        assert.equal(res.bind.sent, false);
        assert.match(res.items[1].detail, /--max-pages/);
        assert.match(res.items[1].detail, isDuplicate === true ? /duplicate of an earlier one/ : /did not say whether/);
        assert.match(res.next, /--max-pages/);
        assert.deepEqual(res.library.beforeWindow, { pages: 1, complete: false });
    }
    const state = freshMedia({ videos: crowd() });
    const ok = await run([`--file=${file}`, '--execute', '--max-pages', '1'], state, vodFor(file, { isDuplicate: false }));
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().overall, 'VERIFIED');
    assert.equal(state.binds.length, 1);
});

test('a crash of the command after the VOD POSTs went out still ends with the standing line that a write may have reached the platform and that the object must be read back before running again (review finding S-03)', async () => {
    const file = clip('crash.mp4');
    const crashing = { options: upload.options, help: upload.help, run: async (opts, ctx) => { await upload.run(opts, ctx); throw new TypeError('simulated bug after the run'); } };
    for (const until of ['upload', 'commit']) {
        const r = await goMedia(crashing, 'asset-upload-video', [`--file=${file}`, '--execute', '--until', until], freshMedia(), vodFor(file));
        assert.notEqual(r.code, 0, until);
        assert.match(r.err, /\[INTERNAL\]/, until);
        assert.match(r.err, /note: this run had sent \d+ platform requests? when it stopped/, until);
        assert.match(r.err, /note: a write request of this run may have reached the platform before it stopped; read the object back before acting or running it again/, until);
    }
    const early = await goMedia(crashing, 'asset-upload-video', [`--file=${file}`, '--execute', '--until', 'apply'], freshMedia(), vodFor(file));
    assert.doesNotMatch(early.err, /a write request of this run may have reached the platform/, 'only a GET had left: the apply');
});

test('a library row whose size is not the size of the uploaded file is a NOTE beside the verdict, not a failed read-back: the platform may report the size of a re-muxed file (review finding F8)', async () => {
    const file = clip('sizenote.mp4');
    const size = fs.statSync(file).size;
    // the row the bind makes carries a size of its own (a real 视频库 row does: a string of digits); the hook sets it when the library is read
    for (const [rowSize, note] of [[undefined, false], [String(size), false], [size, false], [String(size + 4096), true], ['not digits', false]]) {
        const state = freshMedia();
        state.custom = ({ path: p, method }) => {
            if (p === PATHS.videoList && method === 'GET' && rowSize !== undefined) for (const row of state.videos) if (row.itemId === FAKE.VID) row.size = rowSize;
            return undefined;
        };
        const r = await run([`--file=${file}`, '--execute'], state, vodFor(file));
        const label = String(rowSize);
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        const res = r.json();
        assert.deepEqual(res.items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS'], label);
        assert.equal(res.overall, 'VERIFIED', label);
        if (note) {
            assert.equal(res.readBackNotes.length, 1, label);
            assert.match(res.readBackNotes[0], /size/, label);
            assert.match(res.readBackNotes[0], /not a failed read-back/, label);
            assert.match(r.err, /note: .*size/, label);
        } else {
            assert.deepEqual(res.readBackNotes ?? [], [], label);
        }
    }
});
