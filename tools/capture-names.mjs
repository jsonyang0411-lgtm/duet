#!/usr/bin/env node
// tools/capture-names.mjs — W0-1, the minimal version, of docs/EVIDENCE-CAMPAIGN.md section 7 (rule 9 of section 2, step 0.1 of section 5): the reader of a capture result file that prints NAMES AND SHAPES.
//
//   node tools/capture-names.mjs <capture-result-file>
//
// The file is what `dy capture --block-writes … --out <file>` writes: it holds the requests the interception stopped (blockedRaw) with their URLs, headers and bodies, account identifiers, signed
// addresses, and — with --with-values — the answers. It lives outside the repository (0600) and is read by this script only. What is printed: for blockWrites.beforeArming, uncovered, escaped, afterWindow and
// notBlocked, the method, host and path of each group, how many, and the names of the query and body keys; for blockedRaw, the same per (method, path) with the keys of the query and of the body IN ORDER and the
// TYPE of each value (never the value), the header names, and flags (type, reason, answered, leaving, context kind); and a summary of the other blockWrites fields. Not part of this job: the comparison of
// a request with the code that builds it (rule 20 of section 2) — it is the rest of W0-1, not built. Not read either: the `raw` of a --with-values run (the page's reads and their answers) and the `driver` block of a
// --script run (what step 0.3 of the plan asks to be read): the minimal version reads blockWrites, blockedRaw and notBlocked, and nothing else of the file.
//
// How a value is kept out of the output. Every piece of text that comes from the file reaches the output through one of four functions:
//   num(v)      a non-negative integer below 100000, otherwise a placeholder
//   yesNo(v)    yes / no for a boolean, otherwise a placeholder
//   word(v, S)  the word itself when it is one of a fixed vocabulary S, otherwise <other>
//   maskName    a NAME (a key, a path segment, a host, a header name): a digit run of 6 or more becomes <digits>, a name with 8 or more digits in all has every run of digits masked, a word of 16 or more letters and
//               digits that has a digit in it (unless it is built like a camelCase identifier with at most two digits), a hex word of 12 or more, or a name that is such a token cut by - or _ becomes <id>, a name with a
//               character outside a narrow alphabet or longer than 48 characters becomes <key:N chars>
// The text of an error, a page title, a query value, a body value, a header value, a cookie is never passed to any of the four. A name made of ordinary letters is printed as it is, however long — that is what the
// reader is for: the endpoints of these sites are long words of letters (getInActiveCrowdOnAudiencePackage), and a random token of 24 characters has no digit in it about once in seventy — so a short opaque name without
// a digit run is not hidden either: names are data that the code of the page chose, and this tool does not decide what is secret in them. The last two lines of an output are a recap and a fixed note (NOTE).
//
// What this tool does not do: it writes nothing, contacts no browser and no platform, and reads no file but the one it is given (it asks the file system about the directories above it — their real path, their
// device and inode, whether one holds a .git — to see whether one is a repository). It refuses a file inside the repository of this tool or inside any git working tree, a symbolic link, a file that is not a regular file, a file that group or others can touch, a file over
// 32 MiB, a file that is not JSON and JSON that is not a capture result. It has never been run on a real capture file: it was tested on files the tests made, with canary strings in every slot
// (test/capture-names.test.mjs; docs/VALIDATION.md section 26).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MAX_BYTES = 32 * 1024 * 1024;
export const NAME_CAP = 48; // the longest name printed, in characters
export const PATH_CAP = 200; // the longest path considered at all
export const SEGMENT_CAP = 16; // the most segments of a path printed
export const LIST_CAP = 24; // the most names in one printed list
export const SHAPE_DEPTH = 4; // the deepest level of a JSON shape printed
export const SHAPE_KEYS = 24; // the most keys of one object in a shape
export const SHAPE_CHARS = 400; // the longest shape printed
export const GROUP_CAP = 80; // the most groups printed in one list
export const NUMBER_CAP = 100000; // a number from this up is not printed
const SCAN_CAP = 500; // the most elements of one array of names that are looked at
const SHAPES_PER_GROUP = 5; // the most distinct query / body shapes printed per group
const SENTENCE_CAP = 2000; // a notCovered sentence longer than this is not matched

// ---- the four functions that let text of the file reach an output

const ALPHABETS = Object.freeze({
    key: /^[A-Za-z0-9_.:\-[\]]+$/,
    header: /^[A-Za-z0-9_.:\-]+$/,
    segment: /^[A-Za-z0-9_.~\-]+$/,
    host: /^[A-Za-z0-9.\-]+$/,
});

/** A count for a placeholder: the number itself below the cap, ">=1e5" from it. */
const countText = (n) => (n >= NUMBER_CAP ? '>=1e5' : String(n));

// Built like an identifier: it begins with a letter, every capital is followed by a small letter, and a digit follows a small letter or a digit. (The three ways to go on begin with different characters, so there is no
// nested repetition of the same characters: this runs on the names of a file and must not backtrack.)
const IDENTIFIER = /^(?:[A-Z](?=[a-z])|[a-z])(?:[a-z]|[A-Z](?=[a-z])|\d)*$/;

/**
 * A camelCase name, as the endpoints of these sites are spelled (ListRoi2ProductNotDeleted, getBizUserListv2): built like an identifier, a capital somewhere, at most two digits in all. A token is almost never all three.
 * A version suffix of a capital V and one or two digits at the end (getProductListV2, getSubScoreMetricsV10) is part of the name: the rest of the name is judged.
 */
function identifierLike(text) {
    const body = text.replace(/V\d{1,2}$/, '');
    return /[A-Z]/.test(body) && IDENTIFIER.test(body) && (body.match(/\d/g) ?? []).length <= 2;
}

/**
 * A word that looks like a token (a digest, a base64 string, an id with letters). A word of letters only is a name, however long: a random base62 token of 24 characters has no digit in it about once in seventy (less often the longer it is), and
 * the endpoints of these sites are long words of letters (getInActiveCrowdOnAudiencePackage). See the tests for the boundaries and for the share of random tokens that get through.
 */
function tokenLike(text) {
    if (text.length >= 16 && /\d/.test(text) && /[A-Za-z]/.test(text) && !identifierLike(text)) return true;
    if (text.length >= 12 && /^[0-9a-fA-F]+$/.test(text) && /[a-fA-F]/.test(text)) return true;
    return false;
}

/**
 * A token that '-' or '_' cut into short words (base64url has both), each too short for tokenLike: judged by the letters and digits of the whole name — 16 or more, a digit, capitals and small letters, not built like
 * an identifier. A name of small letters only (snake_case, kebab-case, with a version number in it) is not one, and neither is one built like an identifier.
 */
