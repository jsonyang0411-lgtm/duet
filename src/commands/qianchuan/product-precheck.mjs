// The product picker's verdict on the products of a plan that is about to be created or changed (QC-06-a, QC-09, QC-14). Not a command: it exports no `run`.
//
// WHY: the 推商品 create page's 「添加商品」 drawer will not let the operator pick a product it marks unavailable, and writes under the row why — the product already has a 全域
// plan of the same kind under this 抖音号, the shop's 全域 authorization is missing, the platform grays it out (product-picker.mjs says where each rule comes from). A create or
// an edit that puts such a product into a plan is a request the page itself would never have been able to build; the platform refuses it in its own words (2026-09-30: status
// 3001, 「商品在所选抖音号下已有互斥全域投放」, for a product that already had a 全域 plan under the 抖音号). plan-create-uni-product and plan-edit-products (the products being
// ADDED) therefore read the same drawer, with the same request, before they decide — and again immediately before they send.
//
// WHAT IT READS: ONE GET /ad/api/creation/v1/product/list-products per product, with the product's id as the keyword (the drawer's search box; a 19-digit keyword is an id to
// the page, module 15598 `DW`) and 「只看未投放商品」 OFF (createRoi2LimitProduct false: with the box ticked the platform leaves out the products that already have a plan, and the
// one we are looking for would then simply be missing instead of showing its reason). Nothing else is asked: the account type and the whitelist flags the drawer is built from
// are the two start-up answers (user/info, get-whitelist) the command has already read, and the 抖音号 row is the one it has already read. Every request is the one
// `qianchuan plan-product-candidates` sends (product-picker.mjs pickerRequest), which the platform answered live on 2026-10-09 for a 抖音号's product list and for two searches by
// id (docs/VALIDATION.md section 34) and for a sweep of a whole product list (section 36); the answer is checked by the same pickerPage / pickerRow contract.
//
// WHAT IT DECIDES (the picker's rules, not this module's — projectRow / availability / shownReason of product-picker.mjs):
//   - a product the picker marks UNAVAILABLE is BLOCKED, with the page's own words for it (the sentence the page writes under the row; where the page writes none — the row is
//     disabled by a flag it gives no words for — the flag names, said to be this tool's, not the page's). The existing plans are named by kind as the picker names them
//     (existingPlans custom = 控成本, nobid = 放量, overall = 乘方): the verdict does not look at the bid type of the plan being made, because the picker's request carries none and
//     the page's rule does not look at one.
//   - a product the picker marks as held by the shop's 全店托管 plan (the page's notice, SHOP_PLAN_NOTICE, under a SELECTABLE row) is NOT blocked: the page lets the operator
//     pick it, and picking it takes it over from the 全店托管 plan. The caller gets the page's sentence (platformEffects, and stderr before a real write).
//   - a product the picker does not list, an answer of a shape the page's code does not read, an account or 抖音号 the drawer would use another request for: the run STOPS
//     (PRODUCT_NOT_FOUND / SCHEMA_MISMATCH / NOT_MODELLED). Nothing is let through as "unknown".

import { DyError } from '../../errors.mjs';
import { readJson, schemaMismatch } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import {
    PAGE_TEXTS, SHOP_PLAN_NOTICE, pickerFactsOf, pickerPage, pickerRequest, pickerSetup, projectRow, searchReasons,
} from './product-picker.mjs';

const site = SITES.qianchuan;

/** The page size of a lookup: the drawer's first request asks 30 (module 28165), and so did the live reads of plan-product-candidates. */
export const LOOKUP_PAGE_SIZE = 30;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * What the help of a command says about the check. `products` is who is checked ("every product the plan names" / "every product being added"); `again` says where the second round stands
 * before the send ("immediately before the send, after the gates" for the create command; the edit command makes it ahead of the last re-reads of the plan, which stay the last reads before
 * the send). The request count is part of it: N list-products GETs before the verdict and N again before the send, N being the number of products checked.
 */
