// The reads the MULTI-抖音号 商品乘方 EDIT form makes besides adDetailSectional (edit-overall-detail.mjs), whose answers reach the update body or decide whether the page lets the operator save. Not a
// command: it exports no `run`. Every request goes through readJson; every answer is checked against what the page's code reads or what a live read of 2026-10-10 showed (the shape of the
// 抖音号 row). BUILT OFFLINE, NOT RUN FOR REAL except the one read-only probe of 2026-10-10 that showed the shape of the 抖音号 lookup, the blockVideoMaterial answer and the detail.
//
// WHAT THE EDIT PAGE ASKS (bundle store qianchuan, app `qc/uni-creation`, read 2026-10-10; spec B section 1) and what of it is read here:
//   GET /ad/api/v1/account/user/info, GET /ad/api/v1/account/user/get-whitelist — the account's A/B parameters and flags (edit-form-reads.mjs readEditAccountFacts reads them; the flags the multi form
//       decides by are create-reads-overall.mjs overallFlagsOf's: inAutoAwemeMaterial, the materials flags of the page's `tH`, the insurance and installment whitelists, isHitCofundedAdWhiteList …).
//   POST preCheckOperation {adId, optType 3}, the shop limit and the order_create risk decision, GET blockVideoMaterial (isFilterGray is the literal true on this page), GET check-text — as for the 全域
//       form (edit-form-reads.mjs, create-reads.mjs): the same requests of the same page family.
//   GET /ad/api/creation/v1/aweme/get-aweme-list-v2?awemeUids=<csv of up to 100 uids>&page=1&pageSize=<chunk length>&marGoal=1&entry=1&action=20&needCanApply=0 — the 抖音号 initializer (`qV`,
//       index~101 @66854; request fn index~101 @44378, module 44234): action 20 is MultiAwemeEditFill, entry 1 the PC. A uid the lookup does not return is DROPPED by the page (hence its pairs from the
//       body); a chunk that returns no rows raises the modal 抖音号加载失败. onlyCofundedAd is added only with the whitelist isHitCofundedAdWhiteList (such an account is refused: the value is unknown).
//   POST /ad/api/creation/v1/roi2-goal/batch-get-suggestion — the ROI field's reaction (module 99067, index~103 @3808-8966): TWO POSTs, the baseline input `D()` { marGoal 1, authorId "0", adId <the plan>,
//       deepExternalAction, adlabScene 1, overallROICostItems, productID2AwemeUIDList, whiteListMap { overallMarketingSuggestRoiGraph } } and then — with the graph flag — the inputs built for the plan's
//       own goal, else the baseline again; the cap is the SECOND answer's roi2UpperBound, and the ROI validator makes a goal above it an ERROR (index~103 @48506-49543). The edit page never SETS the goal
//       from the suggestion (only a toast, @4546-4757). A refused read is no cap (the page swallows it): said, not blocked.
//   For a pair being ADDED: the multi form's 抖音号 list WITH the product (create-reads-overall.mjs readPairRow, action 11) — the row's isProductUniPromDisabled / productDisableReasons / authTypes /
//       productInfo.channel; check-product-delivery-type (readDeliveryType); the product picker's mark (create-picker-overall.mjs). The page's own drawer asks action 18 with updateAdId (index~15
//       @19420), a request whose answer was never read; the read of action 11 is the create command's, live-verified on 2026-10-09 (R3).
// NOT made here (they reach neither the body nor the save gate): allow_product_mall_uni_prom, get-ad-material-counts, the per-video reads, get-qcpx-open-rate, getAutoAwemeMutualExclusion (the
// auto-pull is closed), GetSmartShippingInsuranceSwitch (the detail's own mode is what the page keeps), the recall query.

