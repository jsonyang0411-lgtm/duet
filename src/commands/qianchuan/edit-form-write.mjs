// The run every whole-form plan-edit command shares (plan-edit-products, plan-edit-form-aigc, plan-edit-qcpx, plan-edit-start): read the plan the way the edit
// page does, build the page's UPDATE body twice — unchanged, and with the one change asked for — refuse unless they differ in exactly the intended places, send
// it once, and read the plan back comparing EVERY field of the answer. Not a command: it exports no `run`; each command module hands its `opts`, `ctx` and a
// spec to runFormEdit. The body is edit-form-body.mjs's, the reads edit-form-detail.mjs's and edit-form-reads.mjs's.
//
// THE ORDER OF A RUN (every check before the transport exists is a usage error; nothing is written in a preview):
//   1. the adDetail read (the edit page's initialFn). A plan the form cannot be built for — a kind whose builder branch is not copied, a field the builder reads
//      that is missing or of another type, a plan the platform says cannot be edited (operation.editOperation.editable false: the page disables 保存) — is
//      BLOCKED: FAILED in a run, nothing sent. A plan that already reads the requested value needs no write (NO_CHANGE_NEEDED) unless its value cannot be read.
//   2. the reads of the edit page that reach the body or its save gate (edit-form-reads.mjs): the account's A/B parameters and whitelist, the pre-check (a
//      non-Pass answer blocks — stricter than the page, which warns that saving deletes products / materials and hides them from the form), the shop-limit and risk gates (create-reads.mjs; a risk rejection stops the run,
//      exit 76), the 抖音号 (its eligibility, the page's own rule: create-body.mjs awemeIneligibleReason), the excluded materials, the name check (check-text),
//      and what the command itself needs (products being added and the product picker's mark of each — product-precheck.mjs —, the brother plan …).
//   3. the body: the page's form built from all that, UNCHANGED, and the same with the change. Refused when the page's own validators would refuse the unchanged
//      form (edit-form-body.mjs formValidatorReasons, inside supportReasons), when the unchanged form would itself change something the plan holds
//      (roundTripDrift) or when the two bodies differ anywhere but the intended key paths (bodyDifference). The preview shows those key paths (`bodyDiff`), never
//      the values of the rest.
//   4. with --execute: the compare-and-set re-read when --from is given; then, immediately before the send, first the command's own last read if it has one (spec.preSend: the
//      picker, for the products being added — up to one request per product), and then the plan is read AGAIN and must hold exactly what the body was built from (modifyTime and
//      every compared setting): a whole-form write built from an older read would undo whatever changed in between. Its excluded materials are read again too (the body sends none
//      and the write would clear one added meanwhile). Those two are the LAST reads before the send, so that nothing slow stands between them and it; a reason from an earlier
//      step ends the check. Then ONE POST /ad/api/creation/v1/ad/update, never retried.
//   5. the read-back: adDetail again, compared path by path with the first read. The paths the change was meant to reach and the ones that change by themselves
//      (edit-form-body.mjs SELF_CHANGING, each with its reason) are set aside; any other changed path makes the outcome CHANGED_WITH_SIDE_EFFECT, and the
//      result's `readBack.unexpected` names them (paths only, never values). KEYS THAT APPEARED (absent in the first read, present now) are told apart, because the first
//      real runs (2026-10-09, docs/VALIDATION.md section 35) called two kinds of them a side effect that was none:
//        - keys the platform derives by itself (edit-form-body.mjs PLATFORM_DERIVED, each with the shape it was seen in and its reason: audienceCoverageCount as digits,
//          creativeSetting.creativeKeywords as an empty list) are set aside as `readBack.derived`, only as keys that appeared;
//        - when the ONLY unexpected paths are other keys that appeared, the plan is read AGAIN after a wait before it is judged (APPEARED_KEYS_WAITS_MS, readPatiently of
//          read-back.mjs; reads only — the write is never repeated, and nothing is waited for after a platform refusal). A read made at once after the write carried a
//          group of four keys that an independent read about 20 s later no longer had. Keys that are gone in a later read are `readBack.transient`, not a side effect.
//        - the verdict is the LAST read's: a value that changed, a key that went, or a key that appeared and is still there after the last read is CHANGED_WITH_SIDE_EFFECT
//          exactly as before (a read that shows such a change is not waited on). `readBack.reads` says how many reads were made, `readBack.readsAfterSeconds` when.
//      The waits are made after the write's interrupt window has closed (write-plan.mjs): a signal in them leaves bin/dy.mjs's generic line and no result, like every
//      patient read-back; the fourth wait, past the three every patient read-back makes, says so once on stderr first.
//
// THE ANSWER as the page reads it (index~105 module 56778 `O`): status_code 0 AND a truthy `data` is a saved form; otherwise "更新失败" with the platform's
// message. A status_code 0 without data, or data naming another plan's adId, is an anomaly (the read-back decides); a non-zero status_code is the platform's
// refusal in its own words (the write base). The first real answers came with the first real updates (2026-10-09, docs/VALIDATION.md section 35): this reading took them for saved forms;
// none is recorded in this repository.

