// A fake of the 百应 定向计划 / 阶梯计划 lists and of their writes, for the plan tests (test/buyin-coop-targeting.test.mjs, test/buyin-coop-stepped.test.mjs). Not a test file.
//
// The lists answer the shape the pages' code reads (evidence grade B; the captured answers are empty): { st, code, msg, data: { total, <groups>: [ { product…, last_cnt,
// <plans>: [ plan… ] } ] }, total, current }, ten PRODUCT groups to a page, `total` counting groups, three plans shown per product with the rest behind `last_cnt` until the
// product is asked for with product_ids. Every id and value is made up; every field of a row has its own value.

import { answered, envelope, makePlatform, planId, productId, promotionId, writeAnswer } from './buyin-coop-harness.mjs';

export const TARGETING = { path: '/api/plan/targeting/getOrienPlanList', groupsKey: 'product_orien_list', plansKey: 'orien_plan_list' };
export const STEPPED = { path: '/api/plan/stepped/getSteppedPlanList', groupsKey: 'product_stepped_list', plansKey: 'stepped_plan_list' };

/** A targeting plan row: delivering, not waiting to stop, made by hand, of the normal (not migrated) kind. */
export const targetingPlan = (n, over = {}) => ({
    plan_id: planId(n), plan_status: 1, plan_sub_status: 0, close_left_time: '', promotion_status: 2, plan_source: 1, migrate_status: 2, plan_from: 1,
    cos_ratio: 11 + n, new_cos_ratio: -1, start_time: '2026/10/01 00:00:00', end_time: '2026/12/31 23:59:59', apply_type: 2, restricted_type: 2, author_level: 5,
    audit_type: 1, daren_cnt: 3 + n, ...over,
});

/** A stepped plan row: [before, after] commission and [threshold, orders] award bar, start and end as milliseconds. */
export const steppedPlan = (n, over = {}) => ({
    plan_id: planId(n), plan_status: 1, promotion_status: 2, plan_source: 1, migrate_status: 2, plan_from: 1, cos_ratio: [10 + n, 20 + n], award_bar: [0, 100 + n],
    start_time: 1790000000000 + n, end_time: 1800000000000 + n, apply_type: 2, restricted_type: 2, author_level: 5, audit_type: 1, daren_cnt: 3 + n, promotion_id: promotionId(n), ...over,
});

/** A product group with its plans (kept whole in the fake; the list shows three unless the product is asked for). */
export const group = (n, plans, over = {}) => ({ product_id: productId(n), product_name: `测试商品${n}`, cover: `https://example.invalid/cover-${n}.jpg`, price: 8800 + n, plans, ...over });

/** The list answer for a request, from `groups` (each { …product, plans }). */
export function listAnswer(payload, groups, kind, { hideAfter = 3 } = {}) {
    const q = new URL(payload.url).searchParams;
    const page = Number(q.get('page'));
    const size = Number(q.get('page_size'));
    const expand = new Set((q.get('product_ids') ?? '').split(',').filter(Boolean));
    const slice = groups.slice((page - 1) * size, page * size).map(({ plans, ...rest }) => {
        const shown = expand.has(rest.product_id) ? plans : plans.slice(0, hideAfter);
        return { ...rest, last_cnt: plans.length - shown.length, [kind.plansKey]: structuredClone(shown) };
    });
    return answered(payload, { st: 0, code: 0, msg: 'success', data: { [kind.groupsKey]: slice.length ? slice : null, total: groups.length }, total: groups.length, current: page, extra: { log_id: 'log-made-up', now: 1790000000 } });
}

const find = (groups, id) => {
    for (const g of groups) { const i = g.plans.findIndex((p) => p.plan_id === id); if (i >= 0) return { g, i, plan: g.plans[i] }; }
    return null;
};

/**
 * The targeting fake. `write` is a writeAnswer mode or:
 *   'partial'  the first plan id is not done and is listed in data.failed_plan_id     'partial-odd'  the failed list holds something that is not an id
 * `stopNow`: a stop takes effect at once (plan_status 2) instead of waiting (plan_status 1, plan_sub_status 1 and a countdown).
 * `productWide`: the platform applies a stop or a batch end-time edit to EVERY delivering plan of the named plan's product (the reading of the page's confirm words that the commands cannot
 * rule out), not only to the plans named.
 */
