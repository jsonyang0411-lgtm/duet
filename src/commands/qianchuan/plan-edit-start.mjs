// `qianchuan plan-edit-start`: change the START DATE of ONE 全域推广 · 推商品 控成本 plan that runs between two dates, through the plan's EDIT form — the form's
// schedule field, saved with the whole-plan request POST /ad/api/creation/v1/ad/update. The end date stays as it is (plan-edit-schedule changes the end through
// the plan table's own request). The form, its reads and the run are shared (edit-form-body.mjs, edit-form-reads.mjs, edit-form-write.mjs).
//
// AVAILABILITY: registered and previewable; execution path verified OFFLINE against a fake platform that answers only in the shapes the page's code reads, and executed for real once on
// 2026-10-09 (docs/VALIDATION.md section 35): the start date of a plan this tool had made itself moved by one day, one update, VERIFIED_SUCCESS. No update request of the page's own has
// ever been captured: grade B. That approval covered that run only: a new real run needs a new written agreement.
//
// WHAT THE PAGE LETS AN OPERATOR DO (bundle store qianchuan, app `qc/uni-creation`, read 2026-10-08): the schedule field of the edit form (56549 `tv`, index~107
// @33781) is given `radioDisabled: r, disabled: [r, false]` with r = isEdit && !window.whiteList.uni_modify_delivery_date — so in edit mode the START date picker
// and the 长期 / 起止 choice are LOCKED unless the account's whitelist has uni_modify_delivery_date; the end date picker is not. This command reads that flag
// (get-whitelist) and refuses on an account without it. With it, a click on a start day sets that day's startOf("day") (the range picker, index~60 module 12054 `T`,
// in the browser's time zone — Beijing time here), and when that start is after the plan's end the picker moves the END too (`l.isAfter(o) && (o = l.add(duringTime,
// "day"))`): this command refuses such a start instead of moving the end. The picker disables days before today (`$`: t.isBefore(now − 1 day)) and after
// 2038-01-01 (maxSelectDate): both are usage errors here. The schedule field's edit initializer (module 1071 `Edit`, index~104 @7125) holds startDate = the plan's
// startTime, endDate = its endTime; its update transformer (@9258) sends scheduleType, startTime and endTime: only orderInfo.adUpdateInfo.startTime differs
// from the unchanged form. A long-term plan (scheduleType 1) has no start date in its form (only the 长期 choice, which is locked as above): refused.
// READ-BACK: the day the plan reads is the main check (`currentOf`); the time is checked too (`alsoRequested`): the request carries 00:00:00 of the day, and a plan that reads
// the day but another second of it (what a platform that moves a start of today to the current time would give — not seen) ends ACCEPTED_UNVERIFIED, not VERIFIED_SUCCESS (the
// intended path adDetailInfo.startTime is set aside from the every-other-field comparison, so nothing else would notice).
// RESTORE: --to <the start date it read before> — not offered when that date is before today (the page's picker does not offer it); the time of day of the old
// start is not restored (the form writes 00:00:00 of the day).

import { usageError } from '../../errors.mjs';
import { beijingDate, beijingTime } from '../../read.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, parseIdList } from '../../write-command.mjs';
import { ACCOUNT_OPTIONS } from './common.mjs';
import { SCHEDULE } from './edit-form-body.mjs';
import { FORM_HELP, agreementTarget, runFormEdit } from './edit-form-write.mjs';
import { withSchedule } from './edit-overall-body.mjs';
import { OVERALL_HELP, withOverall } from './edit-overall-write.mjs';
import { ID_HINT, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP } from './plan-common.mjs';

