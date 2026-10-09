import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ADOPTABLE, APPROVED2, CREATING_STEPS, GROUPS, buildSteps, daysAgo, describePlan, explain, main, makePng, maskedArgv, readIdentityFile, run, shown, stepSaver } from '../tools/acceptance-qc-run2.mjs';
import { APPROVED as RUN1 } from '../tools/acceptance-qc-run1.mjs';

// The second acceptance runner against a stand-in for `dy`: nothing here contacts anything and no test calls main() with --go (that would touch the real evidence directory and the real
// platform). Plan ids are made up. The approved Douyin account is in a temporary file, as in the first runner's test.
const APPROVED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-qc-run2-'));
const TEST_AWEME = '7700000000000001';
fs.writeFileSync(path.join(APPROVED_DIR, 'approved-objects.json'), JSON.stringify({ aweme: TEST_AWEME }));
process.env.DY_ACCEPT_APPROVED_FILE = path.join(APPROVED_DIR, 'approved-objects.json');

const BASE_PLANS = ['1000000000000101', '1000000000000102', '1000000000000103'];
const NOW = Date.parse('2026-10-01T04:00:00Z'); // 2026-10-01 12:00 in Beijing

const planRow = (id, name = `n${id}`) => ({ id, name, marGoal: 1, smartBidType: 0, budget: '300', budgetMode: 0, roi2Goal: 2.5, startTime: '1', endTime: '2', products: [{ id: `p${id}` }], status: { switch: 'on' } });
const ok = (extra = {}, writes = 1) => ({ status: 0, stdout: JSON.stringify({ executed: true, overall: 'VERIFIED', platformWrites: writes, items: [{ targetId: 'x', outcome: 'VERIFIED_SUCCESS' }], transport: { platformRequests: 4 }, ...extra }), stderr: '' });
const noChange = () => ({ status: 0, stdout: JSON.stringify({ executed: true, overall: 'NO_CHANGE', platformWrites: 0, items: [{ targetId: 'x', outcome: 'NO_CHANGE_NEEDED' }], transport: { platformRequests: 1 } }), stderr: '' });
const refused = () => ({ status: 1, stdout: JSON.stringify({ executed: true, overall: 'FAILED', platformWrites: 0, items: [{ targetId: 'x', outcome: 'FAILED' }] }), stderr: '' });
const conflict = () => ({ status: 1, stdout: JSON.stringify({ executed: true, overall: 'FAILED', platformWrites: 0, items: [{ targetId: 'x', outcome: 'STATE_CONFLICT' }] }), stderr: '' });
const out = (status, json = null) => ({ status, stdout: json ? JSON.stringify(json) : '', stderr: '' });

/** A fake account + dy: everything the runner makes, changes and deletes is kept in `st`. `override(argv, st)` may answer a call itself. */
function fake({ override = () => null, plans = BASE_PLANS, images = 5, copyRefused = false } = {}) {
    const st = { plans: new Map(plans.map((id) => [id, planRow(id)])), aigc: new Map(), pkgs: new Map(), images: new Map(), imageBase: images, atlases: new Map(), tags: new Set(), downloads: new Map(), calls: [], envs: [], seq: 0 };
    const next = () => `78${String(++st.seq).padStart(14, '0')}`;
    const dy = (argv, options) => {
        st.calls.push(argv);
        st.envs.push(options?.env);
        const o = override(argv, st);
        if (o) return o;
        const [, cmd] = argv;
        const flag = (n) => argv[argv.indexOf(n) + 1];
        switch (cmd) {
            case 'uni-campaigns': return out(0, { listings: [{ complete: true, rows: flag('--view') === 'product' && flag('--bid') === 'custom' ? [...st.plans.values()] : [] }] });
            case 'audience-packages': return out(0, { total: st.pkgs.size });
            case 'materials': return out(0, { reportedTotal: st.imageBase + st.images.size, rows: [...st.images.entries()].reverse().map(([materialId, fileName]) => ({ materialId, fileName })) });
            case 'material-atlases': return out(0, { reportedTotal: st.atlases.size, rows: [...st.atlases.entries()].reverse().map(([materialId, fileName]) => ({ materialId, fileName })) });
            case 'material-tags': return out(0, { total: st.tags.size, rows: [...st.tags].map((tagName, i) => ({ tagId: `781${String(i).padStart(13, '0')}`, tagName })) });
            case 'report-downloads': return out(0, { total: st.downloads.size, rows: [...st.downloads.entries()].reverse().map(([downloadId, fileName]) => ({ downloadId, fileName })) });
            case 'plan-create-uni-product': { const id = next(); st.plans.set(id, planRow(id, flag('--name'))); st.aigc.set(id, argv.includes('--aigc') && flag('--aigc') === 'on'); return ok({ created: { adId: id } }); }
            case 'plan-switch': return ok();
            case 'plan-edit-aigc': { if (st.aigc.get(flag('--id')) === true) return noChange(); st.aigc.set(flag('--id'), true); return ok(); }
            case 'plan-delete': st.plans.delete(flag('--id')); return ok();
            case 'audience-package-create': { const id = next(); st.pkgs.set(id, 'x'); return ok({ createdId: id }); }
            case 'audience-package-copy': { if (copyRefused) return refused(); const id = next(); st.pkgs.set(id, flag('--name')); return ok({ createdId: id }); }
            case 'audience-package-delete': st.pkgs.delete(flag('--id')); return ok();
            case 'asset-upload-image': { const id = next(); st.images.set(id, flag('--name')); return ok({ createdRow: { materialId: id } }, 2); }
            case 'material-rename': { if (st.images.get(flag('--id')) !== flag('--from')) return conflict(); st.images.set(flag('--id'), flag('--to')); return ok(); }
            case 'material-tag-create': st.tags.add(flag('--name')); return ok();
            case 'material-tags-set': return ok();
            case 'asset-create-atlas': { const id = next(); st.atlases.set(id, flag('--name')); return ok({ createdId: id }); }
            case 'material-delete': {
                const map = flag('--type') === 'atlas' ? st.atlases : st.images;
                if (map.get(flag('--id')) !== flag('--from')) return conflict();
                map.delete(flag('--id'));
                return ok();
            }
            case 'material-tag-delete': st.tags.delete(flag('--name')); return ok();
            case 'report-export-submit': { const id = next(); st.downloads.set(id, `export-${id}.csv`); return ok({ created: { downloadId: id, fileName: `export-${id}.csv` } }); }
            case 'report-download-status': return out(0, { status: 'ready' });
            case 'report-download-delete': { if (st.downloads.get(flag('--id')) !== flag('--from')) return conflict(); st.downloads.delete(flag('--id')); return ok(); }
            default: return ok();
        }
    };
    return { dy, st };
}
const FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-qc-run2-files-'));
function go(f, opts = {}, extra = {}) {
    const logs = [];
    const written = new Map();
    return run({ pauseMs: 0, filesDir: FILES_DIR, ...opts }, { runDy: f.dy, sleep: async () => {}, log: (o) => logs.push(o), now: () => NOW, writeFile: (file, data) => written.set(file, data), ...extra }).then((summary) => ({ summary, logs, written }));
}
const cmds = (f) => f.st.calls.map((a) => a[1]);
const writers = (f) => f.st.calls.filter((a) => a.includes('--execute'));
const WRITE_COMMANDS = ['plan-create-uni-product', 'plan-switch', 'plan-edit-aigc', 'plan-delete', 'audience-package-create', 'audience-package-copy', 'audience-package-delete', 'asset-upload-image', 'material-rename', 'material-tag-create', 'material-tags-set', 'asset-create-atlas', 'material-delete', 'material-tag-delete', 'report-export-submit', 'report-download-delete'];
async function printedBy(argv) {
    const printed = [];
    const real = console.log;
    console.log = (s) => printed.push(s);
    try { return { code: await main(argv), text: printed.join('\n') }; } finally { console.log = real; }
}
async function exitOf(argv) {
    const real = console.error;
    console.error = () => {};
    try { return await main(argv); } finally { console.error = real; }
}

test('without --go the plan is printed and nothing runs: 20 write commands (22 write requests, the upload counts twice), every object is an approved constant, the aweme id shows only as the file gives it', async () => {
    const { code, text } = await printedBy([]);
    assert.equal(code, 0);
    const plan = JSON.parse(text);
    assert.match(plan.mode, /PLAN ONLY/);
    assert.deepEqual(plan.groups, [...GROUPS]);
    assert.equal(plan.businessWriteCommands, 20);
    assert.equal(plan.businessWriteRequests, 22);
    const all = JSON.stringify(plan.steps);
    for (const c of WRITE_COMMANDS) assert.ok(all.includes(`dy qianchuan ${c} `), c);
    assert.ok(all.includes(`--aweme ${TEST_AWEME}`));
    assert.ok(all.includes(`--product ${RUN1.productA}`));
    assert.ok(all.includes('--aigc off'), 'the plan is made with AIGC off');
    assert.equal(describePlan({ groups: ['plan'] }).commands, 4);
    assert.equal(describePlan({ groups: ['audience'] }).commands, 4);
    assert.equal(describePlan({ groups: ['materials'] }).writes, 12);
    assert.equal(describePlan({ groups: ['report'] }).writes, 2);
});

test('the plan can be printed without the approved-objects file: the aweme shows as an ellipsis', async () => {
    const real = process.env.DY_ACCEPT_APPROVED_FILE;
    process.env.DY_ACCEPT_APPROVED_FILE = path.join(APPROVED_DIR, 'missing.json');
    try {
        const { code, text } = await printedBy([]);
        assert.equal(code, 0);
        assert.ok(JSON.parse(text).steps[0].command.includes('…'));
    } finally { process.env.DY_ACCEPT_APPROVED_FILE = real; }
});

test('bad arguments are usage errors (exit 2) before anything is run', async () => {
    for (const argv of [['--bogus'], ['--only', 'nonsense'], ['--only', ''], ['--only', 'plan,plan'], ['--expect-shop-id', 'abc'], ['--pause-ms', '-1'], ['--pause-ms', '70000'], ['--cleanup-from', ''], ['--cleanup-from', 'x.jsonl', '--only', 'plan']]) {
        assert.equal(await exitOf(argv), 2, argv.join(' '));
    }
});

