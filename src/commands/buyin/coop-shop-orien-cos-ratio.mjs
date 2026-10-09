// `buyin coop-shop-orien-cos-ratio`: CHANGE the commission of an open 全店定向合作 — 推广管理 › 全店定向合作, the pencil beside the commission (WRITE: a preview unless --execute). Function BY-03.06.
//
// The page function: 推广管理 (/dashboard/product/promote-manage), the tab 全店定向合作, the edit icon beside a row's commission (shown only while the cooperation is in effect): an editor asks for
// the commission — one number, or two for a row that also has an ad commission (日常 and 投广) — and 确定 sends it; the platform function is setOrienPlanCosRatio (POST
// /api/orien/setOrienPlanCosRatio, a form { id, cos_ratio, [cos_ratio_ad], plan_type: 1 }; cos_ratio_ad only for a row that has an ad commission). What changes on the platform: the commission the
// creator gets on the shop's products under this cooperation — the page calls it a change of the 佣金率 of a 定向合作 and the platform decides when it applies. It is a change of terms for a named
// creator: it is undone by writing the old commission back with this same command (the result's restore is an agreement for that), it adds no creator and it contacts none. The request, the
// answer, the list it reads and reads back, and the page's rules: see coop-shop-orien-common.mjs (evidence grade B, from the page's own code; NOTHING of this family has been captured, the list
// included).
//
// The cooperation is found by its row id in the list (`buyin shop-orien-plans` shows it); --from is the commission you approved ("30", or "30/40" for a row with an ad commission). The commission is a
// whole number of 0 to 80 (the platform decides beyond that, and its words come back as they are). A closed cooperation is blocked, as the page shows the edit icon only for an open one; a row that has an
// ad commission needs --cos-ratio-ad and one that has none must not get it (the editor offers what the row has). The page calls a row "without" one only when cos_ratio_ad is -1, so a row that carries no
// cos_ratio_ad at all counts as having one (coop-shop-orien-common.mjs: `hasAd`). The read-back is the list again: the row must read the requested commission and its
// state and creator must be unchanged.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path —
// implemented and verified OFFLINE against a fake platform that answers only the shape the page's code reads; real execution NOT authorized; never executed on a real account; the write was never
// captured and neither was any row or the list's answer.

import { usageError } from '../../errors.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, runCoopWrite, withBlocks,
} from './coop-common.mjs';
import { COS_RATIO_MAX, PAGING_HELP, PAGING_OPTIONS, cosRatioRequest, cosRatioValue, cosText, describePlan, maxPagesOption, parseShopOrien, readPlanStates } from './coop-shop-orien-common.mjs';

