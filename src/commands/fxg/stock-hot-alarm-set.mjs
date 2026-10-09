// `fxg stock-hot-alarm-set`: give ONE product its own hot-sell alarm value, or change it — the 库存管理 page's 热卖预警 › 「添加预警商品」 and a row's 「编辑」 (the same request).
// MODULE-MAP FX-04 (库存预警: 热卖预警). CREATE when the product has no row yet, UPDATE when it has one; the page's add button needs the global hot-sell alarm to be on, a row's edit does not.
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's code reads;
// (3) real execution is NOT authorized by anything here; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. Nothing here was captured on the wire. The requests and the page's rules are quoted in stock-hot-alarm-common.mjs (ffa-order, async/stock-manage-entry.95a48ad1.js, 2026-09-30):
//   - the add modal `tm` (raw offset 44673) posts `(0,k.post)("/order/alarm/hotsellproductsetting",{product_id:o,alarm_count:u},{dataType:"formData"})` (raw offset 47811); the row's 「编辑」 posts the same path with
//     `{product_id:s.productId,id:s.alertId,alarm_count:m}` (raw offset 52091) — `alertId` is the row's `id` read as `String(t.alertId)`, `productId` as `String(t.productId)`; a form body made by the page's own encoder
//     (write-common.mjs pageFormEncode) with the common fields the ffa-order request class adds (appid, _bid, aid) in the query and in the body;
//   - the page's rules: the add modal's number box is `precision:0, min:1e3` (raw offset 49307) — a NEW product takes a whole number of at least 1000, and the page's add box has NO maximum; the edit checks `m`
//     truthy and `m>1e6` refused (「预警值不能超过一百万」) — 1 to 1000000 for a product that already has a row. The 1000000 this command also holds a NEW row to is its own ceiling, stricter than the page
//     (stock-hot-alarm-common.mjs, HOT_MAX); only ADDING is gated by the global switch (the button's `onClick:f?function(){return W(!0)}:function(){}`, raw offset 59856), a row's
//     「编辑」 link (raw offset 53896) is not;
//   - the answer: the page runs `.then(function(){…success…;n()})` and reads nothing of it, so the answer carries no per-target list here: a clean answer is acceptance and the read-back decides;
//   - what an edit must not touch: the row's own switch, `operate_type` (the page reads the row as `alertStatus:1===Number(e.operate_type)`). The read shows it, so an UPDATE compares it before and after
//     (watchFields): a platform that re-activates a paused row when its value is edited is reported as CHANGED_WITH_SIDE_EFFECT, never as a plain success. A CREATE has no row to compare.
// Requests: GET /order/alarm/getorderalarmsetting (the read), then POST /order/alarm/hotsellproductsetting?appid=1&_bid=ffa_order&aid=4272, Content-Type application/x-www-form-urlencoded, body
//   product_id=<id>[&id=<alarm id>]&alarm_count=<n>&appid=1&_bid=ffa_order&aid=4272.
// The alarm value is a count of items SOLD in the shop's day, not a stock count. Not verified: everything on the wire (path, query, form body, content type, the answer's shape, that a product the page's
// picker would not offer — one that is not on sale — is refused or accepted), that the read-back sees the change at once, what the platform does with a value it dislikes.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ORDER_QUERY } from './stock-alarm-common.mjs';
import {
    HOT_ADD_MIN, HOT_MAX, HOT_MAX_WORDS, HOT_SET_PATH, alarmValue, hotRowOf, hotSetFields, hotSetRequest, readHotSetting,
} from './stock-hot-alarm-common.mjs';

/** What a product without a row reads as, and what `--from none` approves. */
export const NONE = '(none)';

