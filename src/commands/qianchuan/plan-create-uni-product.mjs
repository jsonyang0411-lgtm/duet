// `qianchuan plan-create-uni-product`: create a 全域推广 · 推商品 plan (QC-06-a) — the page /uni-creation/product, its "创建" button.
//
// CURRENT VERIFICATION (2026-10-09): registered; offline regression plus real runs on test plans the tool made itself, each independently read back and deleted afterwards
// (docs/VALIDATION.md sections 21, 23, 33, 35 and 37). 控成本: future-scheduled creations on 2026-09-30 and 2026-10-01; on 2026-10-08 one that was then changed value by value; on
// 2026-10-09 two with --pause-after-create (sections 35 and 37: both writes VERIFIED_SUCCESS each time; the second after the product picker check). 放量: TWO creations, on an account the platform
// allow-lists for 放量: 2026-10-08 (section 33; daily budget, no ROI goal, a start in the future, 智能优惠券 off, AIGC off): VERIFIED_SUCCESS, then paused, its budget changed and deleted — all
// VERIFIED_SUCCESS; and 2026-10-09 (section 37; daily budget 30, a start the same day): VERIFIED_SUCCESS, left ON for three hours (read as 投放中, cost 0 in 142 reads), then paused and
// deleted — both VERIFIED_SUCCESS. Another candidate was refused for an existing mutually exclusive plan (status_code 3001). Native request-source grade B remains separate from this tool execution.
// NOT run for real: a plan with neither --start nor --end (it starts delivering at once), --pause-after-create on a 放量 plan, 全店托管 and 推直播间 creations (other commands).
//
// WHAT IT DOES: one POST /ad/api/creation/v1/ad/create per run, with the body the page's form engine merges (create-body.mjs), signed as the page signs a POST
// (create-signing.mjs), query aavid + gfversion. It creates ONE plan; the plan starts delivering per the platform's own rules (a new plan spends the budget):
// it is a real write with real cost. Before it sends, it reads what the page reads (create-reads.mjs): the account's A/B parameters and feature flags, the chosen
// 抖音号 (and applies the page's own eligibility rule), the chosen products (their channel and tags, and whether the page would let them be delivered), the product
// picker's mark of each of them (product-precheck.mjs: whether the 「添加商品」 drawer would let the operator pick the product at all — the platform's refusal, status 3001, of a
// product that already had a 全域 plan under the 抖音号 is what this read answers beforehand; once before the verdict, once more immediately before the send) and the page's own
// name checks (duplicate name, dangerous words). A page rule that the plan breaks BLOCKS the target (FAILED, nothing sent, the page's words as the reason); the tool adds no
// threshold of its own. After the send it reads the plan by the adId the answer names (`ad-detail-plus`, the request `campaign-detail` sends) and compares what the platform
// holds with what was asked, field by field; without an id in the answer it looks the plan up by its exact name in the plan list.
//
// THE ANSWER as the page reads it (index~105.85ebdcd0.js @60550, module 12211): status_code 0 with data.adId and/or data.orderId (a number or text; the page counts a
// non-zero one as success). A refusal is the platform's own words. A send whose answer is lost is INDETERMINATE and is looked up by name; it is never repeated.
//
// THE WAY BACK: a create cannot be undone by writing the other way (restorable: false). The plan can be PAUSED with `qianchuan plan-switch --id <adId> --to off`
// (a pause, not a delete) and DELETED with `qianchuan plan-delete --id <adId>` (a delete: it cannot be undone; see its own help); this command prints both for the plan it made.
//
// --pause-after-create (pause-after-create.mjs, which says what it does and cannot promise): the pause is sent by this command itself, at once when the create's answer names the plan, before any
// read-back — a second write, the request plan-switch --to off sends. Without the option nothing of this changes: the same requests, the same result (test/qianchuan-pause-after-create-baseline.test.mjs).

import { usageError } from '../../errors.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, qianchuanContext } from './common.mjs';
import {
    CreateInputError, EXTERNAL_ACTION_PURE_PAY_ROI, MAX_PRODUCTS, QCPX_MODES, SCHEDULE_TYPES, SMART_BID_TYPES, awemeIneligibleReason, budgetRangeProblem, buildUniProductBody,
    checkBudget, checkName, checkRoi, checkSchedule, defaultAigc, hideAccount,
} from './create-body.mjs';
import {
    PATHS, findPlansByName, readAccountFacts, readAwemeRow, readCreatedPlan, readDangerWords, readNameExists, readNobidAigc, readProducts, readSuggestedBudget,
    readSuggestedEstimate, readSubmitGates, submitGateRefusal,
} from './create-reads.mjs';
import { readPlanFile } from './create-plan-file.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { productRoiCapProblem, productSuggestionInput, readRoiSuggestion } from './create-shop-roi.mjs';
import { PAUSE_HELP, PAUSE_OPTIONS, PAUSE_OPTION_HELP, makePauseAfterCreate, pauseRequested } from './pause-after-create.mjs';
import { NO_TAKEOVER_WORDS, PRECHECK_EVIDENCE, TAKEOVER_NOT_READ_WORDS, consultPicker, precheckHelp, reconsultPicker, takeoverWords } from './product-precheck.mjs';

