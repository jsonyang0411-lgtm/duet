// `fxg stock-hot-alarm-global`: turn the GLOBAL hot-sell alarm on or off, or change its alarm value — the 库存管理 page's 热卖预警 › the switch 「开 / 关」 and the value's edit
// (「商品热卖预警值设置」). MODULE-MAP FX-04 (库存预警: 热卖预警). One setting for the whole shop; a product's own alarm value is `fxg stock-hot-alarm-set`.
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's code reads;
// (3) real execution is NOT authorized by anything here; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. Nothing here was captured on the wire. Read in the local script store (ffa-order, async/stock-manage-entry.95a48ad1.js, 2026-09-30; stock-hot-alarm-common.mjs carries the rest):
//   - the block's tab `tS` (raw offset 58367) shows the switch (`onClick:function(){j(!f);…editGlobalSwitch(!f)}`: flipping it calls the setting component's `editGlobalSwitch` with the NEW state) and, only while
//     the switch is on (`f?…EditIcon…onClick:function(){return w(!0)}`, raw offset 59480), an edit icon that opens the modal 「商品热卖预警值设置」 (`tf`, `settingType:"hot_sell_alarm"`, raw offset 61170);
//   - the setting component `tf` (its validation `j` at raw offset 49869, its request at raw offset 50374): for the hot-sell setting (`isHotSell`) it refuses a value that is falsy (「请输入先预警值」) or above 1e6
//     (「最大预警值不能超过一百万」) BEFORE it sends anything — also when it is only flipping the switch, because the value it sends is its current one — and then posts
//     `(0,k.post)("/order/alarm/editshopsetting",{setting_type:String(a),operate:e?1:2,alarm_count:Number(h)})`: `setting_type` is "hot_sell_alarm", `operate` 1 (on) or 2 (off), `alarm_count` the value
//     (the current one when the switch is flipped, the typed one when the modal's 「确定」 sends `j(s)` with `s` = the switch as it is); a JSON body (no dataType), with the common fields the ffa-order request class
//     adds (appid, _bid, aid) in the query and the body. The hot-sell setting always takes this legacy request, whichever alarm version the shop is on (`g&&"hot_sell_alarm"!==String(a)?…v2…:…`).
// So the page has TWO actions and this command has the same two: --to on|off (flip the switch, the value re-sent as it is) and --alarm-count <n> (change the value, only while the switch is on: operate 1).
// Requests: GET /order/alarm/getorderalarmsetting (the read), then POST /order/alarm/editshopsetting?appid=1&_bid=ffa_order&aid=4272 with the JSON body
//   { setting_type: 'hot_sell_alarm', operate: 1 | 2, alarm_count: <n>, appid: 1, _bid: 'ffa_order', aid: 4272 }.
// The state a plan compares is text: `on/20000`, `off/20000`, `on/(none)` — the switch as the page reads it (1 on; 0 and 2 off; any other number is "(unrecognised: N)" and is never written over) and the alarm value.
// The alarm value is a count of items SOLD in the shop's day. Not verified: everything on the wire (path, query, JSON body, the answer's shape), what "off" leaves of the value, that the read-back sees the change at once.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ORDER_QUERY } from './stock-alarm-common.mjs';
import {
    HOT_GLOBAL_PATH, HOT_MAX, alarmValue, globalText, hotGlobalBody, hotGlobalRequest, readHotSetting,
} from './stock-hot-alarm-common.mjs';

/** The id of the one target of this command. */
export const TARGET = 'hot_sell_alarm';

