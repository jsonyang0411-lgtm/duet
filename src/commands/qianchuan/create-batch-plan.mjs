// The input of `qianchuan plan-create-batch` (QC-06): the targets of ONE batch, from a plan file with N targets and/or from the compact form, and the rules that hold ACROSS
// the targets. Not a command: it exports no `run`. No transport, no network; the one thing it touches is the plan file it is told to read.
//
// WHAT A TARGET IS. Exactly what a target of `qianchuan plan-create-uni-product` is: name, aweme, products, bid, budget, roi, start, end, qcpx, aigc, note — read by the SAME
// rules (the plan file reader here is the single command's reader for N targets: a regular file of at most 1 MB, valid JSON, a key named twice is refused, unknown keys are refused,
// ids are text, the file's content is never echoed in an error), and every target is then validated by the single command's own `requestOf` — the one function that knows what a
// valid plan is. Nothing about a plan is decided here: this module only gathers targets and checks what only a BATCH can get wrong.
//
// WHAT ONLY A BATCH CAN GET WRONG (checked before anything is made, read or sent; every problem is a usage error naming the targets):
//   - more targets than the ceiling (BATCH_CEILING, and why it is a ceiling: CEILING_WHY);
//   - two targets with the same plan name (the platform refuses a name that is taken: a batch whose second plan is refused for the first one's name was written wrong);
//   - a product in two targets (one plan per product is what the batch is for; the single command's own platform rules decide the rest per target);
//   - compact-form flags without --products-each (they would be ignored, and a flag that is silently ignored changes what a command does without a word).
// What the PLATFORM says about a target (the name is taken, the product cannot be delivered, the 抖音号 is not eligible …) is not known here: the single command's reads find it.
//
// THE COMPACT FORM. --products-each <id,…> with the common values in the flags of the single command (--aweme --bid --budget --roi --start --end --qcpx --aigc) and --name-template
// expands to ONE target per product: its name is the template with {productId} (the product's id) and {n} (its position in --products-each, 1, 2, …) filled in, its products are
// that one product. The two forms may be combined: the targets of the plan file come first, in file order, then the expanded ones.

import fs from 'node:fs';
import { usageError } from '../../errors.mjs';
import { parseIdList } from '../../write-command.mjs';
import { findRepeatedKey } from './create-plan-file.mjs';
import { requestOf } from './plan-create-uni-product.mjs';

/** The most targets one run takes, and the most `--max-targets` may raise that to. */
export const BATCH_CEILING = 20;
export const BATCH_CEILING_MAX = 50;

/** The ceiling of THIS run: BATCH_CEILING, or what --max-targets asks (a plain whole number from 1 to BATCH_CEILING_MAX); anything else is a usage error before anything is made, read or sent. */
export function ceilingOf(opts) {
    const value = opts['max-targets'];
    if (value === undefined) return BATCH_CEILING;
    if (!/^[1-9]\d{0,2}$/.test(String(value)) || Number(value) > BATCH_CEILING_MAX) {
        throw usageError(`--max-targets is a whole number from 1 to ${BATCH_CEILING_MAX} (got "${String(value).slice(0, 40)}"); without it a run takes at most ${BATCH_CEILING} targets`, 'Nothing was made, read or sent.');
    }
    return Number(value);
}

/** Why it is a ceiling, in words (the help and the error say it). A judgment, not a platform limit: nothing in the platform's answers names 20. */
export const CEILING_WHY = 'a judgment, not a platform limit: every target is a real create that starts delivering by the platform\'s own rules unless it is paused; the only way back from a create is a delete, '
    + 'and a delete cannot be undone; a run of up to 20 stays small enough for its result, its interrupt line and its clean-up to be read and done by hand; at the default pause a run takes minutes, '
    + 'during which the page session, the risk state and the account can change. For more plans run more batches.';

