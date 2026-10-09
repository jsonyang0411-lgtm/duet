// `qianchuan account-budget-set` (WRITE: a preview unless --execute): set the advertiser account's own daily budget (账户日预算 / 竞价日预算) — a yuan amount,
// or `unlimited` (不限预算) — as the header of every 千川 plan page does with its 「立即生效」 choice (QC-01, QC-08). The account budget caps what ALL of the
// account's bidding plans may spend in a day: a cap below what the account has already spent today stops their delivery until the day is over (the page's own
// words: 「账户日预算用于限制竞价投放单日的累计消耗」). This command does not decide that for you; it changes the cap and nothing else.
//
// AVAILABILITY (four levels, kept apart): (1) registered and previewable — once the main agent registers it (handoff w4-qc); (2) the execution path is
// implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's code reads; (3) real execution authorized: NO — no
// agreement exists for this command; (4) really executed: NEVER. A real run needs a written agreement (the account, the value, the way back).
//
// EVIDENCE GRADE B for the write — the plan table app's own front-end code (bundle store qianchuan, `qc/uni-pmc/static/js/`, read 2026-10-08); the request was
// never seen on the wire. The STATE READ is grade A: GET /ad/api/v1/account/daily-budget/get-account-budget is what `qianchuan budget` reads (captured on the plan
// pages, 2026-09-28; only an account WITHOUT a daily budget was ever seen: budget "0", budgetMode -1).
//   URL table (index~162.7d74bb51.js module 651800 @54805): updateAccountBudget "/ad/api/v1/account/agw/daily-budget/update-account-budget",
//     getTodayAccountBudget ".../daily-budget/get-account-budget", getRemainUpdateTimes ".../agw/daily-budget/get-remain-update-times" (@54885).
//   Wrapper (index~142.36946386.js @19167 `Y`, exported as `iZ4` of module 819440): ZP(updateAccountBudget, "POST", body) → the answer's `data` when status_code is 0,
//     otherwise it shows the platform's message.
//   Callers (async/HeaderBar.f726368a.js): the header's 账户日预算 popover (`aF` → `x` @64708): 「立即生效」 sends
//     iZ4({ accountBudget: { budget: PERDAY ? Math.floor(_vF(Number(<yuan>))) : "", budgetMode: <-1 | 0> } }) and counts the change done when that `data` is
//     truthy ("修改成功"), then re-reads the account budget after 800 ms (`fetchTodayAccountBudget`) and the remaining count; 「次日生效」 goes to another request
//     (set-budget-job, a job that runs at 00:00 the next day) — NOT offered here. The 竞价日预算 modal (`ag`, @55099) sends the same body (budget "" for 不限预算,
//     `_vF(Number(<yuan>))` otherwise). `_vF` is currency(yuan, { precision: 5 }).multiply(1e5): yuan × 100000 as an exact integer (index~144.5409ecb1.js module
//     537870 @5330 `_v`; its display twin `Cn3` divides by 1e5) — the same 1/100000-yuan unit as a plan's budget (plan-budget.mjs).
//   The request layer of that app (plan-common.mjs): the account in the QUERY only, Content-Type application/json, the qc-date / qc-key / qc-auth signature the
//     page computes, X-CSRFToken from the page's csrftoken cookie (sent here when the page transport can read it — qianchuanWriteContext).
//   THE PAGE'S RULES for a typed amount (`aW` @63686 → the shared validator `e5` / `e1`, index~144 @27725 / @27027): at most two decimals, not above 999999999.99,
//     at least 1000 yuan (「预算不能低于1,000元」), and a change of at least 100 yuan from the current daily budget (「修改幅度不能小于100元」). Format and maximum are
//     usage errors here (nothing is sent); the minimum and the step are shown as `pageRules` — advice, not a gate: the platform decides and answers in its own words.
//   THE DAILY LIMIT: the popover shows 「今日剩余修改次数 <remainNum>/20」 from get-remain-update-times (captured: { data: { remainNum: "<digits>" } }); a change
//     uses one. Shown here (remainingUpdates); not a gate either.
//   On an account whose page loads the header's React budget components (HeaderBarBudget / AccountBudgetModal of @qianchuan-vmok/pmc-react, which are not in the
//     code store) the page may send something else: the request above is the Vue header's.
//
// STATE and READ-BACK: get-account-budget (budget.mjs accountBudgetOf: accountBudget { budget: digits, budgetMode, deliveryStatus }). The value compared is
// "unlimited" for budgetMode -1 (INFINITE) and the yuan text of `budget` for budgetMode 0 (PERDAY); any other mode (1 TOTAL, an unknown code) BLOCKS the run
// (FAILED, nothing sent): this command sets a daily budget or none, and what the request means for another mode was never seen. The answer's `budgetJobs` (the
// page's scheduled next-day changes; never seen on the wire) is counted: a pending one runs at 00:00 and may override this change. The read-back reads the account
// budget again; while it still shows the value from before the write it is read again after 2.5 s, 4 s and 6 s (read-back.mjs; the page itself waits 800 ms before
// its own re-read) — reads only, the write is never repeated, a refused write is not waited for.
// ONE TARGET, a fixed name (`account-daily-budget`, never the account id: the write base prints target ids as they are), so there is no --id and no
// --agreement: the agreement is --to and --from. RESTORE: the same command with --to <the value read before> --from <the value written> — it costs another of
// the day's changes.
// Not seen: the answer of this request (its data), an account with a daily budget, a refusal (the minimum, the step, the daily limit), budgetJobs.

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { accountBudgetOf, remainingOf } from './budget.mjs';
import { ACCOUNT_OPTIONS, accountGet, checkAccountOption, mismatch } from './common.mjs';
import { kindOf } from './account-common.mjs';
import { OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { parseYuan, unitsToYuan } from './plan-budget.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const PATHS = Object.freeze({
    update: '/ad/api/v1/account/agw/daily-budget/update-account-budget',
    read: '/ad/api/v1/account/daily-budget/get-account-budget',
    remaining: '/ad/api/v1/account/agw/daily-budget/get-remain-update-times',
});
export const SETTING_ID = 'account-daily-budget';
export const UNLIMITED = 'unlimited';
/** The page's BudgetMode values this command writes: INFINITE -1 (不限预算), PERDAY 0 (指定预算). */
export const MODE_INFINITE = -1;
export const MODE_PERDAY = 0;
/** The page's own minimum and step for the account budget, in yuan (`aW`: min 1000, step 100). Advice. */
export const PAGE_MIN_YUAN = 1000;
export const PAGE_STEP_YUAN = 100;
const UNITS_PER_YUAN = 100000n;

