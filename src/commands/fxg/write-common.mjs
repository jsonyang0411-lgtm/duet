// Pieces the 抖店 staged write commands and the readers they need share. A helper, not a command: no options / help / run,
// so it is never registered.
//
// SHARED ACROSS TWO LOOPS. It is imported by stock-hot-alarm-common.mjs (fx-stock: the hot-sell alarm commands) and by create-draft-delete.mjs (fx-create), and its encoder is tested by
// test/fxg-stock-write-common.test.mjs and test/fxg-create-draft-delete.test.mjs. When the loops are committed apart, this file goes with whichever lands first or in a commit of its own ahead
// of both: either loop alone fails on the import without it.
//
// The form encoding. The 抖店 pages post most write requests as `dataType: "formData"`: the page's request class runs
// the body through its own encoder before axios sends the resulting STRING. The encoder is the same code in the goods and
// the order micro-frontends (seen in the local script store, 2026-09-29):
//   ffa-order  main.e778811b.js, module 96515 (raw offset 201137): a list of [key, value] pairs, then
//     "".concat(encodeURIComponent(key), "=").concat(encodeURIComponent(value)) joined by "&"; a number / string / boolean value
//     is appended as its text ("".concat(value)); an array appends every element under `key + "[]"`; an object appends each
//     field under `key + "[" + field + "]"` (or `field` at the top level); null, undefined and functions append nothing.
//   ffa-goods  main.72e835e5.js, module 51387 (raw offset 364835, the function `g` at 365966): the same function.
// The transformer in front of it (ffa-order main.e778811b.js module 14499, raw offset 202023; the goods copy sits in the same
// module as `y`) applies it when `dataType` is "formData" (or unset) and the body is an object:
// `("formData"===t.dataType||void 0===t.dataType)&&typeof e==="object"?encode(e):e`.
// axios (0.x; lib-axios.585a52a5.js for ffa-order, lib-axios.3e478fbf.js for ffa-goods) puts
// `Content-Type: application/x-www-form-urlencoded` on a POST whose data is a string (defaults.headers.post) and
// `application/json;charset=utf-8` on an object. No form POST of these sites has been captured on the wire (every captured
// 抖店 POST is JSON), so the content type and the encoding of the form requests below are read from the code, not seen.

import { buildRequest } from '../../request.mjs';

// An answer that is not the shape the command was built on: SCHEMA_MISMATCH (exit 1), nothing concluded from it.
export { schemaMismatch as mismatch } from '../../read.mjs';

/** What the page's axios sends for a POST whose body is a string (axios 0.x defaults.headers.post). */
export const FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded';

/**
 * The page's own form encoder (see the header): arrays as `key[]`, objects as `key[field]`, text as `encodeURIComponent`,
 * nothing for null / undefined. `data` is the object the page passes; the result is the string axios sends as the body.
 */
export function pageFormEncode(data) {
    const pairs = [];
    const walk = (value, key) => {
        if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
            if (key !== undefined) pairs.push([key, `${value}`]);
        } else if (Array.isArray(value)) {
            if (key !== undefined) value.forEach((item) => walk(item, `${key}[]`));
        } else if (typeof value === 'object' && value !== null) {
            Object.keys(value).forEach((field) => walk(value[field], key !== undefined ? `${key}[${field}]` : field));
        }
    };
    walk(data, undefined);
    return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

/** A POST whose body is `fields` encoded by the page's encoder, with the content type the page's axios sends for it. */
export function formPost({ site, path, query, fields }) {
    return buildRequest({
        site, path, method: 'POST', query, body: pageFormEncode(fields), bodyType: 'form', headers: [['Content-Type', FORM_CONTENT_TYPE]],
    });
}

/** An id as the digit string it is; null when it is neither a non-empty string nor a safe integer (precision may have been lost). */
export function idText(v) {
    if (typeof v === 'string' && v !== '') return v;
    if (Number.isSafeInteger(v)) return String(v);
    return null;
}
