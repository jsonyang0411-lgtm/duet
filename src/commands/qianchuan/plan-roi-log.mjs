// `qianchuan plan-roi-log`: the ROI-goal change log of ONE 全域推广 plan — when its 支付ROI目标 was changed, from which ROI type and goal — as the plan
// table's ROI editor reads it before it saves a new goal (QC-08; useful next to `plan-roi`). Read only.
//
// EVIDENCE GRADE B — the plan table app's own front-end code (bundle store qianchuan, `qc/uni-pmc/static/js/`, read 2026-10-08). NO REQUEST OF THIS
// COMMAND HAS BEEN CAPTURED and no answer has been seen.
//
// THE REQUEST, as the page sends it: GET /ad/api/pmc/v1/get_uni_prom_roi_opt_log?AggAID=<plan id>&aavid&gfversion — the URL table of the plan table
// (index~162.7d74bb51.js @69270, `getROILog`), its wrapper `R` (@76544: the answer's `data` when status_code is 0, else it throws "修改ROI目标失败"; exported
// as `ct` of module 952289 and `ctV` of module 819440), called by the ROI editor with `{ AggAID: <the plan row's id> }` (index~26.0ea00338.js @55188).
// The request layer puts the account in the query (plan-common.mjs). The same path is also POSTed, by two other callers, neither offered here: (1) the 推直播间
// detail page's date picker (`getUniPromPurePayRoiOptLog` @67180, wrapper `ei` @82030, exported `Wm` / `WmO`) sends { AggAID, SearchTimeRange: { StartTime, EndTime },
// SearchOptType: 1 } to mark the days whose ROI TYPE changed — what SearchOptType means is not shown by the code; (2) the edit forms' ROI check of the creation and
// tools apps (`Roi2GoalMomentRollbackForUniPromProduct` / `…ForUniPromLive`: tools index~99.a03c0d69.js @5421 and @11032, module 95718 `lt`; the same code in
// uni-creation index~103 and uni-pmc index~155) sends { AggAID } and, before a new goal is saved, reads the LAST entry's beforeType, beforeEcpRoi2Goal and
// modifyTs (`1e3*parseInt(modifyTs)`: seconds) to warn of a change straight back ("本次修改的目标与历史设置相同，确定修改吗？") — a second reading of the same
// fields, which this command's contract follows. This command sends the plan table's GET.
//
// THE ANSWER, as the page reads it: data.optLogs — a list of log entries in which the editor takes the LAST entry as the newest change; per entry it reads
//   modifyTs            the time of the change, Unix seconds (the editor does `parseInt(modifyTs, 10)` and dayjs.unix of it; the date picker multiplies by 1000)
//   beforeType          the ROI type before the change — the front end's ROI2Type: 0 Unknown, 1 LivePayROI, 2 PurePayROI, 3 OverallROI, 4 OverallMarketing
//   afterType           the ROI type after it (the date picker marks the days where beforeType !== afterType)
//   beforeEcpRoi2Goal   the goal before the change (the editor compares `Number(beforeEcpRoi2Goal)` with the goal being typed, to warn of a change straight back)
// The editor reads a missing optLogs as an empty list (`e.optLogs || []`); so does this command (and says so: listKey "absent"). Nothing else of an entry is
// read by the page: other keys an entry carries are named in `otherFields` and kept by --raw, never interpreted (the goal AFTER a change is one of them, if
// the platform sends it; no code reads one).
// CHECKED: data an object; optLogs a list (or absent / null, as above); each entry an object whose modifyTs is a Unix time in seconds (digits, or a whole
// number) between 2001 and 2100; beforeType / afterType whole numbers when present; beforeEcpRoi2Goal a number (or a number as text) when present. Anything
// else is SCHEMA_MISMATCH — never "no change". Times are shown in Beijing time.
//
// Not seen: any answer; whether the list is complete or windowed (the page asks no range in the GET form); the order (the editor's use says oldest first,
// newest last). The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { beijingTime, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountGet, checkAccountOption, enumName, mismatch, qianchuanContext } from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';
import { ID_HINT } from './plan-common.mjs';

export const PATH = '/ad/api/pmc/v1/get_uni_prom_roi_opt_log';
/** The front end's ROI2Type (tools index~72.2fe9f3a1.js @118824, the same table in uni-pmc's typings). */
export const ROI2_TYPES = Object.freeze({ 0: 'Unknown', 1: 'LivePayROI', 2: 'PurePayROI', 3: 'OverallROI', 4: 'OverallMarketing' });
/** The fields of an entry the page reads; every other key is named, never interpreted. */
export const READ_FIELDS = Object.freeze(['modifyTs', 'beforeType', 'afterType', 'beforeEcpRoi2Goal']);
const SECONDS_MIN = 978307200; // 2001-01-01 UTC
const SECONDS_MAX = 4102444800; // 2100-01-01 UTC

