// 数据中心: one answered data block, checked against what it should be and turned into a result that says what its numbers mean (src/ark/datacenter-semantics.mjs). Pure.
//
// A block answer is {blockKey, blockName, blockType, count, data: [row], meta: {dimensions[], metrics[]}, statisticsDate}; a row maps each declared column to a cell {value,
// ratio?, lastData?, proportion?}. What is REFUSED (a changed answer, SCHEMA_MISMATCH): a different block type than the view expects, no data list, no meta, a declared column
// missing from a row (3790 of 3790 metric cells and 270 of 270 dimension cells were there), a cell that is not {value}, a list block without a usable row count (every list the
// pages read answered an integer count, 0 for an empty one: a missing count is a changed answer, as for every listing here — not a list of unknown length). What is REPORTED (problems — the read still returns): a
// statistics date that is not what the window says, trend days that are not the window's days, a dtm that is not the statistics date, a count that does not fit the rows, a cell
// whose ratio is not value / lastData − 1, a number column with text in it, rows not in the order asked, a declared comparison figure that is absent.

import { XhsError } from '../errors.mjs';
import { addDays, isCalendarDate } from '../dates.mjs';
import { agrees, columnInfo, modeOf, periodOf, ratioCheck } from './datacenter-semantics.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** The figures a cell may carry beside its value. `ex` is declared by a few note metrics (extendMetrics ["ratio", "ex"]; the block's post-processor is named similar_data_ex): passed
 * through as <key>__ex and not interpreted — what it is was not established (it was null in every answer seen). */
const FIGURES = ['ratio', 'lastData', 'proportion', 'ex'];
const BLOCK_TYPES = ['single_data', 'time_line', 'flat_table', 'tree_table'];

/** The blocks of one gateway answer, in the order asked: each asked key must come back exactly once (a missing or repeated block is a changed answer). */
export function answerBlocks(data, keys) {
    if (!Array.isArray(data)) throw changed('the data-centre answer has no block list (data is not a list)');
    return keys.map((key) => {
        const found = data.filter((b) => isObject(b) && b.blockKey === key);
        if (found.length === 0) throw changed(`the data-centre answer has no block ${key} (asked for ${keys.join(', ')})`);
        if (found.length > 1) throw changed(`the data-centre answer has block ${key} ${found.length} times`);
        return found[0];
    });
}

/** What the cells of each column held: text somewhere, a number somewhere, a nested list/object somewhere. */
function observe(rows, observed = {}) {
    for (const row of rows) {
        for (const [key, cell] of Object.entries(row)) {
            if (!isObject(cell) || !('value' in cell)) continue;
            const o = observed[key] ?? (observed[key] = { text: false, nested: false, number: false });
            if (typeof cell.value === 'string') o.text = true;
            else if (typeof cell.value === 'number') o.number = true;
            else if (cell.value !== null && typeof cell.value === 'object') o.nested = true;
        }
    }
    return observed;
}

/** A row → the flat result row: `key` → value, `key__ratio` / `key__lastData` / `key__proportion` beside it when the cell has them. A cell that is not {value} is a changed answer. */
function flatten(row, keys, blockKey, omit) {
    const out = {};
    for (const key of keys) {
        if (omit.has(key)) continue;
        const cell = row[key];
        if (!isObject(cell) || !('value' in cell)) throw changed(`block ${blockKey}: the cell of column ${key} is not {value, …} (got ${JSON.stringify(cell)?.slice(0, 60)})`);
        out[key] = cell.value;
        for (const f of FIGURES) if (f in cell) out[`${key}__${f}`] = cell[f];
    }
    return out;
}

/** A tree row's children: a cell `children: {value: [row…]}` whose rows are flattened by the keys they carry (their columns are not in the meta). */
function childRows(row, blockKey, omit) {
    const cell = row.children;
    if (cell === undefined) return null;
    if (!isObject(cell) || !Array.isArray(cell.value)) throw changed(`block ${blockKey}: children is not {value: [rows]}`);
    return cell.value.map((child) => {
        if (!isObject(child)) throw changed(`block ${blockKey}: a child row is not an object`);
        return { ...flatten(child, Object.keys(child).filter((k) => k !== 'children'), blockKey, omit), ...(child.children === undefined ? {} : { children: childRows(child, blockKey, omit) }) };
    });
}