export const options = {
    to: { type: 'string' }, from: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan account-budget-set — set the account's own daily budget (账户日预算): a yuan amount or unlimited (WRITE: a preview unless --execute)

  --to <yuan|unlimited>    the account's daily budget after the change: plain digits with at most two decimals, greater than 0, at most 999999999.99
                           (1500 or 1500.5, no unit, no sign), or "unlimited" (不限预算)
  --from <yuan|unlimited>  (optional) the value the account is approved to have NOW (up to five decimals): if it no longer reads it, nothing is sent
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the header of every 千川 plan page, 账户日预算 → 「立即生效」 (also its 竞价日预算 modal). The account budget caps what ALL of the account's
bidding plans may spend in one day; a cap below what the account has already spent today stops their delivery until the day is over. One request per run:
POST ${PATHS.update} { accountBudget: { budget, budgetMode } } — budget in 1/100000 yuan as an integer (yuan × 100000, the page's own conversion) with
budgetMode 0 (指定预算), or budget "" with budgetMode -1 (不限预算). 「次日生效」 (a job that runs at 00:00 the next day) is a different request and is not offered.
The account budget is read first (GET ${PATHS.read}, what qianchuan budget reads) with the day's remaining changes (the page shows 「今日剩余修改次数 N/20」;
a change uses one): a mode other than daily or unlimited BLOCKS the run (FAILED, nothing sent). The page's own rules are shown as "pageRules" and are advice, not
a gate: at least 1000 yuan, and a change of at least 100 yuan from the current daily budget; the platform decides and answers in its own words. Afterwards the
account budget is read back — again after 2.5 s, 4 s and 6 s while it still shows the value from before (reads only; the write is never repeated).
The target is the account itself under the fixed name account-daily-budget: no --id, no --agreement (the agreement is --to and --from).
Availability: registered and previewable once registered; execution path implemented and verified OFFLINE against a fake platform; real execution NOT authorized,
never done. Evidence: the request is the page's own code (grade B; never seen on the wire); the read is grade A, but only an account with no daily budget was ever
seen, so a set budget's read-back has never been seen either. Accounts whose header loads the React budget components may send another request (not in the code store).
${OUTCOMES_HELP}Restore: the same command with --to <the value it read before> and --from <the value it wrote> (each entry of the run's "restore" list is
{ targetId, to, from }); it costs another of the day's changes.
`;

/** A --to / --from value: "unlimited", or an amount in yuan (plan-budget.mjs parseYuan). */
export function targetValue(text, { label, from = false }) {
    if (text === UNLIMITED) return { mode: MODE_INFINITE, text: UNLIMITED, units: null };
    const amount = parseYuan(text, { label, maxDecimals: from ? 5 : 2, allowZero: from });
    return { mode: MODE_PERDAY, text: amount.text, units: amount.units };
}

/** The run's target from the flags; every problem is a usage error. (--id and --agreement are not options of this command: the parser refuses them.) */
export function requestOf(opts) {
    if (opts.to === undefined || opts.to === '') throw usageError(`--to is required: the daily budget in yuan, or ${UNLIMITED}`);
    return { to: targetValue(opts.to, { label: '--to' }), from: opts.from === undefined ? null : targetValue(opts.from, { label: '--from', from: true }) };
}

/** The request body for a target value: the page's literal { accountBudget: { budget, budgetMode } }. */
export function budgetBody(to) {
    if (to.mode === MODE_INFINITE) return { accountBudget: { budget: '', budgetMode: MODE_INFINITE } };
    if (!Number.isSafeInteger(to.units) || to.units <= 0) throw new TypeError('budgetBody: a daily budget needs its units');
    return { accountBudget: { budget: to.units, budgetMode: MODE_PERDAY } };
}

/**
 * The account budget as this command compares it: "unlimited" (budgetMode -1), the yuan text of `budget` (budgetMode 0), or a block reason for any other mode.
 * Also the delivery status and the count of scheduled changes (budgetJobs, the page's own field; null when the answer has none).
 */
export function stateOf(json, what) {
    const budget = accountBudgetOf(json, what);
    const jobs = json.data.budgetJobs;
    if (jobs !== undefined && jobs !== null && !Array.isArray(jobs)) throw mismatch(what, `"budgetJobs" is ${kindOf(jobs)}, not a list`);
    let value = null;
    let block = null;
    if (budget.budgetMode === MODE_INFINITE) value = UNLIMITED;
    else if (budget.budgetMode === MODE_PERDAY) value = unitsToYuan(BigInt(budget.budget).toString());
    else block = `the account's budget mode is ${budget.budgetModeName ?? 'unknown'} (budgetMode ${budget.budgetMode === null ? 'missing' : budget.budgetMode}), not a daily budget (0) or unlimited (-1); this command sets one of those two and what its request means for another mode was never seen`;
    return {
        value, block, budgetMode: budget.budgetMode, budgetModeName: budget.budgetModeName, budgetUnits: budget.budget,
        deliveryStatus: budget.deliveryStatus, deliveryStatusName: budget.deliveryStatusName,
        scheduledChanges: Array.isArray(jobs) ? jobs.length : null,
    };
}

