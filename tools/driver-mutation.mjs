#!/usr/bin/env node
// tools/driver-mutation.mjs — mutation check of the page driver's tests: apply each hand-written mutant (tools/driver-mutants.mjs) to a COPY of the
// driver, run the driver's test files against the copy, and report which mutants the tests notice (killed) and which they do not (survived).
//
// It is NOT part of `npm test` (it runs the suite once per mutant, minutes in all). Nothing in the repository is changed: the copies live in a
// temp directory that is removed at the end (and on Ctrl-C). It opens no browser and no network.
//
//   node tools/driver-mutation.mjs --check                         only verify that every mutant applies to the current source (exactly `of` matches)
//   node tools/driver-mutation.mjs [--only R01,W03] [--area overlay] [--jobs 3] [--timeout 90] [--json file]
//
// A survivor that carries `explained` in the table is reported as explained; any other survivor, and any mutant that does not apply, makes the exit code 1.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MUTANTS } from './driver-mutants.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = { driver: 'src/page-driver.mjs', page: 'src/page-driver-page.mjs', labels: 'src/page-driver-labels.mjs' };
const SUPPORT = ['src/errors.mjs', 'src/cdp.mjs', 'src/sites.mjs', 'test/dom-stub.mjs', 'test/page-driver-helpers.mjs', 'tools/driver-check.mjs'];
export const TEST_FILES = ['test/dom-stub.test.mjs', 'test/page-driver-parse.test.mjs', 'test/page-driver-targeting.test.mjs', 'test/page-driver-run.test.mjs', 'test/page-driver-output.test.mjs'];
const T = { stub: TEST_FILES[0], parse: TEST_FILES[1], targeting: TEST_FILES[2], run: TEST_FILES[3], output: TEST_FILES[4] };
/**
 * Which test files a mutant of an area is tried against first, in the order most likely to kill it (each file is its own process and the mutant is
 * dropped at the first file that fails). A mutant that survives them is tried against the files not run yet before it is called a survivor.
 */
const FIRST = {
    resolution: [T.targeting, T.output, T.run], scoping: [T.targeting, T.output, T.run], overlay: [T.targeting, T.output, T.run], output: [T.output, T.parse, T.targeting, T.run],
    guard: [T.run, T.targeting, T.output], labels: [T.output, T.targeting, T.run],
    time: [T.run, T.targeting, T.output], steps: [T.targeting, T.run, T.output], 'hidden tab': [T.run], parse: [T.parse, T.run], 'tab handle': [T.run],
};
export const filesFor = (area) => { const first = FIRST[area] ?? []; return [...first, ...TEST_FILES.filter((f) => !first.includes(f))]; };

