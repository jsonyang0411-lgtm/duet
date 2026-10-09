// The page driver inside `capture --script`: what is settled before the browser is touched (the file, the script, the options it needs, the window it must fit in), the
// rule of the interception that belongs to a script (a request that would end the session), and the record the driver's result becomes in capture's file and on its
// terminal. Pure: no browser, no network, nothing printed — capture.mjs does the talking.
//
// What it must never do is let the driver's words become more than the driver's own discipline allows (src/page-driver.mjs: a result never holds page text, an input's
// value, a URL, a cookie or a header): the record is built field by field from a closed list, `detail` goes through the driver's own cleanDetail a second time, and a
// terminal line is one line however the driver wrote it.

import fs from 'node:fs';
import nodePath from 'node:path';
import { usageError } from './errors.mjs';
import { logoutPage } from './sites.mjs';

/** A script file is a few kilobytes of JSON. */
export const SCRIPT_MAX_BYTES = 256 * 1024;
/** What is kept back from the window after arming: a request the page sends late (a click's handler, a debounce, a retry) must still find the interception on. */
export const SCRIPT_TAIL_MS = 2000;
/** The name capture's findUncovered gives an open WebSocket: a message over it is no request, and it is recorded apart (blockWrites.websocketFrames). */
export const WEBSOCKET_KIND = 'open WebSocket';

/** Does a script whose total time limit is `totalMs` fit in a window of `windowMs`, less the tail? `budgetMs` is what the driver may use (never below 0). */
export function scriptFits(totalMs, windowMs) {
    const budgetMs = Math.max(0, windowMs - SCRIPT_TAIL_MS);
    return { fits: totalMs <= budgetMs, budgetMs };
}

// What EVERY script needs, whatever its steps (S2-01: the independent check of the first fix of SW-01). The driver answers each native dialog the page opens by itself — a confirm before a save, an auto-save, a session renewal —
// with Page.handleJavaScriptDialog: `accept` answers OK, the three other policies answer no (`stop`, the default, and `fail` end the run after that, `dismiss` goes on) — and the page then goes on with
// what its own code does next: a write on its No branch, what follows an alert. That is nothing the script's steps asked for, and nothing but the interception holds it back; so there is no kind of
// script that needs nothing. (The first fix of SW-01 counted `accept` and `dismiss` as acting and let `stop` and `fail` through: measured by the independent check, with nothing intercepting, a page that
// asked by itself and wrote on its No branch wrote under the default policy, under fail, after an alert and after a prompt, 4 of 4.)
const NATIVE_DIALOGS = 'the driver answers every native dialog the page opens by itself (a confirm before a save, an auto-save, a session renewal) and the page then goes on with what its own code does next (a write, perhaps, on its No branch), which only the interception is there to hold back';

/**
 * Is `out` the file `script` names (SW-07)? The same path as the system resolves it, or — when both files exist — the same device and inode (a symbolic link, a hard link, a path that goes round).
 * `stScript`: the stat of the script file. A file that is not there yet, a stat that fails, a directory and a stat that tells no inode are not the script (the paths decide then).
 */
function sameFile(out, script, stScript, statFile) {
    if (nodePath.resolve(String(out)) === nodePath.resolve(String(script))) return true;
    let o;
    try { o = statFile(out); } catch { return false; }
    return o.isFile() && Number.isFinite(stScript.ino) && stScript.ino !== 0 && o.ino === stScript.ino && o.dev === stScript.dev;
}

/**
 * Everything about `--script` that can be settled before anything is opened: the file (a regular file of at most SCRIPT_MAX_BYTES, and not the file `--out` names: the recording is written over that
 * one), the script (driver.parseSteps: the whole of it, with the index of every step that is wrong), and what EVERY script needs from the other options, whatever its steps and its dialog policy —
 * `--url` (the driver acts only in the background tab this run opens itself, never in a tab someone is using), `--block-writes` and `--out`, no `--keep-tab` — and a total time limit that fits in the
 * window after arming less the tail. Every refusal is a usage error (exit 2); nothing is opened, nothing is written.
 * Returns null without `--script`; otherwise { file, script, acts, windowMs, budgetMs, totalMs } — `acts`: whether the STEPS act on the page (a script whose steps only look is not one that needs less).
 * `driver`: parseSteps, actsOnPage, revealsPageText, DEFAULT_LIMITS (capture hands the real page driver, or the test's stand-in over it).
 */
