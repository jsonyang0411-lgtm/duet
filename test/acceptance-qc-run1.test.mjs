import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPROVED, RESUMABLE_AFTER, approvedAweme, buildSteps, checkResumeState, describePlan, expectedAfter, fingerprint, loadReference, main, run } from '../tools/acceptance-qc-run1.mjs';

// The approved Douyin account is an account identifier: it is not in the runner's code but in a file outside the repository. Here it is a made-up id in a temporary file.
const APPROVED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-qc-run1-'));
const TEST_AWEME = '7700000000000001';
const APPROVED_FILE = path.join(APPROVED_DIR, 'approved-objects.json');
fs.writeFileSync(APPROVED_FILE, JSON.stringify({ aweme: TEST_AWEME }));
process.env.DY_ACCEPT_APPROVED_FILE = APPROVED_FILE;

// The acceptance runner against a stand-in for `dy`: nothing here contacts anything. Plan ids are made up.
const BASE = ['1000000000000101', '1000000000000102', '1000000000000103'];
const A = '8800000000000001';
const B = '8800000000000002';

const row = (id) => ({ id, name: `n${id}`, marGoal: 1, smartBidType: 0, budget: '300', budgetMode: 0, roi2Goal: 2.5, startTime: '1', endTime: '2', products: [{ id: `p${id}` }], status: { switch: 'on' } });
const ok = (extra = {}) => ({ status: 0, stdout: JSON.stringify({ executed: true, overall: 'VERIFIED', platformWrites: 1, items: [{ targetId: 'x', outcome: 'VERIFIED_SUCCESS' }], transport: { platformRequests: 4 }, ...extra }), stderr: '' });
const refused = () => ({ status: 1, stdout: JSON.stringify({ executed: true, overall: 'FAILED', platformWrites: 0, items: [{ targetId: 'x', outcome: 'FAILED' }] }), stderr: '' });
const out = (status, json = null) => ({ status, stdout: json ? JSON.stringify(json) : '', stderr: '' });

/** A fake platform + dy: `plans` is the live list; `override(argv, calls)` may answer a call itself. */
function fake({ base = BASE, override = () => null, rowFor = row } = {}) {
    const state = { plans: new Map(base.map((id) => [id, rowFor(id)])), calls: [], tag: false };
    const dy = (argv) => {
        state.calls.push(argv);
        const o = override(argv, state);
        if (o) return o;
        const [, cmd] = argv;
        const flag = (n) => argv[argv.indexOf(n) + 1];
        if (cmd === 'uni-campaigns') {
            const view = flag('--view'), bid = flag('--bid');
            const rows = view === 'product' && bid === 'custom' ? [...state.plans.values()] : [];
            return out(0, { listings: [{ complete: true, rows }] });
        }
        if (cmd === 'plan-create-uni-product') {
            const id = flag('--name').includes('计划A') ? A : B;
            state.plans.set(id, row(id));
            return ok({ created: { adId: id } });
        }
        if (cmd === 'plan-delete') { for (const id of flag('--id').split(',')) state.plans.delete(id); return ok(); }
        if (cmd === 'material-tag-create') { state.tag = true; return ok(); }
        if (cmd === 'material-tags') return out(0, { total: state.tag ? 1 : 0, rows: [] });
        if (cmd === 'material-tag-delete') { state.tag = false; return ok(); }
        return ok();
    };
    return { dy, state };
}
const go = (f, opts = {}, extraDeps = {}) => { const logs = []; return run({ pauseMs: 0, ...opts }, { runDy: f.dy, sleep: async () => {}, log: (o) => logs.push(o), ...extraDeps }).then((summary) => ({ summary, logs })); };
const cmds = (f) => f.state.calls.map((a) => a[1]);

// the two test plans as the list shows them after the approved steps up to aigc-A (A renamed, 400 / 2.6, ends 2026-10-09; B as created; both paused)
const planA = (patch = {}) => ({ id: A, name: APPROVED.renamedA, marGoal: 1, smartBidType: 0, budget: '40000000', budgetYuan: 400, budgetMode: 0, roi2Goal: 2.6, startTime: '2026-10-07 00:00:00', endTime: '2026-10-09 23:59:59', products: [{ id: 'pA' }], status: { switch: 'off' }, ...patch });
const planB = (patch = {}) => ({ id: B, name: APPROVED.nameB, marGoal: 1, smartBidType: 0, budget: '30000000', budgetYuan: 300, budgetMode: 0, roi2Goal: 2.5, startTime: '2026-10-07 00:00:00', endTime: '2026-10-08 23:59:59', products: [{ id: 'pB' }], status: { switch: 'off' }, ...patch });
/** The stand-in account as a resume finds it: the existing plans plus A and B in the state the earlier steps left (null: that plan is not there). */
function fakeResume({ a = planA(), b = planB(), ...rest } = {}) {
    const f = fake(rest);
    if (a) f.state.plans.set(A, a);
    if (b) f.state.plans.set(B, b);
    return f;
}
const noChangeAnswer = (writes = 0, status = 0) => ({ status, stdout: JSON.stringify({ executed: true, overall: 'NO_CHANGE', platformWrites: writes, items: [{ targetId: A, outcome: 'NO_CHANGE_NEEDED' }], transport: { platformRequests: 1 } }), stderr: '' });
const wrote = (f) => f.state.calls.filter((a) => a.includes('--execute'));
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

