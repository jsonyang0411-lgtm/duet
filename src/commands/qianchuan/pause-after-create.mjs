// `--pause-after-create` of the three 千川 plan-create commands (plan-create-uni-product, plan-create-uni-live, plan-create-shop). Not a command: it exports no `run`.
//
// WHY. The platform has no "create paused": a plan is ON from the moment it exists. A real run (2026-10-08) made test plans and paused them with a second command about 25 seconds
// later; a plan that starts today, or a 全店托管 plan, could deliver (and spend) in that gap. The option moves the pause into the create command itself, to the earliest point the
// write base allows: the create is sent once as always; when ITS ANSWER names the new plan's adId, the pause for that one id is sent at once, once — before any read-back of the create —
// and only then is the plan read back (the pause's read: the switch must read off; the create's read: the requested values).
//
// WHAT IS SENT. Exactly what `qianchuan plan-switch --id <adId> --to off` sends for one plan (plan-switch.mjs: the plan table's own row switch, `xG(adId, false)`):
//   POST /ad/api/pmc/v1/batch_update_operation?aavid&gfversion   { objects: [{ objectID: <adId>, type: 1 }], optType: 2 }
// built with the same functions (bodyFor, planWriteParts, buildPlanWrite), answered with the same reader (parseOperationAnswer), read back with the same read (readPlanState). What plan-switch
// does BEFORE its write — it reads the plan, honours the platform's lock on the switch, compares with an approved value — is not done here: the plan was made a moment ago by this run, and
// the point is to not wait. A pause the platform refuses for a lock is a refused pause, and is reported as one.
//
// TWO RUNS OF THE WRITE BASE. The base sends ONE write request per run (write-plan.mjs), so the command runs it twice, one send each (as asset-upload-image does). The second run — the pause —
// is started from the `verify` hook of the first (the create): `verify` is called as soon as the create's answer is parsed, in the same turn of the event loop, and it is outside the create's
// send scope, so a run that writes may be started from it. The create's own read-back (the command's `verify` as it always was) runs after the pause run has returned. Because the pause's
// requests move the transport's request count, the base can no longer tell by that count whether the create's read-back asked the platform anything: verifyAfterPause checks it itself.
//
// THE RESULT SPEAKS FOR BOTH WRITES (combine): `items` are [the create, the pause], `platformWrites` counts both, `summary` is rolled up from both rows (VERIFIED only when both are verified; a
// pause that was not confirmed is never hidden behind a verified create), `stop`, `anomalies`, `notes` and `request` (the create's: the first write) are both runs'. `pauseAfterCreate` carries the
// rest: the pause's own request and verdict, what the read-back saw, the timings, and — when something is not right — the exact commands to read and pause the plan by hand.
//
// THE READ-BACK OF THE PAUSE is one read of the plan (plan-switch's readPlanState); while it still shows the switch ON it is read again after 2.5, 4 and 6 seconds (read-back.mjs: reads only, the pause is
// never sent again, and a refused pause is not waited for): a fresh plan's pause may not show at once, and an alarm that was only the platform's lag teaches nobody to read the real ones.
// THE LOUD LINES (stderr, and `pauseAfterCreate.warnings` in the result): [PLAN_IS_ON] (the pause was refused or never left, or the reads still show the switch ON), [PLAN_MAY_BE_ON] (not known: no plan id in the
// answer, a lost answer, a wall or a login problem, a read that could not be made) and [PAUSE_NOT_CLEAN] (the pause's answer was lost or unclear but a read shows the plan off: not "on", and not a success).
//
// WHEN THERE IS NOTHING TO PAUSE the result has no pause row: the create was not sent (blocked, refused before the send, a check before the send said no), or the platform REFUSED it and no
// read found a plan: a refusal is taken at the platform's word (NOT_NEEDED says "by its word"; the 推直播间 command makes no read that could show otherwise, and its status says so). A refusal
// that a read then CONTRADICTS — the command's own read after it (the plan list by name, the shop's config) finds a plan that carries the name this run sent, readable or not — is not "no
// plan was made": it is reported like a create whose answer named no plan (THE PLAN MAY BE ON, the found plan with its commands, the create worded as the refusal it was), and the found plan
// is not paused. When the create LEFT and the pause cannot follow — the answer carries no usable adId (none, only an orderId, a number that lost digits, a lost answer), a wall or a login page stopped the run — the
// pause row is a FAILED row that was not sent, THE PLAN MAY BE ON is said on stderr and in the result, and the commands to find and pause the plan are given. Nothing is ever retried, and a pause is
// never sent for a plan the create's answer did not name (a plan found afterwards by its name is reported, not paused).
//
// WHAT IT CANNOT PROMISE. The plan exists ON from the moment the platform makes it — somewhere inside the create request — until the pause lands. `timings` measure that at this tool with this
// machine's clock (injectable: ctx.now); the platform's own creation time and the moment delivery stopped are not read, and delivery in that time is not excluded. A read that shows the
// switch off shows the switch, not that no impression was served. WHERE A MARK IS TAKEN: "the pause was sent" is the clock at the hand-over to the transport — the page transport still prepares the
// request (its debugging session, the page's token step) before it leaves — so createAnswerToPauseAnsweredMs, taken when the answer is in, is the bound to rely on.
//
// THE PLATFORM'S WORDS reach stderr and the result only through wordsOf: the write base's rule first (safeText: a run of six or more digits is masked, except the plan's own id — an account or shop
// id that the platform repeats may not be shown), then ONE line of a terminal (control, escape and bidi characters become a space). That holds for every place an error or an answer becomes
// words here: how the create's send ended, how the pause's send ended, an error of the pause step, a defect of the report. (A row's detail and a run's stop message come out of the write base already
// masked by the same rule; they are only flattened.) The plan name is the caller's own text and is shown as given.
//
// WHICH PLAN KINDS. The pause request is plan-switch's, for a row of the 全域推广 plan table. plan-switch pauses 推商品 (marGoal 1) and 推直播间 (marGoal 2) rows, and the 全店托管 row (a marGoal 1 plan;
// the page's pause dialog has its own words for it). PAUSE_KINDS lists the kinds and what is known of each: the pause really ran on 控成本 and 放量 推商品 plans (2026-09-30, 2026-10-08), for the live and
// the shop kind it is the page's code and the offline tests only. A kind that is not in the list is refused with a usage error before anything is made or sent (pauseRequested).
//
// WHAT IS SAID WHILE IT WAITS. A read after the pause that still shows the plan ON is a loud line only when the reads are used up; at the FIRST such read one plain note says so at once (the plan is read
// again up to three times, after 2.5, 4 and 6 seconds, and the pause is not sent again), so that nobody sits in silence for twelve seconds with a plan that may be ON. A wall or a lost login at the pause
// ends the run there: nothing more is asked of the platform, and the advice says when the commands may be used (after the wall has cleared, or in the 千川 page itself).
//
// INTERRUPTS. From the moment the create is handed over until a read shows the plan off, a hook (src/interrupt.mjs) says on stderr what an interrupted process leaves behind: a plan that may exist
// and is ON, and that the pause which was to follow will not be sent — with the exact commands. It says it between the two writes too (a gap with nothing awaited in it: it cannot be hit by a signal,
// but the hook is open there all the same), while the pause is in flight (the write base prints its own generic line as well), and while the plan is not yet read as off. It prints only: no
// request, no read, no file.

