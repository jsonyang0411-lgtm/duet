// Shared readers of the 罗盘 analysis answers of the later read commands (CP-05 video, CP-09 talent, CP-10 crowd, CP-11 marketing, CP-12
// experience …): the containers the pages answer in, the cell readers that never turn a missing or changed field into "no data", and the two
// runners (one GET, or one numbered listing). Everything here follows the rules of the earlier read commands:
//
// - A field every captured instance carries is REQUIRED: absent, or of another type, is SCHEMA_MISMATCH (never a quiet null, never a
//   coercion). A field the captures show as sometimes absent may be null. An id that arrives as a JSON number above 2^53 is refused (its
//   digits were rounded at parse time).
// - A cell whose unit is 6 (the platform's "no value", the page shows "-") never carries a number, even when the answer puts one next
//   to it ({ unit: 6, value: 0 } is "-", not zero): market-common.mjs cellValue is the one reader of a cell's number.
// - A list that is missing, is not a list, or has a row without its id is a changed answer, not an empty list; a total that is not a count,
//   or fewer than the rows shown, is one too. A legitimately empty list (the endpoint answers [] and total 0) is empty.
// - Unit codes (common.mjs UNITS plus the front end's TIME 2): 1 text, 2 time (a name only: the platform's number is passed on, never
//   converted), 3 fen, 4 ratio (a fraction), 5 count, 6 none. Some answers name units by string (price, number, ratio, nan): their readers say so.
// - Requests copy the page's own request (method, path, query keys and the values the captures show) minus what the page SDK adds; the
//   window is one the captured request shows for THAT endpoint (pageWindow kinds last7 = date_type 21, last30 = 23).
// - The window is the page's own too: the page's date picker takes it from its configuration (GET data_range_v2), whose last day with data is usually yesterday and, in the early hours, the day
//   before (picker-window.mjs). A spec that names its page's picker — `picker: { biz, path }`, or `{ endpoint, sceneKey }` / `{ endpoint, biz, path }` when the page's picker asks date_range_v3 / live_rank/data_range instead of data_range_v2
//   (date-windows.mjs PICKER_ENDPOINTS) — has the runner read the configuration FIRST and ALONE, take the window from it (the kind
//   `spec.window`: yesterday | last7 | last30), note on stderr when it does not end yesterday, and only then build and send the command's own request(s); the result's window carries latestDate,
//   endsYesterday and from. A spec without a picker takes its window from the clock (pageWindow) as it always did, and its result is unchanged.

import { usageError } from '../../errors.mjs';
import { LIST_OPTIONS, beijingDate, objectField, readJson, readList, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { mismatch, pageWindow, todayOf, windowResult, windowViaPicker } from './common.mjs';
import { RANGE_UNITS, cellValue, firstPageHasRows, isObject, nameOf, rankListHelp, rankPaging } from './market-common.mjs';

export { LIST_OPTIONS, TRANSPORT_HELP, TRANSPORT_OPTIONS, isObject, mismatch };

/** The front end's unit enumeration (STR 1, TIME 2, PRICE 3, RATIO 4, NUMBER 5, NAN 6; compass_cooperation main.df5f7b4c.js @3232): names only. */
export const UNIT_NAMES = Object.freeze({ 1: 'text', 2: 'time', 3: 'fen', 4: 'ratio', 5: 'count', 6: 'none' });
export const unitLabel = (code) => nameOf(UNIT_NAMES, code);

/**
 * The one header the app's request layer adds to the business endpoints of some pages: `Agw-Js-Conv: str` (its request interceptor, compass/content/static/js/4717.
 * a7be7df9.js @18934; the gateway then answers 64-bit ids as strings, so a command that reads ids needs it to read them exactly). A command sends it for an endpoint only when
 * the captured requests of THAT endpoint carry it (common.mjs APP_HEADERS has the pair with x-e2e-platform, for the endpoints whose captured requests carry both); an endpoint
 * whose captured requests carry neither gets neither. A runner takes it as `spec.headers`.
 */
export const CONV_HEADERS = Object.freeze([['Agw-Js-Conv', 'str']]);

/** The standard options of an analysis read: the transport's, --raw, --no-open, --out. */
export const READ_OPTIONS = { ...TRANSPORT_OPTIONS, raw: { type: 'boolean' }, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

/** The tail every analysis command's help ends its option block with. */
export const READ_HELP = `  --raw                keep the platform's whole answer instead of the projected fields (it is still checked)
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file
`;

// ---- ids and plain values ---------------------------------------------------------------------------------------------------------

/**
 * An id as the platform sends it — a non-empty text of digits, or a JSON number that is exact — as text. Anything else (missing, empty,
 * not digits, a number above 2^53) is SCHEMA_MISMATCH: an id that cannot be read exactly cannot be told from its neighbours.
 */
export function needId(v, what, label = 'id') {
    if (typeof v === 'string' && /^\d{1,32}$/.test(v)) return v;
    if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return String(v);
    throw mismatch(what, `${label} is ${v === undefined ? 'missing' : typeof v === 'number' ? 'a number too large to be read exactly' : 'not an id'}`);
}

/** A required text field (the empty text is allowed and read as null). */
export function needString(obj, key, what) {
    const v = obj?.[key];
    if (typeof v !== 'string') throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'not a string'}`);
    return v === '' ? null : v;
}

/** A required finite number. */
export function needNumber(obj, key, what) {
    const v = obj?.[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'not a number'}`);
    return v;
}

