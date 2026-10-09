// `buyin promotion-low-cos-edit`: raise the commission of strategies that do not reach the platform's minimum-commission threshold ("最低佣金门槛") — the submit of the 推广管理 page's
// 批量佣金 drawer (batch-lowcos-drawer), where EVERY listed strategy gets its OWN commission in one request. Function BY-04.08. Its read side is `buyin promotion-low-cos-strategies`
// (which strategies the drawer lists) and `buyin promotion-low-cos-notice` (whether the shop has any); `buyin promotion-strategy-cos-ratio` changes the commission of one strategy
// anywhere, `buyin promotion-cos-ratio` the all-creator strategy of several products with one value.
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified
// OFFLINE against a fake platform that answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence grade
// B for the request (the page's own front-end code, bundle store, read offline 2026-09-30), NONE for the two lists it reads (the drawer's list and the product's strategy list: no
// answer of either has been seen); the shop's low-commission notice (`buyin promotion-low-cos-notice`) listed no item in any of its 4 captured answers, so no strategy under the
// threshold has ever been seen at all.
//
// THE REQUEST (the 推广管理 chunk 4318_d53e11fdac.js; every CITE line in these files is checked against the bundle store)
//   POST /pc/api/strategy/batchEditStrategyCosRatio, Content-Type application/json, body
//     { edit_strategy_cos_ratio_input: [{ strategy_id, product_id, cos_ratio_info: { cos_ratio, ladder_cos_ratio, cos_ratio_type } }, …] }
//   one entry per SELECTED strategy, in the order of the drawer's list (the page walks the form's values, built from the list rows in order); product_id is the list row's
//   product_info.product_id as text; the values are what the form holds — the kind (cos_ratio_type 1 固定佣金 / 3 双佣金), the commission, and the second value of a double one:
// CITE 4318_d53e11fdac.js @206435 var o=(null==e?void 0:e.values)||{},t=Object.keys(o||{}).filter(e=>ec.includes(e)).map(e=>{var i,t,l,n,r,a=ee.find(i=>i.strategy_id===e);return{strategy_id:e,product_id:String(null!==(r=null==a?void 0:null===(i=a.product_info)||void 0===i?void 0:i.product_id)&&void 0!==r?r:""),cos_ratio_info:{cos_ra
// CITE 4318_d53e11fdac.js @206935  l=yield M.buyin_plan_api_serviceClient.BatchEditStrategyCosRatio({edit_strategy_cos_ratio_input:t});(null==l?void 0:l.code)===0?(u.ZP.success("修改成功，可能需要几分钟时间处理和更新数据，请稍等"),Q()
// CITE smallShop_14614dd942.js @3404204 BatchEditStrategyCosRatio(t,n){let r=`${this.uriPrefix}/pc/api/strategy/batchEditStrategyCosRatio`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}GetSelectKolNum(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/merchant_cps/get_select_kol_num${r}`;return(0,i.Ro)(o,{method:X.UD,headers:X.A}
//   The form's values start from the list row (kind, commission and second value as the row has them; a fixed commission keeps the row's second value, a row without one has none and
//   the key is left out of the JSON):
// CITE 4318_d53e11fdac.js @197365 ef=(0,a.useCallback)((0,t._)(function*(){var e=arguments.length>0&&void 0!==arguments[0]?arguments[0]:1;if(!er){ea(!0),e_(!1);try{var i=yield M.buyin_plan_api_serviceClient.GetShopLowCosStrategyList({product_info:q.product_info,valid_kol_filter:q.valid_kol_filter,cos_type:q.cos_type,page:e,pageSize:
//   The kind codes are the page's (1 固定, 2 阶梯, 3 双佣金):
// CITE smallShop_14614dd942.js @3414752 m={normal:1,stepped:2,ad_double_cos:3},v={AllKolStrategy:1,OrientKolStrategy:2,ConditionCircleStrategy:3},g={AllianceHomePageBatch:1,DouDianHomePageBatch:2},y={CommonPlan:0,CommonPlanRec:1,OpportunityCenterRec:2,OpportunityCenterSame:3,DouDianRecommend:4,Allia
//   and the drawer's own kind of a strategy is `kol_type` (1 全部达人, 2 指定达人, 3 按条件达人):
// CITE smallShop_14614dd942.js @3406131 u={All:1,Designation:2,Circle:3}},906176:function(t,n,r){"use strict";r.r(n),r.d(n,{IndustryZoneData
//   The Content-Type is application/json exactly, no charset (promotion-write-common.mjs header).
//
// A DESIGNATED-creator strategy (the drawer row's kol_type 2) is REFUSED here: it names its creators, so a commission change reaches them, the page has flows of its own for that kind
// (promotion-strategy-common.mjs, `designatedRefusal`, says which and cites them) and none of them is modelled here; nothing is sent for it. Strategies of the other kinds are changed
// as the checks below allow.
//
// WHAT THE PAGE CHECKS BEFORE IT SENDS: each selected strategy's commission must lie in the PRODUCT'S own range (allKolCosLimit: lower_limit .. upper_limit; a designated-creator
// strategy uses its own orien_kol_cos_ratio_limit), else the form refuses with "不满足最低佣金门槛"; the drawer shows the row's own minimum (low_cos_info.low_cos_limit):
// CITE 4318_d53e11fdac.js @196266 L=(e,i,o,t,l,n)=>{var r=e?1:i,a=o;return t===k.KolType.Designation&&(r=e?1:l,a=e?n-1:n),{min_ratio:r,max_ratio:a}},R={[k.KolType.All]:"全部达人",[k.KolType.Designation]:"指定达人",[k.KolType.Circle]:"按条件达人"},P=1;i.Z=e=>{var i,o,z,U,Y,F,{visibl
//   This tool reads no per-product range (no answer of that request with product ids was ever seen): it holds every value to a whole number from 1 to 50 as ITS OWN bound and prints the
//   row's minimum next to it; the platform decides the rest. It does NOT switch a strategy between fixed and double commission (the form's kind selector can): a fixed one is set with
//   "N", a double one with "N/M" (日常 / 投放期), and only strategies that already are of that kind. A stepped commission (kind 2) is not covered.
//
// THE ANSWER: the page reads `code` (0: "修改成功，可能需要几分钟时间处理和更新数据，请稍等", else its `msg`) and nothing from `data`: a clean answer is acknowledgement only and names no target.
// The platform PROCESSES IT LATER ("may need a few minutes to process and update the data"), so the read-back right after the write may still show the old values: that is
// ACCEPTED_UNVERIFIED, never a failure — read the strategies again with `buyin promotion-strategy-state --product <id>` a few minutes later. Success is `st` 0.
//
// READ-BACK: the PRODUCT'S strategy list (the drawer of `buyin promotion-strategy-state`, one read per product), not the low-commission list: a strategy that reached its minimum leaves
// the low-commission list, which says nothing about its new commission. The value compared is the strategy's own commission in its kind: "N" (fixed) or "N/M" (double).
// RESTORE: the old values are in the result's `restore` and `restoreAgreements` (one per product and value, for `buyin promotion-strategy-cos-ratio --product <id> --agreement <file>`):
// the strategies are no longer in the low-commission list once they reach the minimum, so this command cannot be the way back — and the platform may refuse a commission below the
// minimum; a decrease is also scheduled for 00:00 the next day (promotion-strategy-cos-ratio.mjs). A previous value this tool's commands cannot write (outside 1-50) has no agreement.