export const options = {
    id: { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-roi-log — the ROI-goal change log of one 全域推广 plan, as the plan table's ROI editor reads it (read only)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-campaigns
  --raw                the entries exactly as the platform sent them (instead of the projection)
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request of the ROI editor: GET ${PATH}?AggAID=<plan id>. Each entry: modifiedAt (Beijing time; modifyTs is the platform's Unix seconds),
beforeType / afterType (the front end's ROI2Type: 1 LivePayROI, 2 PurePayROI, 3 OverallROI, 4 OverallMarketing) and beforeRoi2Goal — the fields the
page reads; any other key is listed in otherFields (and kept by --raw), never interpreted. The editor takes the last entry as the newest change. A
missing list is read as "no log", as the page reads it (listKey "absent"). EVIDENCE GRADE B: read from the page's code; no request of this command
has been captured and no answer seen, so a real answer may differ (an answer of another shape is SCHEMA_MISMATCH, never "no change"). The POST form of
the same path is not offered (the edit forms' ROI check POSTs { AggAID } and reads the same fields; the 推直播间 detail page adds a date range and a
SearchOptType whose meaning is unknown). The HTTP form has not been sampled.
`;

const textOrNumber = (v) => (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));

/** The Unix seconds of an entry's modifyTs, as text: digits or a whole number between 2001 and 2100; anything else is SCHEMA_MISMATCH. */
function secondsOf(v, what, i) {
    const text = typeof v === 'string' && /^\d{1,12}$/.test(v) ? v.replace(/^0+(?=\d)/, '') : Number.isSafeInteger(v) && v >= 0 ? String(v) : null;
    if (text === null || Number(text) < SECONDS_MIN || Number(text) > SECONDS_MAX) {
        throw mismatch(what, `entry ${i}: "modifyTs" is ${typeof v === 'string' ? JSON.stringify(v.slice(0, 20)) : kindOf(v)}, not a Unix time in seconds (2001–2100)`);
    }
    return text;
}

/** One entry as this command shows it. */
export function entryOf(entry, what, i) {
    if (!isObject(entry)) throw mismatch(what, `entry ${i} of "optLogs" is ${kindOf(entry)}, not an object`);
    const modifyTs = secondsOf(entry.modifyTs, what, i);
    for (const f of ['beforeType', 'afterType']) {
        const v = entry[f];
        if (v !== undefined && v !== null && !Number.isSafeInteger(v)) throw mismatch(what, `entry ${i}: "${f}" is ${kindOf(v)}, not a whole number`);
    }
    const goal = entry.beforeEcpRoi2Goal;
    if (goal !== undefined && goal !== null && !textOrNumber(goal)) throw mismatch(what, `entry ${i}: "beforeEcpRoi2Goal" is ${kindOf(goal)}, not a number`);
    const beforeType = entry.beforeType ?? null;
    const afterType = entry.afterType ?? null;
    return {
        modifiedAt: beijingTime(modifyTs), modifyTs,
        beforeType, beforeTypeName: enumName(ROI2_TYPES, beforeType),
        afterType, afterTypeName: enumName(ROI2_TYPES, afterType),
        typeChanged: beforeType === null || afterType === null ? null : beforeType !== afterType,
        beforeRoi2Goal: goal === undefined || goal === null ? null : Number(goal),
        otherFields: Object.keys(entry).filter((k) => !READ_FIELDS.includes(k)),
    };
}

/** The log of one answer, checked against the contract above: { listKey, entries (projected), raw (as sent) }. */
export function logOf(json, what) {
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    const list = data.optLogs;
    if (list === undefined || list === null) return { listKey: 'absent', entries: [], raw: [] };
    if (!Array.isArray(list)) throw mismatch(what, `"optLogs" is ${kindOf(list)}, not a list`);
    return { listKey: 'present', entries: list.map((e, i) => entryOf(e, what, i)), raw: list };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the plan whose ROI-goal change log to read', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = `计划 ${id} 的ROI修改记录 get_uni_prom_roi_opt_log`;
        const log = logOf(await readJson(t, site, accountGet(site, account, PATH, { AggAID: id }), { what }), what);
        const newest = log.entries.length > 0 ? log.entries[log.entries.length - 1] : null;
        return {
            result: {
                site: site.id, command: 'plan-roi-log', planId: id, listKey: log.listKey, returned: log.entries.length,
                ...(log.listKey === 'absent' ? { note: 'the answer carried no optLogs list; the page reads that as no log' } : {}),
                newest: newest === null ? null : { modifiedAt: newest.modifiedAt, beforeTypeName: newest.beforeTypeName, afterTypeName: newest.afterTypeName, beforeRoi2Goal: newest.beforeRoi2Goal },
                rows: opts.raw ? log.raw : log.entries,
                ...(log.entries.length > 0 ? { rowShape: 'unverified (no answer of this request has been seen)' } : {}),
                evidence: { grade: 'B', request: 'the plan table\'s ROI editor (uni-pmc index~26 @55188 → index~162 @76544)', seenOnTheWire: false },
            },
        };
    } finally {
        t.close();
    }
}
