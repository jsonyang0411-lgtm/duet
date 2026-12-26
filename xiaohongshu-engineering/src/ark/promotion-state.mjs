// 促销组与直播间秒杀的状态类写（暂停 / 继续 / 结束 / 删除）的纯函数部分：请求、页面自己的规则、读回的规则。Pure — no browser, no network.
//
// What these writes are: the buyer-visible switches of a promotion that is already built. A 单品特价 / 限时抢购 group, a 定金预售 and a 直播间秒杀 each have a row in a list the seller keeps; the row's
// buttons 暂停 / 继续 / 结束 / 删除 change what buyers get. Creating, editing, copying, adding or taking away SKUs, the batch cancel and the Excel forms are other writes and are NOT built here.
//
// Where each request comes from (promotionark's public bundles; the spec read from them is agent-evidence/marketing.md §3.3, §3.4, §4.3):
//   单品特价 / 限时抢购 list (chunk 5109, module 42724)
//       the row's buttons are computed by the page itself from status, businessType, taskStatus and the CLOCK (ew, @35135-36421) — the server sends no `actions[]` for this list;
//       暂停 / 继续 = long task promotion_active_group, input.extra {group_id, active: offline | online} (p, @37690-37831; the page's poller resolves on any FINISHED task, so the page
//       itself never reads result.success: the read-back is what says what happened);   删除 = DELETE /api/edith/promotion/group/{id} (module 2116 in chunk 3924, transform:false)
//   定金预售 manage page (chunk 5108, module 67182; helpers chunk 5400 module 87021)
//       the list is GET promotion/group/display {tool_code: presale, active, valid | status, group_keyword, page_no, page_size} → data.data_list (rows may even be JSON text: helper h);
//       结束 = PUT /api/edith/promotion/group/{id}/active_new {action: offline} (@13740-14100), offered for status 0 / 1 only (O1)
//   直播间秒杀: three generations of the same list, told apart by two gray reads (chunk 3924 module 52425 @65205-66700): GET live-flash/cut_flow?scene=FlashV3 hit → the V3 manage page
//       (chunk 7251, module 21201: 暂停 for 未开始 / 进行中, 继续 for 已暂停, 删除 always); else scene=Flash hit → the classic list (chunk 3924 @60000-62926) and else the oldest page
//       (chunk 3924 @10900-12400): 暂停 / 继续 only for 进行中 / 已暂停, 删除 always. 暂停 / 继续 = PUT /api/edith/live-flash/group/{id}/active {action} (module 85593 d, chunk 194);
//       删除 = the same DELETE promotion/group/{id} as above (module 2116).
//
// What has been seen on the real platform (2026-10-13, read only): the cut_flow answer {hit: true} for FlashV3, and EMPTY answers of GET promotion/groups, GET live-flash/group (status 4 and 3) and GET
// promotion/group/display (data {response: {success, msg, code}, data_list: [], total: 0}). The account has no such activity, so every ROW shape here is the page's, never seen: a row that
// is not what the page code reads is SCHEMA_MISMATCH and nothing is sent. Where the page falls back (a missing businessType is "单品特价", a missing taskStatus is "no task") the
// fallback is named below where it is used and reported with the row — it is the page's default, not the platform's word.

import { XhsError, usageError } from '../errors.mjs';
import { reportedTotal } from '../paging.mjs';
import { LONG_TASK_HEADER, LONG_TASK_PATHS, longTaskBody, parseSubmitAnswer, pollLongTask, taskDetailSpec, taskVerdict } from './long-task.mjs';
import { TOOL_APPS, TOOL_PATHS, listOrEmptyAtZero } from './promotion-tools.mjs';
import { fromWire, toWire } from './wire-case.mjs';

/** The front end that owns every one of these requests (src/sign.mjs: md5, no X-S-Common). */
export const PROMOTION_APP = TOOL_APPS.promotionark;

/** The long task of 暂停 / 继续 (the page's own names). */
export const ACTIVE_TASK = Object.freeze({ taskName: 'promotion_active_group', moduleName: 'jpromotion-service-longtask' });

/** The reads (GET). The writes' paths are built by the functions below. */
export const STATE_PATHS = Object.freeze({
    groups: TOOL_PATHS.promotionGroups,         // the same lists `promotion-groups` and `live-flash` read (src/ark/promotion-tools.mjs)
    presaleList: 'edith:/promotion/group/display',
    flashGroups: TOOL_PATHS.liveFlashGroups,
    cutFlow: 'edith:/live-flash/cut_flow',
});