import { usageError } from '../../errors.mjs';
import { onInterrupt } from '../../interrupt.mjs';
import { OUTCOME, makeItem, summarize } from '../../outcome.mjs';
import { runWritePlan, safeText, sendWrite, writeAttempts, writeMayHaveLeft } from '../../write-plan.mjs';
import { OPERATION_PATH, buildPlanWrite, parseOperationAnswer, planWriteParts } from './plan-common.mjs';
import { readPlanState } from './plan-state.mjs';
import { bodyFor, platformEffects as switchEffects } from './plan-switch.mjs';
import { patientVerify } from './read-back.mjs';

/** The name of the option, and the option table every create command spreads into its own. */
export const PAUSE_OPTION = 'pause-after-create';
export const PAUSE_OPTIONS = Object.freeze({ [PAUSE_OPTION]: { type: 'boolean' } });

/**
 * The plan kinds the pause applies to, and what is known of each. `lookup` is how a plan of the kind is found when the create's answer did not name it (read commands of this tool).
 * `readsByName`: whether the create command itself reads, after the create, for a plan that carries the name this run sent (the plan list; the shop's config) — the read that can show a plan the
 * platform made in spite of refusing the create, or without naming it. The 推直播间 command has none (no list request of that plan table was captured).
 */
export const PAUSE_KINDS = Object.freeze({
    product: Object.freeze({
        label: '全域推广 · 推商品', marGoal: 1, readsByName: true,
        evidence: 'plan-switch --to off was really run on 控成本 and 放量 推商品 plans made by this tool (2026-09-30, 2026-10-08) and read back off; this option sends the same request',
        lookup: 'qianchuan uni-campaigns --view product (both bid views)',
    }),
    live: Object.freeze({
        label: '全域推广 · 推直播间', marGoal: 2, readsByName: false,
        evidence: 'the plan table switches a live plan with the same request (plan-switch.mjs LIVE: the page\'s code and the offline tests); plan-switch --to off has never been run on a live plan, and neither has plan-create-uni-live; the read after the pause (plan-switch\'s readPlanState) needs adOptType and marGoal in the plan\'s detail, and no capture holds a live plan\'s detail: if it does not carry them that read fails and the run ends [PLAN_MAY_BE_ON] (exit 1) although the pause may have worked',
        lookup: 'qianchuan uni-live-campaigns (a live plan cannot be looked up by name here: no list request of that table was captured)',
    }),
    shop: Object.freeze({
        label: '全域推广 · 全店托管', marGoal: 1, readsByName: true,
        evidence: 'the plan table\'s row switch is the same request for a 全店托管 row (the page\'s pause dialog has its own words: it ends the automatic exploration of the whole shop); plan-switch --to off has never been run on one, and neither has plan-create-shop; the read after the pause (plan-switch\'s readPlanState) needs adOptType and marGoal in the plan\'s detail, which plan-create-shop\'s own read-back does not need: whether a real 全店托管 plan\'s detail carries them is not established, and if it does not that read fails and the run ends [PLAN_MAY_BE_ON] (exit 1) although the pause may have worked',
        lookup: 'qianchuan uni-campaigns --view shop',
    }),
});

/**
 * The plan kinds of the create commands that came after the first three (kept apart from PAUSE_KINDS, which the tests and the help of those three pin): a 商品乘方 plan
 * (plan-create-overall-product). The pause request is the same plan-switch sends for ONE plan — the 乘方 table's row switch (the React page's module 96551 `S`) sends exactly that body for one plan —
 * what differs is where the plan is found without an id (the 乘方 table: none of the four 全域 views lists it) and what has been run.
 */
export const EXTRA_PAUSE_KINDS = Object.freeze({
    overall: Object.freeze({
        label: '商品乘方 · 商品自选', marGoal: 1, readsByName: true,
        // The shape of this create's answer was seen TWICE (the real runs of 2026-10-10, docs/VALIDATION.md sections 49 and 51: the first answer's data held adId and orderId, the second named the plan's adId too), and the pause is sent for the adId it names before anything can
        // tell whether that is the plan this run made: the read after the pause therefore compares the plan's name with the name this run sent (`checksName`), and says loudly when they differ. The first three
        // kinds' answers have been seen many times; they do not compare.
        checksName: true,
        evidence: 'the 乘方 table\'s row switch is the request qianchuan plan-switch --to off sends for one plan (the React table\'s module 96551 `S`, overall-investigation.md V15; the Vue table\'s sends the same body); '
            + 'it was sent for a 乘方 plan TWICE, each time as the pause after a real run of plan-create-overall-product (2026-10-10, docs/VALIDATION.md sections 49 and 51): '
            + 'the first (07:43-07:47) was handed to the transport 4 ms after the create\'s answer, answered at +338 ms (VERIFIED_SUCCESS), the plan read OFF at +1560 ms; the second (15:38-15:42) 3 ms after the answer, answered at +467 ms (VERIFIED_SUCCESS), the plan read OFF at +1699 ms; '
            + 'the command plan-switch itself ran for real on a 乘方 plan on 2026-10-11 (section 57: --to on and --to off on a test plan whose start lay two weeks ahead, both VERIFIED_SUCCESS; before that its request had gone out only as the pause after a create, sections 49 and 51); '
            + 'the read after the pause (plan-switch\'s readPlanState) needs adOptType and marGoal in the plan\'s detail, which the ad-detail-plus of a 乘方 plan carries (section 44: the conversion commands read it)',
        lookup: 'qianchuan uni-campaigns --scene overall --view product (the 商品乘方 table: a 乘方 plan is in none of the four 全域 views)',
    }),
});

/** The words of a plan kind: PAUSE_KINDS' or EXTRA_PAUSE_KINDS'; undefined for a kind nobody knows. */
const supportOf = (kind) => (Object.hasOwn(PAUSE_KINDS, kind) ? PAUSE_KINDS[kind] : Object.hasOwn(EXTRA_PAUSE_KINDS, kind) ? EXTRA_PAUSE_KINDS[kind] : undefined);

/** Whether the option is on for this run; a usage error (nothing made, nothing sent) when it is on for a plan kind plan-switch has no pause for, or the option was given a value. */
export function pauseRequested(opts, kind) {
    const given = opts?.[PAUSE_OPTION];
    if (given === undefined || given === false) return false;
    if (given !== true) throw usageError(`--${PAUSE_OPTION} is a flag (it takes no value)`);
    if (supportOf(kind) === undefined) {
        throw usageError(`--${PAUSE_OPTION} is not offered for this kind of plan (${String(kind).slice(0, 40)}): the pause it sends is qianchuan plan-switch's, and plan-switch pauses only ${Object.keys(PAUSE_KINDS).join(', ')} plans of the 全域推广 plan table`,
            'Nothing was made or sent. Run the create without the option and pause the plan with its own command.');
    }
    return true;
}

