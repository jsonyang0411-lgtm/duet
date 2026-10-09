// Turning command-line input into the exact request the page will send. Pure: no browser, no network.

import { usageError } from './errors.mjs';
import { resolveRequestUrl } from './sites.mjs';

export const BODY_TYPES = Object.freeze(['json', 'form', 'raw']);
const METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH']);

function paramValue(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
    return JSON.stringify(v);
}

/** Parse "Name: value" header arguments. */
export function parseHeaders(list = []) {
    return list.map((h) => {
        const i = String(h).indexOf(':');
        if (i <= 0) throw usageError(`--header must look like "Name: value" (got "${h}")`);
        return [String(h).slice(0, i).trim(), String(h).slice(i + 1).trim()];
    });
}

function hasHeader(headers, name) {
    return headers.some(([k]) => k.toLowerCase() === name.toLowerCase());
}

/**
 * @param {object} p
 * @param {object} p.site      a SITES entry
 * @param {string} p.path      path on the site's origin, or an absolute URL on an allowed origin
 * @param {string} [p.method]
 * @param {object} [p.query]   added to the URL's own query; objects are JSON-encoded
 * @param {*}      [p.body]    object (encoded per bodyType) or a ready string
 * @param {string} [p.bodyType] json | form | raw
 * @param {string[][]} [p.headers] [[name, value], ...]
 */
export function buildRequest({ site, path, method = 'GET', query = {}, body, bodyType = 'json', headers = [] }) {
    const m = String(method).toUpperCase();
    if (!METHODS.has(m)) throw usageError(`unsupported method ${method}`);
    if (!BODY_TYPES.includes(bodyType)) throw usageError(`--body-type must be one of ${BODY_TYPES.join(', ')}`);
    const url = resolveRequestUrl(site, path);
    if (query !== null && typeof query !== 'object') throw usageError('--query must be a JSON object');
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.append(k, paramValue(v));

    const hdrs = headers.map(([k, v]) => [k, v]);
    let text = null;
    if (body !== undefined && body !== null) {
        if (m === 'GET') throw usageError('a GET request cannot carry a body; put the fields in --query');
        if (bodyType === 'json') {
            text = typeof body === 'string' ? body : JSON.stringify(body);
            if (!hasHeader(hdrs, 'content-type')) hdrs.push(['Content-Type', 'application/json;charset=UTF-8']);
        } else if (bodyType === 'form') {
            if (typeof body === 'string') text = body;
            else if (typeof body === 'object') text = new URLSearchParams(Object.entries(body).map(([k, v]) => [k, paramValue(v)])).toString();
            else throw usageError('a form body must be an object or a ready string');
            if (!hasHeader(hdrs, 'content-type')) hdrs.push(['Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8']);
        } else {
            text = typeof body === 'string' ? body : JSON.stringify(body);
        }
    }
    return {
        method: m,
        url: url.toString(),
        headers: hdrs,
        body: text,
        bodyType: text === null ? null : bodyType,
        sentQueryKeys: [...new Set(url.searchParams.keys())],
    };
}

/**
 * A JSON number's text as digits and a power of ten, so that two spellings of a number can be compared exactly: { neg, digits, exp } with no leading or trailing zero in
 * `digits` (value = digits × 10^exp), null for zero, undefined for text that is not a JSON number.
 */
function decimalOf(text) {
    const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
    if (m === null) return undefined;
    const digits = `${m[2]}${m[3] ?? ''}`.replace(/^0+/, '');
    if (digits === '') return null;
    const trimmed = digits.replace(/0+$/, '');
    return { neg: m[1] === '-', digits: trimmed, exp: Number(m[4] ?? 0) - (m[3]?.length ?? 0) + (digits.length - trimmed.length) };
}

/** Whether the number typed as `source` is the very number `JSON.stringify` writes for its value (`written`): the same digits, the same power of ten, the same sign. */
function sameNumber(source, written) {
    const a = decimalOf(source);
    const b = decimalOf(written);
    if (a === undefined || b === undefined) return false;
    if (a === null || b === null) return a === b;
    return a.neg === b.neg && a.digits === b.digits && a.exp === b.exp;
}

/**
 * Parse a JSON option value, naming the option when it is not JSON. A number that JSON cannot hold as it was typed is refused: a whole number
 * a double would round to another number (a 19-digit plan, product or account id typed as a number would become ANOTHER id, and buildRequest
 * would send that one), or one too large to be a number at all (it would be sent as null). Give such an id as a string.
 */
export function parseJsonOption(name, text) {
    if (text === undefined) return undefined;
    let rounded = false;
    let exponent = false;
    let inexact = false;
    let tooLarge = false;
    let value;
    try {
        value = JSON.parse(text, (key, v, context) => {
            if (typeof v !== 'number') return v;
            const source = context?.source ?? '';
            if (!Number.isFinite(v)) tooLarge = true;
            else if (/^-?\d+$/.test(source)) {
                // a whole number: the double may be another one; or the same one that JSON.stringify would write as 1e+21, not as the digits that were typed
                if (BigInt(v) !== BigInt(source)) rounded = true;
                else if (/e\+/.test(String(v))) exponent = true;
            } else if (!sameNumber(source, String(v))) {
                // a fraction or an exponent: 7290000000000000001.0 is the id 7290000000000000001 to a person and 7290000000000000000 to a double
                inexact = true;
            }
            return v;
        });
    } catch (err) {
        throw usageError(`--${name} is not valid JSON (${err.message})`);
    }
    if (rounded) {
        throw usageError(`--${name} holds a whole number that JSON would round to another number (one above 2^53)`,
            'Give such an id as a string ("7290000000000000001"), or send the exact text with --body-file and --body-type raw.');
    }
    if (exponent) {
        throw usageError(`--${name} holds a whole number that JSON would send in exponent form (1e+21), not as the digits that were typed`,
            'Give such a number as a string, or send the exact text with --body-file and --body-type raw.');
    }
    if (inexact) {
        throw usageError(`--${name} holds a number that JSON cannot carry as typed (it has more digits than a double keeps: what would be sent is another number)`,
            'Give such an id as a string ("7290000000000000001"), or send the exact text with --body-file and --body-type raw.');
    }
    if (tooLarge) throw usageError(`--${name} holds a number too large to be a number (it would be sent as null)`, 'Give it as a string.');
    return value;
}
