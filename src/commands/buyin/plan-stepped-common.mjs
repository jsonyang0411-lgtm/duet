// Shared pieces of the 百应 阶梯计划 writes (`buyin plan-stepped-delete`, `buyin plan-stepped-settings`): the product-level stepped-commission plans of the 阶梯计划 page
// (/dashboard/activity/tiered-plan). This file is a helper module: it has no `run` and is registered nowhere. Nothing here sends anything by itself.
//
// THE PAGE AND ITS REQUESTS (evidence grade B: the requests as the page's OWN front-end code builds them; no request of these writes has been captured on the wire and none has
// ever been sent). The page calls the generated client `buyin_api_serviceClient`, which POSTs JSON:
//   api_ladder_delLadderPlan   POST /api/ladder/delLadderPlan   { plan_id }        one plan; the page reads only "code is 0" and says 删除阶梯计划成功
//   api_ladder_editPromotion   POST /api/ladder/editPromotion   { … }              the 推广设置 modal's settings of one plan; the page says 修改推广配置成功 / 修改推广配置失败
//   api_ladder_checkPromotion  GET  /api/ladder/checkPromotion?product_id&promotion_id&plan_id   asked before a plan is made public: answers data.pop (and the plan it would replace)
// CITE 6017_27000e3402.js @147552 M.buyin_api_serviceClient.api_ladder_delLadderPlan({plan_id:e}).then(e=>{if((null==e?void 0:e.code)===0){u.ZP.success("\u5220\u9664\u9636\u68AF\u8BA1\u5212\u6210\u529F"),er();return}})},e_=(0,r.useCallback)(()=>{ea.setFi
// CITE 6017_27000e3402.js @150193 M.buyin_api_serviceClient.api_ladder_editPromotion(e).then(e=>{0===e.code?(u.ZP.success("\u4FEE\u6539\u63A8\u5E7F\u914D\u7F6E\u6210\u529F"),R(!1),er()):u.ZP.error("\u4FEE\u6539\u63A8\u5E7F\u914D\u7F6E\u5931\u8D25")})}),e
// CITE configs_api_6955da4a9a.js @187535 api_ladder_delLadderPlan(e,t){let r=`${this.uriPrefix}/api/ladder/delLadderPlan`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}api_ladder_checkBeforeClose(e,t){let r=`${this.uriPrefix}/api/ladder/checkBeforeClose`;return(
// CITE configs_api_6955da4a9a.js @187252 api_ladder_editPromotion(e,t){let r=`${this.uriPrefix}/api/ladder/editPromotion`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}api_ladder_checkPromotion(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/api/ladder/checkPromotion
// CITE configs_api_6955da4a9a.js @187388 api_ladder_checkPromotion(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/api/ladder/checkPromotion${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}api_ladder_delLadderPlan(e,t){let r=`${this.uriPrefix}/api/ladder/delLadderPlan`;re
//
// WHICH ACTION THE PAGE OFFERS FOR WHICH STATE (the row's operation cell): a STOPPED plan (plan_status 2) gets 复制计划 and 删除, a DELIVERING plan (plan_status 1) gets 推广设置; a
// plan whose migrate_status is not 2 has its operations switched off (the same rule as the 定向计划 page):
// CITE 6017_27000e3402.js @159672 n.plan_status===r.b5.Stop&&(0,t.jsx)("div",{className:d.Z.columnFlexCenter,children:(0,t.jsxs)(j.G6,{type:"edit",delay:!0,migrate:(null==n?void 0:n.migrate_status)!==2,children:[2===n.promotion_status?(0,t.jsx)("span",{onClick:()=>i(r.f1.CopyPlan,n),className:d.Z.operationBtn,children:"\u5
//
// THE 推广设置 MODAL builds editPromotion's body from the plan's own row (apply_type, restricted_type, author_level, audit_type, product_id, promotion_id, plan_id) and the form:
// switching 公开申请 off writes the "none" values for the other three; 公开申请 on without a 申请门槛 writes author_level 2 (L1); with a 申请门槛 it writes the level chosen.
// CITE 6017_27000e3402.js @141827 if(e.apply_type===m.OrienPlanApplyType.None){f({apply_type:m.OrienPlanApplyType.None,author_level:m.OrienPlanAuthorLevel.L1,restricted_type:m.OrienPlanRestrictedType.None,audit_type:m.OrienPlanAuditType.None,key:null==s?void 0:s.key,promotion_id:j,product_id:v,plan_id:M});return}if(e.restr
// The codes: 申请方式 apply_type 1 None (不支持申请) / 2 Can (公开申请); 申请门槛 restricted_type 1 None / 2 Has; 达人等级 author_level 1 None, 2 L1, 3 L2, 4 L3 (≥LV3), 5 L4, 6 L5, 7 L6;
// 审核方式 audit_type 1 None (免审核) / 2 Need; plan_status 1 Delivering / 2 Stop; plan_from 1 Normal / 2 Exclusive:
// CITE smallShop_14614dd942.js @3075020 c={None:1,Has:2},l={None:1,L1:2,L2:3,L3:4,L4:5,L5:6,L6:7},d={None:1,Need:2},f={Delivering:1,Stop:2},p={HumanStop:1},h={ManualCreate:1,PlatformCreate:2}},667354:function(){},920279:function(t,n,r){"use strict";r.r(n),r.d(n,{common:function()
// CITE smallShop_14614dd942.js @3074978 u={None:1,Can:2},s={Normal:1,Exclusive:2},c={None:1,Has:2},l={None:1,L1:2,L2:3,L3:4,L4:5,L5:6,L6:7},
// The 审核方式 control of this modal is disabled (the shop cannot change it), and the 公开申请 control is disabled for an exclusive plan (plan_from 2):
// CITE 6017_27000e3402.js @139789 disabled:!0,children:[(0,t.jsx)(d.ZP,{value:1,children:"\u514D\u5BA1\u6838"}),(0,t.jsx)(d.ZP,{value:2,children:"\u9700\u8981\u5BA1\u6838"})]})})]}):null,(0,t.jsxs)(_.Z.Item,{label:"\u8FBE\u4EBA\u7BA1\u7406",extra:"\u60A8
// CITE 6017_27000e3402.js @143425 disabled:2===Number(I),children:[(0,t.jsx)(d.ZP,{value:m.OrienPlanApplyType.Can,children:"\u516C\u5F00\u7533\u8BF7"}),(0,t.jsx)(d.ZP,{value:m.OrienPlanApplyType.None,children:"\u4E0D\u652F\u6301\u7533\u8BF7"})]})}),C&&(0
// Before a plan is made public the page asks whether another plan of the product is public already (every product shows at most one public-application commission); if the
// answer's pop is true it shows the plan and asks to confirm that this one replaces it:
// CITE 6017_27000e3402.js @144573 i.buyin_api_serviceClient.api_ladder_checkPromotion(o).then(o=>{var{pop:i}=o.data;if(i){var d,{ladderPlan:_,orienPlan:l}=o.data;if(!(0,t.isNil)(_)){var[u,x]=_.award_bar||[],[c=0,m=0]=_.cos_ratio||[];d="\u8BE5\u5546\u54C1
//
// THE READ-BACK is the plan list itself (plan-lists.mjs; the wave-2 read `buyin stepped-plans` is the same request): a plan is found by its plan_id, and a delete is proven only by
// the whole list read without it. The list's rows have never been seen on a non-empty answer; the row fields are the ones the page's code reads.

