// `qianchuan plan-downgrade-uni`: switch ONE 商品乘方 plan back to the 全域 table, IN PLACE (QC-08) — the plan detail's "切换为全域投放". The reverse of `plan-upgrade-overall`: the plan keeps its id, name, budget,
// switch and schedule; the platform sets its scene back (AdlabScene 0) and empties its cost scope. The goal is the 净成交 ROI goal the operator TYPES: the page empties the goal when it opens the dialog.
//
// AVAILABILITY (2026-10-10; the four levels, kept apart): (1) registered and previewable — yes; (2) execution path verified OFFLINE against a fake platform that answers only in the shapes the page's code reads;
// (3) real execution authorized — yes, for that run only (the written agreement of 2026-10-10: the way back of a plan this tool itself had upgraded; a new real run needs a new one); (4) really executed — YES, once,
// VERIFIED_SUCCESS (docs/VALIDATION.md section 44, on an account whose 乘方 table is the React page): `--roi 2.5 --from overall` on the 乘方 test plan that plan-upgrade-overall had made from a tool-made, paused, future-dated
// 全域 · 控成本 test plan; the read-back showed adlabScene 0, EMPTY overallRoiCostItems, the goal as sent, and name, budget, bid type, schedule and the (off) switch unchanged; the plan was in the four 全域 views again and could
// be upgraded again. The multi-抖音号 rule was decidable from the FIRST read (ad-detail-plus: one creative, one account), so the edit form's detail was not needed. The request is grade B (the page's code builds it; there
// is no native-UI request capture of it; seenOnTheWire stays false, which means exactly that). NOT seen: what the platform does to 千川星选素材 and 智能运费险 / 智能分期免息 (the page says they are deleted / switched off) and
// to other plans, a plan that is ON, a plan with several 抖音号 (blocked here), a 全店托管 plan, anything beyond one account and one run.
//
// THE REQUEST (page code, bundle store qianchuan, read 2026-10-09; plan-convert-common.mjs has the full account):
//   POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi?aavid&gfversion
//   { UpdateRoi2Infos: [{ ID: "<planId>", value: <the goal>, AdlabScene: 0, DeepExternalAction: 576, OverallROICostItems: [] }] }
// The page has this dialog twice. THIS account's 乘方 plans are shown in the React detail page (pmc_overall_list_v2 is true on this account, and it is one of the seven tests that redirect /uni-prom/detail of a 乘方 plan
// to /overall-prom/detail — the A/B variable qianchuan-chengfang-education-survey on version 1 and the six whitelist flags, the same seven as the list's redirect: uni-pmc index~21.106ecf94.js @36650 / @35563): qc-pmc 601.72eee48d6d.js, the button "切换为全域投放" @83300 region (shown when `autoManageCmd.adlabScene === 1` and not a 乘方 全店托管 plan with several 抖音号), the
// request `ax(id, goal)` @50560 (body @50653: `ID: String(e), value: a`; the caller passes `Number(v)`); success needs `results[0].flag === true`, else Error(errorMessage || "切换失败，请稍后再试"). The Vue detail
// (AdDetailTabs~5.20b825ea.js `ey` @17887 → `UM`, the modal PMC index~25 module 455493, its call `W6m` @11179, keys @11398) sends the same body; failure toast 升级失败, 请稍后再试.
// The goal: the dialog empties `ecpRoi2Goal` when it opens (@13146) and the button is disabled until one is typed (请填写ROI目标): so `--roi` is REQUIRED here and has no default.
//
// THE PAGE'S PRECONDITIONS, mirrored as blocks with reasons: the plan is a 乘方 plan (`autoManageCmd.adlabScene === 1`; a plan that is a 全域 plan already is NO_CHANGE_NEEDED, one whose detail places it
// nowhere is blocked); not a 乘方 全店托管 plan with several 抖音号 (the React header returns `show: false` for it, `ah` @72375: `_g8` = scene 1 and `uniPromShopId` and `isMultiAwemeUid`, index~144.5409ecb1.js
// @15914); `operation.editOperation.editable` — read as the page reads it, `!get(…editable)`, so a detail that does not STATE it blocks too — and no AnchorForbid limit (`as` @71800); and not "more than one 抖音号": "计划中有多个抖音号在投，无法切换到全域投放", the set of the `awemeUid`s of
// `createMultiProductsCreative` (`ah` @72375; Vue `ed`, `kJ` of index~161.faf99eb4.js @20765). The plan detail the tool reads (ad-detail-plus) is the header's own source. The one captured 全域 plan has no
// `awemeUid` on its creatives, but a 乘方 plan's DO (2026-10-10, docs/VALIDATION.md section 44: one creative, one account, decidable from the first read, so the second read was not made); when the creatives do not all
// name their account, the edit form's detail (GET adDetail, which a live 乘方 plan's carried `awemeUid` on 2026-10-09) is read and the rule applied to it; when that cannot tell either, the plan is BLOCKED ("cannot tell").
// The accounts are never printed. The platform's lock on the ROI goal is NOT one of the reverse button's conditions, so it is not a block here.
//
// WHAT THE PAGE SAYS about the way back (its dialog, in the result's platformEffects): "切换回全域后乘方数据积累将同步继承，投放方式、调控任务保持不变，切换后计划开启状态不变" (index~25 @7159);
// "切换为全域投放后千川星选素材将删除", with "，智能运费险和智能分期免息同步关闭" when those are on (index~156.2e0ed918.js module 332863 @40876; React 601 @58829); and before the post the page asks the operator for a
// reason (a survey, "您要切换回全域投放的原因是?"), which this tool does not (running with --execute is the operator's decision). What the platform does to the plans a 乘方 start paused is not known.
//
// THE VERDICT is the answer AND the read-back, as for the upgrade (plan-upgrade-overall.mjs): VERIFIED_SUCCESS needs results[0].flag true AND a patient read-back that shows adlabScene 0, EMPTY overallRoiCostItems, the
// goal as sent, and name / budget / budget mode / bid type / switch / schedule unchanged. A plan that reads ON afterwards although it was OFF is CHANGED_WITH_SIDE_EFFECT with a note; no second write is sent on its
// own (the reasons of plan-upgrade-overall.mjs apply). Seen on 2026-10-10 (docs/VALIDATION.md section 44): the answer (one result row, flag true) and the read-back above. Not seen: the 全店托管 and 推直播间 flows (blocked / not
// read), the type of `value` the editor emits (this command sends a number, and the platform took it), what the platform does to the plans a 乘方 start paused, the HTTP form.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { ID_HINT, OUTCOMES_HELP, ROI_PATH, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import {
    downgradeBody, editLockReasons, parseConvertAnswer, readAdDetailSpread, readConvertState, sceneText,
} from './plan-convert-common.mjs';
import { canonicalDecimal, parseRoi } from './plan-roi.mjs';
import { MAR_GOAL_PRODUCT, isUniPlan, unplacedReason } from './plan-state.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

