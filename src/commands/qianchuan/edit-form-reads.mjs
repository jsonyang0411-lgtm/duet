// The reads the 千川 plan EDIT form makes when it opens, besides adDetail (edit-form-detail.mjs), whose answers reach the update body or decide whether the page
// lets the operator save. Not a command: it exports no `run`. Every request goes through readJson; every answer is checked against what the page's own code reads.
//
// WHAT THE EDIT PAGE ASKS (bundle store qianchuan, app `qc/uni-creation`, read 2026-10-08) and what of it is read here:
//   GET /ad/api/v1/account/user/info, GET /ad/api/v1/account/user/get-whitelist — the account's A/B parameters and whitelist flags (create-reads.mjs reads the
//       same two start-up requests the same way: aavid alone in the query). Read here: the AIGC switch's A/B parameter (`JX`, index~96 @66863) and the flags the
//       form consults: uni_material_unlimited (module 9741: deleteProductMaterials), gray_block_material_cancel (module 10972 `nF`: the excluded-materials read's
//       isFilterGray), uni_modify_delivery_date (56549 `tv`: whether the start date and the schedule type are editable), hitProductNobidAllowList (91397: the
//       brother-plan confirmation), inFrozenStarWhiteList / inFrozenStarOrAllianceWhiteList (37078: the 成本优化范围), pureroi_full_cut_switch (55534: the
//       净成交 upgrade dialog), qcpx_default_open_offline (49157), uni_live_migration (router guard), and of user/info the advertiserRole / isDouyinRetail the
//       submit gate reads (module 69043).
//   POST /ad/api/creation/v1/ad/preCheckOperation { adId, optType: 3 } — the page's mount hook in edit mode (index~19 module 24319 `onMounted` → index~105 @15296
//       module 21440 `W`; Update is 3 in the page's enum, index~105 module 92261 `T_`). A non-Pass answer shows a warning (`optUnavailableReason`) or the dialog
//       "当前计划发生以下变化" (module 94343: products and materials that saving would DELETE, "页面已隐藏相关内容" — the page hides them from the form); the operator can
//       still save. The whole-form commands refuse such a plan: the page's form then differs from the plan by itself. The AIGC field's edit initializer asks the same endpoint ({ optType: 3, adId }, index~99 @46465 module
//       11781 `ea`, a cache of its own) and reads authTypeChange.hasChanged. ONE request is made here (the mount's body) and both readings are taken from it.
//   GET /ad/api/creation/v1/aweme/get-aweme-info-by-id { awemeUid, marGoal: 1, entry: 1 (PC), action: 1 (CREATE) } — the 抖音号 field's edit initializer
//       (index~101 @21106 → module 44234 `Oo` → AwemeBffTypes, index~69 @55564): data.bindAwemeUserInfo is the field's value. Its row is the row
//       get-aweme-list-v2 lists (the same field's create initializer takes a list row): checked with aweme-accounts.mjs `awemeRow` (that row's shape is grade A;
//       that the by-id answer carries the same row is the page's reading, grade B).
//   GET /ad/api/creation/v1/ad/blockVideoMaterial { adid, isFilterGray } — the excluded-materials field's load (index~96 @27670 → module 11781 `el`,
//       index~99 @47114): data.blockVideoMaterial / blockImageMaterials / grayBlockVideoMaterial / grayBlockImageMaterial, each a list or absent (`|| []`).
//   POST /ad/api/creation/agw/batch-get-brother-ad { AdIDs: [adId] } — only on an account with hitProductNobidAllowList, before a save that changes the products
//       (index~105 module 91397 → module 70758 `dY` @16079): data.brotherAdIdMap[adId] is the plan's brother (控成本 ↔ 放量); with one, the page asks the operator
//       to confirm that the brother plan's products change too ("本次编辑涉及商品信息更改，下列计划将会同步更改", module 80799).
//   Reused from create-reads.mjs (the same requests the edit page sends): get-product-detail for products being added (module 82355 `A` → 88089 `jn`),
//       check-text for the name (the name validator, module 99359, also checks an unchanged name in edit mode), get-shop-limit-status and
//       get-account-risk-defense (the submit gate, module 69043, also in edit mode).
// Requests are grade B (the page's code; none of them was captured on the edit page); the answers are what the page's code reads (B), except the 抖音号 row.
// NOT made here (they reach neither the body nor the save gate of a supported plan): allow_product_mall_uni_prom, get-suggested-budget, roi2-goal/batch-get-suggestion,
// get-qcpx-open-rate, get-is-sign-star-argeement, get-uni-exclude-video, the per-video reads of the materials' load and the material counts.

