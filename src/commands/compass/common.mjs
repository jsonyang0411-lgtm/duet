// 罗盘 answer cells. Every card and table cell carries { unit, value } or { unit, value_str }. Unit codes, checked
// against the home page's own display on 2026-09-28 (compass core-index): 3 = 分 (the page shows value / 100 as 元),
// 4 = a fraction (shown × 100 %), 5 = a count, 6 = no value (no `value`; the page shows "-"); 1 carries text in
// value_str. Other 罗盘 pages use the same cells; their display has not been checked page by page.

import { DyError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { beijingDate, listOptions, objectField, rowsField, totalField } from '../../read.mjs';

export const UNITS = Object.freeze({ 1: 'text', 3: 'fen', 4: 'ratio', 5: 'count', 6: 'none' });

/**
 * The two headers the app's own request layer sets on the merchandise / competition endpoints: `x-e2e-platform: compass` (the wrapper
 * around createHybridRequest, compass/content/static/js/4717.a7be7df9.js @42457) and `Agw-Js-Conv: str` (its request interceptor @18934: the
 * gateway then answers 64-bit ids as strings). A command sends them only for an endpoint whose captured requests carry them (the set is per
 * endpoint: write-common.mjs has the evidence); the wave-1 read commands send neither and were sampled without them.
 */
export const APP_HEADERS = Object.freeze([['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);

/** The number in a { unit, value } cell, or null when the cell carries none. */
export function cellNumber(x) {
    return x && typeof x === 'object' && typeof x.value === 'number' ? x.value : null;
}

/** A metric cell as { value, unit, unitCode }; text cells answer their value_str. */
export function cell(x) {
    const unitCode = x && typeof x === 'object' ? (x.unit ?? null) : null;
    const value = unitCode === 1 ? (typeof x.value_str === 'string' ? x.value_str : null) : cellNumber(x);
    return { value, unit: UNITS[unitCode] ?? null, unitCode };
}

// ---------------------------------------------------------------------------------------------------------------
// Everything below serves the named commands of the trend / content / trade / refund-* / settlement families.
// ---------------------------------------------------------------------------------------------------------------

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** SCHEMA_MISMATCH with the same words read.mjs uses for its own checks. */
export function mismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

/** The value at a dotted path, or undefined as soon as a hop is not an object. */
export function at(obj, path) {
    let v = obj;
    for (const key of path.split('.')) {
        if (!isObject(v)) return undefined;
        v = v[key];
    }
    return v;
}

// --- Windows -------------------------------------------------------------------------------------------------
// A page sends one of a few windows, all as date_type + begin_date + end_date ("YYYY/MM/DD 00:00:00"). What a
// date_type means is per endpoint (core-index.mjs documents what was checked for core_index_v3: 1 ignores the dates).
// A command therefore sends only the window its own endpoint has been seen to carry in a page request, chosen here by
// kind: today (1 实时, both dates today), yesterday (20 近1天), last7 (21 近7天, ending yesterday) or last30
// (23 近30天, ending yesterday). No range type is offered by inference from another endpoint.
//
// pageWindow computes "ending yesterday" from the CLOCK. The pages do not: each page's date picker first asks the platform for its date configuration (GET data_range_v2) and ends
// its windows at the last day the platform has data for — usually yesterday, in the early hours the day before; at 02:38 on 2026-10-10 the platform refused a window ending yesterday on
// 48 of the 107 罗盘 read commands (st 100008 「日期校验失败」). A command that has found its page's picker takes its window from the configuration instead (picker-window.mjs); a command that
// has not, calls pageWindow as it always did, and its result carries the four window fields it always carried (windowResult).

const WINDOWS = Object.freeze({
    today: { dateType: '1', name: '实时', days: 1 },
    yesterday: { dateType: '20', name: '近1天', days: 1 },
    last7: { dateType: '21', name: '近7天', days: 7 },
    last30: { dateType: '23', name: '近30天', days: 30 },
});

/** The same table, for picker-window.mjs: the page's date_type of each kind (a string, as a query sends it), its label and its days. */
export const PAGE_WINDOWS = WINDOWS;

/** The window for a kind, from "today" as a Beijing date (YYYY-MM-DD). */
export function pageWindow(kind, today = beijingDate(0)) {
    const w = WINDOWS[kind];
    if (!w) throw new Error(`unknown window kind ${kind}`);
    const yesterday = beijingDate(-1, Date.parse(`${today}T12:00:00+08:00`));
    if (kind === 'today') return { kind, dateType: w.dateType, dateTypeName: w.name, begin: today, end: today };
    return {
        kind, dateType: w.dateType, dateTypeName: w.name,
        begin: beijingDate(-(w.days - 1), Date.parse(`${yesterday}T12:00:00+08:00`)), end: yesterday,
    };
}

/** "2026-09-27" as the page writes a day in a query: "2026/09/27 00:00:00". */
export function dayStamp(date) {
    return `${date.replace(/-/g, '/')} 00:00:00`;
}

/** date_type / begin_date / end_date for a window, in the order the pages send them. */
export function windowQuery(w) {
    return { begin_date: dayStamp(w.begin), end_date: dayStamp(w.end), date_type: w.dateType };
}

/**
 * The window as a result field: { dateType, dateTypeName, begin, end }, and — for a window taken from the page's date picker (picker-window.mjs) — latestDate (the last day the platform
 * has data for, per the picker's configuration), endsYesterday (whether the window ends on yesterday, Beijing) and from (which part of the configuration gave the window: "data_range_map 21",
 * "max_date − 6 days", "max_date"). A window computed from the clock has none of the three, so the result of a command that has not been converted does not change.
 */
export function windowResult(w) {
    return { dateType: w.dateType, dateTypeName: w.dateTypeName, begin: w.begin, end: w.end, ...pickerFields(w) };
}

/**
 * The three fields a window taken from a picker adds to its result — { latestDate, endsYesterday, from } — and nothing for a window computed from the clock. For a command that builds its own
 * window output (a runner spec's windowOut): spread it into that output. A picker window that did not pass through notePickerWindow (no endsYesterday) is a programming error, not a result
 * with a field missing.
 */
export function pickerFields(w) {
    if (!Object.hasOwn(w, 'from')) return {};
    if (typeof w.endsYesterday !== 'boolean') throw new TypeError('a window taken from a date picker must pass through notePickerWindow (picker-window.mjs) before it is reported: endsYesterday is not set');
    return { latestDate: w.latestDate, endsYesterday: w.endsYesterday, from: w.from };
}

/** "Today" for a command: the injected clock of a test (ctx.now), else the real one, as a Beijing date. */
export function todayOf(ctx) {
    return beijingDate(0, (typeof ctx?.now === 'function' ? ctx.now : Date.now)());
}

/** "Yesterday" for a command: the Beijing day before todayOf(ctx). */
export function yesterdayOf(ctx) {
    return beijingDate(-1, Date.parse(`${todayOf(ctx)}T12:00:00+08:00`));
}

/**
 * pickerWindow (picker-window.mjs) for the shared runners: the window of a run whose spec names its page's date picker, `kind` yesterday | last7 | last30 (today asks nothing). The module is
 * loaded when it is first needed: picker-window.mjs reads date-windows.mjs, which imports analysis-common.mjs (its options and help text, at load time), which imports this file — a static import
 * of picker-window.mjs from the runners' files would close that circle, and whichever of the files a process happened to load first would decide whether it loaded at all.
 */
export async function windowViaPicker(t, site, ctx, picker, kind, label) {
    const { pickerWindow } = await import('./picker-window.mjs');
    return pickerWindow(t, site, ctx, picker, kind, label);
}

// --- Names the front end gives to codes ------------------------------------------------------------------------
// From the 罗盘 front-end bundle text captured 2026-09-28 (code, not account data), where the pages build their own
// pickers; a code not listed keeps its number and gets no name.

/** benchmark_type → the label the pages print for the peer figure (getBenchmarkTitle in the shared bundle). */
export const BENCHMARKS = Object.freeze(['同行基准', '同行标杆', '同行顶尖', '同行中间值']);

/** operate_type (售卖类型 picker): 0 全店, 1 自营, 2 合作. */
export const OPERATE_TYPES = Object.freeze({ 0: '全店', 1: '自营', 2: '合作' });

/** content_type (载体 picker): 0 不限, 1 直播, 2 短视频, 3 商品卡, 4 其他, 5 图文. */
export const CONTENT_TYPES = Object.freeze({ 0: '不限', 1: '直播', 2: '短视频', 3: '商品卡', 4: '其他', 5: '图文' });

/** A table's entry for a key, own keys only: a key like "toString" or "constructor" is not an entry (and never a function). */
const named = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);
/** The name of a unit code, or null: a code that is not one of UNITS' own keys (a number the platform added, or anything else) has none. */
const unitName = (code) => (code === null || code === undefined ? null : (named(UNITS, code) ?? null));

/** The string keys the answers use for the operate groups and content types (index_display of the home bundle). */
export const OPERATE_KEYS = Object.freeze({ all: '全店', self_employed: '自营', bring_goods: '合作' });
export const CONTENT_KEYS = Object.freeze({
    all: '不限', live: '直播', video: '短视频', product_card: '商品卡', artc_video: '图文', other_content: '其他',
});

/** traffic_channel (投放时段 picker): 1 不限, 2 全域+乘方投放时段, 3 标准+品牌投放, 4 非投放时段. */
export const TRAFFIC_CHANNELS = Object.freeze({ 1: '不限', 2: '全域+乘方投放时段', 3: '标准+品牌投放', 4: '非投放时段' });

// --- Answer containers ---------------------------------------------------------------------------------------

/** data.module_data[key] of a 罗盘 answer (an object, or SCHEMA_MISMATCH). */
export function moduleOf(json, key, what) {
    return objectField(objectField(objectField(json, 'data', what), 'module_data', what), key, what);
}

/**
 * A cell that may be absent: { value: null, unit: null, unitCode: null } for none; a present cell must be an object whose
 * `value` (when there is one) is a number — a text or nested value in a numeric cell is a changed answer, not "no value".
 */
export function cellStrict(x, what) {
    if (x === undefined || x === null) return { value: null, unit: null, unitCode: null };
    if (!isObject(x)) throw mismatch(what, 'a value cell is not an object');
    // Every cell seen in the captures (2070 of them) carried a numeric unit; one without it is not the cell this reads.
    if (typeof x.unit !== 'number') throw mismatch(what, 'a value cell has no numeric unit');
    const unitCode = x.unit;
    if (unitCode === 1) {
        if (x.value_str !== undefined && typeof x.value_str !== 'string') throw mismatch(what, 'a text cell has a value_str that is not a string');
        return { value: typeof x.value_str === 'string' ? x.value_str : null, unit: unitName(1), unitCode: 1 };
    }
    if (x.value !== undefined && (typeof x.value !== 'number' || !Number.isFinite(x.value))) {
        throw mismatch(what, `a numeric cell (unit ${JSON.stringify(unitCode)}) has a value that is not a number`);
    }
    return { value: typeof x.value === 'number' ? x.value : null, unit: unitName(unitCode), unitCode };
}

const numberOrNull = (x, what) => cellStrict(x, what).value;

/**
 * One metric block ({ value, last_value, last_period_change, out_period_ratio, value_ratio, benchmark, extra_value }, the
 * inside of a card's `index_value` or a table cell's `index_values`) as a flat projection. Every field the platform did not
 * send is null, and a real 0 stays 0. change = last_period_change (value − lastValue, in the metric's own unit), changeRatio
 * = out_period_ratio (较上周期), share = value_ratio, benchmark is the peer figure named by benchmarkType.
 */
export function metric(iv, what) {
    if (!isObject(iv)) throw mismatch(what, 'a metric block is not an object');
    // A metric with nothing to report still carries its cell ({ unit: 6 }): all 699 blocks seen did. No cell means another shape.
    if (!isObject(iv.value)) throw mismatch(what, 'a metric block has no value cell');
    const v = cellStrict(iv.value, what);
    const type = numberOrNull(at(iv, 'extra_value.benchmark_type'), what);
    return {
        value: v.value, unit: v.unit, unitCode: v.unitCode,
        lastValue: numberOrNull(iv.last_value, what), change: numberOrNull(iv.last_period_change, what),
        changeRatio: numberOrNull(iv.out_period_ratio, what), share: numberOrNull(iv.value_ratio, what),
        benchmark: numberOrNull(iv.benchmark, what),
        benchmarkType: type, benchmarkName: type === null ? null : (BENCHMARKS[type] ?? null),
    };
}

/**
 * A multi-index card (compass_general_multi_index_card_value): its one data item maps a key to { index_value }. The key
 * is an indicator name, or "<operate>#<content>#<indicator>" / "<operate>#total", or a code. Returns the card and that item.
 *
 * All 13 cards seen (2026-09-28) held exactly ONE item with at least one entry, and their basic_meta [{ index_name }] listed
 * exactly the item's keys. Anything else is a changed answer, not "no entries" or "some entries": no item, several items, an
 * empty item, or a basic_meta that is missing, malformed, repeats a name, or disagrees with the item (an entry dropped from the
 * item, or an entry the meta does not list) is SCHEMA_MISMATCH. What the caller asked for and the answer does not carry at all
 * (in neither place) is still reported by the commands as `missing`.
 */
export function cardOf(mod, what) {
    const card = objectField(mod, 'compass_general_multi_index_card_value', what);
    const data = rowsField(card, 'data', what);
    if (data.length !== 1) throw mismatch(what, `"data" holds ${data.length} card items, not the one item every card seen held`);
    const values = data[0];
    if (!isObject(values)) throw mismatch(what, '"data" holds no card item (its first entry is not an object)');
    const keys = Object.keys(values);
    if (keys.length === 0) throw mismatch(what, 'the card item carries no entries (an empty card is not "no data")');
    const declared = rowsField(card, 'basic_meta', what).map((m, i) => {
        if (!isObject(m) || typeof m.index_name !== 'string' || m.index_name === '') throw mismatch(what, `basic_meta[${i}] has no index_name`);
        return m.index_name;
    });
    const twice = declared.filter((n, i) => declared.indexOf(n) !== i);
    if (twice.length > 0) throw mismatch(what, `basic_meta lists ${[...new Set(twice)].slice(0, 3).join(', ')} twice`);
    const unlisted = keys.filter((k) => !declared.includes(k));
    const dropped = declared.filter((n) => !Object.hasOwn(values, n));
    if (unlisted.length > 0 || dropped.length > 0) {
        const some = (list) => `${list.slice(0, 3).join(', ')}${list.length > 3 ? ` (+${list.length - 3})` : ''}`;
        throw mismatch(what, `basic_meta and the card item disagree (${dropped.length > 0 ? `listed but not in the item: ${some(dropped)}` : ''}${dropped.length > 0 && unlisted.length > 0 ? '; ' : ''}${unlisted.length > 0 ? `in the item but not listed: ${some(unlisted)}` : ''})`);
    }
    return { card, values };
}

/**
 * The value-carrying items of a card entry's `extension`: [{ name, ...metric }] for an item with index_values (the efficiency
 * ratios the settlement cards carry) and [{ name, value, unit, unitCode }] for an item that is one plain cell (the refund rate
 * of a carrier); [] when the entry has none. Charts and items with no value are not projected; --raw keeps them.
 */
export function extensionMetrics(node, what) {
    const ext = node.extension;
    if (ext === undefined) return [];
    if (!isObject(ext)) throw mismatch(what, 'an entry\'s "extension" is not an object');
    const items = [];
    for (const [name, x] of Object.entries(ext)) {
        if (!isObject(x)) continue;
        if (isObject(x.index_values)) items.push({ name, ...metric(x.index_values, `${what} ${name}`) });
        else if (isObject(x.value)) items.push({ name, ...cellStrict(x.value, `${what} ${name}`) });
    }
    return items;
}

/**
 * The entries of a card item as { key, ...metric }, in the answer's own order; an entry with no index_value is a changed
 * answer. With `extension`, each entry also carries extension: [{ name, ...metric }].
 */
export function cardMetrics(values, what, { extension = false } = {}) {
    return Object.entries(values).map(([key, node]) => {
        const w = `${what} ${key}`;
        const m = metric(objectField(node, 'index_value', w), w);
        return { key, ...m, ...(extension ? { extension: extensionMetrics(node, w) } : {}) };
    });
}

const EMPTY_METRIC = Object.freeze({
    value: null, unit: null, unitCode: null, lastValue: null, change: null, changeRatio: null, share: null,
    benchmark: null, benchmarkType: null, benchmarkName: null,
});

/**
 * The asked-for indicators of a card item as rows { indicator, present, ...metric }, in the order asked. An indicator the
 * card does not carry is listed in `missing` with present false and nothing zeroed; an entry with no index_value is a
 * changed answer.
 */
export function indicatorRows(values, names, what, { extension = false } = {}) {
    const missing = [];
    const rows = names.map((name) => {
        if (!Object.hasOwn(values, name)) {
            missing.push(name);
            return { indicator: name, present: false, ...EMPTY_METRIC, ...(extension ? { extension: [] } : {}) };
        }
        const w = `${what} ${name}`;
        return {
            indicator: name, present: true, ...metric(objectField(values[name], 'index_value', w), w),
            ...(extension ? { extension: extensionMetrics(values[name], w) } : {}),
        };
    });
    return { rows, missing };
}

/** A key of a breakdown card split into its parts: "bring_goods#live#income_amt" or "bring_goods#total". */
export function splitBreakdownKey(key) {
    const parts = key.split('#');
    if (parts.length === 3) return { operate: parts[0], content: parts[1], indicator: parts[2] };
    if (parts.length === 2 && parts[1] === 'total') return { operate: parts[0], content: 'total', indicator: null };
    return { operate: null, content: null, indicator: null };
}

/** The name the answers' keys stand for, or null when this project has none for the key. */
export const operateName = (key) => named(OPERATE_KEYS, key) ?? (key === 'total' ? '合计' : null);
export const contentName = (key) => named(CONTENT_KEYS, key) ?? (key === 'total' ? '合计' : null);

/** The entries of a breakdown card as rows { key, operate, operateName, content, contentName, indicator, ...metric }. */
export function breakdownRows(values, what, { extension = false } = {}) {
    return cardMetrics(values, what, { extension }).map(({ key, ...m }) => {
        const p = splitBreakdownKey(key);
        return {
            key,
            operate: p.operate, operateName: p.operate === null ? null : operateName(p.operate),
            content: p.content, contentName: p.content === null ? null : contentName(p.content),
            indicator: p.indicator, ...m,
        };
    });
}

/**
 * A table (compass_general_table_value): its rows (each with a cell_info object) and the table's own total when it reports
 * one (page_result.total; a table without page_result answers total null — not 0). With `id`, every row must yield one.
 */
export function tableOf(mod, what, { id = null } = {}) {
    const table = objectField(mod, 'compass_general_table_value', what);
    const list = rowsField(table, 'data', what);
    const bad = list.findIndex((r) => !isObject(r) || !isObject(r.cell_info));
    if (bad >= 0) throw mismatch(what, `row ${bad} of "data" has no cell_info`);
    if (id) {
        const noId = list.findIndex((r) => { const v = id(r); return v === undefined || v === null || v === ''; });
        if (noId >= 0) throw mismatch(what, `row ${noId} of "data" has no id`);
    }
    const total = table.page_result === undefined ? null : totalField(objectField(table, 'page_result', what), 'total', what);
    return { list, total, table };
}

/**
 * The bounds of a value the platform gives as a range (extra_value.lower / upper cells) and the unit they carry:
 * { lower, upper, rangeUnit, rangeUnitCode }. A missing bound, or one with no value (unit 6), is null and has no unit of its
 * own; two bounds with values in different units are SCHEMA_MISMATCH. Seen: lower and upper in fen (3) for amounts and in
 * fraction (4) for a rate, while the metric's own value cell was unit 6 (no exact value).
 */
export function rangeOf(iv, what) {
    const lower = at(iv, 'extra_value.lower');
    const upper = at(iv, 'extra_value.upper');
    const lo = lower === undefined ? null : cellStrict(lower, what);
    const up = upper === undefined ? null : cellStrict(upper, what);
    const carried = [lo, up].filter((b) => b !== null && b.value !== null);
    if (new Set(carried.map((b) => b.unitCode)).size > 1) throw mismatch(what, 'the two bounds of a range carry different units');
    return {
        lower: lo === null ? null : lo.value, upper: up === null ? null : up.value,
        rangeUnit: carried.length ? carried[0].unit : null, rangeUnitCode: carried.length ? carried[0].unitCode : null,
    };
}

/** A text column of a table row (cell_info[name] = { value: { unit: 1, value_str } }), or null when the row has none. */
export function textColumn(info, name, what) {
    const node = info[name];
    if (node === undefined || node === null) return null;
    if (!isObject(node)) throw mismatch(what, `column ${name} is not an object`);
    return cellStrict(node.value, `${what} ${name}`).value;
}

/** A numeric column that is a plain cell (cell_info[name] = { value: { unit, value } }), e.g. a rank. */
export function plainColumn(info, name, what) {
    const node = info[name];
    if (node === undefined || node === null) return null;
    if (!isObject(node)) throw mismatch(what, `column ${name} is not an object`);
    return cellStrict(node.value, `${what} ${name}`);
}

/** A metric column of a table row (cell_info[name] = { index_values: {...} }), or null when the row has no such column. */
export function metricColumn(info, name, what) {
    const node = info[name];
    if (node === undefined || node === null) return null;
    if (!isObject(node)) throw mismatch(what, `column ${name} is not an object`);
    return metric(objectField(node, 'index_values', `${what} ${name}`), `${what} ${name}`);
}

/** The tags of a tag column (cell_info[name] = { tags: [{ tag_name, … }] }): the tag objects, [] for none sent, null for no column. */
export function tagsColumn(info, name, what) {
    const node = info[name];
    if (node === undefined || node === null) return null;
    if (!isObject(node)) throw mismatch(what, `column ${name} is not an object`);
    if (node.tags === undefined) return null;
    if (!Array.isArray(node.tags)) throw mismatch(what, `${name}.tags is not a list`);
    return node.tags.map((t, i) => {
        if (!isObject(t) || typeof t.tag_name !== 'string') throw mismatch(what, `${name}.tags[${i}] has no tag_name`);
        return t;
    });
}

/**
 * The reasons of a top_refund_reason_tags column: [{ name, share, description }], [] for none sent, null for no column. In
 * every capture (2026-09-28) tag_desc was a decimal string ("0.25"), tag_code was empty and the values of one row added up
 * to at most 1; the page's own code hands tag_desc to its "ratio" formatter next to the reason's name. So a plain decimal string
 * is the reason's share (a fraction), returned as a number; any other text is kept as `description` (share null); tag_desc of
 * another type is SCHEMA_MISMATCH.
 */
export function reasonTags(info, name, what) {
    const tags = tagsColumn(info, name, what);
    if (tags === null) return null;
    return tags.map((t, i) => {
        const raw = optString(t, 'tag_desc', `${what} ${name}.tags[${i}]`);
        const share = raw !== null && /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : null;
        return { name: t.tag_name, share, description: share === null ? raw : null };
    });
}

// --- Descriptive fields of an object (a product, a shop, an account, a video) --------------------------------------
// null when the platform sent nothing (absent or null, as the cell readers above treat it); a value of another type than the
// capture showed is a changed answer (SCHEMA_MISMATCH), never a quiet null.

function optional(obj, key, what, kind, ok) {
    const v = obj[key];
    if (v === undefined || v === null) return null;
    if (!ok(v)) throw mismatch(what, `"${key}" is not ${kind}`);
    return v;
}
export const optString = (obj, key, what) => optional(obj, key, what, 'a string', (v) => typeof v === 'string');
export const optNumber = (obj, key, what) => optional(obj, key, what, 'a number', (v) => typeof v === 'number' && Number.isFinite(v));
export const optBool = (obj, key, what) => optional(obj, key, what, 'a boolean', (v) => typeof v === 'boolean');
export const optObject = (obj, key, what) => optional(obj, key, what, 'an object', isObject);

/** A metric column that may carry a range: the metric plus { lower, upper, rangeUnit, rangeUnitCode }, or null when the row has no such column. */
export function rangeColumn(info, name, what) {
    const m = metricColumn(info, name, what);
    return m === null ? null : { ...m, ...rangeOf(info[name].index_values, `${what} ${name}`) };
}

/**
 * A chart (unify_chart_info): every series of axis_data as { name, display, unit, unitCode, points: [{ label, value }] }.
 * A point without `y` has value null (not 0: the platform sent no number for it); a `y` that is not a number, or a point
 * without x_str, is SCHEMA_MISMATCH, and so is a unit code that is not a number (an unknown number keeps its code, unit null).
 * A series with no points (or one that is missing next to the asked-for one) is returned as sent, not turned into an error: every
 * chart seen had all its points, and what an account with no data gets was not seen. Series come in the answer's own order;
 * `extra` is returned as the platform sent it.
 */
export function chartOf(mod, what) {
    const info = objectField(mod, 'unify_chart_info', what);
    const config = rowsField(info, 'axis_config', what);
    const axis = objectField(info, 'axis_data', what);
    const series = Object.entries(axis).map(([name, list]) => {
        const sw = `${what} series ${name}`;
        if (!Array.isArray(list)) throw mismatch(sw, 'the series is not a list');
        const cfg = config.find((c) => isObject(c) && c.index_name === name);
        // The unit code is the config's index_unit, else the chart's own unit_type entry (own keys only); null or absent is no code.
        const declared = cfg?.index_unit ?? (isObject(info.unit_type) && Object.hasOwn(info.unit_type, name) ? info.unit_type[name] : undefined);
        if (declared !== undefined && declared !== null && (typeof declared !== 'number' || !Number.isFinite(declared))) throw mismatch(sw, 'its unit code is not a number');
        const unitCode = declared ?? null;
        return {
            name,
            display: cfg && typeof cfg.index_display === 'string' && cfg.index_display !== '' ? cfg.index_display : null,
            unit: unitName(unitCode), unitCode,
            points: list.map((p, i) => {
                if (!isObject(p) || typeof p.x_str !== 'string') throw mismatch(sw, `point ${i} has no x_str`);
                if (p.y !== undefined && (typeof p.y !== 'number' || !Number.isFinite(p.y))) throw mismatch(sw, `point ${i} has a y that is not a number`);
                return { label: p.x_str, value: p.y === undefined ? null : p.y };
            }),
        };
    });
    return { series, extra: isObject(info.extra) ? info.extra : null };
}

/** The role a series plays for the indicator that was asked for, from its name: "<index>", "<index>_last_value", "<index>_benchmark". */
export function seriesRole(name, index) {
    if (name === index) return 'value';
    if (name === `${index}_last_value`) return 'lastValue';
    if (name === `${index}_benchmark`) return 'benchmark';
    return null;
}

// --- Paging of a table ---------------------------------------------------------------------------------------------

/** Help for the paging options of a table command; `size` is the page size the page itself sends (the only one seen). */
export function tableListHelp(size) {
    return `  --page-size <n>      rows per request, at most ${size} (the page's own size is the only one seen; default ${size})
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 1: the page's first view; with --limit, as many as the limit needs)
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}`;
}

/**
 * Paging for a table: the page's own size (never larger: a bigger page is a request the page does not send), and ONE request
 * unless --max-pages or --limit asks for more, so a bare run stays one request however long the table is. `complete` in the
 * result says whether that request reached the end (false: there is more; raise --max-pages or --limit).
 */
export function tablePaging(opts, { pageSize }) {
    const asked = opts['max-pages'] === undefined && opts.limit === undefined ? { ...opts, 'max-pages': '1' } : opts;
    return listOptions(asked, { defaultPageSize: pageSize, maxPageSize: pageSize });
}

// --- Notes every command's help carries ------------------------------------------------------------------------------

/** What the default projection leaves out of a card or table answer (all of it is in --raw). */
export const PROJECTION_NOTE = `Left out of the default projection (--raw has all of it): the platform's readiness flags (extra_value.data_not_ready_flag, a card's
extra.refund_amt_rate_is_ready …), other extra_value entries (delivery_proportion, new / old user amounts …), charts and images. The flags
carried no value in any capture (nothing was flagged); a flag that is set was never seen, so read --raw when a figure must be known to be final.`;

/** Code 5 is named "count", but the efficiency ratios carry it too. */
export const EFFICIENCY_NOTE = `unit count is the platform's code 5: the efficiency ratios use it too (values such as 2.5 in the captures: a plain ratio between two
money amounts, not a count of anything — their names on the page were not read), so the code, not the word, is what the platform sent.`;

/** The default result of these commands lists names and ids as the platform sends them. */
export const IDENTITY_NOTE = `The result lists the platform's own names and ids (accounts, shops, products, videos) as sent: write --out files outside the repository and
keep names and figures out of records.`;
