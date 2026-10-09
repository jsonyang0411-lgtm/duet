// The day charts of the 罗盘 pages that answer a long series with the window marked inside it (product-flow-trend, account-trade-trend …): one point a day, the labels "MM/DD", and an `extra`
// that names POSITIONS in the series (as text): begin_date / end_date for the requested window and focused_begin_date / focused_end_date for the range the page compares.
//
// What two captures showed (2026-09-28): the series ENDS at the window's last day, the labels are consecutive days, and extra.end_date is the last position, extra.begin_date the position of the
// window's first day. The series is not of one fixed length across pages — the product exposure chart held 90 days (labels from 06/30), the account chart 119 (from 06/01), each with the
// window of its request (7 and 30 days) at its end — and the rule that sets the start is not known. So the length is not assumed: it is the common length of the lines, it must put the
// window exactly where extra says, and every label must be the day its position stands for, counted back from the window's last day. That is what a chart of another shape (another
// granularity, a window moved, a shifted series) breaks, and it is refused as SCHEMA_MISMATCH. Focused range: it ends with the window and does not start after it (in the two captures it was
// the window and the days before it: 7 before a 7-day window, 15 before a 30-day one; that rule is not assumed either).

import { mismatch } from './analysis-common.mjs';

/** The shortest and longest series accepted: the window and the days before it it is compared with at the least; a year and a bit at the most. */
export const MIN_DAYS = 14;
export const MAX_DAYS = 400;

/** The `count` days ending at `end` (YYYY-MM-DD), as YYYY-MM-DD, oldest first. */
export function daysEndingAt(end, count) {
    const last = Date.parse(`${end}T00:00:00Z`);
    return Array.from({ length: count }, (_, i) => new Date(last - (count - 1 - i) * 86400e3).toISOString().slice(0, 10));
}
export const mmdd = (day) => `${day.slice(5, 7)}/${day.slice(8, 10)}`;

/** A position in the series as the answer writes it: a whole number as text. */
function position(extra, key, count, what) {
    const v = extra[key];
    if (typeof v !== 'string' || !/^(0|[1-9]\d{0,3})$/.test(v)) throw mismatch(what, `extra.${key} is ${v === undefined ? 'missing' : 'not a position (a whole number as text)'}`);
    const n = Number(v);
    if (n >= count) throw mismatch(what, `extra.${key} points past the ${count} days the series holds`);
    return n;
}

/**
 * The days of a series of `count` points for the window `w` ({ begin, end }), checked against `extra` (an object with the four positions as text): { dates, begin, end, focusBegin, focusEnd }.
 * dates[i] is the day of point i (counted back from the window's last day). Refused: a count outside MIN_DAYS … MAX_DAYS, a position past the series, extra.begin_date / end_date not at the
 * requested window's first / last day, a focused range that does not end with the window or starts after it.
 */
export function chartDays(extra, count, w, what) {
    if (!Number.isInteger(count) || count < MIN_DAYS || count > MAX_DAYS) throw mismatch(what, `the series holds ${count} points; ${MIN_DAYS} to ${MAX_DAYS} days were expected`);
    if (extra === null || typeof extra !== 'object' || Array.isArray(extra)) throw mismatch(what, '"extra" is missing or not an object');
    const dates = daysEndingAt(w.end, count);
    const begin = position(extra, 'begin_date', count, what);
    const end = position(extra, 'end_date', count, what);
    const focusBegin = position(extra, 'focused_begin_date', count, what);
    const focusEnd = position(extra, 'focused_end_date', count, what);
    if (dates[begin] !== w.begin || dates[end] !== w.end) throw mismatch(what, `extra.begin_date / end_date point at ${dates[begin]} / ${dates[end]}, not at the requested window ${w.begin} … ${w.end}`);
    if (focusEnd !== end || focusBegin > begin) throw mismatch(what, 'the focused range does not end with the window or starts after it');
    return { dates, begin, end, focusBegin, focusEnd };
}

/** Every label of a line must be the day its place in the series says ("MM/DD" of dates[i]); `what` names the line. */
export function checkLabels(labels, dates, what) {
    labels.forEach((l, i) => {
        if (l !== mmdd(dates[i])) throw mismatch(what, `point ${i} is labelled ${String(l).slice(0, 10)}, not the day ${mmdd(dates[i])} its place in the series says`);
    });
}
