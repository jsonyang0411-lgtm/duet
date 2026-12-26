// 店铺 (the shop's standing with the platform), read only — the three pages of the frontend `themisark` (/app-violation/*):
//
//   店铺体检    /app-violation/violation-manage/list   the shop state card (check_detail), the 风险 diagnosis tab of the newer page (违规风险, 负反馈风险, 经营建议), and the 违规管理 list
//   举报用户    /app-violation/reporting-center        the scenes and reasons a user can be reported for, the reports filed, the 下单黑名单 tab
//   发货负反馈  /app-violation/deliver-goods-negative-feedback   the shop's shipping negative-feedback rate by natural week, its improvement overview, the items to fix, the reward items
//
// Pure: the requests the pages send (captured 2026-10-13, and the page code of the public themisark bundle) and a strict reading of each answer. Nothing here sends, and nothing here
// is a write: marking a violation read (ark/violation/read_mark), appealing (violation/appeal, governance/traction/batch_appeal), confirming a punishment (violation/punish: it is
// named like a query and is CONFIRM_PUNISHMENT in the page), submitting a rectification (add/violation/record/advice), filing or cancelling a report (gov/complaint/submit,
// solution/block_user/cancel) and the exports (long_task/task/submit) are not built.
//
// What the page code says that the answers do not:
//
//   * the 店铺体检 page has two designs, chosen by POST check_grey_status {scene: ["showRiskviolation"]} (greyStatus.showRiskviolation): true → a page with two tabs, 店铺体检 (the
//     risk diagnosis, the default when the menu link carries ?source=menu) and 违规管理 (the list); false → the list alone. The list's own requests are the same in both;
//   * ark/violation/list's body has no action in it: `warnFlag` 0 is the violation list (the 预警 tab of the same page sends 1), `dataFlag: true` is in every call of the page,
//     `readMark: 0` is the filter "未读" (the red dot of a row is readMark 0) and `filterStatus: "COMPOSITE"` the quick filter "待处理". The page loads three of them: the unread
//     count, the pending count and the list itself. Marking a row read is another endpoint (ark/violation/read_mark), which the page calls when a row is opened;
//   * the rates of the feedback page are fractions: the page prints (100 × rate).toFixed(2)%; its two windows are timeWindowCode 1 (上一个自然周) and 2 (上上个自然周).
//
// Never returned by default: the identity of the violated object (displayEntity: its name, icon, shop id and account id), the entity id of a shop or an account violation (it is
// the seller id or the account id), the platform's long texts for a violation (violationDesc, modifyAdvice, its link, richProcessId), the rows of every list no row of which was
// ever seen (--raw returns them, marked sensitive).

import { XhsError } from '../errors.mjs';
import { addDays } from '../dates.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const beijing = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);

export const HEALTH_APP = 'themisark';

export const PATHS = Object.freeze({
    grey: '/api/edith/ark/violation/check_grey_status',
    entityEnum: '/api/edith/violation/entity_enum',
    statusEnum: '/api/edith/violation/status_enum',
    userTag: '/api/edith/ark/violation/user_tag',
    violationList: '/api/edith/ark/violation/list',
    checkDetail: '/api/edith/governance/memt/health/check_detail',
    riskList: '/api/edith/ark/violation/risk/list',
    itemBadcase: '/api/edith/shop/score/item/quality/negative/badcase/list',
    logisticsBadcase: '/api/edith/shop/score/logistics/negative/badcase/list',
    highPrice: '/api/edith/product/query_seller_high_price_info',
    riskAdvice: '/api/edith/violation/risk/advice',
    complaintScene: '/api/edith/gov/complaint/scene',
    complaintList: '/api/edith/gov/complaint/query_list',
    blockUsers: '/api/edith/solution/block_user/query_list',
    scoreVersion: '/api/edith/get/shop/score/version',
    shipOverall: '/api/edith/governance/memt/ship_overall_data',
    shipImprove: '/api/edith/governance/memt/ship_improve_overall',
    shipItems: '/api/edith/governance/memt/ship_item_list',
    encourage: '/api/edith/fulfilllment/encourage/listitem',
});

/** The paths of each page, in the order the page loads them (for the test that holds the command to exactly these). */
export const PAGE_PATHS = Object.freeze({
    health: [PATHS.grey, PATHS.checkDetail, PATHS.riskList, PATHS.itemBadcase, PATHS.logisticsBadcase, PATHS.highPrice, PATHS.riskAdvice],
    violations: [PATHS.statusEnum, PATHS.entityEnum, PATHS.userTag, PATHS.violationList],
    reports: [PATHS.complaintScene, PATHS.complaintList, PATHS.blockUsers],
    feedback: [PATHS.scoreVersion, PATHS.shipOverall, PATHS.shipImprove, PATHS.shipItems, PATHS.encourage],
});

// ── requests (the pages' own bodies, key order included: the signature covers the text) ──

export const GREY_RISK_SCENE = 'showRiskviolation';
export const greyBody = (scenes = [GREY_RISK_SCENE]) => ({ scene: [...scenes] });
/** The entity type the page's reason drop-down asks for: 全部. */
export const ENTITY_ALL = 999;
export const userTagBody = (entityType = ENTITY_ALL) => ({ violationEntityType: entityType });

