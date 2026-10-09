// `fxg stock-refill`: show or set the 库存回补 switch — 「支付后未发货订单退款后，自动回补库存」. MODULE-MAP FX-04 (库存回补设置).
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in
// the shapes the page's code reads; (3) real execution is NOT authorized by anything here; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. Both requests are the ones the 库存管理 page's own code makes; nothing of them has been captured on the wire (the handoff's evidence
// requests R7 and R10). Read in the local script store (ffa-order, 2026-09-29; every offset is a raw character offset):
//   - stock-manage-entry.95a48ad1.js, raw offset 22380 (the 「库存回补设置」 block, title at raw offset 23014, the switch's label 「支付后未发货订单退款后，自动回补库存」 at raw offset 24523): the state starts as `useState(2)`; on load
//     `(0,k.get)("/stock/increase/switch").then(function(e){r(e.data.switch)})`; the switch shows 「开」 when `checked:1===i`; a click sends
//     `var e=1===i?2:1; (0,k.post)("/stock/increase/switch",{switch:e}).then(function(){r(e)})` — so 1 is ON, 2 is OFF, and the page treats any other number as off;
//   - `k` is the ffa-order request module (main.e778811b.js, module 47033, raw offsets 29030-43359): `get` = `W=function(e,t,n){… T.get(e,t,…)}` and `post` =
//     `K=function(e,t,n){… arguments[3]…"json" … T.post(e,t,{dataType:i,…n})}` (raw offset 41547): the default dataType is "json", so the body is JSON;
//   - the request class adds appid, _bid (`ffa_order`) and aid (`4272`) to the query, and to a POST's body (appid, __token, _bid, aid, _lid — the captured
//     POST /stock/manage/list of the same app carries exactly those in both places; the captured GET /stock/increase/exclude, which the page makes with the same
//     `k.get` as this switch's read, carries exactly appid, _bid and aid in its query); __token, _lid and the signature are the page's own / the page SDK's and are not sent here.
// Requests: GET /stock/increase/switch?appid=1&_bid=ffa_order&aid=4272 and POST /stock/increase/switch?appid=1&_bid=ffa_order&aid=4272 with the JSON body
// { switch: 1 | 2, appid: 1, _bid: 'ffa_order', aid: 4272 }.
//
// TWO PLACES ON THE PAGE, ONE ENDPOINT, TWO LABELS. The same setting is also in the 库存回补配置 modal that the stock list opens (component `iH` at raw offset 155319 of the same file, rendered by the list
// at raw offset 202471; `iP="/stock/increase/switch"` at raw offset 155044): there its radio is 「待发货订单关闭时」 — 回补库存 / 不回补库存, saved by `(0,k.post)(iP,{switch:iB(r)})` (raw offset
// 156839) with `iB("not_replenish")=2` and 1 otherwise, so the same 1 = 回补 / 2 = 不回补 — where the older block above calls it 「支付后未发货订单退款后，自动回补库存」. This command drives that one
// setting under both names. THE MODAL HAS A SECOND SETTING THIS COMMAND DOES NOT COVER: 「售后换货回补」 (「换货售后单关闭或转为其他售后类型时」: 回补库存 / 不回补库存) — GET / POST
// /stock/increase/exchange_switch (`iL="/stock/increase/exchange_switch"` at raw offset 155072), whose POST body key is a capital-S `Switch` (`(0,k.post)(iL,{Switch:iB(s)})`, raw offset 156884) and
// whose GET answer the modal reads as `data.Switch` (else `data.switch`). Nothing here reads or writes it. The modal's own warning to merchants that sync stock with an ERP: 如您的 ERP
// 已支持订单关闭/售后取消自动回补库存，请将平台配置设为「不回补库存」，避免重复回补导致超卖.
//
// Answer contract, from what the page reads: the GET answers { code, msg, data: { switch: <whole number> } } — an answer whose data.switch is not a whole number is
// SCHEMA_MISMATCH; 1 is on, 2 is off, and any other number is "(unrecognised)": shown as it is and never written over. The POST's answer is only read for its
// business code (the page does `.then` on success, nothing else): there is no per-target list, so a clean answer is acceptance and the read-back is what decides.
// What the switch does, in the page's own words (库存管理 page): 库存回补指的是订单关闭后，系统将订单占用的库存归还；支付前取消回补不受开关控制、支付后未发货退款回补
// 受开关控制；使用 ERP 的商家开通自动回补前，要先确认 ERP 没有针对未发货退款订单回补库存，否则会重复回补而超卖. The tool adds no gate on that: the caller decides.
// Not seen: any answer of either request, a state other than 1 and 2, whether the read-back sees the change at once, and whether the platform records who changed it.