test('the happy path: every write command of the plan once with --execute, reads without; the objects are the approved ones; every object is gone at the end and the account equals the baseline', async () => {
    const f = fake();
    const { summary, logs } = await go(f);
    assert.equal(summary.ok, true, String(summary.reason));
    assert.equal(summary.stoppedAt, null);
    assert.deepEqual(summary.leftover, []);
    assert.deepEqual(summary.compare, {});
    assert.equal(summary.writesSent, 22, 'the upload counts its two requests');
    const seq = f.st.calls.filter((a) => !['uni-campaigns', 'audience-packages', 'materials', 'material-atlases', 'material-tags', 'report-downloads'].includes(a[1]) || a.includes('--execute')).map((a) => a[1]);
    assert.deepEqual(seq, ['plan-create-uni-product', 'plan-switch', 'plan-edit-aigc', 'plan-delete',
        'audience-package-create', 'audience-package-copy', 'audience-package-delete', 'audience-package-delete',
        'asset-upload-image', 'asset-upload-image', 'material-rename', 'material-tag-create', 'material-tags-set', 'asset-create-atlas', 'material-delete', 'material-delete', 'material-delete', 'material-tag-delete',
        'report-export-submit', 'report-download-status', 'report-download-delete']);
    assert.equal(writers(f).length, 20);
    assert.ok(writers(f).every((a) => WRITE_COMMANDS.includes(a[1])), 'only approved write commands carry --execute');
    assert.ok(f.st.calls.filter((a) => !a.includes('--execute')).every((a) => ['uni-campaigns', 'audience-packages', 'materials', 'material-atlases', 'material-tags', 'report-downloads', 'report-download-status'].includes(a[1])), 'only reads go without --execute');
    // the exact objects
    const create = f.st.calls.find((a) => a[1] === 'plan-create-uni-product');
    assert.deepEqual(create.slice(2), ['--name', APPROVED2.planName, '--aweme', TEST_AWEME, '--product', RUN1.productA, '--bid', 'custom', '--budget', '300', '--roi', '2.5', '--start', '2026-10-07', '--end', '2026-10-08', '--qcpx', 'off', '--aigc', 'off', '--execute']);
    const c = logs.find((l) => l.created?.key === 'C').created.id;
    assert.deepEqual(f.st.calls.find((a) => a[1] === 'plan-edit-aigc').slice(2, 6), ['--id', c, '--to', 'on']);
    assert.deepEqual(f.st.calls.find((a) => a[1] === 'plan-delete').slice(2, 4), ['--id', c]);
    const copy = f.st.calls.find((a) => a[1] === 'audience-package-copy');
    const x = logs.find((l) => l.created?.key === 'X').created.id;
    assert.deepEqual(copy.slice(2, 6), ['--source', x, '--name', APPROVED2.pkgCopyName]);
    const up = f.st.calls.filter((a) => a[1] === 'asset-upload-image');
    assert.deepEqual([up[0][3], up[0][5]], [path.join(FILES_DIR, 'png1.png'), APPROVED2.img1]);
    assert.deepEqual([up[1][3], up[1][5]], [path.join(FILES_DIR, 'png2.png'), APPROVED2.img2]);
    const m1 = logs.find((l) => l.created?.key === 'M1').created.id;
    const m2 = logs.find((l) => l.created?.key === 'M2').created.id;
    assert.deepEqual(f.st.calls.find((a) => a[1] === 'material-rename').slice(2, 10), ['--type', 'image', '--id', m1, '--from', APPROVED2.img1, '--to', APPROVED2.img1Renamed]);
    assert.deepEqual(f.st.calls.find((a) => a[1] === 'material-tags-set').slice(2, 8), ['--type', 'image', '--id', m1, '--add', APPROVED2.tag]);
    assert.deepEqual(f.st.calls.find((a) => a[1] === 'asset-create-atlas').slice(2, 6), ['--name', APPROVED2.atlas, '--images', `${m1},${m2}`]);
    const dels = f.st.calls.filter((a) => a[1] === 'material-delete');
    assert.deepEqual(dels.map((a) => [a[3], a[5], a[7]]), [['atlas', logs.find((l) => l.created?.key === 'A1').created.id, APPROVED2.atlas], ['image', m1, APPROVED2.img1Renamed], ['image', m2, APPROVED2.img2]], 'each delete carries the name the object must have now');
    assert.deepEqual(f.st.calls.find((a) => a[1] === 'material-tag-delete').slice(2, 4), ['--name', APPROVED2.tag]);
    const sub = f.st.calls.find((a) => a[1] === 'report-export-submit');
    assert.deepEqual(sub.slice(2, 14), ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2026-09-21', '--end', '2026-09-22'].concat(['--execute']).slice(0, 12 - 0));
    const del = f.st.calls.find((a) => a[1] === 'report-download-delete');
    assert.deepEqual(del.slice(2, 6), ['--id', logs.find((l) => l.created?.key === 'T').created.id, '--from', logs.find((l) => l.created?.key === 'Tname').created.text]);
    // no baseline plan is ever named
    for (const a of f.st.calls) for (const id of BASE_PLANS) assert.ok(!a.join(' ').includes(id) || a[1] === 'uni-campaigns', `a baseline plan id was named in ${a[1]}`);
});

test('--only runs and baselines only the named groups', async () => {
    let f = fake();
    let r = await go(f, { only: ['plan'] });
    assert.equal(r.summary.ok, true, String(r.summary.reason));
    assert.deepEqual([...new Set(cmds(f))], ['uni-campaigns', 'plan-create-uni-product', 'plan-switch', 'plan-edit-aigc', 'plan-delete']);
    f = fake();
    r = await go(f, { only: ['report'] });
    assert.equal(r.summary.ok, true);
    assert.deepEqual([...new Set(cmds(f))], ['report-downloads', 'report-export-submit', 'report-download-status', 'report-download-delete']);
    f = fake();
    r = await go(f, { only: ['audience', 'report'] });
    assert.equal(r.summary.writesSent, 6);
    assert.ok(!cmds(f).includes('uni-campaigns') && !cmds(f).includes('asset-upload-image'));
});

test('--expect-shop-id is handed to every command, reads included', async () => {
    const f = fake();
    const { summary } = await go(f, { expectShopId: '1234567' });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.ok(f.st.calls.every((a) => a[a.indexOf('--expect-shop-id') + 1] === '1234567'));
});

test('known outcomes: a copy the platform refuses leaves no Y (its delete is skipped); AIGC refused or already on is a known result; the run still ends clean', async () => {
    let f = fake({ copyRefused: true });
    let r = await go(f);
    assert.equal(r.summary.ok, true, String(r.summary.reason));
    assert.ok(r.logs.some((l) => l.step === 'pkg-copy' && l.refused));
    assert.ok(r.logs.some((l) => l.step === 'pkg-delete-copy' && l.skipped));
    assert.equal(f.st.calls.filter((a) => a[1] === 'audience-package-delete').length, 1, 'only X is deleted');
    f = fake({ override: (argv) => (argv[1] === 'plan-edit-aigc' ? refused() : null) });
    r = await go(f, { only: ['plan'] });
    assert.equal(r.summary.ok, true);
    assert.ok(r.logs.some((l) => l.step === 'plan-aigc' && l.refused));
    f = fake({ override: (argv) => (argv[1] === 'plan-edit-aigc' ? noChange() : null) });
    r = await go(f, { only: ['plan'] });
    assert.equal(r.summary.ok, true);
    assert.ok(r.logs.some((l) => l.step === 'plan-aigc' && l.noChange));
    assert.equal(r.summary.writesSent, 3);
});

test('the known outcomes are known only where they are declared: a refused create, a refused upload, NO_CHANGE_NEEDED elsewhere, or a write counted with NO_CHANGE_NEEDED stop the run', async () => {
    for (const [label, cmd, answer, stoppedAt] of [
        ['a refused plan create', 'plan-create-uni-product', refused(), 'plan-create'],
        ['a refused package create', 'audience-package-create', refused(), 'pkg-create'],
        ['a refused upload', 'asset-upload-image', refused(), 'img-up-1'],
        ['NO_CHANGE_NEEDED for a rename', 'material-rename', noChange(), 'img-rename'],
        ['NO_CHANGE_NEEDED for the atlas', 'asset-create-atlas', noChange(), 'atlas-create'],
    ]) {
        const f = fake({ override: (argv) => (argv[1] === cmd ? answer : null) });
        const r = await go(f);
        assert.equal(r.summary.ok, false, label);
        assert.equal(r.summary.stoppedAt, stoppedAt, label);
    }
    const f = fake({ override: (argv) => (argv[1] === 'plan-edit-aigc' ? { status: 0, stdout: JSON.stringify({ executed: true, platformWrites: 1, items: [{ outcome: 'NO_CHANGE_NEEDED' }] }), stderr: '' } : null) });
    const r = await go(f, { only: ['plan'] });
    assert.equal(r.summary.stoppedAt, 'plan-aigc', 'a write was counted: not "nothing to write"');
});

test('a success is exit 0, executed, and EVERY item VERIFIED_SUCCESS: ACCEPTED_UNVERIFIED, an exit 1, a preview-shaped answer or a mixed answer stop the run', async () => {
    const shaped = (status, executed, outcomes, writes = 1) => ({ status, stdout: JSON.stringify({ executed, overall: 'X', platformWrites: writes, items: outcomes.map((o) => ({ outcome: o })), transport: { platformRequests: 4 } }), stderr: '' });
    for (const [label, answer] of [
        ['ACCEPTED_UNVERIFIED with exit 0', shaped(0, true, ['ACCEPTED_UNVERIFIED'])],
        ['VERIFIED_SUCCESS with exit 1', shaped(1, true, ['VERIFIED_SUCCESS'])],
        ['VERIFIED_SUCCESS that was not executed', shaped(0, false, ['VERIFIED_SUCCESS'], 0)],
        ['one of two items not verified', shaped(0, true, ['VERIFIED_SUCCESS', 'INDETERMINATE'])],
        ['no item at all', shaped(0, true, [])],
    ]) {
        const f = fake({ override: (argv) => (argv[1] === 'material-tags-set' ? answer : null) });
        const r = await go(f);
        assert.equal(r.summary.ok, false, label);
        assert.equal(r.summary.stoppedAt, 'img-tag', label);
        assert.ok(!cmds(f).includes('asset-create-atlas'), `${label}: nothing after the stop`);
    }
});

test('a cleanup step may end as "nothing to delete" (NO_CHANGE_NEEDED with no write counted), nothing else may: a counted write or another step does not', async () => {
    const f = fake({ override: (argv, st) => { if (argv[1] !== 'plan-delete') return null; st.plans.delete(argv[argv.indexOf('--id') + 1]); return noChange(); } }); // the plan is gone already
    const r = await go(f, { only: ['plan'] });
    assert.equal(r.summary.ok, true, String(r.summary.reason));
    const counted = { status: 0, stdout: JSON.stringify({ executed: true, platformWrites: 1, items: [{ outcome: 'NO_CHANGE_NEEDED' }] }), stderr: '' };
    const g = fake({ override: (argv) => (argv[1] === 'plan-delete' ? counted : null) });
    const q = await go(g, { only: ['plan'] });
    assert.equal(q.summary.ok, false);
    assert.equal(q.summary.stoppedAt, 'plan-delete');
    const h = fake({ override: (argv) => (argv[1] === 'plan-switch' ? noChange() : null) });
    const z = await go(h, { only: ['plan'] });
    assert.equal(z.summary.stoppedAt, 'plan-pause', 'a pause that "needs no change" is not a known result of a pause');
});

test('NO_CHANGE_NEEDED for the AIGC step needs exit 0: an exit 1 with that outcome is unexpected; a refusal that counted more than one write is unexpected too', async () => {
    const f = fake({ override: (argv) => (argv[1] === 'plan-edit-aigc' ? { status: 1, stdout: JSON.stringify({ executed: true, platformWrites: 0, items: [{ outcome: 'NO_CHANGE_NEEDED' }] }), stderr: '' } : null) });
    const r = await go(f, { only: ['plan'] });
    assert.equal(r.summary.stoppedAt, 'plan-aigc');
    const two = { status: 1, stdout: JSON.stringify({ executed: true, platformWrites: 2, items: [{ outcome: 'FAILED' }] }), stderr: '' };
    const g = fake({ override: (argv) => (argv[1] === 'audience-package-copy' ? two : null) });
    const q = await go(g, { only: ['audience'] });
    assert.equal(q.summary.stoppedAt, 'pkg-copy', 'two writes is not a refusal');
    assert.ok(!cmds(g).includes('audience-package-delete'), 'nothing is cleaned up after the stop');
});

test('an unexpected result stops the run at once, sends nothing more, cleans NOTHING up by itself and names everything that is left', async () => {
    const f = fake({ override: (argv) => (argv[1] === 'asset-create-atlas' ? { status: 1, stdout: JSON.stringify({ executed: true, platformWrites: 1, items: [{ outcome: 'INDETERMINATE' }] }), stderr: '' } : null) });
    const { summary } = await go(f);
    assert.equal(summary.ok, false);
    assert.equal(summary.stoppedAt, 'atlas-create');
    assert.match(summary.reason, /no retry, no automatic cleanup/);
    assert.deepEqual(summary.leftover.sort(), ['M1', 'M2', 'tag'].sort());
    assert.ok(!cmds(f).includes('material-delete') && !cmds(f).includes('material-tag-delete'), 'no cleanup after the stop');
    assert.ok(!cmds(f).includes('report-export-submit'), 'the next group did not start');
    assert.equal(f.st.calls.filter((a) => a[1] === 'asset-create-atlas').length, 1, 'never sent twice');
});

test('a wall, a login problem or an identity mismatch (76 / 77 / 79) stops at once and names what is left', async () => {
    for (const code of [76, 77, 79]) {
        const f = fake({ override: (argv) => (argv[1] === 'audience-package-copy' ? out(code) : null) });
        const { summary, logs } = await go(f);
        assert.equal(summary.ok, false);
        assert.equal(summary.stoppedAt, 'pkg-copy');
        assert.match(summary.reason, new RegExp(`exit ${code} \\(a wall, a login problem or an identity mismatch\\)`));
        assert.ok(logs.some((l) => l.step === 'pkg-copy' && l.wall === true));
        assert.deepEqual(summary.leftover.sort(), ['X']);
        assert.ok(!cmds(f).includes('audience-package-delete') && !cmds(f).includes('asset-upload-image'), `code ${code}: nothing after the stop`);
    }
});

test('an answer that names no usable id, or a created plan id that existed before the run, stops before anything touches it', async () => {
    let f = fake({ override: (argv) => (argv[1] === 'audience-package-create' ? ok({ createdId: 'abc' }) : null) });
    let r = await go(f);
    assert.equal(r.summary.stoppedAt, 'pkg-create');
    assert.match(r.summary.reason, /X: the answer names no usable id/);
    assert.ok(!cmds(f).includes('audience-package-copy'));
    f = fake({ override: (argv) => (argv[1] === 'plan-create-uni-product' ? ok({ created: { adId: BASE_PLANS[0] } }) : null) });
    r = await go(f, { only: ['plan'] });
    assert.equal(r.summary.stoppedAt, 'plan-create');
    assert.match(r.summary.reason, /existed before the run/);
    assert.ok(!cmds(f).includes('plan-switch'), 'nothing is done to the plan of an existing id');
    f = fake({ override: (argv) => (argv[1] === 'report-export-submit' ? ok({ created: { downloadId: '7400000000000000011' } }) : null) });
    r = await go(f, { only: ['report'] });
    assert.equal(r.summary.stoppedAt, 'rep-submit');
    assert.match(r.summary.reason, /Tname: the answer names no usable text/);
});

test('an unreadable baseline stops before any write: an incomplete plan list, an empty account, a total that is not a number, a failing read', async () => {
    let f = fake({ override: (argv) => (argv[1] === 'uni-campaigns' ? out(0, { listings: [{ complete: false, rows: [planRow(BASE_PLANS[0])] }] }) : null) });
    let r = await go(f);
    assert.equal(r.summary.stoppedAt, 'baseline');
    assert.match(r.summary.reason, /plan list was not complete/);
    assert.equal(writers(f).length, 0);
    f = fake({ plans: [] });
    r = await go(f);
    assert.equal(r.summary.stoppedAt, 'baseline');
    assert.equal(writers(f).length, 0);
    f = fake({ override: (argv) => (argv[1] === 'materials' ? out(0, { reportedTotal: '201' }) : null) });
    r = await go(f);
    assert.equal(r.summary.stoppedAt, 'baseline');
    assert.match(r.summary.reason, /no whole-number reportedTotal/);
    assert.equal(writers(f).length, 0);
    f = fake({ override: (argv) => (argv[1] === 'report-downloads' ? out(1) : null) });
    r = await go(f);
    assert.equal(r.summary.stoppedAt, 'baseline');
    assert.equal(writers(f).length, 0);
});

test('the final comparison reports what differs from the baseline and what is left of this run', async () => {
    // the stand-in "forgets" to delete image 2: the library holds one more image than before, and M2 is still in the run's own list
    const f = fake({ override: (argv) => (argv[1] === 'material-delete' && argv[argv.indexOf('--from') + 1] === APPROVED2.img2 ? ok() : null) });
    const { summary } = await go(f);
    assert.equal(summary.ok, false);
    assert.deepEqual(summary.compare, { images: { before: 5, after: 6 } });
    assert.match(summary.reason, /differs from the baseline/);
    // a pre-existing plan that moved during the run
    const g = fake({ override: (argv, st) => { if (argv[1] === 'plan-delete') st.plans.get(BASE_PLANS[1]).budget = '999'; return null; } });
    const r = await go(g, { only: ['plan'] });
    assert.equal(r.summary.ok, false);
    assert.deepEqual(r.summary.compare.plans.changed, [BASE_PLANS[1]]);
});

test('the local steps: the spec holds only values a real acceptance verified, the two PNGs are valid 800×800 pictures, all written under the files directory', async () => {
    const f = fake();
    const { written } = await go(f);
    const spec = JSON.parse(written.get(path.join(FILES_DIR, 'audience-spec.json')));
    assert.deepEqual(spec, { name: APPROVED2.pkgName, desc: APPROVED2.pkgDesc, audience: { audienceType: 0, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], autoExtendEnabled: 0 } });
    for (const name of ['png1.png', 'png2.png']) {
        const png = written.get(path.join(FILES_DIR, name));
        assert.ok(Buffer.isBuffer(png) && png.length < 20000, `${name} is small`);
        assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        assert.equal(png.readUInt32BE(16), 800);
        assert.equal(png.readUInt32BE(20), 800);
    }
    assert.notDeepEqual(written.get(path.join(FILES_DIR, 'png1.png')), written.get(path.join(FILES_DIR, 'png2.png')), 'two different pictures');
    // the pictures satisfy the page's picker for an atlas: ratio 0.55 to 1.78, width 360 to 2560, at most 10 MiB
    assert.ok(800 >= 360 && 800 <= 2560 && 1 >= 0.55 && 1 <= 1.78);
});

