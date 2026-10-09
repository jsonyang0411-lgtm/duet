// A fake of the 全店定向合作 list (GET /api/orien/getOrienPlanList) and its three writes (updateOrienPlanStatus, delOrienPlan, setOrienPlanCosRatio), for the tests of the coop-shop-orien-*
// commands and shop-orien-plans. Not a test file.
//
// NOTHING of this family was ever captured: the list answers the shape the page's code reads — { st, code, msg, data: [rows], total } with the rows beside the total — and the rows carry the
// keys the page's columns read (user_name, user_logo, user_id_str, user_id — a number above 2^53 that no command may read — app_id, cos_ratio, cos_ratio_ad, open_status, low_cos_limit,
// is_low_cos_strategy, and the row's id). The writes are FORMS (application/x-www-form-urlencoded) and answer nothing beyond the envelope. Every id, name and number is made up.

import { answered, idOf, makePlatform, writeAnswer } from './buyin-coop-harness.mjs';

export const LIST = '/api/orien/getOrienPlanList';
export const STATUS = '/api/orien/updateOrienPlanStatus';
export const DELETE = '/api/orien/delOrienPlan';
export const COS = '/api/orien/setOrienPlanCosRatio';

/** A made-up cooperation id (19 digits, a text). */
export const coopId = (n) => idOf(3, n);
/** A cooperation of the fake: open (1 in effect, 0 ended), the daily commission and the ad commission (-1: none). */
export const coop = (n, over = {}) => ({ id: coopId(n), uid: `uid_test_${n}`, app: 1128, cos: 20 + n, ad: -1, open: 1, low: 5, ...over });

/** A list row in the shape the page's columns read. `user_id` is a JSON number above 2^53: the page keys its table by it, and nothing here may read it. */
export function rowOf(c) {
    const n = Number(BigInt(c.id) % 1000000n);
    return {
        id: c.id, user_id: 7000000000000000000 + n * 1024, user_id_str: c.uid, user_name: `测试达人${n}`, user_logo: `https://example.invalid/logo-${n}.jpg`, app_id: c.app, cos_ratio: c.cos, cos_ratio_ad: c.ad,
        open_status: c.open, low_cos_limit: c.low, is_low_cos_strategy: false,
    };
}

/**
 * The fake. `plans` is its state. Options: cap (the platform returns at most this many rows a page), onList(n, p) (called before each list answer), sideEffect(sent, p) (after a write applied),
 * override(payload, url, p) (answers first when it returns something), shop (the account the identity check reports).
 */
export function orienFake({ plans = [], write = 'ok', shop = undefined, cap = null, onList = null, sideEffect = null, override = null } = {}) {
    return makePlatform({ ...(shop === undefined ? {} : { shop }), plans: structuredClone(plans), write, cap, onList, sideEffect, override, listAnswers: 0 }, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        if (url.pathname === LIST) {
            p.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
            p.listAnswers += 1;
            if (p.onList) p.onList(p.listAnswers, p);
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('page_size'));
            const rows = p.plans.slice((page - 1) * size, (page - 1) * size + (p.cap === null ? size : Math.min(p.cap, size))).map(rowOf);
            return answered(payload, { st: 0, code: 0, msg: '', data: rows, total: p.plans.length, extra: { log_id: 'log-made-up', now: 1790000000 } });
        }
        if (payload.method === 'POST' && [STATUS, DELETE, COS].includes(url.pathname)) {
            const form = Object.fromEntries(new URLSearchParams(body));
            p.writes.push({ path: url.pathname, form, raw: body, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                if (really) {
                    const c = p.plans.find((x) => x.id === form.id);
                    if (url.pathname === STATUS && c) c.open = Number(form.status);
                    if (url.pathname === DELETE) p.plans = p.plans.filter((x) => x.id !== form.id);
                    if (url.pathname === COS && c) { c.cos = Number(form.cos_ratio); if (form.cos_ratio_ad !== undefined) c.ad = Number(form.cos_ratio_ad); }
                    if (p.sideEffect) p.sideEffect(form, p);
                }
                return {};
            });
        }
        return undefined;
    });
}

export { answered };
