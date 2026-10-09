// Shared pieces of the 百应 定向计划 writes (`buyin plan-targeting-stop`, `plan-targeting-resume`, `plan-targeting-delete`, `plan-targeting-end-time`): the product-level
// targeting plans of the 定向计划 page (/dashboard/activity/orientation-plan). This file is a helper module: it has no `run` and is registered nowhere. Nothing here
// sends anything by itself.
//
// THE PAGE AND ITS REQUESTS (evidence grade B: the requests as the page's OWN front-end code builds them; no request of these writes has been captured on the wire and
// none has ever been sent). The page's row actions and batch buttons call two clients of the axios helper, JSON bodies:
//   ctrlOrienPlan   POST /api/orien/v2/ctrlOrienPlan   { action, plan_id }   action 1 Stop 停止, 2 CancelStop 恢复投放, 3 Del 删除; plan_id is ONE id or several joined with ","
//   editOrienPlan   POST /api/orien/v2/editOrienPlan   { end_time, plan_id } the batch 编辑结束时间 (end_time "YYYY/MM/DD HH:mm:ss"); the single-plan 编辑 sends another body
// CITE 1598_ba00bc86b5.js @85193 function g(e){return(0,s.v_)("".concat(d.pB2,"/api/orien/v2/ctrlOrienPlan"),(0,r._)({},e),{headers:{"content-type":"application/json"}}).then(s.DB)}function f(e){return(0,s.v_)("".concat(d.pB2,"/api/orien/v2/addOrienPlanlist"),{orien_plans:e},{headers:{"content-type":"application/json"}}).
// CITE 1598_ba00bc86b5.js @85494 function b(e){return(0,s.v_)("".concat(d.pB2,"/api/orien/v2/editOrienPlan"),(0,r._)({},e),{headers:{"content-type":"application/json"}}).then(s.DB)}function y(){return(0,s.U2)("".concat(d.pB2,"/api/orien/v2/shopab"),{}).then(s.DB)}function j(){return(0,s.U2)("/api/orien/v2/addAuthorLimit")
// CITE 1598_ba00bc86b5.js @84394 var _=((l={})[l.Del=3]="Del",l[l.Stop=1]="Stop",l[l.CancelStop=2]="CancelStop",l);var u=((o={})[o.COMMON=1]="COMMON",o[o.EXCLUSIVE=2]="EXCLUSIVE",o);var p=((a={})[a.NORMALCHECK=1]="NORMALCHECK",a[a.SPECIALCHECK=2]="SPECIALCHECK",a);function m(e){return(0,s.U2)("".concat(d.pB2,"/api/orien/v
// CITE 1598_ba00bc86b5.js @84329 var c=((n={})[n.Delivering=1]="Delivering",n[n.Stop=2]="Stop",n);var _=((l={})[l.Del=3]="Del",l[l.Stop=1]="Stop",l[l.CancelStop=2]="CancelStop",l);var u=((o={})[o.COMMON=1]="COMMON",o[o.EXCLUSIVE=2]="
// The batch buttons send the plan ids joined with "," and read the answer as: code 0, then data.failed_plan_id (the plans the platform did not do) — a count is all
// the page shows ("N个计划操作失败，请检查计划状态后重试"); the ids in it are what attributes a failure to a plan:
// CITE 2337_7240507192.js @101021 action:o,plan_id:r}).catch(()=>({}));if(d(!1),(null==e?void 0:e.code)===0){var t,n,u=null==e?void 0:null===(n=e.data)||void 0===n?void 0:null===(t=n.failed_plan_id)||void 0===t?void 0:t.length;u?l.ZP.error("".concat(u,"\u4E2A\u8BA1\u52
// CITE 2337_7240507192.js @101598 end_time:a,plan_id:e}).catch(()=>({}));if(r(!1),(null==t?void 0:t.code)===0){var n,d,u=null==t?void 0:null===(d=t.data)||void 0===d?void 0:null===(n=d.failed_plan_id)||void 0===n?void 0:n.length;u?l.ZP.error("".concat(u,"\u4E2A\u8BA1\u52
// A batch takes at most 100 plans (the page cuts a longer selection to the first 100):
// CITE 2337_7240507192.js @133133 o.length>100&&(s.ZP.info({title:"\u4E0A\u9650\u63D0\u9192",icon:(0,i.jsx)("img",{style:{width:22,height:22},className:"modal-confirm-icon",src:globalThis.xssNamespace.buyin_shop.filterUrl(v.Z,null,{logType:"js.href/src",mode:"black",reportO
//
// WHICH ACTION THE PAGE OFFERS FOR WHICH STATE (the row's operation cell): with plan_status n (1 投放中, 2 停止), plan_sub_status i and close_left_time l, a plan that is
// delivering and not waiting to stop gets 编辑 / 查看 / 停止; a delivering plan that IS waiting to stop (i is 1 and l is set) gets only 恢复投放; a stopped plan gets 删除
// (and 复制计划); 编辑 and 停止 are grayed out for a plan a 鹊桥 activity made (plan_source 3); and a plan whose migrate_status is not 2 (migrated to / migrating to the new
// version) is not selectable and its operations are switched off:
// CITE 2337_7240507192.js @118508 t=Number(null==a?void 0:a.promotion_status),n=Number(null==a?void 0:a.plan_status),i=Number(null==a?void 0:a.plan_sub_status),l=(null==a?void 0:a.close_left_time)||"",d=(0,p.throttle)((o,a)=>{y.k.operateClick(o,a),r&&r(o,a)},1e3,{trailing:!1,leading:!0}),u=[],c=(0,e.jsx)("span",{className:
// CITE 2337_7240507192.js @119692 u=2===t?1===n?1===i&&l?[f]:[c,h,x]:[m,s]:1===n?1===i&&l?[f]:[c,h,x]:[m],(0,e.jsx)(k.G6,{type:"edit",delay:!0,migrate:(null==a?void 0:a.migrate_status)!==2,"data-react-components":"src/pages/activity/orientation-plan/components/new-product-promotion/promotion-list/columns.tsx_getOperateText
// CITE 2337_7240507192.js @119368 !==b.PL.MagpieCreate&&d(1,a)},children:"\u505C\u6B62"}),f=(0,e.jsxs)(e.Fragment,{children:[(0,e.jsx)("span",{className:"text-link-style",onClick:()=>{
// CITE 2337_7240507192.js @135347 getCheckboxProps:o=>({disabled:o.plan_id&&!k.includes(o.plan_id)&&k.length>=100||2!==o.migrate_status})},pagination:{showTotal:()=>"\u5171".concat(null==I?void 0:I.total,"\u4E2A\u6570\u636E"),total:oo,pageSize:
// CITE 7931_0faa4346ef.js @39204 var p=((i={})[i.ManualCreate=1]="ManualCreate",i[i.PlatformCreate=2]="PlatformCreate",i[i.MagpieCreate=3]="MagpieCreate",i[i.OrderCreate=4]="OrderCreate",i[i.FlashSaleActivityCreate=5]="FlashSaleActivityCreate",i);var m=((o={})[o.COMMON=1]="COMMON",o[o.EXCLUSIVE=2]="EXCLUSIVE",o);var x=((a={})
// So the states this file speaks are the page's own: "delivering" (plan_status 1, no stop waiting), "stopping" (plan_status 1, plan_sub_status 1 and a countdown: the stop is
// scheduled for 00:00 of the next day) and "stopped" (plan_status 2). The page says a stop "will take effect at 00:00 of the second day", and that "the creators receive a
// notice that the plan stops":
// CITE 2337_7240507192.js @96829 var{selectKeys:a,children:r,update:l}=o,[d,u]=(0,p.e)(m.pS.Stop),b=(0,c.Z)((0,e._)(function*(){yield u(a),l()})),y=(0,c.Z)(()=>{i.ZP.confirm({title:"\u786E\u8BA4\u505C\u6B62\u8BA1\u5212",icon:(0,t.jsx)("img",{style:{width:22,height:22},className:"modal-confirm-icon",
// and that a delete is for STOPPED plans and cannot be undone ("删除后将无法继续查看该佣金率下的合作达人信息"):
// CITE 2337_7240507192.js @98081 function g(o){var{selectKeys:a,children:r,update:l,dataMap:d}=o,[u,b]=(0,p.e)(m.pS.Del),y=(0,c.Z)((0,e._)(function*(){yield b(a),l()})),h=(0,c.Z)(()=>{var o=a.length,r=a.filter(o=>{var a;return(null===(a=d[o])||void 0===a?void 0:a.plan_status)===m.b5.Stop}).length;i.ZP.confirm({title:"\u78
// CITE 2337_7240507192.js @130769 case 3:s.ZP.warning({title:"\u786E\u8BA4\u5220\u9664\u8BA1\u5212",content:"\u5220\u9664\u540E\u5C06\u65E0\u6CD5\u7EE7\u7EED\u67E5\u770B\u8BE5\u4F63\u9
//
// The single-plan 编辑 (the modal 「编辑定向计划」, `plan-targeting-edit`) posts the same editOrienPlan with a fuller body, asks the same checkPromotion before a plan is made public (with the new
// commission and is_public), and its apply_type control is disabled for a shop the shopab answer (captured: data.hit_open_apply) does not entitle — see plan-targeting-edit.mjs for the code.
//
// THE READ-BACK is the plan list itself (plan-lists.mjs; the wave-2 read `buyin targeting-plans` is the same request): a plan is found by its plan_id, and a delete is
// proven only by the whole list read without it. The list's rows have never been seen on a non-empty answer; the row fields are the ones the page's code reads.
//
// The old SHOP-level 定向计划 (updateOrienPlanStatus / setOrienPlanCosRatio / delOrienPlan, plan_type 1) is not covered here: the page says it "has been fully switched
// to the new 联盟推广" and points to 推广管理 › 全店定向合作:
// CITE 2337_7240507192.js @96154 \u5DF2\u7ECF\u5168\u91CF\u5207\u6362\u81F3\u65B0\u7248\u8054\u76DF\u63A8\u5E7F\uFF0C\u53EF\u524D\u5F80",(0,e.jsx)("span",{className:n.Z.btn,onClick:()=>{window.open("https://buyin.jinritemai.com/dashboard/product/promo

