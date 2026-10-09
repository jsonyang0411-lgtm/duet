import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MODES, SCENARIOS, outDigestOf, recordAll } from './qianchuan-overall-upgrade-differential.mjs';

// THE DIFFERENTIAL of the 乘方 work on the plan writes: for every plan that is NOT a 乘方 plan — one whose detail says nothing about the scene, or says 全域 (adlabScene 0) —
// `qianchuan plan-switch`, `plan-budget`, `plan-roi`, `plan-delete` and `plan-rename` are what they were at main 6f9a35c, before the work: every request that left (method, URL with its
// query, headers, body, order), the result printed on stdout and the words on stderr are byte-identical, in every scenario. 184 runs against the fake platform: a preview, a verified run,
// two plans and ten, each of the 21 ways the platform can answer a write, each block (a lock, a deleted plan, a plan of the wrong kind, a state the tool cannot classify), the approved
// baseline kept and drifted, the identity check matching and not, the pre-check of a start, a usage error.
// The digests in test/qianchuan-overall-upgrade-differential.fixture.json were recorded from the source tree of main 6f9a35c with these tests' helpers (the header of
// qianchuan-overall-upgrade-differential.mjs says how; main aa4836c records the same bytes). The clock and the random draw of the request signatures are fixed while a scenario runs, so the bytes are
// the same on every run. TWO normalisations, both for a sentence that was false (see the harness header): the evidence block of a plan-rename result is digested as a marker (its grade and words were corrected
// on 2026-10-10), and the one text `evidence.basis` of a plan-budget result is (it called the component OverallEditBudget's save request unread; corrected on 2026-10-10 — the 34 plan-budget entries that print
// a basis were recorded again from main 6f9a35c with it: only their outDigest moved, every request, stderr, exit code and verdict is the one first recorded).
// Every id, name and number here is made up.

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./qianchuan-overall-upgrade-differential.fixture.json', import.meta.url), 'utf8'));

test('the fixture and the scenarios are the same set, and they cover each command, each way the platform can answer, each block and the identity check', () => {
    assert.deepEqual(Object.keys(SCENARIOS).sort(), Object.keys(FIXTURE).sort());
    assert.ok(Object.keys(SCENARIOS).length >= 180);
    assert.equal(MODES.length, 21);
    for (const command of ['switch', 'budget', 'roi', 'delete']) {
        for (const mode of MODES) assert.ok(`${command}/mode/${mode}` in FIXTURE, `${command}/mode/${mode}`);
    }
    for (const mode of ['ok', 'refuse', 'lost', 'empty', 'wall', 'login', 'ignored', 'sideeffect']) assert.ok(`rename/mode/${mode}` in FIXTURE);
    // the runs that were good ones when they were recorded, and the ones that sent nothing
    for (const id of ['switch/off', 'switch/on', 'switch/off-ten', 'budget/ok', 'budget/ten', 'roi/ok', 'roi/items', 'delete/ok', 'delete/ten', 'rename/ok', 'switch/uni-off', 'budget/uni', 'roi/uni', 'delete/uni', 'rename/uni']) {
        assert.deepEqual([FIXTURE[id].code, FIXTURE[id].overall, FIXTURE[id].writes], [0, 'VERIFIED', 1], `${id}: the recorded run was a good one with one write`);
    }
    for (const id of ['switch/off-preview', 'budget/preview', 'roi/preview', 'delete/preview', 'rename/preview', 'switch/uni-off-preview', 'budget/uni-preview', 'roi/uni-preview', 'delete/uni-preview']) {
        assert.deepEqual([FIXTURE[id].overall, FIXTURE[id].writes], ['PREVIEW_ONLY', 0], `${id}: a preview writes nothing`);
    }
    for (const id of ['switch/locked', 'switch/deleted', 'switch/frozen', 'budget/total-mode', 'budget/locked', 'roi/nobid', 'roi/no-goal', 'roi/locked', 'roi/live-no-items', 'delete/live', 'rename/live']) {
        assert.deepEqual([FIXTURE[id].overall, FIXTURE[id].writes], ['FAILED', 0], `${id}: a block sends nothing`);
    }
    for (const id of ['switch/identity-other', 'budget/identity-other', 'roi/identity-other', 'delete/identity-other']) assert.deepEqual([FIXTURE[id].code, FIXTURE[id].requests], [79, 1], `${id}: another login stops at the identity request`);
    assert.deepEqual([FIXTURE['switch/on-precheck-wall'].code, FIXTURE['switch/mode/wall'].code, FIXTURE['switch/mode/login'].code], [76, 76, 77]);
});

test('for plans that are not 乘方 plans every command sends and prints exactly what it sent and printed at main 6f9a35c — in every scenario: requests, stdout, stderr, exit code, verdict', async () => {
    const now = await recordAll();
    const different = [];
    for (const [id, want] of Object.entries(FIXTURE)) {
        const got = now[id];
        assert.ok(got !== undefined, `${id} ran`);
        const parts = ['code', 'overall', 'requests', 'writes', 'requestsDigest', 'outDigest', 'errDigest'].filter((k) => got[k] !== want[k]);
        if (parts.length) different.push(`${id}: ${parts.join(', ')}`);
    }
    assert.deepEqual(different, []);
});