/** Apply a mutant to source text: exactly `of` (default 1) matches must exist; the `occurrence`-th (default 1) one is replaced. Returns { ok, text } or { ok: false, why }. */
export function applyMutant(source, m) {
    const matches = [];
    if (typeof m.find === 'string') {
        for (let at = source.indexOf(m.find); at >= 0; at = source.indexOf(m.find, at + m.find.length)) matches.push({ at, len: m.find.length });
    } else {
        const re = new RegExp(m.find.source, m.find.flags.includes('g') ? m.find.flags : `${m.find.flags}g`);
        for (const x of source.matchAll(re)) matches.push({ at: x.index, len: x[0].length });
    }
    const want = m.of ?? 1;
    if (matches.length !== want) return { ok: false, why: `${matches.length} match(es) of the text, expected ${want}` };
    const hit = matches[(m.occurrence ?? 1) - 1];
    if (!hit) return { ok: false, why: `no occurrence ${m.occurrence}` };
    const text = source.slice(0, hit.at) + m.replace + source.slice(hit.at + hit.len);
    if (text === source) return { ok: false, why: 'the replacement changes nothing' };
    return { ok: true, text };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHILDREN = new Set();
const DIRS = new Set();

function rmDir(dir) {
    for (let i = 0; i < 6; i += 1) {
        try { fs.rmSync(dir, { recursive: true, force: true }); if (!fs.existsSync(dir)) return true; } catch { /* retry */ }
    }
    return false;
}

/** A snapshot of the files the tests need, taken once at the start: an edit made to the working tree while the run is going must not mix into it. */
function snapshot(base) {
    const dir = path.join(base, 'snapshot');
    for (const rel of [...Object.values(FILES), ...SUPPORT, ...TEST_FILES]) {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
    }
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n');
    return dir;
}

function makeTree(base, name, override) {
    const dir = path.join(base, name);
    fs.cpSync(path.join(base, 'snapshot'), dir, { recursive: true });
    if (override) fs.writeFileSync(path.join(dir, override.rel), override.text);
    return dir;
}

/** Run test files in `dir`; resolves { code, timedOut, failed: [names], ms }. */
function runFiles(dir, files, timeoutMs) {
    return new Promise((resolve) => {
        const t0 = Date.now();
        const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...files], {
            cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: '/nonexistent/s.json', DY_TRANSPORT: '' },
        });
        CHILDREN.add(child);
        let out = '';
        let timedOut = false;
        child.stdout.on('data', (d) => { out += d; if (out.length > 4e6) out = out.slice(-2e6); });
        child.stderr.on('data', (d) => { out += d; if (out.length > 4e6) out = out.slice(-2e6); });
        const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch { /* gone */ } }, timeoutMs);
        child.on('close', (code) => {
            clearTimeout(timer);
            CHILDREN.delete(child);
            const failed = [...new Set([...out.matchAll(/^\s*✖ (.+?) \(\d+(?:\.\d+)?ms\)\s*$/gm)].map((x) => x[1]))].filter((n) => !/^failing tests:?$/i.test(n));
            const tests = Number(/^ℹ tests (\d+)/m.exec(out)?.[1] ?? 0);
            resolve({ code, timedOut, failed, tests, ms: Date.now() - t0, tail: out.slice(-600) });
        });
    });
}

/** Files one after the other; stops at the first that fails (or times out). */
async function runTests(dir, files, timeoutMs) {
    const total = { code: 0, timedOut: false, failed: [], tests: 0, ms: 0, tail: '', killedBy: null, ran: [] };
    for (const f of files) {
        const r = await runFiles(dir, [f], timeoutMs);
        total.ran.push(f);
        total.tests += r.tests;
        total.ms += r.ms;
        if (r.code !== 0 || r.timedOut) {
            Object.assign(total, { code: r.code || 1, timedOut: r.timedOut, failed: r.failed, tail: r.tail, killedBy: path.basename(f).replace(/^page-driver-|\.test\.mjs$/g, '') });
            break;
        }
    }
    return total;
}

const USAGE = `node tools/driver-mutation.mjs --check
node tools/driver-mutation.mjs [--only id[,id…]] [--area name] [--jobs 3] [--timeout 90] [--work <dir>] [--json <file>]
(--work: where the copies are made; default the system temp directory. Each mutant is tried against the test files most likely to kill it, and only what survives is tried against the rest.)`;