test('without --go the plan is printed and nothing runs; the plan has 14 business writes and every object is the approved one', async () => {
    const printed = [];
    const real = console.log;
    console.log = (s) => printed.push(s);
    try { assert.equal(await main([]), 0); } finally { console.log = real; }
    const plan = JSON.parse(printed.join('\n'));
    assert.match(plan.mode, /PLAN ONLY/);
    assert.equal(plan.businessWrites, 14);
    assert.deepEqual(plan.approvedObjects, { aweme: APPROVED.aweme, products: [APPROVED.productA, APPROVED.productB], tag: APPROVED.tag });
    assert.equal(plan.steps.filter((s) => s.writes > 0).length, 14);
    const text = JSON.stringify(plan.steps);
    assert.ok(text.includes('plan-create-uni-product') && text.includes('plan-delete') && text.includes('material-tag-delete'));
    assert.equal(describePlan({ tags: false }).writes, 12);
});

test('bad arguments are usage errors (exit 2) before anything is run', async () => {
    const errs = [];
    const real = console.error;
    console.error = (s) => errs.push(s);
    try {
        for (const argv of [['--bogus'], ['--expect-shop-id', 'abc'], ['--pause-ms', '-1'], ['--cleanup'], ['--cleanup', '', '--go']]) assert.equal(await main(argv), 2, argv.join(' '));
    } finally { console.error = real; }
});

test('the happy path: the approved commands in order, every write command once with --execute and no other command with it, the baseline plans never named, everything ends clean', async () => {
    const f = fake();
    const { summary } = await go(f);
    assert.equal(summary.ok, true, JSON.stringify(summary.reason));
    assert.equal(summary.stoppedAt, null);
    assert.equal(summary.writesSent, 14);
    assert.deepEqual(summary.leftover, { plans: [], tag: false });
    assert.deepEqual(summary.baseline.changed, []);
    // the order of the commands that were run (reads of the baseline come first and last)
    const seq = f.state.calls.filter((a) => a[1] !== 'uni-campaigns').map((a) => a[1]);
    assert.deepEqual(seq, ['plan-create-uni-product', 'plan-create-uni-product', 'plan-switch', 'plan-switch', 'plan-switch', 'plan-rename', 'plan-budget', 'plan-roi', 'plan-edit-schedule', 'plan-edit-aigc', 'plan-budget', 'plan-delete', 'material-tag-create', 'material-tags', 'material-tag-delete']);
    const writers = f.state.calls.filter((a) => a.includes('--execute'));
    assert.equal(writers.length, 14);
    assert.ok(f.state.calls.filter((a) => !a.includes('--execute')).every((a) => ['uni-campaigns', 'material-tags'].includes(a[1])), 'only reads go without --execute');
    for (const a of f.state.calls) for (const id of BASE) assert.ok(!a.join(' ').includes(id) || a[1] === 'uni-campaigns', `a baseline plan id was named in ${a[1]}`);
    // the exact objects
    const create = f.state.calls.filter((a) => a[1] === 'plan-create-uni-product');
    assert.deepEqual(create[0].slice(2, 16), ['--name', APPROVED.nameA, '--aweme', APPROVED.aweme, '--product', APPROVED.productA, '--bid', 'custom', '--budget', '300', '--roi', '2.5', '--start', '2026-10-07']);
    assert.ok(create[1].includes(APPROVED.productB));
    const batchPause = f.state.calls.find((a) => a[1] === 'plan-switch');
    assert.equal(batchPause[batchPause.indexOf('--id') + 1], `${A},${B}`);
    const batchBudget = f.state.calls.filter((a) => a[1] === 'plan-budget')[1];
    assert.deepEqual(batchBudget.slice(2, 6), ['--id', `${A},${B}`, '--to', '500']);
    assert.deepEqual(f.state.calls.find((a) => a[1] === 'plan-delete').slice(2, 4), ['--id', `${A},${B}`]);
    assert.deepEqual(f.state.calls.find((a) => a[1] === 'material-tag-create').slice(2, 4), ['--name', APPROVED.tag]);
});

test('--expect-shop-id is handed to every command, reads included; --no-tags leaves the tag steps out', async () => {
    const f = fake();
    const { summary } = await go(f, { expectShopId: '1234567', tags: false });
    assert.equal(summary.ok, true);
    assert.equal(summary.writesSent, 12);
    assert.ok(f.state.calls.every((a) => a[a.indexOf('--expect-shop-id') + 1] === '1234567'));
    assert.ok(!cmds(f).some((c) => c.startsWith('material-')));
});

