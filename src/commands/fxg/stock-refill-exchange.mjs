// `fxg stock-refill-exchange`: show or set the 售后换货回补 switch — the second setting of the 库存管理 page's 「库存回补配置」 modal (「换货售后单关闭或转为其他售后类型时」: 回补库存 / 不回补库存).
// MODULE-MAP FX-04 (库存回补). The sibling of `fxg stock-refill`, which drives the modal's first setting (the order-close switch, a different endpoint).
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's code reads;
// (3) real execution is NOT authorized by anything here; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. Nothing here was captured on the wire (no capture holds a request or an answer of this endpoint). Read in the local script store (ffa-order,
// async/stock-manage-entry.95a48ad1.js, 2026-09-30; every offset is a raw character offset into the file):
//   - the modal `iH` (raw offset 155319; opened by the stock list, rendered at raw offset 202471): `iL="/stock/increase/exchange_switch"` (raw offset 155072) next to `iP="/stock/increase/switch"`,
//     `iD=function(e){return 2===e?"not_replenish":"replenish"}` and `iB=function(e){return"not_replenish"===e?2:1}` (raw offsets 155216 and 155273): 1 = 回补库存, 2 = 不回补库存 (any other value shows as 回补库存
//     on the page; this command does not read it that way, see below);
//   - the READ (raw offsets 155760 and 155914): `Promise.all([(0,k.get)(iP),(0,k.get)(iL)]).then(...)` with the exchange answer read as `null!=(r=c?.data?.Switch)?r:c?.data?.switch` — the key is a capital-S `Switch`, the
//     lower-case `switch` is the fallback the page also takes; a GET through the ffa-order request module `k`, so the same common query as the captured GET /stock/increase/exclude (appid=1, _bid=ffa_order, aid=4272);
//   - the WRITE (raw offset 156870, the modal's 「保存」 button; the first setting's own write sits at 156825): `s!==m&&e.push((0,k.post)(iL,{Switch:iB(s)}))` — a POST whose body key is `Switch` (capital S, unlike the other switch's `switch`),
//     sent only when the choice differs from what was read; the request class adds appid, _bid and aid to the query and the JSON body (main.e778811b.js: the captured POST /stock/manage/spot_top_banner
//     shows exactly those in its query and its JSON body), `__token`, `_lid` and the signature are the page's / the page SDK's and are not sent here. The modal then reports success and closes; it reads no answer data.
//   - the modal's own warning to merchants that sync stock with an ERP (raw offset 157393): 如您的 ERP 已支持订单关闭/售后取消自动回补库存，请将平台配置设为「不回补库存」，避免重复回补导致超卖.
// Requests: GET /stock/increase/exchange_switch?appid=1&_bid=ffa_order&aid=4272 and POST /stock/increase/exchange_switch?appid=1&_bid=ffa_order&aid=4272 with the JSON body
// { Switch: 1 | 2, appid: 1, _bid: 'ffa_order', aid: 4272 }.
//
// Answer contract, from what the page reads: the GET answers { code, msg, data: { Switch | switch: <whole number> } }. The page takes `Switch` first and `switch` when `Switch` is null or missing, and
// shows 回补库存 when neither is there; this command does NOT: an answer that has neither key, or a value that is not a whole number, or both keys with different numbers, is SCHEMA_MISMATCH (the state is
// unknown, so nothing is written over it). 1 is on, 2 is off, and any other number is "(unrecognised: N)": shown as it is and never written over. The POST's answer is only read for its business code
// (the page reads nothing else): there is no per-target list, so a clean answer is acceptance and the read-back is what decides.
// Not seen: any answer of either request, a state other than 1 and 2, whether the read-back sees the change at once, whether a shop that never set it answers `Switch: 0`, an empty `data` or a default.