export function precheckHelp({ products, again }) {
    if (typeof products !== 'string' || products === '' || typeof again !== 'string' || again === '') {
        throw new TypeError('precheckHelp: products (who is checked) and again (where the second round stands before the send) are required');
    }
    return `The page's product picker (the 「添加商品」 drawer, qianchuan plan-product-candidates) marks a product that already has a 全域 plan of the same kind under the 抖音号 as unavailable, with a reason,
and so for a shop authorization that is missing or a product the platform grays out. This command reads that mark for ${products}: ONE GET list-products per product (the product's id as the keyword,
「${PAGE_TEXTS.undeliveredOnly}」 off, so that a product with a plan is listed WITH its reason; the account type and the flags the drawer needs are the user/info and get-whitelist answers the command has already read,
so nothing else is asked). That is N requests before it decides (a preview makes them too) and the same N again ${again}: 2N extra requests for a run that sends, N being the
number of products checked. A product the picker marks unavailable BLOCKS the plan with the page's own words and the plans that hold it by kind (控成本 / 放量 / 乘方, as the picker names them; the bid type of
the plan being made is not looked at: the picker's request carries none), and nothing is sent. A product the picker does not list (PRODUCT_NOT_FOUND), an answer of another shape (SCHEMA_MISMATCH) and an
account or 抖音号 whose drawer is another request (NOT_MODELLED) STOP the run: nothing is let through as unknown (a preview stops the same way, with the error and no result). A product the picker marks as
held by the shop's 全店托管 plan is NOT blocked (the page lets the operator pick it): the page's sentence 「${SHOP_PLAN_NOTICE}」 is in platformEffects and on stderr before a real write — picking it takes it over
from that plan. The one exception is the second round: a product it finds held that the first round did not mark (so the takeover announced before the send would not cover it) stops the run with STATE_CONFLICT,
nothing sent — run the command again.
`;
}

/**
 * What the lookups are built from, with no request: the picker's account facts from the two start-up answers the caller has read (user/info's data and get-whitelist's data —
 * `readAccountFacts(…, keep)` / `readEditAccountFacts(…, keep)` hand them over) and the chosen 抖音号's row, put together the way the drawer does (pickerSetup).
 * @throws NOT_MODELLED when the drawer would use another tab (another request, cursor paging) for this account or 抖音号; SCHEMA_MISMATCH when the account facts are not readable
 */
export function openPrecheck({ awemeId, awemeRow, info, white }) {
    if (typeof awemeId !== 'string' || awemeId === '' || !isObject(awemeRow) || !isObject(info) || !isObject(white)) {
        throw new TypeError('openPrecheck: awemeId (text), awemeRow, info and white (the two start-up answers) are required');
    }
    const setup = pickerSetup(pickerFactsOf(info, white), awemeRow);
    if (!setup.modelled.ok) {
        throw new DyError('NOT_MODELLED', `the product picker cannot be consulted for this plan: ${setup.modelled.why}; no write was sent`, {
            hint: 'This tool does not put products into a plan that it cannot check against the picker. Open the page\'s 「添加商品」 drawer to see whether the product can be picked.',
        });
    }
    return { awemeId, setup };
}

/** The platform's reasons for an id it does not list, as the page writes them under 「未找到商品(ID：…)，原因如下：」 (module 17334); [] for none. */
function notListed(what, id, answer) {
    const reasons = searchReasons(answer.searchChecks);
    const said = reasons.length
        ? ` The platform's reasons, as the page writes them under 「${PAGE_TEXTS.searchNotFound.replace('{id}', id)}」: ${reasons.map((r) => r.text ?? `(type ${r.type}, no words)`).join(' | ')}.`
        : '';
    return new DyError('PRODUCT_NOT_FOUND',
        `${what}: the picker does not list this product (${answer.list.length} row(s) answered, total ${answer.total}); the page would not let it be picked.${said}`,
        { hint: `Nothing was concluded about this product and no write was sent. The page's 「找不到商品」 help says what a 抖店 product needs to be listed: 「${PAGE_TEXTS.requirementsFxg}」.` });
}

/** One lookup: the picker's row for product `id` — exactly one row of the answer must carry that id, else the run stops. */
async function readPick(t, account, check, id) {
    const what = `推商品选品 list-products 商品 ${id}`;
    const { setup, awemeId } = check;
    const request = pickerRequest(account, {
        page: 1, pageSize: LOOKUP_PAGE_SIZE, keyword: id, awemeId, singleVideoAuth: setup.singleVideoAuth, undeliveredOnly: false,
        needCosRatio: setup.needCosRatio, needRelatedStarTask: setup.needRelatedStarTask, tab: setup.tab,
    });
    const answer = pickerPage(await readJson(t, site, request, { what }), what);
    const hits = answer.held.filter((h) => h.product.id === id);
    if (hits.length > 1) throw schemaMismatch(what, `the product is listed ${hits.length} times in one answer`);
    if (hits.length === 0) throw notListed(what, id, answer);
    return { id, row: projectRow(hits[0], { official: setup.official }, `${what} row`) };
}

