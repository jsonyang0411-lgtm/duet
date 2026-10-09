// What the 千川 download-task ("下载任务", the export files of the data pages) commands share (QC-15): the paths, the enumerations, the readers of the
// task list / tag dictionary / link poll / module configuration, the request builder of the long-time export and the page's own date rules for it.
// Not a command: it exports no `run`. The commands: report-downloads, report-download-tags, report-download-status, report-export-config
// (reads), report-export-submit, report-download-regenerate, report-download-delete (writes).
//
// WHERE THE REQUESTS COME FROM (bundle store qianchuan, tools app `qc_main_mono/tools/static/js/`, read 2026-09-30; every citation is front-end code):
//   the 下载任务 page (/tools/task-center/download-task; route index~101.e3ff06b5.js @23179; the page component index~18.3512cbb6.js @9800):
//     GET /ad/api/tool/v1/task/download/list    index~100.a8a2bbe6.js @54806 `gK({ page, pageSize, sortField: "createTime", sortType: asc ? 1 : 2, startTime:
//                                                "YYYY-MM-DD 00:00:00", endTime: "YYYY-MM-DD 23:59:59", tag, status })`; answer read as `downloadTaskDtOs` (the rows,
//                                                `|| []`) and `pagination.totalNum` (`Number()`); the wrappers are module 23418 @38300
//     GET /ad/api/tool/v1/task/download/tags    the file-scene dictionary: `JSON.parse(await g())` — the answer's `data` is a JSON TEXT of an object keyed by the
//                                                tag value whose entries carry `label` (the page renames it `text`) — index~100 @55679 (query key "download-task-params"; the wrapper @39011)
//     GET /ad/api/tool/v1/task/update/frequency the page's refresh interval (`valueMap.signTimeOutMinute` ÷ 2 minutes); a page setting, not implemented
//     GET /ad/api/tool/v1/task/download/update  { downloadId, operateType }: the row's 重新生成 (operateType 1, index~18 @18213, "重新生成成功") and 删除
//                                                (operateType 3, @19398, "删除成功"). It is a GET that changes state. The page treats the call as done when the
//                                                answer's `data` is truthy. Disabled for a row without downloadId, and 重新生成 also while the row is 生成中.
//     row columns (index~18 @12593): 创建时间 (createTime, Unix SECONDS: `y()(1e3*e.createTime)`), 文件场景 (the first of downloadTags looked up in the dictionary),
//     文件信息 (downloadFileName), 任务状态 (downloadStatus), 操作 (downloadId, downloadUrl).
//     status texts (index~100 @51836, module 75810 `Nk`; enum `hY` @53035): 1 Generating 生成中, 2 Finished 生成完成, 3 Stoped 已终止, 4 Expired 已过期.
//     the date picker of the list window accepts today-29 … today (index~18 @12593 `eu`: a day before `today - 30 days` or after today is disabled).
//   the download button of the data pages and the plan table (index~104 @99775, index~165 @95887 — the same component; uni-pmc index~142 @17998 for the plan table):
//     GET  /ad/api/data/v1/common/get_download_url?download_id=<id>            the button's default `downloadUrlFunc`, polled every second
//     POST /ad/marketing/data/api/v1/report/get_download_url { downloadId }     the plan table's variant (uni-pmc index~142 `q`)
//     answer read as { downloadStatus, downloadUrl, downloadMode }: SUCCESS (2) → the browser downloads downloadUrl (http → https); otherwise, when the mode is
//     OffLine (1), the page says "已生成下载任务，可前往任务中心查看". Button enum (index~104 @99312-99443, read @100597 / index~165): status 1 PENDING, 2 SUCCESS, 3 FAILED, 4 EXPIRED
//     (code 3 is FAILED here and "已终止" in the task list: two tables of the page's own, kept apart), mode 0 Line, 1 OffLine.
//   the long-time export of the 下载任务 page's 新建任务 dialog (index~100 @57875 `createNewTask`, module 35096; the choices index~18 @9800 + module 19135, the params store `new-task-params` @59300):
//     the choices: 投放类型 (全域投放 = ROI2 2 / 标准投放 = ROI 1), 维度 (分天 = Day 2 / 汇总 = All 1), 营销目标 (only for 全域投放: 推直播间 = LivePromGoods 2 /
//     推商品 = VideoPromGoods 1), and a date range; the dataset and the metric names are NOT typed: they come from the module configuration of the chosen 投放类型
//       POST /ad/api/data/v1/common/getUserConfAndDataSet { ModuleId } (tools `tk` writes aavid into the body)   — index~100 @32380 `_`
//       dataSetKey = data.ModuleInfo.DataSetInfo.Identifier; metrics = every entry of every group (a group's own MetricOrDimension, or its subgroups' when it has
//       Groups) that carries MetricItemInfo — `fmt2ADMetricsConfig(...).all.filter(e => e.MetricItemInfo).map(e => e.Name || "")` (index~104 @41375, used by the dialog at index~100 @56963)
//     module ids (module 75810 `cF`): frameId 7315033784376639515; 标准投放 module 7315033784376623131, dimensions [marketing_goal, anchor_show_id, ad_id, ecp_app_id],
//       condition pricing_category IN ["2"]; 全域投放 module 7418098267902181426, dimensions [ecp_app_id], no condition of its own.
//     the request (statQuery builder of the tools app, index~28.939a8b93.js @53900-58900: `validateMetric` @54151, setters @54369-58351; the dialog's call chain index~100.a8a2bbe6.js @57875-58900, `reqFrom: "toolsDownloadTask"` @56283):
//       POST /ad/api/data/v1/common/statQuery?reqFrom=toolsDownloadTask (+ aavid, gfversion)
//       { DataSetKey, Metrics, Dimensions: [...module dims, stat_time_day when 分天, anchor_show_id + marketing_goal for 全域/推直播间, marketing_goal + ad_id for 全域/推商品],
//         refer: "ecp,<frameId>,<moduleId>,<DataSetKey>", StartTime: "<start> 00:00:00", EndTime: "<end> 23:59:59",
//         Filters: { ConditionRelationshipType: 1, Conditions: [ { Field: "advertiser_id", Values: "<aavid>" (a TEXT, not a list: `p.searchParams.get("aavid")`), Operator: 7 },
//           for 全域: marketing_goal IN ["<goal>"], adlab_mode IN ["1"], pricing_category IN ["2"]; then the module's own conditions ] },
//         IsDownload: true, Extra: { download_type: "2", is_fill_time: "false", download_tags: "[\"7418840603285848115\"]", is_fill_dimension: "false" },
//         OrderBy: [{ Type: 2, Field: "stat_time_day" }] for 分天 and/or [{ Type: 2, Field: "stat_cost_for_roi2" }] for 全域 + 汇总, aavid }
//       An OrderBy element is `{ Type, Field }` in THAT key order: the dialog calls `setOrderBy("stat_time_day", "Desc")`, which builds `new w(field, dir)` whose constructor assigns `this.Type = c[dir]`
//       and then `this.Field = field` (index~28.939a8b93.js @57257 and @53387); of the 51 captured statQuery bodies that carry an OrderBy (checked 2026-09-30, key names only), 45 have `Type` first —
//       the other six are the 数据概览 page's own `{ Field, Type }` literals, which `report-detail` copies view by view.
//       The builder refuses (throws before sending) an OrderBy field that is not among the Metrics / Dimensions (`validateMetric`, @75764): so does this tool.
//       The page's date picker (index~18 @12593 `ec`): the end is at most YESTERDAY, the start is not before today's month and day TWO YEARS ago, and the
//       range is at most 180 days from start to end (end − start ≤ 180). The page also refuses an empty range ("请选择时间周期").
//     The answer's `data` is returned by the page and ignored (it re-reads the list). What the answer carries is unknown (grade C).
//
// EVIDENCE: front-end code = grade B for every request above; the answer of the module configuration is CAPTURED for other module ids (36 of them, the data
// pages': ModuleInfo { DataSetInfo { Identifier, Name, App, Env, DataSetExtraInfo, DataSetGroupInfos [ { GroupKey, MetricOrDimension | Groups } ] } , ModuleId,
// SelectInfos, … }, each entry { Name, NameZh, DownloadName, MetricItemInfo, SupportDownload, AsDefault, Sortable, Permission, Type, Source, Tags, CustomAttrs }) and
// the derivation below reproduces those captures (dataset key present on all 36, metric entries on all 36); NO answer of the download-task endpoints was ever captured.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DyError, EXIT, usageError } from '../../errors.mjs';
import {
    beijingDate, beijingTime, dateOption, objectField, readJson, rowsField, totalField,
} from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { accountGet, accountQuery, enumName, mismatch } from './common.mjs';

