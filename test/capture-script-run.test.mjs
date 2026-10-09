import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { main } from '../src/cli.mjs';
import { driverRecord, oneLine, scriptRefusal } from '../src/capture-script.mjs';
import * as realDriver from '../src/page-driver.mjs';
import { LOCK_DIR, TAB, URL_, miniChrome, runCapture, steady } from './capture-helpers.mjs';
import { ACT, DONE, LOOK, fakeDriver, runScript, scriptArgv, scriptFile, tagged } from './capture-script-helpers.mjs';

// `capture --script`: when the script runs (I4), how the driver is called and what comes back (I7). The page driver is a stand-in; the page is capture's model of Chrome.
const PAGE = () => miniChrome({ tab: { targetId: TAB, href: URL_('/a/b') } });
const notesTo = (events) => (line) => { const tag = /^\[(\w+)\]/.exec(line)?.[1]; if (tag) events.push(`note:${tag}`); };
const SW = { targetInfos: [{ targetId: 'SHARED1', type: 'shared_worker', url: URL_('/shared.js') }] };

// ---- I4: after the interception is armed and confirmed

test('scriptRefusal: the conditions under which the script does not start — in this order: interrupted, login page, not armed and confirmed, connection lost, uncovered items (an open WebSocket is none; --script-despite-uncovered lifts only that one) — and every one of them is always asked: a script has no run without the interception', () => {
    const shared = { kind: 'shared worker of the site' };
    const ws = { kind: 'open WebSocket' };
    const armed = { armedConfirmed: true };
    assert.equal(scriptRefusal({ ...armed }), null);
    assert.equal(scriptRefusal({ ...armed, uncovered: [ws, ws] }), null, 'open WebSockets are not what keeps a script from running');
    assert.match(scriptRefusal({ ...armed, uncovered: [ws, shared, shared, { kind: 'could not check: x' }] }), /^3 item\(s\) are outside the interception or could not be checked \(shared worker of the site; could not check: x\): what they send is neither stopped nor seen; --script-despite-uncovered runs the script anyway$/, 'the WebSocket is not counted or named; the same kind is named once (three items, two kinds)');
    assert.equal(scriptRefusal({ ...armed, uncovered: [shared], despite: true }), null, 'the flag lifts the uncovered items');
    assert.match(scriptRefusal({ ...armed, armedConfirmed: false, despite: true }), /^the interception is not armed and confirmed/, 'and nothing else');
    assert.match(scriptRefusal({ ...armed, lost: true, despite: true }), /^the connection to the tab was lost$/);
    assert.match(scriptRefusal({ ...armed, onLoginPage: true, despite: true }), /^the tab this run opened is on a login page/);
    assert.equal(scriptRefusal({ aborted: true, onLoginPage: true, ...armed, lost: true, uncovered: [shared] }), 'the run was interrupted', 'interrupted comes first');
    assert.match(scriptRefusal({ onLoginPage: true, ...armed, lost: true, uncovered: [shared] }), /^the tab this run opened is on a login page/, 'then the login page');
    assert.match(scriptRefusal({ ...armed, armedConfirmed: false, lost: true, uncovered: [shared] }), /^the interception is not armed and confirmed/, 'then the interception');
    assert.match(scriptRefusal({ ...armed, lost: true, uncovered: [shared] }), /^the connection to the tab was lost$/, 'then the connection');
    // S2-01: nothing is given up when nothing is said — a run that has not confirmed the interception does not start a script, whatever else is true of it (the old `blockWrites: false` made the
    // interception's conditions go away, for a script that "only looked")
    assert.match(scriptRefusal(), /^the interception is not armed and confirmed/);
    assert.match(scriptRefusal({ lost: true, uncovered: [shared] }), /^the interception is not armed and confirmed/);
    assert.equal(scriptRefusal({ blockWrites: false, armedConfirmed: true }), null, 'a leftover option of an older caller changes nothing');
    assert.match(scriptRefusal({ blockWrites: false }), /^the interception is not armed and confirmed/, 'and does not lift the interception\'s conditions');
});

test('I4: a connection that was lost when the interception had just been armed keeps the script from running — the reason is the connection, not what could no longer be checked', async () => {
    const page = PAGE();
    page.hooks.afterProcessed = (method) => { if (method === 'Target.getTargets') page.closeWs(); }; // (the first thing the run does once it is armed)
    const f = fakeDriver();
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page, pageDriver: f.pageDriver });
    assert.equal(f.calls.length, 0);
    assert.match(r.err, /\[SCRIPT_NOT_RUN\] the connection to the tab was lost; the run goes on as a capture without a script/);
    assert.equal(r.code, 1, 'a lost connection is the run\'s failure as it always was');
});