/** The page's list size (10) and how far a lookup by id reads before it gives up. */
export const LOOKUP_PAGE_SIZE = 10;
export const MAX_LOOKUP_PAGES = 30;
/** The read-back lags the write a few seconds (a list read from a cache: live 2026-10-09). Only reads are repeated. */
export const STATE_SETTLE = Object.freeze({ attempts: 3, delayMs: 2000 });

const ID_TEXT = /^(?=.*\d)[A-Za-z0-9_-]{1,64}$/;

/** The id as the CLI takes it: text of letters, digits, - and _ with at least one digit (the registry's check holds the request to the same shape). */
export function checkGroupId(value, what = '--group-id') {
    const id = (typeof value === 'string' ? value : '').trim();
    if (!ID_TEXT.test(id)) {
        throw usageError(`${what} must be the activity's id as the list shows it (活动ID: letters, digits, - and _, at least one digit; got ${JSON.stringify(id)})`);
    }
    return id;
}

export const groupPath = (id) => `edith:/promotion/group/${checkGroupId(id, 'the group id')}`;
export const presaleEndPath = (id) => `edith:/promotion/group/${checkGroupId(id, 'the group id')}/active_new`;
export const flashActivePath = (id) => `edith:/live-flash/group/${checkGroupId(id, 'the group id')}/active`;

// ── the statuses and what the page calls them ──

/** 单品特价 / 限时抢购 rows (module 57840 ZL / iA): the platform's status of the group. */
export const GROUP_STATUS = Object.freeze({ NOT_STARTED: 0, PROCESSING: 1, PAUSED: 2, ENDED: 3 });
export const GROUP_STATUS_NAMES = Object.freeze({ 0: '未开始', 1: '进行中', 2: '已暂停', 3: '已结束' });
/** The page's businessType (module 57840 DI): 10 is 限时抢购, -1 is 单品特价. */
export const BUSINESS_TYPE = Object.freeze({ FLASH_SALE_END_TIME: 10, SINGLE_ITEM_SPECIAL_PRICE: -1 });
/** 直播间秒杀 rows (V3 manage page e7, classic list ty): PENDING / PROCESS / PAUSE / END (V3 adds ACTIVE = 4 as a list FILTER only). */
export const FLASH_STATUS = Object.freeze({ PENDING: 0, PROCESS: 1, PAUSE: 2, END: 3 });
export const FLASH_STATUS_NAMES = Object.freeze({ 0: '未开始', 1: '进行中', 2: '已暂停', 3: '已结束' });
/** 定金预售 rows (module 67182 eY). */
export const PRESALE_STATUS = Object.freeze({ NOT_START: 0, IN_PROGRESS: 1, END: 2 });
export const PRESALE_STATUS_NAMES = Object.freeze({ 0: '未开始', 1: '进行中', 2: '已结束' });

/** The page's own refusal of a 限时抢购 that has started (the create page's modal, module 691 chunk 7801 @40262). */
export const FLASH_SALE_STARTED_WORDS = '限时抢购活动开始后不能暂停、删除、修改活动时间';

const mismatch = (message) => new XhsError('SCHEMA_MISMATCH', message, {
    hint: 'The row has a shape the page code does not describe (the account has no such activity to compare with, so no row has been seen) — capture the page and compare. Nothing was sent.',
});
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v) => typeof v === 'number' && Number.isSafeInteger(v);

