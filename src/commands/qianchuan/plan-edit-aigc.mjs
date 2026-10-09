// `qianchuan plan-edit-aigc`: turn ON the AIGC dynamic creative (AIGC动态创意) of ONE 千川 plan — the 开启AIGC动态创意 suggestion card of the 全域推广 plan table's banners
// (QC-11, the creative setting of an existing plan). It only turns it ON: the banner cards this request is copied from offer ON only. The page does have requests that turn it OFF — the plan drawer's info-bar switch
// (after the confirm "确定放弃启用AIGC动态创意吗？", for a 全店托管 控成本 plan: AdDetailTabs~5.20b825ea.js @5791 / @6297, the same endpoint with EnableAigcCreative false) and the plan edit form's own field — but this
// command sends neither (qianchuan plan-edit-form-aigc --to off is the way back, through the form).
//
// AVAILABILITY (2026-10-01; the four levels, kept apart): (1) registered and previewable — yes; (2) execution path verified OFFLINE against a fake platform that answers only in the shapes the
// page's code reads; (3) real execution authorized — per batch only: the operator approved the second acceptance batch (acceptance run 2, tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run made
// itself, all removed by it), and that is not a standing authorization — any other real run needs a new written agreement (the plan, the change, and a way back, which this command does not have);
// (4) really executed and read back — YES, once, in that batch (its invocation 1 of the batch's eleven, in start order): `--to on` on a future-start 控成本 test plan that the run had made itself with `--aigc off` (and had paused),
// VERIFIED_SUCCESS (acknowledged and read back as on) — the first real AIGC write. The first acceptance run (2026-09-30) could not send it: the plans it made had AIGC on already (NO_CHANGE_NEEDED,
// nothing sent), the 26 plans the account already held read AIGC off but are not to be touched, and the 放量 plans among them read the AIGC permission flag as not allowed (that is all the record says: it does not say the platform refuses every edit of a 放量 plan). The run deleted the plan afterwards; this command
// cannot turn AIGC off. That invocation carried no identity check (identity NOT_CHECKED), and the run kept no whole answers yet: the request as sent and the platform's answer were NOT archived, so nothing
// of this command is evidence grade A — the request is grade B (the page's own code builds it, no native request capture) and the answer is still only what the page's code reads.
//
// THE REQUEST, as the page's own code builds it (bundle store qianchuan, app `qc/uni-pmc`, gfversion 1.0.1.1169, read 2026-09-30; request layer:
// plan-common.mjs): POST /ad/api/creation/uni-prom/batch-update-aigc-creative-status?aavid&gfversion  Content-Type: application/json
//   body  { UpdateAigcCreativeInfos: [{ ID: <plan id>, EnableAigcCreative: true }] }
// Citations: `open_aigc` is a button of the suggestion cards ("建议N") of TWO banners of the plan table, and those are the only two call sites of the wrapper `aB` in the plan TABLE's own code (the plan drawer
// calls the same endpoint through `ZxT` twice more: see A 乘方 PLAN below) (it is not a row action of the table): the 推直播间 banner (index~38.5d245cbc.js @43669 `(0,k.aB)(S.value.id)` — the plan picked in the banner, whose card list is requested for 控成本 only:
// `AvG({ …, MarGoal: LivePromGoods, IsUniPromShop: false, SmartBidType: CUSTOM })` @41745, the plan picked @42237) and the 推商品 全店托管 banner (index~39.697ffb4c.js @49083 `case"open_aigc": (0,g.aB)(L(c, c.AvailableBrotherAdID))`
// with `L=(e,t)=>e.SmartBidType===CUSTOM?e.ID:t` @48342, `c` being the card's AvailableAdInfo; its list request says `IsUniPromShop: true` @47592). SO THE ID DEPENDS ON THE PLAN'S smartBidType: its own id
// for a 控成本 plan, the id of its BROTHER plan (AvailableBrotherAdID, which the plan's detail does not carry) for any other. This command sends the plan's own id, therefore a plan whose
// smartBidType is not 控成本 is BLOCKED here, and so is a plan that is neither 推商品 nor 推直播间 (the two banners' kinds). The function `aB` (index~160.46a67148.js module 64406,
// @39700-40350) shows a confirm dialog titled "确认开启AIGC动态创意吗？" and, on 确认, sends `ZxT({ UpdateAigcCreativeInfos: [{ ID: e, EnableAigcCreative: !0 }] })` (@39945) — ONE plan, ON only,
// and so does this command: `--execute` is that confirmation; `ZxT` is the wrapper `function U(e){return (0,o.ZP)(d.batchUpdateAigcCreativeStatus,"POST",e).then(e=>{if(status_code===0) return
// e.data; toast(e.message||…)})}` (index~162.7d74bb51.js @78862, endpoint @70602 `batchUpdateAigcCreativeStatus:"/ad/api/creation/uni-prom/batch-update-aigc-creative-status"`). The plan
// edit form has its own way to change the same field (`adUpdateInfo.enableAigcCreative`, uni-creation index~96.c258eb5f.js @64130, sent with the whole edit body to
// /ad/api/creation/v1/ad/update): not built by this command, so there is NO way back through it (qianchuan plan-edit-form-aigc --to off is the way, for a 推商品 控成本
// 智能优选 plan on an account whose A/B parameter shows the switch). The account-level switch (`async-batch-update-aigc-creative-switch`) is another
// function, not built.
// A 乘方 PLAN (adlabScene 1, plan-state.mjs `scene` 'overall') has NO such card: both banners request their card lists for AdlabScene Default (0) — the 推商品 全店托管 banner with
// `AvG({ MarGoal: VideoPromGoods, AdlabScene: q_E.Default, IsUniPromShop: true, SmartBidType })` (index~39.697ffb4c.js @47592), the 推直播间 banner with `AvG({ …, MarGoal: LivePromGoods, AdlabScene: q_E.Default,
// IsUniPromShop: false, SmartBidType: CUSTOM })` (index~38.5d245cbc.js @41745) — and the 商品乘方 plan table (index~34.8bde2756.js, component OverallAdList) never calls the card's wrapper: `open_aigc`
// occurs in index~38 and index~39 only, and in the plan table's own code the wrapper `aB` (module 64406) has exactly their two call sites (index~38 @43685, index~39 @49099). The wrapper has TWO MORE call sites in the
// plan DRAWER (the async chunks, read 2026-10-09 with the full page code): the info-bar switch (AdDetailTabs~5.20b825ea.js @5791 / @6297: `ZxT({ UpdateAigcCreativeInfos: [{ ID, EnableAigcCreative }] })`, shown for a
// 全店托管 控成本 plan of either scene, and it reads the permission flag: see STATE below) and the 素材-tab tip (AdDetailTabs~9.e2e72fc3.js @39830: `EnableAigcCreative: true`, mounted while the status filter is AigcCreated and
// `isAigcSupported` — only NO_BID, a cooperator and a 政媒号 are excluded, @46713 — with no scene condition in that file). So on the Vue drawer the same ON request IS page-built for a 乘方 商品自选 plan; this
// account's 乘方 plans are shown in the React drawer, whose 素材 tab is not located in the saved code and whose info-bar item is 全店托管-and-控成本 only (qc-pmc 601.72eee48d6d.js @81167). The saved code therefore does
// not decide whether the page offers AIGC ON for a 乘方 商品自选 plan: a 乘方 plan is BLOCKED here (nothing sent), whatever its AIGC state reads, out of CAUTION — "the page never builds it for a 乘方 plan" is not
// shown, and neither is "the platform refuses it"; a plan whose AIGC is already on needs no write (NO_CHANGE_NEEDED). Its edit page is another one (/uni-creation/overall-product, the multi-抖音号 page for the
// 乘方 plans this account holds), not built here.
// A plan whose detail places it NOWHERE — it carries no adlabScene at all, or one that is neither 0 nor 1 — is BLOCKED the same way (plan-state.mjs unplacedReason): the two banners are the 全域 table's,
// and a 全域 plan's detail carries autoManageCmd.adlabScene 0 (seen live, docs/VALIDATION.md section 36). The page itself reads a row without the field as 全域, because the table it is shown in decides;
// a tool that is given a plan ID has no table to ask, so a detail that does not say 0 leaves open that the plan is one this card was never built for — and nothing is sent on an open question.
// NOT CHECKED: the table has no such action for a plan of the 推商品 商品自选 tab (that setting is in the edit form), and neither the plan's detail nor its list row says which tab a plan is
// in, so this tool cannot keep such a plan out: what the platform does with the request for one was not seen (the result's notes say so whenever a request is described). The one real run
// (2026-10-01, see AVAILABILITY) was on a test plan that plan-create-uni-product had made; which tab the table lists that plan under was not recorded, so it settles nothing here.
//
// THE ANSWER as the page reads it (@39945): `results[0]` — `flag` true is done, `flag` false with an `error` carries the platform's words in `error.errorMessage`. The
// request names one plan and the page reads the first row as that plan's, so a row without an id is attributed to it (a row that names ANOTHER plan by `objId` / `ID` /
// `object.objectId` is not: it acknowledges nobody and is reported as an anomaly); a list of any other length, a flag that is not true / false, or a success that carries an error is
// an anomaly (nothing is accepted). The one real answer (2026-10-01) was not archived, so its shape is still only what the page reads.
//
// STATE and READ-BACK: the detail request `qianchuan campaign-detail` sends (plan-edit-common.mjs readEditState): `autoManageCmd.enableAigcCreative` (a boolean in the captured
// detail; REQUIRED — a missing or non-boolean value is SCHEMA_MISMATCH) and the platform's permission flag `operation.aigcCreativeEditOperation.editable` (a boolean with a
// `msg` in the capture; where it read false the platform gave a reason). The page reads that flag in the plan drawer's info-bar switch (AdDetailTabs~5.20b825ea.js @5865: the switch is
// disabled with the platform's `msg` while it is false) and nowhere in the banner cards this request is copied from: a flag that reads exactly false BLOCKS the plan here, out of caution — the platform's data says it may not be changed — and an absent flag is unknown, not a lock
// (the write is irreversible, so the result's notes say when the flag is absent); a plan that reads as deleted is blocked. The fields an AIGC switch must not disturb (name, budget, budget
// mode and view, bid type, ROI goal, the switch) are compared before and after; the delivery state and modifyTime are expected to move. Not seen: the answer's own shape (the one real
// answer was not archived), the platform's words for a refusal, the HTTP form, what the platform does with the plan's creatives once it is on, which tab a plan is in. A plan whose flag reads true
// has been read since the capture (the plans this project made on 2026-09-30 read true: docs/VALIDATION.md); the flag of the plan that was written on 2026-10-01 was not recorded (the write was not blocked by it).

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import {
    ID_HINT, OUTCOMES_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts,
} from './plan-common.mjs';
import { AIGC_PATH, BID_CUSTOM, answerFlags, flagLock, parseAigcAnswer, readEditState } from './plan-edit-common.mjs';
import { MAR_GOAL_LIVE, MAR_GOAL_PRODUCT, isOverallPlan, unplacedReason } from './plan-state.mjs';

