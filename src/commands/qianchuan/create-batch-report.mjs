// What `qianchuan plan-create-batch` says about a batch: the block of each target, the rows of the roll-up, what exists, the way back, the way on, the interrupt line, the lines on stderr.
// Not a command: it exports no `run`. PURE — no transport, no clock, no file: every function takes what the command saw and returns words and data, so that each can be tested alone.
//
// WHAT THE BATCH TAKES FROM A TARGET. The batch runs `qianchuan plan-create-uni-product` once per target and keeps its WHOLE result as the target's block. It reads four things in it and
// believes nothing else: the exit code, `overall` (VERIFIED only when every row is VERIFIED_SUCCESS — with --pause-after-create the create's row AND the pause's row), the ids and rows the
// result names (`created.adId`, `items`, `pauseAfterCreate`), and what the run says it could not account for (`sentAsDescribed`, `anomalies`). A target is VERIFIED when all of these hold
// together (readExecuted): exit 0, an executed run, overall VERIFIED, a plan id, the create's row VERIFIED_SUCCESS, the writes the run was asked for, — with --pause-after-create — the pause's
// row VERIFIED_SUCCESS with THAT plan (the one the create named) read as off, the request that left is the one that was previewed (`sentAsDescribed` is not false) and the run lists no anomaly.
// Anything less stops the batch. (The single command exits 0 for a verified run that lists an anomaly and leaves the anomaly to the reader of stderr; between two targets of a batch there is no
// reader, and the next target would repeat what the anomaly is about.) The batch's verdict never reads kinder than its stop: see rollUpOf.
//
// THE STATUSES of a target:
//   preview / before the first send   WOULD_CREATE · BLOCKED (a page rule or the quota says no; the reasons are in `blocked`) · PREVIEW_ERROR (its preview raised an error)
//   a run that sent                   CREATED (verified, no pause asked) · CREATED_AND_PAUSED (verified create and verified pause) · NOT_VERIFIED (it was sent and is not a verified success: the batch
//                                     stopped here; the plan exists, may exist or does not — `planExists` says which) · NOT_ATTEMPTED (nothing was sent for it: the batch stopped before its turn)
// NOT_ATTEMPTED is a status of the batch, not an outcome of the write base (which has none for "never tried"): its row in `items` is the base's own spelling of that — FAILED with notSent.

import { DyError, EXIT, authRequired, riskStop } from '../../errors.mjs';
import { OUTCOME, summarize } from '../../outcome.mjs';
import { safeText } from '../../write-plan.mjs';
import { agreementTarget } from './create-batch-plan.mjs';

export const STATUS = Object.freeze({
    WOULD_CREATE: 'WOULD_CREATE', BLOCKED: 'BLOCKED', PREVIEW_ERROR: 'PREVIEW_ERROR',
    CREATED: 'CREATED', CREATED_AND_PAUSED: 'CREATED_AND_PAUSED', NOT_VERIFIED: 'NOT_VERIFIED', NOT_ATTEMPTED: 'NOT_ATTEMPTED',
});

/** The exit codes that stop a batch at once: a wall (76), a lost login (77), another login than the one expected (79). */
export const URGENT_EXITS = Object.freeze([76, 79, 77]);

/** A text for ONE line of a terminal: control and format characters become a space, the ends are trimmed, long text is cut. */
export const oneLine = (value, max = 160) => {
    const flat = String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
    const chars = [...flat];
    return chars.length > max ? `${chars.slice(0, max).join('')}…` : flat;
};

const isId = (v) => typeof v === 'string' && /^[1-9]\d*$/.test(v);

/** The commands that find, read, pause and delete a plan. */
export const FIND_PLAN = 'qianchuan uni-campaigns --view product';
export const switchOff = (adId) => `qianchuan plan-switch --id ${adId} --to off`;
export const readPlan = (adId) => `qianchuan campaign-detail --id ${adId}`;
/**
 * A text as ONE word for a POSIX shell: in single quotes nothing is special, and a single quote inside the text is closed, escaped and opened again. (The delete command is pasted into a
 * shell by whoever reads it; a plan name is the caller's own text and can hold $(…), backticks, quotes, a glob. A JSON string in double quotes is not a shell word: $ and ` still work in it.)
 */