/**
 * The picker's row for each of `ids`, in order: one GET list-products per id, one after the other. Throws (nothing is returned) at the first id the picker does not list
 * or answer of another shape. @returns {Promise<{ id: string, row: object }[]>} row = product-picker.mjs projectRow
 */
export async function readPicks(t, account, check, ids) {
    const picks = [];
    for (const id of ids) picks.push(await readPick(t, account, check, id));
    return picks;
}

/** The kinds of existing plan the picker names, in the words of the page. */
const PLAN_KINDS = Object.freeze([['custom', '控成本'], ['nobid', '放量'], ['overall', '乘方']]);

/** The plans that hold a product, by kind: "控成本 <adId>, 放量 <adId>" (empty for none). */
export function plansText(existingPlans) {
    return PLAN_KINDS.filter(([key]) => existingPlans[key] !== null && existingPlans[key] !== undefined).map(([key, label]) => `${label} ${existingPlans[key]}`).join(', ');
}

/** Why the picker keeps one unavailable product from being picked: the page's sentence (or, where it writes none, what the picker flagged), the flags that hold, the plans by kind. */
export function blockedText({ id, row }) {
    const plans = plansText(row.existingPlans);
    const tail = `${row.unavailableBecause.join(' / ')}${plans ? `；已有计划 ${plans}` : ''}`;
    const words = row.reason?.text ?? null;
    return words
        ? `商品选择器不可选 ${id}：${words}（${tail}）`
        : `商品选择器不可选 ${id}：选择器把这一行置灰，页面没有在行下写原因（${tail}）`;
}

/**
 * The picks judged by the picker's own rules.
 *   blocked   one text per unavailable product (blockedText) — the plan is blocked
 *   takeover  ids of the AVAILABLE products the page writes the 全店托管 notice under (reason kind shop-plan): not blocked, but picking them takes them over
 *   hints     what is to be said about an AVAILABLE product without blocking it: the page writes a sentence under it without disabling the row (a shop authorization with status
 *             0); the row carries no isCreateRoi2Limit at all (the request asks for it with needCreateRoi2LimitStatus; the page reads an absent flag as "not limited", and so does the
 *             picker module — but then this check cannot see an existing plan of that product, which the caller should know); the row names a plan that holds the product while
 *             isCreateRoi2Limit is not true (the page grays a row and writes the plan's sentence only for the flag, so it lets the operator pick it — and so does this check)
 */
export function judgePicks(picks) {
    const blocked = [];
    const takeover = [];
    const hints = [];
    for (const pick of picks) {
        const { row } = pick;
        if (!row.available) blocked.push(blockedText(pick));
        else if (row.reason?.kind === 'shop-plan') takeover.push(pick.id);
        else if (row.reason) hints.push(`商品 ${pick.id}：页面在行下写了「${row.reason.text}」（${row.reason.kind}），但没有把这一行置灰，可以选`);
        if (row.available && row.flags.isCreateRoi2Limit === null) {
            hints.push(`商品 ${pick.id}：选品器的行里没有 isCreateRoi2Limit（请求带着 needCreateRoi2LimitStatus）；按页面对缺失标志的读法当作没有被限制，这一检查看不到这个商品已有的计划`);
        }
        if (row.available && plansText(row.existingPlans) !== '') {
            hints.push(`商品 ${pick.id}：行里写着已有计划（${plansText(row.existingPlans)}），但 isCreateRoi2Limit 不是 true；页面只在这个标志为 true 时才把行置灰、写计划的话，所以页面让选，这里也没有挡`);
        }
    }
    return { blocked, takeover, hints };
}

/** The picks as a result shows them: what the picker said about each product, and nothing of the product itself (no title, price, stock, shop or 抖音号). */
export function picksReport(picks) {
    return picks.map(({ id, row }) => ({
        id, available: row.available, unavailableBecause: row.unavailableBecause, reason: row.reason, inShopPlan: row.inShopPlan, existingPlans: row.existingPlans,
        shopAuthorization: row.shopAuthorization, grayOut: row.grayOut, flags: row.flags,
    }));
}

/**
 * The first round of a command: open the check, read the picker for each of `ids` (N requests) and judge it. `report` is what the result shows (`reads.picker`).
 * @returns {Promise<{ check: object, ids: string[], picks: object[], blocked: string[], takeover: string[], hints: string[], report: object }>}
 */
