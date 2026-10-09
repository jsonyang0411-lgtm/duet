// `qianchuan ai-repair-auto-approve` (WRITE: a preview unless --execute): turn the account's 「AI一键过审 · 自动采纳」 on or off — whether the platform ADOPTS its AI
// repairs of rejected materials into the plans by itself (QC-10 / QC-11: the review of a plan's materials). Turning it on also says what happens to the original,
// rejected material when its repair is adopted: kept, or deleted.
//
// AVAILABILITY (four levels, kept apart): (1) registered and previewable — once the main agent registers it (handoff w4-qc); (2) the execution path is implemented
// and verified OFFLINE against a fake platform that answers only in the shapes the page's code reads; (3) real execution authorized: NO; (4) really executed: NEVER.
//
// EVIDENCE GRADE B for the write — the plan table app's own front-end code (bundle store qianchuan, `qc/uni-pmc/static/js/`, read 2026-10-08); never seen on the wire.
// The STATE READ is grade A for the field it compares: get-repair-pack-info's `data.status` (qianchuan ai-repair-status: captured on 12 page loads, always 0), and it
// reads nothing else — not the card's counts, which the page reads by the status (inactiveData when it is off, activeData when it is on) and which an answer for
// status 1 may leave out (ai-repair-status.mjs autoApproveOf): the way back from "on" must never depend on them.
//   URL table (index~162.7d74bb51.js module 724758 @52623): setRepairAutoApproveStatus "/ad/api/pmc/v1/audit/set-repair-auto-approve-status".
//   Wrapper (index~142.36946386.js @16508 `M`, exported as `i2J` of module 819440): ZP(url, "POST", body) and the WHOLE answer back; the callers treat a status_code
//     other than 0 as the failure ("设置AI修复自动采纳状态失败：<message>") and read nothing else of the answer.
//   ON (index~149.11064348.js @39103, module 406562, the confirm dialog of module 464538): the dialog says 「修复后的新素材会加入原计划投放，可在素材列表或视频库中查看。
//     如需保留原素材请取消下方勾选后点击确定」 over ONE checkbox, 「删除原素材」, which is TICKED by default (`ref(!0)`); 确定 sends
//     i2J({ Status: 1, KeepOriginalMaterial: !<删除原素材 ticked> }) → "开启成功，可在近7日修复记录查看详情". So the page's default turns it on WITH the originals deleted.
//     This command has no default for that: --original keep | delete is required with --to on (keep sends KeepOriginalMaterial true, delete sends false).
//   OFF (async/HeaderBar.f726368a.js @126932, the card's switch): after 「确定要取消自动采纳吗？取消后，AI修复素材需要另行确认采纳后才能用于投放」 it sends
//     i2J({ Status: 0 }) and re-reads the card.
//   The request layer (plan-common.mjs): the account in the QUERY only, Content-Type application/json, the page's qc-* signature, X-CSRFToken when the page transport
//     can read the page's csrftoken cookie (qianchuanWriteContext).
//
// STATE and READ-BACK: the card's status alone (ai-repair-status.mjs autoApproveOf; the card read is the plan table header's request, cardRequest): 0 Inactive = "off",
// 1 Active = "on"; any other code BLOCKS the run (FAILED, nothing sent). Already in the requested state: NO_CHANGE_NEEDED, nothing sent — note that the keep / delete
// choice of a setting that is already on is not shown by any read, so it can neither be compared nor verified (to change it: off, then on again). The read-back reads
// the card again (again after 2.5 s, 4 s, 6 s while it still shows the state from before; reads only, the write is never repeated). ONE TARGET under a fixed name
// (`ai-repair-auto-approve`): no --id, no --agreement.
// RESTORE: the same command with --to <the state read before> (and, to turn it back on, --original as you want it: the choice it had is not readable). It sets the
// SWITCH back and nothing else: turning it off stops further adoption, but the AI repairs the platform adopted into the plans while it was on stay there, and with
// --original delete the originals it deleted do not come back — no command of this tool takes either back (what was adopted shows in qianchuan ai-repair-tasks).
// The result says so in `restoreNote` — in a preview that would send the write, and in a run that changed the switch or may have (it holds a restore entry); a run or
// preview that changes nothing (blocked, already in the state, the --from baseline gone; for a run also: the write refused) carries none.
// Not seen: the answer of this request, status 1, a refusal. What the platform does with materials while it is on is the platform's (see its 近7日修复记录 page).

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { PATH as STATUS_PATH, autoApproveOf, cardRequest } from './ai-repair-status.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const PATH = '/ad/api/pmc/v1/audit/set-repair-auto-approve-status';
export const SETTING_ID = 'ai-repair-auto-approve';
/** RepairAutoApproveStatus: Inactive 0, Active 1 — as this command names the two states. */
export const STATES = Object.freeze({ off: 0, on: 1 });
export const ORIGINAL = Object.freeze({ keep: true, delete: false });