test('the digests are not vacuous: they tell different plans, directions, counts and answers apart, and one changed byte', async () => {
    const digests = (key) => Object.values(FIXTURE).map((r) => r[key]);
    assert.ok(new Set(digests('requestsDigest')).size >= 40, 'many different request sequences (the write modes differ in the answer, not in what is asked)');
    assert.ok(new Set(digests('outDigest')).size >= 150, 'many different results');
    assert.ok(new Set(digests('errDigest')).size >= 50, 'many different things said on stderr');
    assert.notEqual(FIXTURE['switch/off'].requestsDigest, FIXTURE['switch/on'].requestsDigest);
    assert.notEqual(FIXTURE['switch/off'].requestsDigest, FIXTURE['switch/off-two'].requestsDigest, 'one plan is the row switch\'s body, two the batch bar\'s');
    assert.notEqual(FIXTURE['budget/ok'].requestsDigest, FIXTURE['budget/two'].requestsDigest);
    assert.notEqual(FIXTURE['roi/ok'].requestsDigest, FIXTURE['roi/items'].requestsDigest, 'the cost items are in the body');
    assert.notEqual(FIXTURE['delete/ok'].requestsDigest, FIXTURE['switch/off'].requestsDigest, 'optType 3 is not optType 2');
    assert.equal(FIXTURE['switch/off'].requestsDigest !== FIXTURE['switch/uni-off'].requestsDigest, false, 'a detail that says scene 0 gives the same requests as one that says nothing');
    assert.equal(FIXTURE['budget/ok'].requestsDigest, FIXTURE['budget/uni'].requestsDigest);
    assert.equal(FIXTURE['roi/ok'].requestsDigest, FIXTURE['roi/uni'].requestsDigest);
    assert.equal(FIXTURE['delete/ok'].requestsDigest, FIXTURE['delete/uni'].requestsDigest);
    // a recorded run really is sensitive to a changed byte of what was sent (the digest is over the exact request list)
    const base = (await recordAll(['budget/ok']))['budget/ok'];
    assert.equal(base.requestsDigest, FIXTURE['budget/ok'].requestsDigest);
    const other = (await recordAll(['budget/decimals']))['budget/decimals'];
    assert.notEqual(other.requestsDigest, base.requestsDigest);
});

test('the two normalisations: the evidence block of a plan-rename result, and the words of the evidence basis of a plan-budget result, are replaced by a marker before they are digested — a changed block (or basis) gives the same digest; a changed other field, a block that is gone, or another command\'s changed block does not', () => {
    const base = { overall: 'VERIFIED', evidence: { grade: 'B', basis: 'x' }, items: [1], requested: [{ id: 'a' }] };
    const d = (command, result) => outDigestOf(command, `${JSON.stringify(result, null, 2)}\n`);
    // plan-rename: the whole evidence block
    assert.equal(d('plan-rename', base), d('plan-rename', { ...base, evidence: { grade: 'C', basis: 'something else', callSiteInStore: false } }));
    assert.notEqual(d('plan-rename', base), d('plan-rename', { ...base, items: [2] }), 'any other field is held');
    assert.notEqual(d('plan-rename', base), d('plan-rename', { ...base, requested: [{ id: 'b' }] }));
    assert.notEqual(d('plan-rename', base), d('plan-rename', { ...base, evidence: null }), 'an evidence block that is gone is a difference');
    const { evidence, ...without } = base;
    assert.notEqual(d('plan-rename', base), d('plan-rename', without), 'so is one that was never there');
    assert.notEqual(d('plan-rename', { ...base, evidence: null }), d('plan-rename', without), 'null and absent differ');
    // plan-budget: only the words of the basis; the grade and every other field of the block, and everything else, are held
    assert.equal(d('plan-budget', base), d('plan-budget', { ...base, evidence: { grade: 'B', basis: 'other words' } }), 'a changed basis gives the same digest');
    assert.notEqual(d('plan-budget', base), d('plan-budget', { ...base, evidence: { grade: 'C', basis: 'x' } }), 'a changed grade is held');
    assert.notEqual(d('plan-budget', base), d('plan-budget', { ...base, evidence: { grade: 'B', basis: 'x', seenOnTheWire: true } }), 'another key of the block is held');
    assert.notEqual(d('plan-budget', base), d('plan-budget', { ...base, items: [2] }), 'any other field is held');
    assert.notEqual(d('plan-budget', base), d('plan-budget', { ...base, evidence: null }), 'a block that is gone is a difference');
    assert.notEqual(d('plan-budget', base), d('plan-budget', { ...base, evidence: { grade: 'B', basis: 7 } }), 'a basis that is not text is a difference (it is not the sentence that was corrected)');
    assert.equal(d('plan-budget', { ...base, evidence: null }), outDigestOf('plan-budget', `${JSON.stringify({ ...base, evidence: null }, null, 2)}\n`), 'a result without a text basis is digested as the bytes it is');
    for (const command of ['plan-switch', 'plan-roi', 'plan-delete']) {
        assert.notEqual(d(command, base), d(command, { ...base, evidence: { grade: 'B', basis: 'other words' } }), `${command}: its evidence block is held byte for byte, basis included`);
        assert.notEqual(d(command, base), d(command, { ...base, evidence: { grade: 'C' } }), `${command}: so is its grade`);
    }
    assert.equal(outDigestOf('plan-rename', 'no json here'), outDigestOf('plan-budget', 'no json here'), 'a usage error prints no result: the bytes are digested as they are');
});

