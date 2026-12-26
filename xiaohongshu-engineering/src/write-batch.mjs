// The shared flow of a BATCH write: many objects, each judged on its own, sent in groups of ONE request each, every object of a group read back on its own — and the run STOPS at the first
// group whose objects are not all read back as asked. (src/write-plan.mjs is the flow of one request per object; this is its batch counterpart and keeps its vocabulary: the same outcomes,
// the same "never re-send", the same rule that a clean answer is not a result — only the read-back is.)
//
//   preview   without --execute and without --plan: nothing is read, nothing is sent; every row is PREVIEW with the entry it would carry, and the requests are shown by group.
//   plan      `plan: true`: every object is read and judged exactly as for a run — already at the value → NO_CHANGE_NEEDED, a page rule or an unexpected state → STATE_CONFLICT, else it
//             is a change, shown with the entry the platform would get and the group it goes in — and nothing is sent. This is the look before a change that cannot be taken back.
//   run       the same reads, then one request per group, in order. Right before a group's request each of its objects is read and judged AGAIN (the first reads may be minutes old): one that has
//             meanwhile reached the value, or is in a state that is not edited, is left out of the request. A group is sent once, never re-sent. After each group every one of its objects is read back (a read that lags is
//             repeated, once for the group, never the write) and judged on its own:
//               VERIFIED_SUCCESS            the read-back shows what was asked, the answer was clean
//               ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / CHANGED_WITH_SIDE_EFFECT / INDETERMINATE   as in the single flow
//   stop      a group whose objects are not ALL VERIFIED_SUCCESS ends the run (a request the platform refused as a whole, one that may have gone out unanswered, one it accepted
//             without applying, one that moved something unasked): the groups after it are reported as not sent. A login problem, risk control or an unanswered request is a hard stop
//             (write-plan isStop); the others are a stop of this flow's own, kept on the result as `stopped` with code BATCH_STOPPED.
//
// The platform's answer to a batch carries no verdict per object (the page reads none: src/ad/campaign-batch.mjs), so the answer is only "accepted or not" for the request as a whole.

import { EXIT, usageError } from './errors.mjs';
import { OUTCOME, OUTCOMES_UNCERTAIN, makeItem, summarize } from './outcome.mjs';
import { compareFields, isStop } from './write-plan.mjs';

/** A hook that may not be able to answer from what is known so far: its failure is no answer. */
const attempt = (fn) => { try { return fn(); } catch { return null; } };

/** Said with every stop that leaves an uncertain row: the platform's reads lag by seconds, so a run started at once can read the old value and send the same change again (a bid change counts, and cannot be taken back). */
const WAIT_BEFORE_RERUN = " Wait about a minute before running this again: the platform's reads lag, and a run that reads the old value sends the same change a second time.";

/** With `continueAfterBad`: this many requests in a row that went out and had NOTHING read back as asked end the run (the batch form is not working here; going on only repeats the failing write). */
const DEAD_RUN_LIMIT = 2;

/** The stop of this flow's own (not an error of the platform or the session): the exit code is the failure code, the reason is a sentence. */
const softStop = (message) => ({ code: 'BATCH_STOPPED', message, exitCode: EXIT.FAILURE, soft: true });

/** A request as a result shows it: method, URL and the body as an object. */
export function requestView(request) {
    let body;
    try { body = request.body ? JSON.parse(request.body) : undefined; } catch { body = request.body; }
    return { method: request.method, url: request.url, ...(body !== undefined ? { body } : {}) };
}

const idsOf = (group) => group.map((r) => String(r.t.id));

function chunk(list, size) {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
}