const shellWord = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;
export const deletePlan = (adId, name) => `qianchuan plan-delete --id ${adId} --from ${shellWord(oneLine(name, 100))}`;

// ---------------------------------------------------------------------------------------------------------------------
// Reading the result of one run of the single command

/**
 * What the batch takes from one EXECUTED run of the single command (see the header). `done` is { exitCode, result } as the command returns it; `pauses` whether --pause-after-create was asked.
 * `unmet` lists, in words, everything that stands between the run and a verified success in the batch's reading; the run is verified exactly when it is empty. `contradicted`: the run itself
 * reads as a success (exit 0, overall VERIFIED) and the batch does not count it — its rows say one thing and the batch's stricter rule another; the batch's verdict must not read kinder than
 * its stop (rollUpOf), and the reader is told why.
 * @returns {{ exitCode: number, adId: string|null, orderId: string|null, platformWrites: number, overall: string|null, createOutcome: string|null, pauseOutcome: string|null,
 *            planExists: true|false|'unknown', planState: 'off'|'on'|'unknown', planStateBasis: string, createVerified: boolean, pauseVerified: boolean, verified: boolean,
 *            contradicted: boolean, unmet: string[], stop: object|null, words: string }}
 */
export function readExecuted(done, { pauses }) {
    const result = done?.result !== null && typeof done?.result === 'object' ? done.result : {};
    const exitCode = Number.isInteger(done?.exitCode) ? done.exitCode : 1;
    const rows = Array.isArray(result.items) ? result.items : [];
    const createRow = rows[0] ?? null;
    const pauseRow = pauses ? (rows[1] ?? null) : null;
    const adId = isId(result.created?.adId) ? result.created.adId : null;
    const orderId = isId(result.created?.orderId) ? result.created.orderId : null;
    const platformWrites = Number.isInteger(result.platformWrites) && result.platformWrites >= 0 ? result.platformWrites : 0;
    const pa = result.pauseAfterCreate !== null && typeof result.pauseAfterCreate === 'object' ? result.pauseAfterCreate : null;
    const createVerified = createRow?.outcome === OUTCOME.VERIFIED_SUCCESS;
    const pauseVerified = pauses && pauseRow?.outcome === OUTCOME.VERIFIED_SUCCESS && pa?.planState === 'off' && pa?.ok === true && adId !== null && pa?.planId === adId;
    // what the run says it could not account for: absent (the single command lists nothing when there is nothing) or an empty list is clean; a list with entries, or anything that is not a list, is not
    const anomalies = result.anomalies === undefined ? [] : (Array.isArray(result.anomalies) ? result.anomalies : null);
    const wantWrites = pauses ? 2 : 1;
    const unmet = [];
    if (exitCode !== 0) unmet.push(`the run exited ${exitCode}`);
    if (result.executed !== true) unmet.push('it was not an executed run');
    if (result.overall !== 'VERIFIED') unmet.push(`its overall is ${result.overall ?? 'missing'}, not VERIFIED`);
    if (adId === null) unmet.push('it names no plan id');
    if (!createVerified) unmet.push('the row of the create is not VERIFIED_SUCCESS');
    if (platformWrites < wantWrites) unmet.push(`it counts ${platformWrites} write(s), ${wantWrites} expected`);
    if (pauses && !pauseVerified) unmet.push('the pause is not verified (its row VERIFIED_SUCCESS, naming the plan the create named, and the plan read as off)');
    if (result.sentAsDescribed === false) unmet.push('the request that left is not the request that was previewed (sentAsDescribed is false)');
    if (anomalies === null) unmet.push('its anomalies are not a list');
    else if (anomalies.length > 0) unmet.push(`it reports ${anomalies.length} ${anomalies.length === 1 ? 'anomaly' : 'anomalies'} (${oneLine(anomalies[0], 140)}${anomalies.length > 1 ? ', …' : ''}): it could not account for something, and the next target would repeat it before anyone reads it`);
    const verified = unmet.length === 0;
    const contradicted = !verified && exitCode === 0 && result.overall === 'VERIFIED';
    let planExists = 'unknown';
    if (adId !== null) planExists = true;
    else if (platformWrites === 0) planExists = false;
    else if (createRow?.outcome === OUTCOME.FAILED) planExists = false; // the platform said no and said why: by its word no plan was made
    let planState = 'unknown';
    let planStateBasis;
    if (pauses) {
        planState = pa?.planState === 'off' || pa?.planState === 'on' ? pa.planState : 'unknown';
        planStateBasis = planState === 'off' ? 'the pause was sent and a read shows the switch off'
            : planState === 'on' ? 'the pause did not take or a read still shows the switch on'
                : 'whether the pause worked is not known';
    } else {
        planState = adId === null ? 'unknown' : 'on';
        planStateBasis = adId === null ? 'no plan id' : 'a new plan starts on, and --pause-after-create was not asked: nothing here paused it (its schedule decides whether it delivers)';
    }
    const firstUnverified = rows.find((row) => row?.outcome !== OUTCOME.VERIFIED_SUCCESS);
    const stop = result.stop !== null && typeof result.stop === 'object' ? { kind: result.stop.kind, requestSent: result.stop.requestSent === true, message: String(result.stop.message ?? '') } : null;
    const unexplained = contradicted ? `the run reads as VERIFIED (exit 0), but this batch does not count the target as a verified success: ${unmet.join('; ')}` : `the run ended ${result.overall ?? 'without a verdict'} (exit ${exitCode})`;
    const words = verified ? '' : oneLine(stop?.message ?? firstUnverified?.detail ?? pa?.reason ?? unexplained, contradicted ? 400 : 240);
    return {
        exitCode, adId, orderId, platformWrites, overall: typeof result.overall === 'string' ? result.overall : null, createOutcome: createRow?.outcome ?? null, pauseOutcome: pauseRow?.outcome ?? null,
        planExists, planState, planStateBasis, createVerified, pauseVerified, verified, contradicted, unmet, stop, words,
    };
}

