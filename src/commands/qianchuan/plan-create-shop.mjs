// `qianchuan plan-create-shop`: create a 全域推广 · 全店托管 plan (QC-02 whole-shop hosting) — the plan page's 全店托管 tab, its creation form's "一键全店省心投放" button (pmc index~34 module 164346).
//
// AVAILABILITY (the four levels, stated as they are): (1) registered-ready and previewable — yes; (2) execution path implemented and verified OFFLINE against a fake platform that
// answers only in shapes the page's code or a capture shows — yes; (3) real execution authorized — no; (4) really executed and independently read back — no. EVIDENCE GRADE of the
// request: B (built from the plan page's own form, cited in create-shop-body.mjs), NOT A: no shop create request has been seen on the wire — and none can be on the account whose
// captures exist: it already has a 全店托管 plan (hasUndeletedAd true, and no createInfo, in every 15-flag capture), so the page offers it neither its creation card
// (`showUniPromShopCreation = createInfo && !hasAd`) nor the tip for a shop that deleted its plan (which needs createInfo too), and this command, applying the same rules, BLOCKS it (FAILED,
// nothing sent, the reason in the result). The tip's way in for a shop that DELETED its plan opens the same form; it is offered only when the answer says everything the tip is built on (an
// allow-list, create-shop-body.mjs shopGateReasons: hasUndeletedAd explicitly false, no availableAdInfo, the tip's hint 1, canCreate true) and the page shows the tip at all — not in a promotion
// period, which the command reads (IsAdvHitGrandPromotion) for that state only. Three answers are read from the page's code only (grade C): get-config-v2's createInfo,
// roi2-goal/batch-get-suggestion and get-suggested-budget-v2; the state of a deleted shop has no sample at all.
//
// WHAT IT DOES: one POST /ad/api/creation/v1/ad/create per run, with the body the form merges (create-shop-body.mjs), signed as the page signs a POST (create-signing.mjs), query aavid +
// gfversion. It creates the shop's ONE 全店托管 plan; the plan starts delivering by the platform's own rules, so it spends the budget — a real write with real cost. Before it sends it
// reads what the plan page reads (create-shop-reads.mjs): the account type and whitelist, get-option, get-config-v2 (which decides whether the page offers a form at all, and names the
// 抖音号), then what the form reads once it is shown — the platform's suggested budget and ROI goal, from which the account's own budget range and ROI cap follow — and the order_create
// risk decision. A rule the page applies BLOCKS the target (FAILED, nothing sent, the page's words); the tool adds no threshold of its own. After the send it reads the plan by the
// adId the answer names (ad-detail-plus) and compares what the platform holds with what was asked, field by field; without an id in the answer the shop's config names the plan.
//
// THE ANSWER as the page reads it (single form's submit, pmc index~34.8bde2756.js module 164346 @3502; its multi twin is module 674454): status_code 0 with data.adId and/or data.orderId, non-zero
// meaning success (`!!Number(adId) || !!Number(orderId)`); a refusal is the platform's own words (the page shows them in a 「发布失败」 dialog).
//
// THE WAY BACK: a create cannot be undone by writing the other way (restorable: false). The plan can be PAUSED with `qianchuan plan-switch --id <adId> --to off` (a pause, not a delete)
// and DELETED with `qianchuan plan-delete --id <adId>` (a delete: it cannot be undone; the plan table's own row menu offers 删除 for a shop plan, pmc index~36.c1718432.js @43166: the
// row action `delete` is `rcU({objects:[{objectID, type:1}], optType:3})` for a shop row too, event name uni_prom_shop_single_delete @43989, the same request plan-delete sends); this command prints
// both for the plan it made. A pause is not a clean undo in the other direction: starting the plan again (`plan-switch --to on`) is a START, with its own pre-check and its effects on other plans
// (plan-switch's header). After a delete the page offers the creation form again (its tip 「您已删除全店计划…点击开启全店托管」) — outside a promotion period, with the tip's hint 1 and the rest of the
// allow-list — and so does this command.
//
// --pause-after-create (pause-after-create.mjs, which says what it does and cannot promise): the pause is sent by this command itself, at once when the create's answer names the plan, before any
// read-back — a second write, the request plan-switch --to off sends (the plan table's row switch is the same request for a 全店托管 row; never run on one). A 全店托管 plan is the kind that
// delivers on its own from the moment it exists, which is what the option is for. Without the option nothing of this changes: the same requests, the same result
// (test/qianchuan-pause-after-create-baseline.test.mjs).

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, accountQuery, checkAccountOption, qianchuanContext } from './common.mjs';
import { hideAccount } from './create-body.mjs';
import { readPlanFile } from './create-plan-file.mjs';
import {
    ADLAB_SCENE_OVERALL_MARKETING, CreateInputError, SHOP_COST_ITEMS, buildShopBody, checkShopBudget, checkShopRoi, onTipPath, platformEffects, shopBudgetRangeProblem, shopEvidence, shopExpectations,
    shopGateReasons, shopOrderName, shopRoiProblems, showAigcForShop,
} from './create-shop-body.mjs';
import { SHOP_PATHS, readShopBudgetSuggestion, readShopConfig, readShopFacts, readShopOption, readShopPlan, readShopPromotion, readShopRisk } from './create-shop-reads.mjs';
import { readShopRoiSuggestion } from './create-shop-roi.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { PAUSE_HELP, PAUSE_OPTIONS, PAUSE_OPTION_HELP, makePauseAfterCreate, pauseRequested } from './pause-after-create.mjs';
import { createdIds, parseCreateAnswer } from './plan-create-uni-product.mjs';
import { OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP } from './plan-common.mjs';

