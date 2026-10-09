// `qianchuan report-download-regenerate` (WRITE: a preview unless --execute): ask the platform to generate one export task's file AGAIN — the row's 重新生成 button of the
// task center's 下载任务 page (QC-15). It is what the page offers for a task that finished, was stopped or expired; the platform starts generating and the task reads 生成中.
//
// AVAILABILITY (four levels, kept apart): (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers
// only in shapes the page's code reads; (3) real execution is NOT authorized by this code, (4) it has NEVER been really executed. EVIDENCE GRADE B: the request is built from
// the page's own front-end code; it has not been seen on the wire and no answer of it was captured.
//
// THE REQUEST (report-download-common.mjs has the citations): GET /ad/api/tool/v1/task/download/update?downloadId=<id>&operateType=1&aavid&gfversion, signed as the tools app
// signs every request. The page's wording: "重新生成成功" once the answer's `data` is truthy, then it re-reads its list. The button is disabled for a task that has no
// downloadId or is 生成中 (index~18.3512cbb6.js @18213 `c`): this tool blocks a task that reads 生成中 for the same reason (FAILED, nothing sent). One task per run.
//
// STATE and READ-BACK: the task list. The task reads its status before (Generating 生成中 / Finished 生成完成 / Stoped 已终止 / Expired 已过期; a code outside the page's table is
// kept as a code) and, after the write, the list is read again for the day the task was created: the task is VERIFIED only when it reads Generating then. A task that reads
// Finished again may have been regenerated before the read or may not have been touched — the two cannot be told apart from the list, so that outcome is ACCEPTED_UNVERIFIED with
// the platform's acknowledgement and no more. The guard --from is the status the operator expects the task to be in now (1..4 or its name): a task in another state is not sent.
//
// ROLE: the page shows no list and no row buttons to an 优化师 login (pageRole 515); this command does not check the role and says so in its help and in `roleLimit` (report-common.mjs ROLE_NOTE).
// RESTORE: none (restorable false): a regeneration cannot be taken back; the task's earlier file, if it had one, is not promised to be kept.

import { usageError } from '../../errors.mjs';
import { PRECHECK_HELP } from '../../identity-guard.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import {
    DOWNLOAD_PATHS, LIST_STATUS, LIST_STATUS_LABELS, OPERATE_TYPES, OUTCOMES_HELP, buildCall, checkOutOption, downloadRow, readSdkProtection, ROLE_HELP, ROLE_NOTE, SDK_HELP,
} from './report-common.mjs';
import { locateTask, locateWindow, parseUpdateAnswer, readBackTask, statusText, targetOf, updateParts } from './report-download-common.mjs';

export const GENERATING = 1;
/** What a task that is being generated reads as (the value the write asks for). */
export const GENERATING_TEXT = `${LIST_STATUS[GENERATING]} (${LIST_STATUS_LABELS[GENERATING]})`;

