// Shared pieces of the 罗盘 search / market-rank commands (module cp-b: CP-08 search, CP-15 market rank lists).
//
// What every one of these pages sends (captured 2026-09-28, each page loaded once, default view):
// - the window is the page's 近7天: date_type 21, begin_date / end_date "YYYY/MM/DD 00:00:00" = the 7 days ending
//   yesterday (Beijing time). No other date_type / window was ever sent to these endpoints, so no other window is offered
//   (see last7Days). The window a caller cannot choose is the price of not guessing what 1 / 2 / 20 / 23 / 3 / 4 would do.
//   "Ending yesterday" is what the capture showed in the daytime; the page's date picker ends its windows at the last day the platform has data for, which in the early hours is the day before
//   (found live 2026-10-10 02:38: windows ending yesterday were refused, st 100008 「日期校验失败」). A spec that names its page's picker (`picker: { biz, path }`, or a sibling endpoint's - date-windows.mjs PICKER_ENDPOINTS -, runRankBoard / runWindowList) has
//   the runner read the picker's configuration first and alone and take the 近7天 window from it (picker-window.mjs); the result's window then carries latestDate, endsYesterday and from too.
// - the rank lists take an industry and a category. The page reads them from GET /compass_api/config_center/category/
//   cate_list?level=4&scene=<n>&default_cate_to_level=2 and sends the answer's default: data.industry_id, and data.cate_id
//   (a second-level category). Some lists send the category alone, most send "<first-level id>,<second-level id>" where
//   the first-level id is the second-level category's parent in the answer's tree (data.cate_list: industry → first
//   level → second level). On each of the ten cate_list answers the eight rank / search pages loaded before their rank
//   request, cate_id was the second-level id that page's rank request carried, industry_id its industry_id, the tree path
//   was industry → first → second (once) and the first-level id was that path's middle node. readDefaultCategory derives
//   the same ids and refuses any other shape (not found at the second level, or found under two parents).
// - table answers: data.module_data.<module>.compass_general_table_value = { basic_meta, data: [{ cell_info: {…} }],
//   data_key_list, meta, page_result: { page_no, page_size, total } }. Cells (cell_type 1 text / number, 2 metric with
//   index_values, and entity cells 51 room, 52 video, 54 shop, 55 author, 70 product list, 72 video list) — see metric().
//   The two product boards use another shape (data.data_result / data.card_list with value_range cells: valueRange()), and the
//   shop's own product / card / traffic lists a third (rows at the top level, nested <name>_index_values cells: nestedMetric()).
//
// Units of the cells: the codes are common.mjs's (1 text, 3 fen, 4 ratio, 5 count, 6 no value), and the page's own front end
// (the shared value formatter in the captured bundles, 2026-09-28) defines the same enumeration: STR 1, TIME 2, PRICE 3,
// RATIO 4, NUMBER 5, NAN 6, with the string forms "time" / "price" / "ratio" / "number" / "nan" — and formats PRICE
// as value × 0.01 with a "¥" prefix (so a price is FEN), RATIO as value × 100 with a "%" suffix, NUMBER as a plain number.
// Code 2 (TIME) is not in common.mjs and stays a code with no name. On these pages the meaning is therefore the front end's
// own; what was not done is a comparison with the page's display (no screenshot). Independent corroboration, all offline: the
// shop's own row of the shop rank had a pay_amt very close to, and a little below, the same shop's 交易 overview pay_amt for the
// same window; in the two product boards (value_range cells with the unit strings) the unit price implied by each row's
// amount and count ranges [amount.lower / count.upper, amount.upper / count.lower] contained the product's displayed price × 100
// on every single-price row captured and × 1 on none; and on the shop's own lists the same quantity read from two endpoints
// (the product list and the product-card list) was exactly equal on some products.
//
// Enumerations the same bundles define (used for the *Name fields; a code that is not listed stays a code with name null):
// product_status 0 ONSALE (售卖中), 1 BLOCKED (封禁中), 2 OFFSHELVE (已下架), 3 DELETED (已删除); video_status 0 DEFAULT,
// 1 PUBLIC, 2 PRIVACY, 3 DELETED; live_status 0 UNKNOW, 1 PREPARE, 2 LIVING, 3 PAUSE, 4 FINISH. (One more table in the bundle
// maps live statuses 0–3 to 未开播 / 直播中 / 已结束 / 已暂停 for the shop's own rooms; it does not agree with the enum above, so
// only the enum is used, and all the rows captured on the live board were 4 with a start and an end inside the window.)
//
// Market data of other shops comes as ranges: a metric cell carries extra_value { lower, upper } instead of value, and
// only the caller's own row carries exact values. metric() keeps both, never turns a range into a point.
//
// A cell whose unit is 6 has NO value, whatever else it carries: the page shows "-" for it (its formatter is handed { unit: 6 }
// when a figure is missing or falsy). The platform does not always leave the number out of such a cell — the shop's product-card
// list answered its 较上周期 (out_period_ratio) on 62 cells of one page as { unit: 6, value: 0 }, the platform's way of saying
// "there is nothing to compare with", not "0 % change". cellValue() is the one reader of a cell's number and gives null for
// unit 6, so no projection here turns a no-value cell into a 0 (or into any other number).
//
// What a row must carry (checked, SCHEMA_MISMATCH otherwise): every metric column a command projects. Each of the 232 rows
// captured over the twelve boards and lists (2026-09-28, page 1 each) carried every projected metric cell, as an object with its
// payload (index_values or value; value_range on the two product boards; the nested <name>_index_values.index_values of the
// shop's own lists); the platform's way of showing "no number" is a unit-6 cell inside that object, never a missing cell. A missing,
// null or empty metric cell is therefore a changed answer (a renamed column, say), not "the platform has no value", and is not
// projected as a null that would read as the latter. The same goes for a first page with no rows while the answer's own total
// counts some (firstPageHasRows), and for the card answers with no indicator named in meta (flowCardRows).

