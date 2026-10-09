// `qianchuan report-export` (WRITE: a preview unless --execute): the whole long-time export in one command — submit the export, wait until the platform has generated the
// file, fetch it to a local file, optionally parse it, and delete the task (QC-15). The sibling 淘系 tool's fluency, built ONLY from the existing commands, each with its own guards:
//
//   1. submit   qianchuan report-export-submit    a business WRITE: creates the task; one request, never retried, read back (exactly one new task of the scene)
//   2. wait     the task list, the creation day   reads only, bounded by --wait (default 120 s), a pause between reads (2, 3, 4, then 5 s)
//   3. download qianchuan report-download-fetch   the file by ONE plain GET (see its header), checked and saved 0600 outside every git working tree
//   4. parse    qianchuan report-file-parse       (--parse / --rows-out) the file read back from disk: kind, sheet, header names, counts; the rows to --rows-out
//   5. delete   qianchuan report-download-delete  a business WRITE: removes the task record (unless --keep-task)
//
// THE CONTRACT, so that a chain of two writes stays as clear as one:
//   - A preview (no --execute) runs the submit's own preview (it reads the module configuration and the newest tasks and prints the request) and says what would follow. Nothing is
//     written, nothing is downloaded. Every argument of the whole chain — also the files — is checked first, in a preview and before the submit of a real run: a destination that
//     could not take the file is a usage error BEFORE the export is created, not a task left behind.
//   - --execute runs the steps in order and STOPS at the first that does not go through. Each write keeps the contract of its own command: it is sent once and never retried, and
//     its outcome is read back. A step that stops leaves exactly what it had made, and the result says what that is and the commands that go on from there ("remaining").
//     An error nobody foresaw in the wait, fetch or parse step is such a stop too (code INTERNAL; its stack goes to stderr as ever): the export exists and the result is the record of
//     it. A delete that could only be OBSERVED (its answer lost, the task gone from the list) ends the chain with exit 1, and remaining says to look at the list — it does not offer
//     the delete again. The task is looked for, to fetch it, in the day it was created.
//   - The task is deleted only when the chain is sure it is THIS run's: the submit was VERIFIED_SUCCESS (the platform acknowledged and the read-back showed exactly one new task of
//     the scene), the file was fetched and, with --parse / --rows-out, read — and the delete carries the task's file name as its guard (--from of report-download-delete). A task
//     the submit could only OBSERVE (the answer was not clean, the task appeared) is fetched but not deleted; so is a task whose file could not be fetched or read: it stays, for
//     you to look at. --keep-task leaves it in every case.
//   - Walls (76) and login problems (77) stop the chain where they are met; the exit code is that of the step that stopped it (a submit that is not clean keeps its own: 1, 76, 77,
//     79). 0 only when every requested step went through.
//   - A task that is created and not yet deleted when the process is interrupted (Ctrl-C) is named on stderr: its id, and the commands that go on.
//   - Page transport only (the submit and the delete are writes: --transport http is a usage error). Each step makes its own transport and, given --expect-shop-id / --expect-aavid,
//     its own identity check — a chain asks the platform who it is once per step that talks to it.
//   - The result holds no link and no row; the file is named by path, size and SHA-256.
// EVIDENCE: grade B for the new parts (report-download-fetch's header); the submit and the delete are the commands run for real on 2026-10-01 in the second acceptance batch
// (grade A for their requests). The chain was run once for real on 2026-10-09 (docs/VALIDATION.md section 35): the submit VERIFIED, 49 s of waiting (12 reads of the task list), the file fetched by one plain
// GET with no login state from a host under oceanengine.com (a default allowed host), parsed, and the task deleted VERIFIED; the download tasks were back to none. Only one report was fetched that way
// (全域 · 分天 · 推商品). Unknown: how long a generation takes for other reports, the form of the file's link, what the platform answers to a second export while one is generating.

