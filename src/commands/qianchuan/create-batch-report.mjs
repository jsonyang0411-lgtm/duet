// What `qianchuan plan-create-batch` says about a batch: the block of each target, the rows of the roll-up, what exists, the way back, the way on, the interrupt line, the lines on stderr.
// Not a command: it exports no `run`. PURE — no transport, no clock, no file: every function takes what the command saw and returns words and data, so that each can be tested alone.
//
// WHAT THE BATCH TAKES FROM A TARGET. The batch runs `qianchuan plan-create-uni-product` once per target and keeps its WHOLE result as the target's block. It reads four things in it and
// believes nothing else: the exit code, `overall` (VERIFIED only when every row is VERIFIED_SUCCESS — with --pause-after-create the create's row AND the pause's row), the ids and rows the
// result names (`created.adId`, `items`, `pauseAfterCreate`), and what the run says it could not account for (`sentAsDescribed`, `anomalies`) — and, beside an id, `wayBack` null, which is how
// plan-create-overall-product says that the plan the answer named is not the plan it made (readExecuted: namedAnother). A target is VERIFIED when all of these hold
// together (readExecuted): exit 0, an executed run, overall VERIFIED, a plan id, the create's row VERIFIED_SUCCESS, the writes the run was asked for, — with --pause-after-create — the pause's
// row VERIFIED_SUCCESS with THAT plan (the one the create named) read as off, the request that left is the one that was previewed (`sentAsDescribed` is not false) and the run lists no anomaly.
// Anything less stops the batch. (The single command exits 0 for a verified run that lists an anomaly and leaves the anomaly to the reader of stderr; between two targets of a batch there is no
// reader, and the next target would repeat what the anomaly is about.) The batch's verdict never reads kinder than its stop: see rollUpOf.
//
// TWO SCENES. The same functions serve the batch of 全域 · 推商品 plans and the batch of 商品乘方 plans (`--scene overall`). What reads the single command's result is the same (a result of
// plan-create-overall-product has the same rows, `created`, `pauseAfterCreate`, `sentAsDescribed` and `anomalies`). What differs is a few words and one entry: what a block shows of its target (the
// target carries it: `target.subject` is the 乘方 target's pairs, products and bid type; a target without one is a 全域 target and shows its 抖音号, products and bid type), the command that finds a
// plan, the plan file entry of a target and the way to go on — UNI_WORDS and OVERALL_WORDS below, the 全域 ones being the default of every function that takes them.
//
// THE STATUSES of a target:
//   preview / before the first send   WOULD_CREATE · BLOCKED (a page rule or the quota says no; the reasons are in `blocked`) · PREVIEW_ERROR (its preview raised an error)
//   a run that sent                   CREATED (verified, no pause asked) · CREATED_AND_PAUSED (verified create and verified pause) · NOT_VERIFIED (it was sent and is not a verified success: the batch
//                                     stopped here; the plan exists, may exist or does not — `planExists` says which) · NOT_ATTEMPTED (nothing was sent for it: the batch stopped before its turn)
// SKIPPED (a run with --skip-unpreviewable): the target's preview did not pass (it was BLOCKED or raised an error) and the run went on without it — nothing was sent for it; its block keeps the preview's reasons.
// NOT_ATTEMPTED is a status of the batch, not an outcome of the write base (which has none for "never tried"): its row in `items` is the base's own spelling of that — FAILED with notSent.

import { DyError, EXIT, authRequired, riskStop } from '../../errors.mjs';
import { OUTCOME, summarize } from '../../outcome.mjs';
import { safeText } from '../../write-plan.mjs';
import { agreementTarget } from './create-batch-plan.mjs';
import { overallAgreementTarget } from './create-batch-overall-plan.mjs';

export const STATUS = Object.freeze({
    WOULD_CREATE: 'WOULD_CREATE', BLOCKED: 'BLOCKED', PREVIEW_ERROR: 'PREVIEW_ERROR',
    CREATED: 'CREATED', CREATED_AND_PAUSED: 'CREATED_AND_PAUSED', NOT_VERIFIED: 'NOT_VERIFIED', NOT_ATTEMPTED: 'NOT_ATTEMPTED', SKIPPED: 'SKIPPED',
});

/** The exit codes that stop a batch at once: a wall (76), a lost login (77), another login than the one expected (79). */
export const URGENT_EXITS = Object.freeze([76, 79, 77]);

/** A text for ONE line of a terminal: control and format characters become a space, the ends are trimmed, long text is cut. */
export const oneLine = (value, max = 160) => {
    const flat = String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
    const chars = [...flat];
    return chars.length > max ? `${chars.slice(0, max).join('')}…` : flat;
};