test('B refused by the platform: no B, the batch steps are skipped or reduced to A, A is still deleted, the run still ends clean', async () => {
    const f = fake({ override: (argv) => (argv[1] === 'plan-create-uni-product' && argv.includes(APPROVED.nameB) ? refused() : null) });
    const { summary, logs } = await go(f, { tags: false });
    assert.equal(summary.ok, true);
    assert.ok(logs.some((l) => l.step === 'create-B' && l.refused));
    const pause = f.state.calls.find((a) => a[1] === 'plan-switch');
    assert.equal(pause[pause.indexOf('--id') + 1], A, 'only A is paused');
    assert.ok(logs.some((l) => l.step === 'budget-both' && l.skipped));
    assert.equal(f.state.calls.find((a) => a[1] === 'plan-delete')[3], A);
    assert.equal(summary.writesSent, 10, 'create A, pause, start, pause, rename, budget, roi, schedule, aigc, delete');
});

test('the start refused by the platform pre-check is a known outcome: pause-A is skipped, the run goes on', async () => {
    const f = fake({ override: (argv) => (argv[1] === 'plan-switch' && argv.includes('on') ? refused() : null) });
    const { summary, logs } = await go(f, { tags: false });
    assert.equal(summary.ok, true);
    assert.ok(logs.some((l) => l.step === 'pause-A' && l.skipped));
    assert.equal(f.state.calls.filter((a) => a[1] === 'plan-switch').length, 2, 'the batch pause and the refused start only');
});

test('a wall, a login problem or an identity mismatch (76 / 77 / 79) stops at once: nothing more is sent, no cleanup is attempted, the leftover plans are named', async () => {
    for (const code of [76, 77, 79]) {
        const f = fake({ override: (argv) => (argv[1] === 'plan-rename' ? out(code) : null) });
        const { summary, logs } = await go(f);
        assert.equal(summary.ok, false);
        assert.equal(summary.stoppedAt, 'rename-A');
        assert.match(summary.reason, new RegExp(`exit ${code} \\(a wall, a login problem or an identity mismatch\\)`), 'it is read as a wall, not as "an unexpected result"');
        assert.ok(logs.some((l) => l.step === 'rename-A' && l.exit === code && l.wall === true));
        assert.deepEqual(summary.leftover.plans, [A, B]);
        assert.ok(!cmds(f).includes('plan-delete') && !cmds(f).includes('plan-budget'), `code ${code}: nothing after the stop`);
    }
});

test('an unexpected outcome (INDETERMINATE) stops without any further write and without an automatic cleanup', async () => {
    const f = fake({ override: (argv) => (argv[1] === 'plan-budget' ? { status: 1, stdout: JSON.stringify({ executed: true, platformWrites: 1, items: [{ outcome: 'INDETERMINATE' }] }), stderr: '' } : null) });
    const { summary } = await go(f);
    assert.equal(summary.ok, false);
    assert.equal(summary.stoppedAt, 'budget-A');
    assert.deepEqual(summary.leftover.plans, [A, B]);
    assert.ok(!cmds(f).includes('plan-roi') && !cmds(f).includes('plan-delete') && !cmds(f).includes('material-tag-create'));
});

test('a created id that was already in the account stops the run before anything touches it', async () => {
    const f = fake({ override: (argv) => (argv[1] === 'plan-create-uni-product' ? ok({ created: { adId: BASE[0] } }) : null) });
    const { summary } = await go(f);
    assert.equal(summary.ok, false);
    assert.equal(summary.stoppedAt, 'create-A');
    assert.ok(!cmds(f).includes('plan-switch'), 'nothing is done to the plan of an existing id');
});

test('an empty baseline or an incomplete list stops before any write', async () => {
    let f = fake({ base: [] });
    let r = await go(f);
    assert.equal(r.summary.stoppedAt, 'baseline');
    assert.ok(!cmds(f).includes('plan-create-uni-product'));
    f = fake({ override: (argv) => (argv[1] === 'uni-campaigns' ? out(0, { listings: [{ complete: false, rows: [] }] }) : null) });
    r = await go(f);
    assert.equal(r.summary.stoppedAt, 'baseline');
    assert.ok(!cmds(f).includes('plan-create-uni-product'));
});

test('the final comparison reports a changed existing plan and a leftover new one', async () => {
    const f = fake({ override: (argv, st) => {
        if (argv[1] === 'plan-delete') { const id = argv[argv.indexOf('--id') + 1].split(',')[0]; st.plans.delete(id); st.plans.get(BASE[1]).budget = '999'; return ok(); }
        return null;
    } });
    const { summary } = await go(f, { tags: false });
    assert.equal(summary.ok, false);
    assert.deepEqual(summary.baseline.changed, [BASE[1]]);
    assert.deepEqual(summary.baseline.newOnes, [B], 'B was not deleted by the stand-in');
    assert.match(summary.reason, /differ from the baseline/);
});