export async function consultPicker(t, account, { awemeId, awemeRow, info, white, ids }) {
    const check = openPrecheck({ awemeId, awemeRow, info, white });
    const picks = await readPicks(t, account, check, ids);
    const judged = judgePicks(picks);
    return {
        check, ids, picks, ...judged,
        report: { asked: true, tab: 'All4Fxg (全部)', listProducts: ids.length, undeliveredOnly: false, products: picksReport(picks), beforeSend: null, evidence: PRECHECK_EVIDENCE },
    };
}

/**
 * The second round, immediately before the send: the same N requests. Returns the reason to send nothing, or null. The picker must still not mark any product unavailable, and must
 * not mark a product as held by the 全店托管 plan that the first round did not (what the caller said about taking over before the send would not cover it). A read that fails (a product
 * no longer listed, another shape, a wall) throws: the write base turns that into "the pre-send check could not complete" and sends nothing.
 * @returns {Promise<string|null>}
 */
export async function reconsultPicker(t, account, first) {
    const picks = await readPicks(t, account, first.check, first.ids);
    const judged = judgePicks(picks);
    first.report.beforeSend = { listProducts: first.ids.length, products: picks.map(({ id, row }) => ({ id, available: row.available, unavailableBecause: row.unavailableBecause, inShopPlan: row.reason?.kind === 'shop-plan' })) };
    if (judged.blocked.length) return `the product picker, read again immediately before the send, marks a product unavailable: ${judged.blocked.join('; ')}; nothing was sent`;
    const newlyHeld = judged.takeover.filter((id) => !first.takeover.includes(id));
    if (newlyHeld.length) {
        return `the product picker, read again immediately before the send, now marks ${newlyHeld.join(', ')} as held by the shop's 全店托管 plan, which it did not when the plan was prepared `
            + '(the takeover that was announced does not cover it); nothing was sent — run the command again';
    }
    return null;
}

/**
 * The grade of what the check rests on, for a result's evidence (and the commands' help). What has been seen on the wire: list-products answered for a 抖音号's product list (three pages) and for
 * two searches by id (2026-10-09, docs/VALIDATION.md section 34), and for a sweep of a whole product list (section 36), whose unavailable rows are products held by existing plans — 乘方 plans
 * (existingPlans.overall) among them — read by this module's contract (pickerPage / pickerRow, shared with plan-product-candidates) without a SCHEMA_MISMATCH; the VERDICT on those rows (judgePicks) has
 * only run on fake rows shaped like them. What has not: a row held by the 全店托管 plan, a missing shop authorization.
 */
export const PRECHECK_EVIDENCE = 'B — the request and the answer are what the page\'s code builds and reads (product-picker.mjs cites each); list-products answered live on 2026-10-09 for a 抖音号\'s product list (three pages), for two searches by id '
    + '(the products found, available, with no plan and no gray-out reason) and for a sweep of a whole product list, which also returned products marked unavailable because existing plans hold them, '
    + '乘方 plans (existingPlans.overall) among those plans (docs/VALIDATION.md section 36); a product held by the shop\'s 全店托管 plan (isInUniPromShop) and a missing shop authorization have not been seen on the wire';

/** What picking the products the picker marks as held by the 全店托管 plan does (the page's own notice), for platformEffects and stderr. */
export function takeoverWords(ids) {
    return `The picker marks ${ids.join(', ')} as held by the shop's 全店托管 plan (isInUniPromShop): the page writes 「${SHOP_PLAN_NOTICE}」 under such a selectable product, so this plan takes ${ids.length === 1 ? 'it' : 'them'} over — the 全店托管 plan stops delivering ${ids.length === 1 ? 'it' : 'them'}; `
        + 'running with --execute is that confirmation, and the 全店托管 plan is NOT read back here.';
}

/** The sentence for a run in which the picker was read and marks no product of the plan as held by the 全店托管 plan. */
export const NO_TAKEOVER_WORDS = `The picker marks none of the products as held by the shop's 全店托管 plan; its answer carries nothing about that plan's 排除商品 list, so a product the operator excluded from it is not marked either. `
    + `Were a product held, the page would write 「${SHOP_PLAN_NOTICE}」 under it and picking it would take it over.`;

/** The sentence for a run in which the picker could not be read (the plan was blocked before): which products are held is not known. */
export const TAKEOVER_NOT_READ_WORDS = `A product that already sits in a 全店托管 plan is taken over by the new plan: the page's product picker says 「${SHOP_PLAN_NOTICE}」. The picker was not read for this run, so which products are held is not known.`;
