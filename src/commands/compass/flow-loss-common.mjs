// What `compass product-flow-loss` and `product-flow-loss-card` share (罗盘 商品 › 商品流量分析 › 流量流失, page /shop/commodity/traffic-analysis; CP-07): the twin encoding of the
// metric cell both answers use and the text cells of the grouped columns.
//
// Both answers are the flat shape of the product-traffic page: { data: [ { cell_info } … ], meta: [ { index_name, index_display, index_tip, sorted? } … ], page_result? }. A metric cell is
// cell_info.<name> = { <name>_index_value: { cell_type 2, index_values }, <name>_index_values: { cell_type 2, index_values } } — the same content twice on every captured answer (wave-1
// says the same of the overview cards), checked here: two cells that differ are a changed answer. A grouped column (product_info, shop_info) is
// cell_info.<group>.<field> = { cell_type 1, value: { unit 1, value_str } }.

import { isObject, mismatch, ownIndexValue } from './analysis-common.mjs';

/** The metric of a flat metric cell, its two twin encodings required and required to be equal: { value, unit, unitCode, lastValue, changeRatio, share, benchmark }. */
export function twinMetric(row, name, what) {
    const holder = row?.cell_info?.[name];
    if (!isObject(holder)) throw mismatch(what, `the row has no "${name}" cell`);
    const a = holder[`${name}_index_value`];
    const b = holder[`${name}_index_values`];
    if (!isObject(a) || !isObject(b)) throw mismatch(what, `the "${name}" cell lacks one of its two encodings (${name}_index_value, ${name}_index_values)`);
    if (JSON.stringify(a) !== JSON.stringify(b)) throw mismatch(what, `the two encodings of "${name}" differ (every captured pair was identical)`);
    if (b.cell_type !== 2) throw mismatch(what, `the "${name}" cell has cell_type ${String(b.cell_type)}, not 2`);
    return ownIndexValue(b.index_values, `${what} ${name}`);
}

/** The text of a grouped column's field (cell_info.<group>.<field>: a text cell), required: a string as sent ("" stays ""). */
export function groupString(row, group, field, what) {
    const c = row?.cell_info?.[group]?.[field];
    if (!isObject(c) || !isObject(c.value) || c.value.unit !== 1 || typeof c.value.value_str !== 'string') throw mismatch(what, `the "${group}.${field}" cell is not a text cell`);
    return c.value.value_str;
}

/** A count metric as the commands print it: its value must be a whole number of 0 or more in unit 5 (count). */
export function countOf(m, what, label) {
    if (m.unitCode !== 5 || m.value === null || !Number.isInteger(m.value) || m.value < 0) throw mismatch(what, `${label} is not a count (a whole number of 0 or more in unit 5)`);
    return { value: m.value, unit: m.unit, unitCode: m.unitCode, changeRatio: m.changeRatio };
}