const VALUES = Object.freeze(['on', 'off']);
const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'ecpRoi2Goal', 'adOptType'];
const EXPECT_FIELDS = ['adDeliveryType', 'adDeliveryName', 'modifyTime'];

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/**
 * The availability paragraph of this command's help (plan-edit-common.mjs editAvailability says "never executed", which is true of plan-edit-hours only: plan-edit-schedule was really run on 2026-09-30,
 * see its header, and this command on 2026-10-01): the four levels kept apart, the one real run and what it does and does not make evidence (see AVAILABILITY in the header).
 */
const AIGC_AVAILABILITY = `Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform that answers only in the shapes
the page's code shows. Really executed once, in the second acceptance batch (2026-10-01): on a test plan that batch had made itself with --aigc off, --to on ended VERIFIED_SUCCESS
(acknowledged and read back as on), and the plan was deleted afterwards. That approval covered that batch only: there is no standing authorization, and a new real run needs a new written agreement.
The request and the answer of that run were not archived, so nothing of this command is evidence grade A.
Request-source evidence: the request is grade B (the plan table's banner card code; no native request capture); seenOnTheWire refers to a native-UI request capture, not to this command's real execution.
`;

export const help = `dy qianchuan plan-edit-aigc — turn ON the AIGC dynamic creative of ONE plan (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run, as the page's action does) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --to on              the only value: the banner cards this request is copied from offer ON only (the page's own turn-OFF requests are not sent by this command: see "No way back")
  --from on|off        (optional) the state the plan is approved to be in NOW: a plan that no longer reads it is not written
${AGREEMENT_HELP}${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 开启AIGC动态创意 — a suggestion card ("建议N") of the 推直播间 banner and of the 推商品 全店托管 banner of the 全域推广 plan table (its confirm dialog is titled
"确认开启AIGC动态创意吗？"; running this command with --execute is that confirmation). It is not a row action of the table. One request per run: POST
/ad/api/creation/uni-prom/batch-update-aigc-creative-status { UpdateAigcCreativeInfos: [{ ID, EnableAigcCreative: true }] }. The card sends ID = the plan's own id only for a 控成本 plan; for a plan whose
smartBidType is not 控成本 the card sends the id of the brother plan (AvailableBrotherAdID), which the plan's detail does not carry: such a plan is BLOCKED (FAILED, nothing sent), and so is a plan
that is neither 推商品 (marGoal 1) nor 推直播间 (marGoal 2). So is a 乘方 plan (adlabScene 1, the plans of \`qianchuan uni-campaigns --scene overall\`): both banners request their card lists for
AdlabScene Default (0) (uni-pmc index~39.697ffb4c.js @47592, index~38.5d245cbc.js @41745) and the 商品乘方 plan table never calls the card's wrapper (open_aigc occurs in those two files only); the plan drawer has two
more call sites of the same endpoint (the info-bar switch of a 全店托管 控成本 plan, the 素材-tab tip), and the saved page code does not decide whether the page offers AIGC ON for a 乘方 商品自选 plan, so this command sends
nothing for a 乘方 plan, out of caution (not a recorded rule of the page or the platform); a 乘方 plan whose AIGC already reads on is NO_CHANGE_NEEDED. The plan's scene is read from its detail (state.scene: uni | overall): only a
plan whose detail places it in the 全域 table (scene uni: adlabScene 0, which a 全域 plan's detail carries) is written; a detail that says no scene, one that says a number that is neither 0 nor 1 and one whose
adlabScene is not a whole number cannot place the plan and BLOCK it (a plan whose AIGC already reads on is NO_CHANGE_NEEDED all the same). This command sends only this request: what the platform does to the plan's creatives once AIGC is on is not known and is not read back.
${SCOPE_HELP}NOT CHECKED: the table calls this request from those two banners only (the plan drawer calls it from two more places: see above); for a plan of the 推商品 商品自选 tab the table has no such action (that setting is in the plan's edit form; the drawer's 素材-tab tip is the page's other entry), and neither the
plan's detail nor its list row says which tab a plan is in — so this tool cannot keep such a plan out: the caller names only plans the page offers the card for, and what the platform does with the
request for another plan was not seen. The platform's per-plan flag operation.aigcCreativeEditOperation.editable is read from the detail: a flag that reads false BLOCKS the plan (FAILED, nothing
sent, the platform's reason in the detail), a flag that is absent is unknown and does not block — the page reads operation.aigcCreativeEditOperation only in the plan drawer's info-bar switch (for a 全店托管 控成本
plan), not in the banner cards this request is copied from (this tool treats false as a lock out of caution), and this write cannot be undone by this tool, so the result's notes say when the flag is absent. A plan that reads as deleted is blocked too; a plan whose
AIGC dynamic creative is already on needs no write (NO_CHANGE_NEEDED) except a deleted one.
What this write must not change (name, budget, budget mode and view, bid type, ROI goal, the on/off switch) is compared before and after; the delivery state is expected to move.
The platform decides the rest and answers in its own words. If it says the change is asynchronous (isAsync), nothing is acknowledged by that alone: read the plan again later.
No way back: this command cannot turn AIGC dynamic creative off (qianchuan plan-edit-form-aigc --to off does, through the plan edit form's whole-plan request, for a 推商品 控成本 智能优选 plan on an account whose A/B parameter shows the switch), so the result has no restore entry.
${AIGC_AVAILABILITY}${OUTCOMES_HELP}`;

