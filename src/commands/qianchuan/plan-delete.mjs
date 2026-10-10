// `qianchuan plan-delete`: DELETE 千川 plans — the delete of a plan row in the 全域推广 plan table (QC-07), for 推商品 plans (marGoal 1): the only kind the
// page's own code offers a delete for. A delete is a delete: it is not a pause (that is `plan-switch --to off`) and it CANNOT BE UNDONE.
//
// CURRENT VERIFICATION (2026-10-10): registered; offline regression plus the authorized real runs of docs/VALIDATION.md sections 21, 23, 33, 35, 37, 38, 39, 44, 49 and 51, each on test plans this tool had made itself and each
// read back as deleted (adDeliveryType 4; the first real test, 2026-09-30, deleted one paused 控成本 推商品 plan): one test plan (控成本 and 放量), two plans in one request (section 21), three in one request (section 38),
// two 乘方 test plans in one request with the React table's batch body (section 44), and one 乘方 test plan on its own, twice (sections 49 and 51, 2026-10-10: the plan a 乘方 create had made each time, VERIFIED_SUCCESS both times).
// NOT run for real: a plan with spend, 推直播间 plans (refused by this command), three to ten 乘方 plans in one request, four to ten 全域 plans in one request, the asynchronous path for more than ten plans, a Vue 乘方 table.
// The request-source grade below concerns the native front-end evidence; a successful tool call does not prove a current native UI call site.
// The historical implementation evidence follows (written before any real run: its "not seen" lists are as of 2026-09-29, and the paragraph above is the current state). See docs/QIANCHUAN-CRUD.md for the real execution and cleanup record.
//
// THE REQUEST, as the plan table's own code builds it (bundle store qianchuan, app `qc/uni-pmc`, gfversion 1.0.1.1169, read 2026-09-29;
// the endpoint, the request layer and the answer are described in plan-common.mjs):
//   POST /ad/api/pmc/v1/batch_update_operation?aavid&gfversion      Content-Type: application/json
//   one plan   — the row's 删除 (index~36.c1718432.js @43902 `Q`, and the delete dialog index~31.06859b53.js @60564 `g`):
//                  { objects: [{ objectID: <plan id>, type: 1 }], optType: 3 }      (no isBatch, no pre-check)
//   2–10 plans — the batch bar's 删除 (index~141.620e630c.js @62632 `v`/`p`): { objects: [{ type: 1, objectID }, …], optType: 3, isBatch: true }
//                (more than ten plans: the asynchronous task endpoint batch_delete_ad with `forceAsync`; not offered here).
// optType 3 is the page's OperationType.Delete (index~101 @20499). The page's own answer reading for a delete (index~36 @43902, `rcU` →
// `p` @73944): success is status_code 0 with no failing row (`[ok, failures]`, the first failure's `msg` is shown), the page says "删除成功".
// The 计划清理 tool page reaches the same operation at another path (/ad/ecom/marketing/api/v1/promotion/batch_update_operation) and asks
// `POST /ad/api/creation/v1/ad/preCheckOperation` with optType 3 first; the plan table does neither: it sends the request above straight
// after its confirmation dialog, and so does this command (the dialog is the operator's decision, made by running it with --execute).
//
// WHAT THE PAGE WARNS OF (the delete dialog, index~36 @44779): "删除后不可恢复，请谨慎操作。"; for a 商品自选 plan also "删除商品后，若未在
// 全店托管计划中手动排除，该商品及商品下添加的自选素材会自动加入全店探索范围（素材同步至自选素材范围）；已排除的商品不会自动加入。" — the
// platform moves the plan's products and materials into another plan's scope. This tool reads and changes only the plans you name;
// the result's platformEffects repeats the warning.
//
// STATE and READ-BACK: the detail request `qianchuan campaign-detail` sends (plan-state.mjs). A plan that reads adDeliveryType 4 — the page's
// AdDeliveryType.Delete (index~101 @22599; the list's status filter has a separate "Deleted" entry, 1) — is a deleted plan: the target then
// needs nothing (NO_CHANGE_NEEDED). After the write the same detail is read: `adDeliveryType 4` is "the plan reads as deleted" and only that
// is VERIFIED_SUCCESS. NOT SEEN: what the platform answers for a deleted plan's detail (still the plan with delivery type 4, or a business
// error) — an error answer leaves the target ACCEPTED_UNVERIFIED with the platform's words (the read-back could not confirm the absence); it
// is never guessed to mean "gone". The optional guard --from is the plan's expected NAME: a plan whose name no longer reads it is not deleted
// (STATE_CONFLICT) — a check against a mistyped id, for an operation that cannot be undone.
//
// RESTORE: none (restorable false). The page says "不可恢复"; the platform's recycle behaviour, if any, has not been seen, and re-creating a
// plan is another operation (qianchuan's plan creation), not a way back. What each plan read before is in currentValue (its name).
//
// TWO TEXTS the write base compares: the plan's `current` is its NAME (currentValue; what --from guards, and what the conflict re-read compares) while the read-back
// text is deletionText ('deleted' or 'not deleted (<switch>)'), so a delete the platform accepted and did not apply reads "a later read shows not deleted (on), which is
// neither the previous value (<name>) nor the requested deleted". The verdict is right (ACCEPTED_UNVERIFIED); the sentence can be read as "the state moved somewhere"
// — so a run that shows such a read-back carries a note (NOT_DELETED_NOTE) saying what the two texts are. (The read-back text stays 'not deleted (…)': a plan whose
// NAME is "deleted" must never read back as deleted.)

