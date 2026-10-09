// Shared pieces of the small 百应 推广管理 information reads (`promotion-low-cos-notice`, `promotion-risk-creators`, `promotion-migration-products`, `promotion-migration-result`,
// `promotion-overview`, `promotion-circle-suggestions`, `promotion-tips`, and — code-derived, never captured — `promotion-low-cos-strategies`; function BY-04): the notices, counts and suggestions the 推广管理 page (/dashboard/product/promote-manage)
// draws around its tables. This file is a helper module: it has no `run` and is registered nowhere. Every one of them is a single GET of the page's own request, captured
// 2026-09-28 on the 推广管理 page (the page SDK adds a_bogus / verifyFp / fp; 百应 enforces the page signature on most endpoints, and whether these accept an unsigned request over
// HTTP has not been tried: an empty 200 is SCHEMA_MISMATCH, never "no data").
//
// Answer contract, common to all seven: the envelope { st, code, msg, data, total, extra: { log_id, now } }. Each command's header says what the capture held. A part every
// captured answer carried is REQUIRED and typed as it was seen (a missing or retyped one is SCHEMA_MISMATCH, never a null or a 0); a list is a list (a missing list is never an empty
// one); a list whose rows were never seen non-empty is shown as SHAPES (names and types, two levels, no value; --raw returns the rows) like the plan lists; no whole number above
// 2^53 is accepted inside a row. Counts and money are the platform's numbers, passed on unconverted; where the page's code shows a unit it is said, otherwise "unverified".