function cutToken(value) {
    if (!/[-_]/.test(value)) return false;
    const compact = value.replace(/[^A-Za-z0-9]/g, '');
    return compact.length >= 16 && /\d/.test(compact) && /[A-Z]/.test(compact) && /[a-z]/.test(compact) && !identifierLike(compact);
}

/** A name from the file, masked. `kind` picks the alphabet: key (default), header, segment (one part of a path), host. */
export function maskName(value, kind = 'key') {
    if (typeof value !== 'string') return '<not a string>';
    if (value === '') return '<empty>';
    const label = Object.hasOwn(ALPHABETS, kind) ? kind : 'key';
    if (value.length > NAME_CAP || !ALPHABETS[label].test(value)) return `<${label}:${countText(value.length)} chars>`;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return '<id>'; // a UUID: one id, not five words
    if (cutToken(value)) return '<id>';
    let masked = value.replace(/[A-Za-z0-9]+/g, (w) => (tokenLike(w) ? '<id>' : w));
    masked = masked.replace(/\d{6,}/g, '<digits>');
    // an id split by separators (4455_6677, 123-456-789) has no long run: eight digits in all are enough to hide every run of digits in the name
    if ((masked.match(/\d/g) ?? []).length >= 8) masked = masked.replace(/\d+/g, '<d>');
    return masked;
}

/** The path of a URL, segment by segment. */
export function maskPath(value) {
    if (typeof value !== 'string') return '<not a string>';
    if (value === '') return '<empty>';
    if (value.length > PATH_CAP) return `<path:${countText(value.length)} chars>`;
    const parts = value.split('/');
    const shown = parts.slice(0, SEGMENT_CAP).map((s) => (s === '' ? '' : maskName(s, 'segment')));
    return `${shown.join('/')}${parts.length > SEGMENT_CAP ? '/…' : ''}`;
}

/** A host, with its port (up to five digits) kept. Nothing at all is "-". */
export function maskHost(value) {
    if (value === null || value === undefined || value === '') return '-';
    if (typeof value !== 'string') return '<not a string>';
    const m = /^(.*):(\d{1,5})$/.exec(value);
    return m ? `${maskName(m[1], 'host')}:${m[2]}` : maskName(value, 'host');
}

/** A count: a non-negative integer below 100000 as it is; a bigger one, a fraction or a negative number is not printed. */
export function num(value) {
    if (typeof value !== 'number') return '<not a number>';
    if (!Number.isInteger(value) || value < 0) return '<number>';
    return countText(value);
}
const numOrDash = (value) => (value === undefined || value === null ? '-' : num(value));

export function yesNo(value) {
    if (value === true) return 'yes';
    if (value === false) return 'no';
    return value === null || value === undefined ? '-' : '<not a boolean>';
}

/** `value` when it is one of the fixed vocabulary, nothing of it otherwise. */
export function word(value, vocabulary) {
    if (typeof value !== 'string') return value === null || value === undefined ? '-' : '<not a string>';
    return vocabulary.has(value) ? value : '<other>';
}

const METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'DELETE', 'PATCH', 'CONNECT', 'TRACE']);
const TYPES = new Set(['Document', 'Stylesheet', 'Image', 'Media', 'Font', 'Script', 'TextTrack', 'XHR', 'Fetch', 'Prefetch', 'EventSource', 'WebSocket', 'Manifest', 'SignedExchange', 'Ping', 'CSPViolationReport', 'Preflight', 'FedCM', 'Other']);
const REASONS = new Set(['pattern', 'write', 'logout']);
const VIAS = new Set(['page', 'iframe', 'service_worker', 'worker', 'shared_worker', 'child', 'other', 'browser', 'webview', 'background_page', 'tab']);
const BODY_KINDS = new Set(['json', 'form', 'text']);
const SITES = new Set(['qianchuan', 'fxg', 'compass', 'buyin']);

// ---- what the writer can say is not covered (src/commands/capture.mjs): a closed vocabulary

const WORKER_NAMES = ['shared worker', 'service worker', 'dedicated worker'];
const WORKER_OWNERS = ['of the site', 'of unknown origin', 'of a frame of this tab', 'of a related origin'];
const WORKER_STATES = ['started while armed', 'already gone', 'not attached, started while armed', 'not attached, already gone'];
const CHECKS = ['windows this tab opened, and workers, that came and went again (Target.setDiscoverTargets)', 'the targets of this tab and site (Target.getTargets)', 'the service worker that controls this page'];
export const UNCOVERED_KINDS = new Set([
    'frames of other sites and service workers', 'service workers are not bypassed', 'service worker controlling this page', 'dedicated worker not bypassing service workers',
    'window opened by this tab', 'window opened by this tab (already closed)', 'new window while armed (opener not known)', 'new window while armed (opener not known, already closed)',
    'frame closed while armed', 'frame closed when the run left the page', 'open WebSocket', 'other tab of the site', 'out-of-process iframe',
    'service worker of the site', 'service worker of a frame of this tab', 'service worker of a related origin',
    'shared worker of the site', 'shared worker of a frame of this tab', 'shared worker of a related origin',
    ...CHECKS.map((what) => `could not check: ${what}`),
    ...WORKER_NAMES.flatMap((name) => WORKER_OWNERS.flatMap((owner) => WORKER_STATES.map((state) => `${name} ${owner} (${state})`))),
]);

const SAME = (text) => [new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), () => text];
const NOT_COVERED = [
    SAME('the window was never armed: nothing but the --block texts was intercepted'),
    SAME('the run was interrupted: what appeared after arming was not looked for at the end'),
    SAME('the connection to the tab was lost'),
    SAME('the page driver had not stopped when the interception ended (it was told to stop first): what it sends from here on is not intercepted'),
    SAME('the driver could not confirm that a press or a key it sent was released before the interception ended'),
    [/^the run failed \([\s\S]*\): what happened after that is not known$/, () => 'the run failed (text omitted): what happened after that is not known'],
    [/^the tab this run opened was closed without having been left under the interception \([\s\S]*\): what its pagehide \/ unload handlers sent as it closed was not stopped$/,
        () => 'the tab this run opened was closed without having been left under the interception (text omitted): what its pagehide / unload handlers sent as it closed was not stopped'],
    [/^WebSocket messages sent after arming \((\d{1,5}) over (\d{1,5}) connection\(s\)\)$/, (m) => `WebSocket messages sent after arming (${num(Number(m[1]))} over ${num(Number(m[2]))} connection(s))`],
    [/^(\d{1,5}) request\(s\) that escaped$/, (m) => `${num(Number(m[1]))} request(s) that escaped`],
    [/^(\d{1,5}) request\(s\) that could not be failed$/, (m) => `${num(Number(m[1]))} request(s) that could not be failed`],
];