import { DyError, usageError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { beijingDate, listOptions, objectField, readJson, readList, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { UNITS, cellNumber, pickerFields, windowViaPicker } from './common.mjs';

export const RANK_DATE_TYPE = '21';
export const RANK_DATE_TYPE_NAME = '近7天';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** True for the unit code of a cell with no value: 6 (NAN), or its string forms "6" / "nan" (the value_range cells name units by string). */
const noValueUnit = (unit) => unit === 6 || unit === '6' || unit === 'nan';

/**
 * The number in a { unit, value } cell, or null when the cell carries none — and null when its unit is 6 (no value), even if a
 * `value` sits next to it: { unit: 6, value: 0 } is "-" on the page, not zero. Use this, never cellNumber, on the cells here.
 */
export function cellValue(x) {
    return isObject(x) && !noValueUnit(x.unit) ? cellNumber(x) : null;
}

/** The current time of a run in ms: the clock a test injected (ctx.now), else the real one. */
export function nowOf(ctx) {
    return typeof ctx?.now === 'function' ? ctx.now() : Date.now();
}

/**
 * The 近7天 window the captured pages send: date_type 21, the 7 days ending yesterday (Beijing time). It is the only
 * window offered: every request to these endpoints in the captures carried exactly this one, so what date_type 21 does
 * with any other begin / end pair, or what 20 / 23 / 1 / 2 would answer, has not been seen. The window itself is the page's
 * own: its code defines the date types (realTime 1, date 2, week 3, month 4, …, yesterday 20, seven 21, thirty 23, ninety 24,
 * promotion 100, custom 999) and the quick options' start offsets { 20: 0, 21: 6, 23: 29 } days before the end date — so 21 is
 * end − 6 … end, as here, and the end is yesterday. What an endpoint answers for another type is not in the code.
 */
export function last7Days(today = beijingDate(0)) {
    const noon = (d) => Date.parse(`${d}T12:00:00+08:00`);
    const end = beijingDate(-1, noon(today));
    return { dateType: RANK_DATE_TYPE, begin: beijingDate(-6, noon(end)), end };
}

const slashed = (d) => `${d.replace(/-/g, '/')} 00:00:00`;

/** The window as the page's query fields. */
export function windowQuery(w) {
    return { begin_date: slashed(w.begin), end_date: slashed(w.end), date_type: w.dateType };
}

/** SCHEMA_MISMATCH in the wording read.mjs uses for its own checks. */
export function mismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

// ---- category ------------------------------------------------------------------------------------------------------

export const CATEGORY_OPTIONS = { 'industry-id': { type: 'string' }, 'category-id': { type: 'string' } };

/** Help lines for the two category options; `parts` is 1 (one id) or 2 ("first-level,second-level"). */
export function categoryHelp(parts, scene, { level = null, shape: shapeText = null } = {}) {
    const shape = shapeText ?? (parts === 1 ? '<second-level category id>' : '<first-level id>,<second-level id>');
    return `  --industry-id <n>    industry, as the page sends it (give with --category-id, or neither)
  --category-id <ids>  ${shape} — the page's own shape for this list (default: the page's default category, read with
                       one extra request: GET /compass_api/config_center/category/cate_list, scene ${scene}${level === null ? '' : `, level ${level}`}; the result says
                       which ids were used). Only the default category has been seen sent; another one is your choice.
`;
}

const DIGITS = /^\d+$/;

/**
 * The category the caller gave, validated before anything is sent, or null when none was given (the page's default is
 * read then). `parts`: 1 id (shop rank) or 2 ids joined by a comma (the other lists).
 */
export function givenCategory(opts, parts) {
    const industry = opts['industry-id'];
    const category = opts['category-id'];
    if (industry === undefined && category === undefined) return null;
    if (industry === undefined || category === undefined) {
        throw usageError('give --industry-id and --category-id together, or neither (then the page\'s default category is read)');
    }
    if (!DIGITS.test(industry)) throw usageError(`--industry-id must be digits (got "${industry}")`);
    const ids = category.split(',');
    if (ids.length !== parts || !ids.every((x) => DIGITS.test(x))) {
        throw usageError(parts === 1
            ? `--category-id must be one category id, digits only, as this list's page sends it (got "${category}")`
            : `--category-id must be "<first-level id>,<second-level id>", digits joined by a comma, as this list's page sends it (got "${category}")`);
    }
    return { industryId: industry, categoryId: category, source: 'given' };
}

/** Every path of nodes from the tree's root down to a node with this cate_id (an id can occur more than once in the tree). */
function categoryPaths(nodes, id, trail = [], found = []) {
    for (const n of nodes) {
        if (!isObject(n)) continue;
        const here = [...trail, n];
        if (String(n.cate_id) === id) found.push(here);
        if (Array.isArray(n.children)) categoryPaths(n.children, id, here, found);
    }
    return found;
}

const idText = (v) => (typeof v === 'string' || typeof v === 'number') && DIGITS.test(String(v)) ? String(v) : null;

/**
 * The page's category tree for a scene: one GET of cate_list (level 4, default_cate_to_level 2, the query the rank pages send),
 * checked against the shape seen: { data: { industry_id, industry_name, cate_id, cate_name, cate_list: [root…] } } with every
 * node { cate_id, cate_name, children? }. Answers { json, data, what }. `headers` ([[name, value]], default none) is what the page's own cate_list request carries
 * beyond the query: all 18 captured ones carry x-e2e-platform and Agw-Js-Conv (common.mjs APP_HEADERS), which a caller whose own page request carries them passes; the wave-1
 * rank commands were sampled live without and pass nothing (the default), so their request is unchanged.
 */
export async function readCategories(t, site, { scene, label, level = '4', headers = [] }) {
    const what = `${label} category (cate_list scene ${scene}${level === '4' ? '' : `, level ${level}`})`;
    const request = buildRequest({
        site, path: '/compass_api/config_center/category/cate_list',
        query: { level: String(level), scene: String(scene), default_cate_to_level: '2' },
        headers,
    });
    const json = await readJson(t, site, request, { what });
    const data = objectField(json, 'data', what);
    rowsField(data, 'cate_list', what);
    return { json, data, what };
}

/**
 * The default category the tree names, in the shape of `parts` (1: the second-level id; 2: "first-level,second-level"):
 * { industryId, categoryId, source, industryName, categoryName, firstLevelId, secondLevelId }. The default (data.cate_id) must be
 * a second-level category — industry → first level → second level, three nodes deep — under data.industry_id, and occur once
 * there, or the tree is not the one this was built on.
 */
export function defaultCategory({ data, what }, { scene, parts, depth = 3, level = '4' }) {
    const industryId = idText(data.industry_id);
    const secondId = idText(data.cate_id);
    if (!industryId) throw mismatch(what, '"industry_id" is not a numeric id');
    if (!secondId) throw mismatch(what, '"cate_id" is not a numeric id');
    // depth 3 (the default): industry → first level → second level; depth 2 (the level 1 tree, which the hot-word board reads): industry → first level, the default being that first-level category
    const paths = categoryPaths(data.cate_list, secondId).filter((p) => p.length === depth && String(p[0].cate_id) === industryId);
    const kind = depth === 2 ? 'a first-level' : 'a second-level';
    if (paths.length === 0) throw mismatch(what, `the default category is not ${kind} category under the default industry in "cate_list"`);
    if (paths.length > 1) throw mismatch(what, `the default category occurs more than once at ${kind.slice(2)} of "cate_list"; its parent is ambiguous`);
    const firstId = idText(paths[0][1].cate_id);
    if (!firstId) throw mismatch(what, 'the default category\'s first-level parent has no numeric id');
    if (depth === 2 && parts !== 1) throw new TypeError('a depth-2 default category is one id');
    return {
        industryId,
        categoryId: parts === 1 ? secondId : `${firstId},${secondId}`,
        source: `default (cate_list scene ${scene}${level === '4' ? '' : `, level ${level}`})`,
        industryName: typeof data.industry_name === 'string' && data.industry_name ? data.industry_name : null,
        categoryName: typeof data.cate_name === 'string' && data.cate_name ? data.cate_name : null,
        firstLevelId: firstId,
        secondLevelId: secondId,
    };
}

/** The page's default category for a scene: readCategories then defaultCategory, minus the tree ids the commands do not send. */
export async function readDefaultCategory(t, site, { scene, parts, label, level = '4', depth = 3, headers = [] }) {
    const found = await readCategories(t, site, { scene, label, level, headers });
    const { firstLevelId, secondLevelId, ...category } = defaultCategory(found, { scene, parts, depth, level });
    return category;
}

export { idText };

// ---- paging --------------------------------------------------------------------------------------------------------

/** Help for the paging options; `size` is the one page size the page sends. */
export function rankListHelp(size) {
    return `  --page-size <n>      rows per request, at most ${size} (the page's own size is the only one seen; default ${size})
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 1: the first page; with --limit, as many as the limit needs)
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}`;
}

/** Paging for a rank list: the page's own size, and ONE page unless --max-pages or --limit asks for more. */
export function rankPaging(opts, { pageSize }) {
    const asked = opts['max-pages'] === undefined && opts.limit === undefined ? { ...opts, 'max-pages': '1' } : opts;
    return listOptions(asked, { defaultPageSize: pageSize, maxPageSize: pageSize });
}

// ---- table answers -------------------------------------------------------------------------------------------------

/** A metric cell of a table row that carries its payload: an object with index_values (cell_type 2) or value (cell_type 1). */
const hasCellPayload = (c) => isObject(c) && (isObject(c.index_values) || isObject(c.value));

/**
 * The rows and the total of one table answer (data.module_data.<moduleKey>.compass_general_table_value), checked against
 * the shape seen: every row an object with a cell_info object, an id (`idOf(row)`, non-empty), a numeric rank (its
 * `rank` cell, see rankOf) and — for each name in `metrics`, the metric columns the command projects — a cell carrying its payload
 * (index_values or value; unit 6 inside it is the platform's "no number", an absent or empty cell is not), page_result.total a count.
 */
export function tablePage(json, moduleKey, what, idOf, idName, metrics) {
    if (!Array.isArray(metrics)) throw new TypeError('tablePage: the metric columns every row must carry are required');
    const data = objectField(json, 'data', what);
    const module = objectField(objectField(data, 'module_data', what), moduleKey, what);
    const table = objectField(module, 'compass_general_table_value', what);
    const list = rowsField(table, 'data', what);
    list.forEach((row, i) => {
        if (!isObject(row) || !isObject(row.cell_info)) throw mismatch(what, `row ${i} of "data" has no cell_info`);
        const id = idOf(row);
        if (id === undefined || id === null || id === '') throw mismatch(what, `row ${i} of "data" has no ${idName}`);
        if (rankOf(cellOf(row, 'rank')).rank === null) throw mismatch(what, `row ${i} of "data" has no rank`);
        for (const m of metrics) {
            if (!hasCellPayload(cellOf(row, m))) throw mismatch(what, `row ${i} of "data" has no "${m}" cell carrying index_values or value`);
        }
    });
    return { list, total: totalField(objectField(table, 'page_result', what), 'total', what) };
}

/**
 * The rows and the total of one list answer of the older shape (data.<listField> = [row…], data.page_result.total), used by the
 * product boards: every row an object with a product_info object carrying an id (`idOf(row)`, non-empty) and a numeric
 * rank (`rankOfRow(row)`), the total a count.
 */
export function listPage(json, listField, what, idOf, idName, rankOfRow) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, listField, what);
    list.forEach((row, i) => {
        if (!isObject(row) || !isObject(row.product_info)) throw mismatch(what, `row ${i} of "${listField}" has no product_info`);
        const id = idOf(row);
        if (id === undefined || id === null || id === '') throw mismatch(what, `row ${i} of "${listField}" has no ${idName}`);
        if (typeof rankOfRow(row) !== 'number') throw mismatch(what, `row ${i} of "${listField}" has no rank`);
    });
    return { list, total: totalField(objectField(data, 'page_result', what), 'total', what) };
}

