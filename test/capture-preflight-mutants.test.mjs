import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MUTANTS, TESTS, main } from '../tools/capture-preflight-mutants.mjs';

// tools/capture-preflight-mutants.mjs is the table of hand-written mutants of the four-signal rule of `capture` (a request is notSent only when all four signals hold) and of the way a --block
// text treats the CORS preflight of a match, and runs them with the runner of tools/w0-tools-mutants.mjs (whose own test shows that the runner kills or lets survive, never changes the working tree,
// and exits 1 for an unexplained survivor, a stale explanation or a mutant that cannot be applied). This test keeps the TABLE and the sources in step: a source line that is edited without the table
// makes `--check` fail here — and every mutant names the test that kills it, which must exist.
const ROOT = path.resolve(import.meta.dirname, '..');

/** main() of the runner with console.log collected. */
async function run(argv, deps) {
    const lines = [];
    const real = console.log;
    console.log = (...parts) => lines.push(parts.join(' '));
    try {
        const code = await main(argv, deps);
        return { code, text: lines.join('\n') };
    } finally { console.log = real; }
}

/** The titles of the tests of a test file (the text of the first argument of test('…', …), apostrophes unescaped). */
const titlesOf = (file) => [...fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/^test\('((?:[^'\\\n]|\\.)*)'/gm)].map((x) => x[1].replace(/\\'/g, '\''));

test('the table: at least fifty mutants, one id each; every mutant names a source file and test files that exist, says what it does, changes something, and names the test that kills it', () => {
    assert.ok(MUTANTS.length >= 50, `at least fifty hand-written mutants (${MUTANTS.length})`);
    const ids = MUTANTS.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length);
    const titles = TESTS.flatMap(titlesOf);
    assert.ok(titles.length > 30, 'the titles of the tests are found');
    for (const x of MUTANTS) {
        assert.match(x.id, /^M\d{2}$/);
        assert.ok(fs.existsSync(path.join(ROOT, x.file)), `${x.id}: ${x.file}`);
        assert.ok(x.tests.length > 0 && x.tests.every((t) => fs.existsSync(path.join(ROOT, t))), `${x.id}: its tests exist`);
        assert.ok(typeof x.what === 'string' && x.what.length > 10, `${x.id} says what it does`);
        assert.ok(typeof x.find === 'string' && typeof x.replace === 'string' && x.find !== x.replace, `${x.id} changes something`);
        assert.ok(typeof x.by === 'string' && x.by.length > 8 && titles.some((t) => t.includes(x.by)), `${x.id}: the test that kills it exists (${x.by})`);
        assert.ok(x.explained === undefined || x.explained.length > 40, `${x.id}: an explanation is a sentence`);
    }
    // the four signals, the session, the pauses, the reason, the preflight of a match and what is said are all there
    for (const word of ['signal 1', 'signal 2', 'signal 3', 'signal 4']) assert.ok(MUTANTS.some((x) => x.by.includes(word)), word);
    assert.ok(MUTANTS.some((x) => x.what.includes('session')) && MUTANTS.some((x) => x.what.includes('paused')) && MUTANTS.some((x) => x.what.includes('reason')) && MUTANTS.some((x) => x.what.includes('--block')));
});

test('--check: every piece the table changes occurs exactly once in the file it is for — a source that is edited without the table fails here', async () => {
    const r = await run(['--check']);
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, new RegExp(`^${MUTANTS.length} mutants checked, 0 bad$`, 'm'));
});

test('--list prints the table and runs nothing; an unknown --only is refused', async () => {
    const listed = await run(['--list']);
    assert.equal(listed.code, 0);
    assert.equal(listed.text.split('\n').length, MUTANTS.length);
    await assert.rejects(run(['--only', 'M01,X99']), /not in the table/);
});
