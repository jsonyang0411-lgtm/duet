// `buyin coop-shop-orien-delete`: DELETE an ended 全店定向合作 — 推广管理 › 全店定向合作, the row's 删除 (WRITE: a preview unless --execute). Function BY-03.08. IRREVERSIBLE here.
//
// The page function: 推广管理 (/dashboard/product/promote-manage), the tab 全店定向合作, the row's 删除 — disabled while the cooperation is in effect (「生效中定向合作达人不支持删除」), so only an ENDED
// cooperation can be deleted; the page asks 「确认删除定向合作？」: 「删除后将无法查看该达人的全店定向合作记录」; the platform function is delOrienPlan (POST /api/orien/delOrienPlan, a form { id, plan_type: 1 }).
// What changes on the platform: the cooperation's record disappears from the shop's list and, the page says, can no longer be looked at. This tool cannot bring it back (restorable: false, the
// result's restore is empty on purpose); whether the same creator can be given a cooperation again is the platform's adding flow (a UID or phone number and a SMS code: not covered). It is not
// closing a cooperation (coop-shop-orien-status closes it and keeps the row) and it never contacts a creator. A cooperation that is in effect is blocked here, as the page blocks it: close it first.
// The request, the answer, the list it reads and reads back, and the page's rules: see coop-shop-orien-common.mjs (evidence grade B, from the page's own code; NOTHING of this family has been
// captured, the list included).
//
// The cooperation is found by its row id in the list (`buyin shop-orien-plans` shows it); --from is the creator UID text you approved, the guard against deleting the wrong row. The read-back proves
// the delete only by reading the WHOLE list, stably, without the row, and checks that the rows the run was not about are all still there; a list that could not be read to its end proves nothing, and
// the row is then ACCEPTED_UNVERIFIED, never a success.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path —
// implemented and verified OFFLINE against a fake platform that answers only the shape the page's code reads; real execution NOT authorized; never executed on a real account; the write was never
// captured and neither was any row or the list's answer.

import { usageError } from '../../errors.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, runCoopWrite, withBlocks,
} from './coop-common.mjs';
import { PAGING_HELP, PAGING_OPTIONS, deleteRequest, describePlan, maxPagesOption, parseShopOrien, readPlanStates } from './coop-shop-orien-common.mjs';

export const options = { id: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, ...PAGING_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin coop-shop-orien-delete — DELETE an ended 全店定向合作 — CANNOT BE UNDONE here (WRITE: a preview unless --execute)

  --id <cooperation id>  the cooperation (the row's id, as "buyin shop-orien-plans" lists it): ONE a run, like the page's row button
  --from <uid>           the creator's UID text as the list shows it (userIdStr): a row that no longer reads it is not deleted
${AGREEMENT_HELP}  (one target: "to" must be "deleted", "from" the approved creator UID)
${PAGING_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the row's 删除 of the 全店定向合作 tab of 推广管理 (the page: it is disabled while the cooperation is in effect; 删除后将无法查看该达人的全店定向合作记录); platform function delOrienPlan,
a form { id, plan_type: 1 }. What it changes: the cooperation's record is removed from the shop's list. This tool cannot bring it back (the result's restore is empty on purpose). It is not a close
(coop-shop-orien-status closes and keeps the row), it adds no creator and it never contacts one. A cooperation that is in effect is blocked, as the page blocks it: close it first. One that is not in the
list is "not found" and nothing is sent for it. The read-back proves a delete only by reading the whole list, stably, without the row (and checks that no other row went); otherwise the row is
ACCEPTED_UNVERIFIED.
Not verified: ANY request of this family on the wire — the list's answer, the row's fields, the write's answer and the page's other rules. The row is read the way the page's code reads it, and an answer
that differs is SCHEMA_MISMATCH, not a guess.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

/** --from / an agreement's "from": the creator UID text the list shows (any non-empty text). */
function approvedUid(raw, where) {
    if (typeof raw !== 'string' && typeof raw !== 'number') throw usageError(`${where}: the approved creator UID must be text`);
    const text = String(raw).trim();
    if (text === '') throw usageError(`${where}: the approved creator UID must not be empty`);
    return text;
}

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const maxPages = maxPagesOption(opts);
    const targets = readTargets(opts, { max: 1, words: ['deleted'], fromOf: (raw, id) => approvedUid(raw, id === '--from' ? '--from' : `target ${id}: "from"`) });
    const asked = new Set(targets.map((t) => t.id));
    let baseline = null; // the rows the run is not about that the plan-time read saw
    return runCoopWrite({
        command: 'coop-shop-orien-delete', endpointName: 'orien/delOrienPlan', idKind: 'id', targets, maxTargets: 1, restorable: false,
        parse: parseShopOrien, watchFields: ['kept'],
        async read(t, ids, { phase }) {
            const r = await readPlanStates(t, ids, { maxPages, phase });
            if (phase === 'plan') baseline = new Set([...r.scan.rows.keys()].filter((id) => !asked.has(id)));
            // How many of the baseline are still listed: only a complete read can say (one that stopped at the row it found would undercount).
            const kept = phase === 'plan' ? baseline.size : r.scan.complete ? [...baseline].filter((id) => r.scan.rows.has(id)).length : undefined;
            const states = new Map();
            for (const [id, s] of r.states) {
                if (s !== null) states.set(id, { ...s, ...(kept === undefined ? {} : { kept }), absent: false });
                // After the send a proven absence is a ROW (so that the other rows can be checked against the first read), which reads as no value; before it, it is "not found".
                else states.set(id, phase === 'verify' ? { id, userIdStr: null, kept, absent: true } : null);
            }
            return { states, why: r.why, notes: r.notes, scan: r.scan };
        },
        evaluate(state) {
            const blocked = [];
            if (state.openStatus !== 0) blocked.push(`open_status is ${state.openStatus}: the page disables 删除 unless the cooperation has ended (open_status 0; 「生效中定向合作达人不支持删除」) — close it first with coop-shop-orien-status`);
            return {
                current: state.userIdStr ?? '(no uid)', desired: 'deleted', noChange: false, blocked, watched: { kept: state.kept },
                previewDetail: withBlocks(`${describePlan(state)}; deleting it removes the cooperation's record from the shop's list and cannot be undone here (the page: the record can no longer be looked at)`, blocked),
            };
        },
        request: (accepted) => deleteRequest(accepted[0].state.rawId),
        readValue: (state) => (state.absent ? null : (state.userIdStr ?? '(no uid)')),
        extra: (first) => ({ list: { pages: first.scan.pages, total: first.scan.total, complete: first.scan.complete, stable: first.scan.stable } }),
    }, opts, ctx);
}