/** `YYYY-MM-DD HH:mm:ss` in Beijing time for a unix second count (the page's eA prints the same). */
export function beijingText(sec) {
    return new Date(sec * 1000 + 8 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
}

// ── lookups: the page's own list requests, and finding one row in them ──

/** 单品特价 / 限时抢购: the list page's request with 活动搜索 filled in (activity id or name), the page's key order. promotion_type 100 is both kinds. */
export function promotionGroupLookupQuery({ id, page }) {
    return { page, per_page: LOOKUP_PAGE_SIZE, sku_keyword: '', target_query_type: 1, group_keyword: checkGroupId(id, 'the group id'), sort: '_id', new_promotion: true, promotion_type: 100 };
}

/** 定金预售: the manage page's request. tab 'active' = 有效活动 / 全部 ({active: true, valid: true}), tab 'ended' = 历史已结束活动 ({status: 2}). */
export function presaleLookupQuery({ id, tab, page }) {
    if (tab !== 'active' && tab !== 'ended') throw usageError(`a 定金预售 lookup is of the tab active or ended (got ${JSON.stringify(tab)})`);
    return tab === 'ended'
        ? { group_keyword: checkGroupId(id, 'the group id'), tool_code: 'presale', status: 2, page_no: page, page_size: LOOKUP_PAGE_SIZE }
        : { group_keyword: checkGroupId(id, 'the group id'), tool_code: 'presale', active: true, valid: true, page_no: page, page_size: LOOKUP_PAGE_SIZE };
}

/** The tabs a 直播间秒杀 lookup reads: V3 has two (有效活动 asks status 4, 历史已结束活动 status 3); the classic list and the oldest page have one list of everything. */
export const FLASH_GENERATIONS = Object.freeze({
    v3: Object.freeze({ label: 'V3 (live-seckill/manage)', gray: 'GET live-flash/cut_flow?scene=FlashV3 → hit', tabs: ['active', 'ended'], pausePending: true }),
    classic: Object.freeze({ label: '经典列表 (live-flash-sale list)', gray: 'GET live-flash/cut_flow?scene=Flash → hit (FlashV3 not)', tabs: ['all'], pausePending: false }),
    legacy: Object.freeze({ label: '最早的页面 (live-flash-sale)', gray: 'neither cut_flow scene hit', tabs: ['all'], pausePending: false }),
});

export function flashLookupQuery({ generation, id, tab, page }) {
    if (!Object.hasOwn(FLASH_GENERATIONS, generation)) throw usageError(`unknown 直播间秒杀 generation ${JSON.stringify(generation)}`);
    if (generation === 'v3') {
        if (tab !== 'active' && tab !== 'ended') throw usageError(`a V3 lookup is of the tab active or ended (got ${JSON.stringify(tab)})`);
        return { group_keyword: checkGroupId(id, 'the group id'), status: tab === 'ended' ? FLASH_STATUS.END : 4, page_no: page, page_size: LOOKUP_PAGE_SIZE, frontend_version: 1 };
    }
    return { keyword: '', page_no: page, page_size: LOOKUP_PAGE_SIZE };
}

/** The scene of a cut_flow gray read: the page asks FlashV3 first and Flash only when FlashV3 is not hit. */
export const cutFlowQuery = (scene) => {
    if (scene !== 'FlashV3' && scene !== 'Flash') throw usageError(`cut_flow scene is FlashV3 or Flash (got ${JSON.stringify(scene)})`);
    return { scene };
};

/** The answer of a cut_flow read ({hit: boolean}, seen 2026-10-13): anything else is a changed answer. */
export function readCutFlow(data, scene) {
    if (!isObject(data) || typeof data.hit !== 'boolean') throw mismatch(`cut_flow (${scene}) answered without a boolean hit`);
    return data.hit;
}

/** FlashV3 hit → v3; else Flash hit → classic; else legacy. `reads` are the two booleans the page reads in that order (the second is null when it was not asked). */
export function generationOf({ v3, flash }) {
    if (v3 !== true && v3 !== false) throw mismatch('the 直播间秒杀 generation cannot be told: the FlashV3 gray read is missing');
    if (v3) return 'v3';
    if (flash === true) return 'classic';
    if (flash === false) return 'legacy';
    throw mismatch('the 直播间秒杀 generation cannot be told: FlashV3 is not hit and Flash was not read');
}

/**
 * One page of a list answer: the rows as the page's client delivers them (keys camelCased with the page's own conversion) and the total. A list that is missing is empty only next to a
 * total of 0 (the platform leaves the key out then, on some lists); every other missing or malformed piece is SCHEMA_MISMATCH.
 */
export function readListPage(data, { listKey, name }) {
    const d = fromWire(data);
    const rows = listOrEmptyAtZero(d, listKey, name);          // the list reads' own rule (src/ark/promotion-tools.mjs): no data object, or a missing list next to anything but a total of 0, is SCHEMA_MISMATCH
    const total = reportedTotal(d.total);
    if (total === null) throw mismatch(`${name} reports no usable total (got ${JSON.stringify(d.total)})`);
    return { rows, total };
}

/**
 * The row as an object with camelCased keys — the page's client camelCases every answer (snake → camel; a key that is already camelCase stays), so the page's field names are read the
 * same way here whatever spelling arrives. An object, or — only where the page itself does it (the 定金预售 list's helper h) — JSON text.
 */
function rowObject(raw, { textRows = false, name }) {
    let v = raw;
    if (textRows && typeof v === 'string') {
        try { v = JSON.parse(v); } catch { throw mismatch(`${name}: a row is text that is not JSON`); }
    }
    if (!isObject(v)) throw mismatch(`${name}: a row is not an object`);
    return fromWire(v);
}

const idText = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : null);