import { objectField, readJson, rowsField, schemaMismatch, totalField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { ADLAB_SCENE_OVERALL, accountGet } from './common.mjs';
import { groupPairs, materialsFlag } from './create-body-overall.mjs';
import { multiAwemeRow, overallFlagsOf } from './create-reads-overall.mjs';
import { PATHS } from './create-reads.mjs';
import { BASELINE_GOAL_TYPE, readRoiSuggestion } from './create-shop-roi.mjs';

const site = SITES.qianchuan;

/** The page asks the lookup in chunks of this many uids (index~101 @67259-67685). */
export const LOOKUP_CHUNK = 100;

/**
 * The account's flags for the multi form: overallFlagsOf over the two start-up answers (readEditAccountFacts' `keep`), with the page's `tH` (materialsFlag) and the AIGC switch of the account.
 * @param {{ white: object, info: object }} startUp  readEditAccountFacts' keep object
 * @param {{ aigcFeature: boolean }} accountFacts    readEditAccountFacts' answer
 */
export function editFlagsOf(startUp, accountFacts) {
    const flags = overallFlagsOf(startUp.white, startUp.info);
    return Object.freeze({ ...flags, materialsFlag: materialsFlag(flags), aigcFeature: accountFacts.aigcFeature === true });
}

/**
 * The edit fill's 抖音号 lookup for these uids (GET get-aweme-list-v2, action 20, chunks of 100, in order): the rows it returns, each checked as the multi form's row (create-reads-overall.mjs
 * multiAwemeRow — the keys the live read of 2026-10-10 showed). A uid the lookup does not return is simply absent from `found` (the support reasons name it); a row nobody asked for is ignored; a uid
 * listed twice is a changed answer.
 * @returns {Promise<{ asked: number, returned: number, found: Set<string>, rows: object }>}  rows: uid -> { authTypes, official, self, officialOrSelf, channel, highestAuthType, ineligible }
 */
export async function readAwemeLookup(t, account, uids) {
    const wanted = [...new Set(uids)];
    const rows = {};
    for (let i = 0; i < wanted.length; i += LOOKUP_CHUNK) {
        const chunk = wanted.slice(i, i + LOOKUP_CHUNK);
        const what = `抖音号列表（乘方编辑）${chunk.length} 个`;
        const request = accountGet(site, account, PATHS.awemeList, {
            awemeUids: chunk.join(','), page: '1', pageSize: String(chunk.length), marGoal: '1', entry: '1', action: '20', needCanApply: '0',
        });
        const data = objectField(await readJson(t, site, request, { what }), 'data', what);
        const list = rowsField(data, 'bindAwemeUserInfos', what, { id: 'userId' });
        totalField(objectField(data, 'pagination', what), 'totalNum', what);
        for (const row of list) {
            const uid = String(row.userId);
            if (!chunk.includes(uid)) continue;
            if (Object.hasOwn(rows, uid)) throw schemaMismatch(what, `the answer lists the 抖音号 ${uid} twice`);
            const checked = multiAwemeRow(row, `${what} row`, { awemeUid: uid });
            rows[uid] = {
                authTypes: checked.authTypes, official: checked.official, self: checked.self, officialOrSelf: checked.officialOrSelf, channel: checked.channel,
                highestAuthType: row.highestAuthType, ineligible: checked.ineligible, name: typeof row.awemeUserInfo?.name === 'string' ? row.awemeUserInfo.name : undefined,
            };
        }
    }
    return { asked: wanted.length, returned: Object.keys(rows).length, found: new Set(Object.keys(rows)), rows };
}

/**
 * The baseline input of the edit form's ROI suggestion (module 99067 `D()`, index~103 @4841-6836): marGoal 1, authorId "0", adId (the plan's own id on an edit), the deep goal, adlabScene 1, the cost items
 * sorted, the 抖音号 of each product, and the graph flag. (The page sends `productIds` instead of productID2AwemeUIDList in the 仅投商城 mode and adds blockAwemeUidList only with the auto-pull open — neither
 * is a plan this tool edits.)
 */
export function editSuggestionInput({ planId, deepExternalAction, costItems, pairs, graph }) {
    const byProduct = {};
    for (const g of groupPairs(pairs)) byProduct[g.productId] = g.awemes.map((a) => a.uid);
    return {
        marGoal: 1, authorId: '0', adId: planId, deepExternalAction, adlabScene: ADLAB_SCENE_OVERALL, overallROICostItems: [...costItems].sort((a, b) => a - b),
        productID2AwemeUIDList: byProduct, whiteListMap: { overallMarketingSuggestRoiGraph: graph === true },
    };
}

/**
 * What the scenario function of the page adds to the inputs of the second read for an UNCHANGED goal on an edit (spec A 1.3: [{ filledRoi2Goal }, { filledRoi2Goal }] while the goal is not above the
 * suggestion, and the second input carries the suggestion as its baseline — type SuggestGoal — when it is). Read from the saved code (index~104 @16436-17757); the platform's answer is the proof.
 */
export function editGoalOverrides({ roi, suggestedGoal = 0 }) {
    if (suggestedGoal > 0 && roi > suggestedGoal) {
        return [{ filledRoi2Goal: roi }, { filledRoi2Goal: roi, baseLineRoi2Goal: suggestedGoal, baseLineRoi2GoalType: BASELINE_GOAL_TYPE.suggestGoal }];
    }
    return [{ filledRoi2Goal: roi }, { filledRoi2Goal: roi }];
}

/**
 * The suggestion for the plan and its goal, as the edit form asks it: TWO POSTs either way — the baseline, then (graph flag) the inputs built from its answer and the goal, else the baseline again —
 * the cap being the SECOND answer's roi2UpperBound. A refused read is `available: false` (the page swallows it: no cap), a refused baseline ends the read there.
 */
export async function readEditRoiSuggestion(t, account, { planId, deepExternalAction, costItems, pairs, roi, graph }) {
    const base = editSuggestionInput({ planId, deepExternalAction, costItems, pairs, graph });
    const baseline = await readRoiSuggestion(t, account, [base]);
    const about = { ecpRoi2Goal: baseline.ecpRoi2Goal, historySetRoi: baseline.historySetRoi };
    if (!baseline.available) return { ...baseline, baseline: about };
    if (graph !== true) return { ...(await readRoiSuggestion(t, account, [base])), baseline: about };
    const inputs = editGoalOverrides({ roi, suggestedGoal: baseline.ecpRoi2Goal ?? 0 }).map((o) => ({ ...base, ...o }));
    return { ...(await readRoiSuggestion(t, account, inputs)), baseline: about };
}
