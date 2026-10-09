// Pieces the custom stock alarm rule commands share (`stock-alarms`, `stock-alarm-set`, `stock-alarm-delete`). A helper, not a command: no options / help /
// run, so it is never registered. MODULE-MAP FX-04 (库存预警: 自定义预警规则).
//
// What a custom alarm rule is. The 库存管理 page's 「自定义预警」 lets the shop attach alarm rules to specific products or SKUs (ffa-order,
// async/stock-manage-entry.95a48ad1.js, 2026-09-29; every offset below is a raw character offset into that file):
//   - the rules list (raw offsets 78883-79569): a table with `rowKey:"custom_alarm_id", startPage:0, pageSize:10, apiConfig:"/stock/alarm/custom_setting_list"` — no
//     apiMethod, so a GET (raw offset 200565 shows the explicit `apiMethod:"POST"` the stock list itself needs; the fetcher of module 47033 in main.e778811b.js defaults the method to
//     "GET") — whose search form (raw offsets 26918-27312, `eN=[ev,eS,ew,ek]`) has the fields product_name (text), product_id_list (text: 「输入商品ID，多个用逗号隔开」), sku_id_list
//     (text: 「输入SKUID，多个用逗号隔开」) and a type select whose choice `formatRequest` (raw offset 79134, function `eV` at raw offset 29189) turns into custom_alarm_type +
//     custom_subject_type; the page size options are 10 and 20 (`pageSizeOptions:["10","20"]`, raw offset 79569). A search with only ids typed is
//     `{ page, pageSize, product_id_list | sku_id_list }`: that is the request read here;
//   - a rule row (raw offset 76906, columns `tq`): custom_alarm_id (the row key), product_info { pic, product_id, product_name, product_status }, sku_info { sku_id, sku_desc }
//     (a product-level rule has no sku_info.sku_id: the column shows "-"), alarm_setting: [{ alarm_type, alarm_threshold }] (one entry per alarm type). product_status: 0 售卖中, 1 已下架,
//     2 / -2 已删除, -1 审核驳回 (raw offsets 77746-77900);
//   - the alarm types (raw offsets 76353 `tU` and 29189 `eV`): alarm_type 1 = 库存低于 N 时提醒 (stock below N), 2 = 售罄预警 (sold out; no threshold), 3 = 缺货率高于 N% 时提醒
//     (shortage rate above N %); custom_subject_type 1 = product, 2 = SKU (the type select: 商品库存预警 = type 1 / subject 1, SKU库存预警 = 1 / 2, SKU售罄预警 = 2 / 2,
//     商品缺货率预警 = 3 / 1);
//   - the rule form (raw offsets 70754-75300: `tB` the type options, `tH` at 70851, `tV` at 72042, `tJ` at 72718): for a PRODUCT the entries may be type 1 (`precision:0, max:999999, min:1`, stringMode) and type 3 (`precision:2,
//     min:.01, max:100`, stringMode), at most 2 entries, one per type; for a SKU only type 1, one entry (`o.children.length<("sku"===t?1:2)`, `3!==t.value||"sku"!==r`); the
//     threshold value is TEXT (stringMode). Type 2 is not offered by the form.
// The answer envelope of the rules list is the one the same table component reads for every list of that app ({ data: [rows], total }, as the captured POST /stock/manage/list
// answers); it is checked strictly, and a changed answer is SCHEMA_MISMATCH. Nothing here has been captured on the wire (evidence request R6 in the handoff).

