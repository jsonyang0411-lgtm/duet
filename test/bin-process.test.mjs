import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

// The process around main(): what bin/dy.mjs does with what no command handled. Nothing here touches a platform.
const bin = path.resolve(import.meta.dirname, '../bin/dy.mjs');
const env = { ...process.env, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: '/nonexistent/s.json', DY_TRANSPORT: '' };
const script = `await import(${JSON.stringify(bin)}); Promise.reject(new Error('late failure 1234567')); await new Promise((r) => setTimeout(r, 50));`;

test('bin/dy.mjs: a promise nobody handled is said on stderr and does not end the process with 1 — the exit code of what the command did stands', () => {
    // main() finishes with 0 (usage), a Promise then rejects unhandled: the default of Node is to end the process with 1
    const ok = spawnSync(process.execPath, ['--input-type=module', '-e', script, 'x'], { env, encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stderr, /\[UNHANDLED_REJECTION\] late failure <digits>/);
    assert.doesNotMatch(ok.stderr, /1234567/, 'digit runs are masked, as everywhere');
    // main() finishes with 2 (a usage error): still 2
    const usage = spawnSync(process.execPath, ['--input-type=module', '-e', script, 'x', 'no-such-command'], { env, encoding: 'utf8' });
    assert.equal(usage.status, 2, usage.stderr);
    assert.match(usage.stderr, /unknown command/);
    assert.match(usage.stderr, /\[UNHANDLED_REJECTION\]/);
});

// ---- a pipe whose reader is gone (SV-01, G4-10) ------------------------------------------------------------------------------------------

// `| head`, a supervisor that closed its end, a killed log shipper: the write to stdout or stderr raises EPIPE. Unhandled, Node ends the process with
// exit 1 and that replaces the exit code of a run that may already have written (0, 76, 77 and 79 all read 1), and with a closed stdout the JSON that
// says what the already-sent write did is nowhere. The real entry point runs a command whose result and exit code the test chooses
// (test/bin-process-preload.mjs); the parent closes its end of the pipe right after the spawn, long before the child writes.
const root = path.resolve(import.meta.dirname, '..');
const preload = path.resolve(import.meta.dirname, 'bin-process-preload.mjs');

function runEntry(args, { gone = null } = {}) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, ['--import', './test/hermetic.mjs', '--import', preload, bin, ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        if (gone === 'stdout') child.stdout.destroy();
        if (gone === 'stderr') child.stderr.destroy();
        child.on('close', (status) => resolve({ status, out, err }));
    });
}

test('bin/dy.mjs: with the reader of stdout gone the exit code the command chose stands (0, 1, 76, 77, 79), also for a local command', async () => {
    for (const code of [0, 1, 76, 77, 79]) {
        const control = await runEntry(['fxg', 'exit-probe', '--code', String(code)]);
        assert.equal(control.status, code, `control, reader alive: ${control.err.slice(0, 200)}`);
        assert.match(control.out, /RESULT-OF-THE-RUN/);
        const r = await runEntry(['fxg', 'exit-probe', '--code', String(code)], { gone: 'stdout' });
        assert.equal(r.status, code, `stdout reader gone, command exit ${code}: ${r.err.split('\n').find((l) => /EPIPE|Unhandled/.test(l)) ?? r.err.slice(0, 200)}`);
    }
    // a local command with no platform and no fake at all
    const sites = await runEntry(['sites'], { gone: 'stdout' });
    assert.equal(sites.status, 0, sites.err.slice(0, 300));
});

test('bin/dy.mjs: with the reader of stderr gone the exit code stands and the result still reaches stdout', async () => {
    for (const code of [0, 76, 77]) {
        const r = await runEntry(['fxg', 'exit-probe', '--code', String(code), '--note'], { gone: 'stderr' });
        assert.equal(r.status, code, `stderr reader gone, command exit ${code}: ${r.err.slice(0, 200)}`);
        assert.match(r.out, /RESULT-OF-THE-RUN/, 'the result is on stdout');
    }
});

test('bin/dy.mjs: the result of a run that may have written is not lost when stdout is gone — it is printed on stderr instead; a result that is not a write\'s is not', async () => {
    const write = await runEntry(['fxg', 'exit-probe', '--code', '76'], { gone: 'stdout' });
    assert.equal(write.status, 76);
    assert.match(write.err, /could not be written \(EPIPE\); the result is printed here instead/);
    assert.match(write.err, /RESULT-OF-THE-RUN/, 'what says what the write did is somewhere');
    // a read, a preview or a local command: nothing was sent whose outcome would be lost, and its values are not meant for another stream
    const read = await runEntry(['fxg', 'exit-probe', '--code', '0', '--plain'], { gone: 'stdout' });
    assert.equal(read.status, 0);
    assert.doesNotMatch(read.err, /RESULT-OF-THE-RUN/);
});