/**
 * oneLine, but a cut never falls inside a number: an id is a run of digits, and an id cut short names another plan (or none). A cut that would fall inside a run of digits moves on to its end (at most
 * 40 characters on: a longer run is not an id and is cut as oneLine cuts it). Text that has no digit at the cut is cut exactly as oneLine cuts it.
 */
const oneLineWhole = (value, max = 160) => {
    const flat = String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
    const chars = [...flat];
    if (chars.length <= max) return flat;
    let end = max;
    while (end < chars.length && end - max < 40 && /\d/.test(chars[end - 1]) && /\d/.test(chars[end])) end += 1;
    return end >= chars.length ? flat : `${chars.slice(0, end).join('')}…`;
};

const isId = (v) => typeof v === 'string' && /^[1-9]\d*$/.test(v);

/** The commands that find, read, pause and delete a plan. */
export const FIND_PLAN = 'qianchuan uni-campaigns --view product';
/**
 * The command that finds the plan a 乘方 create may have made: in the 乘方 table, and in none of the four 全域 views — but the single command's own lookup by name looks in the 乘方 table and then in
 * the 全域 商品自选 view (a platform that made a 全域 plan from this body is found too), so the command that lists both tables is the one to name.
 */
const FIND_PLAN_OVERALL = 'qianchuan uni-campaigns --scene all --view product';
export const switchOff = (adId) => `qianchuan plan-switch --id ${adId} --to off`;
export const switchOn = (adId) => `qianchuan plan-switch --id ${adId} --to on`;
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
 *            contradicted: boolean, unmet: string[], stop: object|null, words: string, namedAnother: string|null, pausedAnotherPlan: { adId: string, switchOn: string }|null }}
 */
