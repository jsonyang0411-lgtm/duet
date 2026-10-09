// Helpers of the 百应 plan-list commands (`buyin exclusive-plans`, `targeting-plans`, `stepped-plans`, `ladder-plans`; function BY-03). This file is a
// helper module, not a command: it has no `run` and is not registered in SITE_COMMANDS.
//
// What the four pages have in common (captured 2026-09-28, each answer EMPTY — no plan row of any kind has been seen): the answer is the
// envelope { st, code, msg, data, total, extra: { log_id, now } }. The exclusive-plan page answers `data` as the list itself; the targeting,
// stepped and ladder pages answer `data` as a block { <list>: null, total: 0 } — the list is `null` (not []) when there is nothing, and the
// block's own `total` sits next to it. The row fields of a plan have never been seen on the wire, so every check here is about the shape around a
// row: a list (or, for the block form, null next to a total of 0), a total that is a count, rows that are objects with something in them and no
// number that lost digits, and no more rows than the answer's own total.
//
// WHAT THE PAGE'S CODE SAYS ABOUT A ROW (read in the bundle store 2026-09-29, not seen in an answer): the targeting and stepped pages nest the plans of
// NAMED CREATORS inside a product row — data.product_orien_list[] holds a product with its orien_plan_list[], data.product_stepped_list[] a product with
// its stepped_plan_list[] — and the page flattens them into plan rows keyed by plan_id:
// CITE 2337_7240507192.js @144975 p=null==l?void 0:null===(e=l.data)||void 0===e?void 0:e.product_orien_list;null==p||p.forEach(o=>{var a=null==o?void 0:o.orien_plan_list;null==a||a.forEach(r=>{d.push((0,n._)((0,t._)({},o,r),{is_show_load_more:!!((null==o?void 0:o.last_cnt)||(null==a?void 0:a.length)>3)}))})});var m={list:
// CITE 6017_27000e3402.js @146950 _=null==e?void 0:null===(t=e.data)||void 0===t?void 0:t.product_stepped_list;null==_||_.forEach(e=>{var o=null==e?void 0:e.stepped_plan_list;null==o||o.forEach(n=>{d.push((0,a._)((0,i._)({},e,n),{is_show_load_more:!!((null==e?void 0:e.last_cnt)||(null==o?void 0:o.length)>3)}))})}),F(r),P(d
// Creator names, uids and possibly contact fields may therefore be inside a row. Until a non-empty answer has been captured and a projection written from
// it, the default output reduces every row to its SHAPE — field names and value types, two levels deep, no value — and --raw returns the rows as the
// platform sent them (the caller asks for that, and is responsible for it). The same reduction is what a real projection will be written from.
// A field NAME can be an identifier too (a map keyed by creator uids or product ids): a run of eight or more digits inside a name is masked as "<id>", so no
// uid is printed as a key either (maskName below).

import crypto from 'node:crypto';
import { schemaMismatch, objectField, rowsField, totalField } from '../../read.mjs';
import { checkCounted } from './data-common.mjs';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A number that JSON.parse could not keep: a whole number beyond 2^53 has already lost digits (an id read like that names another plan). */
const lostDigits = (v) => typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v);

/** Every number inside `value` (to `depth` levels) is one JSON.parse kept exactly; the path of the first one that is not, or null. */
function firstLostNumber(value, depth = 8, at = '') {
    if (lostDigits(value)) return at || '(the value)';
    if (depth <= 0 || value === null || typeof value !== 'object') return null;
    for (const [k, v] of Object.entries(value)) {
        const found = firstLostNumber(v, depth - 1, `${at}${Array.isArray(value) ? `[${k}]` : `${at ? '.' : ''}${k}`}`);
        if (found !== null) return found;
    }
    return null;
}

/**
 * Every row is an object with at least one field: a null, a text or a `{}` is a changed shape, not a row (and never "no rows"); and no number in it is a
 * whole number above 2^53 (its digits are already lost: --raw would print another id than the platform sent).
 */
export function checkPlanRows(list, field, what) {
    list.forEach((row, i) => {
        if (!isObject(row)) throw schemaMismatch(what, `row ${i} of "${field}" is not an object`);
        if (Object.keys(row).length === 0) throw schemaMismatch(what, `row ${i} of "${field}" is an empty object`);
        const lost = firstLostNumber(row);
        if (lost !== null) throw schemaMismatch(what, `row ${i} of "${field}" has a number above 2^53 at ${lost}: JSON.parse has already rounded it, so it cannot name anything exactly`);
    });
    return list;
}

const typeName = (v) => (v === null ? 'null' : Array.isArray(v) ? 'list' : typeof v);

