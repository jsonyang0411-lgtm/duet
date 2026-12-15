// `qianchuan plan-create-uni-live`: create a 全域推广 · 推直播间 plan (QC-06-b) — the page /uni-creation/live, its "创建" button.
//
// AVAILABILITY (the four levels, stated as they are): (1) registered-ready and previewable — yes; (2) execution path implemented and verified OFFLINE against a fake
// platform that answers only in shapes the page's code or a capture shows — yes; (3) real execution authorized — no; (4) really executed and independently read back —
// no. EVIDENCE GRADE of the request: B (built from the page's own front-end code, cited in create-body-live.mjs), NOT A: no create request has been seen on the wire, and
// three things the code does not settle are ASSUMED (create-body-live.mjs header: the URL trace { aavid }, the browser clock on Beijing time, no extra whitelist field); the
// fourth, orderChannel Local, is CHECKED on the user/info answer since 2026-11-25 (create-reads-live.mjs liveOrderChannel: a session that entered from 百应 is blocked). For a
// 合作达人-直播 抖音号 the body is UNVERIFIED on one more point (two empty block-material lists the page may add; create-reads-live.mjs header): the result and stderr say so loudly.
// A 推直播间 plan is created per 抖音号 AND delivery mode: one CUSTOM and one NO_BID may coexist; a duplicate of the requested mode is blocked. NO_BID was
// checked against the current live-page chunks on 2026-12-15 (daily seconds as text, estimate query/body, 30-yuan fallback and allowlist) and previewed read-only
// on the real account with platformWrites 0. No real create has been executed.
//
// WHAT IT DOES: one POST /ad/api/creation/v1/ad/create per run with the body the page's form engine merges (create-body-live.mjs), signed as the page signs a POST
// (create-signing.mjs), query aavid + gfversion (the body itself carries no aavid on this page). It creates ONE plan; the platform starts it by its own rules: it spends the
// budget, a real write with real cost. The plan name is the page's own (the page has no name field): "<YYYY-MM-DD>_直播全域投放_<HH:mm:ss>" of the run's clock.
// Before it sends it reads what the page reads (create-reads.mjs): the account's A/B parameters and feature flags and the chosen 抖音号 (with the page's eligibility rule); and,
// as checked against uni-creation as served 2026-11-25, the two reads whose answers make the page refuse a value (create-reads-live.mjs): the suggested budget (the platform's
// budgetMin / budgetMax) and the ROI suggestion (the 净成交ROI cap roi2UpperBound). A page rule the plan breaks BLOCKS the target (FAILED, nothing sent, the page's words as the
// reason); what the page only warns about is a warning (the result's `warnings` and stderr); a bound that was not read is said in the warnings, never passed over in silence. After the send it reads the plan by the adId the answer names
// (ad-detail-plus) and compares what the platform holds with what was asked. Unlike 推商品 there is no lookup by name: the 推直播间 plan table's own list request has not
// been captured, so a create whose answer names no adId stays INDETERMINATE and the operator looks at the plan table.
//
// THE WAY BACK: a create cannot be undone by writing the other way (restorable: false). Pause the plan with `qianchuan plan-switch --id <adId> --to off` (a pause, not a
// delete). `qianchuan plan-delete` supports product plans only; no delete command is offered for the live plan this command made.
//
// --pause-after-create (pause-after-create.mjs, which says what it does and cannot promise): the pause is sent by this command itself, at once when the create's answer names the plan, before any
// read-back — a second write, the request plan-switch --to off sends (the plan table switches a live plan like a 推商品 plan: plan-switch.mjs LIVE; never run on a live plan). Without the option
// nothing of this changes: the same requests, the same result (test/qianchuan-pause-after-create-baseline.test.mjs). A live plan cannot be looked up by name, so a create whose answer names no adId
// is reported with the live plan list to look at, not with a lookup.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, qianchuanContext } from './common.mjs';
import { CreateInputError, EXTERNAL_ACTION_PURE_PAY_ROI, QCPX_MODES, SCHEDULE_TYPES, SMART_BID_TYPES, checkBudget, checkRoi, checkSchedule, hideAccount } from './create-body.mjs';
import {
    MAR_GOAL_LIVE, buildUniLiveBody, defaultAigcLive, liveAwemeIneligibleReason, liveMaterialTypes, liveOrderName,
} from './create-body-live.mjs';
import { readPlanFile } from './create-plan-file.mjs';
import { PATHS, flagOf, readAccountFacts, readAwemeRow, readCreatedPlan, readSubmitGates } from './create-reads.mjs';
import {
    buyinBlockReason, cooperatorLiveWarning, liveBudgetCheck, liveDeaDefault, liveOrderChannel, liveRoiCheck,
    readLiveRoiSuggestion, readLiveSuggestedBudget, readLiveSuggestedEstimate,
} from './create-reads-live.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { SUGGESTION_PATH } from './create-shop-roi.mjs';
import { PAUSE_HELP, PAUSE_OPTIONS, PAUSE_OPTION_HELP, makePauseAfterCreate, pauseRequested } from './pause-after-create.mjs';
import { parseHours } from './plan-edit-hours.mjs';
import { createdIds, parseCreateAnswer } from './plan-create-uni-product.mjs';

