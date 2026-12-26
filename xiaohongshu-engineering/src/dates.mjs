// Calendar dates as the 千帆 pages use them: YYYY-MM-DD days in Beijing time. Pure.
//
// The pages compute windows with dayjs in the operator's browser. dayjs().add(-6, 'month') clamps the day to the
// target month's last day (2026-08-31 → 2026-02-28), where plain Date arithmetic rolls over (→ 2026-03-03), so
// month arithmetic here clamps like dayjs. A string only counts as a date when that day exists (2026-02-30 and
// 2026-04-31 are refused, not rolled over).

import { usageError } from './errors.mjs';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Is this a YYYY-MM-DD day that exists on the calendar? */
export function isCalendarDate(text) {
    const m = DAY.exec(String(text));
    if (!m) return false;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

/** The option value if it is a real calendar day, else a usage error naming the option. */
export function checkDate(name, text) {
    if (!isCalendarDate(text)) throw usageError(`--${name} must be a real calendar day YYYY-MM-DD (got "${text}")`);
    return text;
}

const fmt = (y, m, d) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Add months like dayjs: keep the day, clamped to the target month's last day. */
export function addMonths(day, n) {
    const [y, m, d] = day.split('-').map(Number);
    const index = y * 12 + (m - 1) + n;
    const ty = Math.floor(index / 12);
    const tm = (index % 12) + 1;
    return fmt(ty, tm, Math.min(d, daysInMonth(ty, tm)));
}

export function addDays(day, n) {
    const t = new Date(`${day}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() + n);
    return t.toISOString().slice(0, 10);
}

/** Today in Beijing time. */
export function todayInShanghai(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** First and last millisecond of a Beijing day. */
export function beijingDayStart(day) {
    return Date.parse(`${day}T00:00:00.000+08:00`);
}
export function beijingDayEnd(day) {
    return Date.parse(`${day}T23:59:59.999+08:00`);
}

const TIME = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}):(\d{2})$/;
/**
 * A "YYYY-MM-DD HH:mm:ss" time as the order pages print it, as epoch ms — or null when the text is not one. These strings carry no zone; they are BEIJING time
 * (checked 2026-09-29 with a two-second window around an order's printed placed time: the window built in +08:00 found the order, the one built in UTC found none).
 */
export function beijingTimeMs(text) {
    const m = TIME.exec(typeof text === 'string' ? text : '');
    if (!m || !isCalendarDate(m[1]) || Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4]) > 59) return null;
    return Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.000+08:00`);
}
