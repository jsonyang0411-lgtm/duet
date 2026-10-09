import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// test/hermetic.mjs is preloaded by `npm test`; here a child process loads it explicitly, so this file checks the guard
// itself whichever way it is run. Nothing leaves the machine: every attempt below is refused before a connection is made,
// and the one that succeeds talks to a server this test starts on loopback.
const ROOT = path.resolve(import.meta.dirname, '..');
const child = (code) => spawnSync(process.execPath, ['--import', path.join(ROOT, 'test/hermetic.mjs'), '--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20000 });

test('the standard debugging port and every non-loopback host are refused, loopback servers on other ports work', () => {
    const r = child(`
        import net from 'node:net';
        import http from 'node:http';
        const out = {};
        try { net.connect(9222, '127.0.0.1'); out.debugPort = 'CONNECTED'; } catch (e) { out.debugPort = e.message; }
        try { net.connect({ port: 9222, host: 'localhost' }); out.debugPortLocalhost = 'CONNECTED'; } catch (e) { out.debugPortLocalhost = e.message; }
        try { await fetch('http://127.0.0.1:9222/json/version'); out.fetchDebug = 'ANSWERED'; } catch (e) { out.fetchDebug = e.cause?.message ?? e.message; }
        try { await fetch('https://fxg.jinritemai.com/'); out.fetchPlatform = 'ANSWERED'; } catch (e) { out.fetchPlatform = e.cause?.message ?? e.message; }
        try { await new Promise((res, rej) => { const ws = new WebSocket('ws://127.0.0.1:9222/x'); ws.onerror = () => rej(new Error('ws error')); ws.onopen = () => res(); }); out.ws = 'OPEN'; } catch (e) { out.ws = e.message; }
        const server = http.createServer((q, s) => s.end('ok')).listen(0, '127.0.0.1');
        await new Promise((r) => server.once('listening', r));
        try { out.local = await (await fetch('http://127.0.0.1:' + server.address().port + '/')).text(); } catch (e) { out.local = 'FAILED ' + (e.cause?.message ?? e.message); }
        server.close();
        console.log(JSON.stringify(out));
    `);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    for (const k of ['debugPort', 'debugPortLocalhost', 'fetchDebug', 'fetchPlatform']) assert.match(out[k], /hermetic test guard/, k);
    assert.notEqual(out.ws, 'OPEN', 'a WebSocket to the debugging port does not open');
    assert.equal(out.local, 'ok');
});

test('npm test loads the guard, so a run of the whole suite is covered', () => {
    const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts;
    assert.match(scripts.test, /--import \.\/test\/hermetic\.mjs/);
    assert.match(scripts.test, /--test test\/\*\.test\.mjs/);
});

test('a temporary directory a test makes (a "dy-" name in the temporary folder) is removed when the process ends; one with any other name is left alone', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-hermetic-check-'));
    try {
        const r = spawnSync(process.execPath, ['--import', path.join(ROOT, 'test/hermetic.mjs'), '--input-type=module', '-e', `
            import fs from 'node:fs';
            import os from 'node:os';
            import path from 'node:path';
            const mine = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-made-by-a-test-'));
            fs.writeFileSync(path.join(mine, 'session.json'), '{}');
            const other = fs.mkdtempSync(path.join(os.tmpdir(), 'not-ours-'));
            const elsewhere = fs.mkdtempSync(path.join(${JSON.stringify(folder)}, 'dy-elsewhere-'));
            console.log(JSON.stringify({ mine, other, elsewhere }));
        `], { encoding: 'utf8', timeout: 20000, env: { ...process.env, TMPDIR: folder } });
        assert.equal(r.status, 0, r.stderr);
        const { mine, other, elsewhere } = JSON.parse(r.stdout);
        assert.equal(fs.existsSync(mine), false, 'the directory the test made is gone');
        assert.equal(fs.existsSync(other), true, 'a directory with another name is not touched');
        assert.equal(fs.existsSync(elsewhere), false, 'one made under the (redirected) temporary folder is ours too');
    } finally {
        fs.rmSync(folder, { recursive: true, force: true });
    }
});
