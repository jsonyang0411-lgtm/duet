// The written agreement of a 抖店 create-product run (`--agreement <file>`; `--spec` is the same option under its earlier name): what to create (a copy of one
// product, or a fresh product in one category), in which mode (draft or publish), and which values of the publish form to set. A helper, not a command: no
// options / help / run, so it is never registered. Read by `fxg product-create` and `fxg product-edit`; the usage checks here all happen before anything is
// opened or sent.
//
// Why not the shared agreement shape: that file lists EXISTING targets by id, each with a scalar "to" and "from" (write-command.mjs
// readAgreement); a new product has no id, and its values are whole trees (a title, a list of image URIs, table rows). This file plays
// the same role under the same name — the operator's written statement of the object, the allowed change and the expected read-back (the values it sets are
// what the read-back must show) — and is held to the same strictness: unknown keys are refused, a key written twice is refused (JSON
// would keep only the last one), a number that JSON.parse would already have rounded is refused, and the file's content is never echoed.
//
// File shape (JSON):
//   { "source": { "copy": "<product id>" }          the platform copies this product's form (the page's 复制商品), or
//                { "category": "<leaf category id>" } a fresh form of that category (the page's category picker, then 发布商品)
//     "mode": "draft" | "publish",                   draft = 保存草稿 (check_status 1), publish = 发布商品 (check_status 2)
//     "set": { "<node id or path>": <JSON value>, … },   values to put into the publish form (see parsePath)
//     "note": "free text, never sent" }
// Every key is optional here; the command needs a source and a mode, from this file or from its flags (never from both for one thing).

import fs from 'node:fs';
import { usageError } from '../../errors.mjs';

export const MODES = Object.freeze({ draft: 1, publish: 2 });
export const MAX_SETS = 200;
const MAX_BYTES = 1_000_000;
const MAX_PATH_LENGTH = 200;
const MAX_PATH_DEPTH = 8;
const MAX_VALUE_DEPTH = 40;
const ID = /^[1-9]\d{0,31}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const SPEC_KEYS = new Set(['source', 'mode', 'set', 'note']);
const EDIT_SPEC_KEYS = new Set([...SPEC_KEYS, 'from']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Where, in valid JSON text, an object names the same key twice: the dotted path to the repeated key (`set.title`), or null when none does.
 * A scanner, not a parser: the text has already been parsed, so it only walks strings, objects and arrays (JSON.parse keeps the LAST of a
 * repeated key without a word).
 */
export function repeatedKeyPath(text) {
    let i = 0;
    const space = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i += 1; };
    const string = () => {
        const re = /"(?:[^"\\]|\\.)*"/y;
        re.lastIndex = i;
        const m = re.exec(text);
        if (m === null) throw new Error('not a string');
        i = re.lastIndex;
        return JSON.parse(m[0]);
    };
    const value = (path) => {
        if (path.length > MAX_VALUE_DEPTH) throw new Error('nested too deeply');
        space();
        const c = text[i];
        if (c === '"') { string(); return null; }
        if (c === '{') {
            i += 1;
            space();
            if (text[i] === '}') { i += 1; return null; }
            const keys = new Set();
            for (;;) {
                space();
                const key = string();
                space();
                i += 1; // ':'
                if (keys.has(key)) return [...path, key].join('.');
                keys.add(key);
                const found = value([...path, key]);
                if (found) return found;
                space();
                if (text[i] === ',') { i += 1; continue; }
                i += 1; // '}'
                return null;
            }
        }
        if (c === '[') {
            i += 1;
            space();
            if (text[i] === ']') { i += 1; return null; }
            for (let n = 0; ; n += 1) {
                const found = value([...path, `[${n}]`]);
                if (found) return found;
                space();
                if (text[i] === ',') { i += 1; continue; }
                i += 1; // ']'
                return null;
            }
        }
        while (i < text.length && !',]} \t\n\r'.includes(text[i])) i += 1; // a number, true, false or null
        return null;
    };
    return value([]);
}

/**
 * Every number in a JSON value must be exact: finite, and a whole number within 2^53 (a larger one has already been rounded by
 * JSON.parse — an id or an amount written as a number would silently become another number; write it as text). Throws a usage error naming `where`.
 */
export function assertExactNumbers(value, where, depth = 0) {
    if (depth > MAX_VALUE_DEPTH) throw usageError(`${where}: nested more deeply than a form value can be`);
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw usageError(`${where}: a number that is not finite`);
        if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw usageError(`${where}: a whole number too large to be read exactly (JSON numbers above 2^53 are rounded); write it as text`);
    } else if (Array.isArray(value)) {
        value.forEach((v, i) => assertExactNumbers(v, `${where}[${i}]`, depth + 1));
    } else if (isPlainObject(value)) {
        for (const [k, v] of Object.entries(value)) assertExactNumbers(v, `${where}.${k}`, depth + 1);
    }
}

