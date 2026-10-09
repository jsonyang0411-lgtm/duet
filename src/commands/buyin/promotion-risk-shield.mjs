// `buyin promotion-risk-shield`: SET which risky creators are shielded from the public commission of promoted products — the 推广管理 table's 可屏蔽达人 setting: the switch of a row
// ("仅破价风险达人 / 仅低内容质量达人 / 破价风险达人+低内容质量达人 / 不屏蔽任何达人") and the batch action 批量屏蔽. Function BY-04.26. It changes ONE setting per product; the platform's
// own follow-up (a commission decision that may open a "按推荐设置佣金" dialog) is a separate step of the page that this command does not take.
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified
// OFFLINE against a fake platform that answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence
// grade B for the request (the page's own front-end code, bundle store, read offline 2026-09-30); the read-back column (`open_status` of the 已推广商品 table) was captured, with
// the value 2 on every row of 5 answers — no other value has been seen.
//
// THE REQUEST — A GET THAT CHANGES STATE (the page's generated client defines it so: method GET, the query built from the request object)
//   ONE product (the row's switch):  GET /pc/api/risk_kol/operate?product_id=<id>&promotion_id=<id>&open_status=<scope>
//   SEVERAL (批量屏蔽, at most 20):  GET /pc/api/risk_kol/operate?product_id=0&promotion_id=0&open_status=<scope>&operate_list_str=<JSON [{product_id, promotion_id}, …]>
//   The ids are the row's product_id and promotion_id (19-digit texts). No body and no header of ours: what the page SDK adds (a_bogus, verifyFp, fp) is not ours.
// CITE smallShop_14614dd942.js @3402822 OperateRiskKol(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/risk_kol/operate${r}`;return(0,i.Ro)(o,{method:X.UD,headers:X.A},n)}RiskPop(t={},n){let r=`${this.uriPrefix}/pc/api/risk_kol/pop_up`;return(0,i.Ro)(r,{method:X.UD,headers:X.A},n)}GetRiskNum(t={},n){let r=`${this.uriPrefix}/p
// CITE 4318_d53e11fdac.js @87630 function c(e){var{productId:i,promotionId:o,scope:t}=e;return{product_id:i,promotion_id:o,open_status:t}}function u(e){var{products:i,scope:o}=e;return{product_id:0,promotion_id:0,open_status:o,operate_list_str:JSON.stringify(i.map(e=>({product_id:e.productId,promotion_id:e.promotionId})))}}},163650
//   the row's switch calls the single form and counts the answer's data.is_success (nothing else); an unchanged selection sends nothing:
// CITE 4318_d53e11fdac.js @190860 var q=(i=(0,t._)(function*(){if(U===z){K("success"),L(!1);return}try{var e=yield Q((0,g.u5)({productId:I,promotionId:D,scope:U}));if(!(null==e?void 0:null===(o=e.data)||void 0===o?void 0:o.is_success)){K("fail"),console.warn("".concat(N," shield update rejected"),{productId:I,promotionStatus:k,match
//   the batch action calls the several form, allows at most 20 products, and takes code 0 AND data.is_success as the answer's success:
// CITE 1598_ba00bc86b5.js @219175 T=()=>0===t.length?(s.ZP.info("请先选择要操作的商品"),!1):!(t.length>20)||(s.ZP.warning("批量设置最多支持20件商品"),!1),P=e=>{u.Z.sendEvent("buyin_click",(0,l._)({btm:g.jp.batchScopeSubmit},(0,g.L3)({action:"scope_submit",selectedProductCount:t.length,successCount:e,failCount:t.length-e,shieldStatus:C})))};var
// CITE 1598_ba00bc86b5.js @219607 var e,i=yield E((0,h.$8)({products:t.map(e=>({productId:e.product_id,promotionId:e.promotion_id})),scope:C}));if((null==i?void 0:i.code)!==0||!(null==i?void 0:null===(a=i.data)||void 0===a?void 0:a.is_success)){P(0),s.ZP.error((null==i?void 0:i.msg)||"批量更新状态失败，请稍后重试");return}P(t.length),j(
//   The client's query builder writes `key=value` pairs joined with & (values through encodeURIComponent) — the same text our GET builder produces for these values.
//
// THE SCOPE (open_status) — the page's enumeration and its four options:
//   1 仅破价风险达人 (word "price")   2 不屏蔽任何达人 (word "none")   3 仅低内容质量达人 (word "content")   4 破价风险达人+低内容质量达人 (word "all")
// CITE 4318_d53e11fdac.js @84924 var t={Price:1,Close:2,Content:3,All:4},l={price:"https://school.jinritemai.com/doudian/web/article/aJeNKjSdAYzD?rank=0&fromPage=search_result&
//   A row whose value is null is read as 不屏蔽任何达人; a value that is none of 1-4 is 未知状态 and the page offers no switch for it — such a row is BLOCKED here:
// CITE 4318_d53e11fdac.js @86961 function d(e){return null==e?t.Close:a(e)?e:void 0}function s(e){return a(e)&&e!==t.Close?e:t.All}function _(e,i){var o,l="number"==typeof(o=i[e])&&o>0?"".concat(o.toLocaleString("en-US"),"人"):void 0;switch(e){case t.Price:return l?"已屏蔽破价风险达人".concat(l):void 0
// CITE 4318_d53e11fdac.js @190437 if(!z)return(0,r.jsx)("span",{className:M.Z.unknown,children:"未知状态"});var V=z!==g.eh.Close,G=(0,g.LA)(z,F),H=(e,i)=>{var o=null!=i?i:{},{shieldStatus:t=U}=o,r=(0,n._)(o,["shieldStatus"]);return(0,b.PU
//   Shielded creators cannot pick or hang the product through its PUBLIC commission ("无法通过公开佣金选品/挂车", the page's tooltips); "不屏蔽任何达人" lets them again.
//
// THE ANSWER: data.is_success — true when applied (the page counts anything else as a failed update and reads nothing per product). is_success false makes every target FAILED with
// that reading (a later read can contradict it); an answer without a true / false is an anomaly (every target unknown, the read-back decides). Success is `code` 0 / `st` 0.
// READ-BACK: the target's row in `buyin delivered-products` (the main table filtered by product id): `open_status`, which must read the requested scope; status, cos_ratio, strategy_id
// and the close flags are watched (a change of any of them is reported as a side effect). NOT DONE HERE: after a change the page asks the platform for a "commission decision"
// (GET /pc/api/risk_kol/decision, product_scene 1 / 2) and may open its 按推荐设置佣金 dialog, which the operator answers with StrategyCreate / StrategyEdit — separate requests with
// their own commands (promotion-strategy-create, promotion-cos-ratio); this command does not send the decision request.
// RESTORE: the same command with --to <the value it read before> and --from <the value it wrote> (restore lists every target; `restoreAgreements` splits it by value, because one
// request sets ONE value). Not verified: the request itself, the answer, any value of open_status but 2, what the platform does to commissions when a scope is set.