import { answerAnomalies, finishParse, isObject, kindOf, mismatch, postJson, runCoopWrite } from './coop-common.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITE } from './coop-common.mjs';
import { DEFAULT_MAX_PAGES, STEPPED_LIST, readPlanStates, stateWord } from './plan-lists.mjs';
import { positiveInt } from '../../args.mjs';

export { STEPPED_LIST, stateWord };

/** The endpoints take ONE plan: the page deletes and edits one at a time, and nothing shows a list form. */
export const MAX_TARGETS = 1;
export const PATHS = Object.freeze({ del: '/api/ladder/delLadderPlan', edit: '/api/ladder/editPromotion', check: '/api/ladder/checkPromotion' });
export const APPLY = Object.freeze({ None: 1, Can: 2 });
export const RESTRICT = Object.freeze({ None: 1, Has: 2 });
export const AUTHOR_LEVEL = Object.freeze({ None: 1, L1: 2, L2: 3, L3: 4, L4: 5, L5: 6, L6: 7 });
export const AUDIT = Object.freeze({ None: 1, Need: 2 });
export const PLAN_FROM = Object.freeze({ Normal: 1, Exclusive: 2 });

/** delLadderPlan's request. Pure. */
export const delRequest = (planId) => postJson(PATHS.del, { plan_id: planId });