/** The one target of a run: a synthetic local key (the platform gives the plan its id only after the write). */
export const PLAN_KEY = 'new-1';
const AGREEMENT_KEYS = ['name', 'aweme', 'products', 'bid', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc', 'note'];

export const options = {
    name: { type: 'string' }, aweme: { type: 'string' }, product: { type: 'string' }, bid: { type: 'string' }, budget: { type: 'string' }, roi: { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, qcpx: { type: 'string' }, aigc: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...PAUSE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-create-uni-product — create a 全域推广 · 推商品 plan (WRITE: a preview unless --execute)

Drives the page /uni-creation/product (its 创建 button): ONE plan per run, POST ${PATHS.create}. A new plan starts delivering by the platform's own rules: it spends budget.
Reads the page's shop-limit and order_create risk checks, and the product picker's mark of each product, before preparing the plan and again before the send. A platform risk rejection stops at exit 76 without creating a plan.
Not a delete, not a pause: to stop the plan afterwards use qianchuan plan-switch --to off (a pause) or qianchuan plan-delete (a delete; it cannot be undone).

  --name <text>        the plan name (required; at most 50 Chinese characters or 100 other characters, no emoji; the page's own duplicate-name and dangerous-word checks are made)
  --aweme <id>         the 抖音号 to promote with (its user id: the "userId" of qianchuan aweme-accounts; required)
  --product <id>[,…]   the products (ids as in the product list; at most ${MAX_PRODUCTS}; required)
  --bid custom|nobid   投放方式: custom = 控成本投放 (default), nobid = 放量投放 (only for accounts the platform allow-lists: get-whitelist hitProductNobidAllowList; the page
                       offers nobid nowhere else, so on another account the target is blocked). 放量 has no ROI goal; its 权益预估 (get-suggested-estimate) is read and sent
  --budget <yuan>      日预算 in yuan (required; 控成本 300 ~ 999999999.99; 放量 30 ~ 999999999.99, or the range get-suggested-budget names; at most two decimals)
  --roi <n>            净成交ROI目标 (required for 控成本; 0.01 ~ 10000, at most two decimals; not accepted for 放量). The platform also names a CAP for the account (the roi2UpperBound of
                       roi2-goal/batch-get-suggestion for this 抖音号 and these products): where its answer flags whiteListMap.dualCommissionCreationDeliveryLogic, a goal above the cap is an
                       error on the page ("当前设置过高，为保障基本的跑量能力，最大不超过…") and BLOCKS the target here before anything is sent, asked again just before the send. Where the platform
                       refuses that read, or names no cap, the page carries on without it and so does this command: the result's caveats say the cap was not checked
  --start / --end      投放时间 "YYYY-MM-DD" or "YYYY-MM-DD HH:mm" in Beijing time; both or neither (neither = a long-running plan from now: it starts delivering as soon as the platform makes it, and a create like that has not been run for real).
                       A date alone is the day as the page's
                       date picker stores it: a start is 00:00:00 and an END IS 23:59:59 of that day (--end 2026-10-07 runs through the 7th); a time is used as given (the picker has no
                       time field, so the platform decides what it does with one). The latest end day is 2038-01-01
  --qcpx on|off        智能优惠券 (required: 'on' is the page's default, 'off' is what the page asks 「确定放弃平台补贴吗？」 for; it is a coupon feature, so the caller decides)
  --aigc auto|off      AIGC 动态创意: auto = what the page sets for this account (default; for 放量 also asks enable-nobid-aigc), off = switched off. On an account where the page has no such
                       switch nothing can be sent: --aigc off then says so on stderr and in the result's caveats, and the read-back checks that the platform does not hold AIGC on
  --agreement <file>   the plan as a JSON file instead of the flags: { "targets": [ { "name", "aweme", "products": ["…"], "bid", "budget", "roi", "start", "end", "qcpx", "aigc", "note" } ] }
                       — exactly one target; ids as text (a 19-digit number loses digits as a JSON number)
${PAUSE_OPTION_HELP}${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What is sent (the page's own defaults for everything not chosen above): materials are 智能优选 only (no self-selected material, none excluded), 深度转化目标 净成交ROI (${EXTERNAL_ACTION_PURE_PAY_ROI}),
成本优化范围 basic, budget mode per day, no star-material. Not offered: 综合营销ROI, self-selected materials, 转投 / 复制.
What publishing does to other objects (the page's own dialog; the result's platformEffects repeats it): 全域 delivery pauses the standard plans the platform treats as mutually exclusive
("受到互斥影响的标准投放计划将会暂停", resumable by hand) and ends 小店随心推 orders ("小店随心推订单将被终止，终止后不可恢复"); a product in a 全店托管 plan is taken over by this plan. Running with
--execute is the confirmation the page asks for.
${precheckHelp({ products: 'every product the plan names (those get-product-detail found)', again: 'immediately before the send, after the gates' })}Reads before the send (a preview makes them too): account facts (user/info, get-whitelist), the 抖音号 list, get-product-detail, the product picker
(list-products, one GET per product), the name checks; for 放量 also get-suggested-budget,
get-suggested-estimate and (AIGC) enable-nobid-aigc. The request is printed in the
result ("request", digit runs masked by the write base) and as "bodyPreview" (your own ids; only the account is hidden).
Evidence: grade B — the request is what the page's code builds (create-body.mjs cites it); there is no native-UI request capture. A real 控成本 preview on 2026-09-30 passed
get-product-detail, isOrderNameExist and check-text for one candidate. The product picker check: ${PRECHECK_EVIDENCE}. For 放量, get-suggested-budget and get-suggested-estimate still have code-only answer evidence in this repository (the two real 放量 creations, 2026-10-08 and 2026-10-09, ran through them; their step records are kept outside the repository). A wrong TYPE
in any of them stops the run (SCHEMA_MISMATCH), but an ABSENT dangerWords, desc or productChannelInfos is read as the page reads it — no dangerous words, deliverable, no channel — so
a platform that drops those keys would not stop the run. Availability: previewable, execution path
verified offline against a fake platform; one authorized 控成本 creation independently verified on 2026-09-30 and cleaned up, and later ones on test plans the tool made itself (2026-10-01, 2026-10-08, 2026-10-09; docs/VALIDATION.md
sections 21, 23, 33, 35 and 37). 放量: two authorized creations on an account the platform allow-lists for 放量 — 2026-10-08 (section 33): VERIFIED_SUCCESS, then paused, its budget changed and deleted, all VERIFIED_SUCCESS; 2026-10-09 (section 37): a start the same day, left ON for three hours (read as 投放中, cost 0 in 142 reads), then paused and deleted, both VERIFIED_SUCCESS. A 放量 plan has no ROI goal (plan-roi refuses it), and plan-edit-schedule, plan-edit-aigc and the edit-form commands (plan-edit-form-aigc, plan-edit-qcpx, plan-edit-start, plan-edit-products) refuse it too: no command changes its end date, long-term, AIGC, 智能优惠券, start date or products. Not run for real: a create with neither --start nor --end, a 放量 create with --pause-after-create, 全店托管 and 推直播间 creations (other commands). The write is sent once and never retried; --transport http is refused (writes go over the page).
Without an id in the answer the plan is looked up by its exact name; a lost answer is INDETERMINATE (look at the plan list before creating again). Restore: none — see the
way back above.
${PAUSE_HELP}`;

// ---------------------------------------------------------------------------------------------------------------------
// The plan file

/** The plan file: strict JSON, exactly one target, known keys only, ids as text, no key twice (create-plan-file.mjs). Returns the target's raw fields. */
export function readPlanAgreement(file) {
    const target = readPlanFile(file, { keys: AGREEMENT_KEYS, text: ['name', 'aweme', 'bid', 'start', 'end', 'qcpx', 'aigc', 'note'], idList: ['products'], numberOrText: ['budget', 'roi'] });
    return target;
}

/**
 * The validated request of a run, from the flags or the plan file. Every problem is a usage error and nothing has been made yet.
 * @returns {{ name: string, aweme: string, products: string[], bid: 'custom'|'nobid', budget: {yuan: string, units: string}, roi: number|null (null for 放量), schedule: object,
 *            qcpx: 'on'|'off', aigc: 'auto'|'off', note: string|null }}
 */
export function requestOf(opts) {
    let raw;
    if (opts.agreement !== undefined) {
        const clash = ['name', 'aweme', 'product', 'bid', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc'].filter((k) => opts[k] !== undefined);
        if (clash.length) throw usageError(`give --agreement or the plan flags, not both (also given: ${clash.map((k) => `--${k}`).join(', ')})`);
        const t = readPlanAgreement(opts.agreement);
        raw = { ...t, products: t.products === undefined ? undefined : t.products.join(',') };
    } else {
        raw = { name: opts.name, aweme: opts.aweme, products: opts.product, bid: opts.bid, budget: opts.budget, roi: opts.roi, start: opts.start, end: opts.end, qcpx: opts.qcpx, aigc: opts.aigc, note: null };
    }
    try {
        const missing = ['name', 'aweme', 'products', 'budget', 'qcpx'].filter((k) => raw[k] === undefined || raw[k] === '');
        if (missing.length) throw new CreateInputError(`missing: ${missing.map((k) => (k === 'products' ? '--product' : `--${k}`)).join(', ')}`);
        const bid = raw.bid ?? 'custom';
        if (bid !== 'custom' && bid !== 'nobid') throw new CreateInputError(`--bid must be custom (控成本投放) or nobid (放量投放; got "${String(bid).slice(0, 40)}")`);
        const qcpx = raw.qcpx;
        if (qcpx !== 'on' && qcpx !== 'off') throw new CreateInputError('--qcpx must be on or off (智能优惠券: it decides whether the platform may issue coupons for this plan; the caller has to say)');
        const aigc = raw.aigc ?? 'auto';
        if (aigc !== 'auto' && aigc !== 'off') throw new CreateInputError(`--aigc must be auto or off (got "${String(aigc).slice(0, 40)}")`);
        const hasRoi = raw.roi !== undefined && raw.roi !== '';
        if (bid === 'custom' && !hasRoi) throw new CreateInputError('--roi is required for 控成本投放 (净成交ROI目标)');
        if (bid === 'nobid' && hasRoi) throw new CreateInputError('--roi is not accepted for 放量投放: the page hides the ROI goal for it (the platform bids by itself); leave it out');
        return {
            name: checkName(raw.name),
            aweme: parseIdList(raw.aweme, { name: 'aweme', max: 1 })[0],
            products: parseIdList(raw.products, { name: 'product', max: MAX_PRODUCTS }),
            bid,
            budget: checkBudget(raw.budget, bid),
            roi: bid === 'custom' ? checkRoi(raw.roi) : null,
            schedule: checkSchedule({ start: raw.start, end: raw.end }),
            qcpx, aigc,
            note: raw.note ?? null,
        };
    } catch (err) {
        if (err instanceof CreateInputError) throw usageError(err.message);
        throw err;
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The answer, and the read-back

const positive = (v) => (typeof v === 'string' ? /^[1-9]\d*$/.test(v) : typeof v === 'number' && Number.isFinite(v) && v > 0);

/**
 * The answer's ids: { adId, orderId } as text (null for none), and whether the page would call it a success (a non-zero adId or orderId; index~105.85ebdcd0.js
 * @60550). A number above 2^53 has lost digits: it counts as an id the answer named, and is not usable as one (null). Only the adId is ever USED (the read-back reads the plan
 * by it), so only an adId that lost its digits is `imprecise` — the run cannot say which plan was made; an orderId that lost its digits is just not reported
 * (`orderIdImprecise`), and changes nothing else: a good answer (an adId that is exact, a large orderId sent as a JSON number) stays a good answer.
 */
export function createdIds(data) {
    const out = { adId: null, orderId: null, named: false, imprecise: false, orderIdImprecise: false };
    for (const [key, raw] of [['adId', data?.adId], ['orderId', data?.orderId]]) {
        if (!positive(raw)) continue;
        out.named = true;
        if (typeof raw === 'number' && !Number.isSafeInteger(raw)) {
            if (key === 'adId') out.imprecise = true;
            else out.orderIdImprecise = true;
        } else out[key] = String(raw);
    }
    return out;
}

/**
 * The answer in the structure runWritePlan attributes from. The endpoint answers ONE plan: an answer that names an adId or an orderId acknowledges the target, an
 * answer that names neither (or an adId that lost its digits) is an anomaly that leaves the target INDETERMINATE for the read-back to settle. `created` receives the ids
 * (and `orderIdUnreadable: true` when the orderId was named as a number that lost its digits).
 */
export function parseCreateAnswer(data, options, created) {
    const ids = createdIds(data);
    created.adId = ids.adId;
    created.orderId = ids.orderId;
    if (ids.orderIdImprecise) created.orderIdUnreadable = true;
    const anomalies = [];
    if (!ids.named) anomalies.push('the answer carries neither an adId nor an orderId (the page counts that as a failed create)');
    if (ids.imprecise) anomalies.push('the answer names the adId as a number too large to be read exactly');
    const expected = options.expectedIds.map(String);
    return {
        reportedErrorCount: null, attributedFailures: 0, unattributedFailureCount: 0, unattributedMessages: [], notices: [], hasExplicitFailure: false, hasUnattributedError: false,
        failuresById: new Map(), acknowledgedIds: new Set(ids.named ? expected : []), listPresent: false, listEnumerates: false, contract: options.contract, expectedIds: expected,
        missingIds: [], extraIds: [], duplicateIds: [], anomalies, trustworthy: anomalies.length === 0,
    };
}

const same = (a, b) => a === b;
/**
 * The per-field checks of the read-back: what the platform must hold for this request (the page's own field names). A list the detail did not carry (`productIds`, `awemeUserIds`
 * null: planFacts) has read nothing and matches nothing. AIGC: what was sent is checked; when nothing could be sent (the account has no AIGC switch on the page) but the caller asked
 * for --aigc off, the platform must not hold it on — the detail is asked, since a request that was never sent cannot have switched it off.
 */
export function expectationsOf(req, sent) {
    const productsWanted = [...req.products].sort().join(',');
    const list = [
        { field: 'marGoal', desired: 1, matches: (r) => same(r.marGoal, 1), observed: (r) => r.marGoal },
        { field: 'budget', desired: req.budget.units, matches: (r) => same(r.budget, req.budget.units), observed: (r) => r.budget },
        { field: 'budgetMode', desired: 0, matches: (r) => same(r.budgetMode, 0), observed: (r) => r.budgetMode },
        { field: 'smartBidType', desired: SMART_BID_TYPES[req.bid], matches: (r) => same(r.smartBidType, SMART_BID_TYPES[req.bid]), observed: (r) => r.smartBidType },
        // a 放量 plan has no ROI goal (its field is hidden on the page and not part of the request), so the platform's value for it is not this run's business
        ...(req.bid === 'custom' ? [{ field: 'ecpRoi2Goal', desired: req.roi, matches: (r) => same(r.ecpRoi2Goal, req.roi), observed: (r) => r.ecpRoi2Goal }] : []),
        { field: 'deepExternalAction', desired: EXTERNAL_ACTION_PURE_PAY_ROI, matches: (r) => same(r.deepExternalAction, EXTERNAL_ACTION_PURE_PAY_ROI), observed: (r) => r.deepExternalAction },
        { field: 'scheduleType', desired: req.schedule.scheduleType, matches: (r) => same(r.scheduleType, req.schedule.scheduleType), observed: (r) => r.scheduleType },
        { field: 'qcpxMode', desired: QCPX_MODES[req.qcpx], matches: (r) => same(r.qcpxMode, QCPX_MODES[req.qcpx]), observed: (r) => r.qcpxMode },
        { field: 'products', desired: productsWanted, matches: (r) => r.productIds !== null && same(r.productIds.join(','), productsWanted), observed: (r) => (r.productIds === null ? null : r.productIds.join(',')) },
        { field: 'aweme', desired: req.aweme, matches: (r) => r.awemeUserIds !== null && r.awemeUserIds.length === 1 && same(r.awemeUserIds[0], req.aweme), observed: (r) => (r.awemeUserIds === null ? null : r.awemeUserIds.join(',')) },
    ];
    if (req.schedule.scheduleType === SCHEDULE_TYPES.startEnd) {
        list.push(
            { field: 'startTime', desired: String(req.schedule.startDate), matches: (r) => same(r.startTime, String(req.schedule.startDate)), observed: (r) => r.startTime },
            { field: 'endTime', desired: String(req.schedule.endDate), matches: (r) => same(r.endTime, String(req.schedule.endDate)), observed: (r) => r.endTime },
        );
    }
    if (sent.aigc !== null) list.push({ field: 'enableAigcCreative', desired: sent.aigc, matches: (r) => same(r.enableAigcCreative, sent.aigc), observed: (r) => r.enableAigcCreative });
    else if (req.aigc === 'off') list.push({ field: 'enableAigcCreative', desired: false, matches: (r) => r.enableAigcCreative !== true, observed: (r) => r.enableAigcCreative });
    return list;
}

/**
 * What publishing a plan does to OTHER objects, in the page's own words (short quotes of its 确认发布 dialog, module 7210 PublishConfirmModal in index~20.f5e03bd8.js, and of its
 * product picker, modules 65380 and 39349), for the result. The page asks the operator before 发布计划; running this command with --execute is that confirmation.
 * `picker` is the first round of the product picker's check (product-precheck.mjs consultPicker), or null when the picker was not read for this run (the plan was blocked before):
 * the second sentence then says which products the picker marks as held by the shop's 全店托管 plan, and that picking them takes them over.
 */
export function platformEffects({ picker = null } = {}) {
    return [
        'Publishing a 全域 plan pauses standard plans the platform treats as mutually exclusive with it and ends 小店随心推 orders. The page asks before 发布计划 (its dialog "为保证全域投放的唯一性，温馨提示您：" says "投放时，受到互斥影响的标准投放计划将会暂停，可在全域计划未投放时手动恢复。同时小店随心推订单将被终止，终止后不可恢复。"); running this command with --execute is that confirmation, and an ended 小店随心推 order cannot be resumed.',
        picker === null ? TAKEOVER_NOT_READ_WORDS : picker.takeover.length > 0 ? takeoverWords(picker.takeover) : NO_TAKEOVER_WORDS,
        'The page\'s product picker marks a product that already has a 全域 plan of the same kind under this 抖音号 as unavailable and says why ("当前商品在该抖音号下已存在全域推商品-控成本投放计划" / "-放量投放计划", or "暂不支持重复添加"); '
        + 'this tool reads that mark for every product of the plan before it decides and again just before the send, and blocks the plan when a product is marked (reads.picker has what it read). '
        + 'The standard plans the platform pauses and the 小店随心推 orders it ends are no part of the picker\'s answer: this tool reads and changes only the plan it creates, and what the platform pauses or ends is not read back here.',
    ];
}

/**
 * What this run did not check or could not honour and the caller should know, for the result's `caveats` (and, for a run that sends, on stderr before the send). Empty when
 * nothing applies; the always-true limits (the grade of the evidence) are in platformEffects and evidence. `hints`: what the product picker's page writes under an available
 * product without graying it out (product-precheck.mjs judgePicks).
 */
export function caveatsOf({ req, facts, sent, roiCap = null, hints = [] }) {
    const list = [];
    if (req.bid === 'custom' && roiCap !== null && roiCap.asked) {
        const s = roiCap.suggestion;
        if (!s.available) {
            list.push(`roi2-goal/batch-get-suggestion gave no suggestion (${s.reason}): the account's ROI cap was NOT checked (the page carries on the same way), the platform decides.`);
        } else if (s.dualCommissionCreationDeliveryLogic === true && s.roi2UpperBound === null) {
            list.push('roi2-goal/batch-get-suggestion flags dualCommissionCreationDeliveryLogic but names no roi2UpperBound: the page applies no ROI cap then, and neither does this run.');
        }
    } else if (req.bid === 'custom' && facts.dualCommissionCreationDeliveryLogic) {
        list.push('This account carries the whitelist flag dualCommissionCreationDeliveryLogic: on such an account the page holds the ROI goal below a cap the platform names for the account '
            + '(roi2UpperBound of roi2-goal/batch-get-suggestion); the plan could not be prepared, so the cap was not read.');
    }
    if (req.aigc === 'off' && sent.aigc === null) {
        list.push('--aigc off could not be sent: this account has no AIGC switch on the page (its A/B parameter qianchuan-product-roi2-aigc-default-open is not on version 1), so the request '
            + 'says nothing about AIGC; the read-back checks that the platform does not hold it on.');
    }
    for (const hint of hints) list.push(`product picker: ${hint}`);
    return list;
}

/** How well the request of this run is evidenced, in the ledger's grades. */
export function evidenceOf(bid = 'custom') {
    return {
        grade: 'B',
        basis: 'the body is what the page\'s own form engine merges from its transformers (create-body.mjs cites each); no native-UI create request has been captured. On 2026-09-30 one authorized future-scheduled 控成本 creation was accepted, independently read back, paused and deleted; a different candidate was explicitly refused for mutual exclusion. Other variants remain unverified'
            + (bid === 'nobid' ? '; for 放量 the answers of get-suggested-budget and get-suggested-estimate (the 权益预估 that goes into the body) have not been captured either' : ''),
    };
}

/** What a 放量 run read, as the result shows it (the platform's own numbers, as answered; nothing here is sent except the estimate's five fields). */
function nobidSummary({ suggested, estimate, aigcAllowed }) {
    return {
        suggestedBudget: suggested === null ? null : { budget: suggested.budget, budgetMin: suggested.budgetMin, budgetMax: suggested.budgetMax, budgetDanger: suggested.budgetDanger },
        estimate: estimate === null ? null : {
            isShowEstimate: estimate.isShowEstimate, minEstimateConvert: estimate.minEstimateConvert, estimateConvert: estimate.estimateConvert,
            estimateRoi: estimate.estimateRoi, minEstimateRoi: estimate.minEstimateRoi,
        },
        aigcAllowed,
    };
}

// ---------------------------------------------------------------------------------------------------------------------

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const req = requestOf(opts);
    const pauses = pauseRequested(opts, 'product');
    const t = await makeWriteTransport(site, opts, ctx);
    let pause = null; // --pause-after-create: made once the answer's ids have somewhere to go (below); closed in `finally`
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        // What the page reads before it builds the request.
        const startUp = {}; // the two start-up answers, kept for the product picker's check (product-precheck.mjs) so that they are not asked twice
        const facts = await readAccountFacts(t, account, startUp);
        const gates = await readSubmitGates(t, account, { page: 'product', facts });
        const { row: awemeRow, complete: awemeListComplete } = await readAwemeRow(t, account, req.aweme);
        const products = await readProducts(t, account, req.products, req.aweme);
        // The drawer the page picks the products from: whether it lets each of them be picked, as its code decides it (one list-products GET per product). Asked for the products
        // get-product-detail found (a missing one is blocked below anyway, and the picker would not list it), and only once the 抖音号's row is there to build the drawer from.
        const foundIds = products.filter((p) => p.found).map((p) => p.id);
        let pickerWhy = null;
        if (awemeRow === null) pickerWhy = 'the 抖音号 was not found among the account\'s: there is no drawer to build the lookups from';
        else if (foundIds.length === 0) pickerWhy = 'get-product-detail found none of the products';
        const picker = pickerWhy !== null ? null : await consultPicker(t, account, { awemeId: req.aweme, awemeRow, info: startUp.info, white: startUp.white, ids: foundIds });
        const nameTaken = await readNameExists(t, account, req.name);
        const dangerWords = await readDangerWords(t, account, req.name);

        // The page's own rules; a rule the plan breaks blocks the target (the words are the page's).
        const blocked = [];
        const gateRefusal = submitGateRefusal(gates, facts);
        if (gateRefusal) blocked.push(gateRefusal);
        if (awemeRow === null) blocked.push(awemeListComplete ? '抖音号不在本账户绑定的抖音号里（get-aweme-list-v2 推商品）' : '抖音号没有在读到的前几页绑定抖音号里找到（列表没有读完）');
        else {
            const why = awemeIneligibleReason(awemeRow);
            if (why) blocked.push(`抖音号校验失败：${why}`);
        }
        const missing = products.filter((p) => !p.found);
        if (missing.length) blocked.push(`商品详情里没有这些商品：${missing.map((p) => p.id).join(', ')}`);
        const undeliverable = products.filter((p) => p.found && !p.deliverable);
        if (undeliverable.length) blocked.push(`当前存在${undeliverable.length}个商品暂不支持投放：${undeliverable.map((p) => `${p.id}（${p.reasons.join('/')}）`).join(', ')}`);
        if (picker !== null) blocked.push(...picker.blocked);
        if (nameTaken) blocked.push('计划名称重复，请修改');
        if (dangerWords.length) blocked.push(`计划名称含敏感词“${dangerWords[0]}”${dangerWords.length > 1 ? `等${dangerWords.length}个` : ''}，请修改`);

        const nobid = req.bid === 'nobid';
        // 放量: the page offers it only on an allow-listed account (the smart-bid field is hidden, value 控成本, elsewhere; module 71826 SmartBidTypeCreateForUniPromProduct).
        if (nobid && !facts.hitProductNobidAllowList) blocked.push('该账户未开通放量投放（get-whitelist 的 hitProductNobidAllowList 不是 true）：页面不提供放量选项，只有控成本投放');

        const bodyReady = awemeRow !== null && products.every((p) => p.found);
        // The account's ROI cap (wave-3 review F3): the page asks roi2-goal/batch-get-suggestion for the 抖音号 and the products once it has them, and its ROI validator makes a goal above the
        // answer's roi2UpperBound an ERROR where the answer flags dualCommissionCreationDeliveryLogic (create-shop-roi.mjs productRoiCapProblem). A refused read is "no cap" for the page, and here.
        const roiCap = { asked: false, suggestion: null, input: null };
        if (req.bid === 'custom' && bodyReady) {
            roiCap.input = [productSuggestionInput({ userId: awemeRow.awemeUserInfo.id, productIds: products.map((p) => p.id) })];
            roiCap.suggestion = await readRoiSuggestion(t, account, roiCap.input);
            roiCap.asked = true;
            const capProblem = productRoiCapProblem(req.roi, roiCap.suggestion);
            if (capProblem) blocked.push(`ROI目标校验失败：${capProblem}`);
        }
        // What only a 放量 plan reads, in the page's order: the suggested budget (its range check), the 权益预估 for the budget, and whether AIGC may be on. Asked only when the
        // plan can still be sent, and the AIGC switch only when its answer can change what is sent.
        const nobidReads = { suggested: null, estimate: null, aigcAllowed: null };
        if (nobid && bodyReady && facts.hitProductNobidAllowList) {
            const ask = { awemeId: req.aweme, productIds: req.products, supportMall: awemeRow.productUniPromInfo?.isAllowMall === true, deepExternalAction: EXTERNAL_ACTION_PURE_PAY_ROI };
            nobidReads.suggested = await readSuggestedBudget(t, account, ask);
            const range = budgetRangeProblem(req.budget.yuan, nobidReads.suggested);
            if (range) blocked.push(`日预算校验失败：${range}`);
            else nobidReads.estimate = await readSuggestedEstimate(t, account, { ...ask, budgetYuan: req.budget.yuan });
        }

        const aigcDefault = awemeRow === null ? null : defaultAigc({ authTypes: awemeRow.authTypes, highestAuthType: awemeRow.highestAuthType, isAllianceTalent: awemeRow.allianceInfo?.isAllianceTalent });
        if (nobid && nobidReads.estimate !== null && facts.aigcFeature && req.aigc === 'auto' && aigcDefault === true) nobidReads.aigcAllowed = await readNobidAigc(t, account);
        // The page sends the AIGC value only when the account's feature flag is on; --aigc off switches it off, auto is the page's value for this account (for 放量 also false
        // where enable-nobid-aigc says no: module 93653 EnableAigcCreativeValueForUniPromProduct).
        const aigc = !facts.aigcFeature ? null : (req.aigc === 'off' ? false : (nobidReads.aigcAllowed === false ? false : aigcDefault));
        const sent = { aigc };

        let body = null;
        if (bodyReady && (!nobid || nobidReads.estimate !== null)) {
            body = buildUniProductBody({
                aavid: account.aavid,
                aweme: { userId: awemeRow.awemeUserInfo.id, nickName: awemeRow.awemeUserInfo.name },
                products: products.map((p) => ({ id: p.id, channel: p.channel, tags: p.tags })),
                bid: req.bid, budgetUnits: req.budget.units, roi: req.roi, estimate: nobidReads.estimate, schedule: req.schedule, qcpx: QCPX_MODES[req.qcpx], aigc,
                deleteProductMaterials: facts.uniMaterialUnlimited, name: req.name,
            }).body;
        }
        // A target without a request is always a blocked one (nothing to send); this is the guard that says so should a later change break that.
        if (body === null && blocked.length === 0) throw new Error('plan-create-uni-product: no request could be built and no reason was recorded (nothing has been sent)');

        const created = { adId: null, orderId: null };
        pause = pauses ? makePauseAfterCreate({ t, site, account, ctx, execute: opts.execute, kind: 'product', created, idsOf: createdIds, planKey: PLAN_KEY, name: req.name }) : null;
        let lookup = null; // how a plan was found without an id from the answer: { by: 'name', found: n }
        const plans = [{
            id: PLAN_KEY, current: '(not created yet)', desired: req.name, noChange: false,
            ...(blocked.length ? { blocked } : {}),
            previewDetail: blocked.length ? `blocked: ${blocked.join('; ')}; nothing would be sent` : `would create the plan "${req.name}"`,
            alsoRequested: expectationsOf(req, sent),
        }];
        const evidence = body === null ? null : evidenceOf(req.bid);
        // What the result shows of the request is made BEFORE the send: after a write went out nothing here may throw (hideAccount walks the data, it never re-reads JSON text).
        const shown = body === null ? null : hideAccount(body, account.aavid);
        const caveats = caveatsOf({ req, facts, sent, roiCap, hints: picker?.hints ?? [] });
        const effects = platformEffects({ picker });
        // What a reader of stderr needs BEFORE the create is sent, not after the effects have happened: what the request rests on, what publishing does to other objects (the
        // page's confirmation this run's --execute stands for) — also which products it takes over from the shop's 全店托管 plan —, and what could not be honoured or checked.
        if (evidence) ctx.note?.(`note: evidence grade ${evidence.grade} for this request (${evidence.basis}).`);
        if (opts.execute && body !== null && blocked.length === 0) {
            ctx.note?.(`note: ${effects[0]}`);
            if (picker !== null && picker.takeover.length > 0) ctx.note?.(`note: ${effects[1]}`);
            for (const c of caveats) ctx.note?.(`note: ${c}`);
        }
        if (pause !== null && body !== null && blocked.length === 0) pause.announce();
        const sendCreate = () => sendWrite(t, site, buildSignedPost(account, PATHS.create, body));
        const verifyCreate = async () => {
            let id = created.adId;
            if (id === null) {
                const found = await findPlansByName(t, account, req.name, req.bid, { day: beijingDate(0) });
                lookup = { by: 'name', found: found.length };
                if (found.length !== 1) return new Map();
                [id] = found;
                created.adId = id;
            }
            return new Map([[PLAN_KEY, await readCreatedPlan(t, account, id)]]);
        };
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'ad/create', attempts: () => writeAttempts(t),
            describeRequest: () => ({ method: 'POST', path: PATHS.create, query: accountQuery(account), body }),
            preSendCheck: async () => {
                const reason = submitGateRefusal(await readSubmitGates(t, account, { page: 'product', facts }), facts);
                if (reason) return { reason };
                if (roiCap.asked) {
                    const capProblem = productRoiCapProblem(req.roi, await readRoiSuggestion(t, account, roiCap.input));
                    if (capProblem) return { reason: `ROI目标校验失败：${capProblem}` };
                }
                // the product picker, read again for each product: the last read before the send
                if (picker !== null) {
                    const reason = await reconsultPicker(t, account, picker);
                    if (reason !== null) return { reason };
                }
                return null;
            },
            send: pause === null ? sendCreate : pause.guardSend(sendCreate),
            parse: (data, o) => parseCreateAnswer(data, o, created),
            verify: pause === null ? verifyCreate : pause.verifyAfterPause(verifyCreate),
            readValue: (row) => row.name,
            restorable: false, maxTargets: 1,
        });
        // Only the answer can say this, so only now: a create whose answer named an orderId but no plan the run could identify has no adId to print a way back for.
        if (created.adId === null && (created.orderId !== null || created.orderIdUnreadable === true)) {
            ctx.note?.('note: the answer named an orderId but no plan id the run could read, so there is no way back to print: find the plan in the 推商品 plan table by its name before pausing or deleting it.');
        }
        const paused = pause === null ? null : await pause.finish(outcome);
        return finishWrite({
            site, command: 'plan-create-uni-product', execute: opts.execute, run: paused === null ? outcome : paused.run, ctx,
            extra: {
                plan: {
                    name: req.name, aweme: req.aweme, products: req.products, bid: req.bid, budgetYuan: req.budget.yuan, budgetUnits: req.budget.units, roi: req.roi,
                    schedule: req.schedule, qcpx: req.qcpx, aigc: { requested: req.aigc, sent: aigc }, note: req.note,
                },
                created: created.adId === null && created.orderId === null && created.orderIdUnreadable !== true ? null
                    : { adId: created.adId, orderId: created.orderId, ...(created.orderIdUnreadable === true ? { orderIdUnreadable: true } : {}) },
                reads: {
                    accountFacts: facts, submitGates: gates,
                    roiCap: roiCap.asked ? { available: roiCap.suggestion.available, roi2UpperBound: roiCap.suggestion.roi2UpperBound, dualCommissionCreationDeliveryLogic: roiCap.suggestion.dualCommissionCreationDeliveryLogic } : null,
                    awemeFound: awemeRow !== null, ...(awemeRow === null ? { awemeListComplete } : {}),
                    products: products.map((p) => ({ id: p.id, found: p.found, deliverable: p.deliverable, channel: p.channel, tagCount: Array.isArray(p.tags) ? p.tags.length : 0, reasons: p.reasons })),
                    picker: picker === null ? { asked: false, why: pickerWhy } : picker.report,
                    nameTaken, dangerWords: dangerWords.length, ...(lookup ? { lookup } : {}),
                    ...(nobid ? { nobid: nobidSummary(nobidReads) } : {}),
                },
                evidence, bodyPreview: shown, blocked, platformEffects: effects, caveats,
                wayBack: created.adId === null ? null : {
                    pause: `qianchuan plan-switch --id ${created.adId} --to off`,
                    delete: `qianchuan plan-delete --id ${created.adId} (a delete: it cannot be undone)`,
                },
                ...(paused === null ? {} : paused.extra),
            },
        });
    } finally {
        pause?.close();
        t.close();
    }
}
