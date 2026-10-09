// `fxg freight-templates`: the shop's freight (运费) templates, as the 商品管理 page loads them.
//
// Same request the 商品管理 page (/ffa/g/list) sends (captured 2026-09-28, once): GET /freight/template/getFreightTemplateList
// with _a=1, appid=1 and _bid=ffa_goods (the page SDK adds __token, _lid, verifyFp, fp and a_bogus). `_a` is a query key
// the page's own code sends with the constant 1; what it means is unknown, and it is copied. No paging parameter exists
// and the platform answered every template in one go.
//
// Answer contract (seen 2026-09-28): { errno, st, msg, code, data: { count, list: [template…] }, page, total, size }.
// data.count is the number of templates (equal to the list's length); the top-level page, total and size are 0 in this
// answer and are NOT the count — this endpoint's count is data.count. A template is { id, template_name, calculate_type,
// transfer_type, rule_type, first_num, first_num_price, add_num, add_num_price, fixed_amount, area, product_province,
// product_province_name, product_city, product_city_name, update_time, shop_id, toutiao_id }, every key present on every
// row. The captured list held two rows: one with an update_time, a province and a city, and one that looks built into the
// platform rather than made by the shop (id 0, shop_id 0, toutiao_id 0, everything else zero or empty, update_time ''):
// id 0 is a real id, not a missing one.
//
// shop_id and toutiao_id are the shop's own account ids: they are NOT projected (they stay in --raw).
//
// Codes, none established. calculate_type, transfer_type and rule_type are the platform's codes; one value of each was
// seen (2, 1 and 0 on both rows), so nothing can be told apart and no name is given. first_num, first_num_price, add_num,
// add_num_price and fixed_amount were 0 on both rows, so neither their meaning nor the unit of the prices (分?) is
// established: they are passed on as the platform's numbers. product_province / product_city look like administrative
// division codes and area, the *_name fields and update_time are the platform's own text ('' when unset, then null here);
// update_time is not converted (its time zone is not established). Not seen: a template with a non-zero price or a
// different code, and an empty list.
//
// Descriptive fields (everything projected besides id and name) follow one rule. A field the platform did not send — the
// key absent, null, or '' — is null here (unknown, never 0). A field it sent in the type the capture shows (a whole number for
// the codes, prices, counts and province / city codes; text for the rest) is passed on. A field it sent in ANY other type — a
// price with a fraction or as a digit string, above all, the very shape a non-zero price of an unverified unit may take — is
// SCHEMA_MISMATCH naming the template and the field, never a null: a value the platform did send is not thrown away. The check
// is part of the projection, so --raw (the platform's rows as they are) hands such a row on and the default projection refuses
// it. Rows beyond --limit are not projected and so not checked.

import { positiveInt } from '../../args.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { readJson, readList, rowsField, objectField, totalField, LIST_OPTIONS } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

// The list options are the shared ones, but the request has no paging parameter: --page-size and --max-pages are refused
// with a reason (see run) instead of being accepted and ignored.
export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg freight-templates — the shop's freight (运费) templates (read only)

  --limit <n>          stop after this many rows
  --raw                keep every field the platform returned per row (including the shop's ids) instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, no paging: the platform answers every template; total is its own count (data.count) and complete is true
when every row was read. Rows: templateId (0 was seen, on a row that looks built in: it is a real id), name, calculateType,
transferType, ruleType, firstNum, firstNumPrice, addNum, addNumPrice, fixedAmount, area, province and city ({ code, name }),
updateTime (the platform's text, null when empty). The three type codes and the numbers are the platform's own; their
meaning and the unit of the prices are not established. A field the platform did not send is null; one it sent in another
type than the capture shows (a whole number for the codes, prices and counts, text for the rest) is SCHEMA_MISMATCH, never
a null — a price with a fraction or as a string is not turned into "unknown" — and --raw hands on the rows as the platform
sent them. The shop's ids in the rows are not projected. An empty list was never seen; it is passed on as the platform's
answer (total 0, complete true) without saying what it would mean. Not verified over --transport http.
`;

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

/**
 * One descriptive field of a template: null when the platform did not send it (absent, null or ''), the value when it has the
 * type the capture shows ('int' a whole number, 'text' a string), SCHEMA_MISMATCH for anything else (see the header).
 */
function field(t, key, type, what) {
    const v = t[key];
    if (v === undefined || v === null || v === '') return null;
    if (type === 'int' ? Number.isSafeInteger(v) : typeof v === 'string') return v;
    throw mismatch(what, `template ${t.id} has "${key}" ${describeValue(v)}, not ${type === 'int' ? 'a whole number' : 'text'}`, { projection: true });
}

/** The rows and total (data.count) of one getFreightTemplateList answer, checked against the contract above. Exported for tests. */
export function templatePage(json, what = '运费模板') {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'list', what, { id: 'id' });
    list.forEach((row, i) => {
        if (typeof row.id !== 'string' && !Number.isSafeInteger(row.id)) {
            throw mismatch(what, `row ${i} of "list" has an id that is not a whole number (a number beyond 2^53 loses digits when parsed)`);
        }
        if (typeof row.template_name !== 'string') throw mismatch(what, `row ${i} of "list" has no template_name text`);
    });
    return { list, total: totalField(data, 'count', what) };
}

/** One template as projected. A descriptive field of another type than the capture shows is SCHEMA_MISMATCH (see the header). */
export function templateRow(t, what = '运费模板') {
    return {
        templateId: t.id,
        name: t.template_name,
        calculateType: field(t, 'calculate_type', 'int', what),
        transferType: field(t, 'transfer_type', 'int', what),
        ruleType: field(t, 'rule_type', 'int', what),
        firstNum: field(t, 'first_num', 'int', what),
        firstNumPrice: field(t, 'first_num_price', 'int', what),
        addNum: field(t, 'add_num', 'int', what),
        addNumPrice: field(t, 'add_num_price', 'int', what),
        fixedAmount: field(t, 'fixed_amount', 'int', what),
        area: field(t, 'area', 'text', what),
        province: { code: field(t, 'product_province', 'int', what), name: field(t, 'product_province_name', 'text', what) },
        city: { code: field(t, 'product_city', 'int', what), name: field(t, 'product_city_name', 'text', what) },
        updateTime: field(t, 'update_time', 'text', what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    for (const name of ['page-size', 'max-pages']) {
        if (opts[name] !== undefined) throw usageError(`--${name} does not apply: the request has no paging parameter and the platform answers every template at once`);
    }
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const what = '运费模板';
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '抖店运费模板', pageSize: Number.MAX_SAFE_INTEGER, limit, maxPages: 1, firstPage: 0,
            readPage: async () => {
                const request = buildRequest({ site, path: '/freight/template/getFreightTemplateList', query: { _a: '1', appid: '1', _bid: 'ffa_goods' } });
                return templatePage(await readJson(t, site, request, { what }), what);
            },
            rowKey: (row) => row.id,
            // The row alone: Array.map would otherwise hand its index to templateRow as `what`.
            project: opts.raw ? null : (row) => templateRow(row, what),
        });
        return { result: { site: site.id, command: 'freight-templates', ...list } };
    } finally {
        t.close();
    }
}
