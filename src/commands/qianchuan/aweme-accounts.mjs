// `qianchuan aweme-accounts`: the 抖音号 bound to the advertiser account, and how each one is authorised.
//
// Same request the 全域推广 creation pages send to fill their 抖音号 picker (captured 2026-09-28: /uni-creation/product
// with marGoal 1, /uni-prom twice with marGoal 2): GET /ad/api/creation/v1/aweme/get-aweme-list-v2 with page / pageSize
// (from 1), marGoal, entry=1, action=1 and needCanApply=0 — the values every captured request carried. The page's own
// client can add filters (authTypes, uniPromAuthStatuses, multiAwemeAuthTypes, onlyCofundedAd) and other entry / action
// values; none was captured, so none is offered here. The page sends pageSize 1 (it only needs the first account);
// this command reads whole pages. The older /get-aweme-list (userList) is a different, wider request and is not used.
// action 1 is the front end's CREATE: the list is what the plan-creation picker offers. The front end has other actions
// (DATA, ADList, AuthTypeOnly, …) for its other pickers; none was captured, so that this is every bound 抖音号 is unverified.
// The page's own app headers are not sent: the create-uni-product request carried X-CSRFToken and qc-sid; the two /uni-prom
// prefetches carried neither (only $is_prefetch) and were answered all the same, but whether an unmarked request is
// answered the same way is unverified.
//
// Answer contract (seen live 2026-09-28: page 1 of a listing that had more than one page, at page size 1, so one row per
// answer): { data: { bindAwemeUserInfos: [row…], pagination: { page, pageSize, totalPage, totalNum } }, status_code,
// message }, the four pagination fields strings of digits. Each row carries userId (a string of digits; the same value as awemeUserInfo.id in every capture) and
// awemeUserInfo { id, shortId, name, uniqueId, showId, smallAvatar }. Row fields depend on marGoal:
//   marGoal 1 (推商品): hasShopPermission, productUniPromApplyInfo, productUniPromInfo.isAllowMall;
//   marGoal 2 (推直播间): isExcellentLiveRoom, anchorLimitInfo, uniPromLimitInfo, uniPromApplyInfo, uniPromPredictInfo,
//     awemeActivityList, awemeAggActivityList.
// The projection below keeps the fields of both shapes that have a stable meaning and leaves the rest to --raw.
//
// What is checked, for every row of a page before the next page is asked for (and with --raw too: --raw only changes what
// is returned, not whether the answer is checked). A field the captures showed in EVERY row of its goal must be there with
// the seen type, else the answer is SCHEMA_MISMATCH naming the field — a renamed or retyped field is never read as null.
//   all goals: userId (a string of digits, never a JSON number: past 2^53 a number has already lost digits); awemeUserInfo
//     { name, uniqueId, showId, shortId } (text); authTypes (a list of integers); highestAuthType, authStatus,
//     multiAwemeUniPromAuthStatus (integers); startTime, endTime (Unix seconds: a string of digits or a number, inside the
//     range a date can hold); isAwemeC, isCancellationProgress; allianceInfo { isAllianceTalent, allowAllianceTalentAutoAuth };
//     the goal's apply block { canApply, canControl, hasApplied, hasAuthorized, applyType };
//   marGoal 1 also: hasShopPermission, productUniPromInfo.isAllowMall;
//   marGoal 2 also: isExcellentLiveRoom; anchorLimitInfo { isAnchorLivePermissionLimit, anchorLimit { anchorLimitStatus,
//     reason (text; "" seen), anchorScoreStatus, anchorScoreType } }; uniPromLimitInfo { isRoi2GroupCreated,
//     isOverallMarketingAdCreated, tc.isLimitEffective, noBid.isLimitEffective }.
// Optional (null when the platform sends none, the seen type when it does): the apply block's terminateType and
// advBindShopId — the one marGoal 1 block had both, the two marGoal 2 blocks neither. Text that comes as "" reads as null.
// Not checked, because the projection does not read them: the avatar, awemeUserInfo.id, the gray flags, uniPromPredictInfo,
// the two activity lists.
//
// Enumerations, as the 千川 front end reads them (bundle code of the captured pages, 2026-09-28):
//   authTypes[]           AuthType: 1 Official (官方), 2 Self (自运营), 3 AwemeCooperator (合作达人), 4 AwemeCooperatorSingleVideo
//                         (合作达人-单个作品), 5 AwemeCooperatorLiveRoom (合作达人-直播), 100 BindTypeExpired (已解绑),
//                         101 BindTypeUnauthorized. The page prints the first entry's label as the account's type.
//   highestAuthType       HighestAuthType: 0 Unknown, 1 VideoItem, 2 VideoUser, 3 LiveUser, 4 AccountAuthorization,
//                         5 AccountAuthorizationAndCreateAweme, 6 Commodity.
//   authStatus            AuthStatus: 1 UnAuthorized, 2 Authorized, 3 Denied (0 is the page's "all" filter, not a row value).
//                         Another bundle of the front end defines a DIFFERENT enum of the same name (-1 NoAuthorization,
//                         0 All, 1 Authorized, 2 Expire, 3 Waiting, 4 ApplyExpire; it sits next to Roi2ShopAuthInitStatus):
//                         do not read its names into this field. The names here are those of the enum the picker code
//                         compares with this row field (authStatus === AuthStatus.UnAuthorized).
//   *.applyType           UniPromApplyType: 0 Forbid, 1 AnchorHold, 2 AnchorIdle.
//   *.terminateType       TerminatePageType: 1 CreateOrderPage, 2 AuthorizePage.
//   anchorLimitStatus     AnchorLimitStatus: 0 Unknown, 1 Normal, 2 AnchorForbid, 3 AnchorReachUpperLimitToday.
// Each of those was seen compared against the row field in the page code. Not mapped, shown as the platform's code:
// multiAwemeUniPromAuthStatus (a UniPromAuthStatus 1 Approved / 2 AllianceAutoAuth / 3 NoAuth exists, but the page code
// never compares this field with it, and the marGoal 1 and marGoal 2 answers carried different codes there while
// hasAuthorized was true in both), and anchorScoreStatus / anchorScoreType (names only).
// startTime "0" is no start; endTime is Unix seconds and read as a sentinel-like far-future time on the captured account:
// the page code was not seen showing it, so that this means "no expiry" is unverified.
//
// Not seen: an empty answer, a second page, other entry / action values, rows with an expired or unauthorised account,
// or an account with a marGoal-1 row that has no productUniPromApplyInfo. The HTTP form has not been sampled.

