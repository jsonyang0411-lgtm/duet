import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MUTANTS, main } from '../tools/qc-overall-upgrade-mutants.mjs';

// tools/qc-overall-upgrade-mutants.mjs is the table of hand-written mutants of the 乘方 work on the plan writes (the table the account works in and the bodies of plan-switch / plan-budget / plan-roi / plan-delete for a 乘方 plan; the two conversion writes plan-upgrade-overall and plan-downgrade-uni and their shared module) and runs them with the runner of tools/w0-tools-mutants.mjs (whose own test shows that the runner kills or lets
// survive, never changes the working tree, and exits 1 for an unexplained survivor, a stale explanation or a mutant that cannot be applied). This test keeps the TABLE and the sources in step, as
// test/qc-overall-create-mutants.test.mjs does for the table of the 乘方 create: a source line that is edited without the table makes `--check` fail here (the review of the 乘方 create fix found a note of
// plan-switch.mjs turned into a template literal, which broke an anchor of the scene table, and nothing in the suite saw it).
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
    assert.ok(MUTANTS.length >= 300, `at least 300 hand-written mutants (${MUTANTS.length})`);
    const ids = MUTANTS.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const x of MUTANTS) {
        assert.match(x.id, /^[A-Z]{1,2}\d{2,3}$/);
        assert.ok(fs.existsSync(path.join(ROOT, x.file)), `${x.id}: ${x.file}`);
        assert.ok(x.tests.length > 0 && x.tests.every((t) => fs.existsSync(path.join(ROOT, t))), `${x.id}: its tests exist`);
        assert.ok(typeof x.what === 'string' && x.what.length > 10, `${x.id} says what it does`);
        assert.ok(typeof x.find === 'string' && x.find.length > 0 && typeof x.replace === 'string' && x.find !== x.replace, `${x.id} changes something`);
        assert.ok(x.explained === undefined || x.explained.length > 40, `${x.id}: an explanation is a sentence`);
    }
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
    await assert.rejects(run(['--only', 'C01,X99']), /not in the table/);
});