/** A required whole number (safe integer). */
export function needInteger(obj, key, what) {
    const v = obj?.[key];
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'not a whole number'}`);
    return v;
}

/** A required boolean. */
export function needBoolean(obj, key, what) {
    const v = obj?.[key];
    if (typeof v !== 'boolean') throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'not a boolean'}`);
    return v;
}

/** A required object. */
export function needObject(obj, key, what) {
    const v = obj?.[key];
    if (!isObject(v)) throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'not an object'}`);
    return v;
}

/** A field that may be absent: absent or null is null; a present value must pass `ok`, else SCHEMA_MISMATCH. */
export function maybe(obj, key, what, ok, kind) {
    const v = obj?.[key];
    if (v === undefined || v === null) return null;
    if (!ok(v)) throw mismatch(what, `"${key}" is not ${kind}`);
    return v;
}
export const maybeString = (obj, key, what) => { const v = maybe(obj, key, what, (x) => typeof x === 'string', 'a string'); return v === '' ? null : v; };
export const maybeNumber = (obj, key, what) => maybe(obj, key, what, (x) => typeof x === 'number' && Number.isFinite(x), 'a number');
export const maybeBoolean = (obj, key, what) => maybe(obj, key, what, (x) => typeof x === 'boolean', 'a boolean');

/** A 10-digit epoch-seconds field read as Beijing time "YYYY-MM-DD HH:mm:ss"; null for 0. The number must be a whole number of 0 or more. */
export function epochSeconds(v, what, label) {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw mismatch(what, `${label} is not a count of seconds`);
    return v === 0 ? null : new Date(v * 1000 + 8 * 3600e3).toISOString().replace('T', ' ').slice(0, 19);
}

// ---- cells ------------------------------------------------------------------------------------------------------------------------

/** A value sub-cell ({ unit, value } | { unit, value_str }) as { value, unit, unitCode }: null when absent; a present one must be well-formed. */
export function readCell(x, what) {
    if (x === undefined || x === null) return { value: null, unit: null, unitCode: null };
    if (!isObject(x)) throw mismatch(what, 'a value cell is not an object');
    if (typeof x.unit !== 'number' || !Number.isFinite(x.unit)) throw mismatch(what, 'a value cell has no numeric unit');
    if (x.unit === 1) {
        if (x.value_str !== undefined && typeof x.value_str !== 'string') throw mismatch(what, 'a text cell has a value_str that is not a string');
        return { value: typeof x.value_str === 'string' && x.value_str !== '' ? x.value_str : null, unit: 'text', unitCode: 1 };
    }
    if (x.value !== undefined && (typeof x.value !== 'number' || !Number.isFinite(x.value))) throw mismatch(what, `a numeric cell (unit ${x.unit}) has a value that is not a number`);
    return { value: cellValue(x), unit: unitLabel(x.unit), unitCode: x.unit };
}

/** The number of a sub-cell that is only compared / listed (last_value, out_period_ratio …): its value, null for unit 6 or none. */
const number = (x, what) => readCell(x, what).value;

/**
 * An own-shop metric cell — { cell_type 2, index_values: { value, last_value?, out_period_ratio?, value_ratio?, benchmark?, extra_value? } } — as
 * { value, unit, unitCode, lastValue, changeRatio, share, benchmark }: value / lastValue / changeRatio / share numbers (null when the cell has
 * none: unit 6 or absent), unit the name of the VALUE's unit, `benchmark` a cell { value, unit, unitCode } (its unit was not always the value's),
 * null when absent. last_value must be in the value's own unit (every captured pair was), else SCHEMA_MISMATCH. The cell must carry
 * index_values.value: every captured metric cell did.
 */
export function ownMetric(cell, what) {
    const iv = cell?.index_values;
    if (!isObject(iv)) throw mismatch(what, 'the cell has no index_values');
    return ownIndexValue(iv, what);
}

/**
 * The metric of an index_values-shaped object ({ value, last_value?, out_period_ratio?, value_ratio?, benchmark? }); see ownMetric. `valueOptional` (off by default, so every caller that does not
 * ask for it is unchanged): the object may carry no `value` key at all - the platform's second way of saying "no figure", beside a value cell of unit 6 - and is then read like that cell (value null,
 * unit 'none', unitCode 6; the other cells are checked as ever). A `value` that is there but is not a value cell (null, text, a list, a cell without a unit …) is refused either way.
 */
export function ownIndexValue(iv, what, { valueOptional = false } = {}) {
    if (!isObject(iv)) throw mismatch(what, 'the metric block is not an object');
    const noCell = valueOptional && iv.value === undefined;
    if (!noCell && !isObject(iv.value)) throw mismatch(what, 'the metric block has no value cell');
    const v = noCell ? { value: null, unit: unitLabel(6), unitCode: 6 } : readCell(iv.value, what);
    if (v.unit === 'text') throw mismatch(what, 'a metric cell holds text');
    const last = iv.last_value === undefined || iv.last_value === null ? null : readCell(iv.last_value, `${what} last_value`);
    if (last !== null && last.unitCode !== 6 && v.unitCode !== 6 && last.unitCode !== v.unitCode) throw mismatch(what, `last_value is in unit ${last.unitCode}, the value in unit ${v.unitCode}`);
    const ratio = iv.out_period_ratio === undefined || iv.out_period_ratio === null ? null : readCell(iv.out_period_ratio, `${what} out_period_ratio`);
    const share = iv.value_ratio === undefined || iv.value_ratio === null ? null : readCell(iv.value_ratio, `${what} value_ratio`);
    const bench = iv.benchmark === undefined || iv.benchmark === null ? null : readCell(iv.benchmark, `${what} benchmark`);
    return {
        value: v.value, unit: v.unit, unitCode: v.unitCode,
        lastValue: last === null ? null : last.value, changeRatio: ratio === null ? null : ratio.value, share: share === null ? null : share.value,
        benchmark: bench,
    };
}

// ---- figures whose unit is a STRING ---------------------------------------------------------------------------------------------------
// The core crowd and the cooperating talents name a unit by a word instead of a code: price / number / ratio (the front end also has nan, time and percent). Its own enums pair
// the words with the codes (STR 1, TIME 2, PRICE 3, RATIO 4, NUMBER 5, NAN 6: the bundles' `d.PRICE="price"` next to `_[_.PRICE=3]`), so they are named the same way: price = fen.

/** A string unit as { unit: name | null, unitCode: the platform's word }: price → fen, number → count, ratio → ratio; another word keeps its text with no name. */
export function stringUnit(u, what) {
    if (typeof u !== 'string' || u === '') throw mismatch(what, 'a unit is not a text');
    return { unit: nameOf(RANGE_UNITS, u), unitCode: u };
}

/** A { value, unit } pair with a numeric value and a string unit as { value, unit, unitCode }; `expect` (a unit word) makes any other unit a changed answer. */
export function stringFigure(x, what, expect = null) {
    if (!isObject(x)) throw mismatch(what, 'a value is not an object');
    const u = stringUnit(x.unit, what);
    if (expect !== null && u.unitCode !== expect) throw mismatch(what, `the unit is "${u.unitCode.slice(0, 20)}", not "${expect}"`);
    return { value: needNumber(x, 'value', what), ...u };
}

// ---- the governance answers' "no value" ------------------------------------------------------------------------------------------------
// The experience pages' front end names -9999 EMPTY_SCORE (govern-ecology/static/js/async/282.fcfc2afc.js @106500: `i=-9999`, `isValidScore = finite && !== i`) and prints it as "-":
// every score, value, change and standing goes through it. So a -9999 in such a field is "no value" (null here), never a number.

/** The front end's "no value" for a score-like number. */
export const EMPTY_SCORE = -9999;

/** A score-like number as the page prints it: a finite number, or null for EMPTY_SCORE; a missing or non-number field is a changed answer. */
export function scoreValue(v, what, label) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw mismatch(what, `"${label}" is ${v === undefined ? 'missing' : 'not a number'}`);
    return v === EMPTY_SCORE ? null : v;
}

/** A table row's cell object for a column; the row must carry it (every captured row did), as an object. */
export function column(row, name, what) {
    const c = row?.cell_info?.[name];
    if (!isObject(c)) throw mismatch(what, `the row has no "${name}" cell`);
    return c;
}

/** A required own-shop metric column of a table row. */
export const metricCol = (row, name, what) => ownMetric(column(row, name, what), `${what} ${name}`);

/** A required text column (cell_type 1: value { unit 1, value_str }); the empty text is null. */
export function textCol(row, name, what) {
    const c = column(row, name, what);
    const v = c.value;
    if (!isObject(v) || v.unit !== 1 || typeof v.value_str !== 'string') throw mismatch(what, `the "${name}" cell is not a text cell`);
    return v.value_str === '' ? null : v.value_str;
}

/** A required plain number column (cell_type 1: value { unit, value }) as { value, unit, unitCode }; a text or malformed cell is a mismatch. */
export function numberCol(row, name, what) {
    const c = column(row, name, what);
    const r = readCell(c.value, `${what} ${name}`);
    if (r.unit === 'text') throw mismatch(what, `the "${name}" cell is text, not a number`);
    if (!isObject(c.value)) throw mismatch(what, `the "${name}" cell has no value`);
    return r;
}

/** The object an entity column carries (cell_info.<column>.<key>: video, product, author …), required as an object. */
export function entityCol(row, name, key, what) {
    const c = column(row, name, what);
    if (!isObject(c[key])) throw mismatch(what, `the "${name}" cell has no ${key} object`);
    return c[key];
}

// ---- the flat rows of the promise / customer pages ----------------------------------------------------------------------------------
// Their rows nest a cell one level deeper than the table rows: cell_info.<name>.<name>_value = { cell_type, value: { unit, value | value_str } } for a
// plain cell and cell_info.<name>.<name>_index_values = { cell_type, index_values: { value, … } } for a metric.

/** The cell of a flat value column, required: { value, unit, unitCode } (a unit-1 cell holds text). */
export function flatCol(row, name, what) {
    const holder = row?.cell_info?.[name];
    const node = isObject(holder) ? holder[`${name}_value`] : undefined;
    if (!isObject(node) || !isObject(node.value)) throw mismatch(what, `the row has no "${name}" value cell`);
    return readCell(node.value, `${what} ${name}`);
}

/** A flat text column, required: the text (empty → null); a cell that is not text is a mismatch. */
export function flatText(row, name, what) {
    const c = flatCol(row, name, what);
    if (c.unit !== 'text') throw mismatch(what, `the "${name}" cell is not a text cell`);
    return c.value;
}

/** A flat number column, required: { value, unit, unitCode } with a number or null (unit 6); a text cell is a mismatch. */
export function flatNumber(row, name, what) {
    const c = flatCol(row, name, what);
    if (c.unit === 'text') throw mismatch(what, `the "${name}" cell is text, not a number`);
    return c;
}

/** A flat metric column (`<name>_index_values`), required: the ownMetric projection of its index_values. */
export function flatMetric(row, name, what) {
    const holder = row?.cell_info?.[name];
    const node = isObject(holder) ? holder[`${name}_index_values`] : undefined;
    if (!isObject(node)) throw mismatch(what, `the row has no "${name}" metric cell`);
    return ownIndexValue(node.index_values, `${what} ${name}`);
}

// ---- containers -------------------------------------------------------------------------------------------------------------------

/** Is this a metric / value cell that carries its payload (index_values or value)? (An absent or empty cell is not.) */
const carriesPayload = (c) => isObject(c) && (isObject(c.index_values) || isObject(c.value));

/**
 * The table of one answer — data.module_data.<moduleKey>.compass_general_table_value — checked: its rows (each an object with a cell_info object,
 * an id from `id(row)` when given, and every column in `columns` as a cell that carries its payload) and its total. `paged`: page_result.total is
 * required (a count); otherwise the table may have no page_result (total null) but a present one must be well-formed. Returns { list, total, table }.
 */
export function tableIn(json, moduleKey, what, { id = null, idName = 'id', columns = [], paged = false } = {}) {
    const data = objectField(json, 'data', what);
    const module = objectField(objectField(data, 'module_data', what), moduleKey, what);
    const table = objectField(module, 'compass_general_table_value', what);
    const list = rowsField(table, 'data', what);
    list.forEach((row, i) => {
        if (!isObject(row) || !isObject(row.cell_info)) throw mismatch(what, `row ${i} of "data" has no cell_info`);
        if (id !== null) {
            const v = id(row);
            if (v === undefined || v === null || v === '') throw mismatch(what, `row ${i} of "data" has no ${idName}`);
        }
        for (const c of columns) if (!carriesPayload(row.cell_info[c])) throw mismatch(what, `row ${i} of "data" has no "${c}" cell carrying index_values or value`);
    });
    const pr = table.page_result;
    const total = paged || pr !== undefined ? totalField(objectField(table, 'page_result', what), 'total', what) : null;
    if (total !== null && list.length > total) throw mismatch(what, `"page_result.total" is ${total} but the page shows ${list.length} rows`);
    return { list, total, table };
}

/**
 * The rows of a flat list answer — { data: [row…], meta?, page_result?: { total } } with rows at the top level (each { cell_info }) — checked like
 * tableIn. `meta` (when `meta: true`) must be a list of entries with an index_name. `pinned(row)` names a summary row the table pins on top of its rows (the
 * customer-service intent detail's 「全部」 row): such rows are set aside — at most one — and NOT counted against the answer's own total (the capture had 5 rows
 * counted and 6 shown, the sixth being that row, equal to the sum of the others). Returns { list, total, meta, pinned }.
 */
export function flatIn(json, what, { id = null, idName = 'id', paged = false, meta = false, columns = [], pinned = null } = {}) {
    const all = rowsField(json, 'data', what);
    all.forEach((row, i) => {
        if (!isObject(row) || !isObject(row.cell_info)) throw mismatch(what, `row ${i} of "data" has no cell_info`);
        if (id !== null) {
            const v = id(row);
            if (v === undefined || v === null || v === '') throw mismatch(what, `row ${i} of "data" has no ${idName}`);
        }
        for (const c of columns) if (!isObject(row.cell_info[c])) throw mismatch(what, `row ${i} of "data" has no "${c}" cell`);
    });
    const pinnedRows = pinned === null ? [] : all.filter(pinned);
    if (pinnedRows.length > 1) throw mismatch(what, `"data" holds ${pinnedRows.length} pinned summary rows, not the one row the capture held`);
    const list = pinned === null ? all : all.filter((r) => !pinned(r));
    const pr = json.page_result;
    const total = paged || pr !== undefined ? totalField(objectField(json, 'page_result', what), 'total', what) : null;
    if (total !== null && list.length > total) throw mismatch(what, `"page_result.total" is ${total} but the page shows ${list.length} rows`);
    const metaList = meta ? rowsField(json, 'meta', what, { id: 'index_name' }) : null;
    return { list, total, meta: metaList, pinned: pinnedRows };
}

/**
 * A multi-index card whose indicators are listed in `meta` (the video and other later pages): data.module_data.<moduleKey>.
 * compass_general_multi_index_card_value = { data: [ { <indicator>: { index_value: { value, last_value?, out_period_ratio?, benchmark? } } } ],
 * meta: [ { data_key, index_value: { index_display, index_name }, meta_code } ] }. Checked: exactly ONE data item; meta a list whose data_key is a
 * non-empty text, listed once each, and whose set equals the item's keys (all 18 + 8 indicators of the two captures did: an indicator dropped from
 * either side is a changed answer, not "no such indicator"). Returns { items } in meta's order (the page's own), each { indicator, label, ...ownMetric }.
 * `valueOptional` is ownIndexValue's: an indicator whose index_value has no value cell is read as no figure instead of refused (the 短视频 core card, seen so live on 2026-10-10).
 */
export function metaCardIn(json, moduleKey, what, { valueOptional = false } = {}) {
    const data = objectField(json, 'data', what);
    const module = objectField(objectField(data, 'module_data', what), moduleKey, what);
    const card = objectField(module, 'compass_general_multi_index_card_value', what);
    const list = rowsField(card, 'data', what);
    if (list.length !== 1 || !isObject(list[0])) throw mismatch(what, `"data" holds ${list.length} card items, not the one item every card seen held`);
    const values = list[0];
    const meta = rowsField(card, 'meta', what);
    const names = meta.map((m, i) => {
        if (!isObject(m) || typeof m.data_key !== 'string' || m.data_key === '') throw mismatch(what, `meta[${i}] has no data_key`);
        return m.data_key;
    });
    if (new Set(names).size !== names.length) throw mismatch(what, '"meta" lists an indicator twice');
    const keys = Object.keys(values);
    if (keys.length === 0) throw mismatch(what, 'the card item carries no indicator (an empty card is not "no data")');
    const unlisted = keys.filter((k) => !names.includes(k));
    const dropped = names.filter((n) => !Object.hasOwn(values, n));
    if (unlisted.length || dropped.length) throw mismatch(what, `meta and the card item disagree (${dropped.length ? `listed but not in the item: ${dropped.slice(0, 3).join(', ')}` : ''}${dropped.length && unlisted.length ? '; ' : ''}${unlisted.length ? `in the item but not listed: ${unlisted.slice(0, 3).join(', ')}` : ''})`);
    const items = meta.map((m, i) => {
        const name = m.data_key;
        const w = `${what} ${name}`;
        const node = values[name];
        if (!isObject(node)) throw mismatch(w, 'the indicator entry is not an object');
        const label = m.index_value?.index_display;
        if (label !== undefined && typeof label !== 'string') throw mismatch(w, `meta[${i}] has an index_display that is not text`);
        return { indicator: name, label: label === undefined || label === '' ? null : label, ...ownIndexValue(node.index_value, w, { valueOptional }) };
    });
    return { items };
}

/**
 * The gateway's own status block of the answers that carry one (the promotion review, the cooperating talents …): { BaseResp: { StatusCode,
 * StatusMessage }, st, msg, data }. Every captured answer of those endpoints had StatusCode 0 and an empty StatusMessage beside st 0; a missing block,
 * or a code other than 0 next to a business success, is a changed answer (the platform's status says something the business code does not).
 */
export function needBaseResp(json, what) {
    const b = json?.BaseResp;
    if (!isObject(b)) throw mismatch(what, '"BaseResp" is missing (every answer of this endpoint family carried it)');
    if (b.StatusCode !== 0) throw mismatch(what, `"BaseResp.StatusCode" is ${typeof b.StatusCode === 'number' ? b.StatusCode : 'not a number'}, not 0, although the business code is a success`);
}

// ---- runners ----------------------------------------------------------------------------------------------------------------------

/**
 * The request a runner sends for one read of `spec` (or of one of its parts): a GET with the page's query fields — or, when `spec.method` (`part.method`) is 'POST', the
 * page's JSON object body (the 物流 pages read with POST: their answers are reads, and the page's request carries its window and paging in the body). Headers are
 * `spec.headers`: the ones the captured requests of THAT endpoint carry (a POST's Content-Type is one of them, named exactly as captured).
 */
export function specRequest(site, spec, { path, query, body }) {
    const method = spec.method ?? 'GET';
    if (method !== 'GET' && method !== 'POST') throw new TypeError(`a read spec's method is GET or POST, not ${String(method)}`);
    return method === 'GET'
        ? buildRequest({ site, path, query, headers: spec.headers ?? [] })
        : buildRequest({ site, path, method, query, body, bodyType: 'json', headers: spec.headers ?? [] });
}

