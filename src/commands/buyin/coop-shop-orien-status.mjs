// `buyin coop-shop-orien-status`: OPEN or CLOSE a 全店定向合作 — 推广管理 › 全店定向合作, the row's 开启 / 关闭 (WRITE: a preview unless --execute). Function BY-03.05.
//
// The page function: 推广管理 (/dashboard/product/promote-manage), the tab 全店定向合作 (a shop-wide directed cooperation with one creator, at one commission for the shop's products), the row's button —
// 开启 while the cooperation is ended, 关闭 while it is in effect. The page asks 「开启定向合作」 / 「关闭定向合作」: 「开启操作将立即生效,开启后达人将享受该佣金率。」 / 「关闭操作将立即生效,关闭后达人将
// 不再享受该佣金率。」; the platform function is updateOrienPlanStatus (POST /api/orien/updateOrienPlanStatus, a form { id, plan_type: 1, status }, status 1 to open and 0 to close). What changes on
// the platform: at once, the creator does (open) or does not (close) get the cooperation's commission on the shop's products. Closing is not deleting: an ended cooperation stays in the list
// (coop-shop-orien-delete removes an ended one). It is undone with this same command (the result's restore is an agreement for that). It adds no creator and contacts none.
// The request, the answer, the list it reads and reads back, and the page's rules: see coop-shop-orien-common.mjs (evidence grade B, from the page's own code; NOTHING of this family has been
// captured, the list included).
//
// The cooperation is found by its row id in the list (`buyin shop-orien-plans` shows it); --from is the state you approved. A row that already reads the requested state needs no change. The read-back
// is the list again: the row must read the requested state and its commission and creator must be unchanged.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path —
// implemented and verified OFFLINE against a fake platform that answers only the shape the page's code reads; real execution NOT authorized; never executed on a real account; the write was never
// captured and neither was any row or the list's answer.

import { usageError } from '../../errors.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, runCoopWrite, withBlocks,
} from './coop-common.mjs';
import { PAGING_HELP, PAGING_OPTIONS, STATES, STATE_WORDS, cosText, describePlan, maxPagesOption, parseShopOrien, readPlanStates, statusRequest } from './coop-shop-orien-common.mjs';

export const options = { id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, ...PAGING_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin coop-shop-orien-status — OPEN or CLOSE a 全店定向合作, 推广管理 › 全店定向合作 (WRITE: a preview unless --execute)

  --id <cooperation id>  the cooperation (the row's id, as "buyin shop-orien-plans" lists it): ONE a run, like the page's row button
  --to <state>           ${STATE_WORDS.join(' | ')}: open it (开启) or close it (关闭)
  --from <state>         the state you approved (${STATE_WORDS.join(' | ')}): a cooperation that no longer reads it is not written
${AGREEMENT_HELP}  (one target: "to" is ${STATE_WORDS.join(' or ')}, "from" the approved current state)
${PAGING_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the row's 开启 / 关闭 of the 全店定向合作 tab of 推广管理 (the page: 开启 / 关闭操作将立即生效; after a close the creator no longer gets the cooperation's commission); platform function
updateOrienPlanStatus, a form { id, plan_type: 1, status } (1 opens, 0 closes). What it changes: at once, the creator does (open) or does not (close) get the cooperation's commission on the shop's
products. Closing is not deleting (an ended cooperation stays; coop-shop-orien-delete removes one) and adding creators is not covered. Undo it with this command from the result's restore. A
cooperation that already reads the requested state needs no change; one that is not in the list is "not found" and nothing is sent for it. The read-back checks that the row reads the requested state and
that its commission and creator are unchanged.
Not verified: ANY request of this family on the wire — the list's answer, the row's fields, the write's answer and the page's other rules. The row is read the way the page's code reads it, and an answer
that differs is SCHEMA_MISMATCH, not a guess.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

const fromWord = (raw, where) => {
    if (typeof raw !== 'string' || !STATE_WORDS.includes(raw)) throw usageError(`${where} must be one of ${STATE_WORDS.join(', ')} (the state a preview printed)`);
    return raw;
};

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const maxPages = maxPagesOption(opts);
    const fromOf = (raw, id) => fromWord(raw, id === '--from' ? '--from' : `target ${id}: "from"`);
    let targets;
    if (opts.agreement !== undefined) {
        if (opts.to !== undefined) throw usageError('the requested state comes from the agreement: do not give --to with it');
        targets = readTargets(opts, { max: 1, words: STATE_WORDS, fromOf });
    } else {
        if (opts.to === undefined) throw usageError(`--to <${STATE_WORDS.join(' | ')}> is required (or --agreement)`);
        const to = fromWord(opts.to, '--to');
        targets = readTargets(opts, { max: 1, words: STATE_WORDS, fromOf }).map((t) => ({ ...t, to }));
    }
    return runCoopWrite({
        command: 'coop-shop-orien-status', endpointName: 'orien/updateOrienPlanStatus', idKind: 'id', targets, maxTargets: 1, restorable: true,
        parse: parseShopOrien, watchFields: ['commission', 'creator'],
        async read(t, ids, { phase }) {
            const r = await readPlanStates(t, ids, { maxPages, phase });
            const states = new Map();
            for (const [id, s] of r.states) states.set(id, s === null ? null : { ...s, commission: cosText(s), creator: s.userIdStr ?? '(none)' });
            return { states, why: r.why, notes: r.notes, scan: r.scan };
        },
        evaluate(state, target) {
            const blocked = [];
            if (!Object.hasOwn(STATES, state.openStatus)) blocked.push(`open_status is ${state.openStatus}, a value this command does not know (the page reads 1 as in effect and 0 as ended)`);
            return {
                current: state.word, desired: target.to, matches: (v) => v === target.to, noChange: blocked.length === 0 && state.word === target.to, blocked,
                previewDetail: withBlocks(`${describePlan(state)}; it would be ${target.to === 'open' ? 'OPENED: the creator gets the commission again at once' : 'CLOSED: at once the creator no longer gets the commission'}`, blocked),
                watched: { commission: state.commission, creator: state.creator },
            };
        },
        request: (accepted) => statusRequest(accepted[0].state.rawId, accepted[0].target.to === 'open' ? 1 : 0),
        readValue: (state) => state.word,
        extra: (first) => ({ list: { pages: first.scan.pages, total: first.scan.total, complete: first.scan.complete, stable: first.scan.stable } }),
    }, opts, ctx);
}
