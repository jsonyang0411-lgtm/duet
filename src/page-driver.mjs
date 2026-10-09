// The page driver: click through a back-office page the way a person would, in one tab, from a script — so that a request
// interception armed on that tab (`dy capture --block-writes`) can record what the page's buttons send without letting it happen.
//
// It is a pure module over an abstract tab handle `{ send(method, params, opts?) -> Promise<result>, on(event, handler) -> off }`
// (the session of ONE page target; `tabFromConnection` builds one from a CdpConnection). It opens nothing, navigates nowhere, writes
// no file and leaves nothing in the page: every call ships the self-contained in-page function (page-driver-page.mjs) once, and the only thing that ever stays in the
// page, for the few milliseconds of a press, a text or a key, is the guard that checks at the instant of the browser's own event that it reaches what the step named.
//
//   const script = parseSteps(text);                       // strict, whole script, BEFORE anything runs; throws USAGE with the step index
//   const result = await runSteps({ tab, ...script });     // { ok, steps: [{ i, do, ok, ms, detail }], stoppedAt?, stopReason? }
//
// Safety, in the order it matters:
//  * targeting: a target is ONE visible, enabled element (never "the first"), the click point is verified with elementFromPoint
//    (never through an overlay), a link or form that would leave the origin / open a window / download / reach a logout page is refused
//    before the click (and before Enter), and so is a control that opens a file chooser or is labelled as a log-out, and a click that would
//    land inside a frame (elementFromPoint stops at its boundary: what is in there cannot be seen);
//  * the script cannot run JavaScript, navigate, upload a file or drag; the run stops when the page leaves its origin or reaches a
//    logout page, when a native dialog opens (policy `stop`, the default), when a click opens a window, a file chooser or a download,
//    and when the caller aborts (`signal`: capture is interrupted and its interception is about to come off — nothing is sent after that);
//  * a tab that another tab covers is driven too (the page is made to see itself visible and focused for the run: see `enableFocus`);
//  * output: a result never holds page text — a label is said only when it is the script's own word for the element or a word of the page's generic chrome
//    (page-driver-labels.mjs), or when a survey asked for the page's own words (reveal: true; then the result is for the operator's eyes only); the rest is counted
//    (labelChars). Nor an input's value, a URL, a cookie or a header (see cleanDetail).

import { DyError, EXIT } from './errors.mjs';
import { sleep as realSleep } from './cdp.mjs';
import { LOGOUT_PAGES, SITES, logoutPage } from './sites.mjs';
import { PAGE_SOURCE } from './page-driver-page.mjs';
import { ariaRole, classToken, genericLabel } from './page-driver-labels.mjs';

export const DEFAULT_LIMITS = Object.freeze({
    maxSteps: 200,
    stepTimeoutMs: 10_000,
    maxStepTimeoutMs: 60_000,
    assertTimeoutMs: 3_000,
    totalTimeoutMs: 120_000,
    maxTotalTimeoutMs: 600_000,
    maxWaitMs: 30_000,
    minCallMs: 1_500,
    setupCallMs: 10_000,
    hintCallMs: 8_000,
    pollMs: 100,
    settleMs: 50,
    gestureWaitMs: 4_000,
    teardownMs: 6_000,
    netProbeMs: 300,
    bodyGraceMs: 2_000,
    maxTotalMs: Infinity,
    maxSurvey: 300,
    maxText: 200,
    maxValue: 500,
    maxNote: 60,
});

export const STEP_TYPES = Object.freeze(['wait', 'waitFor', 'waitIdle', 'click', 'hover', 'check', 'type', 'press', 'scroll', 'count', 'exists', 'survey']);
export const DIALOG_POLICIES = Object.freeze(['stop', 'fail', 'accept', 'dismiss']);
/** Page text never appears in a result beyond this many characters (survey labels are cut lower, at 12). */
export const OUTPUT_TEXT_MAX = 20;

const KEYS = Object.freeze({
    Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
    Escape: { key: 'Escape', code: 'Escape', vk: 27 },
    Tab: { key: 'Tab', code: 'Tab', vk: 9 },
    ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
    ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
    ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
    ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
});
const BACKSPACE = { key: 'Backspace', code: 'Backspace', vk: 8 };
export const PRESSABLE_KEYS = Object.freeze(Object.keys(KEYS));

// ---------------------------------------------------------------------------------------------------------------- text helpers
/** Whitespace collapsed (nbsp, full-width space and zero-width characters handled), trimmed, one space between two Han characters ignored. */
export function normalizeText(s) {
    return String(s ?? '').replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/[\s\u00a0\u3000]+/g, ' ').trim().replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, '$1');
}

/** A label that may appear in a result: at most 12 characters, a letter in it, no long number (an id, a price). Same rule as in the page. */
export function safeLabel(s) {
    const t = normalizeText(s);
    if (!t || Array.from(t).length > 12) return undefined;
    if (!/\p{L}/u.test(t)) return undefined;
    if (/\d{4,}|\d\.\d/.test(t)) return undefined;
    return t;
}

/** A tag / role / class name that may appear in a result. */
export function safeToken(s) {
    return typeof s === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(s) ? s : undefined;
}

/** Text that comes from the SCRIPT (not the page), cut so a message stays short. */
export function clip(s, max = OUTPUT_TEXT_MAX) {
    const t = String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ');
    const chars = Array.from(t);
    return chars.length > max ? `${chars.slice(0, max).join('')}…` : t;
}

/** Balanced brackets, parentheses and quotes: a typo is found with the step index, before the page is touched. */
export function selectorProblem(sel) {
    const stack = [];
    let quote = null;
    for (let i = 0; i < sel.length; i += 1) {
        const ch = sel[i];
        if (ch === '\\') { i += 1; continue; }
        if (quote) { if (ch === quote) quote = null; continue; }
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '[' || ch === '(') stack.push(ch === '[' ? ']' : ')');
        else if (ch === ']' || ch === ')') { if (stack.pop() !== ch) return 'unbalanced brackets or parentheses'; }
    }
    if (quote) return 'an unclosed quote';
    if (stack.length) return 'unbalanced brackets or parentheses';
    if (/[\u0000-\u001f]/.test(sel)) return 'control characters';
    return null;
}

// ---------------------------------------------------------------------------------------------------------------- validation
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const isInt = (v) => Number.isInteger(v);

function reader(raw, bad, L) {
    return {
        str(key, { max = L.maxText, required = false, allowEmpty = false } = {}) {
            const v = raw[key];
            if (v === undefined) { if (required) bad(key, `"${key}" is required`); return undefined; }
            if (typeof v !== 'string') { bad(key, `"${key}" must be a string`); return undefined; }
            if (!allowEmpty && normalizeText(v) === '') { bad(key, `"${key}" must not be empty`); return undefined; }
            if (v.length > max) { bad(key, `"${key}" is longer than ${max} characters`); return undefined; }
            return v;
        },
        int(key, { min, max, required = false } = {}) {
            const v = raw[key];
            if (v === undefined) { if (required) bad(key, `"${key}" is required`); return undefined; }
            if (!isInt(v)) { bad(key, `"${key}" must be an integer`); return undefined; }
            if (min !== undefined && v < min) { bad(key, `"${key}" must be at least ${min}`); return undefined; }
            if (max !== undefined && v > max) { bad(key, `"${key}" must be at most ${max}`); return undefined; }
            return v;
        },
        bool(key, { required = false } = {}) {
            const v = raw[key];
            if (v === undefined) { if (required) bad(key, `"${key}" is required`); return undefined; }
            if (typeof v !== 'boolean') { bad(key, `"${key}" must be true or false`); return undefined; }
            return v;
        },
        oneOf(key, list, { required = false } = {}) {
            const v = raw[key];
            if (v === undefined) { if (required) bad(key, `"${key}" is required`); return undefined; }
            if (typeof v !== 'string' || !list.includes(v)) { bad(key, `"${key}" must be one of ${list.join(', ')}`); return undefined; }
            return v;
        },
    };
}

/** { containing: "<text>" } — exactly that. */
function readRow(raw, bad, L) {
    if (raw.row === undefined) return undefined;
    if (!isPlain(raw.row)) { bad('row', '"row" must be an object like { "containing": "<text>" }'); return undefined; }
    const extra = Object.keys(raw.row).filter((k) => k !== 'containing');
    if (extra.length) bad('row', `unknown property "${clip(extra[0], 30)}" in row (only "containing")`);
    const v = raw.row.containing;
    if (typeof v !== 'string' || normalizeText(v) === '') { bad('row.containing', '"row.containing" must be a non-empty string'); return undefined; }
    if (v.length > L.maxText) { bad('row.containing', `"row.containing" is longer than ${L.maxText} characters`); return undefined; }
    return { containing: v };
}

/** { selector, nth? } or { dialog: true } (and, for survey scopes, `row` next to either). */
function readWithin(value, path, bad, L, { allowRow = false } = {}) {
    if (!isPlain(value)) { bad(path, `"${path}" must be an object like { "selector": "<css>" } or { "dialog": true }`); return undefined; }
    const allowed = new Set(['selector', 'nth', 'dialog', ...(allowRow ? ['row'] : [])]);
    for (const k of Object.keys(value)) if (!allowed.has(k)) bad(path, `unknown property "${clip(k, 30)}" in ${path} (allowed: ${[...allowed].join(', ')})`);
    const out = {};
    if (value.selector !== undefined) {
        if (typeof value.selector !== 'string' || normalizeText(value.selector) === '') bad(`${path}.selector`, `"${path}.selector" must be a non-empty string`);
        else if (value.selector.length > L.maxText * 2) bad(`${path}.selector`, `"${path}.selector" is too long`);
        else {
            const p = selectorProblem(value.selector);
            if (p) bad(`${path}.selector`, `"${path}.selector" has ${p}`); else out.selector = value.selector;
        }
    }
    if (value.dialog !== undefined) {
        if (value.dialog !== true) bad(`${path}.dialog`, `"${path}.dialog" must be true`); else out.dialog = true;
    }
    if (out.selector !== undefined && out.dialog) bad(path, `${path}: selector and dialog are exclusive`);
    if (value.nth !== undefined) {
        if (!isInt(value.nth) || value.nth < 0 || value.nth > 1000) bad(`${path}.nth`, `"${path}.nth" must be an integer from 0 to 1000`);
        else if (out.selector === undefined) bad(`${path}.nth`, `"${path}.nth" goes with a selector`);
        else out.nth = value.nth;
    }
    if (out.selector === undefined && !out.dialog && !(allowRow && value.row !== undefined)) bad(path, `${path} needs a selector or dialog: true`);
    if (allowRow && value.row !== undefined) {
        const row = readRow({ row: value.row }, (p, m) => bad(`${path}.${p}`, m), L);
        if (row) out.row = row;
    }
    return out;
}