/**
 * What the batch takes from one PREVIEW run of the single command: whether the run would create the plan, and if not why. A target is WOULD_CREATE only when the run was a preview that came
 * back with exit 0 and sent nothing, its create row reads PREVIEW and is not blocked, no page rule was named and — with --pause-after-create — the pause's row is a preview too.
 * (A preview cannot fail, so an exit code that is not 0 is something the batch cannot read as "would create"; a 76 / 77 / 79 ends the run, see previewStop.)
 */
export function readPreview(done, { pauses }) {
    const result = done?.result !== null && typeof done?.result === 'object' ? done.result : {};
    const exitCode = Number.isInteger(done?.exitCode) ? done.exitCode : 1;
    const rows = Array.isArray(result.items) ? result.items : [];
    const createRow = rows[0] ?? null;
    const named = Array.isArray(result.blocked) ? result.blocked.map((b) => oneLine(b, 300)) : [];
    const pauseOk = !pauses || (rows[1]?.outcome === OUTCOME.PREVIEW && rows[1]?.blocked !== true);
    const would = exitCode === 0 && result.executed === false && result.platformWrites === 0 && createRow?.outcome === OUTCOME.PREVIEW && createRow.blocked !== true && named.length === 0 && pauseOk;
    const reasons = [...(exitCode === 0 ? [] : [`the preview of the single command ended with exit ${exitCode}, not 0`]), ...named];
    const blocked = would ? [] : (reasons.length ? reasons : [oneLine(createRow?.detail || 'the preview did not read as a create that a run would send', 300)]);
    return { would, blocked, exitCode };
}

/**
 * A preview that CAME BACK (it was not thrown) with the exit code of a stop — a wall (76), a lost login (77), another login than expected (79) — ends the batch where it is, as a thrown stop
 * does: this returns the error to throw, and null for any other result. (The single command's preview throws these from its reads and does not return them; the batch does not rely on
 * that.) The words of the stop are the single command's, with long digit runs masked.
 */
