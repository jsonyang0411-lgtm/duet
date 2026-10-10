import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    BATCH_MODES, FORM_COMMANDS, FORM_MODES, KNOWN_MOVES, REFUSAL_LABELS, SCENARIOS, SCENE_LABELS, recordAll,
} from './qianchuan-edit-overall-differential.mjs';

// THE DIFFERENTIAL of the 乘方 EDIT work: for every plan that is NOT a 乘方 plan — a 全域 plan (adlabScene 0), one whose detail says no scene, one that says a scene the tool does not know — the six
// form-level edit commands (`plan-edit-detail`, `plan-edit-qcpx`, `plan-edit-form-aigc`, `plan-edit-start`, `plan-edit-products`, `plan-edit-schedule`) are what they were at main e26b090, before the
// work: every request that left (method, URL with its query, headers, body, order), the result printed on stdout, the words on stderr, the exit code, the number of transports made and closed and
// the waits the run asked for are byte-identical, in every one of the scenarios — a preview, a verified run, each of the 17 ways the whole-form platform can answer the update and the 21 ways the
// batch platform can answer its write, each of the 53 refusals of the form (in a run, and for the detail as the state it describes), a plan that moves between the read and the send, an excluded
// material added meanwhile, a wall or a login during the read-back, the identity check matching and not, the approved baseline kept and drifted, a plan already at the value, an account outside the
// uni-creation app, a usage error before anything is opened.
//
// HOW THE FIXTURE WAS RECORDED (test/qianchuan-edit-overall-differential.fixture.json): the source tree of main e26b090 was exported into a scratch directory (`git archive e26b090 | tar -x`), the
// harness test/qianchuan-edit-overall-differential.mjs was copied into that tree's test/ (it imports only helpers and commands that tree has: the helpers are the ones of e26b090, unchanged by the
// work), and
//   node --import ./test/hermetic.mjs test/qianchuan-edit-overall-differential.mjs > test/qianchuan-edit-overall-differential.fixture.json
// was run there (twice: the two outputs are byte-identical). The clock and the random draw of the request signatures are fixed while a scenario runs, and the commands run on the helpers' pinned
// clock, so the bytes are the same on every run. Nineteen scenarios moved on purpose (KNOWN_MOVES, each with a line that says why): the test holds that exactly the listed fields differ in them and no other,
// and that every other scenario differs in none. Every id, name and number here is made up.

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./qianchuan-edit-overall-differential.fixture.json', import.meta.url), 'utf8'));
const FIELDS = ['code', 'overall', 'requests', 'writes', 'made', 'closed', 'waits', 'requestsDigest', 'outDigest', 'errDigest'];