/** The target properties every locating step shares. `mode`: 'text' (selector | text), 'field' (selector | label), 'row' (row only). */
function readTarget(r, raw, bad, L, { mode = 'text', optional = false } = {}) {
    const t = {};
    const sel = raw.selector;
    if (sel !== undefined) {
        if (typeof sel !== 'string' || normalizeText(sel) === '') bad('selector', '"selector" must be a non-empty string');
        else if (sel.length > L.maxText * 2) bad('selector', '"selector" is too long');
        else {
            const p = selectorProblem(sel);
            if (p) bad('selector', `"selector" has ${p}`); else t.selector = sel;
        }
    }
    t.text = mode === 'text' ? r.str('text') : undefined;
    t.label = mode === 'field' ? r.str('label') : undefined;
    const named = [sel !== undefined ? 'selector' : null, raw.text !== undefined ? 'text' : null, raw.label !== undefined ? 'label' : null].filter(Boolean);
    if (mode !== 'row') {
        const want = mode === 'field' ? 'selector or label' : 'selector or text';
        if (named.length === 0 && !optional) bad(null, `needs ${want} (a step without a target)`);
        if (named.length > 1) bad(null, `${named.join(' and ')} are exclusive: give one target`);
    }
    if (raw.contains !== undefined) {
        r.bool('contains');
        if (raw.contains === true && t.text === undefined && t.label === undefined) bad('contains', '"contains" goes with text or label');
        else if (typeof raw.contains === 'boolean') t.contains = raw.contains;
    }
    t.nth = r.int('nth', { min: 0, max: 1000 });
    t.row = readRow(raw, bad, L);
    if (raw.within !== undefined) t.within = readWithin(raw.within, 'within', bad, L);
    if (mode === 'row' && !t.row) bad('row', '"row" is required (which row: { "containing": "<text>" })');
    for (const k of Object.keys(t)) if (t[k] === undefined) delete t[k];
    return t;
}

const TARGET_KEYS = ['selector', 'text', 'contains', 'nth', 'row', 'within'];
const SPECS = {
    wait: { keys: ['ms'], build(r) { return { ms: r.int('ms', { min: 0, max: r.L.maxWaitMs, required: true }) }; } },
    waitFor: {
        keys: [...TARGET_KEYS, 'gone', 'timeoutMs'],
        build(r, raw, bad, L) { return { ...readTarget(r, raw, bad, L), gone: r.bool('gone'), timeoutMs: r.timeout() }; },
    },
    waitIdle: {
        keys: ['quietMs', 'timeoutMs'],
        build(r) { return { quietMs: r.int('quietMs', { min: 50, max: 10_000 }), timeoutMs: r.timeout() }; },
    },
    click: {
        keys: [...TARGET_KEYS, 'synthetic', 'timeoutMs'],
        build(r, raw, bad, L) { return { ...readTarget(r, raw, bad, L), synthetic: r.bool('synthetic'), timeoutMs: r.timeout() }; },
    },
    hover: {
        keys: [...TARGET_KEYS, 'timeoutMs'],
        build(r, raw, bad, L) { return { ...readTarget(r, raw, bad, L), timeoutMs: r.timeout() }; },
    },
    check: {
        keys: ['row', 'nth', 'within', 'checked', 'timeoutMs'],
        build(r, raw, bad, L) { return { ...readTarget(r, raw, bad, L, { mode: 'row' }), checked: r.bool('checked'), timeoutMs: r.timeout() }; },
    },
    type: {
        keys: ['selector', 'label', 'contains', 'nth', 'row', 'within', 'value', 'clear', 'timeoutMs'],
        build(r, raw, bad, L) {
            const t = readTarget(r, raw, bad, L, { mode: 'field' });
            const clear = r.bool('clear');
            const value = r.str('value', { max: L.maxValue, required: true, allowEmpty: true });
            if (typeof value === 'string' && /[\u0000-\u001f\u007f]/.test(value)) bad('value', '"value" must not contain control characters or line breaks (use a press step for Enter)');
            if (value === '' && clear !== true) bad('value', '"value" is empty: with nothing to type, set "clear": true');
            return { ...t, value, clear, timeoutMs: r.timeout() };
        },
    },
    press: {
        // A key goes to whatever has the focus; naming an element (selector or text, narrowed by row / within / nth) says which element that must be — the press fails when
        // the focus is somewhere else. Enter needs it unless a text field has the focus.
        keys: ['key', ...TARGET_KEYS, 'timeoutMs'],
        build(r, raw, bad, L) {
            const t = readTarget(r, raw, bad, L, { optional: true });
            if (t.selector === undefined && t.text === undefined && (t.nth !== undefined || t.row !== undefined || t.within !== undefined || t.contains !== undefined)) {
                bad(null, 'a press names its element by selector or text (row, within, nth and contains only narrow that)');
            }
            return { ...t, key: r.oneOf('key', PRESSABLE_KEYS, { required: true }), timeoutMs: r.timeout() };
        },
    },
    scroll: {
        keys: [...TARGET_KEYS, 'y', 'timeoutMs'],
        build(r, raw, bad, L) {
            const t = readTarget(r, raw, bad, L, { optional: true });
            const y = r.int('y', { min: -50_000, max: 50_000 });
            const narrowed = t.row !== undefined || t.within !== undefined;
            if (t.selector === undefined && t.text === undefined && y === undefined && !narrowed) bad(null, 'needs selector, text, row, within or y');
            if (t.nth !== undefined && t.selector === undefined && t.text === undefined) bad('nth', '"nth" needs a selector or text');
            return { ...t, y, timeoutMs: r.timeout() };
        },
    },
    count: {
        keys: [...TARGET_KEYS, 'expect', 'timeoutMs'],
        build(r, raw, bad, L) {
            const t = readTarget(r, raw, bad, L);
            let expect;
            if (raw.expect !== undefined) {
                if (isInt(raw.expect) && raw.expect >= 0) expect = raw.expect;
                else if (isPlain(raw.expect)) {
                    const extra = Object.keys(raw.expect).filter((k) => k !== 'min' && k !== 'max');
                    if (extra.length) bad('expect', `unknown property "${clip(extra[0], 30)}" in expect (only min, max)`);
                    const { min, max } = raw.expect;
                    if (min === undefined && max === undefined) bad('expect', '"expect" needs min or max');
                    else if ((min !== undefined && (!isInt(min) || min < 0)) || (max !== undefined && (!isInt(max) || max < 0))) bad('expect', '"expect.min" and "expect.max" must be integers of at least 0');
                    else if (min !== undefined && max !== undefined && min > max) bad('expect', '"expect.min" is greater than "expect.max"');
                    else expect = { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
                } else bad('expect', '"expect" must be a count (integer) or { "min", "max" }');
            }
            return { ...t, expect, timeoutMs: r.timeout() };
        },
    },
    exists: {
        keys: [...TARGET_KEYS, 'expect', 'timeoutMs'],
        build(r, raw, bad, L) { return { ...readTarget(r, raw, bad, L), expect: r.bool('expect', { required: true }), timeoutMs: r.timeout() }; },
    },
    survey: {
        // `reveal: true` asks for the page's own words (labels of up to twelve characters, class names as they are): the result then holds page text — shop names, product
        // titles — and is for the operator's eyes only: never logged, never committed. Without it only the page's generic chrome words are said (page-driver-labels.mjs).
        keys: ['scope', 'max', 'reveal'],
        build(r, raw, bad, L) {
            let scope;
            if (raw.scope !== undefined) scope = readWithin(raw.scope, 'scope', bad, L, { allowRow: true });
            return { scope, max: r.int('max', { min: 1, max: L.maxSurvey }), reveal: r.bool('reveal') };
        },
    },
};

/**
 * Validate a whole script BEFORE anything runs. `input`: JSON text, an array of steps, or { version?, steps, dialog?, stepTimeoutMs?, totalTimeoutMs? }.
 * Returns { steps, options } (deeply frozen); throws a USAGE DyError listing every problem with its step index, `err.problems` holding them.
 * Unknown step types and properties, wrong types, missing targets and more than `limits.maxSteps` steps are all errors.
 */
export function parseSteps(input, { limits = {} } = {}) {
    const L = { ...DEFAULT_LIMITS, ...limits };
    const problems = [];
    const fail = () => {
        const shown = problems.slice(0, 12).map((p) => `${p.step === null ? 'script' : `step ${p.step}${p.do ? ` (${p.do})` : ''}`}: ${p.message}`);
        const more = problems.length > shown.length ? `; and ${problems.length - shown.length} more` : '';
        throw new DyError('USAGE', `the script is not valid — ${problems.length} problem(s): ${shown.join('; ')}${more}`, {
            exitCode: EXIT.USAGE, problems, hint: 'Nothing was run: a script is checked whole before its first step.',
        });
    };
    let value = input;
    if (typeof input === 'string') {
        try { value = JSON.parse(input); } catch (err) {
            problems.push({ step: null, do: null, path: null, message: `not valid JSON (${clip(err.message, 80)})` });
            fail();
        }
    }
    let stepsRaw;
    const options = {};
    const scriptBad = (path, message) => problems.push({ step: null, do: null, path, message });
    if (Array.isArray(value)) stepsRaw = value;
    else if (isPlain(value)) {
        const allowed = ['version', 'steps', 'dialog', 'stepTimeoutMs', 'totalTimeoutMs', 'note'];
        for (const k of Object.keys(value)) if (!allowed.includes(k)) scriptBad(k, `unknown script property "${clip(k, 30)}" (allowed: ${allowed.join(', ')})`);
        if (value.version !== undefined && value.version !== 1) scriptBad('version', '"version" must be 1');
        stepsRaw = value.steps;
        if (value.dialog !== undefined) {
            if (!DIALOG_POLICIES.includes(value.dialog)) scriptBad('dialog', `"dialog" must be one of ${DIALOG_POLICIES.join(', ')}`); else options.dialog = value.dialog;
        }
        for (const [key, cap] of [['stepTimeoutMs', L.maxStepTimeoutMs], ['totalTimeoutMs', L.maxTotalTimeoutMs]]) {
            if (value[key] === undefined) continue;
            if (!isInt(value[key]) || value[key] < 100 || value[key] > cap) scriptBad(key, `"${key}" must be an integer from 100 to ${cap}`); else options[key] = value[key];
        }
    } else scriptBad(null, 'a script is an array of steps or an object with "steps"');
    if (stepsRaw !== undefined && !Array.isArray(stepsRaw)) { scriptBad('steps', '"steps" must be an array'); stepsRaw = undefined; }
    if (Array.isArray(stepsRaw)) {
        if (stepsRaw.length === 0) scriptBad('steps', 'the script has no steps');
        if (stepsRaw.length > L.maxSteps) scriptBad('steps', `${stepsRaw.length} steps: at most ${L.maxSteps} are allowed`);
    } else if (stepsRaw === undefined && isPlain(value)) scriptBad('steps', '"steps" is required');
    const steps = [];
    if (Array.isArray(stepsRaw) && stepsRaw.length <= L.maxSteps) {
        stepsRaw.forEach((raw, i) => {
            const doName = isPlain(raw) && typeof raw.do === 'string' ? raw.do : null;
            const bad = (path, message) => problems.push({ step: i, do: doName, path, message });
            if (!isPlain(raw)) { bad(null, 'a step must be an object'); return; }
            if (typeof raw.do !== 'string') { bad('do', 'missing "do" (the step type)'); return; }
            const spec = Object.hasOwn(SPECS, raw.do) ? SPECS[raw.do] : undefined; // ("constructor", "__proto__", "toString" are not step types)
            if (!spec) { bad('do', `unknown step type "${clip(raw.do, 30)}" (known: ${STEP_TYPES.join(', ')})`); return; }
            const allowed = new Set(['do', 'note', 'dialog', ...spec.keys]);
            for (const k of Object.keys(raw)) if (!allowed.has(k)) bad(k, `unknown property "${clip(k, 30)}" (allowed: ${[...allowed].filter((x) => x !== 'do').join(', ')})`);
            const r = reader(raw, bad, L);
            r.L = L;
            r.timeout = () => r.int('timeoutMs', { min: 100, max: L.maxStepTimeoutMs });
            const body = spec.build(r, raw, bad, L);
            const step = { do: raw.do, ...body };
            const note = r.str('note', { max: L.maxNote });
            if (note !== undefined) {
                if (/[\u0000-\u001f\u007f]/.test(note)) bad('note', '"note" must not contain control characters'); else step.note = note;
            }
            const dialog = r.oneOf('dialog', DIALOG_POLICIES);
            if (dialog !== undefined) step.dialog = dialog;
            for (const k of Object.keys(step)) if (step[k] === undefined) delete step[k];
            steps.push(step);
        });
    }
    if (problems.length) fail();
    const freeze = (v) => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
    return freeze({ steps, options });
}

// ---------------------------------------------------------------------------------------------------------------- the tab
/**
 * A tab handle from a CdpConnection (the page's own socket: no sessionId) or from a child session of a browser-level connection
 * (`sessionId`: needs the cdp.mjs whose send() forwards it and whose handlers get it as their second argument — branch w6-block-writes).
 * Events of child sessions never reach the tab's handlers, so a frame's requests are not the tab's.
 */
export function tabFromConnection(conn, { sessionId } = {}) {
    return {
        send: (method, params = {}, opts = {}) => conn.send(method, params, sessionId ? { ...opts, sessionId } : opts),
        on: (event, handler) => conn.on(event, (params, sid) => { if ((sid ?? undefined) === (sessionId ?? undefined)) handler(params); }),
    };
}

// ---------------------------------------------------------------------------------------------------------------- failures and output
class StepFailure extends Error {
    constructor(code, message, facts = {}, { transient = false } = {}) {
        super(message);
        this.code = code;
        this.facts = facts;
        this.transient = transient;
    }
}

/** What a step's `detail` may hold, key by key. Anything else the page returned is dropped: page text cannot leak by being spread. */
const NUMBER_FIELDS = new Set(['n', 'matched', 'total', 'frames', 'crossOrigin', 'inFrame', 'ms', 'waitedMs', 'quietMs', 'requests', 'inflight', 'chars', 'fieldLength', 'labelChars',
    'deltaY', 'rowCount', 'interactive', 'visible', 'listed', 'iframes', 'dialogCount', 'rowsSeen', 'closedRoots', 'inClosed']);
const NUMFLAG_FIELDS = new Set(['inDialog', 'inRow', 'disabled']); // a flag on one element, a count on several
const FLAG_FIELDS = new Set(['dispatched', 'cleared', 'clicked', 'verified', 'idle', 'readonly', 'scrolled', 'expectMet', 'truncated', 'revealed']);
const CODE_FIELDS = new Set(['error', 'state', 'before', 'after', 'via', 'why', 'key', 'kind', 'scope', 'was', 'policy']); // fixed words
const TOKEN_FIELDS = new Set(['tag']);

/**
 * A label that may be said. It must be short and plain (safeLabel), and then it is said only when the script called the element that itself (`ctx.own`: the step's own text
 * or label), or when it is made entirely of the page's own chrome words (page-driver-labels.mjs), or when the step asked for page text in so many words (`ctx.reveal`).
 * A 12-character label is a shop switcher, a product link or a brand as often as it is a button: the rest is counted (labelChars), not said.
 */
function publicLabel(s, ctx) {
    const t = safeLabel(s);
    if (!t) return undefined;
    if (ctx?.reveal) return t;
    if (ctx?.own?.includes(t)) return t;
    return genericLabel(t);
}

function cleanValue(kind, v, ctx) {
    if (kind === 'number') return Number.isFinite(v) ? v : undefined;
    if (kind === 'numflag') return typeof v === 'boolean' || Number.isFinite(v) ? v : undefined;
    if (kind === 'flag') return typeof v === 'boolean' ? v : undefined;
    if (kind === 'code') return typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,40}$/.test(v) ? v : undefined;
    if (kind === 'token') return safeToken(v);
    if (kind === 'role') return ariaRole(v);
    if (kind === 'label') return publicLabel(v, ctx);
    if (kind === 'by') {
        if (typeof v !== 'string') return undefined;
        const [tag, cls, ...rest] = v.split('.');
        if (rest.length || !safeToken(tag)) return undefined;
        return cls !== undefined && classToken(cls) ? v : tag; // (a class that is no design system's is not named: the tag of the element alone is)
    }
    if (kind === 'message') return typeof v === 'string' ? clip(v, 300) : undefined;
    return undefined;
}