test('makePng makes a decodable picture: the right chunks, CRCs that verify, and the colour in every pixel', () => {
    const png = makePng(4, 3, [10, 20, 30]);
    let off = 8;
    const types = [];
    let idat = null;
    while (off < png.length) {
        const len = png.readUInt32BE(off);
        const type = png.toString('ascii', off + 4, off + 8);
        const body = png.subarray(off + 4, off + 8 + len);
        const crc = png.readUInt32BE(off + 8 + len);
        if (typeof zlib.crc32 === 'function') assert.equal(zlib.crc32(body) >>> 0, crc, `${type} CRC`);
        types.push(type);
        if (type === 'IDAT') idat = png.subarray(off + 8, off + 8 + len);
        off += 12 + len;
    }
    assert.deepEqual(types, ['IHDR', 'IDAT', 'IEND']);
    const raw = zlib.inflateSync(idat);
    assert.equal(raw.length, (4 * 3 + 1) * 3);
    for (let y = 0; y < 3; y += 1) {
        assert.equal(raw[y * 13], 0, 'filter byte');
        for (let x = 0; x < 4; x += 1) assert.deepEqual([...raw.subarray(y * 13 + 1 + x * 3, y * 13 + 4 + x * 3)], [10, 20, 30]);
    }
});

test('--cleanup-from deletes only what the ledger says was made and not yet deleted, each with the name it must have; a wall stops it', async () => {
    const ledger = [
        { created: { key: 'C', id: '7800000000000001' } },
        { created: { key: 'X', id: '7800000000000002' } }, { deleted: 'X' },
        { created: { key: 'M1', id: '7800000000000003' } }, { name: { key: 'M1', value: APPROVED2.img1Renamed } },
        { created: { key: 'M2', id: '7800000000000004' } },
        { created: { key: 'A1', id: '7800000000000005' } },
        { flag: 'tag', value: true },
        { created: { key: 'T', id: '7800000000000006' } }, { created: { key: 'Tname', text: 'export-6.csv' } },
    ];
    const seeded = (opts = {}) => {
        const x = fake(opts);
        x.st.plans.set('7800000000000001', planRow('7800000000000001'));
        x.st.images.set('7800000000000003', APPROVED2.img1Renamed);
        x.st.images.set('7800000000000004', APPROVED2.img2);
        x.st.atlases.set('7800000000000005', APPROVED2.atlas);
        x.st.tags.add(APPROVED2.tag);
        x.st.downloads.set('7800000000000006', 'export-6.csv');
        return x;
    };
    const f = seeded();
    const { summary, logs } = await go(f, { cleanupLedger: ledger });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.deepEqual(cmds(f), ['plan-delete', 'material-delete', 'material-delete', 'material-delete', 'material-tag-delete', 'report-download-delete'], 'no baseline read, no create, nothing for the deleted X, the audience group not at all');
    assert.ok(f.st.calls.every((a) => a.includes('--execute')));
    const dels = f.st.calls.filter((a) => a[1] === 'material-delete');
    assert.deepEqual(dels.map((a) => [a[3], a[5], a[7]]), [['atlas', '7800000000000005', APPROVED2.atlas], ['image', '7800000000000003', APPROVED2.img1Renamed], ['image', '7800000000000004', APPROVED2.img2]]);
    assert.deepEqual(f.st.calls.find((a) => a[1] === 'report-download-delete').slice(2, 6), ['--id', '7800000000000006', '--from', 'export-6.csv']);
    assert.equal(summary.writesSent, 6);
    assert.ok(logs.some((l) => l.deleted === 'C'));
    // a wall stops the cleanup at once
    const g = seeded({ override: (argv) => (argv[1] === 'material-delete' ? out(76) : null) });
    const r = await go(g, { cleanupLedger: ledger });
    assert.equal(r.summary.ok, false);
    assert.equal(r.summary.stoppedAt, 'atlas-delete');
    assert.deepEqual(cmds(g), ['plan-delete', 'material-delete']);
    // a delete that does not end well is reported, the others still run
    const h = seeded();
    h.st.images.set('7800000000000003', 'another name');
    const q = await go(h, { cleanupLedger: ledger });
    assert.equal(q.summary.ok, false);
    assert.deepEqual(q.summary.leftover, ['M1']);
    assert.match(q.summary.reason, /not cleaned up \(M1\)/);
    assert.ok(!q.logs.some((l) => l.deleted === 'M1'), 'a delete that did not end well is not written to the ledger as done');
    assert.ok(q.logs.some((l) => l.deleted === 'A1') && q.logs.some((l) => l.deleted === 'M2'), 'the others are');
    // the identity check asked for is made by every cleanup command too
    const w = seeded();
    await go(w, { cleanupLedger: ledger, expectShopId: '1234567' });
    assert.ok(w.st.calls.length > 0 && w.st.calls.every((a) => a[a.indexOf('--expect-shop-id') + 1] === '1234567'));
    // a ledger that made nothing has nothing to clean
    const e = fake();
    const n = await go(e, { cleanupLedger: [{ created: { key: 'X', id: '7800000000000002' } }, { deleted: 'X' }] });
    assert.equal(n.summary.ok, true);
    assert.deepEqual(cmds(e), []);
});