/** The two commands that matter when a plan may be ON: pause it, and read it. They are the ones the create commands print as their way back. */
export const switchOff = (id) => `qianchuan plan-switch --id ${id} --to off`;
export const switchOn = (id) => `qianchuan plan-switch --id ${id} --to on`;
export const readPlan = (id) => `qianchuan campaign-detail --id ${id}`;

export const PAUSE_OPTION_HELP = `  --${PAUSE_OPTION}  the plan is ON the moment the platform makes it. With this option the run sends a SECOND write at once when the create's answer names the new
                       plan: the pause of exactly that plan (the request qianchuan plan-switch --to off sends), before any read-back of the create; then it reads the plan back
                       (the requested values, and the switch reading off). See --${PAUSE_OPTION} below; a preview shows both requests
`;

export const PAUSE_HELP = `
--${PAUSE_OPTION}: two writes, one command. The platform has no create-paused: a plan is ON from the moment it exists, so a plan that starts today, or a 全店托管 plan, can deliver
(and spend) before a second command pauses it. With the option the create is sent once as usual; when ITS ANSWER names the new plan's adId, the pause for that one id (POST
/ad/api/pmc/v1/batch_update_operation { objects: [{ objectID, type: 1 }], optType: 2 } — exactly the request qianchuan plan-switch --id <adId> --to off sends) is sent at once, once, BEFORE any read-back of
the create. Then the plan is read back: the pause's read (the switch must read off; while it still reads on it is read again after 2.5, 4 and 6 seconds — reads only, the pause is never sent again — and a note on
stderr says so at the first read that still shows it on) and the create's (the requested values). The result has both writes (items: the create, then the pause;
platformWrites 2) with their own verdicts, and pauseAfterCreate.timings — the milliseconds from the create's answer to the pause being handed to the transport (the request leaves a little later: the page transport
prepares it first), to its answer (the bound to rely on) and to the read that shows the plan off, measured at this tool with this machine's clock. The overall verdict is VERIFIED only when both writes are verified
(exit 0); anything else exits non-zero (1; 76 / 77 at a wall or a lost login), and exit 1 is not only "the plan is on": read pauseAfterCreate.planState (off / on / unknown / no-plan) and the loud lines.
What it cannot promise: the plan exists ON from the moment the platform makes it — somewhere inside the create request — until the pause lands. The tool reads neither the platform's creation time nor the
moment delivery stopped, and delivery in that time is not excluded; a read that shows the switch off shows the switch, not that no impression was served. A plan whose start lies in the future is expected to be held by
the platform's own schedule — which this option neither relies on nor checks.
Before the pause nothing is read or checked: the pause is sent WITHOUT first reading the plan and without honouring the platform's lock on its switch (qianchuan plan-switch does both before it writes) — a lock shows up as a refused
pause. The request is the one plan-switch sends, and that really ran on 控成本 and 放量 推商品 plans; for 推直播间 and 全店托管 plans it rests on the page's code and offline tests only (the result's
pauseAfterCreate.evidence says so again). A create followed at once by this pause ran for real twice, on 2026-10-09 (docs/VALIDATION.md sections 35 and 37): 控成本 推商品 plans with a start in the future, both writes
VERIFIED_SUCCESS each time, the switch read back off; for a plan that starts at once, a 放量 plan and the other two kinds it has not.
When it goes wrong nothing is retried and the run says so loudly (stderr [PLAN_IS_ON] / [PLAN_MAY_BE_ON], the same words in the result's pauseAfterCreate, exit 1): the create's answer names no plan id
(the pause cannot be sent: THE PLAN MAY BE ON — find the plan by its name and pause it with qianchuan plan-switch --id <its id> --to off); the pause is refused or its answer is lost (THE PLAN IS ON / MAY BE
ON, with the exact plan-switch command); the read made after the pause still shows the switch on. When the pause's answer is lost or unclear but the read made after it shows the plan off, the plan is
not said to be on: [PAUSE_NOT_CLEAN] says that this write is not verified (exit 1). The pause is a pause, not a delete (the result's platformEffects says what the page warns of). A signal
while the plan may be ON prints one more line that says so. A pause is never sent for a plan the create's answer did not name.
A wall or a lost login at the pause ends the run there: nothing more is asked of the platform and the create is not read back (exit 76 / 77, THE PLAN MAY BE ON).
A create the platform REFUSES is taken at its word: no pause is sent and nothing loud is said (pauseAfterCreate.status NOT_NEEDED) — unless the command's own read after the refusal finds a plan that carries the
name this run sent (plan-create-uni-product: the plan list; plan-create-shop: the shop's config): that is reported like a create whose answer named no plan (THE PLAN MAY BE ON, the plan's id and its commands) and
is not paused. plan-create-uni-live makes no such read: a plan the platform made in spite of refusing it would not be noticed there, as it is not without the option.
Offered for the plan kinds qianchuan plan-switch pauses (推商品, 推直播间, 全店托管); the pause goes over the same account, session and page tab as the create.
`;

// ---------------------------------------------------------------------------------------------------------------------
// The words of the interrupt line

/**
 * The line an interrupt prints while the plan may be ON (one line, its only line break the last character): what is known, that the pause which was to follow will not be sent by this
 * process, and the commands that settle it. Only fixed words, the plan id (digits) and the commands — no request, header, cookie, token or page text. `phase` is one of
 * 'create-in-flight' | 'create-no-id' | 'created' | 'pause-in-flight' | 'pause-not-confirmed'; `lookup` is how the kind's plan is found without an id. null for any other phase.
 */
export function interruptLine({ phase, adId = null, lookup = '' }) {
    const head = `[INTERRUPTED] --${PAUSE_OPTION}: `;
    const nothing = ' This tool made no retry; do NOT create again before looking.';
    const settle = (id) => `${readPlan(id)} reads it; if it reads on, ${switchOff(id)} pauses it.`;
    switch (phase) {
        case 'create-in-flight':
            return `${head}the create request of this run was in flight: if the platform applied it, the plan EXISTS and is ON, and the pause that this run was to send after the create's answer will NOT be sent by this process. `
                + `Find the plan this run made (${lookup}) and pause it by hand: ${switchOff('<its id>')}.${nothing}\n`;
        case 'create-no-id':
            return `${head}the create request of this run was sent and its answer names no plan id this run could use, so NO pause was sent: THE PLAN MAY BE ON. `
                + `Find it by the name this run sent (${lookup}) and pause it by hand: ${switchOff('<its id>')}.${nothing}\n`;
        case 'created':
            return `${head}plan ${adId} WAS CREATED (the create was answered) and its pause has not been handed to the platform; this process is stopping, so it will NOT be sent: THE PLAN IS ON. ${settle(adId)}${nothing}\n`;
        case 'pause-in-flight':
            return `${head}plan ${adId} was created and its pause request was in flight; it may or may not have been applied: THE PLAN MAY BE ON. ${settle(adId)}${nothing}\n`;
        case 'pause-not-confirmed':
            return `${head}plan ${adId} was created and its pause was sent, but no read has shown the plan OFF yet: THE PLAN MAY BE ON. ${settle(adId)}${nothing}\n`;
        default:
            return null;
    }
}

