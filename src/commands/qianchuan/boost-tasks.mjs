// `qianchuan boost-tasks`: the 起量任务 of ONE 全域推广 plan — when each ran, how much extra budget it had — as the plan table's own 「一键起量」 data panel lists them (QC-16). Read only: a POST that asks
// and changes nothing.
//
// EVIDENCE GRADE B — from the plan table app's own front-end code (bundle store qianchuan, `qc/uni-pmc/static/js/`, read 2026-09-30); NO REQUEST OF THIS COMMAND HAS BEEN CAPTURED and no answer has been
// seen (no account of the operator has ever had a boost task). The request is the page's: POST /ad/api/data/agw/uni/prom/get-ad-lab-interfere-list (index~142.36946386.js wrapper `ex`, exported
// `e5q`), the account in the query only, JSON
//   { AdID: "<plan id>", InterfereType: 1, OrderBy: { Field: "start_time", Type: 2 }, PageParams: { Page, PageSize }, StartTimeRange?: { StartTime: "<day> 00:00:00", EndTime: "<day> 23:59:59" } }
// as the data panel asks it (index~30.997c778d.js @69519 and index~31.06859b53.js @10520): first the NEWEST task alone (PageSize 1, no range), whose start day it then lists in full (PageSize 100, the
// day's range, page after page until Pagination.TotalPage). InterfereType 1 is the page's InterfereType.Riase (the typings' own spelling; 2 is Slow). The answer as the panel reads it:
//   data.InterfereInfos[{ StartTime, EndTime, Budget, RaiseTarget }]  and  data.Pagination.TotalPage;
// StartTime / EndTime are shown through dayjs and carried as text (their format — "YYYY-MM-DD HH:mm:ss" is what the panel's own range strings use — was never seen and is returned as sent),
// Budget is divided by 1e5 for yuan (`(e.Budget/1e5).toFixed(2)`), RaiseTarget is the page's RaiseTarget code (LiveRoomBuy 1, LiveRoomHeat 2, UnKnow 0; a 推商品 plan's tasks are not known to carry one).
//
// WHAT IS CHECKED: `data` an object with a `Pagination` object whose TotalPage is a whole number; an entry an object with StartTime and EndTime as text and a Budget as digits or a whole number;
// a RaiseTarget, when present, a whole number. `InterfereInfos` may be absent only when the platform reports no page (TotalPage 0 or absent; the panel reads it so) — otherwise it is SCHEMA_MISMATCH,
// never an empty list. A row listed twice (same start, end and budget) ends the listing as not complete and is counted. Units: budget 1/100000 yuan (returned as digits and as yuan text).
// Not seen: a non-empty answer, a second page, the answer for a plan that never had a task. The HTTP form has not been sampled.
//
// A 推直播间 PLAN (read 2026-11-25 in uni-pmc AS SERVED 2026-11-25; citations of that build): its 一键调速 data view sends this very request — the task filter of the live raise report
// (index~31.e7b95d8e.js module 755424 @19424: `{ AdID, InterfereType: Riase 1, OrderBy, PageParams: { Page, PageSize: 1 | 100 }, StartTimeRange }`) — and reads, beyond the fields above, each entry's
// `ChildAdID` (@20191, handed on as `String(childAdId)` when it is truthy, index~161.6390d57d.js @30345) and shows the RaiseTarget with its own words: 1 购买 / 2 人气 (module 528826 `mu`
// @30872, which also shows 0 as 购买) — the older stop dialog shows 1 直播间购买 / 2 直播间人气 (index~31 @13958, 0 as nothing). So a row carries `childAdId` (text) when the entry has one, and a
// result whose rows carry the code 1 or 2 has `raiseTargetLabels`, the page's words for them (only 1 and 2: the two maps disagree on 0). Both are unverified shapes (`rowShape` says so): no
// live entry was ever seen. The list is asked for RAISE tasks only (InterfereType 1): no code of the page asks for a 一键控量 history (InterfereType 2), and neither does this command.