test('every step of the plan is one of the approved commands with the approved values (the plan data is the approval)', () => {
    const state = { ids: { C: '7800000000000001', X: '7800000000000002', Y: '7800000000000003', M1: '7800000000000004', M2: '7800000000000005', A1: '7800000000000006', T: '7800000000000007' }, flags: { tag: true }, names: { M1: APPROVED2.img1Renamed, M2: APPROVED2.img2 }, text: { Tname: 'x.csv' }, files: { spec: '/s', png1: '/p1', png2: '/p2' }, now: NOW };
    const steps = buildSteps(state);
    assert.deepEqual(steps.map((s) => s.id), ['plan-create', 'plan-pause', 'plan-aigc', 'plan-delete', 'pkg-spec', 'pkg-create', 'pkg-copy', 'pkg-delete-copy', 'pkg-delete', 'png-make', 'img-up-1', 'img-up-2', 'img-rename', 'tag-create', 'img-tag', 'atlas-create', 'atlas-delete', 'img-delete-1', 'img-delete-2', 'tag-delete', 'rep-submit', 'rep-status', 'rep-delete']);
    const allowed = new Set([...WRITE_COMMANDS, 'report-download-status']);
    for (const s of steps.filter((x) => !x.local)) {
        const a = s.argv();
        assert.equal(a[0], 'qianchuan');
        assert.ok(allowed.has(a[1]), a[1]);
        assert.ok(!a.includes('--execute'), 'the runner adds --execute itself');
        assert.equal(s.write, a[1] !== 'report-download-status', `${a[1]}: only the reads go without --execute`);
    }
    assert.deepEqual(steps.filter((s) => s.cleanup).map((s) => s.id), ['plan-delete', 'pkg-delete-copy', 'pkg-delete', 'atlas-delete', 'img-delete-1', 'img-delete-2', 'tag-delete', 'rep-delete']);
    assert.deepEqual(steps.filter((s) => s.refusalOk).map((s) => s.id), ['plan-aigc', 'pkg-copy'], 'only these two have a platform refusal as a known result');
    assert.deepEqual(steps.filter((s) => s.noChangeOk).map((s) => s.id), ['plan-aigc', 'img-tag'], 'the steps whose "already as wanted" is a known result: AIGC that reads on, and the tag the image already carries');
    assert.equal(steps.filter((s) => s.write).length, 20);
    // the names are the approved ones and every object name carries the marker of this run
    for (const n of [APPROVED2.planName, APPROVED2.pkgName, APPROVED2.pkgCopyName, APPROVED2.img1, APPROVED2.img1Renamed, APPROVED2.img2, APPROVED2.atlas]) assert.match(n, /^DY验收/);
    assert.equal(APPROVED2.tag, 'dy-验收-1001');
});

test('daysAgo is the Beijing date n days back from the clock given', () => {
    assert.equal(daysAgo(0, NOW), '2026-10-01');
    assert.equal(daysAgo(10, NOW), '2026-09-21');
    assert.equal(daysAgo(9, NOW), '2026-09-22');
    assert.equal(daysAgo(1, Date.parse('2026-10-01T17:00:00Z')), '2026-10-01', '17:00 UTC is already the next Beijing day');
    assert.equal(daysAgo(1, Date.parse('2026-03-01T00:30:00Z')), '2026-02-28');
});

test('the runner\'s source holds no account identifier: no run of 10 to 15 digits (the plan / product ids of the first approval are imported, not repeated)', () => {
    const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../tools/acceptance-qc-run2.mjs'), 'utf8');
    assert.deepEqual(source.match(/(?<![\d.])\d{10,15}(?![\d.])/g) ?? [], []);
});

// ---- the whole answer of every command is kept apart from the ledger, and an unexpected result says why (added after a real run stopped with a bare STATE_CONFLICT and the reason was lost) ----

const STEP_COUNT = 21; // 20 write commands + the one read of the report group (the baseline reads and the two local steps are not commands of the plan)

test('every command answer is kept whole: one saveStep per executed command (no baseline read, no local step), the aweme id is not in it, and a saver that throws does not touch the run', async () => {
    const saved = [];
    const f = fake();
    const { summary } = await go(f, {}, { saveStep: (id, payload) => saved.push({ id, payload }) });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.equal(saved.length, STEP_COUNT);
    assert.equal(saved[0].id, 'plan-create');
    assert.equal(saved.at(-1).id, 'rep-delete');
    assert.deepEqual(saved.map((s) => s.id), f.st.calls.filter((a) => WRITE_COMMANDS.includes(a[1]) || a[1] === 'report-download-status').map((a, i) => saved[i].id), 'in the order the commands ran');
    const create = saved.find((s) => s.id === 'pkg-create').payload;
    assert.equal(create.exit, 0);
    assert.match(create.json.createdId, /^78\d{14}$/, 'the whole answer, not a digest');
    assert.equal(create.argv.at(-1), '--execute');
    assert.ok(saved.find((s) => s.id === 'plan-create').payload.argv.includes('<approved aweme>'));
    assert.ok(!JSON.stringify(saved).includes(TEST_AWEME), 'the Douyin account id is written nowhere');
    // a saver that cannot write is said in the ledger and changes nothing else
    const g = fake();
    const r = await go(g, {}, { saveStep: () => { throw Object.assign(new Error('disk'), { code: 'ENOSPC' }); } });
    assert.equal(r.summary.ok, true, String(r.summary.reason));
    assert.equal(r.logs.filter((l) => l.saveFailed === 'ENOSPC').length, STEP_COUNT);
    assert.equal(cmds(g).filter((c) => WRITE_COMMANDS.includes(c)).length, 20, 'every write still ran once');
});

test('an unexpected result is explained where the ledger and the terminal show it: each item outcome and detail, the end of stderr; digit runs shortened except this run\'s own ids; the step file keeps it all', async () => {
    const saved = [];
    const notes = Array.from({ length: 10 }, (_, i) => `note-${i + 1}`).join('\n');
    const f = fake({
        override: (argv) => {
            if (argv[1] !== 'audience-package-delete') return null;
            const id = argv[argv.indexOf('--id') + 1];
            return { status: 1, stdout: JSON.stringify({ executed: true, overall: 'FAILED', platformWrites: 0, warning: `the account 6100000000000009 was not checked`, items: [{ targetId: id, outcome: 'STATE_CONFLICT', detail: `package ${id} of advertiser 6100000000000009: the pre-send check could not complete` }] }), stderr: notes };
        },
    });
    const { summary, logs } = await go(f, {}, { saveStep: (id, payload) => saved.push({ id, payload }) });
    assert.equal(summary.stoppedAt, 'pkg-delete-copy');
    assert.deepEqual(summary.leftover.sort(), ['X', 'Y']);
    const line = logs.find((l) => l.unexpected);
    assert.equal(line.step, 'pkg-delete-copy');
    const y = f.st.calls.find((a) => a[1] === 'audience-package-delete')[3];
    const e = line.unexpected;
    assert.equal(e.exit, 1);
    assert.equal(e.items.length, 1);
    assert.equal(e.items[0].outcome, 'STATE_CONFLICT');
    assert.equal(e.items[0].target, y, 'an id this run made stays whole');
    assert.ok(e.items[0].detail.includes(`package ${y} of advertiser 610…009: the pre-send check could not complete`), e.items[0].detail);
    assert.ok(!JSON.stringify(e).includes('6100000000000009'), 'a long number that is not this run\'s own is shortened everywhere in the line');
    assert.match(e.warning, /the account 610…009 was not checked/);
    assert.ok(e.stderr.includes('note-10') && e.stderr.includes('note-5') && !e.stderr.includes('note-4'), 'the last six lines of stderr');
    // nothing is cut out of the step file
    const file = saved.find((s) => s.id === 'pkg-delete-copy').payload;
    assert.ok(file.json.items[0].detail.includes('6100000000000009'));
    assert.equal(file.stderr, notes);
    assert.ok(summary.reason.includes('no retry, no automatic cleanup'));
});

