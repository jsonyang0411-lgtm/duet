// `qianchuan aweme-auth-apply` (WRITE: a preview unless --execute): 向非官方抖音号发起直播全域投放使用授权申请（QC-14）。
// 对应千川「账户管理 → 全域投放授权管理 → 非官方抖音号授权管理 → 申请授权」弹窗提交按钮。
//
// ⚠️ 对外操作强警示：
//   本命令会向目标抖音号达人发送站内信（【抖音APP-消息-服务通知】及该抖音号的【官方巨量千川账户-全域投放授权管理】），
//   对方需在 24 小时内确认，逾期自动失效；申请发出后本工具无法撤回（restorable: false）。
//   默认仅做只读预览（0 写入），必须显式加 `--execute` 才发一次请求且绝不重试。
//
// 证据等级与核实来源（2026-12-07 抓包 rec-auth-apply.json，只读录制 + --block-writes 拦截真实点击）：
// - 写请求（证据等级 A，已在线上抓包）：
//     POST /ad/api/v1/account/uni_prom/apply-uni-prom-auth?aavid=<aavid>&gfversion=<ver>
//     Headers: Content-Type: application/json, qc-date, qc-key, qc-auth（MD5 签名算法与 plan-common.mjs 100% 吻合）, X-CSRFToken
//     Body: {"awemeUId":"<uid>","shopId":"","marGoal":2}
//     注：marGoal 1（商品全域投放）需传 shopId，未在本次录制中抓到线上写包，故严格拒绝。
// - 写前只读查询（证据等级 A，同份录制中完整捕获 200 应答）：
//     1) GET /ad/api/creation/v1/aweme/get-aweme-list-v2?entry=1&action=27&marGoal=2&page=<p>&pageSize=100&authTypes=1,2,3,5&aavid&gfversion
//     2) GET /ad/api/v1/account/uni_prom/get_list_uni_prom_auth?receiverAdvId=<aavid>&excludeAuthorizerAdvIds=<aavid>&needHighestAuthType=1&needCanReapply=1&page=<p>&pageSize=10&needAuthTag=1&needShopInfo=1&aavid&gfversion
// - 写响应与写后「待确认」读回形态（证据等级 B，来自同份录制捕获的前端包 uni-aweme-auth/page.js，尚未实盘执行观察）：
//     - 页面仅在响应 `data` 为真值时判定「提交申请成功」，并读取可选字段 `officialAdvIdWithMask` 与 `authMode`（1 仅抖音APP站内信，其余含官方千川账户）。
//     - 提交成功后页面刷新 `get_list_uni_prom_auth`，其 `authStatus` 枚举为：1 授权生效、2 授权失效、3 待确认、4 申请失效。
//     - 线上暂未见过 `authStatus: 3` 或 `uniPromApplyInfo.hasApplied: true` 的真实返回；写后读回未见到明确待确认/生效记录时如实报 ACCEPTED_UNVERIFIED，绝不伪造成功。

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { beijingTime, objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, safeText, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { isObject, kindOf, maybeBool, maybeInt, needBool, needId, needInt } from './account-common.mjs';
import { APPLY_TYPES, AUTH_STATUSES as PICKER_AUTH_STATUSES, AUTH_TYPES, HIGHEST_AUTH_TYPES } from './aweme-accounts.mjs';
import { ACCOUNT_OPTIONS, accountGet, checkAccountOption, enumName, mismatch } from './common.mjs';
import { OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const PATHS = Object.freeze({
    apply: '/ad/api/v1/account/uni_prom/apply-uni-prom-auth',
    awemeList: '/ad/api/creation/v1/aweme/get-aweme-list-v2',
    authList: '/ad/api/v1/account/uni_prom/get_list_uni_prom_auth',
});

export const MAR_GOAL_PRODUCT = 1;
export const MAR_GOAL_LIVE = 2;

export const GOALS = Object.freeze({
    live: Object.freeze({ goal: 'live', marGoal: MAR_GOAL_LIVE, label: '直播全域投放' }),
});

/** `get-aweme-list-v2` 申请授权弹窗（action 27）拉取固定参数。 */
export const PICKER_ENTRY = '1';
export const PICKER_ACTION = '27';
export const PICKER_AUTH_TYPES = '1,2,3,5';
export const PICKER_PAGE_SIZE = 100;
export const MAX_AWEME_PAGES = 10;

/** `get_list_uni_prom_auth` 非官方抖音号授权管理页拉取参数。 */
export const AUTH_LIST_PAGE_SIZE = 10;
export const MAX_AUTH_PAGES = 20;

/** `get_list_uni_prom_auth` 列表的授权状态枚举（来自 uni-aweme-auth/page.js `ef` / `np`）。 */
export const UNI_AUTH_STATUSES = Object.freeze({
    1: '授权生效',
    2: '授权失效',
    3: '待确认',
    4: '申请失效',
});

/** `get_list_uni_prom_auth` 列表的营销目标枚举（来自 uni-aweme-auth/page.js `nm`）。 */
export const UNI_MAR_GOALS = Object.freeze({
    1: '商品全域投放',
    2: '直播全域投放',
});

/** 非官方标签页的授权类型枚举（来自 uni-aweme-auth/page.js `eT`）。 */
export const UNI_AUTH_TYPES_UNOFFICIAL = Object.freeze({
    2: '获得授权',
    3: '申请授权',
});

/** 授权来源枚举（来自 uni-aweme-auth/page.js `ew`）。 */
export const UNI_AUTH_SOURCES = Object.freeze({
    1: 'PC端',
    2: '抖音端',
    3: '初始权限',
    5: '联盟合作',
});

export const STATE_AUTHORIZED = 'authorized (授权生效)';
export const STATE_PENDING = 'pending (待确认)';
export const STATE_EXPIRED = 'expired (授权失效)';
export const STATE_APPLY_EXPIRED = 'apply-expired (申请失效)';
export const STATE_NOT_APPLIED = 'not-applied';

export const OUTWARD_ACTION_WARNING = '【对外操作警示】此操作会向达人发送站内信发起授权申请（对方可通过【抖音APP-消息-服务通知】或【官方巨量千川账户-全域投放授权管理】在24小时内确认，逾期自动失效；申请发出后本工具无法撤回），请先与达人做好前置沟通。';

export const options = {
    aweme: { type: 'string' },
    goal: { type: 'string' },
    'max-pages': { type: 'string' },
    ...ACCOUNT_OPTIONS,
    ...WRITE_OPTIONS,
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const help = `dy qianchuan aweme-auth-apply — 向达人抖音号提交直播全域投放授权申请（对外操作：会向达人发送站内信） (WRITE: a preview unless --execute)

  --aweme <uid>        required: 目标抖音号 uid（纯数字，单次 1 个；即 qianchuan aweme-accounts --goal live 返回的 userId，请求体字段为 awemeUId）
  --goal <g>           营销目标：live（直播全域投放，marGoal 2，默认）。product（商品全域投放，marGoal 1）需传 shopId 且尚未录到真实请求包，当前拒绝
  --max-pages <n>      非官方抖音号授权列表最多读几页（每页 ${AUTH_LIST_PAGE_SIZE} 条，1–99，默认 ${MAX_AUTH_PAGES}）；列表没读完时不发送，记录多的账户给更大的值
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

【对外操作强警示】此操作会向达人发送站内信发起授权申请：
  1) 达人会在【抖音APP-消息-服务通知】或【该抖音号的官方巨量千川账户-全域投放授权管理】收到申请通知，需在 24 小时内确认，逾期自动失效；
  2) 属于对外操作且发送后本工具无法撤回（restorable: false）；执行 --execute 前请先与达人做好前置沟通；
  3) 直播全域投放同一抖音号同时段仅可授权一个千川账户；点击提交即视为同意《巨量千川投放授权协议》。

Platform function: 账户管理 → 全域投放授权管理 → 非官方抖音号授权管理 → 「申请授权」弹窗 → 「提交申请」。
One request per run: POST ${PATHS.apply} {"awemeUId":"<uid>","shopId":"","marGoal":2}（单发不重试，默认仅预览）。
写前只读检查（预览与执行均执行）：
  1) GET ${PATHS.awemeList}（entry=${PICKER_ENTRY}, action=${PICKER_ACTION}, marGoal=${MAR_GOAL_LIVE}, authTypes=${PICKER_AUTH_TYPES}）核验目标抖音号在可选列表中及状态标志；
  2) GET ${PATHS.authList}（非官方抖音号授权列表）核验是否已「授权生效」（authStatus 1）或已有「待确认」申请（authStatus 3）；若已生效或已待确认则直接报 NO_CHANGE_NEEDED（0 写入，避免重复骚扰达人）。
写后读回：默认耐心轮询 ${PATHS.authList}（2.5 / 4 / 6 秒，仅读回不重试写），若未立即出现待确认/生效记录（列表没读完时也一样）则补充读取 ${PATHS.awemeList} 核查 uniPromApplyInfo.hasApplied / hasAuthorized；未观察到明确待确认或生效状态时如实报 ACCEPTED_UNVERIFIED（退出码 1），绝不伪造成功。
Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform; real execution NOT yet run.
Evidence: 写请求体/URL/签名（Grade A，2026-12-07 rec-auth-apply.json blockedRaw 抓包，qc-auth 签名算法已校验吻合）与写前两路只读接口（Grade A，同份录制 200 响应）；写接口真实响应体与写后 authStatus=3（待确认）行形态因录制时拦截未实盘见到，按前端包 uni-aweme-auth/page.js 建模（Grade B）。${OUTCOMES_HELP}`;

/** 解析并严格校验命令行参数（必须在建立 transport 前完成）。 */
export function requestOf(opts) {
    if (opts.aweme === undefined || opts.aweme === '') {
        throw usageError('--aweme <uid> is required: 目标抖音号 uid（纯数字，单次 1 个；可从 qianchuan aweme-accounts --goal live 的 userId 获取）');
    }
    const [awemeUid] = parseIdList(opts.aweme, { name: 'aweme', max: 1 });
    const rawGoal = opts.goal === undefined ? 'live' : opts.goal;
    if (rawGoal === 'product' || rawGoal === String(MAR_GOAL_PRODUCT)) {
        throw usageError('--goal product (商品全域投放, marGoal 1) 暂不支持：需要 shopId 且未录到真实请求包；当前仅支持 --goal live (直播全域投放, marGoal 2)');
    }
    if (!Object.hasOwn(GOALS, rawGoal)) {
        throw usageError('--goal must be live (直播全域投放, marGoal 2); 未录到的营销目标枚举不开放');
    }
    let maxAuthPages = MAX_AUTH_PAGES;
    if (opts['max-pages'] !== undefined) {
        if (!/^[1-9]\d?$/.test(opts['max-pages'])) throw usageError('--max-pages must be a whole number from 1 to 99');
        maxAuthPages = Number(opts['max-pages']);
    }
    return { awemeUid, ...GOALS[rawGoal], maxAuthPages };
}

/** 构造与线上抓包逐键一致的 POST 请求体：{"awemeUId":"<uid>","shopId":"","marGoal":2}。 */
export function applyAuthBody(awemeUid, marGoal = MAR_GOAL_LIVE) {
    if (typeof awemeUid !== 'string' || !/^[1-9]\d{0,31}$/.test(awemeUid)) {
        throw new TypeError('applyAuthBody: awemeUid must be a canonical digit string');
    }
    if (marGoal !== MAR_GOAL_LIVE) {
        throw new TypeError(`applyAuthBody: only marGoal ${MAR_GOAL_LIVE} (live) is supported, got ${String(marGoal)}`);
    }
    return { awemeUId: awemeUid, shopId: '', marGoal: MAR_GOAL_LIVE };
}

function optionalText(obj, field, what) {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw mismatch(what, `"${field}" is ${kindOf(v)}, not text`);
    return v === '' ? null : v;
}

function optionalUnixTime(obj, field, what) {
    const v = obj[field];
    if (v === undefined || v === null || v === '') return null;
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
    if (!Number.isSafeInteger(n) || n < 0) throw mismatch(what, `"${field}" is ${kindOf(v)}, not Unix seconds`);
    if (n === 0) return null;
    try {
        return beijingTime(n);
    } catch (err) {
        if (err instanceof RangeError) throw mismatch(what, `"${field}" is out of range for Unix seconds`);
        throw err;
    }
}

function readPagination(data, what) {
    const p = objectField(data, 'pagination', what);
    const parseCount = (field, required) => {
        const v = p[field];
        if (v === undefined || v === null) {
            if (required) throw mismatch(what, `pagination.${field} is missing`);
            return null;
        }
        const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
        if (!Number.isSafeInteger(n) || n < 0) throw mismatch(what, `pagination.${field} is ${kindOf(v)}, not a whole number`);
        return n;
    };
    return {
        total: parseCount('totalNum', true),
        totalPage: parseCount('totalPage', false),
    };
}

/** 校验并投影 `get-aweme-list-v2`（action=27，marGoal=2）单行数据。 */
export function awemeApplyRow(row, what = 'get-aweme-list-v2 row') {
    if (!isObject(row)) throw mismatch(what, `row is ${kindOf(row)}, not an object`);
    const userId = needId(row, 'userId', what);
    const info = objectField(row, 'awemeUserInfo', what);
    if (!Array.isArray(row.authTypes)) throw mismatch(what, `"authTypes" is ${kindOf(row.authTypes)}, not a list`);
    for (let i = 0; i < row.authTypes.length; i += 1) {
        if (!Number.isSafeInteger(row.authTypes[i])) throw mismatch(what, `"authTypes[${i}]" is ${kindOf(row.authTypes[i])}, not a whole number`);
    }
    const highestAuthType = needInt(row, 'highestAuthType', what);
    const authStatus = needInt(row, 'authStatus', what);
    const isCancellationProgress = needBool(row, 'isCancellationProgress', what);
    let anchorLivePermissionLimit = null;
    if (row.anchorLimitInfo !== undefined && row.anchorLimitInfo !== null) {
        if (!isObject(row.anchorLimitInfo)) throw mismatch(what, `"anchorLimitInfo" is ${kindOf(row.anchorLimitInfo)}, not an object`);
        anchorLivePermissionLimit = maybeBool(row.anchorLimitInfo, 'isAnchorLivePermissionLimit', `${what} anchorLimitInfo`);
    }
    const apply = objectField(row, 'uniPromApplyInfo', what);
    const applyAt = `${what} uniPromApplyInfo`;
    const applyType = needInt(apply, 'applyType', applyAt);
    return {
        userId,
        name: optionalText(info, 'name', `${what} awemeUserInfo`),
        showId: optionalText(info, 'showId', `${what} awemeUserInfo`) ?? optionalText(info, 'uniqueId', `${what} awemeUserInfo`),
        authTypes: [...row.authTypes],
        authTypeNames: row.authTypes.map((c) => enumName(AUTH_TYPES, c)),
        highestAuthType,
        highestAuthTypeName: enumName(HIGHEST_AUTH_TYPES, highestAuthType),
        authStatus,
        authStatusName: enumName(PICKER_AUTH_STATUSES, authStatus),
        isCancellationProgress,
        anchorLivePermissionLimit,
        uniPromApplyInfo: {
            canApply: needBool(apply, 'canApply', applyAt),
            canControl: needBool(apply, 'canControl', applyAt),
            hasApplied: needBool(apply, 'hasApplied', applyAt),
            hasAuthorized: needBool(apply, 'hasAuthorized', applyAt),
            applyType,
            applyTypeName: enumName(APPLY_TYPES, applyType),
        },
    };
}

/** 校验并投影 `get_list_uni_prom_auth` 单行授权记录（不输出任何广告主或店铺 ID，防脱敏泄漏）。 */
export function uniPromAuthRow(row, what = 'get_list_uni_prom_auth row') {
    if (!isObject(row)) throw mismatch(what, `row is ${kindOf(row)}, not an object`);
    const inviteId = needId(row, 'inviteId', what);
    const awemeInfo = objectField(row, 'authorisedAwemeInfo', what);
    const awemeUid = needId(awemeInfo, 'id', `${what} authorisedAwemeInfo`);
    const authStatus = needInt(row, 'authStatus', what);
    const marGoal = needInt(row, 'marGoal', what);
    const authType = maybeInt(row, 'authType', what);
    const authSource = maybeInt(row, 'authSource', what);
    const canTerminate = maybeBool(row, 'canTerminate', what);
    const canReapply = maybeBool(row, 'canReapply', what);
    const endReasonType = maybeInt(row, 'endReasonType', what);
    const authEndSceneType = maybeInt(row, 'authEndSceneType', what);
    return {
        inviteId,
        awemeUid,
        awemeName: optionalText(awemeInfo, 'name', `${what} authorisedAwemeInfo`),
        marGoal,
        marGoalName: enumName(UNI_MAR_GOALS, marGoal),
        authStatus,
        authStatusName: enumName(UNI_AUTH_STATUSES, authStatus),
        authType,
        authTypeName: enumName(UNI_AUTH_TYPES_UNOFFICIAL, authType),
        authSource,
        authSourceName: enumName(UNI_AUTH_SOURCES, authSource),
        canTerminate,
        canReapply,
        startTime: optionalUnixTime(row, 'startTime', what),
        endTime: optionalUnixTime(row, 'endTime', what),
        endReasonType,
        authEndSceneType,
    };
}

/** 分页读取申请授权弹窗的抖音号列表（get-aweme-list-v2，action=27），命中目标 uid 即停止。 */
export async function readAwemeApplyPicker(t, account, targetUid, { maxPages = MAX_AWEME_PAGES, pageSize = PICKER_PAGE_SIZE } = {}) {
    const site = SITES.qianchuan;
    const seen = new Set();
    let total = null;
    let returned = 0;
    let pages = 0;
    let repeated = 0;
    let found = null;
    let complete = false;

    for (let page = 1; page <= maxPages; page += 1) {
        const what = `申请授权可选抖音号 get-aweme-list-v2 page ${page}`;
        const req = accountGet(site, account, PATHS.awemeList, {
            entry: PICKER_ENTRY,
            action: PICKER_ACTION,
            marGoal: String(MAR_GOAL_LIVE),
            page: String(page),
            pageSize: String(pageSize),
            authTypes: PICKER_AUTH_TYPES,
        });
        const json = await readJson(t, site, req, { what });
        const data = objectField(json, 'data', what);
        const paging = readPagination(data, what);
        total = paging.total;
        const rawList = data.bindAwemeUserInfos;
        let list;
        if (rawList === undefined || rawList === null) {
            if (total === 0) list = [];
            else throw mismatch(what, `"bindAwemeUserInfos" is ${kindOf(rawList)}, not a list`);
        } else if (Array.isArray(rawList)) {
            list = rawList;
        } else {
            throw mismatch(what, `"bindAwemeUserInfos" is ${kindOf(rawList)}, not a list`);
        }
        pages += 1;
        for (let i = 0; i < list.length; i += 1) {
            const projected = awemeApplyRow(list[i], `${what} row ${i}`);
            if (seen.has(projected.userId)) repeated += 1;
            else seen.add(projected.userId);
            returned += 1;
            if (projected.userId === targetUid && found === null) found = projected;
        }
        if (found !== null) {
            complete = true;
            break;
        }
        const hitEnd = list.length === 0
            || (paging.totalPage !== null && page >= paging.totalPage)
            || (total !== null && returned >= total)
            || list.length < pageSize;
        if (hitEnd) {
            complete = repeated === 0 && (total === null || returned === total);
            break;
        }
    }
    return { row: found, total, returned, pages, repeated, complete };
}

/** 分页读取非官方抖音号全域授权记录列表（get_list_uni_prom_auth）。 */
export async function readUniPromAuthList(t, account, { maxPages = MAX_AUTH_PAGES, pageSize = AUTH_LIST_PAGE_SIZE } = {}) {
    const site = SITES.qianchuan;
    const seen = new Set();
    const rows = [];
    let total = null;
    let pages = 0;
    let repeated = 0;
    let complete = false;

    for (let page = 1; page <= maxPages; page += 1) {
        const what = `非官方全域授权列表 get_list_uni_prom_auth page ${page}`;
        const req = accountGet(site, account, PATHS.authList, {
            receiverAdvId: account.aavid,
            excludeAuthorizerAdvIds: account.aavid,
            needHighestAuthType: '1',
            needCanReapply: '1',
            page: String(page),
            pageSize: String(pageSize),
            needAuthTag: '1',
            needShopInfo: '1',
        });
        const json = await readJson(t, site, req, { what });
        const data = objectField(json, 'data', what);
        const paging = readPagination(data, what);
        total = paging.total;
        const rawList = data.authorizationInfos;
        let list;
        if (rawList === undefined || rawList === null) {
            if (total === 0) list = [];
            else throw mismatch(what, `"authorizationInfos" is ${kindOf(rawList)}, not a list`);
        } else if (Array.isArray(rawList)) {
            list = rawList;
        } else {
            throw mismatch(what, `"authorizationInfos" is ${kindOf(rawList)}, not a list`);
        }
        pages += 1;
        for (let i = 0; i < list.length; i += 1) {
            const projected = uniPromAuthRow(list[i], `${what} row ${i}`);
            if (seen.has(projected.inviteId)) repeated += 1;
            else seen.add(projected.inviteId);
            rows.push(projected);
        }
        const hitEnd = list.length === 0
            || (paging.totalPage !== null && page >= paging.totalPage)
            || (total !== null && rows.length >= total)
            || list.length < pageSize;
        if (hitEnd) {
            complete = repeated === 0 && (total === null || rows.length === total);
            break;
        }
    }
    return { rows, total, returned: rows.length, pages, repeated, complete };
}

/** 汇总某抖音号在目标 marGoal 下的授权记录分类与当前状态文本。 */
export function summarizeAuthRecords(rows, awemeUid, marGoal = MAR_GOAL_LIVE) {
    const matched = rows.filter((r) => r.awemeUid === awemeUid && r.marGoal === marGoal);
    const active = matched.filter((r) => r.authStatus === 1);
    const pending = matched.filter((r) => r.authStatus === 3);
    const expired = matched.filter((r) => r.authStatus === 2 || r.authStatus === 4);
    const unknown = matched.filter((r) => ![1, 2, 3, 4].includes(r.authStatus));
    let status = STATE_NOT_APPLIED;
    if (active.length > 0) status = STATE_AUTHORIZED;
    else if (pending.length > 0) status = STATE_PENDING;
    else if (unknown.length > 0) status = `authStatus ${unknown[0].authStatus} (unknown)`;
    else if (expired.length > 0) status = expired[0].authStatus === 4 ? STATE_APPLY_EXPIRED : STATE_EXPIRED;
    return { matched, active, pending, expired, unknown, status };
}

/** 综合两路只读检查结果，判定当前状态、是否无需变更（noChange）、拦截原因（blocked）与警示（warnings）。 */
export function evaluateApplyState({ awemeUid, picker, authList, marGoal = MAR_GOAL_LIVE, maxAuthPages = MAX_AUTH_PAGES }) {
    const records = summarizeAuthRecords(authList.rows, awemeUid, marGoal);
    const awemeRow = picker.row;
    const warnings = [];
    const blocked = [];

    // 1) 先判「已授权生效」或「已有待确认申请」：直接 NO_CHANGE_NEEDED，绝不重复向达人发站内信
    if (records.active.length > 0 || awemeRow?.uniPromApplyInfo?.hasAuthorized === true) {
        return {
            current: STATE_AUTHORIZED,
            noChange: true,
            noChangeReason: `抖音号 ${awemeUid} 当前已持有直播全域投放授权（授权生效），无需再次向达人发送站内信申请`,
            blocked,
            warnings,
            records,
        };
    }
    if (records.pending.length > 0 || awemeRow?.uniPromApplyInfo?.hasApplied === true) {
        return {
            current: STATE_PENDING,
            noChange: true,
            noChangeReason: `抖音号 ${awemeUid} 已有待确认的直播全域投放授权申请（24小时内有效），无需重复向达人发送站内信`,
            blocked,
            warnings,
            records,
        };
    }

    // 2) 写前硬阻断检查（fail-closed）
    if (awemeRow === null) {
        blocked.push(picker.complete
            ? `抖音号 ${awemeUid} 不在当前账户的直播全域授权可选列表中（get-aweme-list-v2 action=${PICKER_ACTION}，已读完全部 ${picker.returned} 条）；请先完成基础抖音号绑定/授权`
            : `申请授权可选抖音号列表未读完（已读 ${picker.returned}/${picker.total ?? '未知'} 条，${picker.pages} 页），未找到抖音号 ${awemeUid}；为防误发站内信不予发送`);
    }
    if (!authList.complete) {
        blocked.push(`非官方全域授权列表未读完（已读 ${authList.returned}/${authList.total ?? '未知'} 条，${authList.pages} 页），无法确认是否存在已有生效/待确认申请；为防重复发站内信不予发送${authList.pages >= maxAuthPages ? `（列表还有后续页：give a larger --max-pages than ${maxAuthPages} to read on）` : ''}`);
    }
    if (records.unknown.length > 0) {
        blocked.push(`非官方全域授权列表中存在未识别的授权状态码 authStatus=${records.unknown[0].authStatus}（inviteId ${records.unknown[0].inviteId}），为防误发站内信不予发送`);
    }
    if (awemeRow !== null) {
        if (awemeRow.authTypes.includes(1)) {
            blocked.push(`抖音号 ${awemeUid} 为当前账户官方抖音号（authTypes 含 1 Official），不适用非官方抖音号站内信申请授权流程`);
        }
        if (awemeRow.isCancellationProgress) {
            blocked.push(`抖音号 ${awemeUid} 正处于注销流程中（isCancellationProgress: true），不可发起授权申请`);
        }
        if (awemeRow.anchorLivePermissionLimit === true) {
            blocked.push(`抖音号 ${awemeUid} 存在直播带货权限限制（isAnchorLivePermissionLimit: true），不可发起直播全域投放授权申请`);
        }
        if (awemeRow.uniPromApplyInfo.canControl) {
            blocked.push(`当前账户为抖音号 ${awemeUid} 的官方巨量千川账户（canControl: true），应通过解除其他账户授权取回权限，而非向达人发站内信申请`);
        }
    }

    // 3) 可发送时的强警示与非阻断提醒
    if (blocked.length === 0) {
        warnings.push(OUTWARD_ACTION_WARNING);
        if (awemeRow && awemeRow.uniPromApplyInfo.canApply === false) {
            warnings.push(`get-aweme-list-v2 (action=${PICKER_ACTION}) 返回 uniPromApplyInfo.canApply=false（applyType=${awemeRow.uniPromApplyInfo.applyType} ${awemeRow.uniPromApplyInfo.applyTypeName ?? 'unknown'}）；是否允许提交最终由平台判定`);
        }
    }

    return {
        current: records.status,
        noChange: false,
        noChangeReason: null,
        blocked,
        warnings,
        records,
    };
}

/**
 * 解析 `POST /ad/api/v1/account/uni_prom/apply-uni-prom-auth` 写响应（Grade B，按前端包 uni-aweme-auth/page.js `nl` 建模）：
 * 页面仅在 `data` 为真值时判定「提交申请成功」，并读取可选 `officialAdvIdWithMask` 与 `authMode`；
 * 若 `envelope.data` 为空/假值则标记 `trustworthy: false`，由写后读回决定（绝不误判为 VERIFIED_SUCCESS）。
 */
export function parseApplyAnswer(data, options, onMeta = null) {
    const parsed = parseWriteResponse({}, { ...options, idKind: 'awemeUId' });
    const rawData = options.envelope?.data;
    if (!rawData) {
        return {
            ...parsed,
            anomalies: [...parsed.anomalies, 'the answer\'s data is empty (missing, null, false, 0 or ""), which the page\'s own code does not count as submitted (it shows 提交申请成功 only for a truthy data)'],
            trustworthy: false,
        };
    }
    if (isObject(rawData) && typeof onMeta === 'function') {
        const authMode = Number.isSafeInteger(rawData.authMode) ? rawData.authMode : null;
        const maskedAdv = typeof rawData.officialAdvIdWithMask === 'string' && rawData.officialAdvIdWithMask !== ''
            ? safeText(rawData.officialAdvIdWithMask, options.expectedIds ?? [])
            : null;
        const confirmChannels = authMode === 1
            ? ['抖音APP站内信']
            : ['抖音APP站内信', '官方巨量千川账户'];
        onMeta({ authMode, officialAdvIdWithMask: maskedAdv, confirmChannels });
    }
    return parsed;
}

export const PLATFORM_EFFECTS = Object.freeze([
    '【对外操作】此操作会向达人发送站内信发起直播全域投放授权申请（对方可通过【抖音APP-消息-服务通知】或【该抖音号的官方巨量千川账户-全域投放授权管理】确认，24小时内有效，逾期自动失效）。',
    '申请发出后无法由本工具撤回（restorable: false）；执行 --execute 前请先与达人做好前置沟通。',
    '直播全域投放同一抖音号同时段仅可授权一个千川账户；点击提交即视为同意《巨量千川投放授权协议》。',
]);

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // 全部参数格式检查必须在建立 transport 前完成（满足 MIN_ARGS 与 fail-fast 约定）
    checkAccountOption(opts);
    const req = requestOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanWriteContext(t, opts);

        const picker = await readAwemeApplyPicker(t, account, req.awemeUid);
        const authList = await readUniPromAuthList(t, account, { maxPages: req.maxAuthPages });
        const state = evaluateApplyState({ awemeUid: req.awemeUid, picker, authList, marGoal: req.marGoal, maxAuthPages: req.maxAuthPages });
        const beforeInviteIds = new Set(state.records.matched.map((r) => r.inviteId));

        if (state.noChangeReason) ctx.note?.(`note: ${state.noChangeReason}`);
        for (const w of state.warnings) ctx.note?.(`note: ${w}`);

        const plan = {
            id: req.awemeUid,
            current: state.current,
            desired: STATE_PENDING,
            noChange: state.noChange,
            idInRequest: true,
            matches: (v) => v === STATE_PENDING || v === STATE_AUTHORIZED,
            ...(state.blocked.length > 0 ? { blocked: state.blocked } : {
                previewDetail: state.noChange
                    ? state.noChangeReason
                    : `【对外操作警示】将向抖音号 ${req.awemeUid} 发送站内信发起${req.label}授权申请（marGoal ${req.marGoal}；对方24小时内通过抖音APP-消息-服务通知或官方巨量千川账户确认，发送后无法撤回）；当前仅预览，加 --execute 才会发送`,
            }),
        };

        const body = applyAuthBody(req.awemeUid, req.marGoal);
        const request = () => planWriteParts(account, PATHS.apply, body);

        let responseMeta = null;
        let lastReadBack = null;
        let readBackReads = 1;

        const { flag: refusal, send } = watchRefusal(() => sendWrite(t, site, buildPlanWrite(request())));

        const readBackOnce = async () => {
            const backAuth = await readUniPromAuthList(t, account, { maxPages: req.maxAuthPages });
            const backRecords = summarizeAuthRecords(backAuth.rows, req.awemeUid, req.marGoal);
            const newPending = backRecords.pending.find((r) => !beforeInviteIds.has(r.inviteId)) ?? backRecords.pending[0] ?? null;
            if (newPending !== null) {
                lastReadBack = {
                    status: STATE_PENDING,
                    verifiedVia: 'get_list_uni_prom_auth',
                    record: newPending,
                    authList: { total: backAuth.total, returned: backAuth.returned, pages: backAuth.pages, complete: backAuth.complete },
                };
                return new Map([[req.awemeUid, { value: STATE_PENDING }]]);
            }
            const newActive = backRecords.active.find((r) => !beforeInviteIds.has(r.inviteId)) ?? backRecords.active[0] ?? null;
            if (newActive !== null) {
                lastReadBack = {
                    status: STATE_AUTHORIZED,
                    verifiedVia: 'get_list_uni_prom_auth',
                    record: newActive,
                    authList: { total: backAuth.total, returned: backAuth.returned, pages: backAuth.pages, complete: backAuth.complete },
                };
                return new Map([[req.awemeUid, { value: STATE_AUTHORIZED }]]);
            }
            const newOther = backRecords.matched.find((r) => !beforeInviteIds.has(r.inviteId)) ?? null;
            if (newOther !== null) {
                const observed = `authStatus ${newOther.authStatus} (${newOther.authStatusName ?? 'unknown'})`;
                lastReadBack = {
                    status: observed,
                    verifiedVia: 'get_list_uni_prom_auth',
                    record: newOther,
                    authList: { total: backAuth.total, returned: backAuth.returned, pages: backAuth.pages, complete: backAuth.complete },
                };
                return new Map([[req.awemeUid, { value: observed }]]);
            }
            // 授权列表尚未出现新记录时，补充读取 get-aweme-list-v2 (action=27) 核对 hasApplied / hasAuthorized
            const backPicker = await readAwemeApplyPicker(t, account, req.awemeUid);
            if (backPicker.row?.uniPromApplyInfo?.hasApplied === true) {
                lastReadBack = {
                    status: STATE_PENDING,
                    verifiedVia: 'get-aweme-list-v2.uniPromApplyInfo.hasApplied',
                    record: null,
                    awemeApplyInfo: backPicker.row.uniPromApplyInfo,
                    authList: { total: backAuth.total, returned: backAuth.returned, pages: backAuth.pages, complete: backAuth.complete },
                };
                return new Map([[req.awemeUid, { value: STATE_PENDING }]]);
            }
            if (backPicker.row?.uniPromApplyInfo?.hasAuthorized === true) {
                lastReadBack = {
                    status: STATE_AUTHORIZED,
                    verifiedVia: 'get-aweme-list-v2.uniPromApplyInfo.hasAuthorized',
                    record: null,
                    awemeApplyInfo: backPicker.row.uniPromApplyInfo,
                    authList: { total: backAuth.total, returned: backAuth.returned, pages: backAuth.pages, complete: backAuth.complete },
                };
                return new Map([[req.awemeUid, { value: STATE_AUTHORIZED }]]);
            }
            if (!backAuth.complete) {
                // 授权列表没读完（写后总数可能先于行出现）且弹窗也没说已申请 / 已授权：读回还没有答案，标 lagging 让耐心读回继续只读等待（写不重发）。
                const observed = '(not listed — auth list incomplete)';
                lastReadBack = {
                    status: observed,
                    verifiedVia: 'none',
                    record: null,
                    awemeApplyInfo: backPicker.row?.uniPromApplyInfo ?? null,
                    authList: { total: backAuth.total, returned: backAuth.returned, pages: backAuth.pages, complete: backAuth.complete },
                };
                return new Map([[req.awemeUid, { value: observed, lagging: true }]]);
            }
            lastReadBack = {
                status: backRecords.status,
                verifiedVia: 'none',
                record: null,
                awemeApplyInfo: backPicker.row?.uniPromApplyInfo ?? null,
                authList: { total: backAuth.total, returned: backAuth.returned, pages: backAuth.pages, complete: backAuth.complete },
            };
            return new Map([[req.awemeUid, { value: backRecords.status }]]);
        };

        const outcome = await runWritePlan({
            execute: opts.execute,
            plans: [plan],
            idKind: 'awemeUId',
            endpointName: 'apply-uni-prom-auth',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: (data, o) => parseApplyAnswer(data, o, (meta) => { responseMeta = meta; }),
            verify: patientVerify(readBackOnce, (p, observed) => observed !== undefined && (observed.value === p.current || observed.lagging === true), {
                pause: ctx.sleep,
                refused: () => refusal.refused,
                onReads: (n) => { readBackReads = n; },
            }),
            readValue: (o) => o.value,
            restorable: false,
            maxTargets: 1,
        });

        const wrote = outcome.platformWrites > 0;
        const verified = outcome.items.length > 0 && outcome.items.every((it) => it.outcome === OUTCOME.VERIFIED_SUCCESS);
        const unsettled = outcome.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);

        return finishWrite({
            site,
            command: 'aweme-auth-apply',
            execute: opts.execute,
            run: outcome,
            ctx,
            extra: {
                awemeUid: req.awemeUid,
                goal: req.goal,
                marGoal: req.marGoal,
                marGoalLabel: req.label,
                outwardAction: true,
                restorable: false,
                aweme: picker.row,
                precheckReads: {
                    awemePicker: { total: picker.total, returned: picker.returned, pages: picker.pages, complete: picker.complete, found: picker.row !== null },
                    authList: { total: authList.total, returned: authList.returned, pages: authList.pages, complete: authList.complete, matchedCount: state.records.matched.length },
                },
                authRecordsBefore: state.records.matched,
                ...(state.noChangeReason ? { noChangeReason: state.noChangeReason } : {}),
                ...(state.warnings.length > 0 ? { warnings: state.warnings } : {}),
                platformEffects: [...PLATFORM_EFFECTS],
                ...(responseMeta !== null ? { applyResponse: responseMeta } : {}),
                ...(lastReadBack !== null ? { readBack: { ...lastReadBack, ...(readBackReads > 1 ? { reads: readBackReads } : {}) } } : {}),
                evidence: {
                    grade: 'A',
                    seenOnTheWire: true,
                    responseGrade: 'B',
                    responseSeenOnTheWire: false,
                    readBackPendingGrade: 'B',
                    readBackPendingSeenOnTheWire: false,
                    basis: '写请求（POST /ad/api/v1/account/uni_prom/apply-uni-prom-auth，{"awemeUId":"<uid>","shopId":"","marGoal":2}，qc-auth 签名已校验）与两路写前只读查询（get-aweme-list-v2 action=27、get_list_uni_prom_auth）于 2026-12-07 抓包确认（rec-auth-apply.json，--block-writes）；写响应体与写后待确认（authStatus 3）行形态按同份录制中的前端包 uni-aweme-auth/page.js 建模（Grade B，尚未实盘观察）',
                },
                ...(wrote && unsettled ? {
                    next: '请到千川「账户管理 → 全域投放授权管理 → 非官方抖音号授权管理」人工核对是否已生成待确认记录，切勿盲目重复执行（以免重复向达人发送站内信）；本工具未作任何重试。',
                } : wrote && verified ? {
                    next: '已向达人发送站内信授权申请（24小时有效）；请提醒达人通过【抖音APP-消息-服务通知】或【官方巨量千川账户-全域投放授权管理】确认授权。',
                } : {}),
            },
        });
    } finally {
        t.close();
    }
}
