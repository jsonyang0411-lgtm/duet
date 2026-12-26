// 数据中心: what a block's numbers MEAN — the statistics date and window, the time zone, the unit of each metric, the comparison period, and what a missing figure is. Pure (the
// unit reference is read once from reference/datacenter-metrics.json, which tools/extract-metrics.mjs generates from the page code).
//
// Everything below was read from the page's own code AND checked against data (docs/VALIDATION.md §二十七); where it was only read, or only inferred, it says so.
//
//   * TREND DAYS. A trend block has one row per day of the window — except that of recent_1, which is the last 7 days ending on it (a custom window of one day is one row), and that of a
//     calendar MONTH (customer service): 12 monthly rows (dtm "YYYY-MM") of the last 12 complete months, whichever month was asked (the same 2025-09…2026-08 for 2025-06 and 2026-09),
//     its statistics date the last complete month's end.
//   * STATISTICS DATE. `statisticsDate` is YYYYMMDD, the LAST DAY the answer covers (a real-time block answers a time of day instead). recent_N is the N days ending on it — yesterday
//     at the latest: today is never in it — (the page's own window function, module 49205 `Ne`: `[date − (N−1) days, date]`); a custom A..B ends on B (statisticsDate == B, 4 of 4).
//     A calendar week or month (the customer-service page: dateType 4 / 5 with `date`) covers the whole calendar span, also the days that have not happened yet: its overall block
//     answers the LAST DAY WITH DATA (the span's end, or yesterday when the span is still running), its trend block the span's end (the current week: 20260928 and 20261004 on the
//     same day) — and the trend shows 0, not null, for the days that have not happened, so a 0 there is padding, not a measurement (periodOf marks those days).
//   * TIME ZONE. Beijing (Asia/Shanghai). The real-time block's statisticsDate is a time of day and it was the Beijing clock (15:55 when Beijing was 15:55, not 07:55 UTC). The DAY BOUNDARY
//     is Beijing's too, for the refund-by-refund-time figures: a refund that succeeded at 2026-09-07 00:09:12 Beijing (09-06 16:09 UTC) is on 09-07 in the daily trend — the after-sales
//     list by Beijing day gives 1, 1, 1 refunds on 09-05, 09-06, 09-07 and the trend the same; by UTC day it would be 1, 2, 0. The payment-time figures match the order list by Beijing day
//     on all 5 paid days of the account, but every payment falls between 08:00 and 23:59 Beijing, where the Beijing and the UTC day are the same date — so for payment time the boundary was
//     not separated from UTC.
//   * MONEY. The page's type `money` (and `bigMoney`, the same shown in 万/亿) prints the number as it is with a ¥: the unit is 元. Checked: payGmv of a day equals the sum of
//     the orders' actualPaid (元) of the orders paid that day, on 5 of 5 paid days. (The platform's own definition text says 支付金额 includes platform discounts; the account's orders
//     do not separate those from actualPaid, so what is inside actualPaid was not checked.)
//   * RATIOS. The page's type `percent` multiplies by 100 and adds %: the number is a FRACTION OF 1. Checked: on the one day with refunds, payRefundRate is the refunded orders over the
//     paid orders of the same answer. `ratio` (环比) and `proportion` are fractions of 1 too (ratio −0.25 = −25%; proportion 3.5 = 350%).
//   * COMPARISON. A summary cell may carry `ratio` (环比), `lastData` and `proportion`; the block's meta says which (`extendMetrics`). lastData is the value of the previous window of
//     the same length immediately before the window (recent_1: the day before; recent_7: the 7 days before; a custom window of L days: the L days before it) — 14 of 14 cells, by
//     reading that window separately; and ratio = value / lastData − 1 (13 of 13 cells with a base). The page labels it 较前 N 日 (module 68261 `iA`). `proportion` is a share of the
//     block's total for the same measure where the block has one (a channel's goodsUv over the block's goodsUv: 4 of 4 share cells checked) — for a rate it is 1 or null, for a refund total it is against payGmv — so it is
//     passed through and not interpreted. A TREND row's ratio (only arkSellerOverallSumDataTrend has any) is NOT day-over-day (19 of 182 agree) and its base was not established.
//   * ROLLING vs CUSTOM. A custom window is NOT the same as a rolling window over the same days for a DISTINCT count (visitors, people who added to cart, distinct refunded items — the
//     platform's own note says 去重 — and the click and conversion rates built on visitors) or an average duration: the custom window ADDS UP the days' counts (4 of 4 visitor / cart metrics:
//     custom = the sum of the 7 daily values; the rolling recent_7 value is smaller because a person who came on two days is one visitor, not two). Additive metrics (amounts, order and
//     item counts, views) are the same either way. The comparison follows the mode: read custom against custom, the previous window read as a custom range agrees on every cell
//     (119 of 119 ratios, 10 of 10 lastData, 16 summary blocks of 10 views); a rolling window's ratio against a custom read of the previous window agrees on the additive metrics only.
//   * MISSING vs ZERO. In these blocks a declared column is always in the row (3790 of 3790 metric cells, 270 of 270 dimension cells): `value: null` is "the platform has no figure" (the
//     page prints "-"), 0 is a zero (the page prints 0). null is what a rate is when its denominator is 0 (cardPayRefundRate with cardPayGmv 0), what a channel with no data at all is
//     (note* is null where card* is 0) and — for a whole summary — what a window with NO rows is: the account's days before its first data (2026-08-20…09-01) have every figure null in a
//     1-day summary, while 09-02…09-04 (visitors, no sales) have payGmv 0. A TREND fills the days it has no rows for with 0 (the same 13 days: trend 0, summary null), so an all-zero trend
//     row is a measured zero or a filled one and only that day's summary tells (this file lists such rows). Neither null nor 0 is ever turned into the other here.
//   * UNIT OF A METRIC. From the platform's own declaration in the block meta (`extendAttributes.unit` / `.valueType`), else the display type the page code declares for that key (when
//     its declarations agree, ≥ 90%), else a unit established by reconciling the block with another module (reference/datacenter-verified-units.json, each with its evidence), else `null`. A metric none of them covers has NO unit here (of the 815 numeric metrics of the 59 blocks the pages read: 20 by the platform's meta, 479 by the page code, 4 by reconciliation, 312 without a unit). For those a hint from the
//     platform's own column name is given, marked inferred (on the 159 distinct metrics whose type the page does declare the same rules agree 159 of 159 — the set they were tuned on).