// What the switch back must leave alone (a change is CHANGED_WITH_SIDE_EFFECT) and what it is expected to move: as for the upgrade.
const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'adOptType', 'scheduleType', 'startSeconds', 'endSeconds'];
const EXPECT_FIELDS = ['deepExternalAction', 'adDeliveryType', 'adDeliveryName', 'modifyTime'];

export const options = {
    id: { type: 'string' }, roi: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/**
 * The availability paragraph of this command's help (plan-edit-common.mjs editAvailability says "never executed", which stopped being true on 2026-10-10): the four levels kept apart, what the one real run
 * covered and what it did not (docs/VALIDATION.md section 44; see AVAILABILITY in the header).
 */
const DOWNGRADE_AVAILABILITY = `Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's code shows.
Really executed once on 2026-10-10 (docs/VALIDATION.md section 44; an authorized run on a 乘方 test plan that plan-upgrade-overall had made from a tool-made, paused, future-dated 全域 · 控成本 test plan, on an account
whose 乘方 table is the React page): --roi 2.5 --from overall ended VERIFIED_SUCCESS — the read-back showed adlabScene 0, empty overallRoiCostItems, the goal as sent, and name, budget, bid type, schedule and the on/off
switch (off) unchanged; the plan was in the four 全域 views again and could be upgraded again. The multi-抖音号 rule was decided by the FIRST read (ad-detail-plus: one creative, one account), so the edit form's detail was
not read.
Not run for real or not seen: the switch back of a plan that is ON, of a plan with several 抖音号 (blocked by this command), of a 全店托管 plan; what the platform does to 千川星选素材, 智能运费险 and 智能分期免息 (the page
says they are deleted / switched off) and to other plans; more than one account. That approval covered that run only: a new real run needs a new written agreement.
Request-source evidence: the request is grade B (the plan detail's 切换为全域投放 dialog builds exactly this request: qc-pmc 601.72eee48d6d.js \`ax\` @50560, Vue uni-pmc index~25 module 455493 \`et\`; there is no
native-UI request capture of it); seenOnTheWire refers to a native-UI request capture, not to this command's real execution.
`;

export const help = `dy qianchuan plan-downgrade-uni — switch ONE 商品乘方 plan back to the 全域 table, in place (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run, as the page's dialog switches one) — the "id" of a row of qianchuan uni-campaigns --scene overall (see Scope below)
  --roi <n>            the 净成交 ROI goal the plan should have after the switch back (REQUIRED: the page empties the goal when it opens the dialog and makes the operator type one, so there is no
                       default): plain digits with at most two decimals, at least 0.01 and below 10000 (2.6, 3 or 3.25)
  --from overall       (optional) the scene the plan is approved to be in NOW: a plan that no longer reads it is not written
  --agreement <file>   the written agreement as a JSON file: { "targets": [ { "id": "…", "to": "uni", "from": "overall", "note": "…" } ] } — one target, "to" must be "uni", "from" (optional) must be
                       "overall"; use it instead of --id/--from (--roi is still required)
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 切换为全域投放 — the button of the 乘方 plan's detail page (the React detail page when any of the seven tests of the page's redirect is true (the A/B variable qianchuan-chengfang-education-survey on version 1, or one of pmc_overall_list_v2, isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI, create_ad_migrate_product, create_ad_migrate_live), the Vue one otherwise). The plan keeps its id;
the platform sets its scene back to 全域 (adlabScene 0), empties its cost scope and takes the goal you typed. Reads (GETs): the plan (the request qianchuan campaign-detail sends) and, only when its creatives do
not all name their 抖音号 and nothing else blocks it, the edit form's detail (GET adDetail) for the rule below. One request per run: POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi
{ UpdateRoi2Infos: [{ ID, value, AdlabScene: 0, DeepExternalAction: 576, OverallROICostItems: [] }] } — ID is the plan's id as text, value the goal as a number, the cost items empty, as the page's dialog sends
them. The preview shows the exact body. The on/off switch is left as it is (the page says "切换后计划开启状态不变"); the read-back checks it.
A plan that is a 全域 plan already is NO_CHANGE_NEEDED. Blocked (FAILED, nothing sent; the platform's words are masked like the rest): a deleted plan; a plan that is not a 推商品 plan (marGoal 1: the live flow
was not read); a plan whose detail places it nowhere (no adlabScene, a number other than 0 and 1, or one that is not a whole number); a 乘方 全店托管 plan that carries several 抖音号 (the page shows no button
for it); the platform's own lock on editing (operation.editOperation.editable false or not stated (the page disables the button unless it reads true)) or an AnchorForbid limit — the two things the button is disabled by; and a plan that carries MORE THAN ONE 抖音号: the page
disables the button with "计划中有多个抖音号在投，无法切换到全域投放", and decides it from the set of the awemeUids of the plan's createMultiProductsCreative. The plan detail is the page header's own source: a 乘方 plan's creatives name their
account in it (seen on 2026-10-10, docs/VALIDATION.md section 44: the first read decided, one creative, one account), the one captured 全域 plan's do not; when the creatives do not all name their account, the edit form's detail
(GET adDetail), which a 乘方 plan's has been seen to carry them in, is read and the same rule applied to it;
a plan whose creatives cannot be told apart by either read is BLOCKED ("cannot tell how many 抖音号 the plan carries"). The result's awemeCheck says which read decided and the count — never an account. The
platform's lock on the ROI goal is not one of the button's conditions, so it does not block. An error or a wall in the second read stops the run before any write.
Verdict: VERIFIED_SUCCESS needs the answer's results[0].flag === true AND a read-back that shows adlabScene 0, EMPTY overallRoiCostItems, the goal as sent, a plan that does not read as deleted, and name, budget,
budget mode, bid type, the on/off switch and the schedule UNCHANGED (listed in the detail of the outcome); the goal type, the delivery state and modifyTime are expected to move. The detail may lag: a read-back that
still shows the plan as it was is read again after 2.5 s, 4 s and 6 s (reads only; the write is never repeated; a write the platform refused with an error status is not waited for; an answer that names the plan
with flag false is read back with the same patience). An answer without a results list, with other than one row, or naming
another plan is an anomaly: at best OBSERVED_DESIRED_STATE. A plan that reads ON afterwards although it was OFF is CHANGED_WITH_SIDE_EFFECT (exit 1) and a note names the command that pauses it; this command
sends no second write on its own. The write is sent once and never retried.
What the page says about the way back (its dialog, in the result's platformEffects): "切换回全域后乘方数据积累将同步继承，投放方式、调控任务保持不变，切换后计划开启状态不变"; "切换为全域投放后千川星选素材将删除"
(and 智能运费险 / 智能分期免息 are switched off with it when they are on); before it posts, the page asks the operator for a reason first (a survey) — running with --execute is the operator's decision. What
the platform does to other plans is not known. Way back: qianchuan plan-upgrade-overall --id <id> --from uni (the items come from the platform's upgrade info). The result has no restore list (restorable: false).
${SCOPE_HELP}${DOWNGRADE_AVAILABILITY}${OUTCOMES_HELP}`;

/** The targets of this run: [{ id, from, roi }] from the flags or the agreement (ONE plan); every problem is a usage error (nothing is made yet). `roi` is parseRoi's answer: REQUIRED. */
export function targetsOf(opts) {
    if (opts.roi === undefined) {
        throw usageError('--roi is required: the page empties the goal when it opens the reverse dialog and makes the operator type a 净成交 ROI goal; there is no default', 'Give the goal the plan should have after the switch back, e.g. --roi 2.6.');
    }
    const roi = parseRoi(opts.roi, { label: '--roi' });
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--from, not both');
        return readAgreement(opts.agreement, { max: 1 }).map((t) => {
            if (t.to !== 'uni') throw usageError(`agreement target ${t.id}: "to" must be "uni" (this command switches a plan back to the 全域 table; the way there is qianchuan plan-upgrade-overall)`);
            if (t.from !== null && t.from !== 'overall') throw usageError(`agreement target ${t.id}: "from" must be "overall" (the scene the plan is approved to be in now)`);
            return { id: t.id, from: t.from, roi };
        });
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.from !== undefined && opts.from !== 'overall') throw usageError(`--from must be overall: the scene the plan is approved to be in now (got ${JSON.stringify(String(opts.from).slice(0, 40))})`);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    return [{ id, from: opts.from ?? null, roi }];
}

