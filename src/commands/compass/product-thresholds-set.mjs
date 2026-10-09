// `compass product-thresholds-set` (WRITE): change one of the two alert thresholds of 罗盘 商品列表 — 成交下降异常设置 (pay) or 流量下降异常设置 (flow) — CP-06.W03.
//
// PLATFORM FUNCTION: 罗盘 › 商品 › 商品列表 (page /shop/commodity/product-list), the dialogs 成交下降异常设置 and 流量下降异常设置 that the list's toolbar opens, and
// their 确定 button. STATE CHANGE the platform makes: the shop's setting of how a product's drop is judged "abnormal" — either the platform's recommendation
// ("结合历史数据与同行情况定义异常", the default) or the shop's own two percentages (近1天 / 近7天 降幅 ≥ N%) — for sales (成交) or for traffic (流量). It decides which
// products the list flags as abnormal; no product, price, stock, listing or campaign is touched. It is not a delete; the way back is this same command with the
// old values (RESTORE below).
//
// AVAILABILITY (four separate levels): (1) registration-ready and previewable — options, help, preview and tests pass; (2) execution path verified OFFLINE —
// identity precheck, one send, per-target verdict, independent read-back, restore — against a stand-in platform that answers only in the shapes the page's code
// and the captured answers show; (3) real execution authorized: no; (4) really executed and independently read back: no. EVIDENCE GRADE of the request: B (built
// from the page's own front-end code, cited below); no write was seen on the wire. The READ it stands on (get_abnormal_threshold) is two captured answers.
//
// THE REQUEST, as the page's code builds it (public bundles, read 2026-09-30 through the local bundle store). Both dialogs are the component `em` of
// compass/merchandise/static/js/async/shop_product_list.7c16de40.js (@12687): two boxes — "default" (结合历史数据与同行情况定义异常，推荐) and "custom" (自定义异常:
// 近1天{成交|流量}降幅 ≥ [input]% and 近7天… ≥ [input]%, the inputs being `min:0,max:100,precision:2`, unit %) — and its 确定 button calls
//     onOk({innerThreshold1d:c, innerThreshold7d:p, innerThresholdType:f})        (@13343; c, p and f start as the stored values and follow the inputs / the box)
// The 成交 dialog's onOk (@50450) then sends
//     (0,Z.u5W)({data:{abnormal_threshold_1d:l,abnormal_threshold_7d:t,use_customize:n===ep.custom,abnormal_threshold_product_show_1d:eV,abnormal_threshold_product_show_7d:eJ,use_customize_product_show:eQ===ep.custom}})
// and the 流量 dialog's (@51091) the same object with the two halves the other way round (eR, eW, eL===custom for the first three; l, t, n===custom for the last three).
// `ep={default:"default",custom:"custom"}` (@12637). eR / eW / eV / eJ start at 0 and eL / eQ at "default" (@17240) and the load (@34926) fills them from
// get_abnormal_threshold: every stored number that is not 0, and "custom" only when the flag is true. So the request ALWAYS carries all six fields: the
// dialog's own kind from the dialog, the other kind from the page's state — which is what the read returned. `Z.u5W` is `lz`, the binding of
//     s("/compass_api/shop/product_card/common/set_abnormal_threshold","POST",{caught:!1,silent:!1})           (merchandise/static/js/async/316.178c2d49.js @26197; exports @9111)
// `s` being the wrapper that hands createHybridRequest `x-e2e-platform: compass` (316.178c2d49.js @4630); the layer of the content app adds `Agw-Js-Conv: str` and `_lid`
// (4717.a7be7df9.js @18936; the page SDK adds the signature and anti-forgery header, a command never builds them). So: POST
// /compass_api/shop/product_card/common/set_abnormal_threshold, JSON body {"data":{…six fields in the page's order…}}, headers x-e2e-platform: compass and Agw-Js-Conv: str,
// Content-Type application/json (write-common.mjs). The page reads NOTHING from the answer (`.finally(refresh)`); the request layer throws the platform's `msg` when the
// business code is not 0, so a business success is the acknowledgement (write-common.mjs parseBusinessSuccess) and the read-back decides the rest. The page takes one
// dialog per request, so this command takes one kind per run (maxTargets 1).
//
// WHAT THE COMMAND SENDS. --mode custom: the two numbers the caller gives for the kind, flag true, the other kind exactly as read. --mode default: flag false, the kind's
// stored numbers as read (what the dialog sends when its recommended box is chosen without touching the inputs), the other kind exactly as read. Both numbers of a custom
// threshold are required (no value is left to an implicit number), a number is 0..100 with at most two decimals (the dialog's min / max / precision).
//
// THE READ (pre-read, pre-send re-read, read-back): product-thresholds.mjs readThresholds — GET get_abnormal_threshold, captured twice (the same six fields, false flags,
// numbers 0). The write sends the whole six-field object, so just before it the six fields are read again and the write is refused (STATE_CONFLICT, nothing sent) when any of
// them moved since the preview's read — the other kind's setting must not be overwritten with a stale copy. The read-back judges the kind's state: default → the flag is
// false (the stored numbers are then reported, not compared: they are only stored values), custom → the flag is true and both numbers equal what was asked; a change to the
// OTHER kind is CHANGED_WITH_SIDE_EFFECT.
//
// WHAT IS NOT KNOWN (each is a line of the evidence request): the Content-Type on the wire; the answer's shape (the page ignores it); whether the platform keeps two decimals
// (the captured numbers are whole — a platform that rounds shows up in the read-back as ACCEPTED_UNVERIFIED); what it does with the numbers beside a false flag; any rule
// between the 1-day and the 7-day value; how soon the list shows the change.
//
// RESTORE: the same command with the state this run read first — the restore entry holds it and `wayBack` spells it as flags. EXACT for a kind that was custom: the flag and
// both numbers go back. NOT exact for a kind that was on the recommendation and gets a custom pair: restoring "default" sends the stored numbers as they are THEN (the pair this
// run wrote), so the recommendation comes back but the numbers stored beside its false flag are the run's, not the ones read before (what the platform does with stored numbers
// beside a false flag is unknown; the page's own dialog leaves the same residue when its recommended box is chosen after custom numbers were typed, and the dialog loads every
// non-zero stored number into its custom inputs). The run says so (`restoreNote`) and, when the numbers it read can be written as a custom pair this command accepts, spells the
// two runs that put them back too (`wayBackExact`: custom with the read numbers, then default — the kind is on that pair between the two). The run judges the state it controls,
// the flag, and reports VERIFIED_SUCCESS for it; the stored numbers beside a false flag are not compared. HTTP: never allowed for this command (unverified for writes).

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { readThresholds } from './product-thresholds.mjs';
import { compassWriteRequest, parseBusinessSuccess } from './write-common.mjs';