export function previewStop(done) {
    const code = done?.exitCode;
    if (!Number.isInteger(code) || !URGENT_EXITS.includes(code)) return null;
    const said = typeof done?.result?.stop?.message === 'string' ? oneLine(safeText(done.result.stop.message), 300) : '';
    const words = `the preview of a target came back with exit ${code}, which stops the batch where it is${said ? `: ${said}` : ''}`;
    if (code === EXIT.RISK) return riskStop(words);
    if (code === EXIT.AUTH) return authRequired('SESSION_EXPIRED', words);
    return new DyError('IDENTITY_MISMATCH', words, { exitCode: code });
}

// ---------------------------------------------------------------------------------------------------------------------
// The block of a target

/** The fields every block has, whatever happened to it. */
function blockBase(target, status) {
    return {
        n: target.n, name: target.req.name, source: target.source, index: target.index, aweme: target.req.aweme, products: [...target.req.products], bid: target.req.bid,
        note: target.note, startsAtOnce: target.startsAtOnce, status,
    };
}

/**
 * A target that was previewed (a preview run, or the sweep before the first send of a real run). The reasons it was blocked are the page's and the platform's words: a run of six or more
 * digits in them is masked (an account or shop id the platform repeats), the target's own product ids may stay — the write base's rule (safeText), which the single command applies to the
 * detail of its rows; the batch shows these reasons in its own fields, on stderr and in the rows of a refused run, so it applies it itself.
 */
export function previewBlock(target, done, { pauses }) {
    const read = readPreview(done, { pauses });
    const blocked = read.blocked.map((words) => safeText(words, target.req.products));
    return { ...blockBase(target, read.would ? STATUS.WOULD_CREATE : STATUS.BLOCKED), blocked, exitCode: read.exitCode, result: done?.result ?? null };
}

/** A target whose preview raised an error: the error as the dispatcher would have shown it (code, message, exit code), nothing else. */
export function errorBlock(target, error, { mask = (text) => text } = {}) {
    return {
        ...blockBase(target, STATUS.PREVIEW_ERROR), blocked: [], exitCode: Number.isInteger(error?.exitCode) ? error.exitCode : 1,
        error: { code: typeof error?.code === 'string' ? error.code : null, message: oneLine(mask(String(error?.message ?? error)), 400) }, result: null,
    };
}

/** A target that a real run sent (its single run returned): VERIFIED → CREATED / CREATED_AND_PAUSED, anything else → NOT_VERIFIED. */
export function sentBlock(target, done, { pauses }) {
    const read = readExecuted(done, { pauses });
    const status = read.verified ? (pauses ? STATUS.CREATED_AND_PAUSED : STATUS.CREATED) : STATUS.NOT_VERIFIED;
    return {
        ...blockBase(target, status), exitCode: read.exitCode, overall: read.overall, adId: read.adId, orderId: read.orderId, planExists: read.planExists, planState: read.planState,
        planStateBasis: read.planStateBasis, createVerified: read.createVerified, pauseVerified: read.pauseVerified, platformWrites: read.platformWrites,
        ...(read.verified ? {} : { why: read.words }), ...(read.contradicted ? { contradicted: true } : {}), ...(read.stop ? { stop: read.stop } : {}), result: done?.result ?? null,
    };
}

/**
 * A target whose single run raised an error in a real run. `mayHaveLeft`: a write request of that run may have reached the platform (the batch asks the transports it made), in which case
 * the plan may exist and nothing is claimed beyond that.
 */
export function failedBlock(target, error, { mayHaveLeft, mask = (text) => text }) {
    return {
        ...blockBase(target, STATUS.NOT_VERIFIED), exitCode: Number.isInteger(error?.exitCode) ? error.exitCode : 1, overall: null, adId: null, orderId: null,
        planExists: mayHaveLeft ? 'unknown' : false, planState: 'unknown',
        planStateBasis: mayHaveLeft ? 'the run raised an error after a write request had been handed to the platform' : 'the run raised an error before any write request was handed over', createVerified: false,
        pauseVerified: false, platformWrites: mayHaveLeft ? 1 : 0,
        why: oneLine(mask(String(error?.message ?? error)), 300),
        error: { code: typeof error?.code === 'string' ? error.code : null, message: oneLine(mask(String(error?.message ?? error)), 400), mayHaveLeft }, result: null,
    };
}

