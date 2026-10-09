import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MUTANTS, TESTS, checkTable, main } from '../tools/paging-mutants.mjs';

// tools/paging-mutants.mjs is the table of hand-written mutants of the concurrent paging (src/paging.mjs, src/read.mjs, the order of urgency in src/errors.mjs, the halt of src/http-transport.mjs and the four commands that read pages a few at a time) and the runner that applies
// them one at a time to scratch copies. Its table points at exact pieces of those files; these tests keep the table and the code in step (code that is edited without the table makes `--check` fail
// here, and the table says which mutant to update). They do not run the mutants — each is a run of the test files the tool lists; the tool does that, under `nice -n 15`.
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

test('the table: ids once each, mutants over the reader, the options and the four commands; each names a file and says what it does and changes something; none is expected to survive', () => {
    assert.ok(MUTANTS.length >= 60, `at least sixty hand-written mutants (${MUTANTS.length})`);
    const ids = MUTANTS.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const m of MUTANTS) {
        assert.match(m.id, /^[A-Z]\d{2}$/);
        assert.ok(fs.existsSync(path.join(ROOT, m.file)), `${m.id}: ${m.file} exists`);
        assert.ok(typeof m.what === 'string' && m.what.length > 10, `${m.id} says what it does`);
        assert.ok(typeof m.find === 'string' && m.find.length > 0 && typeof m.replace === 'string' && m.find !== m.replace, `${m.id} changes something`);
        assert.ok(m.explained === undefined || m.explained.length > 40, `${m.id}: an explanation is a sentence`);
    }
    assert.deepEqual(MUTANTS.filter((m) => m.explained).map((m) => m.id), [], 'every mutant is killed by the tests: none is an expected survivor');
    const files = new Set(MUTANTS.map((m) => m.file));
    for (const f of ['src/paging.mjs', 'src/read.mjs', 'src/errors.mjs', 'src/http-transport.mjs', 'src/commands/compass/product-list.mjs', 'src/commands/qianchuan/plan-product-candidates.mjs', 'src/commands/fxg/products.mjs', 'src/commands/fxg/products-tab.mjs']) {
        assert.ok(files.has(f), `${f} has mutants`);
    }
    assert.ok(TESTS.length >= 8 && TESTS.every((t) => fs.existsSync(path.join(ROOT, t))), 'the test files the mutants are run against exist');
});

test('--check: every piece the table changes occurs exactly once in the file it is for — code edited without the table fails here', async () => {
    assert.deepEqual(checkTable(), []);
    const r = await run(['--check']);
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /^\d+ mutants, 0 bad$/m);
    // and it sees a piece that is not there, one that is there twice, one that changes nothing, a file that is not there and an id used twice
    const broken = [
        { id: 'S01', file: 'src/paging.mjs', what: 'not in the file at all', find: 'this text is not in the file', replace: 'x' },
        { id: 'S02', file: 'src/paging.mjs', what: 'in the file more than once', find: 'return {', replace: 'return  {' },
        { id: 'S03', file: 'src/paging.mjs', what: 'changes nothing', find: 'export const MAX_CONCURRENCY = 8;', replace: 'export const MAX_CONCURRENCY = 8;' },
        { id: 'S04', file: 'src/no-such-file.mjs', what: 'a file that is not there', find: 'x', replace: 'y' },
        { id: 'S05', file: 'src/paging.mjs', what: 'an id used twice (1)', find: 'export const MAX_CONCURRENCY = 8;', replace: 'export const MAX_CONCURRENCY = 9;' },
        { id: 'S05', file: 'src/paging.mjs', what: 'an id used twice (2)', find: 'export const MAX_CONCURRENCY = 8;', replace: 'export const MAX_CONCURRENCY = 7;' },
    ];
    const problems = checkTable(broken);
    const byId = (id) => problems.filter((p) => p.id === id).map((p) => p.problem);
    assert.match(byId('S01')[0], /occurs 0 times/);
    assert.match(byId('S02')[0], /occurs \d+ times/);
    assert.ok(Number(/occurs (\d+) times/.exec(byId('S02')[0])[1]) > 1);
    assert.deepEqual(byId('S03'), ['the change changes nothing']);
    assert.match(byId('S04')[0], /cannot be read/);
    assert.ok(byId('S05').includes('the id is used twice'));
    const bad = await run(['--check'], { mutants: broken });
    assert.equal(bad.code, 1);
    assert.match(bad.text, /^S01 BAD: the piece to change occurs 0 times in src\/paging\.mjs$/m);
    assert.match(bad.text, /^\d+ mutants, \d+ bad$/m);
});

test('--list prints the table and runs nothing; a bad table stops the run before anything is copied; an unknown --only, a bad --jobs or --timeout and an unknown argument are refused', async () => {
    const listed = await run(['--list']);
    assert.equal(listed.code, 0);
    assert.equal(listed.text.split('\n').length, MUTANTS.length);
    assert.match(listed.text, /^P01 {2}src\/paging\.mjs {2}the pool allows one request more than n in flight$/m);
    const some = await run(['--list', '--only', 'P01,C02']);
    assert.deepEqual(some.text.split('\n').map((l) => l.split(' ')[0]), ['P01', 'C02']);
    const refused = await run([], { mutants: [{ id: 'S01', file: 'src/paging.mjs', what: 'not in the file at all', find: 'this text is not in the file', replace: 'x' }] });
    assert.equal(refused.code, 1, 'a run with a bad table does not start');
    assert.match(refused.text, /^S01 BAD/m);
    await assert.rejects(() => run(['--only', 'NOPE']), /no such mutant: NOPE/);
    await assert.rejects(() => run(['--jobs', '0']), /--jobs must be a whole number from 1 to 16/);
    await assert.rejects(() => run(['--timeout', '5']), /--timeout must be a number of milliseconds, at least 1000/);
    await assert.rejects(() => run(['--jobs']), /--jobs needs a value/);
    await assert.rejects(() => run(['--frobnicate']), /unknown argument --frobnicate/);
});
