// `buyin promotion-strategy-close`: CLOSE commission strategies of ONE promoted product — the strategy drawer's "关闭" of a row and "批量关闭" of a selection (推广管理 › 已推广商品
// › 查看 › 策略). Function BY-04.12. A close is not a delete and not a pause of the promotion: it ends the strategy's commission (the page says: at 00:00 the next day, the creators
// covered by it are notified then, and they stop selling the product at that commission); `buyin promotion-strategy-recover` is the drawer's 恢复推广, `-delete` its 删除.
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified
// OFFLINE against a fake platform that answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence
// grade B for the request (the page's own front-end code, bundle store, read offline 2026-09-30), NONE for the strategy list it reads and reads back (no answer of it has been seen:
// promotion-strategy-common.mjs says which part of a row is the page's reading and how strictly it is checked).
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js; every CITE line here and in promotion-strategy-common.mjs is checked against the bundle store)
//   POST /pc/api/strategy/close, Content-Type application/json, body { strategy_ids: "<id>,<id>" } — the ids joined with commas as a TEXT, one id for a single strategy
// CITE 1598_ba00bc86b5.js @419959 StrategyClose({strategy_ids:t});(null==i?void 0:null===(e=i.error_infos)||void 0===e?void 0:e.length)?(ew({list:null==i?void 0:i.error_infos,type:"close"}),s()):(d.ZP.success("关闭成功"),r(""))})}));break;case N.ON.RECOVER_PROMOTE:g.buyin_plan_api_serviceClient.StrategyRecover({strategy_id:t})
// CITE smallShop_14614dd942.js @3376480 StrategyClose(t,n){let r=`${this.uriPrefix}/pc/api/strategy/close`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}StrategyDel(t,n){let r=`${this.uriPrefix}/pc/api/strategy/del`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}StrategyRecover(t,n){let r=`${this.uriPrefix}/pc/a
//   The Content-Type is application/json exactly, no charset (promotion-write-common.mjs header). The page's own confirmation words are quoted in the preview and the help.
//
// A DESIGNATED-creator strategy (valid_kol_range 2) is REFUSED on top of that: it names its creators, the page says a close notifies them at 00:00, and its own flows for that kind are not
// modelled here (promotion-strategy-common.mjs, `designatedRefusal`); nothing is sent for it.
// WHICH ROWS OFFER IT: the page's own switch is the row's `operations` — the drawer renders the actions the platform offers, an entry with is_grey true is disabled, and the batch
// action is enabled only when EVERY selected row has the operation not greyed out. A strategy whose row does not offer 关闭 (type 1, not grey) is BLOCKED here and never sent.
// CITE 1598_ba00bc86b5.js @425791 key:"batch_close",icon:(0,a.jsx)(I.Tw,{style:{verticalAlign:"-0.24em"}}),disabled:e.filter(e=>(null==e?void 0:e.type)===N.ON.CLOSE&&!(null==e?void 0:e.is_grey)).length!==eh.length,disabledTip:"已选策略中可能包含已失效/已结束的佣金策略、或生效中的阶梯佣金策略；或生效中的全部达人策略（同时存在生效中的按条件选达人策略）",action:()=>{(0,Z.HK)("click_butt
//   A strategy whose row offers 恢复推广 (type 2) and no 关闭 is already closed or pending its close: nothing to do (NO_CHANGE_NEEDED).
//
// THE ANSWER: data.error_infos — the strategies of the request that FAILED (the page's "部分策略关闭失败" dialog shows each one's kind, commission, period and error_reason and counts
// the successes as total − failed). An entry that carries strategy_id is attributed to it; when ONE strategy was asked a single entry can only be about it; several entries without
// an id cannot be attributed (every target is then unknown and the read-back decides). Success is `st` 0; a failure-looking part this reading does not know is an anomaly.
//
// THE READ-BACK is the drawer's list again (`buyin promotion-strategy-state`): the requested state is that the row no longer offers 关闭 AND offers 恢复推广 (the page's word for a
// strategy that is closed or pending its close). A row that has ENDED (status 2 or 3) offers no 关闭 either and is no proof: the strategy may simply have run out, whatever the
// platform did with the write — it is reported as it reads (ACCEPTED_UNVERIFIED), never as a success. What a row looks like right after a close is not known (no answer of the
// list was ever seen): a row that does not show the requested state yet is ACCEPTED_UNVERIFIED too — read it again after 00:00. A product without any effective strategy is what the table's status 3 describes (策略关闭,
// tip 商品暂无生效中佣金策略) and `buyin promotion-strategy-create` gives such a product a strategy; that closing the last strategy leads to it was never seen.
// RESTORE: not a value. `buyin promotion-strategy-recover --product <id> --id <strategy id>` is the drawer's 恢复推广 while the platform offers it (one strategy per run); once
// the close has taken effect the way back is not known, so `restore` is empty on purpose.

import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, strategyCloseRequest,
} from './promotion-write-common.mjs';
import {
    DESIGNATED_EFFECT, DESIGNATED_FLAG, DESIGNATED_FLAG_HELP, DESIGNATED_OPTION, KINDS_HELP, OP, STRATEGY_MAX_TARGETS, designatedRefusal, offersWords, parseStrategyStateText, readStrategyTargets, runStrategyWrite, strategyStateText, strategyWords,
} from './promotion-strategy-common.mjs';

