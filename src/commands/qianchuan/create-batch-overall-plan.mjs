// The input of `qianchuan plan-create-batch --scene overall` (QC-08): the targets of ONE batch of 商品乘方 plans, from a plan file with N targets and/or from the compact form, and the rules that hold
// ACROSS the targets. Not a command: it exports no `run`. No transport, no network; the one thing it touches is the plan file it is told to read. It is create-batch-plan.mjs for the other single
// command: the reader of the plan file, the ceiling, the name template, the check of the sources and the same-name error are THAT module's, and only what differs is here.
//
// WHAT A TARGET IS. Exactly what a target of `qianchuan plan-create-overall-product`'s --agreement is: name; the pairs — "pairs": ["<productId>:<awemeUserId>", …] or "product" with "aweme" (the
// one-pair spelling); bid; budget; roi; start; end; qcpx; aigc; note. The keys and the types are the ones that command's reader holds a plan file to (create-plan-file.mjs readPlanFile: a regular
// file of at most 1 MB, valid JSON, a key named twice is refused, unknown keys are refused, ids are text, the file's content is never echoed in an error — test/qianchuan-create-batch-overall-plan.test.mjs
// runs a battery of files through both readers), and every target is then validated by that command's own `requestOf` — the one function that knows what a valid 乘方 plan is. Nothing about a
// plan is decided here: this module only gathers targets and checks what only a BATCH can get wrong.
//
// WHAT ONLY A BATCH CAN GET WRONG (checked before anything is made, read or sent; every problem is a usage error naming the targets):
//   - more targets than the ceiling (create-batch-plan.mjs BATCH_CEILING);
//   - two targets with the same plan name (the platform refuses a name that is taken);
//   - the same PAIR (a product with a 抖音号) in two targets: the second create would be refused by the single command's picker check anyway — a pair that ANY plan holds is refused — but only after the
//     first plan exists, and a batch that is known to fail at its second target should not start. NOTHING MORE is decided across targets: whether the same product may sit in two 乘方 plans under
//     different 抖音号 is that picker check's to say, target by target, at its time (it reads the platform as it is then);
//   - compact-form flags without --products-each (they would be ignored, and a flag that is silently ignored changes what a command does without a word).
//
// THE COMPACT FORM. --products-each <id,…> with --aweme (the one 抖音号 of every target) and the common values in the flags of the single command (--bid --budget --roi --start --end --qcpx --aigc)
// and --name-template expands to ONE target per product: its name is the template with {productId} and {n} filled in, its pair is THAT product with THAT 抖音号 (the single command's one-pair spelling,
// "product" with "aweme"). The two forms may be combined: the targets of the plan file come first, in file order, then the expanded ones. A plan with several pairs is a plan-file target.

import { usageError } from '../../errors.mjs';
import { parseIdList } from '../../write-command.mjs';
import {
    BATCH_CEILING, ceilingOf, ceilingProblem, nameFromTemplate, readBatchFile, sameNameProblem, startsAtOnce, targetSources, templateProblem,
} from './create-batch-plan.mjs';
import { requestOf } from './plan-create-overall-product.mjs';