/** The keys of a target (the single command's AGREEMENT_KEYS). */
export const TARGET_KEYS = Object.freeze(['name', 'aweme', 'products', 'bid', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc', 'note']);
const TEXT_KEYS = ['name', 'aweme', 'bid', 'start', 'end', 'qcpx', 'aigc', 'note'];
const NUMBER_OR_TEXT_KEYS = ['budget', 'roi'];

/** The flags that describe the targets of the compact form; without --products-each they would be ignored. */
export const COMPACT_FLAGS = Object.freeze(['name-template', 'aweme', 'bid', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc']);

// (the hint is the one the 全域 batch has always printed, byte for byte: test/qianchuan-create-batch-differential.test.mjs holds it; --max-targets is in the help)
export const ceilingProblem = (count, ceiling = BATCH_CEILING) => usageError(
    `the batch has ${count} targets; at most ${ceiling} per run (${CEILING_WHY}${ceiling === BATCH_CEILING ? '' : ` The ceiling of this run, ${ceiling}, was set with --max-targets (the default is ${BATCH_CEILING}): whoever raises it takes the judgment above over.`})`,
    'Nothing was made, read or sent. Split the targets into more than one batch.');

// ---------------------------------------------------------------------------------------------------------------------
// The plan file

/**
 * The targets of a plan file, as written (raw objects, in file order). Strict like the single command's reader: a problem is a usage error that says where, never what the file held.
 * Accepts { "targets": [ … ] } (and a top-level "note") or a JSON array of targets; between 1 and the ceiling of the run (BATCH_CEILING, or what --max-targets asks) targets. `check(target, n)` is the scene's check of ONE target (the keys and the types
 * of a target of the single command it runs: this module's checkFileTarget for the 全域 · 推商品 command, create-batch-overall-plan.mjs's for the 乘方 command); it returns the target.
 */
export function readBatchFile(file, { check = checkFileTarget, ceiling = BATCH_CEILING } = {}) {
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
    if (!Array.isArray(targets) || targets.length === 0) throw usageError('the plan file lists no targets ({ "targets": [ { … }, … ] } or a JSON array of targets)');
    if (targets.length > ceiling) throw ceilingProblem(targets.length, ceiling);
    if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
        const extra = Object.keys(data).filter((k) => k !== 'targets' && k !== 'note');
        if (extra.length) throw usageError(`the plan file has unknown top-level key(s): ${extra.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')}`);
    }
    return targets.map((target, i) => check(target, i + 1));
}

/** One target of the plan file: an object, known keys only, text where text is meant, ids as a list of text. Returns it as written. */
function checkFileTarget(target, n) {
    const where = `the plan file target ${n}`;
    if (target === null || typeof target !== 'object' || Array.isArray(target)) throw usageError(`${where} is not an object`);
    const unknown = Object.keys(target).filter((k) => !TARGET_KEYS.includes(k));
    if (unknown.length) throw usageError(`${where} has unknown key(s): ${unknown.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')} (allowed: ${TARGET_KEYS.join(', ')})`);
    for (const k of TEXT_KEYS) {
        if (target[k] !== undefined && typeof target[k] !== 'string') throw usageError(`${where}: "${k}" must be text`);
    }
    if (target.products !== undefined && (!Array.isArray(target.products) || target.products.some((p) => typeof p !== 'string'))) {
        throw usageError(`${where}: "products" must be a list of ids as text (large numbers lose digits as JSON numbers)`);
    }
    for (const k of NUMBER_OR_TEXT_KEYS) {
        const v = target[k];
        if (v !== undefined && typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) throw usageError(`${where}: "${k}" must be a number or text`);
    }
    return target;
}

// ---------------------------------------------------------------------------------------------------------------------
// The compact form

/** What is wrong with a name template, or null. The placeholders are {productId} and {n}; there must be at least one, and no other brace. */
export function templateProblem(template) {
    if (typeof template !== 'string' || template.trim() === '') return '--name-template is required with --products-each (the plan name of each target, with {productId} and/or {n} in it)';
    const withoutPlaceholders = template.replace(/\{(?:productId|n)\}/g, '');
    if (/[{}]/.test(withoutPlaceholders)) return `--name-template has a brace that is not one of the two placeholders {productId} and {n} ("${template.slice(0, 40)}")`;
    if (withoutPlaceholders === template) return `--name-template has neither {productId} nor {n}: every target would get the same name ("${template.slice(0, 40)}")`;
    return null;
}

/** The plan name of one compact target: the template with {productId} and {n} filled in. */
export function nameFromTemplate(template, { productId, n }) {
    return template.replace(/\{productId\}/g, productId).replace(/\{n\}/g, String(n));
}

/** The raw targets the compact form expands to: one per product. */
export function expandCompact(opts) {
    const products = parseIdList(opts['products-each'], { name: 'products-each', max: Number.MAX_SAFE_INTEGER });
    const problem = templateProblem(opts['name-template']);
    if (problem) throw usageError(problem);
    return products.map((productId, i) => ({
        name: nameFromTemplate(opts['name-template'], { productId, n: i + 1 }),
        aweme: opts.aweme, products: [productId], bid: opts.bid, budget: opts.budget, roi: opts.roi, start: opts.start, end: opts.end, qcpx: opts.qcpx, aigc: opts.aigc,
    }));
}

// ---------------------------------------------------------------------------------------------------------------------
// The targets of a run

/** A target's fields as the single command's flags (`requestOf` reads them): the products as one comma-separated list; nothing that was not given. */
export function flagsOf(raw) {
    const flags = {
        name: raw.name, aweme: raw.aweme, product: raw.products === undefined ? undefined : raw.products.join(','), bid: raw.bid, budget: raw.budget, roi: raw.roi,
        start: raw.start, end: raw.end, qcpx: raw.qcpx, aigc: raw.aigc,
    };
    return Object.fromEntries(Object.entries(flags).filter(([, v]) => v !== undefined));
}

/** A target as the plan file writes it again (for the targets a stopped batch did not attempt): only the fields it has, ids as text. */
export function agreementTarget(target) {
    const raw = target.raw;
    const out = {};
    for (const k of TARGET_KEYS) {
        if (k === 'note') {
            if (target.note !== null) out.note = target.note;
        } else if (raw[k] !== undefined) {
            out[k] = k === 'products' ? [...raw[k]] : raw[k];
        }
    }
    return out;
}

/** A single command's usage error, worded for the target it came from. */
function reworded(err, n, name) {
    const message = String(err?.message ?? err).replace(/^\[[A-Z_]+\] /, '');
    return usageError(`target ${n}${name ? ` ("${String(name).slice(0, 40)}")` : ''}: ${message} (the flags the message names stand for the target's fields of the same name)`,
        'Nothing was made, read or sent. These are the rules of qianchuan plan-create-uni-product, which this batch runs once per target.');
}

/** Whether a plan with this schedule delivers from the moment it exists: no start (from now), or a start that is not in the future. */
export function startsAtOnce(schedule, nowMs) {
    return schedule.startDate === null || schedule.startDate * 1000 <= nowMs;
}

/**
 * Where the targets of a run come from, checked: the compact form's flags without --products-each would be ignored (a usage error naming them), and a run needs a plan file, the compact form, or
 * both. The same for every scene. Returns which sources the run has.
 */
export function targetSources(opts) {
    const wantsFile = opts.agreement !== undefined;
    const wantsCompact = opts['products-each'] !== undefined;
    if (!wantsCompact) {
        const stray = COMPACT_FLAGS.filter((flag) => opts[flag] !== undefined);
        if (stray.length) {
            throw usageError(`${stray.map((flag) => `--${flag}`).join(', ')} describe${stray.length === 1 ? 's' : ''} the targets --products-each expands to; without --products-each ${stray.length === 1 ? 'it' : 'they'} would be ignored`,
                'Give --products-each, or put the values in the targets of --agreement.');
        }
    }
    if (!wantsFile && !wantsCompact) {
        throw usageError('no targets: give --agreement <file> (a plan file with the targets), --products-each <ids> (one target per product), or both',
            'Run the command with --help for the two forms.');
    }
    return { wantsFile, wantsCompact };
}

/** Two targets with the same plan name: a usage error naming both (the platform refuses a name that is taken, so such a batch can only fail half way). The same for every scene. */
export const sameNameProblem = (first, second, name) => usageError(`targets ${first} and ${second} have the same plan name ("${name.slice(0, 40)}"): the names of a batch must be distinct`,
    'Nothing was made, read or sent. The platform refuses a name that is taken, so a batch whose names repeat can only fail half way.');

/**
 * The targets of this run, validated: { targets: [{ n, source, index, raw, note, req, startsAtOnce }], counts: { agreement, productsEach } }.
 *   n       the position in the batch (1 …), the order the results come in
 *   source  'agreement' (the plan file; `index` is the position in the file) or 'products-each' (`index` is {n} of the template)
 *   raw     the target as written / expanded (agreementTarget() writes it again)
 *   req     the single command's validated request (requestOf): name, aweme, products, bid, budget, roi, schedule, qcpx, aigc
 * Every problem is a usage error and nothing has been made, read or sent yet.
 */
export function planTargets(opts, { nowMs = Date.now() } = {}) {
    const ceiling = ceilingOf(opts);
    const { wantsFile, wantsCompact } = targetSources(opts);
    const fromFile = wantsFile ? readBatchFile(opts.agreement, { ceiling }) : [];
    const fromCompact = wantsCompact ? expandCompact(opts) : [];
    const total = fromFile.length + fromCompact.length;
    if (total > ceiling) throw ceilingProblem(total, ceiling);
    const entries = [
        ...fromFile.map((raw, i) => ({ source: 'agreement', index: i + 1, raw })),
        ...fromCompact.map((raw, i) => ({ source: 'products-each', index: i + 1, raw })),
    ];
    const targets = entries.map((entry, i) => {
        const n = i + 1;
        let req;
        try {
            req = requestOf(flagsOf(entry.raw));
        } catch (err) {
            if (err?.exitCode === 2) throw reworded(err, n, entry.raw.name);
            throw err;
        }
        return { n, source: entry.source, index: entry.index, raw: entry.raw, note: typeof entry.raw.note === 'string' ? entry.raw.note : null, req, startsAtOnce: startsAtOnce(req.schedule, nowMs) };
    });
    const names = new Map();
    const owners = new Map();
    for (const target of targets) {
        if (names.has(target.req.name)) throw sameNameProblem(names.get(target.req.name), target.n, target.req.name);
        names.set(target.req.name, target.n);
        for (const id of target.req.products) {
            if (owners.has(id)) {
                throw usageError(`product ${id} is in target ${owners.get(id)} and in target ${target.n}: a product may appear in one target only`,
                    'Nothing was made, read or sent. One plan per product is what a batch is for; the platform decides the rest, target by target.');
            }
            owners.set(id, target.n);
        }
    }
    return { targets, counts: { agreement: fromFile.length, productsEach: fromCompact.length }, ceiling };
}
