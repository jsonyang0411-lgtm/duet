import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { main } from '../src/cli.mjs';
import { HOOK_MS, onInterrupt, runInterruptHooks } from '../src/interrupt.mjs';
import { LOCK_DIR, TAB, URL_, miniChrome, steady } from './capture-helpers.mjs';
import { ACT, fakeDriver, scriptArgv, scriptFile } from './capture-script-helpers.mjs';

// `capture --script`, SW-02 of the second safety review: Ctrl-C while the driver cannot stop (its click handler is still going in a page whose renderer is busy). bin/dy.mjs gives ALL the hooks
// 4 s and then exits (src/interrupt.mjs): the hook of a script run waited 1.5 s for the driver, 0.7 s for the page to be left, 2.5 s for the interception to end, and only then asked the
// browser to close the tab — 4.7 s in the worst case, so the process exited with the tab open, the interception off and the page free to send what it had been about to send. The hook of a
// script run now keeps a clock: the close of the tab is SENT by 2.7 s whatever else took long, a page that did not leave is closed FIRST (with the interception still on), and the browser
// is asked — it answers without the page — whether the navigation was committed before the run says that the page was left. A run without --script is exactly as it was.
//
// The page is the model of test/capture-helpers.mjs, which leaves unanswered the commands a test says a busy renderer would leave unanswered (`hang`); the budget is the REAL one: the registry of
// src/interrupt.mjs runs the hook under the 4 s of bin/dy.mjs, as its signal handler does before it calls process.exit.

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let runs = 0;
/** (a tab of its own for every run: the per-tab lock of one run must not be met by the next, in a process where a run with a stuck driver never ends) */
const TAB_INFO = () => ({ tab: { targetId: `${TAB.slice(0, 24)}${String(10_000_000 + (runs += 1))}`.slice(0, 32), href: URL_('/a/b') } });
const TEARDOWN = new Set(['Fetch.disable', 'Network.disable', 'Page.navigate', 'Emulation.setScriptExecutionDisabled', 'Target.setAutoAttach', 'Target.setDiscoverTargets', 'Target.getTargetInfo']);

/**
 * A `--url --block-writes` run on the page model (with `--script` unless `withScript` is false), interrupted while its driver is under way, through the real hook registry under `budgetMs`.
 * `stuckDriver`: the driver never returns (a press whose release is not answered); otherwise it stops at the signal after 20 ms. `hang`: the commands the page does not answer.
 * `onTarget(params, call)`: what the browser answers to Target.getTargetInfo (the model has none: without it the answer is `{}`). `ctx`: the knobs of the run (hookMs, closeTabMs, driverStopMs, …).
 * Resolves what the process would find when it exits: when the run asked the browser to close the tab (relative to the interrupt; null: never within the budget) and what happened in order.
 */
async function scenario({ withScript = true, stuckDriver = true, hang = [], onTarget, budgetMs = HOOK_MS, ctx = {}, extra = [], afterStart, pageOptions = {} } = {}) {
    const hung = []; // (the commands the page stops answering once the driver is under way — arming itself needs Network.setBypassServiceWorker answered)
    const page = miniChrome({ ...TAB_INFO(), hang: hung, ...pageOptions });
    const events = [];
    let closedAt = null;
    let closing = null; // (once, however many ask: as the transport's own is)
    page.transport.closeCreatedTab = () => (closing ??= (async () => { events.push('closeCreatedTab'); closedAt ??= Date.now(); page.conn.close(); return true; })());
    page.hooks.afterProcessed = (method, params) => {
        if (method === 'Fetch.enable' && Array.isArray(params.patterns) && params.patterns.length === 0) events.push('cmd:narrow');
        else if (TEARDOWN.has(method)) events.push(`cmd:${method}`);
    };
    let targetCalls = 0;
    if (onTarget) {
        const send = page.conn.send.bind(page.conn);
        page.conn.send = (method, params, opts) => {
            if (method !== 'Target.getTargetInfo') return send(method, params, opts);
            targetCalls += 1;
            events.push('cmd:Target.getTargetInfo');
            return Promise.resolve().then(() => onTarget(params, targetCalls));
        };
    }
    const calls = [];
    const f = fakeDriver({
        run: async (o) => {
            calls.push(o);
            if (stuckDriver) return new Promise(() => {});
            await new Promise((resolve) => o.signal.addEventListener('abort', resolve, { once: true }));
            await delay(20);
            return { ok: false, stopReason: 'aborted', steps: [], stoppedAt: 0, notRun: 2, error: 'the caller stopped the run', requests: 0 };
        },
    });
    const file = scriptFile(ACT);
    const out = `${file}.budget.json`;
    const lines = [];
    let started;
    const startedSeen = new Promise((resolve) => { started = resolve; });
    const argv = withScript ? scriptArgv(file, extra) : ['--url', '/a/b', '--block-writes', '--seconds', '60', '--arm-after', '10', ...extra];
    let unregister = null;
    // the wait before arming is no wait; the window after it lasts until the scenario is over (the interrupt comes in the middle of it)
    let waits = 0;
    let openGate;
    const gate = new Promise((resolve) => { openGate = resolve; });
    const done = main(['capture', '--site', 'fxg', ...argv, '--out', out], {
        stdout: { write() {} }, stderr: { write: (s) => { lines.push(s); if (/^\[SCRIPT\] starting|^\[ARMED\]/.test(s)) started(); } }, env: {}, lockDir: LOCK_DIR,
        makeTransport: () => page.transport, quietMs: 0, leaveQuietMs: 25, sleep: async () => { waits += 1; if (waits > 1) await gate; }, onInterrupt: (fn) => { unregister = onInterrupt(fn); return unregister; },
        ...(withScript ? { pageDriver: f.pageDriver } : {}), ...ctx,
    });
    await startedSeen;
    await delay(60); // (the driver is under way, or the window is being waited out)
    hung.push(...hang); // (the renderer is busy from here: what it has to answer, it does not)
    await afterStart?.(page);
    const t0 = Date.now();
    await runInterruptHooks(budgetMs); // what bin/dy.mjs does on a signal, before it calls process.exit
    const exitMs = Date.now() - t0;
    unregister?.(); // (a run whose driver never returns never ends: its hook would be run again by the interrupt of the next scenario)
    openGate(); // (the rest of the window is over: a run that can go on, goes on to its end)
    return { closedMs: closedAt === null ? null : closedAt - t0, exitMs, events, lines: lines.join(''), page, done, out, calls, targetCalls };
}