test('a wall, a read that did not answer and an answer that is not JSON are explained too', async () => {
    const wall = fake({ override: (argv) => (argv[1] === 'audience-package-copy' ? { status: 77, stdout: JSON.stringify({ overall: 'FAILED', items: [{ outcome: 'FAILED', detail: 'the login page was shown' }] }), stderr: 'NOT_LOGGED_IN' } : null) });
    const w = await go(wall);
    const wl = w.logs.find((l) => l.wall === true);
    assert.equal(wl.why.exit, 77);
    assert.equal(wl.why.items[0].detail, 'the login page was shown');
    assert.equal(wl.why.stderr, 'NOT_LOGGED_IN');
    const read = fake({ override: (argv) => (argv[1] === 'report-download-status' ? { status: 1, stdout: 'not json at all', stderr: 'boom' } : null) });
    const r = await go(read);
    assert.equal(r.summary.stoppedAt, 'rep-status');
    const rl = r.logs.find((l) => l.unexpected);
    assert.equal(rl.step, 'rep-status');
    assert.equal(rl.unexpected.stdout, 'not json at all');
    assert.equal(rl.unexpected.stderr, 'boom');
});

test('an answer that is not JSON is kept as the text it was, never dropped, and stops the run', async () => {
    const saved = [];
    const f = fake({ override: (argv) => (argv[1] === 'audience-package-create' ? { status: 1, stdout: 'garbled <html>', stderr: 'oops' } : null) });
    const { summary } = await go(f, {}, { saveStep: (id, payload) => saved.push({ id, payload }) });
    assert.equal(summary.stoppedAt, 'pkg-create');
    const p = saved.find((s) => s.id === 'pkg-create').payload;
    assert.equal(p.stdout, 'garbled <html>');
    assert.equal(p.json, undefined);
    assert.equal(p.stderr, 'oops');
});

test('the cleanup keeps and explains its answers too, under its own names', async () => {
    const saved = [];
    const f = fake({ override: (argv) => (argv[1] === 'audience-package-delete' ? { status: 1, stdout: JSON.stringify({ executed: true, overall: 'FAILED', platformWrites: 0, items: [{ targetId: argv[3], outcome: 'STATE_CONFLICT', detail: 'the pre-send check could not complete: no native Tools tab' }] }), stderr: '' } : null) });
    const { summary, logs } = await go(f, { cleanupLedger: [{ created: { key: 'X', id: '7800000000000002' } }] }, { saveStep: (id, payload) => saved.push({ id, payload }) });
    assert.equal(summary.ok, false);
    assert.deepEqual(summary.leftover, ['X']);
    assert.deepEqual(saved.map((s) => s.id), ['cleanup-pkg-delete']);
    assert.equal(saved[0].payload.json.items[0].detail, 'the pre-send check could not complete: no native Tools tab');
    const line = logs.find((l) => l.cleanup === true);
    assert.equal(line.why.items[0].outcome, 'STATE_CONFLICT');
    assert.equal(line.why.items[0].detail, 'the pre-send check could not complete: no native Tools tab');
    // a wall in the cleanup is explained and stops it
    const w = fake({ override: (argv) => (argv[1] === 'audience-package-delete' ? { status: 76, stdout: JSON.stringify({ overall: 'FAILED', items: [{ outcome: 'FAILED', detail: 'a verification wall' }] }), stderr: '' } : null) });
    const wr = await go(w, { cleanupLedger: [{ created: { key: 'X', id: '7800000000000002' } }] });
    assert.equal(wr.summary.ok, false);
    const wl = wr.logs.find((l) => l.wall === true);
    assert.equal(wl.why.exit, 76);
    assert.equal(wl.why.items[0].detail, 'a verification wall');
    // a cleanup that ends well says nothing more than before
    const g = fake();
    g.st.pkgs.set('7800000000000002', 'x');
    const ok2 = await go(g, { cleanupLedger: [{ created: { key: 'X', id: '7800000000000002' } }] });
    assert.equal(ok2.summary.ok, true);
    assert.ok(ok2.logs.filter((l) => l.cleanup === true).every((l) => l.why === undefined));
});

test('stepSaver: nothing is made before the first save; the directory is 0700, each file 0600, numbered in order, named by the step and holding the answer', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'run2-steps-')), 'x.steps');
    const save = stepSaver(dir);
    assert.equal(fs.existsSync(dir), false);
    const a = save('pkg-create', { exit: 0, json: { createdId: '7800000000000002' } });
    const b = save('odd id/../x', { exit: 1, stdout: 'text' });
    assert.equal(path.basename(a), '01-pkg-create.json');
    assert.equal(path.basename(b), '02-odd_id____x.json', 'a step name cannot walk out of the directory');
    assert.equal(path.dirname(b), dir);
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(a).mode & 0o777, 0o600);
    const body = JSON.parse(fs.readFileSync(a, 'utf8'));
    assert.equal(body.step, 'pkg-create');
    assert.equal(body.json.createdId, '7800000000000002');
    assert.match(body.at, /^\d{4}-\d\d-\d\dT/);
});

test('shown, explain and maskedArgv: digits, cap, odd answers', () => {
    assert.equal(shown('a 6100000000000009 b'), 'a 610…009 b');
    assert.equal(shown('id 7800000000000002', new Set(['7800000000000002'])), 'id 7800000000000002');
    assert.equal(shown('eleven 12345678901 stay'), 'eleven 12345678901 stay');
    assert.equal(shown('twelve 123456789012 go'), 'twelve 123…012 go');
    assert.equal(shown('x'.repeat(1000)).length, 400);
    assert.equal(shown('x'.repeat(1000), new Set(), 50).length, 50);
    assert.equal(shown(undefined), '');
    assert.equal(shown('  a \n\n b  '), 'a b');
    assert.ok(!shown(`${'y'.repeat(395)}6100000000000009`).includes('61000'), 'the digits are shortened BEFORE the cap: a run the cap cuts is never shown half whole');
    assert.deepEqual(maskedArgv(['qianchuan', 'plan-create-uni-product', '--aweme', TEST_AWEME, '--name', 'n']), ['qianchuan', 'plan-create-uni-product', '--aweme', '<approved aweme>', '--name', 'n']);
    assert.deepEqual(maskedArgv(['a', '--name', TEST_AWEME]), ['a', '--name', TEST_AWEME], 'only the --aweme value is hidden');
    assert.deepEqual(explain({ exit: 3, json: null, raw: 'plain text' }), { exit: 3, overall: undefined, items: [], stdout: 'plain text' });
    assert.deepEqual(explain({ exit: 1, overall: 'FAILED', json: { items: 'nope' }, stderr: 'a\nb' }), { exit: 1, overall: 'FAILED', items: [], stderr: 'a b' });
    assert.equal(explain({ exit: 1, json: { items: [null, 7, { outcome: 'FAILED' }] } }).items.length, 3);
    const t = explain({ exit: 1, json: { items: [{ targetId: '6100000000000009', outcome: 'FAILED' }, { targetId: 't'.repeat(100), outcome: 'FAILED' }] } }).items;
    assert.equal(t[0].target, '610…009', 'a target that is not this run\'s own id is shortened like any long number');
    assert.equal(t[1].target.length, 40, 'and a target is capped at 40');
    assert.match(explain(null).note, /could not be summarised/);
});

test('main --go writes the ledger, one step file per command and the record into the output directory it is given, and prints where', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run2-main-'));
    const f = fake();
    const printed = [];
    const real = console.log;
    console.log = (s) => printed.push(s);
    let code;
    try { code = await main(['--go', '--pause-ms', '0'], { outDir: dir, runDy: f.dy, sleep: async () => {}, now: () => NOW }); } finally { console.log = real; }
    assert.equal(code, 0);
    const final = JSON.parse(printed.at(-1));
    assert.equal(final.ok, true);
    assert.equal(path.dirname(final.ledger), dir);
    assert.equal(path.dirname(final.stepFiles), dir);
    assert.equal(path.dirname(final.record), dir);
    const files = fs.readdirSync(final.stepFiles).sort();
    assert.equal(files.length, STEP_COUNT);
    assert.equal(files[0], '01-plan-create.json');
    for (const n of files) assert.equal(fs.statSync(path.join(final.stepFiles, n)).mode & 0o777, 0o600, n);
    assert.ok(fs.readFileSync(final.ledger, 'utf8').trim().split('\n').every((l) => JSON.parse(l).at));
    assert.ok(fs.existsSync(path.join(dir, 'run2-files', 'png1.png')), 'the local files go under the output directory too, not the real evidence directory');
    assert.ok(!fs.readFileSync(path.join(final.stepFiles, '01-plan-create.json'), 'utf8').includes(TEST_AWEME));
});

// ---- --adopt: carry on after a run stopped with an image it made and could not prove (the first real upload of run 2 ended ACCEPTED_UNVERIFIED though the image was in the library) ----

const MATERIALS_AND_REPORT = ['materials', 'report'];
const ALL_CREATES = [...CREATING_STEPS]; // a resumed run (--adopt) makes nothing new unless the step is named: these tests name them all and assert which ones really ran
const madeEarlier = (f, id = '7800000000000100', name = APPROVED2.img1) => { f.st.images.set(id, name); return id; };
const noWrites = (f) => f.st.calls.filter((a) => a.includes('--execute')).length === 0;

test('--adopt: an image an earlier run made is found by id AND by the upload name, becomes the run\'s own, its upload is skipped, the baseline is the total less what was adopted, and the end is compared with that', async () => {
    const f = fake();
    const id = madeEarlier(f);
    const { summary, logs } = await go(f, { only: MATERIALS_AND_REPORT, adopt: { M1: id }, create: ALL_CREATES });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.equal(summary.baseline.images, 5, 'the library held 6 (5 and the adopted one); the baseline of the run is 5');
    assert.deepEqual(summary.compare, {});
    assert.deepEqual(summary.leftover, []);
    const uploads = f.st.calls.filter((a) => a[1] === 'asset-upload-image');
    assert.equal(uploads.length, 1, 'only the second upload is made');
    assert.ok(uploads[0].includes(APPROVED2.img2));
    assert.ok(logs.some((l) => l.created?.key === 'M1' && l.created.id === id && typeof l.adopted === 'string'), 'the adoption is in the ledger, with the id');
    assert.ok(logs.some((l) => l.step === 'img-up-1' && l.skipped === true));
    assert.ok(logs.some((l) => l.step === 'adopt' && l.baseline?.images === 5));
    // the adopted image goes through every later step like a made one: renamed from the upload name, deleted with the guard name, and is gone at the end
    assert.deepEqual(f.st.calls.find((a) => a[1] === 'material-rename').slice(2, 10), ['--type', 'image', '--id', id, '--from', APPROVED2.img1, '--to', APPROVED2.img1Renamed]);
    assert.deepEqual(f.st.calls.filter((a) => a[1] === 'material-delete' && a.includes(id)).map((a) => a.slice(a.indexOf('--from'), a.indexOf('--from') + 2)), [['--from', APPROVED2.img1Renamed]]);
    assert.equal(f.st.images.has(id), false);
    assert.equal(f.st.images.size, 0);
    assert.equal(f.st.calls.filter((a) => a[1] === 'plan-create-uni-product').length, 0, 'the groups not asked for are not run');
});