import { sleep } from '../../cdp.mjs';
import { usageError } from '../../errors.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { finishWrite, identityAdvice, makeWriteTransport, readAgreement } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { accountQuery, checkAccountOption } from './common.mjs';
import { awemeIneligibleReason } from './create-body.mjs';
import { readDangerWords, readSubmitGates, submitGateRefusal } from './create-reads.mjs';
import { buildSignedPost } from './create-signing.mjs';
import {
    UPDATE_PATH, aigcSwitchLock, asSent, bodyDifference, buildUpdateBody, derivedWhy, formModel, judgeDetailChange, onlyNewKeys, roundTripDrift, selfChangingWhy, settingsFingerprint,
    supportReasons, under,
} from './edit-form-body.mjs';
import { formGaps, projectFacts, readAdDetail } from './edit-form-detail.mjs';
import { readPlanForEdit } from './edit-overall-detail.mjs';
import { readAwemeById, readBlockMaterials, readEditAccountFacts, readEditPreCheck } from './edit-form-reads.mjs';
import { READ_BACK_WAITS_MS, readPatiently, watchRefusal } from './read-back.mjs';

/** adDeliveryType Delete (plan-state.mjs DELIVERY_DELETED). */
const DELIVERY_DELETED = 4;
/** QcpxMode ACTIVATED. */
const QCPX_ON = 2;
/**
 * The one watched field of the read-back: a digest of every field of the adDetail answer except the intended ones and those that change by themselves
 * (edit-form-body.mjs settingsFingerprint) — when it moved, the result's readBack.unexpected names the paths.
 */
export const EVERY_OTHER_FIELD = 'everyOtherAdDetailField';

/**
 * The waits (ms) between the reads of the read-back that finds KEYS WHICH APPEARED and nothing else: the three every patient read-back makes (read-back.mjs READ_BACK_WAITS_MS: 2.5,
 * 4, 6 s) and a fourth of 10 s — five reads at most, 22.5 s of waiting. Why the fourth: the one transient group seen live (docs/VALIDATION.md section 35) was in the read made at once and
 * gone from an independent read about 20 s later; how long such keys live was never measured, and `readBack.readsAfterSeconds` of the next real run is where it will show. The
 * wait is spent only when keys that nobody declared appeared and nothing else moved: a run whose read-back is clean, changed a value or lost a key reads once.
 */
export const APPEARED_KEYS_WAITS_MS = Object.freeze([...READ_BACK_WAITS_MS, 10000]);
const secondsOf = (waits) => waits.reduce((a, b) => a + b, 0) / 1000;

/**
 * What the run says ONCE on stderr when its read-back goes on past the waits every patient read-back makes — as the first wait of its own (the fourth) begins: up to then it waited what
 * they all wait, from then on the wait is longer, and a run stopped in it (Ctrl-C, a wrapper's timeout) ends with no result. A hint, not a hook: said before the wait, nothing registered,
 * and the result does not carry it (readBack.reads and readsAfterSeconds tell the reads).
 */
export const APPEARED_KEYS_LONG_WAIT_NOTE = `the write was answered, but after ${READ_BACK_WAITS_MS.length + 1} reads of the plan (${secondsOf(READ_BACK_WAITS_MS)} s of waiting) the read-back still shows keys the plan did not `
    + 'have before the write (nothing that was there has changed); the platform may take them away again. '
    + `Reading on — reads only, the write is not sent again: at most ${APPEARED_KEYS_WAITS_MS.length - READ_BACK_WAITS_MS.length} more read${APPEARED_KEYS_WAITS_MS.length - READ_BACK_WAITS_MS.length === 1 ? '' : 's'} `
    + `and ${secondsOf(APPEARED_KEYS_WAITS_MS) - secondsOf(READ_BACK_WAITS_MS)} s more of waiting, ${secondsOf(APPEARED_KEYS_WAITS_MS)} s in all. `
    + 'Stopped now (Ctrl-C), the run ends with no result: the write WAS sent — read the plan (qianchuan plan-edit-detail) before acting, and do not send the write again.';

/**
 * The read-back's pause (readPatiently's `pause`), one per run: ctx.sleep where a test gives one, else a real wait (cdp.mjs; a real run has no ctx.sleep). As the first wait past the shared
 * ones begins (the fourth), it says APPEARED_KEYS_LONG_WAIT_NOTE once through ctx.note.
 */
export function appearedKeysPause(ctx) {
    let begun = 0;
    return (ms) => {
        begun += 1;
        if (begun === READ_BACK_WAITS_MS.length + 1) ctx.note?.(`note: ${APPEARED_KEYS_LONG_WAIT_NOTE}`);
        return (ctx.sleep ?? sleep)(ms);
    };
}

/** What the result says whenever a request is described: which page's form this is, and what was not seen. */
export const PAGE_NOTE = 'page not seen: the plan table\'s 编辑 link for a 商品自选 plan opens /creation/uni-prom-product (uni-pmc index~144 @13786), a page of another app that is not in the bundle store; '
    + 'this request is the one the uni-creation edit form (/uni-creation/product?type=edit) builds, and no request of either has ever been captured';

/**
 * What the result says about an account whose whitelist has neither flag that keeps it in the uni-creation app. The router guard (index~107 @38727) sends such an account
 * from /uni-creation/product to /creation/uni-prom-live unless the URL carries no_redirect, and the plan table's 编辑 link opens /creation/uni-prom-product (the creation
 * app): the page this account really edits in was never seen, and may send another request. Said, not blocked: the read-back of every adDetail field is the guard.
 */