/**
 * @param {object} p
 * @param {object[]} p.targets      [{ kind, id, … }] in the caller's order; `id` is what the row is named by
 * @param {boolean} p.execute       send (reads, then the groups); false → a preview, or a plan when `plan` is true
 * @param {boolean} [p.plan]        read and judge, send nothing
 * @param {number}  p.groupSize     objects per request
 * @param {number}  [p.maxGroups]   an execute that would make more groups than this is refused (UsageError) after the reads, before anything is sent (the acceptance run is one request)
 * @param {boolean} [p.continueAfterBad]  a group that is not all read back as asked (refused as a whole, or read back differently) does NOT end the run: the next groups are still sent. For a write that is
 *                                   idempotent and whose only risk is doing too little (pausing campaigns in a hurry). Still ending the run: a hard stop (login, risk control), an unanswered request whose read-back
 *                                   could not be made, and DEAD_RUN_LIMIT requests in a row of which nothing was read back as asked (an unanswered request whose read-back WORKED does not end it)
 * @param {string}  [p.deadRunHint]  appended to the stop message of that last case: what to do instead
 * @param {Function} p.preview      (target) → the entry the object would carry, before any read
 * @param {Function} p.readBefore   (target, { fresh }?) → state; may throw (the object is then not sent), a stop condition ends the reads. Called once per object for the plan, and again with { fresh: true } right before the request that carries the object is sent
 * @param {Function} p.judge        (target, before) → { atDesired: true } | { conflict: string } | { change: { entry, requested, unverifiable?, notes?, … } }
 * @param {Function} p.buildRequest (group: [{ t, before, change }]) → the group's one request
 * @param {Function} p.send         (request, group) → { env, data } of writePlatform; throws on a stop condition or when the request was not sent (err.requestNotSent)
 * @param {Function} p.readAfter    (target, answer, before, change) → { observed, id?, notes?, info? }; observed is a flat object compared with `change.requested`
 * @param {{attempts: number, delayMs: number}} [p.settle]  a read-back that lags: while an object of the group is not at the requested state, wait once and read those again
 * @param {Function} [p.sleep]      (ms) → Promise
 * @param {Function} [p.explain]    (field, requested, observed) → string | null
 * @param {Function} [p.sideEffects] (target, before, after, change) → string[] of fields that moved unasked
 * @param {Function} [p.report]     (target, before, after, change) → object | null, shown on the row as `state`
 * @param {Function} [p.undo]       (target, after, before) → string | null
 * @param {Function} [p.recheck]    (target) → string | null, given on every row that ends uncertain
 * @returns {{ items: object[], groups: object[], summary: object, stopped: object | Error | null }}
 */
