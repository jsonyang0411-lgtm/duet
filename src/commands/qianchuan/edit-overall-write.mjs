// The run every whole-form plan-edit command shares for a 商品乘方 plan (plan-edit-qcpx, plan-edit-form-aigc, plan-edit-start, plan-edit-products, and plan-edit-schedule for ONE 乘方 plan): read the plan
// the way the multi 乘方 edit page does, build the page's UPDATE body twice — unchanged, and with the one change asked for — refuse unless they differ in exactly the intended places, send it once,
// and read the plan back comparing EVERY field of the answer. Not a command: it exports no `run`; each command module hands its `opts`, `ctx` and a spec to `runFormEdit` (edit-form-write.mjs), which
// calls `runOverallEdit` for a plan whose first read says 乘方. The body is edit-overall-body.mjs's, the reads edit-overall-detail.mjs's, edit-overall-reads.mjs's and the 全域 form's (edit-form-reads.mjs).
// BUILT OFFLINE from the saved page code, NOT RUN FOR REAL: no update request of this flow has ever been sent to a platform.
//
// THE ORDER OF A RUN (the same as the 全域 form's, edit-form-write.mjs; every check before the transport exists is a usage error; nothing is written in a preview):
//   1. the sectional detail (the multi edit page's initialFn). A plan the form cannot be built for — a kind whose builder branch is not copied (edit-overall-body.mjs overallSupportReasons), a field the
//      builder reads that is missing or of another type (SCHEMA_MISMATCH), a plan the platform says cannot be edited — is BLOCKED: FAILED in a run, nothing sent. A plan that already reads the requested
//      value needs no write (NO_CHANGE_NEEDED) unless its value cannot be read.
//   2. the reads of the edit page that reach the body or its save gate: the account's A/B parameters and whitelist, the pre-check (a non-Pass answer BLOCKS here although the page only informs: it is
//      the 全域 form's rule, the page hides what saving would delete from the form), the shop-limit and risk gates (a risk rejection stops the run, exit 76), the 抖音号 lookup of the edit fill (action
//      20: a uid it does not return is a pair the page would drop), the excluded materials, the name check, the ROI suggestion (the cap), and what the command itself needs (the pairs being added).
//   3. the body: the page's form built from all that, UNCHANGED, and the same with the change. Refused when the page's own validators would refuse the unchanged form, when the unchanged form would itself
//      change something the plan holds (the round trip: edit-overall-body.mjs overallRoundTripDrift) or when the two bodies differ anywhere but the intended key paths.
//   4. with --execute: the compare-and-set re-read when --from is given; then, immediately before the send, the command's own last read (spec.overall.preSend) and the plan and its excluded materials once
//      more — a whole-form write built from an older read would undo whatever changed in between. Then ONE POST /ad/api/creation/v1/ad/update, never retried.
//   5. the read-back: adDetailSectional again, patiently, compared path by path with the first read; the intended paths and the ones that change by themselves are set aside (the 乘方 list included), any
//      other changed path makes the outcome CHANGED_WITH_SIDE_EFFECT; keys that appeared are judged as the 全域 form judges them.

import { SITES } from '../../sites.mjs';
import { finishWrite } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { accountQuery } from './common.mjs';
import { readDangerWords, readSubmitGates, submitGateRefusal } from './create-reads.mjs';
import { roiCapProblem } from './create-reads-overall.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { UPDATE_PATH, asSent, onlyNewKeys } from './edit-form-body.mjs';
import { formGaps } from './edit-form-detail.mjs';
import { readBlockMaterials, readEditAccountFacts, readEditPreCheck } from './edit-form-reads.mjs';
import {
    APPEARED_KEYS_WAITS_MS, EVERY_OTHER_FIELD, OUTSIDE_UNI_CREATION, QCPX_DEFAULT_WORDS, appearedKeysPause, parseUpdateAnswer, qcpxDefaultApplies, shownBody,
} from './edit-form-write.mjs';
import {
    buildOverallUpdateBody, judgeOverallDetailChange, overallBodyDifference, overallFormModel, overallReadBackSummary, overallRoundTripDrift, overallSettingsFingerprint, overallSupportReasons, storedNicknameCount,
} from './edit-overall-body.mjs';
import { hideAwemeIds, projectOverallFacts, readSectional } from './edit-overall-detail.mjs';
import { editFlagsOf, readAwemeLookup, readEditRoiSuggestion } from './edit-overall-reads.mjs';
import { readPatiently, watchRefusal } from './read-back.mjs';

