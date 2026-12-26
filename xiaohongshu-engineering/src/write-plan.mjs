// The shared write flow, ported from the Taobao-side tool layer (campaign-engineering runWritePlan) and cut
// down to what a first ark write needs. Every write command goes through runWritePlan:
//
//   preview   without --execute: every row is PREVIEW and carries the exact request; nothing is read or sent.
//   before    optional read of the current state; already at the desired value → NO_CHANGE_NEEDED; not the
//             state the caller approved → STATE_CONFLICT. Nothing is sent for either.
//   send      exactly once. No retry, ever: a lost answer is INDETERMINATE, and re-sending a create or an
//             append could apply it twice.
//   after     an independent read-back decides the row: VERIFIED_SUCCESS only when the answer was clean AND
//             every requested field was read back at its requested value.
//
// A stop condition (login, risk control, a request that may have gone out without an answer) ends the run:
// the rows after it are reported as not sent, and the error is kept on the result for the exit code.

import { EXIT } from './errors.mjs';
import { OUTCOME, OUTCOMES_UNCERTAIN, makeItem, summarize } from './outcome.mjs';

export function isStop(err) {
    return err?.exitCode === EXIT.AUTH || err?.code === 'RISK_CONTROL' || err?.code === 'OUTCOME_UNKNOWN'
        || err?.code === 'CDP_UNREACHABLE' || err?.code === 'CDP_CLOSED';
}

/** A hook that may not be able to answer from what is known so far: its failure is no answer, not a failure of the run. */
const attempt = (fn) => { try { return fn(); } catch { return null; } };

/**
 * What the platform said beyond its words (a second-confirmation dialog: its title, content and buttons), shown on the row by the caller's `failure` hook. It only adds: the text goes to
 * the end of the row's detail and the fields are added to the row — never over a field it already has, and it never changes the outcome.
 */
function addFailureFields(failure, it, t, answer) {
    const more = failure ? failure(t, answer) : null;
    if (!more || typeof more !== 'object') return;
    const { detail, ...rest } = more;
    if (typeof detail === 'string' && detail !== '') it.detail = `${it.detail} ${detail}`;
    for (const [k, v] of Object.entries(rest)) if (!(k in it)) it[k] = v;
}

/**
 * Compare requested fields with a read-back. `requested` and `observed` are flat objects of comparable values.
 * A field missing from `observed` is unverified, never a match.
 *
 * `explain(field, requested, observed)` may return a text for a mismatch the platform is known to cause: the entry then carries `explained` — an explanation, never a match.
 * @returns {{ matched: string[], mismatched: {field, requested, observed, explained?}[], unverified: string[] }}
 */
export function compareFields(requested, observed, explain = null) {
    const matched = [];
    const mismatched = [];
    const unverified = [];
    for (const [field, want] of Object.entries(requested)) {
        if (!observed || !(field in observed) || observed[field] === undefined) {
            unverified.push(field);
            continue;
        }
        const got = observed[field];
        if (JSON.stringify(got) === JSON.stringify(want)) matched.push(field);
        else {
            const why = explain ? explain(field, want, got) : null;
            mismatched.push({ field, requested: want, observed: got, ...(why ? { explained: why } : {}) });
        }
    }
    return { matched, mismatched, unverified };
}

