// `qianchuan pre-audit-tasks`: the account's 素材预审 tasks — materials submitted for a review BEFORE they are used in a plan (the page: 「提前发现素材问题，提高投放
// 过审效率」) — each task with its state (预审中 with the platform's waiting estimate, or 预审完成), its materials by kind and when it was made; and the account's daily
// pre-review quota (「每日预审素材额度：used/quota条」) (QC-10 / QC-11: the review of materials). The page: /tools/creative-management/material-pre-audit. Read only.
//
// EVIDENCE GRADE B — the tools app's own front-end code (bundle store qianchuan, `qc_main_mono/tools/static/js/`, read 2026-10-08). NO REQUEST OF THIS COMMAND HAS
// BEEN CAPTURED and no answer has been seen (no capture of that page exists).
//
// THE REQUESTS, as the page sends them (wrappers: index~100.a8a2bbe6.js module 71219 @35062 — `Ib` for the list: the answer's `data` when status_code is 0, else
// "获取预审任务列表失败"; `fK` for the quota: "获取预审任务Quota失败"). The tools app's helper `tk` puts the account in the query and, for a POST, as the LAST key of
// the body (index~89.4feef388.js @11683); Content-Type application/json. The page's app headers (X-CSRFToken, qc-*) are not sent, as on the module's other reads.
//   tasks  POST /ad/api/tool/v1/audit/get_pre_audit_task_list?aavid&gfversion
//          { Filter: { SearchKeyword, Statuses: [code…], MaterialTypeList: [code…], CreateTimeRange: { StartTime: "<day> 00:00:00", EndTime: "<day> 23:59:59" } },
//            PageParams: { Page, PageSize }, aavid }
//          — the list hook (index~101.e3ff06b5.js module 39798 @7594) with the page's filters (index~18.3512cbb6.js module 46432 @56127): SearchKeyword ""
//          by default (「请输入任务名称/ID搜索」, module 33194 @8323), Statuses and MaterialTypeList [] by default (module 4293 @75011) — the status select
//          (module 12596 @38843) offers 预审中 0 and 预审完成 1, the type select (module 18877 @38288) 视频 3, 图片 13, 图文 16 (the material types of
//          index~96 module 49568 `_7`: Video 3, SquareImage 13, Carousel 16); the creation window defaults to today − 30 … today (module 33194) and the picker
//          refuses a day after today or before today − 179 (「保留近180天预审任务」). The table (module 19577 @67631) pages with module 42966 `h0` (page 1, size
//          10, sizes 10 / 20 / 50 / 100) and takes its total from pagination.totalNum (`|| 0`); its rows are told apart by taskId.
//   quota  GET  /ad/api/tool/v1/audit/get_pre_audit_task_quota?aavid&gfversion — the bar above the table (module 89344 @65806) reads { used, quota } (`= 0` each
//          when absent) and greys out 新建预审任务 when quota > 0 and used ≥ quota (「预审素材额度已达上限，请明天再进行预审」).
// The days are Beijing days here (the page uses the browser's clock).
//
// THE ANSWERS, as the page reads them: tasks — data { preAuditTasks: [row…] (`= []`), pagination: { totalNum } }; a row, as the cells read it (columns
// index~101 module 80175 @6926; cells index~18 modules 9598 @64236, 8703 @64929, 16645 @63142; row buttons module 11304 @62324):
//   taskId                 the task (「ID：…」; 详情 opens /tools/creative-management/pre-audit-task-detail?taskId=…)
//   taskName               its name
//   status                 0 PreAuditing 「预审中」 (with 「预计等待…」 from predictWaitingSeconds when it is above 0), 1 PreAuditSuccess 「预审完成」 (module 80547 @8685);
//                          otherwise the cell shows statusDesc
//   materialCount          the number of materials; materialCountMap { "3": videos, "13": images, "16": 图文 } the split the cell shows (视频 N、图片 N、图文 N)
//   createTime             「创建时间」: Unix seconds (the cell multiplies by 1000)
// quota — data { used, quota }.
// CHECKED: data an object; pagination an object when present and its totalNum a count; preAuditTasks a list — absent or null only beside a count of 0; a first
// page without rows beside a positive count, or more rows than the count, is SCHEMA_MISMATCH; every row an object with a taskId (text, or a whole number this
// tool can hold exactly), status a whole number, taskName and statusDesc text, predictWaitingSeconds a number, materialCount a count, materialCountMap an
// object of counts, createTime Unix seconds (2001–2100; 0 or absent is no time); quota's used and quota counts when present. Anything else is SCHEMA_MISMATCH —
// never "no tasks". A quota field the answer does not carry is null (the page would show 0).
//
// Not offered: creating a pre-review task (create_pre_audit_task: it uses the daily quota), deleting a material from one (delete_pre_audit_task_material),
// a task's detail, materials and log (get_pre_audit_task_detail / _material_list / _log: they need the task page's own reading, not done), the permission check
// (GetPreAuditTaskPermission: the page asks it only when the account's whitelist switch materialPreAudit is on — see qianchuan account-features — and it gates
// only the 新建预审任务 button). Not seen: any answer. The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { beijingDate, beijingTime, dateOption, listOptions, objectField, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import {
    ACCOUNT_HELP, ACCOUNT_OPTIONS, ONLY_OPTIONS, accountGet, accountQuery, checkAccountOption, enumName, mismatch, onlySections, qianchuanContext,
} from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';
import { countValue, optionalId, optionalInt, optionalNumber, optionalObject, optionalText, unixSeconds } from './record-fields.mjs';
import { shiftDate } from './report-common.mjs';

