// `buyin promotion-strategy-cos-ratio`: set the commission of STRATEGIES of one promoted product — the strategy drawer's "修改佣金率" of a row (one strategy) and its "批量设置佣金率"
// of a selection (several strategies, one value; 推广管理 › 已推广商品 › 查看 › 策略). Function BY-04.06 / BY-04.07 (the drawer's side; `buyin promotion-cos-ratio` is the
// main table's "批量调整固定佣金 / 批量调整双佣金" on the all-creator strategy of several products). A strategy is one commission line of a product: the all-creator one, a
// condition-circle one or a designated-creator one (`buyin promotion-strategy-state --product <id>` lists them with the ids this takes).
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified
// OFFLINE against a fake platform that answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence grade
// B for the requests (the page's own front-end code, bundle store, read offline 2026-09-30), NONE for the strategy list it reads and reads back (no answer of it has been seen:
// promotion-strategy-common.mjs says which part of a row is the page's reading and how strictly it is checked).
//
// THE REQUESTS (the 推广管理 chunk 1598_ba00bc86b5.js unless another file is named; every CITE line in these files is checked against the bundle store)
//   ONE strategy — the drawer's edit modal: POST /pc/api/strategy/edit, Content-Type application/json, body
//     { strategy_id, is_check_swap: true, cos_ratio: N, cos_ratio_info: { cos_ratio: N, ladder_cos_ratio, cos_ratio_type } }
//   The modal's own form gives the commission kind: 投广双佣金 (cos_ratio_type 3: 日常佣金 cos_ratio and the second value, 投放期佣金率, as ladder_cos_ratio) or 固定佣金率 (type 1; the modal
//   sets the second value undefined, the page sends 0). The drawer's handler sends the row's strategy_id as the row holds it:
// CITE 1598_ba00bc86b5.js @437642 ype||1,c=Number(i),_=null!==(o=e.cos_ratio)&&void 0!==o?o:0;yield g.buyin_plan_api_serviceClient.StrategyEdit({strategy_id:a,is_check_swap:!0,cos_ratio:c,cos_ratio_info:{cos_ratio:c,ladder_cos_ratio:Number(r),cos_ratio_type:d}}),L({cos_ratio_type:d,init_cos_ratio_type:d,cos_ratio:c,init_co
// CITE 5986_efb1901292.js @11416 :"cosratio_modal"}),H((0,r._)((0,i._)({},O),{ladder_cos_ratio:3===o.cos_ratio_type?o.ladder_cos_ratio:void 0,all_cos_ratio_type:o.cos_ratio_type}),o.cos_ratio),(0,j.vj)("cosratio_modal",!0)})},[f,H,O,T]),om=(0,n.useCallback)((o,e)=>{if(void 0!==o.cos_ratio_typ
// CITE smallShop_14614dd942.js @3374388 StrategyEdit(t,n){let r=`${this.uriPrefix}/pc/api/strategy/edit`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}BatchStrategyEdit(t,n){let r=`${this.uriPrefix}/pc/api/strategy/batch/edit`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}Condition
//   SEVERAL strategies — the drawer's "批量设置佣金率": the same BatchEditAllCos the main table's batch uses, POST /pc/api/strategy/edit_all, body
//     { strategy_ids: [<strategy ids>], cos_ratio: N, cos_ratio_info: { cos_ratio_type, cos_ratio: N, ladder_cos_ratio } }
//   (promotion-cos-ratio.mjs cites its builder, 1598 @135840, and its client, smallShop @3374261). In the drawer the action hands the selected strategies' ids to the dialog "批量设置策略佣金率",
//   whose submit builds that body with `strategy_ids` the list it was given:
// CITE 1598_ba00bc86b5.js @141411 openModal:i=>{var{resolve:t,reject:n,id:l}=i;_.ZP.confirm({title:"批量设置策略佣金率",width:580,content:(0,a.jsx)(Z,{form:e}),onOk:()=>(s.Z.sendEvent("buyin_click",{btm:"a52248.b5848.c54229.d54233"}),e.validateFields().then(e=>{var i={strategy_ids:l,cos_ratio:Number(e.cos_ratio),cos_ratio_info:{cos_ratio_typ
// CITE 1598_ba00bc86b5.js @423904 case N.ON.BATCH_EDIT_COS_RATIO:ej({resolve:r,reject:s,id:i});break;default:s()}}).then(()=>!0).catch(()=>!1);E.t.changeStatus(!0),r&&ea((0,l._)({},eo))}),function(e,t){return i.apply(this,arguments)})
//   The Content-Type is application/json exactly, no charset (promotion-write-common.mjs header). One strategy is the row edit, several are the batch: decided by how many were
//   GIVEN (a batch with one strategy left after the checks is still sent as the batch).
//
// WHICH STRATEGIES OFFER IT (the page's own switches: a strategy that does not is BLOCKED here and never sent). The drawer disables a row's edit icon when the strategy is of kind 4, has
// a stepped commission (cos_type 2), has ended or is not yet in effect (status 2 or above), shows 编辑 greyed out, or offers 恢复推广 (it is closed):
// CITE 1598_ba00bc86b5.js @377536 y=4===r||2===_||c>=2||(null==b?void 0:b.is_grey)||(null===(l=t.operations)||void 0===l?void 0:l.findIndex(e=>e.type===P.RECOVER_PROMOTE))!==-1;return(0,o.jsx)(C.Z,{higher_cos_hover:u,higer_priority_cos_ratio:s,cos_type:_,cos_ratio:x,ladder_cos_ratio:f,showEditIcon:2!==c,isEditDisabled:y,toolTipTitle
//   and enables the batch only when EVERY selected strategy has a commission set (cos_ratio above -1), no close pending (is_next_day_close, is_one_day_close), no activity_info, a
//   fixed or a double commission (cos_ratio_type 1 or 3) and is in effect (status 1):
// CITE 1598_ba00bc86b5.js @417208 F=e=>e.every(e=>{var i,t,n,l=null!==(n=null==e?void 0:null===(i=e.cos_ratio)||void 0===i?void 0:i.cos_ratio)&&void 0!==n?n:-1,o=!!(null==e?void 0:e.is_next_day_close),a=!!(null==e?void 0:e.is_one_day_close),r=!!(null==e?void 0:e.activity_info),s=[f.CosRatioType.normal,f.CosRatioType.ad_double_cos].i
// CITE 1598_ba00bc86b5.js @427182 key:"batch_edit_ratio",disabled:!F(eh),disabledTip:"已选商品中，包含全部达人佣金策略即将到期/已关闭/已失效的商品，或是参与了限制调佣的活动，或包含多种佣金类型，暂不支持批量设置",action:()=>{(0,Z.HK)("click_button",{button_for:"批量编辑佣金率",page_name:"推广策略列表"}),eT(N.ON.BATCH_EDIT_COS_RATIO,eE.current)},onRemoveDisabledItems:()=>{var e=eh.filt
//   A DESIGNATED-creator strategy (valid_kol_range 2) is REFUSED on top of these switches: it names its creators, so a commission change reaches them, the page has flows of its own
//   for that kind (promotion-strategy-common.mjs, `designatedRefusal`, says which and cites them) and none of them is modelled here; nothing is sent for it. The all-creator strategy and the
//   condition-circle ones are changed as the switches above allow.
//   This command applies the rules of the form it sends: the single edit's for one strategy given, the batch's for several. It does not switch a strategy's commission kind (the modal
//   can): a fixed one is set with --to, a double one with --to and --ad-to (or "N/M"), and only strategies that already are of that kind.
//
// WHAT THE PAGE CHECKS BEFORE IT SENDS. The batch modal takes a whole number from 1 to 50 (promotion-cos-ratio.mjs cites it). The single-edit modal takes the range of the PRODUCT'S own
// limits (allKolCosLimit: lower_limit .. upper_limit; its own default upper bound is 100) and a whole number; while the strategy belongs to an activity that limits commission changes it
// refuses a LOWER commission than the current one with the activity's own message; it warns (not refuses) when one change lowers the commission by more than 5 points:
// CITE 5986_efb1901292.js @9456 M=o=>[{validator:(e,t)=>{var{minCosRatio:a,maxCosRatio:i,allowDecimal:r,activityInfo:s,itemData:n}=o;return null==t?Promise.reject(Error("请填写佣金率")):isNaN(t)?Promise.reject(Error("请输入数字")):t<a||t>i?Promise.reject(Error("请输入".concat
//   This tool reads no per-product limit (no answer of that request with product ids was ever seen): it holds every value to a whole number from 1 to 50 as ITS OWN bound (the batch
//   modal's), and the platform decides the rest.
//
// THE ANSWER: the page reads nothing from the single edit's (it toasts by the size of the change and refreshes), so a clean answer is acknowledgement only and the read-back decides;
// the batch answers data.success_num — how many strategies were changed, naming none (promotion-write-common.mjs parseAnswer). Success is `st` 0.
//
// UNITS AND TIMING (the page's own words): a whole percent; an INCREASE takes effect at once, a DECREASE at 00:00 the next day:
// CITE 1598_ba00bc86b5.js @416965 c?d.ZP.success("上调佣金率成功，即时生效"):s?d.ZP.warning("下调佣金率成功，将于次日0点生效"):d.ZP.success("修改成功")},F=e=>e.every(e=>{var i,t,n,l=null!==(n=null==e?void 0:null===(i=e.cos_ratio)||void 0===i?void 0:i.cos_ratio)&&vo
//   So a read-back right after a decrease is EXPECTED to still show the old value (ACCEPTED_UNVERIFIED, never a failure; read it again after 00:00). A strategy with a pending
//   adjustment is shown by the page with the texts `edit_cos_text` / `edit_cos_text_ad` ("最新调整…（待生效）") — the component reads them by truthiness:
// CITE 1290_ad78ffffaa.js @9309 f=e=>{var{edit_cos:t,future_cos_text:i,future_cos_hover:n,edit_cos_ad:o}=e;return o?(0,l.jsxs)("div",{style:{display:"flex",alignItems:"center",justifyContent:"end"},"data-react-components":"src/components/activity/cos-ratio-display.tsx_PendingEffect",children:[(0,l.jsx)("span",{className:"extra-tip
//   This command reports them (the row's pendingCos / pendingCosAd, never seen non-empty) and does NOT send a value to a strategy that already reads it while an adjustment is pending
//   (whether that cancels the adjustment was never seen). The row's own `cos_ratio` is what the read-back compares; a pending adjustment does not change it.
//
// READ-BACK: the drawer's list again (`buyin promotion-strategy-state`): the strategy's commission in the requested kind — "N" (fixed) or "N/M" (double: 日常 / 投放期) — with the
// strategy's status, kind and commission type watched (a change of those is CHANGED_WITH_SIDE_EFFECT). A missing row is not a value here: the strategy was not deleted by this write.
// RESTORE: the same command with --to <the value it read before> and --from <the value it wrote>; one request sets ONE value, so targets that read different values go back in
// different runs: the result's `restoreAgreements` are that, one per value, each accepted as --agreement together with the same --product. A DECREASE IS SCHEDULED, NOT APPLIED: a
// restore of an increase is a decrease and is scheduled the same way; whether sending the current value again cancels a scheduled decrease was never seen.

