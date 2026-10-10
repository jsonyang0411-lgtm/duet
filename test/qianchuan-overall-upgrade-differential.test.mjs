import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    MODES, SCENARIOS, SET_ASIDE, outDigestOf, recordAll, setAside,
} from './qianchuan-overall-upgrade-differential.mjs';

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
// A SECOND SET of 195 scenarios (ids `overall-react/…`, `overall-vue/…`) holds the same commands against 乘方 plans (adlabScene 1), recorded from main da27c70 — BEFORE plan-switch, plan-budget, plan-roi
// and plan-delete decided the table by the page's SEVEN redirect tests (the six whitelist flags and the A/B variable qianchuan-chengfang-education-survey on version 1, from user/info): on an account where one of the six
// flags is true nothing moved, request for request (the table is decided by the flag, user/info is not asked); on an account whose six flags are false or absent the Vue bodies are the same and the run reads
// user/info once more. The harness header says what is normalised — among it, in the second set, the two sentences of what has been run for real on a 乘方 plan that the real 乘方 creates of 2026-10-10
// (docs/VALIDATION.md sections 49 and 51) changed (plan-switch's and plan-delete's): they are set aside, the old words and the new alike (da27c70's, the ones after the first real create and the ones after the second), so that nothing
// else of those runs can hide behind them. Every id, name and number here is made up.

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
        if (SCENARIOS[id].group !== null) continue; // (the second set, below, has its own claim and its own base)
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


// ---- the second set: 乘方 plans ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------

const SECOND = Object.keys(SCENARIOS).filter((id) => SCENARIOS[id].group !== null);
const FIELDS = ['code', 'overall', 'requests', 'writes', 'requestsDigest', 'outDigest', 'errDigest'];

