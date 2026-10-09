// `qianchuan report-export-submit` (WRITE: a preview unless --execute): CREATE one long-time export task — the 新建任务 of the task center's 下载任务 page (QC-15). The platform
// starts generating a file of the account's 全域投放 / 标准投放 data over the chosen range; the task then shows in the 下载任务 list (qianchuan report-downloads), from where
// qianchuan report-download-status polls it. It creates a server-side job and nothing else: no plan, no material and no setting is touched.
//
// AVAILABILITY (four levels, kept apart): (1) registered and previewable — options, help and the preview (which READS the module configuration and the newest tasks) work;
// (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the page's code reads or a capture shows; (3) real execution authorized — per batch only, never standing: the
// operator approved the second acceptance batch (acceptance run 2, tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run made itself, all removed by it), and any other real run needs a new written agreement (the type,
// the grain, the range; the export is a job the platform runs, and the only way back is deleting the task record); (4) really executed and read back — YES, once, in that batch (invocation 11 of the batch's eleven, in start order; identity MATCH): one small
// export, 全域投放 · 分天 · 推直播间 over a two-day range ending 9 days back (`--type overall --grain day --goal live`), VERIFIED_SUCCESS after ONE read (no lag was seen for this list; 5 requests in all, one of them the
// write) — exactly one new task of the scene appeared, and its file name has the form 「近两年数据下载-全域推广-<start>-<end>-<task id>.xlsx」; the batch then read the task's status (report-download-status) and deleted it
// (report-download-delete, VERIFIED_SUCCESS).
// EVIDENCE: the request is built from the page's own front-end code (grade B; report-common.mjs header: every fragment is cited), and the page's own submit request was never captured, so the comparison field by field with an
// intercepted submit stays outstanding. What the real run recorded — the command's own record of the request sent, masked — is grade A: POST statQuery (query `reqFrom`; body keys `DataSetKey`, `Metrics`, `Dimensions`,
// `refer`, `StartTime`, `EndTime`, `Filters`, `IsDownload`, `Extra`, `OrderBy`); the platform accepted it and made the task. What the answer carries was not recorded (the task's id is read from the list, never from the answer):
// grade C. Still unseen: the answer's shape, a refusal, the other types, grains and goals (standard, 汇总, 推商品), a range longer than two days.
//
// WHAT THE USER CHOOSES: --type overall (全域投放) | standard (标准投放); --grain day (分天) | total (汇总); --goal live (推直播间) | product (推商品), for overall only;
// --start / --end (the page's own picker rules: end at most yesterday, start not before today's month and day two years ago, at most 180 days from start to end).
// WHAT THE TOOL DERIVES: the dataset key and the metric names — from the module configuration of the chosen type (one POST read, exactly the read the dialog makes), never typed.
// THE REQUEST: POST /ad/api/data/v1/common/statQuery?reqFrom=toolsDownloadTask&aavid&gfversion, body { DataSetKey, Metrics, Dimensions, refer, StartTime, EndTime, Filters, IsDownload: true,
// Extra { download_type: "2", is_fill_time: "false", download_tags: "[\"7418840603285848115\"]", is_fill_dimension: "false" }, OrderBy?, aavid }, signed as the tools app signs every
// request (qc-date, qc-key, qc-auth). The preview prints the whole body (the account and the ids in it are hidden).
//
// STATE and READ-BACK: the task list, the NEWEST ten tasks of the file scene the dialog tags its exports with (report-common.mjs TASK_CENTER_TAG), over yesterday and today. Before the
// write they are noted (their ids); after it the same read is made again: EXACTLY ONE new task, carrying that scene, is the created task ('created'); none is 'absent' (the platform did
// nothing, or the list that was read does not show the task: ACCEPTED_UNVERIFIED); more than one is ambiguous (another export was made meanwhile: it cannot be attributed, ACCEPTED_UNVERIFIED with the count).
// PATIENCE (read-back.mjs): while the read-back shows NO new task ('absent' — the state from before the write) the same read is made again after 2.5 s, 4 s and 6 s. READS ONLY: the export
// is never sent again and nothing else is sent; an export the platform REFUSED (nothing was applied) is not waited for; a read-back that shows the task, or anything else than 'absent' (several
// new tasks), ends it at once. Whether THIS list lags behind a write: the one real run needed one read, so no lag was seen (2026-10-01); what was seen to lag is the 素材库 list, at
// the first real image upload and rename. The patience costs nothing when the task is there at once. A run that read the list more than once says how many reads COMPLETED (`readBack.reads`,
// also when a later read met a wall, a login problem or a list it could not read); a run that completed one prints nothing about it.
// The created task's id is read from the LIST, never from the answer (what the answer carries is unknown). What the export contains is not compared: the list holds a file name and
// a state, not the request's parameters. "The only new task of the scene" is an attribution by elimination, not proof: an export someone else makes at the same moment reads the same, so the
// result words it as PRESUMED (`createdBasis`) and the undo hint asks for the file-name guard of report-download-delete and a look at the name and time before it is used. One kind of wrong
// candidate IS excluded: a task the platform dates BEFORE the write was sent (minus an allowance for the two clocks) cannot be the one the write made — an older task pulled into the newest ten
// because the operator deleted a newer one meanwhile, or an export made between the two reads. It is left out of the comparison and counted (`baseline.ignoredOlder`), so it is never
// reported as created and the undo never points at it.
//
// ROLE: the page builds no 新建下载任务 button for an 优化师 login (pageRole 515); this command does not check the role and says so in its help and in `roleLimit` (report-common.mjs ROLE_NOTE).
// RESTORE: none — a create is not undone by writing the other way (restorable false). The way back is deleting the task record: qianchuan report-download-delete --id <the new
// task's downloadId> (a separate command; its own result says what it did). The result names that command only when THIS run created a task.