/**
 * The window of a run, once its transport exists. A spec with `window` (yesterday | last7 | last30) and `picker` ({ biz, path }, or a sibling endpoint's: date-windows.mjs PICKER_ENDPOINTS; the date picker of the page the command reads) takes it the way the
 * page does: the picker's configuration is read FIRST and ALONE on `t`, the window follows from the last day the platform has data for, and one note on stderr says so when it does not end yesterday
 * (picker-window.mjs). A spec with no picker keeps `clock`, the window computed from the clock (pageWindow). The configuration is labelled by `spec.windowLabel`, else `spec.label`, else `spec.command`.
 */
async function runWindow(t, site, ctx, spec, clock) {
    if (!spec.picker) return clock;
    return windowViaPicker(t, site, ctx, spec.picker, spec.window, spec.windowLabel ?? spec.label ?? spec.command);
}

/**
 * A spec that names a picker must name the kind of window it takes from it — yesterday | last7 | last30. The real-time window (today) has no date picker, and a spec with a picker and no
 * window would read a configuration for nothing: either is the command's bug, raised before anything is opened or sent, not a run that quietly ignores the picker.
 */
function checkPickerSpec(spec) {
    if (!spec.picker) return;
    if (!['yesterday', 'last7', 'last30'].includes(spec.window)) {
        throw new TypeError(`${spec.command}: spec.picker needs spec.window yesterday, last7 or last30 (got ${spec.window === undefined || spec.window === null ? String(spec.window) : `"${spec.window}"`}): the real-time window has no date picker`);
    }
}

