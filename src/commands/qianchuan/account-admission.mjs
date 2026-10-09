// `qianchuan account-admission`: whether this account may go on to create 全域推广 plans, as the platform's own pre-checks answer it (QC-14) — five small reads the 千川
// pages make before they enable 发布计划 or show the 全域推广 entries, side by side, each section one request (a run without --only makes four of them: `risk` is opt-in, see below):
//   type          GET /ad/api/v1/account/getEcpAccountType            the account's ecp type and the shop's business type (IsInternalAdv, EcpAccountType, ShopBusinessType / SubType)
//   shop-limit    GET /ad/api/v1/account/shop/get-shop-limit-status   the shop's limit on creating 推商品 plans (shopLimitStatus, reason) — the read of create-reads.mjs readShopLimitStatus
//   risk          GET /ad/api/creation/v1/aweme/get-account-risk-defense?event=order_create&advInfo=   the platform's risk decision for creating an order (reject) — create-reads.mjs readRiskDecision
//   uni-prom      GET /ad/api/v1/account/uni_prom/get_uni_prom_config?objectType=4&objectId=<the account>&needAwemeUserInfo=false&needAdvUserInfo=false&needActivityInfo=true
//                 the 全域推广 gates of the account (hitUniPromAllowList, uniPromVisible, createAuthEnable, hitProductNobidAllowList …)
//   aweme-notice  GET /ad/api/v1/account/agw/get-aweme-auth-notice?onlyNeedSystemAuthCancelTotal=true   the 抖音号 authorization notices (a count per notice type)
// Each request is the page's own, as captured (2026-09-28/29): type 5 requests, uni-prom 11 (all with objectType 4 and objectId equal to the aavid), aweme-notice 11, shop-limit 1,
// risk 2 — always the same query shape; the page adds its signature parameters itself and its app headers are not sent (reads). The answers are CAPTURED for all five (structure);
// every field the projection reads was present, with the same type, in every captured answer of its endpoint: REQUIRED (missing or retyped is SCHEMA_MISMATCH, never a null).
// NOT SEEN, and not claimed: an account that is limited (shopLimitStatus other than 1, `reason` text), one whose risk decision rejects (`reject` true — the page's `rejectShowMsg` is
// named by its code only), a non-zero notice count, a different objectType. The enumerations: shopLimitStatus as the create app's enum names it (account-common.mjs); ecp account type,
// business types and the notice type are the platform's codes with no enumeration found in the front-end code: shown as codes. Whether the risk read leaves a trace on the platform
// (its event is named order_create) is not known; the pages make it whenever the create page opens — but a script that runs this command again and again would ask the platform for an
// order-creation risk decision every time, which nobody chose. So the `risk` section is OPT-IN: a run without --only makes the other four; `--only risk` (alone or in a list) asks for it.
// (The live sampler leaves the section to the operator for the same reason.) This command decides nothing: it reports what the platform answered. The HTTP form has not been sampled.