export const OUTSIDE_UNI_CREATION = 'this account\'s whitelist has neither inFrozenStarWhiteList nor uni_live_migration: the uni-creation router sends such an account from /uni-creation/product to /creation/uni-prom-live '
    + '(index~107 @38727, unless the URL carries no_redirect), and the plan table\'s 编辑 link opens /creation/uni-prom-product (the creation app): the page this account really edits in was never seen and may send another request; '
    + 'this request is the uni-creation edit form\'s, and the read-back that compares every adDetail field is the guard';

/** What every whole-form request also sends, as the page's own save does, and the read-back cannot see the effect of. */
const alwaysSent = (uniMaterialUnlimited, selfSelect = false) => (selfSelect
    ? 'like the page\'s own save with 自选素材 chosen, this request also sends uniPromDeleteAllMaterials false and, for every product, a creative that carries the product\'s self-selected videos and titles (empty lists for a product that has none) with iesCoreUserId, creativeSource and hideInAweme'
        + `${uniMaterialUnlimited ? ', and deleteProductMaterials false for every product (the account\'s whitelist has uni_material_unlimited)' : ''}; `
        + 'what the platform does with materials the plan\'s detail does not show (AIGC-generated, auto-pulled and 星选 materials) is not read back'
    : 'like the page\'s own save, this request also sends uniPromDeleteAllMaterials true and, for every product, a 智能优选 stub creative that carries only iesCoreUserId, creativeSource and hideInAweme '
    + '(not the enableComment, enableCreativeAutoGenerate and creativeCategory the plan\'s creatives show in adDetail: the read-back reports a change of those, but after the write)'
    + `${uniMaterialUnlimited ? ', and deleteProductMaterials true for every product (the account\'s whitelist has uni_material_unlimited)' : ''}; `
    + 'what the platform does with materials the plan\'s detail does not show (AIGC-generated, auto-pulled and 星选 materials) is not read back');

/** How the request of every whole-form command is evidenced, field by field (A seen live, B the page's code, C inferred). */
export const FORM_EVIDENCE = Object.freeze({
    grade: 'B',
    seenOnTheWire: false,
    basis: 'the uni-creation 推商品 edit form (index~107 module 56549, ?type=edit) builds this body from the adDetail answer through the update transformers cited in edit-form-body.mjs; no update request of the page\'s own has ever been captured',
    fields: {
        'adDetail request (path, method, query)': 'B — initialFnLoad, index~95 @48151',
        'adDetail answer structure': 'A — one real answer for a 商品自选 控成本 plan (names and types only)',
        'adId, orderId, boundUserID, orderInfo.creativeSetting.iesCoreUserId': 'B — uni-product-update-order, index~107 @35544; AwemeInfoTransformer, index~101 @23456',
        'orderInfo.productChannelMap, orderInfo.productTagsMap': 'B — product UpdateOrder, index~94 @41592 (no answer row with `channel` was ever seen; the page keeps it as an object, `channelInfo.channel`)',
        'orderInfo.adUpdateInfo.deepExternalAction / overallROICostItems / budget / ecpRoi2Goal / scheduleType / startTime / endTime / QCPXMode / uniPromDeleteAllMaterials / enableAigcCreative / enableStarCreative': 'B — the fields\' update transformers (edit-form-body.mjs header)',
        'orderInfo.createMultiProductsCreative': 'B — module 52809 → 9741, stub branch only (智能优选 plans)',
        adName: 'B — OrderNameUpdateOrder, index~95 @19357',
        'query aavid, gfversion; qc-date / qc-key / qc-auth; X-CSRFToken': 'B — request layer module 71176 (create-signing.mjs; the signature itself was reproduced against captured page POSTs)',
        'update answer (status_code 0 and data)': 'B — module 56778 `O`; the first real updates (2026-10-09, docs/VALIDATION.md section 35) were answered and read as saved forms; the answers themselves are not recorded here',
    },
});

