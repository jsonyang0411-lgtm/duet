import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { main } from '../src/cli.mjs';
import { LOCK_DIR, TAB, URL_, miniChrome } from './capture-helpers.mjs';
import { ACT, DONE, LOOK, fakeDriver, scriptArgv, scriptFile } from './capture-script-helpers.mjs';

// `capture --script`, I6: the driver is told to stop BEFORE the interception is taken off, on every way out — the normal end, an error, the interrupt hook, the catch and the finally —
// and is waited for, so that it never outlives the interception: a click that comes after the interception is off is a real write. (What the real driver does with a stop — the press that
// went down comes up, nothing is sent after it — is src/page-driver.mjs's own tests and the real-browser table; here the driver is a stand-in that behaves the way the real one does.)
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PAGE = () => miniChrome({ tab: { targetId: TAB, href: URL_('/a/b') } });
const TEARDOWN = new Set(['Fetch.disable', 'Network.disable', 'Page.navigate', 'Emulation.setScriptExecutionDisabled', 'Target.setAutoAttach', 'Target.setDiscoverTargets']);

/** The page model logs the commands that end the interception into `events`; a Fetch.enable with no patterns is the narrowing that is its first step. */
function logTeardown(page, events) {
    page.hooks.afterProcessed = (method, params) => {
        if (method === 'Fetch.enable' && Array.isArray(params.patterns) && params.patterns.length === 0) events.push('cmd:narrow');
        else if (TEARDOWN.has(method)) events.push(`cmd:${method}`);
    };
}

/** A driver that runs until it is told to stop, then — as the real one does for a press that went down — takes `releaseMs` to release it before it returns. */
const untilStopped = (events, { releaseMs = 30, ignore = false } = {}) => async (o) => {
    o.signal.addEventListener('abort', () => events.push('abort signal'), { once: true });
    events.push('driver start');
    if (ignore) return new Promise(() => {}); // a driver that never returns
    await new Promise((resolve) => o.signal.addEventListener('abort', resolve, { once: true }));
    await delay(releaseMs);
    events.push('driver released');
    return { ok: false, stopReason: 'aborted', steps: [], stoppedAt: 0, notRun: 2, error: 'the caller stopped the run', page: { visibility: 'hidden', focused: true, focusEmulation: true }, requests: 0 };
};

/** `main` with the hooks of a test: the interrupt registry is kept, the notes are logged into `events`, a wait is no wait. */
async function run({ events, page, pageDriver, argv, sleep = async () => {}, out, driverStopMs, onNote }) {
    const hooks = { interrupt: null };
    const err = [];
    const done = main(['capture', '--site', 'fxg', ...argv, '--out', out], {
        stdout: { write() {} }, stderr: { write: (s) => { err.push(s); const tag = /^\[(\w+)\]/.exec(s)?.[1]; if (tag) events.push(`note:${tag}`); onNote?.(s, hooks); } }, env: {}, lockDir: LOCK_DIR,
        makeTransport: () => page.transport, quietMs: 0, sleep, pageDriver, ...(driverStopMs !== undefined ? { driverStopMs } : {}),
        onInterrupt: (fn) => { hooks.interrupt = fn; return () => { hooks.interrupt = null; }; },
    });
    return { done, hooks, err };
}

const indexOfAll = (events, name) => events.map((e, i) => (e === name ? i : -1)).filter((i) => i >= 0);

test('I6: at the normal end the driver has been told to stop before the first command that takes the interception off — the narrowing, the Network.disable barrier, the navigation away, Fetch.disable', async () => {
    const events = [];
    const page = PAGE();
    logTeardown(page, events);
    const f = fakeDriver({ events, run: async (o) => { o.signal.addEventListener('abort', () => events.push('abort signal'), { once: true }); return { ...DONE }; } });
    const out = `${scriptFile(ACT)}.json`;
    const { done } = await run({ events, page, pageDriver: f.pageDriver, argv: scriptArgv(scriptFile(ACT)), out });
    assert.equal(await done, 0);
    const abort = events.indexOf('abort signal');
    assert.ok(abort >= 0, 'the driver was told to stop');
    for (const cmd of ['cmd:narrow', 'cmd:Emulation.setScriptExecutionDisabled', 'cmd:Page.navigate', 'cmd:Network.disable', 'cmd:Fetch.disable']) {
        const at = events.indexOf(cmd);
        assert.ok(at > abort, `${cmd} (at ${at}) comes after the stop (at ${abort}): ${events.join(' > ')}`);
    }
    assert.equal(indexOfAll(events, 'abort signal').length, 1, 'once');
    assert.ok(abort > events.indexOf('runSteps'), 'and after the driver was started, of course');
});

