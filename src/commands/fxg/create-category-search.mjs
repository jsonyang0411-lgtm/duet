// `fxg category-search`: find a product category by keyword — the search box of the category picker the 商品管理 / 商品发布 pages use, so that a LEAF category id can be found
// for `fxg product-create --category-id`. MODULE-MAP FX-01 / FX-03 (类目; 商品创建的第一步). Read only.
//
// EVIDENCE GRADE B: the request and the row fields are read from the platform's own front-end code (public scripts in the local store, ffa-goods, 2026-09-29; raw
// character offsets into the files as stored). NOTHING here has been seen on the wire: no capture holds a searchCategoryN request or answer (evidence request E5 in the
// handoff). The neighbouring `fxg categories` (categoryOptionsN, one level at a time) has been captured.
//   - the request: the picker component's search effect, async/44001.49e50fc2.js @3793:
//       `(0,p.J)(s,(0,a._)((0,l._)({},m),(0,i._)({},_,en))).then(function(e){return Z(e.data)}).catch(function(){return Z([])})`
//     — `p.J` is the goods request class's GET (which adds appid and _bid, as it does to categoryOptionsN in the capture), `s` the search path, `_` the query key, `en` the
//     keyword (debounced 300 ms), `m` extra query the caller may give. The goods list's category filter configures it, async/18349.06b84c8f.js @10208:
//       `searchApi:"/product/tproduct/searchCategoryN",searchKey:"key"` (the same component in the stock page's chunk, ffa-order stock-manage-entry.95a48ad1.js @11750, has the
//     same default). So: GET /product/tproduct/searchCategoryN?key=<keyword>&appid=1&_bid=ffa_goods; no paging parameter, nothing else.
//   - the answer's rows: the page shows `W.filter(g)` with `g=function(e){return e.enable&&2!==e.industry_status}` (44001 @496) — a row is offered only when `enable` is
//     truthy and `industry_status` is not 2 — as `first_name > second_name > third_name > fourth_name` and, on a click, hands on
//     `[e.first_cid,e.second_cid,e.third_cid,e.fourth_cid].filter(function(e){return e})` (44001 @5560): the category's PATH of ids, the last one being the category picked.
//     A category is a leaf when the picker offers it for selection; the path of a shallower category has fewer levels (the missing ids are falsy).
//   - the answer's envelope is the goods request class's: the whole body `{ code, msg, data }` with `data` the list (`e.data`); a failure of the call makes the page show
//     an EMPTY list (`.catch(function(){return Z([])})`), which is why this command reports a platform refusal instead of "no result".
//
// Units and codes: ids are the platform's category ids (whole numbers, as in `fxg categories`); `enable` and `industry_status` are the platform's own codes — the page's own
// reading of them is the only meaning known: `selectable` says whether the PAGE would offer the row (enable truthy and industry_status other than 2). A field the platform did not
// send is null; one it sent in another type than the page reads is SCHEMA_MISMATCH, never a null. Not verified: the request and the answer on the wire; that every row
// carries `enable` / `industry_status` (the page's filter reads them, so they are expected); the HTTP form.