/**
 * Filter a step's detail. `elements` / `rows` (survey) and `expect` are rebuilt field by field. `ctx`: { own: the normalised texts the step itself used, reveal: the step
 * asked for page text } — see publicLabel.
 */
export function cleanDetail(detail, ctx = {}) {
    const out = {};
    for (const [k, v] of Object.entries(detail ?? {})) {
        let c;
        if (k === 'elements') {
            if (!Array.isArray(v)) continue;
            out.elements = v.slice(0, DEFAULT_LIMITS.maxSurvey).map((e) => {
                const d = {};
                const tag = safeToken(e?.tag);
                if (tag) d.tag = tag;
                const role = ariaRole(e?.role);
                if (role) d.role = role;
                const label = publicLabel(e?.label, ctx);
                if (label) d.label = label;
                if (Number.isInteger(e?.labelChars) && e.labelChars > 0) d.labelChars = Math.min(e.labelChars, 999);
                d.classes = Array.isArray(e?.classes) ? e.classes.slice(0, 8).map(ctx.reveal ? safeToken : classToken).filter(Boolean).slice(0, 2) : [];
                d.enabled = e?.enabled === true;
                d.visible = e?.visible === true;
                d.inRow = e?.inRow === true;
                d.inDialog = e?.inDialog === true;
                return d;
            });
        } else if (k === 'rows') {
            if (!Array.isArray(v)) continue;
            out.rows = v.slice(0, 100).map((r) => ({
                rowIndex: Number.isInteger(r?.rowIndex) ? r.rowIndex : 0,
                checkboxes: Number.isInteger(r?.checkboxes) ? r.checkboxes : 0,
                actions: Array.isArray(r?.actions) ? r.actions.map((a) => publicLabel(a, ctx)).filter(Boolean).slice(0, 12) : [],
                actionCount: Number.isInteger(r?.actionCount) && r.actionCount >= 0 ? Math.min(r.actionCount, 99) : 0,
                header: r?.header === true,
            }));
        } else if (k === 'expect') {
            if (typeof v === 'boolean' || (Number.isInteger(v) && v >= 0)) out.expect = v;
            else if (isPlain(v)) out.expect = { ...(Number.isInteger(v.min) ? { min: v.min } : {}), ...(Number.isInteger(v.max) ? { max: v.max } : {}) };
        } else if (NUMBER_FIELDS.has(k)) c = cleanValue('number', v);
        else if (NUMFLAG_FIELDS.has(k)) c = cleanValue('numflag', v);
        else if (FLAG_FIELDS.has(k)) c = cleanValue('flag', v);
        else if (CODE_FIELDS.has(k)) c = cleanValue('code', v);
        else if (TOKEN_FIELDS.has(k)) c = cleanValue('token', v);
        else if (k === 'role') c = cleanValue('role', v);
        else if (k === 'label') c = cleanValue('label', v, ctx);
        else if (k === 'by') c = cleanValue('by', v);
        else if (k === 'message') c = cleanValue('message', v);
        if (c !== undefined) out[k] = c;
    }
    return out;
}

/** What a step may say about the elements it touched: the text the script itself used (its own words), and whether it asked for the page's. */
function contextOf(step) {
    const own = [step.text].filter((x) => typeof x === 'string').map(normalizeText).filter(Boolean);
    return { own, reveal: step.do === 'survey' && step.reveal === true };
}

// ---------------------------------------------------------------------------------------------------------------- the run
const withDeadline = (promise, ms, make) => {
    let timer;
    const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(make()), Math.max(1, ms)); });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
};

/**
 * The one place the page's own script cannot look: the content of a CLOSED shadow root (element.shadowRoot is null for it) — but the browser's DOM view (CDP
 * DOM.getDocument with pierce) shows it. Given that node tree, how many closed roots does the page have, and in how many of them is there an element whose text
 * is (or with `contains`, holds) `needle`? Counts only: no text leaves this function.
 */