export async function runBatchPlan({
    targets, execute, plan = false, groupSize, maxGroups, continueAfterBad = false, deadRunHint = '', preview, readBefore, judge, buildRequest, send, readAfter, settle, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    explain, sideEffects, report, undo, recheck,
}) {
    if (!Number.isInteger(groupSize) || groupSize < 1) throw new Error('runBatchPlan needs a groupSize of at least 1');
    const items = targets.map((t) => makeItem(t.kind, String(t.id)));
    let stopped = null;

    // ── what each object is: a change (with its entry), or nothing to send ──
    const rows = [];                                                  // the changes, in the caller's order: { i, t, before, change }
    if (!execute && !plan) {
        targets.forEach((t, i) => {
            const entry = preview(t);
            items[i].entry = entry;
            rows.push({ i, t, before: null, change: { entry, requested: {}, notes: [] } });
        });
    } else {
        for (let i = 0; i < targets.length; i += 1) {
            const t = targets[i];
            const it = items[i];
            if (stopped) {
                it.outcome = OUTCOME.FAILED;
                it.notSent = true;
                it.detail = `not sent: the run stopped before this object was read (${stopped.code})`;
                continue;
            }
            let before = null;
            let verdict;
            try {
                before = await readBefore(t);
                verdict = judge(t, before);
            } catch (err) {
                it.outcome = OUTCOME.FAILED;
                it.notSent = true;
                it.detail = `not sent: the current state could not be read (${err.message})`;
                if (isStop(err)) stopped = err;
                continue;
            }
            if (verdict.atDesired) {
                it.outcome = OUTCOME.NO_CHANGE_NEEDED;
                it.detail = 'already at the requested value; nothing was sent';
            } else if (verdict.conflict) {
                it.outcome = OUTCOME.STATE_CONFLICT;
                it.detail = `nothing was sent: ${verdict.conflict}`;
            } else {
                it.entry = verdict.change.entry;
                rows.push({ i, t, before, change: verdict.change });
            }
        }
    }

    // ── the groups ──
    const groups = chunk(rows, groupSize);
    const groupsOut = groups.map((g, gi) => {
        g.forEach((r) => { items[r.i].group = gi + 1; });
        return { group: gi + 1, campaigns: g.length, ids: idsOf(g), status: execute ? 'planned' : plan ? 'planned' : 'preview' };
    });
    if (!execute) {
        groups.forEach((g, gi) => { groupsOut[gi].request = requestView(buildRequest(g)); });
        for (const r of rows) items[r.i].detail = plan ? `would be sent in request ${items[r.i].group} of ${groups.length}` : 'nothing was read or sent';
        const summary = summarize(items);
        // a plan's headline ("NO_CHANGE" when one campaign is at the value) must not read as "nothing would be sent" next to a campaign that would be
        if (plan) summary.wouldSend = { campaigns: rows.length, requests: groups.length };
        return { items, groups: groupsOut, summary, stopped };
    }
    // a stop condition in the reads is the result (every group is then reported as not sent below); it is not hidden behind the acceptance run's limit
    if (!stopped && maxGroups !== undefined && groups.length > maxGroups) {
        throw usageError(`this run would send ${groups.length} requests (${rows.length} campaigns need a change, ${groupSize} to a request) and the acceptance run of a write over HTTP is ONE request: nothing was sent`,
            `Give at most ${groupSize} campaigns that need a change (--group-size says how many go in one request).`);
    }

    // ── send, group by group ──
    let deadRun = 0;                                      // continueAfterBad: requests in a row of which nothing was read back as asked
    for (let g = 0; g < groups.length; g += 1) {
        const group = groups[g];
        const meta = groupsOut[g];
        const notSent = (why) => {
            for (const r of group) {
                const it = items[r.i];
                it.outcome = OUTCOME.FAILED;
                it.notSent = true;
                it.detail = why;
            }
        };
        if (stopped) {
            notSent(`not sent: the run stopped earlier (${stopped.code})`);
            meta.status = 'not sent';
            continue;
        }
        const last = g === groups.length - 1;
        // The state the rows were judged on was read before the first request went out (a long run's reads are minutes old by the last one); the single flow reads right before its one send,
        // so each row is read and judged again right before the request that carries it: one that has been set to the value, or put in a state the page does not edit, is left out of the request.
        for (const r of [...group]) {
            const it = items[r.i];
            let fresh;
            let verdict;
            try {
                fresh = await readBefore(r.t, { fresh: true });
                verdict = judge(r.t, fresh);
            } catch (err) {
                group.splice(group.indexOf(r), 1);
                it.outcome = OUTCOME.FAILED;
                it.notSent = true;
                it.detail = `not sent: the state could not be read again just before sending (${err.message})`;
                if (isStop(err)) { stopped = err; break; }
                continue;
            }
            if (verdict.atDesired || verdict.conflict) {
                group.splice(group.indexOf(r), 1);
                if (verdict.atDesired) {
                    it.outcome = OUTCOME.NO_CHANGE_NEEDED;
                    it.detail = 'already at the requested value when it was read again just before sending (it changed since the first read); nothing was sent for it';
                } else {
                    it.outcome = OUTCOME.STATE_CONFLICT;
                    it.detail = `nothing was sent: ${verdict.conflict} (found when it was read again just before sending)`;
                }
                continue;
            }
            r.before = fresh;
            r.change = verdict.change;
            it.entry = verdict.change.entry;
        }
        if (stopped) {
            notSent(`not sent: the run stopped while this request's campaigns were read again (${stopped.code})`);
            meta.status = 'not sent';
            continue;
        }
        meta.campaigns = group.length;
        meta.ids = idsOf(group);
        if (group.length === 0) {
            meta.status = 'nothing left to send';
            continue;
        }
        // A run that goes on after bad groups needs a brake: the same failing write over and over is the batch form not working here, not an emergency being handled.
        const track = () => {
            if (!continueAfterBad) return;
            const worked = group.some((r) => items[r.i].outcome === OUTCOME.VERIFIED_SUCCESS || items[r.i].outcome === OUTCOME.OBSERVED_DESIRED_STATE);
            deadRun = worked ? 0 : deadRun + 1;
            if (deadRun >= DEAD_RUN_LIMIT && !stopped && !last) {
                stopped = softStop(`${deadRun} requests in a row went out and nothing was read back as asked (the last is request ${g + 1}): the batch form does not seem to work here; nothing after it was sent.${deadRunHint}`);
            }
        };
        let request;
        try {
            request = buildRequest(group);
        } catch (err) {
            notSent(`not sent: the request could not be built (${err.message})`);
            meta.status = 'not sent';
            stopped = softStop(`request ${g + 1} could not be built (${err.message})`);
            continue;
        }
        meta.request = requestView(request);
        let answer;
        try {
            answer = await send(request, group);
        } catch (err) {
            if (err?.requestNotSent) {
                notSent(err.message);
                meta.status = 'not sent';
                stopped = isStop(err) ? err : softStop(`request ${g + 1} was not sent (${err.message})`);
                continue;
            }
            // it may have gone out: read every object of the group, and say what is so — the write is never repeated
            meta.status = 'no answer';
            meta.detail = err.message;
            const seen = await readBackGroup({ group, answer: null, readAfter, settle: null, sleep });
            for (const r of group) finishRow({ items, r, answer: null, seen, explain, sideEffects, report, undo, noAnswer: err });
            // A request that got no answer ends the run — except for a pause-like run (continueAfterBad) when the break was only an unknown outcome (a timeout, a dropped connection) and the read-back
            // right after it WORKED: the session and the connection are fine and the rows say what happened. Risk control, a login problem, or a read-back that hit a stop still end it.
            const readStop = group.map((r) => seen.get(r).error).find((e) => e && isStop(e));
            const readOk = group.some((r) => seen.get(r).after && !seen.get(r).error);
            if (continueAfterBad && err?.code === 'OUTCOME_UNKNOWN' && readOk && !readStop) {
                track();
                continue;
            }
            stopped = (continueAfterBad && readStop) ? readStop : isStop(err) ? err : softStop(`request ${g + 1} got no answer (${err.message}): whether it took effect is read above; nothing after it was sent.${WAIT_BEFORE_RERUN}`);
            continue;
        }
        meta.answer = { code: answer.env.code, success: answer.env.success, message: answer.env.message, ok: answer.env.ok };
        if (answer.data && typeof answer.data === 'object' && !Array.isArray(answer.data)) meta.answer.dataKeys = Object.keys(answer.data).sort();
        // `success: true` next to a code this tool has not seen is not a "no": the read-back decides, as in the single flow
        const unseenCode = answer.env.ok === false && answer.env.success === true && answer.env.innerOk !== false;
        if (answer.env.ok === false && !unseenCode) {
            // What the platform says when only SOME entries of a batch apply is not known, and a "no" is exactly what it could say then: the group is read back like a sent one (the same settle: a list
            // that lags is not a campaign that did not take effect), so that a campaign that took effect is not reported as one that did not.
            const words = answer.env.message || `code ${answer.env.code}`;
            meta.status = 'refused';
            const seen = await readBackGroup({ group, answer, readAfter, settle, sleep });
            for (const r of group) finishRow({ items, r, answer, seen, explain, sideEffects, report, undo, refused: words });
            for (const r of group) {
                const err = seen.get(r).error;
                if (err && isStop(err)) stopped = stopped ?? err;
            }
            const took = group.filter((r) => items[r.i].outcome === OUTCOME.OBSERVED_DESIRED_STATE).length;
            track();
            if (!continueAfterBad) {
                stopped = stopped ?? softStop(`request ${g + 1} was refused by the platform as a whole (${words}); read back, ${took} of ${group.length} campaigns are nevertheless at the requested value; nothing after it was sent.${WAIT_BEFORE_RERUN}`);
            }
            continue;
        }
        meta.status = 'sent';
        const seen = await readBackGroup({ group, answer, readAfter, settle, sleep });
        for (const r of group) finishRow({ items, r, answer, seen, explain, sideEffects, report, undo, unseenCode });
        for (const r of group) {
            const err = seen.get(r).error;
            if (err && isStop(err)) stopped = stopped ?? err;
        }
        track();
        const bad = group.filter((r) => items[r.i].outcome !== OUTCOME.VERIFIED_SUCCESS);
        if (bad.length && !stopped && !last && !continueAfterBad) {
            stopped = softStop(`request ${g + 1}: ${bad.length} of ${group.length} campaigns are not read back as asked (${[...new Set(bad.map((r) => items[r.i].outcome))].join(', ')}); nothing after it was sent.${WAIT_BEFORE_RERUN}`);
        }
    }

    if (recheck) {
        rows.forEach((r) => {
            const it = items[r.i];
            if (!OUTCOMES_UNCERTAIN.has(it.outcome)) return;
            const how = recheck(r.t);
            if (how) it.recheck = how;
        });
    }
    return { items, groups: groupsOut, summary: summarize(items), stopped };
}

