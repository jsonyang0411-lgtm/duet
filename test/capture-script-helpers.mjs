// Shared by the capture --script tests (not a test file: no ".test." in the name). Everything here is a stand-in: no browser, no network.
//
// The page driver is never run for real in these tests: capture is handed a stand-in over it (`ctx.pageDriver`: the real parser and helpers, which are pure, and a runSteps that
// records what capture asked of it and does what the test says). What the real driver does with a page is src/page-driver.mjs's own tests and the real-browser table (tools/capture-e2e.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import * as realDriver from '../src/page-driver.mjs';
import { LOCK_DIR, miniChrome, runCapture } from './capture-helpers.mjs';

export const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-capture-script-'));
let counter = 0;
const next = () => { counter += 1; return counter; };

/** A script file in the tests' own directory: `content` is the JSON text, or a value that is turned into it. */
export function scriptFile(content, name = `script-${next()}.json`) {
    const file = path.join(DIR, name);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
}

/** A script that only looks, and one that acts (a click on a row's delete button and its confirmation); both with a total time limit that fits a 50 s window. */
export const LOOK = Object.freeze({ version: 1, totalTimeoutMs: 20_000, steps: [{ do: 'survey' }, { do: 'waitFor', text: '商品管理' }] });
export const ACT = Object.freeze({ version: 1, totalTimeoutMs: 20_000, steps: [{ do: 'waitFor', text: '商品管理' }, { do: 'click', text: '删除', row: { containing: '1001' } }, { do: 'click', text: '确定', within: { dialog: true } }] });

/** What the driver answers when a script went through: the shape of src/page-driver.mjs's result. */
export const DONE = Object.freeze({
    ok: true,
    steps: [
        { i: 0, do: 'waitFor', ok: true, ms: 12, detail: { matched: 1, waitedMs: 10 } },
        { i: 1, do: 'click', ok: true, ms: 51, note: 'open the confirm', detail: { tag: 'a', label: '删除', inRow: true, inDialog: false, via: 'trusted', dispatched: true, matched: 1 } },
        { i: 2, do: 'click', ok: true, ms: 49, detail: { tag: 'button', role: 'button', label: '确定', inRow: false, inDialog: true, via: 'trusted', dispatched: true, matched: 1 } },
    ],
    page: { visibility: 'hidden', focused: false, focusEmulation: true },
    requests: 1,
    ms: 140,
});

/**
 * The stand-in over the page driver. `events` gets 'parseSteps' / 'tabFromConnection' / 'runSteps' as they happen (a test merges its own events into the same array to see the order);
 * `calls` is what runSteps was called with; `run(o)` is what the driver does while it runs (it may use `o.signal`, `o.log`, and the page model of the test).
 */
export function fakeDriver({ events = [], run = async () => ({ ...DONE }) } = {}) {
    const calls = [];
    const tabs = [];
    return {
        calls, events, tabs,
        pageDriver: {
            parseSteps: (text, o) => { events.push('parseSteps'); return realDriver.parseSteps(text, o); },
            tabFromConnection: (conn, ...rest) => { events.push('tabFromConnection'); const tab = { fakeTab: true, conn, rest }; tabs.push(tab); return tab; },
            runSteps: async (o) => { events.push('runSteps'); calls.push(o); return run(o); },
        },
    };
}

/** The arguments of a --url run with --block-writes and a window of 50 s after arming (60 s less 10 s). */
export const scriptArgv = (file, extra = []) => ['--url', '/a/b', '--block-writes', '--seconds', '60', '--arm-after', '10', '--script', file, ...extra];

/** A run that must be refused before anything is opened: what it said, and whether the transport was asked for, and whether the --out file exists. */
export async function noBrowser(argv, { out = true, pageDriver } = {}) {
    let touched = false;
    const err = [];
    const outFile = path.join(DIR, `never-${next()}.json`);
    const code = await main(['capture', '--site', 'fxg', ...(out ? ['--out', outFile] : []), ...argv], {
        stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, lockDir: LOCK_DIR,
        makeTransport: () => { touched = true; return miniChrome().transport; },
        sleep: async () => {}, // (a run that is NOT refused, as a regression would make it, ends at once and fails the test on its exit code, instead of waiting out --seconds)
        ...(pageDriver ? { pageDriver } : {}),
    });
    return { code, err: err.join(''), touched, outFile, wrote: fs.existsSync(outFile) };
}

/** A run on the page model with a stand-in driver; `steps[i]` runs in place of the i-th wait of the run (see runCapture): the wait before arming, then the rest of the window. */
export async function runScript(argv, steps, opts = {}) {
    return runCapture(argv, steps ?? [async () => {}, async () => {}], opts);
}

/** The lines of a terminal text that start with a bracketed tag, in order. */
export const tagged = (text) => text.split('\n').filter((l) => /^\[[A-Z_]+\]/.test(l));
