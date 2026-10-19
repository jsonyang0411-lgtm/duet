// `qianchuan plan-create-batch`: create 全域推广 · 推商品 plans for MANY products, one plan per target, one after another (QC-06). A batch is `qianchuan plan-create-uni-product` run once per target:
// nothing of what that command checks or sends is repeated here, changed or relaxed — this command decides the ORDER, the PACE and the STOP, and (2026-10-16, each of them an option, the first also a default
// of --scene overall) how often a READ that stumbled is asked again (--read-retries), whether a target whose preview does not pass is left out (--skip-unpreviewable), how many targets a run takes
// (--max-targets) and, for --scene overall, whether the six plan listings are compared by every target or once for the batch (--compare-listings). No WRITE is ever repeated, whatever the option.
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
//   4. A run with --execute goes on only if every target would be created and the quota does not refuse the batch (with --skip-unpreviewable: if at least one target would be created and the quota does not
//      refuse the batch — the targets whose preview did not pass are left out and listed, and the batch is then never VERIFIED). Otherwise NOTHING is sent and the result names every reason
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
// WHAT IT DOES NOT DO: it does not repeat a write, it does not delete or pause what it made, it makes no business decision (the targets are the caller's), and it does not look at a plan's schedule except
// to warn that a target without a future start delivers from the moment it exists. A READ is asked again only as --read-retries says (src/read-retry.mjs: the platform's own stumbles, never a wall, a login or
// an answer of another shape); a batch of 乘方 plans reads the six plan listings once for the whole batch only when --compare-listings per-batch says so. Page transport only.
//
// THE REPORT. One block per target (`targets`) with the single command's WHOLE result in it (`result`), the rows of the roll-up (`items`, re-keyed `target-<n>`), `batchSummary` (created, paused,
// not attempted, where it stopped), `exists`, `wayBack`, `goOn`, `batch` (the ceiling, the quota, the targets that deliver at once), `anomalies` (what the targets' runs could not account for, when
// there is something) and `platformWrites`, the sum of the targets'. The exit code is 0 only when every target is a verified success.
//
// TWO SCENES. `--scene uni` (the default: what this command was before the option existed — test/qianchuan-create-batch-differential.test.mjs holds 190 runs of it byte-identical to main 981b019) runs
// plan-create-uni-product once per target; `--scene overall` runs plan-create-overall-product once per target: 商品乘方 plans (adlabScene 1, QC-08). ONE code path — run() below: a scene table (SCENES)
// holds what differs — the single command, the kind of plan --pause-after-create is offered for, the planner of the targets (create-batch-plan.mjs; create-batch-overall-plan.mjs), the words of the
// report (create-batch-report.mjs UNI_WORDS / OVERALL_WORDS), the notes said once (SAID_ONCE / SAID_ONCE_OVERALL) and whether the plan quota is read (a batch of 乘方 plans reads none: create-batch-quota.mjs
// quotaNotAsked, and why). The stop, the order, the pace, the interrupt and --out are the one implementation. CURRENT VERIFICATION OF THE 乘方 BATCH (2026-10-12): offline (a fake 千川 platform behind
// the real page transport and the real dispatcher, also in a child process with real signals) and REAL batches (docs/VALIDATION.md sections 59 and 60): the compact form, two targets, one pair each, --pause-after-create —
// each created, paused and read back VERIFIED_SUCCESS, then deleted with plan-delete; a plan file (--agreement) of two targets in both spellings (pairs; product + aweme), the same; a plan file with one target of TWO pairs, the same;
// and a SIGINT while the run waited between two targets (exit 130, the batch's line says target 1 is done and target 2 was not started, no second plan). An earlier real attempt stopped at target 1 by the batch's own rule (the
// create's read-back waited 12.5 s for the new plan to be listed and the row came later; repaired, section 59). NOT run on the real platform: a batch of more than two targets, a batch that stops on a refusal of
// the platform, an interrupt while a create is in flight. What plan-create-overall-product ran for real is in its own header (docs/VALIDATION.md sections 49, 51 and 59).
// THE ADDITIONS OF 2026-10-16 (docs/VALIDATION.md section 63) — read retries, a listing taken for complete by the count of its rows when its total lags, --compare-listings per-batch, --skip-unpreviewable and --max-targets —
// were built and tested OFFLINE only (a fake platform: every kind of read failure, every kind of stop, a wall met by the final read); none of them has run against the real platform.

import { sleep } from '../../cdp.mjs';
import { DyError, EXIT, usageError } from '../../errors.mjs';
import { onInterrupt } from '../../interrupt.mjs';
import { READ_RETRIES_MAX, readRetryPolicy, withReadRetries } from '../../read-retry.mjs';
import { beijingDate } from '../../read.mjs';
import { summarize } from '../../outcome.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, makeWriteTransport } from '../../write-command.mjs';
import { safeText, writeMayHaveLeft } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { overallFlagsOf, planOverallTargets } from './create-batch-overall-plan.mjs';
import { compareListingsOf, listingCheckAlarm, listingCheckLine, listingCheckRow, notMadeCheck, readBaseline, readFinal } from './create-batch-listings.mjs';
import { BATCH_CEILING, BATCH_CEILING_MAX, CEILING_WHY, flagsOf, planTargets } from './create-batch-plan.mjs';
import { listingsReport } from './create-listings-overall.mjs';
import { QUOTA_BASIS, quotaNotAsked, readQuota, quotaVerdict } from './create-batch-quota.mjs';
import {
    OVERALL_WORDS, STATUS, UNI_WORDS, URGENT_EXITS, anomaliesOf, batchSummaryOf, errorBlock, existsOf, failedBlock, goOnOf, interruptLine, itemsOf, notAttemptedBlock, oneLine, previewBlock, previewStop,
    refusedLine, rollUpOf, sentBlock, skippedBlock, skippedLine, stoppedLine, wayBackOf,
} from './create-batch-report.mjs';
import { PAUSE_OPTIONS, PAUSE_OPTION, pauseRequested } from './pause-after-create.mjs';
import * as singleOverall from './plan-create-overall-product.mjs';
import * as single from './plan-create-uni-product.mjs';

