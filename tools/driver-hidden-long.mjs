#!/usr/bin/env node
// tools/driver-hidden-long.mjs — how does a tab that has been covered by another tab for MINUTES behave, with and without the page driver's focus emulation?
//
// Chrome throttles the timers of a hidden page to once a second after a few seconds, and "intensively" (once a minute) after five minutes. The driver's
// `Emulation.setFocusEmulationEnabled` (focusEmulation: 'auto' switches it on for a covered tab and a script that acts on the page) is meant to undo that for the
// length of a run; this measures whether it does, after the tab has really been hidden for five and a half minutes. It takes about six minutes, so it is
// not part of tools/driver-e2e.mjs and not of `npm test`: run it by hand after a Chrome upgrade.
//
// It never touches the operator's Chrome-Debug (port 9222) or any site: it starts its OWN throwaway headless Chrome (a fresh temp profile, a port Chrome
// picks itself), serves the page from 127.0.0.1, kills the browser and removes the profile on every exit path (normal end, failure, SIGINT / SIGTERM /
// SIGHUP), and says whether any process of its browser is left.
//
//   node tools/driver-hidden-long.mjs [--seconds 330] [--chrome path]
//
// What it prints (one line per measurement): the page's zero-delay timer chain per second, how long a 300 ms timer took, what the page says about its own
// visibility / focus — in front, hidden 15 s without and with the emulation, hidden for --seconds without and with it, and finally the driver's own click in
// that long-hidden tab.

import os from 'node:os';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import { CdpConnection, evaluate } from '../src/cdp.mjs';
import { runSteps, tabFromConnection } from '../src/page-driver.mjs';
import { launchChrome, signalCleanup, startServer } from './driver-e2e.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const load = () => os.loadavg().map((x) => x.toFixed(1)).join('/');

// a chain of zero-delay timers (what a page that polls or debounces is made of), and the latency of a 300 ms timer
const INSTALL = '(() => { window.__c = { n: 0 }; (function tick() { window.__c.n += 1; setTimeout(tick, 0); })(); return true; })()';
const RATE = (ms) => `new Promise((resolve) => { const a = window.__c.n; const t = performance.now(); setTimeout(() => resolve({ perSecond: Math.round((window.__c.n - a) / ((performance.now() - t) / 1000)), vis: document.visibilityState, focus: document.hasFocus() }), ${ms}); })`;
const LATENCY = 'new Promise((resolve) => { const t = performance.now(); setTimeout(() => resolve(Math.round(performance.now() - t)), 300); })';

export async function main(argv, deps = {}) {
    const out = deps.out ?? ((s) => process.stdout.write(s));
    const err = deps.err ?? ((s) => process.stderr.write(s));
    let seconds = 330;
    let chromePath;
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--seconds') seconds = Number(argv[i += 1]);
        else if (argv[i] === '--chrome') chromePath = argv[i += 1];
        else if (argv[i] === '--help' || argv[i] === '-h') { out('node tools/driver-hidden-long.mjs [--seconds 330] [--chrome path]\n'); return 0; }
        else { err(`unknown argument ${argv[i]}\n`); return 2; }
    }
    if (!(seconds >= 20 && seconds <= 3600)) { err('--seconds must be from 20 to 3600 (Chrome\'s intensive throttling starts at 300)\n'); return 2; }
    if (/:9222\b/.test(process.env.DY_CDP_ENDPOINT ?? '')) { err('refusing to run with DY_CDP_ENDPOINT pointing at 9222: this tool starts its own browser\n'); return 2; }
    const server = await startServer();
    let chrome = null;
    // (the e2e tool's own handler: kills every browser this process launched, removes its profile, closes the server, exits 130)
    const onSignal = signalCleanup({ servers: [server] });
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, onSignal);
    let code = 0;
    const conns = [];
    try {
        chrome = await launchChrome(chromePath ? { chrome: chromePath } : {});
        out(`# Chrome ${chrome.version} (pid ${chrome.pid}), port ${chrome.port}, load ${load()}\n`);
        const openTab = async (url) => {
            const b = await CdpConnection.open(chrome.browserWs);
            const { targetId } = await b.send('Target.createTarget', { url });
            b.close();
            const conn = await CdpConnection.open(`ws://127.0.0.1:${chrome.port}/devtools/page/${targetId}`);
            conns.push(conn);
            for (let i = 0; i < 80; i += 1) { if (await evaluate(conn, 'window.__ready === true && document.readyState === "complete"').catch(() => false)) break; await sleep(100); }
            return conn;
        };
        const measure = async (conn, label) => {
            const rate = await evaluate(conn, RATE(3000), { timeoutMs: 20000 });
            const lat = await evaluate(conn, LATENCY, { timeoutMs: 20000 });
            out(`${label.padEnd(56)} timer chain ${String(rate.perSecond).padStart(5)}/s, a 300 ms timer fired after ${String(lat).padStart(4)} ms, page says ${rate.vis}/${rate.focus}  (load ${load()})\n`);
        };
        const emulate = (conn, enabled) => conn.send('Emulation.setFocusEmulationEnabled', { enabled });
        const page = await openTab(`${server.origin}/table.html`);
        await evaluate(page, INSTALL);
        await measure(page, 'in front (visible), just opened');
        await openTab('about:blank'); // another tab in front: the first one is hidden from now on
        const t0 = Date.now();
        const since = () => Math.round((Date.now() - t0) / 1000);
        await sleep(15_000);
        await measure(page, `hidden ${since()} s, no emulation`);
        await emulate(page, true);
        await measure(page, `hidden ${since()} s, emulation on`);
        await emulate(page, false);
        const wait = Math.max(0, seconds * 1000 - (Date.now() - t0));
        out(`(waiting ${Math.round(wait / 1000)} s more, the tab stays covered)\n`);
        await sleep(wait);
        await measure(page, `hidden ${since()} s, no emulation`);
        await emulate(page, true);
        await measure(page, `hidden ${since()} s, emulation on (just switched on)`);
        await sleep(10_000);
        await measure(page, `hidden ${since()} s, emulation on (10 s later)`);
        await emulate(page, false);
        const t1 = Date.now();
        const r = await runSteps({ tab: tabFromConnection(page), network: 'enable', steps: [{ do: 'click', text: '下架', row: { containing: '1001' } }, { do: 'waitFor', text: 'off:1001' }] });
        out(`the driver in the tab hidden ${since()} s: ok=${r.ok}, ${Date.now() - t1} ms, steps ${JSON.stringify(r.steps.map((s) => [s.do, s.ok, s.ms, s.detail.error]))}, page ${JSON.stringify(r.page)}  (load ${load()})\n`);
        if (!r.ok) code = 1;
    } catch (e) {
        err(`FAILED: ${String(e?.stack ?? e).split('\n').slice(0, 3).join(' | ')}\n`);
        code = 1;
    } finally {
        for (const c of conns) { try { c.close(); } catch { /* gone */ } }
        server.close();
        if (chrome) {
            const c = await chrome.kill();
            out(`# cleanup: the browser was killed${c.removed ? ', its profile removed' : `; the profile ${chrome.profile} could NOT be removed (remove it by hand)`}; ${c.left.length ? `processes still mentioning the profile: ${c.left.join(', ')}` : 'no process of this tool\'s browser is left (checked with ps)'}\n`);
            if (!c.removed || c.left.length) code = code || 1;
        }
    }
    return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}
