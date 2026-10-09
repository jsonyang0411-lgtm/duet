// The 罗盘 "unify card" answers: data.module_data.<module>.slice_compass_general_unify_card_value = [card…], the container the platform's diagnosis / suggestion cards come in
// (the 搜索 page's 诊断 cards — search-diagnosis.mjs; the same container carries the home page's and the refund page's reach_data cards, which no command reads yet).
//
// A card (the shape the captures showed): { card_id, card_type_str, data: { <cell name>: cell … }, extra: { … }, meta: [], tracing_data: "<JSON text>" }. Its cells are of a few
// forms, read by form and never by guessing what a name means:
//   value   { cell_type, value: { unit, value_str } } (text) or { cell_type, value: { unit, value } } (a number) — a text is read as sent whatever its unit (the page reads a
//           card's texts that way), a number with unit 6 is no value (null); each value cell's unit code is kept in `units`;
//   products { cell_type, product_list: [{ product_id, product_name, product_image }] } — read as [{ productId, name }] (images are left out);
//   buttons { cell_type, button_list: [{ code, title, url, tracing_data }] } — read as [{ cell, code, title, url }];
//   actions { cell_type, action_list: [{ action_code, button_name, title, url, … }] } — read as [{ cell, code, name, title, url }];
//   empty   { cell_type } and nothing else (the capture's secondary_button_list) — nothing to read.
// A cell of none of these forms is not dropped silently: its name is listed in `unread`. tracing_data (the platform's tracking ids) and images are left out of the projection
// (--raw keeps the whole answer).

import { objectField, rowsField } from '../../read.mjs';
import { isObject, mismatch } from './analysis-common.mjs';

const text = (v) => (typeof v === 'string' && v !== '' ? v : null);

/** The card list of one answer: data.module_data.<moduleKey>.slice_compass_general_unify_card_value, a list (empty allowed) of objects. */
export function cardsIn(json, moduleKey, what) {
    const module = objectField(objectField(objectField(json, 'data', what), 'module_data', what), moduleKey, what);
    const cards = rowsField(module, 'slice_compass_general_unify_card_value', what);
    cards.forEach((c, i) => { if (!isObject(c)) throw mismatch(what, `card ${i} is not an object`); });
    return cards;
}

/**
 * A value cell's { value, unit } as the platform's text or number. A text (value_str) is read as sent WHATEVER its unit: the 搜索 page reads a diagnosis card's title,
 * product_cnt, descriptions and unit word from value_str without looking at the unit (search/static/js/async/3780.7f9b4a75.js @52751-56300; the cell it is handed is the
 * raw value object: platCellInfo, search/static/js/159.78b355a4.js module 41320). Its one unit check on a text is the card's estimate (shown only when the unit is not 6,
 * nan), which the command applies itself from `units` (search-diagnosis.mjs). A NUMBER with unit 6 is null: unit 6 is the platform's "no value" and never carries a
 * number (analysis-common.mjs: { unit: 6, value: 0 } is "-", not zero).
 */
function valueOf(cell, w) {
    const v = cell.value;
    if (!isObject(v)) throw mismatch(w, 'the value cell is not an object');
    if (typeof v.unit !== 'number' || !Number.isFinite(v.unit)) throw mismatch(w, 'the value cell has no numeric unit');
    if (v.value_str !== undefined && typeof v.value_str !== 'string') throw mismatch(w, '"value_str" is not text');
    if (v.value_str !== undefined) return text(v.value_str);
    if (v.value !== undefined && v.value !== null && (typeof v.value !== 'number' || !Number.isFinite(v.value))) throw mismatch(w, 'the value is not a number');
    return v.unit === 6 || typeof v.value !== 'number' ? null : v.value;
}

/** The unit code of a value cell (checked by valueOf first), or null when the cell is not a value cell. */
const unitOf = (cell) => (isObject(cell?.value) && typeof cell.value.unit === 'number' ? cell.value.unit : null);

function stringField(o, key, w) {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw mismatch(w, `"${key}" is not text`);
    return text(v);
}

/**
 * One card read by the forms above: { cardId, type (card_type_str), extra (the platform's extra as sent: short strings), fields { <name>: text | number | null }, units
 * { <name>: the unit code of that value cell, so a caller can tell a unit-6 cell from an empty one }, products, buttons, actions, unread }. card_id (a non-empty text),
 * card_type_str (text) and data (an object) are required — every captured card had them.
 */
export function readCard(card, what) {
    const cardId = stringField(card, 'card_id', what);
    if (cardId === null) throw mismatch(what, 'the card has no card_id');
    if (typeof card.card_type_str !== 'string') throw mismatch(what, '"card_type_str" is not text');
    const data = card.data;
    if (!isObject(data)) throw mismatch(what, 'the card has no data object');
    if (card.extra !== undefined && card.extra !== null && !isObject(card.extra)) throw mismatch(what, '"extra" is not an object');
    const extra = {};
    for (const [k, v] of Object.entries(card.extra ?? {})) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') extra[k] = v;
    }
    const fields = {};
    const units = {};
    const products = [];
    const buttons = [];
    const actions = [];
    const unread = [];
    for (const [name, cell] of Object.entries(data)) {
        const w = `${what} ${name}`;
        if (!isObject(cell)) throw mismatch(w, 'the cell is not an object');
        if (cell.value !== undefined) {
            fields[name] = valueOf(cell, w);
            units[name] = unitOf(cell);
        } else if (cell.product_list !== undefined) {
            if (!Array.isArray(cell.product_list)) throw mismatch(w, '"product_list" is not a list');
            cell.product_list.forEach((p, i) => {
                if (!isObject(p)) throw mismatch(w, `product ${i} is not an object`);
                const productId = stringField(p, 'product_id', `${w} product ${i}`);
                if (productId === null || !/^\d{1,32}$/.test(productId)) throw mismatch(w, `product ${i} has no product id`);
                products.push({ cell: name, productId, name: stringField(p, 'product_name', `${w} product ${i}`) });
            });
        } else if (Object.keys(cell).every((k) => k === 'cell_type')) {
            // a cell with nothing but its type (the capture's secondary_button_list): nothing to read, nothing hidden
        } else if (cell.button_list !== undefined) {
            if (!Array.isArray(cell.button_list)) throw mismatch(w, '"button_list" is not a list');
            cell.button_list.forEach((b, i) => {
                if (!isObject(b)) throw mismatch(w, `button ${i} is not an object`);
                buttons.push({ cell: name, code: stringField(b, 'code', `${w} button ${i}`), title: stringField(b, 'title', `${w} button ${i}`), url: stringField(b, 'url', `${w} button ${i}`) });
            });
        } else if (cell.action_list !== undefined) {
            if (!Array.isArray(cell.action_list)) throw mismatch(w, '"action_list" is not a list');
            cell.action_list.forEach((a, i) => {
                if (!isObject(a)) throw mismatch(w, `action ${i} is not an object`);
                const aw = `${w} action ${i}`;
                actions.push({ cell: name, code: stringField(a, 'action_code', aw), name: stringField(a, 'button_name', aw), title: stringField(a, 'title', aw), url: stringField(a, 'url', aw) });
            });
        } else unread.push(name);
    }
    return { cardId, type: card.card_type_str, extra, fields, units, products, buttons, actions, unread };
}
