// `buyin promotion-cos-ratio`: set the commission of the all-creator strategy of promoted products, on the 推广管理 page ("批量调整固定佣金" and
// "批量调整双佣金"). Function BY-04. AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified OFFLINE against a fake
// platform that answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform
// (not really executed, not read back on a real object). Evidence grade B: the request as the page's own front-end code builds it (bundle store, read
// offline 2026-09-29); nothing of it has been captured on the wire.
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js unless another file is named; every CITE line below is checked against the bundle store)
//   POST /pc/api/strategy/edit_all, Content-Type application/json, body
//     { strategy_ids: [<strategy_id of each selected row>], cos_ratio: N, cos_ratio_info: { cos_ratio_type, cos_ratio: N, ladder_cos_ratio } }
//   The modal builds it for two kinds of commission: 固定佣金 (cos_ratio_type 1, ladder_cos_ratio 0) and 双佣金 (cos_ratio_type 3: 日常佣金 cos_ratio and
//   投放期佣金率 ladder_cos_ratio, both 1-50). --to N sets the fixed one; --to N --ad-to M the double one.
// CITE 1598_ba00bc86b5.js @135840 {strategy_ids:m,cos_ratio:Number(e.cos_ratio)};t.cos_ratio_info={cos_ratio_type:Number(e.cos_ratio_type),cos_ratio:Number(e.cos_ratio),ladder_cos_ratio:3===E?Number(e.ladder_cos_ratio):0};var{data:n}=yield h.buyin_plan_api_serviceClient.BatchEditAllCos(t),l=m.length-(null!==(i=nu
//   The strategy ids ARE the rows' strategy_id (19-digit texts); a row without one would send "" — this command refuses such a row instead.
// CITE 1598_ba00bc86b5.js @345137 id:[B.tw.BATCH_EDIT_COS_RATIO,B.tw.BATCH_EDIT_DOUBLE_COS_RATIO].includes(null==en?void 0:en.type)?null===(ee=(null==en?void 0:en.data)||[])||void 0===ee?void 0:ee.map(e=>e.strategy_id||""):[]}),(0,a.jsx)(f.Z,{visible:(null==en?voi
// CITE smallShop_14614dd942.js @3374261 BatchEditAllCos(t,n){let r=`${this.uriPrefix}/pc/api/strategy/edit_all`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}StrategyEdit(
//   The Content-Type is application/json exactly, no charset:
// CITE smallShop_14614dd942.js @2813611 let i={"Content-Type":"application/json"},o="GET";function a
//
// WHAT THE PAGE CHECKS BEFORE IT SENDS (format constraints, cited; nothing else is enforced here)
//   the value is an integer from 1 to 50 (the ratio modal, and the single-ratio modal):
// CITE 1598_ba00bc86b5.js @135231 var t=Number(i);return Number.isInteger(t)?t<1||t>50?Promise.reject(Error("佣金率范围1%-50%，下调佣金率生效时间为次日0点，请
// CITE 1598_ba00bc86b5.js @142799 i=!isNaN(e)&&e>=1&&e<=50&&Math.floor(e)===e;if(m(i),!i)return Promise.resolve(!1);if(!Array.isArray(u))return
//   at most 50 rows are selected at once:
// CITE 1598_ba00bc86b5.js @248801 ig=e=>{var i;return eU.length>=50&&!iv.includes(e[B.Li[ey]])||ey===P.jT.DELIVERED&&(0,d.isEqual)(e4.status,[6,1])&&!(null===(i=e.remove_reason)||void 0===i?void 0:i.can_re_open)||ey===P.jT.UNDELIVERED
//   which rows offer the fixed action ("all_kol_cos"): status 2 (推广中), a fixed commission (all_cos_ratio_type 1) that is set (cos_ratio > -1), no close pending
//   (is_next_day_close, is_one_day_close), no activity_info. The double action ("all_kol_double_cos") is the same with all_cos_ratio_type 3. A row that does not
//   offer it is BLOCKED here (never sent); these are the page's own switches. The modal can also switch a row's type in its form; this command does not.
// CITE 1598_ba00bc86b5.js @250084 case"all_kol_cos":var m,h=null==i?void 0:i.cos_ratio,v=!!(null==i?void 0:i.is_next_day_close),x=!!(null==i?void 0:i.is_one_day_close),g=!!(null==i?void 0:i.activity_info),f=(null==i?void 0:null===(m=i.cos_info)||void 0===m?void 0:m.all_cos_ratio_type)===1,b=2===i.status;return h>-1&&!v&&!x&&!g&&f&&b
// CITE 1598_ba00bc86b5.js @250385 case"all_kol_double_cos":var y,j=null==i?void 0:i.cos_ratio,Z=!!(null==i?void 0:i.is_next_day_close),w=!!(null==i?void 0:i.is_one_day_close),C=!!(null==i?void 0:i.activity_info),k=(null==i?void 0:null===(y=i.cos_info)||void 0===y?void 0:y.all_cos_ratio_type)===3,N=2===i.status;return j>-1&&!Z&&!w&
//   The double commission's second value is what the page reads as cos_info.cos_ratio_ad (no captured row carries it: every captured row is a fixed commission):
// CITE 1598_ba00bc86b5.js @326567 Z,w,C,{all_cos_ratio_type:k}=(null==en?void 0:null===(i=en.data)||void 0===i?void 0:i.cos_info)||{},{cos_ratio_ad:N}=(null==en?void 0:null===(t=en.data)||void 0===t?void 0:t.cos_info)||{};et===E.jT.EXCLUSIVE&&(k=(null==en?void 0:null===(x=e
//   What the page also enforces and this command does NOT check (the platform decides): a per-product range from allKolCosLimit, and a low-commission minimum
//   (a value below the row's low_cos_limit is rejected while the shop is in its low-commission period). The row's minimum is shown in the preview when it is
//   above the requested value.
//
// THE ANSWER (how the page reads it): data.success_num, a COUNT of the strategies changed. The answer names no failed id, so a count below the number
// asked leaves every target INDETERMINATE (the read-back then decides) and a count equal to it is acknowledgement only. Success is `st` 0.
// CITE 1598_ba00bc86b5.js @136077 BatchEditAllCos(t),l=m.length-(null!==(i=null==n?void 0:n.success_num)&&void 0!==i?i:0);return l?c.ZP.error("".concat(null==n?void 0:n.succe
// CITE smallShop_14614dd942.js @3952426 M=(t,n)=>{if((null==t?void 0:t.data)&&(null==t?void 0:null===(r=t.data)||void 0===r?void 0:r.st)===0)return null==t?void 0:t.data;var r,i,o,a,u,s,c,l,
//
// UNITS AND TIMING (the page's own words): the value is a whole percent (1%-50%); an increase takes effect at once, a decrease at 00:00 the next day.
// A read-back right after a decrease is therefore EXPECTED to still show the old value (ACCEPTED_UNVERIFIED, never a failure). The page says nothing about
// when a change of the double commission's second value takes effect.
// CITE 1598_ba00bc86b5.js @143931 help:"佣金率范围1%-50%，上调佣金率即时生效；下调佣金率将在
//   Every captured main-table row (2 answers) has a whole-number cos_ratio from 1 to 50: consistent with whole percent, not shown by an answer.
//   Not verified: that the read-back field (cos_ratio) is the one this write changes, whether a pending decrease shows anywhere in the row, the
//   double commission's read-back field (cos_info.cos_ratio_ad: read from the page's code, on no captured row).
//
// A DECREASE IS SCHEDULED, NOT APPLIED. Until 00:00 the row keeps showing the old value, so the VALUE cannot tell "nothing scheduled" from "a decrease
// scheduled": a restore written from a decrease's run finds the row at the value it wants to go back to, which is NOT proof that the decrease was cancelled.
// With --from (the approved current value) such a restore is refused as a baseline conflict instead of being called "no change"; whether sending the current
// value again cancels a scheduled decrease has never been seen. The restore of an INCREASE is a decrease and is scheduled the same way.
// THE PAGE'S OWN MARKER OF A PENDING ADJUSTMENT: the commission cell shows "最新调整…（待生效）" when the row's `cos_info.edit_cos` (or `edit_cos_ad`, the double commission's) is truthy
// — the same component the strategy drawer uses (promotion-strategy-cos-ratio.mjs cites it). Every captured row has edit_cos "" and none has edit_cos_ad (73 rows), so a non-empty
// marker was never seen and its wording is unknown; the row reader keeps it as text (pendingCos / pendingCosAd, read by truthiness, never refused for its type). This command
// prints it, reports it after the write (`pendingAfterWrite`) and does NOT send a value to a row that already reads it while an adjustment is pending ("no change" would be false,
// and what re-sending does to the adjustment was never seen).
// CITE 4318_d53e11fdac.js @230139 dit_cos:c,edit_cos_ad:u,all_cos_ratio_type:m,cos_ratio_ad:p,cos_ratio_level:x,similar_prd_count:g,cos_ratio_sug_ad:h}=n,v=(Number(o)<Number(t)||Number(p)<Number(h))&&l&&!c;return(0,r.jsx)(H.Z,{higher_cos_hover:_,higer_priority_cos_ratio:s,cos_type:m,cos_ratio:o,ladder_cos_ratio:p,cos_ratio_ad:p,show
// CITE 1290_ad78ffffaa.js @9309 f=e=>{var{edit_cos:t,future_cos_text:i,future_cos_hover:n,edit_cos_ad:o}=e;return o?(0,l.jsxs)("div",{style:{display:"flex",alignItems:"center",justifyContent:"end"},"data-react-components":"src/components/activity/cos-ratio-display.tsx_PendingEffect",children:[(0,l.jsx)("span",{className:"extra-tip
// "No change needed" also needs the requested KIND: a double row (all_cos_ratio_type 3) whose daily value is the fixed value asked for is not at it.
//
// READ-BACK: `buyin delivered-products` main table (cos_ratio, strategy_id, cos_info.cos_ratio_ad), found by product id (promotion-write-common.mjs).
// RESTORE: the same command with --to <the value it read before> and --from <the value it wrote>. One request sets ONE value, so targets that read different values
// before need one run each: the result's `restore` list (targetId, to, from — the shape every write of the project reports) is therefore NOT itself an agreement, and
// `restoreAgreements` is: one agreement ({ targets: [{ id, to, from }] }) per value to go back to, each accepted by this command as --agreement. A double commission is
// written "N/M" (daily/second value).