const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v);
const isValue = (v) => typeof v === 'string' && VALUES.includes(v);

/** The targets of this run: [{ id, to: 'on', from }] from the flags or the agreement (ONE plan); every problem is a usage error (nothing is made yet). */
export function targetsOf(opts) {
    const check = (v, label, { write }) => {
        if (!isValue(v)) throw usageError(`${label} must be "on"${write ? '' : ' or "off"'} (got ${typeof v === 'string' ? JSON.stringify(v.slice(0, 40)) : kindOf(v)})`);
        if (write && v !== 'on') throw usageError(`${label} must be "on": the page turns AIGC动态创意 ON only; turn it off with qianchuan plan-edit-form-aigc --to off (the plan edit form's whole-plan request; only for a 推商品 控成本 智能优选 plan)`);
        return v;
    };
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--to/--from, not both');
        return readAgreement(opts.agreement, { max: 1 }).map((t) => ({
            id: t.id, to: check(t.to, `agreement target ${t.id}: "to"`, { write: true }), from: t.from === null ? null : check(t.from, `agreement target ${t.id}: "from"`, { write: false }),
        }));
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.to === undefined) throw usageError('--to is required: on');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    return [{ id, to: check(opts.to, '--to', { write: true }), from: opts.from === undefined ? null : check(opts.from, '--from', { write: false }) }];
}