/** The leaf rows of a tree list: each top row's children (a top row without any counts as one). */
export const leafRows = (rows) => rows.reduce((a, r) => a + (isObject(r.children) && Array.isArray(r.children.value) ? r.children.value.length : 1), 0);

const numericKind = (kind) => kind === 'money' || kind === 'ratio' || kind === 'count' || kind === 'duration' || kind === 'number';

/** Is `values` in the requested order (ties allowed, nulls skipped)? */
function sortedBy(values, dir) {
    for (let i = 1; i < values.length; i += 1) if (dir === 'asc' ? values[i] < values[i - 1] : values[i] > values[i - 1]) return false;
    return true;
}

/**
 * @param block   one block of the answer
 * @param spec    {key, type, rowsPolicy: 'shown' | 'withheld', peer?}  what the view expects of it
 * @param ctx     {filterMap, now, raw, full, ask: {page, size, order: {field, dir}}}  what was asked
 */
export function analyzeBlock(block, spec, ctx = {}) {
    const { filterMap = null, now = new Date(), raw = false, full = false, ask = {} } = ctx;
    if (!isObject(block)) throw changed(`block ${spec.key} is not an object`);
    if (!BLOCK_TYPES.includes(block.blockType)) throw changed(`block ${spec.key} has an unknown blockType ${JSON.stringify(block.blockType)}`);
    if (block.blockType !== spec.type) throw changed(`block ${spec.key} is a ${block.blockType}, the view expects a ${spec.type}`);
    if (!Array.isArray(block.data)) throw changed(`block ${spec.key} has no data list; a missing list is not an empty result`);
    const meta = block.meta;
    if (!isObject(meta) || !Array.isArray(meta.dimensions) || !Array.isArray(meta.metrics)) throw changed(`block ${spec.key} has no meta.dimensions / meta.metrics`);
    const declared = [...meta.dimensions.map((c) => ({ c, role: 'dimension' })), ...meta.metrics.map((c) => ({ c, role: 'metric' }))];
    for (const { c } of declared) if (!isObject(c) || typeof c.key !== 'string' || c.key === '') throw changed(`block ${spec.key} declares a column without a key`);
    const keys = declared.map(({ c }) => c.key);
    if (new Set(keys).size !== keys.length) throw changed(`block ${spec.key} declares a column key twice`);
    const rows = block.data;
    for (const row of rows) {
        if (!isObject(row)) throw changed(`block ${spec.key} has a row that is not an object`);
        for (const key of keys) if (!(key in row)) throw changed(`block ${spec.key}: a row has no cell for the declared column ${key}; a missing cell is not zero`);
    }
    const problems = [];
    const notes = [];
    // A column the meta does not declare is not returned — and said so: a silently dropped column is a changed answer too (only a tree's `children` is expected to be undeclared).
    const undeclared = new Set();
    for (const row of rows) for (const key of Object.keys(row)) if (!keys.includes(key) && !(block.blockType === 'tree_table' && key === 'children')) undeclared.add(key);
    if (undeclared.size) problems.push(`row(s) carry column(s) the block meta does not declare (${[...undeclared].slice(0, 6).join(', ')}${undeclared.size > 6 ? ', …' : ''}): their values are not returned`);

    // ── period ──
    // The live lists never state a statistics date (statisticsDate ""): they state the days they cover in extra.startDateDtm / extra.endDateDtm (YYYY-MM-DD) instead — the page prints
    // them as 开播时间 start~end. For those the view says so (`statisticsDate: 'absent'`) and the window is read from extra. A block that states both is held to both; any other block
    // without a statistics date is a problem.
    const stated = block.statisticsDate !== undefined && block.statisticsDate !== null && block.statisticsDate !== '';
    const extra = isObject(block.extra) && ('startDateDtm' in block.extra || 'endDateDtm' in block.extra) ? { start: block.extra.startDateDtm, end: block.extra.endDateDtm } : null;
    const extraDays = extra !== null && isCalendarDate(extra.start) && isCalendarDate(extra.end);
    if (extra !== null && !extraDays) problems.push(`the window the block states in extra (${JSON.stringify(extra.start)}…${JSON.stringify(extra.end)}) is not two days`);
    let period = null;
    if (filterMap && !stated && spec.statisticsDate === 'absent') {
        if (extraDays) {
            period = { ...periodOf(filterMap, extra.end.replaceAll('-', ''), now, block.blockType), statisticsDate: null, statedIn: 'extra' };
            notes.push('the block states no statistics date (statisticsDate is empty, as the live lists answer outside real time): the days it covers are the ones it states in extra (startDateDtm…endDateDtm)');
        } else {
            period = { mode: modeOf(filterMap), days: null, statisticsDate: null, window: null, trendWindow: null, trendMonths: null, comparedWith: null, notYetAvailable: [], problems: [] };
            problems.push('the block states neither a statistics date nor the days it covers (extra.startDateDtm / endDateDtm)');
        }
    } else if (filterMap) {
        period = periodOf(filterMap, block.statisticsDate, now, block.blockType);
    }
    if (period?.window && extraDays && (extra.start !== period.window.start || extra.end !== period.window.end)) {
        period.problems = [...period.problems, `the days the block states in extra (${extra.start}…${extra.end}) are not the window asked (${period.window.start}…${period.window.end})`];
    }
    if (period) problems.push(...period.problems);
    if (block.blockType === 'time_line' && period?.trendMonths) {
        const months = rows.map((r) => (isObject(r.dtm) ? r.dtm.value : undefined));
        if (months.length !== period.trendMonths.length || months.some((m, i) => m !== period.trendMonths[i])) problems.push(`the trend's months (${months.length}: ${months[0]}…${months[months.length - 1]}) are not the last ${period.trendMonths.length} complete months (${period.trendMonths[0]}…${period.trendMonths[period.trendMonths.length - 1]})`);
    } else if (block.blockType === 'time_line' && period?.trendWindow) {
        const days = rows.map((r) => (isObject(r.dtm) ? r.dtm.value : undefined));
        const want = [];
        for (let d = period.trendWindow.start; d <= period.trendWindow.end; d = addDays(d, 1)) want.push(d);
        if (days.length !== want.length || days.some((d, i) => d !== want[i])) problems.push(`the trend's days (${days.length}: ${days[0]}…${days[days.length - 1]}) are not the ${want.length} days expected (${want[0]}…${want[want.length - 1]})`);
        if (period.notYetAvailable.length) notes.push(`days after the last day with data (${period.notYetAvailable.join(', ')}) are in the window: the platform shows 0 for them — padding, not a measurement`);
    }
    // A summary or list row's dtm is the statistics date in most answers (rolling windows and calendar weeks: 26 of 26 blocks) but not in all: the refund-by-pay-time family in a custom
    // window (dtm 20260924 for windows ending 09-26 and 09-28) and the customer-service overall of a running month (dtm the day before the statistics date). It is reported, not held to.
    if (block.blockType !== 'time_line' && period?.statisticsDate?.date) {
        const off = rows.filter((r) => isObject(r.dtm) && r.dtm.value !== null && String(r.dtm.value) !== String(block.statisticsDate));
        if (off.length) notes.push(`${off.length} row(s) carry a dtm (${[...new Set(off.map((r) => r.dtm.value))].join(', ')}) that is not the statistics date ${block.statisticsDate} — seen for the refund-by-pay-time blocks in a custom window and for a running month; not held against the answer`);
    }

    // ── count ── (a tree list is paged by its LEAF rows: the order detail's count is the SKU lines, its top rows the packages; the category tree's count is its top rows)
    const isList = block.blockType === 'flat_table' || block.blockType === 'tree_table';
    // a merged block (the page's aggregate request: the 服务雷达) answers count 0 beside its rows — its count is not a row count and is not used (spec.countless)
    const count = isList && !spec.countless ? block.count : null;
    if (isList && spec.countless) notes.push(`the merged block's count (${JSON.stringify(block.count)}) is not its row count (it answers ${rows.length} rows): not used`);
    const measured = spec.countBy === 'leaves' ? leafRows(rows) : rows.length;
    const unit = spec.countBy === 'leaves' ? 'leaf rows' : 'rows';
    if (block.blockType === 'single_data' && rows.length !== 1) problems.push(`a single_data block has ${rows.length} rows, not 1`);
    if (isList && !spec.countless) {
        if (!Number.isInteger(count) || count < 0) throw changed(`block ${spec.key}: the count ${JSON.stringify(count)} is not a row count; a list without a usable count is a changed answer`);
        if (ask.size === undefined) { if (measured !== count) problems.push(`the block answers ${measured} ${unit} for a count of ${count}`); }
        else {
            const expected = Math.max(0, Math.min(ask.size, count - ((ask.page ?? 1) - 1) * ask.size));
            if (measured !== expected) problems.push(`page ${ask.page ?? 1} of size ${ask.size} should hold ${expected} of ${count} ${unit}, it holds ${measured}`);
        }
    }

    // ── columns ──
    const observed = observe(rows);
    const columns = declared.map(({ c, role }) => columnInfo(c, role, observed[c.key] ?? {}));
    // a list whose rows hold different measures (the 服务雷达: a duration, a rate, a score) has its unit per row, not per column (spec.rowUnits)
    if (spec.rowUnits) for (const c of columns) if (spec.rowUnits.columns.includes(c.key)) { delete c.unitHint; c.unitPerRow = true; }
    const omitted = full ? [] : columns.filter((c) => c.kind === 'nested').map((c) => c.key);
    const omit = new Set(omitted);
    const shownColumns = columns.filter((c) => !omit.has(c.key));

    // ── cells ──
    const nullByColumn = {};
    const ratio = { checked: 0, agree: 0, disagree: [] };
    const declaredAbsent = new Set();
    const labelAbsent = new Set();
    const notNumber = {};
    for (const row of rows) {
        for (const col of columns) {
            const cell = row[col.key];
            if (!isObject(cell) || !('value' in cell)) throw changed(`block ${spec.key}: the cell of column ${col.key} is not {value, …}`);
            if (cell.value === null) nullByColumn[col.key] = (nullByColumn[col.key] ?? 0) + 1;
            if (numericKind(col.kind) && cell.value !== null && !(typeof cell.value === 'number' && Number.isFinite(cell.value))) notNumber[col.key] = (notNumber[col.key] ?? 0) + 1;
            // a label column (a dimension) that declares a comparison figure does not carry it (seller2TabDataTrend's dtm declares ratio: 0 of 7 cells have it): a label has none
            for (const f of col.comparison) if (!(f in cell)) (col.role === 'dimension' ? labelAbsent : declaredAbsent).add(`${col.key}.${f}`);
            for (const f of Object.keys(cell)) if (f !== 'value' && !FIGURES.includes(f)) problems.push(`the cell of ${col.key} has an unknown field ${f}`);
            const r = ratioCheck(cell);
            if (r) {
                ratio.checked += 1;
                if (r.ok) ratio.agree += 1; else if (ratio.disagree.length < 5) ratio.disagree.push({ column: col.key, value: cell.value, lastData: cell.lastData, ratio: cell.ratio, expected: Number(r.expected.toFixed(4)) });
            }
        }
    }
    if (ratio.checked > ratio.agree) problems.push(`${ratio.checked - ratio.agree} of ${ratio.checked} cells carry a ratio that is not value / lastData − 1`);
    for (const [key, n] of Object.entries(notNumber)) problems.push(`column ${key} (${columns.find((c) => c.key === key).kind}) holds ${n} value(s) that are not numbers`);
    for (const [key, o] of Object.entries(observed)) if (o.text && o.number) problems.push(`column ${key} mixes numbers and text`);
    if (declaredAbsent.size) problems.push(`declared comparison figure(s) absent from the cells: ${[...declaredAbsent].slice(0, 6).join(', ')}${declaredAbsent.size > 6 ? ', …' : ''}`);
    if (labelAbsent.size) notes.push(`label column(s) declare a comparison figure their cells do not carry (${[...labelAbsent].join(', ')}): a label has no comparison — not held against the answer`);
    const nullTotal = Object.values(nullByColumn).reduce((a, b) => a + b, 0);

    // ── order ──
    let order = null;
    if (ask.order) {
        const col = columns.find((c) => c.key === ask.order.field);
        if (!col) order = { field: ask.order.field, dir: ask.order.dir, checked: 0, sorted: null, unverified: 'the field is not a column of the block' };
        else {
            const values = rows.map((r) => r[col.key].value).filter((v) => typeof v === 'number');
            // fewer than two numbers show no order: nothing was checked (an empty list or one row is not evidence that the sort was applied)
            order = values.length < 2
                ? { field: col.key, dir: ask.order.dir, checked: values.length, sorted: null, unverified: values.length === 0 ? 'no row with a number in that column' : 'one row: no order to see' }
                : { field: col.key, dir: ask.order.dir, checked: values.length, sorted: sortedBy(values, ask.order.dir) };
            if (order.sorted === false) problems.push(`the rows are not in ${ask.order.dir} order of ${col.key} — the platform did not apply the sort`);
        }
    }

    // ── rows ──
    const withheld = spec.rowsPolicy === 'withheld' && !raw;
    let outRows = null;
    if (!withheld) {
        outRows = rows.map((row) => {
            const flat = flatten(row, keys, spec.key, omit);
            const kids = block.blockType === 'tree_table' ? childRows(row, spec.key, omit) : null;
            return kids ? { ...flat, children: kids } : flat;
        });
    }
    if (omitted.length) notes.push(`nested column(s) left out (${omitted.join(', ')}): --full returns them`);
    let rowUnits = null;
    if (spec.rowUnits) {
        const { by, metrics, columns: perRow } = spec.rowUnits;
        rowUnits = rows.map((row, i) => {
            const name = isObject(row[by]) ? row[by].value : undefined;
            const metric = Object.hasOwn(metrics, name) ? metrics[name] : null;
            if (!metric) problems.push(`row ${i}: ${by} ${JSON.stringify(name)} is not one of the rows this view knows (${Object.keys(metrics).join(', ')})`);
            const info = metric ? columnInfo({ key: metric, name }, 'metric') : null;
            return { row: i, [by]: name ?? null, metric, columns: perRow, unit: info?.unit ?? null, label: info?.label ?? null, source: info?.source ?? null };
        });
        notes.push(`the ${perRow.join(', ')} of each row are in the unit of that row's own metric (rowUnits): the rows hold different measures`);
    }
    const withEx = columns.filter((c) => c.comparison.includes('ex')).map((c) => c.key);
    if (withEx.length) notes.push(`column(s) ${withEx.join(', ')} carry an "ex" figure the platform adds (its post-processor is named similar_data_ex): returned as <key>__ex and not interpreted — what it is was not established`);
    const numeric = columns.filter((c) => c.role === 'metric' && numericKind(c.kind));
    // Missing vs zero at block level. A summary whose every figure is null is a window the platform has NO rows for (the account's days before its first data): not zeros. A trend fills such
    // days with 0 (13 of 13: the trend showed 0, the same day's 1-day summary null), so an all-zero trend row is a measured zero OR a filled one — it is listed, and only that day's summary tells.
    let allMissing = false;
    if (block.blockType === 'single_data' && rows.length === 1 && numeric.length > 0 && numeric.every((c) => rows[0][c.key].value === null)) {
        allMissing = true;
        notes.push(`every one of the ${numeric.length} figures is missing (null): the platform has no rows for this window — these are not zeros`);
    }
    let zeroRows = null;
    if (block.blockType === 'time_line' && numeric.length > 0) {
        const skip = new Set(period?.notYetAvailable ?? []);
        const days = rows.filter((r) => !skip.has(r.dtm?.value) && numeric.every((c) => r[c.key].value === 0 || r[c.key].value === null) && numeric.some((c) => r[c.key].value === 0)).map((r) => r.dtm?.value);
        if (days.length) {
            zeroRows = { days, why: 'every figure of these rows is 0: a measured zero, or a day the platform has no rows for, which a trend fills with 0 (that day\'s 1-day summary is then null): only the summary tells' };
            notes.push(`${days.length} trend row(s) are all zeros (${days.slice(0, 3).join(', ')}${days.length > 3 ? ', …' : ''}): ${zeroRows.why}`);
        }
    }
    const result = {
        blockKey: block.blockKey, blockName: typeof block.blockName === 'string' ? block.blockName : null, blockType: block.blockType, statisticsDate: stated ? block.statisticsDate : null,
        period, count, columns: shownColumns,
        unitCoverage: { metrics: numeric.length, withUnit: numeric.filter((c) => c.unit !== null).length, hinted: numeric.filter((c) => c.unit === null && c.unitHint).length },
        rows: outRows, ...(rowUnits ? { rowUnits } : {}), nullCells: { total: nullTotal, byColumn: nullByColumn }, ...(allMissing ? { allMissing } : {}), ...(zeroRows ? { zeroRows } : {}), checks: { ratio, order }, problems, notes,
    };
    if (withheld) {
        result.rowsWithheld = { count: measured, unit, reason: spec.withheldReason ?? 'rows may carry personal data or were never seen in this account; --raw returns them and marks the result sensitive' };
    }
    if (spec.peer) result.peer = spec.peer;
    return result;
}

