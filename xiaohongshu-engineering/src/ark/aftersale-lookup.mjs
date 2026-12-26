// 售后 (fulfillmentaftersaleark), the two things the per-return reads of aftersale-negotiation and aftersale-arbitration share: WHICH returns to read (--id one or more, or --all;
// one list request finds them, because every per-return read of the page is answered with a server error or an ok-and-empty answer for an id the platform does not know —
// see aftersale-tracking), and the page's GRAY SWITCHES (POST after-sales/gray/config/get_by_scene_keys). Pure — no browser, no network. Read only.
//
// Requests as the page sends them (captured 2026-09-29 on /app-order/aftersale/list and /app-order/aftersale/detail, X-S-Common x3 fulfillmentaftersaleark):
//
//   GET  after-sales/returns/v3?page&number&keywords=<id>,<id>…&goods_source[]=1&goods_source[]=2&sort&order   → data {after_sales: [rows], total_count, …}   (the list, see aftersales.mjs)
//   POST after-sales/gray/config/get_by_scene_keys {scene_keys: [..]}                                          → data {success, code, configs: {<key>: 0|1, …}}
//
// What the platform does (read with the guarded probe, 2026-10-13): the gray answer carries the keys that were asked AND others (asked two, got five); a key it does not name is
// absent — the page's own fallback to 0 is a display default, so a key that is not answered is `null` here, never "off".

import { XhsError, usageError } from '../errors.mjs';
import { AFTERSALE_PAGE_MAX, KEYWORDS_MAX, afterSaleFilters, afterSaleListPath, assertAfterSaleRows, assertReturnsId } from './aftersales.mjs';

/** The most returns one run reads by id (the list's keyword search takes twenty). */
export const RETURN_IDS_MAX = KEYWORDS_MAX;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The returns a run reads: the ids of --id (repeatable, comma or space separated; each a return id of the platform's form) or null for --all. Exactly one of the two.
 */
export function returnIdsOf(opts = {}) {
    const raw = opts.id === undefined ? [] : [].concat(opts.id).flatMap((v) => String(v).split(/[,，\s]+/)).map((s) => s.trim()).filter(Boolean);
    if (opts.all && opts.id !== undefined) throw usageError('give --id or --all, not both');
    if (opts.all) return null;
    if (raw.length === 0) throw usageError('--id (one or more return ids, comma separated; "xhs aftersales" lists them) or --all is required');
    const ids = [...new Set(raw.map((v) => assertReturnsId(v)))];
    if (ids.length > RETURN_IDS_MAX) throw usageError(`--id takes at most ${RETURN_IDS_MAX} return ids (got ${ids.length}); the list's keyword search takes ${RETURN_IDS_MAX}`);
    return ids;
}

/** The list request that finds the returns of --id: the ids as keywords (OR-ed, exact on ids), the page's own parameters, one page of the largest size. */
export function lookupPath(ids, { page = 1 } = {}) {
    const f = afterSaleFilters(ids === null ? {} : { keyword: ids });
    return afterSaleListPath(f, { page, pageSize: AFTERSALE_PAGE_MAX });
}

/**
 * The rows of the returns that were asked for, in the order they were asked, out of one answer of the list: every id must be among the rows (the keyword search is exact on ids
 * and the page's list is complete for them); an id that is not is NOT_FOUND — and nothing else is asked, because the per-return reads answer an unknown id with a server error
 * or with an ok-and-empty answer that looks like "nothing there".
 */
export function pickReturns(data, ids) {
    if (!isObject(data) || !Array.isArray(data.after_sales)) throw changed('the after-sales list answer has no after_sales list; a missing list is not "no returns"');
    const rows = assertAfterSaleRows(data.after_sales);
    if (ids === null) return rows;
    const byId = new Map(rows.map((r) => [r.returns_id, r]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) {
        throw new XhsError('NOT_FOUND', `the after-sales list has no order ${missing.join(', ')}; nothing else was asked`,
            { hint: 'Check the ids against "xhs aftersales". The per-return reads answer an unknown id with a server error or an empty answer, which is why the list is asked first.' });
    }
    return ids.map((id) => byId.get(id));
}

// ═══════════ the gray switches ═══════════

export const GATE_PATH = 'edith:/after-sales/gray/config/get_by_scene_keys';

/** The key lists the page itself sends (each page asks only for what it uses): the detail page's action service, the negotiate drawer, the assistant pages. */
export const GATE_KEYS = Object.freeze({
    arbitration: Object.freeze(['after_sale_arbitrate_module', 'after_sale_ark_negotiate']),
    negotiation: Object.freeze(['after_sale_ark_negotiate']),
    assistant: Object.freeze(['abnormal_after_sale']),
});

/** The page's words for what each key switches (its constants in the aftersale chunk's scene table; the platform names none of them). */
export const GATE_MEANING = Object.freeze({
    after_sale_arbitrate_module: 'the detail page shows the platform-involvement (arbitration) panel in the page instead of opening the customer-service ticket page',
    after_sale_ark_negotiate: 'the seller may start a negotiation (协商) from the detail page',
    abnormal_after_sale: 'the abnormal-after-sale filter of the assistant and the list',
});

export const gateBody = (keys) => ({ scene_keys: [...keys] });

/**
 * The answer of the gray read → { asked, switches: {key: 0|1|null}, enabled: {key: boolean|null}, others: {key: 0|1}, missing }. The inner success must be true and the inner
 * code 0 (both seen); `configs` must be an object of numbers. A key that was asked and is not named is null and listed in `missing` — never 0.
 */
export function gatesOf(data, keys, name = 'the gray switches') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (data.success !== true || data.code !== 0) throw changed(`${name}: the inner answer is not success true / code 0 (success ${JSON.stringify(data.success)}, code ${JSON.stringify(data.code)})`);
    if (!isObject(data.configs)) throw changed(`${name} answer has no configs object; a missing table is not "everything off"`);
    for (const [k, v] of Object.entries(data.configs)) {
        if (typeof v !== 'number' || !Number.isFinite(v)) throw changed(`${name}: ${k} is not a number (${JSON.stringify(v)})`);
    }
    const switches = {};
    const enabled = {};
    const missing = [];
    for (const k of keys) {
        const v = Object.hasOwn(data.configs, k) ? data.configs[k] : null;
        switches[k] = v;
        enabled[k] = v === null ? null : v === 1;
        if (v === null) missing.push(k);
    }
    const others = Object.fromEntries(Object.entries(data.configs).filter(([k]) => !keys.includes(k)));
    return { asked: [...keys], switches, enabled, others, missing };
}