/** An entry of blockWrites.notCovered (or an uncovered kind) in the words of the writer; the free text inside a sentence is left out; anything else is not said. */
export function notCoveredLabel(value) {
    if (typeof value !== 'string') return '<not a string>';
    if (UNCOVERED_KINDS.has(value)) return value;
    if (value.length <= SENTENCE_CAP) {
        for (const [pattern, say] of NOT_COVERED) {
            const m = pattern.exec(value);
            if (m) return say(m);
        }
    }
    return `<unrecognised: ${countText(value.length)} chars>`;
}

// ---- the shape of a value: its type, never the value

/** What a query or form value is, by its lexical form. */
export function valueType(value) {
    if (typeof value !== 'string') return 'string';
    if (value === '') return 'empty';
    if (/^<dropped, \d{1,9} chars>$/.test(value)) return 'dropped';
    if (/^-?\d+$/.test(value)) return 'digits';
    if (/^-?\d+\.\d+$/.test(value)) return 'number';
    if (/^(?:true|false)$/i.test(value)) return 'bool';
    if (value.length <= 200000 && (value[0] === '{' || value[0] === '[')) {
        try {
            const parsed = JSON.parse(value);
            if (parsed !== null && typeof parsed === 'object') return 'json';
        } catch { /* a string that begins like JSON */ }
    }
    return 'string';
}

const clip = (text, limit) => (text.length > limit ? `${text.slice(0, limit)}…` : text);

function shapeInner(value, depth) {
    if (value === null) return 'null';
    if (typeof value === 'boolean') return 'bool';
    if (typeof value === 'number') return 'num';
    if (typeof value === 'string') return 'str';
    if (Array.isArray(value)) {
        if (value.length === 0) return '[]';
        if (depth >= SHAPE_DEPTH) return `[…${num(value.length)}]`;
        const shapes = new Set();
        for (let i = 0; i < Math.min(value.length, 50); i += 1) {
            shapes.add(shapeInner(value[i], depth + 1));
            if (shapes.size > 1) break;
        }
        return `[${shapes.size === 1 ? [...shapes][0] : 'mixed'}×${num(value.length)}]`;
    }
    if (typeof value === 'object') {
        const keys = Object.keys(value);
        if (keys.length === 0) return '{}';
        if (depth >= SHAPE_DEPTH) return `{…${num(keys.length)} key(s)}`;
        const shown = keys.slice(0, SHAPE_KEYS).map((key) => `${maskName(key, 'key')}:${shapeInner(value[key], depth + 1)}`);
        return `{${shown.join(',')}${keys.length > SHAPE_KEYS ? `,…+${num(keys.length - SHAPE_KEYS)}` : ''}}`;
    }
    return '?';
}

/** The shape of a parsed JSON value: types for scalars, one element shape and a count for arrays, masked keys in order with the shape of each value for objects. */
export function shapeOf(value) {
    return clip(shapeInner(value, 0), SHAPE_CHARS);
}

function decodePart(text) {
    try { return decodeURIComponent(text.replace(/\+/g, ' ')); } catch { return text; }
}

/** The name=value pairs of a query string or a form body, in order: the decoded name and the type of the decoded value. */
function pairsOf(text) {
    const pairs = [];
    for (const part of text.split('&')) {
        if (part === '') continue;
        const at = part.indexOf('=');
        pairs.push({ key: decodePart(at < 0 ? part : part.slice(0, at)), type: valueType(at < 0 ? '' : decodePart(part.slice(at + 1))) });
    }
    return pairs;
}

/** `[{ key, type }]` as "key:type key:type", an immediate repeat as "key:type×n", a long list cut. */
function fieldList(fields) {
    const tokens = [];
    for (const { key, type } of fields) {
        const token = `${maskName(key, 'key')}:${type}`;
        if (tokens.length > 0 && tokens.at(-1).token === token) tokens.at(-1).n += 1; else tokens.push({ token, n: 1 });
    }
    const shown = tokens.slice(0, LIST_CAP).map(({ token, n }) => (n > 1 ? `${token}×${num(n)}` : token));
    return `${shown.join(' ')}${tokens.length > LIST_CAP ? ` …+${num(tokens.length - LIST_CAP)}` : ''}`;
}

/** The keys of a query string in order with the type of each value. */
export function queryShape(search) {
    const pairs = typeof search === 'string' ? pairsOf(search) : [];
    return pairs.length === 0 ? '(none)' : fieldList(pairs);
}

/** The fields of a multipart body: the name of each part with the type of its value, "file" for a file part; null when the text is no multipart body. */
function multipartFields(text) {
    const first = /^--([^\r\n]{1,200})\r?\n/.exec(text);
    if (first === null || !/content-disposition:\s*form-data/i.test(text.slice(first[0].length, first[0].length + 4096))) return null;
    const fields = [];
    for (const chunk of text.split(`--${first[1]}`).slice(1)) {
        if (chunk.startsWith('--')) break;
        const part = chunk.replace(/^\r?\n/, '');
        const gap = /\r?\n\r?\n/.exec(part);
        const head = gap ? part.slice(0, gap.index) : part;
        const value = gap ? part.slice(gap.index + gap[0].length).replace(/\r?\n$/, '') : '';
        const name = /(?:^|[;\s])name="([^"]*)"/i.exec(head);
        fields.push({ key: name ? name[1] : '', type: /(?:^|[;\s])filename\*?=/i.test(head) ? 'file' : valueType(value) });
    }
    return fields;
}

/** The body of a blockedRaw entry: { kind, text } with the text a shape — never a value. */
export function bodyShape(entry) {
    if (entry === null || typeof entry !== 'object') return { kind: 'unreadable', text: 'unreadable' };
    if (typeof entry.postDataBase64 === 'string') {
        return { kind: 'binary', text: Number.isInteger(entry.postDataBytes) && entry.postDataBytes >= 0 ? `binary ${num(entry.postDataBytes)} bytes` : 'binary' };
    }
    const text = entry.postData;
    if (text === null || text === undefined || text === '') return { kind: 'none', text: 'none' };
    if (typeof text !== 'string') return { kind: 'unreadable', text: 'unreadable' };
    let parsed;
    let isJson = false;
    try { parsed = JSON.parse(text); isJson = true; } catch { /* not JSON */ }
    if (isJson) return { kind: 'json', text: `json ${shapeOf(parsed)}` };
    const parts = multipartFields(text);
    if (parts !== null) return { kind: 'multipart', text: `multipart ${fieldList(parts)}` };
    if (/^[^\s=&]+=\S*$/.test(text)) return { kind: 'form', text: `form ${fieldList(pairsOf(text))}` };
    return { kind: 'text', text: `text ${num(text.length)} chars` };
}