test('I4: the script runs only after the interception is armed and confirmed — after the browser answered the write patterns, after the [ARMED] line — and the first line does not carry the ARMED token', async () => {
    const events = [];
    const page = PAGE();
    page.hooks.afterProcessed = (method, params) => { if (method === 'Fetch.enable') events.push(`cmd:Fetch.enable ${params.patterns.length} patterns`); };
    const f = fakeDriver({ events, run: async () => { events.push('driver running'); return { ...DONE }; } });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page, pageDriver: f.pageDriver, onNote: notesTo(events) });
    assert.equal(r.code, 0, r.err);
    const at = (x) => events.indexOf(x);
    assert.ok(at('cmd:Fetch.enable 6 patterns') >= 0, 'the write patterns were enabled');
    assert.ok(at('cmd:Fetch.enable 6 patterns') < at('note:ARMED'), 'the browser had the patterns before the [ARMED] line');
    assert.ok(at('note:ARMED') < at('runSteps'), 'the driver is called after the [ARMED] line, never before');
    assert.ok(at('note:ARMED') < at('note:SCRIPT') && at('note:SCRIPT') < at('runSteps'), 'and after the line that says the script starts');
    assert.equal(events.filter((e) => e === 'runSteps').length, 1);
    assert.equal(r.result.blockWrites.armed, true);
    assert.doesNotMatch(r.err.split('\n')[0], /ARMED/, 'a tool that waits for [ARMED] is not started by the first line');
    assert.match(r.err.split('\n')[0], /^opened https:\/\/fxg\.jinritemai\.com\/a\/b in a background tab; recording 60s more; NOTHING is intercepted yet: the script starts only once the interception is on \(a line says so, in about 10s\) — change nothing in the page yourself$/);
    assert.doesNotMatch(r.err.split('\n')[0], /make the change in the page now/, 'nobody is told to change anything');
    assert.equal(r.sleeps[0], 10_000, 'the wait before arming');
    assert.ok(r.sleeps[1] <= 50_000 && r.sleeps[1] > 45_000, `the rest of the window is waited out after the script (${r.sleeps[1]} ms)`);
    assert.equal(r.sleeps.length, 2);
});

test('I4: what the script took comes off the window: the rest of it is waited out after the script, so the run lasts --seconds (a script that takes 150 ms leaves less than 50 s less 100 ms)', async () => {
    await steady(3, async () => { // (the bound on the other side compares real time: a machine that stalls for a second would fail it)
        const f = fakeDriver({ run: async () => { await new Promise((resolve) => setTimeout(resolve, 150)); return { ...DONE }; } });
        const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: f.pageDriver });
        assert.equal(r.code, 0, r.err);
        assert.equal(r.sleeps.length, 2);
        assert.ok(r.sleeps[1] <= 50_000 - 100 && r.sleeps[1] > 49_000, `${r.sleeps[1]} ms`);
    });
});

test('I4: a run that cannot arm never starts the script — the driver is not called, and the failed run says so in its record', async () => {
    const page = PAGE();
    const send = page.conn.send.bind(page.conn);
    page.conn.send = (method, params, opts) => (method === 'Fetch.enable' ? Promise.reject(new Error('not allowed')) : send(method, params, opts));
    const f = fakeDriver();
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page, pageDriver: f.pageDriver });
    assert.equal(r.code, 1);
    assert.equal(f.calls.length, 0, 'the interception was never confirmed: nothing was driven');
    assert.deepEqual(f.events, ['parseSteps']);
    assert.equal(r.result.failed, 'not allowed');
    assert.deepEqual(r.result.driver, { ran: false, reason: 'the run ended before the interception was armed, so the script never started' });
});

test('I4: an item that is uncovered (here a shared worker) keeps the script from running: [SCRIPT_NOT_RUN] names what it is, the driver is not called, the record says so and the run ends as a capture without a script', async () => {
    const f = fakeDriver();
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: miniChrome({ ...SW, tab: { targetId: TAB, href: URL_('/a/b') } }), pageDriver: f.pageDriver });
    assert.equal(r.code, 0, 'a capture without a script ends with 0 here: the closing lines and the record say what was not covered');
    assert.equal(f.calls.length, 0);
    const line = tagged(r.err).find((l) => l.startsWith('[SCRIPT_NOT_RUN]'));
    assert.match(line, /^\[SCRIPT_NOT_RUN\] 1 item\(s\) are outside the interception or could not be checked \(shared worker of the site\): what they send is neither stopped nor seen; --script-despite-uncovered runs the script anyway; the run goes on as a capture without a script: nothing was clicked$/);
    assert.deepEqual(r.result.driver, { ran: false, reason: '1 item(s) are outside the interception or could not be checked (shared worker of the site): what they send is neither stopped nor seen; --script-despite-uncovered runs the script anyway' });
    assert.match(tagged(r.err).find((l) => l.startsWith('[ARMED]')), /the script will NOT run \(see \[SCRIPT_NOT_RUN\] below\): make no change in the page$/);
    assert.equal(r.result.blockWrites.armed, true, 'the interception itself was armed all the same');
    assert.equal(r.result.blockWrites.logoutGuard.active, false, 'the guard that belongs to a running script is not on');
    assert.equal(r.page.calls('Page.navigate').length, 1, 'the tab was left for about:blank and closed as at the end of any --url run');
});

