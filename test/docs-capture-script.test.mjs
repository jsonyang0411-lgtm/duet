import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, positiveInt } from '../src/args.mjs';
import { options } from '../src/commands/capture.mjs';
import { prepareScript } from '../src/capture-script.mjs';
import * as pageDriver from '../src/page-driver.mjs';

// F-05 / REG-01: the only complete `capture --script` command of the README was refused by the tool itself (a script of 20 s in a window of 17 s, less the 2 s tail) and no test read the commands in the
// documents. This one does: every command example of the README and docs/*.md that names a script file is run through the checks capture makes before it opens anything (prepareScript, no browser) and must be
// accepted. A span that names no real script (a placeholder such as <文件>) is not an example of a command that runs: it is counted, and said.
const ROOT = path.resolve(import.meta.dirname, '..');
const docFiles = () => ['README.md', 'CLAUDE.md', ...fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];

/** Every span of a document that starts at the word `capture` and runs to the next backtick or the end of the line, and names --script: { file, line, tokens }. */
export function scriptCommands(text, file) {
    const out = [];
    text.split('\n').forEach((line, i) => {
        for (const m of line.matchAll(/\bcapture((?: [^`\n]*)?)/g)) {
            if (!/(^|\s)--script(\s|=|$)/.test(m[1])) continue;
            out.push({ file, line: i + 1, tokens: m[1].trim().split(/\s+/).filter(Boolean) });
        }
    });
    return out;
}

/** The checks capture makes before it opens anything, for the arguments of one command: null when they pass, the usage error's text when they do not. */
export function refusal(tokens) {
    const { opts } = parseArgs(tokens, options);
    const seconds = positiveInt(opts, 'seconds', 30);
    const armAfter = positiveInt(opts, 'arm-after', 10);
    const at = (p) => path.resolve(ROOT, p);
    try {
        prepareScript(opts, { driver: pageDriver, seconds, armAfter, blockWrites: Boolean(opts['block-writes']), statFile: (p) => fs.statSync(at(p)), readFile: (p, enc) => fs.readFileSync(at(p), enc) });
        return null;
    } catch (err) { return String(err?.message ?? err); }
}

const isFileName = (t) => /^[\w./-]+\.json$/.test(t ?? '');

test('every command example of the README and docs/*.md that names a script file is accepted by the checks capture makes before it opens anything — prepareScript, no browser — and the ones that name none are placeholders', () => {
    const checked = [];
    const placeholders = [];
    const problems = [];
    for (const f of docFiles()) {
        for (const c of scriptCommands(fs.readFileSync(path.join(ROOT, f), 'utf8'), f)) {
            const at = c.tokens.findIndex((t) => t === '--script' || t.startsWith('--script='));
            const file = c.tokens[at] === '--script' ? c.tokens[at + 1] : c.tokens[at].slice('--script='.length);
            if (!isFileName(file)) { placeholders.push(`${c.file}:${c.line}`); continue; }
            // (only the part that is a command: up to the first word that is prose)
            const tokens = c.tokens.slice(0, c.tokens.findIndex((t, i) => i > 0 && /[^\x00-\x7f`]/.test(t)) === -1 ? undefined : c.tokens.findIndex((t, i) => i > 0 && /[^\x00-\x7f`]/.test(t)));
            let why;
            try { why = refusal(tokens); } catch (err) { why = `the arguments do not parse: ${err.message}`; }
            checked.push(`${c.file}:${c.line}`);
            if (why) problems.push(`${c.file}:${c.line}: ${why}`);
        }
    }
    assert.deepEqual(problems, [], 'a command of the documents that capture refuses');
    assert.ok(checked.includes('README.md:58') || checked.some((x) => x.startsWith('README.md:')), `the README's own example is among the ${checked.length} that were checked: ${checked.join(', ')}`);
    assert.ok(placeholders.length >= 1, 'the spans that carry a placeholder are told apart from the examples');
});

test('the check of the examples sees a refusal: the README command as it was (a 20 s script in a 25 s window armed after 8 s) is refused, a window of 32 s takes it, a script that needs a --keep-tab it may not have is refused', () => {
    const base = ['--site', 'fxg', '--url', '/ffa/g/list', '--block-writes', '--arm-after', '8', '--script', 'docs/examples/capture-script-delete-row.json', '--out', '/tmp/x-not-there.json'];
    assert.match(refusal([...base, '--seconds', '25']), /its total time limit \(20000 ms\) does not fit in the 17 s left after arming/);
    assert.equal(refusal([...base, '--seconds', '40']), null);
    assert.match(refusal([...base, '--seconds', '40', '--keep-tab']), /--keep-tab cannot go with --script/);
    assert.match(refusal(base.filter((t) => t !== '--block-writes').concat(['--seconds', '40'])), /a script needs --block-writes/);
    // and the spans are found the way a reader finds them
    const found = scriptCommands('text `dy capture --script <文件>` and\nnode bin/dy.mjs capture --site fxg --url /a --script docs/examples/capture-script-survey.json --out x\nno script: capture --site fxg', 'x.md');
    assert.deepEqual(found.map((c) => [c.line, c.tokens.includes('--script')]), [[1, true], [2, true]]);
});