test('the fixture and the scenarios are the same set, and they cover each command, each way the platform can answer, each refusal, the identity check and the usage errors', () => {
    assert.deepEqual(Object.keys(SCENARIOS).sort(), Object.keys(FIXTURE).sort());
    assert.ok(Object.keys(SCENARIOS).length >= 700, `${Object.keys(SCENARIOS).length} scenarios`);
    assert.deepEqual(FORM_COMMANDS, ['qcpx', 'aigc', 'start', 'products']);
    assert.equal(FORM_MODES.length, 17);
    assert.equal(BATCH_MODES.length, 21);
    assert.equal(REFUSAL_LABELS.length, 53);
    assert.deepEqual(SCENE_LABELS, ['two', 'absent', 'text', 'negative', 'no-auto-manage']);
    for (const command of FORM_COMMANDS) {
        for (const mode of FORM_MODES) assert.ok(`${command}/mode/${mode}` in FIXTURE, `${command}/mode/${mode}`);
        for (const label of REFUSAL_LABELS) assert.ok(`${command}/refusal/${label}` in FIXTURE, `${command}/refusal/${label}`);
        for (const rest of ['preview', 'ok', 'noop', 'from-ok', 'from-drift', 'identity-match', 'identity-other', 'moved/budget', 'moved/lock', 'blocks-added/video', 'readback/wall', 'usage/none', 'usage/http', 'unknown-plan', 'outside-uni-creation']) {
            assert.ok(`${command}/${rest}` in FIXTURE, `${command}/${rest}`);
        }
    }
    for (const label of REFUSAL_LABELS) {
        assert.ok(`qcpx/preview-refusal/${label}` in FIXTURE, `qcpx/preview-refusal/${label}`);
        assert.ok(`detail/state/${label}` in FIXTURE, `detail/state/${label}`);
    }
    for (const label of SCENE_LABELS) {
        assert.ok(`detail/scene/${label}` in FIXTURE, `detail/scene/${label}`);
        for (const command of FORM_COMMANDS) assert.ok(`${command}/scene/${label}` in FIXTURE && `${command}/scene-preview/${label}` in FIXTURE, `${command} scene ${label}`);
    }
    for (const mode of BATCH_MODES) {
        assert.ok(`schedule/mode/${mode}` in FIXTURE, `schedule/mode/${mode}`);
        assert.ok(`schedule/mode-two/${mode}` in FIXTURE, `schedule/mode-two/${mode}`);
    }
    // the runs that were good ones when they were recorded, and the ones that sent nothing
    for (const id of ['qcpx/ok', 'aigc/ok', 'start/ok', 'products/ok', 'qcpx/on', 'aigc/on', 'start/back', 'products/remove', 'products/to', 'schedule/ok', 'schedule/two', 'schedule/ten', 'schedule/long-term', 'schedule/back-to-date']) {
        assert.deepEqual([FIXTURE[id].code, FIXTURE[id].overall, FIXTURE[id].writes], [0, 'VERIFIED', 1], `${id}: the recorded run was a good one with one write`);
    }
    for (const id of ['qcpx/preview', 'aigc/preview', 'start/preview', 'products/preview', 'schedule/preview', 'schedule/preview-two', 'products/remove-preview', 'products/to-preview', 'products/brother-preview']) {
        assert.deepEqual([FIXTURE[id].overall, FIXTURE[id].writes], ['PREVIEW_ONLY', 0], `${id}: a preview writes nothing`);
    }
    for (const id of ['qcpx/noop', 'aigc/noop', 'start/noop', 'products/noop', 'schedule/same-date']) {
        assert.deepEqual([FIXTURE[id].overall, FIXTURE[id].writes], ['NO_CHANGE', 0], `${id}: a plan already at the value is not written`);
    }
    // every refusal of the form sends no write, in a run
    for (const command of FORM_COMMANDS) {
        for (const label of REFUSAL_LABELS) assert.equal(FIXTURE[`${command}/refusal/${label}`].writes, 0, `${command}/refusal/${label}: nothing written`);
    }
    // a plan whose detail places it nowhere (no scene, 2, -1) is written through the 全域 form by the four whole-form commands, as it was; a scene that is a text, or no autoManageCmd, is a SCHEMA_MISMATCH
    for (const command of FORM_COMMANDS) {
        for (const label of ['two', 'absent', 'negative']) assert.deepEqual([FIXTURE[`${command}/scene/${label}`].code, FIXTURE[`${command}/scene/${label}`].overall, FIXTURE[`${command}/scene/${label}`].writes], [0, 'VERIFIED', 1], `${command}/scene/${label}`);
        for (const label of ['text', 'no-auto-manage']) assert.deepEqual([FIXTURE[`${command}/scene/${label}`].code, FIXTURE[`${command}/scene/${label}`].writes], [1, 0], `${command}/scene/${label}`);
    }
    for (const id of ['qcpx/identity-other', 'aigc/identity-other', 'start/identity-other', 'products/identity-other', 'schedule/identity-other']) {
        assert.deepEqual([FIXTURE[id].code, FIXTURE[id].requests, FIXTURE[id].writes], [79, 1, 0], `${id}: another login stops at the identity request`);
    }
    for (const command of FORM_COMMANDS) {
        assert.deepEqual([FIXTURE[`${command}/mode/wall`].code, FIXTURE[`${command}/mode/login`].code], [76, 77], `${command}: a wall is exit 76, a lost login exit 77`);
        assert.deepEqual([FIXTURE[`${command}/mode/ok`].code, FIXTURE[`${command}/mode/ok`].writes], [0, 1], `${command}: the ok mode is the good run`);
    }
    assert.deepEqual([FIXTURE['schedule/mode/wall'].code, FIXTURE['schedule/mode/login'].code], [76, 77]);
    // the usage errors open nothing
    for (const command of FORM_COMMANDS) {
        for (const rest of ['usage/none', 'usage/bad-id', 'usage/two-ids', 'usage/agreement-and-flags', 'usage/http']) {
            assert.deepEqual([FIXTURE[`${command}/${rest}`].code, FIXTURE[`${command}/${rest}`].made, FIXTURE[`${command}/${rest}`].requests], [2, 0, 0], `${command}/${rest}: a usage error`);
        }
    }
    // a run that waits for the read-back (the keys the platform adds by itself appear late) asks for its waits; a recorded wait is not waited
    assert.ok(Object.values(FIXTURE).some((r) => r.waits.length > 0), 'some scenario waited for the read-back');
});