test('--cleanup deletes only plans that are in the account now with the approved test-plan name, and ids that look like plan ids', async () => {
    let f = fake();
    f.state.plans.set(A, { ...row(A), name: APPROVED.nameA });
    let r = await go(f, { cleanup: [A] });
    assert.equal(r.summary.ok, true);
    const del = f.state.calls.find((a) => a[1] === 'plan-delete');
    assert.deepEqual(del.slice(2, 4), ['--id', A]);
    assert.ok(del.includes('--execute'));
    f = fake();
    r = await go(f, { cleanup: [BASE[0]] });
    assert.equal(r.summary.stoppedAt, 'cleanup');
    assert.ok(!cmds(f).includes('plan-delete'), 'an existing business plan (another name) is never deleted by the cleanup');
    f = fake();
    r = await go(f, { cleanup: ['123'] });
    assert.equal(r.summary.stoppedAt, 'cleanup');
    assert.ok(!cmds(f).includes('plan-delete'));
    f = fake();
    r = await go(f, { cleanup: [A] });
    assert.equal(r.summary.stoppedAt, 'cleanup', 'an id that is not in the account is refused too');
    assert.ok(!cmds(f).includes('plan-delete'));
});

test('every step of the plan is one of the approved commands with the approved values (the plan data is the approval)', () => {
    const steps = buildSteps({ ids: { A, B }, flags: { started: true } });
    assert.deepEqual(steps.map((s) => s.id), ['create-A', 'create-B', 'pause-both', 'start-A', 'pause-A', 'rename-A', 'budget-A', 'roi-A', 'schedule-A', 'aigc-A', 'budget-both', 'delete-all']);
    assert.equal(steps.reduce((n, s) => n + s.writes, 0), 12);
    const allowed = new Set(['plan-create-uni-product', 'plan-switch', 'plan-rename', 'plan-budget', 'plan-roi', 'plan-edit-schedule', 'plan-edit-aigc', 'plan-delete']);
    for (const s of steps) { const a = s.argv(); assert.equal(a[0], 'qianchuan'); assert.ok(allowed.has(a[1]), a[1]); assert.ok(!a.includes('--execute'), 'the runner adds --execute itself'); }
    assert.ok(steps.find((s) => s.id === 'aigc-A').refusalOk && steps.find((s) => s.id === 'start-A').refusalOk && steps.find((s) => s.id === 'create-B').refusalOk);
    assert.ok(!steps.find((s) => s.id === 'create-A').refusalOk && !steps.find((s) => s.id === 'delete-all').refusalOk);
    assert.deepEqual(steps.filter((s) => s.noChangeOk).map((s) => s.id), ['aigc-A'], 'only the AIGC step has "already as wanted" as a known outcome');
});

test('aigc-A that finds AIGC already on (NO_CHANGE_NEEDED, exit 0, no write) is a known outcome: nothing is written, the run goes on and ends clean with 13 writes', async () => {
    const f = fake({ override: (argv) => (argv[1] === 'plan-edit-aigc' ? noChangeAnswer() : null) });
    const { summary, logs } = await go(f);
    assert.equal(summary.ok, true, String(summary.reason));
    assert.equal(summary.stoppedAt, null);
    assert.equal(summary.writesSent, 13, 'the 14 approved writes minus the AIGC one that was not needed');
    assert.ok(logs.some((l) => l.step === 'aigc-A' && l.noChange === true));
    assert.equal(summary.steps.find((s) => s.id === 'aigc-A').noChange, true);
    assert.ok(cmds(f).includes('plan-delete') && cmds(f).includes('material-tag-delete'), 'the sequence goes on to its end');
});

test('NO_CHANGE_NEEDED is a known outcome for aigc-A only, and only as exit 0 with no write counted: elsewhere, with a write, or with exit 1 the run stops', async () => {
    let f = fake({ override: (argv) => (argv[1] === 'plan-rename' ? noChangeAnswer() : null) });
    let r = await go(f);
    assert.equal(r.summary.stoppedAt, 'rename-A');
    assert.ok(!cmds(f).includes('plan-budget') && !cmds(f).includes('plan-delete'), 'nothing is sent after it');
    f = fake({ override: (argv) => (argv[1] === 'plan-edit-aigc' ? noChangeAnswer(1) : null) });
    r = await go(f);
    assert.equal(r.summary.stoppedAt, 'aigc-A', 'a write was counted: not "nothing to write"');
    assert.ok(!cmds(f).includes('plan-delete'));
    f = fake({ override: (argv) => (argv[1] === 'plan-edit-aigc' ? noChangeAnswer(0, 1) : null) });
    r = await go(f);
    assert.equal(r.summary.stoppedAt, 'aigc-A', 'exit 1 is not a known outcome');
    assert.ok(!cmds(f).includes('plan-delete'));
    // an answer that is not "nothing to write" for every item is not it either
    const mixed = { status: 0, stdout: JSON.stringify({ executed: true, platformWrites: 0, items: [{ outcome: 'NO_CHANGE_NEEDED' }, { outcome: 'VERIFIED_SUCCESS' }] }), stderr: '' };
    f = fake({ override: (argv) => (argv[1] === 'plan-edit-aigc' ? mixed : null) });
    r = await go(f);
    assert.equal(r.summary.stoppedAt, 'aigc-A');
    assert.ok(!cmds(f).includes('plan-delete'));
    const none = { status: 0, stdout: JSON.stringify({ executed: true, platformWrites: 0, items: [] }), stderr: '' };
    f = fake({ override: (argv) => (argv[1] === 'plan-edit-aigc' ? none : null) });
    r = await go(f);
    assert.equal(r.summary.stoppedAt, 'aigc-A', 'no item at all is not "already as wanted"');
});