import { usageError } from '../../errors.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement } from '../../write-command.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, COMMISSION_BASIS, OUTCOME_HELP, SITE, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS,
    approvedCommission, checkOut, commissionInRange, commissionValueText, lowCosBatchRequest, parseAnswer, parseCommissionValue,
} from './promotion-write-common.mjs';
import { KINDS_HELP, STRATEGY_MAX_TARGETS, designatedRefusal, kindText, readLowCosRows, readStrategyRows } from './promotion-strategy-common.mjs';

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, 'ad-to': { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-low-cos-edit — raise the commission of strategies under the minimum-commission threshold, each to its own value (WRITE: a preview unless --execute)

  --id <ids>           strategy ids (digits, comma separated, at most ${STRATEGY_MAX_TARGETS}), as "buyin promotion-low-cos-strategies --raw" lists them (strategy_id); every one must be in that list
  --to <n>             the commission, a whole number from 1 to 50 (this tool's own bound); one value for every target. A double commission is "N/M" (日常 / 投放期) or --ad-to
  --ad-to <n>          the double commission's second value (投放期佣金率), a whole number from 1 to 50: sets a 双佣金 (only strategies that already carry one)
  --from <n>           optional: the commission you approved as the current one — a target that no longer reads it is not written (STATE_CONFLICT); a double one is "N/M"
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "15" or "15/20", "from": "9" or "9/12"')}  Each target has its OWN value here (that is what the page's drawer does).
${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品 › the 低佣金 notice's 批量修改 drawer ("以下策略不满足最低佣金门槛，已无法挂车带货" once the shop's threshold is in force) — its submit, the page's
BatchEditStrategyCosRatio. It changes the commission of strategies that exist and are listed there; it creates, closes and deletes nothing.
${KINDS_HELP} (Here a strategy's kind is the drawer row's kol_type.)
What it does: reads the drawer's list (all pages up to 200 strategies; GET /pc/api/strategy/getShopLowCosStrategyList), then — with --execute — reads it once more, sends ONE request,
POST /pc/api/strategy/batchEditStrategyCosRatio { edit_strategy_cos_ratio_input: [{ strategy_id, product_id, cos_ratio_info }] } (one entry per target, in the drawer's order, each with
its own commission), and reads back the strategies of each product involved (GET /pc/api/strategy/getStrategyList, once per product). A target that is not in the drawer's list is not
sent (once the list is complete it is proven absent: the strategy does not reach below the threshold, or no longer does). It does not switch a strategy between fixed and double, and a
stepped commission is not covered. The row's own minimum (low_cos_limit) is printed; the product's range and the minimum are not enforced here (the platform decides).
The printed request shows every product_id as <digits> (the write base hides a digit run that is not a target's own id, and the targets here are strategy ids); the request that is
sent carries the real product ids, and the result's "strategies" pairs each strategy_id with its product (the result's requestMasking says so).
Processing: the platform processes the change LATER (the page: 可能需要几分钟时间处理和更新数据): right after the write a strategy usually still reads its old commission
(ACCEPTED_UNVERIFIED, not a failure) — read it again a few minutes later with "buyin promotion-strategy-state --product <id>". The answer names no target: a clean answer is acknowledgement only.
Restore: the result's restore and restoreAgreements hold the old values (one per product and value, for "buyin promotion-strategy-cos-ratio --product <id> --agreement <file>"); this
command cannot be the way back (a strategy that reaches the minimum leaves the drawer's list), the platform may refuse a commission below the minimum, and a decrease is scheduled for 00:00
the next day.
The value is printed as "N" (fixed) or "N/M" (double), the platform's numbers (whole percent on the page).
Not verified: the request itself, the drawer's list and the strategy list (no answer of either was ever seen: the row contracts are the page's code), the double commission's second value as a
read-back field, what the platform does with a value below the minimum, how long the processing takes.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

/** The targets as given: `--id` ids with `--to` (and `--from`), or an agreement; values parsed later. No --product: the products come from the drawer's list. */
function readLowCosTargets(opts) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined || opts['ad-to'] !== undefined) throw usageError('give --agreement, or --id (with --to / --from), not both');
        return readAgreement(opts.agreement, { max: STRATEGY_MAX_TARGETS }).map(({ id, to, from }) => ({ id, to, from }));
    }
    if (opts.id === undefined) throw usageError('--id (strategy ids, as "buyin promotion-low-cos-strategies --raw" lists them) or --agreement is required');
    if (opts.to === undefined) throw usageError('--to is required');
    return parseIdList(opts.id, { name: 'id', max: STRATEGY_MAX_TARGETS }).map((id) => ({ id, to: opts.to, from: opts.from ?? null }));
}

