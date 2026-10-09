// A helper of the 抖店 shelf / delete / remark commands, not a command: no options / help / run, so it is never registered.
// It holds the few pieces those commands need to build the page's own form request (the form encoder and the form POST are COPIES of what write-common.mjs,
// owned by the stock / price loop, carries, kept here so this loop does not depend on a file another loop edits), and the id list a READ command takes.
//
// The form encoding. The 抖店 pages post most write requests as `dataType: "formData"`: the page's request class runs the body
// through its own encoder before axios sends the resulting STRING. The encoder is the same code in the goods and the order
// micro-frontends (read in the local script store, 2026-09-29):
//   ffa-goods  main.72e835e5.js, module 51387 (raw offset 364835; the function `g` at ~365966 and the transformer `y` right after it):
//     `y=function(e,t){return(null===t&&(t={}),t.raw&&delete t.raw,"json"===t.dataType&&"string"==typeof e)?p().parse(e):("formData"===t.dataType||void 0===t.dataType)&&(void 0===e?"undefined":(0,u._)(e))==="object"?g(e):(t.dataType,e)}`
//     and `g`: a number / string / boolean value is appended as its text, an array appends every element under `key + "[]"`,
//     an object appends each field under `key + "[" + field + "]"` (or `field` at the top level), null, undefined and functions
//     append nothing; the pairs are joined as `encodeURIComponent(key) + "=" + encodeURIComponent(value)` with "&".
//   ffa-order  main.e778811b.js, module 96515: the same function.
// The wrapper the goods pages call, `bE` (main.72e835e5.js, module 27881, raw offset 148600: `tC=function(e,t,n){var u=arguments.length>3&&void 0!==arguments[3]?arguments[3]:"json";` … `g=function(){return tg.post(e,t,(0,o._)({dataType:u},n))}`), makes
// `dataType` "json" unless the caller says `{dataType:"formData"}`: the shelf / delete requests below say so, so their body is this
// form string; a request that says nothing is a JSON POST.
// axios (0.x; lib-axios.3e478fbf.js for ffa-goods, lib-axios.585a52a5.js for ffa-order) puts `Content-Type:
// application/x-www-form-urlencoded` on a POST whose data is a string (defaults.headers.post). No form POST of these sites has
// been captured on the wire (every captured 抖店 POST is JSON), so the content type and the encoding are read from the code, not seen.

import { usageError } from '../../errors.mjs';
import { buildRequest } from '../../request.mjs';
import { parseIdList } from '../../write-command.mjs';

// An answer that is not the shape the command was built on: SCHEMA_MISMATCH (exit 1), nothing concluded from it.
export { schemaMismatch as mismatch } from '../../read.mjs';

/**
 * The ids a READ command was asked about: the same checks as the write commands' parseIdList (digits, no leading zero, unique), but a count over `max` is worded for a read
 * ("this command takes at most N at a time"): parseIdList's own message says "this write", which a read command must not say. The id checks run before the count, as they do there.
 */
export function parseReadIds(text, { name, max }) {
    const ids = parseIdList(text, { name, max: Number.MAX_SAFE_INTEGER });
    if (ids.length > max) throw usageError(`--${name} names ${ids.length} ids; this command takes at most ${max} at a time`);
    return ids;
}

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