//
// LIVE (推直播间, marGoal 2) — the delete assessment of the qc-live package, 2026-09-30, from the plan-table app: the page builds NO delete for a live plan, in any of its three action
// lists. The row menu (index~36.c1718432.js @41600-43000, `q`): a live 控成本 row is `["edit","log","overall","effect_diagnoses"]` (plus `transfer_access` for some accounts), a live 放量
// row `["edit","log","overall"]`, and only the 推商品 branch lists `delete`; the plan detail's actions (index~31.06859b53.js @63757) are `["edit","log"]` for a live plan; the batch bar of
// the live table (module 533937) is `{ actions: ["start","pause"] }`. BOTH delete handlers have a live branch — the row's `Q` (@43902: the local "不再提醒" key `uni_prom_live_single_delete`, index~36 @43951)
// and the batch bar's (index~39.697ffb4c.js @79095: `"delete"===e`, key `uni_prom_live_delete` @79147) — that no action list reaches (the live batch bar's actions are start and pause; the
// live row's menu has no delete), and the row's `operation` block has no delete flag at all. What this shows is that the PAGE OFFERS no delete for a live plan; it does not show that the platform
// has none: whether the delete endpoint would accept a live plan (optType 3) was never tried. So `plan-delete` refuses a live plan (below) and the way to stop one is `plan-switch --to off`, a PAUSE.
// One other page exists that deletes plans: the 计划清理 page of the Tools app (index~100.a8a2bbe6.js @27834: `…/cleanup/get-system-disable-zombie-ad`, `…-count`,
// `…/batch-update-system-disable-zombie-ad` and the operation call) — it lists plans the SYSTEM has disabled (zombie plans); which marGoals its list holds is not known (no capture of
// its answer), and it is another request family (Tools API: body account, its own CSRF). It is not built here; the qc-live handoff carries the read-only evidence request.
//
// A 商品乘方 PLAN (adlabScene 1; 2026-10-09, overall-table.mjs): the bodies above are the 全域 table's and the Vue 乘方 table's. THIS account's 乘方 table is the React page (one of the page's seven redirect tests is true: a whitelist flag such as
// pmc_overall_list_v2, or the A/B variable on version 1; the page redirects the 乘方 list and detail to it), whose row delete `n3` (overall-prom/page.eec1419495.js @208412) sends the one-plan body above and whose batch bar `iC` (@103612) sends
// { objects: [{ objectID, type: 1 }, …], optType: 3 } for two to ten plans — objectID first, NO isBatch (more than ten go to batch_delete_ad with forceAsync). A run that holds a 乘方 plan reads the table
// once (overall-table.mjs readOverallTable: the whitelist, and user/info when no flag decides) and builds that body when it is the React page (plan-common.mjs reactOperationBody); a run that also names plans that are not 乘方 plans is then refused (a usage error before any write). A run of 全域 plans
// reads nothing extra and builds what it always built.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { OVERALL_RUN, OVERALL_RUN_LEAD, VUE_TABLE_WHY, VUE_UNRUN, chooseOverallBody, overallHelp, overallTableBlock, unseenWords, viaWords } from './overall-table.mjs';
import {
    ID_HINT, MAX_PLANS, OPERATION_PATH, OPT_TYPES, OUTCOMES_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, availability, buildPlanWrite, operationBody, operationCaller,
    parseOperationAnswer, planWriteParts, reactOperationBody,
} from './plan-common.mjs';
import { MAR_GOAL_LIVE, MAR_GOAL_PRODUCT, addSceneNotes, readPlanState } from './plan-state.mjs';

