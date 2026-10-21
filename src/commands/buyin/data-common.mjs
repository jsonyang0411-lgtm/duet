// Shared pieces of the 百应 数据 commands (data-operating, data-content, data-user, data-selection,
// data-financial-orders): answer checks that raise SCHEMA_MISMATCH, and the projections of the answer parts those
// pages have in common. Nothing here talks to a platform.
//
// What these pages have in common (captured 2026-09-28, each answer non-empty):
// - the envelope { st, code, msg, data, total, extra: { log_id, now } }; `total` is 0 on the pages' "data" and "list"
//   endpoints even next to a non-empty list, so it is never a row count there (it is reported as reportedTotal);
// - the summary answer (getOperatingData / getContentAssetData / getUserAssetData):
//   data.item_list  [{ type: int, name, value: "<display string, thousands separators>", unit: "" | "万" | "元", rise: bool,
//                      change: "<signed %>" | "-", hover }]
//   data.trend_list [{ name, trend_type: int, items: [{ time: "YYYYMMDD", num: "<digits>" }] }]  (seven days, not sorted by time)
//   data.period     [first, last]  (getOperatingData: "YYYY/MM/DD" and "YYYYMMDD"; the content and user summaries: two "YYYYMMDD")
//   and, on the operating page only, data.analysis_data { <name>: { val, level, rise, change, overstep, suggestion } };
// - the author ranking answer: data.author_list [{ author_info: { name, avatar, level, category, area, uid }, … }], the
//   page numbers the rows by position.
// Values in these answers are the platform's display strings ("9,999.99", "￥99.99", "-9.99%"); they are passed on as
// sent, never converted or summed, and a unit is only what the platform sends next to the value.
//
// Row contract (author rows, delivered products, financial orders, book shops): a row is checked against what EVERY captured row
// carried, so a renamed, dropped or retyped part is SCHEMA_MISMATCH and never a silent null. `shapeProblem` below is the checker:
// value columns must exist as keys (null, "" and 0 are values: only a missing key is a problem), containers must be objects, lists
// must be lists of objects where they hold objects. A part the captures show absent on some rows is optional: absent or null is
// fine and anything else must have the right type. Which keys are which is written in each command's header.

import { DyError, usageError } from '../../errors.mjs';
import { objectField, rowsField, totalField } from '../../read.mjs';

/** The window every 数据 page sent in the capture: time_range 2 (the page's default 近7天, seven days ending yesterday). */
export const TIME_RANGE = Object.freeze({ code: '2', label: '近7天' });

export function mismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

/** Every row must be an object and pass `problem(row)` (a string saying what is wrong, or null). */
export function checkRows(rows, field, what, problem) {
    rows.forEach((row, i) => {
        const p = !row || typeof row !== 'object' || Array.isArray(row) ? 'is not an object' : problem(row);
        if (p) throw mismatch(what, `row ${i} of "${field}" ${p}`);
    });
    return rows;
}

export const isText = (v) => typeof v === 'string';
export const isShown = (v) => typeof v === 'string' || typeof v === 'number';
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** The value as sent, or null when the answer does not carry it (a real 0, false or "" stays). */
export const sent = (v) => (v === undefined ? null : v);

/** "" is the platform saying "no value" (it hides a value it may not show); everything else is as sent. */
export const blankToNull = (v) => (v === undefined || v === '' ? null : v);

/** The object at `v`, or null (a missing or non-object part stays null, never `{}`). */
export const partOf = (v) => (isObject(v) ? v : null);

const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

function partProblem(v, path, want) {
    return v === undefined ? `has no "${path}" ${want}` : `has "${path}" as ${kindOf(v)}, not ${want === 'list' ? 'a list' : 'an object'}`;
}

function objectProblem(v, path, shape) {
    return isObject(v) ? shapeProblem(v, shape, path) : partProblem(v, path, 'object');
}

function listProblem(v, path, itemShape) {
    if (!Array.isArray(v)) return partProblem(v, path, 'list');
    if (!itemShape) return null;
    for (let i = 0; i < v.length; i += 1) {
        const p = objectProblem(v[i], `${path}[${i}]`, itemShape);
        if (p) return p;
    }
    return null;
}

/**
 * What is wrong with the object `v` against `shape`, as a message ending a "row N of …" sentence, or null when nothing is. The shape
 * says what every captured row carried; every part is optional in the shape itself:
 *   keys      value columns that must exist as keys: null, "" and 0 are values, only a missing key is a problem
 *   objects   { key: shape }  parts that must be objects of that shape
 *   lists     { key: shape | null }  parts that must be lists; with a shape every element must be an object of that shape
 *   optional  { key: shape }  parts the captures show absent on some rows: absent or null is fine, anything else must be an object of that shape
 *   optionalLists { key: shape | null }  lists the answers show absent on some rows: absent or null is fine, anything else must be a list (of that shape)
 * `path` names `v` in the message; nested parts read "a.b" and "a[2]". Extra keys are never a problem (--raw keeps them).
 */