/**
 * Find the row with this id in a list read page by page. The platform ignores a filter it does not know, so the rows are held to the id: only a row whose id IS the asked one counts,
 * whatever the filter did. `readPage(page)` → {rows, total}. A row with no id at all is a changed answer (it could not be matched); two rows with the id are ambiguous.
 * @returns {Promise<{row: object|null, complete: boolean, scanned: number, total: number|null, pages: number}>} `complete` false: the cap was reached, or the list ran dry before its own
 *   total, so "not found" is not an answer.
 */
export async function findRowById({ readPage, id, textRows = false, name, maxPages = MAX_LOOKUP_PAGES }) {
    let scanned = 0;
    let total = null;
    for (let page = 1; page <= maxPages; page += 1) {
        const got = await readPage(page);
        total = got.total;
        const hits = [];
        for (const raw of got.rows) {
            const row = rowObject(raw, { textRows, name });
            const own = idText(row.id);
            if (own === null) throw mismatch(`${name}: a row has no id (text or number), so it cannot be matched to the activity asked for`);
            if (own === id) hits.push(row);
        }
        if (hits.length > 1) throw mismatch(`${name}: ${hits.length} rows have the id ${id}; one activity has one row`);
        if (hits.length === 1) return { row: hits[0], complete: true, scanned: scanned + got.rows.length, total, pages: page };
        scanned += got.rows.length;
        // everything the platform says is there has been read: the id is not in the list
        if (scanned >= total) return { row: null, complete: true, scanned, total, pages: page };
        // the list ran dry before its own total: the two disagree, so "not found" is not an answer (a short page that is followed by more rows is simply read on)
        if (got.rows.length === 0) return { row: null, complete: false, scanned, total, pages: page, dry: true };
    }
    return { row: null, complete: false, scanned, total, pages: maxPages };
}

// ── the rows, read strictly ──

function readId(row, name) {
    const v = row.id;
    if (typeof v === 'string' && ID_TEXT.test(v)) return v;
    if (whole(v) && v > 0) return v;
    throw mismatch(`${name}: a row's id is not an id (text of letters and digits, or a positive whole number; got ${JSON.stringify(v)})`);
}
const nameOf = (row) => {
    const v = [row.name, row.groupName].find((x) => typeof x === 'string' && x.trim() !== '');
    return v === undefined ? null : v.trim();
};

/**
 * A 单品特价 / 限时抢购 row as the page's list reads it (ew): id, status 0-3, businessType, taskStatus, startTime / endTime in unix SECONDS.
 *   businessType: 10 → 限时抢购, -1 → 单品特价; ABSENT is read as 单品特价 only because the page does (`void 0 === c ? -1 : c`) — reported as `businessTypeFrom: 'absent'`; any other
 *   value (null, 0, 7 …) makes the page offer nothing but 查看 / 复制 / 删除 for an ended row, so it is not a kind this command knows: SCHEMA_MISMATCH.
 *   taskStatus: 1 is a task running on the group ("校验中": the page offers no action); absent or null means no task (the page's `d && 1 === d`), a text or a fraction is SCHEMA_MISMATCH.
 */
export function parsePromotionGroupRow(raw) {
    const name = 'a 单品特价 / 限时抢购 row';
    const row = rowObject(raw, { name });
    const id = readId(row, name);
    if (!whole(row.status) || row.status < 0 || row.status > 3) throw mismatch(`${name}: status is not one of 0 未开始, 1 进行中, 2 已暂停, 3 已结束 (got ${JSON.stringify(row.status)})`);
    let businessType;
    let businessTypeFrom = 'row';
    if (row.businessType === undefined) { businessType = 'single'; businessTypeFrom = 'absent'; }
    else if (row.businessType === BUSINESS_TYPE.SINGLE_ITEM_SPECIAL_PRICE) businessType = 'single';
    else if (row.businessType === BUSINESS_TYPE.FLASH_SALE_END_TIME) businessType = 'flash-sale-end-time';
    else throw mismatch(`${name}: businessType is neither 10 (限时抢购) nor -1 (单品特价) (got ${JSON.stringify(row.businessType)})`);
    for (const k of ['startTime', 'endTime']) {
        // the page counts these in unix seconds (dayjs.unix); a millisecond value (13 digits) would make every phase wrong
        if (!whole(row[k]) || row[k] < 1_000_000_000 || row[k] >= 100_000_000_000) throw mismatch(`${name}: ${k} is not a unix time in seconds (got ${JSON.stringify(row[k])})`);
    }
    let taskRunning = false;
    if (row.taskStatus !== undefined && row.taskStatus !== null) {
        if (!whole(row.taskStatus)) throw mismatch(`${name}: taskStatus is not a whole number (got ${JSON.stringify(row.taskStatus)})`);
        taskRunning = row.taskStatus === 1;
    }
    return {
        kind: 'promotion-group', id, idText: String(id), name: nameOf(row), status: row.status, statusName: GROUP_STATUS_NAMES[row.status],
        businessType, businessTypeFrom, businessLabel: businessType === 'flash-sale-end-time' ? '限时抢购' : '单品特价', taskRunning, startTime: row.startTime, endTime: row.endTime,
    };
}

