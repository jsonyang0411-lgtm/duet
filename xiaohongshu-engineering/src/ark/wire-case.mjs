// The key casing of the ark front ends' request layer, as a pure function (nothing here sends anything).
//
// The shared HTTP client of the order, warehouse, after-sale, promotion and activity front ends turns the keys of a call's body and query from camelCase into snake_case on the way out and
// back again on the way in when the call's `transform` is true — which is the default of those apps (docs/REVERSE-ENGINEERING.md, the write specs of round 19: orders-aftersale §1.2).
// A call that passes `transform: false` sends its keys exactly as the code spells them (itemark's product writes). Which of the two a call uses is a fact of that call's page code, never a
// guess: this module only does the conversion.
//
// The algorithm is the bundle's own (`by()` / `or()`, the launcher's module 8933, the same code in every app's chunk), not a general camel-to-snake:
//   * a key of capitals, digits 1–9 and underscores, two characters or more (`SKU`, `APP_ID`), is left as it is;
//   * the underscores at the start and the end of a key are kept; the middle is cut before every capital letter and before `h5`, the empty pieces are dropped, every piece after
//     the first gets its first letter lower-cased (a piece of two or more capitals stays), and the pieces are joined with `_`;
//   * digits do not cut: `sku2Id` → `sku2_id`, `imei1Code` → `imei1_code`; a key that is already snake_case (`level_1`) stays;
//   * `sNCode` → `s_n_code` (not `sn_code`): each single capital is a piece of its own, which is what the page sends for the electronic-waybill print.
// The reverse (`camelKey`) cuts at `_` and capitalises every piece after the first.
// Values are never touched; plain objects and arrays are walked at every depth; anything else (a string, a number, null, a Date) is returned as it is.

const CAPITALS = /^[A-Z_]{2,}$/;
const CAPITALS_AND_DIGITS = /^[A-Z_1-9]{2,}$/;
const EDGES = /^(_*)(.*?)(_*)$/;

function inside(key, convert) {
    if (CAPITALS_AND_DIGITS.test(key)) return key;
    return key.replace(EDGES, (_all, lead, middle, trail) => `${lead}${convert(middle)}${trail}`);
}

/** camelCase → snake_case, as the page's request layer does it. */
export function snakeKey(key) {
    return inside(key, (middle) => {
        const cut = /[A-Z]|h5/g;
        const pieces = [];
        let from = 0;
        let hit = cut.exec(middle);
        if (!hit) pieces.push(middle);
        while (hit) {
            const at = hit.index;
            pieces.push(middle.substring(from, at));
            from = at;
            hit = cut.exec(middle);
            if (!hit) pieces.push(middle.substring(at));
        }
        return pieces.filter(Boolean).map((piece, i) => (i === 0 || CAPITALS.test(piece) ? piece : piece.replace(/^[A-Z]/, (c) => c.toLowerCase()))).join('_');
    });
}

/** snake_case → camelCase, as the page's request layer reads an answer. */
export function camelKey(key) {
    return inside(key, (middle) => middle.split('_').filter(Boolean)
        .map((piece, i) => (i === 0 || CAPITALS.test(piece) ? piece : piece.replace(/^[a-z]/, (c) => c.toUpperCase()))).join(''));
}

const isTree = (v) => v !== null && typeof v === 'object' && (Array.isArray(v) || Object.prototype.toString.call(v) === '[object Object]');

function walk(value, convert) {
    if (!isTree(value)) return value;
    if (Array.isArray(value)) return value.map((v) => walk(v, convert));
    const out = {};
    for (const key of Object.keys(value)) out[convert(key)] = walk(value[key], convert);
    return out;
}

/** The keys of a whole object tree as the page sends them when its call has `transform: true` (object key order is kept; `undefined` values stay for JSON.stringify to drop). */
export const toWire = (value) => walk(value, snakeKey);

/** The keys of an answer as the page's code reads them. */
export const fromWire = (value) => walk(value, camelKey);
