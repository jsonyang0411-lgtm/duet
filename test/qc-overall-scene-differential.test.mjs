import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare, record, strip, unexpected } from '../tools/qc-overall-scene-differential.mjs';

// The differential tool of the scene work (tools/qc-overall-scene-differential.mjs): its comparison, and the repository run against itself — which says, request for request, what the
// scene changes (only plan-edit-schedule, plan-edit-aigc and plan-edit-hours on a plan that reads as 乘方 or whose detail says nothing send nothing) and what it leaves alone (everything else).

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('strip takes out the added keys (adlabScene, scene, sceneProblem anywhere; scenes, completeMeans at the top only), the notes about 乘方 plans and a notes list they leave empty — nothing else', () => {
    const result = {
        scenes: ['uni'], completeMeans: 'x', listings: [{ scene: 'uni', rows: [{ id: '1', adlabScene: 0, scene: 'uni', status: { switch: 'on' }, completeMeans: 'kept below the top', scenes: 'kept below the top' }] }],
        notes: ['plan 7001 is a 乘方 plan (adlabScene 1): …', 'plans 7001, 7002 are 乘方 plans (adlabScene 1): …', 'another note'], state: [{ id: '1', adlabScene: 1, scene: 'overall', sceneProblem: null }, { id: '2', sceneProblem: 'P' }],
    };
    assert.deepEqual(strip(result), {
        listings: [{ rows: [{ id: '1', status: { switch: 'on' }, completeMeans: 'kept below the top', scenes: 'kept below the top' }] }], notes: ['another note'], state: [{ id: '1' }, { id: '2' }],
    });
    assert.deepEqual(strip({ notes: ['plan 7001 is a 乘方 plan (adlabScene 1): …'] }), {}, 'a notes list left empty is absent');
    assert.equal(strip('note: plan 7001 is a 乘方 plan (adlabScene 1): …\nnote: kept\nerror'), 'note: kept\nerror');
    assert.equal(strip('plain'), 'plain');
    assert.equal(strip(null), null);
    assert.equal(strip(3), 3);
});

test('compare: scenarios agree when the requests, the stripped results, the exit codes and the stripped stderr agree; the scene variants are compared with the base\'s `none` run (campaign-detail with its own)', () => {
    const run = (over = {}) => ({ code: 0, sent: [{ method: 'POST', path: '/p', query: {}, body: '{}', headers: ['a'] }], json: { items: [], state: [{ id: '1' }] }, err: '', ...over });
    const base = { 'plan-x --id 1 | none | preview': run(), 'campaign-detail --id 1 | none | read': run(), 'campaign-detail --id 1 | auto1 | read': run({ json: { detail: { autoManage: { adlabScene: 1 } } } }), 'uni-campaigns': run() };
    const now = {
        'plan-x --id 1 | none | preview': run(),
        'plan-x --id 1 | auto1 | preview': run({ json: { items: [], state: [{ id: '1', scene: 'overall', adlabScene: 1 }], notes: ['plan 7001 is a 乘方 plan (adlabScene 1): …'] }, err: 'note: plan 7001 is a 乘方 plan (adlabScene 1): …\n' }),
        'plan-x --id 1 | auto0 | preview': run({ sent: [] }),
        'campaign-detail --id 1 | none | read': run(),
        'campaign-detail --id 1 | auto1 | read': run({ json: { detail: { autoManage: { adlabScene: 1 } } } }),
        'uni-campaigns': run({ json: { items: [], state: [{ id: '1' }], scenes: ['uni'], completeMeans: 'x' } }),
    };
    const { total, identical, different } = compare(base, now);
    assert.equal(total, 6);
    assert.deepEqual(different, ['plan-x --id 1 | auto0 | preview']);
    assert.equal(identical.length, 5);
    assert.deepEqual(unexpected(different), different, 'a 全域 plan whose request changed is not an expected difference');
    // the reference run can be named: a recording of the current code compared with itself uses the variant both the old and the new code write
    const own = { 'plan-x --id 1 | auto0 | preview': run(), 'plan-x --id 1 | none | preview': run({ sent: [] }) };
    assert.deepEqual(compare(own, own).different, ['plan-x --id 1 | auto0 | preview'], 'by default the reference is none');
    assert.deepEqual(compare(own, own, { reference: 'auto0' }).different, ['plan-x --id 1 | none | preview']);
});