test('I6: when the run fails (here the wait after the script throws) the driver is told to stop before the failed run ends the interception, and the failed file is written', async () => {
    const events = [];
    const page = PAGE();
    logTeardown(page, events);
    const f = fakeDriver({ events, run: async (o) => { o.signal.addEventListener('abort', () => events.push('abort signal'), { once: true }); return { ...DONE }; } });
    let calls = 0;
    const file = scriptFile(ACT);
    const out = `${file}.failed.json`;
    const { done } = await run({ events, page, pageDriver: f.pageDriver, argv: scriptArgv(file), out, sleep: async () => { calls += 1; if (calls === 2) throw new Error('the timer broke'); } });
    assert.equal(await done, 1);
    const abort = events.indexOf('abort signal');
    assert.ok(abort >= 0);
    assert.ok(events.indexOf('cmd:narrow') > abort, `the failed run ends the interception after the stop: ${events.join(' > ')}`);
    assert.ok(events.indexOf('cmd:Fetch.disable') > abort);
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).failed, 'the timer broke');
});

test('I6: Ctrl-C during the script — the interrupt hook tells the driver to stop FIRST (before it saves, before it answers anything), waits until the driver has returned (the press that went down came up), and only then leaves the page and ends the interception', async () => {
    const events = [];
    const page = PAGE();
    logTeardown(page, events);
    let hookDone = null;
    const f = fakeDriver({ events, run: async (o) => { setTimeout(() => { hookDone = ctl.hooks.interrupt(); }, 25); return untilStopped(events)(o); } });
    const file = scriptFile(ACT);
    const out = `${file}.interrupted.json`;
    const snapshots = [];
    const ctl = await run({ events, page, pageDriver: f.pageDriver, argv: scriptArgv(file), out, onNote: (line) => {
        const m = /^wrote .*\(interrupted, (.*)\)$/.exec(line.trim());
        if (m) snapshots.push({ when: m[1], file: JSON.parse(fs.readFileSync(out, 'utf8')) });
    } });
    await ctl.done;
    await hookDone;
    const at = (name) => events.indexOf(name);
    assert.ok(at('abort signal') > at('driver start'));
    assert.ok(at('abort signal') < at('note:INTERRUPTED'), `the stop comes before anything the hook says or saves: ${events.join(' > ')}`);
    assert.ok(at('driver released') > at('abort signal'), 'the driver took its time to release what was down');
    for (const cmd of ['cmd:Emulation.setScriptExecutionDisabled', 'cmd:Page.navigate', 'cmd:narrow', 'cmd:Fetch.disable']) {
        assert.ok(at(cmd) > at('driver released'), `${cmd} waits for the driver to return — a release after the interception is off would be a click nobody intercepts: ${events.join(' > ')}`);
    }
    assert.equal(snapshots.length >= 2, true, `the hook saved twice: ${snapshots.map((s) => s.when).join(' | ')}`);
    assert.equal(snapshots[0].file.interrupted, true);
    assert.deepEqual(snapshots[0].file.driver, { ran: true, finished: false, note: 'the script had not returned when this was written: the run was interrupted or failed while it ran, or the driver did not stop in time' }, 'what was saved first knew only that the script was under way');
    const last = snapshots.at(-1).file;
    assert.equal(last.driver.stopReason, 'aborted', 'the second save has the driver\'s own account of the stop');
    assert.equal(last.driver.ok, false);
    assert.equal(last.driver.notRun, 2);
    assert.deepEqual(last.blockWrites.notCovered, ['the run was interrupted: what appeared after arming was not looked for at the end'], 'the driver stopped in time: nothing is said to be uncovered for it (an interrupted run is never complete, for its own reason)');
});