test('for plans that are not 乘方 plans every command sends and prints exactly what it sent and printed at main e26b090 — in every scenario: requests, stdout, stderr, exit code, verdict, transports, waits', async () => {
    const now = await recordAll();
    const different = [];
    for (const [id, want] of Object.entries(FIXTURE)) {
        if (Object.hasOwn(KNOWN_MOVES, id)) continue; // (below, with its own claim)
        const got = now[id];
        assert.ok(got !== undefined, `${id} ran`);
        const parts = FIELDS.filter((k) => JSON.stringify(got[k]) !== JSON.stringify(want[k]));
        if (parts.length) different.push(`${id}: ${parts.join(', ')}`);
    }
    assert.deepEqual(different, []);
});

test('the scenarios that moved on purpose moved in exactly the fields listed and in no other: a pair list given to a 全域 plan is a usage error once its detail is read; a plan whose detail names scene 2 or -1 is refused before any write', async () => {
    const SCENE_IDS = ['qcpx', 'aigc', 'start', 'products'].flatMap((c) => ['scene', 'scene-preview'].flatMap((k) => ['two', 'negative'].map((l) => `${c}/${k}/${l}`)));
    assert.deepEqual(Object.keys(KNOWN_MOVES).sort(), ['detail/scene/negative', 'detail/scene/two', 'products/usage/pair-form-to', ...SCENE_IDS].sort());
    const now = await recordAll(Object.keys(KNOWN_MOVES), { withRuns: true });
    for (const [id, { fields, why }] of Object.entries(KNOWN_MOVES)) {
        const { record, run } = now[id];
        assert.ok(why.length > 40, `${id}: a line that says why`);
        const moved = FIELDS.filter((k) => JSON.stringify(record[k]) !== JSON.stringify(FIXTURE[id][k])).sort();
        assert.deepEqual(moved, [...fields], `${id}: the fields that moved`);
        assert.equal(record.requests, run.factory.sent.length);
    }
    // a pair list given to a 全域 plan: what it was, a usage error before any transport (exit 2, nothing made, nothing sent); what it is, the same exit code and verdict after the plan's detail was read
    const pairs = 'products/usage/pair-form-to';
    assert.deepEqual([FIXTURE[pairs].code, FIXTURE[pairs].overall, FIXTURE[pairs].made, FIXTURE[pairs].requests, FIXTURE[pairs].writes], [2, null, 0, 0, 0]);
    assert.deepEqual([now[pairs].record.code, now[pairs].record.overall, now[pairs].record.made, now[pairs].record.closed, now[pairs].record.writes], [2, null, 1, 1, 0]);
    assert.match(now[pairs].run.err, /is for 乘方 plans/);
    assert.ok(now[pairs].run.factory.sent.every((s) => s.method === 'GET'), 'only reads were made');
    // a plan whose detail names scene 2 or -1: written through the 全域 form before (one update, VERIFIED), refused now (FAILED, notSent, exit 1, nothing written); the preview blocked, exit 0
    for (const command of ['qcpx', 'aigc', 'start', 'products']) {
        for (const label of ['two', 'negative']) {
            const run = `${command}/scene/${label}`;
            assert.deepEqual([FIXTURE[run].code, FIXTURE[run].overall, FIXTURE[run].writes], [0, 'VERIFIED', 1], `${run}: it was written`);
            assert.deepEqual([now[run].record.code, now[run].record.overall, now[run].record.writes], [1, 'FAILED', 0], `${run}: it is refused`);
            assert.match(now[run].run.out, /autoManageCmd\.adlabScene is (2|-1)/, `${run}: the key and the number`);
            const preview = `${command}/scene-preview/${label}`;
            assert.deepEqual([now[preview].record.code, now[preview].record.writes], [0, 0], `${preview}: a preview writes nothing`);
        }
    }
    // the scenarios without a scene key, with a text or without autoManageCmd are NOT moves: byte-identical (the comparison above holds them)
    for (const command of ['qcpx', 'aigc', 'start', 'products']) {
        for (const label of ['absent', 'text', 'no-auto-manage']) assert.equal(Object.hasOwn(KNOWN_MOVES, `${command}/scene/${label}`), false);
    }
    assert.deepEqual([FIXTURE['qcpx/scene/absent'].overall, FIXTURE['qcpx/scene/absent'].writes], ['VERIFIED', 1], 'a plan with no scene key is still written, as before');
});