import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, COMMISSION_BASIS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS,
    approvedCommission, commissionInRange, commissionValueText, editAllRequest, oneCommissionValue, parseCommissionValue, restoreAgreements, strategyEditRequest,
} from './promotion-write-common.mjs';
import {
    KINDS_HELP, OP, STRATEGY_MAX_TARGETS, designatedRefusal, readStrategyValueTargets, runStrategyWrite, strategyWords,
} from './promotion-strategy-common.mjs';

export const options = {
    product: { type: 'string' }, id: { type: 'string' }, to: { type: 'string' }, 'ad-to': { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-strategy-cos-ratio — set the commission of strategies of one promoted product (WRITE: a preview unless --execute)

  --product <id>       the product whose strategies these are (digits), as "buyin delivered-products" prints it (productId)
  --id <ids>           strategy ids (digits, comma separated, at most ${STRATEGY_MAX_TARGETS}), as "buyin promotion-strategy-state --product <id>" prints them (strategyId)
  --to <n>             the commission, a whole number from 1 to 50 (this tool's own bound); one value for every target. With --ad-to it is the double commission's daily value (日常佣金)
  --ad-to <n>          the double commission's second value (投放期佣金率), a whole number from 1 to 50: sets a 双佣金 (only strategies that already carry one; "N/M" in --to does the same)
  --from <n>           optional: the commission you approved as the current one — a target that no longer reads it is not written (STATE_CONFLICT); a double one is "N/M"
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "25" or "25/30", "from": "22" or "22/28"')}  (--product is still given)
${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品 › 查看 › 策略 — "修改佣金率" of one strategy (the page's StrategyEdit) or "批量设置佣金率" of several selected strategies (its BatchEditAllCos). The
main table's own "批量调整固定佣金 / 批量调整双佣金" on the all-creator strategy of several products is "buyin promotion-cos-ratio". This command changes the commission of a strategy
that exists; it creates, closes and deletes nothing.
${KINDS_HELP}
What it does: reads the product's strategies (the drawer's list, all pages up to 250 strategies), then — with --execute — reads them once more, sends ONE request and reads the list
back. ONE strategy given: POST /pc/api/strategy/edit { strategy_id, is_check_swap, cos_ratio, cos_ratio_info }; several: POST /pc/api/strategy/edit_all { strategy_ids, cos_ratio,
cos_ratio_info } (the batch: every strategy must be in effect with no close pending and no activity, the page's own rule). A strategy is written only where the page offers the edit:
in effect (status 1), a fixed commission that is set (or, with --ad-to, a double one), not stepped, not closed, 编辑 not greyed out. It does not switch a strategy between fixed and
double. A current value outside 1-50 is refused because this command could not put it back.
Timing (the page's words): an increase takes effect at once (上调佣金率成功，即时生效), a decrease at 00:00 the next day (下调佣金率成功，将于次日0点生效): right after a decrease the list
still shows the old value (ACCEPTED_UNVERIFIED, not a failure; read it again after 00:00). A strategy that shows a pending adjustment (pendingCos) and already reads the requested value
is not sent: whether re-sending cancels the adjustment was never seen. The page warns when one change lowers a commission by more than 5 points (the product is labelled in the
selection square); that is printed, not enforced.
Restore: the same command with --to <the value it read before> and --from <the value it wrote>. One request sets one value, so targets that read different values go back in different
runs: the result's restoreAgreements are that, one per value. A restore of an increase is a decrease and is scheduled the same way.
The value is printed as "N" (fixed) or "N/M" (double: 日常 / 投放期), the platform's numbers (whole percent on the page).
Not enforced here (the platform decides): the product's own range (allKolCosLimit), the low-commission minimum, an activity's limit. Not verified: the requests themselves, the strategy
list (no answer was ever seen: the row contract is the page's code), the double commission's second value as a read-back field, what a pending adjustment looks like in the list.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

/** The strategy's commission in the requested kind as the text a read shows: "25", "25/30", or a parenthesised note when the row cannot say. */
function commissionTextOf(s, dual) {
    if (s.cosRatio === null) return '(the row carries no cos_ratio.cos_ratio)';
    if (!dual) return String(s.cosRatio);
    return s.ladderCosRatio === null ? `(${s.cosRatio}; the row carries no cos_ratio.ladder_cos_ratio)` : `${s.cosRatio}/${s.ladderCosRatio}`;
}

const pendingOf = (s) => (s.pendingCos !== null || s.pendingCosAd !== null
    ? `edit_cos_text ${s.pendingCos === null ? 'absent' : JSON.stringify(s.pendingCos)}${s.pendingCosAd === null ? '' : `, edit_cos_text_ad ${JSON.stringify(s.pendingCosAd)}`}` : null);

const KIND_NOTE = {
    1: 'the all-creator strategy',
    2: 'a designated-creator strategy: the commission applies to its named creators (the page reads this strategy\'s limits from orien_kol_cos_ratio_limit; this tool reads no limit, the platform decides)',
    3: 'a condition-circle strategy',
};

export async function run(opts, ctx) {
    const { productId, given } = readStrategyValueTargets(opts, { extraOptions: ['ad-to'] });
    const targets = given.map((x) => ({
        id: x.id,
        to: parseCommissionValue(x.to, opts.agreement === undefined ? opts['ad-to'] : undefined, `target ${x.id}: to`, { basis: COMMISSION_BASIS.strategy }),
        from: approvedCommission(x.from, `target ${x.id}`),
    }));
    const to = oneCommissionValue(targets);
    const dual = to.ad !== null;
    const single = targets.length === 1; // the row edit (strategy/edit) or the batch (strategy/edit_all): the page's two forms
    const desired = commissionValueText(to);
    return runStrategyWrite({
        command: 'promotion-strategy-cos-ratio', endpointName: single ? 'strategy/edit' : 'strategy/edit_all', answer: single ? 'strategy_edit' : 'edit_all', productId, targets,
        maxTargets: single ? 1 : STRATEGY_MAX_TARGETS, restorable: true,
        stateText: (s) => commissionTextOf(s, dual), watchFields: ['status', 'kind', 'cosRatioType'],
        evaluate(s, target) {
            const current = commissionTextOf(s, dual);
            const pending = pendingOf(s);
            // "Already at the requested value" is a statement about the requested KIND of commission too: a double strategy whose daily value happens to be the requested fixed one is not.
            const noChange = s.cosRatioType === (dual ? 3 : 1) && current === desired && (target.from === null || target.from === current) && pending === null;
            const blocked = [];
            // a strategy that names its creators is outside this loop (promotion-strategy-common.mjs says why)
            const designated = designatedRefusal(s.kind, 'change its commission', { instead: 'use "buyin promotion-strategy-edit-designated --product <product id> --id <strategy id> --to <commission>", which changes a designated strategy the way the page\'s edit page does' });
            if (designated !== null) blocked.push(designated);
            // which commission kind the strategy has (this command does not switch it)
            if (s.cosRatioType === null) blocked.push('the row does not say its commission type (cos_ratio.cos_ratio_type), so it cannot be told what kind of commission it is');
            else if (s.cosRatioType !== 1 && s.cosRatioType !== 3) blocked.push(`the commission type is ${s.cosRatioType}, neither fixed (1) nor double (3): the page's edit and batch do not cover it`);
            else if (!dual && s.cosRatioType !== 1) blocked.push(`the commission type is ${s.cosRatioType}, not fixed (1): the modal can switch it, this command does not (use --ad-to for a double commission)`);
            else if (dual && s.cosRatioType !== 3) blocked.push(`the commission type is ${s.cosRatioType}, not double (3): the modal can switch it, this command does not`);
            if (s.cosRatio === null) blocked.push('the row carries no commission (cos_ratio.cos_ratio): there is nothing to change or to put back');
            else if (!commissionInRange(s.cosRatio)) blocked.push(`the current commission (${s.cosRatio}) is not a whole number from 1 to 50, which is all this command accepts: it could not be put back with it, so it is not changed`);
            if (dual && s.cosRatio !== null) {
                if (s.ladderCosRatio === null) blocked.push('the row does not carry the double commission\'s second value (cos_ratio.ladder_cos_ratio), so a change could be neither checked nor undone');
                else if (!commissionInRange(s.ladderCosRatio)) blocked.push(`the current second value (${s.ladderCosRatio}) is not a whole number from 1 to 50: it could not be put back with this command, so it is not changed`);
            }
            // the page's switches of the form that is sent (see the header)
            if (s.status !== 1) blocked.push(`${s.status >= 2 ? 'the page disables the edit from status 2 on' : 'the page offers this for a strategy in effect (status 1)'}: ${strategyWords(s)}`);
            if (single) {
                if (s.kind === 4) blocked.push('valid_kol_range 4: the page disables the edit');
                if (s.cosType === 2) blocked.push('cos_type 2, a stepped commission: the page disables the edit');
                if (s.grey.includes(3)) blocked.push('the row shows 编辑 greyed out: the page disables the edit');
                if (s.operations.some((o) => o.type === OP.RECOVER)) blocked.push('the row offers 恢复推广 (the strategy is closed): the page disables the edit');
            } else {
                if (s.isNextDayClose) blocked.push('a close is pending (is_next_day_close): the page\'s batch does not offer it');
                if (s.isOneDayClose) blocked.push('is_one_day_close is set: the page\'s batch does not offer it');
                if (s.hasActivity) blocked.push('the row carries activity_info: the page\'s batch does not offer it');
            }
            if (pending !== null && current === desired) blocked.push(`the row already reads ${desired} but shows a pending adjustment (${pending}): whether sending the value again cancels it was never seen, so nothing is sent`);
            const notes = [];
            if (s.kind !== null && Object.hasOwn(KIND_NOTE, s.kind)) notes.push(KIND_NOTE[s.kind]);
            if (pending !== null) notes.push(`a pending adjustment is shown (${pending}); the page labels it 最新调整…（待生效）`);
            if (single && s.hasActivity) notes.push('the row carries activity_info: the modal refuses a LOWER commission than the current one while the strategy belongs to an activity that limits changes (the platform decides)');
            if (single && (s.isNextDayClose || s.isOneDayClose)) notes.push('a close is pending on the row');
            const decreasing = s.cosRatio !== null && to.daily < s.cosRatio;
            const timing = decreasing
                ? `A decrease takes effect at 00:00 the next day (the page's own text): the list right after the write is expected to still show the old value (ACCEPTED_UNVERIFIED, not a failure)${s.cosRatio - to.daily > 5 ? '; the page also warns that a single decrease of more than 5 points labels the product in the selection square' : ''}`
                : s.cosRatio !== null && to.daily > s.cosRatio ? 'An increase takes effect at once (the page\'s own text)' : '';
            const adTiming = dual && s.ladderCosRatio !== null && to.ad !== s.ladderCosRatio ? 'the page does not say when a change of the second value takes effect' : '';
            const words = [timing, adTiming, ...notes].filter((x) => x !== '').join('; ').replace(/^./, (c) => c.toUpperCase());
            return {
                desired, noChange, blocked: noChange ? [] : blocked,
                previewDetail: !noChange && blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${strategyWords(s)})`
                    : `${strategyWords(s)}, ${dual ? 'double' : 'fixed'} commission ${current} -> ${desired}${words === '' ? '' : `. ${words}`}`,
                watched: { status: s.status, kind: s.kind, cosRatioType: s.cosRatioType },
            };
        },
        request: (strategyIds) => (single ? strategyEditRequest(strategyIds[0], to.daily, to.ad) : editAllRequest(strategyIds, to.daily, to.ad)),
        extra: (read, run, observed) => {
            const decreasing = targets.some((x) => (read.byId.get(x.id) ?? []).some((s) => s.cosRatio !== null && to.daily < s.cosRatio));
            const pendingNow = observed === null ? [] : [...observed].filter(([, s]) => s !== null && (s.pendingCos !== null || s.pendingCosAd !== null))
                .map(([strategyId, s]) => ({ strategyId, pendingCos: s.pendingCos, pendingCosAd: s.pendingCosAd }));
            return {
                ...(decreasing ? { scheduledDecrease: 'a decrease takes effect at 00:00 the next day: until then the list shows the old value, and a restore run the same day is another scheduled change, not a cancellation' } : {}),
                ...(pendingNow.length > 0 ? { pendingAfterWrite: pendingNow } : {}),
                ...(run.restore.length > 0 ? { restoreAgreements: restoreAgreements(run.restore) } : {}),
            };
        },
    }, opts, ctx);
}
