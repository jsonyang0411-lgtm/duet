import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { DyError } from '../src/errors.mjs';
import { formatStep, runSteps, tabFromConnection } from '../src/page-driver.mjs';
import { fakeTab, makeClock } from './page-driver-helpers.mjs';

// runSteps: the run around the targeting — order, stopping, time, dialogs, where the page goes, what is left behind.

const detail = (r, i = 0) => r.steps[i].detail;
const BTN = '<button id="a" data-rect="10,10,80,30">甲</button><button id="b" data-rect="10,60,80,30">乙</button>';
const OPENER_PAGE = BTN;

// ------------------------------------------------------------------------------------------------ shape, order, stopping
test('a run reports { ok, steps: [{ i, do, ok, ms, detail }] } in order, with the page it started on and the requests it saw', async () => {
    const f = fakeTab(BTN);
    const r = await f.run([{ do: 'click', text: '甲', note: 'first' }, { do: 'wait', ms: 300 }, { do: 'exists', text: '乙', expect: true }]);
    assert.equal(r.ok, true);
    assert.deepEqual(r.steps.map((s) => [s.i, s.do, s.ok]), [[0, 'click', true], [1, 'wait', true], [2, 'exists', true]]);
    for (const s of r.steps) assert.ok(Number.isFinite(s.ms) && s.ms >= 0 && typeof s.detail === 'object');
    assert.equal(r.steps[0].note, 'first');
    assert.equal(r.steps[1].note, undefined);
    assert.ok(r.steps[1].ms >= 300);
    assert.equal(r.stoppedAt, undefined);
    assert.equal(r.stopReason, undefined);
    assert.deepEqual(r.page, { visibility: 'visible', focused: true, focusEmulation: false });
    assert.equal(r.requests, 0);
    assert.ok(r.ms >= 300);
});

test('the first failed step stops the run: later steps are not run, and the result says where and how many were left', async () => {
    const f = fakeTab(BTN);
    const r = await f.run([{ do: 'click', text: '甲' }, { do: 'click', text: '没有', timeoutMs: 300 }, { do: 'click', text: '乙' }, { do: 'wait', ms: 10 }]);
    assert.equal(r.ok, false);
    assert.equal(r.steps.length, 2);
    assert.equal(r.stoppedAt, 1);
    assert.equal(r.notRun, 2);
    assert.equal(r.stopReason, 'step-failed');
    assert.deepEqual(f.doc.clicks.map((c) => c.el.id), ['a'], 'the step after the failure did not click');
});

test('a script that is not valid throws before anything is sent or subscribed', async () => {
    const f = fakeTab(BTN);
    await assert.rejects(() => f.run([{ do: 'click' }]), (e) => e instanceof DyError && e.code === 'USAGE' && /step 0/.test(e.message));
    await assert.rejects(() => f.run([{ do: 'eval', code: '1' }]), /unknown step type/);
    assert.equal(f.calls.length, 0, 'not one call to the tab');
    assert.equal([...f.handlers.values()].reduce((n, s) => n + s.size, 0), 0, 'nothing subscribed');
});

test('runSteps needs a tab with send and on, and a network mode it knows', async () => {
    await assert.rejects(() => runSteps({ steps: [{ do: 'wait', ms: 1 }] }), TypeError);
    await assert.rejects(() => runSteps({ tab: {}, steps: [{ do: 'wait', ms: 1 }] }), /send\(\) and on\(\)/);
    await assert.rejects(() => runSteps({ tab: { send() {}, on() {} }, steps: [{ do: 'wait', ms: 1 }], network: 'yes' }), /network must be/);
});

test('steps may come as the parse result, a bare array with options, or JSON text', async () => {
    const { parseSteps } = await import('../src/page-driver.mjs');
    const script = parseSteps({ steps: [{ do: 'wait', ms: 5 }], dialog: 'dismiss' });
    const f = fakeTab(BTN);
    assert.equal((await runSteps({ tab: f.tab, ...script, now: f.clock.now, sleep: f.clock.sleep })).ok, true);
    assert.equal((await f.run([{ do: 'wait', ms: 5 }], { options: { dialog: 'accept' } })).ok, true);
    assert.equal((await f.run('[{"do":"wait","ms":5}]')).ok, true);
    await assert.rejects(() => f.run([{ do: 'wait', ms: 5 }], { options: { colour: 1 } }), /unknown script property/);
});

test('the log gets one short line per step; a log that throws does not stop the run', async () => {
    const f = fakeTab(BTN);
    const lines = [];
    const r = await f.run([{ do: 'click', text: '甲' }, { do: 'click', text: '没有', timeoutMs: 300 }], { log: (l) => lines.push(l) });
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^driver 1\/2 click ok \(\d+ ms\) button "甲"/);
    assert.match(lines[1], /^driver 2\/2 click FAILED \(\d+ ms\) \[NOT_FOUND\] no visible element matches text "没有"/);
    const g = fakeTab(BTN);
    const bad = await g.run([{ do: 'click', text: '甲' }], { log: () => { throw new Error('terminal gone'); } });
    assert.equal(bad.ok, true);
    assert.match(formatStep({ i: 0, do: 'press', ok: true, ms: 3, detail: { key: 'Enter', dispatched: true } }), /^driver 1 press ok \(3 ms\) dispatched$/);
    assert.equal(r.ok, false);
});

// ------------------------------------------------------------------------------------------------ setup and teardown
test('Page is enabled first and never disabled (F10: the caller may listen to its events); Network is not touched unless asked (a capture has it enabled with its own settings)', async () => {
    const f = fakeTab(BTN);
    await f.run([{ do: 'click', text: '甲' }]);
    const methods = f.calls.map((c) => c.method);
    assert.equal(methods[0], 'Page.enable');
    assert.equal(methods.at(-1), 'Page.setInterceptFileChooserDialog', 'the last thing it does is to give the file chooser back');
    assert.equal(f.sendCount('Page.disable'), 0);
    assert.equal(f.sendCount('Network.enable'), 0);
    assert.equal(f.sendCount('Network.disable'), 0);
    assert.equal(f.sendCount('Emulation.setFocusEmulationEnabled'), 0, 'focus emulation is off unless asked');
    assert.equal(f.sendCount('Page.getFrameTree'), 1);
});
test('network: "enable" enables the Network domain for the run and disables it after; focusEmulation switches emulation on and off', async () => {
    const f = fakeTab(BTN);
    await f.run([{ do: 'wait', ms: 1 }], { network: 'enable', focusEmulation: true });
    const methods = f.calls.map((c) => c.method);
    assert.deepEqual(methods.filter((m) => /Network|Emulation|Page\.(en|dis)able/.test(m)), ['Page.enable', 'Network.enable', 'Emulation.setFocusEmulationEnabled', 'Emulation.setFocusEmulationEnabled', 'Network.disable']);
    assert.deepEqual(f.callsOf('Emulation.setFocusEmulationEnabled').map((p) => p.enabled), [true, false]);
});
test('every handler is unsubscribed when the run ends — after success, after a failed step, after a stop', async () => {
    for (const steps of [[{ do: 'wait', ms: 1 }], [{ do: 'click', text: '没有', timeoutMs: 300 }]]) {
        const f = fakeTab(BTN);
        await f.run(steps);
        assert.equal([...f.handlers.values()].reduce((n, s) => n + s.size, 0), 0);
        assert.ok(f.calls.length > 0);
    }
    const g = fakeTab(BTN);
    g.fail.set('Page.enable', { error: new Error('nope') });
    const r = await g.run([{ do: 'wait', ms: 1 }]);
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'setup-failed');
    assert.equal([...g.handlers.values()].reduce((n, s) => n + s.size, 0), 0);
    assert.equal(g.sendCount('Page.disable'), 0, 'Page was never enabled, so it is not disabled');
});
test('the run never touches what it must not: no navigation, no Fetch, no Target, no cookie, no file — only the calls it needs', async () => {
    const f = fakeTab(`${BTN}<input id="q" data-rect="0,100,100,24"><label for="c"><input id="c" type="checkbox" data-rect="0,140,16,16"></label>`);
    await f.run([{ do: 'click', text: '甲' }, { do: 'hover', text: '乙' }, { do: 'type', selector: '#q', value: 'v' }, { do: 'press', key: 'Tab' }, { do: 'scroll', y: 10 }, { do: 'survey' }, { do: 'waitIdle', quietMs: 50 }]);
    const allowed = new Set(['Page.enable', 'Page.disable', 'Page.getFrameTree', 'Page.setInterceptFileChooserDialog', 'Runtime.evaluate', 'Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Input.insertText']);
    const stray = [...new Set(f.calls.map((c) => c.method))].filter((m) => !allowed.has(m));
    assert.deepEqual(stray, []);
    // (the one request it makes itself: the probe that asks whether the Network domain is on — a fetch of a data: URL, which carries no traffic and goes nowhere)
    const probe = /try \{ fetch\((?:location\.origin \+ '\/dy-probe-[a-z0-9]+', \{ cache: 'only-if-cached', mode: 'same-origin' \}|'data:text\/plain,dy-probe-[a-z0-9]+')\)\.then\(\(\) => 1, \(\) => 1\); \} catch \(e\) \{ \} 1/;
    for (const c of f.callsOf('Runtime.evaluate')) assert.doesNotMatch(c.expression.replace(probe, ''), /localStorage|document\.cookie|XMLHttpRequest|fetch\(|location\s*=|location\.href\s*=|\.submit\(/);
    assert.equal(f.callsOf('Runtime.evaluate').filter((c) => probe.test(c.expression)).length, 1, 'one probe, for the waitIdle');
});

// ------------------------------------------------------------------------------------------------ a tab that is not in front
const emulationCalls = (f) => f.callsOf('Emulation.setFocusEmulationEnabled').map((p) => p.enabled);
const hiddenTab = (html = BTN) => { const f = fakeTab(html); f.doc.visibilityState = 'hidden'; f.doc.focusedWindow = false; return f; };

test('a hidden tab and a script that acts on the page: focus is emulated first and undone last (a hidden tab takes 5 s per pointer move, never answers a wheel, runs timers once a second)', async () => {
    const f = hiddenTab();
    const r = await f.run([{ do: 'click', text: '甲' }]);
    assert.equal(r.ok, true);
    assert.deepEqual(r.page, { visibility: 'hidden', focused: false, focusEmulation: true });
    assert.deepEqual(emulationCalls(f), [true, false]);
    const order = f.calls.map((c) => (c.method === 'Emulation.setFocusEmulationEnabled' ? `emu:${c.params.enabled}` : c.method === 'Input.dispatchMouseEvent' ? 'mouse' : c.method));
    assert.ok(order.indexOf('emu:true') < order.indexOf('mouse'), 'emulation is on before the first pointer event');
    assert.ok(order.lastIndexOf('mouse') < order.lastIndexOf('emu:false'), 'and off after the last');
});
test('every step that acts on the page makes a hidden tab emulate focus — a click (synthetic too), hover, check, type, press, scroll; a script that only watches (wait, waitFor, waitIdle, count, exists, survey) leaves the tab as it is', async () => {
    const page = `${BTN}<input id="q" data-rect="0,140,100,24"><table><tr><td><input type="checkbox" data-rect="0,100,16,16">1</td></tr></table>`;
    const acting = [{ do: 'click', text: '甲' }, { do: 'click', text: '甲', synthetic: true }, { do: 'hover', text: '甲' }, { do: 'check', row: { containing: '1' } }, { do: 'type', selector: '#q', value: 'v' },
        { do: 'press', key: 'Tab' }, { do: 'scroll', y: 100 }, { do: 'scroll', text: '甲' }];
    for (const step of acting) {
        const f = hiddenTab(page);
        await f.run([step]);
        assert.deepEqual(emulationCalls(f), [true, false], `${step.do}${step.y !== undefined ? ' by y' : ''}${step.synthetic ? ' synthetic' : ''}`);
    }
    for (const step of [{ do: 'wait', ms: 5 }, { do: 'waitFor', text: '甲' }, { do: 'waitIdle', quietMs: 50 }, { do: 'count', text: '甲' }, { do: 'exists', text: '甲', expect: true }, { do: 'survey' }]) {
        const f = hiddenTab(page);
        const r = await f.run([step]);
        assert.deepEqual(emulationCalls(f), [], step.do);
        assert.equal(r.page.focusEmulation, false);
    }
    // one acting step anywhere in the script is enough
    const g = hiddenTab(page);
    await g.run([{ do: 'wait', ms: 5 }, { do: 'survey' }, { do: 'press', key: 'Tab' }]);
    assert.deepEqual(emulationCalls(g), [true, false]);
});
test('a visible tab is left alone; focusEmulation false never emulates; true always does', async () => {
    const visible = fakeTab(BTN);
    assert.equal((await visible.run([{ do: 'click', text: '甲' }])).page.focusEmulation, false);
    assert.deepEqual(emulationCalls(visible), []);
    const never = hiddenTab();
    await never.run([{ do: 'click', text: '甲' }], { focusEmulation: false });
    assert.deepEqual(emulationCalls(never), []);
    const always = fakeTab(BTN);
    const r = await always.run([{ do: 'wait', ms: 1 }], { focusEmulation: true });
    assert.deepEqual(emulationCalls(always), [true, false]);
    assert.equal(r.page.focusEmulation, true);
    await assert.rejects(() => fakeTab(BTN).run([{ do: 'wait', ms: 1 }], { focusEmulation: 'yes' }), /focusEmulation must be/);
});
test('a browser that will not emulate focus does not stop the run; the result says it did not', async () => {
    const f = hiddenTab();
    f.fail.set('Emulation.setFocusEmulationEnabled', { error: new Error("'Emulation.setFocusEmulationEnabled' wasn't found") });
    const r = await f.run([{ do: 'click', text: '甲' }]);
    assert.equal(r.ok, true);
    assert.equal(r.page.focusEmulation, false);
    assert.equal(f.sendCount('Emulation.setFocusEmulationEnabled'), 1, 'and it is not switched off, having never been on');
});
// a hidden tab is a background-priority renderer: on a busy machine it answers late (measured: 0.5 to 5 s per click at a load average of 20 to 70, 80 ms at 6)
const answerOnly = (f, filter) => {
    const real = f.tab.send;
    f.unanswered = [];
    f.tab.send = (method, params, opts) => {
        if (!filter(method, params)) return real(method, params, opts);
        f.unanswered.push([method, params]);
        return new Promise(() => {});
    };
};
test('an emulation call that gets no answer is tried twice, the run goes on without it, and teardown still switches it off (it may have been applied late)', async () => {
    const f = hiddenTab();
    answerOnly(f, (m, p) => m === 'Emulation.setFocusEmulationEnabled' && p.enabled === true);
    const r = await f.run([{ do: 'click', text: '甲' }], { limits: { setupCallMs: 150 } });
    assert.equal(r.ok, true);
    assert.equal(r.page.focusEmulation, false, 'the result does not claim what was not confirmed');
    assert.equal(f.unanswered.length, 2, 'two tries');
    assert.deepEqual(emulationCalls(f), [false], 'and then the off call regardless (it is the only one that reached the browser)');
    assert.equal(r.cleanup, undefined, 'and the off call was answered');
});
test('an emulation that cannot be switched off is said in the result (the tab keeps its disguise until the connection closes); a closed connection is not reported as a failure', async () => {
    const f = hiddenTab();
    answerOnly(f, (m, p) => m === 'Emulation.setFocusEmulationEnabled' && p.enabled === false);
    const r = await f.run([{ do: 'click', text: '甲' }]);
    assert.equal(r.ok, true, 'the steps themselves went fine');
    assert.deepEqual(r.cleanup, { focusEmulationOff: false, note: 'the tab may go on seeing itself as visible and focused until the connection to it closes' });
    const g = hiddenTab();
    const real = g.tab.send;
    g.tab.send = (method, params, opts) => (method === 'Emulation.setFocusEmulationEnabled' && params.enabled === false ? Promise.reject(new DyError('CDP_CLOSED', 'closed')) : real(method, params, opts));
    const c = await g.run([{ do: 'click', text: '甲' }]);
    assert.equal(c.cleanup, undefined, 'it ends with the connection anyway');
});
test('a Page.enable that gets no answer is a setup failure within the setup limit; Page.disable is never sent (the domain is the connection\'s)', async () => {
    const f = fakeTab(BTN);
    answerOnly(f, (m) => m === 'Page.enable');
    const t0 = Date.now();
    const r = await f.run([{ do: 'click', text: '甲' }], { limits: { setupCallMs: 150 } });
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'setup-failed');
    assert.ok(Date.now() - t0 < 2500, `${Date.now() - t0} ms`);
    assert.equal(f.sendCount('Page.disable'), 0);
    assert.equal(f.doc.clicks.length, 0);
    assert.equal([...f.handlers.values()].reduce((n, s) => n + s.size, 0), 0);
});
test('the first look at the page also has the setup limit: a tab that does not answer it fails the run before any step, with the page it never described', async () => {
    const f = fakeTab(BTN);
    answerOnly(f, (m, p) => m === 'Runtime.evaluate' && p.expression.includes('("where"'));
    const r = await f.run([{ do: 'click', text: '甲' }], { limits: { setupCallMs: 150 } });
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'setup-failed');
    assert.equal(r.steps.length, 0);
    assert.equal(r.page, undefined);
    assert.equal(f.sendCount('Page.disable'), 0, 'and it never disables a domain that is not its own');
});
test('a run that does not start (a logout page, no web page) does not emulate focus', async () => {
    const f = hiddenTab(OPENER_PAGE);
    f.doc.location = new URL('https://fxg.jinritemai.com/ffa/govern-order-report/order_entry');
    await f.run([{ do: 'click', text: '甲' }]);
    assert.deepEqual(emulationCalls(f), []);
});