/**
 * One request, checked and projected, end to end. `spec`: { command, label, path, window ('last7' | 'last30' | 'yesterday' | null), picker optional: { biz, path } (or a sibling endpoint's: PICKER_ENDPOINTS) the page's date picker (the window
 * then comes from its configuration, read first), windowLabel optional, query(window) → the page's query fields, read(json, window) → the projection (throws SCHEMA_MISMATCH), check(opts) optional:
 * option validation that runs BEFORE the transport exists, headers optional: [[name, value]] the page's request carries (CONV_HEADERS), windowOut(window) optional: the result's `window` (spread
 * pickerFields(window) into it) }. With --raw the platform's whole (checked) answer is returned instead of the projection.
 */
export async function runRead(opts, ctx, spec) {
    const site = SITES.compass;
    checkPickerSpec(spec);
    spec.check?.(opts);
    const clock = spec.window ? pageWindow(spec.window, todayOf(ctx)) : null;
    const t = await makeTransport(site, opts, ctx);
    try {
        const w = await runWindow(t, site, ctx, spec, clock);
        const request = specRequest(site, spec, { path: spec.path, query: spec.query(w, opts), body: spec.body?.(w, opts) });
        const json = await readJson(t, site, request, { what: spec.label });
        const shaped = spec.read(json, w, opts);
        return { result: { site: site.id, command: spec.command, ...(w ? { window: spec.windowOut ? spec.windowOut(w) : windowResult(w) } : {}), ...(spec.extra ? spec.extra(opts) : {}), ...(opts.raw ? { response: json } : shaped) } };
    } finally {
        t.close();
    }
}

