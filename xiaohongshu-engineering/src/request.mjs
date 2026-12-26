// Turning command-line input into the exact request the page will send. Pure: no browser, no network.

import { usageError } from './errors.mjs';
import { SIGNED_HEADER_NAMES } from './sign.mjs';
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
 * @param {string} p.path      path on the site's origin, "ad:/…", or an absolute URL on an allowed origin
 * @param {string} [p.method]
 * @param {object} [p.query]   added to the URL's own query; objects are JSON-encoded
 * @param {*}      [p.body]    object (encoded per bodyType) or a ready string
 * @param {string} [p.bodyType] json | form | raw
 * @param {string[][]} [p.headers] [[name, value], ...]
 *
 * A JSON body given as text is re-serialised with JSON.stringify so that the bytes on the wire are the bytes
 * the X-s signature covers (the page signs JSON.stringify of the object it sends).
 */
export function buildRequest({ site, path, method = 'GET', query = {}, body, bodyType = 'json', headers = [] }) {
    const m = String(method).toUpperCase();
    if (!METHODS.has(m)) throw usageError(`unsupported method ${method}`);
    if (!BODY_TYPES.includes(bodyType)) throw usageError(`--body-type must be one of ${BODY_TYPES.join(', ')}`);
    const url = resolveRequestUrl(site, path);
    if (query !== null && typeof query !== 'object') throw usageError('--query must be a JSON object');
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.append(k, paramValue(v));

    for (const h of headers) {
        if (!Array.isArray(h) || h.length !== 2 || typeof h[0] !== 'string' || typeof h[1] !== 'string' || h[0] === '') {
            throw usageError('a request header is a [name, value] pair of strings');       // a bare "Name: value" string would be split into its first two characters and sent as a header of its own
        }
    }
    for (const [k] of headers) {
        if (SIGNED_HEADER_NAMES.includes(k.toLowerCase())) {
            throw usageError(`--header ${k} is set by the signer; drop it (use --no-sign to send without the signing headers)`);
        }
    }
    const hdrs = headers.map(([k, v]) => [k, v]);
    let text = null;
    if (body !== undefined && body !== null) {
        if (m === 'GET') throw usageError('a GET request cannot carry a body; put the fields in --query');
        if (bodyType === 'json') {
            let value = body;
            if (typeof body === 'string') {
                try {
                    value = JSON.parse(body);
                } catch (err) {
                    throw usageError(`the JSON body is not valid JSON (${err.message})`);
                }
            }
            text = JSON.stringify(value);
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

/** Parse a JSON option value, naming the option when it is not JSON. */
export function parseJsonOption(name, text) {
    if (text === undefined) return undefined;
    try {
        return JSON.parse(text);
    } catch (err) {
        throw usageError(`--${name} is not valid JSON (${err.message})`);
    }
}