// ---- reading the file

function refuse(reason) { return { ok: false, reason }; }
const codeOf = (error) => (/^E[A-Z0-9]+$/.test(String(error?.code)) ? error.code : 'error');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Why this path may not be read: inside the repository of the tool, or inside a git working tree. null: neither. */
function locate(absolute, repoRoot) {
    let dir;
    try { dir = fs.realpathSync(path.dirname(absolute)); } catch { return null; }
    // (the repository is found by what the file system says — the device and the inode of a directory — and not by comparing spellings: a file system that does not tell cases apart, macOS by default, has many spellings of one path)
    let repo = null;
    try { const st = fs.statSync(repoRoot, { bigint: true }); repo = { dev: st.dev, ino: st.ino }; } catch { /* no such directory: nothing is inside it */ }
    for (let at = dir; repo !== null;) {
        try { const st = fs.statSync(at, { bigint: true }); if (st.dev === repo.dev && st.ino === repo.ino) return 'lies inside the repository of this tool'; } catch { /* not readable: not this one */ }
        const up = path.dirname(at);
        if (up === at) break;
        at = up;
    }
    for (let at = dir; ;) {
        if (fs.existsSync(path.join(at, '.git'))) return 'lies inside a git working tree';
        const up = path.dirname(at);
        if (up === at) return null;
        at = up;
    }
}

const REQUIRED = [
    ['blockedRaw', 'array'], ['notBlocked', 'array'], ['blockWrites', 'object'],
    ['blockWrites.beforeArming', 'array'], ['blockWrites.uncovered', 'array'], ['blockWrites.escaped', 'array'], ['blockWrites.afterWindow', 'array'], ['blockWrites.notCovered', 'array'],
    ['blockWrites.complete', 'boolean'], ['blockWrites.armed', 'boolean'],
];
const OF_TYPE = { array: Array.isArray, object: isObject, boolean: (v) => typeof v === 'boolean' };

/** The names (the tool's own) of the required fields that are missing or of the wrong type; the children of a missing parent are not listed. */
function missingFields(parsed) {
    const missing = [];
    for (const [field, type] of REQUIRED) {
        const [parent, child] = field.split('.');
        const holder = child === undefined ? parsed : parsed[parent];
        if (child !== undefined && !isObject(holder)) continue;
        if (!OF_TYPE[type](holder[child ?? parent])) missing.push(`${field} (${type})`);
    }
    return missing;
}

/**
 * Read one capture result file: { ok: true, result } or { ok: false, reason }. The reason names the field that is missing — the tool's own name for it — and never anything of the file.
 * @param {string} file
 * @param {{ maxBytes?: number, repoRoot?: string }} [options] (tests)
 */
export function readCaptureFile(file, { maxBytes = MAX_BYTES, repoRoot = REPO_ROOT } = {}) {
    if (typeof file !== 'string' || file === '') return refuse('no file was given');
    const absolute = path.resolve(file);
    let link;
    try { link = fs.lstatSync(absolute); } catch (error) { return refuse(`the file could not be read (${codeOf(error)})`); }
    if (link.isSymbolicLink()) return refuse('the file is a symbolic link (not followed)');
    if (link.isDirectory()) return refuse('the path is a directory');
    if (!link.isFile()) return refuse('the file is not a regular file');
    const where = locate(absolute, repoRoot);
    if (where !== null) return refuse(`the file ${where}`);
    if ((link.mode & 0o077) !== 0) return refuse('the file must not be accessible by group or others (chmod 600)');
    if (link.size === 0) return refuse('the file is empty');
    if (link.size > maxBytes) return refuse('the file is larger than the cap');
    let fd;
    // (no following of a link, and no waiting for a writer if the file was swapped for a fifo after the check above)
    try { fd = fs.openSync(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)); } catch (error) { return refuse(`the file could not be read (${codeOf(error)})`); }
    let text;
    try {
        const opened = fs.fstatSync(fd);
        if (!opened.isFile() || opened.ino !== link.ino || opened.dev !== link.dev) return refuse('the file changed while it was being opened');
        // (the mode was looked at before the file was opened, on the path: it is looked at again on the file that was opened)
        if ((opened.mode & 0o077) !== 0) return refuse('the file must not be accessible by group or others (chmod 600)');
        if (opened.size > maxBytes) return refuse('the file is larger than the cap');
        const buffer = Buffer.allocUnsafe(opened.size);
        let filled = 0;
        while (filled < opened.size) {
            const n = fs.readSync(fd, buffer, filled, opened.size - filled, filled);
            if (n === 0) break;
            filled += n;
        }
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, filled)); } catch { return refuse('the file is not JSON'); }
    } catch (error) {
        return refuse(`the file could not be read (${codeOf(error)})`);
    } finally {
        try { fs.closeSync(fd); } catch { /* nothing to do */ }
    }
    let parsed;
    // (the message of the parser quotes the text it stopped at: it is not passed on)
    try { parsed = JSON.parse(text); } catch { return refuse('the file is not JSON'); }
    if (!isObject(parsed)) return refuse('the JSON is not an object, so it is not a capture result');
    const missing = missingFields(parsed);
    if (missing.length > 0) {
        if (parsed.status === 'running' && !Array.isArray(parsed.blockedRaw)) return refuse('the file is the placeholder of a run that has not finished (it is still going, or it was killed): there is no result in it');
        return refuse(`the file is not a capture result of a --block-writes run; missing or wrong type: ${missing.join(', ')}`);
    }
    return { ok: true, result: parsed };
}

// ---- the digest: the file reduced to masked names, counts and fixed words

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const list = (value) => (Array.isArray(value) ? value : []);
const sorted = (items) => [...items].sort(cmp);
const bump = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const pairs = (map) => [...map].sort(([a, x], [b, y]) => cmp(a, b) || x - y);
/** A Map (or its pairs) of word -> how many, as "word xN, word xN". */
const tally = (map) => pairs(map).map(([key, n]) => `${key} x${num(n)}`).join(', ');
const names = (items) => `${items.slice(0, LIST_CAP).join(', ')}${items.length > LIST_CAP ? `, …+${num(items.length - LIST_CAP)}` : ''}`;

