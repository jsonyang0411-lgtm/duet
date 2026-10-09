// `qianchuan plan-create-batch`: create 全域推广 · 推商品 plans for MANY products, one plan per target, one after another (QC-06). A batch is `qianchuan plan-create-uni-product` run once per target:
// nothing of what that command reads, checks, sends or reads back is repeated here, changed or relaxed — this command only decides the ORDER, the PACE and the STOP.
//
// CURRENT VERIFICATION (2026-10-09): offline (a fake 千川 platform behind the real page transport and the real dispatcher), and ONCE on the real platform, the evening of the same day (VALIDATION section 38):
// the compact form (--products-each) with three 控成本 targets whose start was in the future, with --pause-after-create — three plans created and paused one after another, each read back, then deleted with
// one `plan-delete` request. NOT run on the real platform: a plan file (--agreement), a batch of 放量 targets, a batch that stops (NOT_ATTEMPTED, goOn), an interrupt. What each target does is what the
// single command does, which was run for real (VALIDATION sections 21, 33 and 35: a 控成本 and a 放量 plan created, paused — also by --pause-after-create — and deleted).
//
// HOW A RUN GOES (the whole contract; the help says the same in fewer words):
//   1. Every argument is checked before a transport exists: the targets (create-batch-plan.mjs: the plan file with N targets and/or the compact form; each target by the single command's own
//      requestOf), the ceiling, distinct names, a product in one target only, --wait-between, --pause-after-create. A problem is a usage error (exit 2): nothing was made, read or sent.
//   2. The advertiser account is resolved once, on the batch's own transport (--aavid, else the open 千川 tab; several tabs on different accounts without --aavid is refused there), and every
//      target is handed that account: a tab moved to another account while the batch runs does not move the batch. The account's plan quota is read once (create-batch-quota.mjs) and set
//      against the number of targets.
//   3. EVERY target is PREVIEWED — the single command's whole preview, one target after another: the account facts, the 抖音号, the products, the page's name checks, the shop-limit and risk
//      gates, the ROI cap. Nothing is sent. A preview run stops here and shows them all. (A preview that comes back with an exit code other than 0 is not a create a run would send; one that
//      comes back with 76, 77 or 79 ends the run where it is, as a thrown stop does.)
//   4. A run with --execute goes on only if every target would be created and the quota does not refuse the batch. Otherwise NOTHING is sent and the result names every reason
//      ([BATCH_REFUSED], exit 1): a batch is not started when it is already known that one of its targets would be refused.
//   5. Then the targets are created ONE AFTER ANOTHER, in order, a pause between them (--wait-between, 2.5 s). Each target is the single command's own run, with --execute: it reads everything
//      again, honours its page rules and its pre-send checks again just before ITS send, sends ONCE and never retries, reads the plan back, and — with --pause-after-create — pauses it at once
//      and reads that back too. Every target makes its own transport and, given --expect-shop-id / --expect-aavid, its own identity check.
//   6. The batch STOPS at the first target that is not a VERIFIED success (its create, or its pause, read back; the request that left is the one that was previewed; the run lists no anomaly):
//      the targets after it are NOT_ATTEMPTED — nothing was sent for them — and the result names what exists (the ids made so far and each plan's state), the plan that stopped the batch,
//      what the targets' runs could not account for (anomalies, each with its target), the commands to clean up (wayBack) and the targets to go on with (goOn). NOTHING IS CLEANED UP
//      AUTOMATICALLY. A wall (76), a lost login (77) and another login than the one expected (79) stop it at once, and their exit code is the batch's. The exit code and the overall verdict never
//      read kinder than the stop: a batch that stopped is never exit 0 and never VERIFIED, whatever the rows of the last target say.
//   7. An interrupt (Ctrl-C, SIGTERM, SIGHUP) between targets or inside one prints, besides what the single command's own windows say, one line with what the batch has made so far, what it did not
//      attempt and the commands (a hook of src/interrupt.mjs; it prints only: no request, no read, no file).
//
// WHAT IT DOES NOT DO: it does not repeat a create, it does not read a plan back more than the single command does, it does not delete or pause what it made, it makes no business decision (the
// targets are the caller's), and it does not look at a plan's schedule except to warn that a target without a future start delivers from the moment it exists. Page transport only.
//
// THE REPORT. One block per target (`targets`) with the single command's WHOLE result in it (`result`), the rows of the roll-up (`items`, re-keyed `target-<n>`), `batchSummary` (created, paused,
// not attempted, where it stopped), `exists`, `wayBack`, `goOn`, `batch` (the ceiling, the quota, the targets that deliver at once), `anomalies` (what the targets' runs could not account for, when
// there is something) and `platformWrites`, the sum of the targets'. The exit code is 0 only when every target is a verified success.