/** The pause between two targets of a real run, in seconds, and the most it may be. */
export const WAIT_BETWEEN_DEFAULT_SECONDS = 2.5;
export const WAIT_BETWEEN_MAX_SECONDS = 60;
/** How many times a READ that failed with the platform's own stumble is asked again, by scene, when --read-retries is not given (readRetriesOf says why they differ). */
export const READ_RETRIES_DEFAULT = Object.freeze({ uni: 0, overall: 2 });

export const options = {
    scene: { type: 'string' },
    agreement: { type: 'string' }, 'products-each': { type: 'string' }, 'name-template': { type: 'string' },
    aweme: { type: 'string' }, bid: { type: 'string' }, budget: { type: 'string' }, roi: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, qcpx: { type: 'string' }, aigc: { type: 'string' },
    'wait-between': { type: 'string' }, 'read-retries': { type: 'string' }, 'max-targets': { type: 'string' }, 'skip-unpreviewable': { type: 'boolean' }, 'compare-listings': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...PAUSE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/** The line of --pause-after-create in the help (the option's own text is long; this is what it means for a batch). */
const PAUSE_OPTION_LINE = `  --${PAUSE_OPTION}  every target: the single command's option — when a create's answer names the new plan, its pause is sent at once, before any read-back, and read back too (two writes per target;
                       the batch stops unless both are verified). The plan exists ON between the two requests; see plan-create-uni-product --help`;

export const help = `dy qianchuan plan-create-batch — create 全域推广 · 推商品 plans (--scene uni, the default) or 商品乘方 plans (--scene overall) for many products, one plan per target, one after another (WRITE: a preview unless --execute)

A batch is qianchuan plan-create-uni-product run once per target: the same reads, the same page rules, the same request, the same read-back — nothing is added, changed or relaxed in what a target checks
or sends. This command decides the order, the pace and the stop; the options below decide, when given (and --read-retries by default for --scene overall), how often a READ that stumbled is asked again, whether a target whose
preview does not pass is left out, how many targets a run takes and how the plan listings are compared — never anything about a write, which is sent once and never repeated. A new plan starts delivering by the platform's own rules (it spends budget) and a delete cannot be undone: --${PAUSE_OPTION} is RECOMMENDED — without it a
target that has no future start delivers from the moment its plan exists, and nothing in this batch pauses it (a preview and a run both say which targets those are).

  --scene uni|overall  which plans: uni (the default) is 全域推广 · 推商品 plans — the batch this help describes, except where a paragraph says --scene overall; overall is 商品乘方 · 商品自选 · 控成本 plans,
                       plan-create-overall-product once per target (see the paragraph "--scene overall" before "What a run does"); without --scene nothing of this command is different from what it was

Targets of the 全域 batch — two forms, which may be combined (the plan file's targets come first, then the expanded ones); at most ${BATCH_CEILING} per run unless --max-targets says another (${CEILING_WHY}):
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
  --max-targets <n>    the most targets one run takes: 1 to ${BATCH_CEILING_MAX} (default ${BATCH_CEILING}); whoever raises it takes over the judgment behind the ceiling (a longer run is a longer time in which the page session, the risk
                       state and the account can change, and its clean-up by hand is longer)
  --read-retries <n>   how many times a READ that failed with the platform's own stumble — an HTTP 5xx with an empty body, an empty answer, a lost answer, a business error of the platform such as the name check's -1 — is
                       asked again, after 2.5 s, 5 s … (0 to ${READ_RETRIES_MAX}; default ${READ_RETRIES_DEFAULT.overall} for --scene overall, ${READ_RETRIES_DEFAULT.uni} for the 全域 batch). Reads only: no write is ever repeated, and a wall (76), a lost login (77), another login (79) and an
                       answer of another shape are never asked again; each retry is said on stderr and counted in batch.readRetries; a read that still fails ends the target as it always did
  --compare-listings per-target|per-batch   --scene overall only. per-target (the default) is what the batch always did: every target reads the six plan listings of the account just before its send and again after its
                       create and compares them plan by plan (the read after a create waits up to 87.5 s while the platform's total lags and the rows are not the rows expected — see Cost —, and the listings grow with every
                       plan made). per-batch reads them ONCE before the first send
                       (complete, no plan in two tables, else NOTHING is sent) and ONCE after the last create, patiently, and compares those two reads plan by plan; every target still reads back its own plan's detail
                       and its pause. Cost of per-batch: a plan of the account that goes away or changes in the middle of the batch is seen at the END, not at the target that made it, and the batch is then not
                       VERIFIED (the result's listingCheck says which plans); the picker check and every other per-target check stay per target
  --skip-unpreviewable a target whose PREVIEW does not pass — it raised an error that the read retries did not cure, or it is BLOCKED by a page rule or the platform — is left out and listed (status SKIPPED,
                       batchSummary.skipped, goOn.skipped with a plan file for them) and the other targets are created as usual; without the option ONE such target refuses the whole batch and nothing is
                       sent. A batch that left a target out is never VERIFIED and never exits 0; a run in which no target would be created, or in which the quota refuses, is refused as before. In a
                       preview batchSummary.executable is true when a run with --execute would create at least one target, also when it would leave others out: each target's status says which
${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made; an existing file is never overwritten)

--scene overall — a batch of 商品乘方 · 商品自选 · 控成本 plans (adlabScene 1): qianchuan plan-create-overall-product run once per target, as a batch without --scene is plan-create-uni-product run once
per target: the same reads, the same page rules (its product picker check refuses a pair that ANY plan holds), the same request, the same read-back; nothing is added, changed or relaxed in what a target
checks or sends (what a READ does when the platform stumbles, and how the plan listings are read, are the options above). This command decides the order, the pace and the stop by the rules of "What a run
does" below, which are the same for both scenes (every argument is checked first; the account is resolved once; EVERY target is previewed first; a run goes on only if every target would be created — or,
with --skip-unpreviewable, if one would be, the others being left out; the targets are created one after another with --wait-between; the batch stops at the first target that is not a verified success —
a create or a pause not read back as made, ACCEPTED_UNVERIFIED included, a request that left differently from the one previewed, any anomaly, a wall (76), a lost login (77), another login than expected (79);
no write is retried and nothing is cleaned up; at most ${BATCH_CEILING} targets per run, up to ${BATCH_CEILING_MAX} with --max-targets) except the quota of step (2), which only the 全域 batch reads. What is the scene's:
  Targets. --agreement <file>: { "targets": [ { "name", "pairs": ["<productId>:<awemeUserId>", …] (or "product" with "aweme"), "bid", "budget", "roi", "start", "end", "qcpx", "aigc", "note" }, … ] }:
  each target is exactly what a target of plan-create-overall-product's --agreement is and is checked by that command's own rules ("products" is the key of a 全域 target and is refused; a plan with
  several pairs is a target of the plan file). --products-each <id>[,…] with --aweme <id>: ONE plan per product, each plan ONE pair (that product with that 抖音号); the common values are the flags of
  plan-create-overall-product of the same name with the same rules (--budget, --roi and --qcpx required; --start and --end both or neither; --aigc auto|on|off|omit; --bid custom, the only one — nobid
  is the 全域 batch's); --name-template as for the 全域 batch. Names distinct; the same pair (product:抖音号) in two targets is a usage error before anything is read — the second create would be refused
  by the single command's picker check anyway, but only after the first plan exists; whether the same product may sit in two 乘方 plans under different 抖音号 is that check's to say, per target, at its time.
  The batch does not refuse it up front: both targets are previewed first, the second target's check runs after the first plan exists, and what the platform does to the first plan (it may delete or pause a
  plan that excludes the new one) is seen only afterwards, by the single command's comparison of the six listings — the batch then stops at that target; a deletion by the platform cannot be undone, so a first
  real batch should use distinct products.
  The quota is NOT read (batch.quota says NOT_ASKED and why): the plan quota of this help is the 标准推广 quota, which is not shown to cover a 乘方 plan, and plan-create-overall-product reads no plan
  limit (its own notes say the 乘方 table's 新建 button is gated by one); the platform decides, target by target, and a refusal stops the batch where it happens.
  Cost: by default every target is the single command's WHOLE run — its reads of the six plan listings before the send and again after the create (the listings grow with every plan the account holds), so a
  batch of N targets reads them 2N times and takes about N times as long as one target (the result is large: --out writes it to a file); the previews of all targets run first, back to back, unpaced (--wait-between
  paces only the creates). What makes a long batch shorter and more tolerant, none of it touching the rule that a write is sent once and never repeated: (1) a total that lags behind its rows is NOT waited for
  when the rows are the rows that were expected — the rows the listing held before the send plus the plan just made (for the target after it: the rows the table ended the target before with); a listing with
  FEWER rows is the whole list only when its total agrees and the read ended by itself (a plan that is gone is then named at once; a full page never ends a read — the next page is asked, an empty one
  confirms the end — so a total that lags exactly at a multiple of 100 no longer hides the last plan), one with MORE keeps the old rule (complete when its total agrees); (2) --read-retries (2 by default here) asks a READ that failed with the platform's own
  stumble again — an HTTP 5xx, an empty answer, a lost answer, the business codes -1, 1604 and 2001; (3) --compare-listings per-batch reads the six listings once for the whole batch instead of twice per target
  (what it costs is in the option's text); (4) --skip-unpreviewable lets the batch go on without the targets whose preview does not pass (the quota of the 全域 batch is still read for every target).
  NOT RUN FOR REAL: none of these (2026-10-16: offline only, against the fake platform that holds the other tests of this command).
  A new 乘方 plan is created ON (the form has no paused option — inferred, never seen: both real creates were paused at once): --pause-after-create is RECOMMENDED here too — the single command's option,
  per target: the pause of exactly the plan the create's answer names, two writes per target, the batch stops unless both are verified. A plan the create's answer named that
  plan-create-overall-product reads back under another name (it prints no way back for it) is not called the target's plan: the block records no id for the target (the id the answer named is in the
  block as answerNamedAnotherPlan and is offered as a read, qianchuan campaign-detail --id <id>), its plan MAY exist and MAY BE ON (find it by its exact name with qianchuan uni-campaigns --scene all
  --view product), and the batch prints no pause or delete for the other plan. With --pause-after-create the pause has ALREADY gone to that other plan (the single command sends it for the id the answer
  names, before it can tell): the result then names that plan and the command that switches it on again — in anomalies, in wayBack.switchOn (qianchuan plan-switch --id <id> --to on, only for a plan that
  was on before this run), in the row target-<n>:pause-of-another-plan (the single command's own row: a pause that WAS verified — of the other plan) and in the [BATCH_STOPPED] line; the single command
  says it on stderr too ([PAUSED_OTHER_PLAN]). A create that deleted or changed another plan of the account (the single command compares the six plan listings from before the send with those after the
  create) stops the batch at that target, and anomalies name the plans (their ids and the fields that moved) — with --compare-listings per-batch there is no such comparison per target: the one comparison
  is made after the last create, the batch is then not VERIFIED, and the result's listingCheck and its anomalies name the plans.
  goOn.agreement is a plan file of this scene: run it again with --scene overall --agreement <file> and the options that are not about the targets. batch.scene says overall.
  Availability: previewable; built and tested offline against a fake platform (a preview, a run of several targets with and without --pause-after-create, every way a create and a pause can end, every stop,
  an interrupt). The batch of 商品乘方 plans ran for real (2026-10-12, VALIDATION sections 59 and 60): the compact form, two targets of one pair each, --pause-after-create; a plan file (--agreement) of two targets;
  a plan file with one target of two pairs — each created, paused and read back VERIFIED_SUCCESS, then deleted; and an interrupt (SIGINT) between two targets. NOT run for real: more than two
  targets, a batch that stops on a platform refusal, an interrupt while a create is in flight; and none of the additions of 2026-10-16 (read retries, a listing taken for complete by the count of its rows, --compare-listings
  per-batch, --skip-unpreviewable, --max-targets), which have only been built and tested offline (docs/VALIDATION.md section 63). What
  plan-create-overall-product has run for real is in its own help (the batch runs that command once per target and adds nothing to it).

What a run does, in order: (1) every argument is checked first — a problem is a usage error and nothing is made, read or sent; (2) the advertiser account is resolved once (--aavid, else the open 千川 tab;
several tabs on different accounts without --aavid is refused) and every target acts as that account — a tab moved to another account while the batch runs does not move the batch — and the account's
plan quota is read once; (3) EVERY target is previewed, one after another — the single command's whole preview, nothing sent; a preview that comes back with an exit code other than 0 is no create a run
would send, and one that comes back with 76, 77 or 79 ends the run where it is — and a preview stops here and shows them all; (4) a run with --execute goes on only if every target would be created and
the quota does not refuse the batch (with --skip-unpreviewable: if at least one would be, the others being left out and listed), otherwise NOTHING is sent and every reason is named ([BATCH_REFUSED], exit 1); (5) the targets are created one after another, with the pause between them: each is
the single command's own run — it reads and checks everything again, re-checks its pre-send guards just before ITS send, sends once and never retries, reads the plan back, and with --pause-after-create
pauses it at once and reads that back too; (6) the batch STOPS at the first target that is not a verified success — its create or its pause not read back as made, or the request that left not the one
that was previewed (sentAsDescribed false), or any anomaly in its run (the page may have sent the write twice …: the single command exits 0 for such a run and leaves the anomaly to whoever reads stderr,
but between two targets nobody reads, and the next target would repeat it): the targets after it are NOT_ATTEMPTED (nothing was sent for them), the exit code is non-zero and the overall verdict is never
VERIFIED (UNCERTAIN at best, even when every row of the last target reads VERIFIED_SUCCESS), and the result names what exists (the ids made so far and each plan's state), the plan that stopped it, what the
runs could not account for (anomalies, each with its target), the commands to clean up (wayBack) and the targets to go on with (goOn) — NOTHING IS CLEANED UP AUTOMATICALLY.
A wall (76), a lost login (77) and another login than the one expected (79) stop it at once — no read is sent after one, the batch's own final read of the listings included — and are its exit code. Exit 0 only when every target is a verified success.
The quota: ${QUOTA_BASIS}. It is read through the two requests of qianchuan quota and the batch is refused when they agree on the total, the total is not 0 and the targets outnumber what is left (total minus used);
a quota that cannot be read, or whose figures disagree, blocks nothing and is reported in batch.quota. Every target makes its own transport and, given --expect-shop-id / --expect-aavid, its own identity
check (and so does the batch once, before the first read). stderr lines of a target carry [<n>/<total>], and the notes the single command says for every plan alike (its evidence grade, what publishing does to other plans, what --pause-after-create is, that no identity check was asked) are said once. An interrupt between targets or inside one prints one
line with what the batch has made so far, what it did not attempt and the commands, next to the lines of the single command's own windows (the write base's snapshot, --pause-after-create's).
The result: one block per target (targets) with the single command's whole result in it, the roll-up rows (items: target-<n>, target-<n>:pause, and batch-listings with --compare-listings per-batch), batchSummary
(created, paused, notAttempted, stoppedAt, and skipped with --skip-unpreviewable), exists, wayBack, goOn (notAttempted, agreement, and skipped with skippedAgreement), batch (the ceiling, the quota, the targets that deliver
at once, and readRetries, skipUnpreviewable, compareListings when they apply), listingCheck (with --compare-listings per-batch: the plans made, where each is listed, the comparison, the reads, the reasons), anomalies (when a run could not account for something) and platformWrites (the sum). Page transport only; --transport http is refused. Restore: none — a create cannot be undone by
writing the other way; wayBack lists the pause and delete commands of the plans that exist.
Availability of --scene uni (the default): previewable; the execution path is verified offline against a fake platform and was run once on the real platform (2026-10-09, VALIDATION section 38): three targets of the compact form, 控成本, with
--pause-after-create — each created, paused and read back, then deleted with one plan-delete. Never run on the real platform: a plan file (--agreement), a batch of 放量 targets, a batch that stops (NOT_ATTEMPTED, goOn),
an interrupt. What each target does is what plan-create-uni-product does, which was run for real.
Availability of --scene overall: previewable; built and tested offline and run for real (2026-10-12, VALIDATION sections 59 and 60: two targets of one pair each with --pause-after-create, a plan file of two targets, a target of two pairs — all VERIFIED_SUCCESS, then deleted — and an interrupt between two targets) — the real run of 2026-10-09 above was a batch of 全域 plans and says nothing about it; not run for real: more than two targets, a stop on a platform refusal, an interrupt while a create is in flight; what plan-create-overall-product has run for real is in its own help.
`;

// ---------------------------------------------------------------------------------------------------------------------

/** The scenes of the command: uni (全域推广 · 推商品 plans, the default; what the command was before --scene existed) and overall (商品乘方 plans). */
export const SCENE_NAMES = Object.freeze(['uni', 'overall']);
export const DEFAULT_SCENE = 'uni';

/** The name of the scene of a run, from --scene: a usage error for any other value (nothing is made, read or sent), and the first thing run() looks at. */
export function sceneNameOf(opts) {
    const value = opts.scene;
    if (value === undefined) return DEFAULT_SCENE;
    if (!SCENE_NAMES.includes(value)) {
        throw usageError(`--scene must be uni (全域推广 · 推商品 plans, the default) or overall (商品乘方 plans; got "${String(value).slice(0, 40)}")`, 'Nothing was made, read or sent.');
    }
    return value;
}

/** --wait-between in milliseconds: seconds, a plain decimal, 0 to the most. */
export function waitBetweenMs(value) {
    if (value === undefined) return Math.round(WAIT_BETWEEN_DEFAULT_SECONDS * 1000);
    if (!/^\d+(\.\d+)?$/.test(String(value)) || Number(value) > WAIT_BETWEEN_MAX_SECONDS) {
        throw usageError(`--wait-between is a number of seconds from 0 to ${WAIT_BETWEEN_MAX_SECONDS} (got "${String(value).slice(0, 40)}")`);
    }
    return Math.round(Number(value) * 1000);
}

/**
 * How many times a READ that failed with the platform's own stumble (an HTTP 5xx, an empty answer, a business error such as the name check's -1 …) is asked again, from --read-retries: 0 to
 * READ_RETRIES_MAX, a plain whole number. The default is 2 for the batch of 商品乘方 plans (a bulk run was ended by one such answer, 2026-10-16) and 0 for the 全域 batch (what it always did). Reads only:
 * a write is never repeated (src/read-retry.mjs says what is retried and what never is).
 */
export function readRetriesOf(opts, scene) {
    const value = opts['read-retries'];
    if (value === undefined) return READ_RETRIES_DEFAULT[scene.name];
    if (!new RegExp(`^[0-${READ_RETRIES_MAX}]$`).test(String(value))) {
        throw usageError(`--read-retries is a whole number from 0 to ${READ_RETRIES_MAX} (got "${String(value).slice(0, 40)}")`, 'It is how many times a READ that failed with the platform\'s own stumble is asked again; a write is never repeated. Nothing was made, read or sent.');
    }
    return Number(value);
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
 * The same for the batch of 商品乘方 plans (`--scene overall`): the notes plan-create-overall-product says for EVERY plan alike and that say the same each time — its evidence grade, the three
 * things publishing a 乘方 plan does (the page's dialog and this command's guard, and that a new plan is created ON), what is not known of the request, what --pause-after-create is, that no
 * identity check was asked, that a create has no restore — and the three caveats that are the ACCOUNT's (its flags say the same at every plan). A note about one plan — its schedule, its timings, its
 * id, its ROI cap — is never in this list: two plans can have the same numbers. (test/qianchuan-create-batch-overall.test.mjs holds each pattern to a line a real run of the single command prints.)
 */
export const SAID_ONCE_OVERALL = Object.freeze([
    /^note: evidence grade /, /^note: Publishing a 商品乘方 plan can DELETE /, /^note: The page asks before 发布计划 /, /^note: A new plan is created ON /, /^note: not known: /,
    /^note: --pause-after-create is on: /, /^note: no identity check was requested /, /^note: an identity expectation was given, but /, /^note: restore is empty on purpose /,
    /^note: isAutoPullAwemeDefaultOn is true on this account: /, /^note: none of the seven tests the page makes before it works in the React 乘方 table is true on this account /,
    /^note: NotDeletedParentGray is true: /,
]);

/**
 * What differs between the two scenes; everything else in run() is ONE code path — the order, the pace, the stop, the interrupt, --out. `single` is the command a batch runs once per target,
 * `pauseKind` the kind of plan --pause-after-create is offered for, `planTargets` / `flagsOf` the planner of the scene's targets and the single command's flags for one of them, `words` the report's
 * words that are the scene's (create-batch-report.mjs), `saidOnce` the notes said once, `readsQuota` whether the batch reads the plan quota (a batch of 商品乘方 plans does not: create-batch-quota.mjs).
 */
const SCENES = Object.freeze({
    uni: Object.freeze({ name: 'uni', single, pauseKind: 'product', planTargets, flagsOf, words: UNI_WORDS, saidOnce: SAID_ONCE, readsQuota: true }),
    overall: Object.freeze({ name: 'overall', single: singleOverall, pauseKind: 'overall', planTargets: planOverallTargets, flagsOf: overallFlagsOf, words: OVERALL_WORDS, saidOnce: SAID_ONCE_OVERALL, readsQuota: false }),
});

/**
 * Runs `fn` as target `target` of `total`: its stderr lines say which target they are about — `[2/3]` goes after a leading `note:` or `[TAG]` (so a tag stays the first thing on its line and
 * a `note:` stays a note) — and a note of `saidOnce` that was said already (by an earlier target, or by this target's preview) is not said again. The note is put back whatever happens.
 */
async function asTarget(ctx, target, total, seen, saidOnce, fn) {
    const original = ctx.note;
    const mark = `[${target.n}/${total}]`;
    ctx.note = (message) => {
        const text = String(message);
        if (saidOnce.some((pattern) => pattern.test(text))) {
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
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The scene is the first: what a target is depends on it.
    const scene = SCENES[sceneNameOf(opts)];
    checkAccountOption(opts);
    const pauses = pauseRequested(opts, scene.pauseKind);
    const waitMs = waitBetweenMs(opts['wait-between']);
    const compare = compareListingsOf(opts, scene);
    // The whole run is one read-retry scope (src/read-retry.mjs): a READ of the batch or of any target that fails with the platform's own stumble is asked again after 2.5 s, 5 s … — told on stderr, counted in
    // batch.readRetries — and nothing else changes: every write is sent once, as before.
    const policy = readRetryPolicy({
        retries: readRetriesOf(opts, scene), pause: (ms) => (ctx.sleep ?? sleep)(ms),
        onRetry: ({ what, retry, of, waitMs: wait, code, httpStatus }) => ctx.note?.(`note: a read was asked again (${code}${httpStatus === null ? '' : ` HTTP ${httpStatus}`}; retry ${retry} of ${of}, after ${wait / 1000} s): ${oneLine(safeText(String(what)), 160)}`),
    });
    return withReadRetries(policy, () => runBatch(opts, ctx, { scene, pauses, waitMs, policy, compare }));
}

async function runBatch(opts, ctx, { scene, pauses, waitMs, policy, compare }) {
    const site = SITES.qianchuan;
    const { targets, counts, ceiling } = scene.planTargets(opts);
    const total = targets.length;
    const carried = Object.fromEntries(CARRIED.filter((key) => opts[key] !== undefined).map((key) => [key, opts[key]]));
    // a batch of 商品乘方 plans does not wait for the platform's total to catch up when the rows of a listing already are the rows it held before the send plus the plans made (see readListingsPatiently): the
    // single command reads the rows each listing held at the end of the target before it from `settle.baselineRows` and leaves the rows it found at the end of its own read-back in `settle.afterRows`
    const settle = scene.name === 'overall' && compare === 'per-target' ? { baselineRows: null, afterRows: null } : null;
    if (settle !== null) carried.settle = settle;
    const optsFor = (target) => ({ ...scene.flagsOf(target.raw), ...carried });
    const seen = new Set();

    // The batch's own transport: it checks --out first, refuses anything but the page, runs the identity check once, resolves the advertiser account and reads the quota. It is closed before the
    // first target is touched.
    const t = await makeWriteTransport(site, opts, ctx);
    let quota;
    let account;
    try {
        // The advertiser account is resolved ONCE, here (a usage error when the 千川 tabs are on several accounts and --aavid does not say which), and every target acts as that account: a tab the
        // operator moves to another account while the batch runs must not move the batch. (Each target's transport would otherwise read the tab again at its own turn — minutes later.)
        account = await qianchuanContext(t, opts);
        // (a --aavid of the caller was checked with the arguments; the tab's is read as it stands, and each target would refuse a value that is not digits as "--aavid must be digits", which
        // the caller never gave — so the batch says whose it is, before the quota and before any target)
        if (!/^\d+$/.test(String(account.aavid))) {
            throw usageError('the advertiser account of the open 千川 tab (the aavid of its URL) is not made of digits; nothing was sent', 'Open the account in 千川 (its URL carries ?aavid=<digits>) or pass --aavid <digits>.');
        }
        carried.aavid = account.aavid;
        quota = scene.readsQuota ? await quotaFor(t, account, total) : quotaNotAsked({ needed: total });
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
            const done = await asTarget(ctx, target, total, seen, scene.saidOnce, () => scene.single.run({ ...optsFor(target), execute: false }, ctx));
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
    // with --skip-unpreviewable the run goes on without the targets whose preview did not pass, provided one would be created and the quota does not refuse the batch
    const skipping = opts['skip-unpreviewable'] === true;
    const goesOn = skipping ? blocks.some((block) => block.status === STATUS.WOULD_CREATE) && !quota.blocks : clean;
    const batch = {
        ...(scene.name === DEFAULT_SCENE ? {} : { scene: scene.name }),
        targets: total, ceiling, sources: counts, pauseAfterCreate: pauses, waitBetweenSeconds: waitMs / 1000, quota, deliversAtOnce,
        ...(skipping ? { skipUnpreviewable: true } : {}),
        ...(compare === 'per-batch' ? { compareListings: 'per-batch' } : {}),
        ...(deliversAtOnce.length > 0 && !pauses ? { warning: `target(s) ${deliversAtOnce.join(', ')} have no future start: their plans deliver from the moment they exist, and nothing in this batch pauses them (--${PAUSE_OPTION} would)` } : {}),
    };

    // what the read-retry scope did so far (told only when it was on: a run with --read-retries 0 reads exactly as it always did)
    const retried = () => (policy.retries === 0 ? {} : { readRetries: { allowed: policy.retries, retried: policy.stats.retried, byCode: { ...policy.stats.byCode }, gaveUp: policy.stats.gaveUp } });

    // --- a preview stops here
    if (!opts.execute) {
        const errors = blocks.filter((block) => block.status === STATUS.PREVIEW_ERROR).length;
        if (!goesOn) {
            const refusedTargets = blocks.filter((b) => b.status !== STATUS.WOULD_CREATE).length;
            const why = [refusedTargets > 0 ? `${refusedTargets} target(s) would be refused` : null, quota.blocks ? 'the quota refuses the batch' : null].filter(Boolean).join(' and ');
            ctx.note?.(`[PREVIEW_BLOCKED] a run with --execute would send NOTHING: ${why} (see each target's blocked and the quota in batch.quota)`);
        } else if (!clean) {
            ctx.note?.(`[PREVIEW_SKIPS] a run with --execute would leave out ${blocks.filter((b) => b.status !== STATUS.WOULD_CREATE).length} target(s) whose preview does not pass (--skip-unpreviewable) and create ${blocks.filter((b) => b.status === STATUS.WOULD_CREATE).length}`);
        }
        const rows = itemsOf(blocks, { executed: false });
        const done = finishWrite({
            site, command: 'plan-create-batch', execute: opts.execute, ctx,
            run: { items: rows, summary: summarize(rows), executed: false, platformWrites: 0, anomalies: [], restore: [], stop: null },
            extra: {
                batch: { ...batch, ...retried() }, batchSummary: { ...batchSummaryOf(blocks, { executed: false }), executable: goesOn }, targets: blocks, exists: [], wayBack: null, goOn: null,
                note: `nothing was written; add --execute to create the ${total} plan(s) one after another (every target is previewed first, as above; a batch with a target that would be refused sends nothing). `
                    + 'Each target\'s block holds the single command\'s own preview.',
            },
        });
        return errors > 0 ? { ...done, exitCode: EXIT.FAILURE } : done;
    }

    // --- a real run that is refused before it sends anything
    const refuseBatch = (because, lineOf) => {
        const refused = blocks.map((block) => (block.status === STATUS.WOULD_CREATE ? { ...notAttemptedBlock(targets[block.n - 1], because), result: block.result } : block));
        ctx.note?.(lineOf(refused));
        const rows = itemsOf(refused, { executed: true });
        return finishWrite({
            site, command: 'plan-create-batch', execute: opts.execute, ctx,
            run: { items: rows, summary: summarize(rows), executed: Boolean(opts.execute), platformWrites: 0, anomalies: [], restore: [], stop: null },
            extra: {
                batch: { ...batch, ...retried() }, batchSummary: batchSummaryOf(refused, { executed: true }), targets: refused, exists: [], wayBack: null, goOn: null,
                note: 'NOTHING WAS SENT: the batch was refused before its first create; each target\'s block says what it would have done or why it would be refused. Fix the targets and run it again.',
            },
        });
    };
    if (!goesOn) {
        return refuseBatch(`the batch was refused before anything was sent (${quota.blocks && blocks.every((b) => b.status === STATUS.WOULD_CREATE) ? 'the quota refuses it' : 'a target would be refused'}); this target was previewed and not created`,
            (refused) => refusedLine(refused, quota));
    }

    // --- the targets whose preview did not pass are left out (--skip-unpreviewable), the others are created one after another
    const skippedBlocks = skipping ? blocks.filter((block) => block.status !== STATUS.WOULD_CREATE).map(skippedBlock) : [];
    const skippedByN = new Map(skippedBlocks.map((block) => [block.n, block]));
    const runTargets = targets.filter((target) => !skippedByN.has(target.n));
    // --- --compare-listings per-batch: the six plan listings, read ONCE before the first send (a listing not read to its end, a plan in two tables, or a read that fails — after its retries — refuses the batch:
    // nothing is sent; a wall, a lost login and another login end the run where they are, as in the previews)
    let baseline = null;
    if (compare === 'per-batch') {
        const tb = await makeWriteTransport(site, opts, ctx);
        let failure = null;
        try {
            baseline = await readBaseline(tb, account, { day: beijingDate(0) });
        } catch (err) {
            if (!(err instanceof DyError) || URGENT_EXITS.includes(err.exitCode) || err.exitCode === EXIT.USAGE) throw err;
            failure = err;
        } finally {
            tb.close();
        }
        const problem = failure !== null
            ? `the plan listings could not be read (${failure.code}: ${oneLine(safeText(String(failure.message ?? '')), 200)}); whether the creates delete or change another plan could not be seen afterwards, so nothing was sent`
            : baseline.problem;
        if (problem !== null) {
            return refuseBatch(`the batch was refused before anything was sent (the plan listings before the first send: ${problem}); this target was previewed and not created`,
                () => `[BATCH_REFUSED] nothing was sent: ${problem}. A batch whose comparison of the plan listings cannot be made is not started; run it again.`);
        }
        carried.listings = { baseline: baseline.snapshot };
    }
    // (said after the baseline passed: a batch the baseline refuses created nothing, and its left-out targets are told in the refusal)
    if (skippedBlocks.length > 0) ctx.note?.(skippedLine(skippedBlocks));
    if (baseline !== null) ctx.note?.(`note: --compare-listings per-batch: the six plan listings were read once (${listingsReport(baseline.snapshot).planCount} plans); every target reads back its own plan only, and the listings are read again and compared after the last create`);
    const made = [];
    const state = { phase: 'target', current: targets[0], last: 0, transportsFrom: (ctx.transports ?? []).length };
    const off = onInterrupt(({ write } = {}) => {
        const writeLeft = state.phase === 'target' && (ctx.transports ?? []).slice(state.transportsFrom).some(writeMayHaveLeft);
        const idle = state.phase === 'between' || state.phase === 'listings'; // no target is being read or sent: between two of them, or in the batch's one read of the listings after the last
        const phase = idle ? state.phase : (writeLeft ? 'in-flight' : 'preparing');
        const n = idle ? state.last : state.current.n;
        const line = interruptLine({
            phase, n, total, name: idle ? null : state.current.req.name,
            made: made.map((b) => ({ n: b.n, name: b.name, adId: b.adId ?? null, planState: b.planState ?? 'unknown' })),
            notAttempted: targets.filter((target) => target.n > n && !skippedByN.has(target.n)).map((target) => ({ n: target.n, name: target.req.name })), findPlan: scene.words.findPlan, retryWords: scene.words.interruptRetry,
        });
        try { (write ?? ((text) => process.stderr.write(text)))(line); } catch { /* the terminal is gone: a hook that says something does not throw out of it */ }
    });
    const sent = [];
    let stop = null;
    let urgent = null;
    let listingCheck = null;
    // a wall (76), a lost login (77) or another login than expected (79) met by a target — or by the batch's own read of the listings — ends the run: the exit code, and for the first two the `stop` that finishWrite says
    const urgentFrom = (err, requestSent, why = null) => {
        urgent = err.exitCode;
        if (err.exitCode === EXIT.RISK || err.exitCode === EXIT.AUTH) {
            stop = { kind: err.exitCode === EXIT.RISK ? 'wall' : 'login', requestSent, message: (why ?? oneLine(safeText(String(err.message ?? '')), 300)).replace(/^\[[A-Z_]+\]\s*/, '') };
        }
    };
    try {
        for (const target of runTargets) {
            // (the hook already reads 'between' here: it was set when the previous target was done)
            if (sent.length > 0 && waitMs > 0) await (ctx.sleep ?? sleep)(waitMs);
            state.phase = 'target';
            state.current = target;
            state.transportsFrom = (ctx.transports ?? []).length;
            let done = null;
            let thrown = null;
            try {
                done = await asTarget(ctx, target, total, seen, scene.saidOnce, () => scene.single.run({ ...optsFor(target), execute: opts.execute }, ctx));
            } catch (err) {
                thrown = err;
            }
            let block;
            if (thrown !== null) {
                const mayHaveLeft = (ctx.transports ?? []).slice(state.transportsFrom).some(writeMayHaveLeft);
                if (!(thrown instanceof DyError)) ctx.note?.(`[INTERNAL] ${thrown?.stack || thrown}`);
                block = failedBlock(target, thrown, { mayHaveLeft, mask: masker([...sent, ...made]) });
                if (thrown instanceof DyError && URGENT_EXITS.includes(thrown.exitCode)) urgentFrom(thrown, mayHaveLeft, block.why);
            } else {
                // (a run that returned a result carries its wall or lost login as `stop`, and finishWrite turns that into 76 / 77; only an error the run threw needs `urgent`)
                block = sentBlock(target, done, { pauses });
                if (block.status === STATUS.NOT_VERIFIED && block.stop) stop = { kind: block.stop.kind, requestSent: block.stop.requestSent, message: block.stop.message };
            }
            sent.push(block);
            if (settle !== null) {
                settle.baselineRows = block.createVerified === true ? settle.afterRows : null;
                settle.afterRows = null;
            }
            state.phase = 'between';
            state.last = target.n;
            if (block.createVerified === true) made.push(block);
            ctx.note?.(`note: [${target.n}/${total}] ${JSON.stringify(oneLine(target.req.name, 60))}: ${block.status}${block.adId ? ` (plan ${block.adId}, ${block.planState === 'off' ? 'paused' : block.planState === 'on' ? 'ON' : 'state unknown'})` : ''}${block.why ? ` — ${block.why}` : ''}`);
            if (block.status === STATUS.NOT_VERIFIED) break;
        }
        // --- the batch's ONE comparison of the plan listings (--compare-listings per-batch): after the last create — or after the stop —, for the plans that exist; NOT after a wall or a lost login, whether a target
        // threw it (`urgent`) or its run came back with it as its `stop`: nothing more is sent to a platform that has walled the run
        if (baseline !== null && urgent === null && stop === null) {
            const created = sent.filter((block) => block.planExists === true && /^[1-9]\d*$/.test(String(block.adId ?? ''))).map((block) => ({ n: block.n, adId: block.adId, name: block.name }));
            if (created.length > 0) {
                state.phase = 'listings';
                let tf = null;
                try {
                    tf = await makeWriteTransport(site, opts, ctx);
                    const got = await readFinal(tf, account, { day: beijingDate(0), ctx, baseline: baseline.snapshot, created });
                    listingCheck = got.check;
                    if (got.urgentExit !== null) urgentFrom(got.urgentError, false);
                } catch (err) {
                    // (readFinal does not throw: this is the transport's own refusal — another login than expected, a wall — and the batch still prints what it made)
                    if (!(err instanceof DyError)) ctx.note?.(`[INTERNAL] ${err?.stack || err}`);
                    if (err instanceof DyError && URGENT_EXITS.includes(err.exitCode)) urgentFrom(err, false);
                    listingCheck = notMadeCheck({ baseline: baseline.snapshot, created, code: typeof err?.code === 'string' ? err.code : 'ERROR' });
                } finally {
                    tf?.close();
                }
            }
        }
    } finally {
        off();
    }

    // --- what the batch leaves
    const stoppedAt = sent.find((block) => block.status === STATUS.NOT_VERIFIED) ?? null;
    const sentByN = new Map(sent.map((block) => [block.n, block]));
    const final = targets.map((target) => sentByN.get(target.n) ?? skippedByN.get(target.n)
        ?? notAttemptedBlock(target, `the batch stopped at target ${stoppedAt?.n ?? '?'} (${JSON.stringify(oneLine(stoppedAt?.name ?? '', 60))}), which is not a verified success`));
    const summary = batchSummaryOf(final, { executed: true, skipping, listingCheck });
    const exists = existsOf(final, scene.words);
    const wayBack = exists.length > 0 ? wayBackOf(exists) : null;
    const goOn = stoppedAt === null && skippedBlocks.length === 0 ? null : goOnOf(final, targets, scene.words);
    const rows = itemsOf(final, { executed: true });
    if (listingCheck !== null) rows.push(listingCheckRow(listingCheck));
    const platformWrites = final.reduce((n, block) => n + (block.platformWrites ?? 0), 0);
    if (listingCheck !== null) {
        const alarm = listingCheckAlarm(listingCheck);
        if (alarm !== null) ctx.note?.(alarm);
        const line = listingCheckLine(listingCheck);
        if (line !== null) ctx.note?.(line);
    }
    if (stoppedAt !== null) ctx.note?.(stoppedLine(final, summary, scene.words));
    else if (urgent === null) ctx.note?.(`note: batch done: ${summary.created} plan(s) created and read back${pauses ? `, ${summary.paused} read as paused` : ''}${skippedBlocks.length > 0 ? `, ${skippedBlocks.length} left out (--skip-unpreviewable: see goOn.skipped)` : ''}; the commands that undo them are in the result's wayBack`);
    const done = finishWrite({
        site, command: 'plan-create-batch', execute: opts.execute, ctx,
        // what a target's run could not account for (the request that left differed from the one previewed, the page may have sent it twice …) is the batch's too, with the target named; and the
        // verdict of the rows never reads kinder than the stop (rollUpOf): the exit code comes from it
        run: {
            items: rows, summary: rollUpOf(rows, { stopped: stoppedAt !== null || (listingCheck !== null && listingCheck.verified !== true) }), executed: Boolean(opts.execute), platformWrites,
            anomalies: [...anomaliesOf(final), ...(listingCheck === null || listingCheck.verified ? [] : listingCheck.unmet.map((unmet) => `batch: ${unmet}`))], restore: [], stop,
        },
        extra: { batch: { ...batch, ...retried() }, batchSummary: summary, ...(listingCheck === null ? {} : { listingCheck }), targets: final, exists, wayBack, goOn },
    });
    return urgent === null ? done : { ...done, exitCode: urgent };
}
