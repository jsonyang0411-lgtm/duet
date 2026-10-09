// `qianchuan ai-repair-tasks`: the account's 「近7日修复记录」 — the AI repairs of rejected videos the platform made in the last seven days: which rejected video,
// what the AI changed, which plan the repaired video went into, adopted (修复成功) or failed (修复失败, with the platform's reason), when — and the two counts of
// the page's header (QC-10 / QC-11: the review of a plan's materials). It is the page the 「AI一键过审 · 自动采纳」 switch points to: turning it on answers
// "开启成功，可在近7日修复记录查看详情" (uni-pmc index~149.11064348.js module 406562 → /tools/creative-management/material-ai-repair-task). While automatic
// adoption is on (qianchuan ai-repair-status / ai-repair-auto-approve), this is where the platform's own changes to the plans' materials show. Read only.
//
// EVIDENCE GRADE B — the tools app's own front-end code (bundle store qianchuan, `qc_main_mono/tools/static/js/`, read 2026-10-08). NO REQUEST OF THIS COMMAND HAS
// BEEN CAPTURED and no answer has been seen (no capture of that page exists; the account had automatic adoption off).
//
// THE REQUESTS, as the page sends them (wrappers: index~100.a8a2bbe6.js module 70810 @29097 — `Aj` for the list: the answer's `data` when status_code is 0, else
// "获取修复任务列表(任务维度)失败，请重试"; `Ph` for the count: "获取修复任务列表量失败，请重试"). The tools app's request helper `tk` puts the account in the query AND as
// the LAST key of a POST body (index~89.4feef388.js @11683, as material-tag-create.mjs cites it); Content-Type application/json. The page's app headers (X-CSRFToken,
// qc-*) are not sent, as on the module's other POST reads.
//   tasks   POST /ad/api/pmc/v1/audit/list-repair-tasks?aavid&gfversion
//           { Filter: { StatusList: [1, 2, 6], ApproveTimeFrom: "<today − 6> 00:00:00", ApproveTimeEnd: "<today> 23:59:59" }, PageParams: { Page, PageSize }, aavid }
//           — the list hook (module 11173 @63328): StatusList is RepairStatus HasConfirmed 1, HasReplace 2, ApproveFail 6, the window dayjs().subtract(6,"days")
//           .startOf("date") … endOf("date"), both fixed (the page has no filter); the table (index~18.3512cbb6.js module 90047 @28204) pages with module 42966
//           `h0` (@39718: page 1, page size 10, sizes 10 / 20 / 50 / 100) and takes its total from pagination.totalNum (`|| 0`).
//   counts  POST /ad/api/pmc/v1/audit/get-count-repair-task?aavid&gfversion
//           { Filter: { StatusList: [1, 2], ApproveTimeFrom, ApproveTimeEnd }, NeedCountDims: [2], aavid } — the header hook (module 77462 @65085) asks it twice,
//           for today and for the same seven days, and reads Number(data.uniqueNums[2] || 0) (RepairNumDim: Task 0, Ad 1, Material 2 — tools index~73 module
//           5311); the header (module 72487 @66117) says 「今日AI已修复 N 条拒审视频，近7日共计修复 M 条拒审视频」 (the first part only when N is not 0).
// The days are Beijing days here (the page uses the browser's clock).
//
// THE ANSWERS, as the page reads them: tasks — data { repairTasks: [row…] (`= []` when absent), pagination: { totalNum } }; a row, as the cells read it
// (columns module 10703 @62485; cells index~18 modules 2021 @22539, 85102 @25759, 541 @24768, 89269 @20524; row buttons module 13021 @59631):
//   taskId                the repair task (the 一键过审 button sends it back)
//   repairStatus          RepairStatus (tools index~73 module 98360: FixCompleted 0, HasConfirmed 1, HasReplace 2, ExceedOpTime 3, Frozen 4, Abandon 5, ApproveFail 6);
//                         the cell says 修复成功 for 1 and 2, 修复失败 for 6 (module 16211 `Kl` / `RX`), and shows approveFailReason under 「查看原因」
//   videoMaterial         the rejected original: { legoMid (素材ID), title, videoId, coverImage (a URL: not projected) }; reasonText is its 拒绝理由
//   repairContent         the repaired video: { videoId, legoMaterialMid (素材ID), changeDetails [{ startTime, endTime, text }] — 「AI已为你修复 N 个问题点」 }
//   repairAdInfo          the plan it belongs to: { adId, adName, marGoal (1 推商品 shows adName and the id, 2 推直播间 shows userInfo.name — the 抖音号's name),
//                         smartBidType, isOverallRoi, userInfo { name, smallAvatar (a URL: not projected) } }
//   approveTime           「修复时间」: Unix seconds (the cell multiplies by 1000) — projected as repairTime (Beijing time): the column's own name, for every row
//                         (a 修复失败 row was not adopted, so it is not an adoption time)
// counts — data { uniqueNums: { "2": <count> } }.
// CHECKED: data an object; pagination an object when present and its totalNum a count; repairTasks a list — absent or null only beside a count of 0; a first page
// without rows beside a positive count, or more rows than the count, is SCHEMA_MISMATCH; every row an object with a taskId (text, or a whole number this tool
// can hold exactly), its codes whole numbers, its texts text, its ids text or such whole numbers, approveTime Unix seconds (2001–2100; 0 or absent is no time),
// the nested blocks objects and changeDetails a list of objects. uniqueNums an object, its count a count. Anything else is SCHEMA_MISMATCH — never "no repairs".
// A count the answer does not carry is null (the page would show 0), with a note. Rows are told apart by taskId: one seen on two pages makes the read incomplete.
//
// Not offered: the row's 一键过审 for a failed adoption (POST /ad/api/creation/v1/material/execute-repair-material-tasks { TaskIds, KeepOriginMaterial,
// Scene: "approve_task_list" } — a write whose resulting state was never seen), another window or other statuses (the page has none). Not seen: any answer.
// The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { beijingDate, beijingTime, listOptions, objectField, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { MAR_GOALS, SMART_BID_TYPES } from './campaign-detail.mjs';
import {
    ACCOUNT_HELP, ACCOUNT_OPTIONS, ONLY_OPTIONS, accountQuery, checkAccountOption, enumName, mismatch, onlySections, qianchuanContext,
} from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';
import { REPAIR_STATES } from './audit-common.mjs';
import {
    countValue, optionalBool, optionalId, optionalInt, optionalList, optionalNumber, optionalObject, optionalText, unixSeconds,
} from './record-fields.mjs';

