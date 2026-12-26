#!/usr/bin/env node
// Mutation check for new modules: does the test suite notice when the code is changed?
//
//   node tools/mutate.mjs --src src/ark/foo.mjs,src/commands/foo.mjs --test test/foo.test.mjs [--max 150] [--seed 1] [--timeout 90000] [--list] [--root <dir>] [--lines 236-420]
//   --lines A-B keeps only the mutants whose line is in A..B (with several --src it applies to every file: use it with one, e.g. your own entries of src/write-guard.mjs)
//
// Each mutant is ONE small change to one line of a source file (a comparison flipped, && ↔ ||, a literal moved, a negation dropped, a guard that throws
// switched off, …), made in a throw-away copy of the project; the named test files are run against it. A mutant that makes a test fail is "caught"; one that
// leaves every test green SURVIVED — either a test is missing or the change does not change behaviour (an equivalent mutant: say why). The working tree is never touched.
// Operators work on a masked line (string, template and regex literals and comments blanked out), so the text inside them is not mutated.
//
// Exit 0 when nothing survived, 1 when something did, 2 on a usage error. Pure Node, no dependencies.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Blank out comments and string / template / regex literals in a file's text, keeping every character position: returns the masked text (same length,
 * newlines kept). Code positions keep their characters; everything inside a literal or comment becomes a space.
 */
export function mask(text) {
    const out = text.split('');
    const n = text.length;
    let i = 0;
    let prevSignificant = '';      // last non-space code character, to tell a regex from a division
    let prevWord = '';
    const blank = (from, to) => { for (let k = from; k < to; k += 1) if (out[k] !== '\n') out[k] = ' '; };
    const regexAllowed = () => prevSignificant === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prevSignificant) || ['return', 'typeof', 'case', 'in', 'of', 'throw', 'delete', 'void', 'yield', 'await'].includes(prevWord);
    while (i < n) {
        const c = text[i];
        const d = text[i + 1];
        if (c === '/' && d === '/') { const e = text.indexOf('\n', i); const end = e < 0 ? n : e; blank(i, end); i = end; continue; }
        if (c === '/' && d === '*') { const e = text.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; blank(i, end); i = end; continue; }
        if (c === '"' || c === "'") {
            let j = i + 1;
            while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
            blank(i + 1, Math.min(j, n)); i = j + 1; prevSignificant = c; prevWord = ''; continue;
        }
        if (c === '`') {
            let j = i + 1;
            let depth = 0;
            while (j < n) {
                if (depth === 0 && text[j] === '`') break;
                if (text[j] === '\\') { j += 2; continue; }
                if (text[j] === '$' && text[j + 1] === '{') { depth += 1; j += 2; continue; }
                if (depth > 0 && text[j] === '{') depth += 1;
                if (depth > 0 && text[j] === '}') depth -= 1;
                j += 1;
            }
            blank(i + 1, Math.min(j, n)); i = j + 1; prevSignificant = '`'; prevWord = ''; continue;
        }
        if (c === '/' && regexAllowed()) {
            let j = i + 1;
            let inClass = false;
            while (j < n && text[j] !== '\n') {
                if (text[j] === '\\') { j += 2; continue; }
                if (text[j] === '[') inClass = true;
                else if (text[j] === ']') inClass = false;
                else if (text[j] === '/' && !inClass) break;
                j += 1;
            }
            if (j < n && text[j] === '/') { blank(i + 1, j); i = j + 1; while (/[a-z]/.test(text[i] ?? '')) i += 1; prevSignificant = '/'; prevWord = ''; continue; }
        }
        if (/[A-Za-z_$]/.test(c)) {
            let j = i;
            while (j < n && /[\w$]/.test(text[j])) j += 1;
            prevWord = text.slice(i, j); prevSignificant = text[j - 1]; i = j; continue;
        }
        if (!/\s/.test(c)) { prevSignificant = c; prevWord = ''; }
        i += 1;
    }
    return out.join('');
}

const WORD = (w) => new RegExp(`(?<![\\w$.])${w}(?![\\w$])`, 'g');