import { sleep } from '../../cdp.mjs';
import { DyError, EXIT, usageError } from '../../errors.mjs';
import { onInterrupt } from '../../interrupt.mjs';
import { summarize } from '../../outcome.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, makeWriteTransport } from '../../write-command.mjs';
import { safeText, writeMayHaveLeft } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { BATCH_CEILING, CEILING_WHY, flagsOf, planTargets } from './create-batch-plan.mjs';
import { QUOTA_BASIS, readQuota, quotaVerdict } from './create-batch-quota.mjs';
import {
    STATUS, URGENT_EXITS, anomaliesOf, batchSummaryOf, errorBlock, existsOf, failedBlock, goOnOf, interruptLine, itemsOf, notAttemptedBlock, oneLine, previewBlock, previewStop, refusedLine, rollUpOf,
    sentBlock, stoppedLine, wayBackOf,
} from './create-batch-report.mjs';
import { PAUSE_OPTIONS, PAUSE_OPTION, pauseRequested } from './pause-after-create.mjs';
import * as single from './plan-create-uni-product.mjs';

/** The pause between two targets of a real run, in seconds, and the most it may be. */
export const WAIT_BETWEEN_DEFAULT_SECONDS = 2.5;
export const WAIT_BETWEEN_MAX_SECONDS = 60;

