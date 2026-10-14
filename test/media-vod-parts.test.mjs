import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
    MAX_DIRECT_BYTES, MAX_PART_BYTES, MIB, QC_PATHS, STORE, VOD, mergeText, sliceLength, uploadPlan,
} from '../src/commands/qianchuan/vod-protocol.mjs';

// The constants of the VOD upload protocol of the 千川 素材 uploader and the way it cuts a file into parts. Everything is read from the saved page code of the uploader SDK (version 2.1.5, chunk
// 435 of the qc-pmc app; media-spec-A 3.1-3.4 and spec B 3.1-3.3 agree on every number below) and from the page config (T96 @49784); nothing has met the real platform, and the copy of the SDK
// that the Vue apps really load (chunk 7210) was not saved. The expected values are written out from the specs' tables, not computed by the module.

test('the constants of the VOD calls: hosts, region, service, space name (sic), version, actions, file type, the functions asked for at the commit', () => {
    assert.equal(VOD.host, 'https://vod.bytedanceapi.com');
    assert.equal(VOD.fallbackHost, 'https://open.bytedanceapi.com', 'named by the page; this tool never falls back to it (no retries)');
    assert.equal(VOD.region, 'cn');
    assert.equal(VOD.service, 'vod');
    assert.equal(VOD.spaceName, 'ecom_markting', 'the page\'s spelling, typo and all');
    assert.equal(VOD.version, '2020-11-19');
    assert.equal(VOD.applyAction, 'ApplyUploadInner');
    assert.equal(VOD.commitAction, 'CommitUploadInner');
    assert.equal(VOD.fileType, 'video', 'for AUDIO too: the page passes type "video" for audio files');
    assert.equal(VOD.isInner, 1);
    assert.equal(VOD.needFallback, true);
    assert.equal(JSON.stringify(VOD.functions), '[{"name":"GetMeta"},{"name":"Snapshot","input":{"SkipBlackDetect":true}}]');
    assert.ok(Object.isFrozen(VOD) && Object.isFrozen(VOD.functions) && Object.isFrozen(VOD.functions[1].input));
});

test('the constants of the store calls: success code 2000, the timeouts, the header names, the largest body', () => {
    assert.equal(STORE.successCode, 2000);
    assert.equal(STORE.gatewayTimeoutMs, 30000, 'apply, commit, init (SDK gatewayTimeout)');
    assert.equal(STORE.dataTimeoutMs, 1800000, 'a part or a direct upload (SDK uploadTimeout: 30 minutes)');
    assert.deepEqual(STORE.headers, { auth: 'Authorization', crc: 'Content-CRC32', user: 'X-Storage-U', contentType: 'Content-Type', disposition: 'Content-Disposition' });
    assert.equal(STORE.contentType, 'application/octet-stream');
    assert.equal(STORE.disposition, 'attachment; filename="undefined"', 'what the SDK really sends: it never gives the transport a file name');
    assert.equal(MAX_DIRECT_BYTES, 5 * MIB);
    assert.equal(MAX_PART_BYTES, 20 * MIB, 'the biggest body: the last part of a 1000 MiB file');
    assert.ok(Object.isFrozen(STORE) && Object.isFrozen(STORE.headers));
});

test('the paths on the 千川 API host that the upload flow calls (the methods are in the request builders)', () => {
    assert.deepEqual(QC_PATHS, {
        token: '/ad/api/creation/material/auth-key',
        setPublic: '/ad/api/creation/v1/material/set-video-status-to-public',
        playInfo: '/ad/api/creation/v1/material/get-video-play-info',
        coverInfo: '/ad/api/creation/v1/material/MGetPlayInfosV2',
        bindVideo: '/ad/api/creation/material/bind-video-to-owner',
        bindAudio: '/ad/api/creation/v1/library/bind-audio-to-owner',
        audioList: '/ad/api/creation/v1/library/get-my-audio-list',
    });
    assert.ok(Object.isFrozen(QC_PATHS));
});

test('the slice length (getFileSliceLength, C435 @225614): the whole file under 2 MiB, 5 MiB from 2 MiB to 200 MiB, 10 MiB above', () => {
    assert.equal(sliceLength(1), 1);
    assert.equal(sliceLength(2 * MIB - 1), 2 * MIB - 1);
    assert.equal(sliceLength(2 * MIB), 5 * MIB);
    assert.equal(sliceLength(200 * MIB), 5 * MIB);
    assert.equal(sliceLength(200 * MIB + 1), 10 * MIB);
    assert.equal(sliceLength(1000 * MIB), 10 * MIB);
});

const parts = (size) => uploadPlan(size).parts.map((p) => [p.start, p.end]);

test('every file up to 5 MiB goes in ONE direct request; the first byte over 5 MiB makes it a multipart upload, even with one part', () => {
    for (const size of [1, 2, 4095, 2 * MIB - 1, 2 * MIB, 3 * MIB, 5 * MIB - 1, 5 * MIB]) {
        const plan = uploadPlan(size);
        assert.equal(plan.direct, true, `${size}`);
        assert.deepEqual(plan.parts, [{ number: 1, start: 0, end: size, bytes: size }], `${size}`);
    }
    assert.equal(uploadPlan(5 * MIB + 1).direct, false);
    assert.deepEqual(parts(5 * MIB + 1), [[0, 5 * MIB + 1]], 'init, ONE part, finish (the known answer of media-spec-A 3.12)');
});

