// `buyin promotion-create`: the call the 推广管理 page's 未推广商品 tab makes first when its row button "新增策略" (or the batch button "批量新增策略") is used — StrategyPromotionCreate,
// after which the page takes the operator to its strategy page (publish). Function BY-04. The page treats it as step 1 of creating a strategy; that it adds the product to the
// 已推广商品 table is this command's EXPECTATION, not something any answer has shown (whether a row appears at all, and what it looks like, was never captured): the read-back
// below settles it per product. The commission strategy is made with `buyin promotion-strategy-create`. The row button of that tab is labelled 新增策略 in the page's code (the
// CITE below; no button labelled 推广 was found in the page chunks that hold the tab).
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified OFFLINE against a fake platform that answers only in the shapes the
// page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence grade B: the request as the page's own front-end
// code builds it (bundle store, read offline 2026-09-29); nothing of it has been captured on the wire, and the 未推广商品 list was never captured non-empty.
// CITE 4318_d53e11fdac.js @252265 0,S.HK)("click_button",{panel_name:null!==(o=j.kZ[j.jT.UNDELIVERED])&&void 0!==o?o:"",page_name:null!==(t=j.kZ[j.jT.UNDELIVERED])&&void 0!==t?t:"",button_for:"新增策略"}),null===(e=i.eventHandler)||void 0===e||e.call(i,b.tw.CREATE_STRATEGY,i)},children:"新增策略"})})},eC={title:"达人信息",key:"kol_inf
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js unless another file is named; every CITE line below is checked against the bundle store)
//   POST /pc/api/strategy/promotionCreate, Content-Type application/json, body { product_ids: "a,b,c", filter_tag: "" }
//   The batch action sends the selected products' ids joined by commas. The page sets filter_tag to "buyin_weituiguang_dacu" only in its 大促 mode, and adds `source`
//   when its URL carries promotionSource (a number) or — embedded in 抖店's main frame (the host flag Gj) — source DoudianMainFrame: none of that is sent here, which is
//   what a top-level 百应 tab without promotionSource sends too (the cited code below shows both branches; a capture of the page's own request would show which keys it really sends).
//   The page's selection is at most 50 rows.
// CITE 1598_ba00bc86b5.js @256509 l!=n?n:X.Gj?J.PromotionSource.DoudianMainFrame:void 0,{data:r}=yield c.buyin_plan_api_serviceClient.StrategyPromotionCreate((0,o._)((0,l._)({},void 0!==a?{source:a}:{}),{product_ids:iv.join(","),filter_tag:(null==e4?void 0:e4.is_big_sale)?"buyin_weituiguang_dacu":""})),s=null!==(t=null==r?void 0:r.s
// CITE smallShop_14614dd942.js @3377548 .uriPrefix}/pc/api/strategy/promotionCreate`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}GetDeliveredProductList(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/promotion/getDeliveredProductList${r}
// CITE 1598_ba00bc86b5.js @248801 ig=e=>{var i;return eU.length>=50&&!iv.includes(e[B.Li[ey]])||ey===P.jT.DELIVERED&&(0,d.isEqual)(e4.status,[6,1])&&!(null===(i=e.remove_reason)||void 0===i?void 0:i.can_re_open)||ey===P.jT.UNDELIVERED
//   The row action "推广" of a single product sends the same request with one id and reads data.error_result[0].error_reason as the failure:
// CITE 1598_ba00bc86b5.js @332882 ion(e){return z.apply(this,arguments)}),[ev,null==en?void 0:en.data,null==en?void 0:en.type,e]);var{run:ey}=(0,d.Z)((V=(0,n._)(function*(t,a,s){switch(t){case B.tw.CREATE_STRATEGY:if(!("product_id"in a))return;if(et===E.jT.UNDELIVERED){var d,u,m,h,v,g,f=(0,w.fF)()
//
// WHICH PRODUCTS OFFER IT: those of the 未推广商品 tab. The tab's rows carry is_pass; a row with is_pass 2 (and an unpass_reason) cannot be selected. That list is
// GET /api/promotion/batchGetProducts (the tab's list function is GetProductsForPmt); it was captured twice with its page-default query and BOTH answers were empty
// (the shop had no unpromoted product on the capture day), so the row shape is unseen and this command does not read it: whether a product is eligible is the
// platform's to say, and a product that is not is reported by the answer. `buyin promotion-unpromoted` reads that list with the tab's own query (rows as shapes).
// CITE 1598_ba00bc86b5.js @242737 ("100392"),Q=t("406621"),X=t("795571"),J=t("568042"),$=t("842870"),ee=t("636262"),ei=t("271118"),et=t("84332"),en=t("818530"),el=t("771935"),eo={[P.jT.DELIVERED]:c.buyin_plan_api_serviceClient.GetDeliveredProductList,[P.jT.UNDELIVERED]:c.buyin_plan_api_serviceClient.GetProductsForPmt
//   A product that ALREADY has a row in 已推广商品 has a promotion: NO_CHANGE_NEEDED (nothing is sent for it).
//   A product with NO row is created only when the answer is COMPLETE (it holds every row of its own total): on a partial answer — the product_info filter not applied,
//   the shop's table longer than the page — the product may have a promotion beyond the rows read, and nothing shows what promotionCreate does to a product that
//   has one, so nothing is sent for it (in the first read and in the read just before the send): it is reported as "cannot be told".
//
// THE ANSWER (how the page reads it): data.succ_product_ids — the products it worked for; the page reads every selected product it does not list as abnormal
// ("部分商品状态异常，无法创建策略"; none listed: "所选商品全部异常，无法创建策略"); data.error_result — failures, with error_reason (the single-row form). So here a
// product NOT in succ_product_ids is FAILED with the page's words, a product named in error_result is FAILED with its error_reason, an error that names no product
// leaves every target INDETERMINATE (the read-back then decides), and an answer with neither key is an anomaly. Success is `st` 0.
// CITE 1598_ba00bc86b5.js @256748 "buyin_weituiguang_dacu":""})),s=null!==(t=null==r?void 0:r.succ_product_ids)&&void 0!==t?t:[];if((null==s?void 0:s.length)===0){u.ZP.error("所选商品全部异常，无法创建策略");return}(null==s?void 0:s.l
// READ-BACK: the target has a row in the 已推广商品 table (any status). What status a new promotion shows is not known (the table's 策略关闭 / status 3 is the
// page's word for "no effective strategy"): the outcome states what was observed. A read-back that finds no row on a partial answer proves nothing.
// RESTORE: none as a list (restorable: false). `buyin promotion-delete` removes a promotion again, but only while it is not promoting (status other than 2), and it
// clears the strategies with it and cannot itself be undone; whether a NEW promotion is status 2 was never seen, so whether that undo is open is not known either.

