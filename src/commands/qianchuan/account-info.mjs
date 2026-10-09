// `qianchuan account-info`: who the platform says this login is, on which advertiser account and shop, in which roles, and what the page lets it do (QC-01) — the
// answer of the request every 千川 page makes first, projected. The account, the shop and the user are shown MASKED (the last three characters, as `session identity`
// shows them); names, images and the account's A/B-experiment parameters are not in the projection (--raw has the platform's whole answer).
//
// The request is the page's own start-up read (captured 2026-09-28, 162 requests on 11 pages): GET /ad/api/v1/account/user/info with aavid (and gfversion). It is the same
// endpoint `session identity` and the identity precheck read; this command reads more of it and never treats what it read as an expectation.
//
// Answer contract (162 captures; 160 carried it, 2 were the JSON text `null` and are refused here as any changed answer is): { status_code, message, data: { abInfo, shopInfo { shopName,
// shopStatus, shopType, shopId, shopImg, shopToutiaoId, shopBindAwemeUids (a list; absent in 3 of the 160), shopSubjectCode }, userInfo { userId, agId, loginType, loginFrom, dataRole,
// pageRole, roleNormal, roleOrigin [text], originRole [text], brandUserType, showModal, isAwemeOwner }, oauthUserInfo, accountInfo { advId, advName, advertiserRole, qcVersion,
// isInternalAdv, ecpAccountType, verifyStatus, qualificationsStatus, isCrossBorder, isInstantRetail, isDouyinRetail }, permissionInfo { 34 booleans }, newVersion } }.
// Every field the projection reads was present, with the same type, in all 160: it is REQUIRED (a missing or retyped one is SCHEMA_MISMATCH, never a null); `shopBindAwemeUids` is
// optional (null when absent). The 34 permission bits are passed through by name as the platform sends them (all booleans; a bit that is not a boolean is SCHEMA_MISMATCH).
// Enumerations: pageRole / dataRole / advertiserRole from the plan table's shared enums (account-common.mjs header; codes outside them keep their number with name null);
// ecpAccountType, verifyStatus, qualificationsStatus, shopStatus, shopType, loginType, brandUserType, roleNormal and the two role lists have NO enum found in the front-end code:
// they are the platform's codes, shown as codes. `observerOnly` (dataRole is Observer) restates what the plan table does with that role (it refuses to create or edit). What the
// permission bits govern is not known beyond their names; nothing is derived from them.
//
// IDENTITY: `askedAccountReturned` says whether the advId the platform returned is the account this request carried. For 千川 that is an ECHO of the request (the platform answers
// about the account it was asked about), so it is NOT independent evidence of who the session is: for that give --expect-shop-id (and --expect-aavid) — the identity precheck.
// Not seen: an answer for another kind of account, a login without roles. The HTTP form has not been sampled.

import { objectField, readJson } from '../../read.mjs';
import { maskId } from '../../identity.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountGet, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import {
    ADVERTISER_ROLES, DATA_ROLES, DATA_ROLE_LABELS, OBSERVER, PAGE_ROLES, PAGE_ROLE_LABELS, codeEntry, kindOf, needBool, needId, needInt,
} from './account-common.mjs';

export const PATH = '/ad/api/v1/account/user/info';

