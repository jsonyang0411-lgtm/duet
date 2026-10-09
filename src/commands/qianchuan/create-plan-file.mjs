// The plan file of a create command (--agreement): the plan as a JSON file instead of the flags. Not a command: it exports no `run`.
//
// The shared write helper readAgreement (write-command.mjs) takes { id, to, from } rows, which a plan is not: a plan has many fields. This reader is as strict as
// that one — a regular file of at most 1 MB, valid JSON, a key named twice is refused (JSON.parse keeps only the last one silently), unknown keys are refused (a typo must
// not silently drop a field), ids are text (a 19-digit number loses digits as a JSON number), the file's content is never echoed in an error — and takes exactly ONE target:
// one run creates one plan.

import fs from 'node:fs';
import { usageError } from '../../errors.mjs';

const JSON_STRING = /"(?:[^"\\]|\\.)*"/y;

/** The first key an object of valid JSON text names twice ({ key }), or null. A scanner, not a parser: the text has already been parsed. */
export function findRepeatedKey(text) {
    let i = 0;
    const space = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i += 1; };
    const string = () => {
        JSON_STRING.lastIndex = i;
        const m = JSON_STRING.exec(text);
        if (m === null) throw new Error('not a string');
        i = JSON_STRING.lastIndex;
        return JSON.parse(m[0]);
    };
    const value = (depth) => {
        if (depth > 8) throw new Error('nested too deeply');
        space();
        const c = text[i];
        if (c === '"') { string(); return null; }
        if (c === '{') {
            i += 1; space();
            if (text[i] === '}') { i += 1; return null; }
            const keys = new Set();
            for (;;) {
                space();
                const key = string();
                space(); i += 1; // ':'
                if (keys.has(key)) return { key };
                keys.add(key);
                const found = value(depth + 1);
                if (found) return found;
                space();
                if (text[i] === ',') { i += 1; continue; }
                i += 1; return null; // '}'
            }
        }
        if (c === '[') {
            i += 1; space();
            if (text[i] === ']') { i += 1; return null; }
            for (;;) {
                const found = value(depth + 1);
                if (found) return found;
                space();
                if (text[i] === ',') { i += 1; continue; }
                i += 1; return null; // ']'
            }
        }
        while (i < text.length && !',]} \t\n\r'.includes(text[i])) i += 1;
        return null;
    };
    return value(0);
}

/**
 * The one target of a plan file, as written.
 * @param {string} file
 * @param {{ keys: string[], text?: string[], idList?: string[], numberOrText?: string[] }} spec
 *   keys: every key a target may have; text: keys that must be text; idList: keys that must be a list of text; numberOrText: keys that are a finite number or text
 */
export function readPlanFile(file, { keys, text = [], idList = [], numberOrText = [] }) {
    let source;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > 1_000_000) throw usageError(`--agreement ${file}: not a regular file of at most 1 MB`);
        source = fs.readFileSync(file, 'utf8');
    } catch (err) {
        if (err?.exitCode === 2) throw err;
        throw usageError(`cannot read --agreement ${file} (${err?.code ?? 'error'})`);
    }
    let data;
    try {
        data = JSON.parse(source);
    } catch {
        throw usageError(`--agreement ${file} is not valid JSON`);
    }
    let repeated;
    try {
        repeated = findRepeatedKey(source);
    } catch {
        throw usageError(`--agreement ${file} is nested more deeply than a plan file can be, so it cannot be checked for repeated keys`);
    }
    if (repeated) throw usageError(`--agreement ${file} names the key "${String(repeated.key).slice(0, 40)}" twice (JSON keeps only the last one)`);
    const targets = Array.isArray(data) ? data : data?.targets;
    if (!Array.isArray(targets) || targets.length !== 1) throw usageError('the plan file must list exactly one target ({ "targets": [ { … } ] }): one run creates one plan');
    if (!Array.isArray(data)) {
        const extra = Object.keys(data).filter((k) => k !== 'targets' && k !== 'note');
        if (extra.length) throw usageError(`the plan file has unknown top-level key(s): ${extra.join(', ')}`);
    }
    const [target] = targets;
    if (target === null || typeof target !== 'object' || Array.isArray(target)) throw usageError('the plan file target is not an object');
    const unknown = Object.keys(target).filter((k) => !keys.includes(k));
    if (unknown.length) throw usageError(`the plan file target has unknown key(s): ${unknown.join(', ')} (allowed: ${keys.join(', ')})`);
    for (const k of text) {
        if (target[k] !== undefined && typeof target[k] !== 'string') throw usageError(`the plan file target: "${k}" must be text`);
    }
    for (const k of idList) {
        if (target[k] !== undefined && (!Array.isArray(target[k]) || target[k].some((p) => typeof p !== 'string'))) {
            throw usageError(`the plan file target: "${k}" must be a list of ids as text (large numbers lose digits as JSON numbers)`);
        }
    }
    for (const k of numberOrText) {
        const v = target[k];
        if (v !== undefined && typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) throw usageError(`the plan file target: "${k}" must be a number or text`);
    }
    return target;
}