const ON_PAGE = () => ({ targetInfo: { targetId: TAB, type: 'page', url: URL_('/a/b') } });
const BLANK = () => ({ targetInfo: { targetId: TAB, type: 'page', url: 'about:blank' } });
const noTeardownBefore = (events, at) => ['cmd:narrow', 'cmd:Network.disable', 'cmd:Fetch.disable'].filter((c) => events.indexOf(c) >= 0 && events.indexOf(c) < at);

// ---- the budget

test('SW-02: the budget the hook keeps to is the 4 s bin/dy.mjs gives all the hooks — the registry\'s default, and bin/dy.mjs sets no limit of its own', () => {
    assert.equal(HOOK_MS, 4000);
    assert.doesNotMatch(fs.readFileSync(new URL('../bin/dy.mjs', import.meta.url), 'utf8'), /timeoutMs/, 'bin/dy.mjs hands interruptHandler no timeout: the default of the registry is the budget');
});

test('SW-02: Ctrl-C while the driver does not stop and the page answers no command that ends the interception (a busy renderer) — the tab is closed before the 4 s of bin/dy.mjs are over: it used to be closed never (the process exited first), now by 2.7 s', async () => {
    for (const hang of [['Network.setBypassServiceWorker', 'Network.disable'], ['Network.disable']]) {
        await steady(3, async () => {
            const r = await scenario({ hang });
            assert.ok(r.closedMs !== null, `${hang.join('+')}: the tab was NOT closed when the process exited (at +${r.exitMs} ms): ${r.events.join(' > ')}`);
            assert.ok(r.closedMs < 2900, `${hang.join('+')}: the close was asked for at +${r.closedMs} ms (it is due by 2.7 s, measured 2.70 s; the process exits at 4 s): ${r.events.join(' > ')}`);
            assert.ok(r.exitMs <= 4400, `the hook returned at +${r.exitMs} ms`);
            assert.match(r.lines, /\[INTERRUPTED\] the page driver did not stop within 1500 ms: the interception is ended all the same/);
            assert.match(r.lines, /\[INTERRUPTED\] the tab this run opened \(target \w+\) was closed/);
        });
    }
});

/** The number of milliseconds the [INTERRUPTED] line says the driver was waited for (null: the line is not there). */
const waitedMs = (lines) => { const m = /\[INTERRUPTED\] the page driver did not stop within (\d+) ms/.exec(lines); return m ? Number(m[1]) : null; };

test('SW-02: the waits of the hook are capped by what is left of the clock — a driver that is given 9 s is waited for what is left of the 2.7 s (less what the start took), a page that is given 700 ms and an interception that is given 2.5 s are given what is left of that: the close is still sent in time', async () => {
    await steady(3, async () => {
        const r = await scenario({ hang: ['Network.setBypassServiceWorker', 'Network.disable'], ctx: { driverStopMs: 9000 } });
        const n = waitedMs(r.lines);
        assert.ok(n !== null && n >= 2000 && n <= 2700, `the driver was waited for ${n} ms: the 9 s it might have had is capped by the clock, which has 2.7 s (the start of the hook takes the rest)`);
        assert.ok(r.closedMs !== null && r.closedMs < 2900, `the close was asked for at ${r.closedMs} ms (due by 2.7 s, measured 2.74 s: the page is left its 150 ms; the process exits at 4 s): ${r.events.join(' > ')}`);
    });
});

test('SW-02: the clock is the one of the hook budget it is given — hookMs 6000 (what a caller that gives its hooks 6 s would pass) moves the time the close is due from 2.7 s to 4.7 s: the driver is waited for what is left of that, and the close is asked for before the 6 s are over', async () => {
    await steady(3, async () => {
        const r = await scenario({ hang: ['Network.setBypassServiceWorker', 'Network.disable'], budgetMs: 6000, ctx: { hookMs: 6000, driverStopMs: 9000 } });
        const n = waitedMs(r.lines);
        assert.ok(n !== null && n > 2700 && n <= 4700, `the driver was waited for ${n} ms`);
        assert.ok(r.closedMs !== null && r.closedMs < 4900, `the close was asked for at ${r.closedMs} ms (due by 4.7 s, measured 4.74 s; the budget is 6 s): ${r.events.join(' > ')}`);
    });
});

test('SW-02: a driver that stops at once, a page that answers everything — the same hook takes the time it needs and no more: the interception ends first, the tab is closed last, and the caps never cut anything', async () => {
    const r = await scenario({ stuckDriver: false, onTarget: BLANK });
    assert.ok(r.exitMs < 1500, `the hook took ${r.exitMs} ms`);
    const close = r.events.indexOf('closeCreatedTab');
    assert.ok(close > r.events.indexOf('cmd:Fetch.disable') && r.events.indexOf('cmd:Fetch.disable') > r.events.indexOf('cmd:narrow'), r.events.join(' > '));
    assert.match(r.lines, /\[LEAVING\] the tab this run opened was left for about:blank while the interception was still on/);
    assert.match(r.lines, /\[INTERRUPTED\] the interception is off: this tab is no longer protected/);
    assert.doesNotMatch(r.lines, /did not stop within/);
    await r.done;
});