// ------------------------------------------------------------------------------------------------ time
test('a step has 10 s by default; a step timeoutMs, and the script stepTimeoutMs, change it', async () => {
    const f = fakeTab(BTN);
    const d = await f.run([{ do: 'click', text: '没有' }]);
    assert.ok(d.steps[0].ms >= 10000 && d.steps[0].ms < 10300, `${d.steps[0].ms}`);
    const s = await f.run([{ do: 'click', text: '没有' }], { options: { stepTimeoutMs: 1500 } });
    assert.ok(s.steps[0].ms >= 1500 && s.steps[0].ms < 1800, `${s.steps[0].ms}`);
    const t = await f.run([{ do: 'click', text: '没有', timeoutMs: 700 }], { options: { stepTimeoutMs: 1500 } });
    assert.ok(t.steps[0].ms >= 700 && t.steps[0].ms < 1000, `${t.steps[0].ms}`);
});
test('an assertion (count, exists) waits 3 s by default, a step 10 s; timeoutMs changes either', async () => {
    const f = fakeTab(BTN);
    const c = await f.run([{ do: 'count', text: '没有', expect: 1 }]);
    assert.ok(c.steps[0].ms >= 3000 && c.steps[0].ms < 3300, `${c.steps[0].ms}`);
    const e = await f.run([{ do: 'exists', text: '没有', expect: true }]);
    assert.ok(e.steps[0].ms >= 3000 && e.steps[0].ms < 3300, `${e.steps[0].ms}`);
    const t = await f.run([{ do: 'count', text: '没有', expect: 1, timeoutMs: 700 }]);
    assert.ok(t.steps[0].ms >= 700 && t.steps[0].ms < 1000, `${t.steps[0].ms}`);
    const s = await f.run([{ do: 'count', text: '没有', expect: 1 }], { options: { stepTimeoutMs: 1500 } });
    assert.ok(s.steps[0].ms >= 3000 && s.steps[0].ms < 3300, `an assertion has its own default, not the script's step time: ${s.steps[0].ms}`);
});
test('the script has a total time (120 s by default; totalTimeoutMs): when it runs out the current step fails and the run stops', async () => {
    const f = fakeTab(BTN);
    const r = await f.run([{ do: 'wait', ms: 4000 }, { do: 'click', text: '没有', timeoutMs: 5000 }, { do: 'wait', ms: 10 }], { options: { totalTimeoutMs: 6000 } });
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'script-timeout');
    assert.equal(r.stoppedAt, 1);
    assert.equal(detail(r, 1).error, 'SCRIPT_TIMEOUT');
    assert.ok(r.ms >= 6000 && r.ms < 6400, `${r.ms}`);
    const g = fakeTab(BTN);
    const w = await g.run([{ do: 'wait', ms: 5000 }, { do: 'wait', ms: 5000 }], { options: { totalTimeoutMs: 8000 } });
    assert.equal(w.stopReason, 'script-timeout', 'a wait that does not fit in the total time fails');
    assert.equal(w.stoppedAt, 1);
    const long = await fakeTab(BTN).run(Array.from({ length: 13 }, () => ({ do: 'wait', ms: 10000 })));
    assert.equal(long.stopReason, 'script-timeout', 'the default total is 120 s');
    assert.equal(long.steps.length, 13);
});
test('a wait waits as long as it says, even when that is longer than a step\'s default 10 s', async () => {
    const f = fakeTab(BTN);
    const r = await f.run([{ do: 'wait', ms: 25000 }]);
    assert.equal(r.ok, true);
    assert.ok(r.steps[0].ms >= 25000);
});
test('a call the tab never answers does not hang the step: it fails at its deadline (real timers here)', async () => {
    const f = fakeTab(BTN);
    const real = f.tab.send;
    // everything answers until the run has started (its first look at the page), then the page stops answering
    f.tab.send = (method, params) => (method === 'Runtime.evaluate' && !params.expression.includes('("where"') ? new Promise(() => {}) : real(method, params));
    const t0 = Date.now();
    const r = await f.run([{ do: 'click', text: '甲', timeoutMs: 300 }], { limits: { minCallMs: 50 } });
    assert.equal(r.ok, false);
    assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
    assert.equal(detail(r).error, 'CDP_TIMEOUT');
    assert.equal(f.doc.clicks.length, 0);
    const g = fakeTab(BTN);
    const realG = g.tab.send;
    g.tab.send = (method, params) => (method === 'Input.dispatchMouseEvent' ? new Promise(() => {}) : realG(method, params));
    const m = await g.run([{ do: 'click', text: '甲', timeoutMs: 300 }], { limits: { minCallMs: 50 } });
    assert.equal(m.ok, false);
    assert.equal(detail(m).error, 'CDP_TIMEOUT');
    assert.equal(g.doc.clicks.length, 0);
});
test('transient errors (the page navigating under the call) are retried inside the step; a failure after the press is not', async () => {
    const f = fakeTab(BTN);
    let n = 0;
    const real = f.tab.send;
    f.tab.send = async (method, params) => { if (method === 'Runtime.evaluate' && (n += 1) <= 3 && n > 1) throw new Error('Cannot find context with specified id'); return real(method, params); };
    const r = await f.run([{ do: 'click', text: '甲' }]);
    assert.equal(r.ok, true);
    assert.equal(f.doc.clicks.length, 1, 'clicked exactly once');
    const g = fakeTab(BTN);
    g.fail.set('Input.dispatchMouseEvent', { error: new Error('Target closed') });
    const c = await g.run([{ do: 'click', text: '甲', timeoutMs: 300 }]);
    assert.equal(c.ok, false);
    const h = fakeTab(BTN);
    const realH = h.tab.send;
    h.tab.send = async (method, params) => { if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') throw new Error('Target closed'); return realH(method, params); };
    const rel = await h.run([{ do: 'click', text: '甲' }]);
    assert.equal(rel.ok, false);
    assert.equal(detail(rel).dispatched, true, 'the result says the press had gone out');
    assert.equal(h.callsOf('Input.dispatchMouseEvent').filter((m) => m.type === 'mousePressed').length, 1, 'never pressed a second time');
});
test('a lost connection stops the run at once with its own reason', async () => {
    const f = fakeTab(BTN);
    f.fail.set('Runtime.evaluate', { error: new DyError('CDP_CLOSED', 'the DevTools connection is closed') });
    const r = await f.run([{ do: 'click', text: '甲' }]);
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'setup-failed' === r.stopReason ? 'setup-failed' : 'connection-lost');
    assert.match(r.error ?? detail(r).message, /connection to the tab closed/);
});
test('a lost connection in the middle of a step: connection-lost, no further calls to the tab but the quiet cleanup', async () => {
    const f = fakeTab(BTN);
    let seen = 0;
    const real = f.tab.send;
    f.tab.send = async (method, params) => {
        if (method === 'Runtime.evaluate' && (seen += 1) === 2) throw new DyError('CDP_CLOSED', 'closed');
        return real(method, params);
    };
    const r = await f.run([{ do: 'click', text: '甲' }, { do: 'click', text: '乙' }]);
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'connection-lost');
    assert.equal(f.doc.clicks.length, 0);
});