test('the cut of a multipart upload (sliceFile, C435 @245940): pieces of the slice length, the last one swallows what would be left when that is at most max(5 MiB, slice)', () => {
    assert.deepEqual(parts(6 * MIB), [[0, 6 * MIB]], 'media-spec-B: 6 MiB is ONE part');
    assert.deepEqual(parts(10 * MIB), [[0, 10 * MIB]], 'what is left after the first piece (5 MiB) is not more than 5 MiB');
    assert.deepEqual(parts(10 * MIB + 1), [[0, 5 * MIB], [5 * MIB, 10 * MIB + 1]]);
    assert.deepEqual(parts(11 * MIB), [[0, 5 * MIB], [5 * MIB, 11 * MIB]], 'media-spec-A: 11 MiB -> [0,5),[5,11)');
    assert.deepEqual(parts(12 * MIB), [[0, 5 * MIB], [5 * MIB, 12 * MIB]], 'media-spec-A 3.12: 12582912 -> [0,5242880),[5242880,12582912)');
    assert.deepEqual(parts(16 * MIB), [[0, 5 * MIB], [5 * MIB, 10 * MIB], [10 * MIB, 16 * MIB]], 'media-spec-A 3.12: 16777216 -> three parts');
    assert.deepEqual(parts(20 * MIB), [[0, 5 * MIB], [5 * MIB, 10 * MIB], [10 * MIB, 20 * MIB]], 'media-spec-B: 20 MiB -> 5, 5, 10 MiB');
    const twelve = uploadPlan(12 * MIB);
    assert.deepEqual([twelve.parts.reduce((n, x) => n + x.bytes, 0), twelve.parts[0].bytes, twelve.parts[1].bytes], [12582912, 5242880, 7340032], 'bytes of the parts of 12 MiB');
});

test('the largest files: 200 MiB is 39 parts (38 x 5 MiB and one of 10 MiB); a byte more is 10 MiB pieces (20 parts); 1000 MiB is 99 parts (98 x 10 MiB and one of 20 MiB)', () => {
    const p200 = uploadPlan(200 * MIB).parts;
    assert.equal(p200.length, 39);
    assert.ok(p200.slice(0, 38).every((x) => x.bytes === 5 * MIB));
    assert.equal(p200[38].bytes, 10 * MIB);
    const over = uploadPlan(200 * MIB + 1).parts;
    assert.equal(over.length, 20);
    assert.ok(over.slice(0, 19).every((x) => x.bytes === 10 * MIB));
    assert.equal(over[19].bytes, 10 * MIB + 1);
    const p1000 = uploadPlan(1000 * MIB).parts;
    assert.equal(p1000.length, 99);
    assert.ok(p1000.slice(0, 98).every((x) => x.bytes === 10 * MIB));
    assert.equal(p1000[98].bytes, 20 * MIB, 'media-spec-A 6.2: the last part of a 1000 MiB file is as large as 20 MiB — the largest body the transport takes');
    assert.equal(Math.max(...p1000.map((x) => x.bytes)), MAX_PART_BYTES);
});

/** The loop of the SDK, copied from the page code (C435 @245940): the reference the module is held to. */
function sdkParts(size) {
    const t = size > 0xc800000 ? 0xa00000 : size >= 2097152 ? 5242880 : size;
    const out = [];
    let a = 0;
    let c = 0;
    const l = Math.max(5242880, t);
    while (c < size) {
        c = Math.min(a + t, size);
        c = size - c <= l ? size : c;
        out.push([a, c]);
        a = c;
    }
    return out;
}

test('the cut is the SDK\'s loop, on boundaries and on random sizes; the parts are numbered from 1, contiguous, cover the file exactly, and none is over 20 MiB for a file up to 1000 MiB', () => {
    const sizes = [5 * MIB + 1, 5 * MIB + 2, 10 * MIB - 1, 10 * MIB, 10 * MIB + 1, 15 * MIB, 15 * MIB + 1, 200 * MIB - 1, 200 * MIB, 200 * MIB + 1, 210 * MIB, 990 * MIB, 1000 * MIB - 1, 1000 * MIB];
    for (let i = 0; i < 300; i += 1) sizes.push(5 * MIB + 1 + crypto.randomInt(0, 995 * MIB));
    for (const size of sizes) {
        const plan = uploadPlan(size);
        assert.deepEqual(plan.parts.map((p) => [p.start, p.end]), sdkParts(size), `${size}`);
        plan.parts.forEach((p, i) => {
            assert.equal(p.number, i + 1);
            assert.equal(p.bytes, p.end - p.start);
            assert.ok(p.bytes >= 1 && p.bytes <= MAX_PART_BYTES, `${size}: part ${p.number} is ${p.bytes}`);
            if (i > 0) assert.equal(p.start, plan.parts[i - 1].end);
        });
        assert.equal(plan.parts[0].start, 0);
        assert.equal(plan.parts.at(-1).end, size);
        assert.ok(plan.parts.length <= 99, `${size}: ${plan.parts.length} parts`);
        assert.equal(plan.sliceBytes, sliceLength(size));
    }
});

test('a size that is not a positive whole number is refused', () => {
    for (const bad of [0, -1, 1.5, NaN, Infinity, 2 ** 53, '5', null, undefined]) assert.throws(() => uploadPlan(bad), TypeError, String(bad));
    assert.throws(() => sliceLength(0), TypeError);
});

test('the merge text is 1:<crc>,2:<crc>,… in part order, 1-based, no spaces; the CRCs must be 8 lower-case hex digits', () => {
    assert.equal(mergeText(['cbf43926']), '1:cbf43926');
    assert.equal(mergeText(['cbf43926', '00000000', 'ffffffff']), '1:cbf43926,2:00000000,3:ffffffff');
    for (const bad of [[], ['CBF43926'], ['cbf4392'], ['cbf439266'], ['zzzzzzzz'], [12345678], 'cbf43926', undefined]) assert.throws(() => mergeText(bad), TypeError, JSON.stringify(bad));
});