/** The mutants of one line: [{ op, start, end, to }] positions in the (masked == original) line. */
export function lineMutants(masked) {
    const found = [];
    const add = (op, start, end, to) => found.push({ op, start, end, to });
    for (const m of masked.matchAll(/===|!==/g)) add('eq-flip', m.index, m.index + m[0].length, m[0] === '===' ? '!==' : '===');
    for (const m of masked.matchAll(/&&|\|\|/g)) add('logic-flip', m.index, m.index + 2, m[0] === '&&' ? '||' : '&&');
    for (const m of masked.matchAll(/>=|<=/g)) add('bound-strict', m.index, m.index + 2, m[0] === '>=' ? '>' : '<');
    for (const m of masked.matchAll(/(?<![=<>!-])([<>])(?![=<>])/g)) add('bound-loose', m.index, m.index + 1, `${m[1]}=`);
    for (const m of masked.matchAll(WORD('true'))) add('bool-flip', m.index, m.index + 4, 'false');
    for (const m of masked.matchAll(WORD('false'))) add('bool-flip', m.index, m.index + 5, 'true');
    for (const m of masked.matchAll(/(?<![\w$.])(\d+)(?![\w$.])/g)) add('number-step', m.index, m.index + m[1].length, String(Number(m[1]) + 1));
    for (const m of masked.matchAll(/(?<![=!<>])!(?![=])(?=[\w$(])/g)) add('negation-drop', m.index, m.index + 1, '');
    for (const m of masked.matchAll(/ \?\? /g)) add('nullish-or', m.index, m.index + 4, ' || ');
    for (const m of masked.matchAll(/(?<=[\w$)\]'"`]) ([+-]) (?=[\w$('"`])/g)) add('arith-flip', m.index + 1, m.index + 2, m[1] === '+' ? '-' : '+');
    // guards written on one line: if (COND) throw …  — switch the condition off, and negate it
    const g = masked.match(/\bif \(/);
    if (g) {
        let depth = 0; let end = -1;
        for (let k = g.index + 3; k < masked.length; k += 1) {
            if (masked[k] === '(') depth += 1;
            else if (masked[k] === ')') { depth -= 1; if (depth === 0) { end = k; break; } }
        }
        if (end > 0) {
            const open = g.index + 4;
            add('if-negate', open, end, `!(${masked.slice(open, end)})`);
            if (/^\s*(throw|return)\b/.test(masked.slice(end + 1))) add('guard-off', open, end, 'false');
        }
    }
    for (const m of masked.matchAll(/\bthrow\b(?=\s)/g)) add('throw-to-return', m.index, m.index + 5, 'return');
    return found;
}

/** Every mutant of a file: [{ line, op, from, to, text }] with the full mutated text. */
export function fileMutants(text) {
    const lines = text.split('\n');
    const maskedLines = mask(text).split('\n');
    const out = [];
    for (let li = 0; li < lines.length; li += 1) {
        if (!lines[li].trim() || maskedLines[li].trim() === '') continue;
        if (/^\s*(import|export \* from)\b/.test(lines[li])) continue;
        const seen = new Set();
        for (const m of lineMutants(maskedLines[li])) {
            let replacement = m.to;
            // masked text is blanked inside literals: take the original characters where the mutant keeps them
            if (m.op === 'if-negate') replacement = `!(${lines[li].slice(m.start, m.end)})`;
            const mutatedLine = lines[li].slice(0, m.start) + replacement + lines[li].slice(m.end);
            if (mutatedLine === lines[li] || seen.has(`${m.op}:${mutatedLine}`)) continue;
            seen.add(`${m.op}:${mutatedLine}`);
            const copy = lines.slice();
            copy[li] = mutatedLine;
            out.push({ line: li + 1, op: m.op, from: lines[li].trim(), to: mutatedLine.trim(), text: copy.join('\n') });
        }
    }
    return out;
}

function parseArgs(argv) {
    const o = { max: 150, seed: 1, timeout: 90000, list: false, root: HERE };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--src') o.src = argv[++i].split(',').filter(Boolean);
        else if (a === '--test') o.test = argv[++i].split(',').filter(Boolean);
        else if (a === '--max') o.max = Number(argv[++i]);
        else if (a === '--seed') o.seed = Number(argv[++i]);
        else if (a === '--timeout') o.timeout = Number(argv[++i]);
        else if (a === '--root') o.root = path.resolve(argv[++i]);
        else if (a === '--lines') {
            const m = /^(\d+)-(\d+)$/.exec(argv[++i] ?? '');
            if (!m || Number(m[1]) > Number(m[2])) throw new Error('--lines takes A-B, two line numbers with A <= B');
            o.lines = [Number(m[1]), Number(m[2])];
        }
        else if (a === '--list') o.list = true;
        else throw new Error(`unknown argument ${a}`);
    }
    if (!o.src?.length || !o.test?.length) throw new Error('--src and --test are required');
    if (![o.max, o.seed, o.timeout].every(Number.isInteger) || o.max < 1) throw new Error('--max, --seed and --timeout must be whole numbers (max >= 1)');
    return o;
}

/** Deterministic sample of `k` items (a small LCG, so the same seed gives the same run). */
function sample(items, k, seed) {
    if (items.length <= k) return items;
    let s = seed >>> 0 || 1;
    const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
    const idx = items.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i -= 1) { const j = Math.floor(next() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    return idx.slice(0, k).sort((a, b) => a - b).map((i) => items[i]);
}

/** The environment of a nested `node --test`: inside a test run NODE_TEST_CONTEXT is set, and a child that inherits it runs as a worker (its failures do not set the exit code). */
const cleanEnv = () => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; return e; };

export function run(opts) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-mutate-'));
    try {
        for (const d of ['src', 'test', 'reference', 'bin', 'tools']) if (fs.existsSync(path.join(opts.root, d))) fs.cpSync(path.join(opts.root, d), path.join(tmp, d), { recursive: true });
        fs.copyFileSync(path.join(opts.root, 'package.json'), path.join(tmp, 'package.json'));
        for (const f of opts.test) if (!fs.existsSync(path.join(tmp, f))) throw new Error(`test file not found: ${f}`);
        const baseline = spawnSync(process.execPath, ['--test', ...opts.test], { cwd: tmp, encoding: 'utf8', timeout: opts.timeout, env: cleanEnv() });
        if (baseline.status !== 0) throw new Error(`the tests do not pass on the unmodified code, so there is nothing to compare against:\n${(baseline.stdout || '').split('\n').slice(-25).join('\n')}`);
        const results = [];
        for (const src of opts.src) {
            const file = path.join(tmp, src);
            if (!fs.existsSync(file)) throw new Error(`source file not found: ${src}`);
            const original = fs.readFileSync(file, 'utf8');
            const all = fileMutants(original).filter((m) => !opts.lines || (m.line >= opts.lines[0] && m.line <= opts.lines[1]));
            const chosen = sample(all, Math.ceil(opts.max / opts.src.length), opts.seed);
            if (opts.list) { for (const m of chosen) results.push({ file: src, line: m.line, op: m.op, from: m.from, to: m.to, status: 'listed' }); continue; }
            for (const m of chosen) {
                fs.writeFileSync(file, m.text);
                const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
                let status;
                if (check.status !== 0) status = 'invalid';
                else {
                    const r = spawnSync(process.execPath, ['--test', ...opts.test], { cwd: tmp, encoding: 'utf8', timeout: opts.timeout, env: cleanEnv() });
                    status = r.status === 0 ? 'survived' : 'caught';
                }
                results.push({ file: src, line: m.line, op: m.op, from: m.from, to: m.to, status });
            }
            fs.writeFileSync(file, original);
        }
        const count = (s) => results.filter((r) => r.status === s).length;
        return { total: results.length, caught: count('caught'), survived: count('survived'), invalid: count('invalid'), survivors: results.filter((r) => r.status === 'survived'), ...(opts.list ? { listed: results } : {}) };
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    let opts;
    try { opts = parseArgs(process.argv.slice(2)); } catch (e) { process.stderr.write(`${e.message}\n`); process.exit(2); }
    let summary;
    try { summary = run(opts); } catch (e) { process.stderr.write(`${e.message}\n`); process.exit(2); }
    process.stdout.write(`${JSON.stringify(summary, null, 1)}\n`);
    process.stderr.write(`mutants: ${summary.total} — caught ${summary.caught}, survived ${summary.survived}, invalid ${summary.invalid}\n`);
    process.exit(summary.survived ? 1 : 0);
}
