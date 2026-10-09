// `fxg can-create-good`: whether the platform lets this shop create a product now — the check the 商品发布 page makes when it opens.
// MODULE-MAP FX-03 (商品维护: 创建). Read only.
//
// EVIDENCE GRADE B; nothing of it has been captured on the wire (evidence request E1). What the page's code shows (ffa-goods, 2026-09-29):
//   - the request (50445.5912e03a.js module 89536, raw offset 41890): `(0,a.J)("/product/tproduct/canCreateGood", n)` with
//     n = { …the page URL's query parameters, is_create } and `is_create: t.product_id || t.copyid ? 0 : 1`; `a.J` is the goods request class's
//     GET (main.72e835e5.js module 28974), which adds appid and _bid (content, sent here) and the page SDK's __token / _lid. The 商品管理 list opens
//     a copy as /ffa/g/create?copyid=<id>…&entrance=copy (65890.aec4cd17.js raw offset 25572), so a copy asks with copyid, entrance=copy, is_create=0
//     and a fresh create with is_create=1 alone.
//   - the reading (50445 raw offset 49401, the page's "新建商品_后端校验" notice): the notice is shown — and creating is blocked — when
//     `data?.data?.can_create === 0`, with `data?.data?.limit_reason?.limit_title / limit_text / button_text / url_path / cancel_button_text` as its
//     words. Only the value 0 blocks. WHERE `can_create` sits in the answer: the goods request class resolves a call with the WHOLE body (`processResponse`,
//     main.72e835e5.js `w` raw offset 366691 and `processResponse` at 369803: `if ("0" === n.toString()) return [2, t]`), and the modal's scope is `contextStore: { data: n?.data }` — so the page's expression
//     `data?.data?.can_create` reads body.data.data.can_create, ONE LEVEL DEEPER than this command first assumed (body.data.can_create). Nothing shows which the platform really
//     sends, so BOTH are accepted, `data.data` first (where the page reads it), and the result says which one it found (`foundAt`); when both are present and disagree, or
//     neither is, the answer is SCHEMA_MISMATCH and names the members it has, so the first real read settles the question. Anything else is refused, never guessed.
// Units and codes: `canCreate` is the platform's own number (only 0 is known to mean "not allowed"; what other values mean is not known);
// `allowed` says exactly what the page does with it (blocked only when it is 0). Not verified: the request and the answer on the wire; the HTTP form.

import { readJson, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { checkId } from './create-spec.mjs';
import { QUERY_DEFAULTS, isPlainObject } from './create-schema.mjs';

export const options = { 'copy-id': { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, raw: { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg can-create-good — whether the platform lets this shop create a product now (read only)

  --copy-id <id>       ask as the page does for a copy of that product (default: a fresh create)
  --raw                the platform's whole answer, untouched
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET /product/tproduct/canCreateGood, the check the 商品发布 page makes when it opens (is_create 1 for a fresh create, copyid and
is_create 0 for a copy). canCreate is the platform's own number; the page blocks creating only when it is 0 (\`allowed\` says so), and then shows
the platform's own words (limit: title, text, button, path, cancel text). The page's own expression reads can_create one level deeper than the answer's data
(data.data.can_create); both places are accepted and \`foundAt\` says which was found. Not verified: the request and the answer on the wire (an answer with a
whole-number can_create in neither place is SCHEMA_MISMATCH, naming the members it has); what values other than 0 mean; the HTTP form.
Availability: registered and previewable; the request and the answer's reading are built from the page's code (grade B), verified offline against a fake platform, and have not
been seen on the wire; this command has never run against the platform, and its HTTP form is unverified.
`;

/** The request the page makes: its URL's parameters (a copy's copyid and entrance), is_create, then what the goods request class adds. */
export function canCreateRequest(site, copyId = null) {
    const query = copyId === null ? { is_create: '1' } : { copyid: copyId, entrance: 'copy', is_create: '0' };
    return buildRequest({ site, path: '/product/tproduct/canCreateGood', query: { ...query, ...QUERY_DEFAULTS } });
}

const LIMIT_FIELDS = { limit_title: 'title', limit_text: 'text', button_text: 'buttonText', url_path: 'urlPath', cancel_button_text: 'cancelText' };

const keysOf = (o) => Object.keys(o).slice(0, 12).join(', ') || '(none)';

/**
 * The verdict of one answer, checked against what the page reads (see the header): `can_create` is looked for one level deeper than `data` first (where the page's expression
 * reads it), then in `data`; `limit_reason` is read from the same place. `foundAt` says where.
 * @returns {{ canCreate: number, allowed: boolean, limit: object|null, foundAt: 'data.data'|'data' }}
 */
export function readVerdict(json, what) {
    const data = json?.data;
    if (!isPlainObject(data)) throw schemaMismatch(what, '"data" is not an object');
    const deeper = isPlainObject(data.data) ? data.data : null;
    const own = (holder) => (holder !== null && Object.hasOwn(holder, 'can_create') ? holder.can_create : undefined);
    const nested = own(deeper);
    const flat = own(data);
    if (nested !== undefined && flat !== undefined && JSON.stringify(nested) !== JSON.stringify(flat)) {
        throw schemaMismatch(what, `"data.data.can_create" (${JSON.stringify(nested)}) and "data.can_create" (${JSON.stringify(flat)}) disagree`);
    }
    const foundAt = nested !== undefined ? 'data.data' : (flat !== undefined ? 'data' : null);
    const holder = foundAt === 'data.data' ? deeper : data;
    const n = foundAt === null ? undefined : own(holder);
    if (typeof n !== 'number' || !Number.isInteger(n)) {
        throw schemaMismatch(what, foundAt === null
            ? `"data.can_create" is missing, not a whole number (nor is "data.data.can_create", where the page's own expression reads it; data has: ${keysOf(data)}${deeper !== null ? `; data.data has: ${keysOf(deeper)}` : ''})`
            : `"${foundAt}.can_create" is ${JSON.stringify(n)}, not a whole number`);
    }
    let limit = null;
    if (holder.limit_reason !== undefined && holder.limit_reason !== null) {
        if (!isPlainObject(holder.limit_reason)) throw schemaMismatch(what, `"${foundAt}.limit_reason" is not an object`);
        limit = {};
        for (const [field, name] of Object.entries(LIMIT_FIELDS)) {
            const v = holder.limit_reason[field];
            if (v !== undefined && v !== null && typeof v !== 'string') throw schemaMismatch(what, `"${foundAt}.limit_reason.${field}" is not text`);
            limit[name] = v ?? null;
        }
    }
    return { canCreate: n, allowed: n !== 0, limit, foundAt };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const copyId = opts['copy-id'] === undefined ? null : checkId(opts['copy-id'], '--copy-id');
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = copyId === null ? '能否新建商品' : `能否复制商品 ${copyId}`;
        const json = await readJson(t, site, canCreateRequest(site, copyId), { what });
        if (opts.raw) return { result: { site: site.id, command: 'can-create-good', mode: copyId === null ? 'new' : 'copy', answer: json } };
        return { result: { site: site.id, command: 'can-create-good', mode: copyId === null ? 'new' : 'copy', ...(copyId === null ? {} : { copyId }), ...readVerdict(json, what) } };
    } finally {
        t.close();
    }
}