export const options = { raw: { type: 'boolean' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan account-info — who the platform says this login is: account, shop, roles and the page's permission bits (read only)

${ACCOUNT_HELP}  --raw                keep the platform's whole answer (names, images and the A/B parameters included) instead of the projection
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET /ad/api/v1/account/user/info — the page's own start-up read. The account, the shop and the user are shown masked (last three characters); names and images
are not projected. account: advertiserRole (zhiKe 100 / xuKe 102 / neiGuang 104), isInternalAdv, ecpAccountType, verifyStatus, qualificationsStatus and the retail / cross-border
flags. user: pageRole (513 千川管理员 / 514 管理员 / 515 优化师) and dataRole (511 仅观察 / 512 可操作) with the page's own texts; observerOnly restates that the plan table refuses to create
or edit for 仅观察. permissions: the platform's 34 bits by name. A code without an enumeration in the front-end code (ecpAccountType, verifyStatus …) is shown as a code.
askedAccountReturned is an echo of the request, not evidence of who the session is: use --expect-shop-id / --expect-aavid for that (the identity precheck).
Evidence: the answer is captured (162 requests, structure only); the enumerations are the plan table's shared enums. The HTTP form has not been sampled.
`;

/** The projection of a user/info answer, checked against the contract above. `asked` is the aavid the request carried. */
export function accountInfo(json, what, { asked }) {
    const data = objectField(json, 'data', what);
    const shop = objectField(data, 'shopInfo', what);
    const user = objectField(data, 'userInfo', what);
    const account = objectField(data, 'accountInfo', what);
    const perm = objectField(data, 'permissionInfo', what);
    const bound = shop.shopBindAwemeUids;
    if (bound !== undefined && bound !== null && !Array.isArray(bound)) throw mismatch(what, `"shopInfo.shopBindAwemeUids" is ${kindOf(bound)}, not a list`);
    const list = (obj, field, where) => {
        const v = obj[field];
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw mismatch(what, `"${where}.${field}" is ${kindOf(v)}${Array.isArray(v) ? ' with an entry that is not text' : ''}, not a list of text`);
        return [...v];
    };
    const permissions = [];
    for (const [name, value] of Object.entries(perm)) {
        if (typeof value !== 'boolean') throw mismatch(what, `permissionInfo "${name.slice(0, 60)}" is ${kindOf(value)}, not true/false`);
        permissions.push({ name, granted: value });
    }
    if (permissions.length === 0) throw mismatch(what, '"permissionInfo" holds no permission bit, but every captured answer held 34');
    const advId = needId(account, 'advId', what);
    const pageRole = needInt(user, 'pageRole', what);
    const dataRole = needInt(user, 'dataRole', what);
    const advertiserRole = needInt(account, 'advertiserRole', what);
    if (typeof account.qcVersion !== 'string') throw mismatch(what, `"accountInfo.qcVersion" is ${kindOf(account.qcVersion)}, not text`);
    if (typeof data.newVersion !== 'boolean') throw mismatch(what, `"newVersion" is ${kindOf(data.newVersion)}, not true/false`);
    return {
        account: {
            id: maskId(advId), advertiserRole: codeEntry(ADVERTISER_ROLES, null, advertiserRole), isInternalAdv: needBool(account, 'isInternalAdv', what),
            ecpAccountType: needInt(account, 'ecpAccountType', what), verifyStatus: needInt(account, 'verifyStatus', what), qualificationsStatus: needInt(account, 'qualificationsStatus', what),
            isCrossBorder: needBool(account, 'isCrossBorder', what), isInstantRetail: needBool(account, 'isInstantRetail', what), isDouyinRetail: needBool(account, 'isDouyinRetail', what),
            qcVersion: account.qcVersion,
        },
        shop: { id: maskId(needId(shop, 'shopId', what)), status: needInt(shop, 'shopStatus', what), type: needInt(shop, 'shopType', what), boundAwemeCount: Array.isArray(bound) ? bound.length : null },
        user: {
            id: maskId(needId(user, 'userId', what)), pageRole: codeEntry(PAGE_ROLES, PAGE_ROLE_LABELS, pageRole), dataRole: codeEntry(DATA_ROLES, DATA_ROLE_LABELS, dataRole),
            observerOnly: dataRole === OBSERVER, roleNormal: needInt(user, 'roleNormal', what), roleOrigin: list(user, 'roleOrigin', 'userInfo'), originRole: list(user, 'originRole', 'userInfo'),
            loginType: needInt(user, 'loginType', what), brandUserType: needInt(user, 'brandUserType', what), isAwemeOwner: needBool(user, 'isAwemeOwner', what),
        },
        permissions: { granted: permissions.filter((p) => p.granted).length, denied: permissions.filter((p) => !p.granted).length, bits: permissions },
        newVersion: data.newVersion,
        askedAccountReturned: advId === asked,
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = '账号信息 user/info';
        const json = await readJson(t, site, accountGet(site, account, PATH), { what });
        const info = accountInfo(json, what, { asked: account.aavid });
        return {
            result: {
                site: site.id, command: 'account-info',
                ...(opts.raw ? { raw: json.data } : info),
                evidence: { grade: 'A (answer captured, 162 requests, structure)', enumerations: 'the plan table\'s shared enums (uni-pmc index~143 @6369)' },
                note: 'ids are masked; askedAccountReturned is an echo of the request, not evidence of who the session is (use --expect-shop-id / --expect-aavid)',
            },
        };
    } finally {
        t.close();
    }
}
