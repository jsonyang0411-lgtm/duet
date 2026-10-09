// `fxg categories`: the product categories (类目) the 商品管理 page's category picker offers, one level at a time.
//
// Same request the 商品管理 page (/ffa/g/list) sends (captured 2026-09-28): GET /product/tproduct/categoryOptionsN with
// cid=0, appid=1 and _bid=ffa_goods (the page SDK adds __token, _lid, verifyFp, fp and a_bogus). The 库存管理 page sends
// the same request with _bid=ffa_order and aid=4272 and got the very same answer (byte for byte); the 商品管理 form is the
// one copied. The request has no paging parameter and the platform answered the whole level in one go.
//
// Answer contract (seen 2026-09-28, both pages): { st, msg, code, data: [category…], page, size, total } with page 0 and
// size = total = the number of rows. A category is { id, name, parent_cid, level, enable, is_leaf, industry_status,
// extra: { is_lack_qualification, lack_qualification_text, is_zero_entry } }; ids are integers well inside 2^53 (at most
// ten digits), unique within the answer, names unique. Every row of the captured level had parent_cid 0, level 1,
// enable 1, industry_status 0 and is_leaf false; extra.is_zero_entry was null on every row.
//
// Only cid=0 (the top level) was ever captured. --cid <n> asks with another category id, which is what the picker is
// expected to do to open a category, but no such request or answer has been seen: it is passed on as a request for
// the platform to answer, and an answer of another shape is SCHEMA_MISMATCH like any other. One shape it can check
// without having seen it: the rows of the level of category <n> are children of <n>, and parent_cid is the field that says
// so (0 on every row of the captured top level). With --cid other than 0 every row's parent_cid must therefore equal it —
// otherwise (the platform ignored or normalised the parameter and answered another level, say the top one) the answer is
// SCHEMA_MISMATCH, not "the level of <n>" with complete true. An empty list passes (nothing to check). For cid 0 the rows
// are not held to it: that is the captured form, and its rows' parent_cid were seen to be 0 on one shop's one level only.
// Codes: parent_cid and level place a row in the tree; `enable`, `industry_status` and `is_zero_entry` are the platform's
// own codes whose meaning is NOT established (one value each was seen, so nothing can be told apart);
// extra.is_lack_qualification is the platform's own true / false (by its name: the shop lacks the qualification for this
// category), not checked against the page.
//
// Descriptive fields (everything projected besides id and name) follow one rule. A field the platform did not send — the key
// absent, null, or '' — is null here (unknown). A field it sent in the type the capture shows (a whole number for parent_cid,
// level, enable and industry_status; true / false for is_leaf and extra.is_lack_qualification; text for
// extra.lack_qualification_text; an object for extra) is passed on. A field it sent in ANY other type is SCHEMA_MISMATCH naming
// the category and the field, never a null: a value the platform did send is not thrown away. The check is part of the
// projection, so --raw (the platform's rows as they are) hands such a row on and the default projection refuses it. Rows
// beyond --limit are not projected and so not checked.

import { positiveInt } from '../../args.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { readJson, readList, rowsField, totalField, LIST_OPTIONS } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

// The list options are the shared ones, but the request has no paging parameter: --page-size and --max-pages are refused
// with a reason (see run) instead of being accepted and ignored.
export const options = { ...LIST_OPTIONS, cid: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg categories — product categories (类目) of one level, as the 商品管理 category picker asks (read only)

  --cid <n>            the parent category id (default 0: the top level, the only value that was captured); another
                       id asks the platform for that category's level, which no capture has shown (unverified): every
                       row's parent_cid must then be that id, or the answer is SCHEMA_MISMATCH (not the level asked for)
  --limit <n>          stop after this many rows
  --raw                keep every field the platform returned per row instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, no paging: the platform answers the whole level; total is its own count and complete is true when every
row was read. Rows: categoryId, name, parentId, level, isLeaf, enable, industryStatus, lacksQualification,
qualificationText — the platform's own values. enable and industryStatus are codes whose meaning is not established;
lacksQualification is the platform's true / false. A field the platform did not send is null; one it sent in another type
than the capture shows (a whole number for the codes, true / false for the flags, text for the qualification text) is
SCHEMA_MISMATCH, never a null, and --raw hands on the rows as the platform sent them. An empty list was never seen; it is
passed on as the platform's answer (total 0, complete true) without saying what it would mean (for --cid, perhaps a
category without children). Not verified over --transport http.
`;

const CID = /^(0|[1-9]\d{0,14})$/;

function mismatch(what, detail, { projection = false } = {}) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`, {
        hint: projection
            ? 'Nothing was concluded from this answer. --raw hands on the platform\'s rows as they are; capture the page again and compare the answer shape.'
            : 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.',
    });
}