export const options = {
    to: { type: 'string' }, original: { type: 'string' }, from: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan ai-repair-auto-approve — turn the account's AI一键过审 automatic adoption of AI repairs on or off (WRITE: a preview unless --execute)

  --to <on|off>        on: the platform adopts its AI repairs of rejected materials into the plans by itself; off: each repair waits for your adoption
  --original <keep|delete>  required with --to on, refused with --to off: what happens to the original (rejected) material when its repair is adopted —
                       keep sends KeepOriginalMaterial true, delete sends false. The page's own dialog has 「删除原素材」 ticked by default (delete);
                       this command has no default
  --from <on|off>      (optional) the state the card is approved to be in NOW: if it no longer reads it, nothing is sent
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the header card AI一键过审 → 自动采纳 (its switch, and the confirm dialog when it is turned on). One request per run: POST ${PATH}
{ Status: 1, KeepOriginalMaterial: <keep> } to turn it on, { Status: 0 } to turn it off. The card is read first and afterwards (POST ${STATUS_PATH}
{ NeedShowData: true }, what qianchuan ai-repair-status reads) and only its status is compared — the card's counts are not read here: status 0 = off,
1 = on, any other code BLOCKS the run (nothing sent). Already in the requested state: NO_CHANGE_NEEDED, nothing sent — the keep / delete choice of a
setting that is already on is not shown by any read (it can neither be compared nor verified; to change it, turn it off and on again). The read-back is
repeated after 2.5 s, 4 s and 6 s while the card still shows the state from before (reads only; never a second write).
The target is the account's setting under the fixed name ai-repair-auto-approve: no --id, no --agreement.
Availability: registered and previewable once registered; execution path implemented and verified OFFLINE against a fake platform; real execution NOT authorized, never
done. Evidence: the request is the page's own code (grade B; never seen on the wire); the status field of the read is grade A (only status 0 was ever seen).
${OUTCOMES_HELP}Restore: the same command with --to <the state it read before> — and, to turn it back on, --original as you want it (the choice it had is not readable).
It sets the switch back and nothing else: turning it off stops further adoption, but the AI repairs the platform adopted into the plans while it was on stay there,
and with --original delete the originals it deleted do not come back (no command of this tool takes either back; qianchuan ai-repair-tasks shows what was adopted).
The result says so in restoreNote: for a preview that would send the write and for a run that changed the switch or may have. A run or preview that changes nothing (blocked,
already in the state, the --from baseline gone; for a run also: the write refused) carries none. Agree on this in writing before a real run.
`;

function stateOption(v, label) {
    if (typeof v !== 'string' || !Object.hasOwn(STATES, v)) throw usageError(`${label} must be on or off (got "${String(v).slice(0, 40)}")`);
    return v;
}

/** What the run asks for: { to, original, from }; every problem is a usage error. */
export function requestOf(opts) {
    if (opts.to === undefined) throw usageError('--to is required: on | off');
    const to = stateOption(opts.to, '--to');
    if (to === 'on' && opts.original === undefined) throw usageError('--original keep|delete is required with --to on: what happens to the original material when its AI repair is adopted (the page\'s dialog defaults to delete; this command has no default)');
    if (to === 'off' && opts.original !== undefined) throw usageError('--original applies to --to on only (turning it off sends only { Status: 0 })');
    if (opts.original !== undefined && !Object.hasOwn(ORIGINAL, opts.original)) throw usageError(`--original must be keep or delete (got "${String(opts.original).slice(0, 40)}")`);
    return { to, original: opts.original ?? null, from: opts.from === undefined ? null : stateOption(opts.from, '--from') };
}

/** The request body: the page's literal { Status, KeepOriginalMaterial } for on, { Status: 0 } for off. */
export function switchBody(to, original) {
    if (to === 'off') return { Status: STATES.off };
    if (!Object.hasOwn(ORIGINAL, original ?? '')) throw new TypeError('switchBody: turning it on needs keep or delete');
    return { Status: STATES.on, KeepOriginalMaterial: ORIGINAL[original] };
}

/** The card's state as this command compares it, from its status alone (autoApproveOf): 'on' / 'off', or a block reason for another code. */
export function stateText(autoApprove) {
    if (autoApprove.code === STATES.on) return { value: 'on', block: null };
    if (autoApprove.code === STATES.off) return { value: 'off', block: null };
    return { value: null, block: `the card's status code is ${autoApprove.code}, neither 0 (Inactive) nor 1 (Active); what this write means then was never seen` };
}