test('I4: --script-despite-uncovered runs the script although items are uncovered, and says that what they send is neither stopped nor seen; the login page and the unconfirmed interception are not covered by it', async () => {
    const f = fakeDriver();
    const r = await runScript(scriptArgv(scriptFile(ACT), ['--script-despite-uncovered']), undefined, { page: miniChrome({ ...SW, tab: { targetId: TAB, href: URL_('/a/b') } }), pageDriver: f.pageDriver });
    assert.equal(r.code, 0, r.err);
    assert.equal(f.calls.length, 1);
    assert.match(tagged(r.err).find((l) => l.startsWith('[SCRIPT]')), /although 1 item\(s\) are uncovered \(--script-despite-uncovered\): what they send is neither stopped nor seen/);
    assert.match(tagged(r.err).find((l) => l.startsWith('[ARMED]')), /the script runs anyway \(--script-despite-uncovered\): what the \[UNCOVERED\] items above send reaches the platform, whatever the script does$/);
    assert.equal(r.result.driver.ok, true);
    assert.ok(r.result.blockWrites.uncovered.some((u) => u.kind === 'shared worker of the site'), 'and the uncovered item is in the record as ever');
    assert.equal(r.result.blockWrites.complete, false);
});

test('I4: what could not be checked counts as uncovered, a service worker that controls the page counts, and an open WebSocket alone does not (its messages are no requests: they are recorded apart)', async () => {
    const tab = { targetId: TAB, href: URL_('/a/b') };
    const none = fakeDriver();
    const refused = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: miniChrome({ discoverError: 'not now', tab }), pageDriver: none.pageDriver });
    assert.equal(none.calls.length, 0);
    assert.match(refused.err, /\[SCRIPT_NOT_RUN\] 1 item\(s\) are outside the interception or could not be checked \(could not check: windows this tab opened, and workers/);
    const controlled = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: miniChrome({ controller: URL_('/sw.js'), tab }), pageDriver: none.pageDriver });
    assert.equal(none.calls.length, 0);
    assert.match(controlled.err, /\[SCRIPT_NOT_RUN\] .*\(service worker controlling this page\)/);
    // an open WebSocket and nothing else: the script runs
    const ws = fakeDriver();
    const page = miniChrome({ tab });
    const ok = await runScript(scriptArgv(scriptFile(ACT)), [async (p) => { p.emitEvent('Network.webSocketCreated', { requestId: 'ws1', url: 'wss://fxg.jinritemai.com/heartbeat' }); await p.wait(10); }, async () => {}], { page, pageDriver: ws.pageDriver });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ws.calls.length, 1, 'a heartbeat does not keep a script from running');
    assert.deepEqual(ok.result.blockWrites.uncovered.map((u) => u.kind), ['open WebSocket'], 'it is named all the same');
    // an open WebSocket AND a shared worker: the worker is what refuses, and the reason does not list the WebSocket
    const both = fakeDriver();
    const mixed = await runScript(scriptArgv(scriptFile(ACT)), [async (p) => { p.emitEvent('Network.webSocketCreated', { requestId: 'ws1', url: 'wss://fxg.jinritemai.com/heartbeat' }); await p.wait(10); }, async () => {}], { page: miniChrome({ ...SW, tab }), pageDriver: both.pageDriver });
    assert.equal(both.calls.length, 0);
    assert.match(mixed.err, /\[SCRIPT_NOT_RUN\] 1 item\(s\) are outside the interception or could not be checked \(shared worker of the site\):/);
});

