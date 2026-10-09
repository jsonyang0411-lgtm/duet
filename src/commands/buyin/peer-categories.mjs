// `buyin peer-categories`: the 同行参考 page's category tree — the ids `peer-shops --main-cate / --first-cate` take — BY-08.
//
// Same request the page (/dashboard/servicehall/peer-reference, page "peer-reference") sends first, captured 2026-09-28:
// GET /square_pc_api/peer/commonMainCate?scene=0. 百应 signs it in the page; the HTTP form is not verified.
//
// Answer contract (seen live 2026-09-28, one answer): { st: 0, code: 0, msg: "", log_id, data: { main_cate: [{ id, label, value }…],
// first_cate: { "<main id>": [{ id, label, value }…], … }, shop_cate: [{ id, label, value }] } }. A missing or non-list main_cate /
// shop_cate, a missing or non-object first_cate, a main category without an id, or a first_cate entry that is not a list is
// SCHEMA_MISMATCH. An empty list is accepted (one main category had an empty sub-category list, and that is how the platform says
// "none").
//
// What the answer showed: every main category had a first_cate key (one with an empty list) and every key was a main id; ids are unique;
// shop_cate held the shop's own main category, with the same id and label as one of the main categories — the page takes its id as the
// first list's main_cate. `value` was not the id (0 in shop_cate, another number elsewhere) and its meaning is not established; the page
// itself uses id and label only. Labels are the platform's own text.

import { readJson, rowsField, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mismatch, num, str } from './authors-common.mjs';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin peer-categories — the 同行参考 category tree: main categories, their sub-categories, the shop's own (read only)

  --raw                return the platform's whole answer
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

mainCates: [{ id, label, subCates: [{ id, label }] }] — the ids are what peer-shops --main-cate and --first-cate take; shopCate is
the shop's own main category (the one peer-shops uses when --main-cate is not given), null when the platform lists none. An empty
subCates list means the platform lists no sub-category for it. The platform's own \`value\` field (not the id, meaning not
established) is only in --raw. The HTTP form was not verified.
`;

const entry = (e) => ({ id: num(e.id), label: str(e.label) });

/** The category tree of one answer, checked against the contract above. */
export function categoryTree(json, what = '同行店铺类目') {
    const data = objectField(json, 'data', what);
    const main = rowsField(data, 'main_cate', what, { id: 'id' });
    const firsts = objectField(data, 'first_cate', what);
    const shop = rowsField(data, 'shop_cate', what);
    for (const [key, list] of Object.entries(firsts)) {
        if (!Array.isArray(list)) throw mismatch(what, `first_cate["${key}"] is not a list`);
    }
    return {
        mainCates: main.map((m) => ({
            ...entry(m),
            subCates: Object.hasOwn(firsts, String(m.id)) ? firsts[String(m.id)].map((e) => (e && typeof e === 'object' ? entry(e) : { id: null, label: null })) : null,
        })),
        shopCate: shop.length > 0 && shop[0] && typeof shop[0] === 'object' ? entry(shop[0]) : null,
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({ site, path: '/square_pc_api/peer/commonMainCate', query: { scene: '0' } });
        const json = await readJson(t, site, request, { what: '同行店铺类目' });
        const tree = categoryTree(json);
        return { result: { site: site.id, command: 'peer-categories', ...(opts.raw ? { response: json } : tree) } };
    } finally {
        t.close();
    }
}