export const options = {
    id: { type: 'string' }, from: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan report-download-regenerate — generate one export task's file again (WRITE: a preview unless --execute)

  --id <id>            the task's downloadId (digits) — a row of qianchuan report-downloads. One task per run.
  --from <status>      (optional) the state you expect the task to be in now: 1 or Generating, 2 or Finished, 3 or Stoped, 4 or Expired. A task in another state is not sent.
  --start <date>       first day of the window the task is looked for in, YYYY-MM-DD (default: today − 29, the whole reach of the page's date picker)
  --end <date>         last day of that window (default: today, Beijing time)
  --aavid <id>         advertiser account (default: the aavid in the open 千川 tab's URL)
${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
  --transport <t>      page (the only one a write has) — the request is made inside a logged-in 千川 tab of Chrome-Debug; http is refused for this command
${PRECHECK_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the row button 重新生成 of the 下载任务 page (任务中心 › 下载任务). The platform starts generating the task's file again and the task reads 生成中. One request
per run: GET /ad/api/tool/v1/task/download/update?downloadId=<id>&operateType=1 (signed as the tools app signs its requests). The page disables the button while the task is
生成中: such a task is BLOCKED here too (nothing is sent). Read-back: the task list of the day the task was created; the task is verified when it reads Generating (生成中).
A task that reads Finished again is only ACCEPTED_UNVERIFIED — a regeneration that finished before the read cannot be told from one that did nothing. This cannot be
undone: restorable is false. Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform; NOT authorized for real
execution and never really run. Evidence grade B — the page's own front-end code; the request has not been seen on the wire and no answer of it was captured.
${ROLE_HELP}${SDK_HELP}${OUTCOMES_HELP}`;

/** The status the operator expects, as the text a task reads: 1..4 or the page's English name (`Object.hasOwn`: never a prototype key). A usage error otherwise. */
export function expectedStatusText(from) {
    if (from === null) return undefined;
    const code = /^[1-4]$/.test(from) ? Number(from) : Object.entries(LIST_STATUS).find(([, name]) => name === from)?.[0];
    if (code === undefined || !Object.hasOwn(LIST_STATUS, code)) throw usageError(`--from "${String(from).slice(0, 40)}" is not a status`, 'Use 1 (Generating), 2 (Finished), 3 (Stoped) or 4 (Expired), or the name.');
    return `${LIST_STATUS[code]} (${LIST_STATUS_LABELS[code]})`;
}

/** Why a task cannot be regenerated by the page's own button (as a list; empty: it can). */
export function blockReasons(row) {
    return row.status.code === GENERATING
        ? ['the task is 生成中 (Generating): the page disables 重新生成 while a task is being generated (index~18 @18213), so this tool sends no request the page never builds']
        : [];
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const target = targetOf(opts);
    const expected = expectedStatusText(target.from);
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
            id: target.id, current: located.located ? statusText(row) : '(not found)', desired: GENERATING_TEXT, noChange: false,
            ...(located.located ? { blocked: blockReasons(row) } : { located: false, previewDetail: located.why }),
            approvedCurrent: expected,
            conflictCheck: async () => {
                const again = await locateTask(t, account, target.id, window, rowOf);
                return again.located ? statusText(again.row) : null;
            },
        };
        const request = () => updateParts(account, target.id, OPERATE_TYPES.regenerate);
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'downloadId', endpointName: 'task/download/update',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: () => sendWrite(t, site, buildCall(request())),
            parse: parseUpdateAnswer,
            verify: async () => {
                if (row === null) return new Map([[target.id, '(unknown: the task was never located, so there is nothing to read back)']]);
                const back = await readBackTask(t, account, target.id, row.createTime, rowOf);
                if (back.row !== null) return new Map([[target.id, statusText(back.row)]]);
                return new Map([[target.id, back.found.complete
                    ? `(absent: the task is no longer in the list of ${back.day})`
                    : `(unknown: the task list of ${back.day} was not read to its end)`]]);
            },
            restorable: false, maxTargets: 1,
        });
        return finishWrite({
            site, command: 'report-download-regenerate', execute: opts.execute, run: outcome, ctx,
            extra: {
                sdk, roleLimit: ROLE_NOTE,
                to: GENERATING_TEXT, operateType: OPERATE_TYPES.regenerate, restorable: false,
                window: { start: window.start, end: window.end },
                task: located.located ? { downloadId: row.downloadId, fileName: row.fileName, status: row.status, createdAt: row.createdAt, tags: row.tags } : null,
                evidence: { grade: 'B', request: 'the 下载任务 page\'s row button 重新生成 (tools index~18 @18213, module 23418 @38300)', seenOnTheWire: false },
                regenerationNote: 'a task that reads Finished after the write may have been regenerated already or not touched: the list cannot tell; read it again with qianchuan report-downloads',
            },
        });
    } finally {
        t.close();
    }
}