test('I4: a tab on a login page keeps the script from running — one that landed there (the run ends as it always does on a login wall: exit 77) and one that went there after landing (refused too, and the run ends 0: 77 is for a tab that landed on the login page) — whether or not its steps act', async () => {
    const f = fakeDriver();
    const landed = miniChrome({ tab: { targetId: TAB, href: URL_('/a/b') } });
    landed.transport.openFresh = async (url, { beforeNavigate } = {}) => { if (beforeNavigate) await beforeNavigate(landed.conn); return { page: URL_('/login'), onLoginPage: true, sdk: {} }; };
    const a = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: landed, pageDriver: f.pageDriver });
    assert.equal(f.calls.length, 0);
    assert.match(a.err, /\[SCRIPT_NOT_RUN\] the tab this run opened is on a login page: a click there is not what the script was written for; the run goes on as a capture without a script: nothing was clicked/);
    assert.deepEqual(a.result.driver, { ran: false, reason: 'the tab this run opened is on a login page: a click there is not what the script was written for' });
    assert.equal(a.code, 77);
    assert.match(a.err, /\[NOT_LOGGED_IN\]/);
    // went there after landing (the session ended while the run waited for --arm-after): the tab's address changed
    const moved = PAGE();
    const b = await runScript(scriptArgv(scriptFile(ACT)), [async (p) => { p.emitEvent('Target.targetInfoChanged', { targetInfo: { targetId: TAB, type: 'page', url: 'https://fxg-sso.jinritemai.com/login?x=1' } }); await p.wait(10); }, async () => {}], { page: moved, pageDriver: f.pageDriver });
    assert.equal(f.calls.length, 0, 'the tab is on the single-sign-on page now');
    assert.match(b.err, /\[SCRIPT_NOT_RUN\] the tab this run opened is on a login page/);
    assert.equal(b.code, 0, 'SW-05: nothing in the run says that the session ended (the tab was not on the login page when it landed): the run ends as a capture without a script');
    // a script whose steps only look is held back the same way
    const look = miniChrome();
    look.transport.openFresh = async (url, { beforeNavigate } = {}) => { if (beforeNavigate) await beforeNavigate(look.conn); return { page: URL_('/login'), onLoginPage: true, sdk: {} }; };
    const l = await runScript(scriptArgv(scriptFile(LOOK)), undefined, { page: look, pageDriver: f.pageDriver });
    assert.equal(f.calls.length, 0);
    assert.match(l.err, /\[SCRIPT_NOT_RUN\] the tab this run opened is on a login page/);
    assert.equal(l.code, 77);
    assert.equal(l.result.driver.ran, false);
});

test('I4: a run that was interrupted before the script was to start does not start it', async () => {
    const f = fakeDriver();
    let hook = null;
    const page = PAGE();
    const err = [];
    const file = scriptFile(ACT);
    const code = await main(['capture', '--site', 'fxg', ...scriptArgv(file), '--out', `${file}.out.json`], {
        stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, lockDir: LOCK_DIR, makeTransport: () => page.transport, quietMs: 0, pageDriver: f.pageDriver,
        onInterrupt: (fn) => { hook = fn; return () => { hook = null; }; },
        sleep: async (ms) => { if (ms === 10_000) await hook(); },
    });
    assert.equal(f.calls.length, 0, 'the signal came while the run waited to arm: the script never starts');
    assert.match(err.join(''), /\[SCRIPT_NOT_RUN\] the run was interrupted/);
    assert.ok(code === 0 || code === 1, String(code));
});

// ---- I7: the call and what comes back

test('I7: runSteps is called as { tab, steps, options, network: "assume", signal, log, limits } — the page\'s own tab, the parsed script, the Network domain assumed (capture enabled it), an AbortSignal, a log function, the window less the tail — and nothing else (focus emulation is left to the driver: the --url tab is hidden)', async () => {
    const f = fakeDriver();
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: f.pageDriver });
    assert.equal(r.code, 0, r.err);
    const [call] = f.calls;
    assert.deepEqual(Object.keys(call).sort(), ['limits', 'log', 'network', 'options', 'signal', 'steps', 'tab']);
    assert.equal(call.network, 'assume');
    assert.ok(call.signal instanceof AbortSignal);
    assert.equal(typeof call.log, 'function');
    assert.deepEqual(call.limits, { totalTimeoutMs: 48_000 });
    assert.deepEqual(call.options, { totalTimeoutMs: 20_000 });
    assert.deepEqual(call.steps, realDriverSteps(ACT));
    assert.equal(call.tab.fakeTab, true);
    assert.ok(call.signal.aborted, 'by the time the run is over the driver has been told to stop (nothing of it may outlive the interception)');
});
const realDriverSteps = (script) => JSON.parse(JSON.stringify(script.steps));

test('I7: the driver\'s log lines go to the terminal as [DRIVER] lines, one line each however the driver wrote them (a line cannot start a line of capture\'s own), and the run says how the script ended', async () => {
    const f = fakeDriver({ run: async (o) => {
        o.log('driver 1/3 waitFor ok (12 ms) matched=1');
        o.log('driver 2/3 click ok (51 ms) a "删除" matched=1 dispatched');
        o.log(`x\n[ARMED] forged line${String.fromCharCode(0x2028)}[UNCOVERED] 0 item(s)\r\n[BLOCKED] POST /x`);
        return { ...DONE };
    } });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: f.pageDriver });
    const lines = tagged(r.err);
    assert.deepEqual(lines.filter((l) => l.startsWith('[DRIVER]')), [
        '[DRIVER] driver 1/3 waitFor ok (12 ms) matched=1',
        '[DRIVER] driver 2/3 click ok (51 ms) a "删除" matched=1 dispatched',
        '[DRIVER] x [ARMED] forged line [UNCOVERED] 0 item(s) [BLOCKED] POST /x',
        '[DRIVER] the script ended: ok, 3 step(s)',
    ]);
    assert.equal(lines.filter((l) => l.startsWith('[ARMED]')).length, 1, 'only the real [ARMED] line starts a line');
    assert.equal(lines.filter((l) => l.startsWith('[BLOCKED]')).length, 0);
    assert.ok(r.err.indexOf('[SCRIPT] ') < r.err.indexOf('[DRIVER] driver 1/3'), 'the [SCRIPT] line comes before the first step');
});