/**
 * Read every object of a group once, then — while an object is not yet at what was asked and the settle budget is not used up — wait ONCE and read those again. Only reads are repeated.
 * @returns {Map<object, { after: object | null, error: Error | null, reads: number }>} per row
 */
async function readBackGroup({ group, answer, readAfter, settle, sleep }) {
    const seen = new Map(group.map((r) => [r, { after: null, error: null, reads: 0 }]));
    let halted = false;                                   // a stop condition was seen: no further request is made for this group
    const readOne = async (r) => {
        const s = seen.get(r);
        s.reads += 1;
        try {
            s.after = await readAfter(r.t, answer, r.before, r.change);
            s.error = null;
        } catch (err) {
            s.error = err;
            // a stop condition ends the reads of the group
            if (isStop(err)) { halted = true; return false; }
        }
        return true;
    };
    for (const r of group) {
        if (!(await readOne(r))) break;
    }
    const lagging = (r) => {
        const s = seen.get(r);
        if (halted || s.reads === 0 || s.error) return false;       // not read at all (the reads of the group were ended) is not a lagging read: it is asked for nothing more
        const c = compareFields(r.change.requested ?? {}, s.after?.observed ?? null);
        return c.mismatched.length > 0 || c.unverified.length > 0;
    };
    for (let n = 0; settle && n < settle.attempts; n += 1) {
        const pending = group.filter(lagging);
        if (!pending.length) break;
        await sleep(settle.delayMs);
        for (const r of pending) {
            if (!(await readOne(r))) break;
        }
    }
    return seen;
}