/** The page's latest selectable date (56549 `tv`: maxSelectDate "2038-01-01"). */
export const MAX_DATE = '2038-01-01';

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-edit-start — change the start date of ONE 推商品 控成本 plan that runs between two dates, through its edit form (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --to <date>          the start date (YYYY-MM-DD, Beijing time): from today (the page's picker offers no earlier day) to ${MAX_DATE}, not after the plan's end
  --from <date>        (optional) the start date the plan is approved to have NOW: a plan that no longer reads it is not written
  --agreement <file>   { "targets": [ { "id": "<plan>", "to": "2026-10-20", "from": "2026-10-15" } ] } — exactly one target
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the start date of the 投放时间 field of a 全域推广 推商品 plan's edit form, saved with 保存. The page locks the start date (and the 长期 / 起止 choice) in
edit mode unless the account's whitelist has uni_modify_delivery_date: on any other account this command is refused. The start is 00:00:00 (Beijing time) of the day;
a start after the plan's end is refused (the page's picker would move the end as well); a long-term plan has no start date in its form and is refused. The body differs
from the unchanged form only at orderInfo.adUpdateInfo.startTime; the end is sent as the plan has it. The read-back holds the start to the second: a plan that reads the
requested day but another time of it is not called verified (ACCEPTED_UNVERIFIED; nothing is sent again). The end date is changed with qianchuan plan-edit-schedule.
${SCOPE_HELP}${FORM_HELP}${OVERALL_HELP}On a 乘方 plan the start date is the multi page's schedule field (index~104 @7462, @9258): unlocked in edit by the same whitelist flag (uni_modify_delivery_date, index~106 @71133) — without it
the page's field is disabled and this command is refused — and sent as orderInfo.adUpdateInfo.startTime, the only key path that differs from the unchanged form.
${OUTCOMES_HELP}${RESTORE_HELP}A start date before today has no restore entry (the page's picker does not offer it); the time of day of an old start is not restored.
`;

const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** A start date as the command takes it; one to WRITE (`today` given) must be from today to MAX_DATE. Usage errors only. */
export function parseStart(value, { label, today = null }) {
    if (!isDay(value)) throw usageError(`${label} must be a real date like 2026-10-20 (Beijing time; got ${typeof value === 'string' ? JSON.stringify(value.slice(0, 40)) : value === null ? 'null' : typeof value})`);
    if (today !== null && value < today) throw usageError(`${label} ${value} is before today (${today}, Beijing): the page's date picker offers no earlier day`);
    if (value > MAX_DATE) throw usageError(`${label} ${value} is after ${MAX_DATE}, the page's latest selectable date`);
    return value;
}

/** The target: { id, change: { to }, from } from the flags or an agreement. Usage errors only. */
export function targetsOf(opts, { today }) {
    const fromAgreement = agreementTarget(opts, ['id', 'to', 'from'], (t) => ({
        id: t.id, change: { to: parseStart(t.to, { label: `agreement target ${t.id}: "to"`, today }) }, from: t.from === null ? null : parseStart(t.from, { label: `agreement target ${t.id}: "from"` }),
    }));
    if (fromAgreement) return fromAgreement;
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.to === undefined) throw usageError('--to is required: the start date (YYYY-MM-DD)');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    return { id, change: { to: parseStart(opts.to, { label: '--to', today }) }, from: opts.from === undefined ? null : parseStart(opts.from, { label: '--from' }) };
}

/** Unix seconds of 00:00:00 Beijing time of a day: the picker's startOf("day"). */
export function startOfDayUnix(day) {
    const [y, m, d] = day.split('-').map(Number);
    return Date.UTC(y, m - 1, d, -8, 0, 0) / 1000;
}

/** The start date (Beijing) of a plan with dates; "long-term" for scheduleType 1; a text no date equals for anything else. */
export function startText(facts) {
    if (facts.scheduleType === SCHEDULE.FROMTIME) return 'long-term';
    if (facts.scheduleType !== SCHEDULE.STARTEND) return `(unknown: scheduleType ${facts.scheduleType})`;
    return beijingDate(0, Number(facts.startTime) * 1000);
}