/**
 * What the note of a run says of its 商品乘方 plans (plan-state.mjs sceneNotes): the page-code place of THIS write in the table the account works in (overall-table.mjs), and what has been run for real
 * on such a plan (OVERALL_RUN). `info` is chooseOverallBody's answer for the run.
 */
export function sceneEntry(info) {
    if (info?.table === 'react') {
        return `this account's 乘方 table is the React page (${viaWords(info)})${unseenWords(info)}: its row delete \`n3\` (overall-prom/page.eec1419495.js @208412) posts { objects: [{ objectID, type: 1 }], optType: 3 } — the body this command `
            + 'sends for one plan — and its batch bar `iC` (@103612) posts the same list for two to ten plans WITHOUT isBatch and with objectID before type: the body this command builds for them on this table (more than ten '
            + `plans go to batch_delete_ad with forceAsync, which this command does not offer); a delete cannot be undone; what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.delete}`;
    }
    return `this account's 乘方 table is the Vue page (${VUE_TABLE_WHY}): the delete this command sends has a page entry there: the 乘方 table\'s 操作 cell (UniOperation, uni-pmc `
        + 'index~31.06859b53.js @61762) lists 删除 for a 推商品 row and opens AdDeleteModal (index~31 @60087), whose confirm posts exactly the one-plan body of this command ({ objects: [{ objectID, type: 1 }], optType: 3 }); '
        + 'its batch bar 删除 (index~34.8bde2756.js @35977 `e6`) goes through PauseAndDeleteBatchModal (index~29.0833b515.js @55669) to the helper the 全域 table\'s batch bar calls (index~141.620e630c.js @61722, '
        + `\`p\` @62712), the request this command sends for two or more plans; ${VUE_UNRUN} — a delete cannot be undone`;
}

/** The value a delete asks for (the base's word for "removed"), and what a plan that is not deleted reads as. */
export const DELETED_TEXT = 'deleted';