/** The page's rules for the amount (advice): its minimum and its smallest change from a current daily budget. */
export function pageRules(to, state) {
    if (to.mode === MODE_INFINITE) return { minYuan: PAGE_MIN_YUAN, minChangeYuan: PAGE_STEP_YUAN, belowMinimum: false, changeBelowMinimum: false };
    const toUnits = BigInt(to.units);
    const below = toUnits < BigInt(PAGE_MIN_YUAN) * UNITS_PER_YUAN;
    let small = false;
    if (state.value !== null && state.value !== UNLIMITED) {
        const cur = BigInt(state.budgetUnits);
        const change = cur > toUnits ? cur - toUnits : toUnits - cur;
        small = change > 0n && change < BigInt(PAGE_STEP_YUAN) * UNITS_PER_YUAN;
    }
    return { minYuan: PAGE_MIN_YUAN, minChangeYuan: PAGE_STEP_YUAN, belowMinimum: below, changeBelowMinimum: small };
}

/**
 * The answer, in the structure runWritePlan attributes from. The page counts the change done when the answer's `data` is truthy ("修改成功"); an answer whose data is
 * empty (missing, null, false, 0, "") is therefore not the platform saying "done": an anomaly that leaves the target INDETERMINATE (the read-back can still show what
 * happened, as OBSERVED_DESIRED_STATE, never as a verified success). What a truthy data carries is not read (nothing is known about it).
 */
