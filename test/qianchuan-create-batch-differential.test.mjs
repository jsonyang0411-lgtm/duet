import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CREATE_MODES, PAUSE_MODES, SCENARIOS, bytesOf, recordAll } from './qianchuan-create-batch-differential.mjs';

// THE DIFFERENTIAL of the `--scene` work on `qianchuan plan-create-batch`: the batch of 全域 plans (the uni batch) is what it was at main 981b019, before `--scene overall` existed — every request that left
// (method, URL with its query, headers, body, order), the result printed on stdout, the words on stderr, the exit code, the transports made and closed, the waits the run asked for and the lines an
// interrupt prints are byte-identical, in every scenario (previews and runs of the compact form and of a plan file, with the pause, a 放量 target, the quota in each of its verdicts, each of the ten ways
// a create can end and the fifteen ways a pause can end at the second target, every other way a batch stops, results the single command cannot produce today, the identity check, a tab that moves, an
// interrupt, 45 runs that end as usage errors, 41 of them before any transport exists). The digests in test/qianchuan-create-batch-differential.fixture.json were recorded from the source tree of main 981b019 with these tests' helpers (the header of
// qianchuan-create-batch-differential.mjs says how). The clock and the random draw of the request signatures are fixed while a scenario runs, so the bytes are the same on every run. The help text is not a
// run: it grew a paragraph on purpose, and is held by the tests of the help. Every id, name and number here is made up.

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./qianchuan-create-batch-differential.fixture.json', import.meta.url), 'utf8'));
const FIELDS = ['code', 'overall', 'statuses', 'requests', 'writes', 'made', 'closed', 'waits', 'requestsDigest', 'outDigest', 'errDigest', 'fileDigest', 'interruptDigest', 'interruptLines'];

test('the fixture and the scenarios are the same set, and they cover the previews, the runs, the quota, each way a create and a pause can end, every other stop, the identity check, an interrupt and the usage errors', () => {
    assert.deepEqual(Object.keys(SCENARIOS).sort(), Object.keys(FIXTURE).sort());
    assert.ok(Object.keys(SCENARIOS).length >= 180, `${Object.keys(SCENARIOS).length} scenarios`);
    assert.equal(CREATE_MODES.length, 10);
    assert.equal(PAUSE_MODES.length, 15);
    for (const mode of CREATE_MODES) assert.ok(`stop/create/${mode}` in FIXTURE && `stop/create-pause/${mode}` in FIXTURE, `create ${mode}`);
    for (const mode of PAUSE_MODES) assert.ok(`stop/pause/${mode}` in FIXTURE, `pause ${mode}`);
    // the runs that were good ones when they were recorded: the verdict, the number of writes
    const good = { 'run/three': 3, 'run/three-pause': 6, 'run/one': 1, 'run/one-pause': 2, 'run/nobid': 3, 'run/file-three': 3, 'run/file-pause': 4, 'run/both-forms': 5, 'run/twenty': 20, 'run/identity': 3, 'run/pause-lag': 6 };
    for (const [id, writes] of Object.entries(good)) assert.deepEqual([FIXTURE[id].code, FIXTURE[id].overall, FIXTURE[id].writes], [0, 'VERIFIED', writes], id);
    // a preview writes nothing; a preview with a blocked target is still exit 0
    for (const [id, record] of Object.entries(FIXTURE).filter(([id]) => id.startsWith('preview/'))) {
        if (record.code === 0) assert.deepEqual([record.overall, record.writes], ['PREVIEW_ONLY', 0], id);
        assert.equal(record.writes, 0, id);
    }
    for (const id of ['preview/blocked/name-taken', 'preview/blocked/picker-held', 'preview/blocked/danger-word']) assert.ok(FIXTURE[id].statuses.includes('BLOCKED'), id);
    // a run that is refused up front sends nothing and says so with exit 1
    for (const id of ['quota/exceeds-run', 'refused/name-taken', 'refused/name-taken-first', 'refused/picker-held', 'refused/shop-forbid-digits', 'refused/error-in-preview', 'run/twice']) assert.deepEqual([FIXTURE[id].code, FIXTURE[id].overall, FIXTURE[id].writes], [1, 'FAILED', 0], id);
    // every create and pause that is not a verified success stops the batch at the second target: a non-zero exit, never VERIFIED, the third target never attempted
    const stops = [...CREATE_MODES.flatMap((m) => [`stop/create/${m}`, `stop/create-pause/${m}`]), ...PAUSE_MODES.filter((m) => m !== 'noresults' && m !== 'lag').map((m) => `stop/pause/${m}`)];
    for (const id of stops) {
        assert.notEqual(FIXTURE[id].code, 0, id);
        assert.notEqual(FIXTURE[id].overall, 'VERIFIED', id);
        assert.deepEqual(FIXTURE[id].statuses.slice(1), ['NOT_VERIFIED', 'NOT_ATTEMPTED'], id);
    }
    for (const id of ['stop/create/wall', 'stop/create-pause/wall', 'stop/pause/wall', 'preview/blocked/risk-reject', 'preview/wall-at-target-2', 'quota/read-wall', 'stop/read-wall-at-2']) assert.equal(FIXTURE[id].code, 76, id);
    for (const id of ['stop/create/login', 'stop/create-pause/login', 'stop/pause/login', 'preview/login-at-target-1', 'quota/read-login', 'tamper/run-exit-77']) assert.equal(FIXTURE[id].code, 77, id);
    for (const id of ['preview/identity-other', 'run/identity-other', 'stop/identity-changes-between-targets', 'tamper/preview-exit-79']) assert.equal(FIXTURE[id].code, 79, id);
    // the results the single command cannot produce today stop the batch like any other
    for (const id of ['tamper/last-pause-names-other-plan', 'tamper/first-sent-as-described-false', 'tamper/second-anomaly', 'tamper/second-anomalies-not-a-list', 'tamper/second-overall-uncertain']) {
        assert.equal(FIXTURE[id].code, 1, id);
        assert.ok(FIXTURE[id].statuses.includes('NOT_VERIFIED'), id);
    }
    // the interrupt scenarios hold the lines the hooks printed
    for (const id of Object.keys(FIXTURE).filter((i) => i.startsWith('interrupt/'))) assert.ok(FIXTURE[id].interruptLines >= 1 && typeof FIXTURE[id].interruptDigest === 'string', id);
    assert.equal(FIXTURE['interrupt/pause2'].interruptLines, 3, 'the batch\'s line, the option\'s and the write base\'s');
    assert.ok(typeof FIXTURE['run/out'].fileDigest === 'string' && FIXTURE['run/out'].fileDigest.length === 43, 'the file --out wrote');
    // the usage errors open nothing
    const usage = Object.entries(FIXTURE).filter(([id]) => id.startsWith('usage/'));
    assert.ok(usage.length >= 40, `${usage.length} usage errors`);
    for (const [id, record] of usage) assert.deepEqual([record.code, record.made, record.requests], [2, 0, 0], id);
    // the waits: the pause between targets, the long wait, the lag of a pause
    assert.deepEqual(FIXTURE['run/three'].waits, [2500, 2500]);
    assert.deepEqual(FIXTURE['run/wait-0'].waits, []);
    assert.deepEqual(FIXTURE['run/pause-lag'].waits, [2500, 4000, 2500, 2500]);
});