import { usageError } from '../../errors.mjs';
import { objectField, readJson, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';

const PATH = '/stock/increase/exchange_switch';
const QUERY = { appid: '1', _bid: 'ffa_order', aid: '4272' };
/** The one target of this command: the switch itself. */
export const TARGET = 'stock_exchange_switch';
const ON = 'on';
const OFF = 'off';

export const options = {
    to: { type: 'string' }, from: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-refill-exchange — show or set the 售后换货回补 switch, 「换货售后单关闭或转为其他售后类型时」 (WRITE: a preview unless --execute)

  --to on|off          the switch to set (required): on = 回补库存 = 1, off = 不回补库存 = 2 (the page's own values)
  --from on|off        (optional) the approved CURRENT state: if the switch no longer reads it, nothing is written (STATE_CONFLICT)
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the second setting of the 库存管理 page's 「库存回补配置」 modal (售后换货回补) — GET /stock/increase/exchange_switch to read it, POST /stock/increase/exchange_switch { Switch }
(capital S) to set it (JSON), sent ONCE and never retried; the page transport is the way it was designed for, so --transport http is refused. The preview shows the switch as it reads now
(currentValue on / off) and what it would become; a switch that already is as requested is NO_CHANGE_NEEDED; a state other than 1 and 2 is shown as "(unrecognised: N)" and never written over;
an answer that carries neither Switch nor switch is SCHEMA_MISMATCH (the page would show 回补库存, this command does not guess). The switch is read back afterwards. The restore is the same write
the other way (--to <old> --from <new>).
It is NOT the modal's first setting: 「待发货订单关闭时」 (the order-close switch) is \`fxg stock-refill\`; the two are different endpoints and this command neither reads nor changes that one.
The platform's own warning (库存管理 page): 如您的 ERP 已支持订单关闭/售后取消自动回补库存，请将平台配置设为「不回补库存」，避免重复回补导致超卖. The tool adds no gate: the decision is the caller's.
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the requests are built from the page's code,
nothing was captured on the wire); never executed for real.
`;

const stateName = (n) => (n === 1 ? ON : n === 2 ? OFF : `(unrecognised: ${n})`);

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : typeof v);

/** The switch as one read shows it: the page's `Switch`, else `switch`; a whole number (1 / 2 / another), never a guess when neither key is there. */
export function parseSwitch(json, what = '售后换货回补开关') {
    const data = objectField(json, 'data', what);
    const upper = data.Switch;
    const lower = data.switch;
    const have = (v) => v !== undefined && v !== null;
    if (!have(upper) && !have(lower)) {
        throw schemaMismatch(what, `"data" carries neither "Switch" nor "switch" (the page would read that as 回补库存; this command does not guess)`);
    }
    if (have(upper) && !Number.isSafeInteger(upper)) throw schemaMismatch(what, `"data.Switch" is ${kindOf(upper)}, not a whole number (the page reads it as 1 or 2)`);
    if (have(lower) && !Number.isSafeInteger(lower)) throw schemaMismatch(what, `"data.switch" is ${kindOf(lower)}, not a whole number (the page reads it as 1 or 2)`);
    if (have(upper) && have(lower) && upper !== lower) throw schemaMismatch(what, `"data.Switch" (${upper}) and "data.switch" (${lower}) are both present and differ, so the state is not known`);
    return have(upper) ? upper : lower;
}

export function readRequest(site) {
    return buildRequest({ site, path: PATH, query: QUERY });
}

/** The page's POST: { Switch } first (capital S), then the fields its request class adds (appid, _bid, aid). */
export function writeBody(value) {
    return { Switch: value, appid: 1, _bid: 'ffa_order', aid: 4272 };
}

export function writeRequest(site, value) {
    return buildRequest({ site, path: PATH, method: 'POST', query: QUERY, body: writeBody(value) });
}

async function readSwitch(t, site, what) {
    return parseSwitch(await readJson(t, site, readRequest(site), { what }), what);
}

function stateOption(opts, name) {
    const v = opts[name];
    if (v === undefined) return null;
    if (v !== ON && v !== OFF) throw usageError(`--${name} must be "${ON}" or "${OFF}" (got ${JSON.stringify(String(v)).slice(0, 40)})`);
    return v;
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const to = stateOption(opts, 'to');
    if (to === null) throw usageError('--to on|off is required');
    const from = stateOption(opts, 'from');
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const current = await readSwitch(t, site, '售后换货回补开关（写之前）');
        const value = to === ON ? 1 : 2;
        const plan = {
            id: TARGET, current: stateName(current), desired: to, noChange: current === value,
            ...(current !== 1 && current !== 2 ? { blocked: `the switch reads ${current}, which is neither 1 (on) nor 2 (off); it is not written over` } : {}),
            approvedCurrent: from === null ? undefined : from,
            conflictCheck: async () => stateName(await readSwitch(t, site, '售后换货回补开关（写之前再读一次）')),
        };
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'setting', endpointName: PATH, attempts: () => writeAttempts(t), maxTargets: 1, restorable: true,
            describeRequest: () => ({ method: 'POST', path: PATH, query: QUERY, body: writeBody(value) }),
            send: () => sendWrite(t, site, writeRequest(site, value)),
            verify: async () => new Map([[TARGET, stateName(await readSwitch(t, site, '售后换货回补开关（读回）'))]]),
        });
        return finishWrite({
            site, command: 'stock-refill-exchange', execute: opts.execute, run, ctx,
            extra: {
                requestContentType: 'application/json (the page\'s own request; the preview shows the body)',
                evidence: 'B: the requests are built from the page\'s code and have not been compared with ones captured on the wire; the platform has never been sent them',
            },
        });
    } finally {
        t.close();
    }
}
