// `qianchuan districts`: the region dictionary the 千川 pages target and display regions with — a tree of region groups and regions (QC-13).
//
// Same request the pages send on load (captured 2026-09-28, 19 times on 18 pages): GET /ad/api/creation/v1/district/get-all-districts-by-develop
// with aavid only (the page's signature parameters and its `$is_prefetch` header are not sent). The answer does not depend on the page.
//
// Answer contract (seen, the first of the captures analysed row by row): { data: { districts: [group…], version: <text> }, status_code, message }.
// 6 top-level groups (level 1; keys code, level, name, subRegion) held 371 regions between them (4, 15, 30, 70, 90 and 162); 377 nodes in all,
// every code unique. A group has `subRegion`, a list; a region has none (the key is absent). Regions carried asciiName, center (a list),
// code, description, geonameId (text), level (1 on three of them, 2 on the rest), multiLanDesc, name, pinyin, type (1 or 2) and quanpin (absent on
// three). Checked here on every node: code and name are non-empty text, level is an integer, subRegion — when present — a list of nodes, codes are
// unique, the tree is at most six levels deep. An EMPTY `districts` list is SCHEMA_MISMATCH: the dictionary has never been empty, and reading an
// empty answer as "there are no regions" would be a wrong answer to anyone validating a region code.
//
// Projection: the tree flattened in the platform's order — code, name, level, parentCode (null on a top-level group), type (null when the node
// has none), pinyin (null when it has none). Codes are the platform's; what a `type` of 1 or 2 means is not known here. Units: none.
//
// Not seen: an error answer, a deeper tree, a region with children of its own. The HTTP form has not been sampled.

import { positiveInt } from '../../args.mjs';
import { readJson, rowsField, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';

export const options = {
    limit: { type: 'string' }, raw: { type: 'boolean' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan districts — the region dictionary of the 千川 pages: region groups and regions (read only)

  --limit <n>          keep only the first n rows (nodes of the flattened tree; with --raw, top-level groups)
  --raw                keep the platform's own groups (with their subRegion lists) instead of the flattened projection
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, as the pages send it on load (aavid only). The answer is the whole dictionary at once: no paging, no total, so total and complete
are null (complete is false when --limit cut it); version is the dictionary's own version text. Rows are the tree flattened in the platform's order:
code, name, level, parentCode (null for a top-level group), type (the platform's code, null when a node has none — what 1 and 2 mean is not known)
and pinyin. An empty dictionary is an error, not "no regions". A dictionary has no units. The HTTP form has not been sampled.
`;

const MAX_DEPTH = 6;
const nonEmptyText = (v) => typeof v === 'string' && v !== '';

/** The tree flattened, every node checked. `what` names the request in messages. */
export function flattenDistricts(groups, what) {
    const rows = [];
    const seen = new Set();
    const walk = (node, parentCode, depth, place) => {
        if (node === null || typeof node !== 'object' || Array.isArray(node)) throw mismatch(what, `${place} is not an object`);
        if (depth > MAX_DEPTH) throw mismatch(what, `${place}: the tree is deeper than ${MAX_DEPTH} levels`);
        if (!nonEmptyText(node.code)) throw mismatch(what, `${place}: "code" is missing or not text`);
        if (!nonEmptyText(node.name)) throw mismatch(what, `${place}: "name" is missing or not text`);
        if (!Number.isSafeInteger(node.level)) throw mismatch(what, `${place}: "level" is missing or not an integer`);
        if (node.type !== undefined && !Number.isSafeInteger(node.type)) throw mismatch(what, `${place}: "type" is not an integer`);
        if (node.pinyin !== undefined && typeof node.pinyin !== 'string') throw mismatch(what, `${place}: "pinyin" is not text`);
        if (seen.has(node.code)) throw mismatch(what, `${place}: the code appears twice in the tree`);
        seen.add(node.code);
        rows.push({ code: node.code, name: node.name, level: node.level, parentCode, type: node.type ?? null, pinyin: node.pinyin ?? null });
        if (node.subRegion !== undefined) {
            if (!Array.isArray(node.subRegion)) throw mismatch(what, `${place}: "subRegion" is not a list`);
            node.subRegion.forEach((child, i) => walk(child, node.code, depth + 1, `${place}.subRegion[${i}]`));
        }
    };
    groups.forEach((g, i) => walk(g, null, 1, `districts[${i}]`));
    return rows;
}

/** The answer's dictionary, checked against the contract above: { groups, rows, version }. */
export function districtPage(json, what) {
    const data = objectField(json, 'data', what);
    const groups = rowsField(data, 'districts', what);
    if (groups.length === 0) throw mismatch(what, '"districts" is empty (the dictionary has never been empty)');
    if (typeof data.version !== 'string' || data.version === '') throw mismatch(what, '"version" is missing or not text');
    return { groups, rows: flattenDistricts(groups, what), version: data.version };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The account option first, then the rest; nothing is made before every check has passed.
    checkAccountOption(opts);
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const t = await makeTransport(site, opts, ctx);
    try {
        const { aavid } = await qianchuanContext(t, opts);
        const what = '地域字典 get-all-districts-by-develop';
        const request = buildRequest({ site, path: '/ad/api/creation/v1/district/get-all-districts-by-develop', query: { aavid } });
        const page = districtPage(await readJson(t, site, request, { what }), what);
        // --raw: the platform's own top-level groups (each with its subRegion list) as sent; otherwise the flattened tree. --limit counts either.
        const all = opts.raw ? page.groups : page.rows;
        const rows = limit ? all.slice(0, limit) : all;
        return {
            result: {
                site: site.id, command: 'districts', version: page.version, groups: page.groups.length, nodes: page.rows.length,
                total: null, returned: rows.length, complete: rows.length < all.length ? false : null, pages: 1, rows,
            },
        };
    } finally {
        t.close();
    }
}