// ---- the page that did not leave

test('SW-02: the navigation was started (Page.navigate answered) but the browser still lists the tab at its page — the run does NOT say that the page was left: [LEAVING] says that it could not be, the record says so (complete: false), and the tab is closed FIRST, before one command that ends the interception — and the address the browser gave never reaches the terminal or the record', async () => {
    const r = await scenario({ stuckDriver: false, onTarget: () => ({ targetInfo: { targetId: TAB, type: 'page', url: URL_('/a/b?token=SECRET-CANARY&id=88776655') } }) });
    assert.ok(r.targetCalls >= 2 && r.targetCalls <= 12, `the browser was asked a few times (every 50 ms for about 300 ms), not once and not without a pause: ${r.targetCalls} times`);
    const close = r.events.indexOf('closeCreatedTab');
    assert.ok(close >= 0, r.events.join(' > '));
    assert.deepEqual(noTeardownBefore(r.events, close), [], `nothing that ends the interception comes before the close: ${r.events.join(' > ')}`);
    assert.ok(r.events.indexOf('cmd:Page.navigate') >= 0 && r.events.indexOf('cmd:Page.navigate') < close, 'the page was told to leave first');
    assert.match(r.lines, /\[LEAVING\] the tab this run opened could NOT be left under the interception \(the navigation was started, but the browser still lists the tab at its page: a page whose renderer is busy does not leave until it can commit\): it is closed next/);
    assert.doesNotMatch(r.lines, /\[LEAVING\] the tab this run opened was left for about:blank/, 'it was not');
    assert.match(r.lines, /\[INTERRUPTED\] the page could not be left under the interception \(the navigation was started, but the browser still lists the tab at its page: [^)]*\): the tab this run opened is closed FIRST, with the interception still on — ending the interception first would leave a page that cannot be left free to send what it was about to send, unseen/);
    assert.equal(r.lines.match(/\[INTERRUPTED\] the tab this run opened \(target \w+\) was closed/g)?.length, 1, 'said once: the hook does not close the tab again at its end');
    assert.doesNotMatch(r.lines, /the interception is off: this tab is no longer protected/, 'nothing was ended: the tab is gone');
    await r.done;
    const rec = JSON.parse(fs.readFileSync(r.out, 'utf8'));
    assert.equal(rec.blockWrites.leftPage.navigated, false);
    assert.equal(rec.blockWrites.leftPage.error, 'the navigation was started, but the browser still lists the tab at its page: a page whose renderer is busy does not leave until it can commit');
    assert.ok(rec.blockWrites.notCovered.some((n) => /^the tab this run opened was closed without having been left under the interception \(the navigation was started/.test(n)), rec.blockWrites.notCovered.join(' | '));
    assert.equal(rec.blockWrites.complete, false);
    assert.doesNotMatch(r.lines + JSON.stringify(rec), /SECRET-CANARY|88776655/, 'only the fixed words of the run: the address the browser lists the tab at is compared, never copied');
});

test('SW-02: what the browser answers decides whether the page left — about:blank: it did; another address: it did not; a navigation that commits late (the third look) is waited for; no word about the tab (a stand-in): as before; "no target": the tab is gone; no answer: not confirmed', async () => {
    const cases = [
        ['about:blank', () => BLANK(), true],
        ['still at the page', () => ON_PAGE(), false],
        ['about:blank#x — another address, not the blank page', () => ({ targetInfo: { targetId: TAB, type: 'page', url: 'about:blank#x' } }), false],
        ['about:blank?x — another address, not the blank page', () => ({ targetInfo: { targetId: TAB, type: 'page', url: 'about:blank?x' } }), false],
        ['about:blankx — not the blank page', () => ({ targetInfo: { targetId: TAB, type: 'page', url: 'about:blankx' } }), false],
        ['commits late', (p, n) => (n < 3 ? ON_PAGE() : BLANK()), true],
        ['no word about the tab', () => ({}), true],
        ['the tab is gone', () => { throw new Error('[CDP_ERROR] Target.getTargetInfo: No target with given id found'); }, true],
        ['the browser does not know the command', () => { throw new Error("[CDP_ERROR] Target.getTargetInfo: 'Target.getTargetInfo' wasn't found"); }, true],
        ['the browser fails', () => { throw new Error('[CDP_ERROR] Target.getTargetInfo: Internal error'); }, false],
        ['no answer', () => new Promise(() => {}), false],
    ];
    for (const [name, onTarget, left] of cases) {
        const r = await scenario({ stuckDriver: false, onTarget });
        const close = r.events.indexOf('closeCreatedTab');
        assert.ok(close >= 0, `${name}: ${r.events.join(' > ')}`);
        assert.equal(noTeardownBefore(r.events, close).length === 0, !left, `${name}: the interception ${left ? 'is ended before the close' : 'is not ended before the close'}: ${r.events.join(' > ')}`);
        assert.equal(/\[LEAVING\] the tab this run opened was left for about:blank/.test(r.lines), left, `${name}: ${r.lines.split('\n').filter((l) => /^\[LEAVING\]/.test(l)).join(' | ')}`);
        if (name === 'commits late') assert.ok(r.targetCalls >= 3, `${r.targetCalls} looks`);
        if (name === 'no answer') assert.ok(r.exitMs < 3000, `a browser that answers nothing about the tab does not hold the hook: it returned at +${r.exitMs} ms`);
        await r.done;
    }
});