/** Why an object has no read-back: the read failed, or a stop condition ended the reads of its group before this object was read. */
const readFailure = (s) => (s.reads === 0 ? 'not read: a stop condition ended the reads of this group' : s.error?.message ?? 'no answer to the read');

/** Judge one object of a sent group from its read-back (the single flow's rules, src/write-plan.mjs, without the platform's per-object failure rows: a batch answer has none). */
function finishRow({ items, r, answer, seen, explain, sideEffects, report, undo, unseenCode = false, noAnswer = null, refused = null }) {
    const it = items[r.i];
    const s = seen.get(r);
    const { t, before, change } = r;
    const answered = answer !== null;
    if (s.error || !s.after) {
        if (answered) {
            it.outcome = answer.env.ok === true ? OUTCOME.ACCEPTED_UNVERIFIED : OUTCOME.INDETERMINATE;
            it.detail = refused
                ? `the platform said no to the request of this group (${refused}), but the read-back failed (${readFailure(s)}): read it before sending anything again; do not re-send on this answer.`
                : `sent and ${answer.env.ok === true ? 'accepted' : 'answered without a verdict'}, but the read-back failed (${readFailure(s)})`;
        } else {
            it.outcome = OUTCOME.INDETERMINATE;
            it.detail = `${noAnswer.message}. The read of this object also failed (${readFailure(s)}): read it before sending anything again; do not re-send on this answer.`;
        }
        return;
    }
    const after = s.after;
    if (after.id !== undefined && after.id !== null) it.targetId = String(after.id);
    const state = report ? attempt(() => report(t, before, after, change)) : null;
    if (state) it.state = state;
    const cmp = compareFields(change.requested ?? {}, after.observed ?? null, explain);
    const cannot = change.unverifiable ?? [];
    let moved = [];
    let sideEffectsFailure = null;                      // the check that finds what moved unasked could not run: that is not "nothing moved"
    if (sideEffects) {
        try { moved = sideEffects(t, before, after, change) ?? []; } catch (err) { sideEffectsFailure = err.message; }
    }
    it.readBack = {
        ...cmp,
        ...(cannot.length ? { cannotVerify: cannot } : {}),
        ...(moved.length ? { sideEffects: moved } : {}),
        ...(after.notes?.length ? { notes: after.notes } : {}),
        ...(after.info ? { info: after.info } : {}),
        ...(s.reads > 1 ? { reads: s.reads } : {}),
    };
    const desired = cmp.mismatched.length === 0 && cmp.unverified.length === 0 && cannot.length === 0;
    const hint = undo ? attempt(() => undo(t, after, before)) : null;
    if (hint && !(refused && !desired)) it.undo = hint;      // a refused request that did not take effect has nothing to undo
    if (!answered) {
        it.outcome = desired ? OUTCOME.OBSERVED_DESIRED_STATE : OUTCOME.INDETERMINATE;
        it.detail = desired
            ? `the request got no answer (${noAnswer.message}), yet the read-back shows the requested state: it took effect`
            : `the request got no answer (${noAnswer.message}); the read-back does not show the requested state. Read it again before sending anything: do not re-send on this answer.`;
        return;
    }
    if (refused) {
        const notApplied = cmp.mismatched.length > 0 || cmp.unverified.length > 0;
        it.outcome = desired ? OUTCOME.OBSERVED_DESIRED_STATE : notApplied ? OUTCOME.FAILED : OUTCOME.INDETERMINATE;
        it.detail = desired
            ? `the platform said no to the request of this group (${refused}), yet the read-back shows the requested state: it took effect`
            : `the platform said no to the request of this group (${refused}); the read-back shows it did not take effect`;
    } else if (answer.env.ok !== true) {
        it.outcome = desired ? OUTCOME.OBSERVED_DESIRED_STATE : OUTCOME.INDETERMINATE;
        it.detail = unseenCode
            ? `the platform said success with code ${answer.env.code}${answer.env.message ? ` (${answer.env.message})` : ''}, a code not seen with success; the read-back decides what is known`
            : 'the answer carried no clear verdict; the read-back decides what is known';
    } else if (!desired || after.notes?.length || sideEffectsFailure) {
        it.outcome = OUTCOME.ACCEPTED_UNVERIFIED;
        it.detail = [
            cmp.mismatched.length ? `read back differently: ${cmp.mismatched.map((m) => m.field).join(', ')}` : '',
            cmp.unverified.length ? `not found in the read-back: ${cmp.unverified.join(', ')}` : '',
            cannot.length ? `sent but not verifiable: ${cannot.map((c) => c.field).join(', ')}` : '',
            sideEffectsFailure ? `side effects could not be checked (${sideEffectsFailure})` : '',
            ...(after.notes ?? []),
        ].filter(Boolean).join('; ');
    } else if (moved.length) {
        it.outcome = OUTCOME.CHANGED_WITH_SIDE_EFFECT;
        it.detail = `applied, and these moved unasked: ${moved.join(', ')}`;
    } else {
        it.outcome = OUTCOME.VERIFIED_SUCCESS;
        it.detail = 'accepted and every requested field read back at its requested value';
    }
}

/** Exit code of a finished batch: a hard stop's own code, else 1 unless every object ended with nothing to do or as asked. */
export function batchExitCode({ summary, stopped }) {
    if (stopped) return stopped.exitCode ?? EXIT.FAILURE;
    return ['VERIFIED', 'NO_CHANGE', 'PREVIEW_ONLY'].includes(summary.overall) ? EXIT.OK : EXIT.FAILURE;
}
