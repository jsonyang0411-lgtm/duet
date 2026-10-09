// Shared pieces of the 商机中心 (business chance centre) read commands, `dy fxg chance-*`: the request builder, the id
// options, the paging defaults, one answer-shape helper, and the reader for the one endpoint that answers success as
// code 200. This file is a helper, not a command.
//
// The page is /ffa/bu/NewBusinessCenter (captured 2026-09-28). Its requests all go to
// /api/commop/business_chance_center/<name> with a JSON body (a few are GETs with a query). The page SDK adds a_bogus,
// verifyFp and fp to the URL, and the page's own code adds `_lid` to the body (or query); none of them is sent here.
// The page's code also sends the request header `Agw-Js-Conv: str` on exactly these data requests (six of six in the capture; the
// two configuration requests of the same page lack it). What it does was NOT established. By its name it may ask the gateway for
// 64-bit integers as strings, but the capture does not show that: in the answer to a request that carried it, user_select still
// sent product_id as a bare 19-digit JSON number (7 of 7 rows) beside product_id_str, so that number's low digits are lost when
// the answer is parsed and the exact id is the string field. The header is not a signature, token or timestamp, and every
// fixture and contract here is taken from answers to requests that carried it, so it is sent (BIZ_HEADERS), unlike the
// signature parameters. Whether the answers differ without it is not known.
// The 商机 answers carry market data (clue rankings, other sellers' goods with display ranges) and a few numbers about
// the operator's own shop; nothing in this repository holds a real value of either.

import { DyError, usageError } from '../../errors.mjs';
import { listOptions } from '../../read.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { buildRequest } from '../../request.mjs';

export const BIZ_PATH = '/api/commop/business_chance_center';
/** The one page-code header of the 商机 data requests (see the top of this file). */
export const BIZ_HEADERS = Object.freeze([['Agw-Js-Conv', 'str']]);

/** A request to one 商机 endpoint. `body` is sent as JSON with POST; without a body a GET with `query` is built. */
export function bizRequest(site, name, { body, query } = {}) {
    return buildRequest({
        site, path: `${BIZ_PATH}/${name}`, method: body === undefined ? 'GET' : 'POST', body, query, headers: BIZ_HEADERS.map(([k, v]) => [k, v]),
    });
}

/**
 * A category id or another numeric id given on the command line, as the JSON number the page sends. Category ids are
 * ten digits; more than 15 digits would lose precision as a JSON number, so it is refused.
 */
export function idOption(opts, name, { required = true } = {}) {
    const v = opts[name];
    if (v === undefined) {
        if (required) throw usageError(`--${name} is required`, 'Run the command with --help for how to find the value.');
        return null;
    }
    if (!/^[1-9]\d{0,14}$/.test(String(v))) throw usageError(`--${name} must be a positive whole number of at most 15 digits (got "${v}")`);
    return Number(v);
}

/** The peer shop id as the page sends it in the body: a string of digits, never converted to a number. */
export function shopIdOption(opts, name) {
    const v = opts[name];
    if (v === undefined || v === '') throw usageError(`--${name} is required`, 'chance-cards lists the peer shop of the page\'s own peer card.');
    if (!/^[1-9]\d{0,18}$/.test(String(v))) throw usageError(`--${name} must be a shop id of digits (got "${v}")`);
    return String(v);
}

/**
 * Paging for the 商机 lists. Page sizes are the page's own (the endpoints were only seen answering that size, and a
 * platform that clamps a larger size while counting pages in the requested size would skip rows, so no larger size is
 * offered). Without --limit or --max-pages a run stops after 5 requests; an explicit --limit lifts that to what the
 * limit needs, like the other list commands (at most 50 requests).
 */
export const CHANCE_DEFAULT_PAGES = 5;

export function chancePaging(opts, { pageSize }) {
    const maxPages = opts['max-pages'] ?? (opts.limit !== undefined ? '50' : String(CHANCE_DEFAULT_PAGES));
    return listOptions({ ...opts, 'max-pages': maxPages }, { defaultPageSize: pageSize, maxPageSize: pageSize });
}

export const chancePagingHelp = (pageSize) => `  --page-size <n>      rows per request (default and maximum ${pageSize}: the page's own size; larger sizes were never tried)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default ${CHANCE_DEFAULT_PAGES}; with --limit as many as it needs, at most 50)
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}`;

/** SCHEMA_MISMATCH in the words read.mjs uses, for the checks its helpers do not cover (nested ids, value forms). */
export function mismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

/** A list field of an object row: the list itself, or null when the row carries none (unknown is not "empty"). */
export function listOrNull(v, fn) {
    return Array.isArray(v) ? v.map(fn) : null;
}

export const bool = (v) => (typeof v === 'boolean' ? v : null);

/** What a value is, for a message: null, a list, an object, or a JSON scalar's type. */
export function kindOf(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    return typeof v === 'object' ? 'an object' : `a ${typeof v}`;
}