/** A target nothing was sent for, and why. */
export function notAttemptedBlock(target, because) {
    return { ...blockBase(target, STATUS.NOT_ATTEMPTED), planExists: false, platformWrites: 0, why: because };
}

// ---------------------------------------------------------------------------------------------------------------------
// The roll-up

/**
 * The rows of the batch in the base's vocabulary: per target its create row, and its pause row when it has one, re-keyed (`target-<n>`, `target-<n>:pause`) because the single command's own
 * key for the create is the same text for every run; `batchTarget`, `name` and the plan id (when known) are added.
 *   - a preview (`executed` false) shows each target's own preview rows;
 *   - a run that sent shows each sent target's own rows; a target nothing was sent for — NOT_ATTEMPTED, a blocked target, a target whose preview raised an error — is a FAILED row with notSent,
 *     the base's own spelling of "never tried" (a PREVIEW row in an executed result would read as a preview, and its exit code as 0).
 */
export function itemsOf(blocks, { executed }) {
    const rows = [];
    for (const block of blocks) {
        const plan = isId(block.adId) ? block.adId : null;
        const add = (row, suffix) => rows.push({ ...row, targetKind: 'adId', targetId: `target-${block.n}${suffix}`, batchTarget: block.n, name: block.name, adId: plan });
        const unsent = (detail) => add({
            outcome: OUTCOME.FAILED, notSent: true, unlocated: false, blocked: block.status === STATUS.BLOCKED, currentValue: '(not created yet)', desiredValue: block.name, detail,
        }, '');
        const own = () => (Array.isArray(block.result?.items) ? block.result.items : []).forEach((row, i) => add(row, i === 0 ? '' : ':pause'));
        if (block.status === STATUS.NOT_ATTEMPTED) unsent(`NOT_ATTEMPTED: ${block.why}; nothing was sent for it`);
        else if (block.status === STATUS.PREVIEW_ERROR) unsent(`the preview of this target raised an error: ${block.error.message}; nothing was sent for it`);
        else if (block.status === STATUS.BLOCKED && executed) unsent(`blocked: ${block.blocked.join('; ')}; nothing was sent for it`);
        else if (block.status === STATUS.NOT_VERIFIED && block.result === null) {
            add({
                outcome: block.error?.mayHaveLeft ? OUTCOME.INDETERMINATE : OUTCOME.FAILED, ...(block.error?.mayHaveLeft ? {} : { notSent: true }), unlocated: false, blocked: false,
                currentValue: '(not created yet)', desiredValue: block.name,
                detail: block.error?.mayHaveLeft
                    ? `the run of this target raised an error after a write request had been handed to the platform (${block.why}); the plan may exist: look for it by its name before creating anything again`
                    : `the run of this target raised an error before anything was sent (${block.why})`,
            }, '');
        } else own();
    }
    return rows;
}

/** The batch in numbers: how many targets, how many plans were created (and read back), how many were paused (and read off), how many were not attempted, and where it stopped. */
export function batchSummaryOf(blocks, { executed }) {
    const count = (status) => blocks.filter((b) => b.status === status).length;
    const stopped = blocks.find((b) => b.status === STATUS.NOT_VERIFIED) ?? null;
    if (!executed) {
        return {
            total: blocks.length, wouldCreate: count(STATUS.WOULD_CREATE), blocked: count(STATUS.BLOCKED), errors: count(STATUS.PREVIEW_ERROR),
            executable: blocks.length > 0 && blocks.every((b) => b.status === STATUS.WOULD_CREATE),
        };
    }
    const refusedUpFront = blocks.every((b) => [STATUS.BLOCKED, STATUS.PREVIEW_ERROR, STATUS.NOT_ATTEMPTED].includes(b.status));
    return {
        total: blocks.length, created: blocks.filter((b) => b.createVerified === true).length, paused: blocks.filter((b) => b.pauseVerified === true).length,
        notAttempted: count(STATUS.NOT_ATTEMPTED), blocked: count(STATUS.BLOCKED), errors: count(STATUS.PREVIEW_ERROR), stoppedAt: stopped?.n ?? null, refusedUpFront,
        complete: blocks.length > 0 && blocks.every((b) => b.status === STATUS.CREATED || b.status === STATUS.CREATED_AND_PAUSED),
    };
}