test('the second set is what the header says: 乘方 plans, each of the six flags with every command, the live flag with every count, guard and way the platform can answer, and the Vue table with six flags false', () => {
    assert.equal(SECOND.length, 195);
    assert.deepEqual(SECOND.filter((id) => id.startsWith('overall-react/')).length + SECOND.filter((id) => id.startsWith('overall-vue/')).length, 195);
    for (const flag of ['pmc_overall_list_v2', 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live']) {
        for (const command of ['switch', 'delete', 'budget', 'roi']) assert.ok(`overall-react/${flag}/${command}` in FIXTURE, `${flag} ${command}`);
    }
    for (const command of ['switch', 'budget', 'roi', 'delete']) {
        for (const mode of MODES) assert.ok(`overall-react/list/${command}-mode/${mode}` in FIXTURE, `${command} ${mode}`);
    }
    for (const mode of ['refuse', 'lost', 'empty', 'wall', 'login', 'ignored', 'sideeffect']) {
        for (const command of ['switch', 'budget', 'roi', 'delete']) assert.ok(`overall-vue/${command}-mode/${mode}` in FIXTURE, `vue ${command} ${mode}`);
    }
    // what the recorded runs were: good ones with one write, previews with none, blocks, the refusal of a mixed run under the React table, another login
    for (const id of ['overall-react/list/switch-off', 'overall-react/list/switch-off-two', 'overall-react/list/switch-off-ten', 'overall-react/list/budget-ok', 'overall-react/list/budget-ten', 'overall-react/list/roi-ok',
        'overall-react/list/delete-ok', 'overall-react/list/delete-ten', 'overall-react/isHitPreventAccountStop/switch', 'overall-react/create_ad_migrate_product/roi', 'overall-vue/switch-off-two', 'overall-vue/budget-two', 'overall-vue/roi-ok', 'overall-vue/delete-two']) {
        assert.deepEqual([FIXTURE[id].code, FIXTURE[id].overall, FIXTURE[id].writes], [0, 'VERIFIED', 1], `${id}: the recorded run was a good one with one write`);
    }
    for (const id of ['overall-react/list/switch-off-preview', 'overall-react/list/budget-preview', 'overall-react/list/roi-preview', 'overall-react/list/delete-preview', 'overall-vue/budget-preview', 'overall-vue/roi-preview']) {
        assert.deepEqual([FIXTURE[id].overall, FIXTURE[id].writes], ['PREVIEW_ONLY', 0], `${id}: a preview writes nothing`);
    }
    for (const id of ['overall-react/list/switch-mixed', 'overall-react/list/budget-mixed', 'overall-react/list/delete-mixed']) {
        assert.deepEqual([FIXTURE[id].code, FIXTURE[id].writes], [2, 0], `${id}: a mixed run is refused under the React table, nothing sent`);
    }
    for (const id of ['overall-vue/switch-mixed', 'overall-vue/budget-mixed', 'overall-vue/delete-mixed']) assert.deepEqual([FIXTURE[id].code, FIXTURE[id].overall, FIXTURE[id].writes], [0, 'VERIFIED', 1], `${id}: under the Vue table it is one request, as always`);
    for (const id of ['overall-react/list/switch-identity-other']) assert.deepEqual([FIXTURE[id].code, FIXTURE[id].requests], [79, 1], `${id}: another login stops at the identity request`);
    for (const id of ['overall-react/list/switch-locked', 'overall-react/list/budget-locked', 'overall-react/list/roi-no-goal', 'overall-react/list/roi-locked', 'overall-react/list/roi-no-items']) assert.deepEqual([FIXTURE[id].overall, FIXTURE[id].writes], ['FAILED', 0], `${id}: a block sends nothing`);
    // user/info: only the identity check reads it at da27c70 (one read), a run with a flag true never did; the Vue runs read none
    for (const id of SECOND) {
        const identity = /identity/.test(id) ? 1 : 0;
        assert.equal(FIXTURE[id].userInfoReads, identity, `${id}: user/info reads at da27c70`);
    }
    assert.deepEqual([FIXTURE['overall-react/list/switch-mixed'].requests, FIXTURE['overall-vue/switch-mixed'].requests], [3, 6], 'the React table refuses after the reads, the Vue table sends one request');
});

test('for 乘方 plans on an account where one of the six flags is true, every command sends and prints exactly what it sent and printed at main da27c70 — request for request (user/info is not asked: a flag decides) — and on an account whose six flags are false or absent it sends the same requests but reads user/info ONCE more', async () => {
    const now = await recordAll(null, { prefix: 'overall-' });
    const different = [];
    for (const id of SECOND) {
        const want = FIXTURE[id];
        const got = now[id];
        const parts = FIELDS.filter((k) => got[k] !== want[k]);
        const more = SCENARIOS[id].group === 'vue' ? 1 : 0;
        if (got.userInfoReads !== want.userInfoReads + more) parts.push(`userInfoReads ${want.userInfoReads} → ${got.userInfoReads} (expected +${more})`);
        if (parts.length) different.push(`${id}: ${parts.join(', ')}`);
    }
    assert.deepEqual(different, []);
});

test('the second set is not vacuous: the two tables, the counts, the commands and the answers have their own digests, and a changed byte is seen', async () => {
    const digests = (key) => SECOND.map((id) => FIXTURE[id][key]);
    assert.ok(new Set(digests('requestsDigest')).size >= 30, 'many different request sequences (the write modes differ in the answer, not in what is asked)');
    assert.ok(new Set(digests('outDigest')).size >= 150, 'many different results');
    assert.ok(new Set(digests('errDigest')).size >= 100, 'many different things said on stderr');
    assert.notEqual(FIXTURE['overall-react/list/switch-off-two'].requestsDigest, FIXTURE['overall-vue/switch-off-two'].requestsDigest, 'the React batch body is not the Vue one');
    assert.notEqual(FIXTURE['overall-react/list/budget-ok'].requestsDigest, FIXTURE['overall-vue/budget-ok'].requestsDigest, 'no AdsData under the React table');
    assert.notEqual(FIXTURE['overall-react/list/roi-ok'].requestsDigest, FIXTURE['overall-vue/roi-ok'].requestsDigest, 'ID first under the React table');
    assert.notEqual(FIXTURE['overall-react/list/delete-two'].requestsDigest, FIXTURE['overall-vue/delete-two'].requestsDigest);
    assert.equal(FIXTURE['overall-react/list/switch-off'].requestsDigest !== FIXTURE['overall-vue/switch-off'].requestsDigest, false, 'one plan is the same body in both tables (the Vue run\'s extra read is left out of its digest)');
    // each of the six flags gives the same requests as the live flag for the same input, and a different one from a 全域 plan\'s run
    assert.equal(FIXTURE['overall-react/isHitOverallProductView/switch'].requestsDigest, FIXTURE['overall-react/pmc_overall_list_v2/switch'].requestsDigest);
    assert.notEqual(FIXTURE['overall-react/list/switch-off-two'].requestsDigest, FIXTURE['switch/uni-off-two'].requestsDigest, 'a 乘方 run reads the whitelist and a 全域 run does not');
    const base = (await recordAll(['overall-react/list/budget-ok']))['overall-react/list/budget-ok'];
    assert.equal(base.requestsDigest, FIXTURE['overall-react/list/budget-ok'].requestsDigest);
    const other = (await recordAll(['overall-react/list/budget-two']))['overall-react/list/budget-two'];
    assert.notEqual(other.requestsDigest, base.requestsDigest);
});

test('the normalisation of the second set: the two keys the overallTable block gained are taken out — and for the Vue group its reason and the count of platform requests — nothing else; a usage error prints no result', () => {
    const base = { overall: 'VERIFIED', items: [1], overallTable: { table: 'react', via: ['pmc_overall_list_v2'], plans: ['1'], why: 'x' }, transport: { kind: 'page', platformRequests: 4 } };
    const d = (group, result) => outDigestOf('plan-roi', `${JSON.stringify(result, null, 2)}\n`, group);
    const withNew = { ...base, overallTable: { ...base.overallTable, decidedBy: 'pmc_overall_list_v2', abVariable: null } };
    assert.equal(d('react', base), d('react', withNew), 'the two new keys are not part of the digest');
    assert.equal(d('vue', base), d('vue', withNew));
    assert.notEqual(d('react', base), d('react', { ...base, overallTable: { ...base.overallTable, table: 'vue' } }), 'any other key of the block is held');
    assert.notEqual(d('react', base), d('react', { ...base, items: [2] }), 'so is any other field');
    assert.notEqual(d('react', base), d('react', { ...base, overallTable: { ...base.overallTable, why: 'y' } }), 'the reason is held for the React group');
    assert.notEqual(d('react', base), d('react', { ...base, transport: { kind: 'page', platformRequests: 5 } }), 'and so is the count of requests');
    assert.equal(d('vue', base), d('vue', { ...base, overallTable: { ...base.overallTable, why: 'y' }, transport: { kind: 'page', platformRequests: 5 } }), 'the Vue group sets the reason and the count aside');
    assert.notEqual(d('vue', base), d('vue', { ...base, overall: 'FAILED' }), 'and holds everything else');
    assert.notEqual(d('vue', base), d('vue', { ...base, transport: { kind: 'http', platformRequests: 4 } }), 'the transport block is held but for the count');
    assert.equal(outDigestOf('plan-roi', 'no json here', 'react'), outDigestOf('plan-roi', 'no json here', null), 'a usage error prints no result: the bytes are digested as they are');
    // a group of null digests the bytes as they are
    assert.notEqual(outDigestOf('plan-roi', `${JSON.stringify(withNew, null, 2)}\n`, null), outDigestOf('plan-roi', `${JSON.stringify(base, null, 2)}\n`, null));
});

test('the set-aside of the second set: the two sentences the real 乘方 creates changed (three versions of each: da27c70\'s, the ones after the first real create, the ones after the second) and the reason of the Vue branch are replaced by a marker — the old words and the new alike — and nothing else is; the first set\'s digests are of the bytes as they are', () => {
    assert.equal(SET_ASIDE.length, 8);
    const [twiceSwitch, onceSwitch, oldSwitch, twiceDelete, onceDelete, oldDelete, oldVueWhy, newVueWhy] = SET_ASIDE;
    assert.equal(oldVueWhy, 'pmc_overall_list_v2 is false or absent');
    assert.ok(newVueWhy.startsWith('none of the seven tests of the page\'s redirect is true: ') && newVueWhy.endsWith('create_ad_migrate_live is true'), 'the Vue branch\'s reason, as it says it now');
    assert.ok(twiceSwitch.startsWith('nothing in those runs — this command was left out on purpose') && onceSwitch.startsWith('nothing in those runs — this command was left out on purpose') && oldSwitch.startsWith('nothing — this command was left out on purpose'));
    assert.ok(twiceSwitch.includes('its --to off request for ONE plan was sent twice for a 乘方 plan later that day, each time by the pause after a 乘方 create (docs/VALIDATION.md section 49, 07:43-07:47, and section 51, 15:38-15:42: VERIFIED_SUCCESS both times, the plan read back off)'), 'the switch sentence as it says it now (sections 49 and 51)');
    assert.ok(onceSwitch.includes('its --to off request for ONE plan was sent once for a 乘方 plan later that day, by the pause after a 乘方 create (docs/VALIDATION.md section 49, 07:43-07:47: VERIFIED_SUCCESS, the plan read back off)'), 'the switch sentence after the first real create (80feaf4)');
    assert.ok(twiceDelete.includes('and later that day one plan on its own, twice (docs/VALIDATION.md sections 49 and 51: the plan a 乘方 create had made each time, VERIFIED_SUCCESS both times)'), 'the delete sentence as it says it now');
    assert.ok(onceDelete.includes('and later that day one plan on its own (docs/VALIDATION.md section 49: the plan a 乘方 create had made, VERIFIED_SUCCESS)'), 'the delete sentence after the first real create (80feaf4)');
    assert.ok(oldDelete.includes('a delete of one 乘方 plan, and of three to ten in one request, have not been run'));
    // the literals are applied one after the other: none may contain another, or the order would matter
    for (const a of SET_ASIDE) for (const b of SET_ASIDE) if (a !== b) assert.ok(!a.includes(b), `one literal contains another: ${b.slice(0, 40)}`);
    const around = (words) => `what has been run for real on a 乘方 plan (…): ${words}; no native UI request capture of it exists`;
    for (const words of SET_ASIDE) assert.equal(setAside(around(words)), around('<what has been run>'), 'each sentence is replaced');
    for (const [now, then] of [[twiceSwitch, oldSwitch], [onceSwitch, oldSwitch], [twiceSwitch, onceSwitch], [twiceDelete, oldDelete], [onceDelete, oldDelete], [twiceDelete, onceDelete]]) assert.equal(setAside(around(now)), setAside(around(then)), 'the old and the new words digest alike');
    assert.equal(setAside(around(newVueWhy)), setAside(around(oldVueWhy)), 'the Vue reason: the old and the new words digest alike');
    assert.notEqual(setAside(around(`${twiceSwitch} and more`)), setAside(around(twiceSwitch)), 'a word added after the sentence is held');
    assert.notEqual(setAside(around(twiceSwitch.replace('ONE plan', 'TWO plans'))), setAside(around(twiceSwitch)), 'a word changed inside the sentence is not set aside');
    assert.notEqual(setAside(around(twiceDelete.replace('twice', 'three times'))), setAside(around(twiceDelete)), 'a word changed inside the delete sentence is not set aside');
    assert.equal(setAside('nothing of it here'), 'nothing of it here');
    // a run of the first set is digested as it is: the sentences are not set aside there (a 全域 run does not print them)
    assert.notEqual(FIXTURE['switch/uni-off'].errDigest, undefined);
});

test('the harness header says that the eight set-aside literals are applied to BOTH groups of the second set (overall-react and overall-vue), not to the vue group alone', () => {
    const head = fs.readFileSync(new URL('./qianchuan-overall-upgrade-differential.mjs', import.meta.url), 'utf8').split('\n').slice(0, 45).join('\n').replace(/\n\/\/\s*/g, ' ');
    assert.ok(head.includes('SET_ASIDE holds eight literals and every one is applied to BOTH groups of the second set (overall-react and overall-vue)'), 'the header');
    assert.doesNotMatch(head, /the `overall-vue\/…` set also sets aside/);
    assert.equal(SET_ASIDE.length, 8);
    // what the extension for the second real create (docs/VALIDATION.md section 51) did to the fixture, as the header says it
    assert.ok(head.includes('after the second real create (docs/VALIDATION.md section 51) the words of that create were added to SET_ASIDE and no entry of the fixture was recorded again: none moved'), 'the header says that no entry moved');
});
