// Reading the plan lists the plan writes are verified against: the 定向计划 list (orientation-plan page) and the 阶梯计划 list (tiered-plan page) of the
// 百应 activity pages. This file is a helper module: it has no `run` and is registered nowhere.
//
// WHAT THE PAGES DO WITH THE ANSWER (evidence grade B: front-end code; the captured answers of these two lists are EMPTY, so no row has ever been seen on the
// wire). Both lists answer { st, code, msg, data: { total, <groups>: [ … ] | null }, total, current, extra }, where the groups are PRODUCTS and each group holds its
// plans; the page flattens them, a plan's own keys written over its product's, and keeps each product's `last_cnt` (plans not shown) for a "load more":
// CITE 2337_7240507192.js @144975 p=null==l?void 0:null===(e=l.data)||void 0===e?void 0:e.product_orien_list;null==p||p.forEach(o=>{var a=null==o?void 0:o.orien_plan_list;null==a||a.forEach(r=>{d.push((0,n._)((0,t._)({},o,r),{is_show_load_more:!!((null==o?void 0:o.last_cnt)||(null==a?void 0:a.length)>3)}))})});var m={list:
// CITE 6017_27000e3402.js @147006 product_stepped_list;null==_||_.forEach(e=>{var o=null==e?void 0:e.stepped_plan_list;null==o||o.forEach(n=>{d.push((0,a._)((0,i._)({},e,n),{is_show_load_more:!!((null==e?void 0:e.last_cnt)||(null==o?void 0:o.length)>3)}))})}),F(r),P(d||[]),Q(Math.ceil(r/10)*Number((null==d?void 0:d.length)
// The table's row key is plan_id, and its page count is ceil(total / 10): `data.total` counts PRODUCT groups (10 to a page), not plans:
// CITE 2337_7240507192.js @134693 rowKey:"plan_id",loading:h,bordered:!1,columns:$,dataSource:[...(null==I?void 0:I.list)||[]],rowClassName:(o,a)=>{var r,e,t,n,i,l;return j()("row-vertical-top",{"row-merge-sub-row":a>0&&o.product_id===(null==I?void 0:null===(e=I.list)||void 0===e?void 0:null===(r=e[a-1])||void 0===r?void 0
// CITE 2337_7240507192.js @134276 loadMoreProduct:Q}),oo=Math.ceil(Number(null==I?void 0:I.total)/Number(null==S?void 0:S.page_size)*Number(null==I?void 0:null===(a=I.list)||void 0===a?void 0:a.length));return(0,i.jsxs)("div",{id:"ori
// A product with more plans than the page shows is expanded by asking the same list again with product_ids = the product (several are joined with ","):
// CITE 2337_7240507192.js @128887 product_ids:null==a?void 0:a.join(","),isResetProductIds:!0}))},[W,M,S,z]),G=(0,_.Z)(o=>{W({page:o,page_size:10})}),H=(0,_.Z)((o,a,r)=>{var e=(0,i.jsxs)(i.Fragment,{children:[r.plan_source===y.PL.FlashSaleActivityCreate?(0,i.jsx)(c.Z,{showIcon:!0,type:"warning
//
// THE REQUESTS are the pages' default requests, which the wave-2 reads `targeting-plans` and `stepped-plans` copy from captures (their `query` functions are used
// as they are). What a plan row carries is read from the page's own code: plan_id, product_id, promotion_id, plan_status, plan_sub_status, close_left_time,
// promotion_status, plan_source, migrate_status, plan_from, cos_ratio, new_cos_ratio, start_time, end_time, apply_type, restricted_type, author_level, audit_type,
// and (stepped) award_bar. Only plan_id and plan_status are required here; the rest are null when the answer lacks them, and a part that is there must have the type
// the page reads it with (a whole number may arrive as a text of digits: the page converts with Number()). Nothing about a real row is known beyond that.
//
// COMPLETENESS. A plan is "absent" only when the whole list has been read (the pages stopped by the answer's own total or an empty page, not by the page cap) and no
// product still hides plans behind a "load more" (last_cnt): every product that does is asked for again, with product_ids, up to `expandLimit` times. Anything
// short of that leaves the plan UNSETTLED: never sent, never claimed absent.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { readNumberedPages } from '../../paging.mjs';
import { blockPage } from './plans-common.mjs';
import { query as targetingQuery } from './targeting-plans.mjs';
import { query as steppedQuery } from './stepped-plans.mjs';
import { SITE, idOf, isObject, kindOf, mismatch } from './coop-common.mjs';

export const PAGE_SIZE = 10;
export const DEFAULT_MAX_PAGES = 30;
export const DEFAULT_EXPAND_LIMIT = 20;
/** The page's own status enumeration: 投放中 1, 停止 2 (module 189285 `b5`, and the tiered page's own copy). */
export const PLAN_STATUS = Object.freeze({ Delivering: 1, Stop: 2 });