test('--resume … --after aigc-A goes on with the approved steps that are left and nothing else; the plans to leave alone are all but the two test plans', async () => {
    const f = fakeResume();
    const { summary, logs } = await go(f, { resume: [A, B], after: 'aigc-A' });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.equal(summary.writesSent, 4);
    assert.deepEqual(f.state.calls.filter((a) => a[1] !== 'uni-campaigns').map((a) => a[1]), ['plan-budget', 'plan-delete', 'material-tag-create', 'material-tags', 'material-tag-delete']);
    const budget = f.state.calls.find((a) => a[1] === 'plan-budget');
    assert.deepEqual(budget.slice(2, 6), ['--id', `${A},${B}`, '--to', '500']);
    assert.ok(budget.includes('--execute'));
    assert.deepEqual(f.state.calls.find((a) => a[1] === 'plan-delete').slice(2, 4), ['--id', `${A},${B}`]);
    assert.equal(wrote(f).length, 4);
    assert.ok(wrote(f).every((a) => ['plan-budget', 'plan-delete', 'material-tag-create', 'material-tag-delete'].includes(a[1])));
    assert.deepEqual(summary.baseline, { before: BASE.length, after: BASE.length, changed: [], newOnes: [] });
    assert.ok(logs.some((l) => l.step === 'resume' && l.after === 'aigc-A' && l.existing === BASE.length));
    for (const a of f.state.calls) for (const id of BASE) assert.ok(!a.join(' ').includes(id) || a[1] === 'uni-campaigns', `a baseline plan id was named in ${a[1]}`);
});

test('--resume with one id (B was refused at the create): the batch budget is skipped, A alone is deleted, the run ends clean', async () => {
    const f = fakeResume({ b: null });
    const { summary, logs } = await go(f, { resume: [A], after: 'aigc-A' });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.ok(logs.some((l) => l.step === 'budget-both' && l.skipped));
    assert.equal(f.state.calls.find((a) => a[1] === 'plan-delete')[3], A);
    assert.equal(summary.writesSent, 3, 'delete, tag create, tag delete');
});

test('--resume after another step goes on from the step after it (the model of the earlier steps is each step\'s own change)', async () => {
    const f = fakeResume({ a: planA({ name: APPROVED.renamedA, budgetYuan: 300, roi2Goal: 2.5, endTime: '2026-10-08 23:59:59' }) });
    const { summary } = await go(f, { resume: [A, B], after: 'rename-A', tags: false });
    assert.equal(summary.ok, true, String(summary.reason));
    assert.deepEqual(f.state.calls.filter((a) => a[1] !== 'uni-campaigns').map((a) => a[1]), ['plan-budget', 'plan-roi', 'plan-edit-schedule', 'plan-edit-aigc', 'plan-budget', 'plan-delete']);
    const g = fakeResume({ a: planA({ budgetYuan: 500 }), b: planB({ budgetYuan: 500 }) });
    const r = await go(g, { resume: [A, B], after: 'budget-both', tags: false });
    assert.equal(r.summary.ok, true, String(r.summary.reason));
    assert.deepEqual(g.state.calls.filter((a) => a[1] !== 'uni-campaigns').map((a) => a[1]), ['plan-delete']);
});

test('--resume sends nothing when a plan is missing or is not as the approved steps leave it (name, budget, ROI, end, switch, kind); the problem names fields and ids, never their values', async () => {
    const cases = [
        ['A is not in the account', { a: null }, /A \(\d+\): not in the account/],
        ['B is not in the account', { b: null }, /B \(\d+\): not in the account/],
        ['A has another name', { a: planA({ name: 'some other name' }) }, /A \(\d+\): name /],
        ['A is still at the old name', { a: planA({ name: APPROVED.nameA }) }, /A \(\d+\): name /],
        ['A has another budget', { a: planA({ budgetYuan: 300 }) }, /A \(\d+\): budget /],
        ['A has another ROI', { a: planA({ roi2Goal: 2.5 }) }, /A \(\d+\): roi /],
        ['A ends on another day', { a: planA({ endTime: '2026-10-08 23:59:59' }) }, /A \(\d+\): end /],
        ['A starts on another day', { a: planA({ startTime: '2026-10-08 00:00:00' }) }, /A \(\d+\): start /],
        ['A is on', { a: planA({ status: { switch: 'on' } }) }, /A \(\d+\): switch /],
        ['B is on', { b: planB({ status: { switch: 'on' } }) }, /B \(\d+\): switch /],
        ['B has another budget', { b: planB({ budgetYuan: 500 }) }, /B \(\d+\): budget /],
        ['A is another kind of plan', { a: planA({ marGoal: 2, smartBidType: 7 }) }, /A \(\d+\): marGoal, smartBidType /],
    ];
    for (const [label, rows, pattern] of cases) {
        const f = fakeResume(rows);
        const { summary } = await go(f, { resume: [A, B], after: 'aigc-A' });
        assert.equal(summary.stoppedAt, 'resume', label);
        assert.match(summary.reason, pattern, label);
        assert.match(summary.reason, /nothing was sent/, label);
        assert.equal(wrote(f).length, 0, `${label}: no command with --execute was run`);
        assert.ok(!summary.reason.includes(APPROVED.renamedA) && !summary.reason.includes('some other name') && !summary.reason.includes(APPROVED.nameB) && !summary.reason.includes(APPROVED.nameA), `${label}: no name in the reason`);
    }
});

