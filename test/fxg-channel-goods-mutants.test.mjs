import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MUTANTS, TESTS, main } from '../tools/fxg-channel-goods-mutants.mjs';

// tools/fxg-channel-goods-mutants.mjs is the table of hand-written mutants of the 渠道品 commands, run with the runner of tools/qc-overall-upgrade-mutants.mjs (whose own tests show that it kills or lets survive,
// never touches the working tree, and exits 1 for an unexplained survivor, a stale explanation or a mutant that cannot be applied). This test keeps the TABLE and the sources in step: a source line that is edited
// without the table makes `--check` fail here. The mutants themselves are run by hand (they copy the tree and run five test files each: minutes, not seconds).
const ROOT = path.resolve(import.meta.dirname, '..');

/** main() of the runner with console.log collected. */
async function run(argv) {
    const lines = [];
    const real = console.log;
    console.log = (...parts) => lines.push(parts.join(' '));
    try {
        const code = await main(argv);
        return { code, text: lines.join('\n') };
    } finally { console.log = real; }
}

test('the table: one id each; every mutant names a source file and test files that exist, says what it does, changes something, and an explanation is a sentence', () => {
    assert.ok(MUTANTS.length >= 30, `at least thirty hand-written mutants (${MUTANTS.length})`);
    const ids = MUTANTS.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const x of MUTANTS) {
        assert.match(x.id, /^[BVGRLSH]\d{2}$/);
        assert.ok(fs.existsSync(path.join(ROOT, x.file)), `${x.id}: ${x.file}`);
        assert.ok(x.tests.length > 0 && x.tests.every((t) => fs.existsSync(path.join(ROOT, t))), `${x.id}: its tests exist`);
        assert.ok(x.tests.every((t) => TESTS.includes(t)), `${x.id}: its tests are in TESTS`);
        assert.ok(typeof x.what === 'string' && x.what.length > 10, `${x.id} says what it does`);
        assert.ok(typeof x.find === 'string' && typeof x.replace === 'string' && x.find !== x.replace, `${x.id} changes something`);
        assert.ok(x.explained === undefined || x.explained.length > 40, `${x.id}: an explanation is a sentence`);
    }
    // the kinds of change: the body, the values, the gates, the read-back, the binding, the status and delete, the readers
    for (const prefix of ['B', 'V', 'G', 'R', 'L', 'S', 'H']) assert.ok(ids.some((id) => id.startsWith(prefix)), `${prefix}…`);
    // the files the mutants are for are the files this work added
    const files = [...new Set(MUTANTS.map((x) => x.file.replace('src/commands/fxg/', '')))].sort();
    assert.deepEqual(files, ['channel-goods-bind.mjs', 'channel-goods-common.mjs', 'channel-goods-create.mjs', 'channel-goods-delete.mjs', 'channel-goods-list.mjs', 'channel-goods-status.mjs']);
});

test('every test file the table runs exists, and the channel-goods test files that exercise a command are all in it', () => {
    for (const file of TESTS) assert.ok(fs.existsSync(path.join(ROOT, file)), file);
    const present = fs.readdirSync(path.join(ROOT, 'test')).filter((f) => /^fxg-channel-goods-(common|create|bind|status|list)\.test\.mjs$/.test(f)).map((f) => `test/${f}`).sort();
    assert.deepEqual(present, [...TESTS].sort());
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
    await assert.rejects(run(['--only', 'B01,X99']), /not in the table/);
});