import { usageError } from '../../errors.mjs';
import { positiveInt } from '../../args.mjs';
import { objectField, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITE, answerAnomalies, failuresFromIds, finishParse, flagOf, isObject, kindOf, mismatch, postJson, runCoopWrite } from './coop-common.mjs';
import { DEFAULT_MAX_PAGES, TARGETING_LIST, readPlanStates, stateWord } from './plan-lists.mjs';

export { TARGETING_LIST, stateWord };

/** The most plans one request takes: the page's own limit ("批量操作单次最多支持 100 个计划"). */
export const MAX_TARGETS = 100;
export const PATHS = Object.freeze({ ctrl: '/api/orien/v2/ctrlOrienPlan', edit: '/api/orien/v2/editOrienPlan', check: '/api/ladder/checkPromotion', shopab: '/api/orien/v2/shopab' });
export const ACTION = Object.freeze({ Stop: 1, CancelStop: 2, Del: 3 });
export const PLAN_SOURCE = Object.freeze({ ManualCreate: 1, PlatformCreate: 2, MagpieCreate: 3, OrderCreate: 4, FlashSaleActivityCreate: 5 });
/** 长期有效: the page's date picker writes this fixed date for it (and the list shows 长期有效 for a plan that ends on it). */
export const LONG_TERM_END = '2112/03/12 00:00:00';
export const STATE_WORDS = Object.freeze(['delivering', 'stopping', 'stopped']);

