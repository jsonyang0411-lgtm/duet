// `qianchuan plan-rename`: rename ONE 千川 plan (QC-07). It changes the plan's name and nothing else.
//
// CURRENT VERIFICATION (2026-10-10): registered; offline regression plus the authorized real runs of docs/VALIDATION.md sections 21, 33 and 44, each on test plans this tool had made itself and each read back as
// VERIFIED_SUCCESS (the first real test, 2026-09-30, renamed one paused 控成本 推商品 plan): a rename of one future-scheduled 控成本 test plan (sections 21, 33) and of one 乘方 test plan (section 44). NOT run for
// real: a 放量 plan, a duplicate name or a name with dangerous words (the platform's refusals have not been seen), a plan with spend; a 推直播间 plan is refused by this command.
// The request-source grade below concerns the native front-end evidence; a successful tool call does not prove a current native UI call site.
// The historical implementation evidence follows (written before any real run: its "not seen" lists are as of 2026-09-29, and the paragraph above is the current state). See docs/QIANCHUAN-CRUD.md for the real execution and cleanup record.
//
// THE REQUEST, as the plan table app's own code builds it (bundle store qianchuan, app `qc/uni-pmc`, gfversion 1.0.1.1169, read
// 2026-09-29; the request layer is described in plan-common.mjs — the account is in the query only):
//   POST /ad/api/pmc/v1/ad/name/update?aavid&gfversion      Content-Type: application/json      { ad_id: <plan id>, text: <the new name> }
// Citation: index~162.7d74bb51.js @80567 (module 952289) `function Y(e,t){return ZP(d.updateNamePmc,"POST",{ad_id:e,text:t}).then(e=>{let{status_code:t,
// message:a,data:i}=e||{};return 0===t||(a&&bZ(a),!1)})}` with `updateNamePmc: \`${r.bL}/ad/name/update\`` (@70498; `updateName` is the same
// path spelled out) — re-exported as `sK1` by the aggregator module 819440 (index~142 @11561), which nothing in the store calls except the detail header (the update below). There is
// also a mobile variant at /ad/api/mobile/pmc/v1/ad/name/update (index~142 @30737), not used here. The answer as that wrapper reads it:
// status_code 0 is success and nothing else is read (`data` is not); so an accepted rename acknowledges nobody by itself — the read-back
// decides. An answer whose data.result.flag is false (the shape the historical tool documented for this endpoint, grade C; not seen for
// the current page) or is neither true nor false is treated as an untrustworthy answer, never as a success.
//
// THE NAME RULES: the page's create form (`A` of uni-creation index~95.ad45bf2f.js @19769, the "OrderName" validator; the table's own rename
// UI is not in the store, so its rules are taken to be these): not empty, weighted length at most 100 where a Chinese character or a
// full-width ！，。；：（）？ counts 2 and anything else 1 (`nI` = `e.replace(/[一-鿿！，。；：（）？]/g,"00").length`, shown to the operator
// as "不超过50个字"), no emoji (`jW`, the emoji-regex library; here /\p{Extended_Pictographic}|\p{Emoji_Presentation}/u, an APPROXIMATION THAT ERRS ON THE SIDE OF
// REFUSING: Extended_Pictographic also holds the text-presentation symbols © ® ™ and the like, which the page's library may not match — such a name is refused here
// (and a previous name holding one gets no restore entry, a note says so); the help says it), and
// the page trims what it takes (`(e.value||"").trim()`), so a name with leading or trailing spaces is refused here rather than sent as typed.
// The form also asks the platform whether the name already exists (POST /ad/api/creation/agw/ad/name/isOrderNameExist, "计划名称重复，请修改")
// and whether it holds dangerous words (GET /ad/api/creation/v1/material/check-text); this command asks neither — the platform decides on
// the write and answers in its own words.
//
// STATE and READ-BACK: the detail request `qianchuan campaign-detail` sends (plan-state.mjs): the name, and the fields a rename must not
// disturb (budget, budget mode, bid type, ROI goal, the switch). A plan that reads as deleted is blocked — also when its name already is the requested one: a
// deleted plan is FAILED with the reason, never NO_CHANGE_NEEDED. The delivery state and modifyTime are only reported. Not seen: the answer of this endpoint, a name the platform refuses, a duplicate name, the table's rename UI, the HTTP form.

