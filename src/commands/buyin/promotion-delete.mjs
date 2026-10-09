// `buyin promotion-delete`: DELETE the promotion of products that are not promoting, on the 推广管理 page ("删除" of a row, "批量删除" of a selection). Function
// BY-04. THIS DELETES: the page says the product's promotion strategies are cleared with it and the product moves back to the 未推广商品 list. It CANNOT BE UNDONE
// by writing back (restorable: false, no restore is promised); the way to promote the product again is `buyin promotion-create` (a new promotion) and then
// `buyin promotion-strategy-create` (a new public commission) — what the deleted strategies held is gone.
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified OFFLINE against a fake platform that answers only in the shapes the
// page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence grade B: the requests as the page's own front-end
// code builds them (bundle store, read offline 2026-09-29); nothing of them has been captured on the wire, and no row of the statuses this deletes has been captured.
//
// TWO FORMS, decided by the number of products asked (the request is shown in the preview):
//   ONE product   POST /pc/api/promotion/del        { promotion_id }          the row button "删除"
//   SEVERAL       POST /pc/api/promotion/batch_del  { promotion_ids: [...] }  the batch action "批量删除"
// CITE 1598_ba00bc86b5.js @333890 ._)(function*(){return yield r.buyin_plan_api_serviceClient.PromotionDel({promotion_id:a.promotion_id}),yield null==e?void 0:e(),Promise.resolve()})()});break;case B.tw.OPEN_PROMOTION:if((0,b.HK)("click_button",{panel_name:null!==(P=E.kZ[E.jT.DELIVER
// CITE 1598_ba00bc86b5.js @346098 onOk:()=>(0,n._)(function*(){return yield r.buyin_plan_api_serviceClient.BatchPromotionDel({promotion_ids:e}),c.ZP.success("".concat(e.length,"\u4EF6\u5546\u54C1\u5220\u9664\u6210\u529F")),i(!0),Promise.resolve()})()})})},V=e=>new Promise(i=>{_.ZP.warning({title:"\u786E\u8BA4\u5173\u95ED
// CITE smallShop_14614dd942.js @3373747 PromotionDel(t,n){let r=`${this.uriPrefix}/pc/api/promotion/del`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}BatchPromotionDel(t,n){let r=`${this.uriPrefix}/pc/api/promotion/batch_del`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}BatchPromotionClose(t,n){let r=`${this.uriPre
//   The Content-Type is application/json exactly (promotion-write-common.mjs header). At most 50 rows are selected at once.
//
// WHICH ROWS OFFER IT (the page's own switches: a row that does not is BLOCKED here and never sent)
//   the row button "删除" is disabled for status 2 with the tooltip "推广中商品，不支持删除" (a promoting product is not deleted); the batch predicate "batch_del" is
//   status other than 2 for EVERY selected row (tip: 已选商品中，包含推广中状态商品，暂不支持批量删除策略). A pending close (is_next_day_close) leaves status 2, so it is blocked too.
// CITE 4318_d53e11fdac.js @221620 eventType:b.tw.DELETE_PRODUCT,btnText:"删除",disabled:2===h,tooltipTitle:2===h?"推广中商品，不支持删除":""},{eventType:b.tw.CLOSE_PRODUCT,btnText:"关闭",hidden:2!==h||i.is_next_day_close||i.is_one_day_close
// CITE 1598_ba00bc86b5.js @249495 case"batch_del":return"2"!==n;case"batch_repaying":return"6"===n;case"batch_close":var l,o,a,r,s=!!(null==i?void 0:null===(l=i.cos_info)||void 0===l?void 0:l.exist_ladder_cos),d=!!(null==i?void 0:i.is
//
// WHAT IT DOES (the page's own words, in its confirmation dialogs): "确认删除商品？ 删除后，商品下的推广策略将被一起清除，商品将移入“未推广商品”列表。" (batch) and
// "删除后，商品下的推广策略将被一起清除，确认删除？" (row). The status a deleted product could have had is any but 2: 1 运营封禁, 3 策略关闭, 4 抖店下架, 5 / 6 平台清退.
// CITE 1598_ba00bc86b5.js @333950 确认删除商品？",content:"删除后，商品下的推广策略将被一起清除，确认删除？",okText:"删除",onOk:()=>(0,n._)(function*(){return yield r.buyin_plan_api_serviceClient.PromotionDel
//
// THE ANSWER: the page reads nothing from it (only st 0 counts; it then re-reads its table). A failure-looking part of `data` is an anomaly (every target
// INDETERMINATE); otherwise the READ-BACK decides, and the read-back is an ABSENCE: the target's product has no row in the table. Absence is called proven only when
// the re-read answer is COMPLETE (every row of its own total came back), because a partial answer (a product_info filter that was not applied) proves nothing:
// then the target stays ACCEPTED_UNVERIFIED with "re-read did not return this target". A row that is still there is reported with its state.
// RESTORE: none (restorable: false). A delete is not undone by writing a value back.