/**
 * Why the plan cannot be switched back, from the plan detail alone (empty: nothing in the way yet), in the order the page checks them. The page-code places are qc-pmc 601.72eee48d6d.js (the React
 * detail header: `av` the scene, `ah` the accounts, `as` the edit lock) and AdDetailTabs~5.20b825ea.js (the Vue one: `ec`, `ed`, `er`). `spread` is what the accounts of the creatives say, and from which read.
 */
export function downgradeBlockReasons(state) {
    const reasons = [];
    if (state.deleted) reasons.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan cannot be switched back`);
    if (state.marGoal !== MAR_GOAL_PRODUCT) {
        reasons.push(`the plan is ${state.marGoal === 2 ? 'a 推直播间 plan' : 'a plan of another kind'} (marGoal ${state.marGoal}): the reverse dialog was read for 推商品 plans (MarGoal ${MAR_GOAL_PRODUCT}) only — the live flow `
            + 'and its confirm texts were not, so this tool sends nothing for it');
    }
    if (typeof state.sceneProblem === 'string') {
        reasons.push(`the plan's scene cannot be read (${state.sceneProblem}): this tool cannot tell whether it is a 乘方 plan, so it sends nothing for it`);
    }
    const unplaced = unplacedReason(state);
    if (unplaced !== null) {
        reasons.push(`the plan cannot be placed in the 乘方 table (${unplaced}): the page shows 切换为全域投放 only for a plan whose detail carries autoManageCmd.adlabScene 1 (qc-pmc 601.72eee48d6d.js \`av\` @71800, `
            + 'AdDetailTabs~5.20b825ea.js `ec`), so this tool cannot tell that the page offers it for this plan and sends nothing for it');
    }
    if (state.shopPlan && state.multiFlag) {
        reasons.push('the plan is a 乘方 全店托管 plan with several 抖音号 (uniPromShopId set and isMultiAwemeUid true): the page shows no 切换为全域投放 button for it (qc-pmc 601.72eee48d6d.js `ah` @72375 returns show: false; index~144.5409ecb1.js `_g8` @15914)');
    }
    reasons.push(...editLockReasons(state, '切换为全域投放', 'qc-pmc 601.72eee48d6d.js `as` @71800; Vue AdDetailTabs~5.20b825ea.js `er`'));
    return reasons;
}