test('--adopt both images: no upload at all; the baseline is the total less two', async () => {
    const f = fake();
    const a = madeEarlier(f, '7800000000000100', APPROVED2.img1);
    const b = madeEarlier(f, '7800000000000101', APPROVED2.img2);
    const { summary } = await go(f, { only: ['materials'], adopt: { M1: a, M2: b }, create: ALL_CREATES });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.equal(summary.baseline.images, 5);
    assert.equal(f.st.calls.filter((x) => x[1] === 'asset-upload-image').length, 0);
    assert.equal(f.st.images.size, 0);
    assert.deepEqual(ADOPTABLE, { M1: { kind: 'image', names: ['img1', 'img1Renamed'] }, M2: { kind: 'image', names: ['img2'] }, A1: { kind: 'atlas', names: ['atlas'] }, T: { kind: 'report' }, tag: { kind: 'tag' } });
});

test('--adopt M1 after its rename was applied (the read-back lagged): the library shows the new name, the image is adopted under it, the rename is skipped, and the delete is guarded by the new name', async () => {
    const f = fake();
    const id = madeEarlier(f, '7800000000000100', APPROVED2.img1Renamed);
    const b = madeEarlier(f, '7800000000000101', APPROVED2.img2);
    const { summary, logs } = await go(f, { only: MATERIALS_AND_REPORT, adopt: { M1: id, M2: b }, create: ALL_CREATES });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.equal(summary.baseline.images, 5, 'the library held 7; two adopted');
    assert.equal(f.st.calls.filter((a) => a[1] === 'material-rename').length, 0, 'the rename is not sent again');
    assert.equal(f.st.calls.filter((a) => a[1] === 'asset-upload-image').length, 0);
    assert.ok(logs.some((l) => l.name?.key === 'M1' && l.name.value === APPROVED2.img1Renamed), 'the ledger holds the name it carries');
    assert.ok(logs.some((l) => l.step === 'img-rename' && l.skipped === true));
    const del = f.st.calls.find((a) => a[1] === 'material-delete' && a.includes(id));
    assert.equal(del[del.indexOf('--from') + 1], APPROVED2.img1Renamed);
    assert.equal(f.st.images.size, 0);
    // an adopted image that still has the upload name IS renamed by the run
    const g = fake();
    const c = madeEarlier(g);
    const r = await go(g, { only: MATERIALS_AND_REPORT, adopt: { M1: c }, create: ALL_CREATES });
    assert.equal(r.summary.ok, true, String(r.summary.reason));
    assert.equal(g.st.calls.filter((a) => a[1] === 'material-rename').length, 1);
    const at = (pred) => r.logs.findIndex(pred);
    const between = r.logs.slice(at((l) => l.created?.key === 'M1'), at((l) => l.step === 'img-rename' && l.exit !== undefined));
    assert.ok(between.length > 2, 'the slice covers the adoption');
    assert.ok(!between.some((l) => l.name?.key === 'M1'), 'no name line for M1 is written at the adoption: the state already has that name');
});

test('--adopt A1: an atlas the stopped run made (named as the approved atlas) is found in the atlas list, adopted, its create is skipped, the baseline is one less, and it is deleted with its name', async () => {
    const f = fake();
    const a = '7800000000000200';
    f.st.atlases.set(a, APPROVED2.atlas);
    const { summary, logs } = await go(f, { only: ['materials'], adopt: { A1: a }, create: ALL_CREATES });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.equal(summary.baseline.atlases, 0, 'the list held one; it was adopted');
    assert.deepEqual(summary.compare, {});
    assert.equal(f.st.calls.filter((x) => x[1] === 'asset-create-atlas').length, 0, 'no second atlas');
    assert.ok(logs.some((l) => l.step === 'atlas-create' && l.skipped === true));
    assert.ok(logs.some((l) => l.created?.key === 'A1' && l.created.id === a && l.adopted));
    const del = f.st.calls.find((x) => x[1] === 'material-delete' && x.includes(a));
    assert.equal(del[del.indexOf('--from') + 1], APPROVED2.atlas);
    assert.equal(f.st.atlases.size, 0);
    // another name, or the name twice, is not proof
    for (const rows of [[[a, 'another atlas']], [[a, APPROVED2.atlas], ['7800000000000201', APPROVED2.atlas]], [['7800000000000202', APPROVED2.atlas]]]) {
        const g = fake();
        for (const [id, name] of rows) g.st.atlases.set(id, name);
        const r = await go(g, { only: ['materials'], adopt: { A1: a } });
        assert.equal(r.summary.stoppedAt, 'adopt', JSON.stringify(rows));
        assert.ok(noWrites(g));
    }
});

test('--adopt T: the report task the stopped run made is the ONLY task of the list, adopted with its file name, its submit is skipped, the baseline is one less, and it is deleted with that name', async () => {
    const f = fake();
    f.st.downloads.set('7800000000000300', 'made-earlier.csv');
    const { summary, logs } = await go(f, { only: ['report'], adopt: { T: '7800000000000300' } });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.equal(summary.baseline.downloads, 0);
    assert.deepEqual(summary.compare, {});
    assert.equal(f.st.calls.filter((x) => x[1] === 'report-export-submit').length, 0);
    assert.ok(logs.some((l) => l.step === 'rep-submit' && l.skipped === true));
    assert.ok(logs.some((l) => l.created?.key === 'Tname' && l.created.text === 'made-earlier.csv'));
    assert.deepEqual(f.st.calls.find((x) => x[1] === 'report-download-status').slice(2), ['--id', '7800000000000300']);
    assert.deepEqual(f.st.calls.find((x) => x[1] === 'report-download-delete').slice(2, 6), ['--id', '7800000000000300', '--from', 'made-earlier.csv']);
    assert.equal(f.st.downloads.size, 0);
    // the longest file name the runner accepts is 300 characters
    const long = fake();
    long.st.downloads.set('7800000000000300', 'x'.repeat(300));
    assert.equal((await go(long, { only: ['report'], adopt: { T: '7800000000000300' } })).summary.ok, true);
    // two tasks, another id, or no file name are not proof
    const cases = {
        'two tasks': (g) => { g.st.downloads.set('7800000000000300', 'a.csv'); g.st.downloads.set('7800000000000301', 'b.csv'); },
        'another id': (g) => { g.st.downloads.set('7800000000000999', 'a.csv'); },
        'no file name': (g) => { g.st.downloads.set('7800000000000300', ''); },
        'a number for a file name': (g) => { g.st.downloads.set('7800000000000300', 12345); },
        'a file name of 301 characters': (g) => { g.st.downloads.set('7800000000000300', 'x'.repeat(301)); },
        'no task': () => {},
    };
    for (const [label, setup] of Object.entries(cases)) {
        const g = fake();
        setup(g);
        const r = await go(g, { only: ['report'], adopt: { T: '7800000000000300' } });
        assert.equal(r.summary.stoppedAt, 'adopt', label);
        assert.ok(noWrites(g), label);
    }
});

test('--adopt tag: the tag a stopped run made is the ONLY tag of the library under the approved name; it becomes the run\'s own, its create is skipped, the baseline is one less, and it is deleted at the end', async () => {
    const f = fake();
    f.st.tags.add(APPROVED2.tag);
    const { summary, logs } = await go(f, { only: ['materials'], adopt: { tag: true }, create: ALL_CREATES });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.equal(summary.baseline.tags, 0, 'the library held one; it was adopted');
    assert.deepEqual(summary.compare, {});
    assert.equal(f.st.calls.filter((x) => x[1] === 'material-tag-create').length, 0, 'no second tag');
    assert.ok(logs.some((l) => l.step === 'tag-create' && l.skipped === true));
    assert.ok(logs.some((l) => l.flag === 'tag' && l.value === true));
    assert.ok(!logs.some((l) => l.created?.key === 'tag'), 'a tag has a name, not an id');
    assert.equal(f.st.calls.filter((x) => x[1] === 'material-tag-delete').length, 1);
    assert.equal(f.st.tags.size, 0);
    // another name, a second tag, or no tag is not proof
    for (const [label, names] of Object.entries({ 'another name': ['some other tag'], 'two tags': [APPROVED2.tag, 'some other tag'], 'no tag': [] })) {
        const g = fake();
        for (const n of names) g.st.tags.add(n);
        const r = await go(g, { only: ['materials'], adopt: { tag: true } });
        assert.equal(r.summary.stoppedAt, 'adopt', label);
        assert.match(r.summary.reason, /tag library/, label);
        assert.ok(noWrites(g), label);
    }
    // on the command line: the word alone, once, with the materials group
    for (const argv of [['--go', '--adopt', 'tag=123456'], ['--go', '--adopt', 'tag', '--adopt', 'tag'], ['--go', '--only', 'report', '--adopt', 'tag'], ['--adopt', 'tag'], ['--go', '--adopt', 'Tag']]) {
        assert.equal(await exitOf(argv), 2, argv.join(' '));
    }
});

test('the tagging step: an image that already carries the tag (written by a stopped run whose read-back did not show it yet) is a known result — nothing sent, the run goes on; elsewhere NO_CHANGE_NEEDED still stops it', async () => {
    const f = fake({ override: (argv) => (argv[1] === 'material-tags-set' ? noChange() : null) });
    const { summary, logs } = await go(f, { only: ['materials'] });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.ok(logs.some((l) => l.step === 'img-tag' && l.noChange === true));
    assert.equal(summary.steps.find((s) => s.id === 'img-tag').noChange, true);
    // the same answer where it is not declared stops the run (the rename of the image)
    const g = fake({ override: (argv) => (argv[1] === 'material-rename' ? noChange() : null) });
    const r = await go(g, { only: ['materials'] });
    assert.equal(r.summary.stoppedAt, 'img-rename');
    // and a write that is counted with NO_CHANGE_NEEDED is not "already as wanted"
    const h = fake({ override: (argv) => (argv[1] === 'material-tags-set' ? { status: 0, stdout: JSON.stringify({ executed: true, overall: 'NO_CHANGE', platformWrites: 1, items: [{ targetId: 'x', outcome: 'NO_CHANGE_NEEDED' }] }), stderr: '' } : null) });
    const w = await go(h, { only: ['materials'] });
    assert.equal(w.summary.stoppedAt, 'img-tag');
});