export const options = {
    agreement: { type: 'string' }, 'products-each': { type: 'string' }, 'name-template': { type: 'string' },
    aweme: { type: 'string' }, bid: { type: 'string' }, budget: { type: 'string' }, roi: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, qcpx: { type: 'string' }, aigc: { type: 'string' },
    'wait-between': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...PAUSE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/** The line of --pause-after-create in the help (the option's own text is long; this is what it means for a batch). */
const PAUSE_OPTION_LINE = `  --${PAUSE_OPTION}  every target: the single command's option — when a create's answer names the new plan, its pause is sent at once, before any read-back, and read back too (two writes per target;
                       the batch stops unless both are verified). The plan exists ON between the two requests; see plan-create-uni-product --help`;

export const help = `dy qianchuan plan-create-batch — create 全域推广 · 推商品 plans for many products, one plan per target, one after another (WRITE: a preview unless --execute)

A batch is qianchuan plan-create-uni-product run once per target: the same reads, the same page rules, the same request, the same read-back — nothing is added, changed or relaxed. This command
decides the order, the pace and the stop. A new plan starts delivering by the platform's own rules (it spends budget) and a delete cannot be undone: --${PAUSE_OPTION} is RECOMMENDED — without it a
target that has no future start delivers from the moment its plan exists, and nothing in this batch pauses it (a preview and a run both say which targets those are).

Targets — two forms, which may be combined (the plan file's targets come first, then the expanded ones); at most ${BATCH_CEILING} per run (${CEILING_WHY}):
  --agreement <file>   a plan file with the targets: { "targets": [ { "name", "aweme", "products": ["…"], "bid", "budget", "roi", "start", "end", "qcpx", "aigc", "note" }, … ] } (or a JSON array).
                       Each target is exactly what a target of plan-create-uni-product's --agreement is, and is checked by that command's own rules; ids as text
  --products-each <id>[,…]   the compact form: ONE target per product, each with that product alone. The common values come from the flags below; the name from --name-template
  --name-template <text>     the plan name of each compact target: {productId} is the product's id and {n} its position in --products-each (1, 2, …); one of them at least, no other brace
  --aweme <id> --bid custom|nobid --budget <yuan> --roi <n> --start <date> --end <date> --qcpx on|off --aigc auto|off
                       the common values of the compact targets: the flags of plan-create-uni-product of the same name, with the same rules (--aweme, --budget and --qcpx are required; --roi for
                       控成本; --start and --end both or neither). Only with --products-each: without it they would be ignored, which is an error
Names must be distinct across the batch and a product may be in one target only; whether a name is TAKEN on the platform is the single command's own read, per target.
${PAUSE_OPTION_LINE}
  --wait-between <s>   seconds between two targets of a real run (default ${WAIT_BETWEEN_DEFAULT_SECONDS}, 0 to ${WAIT_BETWEEN_MAX_SECONDS}); the pause is not made after the last target
${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made; an existing file is never overwritten)

What a run does, in order: (1) every argument is checked first — a problem is a usage error and nothing is made, read or sent; (2) the advertiser account is resolved once (--aavid, else the open 千川 tab;
several tabs on different accounts without --aavid is refused) and every target acts as that account — a tab moved to another account while the batch runs does not move the batch — and the account's
plan quota is read once; (3) EVERY target is previewed, one after another — the single command's whole preview, nothing sent; a preview that comes back with an exit code other than 0 is no create a run
would send, and one that comes back with 76, 77 or 79 ends the run where it is — and a preview stops here and shows them all; (4) a run with --execute goes on only if every target would be created and
the quota does not refuse the batch, otherwise NOTHING is sent and every reason is named ([BATCH_REFUSED], exit 1); (5) the targets are created one after another, with the pause between them: each is
the single command's own run — it reads and checks everything again, re-checks its pre-send guards just before ITS send, sends once and never retries, reads the plan back, and with --pause-after-create
pauses it at once and reads that back too; (6) the batch STOPS at the first target that is not a verified success — its create or its pause not read back as made, or the request that left not the one
that was previewed (sentAsDescribed false), or any anomaly in its run (the page may have sent the write twice …: the single command exits 0 for such a run and leaves the anomaly to whoever reads stderr,
but between two targets nobody reads, and the next target would repeat it): the targets after it are NOT_ATTEMPTED (nothing was sent for them), the exit code is non-zero and the overall verdict is never
VERIFIED (UNCERTAIN at best, even when every row of the last target reads VERIFIED_SUCCESS), and the result names what exists (the ids made so far and each plan's state), the plan that stopped it, what the
runs could not account for (anomalies, each with its target), the commands to clean up (wayBack) and the targets to go on with (goOn) — NOTHING IS CLEANED UP AUTOMATICALLY.
A wall (76), a lost login (77) and another login than the one expected (79) stop it at once and are its exit code. Exit 0 only when every target is a verified success.
The quota: ${QUOTA_BASIS}. It is read through the two requests of qianchuan quota and the batch is refused when they agree on the total, the total is not 0 and the targets outnumber what is left (total minus used);
a quota that cannot be read, or whose figures disagree, blocks nothing and is reported in batch.quota. Every target makes its own transport and, given --expect-shop-id / --expect-aavid, its own identity
check (and so does the batch once, before the first read). stderr lines of a target carry [<n>/<total>], and the notes the single command says for every plan alike (its evidence grade, what publishing does to other plans, what --pause-after-create is, that no identity check was asked) are said once. An interrupt between targets or inside one prints one
line with what the batch has made so far, what it did not attempt and the commands, next to the lines of the single command's own windows (the write base's snapshot, --pause-after-create's).
The result: one block per target (targets) with the single command's whole result in it, the roll-up rows (items: target-<n>, target-<n>:pause), batchSummary (created, paused, notAttempted, stoppedAt), exists,
wayBack, goOn, batch (the ceiling, the quota, the targets that deliver at once), anomalies (when a run could not account for something) and platformWrites (the sum). Page transport only; --transport http is refused. Restore: none — a create cannot be undone by
writing the other way; wayBack lists the pause and delete commands of the plans that exist.
Availability: previewable; the execution path is verified offline against a fake platform and was run once on the real platform (2026-10-09, VALIDATION section 38): three targets of the compact form, 控成本, with
--pause-after-create — each created, paused and read back, then deleted with one plan-delete. Never run on the real platform: a plan file (--agreement), a batch of 放量 targets, a batch that stops (NOT_ATTEMPTED, goOn),
an interrupt. What each target does is what plan-create-uni-product does, which was run for real.
`;

// ---------------------------------------------------------------------------------------------------------------------

/** --wait-between in milliseconds: seconds, a plain decimal, 0 to the most. */
export function waitBetweenMs(value) {
    if (value === undefined) return Math.round(WAIT_BETWEEN_DEFAULT_SECONDS * 1000);
    if (!/^\d+(\.\d+)?$/.test(String(value)) || Number(value) > WAIT_BETWEEN_MAX_SECONDS) {
        throw usageError(`--wait-between is a number of seconds from 0 to ${WAIT_BETWEEN_MAX_SECONDS} (got "${String(value).slice(0, 40)}")`);
    }
    return Math.round(Number(value) * 1000);
}

/**
 * The options a target's run takes from the batch's own: the transport's and the pause. The target's fields come from the target. The ACCOUNT (`aavid`) is not taken from the caller's options
 * here: run() resolves it once, at its start — whatever the caller gave or the tab said then — and adds it, so that no target reads the tab for it again.
 */
const CARRIED = Object.freeze([...Object.keys(TRANSPORT_OPTIONS), 'no-open', PAUSE_OPTION]);

/** A stopped/failed run's words, with digit runs masked like every other word of the platform (the plan ids of the batch may stay). */
const masker = (blocks) => (text) => safeText(text, blocks.map((b) => b.adId).filter(Boolean));

/**
 * The notes the single command says for EVERY plan and that say the same each time: what its request rests on, what publishing does to other plans, what --pause-after-create is, that no
 * identity check was asked, that a create has no restore. The batch says each once. (A note about one plan — its timings, its id — is never in this list: two plans can have the same numbers.)
 */
export const SAID_ONCE = Object.freeze([
    /^note: evidence grade /, /^note: Publishing a 全域 plan pauses /, /^note: --pause-after-create is on: /, /^note: no identity check was requested /,
    /^note: an identity expectation was given, but /, /^note: restore is empty on purpose /,
]);

/**
 * Runs `fn` as target `target` of `total`: its stderr lines say which target they are about — `[2/3]` goes after a leading `note:` or `[TAG]` (so a tag stays the first thing on its line and
 * a `note:` stays a note) — and a note of SAID_ONCE that was said already (by an earlier target, or by this target's preview) is not said again. The note is put back whatever happens.
 */
async function asTarget(ctx, target, total, seen, fn) {
    const original = ctx.note;
    const mark = `[${target.n}/${total}]`;
    ctx.note = (message) => {
        const text = String(message);
        if (SAID_ONCE.some((pattern) => pattern.test(text))) {
            if (seen.has(text)) return;
            seen.add(text);
        }
        const lead = /^(note:|hint:|\[[A-Z_]+\])\s*/.exec(text);
        original?.(lead === null ? `${mark} ${text}` : `${lead[1]} ${mark} ${text.slice(lead[0].length)}`);
    };
    try {
        return await fn();
    } finally {
        ctx.note = original;
    }
}

/** The quota against the batch: read once, for the account the batch resolved; a stop (76 / 77) ends the run, any other failure of the read is a verdict of its own. */
async function quotaFor(t, account, total) {
    try {
        return quotaVerdict({ figures: await readQuota(t, account), needed: total });
    } catch (err) {
        if (!(err instanceof DyError) || err.exitCode === EXIT.RISK || err.exitCode === EXIT.AUTH || err.exitCode === EXIT.USAGE) throw err;
        return quotaVerdict({ figures: null, failure: oneLine(safeText(err.message), 200), needed: total });
    }
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const pauses = pauseRequested(opts, 'product');
    const waitMs = waitBetweenMs(opts['wait-between']);
    const { targets, counts } = planTargets(opts);
    const total = targets.length;
    const carried = Object.fromEntries(CARRIED.filter((key) => opts[key] !== undefined).map((key) => [key, opts[key]]));
    const optsFor = (target) => ({ ...flagsOf(target.raw), ...carried });
    const seen = new Set();

    // The batch's own transport: it checks --out first, refuses anything but the page, runs the identity check once, resolves the advertiser account and reads the quota. It is closed before the
    // first target is touched.
    const t = await makeWriteTransport(site, opts, ctx);
    let quota;
    try {
        // The advertiser account is resolved ONCE, here (a usage error when the 千川 tabs are on several accounts and --aavid does not say which), and every target acts as that account: a tab the
        // operator moves to another account while the batch runs must not move the batch. (Each target's transport would otherwise read the tab again at its own turn — minutes later.)
        const account = await qianchuanContext(t, opts);
        // (a --aavid of the caller was checked with the arguments; the tab's is read as it stands, and each target would refuse a value that is not digits as "--aavid must be digits", which
        // the caller never gave — so the batch says whose it is, before the quota and before any target)
        if (!/^\d+$/.test(String(account.aavid))) {
            throw usageError('the advertiser account of the open 千川 tab (the aavid of its URL) is not made of digits; nothing was sent', 'Open the account in 千川 (its URL carries ?aavid=<digits>) or pass --aavid <digits>.');
        }
        carried.aavid = account.aavid;
        quota = await quotaFor(t, account, total);
    } finally {
        t.close();
    }
    const deliversAtOnce = targets.filter((target) => target.startsAtOnce).map((target) => target.n);
    if (deliversAtOnce.length > 0 && !pauses) {
        ctx.note?.(`note: target(s) ${deliversAtOnce.join(', ')} have no future start: the plan delivers from the moment it exists, and without --${PAUSE_OPTION} nothing in this batch pauses it`);
    }
    ctx.note?.(`note: quota: ${oneLine(quota.note, 400)}`);

    // --- every target is previewed, one after another
    const blocks = [];
    for (const target of targets) {
        let block;
        try {
            const done = await asTarget(ctx, target, total, seen, () => single.run({ ...optsFor(target), execute: false }, ctx));
            const stopped = previewStop(done); // a preview that came BACK with the exit code of a stop ends the run like one that threw it
            if (stopped !== null) throw stopped;
            block = previewBlock(target, done, { pauses });
        } catch (err) {
            // a wall, a lost login, another login than expected and a usage error end the run where they are; any other error of a PREVIEW is that target's, and the others are still previewed
            if (!(err instanceof DyError) || URGENT_EXITS.includes(err.exitCode) || err.exitCode === EXIT.USAGE) throw err;
            block = errorBlock(target, err, { mask: masker(blocks) });
        }
        blocks.push(block);
        ctx.note?.(`note: [${target.n}/${total}] ${JSON.stringify(oneLine(target.req.name, 60))}: preview ${block.status}${block.blocked.length ? ` — ${oneLine(block.blocked[0], 160)}` : ''}${block.error ? ` — ${block.error.message}` : ''}`);
    }
    const clean = blocks.every((block) => block.status === STATUS.WOULD_CREATE) && !quota.blocks;
    const batch = {
        targets: total, ceiling: BATCH_CEILING, sources: counts, pauseAfterCreate: pauses, waitBetweenSeconds: waitMs / 1000, quota, deliversAtOnce,
        ...(deliversAtOnce.length > 0 && !pauses ? { warning: `target(s) ${deliversAtOnce.join(', ')} have no future start: their plans deliver from the moment they exist, and nothing in this batch pauses them (--${PAUSE_OPTION} would)` } : {}),
    };

    // --- a preview stops here
    if (!opts.execute) {
        const errors = blocks.filter((block) => block.status === STATUS.PREVIEW_ERROR).length;
        if (!clean) {
            const refusedTargets = blocks.filter((b) => b.status !== STATUS.WOULD_CREATE).length;
            const why = [refusedTargets > 0 ? `${refusedTargets} target(s) would be refused` : null, quota.blocks ? 'the quota refuses the batch' : null].filter(Boolean).join(' and ');
            ctx.note?.(`[PREVIEW_BLOCKED] a run with --execute would send NOTHING: ${why} (see each target's blocked and the quota in batch.quota)`);
        }
        const rows = itemsOf(blocks, { executed: false });
        const done = finishWrite({
            site, command: 'plan-create-batch', execute: opts.execute, ctx,
            run: { items: rows, summary: summarize(rows), executed: false, platformWrites: 0, anomalies: [], restore: [], stop: null },
            extra: {
                batch, batchSummary: { ...batchSummaryOf(blocks, { executed: false }), executable: clean }, targets: blocks, exists: [], wayBack: null, goOn: null,
                note: `nothing was written; add --execute to create the ${total} plan(s) one after another (every target is previewed first, as above; a batch with a target that would be refused sends nothing). `
                    + 'Each target\'s block holds the single command\'s own preview.',
            },
        });
        return errors > 0 ? { ...done, exitCode: EXIT.FAILURE } : done;
    }

    // --- a real run that is refused before it sends anything
    if (!clean) {
        const because = `the batch was refused before anything was sent (${quota.blocks && blocks.every((b) => b.status === STATUS.WOULD_CREATE) ? 'the quota refuses it' : 'a target would be refused'}); this target was previewed and not created`;
        const refused = blocks.map((block) => (block.status === STATUS.WOULD_CREATE ? { ...notAttemptedBlock(targets[block.n - 1], because), result: block.result } : block));
        ctx.note?.(refusedLine(refused, quota));
        const rows = itemsOf(refused, { executed: true });
        return finishWrite({
            site, command: 'plan-create-batch', execute: opts.execute, ctx,
            run: { items: rows, summary: summarize(rows), executed: Boolean(opts.execute), platformWrites: 0, anomalies: [], restore: [], stop: null },
            extra: {
                batch, batchSummary: batchSummaryOf(refused, { executed: true }), targets: refused, exists: [], wayBack: null, goOn: null,
                note: 'NOTHING WAS SENT: the batch was refused before its first create; each target\'s block says what it would have done or why it would be refused. Fix the targets and run it again.',
            },
        });
    }

    // --- the targets are created one after another
    const made = [];
    const state = { phase: 'target', current: targets[0], last: 0, transportsFrom: (ctx.transports ?? []).length };
    const off = onInterrupt(({ write } = {}) => {
        const writeLeft = state.phase === 'target' && (ctx.transports ?? []).slice(state.transportsFrom).some(writeMayHaveLeft);
        const phase = state.phase === 'between' ? 'between' : (writeLeft ? 'in-flight' : 'preparing');
        const n = phase === 'between' ? state.last : state.current.n;
        const line = interruptLine({
            phase, n, total, name: phase === 'between' ? null : state.current.req.name,
            made: made.map((b) => ({ n: b.n, name: b.name, adId: b.adId ?? null, planState: b.planState ?? 'unknown' })),
            notAttempted: targets.filter((target) => target.n > n).map((target) => ({ n: target.n, name: target.req.name })),
        });
        try { (write ?? ((text) => process.stderr.write(text)))(line); } catch { /* the terminal is gone: a hook that says something does not throw out of it */ }
    });
    const sent = [];
    let stop = null;
    let urgent = null;
    try {
        for (const target of targets) {
            // (the hook already reads 'between' here: it was set when the previous target was done)
            if (target.n > 1 && waitMs > 0) await (ctx.sleep ?? sleep)(waitMs);
            state.phase = 'target';
            state.current = target;
            state.transportsFrom = (ctx.transports ?? []).length;
            let done = null;
            let thrown = null;
            try {
                done = await asTarget(ctx, target, total, seen, () => single.run({ ...optsFor(target), execute: opts.execute }, ctx));
            } catch (err) {
                thrown = err;
            }
            let block;
            if (thrown !== null) {
                const mayHaveLeft = (ctx.transports ?? []).slice(state.transportsFrom).some(writeMayHaveLeft);
                if (!(thrown instanceof DyError)) ctx.note?.(`[INTERNAL] ${thrown?.stack || thrown}`);
                block = failedBlock(target, thrown, { mayHaveLeft, mask: masker([...sent, ...made]) });
                if (thrown instanceof DyError && URGENT_EXITS.includes(thrown.exitCode)) {
                    urgent = thrown.exitCode;
                    if (thrown.exitCode === EXIT.RISK || thrown.exitCode === EXIT.AUTH) stop = { kind: thrown.exitCode === EXIT.RISK ? 'wall' : 'login', requestSent: mayHaveLeft, message: block.why.replace(/^\[[A-Z_]+\]\s*/, '') };
                }
            } else {
                // (a run that returned a result carries its wall or lost login as `stop`, and finishWrite turns that into 76 / 77; only an error the run threw needs `urgent`)
                block = sentBlock(target, done, { pauses });
                if (block.status === STATUS.NOT_VERIFIED && block.stop) stop = { kind: block.stop.kind, requestSent: block.stop.requestSent, message: block.stop.message };
            }
            sent.push(block);
            state.phase = 'between';
            state.last = target.n;
            if (block.createVerified === true) made.push(block);
            ctx.note?.(`note: [${target.n}/${total}] ${JSON.stringify(oneLine(target.req.name, 60))}: ${block.status}${block.adId ? ` (plan ${block.adId}, ${block.planState === 'off' ? 'paused' : block.planState === 'on' ? 'ON' : 'state unknown'})` : ''}${block.why ? ` — ${block.why}` : ''}`);
            if (block.status === STATUS.NOT_VERIFIED) break;
        }
    } finally {
        off();
    }

    // --- what the batch leaves
    const stoppedAt = sent.find((block) => block.status === STATUS.NOT_VERIFIED) ?? null;
    const final = [
        ...sent,
        ...targets.slice(sent.length).map((target) => notAttemptedBlock(target, `the batch stopped at target ${stoppedAt?.n ?? '?'} (${JSON.stringify(oneLine(stoppedAt?.name ?? '', 60))}), which is not a verified success`)),
    ];
    const summary = batchSummaryOf(final, { executed: true });
    const exists = existsOf(final);
    const wayBack = exists.length > 0 ? wayBackOf(exists) : null;
    const goOn = stoppedAt === null ? null : goOnOf(final, targets);
    const rows = itemsOf(final, { executed: true });
    const platformWrites = final.reduce((n, block) => n + (block.platformWrites ?? 0), 0);
    if (stoppedAt !== null) ctx.note?.(stoppedLine(final, summary));
    else ctx.note?.(`note: batch done: ${summary.created} plan(s) created and read back${pauses ? `, ${summary.paused} read as paused` : ''}; the commands that undo them are in the result's wayBack`);
    const done = finishWrite({
        site, command: 'plan-create-batch', execute: opts.execute, ctx,
        // what a target's run could not account for (the request that left differed from the one previewed, the page may have sent it twice …) is the batch's too, with the target named; and the
        // verdict of the rows never reads kinder than the stop (rollUpOf): the exit code comes from it
        run: { items: rows, summary: rollUpOf(rows, { stopped: stoppedAt !== null }), executed: Boolean(opts.execute), platformWrites, anomalies: anomaliesOf(final), restore: [], stop },
        extra: { batch, batchSummary: summary, targets: final, exists, wayBack, goOn },
    });
    return urgent === null ? done : { ...done, exitCode: urgent };
}
