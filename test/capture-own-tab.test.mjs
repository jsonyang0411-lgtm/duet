import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getSite } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';
import { startFakeChrome } from './fake-chrome.mjs';
import { LOCK_DIR, TAB, URL_, miniChrome, runCapture } from './capture-helpers.mjs';

// The tab a `capture --url` run opened is the run's own, and it is closed when the run ends. A run that is interrupted (Ctrl-C, SIGTERM, SIGHUP) used to exit with that tab still
// open, the interception off and the page in it alive: a page that retries a save it saw fail then completed the write the run had blocked (measured in a real Chrome 154 by
// two reviews: the retried POST reached the server after the process had exited). F2 of the safety review, F1 of the records review.
const BIN = path.resolve(import.meta.dirname, '../bin/dy.mjs');
const HERMETIC = path.resolve(import.meta.dirname, 'hermetic.mjs');
const LOCKS = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-owntab-locks-'));
// (every child process goes through here: the hermetic guard is preloaded, DY_CDP_ENDPOINT is a fake endpoint of this file, the lock files stay in a directory of the test's own)
const dyChild = (args, chrome) => spawn(process.execPath, ['--import', HERMETIC, BIN, ...args], {
    env: { ...process.env, DY_CDP_ENDPOINT: chrome.endpoint, DY_SESSION_FILE: '/nonexistent/s.json', DY_TRANSPORT: '', DY_LOCK_DIR: LOCKS }, stdio: ['ignore', 'pipe', 'pipe'],
});
const ARGV = ['--block-writes', '--seconds', '6', '--arm-after', '1'];
const URL_ARGV = ['--url', '/a/b', ...ARGV];
const WRITE = { postData: '{"sku":1}' };
const SITE_PAGE = { result: { value: { href: 'https://fxg.jinritemai.com/a/b', ready: 'complete', sdk: { bdms: false, glue: false, fetchPatched: false } } } };

// ---- the transport: how the tab is closed

test('PageTransport.closeCreatedTab: the tab is closed over the browser\'s own connection BEFORE the page connection is dropped (Chrome lets what is paused go when that connection closes), once however many ask, and it says what became of it', { timeout: 60_000 }, async () => {
    const events = [];
    const notes = [];
    const chrome = await startFakeChrome({ respond: {
        'Target.createTarget': () => { events.push('create'); return { targetId: 'NEW1' }; },
        'Target.closeTarget': (params) => { events.push(`closeTarget ${params.targetId}`); return {}; },
    } });
    try {
        const t = new PageTransport({ site: getSite('fxg'), endpoint: chrome.endpoint, note: (m) => notes.push(m), settleMs: 20, loadTimeoutMs: 5000, bigMessages: true });
        assert.equal(await t.closeCreatedTab(), null, 'a transport that opened no tab has nothing to close');
        await t.openFresh('https://fxg.jinritemai.com/a/b');
        const drop = t.conn.close.bind(t.conn);
        t.conn.close = () => { events.push('page connection dropped'); drop(); };
        const both = await Promise.all([t.closeCreatedTab(), t.closeCreatedTab()]);
        assert.deepEqual(both, [true, true]);
        assert.deepEqual(events, ['create', 'closeTarget NEW1', 'page connection dropped'], 'the tab first: a write that was paused and never answered reached the server when the connection was dropped first (measured)');
        assert.equal(chrome.calls('Target.closeTarget').length, 1, 'one attempt, shared by both callers');
        assert.equal(await t.closeCreatedTab(), null, 'and nothing once it is closed');
        assert.deepEqual(notes.filter((n) => /could not close/.test(n)), []);
    } finally { await chrome.close(); }
});

test('PageTransport.closeCreatedTab: a tab that could not be closed is said — which one, and that it is still open — and the answer is false; the page connection is dropped all the same', { timeout: 60_000 }, async () => {
    const notes = [];
    const chrome = await startFakeChrome({ respond: { 'Target.createTarget': () => ({ targetId: 'NEWTAB12345678' }) } });
    const t = new PageTransport({ site: getSite('fxg'), endpoint: chrome.endpoint, note: (m) => notes.push(m), settleMs: 20, loadTimeoutMs: 5000 });
    await t.openFresh('https://fxg.jinritemai.com/a/b');
    await chrome.close(); // (Chrome is gone: the browser connection cannot be made)
    assert.equal(await t.closeCreatedTab(), false);
    assert.equal(notes.filter((n) => /could not close the tab this run opened \(target NEWTAB12\): .*; it is still open/.test(n)).length, 1, notes.join('\n'));
    assert.equal(t.conn, null, 'the page connection is dropped');
});