/** The `overall` values the write base turns into exit code 0 (writeExit): a preview, a verified write, nothing to change. */
const KIND_OVERALL = Object.freeze(['PREVIEW_ONLY', 'VERIFIED', 'NO_CHANGE']);

/**
 * The roll-up of the batch's rows in the write base's vocabulary (summarize), never kinder than the stop. The rows of a target the batch does not count as a verified success (readExecuted)
 * can all read VERIFIED_SUCCESS — then the base's roll-up says VERIFIED, and its exit code 0, although the batch stopped there; and the last (or only) target has no later FAILED row to say
 * otherwise. A batch that stopped is UNCERTAIN at best, which the base turns into exit 1 and its own warning.
 */
export function rollUpOf(rows, { stopped }) {
    const rolled = summarize(rows);
    return stopped && KIND_OVERALL.includes(rolled.overall) ? { ...rolled, overall: 'UNCERTAIN' } : rolled;
}

/** The most entries the batch's list of what its targets could not account for may have (the single command bounds each run's own list the same way). */
const MAX_ANOMALIES = 50;

/**
 * What the batch's targets could not account for, each entry with its target named: the anomalies the single command's result lists (the request that left was not the one previewed, the page
 * may have sent a write twice …) and, for a target the run calls verified and the batch does not count, why — so that an `overall` that is not VERIFIED has its reason in the same list.
 */
export function anomaliesOf(blocks) {
    const all = blocks.flatMap((b) => {
        const own = Array.isArray(b.result?.anomalies) ? b.result.anomalies.map((a) => `target ${b.n}: ${oneLine(a, 600)}`) : [];
        return b.contradicted === true ? [...own, `target ${b.n}: ${b.why}`] : own;
    });
    return all.length > MAX_ANOMALIES ? [...all.slice(0, MAX_ANOMALIES), `(and ${all.length - MAX_ANOMALIES} more anomalies of the targets, not listed here: they are in each target's result)`] : all;
}

// ---------------------------------------------------------------------------------------------------------------------
// What exists, the way back, the way on

/** The plans that exist or may exist after a real run, in target order: those with a plan id, and those a write may have made without one. */
export function existsOf(blocks) {
    return blocks.filter((b) => b.planExists === true || b.planExists === 'unknown').filter((b) => b.status !== STATUS.NOT_ATTEMPTED).map((b) => ({
        n: b.n, name: b.name, adId: b.adId ?? null, exists: b.planExists, planState: b.planState ?? 'unknown', planStateBasis: b.planStateBasis ?? null,
        createVerified: b.createVerified === true, paused: b.pauseVerified === true,
        ...(b.adId ? {} : { find: `${FIND_PLAN} — the plan that carries the exact name ${JSON.stringify(oneLine(b.name, 100))}` }),
    }));
}

/**
 * The commands that undo what a batch made, for the plans that exist (nothing here runs them): pause those that are not read as off, read them, delete them. A delete CANNOT be undone; the
 * agreement files for qianchuan plan-delete carry each plan's name as its guard (`from`), at most 10 plans each (the command takes 10 at a time).
 */
export function wayBackOf(exists) {
    const withId = exists.filter((e) => isId(e.adId));
    const chunks = [];
    for (let i = 0; i < withId.length; i += 10) chunks.push({ targets: withId.slice(i, i + 10).map((e) => ({ id: e.adId, to: 'deleted', from: e.name })) });
    return {
        pause: withId.filter((e) => e.planState !== 'off').map((e) => switchOff(e.adId)),
        read: withId.map((e) => readPlan(e.adId)),
        delete: withId.map((e) => deletePlan(e.adId, e.name)),
        deleteAgreements: chunks,
        find: exists.filter((e) => !isId(e.adId)).map((e) => e.find),
        note: 'a delete cannot be undone and needs --execute; the agreements are for qianchuan plan-delete --agreement (10 plans at most each, each plan\'s name is its guard); nothing here was run',
    };
}