/** A 定金预售 row: id, status 0-2 (the page's eY), the name for the confirm text. */
export function parsePresaleRow(raw) {
    const name = 'a 定金预售 row';
    const row = rowObject(raw, { textRows: true, name });
    const id = readId(row, name);
    if (!whole(row.status) || row.status < 0 || row.status > 2) throw mismatch(`${name}: status is not one of 0 未开始, 1 进行中, 2 已结束 (got ${JSON.stringify(row.status)})`);
    return { kind: 'presale', id, idText: String(id), name: nameOf(row), status: row.status, statusName: PRESALE_STATUS_NAMES[row.status] };
}

/**
 * A 直播间秒杀 row (any generation): id and status 0-3 — the two fields every page's buttons read. Its name (groupName, or the item's title) is not read: no confirm text of these pages
 * carries it, and an item title is the seller's product data.
 */
export function parseFlashRow(raw) {
    const name = 'a 直播间秒杀 row';
    const row = rowObject(raw, { name });
    const id = readId(row, name);
    if (!whole(row.status) || row.status < 0 || row.status > 3) throw mismatch(`${name}: status is not one of 0 未开始, 1 进行中, 2 已暂停, 3 已结束 (got ${JSON.stringify(row.status)})`);
    return { kind: 'live-flash', id, idText: String(id), status: row.status, statusName: FLASH_STATUS_NAMES[row.status] };
}

// ── the page's rules ──

const go = () => ({ go: true });
const noChange = (why) => ({ atDesired: true, why });
const conflict = (code, text) => ({ conflict: text, code });

/** Where "now" stands against the group's window, the way the page's ew compares (strictly; the two boundary seconds have no buttons). */
export function phaseOf(row, nowSec) {
    if (nowSec < row.startTime) return 'before';
    if (nowSec > row.endTime) return 'after';
    if (nowSec > row.startTime && nowSec < row.endTime) return 'during';
    return 'edge';
}

/**
 * Would the page offer this action on this 单品特价 / 限时抢购 row? ew, restated:
 *   a task running (taskStatus 1)              → no button at all;
 *   限时抢购 while running (by the clock)       → 编辑 / 批量撤销 / 上传结果 / 复制 only: no 暂停, no 继续, no 删除 (the page's words: 限时抢购活动开始后不能暂停、删除、修改活动时间);
 *   限时抢购 before it starts                   → 暂停 (not paused) or 继续 (paused), and 删除;
 *   单品特价 not ended (by the clock)           → 暂停 (not paused) or 继续 (paused), and 删除;
 *   ended (by the clock)                       → 查看 / 复制 / 删除: no 暂停, no 继续.
 * On top of the page, and only to refuse more: the platform's own status is held to the clock (a 限时抢购 the platform lists as 进行中 is running whatever the clock says; an activity the
 * platform lists as 已结束 is not paused or continued).
 * @returns {{go: true} | {atDesired: true, why: string} | {conflict: string, code: string}}
 */
export function judgePromotionGroup(row, action, nowSec) {
    if (!['pause', 'continue', 'delete'].includes(action)) throw usageError(`a 单品特价 / 限时抢购 action is pause, continue or delete (got ${JSON.stringify(action)})`);
    if (!whole(nowSec)) throw usageError('the clock must be a whole number of unix seconds');
    const limited = row.businessType === 'flash-sale-end-time';
    if (row.taskRunning) {
        return conflict('task-running', `the platform shows a task still running on this activity (taskStatus 1, the page's 校验中): the page offers no button until it ends`);
    }
    const phase = phaseOf(row, nowSec);
    if (phase === 'edge') {
        return conflict('edge', `the clock is on the second the activity starts or ends (${beijingText(nowSec)}): the page offers no button at that instant — read again in a second`);
    }
    const running = phase === 'during' || row.status === GROUP_STATUS.PROCESSING;
    const startedWords = `${row.businessLabel} is running (${phase === 'during' ? 'the clock is inside its window' : 'the platform lists it 进行中'}): ${FLASH_SALE_STARTED_WORDS}`;
    if (action === 'delete') {
        if (limited && running) return conflict('limited-time-started', startedWords);
        return go();
    }
    const word = action === 'pause' ? '暂停' : '继续';
    if (row.status === GROUP_STATUS.ENDED) return conflict('ended', `the platform lists this activity as 已结束: ${word} does not apply (the page offers 查看 / 复制 / 删除)`);
    if (phase === 'after') return conflict('ended', `the activity's end time has passed (${beijingText(row.endTime)}): the page offers 查看 / 复制 / 删除 only, no ${word}`);
    const paused = row.status === GROUP_STATUS.PAUSED;
    if (action === 'pause' && paused) return noChange('the activity is already 已暂停');
    if (action === 'continue' && !paused) return noChange(`the activity is not paused (${row.statusName}): nothing to continue`);
    if (limited && running) return conflict('limited-time-started', startedWords);
    return go();
}