//
// LIVE (推直播间, marGoal 2) — added 2026-09-30 by the qc-live package: a live plan is REFUSED here (BLOCKED: FAILED, nothing sent; a plan that already has the requested name is
// NO_CHANGE_NEEDED, as for every block that only says "no write is made"). The page never lets an operator rename one: its name cell for a live row shows the 抖音号, not the plan
// (uni-pmc index~29.0833b515.js module 317757 @57053 picks the product name cell for marGoal 1 and the live cell for the rest; the live cell, module 536029 @60418, renders
// `roomInfo.uniqueId` / `.name` / the avatar and a "设置直播规划" link — no plan name, no edit), the live CREATE form has no name field (the page names the plan itself:
// create-body-live.mjs "THERE IS NO NAME FIELD"), the table app's rename wrapper has no caller (above), and the edit form of a live plan is the create form in edit mode whose submit
// transformers are `[rS]` alone (uni-creation index~106.a43cc659.js @34086: `e.isCreate||e.isTransfer?[rE,v.$$,f.Yf]:[rS]`, `rS` = live-r2-update-order, which sends
// { adId, orderId, orderInfo: { creativeType, creativeSetting, deliveryExtra } } and no name — the product edit carries the name in a transformer of its own). This tool did rename a 推商品 plan on 2026-09-30 (grade C, one authorized run); nothing shows the
// endpoint does the same for a live plan and nothing in the page builds that request, so it is not invented. The evidence request that would settle it is in the qc-live
// handoff (open a live plan's edit page read-only and look for a name field).