/**
 * A FIELD NAME that is an identifier is an identifier too: a map keyed by creator uids or by product ids (the page's rows nest creator plans, so such a map is
 * plausible) would print every uid as a key even though no value is printed. A run of eight or more digits inside a name is masked as "<id>"
 * ("7777777777777777777" -> "<id>", "sec_uid_9999999999" -> "sec_uid_<id>"); a shorter number (a level, a rank) is a field name like any other.
 */
const maskName = (name) => name.replace(/\d{8,}/g, '<id>');

/** The shapes of the entries that collapsed into one masked name: the one they all share, or "mixed" when they are not all the same. */
const sameShape = (shapes) => (shapes.every((s) => JSON.stringify(s) === JSON.stringify(shapes[0])) ? shapes[0] : 'mixed');

/** The most levels a shape ever descends, id-keyed levels included (parsed JSON is finite, but a shape is a summary: it stays small). */
const MAX_SHAPE_LEVELS = 6;

/**
 * `depth` is how many levels of NAMED fields are still shown below this object; a level keyed by identifiers (a map of creator uids, say) is a collection, not
 * structure, so it does not use one up: its entries are shown one level below with the same budget (up to MAX_SHAPE_LEVELS in all).
 */
function shapeAt(obj, depth, levels = MAX_SHAPE_LEVELS) {
    const byName = new Map();
    for (const k of Object.keys(obj).sort()) {
        const v = obj[k];
        const name = maskName(k);
        const below = name !== k ? depth : depth - 1;
        const shape = below >= 1 && levels > 1 && isObject(v) ? shapeAt(v, below, levels - 1) : typeName(v);
        byName.set(name, [...(byName.get(name) ?? []), shape]);
    }
    // Object.fromEntries defines own properties: a field called "__proto__" is a field, it never reaches the prototype.
    return Object.fromEntries([...byName].map(([name, shapes]) => [name, sameShape(shapes)]));
}

/** A row as its shape: keys (an id-like key masked) and value types, two levels deep, no value. (One argument only: it is used with Array.map.) */
export function rowShape(row) {
    return shapeAt(row, 2);
}

/** A hash of the whole row: what a duplicate report shows (the hash, never the row). */
export const rowHash = (row) => crypto.createHash('sha1').update(JSON.stringify(row)).digest('hex').slice(0, 16);

/** What the result says about its rows: the shapes-only default and what --raw changes. */
export const rowsAre = (raw) => (raw ? 'the platform\'s rows as sent' : 'shapes only (field names and value types, two levels deep); --raw returns the rows');

/** The help paragraph every plan list shares about its rows. */
export const ROWS_HELP = `Rows: a plan row concerns named creators (the page's code nests each product's creator plans inside its row) and no non-empty answer has ever been seen, so
the default rows are SHAPES only — field names and value types, two levels deep, no value. A field NAME that is itself an identifier (a map keyed by creator uids,
say: a run of eight or more digits inside a name) is shown as <id>, and names that collapse into one show their value shape once, or "mixed". --raw returns the rows
exactly as the platform sends them, creator details included if it sends them; the caller asks for that and is responsible for it. A whole number above 2^53 in a
row is SCHEMA_MISMATCH (JSON.parse has already rounded it).`;

/**
 * The answer of a listing whose rows and total have never been seen together (a code-derived read: promotion-strategies, promotion-unpromoted): `data` is a
 * list of objects and `total` a count. A total BELOW the rows is not an error here — several 百应 endpoints answer 0 next to a non-empty list — so the
 * listing is reported incomplete (readList: totalExceeded) instead of being refused, and it is read no further than its own total says.
 */
export function looseListPage(json, what) {
    return { list: checkPlanRows(rowsField(json, 'data', what), 'data', what), total: totalField(json, 'total', what) };
}

/**
 * The exclusive-plan answer: `data` is the list, `total` (top level) the count. `seen` counts the rows read so far over the pages (a total
 * below it is a contradiction: SCHEMA_MISMATCH).
 */
export function flatListPage(json, what, seen) {
    const list = checkPlanRows(rowsField(json, 'data', what), 'data', what);
    const total = totalField(json, 'total', what);
    checkCounted(seen + list.length, total, what);
    return { list, total };
}

/**
 * The block answers (targeting, stepped, ladder): `data` is { <listKey>: [rows] | null, total }. The top-level `total` must be a count too
 * (it was the same number on every capture, and the shape says nothing about non-empty answers, so it is only required, not compared). A null
 * list is the platform's empty answer and is accepted only next to a `data.total` of 0.
 */
export function blockPage(json, listKey, what, seen) {
    const data = objectField(json, 'data', what);
    totalField(json, 'total', what);
    const total = totalField(data, 'total', what);
    let list = data[listKey];
    if (list === null) {
        if (total !== 0) throw schemaMismatch(what, `"${listKey}" is null but the block's total is ${total}`);
        list = [];
    } else {
        list = checkPlanRows(rowsField(data, listKey, what), listKey, what);
    }
    checkCounted(seen + list.length, total, what);
    return { list, total };
}