/**
 * A path into the publish form: a node id, then optionally members of that node's value. `title` is the node "title";
 * `sku_detail[0].price` is member `price` of the first row of the node "sku_detail"; `category_properties.1234` is member `1234` of an object
 * (or element 1234 of a list, by what the value is). Segments may not be empty, contain dots or brackets, or be one of the reserved
 * names __proto__, constructor, prototype. A bracket holds a whole number. Returns the segments: a string per dotted name, a number per bracket.
 */
export function parsePath(text) {
    if (typeof text !== 'string' || text === '') throw usageError('a path into the form is empty');
    if (text.length > MAX_PATH_LENGTH) throw usageError(`a path into the form is longer than ${MAX_PATH_LENGTH} characters`);
    const segments = [];
    let i = 0;
    while (i < text.length) {
        if (text[i] === '[') {
            const close = text.indexOf(']', i);
            const inner = close < 0 ? '' : text.slice(i + 1, close);
            if (!/^\d{1,9}$/.test(inner)) throw usageError(`path "${text.slice(0, 60)}": a bracket must hold a whole number`);
            if (segments.length === 0) throw usageError(`path "${text.slice(0, 60)}": it must start with a node id`);
            segments.push(Number(inner));
            i = close + 1;
            if (i < text.length && text[i] !== '.' && text[i] !== '[') throw usageError(`path "${text.slice(0, 60)}": expected . or [ after ]`);
            if (text[i] === '.') i += 1;
            continue;
        }
        let j = i;
        while (j < text.length && text[j] !== '.' && text[j] !== '[' && text[j] !== ']') j += 1;
        const name = text.slice(i, j);
        if (name === '' || /\s/.test(name)) throw usageError(`path "${text.slice(0, 60)}": empty or blank segment`);
        if (RESERVED.has(name)) throw usageError(`path "${text.slice(0, 60)}": "${name}" is a reserved name`);
        if (text[j] === ']') throw usageError(`path "${text.slice(0, 60)}": an unmatched ]`);
        segments.push(name);
        i = j;
        if (text[i] === '.') {
            i += 1;
            if (i >= text.length) throw usageError(`path "${text.slice(0, 60)}": it ends with a dot`);
        }
    }
    if (segments.length > MAX_PATH_DEPTH) throw usageError(`path "${text.slice(0, 60)}": deeper than ${MAX_PATH_DEPTH} levels`);
    return segments; // the first segment is a name: a path that starts with a bracket was refused above
}

/** One `set` entry: the path text, its segments and the exact JSON value. */
function makeSet(path, value, where) {
    const segments = parsePath(path);
    assertExactNumbers(value, `${where} "${path.slice(0, 60)}"`);
    return { path, segments, value };
}

/** Two entries that write the same place, or one inside the other, would make the result depend on their order. */
export function assertNoOverlap(sets) {
    for (let a = 0; a < sets.length; a += 1) {
        for (let b = a + 1; b < sets.length; b += 1) {
            const x = sets[a].segments.map(String);
            const y = sets[b].segments.map(String);
            const n = Math.min(x.length, y.length);
            if (x.slice(0, n).every((s, k) => s === y[k])) {
                throw usageError(`"${sets[a].path.slice(0, 60)}" and "${sets[b].path.slice(0, 60)}" write the same place (one is the other, or inside it)`);
            }
        }
    }
}

/**
 * `--set <path>=<JSON>` (and `--from <path>=<JSON>`): the value is JSON (a text value needs its quotes: --set 'title="…"'). Strict like the agreement file: a key written twice inside
 * the value is refused (JSON.parse would keep only the last one, silently — a repeated "price" would send the second), and so is a number that is already rounded.
 * `flag` names the option in the messages.
 */
export function parseSetFlag(text, flag = '--set') {
    const at = String(text).indexOf('=');
    if (at <= 0) throw usageError(`${flag} needs <path>=<JSON value> (got "${String(text).slice(0, 40)}")`);
    const path = text.slice(0, at);
    const json = text.slice(at + 1);
    let value;
    try {
        value = JSON.parse(json);
    } catch {
        throw usageError(`${flag} ${path.slice(0, 60)}: the value after = is not valid JSON (a text value needs its quotes)`);
    }
    let repeated;
    try {
        repeated = repeatedKeyPath(json);
    } catch {
        throw usageError(`${flag} ${path.slice(0, 60)}: the value is nested more deeply than a form value can be, so it cannot be checked for repeated keys`);
    }
    if (repeated) throw usageError(`${flag} ${path.slice(0, 60)}: the value names the same key twice (${repeated.slice(0, 80)}); JSON would keep only the last one`);
    return makeSet(path, value, flag);
}

/**
 * The value of an option that takes ONE value. The shared parser keeps only the LAST of a repeated string option, silently — `--mode draft --mode publish` would run in publish
 * mode and `--copy-id A --copy-id B` would copy B — so a write command declares such options as lists and reads them through here: a repeat is a usage error, before anything
 * is opened or sent. `value` is what the parser gave (a list), or a plain string (a caller that already reduced it), or nothing.
 * @returns {string|undefined}
 */
export function singleOption(value, name, hint = '') {
    if (!Array.isArray(value)) return value;
    if (value.length > 1) throw usageError(`--${name} is given ${value.length} times; give it once${hint === '' ? '' : ` (${hint})`}`);
    return value[0];
}