export function closedShadowFacts(root, needle, contains = false) {
    let closedRoots = 0;
    let inClosed = 0;
    // `holder`: the closed root the node is inside ({ found }), or null outside any (no text is built there: a whole page of it would be wasted work)
    const visit = (node, holder) => {
        if (node.nodeType === 3) return holder ? node.nodeValue ?? '' : '';
        if (node.nodeName === 'SCRIPT' || node.nodeName === 'STYLE') return '';
        const isClosedRoot = node.nodeType === 11 && node.shadowRootType === 'closed';
        let mine = holder;
        if (isClosedRoot) { closedRoots += 1; mine = { found: false }; }
        let parts = '';
        for (const kid of [...(node.shadowRoots ?? []), ...(node.children ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) {
            const t = visit(kid, mine);
            if (mine) parts += kid.nodeType === 1 ? ` ${t} ` : t;
        }
        if (mine && node.nodeType === 1) {
            const norm = normalizeText(parts);
            if (contains ? norm.includes(needle) : norm === needle) mine.found = true;
        }
        if (isClosedRoot && mine.found) inClosed += 1;
        return parts;
    };
    visit(root, null);
    return { closedRoots, inClosed };
}

/** Which entries of LOGOUT_PAGES apply to a page origin: its site's, or — on an origin that is no known site — all of them. */
export function logoutListFor(origin) {
    const site = Object.values(SITES).find((s) => s.origin === origin);
    return LOGOUT_PAGES.filter((p) => !site || p.site === site.id).map((p) => ({ site: p.site, path: p.path, label: p.label }));
}

// Only these protocol messages are shown as they are; any other one is said to be unrecognised (a result must not carry text the browser
// might have taken from the page).
const TRANSIENT_CDP = /Cannot find context|context was destroyed|Inspected target navigated|Target closed|not attached|Session with given id not found/i;
const KNOWN_CDP = /Cannot find context with specified id|Execution context was destroyed|Inspected target navigated or closed|Target closed|Session with given id not found|No dialog is showing|Not attached to an active page|Invalid parameters|Cannot dispatch/i;
export function protocolReason(text) {
    const m = KNOWN_CDP.exec(String(text ?? ''));
    return m ? m[0] : 'an error the driver does not recognise (the browser\'s message is not shown)';
}

/**
 * The steps that act on the page (as against watching it): in a tab that another tab covers they need the page to believe it is in front, for the pointer, the
 * wheel, the timers and the animation frames that what they start depends on. A script of watching steps only (wait, waitFor, waitIdle, count, exists, survey)
 * leaves the tab as it finds it.
 */
export const ACTING_STEP_TYPES = Object.freeze(['click', 'hover', 'check', 'type', 'press', 'scroll']);
const ACTING_STEPS = new Set(ACTING_STEP_TYPES);

/**
 * Do the STEPS of a script act on the page, as against only watching it? What acts can send a request (a click, Enter, even typing into a page that saves as you type), so it must run under an
 * interception that fails every write (`dy capture --block-writes`). That is not to say that a script of watching steps needs none: the driver answers every native dialog the page opens by itself
 * (see onDialog), whatever the steps are, and the page then goes on with its own code — `dy capture --script` therefore asks for the interception for EVERY script (S2-01).
 * `script`: what parseSteps returned, or an array of steps.
 */
export function actsOnPage(script) {
    const steps = Array.isArray(script) ? script : script?.steps;
    return Array.isArray(steps) && steps.some((st) => ACTING_STEPS.has(st?.do));
}

/**
 * Does a script ask for the page's own words (a survey with reveal: true)? Its result then holds page text — shop names, product titles — and is for the operator's eyes
 * only: a caller keeps it out of logs and out of anything committed. `script`: what parseSteps returned, or an array of steps.
 */
export function revealsPageText(script) {
    const steps = Array.isArray(script) ? script : script?.steps;
    return Array.isArray(steps) && steps.some((st) => st?.do === 'survey' && st.reveal === true);
}

/** The steps whose "target not found" is worth asking the browser about (text or label targets that were to be acted on). */
const HINTABLE = new Set(['click', 'hover', 'type', 'scroll']);

/** The failure codes that end the run (rather than only the step), and the words a result gives for them. */
const STOP_REASONS = Object.freeze({
    DIALOG: 'dialog', NAVIGATION: 'navigation', LOGOUT_PAGE: 'logout-page', WINDOW_OPENED: 'window-opened', FILE_CHOOSER: 'file-chooser', DOWNLOAD: 'download',
    TAB_CRASHED: 'tab-crashed', SCRIPT_TIMEOUT: 'script-timeout', CONNECTION_LOST: 'connection-lost', ABORTED: 'aborted',
});

const KNOWN_PAGE_CODES = new Set(['NOT_FOUND', 'HIDDEN', 'OUT_OF_SCOPE', 'AMBIGUOUS', 'NTH_OUT_OF_RANGE', 'ROW_NOT_FOUND', 'ROW_AMBIGUOUS', 'WITHIN_NOT_FOUND', 'WITHIN_AMBIGUOUS',
    'INVALID_SELECTOR', 'DISABLED', 'UNSTABLE', 'COVERED', 'OFFSCREEN', 'MOVED', 'LOGOUT_CONTROL', 'LINK_BLOCKED', 'FILE_CHOOSER', 'FRAME_CLICK', 'NATIVE_POPUP', 'NOT_EDITABLE', 'PASSWORD_FIELD', 'NOT_FOCUSED', 'KEY_TARGET', 'SCAN_LIMIT', 'PAGE_ERROR']);

class Run {
    constructor({ tab, script, log, onStep, now, sleep, limits, network, focusEmulation, signal }) {
        this.tab = tab;
        this.signal = signal;
        this.script = script;
        this.logFn = log;
        this.onStepFn = onStep;
        this.now = now;
        this.sleep = sleep;
        this.L = limits;
        this.network = network;
        this.focusEmulation = focusEmulation;
        this.offs = [];
        this.violation = null;
        this.stopAfter = null; // { kind } — the run ends after the step that was running (dialog policy stop)
        this.dialogs = [];
        this.cur = null;
        this.inflight = new Set();
        this.responded = new Map(); // request id -> when its response headers came (a body nobody reads never finishes: see inflightCount)
        this.lastNetAt = 0;
        this.netCount = 0;
        this.probe = null; // the token of the probe request that asks whether the Network domain is on (see probeNetwork)
        this.probeSeen = false;
        this.netBlind = false; // the caller said the Network domain is on and it is not: a waitIdle cannot be trusted
        this.mainFrameId = null;
        this.startOrigin = null;
        this.logout = [];
        this.networkOn = false;
        this.focusOn = false;
        this.chooserOn = false;
        this.guardArmed = false; // the page holds a guard (see page-driver-page.mjs) that this run has not taken off yet
        this.gesture = null; // the press / key that is on its way (its release included), so that the run does not end before it has come up
        this.unreleased = false; // a release (mouseReleased / keyUp) was sent and never answered: the browser may still think the button or the key is down
        this.wake = null; // resolves when a violation is raised, to cut the running step short
    }

    log(line) {
        try { this.logFn(line); } catch { /* a broken log must not stop the run */ }
    }

    /** { phase: 'start' | 'end', i, do, … } for a caller that writes the run down as it goes (what was under way when it was killed is then known). */
    notify(event) {
        try { this.onStepFn?.(event); } catch { /* a broken writer must not stop the run */ }
    }

    // ---- talking to the tab
    async cdp(method, params, { timeoutMs, force = false } = {}) {
        // A call gets what is left of the step, but never less than minCallMs (the last look before the deadline must be able to answer) and
        // never past the script's total time (a forced call — the release of a press — is not cut by it).
        const room = force ? Infinity : Math.max(1, this.scriptDeadline - this.now());
        const ms = Math.max(1, Math.min(timeoutMs ?? Math.max(this.remaining(), Math.min(this.L.minCallMs, room)), this.L.maxStepTimeoutMs, room));
        try {
            return await withDeadline(this.tab.send(method, params, { timeoutMs: ms }), ms, () => new StepFailure('CDP_TIMEOUT', `${method} did not answer in time`, {}, { transient: true }));
        } catch (err) {
            if (err instanceof StepFailure) throw err;
            const text = String(err?.message ?? err);
            if (err?.code === 'CDP_CLOSED' || /connection (?:is )?closed|closed before/i.test(text)) throw new StepFailure('CONNECTION_LOST', 'the connection to the tab closed', {});
            if (err?.code === 'CDP_TIMEOUT') throw new StepFailure('CDP_TIMEOUT', `${method} did not answer in time`, {}, { transient: true });
            const transient = TRANSIENT_CDP.test(text);
            throw new StepFailure('CDP', `${method} failed: ${protocolReason(text)}`, {}, { transient });
        }
    }

    async page(op, args, opts) {
        const expression = `(${PAGE_SOURCE})(${JSON.stringify(op)},${JSON.stringify(args ?? {})})`;
        const res = await this.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: false }, opts);
        if (res?.exceptionDetails) {
            throw new StepFailure('PAGE_ERROR', `the page rejected the driver's call (${safeToken(res.exceptionDetails.exception?.className) ?? 'exception'})`, {}, { transient: true });
        }
        const v = res?.result?.value;
        if (v === null || typeof v !== 'object') throw new StepFailure('PAGE_ERROR', 'the page returned nothing for the driver\'s call', {}, { transient: true });
        return v;
    }

    // ---- time
    remaining() {
        return Math.min(this.cur ? this.cur.deadline : Infinity, this.scriptDeadline) - this.now();
    }

    scriptExpired() { return this.now() >= this.scriptDeadline; }

    /** Throws when the run must not go on with the current step: a violation, or the script's total time. */
    check() {
        if (this.violation) throw new StepFailure(this.violation.code, this.violation.message, this.violation.facts ?? {});
        if (this.scriptExpired()) throw new StepFailure('SCRIPT_TIMEOUT', `the script's total time (${this.totalTimeoutMs} ms) ran out`, {});
    }

    timeoutFailure(last) {
        if (this.scriptExpired()) return new StepFailure('SCRIPT_TIMEOUT', `the script's total time (${this.totalTimeoutMs} ms) ran out`, last?.facts ?? {});
        const waited = this.now() - this.cur.t0;
        if (last instanceof StepFailure) {
            return new StepFailure(last.code, `${last.message} (after ${waited} ms)`, { ...last.facts, waitedMs: waited });
        }
        return new StepFailure('TIMEOUT', `timed out after ${waited} ms`, { waitedMs: waited });
    }

    /** Run `fn` until it says done, a step failure that is not transient is thrown, or the step's time is up. `fn` returns { done, value?, last? }. */
    async poll(fn) {
        let informative = null; // the last thing the page said about the target (not a slow or failed call): what a timeout reports
        for (let n = 0; n < 200_000; n += 1) {
            this.check();
            let r;
            try {
                r = await fn();
            } catch (err) {
                if (err instanceof StepFailure && err.transient) r = { done: false, last: err };
                else throw err;
            }
            if (r.done) return r.value;
            if (r.last instanceof StepFailure && !['CDP_TIMEOUT', 'CDP', 'PAGE_ERROR'].includes(r.last.code)) informative = r.last;
            const left = this.remaining();
            if (left <= 0) throw this.timeoutFailure(informative ?? r.last);
            await this.sleep(Math.min(this.L.pollMs, left));
        }
        throw new StepFailure('TIMEOUT', 'the step polled too often without an answer', {});
    }

    // ---- what the page says about a target, as a failure
    fail(step, rawResult) {
        // The page's code is only believed when it is one the page function has (a hostile page must not choose the words of a result).
        const r = KNOWN_PAGE_CODES.has(rawResult?.code) ? rawResult : { ...rawResult, code: 'PAGE_ERROR' };
        const what = describeTarget(step);
        // what a message says about the page is checked again here, as the record's fields are: a count is a number, a covering element is tag.class of plain tokens, a
        // previous answer is a code — whatever else the page returned is not repeated (the words of a message are the driver's)
        const num = (v) => (Number.isFinite(v) ? v : 0);
        const by = cleanValue('by', r.by);
        const was = cleanValue('code', r.was);
        const facts = {};
        for (const k of ['n', 'total', 'inDialog', 'inRow', 'disabled', 'frames', 'crossOrigin', 'inFrame', 'by', 'why', 'was', 'tag', 'role', 'label', 'state', 'readonly']) if (r[k] !== undefined) facts[k] = r[k];
        if (r.rows !== undefined) facts.rowsSeen = r.rows;
        let message;
        switch (r.code) {
        case 'NOT_FOUND': message = `no visible element matches ${what}${r.frames ? ` (the page has ${num(r.frames)} iframe(s); their content is out of scope)` : ''}`; break;
        case 'HIDDEN': message = `${num(r.total)} element(s) match ${what} but none is visible`; break;
        case 'OUT_OF_SCOPE': message = `${what} exists only inside an iframe (${num(r.inFrame)} match(es)): iframes are out of scope for this driver`; break;
        case 'AMBIGUOUS': message = `${num(r.n)} visible elements match ${what} (${num(r.inDialog)} in a dialog, ${num(r.inRow)} in a row, ${num(r.disabled)} disabled): add nth, row or within — the driver never clicks "the first"`; break;
        case 'NTH_OUT_OF_RANGE': message = `nth is beyond the ${num(r.n)} visible match(es) of ${what}`; break;
        case 'ROW_NOT_FOUND': message = `no visible table row contains "${clip(step.row?.containing ?? '')}"${/^[A-Za-z0-9]|[A-Za-z0-9]$/.test(normalizeText(step.row?.containing ?? '')) ? ' as a whole word or number (1234 is not 123)' : ''}${r.rows !== undefined ? ` (${num(r.rows)} row-like element(s) seen)` : ''}`; break;
        case 'ROW_AMBIGUOUS': message = `${num(r.n)} table rows contain "${clip(step.row?.containing ?? '')}": use a text that is in one row only`; break;
        case 'WITHIN_NOT_FOUND': message = 'the container given by within is not visible'; break;
        case 'WITHIN_AMBIGUOUS': message = `${num(r.n)} visible elements match the container given by within: add nth`; break;
        case 'INVALID_SELECTOR': message = `the page rejected a selector of this step (${what})`; break;
        case 'DISABLED': message = `the element matching ${what} is disabled`; break;
        case 'UNSTABLE': message = `the element matching ${what} is inside something that is still animating (a dialog fading in or out): it is not pressed until that has stopped`; break;
        case 'COVERED': message = `the element matching ${what} is covered by ${by ?? 'another element'}: a click would not reach it`; break;
        case 'OFFSCREEN': message = `the element matching ${what} has no part inside the viewport`; break;
        case 'MOVED': message = `the element matching ${what} moved or was covered after the pointer arrived (${by ?? was ?? 'changed'})`; break;
        case 'LOGOUT_CONTROL': message = `the element matching ${what} is a log-out control: refused`; break;
        case 'LINK_BLOCKED': message = `${step.do === 'press' ? 'Enter on the focused element: ' : ''}the link or form would ${{ 'new-window': 'open a new window', download: 'download a file', 'other-origin': 'leave this site', logout: 'call a logout address', 'logout-page': 'open a page that logs the session out', protocol: 'open an external protocol', 'bad-href': 'go to an invalid address' }[r.why] ?? 'go somewhere the script must not go'}: refused`; break;
        case 'FILE_CHOOSER': message = `the element matching ${what} opens a file chooser: refused (this driver does not upload files)`; break;
        case 'FRAME_CLICK': message = `a click on the element matching ${what} would land inside a frame (iframe): this driver cannot see what is there, refused`; break;
        case 'NATIVE_POPUP': message = `a click on the element matching ${what} would open a native popup (a select menu, a colour chooser): this driver cannot see or answer it and it may stay on the screen, refused`; break;
        case 'NOT_EDITABLE': message = r.readonly ? `the field matching ${what} is read-only` : `the element matching ${what} is not a text field`; break;
        case 'PASSWORD_FIELD': message = `the field matching ${what} takes a password or secret: refused`; break;
        case 'NOT_FOCUSED': message = step.do === 'press' ? `the element matching ${what} does not have the focus: the key would go to something else` : `the field matching ${what} did not take the focus`; break;
        case 'KEY_TARGET': message = `Enter would go to the focused ${safeToken(r.tag) ? `<${safeToken(r.tag)}>` : 'element'}, which is not a text field and which the step did not name: name the element the Enter is for (text or selector), or press it where a text field has the focus`; break;
        case 'SCAN_LIMIT': message = 'the page has too many elements to scan'; break;
        case 'PAGE_ERROR': message = 'the page raised an error while the driver looked at it'; break;
        default: message = 'the page answered something the driver does not know';
        }
        return new StepFailure(r.code, message, facts, { transient: Boolean(r.retry) });
    }

    // ---- the tab's events
    raise(code, message, facts = {}) {
        if (this.violation) return;
        this.violation = { code, message, facts };
        this.wake?.();
    }

    guardUrl(href) {
        let u;
        try { u = new URL(href); } catch { return { code: 'NAVIGATION', message: 'the page moved to an address the driver cannot read' }; }
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return { code: 'NAVIGATION', message: 'the tab is no longer on a web page' };
        if (u.origin !== this.startOrigin) return { code: 'NAVIGATION', message: 'the page left its origin (the host changed): the run stops', facts: { why: 'origin-changed' } };
        if (/logout/i.test(u.pathname)) return { code: 'LOGOUT_PAGE', message: 'the page reached an address that logs the session out: the run stops', facts: { why: 'logout' } };
        const sites = [...new Set(this.logout.map((p) => p.site))];
        for (const id of sites) {
            const hit = logoutPage(id, href);
            if (hit) return { code: 'LOGOUT_PAGE', message: `the page reached a page that logs the session out (${hit.label}): the run stops`, facts: { why: 'logout-page' } };
        }
        return null;
    }

    watchUrl(href) {
        const v = this.guardUrl(href);
        if (v) this.raise(v.code, v.message, v.facts);
    }

    async onDialog(p) {
        const type = String(p?.type ?? 'alert');
        const declared = this.cur?.step?.dialog ?? this.script.options.dialog ?? 'stop';
        let policy = declared;
        // A page must never leave through a dialog: beforeunload is always answered "stay".
        if (type === 'beforeunload' && (policy === 'accept')) policy = 'dismiss';
        const message = typeof p?.message === 'string' ? p.message : '';
        // (the message is page text — a shop, a product, a phone number: only its length leaves this function, however short it is)
        this.dialogs.push({ type, policy: declared, at: this.cur?.i ?? null, message: `[${Array.from(message).length} chars]` });
        const accept = policy === 'accept';
        try {
            await this.tab.send('Page.handleJavaScriptDialog', { accept, ...(accept && type === 'prompt' ? { promptText: '' } : {}) }, { timeoutMs: 3000 });
        } catch { /* the dialog is gone already */ }
        if (policy === 'stop') this.stopAfter ??= { kind: 'dialog', type };
        else if (policy === 'fail') this.raise('DIALOG', `a ${clip(type, 12)} dialog opened (policy fail)`, { kind: type });
    }

    subscribe() {
        const on = (event, fn) => { this.offs.push(this.tab.on(event, fn)); };
        on('Page.javascriptDialogOpening', (p) => { this.onDialog(p); });
        on('Page.frameNavigated', (p) => {
            const f = p?.frame;
            if (!f || f.parentId !== undefined) return;
            if (this.mainFrameId === null) this.mainFrameId = f.id;
            if (f.id === this.mainFrameId) this.watchUrl(f.url);
        });
        on('Page.navigatedWithinDocument', (p) => {
            if (this.mainFrameId !== null && p?.frameId !== this.mainFrameId) return;
            if (typeof p?.url === 'string') this.watchUrl(p.url);
        });
        on('Page.windowOpen', () => { this.raise('WINDOW_OPENED', 'the page opened a new window or tab: what it sends is outside this tab\'s interception'); });
        on('Page.fileChooserOpened', () => { this.raise('FILE_CHOOSER', 'the page opened a file chooser (it was not shown): this driver uploads nothing, the run stops'); });
        on('Page.downloadWillBegin', () => { this.raise('DOWNLOAD', 'the page started a download: the run stops'); });
        on('Inspector.targetCrashed', () => { this.raise('TAB_CRASHED', 'the tab crashed'); });
        const touch = () => { this.lastNetAt = this.now(); };
        on('Network.requestWillBeSent', (p) => {
            if (this.probe && typeof p?.request?.url === 'string' && p.request.url.includes(this.probe)) { this.probeSeen = true; return; } // (our own probe: not the page's)
            if (['EventSource', 'WebSocket'].includes(p?.type)) return;
            this.netCount += 1;
            this.inflight.add(p?.requestId);
            if (this.cur && this.cur.requestIds.length < 100 && typeof p?.requestId === 'string' && /^[A-Za-z0-9._:-]{1,64}$/.test(p.requestId)) this.cur.requestIds.push(p.requestId);
            touch();
        });
        on('Network.responseReceived', (p) => { if (this.inflight.has(p?.requestId)) this.responded.set(p.requestId, this.now()); touch(); });
        on('Network.loadingFinished', (p) => { this.inflight.delete(p?.requestId); this.responded.delete(p?.requestId); touch(); });
        on('Network.loadingFailed', (p) => { this.inflight.delete(p?.requestId); this.responded.delete(p?.requestId); touch(); });
    }

    /**
     * Turn a domain on. A call that got no answer in time may still have been applied a moment later, so it is then treated as on (and switched off
     * in teardown); a call the browser refused was not.
     */
    async turnOn(method, params, flag, timeoutMs) {
        try {
            await this.cdp(method, params, { timeoutMs });
            this[flag] = true;
        } catch (err) {
            if (err instanceof StepFailure && err.code === 'CDP_TIMEOUT') this[flag] = true;
            throw err;
        }
    }

    async setup() {
        this.subscribe();
        // (never switched off again: the Page domain is the connection's, and a caller that listens to its events — capture will — must not find them dead after a run)
        await this.cdp('Page.enable', {}, { timeoutMs: this.L.setupCallMs });
        try {
            const tree = await this.cdp('Page.getFrameTree', {}, { timeoutMs: Math.min(3000, this.L.setupCallMs) });
            this.mainFrameId = tree?.frameTree?.frame?.id ?? null;
        } catch { /* the id is learned from the first navigation event */ }
        if (this.network === 'enable') await this.turnOn('Network.enable', {}, 'networkOn', this.L.setupCallMs);
        else if (this.script.steps.some((st) => st.do === 'waitIdle')) await this.probeNetwork();
        // A native file chooser cannot be answered over CDP and would sit on the operator's screen, blocking the tab: have the browser report it instead of showing it.
        try { await this.turnOn('Page.setInterceptFileChooserDialog', { enabled: true }, 'chooserOn', Math.min(3000, this.L.setupCallMs)); } catch (err) {
            if (err instanceof StepFailure && err.code === 'CONNECTION_LOST') throw err; // (a browser without it: the controls that open one are refused before the click)
        }
    }

    /**
     * With network "assume" the caller says the Network domain is on for this tab — and a waitIdle that relied on it, when it is not, says "idle" of a page it cannot see (a
     * false success). The browser reports a request of the page exactly when the domain is on, so the page is asked for one that costs nothing and goes nowhere:
     *   1. a same-origin fetch with cache "only-if-cached" (it is answered from the cache or fails, never from the network; a page's CSP that lists 'self' allows it);
     *   2. if that is not reported, a fetch of a data: URL (no traffic either; a CSP that does not allow data: blocks it before the browser reports anything — measured).
     * Not reported by either (or no way to ask): waitIdle says NETWORK_BLIND instead. (A page whose CSP allows neither is blind to the probe: give network "enable".)
     */
    async probeNetwork() {
        const token = `dy-probe-${Math.random().toString(36).slice(2, 10)}`;
        this.probe = token;
        this.probeSeen = false;
        const calls = [`fetch(location.origin + '/${token}', { cache: 'only-if-cached', mode: 'same-origin' })`, `fetch('data:text/plain,${token}')`];
        for (const call of calls) {
            try {
                await this.cdp('Runtime.evaluate', { expression: `try { ${call}.then(() => 1, () => 1); } catch (e) { } 1`, returnByValue: true }, { timeoutMs: Math.min(3000, this.L.setupCallMs) });
            } catch (err) {
                if (err instanceof StepFailure && err.code === 'CONNECTION_LOST') throw err;
            }
            for (let waited = 0; !this.probeSeen && waited < this.L.netProbeMs; waited += 25) await this.sleep(25);
            if (this.probeSeen) break;
        }
        this.netBlind = !this.probeSeen;
        this.probe = null;
    }

    /**
     * A tab that another tab covers (every background tab this tool opens is one) is `hidden` to the browser, and measured in Chrome 154: a
     * pointer move takes 5 s to be acknowledged, a wheel event never is, the page's timers run once a second (a 300 ms debounce takes a second), and
     * nothing that waits for an animation frame (a CSS transition, a popup that is positioned in one) ever happens. Emulating a focused page makes the page
     * see itself visible and focused (document.visibilityState "visible", hasFocus() true) and all of it is immediate — at the price of that
     * change for the run. Off again in teardown. Two tries: a starved background tab can be slow to answer, and the call is idempotent.
     */
    async enableFocus() {
        const ms = Math.min(3000, this.L.setupCallMs);
        for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
                await this.turnOn('Emulation.setFocusEmulationEnabled', { enabled: true }, 'focusOn', ms);
                return true;
            } catch (err) {
                if (err instanceof StepFailure && err.code === 'CONNECTION_LOST') throw err;
                if (!(err instanceof StepFailure && err.code === 'CDP_TIMEOUT')) return false; // the browser said no
            }
        }
        return false; // no answer twice: the run goes on without it (slower); teardown still switches it off, in case it was applied
    }

    /** Wait (at most gestureWaitMs) for the press or key that is on its way to be released. false: it was not. */
    async waitGesture() {
        if (!this.gesture) return true;
        try { await withDeadline(this.gesture, this.L.gestureWaitMs, () => new Error('gesture')); return true; } catch { return false; }
    }

    /**
     * Best-effort undo of what the run switched on, within teardownMs as a whole (a tab that answers nothing must not hold the end of the run for the sum of its waits: every
     * call gets what is left, at most its own limit, and a call that has no time left is not made — it counts as not undone). Returns what could not be undone
     * (focusEmulation / fileChooser / network: false; true or 'closed' — the connection ended, which undoes everything — are not reported). The Page domain is not switched off.
     */
    async teardown() {
        for (const off of this.offs) { try { off?.(); } catch { /* ignore */ } }
        this.offs = [];
        const until = Date.now() + this.L.teardownMs;
        // (a tab that ignores the timeout option must not hold the end of the run either: the wait is bounded here too)
        const quiet = (method, params, ms = 2000) => {
            const room = until - Date.now();
            if (room <= 0) return Promise.resolve(false);
            const limit = Math.min(ms, room);
            return withDeadline(this.tab.send(method, params, { timeoutMs: limit }), limit + 500, () => new Error('no answer')).then(() => true, (err) => (err?.code === 'CDP_CLOSED' ? 'closed' : false));
        };
        const undone = {};
        if (this.focusOn) undone.focusEmulation = await quiet('Emulation.setFocusEmulationEnabled', { enabled: false }, 5000);
        if (this.guardArmed) { // (a guard the page still holds would go by itself after four seconds, but not sooner)
            try { await this.page('disarm', {}, { timeoutMs: Math.max(200, Math.min(1500, until - Date.now())), force: true }); this.guardArmed = false; } catch { /* it removes itself */ }
        }
        if (this.chooserOn) undone.fileChooser = await quiet('Page.setInterceptFileChooserDialog', { enabled: false });
        if (this.networkOn) undone.network = await quiet('Network.disable', {});
        return undone;
    }

    // ---- pointer, keys
    // Nothing is dispatched once the run has been told to stop (a violation, the script's time): a step that was still going when it was cut short (its promise
    // is not cancelled) must not press a button after the run has ended. The second half of a gesture that has begun is the exception: a press is always released.
    mouse(type, x, y, extra = {}, { force = false } = {}) {
        if (!force) this.check();
        return this.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra }, { force });
    }

    /**
     * A button that went down comes up: whatever becomes of the press's answer (late, lost, refused) and whatever the run has been told since (a violation, an abort, the
     * script's time). The gesture on its way is remembered, and the run does not report itself finished before it has come up (see execute): a caller that takes its
     * interception off as soon as runSteps returns must never find a release still to come, for that release is a click the interception does not see.
     */
    async click(x, y) {
        this.check(); // once the run has been told to stop nothing goes down
        const gesture = (async () => {
            let first = null;
            try { await this.mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 }); } catch (err) { first = err; } // (sent: it comes up even when the answer did not)
            try { await this.mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 }, { force: true }); } catch (err) { this.unreleased = true; first ??= err; }
            if (first) throw first;
        })();
        this.gesture = gesture.catch(() => {});
        await gesture;
    }

    async key(k) {
        this.check();
        const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
        const gesture = (async () => {
            let first = null;
            try { await this.cdp('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...base, ...(k.text ? { text: k.text } : {}) }); } catch (err) { first = err; }
            try { await this.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, { force: true }); } catch (err) { this.unreleased = true; first ??= err; }
            if (first) throw first;
        })();
        this.gesture = gesture.catch(() => {});
        await gesture;
    }

    // ---- the guard of a press: armed by the last look (verify / prepare-type / key-target), taken off after the press, the text or the key
    /** Take the page's guard off and learn what it stopped ({ seen, blocked }). null: none was armed, or the page went away under the call (a press that navigated took it along). */
    async disarm() {
        if (!this.guardArmed) return null;
        try {
            const g = await this.page('disarm', {}, { timeoutMs: 3000, force: true });
            this.guardArmed = false;
            return g;
        } catch (err) {
            if (err instanceof StepFailure && err.code === 'CONNECTION_LOST') throw err;
            if (err instanceof StepFailure && err.transient && err.code !== 'CDP_TIMEOUT') { this.guardArmed = false; return null; }
            throw new StepFailure('CDP_TIMEOUT', 'the page did not answer after the press: whether it reached what the step named is not known', { dispatched: true });
        }
    }

    /** Do what the guard watches (`send`), then take the guard off whatever happened, and return what it stopped. The first thing that went wrong is the one thrown. */
    async guarded(send) {
        let first = null;
        try { await send(); } catch (err) { first = err; }
        let guard = null;
        try { guard = await this.disarm(); } catch (err) { first ??= err; }
        if (first) throw first;
        return guard;
    }

    /** After anything that may have moved the page: where is it now? */
    async locate() {
        try {
            const w = await this.page('where', {}, { timeoutMs: Math.min(3000, Math.max(200, this.remaining())) });
            if (w.ok && typeof w.href === 'string') this.watchUrl(w.href);
            return w;
        } catch (err) {
            if (err instanceof StepFailure && err.code === 'CONNECTION_LOST') throw err;
            return null;
        }
    }

    async settle() {
        await this.sleep(this.L.settleMs);
        await this.locate();
    }

    /**
     * A step did not find its target: is the text perhaps inside a closed shadow root, where nothing that runs in the page can see? Asked once, only for a
     * target given by text or label (a CSS selector cannot be tried on the protocol's node tree), and never on the way to a click. Best effort: any trouble
     * asking leaves the failure as it was.
     */
    async closedShadowHint(step, failure) {
        if (this.violation || this.scriptExpired() || (step.text === undefined && step.label === undefined)) return failure;
        const needle = normalizeText(step.text ?? step.label);
        if (!needle) return failure;
        let facts = null;
        try {
            const tree = await this.cdp('DOM.getDocument', { depth: -1, pierce: true }, { timeoutMs: this.L.hintCallMs });
            if (tree?.root) facts = closedShadowFacts(tree.root, needle, step.contains === true);
        } catch (err) {
            if (err instanceof StepFailure && err.code === 'CONNECTION_LOST') throw err;
        } finally {
            // (the DOM domain is switched on by getDocument; only the run's own calls have been made, nothing else listens for its events)
            await this.tab.send('DOM.disable', {}, { timeoutMs: 2000 }).catch(() => {});
        }
        if (!facts || facts.closedRoots === 0) return failure;
        if (facts.inClosed > 0) {
            return new StepFailure('OUT_OF_SCOPE', `${describeTarget(step)} exists only inside a closed shadow root (${facts.inClosed} of ${facts.closedRoots}): the page's own script cannot see into one, so this driver cannot click there`,
                { ...failure.facts, why: 'closed-shadow', closedRoots: facts.closedRoots, inClosed: facts.inClosed });
        }
        return new StepFailure(failure.code, `${failure.message} (the page has ${facts.closedRoots} closed shadow root(s); their content is out of scope)`, { ...failure.facts, closedRoots: facts.closedRoots });
    }

    // ---- the steps
    async stepWait(step) {
        if (this.remaining() < step.ms) {
            await this.sleep(Math.max(0, this.remaining()));
            throw this.timeoutFailure(null);
        }
        await this.sleep(step.ms);
        return { ms: step.ms };
    }

    async stepWaitFor(step) {
        const q = queryOf(step, 'any');
        const start = this.now();
        const n = await this.poll(async () => {
            const r = await this.page('observe', { q });
            if (!r.ok) throw this.fail(step, r);
            if (!Number.isFinite(r.n)) r.n = 0; // (a count that is not a number is not a count)
            const met = step.gone ? r.n === 0 : r.n > 0;
            return met ? { done: true, value: r.n } : { done: false, last: new StepFailure('NOT_MET', step.gone ? `${describeTarget(step)} is still visible (${r.n} match(es))` : `${describeTarget(step)} did not appear`, { n: r.n }) };
        });
        return { matched: n, waitedMs: this.now() - start };
    }

    /**
     * The requests the page has in flight. One whose response headers came more than bodyGraceMs ago and whose body has not finished is not counted: a page that never reads a
     * body (a beacon, a fetch that only wants the status) never gets its loadingFinished, and would hold waitIdle for ever. A request still waiting for its headers is in flight
     * for as long as it takes.
     */
    inflightCount() {
        const now = this.now();
        let n = 0;
        for (const id of this.inflight) {
            const at = this.responded.get(id);
            if (at === undefined || now - at < this.L.bodyGraceMs) n += 1;
        }
        return n;
    }

    async stepWaitIdle(step) {
        if (this.netBlind) throw new StepFailure('NETWORK_BLIND', 'waitIdle cannot see this tab\'s requests: the Network domain is not on for it (network "assume" was given, but the browser did not report a request of the driver\'s own probe)', {});
        const quiet = step.quietMs ?? 500;
        const before = this.netCount;
        let lastSeen = this.lastNetAt;
        let quietSince = this.now();
        const value = await this.poll(async () => {
            if (this.lastNetAt !== lastSeen) { lastSeen = this.lastNetAt; quietSince = this.now(); }
            if (this.inflightCount() === 0 && this.now() - quietSince >= quiet) return { done: true, value: true };
            return { done: false, last: new StepFailure('NOT_IDLE', `the page still had ${this.inflightCount()} request(s) in flight`, { inflight: this.inflightCount() }) };
        });
        return { idle: value, quietMs: quiet, requests: this.netCount - before, inflight: this.inflightCount() };
    }

    async stepClick(step) {
        const q = queryOf(step, 'action');
        if (step.synthetic) {
            const r = await this.poll(async () => {
                const x = await this.page('synthetic', { q, logout: this.logout });
                if (x.ok) return { done: true, value: x };
                const f = this.fail(step, x);
                if (!x.retry) throw f;
                return { done: false, last: f };
            });
            this.cur.dispatched = true;
            await this.settle();
            return { ...pickDescribe(r), via: 'synthetic', dispatched: true, matched: r.n };
        }
        const hit = await this.poll(async () => {
            const r = await this.page('prepare', { q, mode: 'click', logout: this.logout });
            if (!r.ok) {
                const f = this.fail(step, r);
                if (!r.retry) throw f;
                return { done: false, last: f };
            }
            await this.mouse('mouseMoved', r.x, r.y);
            const v = await this.page('verify', { q, x: r.x, y: r.y, click: true, arm: true }); // (the last look also arms the page's guard: see page-driver-page.mjs)
            if (!v.ok) {
                const f = this.fail(step, v);
                if (!v.retry) throw f;
                return { done: false, last: f };
            }
            if (v.armed) this.guardArmed = true;
            return { done: true, value: r };
        });
        this.cur.dispatched = true;
        const guard = await this.guarded(() => this.click(hit.x, hit.y));
        if (guard?.blocked > 0) throw pressCancelled('the pointer went down on something other than what the step named (the page changed after the last look)');
        await this.settle();
        return { ...pickDescribe(hit), via: 'trusted', dispatched: true, matched: hit.n };
    }

    async stepHover(step) {
        const q = queryOf(step, 'action');
        const hit = await this.poll(async () => {
            const r = await this.page('prepare', { q, mode: 'hover', logout: this.logout });
            if (!r.ok) {
                const f = this.fail(step, r);
                if (!r.retry) throw f;
                return { done: false, last: f };
            }
            await this.mouse('mouseMoved', r.x, r.y);
            const v = await this.page('verify', { q, x: r.x, y: r.y });
            if (!v.ok) {
                const f = this.fail(step, v);
                if (!v.retry) throw f;
                return { done: false, last: f };
            }
            return { done: true, value: r };
        });
        this.cur.dispatched = true;
        await this.settle();
        return { ...pickDescribe(hit), dispatched: true, matched: hit.n };
    }

    async stepCheck(step) {
        const want = step.checked !== false;
        const q = { kind: 'action', row: step.row, ...(step.nth !== undefined ? { nth: step.nth } : {}), ...(step.within ? { within: step.within } : {}) };
        const hit = await this.poll(async () => {
            const r = await this.page('prepare-check', { q, want, logout: this.logout });
            if (!r.ok) {
                const f = this.fail(step, r);
                if (!r.retry) throw f;
                return { done: false, last: f };
            }
            if (r.already) return { done: true, value: r };
            await this.mouse('mouseMoved', r.x, r.y);
            const v = await this.page('check-verify', { q, x: r.x, y: r.y, arm: true });
            if (!v.ok) {
                const f = this.fail(step, v);
                if (!v.retry) throw f;
                return { done: false, last: f };
            }
            if (v.armed) this.guardArmed = true;
            return { done: true, value: r };
        });
        if (hit.already) return { clicked: false, state: hit.state, before: hit.state, after: hit.state, matched: hit.n };
        this.cur.dispatched = true;
        const guard = await this.guarded(() => this.click(hit.x, hit.y));
        if (guard?.blocked > 0) throw pressCancelled('the pointer went down on something other than the box the step named (the page changed after the last look)');
        const goal = want ? 'checked' : 'unchecked';
        let state = hit.state;
        const until = Math.min(this.now() + 2000, this.scriptDeadline, this.cur.deadline);
        for (;;) {
            this.check();
            const s = await this.page('check-state', { q });
            if (s.ok) { state = s.state; if (state === goal) break; }
            if (this.now() >= until) break;
            await this.sleep(Math.min(this.L.pollMs, Math.max(1, until - this.now())));
        }
        await this.settle();
        if (state !== goal) throw new StepFailure('NOT_TOGGLED', `the checkbox did not become ${goal} after the click`, { before: hit.state, after: state, dispatched: true });
        return { clicked: true, before: hit.state, after: state, tag: hit.tag, matched: hit.n };
    }

    async stepType(step) {
        const q = { kind: 'input', ...targetOf(step) };
        const clear = step.clear === true;
        const prep = await this.poll(async () => {
            const r = await this.page('prepare-type', { q, clear, arm: true }); // (focuses the field, then arms the page's guard: the text must arrive at THIS field)
            if (r.ok) { if (r.armed) this.guardArmed = true; return { done: true, value: r }; }
            const f = this.fail(step, r);
            if (!r.retry) throw f;
            return { done: false, last: f };
        });
        const guard = await this.guarded(async () => {
            this.check();
            this.cur.dispatched = true;
            if (step.value !== '') await this.cdp('Input.insertText', { text: step.value });
            else await this.key(BACKSPACE);
        });
        if (guard?.blocked > 0) throw new StepFailure('NOT_FOCUSED', 'the text arrived where the field the step named was not (the page moved the focus after the last look): it was cancelled in the page, nothing was typed', { dispatched: true });
        const f = await this.page('field-state', { q });
        if (!f.ok) throw new StepFailure('NOT_TYPED', 'the field could not be found again after the text was typed (the page rebuilt it)', { dispatched: true });
        const expected = clear ? step.value.length : prep.before + step.value.length;
        // Only "nothing happened" is a failure: a formatter or a maxlength may make the field differ from the plain sum (`verified` says).
        if (step.value !== '' && !clear && f.length === prep.before) throw new StepFailure('NOT_TYPED', 'the field did not take the text', { dispatched: true, fieldLength: f.length });
        if (step.value !== '' && clear && f.length === 0) throw new StepFailure('NOT_TYPED', 'the field is empty after the text was typed', { dispatched: true, fieldLength: f.length });
        if (step.value === '' && f.length !== 0) throw new StepFailure('NOT_TYPED', 'the field was not emptied', { dispatched: true, fieldLength: f.length });
        return { tag: prep.tag, kind: prep.kind, chars: step.value.length, cleared: clear, fieldLength: f.length, verified: f.length === expected, matched: prep.n };
    }

    /**
     * A key goes to whatever has the focus. The answer says who that is (tag, role, short label), and Enter — which does what a click on the focused control does — goes only to
     * a text field or to the element the step named (the press fails while the focus is somewhere else, and waits a moment for it to arrive). Whatever the focus is on, a
     * link to another site, a submit that would leave, a log-out control are refused as they are for a click.
     */
    async stepPress(step) {
        const q = step.selector !== undefined || step.text !== undefined ? queryOf(step, 'action') : null;
        const who = await this.poll(async () => {
            const g = await this.page('key-target', { q, key: step.key, logout: this.logout, arm: step.key === 'Enter' });
            if (g.ok) { if (g.armed) this.guardArmed = true; return { done: true, value: g }; }
            const f = this.fail(step, g);
            if (!g.retry) throw f;
            return { done: false, last: f };
        });
        const guard = await this.guarded(() => this.key(KEYS[step.key]));
        this.cur.dispatched = true;
        if (guard?.blocked > 0) throw new StepFailure('NOT_FOCUSED', 'the key arrived where the element the step looked at no longer was (the page moved the focus): it was cancelled in the page', { dispatched: true });
        await this.settle();
        return { key: step.key, dispatched: true, ...pickDescribe(who) };
    }

    async stepScroll(step) {
        const hasTarget = step.selector !== undefined || step.text !== undefined || step.row !== undefined || step.within !== undefined;
        const q = hasTarget ? queryOf(step, 'any') : null;
        if (step.y !== undefined) {
            const w = await this.poll(async () => {
                const r = await this.page('wheel-point', { q });
                if (r.ok) return { done: true, value: r };
                const f = this.fail(step, r);
                if (!r.retry) throw f;
                return { done: false, last: f };
            });
            await this.mouse('mouseWheel', w.x, w.y, { deltaX: 0, deltaY: step.y });
            this.cur.dispatched = true;
            await this.sleep(this.L.settleMs);
            return { deltaY: step.y, scrolled: true, ...(w.tag ? pickDescribe(w) : {}) };
        }
        const r = await this.poll(async () => {
            const x = await this.page('scroll-into-view', { q });
            if (x.ok) return { done: true, value: x };
            const f = this.fail(step, x);
            if (!x.retry) throw f;
            return { done: false, last: f };
        });
        await this.sleep(this.L.settleMs);
        return { scrolled: true, ...pickDescribe(r), matched: r.n };
    }

    async observeOnce(step) {
        const q = queryOf(step, 'any');
        const r = await this.page('observe', { q });
        if (!r.ok) throw this.fail(step, r);
        return { ...r, n: Number.isFinite(r.n) ? r.n : 0 };
    }

    async stepCount(step) {
        const meets = (n) => (step.expect === undefined ? true
            : typeof step.expect === 'number' ? n === step.expect
                : (step.expect.min === undefined || n >= step.expect.min) && (step.expect.max === undefined || n <= step.expect.max));
        const n = await this.poll(async () => {
            const r = await this.observeOnce(step);
            return meets(r.n) ? { done: true, value: r.n } : { done: false, last: new StepFailure('ASSERTION', `${describeTarget(step)}: ${r.n} visible match(es), expected ${describeExpect(step.expect)}`, { n: r.n, expect: step.expect }) };
        });
        return { n, ...(step.expect !== undefined ? { expect: step.expect, expectMet: true } : {}) };
    }

    async stepExists(step) {
        const n = await this.poll(async () => {
            const r = await this.observeOnce(step);
            return (r.n > 0) === step.expect ? { done: true, value: r.n } : { done: false, last: new StepFailure('ASSERTION', `${describeTarget(step)}: ${r.n > 0 ? 'found' : 'not found'}, expected ${step.expect ? 'found' : 'not found'}`, { n: r.n, expect: step.expect }) };
        });
        return { n, expect: step.expect, expectMet: true };
    }

    async stepSurvey(step) {
        const q = {};
        if (step.scope) {
            const { row, ...within } = step.scope;
            if (within.selector !== undefined || within.dialog) q.within = within;
            if (row) q.row = row;
        }
        const r = await this.page('survey', { q: Object.keys(q).length ? q : null, max: step.max ?? 80 });
        if (!r.ok) throw this.fail(step, r);
        return {
            interactive: r.interactive, visible: r.visible, listed: r.listed, truncated: r.truncated, elements: r.elements, rows: r.rows,
            rowCount: r.rowsTotal, dialogCount: r.dialogs, iframes: r.iframes, ...(step.reveal === true ? { revealed: true } : {}),
        };
    }

    // ---- the loop
    async execute() {
        const steps = this.script.steps;
        const records = [];
        const result = { ok: false, steps: records };
        const t0 = this.now();
        // (the caller's cap wins over the script's own: a script that declares ten minutes cannot outlive the window its caller has)
        this.totalTimeoutMs = Math.min(this.script.options.totalTimeoutMs ?? this.L.totalTimeoutMs, this.L.maxTotalMs);
        this.scriptDeadline = t0 + this.totalTimeoutMs;
        this.cur = null;
        this.waitForViolation = new Promise((resolve) => { this.wake = resolve; });
        let onAbort = null;
        try {
            if (this.signal) {
                // The caller can end the run at any moment (capture is interrupted and its interception is about to come off): like a violation, it cuts the running
                // step short and nothing more is sent — a press that went down still comes up.
                if (this.signal.aborted) {
                    result.stopReason = 'aborted';
                    result.error = 'the run was aborted by its caller before its first step';
                    result.notRun = steps.length;
                    return result;
                }
                onAbort = () => this.raise('ABORTED', 'the run was aborted by its caller');
                this.signal.addEventListener('abort', onAbort, { once: true });
            }
            await this.setup();
            const start = await this.page('where', {}, { timeoutMs: this.L.setupCallMs });
            result.page = { visibility: safeToken(start.visibility) ?? null, focused: typeof start.focused === 'boolean' ? start.focused : null };
            result.page.focusEmulation = false;
            let origin = null;
            try { origin = new URL(start.href).origin; } catch { /* handled below */ }
            const webPage = /^https?:\/\//i.test(String(start.href));
            if (!webPage || !origin || origin === 'null') {
                result.stopReason = 'bad-start';
                result.error = 'the tab is not on a web page';
                return result;
            }
            this.startOrigin = origin;
            this.logout = logoutListFor(origin);
            const atStart = this.guardUrl(start.href);
            if (atStart) {
                result.stopReason = atStart.code === 'LOGOUT_PAGE' ? 'logout-page' : 'bad-start';
                result.error = atStart.message;
                return result;
            }
            const acts = steps.some((st) => ACTING_STEPS.has(st.do));
            if (this.focusEmulation === true || (this.focusEmulation === 'auto' && start.visibility === 'hidden' && acts)) result.page.focusEmulation = await this.enableFocus();
            if (this.violation) {
                // something happened while the run was being set up (the caller aborted, a window opened): no step is started
                result.stopReason = STOP_REASONS[this.violation.code] ?? 'step-failed';
                result.error = this.violation.message;
                result.notRun = steps.length;
                return result;
            }
            for (let i = 0; i < steps.length; i += 1) {
                const step = steps[i];
                const s0 = this.now();
                const timeoutMs = step.do === 'wait' ? step.ms + 2000
                    : step.timeoutMs ?? (step.do === 'count' || step.do === 'exists' ? this.L.assertTimeoutMs : this.script.options.stepTimeoutMs ?? this.L.stepTimeoutMs);
                this.cur = { i, step, t0: s0, deadline: s0 + timeoutMs, dispatched: false, requestIds: [] };
                this.notify({ phase: 'start', i, do: step.do, ...(step.note ? { note: step.note } : {}), startedAt: s0 });
                let rec;
                try {
                    if (this.violation) this.check();
                    if (this.scriptExpired()) this.check();
                    const detail = await Promise.race([
                        this.runOne(step),
                        this.waitForViolation.then(() => { throw new StepFailure(this.violation.code, this.violation.message, this.violation.facts ?? {}); }),
                    ]);
                    rec = { i, do: step.do, ok: true, ms: this.now() - s0, detail: cleanDetail(detail, contextOf(step)) };
                } catch (err) {
                    let f = err instanceof StepFailure ? err : new StepFailure('DRIVER_ERROR', `the driver failed on this step (${clip(String(err?.message ?? err), 80)})`);
                    if (f.code === 'NOT_FOUND' && HINTABLE.has(step.do)) {
                        try { f = await this.closedShadowHint(step, f); } catch (hintErr) { if (!(hintErr instanceof StepFailure && hintErr.code === 'CONNECTION_LOST')) throw hintErr; f = hintErr; }
                    }
                    rec = {
                        i, do: step.do, ok: false, ms: this.now() - s0,
                        detail: cleanDetail({ error: f.code, message: f.message, ...f.facts, ...(this.cur.dispatched ? { dispatched: true } : {}) }, contextOf(step)),
                    };
                    result.stopReason = STOP_REASONS[f.code] ?? 'step-failed';
                }
                // when it began and ended (the caller's clock) and the ids of the requests the browser reported meanwhile — ids only — so that what an interception recorded can
                // be laid against the step that made it
                rec.startedAt = s0;
                rec.endedAt = this.now();
                rec.requestIds = [...this.cur.requestIds];
                if (step.note) rec.note = step.note;
                records.push(rec);
                this.log(formatStep(rec, steps.length));
                this.notify({ phase: 'end', i, do: step.do, ok: rec.ok, rec });
                if (!rec.ok) { result.stoppedAt = i; break; }
                if (this.violation) {
                    // The page did something the run must not go on after (seen between two steps).
                    result.stoppedAt = i;
                    result.stopReason = STOP_REASONS[this.violation.code] ?? 'step-failed';
                    result.error = this.violation.message;
                    break;
                }
                if (this.stopAfter) {
                    result.stoppedAt = i;
                    result.stopReason = 'dialog';
                    result.error = `a ${clip(this.stopAfter.type, 12)} dialog opened during step ${i}; it was dismissed and the run stopped (dialog policy stop)`;
                    break;
                }
            }
            result.ok = !result.stopReason && records.length === steps.length && records.every((r) => r.ok);
            if (!result.ok && result.stoppedAt !== undefined) result.notRun = steps.length - result.stoppedAt - 1;
            return result;
        } catch (err) {
            const f = err instanceof StepFailure ? err : new StepFailure('DRIVER_ERROR', clip(String(err?.message ?? err), 80));
            result.stopReason = f.code === 'CONNECTION_LOST' ? 'connection-lost' : 'setup-failed';
            result.error = f.message;
            return result;
        } finally {
            if (onAbort) this.signal.removeEventListener('abort', onAbort);
            this.cur = null;
            result.requests = this.netCount;
            if (this.dialogs.length) result.dialogs = this.dialogs.map((d) => ({ type: safeToken(d.type) ?? 'dialog', policy: d.policy, ...(d.at !== null ? { at: d.at } : {}), message: d.message }));
            // "finished" means nothing more will be sent: a press that went down comes up BEFORE the run reports itself done (a step that was cut short, by an abort or a window,
            // has its release still on the way, and a caller that takes its interception off on our return would meet it as a click nobody intercepts)
            const settled = await this.waitGesture();
            const t1 = this.now();
            const undone = await this.teardown();
            result.teardownMs = this.now() - t1;
            result.ms = this.now() - t0; // (the whole of it: what the caller waited for, the teardown included)
            // what could not be undone, and what that means (an empty list: nothing is said)
            const notes = [];
            const cleanup = {};
            if (undone.focusEmulation === false) { cleanup.focusEmulationOff = false; notes.push('the tab may go on seeing itself as visible and focused until the connection to it closes'); }
            if (undone.fileChooser === false) { cleanup.fileChooserInterceptOff = false; notes.push('a file chooser the page opens is still reported instead of shown'); }
            if (undone.network === false) { cleanup.networkOff = false; notes.push('the Network domain that this run switched on is still on'); }
            if (!settled) { cleanup.gestureOpen = true; notes.push(`a press or a key was still on its way when the run ended and its release did not come back within ${this.L.gestureWaitMs} ms`); }
            else if (this.unreleased) { cleanup.gestureOpen = true; notes.push('the release of a press or a key was sent and its answer never came back: the browser may still think it is down'); }
            if (notes.length) result.cleanup = { ...cleanup, note: notes.join('; ') };
        }
    }

    runOne(step) {
        switch (step.do) {
        case 'wait': return this.stepWait(step);
        case 'waitFor': return this.stepWaitFor(step);
        case 'waitIdle': return this.stepWaitIdle(step);
        case 'click': return this.stepClick(step);
        case 'hover': return this.stepHover(step);
        case 'check': return this.stepCheck(step);
        case 'type': return this.stepType(step);
        case 'press': return this.stepPress(step);
        case 'scroll': return this.stepScroll(step);
        case 'count': return this.stepCount(step);
        case 'exists': return this.stepExists(step);
        case 'survey': return this.stepSurvey(step);
        default: return Promise.reject(new StepFailure('BAD_STEP', 'unknown step type'));
        }
    }
}