/** ctrlOrienPlan's body, keys in the page's order. Pure. */
export const ctrlRequest = (action, planIds) => postJson(PATHS.ctrl, { action, plan_id: planIds.join(',') });
/** The batch 编辑结束时间 request of editOrienPlan. Pure. */
export const endTimeRequest = (endTime, planIds) => postJson(PATHS.edit, { end_time: endTime, plan_id: planIds.join(',') });

const PAGE_WORDS = 'the platform lists this plan in data.failed_plan_id (the page says: 计划操作失败，请检查计划状态后重试; it gives no reason)';

/**
 * What both endpoints answer, as the page reads it: the envelope's code 0 (checked by the send), then data.failed_plan_id — the plans that were not done. Each id in it is
 * that plan's failure; an answer without the list has no failure to report. Nothing else is known: a failure-looking part this reading does not know is an anomaly.
 */
export function parseFailedPlans(data, o) {
    const anomalies = answerAnomalies(o.envelope, data, ['failed_plan_id']);
    const failed = data?.failed_plan_id;
    let normalized = {};
    if (failed !== undefined && failed !== null) {
        if (!Array.isArray(failed)) anomalies.push('data.failed_plan_id is present but is not a list');
        else if (failed.length > 0) {
            const parsed = failuresFromIds(failed, { idKind: 'plan_id', message: PAGE_WORDS, what: 'data.failed_plan_id' });
            normalized = parsed.normalized;
            anomalies.push(...parsed.anomalies);
        }
    }
    return finishParse(normalized, o, anomalies);
}

