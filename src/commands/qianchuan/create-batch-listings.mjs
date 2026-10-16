// What a batch of 商品乘方 plans does with the plan listings when it compares them ONCE (`qianchuan plan-create-batch --scene overall --compare-listings per-batch`). Not a command: it exports no `run`.
//
// WHY. Publishing a 商品乘方 plan can delete or pause other plans (the page's dialogs: create-listings-overall.mjs says what is known), so plan-create-overall-product reads ALL SIX plan listings of the account as the
// last read before its send and again after the create, and compares them plan by plan. For a batch of many plans that is the cost of the batch: every target reads six listings twice, the listings grow with every
// plan made (800 plans: eight pages a listing), and the platform's total lags behind its rows after every create. With `per-batch` the listings are read ONCE before the batch's first send — complete, no plan in two
// tables, as the single command demands of its own — and ONCE after its last create (read patiently, as the single command reads them, and told by the rows to expect: the rows before the first send and one more in
// the 商品乘方 table for each plan made), and compared plan by plan with `exceptIds` the plans the batch made. Every target still reads its own plan's detail back and its pause, as before; what it does not do is read
// the listings (its result says `readByBatch`, `placement` and `otherPlans` `{ deferred: true }`).
//
// WHAT IT GIVES UP, and says. A plan of the account that goes away or changes in the middle of the batch is seen at its END, not at the target that made it: the batch goes on creating until its last target (or its own
// stop). The page's picker check and every other per-target check stay per target, so what the listings can still catch is the platform's own side effect on other plans, which the picker is there to keep from happening;
// the batch's verdict is not VERIFIED when the comparison finds a plan missing or changed, a made plan not listed in the 商品乘方 table (or listed in a 全域 view), or the listings not settled after the waits.
//
// NOT SEEN FOR REAL: this mode. The single command's comparison ran for real (docs/VALIDATION.md sections 49, 51, 58–60); this module only moves it from every target to the end of the batch.

import { DyError, EXIT, usageError } from '../../errors.mjs';
import { OUTCOME, makeItem } from '../../outcome.mjs';
import { announcingPause } from './read-back.mjs';
import { otherPlansAlarm } from './create-readback-overall.mjs';
import {
    LISTINGS, comparePlans, duplicateWords, duplicatesIn, expectedRowsOf, incompleteWords, lagWords, listingsReport, readListingsPatiently, readPlanListings, stillOpenWords,
} from './create-listings-overall.mjs';

/** The two ways to compare the plan listings of a batch of 商品乘方 plans; per-target (each target reads and compares them) is what the batch always did. */
export const COMPARE_LISTINGS = Object.freeze(['per-target', 'per-batch']);

/** The urgent exit codes (a wall, another login, a lost login): they end the batch at once, whoever meets them. */
const URGENT = Object.freeze([EXIT.RISK, EXIT.IDENTITY, EXIT.AUTH]);

/**
 * How the plan listings are compared, from --compare-listings: per-target (without the option), or per-batch. A usage error — before anything is made, read or sent — for any other value and for the
 * option on the 全域 batch, which compares nothing of the kind (a flag that is silently ignored changes what a command does without a word).
 */
export function compareListingsOf(opts, scene) {
    const value = opts['compare-listings'];
    if (value === undefined) return 'per-target';
    if (scene.name !== 'overall') {
        throw usageError('--compare-listings is for --scene overall: the 全域 batch compares no plan listings of its own', 'Nothing was made, read or sent.');
    }
    if (!COMPARE_LISTINGS.includes(value)) {
        throw usageError(`--compare-listings is per-target (the default: every target reads and compares the six plan listings) or per-batch (they are read once before the first send and once after the last create; got "${String(value).slice(0, 40)}")`, 'Nothing was made, read or sent.');
    }
    return value;
}

/**
 * The six listings, read ONCE before the batch's first send: { snapshot, problem }. `problem` is the reason NOTHING may be sent (null: none) — a listing that was not read to its end, or a plan listed in two tables at
 * once — in the words the single command uses for its own baseline.
 */
