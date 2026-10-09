// `buyin promotion-open`: open (开启展示) the promotion of products on the 推广管理 page — "开启" of a row (status 3 or 6) and "批量开启" of a selection of
// platform-cleared products (status 6, 平台清退). Function BY-04. AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified
// OFFLINE against a fake platform that answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against
// the platform. Evidence grade B: the requests as the page's own front-end code builds them (bundle store, read offline 2026-09-29); nothing of them has been
// captured on the wire, and no row with status 3, 5 or 6 has ever been captured.
//
// TWO FORMS, decided by the number of products asked (never by chance, and the request is shown in the preview):
//   ONE product   POST /pc/api/promotion/open       { promotion_id }         the row button "开启"; answer data.status: 0 opened, 1 a strategy has to be
//                                                                            created first (the page goes to the strategy page), anything else a failure
//                                                                            with data.reason
//   SEVERAL       POST /pc/api/promotion/batch_open { promotion_ids: [...] } the batch action "批量开启"; answer data.fail_data, a list of failures
// CITE 1598_ba00bc86b5.js @334273 _id"in a))return;var S,I,P,R,D,{data:A}=yield r.buyin_plan_api_serviceClient.PromotionOpen({promotion_id:a.promotion_id});(null==A?void 0:A.status)===0?(c.ZP.success("开启成功"),yield null==e?void 0:e()):(null==A?void 0:A.status)===1?(0,T.OQ)("create","",a.product_id):c.ZP.error(null
// CITE 1598_ba00bc86b5.js @252352 eld c.buyin_plan_api_serviceClient.BatchPromotionOpen({promotion_ids:n});(null==l?void 0:null===(i=l.data)||void 0===i?void 0:null===(e=i.fail_data)||void 0===e?void 0:e.length)?null===(t=eQ.current)||void 0===t||t.show(l.data.fail_data,eU):u.ZP.success("".concat(n.length," 件商品开
// CITE smallShop_14614dd942.js @3373492 PromotionOpen(t,n){let r=`${this.uriPrefix}/pc/api/promotion/open`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}BatchPromotionOpen(t,n){let r=`${this.uriPrefix}/pc/api/promotion/batch_open`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t
//   The Content-Type is application/json exactly (promotion-write-common.mjs header). At most 50 rows are selected at once:
// CITE 1598_ba00bc86b5.js @248801 ig=e=>{var i;return eU.length>=50&&!iv.includes(e[B.Li[ey]])||ey===P.jT.DELIVERED&&(0,d.isEqual)(e4.status,[6,1])&&!(null===(i=e.remove_reason)||void 0===i?void 0:i.can_re_open)||ey===P.jT.UNDELIVERED
//
// WHICH ROWS OFFER IT (the page's own switches: a row that does not is BLOCKED here and never sent)
//   the row button "开启" is hidden for status 2 and enabled only for status 3 and 6:
// CITE 4318_d53e11fdac.js @220806 eventType:b.tw.OPEN_PROMOTION,btnText:"开启",hidden:2===h,disabled:![3,6].includes(h),isForceFrontOrder:!0,tooltipTitle:[3,6].includes(h)?"":M("开启展示","")},{eventType:b.tw.VIEW_STRATEGY,btnText:"查看"},{eventType:b.tw.SHARE_P
//   the batch predicate "batch_repaying" is status 6 only, and the 平台清退 › 可恢复推广 filter lets a row be selected only when remove_reason.can_re_open is true
//   (the `ig` line above: the page disables the selection under THAT filter for a row without it). This command adopts the rule for every batch as its own,
//   stricter guard: a batch takes status-6 rows with can_re_open true; a single "开启" also takes status 3, and a status-6 row only if can_re_open is not false.
// CITE 1598_ba00bc86b5.js @249525 case"batch_repaying":return"6"===n;case"
// CITE 1598_ba00bc86b5.js @252112 disabledTip:"仅平台清退商品支持批量开启操
//
// WHAT IT DOES (the page's own words, and they differ by status). For a PLATFORM-CLEARED product (status 5 or 6) the page's banner says "the product was cleared by the platform; opening
// it can be tried, and after a successful opening the commission strategies that were in force before the clearing are promoted again" — that sentence is for status 5 / 6 ONLY. For a
// status-3 product (策略关闭) the page's banner says something else: all the product's strategies have ended or become invalid, and strategies can be added for it — nothing about old
// strategies coming back; its row button 开启 is enabled all the same (hidden for status 2, enabled for 3 and 6), and the platform can answer data.status 1 (a strategy has to be created
// first). The read-back for both is a row that is 推广中 (status 2). No row with status 3, 5 or 6, and no remove_reason, has ever been captured: the states and the can_re_open flag
// are read from the page's code, not from an answer.
// CITE 1598_ba00bc86b5.js @430528 case 3:return"当前商品所有推广策略均已结束/失效，可为商品新增推广策略、继续在联盟推广。";case 4:return"当前商品已抖店下架，商品下所有推广策略均已失效。";case 5:case 6:return(0,a.jsxs)(a.Fragment,{children:["当前商品已被平台清退，可尝试开启展示，成功开启后、清退前生效的佣金策略将恢复推广。",(0,a.jsx)("a",{className:"button-link",onClick:(0,
//
// THE ANSWER: the single form's data.status / data.reason and the batch form's data.fail_data are read as described above (an entry of fail_data with a
// promotion_id is attributed to that target, any other failure leaves every target INDETERMINATE; the read-back then decides). Success is `st` 0.
// RESTORE: none. Closing again is `buyin promotion-close`, a different function, so `restore` is empty on purpose.