/** The request body for this plan: the card's `aB` — `{ UpdateAigcCreativeInfos: [{ ID, EnableAigcCreative: true }] }`. */
export function aigcBody({ id }) {
    if (typeof id !== 'string' || id === '') throw new TypeError('aigcBody: a plan id is needed');
    return { UpdateAigcCreativeInfos: [{ ID: id, EnableAigcCreative: true }] };
}

/** 'on' / 'off' from the detail's boolean. */
export const aigcText = (state) => (state.enableAigcCreative ? 'on' : 'off');

/** Why the plan's state cannot be COMPARED (deleted); these win over "already on". */
export function unsoundReasons(state) {
    return state.deleted ? [`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan's AIGC dynamic creative cannot be changed`] : [];
}

/**
 * Why a plan is blocked for a WRITE (empty: not blocked). The page's banner cards build this request (see the header; the plan drawer builds it too): the cards of the 推商品 全店托管 banner and of the 推直播间
 * banner, so only a plan of those two kinds; and with the plan's OWN id only for a 控成本 plan — for any other plan the card sends the id of its brother plan, which the detail does not
 * carry, so this tool sends nothing for it. Then the platform's own permission flag (false blocks; absent is unknown).
 */
export function blockReasons(state) {
    const reasons = [];
    if (state.marGoal !== MAR_GOAL_PRODUCT && state.marGoal !== MAR_GOAL_LIVE) {
        reasons.push(`the page's cards for this are those of the 推商品 (marGoal ${MAR_GOAL_PRODUCT}) and 推直播间 (marGoal ${MAR_GOAL_LIVE}) banners only (marGoal ${state.marGoal} here): this tool does not send it for another kind of plan`);
    }
    if (isOverallPlan(state)) {
        reasons.push(`the plan is a 乘方 plan (adlabScene ${state.adlabScene}): the two banners this request is copied from request their card lists for AdlabScene Default (0) `
            + '(uni-pmc index~39.697ffb4c.js @47592 for the 推商品 全店托管 banner, index~38.5d245cbc.js @41745 for the 推直播间 banner), and the 商品乘方 plan table (index~34.8bde2756.js) never calls the card\'s wrapper; '
            + 'the plan drawer calls the same endpoint twice more (AdDetailTabs~5.20b825ea.js @5791 / @6297 the info-bar switch of a 全店托管 控成本 plan, AdDetailTabs~9.e2e72fc3.js @39830 the 素材-tab tip), and the saved page code does not decide '
            + 'whether the page offers AIGC ON for a 乘方 商品自选 plan — nothing is sent: this is this tool\'s caution, not a recorded rule of the page or the platform');
    }
    if (typeof state.sceneProblem === 'string') {
        reasons.push(`the plan's scene cannot be read (${state.sceneProblem}): this tool cannot tell whether it is a 乘方 plan, which the page has no AIGC card for, so it sends nothing for it`);
    }
    const unplaced = unplacedReason(state);
    if (unplaced !== null) {
        reasons.push(`the plan cannot be placed in the 全域 table (${unplaced}): the page builds this request from the cards of that table's two banners (uni-pmc index~39.697ffb4c.js @47592, index~38.5d245cbc.js @41745) `
            + 'and a 全域 plan\'s detail carries autoManageCmd.adlabScene 0 (seen live, docs/VALIDATION.md section 36), so this tool cannot tell that the page has this card for this plan and sends nothing for it');
    }
    if (state.smartBidType !== BID_CUSTOM) {
        reasons.push(`the page sends this request with the plan's own id only for a 控成本 plan (smartBidType ${BID_CUSTOM}); smartBidType ${state.smartBidType} here: for such a plan the 推商品 全店托管 banner card sends the id of `
            + 'the plan\'s brother plan (AvailableBrotherAdID: uni-pmc index~39 @49083 `aB(L(c, c.AvailableBrotherAdID))`, `L = (e, t) => e.SmartBidType === CUSTOM ? e.ID : t` @48342), which the plan\'s '
            + 'detail does not carry, and the 推直播间 banner\'s cards are requested for 控成本 plans only — nothing is sent, so the AIGC switch of a plan other than the one the page would address is never asked for');
    }
    const lock = flagLock(state.flags.aigc, 'changing the AIGC dynamic creative');
    if (lock !== null) reasons.push(lock);
    return reasons;
}