/** The help paragraph every whole-form command shares: what one run reads, refuses, sends and reads back. */
export const FORM_HELP = `How the request is made: the plan's edit form is rebuilt as the page builds it — GET /ad/api/creation/v1/ad/adDetail (the edit page's own read) and the page's
other reads that reach the form (user/info, get-whitelist, preCheckOperation, the shop-limit and risk gates, the 抖音号 by id, the excluded materials, the name check) —
first UNCHANGED, then with the change asked for. The run is refused (FAILED, nothing sent) when the plan is not a 推商品 控成本 plan the form can be rebuilt for
(放量, 全店托管 — the edit page itself answers "请求失败，管理全店托管请前往投放管理页面" —, self-selected materials or titles, excluded materials, 综合营销 cost items,
another schedule type; a 乘方 plan is not one of these refusals: it takes the 乘方 branch described below), when a field the form reads is missing or of another type (SCHEMA_MISMATCH), when the platform says the plan cannot be edited
(operation.editOperation.editable false) or its pre-check does not pass, when the page's own validators would refuse to save the unchanged form (an empty, over-long or
emoji name; a day budget or an ROI goal outside the page's number rules and DEFAULT bounds — the bounds the platform's suggestion would set instead are not read), when the
unchanged form would itself change something the plan holds, or when the two bodies differ anywhere but the intended key paths (shown as bodyDiff: paths, no
values). With --execute the plan and its excluded materials are read once more right before the send and must still hold exactly what the form was built from (the
whole-form request sends no excluded material and would clear one added meanwhile); then ONE POST /ad/api/creation/v1/ad/update with the whole form, never retried. The
read-back compares EVERY field of adDetail with the first read: paths that change by themselves (modifyTime, the delivery state, the permission flags, product facts …) are
set aside with their reason, the intended ones are expected, and any other changed path makes the outcome CHANGED_WITH_SIDE_EFFECT (readBack.unexpected names them). A key that
APPEARED (absent before the write, present now) is told apart: the two the platform adds by itself, as seen live (audienceCoverageCount, digits only, and an EMPTY
creativeSetting.creativeKeywords; readBack.derived, each with its reason), are set aside, and when the only unexpected paths are other keys that appeared the plan is read
again after ${APPEARED_KEYS_WAITS_MS.map((ms) => ms / 1000).join(', ')} s at most (reads only; the write is never repeated; nothing is waited for after a refusal) — keys gone from a later read were transient (readBack.transient) and
are no side effect, while a value that changed, a key that went, or a key that appeared and is still there at the last read is CHANGED_WITH_SIDE_EFFECT as before.
readBack.reads and readBack.readsAfterSeconds say how many reads were made and when. A Ctrl-C in those waits ends the run with no result: the write WAS sent, read the plan
(plan-edit-detail) before acting. Page not seen: the plan table's 编辑 link opens /creation/uni-prom-product (another app, not in the bundle store); this is the uni-creation
edit form's request. On an account whose whitelist has neither inFrozenStarWhiteList nor uni_live_migration the uni-creation router sends the browser to /creation/uni-prom-live instead: the run says so
(platformEffects, and on stderr before a real send) and does not block.
Availability: registered and previewable; execution path verified OFFLINE against a fake platform, and executed against the real platform on 2026-10-09 (docs/VALIDATION.md section 35)
on ONE test plan this tool had made itself — a 控成本 商品自选 plan with 智能优选 creatives and one 抖音号 — by each of the four whole-form commands (six updates in all, all accepted by the
platform; two of the read-backs called keys that had appeared a side effect, which is what the read-back paragraph above now tells apart). That approval covered that run only: a new real run
needs a new written agreement. Request grade B (the page's own code; no request of the page's own has ever been captured — seenOnTheWire in the result's evidence means that, not whether this
tool ran it); the adDetail answer's structure is grade A (one real answer, names and types only).
`;

/**
 * The page's own defaults: a switch it turns ON by itself when an operator opens the edit form of a plan that has it off. QCPX (index~8 module 49157 `Y`, on mount): the
 * configuration qcpx_default_open.version is 1 and the whitelist has no qcpx_default_open_offline. AIGC (index~12 module 41090 `L`, on mount): the A/B parameter that shows
 * the switch is version 1 and the switch is not locked for the 抖音号. Both go through the page's global popup queue (module 58722 `Cn`, which remote configuration controls).
 */
export const qcpxDefaultApplies = (accountFacts) => accountFacts?.qcpxDefaultOpenVersion === 1 && accountFacts?.qcpxDefaultOpenOffline !== true;
export const aigcDefaultApplies = (accountFacts, aweme) => accountFacts?.aigcFeature === true && aigcSwitchLock(aweme) === null;
export const QCPX_DEFAULT_WORDS = 'every time an operator opens the edit form of a plan whose QCPX is off (the configuration qcpx_default_open.version is 1 on this account and the whitelist has no qcpx_default_open_offline; '
    + 'a bubble says "已为本计划启用智能优惠券" and the operator can switch it back), until the operator gives it up in the page\'s confirmation with 本计划不再默认开启 ticked; the page\'s global popup queue (module 58722 `Cn`, remote configuration) also gates it';
export const AIGC_DEFAULT_WORDS = 'every time an operator opens the edit form of a plan whose AIGC is off (the A/B parameter qianchuan-product-roi2-aigc-default-open is version 1 on this account and the switch is not locked for the 抖音号; '
    + 'a bubble says "已打开AIGC动态创意开关，保存计划后启用" and the operator can switch it back), until the operator gives it up in the page\'s confirmation with 近30天本计划不再开启 ticked; the page\'s global popup queue (module 58722 `Cn`, remote configuration) also gates it';

/** The answer of ad/update in the structure runWritePlan attributes from: a truthy `data` acknowledges the one plan; anything else is an anomaly. */
export function parseUpdateAnswer(data, options) {
    const expected = options.expectedIds.map(String);
    const anomalies = [];
    // the base hands over the answer's `data` as an object ({} when there is none); what the page tests is the answer's own `data`, so the envelope's is read when there is one
    const own = options.envelope !== null && typeof options.envelope === 'object' && !Array.isArray(options.envelope) ? options.envelope.data : data;
    if (!own) anomalies.push('the answer says status_code 0 but carries no data (the page reads that as a failed update, "更新失败")');
    const named = own !== null && typeof own === 'object' ? own.adId ?? own.adID : undefined;
    if (named !== undefined && named !== null && !expected.includes(String(named))) anomalies.push('the answer names another plan\'s adId than the one that was sent');
    return {
        reportedErrorCount: null, attributedFailures: 0, unattributedFailureCount: 0, unattributedMessages: [], notices: [], hasExplicitFailure: false, hasUnattributedError: false,
        failuresById: new Map(), acknowledgedIds: new Set(anomalies.length ? [] : expected), listPresent: false, listEnumerates: false, contract: options.contract, expectedIds: expected,
        missingIds: [], extraIds: [], duplicateIds: [], anomalies, trustworthy: anomalies.length === 0,
    };
}