function targetOf(step) {
    const q = {};
    if (step.selector !== undefined) q.selector = step.selector;
    if (step.text !== undefined) q.text = step.text;
    if (step.label !== undefined) q.label = step.label;
    if (step.contains) q.contains = true;
    if (step.nth !== undefined) q.nth = step.nth;
    if (step.row) q.row = { containing: step.row.containing };
    if (step.within) q.within = { ...step.within };
    return q;
}

function queryOf(step, kind) {
    return { kind, ...targetOf(step) };
}

/** The target as the script gave it, cut short: it is the script's own text, and messages stay short. */
export function describeTarget(step) {
    if (step.do === 'press' && step.selector === undefined && step.text === undefined) return `the focused element (key ${clip(step.key, 12)})`;
    const scope = `${step.row ? ` in the row containing "${clip(step.row.containing)}"` : ''}${step.within ? ' within the given container' : ''}`;
    if (step.selector !== undefined) return `selector "${clip(step.selector, 40)}"${scope}`;
    if (step.label !== undefined) return `label "${clip(step.label)}"${step.contains ? ' (contains)' : ''}${scope}`;
    if (step.text !== undefined) return `text "${clip(step.text)}"${step.contains ? ' (contains)' : ''}${scope}`;
    return `the row containing "${clip(step.row?.containing ?? '')}"${scope}`;
}