export const PATHS = Object.freeze({
    tasks: '/ad/api/tool/v1/audit/get_pre_audit_task_list',
    quota: '/ad/api/tool/v1/audit/get_pre_audit_task_quota',
});
export const SECTIONS = Object.freeze(['tasks', 'quota']);
export const PAGE_SIZES = Object.freeze([10, 20, 50, 100]);
/** The status select's choices (module 12596; PreAuditStatus of module 80547), in the page's order. */
export const STATUSES = Object.freeze({ auditing: 0, done: 1 });
export const STATUS_NAMES = Object.freeze({ 0: 'PreAuditing', 1: 'PreAuditSuccess' });
export const STATUS_WORDS = Object.freeze({ 0: '预审中', 1: '预审完成' });
/** The type select's choices (module 18877; index~96 module 49568 `_7`), in the page's order. */
export const MATERIAL_TYPES = Object.freeze({ video: 3, image: 13, atlas: 16 });
/** How far back the page's picker reaches (today − 179) and its default window (today − 30 … today). */
export const OLDEST_DAY = 179;
export const DEFAULT_DAYS_BACK = 30;
/** The keys of a row this command projects; every other key is named, never interpreted. */
export const READ_FIELDS = Object.freeze(['taskId', 'taskName', 'status', 'predictWaitingSeconds', 'statusDesc', 'materialCount', 'materialCountMap', 'createTime']);

// The paging options of the list commands, and NOT --fields / --format (the shared LIST_OPTIONS hold them): the list output of the list commands (src/list-output.mjs) looks for the
// rows of a result under `rows`, and this command keeps its tasks under `tasks` — a --format ndjson run would write the tasks as lines and then say, with [NDJSON_ROWS_NOT_IN_RESULT],
// that the result holds them somewhere else, and --fields would cut nothing. Like shop-plan-excluded it is a named exception of test/list-output-contract.test.mjs; renaming the key
// would change the command's output.
export const options = {
    search: { type: 'string' }, status: { type: 'string' }, type: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
    ...ONLY_OPTIONS, 'page-size': { type: 'string' }, limit: { type: 'string' }, 'max-pages': { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan pre-audit-tasks — the account's 素材预审 tasks (materials reviewed before use) and its daily pre-review quota (read only)

  --search <text>      a task name or id, as the page's search box takes it (default: none)
  --status <s,s>       auditing (预审中), done (预审完成) (default: both — the page sends none)
  --type <t,t>         video, image, atlas — tasks with materials of these kinds (default: all — the page sends none)
  --start <date>       first day of the creation window, YYYY-MM-DD (default: ${DEFAULT_DAYS_BACK} days before --end — the page's own window is
                       today − ${DEFAULT_DAYS_BACK} … today; its picker reaches today − ${OLDEST_DAY})
  --end <date>         last day of the window (default: today; not after today)
  --only <s,s>         tasks, quota (default: both) — tasks is the list (one request a page), quota the daily pre-review quota (one request)
  --page-size <n>      10 (default), 20, 50 or 100 — the page's own sizes
  --limit <n>          stop after this many tasks
  --max-pages <n>      stop after this many list requests (default 50)
  --raw                the tasks exactly as the platform sent them
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The 素材预审 page's requests: POST ${PATHS.tasks} { Filter: { SearchKeyword, Statuses, MaterialTypeList, CreateTimeRange }, PageParams } and
GET ${PATHS.quota}. Each task: taskId, name, the status with the page's words (预审中 with the platform's waiting estimate in seconds, 预审完成) or the
platform's statusDesc, the materials (total, and videos / images / 图文 as the page splits them), createdAt (Beijing time). quota: used and quota (materials a day;
full when quota > 0 and used ≥ quota — the page then greys out 新建预审任务). Days are Beijing days (the page uses the browser's clock). EVIDENCE GRADE B: read from
the page's code; no request of this command has been captured and no answer seen, so a real answer may differ (an answer of another shape is SCHEMA_MISMATCH, never
"no tasks"). Creating a pre-review task (it uses the quota) and deleting a material from one are writes this tool does not offer. The HTTP form has not been sampled.
--fields and --format ndjson, which the other list commands take, are not offered here: this command keeps its tasks under "tasks", where their list output looks for "rows".
`;

/** A comma list of choices of `table`, in the page's order; an unknown or empty choice is a usage error. */
function choicesOf(text, table, flag) {
    const wanted = String(text).split(',').map((s) => s.trim()).filter(Boolean);
    if (wanted.length === 0) throw usageError(`--${flag} needs at least one of: ${Object.keys(table).join(', ')}`);
    const unknown = wanted.filter((w) => !Object.hasOwn(table, w));
    if (unknown.length) throw usageError(`--${flag}: unknown ${unknown.map((u) => `"${u.slice(0, 20)}"`).join(', ')}; the choices are: ${Object.keys(table).join(', ')}`);
    return Object.keys(table).filter((k) => wanted.includes(k)).map((k) => table[k]);
}

/**
 * The creation window: --end (default today) and --start (default 30 days before --end — the page's own window is today − 30 … today), inside what the page's picker
 * allows (today − 179 … today, Beijing days), start not after end. A usage error otherwise.
 */
export function windowOf(opts, nowMs) {
    const today = beijingDate(0, nowMs);
    const oldest = beijingDate(-OLDEST_DAY, nowMs);
    const end = dateOption(opts, 'end', today);
    const start = dateOption(opts, 'start', shiftDate(end, -DEFAULT_DAYS_BACK));
    const reach = `the page's picker reaches today − ${OLDEST_DAY} (${oldest} … ${today}, Beijing time; it keeps 180 days of tasks)`;
    if (end > today) throw usageError(`--end ${end} is after today (${today}, Beijing time): the page's picker refuses it`);
    if (end < oldest) throw usageError(`--end ${end} is before ${oldest}: ${reach}`);
    if (start < oldest) throw usageError(`--start ${start}${opts.start === undefined ? ` (the default: ${DEFAULT_DAYS_BACK} days before --end)` : ''} is before ${oldest}: ${reach}`);
    if (start > end) throw usageError(`--start ${start} is after --end ${end}`);
    return { start, end, startTime: `${start} 00:00:00`, endTime: `${end} 23:59:59` };
}

