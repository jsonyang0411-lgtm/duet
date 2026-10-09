// What `compass category-price-bands` and `category-price-products` share (罗盘 市场 › 类目概览 › 价格带分析, the page captured as "category"; CP-14 / CP-07): the category option they REQUIRE and the
// cells of the two answers.
//
// Both answers are the flat list shape of the market pages: { data: [ { cell_info } … ], meta: [ { index_name, index_display, index_tip, sorted?, children [] } ], … }. A cell is
// cell_info.<name> = { <name>_index_values: { cell_type 2, children [], index_values: { extra_value: { lower_range: { unit, value }, upper_range: { unit, value } }, out_period_ratio: { unit, value? } } } }
// for a figure of a whole category (an aggregate over other shops: it comes as a RANGE, never as a point — note the keys lower_range / upper_range, not the lower / upper of the rank boards'
// cells) and cell_info.<name> = { <name>_value: { cell_type 1, children [], value: { unit 1, value_str } } } for text. A group column (product_info) is cell_info.<group> = { <field>_value: … }.
// Units are the front end's numeric codes (analysis-common.mjs UNIT_NAMES: 3 fen, 4 ratio, 5 count, 6 none).
//
// The category: the page's request carries industry_id and category_id ("<first-level id>,<second-level id>"). The capture's category is NOT the one the page's own category tree names as
// its default (cate_list, scene 2, level 4: the industry matched, the first-level / second-level pair did not — the page remembers a category the user picked), so the default cannot be
// reproduced and both ids are required; `dy compass rank-categories` lists the valid pairs.

import { usageError } from '../../errors.mjs';
import { isObject, mismatch, unitLabel } from './analysis-common.mjs';
import { givenCategory } from './market-common.mjs';

/** The category the caller must give (industry and first,second ids), validated before anything is made; there is no default to fall back on. */
export function requiredCategory(opts) {
    const c = givenCategory(opts, 2);
    if (c === null) throw usageError('--industry-id and --category-id are required (the category cannot be derived: dy compass rank-categories lists the valid pairs, --category-id is "<first-level id>,<second-level id>")');
    return c;
}

/** A price band as the page writes it (a short text such as "40以上" or "23-40"): non-empty, at most 30 characters, no control characters or commas. */
export function priceBandOption(v) {
    if (v === undefined) throw usageError('--price-band is required (a priceBand of dy compass category-price-bands, for example its defaultSelectedPriceBand)');
    // eslint-disable-next-line no-control-regex
    if (typeof v !== 'string' || v === '' || v.length > 30 || /[\u0000-\u001f\u007f,&=#?]/.test(v) || v !== v.trim()) throw usageError(`--price-band must be a price band text as the platform names it (1 to 30 characters, written plainly) (got "${String(v).slice(0, 40)}")`);
    return v;
}

/** The text of a flat text cell (cell_info.<name>.<name>_value), required: a string as sent ("" stays ""). */
export function flatString(row, name, what) {
    const c = row?.cell_info?.[name]?.[`${name}_value`];
    if (!isObject(c) || !isObject(c.value) || c.value.unit !== 1 || typeof c.value.value_str !== 'string') throw mismatch(what, `the "${name}" cell is not a text cell`);
    return c.value.value_str;
}

/** The text of a field of a grouped column (cell_info.<group>.<field>_value), required. */
export function groupValueString(row, group, field, what) {
    const c = row?.cell_info?.[group]?.[`${field}_value`];
    if (!isObject(c) || !isObject(c.value) || c.value.unit !== 1 || typeof c.value.value_str !== 'string') throw mismatch(what, `the "${group}.${field}" cell is not a text cell`);
    return c.value.value_str;
}

/** A rank as the page writes it (text of a positive whole number), as a number; anything else is a changed answer. */
export function rankNumber(text, what) {
    if (!/^[1-9]\d{0,5}$/.test(text)) throw mismatch(what, `the rank "${String(text).slice(0, 20)}" is not a positive whole number`);
    return Number(text);
}

/**
 * A range cell — cell_info.<name>.<name>_index_values — as { unit, unitCode, lower, upper, changeRatio }, for the unit code this column carried on the captures (`expected`): a
 * different unit is a changed answer. lower / upper are the platform's figures (lower ≤ upper); a bound of unit 6 (no value) carries no number (null); out_period_ratio is the change
 * against the previous period when it is in unit 4 with a number, null when it is in unit 6 (no value — a 0 beside it is not a change of 0), anything else a changed answer.
 */
export function rangeCell(row, name, expected, what) {
    const w = `${what} ${name}`;
    const holder = row?.cell_info?.[name];
    const cell = isObject(holder) ? holder[`${name}_index_values`] : undefined;
    if (!isObject(cell) || cell.cell_type !== 2 || !isObject(cell.index_values)) throw mismatch(what, `the row has no "${name}" metric cell`);
    const iv = cell.index_values;
    const range = iv.extra_value;
    if (!isObject(range) || !isObject(range.lower_range) || !isObject(range.upper_range)) throw mismatch(w, 'the cell has no lower_range / upper_range');
    const { lower_range: lo, upper_range: up } = range;
    if (lo.unit !== up.unit) throw mismatch(w, `the two bounds are in different units (${String(lo.unit)} and ${String(up.unit)})`);
    if (lo.unit !== expected) throw mismatch(w, `the unit is ${String(lo.unit)}, not ${expected} as on the captures`);
    const bound = (b, label) => {
        if (typeof b.value !== 'number' || !Number.isFinite(b.value)) throw mismatch(w, `the ${label} bound is missing or not a number`);
        return b.value;
    };
    const lower = bound(lo, 'lower');
    const upper = bound(up, 'upper');
    if (lower > upper) throw mismatch(w, 'the lower bound is above the upper bound');
    const r = iv.out_period_ratio;
    if (!isObject(r)) throw mismatch(w, 'the cell has no out_period_ratio');
    let changeRatio;
    if (r.unit === 6) changeRatio = null;
    else if (r.unit === 4 && typeof r.value === 'number' && Number.isFinite(r.value)) changeRatio = r.value;
    else throw mismatch(w, `out_period_ratio is ${typeof r.unit === 'number' ? `in unit ${r.unit}` : 'malformed'}, neither 6 (no value) nor a ratio number in unit 4`);
    return { unit: unitLabel(expected), unitCode: expected, lower, upper, changeRatio };
}