test('--resume refuses ids that are not the test plans, duplicated or malformed ids, and a step that is not one to resume after — before anything is sent', async () => {
    for (const [label, resume, after, pattern] of [
        ['a business plan of the account', [BASE[0], B], 'aigc-A', /A \(\d+\): name/],
        ['a business plan as B', [A, BASE[1]], 'aigc-A', /B \(\d+\): name/],
        ['a short id', ['123'], 'aigc-A', /one or two distinct plan ids/],
        ['the same id twice', [A, A], 'aigc-A', /one or two distinct plan ids/],
        ['three ids', [A, B, BASE[0]], 'aigc-A', /one or two distinct plan ids/],
        ['no ids', [], 'aigc-A', /one or two distinct plan ids/],
        ['a step before the start / pause', [A, B], 'create-A', /must be one of rename-A/],
        ['a step before the start / pause (pause-both)', [A, B], 'pause-both', /must be one of rename-A/],
        ['the delete', [A, B], 'delete-all', /must be one of rename-A/],
        ['an unknown step', [A, B], 'nonsense', /must be one of rename-A/],
        ['no step', [A, B], undefined, /must be one of rename-A/],
    ]) {
        const f = fakeResume();
        const { summary } = await go(f, { resume, after });
        assert.equal(summary.stoppedAt, 'resume', label);
        assert.match(summary.reason, pattern, label);
        assert.equal(wrote(f).length, 0, `${label}: nothing with --execute`);
    }
    assert.deepEqual([...RESUMABLE_AFTER], ['rename-A', 'budget-A', 'roi-A', 'schedule-A', 'aigc-A', 'budget-both']);
});

test('--resume reads the baseline first: an incomplete list or a run with no other plan stops before any write', async () => {
    let f = fakeResume({ base: [] });
    let r = await go(f, { resume: [A, B], after: 'aigc-A' });
    assert.equal(r.summary.stoppedAt, 'baseline', 'the account holds only the two test plans: nothing to compare the rest with');
    assert.equal(wrote(f).length, 0);
    f = fakeResume({ override: (argv) => (argv[1] === 'uni-campaigns' ? out(0, { listings: [{ complete: false, rows: [] }] }) : null) });
    r = await go(f, { resume: [A, B], after: 'aigc-A' });
    assert.equal(r.summary.stoppedAt, 'baseline');
    assert.equal(wrote(f).length, 0);
});

test('--reference: the plans besides the two test plans must be exactly what the lists saved before the first create held — checked BEFORE any write, so "unchanged at the end" means since before the first create', async () => {
    const ref = (ids) => ({ ok: true, plans: new Map(ids.map((id) => [id, fingerprint(row(id))])) });
    let f = fakeResume();
    let r = await go(f, { resume: [A, B], after: 'aigc-A', referenceDir: '/saved' }, { loadReference: () => ref(BASE) });
    assert.equal(r.summary.ok, true, String(r.summary.reason));
    assert.equal(r.summary.baseline.reference, BASE.length);
    assert.equal(wrote(f).length, 4);
    const refused = async (label, loaded, pattern) => {
        const g = fakeResume();
        const res = await go(g, { resume: [A, B], after: 'aigc-A', referenceDir: '/saved' }, { loadReference: () => loaded });
        assert.equal(res.summary.stoppedAt, 'reference', label);
        assert.match(res.summary.reason, pattern, label);
        assert.match(res.summary.reason, /nothing was sent/, label);
        assert.equal(wrote(g).length, 0, `${label}: no write`);
    };
    // a plan that was different before the first create (or changed since, in a way the run did not make)
    const changed = ref(BASE); changed.plans.set(BASE[1], fingerprint({ ...row(BASE[1]), budget: '777' }));
    await refused('a plan changed', changed, new RegExp(`changed or gone: ${BASE[1]}; not in the reference: none`));
    // a plan that was in the lists and is gone
    await refused('a plan gone', ref([...BASE, '1000000000000199']), /changed or gone: 1000000000000199; not in the reference: none/);
    // a plan in the account that the lists did not hold
    await refused('a plan added', ref(BASE.slice(0, 2)), new RegExp(`changed or gone: none; not in the reference: ${BASE[2]}`));
    // and a plan that moves DURING the run is caught at the end against the run's own baseline
    f = fakeResume({ override: (argv, st) => { if (argv[1] === 'plan-delete') { st.plans.get(BASE[1]).budget = '999'; } return null; } });
    r = await go(f, { resume: [A, B], after: 'aigc-A', referenceDir: '/saved', tags: false }, { loadReference: () => ref(BASE) });
    assert.equal(r.summary.ok, false);
    assert.deepEqual(r.summary.baseline.changed, [BASE[1]]);
});