/** The list body of one page, the page's literal (key order included; the request adds aavid last). */
export function tasksBody({ search = '', statuses = [], types = [], window, page, pageSize }) {
    return {
        Filter: { SearchKeyword: search, Statuses: [...statuses], MaterialTypeList: [...types], CreateTimeRange: { StartTime: window.startTime, EndTime: window.endTime } },
        PageParams: { Page: page, PageSize: pageSize },
    };
}

/** The task's id: required — text, or a whole number this tool can hold exactly. */
export function taskIdOf(row, what, label) {
    const id = optionalId(row, 'taskId', what, label);
    if (id === null) throw mismatch(what, `${label} has no "taskId"`);
    return id;
}

/** The split of a task's materials (materialCountMap), by the page's three kinds; other kind codes are named (otherKinds; null without a map). */
function materialsOf(row, what, label) {
    const total = row.materialCount === undefined || row.materialCount === null ? null : countValue(row.materialCount, what, `${label}: "materialCount"`);
    const map = optionalObject(row, 'materialCountMap', what, label);
    const by = (code) => (map === null || map[code] === undefined || map[code] === null ? null : countValue(map[code], what, `${label}: "materialCountMap.${code}"`));
    return {
        total,
        video: by(MATERIAL_TYPES.video), image: by(MATERIAL_TYPES.image), atlas: by(MATERIAL_TYPES.atlas),
        // the same keys with or without a split: no materialCountMap is null, a map's other kind codes are named
        otherKinds: map === null ? null : Object.keys(map).filter((k) => !Object.values(MATERIAL_TYPES).map(String).includes(k)),
    };
}

/** One task as this command shows it, checked against the contract above. */
export function taskRow(row, what, i) {
    const label = `task ${i}`;
    if (!isObject(row)) throw mismatch(what, `${label} of "preAuditTasks" is ${kindOf(row)}, not an object`);
    const status = optionalInt(row, 'status', what, label);
    const createTime = unixSeconds(row, 'createTime', what, label);
    return {
        taskId: taskIdOf(row, what, label),
        name: optionalText(row, 'taskName', what, label),
        status: { code: status, name: enumName(STATUS_NAMES, status), words: enumName(STATUS_WORDS, status) },
        waitSeconds: optionalNumber(row, 'predictWaitingSeconds', what, label),
        statusDesc: optionalText(row, 'statusDesc', what, label),
        materials: materialsOf(row, what, label),
        createdAt: createTime === null ? null : beijingTime(createTime), createTime,
        otherFields: Object.keys(row).filter((k) => !READ_FIELDS.includes(k)),
    };
}