/** Every text (and list of texts) under `value` is replaced by a placeholder; numbers and booleans stay. */
const hideAddresses = (value) => {
    if (typeof value === 'string') return '<not printed: an address>';
    if (Array.isArray(value)) return value.map(hideAddresses);
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hideAddresses(v)]));
    return value;
};

/** The body as the result prints it: the 抖音号's nickname (creativeSource) is a placeholder (the write base then does not compare it); everything else as sent. */
export function shownBody(body) {
    const copy = structuredClone(body);
    for (const c of copy?.orderInfo?.createMultiProductsCreative ?? []) {
        const s = c?.createCreativeInfo?.creativeSetting;
        if (s && Object.hasOwn(s, 'creativeSource')) s.creativeSource = '<not printed: the 抖音号\'s nickname>';
        // a self-selected video carries the addresses of its cover and of its file (the file's is signed): they go into the request as the page sends them and into no result
        for (const v of c?.createCreativeInfo?.proceduralCreative?.videoMaterial ?? []) {
            // (a SAVED video is sent with its saved coverImage whole: whatever keys the platform kept there — a uri, a url, a list of addresses — is hidden, the numbers (width, height) stay)
            if (v?.coverImage) v.coverImage = hideAddresses(v.coverImage);
            if (v?.teaParams) v.teaParams = hideAddresses(v.teaParams);
        }
    }
    // The maps keyed by product id: the printout masks every digit run, a key's too, so from two entries on they would collapse into ONE `<digits>` key and show a single
    // entry for several. A placeholder says what they are instead (it stands for whatever was sent there; bodyDiff and state.products name the products).
    for (const name of ['productTagsMap', 'productChannelMap']) {
        const map = copy?.orderInfo?.[name];
        if (map !== null && typeof map === 'object' && Object.keys(map).length >= 2) {
            copy.orderInfo[name] = `<${Object.keys(map).length} entries keyed by product id: the printout masks ids, so they would run together here; bodyDiff and state.products name the products>`;
        }
    }
    return copy;
}

/** How many paths a result lists at most (the rest is counted). */
const MAX_LISTED = 50;

/**
 * The paths that were unexpected or derived in an earlier read of the read-back and are neither in the LAST one: keys that appeared and went again (the platform's short-lived additions).
 * Each with the last read in which it was seen (1-based). `reads` is the list the run made, oldest first, each { judged } (judgeDetailChange).
 */