/** The cell object `key` of a table row, or null when the row has none. */
export function cellOf(row, key) {
    const c = row?.cell_info?.[key];
    return isObject(c) ? c : null;
}

/** A text cell (cell_type 1: value { unit: 1, value_str }), or null when it carries no text (unit 6, empty or missing). */
export function textOf(cell) {
    const s = cell?.value?.value_str;
    return typeof s === 'string' && s !== '' ? s : null;
}

/** A number cell (value { unit, value }) — a count, an id kept as a number, a 0/1 flag — or null when it carries none (unit 6 carries none). */
export function numberOf(cell) {
    return cellValue(cell?.value);
}

/**
 * A 0/1 flag kept in a metric cell's index_values.value (is_cate_query, is_my_rank): true for 1, false for 0, null for anything
 * else — a cell with no number (unit 6, even one that carries a 0) is unknown, not false.
 */
export function flagOf(cell) {
    const n = cellValue(cell?.index_values?.value);
    return n === 1 ? true : n === 0 ? false : null;
}

/**
 * A metric cell as { unit, unitCode, value, lower, upper }, plus changeRatio when the cell carries out_period_ratio
 * (较上周期, a fraction) and unauthorized when the range block carries that flag. Both encodings the tables use:
 * - cell_type 2: index_values { value?, extra_value?: { lower, upper, unauthorized? }, out_period_ratio?, … };
 * - cell_type 1: value { unit, value }.
 * value is the exact figure; lower and upper the range other shops' figures come as — null when the cell has none, never
 * a point invented from a range. A cell with unit 6 (no value) has all three null. unitCode is the platform's own code;
 * unit its name from common.mjs (null for a code that is not mapped there). unauthorized is the platform's number
 * (1 on the cells that carry neither a range nor a value, unit 6 without a number on the cells that carry a range).
 * A missing cell is null.
 */
