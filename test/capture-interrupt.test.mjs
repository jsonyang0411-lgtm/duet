import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ignoreDeadStream, interruptHandler, onInterrupt, runInterruptHooks } from '../src/interrupt.mjs';
import { startFakeChrome } from './fake-chrome.mjs';
import { URL_, runCapture, steady, withOwnTmpdir } from './capture-helpers.mjs';

// Ctrl-C used to end the process at once: the paused requests were left to Chrome (which lets them go when the connection closes) and the
// --out file, written only at the end, was never written: everything learned was lost. Measured against a real Chrome (review, A2 / A2b).
const BIN = path.resolve(import.meta.dirname, '../bin/dy.mjs');
const HERMETIC = path.resolve(import.meta.dirname, 'hermetic.mjs');
const ARGV = ['--block-writes', '--seconds', '6', '--arm-after', '1'];
// The children the tests start run bin/dy.mjs itself. The suite's guard (test/hermetic.mjs) is preloaded into each of them (T-10): a child that lost its
// DY_CDP_ENDPOINT would otherwise fall back to the operator's Chrome-Debug on 9222 and arm on a real tab — with the guard it refuses that port and anything
// but loopback. DY_LOCK_DIR keeps their per-tab lock files (the fake Chrome's page is always PAGE1) out of the shared temp directory.
const LOCKS = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-interrupt-locks-'));
const dyChild = (args, chrome) => spawn(process.execPath, ['--import', HERMETIC, BIN, ...args], {
    env: { ...process.env, DY_CDP_ENDPOINT: chrome.endpoint, DY_SESSION_FILE: '/nonexistent/s.json', DY_TRANSPORT: '', DY_LOCK_DIR: LOCKS }, stdio: ['ignore', 'pipe', 'pipe'],
});

test('the registry: hooks run together, an unregistered one does not, a hook that throws is ignored, a stuck hook is waited for only so long', { timeout: 60_000 }, async () => {
    const ran = [];
    const offC = onInterrupt(() => new Promise(() => {})); // never finishes — and it comes FIRST: the others must not wait for it
    const offA = onInterrupt(async () => { ran.push('a'); });
    const offB = onInterrupt(() => { ran.push('b'); throw new Error('boom'); });
    const t0 = Date.now();
    await runInterruptHooks(60);
    assert.deepEqual(ran.sort(), ['a', 'b']);
    assert.ok(Date.now() - t0 < 1500, 'the stuck hook was given up on');
    offA(); offB(); offC();
    ran.length = 0;
    await runInterruptHooks(60);
    assert.deepEqual(ran, [], 'unregistered hooks are gone');
    const t1 = Date.now();
    await runInterruptHooks(5000);
    assert.ok(Date.now() - t1 < 2500, 'no hooks: no waiting (the limit given was 5 s)');
});

test('Ctrl-C during the window: the recording is saved first, the paused request is answered, Fetch is ended after that, and the file says interrupted', { timeout: 60_000 }, async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page, ms, { interrupt }) => {
            page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: { postData: '{"sku":1}' } });
            await page.wait(20);
            await interrupt();
            const saved = JSON.parse(fs.readFileSync(r0.file, 'utf8'));
            assert.equal(saved.interrupted, true);
            assert.equal(saved.blockedRaw.length, 1);
            assert.equal(saved.blockedRaw[0].postData, '{"sku":1}');
            assert.equal(saved.blockedRaw[0].answered, true, 'the second save comes after the answer was confirmed');
            const m = page.sent.map((s) => s.method);
            assert.ok(m.indexOf('Fetch.failRequest') < m.lastIndexOf('Fetch.disable'), 'failRequest before Fetch.disable');
            assert.deepEqual(page.chrome.released, []);
        },
    ], { onFile: (f) => { r0.file = f; } });
    assert.match(r.err, /\[INTERRUPTED\] saving what was recorded, then answering the paused requests/);
    assert.equal((r.err.match(/wrote .*\(interrupted, /g) ?? []).length, 2, 'saved before and after the answers');
    // the run went on to its own end after the interrupt hook had ended the interception: nothing is done twice
    assert.equal(r.page.calls('Fetch.disable').length, 1);
    assert.equal(r.page.calls('Fetch.enable').filter((c) => c.params.patterns.length === 0).length, 1, 'one narrowing');
    assert.equal(r.page.calls('Target.setAutoAttach').filter((c) => c.params.autoAttach === false).length, 1);
});
const r0 = { file: null };