/** The actions among pause / continue / delete the page would offer on this row now (for --show). */
export function promotionGroupOffers(row, nowSec) {
    return ['pause', 'continue', 'delete'].filter((a) => judgePromotionGroup(row, a, nowSec).go === true);
}

/**
 * 暂停 / 继续 / 删除 of a 直播间秒杀 row, by generation. V3's manage page offers 暂停 for 未开始 and 进行中, 继续 for 已暂停; the classic list and the oldest page switch only 进行中 ↔ 已暂停
 * (the switch is disabled for 未开始 and 已结束). 删除 is offered for every status in all three.
 */
export function judgeFlashRow(row, action, generation) {
    if (!['pause', 'continue', 'delete'].includes(action)) throw usageError(`a 直播间秒杀 action is pause, continue or delete (got ${JSON.stringify(action)})`);
    const g = FLASH_GENERATIONS[generation];
    if (!g) throw usageError(`unknown 直播间秒杀 generation ${JSON.stringify(generation)}`);
    if (action === 'delete') return go();
    const word = action === 'pause' ? '暂停' : '继续';
    if (row.status === FLASH_STATUS.END) return conflict('ended', `the 直播间秒杀 is 已结束: ${word} does not apply`);
    const paused = row.status === FLASH_STATUS.PAUSE;
    if (action === 'pause') {
        if (paused) return noChange('the 直播间秒杀 is already 已暂停');
        if (row.status === FLASH_STATUS.PENDING && !g.pausePending) {
            return conflict('not-offered', `the ${g.label} page's switch is disabled for a 未开始 活动 (it toggles 进行中 and 已暂停 only): 暂停 is not offered`);
        }
        return go();
    }
    if (!paused) return noChange(`the 直播间秒杀 is not paused (${row.statusName}): nothing to continue`);
    return go();
}

/** 结束 of a 定金预售: offered for 未开始 and 进行中 (O1 returns 查看 / 复制 only for status 2). */
export function judgePresaleEnd(row) {
    if (row.status === PRESALE_STATUS.END) return noChange('the 定金预售 is already 已结束');
    return go();
}

// ── the page's confirm texts ──

/** 单品特价 / 限时抢购: `确定要<动作>促销活动：<名称>吗？` (title 提示). The name is the seller's own, shown here and nowhere else in a result. */
export function promotionConfirm(action, name) {
    const word = { pause: '暂停', continue: '继续', delete: '删除' }[action];
    if (!word) throw usageError(`no confirm text for ${JSON.stringify(action)}`);
    return { title: '提示', text: `确定要${word}促销活动：${name ?? '<活动名称>'}吗？`, nameKnown: name !== null && name !== undefined };
}

/** 定金预售 结束 (module 87021 l2 / yS): the text differs while the presale is running — deposits already paid still have to be honoured. */
export function presaleConfirm(status, name) {
    const shown = (typeof name === 'string' && name.trim() ? name.trim() : '') || '该活动';
    return {
        title: '确定结束活动吗？',
        text: status === PRESALE_STATUS.IN_PROGRESS ? `结束后已付定金的商品仍需履行定金预售承诺；确定结束${shown}吗？` : `确认结束${shown}吗？`,
        nameKnown: typeof name === 'string' && name.trim() !== '',
    };
}

/** 直播间秒杀: V3's popconfirm (title `确认<动作>？`, description) or the classic one's; the oldest page's is `确认暂停?` / `确认继续?` / `确认删除?`. */
export function flashConfirm(action, generation) {
    const word = { pause: '暂停', continue: '继续', delete: '删除' }[action];
    if (!word) throw usageError(`no confirm text for ${JSON.stringify(action)}`);
    if (generation === 'v3') {
        return {
            title: `确认${word}？`,
            text: action === 'delete' ? '删除后该直播间秒杀将结束，且不可恢复。' : `${word}后可再次手动${action === 'pause' ? '继续' : '暂停'}。`,
        };
    }
    if (generation === 'classic') {
        return action === 'delete'
            ? { title: '您确定要删除该秒杀商品吗？', text: '删除后需重新配置秒杀规则' }
            : { title: `您确定要${word}该秒杀商品吗？`, text: action === 'pause' ? '暂停后可再次恢复' : '' };
    }
    return { title: `确认${word}?`, text: '' };
}