test('unexpected: only plan-edit-schedule, plan-edit-aigc and plan-edit-hours on a 乘方 plan (auto1, top1) or a plan whose detail says nothing (none) may differ', () => {
    assert.deepEqual(unexpected([
        'plan-edit-schedule --id 1 --to 2026-11-03 | auto1 | execute', 'plan-edit-aigc --id 1 --to on | top1 | preview', 'plan-edit-hours --id 1 --to 6 | none | execute', 'plan-edit-schedule --id 1 | none | preview',
    ]), []);
    for (const bad of ['plan-edit-schedule --id 1 | auto0 | execute', 'plan-edit-aigc --id 1 | auto0 | execute', 'plan-edit-hours --id 1 | auto0 | preview', 'plan-switch --id 1 --to off | auto1 | execute',
        'plan-switch --id 1 --to off | none | execute', 'uni-campaigns --no-optional', 'campaign-detail --id 1 | auto1 | read']) {
        assert.deepEqual(unexpected([bad]), [bad], bad);
    }
});

test('the repository against itself: nothing differs but plan-edit-schedule, plan-edit-aigc and plan-edit-hours on a plan that reads as 乘方 or whose detail says nothing (18 runs: refused), every other scenario of a 乘方 plan sends what the same command sends for a plan with scene 0', async () => {
    const recording = await record(ROOT);
    // (compared with the variant both the old code and the new one write: a plan whose detail says scene 0)
    const { total, identical, different } = compare(recording, recording, { reference: 'auto0' });
    assert.equal(total, 82);
    assert.equal(different.length, 18);
    assert.deepEqual(unexpected(different), []);
    assert.ok(different.every((k) => /^plan-edit-(schedule|aigc|hours) /.test(k) && / \| (none|auto1|top1) \| /.test(k)));
    assert.equal(identical.length, 64);
    // a refused run sends no write; its twin for a plan whose detail says scene 0 does
    // (a POST can be a READ: the sectional detail the 乘方 plan\'s edit-form route starts with)
    const writes = (key) => recording[key].sent.filter((s) => s.method === 'POST' && s.path !== '/ad/api/creation/v1/ad/adDetailSectional').length;
    for (const [name, argv] of [['plan-edit-schedule', '--id 1000000000000000001 --to 2026-11-03'], ['plan-edit-aigc', '--id 1000000000000000001 --to on'], ['plan-edit-hours', '--id 1000000000000000001 --to 6']]) {
        assert.equal(writes(`${name} ${argv} | auto0 | execute`), 1, `${name}: a 全域 plan (scene 0) is written`);
        assert.equal(writes(`${name} ${argv} | none | execute`), 0, `${name}: a plan whose detail says nothing is not`);
        assert.equal(writes(`${name} ${argv} | auto1 | execute`), 0, `${name}: a 乘方 plan is not`);
        assert.equal(writes(`${name} ${argv} | top1 | execute`), 0);
    }
    // the lifecycle writes of a plan that reads as 乘方 or says nothing are sent
    for (const [name, argv] of [['plan-switch', '--id 1000000000000000001 --to off'], ['plan-budget', '--id 1000000000000000001 --to 321'], ['plan-delete', '--id 1000000000000000001']]) {
        assert.equal(writes(`${name} ${argv} | auto1 | execute`), 1, name);
        assert.equal(writes(`${name} ${argv} | top1 | execute`), 1, name);
        assert.equal(writes(`${name} ${argv} | none | execute`), 1, name);
    }
});
