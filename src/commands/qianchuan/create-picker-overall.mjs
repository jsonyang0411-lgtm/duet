// The picker pre-check of the 商品乘方 create: no pair that ANY plan holds is published over. Not a command: it exports no `run`.
//
// WHY. The multi form's 确认发布 dialog says, unconditionally, that publishing a 乘方 plan DELETES "the mutually exclusive 放量投放-全域投放 plans and 控成本投放-全域投放 plans (如有)" and ENDS the
// 小店随心推 orders of the product, irreversibly (CRE index~19.f642e56c.js @29290-36007, module 5396), and recommends "若当前商品和抖音号已在全域投放，也可前往全域升级为乘方计划，升级后原有全域计划投放数据不受影响"
// — the in-place upgrade (plan-upgrade-overall). What the platform deletes is decided on its side and was never read (overall-investigation.md O3). The multi form's own 抖音号 row does not stand in
// the way: the live read of 2026-10-09 (R3) found a pair that a 全域 · 控成本 plan holds NOT disabled (productDisableReasons []), and only a pair a 乘方 plan holds disabled. So this command reads, for
// every pair, what the 全域 create reads — the product picker's row (product-precheck.mjs: ONE GET list-products per pair, the product's id as the keyword, 「只看未投放商品」 off, the 抖音号 of the
// pair, the account type and flags the picker is built from being the two start-up answers already read) — and REFUSES the pair when:
//   - a plan holds it (existingPlans.custom = a 全域 · 控成本 plan, .nobid = a 全域 · 放量 plan, .overall = a 乘方 plan), also where the picker does not gray the row (isCreateRoi2Limit false): the 全域
//     create lets that through, this one does not — the page itself would then publish over the plan;
//   - the shop's 全店托管 plan holds the product (isInUniPromShop): the 全域 create announces that picking it takes it over; what a 乘方 publish does to that plan was never read;
//   - the row carries no isCreateRoi2Limit although the request asks for it (needCreateRoi2LimitStatus): the page reads the flag's absence as "not limited", so the check could not see a hold;
//   - the picker marks the row unavailable for any other reason (a gray-out check, a missing shop authorization, a 渠道品 off the shelf …), with the page's own words.
// A product the picker does not list (PRODUCT_NOT_FOUND), an answer of another shape (SCHEMA_MISMATCH) and an account or 抖音号 whose drawer is another request (NOT_MODELLED) STOP the run, as in the
// 全域 create. The check is made before the verdict and again immediately before the send (reconsultOverallPicker): a plan that appears in between stops the send.

import { PRECHECK_EVIDENCE, blockedText, openPrecheck, picksReport, plansText, readPicks } from './product-precheck.mjs';

export { PRECHECK_EVIDENCE };

/** What the page\'s dialog says publishing does to the plans it excludes (its words, shortened), for the refusal. */
const DIALOG = '页面确认框的话：「受互斥影响的放量投放-全域投放计划、控成本投放-全域投放计划将被删除（如有）」，小店随心推订单终止后不可恢复';

/**
 * The refusal for one pick (the picker's row for a pair), or null when the pair is free. `row` is product-picker.mjs projectRow's.
 * @param {{ id: string, awemeUid: string, row: object }} pick
 */