export const DOWNLOAD_PATHS = Object.freeze({
    list: '/ad/api/tool/v1/task/download/list',
    tags: '/ad/api/tool/v1/task/download/tags',
    update: '/ad/api/tool/v1/task/download/update',
    url: '/ad/api/data/v1/common/get_download_url',
    urlPlan: '/ad/marketing/data/api/v1/report/get_download_url',
    statQuery: '/ad/api/data/v1/common/statQuery',
    moduleConfig: '/ad/api/data/v1/common/getUserConfAndDataSet',
});

/** The task list's own status table (module 75810 `Nk` / enum `hY`) and the download button's (index~104 @99312); code 3 differs in name, see the header. */
export const LIST_STATUS = Object.freeze({ 1: 'Generating', 2: 'Finished', 3: 'Stoped', 4: 'Expired' });
export const LIST_STATUS_LABELS = Object.freeze({ 1: '生成中', 2: '生成完成', 3: '已终止', 4: '已过期' });
export const POLL_STATUS = Object.freeze({ 1: 'PENDING', 2: 'SUCCESS', 3: 'FAILED', 4: 'EXPIRED' });
export const DOWNLOAD_MODES = Object.freeze({ 0: 'Line', 1: 'OffLine' });
/** operateType of download/update as the page's row buttons send it (regenerate 1, delete 3; 2 is never sent by the page). */
export const OPERATE_TYPES = Object.freeze({ regenerate: 1, remove: 3 });
/** The file scenes the page itself names (module 75810 `iZ`); the dictionary the platform answers (download/tags) is the authority. */
export const KNOWN_TAGS = Object.freeze({
    // (quoted: these ids are above 2^53, and a number literal would already have lost digits)
    '7418840603285848115': '任务中心下载', '7248899320223694906': '全域投放数据-推直播', '7340216120470716425': '全域投放数据-推商品',
    '7289039000403230778': '标准投放数据', '7264481899911839804': '素材分析', '7351344468743700507': '长周期价值',
});
/** The scene the 新建任务 dialog tags its export with (`iZ.taskCenter`). */
export const TASK_CENTER_TAG = '7418840603285848115';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

// ---------------------------------------------------------------------------------------------------------------------
// dates

/** Add days to a YYYY-MM-DD date. */
export function shiftDate(date, days) {
    return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400e3).toISOString().slice(0, 10);
}
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400e3);

/** How far back the list's date picker reaches: today − 29 (the page disables a day before `today − 30 days`, the current time of day included). */
export const LIST_WINDOW_DAYS = 29;

/**
 * The list window of one run: --start / --end (YYYY-MM-DD), default the page's own (today − 6 … today; with `wide`, the picker's whole reach), inside the picker's reach
 * (today − 29 … today). Beijing time. A usage error otherwise.
 */
export function listWindow(opts, nowMs, { wide = false } = {}) {
    const today = beijingDate(0, nowMs);
    const earliest = beijingDate(-LIST_WINDOW_DAYS, nowMs);
    const end = dateOption(opts, 'end', today);
    // `wide`: the default start is the picker's whole reach (for a search by id), not the page's own 7 days
    const start = dateOption(opts, 'start', wide ? earliest : shiftDate(end, -6));
    const reach = `the page's date picker reaches ${LIST_WINDOW_DAYS + 1} days back (${earliest} … ${today}, Beijing time), and this tool asks for what the page can ask`;
    if (end > today) throw usageError(`--end ${end} is after today (${today}, Beijing time)`);
    if (end < earliest) throw usageError(`--end ${end} is before ${earliest}: ${reach}`);
    if (start < earliest) throw usageError(`--start ${start}${opts.start === undefined ? ' (the default: 6 days before --end)' : ''} is before ${earliest}: ${reach}`);
    if (start > end) throw usageError(`--start ${start} is after --end ${end}`);
    return { start, end, startTime: `${start} 00:00:00`, endTime: `${end} 23:59:59` };
}