import { DyError } from '../../errors.mjs';
import { readList, readJson, rowsField, schemaMismatch, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';

export const ALARM_PATH = '/stock/alarm/custom_setting_list';
/** The page's own page sizes are 10 and 20. */
export const ALARM_PAGE_SIZE = 20;
/** Pages one lookup may read before it gives up (a lookup by ids that matches more rules than this is refused, not cut). */
export const LOOKUP_MAX_PAGES = 10;
/**
 * The ffa-order request class's common query (the captured POST /stock/manage/list of the same app carries exactly these, and so do its captured GETs, like /stock/increase/exclude:
 * the page's SWR fetches — `eZ.Ay`, module 99734 of main.e778811b.js — call the same `get` of module 47033 that every other read of the app uses).
 */
export const ORDER_QUERY = { appid: '1', _bid: 'ffa_order', aid: '4272' };

/** alarm_type -> the name this tool shows (an unknown code has no name and stays its number). */
export const KIND_OF_TYPE = Object.freeze({ 1: 'stock', 2: 'sold-out', 3: 'shortage-rate' });

const DIGITS = /^[1-9]\d{0,31}$/;
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** A decimal as canonical text: no leading zeros, no trailing zeros after the point, no point without decimals. null when it is not a plain non-negative decimal. */
export function canonDecimal(v) {
    let text;
    if (typeof v === 'number') {
        text = String(v); // NaN, Infinity, an exponent form and a negative number do not read as a plain decimal below
    } else if (typeof v === 'string') {
        text = v;
    } else {
        return null;
    }
    const m = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(text);
    if (m === null) return null;
    const decimals = (m[2] ?? '').replace(/0+$/, '');
    return decimals === '' ? m[1] : `${m[1]}.${decimals}`;
}

/** A threshold for alarm type 1 or 3 as the page's number field takes it (type 1: a whole number 1 to 999999; type 3: 0.01 to 100, at most two decimals); canonical text, or null. */
export function thresholdText(type, text) {
    if (typeof text !== 'string') return null;
    if (type === 1) return /^[1-9]\d{0,5}$/.test(text) ? text : null;
    const m = /^(0|[1-9]\d{0,2})(?:\.(\d{1,2}))?$/.exec(text);
    if (m === null) return null;
    const value = Number(text);
    return value >= 0.01 && value <= 100 ? canonDecimal(text) : null;
}

/** How many alarm entries the page's own rule form takes: two for a product (one per type: 1 and 3), one for a SKU (`o.children.length<("sku"===t?1:2)`, raw offset 74141 of stock-manage-entry.95a48ad1.js). */
export const MAX_ENTRIES = Object.freeze({ product: 2, sku: 1 });

/**
 * What keeps `fxg stock-alarm-set` from writing a rule like `row` again (the reasons, [] when it can): that command writes one alarm type per run, and only the types and
 * thresholds the page's form offers — stock (type 1) for a product or a SKU, shortage rate (type 3) for a product; a SKU rule holds one entry.
 */
export function recreationProblems(row) {
    const sku = row.skuId !== null;
    const problems = [];
    for (const r of row.rules) {
        if (r.type === 1) {
            if (thresholdText(1, r.threshold) === null) problems.push(`stock<${r.threshold ?? '?'} (a threshold the page's form does not take: a whole number from 1 to 999999)`);
        } else if (r.type === 3) {
            if (sku) problems.push('shortage-rate on a SKU (the page offers it for products only)');
            else if (thresholdText(3, r.threshold) === null) problems.push(`shortage-rate>${r.threshold ?? '?'}% (a threshold the page's form does not take: 0.01 to 100, at most two decimals)`);
        } else if (r.type === 2) {
            problems.push('sold-out (alarm type 2: the page\'s rule form does not offer it, so `fxg stock-alarm-set` cannot write it)');
        } else {
            problems.push(`alarm type ${r.type} (not one this tool knows how to write)`);
        }
    }
    if (sku && row.rules.length > 1) problems.push('more than one alarm type on a SKU (the page\'s form takes one entry for a SKU)');
    return problems;
}

/**
 * The alarm_setting list a request carries for one target: the rule's entries exactly as the platform listed them — the page's own 「编辑」 dialog starts its form from the row's whole
 * alarm_setting and submits the whole list — with the requested type's entry replaced in place, or appended at the end when the rule has none (the page's 「添加」 pushes at the end).
 * A target with no rule gets just the requested entry. Under a platform that merges by alarm type and under one that replaces the rule's whole list alike, this changes ONE type.
 */
export function settingsFor(row, type, threshold) {
    const entry = { alarm_type: type, alarm_threshold: threshold };
    if (row === null) return [entry];
    let replaced = false;
    const list = row.settings.map((s) => {
        if (s.alarm_type !== type) return s;
        replaced = true;
        return { ...s, alarm_threshold: threshold };
    });
    if (!replaced) list.push(entry);
    return list;
}

/** The rules list request: page counted from 0; the ids typed into the page's search form (comma-joined text), or the product name. */
export function alarmListRequest(site, { page, pageSize, productIds, skuIds, productName }) {
    const query = { page: String(page), pageSize: String(pageSize) };
    if (productName !== undefined) query.product_name = productName;
    if (productIds !== undefined) query.product_id_list = productIds.join(',');
    if (skuIds !== undefined) query.sku_id_list = skuIds.join(',');
    return buildRequest({ site, path: ALARM_PATH, query: { ...query, ...ORDER_QUERY } });
}

function idText(v, label, what) {
    if (typeof v === 'string' && DIGITS.test(v)) return v;
    if (Number.isSafeInteger(v) && v > 0) return String(v);
    throw schemaMismatch(what, `${label} is ${kindOf(v)}${typeof v === 'number' || typeof v === 'string' ? ' (not a usable id)' : ''}, not a digit string or a whole number JavaScript reads exactly`);
}

/** One rule row of the answer, checked (see the header). `alarmIdRaw` / `skuIdRaw` are what the platform sent (the page sends them back as they are). */
export function parseAlarmRow(row, what, where) {
    const alarmId = idText(row.custom_alarm_id, `${where}: custom_alarm_id`, what);
    const info = row.product_info;
    if (info === null || typeof info !== 'object' || Array.isArray(info)) throw schemaMismatch(what, `${where}: "product_info" is ${kindOf(info)}, not an object`);
    if (typeof info.product_id !== 'string' || !DIGITS.test(info.product_id)) throw schemaMismatch(what, `${where}: product_info.product_id is ${kindOf(info.product_id)}, not a digit string`);
    if (info.product_name !== undefined && info.product_name !== null && typeof info.product_name !== 'string') throw schemaMismatch(what, `${where}: product_info.product_name is ${kindOf(info.product_name)}, not text`);
    if (info.product_status !== undefined && info.product_status !== null && !Number.isSafeInteger(info.product_status)) throw schemaMismatch(what, `${where}: product_info.product_status is ${kindOf(info.product_status)}, not a whole number`);
    let skuId = null;
    let skuIdRaw = null;
    let skuDesc = null;
    const sku = row.sku_info;
    if (sku !== undefined && sku !== null) {
        if (typeof sku !== 'object' || Array.isArray(sku)) throw schemaMismatch(what, `${where}: "sku_info" is ${kindOf(sku)}, not an object`);
        // the page: `n && n.sku_id ? (a SKU row) : "-"` — a falsy sku_id is a product-level rule
        if (sku.sku_id !== undefined && sku.sku_id !== null && sku.sku_id !== '' && sku.sku_id !== 0) {
            skuId = idText(sku.sku_id, `${where}: sku_info.sku_id`, what);
            skuIdRaw = sku.sku_id;
        }
        if (sku.sku_desc !== undefined && sku.sku_desc !== null && typeof sku.sku_desc !== 'string') throw schemaMismatch(what, `${where}: sku_info.sku_desc is ${kindOf(sku.sku_desc)}, not text`);
        skuDesc = sku.sku_desc ?? null;
    }
    if (!Array.isArray(row.alarm_setting)) throw schemaMismatch(what, `${where}: "alarm_setting" is ${kindOf(row.alarm_setting)}, not a list`);
    const seen = new Set();
    const rules = row.alarm_setting.map((s, i) => {
        if (s === null || typeof s !== 'object' || Array.isArray(s)) throw schemaMismatch(what, `${where}: alarm_setting[${i}] is ${kindOf(s)}, not an object`);
        if (!Number.isSafeInteger(s.alarm_type)) throw schemaMismatch(what, `${where}: alarm_setting[${i}].alarm_type is ${kindOf(s.alarm_type)}, not a whole number`);
        if (seen.has(s.alarm_type)) throw schemaMismatch(what, `${where}: alarm type ${s.alarm_type} appears twice in one rule`);
        seen.add(s.alarm_type);
        const t = s.alarm_threshold;
        let threshold = null;
        if (t !== undefined && t !== null && t !== '') {
            threshold = canonDecimal(t);
            if (threshold === null) throw schemaMismatch(what, `${where}: alarm_setting[${i}].alarm_threshold is ${kindOf(t)}, not a plain non-negative number`);
        }
        return { type: s.alarm_type, kind: Object.hasOwn(KIND_OF_TYPE, s.alarm_type) ? KIND_OF_TYPE[s.alarm_type] : null, threshold };
    });
    return {
        alarmId, alarmIdRaw: row.custom_alarm_id, productId: info.product_id, productName: info.product_name ?? null, productStatus: info.product_status ?? null,
        // `settings` are the rule's entries exactly as the platform sent them (a request that changes one alarm type sends the OTHER entries back as they are: stock-alarm-set.mjs)
        skuId, skuIdRaw, skuDesc, rules, settings: row.alarm_setting, row,
    };
}

/** The rows and total of one answer of the rules list, checked against the contract in the header. */
export function alarmPage(json, what = '自定义库存预警规则') {
    const list = rowsField(json, 'data', what, { id: 'custom_alarm_id' });
    const total = totalField(json, 'total', what);
    return { list: list.map((row, i) => parseAlarmRow(row, what, `row ${i} of "data"`)), total };
}

/**
 * Every rule that matches the ids typed into the page's search form, all pages: `{ rows, total }`. A lookup that does not fit `maxPages` pages is refused
 * (SCHEMA_MISMATCH): a write plan built on half a list would call a rule missing that exists.
 */
export async function readAlarmRules(t, site, filter, { what = '自定义库存预警规则', maxPages = LOOKUP_MAX_PAGES } = {}) {
    const res = await readList({
        name: what, pageSize: ALARM_PAGE_SIZE, limit: null, maxPages, firstPage: 0, rowKey: (r) => r.alarmId,
        readPage: async (page, pageSize) => alarmPage(await readJson(t, site, alarmListRequest(site, { page, pageSize, ...filter }), { what: `${what} page ${page}` }), `${what} page ${page}`),
    });
    if (!res.complete) {
        throw schemaMismatch(what, `the rules for these ids do not fit ${maxPages} pages of ${ALARM_PAGE_SIZE} (or the list shifted while it was read): narrow the ids`);
    }
    return { rows: res.rows, total: res.total };
}

/**
 * Holds what a list command returns against the parts of its filter whose meaning is EXACT (ids, enumerations). A filter is the platform's to honour and none of them has been seen working on the wire: a
 * platform that ignored or renamed one would answer the WHOLE list while the result echoes the filter, and every row would read as a match. Never a fuzzy filter (a product name), a time window, or
 * anything the page's own words leave open: those stay the platform's and are not re-checked (the help says so). `checks` is [{ name, ok(row) }], `name` how the filter is called in the report (the option as the caller typed it, `--product-id`).
 * `check(row, id)` is called once for each row the command returns (`id` names it in the report); `report()` is null when every row belongs to the filter, else what did not.
 */
export function filterAudit(checks) {
    const missed = [];
    let of = 0;
    return {
        check(row, id) {
            of += 1;
            const by = checks.filter((c) => !c.ok(row)).map((c) => c.name);
            if (by.length > 0) missed.push({ id, by });
        },
        report() {
            if (missed.length === 0) return null;
            const byFilter = {};
            for (const m of missed) for (const name of m.by) byFilter[name] = (byFilter[name] ?? 0) + 1;
            return { count: missed.length, of, byFilter, ids: missed.slice(0, 10).map((m) => m.id) };
        },
    };
}

/**
 * The result of a list command after its filter audit (see filterAudit): unchanged when every returned row belongs to the filter; else the rows are KEPT (they are what the platform answered), the
 * read is not called complete, `unmatchedRows` says how many and which did not belong, and a note says so on stderr.
 */
export function withFilterAudit(list, audit, ctx) {
    const report = audit.report();
    if (report === null) return list;
    ctx.note?.(`note: ${report.count} of the ${report.of} returned row(s) do not belong to the filter that was asked for (${Object.keys(report.byFilter).join(', ')}): the platform may not have `
        + 'honoured it. The rows are kept as the platform sent them; unmatchedRows names the ones that do not belong, and the read is not called complete.');
    return { ...list, complete: false, unmatchedRows: report };
}

/** A rule's alarm settings as one compact text (types in order): "stock<100,shortage-rate>5.5%"; "sold-out" has no number; an unknown type is "type9=…". '' for none. */
export function rulesText(rules) {
    return [...rules].sort((a, b) => a.type - b.type).map((r) => {
        if (r.type === 1) return `stock<${r.threshold ?? '?'}`;
        if (r.type === 2) return 'sold-out';
        if (r.type === 3) return `shortage-rate>${r.threshold ?? '?'}%`;
        return `type${r.type}=${r.threshold ?? ''}`;
    }).join(',');
}

/** The product-level rule row of a product among `rows` (none: null); more than one is a contradiction. */
export function productRule(rows, productId) {
    const mine = rows.filter((r) => r.productId === productId && r.skuId === null);
    if (mine.length > 1) throw new DyError('SCHEMA_MISMATCH', `the answer lists ${mine.length} product-level alarm rules for product ${productId}`, { hint: 'Nothing was concluded from this answer.' });
    return mine[0] ?? null;
}

/** The SKU-level rule row of a SKU among `rows` (none: null). */
export function skuRule(rows, skuId) {
    const mine = rows.filter((r) => r.skuId === skuId);
    if (mine.length > 1) throw new DyError('SCHEMA_MISMATCH', `the answer lists ${mine.length} alarm rules for SKU ${skuId}`, { hint: 'Nothing was concluded from this answer.' });
    return mine[0] ?? null;
}