/** A text for ONE line of a terminal: control and format characters become a space, the ends are trimmed, long text is cut. */
const oneLine = (value, max = 120) => {
    const flat = String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
    const chars = [...flat];
    return chars.length > max ? `${chars.slice(0, max).join('')}…` : flat;
};

/**
 * Words that came from the platform — or from an error that may repeat them — as ONE line of a terminal: the write base's rule first (safeText: a run of six or more digits is masked, except the ids in
 * `keepIds` — the plan's own id may be shown, an account or shop id that the platform repeats may not), then flattened and cut. The only way an error's message or an answer's words get into a loud
 * line, a reason, a pause row or a note of this module. (The plan name is the caller's own text: oneLine alone. A row's `detail` and a run's `stop.message` come out of the write base already masked by the
 * same rule; they are only flattened here.)
 */
const wordsOf = (value, keepIds = [], max = 200) => oneLine(safeText(value, keepIds), max);

/** The elapsed milliseconds between two marks, or null when either is missing. */
const span = (from, to) => (Number.isFinite(from) && Number.isFinite(to) ? to - from : null);

/** The transport's own count of the requests it handed to the network, or null when it keeps none. */
const requestsOf = (t) => (Number.isInteger(t?.requests) && t.requests >= 0 ? t.requests : null);

// ---------------------------------------------------------------------------------------------------------------------
// The controller of one run

/**
 * The state and the steps of `--pause-after-create` for ONE run of a create command; the command makes it only when the option is on.
 * @param {object} p
 * @param {object} p.t        the write transport of the run (makeWriteTransport's), through which the pause is sent and read back
 * @param {object} p.site     SITES.qianchuan
 * @param {object} p.account  the account context the create used (`aavid`, `gfversion`)
 * @param {object} p.ctx      the command's ctx (`note`, `now`)
 * @param {boolean|undefined} p.execute  the command's `execute` option as the operator gave it: the pause run is as executed as the create run
 * @param {string} p.kind     a key of PAUSE_KINDS
 * @param {{adId: string|null}} p.created  the object the command's parse fills with the ids the create's answer names (the lookup by name fills it too)
 * @param {function} p.idsOf  (answer data) => { adId, orderId, named, imprecise } — the command's own reading of the ids of an answer (createdIds)
 * @param {string} p.planKey  the create's synthetic target key
 * @param {string} p.name     the name the plan was asked to have (for the advice when the answer names no id)
 */