import { usageError } from '../../errors.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS,
    readTargetInput, restoreAgreements, riskScopeRequest, runPromotionWrite, statusWords,
} from './promotion-write-common.mjs';

/** The page's batch limit: "批量设置最多支持20件商品". */
export const RISK_MAX_TARGETS = 20;

/** The four options, by the word this command uses and the page's code. */
export const SCOPE_CODE = Object.freeze({ price: 1, none: 2, content: 3, all: 4 });
const SCOPE_WORD = Object.freeze({ 1: 'price', 2: 'none', 3: 'content', 4: 'all' });
const SCOPE_TEXT = Object.freeze({ price: '仅破价风险达人', none: '不屏蔽任何达人', content: '仅低内容质量达人', all: '破价风险达人+低内容质量达人' });
const WORDS = Object.keys(SCOPE_CODE);

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-risk-shield — set which risky creators are shielded from promoted products' public commission (WRITE: a preview unless --execute)

  --id <ids>           product ids (digits, comma separated, at most ${RISK_MAX_TARGETS}: the page's batch limit), as "buyin delivered-products" prints them (productId)
  --to <scope>         price (仅破价风险达人) | content (仅低内容质量达人) | all (破价风险达人+低内容质量达人) | none (不屏蔽任何达人); one value for every target
  --from <scope>       optional: the setting you approved as the current one (the same four words) — a target that no longer reads it is not written (STATE_CONFLICT)
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "<price|content|all|none>", "from": "<the approved current word>"')}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品, the 可屏蔽达人 setting — the switch of a row (OperateRiskKol with one product) and "批量屏蔽" (several, at most ${RISK_MAX_TARGETS}). It sets which
kinds of risky creators cannot pick or hang the product through its public commission (the page's tooltips): 破价风险达人 (price-breaking / order-moving), 低内容质量达人 (low-quality
content such as idle live streams or re-posted videos), both, or none. The request is a GET that changes state (the page's own client defines it so).
What it does: reads the target rows (one request), then — with --execute — reads them once more, sends ONE request (GET /pc/api/risk_kol/operate, one product: product_id,
promotion_id, open_status; several: product_id=0, promotion_id=0, open_status, operate_list_str — the page's forms), and reads the rows back: the requested state is that the
row's open_status reads the requested scope. A row that already reads it needs no change (the page sends nothing either); a row whose open_status is null reads as "none" (the page's
reading); one with a value that is none of 1-4 is blocked (the page shows 未知状态 and offers no switch). The answer's data.is_success false makes every target FAILED (a later
read can contradict it), no true / false leaves every target unknown.
The page then asks the platform for a "commission decision" (GET /pc/api/risk_kol/decision) and may open its 按推荐设置佣金 dialog: this command does NOT send that request and
changes no commission; status, cos_ratio, strategy_id and the close flags are read back and any change of them is reported as a side effect.
Restore: the same command with --to <the value it read before> and --from <the value it wrote>. One request sets one value, so the result carries \`restoreAgreements\`: one agreement
per value to go back to, each { "targets": [ { "id", "to", "from" } ] }, accepted by this command as --agreement <file>.
The state is printed as the scope word (price | content | all | none) — the platform's open_status 1 | 3 | 4 | 2; only 2 was ever seen on a row. A value the page does not know is
printed as (open_status …).
Not verified: the request itself, what the platform answers, any open_status but 2, what the platform does to commissions when a scope is set.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

/** A scope word from the command line or an agreement: exactly one of price, content, all, none. */
function wordOf(v, where) {
    const text = typeof v === 'string' ? v.trim() : '';
    if (!WORDS.includes(text)) throw usageError(`${where}: must be one of price, content, all, none (仅破价风险达人 / 仅低内容质量达人 / 破价风险达人+低内容质量达人 / 不屏蔽任何达人)`);
    return text;
}

/** What a row's open_status says, as a scope word: { word, known }. A null is the page's "不屏蔽任何达人"; anything but 1-4 is unknown (the page shows 未知状态). */
export function scopeOf(s) {
    if (s.openStatus === null) {
        return s.openStatusKind === 'null'
            ? { word: 'none', known: true, note: 'open_status is null, which the page reads as 不屏蔽任何达人' }
            : { word: `(open_status is ${s.openStatusKind})`, known: false };
    }
    return Object.hasOwn(SCOPE_WORD, s.openStatus) ? { word: SCOPE_WORD[s.openStatus], known: true } : { word: `(open_status ${s.openStatus})`, known: false };
}

/** Every target's requested scope must be one value (one request sets one value): the message says how the targets split. */
function oneValue(targets) {
    const groups = new Map();
    for (const x of targets) groups.set(x.to, [...(groups.get(x.to) ?? []), x.id]);
    if (groups.size > 1) {
        const parts = [...groups].map(([v, ids]) => `${v} for ${ids.length} target${ids.length === 1 ? '' : 's'}`).join(', ');
        throw usageError(`the targets ask for ${groups.size} different scopes (${parts}): one run sends one request that sets one scope, so run it once per value`);
    }
    return targets[0].to;
}

export async function run(opts, ctx) {
    const given = readTargetInput(opts, { hasValue: true, max: RISK_MAX_TARGETS });
    const targets = given.map((x) => ({
        id: x.id, to: wordOf(x.to, `target ${x.id}: to`), from: x.from === null || x.from === undefined ? null : wordOf(x.from, `target ${x.id}: from`),
    }));
    const to = oneValue(targets);
    return runPromotionWrite({
        command: 'promotion-risk-shield', endpointName: 'risk_kol/operate', answerKey: 'promotion_id', answer: () => 'risk_scope',
        maxTargets: RISK_MAX_TARGETS, restorable: true, targets,
        platformId: (s) => s.promotionId,
        evaluate(s) {
            const now = scopeOf(s);
            const noChange = now.known && now.word === to;
            const blocked = [];
            if (!now.known) blocked.push(`the row's open_status is not one the page knows (${now.word.replace(/^\(|\)$/g, '')}): the page shows 未知状态 for it and offers no switch`);
            const where = `promotion ${s.promotionId}, ${statusWords(s.status)}, shielded creators: ${now.word}${now.known ? ` (${SCOPE_TEXT[now.word]})` : ''}`;
            return {
                current: now.word, desired: to, noChange, blocked: noChange ? [] : blocked,
                previewDetail: !noChange && blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${where})`
                    : `${where} -> ${to} (${SCOPE_TEXT[to]})${now.note ? `. ${now.note}` : ''}. The page's follow-up (a commission decision, maybe its 按推荐设置佣金 dialog) is not sent by this command`,
                watched: { status: s.status, promotionId: s.promotionId, cosRatio: s.cosRatio, strategyId: s.strategyId, isNextDayClose: s.isNextDayClose, isOneDayClose: s.isOneDayClose },
            };
        },
        readValue: (s) => scopeOf(s).word,
        watchFields: ['status', 'promotionId', 'cosRatio', 'strategyId', 'isNextDayClose', 'isOneDayClose'],
        request: (promotionIds, accepted) => riskScopeRequest(accepted.map((p, i) => ({ productId: p.id, promotionId: promotionIds[i] })), SCOPE_CODE[to]),
        extra: (_read, res) => ({
            followUp: 'the page asks the platform for a commission decision after a shield change (GET /pc/api/risk_kol/decision) and may open its 按推荐设置佣金 dialog; this command sends no decision request and changes no commission',
            ...(res.restore.length > 0 ? { restoreAgreements: restoreAgreements(res.restore) } : {}),
        }),
    }, opts, ctx);
}