export const VIOLATION_PAGE_DEFAULT = 10;
export const PAGE_MAX = 100;
export const RISK_PAGE_SIZE = 100;
/** The two count calls of the page's load: the 未读 and the 待处理 quick filters, page 1 of 10, only `counts` is read. */
export const unreadCountBody = () => ({ dataFlag: true, readMark: 0, warnFlag: 0, pageNo: 1, pageSize: VIOLATION_PAGE_DEFAULT });
export const pendingCountBody = () => ({ dataFlag: true, filterStatus: 'COMPOSITE', warnFlag: 0, pageNo: 1, pageSize: VIOLATION_PAGE_DEFAULT });

/**
 * The list's body in the order of the page's fetchList; what is not asked is not in it (the page's undefined values drop out of the JSON).
 * filters: { entityTypes: [codes], statuses: [codes], unread, severe, correctable, pending, start, end } (start / end: ms).
 */
export function violationListBody({ page, pageSize, filters = {} }) {
    const b = { dataFlag: true, warnFlag: 0 };
    if (filters.entityTypes?.length) b.violationEntityTypes = [...filters.entityTypes];
    if (filters.start !== undefined) b.violationStartTime = filters.start;
    if (filters.end !== undefined) b.violationEndTime = filters.end;
    if (filters.statuses?.length) b.violationStatus = [...filters.statuses];
    if (filters.correctable) b.correctableFlag = true;
    if (filters.severe) b.severePunishmentFlag = true;
    if (filters.unread) b.readMark = 0;
    b.pageNo = page;
    b.pageSize = pageSize;
    if (filters.pending) b.filterStatus = 'COMPOSITE';
    return b;
}

/** The risk tab's violation call: the list's body at 100 a page, no filter. */
export const riskListBody = ({ page = 1, pageSize = RISK_PAGE_SIZE } = {}) => ({ dataFlag: true, warnFlag: 0, pageNo: page, pageSize });

/** The risk tab's four negative-feedback calls: "需整改" (rectifySearch 1) and "控流" (controlFlowSearch 1), for items (timeWindowCode the text "30") and for logistics (the number 30). */
export const itemBadcaseBody = ({ controlFlow }) => ({ controlFlowSearch: controlFlow ? 1 : 0, negativePayPkgCntAsc: 0, pageNo: 1, pageSize: 10, rectifySearch: controlFlow ? 0 : 1, timeWindowCode: '30' });
export const logisticsBadcaseBody = ({ controlFlow }) => ({
    controlFlowSearch: controlFlow ? 1 : 0, pageNo: 1, pageSize: 10, rectifySearch: controlFlow ? 0 : 1, shipLogisticsNegativeCountOrderField: 0, showNeedSolve: 0, timeWindowCode: 30,
});

/** 举报用户: the list the page loads with no filter: all statuses (-1), all reasons (the text " ", a single space), page 1 of 10. */
export const COMPLAINT_STATUS_ALL = -1;
export const complaintListBody = ({ page, pageSize }) => ({ status: COMPLAINT_STATUS_ALL, complaintTag: ' ', pageSize, pageNo: page });
/** The 下单黑名单管理 tab's list (a GET): no user id, the page's own initial query. */
export const blockUsersQuery = ({ page, pageSize }) => ({ userId: '', pageNo: page, pageSize });

/** 发货负反馈: the two windows of the page's switch. */
export const WINDOWS = Object.freeze({
    1: Object.freeze({ code: 1, label: '上一个自然周' }),
    2: Object.freeze({ code: 2, label: '上上个自然周' }),
});
export const SUGGEST_TYPES = Object.freeze({
    1: Object.freeze({ code: 1, key: 'must', label: '重点关注商品' }),
    2: Object.freeze({ code: 2, key: 'suggest', label: '建议关注商品' }),
});
export const shipOverallBody = (window) => ({ timeWindowCode: window });
export const shipImproveBody = (window) => ({ timeWindowCode: window });
/** sort 1 is the page's default (the rate descending); 2 is ascending. */
export const shipItemsBody = ({ window, suggestType, page, pageSize }) => ({ timeWindowCode: window, suggestType, pageNo: page, pageSize, sort: 1 });
/** The reward items: the page writes camelCase and its request layer sends snake_case (transform: true); this is what the captured request carries. page_index counts from 0. */
export const encourageBody = ({ index, pageSize }) => ({ page_index: index, page_size: pageSize, selected_date: 'SEVEN_DAYS' });

// ── the answers ──

/** The inner verdict many of these answers carry in data.result: false is the platform's "no". */
function checkResult(data, what) {
    if (data.result === undefined) return;
    if (!isObject(data.result) || typeof data.result.success !== 'boolean') throw changed(`${what}: data.result has no success`);
    if (!data.result.success) {
        throw new XhsError('PLATFORM_ERROR', `${what}: the platform answered result.success false (code ${data.result.code ?? '-'})`, { hint: 'The outer answer was ok; nothing was returned for it.' });
    }
}
function dataObject(data, what) {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    checkResult(data, what);
    return data;
}
function listOf(data, field, what) {
    if (!Array.isArray(data[field])) throw changed(`${what}: the answer has no ${field} list; a missing list is not an empty result`);
    return data[field];
}
function countOf(data, field, what) {
    if (!isCount(data[field])) throw changed(`${what}: ${field} ${JSON.stringify(data[field])} is not a count`);
    return data[field];
}
const text = (v) => (typeof v === 'string' ? v : null);
const keysOf = (rows) => [...new Set(rows.flatMap((r) => (isObject(r) ? Object.keys(r) : [])))].sort();