/** The help text for a listing whose page size is `size`: the paging options as the other list commands word them. */
export const listHelp = (size) => rankListHelp(size);

/**
 * One numbered listing, end to end: the page's own page size (never larger), ONE request unless --max-pages / --limit asks for more, the
 * window `spec.window` (last7 | last30 | yesterday | null; from the page's date picker when `spec.picker` names it: the configuration is read first, then page 1, then the rest). `spec`: { command,
 * label, path, pageSize, window, picker, windowLabel, query(page, pageSize, window, opts), readPage(json,
 * what, kept, { page, pageSize }) → { list, total }, rowKey, project(row), check(opts), extra(opts, kept), headers, method + body(page, pageSize, w, opts) for a POST read }.
 * `kept` is an object a page reader may store a set-aside row in; `headers` ([[name, value]], optional) is what the page's request carries beyond the query (CONV_HEADERS).
 */
export async function runList(opts, ctx, spec) {
    const site = SITES.compass;
    checkPickerSpec(spec);
    spec.check?.(opts);
    const paging = rankPaging(opts, { pageSize: spec.pageSize });
    const clock = spec.window ? pageWindow(spec.window, todayOf(ctx)) : null;
    const t = await makeTransport(site, opts, ctx);
    try {
        const w = await runWindow(t, site, ctx, spec, clock);
        const kept = {}; // what a page reader sets aside for the result (a pinned summary row): kept[key] from the FIRST page that carries it
        const list = await readList({
            name: spec.label, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `${spec.label} page ${page}`;
                const request = specRequest(site, spec, { path: spec.path, query: spec.query(page, pageSize, w, opts), body: spec.body?.(page, pageSize, w, opts) });
                const got = spec.readPage(await readJson(t, site, request, { what }), what, kept, { page, pageSize });
                // every row is projected once here whatever the mode: a row the projection cannot read is a changed answer in --raw too
                got.list.forEach((row) => spec.project(row));
                return firstPageHasRows(got, page, what);
            },
            rowKey: spec.rowKey,
            project: opts.raw ? null : spec.project,
        });
        return { result: { site: site.id, command: spec.command, ...(w ? { window: spec.windowOut ? spec.windowOut(w) : windowResult(w) } : {}), ...(spec.extra ? spec.extra(opts, kept) : {}), ...list } };
    } finally {
        t.close();
    }
}

