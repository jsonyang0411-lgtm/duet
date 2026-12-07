// `qianchuan plan-create-overall-product`: create a 商品乘方 · 商品自选 · 控成本 plan (adlabScene 1, QC-08) — the multi-抖音号 creation form /uni-creation/overall-product-multi, its 发布计划 button.
//
// CURRENT VERIFICATION (2026-10-10): registered by the integrator (not by this file); offline regression — a fake 千川 platform behind the real page transport and the real dispatcher — plus TWO real runs
// of 2026-10-10 (docs/VALIDATION.md sections 49 and 51, page transport), both on the same shape: one pair (the approved test product and 抖音号), 控成本, a start ten days ahead, 智能优惠券 off, --aigc off,
// --pause-after-create. FIRST RUN (section 49, 07:43-07:47, main da27c70): the platform ACCEPTED the body (the answer's data held adId and orderId: plan 1878617689090128); the pause was handed to the transport 4 ms after the create's answer and was VERIFIED_SUCCESS
// (answered at +338 ms, the plan read OFF at +1560 ms); the read-back matched in every field (scene 乘方, adlabScene 1, the multi-抖音号 marker, cost items [3, 4], the pair named in its creative entry, listed in
// the 乘方 table and in none of the 全域 views) and no other plan was taken or changed; the create's own verdict was ACCEPTED_UNVERIFIED, for the lagging total of the 乘方 listing alone (73 rows against a total of 72; create-listings-overall.mjs
// LISTING_LAG_WAITS_MS answers that). SECOND RUN (section 51, 15:38-15:42, main 80feaf4, plan 1878647548477636), the first run of the patient read: the platform accepted the body again; the pause was handed to the transport 3 ms after the create's answer and was VERIFIED_SUCCESS
// (answered at +467 ms, the plan read OFF at +1699 ms); the read-back matched in every field again; the 乘方 商品自选 listing read 73 rows against a total of 72 in rounds 1-6 and 73 against 73 in round 7 (7 reads, 57.5 s of waiting), then the closing read of the other five
// listings, all complete; no other plan was missing, unconfirmed, changed or added (98 plans before the send, 99 after); the long-wait note was said once; the create's own verdict was VERIFIED_SUCCESS.
// The body is the page code's, grade B: no native capture of the page's own request, accepted by the platform twice, 2026-10-10. NOT run for real: whether the plan is ON at the instant it is created (the pause landed before any read, both times),
// more than two pairs, --aigc on / auto / omit, --agreement, a start of today, a create without --pause-after-create, a lag longer than the waits (the ACCEPTED_UNVERIFIED end of the patient read), a read that fails after a real create, a closing read that finds a change,
// a plan in two tables of one snapshot, an account whose 乘方 table is the Vue page, the variable-only path of the table decision, plan-switch as a command on a 乘方 plan and a start (--to on). Every further real run needs a written agreement.
//
// WHY IT EXISTS. The operator's account holds 全域 plans (adlabScene 0, which this tool creates and adjusts) and 商品乘方 plans (adlabScene 1, which it lists, upgrades a 全域 plan into, and adjusts: budget, ROI
// goal, name, switch, delete — docs/VALIDATION.md section 44). It could not CREATE a 乘方 plan. On this account the page's own 新建 button of the 乘方 table opens the MULTI-抖音号 form (the whitelist
// flag inMultiAwemeWhiteList is true; the router guard also sends /uni-creation/overall-product?type=create there): one plan can hold several (product, 抖音号) pairs. This command builds that form's body
// (create-body-overall.mjs, one fragment per page transformer, merged in the page's order) for one pair or several, after the reads the page makes (create-reads-overall.mjs) and the guards below.
//
// WHAT IT DOES, in order. Every argument is checked before a transport exists (a usage error: nothing made, nothing read, nothing sent). Then: (1) user/info and get-whitelist — the account's A/B parameters and
// flags, from which the route to this form (routeProblems), every conditional key of the body and the ROI suggestion's graph flag are decided; (2) get-product-detail for the products (userId left out, as the
// multi page does); (3) for each pair, the multi form's 抖音号 list (get-aweme-list-v2 with action 11 and the productId: the row of the pair; the page's own mark that the pair cannot be picked); (4) the
// product's check-product-delivery-type; (5) the picker pre-check (create-picker-overall.mjs: ONE list-products GET per pair — a pair that ANY plan holds is REFUSED); (6) the ROI suggestion (two POSTs, the baseline and then, with
// the account's graph flag, the inputs that carry the goal, else the baseline again; the cap is the SECOND answer's roi2UpperBound); (7) the page's submit gates (the shop limit, the order_create risk decision — 76 on a rejection) and its name checks
// (isOrderNameExist, check-text). A page rule or a guard that the plan breaks BLOCKS the target (FAILED, nothing sent, the reasons printed); the tool adds no business threshold of its own.
// With --execute it then asks the gates, the ROI suggestion and the picker AGAIN immediately before the send, reads the account's SIX plan listings (create-listings-overall.mjs: the 商品乘方 table's two views, the
// 全域 table's four) as the last read before it, sends ONE create request, and reads the plan back (create-readback-overall.mjs): the plan itself AND the six listings again — PATIENTLY, the totals too: a
// listing whose rows and total disagree is read again, alone, after the waits of LISTING_LAG_WAITS_MS (create-listings-overall.mjs), until it is complete or the waits are used up, and when that took more than
// one round ONE CLOSING READ follows at once that reads again every listing the final round did not read (so no read the comparison rests on is older than the final round) — compared plan by plan with
// the ones read before the send: a plan that was listed then and is gone, changed or moved now is a finding of its own (otherPlans), never a VERIFIED. The loud line for it ([OTHER_PLANS_CHANGED]) is said
// when that read has ended or failed, not round by round, and a run stopped before that holds the baseline only in its process (the long-wait note says how many plans it held).
//
// THE REQUEST: POST /ad/api/creation/v1/ad/create, query aavid + gfversion, body = the multi form's merge, signed as the page signs a POST (create-signing.mjs). A new plan is created ON — the form has no
// status key and no paused option (inferred from the absence; never observed for a 乘方 plan): with a start in the future it waits for its start, with a start of today (or none) it delivers and spends.
// --pause-after-create sends the pause as a second write right after the create's answer, before any read-back (pause-after-create.mjs, kind overall); it is the same request qianchuan plan-switch --to off
// sends for one plan, which is the 乘方 table's own row switch.
//
// WHAT PUBLISHING DOES TO OTHER PLANS (the page's own 确认发布 dialog for this form, CRE index~19.f642e56c.js @29290-36007): "受互斥影响的放量投放-全域投放计划、控成本投放-全域投放计划将被删除（如有）", the
// 小店随心推 orders end and cannot be resumed. What the platform deletes is decided on its side and was never read. The multi form's own 抖音号 row does NOT refuse a pair a 全域 plan holds (the live read
// of 2026-10-09), so THE TOOL REFUSES IT: no pair that any 全域 or 乘方 plan holds, no product in the 全店托管 plan, no row that cannot show a hold (create-picker-overall.mjs). The page's own alternative for a
// pair a 全域 · 控成本 plan holds is the in-place upgrade (qianchuan plan-upgrade-overall), which the refusal names. The refusal is a guard on the PAIR (the picker's flags are per product and 抖音号, and
// a plan the picker does not show — or an exclusion rule the page's dialog names without saying — passes it); the six-listing comparison is the NET under it: it cannot prevent a deletion, it makes sure none
// goes unnoticed.
//
// THE WAY BACK: a create cannot be undone by writing the other way (restorable: false). The plan can be PAUSED with qianchuan plan-switch --id <adId> --to off and DELETED with qianchuan plan-delete --id <adId>
// --from "<its name>" (the name is the guard; a delete cannot be undone); the result prints both for the plan it made.
//
// NOT IN THIS COMMAND: 放量 (there is no 放量 乘方 plan; the form's bid type is hard-coded 控成本 0), the single-抖音号 form (an account without inMultiAwemeWhiteList is blocked), 商城-only plans (no
// 抖音号), the 全店托管 form, self-selected materials, 自动拉取抖音号 (the body says it is off), the batch (`qianchuan plan-create-batch --scene overall` runs this command once per target; it is not part of this command).

import { usageError } from '../../errors.mjs';
import { onInterrupt } from '../../interrupt.mjs';
import { beijingDate, beijingTime } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, qianchuanContext } from './common.mjs';
import {
    CreateInputError, QCPX_MODES, SCHEDULE_TYPES, checkBudget, checkName, checkRoi, checkSchedule, hideAccount,
} from './create-body.mjs';
import {
    AIGC_CHOICES, ALLIANCE_COST_CHOICES, ENTER_FROM_INSIDE, FORM_PATH, MAX_AWEME_PER_PRODUCT, MAX_PRODUCTS, NEW_FORM_PATH, aigcDecision, allianceCostDecision, buildOverallProductBody, entryTagOf, groupPairs, materialsFlag,
} from './create-body-overall.mjs';
import {
    comparePlans, duplicateWords, duplicatesIn, expectedRowsOf, incompleteWords, lagWords, listingsReport, plansHolding, readPlanListings, rowsOfSnapshot,
} from './create-listings-overall.mjs';
import { consultOverallPicker, reconsultOverallPicker } from './create-picker-overall.mjs';
import { readPlanFile } from './create-plan-file.mjs';
import {
    DEFERRED_TO_BATCH, expectationsOfOverall, findPlanByName, listingsPause, otherPlansAlarm, placementSoFar, readBackAdvice, readOverallPlan, readPlacement,
} from './create-readback-overall.mjs';
import {
    PATHS, readAccountFacts, readDangerWords, readNameExists, readProducts, readSubmitGates, submitGateRefusal,
} from './create-reads.mjs';
import {
    installmentMode, overallFlagsOf, readDeliveryType, readPairRow, readPairsRoiSuggestion, readShippingInsuranceSwitch, roiCapProblem, roiWarning, routeProblems, shippingInsuranceMode,
} from './create-reads-overall.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { PAUSE_HELP, PAUSE_OPTIONS, PAUSE_OPTION_HELP, makePauseAfterCreate, pauseRequested } from './pause-after-create.mjs';
import { PLAN_KEY, createdIds, parseCreateAnswer } from './plan-create-uni-product.mjs';
import { watchRefusal } from './read-back.mjs';

