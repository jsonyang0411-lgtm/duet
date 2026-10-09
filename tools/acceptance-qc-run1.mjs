#!/usr/bin/env node
// tools/acceptance-qc-run1.mjs — the first real acceptance run of the 千川 plan commands, EXACTLY as the user approved it on
// 2026-09-30 (two test plans made by the tool itself, future start, every action done on them, then deleted; plus one empty
// material tag created and deleted). It prints the plan and does NOTHING unless --go is given.
//
//   node tools/acceptance-qc-run1.mjs                       the plan (steps, commands, number of business writes); nothing is contacted
//   node tools/acceptance-qc-run1.mjs --go                  run it, serially, one command at a time
//   node tools/acceptance-qc-run1.mjs --go --expect-shop-id <id>   also make every command check who the session is first
//   node tools/acceptance-qc-run1.mjs --cleanup <planId>[,<planId>] --go    delete test plans that an interrupted run left behind
//   node tools/acceptance-qc-run1.mjs --resume <A>[,<B>] --after <step> [--reference <dir>] --go
//                                                           go on with the approved sequence AFTER a step that ended well (the run stopped
//                                                           there): the two plans must be in the account in exactly the state the approved steps
//                                                           up to that step leave them (name, budget, ROI, dates, paused), or nothing is sent;
//                                                           <dir> holds the four plan lists saved before the first create (uni-<view>-<bid>.json)
//   options: --no-tags (skip the tag steps)  --pause-ms <n> (between commands, default 2500)  --out <dir>
//
// Approved objects and changes are constants below; nothing is taken from the command line except the shop id, the ids to clean up or to resume with,
// and the step to resume after.
// Rules the run keeps: every write command is a `dy … --execute` of the registered command, sent ONCE (the tool never retries); the run
// stops at the first result it did not expect, at once on a wall / login problem / identity mismatch (exit 76 / 77 / 79); it never
// acts on a plan id that was in the account before the run started (the baseline of the four plan views is read first and the
// created ids are checked against it); the plans it leaves behind after an interruption are named in the output with the cleanup command.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The Douyin account the approved plans promote through is an ACCOUNT IDENTIFIER: it is not in this code. It is read, each time it is asked for, from a file outside the
 * repository ({ "aweme": "<digits>" }, 0600; DY_ACCEPT_APPROVED_FILE names another file — the tests use that).
 */
const APPROVED_FILE = path.join(os.homedir(), 'Desktop/douyin-engineering-evidence/w4-plan-test/approved-objects.json');
export function approvedAweme(file = process.env.DY_ACCEPT_APPROVED_FILE || APPROVED_FILE) {
    let aweme;
    try { aweme = JSON.parse(fs.readFileSync(file, 'utf8')).aweme; } catch (e) { throw new Error(`the approved-objects file ${file} could not be read (${e?.code ?? 'not JSON'}): it holds the aweme id of the approval`); }
    if (typeof aweme !== 'string' || !/^\d{1,20}$/.test(aweme)) throw new Error(`the approved-objects file ${file} has no "aweme" that is a string of digits`);
    return aweme;
}

/** What the user approved (2026-09-30, "全部同意"). */
export const APPROVED = Object.freeze({
    get aweme() { return approvedAweme(); },
    productA: '3844494081787035693',
    productB: '3844492653676855643',
    nameA: 'DY验收计划A-20260930',
    nameB: 'DY验收计划B-20260930',
    renamedA: 'DY验收计划A-改名-20260930',
    budget: '300', budgetA2: '400', budgetBoth: '500',
    roi: '2.5', roiA2: '2.6',
    start: '2026-10-07', end: '2026-10-08', endA2: '2026-10-09',
    tag: 'dy-验收-0930',
});