// ------------------------------------------------------------------------------------------------ waitIdle
test('waitIdle: with nothing in flight it returns after the quiet time, not before', async () => {
    const f = fakeTab(BTN);
    const r = await f.run([{ do: 'waitIdle', quietMs: 800 }]);
    assert.equal(r.ok, true);
    assert.ok(r.steps[0].ms >= 800 && r.steps[0].ms < 1000, `${r.steps[0].ms}`);
    assert.deepEqual([detail(r).idle, detail(r).requests, detail(r).inflight, detail(r).quietMs], [true, 0, 0, 800]);
});
test('waitIdle without quietMs waits half a second of quiet', async () => {
    const f = fakeTab(BTN);
    const r = await f.run([{ do: 'waitIdle' }]);
    assert.equal(r.ok, true);
    assert.ok(r.steps[0].ms >= 500 && r.steps[0].ms < 700, `${r.steps[0].ms}`);
    assert.equal(detail(r).quietMs, 500);
});
test('waitIdle: a request in flight holds it; the quiet time counts from the last thing the network did', async () => {
    const f = fakeTab(BTN);
    f.clock.after(200, () => f.request('r1'));
    f.clock.after(1500, () => f.finish('r1'));
    const r = await f.run([{ do: 'waitIdle', quietMs: 500 }]);
    assert.equal(r.ok, true);
    assert.ok(r.steps[0].ms >= 2000 && r.steps[0].ms < 2300, `finished at 1500 + 500 quiet, took ${r.steps[0].ms}`);
    assert.equal(detail(r).requests, 1);
    const g = fakeTab(BTN);
    g.clock.after(100, () => g.request('a'));
    g.clock.after(300, () => g.failed('a'));
    g.clock.after(600, () => g.request('b'));
    g.clock.after(900, () => g.finish('b'));
    const s = await g.run([{ do: 'waitIdle', quietMs: 500 }]);
    assert.ok(s.steps[0].ms >= 1400 && s.steps[0].ms < 1700, `two requests, quiet from 900: ${s.steps[0].ms}`);
    assert.equal(detail(s).requests, 2);
});
test('waitIdle: a request that never ends is an error at the timeout; long-lived connections (EventSource, WebSocket) do not count', async () => {
    const f = fakeTab(BTN);
    f.clock.after(100, () => f.request('stuck'));
    const r = await f.run([{ do: 'waitIdle', quietMs: 300, timeoutMs: 2000 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'NOT_IDLE');
    assert.equal(detail(r).inflight, 1);
    assert.match(detail(r).message, /still had 1 request\(s\) in flight/);
    const g = fakeTab(BTN);
    g.clock.after(100, () => { g.request('sse', 'EventSource'); g.request('ws', 'WebSocket'); });
    assert.equal((await g.run([{ do: 'waitIdle', quietMs: 300 }])).ok, true);
});
test('waitIdle: what started between steps is still in flight for the next waitIdle', async () => {
    const f = fakeTab(BTN);
    f.doc.getElementById('a').addEventListener('click', () => { f.request('from-click'); f.clock.after(1200, () => f.finish('from-click')); });
    const r = await f.run([{ do: 'click', text: '甲' }, { do: 'waitIdle', quietMs: 300 }]);
    assert.equal(r.ok, true);
    assert.ok(r.steps[1].ms >= 1000, `${r.steps[1].ms}`);
    assert.equal(r.requests, 1);
});

// ------------------------------------------------------------------------------------------------ dialogs
const OPENER = '<button id="del" data-rect="10,10,80,30">删除</button><button id="next" data-rect="10,60,80,30">下一步</button>';
const wireDialog = (f, type = 'confirm', message = '确定删除吗？') => f.doc.getElementById('del').addEventListener('click', () => f.openDialog(type, message));

test('a native dialog stops the run by default: it is dismissed (so the tab is not left blocked), reported, and the step that opened it is ok', async () => {
    const f = fakeTab(OPENER);
    wireDialog(f);
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }]);
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'dialog');
    assert.equal(r.stoppedAt, 0);
    assert.equal(r.notRun, 1);
    assert.equal(r.steps.length, 1);
    assert.equal(r.steps[0].ok, true);
    assert.deepEqual(f.lastDialogAnswer, { accept: false, type: 'confirm' }, 'dismissed: Cancel, never OK');
    assert.deepEqual(r.dialogs, [{ type: 'confirm', policy: 'stop', at: 0, message: '[6 chars]' }], 'only the length of what the page said');
    assert.match(r.error, /confirm dialog opened during step 0.*dismissed and the run stopped/);
    assert.equal(f.doc.clicks.length, 1);
});
test('dialog: "fail" fails the step that opened it (dismissed); "dismiss" and "accept" answer and go on', async () => {
    const f = fakeTab(OPENER);
    wireDialog(f);
    const r = await f.run([{ do: 'click', text: '删除', dialog: 'fail' }, { do: 'click', text: '下一步' }]);
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'dialog');
    assert.equal(r.steps[0].ok, false);
    assert.equal(detail(r).error, 'DIALOG');
    assert.deepEqual(f.lastDialogAnswer, { accept: false, type: 'confirm' });
    for (const [policy, accept] of [['dismiss', false], ['accept', true]]) {
        const g = fakeTab(OPENER);
        wireDialog(g);
        const s = await g.run([{ do: 'click', text: '删除', dialog: policy }, { do: 'click', text: '下一步' }]);
        assert.equal(s.ok, true, policy);
        assert.equal(s.steps.length, 2);
        assert.deepEqual(g.lastDialogAnswer, { accept, type: 'confirm' });
        assert.equal(s.dialogs[0].policy, policy);
    }
});
test('the script-level dialog policy applies to every step, a step\'s own policy overrides it', async () => {
    const f = fakeTab(OPENER);
    wireDialog(f);
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }], { options: { dialog: 'accept' } });
    assert.equal(r.ok, true);
    assert.equal(f.lastDialogAnswer.accept, true);
    const g = fakeTab(OPENER);
    wireDialog(g);
    const s = await g.run([{ do: 'click', text: '删除', dialog: 'dismiss' }], { options: { dialog: 'accept' } });
    assert.equal(g.lastDialogAnswer.accept, false);
    assert.equal(s.ok, true);
});
test('a beforeunload dialog is never accepted, whatever the policy: a page must not leave through a dialog', async () => {
    const f = fakeTab(OPENER);
    wireDialog(f, 'beforeunload', 'x');
    const r = await f.run([{ do: 'click', text: '删除', dialog: 'accept' }, { do: 'click', text: '下一步' }]);
    assert.equal(r.ok, true);
    assert.deepEqual(f.lastDialogAnswer, { accept: false, type: 'beforeunload' });
    assert.equal(r.dialogs[0].policy, 'accept', 'what the script asked for is reported as asked');
});
test('a prompt that is accepted gets an empty answer; an alert too is answered', async () => {
    const f = fakeTab(OPENER);
    wireDialog(f, 'prompt', '名称？');
    await f.run([{ do: 'click', text: '删除', dialog: 'accept' }]);
    assert.deepEqual(f.callsOf('Page.handleJavaScriptDialog'), [{ accept: true, promptText: '' }]);
    const g = fakeTab(OPENER);
    wireDialog(g, 'alert', '已删除');
    const r = await g.run([{ do: 'click', text: '删除', dialog: 'dismiss' }]);
    assert.equal(r.ok, true);
    assert.deepEqual(g.lastDialogAnswer, { accept: false, type: 'alert' });
});
test('a page blocked by a dialog does not deadlock the run: the click that opened it returns once the dialog is answered', async () => {
    const f = fakeTab(OPENER);
    wireDialog(f);
    const t0 = Date.now();
    const r = await f.run([{ do: 'click', text: '删除', dialog: 'dismiss' }]);
    assert.equal(r.ok, true);
    assert.ok(Date.now() - t0 < 2000);
    assert.equal(f.dialog, null);
});
test('a dialog that opens while a step waits stops that step under "fail" and lets a "stop" run finish the step', async () => {
    const f = fakeTab(OPENER);
    f.clock.after(500, () => f.openDialog('alert', 'late'));
    const r = await f.run([{ do: 'waitFor', text: '不会出现', timeoutMs: 3000, dialog: 'fail' }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'DIALOG');
    assert.ok(r.steps[0].ms < 1500, 'cut short, not waited out');
});

// ------------------------------------------------------------------------------------------------ where the page goes
test('a navigation within the origin is allowed and the run goes on', async () => {
    const f = fakeTab('<a id="go" href="/ffa/mshop/homepage/index" data-rect="10,10,80,30">去首页</a><button id="b" data-rect="10,60,80,30">乙</button>');
    const r = await f.run([{ do: 'click', text: '去首页' }, { do: 'exists', text: '乙', expect: true }]);
    assert.equal(r.ok, true);
    assert.equal(f.doc.location.pathname, '/ffa/mshop/homepage/index');
});
test('a navigation to another origin stops the run: the step is failed, the reason is navigation, no host is printed', async () => {
    const f = fakeTab(OPENER);
    f.doc.getElementById('del').addEventListener('click', () => f.navigate('https://passport.example/login?token=SECRET'));
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }]);
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'navigation');
    assert.equal(detail(r).error, 'NAVIGATION');
    assert.equal(detail(r).why, 'origin-changed');
    assert.equal(detail(r).dispatched, true, 'the click had gone out');
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    assert.equal(JSON.stringify(r).includes('passport'), false);
    assert.equal(r.steps.length, 1);
});
test('a navigation to a LOGOUT_PAGES path stops the run — by event, by SPA route change, and when only the location tells', async () => {
    const path = '/ffa/govern-order-report/order_entry';
    const byEvent = fakeTab(OPENER);
    byEvent.doc.getElementById('del').addEventListener('click', () => byEvent.navigate(path));
    const a = await byEvent.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }]);
    assert.equal(a.stopReason, 'logout-page');
    assert.equal(detail(a).why, 'logout-page');
    assert.match(detail(a).message, /logs the session out \(订单报备\)/);
    const bySpa = fakeTab(OPENER);
    bySpa.doc.getElementById('del').addEventListener('click', () => bySpa.navigate(`${path}/list`, { within: true }));
    assert.equal((await bySpa.run([{ do: 'click', text: '删除' }])).stopReason, 'logout-page');
    const silent = fakeTab(OPENER);
    silent.doc.getElementById('del').addEventListener('click', () => { silent.doc.location = new URL(path, silent.doc.location.href); });
    const c = await silent.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }]);
    assert.equal(c.stopReason, 'logout-page', 'no event reached the driver, the location check after the step did');
    assert.equal(c.steps.length, 1);
});
test('a navigation of a frame inside the page is not the page leaving; a same-origin SPA route change is fine', async () => {
    const f = fakeTab(OPENER);
    f.doc.getElementById('del').addEventListener('click', () => {
        f.emit('Page.frameNavigated', { frame: { id: 'child', parentId: 'main', url: 'https://ads.example/x' } });
        f.navigate('/ffa/mshop/other', { within: true });
    });
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }]);
    assert.equal(r.ok, true);
});
test('a run that starts on a logout page, or a tab that is not on a web page, does not start', async () => {
    const f = fakeTab(OPENER, { doc: { url: 'https://fxg.jinritemai.com/ffa/govern-order-report/order_entry' } });
    const r = await f.run([{ do: 'click', text: '删除' }]);
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'logout-page');
    assert.equal(r.steps.length, 0);
    assert.equal(f.doc.clicks.length, 0);
    const g = fakeTab(OPENER, { doc: { url: 'about:blank' } });
    const b = await g.run([{ do: 'click', text: '删除' }]);
    assert.equal(b.stopReason, 'bad-start');
    assert.match(b.error, /the tab is not on a web page/);
    assert.equal(g.doc.clicks.length, 0);
    assert.equal(g.sendCount('Page.disable'), 0, 'it never switches the Page domain off');
});
test('a navigation while a step waits cuts the step short', async () => {
    const f = fakeTab(OPENER);
    f.clock.after(500, () => f.navigate('https://elsewhere.example/'));
    const r = await f.run([{ do: 'waitFor', text: '不会出现', timeoutMs: 8000 }]);
    assert.equal(r.stopReason, 'navigation');
    assert.ok(r.steps[0].ms < 2000, `${r.steps[0].ms}`);
});
test('a click that opens a window or a tab stops the run (what that window sends is outside this tab\'s interception)', async () => {
    const f = fakeTab(OPENER);
    f.doc.getElementById('del').addEventListener('click', () => f.emit('Page.windowOpen', { url: 'https://x.example/', windowName: '_blank' }));
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }]);
    assert.equal(r.stopReason, 'window-opened');
    assert.equal(detail(r).error, 'WINDOW_OPENED');
    assert.equal(r.steps.length, 1);
});
test('a file chooser is reported by the browser instead of shown, and ends the run; it is switched back on its own at the end', async () => {
    const f = fakeTab(OPENER);
    f.doc.getElementById('del').addEventListener('click', () => f.emit('Page.fileChooserOpened', { frameId: 'main', mode: 'selectSingle', backendNodeId: 7 }));
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }]);
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'file-chooser');
    assert.equal(detail(r).error, 'FILE_CHOOSER');
    assert.equal(r.steps.length, 1);
    assert.deepEqual(f.callsOf('Page.setInterceptFileChooserDialog').map((c) => c.enabled), [true, false], 'intercepted for the run only');
    const order = f.calls.map((c) => (c.method === 'Page.setInterceptFileChooserDialog' ? `chooser:${c.params.enabled}` : c.method));
    assert.ok(order.indexOf('Page.enable') < order.indexOf('chooser:true') && order.indexOf('chooser:true') < order.lastIndexOf('chooser:false'));
    // a browser that does not know the method: the run goes on, and there is nothing to switch off
    const g = fakeTab(BTN);
    g.fail.set('Page.setInterceptFileChooserDialog', { error: new Error("'Page.setInterceptFileChooserDialog' wasn't found") });
    assert.equal((await g.run([{ do: 'click', text: '甲' }])).ok, true);
    assert.equal(g.sendCount('Page.setInterceptFileChooserDialog'), 1);
});
test('a download the page starts ends the run (it cannot be undone, and what it fetched is outside this driver)', async () => {
    const f = fakeTab(OPENER);
    f.doc.getElementById('del').addEventListener('click', () => f.emit('Page.downloadWillBegin', { frameId: 'main', guid: 'g', url: 'https://x.example/f.csv', suggestedFilename: 'secret-name.csv' }));
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }]);
    assert.equal(r.stopReason, 'download');
    assert.equal(detail(r).error, 'DOWNLOAD');
    assert.equal(JSON.stringify(r).includes('secret-name'), false);
    assert.equal(JSON.stringify(r).includes('x.example'), false);
    assert.equal(r.steps.length, 1);
});
test('a crashed tab stops the run', async () => {
    const f = fakeTab(OPENER);
    f.clock.after(300, () => f.emit('Inspector.targetCrashed', {}));
    const r = await f.run([{ do: 'waitFor', text: '不会出现', timeoutMs: 5000 }]);
    assert.equal(r.stopReason, 'tab-crashed');
});
// ------------------------------------------------------------------------------------------------ the caller ends the run (capture is interrupted: its interception is about to come off)
const listenersLeft = (f) => [...f.handlers.values()].reduce((n, s) => n + s.size, 0);
test('a signal that is already aborted: the run does not begin — nothing is sent, nothing subscribed, the result says aborted', async () => {
    const f = fakeTab(BTN);
    const ac = new AbortController();
    ac.abort();
    const r = await f.run([{ do: 'click', text: '甲' }, { do: 'wait', ms: 1 }], { signal: ac.signal });
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'aborted');
    assert.match(r.error, /aborted by its caller before its first step/);
    assert.deepEqual(r.steps, []);
    assert.equal(r.notRun, 2);
    assert.equal(f.calls.length, 0, 'not one call to the tab');
    assert.equal(listenersLeft(f), 0);
    assert.equal(getEventListeners(ac.signal, 'abort').length, 0);
});
test('an abort in the middle of a step cuts it short: the next step is not started, nothing is left switched on, the abort listener is removed', async () => {
    const f = fakeTab(BTN);
    const ac = new AbortController();
    f.clock.after(300, () => ac.abort());
    const r = await f.run([{ do: 'waitFor', text: '不会出现', timeoutMs: 8000 }, { do: 'click', text: '甲' }], { signal: ac.signal });
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'aborted');
    assert.equal(detail(r).error, 'ABORTED');
    assert.match(detail(r).message, /aborted by its caller/);
    assert.equal(r.steps.length, 1);
    assert.equal(r.stoppedAt, 0);
    assert.equal(r.notRun, 1);
    assert.ok(r.steps[0].ms < 2000, `the step was cut short, not run to its 8 s: ${r.steps[0].ms}`);
    assert.equal(f.doc.clicks.length, 0);
    assert.equal(f.calls.at(-1).method, 'Page.setInterceptFileChooserDialog', 'what the run switched on is switched off');
    assert.equal(f.callsOf('Page.setInterceptFileChooserDialog').at(-1).enabled, false);
    assert.equal(listenersLeft(f), 0);
    assert.equal(getEventListeners(ac.signal, 'abort').length, 0);
});
test('an abort between two steps ends the run there: the next step is not started and sends nothing', async () => {
    const f = fakeTab(`${BTN}<input id="q" data-rect="0,100,100,24">`);
    const ac = new AbortController();
    let first = true;
    const r = await f.run([{ do: 'click', text: '甲' }, { do: 'type', selector: '#q', value: 'x' }, { do: 'press', key: 'Tab' }], { signal: ac.signal, log: () => { if (first) { first = false; ac.abort(); } } });
    assert.equal(r.stopReason, 'aborted');
    assert.equal(r.steps.length, 1);
    assert.equal(r.steps[0].ok, true, 'the step that finished is reported as what it was');
    assert.equal(r.stoppedAt, 0);
    assert.equal(r.notRun, 2);
    assert.equal(f.doc.clicks.length, 1);
    assert.equal(f.sendCount('Input.insertText') + f.sendCount('Input.dispatchKeyEvent'), 0);
});
test('an abort while the button is down does not leave it down; an abort raised while the run is being set up starts no step', async () => {
    const f = fakeTab(OPENER);
    const ac = new AbortController();
    const real = f.tab.send;
    f.tab.send = async (method, params, opts) => {
        const r = await real(method, params, opts);
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') ac.abort();
        return r;
    };
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }], { signal: ac.signal });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(r.stopReason, 'aborted');
    assert.deepEqual(f.callsOf('Input.dispatchMouseEvent').map((m) => m.type), ['mouseMoved', 'mousePressed', 'mouseReleased'], 'a press that went down comes up');
    assert.equal(f.doc.clicks.length, 1);
    const g = fakeTab(BTN);
    const bc = new AbortController();
    const realG = g.tab.send;
    g.tab.send = async (method, params, opts) => { const x = await realG(method, params, opts); if (method === 'Page.enable') bc.abort(); return x; };
    const k = await g.run([{ do: 'click', text: '甲' }, { do: 'wait', ms: 1 }], { signal: bc.signal });
    assert.equal(k.stopReason, 'aborted');
    assert.deepEqual(k.steps, [], 'no step was started');
    assert.equal(k.notRun, 2);
    assert.equal(g.callsOf('Input.dispatchMouseEvent').length, 0);
    assert.equal(g.callsOf('Page.setInterceptFileChooserDialog').at(-1)?.enabled, false, 'what was switched on is switched off');
    assert.equal(listenersLeft(g), 0);
});
test('an abort after the run has ended does nothing; a signal that is not an AbortSignal is refused', async () => {
    const f = fakeTab(BTN);
    const ac = new AbortController();
    const r = await f.run([{ do: 'click', text: '甲' }], { signal: ac.signal });
    assert.equal(r.ok, true);
    assert.equal(getEventListeners(ac.signal, 'abort').length, 0, 'a run that ends normally takes its listener off the caller\'s signal');
    const before = f.calls.length;
    ac.abort();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(f.calls.length, before);
    await assert.rejects(() => f.run([{ do: 'wait', ms: 1 }], { signal: {} }), /signal must be an AbortSignal/);
    await assert.rejects(() => f.run([{ do: 'wait', ms: 1 }], { signal: true }), /signal must be an AbortSignal/);
    assert.equal((await f.run([{ do: 'wait', ms: 1 }], { signal: undefined })).ok, true, 'no signal is fine');
});
test('a violation seen between two steps stops before the next one: it is not started, so it sends nothing, not even a key', async () => {
    const f = fakeTab(OPENER);
    f.doc.getElementById('del').addEventListener('click', () => f.clock.after(10, () => f.emit('Page.windowOpen', { url: 'https://x.example/' })));
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }]);
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, 'window-opened');
    assert.equal(f.doc.clicks.length, 1);
    assert.equal(r.steps.length, 1, 'the second step was not started');
    assert.equal(r.stoppedAt, 0);
    assert.equal(r.notRun, 1);
    for (const step of [{ do: 'press', key: 'Tab' }, { do: 'type', selector: '#q', value: 'x' }, { do: 'scroll', y: 50 }]) {
        const g = fakeTab(`${OPENER}<input id="q" data-rect="0,100,100,24">`);
        g.doc.getElementById('del').addEventListener('click', () => g.clock.after(10, () => g.emit('Page.windowOpen', { url: 'https://x.example/' })));
        const k = await g.run([{ do: 'click', text: '删除' }, step]);
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.equal(k.steps.length, 1, step.do);
        assert.equal(g.sendCount('Input.dispatchKeyEvent') + g.sendCount('Input.insertText') + g.callsOf('Input.dispatchMouseEvent').filter((m) => m.type === 'mouseWheel').length, 0, `${step.do}: nothing was sent`);
    }
});
test('a violation that arrives after a step has finished, before the next begins, ends the run there: the next step is not started', async () => {
    const f = fakeTab(OPENER);
    let first = true;
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }, { do: 'wait', ms: 1 }], {
        log: () => { if (first) { first = false; f.emit('Page.windowOpen', { url: 'https://x.example/' }); } }, // (the log line of step 0 is what the violation interrupts)
    });
    assert.equal(r.ok, false);
    assert.equal(r.steps.length, 1, 'step 1 was not started');
    assert.equal(r.steps[0].ok, true, 'and step 0 is reported as what it was: ok');
    assert.equal(r.stoppedAt, 0);
    assert.equal(r.stopReason, 'window-opened');
    assert.match(r.error, /opened a new window/);
    assert.equal(r.notRun, 2);
    assert.equal(f.doc.clicks.length, 1);
});
test('a step that is cut short by a violation is not going on to press, type or scroll afterwards (its promise is not cancelled: it stops at the next thing it would send)', async () => {
    const slow = (f, opName) => {
        const real = f.tab.send;
        f.tab.send = async (method, params, opts) => {
            if (method === 'Runtime.evaluate' && params.expression.includes(`("${opName}"`)) await new Promise((resolve) => setTimeout(resolve, 50));
            return real(method, params, opts);
        };
    };
    const later = (f) => setTimeout(() => f.emit('Page.windowOpen', { url: 'https://x.example/' }), 15);
    const enter = fakeTab('<input id="q" data-rect="0,0,100,24">');
    enter.doc.getElementById('q').focus();
    slow(enter, 'key-target');
    later(enter);
    const a = await enter.run([{ do: 'press', key: 'Enter' }]);
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(a.stopReason, 'window-opened');
    assert.equal(enter.sendCount('Input.dispatchKeyEvent'), 0, 'the Enter that was about to go out did not');
    const wheel = fakeTab('<div data-rect="0,0,100,4000"></div>', { doc: { height: 600 } });
    slow(wheel, 'wheel-point');
    later(wheel);
    const b = await wheel.run([{ do: 'scroll', y: 300 }]);
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(b.stopReason, 'window-opened');
    assert.equal(wheel.callsOf('Input.dispatchMouseEvent').length, 0, 'nor did the wheel');
});
test('the script\'s total time runs out before a step that does not poll starts: it does not start, and sends nothing', async () => {
    const f = fakeTab('<input id="q" data-rect="0,0,100,24">');
    const r = await f.run([{ do: 'wait', ms: 5000 }, { do: 'press', key: 'Tab' }], { options: { totalTimeoutMs: 5000 } });
    assert.equal(r.stopReason, 'script-timeout');
    assert.equal(detail(r, 1).error, 'SCRIPT_TIMEOUT');
    assert.equal(f.sendCount('Input.dispatchKeyEvent'), 0);
});
test('a timeout says what the page said about the target (not found, ambiguous), not that the last call was slow', async () => {
    const f = fakeTab(BTN);
    const real = f.tab.send;
    let looks = 0;
    f.tab.send = (method, params, opts) => {
        if (method === 'Runtime.evaluate' && params.expression.includes('("prepare"')) { looks += 1; if (looks > 1) return new Promise(() => {}); }
        return real(method, params, opts);
    };
    const r = await f.run([{ do: 'click', text: '没有', timeoutMs: 400 }], { limits: { minCallMs: 40 } });
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'NOT_FOUND', `the first look answered; the later ones hung: ${JSON.stringify(detail(r))}`);
    assert.ok(looks > 1);
});
test('the last look before a step\'s deadline can still answer: a call gets at least minCallMs, and an element that appears at the deadline is found', async () => {
    const f = fakeTab('<div id="host"></div>');
    const real = f.tab.send;
    f.tab.send = async (method, params, opts) => { await new Promise((resolve) => setTimeout(resolve, 6)); return real(method, params, opts); };
    f.clock.after(300, () => f.doc.add(f.doc.getElementById('host'), '<button id="late" data-rect="0,0,80,30">好</button>'));
    const r = await f.run([{ do: 'click', text: '好', timeoutMs: 300 }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps[0]));
    assert.equal(f.doc.clicks.length, 1);
});
test('no call is given more time than the script has left, and the ones after the step\'s own deadline never wait for long', async () => {
    const f = fakeTab(BTN);
    const seen = [];
    const real = f.tab.send;
    f.tab.send = (method, params, opts) => { seen.push({ method, ms: opts?.timeoutMs }); return real(method, params, opts); };
    const t0 = f.clock.now();
    await f.run([{ do: 'click', text: '没有', timeoutMs: 5000 }], { options: { totalTimeoutMs: 300 } });
    const used = seen.filter((c) => c.method === 'Runtime.evaluate' && c.ms !== undefined);
    assert.ok(used.length > 3);
    for (const c of used) assert.ok(c.ms <= 300 + 1, `a call was given ${c.ms} ms with 300 ms of script time in all`);
    assert.ok(f.clock.now() - t0 < 700);
});
test('a slow tab is given its time for the first look and for setup: the limits are real, not decoration', async () => {
    const f = fakeTab(BTN);
    const asked = [];
    const real = f.tab.send;
    f.tab.send = (method, params, opts) => { asked.push([method, opts?.timeoutMs]); return real(method, params, opts); };
    await f.run([{ do: 'wait', ms: 1 }], { limits: { setupCallMs: 7777 }, network: 'enable' });
    const ms = (method) => asked.find(([m]) => m === method)?.[1];
    assert.equal(ms('Page.enable'), 7777);
    assert.equal(ms('Network.enable'), 7777);
    assert.equal(asked.find(([m]) => m === 'Runtime.evaluate')?.[1], 7777, 'the first look at the page');
    assert.equal(ms('Page.getFrameTree'), 3000);
    assert.equal(ms('Page.setInterceptFileChooserDialog'), 3000);
});