/** editOrienPlan's request for the single-plan 编辑: the body as the modal builds it (see plan-targeting-edit.mjs). Pure. */
export const editRequest = (body) => postJson(PATHS.edit, body);

/** GET shopab — the page's own entitlement question (captured: data.hit_open_apply). Pure. */
export const shopabRequest = () => buildRequest({ site: SITE, path: PATHS.shopab });
/** Whether the shop may change the 申请方式 of a plan (the modal's control is disabled unless hit_open_apply is true). */
export async function readOpenApply(t) {
    const what = '定向计划店铺开关 (shopab)';
    const data = objectField(await readJson(t, SITE, shopabRequest(), { what }), 'data', what);
    return flagOf(data.hit_open_apply, what, '"hit_open_apply"');
}

/** GET checkPromotion as the targeting modal asks it before a plan is made public: the plan's ids, the new commission and is_public 1, in that order. Pure. */
export const publicCheckRequest = (state, cos) => buildRequest({
    site: SITE, path: PATHS.check, query: { product_id: state.productId, promotion_id: state.promotionId, plan_id: state.planId, new_cos_ratio: String(cos), is_public: '1' },
});
/**
 * The answer of that check, as the modal reads it: data.pop (another plan of the product is public already and would stop being), data.hint (true: the check REFUSES, and data.hint_message is
 * what the form shows under the commission) and, for pop, the plan it names (ladderPlan { award_bar, cos_ratio } or orienPlan { cos_ratio }). `pop` must be true or false, `hint` (absent: false) too.
 */
export async function readPublicCheck(t, state, cos) {
    const what = `定向计划 ${state.planId} 公开申请检查`;
    const json = await readJson(t, SITE, publicCheckRequest(state, cos), { what });
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    if (typeof data.pop !== 'boolean') throw mismatch(what, `"data.pop" is ${kindOf(data.pop)}, not true or false`);
    if (data.hint !== undefined && data.hint !== null && typeof data.hint !== 'boolean') throw mismatch(what, `"data.hint" is ${kindOf(data.hint)}, not true or false`);
    if (data.hint_message !== undefined && data.hint_message !== null && typeof data.hint_message !== 'string') throw mismatch(what, `"data.hint_message" is ${kindOf(data.hint_message)}, not a text`);
    let other = null;
    if (data.pop) {
        const ladder = data.ladderPlan;
        const orien = data.orienPlan;
        if (isObject(ladder)) other = `a stepped plan (threshold ${Array.isArray(ladder.award_bar) ? ladder.award_bar.join('-') : '?'} orders, commission ${Array.isArray(ladder.cos_ratio) ? ladder.cos_ratio.join('% / ') : '?'}%)`;
        else if (isObject(orien)) other = `a targeting plan (commission ${orien.cos_ratio ?? '?'}%)`;
        else other = 'another plan';
    }
    return { pop: data.pop, other, hint: data.hint === true, hintMessage: typeof data.hint_message === 'string' ? data.hint_message : '' };
}

/** A plan state as one line for the preview. */
export function describePlan(s) {
    const pending = s.kind === 'targeting' && s.planStatus === 1 && s.planSubStatus === 1 && s.closeLeftTime !== '' ? `, stops in ${s.closeLeftTime}` : '';
    return `plan ${s.planId} of product ${s.productId ?? 'unknown'}: ${stateWord(s)}${pending}; commission ${s.cosRatio ?? 'unknown'}%${s.newCosRatio !== null && s.newCosRatio !== undefined && s.newCosRatio !== -1 ? ` (new ${s.newCosRatio}% waiting)` : ''}; `
        + `${s.startTime ?? '?'} to ${s.endTime === LONG_TERM_END ? '长期有效' : (s.endTime ?? '?')}; apply_type ${s.applyType ?? '?'}`;
}