export function transientPaths(reads) {
    if (reads.length < 2) return [];
    const there = (judged) => new Set([...judged.unexpected, ...judged.derived]);
    const last = there(reads.at(-1).judged);
    const seen = new Map();
    reads.slice(0, -1).forEach(({ judged }, i) => {
        for (const path of there(judged)) if (!last.has(path)) seen.set(path, i + 1);
    });
    return [...seen].map(([path, lastSeenInRead]) => ({ path, lastSeenInRead })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * The read-back's judgement as the result shows it: the intended prefixes the change reached, the paths that changed by themselves (each with its reason), the keys the platform
 * derived (each with its reason), the keys that appeared in an earlier read and were gone from the last (`transient`), and the UNEXPECTED paths of the last read — the ones that make
 * the outcome CHANGED_WITH_SIDE_EFFECT — with how many of them are keys that appeared. Paths only, never values; lists are cut at 50 and counted. `reads` are the reads the run
 * made (oldest first, each { judged, afterSeconds }); `judged` is the last one's.
 */
export function readBackSummary(judged, intended, exact, reads) {
    const reached = [...intended, ...exact].filter((pre) => judged.intended.some((p) => under(p, pre)));
    const transient = transientPaths(reads);
    return {
        compared: 'every field of the adDetail answer, path by path, against the first read; the intended ones, those that change by themselves and the keys the platform derives (only as keys that appeared) are set aside',
        intended: reached,
        selfChanging: judged.selfChanging.slice(0, MAX_LISTED).map((path) => ({ path, why: selfChangingWhy(path) })),
        selfChangingCount: judged.selfChanging.length,
        derived: judged.derived.slice(0, MAX_LISTED).map((path) => ({ path, why: derivedWhy(path) })),
        derivedCount: judged.derived.length,
        transient: transient.slice(0, MAX_LISTED),
        transientCount: transient.length,
        unexpected: judged.unexpected.slice(0, MAX_LISTED),
        unexpectedCount: judged.unexpected.length,
        unexpectedNewKeysCount: judged.newKeys.length,
        reads: reads.length,
        readsAfterSeconds: reads.map((r) => r.afterSeconds),
    };
}

/** One target from an agreement file (exactly one) or from the flags; `parse` turns the agreement's to / from into the command's target. */
export function agreementTarget(opts, flags, parse) {
    if (opts.agreement === undefined) return null;
    const given = flags.filter((f) => opts[f] !== undefined);
    if (given.length) throw usageError(`give --agreement or --${flags.join('/--')}, not both (also given: ${given.map((f) => `--${f}`).join(', ')})`);
    const [t] = readAgreement(opts.agreement, { max: 1 });
    return parse(t);
}

/**
 * The run of a whole-form plan-edit command. `spec`:
 *   command                          the command's name
 *   targetOf(opts, { today })        → { id, change, from (approved current text or null) } — usage errors, before anything is made
 *   currentOf(facts)                 → the value as the command spells it (compared with `desired` and `--from`)
 *   unsound(facts)                   → reasons the value cannot be read (they block even "no change")
 *   desiredOf(target, facts)         → the requested value as text
 *   extraReads(t, account, target, c) (optional) → what the command reads besides the form's own reads (c: { facts, accountFacts, startUp, aweme, today }; startUp holds the two
 *                                      start-up answers, user/info's data and get-whitelist's data, as read); the object it returns becomes c.extra, and its `report` (an object, optional)
 *                                      is merged into the result's `reads`
 *   blockReasons(target, c)          → the page's limits for this change (c also has `extra`)
 *   preSend(t, account, target, c) (optional) → a reason (text) to send nothing, or null: the command's own read immediately before the send, made BEFORE the form's re-reads of the
 *                                      plan and of its excluded materials (they stay the last reads before the send; a reason from this one ends the check, they are not asked then); one that
 *                                      throws stops the run the same way (the write base: "the pre-send check could not complete")
 *   apply(model, target, c)          → the form model with the change
 *   intended(target, c)              → { body, required, bodyExact, detail, detailExact }: key-path prefixes the change may reach in the body (body) and must
 *                                      reach (required), the adDetail prefixes it reaches (detail), and container paths that may change only as themselves (…Exact)
 *   restoreAllowed(entry, { today }) (optional) → false drops a restore entry the command would refuse to write (with `restoreNote`)
 *   effects(target, c) (optional)    → what the page tells the operator before saving (the result's platformEffects, after the two every request carries — the account that
 *                                      does not stay in the uni-creation app, what the page's save also sends; said on stderr before a real send)
 *   changesQcpx / changesAigc (optional) true when the command sets that switch itself (the note about the page's own default for it is then not made)
 *   notes(target, c) (optional)      → notes for the result when a request is described
 *   alsoRequested(target, c) (optional) → other fields the request also sets, checked on the read-back row ({ value, creativeProducts, startTime, … }) before VERIFIED_SUCCESS
 */
export async function runFormEdit(opts, ctx, spec) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account first.
    checkAccountOption(opts);
    const nowMs = typeof ctx.now === 'function' ? ctx.now() : Date.now();
    const today = beijingDate(0, nowMs);
    const target = spec.targetOf(opts, { today });
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        // the write context: the account and, from the tab, the csrftoken cookie the page's request layer copies into X-CSRFToken on every POST (module 71176)
        const account = await qianchuanWriteContext(t, opts);
        // The first read is the 全域 GET adDetail, as ever; a plan whose answer says 乘方 (adlabScene 1) goes on to the multi 乘方 edit form's own read and run (edit-overall-write.mjs), which the
        // command's spec carries (`withOverall`); every other plan is what it was.
        const before = await readPlanForEdit(t, account, target.id);
        if (before.kind === 'overall') {
            if (typeof spec.runOverall !== 'function') throw new Error(`${spec.command}: the plan is a 乘方 plan and this command has no 乘方 branch`);
            return await spec.runOverall({ opts, ctx, t, account, target, today, spec, before });
        }
        const { facts } = before;
        // what the result will show of the plan, computed now: nothing that can throw is left for after the send
        const shownState = projectFacts(facts, { names: false });
        const unsound = [...(facts.adDeliveryType === DELIVERY_DELETED ? [`the plan reads as deleted (adDeliveryType ${DELIVERY_DELETED}); a deleted plan is not edited`] : []), ...spec.unsound(facts)];
        const current = spec.currentOf(facts);
        const desired = spec.desiredOf(target, facts);
        const noChange = unsound.length === 0 && current === desired;
        const c = { facts, accountFacts: null, startUp: {}, aweme: null, extra: {}, today, preCheck: null, gates: null, blocks: null, brother: null };
        const reads = {};
        const blocked = [];
        let body = null;
        let diff = null;
        let drift = [];
        let want = null;
        if (!noChange) {
            blocked.push(...unsound, ...formGaps(facts));
            const kindReasons = [...(before.sceneReason ? [before.sceneReason] : []), ...supportReasons(facts, null, { selfSelect: spec.selfSelect === true })];
            blocked.push(...kindReasons);
            if (facts.editable.allowed === false) {
                blocked.push(`the platform says this plan cannot be edited (operation.editOperation.editable false${facts.editable.reason ? `: ${facts.editable.reason}` : ', no reason given'}): the edit page shows it as 创编异常提示 and disables 保存 (index~105 @49115, module 69043)`);
            }
            if (blocked.length === 0) {
                c.accountFacts = await readEditAccountFacts(t, account, c.startUp);
                c.preCheck = await readEditPreCheck(t, account, target.id);
                reads.preCheck = { availableType: c.preCheck.availableType, pass: c.preCheck.pass, authTypeChanged: c.preCheck.authTypeChanged };
                if (!c.preCheck.pass) {
                    blocked.push(`the platform's pre-check of an update does not pass (availableType ${c.preCheck.availableType}${c.preCheck.reason ? `: ${c.preCheck.reason}` : ''}): the edit page warns with the reason, or opens "当前计划发生以下变化" — products and materials the platform would DELETE on save, which the page hides from the form (index~19 module 24319, dialog module 94343); this tool does not send a whole-form write the pre-check warns about (stricter than the page, which lets the operator save after the warning)`);
                }
                c.gates = await readSubmitGates(t, account, { page: 'product', facts: c.accountFacts });
                reads.submitGates = c.gates;
                const gate = submitGateRefusal(c.gates, c.accountFacts);
                if (gate) blocked.push(`${gate} (the submit gate of the edit page, module 69043)`);
                c.aweme = await readAwemeById(t, account, facts.boundUserIds[0]);
                const why = awemeIneligibleReason(c.aweme);
                if (why) blocked.push(`抖音号校验失败：${why} (the 抖音号 validator of the form, module 26298 / 47489)`);
                c.blocks = await readBlockMaterials(t, account, target.id, c.accountFacts.grayBlockMaterialCancel);
                reads.excludedMaterials = { videos: c.blocks.videos.length, imageSets: c.blocks.atlases.length, grayVideos: c.blocks.grayVideos.length, grayImages: c.blocks.grayImages.length };
                const words = await readDangerWords(t, account, facts.name);
                reads.dangerWords = words.length;
                if (words.length) blocked.push(`请修改“${words[0]}”，否则无法进行下一步 (the name validator checks the plan's name in edit mode too, module 99359; check-text names ${words.length} word(s))`);
                const formReads = {
                    aweme: c.aweme, blocks: c.blocks, aigcFeature: c.accountFacts.aigcFeature, authTypeChanged: c.preCheck.authTypeChanged,
                    uniMaterialUnlimited: c.accountFacts.uniMaterialUnlimited, pureroiFullCutSwitch: c.accountFacts.pureroiFullCutSwitch,
                    selfSelect: spec.selfSelect === true,
                };
                blocked.push(...supportReasons(facts, formReads).filter((r) => !kindReasons.includes(r)));
                if (blocked.length === 0 && typeof spec.extraReads === 'function') {
                    c.extra = (await spec.extraReads(t, account, target, c)) ?? {};
                    if (c.extra.report !== undefined) Object.assign(reads, c.extra.report);
                }
                if (blocked.length === 0) blocked.push(...spec.blockReasons(target, c));
                if (blocked.length === 0) {
                    const model = formModel(facts, formReads);
                    const unchanged = buildUpdateBody(model);
                    drift = roundTripDrift(facts, unchanged.body);
                    if (drift.length) {
                        blocked.push(`the edit form would itself change what the plan holds — ${drift.join('; ')} — so even the unchanged form is not the plan as it is; this tool does not send a request that changes what was not asked for`);
                    } else {
                        const changed = buildUpdateBody(spec.apply(model, target, c));
                        want = spec.intended(target, c);
                        diff = bodyDifference(unchanged.body, changed.body, { intended: want.body, required: want.required, exact: want.bodyExact ?? [] });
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
            ...(target.from === null || target.from === undefined ? {} : { approvedCurrent: target.from }),
            conflictCheck: async () => spec.currentOf((await readAdDetail(t, account, target.id)).facts),
            ...(body === null ? {} : {
                watched: { [EVERY_OTHER_FIELD]: settingsFingerprint(before.json.data, detailExclude, detailExact), modifyTime: facts.modifyTime, adDeliveryType: facts.adDeliveryType, adDeliveryName: facts.adDeliveryName },
            }),
            idInRequest: true,
            ...(body !== null && typeof spec.alsoRequested === 'function' ? { alsoRequested: spec.alsoRequested(target, c) } : {}),
            previewDetail: blocked.length ? `blocked: ${blocked.join('; ')}; nothing would be sent` : noChange ? 'already at the requested value'
                : `would send the whole edit form; it differs from the unchanged form only at ${diff.shown.join(', ')}${outside ? '; this account\'s edit page is probably not the uni-creation form (see platformEffects)' : ''}`,
        };
        const effects = body === null ? [] : [...(outside ? [OUTSIDE_UNI_CREATION] : []), alwaysSent(c.accountFacts.uniMaterialUnlimited, spec.selfSelect === true && body.orderInfo?.adUpdateInfo?.uniPromDeleteAllMaterials === false), ...(typeof spec.effects === 'function' ? spec.effects(target, c) : [])];
        if (opts.execute && body !== null) {
            ctx.note?.(`note: evidence grade ${FORM_EVIDENCE.grade} for this request (${FORM_EVIDENCE.basis}).`);
            for (const e of effects) ctx.note?.(`note: ${e}`);
        }
        // The read-back's reads: every read of the plan after the write, oldest first, each judged against the read before the write ({ again, judged, afterSeconds }). The
        // clock's zero is the moment the write request ended — its answer in hand, or the error that ended the wait for one; ctx.now where a test gives one, else the monotonic clock.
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
        // THE READS IMMEDIATELY BEFORE THE SEND, in this order; a reason from one ends the check (the later ones are not asked).
        //   1. the command's own last read (spec.preSend: the product picker, for the products being added). It can be as long as the plan's product limit (one request per product), and
        //      all it can do is stop the run.
        //   2. the plan and 3. its excluded materials: a whole-form request built from an older read undoes (or clears) whatever changed in between, which is why these two are read at all.
        //      They are therefore the LAST things asked before the send: nothing that takes time stands between them and it.
        /** The command's own last read: a reason to send nothing, or null. */
        const ownLastRead = async () => {
            if (typeof spec.preSend !== 'function') return null;
            return (await spec.preSend(t, account, target, c)) || null;
        };
        /** The plan and its excluded materials, read once more: a reason to send nothing, or null. */
        const freshnessReads = async () => {
            const again = await readAdDetail(t, account, target.id);
            const reasons = [];
            if (again.facts.modifyTime !== facts.modifyTime || settingsFingerprint(again.json.data) !== settingsFingerprint(before.json.data)) {
                reasons.push('the plan changed after it was read (its modifyTime or one of its settings moved): the whole-form request was built from the earlier read and would undo that change; nothing was sent — run the command again');
            }
            if (again.facts.editable.allowed === false) reasons.push('the platform now says this plan cannot be edited (operation.editOperation.editable false); nothing was sent');
            // the body sends no excluded material (the plan had none when it was read): one added since would be cleared by the write. Asked only when nothing else has stopped the run.
            if (reasons.length === 0) {
                const blocksAgain = await readBlockMaterials(t, account, target.id, c.accountFacts.grayBlockMaterialCancel);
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
            describeRequest: () => ({ method: 'POST', path: UPDATE_PATH, query: accountQuery(account), body: shownBody(body) }),
            preSendCheck: async () => {
                const why = (await ownLastRead()) ?? (await freshnessReads());
                return why === null ? null : { reason: why };
            },
            send: sending.send,
            parse: parseUpdateAnswer,
            // The plan is read again — after APPEARED_KEYS_WAITS_MS, reads only — while the ONLY unexpected paths are keys that appeared (a short-lived addition of the platform is
            // gone from a later read); anything else is judged at once, and nothing is waited for after a refusal. The verdict is the last read's: its fingerprint leaves out the
            // keys the platform derives (declared in edit-form-body.mjs, only as keys that appeared) next to the intended paths and those that change by themselves.
            verify: async () => {
                await readPatiently(async () => {
                    const again = await readAdDetail(t, account, target.id);
                    const judged = judgeDetailChange(before.json.data, again.json.data, detailExclude, detailExact);
                    const read = { again, judged, afterSeconds: answeredAt === null ? null : Math.round((clock() - answeredAt) / 100) / 10 };
                    readBackReads.push(read);
                    return read;
                }, (read) => sending.flag.refused || !onlyNewKeys(read.judged), { pause: appearedKeysPause(ctx), waits: APPEARED_KEYS_WAITS_MS });
                const { again, judged } = readBackReads.at(-1);
                const f = again.facts;
                return new Map([[target.id, {
                    value: spec.currentOf(f), [EVERY_OTHER_FIELD]: settingsFingerprint(again.json.data, detailExclude, [...detailExact, ...judged.derived]), modifyTime: f.modifyTime,
                    adDeliveryType: f.adDeliveryType, adDeliveryName: f.adDeliveryName, creativeProducts: f.creatives.map((x) => x.productId).sort().join(','), startTime: f.startTime,
                }]]);
            },
            readValue: (row) => row.value,
            watchFields: [EVERY_OTHER_FIELD], expectFields: ['modifyTime', 'adDeliveryType', 'adDeliveryName'],
            restorable: true, maxTargets: 1,
        });
        const notes = [...(outcome.notes ?? [])];
        if (typeof spec.restoreAllowed === 'function') {
            const dropped = [];
            for (const it of outcome.items) {
                if (it.restore && !spec.restoreAllowed(it.restore, { today })) { dropped.push(it.targetId); it.restore = null; }
            }
            if (dropped.length) {
                outcome.restore = outcome.restore.filter((r) => !dropped.includes(r.targetId));
                notes.push(`no restore entry for ${dropped.join(', ')}: ${spec.restoreNote}`);
            }
        }
        const described = outcome.request !== undefined;
        if (described) {
            notes.push(PAGE_NOTE);
            // the QCPX switch's own default (49157 `Y`), which this tool never applies: said when it would have applied to this plan
            if (facts.qcpxMode !== QCPX_ON && qcpxDefaultApplies(c.accountFacts) && !spec.changesQcpx) {
                notes.push(`the page's QCPX switch turns 智能优惠券 ON by itself ${QCPX_DEFAULT_WORDS}: this request keeps the plan's QCPX as it is`);
            }
            // the AIGC switch's own default (module 41090 `L`), likewise
            if (facts.enableAigcCreative === false && aigcDefaultApplies(c.accountFacts, c.aweme) && !spec.changesAigc) {
                notes.push(`the page's AIGC switch turns AIGC动态创意 ON by itself ${AIGC_DEFAULT_WORDS}: this request keeps the plan's AIGC as it is`);
            }
            if (typeof spec.notes === 'function') notes.push(...spec.notes(target, c));
        }
        if (notes.length) outcome.notes = notes;
        // the last read that came in judges (a read that failed after an earlier one leaves that one standing, and the plan's row says the verification failed)
        const lastRead = readBackReads.at(-1) ?? null;
        return finishWrite({
            site, command: spec.command, execute: opts.execute, run: outcome, ctx,
            extra: {
                evidence: described ? (spec.evidence ?? FORM_EVIDENCE) : null,
                bodyDiff: diff === null ? null : { changed: diff.shown, paths: diff.paths.length },
                roundTripDrift: drift,
                ...(lastRead === null ? {} : { readBack: readBackSummary(lastRead.judged, detailExclude, detailExact, readBackReads) }),
                platformEffects: effects,
                reads,
                form: c.accountFacts === null ? null : {
                    aigcSwitchShown: c.accountFacts.aigcFeature, startDateEditable: c.accountFacts.uniModifyDeliveryDate,
                    uniCreationAccount: !outside,
                },
                state: shownState,
            },
        });
    } finally {
        t.close();
    }
}
