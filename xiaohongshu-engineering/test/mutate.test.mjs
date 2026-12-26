import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileMutants, lineMutants, mask, run } from '../tools/mutate.mjs';

test('mask blanks comments, strings, templates and regexes but keeps positions and code', () => {
    const src = "const a = x === 'y === z'; // a && b\nconst r = /a|b/.test(s) && `t ${a} === c`;\n/* if (q) */ let z = 1 / 2;";
    const m = mask(src);
    assert.equal(m.length, src.length);
    assert.equal(m.split('\n').length, 3);
    assert.match(m, /^const a = x === '\s+';\s+\n/);
    assert.ok(!m.includes('&& b'));
    assert.match(m.split('\n')[1], /^const r = \/\s+\/\.test\(s\) && `\s+`;$/);
    assert.match(m.split('\n')[2], /let z = 1 \/ 2;$/);
});

test('line operators: comparisons, logic, booleans, numbers, negations, guards; nothing inside literals', () => {
    const ops = (line) => lineMutants(mask(line)).map((m) => `${m.op}:${line.slice(0, m.start)}«${m.to}»${line.slice(m.end)}`);
    assert.deepEqual(ops('if (a === 1) throw new Error("x === y");').sort(), [
        'eq-flip:if (a «!==» 1) throw new Error("x === y");',
        'guard-off:if («false») throw new Error("x === y");',
        'if-negate:if («!(a === 1)») throw new Error("x === y");',
        'number-step:if (a === «2») throw new Error("x === y");',
        'throw-to-return:if (a === 1) «return» new Error("x === y");',
    ].sort());
    const o = ops('return !ok && n >= 3 || m < 4 ? a + b : true;').map((s) => s.split(':')[0]);
    for (const op of ['negation-drop', 'logic-flip', 'bound-strict', 'bound-loose', 'number-step', 'arith-flip', 'bool-flip']) assert.ok(o.includes(op), op);
    assert.deepEqual(lineMutants(mask('const f = (a) => a;')), []);
    assert.deepEqual(lineMutants(mask("const s = 'a === b' + `${x} && y`;")).map((m) => m.op), ['arith-flip']);
});

test('fileMutants skips imports and comment lines and yields whole-file texts that differ in one line', () => {
    const src = "import { a } from './a.mjs';\n// if (x === 1)\nexport const f = (x) => x === 1;\n";
    const list = fileMutants(src);
    assert.ok(list.length >= 2);
    for (const m of list) {
        assert.equal(m.line, 3);
        const diff = m.text.split('\n').filter((l, i) => l !== src.split('\n')[i]);
        assert.equal(diff.length, 1);
    }
});

test('end to end in a throw-away project: a tested guard is caught, an untested one survives, the working tree is untouched', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mut-e2e-'));
    try {
        fs.mkdirSync(path.join(root, 'src')); fs.mkdirSync(path.join(root, 'test'));
        fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
        const code = "export function clamp(n) {\n    if (n > 10) return 10;\n    if (n < 0) return 0;\n    return n;\n}\n";
        fs.writeFileSync(path.join(root, 'src/c.mjs'), code);
        fs.writeFileSync(path.join(root, 'test/c.test.mjs'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { clamp } from '../src/c.mjs';\ntest('upper', () => { assert.equal(clamp(11), 10); assert.equal(clamp(10), 10); assert.equal(clamp(5), 5); });\n");
        const r = run({ root, src: ['src/c.mjs'], test: ['test/c.test.mjs'], max: 100, seed: 1, timeout: 60000, list: false });
        assert.ok(r.total >= 6);
        assert.ok(r.caught >= 2, JSON.stringify(r));
        assert.ok(r.survivors.some((s) => s.line === 3), 'the lower bound is not tested: its mutants survive');
        assert.ok(!r.survivors.some((s) => s.line === 2 && s.op === 'eq-flip'));
        assert.equal(fs.readFileSync(path.join(root, 'src/c.mjs'), 'utf8'), code);
        // a failing baseline is refused, with the reason
        fs.writeFileSync(path.join(root, 'test/c.test.mjs'), "import { test } from 'node:test';\ntest('x', () => { throw new Error('red'); });\n");
        assert.throws(() => run({ root, src: ['src/c.mjs'], test: ['test/c.test.mjs'], max: 5, seed: 1, timeout: 60000 }), /do not pass on the unmodified code/);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the CLI: usage errors exit 2', () => {
    const r = spawnSync(process.execPath, [new URL('../tools/mutate.mjs', import.meta.url).pathname, '--src', 'x'], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--src and --test are required/);
});

test('--lines keeps only the mutants of those lines; a bad range is a usage error', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mut-lines-'));
    try {
        fs.mkdirSync(path.join(root, 'src')); fs.mkdirSync(path.join(root, 'test'));
        fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
        fs.writeFileSync(path.join(root, 'src/c.mjs'), "export const a = (n) => n > 1;\nexport const b = (n) => n < 5;\nexport const c = (n) => n === 3;\n");
        fs.writeFileSync(path.join(root, 'test/c.test.mjs'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { a, b, c } from '../src/c.mjs';\ntest('x', () => { assert.equal(a(2), true); assert.equal(b(4), true); assert.equal(c(3), true); });\n");
        const all = run({ root, src: ['src/c.mjs'], test: ['test/c.test.mjs'], max: 100, seed: 1, timeout: 60000, list: true });
        const some = run({ root, src: ['src/c.mjs'], test: ['test/c.test.mjs'], max: 100, seed: 1, timeout: 60000, list: true, lines: [2, 2] });
        assert.ok(all.listed.some((m) => m.line === 1) && all.listed.some((m) => m.line === 3));
        assert.deepEqual([...new Set(some.listed.map((m) => m.line))], [2]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
    for (const bad of ['5', '9-2', 'a-b']) {
        const r = spawnSync(process.execPath, [new URL('../tools/mutate.mjs', import.meta.url).pathname, '--src', 'x', '--test', 'y', '--lines', bad], { encoding: 'utf8' });
        assert.equal(r.status, 2, bad);
        assert.match(r.stderr, /--lines takes A-B/);
    }
});