import fs from 'node:fs';
import { sleep } from '../../cdp.mjs';
import { positiveInt } from '../../args.mjs';
import { DyError, EXIT, usageError } from '../../errors.mjs';
import { PRECHECK_HELP } from '../../identity-guard.mjs';
import { onInterrupt } from '../../interrupt.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { checkDestination, samePlace, writePrivateFile } from '../../private-file.mjs';
import { SITES } from '../../sites.mjs';
import { HEADER_SHOWN_CHARS, parseTable, shownHeader } from '../../table-file.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, makeWriteTransport } from '../../write-command.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { checkOutOption, downloadRow, findDownloadRow, EXPORT_GOALS, EXPORT_GRAINS, EXPORT_TYPES, exportChoices, exportWindow } from './report-common.mjs';
import * as deleteCommand from './report-download-delete.mjs';
import * as submitCommand from './report-export-submit.mjs';
import { FETCH_HELP_LINES, FETCH_OPTIONS, fetchTaskFile, readFetchPlan, withTask, wholeNumber } from './report-file-common.mjs';

/** The most seconds --wait may ask for, and what it is without. */
export const WAIT_MAX_SECONDS = 900;
export const WAIT_DEFAULT_SECONDS = 120;
/** The pauses between two reads of the task list while the file is being generated (ms); the last one repeats. */
export const WAIT_PAUSES_MS = Object.freeze([2000, 3000, 4000, 5000]);

const FETCH_FLAGS = Object.fromEntries(Object.entries(FETCH_OPTIONS).filter(([name]) => !['id', 'start', 'end'].includes(name)));
const FETCH_KEYS = Object.keys(FETCH_FLAGS);
const TRANSPORT_KEYS = [...Object.keys(TRANSPORT_OPTIONS), 'no-open'];