//
// UPDATE 2026-10-09 (page code saved after the reading above): the wrapper DOES have call sites — in the plan DETAIL's header, in both builds of the detail page. Vue: the info-bar item `e_` (AdDetailTabs~5.20b825ea.js
// @18960) opens module 787579 `edit-name` (AdDetailTabs~16.f832b241.js @26803), which calls `sK1(id, name)` @27539 = index~142 @11561 → the wrapper `Y` of index~162 @80567; React: `es` (qc-pmc 601.72eee48d6d.js
// @21711) posts { ad_id, text } through `K$t` (@21964; async-main.7592535af6.js @237737 = POST /ad/api/pmc/v1/ad/name/update). Both check the name first (its weighted length, emoji, and isOrderNameExist) and post the body
// this command sends, so the request is the page's own for a plan of either table; neither plan TABLE has a rename entry. So the evidence block and the help were corrected the same day: grade B,
// callSiteInStore true, the call sites named (the sentences of the readings above — "which nothing in the store calls", "the table's own rename UI is not in the store" — are as they were written
// before and are overtaken by this paragraph; the differential test of the 乘方 work holds every other byte of a rename's result and normalises the evidence block, see its header).

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { OVERALL_RUN, OVERALL_RUN_LEAD } from './overall-table.mjs';
import { ID_HINT, NAME_PATH, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, availability, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { MAR_GOAL_LIVE, addSceneNotes, readPlanState } from './plan-state.mjs';

/**
 * What the note of a run says of its 商品乘方 plans (plan-state.mjs sceneNotes). Unlike the other plan writes this one has no entry in either plan TABLE; the page renames in the plan DETAIL's header
 * (read in the page code of both builds of the detail, 2026-10-09), and the body is the same in every table, so the note does not depend on the account's 乘方 table and nothing is read for it.
 */
export const SCENE_ENTRY = 'neither plan TABLE has a rename entry; the page renames in the plan DETAIL\'s header, in both builds of that page — Vue detail: AdDetailTabs~16.f832b241.js module 787579 `edit-name` @26803 → '
    + 'index~162 @80567 (the wrapper `Y`: POST /ad/api/pmc/v1/ad/name/update { ad_id, text }); React detail: qc-pmc 601.72eee48d6d.js `es` @21711, which posts { ad_id, text } (K$t @21961, the same endpoint) — so the body of this '
    + 'command is the page\'s own for a 乘方 plan on either table; the page checks the name (its length, emoji, isOrderNameExist) before it posts, which this command does not do (the platform decides); '
    + `what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.rename}`;

/** The page's limit on the weighted length of a plan name (`nI(name) > 100` is refused). */
export const MAX_NAME_WEIGHT = 100;

/**
 * Why a 推直播间 plan is not renamed: what was read about a LIVE plan (the page shows no name for it and builds no rename request, see the header) — not a rule about the tool's
 * requests in general: this same command renames a 推商品 plan with a request the page never builds (grade C, one authorized run), so the reason does not say it sends only page-built ones.
 */
export const LIVE_RENAME_REASON = 'the plan is a 推直播间 plan (marGoal 2): the page names it itself ("<date>_直播全域投放_<time>"), its create form has no name field, its plan table row shows the '
    + '抖音号 instead of a plan name and its edit form carries no name — the page offers no rename of a live plan, and nothing shows that the rename endpoint accepts one, so this tool does not send one';

// Fields a rename must leave alone (a change is CHANGED_WITH_SIDE_EFFECT), and fields whose change is only reported.
const WATCH_FIELDS = ['budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'ecpRoi2Goal', 'adOptType'];
const EXPECT_FIELDS = ['modifyTime', 'adDeliveryType', 'adDeliveryName'];

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-rename — rename ONE plan (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run, as the page renames one) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --to <name>          the new name: not empty, at most 100 in weighted length (a Chinese character or full-width punctuation counts 2, anything
                       else 1 — the page's "不超过50个字"), no emoji, no leading or trailing spaces (the page trims)
  --from <name>        (optional) the name the plan is approved to have NOW: a plan that no longer has it is not renamed
${AGREEMENT_HELP}${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the name of a plan, edited in the plan DETAIL's header (an info-bar item of the Vue detail page, a pencil of the React one; the plan tables have no rename entry). It changes the plan's name
and nothing else. One request per run: POST /ad/api/pmc/v1/ad/name/update { ad_id, text }. Its native request-source evidence is grade B: the header's rename posts it (read in the saved page code, 2026-10-09), no native UI
request capture of it exists. The tool verified this endpoint with authorized renames and independent detail reads: test plans on 2026-09-30 and 2026-10-08 (全域 控成本), and a 乘方 test plan on 2026-10-10 (docs/VALIDATION.md sections 21, 33, 44). The page's own wrapper reads only status_code from the answer, so an accepted rename is confirmed by reading the plan back (the request qianchuan
campaign-detail sends): VERIFIED_SUCCESS only when the name reads as requested. The platform decides duplicates and dangerous words and answers in its own
words; this command asks neither question first (the page's create form and the header's rename do). The header's rename checks the name first (its weighted length, emoji, isOrderNameExist); the tool has verified
accepted renames (sections 21, 33, 44), but duplicate-name and dangerous-word refusals remain unverified. A plan that reads as deleted is blocked (FAILED, nothing sent). What this write must
not change (budget, budget mode, bid type, ROI goal, the on/off switch) is compared before and after; modifyTime and the delivery state are only reported.
A plan that reads as deleted is blocked even when its name already is the requested one (FAILED, not "already at the requested value").
The printed request hides a run of six or more digits inside the name (shown as <digits>); the result's "requested" carries the exact name.
The emoji check is an approximation that errs on the side of refusing: it also refuses the text-presentation symbols such as ©, ® and ™, which the page's own emoji check may accept;
a previous name holding one has no restore entry (a note says so), like any previous name this command would refuse.
${SCOPE_HELP}${availability('grade B (the plan detail\'s header builds exactly this request in both builds of the page: Vue AdDetailTabs~16 `edit-name` → the table app\'s wrapper `Y` (uni-pmc index~162 @80567), React qc-pmc 601 `es` @21711; no native UI request capture)',
    'renaming one future-scheduled 控成本 test plan (sections 21, 33) and one 乘方 test plan (section 44), each VERIFIED_SUCCESS',
    'a 放量 plan, a duplicate name or a name with dangerous words (the platform\'s refusals have not been seen), a plan with spend; a 推直播间 plan is refused by this command')}${OUTCOMES_HELP}${RESTORE_HELP}A name that starts with "(" and ends with ")" has
no restore entry (the write base takes such a text for "no value"); the result's currentValue says what the name was. A previous name this command would itself
refuse (leading or trailing spaces, an emoji, a control character, a weighted length over 100) has no restore entry either, and a note says so: running it would be a
usage error.
Live plans: a 推直播间 plan (marGoal 2) is BLOCKED (FAILED, nothing sent; a plan that already has the requested name is NO_CHANGE_NEEDED): the page shows no name for a live row (its first
column is the 抖音号) and its create form has no name field — the plan is named by the page itself — so no rename of it is built anywhere in the page; the other plans of the run are written as usual.
`;

const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v);
const CJK_OR_FULLWIDTH = /[一-鿿！，。；：（）？]/g;
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}/u;

/** The page's weighted length of a plan name (`nI`): a Chinese character or a full-width ！，。；：（）？ counts 2, anything else 1 (UTF-16 units). */
export const nameWeight = (name) => name.replace(CJK_OR_FULLWIDTH, '00').length;

/**
 * A plan name as this command takes it, or a usage error naming `label`: text, not empty, no leading or trailing whitespace, no control
 * character, weighted length at most 100, no emoji.
 */
export function checkPlanName(value, label) {
    if (typeof value !== 'string') throw usageError(`${label} must be text (got ${kindOf(value)}; write a name made of digits as a string)`);
    if (value === '') throw usageError(`${label} is empty: the page asks for a plan name ("请输入计划名称")`);
    if (value !== value.trim()) throw usageError(`${label} has leading or trailing spaces: the page trims a name, so this command does not send it as typed`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(value)) throw usageError(`${label} holds a control character (a line break, a tab …), which a name typed in the page cannot`);
    if (nameWeight(value) > MAX_NAME_WEIGHT) throw usageError(`${label} is too long: weighted length ${nameWeight(value)} > ${MAX_NAME_WEIGHT} (a Chinese character counts 2; the page says "计划名称长度不超过50个字")`);
    if (EMOJI.test(value)) throw usageError(`${label} holds an emoji: the page refuses it ("禁止输入emoji表情")`);
    return value;
}

/** The targets of this run: [{ id, to, from }] from the flags or the agreement; every problem is a usage error (nothing is made yet). */
export function targetsOf(opts) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--to/--from, not both');
        return readAgreement(opts.agreement, { max: 1 }).map((t) => {
            const to = checkPlanName(t.to, `agreement target ${t.id}: "to"`);
            if (t.from !== null && typeof t.from !== 'string') throw usageError(`agreement target ${t.id}: "from" must be text (the plan's name as it reads now)`);
            if (t.from === '') throw usageError(`agreement target ${t.id}: "from" cannot be empty`);
            return { id: t.id, to, from: t.from };
        });
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.to === undefined) throw usageError('--to is required: the new name');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.from !== undefined && opts.from === '') throw usageError('--from is the name the plan is approved to have now and cannot be empty');
    return [{ id, to: checkPlanName(opts.to, '--to'), from: opts.from ?? null }];
}