export const PATHS = Object.freeze({
    tasks: '/ad/api/pmc/v1/audit/list-repair-tasks',
    count: '/ad/api/pmc/v1/audit/get-count-repair-task',
});
export const SECTIONS = Object.freeze(['tasks', 'counts']);
/** The table's own page sizes (module 42966 `h0`: 10 by default). */
export const PAGE_SIZES = Object.freeze([10, 20, 50, 100]);
/** RepairStatus codes the list asks for (HasConfirmed, HasReplace, ApproveFail) and the ones the header counts (HasConfirmed, HasReplace). */
export const LIST_STATUSES = Object.freeze([1, 2, 6]);
export const COUNT_STATUSES = Object.freeze([1, 2]);
/** RepairNumDim.Material: the count the header reads (uniqueNums[2]). */
export const MATERIAL_DIM = 2;
/** The days the page covers: today and the six before it. */
export const WINDOW_DAYS = 7;
/** The cell's words for a status (module 16211: Kl → 修复成功, RX → 修复失败); other codes show nothing. */
export const STATUS_WORDS = Object.freeze({ 1: '修复成功', 2: '修复成功', 6: '修复失败' });
/** The keys of a row this command projects; every other key is named, never interpreted. */
export const READ_FIELDS = Object.freeze(['taskId', 'repairStatus', 'approveFailReason', 'approveTime', 'reasonText', 'videoMaterial', 'repairContent', 'repairAdInfo']);