export function metric(cell) {
    if (!isObject(cell)) return null;
    const iv = isObject(cell.index_values) ? cell.index_values : null;
    const exact = iv ? iv.value : cell.value;
    const range = iv && isObject(iv.extra_value) ? iv.extra_value : null;
    const codes = [exact?.unit, range?.lower?.unit, range?.upper?.unit].filter((u) => u !== undefined && u !== null);
    const unitCode = codes.find((u) => u !== 6) ?? codes[0] ?? null;
    const out = {
        unit: unitName(unitCode),
        unitCode,
        value: cellValue(exact),
        lower: cellValue(range?.lower),
        upper: cellValue(range?.upper),
    };
    if (iv && 'out_period_ratio' in iv) out.changeRatio = cellValue(iv.out_period_ratio);
    if (range && 'unauthorized' in range) out.unauthorized = cellValue(range.unauthorized);
    return out;
}

// The unit strings of the value_range cells (product boards) and the names this project gives them. "price" is fen: in the
// two lists that use it, the unit price implied by each row's amount and count ranges contained the product's displayed
// price × 100 on all 17 single-price rows captured and × 1 on none. "number" is a count and "ratio" a fraction in [0, 1]
// (all 40 ratio bounds captured). Any other string keeps unit null and stays visible as unitCode.
export const RANGE_UNITS = Object.freeze({ price: 'fen', number: 'count', ratio: 'ratio' });