function describeExpect(e) {
    if (e === undefined) return 'anything';
    if (typeof e === 'number') return String(e);
    return `${e.min !== undefined ? `at least ${e.min}` : ''}${e.min !== undefined && e.max !== undefined ? ' and ' : ''}${e.max !== undefined ? `at most ${e.max}` : ''}`;
}

const pickDescribe = (r) => ({ tag: r.tag, role: r.role, label: r.label, labelChars: r.labelChars, inRow: r.inRow, inDialog: r.inDialog });
/** The page's guard cancelled the press at the instant it arrived: it was a press, but not on what the step named (the page changed after the last look). */
const pressCancelled = (what) => new StepFailure('MOVED', `${what}: the press was cancelled in the page, its own handlers never saw it`, { dispatched: true });

/** One line for a log: the step's index, type, verdict, time and the short facts of its detail. Same discipline as the record. */
export function formatStep(rec, total) {
    const d = rec.detail ?? {};
    const facts = [];
    if (d.tag) facts.push(d.tag);
    if (d.role && d.role !== d.tag) facts.push(d.role);
    if (d.label) facts.push(`"${d.label}"`);
    for (const k of ['matched', 'n', 'chars', 'requests', 'waitedMs']) if (d[k] !== undefined) facts.push(`${k}=${d[k]}`);
    if (d.dispatched) facts.push('dispatched');
    const head = `driver ${rec.i + 1}${total ? `/${total}` : ''} ${rec.do} ${rec.ok ? 'ok' : 'FAILED'} (${rec.ms} ms)`;
    if (rec.ok) return `${head}${facts.length ? ` ${facts.join(' ')}` : ''}`;
    return `${head} [${d.error ?? 'ERROR'}] ${d.message ?? ''}`.trim();
}