export function readExecuted(done, { pauses }) {
    const result = done?.result !== null && typeof done?.result === 'object' ? done.result : {};
    const exitCode = Number.isInteger(done?.exitCode) ? done.exitCode : 1;
    const rows = Array.isArray(result.items) ? result.items : [];
    const createRow = rows[0] ?? null;
    const pauseRow = pauses ? (rows[1] ?? null) : null;
    const named = isId(result.created?.adId) ? result.created.adId : null;
    const pa = result.pauseAfterCreate !== null && typeof result.pauseAfterCreate === 'object' ? result.pauseAfterCreate : null;
    // plan-create-overall-product prints no way back (`wayBack` null) for a plan the create's answer named when a read shows that plan is called something else than the name the run sent: the id is then an
    // existing plan's, or the plan this run made stored differently — the command cannot tell which, and says no command for it. And with --pause-after-create it has ALREADY paused that plan (the pause is
    // sent for the id the answer names, before anything can tell): its pauseAfterCreate.status is PAUSED_OTHER_PLAN, with the plan (pausedOtherPlan.planId; planId) it went to. The batch does not call the
    // named plan the target's plan either: no id, the plan MAY exist (to be found by its name), no pause or delete for the other plan — and the plan that WAS paused is named, with the command that switches
    // it on again. (The 全域 command always prints a way back for an id its answer named and has no such status: this is inert for it.)
    const pausedOtherStatus = pa !== null && pa.status === 'PAUSED_OTHER_PLAN';
    const pausedOtherId = pausedOtherStatus ? ([pa.pausedOtherPlan?.planId, pa.planId].find(isId) ?? null) : null;
    const pausedAnotherPlan = pausedOtherId === null ? null : { adId: pausedOtherId, switchOn: switchOn(pausedOtherId) };
    const namedAnother = named !== null && (result.wayBack === null || pausedOtherStatus) ? named : null;
    const adId = namedAnother === null ? named : null;
    const orderId = isId(result.created?.orderId) ? result.created.orderId : null;
    const platformWrites = Number.isInteger(result.platformWrites) && result.platformWrites >= 0 ? result.platformWrites : 0;
    const createVerified = createRow?.outcome === OUTCOME.VERIFIED_SUCCESS;
    const pauseVerified = pauses && pauseRow?.outcome === OUTCOME.VERIFIED_SUCCESS && pa?.planState === 'off' && pa?.ok === true && adId !== null && pa?.planId === adId;
    // what the run says it could not account for: absent (the single command lists nothing when there is nothing) or an empty list is clean; a list with entries, or anything that is not a list, is not
    const anomalies = result.anomalies === undefined ? [] : (Array.isArray(result.anomalies) ? result.anomalies : null);
    const wantWrites = pauses ? 2 : 1;
    const unmet = [];
    if (exitCode !== 0) unmet.push(`the run exited ${exitCode}`);
    if (result.executed !== true) unmet.push('it was not an executed run');
    if (result.overall !== 'VERIFIED') unmet.push(`its overall is ${result.overall ?? 'missing'}, not VERIFIED`);
    if (adId === null) unmet.push(namedAnother === null ? 'it names no plan id' : `the plan the create's answer named (${namedAnother}) is not the plan this run made: the single command prints no way back for it`);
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
    if (pausedAnotherPlan !== null) {
        planStateBasis = `the pause went to plan ${pausedAnotherPlan.adId}, which is not this target's plan; this target's own plan, if the platform made one, was NOT paused and may be ON`;
    } else if (namedAnother !== null) {
        planStateBasis = `the plan the create's answer named (${namedAnother}) is not known to be this target's plan, so whether this target's own plan exists, and whether it is ON, is not known`;
    } else if (pauses) {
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
    const words = verified ? '' : oneLineWhole(stop?.message ?? firstUnverified?.detail ?? pa?.reason ?? unexplained, contradicted ? 400 : 240);
    return {
        exitCode, adId, orderId, platformWrites, overall: typeof result.overall === 'string' ? result.overall : null, createOutcome: createRow?.outcome ?? null, pauseOutcome: pauseRow?.outcome ?? null,
        planExists, planState, planStateBasis, createVerified, pauseVerified, verified, contradicted, unmet, stop, words, namedAnother, pausedAnotherPlan,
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

/**
 * What a block shows of its target's subject: a 全域 target's 抖音号, products and bid type; a 乘方 target's pairs, products and bid type (the planner of that scene gave it a `subject`).
 * (The 抖音号 of a 乘方 target is inside its pairs: a plan may hold several.)
 */
const subjectOf = (target) => (target.subject === undefined
    ? { aweme: target.req.aweme, products: [...target.req.products], bid: target.req.bid }
    : { pairs: target.subject.pairs.map((pair) => ({ ...pair })), products: [...target.subject.products], bid: target.subject.bid });

/** The fields every block has, whatever happened to it. */
function blockBase(target, status) {
    return {
        n: target.n, name: target.req.name, source: target.source, index: target.index, ...subjectOf(target),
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
    const blocked = read.blocked.map((words) => safeText(words, subjectOf(target).products));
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
        ...(read.verified ? {} : { why: read.words }), ...(read.contradicted ? { contradicted: true } : {}), ...(read.stop ? { stop: read.stop } : {}),
        ...(read.namedAnother === null ? {} : { answerNamedAnotherPlan: read.namedAnother }), ...(read.pausedAnotherPlan === null ? {} : { pausedAnotherPlan: read.pausedAnotherPlan }), result: done?.result ?? null,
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
        why: oneLineWhole(mask(String(error?.message ?? error)), 300),
        error: { code: typeof error?.code === 'string' ? error.code : null, message: oneLine(mask(String(error?.message ?? error)), 400), mayHaveLeft }, result: null,
    };
}

/** A target nothing was sent for, and why. */
export function notAttemptedBlock(target, because) {
    return { ...blockBase(target, STATUS.NOT_ATTEMPTED), planExists: false, platformWrites: 0, why: because };
}

/**
 * A target of a run with --skip-unpreviewable whose preview did not pass: the block of that preview (BLOCKED, or PREVIEW_ERROR with the error) kept as it is — its reasons, its error, its result —
 * with the status SKIPPED, what it was before in `wasStatus`, and the sentence that says it was left out on purpose. Nothing is sent for it.
 */
export function skippedBlock(block) {
    const why = block.status === STATUS.PREVIEW_ERROR ? `its preview raised an error: ${block.error?.message ?? 'unknown'}` : `its preview says it would be refused: ${(block.blocked ?? []).join('; ') || 'no reason given'}`;
    return { ...block, status: STATUS.SKIPPED, wasStatus: block.status, planExists: false, platformWrites: 0, why: oneLineWhole(`skipped (--skip-unpreviewable): ${why}`, 500) };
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
        // the pause row of a target whose --pause-after-create went to ANOTHER plan is the single command's own row (VERIFIED_SUCCESS: that plan was paused and read off), kept — but it is not this target's
        // pause: it is keyed apart, carries the plan it was about, and says so in its detail
        const other = (row) => rows.push({
            ...row, targetKind: 'adId', targetId: `target-${block.n}:pause-of-another-plan`, batchTarget: block.n, name: block.name, adId: null, pausedPlanId: block.pausedAnotherPlan.adId,
            detail: `THIS IS THE PAUSE OF PLAN ${block.pausedAnotherPlan.adId}, WHICH IS NOT THIS TARGET'S PLAN (the create's answer named it and a read shows it under another name); this target's own plan was NOT paused. ${row.detail ?? ''}`.trimEnd(),
        });
        const own = () => (Array.isArray(block.result?.items) ? block.result.items : []).forEach((row, i) => (i === 1 && block.pausedAnotherPlan !== undefined ? other(row) : add(row, i === 0 ? '' : ':pause')));
        if (block.status === STATUS.NOT_ATTEMPTED) unsent(`NOT_ATTEMPTED: ${block.why}; nothing was sent for it`);
        else if (block.status === STATUS.SKIPPED) unsent(`${block.why}; nothing was sent for it`);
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
export function batchSummaryOf(blocks, { executed, skipping = false, listingCheck = null }) {
    const count = (status) => blocks.filter((b) => b.status === status).length;
    const stopped = blocks.find((b) => b.status === STATUS.NOT_VERIFIED) ?? null;
    if (!executed) {
        return {
            total: blocks.length, wouldCreate: count(STATUS.WOULD_CREATE), blocked: count(STATUS.BLOCKED), errors: count(STATUS.PREVIEW_ERROR),
            executable: blocks.length > 0 && blocks.every((b) => b.status === STATUS.WOULD_CREATE),
        };
    }
    const refusedUpFront = blocks.every((b) => [STATUS.BLOCKED, STATUS.PREVIEW_ERROR, STATUS.NOT_ATTEMPTED, STATUS.SKIPPED].includes(b.status));
    return {
        total: blocks.length, created: blocks.filter((b) => b.createVerified === true).length, paused: blocks.filter((b) => b.pauseVerified === true).length,
        notAttempted: count(STATUS.NOT_ATTEMPTED), ...(skipping ? { skipped: count(STATUS.SKIPPED) } : {}), blocked: count(STATUS.BLOCKED), errors: count(STATUS.PREVIEW_ERROR), stoppedAt: stopped?.n ?? null, refusedUpFront,
        // (`listingCheck`: the batch's one comparison of the plan listings — plan-create-batch --compare-listings per-batch — when there is one: the batch is not complete while it is not verified)
        complete: blocks.length > 0 && blocks.every((b) => b.status === STATUS.CREATED || b.status === STATUS.CREATED_AND_PAUSED) && (listingCheck === null || listingCheck.verified === true),
        ...(listingCheck === null ? {} : { listingCheck: listingCheck.verified === true ? 'VERIFIED' : listingCheck.made === false ? 'NOT_MADE' : 'NOT_VERIFIED' }),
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
 * The anomaly of a target whose --pause-after-create paused ANOTHER plan: which plan, that it is not the target's, and the exact command that switches it on again — only for a plan that was on
 * before this run, which the batch cannot know. (The single command says the same on stderr, [PAUSED_OTHER_PLAN]; this is the same in the result.)
 */
const pausedAnotherAnomaly = (b) => `target ${b.n}: --pause-after-create paused plan ${b.pausedAnotherPlan.adId}, which is NOT this target's plan (the create's answer named it, and a read shows it under another name); `
    + `this target's own plan, if the platform made one, was not paused and may be ON. If plan ${b.pausedAnotherPlan.adId} was on before this run, switch it on again: ${b.pausedAnotherPlan.switchOn}`;

/** The most plans of one kind an anomaly names (the single command's own alarm names ten, too); the rest are counted. */
const MAX_NAMED_PLANS = 10;
const namedPlans = (ids) => (ids.length > MAX_NAMED_PLANS ? `${ids.slice(0, MAX_NAMED_PLANS).join(', ')} and ${ids.length - MAX_NAMED_PLANS} more` : ids.join(', '));

/**
 * The anomaly of a target whose create deleted or changed OTHER plans of the account — what plan-create-overall-product finds by comparing the six plan listings from just before the send with those
 * after the create (readBack.otherPlans): the ids of the plans that are no longer listed and of the plans that changed (with the fields that moved), and the plans that cannot be confirmed either way.
 * The single command says it on stderr ([OTHER_PLANS_CHANGED]); the batch's own result names the plans too. A comparison that was not made, or that found nothing, adds nothing.
 */
function otherPlansAnomalies(b) {
    const o = b.result?.readBack?.otherPlans;
    if (o === null || typeof o !== 'object' || o.compared !== true) return [];
    const idsOf = (list) => (Array.isArray(list) ? list.map((x) => x?.id).filter(isId) : []);
    const missing = idsOf(o.missing);
    const changed = Array.isArray(o.changed) ? o.changed.filter((c) => isId(c?.id)) : [];
    const unconfirmed = idsOf(o.unconfirmed);
    if (missing.length === 0 && changed.length === 0) return [];
    const parts = [];
    if (missing.length > 0) parts.push(`no longer listed: ${namedPlans(missing)}`);
    if (changed.length > 0) {
        const named = changed.map((c) => `${c.id}${Array.isArray(c.fields) && c.fields.length > 0 ? ` (${c.fields.slice(0, 6).map((f) => oneLine(f, 30)).join(', ')})` : ''}`);
        parts.push(`changed: ${namedPlans(named)}`);
    }
    if (unconfirmed.length > 0) parts.push(`not confirmed either way (not among the rows of a listing that did not end): ${namedPlans(unconfirmed)}`);
    return [`target ${b.n}: the create deleted or changed OTHER plans of the account (the single command compared the six plan listings before and after): ${parts.join('; ')}. `
        + 'The platform may have deleted or paused plans that exclude the new one, or someone changed them meanwhile; this tool cannot undo it. Read each with qianchuan campaign-detail --id <id> and qianchuan uni-campaigns --scene all before doing anything.'];
}

/**
 * What the batch's targets could not account for, each entry with its target named: the anomalies the single command's result lists (the request that left was not the one previewed, the page
 * may have sent a write twice …) and, for a target the run calls verified and the batch does not count, why — so that an `overall` that is not VERIFIED has its reason in the same list.
 */
export function anomaliesOf(blocks) {
    const all = blocks.flatMap((b) => {
        const own = Array.isArray(b.result?.anomalies) ? b.result.anomalies.map((a) => `target ${b.n}: ${oneLine(a, 600)}`) : [];
        return [
            ...own,
            ...(b.contradicted === true ? [`target ${b.n}: ${b.why}`] : []),
            ...(b.pausedAnotherPlan === undefined ? [] : [pausedAnotherAnomaly(b)]),
            ...otherPlansAnomalies(b),
        ];
    });
    return all.length > MAX_ANOMALIES ? [...all.slice(0, MAX_ANOMALIES), `(and ${all.length - MAX_ANOMALIES} more anomalies of the targets, not listed here: they are in each target's result)`] : all;
}

// ---------------------------------------------------------------------------------------------------------------------
// What exists, the way back, the way on

/**
 * What is said beside the find-by-name of a target whose create's answer named an id that the batch does not record as the target's plan: where that id may lead, and the read that finds out
 * (a read changes nothing). The plan may be somebody else's, or this target's own stored under another name — in which case the name the run sent finds nothing.
 */
const namedPlanWords = (id) => ` The id the create's answer named (${id}) is NOT recorded as this target's plan: it may be somebody else's plan, or this target's plan stored under another name; reading it changes nothing: ${readPlan(id)}.`;

/** The plans that exist or may exist after a real run, in target order: those with a plan id, and those a write may have made without one (`findPlan`: the command that lists the plans of the scene). */
export function existsOf(blocks, { findPlan = FIND_PLAN, findMore = '' } = {}) {
    return blocks.filter((b) => b.planExists === true || b.planExists === 'unknown' || b.pausedAnotherPlan !== undefined).filter((b) => b.status !== STATUS.NOT_ATTEMPTED).map((b) => ({
        n: b.n, name: b.name, adId: b.adId ?? null, exists: b.planExists, planState: b.planState ?? 'unknown', planStateBasis: b.planStateBasis ?? null,
        createVerified: b.createVerified === true, paused: b.pauseVerified === true,
        ...(b.adId ? {} : { find: `${findPlan} — the plan that carries the exact name ${JSON.stringify(oneLine(b.name, 100))}${findMore}${b.answerNamedAnotherPlan === undefined ? '' : namedPlanWords(b.answerNamedAnotherPlan)}` }),
        ...(b.answerNamedAnotherPlan === undefined ? {} : { answerNamedAnotherPlan: b.answerNamedAnotherPlan }),
        ...(b.pausedAnotherPlan === undefined ? {} : { pausedAnotherPlan: { ...b.pausedAnotherPlan } }),
    }));
}

/**
 * The commands that undo what a batch made, for the plans that exist (nothing here runs them): pause those that are not read as off, read them, delete them. A delete CANNOT be undone; the
 * agreement files for qianchuan plan-delete carry each plan's name as its guard (`from`), at most 10 plans each (the command takes 10 at a time).
 */
export function wayBackOf(exists) {
    const withId = exists.filter((e) => isId(e.adId));
    const pausedOthers = exists.filter((e) => e.pausedAnotherPlan !== undefined);
    const chunks = [];
    for (let i = 0; i < withId.length; i += 10) chunks.push({ targets: withId.slice(i, i + 10).map((e) => ({ id: e.adId, to: 'deleted', from: e.name })) });
    return {
        pause: withId.filter((e) => e.planState !== 'off').map((e) => switchOff(e.adId)),
        // (the id a create's answer named that is not recorded as the target's plan is a read too: reading changes nothing, and it may be this target's plan under another name)
        read: exists.flatMap((e) => (isId(e.adId) ? [readPlan(e.adId)] : isId(e.answerNamedAnotherPlan) ? [readPlan(e.answerNamedAnotherPlan)] : [])),
        delete: withId.map((e) => deletePlan(e.adId, e.name)),
        deleteAgreements: chunks,
        find: exists.filter((e) => !isId(e.adId)).map((e) => e.find),
        // a plan a target's --pause-after-create paused although it is not that target's plan: the command that switches it on again, and what it is for
        ...(pausedOthers.length === 0 ? {} : {
            switchOn: pausedOthers.map((e) => e.pausedAnotherPlan.switchOn),
            switchOnNote: 'plan-switch --to on switches a plan on: use it only for a plan that was on before this run (this tool cannot know); the --pause-after-create of the target(s) named here went to a plan that is not theirs; nothing here was run',
        }),
        note: 'a delete cannot be undone and needs --execute; the agreements are for qianchuan plan-delete --agreement (10 plans at most each, each plan\'s name is its guard); nothing here was run',
    };
}

/**
 * The words of the result's goOn.how: the plan file written again goes back into this command with the options that are not about the targets — for a batch of 商品乘方 plans with
 * `--scene overall` among them, because the same file read as a 全域 plan file is a file of unknown keys.
 */
function goOnHowOf({ overall }) {
    return `save goOn.agreement as a plan file and run this command again with ${overall ? '--scene overall --agreement' : '--agreement'} <that file> and the options that are not about the targets (--execute, --pause-after-create, --wait-between, --aavid, `
        + 'the --expect-* checks …); NOT with --products-each, --name-template or the value flags of the compact form (--aweme --bid --budget --roi --start --end --qcpx --aigc): the file holds the values of '
        + 'each target, those flags are a usage error without --products-each, and with it the products would be expanded again beside the file\'s targets '
        + `(a ${overall ? 'pair' : 'product'} or a name that is in both is a usage error); `
        + 'never the original targets again (the first plan file, or --products-each): the names of the plans that exist are taken';
}

/**
 * The words and the plan file entry that are the scene's: the command that finds a plan, a target written again as a plan file (a target's `raw` and `note` in the plan file's keys), and the
 * way to go on. The batch of 全域 · 推商品 plans is the default of every function that takes them.
 */
export const UNI_WORDS = Object.freeze({
    findPlan: FIND_PLAN, agreementTarget, goOnHow: goOnHowOf({ overall: false }),
    findMore: '', adviceMore: '', stoppedUnknown: ' ITS PLAN MAY EXIST — find it by its exact name before creating anything again.',
    // what the interrupt line and the stop line say of retries: the 全域 batch asks nothing again (--read-retries is 0 unless given), so it says "no retry"
    interruptRetry: 'This tool made no retry and cleans nothing up', stoppedRetry: 'Nothing was retried or cleaned up',
});
// What a batch of 乘方 plans adds for a plan that may exist and has no id: a new 乘方 plan is created ON (the form has no paused option), so it MAY BE ON and spending — and the way to stop it once found.
const MAY_BE_ON = 'a new plan is created ON, and nothing is known to have paused it): once found, pause it with qianchuan plan-switch --id <its id> --to off';
export const OVERALL_WORDS = Object.freeze({
    findPlan: FIND_PLAN_OVERALL, agreementTarget: overallAgreementTarget, goOnHow: goOnHowOf({ overall: true }),
    findMore: `. It MAY BE ON and spending (${MAY_BE_ON}. The lists lag: look again after a minute before concluding there is none.`,
    adviceMore: `It may be ON (${MAY_BE_ON}`,
    stoppedUnknown: ' ITS PLAN MAY EXIST AND BE ON — find it by its exact name before creating anything again, and pause it once found (qianchuan plan-switch --id <its id> --to off).',
    // the 乘方 batch asks a READ again by default (--read-retries 2: batch.readRetries says how often): what is never repeated is a WRITE
    interruptRetry: 'This tool sent no write twice (a read may have been asked again: see batch.readRetries) and cleans nothing up',
    stoppedRetry: 'No write was repeated (a read may have been asked again: see batch.readRetries) and nothing was cleaned up',
});

/**
 * How to go on after a batch that stopped: the targets nothing was sent for, written again as a plan file for this command, and what to do about the target that stopped it. The file is the
 * result's own text — nothing is written anywhere.
 */
export function goOnOf(blocks, targets, { agreementTarget: toPlanFile = UNI_WORDS.agreementTarget, goOnHow = UNI_WORDS.goOnHow, adviceMore = UNI_WORDS.adviceMore } = {}) {
    const rest = blocks.filter((b) => b.status === STATUS.NOT_ATTEMPTED);
    const skipped = blocks.filter((b) => b.status === STATUS.SKIPPED);
    const stopped = blocks.find((b) => b.status === STATUS.NOT_VERIFIED) ?? null;
    if (rest.length === 0 && stopped === null && skipped.length === 0) return null;
    const byN = new Map(targets.map((t) => [t.n, t]));
    return {
        notAttempted: rest.map((b) => ({ n: b.n, name: b.name })),
        agreement: { targets: rest.map((b) => toPlanFile(byN.get(b.n))) },
        // the targets a run with --skip-unpreviewable left out: what each preview said, and the plan file to run again once it is dealt with (their preview again first: the reason may have been a stumble that has passed)
        ...(skipped.length === 0 ? {} : {
            skipped: skipped.map((b) => ({ n: b.n, name: b.name, wasStatus: b.wasStatus, why: b.why })),
            skippedAgreement: { targets: skipped.map((b) => toPlanFile(byN.get(b.n))) },
        }),
        stoppedTarget: stopped === null ? null : {
            n: stopped.n, name: stopped.name, planExists: stopped.planExists, adId: stopped.adId ?? null,
            agreement: toPlanFile(byN.get(stopped.n)),
            advice: (stopped.planExists === false
                ? 'the platform made no plan for it (by its word, or nothing left): after the cause is dealt with it may go back into a plan file as it is'
                : 'a plan of this target exists or may exist: read it (the commands in wayBack) and do NOT create it again before looking; once it is dealt with the target may go back into a plan file')
                + (stopped.planExists === 'unknown' && adviceMore !== '' ? `. ${adviceMore}` : '')
                + (stopped.pausedAnotherPlan === undefined ? '' : `. Its --pause-after-create paused plan ${stopped.pausedAnotherPlan.adId}, which is not its plan: switch plan ${stopped.pausedAnotherPlan.adId} on again if it was on before this run (${stopped.pausedAnotherPlan.switchOn}).`),
        },
        // (the rules this sentence states are create-batch-plan.mjs planTargets' — and create-batch-overall-plan.mjs planOverallTargets', which has a pair where this has a product: a compact-form flag
        // without --products-each is a usage error, and --products-each beside --agreement expands its targets beside the file's, where a name or a product (a pair) that is in both is a usage error
        // too; the plan file written again holds the values of each target)
        how: goOnHow + (skipped.length === 0 ? '' : '; the targets a run with --skip-unpreviewable left out are in goOn.skippedAgreement (and goOn.agreement holds the targets that were not attempted, none after a run that attempted every other target): run the file you need, not both'),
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
 * @param {{ phase: string, n: number, total: number, name: string|null, made: {n:number,name:string,adId:string|null,planState:string}[], notAttempted: {n:number,name:string}[], findPlan?: string }} state
 */
export function interruptLine({ phase, n, total, name, made, notAttempted, findPlan = FIND_PLAN, retryWords = UNI_WORDS.interruptRetry }) {
    const where = phase === 'between' ? `stopped between targets (target ${n} of ${total} is done; the next has not started)`
        : phase === 'listings' ? `stopped while the plan listings were being read for the batch's one comparison (the batch's creates are over, nothing more is being sent): the comparison with the plans listed before the first send was NOT made`
        : phase === 'preparing' ? `stopped while target ${n} of ${total} (${JSON.stringify(oneLine(name, 60))}) was being read: nothing had been sent for it`
            : `stopped while target ${n} of ${total} (${JSON.stringify(oneLine(name, 60))}) was in flight: a write request of it (the create, or its pause) was handed to the platform, so its plan MAY EXIST and be ON`;
    const madeText = made.length === 0 ? 'none' : made.map((m) => `${m.n} ${m.adId ? `plan ${m.adId}` : 'a plan without an id'} (${JSON.stringify(oneLine(m.name, 50))}) ${m.planState === 'off' ? 'off' : m.planState === 'on' ? 'ON' : 'state unknown'}`).join(', ');
    const restText = notAttempted.length === 0 ? 'none' : targetList(notAttempted);
    // (what the lines above say is not promised: the write base's window closes with the create's answer, --pause-after-create's exists only when asked for, and the id of a plan whose create
    // was answered and is being read back is in the single command's memory — the batch has no way to print it)
    const inFlight = phase === 'in-flight'
        ? ` There may be no line above this one: the write base prints its line only while a write request is on its way, --pause-after-create prints its own only when that option was asked for, and the id of a plan whose create has already been answered (it is being read back) is held by the single command, not by the batch; find target ${n}'s plan by its exact name (${findPlan}) BEFORE creating anything again — a 千川 list can show a write only after more than ten seconds, so if the name is not there yet, look again a few seconds later and do not create it again.` : '';
    return `[INTERRUPTED] plan-create-batch: ${where}.${inFlight} Made by this batch before that (${made.length}): ${madeText}. Not attempted, nothing sent for them (${notAttempted.length}): ${restText}. `
        + `${retryWords}: every plan listed exists until you pause or delete it (`
        + 'qianchuan plan-switch --id <adId> --to off pauses; qianchuan plan-delete --id <adId> --from "<its name>" --execute deletes, and a delete cannot be undone). '
        + 'Do NOT run the same plan file again: the names of the plans that exist are taken; to go on, run only the targets that were not attempted.\n';
}

/** A sentence ends with a full stop. */
const sentence = (text) => (/[.!?。！？…]\s*$/.test(text) ? text.trimEnd() : `${text.trimEnd()}.`);

/** The loud line of a batch that stopped at a target (a real run). `blocks` is the whole batch. */
export function stoppedLine(blocks, summary, { stoppedUnknown = UNI_WORDS.stoppedUnknown, stoppedRetry = UNI_WORDS.stoppedRetry } = {}) {
    const stopped = blocks.find((b) => b.status === STATUS.NOT_VERIFIED);
    const made = blocks.filter((b) => b.createVerified === true);
    const rest = blocks.filter((b) => b.status === STATUS.NOT_ATTEMPTED);
    const paused = summary.paused > 0 ? ` (${summary.paused} read as paused)` : '';
    const planWords = (stopped === undefined ? ''
        : stopped.planExists === true ? ` ITS PLAN EXISTS${stopped.adId ? ` (${stopped.adId})` : ''}.`
            : stopped.planExists === 'unknown' ? stoppedUnknown
                : ' The platform made no plan for it.')
        + (stopped?.pausedAnotherPlan === undefined ? '' : ` THE PAUSE WENT TO PLAN ${stopped.pausedAnotherPlan.adId}, NOT TO ITS PLAN: switch plan ${stopped.pausedAnotherPlan.adId} on again if it was on before this run (${stopped.pausedAnotherPlan.switchOn}).`);
    const where = stopped === undefined ? '' : `Stopped at target ${stopped.n} of ${blocks.length} (${JSON.stringify(oneLine(stopped.name, 60))}): ${sentence(stopped.why || 'it is not a verified success')}${planWords} `;
    return `[BATCH_STOPPED] ${where}Created and read back: ${made.length}${paused}. Not attempted, nothing sent for them (${rest.length})${rest.length ? `: ${targetList(rest)}` : ''}. `
        + `${stoppedRetry}; the result's exists, wayBack and goOn say what is there and the commands.`;
}

/** The loud line of a real run that was refused before it sent anything (a blocked target, an error in a preview, the quota). */
export function refusedLine(blocks, quota) {
    const bad = blocks.filter((b) => b.status === STATUS.BLOCKED || b.status === STATUS.PREVIEW_ERROR);
    const reasons = bad.slice(0, 3).map((b) => `target ${b.n} (${JSON.stringify(oneLine(b.name, 40))}): ${oneLine(b.status === STATUS.PREVIEW_ERROR ? b.error.message : b.blocked[0], 120)}`);
    const quotaText = quota?.blocks === true ? ` The quota refuses the batch: ${oneLine(quota.note, 200)}` : '';
    return `[BATCH_REFUSED] nothing was sent: ${bad.length ? `${bad.length} target(s) cannot be created as they stand — ${reasons.join('; ')}${bad.length > 3 ? `; and ${bad.length - 3} more` : ''}.` : 'the batch cannot be created as it stands.'}${quotaText} `
        + 'A batch is not started when it is already known that one of its targets would be refused; fix the targets (the result names every reason) and run it again.';
}

/** The loud line of a run with --skip-unpreviewable that leaves targets out: how many, which, why (the first reasons), and that nothing is sent for them. */
export function skippedLine(blocks) {
    const skipped = blocks.filter((b) => b.status === STATUS.SKIPPED);
    const reasons = skipped.slice(0, 3).map((b) => `target ${b.n} (${JSON.stringify(oneLine(b.name, 40))}): ${oneLine(b.wasStatus === STATUS.PREVIEW_ERROR ? b.error?.message : (b.blocked ?? [])[0], 120)}`);
    return `[BATCH_SKIPS] --skip-unpreviewable: ${skipped.length} target(s) will NOT be created — ${reasons.join('; ')}${skipped.length > 3 ? `; and ${skipped.length - 3} more` : ''}. `
        + 'Nothing is sent for them; the others are created as usual. The result lists them (batchSummary.skipped, goOn.skipped with a plan file for them) and the batch is never VERIFIED while a target is left out.';
}