/**
 * A value_range cell of a product board — { value_range: [{ unit, value }, { unit, value }] } — as { unit, unitCode,
 * value: null, lower, upper }, lower being the first bound and upper the second (lower < upper on every cell captured). A
 * cell that carries no value_range (missing, or the empty object the boards send for columns they do not fill) is null — the
 * boards call this on the columns they project only after requiring the cell to carry a value_range; one
 * whose value_range is not two { unit, value: number } bounds is SCHEMA_MISMATCH (`what` names the column).
 */
export function valueRange(cell, what = 'value_range') {
    if (cell === undefined || cell === null) return null;
    if (!isObject(cell)) throw mismatch(what, 'the cell is not an object');
    if (!('value_range' in cell)) return null;
    const r = cell.value_range;
    if (!Array.isArray(r) || r.length !== 2 || !r.every((b) => isObject(b) && typeof b.value === 'number' && typeof b.unit === 'string')) {
        throw mismatch(what, '"value_range" is not two { unit, value } bounds');
    }
    const unitCode = r[0].unit;
    // A bound whose unit is "nan" (the front end's string form of unit 6, no value) has no number to give, whatever `value` says.
    const bound = (b) => (noValueUnit(b.unit) ? null : b.value);
    return { unit: nameOf(RANGE_UNITS, unitCode), unitCode, value: null, lower: bound(r[0]), upper: bound(r[1]) };
}

/**
 * The rank of a board row from its rank cell: { rank, lastRank, rankChange, firstOnRank, newInRank }.
 * rankChange is the platform's last_period_change and equals lastRank − rank on every row that carries both (positive = moved
 * up; 20/20, 20/20, 17/17 and 10/10 rows of the four boards captured). lastRank is null on a row with no previous rank
 * (unit 6); firstOnRank is the shop rank's flag for that (1) and newInRank the live / video boards' label for it (「新上榜」).
 * Two encodings: cell_type 2 (index_values.value…) and cell_type 1 (value).
 */