import { objectField, readJson, schemaMismatch } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { safeText } from '../../write-plan.mjs';
import { awemeRow } from './aweme-accounts.mjs';
import { accountGet } from './common.mjs';
import { AIGC_PARAMETER, PATHS as CREATE_PATHS } from './create-reads.mjs';
import { buildSignedPost } from './create-signing.mjs';

const site = SITES.qianchuan;

export const PATHS = Object.freeze({
    preCheck: '/ad/api/creation/v1/ad/preCheckOperation',
    awemeById: '/ad/api/creation/v1/aweme/get-aweme-info-by-id',
    blockMaterials: '/ad/api/creation/v1/ad/blockVideoMaterial',
    brother: '/ad/api/creation/agw/batch-get-brother-ad',
});

/** The pre-check's own optType for an update (TransMode 1, Enable 2, Update 3) and its availableType (Pass 1, Fail 2, PartialPass 3) — plan-switch.mjs reads the same. */
export const PRECHECK_OPT_UPDATE = 3;
export const AVAILABLE = Object.freeze({ Pass: 1, Fail: 2, PartialPass: 3 });
/** The A/B parameter of the page's QCPX default (49157 `Y`: `bp("qcpx_default_open.version", 0) === 1`). */
export const QCPX_DEFAULT_PARAMETER = 'qcpx_default_open';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** A whitelist flag as the page reads `window.whiteList.x`: absent is false, a boolean is itself, anything else is a changed answer. */
function flagOf(obj, name, what) {
    const v = obj[name];
    if (v === undefined || v === null) return false;
    if (typeof v !== 'boolean') throw schemaMismatch(what, `"${name}" is ${kind(v)}, not a boolean`);
    return v;
}

/** The `version` of one A/B parameter of user/info's abInfo.parameters (a JSON text), or null when absent. */
function abVersion(parsed, key) {
    const p = parsed !== null && Object.hasOwn(parsed, key) ? parsed[key] : undefined;
    return isObject(p) && Number.isSafeInteger(p.version) ? p.version : null;
}

/**
 * user/info + get-whitelist, read once each, as the page's start-up requests (aavid alone in the query, as create-reads.mjs readAccountFacts asks them). Returns
 * the flags the edit form consults (see the header) and the two submit-gate fields. `keep`, when given, receives the two answers' data objects as read (`keep.info`,
 * `keep.white`) so that a caller that needs more of them (the product picker's account type and flags, product-precheck.mjs) does not ask for them again.
 */
