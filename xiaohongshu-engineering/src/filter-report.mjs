// The report a filtered list gives about its own filters (result.filtersChecked): for each filter the caller asked for, what it was
// checked against, how many rows it could be checked on, and — for what could NOT be checked — why. The platform silently drops
// a filter it does not understand, so a result must never look "checked" when nothing was: an empty answer checks nothing, a
// row without the field a filter is judged on is not checked on it, and a rule that is only partly known is `partial`.
// Pure; used by the coupon, activity, promotion and stock lists (docs/VALIDATION.md §二十三, §二十四).

import { XhsError } from './errors.mjs';

/**
 * Why a filter could not be checked against a row — or at all. The platform silently ignores a filter it does not understand, so
 * a result that was not checked must say so and say why; `filtersChecked` never lists a filter as checked when no row was.
 * Each reason is a stable key with its words.
 */
export const UNVERIFIABLE = Object.freeze({
    no_rows: 'the answer has no rows: a filter the platform ignored cannot be told from a real empty result',
    field_missing: 'the row does not carry the field this filter is judged on',
    relative_use_window: 'the coupon is valid for a number of days after each claim (use_time_type 2): it has no fixed use window to compare',
    long_time_valid: 'the coupon is valid long-term (long_time_valid): it has no end to compare',
    no_window: 'the row has no usable start and end for this window (absent or 0)',
    no_row_check: 'no rule exists to check the rows of this list against this filter (no row of it has ever been seen, or the values of the filter are undocumented)',
});

/** A filter's report: what was asked, the rule rows are held to, how many rows it was applied to, and what could not be checked. */
export function filterEntry(filter, asked, rule, strength = 'exact') {
    return { filter, asked, rule, strength, rows_checked: 0, rows_unverifiable: 0, unverifiable: [], verdict: 'unverified' };
}

/** One row this filter could not be checked on. Rows with the same reason and detail are counted together. */
export function unverifiedRow(entry, reason, detail = UNVERIFIABLE[reason]) {
    entry.rows_unverifiable += 1;
    const hit = entry.unverifiable.find((u) => u.reason === reason && u.detail === detail);
    if (hit) hit.rows += 1;
    else entry.unverifiable.push({ reason, detail, rows: 1 });
}

/**
 * The verdict of a filter once every row has been through it: `verified` (every returned row was held to the exact rule),
 * `partial` (some rows could not be checked, or only a weaker rule exists), `unverified` (no row was checked — an empty answer
 * included, which is listed as a reason of its own).
 */
export function settle(entry, rowCount) {
    if (rowCount === 0) entry.unverifiable.push({ reason: 'no_rows', detail: UNVERIFIABLE.no_rows, rows: 0 });
    entry.verdict = entry.rows_checked === 0 ? 'unverified' : entry.rows_unverifiable > 0 || entry.strength !== 'exact' ? 'partial' : 'verified';
    return entry;
}

/**
 * A filter that sends more than one condition, only some of which the rows can be held to (stock way "normal" sends two, and the
 * rows are checked on one): the entry is at most `partial`, and the condition left unchecked is listed with its reason on every row
 * it applies to — it is not "verified" because the half that could be checked passed. Call it on an entry that has been settled.
 */
export function uncheckedCondition(entry, rowCount, detail, reason = 'no_row_check') {
    entry.strength = 'partial';
    entry.unverifiable.push({ reason, detail, rows: rowCount });
    entry.verdict = entry.rows_checked === 0 ? 'unverified' : 'partial';
    return entry;
}

/**
 * The filters of a list whose rows are never checked against them — no row of it has ever been seen, or the values of the filter
 * are undocumented — reported as what they are: asked, and unverified, with the reasons. `asked` is [{ filter, asked }].
 */
export function unverifiedFilters(asked, rowCount, detail = UNVERIFIABLE.no_row_check) {
    return asked.map(({ filter, asked: value }) => {
        const e = filterEntry(filter, value, null, null);
        e.rows_unverifiable = rowCount;
        e.unverifiable.push({ reason: 'no_row_check', detail, rows: rowCount });
        return settle(e, rowCount);
    });
}

/**
 * A filter judged on ONE field of each row (`field`): a row that has it must satisfy `holds` — one that does not means the platform
 * did not apply the filter, an error, not a smaller list — and a row without it is not checked on it, and says so. Same report as
 * checkCouponRows: one entry, verdict verified / partial / unverified (an empty answer is unverified, with its reason).
 */
export function checkFieldFilter(rows, { filter, asked, rule, field, holds, describe }) {
    const entry = filterEntry(filter, asked, rule);
    for (const row of rows) {
        const v = row?.[field];
        if (v === undefined || v === null) { unverifiedRow(entry, 'field_missing', `${field} is absent`); continue; }
        if (!holds(v)) {
            throw new XhsError('SCHEMA_MISMATCH', `the list returned a row that does not satisfy ${describe}; the platform did not apply that filter`,
                { hint: `${field} of the row is ${JSON.stringify(v)}. Nothing was returned.` });
        }
        entry.rows_checked += 1;
    }
    return settle(entry, rows.length);
}
