// The join of `dy overview products`: the products of the shop as the three sources carry them, one row per product id seen in ANY source (a full outer join).
//
// Pure functions, no platform. The rules, each of which exists because the alternative loses or invents something:
//   - The key is the product id as TEXT. A product id has 19 digits, more than a JSON number holds (2^53 is 16 digits): as a number two different ids can be one, and the
//     digits after the 16th are not the platform's any more. A source row whose id is not text of digits (or a safe whole number, whose text is exact) cannot be joined; it is
//     a changed answer, reported as SCHEMA_MISMATCH of THAT source, never a row that quietly goes missing.
//   - A product a source does not carry has `null` in that source's place — not 0, not an empty object: "not in this source" is a fact; zero would be a number.
//   - A source that was not read (not asked for, failed, stopped) has NO key in the rows at all. `null` says "this source does not have the product"; an absent key says
//     "this source says nothing", and the two must not be confused.
//   - Nothing is renamed, converted or dropped: a block is the row the single command gives for that product, as it gives it. The rows are in product id order (the numeric order
//     of the ids), not in any source's own order — the sources' orders are theirs (the 罗盘 list is ordered by sales) and a join keeps none of them.
//   - A product id twice in ONE source (the listing moved while it was read; the single command says complete: false for it) keeps the first row in the join, and the id is
//     listed in `duplicateIds` — it is reported, not dropped without a word.

import { DyError } from '../../errors.mjs';

/** The sources in the order the rows, the counts and the header name them. */
export const SOURCE_ORDER = Object.freeze(['fxg', 'compass', 'qianchuan']);

/**
 * A product id as the join's key: text of digits, or a safe whole number (whose text is exact). Anything else is null — a number beyond 2^53 has already lost digits when
 * JSON.parse made it, so it cannot be joined by what it is now.
 */
export function idKey(value) {
    if (typeof value === 'string') return /^\d+$/.test(value) ? value : null;
    if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
    return null;
}

/** The numeric order of two ids given as text of digits, without a number: by length (leading zeros aside), then by digits. */
export function compareIds(a, b) {
    const x = a.replace(/^0+(?=\d)/, '');
    const y = b.replace(/^0+(?=\d)/, '');
    if (x.length !== y.length) return x.length - y.length;
    if (x !== y) return x < y ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The join keys of one source's rows, in the rows' order. A row without a usable `productId` is SCHEMA_MISMATCH naming the source and the row's position (never a value),
 * and the source is not joined.
 */
export function keysOf(source, rows) {
    if (!Array.isArray(rows)) throw new DyError('SCHEMA_MISMATCH', `${source}: the rows are not a list; the source cannot be joined`);
    return rows.map((row, i) => {
        const key = idKey(row?.productId);
        if (key === null) {
            throw new DyError('SCHEMA_MISMATCH',
                `${source}: row ${i} has no product id that can be joined (the id must be text of digits: a number beyond 2^53 has already lost digits); the source is not joined`,
                { hint: 'Nothing was concluded from this source. Run the single command to see its rows.' });
        }
        return key;
    });
}

const pairName = (a, b) => `${a}+${b}`;

/** Whether the index list `a` comes before `b` (the first index that differs decides). */
function indexesBefore(a, b) {
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) return a[i] - b[i];
    return a.length - b.length;
}

/**
 * Every combination of the given sources, non-empty, in a fixed order — the most sources first, and among as many the one whose sources come first in SOURCE_ORDER — each
 * combination listing its sources in SOURCE_ORDER: the keys of `bySources`.
 */
function combinations(sources) {
    const out = [];
    for (let mask = 1; mask < (1 << sources.length); mask += 1) out.push(sources.filter((_, i) => mask & (1 << i)));
    const at = (c) => c.map((s) => sources.indexOf(s));
    return out.sort((a, b) => b.length - a.length || indexesBefore(at(a), at(b)));
}

/**
 * The full outer join. `read` is { fxg?: { rows, keys }, compass?: …, qianchuan?: … }: the sources that WERE read (keys from keysOf, one per row). Returns
 * { rows, counts }: a row per product id — { productId, in: [the sources that carry it], <source>: the block or null, … } with a key for every source in `read` and none for
 * the others — and the counts of the join:
 *   products   rows
 *   sources    the sources joined
 *   inAll      products in every joined source
 *   pairs      products in both of two sources, whether or not in the third: { "fxg+compass": n, … }
 *   onlyIn     products in that source and no other: { fxg: n, … }
 *   bySources  every exact combination (a partition of the products): { "fxg+compass+qianchuan": n, "fxg+compass": n, … }
 *   duplicateIds  (only when there are some) the ids a source carried on more than one row: { fxg: [id, …] }
 */
export function joinProducts(read) {
    const sources = SOURCE_ORDER.filter((s) => read[s] !== undefined);
    const byId = new Map(); // id -> { fxg: row, … } (only the sources that carry it)
    const duplicateIds = {};
    for (const s of sources) {
        const { rows, keys } = read[s];
        if (rows.length !== keys.length) throw new TypeError(`joinProducts: ${s} has ${rows.length} rows and ${keys.length} keys`);
        const repeated = new Set();
        rows.forEach((row, i) => {
            const key = keys[i];
            let entry = byId.get(key);
            if (entry === undefined) {
                entry = {};
                byId.set(key, entry);
            }
            if (Object.hasOwn(entry, s)) {
                repeated.add(key);
                return; // the first row of that id stays
            }
            entry[s] = row;
        });
        if (repeated.size > 0) duplicateIds[s] = [...repeated].sort(compareIds);
    }
    const ids = [...byId.keys()].sort(compareIds);
    const rows = ids.map((id) => {
        const entry = byId.get(id);
        const row = { productId: id, in: sources.filter((s) => Object.hasOwn(entry, s)) };
        for (const s of sources) row[s] = Object.hasOwn(entry, s) ? entry[s] : null;
        return row;
    });

    const onlyIn = Object.fromEntries(sources.map((s) => [s, 0]));
    const pairs = {};
    for (let i = 0; i < sources.length; i += 1) for (let j = i + 1; j < sources.length; j += 1) pairs[pairName(sources[i], sources[j])] = 0;
    const bySources = Object.fromEntries(combinations(sources).map((c) => [c.join('+'), 0]));
    let inAll = 0;
    for (const row of rows) {
        const carried = row.in;
        if (carried.length === sources.length) inAll += 1;
        if (carried.length === 1) onlyIn[carried[0]] += 1;
        for (let i = 0; i < carried.length; i += 1) for (let j = i + 1; j < carried.length; j += 1) pairs[pairName(carried[i], carried[j])] += 1;
        bySources[carried.join('+')] += 1;
    }
    return {
        rows,
        counts: {
            products: rows.length, sources, inAll, pairs, onlyIn, bySources,
            ...(Object.keys(duplicateIds).length > 0 ? { duplicateIds } : {}),
        },
    };
}