test('--reference that cannot be read stops before any write', async () => {
    const f = fakeResume();
    const { summary } = await go(f, { resume: [A, B], after: 'aigc-A', referenceDir: '/saved' }, { loadReference: () => ({ ok: false, why: 'the reference file uni-product-custom.json could not be read (ENOENT)' }) });
    assert.equal(summary.stoppedAt, 'reference');
    assert.equal(wrote(f).length, 0);
});

test('loadReference turns the four saved lists into fingerprints and refuses a missing, unreadable, incomplete or empty one', () => {
    const list = (rows, complete = true) => JSON.stringify({ listings: [{ complete, rows }] });
    const files = { 'uni-product-custom.json': list([row(BASE[0]), row(BASE[1])]), 'uni-product-nobid.json': list([row(BASE[2])]), 'uni-shop-custom.json': list([]), 'uni-shop-nobid.json': list([]) };
    const reader = (over = {}) => (file) => { const name = file.split('/').pop(); const v = { ...files, ...over }[name]; if (v === undefined) { const e = new Error('no'); e.code = 'ENOENT'; throw e; } return v; };
    const okRef = loadReference('/saved', reader());
    assert.equal(okRef.ok, true);
    assert.deepEqual([...okRef.plans.keys()], [BASE[0], BASE[1], BASE[2]]);
    assert.equal(okRef.plans.get(BASE[0]), fingerprint(row(BASE[0])));
    assert.match(loadReference('/saved', reader({ 'uni-shop-nobid.json': undefined })).why, /uni-shop-nobid\.json could not be read \(ENOENT\)/);
    assert.match(loadReference('/saved', reader({ 'uni-shop-nobid.json': 'not json' })).why, /uni-shop-nobid\.json could not be read \(not JSON\)/);
    assert.match(loadReference('/saved', reader({ 'uni-product-nobid.json': list([row(BASE[2])], false) })).why, /uni-product-nobid\.json was not complete/);
    assert.match(loadReference('/saved', reader({ 'uni-shop-custom.json': JSON.stringify({ listings: [] }) })).why, /uni-shop-custom\.json has no listing/);
    assert.match(loadReference('/saved', reader({ 'uni-shop-custom.json': '{}' })).why, /uni-shop-custom\.json has no listing/);
});

test('expectedAfter is what the approved steps leave on the two plans; checkResumeState names fields, not values', () => {
    assert.deepEqual(expectedAfter('aigc-A'), {
        A: { name: APPROVED.renamedA, budgetYuan: 400, roi2Goal: 2.6, start: '2026-10-07', end: '2026-10-09', sw: 'off' },
        B: { name: APPROVED.nameB, budgetYuan: 300, roi2Goal: 2.5, start: '2026-10-07', end: '2026-10-08', sw: 'off' },
    });
    assert.deepEqual(expectedAfter('rename-A').A, { name: APPROVED.renamedA, budgetYuan: 300, roi2Goal: 2.5, start: '2026-10-07', end: '2026-10-08', sw: 'off' });
    assert.equal(expectedAfter('budget-A').A.budgetYuan, 400);
    assert.equal(expectedAfter('budget-A').A.roi2Goal, 2.5);
    assert.equal(expectedAfter('roi-A').A.roi2Goal, 2.6);
    assert.equal(expectedAfter('roi-A').A.end, '2026-10-08');
    assert.equal(expectedAfter('schedule-A').A.end, '2026-10-09');
    assert.equal(expectedAfter('budget-both').A.budgetYuan, 500);
    assert.equal(expectedAfter('budget-both').B.budgetYuan, 500);
    for (const id of ['create-A', 'create-B', 'pause-both', 'start-A', 'pause-A', 'delete-all', 'nonsense', undefined]) assert.equal(expectedAfter(id), null, String(id));
    const rows = new Map([[A, planA({ name: 'secret name', budgetYuan: 123 })], [B, planB()]]);
    const problems = checkResumeState(rows, { A, B }, expectedAfter('aigc-A'));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^A \(\d+\): name, budget not as the approved steps leave it$/);
    assert.ok(!problems[0].includes('secret name') && !problems[0].includes('123'));
    assert.deepEqual(checkResumeState(new Map([[A, planA()]]), { A, B: null }, expectedAfter('aigc-A')), [], 'no B: only A is compared');
});

