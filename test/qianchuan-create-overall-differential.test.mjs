import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BODY_GRID, PAUSE_MODES, SCENARIOS, WRITE_MODES, recordAll, recordBodies } from './qianchuan-create-overall-differential.mjs';

// THE DIFFERENTIAL of the 商品乘方 create work on the 全域 create: `qianchuan plan-create-uni-product` (and its pause after the create) is what it was at main 2910403, before the work — every
// request that left (method, URL with its query, headers, body, order), the result printed on stdout and the words on stderr are byte-identical, in every scenario (90 runs against the
// fake platform: a preview, a verified run, each of the 18 ways the platform can answer the create, each of the 16 ways it can answer the pause, each page rule that blocks, the identity check
// matching and not, a 放量 plan, a usage error) — and so is the body `buildUniProductBody` builds for every input of the grid (96 inputs: bid type × schedule × 智能优惠券 × AIGC × the
// material flag × one or two products). The digests in test/qianchuan-create-overall-differential.fixture.json were recorded from the source tree of main 2910403 with these tests' helpers (the
// header of qianchuan-create-overall-differential.mjs says how). The clock and the random draw of the request signatures are fixed while a scenario runs, so the bytes are the same on every run.
// Every id, name and number here is made up.

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./qianchuan-create-overall-differential.fixture.json', import.meta.url), 'utf8'));

test('the fixture and the scenarios are the same set, and they cover the ways the create and the pause can end, each block and the identity check', () => {
    assert.deepEqual(Object.keys(SCENARIOS).sort(), Object.keys(FIXTURE.runs).sort());
    assert.deepEqual(Object.keys(BODY_GRID).sort(), Object.keys(FIXTURE.bodies).sort());
    assert.ok(Object.keys(SCENARIOS).length >= 90);
    assert.equal(WRITE_MODES.length, 18);
    assert.equal(PAUSE_MODES.length, 16);
    for (const mode of WRITE_MODES) assert.ok(`custom/write/${mode}` in FIXTURE.runs, `custom/write/${mode}`);
    for (const mode of PAUSE_MODES) assert.ok(`pause/mode/${mode}` in FIXTURE.runs, `pause/mode/${mode}`);
    // the runs that were good ones when they were recorded, and the ones that sent nothing
    for (const id of ['custom/run', 'custom/qcpx-on', 'custom/start-end', 'custom/aigc-off', 'nobid/run', 'pause/run']) {
        assert.equal(FIXTURE.runs[id].overall, 'VERIFIED', `${id}: the recorded run was a good one`);
        assert.equal(FIXTURE.runs[id].code, 0);
    }
    assert.equal(FIXTURE.runs['custom/run'].writes, 1);
    assert.equal(FIXTURE.runs['pause/run'].writes, 2, 'the create and the pause');
    for (const id of ['custom/preview', 'pause/preview', 'nobid/preview']) assert.deepEqual([FIXTURE.runs[id].overall, FIXTURE.runs[id].writes], ['PREVIEW_ONLY', 0], `${id}: a preview writes nothing`);
    for (const id of ['block/name-taken', 'block/danger-word', 'block/missing-product', 'block/undeliverable', 'block/aweme-unknown', 'block/aweme-no-permission', 'block/shop-forbid', 'block/picker-unavailable', 'block/several', 'nobid/not-allowed']) {
        assert.deepEqual([FIXTURE.runs[id].overall, FIXTURE.runs[id].writes], ['FAILED', 0], `${id}: a block sends nothing`);
    }
    assert.deepEqual([FIXTURE.runs['block/risk-reject'].code, FIXTURE.runs['block/risk-reject'].writes], [76, 0], 'a risk rejection stops the run');
    assert.deepEqual([FIXTURE.runs['custom/run-identity-other'].code, FIXTURE.runs['custom/run-identity-other'].requests], [79, 1], 'another login stops at the identity request');
    for (const [id, record] of Object.entries(FIXTURE.runs)) if (id.startsWith('usage/')) assert.deepEqual([record.code, record.requests], [2, 0], `${id}: a usage error is made before any request`);
});

test('the 全域 create sends and prints exactly what it sent and printed at main 2910403 — in every scenario: requests, stdout, stderr, exit code, verdict', async () => {
    const now = await recordAll();
    const different = [];
    for (const [id, want] of Object.entries(FIXTURE.runs)) {
        const got = now[id];
        assert.ok(got !== undefined, `${id} ran`);
        const parts = ['code', 'overall', 'requests', 'writes', 'requestsDigest', 'outDigest', 'errDigest'].filter((k) => got[k] !== want[k]);
        if (parts.length) different.push(`${id}: ${parts.join(', ')}`);
    }
    assert.deepEqual(different, [], 'the scenarios in which the 全域 create differs from main 2910403');
    assert.equal(Object.keys(now).length, Object.keys(FIXTURE.runs).length);
});

test('buildUniProductBody builds, for every input of the grid, the very text it built at main 2910403', () => {
    const now = recordBodies();
    const different = Object.keys(FIXTURE.bodies).filter((id) => now[id] !== FIXTURE.bodies[id]);
    assert.deepEqual(different, []);
    assert.equal(Object.keys(now).length, 96);
});