// ---- the run: the interrupt hook closes it

const ownTabPage = (events, { answer = true, slow = 0, tab = true } = {}) => {
    const page = miniChrome(tab ? { tab: { targetId: TAB, href: URL_('/a/b') } } : {});
    page.transport.closeCreatedTab = async () => {
        events.push(`closeCreatedTab lock=${fs.existsSync(path.join(LOCK_DIR, `dy-capture-tab-${TAB}.lock`)) ? 'held' : 'released'}`);
        if (slow) await new Promise((resolve) => setTimeout(resolve, slow));
        page.conn.close();
        return answer;
    };
    return page;
};

test('F2: Ctrl-C in a --url run closes the tab the run opened before the hook returns — after the paused request was answered and the interception ended — and says so', { timeout: 60_000 }, async () => {
    const events = [];
    const page = ownTabPage(events);
    const notes = [];
    let atReturn = null;
    const r = await runCapture(URL_ARGV, [async () => {}, async (p, ms, { interrupt }) => {
        p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE });
        await p.wait(20);
        await interrupt();
        // bin/dy.mjs exits the moment the hooks are done: what must have happened by now has happened
        atReturn = { events: [...events], methods: p.sent.map((s) => s.method), notes: notes.join('') };
    }], { page, onNote: (line) => notes.push(line) });
    assert.deepEqual(atReturn.events, ['closeCreatedTab lock=held'], 'the tab was closed by the time the hook returned — while the run still held the lock of the tab (it is released after)');
    const m = atReturn.methods;
    assert.ok(m.indexOf('Fetch.failRequest') < m.lastIndexOf('Fetch.disable') && m.lastIndexOf('Fetch.disable') >= 0, 'answered, ended, and only then the tab was closed');
    assert.match(atReturn.notes, /\[INTERRUPTED\] the interception is off: this tab is no longer protected/);
    assert.match(atReturn.notes, /\[INTERRUPTED\] the tab this run opened \(target ABCDEF12\) was closed/);
    assert.deepEqual(page.chrome.released, [], 'the write that was paused was failed, not let go');
    assert.doesNotMatch(atReturn.notes, /\[CONNECTION_LOST\]/, 'the tab going away is not a lost connection: the run is ending (the process exits now)');
    assert.ok(r.err.length > 0);
});

test('F2: a tab the run could not close is named and said to be STILL OPEN; one that was not confirmed closed in time is said so, and the hook still returns (bounded)', { timeout: 60_000 }, async () => {
    const failed = [];
    const r1 = await runCapture(URL_ARGV, [async () => {}, async (p, ms, { interrupt }) => { await interrupt(); }], { page: ownTabPage(failed, { answer: false }) });
    assert.match(r1.err, /\[INTERRUPTED\] the tab this run opened \(target ABCDEF12\) could NOT be closed: it is STILL OPEN, with the interception off — close it yourself/);
    assert.doesNotMatch(r1.err, /\[INTERRUPTED\] the tab this run opened \(target ABCDEF12\) was closed/);
    const slow = [];
    const t0 = Date.now();
    let hookMs = null;
    const r2 = await runCapture(URL_ARGV, [async () => {}, async (p, ms, { interrupt }) => { const s = Date.now(); await interrupt(); hookMs = Date.now() - s; }], { page: ownTabPage(slow, { slow: 400 }), closeTabMs: 60 });
    assert.match(r2.err, /\[INTERRUPTED\] the tab this run opened \(target ABCDEF12\) was not confirmed closed in time: it may still be open, with the interception off — close it yourself/);
    assert.ok(hookMs < 2500, `the hook gave up on the close after its own limit (${hookMs} ms)`);
    assert.ok(Date.now() - t0 < 4000);
});

