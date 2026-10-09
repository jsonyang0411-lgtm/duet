import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MUTANTS, isInside, main } from '../tools/w0-tools-mutants.mjs';

// tools/w0-tools-mutants.mjs is the table of hand-written mutants of tools/capture-names.mjs and tools/with-identity.mjs and the runner that applies them one at a time to scratch copies (docs/VALIDATION.md
// section 26). Its table points at exact pieces of the two tools; these tests keep the table and the tools in step (a tool that is edited without the table makes `--check` fail here), and show that the runner
// does what it says: kills or lets survive, never changes the working tree, says UNEXPLAINED / stale / BAD and exits 1 for them. Offline, like the rest.
const ROOT = path.resolve(import.meta.dirname, '..');
const digest = (file) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, file))).digest('hex');
const GUARDED = ['tools/capture-names.mjs', 'tools/with-identity.mjs', 'tools/w0-tools-mutants.mjs', 'test/capture-names.test.mjs', 'test/with-identity.test.mjs'];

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
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dy-w0t-runner-'));

test('the table: ids N01.. and W01.. once each; every mutant names a tool and test files that exist, a reason it exists and a change; only the ones with a reason are survivors', () => {
    assert.ok(MUTANTS.length >= 40, `at least forty hand-written mutants (${MUTANTS.length})`);
    const ids = MUTANTS.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const m of MUTANTS) {
        assert.match(m.id, /^[NW]\d{2,3}$/);
        assert.equal(m.file, m.id.startsWith('N') ? 'tools/capture-names.mjs' : 'tools/with-identity.mjs');
        assert.ok(m.tests.length > 0 && m.tests.every((t) => fs.existsSync(path.join(ROOT, t))), m.id);
        assert.ok(typeof m.what === 'string' && m.what.length > 10, `${m.id} says what it does`);
        assert.ok(typeof m.find === 'string' && typeof m.replace === 'string' && m.find !== m.replace, `${m.id} changes something`);
        assert.ok(m.explained === undefined || m.explained.length > 40, `${m.id}: an explanation is a sentence`);
    }
    assert.deepEqual(MUTANTS.filter((m) => m.explained).map((m) => m.id), ['N38'], 'the only survivor the table expects');
    assert.ok(MUTANTS.filter((m) => m.id.startsWith('N')).length >= 60 && MUTANTS.filter((m) => m.id.startsWith('W')).length >= 60);
});

test('--check: every piece the table changes occurs exactly once in the file it is for — a tool that is edited without the table fails here', async () => {
    const r = await run(['--check']);
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /^\d+ mutants checked, 0 bad$/m);
    // and it sees a piece that is not there, and one that is there twice
    const broken = [
        { id: 'S1', file: 'tools/capture-names.mjs', tests: ['test/capture-names.test.mjs'], what: 'not in the file at all', find: 'this text is not in the file', replace: 'x' },
        { id: 'S2', file: 'tools/capture-names.mjs', tests: ['test/capture-names.test.mjs'], what: 'in the file more than once', find: 'return refuse(', replace: 'return refuse (' },
    ];
    const bad = await run(['--check'], { mutants: broken });
    assert.equal(bad.code, 1);
    assert.match(bad.text, /^S1 BAD: the piece to change occurs 0 times$/m);
    assert.ok(Number(/^S2 BAD: the piece to change occurs (\d+) times$/m.exec(bad.text)?.[1]) > 1, bad.text);
});

test('--list prints the table and runs nothing; an unknown --only, two mutants with one id and a bad --jobs are refused', async () => {
    const listed = await run(['--list']);
    assert.equal(listed.code, 0);
    assert.equal(listed.text.split('\n').length, MUTANTS.length);
    assert.match(listed.text, /^N38 .*\[explained survivor\]$/m);
    await assert.rejects(run(['--only', 'N01,X99']), /not in the table/);
    await assert.rejects(run(['--check'], { mutants: [MUTANTS[0], MUTANTS[0]] }), /one id/);
    await assert.rejects(run(['--jobs', '0']), /--jobs is 1 to 6/);
    await assert.rejects(run(['--jobs', '9']), /--jobs is 1 to 6/);
    await assert.rejects(run(['--bogus']), /unknown argument/);
});

test('isInside: the directory itself, anything below it, a link into it, a path that does not exist yet below it — and nothing else', () => {
    const outside = scratch();
    assert.equal(isInside(ROOT, ROOT), true);
    assert.equal(isInside(path.join(ROOT, 'tools'), ROOT), true);
    assert.equal(isInside(path.join(ROOT, 'does', 'not', 'exist', 'yet'), ROOT), true);
    assert.equal(isInside(outside, ROOT), false);
    assert.equal(isInside(path.join(outside, 'new'), ROOT), false);
    assert.equal(isInside(path.dirname(ROOT), ROOT), false, 'the directory above it is not inside it');
    fs.symlinkSync(path.join(ROOT, 'tools'), path.join(outside, 'link'));
    assert.equal(isInside(path.join(outside, 'link'), ROOT), true);
    assert.equal(isInside(path.join(outside, 'link', 'later'), ROOT), true);
    assert.equal(isInside(`${ROOT}-sibling`, ROOT), false, 'a sibling whose name starts with the same text is not inside');
});

