// Small strict option parser: --name value, --name=value, boolean --flag, repeatable list options.
// Unknown options are a usage error (exit 2), never silently ignored.

import { usageError } from './errors.mjs';

/**
 * @param {string[]} argv
 * @param {Record<string, {type: 'string'|'boolean'|'list', once?: boolean}>} spec  `once`: a string option that names ONE object (the id of what is deleted or changed): giving it twice is a usage error,
 *   not "the last one wins" (a destructive command must not guess which of two ids was meant)
 */
export function parseArgs(argv, spec) {
    const opts = {};
    const positionals = [];
    const seen = new Set();
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--') {
            positionals.push(...argv.slice(i + 1));
            break;
        }
        if (a === '-h') {
            opts.help = true;
            continue;
        }
        if (a.startsWith('--')) {
            let name = a.slice(2);
            let value;
            const eq = name.indexOf('=');
            if (eq >= 0) {
                value = name.slice(eq + 1);
                name = name.slice(0, eq);
            }
            const def = spec[name];
            if (!def) throw usageError(`unknown option --${name}`, 'Run the command with --help for its options.');
            if (def.type === 'boolean') {
                if (value === undefined) opts[name] = true;
                else if (/^(true|1)$/i.test(value)) opts[name] = true;
                else if (/^(false|0)$/i.test(value)) opts[name] = false;
                else throw usageError(`--${name} takes no value or true/false (got "${value}")`);
                continue;
            }
            if (value === undefined) {
                value = argv[i + 1];
                if (value === undefined) throw usageError(`--${name} needs a value`);
                i += 1;
            }
            if (def.type === 'list') (opts[name] ??= []).push(value);
            else {
                if (def.once && seen.has(name)) throw usageError(`--${name} is given twice: it names one object, and which one was meant is not guessed`);
                seen.add(name);
                opts[name] = value;
            }
            continue;
        }
        if (a.startsWith('-') && a.length > 1) throw usageError(`unknown option ${a}`);
        positionals.push(a);
    }
    return { opts, positionals };
}

export function requireOption(opts, name) {
    const v = opts[name];
    if (v === undefined || v === '') throw usageError(`--${name} is required`);
    return v;
}

export function positiveInt(opts, name, fallback) {
    const v = opts[name];
    if (v === undefined) return fallback;
    if (!/^\d+$/.test(String(v)) || Number(v) <= 0) throw usageError(`--${name} must be a positive integer (got "${v}")`);
    return Number(v);
}
