// Per-target outcome vocabulary for writes. Same words and meanings as the Taobao-side tool layer
// (campaign-engineering opencli-alimama/clis/alimama/lib/outcome.js), so one reader understands both.
//
// "The request came back 200" and "the change is in effect" are different claims. Collapsing them into
// success/failure is how an operator ends up believing a price or budget changed when it did not.

export const OUTCOME = Object.freeze({
    /** Nothing was sent; what a run without --execute produces. */
    PREVIEW: 'PREVIEW',
    /** Written AND re-read afterwards, with the new value observed and a clean answer. */
    VERIFIED_SUCCESS: 'VERIFIED_SUCCESS',
    /** The platform reported a business failure for this target (or the request never left: notSent). */
    FAILED: 'FAILED',
    /** Written, the platform accepted it, but re-reading did not confirm it. */
    ACCEPTED_UNVERIFIED: 'ACCEPTED_UNVERIFIED',
    /** The requested change applied AND a field nobody asked to change moved as well. */
    CHANGED_WITH_SIDE_EFFECT: 'CHANGED_WITH_SIDE_EFFECT',
    /** A re-read shows the requested value, but the write answer was not clean. Not a success. */
    OBSERVED_DESIRED_STATE: 'OBSERVED_DESIRED_STATE',
    /** Sent, and whether it took effect is unknown (timeout, lost or unreadable answer). Read before re-sending. */
    INDETERMINATE: 'INDETERMINATE',
    /** Current state no longer matches what the caller approved; nothing was sent. */
    STATE_CONFLICT: 'STATE_CONFLICT',
    /** Already at the requested value; nothing was sent. */
    NO_CHANGE_NEEDED: 'NO_CHANGE_NEEDED',
});

export const OUTCOMES_WITH_WRITE = new Set([
    OUTCOME.VERIFIED_SUCCESS, OUTCOME.FAILED, OUTCOME.ACCEPTED_UNVERIFIED,
    OUTCOME.INDETERMINATE, OUTCOME.OBSERVED_DESIRED_STATE, OUTCOME.CHANGED_WITH_SIDE_EFFECT,
]);

export const OUTCOMES_UNCERTAIN = new Set([
    OUTCOME.ACCEPTED_UNVERIFIED, OUTCOME.INDETERMINATE, OUTCOME.OBSERVED_DESIRED_STATE,
    OUTCOME.CHANGED_WITH_SIDE_EFFECT,
]);

export function makeItem(kind, id, extra = {}) {
    return { targetKind: kind, targetId: id, outcome: OUTCOME.PREVIEW, detail: '', ...extra };
}

/**
 * Roll per-target outcomes into a headline that never reads kinder than its rows.
 * Precedence, first match wins: PREVIEW_ONLY (nothing written, some row would be), UNCERTAIN, PARTIAL (a verified
 * target next to a failed or refused one), FAILED, REFUSED, VERIFIED, NO_CHANGE.
 */
export function summarize(items) {
    const counts = {};
    for (const o of Object.values(OUTCOME)) counts[o] = 0;
    for (const it of items) counts[it.outcome] = (counts[it.outcome] ?? 0) + 1;
    const wrote = items.some((it) => OUTCOMES_WITH_WRITE.has(it.outcome) && it.notSent !== true);
    const uncertain = items.some((it) => OUTCOMES_UNCERTAIN.has(it.outcome));
    const failed = counts[OUTCOME.FAILED] > 0;
    const verified = counts[OUTCOME.VERIFIED_SUCCESS] > 0;
    const refused = counts[OUTCOME.STATE_CONFLICT] > 0;
    let overall;
    // A run that wrote nothing and shows rows that WOULD change is a preview, even next to rows that need no change or that a run
    // would refuse (a STATE_CONFLICT the preview already found). An executed run has no PREVIEW row left, so this is only a preview.
    if (!wrote && counts[OUTCOME.PREVIEW] > 0
        && counts[OUTCOME.PREVIEW] + counts[OUTCOME.NO_CHANGE_NEEDED] + counts[OUTCOME.STATE_CONFLICT] === items.length) overall = 'PREVIEW_ONLY';
    else if (uncertain) overall = 'UNCERTAIN';
    else if ((failed || refused) && verified) overall = 'PARTIAL';
    else if (failed) overall = 'FAILED';
    else if (refused) overall = 'REFUSED';
    else if (verified) overall = 'VERIFIED';
    else overall = 'NO_CHANGE';
    return { overall, counts, wroteToPlatform: wrote };
}
