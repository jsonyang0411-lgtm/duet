import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main as checkMain } from '../tools/driver-check.mjs';

// ---- tools/driver-check.mjs: the offline check of a script file (what runSteps will check before its first step)
test('tools/driver-check.mjs: describes a valid script (steps, whether it acts on the page, its time limit), lists every problem of an invalid one with its step index, checks the window, reads only the named file', () => {
    const run = (argv, files = {}) => {
        const out = [];
        const err = [];
        const missing = () => Object.assign(new Error('no such file'), { code: 'ENOENT' });
        const code = checkMain(argv, {
            out: (x) => out.push(x), err: (x) => err.push(x),
            readFile: (p) => { if (!(p in files)) throw missing(); return files[p]; },
            stat: (p) => { if (!(p in files)) throw missing(); return { isFile: () => true, size: Buffer.byteLength(files[p]) }; },
        });
        return { code, out: out.join(''), err: err.join('') };
    };
    const acting = '[{"do":"click","text":"甲"},{"do":"waitIdle"}]';
    const a = run(['a.json'], { 'a.json': acting });
    assert.equal(a.code, 0);
    assert.match(a.out, /^valid: 2 step\(s\) \(waitIdle 1, click 1\); total time limit 120000 ms; its steps act on the page: `capture --script` needs --block-writes, --out and no --keep-tab for every script, whatever its steps/);
    const w = run(['w.json'], { 'w.json': '{"steps":[{"do":"survey"},{"do":"waitFor","text":"甲"}],"totalTimeoutMs":40000}' });
    assert.equal(w.code, 0);
    assert.match(w.out, /its steps only look at the page: `capture --script` needs --block-writes, --out and no --keep-tab for every script, whatever its steps/);
    assert.doesNotMatch(w.out, /needs no interception|only watches/, 'a script whose steps only look is not one that needs less (S2-01)');
    assert.match(w.out, /total time limit 40000 ms/);
    const r = run(['r.json'], { 'r.json': '[{"do":"survey","reveal":true}]' });
    assert.equal(r.code, 0);
    assert.match(r.out, /REVEALS page text \(survey reveal\).*keep it out of logs and out of anything committed/);
    assert.doesNotMatch(a.out, /REVEALS/);
    const bad = run(['b.json'], { 'b.json': '[{"do":"eval","code":"1"},{"do":"click"}]' });
    assert.equal(bad.code, 2);
    assert.match(bad.err, /2 problem\(s\): step 0 \(eval\): unknown step type "eval".*step 1 \(click\): needs selector or text/);
    assert.equal(bad.out, '');
    assert.equal(run(['a.json', '--window-seconds', '50'], { 'a.json': acting }).code, 2, 'the default 120 s does not fit in 50 s');
    assert.match(run(['a.json', '--window-seconds', '50'], { 'a.json': acting }).err, /longer than the window \(50 s\)/);
    assert.equal(run(['w.json', '--window-seconds', '50'], { 'w.json': '{"steps":[{"do":"survey"}],"totalTimeoutMs":40000}' }).code, 0);
    assert.equal(run([]).code, 2);
    assert.equal(run(['--colour']).code, 2);
    assert.equal(run(['a.json', 'b.json'], { 'a.json': acting, 'b.json': acting }).code, 2, 'one file');
    assert.equal(run(['a.json', '--window-seconds', '0'], { 'a.json': acting }).code, 2);
    const gone = run(['nope.json']);
    assert.equal(gone.code, 2);
    assert.match(gone.err, /cannot read nope\.json \(ENOENT\)/);
    const big = run(['big.json'], { 'big.json': `[{"do":"wait","ms":1}${' '.repeat(300 * 1024)}]` });
    assert.equal(big.code, 2);
    assert.match(big.err, /larger than/);
    assert.equal(run(['--help']).code, 0);
    assert.equal(run(['not-json.json'], { 'not-json.json': '{' }).code, 2);
});