const WALL_EXITS = new Set([76, 77, 79]);
const TEST_PLAN_PREFIX = 'DY验收计划';
const VIEWS = [['product', 'custom'], ['product', 'nobid'], ['shop', 'custom'], ['shop', 'nobid']];
const COMPARED = ['name', 'marGoal', 'smartBidType', 'budget', 'budgetMode', 'roi2Goal', 'startTime', 'endTime'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs `node bin/dy.mjs …argv` and returns { status, stdout, stderr }. `env` (run 2: the identity the session must have) is handed to the child and to nobody else. */
export function runDyProcess(argv, { env = process.env } = {}) {
    const r = spawnSync('node', [path.join(REPO, 'bin/dy.mjs'), ...argv], { cwd: REPO, encoding: 'utf8', timeout: 300000, env });
    return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function parse(res) {
    let json = null;
    try { json = JSON.parse(res.stdout); } catch { /* not JSON */ }
    const items = Array.isArray(json?.items) ? json.items : [];
    return {
        exit: res.status, json, stderr: res.stderr,
        overall: json?.overall ?? null,
        executed: json?.executed === true,
        writes: Number.isInteger(json?.platformWrites) ? json.platformWrites : null,
        outcomes: items.map((i) => ({ target: i.targetId, outcome: i.outcome })),
        requests: json?.transport?.platformRequests ?? null,
    };
}

/** The comparable part of a plan row (no text of the platform beyond the plan's own fields that were approved to be compared). */
export function fingerprint(row) {
    const f = {};
    for (const k of COMPARED) f[k] = row?.[k] ?? null;
    f.products = (row?.products ?? []).map((p) => String(p?.id ?? p?.productId ?? p)).sort().join(',');
    f.switch = row?.status?.switch ?? null;
    return JSON.stringify(f);
}

async function readBaseline(dy, common) {
    const plans = new Map();
    const rows = new Map();
    for (const [view, bid] of VIEWS) {
        const res = parse(dy(['qianchuan', 'uni-campaigns', '--view', view, '--bid', bid, '--max-pages', '6', '--no-optional', ...common]));
        if (res.exit !== 0 || !res.json) return { ok: false, why: `uni-campaigns --view ${view} --bid ${bid} exited ${res.exit}`, exit: res.exit };
        for (const l of res.json.listings ?? []) {
            if (l.complete !== true) return { ok: false, why: `the ${view}/${bid} list was not complete`, exit: 0 };
            for (const row of l.rows ?? []) { plans.set(String(row.id), fingerprint(row)); rows.set(String(row.id), row); }
        }
    }
    return { ok: true, plans, rows };
}

/** The four plan lists a person saved before the first create (`uni-<view>-<bid>.json`, the output of `qianchuan uni-campaigns`), as fingerprints by plan id. */
export function loadReference(dir, readFile = (file) => fs.readFileSync(file, 'utf8')) {
    const plans = new Map();
    for (const [view, bid] of VIEWS) {
        const name = `uni-${view}-${bid}.json`;
        let json;
        try { json = JSON.parse(readFile(path.join(dir, name))); } catch (e) { return { ok: false, why: `the reference file ${name} could not be read (${e?.code ?? 'not JSON'})` }; }
        if (!Array.isArray(json?.listings) || json.listings.length === 0) return { ok: false, why: `the reference file ${name} has no listing` };
        for (const l of json.listings) {
            if (l.complete !== true) return { ok: false, why: `the reference list ${name} was not complete` };
            for (const row of l.rows ?? []) plans.set(String(row.id), fingerprint(row));
        }
    }
    return { ok: true, plans };
}

/** The steps, as data: what is run, how many business writes it makes, and what outcome is expected. */
export function buildSteps(state) {
    const A = () => state.ids.A;
    const B = () => state.ids.B;
    const both = () => Boolean(A() && B());
    const a = APPROVED;
    const create = (name, product) => ['qianchuan', 'plan-create-uni-product', '--name', name, '--aweme', a.aweme, '--product', product, '--bid', 'custom', '--budget', a.budget, '--roi', a.roi, '--start', a.start, '--end', a.end, '--qcpx', 'off'];
    return [
        { id: 'create-A', title: '新建测试计划 A（商品 P1，控成本，未来开始）', writes: 1, argv: () => create(a.nameA, a.productA), write: true, creates: 'A' },
        { id: 'create-B', title: '新建测试计划 B（商品 P2）；被平台拒绝则没有 B，后面的批量步骤跳过', writes: 1, argv: () => create(a.nameB, a.productB), write: true, creates: 'B', refusalOk: true },
        { id: 'pause-both', title: '批量暂停 A、B（没有 B 时只暂停 A）', writes: 1, write: true, argv: () => ['qianchuan', 'plan-switch', '--id', both() ? `${A()},${B()}` : A(), '--to', 'off'], when: () => Boolean(A()) },
        { id: 'start-A', title: '启动 A（开启前有平台预检；被预检拒绝算已知结果，不算失败）', writes: 1, write: true, refusalOk: true, argv: () => ['qianchuan', 'plan-switch', '--id', A(), '--from', 'off', '--to', 'on'], when: () => Boolean(A()), sets: 'started' },
        { id: 'pause-A', title: '再暂停 A（仅当刚才启动成功）', writes: 1, write: true, argv: () => ['qianchuan', 'plan-switch', '--id', A(), '--from', 'on', '--to', 'off'], when: () => Boolean(A()) && state.flags.started === true },
        { id: 'rename-A', title: '改名 A', writes: 1, write: true, argv: () => ['qianchuan', 'plan-rename', '--id', A(), '--from', a.nameA, '--to', a.renamedA], when: () => Boolean(A()) },
        { id: 'budget-A', title: 'A 日预算 300→400', writes: 1, write: true, argv: () => ['qianchuan', 'plan-budget', '--id', A(), '--from', a.budget, '--to', a.budgetA2], when: () => Boolean(A()) },
        { id: 'roi-A', title: 'A ROI 2.5→2.6', writes: 1, write: true, argv: () => ['qianchuan', 'plan-roi', '--id', A(), '--from', a.roi, '--to', a.roiA2], when: () => Boolean(A()) },
        { id: 'schedule-A', title: 'A 结束日 2026-10-08→2026-10-09', writes: 1, write: true, argv: () => ['qianchuan', 'plan-edit-schedule', '--id', A(), '--to', a.endA2], when: () => Boolean(A()) },
        // a plan this tool creates already reads AIGC on (seen 2026-09-30: detail autoManage.enableAigcCreative true): the command then answers NO_CHANGE_NEEDED and sends nothing — a known outcome, not a write
        { id: 'aigc-A', title: 'A 开启 AIGC 动态创意（不可复原；A 随后删除；已经开启则无需写入、平台不允许也算已知结果）', writes: 1, write: true, refusalOk: true, noChangeOk: true, argv: () => ['qianchuan', 'plan-edit-aigc', '--id', A(), '--to', 'on'], when: () => Boolean(A()) },
        { id: 'budget-both', title: 'A、B 日预算都改成 500（批量；没有 B 则跳过）', writes: 1, write: true, argv: () => ['qianchuan', 'plan-budget', '--id', `${A()},${B()}`, '--to', a.budgetBoth], when: both },
        { id: 'delete-all', title: '批量删除 A、B（不可恢复；只删本次新建的）', writes: 1, write: true, cleanup: true, argv: () => ['qianchuan', 'plan-delete', '--id', [A(), B()].filter(Boolean).join(',')], when: () => Boolean(A() || B()) },
    ];
}

const TAG_STEPS = [
    { id: 'tag-create', title: '新建素材标签（标签库原为空）', writes: 1, write: true, argv: () => ['qianchuan', 'material-tag-create', '--name', APPROVED.tag], tag: true },
    { id: 'tag-list', title: '读标签库确认它在', writes: 0, write: false, argv: () => ['qianchuan', 'material-tags'], tag: true, read: true },
    { id: 'tag-delete', title: '删除这个标签', writes: 1, write: true, argv: () => ['qianchuan', 'material-tag-delete', '--name', APPROVED.tag], tag: true, cleanup: true },
];

/**
 * The steps after which a run may be resumed. All of them come after the start / pause steps, so by then both test plans are paused whatever the platform said to the start
 * (refused: still paused; started: paused again by pause-A) — the resume does not have to know which it was.
 */
export const RESUMABLE_AFTER = Object.freeze(['rename-A', 'budget-A', 'roi-A', 'schedule-A', 'aigc-A', 'budget-both']);

/** What the approved steps leave on the two test plans, as the plan list shows them (`sw` is the on/off switch). AIGC is not in a list row: it is not compared. */
const EFFECTS = {
    'create-A': (m, a) => { m.A = { name: a.nameA, budgetYuan: Number(a.budget), roi2Goal: Number(a.roi), start: a.start, end: a.end, sw: null }; },
    'create-B': (m, a) => { m.B = { name: a.nameB, budgetYuan: Number(a.budget), roi2Goal: Number(a.roi), start: a.start, end: a.end, sw: null }; },
    'pause-both': (m) => { for (const k of ['A', 'B']) if (m[k]) m[k].sw = 'off'; },
    'rename-A': (m, a) => { m.A.name = a.renamedA; },
    'budget-A': (m, a) => { m.A.budgetYuan = Number(a.budgetA2); },
    'roi-A': (m, a) => { m.A.roi2Goal = Number(a.roiA2); },
    'schedule-A': (m, a) => { m.A.end = a.endA2; },
    'budget-both': (m, a) => { for (const k of ['A', 'B']) if (m[k]) m[k].budgetYuan = Number(a.budgetBoth); },
};

/** The state of the two test plans after the approved steps up to and including `afterId`; null when that step is not one to resume after. */
export function expectedAfter(afterId) {
    if (!RESUMABLE_AFTER.includes(afterId)) return null;
    const model = { A: null, B: null };
    for (const s of buildSteps({ ids: { A: '<A>', B: '<B>' }, flags: { started: true } })) {
        EFFECTS[s.id]?.(model, APPROVED);
        if (s.id === afterId) return model;
    }
    return null;
}

/**
 * Compares the plans a resume is asked to go on with to that state. `rows` are the plan rows of the account now, `ids` = { A, B } (B null: create-B was refused).
 * Returns the problems, which name the plan id and the FIELDS that differ, never their values.
 */
export function checkResumeState(rows, ids, model) {
    const problems = [];
    for (const k of ['A', 'B']) {
        const id = ids[k];
        if (id === null || id === undefined) continue;
        const want = model?.[k];
        if (!want) { problems.push(`${k} (${id}): the approved sequence has no such plan at this point`); continue; }
        const r = rows.get(id);
        if (!r) { problems.push(`${k} (${id}): not in the account`); continue; }
        const diff = [];
        if (r.name !== want.name) diff.push('name');
        if (r.marGoal !== 1) diff.push('marGoal');
        if (r.smartBidType !== 0) diff.push('smartBidType');
        if (r.budgetYuan !== want.budgetYuan) diff.push('budget');
        if (r.roi2Goal !== want.roi2Goal) diff.push('roi');
        if (!String(r.startTime ?? '').startsWith(want.start)) diff.push('start');
        if (!String(r.endTime ?? '').startsWith(want.end)) diff.push('end');
        if ((r.status?.switch ?? null) !== want.sw) diff.push('switch');
        if (diff.length) problems.push(`${k} (${id}): ${diff.join(', ')} not as the approved steps leave it`);
    }
    return problems;
}

export function describePlan({ tags = true, after = null } = {}) {
    const state = { ids: { A: '<A>', B: '<B>' }, flags: { started: true } };
    let built = buildSteps(state);
    if (after) built = built.slice(built.findIndex((s) => s.id === after) + 1);
    const steps = [...built, ...(tags ? TAG_STEPS : [])];
    return { writes: steps.reduce((n, s) => n + s.writes, 0), steps: steps.map((s) => ({ id: s.id, title: s.title, writes: s.writes, command: `dy ${s.argv().join(' ')}${s.write ? ' --execute' : ''}` })) };
}

/**
 * Runs the approved sequence. `deps` (tests): runDy(argv), sleep(ms), log(obj), now().
 * @returns {Promise<{ ok: boolean, stoppedAt: string|null, reason: string|null, steps: object[], writesSent: number, leftover: { plans: string[], tag: boolean }, baseline: object }>}
 */
export async function run(opts = {}, deps = {}) {
    const dy = deps.runDy ?? runDyProcess;
    const pause = deps.sleep ?? sleep;
    const log = deps.log ?? ((o) => console.log(JSON.stringify(o)));
    const pauseMs = opts.pauseMs ?? 2500;
    const common = opts.expectShopId ? ['--expect-shop-id', String(opts.expectShopId)] : [];
    const summary = { ok: false, stoppedAt: null, reason: null, steps: [], writesSent: 0, leftover: { plans: [], tag: false }, baseline: {} };
    const stop = (id, reason) => { summary.stoppedAt = id; summary.reason = reason; log({ stop: id, reason }); return summary; };

    const base = await readBaseline(dy, common);
    if (!base.ok) return stop('baseline', base.why);
    if (base.plans.size === 0) return stop('baseline', 'the baseline read found no plan at all: the run cannot check that it leaves the existing plans alone');
    summary.baseline = { plans: base.plans.size };
    // the snapshot itself goes to the record file only (it carries the plans' names: never the terminal), so a later resume has a "before" to compare with
    summary.baselineMap = Object.fromEntries(base.plans);
    log({ step: 'baseline', plans: base.plans.size });

    const state = { ids: { A: null, B: null }, flags: { started: false } };

    // cleanup of an interrupted run
    if (opts.cleanup) {
        const ids = opts.cleanup;
        for (const id of ids) {
            if (!/^\d{16}$/.test(id)) return stop('cleanup', `${id} is not a plan id`);
            // a leftover of an interrupted run is in the account now: it must be there, and it must carry the approved test-plan name
            const fp = base.plans.get(id);
            const name = fp ? JSON.parse(fp).name : null;
            if (typeof name !== 'string' || !name.startsWith(TEST_PLAN_PREFIX)) return stop('cleanup', `${id} is not one of this run's test plans (not found, or its name does not start with the approved prefix): the cleanup refuses to touch it`);
        }
        const res = parse(dy(['qianchuan', 'plan-delete', '--id', ids.join(','), ...common, '--execute']));
        summary.writesSent += res.writes ?? 0;
        log({ step: 'cleanup', exit: res.exit, overall: res.overall, outcomes: res.outcomes, writes: res.writes });
        summary.ok = res.exit === 0 && res.outcomes.length > 0 && res.outcomes.every((o) => o.outcome === 'VERIFIED_SUCCESS' || o.outcome === 'NO_CHANGE_NEEDED');
        if (!summary.ok) summary.reason = 'the cleanup did not end VERIFIED_SUCCESS for every plan: read them back before doing anything else';
        return summary;
    }

    // resume: the two plans must be there in the state the approved steps up to `after` leave them; the plans the run must leave alone are all the others
    let existing = base.plans;
    let reference = null;
    if (opts.resume) {
        const ids = opts.resume;
        if (!Array.isArray(ids) || ids.length < 1 || ids.length > 2 || new Set(ids).size !== ids.length || !ids.every((id) => /^\d{16}$/.test(id))) return stop('resume', 'the resume needs one or two distinct plan ids (A, then B)');
        if (!RESUMABLE_AFTER.includes(opts.after)) return stop('resume', `the step to resume after must be one of ${RESUMABLE_AFTER.join(', ')}`);
        state.ids.A = ids[0];
        state.ids.B = ids[1] ?? null;
        const problems = checkResumeState(base.rows, state.ids, expectedAfter(opts.after));
        if (problems.length) return stop('resume', `the plans are not as the approved sequence leaves them after ${opts.after}: ${problems.join('; ')} — nothing was sent`);
        existing = new Map([...base.plans].filter(([id]) => !ids.includes(id)));
        if (existing.size === 0) return stop('baseline', 'the baseline read found no plan besides the two test plans: the run cannot check that it leaves the existing plans alone');
        if (opts.referenceDir) {
            // the lists saved before the first create of the whole acceptance: the plans the resume must leave alone have to be exactly what they held NOW, before any write —
            // then "unchanged at the end" (compared with `existing` below) means unchanged since before the first create
            const ref = (deps.loadReference ?? loadReference)(opts.referenceDir);
            if (!ref.ok) return stop('reference', ref.why);
            reference = ref.plans;
            const drifted = [...reference].filter(([id, f]) => existing.get(id) !== f).map(([id]) => id);
            const extra = [...existing.keys()].filter((id) => !reference.has(id));
            if (drifted.length || extra.length) return stop('reference', `before any write: the plans besides the two test plans already differ from the reference lists (changed or gone: ${drifted.join(',') || 'none'}; not in the reference: ${extra.join(',') || 'none'}) — nothing was sent`);
        }
        log({ step: 'resume', after: opts.after, plans: ids, existing: existing.size, reference: reference ? reference.size : null });
    }

    let steps = buildSteps(state);
    if (opts.resume) steps = steps.slice(steps.findIndex((s) => s.id === opts.after) + 1);
    steps = [...steps, ...(opts.tags === false ? [] : TAG_STEPS)];
    let needsHuman = null; // a step ended in a state nobody expected: no cleanup is attempted after it (a person looks first)
    for (const s of steps) {
        if (s.when && !s.when()) { log({ step: s.id, skipped: true }); summary.steps.push({ id: s.id, skipped: true }); continue; }
        if (needsHuman && !s.cleanup) { continue; }
        if (needsHuman && s.cleanup) { continue; }
        await pause(pauseMs);
        const argv = [...s.argv(), ...common, ...(s.write ? ['--execute'] : [])];
        const res = parse(dy(argv));
        if (WALL_EXITS.has(res.exit)) {
            summary.steps.push({ id: s.id, exit: res.exit });
            log({ step: s.id, exit: res.exit, wall: true });
            summary.leftover.plans = [state.ids.A, state.ids.B].filter(Boolean);
            return stop(s.id, `exit ${res.exit} (a wall, a login problem or an identity mismatch): everything stops here`);
        }
        const writes = res.writes ?? (s.write && res.executed ? 1 : 0);
        summary.writesSent += writes;
        const rec = { id: s.id, exit: res.exit, overall: res.overall, outcomes: res.outcomes.map((o) => o.outcome), writes, requests: res.requests };
        summary.steps.push(rec);
        log({ step: s.id, ...rec });
        if (s.read) { if (res.exit !== 0) { needsHuman = s.id; stop(s.id, 'a read that had to answer did not'); } continue; }
        const allOk = res.exit === 0 && res.executed && res.outcomes.length > 0 && res.outcomes.every((o) => o.outcome === 'VERIFIED_SUCCESS');
        if (allOk) {
            if (s.creates) {
                const id = String(res.json?.created?.adId ?? '');
                if (!/^\d{16}$/.test(id)) { needsHuman = s.id; stop(s.id, 'the create answered VERIFIED but no created adId could be read'); continue; }
                if (base.plans.has(id)) { needsHuman = s.id; stop(s.id, 'the created id is one that existed before the run: stopping, nothing else is touched'); continue; }
                state.ids[s.creates] = id;
            }
            if (s.sets === 'started') state.flags.started = true;
            continue;
        }
        // nothing to write: the command read the state, found it already as wanted and sent no write (exit 0, no write counted)
        if (s.noChangeOk && res.exit === 0 && res.writes === 0 && res.outcomes.length > 0 && res.outcomes.every((o) => o.outcome === 'NO_CHANGE_NEEDED')) {
            log({ step: s.id, noChange: true, note: 'already as wanted: the command sent no write; a known outcome, the run goes on' });
            rec.noChange = true;
            continue;
        }
        // not all ok
        const onlyFailed =res.exit !== null && res.outcomes.length > 0 && res.outcomes.every((o) => o.outcome === 'FAILED' || o.outcome === 'STATE_CONFLICT') && (res.writes ?? 0) <= 1;
        if (s.refusalOk && onlyFailed) { log({ step: s.id, refused: true, note: 'a platform refusal or a block: a known outcome, the run goes on' }); rec.refused = true; continue; }
        needsHuman = s.id;
        stop(s.id, `unexpected result (exit ${res.exit}, outcomes ${res.outcomes.map((o) => o.outcome).join('/') || 'none'}): no retry, no automatic cleanup — read the objects back`);
        summary.leftover.plans = [state.ids.A, state.ids.B].filter(Boolean);
        summary.leftover.tag = s.tag === true || steps.some((x) => x.tag && summary.steps.some((r) => r.id === 'tag-create' && r.writes > 0));
    }
    if (needsHuman) return summary;

    // the existing plans must be as before, the new ones gone
    const after = await readBaseline(dy, common);
    if (!after.ok) return stop('compare', after.why);
    const changed = [...existing].filter(([id, f]) => after.plans.get(id) !== f).map(([id]) => id);
    const leftover = [...after.plans.keys()].filter((id) => !existing.has(id));
    summary.baseline = { before: existing.size, after: after.plans.size, changed, newOnes: leftover };
    if (reference) summary.baseline.reference = reference.size; // `existing` was checked against these before the first write: equal to `existing` means equal to them
    log({ step: 'compare', before: existing.size, after: after.plans.size, changed: changed.length, newOnes: leftover.length, ...(reference ? { reference: reference.size } : {}) });
    summary.leftover.plans = leftover;
    summary.ok = changed.length === 0 && leftover.length === 0;
    if (!summary.ok) summary.reason = 'the plan lists differ from the baseline: look at `changed` and `newOnes` before anything else';
    return summary;
}

function usage(msg) {
    if (msg) console.error(msg);
    console.error('usage: node tools/acceptance-qc-run1.mjs [--go] [--expect-shop-id <id>] [--no-tags] [--pause-ms <n>] [--cleanup <id>[,<id>] --go] [--resume <A>[,<B>] --after <step> [--reference <dir>] --go]');
    return 2;
}

export async function main(argv, deps = {}) {
    const opts = { tags: true };
    let go = false;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--go') go = true;
        else if (a === '--no-tags') opts.tags = false;
        else if (a === '--expect-shop-id') opts.expectShopId = argv[++i];
        else if (a === '--pause-ms') opts.pauseMs = Number(argv[++i]);
        else if (a === '--cleanup') opts.cleanup = String(argv[++i] ?? '').split(',').filter(Boolean);
        else if (a === '--resume') opts.resume = String(argv[++i] ?? '').split(',').filter(Boolean);
        else if (a === '--after') opts.after = argv[++i];
        else if (a === '--reference') opts.referenceDir = argv[++i];
        else return usage(`unknown argument ${a}`);
    }
    if (opts.expectShopId !== undefined && !/^\d{1,20}$/.test(String(opts.expectShopId))) return usage('--expect-shop-id is digits');
    if (opts.pauseMs !== undefined && !(Number.isInteger(opts.pauseMs) && opts.pauseMs >= 0 && opts.pauseMs <= 60000)) return usage('--pause-ms is 0–60000');
    if (opts.cleanup && opts.cleanup.length === 0) return usage('--cleanup needs plan ids');
    if (opts.resume !== undefined || opts.after !== undefined || opts.referenceDir !== undefined) {
        if (opts.resume === undefined || opts.after === undefined) return usage('--resume and --after go together (--reference is for a resume)');
        if (opts.cleanup) return usage('--resume and --cleanup are different runs: give one of them');
        if (opts.resume.length < 1 || opts.resume.length > 2 || new Set(opts.resume).size !== opts.resume.length || !opts.resume.every((id) => /^\d{16}$/.test(id))) return usage('--resume needs one or two distinct 16-digit plan ids (A, then B)');
        if (!RESUMABLE_AFTER.includes(opts.after)) return usage(`--after must be one of ${RESUMABLE_AFTER.join(', ')}`);
        if (opts.referenceDir !== undefined && opts.referenceDir === '') return usage('--reference needs a directory');
    }
    let plan;
    try { plan = describePlan({ tags: opts.tags, after: opts.resume ? opts.after : null }); } catch (e) { return usage(e.message); } // a plan with a create needs the approved aweme id from its file
    if (!go) {
        console.log(JSON.stringify({
            mode: 'PLAN ONLY: nothing is contacted (add --go to run it)', businessWrites: plan.writes,
            // a resume creates nothing: the account and the products are not involved (and the aweme id's file is not needed)
            approvedObjects: opts.resume ? { tag: opts.tags ? APPROVED.tag : null } : { aweme: APPROVED.aweme, products: [APPROVED.productA, APPROVED.productB], tag: opts.tags ? APPROVED.tag : null },
            ...(opts.resume ? { resume: { plans: opts.resume, after: opts.after, reference: opts.referenceDir ?? null } } : {}), steps: plan.steps,
        }, null, 1));
        return 0;
    }
    // The first runner writes its record into the real evidence directory and has no injected output directory: it is not run from a test (NODE_TEST_CONTEXT is set in every test process).
    if (process.env.NODE_TEST_CONTEXT !== undefined) return usage('--go is not run under the test runner: this runner writes into the real evidence directory');
    const out = path.join(os.homedir(), 'Desktop/douyin-engineering-evidence/w4-plan-test');
    fs.mkdirSync(out, { recursive: true, mode: 0o700 });
    const ledger = [];
    const log = (o) => { ledger.push({ at: new Date().toISOString(), ...o }); (deps.log ?? ((x) => console.log(JSON.stringify(x))))(o); };
    const summary = await run(opts, { ...deps, log });
    const file = path.join(out, `acceptance-qc-run1-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify({ summary, ledger }, null, 1), { mode: 0o600 });
    console.log(JSON.stringify({ ok: summary.ok, stoppedAt: summary.stoppedAt, reason: summary.reason, businessWritesSent: summary.writesSent, baseline: summary.baseline, leftover: summary.leftover, record: file }, null, 1));
    if (summary.leftover.plans.length) console.log(`cleanup: node tools/acceptance-qc-run1.mjs --cleanup ${summary.leftover.plans.join(',')} --go`);
    return summary.ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(await main(process.argv.slice(2)));