test('a press is always released: a violation raised while the button is down does not leave it down', async () => {
    const f = fakeTab(OPENER);
    const real = f.tab.send;
    f.tab.send = async (method, params, opts) => {
        const r = await real(method, params, opts);
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') f.emit('Page.windowOpen', { url: 'https://x.example/' });
        return r;
    };
    const r = await f.run([{ do: 'click', text: '删除' }]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(r.stopReason, 'window-opened');
    assert.deepEqual(f.callsOf('Input.dispatchMouseEvent').map((m) => m.type), ['mouseMoved', 'mousePressed', 'mouseReleased']);
    const g = fakeTab('<input id="q" data-rect="0,0,100,24">');
    g.doc.getElementById('q').focus();
    const realG = g.tab.send;
    g.tab.send = async (method, params, opts) => {
        const r2 = await realG(method, params, opts);
        if (method === 'Input.dispatchKeyEvent' && params.type === 'rawKeyDown') g.emit('Page.windowOpen', { url: 'https://x.example/' });
        return r2;
    };
    const k = await g.run([{ do: 'press', key: 'Tab' }]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(k.stopReason, 'window-opened');
    assert.deepEqual(g.callsOf('Input.dispatchKeyEvent').map((c) => c.type), ['rawKeyDown', 'keyUp'], 'a key that went down comes up');
});

test('the release of a press, and the key-up of a key, are not cut to the time the script has left: a button that went down comes up', async () => {
    const f = fakeTab(OPENER);
    const real = f.tab.send;
    f.tab.send = async (method, params, opts) => {
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') { const r = await real(method, params, opts); f.clock.advance(1_000_000); return r; }
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') await new Promise((resolve) => setTimeout(resolve, 8));
        return real(method, params, opts);
    };
    const r = await f.run([{ do: 'click', text: '删除' }]);
    assert.equal(r.steps[0].ok, true, JSON.stringify(r.steps[0]));
    assert.deepEqual(f.callsOf('Input.dispatchMouseEvent').map((m) => m.type), ['mouseMoved', 'mousePressed', 'mouseReleased']);
    assert.equal(f.doc.clicks.length, 1, 'the page saw a whole click');
    const g = fakeTab('<input id="q" data-rect="0,0,100,24">');
    g.doc.getElementById('q').focus();
    const realG = g.tab.send;
    g.tab.send = async (method, params, opts) => {
        if (method === 'Input.dispatchKeyEvent' && params.type === 'rawKeyDown') { const r = await realG(method, params, opts); g.clock.advance(1_000_000); return r; }
        if (method === 'Input.dispatchKeyEvent' && params.type === 'keyUp') await new Promise((resolve) => setTimeout(resolve, 8));
        return realG(method, params, opts);
    };
    const k = await g.run([{ do: 'press', key: 'Tab' }]);
    assert.equal(k.steps[0].ok, true, JSON.stringify(k.steps[0]));
    assert.deepEqual(g.callsOf('Input.dispatchKeyEvent').map((c) => c.type), ['rawKeyDown', 'keyUp']);
});

// ------------------------------------------------------------------------------------------------ the tab wrapper
test('tabFromConnection forwards send with the timeout option, adds the sessionId for a child session, and hands only that session\'s events on', () => {
    const sent = [];
    const handlers = new Map();
    const conn = {
        send: (method, params, opts) => { sent.push([method, params, opts]); return Promise.resolve({ ok: 1 }); },
        on: (event, fn) => { handlers.set(event, fn); return () => handlers.delete(event); },
    };
    const page = tabFromConnection(conn);
    page.send('Runtime.evaluate', { expression: '1' }, { timeoutMs: 5 });
    page.send('Page.enable');
    assert.deepEqual(sent[0], ['Runtime.evaluate', { expression: '1' }, { timeoutMs: 5 }]);
    assert.deepEqual(sent[1], ['Page.enable', {}, {}]);
    const got = [];
    const off = page.on('Page.frameNavigated', (p) => got.push(p));
    handlers.get('Page.frameNavigated')({ a: 1 });
    handlers.get('Page.frameNavigated')({ a: 2 }, 'child-session');
    assert.deepEqual(got, [{ a: 1 }], 'an event of a child target is not the tab\'s');
    off();
    assert.equal(handlers.size, 0);
    const child = tabFromConnection(conn, { sessionId: 'S1' });
    child.send('Runtime.evaluate', { expression: '2' }, { timeoutMs: 7 });
    assert.deepEqual(sent[2], ['Runtime.evaluate', { expression: '2' }, { timeoutMs: 7, sessionId: 'S1' }]);
    const seen = [];
    child.on('X.y', (p) => seen.push(p));
    handlers.get('X.y')({ n: 1 }, 'S1');
    handlers.get('X.y')({ n: 2 });
    handlers.get('X.y')({ n: 3 }, 'S2');
    assert.deepEqual(seen, [{ n: 1 }]);
});

// ------------------------------------------------------------------------------------------------ a survey through the run
test('a survey step returns the interactive elements and the rows in short form, and the count of what was left out', async () => {
    const f = fakeTab(`<button id="s">搜索</button><table><tr><td><input type="checkbox"></td><td>1001</td><td><a>编辑</a><a>下架</a></td></tr></table>`);
    const r = await f.run([{ do: 'survey' }, { do: 'survey', max: 2 }]);
    assert.equal(r.ok, true);
    const d = detail(r);
    assert.equal(d.interactive, 4);
    assert.equal(d.visible, 4);
    assert.equal(d.truncated, false);
    assert.deepEqual(d.elements.map((e) => e.label ?? e.tag), ['搜索', 'input', '编辑', '下架']);
    assert.deepEqual(d.rows, [{ rowIndex: 0, checkboxes: 1, actions: ['编辑', '下架'], actionCount: 2, header: false }]);
    assert.equal(d.rowCount, 1);
    assert.equal(detail(r, 1).listed, 2);
    assert.equal(detail(r, 1).truncated, true);
});

// ------------------------------------------------------------------------------------------------ review round: the guard of a press (F01), of typing (F02), of Enter (F09)
// Between the driver's last look and the browser's own pointerdown / beforeinput / keydown the page can change (round trips, a timer, a re-render). The tests move the page
// at exactly that instant (before the press, before the text, before the key) and look at what the PAGE's own listeners heard — nothing, when the guard is right.
const hookBefore = (f, match, fn) => {
    const real = f.tab.send;
    f.tab.send = async (method, params, opts) => { if (match(method, params)) fn(method, params); return real(method, params, opts); };
};
const before = { press: (m, p) => m === 'Input.dispatchMouseEvent' && p.type === 'mousePressed', text: (m) => m === 'Input.insertText', key: (m, p) => m === 'Input.dispatchKeyEvent' && p.type !== 'keyUp' };
const windowListeners = (f) => [...f.doc.windowListeners.values()].reduce((n, l) => n + l.length, 0);
const GUARD = Symbol.for('dy.page-driver.guard');
const hear = (f, els, types = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) => {
    const heard = [];
    for (const [name, el] of Object.entries(els)) for (const t of types) el.addEventListener(t, () => heard.push(`${name}:${t}`));
    return heard;
};
const box = '<label class="ant-checkbox-wrapper"><span class="ant-checkbox"><input type="checkbox" class="ant-checkbox-input" style="opacity:0"><span class="ant-checkbox-inner"></span></span></label>';
const rows = (...ids) => `<table class="ant-table"><tbody class="ant-table-tbody">${ids.map((id) => `<tr class="ant-table-row"><td>${box}</td><td>${id}</td><td><a>下架</a></td></tr>`).join('')}</tbody></table>`;
const swapRows = (f) => { const body = f.doc.querySelector('tbody'); const [first, second] = body.children; body.insertBefore(second, first); };

test('F01: a decoy that takes the target\'s place between the last look and the press is not pressed on — the press is cancelled in the page, the step says MOVED, the page\'s own handlers never heard of it', async () => {
    const f = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button><button id="b" style="display:none" data-rect="10,10,80,30">全部删除</button>');
    const heard = hear(f, { a: f.doc.getElementById('a'), b: f.doc.getElementById('b') });
    hookBefore(f, before.press, () => f.doc.getElementById('b').setAttribute('style', ''));
    const r = await f.run([{ do: 'click', text: '下架' }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'MOVED');
    assert.equal(detail(r).dispatched, true, 'a press went out');
    assert.match(detail(r).message, /cancelled in the page/);
    assert.deepEqual(heard, [], 'neither the target nor the decoy heard of it');
    assert.equal(r.stopReason, 'step-failed');
    assert.deepEqual(f.callsOf('Input.dispatchMouseEvent').map((m) => m.type), ['mouseMoved', 'mousePressed', 'mouseReleased'], 'and the press came up');
    assert.equal(windowListeners(f), 0, 'the guard is gone');
});
test('F01: rows that swap places between the last look and the press: the press lands in the other row and is cancelled, for a click and for a check', async () => {
    const f = fakeTab(rows('1001', '1002'));
    const links = f.doc.querySelectorAll('tbody a');
    const heard = hear(f, { l0: links[0], l1: links[1] });
    hookBefore(f, before.press, () => swapRows(f));
    const r = await f.run([{ do: 'click', text: '下架', row: { containing: '1001' } }]);
    assert.equal(detail(r).error, 'MOVED');
    assert.deepEqual(heard, []);
    const g = fakeTab(rows('1001', '1002'));
    const inputs = g.doc.querySelectorAll('tbody input');
    hookBefore(g, before.press, () => swapRows(g));
    const k = await g.run([{ do: 'check', row: { containing: '1001' } }]);
    assert.equal(detail(k).error, 'MOVED');
    assert.deepEqual(inputs.map((i) => i.checked), [false, false], 'no box was ticked');
    assert.equal(windowListeners(g), 0);
});
test('F01: a page that does not change is not held back — the press is guarded from the last look to its release, and the page keeps nothing of it', async () => {
    const f = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button>');
    const heard = hear(f, { a: f.doc.getElementById('a') });
    const r = await f.run([{ do: 'click', text: '下架' }]);
    assert.equal(r.ok, true);
    assert.deepEqual(heard, ['a:pointerdown', 'a:mousedown', 'a:pointerup', 'a:mouseup', 'a:click']);
    const order = f.calls.filter((c) => c.method === 'Input.dispatchMouseEvent' || (c.method === 'Runtime.evaluate' && /\("(verify|disarm)"/.test(c.params.expression))).map((c) => (c.method === 'Runtime.evaluate' ? /\("(\w+)"/.exec(c.params.expression)[1] : c.params.type));
    assert.deepEqual(order, ['mouseMoved', 'verify', 'mousePressed', 'mouseReleased', 'disarm'], 'armed by the last look, taken off after the release');
    assert.equal(windowListeners(f), 0);
    assert.equal(f.page.sandbox[GUARD], undefined);
    const arm = f.callsOf('Runtime.evaluate').find((c) => /\("verify"/.test(c.expression));
    assert.match(arm.expression, /"arm":true/);
});
test('F01: the guard comes off on every path — a press the browser refused, a release that failed, a violation in the middle — and a step that only hovers or syntheticly clicks never arms one', async () => {
    const f = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button>');
    f.doc.getElementById('a').focus();
    hookBefore(f, before.press, () => { throw new Error('Input.dispatchMouseEvent: Cannot dispatch'); });
    const r = await f.run([{ do: 'click', text: '下架', timeoutMs: 300 }]);
    assert.equal(r.ok, false);
    assert.equal(windowListeners(f), 0, 'a press that never went out leaves no guard');
    assert.equal(f.page.sandbox[GUARD], undefined);
    const g = fakeTab(OPENER);
    const real = g.tab.send;
    g.tab.send = async (method, params, opts) => { const x = await real(method, params, opts); if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') g.emit('Page.windowOpen', { url: 'https://x.example/' }); return x; };
    const k = await g.run([{ do: 'click', text: '删除' }]);
    assert.equal(k.stopReason, 'window-opened');
    assert.equal(windowListeners(g), 0, 'a violation in the middle of the press');
    const h = fakeTab(BTN);
    await h.run([{ do: 'hover', text: '甲' }, { do: 'click', text: '乙', synthetic: true }]);
    assert.equal(h.callsOf('Runtime.evaluate').filter((c) => /"arm":true/.test(c.expression)).length, 0, 'no guard for what presses nothing');
});
test('F01: a guard that nobody takes off removes itself (4 s; here 20 ms), and arming again takes the old one off', async () => {
    const f = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button><button id="b" data-rect="10,60,80,30">好</button>');
    const q = { kind: 'action', text: '下架' };
    assert.equal(f.page.call('verify', { q, x: 50, y: 25, click: true, arm: true, ttlMs: 20 }).armed, true);
    assert.equal(windowListeners(f) > 0, true);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(windowListeners(f), 0, 'gone by itself');
    assert.equal(f.page.sandbox[GUARD], undefined);
    f.page.call('verify', { q, x: 50, y: 25, click: true, arm: true });
    const one = windowListeners(f);
    f.page.call('verify', { q: { kind: 'action', text: '好' }, x: 50, y: 75, click: true, arm: true });
    assert.equal(windowListeners(f), one, 'one guard at a time');
    assert.deepEqual(f.page.call('disarm', {}), { ok: true, armed: true, seen: 0, blocked: 0 });
    assert.deepEqual(f.page.call('disarm', {}), { ok: true, armed: false, seen: 0, blocked: 0 });
    assert.equal(windowListeners(f), 0);
});
test('F01: the guard looks only at what the browser made: a click the page\'s own script makes passes through, and so does any event when nothing armed it', async () => {
    const f = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button><button id="b" data-rect="10,60,80,30">好</button>');
    const heard = hear(f, { a: f.doc.getElementById('a'), b: f.doc.getElementById('b') }, ['click']);
    f.page.call('verify', { q: { kind: 'action', text: '下架' }, x: 50, y: 25, click: true, arm: true });
    f.doc.getElementById('b').click(); // not trusted: the page's own doing
    assert.deepEqual(heard, ['b:click']);
    f.doc.mouse('mousePressed', 50, 75); // trusted, and on another element than the query names: cancelled
    f.doc.mouse('mouseReleased', 50, 75);
    assert.deepEqual(heard, ['b:click'], 'the browser\'s click on b never reached b');
    assert.deepEqual(f.page.call('disarm', {}), { ok: true, armed: true, seen: 3, blocked: 3 });
});
test('F01: what the guard cannot decide it does not let through — a query that no longer resolves (the target vanished, became ambiguous) cancels the press', async () => {
    const f = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button>');
    const heard = hear(f, { a: f.doc.getElementById('a') });
    hookBefore(f, before.press, () => f.doc.add(f.doc.body, '<button id="a2" data-rect="200,200,80,30">下架</button>'));
    const r = await f.run([{ do: 'click', text: '下架' }]);
    assert.equal(detail(r).error, 'MOVED', 'a second 下架 appeared: the name is ambiguous now');
    assert.deepEqual(heard, []);
    const g = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button>');
    const heardG = hear(g, { a: g.doc.getElementById('a') });
    hookBefore(g, before.press, () => g.doc.getElementById('a').setAttribute('style', 'display:none'));
    const k = await g.run([{ do: 'click', text: '下架', timeoutMs: 300 }]);
    assert.equal(detail(k).error, 'MOVED');
    assert.deepEqual(heardG, []);
});
test('F01: a disarm the page cannot answer is not taken for "nothing was stopped" — the step says it does not know; a page that went away under the call (the press navigated) is', async () => {
    const f = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button>');
    const real = f.tab.send;
    f.tab.send = (method, params, opts) => (method === 'Runtime.evaluate' && /\("disarm"/.test(params.expression) ? new Promise(() => {}) : real(method, params, opts));
    const r = await f.run([{ do: 'click', text: '下架', timeoutMs: 400 }]);
    assert.equal(detail(r).error, 'CDP_TIMEOUT');
    assert.match(detail(r).message, /whether it reached what the step named is not known/);
    assert.equal(detail(r).dispatched, true);
    const g = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button>');
    const realG = g.tab.send;
    g.tab.send = (method, params, opts) => (method === 'Runtime.evaluate' && /\("disarm"/.test(params.expression) ? Promise.reject(new Error('Cannot find context with specified id')) : realG(method, params, opts));
    const k = await g.run([{ do: 'click', text: '下架' }]);
    assert.equal(k.ok, true, 'the context was destroyed by the press itself: it went through and left');
});

test('F02: a page that moves the focus after the last look (an autocomplete, a search-select) does not get the text meant for another field — cancelled in the page, NOT_FOCUSED, both fields stay empty', async () => {
    const f = fakeTab('<label for="n">名称</label> <input id="n" data-rect="100,0,200,24"><br><label for="r">备注</label> <input id="r" data-rect="100,40,200,24">');
    hookBefore(f, before.text, () => f.doc.getElementById('r').focus());
    const r = await f.run([{ do: 'type', label: '名称', value: 'Canary12345' }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'NOT_FOCUSED');
    assert.equal(detail(r).dispatched, true);
    assert.match(detail(r).message, /cancelled in the page, nothing was typed/);
    assert.equal(f.doc.getElementById('n').value, '');
    assert.equal(f.doc.getElementById('r').value, '', 'the other field has none of it');
    assert.equal(windowListeners(f), 0);
});
test('F02: … and the focus that goes to a password field does not get the text either, however the step was given', async () => {
    const f = fakeTab('<label for="q">搜索</label> <input id="q" data-rect="100,0,200,24"><input id="pw" type="password" data-rect="100,40,200,24">');
    hookBefore(f, before.text, () => f.doc.getElementById('pw').focus());
    const r = await f.run([{ do: 'type', label: '搜索', value: 'hello' }]);
    assert.equal(detail(r).error, 'NOT_FOCUSED');
    assert.equal(f.doc.getElementById('pw').value, '', 'nothing in the password field');
    assert.equal(f.doc.getElementById('q').value, '');
});
test('F02: the same for a clear that empties a field with Backspace: the key that arrives where the field is not does nothing', async () => {
    const f = fakeTab('<input id="a" value="keep me" data-rect="0,0,200,24"><input id="b" value="mine" data-rect="0,40,200,24">');
    hookBefore(f, before.key, () => f.doc.getElementById('a').focus());
    const r = await f.run([{ do: 'type', selector: '#b', value: '', clear: true }]);
    assert.equal(detail(r).error, 'NOT_FOCUSED');
    assert.equal(f.doc.getElementById('a').value, 'keep me', 'Backspace did not reach the other field');
    assert.equal(f.doc.getElementById('b').value, 'mine');
});
test('F02: typing that goes to the named field is not held back — an input, a textarea, a contenteditable; the field is read by its own length, wherever the focus went afterwards', async () => {
    const f = fakeTab('<label for="n">名称</label><input id="n" data-rect="100,0,200,24"><textarea id="t" data-rect="100,40,200,40"></textarea><div id="e" contenteditable="true" data-rect="100,100,200,40"></div><input id="other" data-rect="100,150,200,24">');
    const r = await f.run([{ do: 'type', label: '名称', value: 'abc' }, { do: 'type', selector: '#t', value: '备注' }, { do: 'type', selector: '#e', value: '可编辑' }]);
    assert.equal(r.ok, true, JSON.stringify(r.steps.map((s) => s.detail)));
    assert.deepEqual(['n', 't'].map((id) => f.doc.getElementById(id).value), ['abc', '备注']);
    assert.equal(f.doc.getElementById('e').textContent, '可编辑');
    assert.equal(windowListeners(f), 0);
    // a page that moves the focus AFTER the text went in: the text is in the field, and that is what is read
    const g = fakeTab('<input id="a" data-rect="0,0,200,24"><input id="b" data-rect="0,40,200,24">');
    g.doc.getElementById('a').addEventListener('input', () => g.doc.getElementById('b').focus());
    const k = await g.run([{ do: 'type', selector: '#a', value: 'xyz' }]);
    assert.equal(k.ok, true, JSON.stringify(detail(k)));
    assert.equal(detail(k).fieldLength, 3);
    assert.equal(detail(k).verified, true);
    assert.equal(g.doc.getElementById('b').value, '');
});
test('Y05: a field that cuts the text the driver typed is reported verified:false with the length it kept', async () => {
    const f = fakeTab('<label for="n">名称</label><input id="n" data-rect="100,0,200,24">');
    f.doc.getElementById('n').addEventListener('input', (e) => { e.target.value = e.target.value.slice(0, 3); });
    const r = await f.run([{ do: 'type', label: '名称', value: 'abcdef' }]);
    assert.equal(r.ok, true);
    assert.equal(detail(r).fieldLength, 3);
    assert.equal(detail(r).chars, 6);
    assert.equal(detail(r).verified, false, 'typed 6, the field holds 3: not verified');
});
test('F02: a field the page rebuilt while the text went in is reported, not guessed at', async () => {
    const f = fakeTab('<div id="host"><input id="a" data-rect="0,0,200,24"></div>');
    f.doc.getElementById('a').addEventListener('input', () => { f.doc.getElementById('host').innerHTML = ''; });
    const r = await f.run([{ do: 'type', selector: '#a', value: 'xyz', timeoutMs: 400 }]);
    assert.equal(detail(r).error, 'NOT_TYPED');
    assert.match(detail(r).message, /could not be found again/);
});

// ---- F09: Enter goes to a text field or to what the step named
const DANGER = '<button id="d" data-rect="0,0,100,24">删除全部</button><a id="l" href="/ffa/x" data-rect="0,40,100,24">详情</a><input id="pw" type="password" data-rect="0,80,100,24"><input id="q" data-rect="0,120,100,24"><textarea id="t" data-rect="0,160,100,40"></textarea><div id="ce" contenteditable="true" data-rect="0,210,100,24"></div>';
const enters = (f) => f.callsOf('Input.dispatchKeyEvent').filter((k) => k.key === 'Enter');
test('F09: Enter is refused when the focus is on a button, a link, a password field or nothing — KEY_TARGET, nothing is sent, and the answer says which element it would have gone to', async () => {
    for (const [focus, tag] of [['d', 'button'], ['l', 'a'], ['pw', 'input'], [null, 'body']]) {
        const f = fakeTab(DANGER);
        if (focus) f.doc.getElementById(focus).focus();
        const r = await f.run([{ do: 'press', key: 'Enter' }]);
        assert.equal(r.ok, false, String(focus));
        assert.equal(detail(r).error, 'KEY_TARGET', String(focus));
        assert.equal(detail(r).tag, tag, String(focus));
        assert.match(detail(r).message, /not a text field and which the step did not name/);
        assert.equal(enters(f).length, 0, `${focus}: Enter was not sent`);
        assert.equal(f.doc.clicks.length, 0);
        assert.equal(windowListeners(f), 0);
    }
});
test('F09: Tab then Enter cannot press the first control of the page unseen; a click that leaves its button focused cannot be repeated by a stray Enter', async () => {
    const f = fakeTab(DANGER);
    f.doc.getElementById('d').focus(); // where Tab lands
    const tab = await f.run([{ do: 'press', key: 'Tab' }, { do: 'press', key: 'Enter' }]);
    assert.equal(detail(tab, 1).error, 'KEY_TARGET');
    assert.equal(f.doc.clicks.length, 0);
    const g = fakeTab(DANGER);
    const again = await g.run([{ do: 'click', text: '删除全部' }, { do: 'press', key: 'Enter' }]);
    assert.equal(detail(again, 1).error, 'KEY_TARGET');
    assert.equal(g.doc.clicks.length, 1, 'one click, the one the step named');
});
test('F09: Enter goes to a text field (input, textarea, contenteditable) without being named, and the answer says who received it', async () => {
    for (const id of ['q', 't', 'ce']) {
        const f = fakeTab(DANGER);
        f.doc.getElementById(id).focus();
        const r = await f.run([{ do: 'press', key: 'Enter' }]);
        assert.equal(r.ok, true, `${id}: ${JSON.stringify(detail(r))}`);
        assert.equal(enters(f).length, 2, `${id}: down and up`);
        assert.equal(detail(r).tag, id === 'q' ? 'input' : id === 't' ? 'textarea' : 'div');
        assert.equal(windowListeners(f), 0);
    }
});
test('F09: Enter on an element the step names goes there — when that element has the focus, or something inside it does; while the focus is elsewhere the press waits and then fails, sending nothing', async () => {
    const f = fakeTab(DANGER);
    f.doc.getElementById('d').focus();
    const r = await f.run([{ do: 'press', key: 'Enter', text: '删除全部' }]);
    assert.equal(r.ok, true, JSON.stringify(detail(r)));
    assert.deepEqual(f.doc.clicks.map((c) => c.el.id), ['d'], 'the named control was activated');
    assert.equal(detail(r).tag, 'button');
    assert.equal(detail(r).label, '删除全部', 'what it was named by');
    const inner = fakeTab('<div id="w" class="ant-btn" tabindex="0" data-rect="0,0,100,24"><input id="i" data-rect="0,0,100,24"></div>');
    inner.doc.getElementById('i').focus();
    assert.equal((await inner.run([{ do: 'press', key: 'Enter', selector: '#w' }])).ok, true, 'the focus is inside the named element');
    const wrong = fakeTab(DANGER);
    wrong.doc.getElementById('q').focus();
    const no = await wrong.run([{ do: 'press', key: 'Enter', text: '删除全部', timeoutMs: 400 }]);
    assert.equal(detail(no).error, 'NOT_FOCUSED');
    assert.match(detail(no).message, /does not have the focus/);
    assert.equal(enters(wrong).length, 0);
    const late = fakeTab(DANGER);
    late.clock.after(300, () => late.doc.getElementById('d').focus());
    assert.equal((await late.run([{ do: 'press', key: 'Enter', text: '删除全部' }])).ok, true, 'the focus arrives while the press waits');
    const none = fakeTab(DANGER);
    assert.equal(detail(await none.run([{ do: 'press', key: 'Enter', text: '没有这个', timeoutMs: 300 }])).error, 'NOT_FOUND');
    const amb = fakeTab('<button data-rect="0,0,80,24">好</button><button data-rect="0,40,80,24">好</button>');
    assert.equal(detail(await amb.run([{ do: 'press', key: 'Enter', text: '好' }])).error, 'AMBIGUOUS');
});
test('F09: every key says who received it — Tab, Escape and the arrows too (the focus before the key, a tag, a role, a short label), and a key for a named element checks the focus like Enter', async () => {
    const f = fakeTab(DANGER);
    f.doc.getElementById('q').focus();
    const r = await f.run(['Tab', 'Escape', 'ArrowDown'].map((key) => ({ do: 'press', key })));
    assert.equal(r.ok, true);
    assert.deepEqual(r.steps.map((s) => s.detail.tag), ['input', 'input', 'input']);
    assert.equal(detail(r).role, 'textbox');
    const body = fakeTab(DANGER);
    assert.equal(detail(await body.run([{ do: 'press', key: 'Escape' }])).tag, 'body', 'nothing focused');
    const named = fakeTab(DANGER);
    named.doc.getElementById('q').focus();
    assert.equal(detail(await named.run([{ do: 'press', key: 'Escape', text: '删除全部', timeoutMs: 300 }])).error, 'NOT_FOCUSED', 'a key for an element is for that element');
    assert.equal(enters(named).length + named.callsOf('Input.dispatchKeyEvent').length, 0);
});
test('F09: Enter for a named element is still refused when it would log out or leave the site, and Enter on something INSIDE a log-out control is (F11)', async () => {
    const page = '<button id="lo">安全退出<span id="t" tabindex="0" data-rect="200,0,14,14">x</span></button><a id="away" href="https://other.example/x">外站</a>';
    const f = fakeTab(page);
    f.doc.getElementById('t').focus();
    const r = await f.run([{ do: 'press', key: 'Enter', selector: '#t' }]);
    assert.equal(detail(r).error, 'LOGOUT_CONTROL');
    assert.equal(enters(f).length, 0);
    const g = fakeTab(page);
    g.doc.getElementById('away').focus();
    const k = await g.run([{ do: 'press', key: 'Enter', text: '外站' }]);
    assert.equal(detail(k).error, 'LINK_BLOCKED');
    assert.equal(g.doc.clicks.length, 0);
});
test('F09: the focus that moves between the look at the key and the key itself cancels the Enter in the page — it does not reach the control that took the focus', async () => {
    const f = fakeTab(DANGER);
    f.doc.getElementById('q').focus();
    const heard = hear(f, { d: f.doc.getElementById('d') }, ['keydown', 'click']);
    hookBefore(f, before.key, () => f.doc.getElementById('d').focus());
    const r = await f.run([{ do: 'press', key: 'Enter' }]);
    assert.equal(detail(r).error, 'NOT_FOCUSED');
    assert.match(detail(r).message, /cancelled in the page/);
    assert.deepEqual(heard, [], 'the dangerous button heard nothing');
    assert.equal(f.doc.clicks.length, 0);
    assert.equal(windowListeners(f), 0);
    const ok = fakeTab(DANGER);
    ok.doc.getElementById('q').focus();
    const heardOk = hear(ok, { q: ok.doc.getElementById('q') }, ['keydown']);
    assert.equal((await ok.run([{ do: 'press', key: 'Enter' }])).ok, true);
    assert.deepEqual(heardOk, ['q:keydown'], 'an undisturbed Enter is heard');
});

// ---- F07: "finished" means nothing more will be sent; F16: a press that went out comes up whatever became of its answer
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const realClock = { now: Date.now, sleep: wait };
test('F07: after an abort runSteps returns only when the press that was on its way has come up — a caller that takes its interception off on the return never meets a release', async () => {
    const f = fakeTab('<button id="b" data-rect="10,10,80,30">下架</button>');
    const done = [];
    const real = f.tab.send;
    f.tab.send = async (method, params, opts) => {
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') await wait(300); // the browser is slow to take it
        const r = await real(method, params, opts);
        if (method === 'Input.dispatchMouseEvent' && params.type !== 'mouseMoved') done.push(params.type);
        return r;
    };
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 100);
    const r = await f.run([{ do: 'click', text: '下架' }], { ...realClock, signal: ac.signal });
    assert.equal(r.stopReason, 'aborted');
    assert.deepEqual(done, ['mousePressed', 'mouseReleased'], 'both had gone out by the time runSteps returned');
    assert.equal(r.cleanup, undefined, 'and nothing is left open');
    // the same for a key
    const g = fakeTab('<input id="q" data-rect="0,0,100,24">');
    g.doc.getElementById('q').focus();
    const keys = [];
    const realG = g.tab.send;
    g.tab.send = async (method, params, opts) => {
        if (method === 'Input.dispatchKeyEvent' && params.type !== 'keyUp') await wait(300);
        const x = await realG(method, params, opts);
        if (method === 'Input.dispatchKeyEvent') keys.push(params.type);
        return x;
    };
    const bc = new AbortController();
    setTimeout(() => bc.abort(), 100);
    const k = await g.run([{ do: 'press', key: 'Escape' }], { ...realClock, signal: bc.signal });
    assert.equal(k.stopReason, 'aborted');
    assert.deepEqual(keys, ['rawKeyDown', 'keyUp'], 'a key that went down has come up before the return');
});
test('F07: a press whose release never comes back does not hold the run for ever — it waits gestureWaitMs, and says so in the result; a release that was sent and never answered is said too', async () => {
    const f = fakeTab('<button id="b" data-rect="10,10,80,30">下架</button>');
    const real = f.tab.send;
    f.tab.send = (method, params, opts) => (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased' ? new Promise(() => {}) : real(method, params, opts));
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 100);
    const t0 = Date.now();
    const r = await f.run([{ do: 'click', text: '下架', timeoutMs: 8000 }], { ...realClock, signal: ac.signal, limits: { gestureWaitMs: 150, minCallMs: 100 } });
    assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
    assert.equal(r.stopReason, 'aborted');
    assert.equal(r.cleanup.gestureOpen, true);
    assert.match(r.cleanup.note, /its release did not come back within 150 ms/);
    const g = fakeTab('<button id="b" data-rect="10,10,80,30">下架</button>');
    const realG = g.tab.send;
    g.tab.send = (method, params, opts) => (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased' ? new Promise(() => {}) : realG(method, params, opts));
    const k = await g.run([{ do: 'click', text: '下架', timeoutMs: 300 }], { ...realClock, limits: { minCallMs: 100 } });
    assert.equal(detail(k).error, 'CDP_TIMEOUT');
    assert.equal(k.cleanup.gestureOpen, true);
    assert.match(k.cleanup.note, /was sent and its answer never came back/);
});
test('F16: a press that went out comes up even when its answer is late or lost — the release is sent, the step fails honestly, the key likewise', async () => {
    const f = fakeTab('<button id="b" data-rect="10,10,80,30">下架</button>');
    const sent = [];
    const real = f.tab.send;
    f.tab.send = async (method, params, opts) => {
        if (method === 'Input.dispatchMouseEvent') sent.push(params.type);
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') await wait(1200); // acknowledged after its deadline
        return real(method, params, opts);
    };
    const r = await f.run([{ do: 'click', text: '下架' }], { ...realClock, limits: { minCallMs: 200, stepTimeoutMs: 600 } });
    assert.equal(r.ok, false);
    assert.equal(detail(r).error, 'CDP_TIMEOUT');
    assert.equal(detail(r).dispatched, true);
    assert.deepEqual(sent, ['mouseMoved', 'mousePressed', 'mouseReleased'], 'the release went out although the press was never answered in time');
    await wait(1300);
    const g = fakeTab('<input id="q" data-rect="0,0,100,24">');
    g.doc.getElementById('q').focus();
    const keys = [];
    const realG = g.tab.send;
    g.tab.send = async (method, params, opts) => {
        if (method === 'Input.dispatchKeyEvent') keys.push(params.type);
        if (method === 'Input.dispatchKeyEvent' && params.type === 'rawKeyDown') await wait(1200);
        return realG(method, params, opts);
    };
    const k = await g.run([{ do: 'press', key: 'Escape' }], { ...realClock, limits: { minCallMs: 200, stepTimeoutMs: 600 } });
    assert.equal(k.ok, false);
    assert.equal(detail(k).error, 'CDP_TIMEOUT');
    assert.deepEqual(keys, ['rawKeyDown', 'keyUp'], 'the key-up went out although the key-down was never answered in time');
    await wait(1300);
});
test('F16: a press that was refused before it was sent (the run had been stopped) is not followed by a release of something that never went down', async () => {
    const f = fakeTab(OPENER);
    f.doc.getElementById('del').addEventListener('mouseenter', () => f.emit('Page.windowOpen', { url: 'https://x.example/' }));
    const r = await f.run([{ do: 'click', text: '删除' }]);
    assert.equal(r.stopReason, 'window-opened');
    assert.deepEqual(f.callsOf('Input.dispatchMouseEvent').map((m) => m.type), ['mouseMoved'], 'no press, so no release');
});

// ------------------------------------------------------------------------------------------------ review round: F04, F08, F10, F18, F19, F22, F23
test('F04: a native dialog\'s message is page text and never copied — only its length, whatever it says (a shop, a product, a phone number, a price)', async () => {
    for (const [type, message] of [
        ['confirm', '确认下架「夏季新款连衣裙」吗？'], ['alert', '库存不足：夏季新款连衣裙'], ['alert', '手机号 13800138000 已存在'], ['alert', '小明的旗舰店余额 ¥1999.50'],
        ['prompt', '请输入张三的备注'], ['alert', 'OK'], ['confirm', '确定删除吗？'], ['alert', '这是一段很长很长的提示文字这是一段很长很长的提示文字包含店铺名'],
    ]) {
        const f = fakeTab(OPENER);
        wireDialog(f, type, message);
        const lines = [];
        const r = await f.run([{ do: 'click', text: '删除', dialog: 'dismiss' }], { log: (l) => lines.push(l) });
        assert.deepEqual(r.dialogs, [{ type, policy: 'dismiss', at: 0, message: `[${Array.from(message).length} chars]` }], message);
        assert.equal(JSON.stringify(r).includes(message.slice(0, 4)), false, message);
        assert.equal(lines.join('\n').includes(message.slice(0, 4)), false);
    }
});
test('F10: the driver never switches the Page domain off — a caller that listens to Page events (capture will) must not find its listener dead after a run', async () => {
    const f = fakeTab(BTN);
    await f.run([{ do: 'click', text: '甲' }]);
    assert.equal(f.calls[0].method, 'Page.enable');
    assert.equal(f.sendCount('Page.disable'), 0);
    for (const extra of [{ network: 'enable', focusEmulation: true }, { focusEmulation: false }]) {
        const g = fakeTab(BTN);
        g.doc.visibilityState = 'hidden';
        await g.run([{ do: 'click', text: '甲' }], extra);
        assert.equal(g.sendCount('Page.disable'), 0, JSON.stringify(extra));
    }
    const h = fakeTab(BTN);
    const ac = new AbortController();
    ac.abort();
    await h.run([{ do: 'click', text: '甲' }], { signal: ac.signal });
    const k = fakeTab(BTN);
    k.fail.set('Page.enable', { error: new Error('nope') });
    await k.run([{ do: 'wait', ms: 1 }]);
    for (const tab of [h, k]) assert.equal(tab.sendCount('Page.disable'), 0);
});

test('F08: waitIdle with network "assume" and a Network domain that is not on is NETWORK_BLIND, not a false "idle" — a probe (a fetch of a data: URL) that the browser does not report says so', async () => {
    const f = fakeTab('<button id="a" data-rect="10,10,80,30">甲</button>');
    f.networkEnabled = false; // the caller said it had enabled the domain and had not
    f.doc.getElementById('a').addEventListener('click', () => { f.request('slow'); }); // (not reported either)
    const r = await f.run([{ do: 'click', text: '甲' }, { do: 'waitIdle', quietMs: 300 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r, 1).error, 'NETWORK_BLIND');
    assert.match(detail(r, 1).message, /cannot see this tab's requests/);
    assert.equal(r.steps[0].ok, true, 'the steps that do not wait for the network are not affected');
    const probes = f.callsOf('Runtime.evaluate').filter((c) => /dy-probe-/.test(c.expression));
    assert.equal(probes.length, 2, 'both probes were tried before the page was called blind');
    assert.match(probes[0].expression, /fetch\(location\.origin \+ '\/dy-probe-[a-z0-9]+', \{ cache: 'only-if-cached', mode: 'same-origin' \}\)/);
    assert.match(probes[1].expression, /fetch\('data:text\/plain,dy-probe-[a-z0-9]+'\)/);
});
test('F08: the probe is asked the way that costs the page nothing first — a same-origin fetch that is only answered from the cache, never the network — and a page whose CSP allows it is not called blind', async () => {
    const f = fakeTab(BTN);
    const r = await f.run([{ do: 'waitIdle', quietMs: 300 }]);
    assert.equal(r.ok, true);
    assert.equal(f.callsOf('Runtime.evaluate').filter((c) => /dy-probe-/.test(c.expression)).length, 1, 'reported at once: one call, no second');
    // a page whose CSP (connect-src 'self') blocks a data: fetch: the first probe is the one that gets through
    const csp = fakeTab(BTN);
    csp.csp = 'self';
    assert.equal((await csp.run([{ do: 'waitIdle', quietMs: 300 }])).ok, true);
    assert.equal(csp.callsOf('Runtime.evaluate').filter((c) => /dy-probe-/.test(c.expression)).length, 1);
    // a site that lets only the data: probe through is found by the second
    const onlyData = fakeTab(BTN);
    const real = onlyData.tab.send;
    onlyData.tab.send = (method, params, opts) => (method === 'Runtime.evaluate' && /only-if-cached/.test(params.expression) ? Promise.resolve({ result: { value: 1 } }) : real(method, params, opts));
    assert.equal((await onlyData.run([{ do: 'waitIdle', quietMs: 300 }])).ok, true, 'the first probe was not reported, the second was');
    assert.equal(onlyData.callsOf('Runtime.evaluate').filter((c) => /dy-probe-/.test(c.expression)).length, 1, '(the wrapper answered the first without reaching the fake)');
    // a CSP that lets nothing through is blind to the probe, and says NETWORK_BLIND (the caller can give network "enable")
    const none = fakeTab(BTN);
    none.csp = 'none';
    assert.equal(detail(await none.run([{ do: 'waitIdle', quietMs: 300 }])).error, 'NETWORK_BLIND');
    const viaEnable = fakeTab(BTN);
    viaEnable.csp = 'none';
    assert.equal((await viaEnable.run([{ do: 'waitIdle', quietMs: 300 }], { network: 'enable' })).ok, true, 'the run enables the domain itself: nothing to probe');
});
test('F08: with the domain on, the probe is invisible — its own request is not counted, waitIdle works as before; no script without waitIdle, and no "enable" run, sends one', async () => {
    const f = fakeTab(BTN);
    const r = await f.run([{ do: 'waitIdle', quietMs: 300 }]);
    assert.equal(r.ok, true);
    assert.deepEqual([detail(r).requests, detail(r).inflight], [0, 0]);
    assert.equal(r.requests, 0, 'the probe is not among the requests the run saw');
    const g = fakeTab(BTN);
    await g.run([{ do: 'click', text: '甲' }, { do: 'waitFor', text: '乙' }]);
    assert.equal(g.callsOf('Runtime.evaluate').filter((c) => /dy-probe-/.test(c.expression)).length, 0, 'nothing to wait for the network: nothing asked');
    const h = fakeTab(BTN);
    h.networkEnabled = false;
    const e = await h.run([{ do: 'waitIdle', quietMs: 300 }], { network: 'enable' });
    assert.equal(e.ok, true, 'the run enables the domain itself');
    assert.equal(h.callsOf('Runtime.evaluate').filter((c) => /dy-probe-/.test(c.expression)).length, 0);
    const t0 = f.clock.now();
    const slow = fakeTab(BTN);
    slow.clock.after(200, () => slow.request('x'));
    slow.clock.after(900, () => slow.finish('x'));
    assert.equal((await slow.run([{ do: 'waitIdle', quietMs: 300 }])).ok, true);
    assert.ok(f.clock.now() >= t0);
});
test('F08: a probe that cannot be asked (the page does not answer the call) is blind too — fail closed — and a lost connection is not hidden by it', async () => {
    const f = fakeTab(BTN);
    const real = f.tab.send;
    f.tab.send = (method, params, opts) => (method === 'Runtime.evaluate' && /dy-probe-/.test(params.expression) ? Promise.reject(new Error('Cannot find context with specified id')) : real(method, params, opts));
    const r = await f.run([{ do: 'waitIdle', quietMs: 300 }]);
    assert.equal(detail(r).error, 'NETWORK_BLIND');
    const g = fakeTab(BTN);
    const realG = g.tab.send;
    g.tab.send = (method, params, opts) => (method === 'Runtime.evaluate' && /dy-probe-/.test(params.expression) ? Promise.reject(new DyError('CDP_CLOSED', 'closed')) : realG(method, params, opts));
    const k = await g.run([{ do: 'waitIdle', quietMs: 300 }]);
    assert.equal(k.stopReason, 'connection-lost');
});

test('F18: a response whose headers came and whose body nobody reads (no loadingFinished) stops holding waitIdle after a grace — one that is still waiting for its headers never does', async () => {
    const f = fakeTab(BTN);
    f.clock.after(100, () => { f.request('beacon'); f.response('beacon'); }); // fetch(url, { keepalive }), a body that is never read
    const r = await f.run([{ do: 'waitIdle', quietMs: 300, timeoutMs: 8000 }], { limits: { bodyGraceMs: 1000 } });
    assert.equal(r.ok, true, JSON.stringify(detail(r)));
    assert.ok(r.steps[0].ms >= 1100 && r.steps[0].ms < 1800, `the grace is counted from the response: ${r.steps[0].ms}`);
    assert.equal(detail(r).requests, 1);
    const g = fakeTab(BTN);
    g.clock.after(100, () => g.request('waiting'));
    const s = await g.run([{ do: 'waitIdle', quietMs: 300, timeoutMs: 4000 }], { limits: { bodyGraceMs: 1000 } });
    assert.equal(detail(s).error, 'NOT_IDLE', 'no response yet: in flight for as long as it takes');
    const h = fakeTab(BTN);
    h.clock.after(100, () => { h.request('done'); h.response('done'); h.clock.after(200, () => h.finish('done')); });
    const d = await h.run([{ do: 'waitIdle', quietMs: 300 }]);
    assert.equal(d.ok, true);
    assert.ok(d.steps[0].ms < 1000, 'a body that finishes quickly is what it always was');
    const dflt = fakeTab(BTN);
    dflt.clock.after(100, () => { dflt.request('b'); dflt.response('b'); });
    const x = await dflt.run([{ do: 'waitIdle', quietMs: 300, timeoutMs: 8000 }]);
    assert.ok(x.steps[0].ms >= 2000 && x.steps[0].ms < 2600, `the default grace is 2 s: ${x.steps[0].ms}`);
});

test('F19: the time of a run includes its teardown, and the teardown is bounded as a whole — a tab that answers nothing cannot hold the end of the run for the sum of its waits', async () => {
    const f = fakeTab(BTN);
    f.doc.visibilityState = 'hidden';
    f.doc.focusedWindow = false;
    const real = f.tab.send;
    const hangs = (method, params) => (method === 'Emulation.setFocusEmulationEnabled' && params.enabled === false) || (method === 'Page.setInterceptFileChooserDialog' && params.enabled === false) || method === 'Network.disable';
    f.tab.send = (method, params, opts) => (hangs(method, params) ? new Promise(() => {}) : real(method, params, opts));
    const t0 = Date.now();
    const r = await f.run([{ do: 'click', text: '甲' }], { ...realClock, network: 'enable', limits: { teardownMs: 400 } });
    const wall = Date.now() - t0;
    assert.ok(wall < 2500, `the calls that never answer were bounded together: ${wall} ms`);
    assert.ok(r.teardownMs >= 300 && r.teardownMs < 2000, `teardownMs ${r.teardownMs}`);
    assert.ok(r.ms >= r.teardownMs, 'result.ms holds it');
    assert.ok(Math.abs(wall - r.ms) < 300, `result.ms ${r.ms} is what the caller waited (${wall})`);
    assert.equal(r.cleanup.focusEmulationOff, false);
    assert.equal(r.cleanup.fileChooserInterceptOff, false);
    assert.equal(r.cleanup.networkOff, false);
    await wait(100);
    const ok = await fakeTab(BTN).run([{ do: 'wait', ms: 1 }]);
    assert.equal(ok.teardownMs, 0, 'a quiet teardown costs nothing');
    assert.equal(ok.cleanup, undefined);
});

test('F22: onStep gets a start and an end for every step, with the step that is running known while it runs — and an onStep that throws does not stop the run', async () => {
    const f = fakeTab(BTN);
    const events = [];
    const r = await f.run([{ do: 'click', text: '甲', note: 'first' }, { do: 'wait', ms: 10 }], { onStep: (e) => events.push(e) });
    assert.equal(r.ok, true);
    assert.deepEqual(events.map((e) => `${e.phase}:${e.i}:${e.do}`), ['start:0:click', 'end:0:click', 'start:1:wait', 'end:1:wait']);
    assert.equal(events[0].note, 'first');
    assert.equal(events[0].startedAt, r.steps[0].startedAt);
    assert.equal(events[1].rec, r.steps[0], 'the record is the one in the result');
    assert.equal(events[1].ok, true);
    const g = fakeTab(BTN);
    const k = await g.run([{ do: 'click', text: '甲' }], { onStep: () => { throw new Error('the writer is gone'); } });
    assert.equal(k.ok, true);
    // a step that fails: its end event says so; the steps after it have no events
    const h = fakeTab(BTN);
    const ev = [];
    await h.run([{ do: 'click', text: '没有', timeoutMs: 300 }, { do: 'wait', ms: 1 }], { onStep: (e) => ev.push(`${e.phase}:${e.i}:${e.ok ?? ''}`) });
    assert.deepEqual(ev, ['start:0:', 'end:0:false']);
});
test('F22: every step has startedAt, endedAt and the ids of the requests the browser reported during it (ids only — no URL), so what an interception recorded can be laid against the step', async () => {
    const f = fakeTab(BTN);
    f.doc.getElementById('a').addEventListener('click', () => { f.request('req-1'); f.request('req-2'); f.request('sse', 'EventSource'); });
    const r = await f.run([{ do: 'click', text: '甲' }, { do: 'wait', ms: 500 }, { do: 'click', text: '乙' }]);
    assert.deepEqual(r.steps.map((s) => s.requestIds), [['req-1', 'req-2'], [], []]);
    for (const s of r.steps) { assert.ok(Number.isFinite(s.startedAt) && Number.isFinite(s.endedAt) && s.endedAt >= s.startedAt, JSON.stringify(s)); }
    assert.equal(r.steps[1].endedAt - r.steps[1].startedAt, r.steps[1].ms);
    assert.ok(r.steps[1].startedAt >= r.steps[0].endedAt);
    const g = fakeTab(BTN);
    g.doc.getElementById('a').addEventListener('click', () => { g.request('has space and a URL http://x/?token=SECRET'); for (let i = 0; i < 300; i += 1) g.request(`r${i}`); });
    const k = await g.run([{ do: 'click', text: '甲' }]);
    assert.equal(k.steps[0].requestIds.length, 100, 'at most 100 ids per step');
    assert.equal(JSON.stringify(k).includes('SECRET'), false, 'an id that is not a plain id is dropped');
});
test('F22: limits.maxTotalMs caps the run whatever the script says — a script that declares ten minutes ends at the cap, with script-timeout', async () => {
    const f = fakeTab(BTN);
    const r = await f.run({ totalTimeoutMs: 600_000, steps: [{ do: 'waitFor', text: '不会出现', timeoutMs: 60000 }] }, { limits: { maxTotalMs: 1500 } });
    assert.equal(r.stopReason, 'script-timeout');
    assert.ok(r.ms >= 1400 && r.ms < 2500, `${r.ms}`);
    const g = fakeTab(BTN);
    const k = await g.run({ totalTimeoutMs: 600_000, steps: [{ do: 'waitFor', text: '不会出现', timeoutMs: 60000 }] }, { limits: { maxTotalMs: 1500, totalTimeoutMs: 100_000 } });
    assert.equal(k.stopReason, 'script-timeout');
    const h = fakeTab(BTN);
    assert.equal((await h.run([{ do: 'wait', ms: 1000 }], { limits: { maxTotalMs: 5000 } })).ok, true, 'a cap that is not reached changes nothing');
});

test('F23: a pushState or a navigation to a path that logs out — by the word in it, whatever the site — stops the run like a logout page does', async () => {
    for (const path of ['/aff/logout/', '/passport/Logout?next=x', '/ffa/x/logout-now']) {
        const f = fakeTab(BTN);
        f.clock.after(300, () => f.navigate(path, { within: true }));
        const r = await f.run([{ do: 'waitFor', text: '不会出现', timeoutMs: 5000 }]);
        assert.equal(r.stopReason, 'logout-page', path);
        assert.ok(r.steps[0].ms < 2000);
        const g = fakeTab(BTN);
        g.clock.after(300, () => g.navigate(path));
        assert.equal((await g.run([{ do: 'waitFor', text: '不会出现', timeoutMs: 5000 }])).stopReason, 'logout-page', `${path} as a navigation`);
    }
    const ok = fakeTab(BTN);
    ok.clock.after(300, () => ok.navigate('/ffa/mshop/list?from=logout', { within: true }));
    assert.equal((await ok.run([{ do: 'wait', ms: 600 }])).ok, true, 'the word in a query string is not a path');
});

// ---- the reviewers' gap tests (each passes on the driver and fails on the mutant it was written for)
const FXG = { doc: { url: 'https://fxg.jinritemai.com/ffa/mshop/homepage/index' } };
test('L05: when the main frame id is not known (Page.getFrameTree failed), a navigation of a child frame is not taken for the page leaving', async () => {
    const f = fakeTab('<button id="b" data-rect="10,10,80,30">删除</button><button id="c" data-rect="10,60,80,30">下一步</button>', FXG);
    f.fail.set('Page.getFrameTree', { error: new Error('no frame tree') });
    f.doc.getElementById('b').addEventListener('click', () => f.emit('Page.frameNavigated', { frame: { id: 'child', parentId: 'main', url: 'https://ads.example/x' } }));
    const r = await f.run([{ do: 'click', text: '删除' }, { do: 'click', text: '下一步' }]);
    assert.equal(r.ok, true, JSON.stringify(r.stopReason));
});
test('L03: a same-document navigation (pushState) to a logout page while a step only waits stops the run', async () => {
    const f = fakeTab('<button id="b">删除</button>', FXG);
    f.clock.after(300, () => f.navigate('/ffa/govern-order-report/order_entry', { within: true }));
    const r = await f.run([{ do: 'waitFor', text: '不会出现', timeoutMs: 5000 }]);
    assert.equal(r.stopReason, 'logout-page');
    assert.ok(r.steps[0].ms < 2000);
});

test('F01: a guard that meets an error while it decides cancels the press — it does not let it through', async () => {
    const f = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button>');
    const heard = hear(f, { a: f.doc.getElementById('a') });
    hookBefore(f, before.press, () => { f.doc.querySelectorAll = () => { throw new Error('the page broke its own DOM'); }; });
    const r = await f.run([{ do: 'click', text: '下架' }]);
    assert.equal(detail(r).error, 'MOVED');
    assert.deepEqual(heard, []);
});
test('F02: the text that arrives at the editing host around the field the step named (a role=textbox inside a contenteditable) is meant for that field; at another field it is not', async () => {
    const page = '<div id="host" contenteditable="true" data-rect="0,0,300,40"><span id="inner" role="textbox" data-rect="10,5,100,24">x</span></div><input id="other" data-rect="0,100,100,24">';
    const q = { kind: 'input', selector: '#inner' };
    const f = fakeTab(page);
    assert.equal(f.page.call('prepare-type', { q, clear: false, arm: true }).armed, true);
    f.doc.active = f.doc.getElementById('host'); // the browser's editing host is what has the focus, and what the text is addressed to
    assert.equal(f.doc.insertText('abc'), true);
    assert.deepEqual(f.page.call('disarm', {}), { ok: true, armed: true, seen: 1, blocked: 0 });
    assert.match(f.doc.getElementById('host').textContent, /abc/);
    const g = fakeTab(page);
    assert.equal(g.page.call('prepare-type', { q, clear: false, arm: true }).armed, true);
    g.doc.getElementById('other').focus();
    assert.equal(g.doc.insertText('abc'), false, 'cancelled in the page');
    assert.deepEqual(g.page.call('disarm', {}), { ok: true, armed: true, seen: 1, blocked: 1 });
    assert.equal(g.doc.getElementById('other').value, '');
});
test('F08: a probe whose report comes a little after the call answered is still seen — the driver waits up to netProbeMs for it', async () => {
    const f = fakeTab(BTN);
    f.networkEnabled = false;
    const real = f.tab.send;
    f.tab.send = async (method, params, opts) => {
        const x = await real(method, params, opts);
        const probe = /(dy-probe-[a-z0-9]+)/.exec(params?.expression ?? '');
        if (method === 'Runtime.evaluate' && probe) f.clock.after(120, () => f.emit('Network.requestWillBeSent', { requestId: 'p', type: 'Fetch', request: { method: 'GET', url: `data:text/plain,${probe[1]}` } }));
        return x;
    };
    const r = await f.run([{ do: 'waitIdle', quietMs: 300 }]);
    assert.equal(r.ok, true, JSON.stringify(detail(r)));
    assert.equal(r.requests, 0, 'the probe is not one of the page\'s requests');
});
test('a check whose press the browser refused says that a press went out (dispatched), as a click does', async () => {
    const f = fakeTab(rows('1001'));
    hookBefore(f, before.press, () => { throw new Error('Input.dispatchMouseEvent: Cannot dispatch'); });
    const r = await f.run([{ do: 'check', row: { containing: '1001' }, timeoutMs: 300 }]);
    assert.equal(r.ok, false);
    assert.equal(detail(r).dispatched, true);
    assert.equal(windowListeners(f), 0);
});

test('F01: the guard is read back even when the script\'s time ran out while the press was going down — the disarm is not cut to the time the script has left', async () => {
    const f = fakeTab('<button id="a" data-rect="10,10,80,30">下架</button>');
    const real = f.tab.send;
    f.tab.send = async (method, params, opts) => {
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') { const x = await real(method, params, opts); f.clock.advance(1_000_000); return x; }
        if (method === 'Runtime.evaluate' && /\("disarm"/.test(params.expression)) await wait(10); // (a page that takes a few milliseconds to answer)
        return real(method, params, opts);
    };
    const r = await f.run([{ do: 'click', text: '下架' }]);
    assert.equal(r.steps[0].ok, true, JSON.stringify(r.steps[0]));
    assert.equal(f.callsOf('Runtime.evaluate').filter((c) => /\("disarm"/.test(c.expression)).length, 1);
    assert.equal(windowListeners(f), 0);
});