export async function readEditAccountFacts(t, account, keep = null) {
    const startUp = { aavid: account.aavid };
    const infoWhat = '千川账号信息 user/info';
    const info = objectField(await readJson(t, site, accountGet(site, startUp, CREATE_PATHS.userInfo), { what: infoWhat }), 'data', infoWhat);
    if (keep !== null) keep.info = info;
    let advertiserRole = null;
    let isDouyinRetail = null;
    if (info.accountInfo !== undefined && info.accountInfo !== null) {
        if (!isObject(info.accountInfo)) throw schemaMismatch(infoWhat, `"accountInfo" is ${kind(info.accountInfo)}, not an object`);
        const role = info.accountInfo.advertiserRole;
        if (role !== undefined && role !== null) {
            if (!Number.isSafeInteger(role)) throw schemaMismatch(infoWhat, `"accountInfo.advertiserRole" is ${kind(role)}, not an integer`);
            advertiserRole = role;
        }
        const retail = info.accountInfo.isDouyinRetail;
        if (retail !== undefined && retail !== null) {
            if (typeof retail !== 'boolean') throw schemaMismatch(infoWhat, `"accountInfo.isDouyinRetail" is ${kind(retail)}, not a boolean`);
            isDouyinRetail = retail;
        }
    }
    let parsed = null;
    const ab = info.abInfo;
    if (ab !== undefined && ab !== null) {
        if (!isObject(ab)) throw schemaMismatch(infoWhat, `"abInfo" is ${kind(ab)}, not an object`);
        if (ab.parameters !== undefined && ab.parameters !== null) {
            if (typeof ab.parameters !== 'string') throw schemaMismatch(infoWhat, `"abInfo.parameters" is ${kind(ab.parameters)}, not a JSON text`);
            try {
                parsed = JSON.parse(ab.parameters);
            } catch {
                throw schemaMismatch(infoWhat, '"abInfo.parameters" is not valid JSON');
            }
            if (!isObject(parsed)) throw schemaMismatch(infoWhat, '"abInfo.parameters" is not a JSON object');
        }
    }
    const listWhat = '千川功能白名单 get-whitelist';
    const white = objectField(await readJson(t, site, accountGet(site, startUp, CREATE_PATHS.whitelist), { what: listWhat }), 'data', listWhat);
    if (keep !== null) keep.white = white;
    return {
        aigcFeature: abVersion(parsed, AIGC_PARAMETER) === 1,
        qcpxDefaultOpenVersion: abVersion(parsed, QCPX_DEFAULT_PARAMETER),
        advertiserRole, isDouyinRetail,
        uniMaterialUnlimited: flagOf(white, 'uni_material_unlimited', listWhat),
        grayBlockMaterialCancel: flagOf(white, 'gray_block_material_cancel', listWhat),
        uniModifyDeliveryDate: flagOf(white, 'uni_modify_delivery_date', listWhat),
        hitProductNobidAllowList: flagOf(white, 'hitProductNobidAllowList', listWhat),
        inFrozenStarWhiteList: flagOf(white, 'inFrozenStarWhiteList', listWhat),
        inFrozenStarOrAllianceWhiteList: flagOf(white, 'inFrozenStarOrAllianceWhiteList', listWhat),
        pureroiFullCutSwitch: flagOf(white, 'pureroi_full_cut_switch', listWhat),
        qcpxDefaultOpenOffline: flagOf(white, 'qcpx_default_open_offline', listWhat),
        uniLiveMigration: flagOf(white, 'uni_live_migration', listWhat),
    };
}

/** The request of the edit page's pre-check: POST preCheckOperation { adId, optType: 3 } through the uni-creation request layer (aavid in the query, signed). */
export function preCheckRequest(account, adId) {
    return buildSignedPost(account, PATHS.preCheck, { adId, optType: PRECHECK_OPT_UPDATE });
}

/**
 * The platform's pre-check of an update. The page reads `availableType` (Pass 1 lets the form be saved; anything else shows a warning or a dialog — see the
 * header), `optUnavailableReason` and, in the AIGC field's initializer, `authTypeChange.hasChanged`. availableType must be 1, 2 or 3 (anything else is
 * SCHEMA_MISMATCH: a pre-check that cannot be read is not a pass); the other two are absent, or of the type the page reads.
 * @returns {Promise<{ availableType: number, pass: boolean, reason: string|null, authTypeChanged: boolean|null }>}
 */
export async function readEditPreCheck(t, account, adId) {
    const what = `编辑预检 preCheckOperation ${adId}`;
    const data = objectField(await readJson(t, site, preCheckRequest(account, adId), { what }), 'data', what);
    const type = data.availableType;
    if (!Object.values(AVAILABLE).includes(type)) throw schemaMismatch(what, `"availableType" is ${typeof type === 'number' ? String(type) : kind(type)}, not 1 (Pass), 2 (Fail) or 3 (PartialPass)`);
    const reason = data.optUnavailableReason;
    if (reason !== undefined && reason !== null && typeof reason !== 'string') throw schemaMismatch(what, `"optUnavailableReason" is ${kind(reason)}, not text`);
    let authTypeChanged = null;
    if (data.authTypeChange !== undefined && data.authTypeChange !== null) {
        if (!isObject(data.authTypeChange)) throw schemaMismatch(what, `"authTypeChange" is ${kind(data.authTypeChange)}, not an object`);
        const changed = data.authTypeChange.hasChanged;
        if (changed !== undefined && changed !== null && typeof changed !== 'boolean') throw schemaMismatch(what, `"authTypeChange.hasChanged" is ${kind(changed)}, not true/false`);
        authTypeChanged = changed ?? null;
    }
    return { availableType: type, pass: type === AVAILABLE.Pass, reason: typeof reason === 'string' && reason !== '' ? safeText(reason, [adId]) : null, authTypeChanged };
}