export function prepareScript(opts, { driver, seconds, armAfter, blockWrites, statFile = fs.statSync, readFile = fs.readFileSync }) {
    const file = opts.script;
    if (file === undefined) {
        if (opts['script-despite-uncovered'] === true) throw usageError('--script-despite-uncovered goes with --script');
        return null;
    }
    if (typeof file !== 'string' || file.trim() === '') throw usageError('--script needs a file name');
    if (opts['script-despite-uncovered'] === true && !blockWrites) throw usageError('--script-despite-uncovered goes with --block-writes: nothing is intercepted without it, so nothing can be uncovered');
    if (!opts.url) {
        throw usageError('--script needs --url: the driver acts only in the background tab this run opens itself, never in a tab you are using',
            'Add --url <page> (a path or a URL on the site): the run opens that page in a tab of its own, drives it, and closes it.');
    }
    // (S2-01: what every script needs is told before the file is read — it does not depend on what the script says)
    if (!blockWrites) {
        throw usageError(`--script ${file}: a script needs --block-writes (every write the page sends is intercepted, recorded and failed), whatever its steps: ${NATIVE_DIALOGS}`,
            'Add --block-writes and --out <file>. This holds for a script whose steps only look (survey, waitFor, waitIdle, count, exists, wait) too: node tools/driver-check.mjs <file> checks a script offline.');
    }
    if (!opts.out) throw usageError(`--script ${file}: a script needs --out <file> (the requests the interception holds are recorded there), whatever its steps`);
    if (opts['keep-tab']) {
        throw usageError('--keep-tab cannot go with --script, whatever its steps: the page the script drove would stay alive with the interception off — a page that retries a request it saw fail completes it, and one whose native dialog the driver answered goes on with what it does next',
            'Without --keep-tab the run leaves that page under the interception and closes the tab.');
    }
    let st;
    try { st = statFile(file); } catch (err) { throw usageError(`--script ${file}: cannot read it (${err?.code ?? 'error'})`); }
    if (!st.isFile()) throw usageError(`--script ${file}: is not a regular file`);
    // (the recording is written over its --out file — a placeholder from the moment the run starts, the result when it ends —: a script that is its own --out would be gone, SW-07)
    if (sameFile(opts.out, file, st, statFile)) {
        throw usageError(`--script ${file}: --out ${opts.out} is the script file itself: the recording is written over its --out file, and the script would be gone`, 'Give --out another file.');
    }
    if (st.size > SCRIPT_MAX_BYTES) throw usageError(`--script ${file}: is ${st.size} bytes, more than the ${SCRIPT_MAX_BYTES} a script may have`, 'A script is a few kilobytes of JSON.');
    let text;
    try { text = readFile(file, 'utf8'); } catch (err) { throw usageError(`--script ${file}: cannot read it (${err?.code ?? 'error'})`); }
    if (Buffer.byteLength(text) > SCRIPT_MAX_BYTES) throw usageError(`--script ${file}: is more than ${SCRIPT_MAX_BYTES} bytes`, 'A script is a few kilobytes of JSON.');
    let script;
    try { script = driver.parseSteps(text); } catch (err) {
        // (the parser says which step of the script is wrong and why; it never ran anything)
        throw usageError(`--script ${file}: ${String(err?.message ?? err).replace(/^\[USAGE\] /, '')}`, 'Nothing was opened or run: a script is checked whole before the browser is touched.');
    }
    const steps = Array.isArray(script?.steps) ? script.steps : [];
    if (driver.revealsPageText(script) === true) {
        const at = steps.findIndex((s) => s?.do === 'survey' && s.reveal === true);
        throw usageError(`--script ${file}: ${at >= 0 ? `step ${at} (${steps[at]?.do})` : 'the script'} asks for the page's own words (reveal: true): what capture prints and records never carries page text`,
            'Take reveal out of the survey, or run the driver\'s own tools (tools/driver-e2e.mjs, a local page) for that.');
    }
    const acts = driver.actsOnPage(script) === true;
    // (every script runs after arming: the window is the one that is left then)
    const windowMs = (seconds - armAfter) * 1000;
    const declared = script?.options?.totalTimeoutMs;
    const totalMs = declared ?? driver.DEFAULT_LIMITS.totalTimeoutMs;
    const { fits, budgetMs } = scriptFits(totalMs, windowMs);
    if (!fits) {
        throw usageError(`--script ${file}: its total time limit (${totalMs} ms${declared === undefined ? ', the default: the script sets none' : ''}) does not fit in the ${windowMs / 1000} s left after arming (--seconds ${seconds} less --arm-after ${armAfter}), less the ${SCRIPT_TAIL_MS / 1000} s that late requests need`
            + (budgetMs > 0 ? ` — at most ${budgetMs} ms` : ' — that leaves no time for a script'),
        budgetMs > 0 ? 'Set "totalTimeoutMs" in the script to at most that, or raise --seconds.' : 'Raise --seconds.');
    }
    return { file, script, acts, windowMs, budgetMs, totalMs };
}