/**
 * @param {object} p
 * @param {object[]} p.targets      [{ kind, id, request, requested, unverifiable?, … }] — `request` is the built
 *                                  request; `requested` the fields a read-back can confirm; `unverifiable`
 *                                  [{field, reason}] the fields that were sent but cannot be read back
 * @param {boolean} p.execute
 * @param {Function} p.send          (target) → { env, data } from callPlatform; throws on stop conditions
 * @param {Function} [p.readBefore]  (target) → state
 * @param {Function} [p.atDesired]   (target, before) → boolean
 * @param {Function} [p.conflict]    (target, before) → string | null
 * @param {{attempts: number, delayMs: number}} [p.settle]  a read that lags the write (a setting read from a cache: live 2026-10-09, the old value for a few seconds): while the read-back is not at the
 *                                   requested state, wait and read it again, up to `attempts` more times. Only READS are repeated, never the write; the last read decides
 * @param {Function} [p.sleep]       (ms) → Promise; the wait of `settle` (a test passes a recorder)
 * @param {Function} [p.refusal]     (target, answer) → string | null: the platform answered ok but names THIS object in a failure row. The object is read back all the same: the requested state
 *                                   read back → OBSERVED_DESIRED_STATE (a failure row is not proof that nothing changed), else FAILED with the platform's words and the read-back
 * @param {Function} p.failure       (target, answer) → { detail?, ...fields } | null: the answer was not ok (the platform said no). What the platform said beyond its words (the full body is
 *                                   `answer.env.json`: a second-confirmation dialog with its buttons, say) is shown on the row: `detail` is appended to the row's detail and the other
 *                                   fields are added to the row — never over a field the row already has, and the outcome stays FAILED
 * @param {Function} p.readAfter     (target, answer, before) → { observed, id?, notes?, info?, refused? } — observed is a flat object; `before` is what readBefore returned. `refused` is a text:
 *                                   the read-back itself found the platform's "no" (the write was a long task and the task finished unsuccessfully), handled exactly like a failure row of the answer
 * @param {Function} [p.explain]     (field, requested, observed) → string | null: why the platform is known to store a field differently (shown on the mismatch as `explained`; the verdict is unchanged)
 * @param {Function} [p.sideEffects] (target, before, after) → string[] of fields that moved unasked
 * @param {Function} [p.preview]     (target) → what to show for it (default: the request)
 * @param {Function} [p.report]      (target, before, after) → object | null: what moved, shown on the row as `state` (e.g. { stock: { before: 101, after: 102 } }). Only reported, never judged.
 * @param {Function} [p.recheck]     (target) → string | null: the command that reads this object back. Given on every row that ends uncertain (INDETERMINATE, ACCEPTED_UNVERIFIED,
 *                                   OBSERVED_DESIRED_STATE, CHANGED_WITH_SIDE_EFFECT): the next step is a read, never a second send.
 * @param {Function} [p.undo]        (target, after, before) → string | null: the command that puts this change back, shown on the row. `after` is null in a preview and for
 *                                   a row that was not read back, so a hint that needs the new object's id is only given once the id is known.
 */
