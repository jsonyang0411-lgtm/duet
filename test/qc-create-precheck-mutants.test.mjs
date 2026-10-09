import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MUTANTS, TESTS, main } from '../tools/qc-create-precheck-mutants.mjs';

// tools/qc-create-precheck-mutants.mjs is the table of hand-written mutants of the product picker's check (src/commands/qianchuan/product-precheck.mjs and the places where plan-create-uni-product and
// plan-edit-products call it) and runs them with the runner of tools/w0-tools-mutants.mjs (whose own test shows that the runner kills or lets survive, never changes the working tree, and exits 1 for an
// unexplained survivor, a stale explanation or a mutant that cannot be applied). This test keeps the TABLE and the sources in step: a source line that is edited without the table makes `--check` fail here.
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

test('the table: at least twenty mutants, one id each; every mutant names a source file and test files that exist, says what it does, and changes something', () => {
    assert.ok(MUTANTS.length >= 20, `at least twenty hand-written mutants (${MUTANTS.length})`);
    const ids = MUTANTS.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const x of MUTANTS) {
        assert.match(x.id, /^[MCEFPRS]\d{2}$/);
        assert.ok(fs.existsSync(path.join(ROOT, x.file)), `${x.id}: ${x.file}`);
        assert.ok(x.tests.length > 0 && x.tests.every((t) => fs.existsSync(path.join(ROOT, t))), `${x.id}: its tests exist`);
        assert.ok(typeof x.what === 'string' && x.what.length > 10, `${x.id} says what it does`);
        assert.ok(typeof x.find === 'string' && typeof x.replace === 'string' && x.find !== x.replace, `${x.id} changes something`);
        assert.ok(x.explained === undefined || x.explained.length > 40, `${x.id}: an explanation is a sentence`);
    }
    assert.deepEqual(TESTS.filter((t) => !t.includes('precheck')).sort(), ['test/qianchuan-create-uni-product.test.mjs', 'test/qianchuan-plan-edit-products.test.mjs']);
    // the kinds of change: the module's own, the create command's, the edit command's, the whole-form run's, the shared reads
    for (const prefix of ['M', 'C', 'E', 'F', 'P', 'R', 'S']) assert.ok(ids.some((id) => id.startsWith(prefix)), `${prefix}…`);
    assert.deepEqual(MUTANTS.filter((x) => x.explained).map((x) => x.id), [], 'every mutant of the table is killed: there is no survivor to explain');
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