export { platformEffects };

/** The one target of a run: a synthetic local key (the platform gives the plan its id only after the write). */
export const PLAN_KEY = 'new-1';
const AGREEMENT_KEYS = ['budget', 'roi', 'note'];
/** The keyword that hands a number to the platform: its own suggestion, the value the page fills in for the caller. */
export const SUGGESTED = 'suggested';

export const options = {
    budget: { type: 'string' }, roi: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...PAUSE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-create-shop — create the shop's 全域推广 · 全店托管 plan (WRITE: a preview unless --execute)

Drives the plan page's 全店托管 creation form (its "一键全店省心投放" button; in this platform build that form is the 乘方 generation: the plan it makes is named "<date>_乘方全店托管_<time>" by
the page, has 综合营销ROI目标 and adlabScene 1): ONE plan per run, POST ${SHOP_PATHS.create}. A shop has ONE 全店托管 plan: the page offers its card 「新建乘方全店托管」 only while the shop has none,
and — for a shop that DELETED its plan — a tip 「您已删除全店计划…点击开启全店托管」 that opens the same form (this command follows both, the second only as far as the page shows it: see below). A new
plan starts delivering by the platform's own rules: it spends budget. Not a delete, not a pause: to stop the plan afterwards use qianchuan plan-switch --to off (a pause) or qianchuan plan-delete (a delete; it cannot be undone).

  --budget <yuan>|suggested   日预算 in yuan (required; at most two decimals, more than 0). The platform holds it to a range it names for the account (get-suggested-budget-v2: budgetMin ~ budgetMax,
                       by default 300 ~ 999999999.99) and the command applies that range as the page does; "suggested" is the platform's suggested budget, which the page pre-fills (whole yuan)
  --roi <n>|suggested  综合营销ROI目标 (required; 0.01 ~ 10000, at most two decimals). The platform also names a CAP for the account (roi2-goal/batch-get-suggestion, roi2UpperBound): a goal above it is
                       an error on the page ("当前设置过高，为保障基本的跑量能力，最大不超过…") and blocks the target here, before anything is sent; a goal above the platform's suggested goal is only a
                       warning on the page and in the result's caveats. "suggested" is the platform's suggested goal, which the page pre-fills
  --agreement <file>   the plan as a JSON file instead of the flags: { "targets": [ { "budget", "roi", "note" } ] } — exactly one target; budget and roi a number, text or "suggested"