/** What was found, for a message: its type, and its value when that is a scalar (cut short if it is long). */
function describeValue(v) {
    if (v === undefined) return 'missing';
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    if (typeof v === 'object') return 'an object';
    const shown = JSON.stringify(v);
    return `${typeof v} ${shown.length > 40 ? `${shown.slice(0, 37)}...` : shown}`;
}

/** An id as text: a non-empty string, or a safe integer; null for anything else (absent, empty, a rounded number). */
function idText(v) {
    if (typeof v === 'string' && v !== '') return v;
    if (Number.isSafeInteger(v)) return String(v);
    return null;
}

const KIND = Object.freeze({ int: 'a whole number', bool: 'true or false', text: 'text' });

/**
 * One descriptive field of a category (or of its `extra`, `path` 'extra.'): null when the platform did not send it (absent,
 * null or ''), the value when it has the type the capture shows, SCHEMA_MISMATCH for anything else (see the header).
 */
function field(obj, key, type, who, what, path = '') {
    const v = obj[key];
    if (v === undefined || v === null || v === '') return null;
    if (type === 'int' ? Number.isSafeInteger(v) : type === 'bool' ? typeof v === 'boolean' : typeof v === 'string') return v;
    throw mismatch(what, `${who} has "${path}${key}" ${describeValue(v)}, not ${KIND[type]}`, { projection: true });
}

/**
 * The rows and total of one categoryOptionsN answer, checked against the contract above. With a `cid` other than '0' every
 * row must be a child of it (parent_cid equal to it). Exported for tests.
 */
export function categoryPage(json, what = '商品类目', cid = '0') {
    const list = rowsField(json, 'data', what, { id: 'id' });
    list.forEach((row, i) => {
        if (typeof row.id !== 'string' && !Number.isSafeInteger(row.id)) {
            throw mismatch(what, `row ${i} of "data" has an id that is not a whole number (a number beyond 2^53 loses digits when parsed)`);
        }
        if (typeof row.name !== 'string') throw mismatch(what, `row ${i} of "data" has no name text`);
        if (cid !== '0') {
            const parent = idText(row.parent_cid);
            if (parent === null) {
                throw mismatch(what, `row ${i} of "data" has no parent_cid, so it cannot be told to belong to the category asked (${cid})`);
            }
            if (parent !== cid) {
                throw mismatch(what, `row ${i} of "data" has parent_cid ${parent}, not the category asked (${cid}), so the answer is not the level of that category`);
            }
        }
    });
    return { list, total: totalField(json, 'total', what) };
}

/** One category as projected. A descriptive field of another type than the capture shows is SCHEMA_MISMATCH (see the header). */
export function categoryRow(c, what = '商品类目') {
    const who = `category ${c.id}`;
    if (c.extra !== undefined && c.extra !== null && (typeof c.extra !== 'object' || Array.isArray(c.extra))) {
        throw mismatch(what, `${who} has "extra" ${describeValue(c.extra)}, not an object`, { projection: true });
    }
    const extra = c.extra ?? {};
    return {
        categoryId: c.id,
        name: c.name,
        parentId: field(c, 'parent_cid', 'int', who, what),
        level: field(c, 'level', 'int', who, what),
        isLeaf: field(c, 'is_leaf', 'bool', who, what),
        enable: field(c, 'enable', 'int', who, what),
        industryStatus: field(c, 'industry_status', 'int', who, what),
        lacksQualification: field(extra, 'is_lack_qualification', 'bool', who, what, 'extra.'),
        qualificationText: field(extra, 'lack_qualification_text', 'text', who, what, 'extra.'),
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    for (const name of ['page-size', 'max-pages']) {
        if (opts[name] !== undefined) throw usageError(`--${name} does not apply: the request has no paging parameter and the platform answers the whole level at once`);
    }
    const cid = opts.cid ?? '0';
    if (!CID.test(cid)) throw usageError(`--cid must be a category id, digits only (got "${cid}")`);
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const what = `类目 cid ${cid}`;
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: `抖店类目 ${cid}`, pageSize: Number.MAX_SAFE_INTEGER, limit, maxPages: 1, firstPage: 0,
            readPage: async () => {
                const request = buildRequest({ site, path: '/product/tproduct/categoryOptionsN', query: { cid, appid: '1', _bid: 'ffa_goods' } });
                return categoryPage(await readJson(t, site, request, { what }), what, cid);
            },
            rowKey: (c) => c.id,
            // The row alone: Array.map would otherwise hand its index to categoryRow as `what`.
            project: opts.raw ? null : (c) => categoryRow(c, what),
        });
        return { result: { site: site.id, command: 'categories', cid, ...list } };
    } finally {
        t.close();
    }
}