export function shapeProblem(v, shape, path = '') {
    const at = (k) => (path ? `${path}.${k}` : k);
    const absent = (shape.keys ?? []).filter((k) => !Object.hasOwn(v, k));
    if (absent.length) return `has no ${absent.map((k) => `"${at(k)}"`).join(', ')}`;
    for (const [k, sub] of Object.entries(shape.objects ?? {})) {
        const p = objectProblem(v[k], at(k), sub);
        if (p) return p;
    }
    for (const [k, item] of Object.entries(shape.lists ?? {})) {
        const p = listProblem(v[k], at(k), item);
        if (p) return p;
    }
    for (const [k, item] of Object.entries(shape.optionalLists ?? {})) {
        if (v[k] === undefined || v[k] === null) continue;
        const p = listProblem(v[k], at(k), item);
        if (p) return p;
    }
    for (const [k, sub] of Object.entries(shape.optional ?? {})) {
        if (v[k] === undefined || v[k] === null) continue;
        const p = objectProblem(v[k], at(k), sub);
        if (p) return p;
    }
    return null;
}

/**
 * For the two endpoints whose `total` is a real row count (delivered products, financial orders): the rows read so far must not
 * outnumber it. The other 百应 endpoints answer 0 next to non-empty lists, so a total below the rows just read means it is not a
 * count in this answer, and a read that stops because "everything was read" would be wrong (complete: true).
 */
export function checkCounted(seen, total, what) {
    if (seen > total) throw mismatch(what, `"total" is ${total} but ${seen} rows have been read; it is not a row count in this answer`);
}

/** The name a code has in the page's table, or null: a code the table does not have keeps no invented name (and never a property of Object.prototype). */
export function nameOf(names, code) {
    return (typeof code === 'string' || typeof code === 'number') && Object.hasOwn(names, code) ? names[code] : null;
}

/** camelCase of a snake_case answer key. */
export const camel = (name) => String(name).replace(/_+([a-z0-9])/g, (_, c) => c.toUpperCase());

/** "2026/09/21", "20260921" or "2026-09-21" as "2026-09-21"; null for anything else (also for an impossible date). */
export function isoDay(s) {
    const m = /^(\d{4})[/-]?(\d{2})[/-]?(\d{2})$/.exec(String(s ?? ''));
    if (!m) return null;
    const day = `${m[1]}-${m[2]}-${m[3]}`;
    const at = Date.parse(`${day}T00:00:00Z`);
    return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === day ? day : null;
}

