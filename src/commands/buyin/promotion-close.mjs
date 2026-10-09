// `buyin promotion-close`: close the promotion of products on the 推广管理 page ("关闭" in a row, "批量关闭" for a selection): the platform's own "关闭展示",
// effective at 00:00 the next day. Function BY-04. AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified OFFLINE against
// a fake platform that answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform.
// Evidence grade B: the request as the page's own front-end code builds it (bundle store, read offline 2026-09-29); nothing of it has been captured on the wire.
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js unless another file is named; every CITE line below is checked against the bundle store)
//   POST /pc/api/promotion/batch_close, Content-Type application/json, body { promotion_ids: [<promotion_id of each row>] }
//   The row action sends a one-element list; the batch action the selected rows' promotion_id.
// CITE 1598_ba00bc86b5.js @336082 yield r.buyin_plan_api_serviceClient.BatchPromotionClose({promotion_ids:[a.promotion_id]}),c.ZP.success("成功关闭1个商品推广"),null==e||e())})});break;cas
// CITE 1598_ba00bc86b5.js @346739 BatchPromotionClose({promotion_ids:e}),c.ZP.success("".concat(e.length,"件商品关闭展示成功，次日0点生效")),i(!0),Promise.resolve()
// CITE smallShop_14614dd942.js @3373998 BatchPromotionClose(t,n){let r=`${this.uriPrefix}/pc/api/promotion/batch_close`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}PromotionRecover(t,n){let r=`${this.uriPrefix}/pc/api/promotion/recover`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},
//   The Content-Type is application/json exactly (promotion-write-common.mjs header). At most 50 rows are selected at once (same limit as the commission edit).
//
// WHICH ROWS OFFER IT (the page's own switches: a row that does not is BLOCKED here and never sent)
//   the batch predicate "batch_close": status 2 (推广中) and no ladder commission, no close pending (is_next_day_close), no is_one_day_close, no
//   condition-circle strategy (strategy_info.kol_type 3) unless the shop is multi-level (a page setting this tool cannot read, so it blocks), no
//   activity_info, and no industry-zone activity lock (lock_type 1, smallShop_14614dd942.js @3412425 v={IndustryZoneActivityLock:1}).
// CITE 1598_ba00bc86b5.js @249560 case"batch_close":var l,o,a,r,s=!!(null==i?void 0:null===(l=i.cos_info)||void 0===l?void 0:l.exist_ladder_cos),d=!!(null==i?void 0:i.is_next_day_close),c=!!(null==i?void 0:i.is_one_day_close),_=!!(!e$&&(null==i?void 0:null===(a=i.strategy_info)||void 0===a?void 0:null===(o=a.kol_type)||void 0===o?vo
// CITE 1598_ba00bc86b5.js @250046 return"2"===n&&!s&&!d&&!c&&!_&&!u&&!p;case"al
//   the row button is hidden unless the row is 推广中 with no pending close:
// CITE 4318_d53e11fdac.js @221780 {eventType:b.tw.CLOSE_PRODUCT,btnText:"关闭",hidden:2!==h||i.is_next_day_close||i.is_one_day_close,disabled:w,tooltipTitle
//   the page's word for a pending close is 关闭待生效 (a row with is_next_day_close): "包含非推广中、关闭待生效…的商品…暂不支持批量关闭":
// CITE 1598_ba00bc86b5.js @253447 包含非推广中、关闭待生效或有阶梯
//
// WHAT IT DOES (the page's own words): the close takes effect at 00:00 the next day ("次日0点生效"); after that the product cannot be added to carts and
// carts that already hold it go to 0% commission:
// CITE 1598_ba00bc86b5.js @335795 关闭后该商品无法新增挂车，达人已挂车场景次日0点变成0%佣金
//   So the read-back right after the write is EXPECTED to show a pending close (is_next_day_close true, status still 2). That is read from the page's
//   buttons (the row shows 恢复推广 exactly when is_next_day_close is true), not from an answer: no row with a pending close has been captured. If the
//   row shows anything else the target is ACCEPTED_UNVERIFIED, not a failure.
//   STATUS 3 IS NOT "CLOSED" HERE. The table's tag map calls 3 策略关闭 (tip: 商品暂无生效中佣金策略 — no effective commission strategy), another map of the same
//   page calls it 商家关闭; no row with status 3 has been captured and nothing shows that it is the state a close leaves behind after 00:00. The page offers 关闭
//   only for status 2, so a status-3 row is BLOCKED (not "already closed"), and only a pending close counts as the requested state.
//   The code names the same code 3 SHOP_CLOSE, 商家关闭 (the merchant's own close) in the status enumeration the older plan pages use, which is the state the old
//   page's "关闭" (updateXdPromotionsStatus, status 3) sets; so a close that has taken effect PROBABLY leaves status 3 — an inference from the enumerations, never seen
//   on a row after a close, which is why it is not used to call anything closed:
// CITE 9449_83e7062a78.js @5352 var n,l,a,r=((n={})[n.ALL=0]="ALL",n[n.OPERATION_FORBID=1]="OPERATION_FORBID",n[n.OPEN=2]="OPEN",n[n.SHOP_CLOSE=3]="SHOP_CLOSE",n[n.OFF_SHELVES=4]="OFF_SHELVES",n[n.CLEAR=6]="CLEAR",n),s={[r.ALL]:"\u5168\u90E8",[r.OPERATION_FORBID]:"\u8FD0\u8425\u5C01\u7981",[r.OPEN]:"\u5F00\u542F",[r.SHOP_CLOSE
//
// THE ANSWER: the page reads nothing from it (it only needs st 0). A failure-looking part of `data` is an anomaly (every target INDETERMINATE);
// otherwise the read-back decides.
// RESTORE: not the same command. Before 00:00 the next day `buyin promotion-recover` cancels a pending close (one product per run). Once it took effect
// the page has the row button 开启 (POST /pc/api/promotion/open, enabled for status 3 and 6: 4318_d53e11fdac.js @220806; `buyin promotion-open --id <product>`
// sends it) and, when the platform answers data.status 1, sends the operator to the strategy page (`buyin promotion-strategy-create`). So `restore` is empty
// on purpose: the reverse is another function, and whether it brings back what the close took (the carts at 0%) is not known.
// A DELETE ("删除", /pc/api/promotion/del, batch_del) is a different function: `buyin promotion-delete`.