test('S2-05: the look of the browser at the tab is what is left of the leave\'s own time, not a second — a driver that was waited for until the clock was out leaves the page its 150 ms, and the look in them is short (a few looks, not the seven that 300 ms make); a browser that answers nothing is given 300 ms, not 1 s', async () => {
    await steady(3, async () => {
        const floor = await scenario({ stuckDriver: true, ctx: { driverStopMs: 9000 }, hang: ['Network.setBypassServiceWorker', 'Network.disable'], onTarget: ON_PAGE });
        assert.ok(floor.targetCalls >= 1 && floor.targetCalls <= 4, `the page that is still there was looked at ${floor.targetCalls} times in the 150 ms it was left (a look of 300 ms makes six or seven)`);
        assert.ok(floor.closedMs !== null && floor.closedMs < 2900, `the close was asked for at +${floor.closedMs} ms`);
    });
    await steady(3, async () => {
        const mute = await scenario({ stuckDriver: true, onTarget: () => new Promise(() => {}) });
        assert.ok(mute.closedMs !== null && mute.closedMs < 2300, `the driver was waited for 1.5 s, the page was left its time, the browser said nothing for 300 ms and no more: the close was asked for at +${mute.closedMs} ms (a look that waits a second is asked for at about 2.6 s)`);
        assert.ok(mute.exitMs < 3000, `the hook returned at +${mute.exitMs} ms`);
        assert.match(mute.lines, /the navigation was started, but the browser still lists the tab at its page/);
    });
});

test('S2-05: the page is given its 150 ms floor to leave when the driver was waited for until the clock was out — and not the 1.5 s of an unbounded leave: Page.navigate never answered, the close is asked for by about 2.85 s (the floor and the steps inside it), not by 3.7 s', async () => {
    await steady(3, async () => {
        const r = await scenario({ stuckDriver: true, ctx: { driverStopMs: 9000 }, hang: ['Page.navigate'], onTarget: ON_PAGE });
        assert.ok(r.closedMs !== null && r.closedMs < 3200, `the close was asked for at +${r.closedMs} ms: ${r.events.join(' > ')}`);
        assert.match(r.lines, /\[LEAVING\] the tab this run opened could NOT be left under the interception \(Page\.navigate did not answer within \d+ ms/);
    });
});

// ---- S2-02 / S2-07: what the lines that say "closed first" say

const NOT_STOPPING = /closing is not stopping: a page whose renderer is busy outlives the close by the browser's unload timeout \(about half a second\), and what it sends in that time is neither stopped nor seen/;
const SCRIPTS_STILL_ON = /; its scripts could be switched off in 0 of 1 places only, so the pagehide \/ unload handlers of the others run as the tab closes, and what they send is not stopped either/;

test('S2-02 / S2-07: the lines that say that the tab is closed FIRST say what that is and is not — closing is not stopping a busy page at once (its renderer outlives the close by the browser\'s unload timeout, about half a second, and what it sends in that time is neither stopped nor seen) — and, when the scripts of the page could not be switched off, that its pagehide / unload handlers run as the tab closes', async () => {
    const line = (text, tag) => text.split('\n').find((l) => l.startsWith(tag)) ?? '';
    // the hook: scripts switched off
    const hook = await scenario({ stuckDriver: false, onTarget: ON_PAGE });
    const hookLine = line(hook.lines, '[INTERRUPTED] the page could not be left');
    assert.match(hookLine, /the tab this run opened is closed FIRST, with the interception still on — ending the interception first would leave a page that cannot be left free to send what it was about to send, unseen — closing is not stopping/, hookLine);
    assert.match(hookLine, NOT_STOPPING);
    assert.doesNotMatch(hookLine, /could be switched off in/, 'the scripts of the page were switched off: nothing is said about handlers');
    // the hook: the scripts could not be switched off (S2-07: close-first lets the handlers out exactly as the old order did)
    const hookOpen = await scenario({ stuckDriver: false, onTarget: ON_PAGE, pageOptions: { scriptsOffError: 'not now' } });
    const openLine = line(hookOpen.lines, '[INTERRUPTED] the page could not be left');
    assert.match(openLine, NOT_STOPPING);
    assert.match(openLine, SCRIPTS_STILL_ON, openLine);
    await hook.done;
    await hookOpen.done;
    // the normal end, scripts off and not
    for (const [scriptsOffError, clause] of [[null, false], ['not now', true]]) {
        const page = miniChrome({ ...TAB_INFO(), scriptsOffError });
        page.transport.closeCreatedTab = async () => { page.conn.close(); return true; };
        const send = page.conn.send.bind(page.conn);
        page.conn.send = (method, params, opts) => (method === 'Target.getTargetInfo' ? Promise.resolve(ON_PAGE()) : send(method, params, opts));
        const f = fakeDriver();
        const file = scriptFile(ACT);
        const lines = [];
        const code = await main(['capture', '--site', 'fxg', ...scriptArgv(file), '--out', `${file}.s202.json`], {
            stdout: { write() {} }, stderr: { write: (x) => lines.push(x) }, env: {}, lockDir: LOCK_DIR, makeTransport: () => page.transport, quietMs: 0, leaveQuietMs: 25, sleep: async () => {}, pageDriver: f.pageDriver,
        });
        const endLine = line(lines.join(''), '[LEAVING] the page is still there');
        assert.equal(code, 0, lines.join(''));
        assert.match(endLine, /the tab this run opened is closed BEFORE the interception is ended — ending it first would leave a page that cannot be left free to send what it was about to send, unseen — closing is not stopping/, endLine);
        assert.match(endLine, NOT_STOPPING);
        assert.equal(SCRIPTS_STILL_ON.test(endLine), clause, `${scriptsOffError}: ${endLine}`);
    }
});

// ---- S2-03: an answer that never comes back does not hold the close

const silentRequest = async (page) => { page.chrome.silent.add('fetch-w1'); page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: { postData: '{"sku":1}' } }); await page.wait(30); };