export function rankOf(cell) {
    const iv = isObject(cell?.index_values) ? cell.index_values : null;
    const extra = isObject(iv?.extra_value) ? iv.extra_value : {};
    const label = extra.new_in_rank?.value_str;
    return {
        rank: iv ? cellValue(iv.value) : cellValue(cell?.value),
        lastRank: iv ? cellValue(iv.last_value) : null,
        rankChange: iv ? cellValue(iv.last_period_change) : null,
        firstOnRank: cellValue(extra.first_on_rank),
        newInRank: typeof label === 'string' && label ? label : null,
    };
}

export const PRODUCT_STATUS = Object.freeze({ 0: 'ONSALE', 1: 'BLOCKED', 2: 'OFFSHELVE', 3: 'DELETED' });
export const VIDEO_STATUS = Object.freeze({ 0: 'DEFAULT', 1: 'PUBLIC', 2: 'PRIVACY', 3: 'DELETED' });
export const LIVE_STATUS = Object.freeze({ 0: 'UNKNOW', 1: 'PREPARE', 2: 'LIVING', 3: 'PAUSE', 4: 'FINISH' });

/** The name of an enumeration code, or null (never invented) when the code is not in the table or missing. Own keys only. */
export function nameOf(table, code) {
    return (typeof code === 'number' || typeof code === 'string') && Object.hasOwn(table, code) ? table[code] : null;
}

/** The name common.mjs gives a unit code (fen, ratio, count, none, text), or null for a code it does not list. */
export function unitName(code) {
    return nameOf(UNITS, code);
}

/** A platform id that may arrive as a string or a number: as text, or null. (No id seen here is above 2^53.) */
export function idOf(v) {
    return typeof v === 'string' && v !== '' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : null;
}

/**
 * The products of a product-list cell (cell_type 70: product_list [{ product_id, product_name, product_status,
 * product_audit_status, … }]) as { productId, name, status, statusName, auditStatus }, or null when the cell has no list. Images,
 * page links and QR codes are left out. status is the platform's code and statusName its name in the front end's enum
 * (PRODUCT_STATUS; null for a code not in it); auditStatus is the platform's code, its names were not found.
 */
export function productsOf(cell) {
    const list = cell?.product_list;
    if (!Array.isArray(list)) return null;
    return list.map((p) => ({
        productId: idOf(p?.product_id),
        name: typeof p?.product_name === 'string' ? p.product_name : null,
        status: p?.product_status ?? null,
        statusName: nameOf(PRODUCT_STATUS, p?.product_status),
        auditStatus: p?.product_audit_status ?? null,
    }));
}

// ---- nested cells of the shop's own product / card lists -------------------------------------------------------------------

/**
 * The index_values object of a nested metric cell — cell_info.<name>.<name>_index_values.index_values — the encoding the shop's
 * own product list and product-card list use (each cell: { <name>_index_values: { cell_type, children, index_values } }).
 */
export function nestedIndex(row, name) {
    const v = row?.cell_info?.[name]?.[`${name}_index_values`]?.index_values;
    return isObject(v) ? v : null;
}

/**
 * A nested metric cell as { unit, unitCode, value, lastValue, changeRatio }, or null when the row has no such cell. The shop's
 * own figures are exact (no range). lastValue and changeRatio (out_period_ratio, 较上周期 as a fraction) are null when the cell
 * carries no number for them (unit 6, or the key is missing). unit is the name of the value's unit code. The cell's `benchmark`
 * is not projected: in the product list it was ONE constant per column, the same on all ten rows and in another unit code
 * than the column's value (pay_amt's value was unit 3, its benchmark unit 5), so it is not a per-row figure and what it
 * is was not established; --raw keeps it.
 */
export function nestedMetric(row, name) {
    const iv = nestedIndex(row, name);
    if (!iv) return null;
    const unitCode = iv.value?.unit ?? null;
    return {
        unit: unitName(unitCode),
        unitCode,
        value: cellValue(iv.value),
        lastValue: cellValue(iv.last_value),
        changeRatio: cellValue(iv.out_period_ratio),
    };
}

/** The text of a nested metric cell whose index_values.value is text (unit 1, value_str), or null. */
export function nestedIndexText(row, name) {
    const s = nestedIndex(row, name)?.value?.value_str;
    return typeof s === 'string' && s !== '' ? s : null;
}