test('bad arguments of a resume are usage errors (exit 2) before anything is run', async () => {
    for (const argv of [
        ['--resume', A], ['--after', 'aigc-A'], ['--reference', '/saved'],
        ['--resume', A, '--after', 'create-A'], ['--resume', A, '--after', 'delete-all'], ['--resume', A, '--after', 'nonsense'],
        ['--resume', '123', '--after', 'aigc-A'], ['--resume', `${A},${A}`, '--after', 'aigc-A'], ['--resume', `${A},${B},${BASE[0]}`, '--after', 'aigc-A'], ['--resume', '', '--after', 'aigc-A'],
        ['--resume', A, '--after', 'aigc-A', '--cleanup', B], ['--resume', A, '--after', 'aigc-A', '--reference', ''], ['--resume', A, '--reference', '/saved'],
    ]) assert.equal(await exitOf([...argv, '--go']), 2, argv.join(' '));
});

test('without --go a resume prints only the steps that are left (4 business writes) and contacts nothing', async () => {
    const { code, text } = await printedBy(['--resume', `${A},${B}`, '--after', 'aigc-A', '--reference', '/saved']);
    assert.equal(code, 0);
    const plan = JSON.parse(text);
    assert.match(plan.mode, /PLAN ONLY/);
    assert.equal(plan.businessWrites, 4);
    assert.deepEqual(plan.steps.map((s) => s.id), ['budget-both', 'delete-all', 'tag-create', 'tag-list', 'tag-delete']);
    assert.deepEqual(plan.resume, { plans: [A, B], after: 'aigc-A', reference: '/saved' });
    assert.equal(describePlan({ tags: false, after: 'aigc-A' }).writes, 2);
    assert.equal(describePlan({ after: 'budget-both' }).writes, 3);
});

test('the approved aweme id comes from a file outside the repository (DY_ACCEPT_APPROVED_FILE here), every time it is asked for; a missing or malformed file is an error that names the file, not a guess', () => {
    assert.equal(APPROVED.aweme, TEST_AWEME);
    assert.equal(approvedAweme(APPROVED_FILE), TEST_AWEME);
    fs.writeFileSync(APPROVED_FILE, JSON.stringify({ aweme: '7700000000000002' }));
    try { assert.equal(APPROVED.aweme, '7700000000000002', 'read on each access, not cached'); } finally { fs.writeFileSync(APPROVED_FILE, JSON.stringify({ aweme: TEST_AWEME })); }
    assert.throws(() => approvedAweme(path.join(APPROVED_DIR, 'missing.json')), /missing\.json could not be read \(ENOENT\)/);
    const bad = path.join(APPROVED_DIR, 'bad.json');
    fs.writeFileSync(bad, 'not json');
    assert.throws(() => approvedAweme(bad), /bad\.json could not be read \(not JSON\)/);
    for (const content of [{}, { aweme: 123 }, { aweme: '12ab' }, { aweme: '' }, { aweme: '1'.repeat(21) }]) {
        fs.writeFileSync(bad, JSON.stringify(content));
        assert.throws(() => approvedAweme(bad), /has no "aweme" that is a string of digits/, JSON.stringify(content));
    }
});

test('a plan that creates needs the approved-objects file: without it main is a usage error (exit 2) and nothing runs; a resume does not need it', async () => {
    const real = process.env.DY_ACCEPT_APPROVED_FILE;
    process.env.DY_ACCEPT_APPROVED_FILE = path.join(APPROVED_DIR, 'missing.json');
    try {
        assert.equal(await exitOf([]), 2);
        assert.equal(await exitOf(['--go']), 2);
        const { code } = await printedBy(['--resume', `${A},${B}`, '--after', 'aigc-A']);
        assert.equal(code, 0, 'the steps after aigc-A create nothing');
    } finally { process.env.DY_ACCEPT_APPROVED_FILE = real; }
});

test('the runner\'s source holds no account identifier: no run of 10 to 15 digits (the aweme id is 14; plan ids are 16 and product ids 19 digits, which may be in the open)', () => {
    const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../tools/acceptance-qc-run1.mjs'), 'utf8');
    assert.deepEqual(source.match(/(?<![\d.])\d{10,15}(?![\d.])/g) ?? [], []);
});

test('under the test runner --go refuses: this runner writes its record into the real evidence directory and has no injected output directory (the env is made hermetic here so that even a missing guard would reach nothing)', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'run1-guard-'));
    const saved = { HOME: process.env.HOME, DY_CDP_ENDPOINT: process.env.DY_CDP_ENDPOINT, DY_SESSION_FILE: process.env.DY_SESSION_FILE };
    process.env.HOME = home;
    process.env.DY_CDP_ENDPOINT = 'http://127.0.0.1:9';
    process.env.DY_SESSION_FILE = path.join(home, 'no-session.json');
    const errs = [];
    const real = console.error;
    console.error = (x) => errs.push(String(x));
    try {
        assert.equal(await main(['--go', '--pause-ms', '0']), 2);
        assert.match(errs.join('\n'), /not run under the test runner/);
        assert.deepEqual(fs.readdirSync(home), [], 'nothing was written under the home directory');
    } finally {
        console.error = real;
        for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
});