// What the writer says the network layer reported of a request: the status of its answer (a number), or a failure in Chrome's words — its error (net::ERR_…) and, in parentheses, its
// CORS error. Anything else, or a failure with a run of three digits in it, is not said.
const statusOf = (value) => (Number.isSafeInteger(value) && value >= 100 && value <= 599 ? value : null);
const FAILURE = /^net::ERR_[A-Z0-9_]{1,60}(?:\.[A-Za-z]{1,30})?(?: \([A-Za-z]{1,60}\))?$/;
/** A failure the writer recorded, as Chrome's words or not at all. Exported for tests. */
export function failureWord(value) {
    if (typeof value !== 'string') return '<not a string>';
    return FAILURE.test(value) && !/\d{3}/.test(value) ? value : '<other failure>';
}
// Why the writer lists a request as refused by the browser before it left (notSent): its sentences, said in fixed words (the Chrome words inside them are not repeated). One of them says that the RUN failed the
// preflight (a --block text matched it).
const WHY = [
    [/^its CORS preflight was refused \([A-Za-z]{1,60}\)$/, 'preflight refused'],
    [/^its CORS preflight failed \(net::ERR_[A-Z0-9_.]{1,60}\)$/, 'preflight failed'],
    [/^its CORS preflight was failed by this run \(net::ERR_[A-Z0-9_]{1,60}(?:\.[A-Za-z]{1,30})?\)$/, 'preflight failed by the run'],
    [/^it was given up while its CORS preflight still waited for an answer \(net::ERR_[A-Z0-9_.]{1,60}\)$/, 'given up while the preflight waited'],
    [/^its CORS preflight was answered \d{3} \(net::ERR_[A-Z0-9_.]{1,60}\)$/, 'preflight answered without 2xx'],
];
/** A reason of notSent, in fixed words. Exported for tests. */
export function whyWord(value) {
    if (typeof value !== 'string') return '<not a string>';
    const hit = WHY.find(([re]) => re.test(value));
    return hit ? hit[1] : '<other reason>';
}

/** A group written by the writer (method, host, path, count, queryKeys, bodyKinds, bodyKeys, via; statuses and failures; why for notSent): grouped by (method, path), names masked. */
function digestGrouped(value) {
    const by = new Map();
    let requests = 0;
    let unreadable = 0;
    for (const g of list(value)) {
        if (!isObject(g)) { unreadable += 1; continue; }
        const method = word(g.method, METHODS);
        const pathText = maskPath(g.path);
        const key = `${method}\u0000${pathText}`;
        let e = by.get(key);
        if (e === undefined) { e = { method, path: pathText, count: 0, hosts: new Set(), types: new Set(), vias: new Set(), query: new Set(), bodyKinds: new Set(), bodyKeys: new Set(), statuses: new Set(), failures: new Set(), why: new Map() }; by.set(key, e); }
        let count = 1;
        if (Number.isSafeInteger(g.count) && g.count >= 0) count = Math.min(g.count, 1e9); else unreadable += 1;
        e.count += count;
        requests += count;
        e.hosts.add(maskHost(g.host));
        e.types.add(word(g.type, TYPES));
        for (const v of list(g.via).slice(0, SCAN_CAP)) e.vias.add(word(v, VIAS));
        for (const k of list(g.queryKeys).slice(0, SCAN_CAP)) e.query.add(maskName(k, 'key'));
        for (const k of list(g.bodyKinds).slice(0, SCAN_CAP)) e.bodyKinds.add(word(k, BODY_KINDS));
        for (const k of list(g.bodyKeys).slice(0, SCAN_CAP)) e.bodyKeys.add(maskName(k, 'key'));
        for (const v of list(g.statuses).slice(0, SCAN_CAP)) { const status = statusOf(v); if (status !== null) e.statuses.add(status); }
        for (const f of list(g.failures).slice(0, SCAN_CAP)) e.failures.add(failureWord(f));
        for (const w of list(g.why).slice(0, SCAN_CAP)) bump(e.why, whyWord(w));
    }
    const groups = [...by.values()].sort((a, b) => cmp(a.path, b.path) || cmp(a.method, b.method))
        .map((e) => ({ method: e.method, path: e.path, count: e.count, hosts: sorted(e.hosts), types: sorted(e.types), vias: sorted(e.vias), query: sorted(e.query), bodyKinds: sorted(e.bodyKinds), bodyKeys: sorted(e.bodyKeys),
            statuses: [...e.statuses].sort((a, b) => a - b).map((v) => num(v)), failures: sorted(e.failures), why: pairs(e.why) }));
    return { groups, requests, unreadable };
}

/** Where a URL points, without its query, fragment or credentials: "host /path". */
function whereOf(value) {
    if (value === null || value === undefined || value === '') return '-';
    if (typeof value !== 'string') return '<not a string>';
    if (value === 'null') return 'null';
    try { const u = new URL(value); return `${maskHost(u.host)} ${maskPath(u.pathname)}`; } catch { return `<url:${countText(value.length)} chars>`; }
}

/** The host, the path and the query shape of the address of a blockedRaw entry (the writer keeps it with the credential values already dropped). */
function urlParts(href) {
    if (typeof href !== 'string') return { host: '<not a string>', path: '<not a string>', query: '(none)' };
    const hash = href.indexOf('#');
    const withoutFragment = hash < 0 ? href : href.slice(0, hash);
    const mark = withoutFragment.indexOf('?');
    const address = mark < 0 ? withoutFragment : withoutFragment.slice(0, mark);
    const query = mark < 0 ? '(none)' : queryShape(withoutFragment.slice(mark + 1));
    try { const u = new URL(address); return { host: maskHost(u.host), path: maskPath(u.pathname), query }; } catch { return { host: '-', path: `<url:${countText(href.length)} chars>`, query }; }
}

function digestUncovered(value) {
    const by = new Map();
    let unreadable = 0;
    for (const u of list(value)) {
        if (!isObject(u)) { unreadable += 1; continue; }
        const kind = typeof u.kind === 'string' ? (UNCOVERED_KINDS.has(u.kind) ? u.kind : '<other kind>') : '<not a string>';
        bump(by, `${kind}\u0000${whereOf(u.url)}`);
    }
    const items = [...by].map(([key, n]) => { const [kind, where] = key.split('\u0000'); return { kind, where, count: n }; }).sort((a, b) => cmp(a.kind, b.kind) || cmp(a.where, b.where));
    return { items, total: items.reduce((n, i) => n + i.count, 0), unreadable };
}

