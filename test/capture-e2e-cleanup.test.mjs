import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, main, signalCleanup } from '../tools/capture-e2e.mjs';

// What tools/capture-e2e.mjs leaves behind when it is stopped. It starts its own throwaway Chrome (a detached process group), a profile of 50 to 110 MB and an output directory, and
// removes them only when its own cleanup runs: a Ctrl-C in the last second, and SIGQUIT (Ctrl-backslash), used to end the process with all three still there (records review, F2).
// Nothing here starts a real browser: a fake "Chrome" (a node process that serves /json/version and waits) stands in, and every process this file starts is killed by the test itself
// in a `finally`, whatever the tool did — the test cannot leave one behind.
const TOOL = path.resolve(import.meta.dirname, '../tools/capture-e2e.mjs');
const GUARD = path.resolve(import.meta.dirname, 'connect-guard.mjs');
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
const okRec = { arrived: 0, arrivedAfterEnd: 0, arrivedTotal: 0, result: { blockedRaw: [{ url: 'http://h/w/fetch-post/x' }], blockWrites: { complete: true, notCovered: [] } }, problems: [], exit: 0 };
const ARGV = ['--case', 'fetch-post', '--no-baseline'];

/** Deps for main() with a fake server, a fake browser whose kill() takes a moment (the real one: killNow(), 600 ms, then the profile is removed) and a fake case runner. */
function deps({ log, onLaunch, onSignal, killMs = 30 } = {}) {
    const server = { origin: 'http://127.0.0.1:1', xsite: 'http://localhost:1', origin2: 'http://127.0.0.1:2', arrivals: [], close() { log?.('server.close'); } };
    const chrome = {
        port: 1, version: 'Fake/1', pid: 1, profile: '/nonexistent/profile', killNow() {},
        async kill() { log?.('chrome.kill:started'); await sleep(killMs); log?.('chrome.kill:profile-removed'); return true; },
    };
    return {
        out() {}, err() {}, exit() {}, dy: async () => 0, runOne: async () => okRec,
        startServer: async () => server,
        launch: async () => { onLaunch?.(); return chrome; },
        ...(onSignal ? { onSignal } : {}),
    };
}

test('main: the signal cleanup stays registered until the browser is killed and its profile is removed — a signal in the last moments still finds it (records F2)', { timeout: 120_000 }, async () => {
    const events = [];
    const log = (e) => events.push(e);
    await main(ARGV, deps({ log, onSignal: () => { log('register'); return () => { log('unregister'); }; } }));
    assert.deepEqual(events.filter((e) => e !== 'server.close'), ['register', 'chrome.kill:started', 'chrome.kill:profile-removed', 'unregister'], `event order: ${events.join(' > ')}`);
    // and when the cleanup itself fails, the registration is still given up (nothing is left registered in a long-lived process)
    const events2 = [];
    const failing = deps({ log: (e) => events2.push(e), onSignal: () => { events2.push('register'); return () => { events2.push('unregister'); }; } });
    const launch = failing.launch;
    failing.launch = async () => { const c = await launch(); c.kill = async () => { throw new Error('kill failed'); }; return c; };
    await assert.rejects(main(ARGV, failing), /kill failed/);
    assert.deepEqual(events2.filter((e) => e !== 'server.close'), ['register', 'unregister']);
});

test('main: the default registration covers SIGINT, SIGTERM, SIGHUP and SIGQUIT while the tool runs, and gives all four up when it ends (observed through the listeners; no signal is sent)', { timeout: 120_000 }, async () => {
    const count = () => Object.fromEntries(SIGNALS.map((s) => [s, process.listenerCount(s)]));
    const base = count();
    let during = null;
    await main(ARGV, deps({ onLaunch: () => { const c = count(); during = Object.fromEntries(SIGNALS.map((s) => [s, c[s] - base[s]])); } }));
    assert.deepEqual(during, { SIGINT: 1, SIGTERM: 1, SIGHUP: 1, SIGQUIT: 1 }, 'each has the tool\'s handler while its browser runs (SIGQUIT had none: Ctrl-backslash ended the process with the browser and the profile left)');
    assert.deepEqual(count(), base, 'and none is left behind');
});