/** The commission a drawer row reads as, in its own kind: "9", "9/12", or a parenthesised note when the row cannot say. */
function rowText(lc) {
    if (lc.cosRatio === null) return '(the row carries no cos_ratio.cos_ratio)';
    if (lc.cosRatioType !== 3) return String(lc.cosRatio);
    return lc.ladderCosRatio === null ? `(${lc.cosRatio}; the row carries no cos_ratio.ladder_cos_ratio)` : `${lc.cosRatio}/${lc.ladderCosRatio}`;
}

/** A strategy as the product's strategy list reads it, in its own kind: "9", "9/12", or a parenthesised note. */
function strategyText(s) {
    if (s.cosRatio === null) return '(the row carries no cos_ratio.cos_ratio)';
    if (s.cosRatioType !== 3) return String(s.cosRatio);
    return s.ladderCosRatio === null ? `(${s.cosRatio}; the row carries no cos_ratio.ladder_cos_ratio)` : `${s.cosRatio}/${s.ladderCosRatio}`;
}

/** The restore agreements of this command's run: one per product and value, each { product, agreement: { targets: [{ id, to, from }] } } — only for values the strategy command can write. */
function restoreByProduct(restore, productOf) {
    const writable = (text) => {
        const m = /^(\d{1,3})(?:\/(\d{1,3}))?$/.exec(String(text));
        return m !== null && commissionInRange(Number(m[1])) && (m[2] === undefined || commissionInRange(Number(m[2])));
    };
    const groups = new Map();
    const notWritable = [];
    for (const r of restore) {
        if (!writable(r.to)) { notWritable.push({ strategyId: r.targetId, to: r.to }); continue; }
        const key = `${productOf.get(r.targetId)}\u0000${r.to}\u0000${r.from}`;
        const group = groups.get(key) ?? { product: productOf.get(r.targetId), agreement: { targets: [] } };
        group.agreement.targets.push({ id: r.targetId, to: r.to, from: r.from });
        groups.set(key, group);
    }
    return { agreements: [...groups.values()], notWritable };
}