/** The requests the interception stopped, one entry each, grouped by (method, path); the query and the body as shapes with how many entries have each. */
function digestRaw(value) {
    const by = new Map();
    let total = 0;
    let unreadable = 0;
    for (const e of list(value)) {
        if (!isObject(e)) { unreadable += 1; continue; }
        total += 1;
        const method = word(e.method, METHODS);
        const u = urlParts(e.url);
        const key = `${method}\u0000${u.path}`;
        let g = by.get(key);
        if (g === undefined) {
            g = { method, path: u.path, count: 0, hosts: new Set(), types: new Map(), reasons: new Map(), answered: new Map(), contexts: new Map(), patterns: new Set(), leaving: 0, missing: 0, partsMissing: 0, query: new Map(), body: new Map(), headers: new Set() };
            by.set(key, g);
        }
        g.count += 1;
        g.hosts.add(u.host);
        bump(g.types, word(e.type, TYPES));
        bump(g.reasons, word(e.reason, REASONS));
        bump(g.answered, e.answered === true ? 'yes' : e.answered === false ? 'no' : 'unconfirmed');
        bump(g.contexts, e.context === undefined || e.context === null ? 'page' : isObject(e.context) ? word(e.context.kind, VIAS) : '<not an object>');
        if (e.pattern !== null && e.pattern !== undefined) g.patterns.add(maskName(e.pattern, 'key'));
        if (e.leaving === true) g.leaving += 1;
        if (e.postDataMissing === true) g.missing += 1;
        if (Number.isSafeInteger(e.postDataPartsMissing) && e.postDataPartsMissing >= 0) g.partsMissing += Math.min(e.postDataPartsMissing, 1e6);
        bump(g.query, u.query);
        bump(g.body, bodyShape(e).text);
        if (isObject(e.headers)) for (const name of Object.keys(e.headers).slice(0, SCAN_CAP)) g.headers.add(maskName(name, 'header'));
    }
    const groups = [...by.values()].sort((a, b) => cmp(a.path, b.path) || cmp(a.method, b.method)).map((g) => ({
        method: g.method, path: g.path, count: g.count, hosts: sorted(g.hosts), types: pairs(g.types), reasons: pairs(g.reasons), answered: pairs(g.answered), contexts: pairs(g.contexts), patterns: sorted(g.patterns),
        leaving: g.leaving, missing: g.missing, partsMissing: g.partsMissing, query: pairs(g.query), body: pairs(g.body), headers: [...g.headers].sort((a, b) => cmp(a.toLowerCase(), b.toLowerCase()) || cmp(a, b)),
    }));
    return { groups, total, unreadable };
}

/** A `{ in, of }` / `{ navigated, of }` pair of the writer as "a of b"; a plain count, or nothing, as it is. */
const pairText = (value) => {
    if (isObject(value)) return `${num(value.in ?? value.navigated)} of ${num(value.of)}`;
    return numOrDash(value);
};

/**
 * The file reduced to what may be printed. Every string in the result is a fixed word of this tool, a masked name, a count or a shape: nothing of the file is in it in any other form.
 * Tolerant: a field that is missing or of the wrong type is said so (or left out), never an exception.
 */
export function digest(result) {
    const r = isObject(result) ? result : {};
    const bw = isObject(r.blockWrites) ? r.blockWrites : {};
    const grouped = { beforeArming: digestGrouped(bw.beforeArming), notBlocked: digestGrouped(r.notBlocked), escaped: digestGrouped(bw.escaped), afterWindow: digestGrouped(bw.afterWindow), servedByServiceWorker: digestGrouped(bw.servedByServiceWorker), notSent: digestGrouped(r.notSent) };
    const uncovered = digestUncovered(bw.uncovered);
    const raw = digestRaw(r.blockedRaw);
    const notCovered = new Map();
    for (const item of list(bw.notCovered).slice(0, SCAN_CAP)) bump(notCovered, notCoveredLabel(item));
    const notFailed = new Map();
    for (const item of list(bw.notFailed).slice(0, SCAN_CAP)) bump(notFailed, isObject(item) ? `${word(item.method, METHODS)} ${maskHost(item.host)} ${maskPath(item.path)}` : '<not an object>');
    const attached = new Map();
    for (const item of list(bw.attached).slice(0, SCAN_CAP)) bump(attached, isObject(item) ? word(item.kind, VIAS) : '<not an object>');
    const sockets = list(bw.websocketFrames);
    const frames = sockets.reduce((n, s) => n + (isObject(s) && Number.isSafeInteger(s.frames) && s.frames >= 0 ? Math.min(s.frames, 1e9) : 0), 0);
    const leftPage = isObject(bw.leftPage)
        ? `navigated ${yesNo(bw.leftPage.navigated)} | scriptsOff in ${pairText(bw.leftPage.scriptsOff)} | frames navigated ${pairText(bw.leftPage.frames)} | intercepted ${numOrDash(bw.leftPage.intercepted)} | error ${bw.leftPage.error === null || bw.leftPage.error === undefined ? 'no' : 'yes'}`
        : '-';
    const logoutGuard = isObject(bw.logoutGuard) ? `active ${yesNo(bw.logoutGuard.active)} | intercepted ${numOrDash(bw.logoutGuard.intercepted)}` : '-';
    const unreadable = raw.unreadable + uncovered.unreadable + Object.values(grouped).reduce((n, g) => n + g.unreadable, 0);
    return {
        run: {
            site: word(r.site, SITES), seconds: numOrDash(r.seconds), requests: numOrDash(r.requests), interrupted: yesNo(r.interrupted === true), withValues: yesNo(Array.isArray(r.raw)),
            loginPage: isObject(r.landing) ? yesNo(r.landing.onLoginPage) : '-', logoutCalls: Array.isArray(r.logoutCalls) ? num(r.logoutCalls.length) : '0',
        },
        blockTexts: sorted(list(r.block).slice(0, SCAN_CAP).map((t) => maskName(t, 'key'))),
        summary: {
            armed: yesNo(bw.armed), armAfter: numOrDash(bw.armAfterSeconds), complete: yesNo(bw.complete), interceptedWrites: numOrDash(bw.interceptedWrites), bypassServiceWorker: yesNo(bw.bypassServiceWorker),
            connectionLost: yesNo(bw.connectionLost), autoAttach: isObject(bw.autoAttach) ? (bw.autoAttach.on === true ? 'on' : bw.autoAttach.on === false ? 'off' : '-') : '-',
            attached: `${num(list(bw.attached).length)}${attached.size > 0 ? ` (${tally(attached)})` : ''}`, notFailed: num(list(bw.notFailed).length),
            websocket: `${num(sockets.length)} connection(s) / ${num(frames)} frame(s)`, websocketFrames: num(frames), leftPage, logoutGuard,
        },
        notCovered: [...notCovered].sort(([a], [b]) => cmp(a, b)).map(([label, n]) => (n > 1 ? `${label} x${num(n)}` : label)),
        notFailed: [...notFailed].sort(([a], [b]) => cmp(a, b)).map(([label, n]) => (n > 1 ? `${label} x${num(n)}` : label)),
        lists: { ...grouped, uncovered, blockedRaw: raw },
        unreadable,
    };
}

