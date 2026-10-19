import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import * as single from '../src/commands/qianchuan/plan-create-overall-product.mjs';

// The help of `qianchuan plan-create-batch` says what `--scene overall` is, and says nothing that claims more than was done: the 乘方 BATCH was built and tested offline and has not run for real; what
// plan-create-overall-product has run for real is in its own help. The 全域 batch's help is what it was, with the option and the paragraph added. Every id, name and number here is made up.

const flat = batch.help.replace(/\s+/g, ' ');
/** The paragraph of --scene overall: from its heading to the line before "What a run does". */
const paragraph = () => {
    const start = batch.help.indexOf('--scene overall —');
    assert.ok(start > 0, 'the help has a --scene overall paragraph');
    const end = batch.help.indexOf('\nWhat a run does, in order:', start);
    assert.ok(end > start, 'and it comes before "What a run does"');
    return batch.help.slice(start, end);
};

test('the help still begins as it did and still says everything the 全域 batch is — and now has the --scene option and a paragraph for the other scene', () => {
    assert.match(batch.help.split('\n')[0], /^dy qianchuan plan-create-batch — .*\(WRITE: a preview unless --execute\)$/);
    assert.match(batch.help, /^  --scene uni\|overall /m);
    assert.match(flat, /--scene uni\|overall which plans: uni \(the default\) is 全域推广 · 推商品 plans — the batch this help describes, except where a paragraph says --scene overall; overall is 商品乘方 · 商品自选 · 控成本 plans,/);
    for (const phrase of [/--agreement <file>/, /--products-each <id>/, /--name-template <text>/, /NOT_ATTEMPTED/, /NOTHING IS CLEANED UP AUTOMATICALLY/, /Exit 0 only when every target is a verified success/, /was run once on the real platform/]) {
        assert.match(batch.help, phrase);
    }
    assert.doesNotMatch(batch.help, /execute\s*:/, 'no "execute:" in the text: the static scan of write commands reads it as an execute value');
});

test('the paragraph names what the scene is: plan-create-overall-product once per target, the same reads, rules, request and read-back — nothing added, changed or relaxed — under the same rules of order, pace and stop', () => {
    const text = paragraph().replace(/\s+/g, ' ');
    assert.match(text, /^--scene overall — a batch of 商品乘方 · 商品自选 · 控成本 plans \(adlabScene 1\): qianchuan plan-create-overall-product run once per target/);
    assert.match(text, /the same reads, the same page rules .* the same request, the same read-back; nothing is added, changed or relaxed/);
    assert.match(text, /every argument is checked first/);
    assert.match(text, /EVERY target is previewed first/);
    assert.match(text, /a run goes on only if every target would be created/);
    assert.match(text, /--wait-between/);
    assert.match(text, /stops at the first target that is not a verified success/);
    assert.match(text, /ACCEPTED_UNVERIFIED/);
    assert.match(text, /a wall \(76\), a lost login \(77\), another login than expected \(79\)/);
    assert.match(text, /no write is retried and nothing is cleaned up/);
    assert.match(text, /nothing is added, changed or relaxed in what a target checks or sends/, 'the claim is about what a target checks or sends: the options may change what a READ does and how the listings are read');
    assert.match(text, /at most 20 targets/);
});