test('Ctrl-C after the connection was lost: what was recorded is saved, nothing is sent over the closed connection', { timeout: 60_000 }, async () => {
    let interruptedSaved = null;
    const r = await runCapture(ARGV, [
        async () => {},
        async (page, ms, { interrupt }) => {
            page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: { postData: '{}' } });
            await page.wait(20);
            page.closeWs();
            const before = page.sent.length;
            await interrupt();
            assert.equal(page.sent.length, before, 'no command over a closed connection');
            interruptedSaved = JSON.parse(fs.readFileSync(r0.file, 'utf8'));
        },
    ], { onFile: (f) => { r0.file = f; } });
    assert.equal(interruptedSaved.interrupted, true);
    assert.equal(interruptedSaved.blockedRaw.length, 1);
    assert.equal(r.result.blockWrites.connectionLost, true);
});

test('the hook belongs to the run: it is gone when the run has ended, and a run that intercepts nothing registers none', { timeout: 60_000 }, async () => {
    let registered = 0;
    let unregistered = 0;
    const page = (await import('./capture-helpers.mjs')).miniChrome();
    const { main } = await import('../src/cli.mjs');
    const out = path.join(os.tmpdir(), `dy-hook-${process.pid}.json`);
    await main(['capture', '--site', 'fxg', '--out', out, ...ARGV], {
        stdout: { write() {} }, stderr: { write() {} }, env: {}, makeTransport: () => page.transport, sleep: async () => {},
        onInterrupt: () => { registered += 1; return () => { unregistered += 1; }; },
    });
    assert.deepEqual([registered, unregistered], [1, 1]);
    await main(['capture', '--site', 'fxg', '--seconds', '2', '--out', out], {
        stdout: { write() {} }, stderr: { write() {} }, env: {}, makeTransport: () => (page.conn.closed = false, page.transport), sleep: async () => {},
        onInterrupt: () => { registered += 1; return () => { unregistered += 1; }; },
    });
    assert.deepEqual([registered, unregistered], [1, 1], 'plain capture intercepts nothing: nothing to finish');
    fs.rmSync(out, { force: true });
});

test('IN-21: an exception while the interrupt hook saves is said ([SAVE_FAILED]) and does not keep the paused requests from being answered or the interception from being ended', { timeout: 60_000 }, async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page, ms, { interrupt }) => {
            page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: { postData: 10n } }); // a value JSON cannot hold: the save itself throws (not the write of the file, which has its own fallback)
            await page.wait(20);
            await interrupt();
            const m = page.sent.map((x) => x.method);
            assert.ok(m.includes('Fetch.failRequest'), 'the paused request was still answered');
            assert.ok(m.lastIndexOf('Fetch.disable') > m.indexOf('Fetch.failRequest'), 'and the interception was ended after that');
        },
    ]);
    assert.match(r.err, /\[SAVE_FAILED\] could not write \S+ \(.*BigInt.*\); what was recorded is lost/, r.err);
});