// ---- the text

const groupLine = (g) => {
    const parts = [`${g.method} ${g.path} x${num(g.count)}`, `host ${g.hosts.join(',')}`, `type ${g.types.join(',')}`];
    if (g.vias.length > 0) parts.push(`via ${g.vias.join(',')}`);
    if (g.query.length > 0) parts.push(`query ${names(g.query)}`);
    if (g.bodyKinds.length > 0 || g.bodyKeys.length > 0) parts.push(`body ${g.bodyKinds.join(',') || '-'}: ${names(g.bodyKeys) || '-'}`);
    if (g.statuses.length > 0) parts.push(`answered ${g.statuses.join(',')}`);
    if (g.failures.length > 0) parts.push(`failed ${names(g.failures)}`);
    return parts.join(' | ');
};

const shapeLines = (label, map) => {
    const ranked = [...map].sort(([a, x], [b, y]) => y - x || cmp(a, b));
    const lines = ranked.slice(0, SHAPES_PER_GROUP).map(([text, n]) => `    ${label} x${num(n)}: ${text}`);
    if (ranked.length > SHAPES_PER_GROUP) lines.push(`    ${label} …+${num(ranked.length - SHAPES_PER_GROUP)} more shape(s)`);
    return lines;
};

/** What the groups that are not printed hold: " (8 request(s): POST x1, PUT x7)" — by method for groups of requests, by kind for the uncovered. Words of the vocabularies only. */
function holding(rest, key, noun) {
    const by = new Map();
    let total = 0;
    for (const g of rest) { by.set(g[key], (by.get(g[key]) ?? 0) + g.count); total += g.count; }
    return ` (${num(total)} ${noun}(s): ${tally(by)})`;
}

function section(lines, title, groups, line, { key = 'method', noun = 'request', more = 'group' } = {}) {
    lines.push(title);
    for (const g of groups.slice(0, GROUP_CAP)) line(g);
    if (groups.length > GROUP_CAP) lines.push(`... and ${num(groups.length - GROUP_CAP)} more ${more}(s)${holding(groups.slice(GROUP_CAP), key, noun)}`);
}

/** The last line of every output. Fixed text: it says what the lists do not (docs/EVIDENCE-CAMPAIGN.md section 2, rule 21: how many requests were intercepted, never that nothing was written). */
export const NOTE = 'note: the lists above are what the run recorded, by name. "complete yes" and empty lists mean only that the run found none of the gaps it looks for inside the window; they do not show that nothing reached the platform '
    + '(what went out before arming or after the window, other tabs, workers it could not see, WebSocket messages and a GET used as a write are outside the interception: see dy capture --help).';

/** The digest as text: lines, each ending in a line feed. */
export function render(d) {
    const lines = [];
    lines.push('capture-names: names and shapes of one capture result; masked names, counts and fixed words only, no value of the file');
    lines.push(`run: site ${d.run.site} | seconds ${d.run.seconds} | recorded (all methods) ${d.run.requests} | interrupted ${d.run.interrupted} | with-values ${d.run.withValues} | login-page ${d.run.loginPage} | logout-calls ${d.run.logoutCalls}`);
    if (d.blockTexts.length > 0) lines.push(`block texts (${num(d.blockTexts.length)}): ${names(d.blockTexts)}`);
    const s = d.summary;
    const gl = d.lists;
    const count = (g) => `${num(g.groups.length)} group(s) / ${num(g.requests)} request(s)`;
    lines.push(`blockWrites: armed ${s.armed} (after ${s.armAfter} s) | complete ${s.complete} | interceptedWrites ${s.interceptedWrites}`);
    lines.push(`blockWrites: bypassServiceWorker ${s.bypassServiceWorker} | connectionLost ${s.connectionLost} | autoAttach ${s.autoAttach} | attached ${s.attached}`);
    lines.push(`blockWrites: escaped ${count(gl.escaped)} | notFailed ${s.notFailed} | afterWindow ${count(gl.afterWindow)} | servedByServiceWorker ${count(gl.servedByServiceWorker)}`);
    lines.push(`notSent ${count(gl.notSent)} (the file lists them as refused by the browser before they left, on four signals of the run: their CORS preflight did not succeed; not re-checked here)`);
    lines.push(`blockWrites: websocketFrames ${s.websocket}`);
    lines.push(`blockWrites: leftPage ${s.leftPage}`);
    lines.push(`blockWrites: logoutGuard ${s.logoutGuard}`);
    lines.push(`notCovered (${num(d.notCovered.length)}):`);
    for (const label of d.notCovered) lines.push(`  - ${label}`);
    if (d.notFailed.length > 0) {
        lines.push(`notFailed (${num(d.notFailed.length)}):`);
        for (const label of d.notFailed) lines.push(`  - ${label}`);
    }
    section(lines, `== beforeArming: ${count(gl.beforeArming)}`, gl.beforeArming.groups, (g) => lines.push(groupLine(g)));
    section(lines, `== uncovered: ${num(gl.uncovered.total)} item(s)`, gl.uncovered.items, (i) => lines.push(`${i.kind} x${num(i.count)} | ${i.where}`), { key: 'kind', noun: 'item', more: 'line' });
    section(lines, `== notBlocked: ${count(gl.notBlocked)}`, gl.notBlocked.groups, (g) => lines.push(groupLine(g)));
    for (const [name, g] of [['escaped', gl.escaped], ['afterWindow', gl.afterWindow], ['servedByServiceWorker', gl.servedByServiceWorker], ['notSent', gl.notSent]]) {
        if (g.groups.length > 0) section(lines, `== ${name}: ${count(g)}`, g.groups, (e) => { lines.push(groupLine(e)); if (e.why.length > 0) lines.push(`    why: ${tally(e.why)}`); });
    }
    const raw = gl.blockedRaw;
    section(lines, `== blockedRaw: ${num(raw.total)} request(s) in ${num(raw.groups.length)} group(s)`, raw.groups, (g) => {
        const head = [`${g.method} ${g.path} x${num(g.count)}`, `host ${g.hosts.join(',')}`, `type ${tally(g.types)}`, `reason ${tally(g.reasons)}`, `answered ${tally(g.answered)}`, `leaving ${num(g.leaving)}`, `context ${tally(g.contexts)}`];
        if (g.patterns.length > 0) head.push(`pattern ${names(g.patterns)}`);
        if (g.missing > 0) head.push(`body-incomplete ${num(g.missing)}${g.partsMissing > 0 ? ` (parts missing ${num(g.partsMissing)})` : ''}`);
        lines.push(head.join(' | '));
        lines.push(...shapeLines('query', g.query), ...shapeLines('body', g.body));
        lines.push(`    headers: ${g.headers.length > 0 ? names(g.headers) : '-'}`);
    });
    if (d.unreadable > 0) lines.push(`entries not read (not objects, or a count that is no count): ${num(d.unreadable)}`);
    // (the last screen of a long output: the numbers that decide a stop, and what the lists do not say)
    lines.push(`recap: complete ${s.complete} | interceptedWrites ${s.interceptedWrites} | blockedRaw ${num(raw.total)} | escaped ${num(gl.escaped.requests)} | notFailed ${s.notFailed} | afterWindow ${num(gl.afterWindow.requests)} | connectionLost ${s.connectionLost} | uncovered ${num(gl.uncovered.total)} | websocketFrames ${s.websocketFrames} | notSent ${num(gl.notSent.requests)}`);
    lines.push(NOTE);
    return `${lines.join('\n')}\n`;
}

