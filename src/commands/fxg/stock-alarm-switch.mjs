// `fxg stock-alarm-switch`: show or set the shop-wide 「自定义预警」 switch of the 库存管理 page — whether the custom stock alarm rules (`fxg stock-alarm-set`) take effect at all.
// MODULE-MAP FX-04 (库存预警: 自定义预警规则).
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in
// the shapes the page's code reads; (3) real execution is NOT authorized by anything here; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. Both requests are the ones the 库存管理 page's own code makes; nothing of them has been captured on the wire (evidence requests R11 and R12 in the handoff).
// Read in the local script store (ffa-order, async/stock-manage-entry.95a48ad1.js, 2026-09-29; every offset is a raw character offset):
//   - the read (`eU` at raw offset 31416, its request at 31446): `eO=["custom_alarm"]` and `(0,eZ.Ay)("/stock/shop_setting",{setting_types:eO.join(",")},void 0,{…})` — `eZ.Ay` is module 99734 of main.e778811b.js,
//     `function(e,t,n,a){return useSWR(e?[e,t,n]:null,o.get,…)}` with `o` = module 47033, the ffa-order request module (`k` in the page), so this is `k.get("/stock/shop_setting",
//     { setting_types: "custom_alarm" })`: a GET whose query is that parameter plus the fields the request class adds (appid, _bid `ffa_order`, aid `4272` — the captured GET
//     /stock/increase/exclude, which the page makes with the same `k.get`, carries exactly those, plus the page-added __token and _lid). The answer is used as
//     `t.data.stock_setting_list.find(e => "custom_alarm" === e.setting_type)` and the switch is ON when `0 === Number(that.setting_status)` — 0 is on, anything else (also no entry) shows as off;
//   - the write (the 「自定义预警」 switch `tN` at raw offset 88493, its POST at 89097): turning it OFF first asks 「确定要关闭「自定义预警」吗？ 关闭后，将无法收到自定义预警提醒」; then
//     `(0,k.post)("/stock/shop_setting_edit",{setting_type:"custom_alarm",setting_status:c})` with `c=+!e` (e is the wanted state: on → 0, off → 1); the page waits for the call, reads the
//     setting again, and shows 「「自定义预警」开启成功」 / 「「自定义预警」已关闭」; a failure shows the platform's own msg. POST, JSON (`k.post`'s default dataType is "json": main.e778811b.js raw offset 41547);
//   - what the switch means, in the page's own words (raw offset 89969): with it off, 「当前「自定义预警」规则配置不生效，若需要库存监控生效，请先开启开关」 — the rules exist but do not alarm.
// Requests: GET /stock/shop_setting?setting_types=custom_alarm&appid=1&_bid=ffa_order&aid=4272 and POST /stock/shop_setting_edit?appid=1&_bid=ffa_order&aid=4272 with the JSON body
// { setting_type: 'custom_alarm', setting_status: 0 | 1, appid: 1, _bid: 'ffa_order', aid: 4272 }.
//
// Answer contract, from what the page reads: the GET answers { code, msg, data: { stock_setting_list: [ { setting_type, setting_status }, … ] } } — a data that is not an object,
// a list that is not a list, an entry that is not an object, more than one custom_alarm entry, or a setting_status that is not a whole number (the page applies Number() to it, so
// a whole number in text form is read too) is SCHEMA_MISMATCH. 0 is on, 1 is off; another number is "(unrecognised: N)"; no custom_alarm entry at all is "(not listed)" (the page
// would show it as off; this tool does not decide what the platform means by it: both directions can be written, and the read-back decides). Anything but on / off is never written over.
// The POST's answer is only read for its business code: there is no per-target list, so a clean answer is acceptance and the read-back is what decides.
// Not seen: any answer of either request, a state other than 0 and 1, whether the read-back sees the change at once, and whether the platform records who changed it.