/** greyStatus of the scenes asked: each a boolean (a missing one is a changed answer, not "off"). */
export function readGrey(data, scenes) {
    const d = dataObject(data, '灰度检查');
    if (!isObject(d.greyStatus)) throw changed('灰度检查: the answer has no greyStatus');
    const flags = {};
    for (const s of scenes) {
        if (typeof d.greyStatus[s] !== 'boolean') throw changed(`灰度检查: greyStatus.${s} is not a boolean`);
        flags[s] = d.greyStatus[s];
    }
    return { flags, other: Object.keys(d.greyStatus).filter((k) => !scenes.includes(k)).sort() };
}

// ── 店铺状态 (check_detail) ──

/** The page's tags for healthStatus: 正常, 有违规, 有严重违规 (and the sentences of its 状态解读 drawer). */
export const HEALTH_STATUS = Object.freeze({
    0: Object.freeze({ key: 'normal', label: '正常', rule: null }),
    1: Object.freeze({ key: 'violation', label: '有违规', rule: '近七日内有已处罚及处罚中的违规记录，店铺状态会转为“有违规”' }),
    2: Object.freeze({ key: 'severe', label: '有严重违规', rule: '有已落罚及处罚中的"严重违规"违规记录未处理，店铺状态会转为"有严重违规"' }),
});
export const HEALTH_DEFINITIONS = Object.freeze({
    status: '店铺状态：提示店铺当前是否有生效中的违规或者严重违规，仅做状态提示，不会产生额外的处罚',
    severe: '严重违规：提示当前店铺是否有生效中的严重违规及个数',
    warning: '高危预警：提示当前店铺是否有目前未处罚但需要注意、避免后续违规可能带来影响经营的预警及个数',
});

export function readHealthDetail(data) {
    const d = dataObject(data, '店铺状态');
    const h = d.healthDetail;
    if (!isObject(h)) throw changed('店铺状态: the answer has no healthDetail');
    if (!Number.isInteger(h.healthStatus)) throw changed(`店铺状态: healthStatus ${JSON.stringify(h.healthStatus)} is not a status code`);
    for (const f of ['hasHighRiskViolation', 'hasHighRiskWarning']) if (typeof h[f] !== 'boolean') throw changed(`店铺状态: ${f} is not a boolean`);
    for (const f of ['highRiskViolationCnt', 'highRiskWarningCnt']) if (!isCount(h[f])) throw changed(`店铺状态: ${f} ${JSON.stringify(h[f])} is not a count`);
    const problems = [];
    const known = HEALTH_STATUS[h.healthStatus];
    if (!known) problems.push(`healthStatus ${h.healthStatus} is not one of the page's 0 / 1 / 2: the page shows no tag for it`);
    // the page prints a count only when its flag is true
    if (!h.hasHighRiskViolation && h.highRiskViolationCnt > 0) problems.push(`hasHighRiskViolation is false but highRiskViolationCnt is ${h.highRiskViolationCnt}: the page shows 0`);
    if (!h.hasHighRiskWarning && h.highRiskWarningCnt > 0) problems.push(`hasHighRiskWarning is false but highRiskWarningCnt is ${h.highRiskWarningCnt}: the page shows 0`);
    return {
        status: { code: h.healthStatus, key: known?.key ?? null, label: known?.label ?? null, rule: known?.rule ?? null },
        severeViolation: { has: h.hasHighRiskViolation, count: h.hasHighRiskViolation ? h.highRiskViolationCnt : 0, reported: h.highRiskViolationCnt },
        highRiskWarning: { has: h.hasHighRiskWarning, count: h.hasHighRiskWarning ? h.highRiskWarningCnt : 0, reported: h.highRiskWarningCnt },
        other: Object.keys(h).filter((k) => !['healthStatus', 'hasHighRiskViolation', 'highRiskViolationCnt', 'hasHighRiskWarning', 'highRiskWarningCnt'].includes(k)).sort(),
        problems,
    };
}

// ── the dictionaries ──

function dictionary(list, valueField, what) {
    const seen = new Set();
    return list.map((e, i) => {
        if (!isObject(e) || !Number.isInteger(e[valueField]) || typeof e.displayName !== 'string' || e.displayName === '') throw changed(`${what}: entry ${i + 1} has no ${valueField} and displayName`);
        if (seen.has(e[valueField])) throw changed(`${what}: ${e[valueField]} is listed twice`);
        seen.add(e[valueField]);
        return { code: e[valueField], name: e.displayName };
    });
}
/** 违规对象 (violationEntity): 999 is "全部" (the page leaves it out of its drop-down); the page's enum names 0 shop, 1 item, 2 user, 3 note, 4 live. */
export function readEntityEnum(data) {
    const d = dataObject(data, '违规对象字典');
    return dictionary(listOf(d, 'violationEntity', '违规对象字典'), 'type', '违规对象字典');
}
/** 处罚状态 (violationStatus): the page's enum -1 REVOCATION, 0 WAIT, 1 PROCESSED, 2 PUNISHING. */
export function readStatusEnum(data) {
    const d = dataObject(data, '处罚状态字典');
    return dictionary(listOf(d, 'violationStatus', '处罚状态字典'), 'violationStatus', '处罚状态字典');
}
/** 违规原因 options: {tagName, tagIds[]} (the page joins the ids with "," and sends them back as tagIdGroup). */
export function readUserTags(data) {
    const d = dataObject(data, '违规原因字典');
    return listOf(d, 'tags', '违规原因字典').map((t, i) => {
        if (!isObject(t) || typeof t.tagName !== 'string' || t.tagName === '' || !Array.isArray(t.tagIds) || t.tagIds.some((x) => typeof x !== 'string')) throw changed(`违规原因字典: entry ${i + 1} has no tagName and tagIds`);
        return { name: t.tagName, ids: [...t.tagIds] };
    });
}

