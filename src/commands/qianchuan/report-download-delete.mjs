// `qianchuan report-download-delete` (WRITE: a preview unless --execute): DELETE one export task from the account's 下载任务 list — the row's 删除 button of the task
// center's 下载任务 page (QC-15). It removes the task record (and with it the way to that file); it is not a pause and not a regeneration, and it CANNOT BE UNDONE from here.
//
// AVAILABILITY (four levels, kept apart): (1) registered and previewable — options, help and the preview work; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes
// the page's code reads; (3) real execution authorized — per batch only, never standing: the operator approved the second acceptance batch (acceptance run 2, tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run made
// itself, all removed by it), and any other real run needs a new written agreement (the task; it cannot be undone); (4) really executed and read back — YES, once, in that batch (invocation 11 of the batch's eleven, in start order; identity MATCH): the export
// task that batch had made (`--id <the task> --from <its file name>`), ONE write — VERIFIED_SUCCESS after ONE read (no lag was seen for this list); the batch's final comparison found no report task left.
// EVIDENCE: the request is built from the page's own front-end code (below). The real run recorded, through the command's own record, the request that was sent (grade A, masked): GET download/update with the query keys
// `downloadId` and `operateType` (+ `aavid`, `gfversion`). The answer's shape was not recorded (it was accepted as the acknowledgement, and the read-back showed the task gone); what the platform answers for a task it
// deleted or never had is still NOT SEEN.
//
// THE REQUEST (report-download-common.mjs has the citations): GET /ad/api/tool/v1/task/download/update?downloadId=<id>&operateType=3&aavid&gfversion, signed as the tools
// app signs every request. The page's own wording: "删除成功" once the answer's `data` is truthy, then it re-reads its list. One task per run (the page deletes a row at a time).
//
// STATE and READ-BACK: the task list (report-common.mjs readDownloadPage / findDownloadRow). Before the write the task is looked for in the window (today − 29 … today, or
// --start / --end): not found there (or the window could not be read to its end) means nothing is sent. After the write the list is read again for the day the task was created:
// the task is deleted ('deleted') only when that whole day was read and the id is not in it; while it still is, the read-back says 'not deleted (<status>)'; a day that could
// not be read to its end is unknown, never "deleted". What the platform answers for a task it deleted or never had is NOT SEEN (a business error passes through with its words).
// PATIENCE (read-back.mjs): while the task is still listed ('not deleted (<status>)' — the state from before the write) that read is made again after 2.5 s, 4 s and 6 s. READS ONLY: the
// delete is never sent again and nothing else is sent; a delete the platform REFUSED (nothing was applied) is not waited for; a day that could not be read to its end is not waited for
// either (that read could not judge the task: it shows neither "still listed" nor "gone"), and a read-back that shows the task gone ends it at once. Whether THIS list lags behind a delete:
// the one real run needed one read, so no lag was seen (2026-10-01); what was seen to lag is the 素材库 list, at the first real image upload and rename. The patience costs nothing when
// the task is gone at once. A run that read the list more than once says how many reads COMPLETED (`readBack.reads`, also when a later read met a wall, a login problem or a list it could not
// read); a run that completed one prints nothing about it.
// The optional guard --from is the task's expected FILE NAME: a task that no longer has that name is not deleted (STATE_CONFLICT) — a check against a mistyped id, for an
// operation that cannot be undone.
//
// ROLE: the page shows no list and no row buttons to an 优化师 login (pageRole 515); this command does not check the role and says so in its help and in `roleLimit` (report-common.mjs ROLE_NOTE).
// RESTORE: none (restorable false). The platform's retention of a deleted task record is not known and nothing here promises a way back; creating the export again
// (qianchuan report-export-submit) makes a NEW task, it does not bring this one back. What the task read before (its file name) is in currentValue.

import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { PRECHECK_HELP } from '../../identity-guard.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';
import {
    DOWNLOAD_PATHS, OUTCOMES_HELP, buildCall, checkOutOption, downloadRow, readSdkProtection, ROLE_HELP, ROLE_NOTE, SDK_HELP,
} from './report-common.mjs';
import { locateTask, locateWindow, nameText, parseUpdateAnswer, readBackTask, statusText, targetOf, updateParts } from './report-download-common.mjs';

export const OPERATE_DELETE = 3;
/** The value a delete asks for (the write base's word for "removed"). */
export const DELETED_TEXT = 'deleted';