/**
 * The 乘方 body as a result shows it: the body that is sent. shownBody (the 全域 form's) masks creativeSource as a placeholder for the 抖音号's nickname, which the 全域 body carries; the 乘方 entry builder
 * sends an empty text there (index~98 @25166), so it is printed as it is (F2 of the fidelity review); the maps keyed by product id are collapsed as shownBody collapses them.
 */
function shownOverallBody(body) {
    const shown = shownBody(body);
    const sent = body?.orderInfo?.createMultiProductsCreative ?? [];
    (shown?.orderInfo?.createMultiProductsCreative ?? []).forEach((entry, i) => {
        const setting = entry?.createCreativeInfo?.creativeSetting;
        const was = sent[i]?.createCreativeInfo?.creativeSetting;
        if (setting && was && Object.hasOwn(was, 'creativeSource')) setting.creativeSource = was.creativeSource;
    });
    return shown;
}

/** The names of the plan's 抖音号 as the edit page's own lookup rows give them (uid -> name). */
const lookupNames = (lookup) => Object.fromEntries(Object.entries(lookup?.rows ?? {}).filter(([, r]) => typeof r.name === 'string' && r.name !== '').map(([uid, r]) => [uid, r.name]));

/** The one note about the stored nickname (never the nickname itself): how many entries store it, what the page sends, what the read-back shows. */
const nicknameNote = (n) => `${n} creative entr${n === 1 ? 'y stores' : 'ies store'} the 抖音号's nickname as creativeSetting.creativeSource; the multi edit page sends an empty text there on every save (entry builder \`W\`, index~98 @25166: TS({}) gives nickName '') and so does this request; whether the platform keeps it is what the read-back shows (a changed creativeSource is CHANGED_WITH_SIDE_EFFECT, named by its path, never by its value)`;

/** adDeliveryType Delete (plan-state.mjs DELIVERY_DELETED). */
const DELIVERY_DELETED = 4;
/** QcpxMode ACTIVATED. */
const QCPX_ON = 2;

/** What the result says whenever a request is described: which page's form this is, that it was built from the saved code, and what was not seen. */
export const OVERALL_PAGE_NOTE = 'built offline from the saved page code of the multi-抖音号 乘方 edit form (/uni-creation/overall-product-multi?type=edit, index~106 module 16482): no update request of the page\'s own was ever captured; '
    + 'this tool\'s request ran for real on 2026-10-11 on a tool-made paused test plan and the platform accepted it (docs/VALIDATION.md section 52: the end date, the start date, 智能优惠券 on / off, AIGC on / off, a product added / removed, long-term)';