/**
 * Why the script must not start now — null when it may. In the order that matters: the run was interrupted; the tab is on a login page (a click there is not what the script was written
 * for: it could be a button of the single-sign-on page); the interception is not armed and confirmed, or the connection to the tab is gone, or there are items outside the interception that the run
 * named or could not check — an open WebSocket is not one (its messages are no requests: they are recorded apart) and `despite` (--script-despite-uncovered) lifts only this last condition.
 * `uncovered`: capture's own list ({ kind, … }). Every script runs under --block-writes (S2-01), so these conditions are always asked; a run that has not armed the interception is refused.
 */
export function scriptRefusal({ aborted = false, onLoginPage = false, armedConfirmed = false, lost = false, uncovered = [], despite = false } = {}) {
    if (aborted) return 'the run was interrupted';
    if (onLoginPage) return 'the tab this run opened is on a login page: a click there is not what the script was written for';
    if (!armedConfirmed) return 'the interception is not armed and confirmed (the browser did not answer the write patterns of the tab)';
    if (lost) return 'the connection to the tab was lost';
    const open = uncovered.filter((u) => u.kind !== WEBSOCKET_KIND);
    if (open.length > 0 && !despite) {
        return `${open.length} item(s) are outside the interception or could not be checked (${[...new Set(open.map((u) => u.kind))].join('; ')}): what they send is neither stopped nor seen; --script-despite-uncovered runs the script anyway`;
    }
    return null;
}

/**
 * Is this request one that a script's page must not make? A request of any method whose path says logout (the page ends the session: every tab of the user is logged out),
 * or a navigation (type Document) to a page seen to log the session out when it is opened (LOGOUT_PAGES, per site). The page driver refuses a link, a form or a control that
 * says so, but cannot stop a button whose own script sends the tab there; this is the answer, at the interception. Exported for tests.
 */
export function logoutRequest(url, siteId, resourceType) {
    let u;
    try { u = new URL(url); } catch { return null; }
    let path = u.pathname;
    try { path = decodeURIComponent(path); } catch { /* an escape that is no escape: the path as it is */ }
    if (/logout/i.test(path)) return { why: 'a request that says logout' };
    if (resourceType === 'Document' && logoutPage(siteId, url)) return { why: 'a page that logs the session out when it is opened' };
    return null;
}