test('a RESUMED run (--adopt) makes nothing new by itself: a creating step whose object was not adopted stops the run BEFORE it sends anything (the slip of 2026-10-01: image 1 had been deleted, its upload ran again)', async () => {
    const f = fake();
    const b = madeEarlier(f, '7800000000000101', APPROVED2.img2);
    f.st.tags.add(APPROVED2.tag);
    const { summary, logs } = await go(f, { only: ['materials'], adopt: { M2: b, tag: true } });
    assert.equal(summary.ok, false);
    assert.equal(summary.stoppedAt, 'img-up-1');
    assert.match(summary.reason, /--create img-up-1 to allow it, or --skip img-up-1 to leave it out; nothing was sent/);
    assert.ok(noWrites(f), 'not one write command');
    assert.equal(f.st.calls.filter((x) => x[1] === 'asset-upload-image').length, 0);
    assert.deepEqual(summary.leftover.sort(), ['M2', 'tag']);
    assert.ok(!logs.some((l) => l.step === 'img-up-1' && l.exit !== undefined), 'the command was not run');
    // a run that adopts nothing is not a resumed run: its creating steps run as always
    const g = fake();
    assert.equal((await go(g, { only: ['report'] })).summary.ok, true);
    assert.equal(g.st.calls.filter((x) => x[1] === 'report-export-submit').length, 1);
    // the steps that make something are exactly these
    assert.deepEqual([...CREATING_STEPS].sort(), ['atlas-create', 'img-up-1', 'img-up-2', 'pkg-copy', 'pkg-create', 'plan-create', 'rep-submit', 'tag-create']);
    const all = buildSteps({ ids: {}, names: {}, text: {}, flags: {}, files: {}, now: NOW }, GROUPS);
    assert.deepEqual(all.filter((x) => x.creates).map((x) => x.id).sort(), [...CREATING_STEPS].sort());
    assert.ok(all.filter((x) => x.cleanup).every((x) => !x.creates), 'a deleting step never makes anything');
});

test('--skip leaves named steps out (logged as skipped); --create allows named creating steps in a resumed run; with both the run does exactly the deletes and the report group and ends at the baseline', async () => {
    const f = fake();
    const a = madeEarlier(f, '7800000000000100', APPROVED2.img1);
    const b = madeEarlier(f, '7800000000000101', APPROVED2.img2);
    f.st.tags.add(APPROVED2.tag);
    const { summary, logs } = await go(f, { only: MATERIALS_AND_REPORT, adopt: { M1: a, M2: b, tag: true }, skip: ['img-rename', 'img-tag', 'atlas-create'], create: ['rep-submit'] });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.deepEqual(summary.compare, {});
    const ran = f.st.calls.filter((x) => WRITE_COMMANDS.includes(x[1])).map((x) => x[1]);
    assert.deepEqual(ran, ['material-delete', 'material-delete', 'material-tag-delete', 'report-export-submit', 'report-download-delete']);
    for (const id of ['img-rename', 'img-tag', 'atlas-create']) assert.ok(logs.some((l) => l.step === id && l.skipped === true && l.by === '--skip'), id);
    assert.ok(logs.some((l) => l.step === 'atlas-delete' && l.skipped === true && l.by === undefined), 'the atlas delete has no atlas to delete: skipped by its own need, not by the option');
    assert.equal(f.st.images.size, 0);
    assert.equal(f.st.tags.size, 0);
    for (const id of ['img-rename', 'img-tag', 'atlas-create']) assert.deepEqual(summary.steps.find((x) => x.id === id), { id, skipped: true }, `${id} is in the record of the run as skipped`);
    // the report group is a first run of its own: in a resumed run its submit must be named too
    const g = fake();
    const c = madeEarlier(g, '7800000000000100', APPROVED2.img1);
    const d = madeEarlier(g, '7800000000000101', APPROVED2.img2);
    g.st.tags.add(APPROVED2.tag);
    const r = await go(g, { only: MATERIALS_AND_REPORT, adopt: { M1: c, M2: d, tag: true }, skip: ['img-rename', 'img-tag', 'atlas-create'] });
    assert.equal(r.summary.stoppedAt, 'rep-submit');
    assert.match(r.summary.reason, /--create rep-submit/);
    assert.equal(g.st.calls.filter((x) => x[1] === 'report-export-submit').length, 0);
    assert.equal(g.st.images.size, 0, 'what came before the report group was done and cleaned');
});

test('--skip and --create on the command line: real step ids, each once, --skip never a local or a deleting step, --create only for creating steps and only with --adopt; a valid line runs', async () => {
    const bad = [
        ['--skip', 'img-rename'], ['--go', '--skip', ''], ['--go', '--skip', 'nonsense'], ['--go', '--skip', 'img-rename,img-rename'], ['--go', '--skip', 'png-make'], ['--go', '--skip', 'img-delete-1'],
        ['--go', '--skip', 'tag-delete'], ['--go', '--cleanup-from', 'x.jsonl', '--skip', 'img-rename'],
        ['--go', '--create', 'img-up-1'], ['--go', '--adopt', 'M1=1234567', '--create', ''], ['--go', '--adopt', 'M1=1234567', '--create', 'img-rename'], ['--go', '--adopt', 'M1=1234567', '--create', 'img-up-2,img-up-2'],
        ['--adopt', 'M1=1234567', '--create', 'img-up-2'], ['--go', '--adopt', 'M1=1234567', '--skip', 'img-up-2', '--create', 'img-up-2'],
    ];
    for (const argv of bad) assert.equal(await exitOf(argv), 2, argv.join(' '));
    // --skip with --cleanup-from is refused for that, not for a ledger that cannot be read
    const ledgerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run2-skip-ledger-'));
    const ledger = path.join(ledgerDir, 'l.jsonl');
    fs.writeFileSync(ledger, `${JSON.stringify({ created: { key: 'X', id: '7800000000000002' } })}\n`);
    assert.equal(await exitOf(['--go', '--cleanup-from', ledger, '--skip', 'img-rename']), 2);
    assert.equal(fs.readdirSync(ledgerDir).length, 1, 'and nothing was made');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run2-skip-'));
    const f = fake();
    const a = madeEarlier(f, '7800000000000100', APPROVED2.img1);
    const b = madeEarlier(f, '7800000000000101', APPROVED2.img2);
    f.st.tags.add(APPROVED2.tag);
    const printed = [];
    const real = console.log;
    console.log = (x) => printed.push(x);
    let code;
    try { code = await main(['--go', '--only', 'materials', '--adopt', `M1=${a}`, '--adopt', `M2=${b}`, '--adopt', 'tag', '--skip', 'img-rename,img-tag,atlas-create', '--pause-ms', '0'], { outDir: dir, runDy: f.dy, sleep: async () => {}, now: () => NOW }); } finally { console.log = real; }
    assert.equal(code, 0);
    assert.equal(JSON.parse(printed.at(-1)).ok, true);
    assert.deepEqual(f.st.calls.filter((x) => WRITE_COMMANDS.includes(x[1])).map((x) => x[1]), ['material-delete', 'material-delete', 'material-tag-delete']);
});

test('--adopt needs the group of the object: M1 M2 A1 with materials, T with report — in run() and on the command line', async () => {
    const f = fake();
    f.st.downloads.set('7800000000000300', 'a.csv');
    const r = await go(f, { only: ['materials'], adopt: { T: '7800000000000300' } });
    assert.equal(r.summary.stoppedAt, 'adopt');
    assert.match(r.summary.reason, /report group/);
    assert.ok(noWrites(f));
    assert.equal(await exitOf(['--go', '--only', 'materials', '--adopt', 'T=7800000000000300']), 2);
    assert.equal(await exitOf(['--go', '--only', 'report', '--adopt', 'A1=7800000000000200']), 2);
    assert.equal(await exitOf(['--go', '--only', 'report', '--adopt', 'M2=7800000000000200']), 2);
});

test('--adopt refuses, before any command that writes, what it cannot prove: no such id, another name, the name on two images, a library that cannot be read, a run without the materials group', async () => {
    const cases = {
        'no such id': (f) => { madeEarlier(f); return { M1: '7800000000000999' }; },
        'another name': (f) => ({ M1: madeEarlier(f, '7800000000000100', 'some other image') }),
        'the name on two images': (f) => { madeEarlier(f, '7800000000000101'); return { M1: madeEarlier(f) }; },
        'the id on an image of the other upload name': (f) => ({ M1: madeEarlier(f, '7800000000000100', APPROVED2.img2) }),
    };
    for (const [label, setup] of Object.entries(cases)) {
        const f = fake();
        const adopt = setup(f);
        const { summary, logs } = await go(f, { only: MATERIALS_AND_REPORT, adopt });
        assert.equal(summary.ok, false, label);
        assert.equal(summary.stoppedAt, 'adopt', label);
        assert.match(summary.reason, /nothing is adopted/, label);
        assert.ok(noWrites(f), `${label}: nothing was written`);
        assert.ok(!logs.some((l) => l.created), `${label}: nothing entered the ledger as made`);
    }
    // rows the stand-in's Map cannot make: the id listed twice (once under another name), and the id under another name while ANOTHER image carries the upload name
    const rowsOf = (...rows) => (argv) => (argv[1] === 'materials' && argv.includes('100') ? out(0, { reportedTotal: 6, rows }) : null);
    const id100 = '7800000000000100';
    for (const [label, rows] of Object.entries({
        'the id twice, once under another name': [{ materialId: id100, fileName: APPROVED2.img1 }, { materialId: id100, fileName: 'another name' }],
        'the id under another name, the upload name on another image': [{ materialId: id100, fileName: 'another name' }, { materialId: '7800000000000101', fileName: APPROVED2.img1 }],
        'the id twice under the right name': [{ materialId: id100, fileName: APPROVED2.img1 }, { materialId: id100, fileName: APPROVED2.img1 }],
        'the upload name on the adopted id, the renamed name on ANOTHER image': [{ materialId: id100, fileName: APPROVED2.img1 }, { materialId: '7800000000000101', fileName: APPROVED2.img1Renamed }],
    })) {
        const f = fake({ override: rowsOf(...rows) });
        const r = await go(f, { only: MATERIALS_AND_REPORT, adopt: { M1: id100 } });
        assert.equal(r.summary.stoppedAt, 'adopt', label);
        assert.match(r.summary.reason, /it must be exactly one/, label);
        assert.ok(noWrites(f), label);
    }
    // a read that exited with an error is not believed even when it printed rows that would have matched
    const failing = fake({ override: (argv) => (argv[1] === 'materials' && argv.includes('100') ? { status: 1, stdout: JSON.stringify({ rows: [{ materialId: id100, fileName: APPROVED2.img1 }] }), stderr: 'boom' } : null) });
    const fr = await go(failing, { only: MATERIALS_AND_REPORT, adopt: { M1: id100 } });
    assert.equal(fr.summary.stoppedAt, 'adopt');
    assert.match(fr.summary.reason, /could not be read/);
    assert.ok(noWrites(failing));
    const unread = fake({ override: (argv) => (argv[1] === 'materials' && argv.includes('100') ? out(1) : null) }); // the read of the adoption asks for 100 rows; the baseline's asks for one
    const id = madeEarlier(unread);
    const r = await go(unread, { only: MATERIALS_AND_REPORT, adopt: { M1: id } });
    assert.equal(r.summary.stoppedAt, 'adopt');
    assert.match(r.summary.reason, /could not be read/);
    assert.ok(noWrites(unread));
    const g = fake();
    const w = await go(g, { only: ['plan'], adopt: { M1: madeEarlier(g) } });
    assert.equal(w.summary.stoppedAt, 'adopt');
    assert.match(w.summary.reason, /materials group/);
    assert.ok(noWrites(g));
});