export const options = {
    id: { type: 'string' }, from: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan report-download-delete — DELETE one export task from the 下载任务 list; this cannot be undone (WRITE: a preview unless --execute)

  --id <id>            the task's downloadId (digits) — a row of qianchuan report-downloads. One task per run.
  --from <name>        (optional) the task's file name as you expect it now: a task that no longer has this name is not deleted
                       (a check against a mistyped id, for an operation that cannot be undone)
  --start <date>       first day of the window the task is looked for in, YYYY-MM-DD (default: today − 29, the whole reach of the page's date picker)
  --end <date>         last day of that window (default: today, Beijing time)
  --aavid <id>         advertiser account (default: the aavid in the open 千川 tab's URL)
${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
  --transport <t>      page (the only one a write has) — the request is made inside a logged-in 千川 tab of Chrome-Debug; http is refused for this command
${PRECHECK_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the row button 删除 of the 下载任务 page (任务中心 › 下载任务). It DELETES the task record; it is not a regeneration (qianchuan report-download-regenerate) and
it cannot be undone from here: restorable is false, "restore" is empty and says so; what the task read before (its file name) is in currentValue. One request per run:
GET /ad/api/tool/v1/task/download/update?downloadId=<id>&operateType=3 (signed as the tools app signs its requests). The task is looked for in the list first (not found:
nothing is sent); afterwards the list is read again for the day the task was created and the task is deleted only when that whole day was read without it. While the task is still
listed, that read is repeated after 2.5 s, 4 s and 6 s — reads only: the delete request is never repeated, and a delete the platform refused is not waited for; a run that read the list more
than once says how many reads it completed in readBack.reads (also when a later read met a wall, a login problem or a list it could not read).
Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform. Really run once, on 2026-10-01 in the second acceptance batch: the export task that batch had made was
deleted — VERIFIED_SUCCESS after one read (no lag was seen for this list). That approval covered that batch only: there is no standing authorization, and a new real run needs a new written agreement.
Evidence: the request is built from the page's own front-end code (grade B); the request the command sent was recorded by the command (grade A, masked: the path and the query keys downloadId and operateType); the answer's
shape was not recorded.
${ROLE_HELP}${SDK_HELP}${OUTCOMES_HELP}`;

/** How a read-back text begins when the task is still in its list (see deletionText). */
const STILL_LISTED = 'not deleted (';

/** What a read-back shows about the task, as the value the write asked for: 'deleted', or 'not deleted (<status>)', or an unknown in brackets. */
export function deletionText(back) {
    if (back.row !== null) return `${STILL_LISTED}${statusText(back.row)})`;
    if (back.found.complete) return DELETED_TEXT;
    return `(unknown: the task list of ${back.day} was not read to its end${back.found.duplicated ? ' — a task came twice' : ''}, so its absence is not shown)`;
}

/**
 * Whether a read-back (the text deletionText gave) still shows the state from BEFORE the write, for the patient read-back (read-back.mjs): the task is still listed. 'deleted', and an unknown
 * in brackets (a day that was not read to its end, a task that was never located: the read could not judge the task, so there is no "still listed" to wait out), are not it, and neither is
 * a target the read did not judge (`observed` undefined).
 */
export function stillListed(observed) {
    return typeof observed === 'string' && observed.startsWith(STILL_LISTED);
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const target = targetOf(opts);
    const nowMs = (ctx.now ?? Date.now)();
    const window = locateWindow(opts, nowMs);
    checkOutOption(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanWriteContext(t, opts);
        const sdk = await readSdkProtection(t, 'GET', DOWNLOAD_PATHS.update);
        const rowOf = (raw) => downloadRow(raw, '下载任务列表');
        const located = await locateTask(t, account, target.id, window, rowOf);
        const row = located.row;
        const plan = {
            id: target.id, current: located.located ? nameText(row) : '(not found)', desired: DELETED_TEXT, noChange: false,
            ...(located.located ? {} : { located: false, previewDetail: located.why }),
            approvedCurrent: target.from ?? undefined,
            conflictCheck: async () => {
                const again = await locateTask(t, account, target.id, window, rowOf);
                return again.located ? nameText(again.row) : null;
            },
        };
        const request = () => updateParts(account, target.id, OPERATE_DELETE);
        // How many read-backs were READ (completed), counted as each one completes: a later read that meets a wall, a login problem or a list it cannot read ends the run, and the ones
        // before it were read all the same (the count is not handed back by the read-back, which does not return then).
        let reads = 0;
        const readOnce = async () => {
            if (row === null) return new Map([[target.id, '(unknown: the task was never located, so there is nothing to read back)']]);
            const back = await readBackTask(t, account, target.id, row.createTime, rowOf);
            reads += 1;
            return new Map([[target.id, deletionText(back)]]);
        };
        // A delete the platform REFUSED applied nothing: the read-back does not wait for a task that is meant to still be there.
        const watched = watchRefusal(() => sendWrite(t, site, buildCall(request())));
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'downloadId', endpointName: 'task/download/update',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: watched.send,
            parse: parseUpdateAnswer,
            // While the task is still listed, the list of its day is read again after a wait (2.5 s, 4 s, 6 s). Reads only: the delete is never sent again. The last read that completed is the answer.
            verify: patientVerify(readOnce, (_plan, observed) => stillListed(observed), { pause: ctx.sleep, refused: () => watched.flag.refused }),
            restorable: false, maxTargets: 1,
        });
        return finishWrite({
            site, command: 'report-download-delete', execute: opts.execute, run: outcome, ctx,
            extra: {
                sdk, roleLimit: ROLE_NOTE,
                to: DELETED_TEXT, operateType: OPERATE_DELETE, restorable: false,
                window: { start: window.start, end: window.end },
                // only a read-back that was read more than once says so, and it says how many reads COMPLETED (also when a later one failed): a run that completed one read prints what it always printed
                ...(reads > 1 ? { readBack: { reads } } : {}),
                task: located.located ? { downloadId: row.downloadId, fileName: row.fileName, status: row.status, createdAt: row.createdAt, tags: row.tags } : null,
                evidence: { grade: 'B', request: 'the 下载任务 page\'s row button 删除 (tools index~18 @19398, module 23418 @38300)', seenOnTheWire: false },
                platformEffects: ['The task record is removed from the 下载任务 list; the platform\'s retention of it, and of its file, is not known. A new export (report-export-submit) is a different task.'],
            },
        });
    } finally {
        t.close();
    }
}