/** What the result says whenever a request is described: where the page builds it from, and that the tab of a plan cannot be read. */
const SCOPE_NOTE = 'scope not checked: the table\'s code calls this request from two places only — the 开启AIGC动态创意 card of the 推直播间 banner and that of the 推商品 全店托管 banner (the plan drawer calls it from two more: its info-bar switch and its 素材-tab tip); '
    + 'the table has no such action for a plan of the 商品自选 tab (that setting is in the plan\'s edit form), and neither the detail nor the list row says which tab a plan is in, so this tool cannot keep '
    + 'such a plan out: what the platform does with the request for one was not seen';

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account first.
    checkAccountOption(opts);
    const targets = targetsOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const states = await mapLimit(targets, (target) => readEditState(t, account, target.id, ['aigc']));
        const plans = targets.map((target, i) => {
            const state = states[i];
            const unsound = unsoundReasons(state);
            const current = aigcText(state);
            const noChange = unsound.length === 0 && current === target.to;
            const blocked = noChange ? [] : [...unsound, ...blockReasons(state)];
            return {
                id: target.id, current, desired: target.to, noChange,
                ...(blocked.length ? { blocked } : {}),
                approvedCurrent: target.from === null ? undefined : target.from,
                conflictCheck: async () => aigcText(await readEditState(t, account, target.id, ['aigc'])),
                watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, state[f]])),
            };
        });
        let describedIds = [];
        const request = (accepted) => {
            describedIds = accepted.map((p) => p.id);
            const [p] = accepted;
            return planWriteParts(account, AIGC_PATH, aigcBody({ id: p.id }));
        };
        let answered = null;
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'batch-update-aigc-creative-status',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: async (accepted) => {
                const sent = await sendWrite(t, site, buildPlanWrite(request(accepted)));
                answered = sent.data;
                return sent;
            },
            parse: parseAigcAnswer,
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await readEditState(t, account, p.id, ['aigc'])])),
            readValue: (row) => aigcText(row),
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: false, maxTargets: 1,
        });
        const answer = answerFlags(answered);
        // What a request that is (or would be) made rests on: said once, never for a run that sends nothing.
        const notes = [...(outcome.notes ?? [])];
        if (describedIds.length) {
            notes.push(SCOPE_NOTE);
            for (const s of states) {
                if (describedIds.includes(s.id) && s.flags.aigc.allowed === null) {
                    notes.push(`operation.aigcCreativeEditOperation.editable is absent from the detail of plan ${s.id}: unknown, not a lock (the page reads this flag only in the plan drawer\'s info-bar switch, not in the banner cards this request is copied from), and this write cannot be undone by this tool`);
                }
            }
        }
        if (notes.length) outcome.notes = notes;
        return finishWrite({
            site, command: 'plan-edit-aigc', execute: opts.execute, run: outcome, ctx,
            extra: {
                evidence: describedIds.length ? {
                    grade: 'B', seenOnTheWire: false,
                    basis: 'the 开启AIGC动态创意 card of the plan table\'s banners builds exactly this request for a 控成本 plan (uni-pmc index~38 @43669 / index~39 @49083 → index~160 module 64406 @39957 → wrapper index~162 @78862, endpoint @70602); nothing has been captured on the wire',
                } : null,
                requested: describedIds.map((id) => ({ id, enableAigcCreative: true })),
                ...(answer ? { answer } : {}),
                wayBack: 'none through this tool: qianchuan plan-edit-form-aigc --to off turns it off through the plan edit form\'s whole-plan request (only for a 推商品 控成本 智能优选 plan on an account whose A/B parameter shows the switch; see its help)',
                state: states.map((s) => ({
                    id: s.id, name: s.name, aigc: aigcText(s), delivery: s.adDeliveryName, deleted: s.deleted,
                    aigcEditable: s.flags.aigc.allowed, aigcLockedBecause: s.flags.aigc.because, adlabScene: s.adlabScene, scene: s.scene, sceneProblem: s.sceneProblem,
                })),
            },
        });
    } finally {
        t.close();
    }
}
