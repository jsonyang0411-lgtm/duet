// `buyin promotion-strategy-recover`: RECOVER a closed commission strategy of ONE promoted product — the strategy drawer's "恢复推广" of a row (推广管理 › 已推广商品 › 查看 › 策略).
// Function BY-04.12. It is the way back of `buyin promotion-strategy-close` while the platform still offers it. It does not create anything and it does not touch the product's
// promotion; a strategy that is not closed does not offer it.
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified
// OFFLINE against a fake platform that answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence
// grade B for the request (the page's own front-end code, bundle store, read offline 2026-09-30), NONE for the strategy list it reads and reads back (no answer of it has been seen:
// promotion-strategy-common.mjs says which part of a row is the page's reading and how strictly it is checked).
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js)
//   POST /pc/api/strategy/recover, Content-Type application/json, body { strategy_id: "<id>" } — ONE strategy; the drawer has no batch form, and the answer is not read
// CITE 1598_ba00bc86b5.js @420237 StrategyRecover({strategy_id:t}).then(r).catch(s);break;case N.ON.EDIT_STRATEGY:Array.isArray(i)||6!==i.source?(0,C.OQ)("edit",t,$):_.ZP.warning({title:(0,a.jsxs)("span",{children:[(0,a.jsx)(u.ZP.WarningIcon,{style:{color:"#c21",marginRight:8,verticalAlign:
// CITE smallShop_14614dd942.js @3376720 StrategyRecover(t,n){let r=`${this.uriPrefix}/pc/api/strategy/recover`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}StrategyCreate(t,n){let r=`${this.uriPrefix}/pc/api/strategy/create`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}StrategyMigrationProducts(t,n){let r=(0,X.Xl)(t),o
//   The Content-Type is application/json exactly, no charset (promotion-write-common.mjs header).
//
// A DESIGNATED-creator strategy (valid_kol_range 2) is REFUSED on top of that: it names its creators and its own flows are not modelled here (promotion-strategy-common.mjs,
// `designatedRefusal`); nothing is sent for it.
// WHICH ROWS OFFER IT: the row's `operations` is the platform's word for what it offers (promotion-strategy-common.mjs). The page's commission cell reads the presence of the
// operation RECOVER_PROMOTE (type 2) to disable the commission edit of a closed strategy, so a row that offers it is a closed one. A strategy whose row does not offer 恢复推广
// (type 2, not greyed out) is BLOCKED here and never sent; a row that offers 关闭 and not 恢复推广 is an effective strategy: already what a recover asks for (NO_CHANGE_NEEDED).
//
// THE READ-BACK is the drawer's list again (`buyin promotion-strategy-state`): the requested state is that the row no longer offers 恢复推广 AND the strategy is in effect again —
// status 1 (生效中) or 4 (待生效), or the row offers 关闭 (the page's words for an effective strategy). A row that no longer offers 恢复推广 only because the strategy has ENDED (status 2 / 3)
// is no proof of a recovery (it may simply have run out, whatever the platform did with the write): it is reported as it reads (ACCEPTED_UNVERIFIED). What a recovered row looks like
// was never seen: a row that does not show the requested state is ACCEPTED_UNVERIFIED, never a success. RESTORE: not a value; `buyin promotion-strategy-close` closes it again.

import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, strategyRecoverRequest,
} from './promotion-write-common.mjs';
import { DESIGNATED_EFFECT, DESIGNATED_FLAG, DESIGNATED_FLAG_HELP, DESIGNATED_OPTION, KINDS_HELP, OP, designatedRefusal, offersWords, parseStrategyStateText, readStrategyTargets, runStrategyWrite, strategyStateText, strategyWords } from './promotion-strategy-common.mjs';