export async function readBaseline(t, account, { day }) {
    const snapshot = await readPlanListings(t, account, { day });
    const open = incompleteWords(snapshot, 'before the first send');
    if (open !== null) {
        const lag = lagWords(snapshot);
        return { snapshot, problem: `${open}; whether the creates delete or change another plan could not be seen afterwards, so nothing was sent${lag === null ? '' : ` (${lag})`}` };
    }
    const doubled = duplicatesIn(snapshot);
    if (doubled.length > 0) {
        return { snapshot, problem: `the plan listings before the first send hold a plan in two tables at once: ${duplicateWords(doubled)}; a move between two reads does that, and the listings are then no basis for the comparison after the last create, so nothing was sent - run again in a minute` };
    }
    return { snapshot, problem: null };
}

const ids = (list) => (Array.isArray(list) ? list.map((x) => x.id) : []);
const some = (list, max = 10) => (list.length > max ? `${list.slice(0, max).join(', ')} and ${list.length - max} more` : list.join(', '));

/** The check of a read that could not be made (it stopped, or its transport was refused): not verified, with the code and what that leaves unknown. */
export function notMadeCheck({ baseline, created, code, record = undefined }) {
    return {
        mode: 'per-batch', made: false, error: { code }, baseline: listingsReport(baseline), ...(record === undefined ? {} : { reads: record }),
        plans: created.map((c) => ({ n: c.n, adId: c.adId, listedInOverall: null, listedInUni: null })), verified: false,
        unmet: [`the read of the plan listings after the last create stopped (${code}): whether the plans made are listed, and whether another plan was deleted or changed, could not be judged from it`],
    };
}

/**
 * The batch's ONE comparison, after its last create: the six listings read patiently (with the rows to expect), each made plan looked for in the 商品乘方 table and in the four 全域 views, and the listings
 * compared with the baseline. Never throws: a read that fails ends the check as "not made" with the error's CODE (an urgent one also comes back as `urgentExit`, with the error itself as `urgentError`, so that
 * the batch still prints what it made, says the wall or the lost login as any other run does, and ends with that exit code). `created` is [{ n, adId, name }] of the plans that exist.
 * @returns {Promise<{ check: object, urgentExit: number|null, urgentError: Error|null }>}
 */
export async function readFinal(t, account, { day, ctx, baseline, created }) {
    const planIds = created.map((c) => c.adId);
    const hold = {};
    const pause = announcingPause(ctx, () => 'the batch\'s one read of the plan listings after its last create is going on past the shared waits: reads only, nothing is created again; at most 4 more reads and 75 seconds more of waiting. '
        + 'Stopped now (Ctrl-C), the batch ends with no verdict for the listings: read qianchuan uni-campaigns --scene all and compare it with the plans listed before the first send.');
    let patient = null;
    try {
        patient = await readListingsPatiently(t, account, { day, pause, planIds, expected: expectedRowsOf(baseline, planIds.length), hold });
    } catch (err) {
        // (an error that is not a DyError is a bug of this tool: its stack is told, as a target's is, and the check says "not made" with the word ERROR)
        if (!(err instanceof DyError)) ctx?.note?.(`[INTERNAL] ${err?.stack || err}`);
        const code = typeof err?.code === 'string' && err.code !== '' ? err.code : 'ERROR';
        const urgentExit = err instanceof DyError && URGENT.includes(err.exitCode) ? err.exitCode : null;
        const partial = typeof hold.read === 'function' ? hold.read() : null;
        return { urgentExit, urgentError: urgentExit === null ? null : err, check: notMadeCheck({ baseline, created, code, record: partial?.record }) };
    }
    const [overallProduct, , ...uni] = LISTINGS;
    const rowsOf = (listing) => patient.latest.get(listing.key)?.rows ?? [];
    const has = (rows, id) => rows.some((r) => String(r.id) === id);
    const plans = created.map((c) => ({
        n: c.n, adId: c.adId, listedInOverall: has(rowsOf(overallProduct), c.adId), listedInUni: uni.filter((l) => has(rowsOf(l), c.adId)).map((l) => l.label),
    }));
    const otherPlans = comparePlans(baseline, patient.snapshot, { exceptIds: planIds });
    const unmet = [];
    const open = stillOpenWords(patient.record);
    if (open !== null) unmet.push(open);
    const unlisted = plans.filter((p) => !p.listedInOverall).map((p) => p.adId);
    if (unlisted.length > 0) unmet.push(`the 商品乘方 table does not list ${unlisted.length === 1 ? 'plan' : 'plans'} ${some(unlisted)} (after ${patient.record.reads} ${patient.record.reads === 1 ? 'read' : 'reads'} and ${patient.record.waitedSeconds} seconds of waiting)`);
    for (const p of plans.filter((x) => x.listedInUni.length > 0)) unmet.push(`${p.listedInUni.join(', ')} lists plan ${p.adId}: the platform put the plan in the 全域 table`);
    if (otherPlans.compared !== true) unmet.push('the plan listings could not be compared with the ones read before the first send');
    else {
        if (otherPlans.missing.length > 0) unmet.push(`${otherPlans.missing.length === 1 ? 'plan' : 'plans'} ${some(ids(otherPlans.missing))} listed before the first send ${otherPlans.missing.length === 1 ? 'is' : 'are'} no longer listed`);
        if (otherPlans.changed.length > 0) unmet.push(`${otherPlans.changed.length === 1 ? 'plan' : 'plans'} ${some(otherPlans.changed.map((c) => `${c.id} (${c.fields.join(', ')})`))} changed after the first send`);
        if (otherPlans.complete !== true) unmet.push('the plan listings were not all read to their end (before the first send or after the last create), so a plan that went missing could not be seen');
    }
    if (unmet.length === 0 && patient.record.settled !== true) unmet.push('the plan listings were not settled after the waits');
    return {
        urgentExit: null, urgentError: null,
        check: { mode: 'per-batch', made: true, baseline: listingsReport(baseline), after: listingsReport(patient.snapshot), reads: patient.record, plans, otherPlans, verified: unmet.length === 0, unmet },
    };
}

