// `buyin promotion-recover`: cancel the pending close of a product's promotion ("恢复推广" in a row of the 推广管理 page, shown only while a close is
// pending). Function BY-04. AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified OFFLINE against a fake platform that
// answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence grade B: the
// request as the page's own front-end code builds it (bundle store, read offline 2026-09-29); nothing of it has been captured on the wire.
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js unless another file is named; every CITE line below is checked against the bundle store)
//   POST /pc/api/promotion/recover, Content-Type application/json, body { promotion_id: "<promotion_id of the row>" } — ONE promotion; the page has
//   no batch form, so a run takes one product.
// CITE 1598_ba00bc86b5.js @340122 case B.tw.RECOVER_PRODUCT_PROMOTION:yield r.buyin_plan_api_serviceClient.PromotionRecover({promotion_id:a.promotion_id}),c.ZP.success("商品恢复推广成功"),null==e||e();b
// CITE smallShop_14614dd942.js @3373998 BatchPromotionClose(t,n){let r=`${this.uriPrefix}/pc/api/promotion/batch_close`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}PromotionRecover(t,n){let r=`${this.uriPrefix}/pc/api/promotion/recover`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},
//   The Content-Type is application/json exactly (promotion-write-common.mjs header).
//
// WHICH ROWS OFFER IT (the page's own switch: a row that does not is BLOCKED here and never sent)
//   the row button is hidden unless is_next_day_close is true (a close is pending, "关闭待生效"):
// CITE 4318_d53e11fdac.js @222315 {eventType:b.tw.RECOVER_PRODUCT_PROMOTION,btnText:"恢复推广",hidden:!i.is_next_day_close},{eventType:b.t
//   and the close button is hidden for such a row (the pending close is what the close action leaves behind, see promotion-close.mjs).
//   A row that is 推广中 with no close pending needs nothing (NO_CHANGE_NEEDED); any other status is blocked. That a pending close shows as
//   is_next_day_close true is read from these buttons, not from an answer: no such row has been captured.
//
// THE ANSWER: the page reads nothing from it (it only needs st 0). A failure-looking part of `data` is an anomaly (INDETERMINATE); otherwise the
// read-back decides: the row is 推广中 (status 2) with no close pending, and its commission has not moved (watched).
// RESTORE: not the same command. The reverse is `buyin promotion-close` (a different write), so `restore` is empty on purpose.

import {
    OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, AGREEMENT_HELP, WRITE_HELP, AGREEMENT_OPTIONS, TRANSPORT_OPTIONS, WRITE_OPTIONS,
    parseStateText, readStateTargets, recoverRequest, runPromotionWrite, stateText, statusWords,
} from './promotion-write-common.mjs';

export const options = { id: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotion-recover — cancel the pending close of a product's promotion (WRITE: a preview unless --execute)

  --id <id>            ONE product id (digits), as "buyin delivered-products" prints it (productId)
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "recover", "from": "<the state text a preview printed>"')}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品, "恢复推广" of a row (shown only while a close is pending) — the page's PromotionRecover. It undoes the pending
close of "buyin promotion-close"; it is not a delete and not a re-open of a closed product ("buyin promotion-open").
What it does: reads the target row (one request), then — with --execute — reads it once more, sends ONE request, POST /pc/api/promotion/recover
{ promotion_id }, and reads the row back. The page offers it only for a row with a close pending (is_next_day_close true); such a row is expected to be 推广中
until 00:00 the next day (read from the page's buttons, not shown by an answer). A row that is 推广中 with nothing pending needs no change; any other status is
blocked. The requested state is a row that is 推广中 (status 2) with no close pending; its commission is watched and must not have moved. There is no restore
list (the reverse is "buyin promotion-close").
The state is printed in the platform's own field names: status=<n> is_next_day_close=<true|false|absent> is_one_day_close=<true|false|absent>.
Not verified: the request itself, what a pending close looks like in the table.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    const targets = readStateTargets(opts, { word: 'recover', max: 1 });
    return runPromotionWrite({
        command: 'promotion-recover', endpointName: 'promotion/recover', answerKey: 'promotion_id', answer: () => 'recover',
        maxTargets: 1, restorable: false, targets,
        platformId: (s) => s.promotionId,
        evaluate(s) {
            const current = stateText(s);
            const pending = s.isNextDayClose === true;
            const noChange = s.status === 2 && !pending;
            const blocked = [];
            if (!noChange) {
                if (!pending) blocked.push(`${statusWords(s.status)} with no close pending (is_next_day_close is not true): the page offers 恢复推广 only for a pending close`);
                else if (s.status !== 2) blocked.push(`a close is pending but the row is ${statusWords(s.status)}, not 推广中: not a state the page's 恢复推广 was seen with`);
            }
            const where = `promotion ${s.promotionId}, ${statusWords(s.status)}, ${current}`;
            return {
                current, desired: 'promoting (status=2) with no close pending',
                matches: (v) => { const p = parseStateText(v); return p !== null && p.status === 2 && p.nextDay !== 'true'; },
                noChange, blocked,
                previewDetail: blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${where})` : `${where} -> recover: the pending close is cancelled`,
                watched: { cosRatio: s.cosRatio },
            };
        },
        readValue: (s) => stateText(s),
        watchFields: ['cosRatio'],
        request: (promotionIds) => recoverRequest(promotionIds[0]),
    }, opts, ctx);
}