import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, MAX_TARGETS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS,
    approvedCommission, commissionInRange, commissionValueText, editAllRequest, oneCommissionValue, parseCommissionValue, readTargetInput, restoreAgreements, runPromotionWrite,
    statusWords,
} from './promotion-write-common.mjs';

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, 'ad-to': { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-cos-ratio — set the commission of the all-creator strategy of promoted products (WRITE: a preview unless --execute)

  --id <ids>           product ids (digits, comma separated, at most ${MAX_TARGETS}), as "buyin delivered-products" prints them (productId)
  --to <n>             the commission, a whole number from 1 to 50 (whole percent: the page's own check); one value for every target.
                       With --ad-to it is the double commission's daily value (日常佣金)
  --ad-to <n>          the double commission's second value (投放期佣金率), a whole number from 1 to 50: sets a 双佣金 (only rows that already carry one)
  --from <n>           optional: the commission you approved as the current one — a target that no longer reads it is not written (STATE_CONFLICT);
                       with several ids it is the approved current value of each of them (an agreement can give each its own); a double one is "N/M"
${AGREEMENT_HELP}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品, "批量调整固定佣金" (fixed) / "批量调整双佣金" (double) — the page's BatchEditAllCos.
What it changes: the commission of the all-creator strategy of each product (its row's strategy_id). A row is written only where the page offers the
action: 推广中 (status 2), a fixed commission that is set (or, with --ad-to, a double commission), no close pending, no activity; a current value outside 1-50 is
refused because this command could not put it back.
What it does: reads the target rows (one request), then — with --execute — reads them once more, sends ONE request, POST /pc/api/strategy/edit_all
{ strategy_ids, cos_ratio, cos_ratio_info: { cos_ratio_type, cos_ratio, ladder_cos_ratio } }, and reads the rows back. An increase takes effect at once; a
decrease at 00:00 the next day (the page's words), so its read-back right after may still show the old value (ACCEPTED_UNVERIFIED — not a failure; read the
row again after 00:00). The answer only counts the strategies changed, it names none.
A decrease is SCHEDULED: until 00:00 the row keeps showing the old value, so a restore (--to <old> --from <new>) run the same day is refused as a baseline
conflict and cannot cancel it; whether re-sending the current value cancels a scheduled decrease is not known. A row that shows a pending adjustment (cos_info.edit_cos, the
page's 最新调整…（待生效）; never seen non-empty) and already reads the requested value is not sent, and the marker is reported after the write (pendingAfterWrite).
Restore: the same command with --to <the value it read before> and --from <the value it wrote>. One request sets one value, so targets that read different values
go back in different runs: the result's \`restore\` list names each target "targetId" and may hold several values, so it is not itself an agreement, but
\`restoreAgreements\` is: one per value to go back to, each { "targets": [ { "id", "to", "from" } ] } and each accepted by this command as --agreement <file>.
Not enforced here (the platform decides): a per-product range, the low-commission minimum. Not verified: the request itself, the double commission (no such row
was captured), the product_info filter.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    const given = readTargetInput(opts, { hasValue: true, extraOptions: ['ad-to'] });
    const targets = given.map((x) => ({ id: x.id, to: parseCommissionValue(x.to, opts.agreement === undefined ? opts['ad-to'] : undefined, `target ${x.id}: to`), from: approvedCommission(x.from, `target ${x.id}`) }));
    const to = oneCommissionValue(targets);
    const dual = to.ad !== null;
    return runPromotionWrite({
        command: 'promotion-cos-ratio', endpointName: 'strategy/edit_all', answerKey: 'strategy_id', answer: () => 'edit_all',
        maxTargets: MAX_TARGETS, restorable: true, targets,
        platformId: (s) => s.strategyId,
        evaluate(s, target) {
            const rowValue = dual ? (s.cosRatioAd === null ? null : `${s.cosRatio}/${s.cosRatioAd}`) : String(s.cosRatio);
            const current = rowValue ?? `(${s.cosRatio}; the row carries no cos_info.cos_ratio_ad)`;
            const desired = commissionValueText(to);
            // Already at the requested value — but not when the approved baseline says the row was somewhere else: a decrease is scheduled, not applied, so a row
            // that shows the value a restore wants is NOT proof that it was restored; that case is a baseline conflict (STATE_CONFLICT), never "no change".
            // A row that shows a pending adjustment (cos_info.edit_cos, the page's 最新调整…（待生效）) is not "at" the requested value even when it reads it: it is scheduled to change.
            const pending = s.pendingCos !== null || s.pendingCosAd !== null
                ? `edit_cos ${s.pendingCos === null ? 'absent' : JSON.stringify(s.pendingCos)}${s.pendingCosAd === null ? '' : `, edit_cos_ad ${JSON.stringify(s.pendingCosAd)}`}` : null;
            const noChange = s.cosRatioType === (dual ? 3 : 1) && rowValue === desired && (target.from === null || target.from === rowValue) && pending === null;
            const blocked = [];
            if (s.status !== 2) blocked.push(`${statusWords(s.status)}: the page offers this only for 推广中 (status 2)`);
            if (s.isNextDayClose === true) blocked.push('a close is pending (is_next_day_close): the page does not offer it');
            if (s.isOneDayClose === true) blocked.push('is_one_day_close is set: the page does not offer it');
            if (s.hasActivity) blocked.push('the row carries activity_info: the page does not offer it');
            if (s.cosRatioType === null) blocked.push('the row does not say its commission type (cos_info.all_cos_ratio_type), so it cannot be told what kind of commission it is');
            else if (!dual && s.cosRatioType !== 1) blocked.push(`the commission type is ${s.cosRatioType}, not fixed (1): the page's double-commission action is for type 3 (use --ad-to)`);
            else if (dual && s.cosRatioType !== 3) blocked.push(`the commission type is ${s.cosRatioType}, not double (3): the page's 批量调整双佣金 is offered only for a double commission`);
            if (!(s.cosRatio > -1)) blocked.push('no commission is set on the row (cos_ratio below 0)');
            else if (!commissionInRange(s.cosRatio)) blocked.push(`the row's current commission (${s.cosRatio}) is not a whole number from 1 to 50, which is all this command accepts: it could not be put back with it, so it is not changed`);
            if (dual) {
                if (s.cosRatioAd === null) blocked.push('the row does not carry the double commission\'s second value (cos_info.cos_ratio_ad), so a change could be neither checked nor undone');
                else if (!commissionInRange(s.cosRatioAd)) blocked.push(`the row's current second value (${s.cosRatioAd}) is not a whole number from 1 to 50: it could not be put back with this command, so it is not changed`);
            }
            if (pending !== null && rowValue === desired) blocked.push(`the row already reads ${desired} but shows a pending adjustment (${pending}): whether sending the value again cancels it was never seen, so nothing is sent`);
            if (s.strategyId === null) blocked.push('the row has no strategy_id: the request would have nothing to name');
            else if (s.allStrategyId !== null && s.allStrategyId !== s.strategyId) blocked.push('strategy_id differs from strategy_info.all_strategy_id (they were the same on every captured row): which strategy the commission belongs to is unclear');
            const where = `strategy ${s.strategyId ?? '(none)'}, ${statusWords(s.status)}, ${dual ? 'double' : 'fixed'} commission ${rowValue ?? s.cosRatio}`;
            const lowest = s.lowCosLimit !== null && s.lowCosLimit > to.daily
                ? `. The row's low-commission minimum is ${s.lowCosLimit}: the page rejects a lower commission while the shop is in its low-commission period; this command does not check that` : '';
            const timing = to.daily < s.cosRatio
                ? '. A decrease takes effect at 00:00 the next day (the page\'s own text): the read-back right after the write is expected to still show the old value (ACCEPTED_UNVERIFIED, not a failure), and it cannot be cancelled with this command'
                : to.daily > s.cosRatio ? '. An increase takes effect at once (the page\'s own text)' : '';
            const adTiming = dual && s.cosRatioAd !== null && to.ad !== s.cosRatioAd ? '. The page does not say when a change of the second value takes effect' : '';
            const pendingNote = pending !== null ? `. A pending adjustment is shown on the row (${pending}); the page labels it 最新调整…（待生效）` : '';
            return {
                current, desired, noChange, blocked: noChange ? [] : blocked,
                previewDetail: !noChange && blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${where})` : `${where} -> ${desired}${timing}${adTiming}${lowest}${pendingNote}`,
                watched: { status: s.status, promotionId: s.promotionId, strategyId: s.strategyId, cosRatioType: s.cosRatioType, isNextDayClose: s.isNextDayClose, isOneDayClose: s.isOneDayClose },
            };
        },
        readValue: (s) => (dual ? (s.cosRatioAd === null ? null : `${s.cosRatio}/${s.cosRatioAd}`) : s.cosRatio),
        // The read-back waits only for a change that shows at once and does not show yet: a raise of the daily value. A decrease is scheduled for 00:00 (the row shows the old value and,
        // seen on 2026-10-21, a pending marker: cos_info.edit_cos "5%"), a row that shows a pending marker has its answer already, and a change of the second value has no known timing.
        settled: (s, plan) => {
            if (s.pendingCos !== null || s.pendingCosAd !== null) return true;
            const shown = dual ? (s.cosRatioAd === null ? null : `${s.cosRatio}/${s.cosRatioAd}`) : String(s.cosRatio);
            if (shown === commissionValueText(to)) return true;
            const before = Number(String(plan.current).split('/')[0]);
            return !(Number.isFinite(before) && to.daily > before);
        },
        watchFields: ['status', 'promotionId', 'strategyId', 'cosRatioType', 'isNextDayClose', 'isOneDayClose'],
        request: (strategyIds) => editAllRequest(strategyIds, to.daily, to.ad),
        extra: (read, run, observed) => {
            const decreasing = targets.some((x) => (read.byProduct.get(x.id) ?? []).some((s) => to.daily < s.cosRatio));
            const pendingNow = observed === null ? [] : [...observed].filter(([, s]) => s !== null && (s.pendingCos !== null || s.pendingCosAd !== null))
                .map(([productId, s]) => ({ productId, pendingCos: s.pendingCos, pendingCosAd: s.pendingCosAd }));
            return {
                ...(decreasing ? { scheduledDecrease: 'a decrease takes effect at 00:00 the next day: until then the row shows the old value, the restore list below cannot cancel it, and a restore run the same day is refused as a baseline conflict' } : {}),
                ...(pendingNow.length > 0 ? { pendingAfterWrite: pendingNow } : {}),
                ...(run.restore.length > 0 ? { restoreAgreements: restoreAgreements(run.restore) } : {}),
            };
        },
    }, opts, ctx);
}