/**
 * The comparison of a summary block against a SEPARATE read of the previous window: each cell's lastData must be that read's value, and its ratio value / previous − 1.
 * The previous window can only be read as a CUSTOM range, and a custom window is not the same as a rolling window of the same days for a distinct count (visitors, people who added to
 * cart) or an average: the platform adds the days' distinct counts up (docs/VALIDATION.md §二十七). So a cell that disagrees is only a real disagreement when the CURRENT window read as
 * a custom range gives the very value the rolling read did (`sameWindow`, read when something disagrees — see classifyDisagreements).
 */
export function compareWithPrevious(current, previous) {
    const out = { cells: 0, lastData: { checked: 0, agree: 0 }, ratio: { checked: 0, agree: 0 }, skipped: { noBase: 0, notNumber: 0 }, disagree: [] };
    if (!current.rows || !previous.rows || current.rows.length !== 1 || previous.rows.length !== 1) return { ...out, unavailable: 'both reads must be a one-row summary block' };
    const [cur] = current.rows;
    const [prev] = previous.rows;
    for (const col of current.columns) {
        if (col.role !== 'metric' || !(col.key in cur) || !(`${col.key}__ratio` in cur)) continue;
        out.cells += 1;
        const value = cur[col.key];
        const base = prev[col.key];
        const ratio = cur[`${col.key}__ratio`];
        if (typeof value !== 'number' || typeof base !== 'number') { out.skipped.notNumber += 1; continue; }
        if (`${col.key}__lastData` in cur) {
            const last = cur[`${col.key}__lastData`];
            if (typeof last === 'number') {
                out.lastData.checked += 1;
                if (last === base || Math.abs(last - base) <= 1e-9 * Math.max(1, Math.abs(base))) out.lastData.agree += 1;
                else out.disagree.push({ column: col.key, what: 'lastData', lastData: last, previousWindow: base });
            }
        }
        if (typeof ratio !== 'number') { out.skipped.notNumber += 1; continue; }
        if (base === 0) { out.skipped.noBase += 1; continue; }
        out.ratio.checked += 1;
        const expected = value / base - 1;
        if (agrees(expected, ratio)) out.ratio.agree += 1;
        else out.disagree.push({ column: col.key, what: 'ratio', ratio, expected: Number(expected.toFixed(4)), value, previousWindow: base });
    }
    return out;
}

