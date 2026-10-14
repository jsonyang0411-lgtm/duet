import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as upload from '../src/commands/qianchuan/asset-upload-video.mjs';
import { PLAY_INFO_WAITS_MS } from '../src/commands/qianchuan/media-upload-common.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import { FAKE, freshMedia, goMedia } from './media-platform.mjs';
import { mp4Bytes, tempRoot, writeFile, writeSparseMp4 } from './media-fixtures.mjs';

// What `asset-upload-video` does when a stage does not go as the page's code says it should: the token, every VOD stage, the page's rules over the platform's measure, set-public, play info and
// the cover, the bind and the read-back, an interrupt, a file that changes under the upload. Each request is sent ONCE and never retried; the first thing that is not a clean answer ends the run, and
// the result names the stage, the kind, the outcome and what exists on the platform — with no secret in any of it. Everything is made up from two offline readings of saved page code.

const MIB = 1048576;
const root = tempRoot();
after(() => fs.rmSync(root, { recursive: true, force: true }));
const FILE = writeFile(root, 'clip.mp4', mp4Bytes({ durationSeconds: 5, width: 1920, height: 1080, mdatBytes: 400000 }));
const SIZE = fs.statSync(FILE).size;
const META = { Width: 1920, Height: 1080, Duration: 5, Size: SIZE, Bitrate: Math.floor((8 * SIZE) / 5) };
const SECRETS = [FAKE.AK, FAKE.SK, FAKE.TOKEN, FAKE.AUTH, FAKE.SESSION_KEY];
const go = (state = freshMedia(), vodOptions = {}, options = {}, argv = []) => goMedia(upload, 'asset-upload-video', [`--file=${FILE}`, '--execute', ...argv], state, { meta: META, ...vodOptions }, options);
const clean = (r, label = '') => {
    for (const secret of SECRETS) assert.ok(!`${r.out}\n${r.err}`.includes(secret), `${label}: a secret is in the output: ${secret}`);
};
const outcomes = (res) => res.items.map((i) => i.outcome);

// ---- the token ------------------------------------------------------------------------------------------------------------------------

test('the token request refused, lost, answered with nothing or with the wrong shape: FAILED, nothing sent to the VOD store, nothing written (platformWrites 0), no credential in the output', async () => {
    for (const [mode, code, detail] of [
        ['refuse', 1, /stage token/], ['lost', 1, /stage token/], ['empty', 1, /stage token/], ['noresult', 1, /SecretAccessKey|AccessKeyId|data\.result/], ['missing-token', 1, /SessionToken/],
    ]) {
        const r = await go(freshMedia({ token: mode }));
        assert.equal(r.code, code, `${mode}: ${r.err}`);
        const res = r.json();
        assert.deepEqual([res.executed, res.overall, res.platformWrites], [true, 'FAILED', 0], mode);
        assert.deepEqual([res.items[0].outcome, res.items[0].notSent], ['FAILED', true], mode);
        assert.match(res.items[0].detail, detail, mode);
        assert.equal(res.failedAt.stage, 'token', mode);
        assert.deepEqual(r.qc, ['GET /ad/api/creation/material/auth-key'], mode);
        assert.equal(r.vod.state.requests.length, 0, mode);
        clean(r, mode);
    }
});

test('the token request answered with a login problem or a wall stops the whole run: exit 77 and 76, the stop says no write was sent', async () => {
    const login = await go(freshMedia({ token: 'login' }));
    assert.equal(login.code, 77);
    assert.deepEqual([login.json().stop.kind, login.json().stop.writeSent, login.json().platformWrites], ['login', false, 0]);
    const wall = await go(freshMedia({ token: 'wall' }));
    assert.equal(wall.code, 76);
    assert.deepEqual([wall.json().stop.kind, wall.json().stop.writeSent], ['wall', false]);
    assert.match(wall.err, /RISK_CONTROL|Stop sending/);
    assert.equal(wall.vod.state.requests.length + login.vod.state.requests.length, 0);
});