export function parseBudgetAnswer(_data, options) {
    // nothing inside `data` is read: no per-target list or error fields of this endpoint are known, so none are looked for
    const parsed = parseWriteResponse({}, { ...options, idKind: 'setting' });
    if (options.envelope?.data) return parsed;
    return { ...parsed, anomalies: [...parsed.anomalies, 'the answer\'s data is empty (missing, null, false, 0 or ""), which the page\'s own test does not count as done (it shows 修改成功 only for a truthy data)'], trustworthy: false };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const { to, from } = requestOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanWriteContext(t, opts);
        const readState = async () => stateOf(await readJson(t, site, accountGet(site, account, PATHS.read), { what: '账户日预算 get-account-budget' }), '账户日预算 get-account-budget');
        const before = await readState();
        const remaining = remainingOf(await readJson(t, site, accountGet(site, account, PATHS.remaining), { what: '预算剩余修改次数 get-remain-update-times' }), '预算剩余修改次数 get-remain-update-times');
        // a blocked state has no value (stateOf gives a value only to the two modes this command writes), so it is never "already at the requested value"
        const noChange = before.value === to.text;
        const plan = {
            id: SETTING_ID,
            current: before.value ?? `(budgetMode ${before.budgetMode})`,
            desired: to.text,
            noChange,
            ...(before.block !== null ? { blocked: [before.block] } : {}),
            approvedCurrent: from === null ? undefined : from.text,
            conflictCheck: async () => {
                const again = await readState();
                return again.value ?? `(budgetMode ${again.budgetMode})`;
            },
        };
        const request = () => planWriteParts(account, PATHS.update, budgetBody(to));
        let reads = 0;
        const watched = watchRefusal(() => sendWrite(t, site, buildPlanWrite(request())));
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'setting', endpointName: 'update-account-budget',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: watched.send,
            parse: parseBudgetAnswer,
            // While the account still shows the value from before the write, it is read again after a wait (2.5 s, 4 s, 6 s). Reads only: the write is never sent again.
            verify: patientVerify(async () => {
                const back = await readState();
                reads += 1;
                return new Map([[SETTING_ID, back.value ?? `(budgetMode ${back.budgetMode})`]]);
            }, (p, observed) => observed !== undefined && observed === p.current, { pause: ctx.sleep, refused: () => watched.flag.refused }),
            restorable: true, maxTargets: 1,
        });
        if (remaining.remainingUpdates === 0 && !noChange) ctx.note?.('note: the platform counts 0 budget changes left for today (get-remain-update-times); a change is likely to be refused');
        if (before.scheduledChanges > 0) ctx.note?.(`note: the account has ${before.scheduledChanges} scheduled budget change(s) (budgetJobs) that run at 00:00 and may override this one`);
        return finishWrite({
            site, command: 'account-budget-set', execute: opts.execute, run: outcome, ctx,
            extra: {
                to: to.text, ...(to.units === null ? {} : { requestedUnits: to.units }),
                state: {
                    value: before.value, budgetMode: before.budgetMode, budgetModeName: before.budgetModeName,
                    deliveryStatus: before.deliveryStatus, deliveryStatusName: before.deliveryStatusName, scheduledChanges: before.scheduledChanges,
                    remainingUpdates: remaining.remainingUpdates,
                },
                pageRules: pageRules(to, before),
                ...(reads > 1 ? { readBack: { reads } } : {}),
                evidence: {
                    grade: 'B', seenOnTheWire: false,
                    basis: 'the header\'s 账户日预算 popover 「立即生效」 and its 竞价日预算 modal (uni-pmc HeaderBar @64708 / @55099 → index~142 @19167 `Y`); the read is what qianchuan budget reads (grade A, an account without a daily budget only)',
                },
                platformEffects: ['The account\'s daily budget caps the day\'s spend of ALL its bidding plans; a cap below today\'s spend stops their delivery until the day is over.', 'A change uses one of the day\'s budget changes (the page shows 今日剩余修改次数 N/20).'],
            },
        });
    } finally {
        t.close();
    }
}