import {
    MAX_TARGETS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, WRITE_HELP, AGREEMENT_OPTIONS, TRANSPORT_OPTIONS, WRITE_OPTIONS,
    promotionCreateRequest, readStateTargets, runPromotionWrite, stateText, statusWords,
} from './promotion-write-common.mjs';

export const options = { id: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotion-create — CREATE a promotion for products that are not promoted yet (WRITE: a preview unless --execute)

  --id <ids>           product ids (digits, comma separated, at most ${MAX_TARGETS}): the shop's products that have no promotion yet
  --agreement <file>   the written agreement as a JSON file: { "targets": [ { "id": "<product id>", "to": "create", "note": "…" } ] } — instead of --id; a create
                       has no current value, so "from" is refused
${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 未推广商品, the row button "新增策略" / the batch button "批量新增策略" — the page's StrategyPromotionCreate, which the page treats as step 1 of creating
a strategy and after which it takes the operator to its strategy page (publish). Whether and how a row then appears in 已推广商品 was never seen: the read-back below is what
settles it per product. This command sends that one call and nothing of the strategy page: the commission strategy is created by "buyin promotion-strategy-create".
What it does: reads the target rows (one request; a product that already has a row has a promotion and needs no change), then — with --execute — reads them once
more, sends ONE request, POST /pc/api/strategy/promotionCreate { product_ids: "a,b,c", filter_tag: "" }, and reads the table back: the requested state is that the
product has a row in 已推广商品 (any status; which status a new promotion shows is not known). The platform decides whether a product may be promoted: a product
missing from data.succ_product_ids is reported as FAILED with the page's own reading ("abnormal product"), a product named in data.error_result with its reason.
A product with no row is created only when the answer that shows no row is COMPLETE (every row of its own total): on a partial answer (the product_info filter is
not known to work; the shop's table is longer than a page) it may already have a promotion, nothing shows what promotionCreate does to one, so nothing is sent for it
— "cannot be told" — in the preview, in the first read and in the read just before the send. Check it with "buyin delivered-products --product <id>".
Restore: none as a list. "buyin promotion-delete --id <product id>" removes a promotion again, but only while it is not promoting (status other than 2 — what status
a new promotion has was never seen), it clears the strategies with it, and it cannot itself be undone.
What can be promoted: "buyin promotion-unpromoted" lists the 未推广商品 tab (rows as shapes until a non-empty answer has been seen).
Not verified: the request itself, what the platform answers, what a new promotion's row looks like, which products are eligible (the 未推广商品 list was captured
twice and was empty both times).

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    const targets = readStateTargets(opts, { word: 'create', noFrom: true });
    return runPromotionWrite({
        command: 'promotion-create', endpointName: 'strategy/promotionCreate', answerKey: 'product_id', answer: () => 'promotion_create',
        maxTargets: MAX_TARGETS, restorable: false, targets, allowAbsent: true,
        platformId: (s, target) => target.id,
        evaluate(s, target) {
            if (s !== null) {
                return {
                    current: stateText(s), desired: 'a promotion exists', noChange: true, blocked: [],
                    previewDetail: `promotion ${s.promotionId}, ${statusWords(s.status)}: the product already has a promotion; nothing to create`,
                };
            }
            // (only reached with a COMPLETE answer: runPromotionWrite does not hand over a target whose absence a partial answer cannot prove)
            return {
                current: '(no promotion row)', desired: 'a promotion exists (a row in 已推广商品)', matches: () => true, noChange: false, blocked: [],
                previewDetail: `product ${target.id} has no row in 已推广商品 (the answer is complete) -> send the page's StrategyPromotionCreate for it (what the 新增策略 button calls first); the platform decides whether the product may be promoted`,
            };
        },
        readValue: (s) => stateText(s),
        watchFields: [],
        request: (productIds) => promotionCreateRequest(productIds),
        extra: () => ({
            next: 'the page goes on to its strategy page after this call; whether a new promotion has an all-creator commission strategy was never seen — if its row shows none, create one: buyin promotion-strategy-create --id <product id> --to <commission>',
            undoHint: 'buyin promotion-delete --id <product id> removes a promotion again (only while it is not promoting), clearing its strategies',
        }),
    }, opts, ctx);
}