/** "2026/09/21 12:00:00" → "2026-09-21 12:00:00", "2026/09/30" → "2026-09-30", "-" or "" → null; anything else as sent. */
export function isoTime(s) {
    if (s === undefined || s === null || s === '' || s === '-') return null;
    return typeof s === 'string' && /^\d{4}\/\d{2}\/\d{2}( \d{2}:\d{2}:\d{2})?$/.test(s) ? s.replace(/\//g, '-') : s;
}

/** The trend / period items the summary and trend answers carry: `time` is a "YYYYMMDD" string, `num` a display value. */
export function trendItems(items, what, path) {
    return checkRows(items, path, what,
        (r) => (!isText(r.time) ? 'has no "time"' : !isShown(r.num) ? 'has no "num"' : null))
        .map((r) => ({ time: r.time, date: isoDay(r.time), num: r.num }));
}

/**
 * The period a summary answer names: [first, last] in the platform's own notations (getOperatingData: "2026/09/21" and "20260927";
 * the content and user summaries: two "YYYYMMDD" strings). `start` and `end` are the same days as ISO dates. The first end is the
 * first day of the trend on getOperatingData and the day before it on the other two (the captured trends covered seven days on all
 * three), so it is the platform's period as sent, not a promise about the trend.
 */
export function periodOf(period) {
    return { start: isoDay(period[0]), end: isoDay(period[1]), raw: period };
}

/** One metric card of a summary answer (item_list). `extra` names more keys to carry (selection's `overstep`). */
export function cardOf(it, extra = []) {
    return {
        type: it.type,
        name: it.name,
        value: it.value,
        unit: sent(it.unit),
        change: sent(it.change),
        rise: typeof it.rise === 'boolean' ? it.rise : null,
        ...Object.fromEntries(extra.map((k) => [camel(k), sent(it[k])])),
        hover: sent(it.hover),
    };
}

const CARD_PROBLEM = (r) => (!Number.isInteger(r.type) ? 'has no integer "type"' : !isText(r.name) ? 'has no "name"' : !isShown(r.value) ? 'has no "value"' : null);

/** The cards, trend lines, period and (with `analysis`) the analysis blocks of one summary answer, checked against the contract above. */
export function summaryOf(json, what, { analysis = false } = {}) {
    const data = objectField(json, 'data', what);
    const cards = checkRows(rowsField(data, 'item_list', what), 'item_list', what, CARD_PROBLEM).map((it) => cardOf(it));
    const trendRows = checkRows(rowsField(data, 'trend_list', what), 'trend_list', what,
        (r) => (!Number.isInteger(r.trend_type) ? 'has no integer "trend_type"' : !Array.isArray(r.items) ? 'has no "items" list' : null));
    const trends = trendRows.map((r, i) => ({
        trendType: r.trend_type, name: sent(r.name), items: trendItems(r.items, what, `trend_list[${i}].items`),
    }));
    const period = rowsField(data, 'period', what);
    if (period.length !== 2 || !period.every(isText)) throw mismatch(what, '"period" is not the two ends of the window');
    const out = { period: periodOf(period), cards, trends };
    if (analysis) {
        const blocks = objectField(data, 'analysis_data', what);
        out.analysis = Object.fromEntries(Object.entries(blocks).map(([key, b]) => {
            if (!isObject(b) || !isShown(b.val)) throw mismatch(what, `"analysis_data.${key}" has no "val"`);
            return [camel(key), {
                value: b.val, level: sent(b.level), rise: typeof b.rise === 'boolean' ? b.rise : null,
                change: sent(b.change), overstep: sent(b.overstep), suggestion: sent(b.suggestion),
            }];
        }));
    }
    return out;
}

/** The people every author-ranking row names (the avatar picture URL is left out: not needed here, --raw keeps it). */
export function authorOf(info) {
    return {
        uid: info.uid, name: sent(info.name), level: sent(info.level), category: sent(info.category), area: sent(info.area),
    };
}

/** What author_info carried on every captured ranking row (avatar too, which is not projected and so not required). */
const AUTHOR_INFO = Object.freeze({ keys: ['name', 'level', 'category', 'area'] });

/**
 * The rows of one author-ranking answer: data.author_list, each row an object with author_info.uid (a non-empty text), the author_info
 * columns above and every column of `rowShape` (the command's own metric columns, see shapeProblem); `total` must be there
 * (a count field, always 0 on these pages — see the header) and is returned as `reportedTotal`.
 */
export function authorPage(json, what, rowShape = {}) {
    const data = objectField(json, 'data', what);
    const shape = { ...rowShape, objects: { author_info: AUTHOR_INFO, ...rowShape.objects } };
    const rows = checkRows(rowsField(data, 'author_list', what), 'author_list', what, (r) => {
        if (!isObject(r.author_info)) return 'has no "author_info" object';
        if (typeof r.author_info.uid !== 'string' || r.author_info.uid === '') return 'has no author_info.uid';
        return shapeProblem(r, shape);
    });
    return { rows, reportedTotal: totalField(json, 'total', what) };
}

/**
 * The result block of an author ranking, with the list commands' keys: the rows as ranked (position = rank); `total` null because the
 * platform's own total is not a row count (it is reported as reportedTotal); `complete` null because the endpoint takes no paging
 * parameter, so whether the ranking is cut at N rows is unknown; one request, so `pages` is 1.
 */
export function rankingResult(page, project, raw) {
    return {
        total: null,
        reportedTotal: page.reportedTotal,
        returned: page.rows.length,
        complete: null,
        pages: 1,
        rows: raw ? page.rows : page.rows.map((r, i) => ({ rank: i + 1, ...project(r) })),
    };
}

/** --view: one of `views`, default `fallback`; anything else is a usage error before any request. */
export function viewOption(opts, views, fallback) {
    const v = opts.view ?? fallback;
    if (!views.includes(v)) throw usageError(`--view must be ${views.join(', ')} (got "${v}")`);
    return v;
}

/** Days offset from a Beijing-time date "YYYY-MM-DD" (calendar arithmetic, no clock). */
export function shiftDay(day, offset) {
    return new Date(Date.parse(`${day}T00:00:00Z`) + offset * 86400e3).toISOString().slice(0, 10);
}

export const compactDay = (day) => day.replace(/-/g, '');
export const slashDay = (day) => day.replace(/-/g, '/');