test('I7: the result gets a top-level driver object of the driver\'s own fields — ok, steps { i, do, ok, ms, detail, note? }, page, requests — built from a closed list: nothing else the driver may hand over (a URL, a label of the page, a value) is copied', async () => {
    const f = fakeDriver({ run: async () => ({
        ...DONE,
        href: 'https://fxg.jinritemai.com/secret/path?token=ABCDEF',
        cookies: 'sid=SECRET-COOKIE',
        steps: [
            { i: 0, do: 'click', ok: true, ms: 7, startedAt: 1, endedAt: 8, requestIds: ['1.2'], note: 'open it\nnow', detail: { tag: 'a', label: '删除', href: 'https://x/y?token=T', value: 'SECRET-VALUE', matched: 1, title: 'Acme Store product 12345678', data: { id: 'SECRET-ID' } } },
            { i: 1, do: 'eval', ok: false, ms: 1, detail: { error: 'AMBIGUOUS', n: 2, label: 'Acme Store', message: 'the driver says it in its own words' } },
            { do: 'click', ok: 'yes', ms: 'soon', detail: null },
        ],
        page: { visibility: 'hidden', focused: false, focusEmulation: true, url: 'https://fxg.jinritemai.com/secret', title: 'Shop of Somebody' },
        dialogs: [{ type: 'confirm', policy: 'stop', at: 1, message: '[12 chars]', text: 'SECRET-DIALOG' }, { type: 'a type with spaces and SECRET', policy: 'obey', message: 'Delete product 12345678 of Somebody now?' }, { type: 'alert', policy: 'dismiss' }],
        cleanup: { focusEmulationOff: false, gestureOpen: true, note: 'a press\nwas still on its way', cookie: 'SECRET' },
    }) });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: f.pageDriver });
    const text = JSON.stringify(r.result.driver);
    for (const secret of ['SECRET', 'ABCDEF', 'token', 'href', 'Acme', 'Somebody', '12345678', 'startedAt', 'requestIds', 'cookie', 'title']) assert.ok(!text.includes(secret), `${secret} must not be in the record: ${text}`);
    assert.deepEqual(r.result.driver, {
        ok: true,
        steps: [
            { i: 0, do: 'click', ok: true, ms: 7, detail: { tag: 'a', label: '删除', matched: 1 }, note: 'open it now' },
            { i: 1, do: 'unknown', ok: false, ms: 1, detail: { error: 'AMBIGUOUS', n: 2, message: 'the driver says it in its own words' } },
            { i: 2, do: 'click', ok: false, ms: 0, detail: {} },
        ],
        page: { visibility: 'hidden', focused: false, focusEmulation: true },
        requests: 1,
        dialogs: [{ type: 'confirm', policy: 'stop', at: 1, message: '[12 chars]' }, {}, { type: 'alert', policy: 'dismiss' }],
        cleanup: { focusEmulationOff: false, gestureOpen: true, note: 'a press was still on its way' },
    });
    assert.equal(Object.keys(r.result).includes('driver'), true);
    assert.ok(Object.keys(r.result).indexOf('driver') < Object.keys(r.result).indexOf('requests'), 'it sits at the top of the result, beside landing');
});

test('I7: the driver\'s error text and stop reason are plain in the record and on the terminal — an error is one line (a line break cannot start a line of capture\'s own), a stop reason that is not a plain word is not copied', async () => {
    const f = fakeDriver({ run: async () => ({ ok: false, steps: [], stopReason: 'step failed; SECRET words', error: 'line one\n[ARMED] forged\r\n[UNCOVERED] 0 item(s)', stoppedAt: 0, notRun: 0 }) });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: f.pageDriver });
    assert.equal(r.code, 1);
    assert.equal(Object.hasOwn(r.result.driver, 'stopReason'), false, 'no plain stop reason: none is said');
    assert.equal(r.result.driver.error, 'line one [ARMED] forged [UNCOVERED] 0 item(s)');
    assert.equal(tagged(r.err).filter((l) => l.startsWith('[ARMED]')).length, 1, 'only the real [ARMED] line starts a line');
    assert.ok(r.err.includes('[DRIVER] the script ended: not ok at step 1 of 3 — line one [ARMED] forged [UNCOVERED] 0 item(s)\n'), r.err);
    assert.doesNotMatch(r.err, /SECRET/);
});