/**
 * Split the disagreements of compareWithPrevious: a column whose CURRENT window, read as a custom range (`sameWindow`), is not the value the rolling read gave is mode-sensitive — its
 * previous window read as a custom range is not the platform's rolling base, so the disagreement says nothing about the ratio; one whose current value is the same either way is a
 * real disagreement. Returns a new comparison: `disagree` holds the real ones, `modeSensitive` the others.
 */
export function classifyDisagreements(cmp, current, sameWindow) {
    const [cur] = current.rows;
    const [same] = sameWindow.rows ?? [];
    const modeSensitive = [];
    const real = [];
    for (const d of cmp.disagree) {
        const a = cur?.[d.column];
        const b = same?.[d.column];
        if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) > 1e-9 * Math.max(1, Math.abs(a))) modeSensitive.push({ column: d.column, what: d.what, rolling: a, custom: b });
        else real.push(d);
    }
    const seen = new Set();
    const sensitiveColumns = modeSensitive.filter((m) => !seen.has(m.column) && seen.add(m.column));
    return { ...cmp, disagree: real, modeSensitive: sensitiveColumns, ratio: { ...cmp.ratio, notComparable: modeSensitive.filter((m) => m.what === 'ratio').length }, lastData: { ...cmp.lastData, notComparable: modeSensitive.filter((m) => m.what === 'lastData').length } };
}