import fs from 'node:fs';
import { XhsError, usageError } from '../errors.mjs';
import { addDays, isCalendarDate, todayInShanghai } from '../dates.mjs';

export const TIMEZONE = 'Asia/Shanghai';

/**
 * The display types of a metric (the page enum `Zn`, data-centre chunk 402 module 31809) and what each means as a unit. `money` prints the number as is with a ¥ (module 16465 `u`, `nd`:
 * prefix "¥"); `percent` prints value × 100 with a % (`c`); durations print the number with h / mins / s (`Eh`), and `second2DHMS` breaks a number of SECONDS into days, hours, minutes.
 */
export const UNIT_TYPES = Object.freeze({
    money: Object.freeze({ unit: 'yuan', label: '元', kind: 'money' }),
    percent: Object.freeze({ unit: 'fraction', label: '1 = 100%', kind: 'ratio' }),
    count: Object.freeze({ unit: 'count', label: '计数', kind: 'count' }),
    hour: Object.freeze({ unit: 'hour', label: '小时', kind: 'duration' }),
    minute: Object.freeze({ unit: 'minute', label: '分钟', kind: 'duration' }),
    second: Object.freeze({ unit: 'second', label: '秒', kind: 'duration' }),
    second2DHMS: Object.freeze({ unit: 'second', label: '秒', kind: 'duration' }),
    origin: Object.freeze({ unit: null, label: '原样', kind: 'origin' }),
});
/** The unit the platform itself declares in a metric's meta (`extendAttributes.unit`; seen: "h"), and the page's own short forms (`Eh`: hour h, minute mins, second s). */
const META_UNITS = Object.freeze({ h: 'hour', min: 'minute', mins: 'minute', m: 'minute', s: 'second' });