${PAUSE_OPTION_HELP}${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What is decided by the page, not by you (the form has no control for them): the 抖音号 (the platform names it in get-config-v2 createInfo.userInfo), the plan name, 控成本 投放方式, 深度转化目标 净成交ROI
(576), the cost items (基础广告费 + 无佣金), 长期投放, 智能优惠券 on, the products (the platform picks the shop's potential products; the excluded list is empty), and AIGC 动态创意 (sent as on when
the page shows it for this 抖音号, nothing when it hides it). What is sent is printed in the result ("request", digit runs masked by the write base) and as "bodyPreview" (only the account is hidden); a BLOCKED target has no request, so it shows neither
and no evidence grade — only its reasons.
When the page would NOT offer the form the target is BLOCKED (FAILED, nothing sent), each reason with the page's rule: the account is not a 小店 account (user/info accountInfo.ecpAccountType is not 1),
get-option says supportUniPromShop is false, the shop already has a 全店托管 plan (get-config-v2 hasUndeletedAd / hasAvailableAd / availableAdId / availableAdInfo.id), get-config-v2 carries no createInfo or
createInfo.canCreate is not true (the page then shows a "cannot create" panel; pcCreateInfoHint says why). A shop that already has a plan of the 全域 generation is offered 「升级为乘方全店托管」 by
the page, which goes to that plan's detail: that upgrade is not this command. A shop that deleted its plan (hasAd true, createInfo present, no plan named) is offered the page's tip, and this command
offers it on an ALLOW-LIST only — that state has never been seen on the wire, and the write spends money and cannot be undone: hasUndeletedAd must be false in so many words (absent blocks),
availableAdInfo must be absent, the tip's hint must be 1 (pcCreateInfoHint 2 is a 无号 plan and 3 a choice of 「可投商城」抖音号: both block; none or another code is the page's 「全店计划暂不支持投放」:
it blocks too), canCreate must be true, and there must be no promotion period (IsHit520, IsHit618 or ThemeStage of GET ${SHOP_PATHS.promotion}, read for this state only: the page then shows the tip only
to a shop that cannot create). Every reason names its field. On /uni-prom (not /uni-prom/overall) the page also hides the tip for the hints 1 ~ 3 when get-config-v2 says
showGuideForTopPotentialProducts; the entry this command follows is the one on /uni-prom/overall.
NOT MODELLED, and so blocked for accounts where the page would show them: the multi-抖音号 form (whitelist inUniShopMultiUid: the page posts to BatchCreateAutoAwemeOrders), the 智能运费险 and 智能分期免息
fields (whitelist inSmartShippingInsuranceWhiteList / inSmartInstallmentWhiteList), a plan without a 抖音号 (createInfo.userInfo has no userId). The 排除商品 list is always empty. The 24-hour ROI
period switch the page shows with the flag Hit24PurPayROI is not offered: the page's default is sent. The 全域-generation shop form (商品全店托管) is not modelled.
What publishing does to other objects (the result's platformEffects repeats what the page says): the form's own submit announces no effect on other plans; the page's FAQ says the shop plan leaves
out products already in 商品自选 / 随心推 / 标准投放 plans, and the 商品自选 create page says a product in a 全店托管 plan is taken over by the new 商品自选 plan. This tool reads and changes only the plan it
creates. The page may label its button 「N元推商品红包」 for a shop the platform has an incentive for (get-config-v2 incentiveInfo; the platform's incentiveAmount is in 1/100000 yuan and the page divides it
by 100000 — the caveat and reads.config.incentive.amountYuan give the yuan, rawAmount what the platform sent): the result's caveats say so; this command neither requests nor checks it. Reads before
the send (a preview makes them too): user/info, get-whitelist, get-option, get-config-v2, then — only for a shop that deleted its plan — the promotion flag, and — only when the form would be offered —
get-account-risk-defense (a platform risk rejection stops at exit 76 without creating a plan), get-suggested-budget-v2 and roi2-goal/batch-get-suggestion. Just before the send get-config-v2 (and the
promotion flag, for a shop that deleted its plan), the risk decision and the two suggestion reads are asked again; user/info, get-whitelist and get-option are read once. Where the platform refuses
one of the two suggestion reads or the promotion flag (a business error) the page carries on without it, and so does this command: the result says which check was not made.
Evidence: grade B — the request is what the page's own form builds (create-shop-body.mjs cites every transformer); it has not been seen on the wire, and get-config-v2's createInfo and incentiveInfo (whose
unit is the page's code) and the answers of the two suggestion reads are the page's code only (grade C): a wrong TYPE in one stops the run (SCHEMA_MISMATCH), an absent field is read as the page reads it.
The promotion flag's request and its two booleans are captured (five answers); ThemeStage is in none of them.
Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform; real execution not authorized and never done — no shop plan has been created by this
tool, and the one account whose pages were captured is blocked by the page's own rule (it has a plan: hasUndeletedAd true in every 15-flag capture). See docs/QIANCHUAN-CRUD.md.${OUTCOMES_HELP}
A create whose answer names no adId is looked up in get-config-v2 (the shop's one plan, by the name this run sent); if that does not name it the target is INDETERMINATE (look at the plan list before creating
again). Restore: none — see the way back above.
${PAUSE_HELP}`;

/**
 * The validated request of a run, from the flags or the plan file. Every problem is a usage error and nothing has been made yet.
 * @returns {{ budget: { mode: 'explicit', yuan: string, units: string }|{ mode: 'suggested' }, roi: { mode: 'explicit', value: number }|{ mode: 'suggested' }, note: string|null }}
 */
export function requestOf(opts) {
    let raw;
    if (opts.agreement !== undefined) {
        const clash = ['budget', 'roi'].filter((k) => opts[k] !== undefined);
        if (clash.length) throw usageError(`give --agreement or the plan flags, not both (also given: ${clash.map((k) => `--${k}`).join(', ')})`);
        raw = readPlanFile(opts.agreement, { keys: AGREEMENT_KEYS, text: ['note'], numberOrText: ['budget', 'roi'] });
    } else {
        raw = { budget: opts.budget, roi: opts.roi, note: null };
    }
    try {
        const missing = ['budget', 'roi'].filter((k) => raw[k] === undefined || raw[k] === '');
        if (missing.length) throw new CreateInputError(`missing: ${missing.map((k) => `--${k}`).join(', ')}`);
        const budget = raw.budget === SUGGESTED ? { mode: 'suggested' } : { mode: 'explicit', ...pick(checkShopBudget(raw.budget), ['yuan', 'units']) };
        const roi = raw.roi === SUGGESTED ? { mode: 'suggested' } : { mode: 'explicit', value: checkShopRoi(raw.roi) };
        return { budget, roi, note: raw.note ?? null };
    } catch (err) {
        if (err instanceof CreateInputError) throw usageError(err.message);
        throw err;
    }
}

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

/** What the caller should know about this run beyond the blocks: a check that was not made, a warning the page lets through, a default that was sent. Empty when nothing applies. */
export function caveatsOf({ facts, req, budgetSuggestion, roiSuggestion, roiWarnings, offered, aigc, config = null, promotion = null }) {
    const list = [];
    if (!offered) {
        list.push('The page would not offer the form (see blocked), so the two checks that depend on the platform\'s suggestions — the budget range and the ROI cap — were not made.');
    } else {
        if (!budgetSuggestion.available) list.push(`get-suggested-budget-v2 gave no suggestion (${budgetSuggestion.reason}): the budget was held to the page's default range (300 ~ 999999999.99), the platform decides the rest.`);
        if (!roiSuggestion.available) list.push(`roi2-goal/batch-get-suggestion gave no suggestion (${roiSuggestion.reason}): the account's ROI cap was NOT checked (the page carries on the same way), the platform decides.`);
        else if (roiSuggestion.roi2UpperBound === null) list.push('roi2-goal/batch-get-suggestion carried no roi2UpperBound: the page then applies no cap, and neither does this command.');
    }
    for (const w of roiWarnings) list.push(`ROI: ${w}`);
    if (facts.flags.Hit24PurPayROI) list.push('This account\'s page shows a 24小时 / 1小时 净成交综合营销ROI period switch; the page\'s default (净成交ROI, 576) is what is sent.');
    if (facts.graph && offered) {
        list.push('This account has the suggestion-graph flag (HitOverallMarketingSuggestRoiGraph or hitCommissionFreeUpgrade): the ROI suggestion is asked the way the page asks it for that flag — the baseline first, then the '
            + 'list of two inputs the page builds from it, reading the first output — and the goal goes out as a number where the page sends the field\'s own value; none of it has been seen on the wire.');
    }
    if (!facts.flags.inOverallMarketingWhiteList) list.push('The account is not in the 乘方 whitelist (inOverallMarketingWhiteList): whether the platform accepts a 乘方全店托管 plan for it is not known; the platform decides.');
    if (aigc === null && offered) list.push('The page hides the AIGC 动态创意 switch for this 抖音号, so nothing is sent for it (the platform\'s own default applies).');
    if (offered && config !== null && config.incentive !== null && config.incentive !== undefined && config.incentive.amountYuan !== null && config.incentive.amountYuan > 0) {
        list.push(`The page labels this button with 「${config.incentive.amountYuan}元推商品红包」 for this shop (get-config-v2 incentiveInfo.incentiveAmount ${config.incentive.rawAmount}, which is in 1/100000 yuan: the page `
            + 'divides it by 100000; in a promotion-theme period it shows the amount in a banner instead): a platform incentive it advertises at creation. This command neither requests nor checks it, '
            + 'and what the platform does with it when the plan is created is not in the page\'s code; the unit is the page\'s code too (no capture holds an incentiveInfo).');
    }
    if (offered && config !== null && config.hasAd === true) {
        list.push('This shop deleted its plan (get-config-v2: hasAd true, hasUndeletedAd false, no plan left): the page\'s way in is the tip 「您已删除全店计划，当前无在投的全店托管，您可立即开启全店托管」 '
            + '(pcCreateInfoHint 1), which opens this same form (creation modal, scene QC_PC_OVERALL_SHOP_MAIN_TIP). The page shows that tip to a shop that can create only outside a promotion period '
            + '(IsHit520 / IsHit618 / ThemeStage: see reads.promotion), and on /uni-prom (not /uni-prom/overall) it also hides the tip for the hints 1 ~ 3 when get-config-v2 says '
            + 'showGuideForTopPotentialProducts. That entry — and what get-config-v2 answers for a deleted shop — has not been seen on the wire.');
    }
    if (offered && promotion !== null && promotion !== undefined && promotion.available === false) {
        list.push(`The promotion-period flag (GET ${SHOP_PATHS.promotion}) gave no answer (${promotion.reason}): the page goes on as if there were no promotion period, and so did this run — whether the page `
            + 'would show the tip for this shop in a promotion period was NOT checked.');
    }
    if (req.roi.mode === 'suggested') list.push('The ROI goal is the platform\'s suggestion at the time of this run; it is printed in the plan and in the request.');
    return list;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const req = requestOf(opts);
    const pauses = pauseRequested(opts, 'shop');
    const t = await makeWriteTransport(site, opts, ctx);
    let pause = null; // --pause-after-create: made once the answer's ids have somewhere to go (below); closed in `finally`
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        // What the plan page reads before it decides to show the form.
        const facts = await readShopFacts(t, account);
        const option = await readShopOption(t, account);
        const config = await readShopConfig(t, account);
        // The promotion flag matters for ONE state: a shop that deleted its plan (the page's rule for the tip that opens the form is about the promotion period); nothing else asks for it.
        const promotion = onTipPath(config) ? await readShopPromotion(t, account) : null;
        const gateReasons = shopGateReasons({ facts, option, config, promotion });
        const offered = gateReasons.length === 0;
        const userId = config.createInfo?.userId ?? null;
        // What the form reads once it is shown (and the risk decision every create asks); asked only when the page would show the form.
        let risk = null;
        let budgetSuggestion = { available: false, reason: 'not asked: the page would not offer the form', budget: null, budgetMin: null, budgetMax: null };
        let roiSuggestion = { available: false, reason: 'not asked: the page would not offer the form', outputs: 0, ecpRoi2Goal: null, roi2UpperBound: null, dualCommissionCreationDeliveryLogic: null };
        if (offered) {
            risk = await readShopRisk(t, account);
            budgetSuggestion = await readShopBudgetSuggestion(t, account, { userId });
            roiSuggestion = await readShopRoiSuggestion(t, account, { userId, filled: req.roi.mode === 'explicit' ? req.roi.value : undefined, graph: facts.graph });
        }

        // The two numbers the caller decides, resolved: typed, or the platform's suggestion.
        const blocked = [...gateReasons];
        let budget = req.budget.mode === 'explicit' ? req.budget : null;
        let roi = req.roi.mode === 'explicit' ? req.roi.value : null;
        if (req.budget.mode === 'suggested' && offered) {
            if (budgetSuggestion.available) budget = { mode: 'suggested', ...pick(checkShopBudget(String(budgetSuggestion.budget)), ['yuan', 'units']) };
            else blocked.push(`--budget suggested needs the platform's suggested budget, and get-suggested-budget-v2 gave none (${budgetSuggestion.reason})`);
        }
        if (req.roi.mode === 'suggested' && offered) {
            if (roiSuggestion.available && roiSuggestion.ecpRoi2Goal !== null && roiSuggestion.ecpRoi2Goal > 0) {
                try {
                    roi = checkShopRoi(String(roiSuggestion.ecpRoi2Goal));
                } catch (err) {
                    if (!(err instanceof CreateInputError)) throw err;
                    blocked.push(`the platform's suggested ROI goal (${roiSuggestion.ecpRoi2Goal}) is not a goal the page accepts: ${err.message}`);
                }
            } else {
                blocked.push(`--roi suggested needs the platform's suggested goal, and roi2-goal/batch-get-suggestion gave none (${roiSuggestion.reason ?? 'no ecpRoi2Goal above 0'})`);
            }
        }
        // The page's own checks of them (only where the form would be offered: the suggestions were read then).
        let roiWarnings = [];
        if (offered) {
            if (budget !== null) {
                const range = shopBudgetRangeProblem(budget.yuan, budgetSuggestion.available ? budgetSuggestion : null);
                if (range) blocked.push(`日预算校验失败：${range}`);
            }
            if (roi !== null) {
                const problems = shopRoiProblems(roi, roiSuggestion.available ? roiSuggestion : null);
                for (const e of problems.errors) blocked.push(`ROI目标校验失败：${e}`);
                roiWarnings = problems.warnings;
            }
        }

        const name = shopOrderName(Date.now());
        const aigc = config.createInfo !== null && showAigcForShop(config.createInfo.userInfo) ? true : null;
        let body = null;
        if (userId !== null && budget !== null && roi !== null) {
            body = buildShopBody({ userId, budgetUnits: budget.units, roi, name, aigc }).body;
        }
        // A target without a request is always a blocked one (nothing to send); this is the guard that says so should a later change break that.
        if (body === null && blocked.length === 0) throw new Error('plan-create-shop: no request could be built and no reason was recorded (nothing has been sent)');
        // A blocked target has no request: what it shows (the body, the evidence grade, the stderr note) is for a request that WILL be sent, so a blocked run shows none of it — only its reasons.
        const sendable = body !== null && blocked.length === 0;

        const created = { adId: null, orderId: null };
        pause = pauses ? makePauseAfterCreate({ t, site, account, ctx, execute: opts.execute, kind: 'shop', created, idsOf: createdIds, planKey: PLAN_KEY, name }) : null;
        let lookup = null; // how a plan was found without an id from the answer
        let afterConfig = null; // what the shop's config says once the plan exists (information, not part of the verdict)
        const plans = [{
            id: PLAN_KEY, current: '(not created yet)', desired: name, noChange: false,
            ...(blocked.length ? { blocked } : {}),
            previewDetail: blocked.length ? `blocked: ${blocked.join('; ')}; nothing ${opts.execute ? 'was' : 'would be'} sent` : `would create the shop's 全店托管 plan "${name}"`,
            ...(sendable ? { alsoRequested: shopExpectations({ userId, budgetUnits: budget.units, roi, aigc }) } : {}),
        }];
        const evidence = sendable ? shopEvidence() : null;
        // What the result shows of the request is made BEFORE the send: after a write went out nothing here may throw (hideAccount walks the data, it never re-reads JSON text).
        const shown = sendable ? hideAccount(body, account.aavid) : null;
        const caveats = caveatsOf({ facts, req, budgetSuggestion, roiSuggestion, roiWarnings, offered, aigc, config, promotion });
        // What a reader of stderr needs BEFORE the create is sent, not after the effects have happened.
        if (evidence) ctx.note?.(`note: evidence grade ${evidence.grade} for this request (${evidence.basis}).`);
        if (opts.execute && sendable) {
            ctx.note?.(`note: ${platformEffects()[0]}`);
            for (const c of caveats) ctx.note?.(`note: ${c}`);
        }
        if (pause !== null && sendable) pause.announce();
        const sendCreate = () => sendWrite(t, site, buildSignedPost(account, SHOP_PATHS.create, body));
        const verifyCreate = async () => {
            let id = created.adId;
            if (id === null) {
                // The answer named no plan the run could read: the shop has one plan, and its config says which.
                const cfg = await readShopConfig(t, account);
                lookup = { by: 'config', hasAd: cfg.hasAd, nameMatches: cfg.hasAd && cfg.availableAdName === name };
                if (!(cfg.hasAd && cfg.availableAdId !== null && cfg.availableAdName === name)) return new Map();
                id = cfg.availableAdId;
                created.adId = id;
            }
            const row = await readShopPlan(t, account, id);
            const cfg = await readShopConfig(t, account);
            afterConfig = { hasAd: cfg.hasAd, namesThisPlan: cfg.availableAdId === id, existingAdlabScene: cfg.existingAdlabScene };
            return new Map([[PLAN_KEY, row]]);
        };
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'ad/create', attempts: () => writeAttempts(t),
            describeRequest: () => ({ method: 'POST', path: SHOP_PATHS.create, query: accountQuery(account), body }),
            // Immediately before the send: the page's gates (with the promotion flag where the shop deleted its plan), the risk decision, and the two account-specific checks once more, from fresh reads.
            // user/info, get-whitelist and get-option are NOT asked again: they are read once.
            preSendCheck: async () => {
                const now = await readShopConfig(t, account);
                const promotionNow = onTipPath(now) ? await readShopPromotion(t, account) : null;
                const reasons = shopGateReasons({ facts, option, config: now, promotion: promotionNow });
                if (now.createInfo !== null && now.createInfo.userId !== null && now.createInfo.userId !== userId) {
                    reasons.push('the 抖音号 the platform names in createInfo changed since this run read it; the request carries the old one, so nothing was sent');
                }
                await readShopRisk(t, account);
                const budgetNow = await readShopBudgetSuggestion(t, account, { userId });
                const range = shopBudgetRangeProblem(budget.yuan, budgetNow.available ? budgetNow : null);
                if (range) reasons.push(`日预算校验失败：${range}`);
                const roiNow = await readShopRoiSuggestion(t, account, { userId, filled: roi, graph: facts.graph });
                for (const e of shopRoiProblems(roi, roiNow.available ? roiNow : null).errors) reasons.push(`ROI目标校验失败：${e}`);
                return reasons.length ? { reason: reasons.join('; ') } : null;
            },
            send: pause === null ? sendCreate : pause.guardSend(sendCreate),
            parse: (data, o) => parseCreateAnswer(data, o, created),
            verify: pause === null ? verifyCreate : pause.verifyAfterPause(verifyCreate),
            readValue: (row) => row.name,
            restorable: false, maxTargets: 1,
        });
        // Only the answer can say this, so only now: a create whose answer named an orderId but no plan the run could identify has no adId to print a way back for.
        if (created.adId === null && (created.orderId !== null || created.orderIdUnreadable === true)) {
            ctx.note?.('note: the answer named an orderId but no plan id the run could read, so there is no way back to print: find the plan in the 全店托管 list before pausing or deleting it.');
        }
        const paused = pause === null ? null : await pause.finish(outcome);
        return finishWrite({
            site, command: 'plan-create-shop', execute: opts.execute, run: paused === null ? outcome : paused.run, ctx,
            extra: {
                plan: {
                    name, budget: budget === null ? { mode: req.budget.mode, yuan: null, units: null } : budget,
                    roi: roi === null ? { mode: req.roi.mode, value: null } : { mode: req.roi.mode, value: roi }, aweme: userId,
                    costItems: [...SHOP_COST_ITEMS], adlabScene: ADLAB_SCENE_OVERALL_MARKETING, aigc: { sent: aigc }, note: req.note,
                },
                created: created.adId === null && created.orderId === null && created.orderIdUnreadable !== true ? null
                    : { adId: created.adId, orderId: created.orderId, ...(created.orderIdUnreadable === true ? { orderIdUnreadable: true } : {}) },
                reads: {
                    account: { ecpAccountType: facts.ecpAccountType, flags: facts.flags, suggestionGraph: facts.graph },
                    option,
                    config: {
                        hasAd: config.hasAd, hasAvailableAd: config.hasAvailableAd, hasUndeletedAd: config.hasUndeletedAd, availableAdId: config.availableAdId, existingAdlabScene: config.existingAdlabScene,
                        hasAvailableAdInfo: config.hasAvailableAdInfo, availableAdInfoId: config.availableAdInfoId,
                        createInfo: config.createInfo === null ? null : { canCreate: config.createInfo.canCreate, hasUserId: config.createInfo.userId !== null, isAllowMall: config.createInfo.isAllowMall },
                        pcCreateInfoHint: config.pcCreateInfoHint, incentive: config.incentive,
                    },
                    promotion, // null: not asked (only a shop that deleted its plan is judged with it)
                    risk: risk === null ? null : { reject: risk.reject },
                    budgetSuggestion, roiSuggestion,
                    ...(afterConfig ? { afterConfig } : {}), ...(lookup ? { lookup } : {}),
                },
                checks: {
                    budgetRange: offered ? (budgetSuggestion.available ? 'checked against the platform\'s range' : 'checked against the page\'s default range (no suggestion)') : 'not checked (the page would not offer the form)',
                    roiCap: offered ? (roiSuggestion.available && roiSuggestion.roi2UpperBound !== null ? 'checked against roi2UpperBound' : 'not checked (the platform named no cap)') : 'not checked (the page would not offer the form)',
                },
                evidence, bodyPreview: shown, blocked, platformEffects: platformEffects(), caveats,
                wayBack: created.adId === null ? null : {
                    pause: `qianchuan plan-switch --id ${created.adId} --to off`,
                    delete: `qianchuan plan-delete --id ${created.adId}`,
                    note: 'plan-delete DELETES the plan and cannot be undone. A pause is no clean undo either: the plan can be started again with plan-switch --to on, which is a START with its own '
                        + 'pre-check and its effects on other plans (see that command), not a reversal. The pause and the delete have been run for a 控成本 推商品 plan only; '
                        + 'none of the three commands has been run on a 全店托管 plan, so what the platform answers for one is not known (the tool accepts it: a shop plan is marGoal 1; the plan table\'s own row '
                        + 'menu sends the same delete request for a shop row, and an offline run of the pause, the start and the delete on the plan this command makes is in the tests)',
                },
                ...(paused === null ? {} : paused.extra),
            },
        });
    } finally {
        pause?.close();
        t.close();
    }
}