test('launchChrome: the exit hook that kills the process group is dropped once kill() has run (a late exit must not signal a process group id that may belong to something else)', { timeout: 120_000 }, async () => {
    const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ Browser: 'Fake/1', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' })); });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-e2e-cleanup-'));
    const killed = [];
    try {
        const spawnFake = (bin, args) => {
            const profile = args.find((a) => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
            fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), `${srv.address().port}\n/devtools/browser/x\n`);
            return { pid: (2 ** 22) + 7, kill() {} };
        };
        const before = process.listenerCount('exit');
        const chrome = await launchChrome({ chrome: '/fake/chrome', spawn: spawnFake, profileRoot: root, killGroup: (pid) => { killed.push(pid); }, removeProfile: async (dir) => { fs.rmSync(dir, { recursive: true, force: true }); return true; } });
        assert.equal(process.listenerCount('exit') - before, 1, 'one exit hook while the browser lives');
        await chrome.kill();
        assert.equal(process.listenerCount('exit') - before, 0, 'none after kill()');
        assert.deepEqual(killed, [(2 ** 22) + 7], 'the group was killed once by kill()');
    } finally { srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('launchChrome: a browser is known to the signal cleanup until its profile is gone — a signal while kill() is removing the profile still removes it — and killing it twice kills it once', { timeout: 120_000 }, async () => {
    const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ Browser: 'Fake/1', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' })); });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-e2e-cleanup-'));
    const killed = [];
    try {
        const spawnFake = (bin, args) => {
            const profile = args.find((a) => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
            fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), `${srv.address().port}\n/devtools/browser/x\n`);
            return { pid: (2 ** 22) + 8, kill() { killed.push('child'); } };
        };
        let releaseRemoval;
        let removalStarted = false;
        const removal = new Promise((resolve) => { releaseRemoval = resolve; });
        const chrome = await launchChrome({ chrome: '/fake/chrome', spawn: spawnFake, profileRoot: root, killGroup: (pid) => { killed.push(pid); }, removeProfile: async () => { removalStarted = true; await removal; return false; } });
        const killing = chrome.kill(); // killed at once; 600 ms, then the profile is removed — here: slowly
        for (let i = 0; i < 300 && !removalStarted; i += 1) await sleep(10); // (the signal must come while the removal is going on: that is when the browser used to be forgotten already)
        assert.equal(removalStarted, true);
        assert.deepEqual(killed, [(2 ** 22) + 8, 'child'], 'the group and the process were killed, once');
        let exited = null;
        signalCleanup({ exit: (code) => { exited = code; } })(); // a signal arrives now: the cleanup still finds the browser (and so its profile)
        assert.equal(exited, 130);
        assert.equal(fs.existsSync(chrome.profile), false, 'the signal cleanup removed the profile the slow removal had not got to');
        assert.deepEqual(killed, [(2 ** 22) + 8, 'child'], 'and did not kill a browser that is already killed a second time');
        releaseRemoval();
        await killing;
        signalCleanup({ exit() {} })();
        assert.deepEqual(killed, [(2 ** 22) + 8, 'child'], 'once the profile is gone the browser is forgotten');
    } finally { srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

// ---- the real tool as a child process, against a fake Chrome

/** A fake Chrome: a script the tool starts like Chrome (its own process group), that writes DevToolsActivePort, serves /json/version and waits. `hang`: its DevTools socket never answers. */
function fakeChromeBin(dir, { hang }) {
    const server = path.join(dir, 'fake-chrome-server.mjs');
    fs.writeFileSync(server, `import fs from 'node:fs'; import http from 'node:http'; import net from 'node:net'; import path from 'node:path';
const profile = process.argv.find((a) => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
const sockets = ${hang ? "net.createServer((s) => { s.on('error', () => {}); })" : 'null'};
if (sockets) await new Promise((resolve) => sockets.listen(0, '127.0.0.1', resolve));
const ws = sockets ? 'ws://127.0.0.1:' + sockets.address().port + '/devtools/browser/x' : 'ws://127.0.0.1:1/devtools/browser/x';
const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ Browser: 'FakeChrome/1', webSocketDebuggerUrl: ws })); });
await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
fs.appendFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'pids'), process.pid + '\\n'); // (the test kills what is listed here, whatever else went wrong)
fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), srv.address().port + '\\n/devtools/browser/x\\n');
fs.writeFileSync(path.join(profile, 'some-profile-file'), 'x'.repeat(1000));
setInterval(() => {}, 1 << 30);
`);
    const bin = path.join(dir, 'fake-chrome');
    fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${server}" "$@"\n`, { mode: 0o755 });
    return bin;
}

/**
 * Run the tool against a fake Chrome in a private temporary directory, send `signal` when `when` says the tool has got far enough, and report what is left: the tool's exit, whether the
 * fake browser process (its group) is alive, whether its profile and the tool's output directory still exist. The finally kills the fake browser and the tool whatever happened.
 */
async function run({ signal, when, hang, after = 0 }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-e2e-cleanup-run-'));
    const tmp = path.join(dir, 'tmp');
    fs.mkdirSync(tmp);
    let chromePid = null;
    let child = null;
    try {
        const bin = fakeChromeBin(dir, { hang });
        child = spawn(process.execPath, ['--import', GUARD, TOOL, ...ARGV, '--seconds', '4', '--arm-after', '2'], {
            env: { PATH: process.env.PATH, TMPDIR: `${tmp}/`, CHROME_BIN: bin, HOME: dir }, stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        const exited = new Promise((resolve) => child.on('exit', (code, sig) => resolve({ code, sig })));
        const t0 = Date.now();
        while (!when.test(out) && Date.now() - t0 < 30000) await sleep(20);
        assert.ok(when.test(out), `the tool got as far as ${when}: ${out}${err}`);
        const header = /\(pid (\d+), profile ([^,)]+), output ([^)]+)\)/.exec(out);
        assert.ok(header, `the header names the browser's pid, its profile and the output directory: ${out}`);
        chromePid = Number(header[1]);
        await sleep(after);
        if (signal) child.kill(signal);
        const ex = await Promise.race([exited, sleep(20000).then(() => ({ code: 'TIMEOUT' }))]);
        await sleep(300);
        return { ex, out, err, chromeAlive: alive(chromePid), profileLeft: fs.existsSync(header[2]), outputLeft: fs.existsSync(header[3]), leftInTmp: fs.readdirSync(tmp), header: header.slice(1) };
    } finally {
        // every fake browser that started is killed — from the list it wrote itself, not from what the tool printed: a run that failed before it could be read leaves nothing either
        const listed = fs.existsSync(path.join(dir, 'pids')) ? fs.readFileSync(path.join(dir, 'pids'), 'utf8').split('\n').filter(Boolean).map(Number) : [];
        for (const pid of new Set([...listed, ...(chromePid === null ? [] : [chromePid])])) {
            try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ }
            try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
        }
        try { child?.kill('SIGKILL'); } catch { /* gone */ }
        await sleep(100);
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('the real tool, a signal while a case is in flight (SIGINT, SIGTERM, SIGHUP and — it had no handler — SIGQUIT): exit 130, the browser is gone, and so are its profile and the output directory', { timeout: 120_000 }, async () => {
    for (const signal of SIGNALS) {
        const r = await run({ signal, when: /case\s+trigger/, hang: true, after: 600 });
        assert.equal(r.ex.code, 130, `${signal}: ${JSON.stringify(r.ex)} ${r.err}`);
        assert.deepEqual([r.chromeAlive, r.profileLeft, r.outputLeft], [false, false, false], `${signal}: browser alive / profile left / output left; in the temporary directory: ${r.leftInTmp.join(', ')}`);
        assert.deepEqual(r.leftInTmp, [], `${signal}: nothing of the run is left in the temporary directory`);
    }
});

test('the real tool, SIGINT after the last case has printed its row — while the browser is being killed and its profile removed — is still handled: exit 130, nothing left (it used to end the process by the signal, with the profile and the output directory left)', { timeout: 120_000 }, async () => {
    for (const signal of ['SIGINT', 'SIGQUIT']) {
        // (the window is the 600 ms the tool waits after it has killed the browser: a machine that stalls the test for that long lets the tool end first — exit 1, no signal taken; that
        // attempt is made again. A tool that dies of the signal never gets there: code null, every time.)
        let r;
        for (let attempt = 1; attempt <= 3; attempt += 1) {
            r = await run({ signal, when: /fetch-post +-/, hang: false, after: 120 });
            if (r.ex.code !== 1) break;
        }
        assert.equal(r.ex.code, 130, `${signal}: ${JSON.stringify(r.ex)} ${r.err}`);
        assert.deepEqual([r.chromeAlive, r.profileLeft, r.outputLeft], [false, false, false], `${signal}: browser alive / profile left / output left; in the temporary directory: ${r.leftInTmp.join(', ')}`);
        assert.deepEqual(r.leftInTmp, [], signal);
    }
});

test('the real tool without a signal (the control of the two above): the case fails against the fake browser, the run exits 1 and leaves nothing either — so what the signal runs show is the signal\'s', { timeout: 120_000 }, async () => {
    const r = await run({ signal: null, when: /fetch-post +-/, hang: false, after: 0 });
    assert.equal(r.ex.code, 1, JSON.stringify(r.ex));
    assert.deepEqual([r.chromeAlive, r.profileLeft, r.outputLeft], [false, false, false], `in the temporary directory: ${r.leftInTmp.join(', ')}`);
    assert.deepEqual(r.leftInTmp, []);
});

test('the header names what has to be cleaned up by hand after a SIGKILL (which cannot be handled): the browser\'s pid, its profile and the output directory', () => {
    const src = fs.readFileSync(TOOL, 'utf8');
    assert.match(src, /\(pid \$\{chrome\.pid\}, profile \$\{chrome\.profile\}, output \$\{workDir\}\)/);
    assert.match(src, /SIGKILL cannot be handled: the header line names the browser's pid, its profile and the output directory/);
});