test('S2-03: a request that was paused and failed and whose answer the browser never confirms does not hold the close of the tab — the wait for answers in the leave was the whole drainMs (3 s) and the close never came in time; it is capped by the leave\'s own deadline: sent by 2.9 s, with a stuck driver, a page that is left or is not, a page that answers nothing at all, and a driver that stops at once', async () => {
    const cases = [
        ['a stuck driver, the page is left', { onTarget: BLANK, afterStart: silentRequest }],
        ['a stuck driver, the page is still there', { onTarget: ON_PAGE, afterStart: silentRequest }],
        ['a stuck driver, the navigation and the commands that end the interception unanswered', { hang: ['Network.setBypassServiceWorker', 'Network.disable', 'Page.navigate'], onTarget: ON_PAGE, afterStart: silentRequest }],
        ['a driver that stops at once, the page is left', { stuckDriver: false, onTarget: BLANK, afterStart: silentRequest }],
    ];
    for (const [name, c] of cases) {
        await steady(3, async () => {
            const r = await scenario(c);
            assert.ok(r.closedMs !== null, `${name}: the tab was NOT closed when the process exited (at +${r.exitMs} ms): ${r.events.join(' > ')}`);
            assert.ok(r.closedMs < 2900, `${name}: the close was asked for at +${r.closedMs} ms (due by 2.7 s): ${r.events.join(' > ')}`);
            assert.ok(r.exitMs <= 4400, `${name}: the hook returned at +${r.exitMs} ms`);
        });
    }
});

test('S2-03: a run without --script keeps settle() in its leave as it was — an answer that never comes back is waited for drainMs, not for what is left of the leave\'s own time: the cap of that wait belongs to a script run', async () => {
    const page = miniChrome(TAB_INFO());
    const at = {};
    page.hooks.afterProcessed = (method, params) => {
        if (method === 'Page.navigate' && at.navigate === undefined) at.navigate = Date.now();
        if (method === 'Fetch.enable' && params.patterns?.length === 0 && at.narrow === undefined) at.narrow = Date.now();
    };
    page.transport.closeCreatedTab = async () => { page.conn.close(); return true; };
    const lines = [];
    const out = `${scriptFile('{}')}.q03.json`;
    const code = await main(['capture', '--site', 'fxg', '--url', '/a/b', '--block-writes', '--seconds', '60', '--arm-after', '10', '--out', out], {
        stdout: { write() {} }, stderr: { write: (x) => lines.push(x) }, env: {}, lockDir: LOCK_DIR, makeTransport: () => page.transport, quietMs: 0, leaveQuietMs: 25, leaveMs: 300, drainMs: 700,
        sleep: async (ms) => {
            if (ms !== 50_000) return;
            page.chrome.silent.add('fetch-w1');
            page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: { postData: '{"sku":1}' } });
            await page.wait(30);
        },
    });
    assert.ok(code === 0 || code === 1, `${code}: ${lines.join('')}`);
    assert.ok(at.navigate !== undefined && at.narrow !== undefined, 'the page was told to leave and the interception was narrowed');
    assert.ok(at.narrow - at.navigate >= 550, `the narrowing came ${at.narrow - at.navigate} ms after the navigation: the answer that never came back was waited for drainMs (700 ms), not for what was left of the leave's 300 ms`);
    assert.match(lines.join(''), /\[RELEASED\] 1 intercepted request\(s\) could not be failed/);
});

// ---- S2-04: the failure path closes first too