export function makePauseAfterCreate({ t, site, account, ctx, execute, kind, created, idsOf, planKey, name }) {
    const support = supportOf(kind);
    if (support === undefined) throw new TypeError(`makePauseAfterCreate: no plan kind ${String(kind).slice(0, 40)}`);
    const clock = typeof ctx?.now === 'function' ? ctx.now : Date.now;
    // what is said on stderr cannot be allowed to cost a result: a terminal that is gone does not throw out of a write that has been made
    const say = (line) => { try { ctx?.note?.(line); } catch { /* the terminal is gone */ } };
    const pauseKey = `${planKey}:pause`;
    const PLACEHOLDER_ID = '<the adId the create answers with>';
    const UNREAD = '(on: a new plan starts on; not read before the pause)';
    const UNREAL_READ = 'the create\'s read-back handed rows back without asking the platform anything, so they were not used';

    // what happened, in the order it happens
    const marks = { createSentAt: null, createAnsweredAt: null, pauseSentAt: null, pauseAnsweredAt: null, shownOffAt: null };
    let answer = null;        // the ids the create's ANSWER named (idsOf of its data); null when it gave no answer
    let createFailure = null; // how the create's send failed: { kind, sent, stop, message }; null when it did not
    let said = false;         // the pause step said what is wrong with the plan on stderr already
    let pauseRun = null;      // the write base's result of the pause run
    let pauseFailure = null;  // how the pause's send failed: { kind, sent, stop, message } (the platform's own words for a refusal); null when it did not
    let pauseError = null;    // an error that ended the pause step without a result
    let observed = null;      // what the pause's read-back saw: { switch, adOptType, name } (the name only a kind with `checksName` looks at)
    let readsMade = 0;        // how many reads of the plan the pause's read-back completed (a read that still shows the switch on is repeated: reads only)
    let refusedByName = false; // the pause's answer was a success as a whole but named the plan as refused
    /** The platform said no to the pause (a refusal, or a refusal by name inside a good answer): nothing was applied, and a read-back is not waited for. */
    const pauseRefused = () => pauseFailure?.kind === 'refused' || refusedByName;
    let readSkipped = false;  // the create's read-back was not made (the pause met a wall or a login problem)
    let readUnreal = false;   // the create's read-back handed rows back without asking the platform anything: they were not used
    let assessed = null;      // the judgement of the pause (see assess)
    const warnings = [];      // the loud lines said on stderr; they are in the result too

    // ---- the interrupt window ------------------------------------------------------------------------------------------------
    let phase = null;
    let adIdNow = null;
    let unregister = null;
    const openWindow = () => {
        if (unregister !== null) return;
        unregister = onInterrupt(({ write } = {}) => {
            const line = interruptLine({ phase, adId: adIdNow, lookup: support.lookup });
            if (line === null) return;
            try { (write ?? ((text) => process.stderr.write(text)))(line); } catch { /* the terminal is gone: a hook that says something does not throw out of it */ }
        });
    };
    const closeWindow = () => {
        phase = null;
        if (unregister !== null) { unregister(); unregister = null; }
    };
    const enter = (next, id = null) => { phase = next; adIdNow = id; };

    const loud = (tag, text) => {
        const line = `[${tag}] --${PAUSE_OPTION}: ${text}`;
        warnings.push(line);
        say(line);
    };

    // ---- the create's send ---------------------------------------------------------------------------------------------------
    /**
     * Wraps the create's send(): marks the clock, keeps the window open while the plan may exist, and hands back the very answer sendWrite gave (or throws the very error). The window opens
     * in the turn the request is handed over, and a refusal that proves nothing left (or the platform's own "no") closes it again in the same turn.
     */
    const guardSend = (sendCreate) => async () => {
        marks.createSentAt = clock();
        openWindow();
        enter('create-in-flight');
        let sent;
        try {
            sent = await sendCreate();
        } catch (err) {
            createFailure = { kind: err?.kind ?? null, sent: err?.sent ?? null, stop: err?.stop ?? null, message: wordsOf(err?.message ?? err) };
            if (err?.kind === 'refused' || err?.sent === false || !writeMayHaveLeft(t)) closeWindow();
            else enter('create-no-id');
            throw err;
        }
        try {
            answer = idsOf(sent?.data);
        } catch {
            answer = null; // an answer that cannot be read names no plan
        }
        if (answer !== null && answer.adId !== null) enter('created', answer.adId);
        else enter('create-no-id');
        marks.createAnsweredAt = clock();
        return sent;
    };

    // ---- the pause --------------------------------------------------------------------------------------------------------------
    const pauseParts = (id) => planWriteParts(account, OPERATION_PATH, bodyFor([id], 'off'));

    /** The plan of the pause run. Its current value is not a value: the plan is not read before the pause (nothing waits); the platform starts a new plan on. */
    const pausePlan = (id, over = {}) => ({ id, current: UNREAD, desired: 'off', noChange: false, idInRequest: true, ...over });

    const sendPause = (id) => async () => {
        const request = buildPlanWrite(pauseParts(id)); // built first: a request that cannot be built has not been handed over
        marks.pauseSentAt = clock();
        enter('pause-in-flight', id);
        try {
            const answered = await sendWrite(t, site, request);
            marks.pauseAnsweredAt = clock();
            enter('pause-not-confirmed', id);
            refusedByName = Array.isArray(answered?.data?.results) && answered.data.results.some((row) => row?.flag === false);
            return answered;
        } catch (err) {
            pauseFailure = { kind: err?.kind ?? null, sent: err?.sent ?? null, stop: err?.stop ?? null, message: wordsOf(err?.message ?? err, [id]) };
            if (err?.sent === false) {
                marks.pauseSentAt = null; // refused before the transport was asked: it was not sent
                enter('created', id);
            } else {
                marks.pauseAnsweredAt = clock();
                enter('pause-not-confirmed', id);
            }
            throw err;
        }
    };

    const runPause = (id) => runWritePlan({
        execute, plans: [pausePlan(id)], idKind: 'adId', endpointName: 'batch_update_operation (pause after create)', attempts: () => writeAttempts(t),
        describeRequest: () => pauseParts(id),
        send: sendPause(id),
        parse: parseOperationAnswer,
        // The read-back is one read; while it still shows the switch ON it is repeated after 2.5, 4 and 6 seconds (read-back.mjs: reads only, the pause is never sent again; a refused pause
        // is not waited for). A fresh plan's pause may not show at once, and an alarm that was only the platform's lag teaches nobody to read the real ones.
        verify: patientVerify(async () => {
            const state = await readPlanState(t, account, id);
            readsMade += 1;
            observed = { switch: state.switch, adOptType: state.adOptType, name: state.name };
            if (state.switch === 'off') marks.shownOffAt = clock();
            else if (state.switch === 'on' && readsMade === 1 && !pauseRefused()) {
                // the reads that follow take up to twelve seconds: said now, as a note, so that nobody sits in silence with a plan that may be ON (the loud line comes when the reads are used up)
                say(`note: --${PAUSE_OPTION}: the read made right after the pause still shows plan ${id} ON (a read can lag); it is read again up to three times, after 2.5, 4 and 6 seconds — the pause is not sent again.`);
            }
            return new Map([[id, state]]);
        }, (plan, row) => row?.switch === 'on', { pause: ctx?.sleep, refused: pauseRefused }),
        readValue: (row) => row.switch,
        restorable: true, maxTargets: 1,
    });

    /** Whether the plan the pause went to carries another name than the one this run sent — asked only for a kind that checks names, and only when the detail carries a name. */
    const namedOther = () => support.checksName === true && typeof observed?.name === 'string' && observed.name !== name;

    /** Why the answer gave no plan id this run can use, in words. */
    const noIdWhy = () => {
        if (answer === null) {
            if (createFailure === null) return 'the create gave no answer';
            // a refusal IS an answer: the platform said no (a lost or unreadable one is the "no answer")
            return createFailure.kind === 'refused' ? `the platform refused it (${createFailure.message})` : `the create gave no answer (${createFailure.message})`;
        }
        if (answer.imprecise) return 'the answer names the adId as a number too large to be read exactly';
        if (answer.named) return 'the answer names an orderId but no adId';
        return 'the answer names neither an adId nor an orderId';
    };
    const findAdvice = () => `Find it by the name this run sent (${JSON.stringify(oneLine(name, 80))}): read ${support.lookup}; pause it by hand: ${switchOff('<its id>')}`;
    const stopWords = (stop) => `a ${stop.kind === 'wall' ? 'verification / rate-limit wall' : 'lost login'} (${oneLine(stop.message, 160)})`;

    /** What the plan is, from the pause run: { planState: 'off' | 'on' | 'unknown', status, loud: null | { tag, text } }. */
    const assess = (id) => {
        const cmds = `Read it with ${readPlan(id)}; pause it by hand if it reads on: ${switchOff(id)}. Nothing was retried; the plan exists, so do NOT run the create again.`;
        if (pauseRun === null) {
            return { planState: 'unknown', status: 'error', loud: { tag: 'PLAN_MAY_BE_ON', text: `plan ${id} was created, but the pause step ended with an error before it had a result (${wordsOf(pauseError?.message ?? pauseError, [id])}); the pause request may or may not have left. THE PLAN MAY BE ON. ${cmds}` } };
        }
        const item = pauseRun.items[0];
        if (pauseRun.stop) {
            // "stop sending requests" and then the commands that send them would contradict each other: the commands are for when the stop is over (or for the 千川 page itself)
            const when = pauseRun.stop.kind === 'wall' ? 'When the wall has cleared' : 'When you are logged in again';
            return {
                planState: 'unknown', status: 'stopped',
                loud: { tag: 'PLAN_MAY_BE_ON', text: `plan ${id} was created, and the pause met ${stopWords(pauseRun.stop)}; whether it was applied is not known. THE PLAN MAY BE ON. Stop sending requests to this platform now — this tool sends none after the pause. ${when} (or in the 千川 page itself) read the plan with ${readPlan(id)} and pause it by hand if it reads on: ${switchOff(id)}. Nothing was retried; the plan exists, so do NOT run the create again.` },
            };
        }
        switch (item.outcome) {
            case OUTCOME.VERIFIED_SUCCESS:
                return { planState: 'off', status: 'paused', loud: null };
            case OUTCOME.OBSERVED_DESIRED_STATE:
                // the answer was not a clean acknowledgement (lost, unreadable, naming another plan) but a read shows the plan off: not a success, and not said to be on
                return {
                    planState: 'off', status: 'paused-observed',
                    loud: { tag: 'PAUSE_NOT_CLEAN', text: `plan ${id} was created and the pause was sent, but its answer was not a clean acknowledgement (${oneLine(pauseFailure !== null ? pauseFailure.message : item.detail, 200)}); a read made right after shows the plan OFF, so it is off as far as that read can tell — but this write is NOT verified (exit 1). Read it again with ${readPlan(id)} before relying on it, and pause it by hand if it reads on: ${switchOff(id)}. Nothing was retried.` },
                };
            case OUTCOME.FAILED: {
                // the platform's own words: the error the send ended with, or — for a refusal by name inside a good answer — the row's
                const words = oneLine(pauseFailure !== null ? pauseFailure.message : item.detail, 200);
                if (item.notSent === true) {
                    return { planState: 'on', status: 'not-sent', loud: { tag: 'PLAN_IS_ON', text: `plan ${id} was created, but the pause request was NOT sent (${words}). THE PLAN IS ON. Pause it by hand: ${switchOff(id)}. Nothing was retried; the plan exists, so do NOT run the create again.` } };
                }
                const after = span(marks.createAnsweredAt, marks.pauseAnsweredAt);
                return { planState: 'on', status: 'refused', loud: { tag: 'PLAN_IS_ON', text: `plan ${id} was created and the platform REFUSED the pause${after === null ? '' : `, ${after} ms after the create's answer`} (${words}). THE PLAN IS ON. Pause it by hand: ${switchOff(id)}. Nothing was retried; the plan exists, so do NOT run the create again.` } };
            }
            case OUTCOME.ACCEPTED_UNVERIFIED:
                if (observed?.switch === 'on') {
                    return { planState: 'on', status: 'reads-on', loud: { tag: 'PLAN_IS_ON', text: `plan ${id} was created and the platform acknowledged the pause, but ${readsMade > 1 ? `the ${readsMade} reads made after it (over several seconds)` : 'the read made right after it'} still ${readsMade > 1 ? 'show' : 'shows'} the switch ON. THE PLAN IS ON as far as ${readsMade > 1 ? 'those reads' : 'that read'} can tell (reads can lag: read it again before acting). ${cmds}` } };
                }
                return { planState: 'unknown', status: 'unconfirmed', loud: { tag: 'PLAN_MAY_BE_ON', text: `plan ${id} was created and the platform acknowledged the pause, but no read could show the switch off (${oneLine(item.detail, 200)}). THE PLAN MAY BE ON. ${cmds}` } };
            case OUTCOME.INDETERMINATE: {
                const known = observed?.switch === 'on';
                return {
                    planState: known ? 'on' : 'unknown', status: 'unknown-outcome',
                    loud: { tag: known ? 'PLAN_IS_ON' : 'PLAN_MAY_BE_ON', text: `plan ${id} was created and the pause was sent, but its outcome is not known (${oneLine(item.detail, 200)}). THE PLAN ${known ? 'IS' : 'MAY BE'} ON. ${cmds}` },
                };
            }
            default:
                return { planState: 'unknown', status: 'unexpected', loud: { tag: 'PLAN_MAY_BE_ON', text: `plan ${id} was created, and the pause run ended as ${item.outcome}. THE PLAN MAY BE ON. ${cmds}` } };
        }
    };

    /** The words of the timings, for stderr. */
    const timingsLine = () => {
        const part = (label, ms) => (ms === null ? null : `${label} at +${ms} ms`);
        const parts = [
            part('the pause was handed to the transport', span(marks.createAnsweredAt, marks.pauseSentAt)),
            part('answered', span(marks.createAnsweredAt, marks.pauseAnsweredAt)),
            part('a read showed the plan OFF', span(marks.createAnsweredAt, marks.shownOffAt)),
        ].filter((x) => x !== null);
        return `note: --${PAUSE_OPTION}: counted from the create's answer: ${parts.join(', ')} (this tool's clock; the plan was ON from inside the create request until the pause landed: delivery in that time is not excluded).`;
    };

    /**
     * The step between the create's answer and the read-backs: sends the pause when the answer named a plan id, judges it, says loudly what is not right. Never throws: whatever
     * happens, the read-back of the create goes on (unless the pause met a wall or a login problem, when nothing more is asked of the platform).
     */
    const pauseStep = async () => {
        try {
            // the platform said no: no plan is expected, and nothing is loud (the contradiction of a refusal and a plan that exists is the create row's, and finish says it)
            if (createFailure?.kind === 'refused') return;
            if (answer === null || answer.adId === null) {
                loud('PLAN_MAY_BE_ON', `the create was sent but ${noIdWhy()}, so the pause could NOT be sent. THE PLAN MAY BE ON: the platform starts a new plan ON. ${findAdvice()}. Nothing was retried; do NOT create again before looking.`);
                said = true;
                return;
            }
            const id = answer.adId;
            try {
                pauseRun = await runPause(id);
            } catch (err) {
                pauseError = err;
            }
            assessed = assess(id);
            if (namedOther()) {
                // the plan the pause went to is not called what this run named its plan: the answer pointed at an existing plan (see EXTRA_PAUSE_KINDS.overall)
                assessed = {
                    planState: 'unknown', status: 'paused-other',
                    loud: {
                        tag: 'PAUSED_OTHER_PLAN',
                        text: `the create's answer named plan ${id}, the pause went to it, and the read made after the pause shows that plan is called ${JSON.stringify(wordsOf(observed.name, [id], 80))} — not ${JSON.stringify(oneLine(name, 80))}, the name this run sent: it is an EXISTING plan, not the one this run made. `
                            + `It reads ${observed.switch} now; if it was on before this run, turn it on again: ${switchOn(id)}. The plan this run made (if the platform made one) was NOT paused: THE NEW PLAN MAY BE ON. ${findAdvice()}. Nothing was retried; do NOT create again before looking.`,
                    },
                };
            }
            if (assessed.planState === 'off' || assessed.status === 'paused-other') closeWindow();
            if (assessed.loud !== null) {
                loud(assessed.loud.tag, assessed.loud.text);
                said = true;
            }
            if (pauseRun !== null && marks.pauseSentAt !== null) say(timingsLine());
            if (pauseRun?.stop) readSkipped = true;
        } catch (err) {
            // a defect in this step must not cost the create its read-back, and must not be silent
            if (pauseRun !== null && assessed === null) assessed = { planState: 'unknown', status: 'unexpected', loud: null };
            if (!said) loud('PLAN_MAY_BE_ON', `the pause step failed unexpectedly (${wordsOf(err?.message ?? err, [answer?.adId])}). THE PLAN MAY BE ON. ${answer?.adId ? `Read it with ${readPlan(answer.adId)}; pause it by hand if it reads on: ${switchOff(answer.adId)}.` : findAdvice()}. Nothing was retried.`);
            said = true;
        }
    };

    /**
     * Wraps the create's verify(): the pause first, then the create's own read-back — which is not made after a wall or a login problem. The pause's requests moved the transport's request count,
     * so the base cannot tell from it whether the create's read-back asked the platform anything: it is checked here, and rows handed back by a read that made no request are not used.
     */
    const verifyAfterPause = (verifyCreate) => async (asked) => {
        await pauseStep();
        if (readSkipped) return new Map();
        const before = requestsOf(t);
        const rows = await verifyCreate(asked);
        const after = requestsOf(t);
        if (rows instanceof Map && rows.size > 0 && before !== null && after !== null && after === before) {
            readUnreal = true;
            return new Map();
        }
        return rows;
    };

    /** Before the create is sent: said once, so a reader of stderr knows what follows. */
    const announce = () => {
        say(execute
            ? `note: --${PAUSE_OPTION} is on: this run sends TWO writes — the create, then, at once and before any read-back, the pause of the plan the create's answer names. `
                + 'The plan exists ON between the two requests (the result\'s pauseAfterCreate.timings measures it at this tool); delivery in that time is not excluded.'
            : `note: --${PAUSE_OPTION} is on: a run with --execute would send TWO writes — the create, then, at once and before any read-back, the pause of the plan the create's answer names (pauseAfterCreate.pause.request).`);
    };

    // ---- the result ---------------------------------------------------------------------------------------------------------------
    const timings = () => ({
        clock: 'this tool (ctx.now, or the machine\'s clock); the platform\'s own creation time and the moment delivery stopped are not read; createAnswerToPauseSentMs is taken when the pause is handed to the transport, '
            + 'a little before the request leaves (the page transport prepares it first), so createAnswerToPauseAnsweredMs is the bound to rely on',
        createRequestToAnswerMs: span(marks.createSentAt, marks.createAnsweredAt),
        createAnswerToPauseSentMs: span(marks.createAnsweredAt, marks.pauseSentAt),
        createAnswerToPauseAnsweredMs: span(marks.createAnsweredAt, marks.pauseAnsweredAt),
        createAnswerToReadBackShowsOffMs: span(marks.createAnsweredAt, marks.shownOffAt),
        createRequestToReadBackShowsOffMs: span(marks.createSentAt, marks.shownOffAt),
    });

    const BASE = Object.freeze({
        enabled: true, kind, label: support.label,
        pauseRequest: 'the request qianchuan plan-switch --id <adId> --to off sends: POST /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID, type: 1 }], optType: 2 }',
        evidence: support.evidence, platformEffects: switchEffects('off'),
        limits: 'The plan exists ON from the moment the platform makes it until the pause lands; the timings are measured at this tool (createAnswerToPauseAnsweredMs is the bound to rely on: the pause is handed to the transport a little before the request leaves), '
            + 'delivery in that time is not excluded, and a read that shows the switch off shows the switch only.',
    });

    /** A run of the base that only previews, or refuses what it is given, for the pause's row (the base makes the row and masks the request exactly as it does for every other). */
    const baseRun = (over) => runWritePlan({
        execute, idKind: 'adId', endpointName: 'batch_update_operation (pause after create)',
        send: () => { throw new Error('this step sends nothing'); }, parse: parseOperationAnswer, restorable: true, maxTargets: 1, ...over,
    });

    /** The pause row of a pause that was never sent: a FAILED row that was not sent, with the words (the base makes the row, so it has the shape and the caps of every other). */
    const unsentRow = async (id, words) => (await baseRun({ plans: [{ id, current: UNREAD, desired: 'off', blocked: [words], previewDetail: words }] })).items[0];

    /** The pause row of a pause step that ended in an error without a result: INDETERMINATE (the request may have left). */
    const errorRow = (id, words) => makeItem('adId', id, { currentValue: UNREAD, desiredValue: 'off', outcome: OUTCOME.INDETERMINATE, detail: words, unlocated: false, blocked: false });

    /** The two runs as ONE run for finishWrite (see the header): the rows, the count of writes, the roll-up, and what each run had to say. */
    const combine = (createRun, second, items) => {
        const runs = [createRun, second].filter((r) => r !== null);
        const notes = [...new Set(runs.flatMap((r) => r.notes ?? []))];
        const sent = runs.filter((r) => r.platformWrites > 0).map((r) => r.sentAsDescribed);
        const sentAsDescribed = sent.includes(false) ? false : sent.length > 0 && sent.every((x) => x === true) ? true : undefined;
        const unreadable = runs.map((r) => r.responseUnreadable).find((x) => typeof x === 'string');
        return {
            items, summary: summarize(items), executed: createRun.executed, platformWrites: runs.reduce((n, r) => n + r.platformWrites, 0),
            anomalies: [...runs.flatMap((r) => r.anomalies ?? []), ...(readUnreal ? [UNREAL_READ] : [])],
            restore: runs.flatMap((r) => r.restore ?? []), stop: createRun.stop ?? second?.stop ?? null,
            ...(createRun.request ? { request: createRun.request } : {}),
            ...(sentAsDescribed === undefined ? {} : { sentAsDescribed }),
            ...(unreadable === undefined ? {} : { responseUnreadable: unreadable }),
            ...(notes.length ? { notes } : {}),
        };
    };

    /** What a run that made no plan says: nothing to pause. (A create read-back that handed back rows without asking is said all the same.) */
    const notNeeded = (createRun, why) => ({
        run: readUnreal ? { ...createRun, anomalies: [...(createRun.anomalies ?? []), UNREAL_READ] } : createRun,
        extra: { pauseAfterCreate: { ...BASE, status: 'NOT_NEEDED', planState: 'no-plan', ok: false, reason: why, pause: { sent: false, reason: why }, timings: timings(), warnings } },
    });

    /** The preview: the base previews the pause (its row and its request, masked like every other) and the two rows are one preview. */
    const finishPreview = async (createRun) => {
        const createItem = createRun.items[0];
        const wouldSend = createItem.outcome === OUTCOME.PREVIEW && createItem.blocked !== true && createItem.unlocated !== true;
        if (!wouldSend) return notNeeded(createRun, 'nothing would be sent for the create (it is blocked or refused before the send), so there is no plan to pause');
        const preview = await baseRun({
            execute: false,
            plans: [pausePlan(pauseKey, { current: '(not created yet)', previewDetail: 'would pause the plan the create returns, at once after the create\'s answer and before any read-back (the request is pauseAfterCreate.pause.request; its objectID is that plan\'s adId)' })],
            describeRequest: () => planWriteParts(account, OPERATION_PATH, bodyFor([PLACEHOLDER_ID], 'off')),
        });
        return {
            run: combine(createRun, preview, [createItem, preview.items[0]]),
            extra: {
                note: 'nothing was written; add --execute to write TWO requests: the create (request), then — at once, when its answer names the new plan, before any read-back — the pause of that plan (pauseAfterCreate.pause.request). '
                    + 'The preview read each target as it is now. request: what a run with --execute would send first.',
                pauseAfterCreate: { ...BASE, status: 'PREVIEW', planState: 'no-plan', ok: false, pause: { sent: false, request: preview.request ?? null } },
            },
        };
    };

    /** The create left, a plan may exist, and no pause run was made: why, said loudly if the pause step has not said it, and the rows. */
    const finishUnsent = async (createRun) => {
        const createItem = createRun.items[0];
        const id = answer?.adId ?? null;
        const found = created.adId !== null && created.adId !== id ? created.adId : null;
        // the platform said no, and a read then found a plan that carries the name: the refusal and the platform disagree
        const refusedFound = id === null && found !== null && createFailure?.kind === 'refused';
        let words;
        let planState = 'unknown';
        let reason;
        if (createRun.stop) {
            words = `the create met ${stopWords(createRun.stop)}, so no pause was sent`;
            reason = 'stopped';
        } else if (id === null) {
            words = refusedFound
                ? `the platform REFUSED the create (${createFailure.message}), but a read made afterwards found a plan that carries the name this run sent, so no pause was sent`
                : `the create was sent but ${noIdWhy()}, so no pause could be sent`;
            reason = refusedFound ? 'refused-plan-found' : 'no-plan-id';
        } else if (pauseError !== null) {
            words = `plan ${id} was created, but the pause step ended with an error before it had a result (${wordsOf(pauseError?.message ?? pauseError, [id])})`;
            reason = 'error';
        } else {
            words = `plan ${id} was created, but the pause step was not reached`;
            planState = 'on';
            reason = 'not-reached';
        }
        if (!said) {
            loud(planState === 'on' ? 'PLAN_IS_ON' : 'PLAN_MAY_BE_ON',
                `${words}. THE PLAN ${planState === 'on' ? 'IS' : 'MAY BE'} ON. ${id === null ? findAdvice() : `Pause it by hand: ${switchOff(id)}`}. Nothing was retried; ${id === null ? 'do NOT create again before looking' : 'the plan exists, so do NOT run the create again'}.`);
        }
        // the run's own lookup by name found a plan (the answer did not name it): the plan is reported, with its commands, where the operator is looking — and not paused
        if (found !== null) {
            loud('PLAN_MAY_BE_ON', `the lookup by name found plan ${found}, which carries the name this run sent; it was NOT paused (${refusedFound ? 'the create was refused, so its answer named no plan' : 'the create\'s answer did not name it'}). THE PLAN MAY BE ON: its switch was not read. `
                + `Read it with ${readPlan(found)}; pause it by hand if it reads on: ${switchOff(found)}. Nothing was retried; the plan exists, so do NOT run the create again.`);
        }
        const row = reason === 'error' ? errorRow(id, `${words}; the request may or may not have left`) : await unsentRow(id ?? pauseKey, `${words}; THE PLAN ${planState === 'on' ? 'IS' : 'MAY BE'} ON`);
        const planId = found ?? id;
        return {
            run: combine(createRun, null, [createItem, row]),
            extra: {
                pauseAfterCreate: {
                    ...BASE, status: 'PAUSE_NOT_SENT', planState, ok: false, planId, createAnswerNamedPlanId: id !== null, reason,
                    pause: { sent: false, reason: words },
                    ifOn: planId === null ? { find: findAdvice() } : { read: readPlan(planId), pause: switchOff(planId) },
                    ...(found !== null ? { foundByName: { planId: found, note: 'this plan was found by its name AFTER the create; the answer did not name it, so no pause was sent for it' } } : {}),
                    timings: timings(), warnings,
                },
            },
        };
    };

    /**
     * The result of the run: `{ run, extra }` — `run` is what finishWrite takes (the create's run, or both runs combined), `extra` the command's fields to add (pauseAfterCreate, and for a
     * preview its own note). Call it after the create's run has returned. A defect in the report itself must not lose a result the platform was written for: the create's own run is then
     * handed back with one more row that is not a success and an exit code that says so.
     */
    const finish = async (createRun) => {
        try {
            return await finishRun(createRun);
        } catch (err) {
            const id = answer?.adId ?? null;
            const words = `the report of --${PAUSE_OPTION} failed (${wordsOf(err?.message ?? err, [id])}); the create's own row is above`;
            if (createRun.executed !== true) return { run: createRun, extra: { pauseAfterCreate: { ...BASE, status: 'REPORT_FAILED', planState: 'no-plan', ok: false, reason: words, warnings } } };
            loud('PLAN_MAY_BE_ON', `${words}. THE PLAN MAY BE ON. ${id === null ? findAdvice() : `Read it with ${readPlan(id)}; pause it by hand if it reads on: ${switchOff(id)}`}. Nothing was retried.`);
            const items = [...createRun.items, errorRow(id ?? pauseKey, `${words}; whether the pause was sent is in the notes above`)];
            return {
                run: { ...createRun, items, summary: summarize(items), platformWrites: createRun.platformWrites + (pauseRun?.platformWrites ?? 0) },
                extra: { pauseAfterCreate: { ...BASE, status: 'REPORT_FAILED', planState: 'unknown', ok: false, planId: id, reason: words, warnings } },
            };
        }
    };

    const finishRun = async (createRun) => {
        if (createRun.executed !== true) return finishPreview(createRun);
        const createItem = createRun.items[0];
        // the create did not leave: no plan was made
        if (createRun.platformWrites === 0) return notNeeded(createRun, 'the create request was not sent, so no plan was made and there is nothing to pause');
        // the platform said no: taken at its word — unless a plan is known all the same (the answer named one, or the command's own read after the refusal found one by its name, readable or not): then it is reported below
        const planKnown = answer?.adId ?? created.adId ?? null;
        if (createItem.outcome === OUTCOME.FAILED && planKnown === null) {
            return notNeeded(createRun, `the platform refused the create (its words are in the create row), so by its word no plan was made and there is nothing to pause${support.readsByName ? '' : ' (this command makes no read that could show otherwise)'}`);
        }
        // the create left and a plan may exist
        if (pauseRun === null) return finishUnsent(createRun);
        const id = answer.adId;
        const row = pauseRun.items[0];
        const both = createItem.outcome === OUTCOME.VERIFIED_SUCCESS && row.outcome === OUTCOME.VERIFIED_SUCCESS;
        return {
            run: combine(createRun, pauseRun, [createItem, row]),
            extra: {
                pauseAfterCreate: {
                    ...BASE, status: assessed.status === 'paused' ? 'PAUSED' : assessed.status === 'paused-observed' ? 'PAUSED_OBSERVED' : assessed.status === 'paused-other' ? 'PAUSED_OTHER_PLAN' : 'PAUSE_NOT_CONFIRMED',
                    planState: assessed.planState, ok: both && assessed.status !== 'paused-other', planId: id,
                    createAnswerNamedPlanId: true,
                    create: { outcome: createItem.outcome, requestToAnswerMs: span(marks.createSentAt, marks.createAnsweredAt) },
                    pause: {
                        sent: pauseRun.platformWrites > 0, outcome: row.outcome, detail: row.detail, ...(pauseRun.request ? { request: pauseRun.request } : {}),
                        readBack: observed === null ? null : { switch: observed.switch, adOptType: observed.adOptType, reads: readsMade },
                        sentAfterCreateAnswerMs: span(marks.createAnsweredAt, marks.pauseSentAt),
                        answeredAfterCreateAnswerMs: span(marks.createAnsweredAt, marks.pauseAnsweredAt),
                        readBackShowsOffAfterCreateAnswerMs: span(marks.createAnsweredAt, marks.shownOffAt),
                    },
                    ...(readSkipped ? { createReadBack: 'not made: the pause met a wall or a login problem, and nothing more is asked of the platform' } : {}),
                    ...(assessed.status === 'paused-other' ? { pausedOtherPlan: { planId: id, name: wordsOf(observed.name, [id], 80), restore: switchOn(id) } }
                        : assessed.planState === 'off' ? {} : { ifOn: { read: readPlan(id), pause: switchOff(id) } }),
                    timings: timings(), warnings,
                },
            },
        };
    };

    return { guardSend, verifyAfterPause, announce, finish, close: closeWindow, marks };
}