export const options = {
    to: { type: 'string' }, 'alarm-count': { type: 'string' }, from: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-hot-alarm-global — turn the GLOBAL hot-sell alarm on or off, or change its alarm value (WRITE: a preview unless --execute)

  --to on|off          flip the switch: the page's 开 / 关 (operate 1 / 2); the alarm value is re-sent as it is
  --alarm-count <n>    change the alarm value (a whole number from 1 to ${HOT_MAX}), only while the switch is on: the page's 「商品热卖预警值设置」. It counts items SOLD in the shop's day
                       Give exactly one of --to and --alarm-count: the page has these two actions and they are two requests.
  --from <state>       (optional) the approved CURRENT state as this command shows it — on/20000, off/20000, on/none (no value): if the setting no longer reads so, nothing is written (STATE_CONFLICT)
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the 库存管理 page's 库存预警设置 › 热卖预警 — the global switch and the value of 「【全局热卖预警】当日店铺任意商品累计售卖数超过预警值开始预警」: POST /order/alarm/editshopsetting with
{ setting_type: "hot_sell_alarm", operate: 1 | 2, alarm_count } (JSON), sent ONCE and never retried; the page transport is the way it was designed for, so --transport http is refused. It first reads
GET /order/alarm/getorderalarmsetting (\`fxg stock-hot-alarms\`). The page checks the value BEFORE it sends anything, and so does this command: the value (the current one when flipping the switch) must be
a whole number from 1 to ${HOT_MAX}, otherwise the target is blocked and nothing is sent; the value can only be changed while the switch is on (a blocked target otherwise). A state that is already as
requested is NO_CHANGE_NEEDED; a switch that reads neither on (1) nor off (0 or 2) is shown as "(unrecognised: N)" and never written over. The setting is read back afterwards.
Restore: the result's restore lists the state it read before; to set it back run this command with the old switch (\`--to on|off\`) or the old value (\`--alarm-count <old>\`) and --from <the state the write left>.
A product's own alarm value is \`fxg stock-hot-alarm-set\`, its removal \`fxg stock-hot-alarm-delete\`; the 「设置提醒方式」 of this block (SMS / push / in-app channels) is not covered.
Outcomes: VERIFIED_SUCCESS only when the read-back shows the requested state; ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE mean read it before acting; FAILED = the platform said no
(its words are kept) or nothing was sent; STATE_CONFLICT = the approved state no longer holds.
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the request is built from the page's code, nothing was
captured on the wire); never executed for real.
`;

const STATE = /^(on|off)\/(none|[1-9]\d{0,6})$/;

/** The options as a plan needs them; every usage error is raised here, before a transport exists. `from` is null or the approved state as `on/20000` text (`none` written as `(none)`). */
export function readTarget(opts) {
    if ((opts.to === undefined) === (opts['alarm-count'] === undefined)) throw usageError('give exactly one of --to on|off (flip the switch) or --alarm-count <n> (change the value)');
    let to = null;
    let count = null;
    if (opts.to !== undefined) {
        if (opts.to !== 'on' && opts.to !== 'off') throw usageError(`--to must be "on" or "off" (got ${JSON.stringify(String(opts.to)).slice(0, 40)})`);
        to = opts.to;
    } else {
        count = alarmValue(opts['alarm-count'], '--alarm-count');
    }
    let from = null;
    if (opts.from !== undefined) {
        const m = STATE.exec(opts.from);
        if (m === null || (m[2] !== 'none' && Number(m[2]) > HOT_MAX)) {
            throw usageError(`--from must be the state as this command shows it: on/<value>, off/<value> or on/none (a value from 1 to ${HOT_MAX}; got ${JSON.stringify(String(opts.from)).slice(0, 40)})`);
        }
        from = `${m[1]}/${m[2] === 'none' ? '(none)' : m[2]}`;
    }
    return { to, count, from };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { to, count, from } = readTarget(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const first = await readHotSetting(t, site, { what: '热卖预警设置（写之前）' });
        const current = globalText(first);
        const known = first.switchValue === 0 || first.switchValue === 1 || first.switchValue === 2;
        // what the request would carry: the switch flips with the value as it is; a value change keeps the switch on
        const on = to === null ? true : to === 'on';
        const sendCount = to === null ? count : first.count;
        const blocked = [];
        if (!known) blocked.push(`the switch reads ${first.switchValue}, which is neither on (1) nor off (0 or 2); it is not written over`);
        if (to !== null) {
            if (known && (sendCount === null || sendCount < 1 || sendCount > HOT_MAX)) {
                blocked.push(`the page checks the alarm value before it sends anything, and the current value (${sendCount === null ? 'none' : sendCount}) is not one it takes (1 to ${HOT_MAX}): set it first with --alarm-count`);
            }
        } else if (known && !first.enabled) {
            blocked.push('the page only lets the alarm value be changed while the switch is on (its edit icon is disabled otherwise): turn the switch on first with --to on');
        }
        const desired = to === null ? `on/${count}` : `${to}/${first.count === null ? '(none)' : first.count}`;
        const plan = {
            id: TARGET, current, desired, noChange: known && current === desired, ...(blocked.length ? { blocked } : {}), approvedCurrent: from === null ? undefined : from,
            conflictCheck: async () => globalText(await readHotSetting(t, site, { what: '热卖预警设置（写之前再读一次）' })),
        };
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'setting', endpointName: HOT_GLOBAL_PATH, attempts: () => writeAttempts(t), maxTargets: 1, restorable: true,
            describeRequest: () => ({ method: 'POST', path: HOT_GLOBAL_PATH, query: ORDER_QUERY, body: hotGlobalBody({ on, count: sendCount }) }),
            send: () => sendWrite(t, site, hotGlobalRequest(site, { on, count: sendCount })),
            verify: async () => new Map([[TARGET, globalText(await readHotSetting(t, site, { what: '热卖预警设置（读回）' }))]]),
        });
        return finishWrite({
            site, command: 'stock-hot-alarm-global', execute: opts.execute, run, ctx,
            extra: {
                action: to === null ? `change the alarm value (the switch stays on): ${current} -> ${desired}` : `flip the switch (the value is re-sent as it is): ${current} -> ${desired}`,
                requestContentType: 'application/json (the page\'s own request; the preview shows the body)',
                evidence: 'B: the request is built from the page\'s code and has not been compared with one captured on the wire; the platform has never been sent it',
                restoreNote: 'run this command again with the old switch (`--to on|off`) or the old value (`--alarm-count <old value>`) and `--from <the state the write left>` (restore lists the old state and the new one as text like on/20000)',
            },
        });
    } finally {
        t.close();
    }
}