export const options = {
    id: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-delete — DELETE plans; this cannot be undone (WRITE: a preview unless --execute)

  --id <id>[,<id>…]    the plans' ids (digits; at most ${MAX_PLANS} per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --from <name>        (optional, with ONE --id) the plan's name as you expect it now: a plan that no longer has this name is not deleted
                       (a check against a mistyped id; with several plans use --agreement)
  --agreement <file>   the written agreement as a JSON file: { "targets": [ { "id": "…", "to": "deleted", "from": "<expected name>" } ] }.
                       "to" must be "deleted"; "from" (optional) is the plan's expected name. Only the plans listed are touched.
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the 删除 of a plan row in the 全域推广 plan table (one plan) or its batch bar 删除 (two to ten plans). It DELETES the plan; it is
not a pause (qianchuan plan-switch --to off pauses) and the page says it cannot be undone ("删除后不可恢复，请谨慎操作。"). This command has no
restore: restorable is false, "restore" is empty and says so; what each plan read before (its name) is in currentValue. One request per run:
POST /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID, type: 1 }], optType: 3 } — for two or more plans the batch bar's shape
{ objects: [{ type: 1, objectID }, …], optType: 3, isBatch: true }. More than ${MAX_PLANS} plans are the page's asynchronous task and are not offered.
Only 推商品 plans (marGoal 1) are deleted here: the page's own code lists 删除 for no other kind (the plan table's row menu, the plan detail's actions and the batch bar offer it for 推商品 plans only); a plan of another kind, 推直播间 included, is BLOCKED (FAILED, nothing sent) and the other plans of the run are deleted as usual; a plan that already reads as deleted needs nothing, whatever its kind.
${SCOPE_HELP}${overallHelp('for one plan the body above (the row delete\'s), for two to ten { objects: [{ objectID, type: 1 }, …], optType: 3 } — objectID before type and NO isBatch — the batch bar `iC` of overall-prom/page.eec1419495.js @103612', OVERALL_RUN.delete)}The plan table asks for no pre-check before a delete (the 计划清理 page does, at another path); the confirmation is yours: nothing is deleted
without --execute.
Other objects: this tool reads and changes only the plans you name. For a 商品自选 plan the page warns that the plan's products and the materials
added under them go into the 全店托管 plan's exploration scope unless excluded there ("自动加入全店探索范围"); the result's platformEffects says so.
Read-back: the plan's detail is read again (the request qianchuan campaign-detail sends). A plan that reads adDeliveryType 4 — the page's
Delete state — is deleted; a plan that already reads so needs nothing (NO_CHANGE_NEEDED). One real deleted test plan returned adDeliveryType 4 on 2026-09-30. If another deleted plan answers an error instead, the plan is ACCEPTED_UNVERIFIED with the platform's words — the absence is never assumed.
${availability('grade B (the plan table\'s own code: the row delete and the batch bar, for 推商品 plans)',
    'deleting one test plan (控成本 and 放量: sections 21, 23, 33, 35, 37, 39), two plans in one request (section 21), three in one request (section 38), two 乘方 test plans in one request with the React table\'s batch body (section 44), and one 乘方 test plan on its own, twice (sections 49 and 51: the plan a 乘方 create had made each time); each read back as deleted, adDeliveryType 4',
    'a plan with spend, a 推直播间 plan (refused by this command), three to ten 乘方 plans in one request, four to ten 全域 plans in one request, the asynchronous path for more than ten plans, a Vue 乘方 table')}${OUTCOMES_HELP}