test('the paragraph names the targets of the scene: the plan file by the 乘方 command\'s keys (pairs, or product with aweme), the compact form (one plan per product, each plan one pair with --aweme), the common flags, the rules across targets', () => {
    const text = paragraph().replace(/\s+/g, ' ');
    assert.match(text, /--agreement <file>: \{ "targets": \[ \{ "name", "pairs": \["<productId>:<awemeUserId>", …\] \(or "product" with "aweme"\), "bid", "budget", "roi", "start", "end", "qcpx", "aigc", "note" \}, … \] \}/);
    assert.match(text, /each target is exactly what a target of plan-create-overall-product's --agreement is and is checked by that command's own rules/);
    assert.match(text, /"products" is the key of a 全域 target and is refused/);
    assert.match(text, /a plan with several pairs is a target of the plan file/);
    assert.match(text, /--products-each <id>\[,…\] with --aweme <id>: ONE plan per product, each plan ONE pair \(that product with that 抖音号\)/);
    assert.match(text, /--budget, --roi and --qcpx required; --start and --end both or neither; --aigc auto\|on\|off\|omit; --bid custom, the only one/);
    assert.match(text, /Names distinct; the same pair \(product:抖音号\) in two targets is a usage error before anything is read/);
    assert.match(text, /whether the same product may sit in two 乘方 plans under different 抖音号 is that check's to say, per target, at its time/);
});

test('the paragraph says that no plan quota is read and why; that a 乘方 plan is created ON and --pause-after-create is recommended; what a plan the answer named under another name is; that goOn.agreement is run with --scene overall', () => {
    const text = paragraph().replace(/\s+/g, ' ');
    assert.match(text, /The quota is NOT read \(batch\.quota says NOT_ASKED and why\)/);
    assert.match(text, /标准推广 .* not shown to cover a 乘方 plan/);
    assert.match(text, /plan-create-overall-product reads no plan limit/);
    assert.match(text, /the platform decides, target by target, and a refusal stops the batch where it happens/);
    assert.match(text, /A new 乘方 plan is created ON \(the form has no paused option — inferred, never seen: both real creates were paused at once\): --pause-after-create is RECOMMENDED here too/);
    assert.match(text, /plan-create-overall-product reads no plan limit \(its own notes say the 乘方 table's 新建 button is gated by one\)/);
    assert.match(text, /two writes per target, the batch stops unless both are verified/);
    assert.match(text, /A plan the create's answer named that plan-create-overall-product reads back under another name \(it prints no way back for it\) is not called the target's plan/);
    assert.match(text, /find it by its exact name with qianchuan uni-campaigns --scene all --view product/);
    assert.match(text, /goOn\.agreement is a plan file of this scene: run it again with --scene overall --agreement <file>/);
    assert.match(text, /batch\.scene says overall/);
});

test('the paragraph is honest about what was done: built and tested offline and run for real ONCE (two targets of one pair each, section 59); what was not run is listed; what plan-create-overall-product ran for real is in its own help — and it claims nothing more', () => {
    const text = paragraph().replace(/\s+/g, ' ');
    assert.match(text, /Availability: previewable; built and tested offline against a fake platform/);
    assert.match(text, /The batch of 商品乘方 plans ran for real \(2026-10-12, VALIDATION sections 59 and 60\): the compact form, two targets of one pair each, --pause-after-create; a plan file \(--agreement\) of two targets; a plan file with one target of two pairs/);
    assert.match(text, /NOT run for real: more than two targets, a batch that stops on a platform refusal, an interrupt while a create is in flight/);
    assert.doesNotMatch(text, /has NOT been run on the real platform: not one target/);
    assert.match(text, /What plan-create-overall-product has run for real is in its own help \(the batch runs that command once per target and adds nothing to it\)/);
    // nothing in it borrows the 全域 batch's real run (docs/VALIDATION.md section 38) as evidence for this one
    assert.doesNotMatch(text, /three targets of the compact form/);
    assert.doesNotMatch(text, /verified (on|against) the real platform|ran for real (as a batch|with several)/i);
    // the 全域 part keeps saying what it said about its own real run — scoped to --scene uni (BR-4)
    assert.match(batch.help, /Availability of --scene uni \(the default\): previewable; the execution path is verified offline against a fake platform and was run once on the real platform \(2026-10-09, VALIDATION section 38\)/);
});

test('the help of the 乘方 command no longer says that the batch makes 全域 plans only: it says that plan-create-batch --scene overall runs it once per target, built offline and run for real once (section 59)', () => {
    assert.doesNotMatch(single.help, /plan-create-batch` makes 全域 plans only|plan-create-batch makes 全域 plans only/);
    const flatSingle = single.help.replace(/\s+/g, ' ');
    assert.match(flatSingle, /`qianchuan plan-create-batch --scene overall` runs this command once per target \(built and tested offline; the batch ran for real once on 2026-10-12, two targets of one pair each, docs\/VALIDATION\.md section 59\)/);
    const header = fs.readFileSync(new URL('../src/commands/qianchuan/plan-create-overall-product.mjs', import.meta.url), 'utf8').split('\n').slice(0, 60).join(' ');
    assert.doesNotMatch(header, /the batch \(`plan-create-batch` makes 全域 plans only\)/);
});

test('the file header of the batch says it serves two scenes and what the 乘方 one has run for real (one batch, section 59) and has not, and keeps the first twelve lines the 全域 header test reads', () => {
    const header = fs.readFileSync(new URL('../src/commands/qianchuan/plan-create-batch.mjs', import.meta.url), 'utf8').split('\n').slice(0, 60).join('\n');
    assert.match(header, /TWO SCENES/);
    assert.match(header, /--scene overall/);
    assert.match(header, /REAL batches \(docs\/VALIDATION\.md sections 59 and 60\): the compact form, two targets, one pair each, --pause-after-create/);
    assert.match(header, /NOT run on the real platform: a batch of more than two targets/);
    assert.doesNotMatch(header, /NOT run on the real platform: the batch of 商品乘方 plans/);
    assert.match(header, /ONCE on the real platform, the evening of the same day \(VALIDATION section 38\)/, 'the 全域 sentences are still there');
});

// ---- BR-4: what the first line and the Availability paragraph claim, and the sentence about the other plan -----------------------------------------------------------------------------------------

test('BR-4: the first line of the help names both scenes — a --scene overall run creates 商品乘方 plans, not only 全域 ones', () => {
    assert.equal(batch.help.split('\n')[0], 'dy qianchuan plan-create-batch — create 全域推广 · 推商品 plans (--scene uni, the default) or 商品乘方 plans (--scene overall) for many products, one plan per target, one after another (WRITE: a preview unless --execute)');
});

test('BR-4: the Availability paragraph at the end of the help is scoped to --scene uni (the real run of 2026-10-09 was a batch of 全域 plans) and is followed by a line for --scene overall that says what ran for real (one batch, section 59) and what did not — nothing in the help lets the 全域 real run stand for the 乘方 batch', () => {
    const tail = batch.help.slice(batch.help.lastIndexOf('Availability of --scene uni'));
    assert.ok(tail.startsWith('Availability of --scene uni (the default): previewable; the execution path is verified offline against a fake platform and was run once on the real platform (2026-10-09, VALIDATION section 38)'), tail.slice(0, 120));
    const flatTail = tail.replace(/\s+/g, ' ').trimEnd();
        assert.match(flatTail, /What each target does is what plan-create-uni-product does, which was run for real\. Availability of --scene overall: previewable; built and tested offline and run for real \(2026-10-12, VALIDATION sections 59 and 60: two targets of one pair each with --pause-after-create, a plan file of two targets, a target of two pairs — all VERIFIED_SUCCESS, then deleted — and an interrupt between two targets\) — the real run of 2026-10-09 above was a batch of 全域 plans and says nothing about it; not run for real: more than two targets, a stop on a platform refusal, an interrupt while a create is in flight; what plan-create-overall-product has run for real is in its own help\.$/);
    assert.equal((batch.help.match(/^Availability: /gm) ?? []).length, 0, 'no paragraph is headed with the unscoped word any more');
    assert.equal((batch.help.match(/Availability of --scene /g) ?? []).length, 2, 'the two at the end; the --scene overall paragraph has its own, scoped by where it stands');
    assert.match(paragraph(), /\n {2}Availability: previewable; built and tested offline against a fake platform/);
});

test('BR-4: the paragraph says what the batch does about a plan the answer named under another name, as the code does — the block keeps the id apart (answerNamedAnotherPlan), offers a read of it, prints no pause or delete for it, and with --pause-after-create names the plan the pause already went to and the command that switches it on again', () => {
    const text = paragraph().replace(/\s+/g, ' ');
    assert.doesNotMatch(text, /the target has no id in the result/);
    assert.doesNotMatch(text, /and no command is printed for the other plan/);
    assert.match(text, /the block records no id for the target \(the id the answer named is in the block as answerNamedAnotherPlan and is offered as a read, qianchuan campaign-detail --id <id>\)/);
    assert.match(text, /its plan MAY exist and MAY BE ON \(find it by its exact name with qianchuan uni-campaigns --scene all --view product\), and the batch prints no pause or delete for the other plan/);
    assert.match(text, /With --pause-after-create the pause has ALREADY gone to that other plan \(the single command sends it for the id the answer names, before it can tell\): the result then names that plan and the command that switches it on again/);
    assert.match(text, /in anomalies, in wayBack\.switchOn \(qianchuan plan-switch --id <id> --to on, only for a plan that was on before this run\), in the row target-<n>:pause-of-another-plan \(the single command's own row: a pause that WAS verified — of the other plan\) and in the \[BATCH_STOPPED\] line; the single command says it on stderr too \(\[PAUSED_OTHER_PLAN\]\)/);
});

test('BR-4: the paragraph says that a create that deleted or changed another plan of the account stops the batch and is named in anomalies (the ids, the fields that moved)', () => {
    const text = paragraph().replace(/\s+/g, ' ');
    assert.match(text, /A create that deleted or changed another plan of the account \(the single command compares the six plan listings from before the send with those after the create\) stops the batch at that target, and anomalies name the plans \(their ids and the fields that moved\)/);
});

// ---- BR-5: what a batch of 乘方 plans costs ---------------------------------------------------------------------------------------------------------------------------------------------------------

test('BR-5: the paragraph says what a 乘方 batch costs — by default every target is the single command\'s whole run (the six plan listings read before the send and again after the create: 2N reads for N targets); the previews of all targets run first, unpaced — and what makes a long batch shorter and more tolerant without touching the write-once rule, and that none of it has run for real', () => {
    const text = paragraph().replace(/\s+/g, ' ');
    assert.match(text, /Cost: by default every target is the single command's WHOLE run — its reads of the six plan listings before the send and again after the create \(the listings grow with every plan the account holds\), so a batch of N targets reads them 2N times and takes about N times as long as one target \(the result is large: --out writes it to a file\); the previews of all targets run first, back to back, unpaced \(--wait-between paces only the creates\)\./);
    // what makes it shorter and more tolerant, and that none of it is a repeat of a write
    assert.match(text, /none of it touching the rule that a write is sent once and never repeated: \(1\) a total that lags behind its rows is NOT waited for when the rows are the rows that were expected/);
    assert.match(text, /a listing with FEWER rows is the whole list only when its total agrees and the read ended by itself \(a plan that is gone is then named at once; a full page never ends a read — the next page is asked, an empty one confirms the end — so a total that lags exactly at a multiple of 100 no longer hides the last plan\), one with MORE keeps the old rule \(complete when its total agrees\)/);
    assert.match(text, /\(2\) --read-retries \(2 by default here\) asks a READ that failed with the platform's own stumble again — an HTTP 5xx, an empty answer, a lost answer, the business codes -1, 1604 and 2001; \(3\) --compare-listings per-batch reads the six listings once for the whole batch instead of twice per target/);
    assert.match(text, /\(4\) --skip-unpreviewable lets the batch go on without the targets whose preview does not pass \(the quota of the 全域 batch is still read for every target\)\./);
    assert.match(text, /NOT RUN FOR REAL: none of these \(2026-10-16: offline only/);
    // the numbers it states are the single command's own: its help says the same 87.5 seconds
    assert.match(single.help.replace(/\s+/g, ' '), /at most 8 reads, 87\.5 seconds of waiting/);
});

test('the help is honest about the reach of each option: what a stop does per target and per batch, the result keys the options add, and that the additions of 2026-10-16 have only been run offline', () => {
    const text = paragraph().replace(/\s+/g, ' ');
    assert.match(text, /with --compare-listings per-batch there is no such comparison per target: the one comparison is made after the last create, the batch is then not VERIFIED, and the result's listingCheck and its anomalies name the plans/);
    assert.match(text, /and none of the additions of 2026-10-16 \(read retries, a listing taken for complete by the count of its rows, --compare-listings per-batch, --skip-unpreviewable, --max-targets\), which have only been built and tested offline \(docs\/VALIDATION\.md section 63\)/);
    assert.match(flat, /the roll-up rows \(items: target-<n>, target-<n>:pause, and batch-listings with --compare-listings per-batch\), batchSummary \(created, paused, notAttempted, stoppedAt, and skipped with --skip-unpreviewable\)/);
    assert.match(flat, /goOn \(notAttempted, agreement, and skipped with skippedAgreement\), batch \(the ceiling, the quota, the targets that deliver at once, and readRetries, skipUnpreviewable, compareListings when they apply\), listingCheck/);
    assert.match(flat, /with --skip-unpreviewable: if at least one would be, the others being left out and listed/);
    assert.match(flat, /A wall \(76\), a lost login \(77\) and another login than the one expected \(79\) stop it at once — no read is sent after one, the batch's own final read of the listings included/);
    assert.match(flat, /In a preview batchSummary\.executable is true when a run with --execute would create at least one target, also when it would leave others out/);
    assert.match(flat, /per-target \(the default\) is what the batch always did: .* \(the read after a create waits up to 87\.5 s while the platform's total lags and the rows are not the rows expected — see Cost —/);
    assert.doesNotMatch(flat, /each read of up to 87\.5 s of waiting when the platform's total lags, and the listings grow/, 'the per-target read no longer always waits that long');
});

// ---- BR-6: one product under two 抖音号 ----------------------------------------------------------------------------------------------------------------------------------------------------------

test('BR-6: the paragraph says what the batch does about the same product under two 抖音号 — it does not refuse it up front, the second target\'s check runs after the first plan exists, what the platform does to the first plan is seen only afterwards and the batch then stops; distinct products for a first real batch', () => {
    const text = paragraph().replace(/\s+/g, ' ');
    assert.match(text, /whether the same product may sit in two 乘方 plans under different 抖音号 is that check's to say, per target, at its time\. The batch does not refuse it up front: both targets are previewed first, the second target's check runs after the first plan exists, and what the platform does to the first plan \(it may delete or pause a plan that excludes the new one\) is seen only afterwards, by the single command's comparison of the six listings — the batch then stops at that target; a deletion by the platform cannot be undone, so a first real batch should use distinct products\./);
});