test('a token answer with more keys than the SDK reads is used, and its key NAMES (never the values) are in the result: the first real run learns whether there is an expiry', async () => {
    const r = await go(freshMedia({ token: 'extra-keys' }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().tokenAnswer.keys, ['AccessKeyId', 'CurrentTime', 'Extra', 'ExpiredTime', 'SecretAccessKey', 'SessionToken'].sort(), 'every run reports them');
    const stopped = await go(freshMedia({ token: 'extra-keys' }), {}, {}, ['--until', 'token']);
    assert.deepEqual(stopped.json().tokenAnswer.keys, ['AccessKeyId', 'CurrentTime', 'Extra', 'ExpiredTime', 'SecretAccessKey', 'SessionToken'].sort());
    clean(stopped);
    assert.ok(!stopped.out.includes('2026-10-13T08:15:30'), 'no value of the answer');
});

// ---- the VOD stages ---------------------------------------------------------------------------------------------------------------------

const VOD_CASES = [
    // [stage, mode, size, part, outcome, platformWrites, exists, kind]
    ['apply', 'refuse', null, null, 'FAILED', 0, /nothing: the apply did not open/, 'refused'],
    ['apply', 'lost', null, null, 'INDETERMINATE', 0, /upload session may have been opened/, 'unknown'],
    ['apply', 'shape', null, null, 'INDETERMINATE', 0, /upload session may have been opened.*answered 2xx in a shape this tool does not read/, 'shape'],
    ['apply', 'notsent', null, null, 'FAILED', 0, /nothing/, 'not-sent'],
    ['apply', 'http500', null, null, 'INDETERMINATE', 0, /upload session may have been opened/, 'unknown'],
    ['upload', 'refuse', null, null, 'FAILED', 1, /did not take the file/, 'refused'],
    ['upload', 'lost', null, null, 'INDETERMINATE', 1, /may have partly reached the store/, 'unknown'],
    ['upload', 'empty', null, null, 'INDETERMINATE', 1, /may have partly reached the store/, 'unknown'],
    ['commit', 'refuse', null, null, 'FAILED', 2, /no VOD video exists/, 'refused'],
    ['commit', 'lost', null, null, 'INDETERMINATE', 2, /VOD video may exist/, 'unknown'],
    ['commit', 'garbage', null, null, 'INDETERMINATE', 2, /VOD video may exist/, 'unknown'],
    ['init', 'refuse', 12, null, 'FAILED', 1, /no part was sent/, 'refused'],
    ['part', 'refuse', 12, 2, 'FAILED', 3, /1 of 2 parts were accepted/, 'refused'],
    ['part', 'lost', 12, 1, 'INDETERMINATE', 2, /0 of 2 parts.*part 1 may have partly reached the store/, 'unknown'],
    ['finish', 'lost', 12, null, 'INDETERMINATE', 4, /all 2 parts were accepted.*merge/, 'unknown'],
    ['finish', 'refuse', 12, null, 'FAILED', 4, /merge did not complete/, 'refused'],
];

test('a failure at any VOD stage ends the run there: the stage, the kind, the outcome, the writes that left, what exists on the platform; no set-public, no bind, no library read; no secret', async () => {
    for (const [stage, mode, big, part, outcome, writes, exists, kind] of VOD_CASES) {
        const label = `${stage}${part ? `:${part}` : ''}/${mode}`;
        const file = big ? writeSparseMp4(root, `f${big}-${stage}-${mode}.mp4`, big * MIB, { durationSeconds: 10 }) : FILE;
        const meta = big ? { ...META, Duration: 10, Size: big * MIB, Bitrate: Math.floor((8 * big * MIB) / 10) } : META;
        const state = freshMedia();
        const r = await goMedia(upload, 'asset-upload-video', [`--file=${file}`, '--execute'], state, { meta, faults: [{ stage, mode, ...(part ? { part } : {}) }] });
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        const res = r.json();
        assert.deepEqual([res.executed, res.items.length, res.items[0].outcome], [true, 1, outcome], label);
        assert.equal(res.platformWrites, writes, `${label}: platformWrites`);
        assert.equal(res.failedAt.stage, stage, label);
        assert.equal(res.failedAt.kind, kind, label);
        if (part) assert.equal(res.failedAt.partNumber, part, label);
        assert.match(res.upload.exists, exists, label);
        assert.match(res.items[0].detail, new RegExp(`stage ${stage}`), label);
        assert.deepEqual([state.publics, state.binds, state.videoReads], [[], [], []], `${label}: nothing was made public, bound or read`);
        assert.equal(r.stages.filter((s) => s === stage || s.startsWith(`${stage}:`)).length, part ? part : 1, `${label}: the failing request was sent once`);
        assert.equal(res.upload.vid, undefined, `${label}: no commit answer, no Vid`);
        clean(r, label);
        assert.deepEqual(r.violations, [], label);
    }
});

test('a wall (HTTP 429) from the VOD host stops the whole run like a wall from 千川: exit 76, the stop says the request may have been processed', async () => {
    const r = await go(freshMedia(), { faults: [{ stage: 'upload', mode: 'wall' }] });
    assert.equal(r.code, 76);
    const res = r.json();
    assert.deepEqual([res.stop.kind, res.stop.writeSent, res.platformWrites], ['wall', true, 1]);
    assert.match(res.items[0].detail, /rate-limit|HTTP 429/);
    assert.match(r.err, /RISK_CONTROL|Stop sending/);
});

test('an apply answer that names a host outside the allow-list ends the run after the apply with the host named: nothing is sent to it, and the message says what to allow', async () => {
    const r = await go(freshMedia(), { host: 'tos.evil.example.org' });
    assert.equal(r.code, 1);
    const res = r.json();
    assert.equal(res.failedAt.stage, 'apply');
    assert.match(res.items[0].detail, /tos\.evil\.example\.org is not an allowed upload host/);
    assert.deepEqual(r.stages, ['apply']);
    assert.equal(res.platformWrites, 0);
});

// ---- the page's rules over the platform's measure ---------------------------------------------------------------------------------------

test('a video the platform measures outside the page\'s rules is FAILED with the page\'s words after the commit and BEFORE set-public: the VOD video exists, not public, in no library', async () => {
    const words = (what) => `素材${what}不符合规范，请检查后重新上传`;
    for (const [label, meta, rule, text] of [
        ['too narrow', { ...META, Width: 800, Height: 600 }, 'width', words('尺寸（ 宽度 ）')], ['too short', { ...META, Duration: 3 }, 'duration', words('时长')],
        ['too thin', { ...META, Bitrate: 100000 }, 'bitrate', words('码率')], ['wrong ratio', { ...META, Width: 1440, Height: 1080 }, 'ratio', words('尺寸比例')],
        // (the page's size rule after the commit cannot be reached any more: the stored size must be the bytes sent, which the local check has held to 1000 MiB — a stored size that differs is the stored-size stop, test/qianchuan-media-measure.test.mjs)
    ]) {
        const state = freshMedia();
        const r = await go(state, { meta });
        assert.equal(r.code, 1, label);
        const res = r.json();
        assert.equal(res.items[0].outcome, 'FAILED', label);
        assert.equal(res.failedAt.rule, rule, label);
        assert.match(res.items[0].detail, new RegExp(text.replace(/[（）]/g, '.')), label);
        assert.match(res.items[0].detail, /exists, committed, not public \(set-public was not sent\)/, label);
        assert.deepEqual(r.timeline.slice(-1), ['vod POST CommitUploadInner'], `${label}: nothing after the commit`);
        assert.deepEqual([state.publics, state.binds], [[], []], label);
        assert.equal(res.platformWrites, 2, label);
    }
});

test('a video VOD reports as 480x360 with no bitrate is re-measured the way the page does (the local boxes stand in) and says so; a commit answer with no VideoMeta at all is FAILED', async () => {
    const r = await go(freshMedia(), { meta: { Width: 480, Height: 360, Duration: 5, Size: SIZE } });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.match(res.upload.metaFrom, /local file/);
    assert.deepEqual(res.upload.platformMeta, { width: 1920, height: 1080, duration: 5, size: SIZE, bitrate: Math.floor((8 * SIZE) / 5) });
    const none = await go(freshMedia(), {}, { onMedia: (request) => (new URL(request.url).searchParams.get('Action') === 'CommitUploadInner'
        ? { sent: true, status: 200, contentType: 'application/json', responseURL: request.url, headerNames: [], text: JSON.stringify({ ResponseMetadata: { RequestId: 'r' }, Result: { Results: [{ Vid: FAKE.VID }] } }) } : undefined) });
    // the answer has a Vid and no VideoMeta key: the reader says meta is null and the flow refuses to go on
    assert.equal(none.code, 1);
    assert.match(none.json().items[0].detail, /no VideoMeta/);
    assert.deepEqual(none.state.publics, []);
});

// ---- set public --------------------------------------------------------------------------------------------------------------------------

test('set-public refused, lost or empty ends the run there (FAILED or INDETERMINATE), the VOD video is named and said to be in no library; a login or a wall stops the run (77, 76)', async () => {
    for (const [mode, outcome, code] of [['refuse', 'FAILED', 1], ['lost', 'INDETERMINATE', 1], ['empty', 'INDETERMINATE', 1], ['login', 'INDETERMINATE', 77], ['wall', 'INDETERMINATE', 76]]) {
        const state = freshMedia({ setPublic: mode });
        const r = await go(state);
        assert.equal(r.code, code, `${mode}: ${r.err}`);
        const res = r.json();
        assert.equal(res.items[0].outcome, outcome, mode);
        assert.equal(res.platformWrites, 3, `${mode}: the upload, the commit and the set-public request left`);
        assert.equal(res.failedAt.stage, 'public', mode);
        assert.match(res.items[0].detail, new RegExp(`Vid ${FAKE.VID}`), mode);
        assert.match(res.items[0].detail, /in no library/, mode);
        assert.deepEqual([state.playInfoReads, state.binds, state.videoReads], [[], [], []], mode);
        clean(r, mode);
    }
});

// ---- play info and the cover -------------------------------------------------------------------------------------------------------------

test('the play info is read up to eight times — the page\'s three, one second before each, then after 2.5, 4, 6, 10 and 15 s (reads only, review finding F6); an address that comes late is waited for, one that never comes is a FAILED run that bound nothing', async () => {
    const ALL = [1000, 1000, 1000, 2500, 4000, 6000, 10000, 15000];
    assert.deepEqual(PLAY_INFO_WAITS_MS, ALL);
    for (const [mode, waits, reads] of [['late2', ALL.slice(0, 2), 2], ['late3', ALL.slice(0, 3), 3], ['late4', ALL.slice(0, 4), 4], ['late6', ALL.slice(0, 6), 6], ['late8', ALL, 8], ['error1', ALL.slice(0, 2), 2]]) {
        const state = freshMedia({ playInfo: mode });
        const r = await go(state);
        assert.equal(r.code, 0, `${mode}: ${r.err}`);
        assert.deepEqual(r.waits, waits, mode);
        assert.equal(state.playInfoReads.length, reads, mode);
        assert.deepEqual(r.json().requests.filter((q) => q.stage === 'play-info').map((q) => q.outcome), mode === 'error1' ? ['error', 'ready'] : Array.from({ length: reads }, (_, i) => (i === reads - 1 ? 'ready' : 'not-ready')), mode);
    }
    for (const mode of ['never', 'late9']) {
        const never = freshMedia({ playInfo: mode });
        const r = await go(never);
        assert.equal(r.code, 1, mode);
        assert.deepEqual(r.waits, ALL, mode);
        const res = r.json();
        assert.deepEqual([res.items[0].outcome, res.failedAt.stage, res.platformWrites], ['FAILED', 'play-info', 3], mode);
        assert.equal(never.playInfoReads.length, 8, mode);
        assert.match(res.items[0].detail, /no play address within 8 reads/, mode);
        assert.match(res.items[0].detail, new RegExp(`Vid ${FAKE.VID}`), `${mode}: the Vid is named`);
        assert.match(res.items[0].detail, /public \(set-public was accepted\) and in no library/, mode);
        assert.match(res.upload.exists, /committed and public/, `${mode}: and it says the video is public and unbound`);
        assert.deepEqual([never.binds, never.videoReads], [[], []], mode);
    }
});

test('the plan of requests says how long the play info is read', async () => {
    const preview = await goMedia(upload, 'asset-upload-video', [`--file=${FILE}`], freshMedia(), { meta: META });
    assert.match(preview.json().plan.find((p) => p.stage === 'play-info').polls, /up to 8 reads: the page's 3, 1 s before each, then after 2.5, 4, 6, 10 and 15 s/);
});

test('a video with no cover address in its play info reads MGetPlayInfosV2 once; with a cover there it goes on, without one the run ends FAILED at the cover (the page needs both)', async () => {
    const withCover = freshMedia({ playInfo: 'nocover', cover: 'ok' });
    const a = await go(withCover);
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(a.timeline.slice(4, 7), ['qc POST set-video-status-to-public', 'qc GET get-video-play-info', 'qc GET MGetPlayInfosV2']);
    assert.deepEqual(withCover.coverReads.map((q) => q.vid), [FAKE.VID]);
    const without = freshMedia({ playInfo: 'nocover', cover: 'none' });
    const b = await go(without);
    assert.equal(b.code, 1);
    assert.deepEqual([b.json().items[0].outcome, b.json().failedAt.stage], ['FAILED', 'cover']);
    assert.deepEqual([without.binds, without.videoReads], [[], []]);
});

test('a login problem or a wall met while reading the play info stops the run (77, 76) with the video named as existing, public and in no library', async () => {
    for (const [mode, code] of [['login', 77], ['wall', 76]]) {
        const r = await go(freshMedia({ playInfo: mode }));
        assert.equal(r.code, code, mode);
        const res = r.json();
        assert.deepEqual([res.stop.kind, res.items[0].outcome], [mode === 'login' ? 'login' : 'wall', 'ACCEPTED_UNVERIFIED'], mode);
        assert.match(res.items[0].detail, /exists, public, in no library/, mode);
    }
});

// ---- the bind and the read-back ----------------------------------------------------------------------------------------------------------

test('the bind refused: the library row is FAILED, the upload ACCEPTED_UNVERIFIED (the file is on the platform and in no library), exit 1, and the way back is not offered', async () => {
    const state = freshMedia({ bindVideo: 'refuse' });
    const r = await go(state);
    assert.equal(r.code, 1);
    const res = r.json();
    assert.deepEqual(outcomes(res), ['ACCEPTED_UNVERIFIED', 'FAILED']);
    assert.equal(res.platformWrites, 4);
    assert.equal(res.undo, undefined);
    assert.deepEqual(r.waits, [1000], 'a bind the platform refused applied nothing: the library is read once, not waited for');
    assert.equal(res.requests.filter((q) => q.stage === 'read-back').length, 1);
});

test('the library lags behind the bind: it is read again after 2.5 s, 4 s, 6 s (reads only, the bind is never repeated); a row that shows after one wait is VERIFIED, one that does not show at all is ACCEPTED_UNVERIFIED with the instruction not to run the command again', async () => {
    const lag = freshMedia({ bindVideo: 'lag' });
    const a = await go(lag);
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(a.waits, [1000, 2500]);
    assert.deepEqual(a.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(a.json().library.afterWindow.reads, 2);
    assert.equal(lag.binds.length, 1, 'the bind was sent once');
    const slow = freshMedia({ bindVideo: 'slowlag' });
    const b = await go(slow);
    assert.equal(b.code, 1);
    assert.deepEqual(b.waits, [1000, 2500, 4000, 6000]);
    const res = b.json();
    assert.deepEqual(outcomes(res), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.match(res.next, /Do NOT run this command again first/);
    assert.equal(res.undo, undefined);
    assert.equal(slow.binds.length, 1);
});

test('a bind whose answer is lost (the row is there) is OBSERVED_DESIRED_STATE for the row and the row proves the upload; one that the platform acknowledged and did not apply stays ACCEPTED_UNVERIFIED; "message: fail" with status_code 0 is not a success', async () => {
    const lost = await go(freshMedia({ bindVideo: 'lost' }));
    assert.equal(lost.code, 1);
    assert.deepEqual(outcomes(lost.json()), ['VERIFIED_SUCCESS', 'OBSERVED_DESIRED_STATE']);
    assert.match(lost.json().undo, /material-delete --type video --id/);
    const ignored = await go(freshMedia({ bindVideo: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.deepEqual(outcomes(ignored.json()), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    const bad = await go(freshMedia({ bindVideo: 'badmessage' }));
    assert.equal(bad.code, 1);
    assert.notEqual(bad.json().items[1].outcome, 'VERIFIED_SUCCESS');
    assert.match(bad.json().anomalies.join(), /not "success"/);
});

test('a library that shows two rows for the Vid, or one under another name, is not VERIFIED: the value read says so, and only the single new row is offered for the way back', async () => {
    const dup = await go(freshMedia({ bindVideo: 'dup' }));
    assert.equal(dup.code, 1);
    assert.match(dup.json().items[1].detail, /2 new rows carry the uploaded Vid/);
    assert.equal(dup.json().undo, undefined);
    const renamed = await go(freshMedia({ bindVideo: 'rename' }));
    assert.equal(renamed.code, 1);
    assert.match(renamed.json().items[1].detail, /name is not the requested one/);
    assert.match(renamed.json().undo, /material-delete --type video --id/, 'the row is this run\'s own whatever its name');
});

test('a login problem or a wall met by the bind stops the run (77, 76); an empty answer is INDETERMINATE', async () => {
    for (const [mode, code, kind] of [['login', 77, 'login'], ['wall', 76, 'wall']]) {
        const r = await go(freshMedia({ bindVideo: mode }));
        assert.equal(r.code, code, mode);
        assert.equal(r.json().stop.kind, kind, mode);
        assert.equal(r.json().platformWrites, 4, mode);
    }
    const empty = await go(freshMedia({ bindVideo: 'empty' }));
    assert.equal(empty.code, 1);
    assert.notEqual(empty.json().items[1].outcome, 'VERIFIED_SUCCESS');
});

test('the library cannot be read before the bind: nothing is bound, the upload is ACCEPTED_UNVERIFIED with the Vid named, and the result says to read the library and run again only if the video is not there', async () => {
    const state = freshMedia({ listBroken: (kind) => (kind === 'video' ? { status_code: 50001, message: '服务异常' } : undefined) });
    const r = await go(state);
    assert.equal(r.code, 1);
    const res = r.json();
    assert.deepEqual([res.items.length, res.items[0].outcome, res.bind.sent, res.platformWrites], [1, 'ACCEPTED_UNVERIFIED', false, 3]);
    assert.match(res.items[0].detail, /could not be read before the bind/);
    assert.match(res.items[0].detail, new RegExp(`Vid ${FAKE.VID}`));
    assert.match(res.next, /run this command again only if the video is not there/);
    assert.deepEqual(state.binds, []);
});

test('the read-back fails after the bind: the bind item keeps what the answer made of it (ACCEPTED_UNVERIFIED), the bind was sent once, and the upload is not proven', async () => {
    let reads = 0;
    const state = freshMedia({ listBroken: (kind) => { if (kind !== 'video') return undefined; reads += 1; return reads >= 2 ? { status_code: 50001, message: '服务异常' } : undefined; } });
    const r = await go(state);
    assert.equal(r.code, 1);
    const res = r.json();
    assert.equal(res.bind.sent, true);
    assert.deepEqual(outcomes(res), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.equal(state.binds.length, 1);
});

// ---- an interrupt, a file that changes ---------------------------------------------------------------------------------------------------

test('an interrupt while a part is in flight prints ONE line that says which request, that it may have partly reached the store, that nothing is repeated and what to read — and the hook is gone when the request settles', async () => {
    const big = writeSparseMp4(root, 'interrupt.mp4', 12 * MIB, { durationSeconds: 10 });
    const lines = [];
    const before = interruptRegistry().hooks.length;
    let during = null;
    const r = await goMedia(upload, 'asset-upload-video', [`--file=${big}`, '--execute'], freshMedia(), { meta: { ...META, Duration: 10, Size: 12 * MIB, Bitrate: Math.floor((8 * 12 * MIB) / 10) } }, {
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
    assert.equal(lines.filter((l) => /^\[INTERRUPTED\] asset-upload-video: no VOD video was committed by this run that it knows of/.test(l)).length, 1, 'the state line');
    const line = lines.find((l) => /a request of this asset-upload-video run was in flight/.test(l));
    assert.equal(line.split('\n').filter(Boolean).length, 1, 'one line');
    assert.match(line, /^\[INTERRUPTED\] a request of this asset-upload-video run was in flight \(VOD upload, stage part 1 of 2\)/);
    assert.match(line, /may have reached the platform in whole or in part/);
    assert.match(line, /no retry/);
    assert.match(line, /Do NOT run the command again before reading the 视频库 \(qianchuan materials --type video\)/);
    for (const secret of [...SECRETS, FAKE.USER, FAKE.STORE_URI]) assert.ok(!line.includes(secret), `a value is in the interrupt line: ${secret}`);
});

test('a file that changes while it is uploaded is found at the next part: kind local, nothing of that part sent, the upload not merged or committed', async () => {
    const big = writeSparseMp4(root, 'changing.mp4', 12 * MIB, { durationSeconds: 10 });
    const state = freshMedia();
    const r = await goMedia(upload, 'asset-upload-video', [`--file=${big}`, '--execute'], state, { meta: { ...META, Duration: 10, Size: 12 * MIB, Bitrate: 1 } }, {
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
    assert.equal(res.items[0].outcome, 'FAILED');
});

test('a file whose bytes change under the upload while its size and its time stay the same is caught by the hash of what was sent: the data is stored, the commit is NOT sent, nothing is bound', async () => {
    const big = writeSparseMp4(root, 'samesize.mp4', 12 * MIB, { durationSeconds: 10 });
    fs.utimesSync(big, 1700000000, 1700000000);
    const state = freshMedia();
    const r = await goMedia(upload, 'asset-upload-video', [`--file=${big}`, '--execute'], state, { meta: { ...META, Duration: 10, Size: 12 * MIB, Bitrate: Math.floor((8 * 12 * MIB) / 10) } }, {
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
    assert.deepEqual(r.stages, ['apply', 'init', 'part:1', 'part:2', 'finish'], 'every part was sent, the commit was not');
    assert.deepEqual(state.binds, []);
});

test('an HTTP 2xx in a shape the reader does not know, at the commit, ends the run INDETERMINATE and says on the platform: a VOD video may exist (answered 2xx in a shape this tool does not read), with the shape of the answer in the failure block (review finding S-06)', async () => {
    const state = freshMedia();
    const r = await go(state, { faults: [{ stage: 'commit', mode: 'shape' }] });
    assert.equal(r.code, 1);
    const res = r.json();
    assert.equal(res.items[0].outcome, 'INDETERMINATE');
    assert.match(res.items[0].detail, /On the platform: .*answered 2xx in a shape this tool does not read: it may have been processed/);
    assert.doesNotMatch(res.items[0].detail, /no VOD video exists/);
    assert.equal(res.failedAt.kind, 'shape');
    assert.deepEqual(res.failedAt.answerShape, { '<key>': 'boolean' });
    assert.deepEqual(state.binds, []);
});

test('the cover is the PosterUrl, as the page takes it: a PosterUri without a PosterUrl is no cover — FAILED at the stage cover, nothing bound (review finding F1)', async () => {
    const state = freshMedia({ playInfo: 'nocover', cover: 'uri-only' });
    const r = await go(state);
    assert.equal(r.code, 1);
    const res = r.json();
    assert.equal(res.items[0].outcome, 'FAILED');
    assert.equal(res.failedAt.stage, 'cover');
    assert.match(res.items[0].detail, /no cover/);
    assert.deepEqual([state.binds, state.videoReads], [[], []]);
    assert.equal(state.coverReads.length, 1, 'the one read of MGetPlayInfosV2');
    const record = res.requests.find((q) => q.stage === 'cover');
    assert.equal(record.outcome, 'none');
    assert.deepEqual(Object.keys(record.answerShape.data.VideoInfos['<key>']).sort(), ['PosterUri', 'PosterUrl'], 'the key names of the answer are in the evidence');
    const ok = await go(freshMedia({ playInfo: 'nocover', cover: 'ok' }));
    assert.equal(ok.code, 0, ok.err);
});