import { readJson, readList, rowsField, objectField, totalField, LIST_HELP, LIST_OPTIONS, listOptions, beijingTime } from '../../read.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, qianchuanContext } from './common.mjs';

export const GOALS = Object.freeze({
    product: { marGoal: 1, label: '推商品' },
    live: { marGoal: 2, label: '推直播间' },
});

export const AUTH_TYPES = Object.freeze({
    1: 'Official', 2: 'Self', 3: 'AwemeCooperator', 4: 'AwemeCooperatorSingleVideo', 5: 'AwemeCooperatorLiveRoom',
    100: 'BindTypeExpired', 101: 'BindTypeUnauthorized',
});
export const HIGHEST_AUTH_TYPES = Object.freeze({
    0: 'Unknown', 1: 'VideoItem', 2: 'VideoUser', 3: 'LiveUser', 4: 'AccountAuthorization', 5: 'AccountAuthorizationAndCreateAweme', 6: 'Commodity',
});
export const AUTH_STATUSES = Object.freeze({ 1: 'UnAuthorized', 2: 'Authorized', 3: 'Denied' });
export const APPLY_TYPES = Object.freeze({ 0: 'Forbid', 1: 'AnchorHold', 2: 'AnchorIdle' });
export const TERMINATE_TYPES = Object.freeze({ 1: 'CreateOrderPage', 2: 'AuthorizePage' });
export const ANCHOR_LIMIT_STATUSES = Object.freeze({ 0: 'Unknown', 1: 'Normal', 2: 'AnchorForbid', 3: 'AnchorReachUpperLimitToday' });

export const options = {
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, goal: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan aweme-accounts — the 抖音号 bound to the advertiser account and how each is authorised (read only)

  --goal <g>           product (推商品, marGoal 1, default) | live (推直播间, marGoal 2): the page's two 抖音号 pickers
                       answer different fields per goal
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Rows: userId, name, uniqueId / showId (the 抖音号), authTypes with authTypeNames (Official 官方, Self 自运营,
AwemeCooperator 合作达人, …), highestAuthType, authStatus, authStartTime / authEndTime (Beijing time; null when the
platform sends 0; a far-future end reads as "no expiry" but that is not verified), status flags, and the goal's apply /
limit blocks. A code this tool has no name for is shown as its code with a null name; multiAwemeUniPromAuthStatus and
the anchor score codes are not named at all. Nothing is a unit: only flags, codes and times.
Every row is checked in full (also with --raw, which only changes what is returned): a field the captures showed in every
row that is missing or of another type is a SCHEMA_MISMATCH naming it, never a null. Only terminateType and advBindShopId
of the apply block may be absent (null): the marGoal 2 blocks seen had neither.
The list is what the plan-creation picker offers (entry PC, action CREATE); whether it is every bound 抖音号 is unverified.
Only page 1 of a multi-page answer at page size 1 has been seen live: an empty result would mean "this account, this goal
answered no 抖音号 for the creation picker", and paging past one page is unverified. --page-size above 1 is unverified (the
page asks for 1); 10 is the default.
`;

// The field readers of a row. Each takes the object, the field name and a label for the message. A field that is missing,
// null or of another type is SCHEMA_MISMATCH; with { optional: true } missing and null read as null, another type still fails.

const HINT = 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.';

function said(v) {
    if (v === undefined) return 'missing';
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    if (typeof v === 'object') return 'an object';
    if (typeof v === 'string') return JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v);
    return `a ${typeof v} (${String(v)})`;
}

const mismatch = (what, field, v, expected) => new DyError('SCHEMA_MISMATCH',
    `${what}: "${field}" is ${said(v)}, not ${expected}; the answer's shape is not the one this command was built on`, { hint: HINT });