// ── the requests ──

/** The body of the 暂停 / 继续 long task, keys converted the way the page's request layer does (src/ark/wire-case.mjs). `id` is sent as the row has it (text or number). */
export function activeTaskBody({ id, active }) {
    if (active !== 'offline' && active !== 'online') throw usageError(`active is offline (暂停) or online (继续) (got ${JSON.stringify(active)})`);
    if (!(typeof id === 'string' && ID_TEXT.test(id)) && !(whole(id) && id > 0)) throw usageError(`the group id must be an id (got ${JSON.stringify(id)})`);
    return longTaskBody({ ...ACTIVE_TASK, extra: { group_id: id, active } });
}

/** The page's request headers of the long task (a [name, value] pair, as buildRequest wants). */
export const activeTaskHeaders = () => [[...LONG_TASK_HEADER]];
export { LONG_TASK_PATHS };

/** `PUT .../active` and `.../active_new` carry {action}; `transform` is the app default (true), which leaves the one-word key as it is. */
export function actionBody(action) {
    if (action !== 'offline' && action !== 'online') throw usageError(`action is offline (暂停 / 结束) or online (继续) (got ${JSON.stringify(action)})`);
    return toWire({ action });
}

// ── the read-back ──

/** The fields a read-back can confirm, by action: {paused, ended} of a group / 直播间秒杀 row; for 结束 {ended}; for 删除 {listed}. */
export function requestedAfter(kind, action) {
    if (action === 'delete') return { listed: false };
    if (kind === 'presale') return { ended: true };
    return action === 'pause' ? { paused: true, ended: false } : { paused: false, ended: false };
}

/** What the row says now. A row that is not in the list is `{listed: false}`: nothing else is known about a group that is gone. */
export function observedFromRow(row, kind, action) {
    if (action === 'delete') return { listed: row !== null };
    if (row === null) return {};
    if (kind === 'presale') return { ended: row.status === PRESALE_STATUS.END };
    return { paused: row.status === GROUP_STATUS.PAUSED, ended: row.status === GROUP_STATUS.ENDED };
}

/** The fields that move although nobody asked: the window of a group (a pause or continue changes the status, not when the activity runs). */
export function movedUnasked(before, after) {
    if (!before || !after || before.kind !== 'promotion-group') return [];
    return ['startTime', 'endTime'].filter((k) => before[k] !== after[k]);
}

/** Why a delete cannot be better than ACCEPTED_UNVERIFIED: the page has no 已删除 view of these lists, so a row that is gone is the only evidence there is. */
export const DELETE_UNVERIFIABLE = Object.freeze([{
    field: 'deleted',
    reason: 'the lists have no 已删除 view (the page offers none): a row that is gone from the list is not proof of a delete — the list leaves a group out for other reasons too — and the platform gives no other read of a deleted activity',
}]);

/**
 * The verdict of the task a 暂停 / 继续 started, on top of src/ark/long-task.mjs taskVerdict: the legacy front end reads `result.extraJson.success` / `.msg` as the task's own word, and
 * the same task handler answers this page, so an extra_json that says success false is a refusal even when result.success is true.
 */
export function extraRefusal(task) {
    const e = task?.extra;
    if (isObject(e) && e.success === false) return `the task's own result says it failed${typeof e.msg === 'string' && e.msg ? `: ${e.msg}` : ''}`;
    return null;
}

// ── looking a row up (the reads are injected: `read(path, {query})` → {data}, a guarded read through readPlatform) ──

/** Merge the numbers of the lookups of several tabs. */
const combine = (parts) => ({
    scanned: parts.reduce((n, p) => n + p.scanned, 0), total: parts.map((p) => p.total).filter((t) => t !== null).reduce((n, t) => n + t, 0), pages: parts.reduce((n, p) => n + p.pages, 0),
    complete: parts.every((p) => p.complete), dry: parts.some((p) => p.dry === true),
});

/** The 单品特价 / 限时抢购 row with this id, parsed; `row` is null when the whole list was read and it is not there. */
export async function lookupPromotionGroup({ read, id }) {
    const name = 'GET promotion/groups';
    const found = await findRowById({
        id, name,
        readPage: async (page) => readListPage((await read(STATE_PATHS.groups, { query: promotionGroupLookupQuery({ id, page }) })).data, { listKey: 'groups', name }),
    });
    return { ...found, row: found.row === null ? null : parsePromotionGroupRow(found.row), tab: 'all' };
}