/** What a plan's name reads as (a plan without one has "(no name)"; a number or a boolean is its text). */
export const nameText = (state) => (state.name === null ? '(no name)' : String(state.name));

/** Why this command would refuse `name` as a new name (the same checks as --to), or null when it would take it. */
export function refusalOf(name) {
    try {
        checkPlanName(name, 'the previous name');
        return null;
    } catch (err) {
        return err.message;
    }
}

/**
 * The answer of the rename. The page reads only status_code, so nobody is acknowledged by the answer itself (`parseWriteResponse` of an empty
 * object); a data.result.flag that is false, or present and not a boolean, makes the answer untrustworthy (see the header).
 */
export function parseRenameAnswer(data, options) {
    const parsed = parseWriteResponse({}, options);
    const flag = data?.result?.flag;
    const extra = [];
    if (flag === false) extra.push('the answer carries data.result.flag false (the shape the historical tool documented; the page itself reads only status_code)');
    else if (flag !== undefined && flag !== null && flag !== true) extra.push('the answer carries a data.result.flag that is neither true nor false');
    if (extra.length === 0) return parsed;
    return { ...parsed, anomalies: [...parsed.anomalies, ...extra], trustworthy: false };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account first (the whole
    // qianchuan family is tested to refuse a malformed --aavid before anything else).
    checkAccountOption(opts);
    const targets = targetsOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const states = await mapLimit(targets, (target) => readPlanState(t, account, target.id));
        const wanted = new Map(targets.map((target) => [target.id, target.to]));
        const plans = targets.map((target, i) => {
            const state = states[i];
            const current = nameText(state);
            const noChange = !state.deleted && current === target.to;
            return {
                // a deleted plan is blocked whatever its name reads: "already at the requested value" is not said of a plan that cannot be renamed at all
                // (a live plan is refused only when a write would be sent: the block says "no rename is built", it does not make the names incomparable)
                id: target.id, current, desired: target.to, noChange,
                ...(state.deleted ? { blocked: `the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan cannot be renamed` }
                    : state.marGoal === MAR_GOAL_LIVE && !noChange ? { blocked: LIVE_RENAME_REASON } : {}),
                approvedCurrent: target.from ?? undefined,
                conflictCheck: async () => nameText(await readPlanState(t, account, target.id)),
                watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, state[f]])),
            };
        });
        let describedIds = [];
        const request = (accepted) => {
            describedIds = accepted.map((p) => p.id);
            const [p] = accepted;
            return planWriteParts(account, NAME_PATH, { ad_id: p.id, text: wanted.get(p.id) });
        };
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'ad/name/update',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: (accepted) => sendWrite(t, site, buildPlanWrite(request(accepted))),
            parse: parseRenameAnswer,
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await readPlanState(t, account, p.id)])),
            readValue: nameText,
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: true, maxTargets: 1,
        });
        // A restore this command would itself refuse (the name it read before has leading or trailing spaces, an emoji, a control character or a weighted length
        // over 100) is not offered: running it, or an agreement built from it, would be a usage error. The result says so.
        const dropped = [];
        for (const it of outcome.items) {
            const why = it.restore ? refusalOf(it.restore.to) : null;
            if (why !== null) { dropped.push({ id: it.targetId, why }); it.restore = null; }
        }
        if (dropped.length) {
            outcome.restore = outcome.restore.filter((r) => !dropped.some((d) => d.id === r.targetId));
            outcome.notes = [...(outcome.notes ?? []), `no restore entry for ${dropped.map((d) => d.id).join(', ')}: the name it read before is one this command would refuse (${[...new Set(dropped.map((d) => d.why))].join('; ')}); currentValue says what it was`];
        }
        addSceneNotes(outcome, states, SCENE_ENTRY);
        return finishWrite({
            site, command: 'plan-rename', execute: opts.execute, run: outcome, ctx,
            extra: {
                evidence: describedIds.length ? {
                    grade: 'B', seenOnTheWire: false, callSiteInStore: true,
                    basis: 'the plan DETAIL header\'s rename builds exactly this request in both builds of the page (Vue: AdDetailTabs~16.f832b241.js module 787579 `edit-name` @26803 → uni-pmc index~162 @80567 `Y`; '
                        + 'React: qc-pmc 601.72eee48d6d.js `es` @21711 → K$t @21961), read in the saved page code on 2026-10-09; the plan TABLES have no rename entry; '
                        + 'the page\'s other rename path is the plan edit form: the name rides on the whole-plan update (uni-creation index~95 @19404 OrderNameUpdateOrder / UpdateSubmitFn, { adName }); '
                        + 'tool renames were accepted and independently read back on 2026-09-30 and 2026-10-08 (全域 控成本 test plans) and on 2026-10-10 (a 乘方 test plan; docs/VALIDATION.md sections 21, 33, 44); no native UI request capture of the header\'s rename exists',
                } : null,
                requested: describedIds.map((id) => ({ id, name: wanted.get(id), weight: nameWeight(wanted.get(id)) })),
                state: states.map((s) => ({
                    id: s.id, name: nameText(s), switch: s.switch, delivery: s.adDeliveryName, deleted: s.deleted, kind: s.kind, adlabScene: s.adlabScene, scene: s.scene,
                })),
            },
        });
    } finally {
        t.close();
    }
}