// The paging options of the list commands, and NOT --fields / --format (the shared LIST_OPTIONS hold them): the list output of the list commands (src/list-output.mjs) looks for the
// rows of a result under `rows`, and this command keeps its tasks under `tasks` — a --format ndjson run would write the tasks as lines and then say, with [NDJSON_ROWS_NOT_IN_RESULT],
// that the result holds them somewhere else, and --fields would cut nothing. Like shop-plan-excluded it is a named exception of test/list-output-contract.test.mjs; renaming the key
// would change the command's output.
export const options = {
    ...ONLY_OPTIONS, 'page-size': { type: 'string' }, limit: { type: 'string' }, 'max-pages': { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan ai-repair-tasks — the account's 近7日修复记录: the AI repairs of rejected videos in the last 7 days, adopted or failed, by plan (read only)

  --only <s,s>         tasks, counts (default: both) — tasks is the list (one request a page), counts the page header's two counts (two requests)
  --page-size <n>      10 (default), 20, 50 or 100 — the page's own sizes
  --limit <n>          stop after this many tasks
  --max-pages <n>      stop after this many list requests (default 50)
  --raw                the tasks exactly as the platform sent them (with the cover and avatar URLs)
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The page the AI一键过审 switch points to ("可在近7日修复记录查看详情"): POST ${PATHS.tasks} with the page's fixed filter — the statuses 1 HasConfirmed,
2 HasReplace and 6 ApproveFail, and the last ${WINDOW_DAYS} days including today (Beijing days; the page uses the browser's clock). Each task: taskId, the
status with the page's words (修复成功 / 修复失败) and the platform's reason for a failure, repairTime (the page's 修复时间, Beijing time), the
rejected video (material id, title, video id, its 拒绝理由), the repaired video (video id, material id and the AI's changes: from, to, text) and the plan
it went into (id, name, 推商品 / 推直播间, bid type, the 抖音号's name for a 推直播间 plan); cover and avatar URLs only with --raw. counts: POST
${PATHS.count}, the header's 今日AI已修复 / 近7日共计修复 — repaired (adopted) videos, today and in the ${WINDOW_DAYS} days. EVIDENCE GRADE B: read from
the page's code; no request of this command has been captured and no answer seen, so a real answer may differ (an answer of another shape is
SCHEMA_MISMATCH, never "no repairs"). The row's 一键过审 (adopting a failed repair again) is a write this tool does not offer.
The HTTP form has not been sampled.
--fields and --format ndjson, which the other list commands take, are not offered here: this command keeps its tasks under "tasks", where their list output looks for "rows".
`;

/** The window the page asks for, in Beijing days: today − 6 … today, and today alone for the header's first count. */
export function windowOf(nowMs) {
    const first = beijingDate(-(WINDOW_DAYS - 1), nowMs);
    const today = beijingDate(0, nowMs);
    return {
        from: `${first} 00:00:00`, end: `${today} 23:59:59`, todayFrom: `${today} 00:00:00`,
        days: { first, last: today },
    };
}

/** A tools-app POST read: the account in the query and as the last key of the body (`tk`). */
function toolsPost(site, account, path, body) {
    return buildRequest({
        site, method: 'POST', path, query: accountQuery(account), body: { ...body, aavid: account.aavid }, headers: [['Content-Type', 'application/json']],
    });
}

/** The list body of one page, the page's literal (key order included; the helper adds aavid last). */
export function tasksBody({ from, end, page, pageSize }) {
    return { Filter: { StatusList: [...LIST_STATUSES], ApproveTimeFrom: from, ApproveTimeEnd: end }, PageParams: { Page: page, PageSize: pageSize } };
}

/** The count body for a window, the page's literal. */
export function countBody({ from, end }) {
    return { Filter: { StatusList: [...COUNT_STATUSES], ApproveTimeFrom: from, ApproveTimeEnd: end }, NeedCountDims: [MATERIAL_DIM] };
}

/** The task's id: required — text, or a whole number this tool can hold exactly. */
export function taskIdOf(row, what, label) {
    const id = optionalId(row, 'taskId', what, label);
    if (id === null) throw mismatch(what, `${label} has no "taskId"`);
    return id;
}

/** One task as this command shows it, checked against the contract above. */
export function taskRow(row, what, i) {
    const label = `task ${i}`;
    if (!isObject(row)) throw mismatch(what, `${label} of "repairTasks" is ${kindOf(row)}, not an object`);
    const taskId = taskIdOf(row, what, label);
    const status = optionalInt(row, 'repairStatus', what, label);
    const approveTime = unixSeconds(row, 'approveTime', what, label);
    const original = optionalObject(row, 'videoMaterial', what, label);
    const repaired = optionalObject(row, 'repairContent', what, label);
    const plan = optionalObject(row, 'repairAdInfo', what, label);
    const list = repaired === null ? null : optionalList(repaired, 'changeDetails', what, `${label} repairContent`);
    const changes = list === null ? null : list.map((c, j) => {
        const at = `${label} repairContent change ${j}`;
        if (!isObject(c)) throw mismatch(what, `${at} is ${kindOf(c)}, not an object`);
        return { from: optionalNumber(c, 'startTime', what, at), to: optionalNumber(c, 'endTime', what, at), text: optionalText(c, 'text', what, at) };
    });
    let planOut = null;
    if (plan !== null) {
        const user = optionalObject(plan, 'userInfo', what, `${label} repairAdInfo`);
        const marGoal = optionalInt(plan, 'marGoal', what, `${label} repairAdInfo`);
        const smartBidType = optionalInt(plan, 'smartBidType', what, `${label} repairAdInfo`);
        planOut = {
            adId: optionalId(plan, 'adId', what, `${label} repairAdInfo`),
            adName: optionalText(plan, 'adName', what, `${label} repairAdInfo`),
            marGoal, marGoalName: enumName(MAR_GOALS, marGoal),
            smartBidType, smartBidTypeName: enumName(SMART_BID_TYPES, smartBidType),
            isOverallRoi: optionalBool(plan, 'isOverallRoi', what, `${label} repairAdInfo`),
            awemeName: user === null ? null : optionalText(user, 'name', what, `${label} repairAdInfo userInfo`),
        };
    }
    return {
        taskId,
        status: { code: status, name: enumName(REPAIR_STATES, status), words: enumName(STATUS_WORDS, status) },
        failReason: optionalText(row, 'approveFailReason', what, label),
        // the page's 「修复时间」 column (dataProp approveTime) for every row — a failed adoption (status 6) too, so not called an adoption time
        repairTime: approveTime === null ? null : beijingTime(approveTime), approveTime,
        rejected: {
            materialId: original === null ? null : optionalId(original, 'legoMid', what, `${label} videoMaterial`),
            videoId: original === null ? null : optionalId(original, 'videoId', what, `${label} videoMaterial`),
            title: original === null ? null : optionalText(original, 'title', what, `${label} videoMaterial`),
            reason: optionalText(row, 'reasonText', what, label),
        },
        repaired: {
            videoId: repaired === null ? null : optionalId(repaired, 'videoId', what, `${label} repairContent`),
            materialId: repaired === null ? null : optionalId(repaired, 'legoMaterialMid', what, `${label} repairContent`),
            changes,
        },
        plan: planOut,
        otherFields: Object.keys(row).filter((k) => !READ_FIELDS.includes(k)),
    };
}

/** One page of the list, checked: { rows (as sent), total (or null) }. `page` is the page asked for: only the FIRST may not be empty beside a positive count. */
export function tasksPage(json, what, { page = 1 } = {}) {
    const data = objectField(json, 'data', what);
    const pagination = optionalObject(data, 'pagination', what, 'data');
    const total = pagination === null || pagination.totalNum === undefined || pagination.totalNum === null ? null : countValue(pagination.totalNum, what, '"pagination.totalNum"');
    const listed = data.repairTasks;
    let rows;
    if (listed === undefined || listed === null) {
        if (total !== 0) throw mismatch(what, `"repairTasks" is ${listed === null ? 'null' : 'missing'} although the count is ${total === null ? 'missing too' : total}`);
        rows = [];
    } else {
        if (!Array.isArray(listed)) throw mismatch(what, `"repairTasks" is ${kindOf(listed)}, not a list`);
        rows = listed;
    }
    if (rows.length === 0 && total !== null && total > 0 && page === 1) throw mismatch(what, `"repairTasks" is an empty list although the count is ${total}`);
    if (total !== null && rows.length > total) throw mismatch(what, `the page has ${rows.length} tasks but the count is ${total}`);
    rows.forEach((row, i) => taskRow(row, what, i));
    return { rows, total };
}

/** One count answer: the repaired videos (uniqueNums[2]), or null when the answer does not carry it (the page shows 0 then). */
export function countOf(json, what) {
    const data = objectField(json, 'data', what);
    const nums = data.uniqueNums;
    if (nums === undefined || nums === null) return null;
    if (!isObject(nums)) throw mismatch(what, `"uniqueNums" is ${kindOf(nums)}, not an object`);
    const v = nums[String(MATERIAL_DIM)];
    if (v === undefined || v === null) return null;
    return countValue(v, what, `"uniqueNums.${MATERIAL_DIM}"`);
}

function pageSizeOf(opts) {
    if (opts['page-size'] === undefined) return 10;
    const n = Number(opts['page-size']);
    if (!/^\d+$/.test(String(opts['page-size'])) || !PAGE_SIZES.includes(n)) throw usageError(`--page-size must be one of ${PAGE_SIZES.join(', ')} (the page's own sizes)`);
    return n;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const sections = onlySections(opts, SECTIONS);
    const pageSize = pageSizeOf(opts);
    const paging = listOptions({ ...opts, 'page-size': String(pageSize) }, { defaultPageSize: pageSize, maxPageSize: 100 });
    const window = windowOf((ctx.now ?? Date.now)());
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const result = {
            site: site.id, command: 'ai-repair-tasks', sections,
            window: { firstDay: window.days.first, lastDay: window.days.last, days: WINDOW_DAYS, timeZone: 'Beijing (the page uses the browser\'s clock)' },
        };
        if (sections.includes('tasks')) {
            const what = '近7日修复记录 list-repair-tasks';
            const list = await readList({
                name: what, ...paging, firstPage: 1,
                readPage: async (page, size) => {
                    const at = `${what} page ${page}`;
                    const { rows, total } = tasksPage(await readJson(t, site, toolsPost(site, account, PATHS.tasks, tasksBody({ from: window.from, end: window.end, page, pageSize: size })), { what: at }), at, { page });
                    return { list: rows, total };
                },
                rowKey: (row) => taskIdOf(row, what, 'a task'),
                project: opts.raw ? null : (row, i) => taskRow(row, what, i),
            });
            Object.assign(result, {
                statuses: LIST_STATUSES.map((code) => ({ code, name: REPAIR_STATES[code] })),
                total: list.total, returned: list.returned, complete: list.complete, pages: list.pages,
                ...(list.duplicateIds ? { duplicateIds: list.duplicateIds } : {}), ...(list.totalExceeded ? { totalExceeded: list.totalExceeded } : {}),
                tasks: list.rows,
                ...(list.returned > 0 ? { rowShape: 'unverified (no answer of this request has been seen)' } : {}),
            });
        }
        if (sections.includes('counts')) {
            const what = '修复数量 get-count-repair-task';
            const today = countOf(await readJson(t, site, toolsPost(site, account, PATHS.count, countBody({ from: window.todayFrom, end: window.end })), { what: `${what} (today)` }), `${what} (today)`);
            const week = countOf(await readJson(t, site, toolsPost(site, account, PATHS.count, countBody({ from: window.from, end: window.end })), { what: `${what} (7 days)` }), `${what} (7 days)`);
            result.counts = {
                repairedVideosToday: today, repairedVideosLast7Days: week,
                meaning: 'the header\'s 今日AI已修复 / 近7日共计修复 N 条拒审视频: unique materials (RepairNumDim 2) with status 1 HasConfirmed or 2 HasReplace',
                ...(today === null || week === null ? { note: 'an answer carried no count for dimension 2 (null here); the page would show 0' } : {}),
            };
        }
        result.evidence = { grade: 'B', request: 'the 近7日修复记录 page (tools index~100 modules 11173 / 77462 → module 70810)', seenOnTheWire: false };
        return { result };
    } finally {
        t.close();
    }
}