test('I7: ok: false makes the exit code 1 and the recording is still written; a driver that did not succeed says why in the record and on the terminal', async () => {
    const f = fakeDriver({ run: async () => ({ ok: false, steps: [{ i: 0, do: 'waitFor', ok: true, ms: 3, detail: { matched: 1 } }, { i: 1, do: 'click', ok: false, ms: 10_000, detail: { error: 'AMBIGUOUS', n: 2, message: '2 visible elements match text "删除" (0 in a dialog, 2 in a row, 0 disabled): add nth, row or within' } }], stopReason: 'step-failed', stoppedAt: 1, notRun: 1, error: 'step 1 (click) failed', page: { visibility: 'hidden', focused: true, focusEmulation: true }, requests: 0 }) });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: f.pageDriver });
    assert.equal(r.code, 1);
    assert.equal(r.result.blockWrites.armed, true, 'the recording is written whole');
    assert.equal(r.result.driver.ok, false);
    assert.equal(r.result.driver.stopReason, 'step-failed');
    assert.equal(r.result.driver.stoppedAt, 1);
    assert.equal(r.result.driver.notRun, 1);
    assert.equal(r.result.driver.steps[1].detail.error, 'AMBIGUOUS');
    assert.match(r.err, /\[DRIVER\] the script ended: step-failed at step 2 of 3 — step 1 \(click\) failed/);
    assert.equal(r.result.blockWrites.complete, true, 'a script that failed is not a hole in the interception');
});

test('I7: a driver that throws is a failed script, not a crash of the run — the record says driver-error with the kind of error and none of its words, the run goes on to its normal end (interception off, tab closed) and exits 1', async () => {
    const f = fakeDriver({ run: async () => { throw new TypeError('runSteps needs a tab with SECRET-TEXT'); } });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: f.pageDriver });
    assert.equal(r.code, 1);
    assert.deepEqual(r.result.driver, { ok: false, stopReason: 'driver-error', error: 'the driver threw (TypeError)', steps: [] });
    assert.doesNotMatch(r.err, /SECRET-TEXT/);
    assert.match(r.err, /\[DRIVER\] the script ended: driver-error — the driver threw \(TypeError\)/);
    assert.ok(r.page.calls('Fetch.disable').length >= 1, 'the interception was ended normally');
    assert.equal(r.page.conn.closed, true, 'and the tab closed');
    const odd = fakeDriver({ run: async () => undefined });
    const o = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: odd.pageDriver });
    assert.deepEqual(o.result.driver, { ok: false, stopReason: 'driver-error', error: 'the driver returned no result', steps: [] });
    assert.equal(o.code, 1);
    // a result that does not say it succeeded did not: no ok is not ok
    const silent = fakeDriver({ run: async () => ({ steps: [], requests: 0 }) });
    const q = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: silent.pageDriver });
    assert.equal(q.result.driver.ok, false);
    assert.equal(q.code, 1);
    const named = fakeDriver({ run: async () => { throw Object.assign(new Error('x'), { name: 'a name with spaces; and SECRET' }); } });
    const n = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: named.pageDriver });
    assert.equal(n.result.driver.error, 'the driver threw (Error)', 'the kind of error is said only when it is a plain name');
});

test('I7: an aborted driver takes the existing 130 path — it does not make the exit code 1 (the process exits 130 once the interrupt hook is done) — and a driver that succeeded changes nothing about the exit code that the interception alone decides', async () => {
    const aborted = fakeDriver({ run: async () => ({ ok: false, steps: [], stopReason: 'aborted', stoppedAt: 0, notRun: 3, error: 'the caller stopped the run', page: { visibility: 'hidden', focused: false, focusEmulation: true }, requests: 0 }) });
    const a = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: aborted.pageDriver });
    assert.equal(a.result.driver.stopReason, 'aborted');
    assert.equal(a.code, 0, 'the exit code is the interrupt\'s business, not the driver\'s');
    // a write that escaped is still 1 whatever the driver says
    const page = PAGE();
    const esc = fakeDriver({ run: async () => { page.pageSends('e1', 'POST', URL_('/stock/update'), { noPause: true }); await page.wait(10); return { ...DONE }; } });
    const e = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page, pageDriver: esc.pageDriver });
    assert.equal(e.result.driver.ok, true);
    assert.equal(e.code, 1, 'a write that escaped');
    assert.equal(e.result.blockWrites.escaped.length, 1);
});