/** How the request of every 乘方 whole-form command is evidenced, field by field (A seen live, B the page's code, C inferred). */
export const OVERALL_FORM_EVIDENCE = Object.freeze({
    grade: 'B',
    seenOnTheWire: false,
    basis: 'page code, two independent readers, byte-identical sketches; no native request captured; never sent to the platform (the multi-抖音号 乘方 edit form, /uni-creation/overall-product-multi?type=edit: '
        + 'its update transformers are cited in edit-overall-body.mjs; the detail answer\'s shape was read live on 2026-10-10, names and kinds only, on three plans)',
    fields: {
        'adDetailSectional request (path, method, body, signature)': 'B — initialSectionalFnLoad, index~95 @49150-50100; the layer\'s signature module 71176',
        'adDetailSectional answer structure': 'A — the live read of 2026-10-10 (names and kinds only, three 乘方 plans)',
        'adId, orderId, orderInfo.adUpdateInfo.adlabScene': 'B — overall-product-roi2-update-order, index~106 @74269',
        'orderInfo.productTagsMap, orderInfo.createMultiProductsCreative, orderInfo.creativeSetting, boundUserID': 'B — the product, materials and 抖音号 fields\' update transformers, index~94 @42331, index~98 @27760, index~101 @34274',
        'orderInfo.adUpdateInfo.* (isMultiAwemeUID, autoAwemeMaterial, blockAwemeUidList, enableAigcCreative, enableStarCreative, deepExternalAction, overallROICostItems, ecpRoi2Goal, budget, scheduleType, startTime, endTime, QCPXMode)': 'B — the fields\' update transformers (edit-overall-body.mjs header)',
        'the 抖音号 lookup, the ROI suggestion, the pre-check and the other reads': 'B — the page\'s requests (edit-overall-reads.mjs header); the shape of the lookup\'s rows A (the live read of 2026-10-10)',
        adName: 'B — OrderNameUpdateOrder, index~95 @19357',
        'query aavid, gfversion; qc-date / qc-key / qc-auth; X-CSRFToken': 'B — request layer module 71176 (create-signing.mjs; the signature itself was reproduced against captured page POSTs)',
        'update answer (status_code 0 and data)': 'B — module 56778 `O`',
    },
});

/** What every 乘方 whole-form request also sends, as the page\'s own save does, and the read-back cannot see the effect of. */
const alwaysSent = (materialsFlag, selfSelect = false) => 'like the page\'s own save, this request also sends, for every pair, an entry that carries only iesCoreUserId, creativeSource "" and hideInAweme (not the enableComment, '
    + `enableCreativeAutoGenerate and creativeCategory the plan\'s creatives show in the detail: the read-back reports a change of those, but after the write), isUserEdit false and ${selfSelect ? 'the pair\'s self-selected videos and titles (empty lists for a pair that has none)' : 'empty material lists'}`
    + `${materialsFlag ? ', and deleteProductMaterials false (the account\'s whitelist makes the page\'s tH hold)' : ''}; the plan-level creativeSetting is { hideInAweme, iesCoreUserId "1" }; `
    + 'what the platform does with materials the detail does not show (AIGC-generated, auto-pulled and 星选 materials) is not read back';

/** The AIGC switch\'s own default on the multi page (module 41090 `L`, on mount): a switch it turns ON by itself when the plan has it off and the switch is not locked. */
export const OVERALL_AIGC_DEFAULT_WORDS = 'every time an operator opens the edit form of a plan whose AIGC is off (the A/B parameter qianchuan-product-roi2-aigc-default-open is version 1 on this account and the switch is not locked: '
    + 'a 官方 or 自运营 抖音号 is chosen or the auto-pull is open; a bubble says "已打开AIGC动态创意开关，保存计划后启用" and the operator can switch it back), until the operator gives it up in the page\'s confirmation '
    + 'with 近30天本计划不再开启 ticked; the page\'s global popup queue (module 58722 `Cn`, remote configuration) also gates it';

