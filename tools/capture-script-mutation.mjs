#!/usr/bin/env node
// tools/capture-script-mutation.mjs — mutation check of the tests of `capture --script`: apply each hand-written mutant (tools/capture-script-mutants.mjs) to a COPY of the repository, run the tests
// against the copy, and report which mutants the tests notice (killed) and which they do not (survived).
//
// Each mutant is tried against the tests written for `--script` first (SCRIPT_TESTS); one that survives them is tried against the capture tests that existed before (a run without --script must
// not change either), and only what survives both is a survivor. NOT part of `npm test`; nothing in the repository is changed (the copies live in a temp directory removed at the end and on Ctrl-C);
// no browser, no network.
//
//   node tools/capture-script-mutation.mjs --check                      only verify that every mutant applies to the current source (exactly `of` matches)
//   node tools/capture-script-mutation.mjs [--only S01,L02] [--area stop] [--jobs 3] [--timeout 120] [--json file]
//
// A survivor that carries `explained` in the table is reported as explained; any other survivor, and any mutant that does not apply, makes the exit code 1.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyMutant } from './driver-mutation.mjs';
import { MUTANTS } from './capture-script-mutants.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FILES = Object.freeze({ script: 'src/capture-script.mjs', capture: 'src/commands/capture.mjs', cli: 'src/cli.mjs', check: 'tools/driver-check.mjs', interrupt: 'src/interrupt.mjs' });
export const SCRIPT_TESTS = Object.freeze(['test/capture-script-options.test.mjs', 'test/capture-script-run.test.mjs', 'test/capture-script-stop.test.mjs', 'test/capture-script-logout.test.mjs', 'test/capture-script-e2e-rows.test.mjs', 'test/page-driver-check.test.mjs', 'test/capture-script-budget.test.mjs']);
/** The capture tests that were there before the script was (and the table of the real-browser rows' own test): what a mutant of the wiring must not break for a run without --script. */
export const existingCaptureTests = (root = ROOT) => fs.readdirSync(path.join(root, 'test')).filter((f) => /^capture-.*\.test\.mjs$/.test(f) && !/^capture-script-/.test(f)).sort().map((f) => `test/${f}`);
/** Which of the script's own tests a mutant is tried against first, in the order most likely to kill it. */
export const AREA_TESTS = Object.freeze({
    options: [0], logout: [3, 1], record: [1, 3], run: [1, 2, 0], stop: [2, 1], exit: [1, 3], cli: [1, 2, 0, 5], budget: [6, 2],
});
export const orderFor = (area) => { const first = (AREA_TESTS[area] ?? []).map((i) => SCRIPT_TESTS[i]); return [...first, ...SCRIPT_TESTS.filter((f) => !first.includes(f))]; };

const CHILDREN = new Set();
const DIRS = new Set();
function rmDir(dir) {
    for (let i = 0; i < 6; i += 1) {
        try { fs.rmSync(dir, { recursive: true, force: true }); if (!fs.existsSync(dir)) return true; } catch { /* retry */ }
    }
    return false;
}

/** What the snapshot holds: the code and the tests, and the example scripts the docs ship (a test reads them). A test that reads anything else fails the baseline at once: add it here. */
export const SNAPSHOT_PATHS = Object.freeze(['src', 'test', 'tools', 'bin', 'reference', 'package.json', 'docs/examples']);
/** A snapshot of the repository's code and tests, taken once at the start: an edit made to the working tree while the run is going must not mix into it. */
function snapshot(base) {
    const dir = path.join(base, 'snapshot');
    for (const rel of SNAPSHOT_PATHS) fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
    return dir;
}
function makeTree(base, name, override) {
    const dir = path.join(base, name);
    fs.cpSync(path.join(base, 'snapshot'), dir, { recursive: true });
    if (override) fs.writeFileSync(path.join(dir, override.rel), override.text);
    return dir;
}