/** The text of a sub-cell of a grouped cell — cell_info.<group>.<field> = { value: { value_str } } — or null. */
export function groupText(row, group, field) {
    const s = row?.cell_info?.[group]?.[field]?.value?.value_str;
    return typeof s === 'string' && s !== '' ? s : null;
}

/** The number of a sub-cell of a grouped cell — cell_info.<group>.<field> = { value: { unit, value } } — or null. */
export function groupNumber(row, group, field) {
    return cellValue(row?.cell_info?.[group]?.[field]?.value);
}

/**
 * The indicator rows of a one-row card answer of the product-traffic page — { data: [{ cell_info: { <name>: { <name>_index_value(s):
 * { cell_type, index_values: { value, out_period_ratio?, ahead?, benchmark? } } } } }], meta: [{ index_name, index_display,
 * index_tip }] } — one row per indicator meta names, in meta's order: { indicator, label (the page's own head text), present,
 * unit, unitCode, value, changeRatio, ahead, benchmark }. An indicator meta names but the row does not carry is listed with
 * present false and null numbers (never zeroed). `ahead` is a fraction and `benchmark` a figure in the value's unit, both seen on
 * the overview card only, both read from their names alone (null where the cell has none). data must be exactly one row, and
 * meta must name every indicator in `expected` (the ones the request asked for, or the card's fixed set): the rows come from meta,
 * so a meta that names none — or fewer than expected — would otherwise give an empty or short list that reads as "no indicators".
 */
export function flowCardRows(json, what, expected) {
    if (!Array.isArray(expected) || expected.length === 0) throw new TypeError('flowCardRows: the indicators meta must name are required');
    const data = rowsField(json, 'data', what);
    if (data.length !== 1 || !isObject(data[0]) || !isObject(data[0].cell_info)) throw mismatch(what, '"data" is not one row with a cell_info');
    const meta = rowsField(json, 'meta', what, { id: 'index_name' });
    const named = new Set(meta.map((m) => m.index_name));
    if (named.size === 0) throw mismatch(what, '"meta" names no indicator');
    const unnamed = expected.filter((name) => !named.has(name));
    if (unnamed.length > 0) throw mismatch(what, `"meta" does not name ${unnamed.join(', ')}`);
    const missing = [];
    const rows = meta.map((m) => {
        const iv = nestedIndex(data[0], m.index_name);
        const label = typeof m.index_display === 'string' && m.index_display ? m.index_display : null;
        if (!iv) {
            missing.push(m.index_name);
            return { indicator: m.index_name, label, present: false, unit: null, unitCode: null, value: null, changeRatio: null, ahead: null, benchmark: null };
        }
        const unitCode = iv.value?.unit ?? null;
        return {
            indicator: m.index_name, label, present: true, unit: unitName(unitCode), unitCode, value: cellValue(iv.value),
            changeRatio: cellValue(iv.out_period_ratio), ahead: cellValue(iv.ahead), benchmark: cellValue(iv.benchmark),
        };
    });
    return { rows, missing };
}

/**
 * The rows and the total of a list answer whose rows sit at the top level: { data: [row…], meta, page_result: { total } }
 * (the shop's own lists). Every row an object with a cell_info object, an id (`idOf(row)`) and — for each name in `indexes`, the
 * metric columns the command projects — the nested cell carrying its index_values (nestedIndex; unit 6 inside it is the
 * platform's "no number", an absent cell is not).
 */
export function flatListPage(json, what, idOf, idName, indexes) {
    if (!Array.isArray(indexes)) throw new TypeError('flatListPage: the metric columns every row must carry are required');
    const list = rowsField(json, 'data', what);
    list.forEach((row, i) => {
        if (!isObject(row) || !isObject(row.cell_info)) throw mismatch(what, `row ${i} of "data" has no cell_info`);
        const id = idOf(row);
        if (id === undefined || id === null || id === '') throw mismatch(what, `row ${i} of "data" has no ${idName}`);
        for (const m of indexes) {
            if (nestedIndex(row, m) === null) throw mismatch(what, `row ${i} of "data" has no "${m}" cell carrying index_values`);
        }
    });
    return { list, total: totalField(objectField(json, 'page_result', what), 'total', what) };
}

// ---- running a paged rank command ----------------------------------------------------------------------------------

/**
 * A first page with no rows while the answer's own total counts some is a contradiction, not an empty list: the rows are not
 * where this command was built to find them (or the platform withheld them), and "rows: [], total: 4711" must not read as "the
 * board is empty". A genuinely empty list answers total 0. `got` is a readPage result { list, total, carried? }: `carried` is
 * how many rows the answer held before the command set one aside (the shop board's own row), the list's length when absent.
 * Later pages may be empty while the total says more (the read then stops and reports itself incomplete). Returns `got`.
 */