import { positiveInt } from '../../args.mjs';
import { usageError } from '../../errors.mjs';
import { beijingDate, dateOption, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { PATHS, interfereAnswer, interfereBody, readLatestInterfere, readPost, unitsYuan } from './boost-common.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, mismatch } from './common.mjs';
import { ID_HINT } from './plan-common.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';

/** The front end's RaiseTarget enum (uni-pmc index~158.c8810c57.js @24200, module 656068 `tD`; the same in the build served 2026-11-25, index~162.9832bfc9.js @55714). */
export const RAISE_TARGETS = Object.freeze({ 0: 'UnKnow', 1: 'LiveRoomBuy', 2: 'LiveRoomHeat' });
/** The page's own words for the RaiseTarget codes both of its maps agree on (header: 1 购买 / 2 人气 in the live data view, 直播间购买 / 直播间人气 in the older stop dialog). */
export const RAISE_TARGET_LABELS = Object.freeze({ 1: '购买 (直播间购买)', 2: '人气 (直播间人气)' });
const PAGE_SIZE = 100;

export const options = {
    id: { type: 'string' }, date: { type: 'string' }, 'max-pages': { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan boost-tasks — the 起量任务 of one 全域推广 plan: start, end, extra budget (read only)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-campaigns
  --date <date>        the day to list, YYYY-MM-DD (default: the day of the plan's newest task, as the page's data panel does)
  --max-pages <n>      pages of ${PAGE_SIZE} entries to read for the day (default 3)
  --raw                the entries exactly as the platform sent them (no projection)
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The plan's 一键起量 tasks as the plan table's own data panel lists them: POST ${PATHS.interfereList} { AdID, InterfereType: 1, OrderBy, PageParams, StartTimeRange }. Without --date the newest task is asked for first
(PageSize 1) and its start day is listed in full, page after page until the platform's own page count. Each entry: startTime and endTime (text, as the platform sent them), budgetUnits (1/100000 yuan, digits)
and budgetYuan, raiseTarget (the platform's code) and its front-end name, and childAdId when the platform sends a ChildAdID. An empty result means "the platform lists no 起量任务 for this plan (on that day)". EVIDENCE GRADE B: the request is read from the page's
code; no request of this command has been captured and no answer seen, so a non-empty answer may differ from what is checked here (an answer of another shape is SCHEMA_MISMATCH, never "no tasks"). The HTTP form has
not been sampled.
A 推直播间 plan is asked the same way (its 一键调速 data view sends this request, page code as served 2026-11-25); its entries are read to carry a ChildAdID (shown as childAdId) and a
RaiseTarget 1 / 2, for which the result adds raiseTargetLabels, the page's words: 1 购买 (直播间购买), 2 人气 (直播间人气). Only 一键起量 tasks are listed (InterfereType 1): a 一键控量 task of a
live plan is not in this list (no code of the page asks for one). No live entry was ever seen: these are unverified shapes too.
`;

/** One entry as this command shows it (the platform's words for times; the budget in units and yuan; the target's code and front-end name; the live data view's ChildAdID when the entry has one). */
export function projectEntry(entry) {
    return {
        startTime: entry.startTime, endTime: entry.endTime, budgetUnits: entry.budgetUnits, budgetYuan: unitsYuan(entry.budgetUnits),
        raiseTarget: entry.raiseTarget, raiseTargetName: entry.raiseTarget !== null && Object.hasOwn(RAISE_TARGETS, entry.raiseTarget) ? RAISE_TARGETS[entry.raiseTarget] : null,
        ...(entry.childAdId === undefined ? {} : { childAdId: entry.childAdId }),
    };
}

/** The page's words for the RaiseTarget codes the projected rows carry, for a result (null when no row carries 1 or 2). */
export function raiseTargetLabels(rows) {
    const codes = [...new Set(rows.map((r) => r.raiseTarget).filter((c) => c === 1 || c === 2))].sort();
    return codes.length === 0 ? null : Object.fromEntries(codes.map((c) => [c, RAISE_TARGET_LABELS[c]]));
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The account option first, then the rest; nothing is made before every check has passed.
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the plan whose 起量任务 to list', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const date = dateOption(opts, 'date', null);
    if (date !== null && date > beijingDate(1)) throw usageError('--date is after tomorrow (Beijing time); a boost cannot have run that day');
    const maxPages = positiveInt(opts, 'max-pages', 3);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        let day = date;
        let newest = null;
        if (day === null) {
            const first = await readLatestInterfere(t, account, id);
            if (first.latest === null) {
                return { result: { site: site.id, command: 'boost-tasks', planId: id, day: null, newest: null, total: null, returned: 0, complete: true, pages: 0, rows: [], note: 'the platform lists no 起量任务 for this plan' } };
            }
            newest = projectEntry(first.latest);
            const m = /^(\d{4}-\d{2}-\d{2})/.exec(first.latest.startTime);
            if (m === null) throw mismatch(`计划 ${id} 最近一次起量任务`, `the newest entry's StartTime is not text that begins with a date (${JSON.stringify(first.latest.startTime.slice(0, 30))}); its day cannot be listed`);
            day = m[1];
        }
        const rows = [];
        const rawRows = [];
        const seen = new Set();
        let repeated = 0;
        let pages = 0;
        let totalPage = 0;
        let complete = false;
        for (let page = 1; page <= maxPages; page += 1) {
            const what = `计划 ${id} 的起量任务 ${day} page ${page}`;
            const json = await readJson(t, site, readPost(account, PATHS.interfereList, interfereBody(id, { page, pageSize: PAGE_SIZE, day })), { what });
            const answer = interfereAnswer(json, what);
            pages += 1;
            totalPage = answer.totalPage;
            answer.entries.forEach((entry, i) => {
                const key = `${entry.startTime}|${entry.endTime}|${entry.budgetUnits}`;
                if (seen.has(key)) repeated += 1;
                else seen.add(key);
                rows.push(projectEntry(entry));
                if (opts.raw) rawRows.push(json.data.InterfereInfos[i]);
            });
            if (answer.entries.length === 0 && totalPage > page) throw mismatch(what, `the platform reports ${totalPage} pages but page ${page} has no entries`);
            if (page >= totalPage) { complete = repeated === 0; break; }
        }
        const labels = raiseTargetLabels(newest === null ? rows : [newest, ...rows]);
        return {
            result: {
                site: site.id, command: 'boost-tasks', planId: id, day, ...(newest === null ? {} : { newest }),
                total: null, totalPages: totalPage, returned: rows.length, complete, pages, ...(repeated > 0 ? { repeatedRows: repeated } : {}),
                rows: opts.raw ? rawRows : rows,
                ...(rows.length > 0 ? { rowShape: 'unverified' } : {}),
                ...(labels === null ? {} : { raiseTargetLabels: labels }),
            },
        };
    } finally {
        t.close();
    }
}