/** The 抖音号 field's value: GET get-aweme-info-by-id, data.bindAwemeUserInfo, checked as a 推商品 row (aweme-accounts.mjs awemeRow) of the account asked for. */
export async function readAwemeById(t, account, awemeUid) {
    const what = `抖音号 get-aweme-info-by-id ${awemeUid}`;
    const request = accountGet(site, account, PATHS.awemeById, { awemeUid, marGoal: '1', entry: '1', action: '1' });
    const data = objectField(await readJson(t, site, request, { what }), 'data', what);
    const row = objectField(data, 'bindAwemeUserInfo', what);
    awemeRow(row, 'product', `${what} bindAwemeUserInfo`);
    // The form builds boundUserID from the row's userId and every other id from awemeUserInfo.id (TS): they were equal in every captured row (create-reads.mjs
    // readAwemeRow); a row where they differ, or that is not the 抖音号 asked about, is a shape this tool has not seen and does not choose between.
    if (String(row.userId) !== awemeUid) throw schemaMismatch(what, '"bindAwemeUserInfo.userId" is not the 抖音号 asked about');
    if (row.awemeUserInfo?.id !== String(row.userId)) throw schemaMismatch(what, '"bindAwemeUserInfo.awemeUserInfo.id" is not the row\'s userId (the form sends both)');
    // the 净成交 upgrade dialog reads `!row.authorPureBlockHitGray` (index~102 @15587): a flag of another type would be read as gray (truthy) or not (falsy) by guesswork
    const gray = row.authorPureBlockHitGray;
    if (gray !== undefined && gray !== null && typeof gray !== 'boolean') throw schemaMismatch(what, `"bindAwemeUserInfo.authorPureBlockHitGray" is ${kind(gray)}, not true/false`);
    return row;
}

/** A material list of the excluded-materials answer: absent or null is [] (the page's `o||[]`), a list as it is, anything else SCHEMA_MISMATCH. */
function blockList(data, field, what) {
    const v = data[field];
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) throw schemaMismatch(what, `"${field}" is ${kind(v)}, not a list`);
    return v;
}

/** The plan's excluded materials (GET blockVideoMaterial { adid, isFilterGray: !gray_block_material_cancel }): the four lists the form reads. */
export async function readBlockMaterials(t, account, adId, grayCancel) {
    const what = `排除素材 blockVideoMaterial ${adId}`;
    const request = accountGet(site, account, PATHS.blockMaterials, { adid: adId, isFilterGray: grayCancel === true ? 'false' : 'true' });
    const data = objectField(await readJson(t, site, request, { what }), 'data', what);
    return {
        videos: blockList(data, 'blockVideoMaterial', what), atlases: blockList(data, 'blockImageMaterials', what),
        grayVideos: blockList(data, 'grayBlockVideoMaterial', what), grayImages: blockList(data, 'grayBlockImageMaterial', what),
    };
}

/** The plan's brother plan (POST batch-get-brother-ad { AdIDs: [adId] } → data.brotherAdIdMap[adId]), or null when it names none. */
export async function readBrotherPlan(t, account, adId) {
    const what = `兄弟计划 batch-get-brother-ad ${adId}`;
    const data = objectField(await readJson(t, site, buildSignedPost(account, PATHS.brother, { AdIDs: [adId] }), { what }), 'data', what);
    const map = data.brotherAdIdMap;
    if (map === undefined || map === null) return null;
    if (!isObject(map)) throw schemaMismatch(what, `"brotherAdIdMap" is ${kind(map)}, not an object`);
    const entry = Object.hasOwn(map, adId) ? map[adId] : undefined;
    if (entry === undefined || entry === null) return null;
    if (!isObject(entry)) throw schemaMismatch(what, `brotherAdIdMap[${adId}] is ${kind(entry)}, not an object`);
    const id = entry.adId;
    if (!((typeof id === 'string' && /^\d+$/.test(id)) || (typeof id === 'number' && Number.isSafeInteger(id)))) {
        throw schemaMismatch(what, `brotherAdIdMap[${adId}].adId is ${kind(id)}, not an id`);
    }
    return { adId: String(id), smartBidType: Number.isSafeInteger(entry.smartBidType) ? entry.smartBidType : null };
}