/** The result of a capture as text. */
export function summarize(result) {
    return render(digest(result));
}

// ---- the command line

export const HELP = `usage: node tools/capture-names.mjs <capture-result-file>

W0-1 (the minimal version) of docs/EVIDENCE-CAMPAIGN.md section 7. Reads the result file of ONE \`dy capture --block-writes … --out <file>\` run and prints names and shapes.

Printed
  summary      the numbers, yes / no and fixed words of the blockWrites block (armed, complete, interceptedWrites, escaped, notFailed, afterWindow, websocketFrames, leftPage, ...) and, in the words
               of the writer, the reasons for complete: no (notCovered)
  lists        blockWrites.beforeArming, uncovered, escaped, afterWindow, notBlocked and notSent: method, host, path, how many, type, where it came from, the NAMES of the query keys and body keys;
               the statuses of the answers the network layer reported and its failures in Chrome's words (net::ERR_… and the CORS error); for notSent why, in fixed words
  blockedRaw   the requests the interception stopped, grouped by method and path: how many, type, reason, answered, leaving, context, the matched --block text; the query keys in order with the TYPE
               of each value; the body (json: the shape with keys in order; form and multipart: the keys in order with the type of each value; text and binary: a size); the header names
Never printed: any value of the file — a query string, a header value, a cookie, a body value, an answer, a page text, a title, an identifier, the text of an error. A name that comes from the file is
printed only after it was masked: a run of 6 or more digits becomes <digits> (a name with 8 or more digits in all has every run of digits masked); a word of 16 or more letters and digits that has a digit in it
becomes <id> (not when it is built like a camelCase identifier with at most two digits and a capital: ListRoi2ProductNotDeleted is a name), and so does a hex-like word of 12 or more and a name that is such a token
cut by - or _ (snake_case and kebab-case names of small letters are names); a name with a character outside a narrow alphabet or longer than 48 characters becomes <key:N chars> (N is its length); a number from
100000 up is not printed. A name made of letters only is printed as it is, however long (up to 48 characters): a hidden endpoint name is of no use to the one who reads it, and a random token almost always has a digit.
The last two lines of an output are a recap (the numbers that decide a stop) and a fixed note: "complete yes" and empty lists do not show that nothing reached the platform — this tool makes no claim that nothing was written.

This tool does not read the raw of a --with-values run (the page's reads and their answers) or the driver block of a --script run, and it does not compare a request with the code that builds it.
It writes nothing, contacts no browser and no platform, and reads no file but the one given (it only asks the file system for the real path of the directories above it, their device and inode numbers,
and whether one of them holds a .git). It refuses (exit 3): a path inside the repository of this tool or inside any git working tree; a
symbolic link, a directory or any other file that is not a regular file; a file that group or others can access (chmod 600); a file over 32 MiB; a file that is not JSON; JSON that is not the result
of a --block-writes run (the field that is missing is named).

exit codes: 0 printed, 2 usage, 3 refused or unreadable (a reader that goes away early, such as | head, does not change them)
This tool has never been run on a real capture file: it was tested on files made by the tests, with canary strings in every slot.
`;

/**
 * @param {string[]} argv the arguments after the script name
 * @param {{ stdout?: {write: Function}, stderr?: {write: Function}, maxBytes?: number, repoRoot?: string, summarize?: Function }} [deps] stand-ins (tests); the command line passes none
 * @returns {number} the exit code
 */
export function main(argv, deps = {}) {
    const out = deps.stdout ?? process.stdout;
    const err = deps.stderr ?? process.stderr;
    const say = (stream, text) => { try { stream.write(text); } catch { /* a stream that is closed */ } };
    // (a reader that went away - `| head` - makes the next write fail with EPIPE; an error nobody listens to would end the tool with a stack on stderr and exit 1)
    if (deps.stdout === undefined) process.stdout.on('error', () => {});
    if (deps.stderr === undefined) process.stderr.on('error', () => {});
    const usage = (problem) => { say(err, `capture-names: ${problem}\nusage: node tools/capture-names.mjs <capture-result-file>\n`); return 2; };
    if (argv.some((arg) => arg === '-h' || arg === '--help')) { say(out, HELP); return 0; }
    if (argv.some((arg) => String(arg).startsWith('-'))) return usage('unknown option');
    if (argv.length === 0) return usage('no file was given');
    if (argv.length > 1) return usage('one file at a time');
    const loaded = readCaptureFile(argv[0], { maxBytes: deps.maxBytes, repoRoot: deps.repoRoot });
    if (!loaded.ok) { say(err, `capture-names: ${loaded.reason}\n`); return 3; }
    let text;
    try { text = (deps.summarize ?? summarize)(loaded.result); } catch { say(err, 'capture-names: the file could not be summarised\n'); return 3; }
    say(out, text);
    return 0;
}

// (the real path of the script that was started: a link to it still counts as the script being started)
const entry = (() => { try { return fs.realpathSync(process.argv[1]); } catch { return ''; } })();
if (entry !== '' && import.meta.url === pathToFileURL(entry).href) process.exitCode = main(process.argv.slice(2));