import {
    MAX_TARGETS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, AGREEMENT_HELP, WRITE_HELP, AGREEMENT_OPTIONS, TRANSPORT_OPTIONS, WRITE_OPTIONS,
    closeRequest, parseStateText, readStateTargets, runPromotionWrite, stateText, statusWords,
} from './promotion-write-common.mjs';

export const options = { id: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotion-close — close the promotion of products, effective at 00:00 the next day (WRITE: a preview unless --execute)

  --id <ids>           product ids (digits, comma separated, at most ${MAX_TARGETS}), as "buyin delivered-products" prints them (productId)
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "close", "from": "<the state text a preview printed>"')}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品, "关闭" of a row / "批量关闭" of a selection — the page's BatchPromotionClose (关闭展示). It changes the promotion's
state to a pending close; it does not delete anything.
What it does: reads the target rows (one request), then — with --execute — reads them once more, sends ONE request, POST /pc/api/promotion/batch_close
{ promotion_ids: [...] }, and reads the rows back. A row is closed only where the page offers it: 推广中 (status 2), no ladder commission, no close pending, no
activity or activity lock, no condition-circle strategy; a row that already has a close pending needs no change. The page says the close takes effect at 00:00
the next day and that carts already holding the product go to 0% commission then: right after the write the row is expected to show is_next_day_close true
(status still 2). Status 3 is not treated as "closed" (the table calls it 策略关闭, another map 商家关闭; no such row was ever captured): it is blocked.
Restore: none as a list. Before 00:00 "buyin promotion-recover" cancels it (one product per run); afterwards the page's own way is the row button 开启
("buyin promotion-open --id <product>"), which may answer that a strategy has to be created first. Whether that brings back the carts is not known.
The state is printed in the platform's own field names: status=<n> is_next_day_close=<true|false|absent> is_one_day_close=<true|false|absent>.
Not verified: the request itself, what a pending close looks like in the table, what a closed product looks like after 00:00.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    const targets = readStateTargets(opts, { word: 'close' });
    return runPromotionWrite({
        command: 'promotion-close', endpointName: 'promotion/batch_close', answerKey: 'promotion_id', answer: () => 'batch_close',
        maxTargets: MAX_TARGETS, restorable: false, targets,
        platformId: (s) => s.promotionId,
        evaluate(s) {
            const current = stateText(s);
            // The only requested state this command can vouch for is a PENDING close (the page's own button logic), not a status.
            const noChange = s.isNextDayClose === true;
            const blocked = [];
            if (!noChange) {
                if (s.status !== 2) {
                    blocked.push(`${statusWords(s.status)}: the page offers 关闭 only for 推广中 (status 2)${s.status === 3 ? '; status 3 is not a pending close of this command (the table calls it 策略关闭, another map 商家关闭) — "buyin promotion-open" is the page\'s way for such a product' : ''}`);
                }
                if (s.existLadderCos) blocked.push('the row has a ladder commission (cos_info.exist_ladder_cos): the page does not offer 关闭');
                if (s.isOneDayClose === true) blocked.push('is_one_day_close is set: the page does not offer 关闭');
                if (s.kolTypes.includes(3)) blocked.push('the product has a condition-circle strategy (strategy_info.kol_type 3): the page offers 关闭 for it only in a multi-level shop, a setting this tool cannot read');
                if (s.hasActivity) blocked.push('the row carries activity_info: the page does not offer 关闭');
                if (s.lockType === 1) blocked.push('an industry-zone activity locks the row (activity_lock_info.lock_type 1): the page does not offer 关闭');
            }
            const where = `promotion ${s.promotionId}, ${statusWords(s.status)}, ${current}`;
            return {
                current, desired: 'a close pending (is_next_day_close=true)',
                matches: (v) => { const p = parseStateText(v); return p !== null && p.nextDay === 'true'; },
                noChange, blocked,
                previewDetail: blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${where})`
                    : `${where} -> close. The page says it takes effect at 00:00 the next day and that carts already holding the product go to 0% commission then; until then "buyin promotion-recover" cancels it`,
                watched: { cosRatio: s.cosRatio },
            };
        },
        readValue: (s) => stateText(s),
        watchFields: ['cosRatio'],
        request: (promotionIds) => closeRequest(promotionIds),
        extra: () => ({ restoreHint: 'before 00:00 the next day: buyin promotion-recover --id <product id> (one product per run); after that the page\'s row button 开启 ("buyin promotion-open --id <product id>"), which may say a strategy has to be created first' }),
    }, opts, ctx);
}