test('F2: --keep-tab leaves the tab alone on Ctrl-C too, and a run that opened no tab (an existing tab of the operator\'s) closes nothing', { timeout: 60_000 }, async () => {
    const kept = [];
    const r1 = await runCapture([...URL_ARGV, '--keep-tab'], [async () => {}, async (p, ms, { interrupt }) => { await interrupt(); }], { page: ownTabPage(kept) });
    assert.doesNotMatch(r1.err, /the tab this run opened/);
    const own = [];
    let atReturn = null;
    await runCapture(ARGV, [async () => {}, async (p, ms, { interrupt }) => { await interrupt(); atReturn = [...own]; }], { page: ownTabPage(own) });
    assert.deepEqual(atReturn, [], 'without --url there is no tab of the run\'s own: the hook never asks the transport to close one');
});

test('F2: a plain --url run (nothing intercepted) closes its tab on Ctrl-C too — it used to register no hook at all', { timeout: 60_000 }, async () => {
    const events = [];
    const page = ownTabPage(events);
    let atReturn = null;
    const r = await runCapture(['--url', '/a/b', '--seconds', '4'], [async (p, ms, { interrupt }) => { await interrupt(); atReturn = [...events]; }], { page });
    assert.deepEqual(atReturn, ['closeCreatedTab lock=released']);
    assert.match(r.err, /\[INTERRUPTED\] the tab this run opened \(target ABCDEF12\) was closed/);
    assert.doesNotMatch(r.err, /saving what was recorded/, 'nothing is recorded by a run that intercepts nothing: only the tab is the hook\'s business');
});