import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { LIST_HELP, LIST_OPTIONS, listOptions, objectField, readJson, readList, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { checkCounted, mismatch } from './data-common.mjs';
import { checkPlanRows, rowHash, rowShape, rowsAre } from './plans-common.mjs';

const SITE = SITES.buyin;
export const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const CHECKS = Object.freeze({
    int: [Number.isInteger, 'a whole number'],
    bool: [(v) => typeof v === 'boolean', 'true or false'],
    text: [(v) => typeof v === 'string', 'a text'],
    digits: [(v) => typeof v === 'string' && /^\d{1,32}$/.test(v), 'a text of digits'],
    list: [Array.isArray, 'a list'],
    object: [isObject, 'an object'],
});

/** `obj[key]` of the wanted kind (int | bool | text | digits | list | object), or SCHEMA_MISMATCH naming `path`. `count` also refuses a negative number. */
export function need(obj, key, kind, path, what) {
    const [ok, words] = CHECKS[kind];
    const v = obj[key];
    if (!ok(v)) throw mismatch(what, `"${path}" is ${kindOf(v)}, not ${words}`);
    return v;
}

/** A count: a whole number of 0 or more. */
export function count(obj, key, path, what) {
    const v = need(obj, key, 'int', path, what);
    if (v < 0) throw mismatch(what, `"${path}" is ${v}, not a count`);
    return v;
}

/** `obj[key]` when it is there and not null, checked as `kind`; null when it is absent or null (a part the captures show absent on some entries). */
export function maybe(obj, key, kind, path, what) {
    const v = obj[key];
    if (v === undefined || v === null) return null;
    const [ok, words] = CHECKS[kind];
    if (!ok(v)) throw mismatch(what, `"${path}" is ${kindOf(v)}, not ${words}`);
    return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// The commands

const TAIL = `${TRANSPORT_HELP}`;

/**
 * A single-GET information read. `spec`: { command, path, query (an object or null), what, title, doc (the help paragraph), read(json, what) → the result's own fields,
 * rawList: { field, of } when the answer holds rows of unknown shape }. The command is: usage checks (none but the transport's), makeTransport, one request through readJson,
 * `read` (which checks the answer strictly), and — with --raw — the platform's whole answer after that check.
 */
export function infoCommand(spec) {
    const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };
    const help = `dy buyin ${spec.command} — ${spec.title} (read only)

  --raw                keep the platform's whole answer instead of the projected fields
  --no-open            do not open a background tab when no 百应 tab is open
${TAIL}  --out <file>         write the JSON result to a file

${spec.doc}
Request: GET ${spec.path}${spec.query ? `?${new URLSearchParams(spec.query)}` : ''} — the page's own (captured 2026-09-28). Every part of the answer that every captured answer carried is required: a missing or
retyped one is SCHEMA_MISMATCH. Not verified: other shops, and the HTTP form (百应 enforces the page signature on most endpoints; an empty 200 is reported as SCHEMA_MISMATCH,
never as no data).
`;
    async function run(opts, ctx) {
        const t = await makeTransport(SITE, opts, ctx);
        try {
            const json = await readJson(t, SITE, buildRequest({ site: SITE, path: spec.path, ...(spec.query ? { query: spec.query } : {}) }), { what: spec.what });
            const fields = spec.read(json, spec.what);
            return { result: { site: SITE.id, command: spec.command, ...(opts.raw ? { raw: json } : fields) } };
        } finally {
            t.close();
        }
    }
    return { options, help, run };
}

/**
 * A paged information read (page + page_size, both as the page sent them). `spec`: { command, path, pageSize (the page's own, also the most this takes), what, title, doc,
 * listOf(json, what) → { list, total }, project(row) or null (rows as shapes), rowKey, extra(json) → more fields }. Same rules as every list command (--limit, --max-pages, --raw, a
 * short last page, a repeated first row, a total the rows outnumber).
 */
export function infoListCommand(spec) {
    const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };
    const help = `dy buyin ${spec.command} — ${spec.title} (read only)

  --page-size <n>      rows per request (default ${spec.pageSize}, at most ${spec.pageSize}: the page's own)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 10)
  --raw                return the rows exactly as the platform sends them
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TAIL}  --out <file>         write the JSON result to a file

${spec.doc}
Request: GET ${spec.path}?page=<n>&${spec.sizeKey ?? 'page_size'}=<n> — the page's own (${spec.captured === false ? 'built from the page\'s code, never captured' : `captured 2026-09-28 with page 1 and ${spec.sizeKey ?? 'page_size'} ${spec.pageSize}`}). ${spec.loose ? 'A total below the rows read is reported as not complete (several 百应 endpoints answer 0 next to rows), not refused' : 'A total the rows read outnumber is SCHEMA_MISMATCH'}; an empty
result with complete true means the platform answered no rows. Not verified: other shops, page sizes other than ${spec.pageSize}, and the HTTP form (百应 enforces the page signature on most
endpoints; an empty 200 is reported as SCHEMA_MISMATCH, never as no data).
`;
    async function run(opts, ctx) {
        const paging = listOptions({ ...opts, 'max-pages': opts['max-pages'] ?? '10' }, { defaultPageSize: spec.pageSize, maxPageSize: spec.pageSize });
        const t = await makeTransport(SITE, opts, ctx);
        try {
            let last = null;
            let seen = 0;
            const list = await readList({
                name: spec.what, ...paging, firstPage: 1, rowKey: spec.rowKey,
                readPage: async (page, pageSize) => {
                    const request = buildRequest({ site: SITE, path: spec.path, query: { page: String(page), [spec.sizeKey ?? 'page_size']: String(pageSize) } });
                    const what = `${spec.what} page ${page}`;
                    const json = await readJson(t, SITE, request, { what });
                    const got = spec.listOf(json, what, seen);
                    seen += got.list.length;
                    last = json;
                    return got;
                },
                project: opts.raw ? null : spec.project,
            });
            return { result: { site: SITE.id, command: spec.command, ...(spec.rowsAreShapes ? { rowsAre: rowsAre(opts.raw) } : {}), ...(spec.extra && last !== null ? spec.extra(last, spec.what) : {}), ...list } };
        } finally {
            t.close();
        }
    }
    return { options, help, run };
}

export { LIST_HELP, checkCounted, checkPlanRows, isObject, mismatch, objectField, rowHash, rowShape, rowsAre, rowsField, totalField };