test('S2-04: a run that FAILS after it armed, on a page that could not be left, closes the tab first as the normal end and the hook do — nothing that ends the interception comes before the close: Page.navigate, then the close; a page that was left is ended and then closed, as it was', async () => {
    const fails = async ({ left, withScript = true, hang = [] }) => {
        const page = miniChrome({ ...TAB_INFO(), hang });
        const events = [];
        let closing = null;
        page.transport.closeCreatedTab = () => (closing ??= (async () => { events.push('closeCreatedTab'); page.conn.close(); return true; })());
        page.hooks.afterProcessed = (method, params) => { if (['Fetch.disable', 'Network.disable', 'Page.navigate'].includes(method)) events.push(`cmd:${method}`); if (method === 'Fetch.enable' && params.patterns?.length === 0) events.push('cmd:narrow'); };
        const send = page.conn.send.bind(page.conn);
        page.conn.send = (method, params, opts) => (method === 'Target.getTargetInfo' ? Promise.resolve(left ? BLANK() : ON_PAGE()) : send(method, params, opts));
        const f = fakeDriver();
        const file = scriptFile(ACT);
        const out = `${file}.s204.json`;
        const lines = [];
        let calls = 0;
        const argv = withScript ? scriptArgv(file) : ['--url', '/a/b', '--block-writes', '--seconds', '60', '--arm-after', '10'];
        const code = await main(['capture', '--site', 'fxg', ...argv, '--out', out], {
            stdout: { write() {} }, stderr: { write: (x) => lines.push(x) }, env: {}, lockDir: LOCK_DIR, makeTransport: () => page.transport, quietMs: 0, leaveQuietMs: 25, leaveMs: 300,
            sleep: async () => { calls += 1; if (calls === 2) throw new Error('the timer broke'); }, ...(withScript ? { pageDriver: f.pageDriver } : {}),
        });
        // (what was ever SENT to the browser, also what a closed connection refused: the model records a command before it says that the connection is closed)
        const ends = page.sent.filter((c) => c.method === 'Network.disable' || c.method === 'Fetch.disable' || (c.method === 'Fetch.enable' && c.params.patterns?.length === 0)).map((c) => c.method);
        return { code, events, ends, text: lines.join(''), record: JSON.parse(fs.readFileSync(out, 'utf8')) };
    };
    const still = await fails({ left: false });
    assert.equal(still.code, 1, still.text);
    assert.deepEqual(still.events, ['cmd:Page.navigate', 'closeCreatedTab'], 'the page was told to leave, was found still there, and the tab was closed — no narrowing, no Network.disable, no Fetch.disable before that');
    assert.deepEqual(still.ends, [], 'and not one of them was even attempted over the connection of the tab that was closed');
    assert.match(still.text, /\[LEAVING\] the page is still there \(the navigation was started, but the browser still lists the tab at its page: [^)]*\): the tab this run opened is closed BEFORE the interception is ended/);
    assert.doesNotMatch(still.text, /\[CONNECTION_LOST\]/, 'the tab the run closed itself is no lost connection');
    assert.equal(still.record.failed, 'the timer broke', 'the file is the failed one');
    assert.equal(still.record.blockWrites.leftPage.navigated, false);
    assert.equal(still.record.blockWrites.connectionLost, false);
    assert.equal(still.record.blockWrites.complete, false);
    const gone = await fails({ left: true });
    assert.equal(gone.code, 1, gone.text);
    assert.deepEqual(gone.events, ['cmd:Page.navigate', 'cmd:narrow', 'cmd:Network.disable', 'cmd:Fetch.disable', 'closeCreatedTab'], 'a page that was left: the interception is ended, and the tab is closed last, as it was');
    // a run without --script, whose page cannot be left, fails as it always did: the interception ends first
    const plain = await fails({ left: false, withScript: false, hang: ['Page.navigate'] });
    assert.equal(plain.code, 1, plain.text);
    assert.deepEqual(plain.events, ['cmd:Page.navigate', 'cmd:narrow', 'cmd:Network.disable', 'cmd:Fetch.disable', 'closeCreatedTab'], plain.events.join(' > '));
    assert.doesNotMatch(plain.text, /BEFORE the interception is ended/);
});

// ---- F-03: a run without --script adds no await to the hook

test('F-03: the interrupt hook of a run without --script waits for nothing that a script has — called twice at once, the first call goes on to its first command to the browser before the second call says a word, as it did before the page driver was wired in (a call that awaits the driver\'s stop yields a turn and reorders the two)', async () => {
    const timeline = [];
    const page = miniChrome({ tab: { targetId: TAB, href: URL_('/a/b') } });
    page.hooks.afterProcessed = (method) => { if (method === 'Emulation.setScriptExecutionDisabled') timeline.push('cmd:scriptsOff'); };
    const lines = [];
    let done;
    const out = `${scriptFile('{}')}.f03.json`;
    const code = await main(['capture', '--site', 'fxg', '--url', '/a/b', '--block-writes', '--seconds', '60', '--arm-after', '10', '--out', out], {
        stdout: { write() {} }, env: {}, lockDir: LOCK_DIR, makeTransport: () => page.transport, quietMs: 0, leaveQuietMs: 25,
        stderr: { write: (x) => { lines.push(x); const m = /^\[INTERRUPTED\] (saving what was recorded)/.exec(x); if (m) timeline.push('note:saving'); } },
        onInterrupt: (fn) => { done = fn; return () => {}; },
        sleep: async (ms) => { if (ms === 50_000) { const a = done(); const b = done(); await Promise.all([a, b]); } },
    });
    assert.ok(code === 0 || code === 1, String(code));
    const first = timeline.indexOf('cmd:scriptsOff');
    const second = timeline.lastIndexOf('note:saving');
    assert.deepEqual(timeline.slice(0, 3), ['note:saving', 'cmd:scriptsOff', 'note:saving'], `the first call sends its first command to the browser before the second one says that it is saving: ${timeline.join(' > ')}`);
    assert.ok(first >= 0 && second > first);
});