test('F2: Ctrl-C while the run is closing its tab at its normal end waits for that close — the process must not exit in the middle of it — and says what became of the tab', { timeout: 60_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-owntab-end-'));
    try {
        const { main } = await import('../src/cli.mjs');
        let hook = null;
        let hookDone = null;
        let closedAt = null;
        let hookReturnedAt = null;
        const notes = [];
        const page = miniChrome({ tab: { targetId: TAB, href: URL_('/a/b') } });
        let closing = null; // (one attempt however many ask, as PageTransport.closeCreatedTab)
        page.transport.closeCreatedTab = () => (closing ??= (async () => {
            // the interrupt arrives while the tab is being closed; closing takes a moment
            queueMicrotask(() => { hookDone = hook().then(() => { hookReturnedAt = Date.now(); }); });
            await new Promise((resolve) => setTimeout(resolve, 60));
            page.conn.close();
            closedAt = Date.now();
            return true;
        })());
        const out = path.join(dir, 'x.json');
        const code = await main(['capture', '--site', 'fxg', '--url', '/a/b', '--out', out, ...ARGV], {
            stdout: { write() {} }, stderr: { write: (s) => notes.push(s) }, env: {}, makeTransport: () => page.transport, quietMs: 0, lockDir: LOCKS, sleep: async () => {},
            onInterrupt: (fn) => { hook = fn; return () => { hook = null; }; },
        });
        await hookDone;
        assert.equal(code, 0);
        assert.ok(closedAt !== null && hookReturnedAt >= closedAt, 'the hook returned only after the close it found in progress had finished');
        assert.match(notes.join(''), /\[INTERRUPTED\] the run had finished and its file is written: nothing to save, nothing left to answer/);
        assert.match(notes.join(''), /\[INTERRUPTED\] the tab this run opened \(target ABCDEF12\) was closed/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('F2: Ctrl-C while the tab is still being opened (Target.createTarget is on its way: the transport does not know the tab yet) waits for it, as far as there is time, and closes it', { timeout: 60_000 }, async () => {
    const events = [];
    const page = miniChrome();
    let tabKnown = false;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    page.transport.openFresh = async () => { await gate; tabKnown = true; page.transport.tab = { targetId: TAB }; return { page: URL_('/a/b'), onLoginPage: false, sdk: {} }; };
    page.transport.closeCreatedTab = async () => { events.push(`closeCreatedTab known=${tabKnown}`); page.conn.close(); return true; };
    let hook = null;
    const { main } = await import('../src/cli.mjs');
    const out = path.join(os.tmpdir(), `dy-owntab-open-${process.pid}.json`);
    const notes = [];
    const running = main(['capture', '--site', 'fxg', '--url', '/a/b', '--out', out, ...ARGV], {
        stdout: { write() {} }, stderr: { write: (s) => notes.push(s) }, env: {}, makeTransport: () => page.transport, quietMs: 0, lockDir: LOCKS, sleep: async () => {}, closeTabMs: 500,
        onInterrupt: (fn) => { hook = fn; return () => { hook = null; }; },
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const hookRan = hook();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(events, [], 'the hook is waiting for the tab to be known, not closing blind');
    release();
    await hookRan;
    assert.deepEqual(events, ['closeCreatedTab known=true']);
    await running.catch(() => {});
    fs.rmSync(out, { force: true });
});

// ---- the real bin/dy.mjs, against a fake DevTools endpoint

async function interrupted({ signal, extra = [], respond = {} }) {
    const chrome = await startFakeChrome({ pages: [{ id: 'PAGE1', url: 'about:blank' }], respond: { 'Target.createTarget': () => ({ targetId: 'NEW1' }), 'Runtime.evaluate': () => SITE_PAGE, ...respond } });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-owntab-sig-'));
    try {
        const child = dyChild(['capture', '--site', 'fxg', '--url', '/a/b', ...extra, '--seconds', '30', '--out', path.join(dir, 'x.json')], chrome);
        let err = '';
        child.stderr.on('data', (d) => { err += d; });
        const exited = new Promise((resolve) => child.on('exit', (code, sig) => resolve({ code, signal: sig })));
        try {
            await chrome.waitFor('Network.enable'); // the tab is open and attached
            await new Promise((resolve) => setTimeout(resolve, 100));
            const closesBefore = chrome.calls('Target.closeTarget').length;
            child.kill(signal);
            const done = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve({ code: 'timeout' }), 10000))]);
            return { ...done, err, closesBefore, closes: chrome.calls('Target.closeTarget').map((c) => c.params.targetId), commands: chrome.commands.map((c) => c.method) };
        } finally { child.kill('SIGKILL'); }
    } finally { await chrome.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

test('bin/dy.mjs: SIGINT, SIGTERM and SIGHUP on a --block-writes --url run close the tab the run opened before the process exits (exit 130), after the interception was ended', { timeout: 60_000 }, async () => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        const r = await interrupted({ signal, extra: ['--block-writes', '--arm-after', '1'] });
        assert.equal(r.code, 130, `${signal}: ${r.err}`);
        assert.deepEqual(r.closes, ['NEW1'], `${signal}: the tab the run opened was closed, once`);
        assert.match(r.err, /\[INTERRUPTED\] the tab this run opened \(target NEW1\) was closed/, signal);
        assert.ok(r.commands.lastIndexOf('Fetch.disable') >= 0 || r.commands.indexOf('Fetch.enable') < 0, `${signal}: the interception was ended first`);
    }
});

test('bin/dy.mjs: a plain --url run (no interception) is closed on SIGINT as well, and --keep-tab leaves the tab open', { timeout: 60_000 }, async () => {
    const plain = await interrupted({ signal: 'SIGINT' });
    assert.equal(plain.code, 130, plain.err);
    assert.deepEqual(plain.closes, ['NEW1']);
    const kept = await interrupted({ signal: 'SIGINT', extra: ['--keep-tab'] });
    assert.equal(kept.code, 130, kept.err);
    assert.deepEqual(kept.closes, [], '--keep-tab: the tab stays');
});

test('every child process this file starts goes through dyChild, which preloads the hermetic guard and isolates the lock directory', () => {
    const src = fs.readFileSync(import.meta.filename, 'utf8');
    const needle = 'spawn(' + 'process.execPath';
    assert.equal(src.split(needle).length - 1, 1, 'one place starts a process');
    assert.ok(src.includes(`${needle}, ['--import', HERMETIC, BIN, ...args]`), 'and it preloads the guard');
    assert.ok(src.includes('DY_LOCK_DIR: LOCKS'), 'and isolates the per-tab lock files');
});