export { PLAN_KEY };

const AGREEMENT_KEYS = ['name', 'pairs', 'product', 'aweme', 'bid', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc', 'note'];
const FLAG_KEYS = ['name', 'pair', 'product', 'aweme', 'bid', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc', 'alliance-cost'];
const ID = /^[1-9]\d{0,31}$/;

export const options = {
    name: { type: 'string' }, pair: { type: 'list' }, product: { type: 'string' }, aweme: { type: 'string' }, bid: { type: 'string' }, budget: { type: 'string' }, roi: { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, qcpx: { type: 'string' }, aigc: { type: 'string' }, 'alliance-cost': { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...PAUSE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-create-overall-product — create ONE 商品乘方 · 商品自选 · 控成本 plan, for one (product, 抖音号) pair or several (WRITE: a preview unless --execute)

  dy qianchuan plan-create-overall-product --name <text> (--pair <productId>:<awemeUserId> [--pair …] | --product <productId> --aweme <awemeUserId>) --budget <yuan> --roi <n> --qcpx on|off
      [--start <date> --end <date>] [--aigc auto|on|off|omit] [--alliance-cost auto|on|off] [--pause-after-create] [--agreement <file>] [--aavid <id>] [--execute] [--expect-shop-id <id>] [--expect-aavid <id>] [--no-open] [--out <file>]

Drives the multi-抖音号 creation form of this account's 乘方 table (page ${FORM_PATH}, its 发布计划 button; adlabScene 1): ONE plan per run, POST ${PATHS.create}. The form is the account's own
creation form because its whitelist has inMultiAwemeWhiteList (an account without it is blocked: the page then opens the single-抖音号 form, whose body this command does not build). A new plan is created ON
(created ON: the form has no paused option; with a start in the future it waits for its start, with a start of today — or none — it delivers and spends): --pause-after-create is RECOMMENDED.
Not a pause, not a delete: to stop the plan afterwards use qianchuan plan-switch --id <adId> --to off (a pause) or qianchuan plan-delete --id <adId> --from "<its name>" (a delete; it cannot be undone).

  --name <text>        the plan name (required; at most 50 Chinese characters or 100 other characters, no emoji; the page's duplicate-name and dangerous-word checks are made)
  --pair <p>:<a>       a (product, 抖音号) pair: the product's id and the 抖音号's user id (the "userId" of qianchuan aweme-accounts), digits both. Repeat it for several pairs: one plan holds up to
                       ${MAX_PRODUCTS} products and ${MAX_AWEME_PER_PRODUCT} 抖音号 under each product (the page's limits). The same pair twice is a usage error
  --product <id> --aweme <id>   the one-pair spelling of --pair (ONE product, ONE 抖音号); not together with --pair
  --bid custom         the only bid type (default): 控成本. There is no 放量 商品乘方 plan on this account and the form has no such option (its bid type is hard-coded 控成本, smartBidType 0); anything else is a usage error
  --budget <yuan>      日预算 in yuan (required; 300 ~ 999999999.99, at most two decimals — the page's range for this form; no default)
  --roi <n>            净成交ROI目标 (required; 0.01 ~ 10000, at most two decimals). The platform also names a CAP (roi2UpperBound of roi2-goal/batch-get-suggestion, the SECOND answer's on an account with the graph
                       flag): on this form a goal above it is ALWAYS an error ("当前设置过高，为保障基本跑量，最大不超过…" — the 全域 form needs dualCommissionCreationDeliveryLogic for that) and BLOCKS the target
                       here, asked again immediately before the send. Where the platform refuses that read the page carries on without a cap, and so does this command: the caveats say so
  --start / --end      投放时间 "YYYY-MM-DD" or "YYYY-MM-DD HH:mm" in Beijing time; both or neither (neither = a long-running plan from now: it starts delivering as soon as the platform makes it). A date alone is the day
                       as the page's date picker stores it: a start is 00:00:00 and an END IS 23:59:59 of that day. The latest end day is 2038-01-01
  --qcpx on|off        智能优惠券 (required): the caller decides
  --aigc auto|on|off|omit   AIGC 动态创意 (default auto). The page shows the switch only where the account's A/B parameter qianchuan-product-roi2-aigc-default-open is on version 1 (read from user/info); on this form it
                       sets the value TRUE as soon as one chosen 抖音号 is 官方 or 自运营 (and lets the operator turn it off), else FALSE with the switch locked ("未选择官方或自运营抖音号，AIGC能力无法开启").
                       auto = that value after the pick (true if some pair's 抖音号 is 官方 or 自运营, else false), no key at all where the account has no switch; on = true (blocked where the page cannot send it);
                       off = false (no key where there is no switch: said, and the read-back checks the platform does not hold it on); omit = no key, a body the page does not build where the switch exists (said).
                       Which value a form opened with the 抖音号 prefilled sends is not known (probably false until the operator picks one): both true and false are requests the page can send; --aigc off ran for real twice (2026-10-10, accepted both times), --aigc on, auto and omit never
  --alliance-cost auto|on|off   含达人佣金出价，仅新版创建页 ${NEW_FORM_PATH}（create_ad_migrate_product 为 true）有效，默认 auto：当白名单 inStarOrAllianceWhiteList 为 true、A/B 变量 qianchuan-alliance-roi-guard 为 version 1/2 且所选抖音号含联盟合作达人时，overallROICostItems 发送 [2, 3, 4]，否则 [3, 4]；off 显式发 [3, 4]；on 强制发 [2, 3, 4]（无白名单或老页时阻断）。ROI 建议与上限会按同一 costItems 查询。「为店铺开启货款直投升级版」在页面里仅是建单成功后的短信弹窗钩子，不在 ad/create 请求体中，CLI 绝不触发。Hit24PurPayROI 与 inGoodsPaymentQcpx 尚未建模，仍阻断。新版 ${NEW_FORM_PATH} 请求体为 Evidence Grade B（2026-12-03 前端打包 JS 静态还原），尚未做过真实建单或抓包。
  --agreement <file>   the plan as a JSON file instead of the flags: { "targets": [ { "name", "pairs": ["<productId>:<awemeUserId>", …] (or "product" with "aweme"), "bid", "budget", "roi", "start", "end", "qcpx", "aigc", "note" } ] }
                       — exactly one target; ids as text (a 19-digit number loses digits as a JSON number)
${PAUSE_OPTION_HELP}${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it reads, in the page's order, before it decides (a preview makes the reads too): user/info and get-whitelist; get-product-detail; for each pair the multi form's 抖音号 list (get-aweme-list-v2 with action 11, the
productId and the 抖音号: the row, and the page's own mark isProductUniPromDisabled / productDisableReasons); check-product-delivery-type for each product; the product picker (ONE list-products GET per pair); the ROI
suggestion (roi2-goal/batch-get-suggestion: two POSTs — the baseline, then with the graph flag the inputs built from its answer and the goal, else the baseline again; the cap is the second answer's roi2UpperBound); the page's submit gates (the shop
limit unless the account is internal, the order_create risk decision: a rejection stops at exit 76 without creating a plan) and its name checks (isOrderNameExist, check-text); GetSmartShippingInsuranceSwitch only on an
account with inSmartShippingInsuranceWhiteList. Each answer is checked against the shape the page's code reads or a live read showed: a changed answer is SCHEMA_MISMATCH, never a default. A run that SENDS reads one
thing more, as its last read before the send (not a preview): the account's six plan listings — the 商品乘方 table's 商品自选 and 全店托管 views and the 全域 table's four (those two × 控成本, 放量), the requests
qianchuan uni-campaigns --scene all sends, 100 rows a page — as the baseline for the read-back's comparison (below); listings that cannot be read to their end STOP the send (nothing sent).
What BLOCKS the target (FAILED, nothing sent, the reasons printed): the account's route (no inMultiAwemeWhiteList; /create-ad/overall-product or the legacy app; inStarWhiteList; isHitCofundedAdWhiteList); a product the platform's
detail does not know or says cannot be delivered; a pair the multi list does not offer, a 抖音号 the 全域 rule refuses, a pair the page marks as not pickable; a delivery type the platform lists for the product; ANY plan
that holds the pair (see below); a name that is taken or has a dangerous word; a goal above the cap; --aigc on where the page cannot send it; the shop limit.
The picker pre-check (the most important guard): publishing a 乘方 plan can DELETE mutually exclusive 全域 plans of the same product and 抖音号 and ends 小店随心推 orders — irreversible (the page's 确认发布 dialog) — and the multi
form's own 抖音号 row does not refuse a pair a 全域 plan holds. So this command REFUSES a pair that ANY plan holds (a 全域 · 控成本 plan, a 全域 · 放量 plan, a 乘方 plan — the picker's existingPlans — also where the picker
does not gray the row), a product in the 全店托管 plan, a row that cannot show a hold (no isCreateRoi2Limit), and whatever the picker grays out. For a pair a 全域 · 控成本 plan holds the refusal names the page's own alternative:
qianchuan plan-upgrade-overall --id <that plan> (an in-place upgrade; the plan keeps its id and data). The check is made before the verdict and again immediately before the send, after the gates and the ROI cap (a plan that
appeared in between stops the send); a preview makes the first round (one list-products GET per pair). A product the picker does not list (PRODUCT_NOT_FOUND) and an account whose picker is another request (NOT_MODELLED) stop the run. The picker's flags are per product and 抖音号 (the page's text under a held row names
the three plan fields createRoi2LimitAdId, createRoi2LimitAdIdByNobid and createOverallMarketingLimitAdId, which are the only plan-holding fields in the page code): a plan the picker does not show passes this guard, which is
what the six-listing comparison under the read-back is for. A live run uses a product no plan holds, in the picker and in the listings (the plans that already list a product of the create are recorded in reads.planListings.productHolds and said on stderr before the send).

What is sent: the multi form's merge of its transformers' outputs (create-body-overall.mjs cites each by file @offset and module id): marGoal 1, campaignScene 0, campaignType 1; autoManageCmd { adlabMode 1, enableAutoManage, adlabScene 1,
noAwemeUID false, isMultiAwemeUID true, [enableAigcCreative], enableStarCreative false }; deliveryCmds[0] with createCreativeInfo { creativeType 2, creativeSetting { enableComment, hideInAweme, iesCoreUserId "1" } },
promotionObjectCmd { productIDs, productTagList, iesCoreUserId "1", [autoAwemeMaterial false, blockAwemeUidList []] }, createMultiProductsCreative (one entry per pair: productId, awemeUID, [channelInfo], isUserEdit false,
[deleteProductMaterials false], createCreativeInfo with the 抖音号, creativeSource "", empty material lists), deliveryStrategyCmd { deepExternalAction 576, smartBidType 0, overallROICostItems [3, 4], ecpRoi2Goal, budget (yuan × 1e5
as text), budgetMode 0, scheduleType [startTime, endTime], QCPXMode, [smartShippingInsuranceMode], [smartInstallmentMode] }; orderChannel 1; orderSourceTag { …, Content "${FORM_PATH}", Extension.SelfCreateAdTrace the URL query
the 新建 button opens, which is {"aavid":…,"enter_from_inside":"${ENTER_FROM_INSIDE}"} from the Vue 乘方 table and {"aavid":…} from the React one (the table the account's flags and A/B variable choose, decisions.entryTag) }; orderName; UTMParams; extra.boundUserID (the 抖音号, once each). No aavid key (it is in the query), no status key.
The keys in brackets are decided by the run's own reads and are in the result's decisions: enableAigcCreative (the A/B parameter and the 抖音号 rows, see --aigc); autoAwemeMaterial and blockAwemeUidList (whitelist
inAutoAwemeMaterial: explicit false, whatever isAutoPullAwemeDefaultOn says the page does by itself); deleteProductMaterials (the page's tH over uni_material_unlimited, overall_product_multi_material_pair_relaxation and
overall_product_multi_unlimit_material — it holds on this account); smartShippingInsuranceMode (inSmartShippingInsuranceWhiteList, from GetSmartShippingInsuranceSwitch) and smartInstallmentMode
(inSmartInstallmentWhiteList, smart_installment_default_on_white_list); channelInfo (only when the pair's 抖音号 row carries productInfo.channel — an explicit null too: the page sends the row's value as it is). The result's bodyPreview is the body (the account hidden). Evidence grade B:
the body is what the page's code builds, traced by two independent readers; no native request of the page was captured, and the platform ACCEPTED this tool's body twice, 2026-10-10 (docs/VALIDATION.md sections 49 and 51: one pair, 控成本, a start ten days ahead, --aigc off, both times — the first answer's data held adId and orderId); what it accepts beyond those runs is not known (the result's notKnown lists what else).

The send: one create request, never retried; a send whose answer is lost is INDETERMINATE and the plan is looked up by its exact name (in the 商品乘方 table first, then in the 全域 view — a platform that made a 全域 plan from
this body is found too; patiently, the lists lag: again after 2.5, 4 and 6 seconds while nothing is found — reads only, and not at all after a refusal), never created again. When the create left and nothing names the plan
(no adId in the answer, no plan of that name found), stderr says [PLAN_MAY_BE_ON] with the lookup and the command to pause it: THE PLAN MAY EXIST AND BE ON. --transport http is refused (a write; HTTP writes have never been verified).
--pause-after-create: when the create's answer names the new plan's adId, the pause of exactly that plan (POST /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID, type: 1 }], optType: 2 }, the request qianchuan
plan-switch --id <adId> --to off sends for one plan) is sent at once, once, before any read-back; the result has both writes. The plan is ON between the two requests; a plan found only by its name is never paused by this run.
The read-back (create-readback-overall.mjs): the plan's detail by the adId in the answer (ad-detail-plus), checked in its 乘方 shape — adlabScene 1, the multi marker (isMultiAwemeUid), the cost items [3, 4], smartBidType 0, the
budget, the ROI goal, the schedule, 智能优惠券, AIGC, that 自动拉取抖音号 stayed off, the products, the 抖音号 and EVERY PAIR (the creatives name their 抖音号) — and where the plan is listed: in the 商品乘方 table (what qianchuan
uni-campaigns --scene overall reads) and in none of the four 全域 views — and OTHER PLANS (readBack.otherPlans): the six listings are read again and compared plan by plan with the ones read just before the send on the fields the acceptance runs use (name, marGoal, smartBidType, budget, budgetMode, ROI goal, startTime, endTime, the products, the switch): a plan that was
listed then and is no longer listed (the platform deletes the plans that exclude the new one), one that changed (it pauses them) or one now in another table is named, with a loud [OTHER_PLANS_CHANGED] line on stderr, and the
verdict is not VERIFIED; a plan that merely is not among rows that stopped short is "unconfirmed", not "gone". The 小店随心推 orders and the 标准推广 plans are in no listing: this check does not see them. Every deviation is an unmet
field (ACCEPTED_UNVERIFIED, never a success) and readBack.advice says what to read next: a detail that still reads scene 0, a detail that reads the plan as deleted, a pair missing from the creatives, a plan the 乘方 table does not
list (yet) or lists in a 全域 view, a platform that opened 自动拉取抖音号, a plan of the account that went missing or changed.
The listings after the create are read patiently, their totals too: the platform's lists lag behind a create and so do their totals (both real creates read the 商品乘方 table with the new plan among its rows and a
total that did not count it yet — 73 rows against a total of 72 — and on the second the total caught up between 37.5 and 57.5 seconds of waiting after the first read), and the row itself can be late too (a real create of
2026-10-12, docs/VALIDATION.md section 58, the first batch of 乘方 plans, target 1: the table was read four times over 12.5 seconds, complete each time — 72 rows of 72 — without the new plan, and a read about a minute after the create listed it). A listing is complete when its rows are as many as its total, so in the rounds only the listings that are not complete are read again — and the 乘方 table's 商品自选 listing while it does not list the plan — alone, reads only, the create is never repeated — after 2.5, 4, 6, 10,
15, 20 and 30 seconds (at most 8 reads, 87.5 seconds of waiting; stderr says so once when the waiting passes 12.5 seconds, and says what is being waited for: the plan that is not listed yet, a total that lags, or both) until every listing is complete and the 乘方 table lists the plan; a plan that the 乘方 table does not list is waited for with the same schedule as a listing that is not complete, whether or not every listing is complete. The closing read: when the rounds were more than one, one closing read follows at once — no wait, reads only — that reads again, in the order of the six listings, every listing the last round
did not read (one that was complete in an early round is old by then, and what the platform did to other plans — a plan deleted, paused or moved, the new plan filed in a 全域 view — may have landed since), so that the comparison is
made on the last read of each listing and none of those reads is older than the final round; a closing read that comes back not complete leaves the check unmade and is not waited for. A run that settles at its first read makes no
closing read. Each listing is read at most 8 times (the rounds, or seven rounds and the closing read), so a run with a lag costs at most 64 requests for six listings of 100 rows or fewer whose totals are smaller than their rows (the lag that was
seen) — 28 when only the 乘方 listing lags or does not list the plan (the six listings, seven more reads of that one, the closing read of the other five); a listing whose total is LARGER than its rows (a list that stopped short) costs one request more per read
(its next page, which comes back empty): at most 112 requests when all six are like that. A listing that is still not read to its end when the waits are used up leaves the check unmade — ACCEPTED_UNVERIFIED, never "nothing is
missing" (a total smaller than the rows read is the platform's lag, which this tool does not guess at; rows fewer than its total are a list that stopped short) — and readBack.listingReads says how many patient reads were made (reads: 8
at most), how many seconds were waited, which listing came back incomplete at which read, with its rows and its total, and, as readBack.listingReads.closing, what the closing read did (the listings read again, the ones that came back
incomplete, whether the 乘方 table lists the plan). The listings read just before the send are read once and not waited for: one that is not complete there stops the send
(a total smaller than the rows read is named as the platform's lag: run again in a minute).
A plan listed in two tables at once in one snapshot (a move between two reads) is a finding of its own: before the send it stops the send (the listings are then no basis for the comparison), after the create it is changed in \`listing\`
with both tables named (readBack.otherPlans.changed[].listedIn), the [OTHER_PLANS_CHANGED] line is said and the verdict is not VERIFIED.
A listing read that FAILS after the create (a platform error, a wall — exit 76 —, the login gone — 77 —, a lost connection; in a round, in the closing read or in the first read) does not take the rest with it: the error
passes on as it is, so the create row stays ACCEPTED_UNVERIFIED with the exit code of the failure, the plan's id, the pause row and the one create, and the result keeps what had been read — readBack holds the plan's detail facts,
readBack.listingReads the rounds that were complete and where the read stopped (readBack.listingReads.failed: the round or the closing read, the listing, the error's code and nothing else; notRead: the listings never read;
partialListings: the listings read in the round, or the closing read, that failed, before it failed — reads and rounds count the complete rounds only, the counts of what was really read add these),
readBack.otherPlans the comparison on the last read of each listing with complete false (the check was not finished): a plan gone from a snapshot whose reads were all complete is still named, with the [OTHER_PLANS_CHANGED]
line, and a plan absent only from reads that were not complete is unconfirmed — and readBack.advice says what to read (the plan, the plan tables, the baseline) and not to create again. Each listing's plans are fingerprinted
when it is read, so an answer of another shape stops the run in the round it came in.
The [OTHER_PLANS_CHANGED] line is said once the patient read of the listings has ended (up to 87.5 seconds after the create, and the closing read), not round by round; a run that is stopped in the meantime (Ctrl-C, a
wrapper's timeout) ends with no verdict, and the baseline it compared with — the listings read just before the send — exists only in its process: the long-wait note says how many plans it held (it is said once, as the
waiting passes 12.5 seconds, and also says what is being waited for, where the plan id comes from, whether the plan is ON until it is paused and which listing was read how often), and the result of a read that ended or failed keeps the comparison
(readBack.otherPlans).
The result's wayBack prints the pause and the delete (with the name guard) for the plan; there is no restore (a create is not undone by writing the other way).
Availability: previewable; the execution path is verified offline against a fake platform and ran for real TWICE (2026-10-10, docs/VALIDATION.md section 49, 07:43-07:47, and section 51, 15:38-15:42): each time one pair on the approved test product and 抖音号, 控成本, a start ten days ahead,
智能优惠券 off, --aigc off, --pause-after-create — the platform accepted the body, the pause was VERIFIED_SUCCESS, the read-back matched in every field and no other plan
was taken or changed; the create's own verdict was ACCEPTED_UNVERIFIED the first time, for the lagging total alone, and VERIFIED_SUCCESS the second time — the first run of the patient read of the listings (7 reads, 57.5 seconds of waiting, then the closing read of the other five listings, all complete). Not run for real: whether a new plan is ON at the instant it is created (the pause landed before any read, both times), more than two pairs, --aigc on /
auto / omit, --agreement, a start of today, a create without --pause-after-create; of the patient read, the waits used up (ACCEPTED_UNVERIFIED after 87.5 seconds), a listing read that fails after a real create, a closing read that finds a change, a plan listed in two tables of one snapshot; an account whose 乘方 table is the Vue page; the variable-only path of the table decision. A real run needs a written agreement. \`qianchuan plan-create-batch --scene overall\` runs this command once per target (built and tested offline; the batch ran for real once on 2026-10-12, two targets of one pair each, docs/VALIDATION.md section 59).
${PAUSE_HELP}
For a 商品乘方 plan the pause is the 乘方 table's own row switch (the request plan-switch --to off sends for one plan). It ran for real TWICE on a 乘方 plan, as the pause after each of the two real creates of 2026-10-10 (docs/VALIDATION.md sections 49 and 51):
handed to the transport 4 ms and 3 ms after the create's answer, VERIFIED_SUCCESS both times, the plan read OFF (the result's pauseAfterCreate.evidence says so again); the command plan-switch itself was left out of the real runs of 2026-10-10 (section 44) on purpose and ran for real on a 乘方 plan
on 2026-10-11 (section 57: --to on and --to off on a test plan whose start lay two weeks ahead, both VERIFIED_SUCCESS). The shape of this create's answer was seen twice (the first answer's data held adId and orderId; the second answer named the plan's adId too, the pause was sent for it); the pause is still sent for the adId the answer names before anything can tell whether that is the plan this run made: the read after the pause therefore compares the name of the plan the pause went to with the name this run sent, and
a plan with another name is [PAUSED_OTHER_PLAN] — an EXISTING plan is now paused (turn it on again with qianchuan plan-switch --id <that plan> --to on), the plan this run made was NOT paused and may be on, and no way back is
printed for the plan that is not yours. A run that sends also re-asks the ROI suggestion right before the send: where the platform refuses that read, the run goes on as the page does and says the ROI suggestion read right before
the send gave no suggestion (and the result's reads.roiCap.beforeSend says what that read gave).
`;

// ---------------------------------------------------------------------------------------------------------------------
// The plan file and the request

/** The plan file: strict JSON, exactly one target, known keys only, ids as text, no key twice (create-plan-file.mjs). Returns the target's raw fields. */
export function readPlanAgreement(file) {
    return readPlanFile(file, {
        keys: AGREEMENT_KEYS, text: ['name', 'product', 'aweme', 'bid', 'start', 'end', 'qcpx', 'aigc', 'note'], idList: ['pairs'], numberOrText: ['budget', 'roi'],
    });
}

const pairProblem = (text) => new CreateInputError(`--pair must look like <productId>:<awemeUserId> (the product's id and the 抖音号's user id, digits both; got "${String(text).slice(0, 60)}")`);

/** One --pair: "<productId>:<awemeUserId>", digits both, no leading zero. */
function parsePair(text) {
    const m = /^([^:]*):([^:]*)$/.exec(String(text));
    if (m === null || !ID.test(m[1]) || !ID.test(m[2])) throw pairProblem(text);
    return { productId: m[1], awemeUid: m[2] };
}

/**
 * The validated request of a run, from the flags or the plan file. Every problem is a usage error and nothing has been made yet.
 * @returns {{ name: string, pairs: {productId: string, awemeUid: string}[], productIds: string[], bid: 'custom', budget: {yuan: string, units: string}, roi: number,
 *            schedule: object, qcpx: 'on'|'off', aigc: 'auto'|'on'|'off'|'omit', note: string|null }}
 */
export function requestOf(opts) {
    let raw;
    if (opts.agreement !== undefined) {
        const clash = FLAG_KEYS.filter((k) => opts[k] !== undefined);
        if (clash.length) throw usageError(`give --agreement or the plan flags, not both (also given: ${clash.map((k) => `--${k}`).join(', ')})`);
        const t = readPlanAgreement(opts.agreement);
        raw = { ...t, pair: t.pairs };
    } else {
        raw = {
            name: opts.name, pair: opts.pair, product: opts.product, aweme: opts.aweme, bid: opts.bid, budget: opts.budget, roi: opts.roi, start: opts.start, end: opts.end, qcpx: opts.qcpx, aigc: opts.aigc,
            allianceCost: opts['alliance-cost'], note: null,
        };
    }
    try {
        const havePairs = Array.isArray(raw.pair) && raw.pair.length > 0;
        const haveSingle = (raw.product !== undefined && raw.product !== '') || (raw.aweme !== undefined && raw.aweme !== '');
        const missing = ['name', 'budget', 'qcpx'].filter((k) => raw[k] === undefined || raw[k] === '').map((k) => `--${k}`);
        if (!havePairs && !haveSingle) missing.splice(1, 0, '--pair (or --product with --aweme)');
        if (missing.length) throw new CreateInputError(`missing: ${missing.join(', ')}`);
        const bid = raw.bid ?? 'custom';
        if (bid !== 'custom') {
            throw new CreateInputError(`--bid must be custom (控成本投放; got "${String(bid).slice(0, 40)}"): there is no 放量 商品乘方 plan on this account and the form has no such option (its bid type is hard-coded 控成本, smartBidType 0)`);
        }
        const qcpx = raw.qcpx;
        if (qcpx !== 'on' && qcpx !== 'off') throw new CreateInputError('--qcpx must be on or off (智能优惠券: it decides whether the platform may issue coupons for this plan; the caller has to say)');
        const aigc = raw.aigc ?? 'auto';
        if (!AIGC_CHOICES.includes(aigc)) throw new CreateInputError(`--aigc must be auto, on, off or omit (got "${String(aigc).slice(0, 40)}")`);
        const allianceCost = raw.allianceCost ?? 'auto';
        if (!ALLIANCE_COST_CHOICES.includes(allianceCost)) throw new CreateInputError(`--alliance-cost must be auto, on or off (got "${String(allianceCost).slice(0, 40)}")`);
        if (havePairs && haveSingle) throw new CreateInputError('give --pair or --product with --aweme, not both');
        let pairs;
        if (havePairs) {
            pairs = raw.pair.map(parsePair);
        } else {
            if (raw.product === undefined || raw.product === '' || raw.aweme === undefined || raw.aweme === '') {
                throw new CreateInputError('--product needs --aweme and --aweme needs --product (the one-pair spelling); for several pairs give --pair <productId>:<awemeUserId> for each');
            }
            if (String(raw.product).includes(',')) throw new CreateInputError('--product takes one product id (for several products, give --pair <productId>:<awemeUserId> for each)');
            pairs = [{ productId: parseIdList(raw.product, { name: 'product', max: 1 })[0], awemeUid: parseIdList(raw.aweme, { name: 'aweme', max: 1 })[0] }];
        }
        if (new Set(pairs.map((p) => `${p.productId}:${p.awemeUid}`)).size !== pairs.length) throw new CreateInputError('--pair names the same pair twice');
        const groups = groupPairs(pairs);
        if (groups.length > MAX_PRODUCTS) throw new CreateInputError(`the page allows at most ${MAX_PRODUCTS} products in a plan (got ${groups.length})`);
        const crowded = groups.find((g) => g.awemes.length > MAX_AWEME_PER_PRODUCT);
        if (crowded) throw new CreateInputError(`the page allows at most ${MAX_AWEME_PER_PRODUCT} 抖音号 under one product (product ${crowded.productId} has ${crowded.awemes.length})`);
        if (raw.roi === undefined || raw.roi === '') throw new CreateInputError('--roi is required (净成交ROI目标; the 乘方 form has 控成本 only)');
        return {
            name: checkName(raw.name),
            pairs,
            productIds: groups.map((g) => g.productId),
            bid,
            budget: checkBudget(raw.budget, 'custom'),
            roi: checkRoi(raw.roi),
            schedule: checkSchedule({ start: raw.start, end: raw.end }),
            qcpx, aigc, allianceCost,
            note: raw.note ?? null,
        };
    } catch (err) {
        if (err instanceof CreateInputError) throw usageError(err.message);
        throw err;
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// What the result says

/**
 * What publishing a 乘方 plan does to OTHER objects, and what the new plan does at once, for the result and for stderr before a send: the page's own dialog (CRE index~19.f642e56c.js @29290-36007) and this
 * command's guard.
 */
export function platformEffects() {
    return [
        'Publishing a 商品乘方 plan can DELETE mutually exclusive 全域 plans of the same product and 抖音号 and ends 小店随心推 orders: irreversible; this command refuses a pair another plan holds, which is why '
        + '(the picker pre-check runs before the verdict and again immediately before the send, and finds no plan on any pair this run sends). '
        + 'The six plan listings of the account are read as the last thing before the send and again after the create and compared plan by plan: a plan that went away or changed is named, and the verdict is not VERIFIED.',
        'The page asks before 发布计划 (its dialog for this form says: 「受互斥影响的放量投放-全域投放计划、控成本投放-全域投放计划将被删除（如有）。同时小店随心推订单将被终止，终止后不可恢复。」, and recommends the in-place upgrade '
        + '「若当前商品和抖音号已在全域投放，也可前往全域升级为乘方计划，升级后原有全域计划投放数据不受影响」); running this command with --execute is that confirmation. What the platform treats as mutually exclusive beyond a pair '
        + 'another plan holds, and the 小店随心推 orders it ends, this tool cannot read.',
        'A new plan is created ON (the form has no paused option; inferred from the absence, never observed for a 乘方 plan): with a start in the future it waits for its start, with a start of today (or none) it delivers and spends. '
        + '--pause-after-create sends the pause as a second write right after the create\'s answer; it is recommended.',
    ];
}

/** How well the request of this run is evidenced. */
export function evidenceOf(formPath = FORM_PATH) {
    if (formPath === NEW_FORM_PATH) {
        return {
            grade: 'B', seenOnTheWire: false,
            basis: 'the body is what /create-ad/overall-product (@qianchuan-vmok/qc-main-mono-uni-creation, async__747.3857529a6f.js and async__384.b974f19822.js, captured 2026-12-03) merges from its transformers; '
                + 'no native ad/create request of /create-ad/overall-product has been captured on the wire (seenOnTheWire is false), and this command has NOT executed /create-ad/overall-product for real yet (read-only preview and stored-plan shape cross-check via ad-detail-plus only)',
        };
    }
    return {
        grade: 'B', seenOnTheWire: false,
        basis: 'the body is what the multi-抖音号 form\'s own transformers merge (create-body-overall.mjs cites each by file @offset and module id; two independent readers traced the page code, the second to the last key); '
            + 'no native request of the page was captured (seenOnTheWire is false for that), and the platform ACCEPTED this tool\'s body twice, 2026-10-10 (docs/VALIDATION.md sections 49 and 51, plans 1878617689090128 and 1878647548477636: one pair, 控成本, a start ten days ahead, --aigc off, both times), so what it accepts beyond those runs is not known',
    };
}

/** What is not known, for the result (and its first line for stderr before a send). */
export const NOT_KNOWN = Object.freeze([
    'What the platform accepts beyond the two real creates of 2026-10-10 is not known: it accepted the body of one pair both times (控成本, a start ten days ahead, 智能优惠券 off, --aigc off, --pause-after-create; docs/VALIDATION.md sections 49 and 51) and the body of TWO pairs once (2026-10-12, section 60, through plan-create-batch --scene overall: both test products and one 抖音号 in one plan, VERIFIED_SUCCESS); more than two pairs, --aigc on / auto / omit, --agreement and a start of today were never sent.',
    'enableAigcCreative on a form opened with the 抖音号 prefilled: probably false until the operator picks the 抖音号, true after the pick (the page\'s reaction fires on an input event); --aigc off ran twice for real (2026-10-10, accepted both times) and --aigc on, auto and omit never, so which value a prefilled form sends is not known.',
    'Whether a new 乘方 plan is created ON or paused: the form has no status key (inferred: ON); the two real creates (2026-10-10) were paused 4 ms and 3 ms after their answers, before any read, so a new plan was never seen ON. A create without --pause-after-create settles it (the detail\'s switch).',
    'What the platform deletes or pauses when a 乘方 plan is published ("受互斥影响（如有）"): this command refuses a pair another plan holds and cannot read the 小店随心推 orders; it does not find out by publishing. The two real creates, each on a pair no plan held, took and changed no other plan (every plan listed before the send was listed after it, unchanged).',
    'The second ROI-suggestion POST with the typed goal (the graph flow, the inputs graphGoalOverrides builds from the baseline\'s answer) WAS sent on the first real run of 2026-10-10 (docs/VALIDATION.md section 49; the account\'s graph flag was true: the two previews and the execution each sent it, the execution once more right before the create; every answer passed this command\'s check and carried a cap), where the live read of 2026-10-09 (R5) had sent the baseline input twice. '
        + 'What is not known: the bytes of those requests were not captured and the page\'s own request was never compared with them on the wire, so that the page sends the same inputs rests on its code alone. '
        + 'If the platform refuses the read, the run goes on as the page does, without a cap (said in the caveats), and the platform\'s own check at the create decides.',
    'What the comparison of the six plan listings can not see: the 小店随心推 orders and the 标准推广 plans are in no listing, a plan the operator or the platform changes between the last read before the send and the request looks the same as one the create changed, and the platform may take longer than the read-back waits to apply what it does to other plans.',
    'The patient read of the listings after a create ran for real once (docs/VALIDATION.md section 51, the second real create: 7 reads, 57.5 seconds of waiting, then the closing read of the other five listings, VERIFIED_SUCCESS); what it did not meet on the real platform: the waits used up with a listing still not complete (ACCEPTED_UNVERIFIED after 87.5 seconds), a listing read that fails after a real create, a closing read that finds a change, a plan listed in two tables of one snapshot.',
    'The shape of productInfo.channel: channelInfo is sent as the pair\'s 抖音号 row carries it (the live row of 2026-10-09 had none).',
    'Whether the server enforces the plan limit (ListRoi2ProductNotDeleted; NotDeletedParentGray) for this request: the multi form has no such modal and this command does not read the limit.',
    'The detail of a plan made by this create was read twice (2026-10-10, one pair each time: the read-back matched in every field, docs/VALIDATION.md sections 49 and 51); the detail of a plan with two pairs was read in one run (2026-10-12, section 60: the create\'s read-back matched in every field and plan-edit-detail showed both pairs), of one with more never, and the rest of the read-back compares the shape of the 72 existing plans and of the two the upgrade made on 2026-10-10 (section 44).',
    'The trace in orderSourceTag.Extension.SelfCreateAdTrace is the query of the URL the form was opened with, and which table the operator presses 新建 in is a decision of the account\'s flags and A/B variable (any of the seven tests the page\'s redirect makes → the React table, whose button opens the form with aavid alone; else the Vue table, which adds enter_from_inside). '
    + 'Whether the platform looks at the trace at all (it reads like an attribution field) is not known.',
    'The migrated creation page /create-ad/overall-product (create_ad_migrate_product true) is modelled at Evidence Grade B from its 2026-12-03 frontend bundles (async__747.3857529a6f.js / async__384.b974f19822.js) plus read-only cross-checks of stored plans and live roi2-goal/batch-get-suggestion; no native ad/create POST on /create-ad/overall-product has been captured on the wire or executed via CLI yet. Hit24PurPayROI (24h net GMV deepExternalAction 606) and inGoodsPaymentQcpx remain unverified and blocked.',
]);

/**
 * The caveat of a schedule under which the new plan delivers (and spends) as soon as it exists — no start (a long-running plan), or a start that is not in the future (`nowMs`: the run's clock) —
 * null for a plan that waits for its start. A new plan is created ON; what ends the delivery is the pause (`pauses`: --pause-after-create is on).
 */
export function scheduleCaveat({ schedule, pauses, nowMs }) {
    const long = schedule.scheduleType === SCHEDULE_TYPES.fromTime;
    if (!long && schedule.startDate * 1000 > nowMs) return null;
    const why = long ? 'no start was given, so this is a long-running plan that starts at once' : `the start (${beijingTime(schedule.startDate)}) is not in the future, so the plan starts at once`;
    const ends = pauses
        ? 'with --pause-after-create until the pause lands (the request that follows the create\'s answer) — the plan delivers in that time'
        : 'until it is paused: --pause-after-create sends the pause with the next request (recommended); otherwise qianchuan plan-switch --id <adId> --to off';
    return `${why}: a new plan is created ON, so it delivers and spends from the moment the platform makes it — ${ends}.`;
}

/** What this run did not check or could not honour and the caller should know, for the result's `caveats` (and, for a run that sends, on stderr before the send). */
export function caveatsOf({ flags, aigc, roiRead, roiWarningText, schedule, pauses, nowMs, alliance = null, roi = null }) {
    const list = [];
    const delivers = scheduleCaveat({ schedule, pauses, nowMs });
    if (delivers !== null) list.push(delivers);
    if (aigc.caveat !== null) list.push(aigc.caveat);
    if (roiRead !== null) {
        if (!roiRead.available) {
            list.push(`roi2-goal/batch-get-suggestion gave no suggestion (${roiRead.reason}): the account's ROI cap was NOT checked (the page carries on the same way), the platform decides.`);
        } else if (!(roiRead.roi2UpperBound > 0)) {
            list.push('roi2-goal/batch-get-suggestion names no roi2UpperBound: the page then holds the ROI goal to 0.01 ~ 10000, and so does this run.');
        }
    }
    if (roiWarningText !== null) list.push(roiWarningText);
    if (alliance?.enabled === true && flags.allianceRoiGuardV2 && roiRead?.available === true && roiRead.ecpRoi2Goal > 0 && typeof roi === 'number' && roi > roiRead.ecpRoi2Goal * 1.1) {
        list.push(`含达人佣金出价已开启且 qianchuan-alliance-roi-guard 为 version 2：当前 ROI（${roi}）高于建议值（${roiRead.ecpRoi2Goal}）的 110%，页面在 suggestion.tags 含 2 且 fallBackLevel 为 1/2 时会弹出「建议降低综合营销ROI目标」软确认窗（不硬阻断发布）。`);
    }
    if (flags.inAutoAwemeMaterial && flags.isAutoPullAwemeDefaultOn) {
        list.push('isAutoPullAwemeDefaultOn is true on this account: the page switches 自动拉取抖音号 on by itself once the products are chosen; this body sends autoAwemeMaterial false, as an operator who switched it off would, '
            + 'and the read-back checks the platform did not turn it on.');
    }
    if (flags.table === 'vue') {
        list.push('none of the seven tests the page makes before it works in the React 乘方 table is true on this account (the six whitelist flags are false or absent and the A/B variable qianchuan-chengfang-education-survey is not on version 1): '
            + 'the body carries the Vue table\'s trace (enter_from_inside).');
    }
    if (flags.NotDeletedParentGray) {
        list.push('NotDeletedParentGray is true: the 乘方 table\'s 新建 button is gated by the plan limit (ListRoi2ProductNotDeleted); the multi form itself has no such modal and this command does not read the limit — '
            + 'whether the server enforces it for this request is not known.');
    }
    return list;
}

const nPlans = (n) => (n === 1 ? '1 plan' : `${n} plans`);

/**
 * A text as one word of a shell command, for the way back the result prints: the double quotes of JSON when nothing in it is special inside double quotes (the plan names of the tests and of the
 * operator's convention are all of that kind, and the other create commands print the same), else single quotes with each ' written as '\'' — a name with $, a backtick, a backslash, a double
 * quote, ! or a control character would otherwise be expanded or cut by the shell before plan-delete's name guard (which only refuses a mismatch) ever saw it.
 */
export function shellWord(text) {
    const plain = !/[\u0000-\u001f$`\\"!]/.test(text);
    return plain ? JSON.stringify(text) : `'${text.replaceAll("'", "'\\''")}'`;
}

/**
 * The loud line (stderr) for a create that LEFT and whose answer names no plan this run can use, said when --pause-after-create is not given (with it, pause-after-create.mjs speaks): the plan may
 * exist — a new plan starts ON — and it can only be found by its name, and nothing may be created again before looking. One line.
 */
export function planMayBeOnLine(name) {
    return '[PLAN_MAY_BE_ON] the create request was sent and nothing names the plan it may have made (the answer carried no plan id this run could use). A new plan starts ON: THE PLAN MAY EXIST AND BE ON. '
        + `Look for it by its exact name ${JSON.stringify(name)} in the 商品乘方 table (qianchuan uni-campaigns --scene overall --view product — the lists lag, so look again after a minute) and pause it by hand: qianchuan plan-switch --id <its id> --to off. `
        + 'Nothing was retried; do NOT create again before looking.';
}

/**
 * What an interrupt says while the create of a run WITHOUT --pause-after-create may have made a plan (its only line break is the last character): in flight — the plan may exist and is ON, where to find it —
 * or, once the answer named it (`adId`), its own commands. Only fixed words, the plan's name (the caller's own text) and its id; no request, header or token.
 */
export function createInterruptLine({ name, adId }) {
    const head = '[INTERRUPTED] plan-create-overall-product: ';
    const nothing = ' This tool made no retry; do NOT create again before looking.';
    if (adId === null || adId === undefined) {
        return `${head}the create request of this run was in flight: if the platform applied it, the plan EXISTS and is ON (a new plan starts on; this run was not asked to pause it). Find it by the name this run sent (${JSON.stringify(name)}) in the 商品乘方 table `
            + `(qianchuan uni-campaigns --scene overall --view product) and pause it by hand: qianchuan plan-switch --id <its id> --to off.${nothing}\n`;
    }
    return `${head}plan ${adId} WAS CREATED and is ON (this run was not asked to pause it); this process is stopping before it has read the plan back. Read it with qianchuan campaign-detail --id ${adId}; `
        + `if it reads on, pause it: qianchuan plan-switch --id ${adId} --to off.${nothing}\n`;
}

// ---------------------------------------------------------------------------------------------------------------------

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const req = requestOf(opts);
    const pauses = pauseRequested(opts, 'overall');
    // `opts.listings` ({ baseline }; no flag of this command's own): a run whose six plan listings are read by its BATCH (plan-create-batch --compare-listings per-batch) — once before the batch's first send, which is
    // the `baseline` this run is given, and once after its last create. Such a run reads and checks the plan's detail and sends the create exactly as before, and neither reads the listings nor holds the platform
    // to a placement or to the other plans: that is the batch's check, made once. Without it nothing here is different.
    const deferred = opts.listings !== undefined && opts.listings !== null;
    const t = await makeWriteTransport(site, opts, ctx);
    let pause = null; // --pause-after-create: made once the answer's ids have somewhere to go (below); closed in `finally`
    let unregister = null; // the interrupt window of a run without --pause-after-create (below); closed in `finally`
    const closeWindow = () => { if (unregister !== null) { unregister(); unregister = null; } };
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);

        // ---- what the page reads, in its order -------------------------------------------------------------------------------------------------------------
        const startUp = {};
        const facts = await readAccountFacts(t, account, startUp);
        const flags = overallFlagsOf(startUp.white, startUp.info);
        const isCreateAd = flags.create_ad_migrate_product === true;
        const formPath = isCreateAd ? NEW_FORM_PATH : FORM_PATH;
        const shipping = flags.inSmartShippingInsuranceWhiteList ? await readShippingInsuranceSwitch(t, account) : null;
        const products = await readProducts(t, account, req.productIds, undefined);
        const productOf = (id) => products.find((p) => p.id === id);
        const pairReads = [];
        for (const pair of req.pairs) {
            pairReads.push(productOf(pair.productId).found ? await readPairRow(t, account, pair) : {
                found: false, skipped: true, productId: pair.productId, userId: pair.awemeUid, awemeName: null, row: null, official: null, self: null, officialOrSelf: null, allianceTalent: null, disabled: null, disableReasons: null, channel: undefined, ineligible: null,
            });
        }
        const deliveryTypes = [];
        for (const p of products) if (p.found) deliveryTypes.push(await readDeliveryType(t, account, p.id));
        // the picker pre-check: every pair whose row the multi form's list offered
        const picker = await consultOverallPicker(t, account, { pairs: req.pairs, rows: pairReads, info: startUp.info, white: startUp.white });
        const anyAllianceTalent = pairReads.some((r) => r.found && r.allianceTalent);
        const alliance = allianceCostDecision({
            requested: req.allianceCost, formPath, inStarOrAllianceWhiteList: flags.inStarOrAllianceWhiteList,
            allianceDefaultEnabled: flags.allianceDefaultEnabled, anyAllianceTalent,
        });
        // 新版 /create-ad/overall-product 的 batch-get-suggestion 固定携带 overallMarketingSuggestRoiGraph: true（async__384 mod 54037），且必须与建单相同的 overallROICostItems 查询上限
        const suggestionGraph = isCreateAd ? true : flags.graph;
        const bodyReady = products.every((p) => p.found) && pairReads.every((r) => r.found);
        const roiRead = bodyReady ? await readPairsRoiSuggestion(t, account, { pairs: req.pairs, roi: req.roi, graph: suggestionGraph, costItems: alliance.costItems }) : null;
        const gates = await readSubmitGates(t, account, { page: 'product', facts });
        const nameTaken = await readNameExists(t, account, req.name);
        const dangerWords = await readDangerWords(t, account, req.name);

        // ---- the page's rules and this command's guards: a rule the plan breaks blocks the target ---------------------------------------------------------------
        const blocked = [...routeProblems(flags)];
        const gateRefusal = submitGateRefusal(gates, facts);
        if (gateRefusal) blocked.push(gateRefusal);
        const missing = products.filter((p) => !p.found);
        if (missing.length) blocked.push(`商品详情里没有这些商品：${missing.map((p) => p.id).join(', ')}`);
        const undeliverable = products.filter((p) => p.found && !p.deliverable);
        if (undeliverable.length) blocked.push(`当前存在${undeliverable.length}个商品暂不支持投放：${undeliverable.map((p) => `${p.id}（${p.reasons.join('/')}）`).join(', ')}`);
        req.pairs.forEach((pair, i) => {
            const row = pairReads[i];
            if (row.skipped) return;
            if (!row.found) {
                blocked.push(`抖音号 ${pair.awemeUid} 不在商品 ${pair.productId} 的多抖音号列表里（get-aweme-list-v2，action 11）：页面不会让这个组合被选上`);
                return;
            }
            if (row.ineligible) blocked.push(`抖音号校验失败（${pair.awemeUid}）：${row.ineligible}`);
            if (row.disabled || row.disableReasons.length > 0) {
                blocked.push(`页面的多抖音号列表不让选商品 ${pair.productId} 下的抖音号 ${pair.awemeUid}（isProductUniPromDisabled ${row.disabled}，productDisableReasons [${row.disableReasons.join(', ')}]）`);
            }
        });
        for (const d of deliveryTypes) {
            if (d.flagged.length > 0) {
                blocked.push(`商品 ${d.productId} 的投放类型检查（check-product-delivery-type）列出了：${JSON.stringify(d.flagged).slice(0, 200)}；页面只在商城投放时把它当错误，这条命令不对非空的返回发布`);
            }
        }
        blocked.push(...picker.blocked);
        if (nameTaken) blocked.push('计划名称重复，请修改');
        if (dangerWords.length) blocked.push(`计划名称含敏感词“${dangerWords[0]}”${dangerWords.length > 1 ? `等${dangerWords.length}个` : ''}，请修改`);
        const capProblem = roiRead === null ? null : roiCapProblem(req.roi, roiRead);
        if (capProblem) blocked.push(`ROI目标校验失败：${capProblem}`);
        if (alliance.blocked !== null) blocked.push(alliance.blocked);
        // 新版 /create-ad/overall-product 始终展示 AIGC 字段（async__384 mod 25445 display:"visible"），不再由 qianchuan-product-roi2-aigc-default-open 隐藏
        const aigcFeature = isCreateAd ? true : facts.aigcFeature;
        const aigc = aigcDecision({ requested: req.aigc, feature: aigcFeature, officialOrSelf: pairReads.some((r) => r.found && r.officialOrSelf) });
        if (aigc.blocked !== null) blocked.push(aigc.blocked);

        // ---- the body ------------------------------------------------------------------------------------------------------------------------------------
        const decided = {
            autoAweme: flags.inAutoAwemeMaterial, deleteProductMaterials: materialsFlag(flags),
            shippingInsuranceMode: shipping === null ? null : shippingInsuranceMode(shipping.enableOpen), installmentMode: flags.inSmartInstallmentWhiteList ? installmentMode(flags) : null,
            entryTag: entryTagOf(flags.table),
        };
        const creativeSources = isCreateAd ? Object.fromEntries(req.pairs.map((pair, i) => [`${pair.productId}:${pair.awemeUid}`, pairReads[i].awemeName ?? ''])) : undefined;
        let body = null;
        if (bodyReady) {
            body = buildOverallProductBody({
                aavid: account.aavid, formPath, costItems: alliance.costItems, ...(creativeSources === undefined ? {} : { creativeSources }),
                pairs: req.pairs.map((pair, i) => ({ ...pair, ...(pairReads[i].channel === undefined ? {} : { channelInfo: pairReads[i].channel }) })),
                products: products.map((p) => ({ id: p.id, tags: p.tags })),
                budgetUnits: req.budget.units, roi: req.roi, schedule: req.schedule, qcpx: QCPX_MODES[req.qcpx], name: req.name, aigc: aigc.value, ...decided,
            }).body;
        }
        // A target without a request is always a blocked one (nothing to send); this is the guard that says so should a later change break that.
        if (body === null && blocked.length === 0) throw new Error('plan-create-overall-product: no request could be built and no reason was recorded (nothing has been sent)');

        const created = { adId: null, orderId: null };
        pause = pauses ? makePauseAfterCreate({ t, site, account, ctx, execute: opts.execute, kind: 'overall', created, idsOf: createdIds, planKey: PLAN_KEY, name: req.name }) : null;
        let lookup = null; // how a plan was found without an id from the answer: { by: 'name', found: n, where }
        let lastRow = null; // the last read-back row: the plan's facts and where it is listed
        const sent = { aigc: aigc.value, autoAweme: decided.autoAweme, costItems: alliance.costItems };
        const plans = [{
            id: PLAN_KEY, current: '(not created yet)', desired: req.name, noChange: false,
            ...(blocked.length ? { blocked } : {}),
            previewDetail: blocked.length ? `blocked: ${blocked.join('; ')}; nothing would be sent` : `would create the plan "${req.name}" (${req.pairs.length} pair(s))`,
            alsoRequested: expectationsOfOverall(req, sent, { listings: deferred ? 'deferred' : 'own' }),
        }];
        const evidence = body === null ? null : evidenceOf(formPath);
        // What the result shows of the request is made BEFORE the send: after a write went out nothing here may throw (hideAccount walks the data, it never re-reads JSON text).
        const shown = body === null ? null : hideAccount(body, account.aavid);
        const effects = platformEffects();
        // The way back of the plan this run makes: the pause and the delete with its name guard. A preview prints it with the id a run has only after the create's answer as a placeholder; a target that is
        // blocked creates nothing, and a run whose create left no usable id prints none (the lookup by name finds the plan, and the loud lines say where).
        const wayBackFor = (id) => ({
            pause: `qianchuan plan-switch --id ${id} --to off`,
            delete: `qianchuan plan-delete --id ${id} --from ${shellWord(req.name)} (a delete: it cannot be undone)`,
        });
        const caveats = caveatsOf({
            flags, aigc, roiRead, roiWarningText: roiRead === null ? null : roiWarning(req.roi, roiRead), schedule: req.schedule, pauses: pause !== null,
            nowMs: (typeof ctx.now === 'function' ? ctx.now : Date.now)(), alliance, roi: req.roi,
        });
        // What a reader of stderr needs BEFORE the create is sent, not after the effects have happened.
        if (opts.execute && body !== null && blocked.length === 0) {
            ctx.note?.(`note: evidence grade ${evidence.grade} for this request (${evidence.basis}).`);
            for (const e of effects) ctx.note?.(`note: ${e}`);
            for (const c of caveats) ctx.note?.(`note: ${c}`);
            ctx.note?.(`note: not known: ${NOT_KNOWN[0]}`);
        }
        if (pause !== null && body !== null && blocked.length === 0) pause.announce();
        // (a create the platform REFUSED applied nothing: the lookup by name after it does not wait for a plan that is not coming)
        const watched = watchRefusal(() => sendWrite(t, site, buildSignedPost(account, PATHS.create, body)));
        // Without --pause-after-create nobody else speaks for the plan the create may have made: a window for a signal from the moment the request is handed over (the pause option has its own,
        // pause-after-create.mjs), closed again when the platform's no proves nothing exists and when the run is over.
        const openWindow = () => {
            if (unregister !== null) return;
            unregister = onInterrupt(({ write } = {}) => {
                try { (write ?? ((text) => process.stderr.write(text)))(createInterruptLine({ name: req.name, adId: created.adId })); } catch { /* the terminal is gone */ }
            });
        };
        const sendCreate = pause !== null ? watched.send : async () => {
            openWindow();
            try {
                return await watched.send();
            } catch (err) {
                if (err?.kind === 'refused' || err?.sent === false) closeWindow();
                throw err;
            }
        };
        // The plan may exist and nothing names it: said once, before the lookup by name asks anything (or, for a wall or a lost login that ends the run before any lookup, after the run).
        let saidMayBeOn = false;
        const sayMayBeOn = () => {
            if (saidMayBeOn || pause !== null) return;
            saidMayBeOn = true;
            ctx.note?.(planMayBeOnLine(req.name));
        };
        const day = () => beijingDate(0);
        let roiBeforeSend = null; // what the ROI suggestion read right before the send gave: { available, roi2UpperBound | reason }
        let productHolds = null; // the plans that already list a product of this create, by product: plansHolding of the snapshot of the send
        let beforeSend = null; // the six plan listings, read as the last thing before the send: what the read-back compares the listings after the create with
        // A read of the listings that FAILS after the create (a platform error, a wall, the login gone, a lost connection): the error passes on as it is — the write base turns it into the row's detail, the exit
        // code and the stop — but the plan's detail and what the reads before it had shown stay in the result: the rounds and where the read stopped, the comparison on the last read of each listing (flagged
        // unfinished; a plan gone from a snapshot whose reads were all complete is still named, and the alarm still said), the advice. This never throws: the error that passes on is the read's.
        const keepWhatWasRead = (planFacts, hold, id) => {
            try {
                const placement = placementSoFar(hold, id);
                if (placement === null) return;
                const otherPlans = { ...comparePlans(beforeSend, placement.snapshot, { exceptId: id }), complete: false };
                lastRow = { ...planFacts, placement, otherPlans };
                const alarm = otherPlansAlarm(otherPlans);
                if (alarm !== null) ctx.note?.(alarm);
            } catch { /* the partial result is a convenience; the error of the read is what passes on */ }
        };
        const verifyCreate = async () => {
            let id = created.adId;
            const fromAnswer = id !== null; // (else the plan is found by its exact name: the long-wait note says which)
            if (id === null) {
                if (!watched.flag.refused) sayMayBeOn();
                const found = await findPlanByName(t, account, req.name, { day: day(), pause: ctx.sleep, refused: () => watched.flag.refused });
                lookup = { by: 'name', found: found.ids.length, where: found.where };
                if (found.ids.length !== 1) return new Map();
                [id] = found.ids;
                created.adId = id;
            }
            const planFacts = await readOverallPlan(t, account, id);
            if (deferred) {
                lastRow = { ...planFacts, placement: DEFERRED_TO_BATCH, otherPlans: DEFERRED_TO_BATCH };
                return new Map([[PLAN_KEY, lastRow]]);
            }
            // (the listings that are not complete are read again after the waits of LISTING_LAG_WAITS_MS, through the run's own sleep; the first wait past the shared ones is announced on stderr)
            const hold = {};
            // what the long-wait note may say, when it is said (the fourth wait): where the id comes from, whether the plan is another one, the pause, the baseline, the reads so far
            const known = () => ({
                id, name: req.name, fromAnswer, otherName: typeof planFacts.name === 'string' && planFacts.name !== req.name ? planFacts.name : null,
                pauseOption: pause !== null, planSwitch: planFacts.switch, baselineCount: beforeSend === null ? null : beforeSend.planCount, record: typeof hold.read === 'function' ? hold.read().record : null,
            });
            let placement;
            try {
                // `settleByCount` (the batch of 商品乘方 plans asks for it; no flag of this command's own): a listing that holds the rows it held before the send plus the plan just made is the whole list although its total
                // lags — that lag is not waited for (create-listings-overall.mjs readListingsPatiently, `expected`)
                const expected = opts.settle !== undefined && beforeSend !== null ? expectedRowsOf(beforeSend, 1) : null;
                placement = await readPlacement(t, account, id, { day: day(), pause: listingsPause(ctx, known), hold, expected });
            } catch (err) {
                keepWhatWasRead(planFacts, hold, id);
                throw err;
            }
            // what each listing holds now is what the next target of a batch expects its own baseline to hold
            if (opts.settle !== undefined) opts.settle.afterRows = rowsOfSnapshot(placement.snapshot);
            // the plans that were listed just before the send, against the plans listed now: the one irreversible side effect of this create falls on them
            const otherPlans = comparePlans(beforeSend, placement.snapshot, { exceptId: id });
            lastRow = { ...planFacts, placement, otherPlans };
            const alarm = otherPlansAlarm(otherPlans);
            if (alarm !== null) ctx.note?.(alarm);
            return new Map([[PLAN_KEY, lastRow]]);
        };
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'ad/create', attempts: () => writeAttempts(t),
            describeRequest: () => ({ method: 'POST', path: PATHS.create, query: accountQuery(account), body }),
            preSendCheck: async () => {
                const reason = submitGateRefusal(await readSubmitGates(t, account, { page: 'product', facts }), facts);
                if (reason) return { reason };
                const again = await readPairsRoiSuggestion(t, account, { pairs: req.pairs, roi: req.roi, graph: suggestionGraph, costItems: alliance.costItems });
                const problem = roiCapProblem(req.roi, again);
                if (problem) return { reason: `ROI目标校验失败：${problem}` };
                // a read the platform refuses is no cap (the page carries on): said, not left to look like a check that passed
                roiBeforeSend = again.available === true ? { available: true, roi2UpperBound: again.roi2UpperBound ?? null } : { available: false, reason: again.reason };
                if (again.available !== true) {
                    ctx.note?.(`note: the ROI suggestion read right before the send gave no suggestion (${again.reason}): the cap was not checked then, the goal was last checked against the cap of the read before (${roiRead?.available ? roiRead.roi2UpperBound ?? 'none' : 'none'}).`);
                }
                // the product picker, read again for each pair
                const refused = await reconsultOverallPicker(t, account, picker);
                if (refused !== null) return { reason: refused };
                // the six plan listings of the account: the LAST read before the send. A plan this create deletes or changes can only be noticed afterwards by comparing with what was listed now, so a send
                // that could not have that comparison (a listing not read to its end) is not made.
                if (deferred) {
                    // the batch read the six listings once, complete and without a plan in two tables, before its first send, and compares them once after its last create
                    beforeSend = opts.listings.baseline;
                } else {
                    // (`settle` — the batch of 商品乘方 plans gives one, no flag of this command's own: the rows each listing held when the target before this one was read back; a listing that holds exactly them and whose total
                    // merely lags is a complete read, as the read after that create took it, so this run does not refuse to send for a lag the batch did not wait out)
                    beforeSend = await readPlanListings(t, account, { day: day(), expected: opts.settle?.baselineRows ?? null });
                    // (read ONCE and not waited for: a send that cannot be compared afterwards is not made — and a total that is smaller than its rows, the platform's lag after a recent write, is said, so that the
                    // run is repeated a minute later instead of the listing being taken for complete)
                    const open = incompleteWords(beforeSend, 'just before the send');
                    if (open !== null) {
                        const lag = lagWords(beforeSend);
                        return { reason: `${open}; whether the create deletes or changes another plan could not be seen afterwards, so nothing was sent${lag === null ? '' : ` (${lag})`}` };
                    }
                    // one plan in two tables of the baseline (a move between two of its reads): the listings are no basis for the comparison after the create
                    const doubled = duplicatesIn(beforeSend);
                    if (doubled.length > 0) {
                        return { reason: `the plan listings just before the send hold a plan in two tables at once: ${duplicateWords(doubled)}; a move between two reads does that, and the listings are then no basis for the comparison after the create, so nothing was sent - run again in a minute` };
                    }
                }
                // The plans that already list a product of this create, whatever their 抖音号 (the picker found the pairs free, so they are plans it does not hold the pair for): not a block — the platform's rule
                // for them is not known — but recorded, as the evidence of what the platform does to them, and said before the send.
                productHolds = plansHolding(beforeSend, req.productIds);
                for (const [productId, holders] of Object.entries(productHolds)) {
                    if (holders.length === 0) continue;
                    ctx.note?.(`note: product ${productId} is already listed in ${nPlans(holders.length)}: ${holders.map((h) => h.id).join(', ')}. The picker found the pair free, so these are plans the picker does not hold the pair for (another 抖音号, or a kind it does not flag); `
                        + 'whether the platform treats the product as held by them is not known; the comparison after the create shows what happens to them.');
                }
                return null;
            },
            send: pause === null ? sendCreate : pause.guardSend(sendCreate),
            parse: (data, o) => parseCreateAnswer(data, o, created),
            verify: pause === null ? verifyCreate : pause.verifyAfterPause(verifyCreate),
            readValue: (row) => row.name,
            restorable: false, maxTargets: 1,
        });
        // A wall or a lost login ended the run before any lookup: the plan may exist all the same.
        if (outcome.platformWrites > 0 && created.adId === null && !watched.flag.refused) sayMayBeOn();
        // Only the answer can say this, so only now: a create whose answer named an orderId but no plan the run could identify has no adId to print a way back for.
        if (created.adId === null && (created.orderId !== null || created.orderIdUnreadable === true)) {
            ctx.note?.('note: the answer named an orderId but no plan id the run could read, so there is no way back to print: find the plan in the 商品乘方 table (qianchuan uni-campaigns --scene overall) by its name before pausing or deleting it.');
        }
        const paused = pause === null ? null : await pause.finish(outcome);
        const run = paused === null ? outcome : paused.run;
        const advice = lastRow === null ? [] : readBackAdvice(lastRow, created.adId, [...new Set(req.pairs.map((p) => `${p.productId}:${p.awemeUid}`))].sort(), req.name);
        // The id the answer named belongs to a plan with another name: it is not the plan this run made, and a way back printed for it would point at somebody else's plan.
        const namedOther = lastRow !== null && typeof lastRow.name === 'string' && lastRow.name !== req.name;
        if (advice.length) run.notes = [...(run.notes ?? []), ...advice];
        return finishWrite({
            site, command: 'plan-create-overall-product', execute: opts.execute, run, ctx,
            extra: {
                plan: {
                    name: req.name, pairs: req.pairs, products: req.productIds, bid: req.bid, budgetYuan: req.budget.yuan, budgetUnits: req.budget.units, roi: req.roi,
                    schedule: req.schedule, qcpx: req.qcpx, aigc: { requested: req.aigc, sent: aigc.value },
                    allianceCost: { requested: req.allianceCost, enabled: alliance.enabled, costItems: alliance.costItems }, note: req.note,
                },
                created: created.adId === null && created.orderId === null && created.orderIdUnreadable !== true ? null
                    : { adId: created.adId, orderId: created.orderId, ...(created.orderIdUnreadable === true ? { orderIdUnreadable: true } : {}) },
                account: {
                    form: formPath,
                    flags: {
                        inMultiAwemeWhiteList: flags.inMultiAwemeWhiteList, inAutoAwemeMaterial: flags.inAutoAwemeMaterial, isAutoPullAwemeDefaultOn: flags.isAutoPullAwemeDefaultOn,
                        hitCommissionFreeUpgrade: flags.hitCommissionFreeUpgrade, graph: flags.graph, materialsFlag: decided.deleteProductMaterials, aigcFeature: facts.aigcFeature, table: flags.table, educationSurvey: flags.educationSurvey,
                        create_ad_migrate_product: flags.create_ad_migrate_product, inStarOrAllianceWhiteList: flags.inStarOrAllianceWhiteList,
                        allianceRoiGuardV1: flags.allianceRoiGuardV1, allianceRoiGuardV2: flags.allianceRoiGuardV2, allianceDefaultEnabled: flags.allianceDefaultEnabled,
                    },
                },
                decisions: {
                    enableAigcCreative: {
                        requested: req.aigc, sent: aigc.value, feature: aigcFeature, officialOrSelf: pairReads.some((r) => r.found && r.officialOrSelf),
                        reads: isCreateAd ? '/create-ad/overall-product always displays the AIGC field (async__384 mod 25445); get-aweme-list-v2 action 11 authTypes of the pairs' : 'user/info abInfo qianchuan-product-roi2-aigc-default-open (version 1); get-aweme-list-v2 action 11 authTypes of the pairs',
                        neverSeen: 'no native request of the page was captured: both true and false are requests the page can send; --aigc off ran twice for real (2026-10-10, accepted both times), true / auto / omit never, so which value a prefilled form sends is not known',
                    },
                    overallROICostItems: {
                        requested: req.allianceCost, allianceCostEnabled: alliance.enabled, sent: alliance.costItems,
                        inStarOrAllianceWhiteList: flags.inStarOrAllianceWhiteList, allianceDefaultEnabled: flags.allianceDefaultEnabled, anyAllianceTalent,
                        because: alliance.reason,
                    },
                    autoAwemeMaterial: { sent: decided.autoAweme ? false : null, because: 'get-whitelist inAutoAwemeMaterial' },
                    deleteProductMaterials: { sent: decided.deleteProductMaterials ? false : null, because: 'get-whitelist: the page\'s tH over uni_material_unlimited, overall_product_multi_material_pair_relaxation, overall_product_multi_unlimit_material' },
                    smartShippingInsuranceMode: { sent: decided.shippingInsuranceMode, because: 'get-whitelist inSmartShippingInsuranceWhiteList; GetSmartShippingInsuranceSwitch' },
                    smartInstallmentMode: { sent: decided.installmentMode, because: 'get-whitelist inSmartInstallmentWhiteList; smart_installment_default_on_white_list' },
                    goodsDirectPay: {
                        inCreateBody: false, invokedByCli: false,
                        because: '「为店铺开启货款直投升级版」在 /create-ad/overall-product 中仅作为建单成功后的 onCreateSuccess 短信弹窗钩子（async__384 mod 93592），不在 ad/create 请求体中，CLI 绝不触发',
                    },
                    entryTag: { sent: decided.entryTag, table: flags.table, because: 'get-whitelist: any of pmc_overall_list_v2, isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI, create_ad_migrate_product, create_ad_migrate_live is true, or user/info: the A/B variable qianchuan-chengfang-education-survey is on version 1 → the React 乘方 table, whose 新建 button opens the form with aavid alone (no tag); else the Vue table, which tags the visit' },
                    channelInfo: req.pairs.flatMap((pair, i) => (pairReads[i].channel === undefined ? [] : [{ productId: pair.productId, awemeUid: pair.awemeUid, channelInfo: pairReads[i].channel }])),
                },
                reads: {
                    accountFacts: facts, submitGates: gates,
                    roiCap: roiRead === null ? null : {
                        available: roiRead.available, roi2UpperBound: roiRead.roi2UpperBound, suggestedGoal: roiRead.ecpRoi2Goal, graph: suggestionGraph, costItems: alliance.costItems, ...(roiRead.available ? {} : { reason: roiRead.reason }),
                        ...(roiBeforeSend === null ? {} : { beforeSend: roiBeforeSend }),
                    },
                    pairs: req.pairs.map((pair, i) => {
                        const row = pairReads[i];
                        const product = productOf(pair.productId);
                        const delivery = deliveryTypes.find((d) => d.productId === pair.productId);
                        return {
                            productId: pair.productId, awemeUid: pair.awemeUid, productFound: product.found, deliverable: product.deliverable, tagCount: Array.isArray(product.tags) ? product.tags.length : 0,
                            rowFound: row.found, official: row.official, self: row.self, allianceTalent: row.allianceTalent, disabled: row.disabled, disableReasons: row.disableReasons, ineligible: row.ineligible ?? null,
                            deliveryFlagged: delivery === undefined ? null : delivery.flagged.length,
                        };
                    }),
                    picker: picker.report,
                    planListings: { beforeSend: listingsReport(beforeSend), ...(deferred ? { readByBatch: true } : {}), productHolds },
                    nameTaken, dangerWords: dangerWords.length, ...(lookup ? { lookup } : {}),
                    ...(shipping === null ? {} : { shippingSwitch: shipping }),
                },
                evidence, bodyPreview: shown, blocked, platformEffects: effects, caveats, notKnown: NOT_KNOWN,
                wayBack: namedOther ? null : created.adId !== null ? wayBackFor(created.adId) : (!opts.execute && blocked.length === 0 ? wayBackFor('<adId>') : null),
                readBack: lastRow === null ? null : {
                    scene: lastRow.scene, adlabScene: lastRow.adlabScene, multiAweme: lastRow.multiAweme, noAweme: lastRow.noAweme, autoAwemeMaterial: lastRow.autoAwemeMaterial, costItems: lastRow.costItems,
                    pairs: lastRow.pairs, pairsNamed: lastRow.pairsNamed, switch: lastRow.switch,
                    otherPlans: lastRow.otherPlans,
                    listingReads: lastRow.placement.deferred === true ? null : lastRow.placement.listingReads,
                    placement: lastRow.placement.deferred === true ? { deferred: true } : {
                        inOverall: lastRow.placement.inOverall, overallComplete: lastRow.placement.overallComplete, overallReads: lastRow.placement.overallReads, inUni: lastRow.placement.inUni,
                        uniComplete: lastRow.placement.uniComplete,
                    },
                    advice,
                },
                ...(paused === null ? {} : paused.extra),
            },
        });
    } finally {
        closeWindow();
        pause?.close();
        t.close();
    }
}