/**
 * How to go on after a batch that stopped: the targets nothing was sent for, written again as a plan file for this command, and what to do about the target that stopped it. The file is the
 * result's own text — nothing is written anywhere.
 */
export function goOnOf(blocks, targets) {
    const rest = blocks.filter((b) => b.status === STATUS.NOT_ATTEMPTED);
    const stopped = blocks.find((b) => b.status === STATUS.NOT_VERIFIED) ?? null;
    if (rest.length === 0 && stopped === null) return null;
    const byN = new Map(targets.map((t) => [t.n, t]));
    return {
        notAttempted: rest.map((b) => ({ n: b.n, name: b.name })),
        agreement: { targets: rest.map((b) => agreementTarget(byN.get(b.n))) },
        stoppedTarget: stopped === null ? null : {
            n: stopped.n, name: stopped.name, planExists: stopped.planExists, adId: stopped.adId ?? null,
            agreement: agreementTarget(byN.get(stopped.n)),
            advice: stopped.planExists === false
                ? 'the platform made no plan for it (by its word, or nothing left): after the cause is dealt with it may go back into a plan file as it is'
                : 'a plan of this target exists or may exist: read it (the commands in wayBack) and do NOT create it again before looking; once it is dealt with the target may go back into a plan file',
        },
        // (the rules this sentence states are create-batch-plan.mjs planTargets': a compact-form flag without --products-each is a usage error, and --products-each beside --agreement expands its
        // targets beside the file's, where a name or a product that is in both is a usage error too; the plan file written again holds the values of each target)
        how: 'save goOn.agreement as a plan file and run this command again with --agreement <that file> and the options that are not about the targets (--execute, --pause-after-create, --wait-between, --aavid, '
            + 'the --expect-* checks …); NOT with --products-each, --name-template or the value flags of the compact form (--aweme --bid --budget --roi --start --end --qcpx --aigc): the file holds the values of '
            + 'each target, those flags are a usage error without --products-each, and with it the products would be expanded again beside the file\'s targets (a product or a name that is in both is a usage error); '
            + 'never the original targets again (the first plan file, or --products-each): the names of the plans that exist are taken',
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The words on stderr

/** "1 (name), 3 (name)" — a list of targets for a line. */
const targetList = (list) => list.map((t) => `${t.n} ${JSON.stringify(oneLine(t.name, 50))}`).join(', ');

/**
 * The line an interrupt prints while a batch is running: where it stopped, what the batch has made so far (ids and states), what it did not attempt, that nothing is retried or cleaned up, and
 * the commands. One line (its only line break the last character); only fixed words, the caller's own names, plan ids and commands — no request, header, cookie, token or page text.
 *   phase  'between' (a target is done, the next has not started) · 'preparing' (the target is being read: nothing sent for it) · 'in-flight' (a write request of the target was handed to the platform)
 * @param {{ phase: string, n: number, total: number, name: string|null, made: {n:number,name:string,adId:string|null,planState:string}[], notAttempted: {n:number,name:string}[] }} state
 */
export function interruptLine({ phase, n, total, name, made, notAttempted }) {
    const where = phase === 'between' ? `stopped between targets (target ${n} of ${total} is done; the next has not started)`
        : phase === 'preparing' ? `stopped while target ${n} of ${total} (${JSON.stringify(oneLine(name, 60))}) was being read: nothing had been sent for it`
            : `stopped while target ${n} of ${total} (${JSON.stringify(oneLine(name, 60))}) was in flight: a write request of it (the create, or its pause) was handed to the platform, so its plan MAY EXIST and be ON`;
    const madeText = made.length === 0 ? 'none' : made.map((m) => `${m.n} ${m.adId ? `plan ${m.adId}` : 'a plan without an id'} (${JSON.stringify(oneLine(m.name, 50))}) ${m.planState === 'off' ? 'off' : m.planState === 'on' ? 'ON' : 'state unknown'}`).join(', ');
    const restText = notAttempted.length === 0 ? 'none' : targetList(notAttempted);
    // (what the lines above say is not promised: the write base's window closes with the create's answer, --pause-after-create's exists only when asked for, and the id of a plan whose create
    // was answered and is being read back is in the single command's memory — the batch has no way to print it)
    const inFlight = phase === 'in-flight'
        ? ` There may be no line above this one: the write base prints its line only while a write request is on its way, --pause-after-create prints its own only when that option was asked for, and the id of a plan whose create has already been answered (it is being read back) is held by the single command, not by the batch; find target ${n}'s plan by its exact name (${FIND_PLAN}) BEFORE creating anything again — a 千川 list can show a write only after more than ten seconds, so if the name is not there yet, look again a few seconds later and do not create it again.` : '';
    return `[INTERRUPTED] plan-create-batch: ${where}.${inFlight} Made by this batch before that (${made.length}): ${madeText}. Not attempted, nothing sent for them (${notAttempted.length}): ${restText}. `
        + 'This tool made no retry and cleans nothing up: every plan listed exists until you pause or delete it ('
        + 'qianchuan plan-switch --id <adId> --to off pauses; qianchuan plan-delete --id <adId> --from "<its name>" --execute deletes, and a delete cannot be undone). '
        + 'Do NOT run the same plan file again: the names of the plans that exist are taken; to go on, run only the targets that were not attempted.\n';
}

/** A sentence ends with a full stop. */
const sentence = (text) => (/[.!?。！？…]\s*$/.test(text) ? text.trimEnd() : `${text.trimEnd()}.`);

/** The loud line of a batch that stopped at a target (a real run). `blocks` is the whole batch. */
export function stoppedLine(blocks, summary) {
    const stopped = blocks.find((b) => b.status === STATUS.NOT_VERIFIED);
    const made = blocks.filter((b) => b.createVerified === true);
    const rest = blocks.filter((b) => b.status === STATUS.NOT_ATTEMPTED);
    const paused = summary.paused > 0 ? ` (${summary.paused} read as paused)` : '';
    const planWords = stopped === undefined ? ''
        : stopped.planExists === true ? ` ITS PLAN EXISTS${stopped.adId ? ` (${stopped.adId})` : ''}.`
            : stopped.planExists === 'unknown' ? ' ITS PLAN MAY EXIST — find it by its exact name before creating anything again.'
                : ' The platform made no plan for it.';
    const where = stopped === undefined ? '' : `Stopped at target ${stopped.n} of ${blocks.length} (${JSON.stringify(oneLine(stopped.name, 60))}): ${sentence(stopped.why || 'it is not a verified success')}${planWords} `;
    return `[BATCH_STOPPED] ${where}Created and read back: ${made.length}${paused}. Not attempted, nothing sent for them (${rest.length})${rest.length ? `: ${targetList(rest)}` : ''}. `
        + 'Nothing was retried or cleaned up; the result\'s exists, wayBack and goOn say what is there and the commands.';
}

/** The loud line of a real run that was refused before it sent anything (a blocked target, an error in a preview, the quota). */
export function refusedLine(blocks, quota) {
    const bad = blocks.filter((b) => b.status === STATUS.BLOCKED || b.status === STATUS.PREVIEW_ERROR);
    const reasons = bad.slice(0, 3).map((b) => `target ${b.n} (${JSON.stringify(oneLine(b.name, 40))}): ${oneLine(b.status === STATUS.PREVIEW_ERROR ? b.error.message : b.blocked[0], 120)}`);
    const quotaText = quota?.blocks === true ? ` The quota refuses the batch: ${oneLine(quota.note, 200)}` : '';
    return `[BATCH_REFUSED] nothing was sent: ${bad.length ? `${bad.length} target(s) cannot be created as they stand — ${reasons.join('; ')}${bad.length > 3 ? `; and ${bad.length - 3} more` : ''}.` : 'the batch cannot be created as it stands.'}${quotaText} `
        + 'A batch is not started when it is already known that one of its targets would be refused; fix the targets (the result names every reason) and run it again.';
}