/** What the way back does and does not undo, for a run that changes (or would change) the switch towards `to`. */
export function restoreNoteOf(to) {
    return to === 'on'
        ? 'the restore (--to off) sets the switch back and nothing else: it stops further automatic adoption, but the AI repairs the platform adopted into the plans while it was on stay there, and with --original delete the originals it deleted do not come back — no command of this tool takes either back (qianchuan ai-repair-tasks shows what was adopted)'
        : 'the restore (--to on) needs --original keep|delete again: the choice the setting had is not shown by any read; turning it off did not take back the AI repairs adopted while it was on';
}

/** The answer, in the structure runWritePlan attributes from: the callers read nothing but status_code, so nothing inside `data` is read. */
export function parseSwitchAnswer(_data, options) {
    return parseWriteResponse({}, { ...options, idKind: 'setting' });
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const { to, original, from } = requestOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanWriteContext(t, opts);
        const what = 'AI一键过审 get-repair-pack-info';
        // the status alone: the card's counts are advice and status-dependent, and must never stop this write or its way back
        const readCard = async () => autoApproveOf(await readJson(t, site, cardRequest(site, account), { what }), what);
        const before = await readCard();
        const state = stateText(before);
        const shown = (a) => stateText(a).value ?? `(status ${a.code})`;
        const plan = {
            id: SETTING_ID,
            current: state.value ?? `(status ${before.code})`,
            desired: to,
            // a blocked state has no value, so it is never "already in the requested state"
            noChange: state.value === to,
            ...(state.block !== null ? { blocked: [state.block] } : {}),
            approvedCurrent: from ?? undefined,
            conflictCheck: async () => shown(await readCard()),
        };
        const request = () => planWriteParts(account, PATH, switchBody(to, original));
        let reads = 0;
        const watched = watchRefusal(() => sendWrite(t, site, buildPlanWrite(request())));
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'setting', endpointName: 'set-repair-auto-approve-status',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: watched.send,
            parse: parseSwitchAnswer,
            verify: patientVerify(async () => {
                const back = await readCard();
                reads += 1;
                return new Map([[SETTING_ID, shown(back)]]);
            }, (p, observed) => observed !== undefined && observed === p.current, { pause: ctx.sleep, refused: () => watched.flag.refused }),
            restorable: true, maxTargets: 1,
        });
        if (to === 'on' && state.value === 'on') ctx.note?.('note: it is already on; the keep / delete choice of the current setting is not shown by any read (to change it, turn it off and on again)');
        // What its way back does not undo is said by a run that changes the switch — or, as a preview, would send the write — and by nothing else. An executed run says it
        // when its result holds a restore entry: the rows that changed the switch or may have keep one (VERIFIED_SUCCESS, ACCEPTED_UNVERIFIED, OBSERVED_DESIRED_STATE,
        // INDETERMINATE); a refused write (FAILED), a --from baseline that no longer held (STATE_CONFLICT) and a request that changes nothing keep none. A preview says it when
        // its row is still PREVIEW — not NO_CHANGE_NEEDED (already in the state) and not STATE_CONFLICT (the preview already found the baseline gone: an execution would
        // not send it) — and the state is not blocked (a blocked row stays PREVIEW, flagged, and nothing would be sent).
        const changesSwitch = outcome.executed ? outcome.restore.length > 0 : outcome.items[0].outcome === OUTCOME.PREVIEW && state.value !== null;
        return finishWrite({
            site, command: 'ai-repair-auto-approve', execute: opts.execute, run: outcome, ctx,
            extra: {
                to, ...(original === null ? {} : { original, keepOriginalMaterial: ORIGINAL[original] }),
                state: { autoApprove: before },
                ...(reads > 1 ? { readBack: { reads } } : {}),
                ...(changesSwitch ? { restoreNote: restoreNoteOf(to) } : {}),
                ...(to === 'on' ? { notVerifiable: 'the keep / delete choice (KeepOriginalMaterial) is not shown by any read: only the on / off state is read back' } : {}),
                evidence: {
                    grade: 'B', seenOnTheWire: false,
                    basis: 'the AI一键过审 card: its confirm dialog to turn it on (uni-pmc index~149 module 406562, dialog module 464538 with 删除原素材 ticked by default) and its switch to turn it off (HeaderBar @126932) → index~142 @16508 `M`; the read is the card\'s status alone, from the request qianchuan ai-repair-status sends (grade A)',
                },
                platformEffects: to === 'on'
                    ? ['While it is on the platform adopts its AI repairs of rejected materials into the plans by itself (the page: 修复后的新素材会加入原计划投放).', original === 'delete' ? 'delete: the original (rejected) material is deleted when its repair is adopted.' : 'keep: the original material is kept when its repair is adopted.']
                    : ['While it is off each AI repair waits for your adoption (the page: 取消后，AI修复素材需要另行确认采纳后才能用于投放).'],
            },
        });
    } finally {
        t.close();
    }
}