export const options = {
    type: { type: 'string' }, goal: { type: 'string' }, grain: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
    ...FETCH_FLAGS,
    parse: { type: 'boolean' }, 'rows-out': { type: 'string' }, sheet: { type: 'string' }, entry: { type: 'string' }, 'header-row': { type: 'string' }, limit: { type: 'string' },
    'keep-task': { type: 'boolean' }, wait: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan report-export — export the account's data to a local file in one command: submit, wait, fetch, optionally parse, delete the task (WRITE: a preview unless --execute)

  --type <t>           overall (全域投放) | standard (标准投放) — required        --grain <g>   day (分天) | total (汇总) — required
  --goal <g>           live (推直播间) | product (推商品) — required for --type overall, not allowed for standard
  --start <date>       first day of the export range, YYYY-MM-DD — required (at most two years back)
  --end <date>         last day — required (yesterday at the latest; at most 180 days after --start)
${FETCH_HELP_LINES.to}${FETCH_HELP_LINES.force}  --wait <seconds>     how long to wait for the platform to generate the file (default ${WAIT_DEFAULT_SECONDS}, at most ${WAIT_MAX_SECONDS}); the task list is read after 2, 3, 4 and then every 5 s
${FETCH_HELP_LINES.source}${FETCH_HELP_LINES.form}${FETCH_HELP_LINES.hosts}${FETCH_HELP_LINES.limits}  --parse              read the saved file back: its kind, sheet, header names and counts go into the result (no row does)
  --rows-out <file>    also write the header and the rows as JSON to this file (implies --parse): mode 0600, outside every git working tree, never written over unless --force
  --sheet <n> --entry <name> --header-row <n> --limit <n>   what qianchuan report-file-parse takes (only with --parse / --rows-out)
  --keep-task          do not delete the task afterwards (it is also kept when the chain cannot be sure the task is this run's, or when a later step stopped)
  --aavid <id>         advertiser account (default: the aavid in the open 千川 tab's URL)
${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
  --transport <t>      page (the only one a write has); http is refused for this command
${PRECHECK_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

The steps and their contracts are those of qianchuan report-export-submit (create the export; one request, never retried, read back), report-download-fetch (the file by one plain
GET, checked, saved 0600), report-file-parse (header and counts; the rows only to --rows-out) and report-download-delete (remove the task record; guarded by the task's file name). A
preview runs the submit's preview and says what would follow; every argument — also the files — is checked before the export is created, so a destination that cannot take the file
never leaves a task behind. A real run stops at the first step that does not go through and says what it left and the commands that go on from there (remaining). The task is
deleted only when the submit was VERIFIED_SUCCESS (exactly one new task of the scene, acknowledged), the file was fetched and, with --parse, read: a task that could only be observed,
or whose file was not fetched, stays. The exit code is the stopping step's (76 wall, 77 login, 79 identity, 1 anything else), 0 only when every step went through. Each step makes
its own transport and identity check. The result holds no link and no row (with --parse, the header names are in it, each cut to ${HEADER_SHOWN_CHARS} characters; the rows file has them whole). A
task that exists when the process is interrupted is named on stderr. An error nobody foresaw in the wait, fetch or parse step stops the chain like any other failure: the result is
printed with the task and remaining, and the error's details go to stderr. A delete whose answer was lost but whose read-back finds the task gone ends the run with exit 1 and is
not offered again: remaining says to look at the list.
Availability: registered and previewable; the execution path is built from commands that were run for real (the submit and the delete, 2026-10-01) and from report-download-fetch, whose fetch ran for
real once inside this command. The chain ran once for real on 2026-10-09 (docs/VALIDATION.md section 35): one report (全域 · 分天 · 推商品), submitted and verified, waited for (49 s), fetched by one
plain GET, parsed, the task deleted and verified; other reports have not been exported by it. A real run needs a written agreement of its own (the export is a job on the platform; the only way back is
deleting the task).
`;

/** The options a transport needs, from the chain's own. */
const carry = (opts) => Object.fromEntries(TRANSPORT_KEYS.filter((key) => opts[key] !== undefined).map((key) => [key, opts[key]]));
/** The fetch flags the chain was given. */
const fetchFlags = (opts) => Object.fromEntries(FETCH_KEYS.filter((key) => opts[key] !== undefined).map((key) => [key, opts[key]]));

/** What a write step returned, in a few lines (its full result has the request and the read-back). */
function compactWrite(done) {
    const r = done.result;
    const item = r.items?.[0] ?? null;
    return {
        ran: true, exitCode: done.exitCode, overall: r.overall ?? null, outcome: item?.outcome ?? null,
        ...(item?.detail ? { detail: item.detail } : {}),
        platformWrites: r.platformWrites ?? 0,
        ...(r.anomalies ? { anomalies: r.anomalies } : {}),
        ...(r.stop ? { stop: r.stop } : {}),
        ...(r.readBack ? { readBack: r.readBack } : {}),
    };
}

/** The failure of a read step that stopped the chain, as the result keeps it. */
const failedStep = (error, exitCode) => ({ ran: true, ok: false, code: error.code, exitCode, message: error.message, ...(error.hint ? { hint: error.hint } : {}) });

/**
 * Wait for the task to be generated: read the task list (the day the task was created) until the task is Finished (2), ended (stopped 3 or expired 4), gone, or the budget of
 * pauses is spent. Returns { state: 'finished'|'ended'|'gone'|'timeout', reads, waitedMs, status, row } — `row` is the last row read (null when none was).
 */
async function waitForTask(t, account, created, { waitMs, pause }) {
    const day = String(created.createdAt ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new DyError('SCHEMA_MISMATCH', 'the created task has no creation day, so its list cannot be read for the wait', { hint: 'Nothing was fetched. Fetch it yourself: qianchuan report-download-fetch.' });
    let status = created.status ?? null;
    let row = null;
    let reads = 0;
    let waited = 0;
    if (status?.code === 2) return { state: 'finished', reads, waitedMs: waited, status, row };
    for (;;) {
        const found = await findDownloadRow(t, account, created.downloadId, { startTime: `${day} 00:00:00`, endTime: `${day} 23:59:59` });
        reads += 1;
        if (found.row !== null) {
            row = downloadRow(found.row, '下载任务列表');
            status = row.status;
            if (status.code === 2) return { state: 'finished', reads, waitedMs: waited, status, row };
            if (status.code !== 1) return { state: 'ended', reads, waitedMs: waited, status, row };
        } else if (found.complete) {
            return { state: 'gone', reads, waitedMs: waited, status, row };
        }
        if (waited >= waitMs) return { state: 'timeout', reads, waitedMs: waited, status, row };
        const next = Math.min(WAIT_PAUSES_MS[Math.min(reads - 1, WAIT_PAUSES_MS.length - 1)], waitMs - waited);
        await pause(next);
        waited += next;
    }
}

/**
 * The commands that go on from where the chain stopped (ids and paths only). `gone`: the delete's answer was not a clean confirmation but the read-back found the task gone — the
 * delete is not offered again, the list is to be looked at.
 */
function remainingCommands({ stage, created, to, parse, rowsOut, attributed, keepTask, gone = false }) {
    if (created === null) return [];
    const id = created.downloadId;
    const out = [];
    if (stage === 'wait') out.push(`qianchuan report-download-status --id ${id} [--aavid <id>]   (where the task stands now; a stopped or expired one needs qianchuan report-download-regenerate)`);
    if (['wait', 'download'].includes(stage)) out.push(`qianchuan report-download-fetch --id ${id} --to ${JSON.stringify(to)} [--aavid <id>] [--download-host <the host the error names>]`);
    if (['wait', 'download', 'parse'].includes(stage) && parse) out.push(`qianchuan report-file-parse --file ${JSON.stringify(to)}${rowsOut ? ` --out ${JSON.stringify(rowsOut)}` : ''}`);
    if (!keepTask && gone) {
        out.push(`qianchuan report-downloads [--aavid <id>]   (task ${id} is no longer in the list, but the delete's answer was not a clean confirmation: look at the list to be sure; do not delete it again)`);
    } else if (!keepTask) {
        out.push(`qianchuan report-download-delete --id ${id}${created.fileName ? ' --from "<the task\'s file name: see task.fileName>"' : ''} [--aavid <id>] --execute${attributed ? '' : ' (check task.fileName and createdAt first: the submit could not tie the task to this run)'}`);
    }
    return out;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // --- every check of the arguments, before a transport exists: nothing is opened, asked or written
    checkAccountOption(opts);
    const choices = exportChoices(opts);
    const nowMs = (ctx.now ?? Date.now)();
    const range = exportWindow(opts, nowMs);
    const plan = readFetchPlan(fetchFlags(opts), nowMs, { needId: false });
    const rowsRequested = opts['rows-out'] !== undefined;
    const parse = Boolean(opts.parse) || rowsRequested;
    if (!parse) {
        for (const name of ['sheet', 'entry', 'header-row', 'limit']) {
            if (opts[name] !== undefined) throw usageError(`--${name} applies to --parse / --rows-out only`);
        }
    }
    const parseSettings = {
        sheet: positiveInt(opts, 'sheet', 1), headerRow: positiveInt(opts, 'header-row', null), limit: positiveInt(opts, 'limit', null), entry: opts.entry ?? null,
    };
    if (opts.entry !== undefined && opts.entry === '') throw usageError('--entry needs a file name');
    const rows = rowsRequested ? checkDestination(opts['rows-out'], { force: plan.force, option: '--rows-out' }) : null;
    if (rows !== null && samePlace(rows.path, plan.destination.path)) throw usageError('--rows-out is the same file as --to: the rows would replace the report');
    if (opts.out !== undefined) {
        for (const [name, target] of [['--to', plan.destination.path], ['--rows-out', rows?.path]]) {
            if (target !== undefined && samePlace(opts.out, target)) throw usageError(`--out is the same file as ${name}: the result would replace it`);
        }
    }
    const waitSeconds = wholeNumber(opts, 'wait', WAIT_DEFAULT_SECONDS, WAIT_MAX_SECONDS);
    const keepTask = Boolean(opts['keep-task']);
    checkOutOption(opts);

    const submitOptions = {
        type: opts.type, goal: opts.goal, grain: opts.grain, start: opts.start, end: opts.end, aavid: opts.aavid, execute: opts.execute, out: opts.out, ...carry(opts),
    };
    const shape = {
        export: {
            type: choices.type, label: EXPORT_TYPES[choices.type].label, grain: choices.grain, grainLabel: EXPORT_GRAINS[choices.grain].label,
            goal: choices.goal, goalLabel: choices.goal === null ? null : EXPORT_GOALS[choices.goal].label, window: { start: range.start, end: range.end },
        },
        plan: {
            steps: ['submit the export (a write)', `wait up to ${waitSeconds} s for the file`, `fetch it to ${plan.destination.path}`, ...(parse ? [`read it back${rows ? ` (rows to ${rows.path})` : ''}`] : []), keepTask ? 'keep the task' : 'delete the task (a write)'],
            to: plan.destination.path, replaceExisting: plan.destination.replace, source: plan.source, hosts: plan.suffixes, hostBasis: plan.hostBasis, parse, rowsOut: rows?.path ?? null, keepTask, waitSeconds,
        },
    };

    // --- a preview: the submit's own, and what would follow
    if (!opts.execute) {
        const preview = await submitCommand.run(submitOptions, ctx);
        return {
            result: {
                site: site.id, command: 'report-export', executed: false, overall: 'PREVIEW_ONLY', ...shape,
                steps: { submit: preview.result },
                note: 'nothing was written and nothing was fetched; add --execute to run the chain. The destination files were checked, the submit was previewed (it read the module configuration and the newest tasks).',
            },
            exitCode: preview.exitCode,
        };
    }

    // --- the chain
    const state = { steps: {}, created: null, attributed: false, file: null, parsed: null, stage: 'submit', exitCode: EXIT.OK, platformWrites: 0, failed: false, rowsFile: null, taskGone: false };
    let off = null;
    const say = (text) => ctx.note?.(`note: ${text}`);
    const stopWith = (stage, error) => {
        state.stage = stage;
        state.failed = true;
        // exit 2 says "refused before anything was sent": a problem met after the export was created (a destination that appeared meanwhile) is a failure of the chain, not that
        state.exitCode = error.exitCode === undefined || error.exitCode === EXIT.USAGE ? EXIT.FAILURE : error.exitCode;
        state.steps[stage] = failedStep(error, state.exitCode);
        ctx.note?.(error.message);
        if (error.hint) ctx.note?.(`hint: ${error.hint}`);
    };
    try {
        // 1. submit
        const submitted = await submitCommand.run(submitOptions, ctx);
        state.steps.submit = compactWrite(submitted);
        state.platformWrites += submitted.result.platformWrites ?? 0;
        const outcome = submitted.result.items?.[0]?.outcome ?? null;
        const created = submitted.result.created ?? null;
        const goOn = created !== null && [EXIT.OK, EXIT.FAILURE].includes(submitted.exitCode) && (outcome === OUTCOME.VERIFIED_SUCCESS || outcome === OUTCOME.OBSERVED_DESIRED_STATE);
        state.exitCode = submitted.exitCode;
        // the task the submit named is in the result whether or not the chain goes on: it exists, and it is what is left to look at
        if (created !== null) state.created = { downloadId: created.downloadId, fileName: created.fileName ?? null, createdAt: created.createdAt ?? null, status: created.status ?? null };
        if (!goOn) {
            state.failed = true;
            state.exitCode = submitted.exitCode === EXIT.OK ? EXIT.FAILURE : submitted.exitCode;
            say(created === null
                ? 'the submit did not end with a task this run can name, so nothing was waited for, fetched or deleted. If a request may have left, read qianchuan report-downloads before exporting again: the export is never repeated here.'
                : 'the submit stopped the chain; the task it created, if any, is in the result.');
        } else {
            state.attributed = outcome === OUTCOME.VERIFIED_SUCCESS && submitted.exitCode === EXIT.OK;
            off = onInterrupt(({ write }) => {
                write(`[INTERRUPTED] export task ${state.created.downloadId} was created by this run and may not be deleted yet (stopped at ${state.stage}). To go on: `
                    + `${remainingCommands({ stage: state.stage, created: state.created, to: plan.destination.path, parse, rowsOut: rows?.path ?? null, attributed: state.attributed, keepTask }).join(' ; ')}\n`);
            });
            say(`export task ${state.created.downloadId} created (${outcome}); waiting up to ${waitSeconds} s for the file`);
            if (!state.attributed) say('the submit was not a clean VERIFIED_SUCCESS, so the task will be fetched but NOT deleted');

            // 2-4. wait, fetch, parse: reads through one transport
            let t = null;
            try {
                state.stage = 'wait';
                t = await makeWriteTransport(site, opts, ctx);
                const account = await qianchuanContext(t, opts);
                const waited = await waitForTask(t, account, state.created, { waitMs: waitSeconds * 1000, pause: ctx.sleep ?? sleep });
                // The task is known by what the list says NOW: a task may be named, and change state, after it was created. The name read here is the one the delete is guarded with.
                if (waited.row !== null) state.created = { ...state.created, fileName: waited.row.fileName, status: waited.row.status };
                const { row: _row, ...waitedFacts } = waited;
                state.steps.wait = { ran: true, ok: waited.state === 'finished', ...waitedFacts };
                if (waited.state !== 'finished') {
                    state.failed = true;
                    state.exitCode = EXIT.FAILURE;
                    const why = {
                        timeout: `the platform had not finished the file after ${waitSeconds} s (status ${waited.status?.name ?? waited.status?.code ?? 'unknown'})`,
                        ended: `the platform ended the task without a file (status ${waited.status?.name ?? waited.status?.code}, ${waited.status?.label ?? 'no text'})`,
                        gone: 'the task is no longer in the list (someone removed it)',
                    }[waited.state];
                    ctx.note?.(`[EXPORT_NOT_READY] ${why}; nothing was fetched and the task was left as it is`);
                } else {
                    state.stage = 'download';
                    const fetched = await fetchTaskFile(t, account, withTask(plan, state.created.downloadId, state.created.createdAt), ctx);
                    state.file = fetched.file;
                    state.steps.download = { ran: true, ok: true, source: fetched.source, link: fetched.link, ...(fetched.anomalies ? { anomalies: fetched.anomalies } : {}) };
                    say(`saved ${fetched.file.bytes} bytes (${fetched.file.kind}) to ${fetched.file.path}`);
                    if (parse) {
                        state.stage = 'parse';
                        const bytes = fs.readFileSync(fetched.file.path);
                        const table = parseTable(bytes, parseSettings);
                        const parsed = {
                            format: table.format, ...(table.container === null ? {} : { container: table.container, entry: table.entry }),
                            ...(table.encoding === null ? {} : { encoding: table.encoding }), ...(table.delimiter === null ? {} : { delimiter: table.delimiter === '\t' ? 'tab' : table.delimiter }),
                            ...(table.sheet === null ? {} : { sheet: table.sheet }), header: table.header, columns: table.columns, counts: table.counts,
                        };
                        // what the terminal and --out get has the header names cut to a screenful (a title row can be taken for the header); the rows file has every name whole
                        const shown = shownHeader(table.header);
                        state.parsed = { ...parsed, header: shown.names, ...(shown.cut > 0 ? { headerCut: shown.cut } : {}) };
                        if (rows !== null) {
                            const saved = writePrivateFile(rows.path, Buffer.from(`${JSON.stringify({ ...parsed, rows: table.rows }, null, 2)}\n`, 'utf8'), { force: plan.force });
                            state.rowsFile = { path: saved.path, bytes: saved.bytes, sha256: saved.sha256, mode: saved.mode, rows: table.rows.length };
                        }
                        state.steps.parse = { ran: true, ok: true };
                        say(`read ${table.counts.dataRows} data row(s) × ${table.columns} column(s)${rows ? `; ${table.rows.length} row(s) written to ${rows.path}` : ''}`);
                    }
                }
            } catch (error) {
                if (error instanceof DyError) {
                    stopWith(state.stage, error);
                } else {
                    // Not one of ours, and not foreseen: the export exists all the same, and the result is the record of it. The error is shown as an unexpected one always is (stderr, with
                    // its stack); the result says what kind it was and where the chain stopped, and the steps that go on are listed. (These steps only read and save a local file: a crash
                    // here does not leave a write of unknown state. The delete's own crash is not caught: whether its request left is not known.)
                    ctx.note?.(`[INTERNAL] ${error?.stack || error}`);
                    stopWith(state.stage, new DyError('INTERNAL', `an unexpected ${typeof error?.name === 'string' ? error.name : 'error'} stopped the ${state.stage} step; its details are on stderr`));
                }
            } finally {
                t?.close();
            }

            // 5. delete
            if (!state.failed) {
                state.stage = 'done';
                if (keepTask) {
                    state.steps.delete = { ran: false, reason: '--keep-task' };
                } else if (!state.attributed) {
                    state.stage = 'delete';
                    state.steps.delete = { ran: false, reason: 'the submit was not a clean VERIFIED_SUCCESS: the task is not certainly this run\'s, so it is left; check task.fileName and createdAt, then delete it yourself' };
                    state.exitCode = state.exitCode === EXIT.OK ? EXIT.FAILURE : state.exitCode;
                    state.failed = true;
                } else {
                    state.stage = 'delete';
                    try {
                        say(`deleting the task ${state.created.downloadId}`);
                        const removed = await deleteCommand.run({
                            id: state.created.downloadId, ...(state.created.fileName ? { from: state.created.fileName } : {}), aavid: opts.aavid, execute: opts.execute, ...carry(opts),
                        }, ctx);
                        state.steps.delete = { ...compactWrite(removed), operateType: deleteCommand.OPERATE_DELETE };
                        state.platformWrites += removed.result.platformWrites ?? 0;
                        if (removed.exitCode !== EXIT.OK) {
                            state.failed = true;
                            state.exitCode = removed.exitCode;
                            // the platform's answer was not a clean confirmation, yet the read-back finds the task gone: it is not to be deleted again
                            state.taskGone = removed.result.items?.[0]?.outcome === OUTCOME.OBSERVED_DESIRED_STATE;
                        } else {
                            state.stage = 'done';
                        }
                    } catch (error) {
                        if (!(error instanceof DyError)) throw error;
                        stopWith('delete', error);
                    }
                }
            }
        }
    } finally {
        off?.();
    }

    const complete = !state.failed && state.exitCode === EXIT.OK;
    const remaining = complete ? [] : remainingCommands({ stage: state.stage, created: state.created, to: plan.destination.path, parse, rowsOut: rows?.path ?? null, attributed: state.attributed, keepTask, gone: state.taskGone });
    return {
        result: {
            site: site.id, command: 'report-export', executed: true, overall: complete ? 'COMPLETE' : 'INCOMPLETE', stoppedAt: complete ? null : state.stage,
            ...shape,
            task: state.created, file: state.file, ...(state.parsed === null ? {} : { parsed: state.parsed }), ...(state.rowsFile === null ? {} : { rowsFile: state.rowsFile }),
            platformWrites: state.platformWrites, steps: state.steps,
            ...(remaining.length ? { remaining } : {}),
            note: complete
                ? 'every requested step went through; the result holds no link and no row'
                : 'the chain stopped before its end; what it made and what is left is in task, file and steps, and remaining lists the commands that go on. Nothing was retried.',
        },
        exitCode: state.exitCode,
        printIfOutFails: true,
    };
}