const REFERENCE_URL = new URL('../../reference/datacenter-metrics.json', import.meta.url);
const VERIFIED_URL = new URL('../../reference/datacenter-verified-units.json', import.meta.url);
let reference = null;
let verified = null;
/** The metric reference generated from the page code (tools/extract-metrics.mjs). */
export function metricReference() {
    if (reference === null) reference = JSON.parse(fs.readFileSync(REFERENCE_URL, 'utf8'));
    return reference;
}
/** Units established by reconciling a block with another module of this tool, each with its evidence (reference/datacenter-verified-units.json, hand-maintained). */
export function verifiedUnits() {
    if (verified === null) verified = JSON.parse(fs.readFileSync(VERIFIED_URL, 'utf8'));
    return verified;
}

/**
 * A guess of a metric's kind from the platform's own column NAME — labelled inferred wherever it is shown. Rules in this order: 占比 / 比例 / 率 → ratio; 时长 → duration;
 * 金额 / GMV / 客单价 / 单价 / 费用 / 收入 / 佣金 → money; 数 / 量 / 件 / 次 / 人 → count. The order matters: 支付金额占比 is a ratio although it names an amount.
 */
export function nameHint(name) {
    const n = String(name ?? '');
    if (/占比|比例|率/.test(n)) return 'ratio';
    if (/时长/.test(n)) return 'duration';
    if (/金额|GMV|客单价|单价|费用|收入|佣金/.test(n)) return 'money';
    if (/数|量|件|次|人/.test(n)) return 'count';
    return null;
}

/**
 * What a column is and, for a metric, its unit and where that comes from: the platform's own declaration in the meta (`extendAttributes.unit` / `.valueType`), else the display type the
 * page code declares for that key (the reference; only when the declarations agree), else nothing — `unit: null`, with a name hint marked inferred. A column whose cells hold text is
 * text whatever its meta says (sellerSearchQueryListV2 declares its search word as `valueType: number`).
 * @param {{key: string, name?: string, valueType?: string, extendAttributes?: object, extendMetrics?: string[]}} meta
 * @param {'metric'|'dimension'} role
 * @param {{text?: boolean, nested?: boolean}} observed  what the cells of the column actually held
 */
export function columnInfo(meta, role = 'metric', observed = {}, ref = metricReference(), reconciled = verifiedUnits()) {
    const base = { key: meta.key, name: meta.name ?? null, role, valueType: meta.valueType ?? null };
    const comparison = Array.isArray(meta.extendMetrics) ? meta.extendMetrics : [];
    if (observed.nested) return { ...base, kind: 'nested', type: null, unit: null, label: null, source: null, comparison };
    if (observed.text || meta.valueType === 'string') return { ...base, kind: 'text', type: null, unit: null, label: null, source: null, comparison };
    if (role === 'dimension') return { ...base, kind: 'label', type: null, unit: null, label: null, source: null, comparison };
    const declared = META_UNITS[meta.extendAttributes?.unit] ?? (meta.extendAttributes?.valueType === 'percent' ? 'percent' : null);
    const t = declared ?? ref?.resolved?.[meta.key] ?? null;
    if (t && UNIT_TYPES[t]) {
        const u = UNIT_TYPES[t];
        return { ...base, kind: u.kind, type: t, unit: u.unit, label: u.label, source: declared ? 'platform meta' : 'page code', comparison };
    }
    const r = reconciled?.metrics?.[meta.key];
    if (r && UNIT_TYPES[r.type]) {
        const u = UNIT_TYPES[r.type];
        return { ...base, kind: u.kind, type: r.type, unit: u.unit, label: u.label, source: 'reconciliation', evidence: r.evidence, comparison };
    }
    const hint = nameHint(meta.name);
    return { ...base, kind: 'number', type: null, unit: null, label: null, source: null, ...(hint ? { unitHint: { kind: hint, basis: 'the column name', inferred: true } } : {}), comparison };
}

// ── periods ──

/** The periods every rolling view takes: the page's recent_1 / recent_7 / recent_30 (dateType 1 / 2 / 3), or a custom day range. Other dateTypes exist (14, 90, 180, week, month …) and some blocks answer them with a server error. */
export const DATE_MODES = Object.freeze({
    recent_1: Object.freeze({ dateType: 1, days: 1, label: '近1日', compared: '较前 1 日' }),
    recent_7: Object.freeze({ dateType: 2, days: 7, label: '近7日', compared: '较前 7 日' }),
    recent_30: Object.freeze({ dateType: 3, days: 30, label: '近30日', compared: '较前 30 日' }),
});
const MAX_CUSTOM_DAYS = 366;