export const SET_PATH = '/compass_api/shop/product_card/common/set_abnormal_threshold';

/** The two dialogs: the page's names and the fields of the answer each one owns. `answer` is the key of thresholdsOf's result. */
export const KINDS = Object.freeze({
    pay: Object.freeze({ dialog: '成交下降异常设置', answer: 'pay', other: 'flow' }),
    flow: Object.freeze({ dialog: '流量下降异常设置', answer: 'flow', other: 'pay' }),
});
export const MODES = Object.freeze({ default: 'default', custom: 'custom' });

export const options = {
    kind: { type: 'string' }, mode: { type: 'string' }, 'drop-1d': { type: 'string' }, 'drop-7d': { type: 'string' }, from: { type: 'string' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy compass product-thresholds-set — change the 成交下降 / 流量下降 alert threshold of 罗盘 商品列表 (WRITE: a preview unless --execute)

  --kind <k>           pay (the 成交下降异常设置 dialog) | flow (the 流量下降异常设置 dialog) — ONE per run, as the page's dialogs send one
  --mode <m>           default (结合历史数据与同行情况定义异常, the platform's recommendation) | custom (your own two percentages)
  --drop-1d <percent>  custom only: the 近1天 decline that counts as abnormal, ≥ this many percent (0..100, at most two decimals)
  --drop-7d <percent>  custom only: the same for 近7天 (both are required with --mode custom; with --mode default neither is allowed)
  --from <state>       optional: the state you approved it in — default | custom:<1d>:<7d> (for example custom:30:20). A kind that reads
                       differently now is STATE_CONFLICT and nothing is sent.
${WRITE_HELP}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 罗盘 › 商品 › 商品列表 (/shop/commodity/product-list), the dialog 成交下降异常设置 / 流量下降异常设置 and its 确定 button:
POST /compass_api/shop/product_card/common/set_abnormal_threshold with the body {"data": {"abnormal_threshold_1d", "abnormal_threshold_7d", "use_customize",
"abnormal_threshold_product_show_1d", "abnormal_threshold_product_show_7d", "use_customize_product_show"}} — the page always sends all six fields: the dialog's own
kind from the dialog, the other kind as it was read. State change: how the list judges a product's sales (pay) or traffic (flow) drop abnormal — the recommendation or
your own percentages; nothing else (no price, stock, listing or campaign) is touched, and it is not a delete. Before anything it READS both settings (get_abnormal_threshold),
just before the write it reads them again and refuses (STATE_CONFLICT) if any of the six fields moved, and after the write it reads them a third time; the outcome is decided
from that read-back, never from the platform's acknowledgement alone: VERIFIED_SUCCESS (acknowledged and read back as asked, the other kind unchanged), NO_CHANGE_NEEDED
(already as asked), STATE_CONFLICT (not in the state you approved, or moved meanwhile), FAILED (the platform refused, its own words are in detail; or nothing was sent),
ACCEPTED_UNVERIFIED (acknowledged, the read-back does not show it — for instance the platform did not keep a fractional number), CHANGED_WITH_SIDE_EFFECT (the other kind moved),
OBSERVED_DESIRED_STATE / INDETERMINATE (the answer was lost or unreadable — read the settings before acting: dy compass product-thresholds). A write is sent once and never retried.
With --mode default the stored numbers are sent back as they were read and, in the result, reported but not compared (beside a false flag they are only stored values).
Restore: the same command with the state this run read first (the run's restore entry holds it, wayBack spells it as flags). Exact for a kind that was custom (flag and both
numbers). A kind that was on the recommendation goes back to the recommendation, but the numbers stored beside its flag are then the ones this run wrote, not the ones read — the
result's restoreNote says so and wayBackExact spells the two runs (custom with the read numbers, then default) that put them back too.
Transport: the page transport is the way this write was designed for (the page adds its signature and anti-forgery header); over HTTP the write is unverified, so
--transport http is refused for it.
Status: registration-ready, previewable, the execution path verified offline against a stand-in platform; real execution not authorized and never done. Evidence: the
request is built from the page's own front-end code (grade B) and was never seen on the wire; the answer's shape, whether a fractional percentage is kept and the platform's
own limits were never seen.
`;

const PERCENT = /^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/;

/** A percentage as the dialog's input takes it: 0..100, at most two decimals, written plainly (no sign, exponent, spaces, leading zeros or bare point). */
function percent(v, label) {
    if (typeof v !== 'string' || !PERCENT.test(v) || Number(v) > 100) {
        throw usageError(`${label} must be a percentage from 0 to 100 with at most two decimals, written plainly (got "${String(v).slice(0, 40)}")`);
    }
    return Number(v);
}

/** The state of one kind as text: "default" or "custom:<1d>:<7d>" — the form --from takes and the plans compare. */
export const stateText = (s) => (s.customized ? `custom:${s.oneDay}:${s.sevenDays}` : 'default');

function fromOption(v) {
    if (v === undefined) return null;
    if (v === 'default') return v;
    const m = typeof v === 'string' ? /^custom:([^:]*):([^:]*)$/.exec(v) : null;
    if (m === null) throw usageError(`--from must be default or custom:<1d>:<7d> (got "${String(v).slice(0, 40)}")`);
    const a = percent(m[1], '--from custom 1d');
    const b = percent(m[2], '--from custom 7d');
    return stateText({ customized: true, oneDay: a, sevenDays: b });
}

/** What this run asks for, every check before a transport exists: { kind, mode, oneDay, sevenDays (custom only), from }. */
function requestOf(opts) {
    if (opts.kind === undefined) throw usageError('--kind is required: pay | flow');
    if (typeof opts.kind !== 'string' || !Object.hasOwn(KINDS, opts.kind)) throw usageError(`--kind must be pay or flow (got "${String(opts.kind).slice(0, 40)}")`);
    if (opts.mode === undefined) throw usageError('--mode is required: default | custom');
    if (typeof opts.mode !== 'string' || !Object.hasOwn(MODES, opts.mode)) throw usageError(`--mode must be default or custom (got "${String(opts.mode).slice(0, 40)}")`);
    const from = fromOption(opts.from);
    if (opts.mode === 'default') {
        if (opts['drop-1d'] !== undefined || opts['drop-7d'] !== undefined) throw usageError('--drop-1d and --drop-7d belong to --mode custom; --mode default sends the stored numbers back as they are');
        return { kind: opts.kind, mode: 'default', from };
    }
    if (opts['drop-1d'] === undefined || opts['drop-7d'] === undefined) throw usageError('--mode custom needs both --drop-1d and --drop-7d (no number is left to an implicit value)');
    return { kind: opts.kind, mode: 'custom', oneDay: percent(opts['drop-1d'], '--drop-1d'), sevenDays: percent(opts['drop-7d'], '--drop-7d'), from };
}

/** The six fields the page sends, in its order, for `pay` and `flow` settings ({ customized, oneDay, sevenDays } each). */
export function writeBody(pay, flow) {
    return {
        data: {
            abnormal_threshold_1d: pay.oneDay, abnormal_threshold_7d: pay.sevenDays, use_customize: pay.customized,
            abnormal_threshold_product_show_1d: flow.oneDay, abnormal_threshold_product_show_7d: flow.sevenDays, use_customize_product_show: flow.customized,
        },
    };
}

/** The kind's setting the run asks for, and the body it makes with the other kind as read. */
function desiredOf(req, read) {
    const k = KINDS[req.kind];
    const own = req.mode === 'custom'
        ? { customized: true, oneDay: req.oneDay, sevenDays: req.sevenDays }
        : { customized: false, oneDay: read[k.answer].oneDay, sevenDays: read[k.answer].sevenDays };
    return { own, body: req.kind === 'pay' ? writeBody(own, read.flow) : writeBody(read.pay, own) };
}

const sameSetting = (a, b) => a.customized === b.customized && a.oneDay === b.oneDay && a.sevenDays === b.sevenDays;
const sameRead = (a, b) => sameSetting(a.pay, b.pay) && sameSetting(a.flow, b.flow);

/** The row a read-back hands to the plan: the kind's state text, its numbers, and the other kind's three values (all plain values). */
function rowOf(read, kind) {
    const k = KINDS[kind];
    const own = read[k.answer];
    const other = read[k.other];
    return {
        state: stateText(own), ownOneDay: own.oneDay, ownSevenDays: own.sevenDays,
        otherMode: other.customized ? 'custom' : 'default', otherOneDay: other.oneDay, otherSevenDays: other.sevenDays,
    };
}

/** The same command with the state the run read first, as flags (the restore entry spelled for a person). */
function flagsFor(kind, state, from) {
    const m = /^custom:(.*):(.*)$/.exec(state);
    const what = m === null ? '--mode default' : `--mode custom --drop-1d ${m[1]} --drop-7d ${m[2]}`;
    return `dy compass product-thresholds-set --kind ${kind} ${what} --from ${from}`;
}

/** A stored number as a flag value this command accepts (0..100, at most two decimals, written plainly), or null when it cannot be spelled as one. */
function flagNumber(n) {
    const text = String(n);
    return PERCENT.test(text) && Number(text) <= 100 ? text : null;
}

/**
 * What a run that writes a custom pair over a kind that read as DEFAULT says about its way back (see RESTORE in the header): `restoreNote`, and `wayBackExact` — the two commands
 * that put the stored numbers it read back too — when both can be spelled. `stored` is the kind's setting as read, `written` the pair this run writes.
 */
function inexactWayBack(kind, stored, written, wantState) {
    const a = flagNumber(stored.oneDay);
    const b = flagNumber(stored.sevenDays);
    const spelled = a !== null && b !== null;
    const restoreNote = 'the way back above puts this kind back on the recommendation (flag false), but the numbers stored beside the flag are then the ones this run wrote '
        + `(${written.oneDay} / ${written.sevenDays}), not the ones read before (${stored.oneDay} / ${stored.sevenDays}) — the page's own dialog does the same when its recommended box is chosen after custom numbers were typed. `
        + (spelled
            ? 'To put the read numbers back as well, run the two commands of wayBackExact in order (the kind is on a custom pair between them). '
            : 'The read numbers cannot be spelled as a custom pair this command accepts, so they cannot be put back through it. ')
        + 'What the platform does with stored numbers beside a false flag is not known.';
    return {
        restoreNote,
        ...(spelled ? {
            wayBackExact: [
                `dy compass product-thresholds-set --kind ${kind} --mode custom --drop-1d ${a} --drop-7d ${b} --from ${wantState}`,
                `dy compass product-thresholds-set --kind ${kind} --mode default --from custom:${a}:${b}`,
            ],
        } : {}),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const req = requestOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const [before] = await mapLimit([req.kind], () => readThresholds(t));
        const { own, body } = desiredOf(req, before);
        const current = rowOf(before, req.kind);
        const want = stateText(own);
        const plan = {
            id: req.kind,
            current: current.state,
            desired: want,
            noChange: current.state === want,
            approvedCurrent: req.from ?? undefined,
            matches: (value) => value === want,
            watched: { ownOneDay: current.ownOneDay, ownSevenDays: current.ownSevenDays, otherMode: current.otherMode, otherOneDay: current.otherOneDay, otherSevenDays: current.otherSevenDays },
            conflictCheck: async () => rowOf(await readThresholds(t), req.kind).state,
        };
        const result = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'threshold', endpointName: 'set_abnormal_threshold', attempts: () => writeAttempts(t),
            maxTargets: 1, restorable: true, parse: parseBusinessSuccess,
            // The request names all six fields, so a change made to any of them since the read would be overwritten with the read's copy: re-read and refuse.
            preSendCheck: async () => (sameRead(await readThresholds(t), before) ? null : { reason: 'the thresholds changed since they were read (the write sends all six fields, so it would overwrite that change); nothing was sent. Re-run the preview.' }),
            describeRequest: () => ({ method: 'POST', path: SET_PATH, body }),
            send: () => sendWrite(t, site, compassWriteRequest(site, SET_PATH, body)),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, rowOf(await readThresholds(t), p.id)])),
            readValue: (row) => row.state,
            watchFields: ['otherMode', 'otherOneDay', 'otherSevenDays'],
            // beside a false flag the numbers are only stored values: reported when they move, never a side effect
            expectFields: req.mode === 'default' ? ['ownOneDay', 'ownSevenDays'] : [],
        });
        return finishWrite({
            site, command: 'product-thresholds-set', execute: opts.execute, run: result, ctx,
            extra: {
                kind: req.kind, mode: req.mode, dialog: KINDS[req.kind].dialog,
                read: {
                    what: '商品列表 异常阈值设置 (GET get_abnormal_threshold)',
                    pay: { state: stateText(before.pay), ...before.pay }, flow: { state: stateText(before.flow), ...before.flow },
                    note: 'customized false means the recommendation; the numbers beside a false flag are stored values, not necessarily what the recommendation uses',
                },
                wayBack: flagsFor(req.kind, current.state, want),
                ...(req.mode === 'custom' && current.state === 'default' ? inexactWayBack(req.kind, before[KINDS[req.kind].answer], own, want) : {}),
            },
        });
    } finally {
        t.close();
    }
}