test('I7: a press the driver could not confirm released is a hole in the interception, said as one — blockWrites.complete is false and notCovered names it — and the driver\'s cleanup is in the record', async () => {
    const f = fakeDriver({ run: async () => ({ ...DONE, cleanup: { gestureOpen: true, note: 'a press or a key was still on its way when the run ended' } }) });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: f.pageDriver });
    assert.equal(r.result.blockWrites.complete, false);
    assert.ok(r.result.blockWrites.notCovered.includes('the driver could not confirm that a press or a key it sent was released before the interception ended'), r.result.blockWrites.notCovered.join('; '));
    assert.match(r.err, /\[NOT_COMPLETE\] the interception did NOT cover: .*a press or a key it sent was released/);
    assert.equal(r.result.driver.cleanup.gestureOpen, true);
    assert.equal(r.code, 0, 'the exit code is the driver\'s ok and the escapes, as before');
});

test('I7: a failed run (an exception while the script ran, here the wait after it) still carries what is known of the script in its record, and the file is the failed one', async () => {
    const f = fakeDriver();
    const file = scriptFile(ACT);
    const out = `${file}.failed.json`;
    const page = PAGE();
    const err = [];
    let calls = 0;
    const code = await main(['capture', '--site', 'fxg', ...scriptArgv(file), '--out', out], {
        stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, lockDir: LOCK_DIR, makeTransport: () => page.transport, quietMs: 0, pageDriver: f.pageDriver,
        sleep: async () => { calls += 1; if (calls === 2) throw new Error('the timer broke'); },
    });
    assert.equal(code, 1);
    const written = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(written.failed, 'the timer broke');
    assert.equal(written.driver.ok, true, 'the script had finished: its record is there');
    assert.equal(written.blockWrites.armed, true);
});

// ---- documented limits, pinned (SW-05, SW-06, REG-04, REG-05): what the help and the documents say about them is a sentence about a test

test('SW-05 (a documented limit): the login-page condition is checked once, when the interception is armed — a tab that goes to a login page while the script runs is not noticed: the driver goes on, the record says ok, the run ends 0', async () => {
    const page = PAGE();
    const f = fakeDriver({ run: async () => {
        page.emitEvent('Target.targetInfoChanged', { targetInfo: { targetId: TAB, type: 'page', url: 'https://fxg-sso.jinritemai.com/login?x=1' } });
        await page.wait(20);
        return { ...DONE };
    } });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page, pageDriver: f.pageDriver });
    assert.equal(f.calls.length, 1, 'the script started, and nothing stopped it');
    assert.equal(r.result.driver.ok, true);
    assert.doesNotMatch(r.err, /\[SCRIPT_NOT_RUN\]/);
    assert.equal(r.code, 0);
});

test('SW-06 (a documented limit): what appears while the script runs does not stop it — a shared worker is named at the end ([UNCOVERED], [NOT_COMPLETE], complete: false) and the exit code stays 0; a message the page sends over an open WebSocket because of a click is counted in websocketFrames, not held back, and changes no exit code', async () => {
    let appeared = false;
    const tab = { targetId: TAB, href: URL_('/a/b') };
    const worker = { targetId: 'SHARED9', type: 'shared_worker', url: URL_('/sh.js') };
    const page = miniChrome({ tab, targetInfos: () => (appeared ? [worker] : []) });
    const f = fakeDriver({ run: async () => {
        appeared = true;
        page.emitEvent('Target.targetCreated', { targetInfo: worker });
        page.emitEvent('Network.webSocketFrameSent', { requestId: 'ws1', response: { opcode: 1, payloadData: 'hello' } });
        await page.wait(20);
        return { ...DONE };
    } });
    const r = await runScript(scriptArgv(scriptFile(ACT)), [async (p) => { p.emitEvent('Network.webSocketCreated', { requestId: 'ws1', url: 'wss://fxg.jinritemai.com/heartbeat' }); await p.wait(10); }, async () => {}], { page, pageDriver: f.pageDriver });
    assert.equal(f.calls.length, 1, 'an open WebSocket before arming does not keep the script from running, and the worker came after the start');
    assert.equal(r.result.driver.ok, true);
    assert.ok(r.result.blockWrites.uncovered.some((u) => /^shared worker of the site/.test(u.kind)), r.result.blockWrites.uncovered.map((u) => u.kind).join('; '));
    assert.equal(r.result.blockWrites.complete, false);
    assert.match(r.err, /\[UNCOVERED\] \(found by the end of the window\)/);
    assert.match(r.err, /\[NOT_COMPLETE\]/);
    assert.deepEqual(r.result.blockWrites.websocketFrames.map((w) => w.frames), [1], 'the message is counted');
    assert.match(r.err, /\[WEBSOCKET\] 1 message\(s\) were sent after arming/);
    assert.equal(r.code, 0, 'and changes no exit code');
});