/** The blocks every action shares: the page does not allow an operation on a plan migrated to the new version. */
export function commonBlocks(s) {
    const blocked = [];
    if (s.migrateStatus !== 2) blocked.push(`migrate_status is ${s.migrateStatus === null ? 'absent' : s.migrateStatus}, not 2: the page does not select or operate a plan migrated to (or migrating to) the new version`);
    return blocked;
}
export const MAGPIE = 'a plan a 鹊桥 activity made cannot be stopped or edited here (the page grays those out: 鹊桥活动生成定向计划不可修改，请至活动合作管理页进行修改)';

/**
 * The approved current value to compare with a plan's state word: a baseline of "stopped" and one of "stopping" are the same plan waiting to stop, so a restore of a stop
 * (to: delivering, from: stopped) still holds against a plan that reads "stopping".
 */
export function approvedFor(from, word) {
    if (from === null || from === undefined) return undefined;
    return (from === 'stopped' || from === 'stopping') && (word === 'stopped' || word === 'stopping') ? word : from;
}

/** --from / an agreement's "from" for the state commands: one of the page's state words. */
export function fromWord(raw, where) {
    if (typeof raw !== 'string' || !STATE_WORDS.includes(raw)) throw usageError(`${where === '--from' ? '--from' : `target ${where}: "from"`} must be one of ${STATE_WORDS.join(', ')} (the state a preview printed)`);
    return raw;
}

/** --max-pages: how many pages of the plan list a read may take (default 30 pages of 10 products). */
export function maxPagesOption(opts) {
    return positiveInt(opts, 'max-pages', DEFAULT_MAX_PAGES);
}

/** The options every targeting-plan write takes. */
export const COMMON_OPTIONS = { id: { type: 'string' }, from: { type: 'string' }, 'max-pages': { type: 'string' } };

export const LIST_HELP = `  --max-pages <n>      pages of the plan list to read to find the plans (10 products a page; default ${DEFAULT_MAX_PAGES}); a plan not found within them is not claimed absent`;

// ---------------------------------------------------------------------------------------------------------------------
// THE PLANS THE PAGE'S WORDS SAY AN ACTION REACHES. The request names plan ids, but the confirm of two BATCH actions speaks of the selected PRODUCTS: the end-time edit
// (「结束时间将对所选商品全部「投放中」的佣金策略…」) and the stop (「即将停止所选商品的所有定向计划」). The single-row stop's confirm says "the plan" and the page's selection is by plan_id, so
// it is not known whether the platform applies either action to the other plans of a named plan's product. So those two commands READ the product's other plans (the ones not named
// in --id), print them in the preview and WATCH them: a move on one of them is CHANGED_WITH_SIDE_EFFECT, never a clean success.
// CITE 2337_7240507192.js @100347 showIcon:!0,message:"\u7ED3\u675F\u65F6\u95F4\u5C06\u5BF9\u6240\u9009\u5546\u54C1\u5168\u90E8\u300C\u6295\u653E\u4E2D\u300D\u7684\u4F63\u91D1\u7B56\u7565\u6548\uFF0C\u8BF7\u5408\u7406\u8BBE\u7F6E",type:"info"
// CITE 2337_7240507192.js @97331 "1.\u5373\u5C06\u505C\u6B62\u6240\u9009\u5546\u54C1\u7684\u6240\u6709\u5B9A\u5411\u8BA1\u5212"}),(0,t.jsx)("div",{children:"2.\u8BA1\u5212\u5C06\u4E8E\u64CD\u4F5C\u65F6\u523B\u7684\u7B2C\u4E8C\u65E50\u70B9\u6B63\u5F0F\u751F\u6548"
// (the page's own text for the end-time edit drops a character — 「…的佣金策略效」 — and is quoted here up to it)
export const END_TIME_PAGE_WORDS = '结束时间将对所选商品全部「投放中」的佣金策略…';
export const STOP_PAGE_WORDS = '即将停止所选商品的所有定向计划';

const byPlanId = (a, b) => { const x = BigInt(a.planId); const y = BigInt(b.planId); return x < y ? -1 : x > y ? 1 : 0; };
/** One sibling as the text the read-back compares: its id, its state word and its end time (what either action could move). */
export const siblingLine = (p) => `${p.planId}=${stateWord(p)}|${p.endTime ?? '-'}`;