export function judgeOverallPick({ id, awemeUid, row }) {
    const pair = `商品 ${id}（抖音号 ${awemeUid}）`;
    const held = plansText(row.existingPlans);
    if (held !== '') {
        const parts = [`商品选择器：${pair}已有计划（${held}）。发布商品乘方计划可能删除同商品同抖音号上互斥的全域计划（${DIALOG}），这条命令不对已被占用的组合发布`];
        // The page's own text under a held row (module 39349, product-picker.mjs planOrAuthReason) calls the holder a 乘方 plan whenever createOverallMarketingLimitAdId is set — beside
        // createRoi2LimitAdId, which it always is for such a row — so a pair a 乘方 plan holds is not offered the in-place upgrade (it is one already): one advice per holder, never both.
        const overallHolds = row.existingPlans.overall !== null && row.existingPlans.overall !== undefined;
        if (row.existingPlans.custom !== null && row.existingPlans.custom !== undefined && !overallHolds) {
            parts.push(`页面自己的办法是升级那条全域 · 控成本计划：qianchuan plan-upgrade-overall --id ${row.existingPlans.custom}（原地升级，计划编号不变，原有数据不受影响）`);
        }
        if (row.existingPlans.nobid !== null && row.existingPlans.nobid !== undefined) {
            parts.push('放量计划没有原地升级的办法（页面的升级会另建一条乘方计划，这个工具不做）');
        }
        if (overallHolds) {
            parts.push('这个组合已经有乘方计划，要改它用 qianchuan plan-budget / plan-roi / plan-rename');
        }
        if (typeof row.reason?.text === 'string') parts.push(`页面在行下写的是「${row.reason.text}」`);
        return parts.join('；');
    }
    if (row.inShopPlan === true || row.reason?.kind === 'shop-plan') {
        return `商品选择器：${pair}在店铺的全店托管计划里（isInUniPromShop）。全域计划发布会接管这样的商品；商品乘方计划发布对全店托管计划有什么影响没有读到，这条命令不对这样的组合发布。`
            + '要建，先把商品从全店托管计划里排除，或在页面里建';
    }
    if (!row.available) return blockedText({ id, row });
    if (row.flags?.isCreateRoi2Limit === null || row.flags?.isCreateRoi2Limit === undefined) {
        return `商品选择器：${pair}的行里没有 isCreateRoi2Limit（请求带着 needCreateRoi2LimitStatus）。页面把缺失的标志读作「没有被限制」，所以这一检查看不到这个组合下有没有计划；而发布可能删除别的计划，所以不发布`;
    }
    return null;
}

/**
 * The first round, before the verdict: for every pair whose row the multi form's list offered, ONE list-products GET (in the order of the pairs), judged by judgeOverallPick. `rows` are readPairRow's
 * answers, one per pair in the same order; `info` and `white` the two start-up answers (readAccountFacts' keep). A pair with no row has no 抖音号 to build the drawer from: it is not looked up (the
 * command blocks it for that reason). Throws what the picker throws (PRODUCT_NOT_FOUND, NOT_MODELLED, SCHEMA_MISMATCH, a wall, a login).
 * @returns {Promise<{ checks: Map, items: { productId: string, awemeUid: string }[], picks: object[], blocked: string[], report: object }>}
 */
export async function consultOverallPicker(t, account, { pairs, rows, info, white }) {
    const checks = new Map();
    const items = [];
    const picks = [];
    for (let i = 0; i < pairs.length; i += 1) {
        const { productId, awemeUid } = pairs[i];
        if (!rows[i]?.found) continue;
        if (!checks.has(awemeUid)) checks.set(awemeUid, openPrecheck({ awemeId: awemeUid, awemeRow: rows[i].row, info, white }));
        const [pick] = await readPicks(t, account, checks.get(awemeUid), [productId]);
        items.push({ productId, awemeUid });
        picks.push({ ...pick, awemeUid });
    }
    const blocked = picks.map(judgeOverallPick).filter((reason) => reason !== null);
    return {
        checks, items, picks, blocked,
        report: {
            asked: items.length > 0, tab: 'All4Fxg (全部)', listProducts: items.length, undeliveredOnly: false,
            products: picks.map((pick) => {
                const { id, ...rest } = picksReport([pick])[0];
                return { productId: id, awemeUid: pick.awemeUid, ...rest };
            }),
            beforeSend: null, evidence: PRECHECK_EVIDENCE,
        },
    };
}

/**
 * The second round, immediately before the send: the same requests, the same judgement. Returns the reason to send nothing, or null. A read that fails (a product no longer listed, another shape, a
 * wall) throws: the write base turns that into "the pre-send check could not complete" and sends nothing.
 * @returns {Promise<string|null>}
 */
export async function reconsultOverallPicker(t, account, first) {
    const picks = [];
    for (const { productId, awemeUid } of first.items) {
        const [pick] = await readPicks(t, account, first.checks.get(awemeUid), [productId]);
        picks.push({ ...pick, awemeUid });
    }
    first.report.beforeSend = {
        listProducts: picks.length,
        products: picks.map(({ id, awemeUid, row }) => ({ productId: id, awemeUid, available: row.available, unavailableBecause: row.unavailableBecause, inShopPlan: row.inShopPlan })),
    };
    const refused = picks.map(judgeOverallPick).filter((reason) => reason !== null);
    if (refused.length === 0) return null;
    return `the product picker, read again immediately before the send, refuses a pair: ${refused.join('; ')}; nothing was sent`;
}