/** The roll-up row of the check, in the write base's vocabulary: VERIFIED_SUCCESS; CHANGED_WITH_SIDE_EFFECT when another plan is gone or changed; INDETERMINATE for anything else it could not confirm. */
export function listingCheckRow(check) {
    const touched = check.otherPlans !== undefined && (check.otherPlans.missing.length > 0 || check.otherPlans.changed.length > 0);
    const outcome = check.verified ? OUTCOME.VERIFIED_SUCCESS : touched ? OUTCOME.CHANGED_WITH_SIDE_EFFECT : OUTCOME.INDETERMINATE;
    return makeItem('batch', 'batch-listings', {
        outcome, batchTarget: null, name: null, adId: null,
        currentValue: 'the plan listings before the first send', desiredValue: 'every plan the batch made is listed in the 商品乘方 table, every other plan is listed unchanged',
        detail: check.verified ? 'the six plan listings, read once after the last create, hold every plan made in the 商品乘方 table and in no 全域 view, and every plan listed before the first send is listed, unchanged'
            : `the comparison of the plan listings, made once after the last create, did not confirm the batch: ${check.unmet.join('; ')}`,
        unlocated: false, blocked: false,
    });
}

/** The loud line (stderr) for a check that did not confirm the batch, or null for one that did. */
export function listingCheckLine(check) {
    if (check.verified) return null;
    return `[BATCH_LISTINGS] the plan listings, compared once after the last create (--compare-listings per-batch), did not confirm the batch: ${check.unmet.slice(0, 4).join('; ')}${check.unmet.length > 4 ? `; and ${check.unmet.length - 4} more` : ''}. `
        + 'The batch is not VERIFIED. Read qianchuan uni-campaigns --scene all and each plan named (qianchuan campaign-detail --id <id>) before doing anything; no write was repeated and nothing was cleaned up.';
}

/** The alarm of the single command for a plan gone or changed, for a check that found one (null: none), worded for what a batch compares: the listings before its first send and the ones read once after its last create. */
export const listingCheckAlarm = (check) => (check.otherPlans === undefined ? null : otherPlansAlarm(check.otherPlans, {
    after: 'after the batch\'s last create (the plan listings were compared once, --compare-listings per-batch)', before: 'before the batch\'s first send', verdict: 'This batch\'s verdict',
}));