import { OUTCOME } from '../../outcome.mjs';
import { PRECHECK_HELP } from '../../identity-guard.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';
import {
    DOWNLOAD_PATHS, EXPORT_TYPES, EXPORT_GOALS, EXPORT_GRAINS, OUTCOMES_HELP, ROLE_HELP, ROLE_NOTE, TASK_CENTER_TAG, buildCall, checkOutOption, downloadRow, exportChoices, exportParts, exportWindow, idText,
    readDownloadPage, readModuleConfig, readSdkProtection, SDK_HELP, shiftDate,
} from './report-common.mjs';

/** How many of the newest tasks the before / after reads compare (the page's own page size): a new task is the newest by its createTime. */
const NEWEST = 10;
/** The allowance for the difference between this machine's clock and the platform's when a task's createTime is compared with the moment the write was sent. */
export const CLOCK_SLACK_MS = 120_000;

export const options = {
    type: { type: 'string' }, goal: { type: 'string' }, grain: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan report-export-submit — create one long-time export task of the account's 全域投放 / 标准投放 data (WRITE: a preview unless --execute)

  --type <t>           overall (全域投放) | standard (标准投放) — required
  --grain <g>          day (分天: one row per plan per day) | total (汇总: one row per plan for the whole range) — required
  --goal <g>           live (推直播间) | product (推商品) — required for --type overall, not allowed for standard (营销目标)
  --start <date>       first day of the range, YYYY-MM-DD — required (the page's rules: at most two years back)
  --end <date>         last day — required (the page's rules: yesterday at the latest; at most 180 days after --start)
  --aavid <id>         advertiser account (default: the aavid in the open 千川 tab's URL)
${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
  --transport <t>      page (the only one a write has) — the request is made inside a logged-in 千川 tab of Chrome-Debug; http is refused for this command
${PRECHECK_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: 新建任务 of the 下载任务 page (任务中心 › 下载任务): the platform generates a file of the chosen range in the background; the task appears in
qianchuan report-downloads (scene 任务中心下载) and qianchuan report-download-status polls it. The dataset and the metric names are derived from the module configuration of the
chosen type (the read the dialog itself makes; qianchuan report-export-config shows them); nothing about them is typed here. One export request per run: POST
/ad/api/data/v1/common/statQuery?reqFrom=toolsDownloadTask with IsDownload true (signed as the tools app signs its requests). A preview reads the configuration and the newest
tasks and prints the request; it sends nothing. Read-back: the newest ${NEWEST} tasks of the scene are read before and after; exactly one new task is the created task. While the read-back
shows no new task yet, it is read again after 2.5 s, 4 s and 6 s — reads only: the export request is never repeated, and an export the platform refused is not waited for; a run that read the list
more than once says how many reads it completed in readBack.reads (also when a later read met a wall, a login problem or a list it could not read). This is a create: it is not undone by writing
the other way (restorable false); qianchuan report-download-delete --id <downloadId> removes the task record. The export is generated by the platform: this command does not download the file.
The created task is found in the list as the ONLY new task of the scene after the write — presumably this run's (an export someone else makes at the same moment cannot be told apart):
created, createdBasis and undo say so.
Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform. Really run once, on 2026-10-01 in the second acceptance batch: one small export (全域投放 · 分天 · 推直播间,
a two-day range ending 9 days back) — VERIFIED_SUCCESS after one read: exactly one new task of the scene appeared (no lag was seen for this list); the batch then read its status and deleted the task. That approval covered
that batch only: there is no standing authorization, and a new real run needs a new written agreement.
Evidence: the request is built from the dialog's own front-end code (grade B), and the page's own submit was never captured; the request the command sent was recorded by the command (grade A, masked: the source header lists
its keys) and the platform accepted it; the answer's shape was not recorded (the id of the created task is read from the list).
${ROLE_HELP}${SDK_HELP}${OUTCOMES_HELP}`;

/** The window the before / after reads look at: yesterday and today (Beijing time), whole days. */
export function scanWindow(nowMs) {
    const today = beijingDate(0, nowMs);
    const yesterday = shiftDate(today, -1);
    return { startTime: `${yesterday} 00:00:00`, endTime: `${today} 23:59:59` };
}

/** The newest tasks of the export scene, checked: { rows: projected rows, ids: Set of downloadId }. One GET. */
export async function readNewestExports(t, account, scan) {
    const { rows } = await readDownloadPage(t, account, { page: 1, pageSize: NEWEST, startTime: scan.startTime, endTime: scan.endTime, order: 'desc', tag: TASK_CENTER_TAG });
    const projected = rows.map((raw) => downloadRow(raw, '下载任务列表'));
    return { rows: projected, ids: new Set(projected.map((r) => idText(r.downloadId, '下载任务列表', 'downloadId'))) };
}

/** How the created task was identified: by elimination, not by proof (see the header). */
const CREATED_BASIS = 'the only new task of the scene read after the write — presumably the task this run made; the list cannot tell it from an export someone else made at the same moment';

/**
 * What the after-read says about the write, as the value the write asked for: 'created' (exactly one new task of the scene), 'absent' (none), or an unknown in brackets (several).
 * With `notBeforeMs` (the moment the write was sent, less the clock allowance) a new task the platform dates EARLIER than that is not a candidate: the write cannot have made it. Such tasks
 * are left out and counted in `ignored` (present only when there are some); without `notBeforeMs` nothing is left out.
 */
export function createdText(before, after, { notBeforeMs = null } = {}) {
    const appeared = after.rows.filter((r) => !before.ids.has(r.downloadId));
    const fresh = notBeforeMs === null ? appeared : appeared.filter((r) => r.createTime * 1000 >= notBeforeMs);
    const ignored = appeared.length - fresh.length;
    const extra = ignored > 0 ? { ignored } : {};
    const ours = fresh.filter((r) => Array.isArray(r.tags) && r.tags.includes(TASK_CENTER_TAG));
    if (fresh.length === 0) return { text: 'absent', created: null, ...extra };
    if (fresh.length === 1 && ours.length === 1) return { text: 'created', created: ours[0], ...extra };
    return { text: `(ambiguous: ${fresh.length} new task(s) appeared, ${ours.length} of the export scene, so the created task cannot be told)`, created: null, ...extra };
}

/**
 * Whether the read-back still shows the state from BEFORE the write, for the patient read-back (read-back.mjs): its value is still what the plan read before the write ('absent' — no new
 * task yet). The created task ('created') and an unknown in brackets (several new tasks: something other than "no new task yet") are not it, and neither is a target the read did not
 * judge (`observed` undefined).
 */
export function stillAbsent(plan, observed) {
    return observed === plan.current;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const choices = exportChoices(opts);
    const nowMs = (ctx.now ?? Date.now)();
    const window = exportWindow(opts, nowMs);
    checkOutOption(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanWriteContext(t, opts);
        const sdk = await readSdkProtection(t, 'POST', DOWNLOAD_PATHS.statQuery);
        const config = await readModuleConfig(t, account, choices.type);
        // Built once, before anything is written: a request the page's own builder would refuse never gets as far as the platform (a local refusal, exit 2).
        const parts = exportParts(account, choices, config, window);
        const scan = scanWindow(nowMs);
        const before = await readNewestExports(t, account, scan);
        const key = `${choices.type}/${choices.goal ?? '-'}/${choices.grain}/${window.start}..${window.end}`;
        const plan = { id: key, current: 'absent', desired: 'created', noChange: false };
        let created = null;
        let ignoredOlder = 0;
        let sentAtMs = null;
        // How many read-backs were READ (completed), counted as each one completes: a later read that meets a wall, a login problem or a list it cannot read ends the run, and the ones
        // before it were read all the same (the count is not handed back by the read-back, which does not return then).
        let reads = 0;
        // An export the platform REFUSED applied nothing: the read-back does not wait for a task that will not come.
        const watched = watchRefusal(() => {
            sentAtMs = (ctx.now ?? Date.now)();
            return sendWrite(t, site, buildCall(parts));
        });
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'id', endpointName: 'statQuery (IsDownload)',
            attempts: () => writeAttempts(t),
            describeRequest: () => parts,
            send: watched.send,
            // While the read-back shows no new task yet, the newest tasks are read again after a wait (2.5 s, 4 s, 6 s). Reads only: the export is never sent again. The last read that
            // completed is the answer, and what it made of the list (the created task, the older ones left out) is what the result reports.
            verify: patientVerify(async () => {
                const after = await readNewestExports(t, account, scan);
                reads += 1;
                const verdict = createdText(before, after, { notBeforeMs: sentAtMs === null ? null : sentAtMs - CLOCK_SLACK_MS });
                created = verdict.created;
                ignoredOlder = verdict.ignored ?? 0;
                return new Map([[key, verdict.text]]);
            }, stillAbsent, { pause: ctx.sleep, refused: () => watched.flag.refused }),
            restorable: false, maxTargets: 1,
        });
        const item = outcome.items[0];
        const madeIt = created !== null && (item.outcome === OUTCOME.VERIFIED_SUCCESS || item.outcome === OUTCOME.OBSERVED_DESIRED_STATE);
        return finishWrite({
            site, command: 'report-export-submit', execute: opts.execute, run: outcome, ctx,
            extra: {
                sdk,
                export: {
                    type: choices.type, label: EXPORT_TYPES[choices.type].label, grain: choices.grain, grainLabel: EXPORT_GRAINS[choices.grain].label,
                    goal: choices.goal, goalLabel: choices.goal === null ? null : EXPORT_GOALS[choices.goal].label,
                    window: { start: window.start, end: window.end }, dataSetKey: config.dataSetKey, metricCount: config.metrics.length, duplicateMetrics: config.duplicateMetrics,
                },
                baseline: {
                    scene: TASK_CENTER_TAG, window: { start: scan.startTime.slice(0, 10), end: scan.endTime.slice(0, 10) }, newestRead: before.rows.length,
                    // new to the newest ten but dated before the write was sent: not counted as candidates (see the header)
                    ...(ignoredOlder > 0 ? { ignoredOlder } : {}),
                },
                roleLimit: ROLE_NOTE,
                // only a read-back that was read more than once says so, and it says how many reads COMPLETED (also when a later one failed): a run that completed one read prints what it always printed
                ...(reads > 1 ? { readBack: { reads } } : {}),
                ...(created === null ? {} : {
                    created: { downloadId: created.downloadId, fileName: created.fileName, status: created.status, createdAt: created.createdAt },
                    createdBasis: CREATED_BASIS,
                }),
                // the file name is NOT pasted into the command line (a name may hold characters a shell reads): the guard is named, its value is in created.fileName
                ...(madeIt ? { undo: `qianchuan report-download-delete --id ${created.downloadId} --from "<created.fileName>" (a separate command; its own result says what it did). `
                    + 'The task is the only new task of the scene read after the write, presumably this run\'s: if someone made an export at the same time the list cannot tell them apart — check created.fileName and createdAt before deleting.' } : {}),
                evidence: { grade: 'B', request: 'the 新建任务 dialog of the 下载任务 page (tools index~100 @57875 createNewTask, index~28 @53900-58900 builder)', seenOnTheWire: false, answer: 'grade C: unknown' },
            },
        });
    } finally {
        t.close();
    }
}