/**
 * Several requests of one page section, read together (--part picks one), end to end. `spec`: { command, window ('last7' | 'last30' | 'yesterday' | null), picker optional: { biz, path } (or a sibling endpoint's: PICKER_ENDPOINTS) the page's date
 * picker (the configuration is read once, before the first part), label / windowLabel optional: the words that lead the configuration's messages (default: the command), windowOut(window) optional: the
 * result's `window` when the endpoints' own date_type is not 罗盘's (the marketing ones; spread pickerFields(window) into it), extra optional: fields the result carries in every mode, headers, parts: { <name>: {
 * label, path, query(window) → the page's query fields, read(json, window, label) → the projection (throws SCHEMA_MISMATCH) } } }. An unknown --part is a usage error BEFORE any
 * transport is made. The parts are read in the order `parts` names them, over ONE transport; the first that breaks ends the run and prints nothing (a part read before it is
 * not shown as if it were the whole). With --raw the result's `response` holds the platform's whole (checked) answers by part name.
 */
export async function runParts(opts, ctx, spec) {
    checkPickerSpec(spec);
    const names = Object.keys(spec.parts);
    if (opts.part !== undefined && !(typeof opts.part === 'string' && Object.hasOwn(spec.parts, opts.part))) {
        throw usageError(`--part must be one of: ${names.join(', ')} (got "${String(opts.part).slice(0, 40)}")`);
    }
    const site = SITES.compass;
    const wanted = names.filter((p) => opts.part === undefined || opts.part === p);
    const clock = spec.window ? pageWindow(spec.window, todayOf(ctx)) : null;
    const t = await makeTransport(site, opts, ctx);
    try {
        const w = await runWindow(t, site, ctx, spec, clock);
        const got = {};
        const raw = {};
        for (const name of wanted) {
            const part = spec.parts[name];
            const request = specRequest(site, { ...spec, method: part.method ?? spec.method, headers: part.headers ?? spec.headers }, { path: part.path, query: part.query(w), body: part.body?.(w) });
            const json = await readJson(t, site, request, { what: part.label });
            got[name] = part.read(json, w, part.label);
            raw[name] = json;
        }
        return { result: { site: site.id, command: spec.command, ...(w ? { window: spec.windowOut ? spec.windowOut(w) : windowResult(w) } : {}), ...(spec.extra ?? {}), ...(opts.raw ? { response: raw } : got) } };
    } finally {
        t.close();
    }
}

/** The days of a window as YYYY-MM-DD, begin to end inclusive (for labelling a chart's points). */
export function windowDays(w) {
    const days = [];
    for (let d = Date.parse(`${w.begin}T00:00:00Z`); d <= Date.parse(`${w.end}T00:00:00Z`); d += 86400e3) days.push(new Date(d).toISOString().slice(0, 10));
    return days;
}

/** "YYYY-MM-DD" → "MM/DD" (the chart labels of the pages). */
export const mmdd = (day) => `${day.slice(5, 7)}/${day.slice(8, 10)}`;

/** The one usage-error helper the option checks share. */
export function oneOf(value, table, label) {
    if (value === undefined) return null;
    if (typeof value !== 'string' || !Object.hasOwn(table, value)) throw usageError(`${label} must be one of: ${Object.keys(table).join(', ')} (got "${String(value).slice(0, 40)}")`);
    return value;
}

export { beijingDate };