/** Why the accounts of the creatives stop the switch back (empty: one account, the page allows it). `spread` is awemeSpreadOf's, `from` names the read it came from. */
export function awemeReasons(spread, from) {
    if (!spread.decidable) {
        return [`cannot tell how many 抖音号 the plan carries: neither the plan detail (ad-detail-plus) nor the edit form's detail (adDetail) names the account of every creative (${spread.elements} creative${spread.elements === 1 ? '' : 's'} read from ${from}), `
            + 'and the page disables the button for a plan with more than one — so this tool sends nothing for it'];
    }
    if (spread.count > 1) {
        return [`the plan carries ${spread.count} 抖音号 in its creatives (read from ${from}): 计划中有多个抖音号在投，无法切换到全域投放 — the page disables the button for it (qc-pmc 601.72eee48d6d.js \`ah\` @72375; Vue AdDetailTabs~5 \`ed\`)`];
    }
    return [];
}

/** What the page says about the way back (its dialog), in substance, and what this tool cannot read. */
export function platformEffects() {
    return [
        'The page\'s own words in the reverse dialog (uni-pmc index~25 module 455493 @7159): "切换回全域后乘方数据积累将同步继承，投放方式、调控任务保持不变，切换后计划开启状态不变" — the 乘方 data carries over, the bid mode and the 调控任务 stay, the switch is left as it is.',
        'It also warns "切换为全域投放后千川星选素材将删除" (index~156.2e0ed918.js module 332863 @40876; React 601 @58829): 千川星选素材 are deleted with the switch back, and 智能运费险 / 智能分期免息 are switched off with it when they are on (…同步关闭).',
        'Before it posts, the page asks the operator for a reason first ("您要切换回全域投放的原因是?", a survey; qc-pmc 601 @64800 region): running this command with --execute is the operator\'s decision, and this tool asks nobody.',
        'What the platform does to other plans (the ones a 乘方 start paused) when a 乘方 plan becomes a 全域 plan is not known: the page says nothing about it. This tool reads and changes only the plan you name.',
    ];
}