test('--adopt on the command line: M1 or M2 with a materialId, each once, with --go and the materials group and without --cleanup-from; a valid line runs', async () => {
    for (const argv of [['--go', '--adopt', 'M3=1234567'], ['--go', '--adopt', 'M1'], ['--go', '--adopt', 'M1='], ['--go', '--adopt', 'M1=abc'], ['--go', '--adopt', 'M1=12345'],
        ['--go', '--adopt', 'M1=1234567', '--adopt', 'M1=1234568'], ['--adopt', 'M1=1234567'], ['--go', '--only', 'plan,audience', '--adopt', 'M1=1234567'],
        ['--go', '--cleanup-from', 'x.jsonl', '--adopt', 'M1=1234567'], ['--go', '--adopt']]) {
        assert.equal(await exitOf(argv), 2, argv.join(' '));
    }
    // --cleanup-from with a ledger that exists is refused for --adopt, not for the missing file
    const dirL = fs.mkdtempSync(path.join(os.tmpdir(), 'run2-adopt-ledger-'));
    const ledger = path.join(dirL, 'l.jsonl');
    fs.writeFileSync(ledger, `${JSON.stringify({ created: { key: 'X', id: '7800000000000002' } })}\n`);
    const before = fs.readdirSync(dirL).length;
    assert.equal(await exitOf(['--go', '--cleanup-from', ledger, '--adopt', 'M1=1234567']), 2);
    assert.equal(fs.readdirSync(dirL).length, before, 'and nothing was made');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run2-adopt-'));
    const f = fake();
    const id = madeEarlier(f);
    const printed = [];
    const real = console.log;
    console.log = (x) => printed.push(x);
    let code;
    try { code = await main(['--go', '--only', 'materials,report', '--adopt', `M1=${id}`, '--create', ALL_CREATES.join(','), '--pause-ms', '0'], { outDir: dir, runDy: f.dy, sleep: async () => {}, now: () => NOW }); } finally { console.log = real; }
    assert.equal(code, 0);
    const final = JSON.parse(printed.at(-1));
    assert.equal(final.ok, true);
    assert.ok(fs.readFileSync(final.ledger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).some((l) => l.created?.id === id && l.adopted));
});

// ---- the identity the session must have, from a private file: the child's environment only ----

const SHOP = '987654321';
const AAVID = '6100000000000777';
const identityFile = (content, mode = 0o600) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'run2-identity-')), 'identity.json');
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content), { mode });
    fs.chmodSync(file, mode);
    return file;
};

test('readIdentityFile: a private regular file with a shopId and an aavid in digits; every refusal is said without the values', () => {
    assert.deepEqual(readIdentityFile(identityFile({ shopId: SHOP, aavid: AAVID, more: 'ignored' })), { shopId: SHOP, aavid: AAVID });
    const refusals = [
        [path.join(os.tmpdir(), 'run2-identity-missing.json'), /could not be read \(ENOENT\)/],
        [identityFile({ shopId: SHOP, aavid: AAVID }, 0o644), /must not be readable by group or others/],
        [identityFile({ shopId: SHOP, aavid: AAVID }, 0o640), /must not be readable by group or others/],
        [identityFile('not json'), /is not JSON/],
        [identityFile({ aavid: AAVID }), /no usable shopId/],
        [identityFile({ shopId: 'abc', aavid: AAVID }), /no usable shopId/],
        [identityFile({ shopId: '123', aavid: AAVID }), /no usable shopId/],
        [identityFile({ shopId: SHOP }), /no usable aavid/],
        [identityFile({ shopId: SHOP, aavid: '12ab' }), /no usable aavid/],
        [identityFile({ shopId: 123456789, aavid: AAVID }), null],
    ];
    for (const [file, pattern] of refusals) {
        const r = readIdentityFile(file);
        if (pattern === null) { assert.deepEqual(r, { shopId: '123456789', aavid: AAVID }, 'a number is read as its digits'); continue; }
        assert.equal(typeof r, 'string', String(pattern));
        assert.match(r, pattern);
        assert.ok(!r.includes(SHOP) && !r.includes(AAVID), 'the words never carry a value');
    }
    assert.match(readIdentityFile(path.dirname(identityFile({ shopId: SHOP, aavid: AAVID }))), /not a regular file/);
});

test('--identity-from: every command the run starts gets the identity in ITS environment and nowhere else; no ledger line, step file, result or printed line carries it; the verdict each command reports is in the ledger', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run2-identity-main-'));
    const f = fake();
    // every answer carries an identity verdict, as a command that was given an expectation does
    const dy = (argv, options) => {
        const res = f.dy(argv, options);
        const json = JSON.parse(res.stdout || 'null');
        return json ? { ...res, stdout: JSON.stringify({ ...json, transport: { ...json.transport, identity: { verdict: 'MATCH' } } }) } : res;
    };
    const printed = [];
    const real = console.log;
    console.log = (x) => printed.push(x);
    let code;
    try { code = await main(['--go', '--pause-ms', '0', '--identity-from', identityFile({ shopId: SHOP, aavid: AAVID })], { outDir: dir, runDy: dy, sleep: async () => {}, now: () => NOW }); } finally { console.log = real; }
    assert.equal(code, 0);
    assert.equal(f.st.envs.length, f.st.calls.length);
    assert.ok(f.st.envs.length >= 39, 'the baselines, the commands: reads and writes alike');
    for (const env of f.st.envs) {
        assert.equal(env.DY_EXPECT_SHOP_ID, SHOP);
        assert.equal(env.DY_EXPECT_AAVID, AAVID);
    }
    assert.ok(f.st.calls.every((a) => !a.includes(SHOP) && !a.includes(AAVID) && !a.includes('--expect-shop-id')), 'never on a command line');
    const final = JSON.parse(printed.at(-1));
    const everything = [printed.join('\n'), fs.readFileSync(final.ledger, 'utf8'), fs.readFileSync(final.record, 'utf8'), ...fs.readdirSync(final.stepFiles).map((n) => fs.readFileSync(path.join(final.stepFiles, n), 'utf8'))].join('\n');
    assert.ok(!everything.includes(SHOP) && !everything.includes(AAVID), 'the identity is in no output of the run');
    const lines = fs.readFileSync(final.ledger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.ok(lines.some((l) => l.step === 'identity'), 'the ledger says the check was on');
    assert.ok(lines.filter((l) => l.id && l.identity === 'MATCH').length >= 21, 'the verdict of each command');
    // without the option nothing is handed over
    const g = fake();
    await go(g, { only: ['report'] });
    assert.ok(g.st.envs.every((env) => env === undefined));
});

test('--identity-from and --expect-shop-id do not mix; a bad file is a usage error before anything runs', async () => {
    const good = identityFile({ shopId: SHOP, aavid: AAVID });
    for (const argv of [['--go', '--identity-from', good, '--expect-shop-id', '123456789'], ['--go', '--identity-from', ''], ['--go', '--identity-from', identityFile({ shopId: SHOP, aavid: AAVID }, 0o644)],
        ['--go', '--identity-from', identityFile('nope')], ['--go', '--identity-from', path.join(os.tmpdir(), 'run2-no-such-identity.json')]]) {
        assert.equal(await exitOf(argv), 2, argv.join(' ').replace(good, '<file>'));
    }
});

test('the expected identity given on the command line is not written to a step file either', async () => {
    assert.deepEqual(maskedArgv(['qianchuan', 'x', '--expect-shop-id', '123456789', '--expect-aavid', '6100000000000777', '--expect-user-id', '5550001', '--id', '7800000000000001']),
        ['qianchuan', 'x', '--expect-shop-id', '<expected id>', '--expect-aavid', '<expected id>', '--expect-user-id', '<expected id>', '--id', '7800000000000001']);
    const saved = [];
    const f = fake();
    await go(f, { only: ['report'], expectShopId: '123456789' }, { saveStep: (id, payload) => saved.push(payload) });
    assert.ok(saved.length > 0 && saved.every((p) => p.argv.includes('<expected id>')));
    assert.ok(!JSON.stringify(saved).includes('123456789'));
});

test('under the test runner --go refuses unless the caller hands over a stand-in dy AND an output directory: the real dy and the real evidence directory are never reached from a test (the env is made hermetic here so that even a missing guard would reach nothing)', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'run2-guard-'));
    const saved = { HOME: process.env.HOME, DY_CDP_ENDPOINT: process.env.DY_CDP_ENDPOINT, DY_SESSION_FILE: process.env.DY_SESSION_FILE };
    process.env.HOME = home;
    process.env.DY_CDP_ENDPOINT = 'http://127.0.0.1:9';
    process.env.DY_SESSION_FILE = path.join(home, 'no-session.json');
    try {
        assert.equal(await exitOf(['--go', '--pause-ms', '0']), 2, 'nothing injected');
        const f = fake();
        assert.equal(await main(['--go', '--pause-ms', '0'], { runDy: f.dy, sleep: async () => {}, now: () => NOW }), 2, 'a stand-in dy but no output directory');
        assert.equal(f.st.calls.length, 0, 'and it was not called');
        assert.equal(await exitOf(['--go', '--pause-ms', '0', '--identity-from', identityFile({ shopId: SHOP, aavid: AAVID })]), 2, 'an identity file does not change that');
        const outDir = path.join(home, 'out');
        assert.equal(await main(['--go', '--pause-ms', '0'], { outDir, sleep: async () => {}, now: () => NOW }), 2, 'an output directory but no stand-in dy');
        assert.deepEqual(fs.readdirSync(home).filter((n) => n !== 'out' && !n.endsWith('.json')), [], 'nothing was written under the home directory');
        assert.equal(fs.existsSync(outDir), false, 'not even the output directory was made');
    } finally {
        for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    // with both injected the run goes (the tests above do this all the time)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run2-guard-ok-'));
    const g = fake();
    const real = console.log;
    console.log = () => {};
    let code;
    try { code = await main(['--go', '--only', 'report', '--pause-ms', '0'], { outDir: dir, runDy: g.dy, sleep: async () => {}, now: () => NOW }); } finally { console.log = real; }
    assert.equal(code, 0);
});