export const options = {
    product: { type: 'string' }, id: { type: 'string' }, ...DESIGNATED_OPTION, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-strategy-recover — recover a closed commission strategy of one promoted product (WRITE: a preview unless --execute)

  --product <id>       the product whose strategy this is (digits), as "buyin delivered-products" prints it (productId)
  --id <id>            ONE strategy id (digits), as "buyin promotion-strategy-state --product <id>" prints it (strategyId): the drawer has no batch form for 恢复推广
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "recover", "from": "<the state text a preview printed>"')}  (--product is still given; one target)
${DESIGNATED_FLAG_HELP}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品 › 查看 › 策略, "恢复推广" of a row — the page's StrategyRecover. It is the way back of "buyin promotion-strategy-close" while the platform offers
it; it creates nothing and does not touch the product's promotion.
${KINDS_HELP}
What it does: reads the product's strategies (the drawer's list, all pages up to 250 strategies), then — with --execute — reads them once more, sends ONE request,
POST /pc/api/strategy/recover { strategy_id }, and reads the list back. The strategy is recovered only where the platform offers it (its row's operations carries 恢复推广,
type 2, not greyed out); one whose row offers 关闭 and not 恢复推广 is an effective strategy and needs no change. The requested state is that the row no longer offers 恢复推广 and
the strategy is in effect again (status 1 or 4, or 关闭 offered): an ended strategy offers no 恢复推广 either and is not proof. What a recovered row shows was never seen, so a row that
does not show the requested state is ACCEPTED_UNVERIFIED. The page reads nothing from the answer.
Restore: none as a list. "buyin promotion-strategy-close --product <id> --id <strategy id>" closes it again.
The state is printed as the platform's codes: status=<n> kind=<n|absent> offers=<operation types> grey=<operation types> removal=<true|false|absent>
(kind 1 全部达人, 2 指定达人, 3 条件圈选达人; status 1 生效中, 2 已结束, 3 已失效, 4 待生效; operation types: 1 关闭, 2 恢复推广, 3 编辑, 4 复制, 5 删除 …).
Not verified: the request itself, the strategy list (no answer was ever seen: the row contract is the page's code), what a recovered strategy looks like.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    const { productId, targets } = readStrategyTargets(opts, { word: 'recover', single: true });
    return runStrategyWrite({
        command: 'promotion-strategy-recover', endpointName: 'strategy/recover', answer: 'strategy_recover', productId, targets, maxTargets: 1,
        evaluate(s) {
            const offersRecover = s.offered.includes(OP.RECOVER);
            // An effective strategy offers 关闭 and no 恢复推广: it is already what a recover asks for.
            const noChange = s.offered.includes(OP.CLOSE) && !offersRecover;
            const blocked = [];
            // a strategy that names its creators is outside this loop (promotion-strategy-common.mjs says why)
            const designated = designatedRefusal(s.kind, 'recover it', { allowed: opts.designated === true, flag: DESIGNATED_FLAG });
            if (designated !== null) blocked.push(designated);
            if (!noChange && !offersRecover) {
                blocked.push(s.grey.includes(OP.RECOVER)
                    ? 'the row shows 恢复推广 greyed out: the platform disables it'
                    : `the row does not offer 恢复推广 (it offers ${offersWords(s)}): the page shows it only for a closed strategy`);
            }
            return {
                desired: 'recovered: 恢复推广 no longer offered, and the strategy in effect again (status 1 生效中 or 4 待生效, or 关闭 offered)',
                // the POSITIVE state: a strategy that ran out (status 2 / 3) offers no 恢复推广 either, and is no proof of a recovery
                matches: (v) => { const p = parseStrategyStateText(v); return p !== null && !p.offers.includes(OP.RECOVER) && (p.status === 1 || p.status === 4 || p.offers.includes(OP.CLOSE)); },
                noChange, blocked,
                previewDetail: blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${strategyWords(s)})`
                    : `${strategyWords(s)} -> recover (恢复推广).${s.kind === 2 ? ` ${DESIGNATED_EFFECT.recover}.` : ''} State now: ${strategyStateText(s)}`,
            };
        },
        request: (strategyIds) => strategyRecoverRequest(strategyIds[0]),
        extra: () => ({ restoreHint: 'buyin promotion-strategy-close --product <product id> --id <strategy id> closes it again' }),
    }, opts, ctx);
}