/** The keys of a target (the single command's AGREEMENT_KEYS). */
export const OVERALL_TARGET_KEYS = Object.freeze(['name', 'pairs', 'product', 'aweme', 'bid', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc', 'note']);
const TEXT_KEYS = ['name', 'product', 'aweme', 'bid', 'start', 'end', 'qcpx', 'aigc', 'note'];
const NUMBER_OR_TEXT_KEYS = ['budget', 'roi'];

// ---------------------------------------------------------------------------------------------------------------------
// The plan file

/** The hint of an unknown key: the commonest slip is a target of the other scene. */
const unknownKeyHint = (unknown) => (unknown.includes('products')
    ? 'A target of --scene overall names its pairs ("pairs": ["<productId>:<awemeUserId>", …]) or one product with one 抖音号 ("product" with "aweme"); "products" is the key of a 全域 · 推商品 target (no --scene).'
    : undefined);

/** One target of the plan file: an object, known keys only, text where text is meant, the pairs as a list of text. Returns it as written. */
export function checkOverallFileTarget(target, n) {
    const where = `the plan file target ${n}`;
    if (target === null || typeof target !== 'object' || Array.isArray(target)) throw usageError(`${where} is not an object`);
    const unknown = Object.keys(target).filter((k) => !OVERALL_TARGET_KEYS.includes(k));
    if (unknown.length) {
        throw usageError(`${where} has unknown key(s): ${unknown.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')} (allowed: ${OVERALL_TARGET_KEYS.join(', ')})`, unknownKeyHint(unknown));
    }
    for (const k of TEXT_KEYS) {
        if (target[k] !== undefined && typeof target[k] !== 'string') throw usageError(`${where}: "${k}" must be text`);
    }
    if (target.pairs !== undefined && (!Array.isArray(target.pairs) || target.pairs.some((p) => typeof p !== 'string'))) {
        throw usageError(`${where}: "pairs" must be a list of ids as text (large numbers lose digits as JSON numbers)`);
    }
    for (const k of NUMBER_OR_TEXT_KEYS) {
        const v = target[k];
        if (v !== undefined && typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) throw usageError(`${where}: "${k}" must be a number or text`);
    }
    return target;
}

/** The targets of a plan file, as written (raw objects, in file order): create-batch-plan.mjs's reader with this scene's check of a target. */
export const readOverallBatchFile = (file, { ceiling = BATCH_CEILING } = {}) => readBatchFile(file, { check: checkOverallFileTarget, ceiling });

// ---------------------------------------------------------------------------------------------------------------------
// The compact form

/** The raw targets the compact form expands to: one per product, each the one-pair spelling (that product with --aweme). */
export function expandOverallCompact(opts) {
    const products = parseIdList(opts['products-each'], { name: 'products-each', max: Number.MAX_SAFE_INTEGER });
    const problem = templateProblem(opts['name-template']);
    if (problem) throw usageError(problem);
    if (opts.aweme === undefined || opts.aweme === '') {
        throw usageError('--aweme is required with --products-each: every target is one product with that 抖音号 (one plan per product, each plan ONE pair)',
            'Give --aweme <the 抖音号\'s user id> (the "userId" of qianchuan aweme-accounts); a plan with several pairs is a target of --agreement.');
    }
    return products.map((productId, i) => ({
        name: nameFromTemplate(opts['name-template'], { productId, n: i + 1 }),
        product: productId, aweme: opts.aweme, bid: opts.bid, budget: opts.budget, roi: opts.roi, start: opts.start, end: opts.end, qcpx: opts.qcpx, aigc: opts.aigc,
    }));
}

// ---------------------------------------------------------------------------------------------------------------------
// The targets of a run

/** A target's fields as the single command's flags (`requestOf` reads them): the pairs as the repeatable --pair; nothing that was not given. */
export function overallFlagsOf(raw) {
    const flags = {
        name: raw.name, pair: raw.pairs === undefined ? undefined : [...raw.pairs], product: raw.product, aweme: raw.aweme, bid: raw.bid, budget: raw.budget, roi: raw.roi,
        start: raw.start, end: raw.end, qcpx: raw.qcpx, aigc: raw.aigc,
    };
    return Object.fromEntries(Object.entries(flags).filter(([, v]) => v !== undefined));
}

/** A target as the plan file writes it again (for the targets a stopped batch did not attempt): only the fields it has, ids as text. */
export function overallAgreementTarget(target) {
    const raw = target.raw;
    const out = {};
    for (const k of OVERALL_TARGET_KEYS) {
        if (k === 'note') {
            if (target.note !== null) out.note = target.note;
        } else if (raw[k] !== undefined) {
            out[k] = k === 'pairs' ? [...raw[k]] : raw[k];
        }
    }
    return out;
}

/** A single command's usage error, worded for the target it came from. */
function reworded(err, n, name) {
    const message = String(err?.message ?? err).replace(/^\[[A-Z_]+\] /, '');
    return usageError(`target ${n}${name ? ` ("${String(name).slice(0, 40)}")` : ''}: ${message} (the flags the message names stand for the target's fields of the same name; --pair for "pairs")`,
        'Nothing was made, read or sent. These are the rules of qianchuan plan-create-overall-product, which this batch runs once per target.');
}

/** The key of a pair, as the single command spells it. */
const pairKey = (pair) => `${pair.productId}:${pair.awemeUid}`;

/**
 * The targets of this run, validated: { targets: [{ n, source, index, raw, note, req, startsAtOnce, scene, subject }], counts: { agreement, productsEach } }.
 *   n       the position in the batch (1 …), the order the results come in
 *   source  'agreement' (the plan file; `index` is the position in the file) or 'products-each' (`index` is {n} of the template)
 *   raw     the target as written / expanded (overallAgreementTarget() writes it again)
 *   req     the single command's validated request (requestOf): name, pairs, productIds, bid, budget, roi, schedule, qcpx, aigc
 *   scene   'overall'
 *   subject what a block of the batch's result shows of the target: its pairs, its products and its bid type
 * Every problem is a usage error and nothing has been made, read or sent yet.
 */
export function planOverallTargets(opts, { nowMs = Date.now() } = {}) {
    const ceiling = ceilingOf(opts);
    const { wantsFile, wantsCompact } = targetSources(opts);
    const fromFile = wantsFile ? readOverallBatchFile(opts.agreement, { ceiling }) : [];
    const fromCompact = wantsCompact ? expandOverallCompact(opts) : [];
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
            req = requestOf(overallFlagsOf(entry.raw));
        } catch (err) {
            if (err?.exitCode === 2) throw reworded(err, n, entry.raw.name);
            throw err;
        }
        return {
            n, source: entry.source, index: entry.index, raw: entry.raw, note: typeof entry.raw.note === 'string' ? entry.raw.note : null, req, startsAtOnce: startsAtOnce(req.schedule, nowMs),
            scene: 'overall', subject: { pairs: req.pairs.map((pair) => ({ ...pair })), products: [...req.productIds], bid: req.bid },
        };
    });
    const names = new Map();
    const owners = new Map();
    for (const target of targets) {
        if (names.has(target.req.name)) throw sameNameProblem(names.get(target.req.name), target.n, target.req.name);
        names.set(target.req.name, target.n);
        for (const pair of target.req.pairs) {
            const key = pairKey(pair);
            if (owners.has(key)) {
                throw usageError(`pair ${key} is in target ${owners.get(key)} and in target ${target.n}: a pair (a product with a 抖音号) may appear in one target only`,
                    'Nothing was made, read or sent. The second create would be refused by the product picker check of plan-create-overall-product (a pair that any plan holds is refused) anyway, but only after the first plan exists. '
                    + 'Whether the same product may sit in two 乘方 plans under different 抖音号 is that check\'s to say, target by target.');
            }
            owners.set(key, target.n);
        }
    }
    return { targets, counts: { agreement: fromFile.length, productsEach: fromCompact.length }, ceiling };
}