import {
    MAX_TARGETS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, AGREEMENT_HELP, WRITE_HELP, AGREEMENT_OPTIONS, TRANSPORT_OPTIONS, WRITE_OPTIONS,
    batchDeleteRequest, deleteRequest, readStateTargets, runPromotionWrite, stateText, statusWords,
} from './promotion-write-common.mjs';

export const options = { id: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotion-delete — DELETE the promotion of products that are not promoting; it cannot be undone (WRITE: a preview unless --execute)

  --id <ids>           product ids (digits, comma separated, at most ${MAX_TARGETS}), as "buyin delivered-products" prints them (productId)
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "delete", "from": "<the state text a preview printed>"')}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品, "删除" of a row (one product) and "批量删除" of a selection (several) — the page's PromotionDel / BatchPromotionDel.
This is a DELETE, not a pause and not a close: the page's own dialog says the product's promotion strategies are cleared together with it and the product moves back
to the 未推广商品 list. IT CANNOT BE UNDONE: no restore list is given and none is promised. To promote the product again use "buyin promotion-create" (a new
promotion, without strategy) and "buyin promotion-strategy-create" (a new public commission); what the deleted strategies held is not brought back.
One --id: POST /pc/api/promotion/del { promotion_id }. Several: POST /pc/api/promotion/batch_del { promotion_ids }. Only a row the page offers the action for is
sent: any status but 推广中 (status 2 is blocked — "推广中商品，不支持删除" — and so is a pending close, which leaves status 2).
What it does: reads the target rows (one request), then — with --execute — reads them once more, sends ONE request and reads the table back: the requested state is that
the product has NO row any more. That counts only when the re-read answer is complete (a partial answer proves nothing and leaves the target ACCEPTED_UNVERIFIED).
The state is printed in the platform's own field names: status=<n> is_next_day_close=<true|false|absent> is_one_day_close=<true|false|absent>.
Not verified: the requests themselves, what the platform answers, what becomes of a deleted product's row (the page says it moves to 未推广商品).

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    const targets = readStateTargets(opts, { word: 'delete' });
    const single = targets.length === 1;
    return runPromotionWrite({
        command: 'promotion-delete', endpointName: single ? 'promotion/del' : 'promotion/batch_del', answerKey: 'promotion_id', answer: () => (single ? 'del' : 'batch_del'),
        maxTargets: MAX_TARGETS, restorable: false, targets,
        platformId: (s) => s.promotionId,
        evaluate(s) {
            const current = stateText(s);
            const blocked = [];
            if (s.status === 2) blocked.push(`${statusWords(s.status)}: the page disables 删除 for a promoting product ("推广中商品，不支持删除"; a pending close leaves it at status 2)`);
            const where = `promotion ${s.promotionId}, ${statusWords(s.status)}, ${current}`;
            return {
                current, desired: 'deleted', noChange: false, blocked,
                previewDetail: blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${where})`
                    : `${where} -> DELETE, which cannot be undone. The page says the product's promotion strategies are cleared with it and the product moves back to 未推广商品`,
            };
        },
        readValue: (s) => stateText(s),
        watchFields: [],
        request: (promotionIds) => (single ? deleteRequest(promotionIds[0]) : batchDeleteRequest(promotionIds)),
        extra: () => ({
            irreversible: true,
            restoreHint: 'nothing restores a deleted promotion or its strategies; the product is back in 未推广商品: "buyin promotion-create --id <product id>" promotes it again (a new promotion, no strategy), then "buyin promotion-strategy-create" gives it a public commission',
        }),
    }, opts, ctx);
}