test('SW-02: at the normal end a page that was not left is closed FIRST too, before one command that ends the interception — [LEAVING] says that it could not be left and that the tab is closed before the interception is ended, the tab that went with the run is no lost connection, and the record says that the page was not left (complete: false)', async () => {
    const page = miniChrome(TAB_INFO());
    const events = [];
    let closing = null;
    page.transport.closeCreatedTab = () => (closing ??= (async () => { events.push('closeCreatedTab'); page.conn.close(); return true; })());
    page.hooks.afterProcessed = (method, params) => { if (method === 'Fetch.disable' || method === 'Network.disable') events.push(`cmd:${method}`); if (method === 'Fetch.enable' && params.patterns?.length === 0) events.push('cmd:narrow'); };
    const send = page.conn.send.bind(page.conn);
    page.conn.send = (method, params, opts) => (method === 'Target.getTargetInfo' ? Promise.resolve(ON_PAGE()) : send(method, params, opts));
    const f = fakeDriver();
    const file = scriptFile(ACT);
    const out = `${file}.end.json`;
    const lines = [];
    const code = await main(['capture', '--site', 'fxg', ...scriptArgv(file), '--out', out], {
        stdout: { write() {} }, stderr: { write: (s) => lines.push(s) }, env: {}, lockDir: LOCK_DIR, makeTransport: () => page.transport, quietMs: 0, leaveQuietMs: 25, sleep: async () => {}, pageDriver: f.pageDriver,
    });
    const text = lines.join('');
    assert.equal(code, 0, text);
    assert.match(text, /\[LEAVING\] the tab this run opened could NOT be left under the interception \(the navigation was started, but the browser still lists the tab/);
    assert.match(text, /\[LEAVING\] the page is still there \(the navigation was started, but the browser still lists the tab at its page: [^)]*\): the tab this run opened is closed BEFORE the interception is ended/);
    assert.deepEqual(events, ['closeCreatedTab'], 'the tab was closed, and nothing that ends the interception was sent (the narrowing, Network.disable, Fetch.disable)');
    assert.doesNotMatch(text, /\[CONNECTION_LOST\]/, 'the tab that went with the run is no lost connection');
    const rec = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(rec.blockWrites.leftPage.navigated, false);
    assert.equal(rec.blockWrites.connectionLost, false);
    assert.equal(rec.blockWrites.complete, false);
    assert.ok(rec.blockWrites.notCovered.some((n) => /^the tab this run opened was closed without having been left under the interception/.test(n)), rec.blockWrites.notCovered.join(' | '));
    assert.ok(rec.blockWrites.notCovered.every((n) => !/connection to the tab was lost/.test(n)));
});

test('SW-02: a tab whose id the run does not know (a stand-in without one) cannot be asked about: the browser is not asked, and the page counts as left as before — [LEAVING] says "left", the record says navigated', async () => {
    const page = miniChrome(); // (no tab: the transport says nothing about its target id)
    const send = page.conn.send.bind(page.conn);
    let asked = 0;
    page.conn.send = (method, params, opts) => { if (method === 'Target.getTargetInfo') asked += 1; return send(method, params, opts); };
    const f = fakeDriver();
    const file = scriptFile(ACT);
    const out = `${file}.no-id.json`;
    const lines = [];
    const code = await main(['capture', '--site', 'fxg', ...scriptArgv(file), '--out', out], {
        stdout: { write() {} }, stderr: { write: (s) => lines.push(s) }, env: {}, lockDir: LOCK_DIR, makeTransport: () => page.transport, quietMs: 0, leaveQuietMs: 25, sleep: async () => {}, pageDriver: f.pageDriver,
    });
    assert.equal(code, 0, lines.join(''));
    assert.equal(asked, 0);
    assert.match(lines.join(''), /\[LEAVING\] the tab this run opened was left for about:blank while the interception was still on/);
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).blockWrites.leftPage.navigated, true);
});

test('SW-02: a run without --script whose page cannot be left is as it was at its normal end too — the interception is ended (the narrowing, Network.disable, Fetch.disable), and only then is the tab closed; nothing asks the browser where the tab is', async () => {
    const page = miniChrome({ ...TAB_INFO(), hang: ['Page.navigate'] });
    const events = [];
    let closing = null;
    page.transport.closeCreatedTab = () => (closing ??= (async () => { events.push('closeCreatedTab'); page.conn.close(); return true; })());
    page.hooks.afterProcessed = (method, params) => { if (method === 'Fetch.disable' || method === 'Network.disable' || method === 'Target.getTargetInfo') events.push(`cmd:${method}`); if (method === 'Fetch.enable' && params.patterns?.length === 0) events.push('cmd:narrow'); };
    const lines = [];
    const code = await main(['capture', '--site', 'fxg', '--url', '/a/b', '--block-writes', '--seconds', '60', '--arm-after', '10', '--out', `${scriptFile('{}')}.plain-end.json`], {
        stdout: { write() {} }, stderr: { write: (s) => lines.push(s) }, env: {}, lockDir: LOCK_DIR, makeTransport: () => page.transport, quietMs: 0, leaveQuietMs: 25, leaveMs: 300, sleep: async () => {},
    });
    const text = lines.join('');
    assert.equal(code, 0, text);
    assert.deepEqual(events, ['cmd:narrow', 'cmd:Network.disable', 'cmd:Fetch.disable', 'closeCreatedTab'], events.join(' > '));
    assert.match(text, /\[LEAVING\] the tab this run opened could NOT be left under the interception \(Page\.navigate did not answer within/);
    assert.doesNotMatch(text, /BEFORE the interception is ended|CONNECTION_LOST/);
});

test('SW-02: a tab that could not be closed first at the normal end is said — still open, the connection to it dropped — and the run goes on to its end', async () => {
    const page = miniChrome(TAB_INFO());
    page.transport.closeCreatedTab = async () => { page.conn.close(); return false; };
    const send = page.conn.send.bind(page.conn);
    page.conn.send = (method, params, opts) => (method === 'Target.getTargetInfo' ? Promise.resolve(ON_PAGE()) : send(method, params, opts));
    const f = fakeDriver();
    const file = scriptFile(ACT);
    const lines = [];
    const code = await main(['capture', '--site', 'fxg', ...scriptArgv(file), '--out', `${file}.stuck-tab.json`], {
        stdout: { write() {} }, stderr: { write: (s) => lines.push(s) }, env: {}, lockDir: LOCK_DIR, makeTransport: () => page.transport, quietMs: 0, leaveQuietMs: 25, sleep: async () => {}, pageDriver: f.pageDriver,
    });
    const text = lines.join('');
    assert.match(text, /\[LEAVING\] the tab this run opened could NOT be closed \(said above\): it is STILL OPEN and the connection to it is dropped — the interception ends with the connection/);
    assert.match(text, /\[CONNECTION_LOST\]/, 'the connection is gone, and a tab that is still open is a tab nobody protects: said as it always was');
    assert.equal(code, 1, 'unsafe: the connection was lost');
});

test('SW-02: a request that was paused and whose failing the browser never confirmed is not called answered when the tab is closed first — the second save says so, and [RELEASED] names it', async () => {
    const r = await scenario({
        stuckDriver: false, onTarget: ON_PAGE,
        afterStart: async (page) => { page.chrome.silent.add('fetch-w1'); page.pageSends('w1', 'POST', URL_('/stock/update'), { extra: { postData: '{"sku":1}' } }); await page.wait(30); },
    });
    assert.match(r.lines, /\[RELEASED\] 1 intercepted request\(s\) could not be confirmed failed when the run was interrupted and may have reached the platform \(see blockWrites\.notFailed\)/);
    assert.match(r.lines, /wrote \S+ \(interrupted, 1 intercepted request\(s\) NOT confirmed answered\)/);
    assert.ok(r.events.indexOf('closeCreatedTab') >= 0 && noTeardownBefore(r.events, r.events.indexOf('closeCreatedTab')).length === 0);
    await r.done;
});

test('SW-02: a page that could not be told to leave at all (Page.navigate is never answered) is closed first as well, and the reason [LEAVING] and the record give is the browser\'s, not the one for a navigation that did not commit', async () => {
    const r = await scenario({ stuckDriver: false, hang: ['Page.navigate'], onTarget: ON_PAGE, ctx: { leaveMs: 1500 } });
    const close = r.events.indexOf('closeCreatedTab');
    assert.ok(close >= 0 && noTeardownBefore(r.events, close).length === 0, r.events.join(' > '));
    assert.match(r.lines, /\[LEAVING\] the tab this run opened could NOT be left under the interception \(Page\.navigate did not answer within \d+ ms \(a prompt for leaving the page may be open\)\)/);
    assert.doesNotMatch(r.lines, /the browser still lists the tab at its page/);
    assert.equal(r.targetCalls, 0, 'the browser is not asked where the tab is when the navigation never started');
    await r.done;
});

test('SW-02: runInterruptHooks waits for a hook that never returns exactly HOOK_MS (4 s) by default — the budget the clock of capture\'s hook is counted against (timers are the test\'s here)', async (t) => {
    const stuck = onInterrupt(() => new Promise(() => {}));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
        let over = false;
        const run = runInterruptHooks().then(() => { over = true; });
        t.mock.timers.tick(HOOK_MS - 1);
        await new Promise((resolve) => setImmediate(resolve)); // (not `delay`: that is a timer, and the timers are the test's)
        assert.equal(over, false, 'not before');
        t.mock.timers.tick(1);
        await run;
        assert.equal(over, true, 'at the 4 s');
    } finally { stuck(); t.mock.timers.reset(); }
});