import {
    MAX_TARGETS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, AGREEMENT_HELP, WRITE_HELP, AGREEMENT_OPTIONS, TRANSPORT_OPTIONS, WRITE_OPTIONS,
    openOneRequest, openRequest, parseStateText, readStateTargets, runPromotionWrite, stateText, statusWords,
} from './promotion-write-common.mjs';

export const options = { id: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotion-open — open (开启展示) the promotion of products the platform cleared or that have no strategy (WRITE: a preview unless --execute)

  --id <ids>           product ids (digits, comma separated, at most ${MAX_TARGETS}), as "buyin delivered-products" prints them (productId)
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "open", "from": "<the state text a preview printed>"')}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品, "开启" of a row (one product) and "批量开启" of a selection (several) — the page's PromotionOpen / BatchPromotionOpen.
It changes a promotion that is not promoting (status 3 策略关闭, 6 平台清退) back towards 推广中; it does not create a strategy and does not delete anything.
One --id: POST /pc/api/promotion/open { promotion_id } for a row of status 3 or 6 (a cleared product with can_re_open false is blocked). The platform answers
data.status 0 (opened), 1 (a strategy has to be created first: "buyin promotion-strategy-create") or another value with data.reason (a failure).
Several ids: POST /pc/api/promotion/batch_open { promotion_ids } for rows of status 6 whose remove_reason.can_re_open is true (the page's own selection rule,
adopted here as a stricter guard); the answer lists failures in data.fail_data (an entry's shape is unknown).
What it does: reads the target rows (one request), then — with --execute — reads them once more, sends ONE request and reads the rows back. The requested state is a
row that is 推广中 (status 2). For a platform-cleared product (status 5 or 6) the page says a successful opening promotes the commission strategies that were in force before
the clearing again; for a status-3 product (策略关闭) it says no such thing — its banner says all the strategies have ended or become invalid and strategies can be added, and
the platform may answer data.status 1 (create a strategy first). No row of status 3, 5 or 6 has been captured yet, so the states and the flag are read from the page's code.
There is no restore list ("buyin promotion-close" is the other function).
The state is printed in the platform's own field names: status=<n> is_next_day_close=<true|false|absent> is_one_day_close=<true|false|absent>.
Not verified: the requests themselves, any answer, what a status-3 or status-6 row looks like.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    const targets = readStateTargets(opts, { word: 'open' });
    const single = targets.length === 1;
    return runPromotionWrite({
        command: 'promotion-open', endpointName: single ? 'promotion/open' : 'promotion/batch_open', answerKey: 'promotion_id', answer: () => (single ? 'open' : 'batch_open'),
        maxTargets: MAX_TARGETS, restorable: false, targets,
        platformId: (s) => s.promotionId,
        evaluate(s) {
            const current = stateText(s);
            const noChange = s.status === 2;
            const blocked = [];
            if (!noChange) {
                if (single) {
                    if (s.status !== 3 && s.status !== 6) blocked.push(`${statusWords(s.status)}: the page's row 开启 is enabled only for status 3 and 6`);
                    else if (s.status === 6 && s.canReopen === false) blocked.push('remove_reason.can_re_open is false: the platform says this cleared product cannot be re-opened');
                } else if (s.status === 3) {
                    blocked.push(`${statusWords(s.status)}: the page's batch 开启 is only for status 6 (平台清退); open a status-3 product on its own (one --id)`);
                } else if (s.status !== 6) {
                    blocked.push(`${statusWords(s.status)}: the page's batch 开启 is only for status 6 (平台清退)`);
                } else if (s.canReopen !== true) {
                    blocked.push('remove_reason.can_re_open is not true: the page disables the selection of such a row under its 可恢复推广 filter (this command\'s own stricter guard for every batch)');
                }
            }
            const where = `promotion ${s.promotionId}, ${statusWords(s.status)}, ${current}`;
            // the page's banners differ by status: only a platform-cleared product (5 / 6) is told its earlier strategies come back
            const pageSays = s.status === 5 || s.status === 6
                ? 'The page says a successful opening promotes the commission strategies that were in force before the clearing again (its banner for a platform-cleared product)'
                : s.status === 3
                    ? 'The page\'s banner for this status says all the strategies have ended or become invalid and strategies can be added; it does not say earlier strategies come back, and the platform may answer data.status 1 (a strategy has to be created first: buyin promotion-strategy-create)'
                    : '';
            return {
                current, desired: 'promoting (status=2)',
                matches: (v) => { const p = parseStateText(v); return p !== null && p.status === 2; },
                noChange, blocked,
                previewDetail: blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${where})`
                    : `${where} -> open${pageSays === '' ? '' : `. ${pageSays}`}`,
            };
        },
        readValue: (s) => stateText(s),
        watchFields: [],
        request: (promotionIds) => (single ? openOneRequest(promotionIds[0]) : openRequest(promotionIds)),
    }, opts, ctx);
}