/** The help paragraph every command with a 乘方 branch shares: what the branch does, refuses and has never done. */
export const OVERALL_HELP = `乘方 plans (adlabScene 1): a plan whose first read (GET adDetail) says it is a 商品乘方 plan takes the 乘方 branch, built for the multi-抖音号 edit form
(/uni-creation/overall-product-multi?type=edit): the plan is read with that page's own request (POST adDetailSectional), the page's UPDATE body is rebuilt from it (one entry per
product and 抖音号 — a pair —, the cost items, the schedule … as the page's update transformers merge them; edit-overall-body.mjs cites each), built twice (unchanged, and with the
change) and refused unless the two differ in exactly the intended key paths, then sent once (POST /ad/api/creation/v1/ad/update) and read back field by field. Refused before anything is sent, with
the reason (plan-edit-detail shows editForm.reasons): a 仅投商城 plan, a plan with 自动拉取抖音号 open or auto-pulled entries, self-selected materials or titles, excluded materials, the cost item
星选素材, a 放量 or 全店托管 plan, the single-抖音号 form, a plan that names a brother plan (adDetailInfo.roi2BrotherAdInfo.adId: the page's 编辑计划 modal says saving may delete it), a 抖音号 the
edit fill's lookup does not return, a goal above the platform's cap (roi2-goal/batch-get-suggestion), a plan the form would itself change on load (AIGC switched off by the pre-check or by the
page's lock rule). A result prints no 抖音号 id (the project's redaction rule): the pairs of its state carry no id and an index <抖音号#n> — the n-th distinct 抖音号 in the order of plan-edit-detail's
pairs, which prints the ids — stands for it in a path or a note; the pair lists of plan-edit-products (currentValue, desiredValue, observedValue, restore) are the way back and keep them. This branch is built
offline from the saved page code (two independent readers; their sketches give byte-identical bodies); none of the page's own update requests was captured. It ran for real on 2026-10-11 on a
tool-made paused test plan (docs/VALIDATION.md section 52): the platform accepted the end date, the start date, 智能优惠券 on / off, AIGC on / off, a product added / removed and long-term, each read back.
A plan's FIRST save through the form makes the platform add adDetailInfo.goodsPaymentQcpxMode to its detail (set aside as a derived key), and making a plan that has not started long-term moves its
start to today (the command names adDetailInfo.startTime: CHANGED_WITH_SIDE_EFFECT, exit 1). The same evening a plan that already was long-term was edited (智能优惠券 on) and made dated again (the plan's own start
kept), both read back exactly (docs/VALIDATION.md section 56). Never run for real: a plan with two or more pairs before the edit, --pair, --to, and a plan that stores a 抖音号's nickname as
creativeSource (the plans made in the page do; the tool-made test plans stored an empty text). A 全域 plan takes the 全域 form, untouched.
`;

/** The spec of a command with its 乘方 branch: `overall` holds the hooks of the branch, and the run is this file\'s. */
export function withOverall(spec, overall) {
    return { ...spec, overall, runOverall: runOverallEdit };
}

/**
 * The run of a whole-form plan-edit command for a 乘方 plan. The caller (runFormEdit, or plan-edit-schedule for its one 乘方 plan) owns the transport and the account and has read the plan
 * (`before`: { json, facts } of readSectional).
 * `spec.overall` holds: apply(model, target, c) → the model with the change (edit-overall-body.mjs with…); intended(target, c) → { body, required, bodyExact, detail, detailExact }; and optionally
 * currentOf / unsound(facts, target) / desiredOf (else the command\'s), approvedOf(target, facts) (the text --from is compared with the current value as), suggestionPairs(target, facts) (the pairs the ROI
 * suggestion is asked for: those the form holds at 保存), awemeIds(target, c) (the 抖音号 ids of the pairs the command adds: a result prints an index for them, never the id), extraReads(t, account, target, c), blockReasons(target, c), preSend(t, account, target, c), effects(target, c), notes(target, c), alsoRequested(target, c). `c` carries: facts, accountFacts, startUp, flags, lookup, blocks, preCheck, gates, roi, model, extra, today.
 */