import { positiveInt } from '../../args.mjs';
import { LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../../list-output.mjs';
import { usageError } from '../../errors.mjs';
import { readJson, readList, rowsField, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { QUERY_DEFAULTS, isPlainObject } from './create-schema.mjs';
import { singleOption } from './create-spec.mjs';

const MAX_KEY_LENGTH = 60;
const LEVELS = ['first', 'second', 'third', 'fourth'];

// `--key` takes ONE value: a list for the parser, so that a repeat is refused instead of silently keeping the last.
export const options = { key: { type: 'list' }, limit: { type: 'string' }, raw: { type: 'boolean' }, ...LIST_OUTPUT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg category-search — find a product category by keyword, as the category picker's search box does (read only)

  --key <keyword>      the keyword (required, at most ${MAX_KEY_LENGTH} characters); the platform matches it against the category names
  --limit <n>          stop after this many rows
  --raw                keep every field the platform returned per row instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, no paging: GET /product/tproduct/searchCategoryN?key=<keyword> — what the 商品管理 category picker asks when a keyword is typed. Rows: leafId (the category
picked: the last id of its path), path (the ids from the first level down), names, fullName ("a/b/c"), enable and industryStatus (the platform's own codes) and selectable — whether
the PAGE would offer the row (enable truthy and industry_status other than 2; null when the row carries no enable). Use a leafId with \`fxg product-schema --category-id\` and
\`fxg product-create --category-id\`. total is null (the answer carries none) and complete is true when every row was read. An answer that is not a list of rows with an id path and a
name is SCHEMA_MISMATCH; a platform refusal is reported as it is (the page itself would show an empty result for it). An empty list is the platform's answer "no category matches".
Availability: registered and previewable; the request and the answer's reading are built from the page's code (grade B) and verified offline against a fake platform; they have
not been seen on the wire, and this command has never run against the platform. Not verified: the request and the answer on the wire; the HTTP form.
`;

/** The request the picker makes for a keyword (see the header): the keyword under `key`, then what the goods request class adds. */
export function categorySearchRequest(site, key) {
    return buildRequest({ site, path: '/product/tproduct/searchCategoryN', query: { key, ...QUERY_DEFAULTS } });
}

/** A category id as text: a positive safe integer or a string of digits without leading zeros; null for anything else (absent, 0, empty, a rounded number). */
export function categoryIdText(v) {
    if (typeof v === 'number') return Number.isSafeInteger(v) && v > 0 ? String(v) : null;
    if (typeof v === 'string') return /^[1-9]\d{0,15}$/.test(v) ? v : null;
    return null;
}

const describe = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `${typeof v} ${JSON.stringify(v).slice(0, 30)}`);

/**
 * One category row as the page reads it: the path of ids, the names, the codes. Shared with `fxg category-detail` (which reads `*_cname` names). `nameSuffix` is 'name' or 'cname'.
 * @returns {{ leafId: string, path: string[], names: (string|null)[], fullName: string }}
 * @throws SCHEMA_MISMATCH: a row that is not an object, a first level without an id or a name, an id that is not a category id, a name that is not text, a level below a missing one
 */
export function categoryPath(row, what, index, nameSuffix) {
    const at = `row ${index}`;
    if (!isPlainObject(row)) throw schemaMismatch(what, `${at} of "data" is ${describe(row)}, not an object`);
    const path = [];
    const names = [];
    let ended = false;
    for (const level of LEVELS) {
        const raw = row[`${level}_cid`];
        const name = row[`${level}_${nameSuffix}`];
        if (name !== undefined && name !== null && typeof name !== 'string') throw schemaMismatch(what, `${at}: "${level}_${nameSuffix}" is ${describe(name)}, not text`);
        // a level the category does not have: no id (absent, null, 0 or '') — the ids below it must be missing too
        if (raw === undefined || raw === null || raw === '' || raw === 0 || raw === '0') { ended = true; continue; }
        const id = categoryIdText(raw);
        if (id === null) throw schemaMismatch(what, `${at}: "${level}_cid" is ${describe(raw)}, not a category id (a whole number that is exact)`);
        if (ended) throw schemaMismatch(what, `${at}: "${level}_cid" is set below a level that has no id`);
        path.push(id);
        names.push(name === undefined || name === '' ? null : name);
    }
    if (path.length === 0) throw schemaMismatch(what, `${at} carries no category id (first_cid)`);
    if (names[0] === null) throw schemaMismatch(what, `${at} has no name for its first level (${LEVELS[0]}_${nameSuffix})`);
    return { leafId: path[path.length - 1], path, names, fullName: names.filter((n) => n !== null).join('/') };
}

/** `enable` / `industry_status`: a whole number when the row has one, null when it has none, SCHEMA_MISMATCH for another type. */
function code(row, field, what, index) {
    const v = row[field];
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
    throw schemaMismatch(what, `row ${index}: "${field}" is ${describe(v)}, not a whole number`);
}

/** One row of the answer, projected (see the header). */
export function categorySearchRow(row, what, index) {
    const base = categoryPath(row, what, index, 'name');
    const enable = code(row, 'enable', what, index);
    const industryStatus = code(row, 'industry_status', what, index);
    return { ...base, enable, industryStatus, selectable: enable === null ? null : (enable !== 0 && industryStatus !== 2) };
}

/** The rows of one searchCategoryN answer, checked against the contract above: `data` is a list, every row a category with an id path (and its projection is checked on the way). */
export function categorySearchPage(json, what) {
    const list = rowsField(json, 'data', what);
    list.forEach((row, i) => categorySearchRow(row, what, i));
    return list;
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const asked = singleOption(opts.key, 'key');
    const key = typeof asked === 'string' ? asked.trim() : '';
    if (key === '') throw usageError('--key is required: the keyword to search the categories for');
    if (key.length > MAX_KEY_LENGTH) throw usageError(`--key is longer than ${MAX_KEY_LENGTH} characters`);
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const what = `类目搜索 "${key.slice(0, 20)}"`;
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: `抖店类目搜索 ${key}`, pageSize: Number.MAX_SAFE_INTEGER, limit, maxPages: 1, firstPage: 0,
            readPage: async () => ({ list: categorySearchPage(await readJson(t, site, categorySearchRequest(site, key), { what }), what), total: null }),
            rowKey: (row) => categoryPath(row, what, 0, 'name').path.join(','),
            project: opts.raw ? null : (row) => categorySearchRow(row, what, 0),
        });
        return { result: { site: site.id, command: 'category-search', key, ...list } };
    } finally {
        t.close();
    }
}