const absent = (v) => v === undefined || v === null;

function flag(obj, field, what) {
    const v = obj[field];
    if (typeof v !== 'boolean') throw mismatch(what, field, v, 'true/false');
    return v;
}

function code(obj, field, what, { optional = false } = {}) {
    const v = obj[field];
    if (optional && absent(v)) return null;
    if (!Number.isSafeInteger(v)) throw mismatch(what, field, v, 'an integer');
    return v;
}

/** A list of integers (authTypes). An empty list is a list. */
function codeList(obj, field, what) {
    const v = obj[field];
    if (!Array.isArray(v)) throw mismatch(what, field, v, 'a list');
    v.forEach((c, i) => {
        if (!Number.isSafeInteger(c)) throw mismatch(what, `${field}[${i}]`, c, 'an integer');
    });
    return v;
}

/** Text; a "" (the key is there with nothing in it) reads as null. */
function text(obj, field, what) {
    const v = obj[field];
    if (typeof v !== 'string') throw mismatch(what, field, v, 'text');
    return v === '' ? null : v;
}

/** An id the platform sends as a string of digits. */
function id(obj, field, what, { optional = false } = {}) {
    const v = obj[field];
    if (optional && absent(v)) return null;
    if (typeof v !== 'string' || !/^\d+$/.test(v)) throw mismatch(what, field, v, 'a string of digits');
    return v;
}

/** Unix seconds (a string of digits or a number) as Beijing time; null for 0, the platform's "no time". A value no date can hold is SCHEMA_MISMATCH. */
function unixTime(obj, field, what) {
    const v = obj[field];
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
    if (!Number.isSafeInteger(n) || n < 0) throw mismatch(what, field, v, 'Unix seconds');
    try {
        return beijingTime(n);
    } catch (err) {
        if (err instanceof RangeError) throw mismatch(what, field, v, 'Unix seconds within the range of a date');
        throw err;
    }
}

const named = (table, c) => (Number.isInteger(c) ? (table[c] ?? null) : null);

/** The apply block of a row: productUniPromApplyInfo for marGoal 1, uniPromApplyInfo for marGoal 2. */
function applyBlock(r, goal, at) {
    const key = goal === 'product' ? 'productUniPromApplyInfo' : 'uniPromApplyInfo';
    const a = objectField(r, key, at);
    const of = `${at} ${key}`;
    const applyType = code(a, 'applyType', of);
    const terminateType = code(a, 'terminateType', of, { optional: true });
    return {
        canApply: flag(a, 'canApply', of), canControl: flag(a, 'canControl', of), hasApplied: flag(a, 'hasApplied', of), hasAuthorized: flag(a, 'hasAuthorized', of),
        applyType, applyTypeName: named(APPLY_TYPES, applyType),
        terminateType, terminateTypeName: named(TERMINATE_TYPES, terminateType),
        bindShopId: id(a, 'advBindShopId', of, { optional: true }),
    };
}

/**
 * One row of the answer, as projected, checked against the contract above. `goal` is product | live: which of the two row
 * shapes this is. `at` labels the row in a SCHEMA_MISMATCH message.
 */