export function targetingFake({ groups, write = 'ok', stopNow = false, productWide = false, hitOpenApply = true, check = { pop: false }, cosNow = false, shop = undefined, override = null } = {}) {
    return makePlatform({ ...(shop === undefined ? {} : { shop }), groups: structuredClone(groups), write, stopNow, productWide, hitOpenApply, check, cosNow, override }, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        if (url.pathname === TARGETING.path) { p.reads.push(Object.fromEntries(url.searchParams)); return listAnswer(payload, p.groups, TARGETING); }
        // the shop's entitlement (captured: data.hit_open_apply) and the public-application check the edit modal asks
        if (url.pathname === '/api/orien/v2/shopab') { p.shopabs = (p.shopabs ?? 0) + 1; return answered(payload, envelope({ hit_open_apply: p.hitOpenApply })); }
        if (url.pathname === '/api/ladder/checkPromotion') { p.checks = [...(p.checks ?? []), Object.fromEntries(url.searchParams)]; return answered(payload, envelope(p.check)); }
        // the single-plan edit: the modal's whole form (a body with cos_ratio); the platform applies what it sends, a commission DECREASE as a waiting new_cos_ratio (unless `cosNow`)
        if (payload.method === 'POST' && url.pathname === '/api/orien/v2/editOrienPlan' && Object.hasOwn(JSON.parse(body), 'cos_ratio')) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, headers: payload.headers });
            if (p.write === 'refuse40005') return answered(payload, { st: 40005, code: 40005, msg: '佣金率超过商品上限', data: null });
            const hit = find(p.groups, sent.plan_id);
            return writeAnswer(p, payload, (really) => {
                if (!hit || !really) return {};
                const { plan } = hit;
                if (sent.cos_ratio < plan.cos_ratio && !p.cosNow) plan.new_cos_ratio = sent.cos_ratio;
                else { plan.cos_ratio = sent.cos_ratio; plan.new_cos_ratio = -1; }
                plan.end_time = sent.end_time;
                for (const k of ['apply_type', 'restricted_type', 'author_level', 'audit_type']) if (sent[k] !== null && sent[k] !== undefined) plan[k] = sent[k];
                if (p.write === 'also-stops') plan.plan_status = 2;
                return {};
            });
        }
        if (payload.method === 'POST' && (url.pathname === '/api/orien/v2/ctrlOrienPlan' || url.pathname === '/api/orien/v2/editOrienPlan')) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                const ids = sent.plan_id.split(',');
                const failed = [];
                ids.forEach((id, i) => {
                    const hit = find(p.groups, id);
                    if (p.write === 'partial' && i === 0) { failed.push(id); return; }
                    if (!hit) { failed.push(id); return; }
                    const { plan } = hit;
                    // a product-wide platform also reaches the other delivering plans of the product
                    const reached = p.productWide ? hit.g.plans.filter((x) => x.plan_status === 1) : [plan];
                    if (url.pathname === '/api/orien/v2/editOrienPlan') { if (really && plan.plan_status === 1) for (const x of reached) x.end_time = sent.end_time; else if (plan.plan_status !== 1) failed.push(id); return; }
                    if (sent.action === 1) {
                        if (plan.plan_status !== 1) { failed.push(id); return; }
                        if (really) for (const x of reached) { if (p.stopNow) x.plan_status = 2; else { x.plan_sub_status = 1; x.close_left_time = '5小时10分'; } }
                    } else if (sent.action === 2) {
                        if (!(plan.plan_status === 1 && plan.plan_sub_status === 1)) { failed.push(id); return; }
                        if (really) { plan.plan_sub_status = 0; plan.close_left_time = ''; }
                    } else if (sent.action === 3) {
                        if (plan.plan_status !== 2) { failed.push(id); return; }
                        if (really) { hit.g.plans.splice(hit.i, 1); if (hit.g.plans.length === 0) p.groups.splice(p.groups.indexOf(hit.g), 1); }
                    }
                });
                if (p.write === 'partial-odd') return { failed_plan_id: [{ note: 'x' }] };
                return { failed_plan_id: failed };
            });
        }
        return undefined;
    });
}

export { envelope };

/**
 * The stepped fake: the list, delLadderPlan (a stopped plan is removed; the platform refuses any other with a business answer), editPromotion (the settings are written onto the plan) and
 * checkPromotion (`check` is what it answers: { pop, ladderPlan?, orienPlan? }). `write` is a writeAnswer mode.
 */
export function steppedFake({ groups, write = 'ok', check = { pop: false }, override = null } = {}) {
    return makePlatform({ groups: structuredClone(groups), write, check, override }, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        if (url.pathname === STEPPED.path) { p.reads.push(Object.fromEntries(url.searchParams)); return listAnswer(payload, p.groups, STEPPED); }
        if (url.pathname === '/api/ladder/checkPromotion') { p.checks = [...(p.checks ?? []), Object.fromEntries(url.searchParams)]; return answered(payload, envelope(p.check)); }
        if (payload.method === 'POST' && (url.pathname === '/api/ladder/delLadderPlan' || url.pathname === '/api/ladder/editPromotion')) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, headers: payload.headers });
            const hit = find(p.groups, sent.plan_id);
            if (url.pathname === '/api/ladder/delLadderPlan' && hit && hit.plan.plan_status !== 2) return answered(payload, { st: 2002, code: 2002, msg: '计划投放中，不能删除', data: null });
            return writeAnswer(p, payload, (really) => {
                if (!hit || !really) return {};
                if (url.pathname === '/api/ladder/delLadderPlan') { hit.g.plans.splice(hit.i, 1); if (hit.g.plans.length === 0) p.groups.splice(p.groups.indexOf(hit.g), 1); return {}; }
                for (const k of ['apply_type', 'restricted_type', 'author_level', 'audit_type']) hit.plan[k] = sent[k];
                return {};
            });
        }
        return undefined;
    });
}
