import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SCENARIOS, recordAll } from './qianchuan-pause-baseline-scenarios.mjs';

// THE DIFFERENTIAL: without `--pause-after-create` the three 千川 plan-create commands do exactly what they did at main 0a6d2bc, before the option existed — the same requests (method,
// URL and query, headers, body, in the same order), the same result on stdout, the same words on stderr, the same exit code — in thirty-four runs against their fake platforms: a preview, a
// verified create, a refusal, a lost answer, an answer without an id, a wall, a read-back that disagrees, a request that never left, a blocked target, the identity check, a usage error.
// The digests in test/qianchuan-pause-baseline.fixture.json were recorded from the OLD code (see the header of qianchuan-pause-baseline-scenarios.mjs for how to look at what differs). The
// clock and the random draw of the request signatures are fixed while a scenario runs, so the bytes are the same on every run. Every id, name and number here is made up.
//
// RE-RECORDED twice: the twelve `product/*` entries that reach the product picker (the check of product-precheck.mjs adds one list-products GET per product to the first reads and again before the send) were
// recorded again with the commit that added the check — their request counts (`requests`), the result (`out`) and what was sent (`sent`, the list-products GETs among it) changed for that reason; their
// stderr (`err`), exit codes and verdicts did NOT: a run whose products the picker lets through without a word says the same on stderr as before (a product held by the 全店托管 plan, or one the picker
// has a sentence about, adds a note; none does here). The entries of the 全店托管 command and the two `product/*` entries that stop before any read (a usage error, an identity mismatch)
// are the digests of main 0a6d2bc, unchanged; the 推直播间 entries were, until the third re-recording below. The second time was the commit that corrected the check's evidence sentence (PRECHECK_EVIDENCE, which the result prints as reads.picker.evidence) after the
// sweep of docs/VALIDATION.md section 36 had shown the unavailable state on the wire: only the `out` digest of those same twelve entries changed (put the old sentence back in a scratch tree and the
// recorder gives the earlier digests again, byte for byte).
// A THIRD re-recording, 2026-11-25, changed the ten `live/*` entries only (every `product/*` and `shop/*` digest is byte-identical to before): the 推直播间 command now makes the two reads
// its page makes once it has the 抖音号 (get-suggested-budget and roi2-goal/batch-get-suggestion, create-reads-live.mjs) — two requests more in each entry that finds the 抖音号 (`requests`,
// `sent`) — its result carries them (reads.budgetSuggestion / roiSuggestion / orderChannel, `warnings`: `out`), and its evidence sentence now says orderChannel is checked on user/info
// (`err` of every entry that reaches the body). Exit codes and verdicts did not change; the fake's default answers neither block nor warn. What the create request ITSELF carries is
// unchanged byte for byte (qianchuan-create-live.test.mjs FIDELITY).
// What the check changed and did not change in what the product command SENDS is pinned by qianchuan-precheck-differential.test.mjs: the write requests and every request but the picker's lookups are
// byte-identical to main 5dcba61.
//
// WHEN THIS TEST FAILS LATER: it pins what the three commands do without the option, as of the day the option was added. A change to the create commands that LEGITIMATELY changes their output
// (a new read, another note) fails it too; then re-record the fixture in the same commit — `node --import ./test/hermetic.mjs test/qianchuan-pause-baseline-scenarios.mjs > test/qianchuan-pause-baseline.fixture.json`
// — and say in the commit message why the bytes changed. A failure that nobody intended is the thing this test is for.

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./qianchuan-pause-baseline.fixture.json', import.meta.url), 'utf8'));

test('the fixture and the scenarios are the same set, and they cover each of the three commands in every class of run', () => {
    assert.deepEqual(Object.keys(SCENARIOS).sort(), Object.keys(FIXTURE).sort());
    const byCommand = (c) => Object.entries(SCENARIOS).filter(([, s]) => s.command === c).map(([id]) => id);
    assert.ok(byCommand('plan-create-uni-product').length >= 12, 'product');
    assert.ok(byCommand('plan-create-uni-live').length >= 9, 'live');
    assert.ok(byCommand('plan-create-shop').length >= 9, 'shop');
    for (const command of ['plan-create-uni-product', 'plan-create-uni-live', 'plan-create-shop']) {
        const ids = byCommand(command).map((id) => id.split('/')[1]);
        for (const klass of ['ok', 'refuse', 'lost', 'noid', 'wall', 'ignored', 'notsent', 'preview', 'identity-ok', 'blocked-execute']) {
            assert.ok(ids.includes(klass), `${command} has the class ${klass}`);
        }
    }
    // no scenario of the fixture uses the option
    for (const [id, s] of Object.entries(SCENARIOS)) assert.ok(!s.argv.some((a) => a.startsWith('--pause-after-create')), id);
    // what the fixture recorded is not a pile of failures: the good runs were good
    for (const id of ['product/ok', 'live/ok', 'shop/ok', 'product/nobid-ok', 'product/identity-ok', 'live/identity-ok', 'shop/identity-ok']) assert.deepEqual([FIXTURE[id].code, FIXTURE[id].overall], [0, 'VERIFIED'], id);
    assert.deepEqual([FIXTURE['product/wall'].code, FIXTURE['product/identity-mismatch'].code, FIXTURE['product/usage-error'].code], [76, 79, 2]);
});

test('WITHOUT the option each command does what it did when the option was added (the product command with the picker\'s lookups since, see the header): the exit code, the result, stderr and every request that left, in every scenario', async () => {
    const now = await recordAll();
    for (const [id, want] of Object.entries(FIXTURE)) {
        const got = now[id];
        assert.ok(got !== undefined, `${id} ran`);
        assert.equal(got.code, want.code, `${id}: exit code`);
        assert.equal(got.overall, want.overall, `${id}: overall verdict`);
        assert.equal(got.requests, want.requests, `${id}: number of requests`);
        assert.equal(got.sent, want.sent, `${id}: the requests that left (method, URL, headers, body, order)`);
        assert.equal(got.out, want.out, `${id}: stdout (the result)`);
        assert.equal(got.err, want.err, `${id}: stderr`);
    }
});

test('the digests are not vacuous: the same runs WITH the option are different runs (a digest that cannot tell them apart would prove nothing)', async () => {
    const withPause = await recordAll(['product/ok', 'live/ok', 'shop/ok', 'product/preview', 'product/refuse'], ['--pause-after-create']);
    for (const [id, got] of Object.entries(withPause)) {
        assert.notEqual(got.out, FIXTURE[id].out, `${id}: the result differs`);
        assert.notEqual(got.err, FIXTURE[id].err, `${id}: stderr differs`);
    }
    for (const id of ['product/ok', 'live/ok', 'shop/ok']) {
        assert.notEqual(withPause[id].sent, FIXTURE[id].sent, `${id}: with the option a second request leaves`);
        assert.equal(withPause[id].requests, FIXTURE[id].requests + 2, `${id}: the pause and its read are two requests more`);
    }
    assert.equal(withPause['product/preview'].sent, FIXTURE['product/preview'].sent, 'a preview sends the same requests either way: only its words differ');
    assert.equal(withPause['product/refuse'].sent, FIXTURE['product/refuse'].sent, 'a refused create: no pause, the same requests');
});