export async function runWritePlan({ targets, execute, send, readBefore, atDesired, conflict, refusal, failure, readAfter, explain, settle, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), sideEffects, preview, undo, report, recheck }) {
    const items = targets.map((t) => makeItem(t.kind, t.id ?? null, {
        request: preview ? preview(t) : t.request,
        ...(t.unverifiable?.length ? { cannotVerify: t.unverifiable } : {}),
        ...(undo && undo(t, null, null) ? { undo: undo(t, null, null) } : {}),
    }));
    if (!execute) return { items, summary: summarize(items), stopped: null };

    let stopped = null;
    for (let i = 0; i < targets.length; i += 1) {
        const t = targets[i];
        const it = items[i];
        if (stopped) {
            it.outcome = OUTCOME.FAILED;
            it.notSent = true;
            it.detail = `not sent: the run stopped earlier (${stopped.code})`;
            continue;
        }
        let before = null;
        try {
            if (readBefore) before = await readBefore(t);
        } catch (err) {
            it.outcome = OUTCOME.FAILED;
            it.notSent = true;
            it.detail = `not sent: the current state could not be read (${err.message})`;
            if (isStop(err)) stopped = err;
            continue;
        }
        if (readBefore && atDesired?.(t, before)) {
            it.outcome = OUTCOME.NO_CHANGE_NEEDED;
            it.detail = 'already at the requested value; nothing was sent';
            continue;
        }
        const why = readBefore && conflict ? conflict(t, before) : null;
        if (why) {
            it.outcome = OUTCOME.STATE_CONFLICT;
            it.detail = `nothing was sent: ${why}`;
            continue;
        }

        // A read before the send can settle the request (an id exactly as the list returned it, a delta computed from the stock now): the row shows the request that goes out.
        if (preview) it.request = preview(t);
        let answer;
        try {
            answer = await send(t);
        } catch (err) {
            if (err?.requestNotSent) {
                it.outcome = OUTCOME.FAILED;
                it.notSent = true;
                it.detail = err.message;
            } else {
                it.outcome = OUTCOME.INDETERMINATE;
                it.detail = `${err.message}. Read the object back before sending again; do not re-send on this answer.`;
            }
            if (isStop(err)) stopped = err;
            continue;
        }
        it.answer = { code: answer.env.code, success: answer.env.success, message: answer.env.message, ok: answer.env.ok };
        // what the platform put in `data`, by NAME only (a task id or a failure list shows here; the values are the seller's own)
        if (answer.data && typeof answer.data === 'object' && !Array.isArray(answer.data)) it.answer.dataKeys = Object.keys(answer.data).sort();
        // `success: true` next to a code this tool has not seen with success (the page reads code 100 as a success whose words are the toast) is not a "no": the platform did not say
        // it refused. It is read back like an answer with no verdict — the read-back decides — and never declared FAILED on the answer alone.
        const unseenCode = answer.env.ok === false && answer.env.success === true && answer.env.innerOk !== false;
        if (answer.env.ok === false && !unseenCode) {
            it.outcome = OUTCOME.FAILED;
            it.detail = `the platform said no: ${answer.env.message || `code ${answer.env.code}`}`;
            addFailureFields(failure, it, t, answer);
            continue;
        }
        // A failure row inside an ok answer is the platform's "no" for this object — but not proof that nothing changed (a 上架 refused for its category still moved the seller's
        // switch, live 2026-10-09): the object is read back either way, and the read-back says what is so.
        let refused = refusal ? refusal(t, answer) : null;

        let after;
        let reads = 1;
        try {
            after = await readAfter(t, answer, before);
            while (settle && reads <= settle.attempts) {
                const c = compareFields(t.requested ?? {}, after?.observed ?? null);
                if (c.mismatched.length === 0 && c.unverified.length === 0) break;
                await sleep(settle.delayMs);
                after = await readAfter(t, answer, before);
                reads += 1;
            }
        } catch (err) {
            // A command that opts in names what it knew before the read that failed (`err.partial`: the id of the object a task named, the notes so far): the write WAS sent, so the id and the
            // way back stay on the row instead of being lost with the failed read.
            const partial = err?.partial && typeof err.partial === 'object' ? err.partial : null;
            if (partial) {
                const sofar = { id: partial.id ?? null, observed: {}, notes: partial.notes ?? [], ...(partial.info ? { info: partial.info } : {}) };
                if (sofar.id !== null) it.targetId = String(sofar.id);
                if (sofar.notes.length || sofar.info) it.readBack = { ...(sofar.notes.length ? { notes: sofar.notes } : {}), ...(sofar.info ? { info: sofar.info } : {}) };
                const state = report ? attempt(() => report(t, before, sofar)) : null;
                if (state) it.state = state;
                const hint = undo && !refused ? attempt(() => undo(t, sofar, before)) : null;
                if (hint) it.undo = hint;
            }
            if (refused) {
                it.outcome = OUTCOME.FAILED;
                it.detail = `the platform accepted the request but refused the object: ${refused}; the read-back failed (${err.message}), so whether anything changed is not known`;
                addFailureFields(failure, it, t, answer);
            } else {
                it.outcome = answer.env.ok === true ? OUTCOME.ACCEPTED_UNVERIFIED : OUTCOME.INDETERMINATE;
                it.detail = `sent and ${answer.env.ok === true ? 'accepted' : 'answered without a verdict'}, but the read-back failed (${err.message})`;
            }
            if (isStop(err)) stopped = err;
            continue;
        }
        // an auxiliary read of the read-back (the audit state of an edited item) may meet a stop condition after the main read is done: the row is made from what was read, and the run ends
        if (after?.stop && isStop(after.stop)) stopped = after.stop;
        // a read-back can itself find the platform's "no" (a long task that finished unsuccessfully: src/ark/long-task.mjs taskVerdict): handled as a failure row of the answer
        if (!refused && after?.refused) refused = String(after.refused);
        if (after?.id !== undefined && after.id !== null) it.targetId = String(after.id);     // an id is text in a result, whatever type the platform's list gave it
        const state = report ? report(t, before, after) : null;
        if (state) it.state = state;
        const cmp = compareFields(t.requested ?? {}, after?.observed ?? null, explain);
        const cannot = t.unverifiable ?? [];
        const moved = sideEffects ? sideEffects(t, before, after) : [];
        it.readBack = {
            ...cmp,
            ...(cannot.length ? { cannotVerify: cannot } : {}),
            ...(moved.length ? { sideEffects: moved } : {}),
            ...(after?.notes?.length ? { notes: after.notes } : {}),
            ...(after?.info ? { info: after.info } : {}),
            ...(reads > 1 ? { reads } : {}),
        };
        // Complete only when every field that was sent was read back at its value: a field with no read-back
        // is as unconfirmed as one the read-back lacked.
        const desired = cmp.mismatched.length === 0 && cmp.unverified.length === 0 && cannot.length === 0;
        // the way back is offered when something may have changed: not for a refusal that left the state as it was
        const hint = undo && (!refused || desired) ? undo(t, after, before) : null;
        if (hint) it.undo = hint;
        else delete it.undo;
        if (refused) {
            it.outcome = desired ? OUTCOME.OBSERVED_DESIRED_STATE : OUTCOME.FAILED;
            it.detail = desired
                ? `the platform reported a failure for the object (${refused}), yet the read-back shows the requested state: the failure rows do not mean nothing changed`
                : `the platform accepted the request but refused the object: ${refused}; the read-back shows the requested state was not reached`;
            addFailureFields(failure, it, t, answer);
            continue;
        }
        if (answer.env.ok !== true) {
            it.outcome = desired ? OUTCOME.OBSERVED_DESIRED_STATE : OUTCOME.INDETERMINATE;
            it.detail = unseenCode
                ? `the platform said success with code ${answer.env.code}${answer.env.message ? ` (${answer.env.message})` : ''}, a code not seen with success; the read-back decides what is known`
                : 'the answer carried no clear verdict; the read-back decides what is known';
        } else if (!desired || after?.notes?.length) {
            it.outcome = OUTCOME.ACCEPTED_UNVERIFIED;
            it.detail = [
                cmp.mismatched.length ? `read back differently: ${cmp.mismatched.map((m) => m.field).join(', ')}` : '',
                cmp.unverified.length ? `not found in the read-back: ${cmp.unverified.join(', ')}` : '',
                cannot.length ? `sent but not verifiable: ${cannot.map((c) => c.field).join(', ')}` : '',
                ...(after?.notes ?? []),
            ].filter(Boolean).join('; ');
        } else if (moved.length) {
            it.outcome = OUTCOME.CHANGED_WITH_SIDE_EFFECT;
            it.detail = `applied, and these moved unasked: ${moved.join(', ')}`;
        } else {
            it.outcome = OUTCOME.VERIFIED_SUCCESS;
            it.detail = 'accepted and every requested field read back at its requested value';
        }
    }
    if (recheck) {
        items.forEach((it, i) => {
            if (!OUTCOMES_UNCERTAIN.has(it.outcome)) return;
            const how = recheck(targets[i]);
            if (how) it.recheck = how;
        });
    }
    return { items, summary: summarize(items), stopped };
}

/** Exit code for a finished plan: a stop condition's own code, else 1 when any row is not a clean result. */
export function planExitCode({ summary, stopped }) {
    if (stopped) return stopped.exitCode ?? EXIT.FAILURE;
    return ['VERIFIED', 'NO_CHANGE', 'PREVIEW_ONLY'].includes(summary.overall) ? EXIT.OK : EXIT.FAILURE;
}
