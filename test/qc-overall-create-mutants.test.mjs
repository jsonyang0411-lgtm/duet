import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MUTANTS, TESTS, main } from '../tools/qc-overall-create-mutants.mjs';

// tools/qc-overall-create-mutants.mjs is the table of hand-written mutants of `qianchuan plan-create-overall-product` (the body builder, the reads, the picker pre-check, the plan listings and their
// comparison, the read-back, the command and the pause kind it added) and runs them with the runner of tools/qc-overall-upgrade-mutants.mjs (and tools/w0-tools-mutants.mjs, whose own test shows that the runner kills or lets survive, never changes
// the working tree, and exits 1 for an unexplained survivor, a stale explanation or a mutant that cannot be applied). This test keeps the TABLE and the sources in step: a source line that is edited
// without the table makes `--check` fail here.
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

test('the table: one id each; every mutant names a source file and test files that exist, says what it does, changes something, and an explanation is a sentence', () => {
    assert.ok(MUTANTS.length >= 200, `at least two hundred hand-written mutants (${MUTANTS.length})`);
    const ids = MUTANTS.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const x of MUTANTS) {
        assert.match(x.id, /^[ORKLBCPDWTY]\d{2,3}$/);
        assert.ok(fs.existsSync(path.join(ROOT, x.file)), `${x.id}: ${x.file}`);
        assert.ok(x.tests.length > 0 && x.tests.every((t) => fs.existsSync(path.join(ROOT, t))), `${x.id}: its tests exist`);
        assert.ok(x.tests.every((t) => TESTS.includes(t)), `${x.id}: its tests are in TESTS`);
        assert.ok(typeof x.what === 'string' && x.what.length > 10, `${x.id} says what it does`);
        assert.ok(typeof x.find === 'string' && typeof x.replace === 'string' && x.find !== x.replace, `${x.id} changes something`);
        assert.ok(x.explained === undefined || x.explained.length > 40, `${x.id}: an explanation is a sentence`);
    }
    // the kinds of change: the builder, the reads, the picker, the read-back, the command, the pause kind, the 全域 body the differential holds and the announcement of a long wait
    for (const prefix of ['O', 'R', 'K', 'L', 'B', 'C', 'P', 'D', 'W', 'T', 'Y']) assert.ok(ids.some((id) => id.startsWith(prefix)), `${prefix}…`);
    // the files the mutants are for are the files this work added or changed (and create-body.mjs, which it must NOT change: its mutants prove the differential test sees a change)
    const files = [...new Set(MUTANTS.map((x) => x.file.replace('src/commands/qianchuan/', '')))].sort();
    assert.deepEqual(files, [
        'create-body-overall.mjs', 'create-body.mjs', 'create-listings-overall.mjs', 'create-picker-overall.mjs', 'create-readback-overall.mjs', 'create-reads-overall.mjs', 'pause-after-create.mjs',
        'plan-create-batch.mjs', 'plan-create-overall-product.mjs', 'read-back.mjs', 'src/read-retry.mjs',
    ]);
});

test('every test file the table runs exists, and the new ones are all in it', () => {
    for (const file of TESTS) assert.ok(fs.existsSync(path.join(ROOT, file)), file);
    const added = fs.readdirSync(path.join(ROOT, 'test')).filter((f) => /^qianchuan-create-overall-.*\.test\.mjs$/.test(f)).map((f) => `test/${f}`).sort();
    assert.deepEqual(added.filter((f) => !TESTS.includes(f)), [], 'a test file of the 乘方 create that no mutant runs');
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
    await assert.rejects(run(['--only', 'O01,X99']), /not in the table/);
});