/**
 * Give every found target state its sibling view: `siblingPlans` (the other plans of its product that the run does not name, by plan id), `siblings` (their lines as one text: what the
 * read-back watches), `siblingsHidden` (the product still hides plans behind "load more" after the read) and `siblingsUnknown` (the row has no product_id). `named` is EVERY plan the run
 * names — not only the ones the read asked for — so that the plan-time read and the read-back (which asks only for the plans that were sent) see the same set.
 */
export function withSiblings(result, named) {
    const states = new Map();
    let watched = 0;
    let hiddenProducts = 0;
    for (const [id, state] of result.states) {
        if (state === null) { states.set(id, null); continue; }
        const productId = state.productId;
        const plans = productId === null ? [] : [...result.read.plans.values()].filter((p) => p.productId === productId && !named.has(p.planId)).sort(byPlanId);
        const hidden = productId !== null && result.read.hidden.includes(productId);
        watched += plans.length;
        if (hidden) hiddenProducts += 1;
        states.set(id, { ...state, siblingPlans: plans, siblings: plans.map(siblingLine).join(';'), siblingsHidden: hidden, siblingsUnknown: productId === null });
    }
    const notes = [...result.notes];
    if (watched > 0 || hiddenProducts > 0) {
        notes.push(`sibling plans (the other plans of the named plans' products): ${watched} watched${hiddenProducts ? `; ${hiddenProducts} product(s) still hide plans behind "load more" that this read did not open` : ''}`);
    }
    return { ...result, states, notes };
}

/**
 * What a preview adds for a target of an action whose page confirm speaks of the selected PRODUCTS' plans (`pageWords`): the request names only this plan, the product's other plans
 * are listed, and a change on them is named as what it would be. '' when there is nothing to say (the product has no other plan and none is hidden).
 */
export function siblingSentence(state, pageWords) {
    const parts = [];
    if (state.siblingPlans?.length > 0) {
        // (a plan id in a detail text is masked unless it is a target's own: the ids are in the result's `siblings`)
        const counts = new Map();
        for (const p of state.siblingPlans) counts.set(stateWord(p), (counts.get(stateWord(p)) ?? 0) + 1);
        const list = [...counts].map(([word, n]) => `${n} ${word}`).join(', ');
        parts.push(`the page's confirm for this batch action says 「${pageWords}」 but the request names only this plan; the product has ${state.siblingPlans.length} other plan(s) not named here (${list}; their ids are in "siblings" of this result), `
            + 'and it is not known whether the platform applies the action to them too: a change on them is reported as CHANGED_WITH_SIDE_EFFECT (name them with --id if they are meant too)');
    }
    if (state.siblingsHidden) parts.push('the list still hides some plans of this product behind "load more" that could not be opened, so a change on them would not be seen');
    if (state.siblingsUnknown) parts.push('the plan\'s row carries no product_id, so the product\'s other plans cannot be looked for and a change on them would not be seen');
    return parts.join('; ');
}

/**
 * Run one targeting-plan write: the plan list read once, a plan per target, ONE send, the list read again. `spec` as in coop-common.mjs runCoopWrite, plus maxPages and `siblings`
 * (true: the read also gives every target its product's other plans, see withSiblings; the command puts `siblings` in watchFields and in each plan's `watched`).
 */
export async function runTargeting(spec, opts, ctx) {
    const { siblings = false, ...rest } = spec;
    const named = new Set(spec.targets.map((x) => x.id));
    return runCoopWrite({
        idKind: 'plan_id', maxTargets: MAX_TARGETS, parse: parseFailedPlans,
        read: async (t, ids) => {
            const result = await readPlanStates(t, TARGETING_LIST, ids, { maxPages: spec.maxPages, withSiblings: siblings });
            return siblings ? withSiblings(result, named) : result;
        },
        extra: (first) => ({
            list: { note: first.notes[0], pages: first.read.pages, complete: first.read.complete, settled: first.read.settled },
            // the ids of the plans that were watched, by target (a detail text masks a plan id that is not a target's own, so they are given here)
            ...(siblings ? {
                siblings: Object.fromEntries([...first.states].filter(([, st]) => st).map(([id, st]) => [id, {
                    plans: st.siblingPlans.map((p) => ({ planId: p.planId, state: stateWord(p), endTime: p.endTime })), hidden: st.siblingsHidden, productUnknown: st.siblingsUnknown,
                }])),
            } : {}),
        }),
        ...rest,
    }, opts, ctx);
}
