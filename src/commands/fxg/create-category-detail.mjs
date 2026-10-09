// `fxg category-detail`: the full path (first level down to the leaf) and names of LEAF categories, by id — the lookup the category picker makes to show the label of a category it
// was given by id. Use it to check what a `--category-id` is before `fxg product-create` (a category id that does not come back is not one the platform names). MODULE-MAP FX-01 /
// FX-03. Read only.
//
// EVIDENCE GRADE B: the request and the row fields are read from the platform's own front-end code (public scripts in the local store, ffa-goods, 2026-09-29; raw character
// offsets into the files as stored). NOTHING here has been seen on the wire: no capture holds a getCategoryDetail request or answer (evidence request E5 in the handoff).
//   - the request, async/44001.49e50fc2.js @4094 (the picker, when it is handed a value):
//       `K.current.set(n,(0,p.J)("/product/tproduct/getCategoryDetail",{category_leaf_ids:N.join(",")}))` — GET through the goods request class (which adds appid and _bid),
//     the ids comma-joined in ONE parameter, category_leaf_ids. (The picker hands over the ids of a picked path; the parameter is named for leaf ids and this command sends leaf ids.)
//   - the answer: `K.current.get(n).then(function(e){var t=e.data;if(t.length&&…){var i=t.map(function(e){return{label:[e.first_cname,e.second_cname,e.third_cname,e.fourth_cname]
//     .filter(Boolean).join("/"),value:[e.first_cid,e.second_cid,e.third_cid,e.fourth_cid].filter(Boolean).join(",")}}).find(…)` (@4094 - @4344): `data` is a LIST of rows
//     carrying `first_cid … fourth_cid` and `first_cname … fourth_cname`; the page finds its category by the joined ids of a row's path.
// A row is one category: the ids of its path, first level down (a shallower category has fewer levels: the missing ids are falsy), and the names. Its leaf is the last id. A requested
// id the answer has no row for is `notFound` (not an error: the platform decides what it names); a row for a category that was NOT requested is SCHEMA_MISMATCH (the answer is not for
// this request). Not verified: the request and the answer on the wire (in particular that a non-leaf id answers with no row or with its own shorter path); the HTTP form.

import { readJson, rowsField, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { categoryPath } from './create-category-search.mjs';
import { QUERY_DEFAULTS } from './create-schema.mjs';
import { singleOption } from './create-spec.mjs';

export const MAX_IDS = 20;

// `--leaf-id` takes ONE value (a comma-separated list of ids): a list for the parser, so that a repeat is refused instead of silently keeping the last.
export const options = { 'leaf-id': { type: 'list' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg category-detail — the path and names of leaf categories, by id, as the category picker's label lookup asks (read only)

  --leaf-id <a,b,…>    the leaf category ids (digits, no leading zeros), at most ${MAX_IDS}
  --raw                keep every field the platform returned per row instead of the projected columns
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET /product/tproduct/getCategoryDetail?category_leaf_ids=<a,b,…>. Rows: leafId (the last id of the path), path (the ids from the first level down), names and fullName
("a/b/c"). requested / found / notFound say which of the ids the platform answered for: a notFound id is one the answer has no row for (the platform decides what it names; it is
not a claim that the category does not exist). A row for a category that was not asked for, or a row without an id path and a first-level name, is SCHEMA_MISMATCH. An empty list is the
platform's answer "none of these".
Availability: registered and previewable; the request and the answer's reading are built from the page's code (grade B) and verified offline against a fake platform; they have not
been seen on the wire, and this command has never run against the platform. Not verified: the request and the answer on the wire; the HTTP form.
`;

/** The request the picker makes for these ids: one parameter, comma-joined, then what the goods request class adds. */
export function categoryDetailRequest(site, leafIds) {
    return buildRequest({ site, path: '/product/tproduct/getCategoryDetail', query: { category_leaf_ids: leafIds.join(','), ...QUERY_DEFAULTS } });
}

/** The rows of one getCategoryDetail answer, projected, and checked against what was asked (see the header). */
export function categoryDetailRows(json, leafIds, what) {
    const list = rowsField(json, 'data', what);
    const asked = new Set(leafIds);
    const seen = new Set();
    const rows = list.map((row, i) => {
        const projected = categoryPath(row, what, i, 'cname');
        if (!asked.has(projected.leafId)) throw schemaMismatch(what, `row ${i} is the category ${projected.leafId}, which was not asked for`);
        if (seen.has(projected.leafId)) throw schemaMismatch(what, `the category ${projected.leafId} is in the answer twice`);
        seen.add(projected.leafId);
        return projected;
    });
    return { list, rows };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const ids = parseIdList(singleOption(opts['leaf-id'], 'leaf-id', 'several ids go in one comma-separated list'), { name: 'leaf-id', max: MAX_IDS });
    const what = `类目详情 ${ids.length > 3 ? `${ids.slice(0, 3).join(',')},…` : ids.join(',')}`;
    const t = await makeTransport(site, opts, ctx);
    try {
        const json = await readJson(t, site, categoryDetailRequest(site, ids), { what });
        const { list, rows } = categoryDetailRows(json, ids, what);
        const found = new Set(rows.map((r) => r.leafId));
        return {
            result: {
                site: site.id, command: 'category-detail', requested: ids.length, found: found.size, notFound: ids.filter((id) => !found.has(id)),
                rows: opts.raw ? list : rows,
            },
        };
    } finally {
        t.close();
    }
}