test('the uni batch sends and prints exactly what it sent and printed at main 981b019 — in every scenario: requests, stdout, stderr, exit code, verdict, transports, waits, interrupt lines', async () => {
    const now = await recordAll();
    const different = [];
    for (const [id, want] of Object.entries(FIXTURE)) {
        const got = now[id];
        assert.ok(got !== undefined, `${id} ran`);
        const parts = FIELDS.filter((k) => JSON.stringify(got[k]) !== JSON.stringify(want[k]));
        if (parts.length) different.push(`${id}: ${parts.join(', ')}`);
    }
    assert.deepEqual(different, [], 'the scenarios in which the uni batch differs from main 981b019');
    assert.equal(Object.keys(now).length, Object.keys(FIXTURE).length);
});

test('with --scene uni (or --scene=uni) given on every run the uni batch is the same batch: the same bytes, in every scenario', async () => {
    for (const extra of [['--scene', 'uni'], ['--scene=uni']]) {
        const now = await recordAll(null, { extra });
        const different = [];
        for (const [id, want] of Object.entries(FIXTURE)) {
            const got = now[id];
            assert.ok(got !== undefined, `${id} ran`);
            const parts = FIELDS.filter((k) => JSON.stringify(got[k]) !== JSON.stringify(want[k]));
            if (parts.length) different.push(`${id}: ${parts.join(', ')}`);
        }
        assert.deepEqual(different, [], `${extra.join(' ')}: the scenarios in which the uni batch differs from main 981b019`);
    }
});

test('the digests are not vacuous: they tell different runs, orders, counts and answers apart, and one changed byte', () => {
    const digests = (key) => Object.values(FIXTURE).map((r) => r[key]);
    assert.ok(new Set(digests('requestsDigest')).size >= 60, 'many different request sequences');
    assert.ok(new Set(digests('outDigest')).size >= 110, 'many different results');
    assert.ok(new Set(digests('errDigest')).size >= 140, 'many different things said on stderr');
    assert.notEqual(FIXTURE['run/three'].requestsDigest, FIXTURE['run/three-pause'].requestsDigest, 'with or without the pause');
    assert.notEqual(FIXTURE['run/three'].requestsDigest, FIXTURE['run/one'].requestsDigest, 'three targets or one');
    assert.notEqual(FIXTURE['run/three'].outDigest, FIXTURE['preview/three'].outDigest, 'a run or a preview');
    assert.notEqual(FIXTURE['stop/create/refuse'].errDigest, FIXTURE['stop/create/lost'].errDigest, 'a refusal or a lost answer');
    assert.notEqual(FIXTURE['interrupt/create2'].interruptDigest, FIXTURE['interrupt/create1'].interruptDigest, 'the second create or the first');
    const sent = [{ method: 'GET', url: 'https://x.test/a?aavid=1', headers: [['a', 'b']], body: null }, { method: 'POST', url: 'https://x.test/b', headers: [], body: '{"n":1}' }];
    const same = bytesOf(sent);
    assert.equal(bytesOf(structuredClone(sent)), same);
    assert.notEqual(bytesOf([sent[1], sent[0]]), same, 'the order');
    assert.notEqual(bytesOf([sent[0], { ...sent[1], body: '{"n":2}' }]), same, 'one byte of a body');
    assert.notEqual(bytesOf([{ ...sent[0], url: 'https://x.test/a?aavid=2' }, sent[1]]), same, 'one byte of a URL');
    assert.notEqual(bytesOf([sent[0]]), same, 'a request fewer');
});