export async function runOverallEdit({ opts, ctx, t, account, target, today, spec, before }) {
    const site = SITES.qianchuan;
    const o = spec.overall;
    if (o === undefined || typeof o.apply !== 'function' || typeof o.intended !== 'function') throw new Error(`${spec.command}: the 乘方 branch of this command is missing its apply / intended hooks`);
    const hook = (name) => o[name] ?? spec[name];
    const { facts } = before;
    // what the result will show of the plan, computed now: nothing that can throw is left for after the send
    const shownState = projectOverallFacts(facts, { names: false, awemeIds: false });
    const unsound = [...(facts.adDeliveryType === DELIVERY_DELETED ? [`the plan reads as deleted (adDeliveryType ${DELIVERY_DELETED}); a deleted plan is not edited`] : []), ...hook('unsound')(facts, target)];
    const current = hook('currentOf')(facts);
    const desired = hook('desiredOf')(target, facts);
    const noChange = unsound.length === 0 && current === desired;
    const c = { facts, accountFacts: null, startUp: {}, flags: null, lookup: null, blocks: null, preCheck: null, gates: null, roi: null, model: null, extra: {}, today };
    // The project's redaction rule: a write result prints no 抖音号 id. Wherever a path, a note or a read must tell two 抖音号 apart it names an index, <抖音号#n> (the n-th distinct 抖音号 of the plan, in
    // the order of plan-edit-detail's pairs); the values that are the way back (plan-edit-products' pair lists: currentValue, desiredValue, observedValue, restore) keep the ids, and the request body shown in
    // the result is masked by the write base. The ids of the pairs a command adds come from its hook `awemeIds(target, c)`.
    const hide = (value) => hideAwemeIds(value, [...facts.pairs.map((p) => p.awemeUid), ...facts.boundUserIds, ...(typeof o.awemeIds === 'function' ? o.awemeIds(target, c) : [])]);
    const reads = {};
    const blocked = [];
    let body = null;
    let diff = null;
    let drift = [];
    let want = null;
    if (!noChange) {
        blocked.push(...unsound, ...formGaps(facts));
        const selfSelect = spec.selfSelect === true || o.selfSelect === true;
        const detailReasons = overallSupportReasons(facts, null, { selfSelect });
        blocked.push(...detailReasons);
        if (blocked.length === 0) {
            c.accountFacts = await readEditAccountFacts(t, account, c.startUp);
            c.flags = editFlagsOf(c.startUp, c.accountFacts);
            c.preCheck = await readEditPreCheck(t, account, target.id);
            reads.preCheck = { availableType: c.preCheck.availableType, pass: c.preCheck.pass, authTypeChanged: c.preCheck.authTypeChanged };
            if (!c.preCheck.pass) {
                blocked.push(`the platform's pre-check of an update does not pass (availableType ${c.preCheck.availableType}${c.preCheck.reason ? `: ${c.preCheck.reason}` : ''}): the edit page warns with the reason, or opens "当前计划发生以下变化" — products and materials the platform would DELETE on save, which the page hides from the form (index~19 module 24319, dialog module 94343); this tool does not send a whole-form write the pre-check warns about (stricter than the page, which lets the operator save after the warning)`);
            }
            c.gates = await readSubmitGates(t, account, { page: 'product', facts: c.accountFacts });
            reads.submitGates = c.gates;
            const gate = submitGateRefusal(c.gates, c.accountFacts);
            if (gate) blocked.push(`${gate} (the submit gate of the edit page, module 69043)`);
            c.lookup = await readAwemeLookup(t, account, facts.pairs.map((p) => p.awemeUid));
            reads.awemeLookup = { asked: c.lookup.asked, returned: c.lookup.returned };
            c.blocks = await readBlockMaterials(t, account, target.id, false);
            reads.excludedMaterials = { videos: c.blocks.videos.length, imageSets: c.blocks.atlases.length, grayVideos: c.blocks.grayVideos.length, grayImages: c.blocks.grayImages.length };
            const words = await readDangerWords(t, account, facts.name);
            reads.dangerWords = words.length;
            if (words.length) blocked.push(`请修改“${words[0]}”，否则无法进行下一步 (the name validator checks the plan's name in edit mode too, module 99359; check-text names ${words.length} word(s))`);
            // (the cap the ROI validator holds the goal to is the suggestion for the pairs the form holds at 保存: a command that changes the pairs says which)
            c.roi = await readEditRoiSuggestion(t, account, {
                planId: target.id, deepExternalAction: facts.deepExternalAction, costItems: facts.overallRoiCostItems, pairs: typeof o.suggestionPairs === 'function' ? o.suggestionPairs(target, facts) : facts.pairs,
                roi: facts.ecpRoi2Goal, graph: c.flags.graph,
            });
            reads.roiCap = { available: c.roi.available, roi2UpperBound: c.roi.roi2UpperBound, suggestedGoal: c.roi.ecpRoi2Goal, graph: c.flags.graph, ...(c.roi.available ? {} : { reason: c.roi.reason }) };
            const cap = roiCapProblem(facts.ecpRoi2Goal, c.roi);
            if (cap) blocked.push(`ROI目标校验失败：${cap} (the ROI validator of the multi form makes a goal above the platform's cap an error whatever the flags, index~103 @48506-49543)`);
            blocked.push(...overallSupportReasons(facts, { found: c.lookup.found, blocks: c.blocks, flags: c.flags, selfSelect }).filter((r) => !detailReasons.includes(r)));
            // the form model as the page's initializers and ready reactions leave it: the commands\' reads and blocks (the AIGC lock, the pairs) are judged on it
            if (blocked.length === 0) {
                c.model = overallFormModel(facts, { rows: c.lookup.rows, flags: c.flags, aigcFeature: c.accountFacts.aigcFeature, authTypeChanged: c.preCheck.authTypeChanged, selfSelect });
            }
            if (blocked.length === 0 && typeof o.extraReads === 'function') {
                c.extra = (await o.extraReads(t, account, target, c)) ?? {};
                if (c.extra.report !== undefined) Object.assign(reads, c.extra.report);
            }
            if (blocked.length === 0 && typeof o.blockReasons === 'function') blocked.push(...o.blockReasons(target, c));
            if (blocked.length === 0) {
                const model = c.model;
                const unchanged = buildOverallUpdateBody(model);
                drift = overallRoundTripDrift(facts, unchanged.body, { names: lookupNames(c.lookup) });
                if (drift.length) {
                    blocked.push(`the edit form would itself change what the plan holds — ${drift.join('; ')} — so even the unchanged form is not the plan as it is; this tool does not send a request that changes what was not asked for`);
                } else {
                    const changedModel = o.apply(model, target, c);
                    c.changedModel = changedModel;
                    const changed = buildOverallUpdateBody(changedModel);
                    want = o.intended(target, c);
                    diff = overallBodyDifference(unchanged.body, changed.body, { intended: want.body, required: want.required, exact: want.bodyExact ?? [] });
                    if (diff.problems.length) blocked.push(`internal check failed, nothing is sent: ${diff.problems.join('; ')}`);
                    else body = asSent(changed.body);
                }
            }
        }
    }
    // A target without a request is always a blocked or an unchanged one; this is the guard that says so should a later change break that.
    if (!noChange && body === null && blocked.length === 0) throw new Error(`${spec.command}: no request could be built and no reason was recorded (nothing has been sent)`);

    const detailExclude = want === null ? [] : want.detail;
    const detailExact = want === null ? [] : want.detailExact ?? [];
    // an account whose whitelist keeps it out of the uni-creation app: said (platformEffects, the preview's detail, stderr before a real send), not blocked
    const outside = c.accountFacts !== null && c.accountFacts.inFrozenStarWhiteList !== true && c.accountFacts.uniLiveMigration !== true;
    const plan = {
        id: target.id, current, desired, noChange,
        ...(blocked.length ? { blocked } : {}),
        ...(target.from === null || target.from === undefined ? {} : { approvedCurrent: typeof o.approvedOf === 'function' ? o.approvedOf(target, facts) : target.from }),
        conflictCheck: async () => hook('currentOf')((await readSectional(t, account, target.id)).facts),
        ...(body === null ? {} : {
            watched: { [EVERY_OTHER_FIELD]: overallSettingsFingerprint(before.json.data, detailExclude, detailExact), modifyTime: facts.modifyTime, adDeliveryType: facts.adDeliveryType, adDeliveryName: facts.adDeliveryName },
        }),
        idInRequest: true,
        ...(body !== null && typeof o.alsoRequested === 'function' ? { alsoRequested: o.alsoRequested(target, c) } : {}),
        previewDetail: blocked.length ? `blocked: ${blocked.join('; ')}; nothing would be sent` : noChange ? 'already at the requested value'
            : `would send the whole edit form; it differs from the unchanged form only at ${hide(diff.shown).join(', ')}${outside ? '; this account\'s edit page is probably not the uni-creation form (see platformEffects)' : ''}`,
    };
    const effects = body === null ? [] : [...(outside ? [OUTSIDE_UNI_CREATION] : []), alwaysSent(c.flags.materialsFlag, (spec.selfSelect === true || o.selfSelect === true) && (body.orderInfo?.createMultiProductsCreative ?? []).some((e) => (e?.createCreativeInfo?.proceduralCreative?.videoMaterial?.length ?? 0) + (e?.createCreativeInfo?.proceduralCreative?.titleMaterial?.length ?? 0) > 0)), ...(typeof o.effects === 'function' ? o.effects(target, c) : [])];
    if (opts.execute && body !== null) {
        ctx.note?.(`note: evidence grade ${OVERALL_FORM_EVIDENCE.grade} for this request (${OVERALL_FORM_EVIDENCE.basis}).`);
        for (const e of effects) ctx.note?.(`note: ${hide(e)}`);
    }
    // The read-back's reads: every read of the plan after the write, oldest first, each judged against the read before the write. The clock's zero is the moment the write request ended.
    const readBackReads = [];
    const clock = typeof ctx.now === 'function' ? ctx.now : () => performance.now();
    let answeredAt = null;
    // A write the platform REFUSED applied nothing: its read-back is not waited for (read-back.mjs watchRefusal). What is sent is exactly what it was.
    const sending = watchRefusal(async () => {
        try {
            return await sendWrite(t, site, buildSignedPost(account, UPDATE_PATH, body));
        } finally {
            answeredAt = clock();
        }
    });
    /** The command\'s own last read: a reason to send nothing, or null. */
    const ownLastRead = async () => {
        if (typeof o.preSend !== 'function') return null;
        return (await o.preSend(t, account, target, c)) || null;
    };
    /** The plan and its excluded materials, read once more: a reason to send nothing, or null. */
    const freshnessReads = async () => {
        const again = await readSectional(t, account, target.id);
        const reasons = [];
        if (again.facts.modifyTime !== facts.modifyTime || overallSettingsFingerprint(again.json.data) !== overallSettingsFingerprint(before.json.data)) {
            reasons.push('the plan changed after it was read (its modifyTime or one of its settings moved): the whole-form request was built from the earlier read and would undo that change; nothing was sent — run the command again');
        }
        if (again.facts.editable.allowed === false) reasons.push('the platform now says this plan cannot be edited (operation.editOperation.editable false); nothing was sent');
        if (reasons.length === 0) {
            const blocksAgain = await readBlockMaterials(t, account, target.id, false);
            const now = blocksAgain.videos.length + blocksAgain.atlases.length + blocksAgain.grayVideos.length + blocksAgain.grayImages.length;
            if (now > 0) {
                reasons.push(`the plan has excluded materials now (blockVideoMaterial: ${blocksAgain.videos.length} video(s), ${blocksAgain.atlases.length} image set(s), ${blocksAgain.grayVideos.length + blocksAgain.grayImages.length} gray-excluded; there were none when the form was built): the whole-form request sends none and would clear them; nothing was sent — run the command again`);
            }
        }
        return reasons.length ? reasons.join('; ') : null;
    };
    const outcome = await runWritePlan({
        execute: opts.execute, plans: [plan], idKind: 'adId', endpointName: 'ad/update',
        attempts: () => writeAttempts(t),
        describeRequest: () => ({ method: 'POST', path: UPDATE_PATH, query: accountQuery(account), body: shownOverallBody(body) }),
        preSendCheck: async () => {
            const why = (await ownLastRead()) ?? (await freshnessReads());
            return why === null ? null : { reason: why };
        },
        send: sending.send,
        parse: parseUpdateAnswer,
        verify: async () => {
            await readPatiently(async () => {
                const again = await readSectional(t, account, target.id);
                const judged = judgeOverallDetailChange(before.json.data, again.json.data, detailExclude, detailExact);
                const read = { again, judged, afterSeconds: answeredAt === null ? null : Math.round((clock() - answeredAt) / 100) / 10 };
                readBackReads.push(read);
                return read;
            }, (read) => sending.flag.refused || !onlyNewKeys(read.judged), { pause: appearedKeysPause(ctx), waits: APPEARED_KEYS_WAITS_MS });
            const { again, judged } = readBackReads.at(-1);
            const f = again.facts;
            return new Map([[target.id, {
                value: hook('currentOf')(f), [EVERY_OTHER_FIELD]: overallSettingsFingerprint(again.json.data, detailExclude, [...detailExact, ...judged.derived]), modifyTime: f.modifyTime,
                adDeliveryType: f.adDeliveryType, adDeliveryName: f.adDeliveryName, pairs: pairsText(f), goods: [...new Set(f.goods.map((g) => g.id))].sort().join(','), scheduleType: f.scheduleType, startTime: f.startTime, endTime: f.endTime,
                enableAigcCreative: f.enableAigcCreative,
            }]]);
        },
        readValue: (row) => row.value,
        watchFields: [EVERY_OTHER_FIELD], expectFields: ['modifyTime', 'adDeliveryType', 'adDeliveryName'],
        restorable: true, maxTargets: 1,
    });
    const notes = [...(outcome.notes ?? [])];
    if (typeof hook('restoreAllowed') === 'function') {
        const dropped = [];
        for (const it of outcome.items) {
            if (it.restore && !hook('restoreAllowed')(it.restore, { today })) { dropped.push(it.targetId); it.restore = null; }
        }
        if (dropped.length) {
            outcome.restore = outcome.restore.filter((r) => !dropped.includes(r.targetId));
            notes.push(`no restore entry for ${dropped.join(', ')}: ${hook('restoreNote')}`);
        }
    }
    const described = outcome.request !== undefined;
    if (described) {
        notes.push(OVERALL_PAGE_NOTE);
        const storedNicknames = c.lookup === null ? 0 : storedNicknameCount(facts, lookupNames(c.lookup));
        if (storedNicknames > 0) notes.push(nicknameNote(storedNicknames));
        // the QCPX switch\'s own default (49157 `Y`), which this tool never applies: said when it would have applied to this plan
        if (facts.qcpxMode !== QCPX_ON && qcpxDefaultApplies(c.accountFacts) && !hook('changesQcpx')) {
            notes.push(`the page's QCPX switch turns 智能优惠券 ON by itself ${QCPX_DEFAULT_WORDS}: this request keeps the plan's QCPX as it is`);
        }
        // the AIGC switch\'s own default (module 41090 `L`), likewise: on the multi page the switch is unlocked with a 官方 / 自运营 抖音号 or the auto-pull
        if (facts.enableAigcCreative === false && c.model !== null && c.model.aigc.shown && c.model.aigc.editable && !hook('changesAigc')) {
            notes.push(`the page's AIGC switch turns AIGC动态创意 ON by itself ${OVERALL_AIGC_DEFAULT_WORDS}: this request keeps the plan's AIGC as it is`);
        }
        if (typeof o.notes === 'function') notes.push(...o.notes(target, c));
    }
    if (notes.length) outcome.notes = hide(notes);
    // the last read that came in judges (a read that failed after an earlier one leaves that one standing, and the plan's row says the verification failed)
    const lastRead = readBackReads.at(-1) ?? null;
    return finishWrite({
        site, command: spec.command, execute: opts.execute, run: outcome, ctx,
        extra: {
            evidence: described ? OVERALL_FORM_EVIDENCE : null,
            bodyDiff: diff === null ? null : { changed: hide(diff.shown), paths: diff.paths.length },
            roundTripDrift: drift,
            ...(lastRead === null ? {} : { readBack: hide(overallReadBackSummary(lastRead.judged, detailExclude, detailExact, readBackReads)) }),
            platformEffects: hide(effects),
            reads: hide(reads),
            form: c.accountFacts === null ? null : {
                aigcSwitchShown: c.accountFacts.aigcFeature, startDateEditable: c.accountFacts.uniModifyDeliveryDate,
                uniCreationAccount: !outside,
            },
            state: shownState,
        },
    });
}

/** The pairs of a plan as the text the commands compare: `productId:awemeUid`, sorted, comma-joined. */
export const pairsText = (facts) => [...new Set(facts.pairs.map((p) => `${p.productId}:${p.awemeUid}`))].sort().join(',');