export function firstPageHasRows(got, page, what) {
    const carried = got.carried ?? got.list.length;
    if (page === 1 && carried === 0 && got.total > 0) throw mismatch(what, `page 1 carries no rows although "total" counts ${got.total}`);
    return got;
}

/**
 * One paged rank / word list, end to end. `spec`:
 *   command, label       names for the result and for messages
 *   path                 the endpoint
 *   pageSize             the page's own rows per request
 *   categoryParts        1 or 2 (see givenCategory)
 *   scene                cate_list scene the page reads its default category with
 *   categoryHeaders      optional: the headers the page's cate_list request carries (none by default; see readCategories)
 *   picker               optional: { biz, path } (or a sibling endpoint's: PICKER_ENDPOINTS) the page's date picker; the window then comes from its configuration, read first and alone (before the category lookup), and the result's
 *                        window carries latestDate, endsYesterday and from (without it: the 7 days ending yesterday by the clock, as before)
 *   query({ page, pageSize, window, category })   the page's query fields (sans what the page SDK adds)
 *   readPage(json, what, kept)   → { list, total, carried? }, checked; `kept` is an object it may store side rows in (`carried`:
 *                        see firstPageHasRows)
 *   rowKey(row), project(row)
 *   extra(kept, opts)    optional: more result keys
 * Options are validated before the transport exists, so a usage error sends nothing and opens nothing.
 */
export async function runRankBoard(opts, ctx, spec) {
    const site = SITES.compass;
    const given = givenCategory(opts, spec.categoryParts);
    const paging = rankPaging(opts, { pageSize: spec.pageSize });
    const clock = last7Days(beijingDate(0, nowOf(ctx)));
    const t = await makeTransport(site, opts, ctx);
    try {
        const window = spec.picker ? await windowViaPicker(t, site, ctx, spec.picker, 'last7', spec.windowLabel ?? spec.label) : clock;
        const category = given ?? await readDefaultCategory(t, site, { scene: spec.scene, parts: spec.categoryParts, label: spec.label, level: spec.categoryLevel ?? '4', depth: spec.categoryDepth ?? 3, headers: spec.categoryHeaders ?? [] });
        const kept = {};
        const list = await readList({
            name: spec.label, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `${spec.label} page ${page}`;
                const request = buildRequest({ site, path: spec.path, query: spec.query({ page, pageSize, window, category }), headers: spec.headers ?? [] });
                return firstPageHasRows(spec.readPage(await readJson(t, site, request, { what }), what, kept), page, what);
            },
            rowKey: spec.rowKey,
            project: opts.raw ? null : spec.project,
        });
        return {
            result: {
                site: site.id, command: spec.command, dateType: window.dateType, dateTypeName: RANK_DATE_TYPE_NAME,
                window: { begin: window.begin, end: window.end, ...pickerFields(window) }, category,
                ...(spec.extra ? spec.extra(kept, opts) : {}),
                ...list,
            },
        };
    } finally {
        t.close();
    }
}

/**
 * A paged list of the 近7天 window with no category (the shop's own product / card lists), end to end, like runRankBoard.
 * `spec`: command, label, path, pageSize, picker optional ({ biz, path }: the page's date picker, as runRankBoard's), query({ page, pageSize, window }), readPage(json, what) → { list, total },
 * rowKey(row), project(row), extra(opts) optional result keys.
 */
export async function runWindowList(opts, ctx, spec) {
    const site = SITES.compass;
    const paging = rankPaging(opts, { pageSize: spec.pageSize });
    const clock = last7Days(beijingDate(0, nowOf(ctx)));
    const t = await makeTransport(site, opts, ctx);
    try {
        const window = spec.picker ? await windowViaPicker(t, site, ctx, spec.picker, 'last7', spec.windowLabel ?? spec.label) : clock;
        const list = await readList({
            name: spec.label, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `${spec.label} page ${page}`;
                const request = buildRequest({ site, path: spec.path, query: spec.query({ page, pageSize, window }) });
                return firstPageHasRows(spec.readPage(await readJson(t, site, request, { what }), what), page, what);
            },
            rowKey: spec.rowKey,
            project: opts.raw ? null : spec.project,
        });
        return {
            result: {
                site: site.id, command: spec.command, dateType: window.dateType, dateTypeName: RANK_DATE_TYPE_NAME,
                window: { begin: window.begin, end: window.end, ...pickerFields(window) }, ...(spec.extra ? spec.extra(opts) : {}), ...list,
            },
        };
    } finally {
        t.close();
    }
}

export { isObject };