// ── violations ──

/** Entity types whose entity id is a platform id (item, note, live room, order, live info); a shop's is the seller id and an account's the user id: never returned. */
const PUBLIC_ENTITY_ID = new Set([1, 3, 4, 8, 9]);
export const ROW_KEYS = Object.freeze([
    'violationId', 'violationTime', 'violationEntityType', 'violationEntityId', 'violationReason', 'tagId', 'violationLevel', 'violationStatusInfo', 'appealStatusInfo', 'canAppeal', 'canPunished',
    'correctableFlag', 'examStatus', 'severePunishmentFlag', 'warnFlag', 'readMark', 'isTrade', 'tenant', 'violationActions', 'appealDeadline', 'examDeadline', 'periodEndTime',
]);
/** "No end": the page prints no end for a periodEndTime of 2100-01-01 (4102416e6 seconds, in ms). */
export const NO_END_MS = 4102416000000;

function namedCode(v, codeField, what, problems) {
    if (v === undefined || v === null) return null;
    if (!isObject(v) || !Number.isInteger(v[codeField]) || typeof (v.displayName ?? v.name) !== 'string') {
        problems.push(`${what}: ${JSON.stringify(v)} is not {${codeField}, name}`);
        return null;
    }
    return { code: v[codeField], name: v.displayName ?? v.name };
}
const optionalBoolean = (v, what, problems) => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'boolean') { problems.push(`${what} is not a boolean`); return null; }
    return v;
};
const optionalNumber = (v, what, problems) => {
    if (v === undefined || v === null) return null;
    if (!isFiniteNumber(v)) { problems.push(`${what} is not a number`); return null; }
    return v;
};
function timeField(v, what, problems) {
    if (v === undefined || v === null) return undefined;
    if (!isFiniteNumber(v)) { problems.push(`${what} ${JSON.stringify(v)} is not a millisecond time`); return undefined; }
    return { ms: v, beijing: beijing(v) };
}

/** One violation row as it is returned by default: the fields seen on the account (2026-10-13) and the deadlines the page reads; the rest is named, not shown. */
function violationRow(r, i, problems, withheld) {
    if (!isObject(r)) throw changed(`violation row ${i + 1} is not an object`);
    if (typeof r.violationId !== 'string' || r.violationId === '') throw changed(`violation row ${i + 1} has no violationId`);
    if (!isFiniteNumber(r.violationTime)) throw changed(`violation ${r.violationId} has no violationTime (milliseconds)`);
    const entity = namedCode(r.violationEntityType, 'type', `violation ${r.violationId} violationEntityType`, problems);
    if (!entity) throw changed(`violation ${r.violationId} has no violationEntityType`);
    const status = namedCode(r.violationStatusInfo, 'violationStatus', `violation ${r.violationId} violationStatusInfo`, problems);
    if (!status) throw changed(`violation ${r.violationId} has no violationStatusInfo`);
    const where = `violation ${r.violationId}`;
    const level = namedCode(r.violationLevel, 'violationLevel', `${where} violationLevel`, problems);
    const appeal = namedCode(r.appealStatusInfo, 'appealStatus', `${where} appealStatusInfo`, problems);
    const publicId = PUBLIC_ENTITY_ID.has(entity.code) && typeof r.violationEntityId === 'string' && r.violationEntityId !== '';
    for (const k of Object.keys(r)) {
        if (!ROW_KEYS.includes(k) || (k === 'violationEntityId' && !publicId)) withheld.add(k);
    }
    const actions = [];
    if (r.violationActions !== undefined && r.violationActions !== null) {
        if (!Array.isArray(r.violationActions)) problems.push(`${where} violationActions is not a list`);
        else {
            for (const g of r.violationActions) {
                const owner = isObject(g) ? namedCode(g.entityType, 'type', `${where} violationActions.entityType`, problems) : null;
                if (!isObject(g) || !Array.isArray(g.actions)) { problems.push(`${where}: a violationActions entry has no actions list`); continue; }
                actions.push({
                    entityType: owner,
                    actions: g.actions.filter((a) => isObject(a) && typeof a.displayName === 'string').map((a) => ({ code: text(a.actionCode), name: a.displayName })),
                });
            }
        }
    }
    const out = {
        violationId: r.violationId,
        time: { ms: r.violationTime, beijing: beijing(r.violationTime) },
        entityType: entity,
        ...(publicId ? { entityId: r.violationEntityId } : {}),
        reason: text(r.violationReason),
        tagId: text(r.tagId),
        level,
        status,
        appeal: appeal ? { ...appeal, canAppeal: optionalBoolean(r.canAppeal, `${where} canAppeal`, problems) } : { canAppeal: optionalBoolean(r.canAppeal, `${where} canAppeal`, problems) },
        correctable: optionalBoolean(r.correctableFlag, `${where} correctableFlag`, problems),
        examStatus: text(r.examStatus),
        severe: optionalBoolean(r.severePunishmentFlag, `${where} severePunishmentFlag`, problems),
        warnFlag: optionalNumber(r.warnFlag, `${where} warnFlag`, problems),
        readMark: optionalNumber(r.readMark, `${where} readMark`, problems),
        unread: r.readMark === undefined || r.readMark === null ? null : r.readMark === 0,
        canPunished: optionalBoolean(r.canPunished, `${where} canPunished`, problems),
        isTrade: optionalBoolean(r.isTrade, `${where} isTrade`, problems),
        tenant: text(r.tenant),
        actions,
    };
    const deadlines = {};
    for (const [field, label] of [['appealDeadline', 'appeal'], ['examDeadline', 'exam'], ['periodEndTime', 'periodEnd']]) {
        const t = timeField(r[field], `${where} ${field}`, problems);
        if (t) deadlines[label] = label === 'periodEnd' && t.ms === NO_END_MS ? { ...t, noEnd: true } : t;
    }
    if (Object.keys(deadlines).length) out.deadlines = deadlines;
    return out;
}