/** The 定金预售 with this id: the 有效活动 tab first, then 历史已结束活动 (the page's two requests). `tab` says where it was found. */
export async function lookupPresale({ read, id }) {
    const name = 'GET promotion/group/display';
    const parts = [];
    for (const tab of ['active', 'ended']) {
        const found = await findRowById({
            id, name, textRows: true,
            readPage: async (page) => readListPage((await read(STATE_PATHS.presaleList, { query: presaleLookupQuery({ id, tab, page }) })).data, { listKey: 'dataList', name }),
        });
        parts.push(found);
        if (found.row !== null) return { ...combine(parts), row: parsePresaleRow(found.row), tab };
        if (!found.complete) break;
    }
    return { ...combine(parts), row: null, tab: null };
}

/** The 直播间秒杀 with this id, in the tabs of its generation (V3: 有效活动 then 历史已结束活动). `tab` says where it was found. */
export async function lookupFlash({ read, id, generation }) {
    const g = FLASH_GENERATIONS[generation];
    if (!g) throw usageError(`unknown 直播间秒杀 generation ${JSON.stringify(generation)}`);
    const name = 'GET live-flash/group';
    const parts = [];
    for (const tab of g.tabs) {
        const found = await findRowById({
            id, name,
            readPage: async (page) => readListPage((await read(STATE_PATHS.flashGroups, { query: flashLookupQuery({ generation, id, tab, page }) })).data, { listKey: 'groups', name }),
        });
        parts.push(found);
        if (found.row !== null) return { ...combine(parts), row: parseFlashRow(found.row), tab };
        if (!found.complete) break;
    }
    return { ...combine(parts), row: null, tab: null };
}

/** Both gray reads the page makes, in its order, and the generation they say. */
export async function readFlashGeneration({ read }) {
    const v3 = readCutFlow((await read(STATE_PATHS.cutFlow, { query: cutFlowQuery('FlashV3') })).data, 'FlashV3');
    const flash = v3 ? null : readCutFlow((await read(STATE_PATHS.cutFlow, { query: cutFlowQuery('Flash') })).data, 'Flash');
    return { generation: generationOf({ v3, flash }), v3, flash };
}

// ── following a long task (reads only) ──

/**
 * What became of the long task a 暂停 / 继续 started: the submit's answer gives the task id, the task is read until it ends, its verdict is judged (src/ark/long-task.mjs taskVerdict
 * plus extraRefusal). Nothing here ever submits again. A task that cannot be followed (no id; the detail read answers an error or a shape that is not the page's) is a NOTE, not a
 * throw: the write has been sent, so the caller reads the group back and says the task's own verdict is not known. A login / risk-control stop is rethrown.
 * @returns {Promise<{refused: string|null, notes: string[], task: object|null, taskId: string|null}>}
 */
export async function followActiveTask({ read, submitData, sleep }) {
    const sub = parseSubmitAnswer(submitData);
    if (sub.taskId === null) {
        return { refused: null, notes: [`the long task could not be followed (${sub.problem}): the group is read back, and the task's own verdict is not known`], task: null, taskId: null };
    }
    let task;
    try {
        task = await pollLongTask({ read: async (taskId) => (await read(LONG_TASK_PATHS.detail, taskDetailSpec(taskId))).data, taskId: sub.taskId, ...(sleep ? { sleep } : {}) });
    } catch (err) {
        if (err?.code === 'PLATFORM_ERROR' || err?.code === 'SCHEMA_MISMATCH') {
            return { refused: null, notes: [`the long task ${sub.taskId} could not be followed (${err.message}): the group is read back, and the task's own verdict is not known`], task: null, taskId: sub.taskId };
        }
        throw err;
    }
    const verdict = taskVerdict(task);
    let { refused } = verdict;
    if (refused === null && task.state === 'finished') refused = extraRefusal(task);
    return { refused, notes: verdict.notes, task, taskId: sub.taskId };
}

// ── what a result shows of a row (a whitelist: the creator, images, items and prices of a row are never carried) ──

export function describeRow(row, nowSec) {
    if (row === null) return null;
    const base = { kind: row.kind, id: row.idText, status: row.status, statusName: row.statusName };
    if (row.kind !== 'promotion-group') return base;
    return {
        ...base, label: row.businessLabel, businessTypeFrom: row.businessTypeFrom, taskRunning: row.taskRunning,
        startTime: row.startTime, startAt: beijingText(row.startTime), endTime: row.endTime, endAt: beijingText(row.endTime), phase: phaseOf(row, nowSec),
    };
}