/** The one target of a run: a synthetic local key (the platform gives the plan its id only after the write). */
export const PLAN_KEY = 'new-1';
const AGREEMENT_KEYS = ['aweme', 'mode', 'budget', 'roi', 'dailyHours', 'start', 'end', 'qcpx', 'aigc', 'note'];

export const options = {
    aweme: { type: 'string' }, mode: { type: 'string' }, budget: { type: 'string' }, roi: { type: 'string' }, 'daily-hours': { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, qcpx: { type: 'string' }, aigc: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...PAUSE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-create-uni-live — create a 全域推广 · 推直播间 plan (WRITE: a preview unless --execute)

Reads order_create risk before preparing the plan and again before the send. A platform risk rejection stops at exit 76; the product-only shop-limit check is not asked.

Drives the page /uni-creation/live (its 创建 button): ONE plan per run, POST ${PATHS.create}. A new plan starts by the platform's own rules: it spends budget. The page has
no name field: the plan is named "<YYYY-MM-DD>_直播全域投放_<HH:mm:ss>" (this run's clock, Beijing time), as the page does. Not a delete, not a pause: to stop the plan afterwards
use qianchuan plan-switch --to off (a pause). qianchuan plan-delete supports product plans only, so a live plan cannot be undone by that command.

  --aweme <id>         the 抖音号 whose live room is promoted (its user id: the "userId" of qianchuan aweme-accounts --goal live; required). One plan per 抖音号 AND delivery mode:
                       CUSTOM and NO_BID may coexist; a second plan of the same mode is blocked, as is a 直播乘方 plan
  --mode custom|nobid  投放方式: custom = 控成本 (default; the legacy flags and request are unchanged), nobid = 放量投放 (requires the account's hitLiveNobidAllowList)
  --budget <yuan>      日预算 in yuan (required; CUSTOM 300 ~ 999999999.99, NO_BID 30 ~ 999999999.99 before tighter platform limits; at most two decimals). The platform may hold a tighter range for the account: the page reads it
                       (get-suggested-budget, below) and so does this command — outside it BLOCKS, below the suggested budget is only a warning
  --roi <n>            净成交ROI目标 (required for CUSTOM, forbidden for NO_BID; 0.01 ~ 10000, at most two decimals; the ROI type sent is 净成交ROI (${EXTERNAL_ACTION_PURE_PAY_ROI}), as the page's default does — this is not the 整体支付ROI目标,
                       a different goal that this command does not offer). The platform may cap it for the 抖音号 (roi2UpperBound of roi2-goal/batch-get-suggestion, below):
                       above the cap BLOCKS, above the 净成交ROI suggestion is only a warning
  --daily-hours <n>    每日投放时长 (required for NO_BID, forbidden for CUSTOM): 0.5 ~ 24 hours in steps of 0.5; the create body sends dailyDeliverySeconds as String(hours × 3600)
  --start / --end      投放时间 "YYYY-MM-DD" or "YYYY-MM-DD HH:mm" in Beijing time; both or neither (neither = a long-running plan from now). A date alone is the day as the page's
                       date picker stores it: a start is 00:00:00 and an END IS 23:59:59 of that day (--end 2026-10-07 runs through the 7th); a time is used as given (the picker has no
                       time field, so the platform decides what it does with one). The latest end day is 2038-01-01
  --qcpx on|off        智能优惠券 (required: 'on' is the page's default, 'off' is what the page asks 「确定放弃平台补贴吗？」 for; it is a coupon feature, so the caller decides)
  --aigc auto|off      AIGC 动态创意: auto = what the page sets for this 抖音号 (default), off = switched off
  --agreement <file>   the plan as a JSON file instead of the flags: { "targets": [ { "aweme", "mode", "budget", "roi", "dailyHours", "start", "end", "qcpx", "aigc", "note" } ] } — exactly one target; the aweme as text
${PAUSE_OPTION_HELP}${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What is sent (the page's own defaults for everything not chosen above): 投放方式 CUSTOM or NO_BID, 成本优化范围 basic,
budget mode per day, materials = the 直播间 (plus 智能优选 on an account with the whitelist flag default_open_material_type — except for a 合作达人-直播 抖音号, where the page allows the live
room alone: "合作达人-直播仅支持选择投放直播间画面"), no self-selected material, the 抖音主页 visibility default. NO_BID has no ecpRoi2Goal, sends its five-field estimate in deliveryExtra and its
daily seconds as text, retains the DEA field's 326/576 default, and sets AIGC false. An account that has the 千川星选素材 block on this page (whitelist inFrozenStarWhiteList) is blocked: its fields
are not modelled here. Not offered: 综合营销ROI, self-selected materials, 转投 / 复制. What publishing does to other objects (the page's own dialog; the result's platformEffects repeats it): the 抖音号's standard live plans are paused (resumable) and
its 小店随心推 live orders are ended (they cannot be resumed); running with --execute is the confirmation the page asks for. The request is printed in the result ("request",
digit runs masked by the write base) and as "bodyPreview" (only the account is hidden).

What is read before the write (a preview makes the same reads and writes nothing), in this order: user/info and get-whitelist (the account's facts), get-account-risk-defense
(order_create), the 抖音号 list (get-aweme-list-v2, marGoal 2), then the two reads the page makes once it has the 抖音号 (uni-creation as served 2026-11-25):
  GET ${PATHS.suggestedBudget}   awemeId, smartBidType 0, marGoal 2, externalAction 169, deepExternalAction (576 on an account with the
                       whitelist flag uni_net_roi_nobid_adv, else 326), with aavid and gfversion
  POST ${SUGGESTION_PATH}   { getSuggestedRoiGoalInputs: [ { marGoal 2, authorId <the 抖音号>, deepExternalAction 326, adId 0 },
                       { …, deepExternalAction 576, adId 0 } ] }, signed, aavid and gfversion in the query (not asked for an account with the 千川星选素材 block, which is blocked)
and with --execute the risk decision once more right before the create. Neither suggestion read changes the request; their answers decide, as the page's validators do, whether
it may be sent. The suggestions and bounds are in the result (reads.budgetSuggestion, reads.roiSuggestion), in a preview too.
For --mode nobid the budget GET instead carries smartBidType 7 and the ROI suggestion POST is skipped. After the budget passes, one read-only GET ${PATHS.suggestedEstimate}
carries marGoal 2, smartBidType 7, budget in yuan, dailyDeliverySeconds (hours × 3600), awemeId and the same DEA; its five values feed deliveryExtra. A missing or malformed estimate
stops the run before a write. The explicit --daily-hours means the page's optional get-suggested-daily-delivery-seconds auto-fill read is not needed.
BLOCKED (FAILED, nothing sent, the page's words): a goal above the 净成交ROI roi2UpperBound ("支持范围：0.01 ~ <cap>，最多两位小数"); a budget outside the platform's
budgetMin ~ budgetMax ("预算不少于<min>元，不超过<max>元，请正确输入"); a session that entered from 百应 (user/info userInfo.enterFrom or loginFrom "buyin": the page would send
another orderChannel, which this command does not model — otherwise reads.orderChannel says the channel 1 it sends was checked).
A WARNING only (the page lets the plan be published; the result's "warnings" and stderr, in a preview too): a goal above the 净成交ROI suggestion ("超过建议值<s>，可能会带来
净成交金额下降"; the page may word it with an estimated drop after one more read that this command does not make), a budget below the suggested budget ("预算偏低，…").
NOT READ: a suggestion read the platform refuses, or an answer without the entry or the bound, is not a block — the page then holds only its own range (0.01 ~ 10000,
300 ~ 999999999.99), and so does this command — but the warnings say that the bound was NOT read. An answer of another shape stops the run (SCHEMA_MISMATCH, nothing sent),
a wall stops it at exit 76 and a lost login at 77.
A 合作达人-直播 抖音号 (authTypes contains 5) gets a LOUD WARNING: the request for it is UNVERIFIED on one point — the page may also send
proceduralCreative.blockVideoMaterial: [] and blockImageMaterials: [] (a reaction whose timing the code does not settle); this command does not send them. Compare the body with
the page's own blocked request before the first real run of such an account.

Evidence: grade B — the request is what the page's code builds (create-body-live.mjs cites it and lists three assumptions; orderChannel is checked on user/info); it has not been
seen on the wire, nor has either suggestion read. Availability: previewable,
execution path verified offline against a fake platform; not really executed. The write is sent once and never retried; --transport http is refused (writes go over the page).
A create whose answer names no adId is INDETERMINATE (look at the plan table before creating again). Restore: none — see the way back above.
${PAUSE_HELP}`;

/** The plan file: strict JSON, exactly one target, known keys only, the aweme as text, no key twice (create-plan-file.mjs). */
export function readLivePlanAgreement(file) {
    return readPlanFile(file, { keys: AGREEMENT_KEYS, text: ['aweme', 'mode', 'start', 'end', 'qcpx', 'aigc', 'note'], numberOrText: ['budget', 'roi', 'dailyHours'] });
}

/**
 * The validated request of a run, from the flags or the plan file. Every problem is a usage error and nothing has been made yet.
 * @returns {{ aweme: string, budget: {yuan: string, units: string}, roi: number, schedule: object, qcpx: 'on'|'off', aigc: 'auto'|'off', note: string|null }}
 */
export function requestOf(opts) {
    let raw;
    if (opts.agreement !== undefined) {
        const clash = ['aweme', 'mode', 'budget', 'roi', 'daily-hours', 'start', 'end', 'qcpx', 'aigc'].filter((k) => opts[k] !== undefined);
        if (clash.length) throw usageError(`give --agreement or the plan flags, not both (also given: ${clash.map((k) => `--${k}`).join(', ')})`);
        raw = readLivePlanAgreement(opts.agreement);
    } else {
        raw = {
            aweme: opts.aweme, mode: opts.mode, budget: opts.budget, roi: opts.roi, dailyHours: opts['daily-hours'],
            start: opts.start, end: opts.end, qcpx: opts.qcpx, aigc: opts.aigc, note: null,
        };
    }
    try {
        const mode = raw.mode ?? 'custom';
        if (mode !== 'custom' && mode !== 'nobid') throw new CreateInputError(`--mode must be custom (控成本投放) or nobid (放量投放; got "${String(mode).slice(0, 40)}")`);
        const missing = ['aweme', 'budget', 'qcpx', ...(mode === 'custom' ? ['roi'] : ['dailyHours'])].filter((k) => raw[k] === undefined || raw[k] === '');
        if (missing.length) throw new CreateInputError(`missing: ${missing.map((k) => `--${k === 'dailyHours' ? 'daily-hours' : k}`).join(', ')}`);
        const hasRoi = raw.roi !== undefined && raw.roi !== null;
        const hasDailyHours = raw.dailyHours !== undefined && raw.dailyHours !== null;
        if (mode === 'nobid' && hasRoi) throw new CreateInputError('--roi is not accepted with --mode nobid: the page hides the ROI goal for 放量投放; leave it out');
        if (mode === 'custom' && hasDailyHours) throw new CreateInputError('--daily-hours is only accepted with --mode nobid (控成本投放 has no 每日投放时长 field)');
        if (raw.qcpx !== 'on' && raw.qcpx !== 'off') throw new CreateInputError('--qcpx must be on or off (智能优惠券: it decides whether the platform may issue coupons for this plan; the caller has to say)');
        const aigc = raw.aigc ?? 'auto';
        if (aigc !== 'auto' && aigc !== 'off') throw new CreateInputError(`--aigc must be auto or off (got "${String(aigc).slice(0, 40)}")`);
        return {
            aweme: parseIdList(raw.aweme, { name: 'aweme', max: 1 })[0],
            mode,
            budget: checkBudget(raw.budget, mode),
            roi: mode === 'custom' ? checkRoi(raw.roi) : null,
            daily: mode === 'nobid' ? parseHours(raw.dailyHours, { label: '--daily-hours' }) : null,
            schedule: checkSchedule({ start: raw.start, end: raw.end }),
            qcpx: raw.qcpx, aigc,
            note: raw.note ?? null,
        };
    } catch (err) {
        if (err instanceof CreateInputError) throw usageError(err.message);
        throw err;
    }
}

const same = (a, b) => a === b;
/** The per-field checks of the read-back: what the platform must hold for this request. A list the detail did not carry (`awemeUserIds` null: planFacts) has read nothing and matches nothing. */
export function expectationsOf(req, sent) {
    const bid = req.mode ?? 'custom';
    const list = [
        { field: 'marGoal', desired: MAR_GOAL_LIVE, matches: (r) => same(r.marGoal, MAR_GOAL_LIVE), observed: (r) => r.marGoal },
        { field: 'budget', desired: req.budget.units, matches: (r) => same(r.budget, req.budget.units), observed: (r) => r.budget },
        { field: 'budgetMode', desired: 0, matches: (r) => same(r.budgetMode, 0), observed: (r) => r.budgetMode },
        { field: 'smartBidType', desired: SMART_BID_TYPES[bid], matches: (r) => same(r.smartBidType, SMART_BID_TYPES[bid]), observed: (r) => r.smartBidType },
        ...(bid === 'nobid' ? [{ field: 'smartBidTypeName', desired: 'NO_BID', matches: (r) => same(r.smartBidTypeName, 'NO_BID'), observed: (r) => r.smartBidTypeName }] : []),
        ...(bid === 'custom' ? [{ field: 'ecpRoi2Goal', desired: req.roi, matches: (r) => same(r.ecpRoi2Goal, req.roi), observed: (r) => r.ecpRoi2Goal }] : []),
        { field: 'deepExternalAction', desired: sent.deepExternalAction ?? EXTERNAL_ACTION_PURE_PAY_ROI, matches: (r) => same(r.deepExternalAction, sent.deepExternalAction ?? EXTERNAL_ACTION_PURE_PAY_ROI), observed: (r) => r.deepExternalAction },
        ...(bid === 'nobid' ? [{ field: 'dailyDeliverySeconds', desired: req.daily.seconds, matches: (r) => same(r.dailyDeliverySeconds, req.daily.seconds), observed: (r) => r.dailyDeliverySeconds }] : []),
        { field: 'scheduleType', desired: req.schedule.scheduleType, matches: (r) => same(r.scheduleType, req.schedule.scheduleType), observed: (r) => r.scheduleType },
        { field: 'qcpxMode', desired: QCPX_MODES[req.qcpx], matches: (r) => same(r.qcpxMode, QCPX_MODES[req.qcpx]), observed: (r) => r.qcpxMode },
        { field: 'aweme', desired: req.aweme, matches: (r) => r.awemeUserIds !== null && r.awemeUserIds.length === 1 && same(r.awemeUserIds[0], req.aweme), observed: (r) => (r.awemeUserIds === null ? null : r.awemeUserIds.join(',')) },
        { field: 'enableAigcCreative', desired: sent.aigc, matches: (r) => same(r.enableAigcCreative, sent.aigc), observed: (r) => r.enableAigcCreative },
    ];
    if (req.schedule.scheduleType === SCHEDULE_TYPES.startEnd) {
        list.push(
            { field: 'startTime', desired: String(req.schedule.startDate), matches: (r) => same(r.startTime, String(req.schedule.startDate)), observed: (r) => r.startTime },
            { field: 'endTime', desired: String(req.schedule.endDate), matches: (r) => same(r.endTime, String(req.schedule.endDate)), observed: (r) => r.endTime },
        );
    }
    return list;
}

/**
 * What publishing a plan does to OTHER objects, in the page's own words (short quotes of its 确认发布 dialog for 推直播间, modules 76111 / 54580 in index~19.f642e56c.js), for the
 * result. The page asks the operator before 发布计划; running this command with --execute is that confirmation.
 */
export function platformEffects() {
    return [
        'Publishing a 推直播间 全域 plan changes the 抖音号\'s other live delivery. The page asks before 发布计划 (its dialog says "确认后该抖音号的其他直播投放状态将会发生变更，部分可手动恢复。使用当前全域投放后：" — "标准投放直播计划" will be paused and can be resumed, "小店随心推直播标准 & 全域订单" will be ended); running this command with --execute is that confirmation, and an ended 小店随心推 order cannot be resumed.',
        'This tool reads and changes only the plan it creates: the plans and orders the platform pauses or ends are not read back here.',
    ];
}

/** How well the request of this run is evidenced, in the ledger's grades. */
export function evidenceOf(bid = 'custom') {
    return {
        grade: 'B',
        basis: 'the body is what the page\'s own form engine merges from its transformers (create-body-live.mjs cites each); no create request has been captured on the wire; three things the code does not settle are assumed (the URL trace { aavid }, the browser clock on Beijing time, no extra whitelist field), and orderChannel Local is checked on user/info (a session that entered from 百应 is blocked)'
            + (bid === 'nobid' ? '; NO_BID daily seconds (text), estimate query/deliveryExtra, DEA, AIGC and the 30-yuan fallback were re-read from the current live-page chunks on 2026-12-15; the create response and real NO_BID detail remain uncaptured' : ''),
    };
}

const NOT_ASKED_NO_AWEME = 'the 抖音号 was not found: the page asks only once the 抖音号 has a userId';
const NOT_ASKED_STAR = 'the account has the 千川星选素材 block (blocked): its page asks with a third, 综合营销 input (成本优化范围 OVERALL) that this command does not model';
const NOT_ASKED_NOBID = 'not needed for 放量投放: the page hides the ROI goal and asks roi2-goal/batch-get-suggestion only for 控成本';
const NOT_ASKED_NOBID_ALLOWLIST = 'the account has no live NO_BID entry (hitLiveNobidAllowList is not true), so the target is blocked without its NO_BID suggestion reads';

/**
 * A suggestion read as the result shows it (create-reads-live.mjs): what the platform answered and the range the page holds with it, with the page's verdict on this run's value
 * (`check.verdict`: ok, warning or blocked; the words are in `blocked` and `warnings`). A read that was not made says why.
 */
export function suggestionView(read, check, whyNotAsked) {
    if (read === null) return { asked: false, why: whyNotAsked };
    const { budgetMinText, ...answered } = read;
    const { blocked, warning, unread, ...limits } = check;
    return { asked: true, ...answered, check: limits };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const req = requestOf(opts);
    const pauses = pauseRequested(opts, 'live');
    const t = await makeWriteTransport(site, opts, ctx);
    let pause = null; // --pause-after-create: made once the answer's ids have somewhere to go (below); closed in `finally`
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const startUp = {}; // the two start-up answers as read (user/info, get-whitelist): the order channel and the DEA flag are read from them, nothing is asked twice
        const facts = await readAccountFacts(t, account, startUp);
        const channel = liveOrderChannel(startUp.info);
        const gates = await readSubmitGates(t, account, { page: 'live', facts });
        const { row: awemeRow, complete: awemeListComplete } = await readAwemeRow(t, account, req.aweme, { goal: 'live' });
        const deepExternalAction = liveDeaDefault(startUp.white);
        const liveNobidAllowed = req.mode !== 'nobid' || flagOf(startUp.white, 'hitLiveNobidAllowList', '千川功能白名单 get-whitelist');
        // CUSTOM reads its budget and ROI suggestions. NO_BID reads the budget with smartBidType 7 and then the estimate that feeds
        // deliveryExtra; it never asks roi2-goal/batch-get-suggestion (the ROI field is hidden).
        let budgetRead = null;
        if (awemeRow !== null && liveNobidAllowed) {
            budgetRead = { deepExternalAction, ...await readLiveSuggestedBudget(t, account, { userId: awemeRow.userId, deepExternalAction, bid: req.mode }) };
        }
        const roiRead = req.mode === 'nobid' || awemeRow === null || facts.inFrozenStarWhiteList ? null : await readLiveRoiSuggestion(t, account, awemeRow.userId);
        const roiCheck = roiRead === null ? null : liveRoiCheck(req.roi, roiRead);
        const budgetCheck = budgetRead === null ? null : liveBudgetCheck(req.budget.units, budgetRead, req.mode);
        const estimate = req.mode === 'nobid' && awemeRow !== null && liveNobidAllowed && !budgetCheck?.blocked
            ? await readLiveSuggestedEstimate(t, account, { userId: awemeRow.userId, budgetYuan: req.budget.yuan, dailyDeliverySeconds: req.daily.seconds, deepExternalAction })
            : null;

        // The page's own rules; a rule the plan breaks blocks the target.
        const blocked = [];
        if (awemeRow === null) blocked.push(awemeListComplete ? '抖音号不在本账户绑定的抖音号里（get-aweme-list-v2 推直播间）' : '抖音号没有在读到的前几页绑定抖音号里找到（列表没有读完）');
        else {
            const why = liveAwemeIneligibleReason(awemeRow, req.mode);
            if (why) blocked.push(`抖音号校验失败：${why}`);
        }
        if (!liveNobidAllowed) blocked.push('该账户未开放直播全域放量投放（get-whitelist 的 hitLiveNobidAllowList 不是 true）：页面的放量入口不可用');
        if (facts.inFrozenStarWhiteList) blocked.push('这个账户的直播全域创建页带有「千川星选素材」区块（白名单 inFrozenStarWhiteList），它的字段本工具没有建模，不发页面不会发的请求');
        if (channel.fromBuyin.length > 0) blocked.push(buyinBlockReason(channel));
        if (roiCheck?.blocked) {
            blocked.push(`ROI目标校验失败：${roiCheck.blocked}（${roiCheck.boundFromPlatform ? '上限是平台给这个抖音号的净成交ROI roi2UpperBound，roi2-goal/batch-get-suggestion' : '页面自己的范围'}）`);
        }
        if (budgetCheck?.blocked) {
            blocked.push(`日预算校验失败：${budgetCheck.blocked}（${budgetCheck.minFromPlatform || budgetCheck.maxFromPlatform ? '范围是平台的 budgetMin / budgetMax，get-suggested-budget' : '页面自己的范围'}）`);
        }
        // What the page only warns about, what could not be read, and the point of the body that is not verified for this 抖音号: in the result and on stderr, in a preview too.
        const warnings = [
            roiCheck?.warning, roiCheck?.unread, budgetCheck?.warning, budgetCheck?.unread, cooperatorLiveWarning(awemeRow?.authTypes),
            ...(req.mode === 'nobid' ? ['the live NO_BID ad-detail-plus answer has not been captured: the fake read-back verifies smartBidTypeName and dailyDeliverySeconds, but a real detail that omits either field cannot be reported as VERIFIED_SUCCESS'] : []),
        ].filter((w) => typeof w === 'string');

        const name = liveOrderName(Date.now());
        const aigc = req.aigc === 'off' ? false : (awemeRow === null ? null : defaultAigcLive({ authTypes: awemeRow.authTypes, highestAuthType: awemeRow.highestAuthType, bid: req.mode }));
        const sent = { aigc, deepExternalAction: req.mode === 'custom' ? EXTERNAL_ACTION_PURE_PAY_ROI : deepExternalAction };
        let body = null;
        if (awemeRow !== null && (req.mode === 'custom' || estimate !== null)) {
            body = buildUniLiveBody({
                aavid: account.aavid, aweme: { userId: awemeRow.awemeUserInfo.id, nickName: awemeRow.awemeUserInfo.name }, name,
                bid: req.mode, budgetUnits: req.budget.units, roi: req.roi, estimate, dailyDeliverySeconds: req.daily?.seconds,
                deepExternalAction, schedule: req.schedule, qcpx: QCPX_MODES[req.qcpx], aigc,
                materialTypes: liveMaterialTypes({ authTypes: awemeRow.authTypes, defaultOpenMaterialType: facts.defaultOpenMaterialType }),
            }).body;
        }
        if (body === null && blocked.length === 0) throw new Error('plan-create-uni-live: no request could be built and no reason was recorded (nothing has been sent)');

        const created = { adId: null, orderId: null };
        pause = pauses ? makePauseAfterCreate({ t, site, account, ctx, execute: opts.execute, kind: 'live', created, idsOf: createdIds, planKey: PLAN_KEY, name }) : null;
        const plans = [{
            id: PLAN_KEY, current: '(not created yet)', desired: name, noChange: false,
            ...(blocked.length ? { blocked } : {}),
            previewDetail: blocked.length ? `blocked: ${blocked.join('; ')}; nothing would be sent` : `would create the plan "${name}"`,
            alsoRequested: expectationsOf(req, sent),
        }];
        const evidence = body === null ? null : evidenceOf(req.mode);
        // What the result shows of the request is made BEFORE the send: after a write went out nothing here may throw (hideAccount walks the data, it never re-reads JSON text).
        const shown = body === null ? null : hideAccount(body, account.aavid);
        // What a reader of stderr needs BEFORE the create is sent, not after the effects have happened: what the request rests on, and what publishing does to other objects (the
        // page's confirmation this run's --execute stands for).
        if (evidence) ctx.note?.(`note: evidence grade ${evidence.grade} for this request (${evidence.basis}).`);
        for (const w of warnings) ctx.note?.(`note: ${w}`);
        if (opts.execute && body !== null && blocked.length === 0) ctx.note?.(`note: ${platformEffects()[0]}`);
        if (pause !== null && body !== null && blocked.length === 0) pause.announce();
        const sendCreate = () => sendWrite(t, site, buildSignedPost(account, PATHS.create, body));
        // Without an adId there is nothing to read: no list request of the 推直播间 plan table has been captured, so no lookup by name.
        const verifyCreate = async () => (created.adId === null ? new Map() : new Map([[PLAN_KEY, await readCreatedPlan(t, account, created.adId)]]));
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'ad/create', attempts: () => writeAttempts(t),
            describeRequest: () => ({ method: 'POST', path: PATHS.create, query: accountQuery(account), body }),
            preSendCheck: async () => { await readSubmitGates(t, account, { page: 'live', facts }); return null; },
            send: pause === null ? sendCreate : pause.guardSend(sendCreate),
            parse: (data, o) => parseCreateAnswer(data, o, created),
            verify: pause === null ? verifyCreate : pause.verifyAfterPause(verifyCreate),
            readValue: (row) => row.name,
            restorable: false, maxTargets: 1,
        });
        // Only the answer can say this, so only now: a create whose answer named an orderId but no plan the run could identify has no adId to print a way back for.
        if (created.adId === null && (created.orderId !== null || created.orderIdUnreadable === true)) {
            ctx.note?.('note: the answer named an orderId but no plan id the run could read, so there is no way back to print: find the plan in the 推直播间 plan table before pausing or deleting it (this command cannot look it up by name).');
        }
        const paused = pause === null ? null : await pause.finish(outcome);
        const finished = finishWrite({
            site, command: 'plan-create-uni-live', execute: opts.execute, run: paused === null ? outcome : paused.run, ctx,
            extra: {
                plan: {
                    name, aweme: req.aweme, bid: req.mode, budgetYuan: req.budget.yuan, budgetUnits: req.budget.units, roi: req.roi,
                    ...(req.mode === 'nobid' ? { smartBidTypeName: 'NO_BID', dailyHours: req.daily.text, dailyDeliverySeconds: req.daily.seconds } : {}),
                    schedule: req.schedule, qcpx: req.qcpx, aigc: { requested: req.aigc, sent: aigc }, note: req.note,
                },
                created: created.adId === null && created.orderId === null && created.orderIdUnreadable !== true ? null
                    : { adId: created.adId, orderId: created.orderId, ...(created.orderIdUnreadable === true ? { orderIdUnreadable: true } : {}) },
                reads: {
                    accountFacts: facts, submitGates: gates, awemeFound: awemeRow !== null, ...(awemeRow === null ? { awemeListComplete } : {}),
                    orderChannel: { sent: channel.sent, pageSends: channel.pageSends, checked: true, fromBuyin: channel.fromBuyin },
                    budgetSuggestion: suggestionView(budgetRead, budgetCheck, awemeRow === null ? NOT_ASKED_NO_AWEME : (!liveNobidAllowed ? NOT_ASKED_NOBID_ALLOWLIST : null)),
                    roiSuggestion: suggestionView(roiRead, roiCheck, req.mode === 'nobid' ? NOT_ASKED_NOBID : (awemeRow === null ? NOT_ASKED_NO_AWEME : NOT_ASKED_STAR)),
                    ...(req.mode === 'nobid' ? { nobid: { allowListed: liveNobidAllowed, estimate } } : {}),
                },
                warnings, evidence, bodyPreview: shown, blocked, platformEffects: platformEffects(),
                wayBack: created.adId === null ? null : {
                    pause: `qianchuan plan-switch --id ${created.adId} --to off`,
                    delete: null,
                    note: 'plan-delete supports product plans only; pause this live plan or manage it in the page',
                },
                ...(paused === null ? {} : paused.extra),
            },
        });
        // The new NO_BID surface uses the requested PREVIEW spelling. Keep the legacy CUSTOM result byte-for-byte compatible
        // (PREVIEW_ONLY), and keep the summary in step when the new alias is used.
        if (req.mode === 'nobid' && !finished.result.executed && finished.result.overall === 'PREVIEW_ONLY') {
            finished.result.overall = 'PREVIEW';
            finished.result.summary = { ...finished.result.summary, overall: 'PREVIEW' };
        }
        return finished;
    } finally {
        pause?.close();
        t.close();
    }
}
