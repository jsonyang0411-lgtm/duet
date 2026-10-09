// `qianchuan plan-edit-hours`: change the DAILY DELIVERY HOURS (每日投放时长) of ONE 千川 推直播间 放量 plan — the inline 每日投放时长 editor of the 全域推广
// plan table (QC-08 delivery time, "daily hours").
//
// AVAILABILITY (2026-09-30): previewable (reachable once src/cli.mjs registers it); execution path verified OFFLINE against a fake platform that answers only in the shapes the
// page's code reads; request grade B (the page's own code builds it, no wire capture); the READ-BACK FIELD is grade C (see below); real execution NOT
// authorized; never executed. The account this project has been run against has no 推直播间 plan, so this command has never met a real one.
//
// THE REQUEST, as the row editor builds it (bundle store qianchuan, app `qc/uni-pmc`, gfversion 1.0.1.1169, read 2026-09-30; request layer:
// plan-common.mjs): POST /ad/api/creation/agw/batchUpdateAdDailyDeliverySeconds?aavid&gfversion  Content-Type: application/json
//   body  { adsData: [{ adId: <plan id>, dailyDeliverySeconds: <hours × 3600, a number> }] }
// Citations: the editor is the component in index~37.c33bfa16.js (module 307344; label "每日投放时长" @7875); its confirm handler `P` (@6920) sends
// `t0({ adsData: [{ adId: t.value.id, dailyDeliverySeconds: 3600 * b.value }] })` — ONE plan per request, and so does this command; `t0` is
// `function t0(t){return (0,d.ZP)("/ad/api/creation/agw/batchUpdateAdDailyDeliverySeconds","POST",t)}` (index~142.36946386.js @29165, module 819440, exported Khc).
// The editor is shown only for a plan that is marGoal 推直播间 && smartBidType 放量 (`v`, @9522 → the component of index~37 module 385357); its input is
// `step .5, min .5, max 24` with "请输入0.5的倍数" (@6920), and the plan form's own validator says "每日投放时长支持区间0.5-24，请正确输入" / "每日投放时长需要是0.5的整数倍"
// (uni-creation index~104.a7ab25ba.js @6213); the edit form sends the same quantity as `adUpdateInfo.dailyDeliverySeconds: String(hours × 3600)` for 放量 plans
// (index~104 @5794 — a different request, not built here). The editor computes `operation.dailyDeliverySecondsOperation.editable` but does not use it; this
// command treats a flag that reads exactly false as a block (the platform's own permission), like the locks of plan-state.mjs.
//
// THE ANSWER as the editor reads it (@6920): `o.data.results[0]` — success when `status === 2` and there is no error, failure when `status === 3` with the words
// in `error.errorMessage`. The request names one plan and the page reads the first row as that plan's, so a row without an id is attributed to it (a row that names ANOTHER plan
// by `objId` / `ID` / `object.objectId` is not: it acknowledges nobody and is reported as an anomaly); a list of any other length, a status that is neither 2 nor 3, or a success
// that carries an error is an anomaly (nothing is accepted). No answer has been captured.
//
// STATE and READ-BACK: the detail request `qianchuan campaign-detail` sends (plan-edit-common.mjs readEditState). THE HOURS ARE THE DETAIL'S `dailyDeliverySeconds` AND NOTHING ELSE
// (grade C for a 推直播间 plan): it is the field the plan edit form reads (`adDetailInfo.dailyDeliverySeconds`, uni-creation index~104.a7ab25ba.js @3928 — the `adDetail` endpoint's
// answer, not this read's) and the one the row editor reads from the LIST row. The detail was captured for ONE plan (a plan the page lists in its 全店托管 view): it has NO
// dailyDeliverySeconds, while that plan's list row carries dailyDeliverySeconds and deliverySeconds as two keys ("0" each). `deliverySeconds` is the page's FIXED duration (the schedule
// rule `l8`, index~141.620e630c.js @59671: a value other than "0" blocks the schedule editor), a different quantity, and is NEVER read as the hours (EV-1). When the detail has no
// `dailyDeliverySeconds` the plan's hours are UNKNOWN: it is never "already at the requested hours", a --from is a STATE_CONFLICT (never matched on an invented value), a write asked for
// without --from is still made, can end no better than ACCEPTED_UNVERIFIED (the read-back cannot show the requested value) and has no restore entry, and the result says so in its
// notes. The fields an hours change must not disturb (name, budget, budget mode and view, bid type, ROI goal, the switch) are compared before and after; the delivery state and
// modifyTime are expected to move. Units: hours, in steps of 0.5 between 0.5 and 24 (seconds = hours × 3600).
//
// THE SCENE (plan-state.mjs `scene`): the editor is a cell of the 全域 table's 投放设置 column (index~37.c33bfa16.js module 385357, which holds the budget cell, the ROI cell and this one); the 商品乘方 table's
// 投放设置 cell (index~32.cacf31fe.js module 625019) holds the budget and the ROI cells only, and that table's 推直播间 batch bar is 开启 / 暂停 (index~161.faf99eb4.js module 533937 `actions`). So a 乘方 plan
// (adlabScene 1) is BLOCKED, whatever its hours (nothing sent); a plan that already reads the requested hours needs no write (NO_CHANGE_NEEDED). A plan whose detail places it NOWHERE — it carries no
// adlabScene at all, or one that is neither 0 nor 1 — is BLOCKED the same way (plan-state.mjs unplacedReason): a 全域 plan's detail carries autoManageCmd.adlabScene 0 (seen live for 推商品 plans,
// docs/VALIDATION.md section 36), and a tool that is given a plan ID has no table to ask which one it is in. NOT SEEN: the detail of a 推直播间 plan — that it carries the field too is a reading of the
// 推商品 details, so if a live plan's detail carries none, this command blocks it with a reason that says so, and the state shows adlabScene null.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import {
    ID_HINT, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts,
} from './plan-common.mjs';
import { BID_NO_BID, HOURS_PATH, answerFlags, editAvailability, flagLock, parseHoursAnswer, readEditState } from './plan-edit-common.mjs';
import { isOverallPlan, unplacedReason } from './plan-state.mjs';

