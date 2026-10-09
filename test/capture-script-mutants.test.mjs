import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyMutant } from '../tools/driver-mutation.mjs';
import { AREA_TESTS, FILES, SCRIPT_TESTS, SNAPSHOT_PATHS, existingCaptureTests, orderFor } from '../tools/capture-script-mutation.mjs';
import { MUTANTS } from '../tools/capture-script-mutants.mjs';

// tools/capture-script-mutants.mjs is a table of hand-written changes of the code that `capture --script` added; tools/capture-script-mutation.mjs applies each to a copy and runs the tests.
// What is checked here is that the table is still true of the source (a mutant that no longer applies measures nothing) and well formed — the run itself takes half an hour and is not part of npm test.
const ROOT = path.resolve(import.meta.dirname, '..');

test('every mutant of the table applies to the source as it is now — exactly the number of times it says — and changes it', () => {
    const sources = Object.fromEntries(Object.entries(FILES).map(([k, rel]) => [k, fs.readFileSync(path.join(ROOT, rel), 'utf8')]));
    const stale = [];
    for (const m of MUTANTS) {
        assert.ok(sources[m.file], `${m.id}: a known file (${m.file})`);
        const r = applyMutant(sources[m.file], m);
        if (!r.ok) stale.push(`${m.id}: ${r.why}`);
        else assert.notEqual(r.text, sources[m.file], `${m.id} changes nothing`);
    }
    assert.deepEqual(stale, []);
});

test('the table is well formed: unique ids, at least forty mutants, each with an area the runner knows, a reason, and — for the few that survive for a reason — an explanation worth the name', () => {
    const ids = MUTANTS.map((m) => m.id);
    assert.deepEqual([...new Set(ids)], ids, 'unique ids');
    assert.ok(MUTANTS.length >= 40, `${MUTANTS.length} mutants`);
    for (const m of MUTANTS) {
        assert.match(m.id, /^[A-Z]\d{2}$/, m.id);
        assert.ok(Object.hasOwn(AREA_TESTS, m.area), `${m.id}: area ${m.area}`);
        assert.ok(typeof m.why === 'string' && m.why.length >= 15, `${m.id}: why`);
        if (m.explained !== undefined) assert.ok(typeof m.explained === 'string' && m.explained.length >= 60, `${m.id}: an explanation says why no test could tell the mutant from the code`);
        assert.ok(typeof m.find === 'string' || m.find instanceof RegExp, `${m.id}: find`);
        assert.equal(typeof m.replace, 'string', `${m.id}: replace`);
    }
    const byArea = new Set(MUTANTS.map((m) => m.area));
    for (const area of ['options', 'logout', 'record', 'run', 'stop', 'exit', 'cli', 'budget']) assert.ok(byArea.has(area), `${area} is covered`);
});

test('the runner tries a mutant against all the tests of --script (the ones of its area first, each once) and then against the capture tests that were there before', () => {
    for (const area of Object.keys(AREA_TESTS)) {
        const order = orderFor(area);
        assert.deepEqual([...order].sort(), [...SCRIPT_TESTS].sort(), `${area}: every test file once`);
        assert.equal(order[0], SCRIPT_TESTS[AREA_TESTS[area][0]], `${area}: the most likely file first`);
    }
    for (const f of SCRIPT_TESTS) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
    const before = existingCaptureTests(ROOT);
    assert.ok(before.length >= 15 && before.every((f) => !f.includes('capture-script-')), 'the earlier capture tests, none of the new ones');
    assert.ok(before.includes('test/capture-block-writes.test.mjs') && before.includes('test/capture-interrupt.test.mjs'));
});

test('the copy a mutant is tried in holds every file the tests it runs read from the repository: the example scripts the docs ship are there (the first run found the unmutated copy failing for want of them)', () => {
    assert.ok(SNAPSHOT_PATHS.includes('docs/examples'));
    const tests = [...SCRIPT_TESTS, ...existingCaptureTests(ROOT), 'test/capture-helpers.mjs', 'test/capture-script-helpers.mjs'];
    const outside = [];
    for (const f of tests) {
        const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
        // every `../something` a test file names is relative to test/: its top part must be in the copy (a directory, or a file such as package.json)
        for (const m of text.matchAll(/['"`]\.\.\/([\w.-]+(?:\/[\w.-]+)*\/?)/g)) {
            const rel = m[1].replace(/\/$/, '');
            if (!SNAPSHOT_PATHS.some((p) => rel === p || rel.startsWith(`${p}/`))) outside.push(`${f}: ../${rel}`);
        }
    }
    assert.deepEqual([...new Set(outside)], []);
});