/**
 * Run a validated script in one tab. Sequential; stops at the first failed step; every step has a timeout (default 10 s) and the
 * script a total timeout (default 120 s; `limits.maxTotalMs` caps it whatever the script declares). Returns { ok, steps: [{ i, do, ok, ms, startedAt, endedAt,
 * requestIds, detail, note? }], stoppedAt?, notRun?, stopReason?, error?, ms, teardownMs, requests, dialogs?, page, cleanup? }. `ms` is what the caller waited for (the
 * teardown included); a press that went down has come up before it returns (see `gestureWaitMs`), so a caller that takes its interception off on the return never meets a
 * release. `cleanup` only when something could not be put back: { focusEmulationOff, fileChooserInterceptOff, networkOff, gestureOpen: false | true, note }.
 *
 * @param {object}   o
 * @param {object}   o.tab        { send(method, params, opts?), on(event, handler) -> off }
 * @param {object[]|object} o.steps  the steps (or a whole script object); validated again here
 * @param {object}   [o.options]  { dialog, stepTimeoutMs, totalTimeoutMs } when `steps` is a bare array
 * @param {function} [o.log]      called with one short line per step
 * @param {function} [o.onStep]   called with { phase: 'start', i, do, note?, startedAt } before each step and { phase: 'end', i, do, ok, rec } after it (rec: the record that is
 *                                in the result): a caller that writes the run down as it goes knows, when it is killed, which step was under way. A throwing onStep is ignored.
 * @param {function} [o.now]      () => ms (default Date.now)
 * @param {function} [o.sleep]    (ms) => Promise (default the timer)
 * @param {object}   [o.limits]   overrides of DEFAULT_LIMITS
 * @param {string}   [o.network]  'assume' (default): the caller has enabled the Network domain (capture does; re-enabling could change its
 *                                settings) — waitIdle counts what it is told, after a probe that checks the assumption (NETWORK_BLIND when it is not true);
 *                                'enable': this run enables and disables it
 * @param {AbortSignal} [o.signal] the caller ends the run with it (capture is interrupted; its interception is about to come off): the running step is cut short, no further
 *                                input is sent (a press that went down comes up — before runSteps returns), the result says stopReason 'aborted'. Already aborted: nothing is touched.
 * @param {boolean|string} [o.focusEmulation] emulate a focused, visible page for the run: 'auto' (default) only when the tab is hidden at the start and the
 *                                script acts on the page (click, hover, check, type, press, scroll: measured in Chrome 154, in a hidden tab a pointer move takes 5 s,
 *                                a wheel never returns, timers run once a second and animation frames never come); true always; false never. It changes what the
 *                                page can observe, and is undone at the end.
 */
export async function runSteps({ tab, steps, options = {}, log = () => {}, onStep, now = Date.now, sleep = realSleep, limits = {}, network = 'assume', focusEmulation = 'auto', signal } = {}) {
    if (!tab || typeof tab.send !== 'function' || typeof tab.on !== 'function') throw new TypeError('runSteps needs a tab with send() and on()');
    if (!['assume', 'enable'].includes(network)) throw new TypeError('network must be "assume" or "enable"');
    if (![true, false, 'auto'].includes(focusEmulation)) throw new TypeError('focusEmulation must be true, false or "auto"');
    if (signal !== undefined && !(signal && typeof signal.aborted === 'boolean' && typeof signal.addEventListener === 'function' && typeof signal.removeEventListener === 'function')) throw new TypeError('signal must be an AbortSignal');
    const L = { ...DEFAULT_LIMITS, ...limits };
    const script = parseSteps(Array.isArray(steps) ? { steps, ...options } : steps, { limits: L });
    if (onStep !== undefined && typeof onStep !== 'function') throw new TypeError('onStep must be a function');
    return new Run({ tab, script, log, onStep, now, sleep, limits: L, network, focusEmulation, signal }).execute();
}