Live plans (推直播间): the platform's plan table offers no delete for a live plan — its row menu (控成本: edit / log / overall / effect diagnoses; 放量: edit / log / overall), its plan detail (edit / log) and
its batch bar (start / pause) list none — so this command has none for it either: the block above is the assessment, not a gap to fill by guessing. The page's code does hold delete branches for live
plans — the row handler (local key uni_prom_live_single_delete) and the batch bar's (uni_prom_live_delete) — but no action list of the live table reaches either, and whether the delete endpoint would accept a
live plan (optType 3) was never tried: this tool does not try it. The way to stop a live plan is a pause
(qianchuan plan-switch --id <id> --to off). Whether the platform deletes live plans through another entry (the 计划清理 tool page lists system-disabled zombie plans) has not been read.
`;

/** The targets of this run: [{ id, from }] from the flags or the agreement (`from` is the expected plan name or null); every problem is a usage error. */
export function targetsOf(opts) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--from, not both');
        const agreed = readAgreement(opts.agreement, { max: MAX_PLANS });
        for (const t of agreed) {
            if (t.to !== DELETED_TEXT) throw usageError(`agreement target ${t.id}: "to" must be "${DELETED_TEXT}" (this command deletes; a pause is qianchuan plan-switch)`);
        }
        return agreed.map((t) => ({ id: t.id, from: t.from === null ? null : String(t.from) }));
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    const ids = parseIdList(opts.id, { name: 'id', max: MAX_PLANS });
    if (opts.from !== undefined) {
        if (opts.from === '') throw usageError('--from is the plan\'s expected name and cannot be empty');
        if (ids.length !== 1) throw usageError('--from names ONE plan\'s expected name: give it with a single --id, or use --agreement for several plans');
    }
    return ids.map((id) => ({ id, from: opts.from ?? null }));
}

/** What a plan's name reads as (a plan without one has "(no name)"; a number or a boolean is its text). */
export const nameText = (state) => (state.name === null ? '(no name)' : String(state.name));

/** What a read-back shows about the plan, as the value the write asked for: 'deleted', or 'not deleted (<switch>)'. */
export const deletionText = (state) => (state.deleted ? DELETED_TEXT : `not deleted (${state.switch})`);

/** The plan kinds the page names, for the block reason; any other code is "another kind". */
const KIND_NAMES = Object.freeze({ 2: 'a 推直播间 plan' });

/** The note of a run whose read-back showed a plan that is not deleted: what the base's sentence compares (see the header). `observed` are the read-back texts ('not deleted (…)'). */
export const notDeletedNote = (observed) => `${[...new Set(observed)].map((t) => `"${t}"`).join(', ')} is what the read-back showed: the plan's detail does not read as deleted (the text in brackets is its on/off switch); `
    + 'the "previous value" a detail mentions is the plan\'s name (currentValue), not its state — the two are different fields, and the sentence does not say the state moved anywhere else';

/**
 * Why a plan is blocked for a delete, as a list (empty: not blocked): only 推商品 plans (marGoal 1) are offered a delete by the page's own menus (a live plan has delete
 * branches in the handlers, but no action list reaches them). A plan that already reads as deleted is never blocked (it needs nothing).
 */
export function blockReasons(state) {
    if (state.deleted || state.marGoal === MAR_GOAL_PRODUCT) return [];
    const kind = Object.hasOwn(KIND_NAMES, state.marGoal) ? KIND_NAMES[state.marGoal] : 'a plan of another kind';
    // For a live plan the page's code does hold delete branches (the row's and the batch bar's) that no action list reaches: said, so that the block is not read as "the platform has no delete".
    const liveNote = state.marGoal === MAR_GOAL_LIVE
        ? ' (the page\'s delete handlers do have live branches — the row\'s and the batch bar\'s — but no action list of the live table reaches them, and whether the endpoint accepts a live plan was never tried)'
        : '';
    return [`the plan is ${kind} (marGoal ${state.marGoal}) and the page's own code offers 删除 only for 推商品 plans (marGoal 1): its plan table row menu, its plan detail actions `
        + `and its batch bar list 删除 for no other kind${liveNote} — this tool sends a delete only for a plan the page offers one for; `
        + 'a 推直播间 plan can be paused with qianchuan plan-switch --id <id> --to off, but this tool has no delete for it'];
}

/** What a delete does to OTHER objects, in the page's own words (short quotes of its dialog), for the result. */
export function platformEffects() {
    return [
        'A deleted plan cannot be undone (the page: "删除后不可恢复，请谨慎操作。").',
        'For a 商品自选 plan the page adds that its products and the materials added under them go into the 全店托管 plan\'s exploration scope unless they were excluded there ("该商品及商品下添加的自选素材会自动加入全店探索范围"). This tool reads and changes only the plans you name.',
    ];
}

