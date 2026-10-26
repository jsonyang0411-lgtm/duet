// `buyin promotion-strategy-delete`: DELETE commission strategies of ONE promoted product — the strategy drawer's "删除" of a row and "批量删除" of a selection (推广管理 › 已推广商品
// › 查看 › 策略). Function BY-04.14. THIS DELETES: the page says that afterwards the cooperating creators' information under that commission can no longer be viewed. It CANNOT BE
// UNDONE by writing back (restorable: false, no restore is promised); a strategy is only ever made again with `buyin promotion-strategy-create` (a new public commission), what the
// deleted one held is gone. A close is another function (`promotion-strategy-close`, with `promotion-strategy-recover` as its way back).
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified
// OFFLINE against a fake platform that answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence
// grade B for the request (the page's own front-end code, bundle store, read offline 2026-09-30), NONE for the strategy list it reads and reads back (no answer of it has been seen:
// promotion-strategy-common.mjs says which part of a row is the page's reading and how strictly it is checked).
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js)
//   POST /pc/api/strategy/del, Content-Type application/json, body { strategy_ids: "<id>,<id>" } — the ids joined with commas as a TEXT, one id for a single strategy
// CITE 1598_ba00bc86b5.js @421426 StrategyDel({strategy_ids:t});(null==i?void 0:null===(e=i.error_infos)||void 0===e?void 0:e.length)?(ew({list:null==i?void 0:i.error_infos,type:"del"}),s()):(d.ZP.success("删除策略成功"),r(""))})});break;case N.ON.DETAIL:eu(!0),s();break;case N.ON.EDIT_RATIO:if(Array.isArray(i)){s();return}g.buy
// CITE smallShop_14614dd942.js @3376480 StrategyClose(t,n){let r=`${this.uriPrefix}/pc/api/strategy/close`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}StrategyDel(t,n){let r=`${this.uriPrefix}/pc/api/strategy/del`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}StrategyRecover(t,n){let r=`${this.uriPrefix}/pc/a
//   The Content-Type is application/json exactly, no charset (promotion-write-common.mjs header). The page's confirmation: 确认删除推广策略？ 删除后，将无法继续查看该佣金率下合作达人信息，确认删除？
//
// A DESIGNATED-creator strategy (valid_kol_range 2) is REFUSED on top of that: the page says a delete makes the cooperating creators' information unviewable, and its own flows for that
// kind (including the creator list's 移除 / 取消移除, which are not commands of this loop) are not modelled here (promotion-strategy-common.mjs, `designatedRefusal`); nothing is sent for it.
// WHICH ROWS OFFER IT: the row's `operations` (promotion-strategy-common.mjs): the batch action is enabled only when EVERY selected row has the operation not greyed out, and its
// tooltip says why not: 已选策略中，包含有生效中/已失效的策略，暂不支持批量删除. A strategy whose row does not offer 删除 (type 5, not grey) is BLOCKED here and never sent.
// CITE 1598_ba00bc86b5.js @425025 key:"batch_del",disabled:e.filter(e=>(null==e?void 0:e.type)===N.ON.DELETE&&!(null==e?void 0:e.is_grey)).length!==eh.length,disabledTip:"已选策略中，包含有生效中/已失效的策略，暂不支持批量删除",icon:(0,a.jsx)(u.ZP.DeleteIcon,{}),action:()=>{(0,Z.HK)("click_button",{button_for:"批量删除",page_name:"推广策略列表"}),eT(N.ON.DELE
//
// THE ANSWER: data.error_infos — the strategies of the request that FAILED (the page's "部分策略删除失败" dialog). An entry that carries strategy_id is attributed to it; when ONE strategy
// was asked a single entry can only be about it; several entries without an id cannot be attributed (every target is then unknown and the read-back decides). Success is `st` 0.
//
// THE READ-BACK is an ABSENCE: the strategy has no row in the drawer's list any more. That counts only when the list is COMPLETE (a short last page, or the answer's own total reached,
// nothing repeated): a partial list proves nothing and leaves the target ACCEPTED_UNVERIFIED. The page has a tag 次日0点移除 (is_del_next_day, removal scheduled): whether a delete
// takes effect at once or at 00:00 next day is not known, so a row that is still there — with or without that tag — is reported with its state and is never called deleted.
// RESTORE: none (restorable: false). A delete is not undone by writing a value back.

import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, strategyDeleteRequest,
} from './promotion-write-common.mjs';
import { DESIGNATED_EFFECT, DESIGNATED_FLAG, DESIGNATED_FLAG_HELP, DESIGNATED_OPTION, KINDS_HELP, OP, STRATEGY_MAX_TARGETS, designatedRefusal, offersWords, readStrategyTargets, runStrategyWrite, strategyStateText, strategyWords } from './promotion-strategy-common.mjs';