export const options = {
    'product-id': { type: 'string' }, 'alarm-count': { type: 'string' }, from: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-hot-alarm-set — give ONE product its own hot-sell alarm value, or change it (WRITE: a preview unless --execute)

  --product-id <id>    the product (digits); ONE per run: the page's request names one product
  --alarm-count <n>    the alarm value, a whole number from 1 to ${HOT_MAX} (a NEW product needs at least ${HOT_ADD_MIN}: the page's add box). It counts items SOLD in the shop's day, not stock.
                       ${HOT_MAX_WORDS}
  --from <n|none>      (optional) the approved CURRENT alarm value, or "none" for "this product has no row yet": if it no longer reads so, nothing is written (STATE_CONFLICT)
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the 库存管理 page's 库存预警设置 › 热卖预警 — 「添加预警商品」 (a product with no row: CREATE) and a row's 「编辑」 (UPDATE): POST /order/alarm/hotsellproductsetting, a form body
with product_id, the row's id when there is one, and alarm_count; sent ONCE and never retried; the page transport is the way it was designed for, so --transport http is refused. It first reads
GET /order/alarm/getorderalarmsetting (\`fxg stock-hot-alarms\`): a product with a row is edited by that row's id, one without is added. The page only offers ADDING while the GLOBAL hot-sell
alarm is on, so a NEW product is blocked while it is off and nothing is sent (turn it on with \`fxg stock-hot-alarm-global --to on\`); a row's edit is not gated by it on the page and is not here; a new
product below ${HOT_ADD_MIN} is blocked too (the page's add box). A product that already has the alarm value is NO_CHANGE_NEEDED. The row is read back afterwards. It does not check that the product is on sale (the page's picker only offers on-sale products:
the platform decides).
Restore: an UPDATE keeps the old value — the result's restore is \`fxg stock-hot-alarm-set --alarm-count <old> --from <new>\`; a CREATE has no old value: remove the row with \`fxg stock-hot-alarm-delete\`.
Outcomes: VERIFIED_SUCCESS only when the read-back shows the requested value; ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE mean read it before acting; FAILED = the platform said no
(its words are kept) or nothing was sent; STATE_CONFLICT = the approved value no longer holds. An UPDATE also compares the row's own switch (operate_type, which \`fxg stock-hot-alarms\` shows as
active) before and after: CHANGED_WITH_SIDE_EFFECT = the value applied but the switch moved as well (nothing is rolled back, and this command does not set that switch).
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the request is built from the page's code, nothing was
captured on the wire); never executed for real.
`;

/** The options as a plan needs them; every usage error is raised here, before a transport exists. `from` is null, NONE or the approved value as text. */
export function readTarget(opts) {
    const [productId] = parseIdList(opts['product-id'], { name: 'product-id', max: 1 });
    if (opts['alarm-count'] === undefined) throw usageError('--alarm-count <n> is required');
    const count = alarmValue(opts['alarm-count'], '--alarm-count');
    let from = null;
    if (opts.from !== undefined) {
        if (opts.from === 'none') from = NONE;
        else if (/^[1-9]\d{0,6}$/.test(opts.from) && Number(opts.from) <= HOT_MAX) from = opts.from;
        else throw usageError(`--from must be "none" or the approved current alarm value (a whole number from 1 to ${HOT_MAX}; got ${JSON.stringify(String(opts.from)).slice(0, 40)})`);
    }
    return { productId, count, from };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { productId, count, from } = readTarget(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const first = await readHotSetting(t, site, { what: '热卖预警设置（写之前）' });
        const row = hotRowOf(first, productId);
        const textOf = (r) => (r === null ? NONE : String(r.alarmCount));
        const blocked = [];
        if (row === null && !first.enabled) {
            blocked.push('the global hot-sell alarm is not on: the page only lets a product be ADDED while it is on (`fxg stock-hot-alarm-global --to on` turns it on)');
        }
        if (row === null && count < HOT_ADD_MIN) blocked.push(`a product without a row is added through the page's add box, which takes a whole number of at least ${HOT_ADD_MIN} (got ${count})`);
        const plan = {
            id: productId, current: textOf(row), desired: String(count), noChange: row !== null && row.alarmCount === count, ...(blocked.length ? { blocked } : {}),
            approvedCurrent: from === null ? undefined : from,
            // An UPDATE changes the alarm value and nothing else: the row's own switch (operate_type, which the read shows) must read as before. A platform that re-activates a paused row when its
            // value is edited is a side effect worth a word, so the read-back compares it. A CREATE has no row to compare with.
            ...(row === null ? {} : { watched: { operateType: row.operateType } }),
            conflictCheck: async () => textOf(hotRowOf(await readHotSetting(t, site, { what: '热卖预警设置（写之前再读一次）' }), productId)),
        };
        let after = null; // the row the read-back saw (a created row's id is only known then)
        const fields = () => hotSetFields({ productId, alertId: row === null ? null : row.alertId, count });
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'product_id', endpointName: HOT_SET_PATH, attempts: () => writeAttempts(t), maxTargets: 1, restorable: true,
            watchFields: row === null ? [] : ['operateType'], readValue: (seen) => (seen === null ? null : seen.value),
            describeRequest: () => ({ method: 'POST', path: HOT_SET_PATH, query: ORDER_QUERY, body: fields() }),
            send: () => sendWrite(t, site, hotSetRequest(site, { productId, alertId: row === null ? null : row.alertId, count })),
            verify: async () => {
                after = hotRowOf(await readHotSetting(t, site, { what: '热卖预警设置（读回）' }), productId);
                return new Map([[productId, after === null ? null : { value: String(after.alarmCount), operateType: after.operateType }]]);
            },
        });
        return finishWrite({
            site, command: 'stock-hot-alarm-set', execute: opts.execute, run, ctx,
            extra: {
                effect: row === null ? 'create (the product has no hot-sell row yet)' : 'update (the product has a row: edited by its id)',
                alertId: row === null ? null : row.alertId,
                ...(after !== null ? { alertIdAfter: after.alertId } : {}),
                globalHotSellAlarm: first.enabled ? 'on' : 'off',
                requestContentType: 'application/x-www-form-urlencoded (the page\'s own form encoder; the preview shows the fields)',
                evidence: 'B: the request is built from the page\'s code and has not been compared with one captured on the wire; the platform has never been sent it',
                restoreNote: 'an update is set back with `fxg stock-hot-alarm-set --product-id <id> --alarm-count <the old value> --from <the new value> --execute` (restore lists both; it sets the value only, '
                    + 'never the row\'s own switch — an outcome CHANGED_WITH_SIDE_EFFECT names a switch that moved, read it with `fxg stock-hot-alarms`); a create has no old value: '
                    + 'remove the row with `fxg stock-hot-alarm-delete --product-id <id> --execute`',
            },
        });
    } finally {
        t.close();
    }
}
