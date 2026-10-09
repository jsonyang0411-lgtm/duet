// Small strict option parser: --name value, --name=value, boolean --flag, repeatable list options.
// Unknown options are a usage error (exit 2), never silently ignored. So are two more things that would otherwise change what a command does without a word
// (G4-14): an option given twice with different values (the later one used to win: `--id A --id B` wrote B only, `--execute --execute=false` was a preview
// and `--execute=false --execute` a write) and an option whose value is another option of the command (`--out --execute` took "--execute" as a file name and
// did not execute). Given twice with the same value is the same as once; `--name=--x` is the way to give a value that looks like an option.

import { usageError } from './errors.mjs';

/**
 * @param {string[]} argv
 * @param {Record<string, {type: 'string'|'boolean'|'list'}>} spec
 */
export function parseArgs(argv, spec) {
    const opts = {};
    const positionals = [];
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
            const def = Object.hasOwn(spec, name) ? spec[name] : undefined; // an own entry only: `--constructor` and `--toString` are not options
            if (!def) throw usageError(`unknown option --${name}`, 'Run the command with --help for its options.');
            if (def.type === 'boolean') {
                let flag;
                if (value === undefined) flag = true;
                else if (/^(true|1)$/i.test(value)) flag = true;
                else if (/^(false|0)$/i.test(value)) flag = false;
                else throw usageError(`--${name} takes no value or true/false (got "${value}")`);
                if (Object.hasOwn(opts, name) && opts[name] !== flag) throw repeated(name);
                opts[name] = flag;
                continue;
            }
            if (value === undefined) {
                value = argv[i + 1];
                if (value === undefined) throw usageError(`--${name} needs a value`);
                const next = optionNamed(value, spec);
                if (next !== null) {
                    throw usageError(`--${name} needs a value, and the next argument is the option --${next}`, `If the value really is that text, write --${name}=${value}.`);
                }
                i += 1;
            }
            if (def.type === 'list') (opts[name] ??= []).push(value);
            else {
                if (Object.hasOwn(opts, name) && opts[name] !== value) throw repeated(name);
                opts[name] = value;
            }
            continue;
        }
        if (a.startsWith('-') && a.length > 1) throw usageError(`unknown option ${a}`);
        positionals.push(a);
    }
    return { opts, positionals };
}

/** The option an argument names (`--out`, `--out=x`, `--help`), when the command has it; `--` itself counts: what follows it is not a value. Otherwise null. */
function optionNamed(arg, spec) {
    if (arg === '--') return '';
    if (!arg.startsWith('--')) return null;
    const name = arg.slice(2).split('=')[0];
    return Object.hasOwn(spec, name) ? name : null;
}

const repeated = (name) => usageError(`--${name} was given twice with different values; the later one would silently win`, `Give --${name} once.`);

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