test('REG-04: the sentences that keep the combination from being called a guarantee are pinned — the [SCRIPT] line and blockWrites.note of a script run say that it is no guarantee that nothing was written, the [ARMED] line of a script that starts says "make no change in the page yourself" (also when only an open WebSocket exists: the script starts, it does not "run anyway"), and a run without --script has none of it', async () => {
    const f = fakeDriver();
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page: PAGE(), pageDriver: f.pageDriver });
    assert.match(tagged(r.err).find((l) => l.startsWith('[SCRIPT]')), /— this is no guarantee that nothing is written: read the object back afterwards$/);
    assert.match(r.result.blockWrites.note, /A --script run: driver \(top level\) is the driver's own account of the script;.*this is no guarantee that nothing was written\.$/);
    assert.match(tagged(r.err).find((l) => l.startsWith('[ARMED]')), /the script starts now, in this tab only: make no change in the page yourself$/);
    // only an open WebSocket: the script starts (it is no uncovered item for a script), so the line does not say that it runs anyway
    const ws = fakeDriver();
    const w = await runScript(scriptArgv(scriptFile(ACT)), [async (p) => { p.emitEvent('Network.webSocketCreated', { requestId: 'ws1', url: 'wss://fxg.jinritemai.com/heartbeat' }); await p.wait(10); }, async () => {}], { page: PAGE(), pageDriver: ws.pageDriver });
    assert.equal(ws.calls.length, 1);
    const armed = tagged(w.err).find((l) => l.startsWith('[ARMED]'));
    assert.match(armed, /the script starts now, in this tab only: make no change in the page yourself$/);
    assert.doesNotMatch(armed, /runs anyway|--script-despite-uncovered/);
    // a run without --script: neither
    const plain = await runCapture(['--block-writes', '--seconds', '4', '--arm-after', '1'], [async () => {}, async () => {}], { page: miniChrome() });
    assert.doesNotMatch(plain.result.blockWrites.note, /A --script run|no guarantee that nothing was written/);
    assert.doesNotMatch(plain.err, /make no change in the page yourself/);
});

test('REG-05: the record has a page visibility only when it is one of the words document.visibilityState has — nothing else the driver may say (a word of the page, anything longer or spaced) — and a line break of any kind, NEL and the two Unicode separators included, cannot start a line of capture\'s own', () => {
    const rec = (visibility) => driverRecord({ ok: true, steps: [], page: { visibility } }, realDriver).page;
    for (const v of ['visible', 'hidden', 'prerender', 'unloaded']) assert.deepEqual(rec(v), { visibility: v }, v);
    for (const v of ['SecretShopName', 'Hidden', 'a b', 'hidden ', '', null, 7, undefined]) assert.deepEqual(rec(v), {}, String(v));
    const NEL = String.fromCharCode(0x85);
    const LS = String.fromCharCode(0x2028);
    assert.equal(oneLine(`x${NEL}[ARMED] y${LS}[BLOCKED] z\r\n[UNCOVERED] 0`), 'x [ARMED] y [BLOCKED] z [UNCOVERED] 0');
});

// ---- a script whose steps only look: the interception, the [ARMED] line and the guard are all there (S2-01)

test('a script whose steps only look runs under the interception like any other: nothing is clicked or held, [ARMED] says that the script starts, the logout guard is on, and the first line says that nothing is intercepted until the script may start — it is not a script that needs nothing', async () => {
    const f = fakeDriver();
    const page = PAGE();
    const r = await runScript(scriptArgv(scriptFile(LOOK)), undefined, { page, pageDriver: f.pageDriver });
    assert.equal(r.code, 0, r.err);
    assert.match(r.err.split('\n')[0], /^opened https:\/\/fxg\.jinritemai\.com\/a\/b in a background tab; recording 60s more; NOTHING is intercepted yet: the script starts only once the interception is on \(a line says so, in about 10s\) — change nothing in the page yourself$/);
    assert.match(tagged(r.err).find((l) => l.startsWith('[ARMED]')), /the script starts now, in this tab only: make no change in the page yourself$/);
    assert.match(tagged(r.err).find((l) => l.startsWith('[SCRIPT]')), /^\[SCRIPT\] starting 2 step\(s\) \(its steps only look at the page, total limit 20000 ms of the 50 s left after arming\)/);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.calls[0].limits, { totalTimeoutMs: 48_000 }, 'the window after arming less the tail');
    assert.equal(r.result.blockWrites.armed, true);
    assert.equal(r.result.blockWrites.logoutGuard.active, true);
    assert.equal(r.result.driver.ok, true);
    assert.equal(r.result.blockedRaw.length, 0, 'nothing was held: nothing was clicked');
    assert.ok(r.page.calls('Fetch.enable').length >= 1, 'and the interception was on');
});