/** editPromotion's request. Pure. */
export const editRequest = (body) => postJson(PATHS.edit, body);

/** checkPromotion's request: a GET with the three ids of the plan, as the modal's promotionInfo. Pure. */
export const checkRequest = (state) => buildRequest({ site: SITE, path: PATHS.check, query: { product_id: state.productId, promotion_id: state.promotionId, plan_id: state.planId } });

/**
 * What both writes answer, as the page reads it: the envelope's code 0 (checked by the send) and nothing else — the answer names no plan and no failure. A failure-looking part
 * this reading does not know is an anomaly; the read-back then decides.
 */
export function parseCodeOnly(data, o) {
    return finishParse({}, o, answerAnomalies(o.envelope, data, []));
}

/**
 * The public-application check of a plan (a read): { pop, other } — pop is what the answer says (another plan of the product is public already and would be replaced), other a
 * short description of that plan when the answer names one. `data.pop` must be true or false; the plan it names is ladderPlan {award_bar, cos_ratio} or orienPlan {cos_ratio}.
 */
export async function readPublicCheck(t, state) {
    const what = `阶梯计划 ${state.planId} 公开申请检查`;
    const json = await readJson(t, SITE, checkRequest(state), { what });
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    if (typeof data.pop !== 'boolean') throw mismatch(what, `"data.pop" is ${kindOf(data.pop)}, not true or false`);
    let other = null;
    if (data.pop) {
        const ladder = data.ladderPlan;
        const orien = data.orienPlan;
        if (isObject(ladder)) other = `a stepped plan (threshold ${Array.isArray(ladder.award_bar) ? ladder.award_bar.join('-') : '?'} orders, commission ${Array.isArray(ladder.cos_ratio) ? ladder.cos_ratio.join('% / ') : '?'}%)`;
        else if (isObject(orien)) other = `a targeting plan (commission ${orien.cos_ratio ?? '?'}%)`;
        else other = 'another plan';
    }
    return { pop: data.pop, other };
}

export const maxPagesOption = (opts) => positiveInt(opts, 'max-pages', DEFAULT_MAX_PAGES);
export const COMMON_OPTIONS = { id: { type: 'string' }, from: { type: 'string' }, 'max-pages': { type: 'string' } };
export const LIST_HELP = `  --max-pages <n>      pages of the plan list to read to find the plan (10 products a page; default ${DEFAULT_MAX_PAGES}); a plan not found within them is not claimed absent`;

/** The blocks both writes share: the page does not operate a plan migrated to the new version. */
export function commonBlocks(s) {
    const blocked = [];
    if (s.migrateStatus !== 2) blocked.push(`migrate_status is ${s.migrateStatus === null ? 'absent' : s.migrateStatus}, not 2: the page switches off the operations of a plan migrated to (or migrating to) the new version`);
    return blocked;
}

/** A plan state as one line for the preview. */
export function describePlan(s) {
    return `plan ${s.planId} of product ${s.productId ?? 'unknown'}: ${stateWord(s)}; commission ${s.cosRatio === null ? 'unknown' : `${s.cosRatio.join('% / ')}%`} around ${s.awardBar === null ? 'an unknown threshold' : `${s.awardBar.join('-')} orders`}; `
        + `apply_type ${s.applyType ?? '?'}, restricted_type ${s.restrictedType ?? '?'}, author_level ${s.authorLevel ?? '?'}, audit_type ${s.auditType ?? '?'}`;
}

/** Run one stepped-plan write: the plan list read once (a plan per target), ONE send, the list read again. `spec` as in coop-common.mjs runCoopWrite, plus maxPages. */
export async function runStepped(spec, opts, ctx) {
    return runCoopWrite({
        idKind: 'plan_id', maxTargets: MAX_TARGETS, parse: parseCodeOnly, restorable: false,
        extra: (first) => ({ list: { note: first.notes[0], pages: first.read.pages, complete: first.read.complete, settled: first.read.settled } }),
        ...spec,
        read: async (t, ids, o) => {
            const result = await readPlanStates(t, STEPPED_LIST, ids, { maxPages: spec.maxPages });
            if (spec.publicCheck && o.phase === 'plan') {
                // Only a plan that is not public yet needs the question (making a public plan public again changes nothing).
                for (const state of result.states.values()) if (state !== null && state.applyType !== APPLY.Can) state.publicCheck = await readPublicCheck(t, state);
            }
            return result;
        },
    }, opts, ctx);
}