/** The page's marGoal 推直播间 (`$w1.LivePromGoods`, plan-state MAR_GOAL_LIVE): the only kind whose row shows this editor. */
const MAR_GOAL_LIVE = 2;
/** Half-hours: the editor's step is .5 hour, its range .5 – 24 hours. */
const MIN_HALVES = 1;
const MAX_HALVES = 48;
const SECONDS_PER_HALF_HOUR = 1800;

const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'ecpRoi2Goal', 'adOptType'];
const EXPECT_FIELDS = ['adDeliveryType', 'adDeliveryName', 'modifyTime'];

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-edit-hours — change the daily delivery hours of ONE 推直播间 放量 plan (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run, as the page's row editor edits one) — the "id" of a plan of the 全域推广 推直播间 table (see Scope below)
  --to <hours>         the daily delivery hours the plan should have: 0.5 to 24 in steps of 0.5 (8 or 8.5; plain digits, no unit, sign or exponent)
  --from <hours>       (optional) the hours the plan is approved to have NOW (0 = none set): a plan that no longer reads it is not written
${AGREEMENT_HELP}${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the 每日投放时长 editor of a 推直播间 放量 plan row in the 全域推广 plan table (its inline editor; input min 0.5, max 24, step 0.5). It changes the plan's
daily delivery hours: its request carries nothing else (what the platform does besides is compared before and after, see below). One request per run: POST /ad/api/creation/agw/batchUpdateAdDailyDeliverySeconds { adsData: [{ adId, dailyDeliverySeconds }] } —
dailyDeliverySeconds is hours × 3600 as a number, the page's own conversion.
${SCOPE_HELP}The page shows this editor only for 推直播间 (marGoal 2) plans with 放量 (smartBidType 7): any other plan is BLOCKED (FAILED, nothing sent), and so is a plan that reads
as deleted and a plan whose platform permission flag operation.dailyDeliverySecondsOperation.editable reads false (the page's editor does not consult it; this tool does — the
platform's own verdict). A plan that already reads the requested hours needs no write (NO_CHANGE_NEEDED) except a deleted one. So is a 乘方 plan (adlabScene 1, the plans of \`qianchuan uni-campaigns --scene overall\`):
the 商品乘方 plan table has no 每日投放时长 editor (its 投放设置 cell holds the budget and the ROI cells only; uni-pmc index~32.cacf31fe.js module 625019), so the request would be one the page never builds for it.
The plan's scene is read from its detail (state.scene: uni | overall): only a plan whose detail places it in the 全域 table (scene uni: adlabScene 0, which a 全域 plan's detail carries) is written; a detail that says no
scene, one that says a number that is neither 0 nor 1 and one whose adlabScene is not a whole number cannot place the plan and BLOCK it (a 推直播间 plan's detail was never read: if it carries no adlabScene, this
command blocks it with a reason that says so). WHETHER THE PLAN DETAIL CARRIES THE DAILY HOURS IS NOT SEEN
for a 推直播间 plan (the page's editor reads the LIST row's dailyDeliverySeconds, the edit form reads adDetailInfo.dailyDeliverySeconds of another endpoint, and the one captured
ad-detail-plus, of a plan that is not a 推直播间 plan, has no such key): this tool reads the detail's dailyDeliverySeconds ONLY — deliverySeconds is the page's fixed duration, a different
quantity, and is never read as the hours. A plan whose detail has no dailyDeliverySeconds reads "(unknown)": its hours are unknown: nothing is compared with --to or --from, there is no
restore entry, it is never "already at the requested hours", a --from is a STATE_CONFLICT (nothing sent), and a write asked for without --from is still made and cannot end better than
ACCEPTED_UNVERIFIED — the result's notes say so. What this write must not change (name, budget, budget mode and view, bid type, ROI goal, the on/off switch) is compared before and after;
the delivery state is expected to move. The platform decides the rest and answers in its own words. If it says the change is asynchronous (isAsync), nothing is acknowledged by that
alone: read the plan again later.
${editAvailability('grade B (the plan table\'s row editor code; no native request capture; the detail field of the hours is grade C)')}The account this project has been run against has no 推直播间 plan.
${OUTCOMES_HELP}${RESTORE_HELP}A plan that had no hours set (0), unknown hours or hours this command does not
write (not a multiple of 0.5, or outside 0.5–24) has no restore entry (the result's notes say so, with what it read).
`;

const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v);

/**
 * Hours as this command takes them: plain digits (or a finite number whose shortest text is that), a whole number of half-hours. `bounded`: a value to WRITE, 0.5 to 24; a baseline
 * (`--from`) may also be 0. Exact: half-hours are integer arithmetic on the text. Usage errors.
 * @returns {{ text: string, halves: number, seconds: number }}
 */
export function parseHours(value, { label, bounded = true } = {}) {
    if (typeof value !== 'string' && typeof value !== 'number') throw usageError(`${label} must be a number of hours (got ${kindOf(value)})`);
    const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : 'not a finite number') : value;
    const shown = JSON.stringify(raw.length > 40 ? `${raw.slice(0, 40)}…` : raw);
    const m = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(raw);
    if (m === null) throw usageError(`${label} must be plain digits in hours, like 8 or 8.5: no sign, unit, exponent or spaces (got ${shown})`);
    const frac = (m[2] ?? '').replace(/0+$/, '');
    if (frac !== '' && frac !== '5') throw usageError(`${label} must be a multiple of 0.5 hours (the page: "每日投放时长需要是0.5的整数倍"; got ${shown})`);
    if (m[1].length > 3) throw usageError(`${label} is far above 24 hours (got ${shown})`);
    const halves = Number(m[1]) * 2 + (frac === '5' ? 1 : 0);
    if (bounded && (halves < MIN_HALVES || halves > MAX_HALVES)) throw usageError(`${label} must be between 0.5 and 24 hours (the page: "每日投放时长支持区间0.5-24"; got ${shown})`);
    if (!bounded && halves > MAX_HALVES) throw usageError(`${label} is above 24 hours (got ${shown})`);
    return { text: hoursText(halves * SECONDS_PER_HALF_HOUR), halves, seconds: halves * SECONDS_PER_HALF_HOUR };
}

/** Seconds of the detail (digits) as this command spells hours: "8", "8.5", "0"; a count that is not a whole number of half-hours is "(N seconds)", which no request asks for. */
export function hoursText(seconds) {
    if (seconds === null || seconds === undefined) return '(unknown: the detail carries no daily delivery time)';
    const n = typeof seconds === 'string' && /^\d+$/.test(seconds) ? Number(seconds) : typeof seconds === 'number' ? seconds : NaN;
    if (!Number.isSafeInteger(n) || n < 0) throw new TypeError('hoursText takes a whole number of seconds');
    if (n % SECONDS_PER_HALF_HOUR !== 0) return `(${n} seconds)`;
    const halves = n / SECONDS_PER_HALF_HOUR;
    return halves % 2 === 0 ? String(halves / 2) : `${Math.floor(halves / 2)}.5`;
}

/** The targets of this run: [{ id, to, from }] from the flags or the agreement (ONE plan); every problem is a usage error (nothing is made yet). */
export function targetsOf(opts) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--to/--from, not both');
        return readAgreement(opts.agreement, { max: 1 }).map((t) => ({
            id: t.id,
            to: parseHours(t.to, { label: `agreement target ${t.id}: "to"` }),
            from: t.from === null ? null : parseHours(t.from, { label: `agreement target ${t.id}: "from"`, bounded: false }),
        }));
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.to === undefined) throw usageError('--to is required: the daily delivery hours');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const to = parseHours(opts.to, { label: '--to' });
    const from = opts.from === undefined ? null : parseHours(opts.from, { label: '--from', bounded: false });
    return [{ id, to, from }];
}

/** The request body for this plan: the row editor's `P` — `{ adsData: [{ adId, dailyDeliverySeconds }] }`, the seconds a whole number. */
export function hoursBody({ id, seconds }) {
    if (typeof id !== 'string' || id === '' || !Number.isSafeInteger(seconds) || seconds < MIN_HALVES * SECONDS_PER_HALF_HOUR || seconds > MAX_HALVES * SECONDS_PER_HALF_HOUR || seconds % SECONDS_PER_HALF_HOUR !== 0) {
        throw new TypeError('hoursBody: a plan id and whole half-hours of 0.5 to 24 hours (in seconds) are needed');
    }
    return { adsData: [{ adId: id, dailyDeliverySeconds: seconds }] };
}

/** The daily hours a plan's detail shows, as text; "(unknown …)" when the detail carries none. */
export function currentHours(state) {
    return hoursText(state.dailySeconds);
}

/** Why the plan's hours cannot be COMPARED (a deleted plan). These win over "already at the requested hours". */
export function unsoundReasons(state) {
    return state.deleted ? [`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan's daily delivery hours cannot be changed`] : [];
}

/** Why a plan is blocked for a WRITE (empty: not blocked): the page shows the editor for 推直播间 放量 plans only; the platform's own permission flag. */
export function blockReasons(state) {
    const reasons = [];
    if (isOverallPlan(state)) {
        reasons.push(`the plan is a 乘方 plan (adlabScene ${state.adlabScene}): the 商品乘方 plan table has no 每日投放时长 editor — its 投放设置 cell holds the budget and the ROI cells only (uni-pmc index~32.cacf31fe.js @19078), `
            + 'the daily-hours cell is part of the 全域 table\'s (index~37.c33bfa16.js @8841), and the 乘方 table\'s 推直播间 batch bar is 开启 / 暂停 only (index~161.faf99eb4.js @66216), '
            + 'so this tool does not send a request the page never builds for it');
    }
    if (typeof state.sceneProblem === 'string') {
        reasons.push(`the plan's scene cannot be read (${state.sceneProblem}): this tool cannot tell whether it is a 乘方 plan, which the page offers no 每日投放时长 editor for, so it sends nothing for it`);
    }
    const unplaced = unplacedReason(state);
    if (unplaced !== null) {
        reasons.push(`the plan cannot be placed in the 全域 table (${unplaced}): the 每日投放时长 editor is a cell of that table's 投放设置 column (uni-pmc index~37.c33bfa16.js @8841) `
            + 'and a 全域 plan\'s detail carries autoManageCmd.adlabScene 0 (seen live, docs/VALIDATION.md section 36), so this tool cannot tell that the page offers it for this plan and sends nothing for it');
    }
    if (state.marGoal !== MAR_GOAL_LIVE || state.smartBidType !== BID_NO_BID) {
        reasons.push(`the page shows this editor for 推直播间 plans with 放量 only (marGoal ${state.marGoal}, smartBidType ${state.smartBidType} here): a 推商品 plan's daily hours are not offered by the plan table, `
            + 'so this tool does not send it for such a plan');
    }
    const lock = flagLock(state.flags.hours, 'changing the daily delivery hours');
    if (lock !== null) reasons.push(lock);
    return reasons;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account first.
    checkAccountOption(opts);
    const targets = targetsOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const states = await mapLimit(targets, (target) => readEditState(t, account, target.id, ['hours']));
        const wanted = new Map(targets.map((target) => [target.id, target.to]));
        const plans = targets.map((target, i) => {
            const state = states[i];
            const unsound = unsoundReasons(state);
            const current = currentHours(state);
            const noChange = unsound.length === 0 && current === target.to.text;
            const blocked = noChange ? [] : [...unsound, ...blockReasons(state)];
            return {
                id: target.id, current, desired: target.to.text, noChange,
                ...(blocked.length ? { blocked } : {}),
                approvedCurrent: target.from === null ? undefined : target.from.text,
                conflictCheck: async () => currentHours(await readEditState(t, account, target.id, ['hours'])),
                watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, state[f]])),
            };
        });
        let describedIds = [];
        const request = (accepted) => {
            describedIds = accepted.map((p) => p.id);
            const [p] = accepted;
            return planWriteParts(account, HOURS_PATH, hoursBody({ id: p.id, seconds: wanted.get(p.id).seconds }));
        };
        let answered = null;
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'batchUpdateAdDailyDeliverySeconds',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: async (accepted) => {
                const sent = await sendWrite(t, site, buildPlanWrite(request(accepted)));
                answered = sent.data;
                return sent;
            },
            parse: parseHoursAnswer,
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await readEditState(t, account, p.id, ['hours'])])),
            readValue: (row) => currentHours(row),
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: true, maxTargets: 1,
        });
        // A written plan without a restore entry says why. The base leaves `restore` null for a plan whose hours it read as no value — text in parentheses: hours the detail did
        // not carry, or a count that is no multiple of half-hours — and this command drops an entry it would refuse to write back (none set, hours outside 0.5–24). A plan that was not
        // written has no `restore` at all.
        const noRestore = [];
        for (const it of outcome.items) {
            if (it.restore === undefined) continue;
            if (it.restore !== null) {
                try { parseHours(it.restore.to, { label: 'restore' }); continue; } catch { /* hours this command does not write */ }
                it.restore = null;
                outcome.restore = outcome.restore.filter((r) => r.targetId !== it.targetId);
            }
            noRestore.push(it);
        }
        const notes = [...(outcome.notes ?? [])];
        // A plan whose detail has no dailyDeliverySeconds: said whenever a request is (or would be) made for it.
        for (const s of states) {
            if (describedIds.includes(s.id) && s.dailySeconds === null) {
                notes.push(`plan ${s.id}: its detail carries no dailyDeliverySeconds (the field the plan edit form reads), so its current daily hours are unknown — nothing is compared with --to or --from, the read-back cannot confirm the new hours, and there is no restore entry; the detail's deliverySeconds is a different field (the page's fixed duration) and is not read as the hours`);
            }
        }
        if (noRestore.length) {
            notes.push(`no restore entry for ${noRestore.map((it) => `${it.targetId} (it read ${it.currentValue} before)`).join(', ')}: what its daily hours were before is not something this command writes back (none set, unknown because the detail has no dailyDeliverySeconds, or not a multiple of 0.5 hours between 0.5 and 24)`);
        }
        if (notes.length) outcome.notes = notes;
        const answer = answerFlags(answered);
        if (answer?.isAsync === true) {
            ctx.note?.('note: the platform says it processes this change asynchronously (isAsync true): nothing is acknowledged by that alone, and the read-back may still show the old hours — read the plan again later.');
        }
        return finishWrite({
            site, command: 'plan-edit-hours', execute: opts.execute, run: outcome, ctx,
            extra: {
                evidence: describedIds.length ? {
                    grade: 'B', seenOnTheWire: false, readBackFieldGrade: 'C',
                    basis: 'the 推直播间 放量 row editor builds exactly this request (uni-pmc index~37 @6920 `P` → wrapper index~142 @29165); nothing has been captured on the wire; whether ad-detail-plus carries the hours (dailyDeliverySeconds) of such a plan is not known — that is the only field read, deliverySeconds never is',
                } : null,
                requested: describedIds.map((id) => ({ id, hours: wanted.get(id).text, dailyDeliverySeconds: wanted.get(id).seconds })),
                ...(answer ? { answer } : {}),
                state: states.map((s) => ({
                    id: s.id, name: s.name, hours: currentHours(s), hoursKnown: s.dailySeconds !== null, dailySeconds: s.dailySeconds, dailySecondsFrom: s.dailySecondsFrom,
                    marGoal: s.marGoal, smartBidType: s.smartBidType, delivery: s.adDeliveryName, deleted: s.deleted,
                    hoursEditable: s.flags.hours.allowed, hoursLockedBecause: s.flags.hours.because, adlabScene: s.adlabScene, scene: s.scene, sceneProblem: s.sceneProblem,
                })),
            },
        });
    } finally {
        t.close();
    }
}