export async function main(argv) {
    const opts = { jobs: 3, timeout: 90 };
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
    const base = fs.mkdtempSync(path.join(opts.work ? path.resolve(opts.work) : os.tmpdir(), 'dy-driver-mutation-'));
    DIRS.add(base);
    const snap = snapshot(base);
    const sources = Object.fromEntries(Object.entries(FILES).map(([k, rel]) => [k, fs.readFileSync(path.join(snap, rel), 'utf8')]));
    const cleanup = () => { for (const c of CHILDREN) { try { c.kill('SIGKILL'); } catch { /* gone */ } } for (const d of DIRS) rmDir(d); };
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { cleanup(); process.exit(130); });
    process.once('exit', cleanup);
    const ids = new Set();
    for (const m of MUTANTS) { if (ids.has(m.id)) { process.stderr.write(`duplicate mutant id ${m.id}\n`); return 2; } ids.add(m.id); }
    let chosen = MUTANTS.filter((m) => (!opts.only || opts.only.includes(m.id)) && (!opts.area || m.area === opts.area));
    if (opts.only) { const unknown = opts.only.filter((id) => !ids.has(id)); if (unknown.length) { process.stderr.write(`unknown mutant(s): ${unknown.join(', ')}\n`); return 2; } }

    // every mutant must apply to the source as it is now
    const unapplied = [];
    const texts = new Map();
    for (const m of chosen) {
        const r = applyMutant(sources[m.file], m);
        if (!r.ok) unapplied.push({ id: m.id, why: r.why }); else texts.set(m.id, r.text);
    }
    if (unapplied.length) {
        process.stdout.write(`${unapplied.length} mutant(s) do not apply to the current source (the table is stale):\n${unapplied.map((u) => `  ${u.id}: ${u.why}`).join('\n')}\n`);
    }
    if (opts.check) {
        process.stdout.write(`${chosen.length - unapplied.length}/${chosen.length} mutants apply\n`);
        cleanup();
        return unapplied.length ? 1 : 0;
    }

    const results = [];
    try {
        // the unmutated copy must pass, twice (a flaky baseline would make every kill meaningless)
        for (let k = 0; k < 2; k += 1) {
            const dir = makeTree(base, `baseline-${k}`);
            const r = await runTests(dir, TEST_FILES, opts.timeout * 1000);
            rmDir(dir);
            process.stdout.write(`baseline ${k + 1}: ${r.code === 0 ? 'pass' : 'FAIL'} (${r.tests} tests, ${r.ms} ms)\n`);
            if (r.code !== 0) { process.stdout.write(`the unmutated driver does not pass its tests:\n${r.failed.join('\n') || r.tail}\n`); return 1; }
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
                    runTests(dir, filesFor(m.area), opts.timeout * 1000).then((r) => {
                        rmDir(dir);
                        const status = r.timedOut ? 'killed' : r.code === 0 ? 'SURVIVED' : 'killed';
                        const how = r.timedOut ? `timeout (${opts.timeout} s) in ${r.killedBy}` : r.code === 0 ? '' : r.failed.length ? `${r.killedBy}: ${r.failed.length} test(s): ${r.failed[0].slice(0, 80)}` : `${r.killedBy}: exit ${r.code}`;
                        results.push({ id: m.id, area: m.area, status, how, killedBy: r.killedBy, failed: r.failed, ms: r.ms, why: m.why, explained: m.explained ?? null });
                        process.stdout.write(`${m.id.padEnd(5)} ${status.padEnd(9)} ${m.area.padEnd(11)} ${m.why.slice(0, 70).padEnd(70)} ${how}\n`);
                        running -= 1;
                        if (next >= queue.length && running === 0) resolve(); else pump();
                    });
                }
                if (queue.length === 0) resolve();
            };
            pump();
        });
    } finally {
        cleanup();
    }
    results.sort((a, b) => a.id.localeCompare(b.id));
    const killed = results.filter((r) => r.status === 'killed');
    const survived = results.filter((r) => r.status === 'SURVIVED');
    const explained = survived.filter((r) => r.explained);
    const open = survived.filter((r) => !r.explained);
    const byArea = {};
    for (const r of results) { byArea[r.area] ??= { total: 0, killed: 0 }; byArea[r.area].total += 1; if (r.status === 'killed') byArea[r.area].killed += 1; }
    process.stdout.write(`\n${results.length} mutants applied: ${killed.length} killed, ${survived.length} survived (${explained.length} explained, ${open.length} not)${unapplied.length ? `, ${unapplied.length} did not apply` : ''}\n`);
    process.stdout.write(`by area: ${Object.entries(byArea).map(([a, v]) => `${a} ${v.killed}/${v.total}`).join(', ')}\n`);
    for (const r of open) process.stdout.write(`SURVIVOR ${r.id} (${r.area}): ${r.why}\n`);
    for (const r of explained) process.stdout.write(`explained ${r.id} (${r.area}): ${r.explained}\n`);
    if (opts.json) fs.writeFileSync(opts.json, `${JSON.stringify({ total: results.length, killed: killed.length, survived: survived.length, explained: explained.length, unapplied, byArea, results }, null, 2)}\n`);
    return open.length || unapplied.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}