// ---- a run without --script is as it was

test('SW-02: a run without --script keeps the waits it had — the hook sends no Target.getTargetInfo, takes the full 0.7 + 2.5 s when the page answers nothing (the tab is closed at about 3.2 s, as it was: not at the 2.7 s of a script run), and names the page as left as soon as Page.navigate is answered', async () => {
    await steady(3, async () => {
        const r = await scenario({ withScript: false, hang: ['Emulation.setScriptExecutionDisabled', 'Network.setBypassServiceWorker', 'Network.disable'], onTarget: ON_PAGE });
        assert.equal(r.targetCalls, 0, 'nobody asks the browser where the tab is');
        assert.ok(r.closedMs !== null && r.closedMs >= 3000 && r.closedMs < 3900, `the tab was closed at +${r.closedMs} ms: ${r.events.join(' > ')}`);
        assert.match(r.lines, /\[LEAVING\] the tab this run opened was left for about:blank while the interception was still on/, 'as before: Page.navigate answered is "left"');
        assert.doesNotMatch(r.lines, /closed FIRST/);
    });
});

test('SW-02: a run without --script whose page cannot be left (Page.navigate is never answered) is as it was — the interception is ended, and only then is the tab closed: closing first belongs to a script run', async () => {
    const r = await scenario({ withScript: false, hang: ['Page.navigate'], ctx: { leaveMs: 300 } });
    const at = (e) => r.events.indexOf(e);
    assert.ok(at('cmd:narrow') >= 0 && at('cmd:narrow') < at('cmd:Network.disable') && at('cmd:Network.disable') < at('cmd:Fetch.disable') && at('cmd:Fetch.disable') < at('closeCreatedTab'), r.events.join(' > '));
    assert.match(r.lines, /\[LEAVING\] the tab this run opened could NOT be left under the interception \(Page\.navigate did not answer within \d+ ms/);
    assert.doesNotMatch(r.lines, /closed FIRST/);
    assert.match(r.lines, /\[INTERRUPTED\] the interception is off: this tab is no longer protected/);
    await r.done;
});

test('SW-02: an interrupt that comes when the page and the driver are fine closes nothing early and sends the same commands in the same order whatever the clock says (a script run and a run without one end the interception before they close the tab)', async () => {
    const a = await scenario({ stuckDriver: false, onTarget: BLANK });
    const b = await scenario({ withScript: false, onTarget: BLANK });
    const order = (events) => events.filter((e) => ['cmd:narrow', 'cmd:Network.disable', 'cmd:Fetch.disable', 'closeCreatedTab'].includes(e));
    assert.deepEqual(order(a.events), ['cmd:narrow', 'cmd:Network.disable', 'cmd:Fetch.disable', 'closeCreatedTab']);
    assert.deepEqual(order(b.events), order(a.events));
    await a.done;
    await b.done;
});