test('the digests are not vacuous: they tell different plans, commands, directions, counts and answers apart, and one changed byte', async () => {
    const digests = (key) => Object.values(FIXTURE).map((r) => r[key]);
    assert.ok(new Set(digests('requestsDigest')).size >= 60, 'many different request sequences (the write modes differ in the answer, not in what is asked)');
    assert.ok(new Set(digests('outDigest')).size >= 500, 'many different results');
    assert.ok(new Set(digests('errDigest')).size >= 120, 'many different things said on stderr');
    assert.notEqual(FIXTURE['qcpx/ok'].requestsDigest, FIXTURE['aigc/ok'].requestsDigest, 'the two switches send different bodies');
    assert.notEqual(FIXTURE['products/ok'].requestsDigest, FIXTURE['start/ok'].requestsDigest);
    assert.notEqual(FIXTURE['schedule/ok'].requestsDigest, FIXTURE['schedule/two'].requestsDigest, 'one plan or two in the batch');
    assert.notEqual(FIXTURE['schedule/ok'].requestsDigest, FIXTURE['schedule/long-term'].requestsDigest, 'a date or long-term');
    assert.notEqual(FIXTURE['products/remove'].requestsDigest, FIXTURE['products/ok'].requestsDigest, 'an add and a remove');
    assert.notEqual(FIXTURE['qcpx/preview'].outDigest, FIXTURE['qcpx/ok'].outDigest);
    assert.equal(FIXTURE['qcpx/mode/ok'].requestsDigest, FIXTURE['qcpx/ok'].requestsDigest, 'the ok mode is the plain run');
    assert.notEqual(FIXTURE['qcpx/mode/nodata'].outDigest, FIXTURE['qcpx/ok'].outDigest, 'an answer without data is told apart from an answer with it (the requests are the same: the modes differ in the answer)');
    assert.notEqual(FIXTURE['qcpx/mode/refuse'].outDigest, FIXTURE['qcpx/mode/stranger'].outDigest);
    // a recorded run really is sensitive to a changed byte of what was sent (the digest is over the exact request list)
    const base = (await recordAll(['qcpx/ok']))['qcpx/ok'];
    assert.equal(base.requestsDigest, FIXTURE['qcpx/ok'].requestsDigest);
    const other = (await recordAll(['aigc/ok']))['aigc/ok'];
    assert.notEqual(other.requestsDigest, base.requestsDigest);
    const sched = (await recordAll(['schedule/ok', 'schedule/same-date']));
    assert.equal(sched['schedule/ok'].requestsDigest, FIXTURE['schedule/ok'].requestsDigest);
    assert.notEqual(sched['schedule/same-date'].requestsDigest, sched['schedule/ok'].requestsDigest);
});

test('the harness says what it holds: the header names the base commit, the one known move, and that nothing else is set aside', () => {
    const head = fs.readFileSync(new URL('./qianchuan-edit-overall-differential.mjs', import.meta.url), 'utf8').split('\n').slice(0, 30).join('\n').replace(/\n\/\/\s*/g, ' ');
    assert.ok(head.includes('as they were at main e26b090'), 'the base commit');
    assert.ok(head.includes('NOTHING is set aside'), 'nothing is set aside');
    assert.ok(head.includes('The scenarios that moved on purpose are listed in KNOWN_MOVES below, each with the fields that moved and a line that says why'), 'the known moves');
    // and the test file says the same (a changed number of known moves would need both to change)
    assert.equal(Object.keys(KNOWN_MOVES).length, 19);
});