export const options = {
    id: { type: 'string' }, 'cos-ratio': { type: 'string' }, 'cos-ratio-ad': { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, ...PAGING_OPTIONS,
    'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin coop-shop-orien-cos-ratio — CHANGE the commission of an open 全店定向合作, 推广管理 › 全店定向合作 (WRITE: a preview unless --execute)

  --id <cooperation id>  the cooperation (the row's id, as "buyin shop-orien-plans" lists it): ONE a run, like the page's editor
  --cos-ratio <n>        the daily commission after the write: a whole number of 0 to ${COS_RATIO_MAX}
  --cos-ratio-ad <n>     the ad commission (投广), 0 to ${COS_RATIO_MAX}: required for a row that has one, refused for a row that has none (the page says "none" only for cos_ratio_ad -1: a row without that key has one)
  --from <text>          the commission you approved: "30", or "30/40" (daily / ad) for a row with an ad commission; a row that no longer reads it is not written
${AGREEMENT_HELP}  (one target: "to" is "30" or "30/40", "from" the approved current commission)
${PAGING_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the edit icon beside the commission of a row of the 全店定向合作 tab of 推广管理 (only while the cooperation is in effect); platform function setOrienPlanCosRatio, a form { id, cos_ratio,
[cos_ratio_ad], plan_type: 1 }. What it changes: the commission the creator gets on the shop's products under this cooperation (the page's editor asks for two numbers only for a row that has an
ad commission). Undo it by writing the old commission back with this command (the result's restore). A closed cooperation is blocked; a row that already reads the requested commission needs no change;
one that is not in the list is "not found" and nothing is sent for it. The platform may refuse a commission outside what it allows for the row (the editor is given the row's low_cos_limit); its words
come back as they are. The read-back checks that the row reads the requested commission and that its state and creator are unchanged.
Not verified: ANY request of this family on the wire — the list's answer, the row's fields, the write's answer, the range the editor allows and whether the row's low_cos_limit is a hard floor. The row is
read the way the page's code reads it, and an answer that differs is SCHEMA_MISMATCH, not a guess.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

/** The commission as text ("30", "30/40"): what --cos-ratio / --cos-ratio-ad make, and what an agreement's "to" / "from" carry. */
function parseCos(raw, where) {
    const text = typeof raw === 'number' ? String(raw) : raw;
    if (typeof text !== 'string') throw usageError(`${where} must be a commission such as 30, or 30/40 for a row with an ad commission`);
    const parts = text.split('/');
    if (parts.length > 2) throw usageError(`${where} must be a commission such as 30, or 30/40 for a row with an ad commission`);
    const cos = cosRatioValue(parts[0], `${where} (the daily commission)`);
    const ad = parts.length === 2 ? cosRatioValue(parts[1], `${where} (the ad commission)`) : null;
    return { cos, ad, text: ad === null ? String(cos) : `${cos}/${ad}` };
}

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const maxPages = maxPagesOption(opts);
    const fromOf = (raw, id) => parseCos(raw, id === '--from' ? '--from' : `target ${id}: "from"`).text;
    let targets;
    let wanted;
    if (opts.agreement !== undefined) {
        if (opts['cos-ratio'] !== undefined || opts['cos-ratio-ad'] !== undefined) throw usageError('the commission comes from the agreement: do not give --cos-ratio / --cos-ratio-ad with it');
        targets = readTargets(opts, { max: 1, fromOf, valueOf: (to, id) => { wanted = parseCos(to, `target ${id}: "to"`); return wanted.text; } });
    } else {
        if (opts['cos-ratio'] === undefined) throw usageError('--cos-ratio <n> is required (or --agreement)');
        const cos = cosRatioValue(opts['cos-ratio'], '--cos-ratio');
        const ad = opts['cos-ratio-ad'] === undefined ? null : cosRatioValue(opts['cos-ratio-ad'], '--cos-ratio-ad');
        wanted = { cos, ad, text: ad === null ? String(cos) : `${cos}/${ad}` };
        targets = readTargets(opts, { max: 1, fromOf }).map((t) => ({ ...t, to: wanted.text }));
    }
    return runCoopWrite({
        command: 'coop-shop-orien-cos-ratio', endpointName: 'orien/setOrienPlanCosRatio', idKind: 'id', targets, maxTargets: 1, restorable: true,
        parse: parseShopOrien, watchFields: ['word', 'creator'],
        async read(t, ids, { phase }) {
            const r = await readPlanStates(t, ids, { maxPages, phase });
            const states = new Map();
            for (const [id, s] of r.states) states.set(id, s === null ? null : { ...s, creator: s.userIdStr ?? '(none)' });
            return { states, why: r.why, notes: r.notes, scan: r.scan };
        },
        evaluate(state) {
            const blocked = [];
            if (state.openStatus !== 1) blocked.push(`open_status is ${state.openStatus}: the page shows the edit icon only while the cooperation is in effect (open_status 1) — open it first with coop-shop-orien-status`);
            // The page's own test is `-1 !== cos_ratio_ad`: only -1 is "no ad commission", so a row with no such key counts as having one (the editor then asks for both numbers).
            if (state.hasAd && wanted.ad === null) blocked.push(`the row has an ad commission (${state.cosRatioAd === null ? 'the row carries no cos_ratio_ad, and the page reads anything but -1 as having one' : `${state.cosRatioAd}%`}): the editor asks for both, so give --cos-ratio-ad (or "N/M")`);
            if (!state.hasAd && wanted.ad !== null) blocked.push('the row has no ad commission: the editor offers a second number only for a row that has one, so --cos-ratio-ad is refused for it (its cos_ratio_ad is -1)');
            const current = cosText(state);
            return {
                current, desired: wanted.text, matches: (v) => v === wanted.text, noChange: blocked.length === 0 && current === wanted.text, blocked,
                previewDetail: withBlocks(`${describePlan(state)}; the commission would become ${wanted.text}%`, blocked), watched: { word: state.word, creator: state.creator },
            };
        },
        request: (accepted) => cosRatioRequest(accepted[0].state.rawId, wanted.cos, wanted.ad),
        readValue: (state) => cosText(state),
        extra: (first) => ({ list: { pages: first.scan.pages, total: first.scan.total, complete: first.scan.complete, stable: first.scan.stable } }),
    }, opts, ctx);
}