/**
 * The export's date range, by the 新建任务 dialog's own picker rules (see the header): the end at most yesterday, the start not before today's month and
 * day two years ago, end − start at most 180 days. Both are required (the page refuses to go on without a range). A usage error otherwise.
 */
export function exportWindow(opts, nowMs) {
    if (opts.start === undefined || opts.end === undefined) throw usageError('--start and --end are required: the range of the export (the page refuses to create a task without one)');
    const today = beijingDate(0, nowMs);
    const start = dateOption(opts, 'start');
    const end = dateOption(opts, 'end');
    const yesterday = shiftDate(today, -1);
    if (end > yesterday) throw usageError(`--end ${end} is after ${yesterday}: the page's picker allows yesterday at the latest (today's numbers are not final)`);
    if (start > end) throw usageError(`--start ${start} is after --end ${end}`);
    const [ty, tm, td] = today.split('-').map(Number);
    const [sy, sm, sd] = start.split('-').map(Number);
    const tooOld = ty - sy > 2 || (ty - sy === 2 && (tm > sm || (tm === sm && sd < td)));
    if (tooOld) throw usageError(`--start ${start} is too far back: the page's picker allows ${ty - 2}-${String(tm).padStart(2, '0')}-${String(td).padStart(2, '0')} at the earliest (two years back, same month and day)`);
    if (daysBetween(start, end) > 180) throw usageError(`--start ${start} to --end ${end} is ${daysBetween(start, end)} days: the page's picker allows at most 180 days from start to end`);
    return { start, end, startTime: `${start} 00:00:00`, endTime: `${end} 23:59:59` };
}

// ---------------------------------------------------------------------------------------------------------------------
// the request layer's signature and the page-made requests (a copy of what the other 千川 write helpers do; those files belong to other loops)

/**
 * The tools app's request layer (`tk`, tools index~89.4feef388.js @7351: `e.headers["X-CSRFToken"]=(0,s.ejW)("csrftoken")`, next to the qc-sid / qc-record-id /
 * qc-tea-project-id headers it reads from page globals, which are not modelled) copies the `csrftoken` cookie into an X-CSRFToken header of every request. Counted in the
 * captures, header NAMES only: all 75 statQuery POSTs carried it, and so did all 30 GETs of the tools API made by the tools pages' own layer (the 18 others are the copilot
 * widget's). The value is the operator's own cookie: it reaches the request only through `account.csrf`
 * (qianchuanWriteContext: a NON-enumerable property) and rides on the parts the same way — non-enumerable — so that the plain data, its JSON, the preview and everything
 * printed from them never hold it, while `buildCall` can still put it in the header. Without the cookie (an HttpOnly one, another origin) no header is sent, as before.
 */
function withCsrf(parts, account) {
    if (typeof account.csrf === 'string' && account.csrf !== '') Object.defineProperty(parts, 'csrf', { value: account.csrf, enumerable: false });
    return parts;
}

/** The plain data of a page-made POST of the tools app: the account in the query AND as the last key of the body. `query` is what the page's URL carries before the account. */
export function postParts(account, path_, body, query = {}) {
    return withCsrf({ method: 'POST', path: path_, query: { ...query, ...accountQuery(account) }, body: { ...body, aavid: account.aavid } }, account);
}

/** The plain data of a page-made GET: the page's own params, then the account's aavid and gfversion (the interceptor's, in that order). */
export function getParts(account, path_, query) {
    return withCsrf({ method: 'GET', path: path_, query: { ...query, ...accountQuery(account) } }, account);
}

/** The key the page draws for a signature: Math.random().toString(36).substr(2, 8) — 8 characters of [0-9a-z]. */
export function randomKey(random = Math.random) {
    let s = random().toString(36).slice(2, 10);
    while (s.length < 8) s += random().toString(36).slice(2, 3) || '0';
    return s.slice(0, 8);
}

/**
 * qc-date, qc-key and qc-auth of a request, as the tools app's request layer computes them (validatorFeMiddleware; see material-write-common.mjs for the derivation
 * and the captures it was checked against): md5-hex( upper-case( key X&Y "<data>M#N<METHOD>M#N<path without query>M#N<date in ms>" X&Y key ) ), data = the POST's
 * JSON text, or the query object as JSON with every double quote removed.
 */
export function qcAuthHeaders({ method, path: path_, data, now = Date.now(), key = randomKey() }) {
    if (typeof method !== 'string' || method === '') throw new TypeError('qcAuthHeaders: method is required');
    if (typeof path_ !== 'string' || path_ === '' || path_.includes('?')) throw new TypeError('qcAuthHeaders: path must be a path without a query');
    if (typeof data !== 'string') throw new TypeError('qcAuthHeaders: data must be the text that is signed');
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError('qcAuthHeaders: now must be a whole number of milliseconds');
    if (!/^[0-9a-z]{8}$/.test(key)) throw new TypeError('qcAuthHeaders: key must be 8 characters of 0-9a-z');
    const date = String(now);
    const text = [key, [data, method.toUpperCase(), path_, date].join('M#N'), key].join('X&Y').toUpperCase();
    return { 'qc-date': date, 'qc-key': key, 'qc-auth': crypto.createHash('md5').update(text).digest('hex') };
}