/**
 * ark/violation/list (and risk/list, the same body and the same answer): `counts` is the platform's row total for the filters sent and `dtos` the page's rows; both must be there (an
 * empty `dtos` is a real empty answer, a missing one is a changed answer). By default each row is the whitelist above; raw returns them as sent.
 */
export function readViolationList(data, what, { raw = false } = {}) {
    const d = dataObject(data, what);
    const total = countOf(d, 'counts', what);
    const list = listOf(d, 'dtos', what);
    const problems = [];
    const withheld = new Set();
    const rows = list.map((r, i) => violationRow(r, i, problems, withheld));
    return { total, read: list.length, rows, rawRows: raw ? list : null, withheld: [...withheld].sort(), problems, keys: keysOf(list) };
}

/** The count a count-only call of the page reads (`counts`). */
export function readCountOnly(data, what) {
    const d = dataObject(data, what);
    return countOf(d, 'counts', what);
}

// ── 风险 diagnosis (the newer page's 店铺体检 tab) ──

/** 负反馈: {count, badCaseList}; the rows were never seen (empty on the account), so they are counted and their keys named. */
export function readBadcaseList(data, what, { raw = false } = {}) {
    const d = dataObject(data, what);
    const count = countOf(d, 'count', what);
    const list = listOf(d, 'badCaseList', what);
    return { count, read: list.length, rowKeys: keysOf(list), rows: raw ? list : null };
}

/** 高价商品: sellerHighPriceInfo; the page reads highPriceItemNum alone (a row of the risk list when it is above 0), the rest is named by what the answer carries. */
export function readHighPrice(data) {
    const d = dataObject(data, '高价商品提示');
    const h = d.sellerHighPriceInfo;
    if (!isObject(h)) throw changed('高价商品提示: the answer has no sellerHighPriceInfo');
    if (!isCount(h.highPriceItemNum)) throw changed(`高价商品提示: highPriceItemNum ${JSON.stringify(h.highPriceItemNum)} is not a count`);
    const fields = {};
    for (const [k, v] of Object.entries(h)) {
        if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') fields[k] = v;
    }
    return { highPriceItemNum: h.highPriceItemNum, fields };
}

/** 经营建议 (risk/advice): stats[{tagCode, count, …}]; the page keeps the entries whose count is above 0 and shows each as one row. */
export function readRiskAdvice(data, { raw = false } = {}) {
    const d = dataObject(data, '经营建议');
    const list = listOf(d, 'stats', '经营建议');
    const problems = [];
    let counted = 0;
    for (const [i, s] of list.entries()) {
        if (!isObject(s) || !isFiniteNumber(s.count)) { problems.push(`经营建议 entry ${i + 1} has no numeric count: the page's rule (count above 0) cannot be applied to it`); continue; }
        if (s.count > 0) counted += 1;
    }
    return { entries: list.length, shown: counted, rowKeys: keysOf(list), rows: raw ? list : null, problems };
}

/**
 * What the page derives from the seven answers (page code, not a platform field): the tab counts and the banner. Every violation row is one violation-risk row; each non-empty
 * negative-feedback list is ONE row (not its count); the high-price info is one row when highPriceItemNum is above 0, and each advice entry with a count above 0 is one row more.
 * The banner is DANGER when a violation row is not a warning and not 待处罚 (WAIT), or a controlled-flow negative-feedback list is non-empty, or a high-price or advice row exists;
 * WARNING when a violation row is a warning or WAIT, or a rectify-only negative-feedback list is non-empty; NO_RISK otherwise.
 */