export const options = {
    product: { type: 'string' }, id: { type: 'string' }, ...DESIGNATED_OPTION, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-strategy-close — close commission strategies of one promoted product (WRITE: a preview unless --execute)

  --product <id>       the product whose strategies these are (digits), as "buyin delivered-products" prints it (productId)
  --id <ids>           strategy ids (digits, comma separated, at most ${STRATEGY_MAX_TARGETS}), as "buyin promotion-strategy-state --product <id>" prints them (strategyId)
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "close", "from": "<the state text a preview printed>"')}  (--product is still given)
${DESIGNATED_FLAG_HELP}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品 › 查看 › 策略, "关闭" of a row / "批量关闭" of a selection — the page's StrategyClose. It closes the strategy (关闭展示策略); it deletes nothing
and it does not touch the product's promotion. The page's own words: 关闭将于次日 0 点生效; 达人将收到次日 0 点策略关闭的通知; 关闭后，达人售卖商品不再按策略佣金率生效. For the
all-creator strategy: 只有先关闭本商品下圈选人群的佣金策略后，才可关闭全部达人的佣金策略. A product without any effective strategy is what the table's status 3 describes (策略关闭,
tip 商品暂无生效中佣金策略); that closing the last strategy leads to it was never seen.
${KINDS_HELP}
What it does: reads the product's strategies (the drawer's list, all pages up to 250 strategies), then — with --execute — reads them once more, sends ONE request,
POST /pc/api/strategy/close { strategy_ids: "a,b" }, and reads the list back. A strategy is closed only where the platform offers it (its row's operations carries 关闭, type 1,
not greyed out); one whose row offers 恢复推广 instead is already closed or pending its close and needs no change. The requested state is that the row no longer offers 关闭 and
offers 恢复推广: an ended strategy is not proof (it may simply have run out), and what a row shows right after a close was never seen, so a row that does not show the requested
state yet is ACCEPTED_UNVERIFIED — read it again after 00:00.
The answer's data.error_infos names the strategies that failed; an entry without an id can be attributed only when one strategy was asked.
Restore: none as a list. "buyin promotion-strategy-recover --product <id> --id <strategy id>" is the drawer's 恢复推广 while the platform offers it (one strategy per run).
The state is printed as the platform's codes: status=<n> kind=<n|absent> offers=<operation types> grey=<operation types> removal=<true|false|absent>
(kind 1 全部达人, 2 指定达人, 3 条件圈选达人; status 1 生效中, 2 已结束, 3 已失效, 4 待生效; operation types: 1 关闭, 2 恢复推广, 3 编辑, 4 复制, 5 删除 …).
Not verified: the request itself, the strategy list (no answer was ever seen: the row contract is the page's code), what a closed strategy looks like, the timing.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

const NEXT_DAY = 'the page says a close takes effect at 00:00 the next day, that the creators covered by the strategy are notified then, and that they stop selling the product at the strategy\'s commission afterwards';
const ALL_CREATORS = 'the page says the all-creator strategy can be closed only after the product\'s condition-circle strategies are closed (the platform decides)';
const SECKILL = 'source 6: created by a seckill activity — the page warns that changing it affects the creators\' commission in that activity';

export async function run(opts, ctx) {
    const { productId, targets } = readStrategyTargets(opts, { word: 'close' });
    return runStrategyWrite({
        command: 'promotion-strategy-close', endpointName: 'strategy/close', answer: 'strategy_close', productId, targets, maxTargets: STRATEGY_MAX_TARGETS,
        evaluate(s) {
            const offersClose = s.offered.includes(OP.CLOSE);
            // Already closed (or its close pending): the platform offers 恢复推广 where it no longer offers 关闭.
            const noChange = s.offered.includes(OP.RECOVER) && !offersClose;
            const blocked = [];
            // a strategy that names its creators is outside this loop (promotion-strategy-common.mjs says why)
            const designated = designatedRefusal(s.kind, 'close it', { allowed: opts.designated === true, flag: DESIGNATED_FLAG });
            if (designated !== null) blocked.push(designated);
            if (!noChange && !offersClose) {
                blocked.push(s.grey.includes(OP.CLOSE)
                    ? 'the row shows 关闭 greyed out: the platform disables it'
                    : `the row does not offer 关闭 (it offers ${offersWords(s)}): the page enables 关闭 only where the platform offers it`);
            }
            const notes = [NEXT_DAY, ...(s.kind === 1 ? [ALL_CREATORS] : []), ...(s.kind === 2 ? [DESIGNATED_EFFECT.close] : []), ...(s.source === 6 ? [SECKILL] : [])];
            return {
                desired: 'closed: 关闭 no longer offered, and 恢复推广 offered',
                // the POSITIVE state only: a strategy that has ended (status 2 / 3) offers no 关闭 either, and it may simply have run out, whatever the platform did with the write
                matches: (v) => { const p = parseStrategyStateText(v); return p !== null && !p.offers.includes(OP.CLOSE) && p.offers.includes(OP.RECOVER); },
                noChange, blocked,
                previewDetail: blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${strategyWords(s)})`
                    : `${strategyWords(s)} -> close. ${notes.join('; ')}. State now: ${strategyStateText(s)}`,
            };
        },
        request: (strategyIds) => strategyCloseRequest(strategyIds),
        extra: () => ({ restoreHint: 'the drawer\'s 恢复推广 while the platform offers it: buyin promotion-strategy-recover --product <product id> --id <strategy id> (one strategy per run); once the close took effect the way back is not known' }),
    }, opts, ctx);
}