/** `--date`: recent_1 | recent_7 | recent_30 | YYYY-MM-DD..YYYY-MM-DD → the filter fields, in the page's key order; `now` too where the page offers it (the live list). */
export function dateFilter(text = 'recent_7', { allowNow = false } = {}) {
    const s = String(Array.isArray(text) ? text[text.length - 1] : text);
    if (s === 'now' && allowNow) return { dateSelectType: 'now', dateType: -1 };
    if (Object.hasOwn(DATE_MODES, s)) return { dateSelectType: s, dateType: DATE_MODES[s].dateType };
    const m = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(s);
    if (m) {
        if (!isCalendarDate(m[1]) || !isCalendarDate(m[2])) throw usageError(`--date ${s}: both ends must be real calendar days`);
        if (m[2] < m[1]) throw usageError(`--date ${s}: the end is before the start`);
        if ((Date.parse(m[2]) - Date.parse(m[1])) / 86400000 + 1 > MAX_CUSTOM_DAYS) throw usageError(`--date ${s}: at most ${MAX_CUSTOM_DAYS} days`);
        return { dateType: 0, dateSelectType: 'custom', startDate: m[1], endDate: m[2] };
    }
    throw usageError(`--date must be ${Object.keys(DATE_MODES).join(' | ')} | YYYY-MM-DD..YYYY-MM-DD (the other periods the pages have — 14, 90 or 180 days, week, month — are not read here: some blocks answer them with a server error)`);
}

/** The Monday of the calendar week that holds `day` (the customer-service page sends the week by its Monday). */
export function mondayOf(day) {
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    return addDays(day, -((dow + 6) % 7));
}

/** The customer-service page's calendar periods: `week` → {dateSelectType:'week', dateType:4, date: Monday}; `month` (YYYY-MM) → {dateType:5, date: the 1st}, as the page sends them. */
export function calendarFilter({ week, month }, now = new Date()) {
    if (week !== undefined && month !== undefined) throw usageError('give --week or --month, not both');
    if (month !== undefined) {
        if (!/^\d{4}-\d{2}$/.test(String(month)) || !isCalendarDate(`${month}-01`)) throw usageError(`--month must be YYYY-MM (got "${month}")`);
        return { dateType: 5, date: `${month}-01` };
    }
    const day = week === undefined ? todayInShanghai(now) : String(week);
    if (!isCalendarDate(day)) throw usageError(`--week must be a day YYYY-MM-DD in the week (got "${week}")`);
    return { dateSelectType: 'week', dateType: 4, date: mondayOf(day) };
}

/** "20260928" → { date: "2026-09-28" }; a time of day ("15:55:38", the real-time block) → { time }; anything else null. */
export function parseStatisticsDate(text) {
    const s = String(text ?? '');
    const d = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (d) { const iso = `${d[1]}-${d[2]}-${d[3]}`; return isCalendarDate(iso) ? { date: iso } : null; }
    return /^\d{2}:\d{2}:\d{2}$/.test(s) ? { time: s } : null;
}

const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000 + 1;
/** Every day from `start` to `end`, YYYY-MM-DD. */
export const dayList = (start, end) => Array.from({ length: daysBetween(start, end) }, (_, i) => addDays(start, i));
const monthEnd = (first) => addDays(new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 1)).toISOString().slice(0, 10), -1);

/** The last day the platform can have data for: yesterday, in Beijing (the statistics are refreshed daily). */
export const lastDataDay = (now = new Date()) => addDays(todayInShanghai(now), -1);

/**
 * The window a block covers and the one its comparison uses. `filterMap` is what was asked, `statisticsDate` what the answer says it covers up to. recent_N: [date − (N−1), date] and the N
 * days before that; custom A..B: [A, B] and the same number of days before A; week / month: the calendar span (its comparison — the span before — was not checked: the account has no
 * customer-service data). `notYetAvailable` lists the days of the window after the last day with data; `problems` what does not add up (a statistics date that is not the window's end
 * nor the last day with data, one that is not a date, one in the future).
 */