/**
 * The agreement file of a run: `--agreement <file>` (this project's name for the written agreement) or `--spec <file>` (the same option under its earlier name) — one of
 * them, once. `flag` is the name the operator typed, for the messages. Both, or either given twice, is a usage error before anything is opened or sent.
 * @returns {{ file: string|undefined, flag: string }}
 */
export function agreementOption(opts) {
    const agreement = singleOption(opts.agreement, 'agreement');
    const spec = singleOption(opts.spec, 'spec');
    if (agreement !== undefined && spec !== undefined) throw usageError('give --agreement or --spec, not both (they are the same option)');
    return agreement !== undefined ? { file: agreement, flag: '--agreement' } : { file: spec, flag: '--spec' };
}

/** A product id or category id as this project writes it: digits, no leading zero, not zero. */
export function checkId(value, what) {
    const id = typeof value === 'number' ? (Number.isSafeInteger(value) ? String(value) : null) : value;
    if (typeof id !== 'string' || !ID.test(id)) throw usageError(`${what} must be an id (digits without leading zeros, as text)`);
    return id;
}

/**
 * The written agreement of a run, read from a file. Strict on purpose (see the header). The file's content is never echoed in an error.
 * `sourceKinds` says which sources the command takes (create: copy | category; edit: product). With `allowFrom` (the edit command) the file may also carry
 * "from": the values the operator approved as CURRENT for the paths it sets — a guard, exactly as the shared agreement's `from` is; each must be a path
 * that "set" also names.
 * @returns {{ source: null|{kind: string, id: string}, mode: null|'draft'|'publish', sets: {path: string, segments: (string|number)[], value: any}[], note: string|null,
 *             froms?: {path: string, segments: (string|number)[], value: any}[] }}
 */
export function readCreateSpec(file, { sourceKinds = ['copy', 'category'], allowFrom = false, flag = '--agreement' } = {}) {
    let text;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > MAX_BYTES) throw usageError(`${flag} ${file}: not a regular file of at most 1 MB`);
        text = fs.readFileSync(file, 'utf8');
    } catch (err) {
        if (err?.exitCode === 2) throw err;
        throw usageError(`cannot read ${flag} ${file} (${err?.code ?? 'error'})`);
    }
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        throw usageError(`${flag} ${file} is not valid JSON`);
    }
    let repeated;
    try {
        repeated = repeatedKeyPath(text);
    } catch {
        throw usageError(`${flag} ${file} is nested more deeply than an agreement can be, so it cannot be checked for repeated keys`);
    }
    if (repeated) throw usageError(`${flag} ${file} names the same key twice (${repeated.slice(0, 80)}); JSON would keep only the last one`);
    if (!isPlainObject(data)) throw usageError('the agreement is not a JSON object');
    const allowed = allowFrom ? EDIT_SPEC_KEYS : SPEC_KEYS;
    const unknown = Object.keys(data).filter((k) => !allowed.has(k));
    if (unknown.length) throw usageError(`the agreement has unknown key(s): ${unknown.map((k) => k.slice(0, 30)).join(', ')} (allowed: ${[...allowed].join(', ')})`);

    let source = null;
    if (data.source !== undefined) {
        const shape = sourceKinds.map((k) => `{ "${k}": "<id>" }`).join(' or ');
        if (!isPlainObject(data.source)) throw usageError(`agreement "source" must be an object: ${shape}`);
        const kinds = Object.keys(data.source);
        if (kinds.length !== 1 || !sourceKinds.includes(kinds[0])) throw usageError(`agreement "source" must have exactly one key: ${sourceKinds.map((k) => `"${k}"`).join(' or ')}`);
        source = { kind: kinds[0], id: checkId(data.source[kinds[0]], `agreement source.${kinds[0]}`) };
    }
    let mode = null;
    if (data.mode !== undefined) {
        if (typeof data.mode !== 'string' || !Object.hasOwn(MODES, data.mode)) throw usageError('agreement "mode" must be "draft" or "publish"');
        mode = data.mode;
    }
    const entries = (key, what) => {
        if (data[key] === undefined) return [];
        if (!isPlainObject(data[key])) throw usageError(`agreement "${key}" must be an object of { "<node id or path>": <value> }`);
        const list = Object.entries(data[key]);
        if (list.length > MAX_SETS) throw usageError(`agreement "${key}" has ${list.length} entries; at most ${MAX_SETS}`);
        return list.map(([path, value]) => makeSet(path, value, what));
    };
    const sets = entries('set', 'agreement set');
    assertNoOverlap(sets);
    if (data.note !== undefined && typeof data.note !== 'string') throw usageError('agreement "note" must be text');
    const out = { source, mode, sets, note: data.note ?? null };
    if (allowFrom) {
        out.froms = entries('from', 'agreement from');
        for (const f of out.froms) if (!sets.some((s) => s.path === f.path)) throw usageError(`agreement from "${f.path.slice(0, 60)}": it is not a path that "set" changes`);
    }
    return out;
}