/** The built request for postParts / getParts: exactly the plain data plus the request layer's headers (`Content-Type: application/json` for a POST, then qc-date, qc-key, qc-auth). */
export function buildCall(parts, { now, key } = {}) {
    if (parts.method !== 'POST' && parts.method !== 'GET') throw new TypeError(`buildCall: no signature rule for ${String(parts.method).slice(0, 20)}`);
    const post = parts.method === 'POST';
    const bodyText = post ? JSON.stringify(parts.body) : null;
    const data = post ? bodyText : JSON.stringify(parts.query ?? {}).replace(/"/g, '');
    const sig = qcAuthHeaders({ method: parts.method, path: parts.path, data, ...(now === undefined ? {} : { now }), ...(key === undefined ? {} : { key }) });
    return buildRequest({
        site: SITES.qianchuan, method: parts.method, path: parts.path, query: parts.query,
        ...(post ? { body: bodyText, bodyType: 'json' } : {}),
        headers: [
            ...(post ? [['Content-Type', 'application/json']] : []), ['qc-date', sig['qc-date']], ['qc-key', sig['qc-key']], ['qc-auth', sig['qc-auth']],
            ...(typeof parts.csrf === 'string' && parts.csrf !== '' ? [['X-CSRFToken', parts.csrf]] : []),
        ],
    });
}

// ---------------------------------------------------------------------------------------------------------------------
// the page's security SDK, as a diagnostic (never a gate)

/**
 * The expression that asks the tab's page security SDK whether it protects one request: `window.secsdk.csrf.shouldProtectRequest(host, method, path)` (lf1-cdn-tos.bytegoofy.com
 * secsdk-lastest.umd.js @184815; the XHR patch @185316 adds x-secsdk-csrf-token to every XHR / fetch it protects; a host it is told to protect has POST / PUT / PATCH / DELETE protected by
 * default, GET not — DEFAULT_HOST_PROTECTION_CONFIG @171064, setProtectedHost @172382 — and an app may list paths instead). It answers true / false, 'no-sdk' (no such function in this tab) or 'error'. It reads a JS function in the tab: NO request is made.
 */
export const sdkProbe = (method, pathname) => `(() => { try { const c = window.secsdk && window.secsdk.csrf; if (!c || typeof c.shouldProtectRequest !== 'function') return 'no-sdk'; `
    + `const r = c.shouldProtectRequest(location.host, ${JSON.stringify(method)}, ${JSON.stringify(pathname)}); return r === true ? true : r === false ? false : 'unknown'; } catch { return 'error'; } })()`;

/** The help paragraph every write command of this package carries about the `sdk` field of its result. */
export const SDK_HELP = `Diagnostic "sdk" in the result: whether THIS tab's page security SDK protects the request (window.secsdk.csrf.shouldProtectRequest: protects true — the page adds its
x-secsdk-csrf-token to it; false, absent or unknown — it does not, or the tab cannot be asked). It is read in the preview too, before --execute, from JS state in the tab: no request,
no gate. A platform that requires that token for a request the tab does not protect answers an empty 403: the write base reports it as INDETERMINATE and this tool never retries it —
run the command from a tab whose page protects the path (the ${'`'}sdk${'`'} field of a preview says which).
`;

/**
 * What the tab's SDK says about a write this command is about to make: { method, path, sdk: 'present' | 'absent' | 'unknown', protects: true | false | null }. Diagnostic only — it gates
 * nothing and sends nothing: a platform that requires the SDK's token for a request the tab does not protect answers an empty 403, which the write base reports as INDETERMINATE and
 * this tool never retries; the preview shows this BEFORE --execute, so the operator can run the command from a tab whose page protects the path. A tab that cannot be asked is `unknown`.
 */
export async function readSdkProtection(t, method, pathname) {
    let answer;
    try {
        answer = await t.evaluate(sdkProbe(method, pathname));
    } catch {
        return { method, path: pathname, sdk: 'unknown', protects: null };
    }
    if (answer === true || answer === false) return { method, path: pathname, sdk: 'present', protects: answer };
    return { method, path: pathname, sdk: answer === 'no-sdk' ? 'absent' : 'unknown', protects: null };
}

/**
 * `--out` is checked BEFORE anything is made: a result that cannot be written after a real write would be lost. A usage error (exit 2, nothing opened) unless the
 * directory exists and is writable and an existing target is a regular writable file.
 */
export function checkOutOption(opts) {
    if (opts.out === undefined) return;
    if (typeof opts.out !== 'string' || opts.out === '') throw usageError('--out needs a file path');
    const file = path.resolve(opts.out);
    const dir = path.dirname(file);
    let stat;
    try {
        stat = fs.statSync(dir);
    } catch {
        throw usageError(`--out ${opts.out}: the directory ${dir} does not exist`, 'The result of a real write is written to this file afterwards; it is checked first so that an unwritable path cannot lose it.');
    }
    if (!stat.isDirectory()) throw usageError(`--out ${opts.out}: ${dir} is not a directory`);
    try {
        fs.accessSync(dir, fs.constants.W_OK);
    } catch {
        throw usageError(`--out ${opts.out}: the directory ${dir} is not writable`);
    }
    if (fs.existsSync(file)) {
        if (!fs.statSync(file).isFile()) throw usageError(`--out ${opts.out} exists and is not a regular file`);
        try {
            fs.accessSync(file, fs.constants.W_OK);
        } catch {
            throw usageError(`--out ${opts.out} exists and is not writable`);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// ids and rows

/** An id as the platform sends one: a string of digits, or a safe integer; a number above 2^53 has lost digits already and is refused. */
export function idText(v, what, field) {
    if (typeof v === 'string' && /^\d{1,32}$/.test(v)) return v;
    if (typeof v === 'number') {
        if (Number.isSafeInteger(v) && v >= 0) return String(v);
        // a whole number beyond 2^53 has lost its digits already; anything else that is a number (a fraction, a negative) is not an id at all
        if (Number.isInteger(v) && v > 0) throw new DyError('ID_PRECISION_LOST', `${what}: "${field}" is a number too large to be read exactly (JSON numbers above 2^53 are rounded)`);
        throw mismatch(what, `"${field}" is a number (${String(v)}), not an id`);
    }
    throw mismatch(what, `"${field}" is ${kindOf(v)}${typeof v === 'string' ? ` (${JSON.stringify(v.slice(0, 20))})` : ''}, not an id`);
}

/**
 * What a task's createTime may be: Unix SECONDS (the page shows `1000 × createTime` as a date), so a time between 2001-09-09 and 2100-01-01. A value outside that is another unit (a time in
 * MILLISECONDS is 1.7e12 today) or no time at all: it would print a date in the year 58000 (or throw a RangeError), and — worse — the read-back of a delete takes the DAY of createTime as its
 * window, where an empty list is the proof of absence: a window that is no calendar day proves nothing. Such a row is SCHEMA_MISMATCH, nothing is concluded from the answer.
 */
export const CREATE_TIME_MIN = 1_000_000_000;
export const CREATE_TIME_MAX = 4_102_444_800;

/** A whole number the page reads as a code: an integer, or a string of digits (`digits`: how many at most — 9 for a code, 15 for a Unix time). */
function intText(v, what, field, digits = 9) {
    if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
    if (typeof v === 'string' && new RegExp(`^-?\\d{1,${digits}}$`).test(v)) return Number(v);
    throw mismatch(what, `"${field}" is ${kindOf(v)}, not a whole number`);
}

function optionalText(obj, field, what) {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw mismatch(what, `"${field}" is ${kindOf(v)}, not text`);
    return v === '' ? null : v;
}

/**
 * One row of the task list, checked and projected. Required (the page reads them without a fallback): downloadId, downloadStatus (an integer), createTime (Unix
 * seconds — between CREATE_TIME_MIN and CREATE_TIME_MAX: a whole number or digits). Optional, null when absent, type-checked when present: downloadFileName, downloadUrl (text), downloadTags (a list of
 * ids). The URL is a signed link to the account's own data: it is kept out of the projection unless asked (`withUrl`), and `hasUrl` says whether there is one.
 */
export function downloadRow(raw, what, { withUrl = false } = {}) {
    if (!isObject(raw)) throw mismatch(what, `a row is ${kindOf(raw)}, not an object`);
    const downloadId = idText(raw.downloadId, what, 'downloadId');
    const status = intText(raw.downloadStatus, what, 'downloadStatus');
    const seconds = intText(raw.createTime, what, 'createTime', 15);
    if (seconds < 0) throw mismatch(what, '"createTime" is negative');
    if (seconds < CREATE_TIME_MIN || seconds > CREATE_TIME_MAX) {
        throw mismatch(what, `"createTime" is ${seconds}, not a Unix time in seconds between 2001 and 2100 (the page shows 1000 × it as a date): a time in milliseconds? or no time at all`);
    }
    const tagsRaw = raw.downloadTags;
    let tags = null;
    if (tagsRaw !== undefined && tagsRaw !== null) {
        if (!Array.isArray(tagsRaw)) throw mismatch(what, `"downloadTags" is ${kindOf(tagsRaw)}, not a list`);
        tags = tagsRaw.map((tag, i) => idText(tag, what, `downloadTags[${i}]`));
    }
    const url = optionalText(raw, 'downloadUrl', what);
    return {
        downloadId,
        createdAt: beijingTime(seconds),
        createTime: seconds,
        fileName: optionalText(raw, 'downloadFileName', what),
        status: { code: status, name: enumName(LIST_STATUS, status), label: enumName(LIST_STATUS_LABELS, status) },
        tags,
        hasUrl: url !== null,
        ...(withUrl ? { url } : {}),
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// the task list

/** The Beijing calendar day (YYYY-MM-DD) of a Unix-seconds time. */
export const dayOf = (seconds) => new Date(seconds * 1000 + 8 * 3600e3).toISOString().slice(0, 10);

/** The list request of one page, with the page's own query keys in the page's order (`tag` and `status` only when chosen: an undefined param is not sent). */
export function downloadListRequest(account, { page, pageSize, startTime, endTime, order = 'desc', tag, status }) {
    return accountGet(SITES.qianchuan, account, DOWNLOAD_PATHS.list, {
        page, pageSize, sortField: 'createTime', sortType: order === 'asc' ? 1 : 2, startTime, endTime,
        ...(tag === undefined ? {} : { tag }), ...(status === undefined ? {} : { status }),
    });
}

/**
 * One list answer, checked: { rows (the platform's own row objects), total }. `data.pagination.totalNum` is required (a string of digits, or a whole number). The row
 * list is `data.downloadTaskDtOs`: the page reads it with `|| []`, so an ABSENT or null list is accepted — and only when the platform's own count is 0 (as for the report
 * views' `Rows`); with a positive count it is SCHEMA_MISMATCH, as is a list that is not a list, and more rows than the count. So is an EMPTY list on the FIRST page beside a positive
 * count (as `statsPage` of report.mjs refuses it): the answer contradicts itself, and reading it as "no tasks" would put `empty: true` beside `total: 3`. `page` is the page that was
 * asked for (default 1, the strict case): an empty LATER page is not refused — a listing that shifts while it is read can end early — and stays an honest incomplete read (complete false).
 */
export function downloadPage(json, what, { page = 1 } = {}) {
    const data = objectField(json, 'data', what);
    const pagination = objectField(data, 'pagination', what);
    const total = totalField(pagination, 'totalNum', what);
    const listed = data.downloadTaskDtOs;
    let rows;
    if (listed === undefined || listed === null) {
        if (total !== 0) throw mismatch(what, `"downloadTaskDtOs" is ${listed === null ? 'null' : 'missing'} although totalNum is ${total}`);
        rows = [];
    } else {
        rows = rowsField(data, 'downloadTaskDtOs', what);
    }
    if (rows.length === 0 && total > 0 && page === 1) throw mismatch(what, `"downloadTaskDtOs" is an empty list although totalNum is ${total}`);
    if (rows.length > total) throw mismatch(what, `the page has ${rows.length} rows but totalNum is ${total}`);
    rows.forEach((row) => downloadRow(row, what));
    return { rows, total };
}

/** Read one page of the list: one GET. */
export async function readDownloadPage(t, account, params) {
    const what = `下载任务列表 page ${params.page}`;
    return downloadPage(await readJson(t, SITES.qianchuan, downloadListRequest(account, params), { what }), what, { page: params.page });
}

/**
 * Look for a task by id in a window, page by page, stopping at the page that holds it. { row (the platform's row), complete }: `complete` is true when the whole
 * window was read (the platform's count reached, or a short page) — so `row: null, complete: true` is "not in this window" and `row: null, complete: false` is "not found
 * before the page cap": never the same thing. Duplicated rows (a listing that shifted while it was read) make the read incomplete.
 */
export async function findDownloadRow(t, account, id, { startTime, endTime, tag, status, pageSize = 10, maxPages = 30 }) {
    let seen = 0;
    const ids = new Set();
    for (let page = 1; page <= maxPages; page += 1) {
        const { rows, total } = await readDownloadPage(t, account, { page, pageSize, startTime, endTime, order: 'desc', tag, status });
        for (const row of rows) {
            const rowId = idText(row.downloadId, `下载任务列表 page ${page}`, 'downloadId');
            if (ids.has(rowId)) return { row: null, complete: false, seen, duplicated: rowId, total };
            ids.add(rowId);
            seen += 1;
            if (rowId === id) return { row, complete: true, seen, total };
        }
        // An empty page ends the read; it is a complete one only when it came at the platform's own count. (An empty FIRST page beside a positive count never gets here: downloadPage refuses it.)
        if (rows.length === 0) return { row: null, complete: seen >= total, seen, total };
        if (seen >= total) return { row: null, complete: true, seen, total };
    }
    return { row: null, complete: false, seen, total: null };
}

// ---------------------------------------------------------------------------------------------------------------------
// the tag dictionary and the link poll

/**
 * The file-scene dictionary: `data` is a JSON TEXT of an object whose keys are the tag values and whose entries carry `label` (the page's `text`). Anything else is
 * SCHEMA_MISMATCH. Returns [{ tag, label, raw (the platform's entry) }] in the platform's key order.
 */
export function tagDictionary(json, what) {
    const data = json?.data;
    if (typeof data !== 'string') throw mismatch(what, `"data" is ${kindOf(data)}, not the JSON text the page parses`);
    let parsed;
    try {
        parsed = JSON.parse(data);
    } catch {
        throw mismatch(what, '"data" is text but not valid JSON');
    }
    if (!isObject(parsed)) throw mismatch(what, `the dictionary is ${kindOf(parsed)}, not an object`);
    return Object.entries(parsed).map(([tag, entry]) => {
        if (!/^\d{1,32}$/.test(tag)) throw mismatch(what, `a dictionary key (${tag.slice(0, 30)}) is not a tag value`);
        if (!isObject(entry) || typeof entry.label !== 'string') throw mismatch(what, `the entry of tag ${tag} has no text "label"`);
        return { tag, label: entry.label, raw: entry };
    });
}

export async function readTagDictionary(t, account) {
    const what = '文件场景 task/download/tags';
    return tagDictionary(await readJson(t, SITES.qianchuan, accountGet(SITES.qianchuan, account, DOWNLOAD_PATHS.tags), { what }), what);
}

/**
 * The poll answer of get_download_url: `data` must be an object; downloadStatus / downloadMode are integers when present, downloadUrl is text when present. The
 * page reads `downloadStatus === SUCCESS` and, otherwise, `downloadMode === OffLine`; nothing else. The URL is not in the projection unless `withUrl`.
 */
export function downloadLink(json, what, { withUrl = false } = {}) {
    const data = objectField(json, 'data', what);
    const status = data.downloadStatus === undefined || data.downloadStatus === null ? null : intText(data.downloadStatus, what, 'downloadStatus');
    const mode = data.downloadMode === undefined || data.downloadMode === null ? null : intText(data.downloadMode, what, 'downloadMode');
    const url = optionalText(data, 'downloadUrl', what);
    return {
        status: status === null ? null : { code: status, name: enumName(POLL_STATUS, status) },
        mode: mode === null ? null : { code: mode, name: enumName(DOWNLOAD_MODES, mode) },
        ready: status === 2 && url !== null,
        hasUrl: url !== null,
        // An answer that carries none of the three says nothing (the page reads it as "not yet" and keeps polling): it is not a state.
        informative: status !== null || mode !== null || url !== null,
        ...(withUrl ? { url } : {}),
    };
}

/** The poll request of a task: `report` (GET data/v1/common/get_download_url?download_id, the button's default) or `plan` (POST report/get_download_url { downloadId }). */
export function downloadUrlRequest(account, id, form) {
    if (form === 'plan') {
        return buildRequest({ site: SITES.qianchuan, path: DOWNLOAD_PATHS.urlPlan, method: 'POST', query: accountQuery(account), body: { downloadId: id } });
    }
    return accountGet(SITES.qianchuan, account, DOWNLOAD_PATHS.url, { download_id: id });
}

// ---------------------------------------------------------------------------------------------------------------------
// the export

/** The page's choices and what each fixes (module 75810 `cF`, module 33451, module 19135). */
export const EXPORT_FRAME_ID = '7315033784376639515';
export const EXPORT_TYPES = Object.freeze({
    overall: {
        code: 2, label: '全域投放', moduleId: '7418098267902181426', dimensions: ['ecp_app_id'], conditions: [],
    },
    standard: {
        code: 1, label: '标准投放', moduleId: '7315033784376623131', dimensions: ['marketing_goal', 'anchor_show_id', 'ad_id', 'ecp_app_id'],
        conditions: [{ Field: 'pricing_category', Operator: 7, Values: ['2'] }],
    },
});
export const EXPORT_GOALS = Object.freeze({ live: { code: 2, label: '推直播间' }, product: { code: 1, label: '推商品' } });
export const EXPORT_GRAINS = Object.freeze({ day: { code: 2, label: '分天' }, total: { code: 1, label: '汇总' } });
export const EXPORT_EXTRA = Object.freeze({ download_type: '2', is_fill_time: 'false', is_fill_dimension: 'false' });

/** The choices of one export, checked: type / goal / grain are names from the page's own tables (Object.hasOwn: never a prototype key). A usage error otherwise. */
export function exportChoices(opts) {
    const need = (name) => {
        if (opts[name] === undefined || opts[name] === '') throw usageError(`--${name} is required`);
        return opts[name];
    };
    const type = need('type');
    if (!Object.hasOwn(EXPORT_TYPES, type)) throw usageError(`unknown --type "${String(type).slice(0, 40)}"`, `Types: ${Object.keys(EXPORT_TYPES).join(', ')} (全域投放 = overall, 标准投放 = standard).`);
    const grain = need('grain');
    if (!Object.hasOwn(EXPORT_GRAINS, grain)) throw usageError(`unknown --grain "${String(grain).slice(0, 40)}"`, `Grains: ${Object.keys(EXPORT_GRAINS).join(', ')} (分天 = day, 汇总 = total).`);
    let goal = null;
    if (type === 'overall') {
        goal = need('goal');
        if (!Object.hasOwn(EXPORT_GOALS, goal)) throw usageError(`unknown --goal "${String(goal).slice(0, 40)}"`, `Goals: ${Object.keys(EXPORT_GOALS).join(', ')} (推直播间 = live, 推商品 = product).`);
    } else if (opts.goal !== undefined) {
        throw usageError('--goal applies to --type overall only: the page shows 营销目标 for 全域投放 only');
    }
    return { type, grain, goal };
}

/**
 * The dataset and the metric names of a module configuration answer, derived as the download-task page derives them (see the header): the dataset key is
 * data.ModuleInfo.DataSetInfo.Identifier; the metrics are the names of every entry that carries MetricItemInfo, over the groups' entries (subgroups' when a group has
 * Groups). Anything the derivation needs and does not find is SCHEMA_MISMATCH: no dataset key, no metric, an entry that is not an object, a name that is not text.
 * @returns {{ dataSetKey: string, metrics: string[], entries: number, notDownloadable: number, duplicateMetrics: number, moduleId: string|null }}
 */
export function moduleConfig(json, what) {
    const data = objectField(json, 'data', what);
    const info = objectField(data, 'ModuleInfo', what);
    const set = objectField(info, 'DataSetInfo', what);
    if (typeof set.Identifier !== 'string' || set.Identifier === '') throw mismatch(what, `"ModuleInfo.DataSetInfo.Identifier" is ${kindOf(set.Identifier)}, not the dataset key`);
    const groups = set.DataSetGroupInfos === undefined || set.DataSetGroupInfos === null ? [] : set.DataSetGroupInfos;
    if (!Array.isArray(groups)) throw mismatch(what, `"DataSetGroupInfos" is ${kindOf(groups)}, not a list`);
    const all = [];
    const take = (list, where) => {
        if (list === undefined || list === null) return;
        if (!Array.isArray(list)) throw mismatch(what, `${where} "MetricOrDimension" is ${kindOf(list)}, not a list`);
        all.push(...list);
    };
    groups.forEach((group, i) => {
        if (!isObject(group)) throw mismatch(what, `group ${i} is ${kindOf(group)}, not an object`);
        if (Array.isArray(group.Groups) && group.Groups.length) {
            group.Groups.forEach((sub, j) => {
                if (!isObject(sub)) throw mismatch(what, `group ${i} subgroup ${j} is ${kindOf(sub)}, not an object`);
                take(sub.MetricOrDimension, `group ${i} subgroup ${j}`);
            });
        } else if (Array.isArray(group.MetricOrDimension) && group.MetricOrDimension.length) {
            take(group.MetricOrDimension, `group ${i}`);
        }
    });
    const metrics = [];
    let notDownloadable = 0;
    for (const [i, entry] of all.entries()) {
        if (!isObject(entry)) throw mismatch(what, `metric entry ${i} is ${kindOf(entry)}, not an object`);
        if (entry.Name !== undefined && entry.Name !== null && typeof entry.Name !== 'string') throw mismatch(what, `metric entry ${i}: "Name" is ${kindOf(entry.Name)}, not text`);
        if (!entry.MetricItemInfo) continue; // a dimension, not a metric: the page keeps `e.MetricItemInfo` truthy only
        metrics.push(entry.Name || '');
        if (entry.SupportDownload === false) notDownloadable += 1;
    }
    if (metrics.length === 0) throw mismatch(what, 'the module configuration carries no metric (no entry with MetricItemInfo), so there is nothing to export');
    if (metrics.some((m) => m === '')) throw mismatch(what, 'a metric entry has no Name');
    // A name that two groups both list is sent twice, as the page sends it (one of the 36 captured configurations does that): it is counted, not refused.
    return {
        dataSetKey: set.Identifier, metrics, entries: all.length, notDownloadable, duplicateMetrics: metrics.length - new Set(metrics).size,
        moduleId: typeof info.ModuleId === 'string' ? info.ModuleId : null,
    };
}

/** The module-configuration read of a chosen 投放类型: POST getUserConfAndDataSet { ModuleId, aavid } (the tools `tk`: the account is also the body's last key). */
export function moduleConfigRequest(account, type) {
    return buildRequest({
        site: SITES.qianchuan, path: DOWNLOAD_PATHS.moduleConfig, method: 'POST', query: accountQuery(account),
        body: { ModuleId: EXPORT_TYPES[type].moduleId, aavid: account.aavid },
    });
}

export async function readModuleConfig(t, account, type) {
    const what = `${EXPORT_TYPES[type].label}模块配置 getUserConfAndDataSet`;
    return moduleConfig(await readJson(t, SITES.qianchuan, moduleConfigRequest(account, type), { what }), what);
}

/**
 * The ORDER BY of the export, by the page's two conditions (分天 → stat_time_day; 全域 + 汇总 → stat_cost_for_roi2), both descending (Type 2). An element is `{ Type, Field }` — that key order,
 * as the page's OrderBy class assigns it (see the header).
 */
export function exportOrderBy({ type, grain }) {
    const order = [];
    if (grain === 'day') order.push({ Type: 2, Field: 'stat_time_day' });
    if (type === 'overall' && grain === 'total') order.push({ Type: 2, Field: 'stat_cost_for_roi2' });
    return order;
}

/**
 * The statQuery body of one export, exactly as the 新建任务 dialog builds it (see the header for the citations), and the page's own check: an OrderBy field that is
 * not among the Metrics / Dimensions / advertiser_id makes the page's builder throw before it sends — so this throws (a usage error) too.
 */
export function exportBody({ aavid, dataSetKey, metrics, type, goal, grain, window }) {
    const cfg = EXPORT_TYPES[type];
    if (typeof aavid !== 'string' || aavid === '') throw new TypeError('exportBody: the account is required');
    if (typeof dataSetKey !== 'string' || dataSetKey === '') throw new TypeError('exportBody: the dataset key is required');
    if (!Array.isArray(metrics) || metrics.length === 0) throw new TypeError('exportBody: at least one metric');
    const dimensions = [
        ...cfg.dimensions,
        ...(grain === 'day' ? ['stat_time_day'] : []),
        ...(type === 'overall' && goal === 'live' ? ['anchor_show_id', 'marketing_goal'] : []),
        ...(type === 'overall' && goal === 'product' ? ['marketing_goal', 'ad_id'] : []),
    ];
    const conditions = [
        { Field: 'advertiser_id', Values: aavid, Operator: 7 },
        ...(type === 'overall' ? [
            { Field: 'marketing_goal', Values: [String(EXPORT_GOALS[goal].code)], Operator: 7 },
            { Field: 'adlab_mode', Values: ['1'], Operator: 7 },
            { Field: 'pricing_category', Values: ['2'], Operator: 7 },
        ] : []),
        ...cfg.conditions.map((c) => ({ ...c, Values: [...c.Values] })),
    ];
    const orderBy = exportOrderBy({ type, grain });
    const known = new Set([...metrics, ...dimensions, 'advertiser_id']);
    for (const o of orderBy) {
        if (!known.has(o.Field)) {
            throw new DyError('EXPORT_NOT_BUILDABLE', `the page's own builder would refuse this export: ${o.Field} is not among the metrics or dimensions of ${cfg.label}`,
                { exitCode: EXIT.USAGE, hint: 'The module configuration did not list the metric the page sorts by; a local refusal, nothing was sent.' });
        }
    }
    return {
        DataSetKey: dataSetKey,
        Metrics: [...metrics],
        Dimensions: dimensions,
        refer: `ecp,${EXPORT_FRAME_ID},${cfg.moduleId},${dataSetKey}`,
        StartTime: window.startTime,
        EndTime: window.endTime,
        Filters: { ConditionRelationshipType: 1, Conditions: conditions },
        IsDownload: true,
        // the page's key order: download_type, is_fill_time, download_tags, is_fill_dimension (index~100.a8a2bbe6.js @58812-58900)
        Extra: { download_type: EXPORT_EXTRA.download_type, is_fill_time: EXPORT_EXTRA.is_fill_time, download_tags: JSON.stringify([TASK_CENTER_TAG]), is_fill_dimension: EXPORT_EXTRA.is_fill_dimension },
        ...(orderBy.length ? { OrderBy: orderBy } : {}),
        aavid,
    };
}

/** The plain data of the export request: POST statQuery?reqFrom=toolsDownloadTask, the account in the query and as the body's last key. */
export function exportParts(account, choices, config, window) {
    const body = exportBody({ aavid: account.aavid, dataSetKey: config.dataSetKey, metrics: config.metrics, ...choices, window });
    const { aavid, ...rest } = body;
    return postParts(account, DOWNLOAD_PATHS.statQuery, rest, { reqFrom: 'toolsDownloadTask' });
}

// ---------------------------------------------------------------------------------------------------------------------
// shared help text

export const LIST_RANGE_HELP = `  --start <date>       first day of the window, YYYY-MM-DD (default: 6 days before --end; the page's picker reaches today − ${LIST_WINDOW_DAYS})
  --end <date>         last day (default: today, Beijing time)
`;

/**
 * What the three download-task writes (report-export-submit, report-download-regenerate, report-download-delete) say about the login's ROLE. The 下载任务 page (tools index~18.3512cbb6.js
 * @11282 `en = pageRole === Basic`, Basic = 515 = 优化师 in the page's own enum) shows an 优化师 login the words "优化师角色暂不支持下载能力" (the 优化师 role does not support the download ability for now),
 * disables its date picker and both filters, and renders no 新建下载任务 button (@15136); the list's own query returns an empty result WITHOUT asking the platform for that role
 * (index~100.a8a2bbe6.js @54018: `if (f.value) { … return }` before the `gK` list request), and the row buttons 重新生成 / 删除 belong to that list. This tool does not read the login's role
 * and sends the request anyway: what the platform answers to a role the page shuts out has never been seen. It is said here, not gated (the repo adds no rule of its own).
 */
export const ROLE_NOTE = 'the 下载任务 page builds no 新建下载任务 button, no list and no row buttons (重新生成 / 删除) for an 优化师 login (pageRole 515 — "优化师角色暂不支持下载能力", tools index~18 @11282-15136); '
    + 'this tool does not check the login\'s role and sends the request the page would never build for such a login — what the platform answers to it has never been seen';
export const ROLE_HELP = `Role: ${ROLE_NOTE}. The page's role rule is not applied here; "roleLimit" in the result says so.
`;

/** The outcome vocabulary of the download-task write commands. */
export const OUTCOMES_HELP = `
Over the page transport (the only one a write may use: --transport http is refused with a usage error, HTTP writes have never been verified) the write is
sent from inside the logged-in tab with the page's own XHR, so the page's security SDK adds its signature parameters; the request also carries the request
layer's signature headers (qc-date, qc-key, qc-auth, computed as the page computes them). A preview (no --execute) reads and prints the request; it never sends
the write. The write is sent once and never retried; afterwards the task list is read again and the target gets its own outcome: VERIFIED_SUCCESS (acknowledged
and read back as requested), FAILED (refused, or nothing was sent), STATE_CONFLICT (a check before sending refused it; nothing was sent), OBSERVED_DESIRED_STATE
(the answer was not clean but a later read shows the requested state), ACCEPTED_UNVERIFIED (accepted, the read-back does not show it), INDETERMINATE (sent,
outcome unknown: read the list before acting again) and NO_CHANGE_NEEDED. The printed request hides identifiers (the account, and a run of six or more digits
in a text that is not the target's id); the request that is sent carries the values as given.
`;