export function periodOf(filterMap, statisticsDate, now = new Date(), blockType = null) {
    const parsed = parseStatisticsDate(statisticsDate);
    const last = lastDataDay(now);
    const problems = [];
    if (filterMap?.dateType === -1) {
        // real time (the live list's default, `now`): today so far, as of the time of day the answer states — no window to compare, no trend days
        const today = todayInShanghai(now);
        if (!parsed?.time) problems.push(`the statistics date ${statisticsDate} of a real-time block is not a time of day`);
        return { mode: 'now', days: 1, statisticsDate: parsed, asOf: parsed?.time ?? null, window: { start: today, end: today }, trendWindow: null, trendMonths: null, comparedWith: null, notYetAvailable: [], problems };
    }
    let mode;
    let start;
    let end;
    let days;
    if (filterMap?.dateType === 0 && filterMap?.dateSelectType === 'custom') {
        mode = 'custom';
        start = filterMap.startDate;
        end = filterMap.endDate;
    } else if (filterMap?.dateType === 4 || filterMap?.dateType === 5) {
        mode = filterMap.dateType === 4 ? 'week' : 'month';
        start = filterMap.date;
        end = mode === 'week' ? addDays(start, 6) : monthEnd(start);
    } else {
        const key = Object.keys(DATE_MODES).find((k) => DATE_MODES[k].dateType === filterMap?.dateType);
        if (!key) throw new XhsError('SCHEMA_MISMATCH', `no period is defined for dateType ${filterMap?.dateType}`);
        mode = key;
        days = DATE_MODES[key].days;
        if (!parsed?.date) {
            problems.push(`the statistics date ${statisticsDate} is not a day`);
            return { mode, days, statisticsDate: parsed, window: null, trendWindow: null, trendMonths: null, comparedWith: null, notYetAvailable: [], problems };
        }
        end = parsed.date;
        start = addDays(end, -(days - 1));
    }
    days = daysBetween(start, end);
    // A month's trend is the last 12 complete months, whichever month was asked; its statistics date the last complete month's end.
    const lastMonthEnd = addDays(`${todayInShanghai(now).slice(0, 7)}-01`, -1);
    const trendMonths = mode === 'month' && blockType === 'time_line' ? Array.from({ length: 12 }, (_, i) => monthsBefore(lastMonthEnd.slice(0, 7), 11 - i)) : null;
    if (mode === 'custom' || mode === 'week' || mode === 'month') {
        const expected = trendMonths ? [lastMonthEnd] : end > last ? [end, last] : [end];
        if (!parsed?.date) problems.push(`the statistics date ${statisticsDate} is not a day`);
        else if (!expected.includes(parsed.date)) problems.push(`the statistics date ${statisticsDate} is neither ${trendMonths ? `the last complete month's end (${lastMonthEnd})` : `the end of the ${mode} window (${end})${end > last ? ` nor the last day with data (${last})` : ''}`}`);
    } else if (parsed.date > last) {
        problems.push(`the statistics date ${statisticsDate} is after the last day with data (${last})`);
    }
    const prevEnd = addDays(start, -1);
    const comparedWith = mode === 'week' || mode === 'month' ? null : {
        label: mode === 'custom' ? `较前 1 周期（${days} 日）` : DATE_MODES[mode].compared, start: addDays(prevEnd, -(days - 1)), end: prevEnd,
    };
    // The trend of a one-day window (recent_1) is the last 7 days ending on it; of any other window, the window's own days (a custom window of 1, 2, 3, 7, 31 or 120 days: exactly those days).
    const trendWindow = trendMonths ? null : mode === 'recent_1' ? { start: addDays(end, -6), end } : { start, end };
    return { mode, days, statisticsDate: parsed, window: { start, end }, trendWindow, trendMonths, comparedWith, notYetAvailable: dayList(start, end).filter((d) => d > last), problems };
}

/** "2026-08" minus n months. */
function monthsBefore(ym, n) {
    const index = Number(ym.slice(0, 4)) * 12 + (Number(ym.slice(5, 7)) - 1) - n;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** The mode a filterMap asks for, without an answer: recent_N, custom, week, month or now (for a block that never states its statistics date). */
export function modeOf(filterMap) {
    if (filterMap?.dateType === -1) return 'now';
    if (filterMap?.dateType === 0 && filterMap?.dateSelectType === 'custom') return 'custom';
    if (filterMap?.dateType === 4) return 'week';
    if (filterMap?.dateType === 5) return 'month';
    const key = Object.keys(DATE_MODES).find((k) => DATE_MODES[k].dateType === filterMap?.dateType);
    if (!key) throw new XhsError('SCHEMA_MISMATCH', `no period is defined for dateType ${filterMap?.dateType}`);
    return key;
}

/** The filter that reads the comparison window of a rolling or custom period as a custom range (used to CHECK a block's lastData and ratio against a separate read). */
export function previousWindowFilter(period) {
    if (!period?.comparedWith) return null;
    return { dateType: 0, dateSelectType: 'custom', startDate: period.comparedWith.start, endDate: period.comparedWith.end };
}

// ── cells ──

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** Two ratios agree when they differ by at most 0.0006 plus 0.2% of the platform's figure (it rounds to about 4 places). */
export const agrees = (expected, actual) => Math.abs(expected - actual) <= 0.0006 + Math.abs(actual) * 0.002;

/**
 * The comparison of one cell: ratio (环比) must be value / lastData − 1 when all three are numbers and lastData is not 0. Returns null when there is nothing to check, else { ok, expected }.
 */
export function ratioCheck(cell) {
    if (!cell || typeof cell !== 'object' || !finite(cell.value) || !finite(cell.lastData) || !finite(cell.ratio) || cell.lastData === 0) return null;
    const expected = cell.value / cell.lastData - 1;
    return { ok: agrees(expected, cell.ratio), expected };
}

/** The text a result carries so a reader need not look it up: each statement is what the module header says, in the words of the result. */
export const SEMANTICS = Object.freeze({
    statisticsDate: 'YYYYMMDD, the last day the answer covers; a recent_N window is the N days ending on it (yesterday at the latest — today is never in it); a custom A..B ends on B; a calendar week or month (customer service) covers the whole span, days that have not happened included',
    timezone: `${TIMEZONE}: statistics days are Beijing calendar days (the real-time block answers a Beijing time of day). The day boundary is Beijing's for refund time (a refund at 00:09 Beijing on 09-07 is on 09-07, not on the UTC day 09-06); for payment time it was not separated from UTC by the account's data: all its payments fall between 08:00 and 23:59 Beijing, where both zones have the same date`,
    money: '元 (yuan): the number is the amount as is — the page prints it with ¥ and no division (checked: a day\'s payGmv equals the sum of the orders\' actualPaid, in 元, of the orders paid that Beijing day, 5 of 5 days). Only for a metric whose unit is known (columns[].unit); the platform\'s own text says 支付金额 includes platform discounts',
    ratio: 'a fraction of 1 (0.25 = 25%): the page multiplies by 100 and adds % (checked: on the one day with refunds, payRefundRate is the refunded orders over the paid orders of the same answer). ratio (环比) and proportion are fractions of 1 too',
    comparison: 'lastData is the value of the previous window of the same length immediately before the window; ratio (环比) = value / lastData − 1 (the page labels it 较前 N 日). A cell without lastData still has a ratio: its base is not shown (--check-comparison reads the previous window and checks it). A trend row\'s ratio is not day-over-day and its base was not established; proportion is passed through, not interpreted',
    windows: 'a custom window is not a rolling window over the same days for a distinct count (visitors, people who added to cart, distinct refunded items, and the rates built on them) or an average duration: custom adds the days\' counts up, rolling counts each person once. Amounts, order and item counts, views are the same either way. Compare a custom window with a custom window, a rolling one with a rolling one',
    missing: 'value null = the platform has no figure (the page prints "-"): a rate whose denominator is 0, a channel with no data at all, or every figure of a summary whose window has no rows; 0 = a real zero. A declared column is always in the row; neither is turned into the other. A trend fills the days it has no rows for with 0 (that day\'s 1-day summary is null), so an all-zero trend row may be a measured zero or a filled one (zeroRows); the days of a calendar week or month that have not happened show 0 too — padding, not a measurement (period.notYetAvailable)',
    unit: 'a metric\'s unit is what the platform declares in the block meta, else the display type the page code declares for that key, else one established by reconciling the block with another module (source "reconciliation", with its evidence); a metric none of them covers has unit null and, at most, a name hint marked inferred — never a guess presented as a unit',
});