export const TARGETING_LIST = Object.freeze({
    key: 'targeting', label: '定向计划', path: '/api/plan/targeting/getOrienPlanList', groupsKey: 'product_orien_list', plansKey: 'orien_plan_list',
    query: (page, size, productIds = '') => ({ ...targetingQuery(page, size), product_ids: productIds }),
});
export const STEPPED_LIST = Object.freeze({
    key: 'stepped', label: '阶梯计划', path: '/api/plan/stepped/getSteppedPlanList', groupsKey: 'product_stepped_list', plansKey: 'stepped_plan_list',
    query: (page, size, productIds = '') => ({ ...steppedQuery(page, size), ...(productIds === '' ? {} : { product_ids: productIds }) }),
});

/** A whole number the page reads with Number(): a JSON integer, or a text of digits. */
function loose(v, what, where) {
    if (Number.isInteger(v)) return v;
    if (typeof v === 'string' && /^-?\d{1,15}$/.test(v)) return Number(v);
    throw mismatch(what, `${where} is ${kindOf(v)}${typeof v === 'string' ? ` ("${v.slice(0, 20)}")` : ''}, not a whole number`);
}
const looseOpt = (v, what, where) => (v === undefined || v === null || v === '' ? null : loose(v, what, where));
const idOpt = (v, what, where) => (v === undefined || v === null || v === '' ? null : idOf(v, what, where));
const textOpt = (v, what, where) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'string' || typeof v === 'number') return String(v);
    throw mismatch(what, `${where} is ${kindOf(v)}, not a text`);
};

/** One flattened plan row (a plan's keys over its product's), checked as far as the page's code shows. Pure. */
export function planOf(kind, group, plan, what, where) {
    const row = { ...group, ...plan };
    const at = (k) => `${where} "${k}"`;
    const state = {
        kind: kind.key,
        planId: idOf(row.plan_id, what, at('plan_id')),
        productId: idOpt(row.product_id, what, at('product_id')),
        promotionId: idOpt(row.promotion_id, what, at('promotion_id')),
        planStatus: loose(row.plan_status, what, at('plan_status')),
        planSubStatus: looseOpt(row.plan_sub_status, what, at('plan_sub_status')),
        closeLeftTime: textOpt(row.close_left_time, what, at('close_left_time')) ?? '',
        promotionStatus: looseOpt(row.promotion_status, what, at('promotion_status')),
        planSource: looseOpt(row.plan_source, what, at('plan_source')),
        migrateStatus: looseOpt(row.migrate_status, what, at('migrate_status')),
        planFrom: looseOpt(row.plan_from, what, at('plan_from')),
        applyType: looseOpt(row.apply_type, what, at('apply_type')),
        restrictedType: looseOpt(row.restricted_type, what, at('restricted_type')),
        authorLevel: looseOpt(row.author_level, what, at('author_level')),
        auditType: looseOpt(row.audit_type, what, at('audit_type')),
        startTime: textOpt(row.start_time, what, at('start_time')),
        endTime: textOpt(row.end_time, what, at('end_time')),
        lastCnt: looseOpt(row.last_cnt, what, at('last_cnt')),
    };
    if (kind.key === 'targeting') {
        state.cosRatio = looseOpt(row.cos_ratio, what, at('cos_ratio'));
        state.newCosRatio = looseOpt(row.new_cos_ratio, what, at('new_cos_ratio'));
    } else {
        // The stepped plan's commission is a pair [before the threshold, after it] and its threshold a pair [.., orders]; the page reads both as lists.
        for (const [key, name] of [['cos_ratio', 'cosRatio'], ['award_bar', 'awardBar']]) {
            const v = row[key];
            if (v === undefined || v === null) { state[name] = null; continue; }
            if (!Array.isArray(v) || v.some((x) => !Number.isFinite(Number(x)))) throw mismatch(what, `${at(key)} is ${kindOf(v)}, not a list of numbers`);
            state[name] = v.map(Number);
        }
    }
    return state;
}

/** The platform's words for a plan's state, from what the page's own columns do (targeting: a pending stop is plan_status 1 with plan_sub_status 1 and a countdown). */
export function stateWord(plan) {
    if (plan.planStatus === PLAN_STATUS.Delivering) return plan.kind === 'targeting' && plan.planSubStatus === 1 && plan.closeLeftTime !== '' ? 'stopping' : 'delivering';
    if (plan.planStatus === PLAN_STATUS.Stop) return 'stopped';
    return `plan_status-${plan.planStatus}`;
}

/** The plans one answer holds: for every group its plan list must be a list (a group with no plans has an empty one), every plan an object. */
function plansOfAnswer(kind, groups, what) {
    const out = [];
    groups.forEach((group, i) => {
        const list = group[kind.plansKey];
        if (!Array.isArray(list)) throw mismatch(what, `group ${i} has "${kind.plansKey}" as ${kindOf(list)}, not a list`);
        list.forEach((plan, j) => {
            if (!isObject(plan) || Object.keys(plan).length === 0) throw mismatch(what, `plan ${j} of group ${i} is not a non-empty object`);
            out.push({ group, groupIndex: i, state: planOf(kind, group, plan, what, `plan ${j} of group ${i}`) });
        });
    });
    return out;
}