import { DyError } from '../../errors.mjs';
import { objectField, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import {
    ACCOUNT_HELP, ACCOUNT_OPTIONS, ONLY_OPTIONS, accountGet, checkAccountOption, countField, mismatch, onlySections, qianchuanContext,
} from './common.mjs';
import { SHOP_LIMIT_STATUSES, codeEntry, isObject, kindOf, needBool, needInt } from './account-common.mjs';

export const SECTIONS = ['type', 'shop-limit', 'risk', 'uni-prom', 'aweme-notice'];
/** The sections a run WITHOUT --only makes: all but `risk`, whose read of the platform's order-creation risk decision may leave a trace (unknown) and so runs only when it is named. */
export const DEFAULT_SECTIONS = Object.freeze(SECTIONS.filter((name) => name !== 'risk'));
export const PATHS = Object.freeze({
    type: '/ad/api/v1/account/getEcpAccountType',
    shopLimit: '/ad/api/v1/account/shop/get-shop-limit-status',
    risk: '/ad/api/creation/v1/aweme/get-account-risk-defense',
    uniProm: '/ad/api/v1/account/uni_prom/get_uni_prom_config',
    awemeNotice: '/ad/api/v1/account/agw/get-aweme-auth-notice',
});
/** The ObjectType of the uni-prom config the captured requests carry (11 of 11), with objectId = the account. */
export const UNI_PROM_OBJECT_TYPE = 4;

export const options = { ...ACCOUNT_OPTIONS, ...ONLY_OPTIONS, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan account-admission — the platform's own pre-checks for creating 全域推广 plans, side by side (read only)

  --only <s,s>         run only these sections: ${SECTIONS.join(', ')} (default: all except risk, which is opt-in — name it: --only risk; each section is one request)
${ACCOUNT_HELP}  --raw                keep the platform's whole answer of each section instead of the projection
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Sections (each one request, the page's own): type — getEcpAccountType; shop-limit — get-shop-limit-status (shopLimitStatus 1 Normal / 2 ShopForbid / 3 ShopReachUpperLimitToday /
4 ShopCategoryForbid, and the platform's reason); risk — get-account-risk-defense for event order_create (reject true/false); uni-prom — get_uni_prom_config (the 全域推广 gates);
aweme-notice — get-aweme-auth-notice (a count per notice type). The platform's answers are reported as they are: nothing here decides that a plan may be created. Codes without an
enumeration in the front-end code (ecp account type, business types, notice type) are shown as codes. Not seen: a limited shop, a rejecting risk decision, a non-zero notice count.
The risk read is the one the create page makes when it opens; whether it leaves a trace on the platform is not known, so the risk read is opt-in: a run without --only makes the
other four and never the risk read; --only risk (or a list that names it) asks for it. The HTTP form has not been sampled.
`;

/** getEcpAccountType, checked: every field was present in all 5 captured answers. BaseResp.StatusCode other than 0 is the platform's refusal in its own words. */
export function ecpAccountType(json, what) {
    const data = objectField(json, 'data', what);
    const base = data.BaseResp;
    if (!isObject(base) || typeof base.StatusCode !== 'number') throw mismatch(what, '"BaseResp" is not { StatusCode, StatusMessage }');
    if (base.StatusCode !== 0) {
        throw new DyError('PLATFORM_ERROR', `${what}: BaseResp.StatusCode ${base.StatusCode}${typeof base.StatusMessage === 'string' && base.StatusMessage ? ` — ${base.StatusMessage}` : ''}`, { platformCode: base.StatusCode });
    }
    return {
        isInternalAdv: needBool(data, 'IsInternalAdv', what), ecpAccountType: needInt(data, 'EcpAccountType', what),
        shopBusinessType: needInt(data, 'ShopBusinessType', what), shopBusinessSubType: needInt(data, 'ShopBusinessSubType', what),
    };
}

/**
 * get-shop-limit-status, checked (1 captured answer: data { score, shopLimitStatus, reason }): `shopLimitStatus` is the anchor and must be an integer; `reason` is text or absent.
 * The `score` is a business figure and is not projected (--raw has it). The same read as create-reads.mjs readShopLimitStatus, kept here so that --raw can return the answer.
 */
export function shopLimit(json, what) {
    const data = objectField(json, 'data', what);
    const reason = data.reason;
    if (reason !== undefined && reason !== null && typeof reason !== 'string') throw mismatch(what, `"reason" is ${kindOf(reason)}, not text`);
    return { status: codeEntry(SHOP_LIMIT_STATUSES, null, needInt(data, 'shopLimitStatus', what)), reason: typeof reason === 'string' && reason !== '' ? reason : null };
}

/**
 * get-account-risk-defense, checked (2 captured answers: data { decision { reject, extra, baseResp { statusMessage, statusCode } } }): `decision.reject` is the anchor and must be a
 * boolean; the page's own `rejectShowMsg` (named by its code, never captured) is text or absent. The same read as create-reads.mjs readRiskDecision.
 */
export function riskDecision(json, what) {
    const data = objectField(json, 'data', what);
    const decision = objectField(data, 'decision', what);
    const message = decision.rejectShowMsg;
    if (message !== undefined && message !== null && typeof message !== 'string') throw mismatch(what, `"rejectShowMsg" is ${kindOf(message)}, not text`);
    return { event: 'order_create', reject: needBool(decision, 'reject', what), message: typeof message === 'string' && message !== '' ? message : null };
}

/** get_uni_prom_config, checked: the ten booleans and the bid-type code were in all 11 captured answers; `posterUrl` (a link) is not projected. */
export function uniPromConfig(json, what) {
    const data = objectField(json, 'data', what);
    const flags = ['hitUniPromAllowList', 'authListVisible', 'uniPromVisible', 'createAuthEnable', 'needNewFuncPopup', 'dataReportVisible', 'needActivityFuncPopup',
        'hitProductUniPromAllowList', 'hitLiveNobidAllowList', 'hitProductNobidAllowList'];
    return { ...Object.fromEntries(flags.map((f) => [f, needBool(data, f, what)])), productNobidAllowBidType: needInt(data, 'productNobidAllowBidType', what) };
}

/** get-aweme-auth-notice, checked: data.notices is a list (11 of 11) of { count (a string of digits), noticeType (an integer), inviteDeadLine (null in all 11; text or a number if present) }. */
export function awemeNotices(json, what) {
    const data = objectField(json, 'data', what);
    if (!Array.isArray(data.notices)) throw mismatch(what, `"notices" is ${kindOf(data.notices)}, not a list`);
    return data.notices.map((n, i) => {
        const at = `${what} notice ${i}`;
        if (!isObject(n)) throw mismatch(at, 'is not an object');
        const deadline = n.inviteDeadLine;
        if (deadline !== undefined && deadline !== null && typeof deadline !== 'string' && typeof deadline !== 'number') throw mismatch(at, `"inviteDeadLine" is ${kindOf(deadline)}, not text or a number`);
        return { noticeType: needInt(n, 'noticeType', at), count: countField(n, 'count', at, { required: true }), inviteDeadline: deadline ?? null };
    });
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // without --only: the default sections (risk is opt-in); with it: exactly the sections named, validated against the full list
    const sections = opts.only === undefined ? [...DEFAULT_SECTIONS] : onlySections(opts, SECTIONS);
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const result = { site: site.id, command: 'account-admission', sections };
        const raw = {};
        if (sections.includes('type')) {
            const what = '账号类型 getEcpAccountType';
            // The captured request carries the account alone (5 of 5).
            const json = await readJson(t, site, buildRequest({ site, path: PATHS.type, query: { aavid: account.aavid } }), { what });
            const value = ecpAccountType(json, what);
            if (opts.raw) raw.type = json;
            else result.type = value;
        }
        if (sections.includes('shop-limit')) {
            const what = '店铺体验分限制 get-shop-limit-status';
            const json = await readJson(t, site, accountGet(site, account, PATHS.shopLimit), { what });
            const value = shopLimit(json, what);
            if (opts.raw) raw['shop-limit'] = json;
            else result['shop-limit'] = value;
        }
        if (sections.includes('risk')) {
            const what = '下单风控判定 get-account-risk-defense (order_create)';
            const json = await readJson(t, site, accountGet(site, account, PATHS.risk, { event: 'order_create', advInfo: '' }), { what });
            const value = riskDecision(json, what);
            if (opts.raw) raw.risk = json;
            else result.risk = value;
        }
        if (sections.includes('uni-prom')) {
            const what = '全域推广准入配置 get_uni_prom_config';
            const json = await readJson(t, site, accountGet(site, account, PATHS.uniProm, {
                objectType: UNI_PROM_OBJECT_TYPE, objectId: account.aavid, needAwemeUserInfo: 'false', needAdvUserInfo: 'false', needActivityInfo: 'true',
            }), { what });
            const value = uniPromConfig(json, what);
            if (opts.raw) raw['uni-prom'] = json;
            else result['uni-prom'] = value;
        }
        if (sections.includes('aweme-notice')) {
            const what = '抖音号授权通知 get-aweme-auth-notice';
            const json = await readJson(t, site, accountGet(site, account, PATHS.awemeNotice, { onlyNeedSystemAuthCancelTotal: 'true' }), { what });
            const value = awemeNotices(json, what);
            if (opts.raw) raw['aweme-notice'] = json;
            else result['aweme-notice'] = { notices: value, total: value.reduce((sum, n) => sum + n.count, 0) };
        }
        if (opts.raw) result.raw = raw;
        result.evidence = { grade: 'A (answers captured, structure) for the five reads; nothing about a limited or rejecting account has been seen' };
        result.note = 'the platform\'s own answers, reported as they are; nothing here decides that a plan may be created';
        return { result };
    } finally {
        t.close();
    }
}