/** One page of the list, checked: { rows (as sent), total (or null) }. Only the FIRST page may not be empty beside a positive count. */
export function tasksPage(json, what, { page = 1 } = {}) {
    const data = objectField(json, 'data', what);
    const pagination = optionalObject(data, 'pagination', what, 'data');
    const total = pagination === null || pagination.totalNum === undefined || pagination.totalNum === null ? null : countValue(pagination.totalNum, what, '"pagination.totalNum"');
    const listed = data.preAuditTasks;
    let rows;
    if (listed === undefined || listed === null) {
        if (total !== 0) throw mismatch(what, `"preAuditTasks" is ${listed === null ? 'null' : 'missing'} although the count is ${total === null ? 'missing too' : total}`);
        rows = [];
    } else {
        if (!Array.isArray(listed)) throw mismatch(what, `"preAuditTasks" is ${kindOf(listed)}, not a list`);
        rows = listed;
    }
    if (rows.length === 0 && total !== null && total > 0 && page === 1) throw mismatch(what, `"preAuditTasks" is an empty list although the count is ${total}`);
    if (total !== null && rows.length > total) throw mismatch(what, `the page has ${rows.length} tasks but the count is ${total}`);
    rows.forEach((row, i) => taskRow(row, what, i));
    return { rows, total };
}

/** The quota answer: { used, quota, left, full } — null for a field the answer does not carry (the page would show 0). */
export function quotaOf(json, what) {
    const data = objectField(json, 'data', what);
    const used = data.used === undefined || data.used === null ? null : countValue(data.used, what, '"used"');
    const quota = data.quota === undefined || data.quota === null ? null : countValue(data.quota, what, '"quota"');
    return {
        used, quota,
        left: used === null || quota === null ? null : Math.max(quota - used, 0),
        full: used === null || quota === null ? null : quota > 0 && used >= quota,
    };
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
    const search = opts.search ?? '';
    const statuses = opts.status === undefined ? [] : choicesOf(opts.status, STATUSES, 'status');
    const types = opts.type === undefined ? [] : choicesOf(opts.type, MATERIAL_TYPES, 'type');
    const window = windowOf(opts, (ctx.now ?? Date.now)());
    const pageSize = pageSizeOf(opts);
    const paging = listOptions({ ...opts, 'page-size': String(pageSize) }, { defaultPageSize: pageSize, maxPageSize: 100 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const result = { site: site.id, command: 'pre-audit-tasks', sections };
        if (sections.includes('tasks')) {
            const what = '素材预审任务 get_pre_audit_task_list';
            const list = await readList({
                name: what, ...paging, firstPage: 1,
                readPage: async (page, size) => {
                    const at = `${what} page ${page}`;
                    const body = { ...tasksBody({ search, statuses, types, window, page, pageSize: size }), aavid: account.aavid };
                    const request = buildRequest({ site, method: 'POST', path: PATHS.tasks, query: accountQuery(account), body, headers: [['Content-Type', 'application/json']] });
                    const { rows, total } = tasksPage(await readJson(t, site, request, { what: at }), at, { page });
                    return { list: rows, total };
                },
                rowKey: (row) => taskIdOf(row, what, 'a task'),
                project: opts.raw ? null : (row, i) => taskRow(row, what, i),
            });
            Object.assign(result, {
                filters: {
                    search: search === '' ? null : search, statuses: statuses.map((code) => STATUS_NAMES[code]),
                    types: Object.keys(MATERIAL_TYPES).filter((k) => types.includes(MATERIAL_TYPES[k])),
                    window: { start: window.start, end: window.end, timeZone: 'Beijing (the page uses the browser\'s clock)' },
                },
                total: list.total, returned: list.returned, complete: list.complete, pages: list.pages,
                ...(list.duplicateIds ? { duplicateIds: list.duplicateIds } : {}), ...(list.totalExceeded ? { totalExceeded: list.totalExceeded } : {}),
                tasks: list.rows,
                ...(list.returned > 0 ? { rowShape: 'unverified (no answer of this request has been seen)' } : {}),
            });
        }
        if (sections.includes('quota')) {
            const what = '每日预审素材额度 get_pre_audit_task_quota';
            const quota = quotaOf(await readJson(t, site, accountGet(site, account, PATHS.quota), { what }), what);
            result.quota = {
                ...quota, unit: 'materials a day (the page: 每日预审素材额度 used/quota条)',
                ...(quota.used === null || quota.quota === null ? { note: 'the answer carried no used or no quota (null here); the page would show 0' } : {}),
            };
        }
        result.evidence = { grade: 'B', request: 'the 素材预审 page (tools index~101 module 39798, index~18 module 89344 → index~100 module 71219)', seenOnTheWire: false };
        return { result };
    } finally {
        t.close();
    }
}