const baseSpec = {
    command: 'plan-edit-start',
    targetOf: (opts, { today }) => targetsOf(opts, { today }),
    currentOf: (facts) => startText(facts),
    unsound: (facts) => (facts.scheduleType === SCHEDULE.STARTEND ? []
        : [`the plan's schedule type is ${facts.scheduleType === SCHEDULE.FROMTIME ? 'long-term (1)' : facts.scheduleType}: its form has no start date to change (the 长期 / 起止 choice is locked in edit mode without the whitelist flag uni_modify_delivery_date, and this command does not change the schedule type)`]),
    desiredOf: (target) => target.change.to,
    blockReasons: (target, c) => {
        const reasons = [];
        if (!c.accountFacts.uniModifyDeliveryDate) {
            reasons.push('the edit form locks the start date on this account: its whitelist has no uni_modify_delivery_date (index~107 @33781: radioDisabled and the start picker are disabled in edit mode without it)');
        }
        if (startOfDayUnix(target.change.to) > Number(c.facts.endTime)) {
            reasons.push(`the start ${target.change.to} would be after the plan's end (${beijingDate(0, Number(c.facts.endTime) * 1000)}): the page's picker would then move the end date too (index~60 module 12054 \`T\`); change the end first (qianchuan plan-edit-schedule)`);
        }
        return reasons;
    },
    apply: (model, target) => ({ ...model, schedule: { ...model.schedule, startDate: startOfDayUnix(target.change.to) } }),
    intended: () => ({ body: ['orderInfo.adUpdateInfo.startTime'], required: ['orderInfo.adUpdateInfo.startTime'], detail: ['adDetailInfo.startTime'] }),
    // `value` is the DAY (Beijing) the plan reads; the request carries 00:00:00 of it, and the read-back holds the platform to the second: a platform that keeps the day but stores
    // another time of it is not VERIFIED_SUCCESS — the intended path is set aside from the other-fields comparison, so only this says so
    alsoRequested: (target) => {
        const sent = startOfDayUnix(target.change.to);
        return [{ field: 'startTime', desired: beijingTime(sent), matches: (row) => Number(row.startTime) === sent, observed: (row) => beijingTime(row.startTime) }];
    },
    restoreAllowed: (entry, { today }) => typeof entry.to === 'string' && entry.to >= today,
    restoreNote: 'the start date it read before is earlier than today, which the page\'s date picker does not offer (it disables days before today); currentValue says what it was',
    effects: () => ['the platform starts delivering the plan on the new start date by its own rules (a later start holds delivery back until then; an earlier one may start it today)'],
};

// THE 乘方 BRANCH (built from the saved page code of the multi-抖音号 edit form; run for real on 2026-10-11, docs/VALIDATION.md section 52): the multi page's schedule field is the same module (1071) and the same lock (`t = isEdit &&
// !whiteList.uni_modify_delivery_date`, index~106 @71133: the radios and the START picker are disabled without the flag, the end picker is not), its update transformer the same (@9258).
const spec = withOverall(baseSpec, {
    blockReasons: (target, c) => {
        const reasons = [];
        if (!c.accountFacts.uniModifyDeliveryDate) {
            reasons.push('the edit form locks the start date on this account: its whitelist has no uni_modify_delivery_date (index~106 @71133: radioDisabled and the start picker are disabled in edit mode without it)');
        }
        if (startOfDayUnix(target.change.to) > Number(c.facts.endTime)) {
            reasons.push(`the start ${target.change.to} would be after the plan's end (${beijingDate(0, Number(c.facts.endTime) * 1000)}): the page's picker would then move the end date too (index~60 module 12054 \`T\`); change the end first (qianchuan plan-edit-schedule)`);
        }
        return reasons;
    },
    apply: (model, target) => withSchedule(model, { ...model.schedule, startDate: startOfDayUnix(target.change.to) }),
    intended: () => ({ body: ['orderInfo.adUpdateInfo.startTime'], required: ['orderInfo.adUpdateInfo.startTime'], detail: ['adDetailInfo.startTime'] }),
    alsoRequested: baseSpec.alsoRequested,
    effects: baseSpec.effects,
});

export async function run(opts, ctx) {
    return runFormEdit(opts, ctx, spec);
}