/**
 * Read a plan list, as far as `wanted` needs it (a Set of plan ids; null reads everything the caps allow). With `withSiblings` the PRODUCT of every wanted plan that was found is opened
 * too when it hides plans behind "load more" (a write the platform applies to a whole product shows on those plans), within the same `expandLimit`.
 * @returns {{ plans: Map<string, object>, complete: boolean, settled: boolean, pages: number, total: number|null, hidden: string[], expansions: number }}
 *   `complete`: the pages ended by the answer's own total (or an empty page); `settled`: complete AND no product hides plans — only then is a missing plan absent. `hidden` lists the
 *   products that still hide plans when the read ended (a product that was opened is not in it).
 */
export async function readPlans(t, kind, { wanted = null, maxPages = DEFAULT_MAX_PAGES, expandLimit = DEFAULT_EXPAND_LIMIT, withSiblings = false } = {}) {
    const plans = new Map();
    const hiddenBy = new Map(); // product id -> the page it was on
    let seen = 0;
    const put = (entry) => {
        if (plans.has(entry.state.planId)) throw mismatch(`${kind.label}`, `plan ${entry.state.planId} is listed twice`);
        plans.set(entry.state.planId, entry.state);
    };
    const res = await readNumberedPages({
        name: kind.label, pageSize: PAGE_SIZE, maxPages, firstPage: 1,
        readPage: async (page) => {
            const what = `${kind.label} page ${page}`;
            const request = buildRequest({ site: SITE, path: kind.path, query: kind.query(page, PAGE_SIZE) });
            const answer = blockPage(await readJson(t, SITE, request, { what }), kind.groupsKey, what, seen);
            seen += answer.list.length;
            for (const entry of plansOfAnswer(kind, answer.list, what)) {
                put(entry);
                if (entry.state.lastCnt) hiddenBy.set(entry.state.productId ?? `group-${page}-${entry.groupIndex}`, page);
            }
            return answer;
        },
    });
    let expansions = 0;
    const mustExpand = () => wanted === null || [...wanted].some((id) => !plans.has(id));
    // The products that hold a wanted plan (only with `withSiblings`): their other plans matter too, so one that hides some is opened even when every wanted plan was found.
    const ofWanted = withSiblings && wanted !== null ? new Set([...wanted].map((id) => plans.get(id)?.productId).filter((id) => typeof id === 'string')) : new Set();
    if (res.complete && hiddenBy.size > 0 && (mustExpand() || ofWanted.size > 0)) {
        const every = mustExpand();
        for (const [productId, page] of hiddenBy) {
            if (expansions >= expandLimit) break;
            if (!/^\d+$/.test(productId)) continue; // a group with no product id cannot be asked for again
            if (!every && !ofWanted.has(productId)) continue; // only the wanted plans' own products are worth a request
            expansions += 1;
            const what = `${kind.label} ${productId} (all plans)`;
            const request = buildRequest({ site: SITE, path: kind.path, query: kind.query(page, PAGE_SIZE, productId) });
            const answer = blockPage(await readJson(t, SITE, request, { what }), kind.groupsKey, what, 0);
            const own = answer.list.filter((g) => idOpt(g.product_id, what, 'a group "product_id"') === productId);
            if (own.length !== 1) throw mismatch(what, `the answer for product_ids=${productId} holds ${own.length} group(s) of that product, not one`);
            for (const entry of plansOfAnswer(kind, own, what)) {
                if (!plans.has(entry.state.planId)) plans.set(entry.state.planId, entry.state);
            }
            hiddenBy.delete(productId);
        }
    }
    const hidden = [...hiddenBy.keys()];
    return {
        plans, complete: res.complete, settled: res.complete && hidden.length === 0, pages: res.pages, total: res.total, hidden, expansions,
    };
}

/**
 * The states of the target plans for a write: `states` maps a plan id to its state, to null when the plan is absent (proven: the whole list was read), and leaves it
 * OUT when the read could not settle it (`why` says so). `notes` are what a reader of the result should know about the read.
 */
export async function readPlanStates(t, kind, ids, { maxPages = DEFAULT_MAX_PAGES, withSiblings = false } = {}) {
    const wanted = new Set(ids);
    const read = await readPlans(t, kind, { wanted, maxPages, withSiblings });
    const states = new Map();
    const why = new Map();
    for (const id of ids) {
        if (read.plans.has(id)) states.set(id, read.plans.get(id));
        else if (read.settled) { states.set(id, null); why.set(id, `plan ${id} is not in the ${kind.label} list (all ${read.pages} page(s) were read); nothing would be sent for it`); }
        else if (!read.complete) why.set(id, `plan ${id} was not found in the first ${read.pages} page(s) of the ${kind.label} list, and the list has more (total ${read.total}): raise --max-pages; nothing would be sent for it`);
        else why.set(id, `plan ${id} was not found, and ${read.hidden.length} product(s) still hide plans behind "load more" that this read did not open; nothing would be sent for it`);
    }
    const notes = [`${kind.label} list: ${read.pages} page(s) read${read.expansions ? `, ${read.expansions} product(s) expanded` : ''}${read.complete ? '' : ' (stopped at the page cap)'}`];
    return { states, why, notes, read };
}