const goalOfRow = (row) => canonicalDecimal(row.ecpRoi2Goal);

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account first.
    checkAccountOption(opts);
    const [target] = targetsOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const state = await readConvertState(t, account, target.id);
        // "Already a 全域 plan" is the requested state, unless the plan is deleted (a deleted plan is FAILED whatever it reads).
        const noChange = isUniPlan(state) && !state.deleted;
        const early = noChange ? [] : downgradeBlockReasons(state);
        // The accounts of the creatives (the page's rule): from the plan detail when every creative names its account, else from the edit form's detail — read only when nothing else blocks the plan.
        let awemeCheck = { read: 'not read', why: noChange ? 'the plan is a 全域 plan already' : 'the plan is blocked' };
        let awemeBlocks = [];
        const shopMulti = state.shopPlan && state.multiFlag;
        if (!noChange && !shopMulti) {
            awemeCheck = { read: 'ad-detail-plus', ...state.awemeSpread };
            if (state.awemeSpread.decidable) {
                awemeBlocks = awemeReasons(state.awemeSpread, 'ad-detail-plus');
            } else if (early.length === 0) {
                const spread = await readAdDetailSpread(t, account, state.id);
                awemeCheck = { read: 'adDetail', ...spread };
                awemeBlocks = awemeReasons(spread, 'the edit form\'s detail, adDetail');
            }
        }
        const blocked = noChange ? [] : [...early, ...awemeBlocks];
        const actionable = !noChange && blocked.length === 0;
        const goal = target.roi;
        const plan = {
            id: state.id, current: sceneText(state), desired: 'uni', noChange,
            ...(blocked.length ? { blocked } : {}),
            ...(actionable ? {
                previewDetail: `a run sends ONE update_uni_promotion_roi request that switches this plan back to the 全域 table (AdlabScene 0, 净成交 ROI goal ${goal.text}, no cost items); it leaves the switch as it is`,
                alsoRequested: [
                    { field: 'ecpRoi2Goal', desired: goal.text, matches: (row) => goalOfRow(row) === goal.text, observed: (row) => goalOfRow(row) },
                    // the delivery state may move (an expected field), but a converted plan that reads as DELETED is not what the switch back means: not VERIFIED
                    { field: 'adDeliveryType', desired: 'a plan that is not deleted', matches: (row) => row.deleted !== true, observed: (row) => (row.deleted ? `deleted (${row.adDeliveryType})` : 'not deleted') },
                    {
                        field: 'overallRoiCostItems', desired: 'none',
                        matches: (row) => Array.isArray(row.overallRoiCostItems) && row.overallRoiCostItems.length === 0,
                        observed: (row) => (Array.isArray(row.overallRoiCostItems) && row.overallRoiCostItems.length > 0 ? row.overallRoiCostItems.join(',') : Array.isArray(row.overallRoiCostItems) ? 'none' : 'no list'),
                    },
                ],
            } : {}),
            approvedCurrent: target.from === null ? undefined : target.from,
            conflictCheck: async () => sceneText(await readConvertState(t, account, target.id)),
            watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, state[f]])),
        };
        let describedIds = [];
        const request = (accepted) => {
            describedIds = accepted.map((p) => p.id);
            return planWriteParts(account, ROI_PATH, downgradeBody({ id: accepted[0].id, value: goal.number }));
        };
        let answered = null;
        const { flag: refusal, send } = watchRefusal(async (accepted) => {
            const sent = await sendWrite(t, site, buildPlanWrite(request(accepted)));
            answered = sent.data;
            return sent;
        });
        let lastRow = null;
        let readBackReads = 0;
        const readBackOnce = async (asked) => new Map(await Promise.all(asked.map(async (p) => {
            lastRow = await readConvertState(t, account, p.id);
            return [p.id, lastRow];
        })));
        // Still the scene from before the write (and not the requested one): the detail may lag, so it is read again after a wait. READS ONLY.
        const stillBefore = (p, observed) => observed !== undefined && sceneText(observed) === p.current && sceneText(observed) !== p.desired;
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'adId', endpointName: 'update_uni_promotion_roi',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseConvertAnswer,
            verify: patientVerify(readBackOnce, stillBefore, { pause: ctx.sleep, refused: () => refusal.refused, onReads: (n) => { readBackReads = n; } }),
            readValue: (row) => sceneText(row),
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: false, maxTargets: 1,
        });
        if (lastRow !== null && state.switch === 'off' && lastRow.switch === 'on') {
            outcome.notes = [...(outcome.notes ?? []), `plan ${state.id} reads ON after the switch back although it was OFF: pause it at once: qianchuan plan-switch --id ${state.id} --to off --from on (this command sends no second write on its own)`];
        }
        const answer = answered === null ? null : {
            isAsync: typeof answered.isAsync === 'boolean' ? answered.isAsync : null,
            taskId: (typeof answered.taskId === 'string' && /^\d+$/.test(answered.taskId)) || Number.isSafeInteger(answered.taskId) ? String(answered.taskId) : null,
            results: Array.isArray(answered.results) ? answered.results.length : null,
        };
        return finishWrite({
            site, command: 'plan-downgrade-uni', execute: opts.execute, run: outcome, ctx,
            extra: {
                to: 'uni',
                evidence: describedIds.length ? {
                    grade: 'B', seenOnTheWire: false,
                    basis: 'the plan detail\'s 切换为全域投放 (qc-pmc 601.72eee48d6d.js `ax` @50560; Vue: uni-pmc index~25 module 455493 `et`) builds exactly this request; there is no native UI request capture of it (grade B: the page code is the provenance '
                        + 'of the body), and the platform accepted and applied it once on 2026-10-10 (docs/VALIDATION.md section 44: a tool-upgraded 乘方 test plan, VERIFIED_SUCCESS; the plan read as 全域 again and its switch stayed off); '
                        + 'not seen: what the platform does to 千川星选素材 and to other plans, a plan that is ON, a plan with several 抖音号, a 全店托管 plan',
                } : null,
                requested: describedIds.map((id) => ({ id, scene: 'uni', adlabScene: 0, roi: goal.text, value: goal.number, deepExternalAction: 576, overallRoiCostItems: [] })),
                awemeCheck,
                platformEffects: platformEffects(),
                wayBack: `qianchuan plan-upgrade-overall --id ${state.id} --from uni [--roi <goal>] — the items come from the platform's upgrade info, not from this plan's earlier list`,
                ...(answer ? { answer } : {}),
                ...(lastRow === null ? {} : {
                    readBack: {
                        ...(readBackReads > 1 ? { reads: readBackReads } : {}),
                        scene: lastRow.scene, adlabScene: lastRow.adlabScene, roi: goalOfRow(lastRow), overallRoiCostItems: lastRow.overallRoiCostItems, switchBefore: state.switch, switchAfter: lastRow.switch,
                    },
                }),
                state: [{
                    id: state.id, scene: state.scene, adlabScene: state.adlabScene, switch: state.switch, delivery: state.adDeliveryName, smartBidType: state.smartBidType, marGoal: state.marGoal, kind: state.kind,
                    deleted: state.deleted, roi: goalOfRow(state), costItems: state.overallRoiCostItems, editable: state.flags.edit.allowed,
                }],
            },
        });
    } finally {
        t.close();
    }
}