/** How the request of a run is evidenced: B for one plan (the row delete) and for two to ten (the batch bar); never seen on the wire. */
export function evidenceOf(objects, style = 'today') {
    const caller = operationCaller(objects);
    if (style === 'react') {
        return {
            grade: 'B', request: caller, seenOnTheWire: false,
            basis: caller === 'row'
                ? `one plan: the React 乘方 table's row delete builds exactly this (overall-prom/page.eec1419495.js \`n3\` @208412); what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.delete}; no native UI request capture of it exists`
                : `${objects} plans: the React 乘方 table's batch bar builds this shape — objectID before type, no isBatch (overall-prom/page.eec1419495.js \`iC\` @103612); what has been ${OVERALL_RUN_LEAD}: ${OVERALL_RUN.delete}; no native UI request capture of it exists`,
        };
    }
    return {
        grade: 'B', request: caller, seenOnTheWire: false,
        basis: caller === 'row'
            ? 'one plan: the plan table\'s row delete builds exactly this (uni-pmc index~36 @43902, index~31 @60564)'
            : `${objects} plans: the plan table's batch bar builds exactly this shape, with isBatch (uni-pmc index~141 @62632)`,
    };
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
        // A 乘方 plan is written with the body of the table the account works in (overall-table.mjs); a run that mixes 乘方 plans and others is refused under the React table.
        const overall = await chooseOverallBody(t, account, states, { command: 'plan-delete', difference: 'its batch bar lists objectID before type and sends no isBatch, which the 全域 table\'s batch bar does not' });
        const plans = targets.map((target, i) => {
            const state = states[i];
            const blocked = blockReasons(state);
            return {
                id: target.id, current: nameText(state), desired: DELETED_TEXT, noChange: state.deleted,
                ...(blocked.length ? { blocked } : {}),
                approvedCurrent: target.from ?? undefined,
                conflictCheck: async () => nameText(await readPlanState(t, account, target.id)),
            };
        });
        let described = 0; // how many objects the request this run described (and, with --execute, sent) carries
        const request = (accepted) => {
            described = accepted.length;
            const ids = accepted.map((p) => p.id);
            return planWriteParts(account, OPERATION_PATH, overall?.style === 'react' ? reactOperationBody(ids, OPT_TYPES.delete) : operationBody(ids, OPT_TYPES.delete));
        };
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'batch_update_operation',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: (accepted) => sendWrite(t, site, buildPlanWrite(request(accepted))),
            parse: parseOperationAnswer,
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await readPlanState(t, account, p.id)])),
            readValue: deletionText,
            restorable: false, maxTargets: MAX_PLANS,
        });
        // The base compares the plan's NAME (currentValue) with the read-back text: say what the two are when a plan read back as not deleted (see the header).
        const notDeleted = outcome.items.map((it) => it.observedValue).filter((v) => typeof v === 'string' && v.startsWith('not deleted ('));
        if (notDeleted.length) outcome.notes = [...(outcome.notes ?? []), notDeletedNote(notDeleted)];
        addSceneNotes(outcome, states, sceneEntry(overall));
        return finishWrite({
            site, command: 'plan-delete', execute: opts.execute, run: outcome, ctx,
            extra: {
                to: DELETED_TEXT, optType: OPT_TYPES.delete, restorable: false,
                evidence: described > 0 ? evidenceOf(described, overall?.style) : null, platformEffects: platformEffects(),
                ...(overall === null ? {} : { overallTable: overallTableBlock(overall) }),
                state: states.map((s) => ({
                    id: s.id, name: nameText(s), switch: s.switch, adOptType: s.adOptType, marGoal: s.marGoal, delivery: s.adDeliveryName,
                    adDeliveryType: s.adDeliveryType, deleted: s.deleted, kind: s.kind, adlabScene: s.adlabScene, scene: s.scene,
                })),
            },
        });
    } finally {
        t.close();
    }
}
