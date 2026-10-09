// `qianchuan industry-tags`: the 行业类目 (shopping category) tags the 千川 data pages offer for audience analysis — a taxonomy (QC-13).
//
// Same request the 数据概览 page (/dataV2/overview, captured 2026-09-28, sent four times) makes: GET
// /ad/api/data/v1/dmp/industry_category with type=shopping_category (the only type seen) and aavid. Unlike most 千川 reads the page sent no
// gfversion and no signature parameters on it (only the app headers), and this command sends only what the page did.
//
// Answer contract (seen 2026-09-28, four identical answers of 176 rows): { data: { status: <int>, msg: <text>, tag_infos: [row…] } } —
// there is NO code at the top level: the gateway keeps its status and message inside `data`, so readJson judges the answer with
// `nested: 'data'` (data.status / data.msg are the business code and message). Every one of the 176 rows carried, and so every row
// must carry (a row without them, or of another type, is SCHEMA_MISMATCH):
//   tag_id       a string of digits (10 of them in the capture), unique within the answer;
//   tag_info     a string that is itself JSON: an object { industry: text, first_category: text (absent on 20 of the 176 rows), type: text }
//                — NOT a plain label: an earlier draft of this command called it "a text with a hierarchy separator"; what was seen is
//                this JSON, whose first_category holds a "/"-separated path on most rows;
//   pack_params  a string that is itself JSON: { audience_type, shopping_category, type_name }, all text. audience_type had two values in the
//                capture ("core", "potential"); shopping_category equalled tag_id on none of the rows, so it is another identifier.
// The list is the whole taxonomy in one answer: no paging parameter, no total; whether it is capped is unknown, so total and complete are
// null. Units and enumerations: none; the platform's labels are passed through and not translated.
//
// Not seen: an empty answer, another type, an error answer of this gateway (its failure shape is unknown; a top-level code wins if one is sent),
// whether the list depends on the account (the capture came from one). The HTTP form has not been sampled.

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

export const help = `dy qianchuan industry-tags — the 行业类目 (shopping category) tag taxonomy of the 千川 data pages (read only)

  --limit <n>          keep only the first n tags
  --raw                keep every field the platform returned instead of the projected columns
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, as the 数据概览 page sends it (type shopping_category, the only type seen; the account id only, no gfversion). The answer
is the whole taxonomy at once: no paging, no total, so total and complete are null (complete is false when --limit cut it). Rows: tagId,
tagInfo (industry, firstCategory — null when the row has none —, type: the platform's labels, parsed from the JSON text tag_info is) and
params (pack_params parsed: audienceType, shoppingCategory, typeName). A taxonomy has no units. Whether the list depends on the account
is unverified, and so is the shape of this gateway's failure answers: it keeps its status inside data, so the business status shown on
failure is data.status. The HTTP form has not been sampled.
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A string that holds a JSON object, parsed; anything else is SCHEMA_MISMATCH naming the row and field (never the value). */
function jsonObjectOf(text, row, field, what) {
    let parsed;
    try { parsed = typeof text === 'string' ? JSON.parse(text) : undefined; } catch { parsed = undefined; }
    if (!isObject(parsed)) throw mismatch(what, `row ${row}: "${field}" is not a string holding a JSON object`);
    return parsed;
}

const requiredText = (obj, key, row, field, what) => {
    if (typeof obj[key] !== 'string' || obj[key] === '') throw mismatch(what, `row ${row}: ${field}.${key} is missing or not text`);
    return obj[key];
};

/** One tag row, checked against the contract above and projected. `i` is the row's place in the answer (for messages only). */
export function tagRow(r, i, what) {
    if (typeof r.tag_id !== 'string' || !/^\d+$/.test(r.tag_id)) throw mismatch(what, `row ${i}: "tag_id" is not a string of digits`);
    const info = jsonObjectOf(r.tag_info, i, 'tag_info', what);
    const pack = jsonObjectOf(r.pack_params, i, 'pack_params', what);
    if (info.first_category !== undefined && typeof info.first_category !== 'string') throw mismatch(what, `row ${i}: tag_info.first_category is not text`);
    return {
        tagId: r.tag_id,
        tagInfo: { industry: requiredText(info, 'industry', i, 'tag_info', what), firstCategory: info.first_category ?? null, type: requiredText(info, 'type', i, 'tag_info', what) },
        params: {
            audienceType: requiredText(pack, 'audience_type', i, 'pack_params', what),
            shoppingCategory: requiredText(pack, 'shopping_category', i, 'pack_params', what),
            typeName: requiredText(pack, 'type_name', i, 'pack_params', what),
        },
    };
}

/** The answer's tags, checked against the contract above (every row's contract too, whether or not --raw is given). */
export function tagPage(json, what) {
    const tags = rowsField(objectField(json, 'data', what), 'tag_infos', what, { id: 'tag_id' });
    const seen = new Set();
    tags.forEach((r, i) => {
        tagRow(r, i, what);
        if (seen.has(r.tag_id)) throw mismatch(what, `row ${i}: tag_id appears twice in the answer`);
        seen.add(r.tag_id);
    });
    return tags;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The account option first, then the rest; nothing is made before every check has passed.
    checkAccountOption(opts);
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const t = await makeTransport(site, opts, ctx);
    try {
        const { aavid } = await qianchuanContext(t, opts);
        const what = '行业类目 industry_category';
        const request = buildRequest({ site, path: '/ad/api/data/v1/dmp/industry_category', query: { type: 'shopping_category', aavid } });
        const tags = tagPage(await readJson(t, site, request, { what, nested: 'data' }), what);
        const rows = limit ? tags.slice(0, limit) : tags;
        return {
            result: {
                site: site.id, command: 'industry-tags', type: 'shopping_category',
                total: null, returned: rows.length, complete: rows.length < tags.length ? false : null, pages: 1,
                rows: opts.raw ? rows : rows.map((r, i) => tagRow(r, i, what)),
            },
        };
    } finally {
        t.close();
    }
}