// ---------------------------------------------------------------------------------------------------------------- what the driver says
/** One line of at most `max` characters: no control character, no line break (a line of the driver cannot start a line of capture's own, such as [ARMED]). */
const LINE_BREAKS = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f${String.fromCharCode(0x2028, 0x2029)}]+`, 'g'); // (the two Unicode line separators are not written in the source: they end a line of it)
export const oneLine = (s, max = 300) => String(s ?? '').replace(LINE_BREAKS, ' ').trim().slice(0, max);
const PAGE_VISIBILITY = Object.freeze(['visible', 'hidden', 'prerender', 'unloaded']);
const isCode = (s, max = 40) => typeof s === 'string' && s.length <= max && /^[a-z][a-z0-9-]*$/i.test(s);
const flag = (v) => typeof v === 'boolean';

/** One step of the driver's record: the closed list { i, do, ok, ms, detail, note? }, `detail` through the driver's own whitelist once more (its labels only when they are generic words). */
function stepRecord(s, index, driver) {
    const out = {
        i: Number.isInteger(s?.i) ? s.i : index,
        do: driver.STEP_TYPES.includes(s?.do) ? s.do : 'unknown',
        ok: s?.ok === true,
        ms: Number.isFinite(s?.ms) ? s.ms : 0,
        detail: s?.detail && typeof s.detail === 'object' ? driver.cleanDetail(s.detail, { own: [], reveal: false }) : {},
    };
    if (typeof s?.note === 'string') out.note = oneLine(s.note, 60);
    return out;
}

/**
 * What goes into capture's result as `driver` when the driver ran: { ok, stopReason, stoppedAt, notRun, error, steps, page, requests, dialogs?, cleanup? } — only fields of the
 * driver's own list, only values of the right kind, only the fields it gave (a field it did not give is not made up). Never a copy of the object: a driver that returns more
 * (a URL, a label, a value) is not trusted to have been careful. `driver`: STEP_TYPES, DIALOG_POLICIES, cleanDetail.
 */
export function driverRecord(r, driver) {
    if (!r || typeof r !== 'object') return { ok: false, stopReason: 'driver-error', error: 'the driver returned no result', steps: [] };
    const out = { ok: r.ok === true };
    if (isCode(r.stopReason, 32)) out.stopReason = r.stopReason;
    if (Number.isInteger(r.stoppedAt)) out.stoppedAt = r.stoppedAt;
    if (Number.isInteger(r.notRun)) out.notRun = r.notRun;
    if (typeof r.error === 'string') out.error = oneLine(r.error);
    out.steps = (Array.isArray(r.steps) ? r.steps : []).slice(0, 300).map((s, i) => stepRecord(s, i, driver));
    if (r.page && typeof r.page === 'object') {
        out.page = {
            // (the words document.visibilityState has — a closed list, REG-05: a short word of the page's own would have passed the shape of a code)
            ...(PAGE_VISIBILITY.includes(r.page.visibility) ? { visibility: r.page.visibility } : {}),
            ...(flag(r.page.focused) ? { focused: r.page.focused } : {}),
            ...(flag(r.page.focusEmulation) ? { focusEmulation: r.page.focusEmulation } : {}),
        };
    }
    if (Number.isFinite(r.requests)) out.requests = r.requests;
    if (Array.isArray(r.dialogs) && r.dialogs.length > 0) {
        out.dialogs = r.dialogs.slice(0, 50).map((d) => ({
            ...(isCode(d?.type, 24) ? { type: d.type } : {}),
            ...(driver.DIALOG_POLICIES.includes(d?.policy) ? { policy: d.policy } : {}),
            ...(Number.isInteger(d?.at) ? { at: d.at } : {}),
            // (the driver never copies a dialog's words, only their number: "[12 chars]" — anything else is somebody's text)
            ...(typeof d?.message === 'string' && /^\[\d{1,6} chars\]$/.test(d.message) ? { message: d.message } : {}),
        }));
    }
    if (r.cleanup && typeof r.cleanup === 'object') {
        out.cleanup = {
            ...(flag(r.cleanup.focusEmulationOff) ? { focusEmulationOff: r.cleanup.focusEmulationOff } : {}),
            ...(flag(r.cleanup.fileChooserInterceptOff) ? { fileChooserInterceptOff: r.cleanup.fileChooserInterceptOff } : {}),
            ...(flag(r.cleanup.networkOff) ? { networkOff: r.cleanup.networkOff } : {}),
            ...(flag(r.cleanup.gestureOpen) ? { gestureOpen: r.cleanup.gestureOpen } : {}),
            ...(typeof r.cleanup.note === 'string' ? { note: oneLine(r.cleanup.note) } : {}),
        };
    }
    return out;
}