test('bin/dy.mjs: SIGINT against a fake Chrome — exit 130, the recording is on disk with interrupted: true, the write was answered, Fetch.disable came last', { timeout: 60_000 }, async () => {
    const chrome = await startFakeChrome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-sigint-'));
    const out = path.join(dir, 'ctrlc.json');
    const child = dyChild(['capture', '--site', 'fxg', '--block-writes', '--seconds', '30', '--arm-after', '1', '--out', out], chrome);
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
    try {
        await chrome.waitFor('Fetch.enable'); // armed
        assert.ok(fs.existsSync(path.join(LOCKS, 'dy-capture-tab-PAGE1.lock')), 'the per-tab lock is in the directory DY_LOCK_DIR names (the child-process tests must not touch the lock directory of a user)');
        chrome.emit('Network.requestWillBeSent', { requestId: 'n1', type: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {} } });
        chrome.emit('Fetch.requestPaused', { requestId: 'fetch-n1', networkId: 'n1', resourceType: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {}, postData: '{"sku":1}' } });
        await chrome.waitFor('Fetch.failRequest');
        child.kill('SIGINT');
        const { code } = await exited;
        assert.equal(code, 130, err);
        assert.equal(fs.existsSync(path.join(LOCKS, 'dy-capture-tab-PAGE1.lock')), false, 'the per-tab lock is gone once the process has exited (records F10: released by the hook, and by the exit hook as a second line)');
        const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
        assert.equal(saved.interrupted, true);
        assert.equal(saved.blockedRaw.length, 1);
        assert.equal(saved.blockedRaw[0].postData, '{"sku":1}');
        const methods = chrome.commands.map((c) => c.method);
        assert.ok(methods.indexOf('Fetch.failRequest') < methods.lastIndexOf('Fetch.disable'), methods.join(','));
        assert.deepEqual(chrome.commands.at(-1), { method: 'Target.setAutoAttach', params: { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }, sessionId: undefined }, 'auto-attach is turned off last, after Fetch was disabled');
        assert.ok(methods.lastIndexOf('Fetch.disable') < methods.length - 1);
        assert.match(err, /\[INTERRUPTED\] stopped; a request already handed to the page may still have reached the platform/);
        assert.match(err, /\[INTERRUPTED\] saving what was recorded/);
    } finally {
        child.kill('SIGKILL');
        await chrome.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('bin/dy.mjs: SIGTERM takes the same path — exit 130 and the recording is saved', { timeout: 60_000 }, async () => {
    const chrome = await startFakeChrome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-sigterm-'));
    const out = path.join(dir, 'term.json');
    const child = dyChild(['capture', '--site', 'fxg', '--block-writes', '--seconds', '30', '--arm-after', '1', '--out', out], chrome);
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
    try {
        await chrome.waitFor('Fetch.enable');
        child.kill('SIGTERM');
        assert.equal(await exited, 130, err);
        assert.equal(fs.existsSync(path.join(LOCKS, 'dy-capture-tab-PAGE1.lock')), false, 'the per-tab lock is gone');
        const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
        assert.equal(saved.interrupted, true, 'a plain kill saves the recording too');
        assert.equal(chrome.commands.at(-1).method, 'Target.setAutoAttach');
        assert.ok(chrome.commands.some((c) => c.method === 'Fetch.disable'));
    } finally {
        child.kill('SIGKILL');
        await chrome.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('records F9: SIGQUIT (Ctrl-backslash, which a terminal sends by accident) takes the same path — exit 130, the recording is saved, the write was answered — it used to end the process by the signal with the file still saying "running"', { timeout: 60_000 }, async () => {
    const chrome = await startFakeChrome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-sigquit-'));
    const out = path.join(dir, 'quit.json');
    const child = dyChild(['capture', '--site', 'fxg', '--block-writes', '--seconds', '30', '--arm-after', '1', '--out', out], chrome);
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
    try {
        await chrome.waitFor('Fetch.enable');
        chrome.emit('Network.requestWillBeSent', { requestId: 'n1', type: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {} } });
        chrome.emit('Fetch.requestPaused', { requestId: 'fetch-n1', networkId: 'n1', resourceType: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {}, postData: '{"sku":1}' } });
        await chrome.waitFor('Fetch.failRequest');
        child.kill('SIGQUIT');
        const done = await exited;
        assert.deepEqual(done, { code: 130, signal: null }, err);
        const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
        assert.equal(saved.interrupted, true);
        assert.equal(saved.blockedRaw.length, 1);
        assert.ok(chrome.commands.some((c) => c.method === 'Fetch.disable'), 'the interception was ended');
        assert.match(err, /\[INTERRUPTED\] stopped; a request already handed to the page may still have reached the platform/);
    } finally {
        child.kill('SIGKILL');
        await chrome.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('bin/dy.mjs: a second signal exits at once, even while a hook is stuck (the connection is not answering)', { timeout: 60_000 }, async () => {
    await steady(3, async () => { // (the elapsed time below is compared with real time: a stall of the whole machine must not fail it)
        // from the second Fetch.enable on (the narrowing one) the fake Chrome answers nothing: the hook cannot finish
        const chrome = await startFakeChrome({ ignore: (msg, commands) => msg.method === 'Fetch.enable' && commands.filter((c) => c.method === 'Fetch.enable').length >= 2 });
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-twice-'));
        const out = path.join(dir, 'twice.json');
        const child = dyChild(['capture', '--site', 'fxg', '--block-writes', '--seconds', '30', '--arm-after', '1', '--out', out], chrome);
        let err = '';
        child.stderr.on('data', (d) => { err += d; });
        const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
        try {
            await chrome.waitFor('Fetch.enable');
            child.kill('SIGINT');
            await chrome.waitFor('Fetch.enable', 2); // the hook is now waiting for an answer that never comes
            const t0 = Date.now();
            child.kill('SIGINT');
            assert.equal(await exited, 130, err);
            assert.ok(Date.now() - t0 < 3000, 'the second signal did not wait for the stuck hook (the registry would have waited 4 s)');
            assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).interrupted, true, 'the recording was saved before the hook got stuck');
        } finally {
            child.kill('SIGKILL');
            await chrome.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

test('interruptHandler: says what happened, runs the hooks, exits with the code; a second signal exits at once even while a hook is stuck; a gone terminal does not stop it', { timeout: 60_000 }, async () => {
    const calls = [];
    let started = 0;
    const off = onInterrupt(() => new Promise(() => { started += 1; })); // stuck for good
    try {
        const handler = interruptHandler({ exit: (c) => calls.push(`exit ${c}`), write: (m) => calls.push(`write ${m.trim()}`), message: 'stopped\n', code: 130, timeoutMs: 60000 });
        const first = handler();
        await new Promise((r) => setTimeout(r, 30));
        assert.deepEqual(calls, ['write stopped'], 'it spoke and is waiting for the hook');
        assert.equal(started, 1);
        await handler(); // the second signal
        assert.deepEqual(calls, ['write stopped', 'exit 130'], 'exited at once, without running the hooks again or speaking again');
        assert.equal(started, 1);
        void first;
    } finally { off(); }
    // no stuck hook: the hooks run, then it exits; a write that throws (the terminal is gone) changes nothing
    const order = [];
    const off2 = onInterrupt(async () => { order.push('hook'); });
    try {
        const h = interruptHandler({ exit: (c) => order.push(`exit ${c}`), write: () => { throw new Error('EPIPE'); }, message: 'x', code: 130, timeoutMs: 1000 });
        await h();
        assert.deepEqual(order, ['hook', 'exit 130']);
    } finally { off2(); }
});

test('Ctrl-C while the normal end is still waiting for an answer: the hook waits for that same end and does not return at once (the process would exit and Chrome would let the write go)', { timeout: 60_000 }, async () => {
    let interrupt = null;
    let hookDone = null;
    let snapshot = null;
    const r = await runCapture(ARGV, [
        async (page, ms, api) => { interrupt = api.interrupt; page.chrome.slow.set('fetch-w1', 200); },
        async (page) => {
            // the narrowing that opens the normal end has been processed by Chrome: Ctrl-C arrives now, while the answer for w1 is still on its way
            page.hooks.afterProcessed = (method, params, sid) => {
                if (method === 'Fetch.enable' && !sid && params.patterns.length === 0 && !hookDone) hookDone = Promise.resolve().then(() => interrupt());
            };
            page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: { postData: '{"sku":1}' } });
            await page.wait(30);
        },
    ], { drainMs: 3000, onNote: (line, file) => { if (/after the paused requests were answered/.test(line)) snapshot = JSON.parse(fs.readFileSync(file, 'utf8')); } });
    await hookDone;
    assert.ok(snapshot, 'the hook saved the second time');
    assert.equal(snapshot.blockedRaw[0].answered, true, 'the hook came back only after the answer had been confirmed');
    assert.equal(snapshot.interrupted, true);
    assert.deepEqual(r.page.chrome.released, []);
    assert.equal(r.page.calls('Fetch.disable').length, 1, 'one end, shared');
    assert.match(r.err, /\[INTERRUPTED\] the interception is off: this tab is no longer protected/);
});

test('Ctrl-C when the --out file can no longer be written (its directory went away during the window): [SAVE_FAILED] is said, and the paused request is still answered and the interception still ended', () => withOwnTmpdir(async (copies) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-unwritable-'));
    try {
        const r = await runCapture([...ARGV, '--out', path.join(dir, 'x.json')], [
            async () => {},
            async (page, ms, { interrupt }) => {
                page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: { postData: '{"sku":1}' } });
                await page.wait(20);
                fs.rmSync(dir, { recursive: true, force: true });
                await interrupt();
                const m = page.sent.map((s) => s.method);
                assert.ok(m.includes('Fetch.failRequest') && m.includes('Fetch.disable'), 'the write was answered and the interception ended although nothing could be saved');
                assert.deepEqual(page.chrome.released, []);
            },
        ]);
        assert.match(r.err, /\[SAVE_FAILED\] could not write .*ENOENT/);
        assert.doesNotMatch(r.err, /wrote .*\(interrupted/);
        assert.ok(fs.readdirSync(copies).some((f) => /^dy-capture-recovered-/.test(f)), 'the copies the run wrote went to the directory of the test\'s own, not the shared temporary directory');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}));

test('Ctrl-C when the terminal is gone (writes of the interrupt notes throw): the recording is saved and the paused request answered all the same', { timeout: 60_000 }, async () => {
    const file = { path: null };
    const r = await runCapture(ARGV, [
        async () => {},
        async (page, ms, api) => {
            page.pageSends('w2', 'POST', URL_('/stock/update'), { extra: { postData: '{"sku":2}' } });
            await page.wait(20);
            await api.interrupt();
            const m = page.sent.map((s) => s.method);
            assert.ok(m.indexOf('Fetch.failRequest') < m.lastIndexOf('Fetch.disable'), 'answered, then ended');
            const saved = JSON.parse(fs.readFileSync(file.path, 'utf8'));
            assert.equal(saved.interrupted, true);
            assert.equal(saved.blockedRaw[0].answered, true, 'the second save came after the answer');
        },
    ], { onFile: (f) => { file.path = f; }, onNote: (line) => { if (/^\[INTERRUPTED\]|^wrote /.test(line)) throw new Error('EPIPE'); } });
    assert.deepEqual(r.page.chrome.released, []);
});

test('bin/dy.mjs: the reader of stderr goes away (a closed terminal, a dead pipe) and then a signal comes — no crash: the recording is saved, the write was answered, exit 130', { timeout: 60_000 }, async () => {
    for (const signal of ['SIGHUP', 'SIGINT']) {
        const chrome = await startFakeChrome();
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-deadterm-'));
        const out = path.join(dir, 'x.json');
        const child = dyChild(['capture', '--site', 'fxg', '--block-writes', '--seconds', '30', '--arm-after', '1', '--out', out], chrome);
        child.stderr.resume();
        const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
        try {
            await chrome.waitFor('Fetch.enable');
            chrome.emit('Network.requestWillBeSent', { requestId: 'n1', type: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {} } });
            chrome.emit('Fetch.requestPaused', { requestId: 'fetch-n1', networkId: 'n1', resourceType: 'XHR', request: { method: 'POST', url: URL_('/stock/update'), headers: {}, postData: '{"sku":1}' } });
            await chrome.waitFor('Fetch.failRequest');
            child.stderr.destroy(); child.stdout.destroy(); // nobody reads what the tool writes any more
            await new Promise((r) => setTimeout(r, 200));
            child.kill(signal);
            assert.equal(await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 8000))]), 130, `${signal}: the process did not crash`);
            const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
            assert.equal(saved.interrupted, true, signal);
            assert.equal(saved.blockedRaw.length, 1, signal);
            const methods = chrome.commands.map((c) => c.method);
            assert.ok(methods.indexOf('Fetch.failRequest') < methods.lastIndexOf('Fetch.disable'), `${signal}: ${methods.join(',')}`);
            assert.ok(chrome.calls('Fetch.enable').length >= 2, `${signal}: the interception was narrowed`);
        } finally {
            child.kill('SIGKILL');
            await chrome.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('ignoreDeadStream: a terminal or pipe that is gone is ignored, any other stream error is thrown', () => {
    for (const code of ['EPIPE', 'EIO', 'ECONNRESET', 'ERR_STREAM_DESTROYED']) assert.doesNotThrow(() => ignoreDeadStream(Object.assign(new Error(code), { code })), code);
    for (const code of ['EACCES', 'ENOSPC', 'EBADF', undefined]) assert.throws(() => ignoreDeadStream(Object.assign(new Error(`x ${code}`), { code })), /x /, String(code));
});

test('interruptHandler: the limit it is given bounds the wait for a stuck hook (not the registry\'s default of 4 s)', { timeout: 60_000 }, async () => {
    const off = onInterrupt(() => new Promise(() => {})); // never finishes
    try {
        const exits = [];
        const t0 = Date.now();
        await interruptHandler({ exit: (c) => exits.push(c), write() {}, message: 'x', code: 130, timeoutMs: 50 })();
        assert.deepEqual(exits, [130]);
        assert.ok(Date.now() - t0 < 2500, `gave up on the stuck hook after its own limit (${Date.now() - t0} ms)`);
    } finally { off(); }
});

// ---- round 3 (L-04, L-05, L-15, T-10)

test('T-10: every child process this file starts goes through dyChild, which preloads the hermetic guard (--import) and an isolated lock directory', () => {
    const src = fs.readFileSync(import.meta.filename, 'utf8');
    const needle = 'spawn(' + 'process.execPath';
    assert.equal(src.split(needle).length - 1, 1, 'one place starts a process');
    assert.ok(src.includes(`${needle}, ['--import', HERMETIC, BIN, ...args]`), 'and it preloads the guard');
    assert.ok(src.includes('DY_LOCK_DIR: LOCKS'), 'and isolates the per-tab lock files');
    assert.ok(fs.existsSync(HERMETIC));
});

test('L-04: Ctrl-C when an intercepted request could not be confirmed answered: the second save and the notes say so — no "answered" claim, [RELEASED] instead', { timeout: 60_000 }, async () => {
    const notes = [];
    const file = { path: null };
    let snapshot = null;
    const r = await runCapture(ARGV, [
        async (page) => { page.chrome.silent.add('fetch-w1'); },
        async (page, ms, { interrupt }) => {
            page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: { postData: '{"sku":1}' } });
            await page.wait(20);
            await interrupt();
            snapshot = JSON.parse(fs.readFileSync(file.path, 'utf8'));
        },
    ], { drainMs: 60, onFile: (f) => { file.path = f; }, onNote: (line) => notes.push(line) });
    assert.equal(snapshot.interrupted, true);
    assert.equal(snapshot.blockedRaw[0].answered, null, 'the answer never came back: the file does not say answered');
    assert.doesNotMatch(notes.join(''), /after the paused requests were answered/, 'not claimed');
    assert.match(notes.join(''), /wrote .*\(interrupted, 1 intercepted request\(s\) NOT confirmed answered\)/);
    assert.match(notes.join(''), /\[RELEASED\] 1 intercepted request\(s\) could not be confirmed failed when the run was interrupted and may have reached the platform \(see blockWrites\.notFailed\)/);
    assert.deepEqual(snapshot.blockWrites.notFailed.map((n) => n.error), ['no answer before the run ended']);
    assert.match(r.err, /\[INTERRUPTED\] the interception is off: this tab is no longer protected/);
});

test('L-05: an interrupted --with-values file carries raw (bodies that need no round trip) and logoutCalls, and says the answers were not fetched', { timeout: 60_000 }, async () => {
    const file = { path: null };
    let snapshot = null;
    await runCapture([...ARGV, '--with-values'], [
        async () => {},
        async (page, ms, { interrupt }) => {
            page.pageSends('lg', 'GET', URL_('/ecomauth/loginv1/logout'), { noPause: true, extra: { postData: null } });
            page.pageSends('rd', 'GET', URL_('/a/read?x=1'), { noPause: true });
            await page.wait(20);
            await interrupt();
            snapshot = JSON.parse(fs.readFileSync(file.path, 'utf8'));
        },
    ], { onFile: (f) => { file.path = f; } });
    assert.equal(snapshot.interrupted, true);
    assert.deepEqual(snapshot.logoutCalls, ['fxg.jinritemai.com/ecomauth/loginv1/logout']);
    assert.equal(snapshot.raw.length, 2);
    assert.equal(snapshot.raw[1].url, URL_('/a/read?x=1'), 'full URLs, as --with-values promises');
    assert.match(snapshot.rawIncomplete, /the run was interrupted: request bodies that need a round trip and the answers were not fetched/);
});

test('L-15: the interrupt hook stays registered until the tab the tool opened is closed — a Ctrl-C while the tab is closing still saves the recording', { timeout: 60_000 }, async () => {
    const events = [];
    const page = (await import('./capture-helpers.mjs')).miniChrome();
    page.transport.closeCreatedTab = async () => { events.push('closing'); await new Promise((r) => setTimeout(r, 40)); page.conn.close(); events.push('closed'); };
    const { main } = await import('../src/cli.mjs');
    const out = path.join(os.tmpdir(), `dy-l15-${process.pid}.json`);
    const code = await main(['capture', '--site', 'fxg', '--url', '/a/b', '--out', out, '--block-writes', '--seconds', '4', '--arm-after', '1'], {
        stdout: { write() {} }, stderr: { write() {} }, env: {}, makeTransport: () => page.transport, sleep: async () => {}, quietMs: 0, lockDir: os.tmpdir(),
        onInterrupt: () => { events.push('registered'); return () => { events.push('unregistered'); }; },
    });
    assert.equal(code, 0);
    assert.deepEqual(events, ['registered', 'closing', 'closed', 'unregistered'], 'the hook was still there while the tab was being closed');
    fs.rmSync(out, { force: true });
});

test('a run that intercepts requests uses the client of its own for the DevTools connection (no 128 MiB message limit); a plain capture and the other commands keep Node\'s built-in WebSocket', { timeout: 60_000 }, async () => {
    const run = async (args) => {
        const chrome = await startFakeChrome();
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-client-'));
        try {
            const child = dyChild(['capture', '--site', 'fxg', ...args, '--out', path.join(dir, 'x.json')], chrome);
            let err = '';
            child.stderr.on('data', (d) => { err += d; });
            const code = await new Promise((resolve) => child.on('exit', resolve));
            return { code, err, handshakes: chrome.handshakes.map((h) => ({ extensions: h['sec-websocket-extensions'], origin: h.origin })) };
        } finally { await chrome.close(); fs.rmSync(dir, { recursive: true, force: true }); }
    };
    const plain = await run(['--seconds', '1']);
    assert.equal(plain.code, 0, plain.err);
    assert.ok(plain.handshakes.length >= 1);
    assert.ok(plain.handshakes.every((h) => typeof h.extensions === 'string'), `Node's built-in client offers an extension: ${JSON.stringify(plain.handshakes)}`);
    const blocking = await run(['--block-writes', '--seconds', '3', '--arm-after', '1']);
    assert.equal(blocking.code, 0, blocking.err);
    assert.ok(blocking.handshakes.length >= 1);
    assert.ok(blocking.handshakes.every((h) => h.extensions === undefined && h.origin === undefined), `the tool's own client offers none and sends no Origin: ${JSON.stringify(blocking.handshakes)}`);
    const block = await run(['--block', 'modifySku', '--seconds', '2']);
    assert.ok(block.handshakes.every((h) => h.extensions === undefined), '--block intercepts too');
});

// The page connection is made in three places of the transport (a tab the operator has open, a background tab the transport opens because there is none, and the tab of
// --url); each of them has to use the client of its own in a run that intercepts — the browser-level connection that only creates and closes the tab is not the page's.
test('the tab a run opens itself — because the site has none open, or for --url — is connected with the client of its own too (not only a tab that was already open)', { timeout: 60_000 }, async () => {
    const onSite = { result: { value: { href: 'https://fxg.jinritemai.com/a/b', ready: 'complete', sdk: { bdms: false, glue: false, fetchPatterns: false } } } };
    for (const extra of [[], ['--url', '/a/b']]) {
        const chrome = await startFakeChrome({ pages: [{ id: 'PAGE1', url: 'about:blank' }], respond: { 'Target.createTarget': () => ({ targetId: 'NEW1' }), 'Runtime.evaluate': () => onSite } });
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-newtab-'));
        try {
            const child = dyChild(['capture', '--site', 'fxg', ...extra, '--block-writes', '--seconds', '3', '--arm-after', '1', '--out', path.join(dir, 'x.json')], chrome);
            let err = '';
            child.stderr.on('data', (d) => { err += d; });
            const code = await new Promise((resolve) => child.on('exit', resolve));
            assert.equal(code, 0, `${extra.join(' ') || 'no site tab'}: ${err}`);
            const pageSockets = chrome.handshakes.filter((h) => h.url.includes('/devtools/page/'));
            assert.ok(pageSockets.some((h) => h.url.endsWith('/NEW1')), `${extra.join(' ') || 'no site tab'}: the page connection of the tab the run opened was made`);
            assert.ok(pageSockets.every((h) => h.url.endsWith('/NEW1') && h['sec-websocket-extensions'] === undefined), `every page connection is the tool's own client: ${JSON.stringify(pageSockets)}`);
            assert.ok(chrome.handshakes.filter((h) => h.url.includes('/devtools/browser/')).every((h) => typeof h['sec-websocket-extensions'] === 'string'), 'the browser-level connection (create / close the tab) keeps the built-in client');
        } finally { await chrome.close(); fs.rmSync(dir, { recursive: true, force: true }); }
    }
});