import { usageError } from '../../errors.mjs';
import { objectField, readJson, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';

const READ_PATH = '/stock/shop_setting';
const WRITE_PATH = '/stock/shop_setting_edit';
const SETTING = 'custom_alarm';
const COMMON = { appid: '1', _bid: 'ffa_order', aid: '4272' };
const READ_QUERY = { setting_types: SETTING, ...COMMON };
/** The one target of this command: the switch itself. */
export const TARGET = 'shop_custom_alarm_switch';
const ON = 'on';
const OFF = 'off';
const NOT_LISTED = '(not listed)';

export const options = {
    to: { type: 'string' }, from: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-alarm-switch — show or set the shop-wide 「自定义预警」 switch: whether the custom stock alarm rules take effect (WRITE: a preview unless --execute)

  --to on|off          the switch to set (required): on = setting_status 0, off = setting_status 1 (the page's own values)
  --from on|off|none   (optional) the approved CURRENT state ("none": the platform lists no custom_alarm setting): if the switch no longer reads it, nothing is written (STATE_CONFLICT)
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the switch 「自定义预警」 of the 库存管理 page — GET /stock/shop_setting?setting_types=custom_alarm to read it, POST /stock/shop_setting_edit { setting_type, setting_status }
to set it (JSON), sent ONCE and never retried; the page transport is the way it was designed for, so --transport http is refused. The preview shows the switch as it reads now (currentValue
on / off / (not listed)) and what it would become; a switch that already is as requested is NO_CHANGE_NEEDED; a status other than 0 and 1 is shown as "(unrecognised: N)" and never written
over. The switch is read back afterwards. The restore is the same write the other way (--to <old> --from <new>); a switch that was not listed has no value to write back.
What it means, in the page's own words: with the switch off the custom alarm rules (\`fxg stock-alarm-set\`) are kept but do NOT take effect (当前「自定义预警」规则配置不生效，若需要库存监控生效，
请先开启开关); turning it off, the page asks 「确定要关闭「自定义预警」吗？关闭后，将无法收到自定义预警提醒」. The tool adds no such question: the decision is the caller's.
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the requests are built from the
page's code, nothing was captured on the wire); never executed for real.
`;

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** The switch's state name: on (0), off (1), no entry, or another number. */
const stateName = (n) => (n === null ? NOT_LISTED : n === 0 ? ON : n === 1 ? OFF : `(unrecognised: ${n})`);

/**
 * The custom_alarm setting as one read shows it: its setting_status as a whole number (the page applies Number() to it), or null when the list holds no
 * custom_alarm entry. Anything the page's own reading could not survive is SCHEMA_MISMATCH.
 */
export function parseAlarmSwitch(json, what = '自定义预警总开关') {
    const data = objectField(json, 'data', what);
    const list = data.stock_setting_list;
    if (!Array.isArray(list)) throw schemaMismatch(what, `"data.stock_setting_list" is ${kindOf(list)}, not a list (the page searches it for the custom_alarm entry)`);
    const mine = [];
    list.forEach((entry, i) => {
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw schemaMismatch(what, `stock_setting_list[${i}] is ${kindOf(entry)}, not an object`);
        if (entry.setting_type === SETTING) mine.push(entry);
    });
    if (mine.length > 1) throw schemaMismatch(what, `the list holds ${mine.length} "${SETTING}" entries: which one the page shows is not something this tool guesses`);
    if (mine.length === 0) return null;
    const raw = mine[0].setting_status;
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^-?\d+$/.test(raw) ? Number(raw) : Number.NaN;
    if (!Number.isSafeInteger(n)) throw schemaMismatch(what, `the ${SETTING} entry's "setting_status" is ${kindOf(raw)}, not a whole number (the page reads it as 0 or 1)`);
    return n;
}

export function readRequest(site) {
    return buildRequest({ site, path: READ_PATH, query: READ_QUERY });
}

/** The page's POST: { setting_type, setting_status } first, then the fields its request class adds (appid, _bid, aid). */
export function writeBody(status) {
    return { setting_type: SETTING, setting_status: status, appid: 1, _bid: 'ffa_order', aid: 4272 };
}

export function writeRequest(site, status) {
    return buildRequest({ site, path: WRITE_PATH, method: 'POST', query: COMMON, body: writeBody(status) });
}

async function readSwitch(t, site, what) {
    return parseAlarmSwitch(await readJson(t, site, readRequest(site), { what }), what);
}

function stateOption(opts, name, allowNone) {
    const v = opts[name];
    if (v === undefined) return null;
    if (v !== ON && v !== OFF && !(allowNone && v === 'none')) {
        throw usageError(`--${name} must be "${ON}" or "${OFF}"${allowNone ? ' or "none"' : ''} (got ${JSON.stringify(String(v)).slice(0, 40)})`);
    }
    return v;
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const to = stateOption(opts, 'to', false);
    if (to === null) throw usageError('--to on|off is required');
    const from = stateOption(opts, 'from', true);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const current = await readSwitch(t, site, '自定义预警总开关（写之前）');
        const status = to === ON ? 0 : 1;
        const unrecognised = current !== null && current !== 0 && current !== 1;
        const plan = {
            id: TARGET, current: stateName(current), desired: to, noChange: current === status,
            ...(unrecognised ? { blocked: `the switch reads setting_status ${current}, which is neither 0 (on) nor 1 (off); it is not written over` } : {}),
            approvedCurrent: from === null ? undefined : from === 'none' ? NOT_LISTED : from,
            conflictCheck: async () => stateName(await readSwitch(t, site, '自定义预警总开关（写之前再读一次）')),
        };
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'setting', endpointName: WRITE_PATH, attempts: () => writeAttempts(t), maxTargets: 1, restorable: true,
            describeRequest: () => ({ method: 'POST', path: WRITE_PATH, query: COMMON, body: writeBody(status) }),
            send: () => sendWrite(t, site, writeRequest(site, status)),
            verify: async () => new Map([[TARGET, stateName(await readSwitch(t, site, '自定义预警总开关（读回）'))]]),
        });
        return finishWrite({
            site, command: 'stock-alarm-switch', execute: opts.execute, run, ctx,
            extra: {
                requestContentType: 'application/json (the page\'s own request; the preview shows the body)',
                evidence: 'B: the requests are built from the page\'s code and have not been compared with ones captured on the wire; the platform has never been sent them',
                meaning: 'with the switch off the custom alarm rules are kept but do not take effect (the page\'s own note); the rules themselves are not read or changed here',
            },
        });
    } finally {
        t.close();
    }
}