/** Run test files in `dir`, one file at a time under the hermetic guard; stops at the first that fails or times out. Resolves { code, timedOut, failed, tests, ms, killedBy }. */
async function runTests(dir, files, timeoutMs) {
    const total = { code: 0, timedOut: false, failed: [], tests: 0, ms: 0, killedBy: null };
    // (the temporary directory of the tests is a directory of the copy: a test process that is killed — a mutant that hangs, a timeout — leaves the folders it made behind, and they go with the copy)
    const tmp = path.join(dir, '.tmp');
    fs.mkdirSync(tmp, { recursive: true });
    for (const f of files) {
        const r = await new Promise((resolve) => {
            const t0 = Date.now();
            const child = spawn(process.execPath, ['--import', './test/hermetic.mjs', '--test', '--test-concurrency=1', f], {
                cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
                env: { ...process.env, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: '/nonexistent/s.json', DY_TRANSPORT: '', TMPDIR: tmp },
            });
            CHILDREN.add(child);
            let out = '';
            let timedOut = false;
            const keep = (d) => { out += d; if (out.length > 4e6) out = out.slice(-2e6); };
            child.stdout.on('data', keep);
            child.stderr.on('data', keep);
            const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch { /* gone */ } }, timeoutMs);
            child.on('close', (code) => {
                clearTimeout(timer);
                CHILDREN.delete(child);
                const failed = [...new Set([...out.matchAll(/^\s*✖ (.+?) \(\d+(?:\.\d+)?ms\)\s*$/gm)].map((x) => x[1]))].filter((n) => !/^failing tests:?$/i.test(n));
                resolve({ code, timedOut, failed, tests: Number(/^ℹ tests (\d+)/m.exec(out)?.[1] ?? 0), ms: Date.now() - t0 });
            });
        });
        total.tests += r.tests;
        total.ms += r.ms;
        if (r.code !== 0 || r.timedOut) { Object.assign(total, { code: r.code || 1, timedOut: r.timedOut, failed: r.failed, killedBy: path.basename(f).replace(/\.test\.mjs$/, '') }); break; }
    }
    return total;
}

const USAGE = `node tools/capture-script-mutation.mjs --check
node tools/capture-script-mutation.mjs [--only id[,id…]] [--area name] [--jobs 3] [--timeout 120] [--work <dir>] [--json <file>]`;