export const options = {
    product: { type: 'string' }, id: { type: 'string' }, ...DESIGNATED_OPTION, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-strategy-delete — DELETE commission strategies of one promoted product; it cannot be undone (WRITE: a preview unless --execute)

  --product <id>       the product whose strategies these are (digits), as "buyin delivered-products" prints it (productId)
  --id <ids>           strategy ids (digits, comma separated, at most ${STRATEGY_MAX_TARGETS}), as "buyin promotion-strategy-state --product <id>" prints them (strategyId)
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "delete", "from": "<the state text a preview printed>"')}  (--product is still given)
${DESIGNATED_FLAG_HELP}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品 › 查看 › 策略, "删除" of a row / "批量删除" of a selection — the page's StrategyDel. This is a DELETE, not a close: the page's own dialog says
that afterwards the cooperating creators' information under that commission can no longer be viewed. IT CANNOT BE UNDONE: no restore list is given and none is promised;
"buyin promotion-strategy-create" makes a new public commission for a product that has none, what the deleted strategy held is not brought back. "buyin promotion-strategy-close"
is the reversible way to stop a strategy.
${KINDS_HELP}
The drawer has another delete-like function that this command is NOT: 移除 / 取消移除 of one cooperating creator inside a designated-creator strategy (the page's StrategyEdit with
del_users, after "确认移除合作达人？"). It names creators, belongs to no command of this loop, and is handled in the page.
What it does: reads the product's strategies (the drawer's list, all pages up to 250 strategies), then — with --execute — reads them once more, sends ONE request,
POST /pc/api/strategy/del { strategy_ids: "a,b" }, and reads the list back. A strategy is deleted only where the platform offers it (its row's operations carries 删除, type 5,
not greyed out; the page's tooltip: strategies that are effective or have become invalid cannot be deleted in batch). The requested state is that the strategy has NO row any more:
that counts only when the list is complete (a partial list proves nothing and leaves the target ACCEPTED_UNVERIFIED). Whether a delete takes effect at once or at 00:00 next
day is not known (the page has a tag 次日0点移除): a row that is still there is reported with its state, never called deleted. The answer's data.error_infos names the
strategies that failed; an entry without an id can be attributed only when one strategy was asked.
The state is printed as the platform's codes: status=<n> kind=<n|absent> offers=<operation types> grey=<operation types> removal=<true|false|absent>
(kind 1 全部达人, 2 指定达人, 3 条件圈选达人; status 1 生效中, 2 已结束, 3 已失效, 4 待生效; operation types: 1 关闭, 2 恢复推广, 3 编辑, 4 复制, 5 删除 …).
Not verified: the request itself, the strategy list (no answer was ever seen: the row contract is the page's code), when a delete takes effect.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    const { productId, targets } = readStrategyTargets(opts, { word: 'delete' });
    return runStrategyWrite({
        command: 'promotion-strategy-delete', endpointName: 'strategy/del', answer: 'strategy_del', productId, targets, maxTargets: STRATEGY_MAX_TARGETS,
        evaluate(s) {
            const blocked = [];
            // a strategy that names its creators is outside this loop (promotion-strategy-common.mjs says why)
            const designated = designatedRefusal(s.kind, 'delete it', { allowed: opts.designated === true, flag: DESIGNATED_FLAG });
            if (designated !== null) blocked.push(designated);
            if (!s.offered.includes(OP.DELETE)) {
                blocked.push(s.grey.includes(OP.DELETE)
                    ? 'the row shows 删除 greyed out: the platform disables it'
                    : `the row does not offer 删除 (it offers ${offersWords(s)}): the page enables 删除 only where the platform offers it`);
            }
            return {
                desired: 'deleted', noChange: false, blocked,
                previewDetail: blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${strategyWords(s)})`
                    : `${strategyWords(s)} -> DELETE, which cannot be undone.${s.kind === 2 ? ` ${DESIGNATED_EFFECT.delete}.` : ''} The page says the cooperating creators' information under that commission can no longer be viewed afterwards. State now: ${strategyStateText(s)}`,
            };
        },
        request: (strategyIds) => strategyDeleteRequest(strategyIds),
        // a deleted strategy is gone from a complete list; one still listed may only be the drawer lagging (seen 2026-10-22): wait for it, a few times
        settled: (state) => state === null,
        extra: () => ({
            irreversible: true,
            restoreHint: 'nothing restores a deleted strategy; "buyin promotion-strategy-create" makes a new public commission for a product that has none, what the deleted one held is gone',
        }),
    }, opts, ctx);
}