import { usageError } from '../../errors.mjs';
import { objectField, readJson, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';

const PATH = '/stock/increase/switch';
const QUERY = { appid: '1', _bid: 'ffa_order', aid: '4272' };
/** The one target of this command: the switch itself. */
export const TARGET = 'stock_increase_switch';
const ON = 'on';
const OFF = 'off';

export const options = {
    to: { type: 'string' }, from: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-refill — show or set the 库存回补 switch, 「支付后未发货订单退款后，自动回补库存」 (WRITE: a preview unless --execute)

  --to on|off          the switch to set (required): on = 1, off = 2 (the page's own values)
  --from on|off        (optional) the approved CURRENT state: if the switch no longer reads it, nothing is written (STATE_CONFLICT)
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the switch of the 库存管理 page's 「库存回补设置」 block — GET /stock/increase/switch to read it, POST /stock/increase/switch { switch } to set it (JSON),
sent ONCE and never retried; the page transport is the way it was designed for, so --transport http is refused. The preview shows the switch as it reads now
(currentValue on / off) and what it would become; a switch that already is as requested is NO_CHANGE_NEEDED; a state other than 1 and 2 is shown as "(unrecognised: N)" and
never written over. The switch is read back afterwards. The restore is the same write the other way (--to <old> --from <new>).
The platform's own note on it (库存管理 page): 回补是订单关闭后归还占用库存；支付前取消回补不受开关控制，支付后未发货退款回补受开关控制；使用 ERP 的商家先确认 ERP 没有对未发货退款订单
回补库存，否则会重复回补导致超卖. The tool adds no gate: the decision is the caller's.
The page shows this ONE setting under two names: 「支付后未发货订单退款后，自动回补库存」 in its 库存回补设置 block and 「待发货订单关闭时」 (回补库存 / 不回补库存) in its 库存回补配置 modal — both are
GET / POST /stock/increase/switch, 1 = 回补, 2 = 不回补. NOT covered: the modal's second setting, 「售后换货回补」 (「换货售后单关闭或转为其他售后类型时」), a different endpoint
(GET / POST /stock/increase/exchange_switch, body key Switch): this command neither reads nor changes it.
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the requests are built from the
page's code, nothing was captured on the wire); never executed for real.
`;

const stateName = (n) => (n === 1 ? ON : n === 2 ? OFF : `(unrecognised: ${n})`);

/** The switch as one read shows it: 1 / 2 / another whole number. */
export function parseSwitch(json, what = '库存回补开关') {
    const data = objectField(json, 'data', what);
    if (!Number.isSafeInteger(data.switch)) {
        throw schemaMismatch(what, `"data.switch" is ${data.switch === undefined ? 'missing' : data.switch === null ? 'null' : typeof data.switch}, not a whole number (the page reads it as 1 or 2)`);
    }
    return data.switch;
}

export function readRequest(site) {
    return buildRequest({ site, path: PATH, query: QUERY });
}

/** The page's POST: { switch } first, then the fields its request class adds (appid, _bid, aid). */
export function writeBody(value) {
    return { switch: value, appid: 1, _bid: 'ffa_order', aid: 4272 };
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
        const current = await readSwitch(t, site, '库存回补开关（写之前）');
        const value = to === ON ? 1 : 2;
        const plan = {
            id: TARGET, current: stateName(current), desired: to, noChange: current === value,
            ...(current !== 1 && current !== 2 ? { blocked: `the switch reads ${current}, which is neither 1 (on) nor 2 (off); it is not written over` } : {}),
            approvedCurrent: from === null ? undefined : from,
            conflictCheck: async () => stateName(await readSwitch(t, site, '库存回补开关（写之前再读一次）')),
        };
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'setting', endpointName: PATH, attempts: () => writeAttempts(t), maxTargets: 1, restorable: true,
            describeRequest: () => ({ method: 'POST', path: PATH, query: QUERY, body: writeBody(value) }),
            send: () => sendWrite(t, site, writeRequest(site, value)),
            verify: async () => new Map([[TARGET, stateName(await readSwitch(t, site, '库存回补开关（读回）'))]]),
        });
        return finishWrite({
            site, command: 'stock-refill', execute: opts.execute, run, ctx,
            extra: {
                requestContentType: 'application/json (the page\'s own request; the preview shows the body)',
                evidence: 'B: the requests are built from the page\'s code and have not been compared with ones captured on the wire; the platform has never been sent them',
            },
        });
    } finally {
        t.close();
    }
}