export async function main(argv) {
    const opts = { jobs: 3, timeout: 120 };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        const next = () => argv[i += 1];
        if (a === '--check') opts.check = true;
        else if (a === '--only') opts.only = String(next()).split(',').filter(Boolean);
        else if (a === '--area') opts.area = next();
        else if (a === '--jobs') opts.jobs = Number(next());
        else if (a === '--timeout') opts.timeout = Number(next());
        else if (a === '--json') opts.json = next();
        else if (a === '--work') opts.work = next();
        else if (a === '--help' || a === '-h') { process.stdout.write(`${USAGE}\n`); return 0; }
        else { process.stderr.write(`unknown argument ${a}\n${USAGE}\n`); return 2; }
    }
    if (!(opts.jobs >= 1 && opts.jobs <= 4)) { process.stderr.write('--jobs must be 1 to 4 (the machine is shared)\n'); return 2; }
    const ids = new Set();
    for (const m of MUTANTS) { if (ids.has(m.id)) { process.stderr.write(`duplicate mutant id ${m.id}\n`); return 2; } ids.add(m.id); }
    if (opts.only) { const unknown = opts.only.filter((id) => !ids.has(id)); if (unknown.length) { process.stderr.write(`unknown mutant(s): ${unknown.join(', ')}\n`); return 2; } }
    const chosen = MUTANTS.filter((m) => (!opts.only || opts.only.includes(m.id)) && (!opts.area || m.area === opts.area));
    // every mutant must apply to the source as it is now
    const sources = Object.fromEntries(Object.entries(FILES).map(([k, rel]) => [k, fs.readFileSync(path.join(ROOT, rel), 'utf8')]));
    const unapplied = [];
    const texts = new Map();
    for (const m of chosen) {
        const r = applyMutant(sources[m.file], m);
        if (!r.ok) unapplied.push({ id: m.id, why: r.why }); else texts.set(m.id, r.text);
    }
    if (unapplied.length) process.stdout.write(`${unapplied.length} mutant(s) do not apply to the current source (the table is stale):\n${unapplied.map((u) => `  ${u.id}: ${u.why}`).join('\n')}\n`);
    if (opts.check) { process.stdout.write(`${chosen.length - unapplied.length}/${chosen.length} mutants apply\n`); return unapplied.length ? 1 : 0; }

    const base = fs.mkdtempSync(path.join(opts.work ? path.resolve(opts.work) : os.tmpdir(), 'dy-capture-script-mutation-'));
    DIRS.add(base);
    const cleanup = () => { for (const c of CHILDREN) { try { c.kill('SIGKILL'); } catch { /* gone */ } } for (const d of DIRS) rmDir(d); };
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { cleanup(); process.exit(130); });
    process.once('exit', cleanup);
    snapshot(base);
    const later = existingCaptureTests(path.join(base, 'snapshot'));
    const results = [];
    try {
        // the unmutated copy must pass both groups (a flaky baseline would make every kill meaningless)
        for (const [name, files] of [['the tests of --script', SCRIPT_TESTS], ['the capture tests that were there before', later]]) {
            const dir = makeTree(base, 'baseline');
            const r = await runTests(dir, files, opts.timeout * 1000 * 3);
            rmDir(dir);
            process.stdout.write(`baseline, ${name}: ${r.code === 0 ? 'pass' : 'FAIL'} (${r.tests} tests, ${r.ms} ms)\n`);
            if (r.code !== 0) { process.stdout.write(`the unmutated copy does not pass: ${r.killedBy} ${r.failed.join(' | ')}\n`); return 1; }
        }
        const queue = chosen.filter((m) => texts.has(m.id));
        let running = 0;
        let next = 0;
        await new Promise((resolve) => {
            const pump = () => {
                while (running < opts.jobs && next < queue.length) {
                    const m = queue[next++];
                    running += 1;
                    const dir = makeTree(base, m.id, { rel: FILES[m.file], text: texts.get(m.id) });
                    (async () => {
                        let r = await runTests(dir, orderFor(m.area), opts.timeout * 1000);
                        let by = 'script';
                        if (r.code === 0 && !r.timedOut) { r = await runTests(dir, later, opts.timeout * 1000); by = 'existing'; }
                        rmDir(dir);
                        const survived = r.code === 0 && !r.timedOut;
                        const how = survived ? '' : `${by === 'script' ? '' : 'existing: '}${r.killedBy}${r.timedOut ? ' (timeout)' : r.failed.length ? `: ${r.failed.length} test(s): ${r.failed[0].slice(0, 70)}` : `: exit ${r.code}`}`;
                        results.push({ id: m.id, area: m.area, status: survived ? 'SURVIVED' : 'killed', killedBy: survived ? null : by, how, why: m.why, explained: m.explained ?? null });
                        process.stdout.write(`${m.id.padEnd(4)} ${(survived ? 'SURVIVED' : 'killed').padEnd(9)} ${m.area.padEnd(8)} ${m.why.slice(0, 64).padEnd(64)} ${how}\n`);
                    })().then(() => { running -= 1; if (next >= queue.length && running === 0) resolve(); else pump(); });
                }
                if (queue.length === 0) resolve();
            };
            pump();
        });
    } finally { cleanup(); }
    results.sort((a, b) => a.id.localeCompare(b.id));
    const killed = results.filter((r) => r.status === 'killed');
    const survived = results.filter((r) => r.status === 'SURVIVED');
    const explained = survived.filter((r) => r.explained);
    const open = survived.filter((r) => !r.explained);
    const byScript = killed.filter((r) => r.killedBy === 'script').length;
    process.stdout.write(`\n${results.length} mutants applied: ${killed.length} killed (${byScript} by the tests of --script, ${killed.length - byScript} only by the capture tests that were there before), ${survived.length} survived (${explained.length} explained, ${open.length} not)${unapplied.length ? `, ${unapplied.length} did not apply` : ''}\n`);
    for (const r of open) process.stdout.write(`SURVIVOR ${r.id} (${r.area}): ${r.why}\n`);
    for (const r of explained) process.stdout.write(`explained ${r.id} (${r.area}): ${r.explained}\n`);
    if (opts.json) fs.writeFileSync(opts.json, `${JSON.stringify({ total: results.length, killed: killed.length, killedByScriptTests: byScript, survived: survived.length, explained: explained.length, unapplied, results }, null, 2)}\n`);
    return open.length || unapplied.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}