test('I6: a driver that does not stop (it ignores the signal) is waited for only as long as driverStopMs — the hook then goes on, the interception is ended, and the record says that the driver had not stopped (not complete, [INTERRUPTED] line)', async () => {
    const events = [];
    const page = PAGE();
    logTeardown(page, events);
    let hookDone = null;
    const f = fakeDriver({ events, run: async (o) => { setTimeout(() => { hookDone = ctl.hooks.interrupt(); }, 25); return untilStopped(events, { ignore: true })(o); } });
    const file = scriptFile(ACT);
    const out = `${file}.stuck.json`;
    let last = null;
    const ctl = await run({ events, page, pageDriver: f.pageDriver, argv: scriptArgv(file), out, driverStopMs: 80, onNote: (line) => { if (/^wrote .*\(interrupted, /.test(line.trim())) last = JSON.parse(fs.readFileSync(out, 'utf8')); } });
    const t0 = Date.now();
    while (hookDone === null && Date.now() - t0 < 3000) await delay(5); // (the interrupt arrives 25 ms into the script)
    assert.ok(hookDone, 'the interrupt came');
    await hookDone;
    assert.ok(Date.now() - t0 < 3000, 'bounded');
    assert.ok(events.indexOf('abort signal') >= 0, 'it was told to stop');
    assert.ok(events.indexOf('cmd:Fetch.disable') > events.indexOf('abort signal'), 'and the interception was ended all the same');
    assert.ok(events.includes('note:INTERRUPTED'));
    assert.ok(last.blockWrites.notCovered.includes('the page driver had not stopped when the interception ended (it was told to stop first): what it sends from here on is not intercepted'), last.blockWrites.notCovered.join('; '));
    assert.equal(last.blockWrites.complete, false);
    assert.deepEqual(last.driver, { ran: true, finished: false, note: 'the script had not returned when this was written: the run was interrupted or failed while it ran, or the driver did not stop in time' });
    assert.match(ctl.err.join(''), /\[INTERRUPTED\] the page driver did not stop within 80 ms: the interception is ended all the same — what the driver sends from here on is not intercepted/);
    // (the stuck driver's run never settles: the run itself is left hanging on it, as the process would be gone by now — nothing more to wait for)
});

test('I6: a driver that stops only AFTER the interception was ended (it ignored the signal for a while, then returned) is still named in the final record: the interception ended while it was going, whatever it did afterwards', async () => {
    const events = [];
    const page = PAGE();
    logTeardown(page, events);
    let hookDone = null;
    const f = fakeDriver({ events, run: async (o) => {
        setTimeout(() => { hookDone = ctl.hooks.interrupt(); }, 25);
        o.signal.addEventListener('abort', () => events.push('abort signal'), { once: true });
        // (it does not look at the signal: it returns by itself, once the interception has been ended — which is long after the hook gave up waiting)
        const t0 = Date.now();
        while (!events.includes('cmd:Fetch.disable') && Date.now() - t0 < 8000) await delay(5);
        events.push('driver returned');
        return { ok: false, stopReason: 'aborted', steps: [], stoppedAt: 0, notRun: 2, error: 'the caller stopped the run' };
    } });
    const file = scriptFile(ACT);
    const out = `${file}.late.json`;
    const ctl = await run({ events, page, pageDriver: f.pageDriver, argv: scriptArgv(file), out, driverStopMs: 60 });
    await ctl.done;
    await hookDone;
    assert.ok(events.indexOf('cmd:Fetch.disable') < events.indexOf('driver returned'), `the interception ended first: ${events.join(' > ')}`);
    const final = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(final.driver.stopReason, 'aborted', 'by the end the driver\'s own account is in the record');
    assert.ok(final.blockWrites.notCovered.includes('the page driver had not stopped when the interception ended (it was told to stop first): what it sends from here on is not intercepted'), final.blockWrites.notCovered.join('; '));
    assert.equal(final.blockWrites.complete, false);
});

test('I6: the interrupt hook of a run whose script only looks is the same hook — the driver is told to stop first and waited for, the interception is ended after it, the tab the run opened is closed last (S2-01: there is no script without the interception, so no hook that only stops a driver)', async () => {
    const events = [];
    const page = PAGE();
    logTeardown(page, events);
    page.transport.closeCreatedTab = async () => { events.push('closeCreatedTab'); page.conn.close(); return true; };
    let hookDone = null;
    const f = fakeDriver({ events, run: async (o) => { setTimeout(() => { hookDone = ctl.hooks.interrupt?.().then(() => events.push('hook returned')); }, 25); return untilStopped(events, { releaseMs: 40 })(o); } });
    const file = scriptFile(LOOK);
    const ctl = await run({ events, page, pageDriver: f.pageDriver, argv: scriptArgv(file), out: `${file}.look.json` });
    await ctl.done;
    assert.ok(hookDone, 'a hook was registered');
    await hookDone;
    const at = (name) => events.indexOf(name);
    assert.ok(at('abort signal') >= 0);
    assert.ok(at('driver released') > at('abort signal'));
    assert.ok(at('cmd:narrow') > at('driver released'), `the interception is ended after the driver has returned: ${events.join(' > ')}`);
    assert.ok(at('cmd:Fetch.disable') > at('cmd:narrow'));
    assert.ok(at('closeCreatedTab') > at('cmd:Fetch.disable'), 'the tab is closed last');
    assert.ok(at('hook returned') > at('driver released'), 'the hook returns once the driver has: the process exits when the hooks are done');
});

test('I6: a stop is asked for once however many ways out there are: the hook, then the normal end of the run that goes on after it, then the failure path — one signal, the driver is not told again, and nothing is done twice', async () => {
    const events = [];
    const page = PAGE();
    logTeardown(page, events);
    let hookDone = null;
    const f = fakeDriver({ events, run: async (o) => { setTimeout(() => { hookDone = ctl.hooks.interrupt(); }, 25); return untilStopped(events)(o); } });
    const file = scriptFile(ACT);
    const ctl = await run({ events, page, pageDriver: f.pageDriver, argv: scriptArgv(file), out: `${file}.twice.json` });
    await ctl.done;
    await hookDone;
    assert.equal(indexOfAll(events, 'abort signal').length, 1);
    assert.equal(f.calls.length, 1, 'the driver is started once');
    assert.equal(indexOfAll(events, 'cmd:Fetch.disable').length, 1, 'the interception is ended once');
});