export function riskSummary({ rows, badcases, highPrice, advice }) {
    const violationRows = rows.length;
    const feedbackRows = badcases.filter((b) => b.count > 0);
    const priceRows = (highPrice > 0 ? 1 : 0) + advice;
    const danger = rows.some((r) => !r.warnFlag && r.status?.code !== 0) || feedbackRows.some((b) => b.controlFlow) || priceRows > 0;
    const warning = rows.some((r) => r.warnFlag || r.status?.code === 0) || feedbackRows.some((b) => !b.controlFlow);
    return {
        tabs: {
            all: violationRows + feedbackRows.length + priceRows,
            violation: violationRows,
            negativeFeedback: feedbackRows.length,
            highPriceAndAdvice: priceRows,
        },
        banner: danger ? 'DANGER_RISK' : warning ? 'WARNING_RISK' : 'NO_RISK',
        bannerText: { NO_RISK: '店铺经营状况良好，未检测到待优化项', WARNING_RISK: '检测到待优化项，及时处理可避免影响', DANGER_RISK: '检测到影响经营的待优化项，建议优先处理可整改事项' }[danger ? 'DANGER_RISK' : warning ? 'WARNING_RISK' : 'NO_RISK'],
    };
}

// ── 举报用户 ──

/** The three report scenes the page offers (its own constant), by the title it matches the platform's scenes on. */
export const REPORT_SCENES = Object.freeze({ 异常下单: 'order', 异常售后: 'after-sales', 异常会话: 'session' });
/** The page's status filter / tag colours: 待审核 0, 审核通过 1, 审核驳回 2, 部分通过 3 (-1 is "全部"). */
export const COMPLAINT_STATUS = Object.freeze({ 0: '待审核', 1: '审核通过', 2: '审核驳回', 3: '部分通过' });
/** The page's note on the daily limit (the tooltip of 去举报). */
export const REPORT_LIMIT_NOTE = '每种场景每天最多可举报5次';

export function readComplaintScenes(data) {
    const d = dataObject(data, '举报场景');
    return listOf(d, 'scenes', '举报场景').map((s, i) => {
        if (!isObject(s) || typeof s.scene !== 'string' || s.scene === '' || typeof s.isLimit !== 'boolean'
            || !Array.isArray(s.complaintTag) || s.complaintTag.some((t) => typeof t !== 'string')) throw changed(`举报场景: entry ${i + 1} has no scene, isLimit and complaintTag`);
        return { scene: s.scene, pageCard: REPORT_SCENES[s.scene] ?? null, dailyLimitReached: s.isLimit, reasons: [...s.complaintTag] };
    });
}

/** 举报单 list: {dtos, total}; no report was ever seen on the account, so the rows are counted and their keys named (the target ids are consumers'). */
export function readComplaintList(data, { raw = false } = {}) {
    const d = dataObject(data, '举报单列表');
    const total = countOf(d, 'total', '举报单列表');
    const list = listOf(d, 'dtos', '举报单列表');
    return { total, read: list.length, rowKeys: keysOf(list), rows: raw ? list : null, list };
}

/** 下单黑名单: {blacklistedUsers, total}; the rows are users (nickname, user id): counted only, --raw returns them. */
export function readBlockUsers(data, { raw = false } = {}) {
    const d = dataObject(data, '下单黑名单');
    const total = countOf(d, 'total', '下单黑名单');
    const list = listOf(d, 'blacklistedUsers', '下单黑名单');
    return { total, read: list.length, rowKeys: keysOf(list), rows: raw ? list : null, list };
}

// ── 发货负反馈 ──

