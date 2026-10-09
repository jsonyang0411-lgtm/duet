import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MUTANTS, TESTS } from '../tools/http-write-probe-mutants.mjs';

// tools/http-write-probe-mutants.mjs is the table of hand-written mutants of tools/http-write-probe.mjs (run by the runner of tools/w0-tools-mutants.mjs). This keeps the TABLE honest while the tool
// changes: every piece it changes still exists in the tool exactly once, every id is its own, every survivor says why, and the test files it runs are the probe's.

const ROOT = path.resolve(import.meta.dirname, '..');
const occurrences = (text, piece) => { let n = 0; for (let at = text.indexOf(piece); at !== -1; at = text.indexOf(piece, at + 1)) n += 1; return n; };

test('the table: at least 25 mutants, each id once, each change a real change of a piece that exists in the tool exactly once', () => {
    assert.ok(MUTANTS.length >= 25, `${MUTANTS.length} mutants`);
    assert.equal(new Set(MUTANTS.map((m) => m.id)).size, MUTANTS.length, 'ids are unique');
    const tool = fs.readFileSync(path.join(ROOT, 'tools/http-write-probe.mjs'), 'utf8');
    for (const m of MUTANTS) {
        assert.match(m.id, /^P\d{2,3}$/);
        assert.equal(m.file, 'tools/http-write-probe.mjs', m.id);
        assert.equal(typeof m.what, 'string', m.id);
        assert.ok(m.what.length > 10, `${m.id} says what it does`);
        assert.equal(occurrences(tool, m.find), 1, `${m.id}: the piece to change occurs once in the tool`);
        assert.notEqual(m.find, m.replace, `${m.id} changes something`);
        assert.deepEqual(m.tests, [...TESTS], m.id);
    }
});

test('the test files the mutants run exist, are the probe\'s own, and the survivors are explained — a few at most, each with a reason', () => {
    assert.equal(TESTS.length, 5);
    assert.ok(TESTS.includes('test/http-write-probe-lock.test.mjs'), 'the lock\'s tests are among the tests every mutant has to survive');
    for (const file of TESTS) {
        assert.ok(fs.existsSync(path.join(ROOT, file)), file);
        assert.match(file, /^test\/http-write-probe-[a-z]+\.test\.mjs$/);
    }
    const explained = MUTANTS.filter((m) => m.explained !== undefined);
    assert.ok(explained.length <= 4, 'a survivor is rare; most of the table is killed');
    for (const m of explained) assert.ok(typeof m.explained === 'string' && m.explained.length > 40, `${m.id}: an explanation, not a word`);
});

test('the table names the places the probe\'s safety rests on (the one write, the allowlist, the name, the switch, the budget, the walls, the scrubbing, the secrets as they leave, the lock, the interrupt line, the test runner)', () => {
    const wanted = [
        /one write|second write/i, /allowlist|any request is allowed/i, /prefix|name/i, /switch/i, /budget/i, /wall/i, /scrub/i, /interrupt|signal|in flight|announced/i, /test runner/i, /list/i, /identity|shop|aavid/i, /request|header|signature/i,
        /lock/i, /recorder|secret/i, /token/i, /dry run/i,
    ];
    const said = MUTANTS.map((m) => m.what).join('\n');
    for (const pattern of wanted) assert.match(said, pattern);
});