export function awemeRow(r, goal, at = 'row') {
    const info = objectField(r, 'awemeUserInfo', at);
    const alliance = objectField(r, 'allianceInfo', at);
    const codes = codeList(r, 'authTypes', at);
    const highestAuthType = code(r, 'highestAuthType', at);
    const authStatus = code(r, 'authStatus', at);
    const row = {
        userId: id(r, 'userId', at),
        name: text(info, 'name', `${at} awemeUserInfo`),
        uniqueId: text(info, 'uniqueId', `${at} awemeUserInfo`),
        showId: text(info, 'showId', `${at} awemeUserInfo`),
        shortId: text(info, 'shortId', `${at} awemeUserInfo`),
        authTypes: codes,
        authTypeNames: codes.map((c) => named(AUTH_TYPES, c)),
        highestAuthType,
        highestAuthTypeName: named(HIGHEST_AUTH_TYPES, highestAuthType),
        authStatus,
        authStatusName: named(AUTH_STATUSES, authStatus),
        multiAwemeUniPromAuthStatus: code(r, 'multiAwemeUniPromAuthStatus', at),
        authStartTime: unixTime(r, 'startTime', at),
        authEndTime: unixTime(r, 'endTime', at),
        isAwemeC: flag(r, 'isAwemeC', at),
        isCancellationProgress: flag(r, 'isCancellationProgress', at),
        isAllianceTalent: flag(alliance, 'isAllianceTalent', `${at} allianceInfo`),
        allowAllianceTalentAutoAuth: flag(alliance, 'allowAllianceTalentAutoAuth', `${at} allianceInfo`),
        apply: applyBlock(r, goal, at),
    };
    if (goal === 'product') {
        return { ...row, hasShopPermission: flag(r, 'hasShopPermission', at), allowMall: flag(objectField(r, 'productUniPromInfo', at), 'isAllowMall', `${at} productUniPromInfo`) };
    }
    const anchorInfo = objectField(r, 'anchorLimitInfo', at);
    const anchor = objectField(anchorInfo, 'anchorLimit', `${at} anchorLimitInfo`);
    const anchorAt = `${at} anchorLimitInfo anchorLimit`;
    const limit = objectField(r, 'uniPromLimitInfo', at);
    const limitAt = `${at} uniPromLimitInfo`;
    const anchorLimitStatus = code(anchor, 'anchorLimitStatus', anchorAt);
    return {
        ...row,
        isExcellentLiveRoom: flag(r, 'isExcellentLiveRoom', at),
        anchorLimit: {
            limited: flag(anchorInfo, 'isAnchorLivePermissionLimit', `${at} anchorLimitInfo`),
            status: anchorLimitStatus, statusName: named(ANCHOR_LIMIT_STATUSES, anchorLimitStatus),
            reason: text(anchor, 'reason', anchorAt), scoreStatus: code(anchor, 'anchorScoreStatus', anchorAt), scoreType: code(anchor, 'anchorScoreType', anchorAt),
        },
        uniPromLimit: {
            roi2GroupCreated: flag(limit, 'isRoi2GroupCreated', limitAt), overallMarketingAdCreated: flag(limit, 'isOverallMarketingAdCreated', limitAt),
            tcLimitEffective: flag(objectField(limit, 'tc', limitAt), 'isLimitEffective', `${limitAt} tc`),
            noBidLimitEffective: flag(objectField(limit, 'noBid', limitAt), 'isLimitEffective', `${limitAt} noBid`),
        },
    };
}

/**
 * One answer's accounts and the platform's total, checked against the contract above: the list and the paging total, and
 * every row in full (a mismatch stops the read at the page it is on; the rows themselves are returned as sent).
 */
export function awemePage(json, what, goal) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'bindAwemeUserInfos', what, { id: 'userId' });
    list.forEach((row, i) => awemeRow(row, goal, `${what} row ${i}`));
    return {
        list,
        total: totalField(objectField(data, 'pagination', what), 'totalNum', what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const goal = opts.goal ?? 'product';
    if (!Object.hasOwn(GOALS, goal)) throw usageError('--goal must be product or live');
    // --aavid is also checked in qianchuanContext, but only once the transport exists: a bad one is refused here, before a
    // session file or Chrome is touched.
    if (opts.aavid !== undefined && !/^\d+$/.test(opts.aavid)) throw usageError('--aavid must be digits');
    // The page asks for 1 row; 10 is a modest page, and how far the platform lets the size go has not been tried.
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 50 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const list = await readList({
            name: '千川抖音号', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `抖音号 ${goal} page ${page}`;
                const request = buildRequest({
                    site, path: '/ad/api/creation/v1/aweme/get-aweme-list-v2',
                    query: {
                        page: String(page), pageSize: String(pageSize), marGoal: String(GOALS[goal].marGoal),
                        entry: '1', action: '1', needCanApply: '0', ...accountQuery(account),
                    },
                });
                return awemePage(await readJson(t, site, request, { what }), what, goal);
            },
            rowKey: (r) => r.userId,
            project: opts.raw ? null : (r) => awemeRow(r, goal),
        });
        return { result: { site: site.id, command: 'aweme-accounts', goal, marGoal: GOALS[goal].marGoal, ...list } };
    } finally {
        t.close();
    }
}