/** sellerVersion of the shop's score: the page loads a different score component for 1..4 and shows a banner (发货物流负反馈将下线，改看店铺分页) for 1. */
export function readScoreVersion(data) {
    const d = dataObject(data, '店铺分版本');
    if (!Number.isInteger(d.sellerVersion)) throw changed(`店铺分版本: sellerVersion ${JSON.stringify(d.sellerVersion)} is not an integer`);
    return { sellerVersion: d.sellerVersion, retirementBanner: d.sellerVersion === 1 };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / 86400000;
const weekdayOf = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** The last natural week (Monday .. Sunday) that ended before `today` (a Beijing day): "上一个自然周". */
export function lastNaturalWeek(today) {
    const wd = weekdayOf(today);                // 0 Sunday .. 6 Saturday
    const sinceSunday = wd === 0 ? 7 : wd;      // days back to the Sunday before today
    const end = addDays(today, -sinceSunday);
    return { start: addDays(end, -6), end };
}

const RATES = Object.freeze(['shipRate', 'shipRateIndustryAverage', 'shipRateIndustryAverageMultiple', 'shipRatePercentageChange']);
/**
 * ship_overall_data's overallData for one window: the period the platform names, the rate and its comparison, the order counts and (when the answer has it) the problem distribution.
 * The window is checked against the answer's own period: seven days, Monday to Sunday; window 2 ends the day before window 1 starts (checkWindows).
 */
export function readShipOverall(data, window) {
    const d = dataObject(data, `数据总览 窗口 ${window}`);
    const o = d.overallData;
    if (!isObject(o)) throw changed(`数据总览 窗口 ${window}: the answer has no overallData`);
    for (const f of ['periodStartDate', 'periodEndDate']) if (typeof o[f] !== 'string' || !DAY.test(o[f])) throw changed(`数据总览 窗口 ${window}: ${f} ${JSON.stringify(o[f])} is not YYYY-MM-DD`);
    for (const f of RATES) if (!isFiniteNumber(o[f])) throw changed(`数据总览 窗口 ${window}: ${f} ${JSON.stringify(o[f])} is not a number`);
    for (const f of ['payPackageCount', 'shipPackageCount']) if (!isCount(o[f])) throw changed(`数据总览 窗口 ${window}: ${f} ${JSON.stringify(o[f])} is not a count`);
    let diagnosis = null;
    if (o.diagnosisList !== undefined && o.diagnosisList !== null) {
        if (!Array.isArray(o.diagnosisList)) throw changed(`数据总览 窗口 ${window}: diagnosisList is not a list`);
        diagnosis = o.diagnosisList.map((e, i) => {
            if (!isObject(e) || typeof e.tagName !== 'string' || !isFiniteNumber(e.tagPercentage) || !isFiniteNumber(e.tagValue)) throw changed(`数据总览 窗口 ${window}: diagnosisList entry ${i + 1} has no tagName, tagPercentage and tagValue`);
            return { tagName: e.tagName, share: e.tagPercentage, count: e.tagValue };
        });
    }
    return {
        window,
        label: WINDOWS[window]?.label ?? null,
        period: { start: o.periodStartDate, end: o.periodEndDate },
        shipRate: o.shipRate,
        industryAverage: o.shipRateIndustryAverage,
        multipleOfIndustryAverage: o.shipRateIndustryAverageMultiple,
        changeFromPreviousWeek: o.shipRatePercentageChange,
        negativeFeedbackOrders: o.shipPackageCount,
        paidOrders: o.payPackageCount,
        diagnosis,
        other: Object.keys(o).filter((k) => ![...RATES, 'periodStartDate', 'periodEndDate', 'payPackageCount', 'shipPackageCount', 'diagnosisList'].includes(k)).sort(),
    };
}

/** The week a window is: window 1 is the last natural week before `today`, window 2 the one before it. */
export function expectedWindow(window, today) {
    const w = lastNaturalWeek(today);
    if (window === 1) return w;
    return { start: addDays(w.start, -7 * (window - 1)), end: addDays(w.end, -7 * (window - 1)) };
}

/** The checks that hold a window's reading to what the page says it is. `today`: the Beijing day of the run. */
export function checkWindow(reading, today) {
    const { start, end } = reading.period;
    const problems = [];
    const span = dayNumber(end) - dayNumber(start);
    const expected = expectedWindow(reading.window, today);
    const checks = {
        sevenDays: span === 6,
        startsOnMonday: weekdayOf(start) === 1,
        isTheWeekAsked: expected.start === start && expected.end === end,
        rateIsOrdersRatio: null,
    };
    if (!checks.sevenDays) problems.push(`window ${reading.window}: the period ${start}..${end} is ${span + 1} days, not a natural week of 7`);
    if (!checks.startsOnMonday) problems.push(`window ${reading.window}: the period starts on a day that is not a Monday`);
    if (!checks.isTheWeekAsked) problems.push(`window ${reading.window} is ${start}..${end}, not ${expected.start}..${expected.end} (${WINDOWS[reading.window]?.label ?? 'the window asked'} as of ${today})`);
    // the page prints "负反馈订单 X / 支付订单 Y" under the rate: the rate is X / Y when X is above 0 (at 0 every formula gives 0 and nothing can be said)
    if (reading.negativeFeedbackOrders > 0 && reading.paidOrders > 0) {
        checks.rateIsOrdersRatio = Math.abs(reading.shipRate - reading.negativeFeedbackOrders / reading.paidOrders) < 0.0001;
        if (!checks.rateIsOrdersRatio) problems.push(`window ${reading.window}: shipRate ${reading.shipRate} is not ${reading.negativeFeedbackOrders} / ${reading.paidOrders}`);
    }
    return { checks, problems };
}

/** Two windows read together: window 2 is the natural week before window 1. */
export function checkWindowPair(w1, w2) {
    const adjacent = addDays(w2.period.end, 1) === w1.period.start;
    return { adjacent, problems: adjacent ? [] : [`window 2 (${w2.period.start}..${w2.period.end}) is not the week right before window 1 (${w1.period.start}..${w1.period.end})`] };
}

const IMPROVE_FIELDS = Object.freeze([
    'mustItemCount', 'suggestItemCnt', 'mustImprovedItemCnt', 'minSuggestItemCnt', 'suggestImprovedItemCnt', 'shipNegativeFeedbackRate', 'forecastShipNegativeFeedbackRate',
]);
/** What the page prints of ship_improve_overall, and with which words (page code); the others are named for what they say, and are not shown by the page. */
export const IMPROVE_LABELS = Object.freeze({
    mustItemCount: '重点关注商品数', suggestItemCnt: '建议关注商品数', mustImprovedItemCnt: '重点关注商品·已优化商品数', minSuggestItemCnt: '建议关注商品·建议至少优化商品数',
    suggestImprovedItemCnt: '建议关注商品·已优化商品数', shipNegativeFeedbackRate: '发货负反馈率', forecastShipNegativeFeedbackRate: '优化后预测发货负反馈率',
});

export function readShipImprove(data, window) {
    const d = dataObject(data, `优化总览 窗口 ${window}`);
    const o = d.overallData;
    if (!isObject(o)) throw changed(`优化总览 窗口 ${window}: the answer has no overallData`);
    const shown = {};
    for (const f of IMPROVE_FIELDS) {
        if (!isFiniteNumber(o[f])) throw changed(`优化总览 窗口 ${window}: ${f} ${JSON.stringify(o[f])} is not a number`);
        shown[f] = o[f];
    }
    const notShown = {};
    const otherNames = [];
    for (const [k, v] of Object.entries(o)) {
        if (IMPROVE_FIELDS.includes(k)) continue;
        if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') notShown[k] = v;
        else otherNames.push(k);
    }
    return {
        window,
        shown,
        notShown,
        otherNames: otherNames.sort(),
        // the answer's own window field: 0 on the account for a request of 1 — it does not state the window it answers
        answeredWindowCode: Number.isInteger(o.timeWindowCode) ? o.timeWindowCode : null,
        statesItsWindow: Number.isInteger(o.timeWindowCode) && o.timeWindowCode === window,
    };
}

/** ship_item_list: {itemList, total}; no row was ever seen on the account, so the rows are counted and their keys named (item names are titles). */
export function readShipItems(data, what, { raw = false } = {}) {
    const d = dataObject(data, what);
    const total = countOf(d, 'total', what);
    const list = listOf(d, 'itemList', what);
    return { total, read: list.length, rowKeys: keysOf(list), rows: raw ? list : null, list };
}

/** The reward items (fulfilllment/encourage/listitem, answered in snake_case): item_infos, total (the page's pager total and its card) and all_item_total (the page does not read it). */
export function readEncourage(data, { raw = false } = {}) {
    const d = dataObject(data, '可获得奖励商品');
    const total = countOf(d, 'total', '可获得奖励商品');
    const list = listOf(d, 'item_infos', '可获得奖励商品');
    let allItemTotal = null;
    if (d.all_item_total !== undefined && d.all_item_total !== null) allItemTotal = countOf(d, 'all_item_total', '可获得奖励商品');
    return { total, read: list.length, allItemTotal, rowKeys: keysOf(list), rows: raw ? list : null, list };
}

/** The platform's own count against the list it counts: the card of a window's item type against that type's list total. */
export function cardAgainstList({ card, listTotal, label }) {
    return { label, card, listTotal, agree: card === listTotal };
}

// ── what a violation list's filters came to ──

/**
 * What a violation list can be held to without any filter on it: each row's status and object type are in the platform's own dictionaries, its reason tag is in the reason
 * dictionary, the page's two counts (unread, pending) are not above the list total, and — when every row was read — the unread count is the rows with readMark 0.
 * `total` is the list's own total; `filtered` is true when a filter was sent (the counts are then over the whole list, which was not read).
 */
export function violationChecks({ rows, statuses, entityTypes, reasons, unread, pending, total, complete, filtered }) {
    const problems = [];
    const hasCode = (dict, code) => dict.some((e) => e.code === code);
    const statusOk = rows.length ? rows.every((r) => hasCode(statuses, r.status.code)) : null;
    const entityOk = rows.length ? rows.every((r) => hasCode(entityTypes, r.entityType.code)) : null;
    const tagged = rows.filter((r) => r.tagId);
    const reasonOk = tagged.length ? tagged.every((r) => reasons.some((e) => e.ids.includes(r.tagId))) : null;
    for (const r of rows) {
        if (!hasCode(statuses, r.status.code)) problems.push(`violation ${r.violationId}: status ${r.status.code} is not in the platform's 处罚状态 dictionary`);
        if (!hasCode(entityTypes, r.entityType.code)) problems.push(`violation ${r.violationId}: object type ${r.entityType.code} is not in the platform's 违规对象 dictionary`);
    }
    const checks = { statusesInDictionary: statusOk, entityTypesInDictionary: entityOk, reasonsInDictionary: reasonOk, countsNotAboveTotal: null, unreadAgainstRows: null };
    if (!filtered) {
        checks.countsNotAboveTotal = unread <= total && pending <= total;
        if (!checks.countsNotAboveTotal) problems.push(`the unread count (${unread}) or the pending count (${pending}) is above the list total (${total})`);
        if (complete) {
            const fromRows = rows.filter((r) => r.readMark === 0).length;
            checks.unreadAgainstRows = { platform: unread, rows: fromRows, agree: fromRows === unread };
            if (fromRows !== unread) problems.push(`the platform counts ${unread} unread but ${fromRows} of the ${rows.length} rows have readMark 0`);
        }
    }
    return { checks, problems };
}

export const VIOLATION_UNITS = Object.freeze({
    times: 'violation time, deadlines and period end are milliseconds since the epoch; shown in Beijing time',
    counts: 'violations (rows of ark/violation/list: `counts` is the platform\'s total for the filters sent)',
    flags: 'readMark 0 is unread (page code: a row with readMark 0 shows a red dot); warnFlag 0 is a violation and 1 a warning (the 预警 tab sends 1)',
});
export const FEEDBACK_UNITS = Object.freeze({
    rates: 'fractions (1 = 100%): the page prints (100 × rate).toFixed(2)%; source: page code only — the account\'s rate is 0 so no second source could confirm it',
    orders: '订单 (packages): 负反馈订单 and 支付订单 as the page labels them',
    dates: 'Beijing calendar days, YYYY-MM-DD, as the platform states the period',
});