export async function run(opts, ctx) {
    const given = readLowCosTargets(opts);
    const targets = given.map((x) => ({
        id: x.id,
        to: parseCommissionValue(x.to, opts.agreement === undefined ? opts['ad-to'] : undefined, `target ${x.id}: to`, { basis: COMMISSION_BASIS.strategy }),
        from: approvedCommission(x.from, `target ${x.id}`),
    }));
    checkOut(opts);
    const t = await makeWriteTransport(SITE, opts, ctx); // the page transport: a write never obeys DY_TRANSPORT and --transport http is refused here
    try {
        identityAdvice(opts, ctx, t);
        const read = await readLowCosRows(t);
        const targetOf = new Map(targets.map((x) => [x.id, x]));
        // ONE re-read just before the send, shared by the conflict checks and the pre-send check.
        let fresh = null;
        const freshRead = () => { fresh ??= readLowCosRows(t); return fresh; };
        const notComplete = (answer) => `the drawer's list is not known to be complete (${answer.rows.length} rows over ${answer.pages} page(s)${answer.total === null ? '' : `, the answer's total is ${answer.total}`}${answer.duplicates.length ? `, ${answer.duplicates.length} repeated strategy id(s)` : ''}), so a missing row proves nothing`;
        /** The row a target reads as in `answer`: { lc } or { why }. */
        const resolve = (answer, id) => {
            const rows = answer.byId.get(id) ?? [];
            if (rows.length > 1) return { why: `${rows.length} rows carry strategy ${id}: which one is meant cannot be told` };
            if (rows.length === 1) return { lc: rows[0] };
            return { why: answer.complete ? `strategy ${id} is not among the strategies the 低佣金 drawer lists (it is not under the minimum-commission threshold, or no longer is)` : `no row for strategy ${id}; ${notComplete(answer)}` };
        };
        const evaluate = (lc, target) => {
            const dualWanted = target.to.ad !== null;
            const current = rowText(lc);
            const desired = commissionValueText(target.to);
            const noChange = lc.cosRatioType === (dualWanted ? 3 : 1) && current === desired && (target.from === null || target.from === current);
            const blocked = [];
            // a strategy that names its creators is outside this loop (promotion-strategy-common.mjs says why); the drawer's kind of a strategy is its kol_type
            const designated = designatedRefusal(lc.kolType, 'change its commission');
            if (designated !== null) blocked.push(designated);
            if (lc.cosRatioType === null) blocked.push('the row does not say its commission type (cos_ratio.cos_ratio_type; the page would read a missing one as fixed), so nothing is sent');
            else if (lc.cosRatioType !== 1 && lc.cosRatioType !== 3) blocked.push(`the commission type is ${lc.cosRatioType}, neither fixed (1) nor double (3): this command does not cover it`);
            else if (!dualWanted && lc.cosRatioType !== 1) blocked.push(`the commission type is ${lc.cosRatioType}, not fixed (1): the drawer's form can switch it, this command does not (give "N/M" for a double commission)`);
            else if (dualWanted && lc.cosRatioType !== 3) blocked.push(`the commission type is ${lc.cosRatioType}, not double (3): the drawer's form can switch it, this command does not`);
            if (lc.cosRatio === null) blocked.push('the row carries no commission (cos_ratio.cos_ratio): there is nothing to compare or to put back');
            if (lc.cosRatioType === 3 && lc.cosRatio !== null && lc.ladderCosRatio === null) blocked.push('the row does not carry the double commission\'s second value (cos_ratio.ladder_cos_ratio), so a change could be neither checked nor undone');
            const minimum = lc.lowCosLimit === null ? '' : `; the row's minimum is ${lc.lowCosLimit}${target.to.daily < lc.lowCosLimit ? ' and the requested value is BELOW it (the platform decides; the drawer\'s form would refuse a value outside the product\'s range)' : ''}`;
            const words = `strategy ${lc.strategyId}${lc.kolType === null ? '' : `, kind ${lc.kolType}${kindText(lc.kolType) ? ` (${kindText(lc.kolType)})` : ''}`}, ${lc.cosRatioType === 3 ? 'double' : 'fixed'} commission ${current}`;
            return {
                current, desired, noChange, blocked: noChange ? [] : blocked,
                previewDetail: !noChange && blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${words})` : `${words} -> ${desired}${minimum}; the platform processes it later (a few minutes)`,
            };
        };
        const recheck = (id) => async () => {
            const again = await freshRead();
            const r = resolve(again, id);
            if (r.why) return { value: null, conflictDetail: `the target could not be re-read just before the write (${r.why}); nothing was sent` };
            const e = evaluate(r.lc, targetOf.get(id));
            if (!e.noChange && e.blocked.length > 0) return { value: null, conflictDetail: `just before the write the target is no longer offered this action: ${e.blocked.join('; ')}; nothing was sent` };
            return { value: rowText(r.lc) };
        };
        const infoOf = new Map(); // what the request needs of each located target: { productId, cosRatioType, ladderCosRatio }
        const plans = targets.map((target) => {
            const approvedCurrent = target.from === null ? undefined : String(target.from);
            const r = resolve(read, target.id);
            if (r.why) {
                const dup = (read.byId.get(target.id) ?? []).length > 1;
                return dup ? { id: target.id, current: null, desired: null, blocked: [r.why], approvedCurrent } : { id: target.id, current: null, desired: null, located: false, previewDetail: r.why, approvedCurrent };
            }
            const e = evaluate(r.lc, target);
            infoOf.set(target.id, { productId: r.lc.productId, cosRatioType: r.lc.cosRatioType, ladderCosRatio: r.lc.ladderCosRatio });
            return { id: target.id, current: e.current, desired: e.desired, noChange: e.noChange, blocked: e.blocked, previewDetail: e.previewDetail, approvedCurrent, conflictCheck: recheck(target.id) };
        });
        // the entries in the drawer's order (the first read's); each carries its OWN commission
        const requestOf = (accepted) => lowCosBatchRequest(accepted.map((p) => p.id).sort((a, b) => read.order.get(a) - read.order.get(b)).map((id) => {
            const info = infoOf.get(id);
            const target = targetOf.get(id);
            return {
                strategyId: id, productId: info.productId, cosRatio: target.to.daily, cosRatioType: info.cosRatioType,
                ladderCosRatio: info.cosRatioType === 3 ? target.to.ad : (info.ladderCosRatio === null ? undefined : info.ladderCosRatio),
            };
        }));
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: 'strategy_id', endpointName: 'strategy/batchEditStrategyCosRatio', attempts: () => writeAttempts(t), platformIdOf: (id) => id,
            maxTargets: STRATEGY_MAX_TARGETS, restorable: true, readValue: (s) => (s === null ? null : strategyText(s)), watchFields: [],
            describeRequest: (accepted) => { const r = requestOf(accepted); return { method: r.method, path: new URL(r.url).pathname, body: JSON.parse(r.body) }; },
            preSendCheck: async (accepted) => {
                const again = await freshRead();
                const refusals = new Map();
                for (const p of accepted) {
                    const r = resolve(again, p.id);
                    if (r.why) { refusals.set(p.id, `the target could not be re-read just before the write (${r.why}); nothing was sent`); continue; }
                    const e = evaluate(r.lc, targetOf.get(p.id));
                    const info = infoOf.get(p.id);
                    if (e.blocked.length > 0) refusals.set(p.id, `just before the write the target is no longer offered this action: ${e.blocked.join('; ')}; nothing was sent`);
                    else if (e.current !== String(p.current)) refusals.set(p.id, `the target moved between the first read and the write (was ${String(p.current)}, now ${e.current}); nothing was sent`);
                    else if (r.lc.productId !== info.productId || r.lc.cosRatioType !== info.cosRatioType || r.lc.ladderCosRatio !== info.ladderCosRatio) {
                        refusals.set(p.id, 'the row\'s product, commission type or second value changed between the first read and the write; nothing was sent');
                    }
                }
                return refusals.size > 0 ? { perTarget: refusals } : null;
            },
            send: (accepted) => sendWrite(t, SITE, requestOf(accepted)),
            parse: (data, o) => parseAnswer('low_cos_batch', data, { ...o, idKind: 'strategy_id' }),
            verify: async (asked) => {
                const products = [...new Set(asked.map((p) => infoOf.get(p.id).productId))];
                const reads = await mapLimit(products, (productId) => readStrategyRows(t, productId));
                const byProduct = new Map(products.map((productId, i) => [productId, reads[i]]));
                const observed = new Map();
                for (const p of asked) {
                    const again = byProduct.get(infoOf.get(p.id).productId);
                    const rows = again.byId.get(p.id) ?? [];
                    if (rows.length === 1) observed.set(p.id, rows[0]);
                    else if (rows.length === 0 && again.complete) observed.set(p.id, null); // absent, and the list holds every row it counts
                }
                return observed;
            },
        });
        const productOf = new Map([...infoOf].map(([id, info]) => [id, info.productId]));
        const back = restoreByProduct(run.restore, productOf);
        return finishWrite({
            site: SITE, command: 'promotion-low-cos-edit', execute: opts.execute, run, ctx,
            extra: {
                lookup: { via: 'GET /pc/api/strategy/getShopLowCosStrategyList', asked: targets.length, rowsAnswered: read.rows.length, ...(read.total === null ? {} : { total: read.total }), pages: read.pages, complete: read.complete },
                readBackVia: 'GET /pc/api/strategy/getStrategyList (product_id), once per product involved',
                // which product each strategy belongs to (a text of digits that is not a target's id is masked inside the per-target details, so it is listed here)
                strategies: [...infoOf].sort(([a], [b]) => read.order.get(a) - read.order.get(b)).map(([strategyId, info]) => ({ strategyId, productId: info.productId })),
                products: [...new Set([...infoOf.values()].map((i) => i.productId))],
                // the write base hides a digit run that is not a target's own id, and this command's targets are strategy ids: the printed body shows every product_id as <digits>
                ...(run.request === undefined ? {} : {
                    requestMasking: 'the printed request shows every product_id as <digits> (the write base hides a digit run that is not a target\'s own id, and the targets here are strategy ids); the '
                        + 'request that is sent carries the real product ids: match each entry\'s strategy_id to "strategies" (strategyId -> productId)',
                }),
                processing: 'the platform processes the change later (the page: 可能需要几分钟时间处理和更新数据): read the strategies again a few minutes after the write with "buyin promotion-strategy-state --product <id>"',
                ...(back.agreements.length > 0 ? { restoreAgreements: back.agreements } : {}),
                ...(back.notWritable.length > 0 ? { restoreNotWritable: back.notWritable } : {}),
            },
        });
    } finally {
        t.close();
    }
}