test('the runner refuses a scratch directory that is the working tree, inside it, or reached through a link into it — before it makes anything there', async () => {
    const through = path.join(scratch(), 'link');
    fs.symlinkSync(path.join(ROOT, 'tools'), through);
    const before = fs.readdirSync(ROOT).sort();
    for (const dir of [ROOT, path.join(ROOT, 'w0t-scratch-must-not-exist'), through, path.join(through, 'sub')]) {
        await assert.rejects(run(['--only', 'N01', '--scratch', dir]), /inside the working tree/, dir);
    }
    assert.deepEqual(fs.readdirSync(ROOT).sort(), before, 'nothing was made in the working tree');
    assert.equal(fs.existsSync(path.join(ROOT, 'w0t-scratch-must-not-exist')), false);
});

test('a mutant a test catches is KILLED, one that no test can see and that is explained SURVIVES (explained); the working tree is untouched and every copy is as it was; the exit code is 0', async () => {
    const before = GUARDED.map((f) => digest(f));
    const dir = scratch();
    const r = await run(['--jobs', '2', '--timeout', '120000', '--scratch', dir, '--only', 'N01,N38']);
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /^N01\s+KILLED\s+\S/m);
    assert.match(r.text, /^N38\s+SURVIVED \(explained\)/m);
    assert.match(r.text, /2 mutants: 1 killed, 1 survived \(1 explained, 0 not\), 0 could not be applied/);
    assert.deepEqual(GUARDED.map((f) => digest(f)), before, 'the working tree is as it was');
    const results = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
    assert.deepEqual(results.map((x) => [x.id, x.status]), [['N01', 'KILLED'], ['N38', 'SURVIVED']]);
    for (const slot of fs.readdirSync(dir).filter((n) => n.startsWith('slot-'))) {
        for (const f of ['tools/capture-names.mjs', 'tools/with-identity.mjs']) assert.equal(fs.readFileSync(path.join(dir, slot, f), 'utf8'), fs.readFileSync(path.join(ROOT, f), 'utf8'), `${slot}/${f} is restored`);
    }
});

test('a survivor with no explanation is UNEXPLAINED, an explained one that gets killed has a stale explanation, a change that cannot be applied is BAD — each makes the run exit 1', async () => {
    const synthetic = [
        { id: 'S1', file: 'tools/capture-names.mjs', tests: ['test/capture-names.test.mjs'], what: 'a comment is changed: no test can see it', find: '// ---- the digest: the file reduced to masked names, counts and fixed words', replace: '// ---- the digest (changed)' },
        { id: 'S2', file: 'tools/capture-names.mjs', tests: ['test/capture-names.test.mjs'], what: 'the cap of a name is changed', find: 'export const NAME_CAP = 48;', replace: 'export const NAME_CAP = 47;', explained: 'this explanation says no test can see the change, which is not true: the test for the cap does' },
        { id: 'S3', file: 'tools/capture-names.mjs', tests: ['test/capture-names.test.mjs'], what: 'not applicable', find: 'this text is not in the file', replace: 'x' },
    ];
    const r = await run(['--jobs', '3', '--timeout', '120000', '--scratch', scratch()], { mutants: synthetic });
    assert.equal(r.code, 1);
    assert.match(r.text, /^S1\s+SURVIVED \(UNEXPLAINED\)/m);
    assert.match(r.text, /^S2\s+KILLED/m);
    assert.match(r.text, /^S3\s+BAD/m);
    assert.match(r.text, /UNEXPLAINED survivors: S1/);
    assert.match(r.text, /the explanation is stale\): S2/);
    assert.match(r.text, /BAD: S3/);
    assert.match(r.text, /3 mutants: 1 killed, 1 survived \(0 explained, 1 not\), 1 could not be applied/);
});

test('a test run that hangs is killed with everything it started — no process of it is left without a parent — and counts as killed (timeout)', async () => {
    // the mutant takes away the one handler that ends the wrapper's run: the first test that waits for main() waits for ever
    const hangs = [{
        id: 'S1', file: 'tools/with-identity.mjs', tests: ['test/with-identity.test.mjs'], what: 'the end of the child is not listened for: a run never ends',
        find: "child.once('close', (code, signal) => {", replace: "child.once('never-happens', (code, signal) => {",
    }];
    // Orphans are judged against the process table as it was BEFORE this run: another test run on this machine (another window, an agent) may have left its own
    // parentless `test/with-identity.test.mjs` process behind, and that one is not this run's to answer for (seen 2026-10-09: the check went red only while other runs were going on).
    const { spawnSync } = await import('node:child_process');
    const orphanLines = () => spawnSync('ps', ['-eo', 'pid=,ppid=,command='], { encoding: 'utf8' }).stdout.split('\n')
        .filter((line) => /test\/with-identity\.test\.mjs/.test(line) && /^\s*\d+\s+1\s/.test(line));
    const pidOf = (line) => line.trim().split(/\s+/)[0];
    const before = new Set(orphanLines().map(pidOf));
    const started = Date.now();
    const r = await run(['--jobs', '1', '--timeout', '3000', '--scratch', scratch()], { mutants: hangs });
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /^S1\s+KILLED\s+timeout/m);
    assert.ok(Date.now() - started < 60000, 'and without waiting for the tests to give up on their own');
    await new Promise((resolve) => setTimeout(resolve, 500));
    const orphans = orphanLines().filter((line) => !before.has(pidOf(line)));
    assert.deepEqual(orphans, [], 'a test run whose parent was killed is not left behind');
});
