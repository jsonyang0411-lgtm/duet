// `fxg stock-hot-alarm-delete`: DELETE ONE product's own hot-sell alarm row — the 库存管理 page's 热卖预警 › the row's 「删除」 (behind the confirmation 「是否确认删除」). A delete, not a pause: the row is gone;
// by the page's own words the GLOBAL hot-sell alarm covers any product and a row only customises the value for one (「【商品热卖预警】可针对任意商品自定义热卖预警值」), so the product is then covered by the global value —
// that is the page's wording, not something this tool checks. MODULE-MAP FX-04 (库存预警: 热卖预警).
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's code reads;
// (3) real execution is NOT authorized by anything here; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. Nothing here was captured on the wire. Read in the local script store (ffa-order, async/stock-manage-entry.95a48ad1.js, 2026-09-30; stock-hot-alarm-common.mjs carries the rest):
//   - the row table `tx` (raw offset 51424): the row's 「删除」 link sits in a confirmation (`title:"是否确认删除"`, `okText:"删除"`) whose `onConfirm` calls `f(String(t.alertId),"3")` (raw offset 54282) and `f` is
//     `(0,k.post)("/order/alarm/operateproductsetting",{id:e,operate_type:t},{dataType:"formData"})` (raw offset 51689) — a form body made by the page's own encoder, with the common fields the ffa-order request
//     class adds (appid, _bid, aid) in the query and in the body; `id` is the row's `id` (`alertId:e.id`), `operate_type` the text "3". The page then reloads the list and reads nothing of the answer;
//   - what the page never says: whether "3" removes the row for good or only marks it, and how the row reads afterwards. The read-back decides: the row must be gone from GET /order/alarm/getorderalarmsetting
//     (host_sell_alarm_product_setting has no row for the product); a row still listed — whatever its operate_type — is not a confirmed delete.
// Requests: GET /order/alarm/getorderalarmsetting (the read), then POST /order/alarm/operateproductsetting?appid=1&_bid=ffa_order&aid=4272, Content-Type application/x-www-form-urlencoded, body
//   id=<alarm id>&operate_type=3&appid=1&_bid=ffa_order&aid=4272.
// A delete cannot be undone by this tool (restorable: false, `restore` stays empty): a row can be made again with `fxg stock-hot-alarm-set` (a NEW row with a new id) — but only with a value that command writes for
// a NEW row, 1000 to 1000000 (1000 is the least the page's add box takes; the page's add box has NO maximum, so 1000000 is this tool's own ceiling, see HOT_MAX in stock-hot-alarm-common.mjs), and while the
// global hot-sell alarm is on; the result says which of these holds for the row it removed (`recreation`).
// Not verified: everything on the wire (path, query, form body, content type, the answer's shape), that operate_type "3" is a removal, that the read-back sees it at once.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ORDER_QUERY } from './stock-alarm-common.mjs';
import {
    HOT_ADD_MIN, HOT_DELETE_OPERATE, HOT_MAX, HOT_MAX_WORDS, HOT_OPERATE_PATH, hotDeleteFields, hotDeleteRequest, hotRowOf, readHotSetting,
} from './stock-hot-alarm-common.mjs';

/** What a product without a row reads as. */
export const NONE = '(none)';

export const options = {
    'product-id': { type: 'string' }, from: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-hot-alarm-delete — DELETE one product's own hot-sell alarm row; a delete, not a pause, CANNOT BE UNDONE here (WRITE: a preview unless --execute)

  --product-id <id>    the product whose own alarm row is deleted (digits); ONE per run: the page's request names one row
  --from <n>           (optional) the approved CURRENT alarm value of the row: if the row reads another value, or it vanished between the first read and the send (the row is read again right before the send),
                       nothing is written (STATE_CONFLICT). A product that has no row at the FIRST read has nothing to delete: NO_CHANGE_NEEDED, whatever was approved
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the 库存管理 page's 库存预警设置 › 热卖预警 › a product row's 「删除」 (after 「是否确认删除」): POST /order/alarm/operateproductsetting with the row's id and operate_type "3", a form body;
sent ONCE and never retried; the page transport is the way it was designed for, so --transport http is refused. It first reads GET /order/alarm/getorderalarmsetting (\`fxg stock-hot-alarms\`) to
find the row (by the product) and its id; a product with no row is NO_CHANGE_NEEDED (nothing to delete). This is a DELETE, not a pause: the row is removed (by the page's words the global hot-sell alarm covers a product
without its own value; this tool does not check that). The read-back must find NO row for the product; a row that is still listed is ACCEPTED_UNVERIFIED, never a success (the page does not say what "3" does beyond deleting).
It cannot be undone: restorable is false and \`restore\` stays empty. The row can be made again with \`fxg stock-hot-alarm-set\` (a NEW row with a new id) — only with a value that command writes for a NEW row,
from ${HOT_ADD_MIN} to ${HOT_MAX} (${HOT_MAX_WORDS}), and while the global hot-sell alarm is on; \`previous\` keeps the row that was deleted and \`recreation\` says whether that command could write it back.
Outcomes: VERIFIED_SUCCESS only when the read-back finds no row; ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE mean read it before acting; FAILED = the platform said no (its words are kept)
or nothing was sent; STATE_CONFLICT = the approved value no longer holds.
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the request is built from the page's code, nothing was
captured on the wire); never executed for real.
`;

/** The options as a plan needs them; every usage error is raised here, before a transport exists. `from` is null or the approved alarm value as text. */
export function readTarget(opts) {
    const [productId] = parseIdList(opts['product-id'], { name: 'product-id', max: 1 });
    let from = null;
    if (opts.from !== undefined) {
        if (/^[1-9]\d{0,6}$/.test(opts.from) && Number(opts.from) <= HOT_MAX) from = opts.from;
        else throw usageError(`--from must be the approved current alarm value of the row (a whole number from 1 to ${HOT_MAX}; got ${JSON.stringify(String(opts.from)).slice(0, 40)})`);
    }
    return { productId, from };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { productId, from } = readTarget(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const first = await readHotSetting(t, site, { what: '热卖预警设置（删除之前）' });
        const row = hotRowOf(first, productId);
        const textOf = (r) => (r === null ? NONE : String(r.alarmCount));
        const plan = {
            id: productId, current: textOf(row), desired: 'deleted', noChange: row === null, approvedCurrent: from === null ? undefined : from,
            conflictCheck: async () => textOf(hotRowOf(await readHotSetting(t, site, { what: '热卖预警设置（删除之前再读一次）' }), productId)),
        };
        // whether `fxg stock-hot-alarm-set` could make this row again: the value must be one it writes for a NEW row (at least the page's add box minimum, at most this tool's own ceiling: the page's add box
        // has no maximum, so a row the page itself created above it is outside this tool's range, not outside the page's), and the global alarm must be on
        const recreation = row === null ? null : {
            possible: row.alarmCount >= HOT_ADD_MIN && row.alarmCount <= HOT_MAX && first.enabled,
            ...(row.alarmCount < HOT_ADD_MIN ? { why: `the row's value ${row.alarmCount} is below ${HOT_ADD_MIN}, the least the page's add box takes` } : {}),
            ...(row.alarmCount > HOT_MAX ? { why: `the row's value ${row.alarmCount} is above ${HOT_MAX}, the most this tool writes for a new row (its own ceiling: the page's add box has no maximum)` } : {}),
            ...(!first.enabled ? { globalAlarm: 'off: the page only adds a product while the global hot-sell alarm is on' } : {}),
        };
        if (recreation !== null && !recreation.possible) {
            ctx.note?.(`note: once deleted, this row cannot be made again by \`fxg stock-hot-alarm-set\` as it is (${recreation.why ?? recreation.globalAlarm}); see recreation and previous.`);
        }
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'product_id', endpointName: HOT_OPERATE_PATH, attempts: () => writeAttempts(t), maxTargets: 1, restorable: false,
            describeRequest: () => ({ method: 'POST', path: HOT_OPERATE_PATH, query: ORDER_QUERY, body: hotDeleteFields(row.alertId) }),
            send: () => sendWrite(t, site, hotDeleteRequest(site, row.alertId)),
            // the row's value, or null when the product has no row any more (a delete is confirmed by absence only)
            verify: async () => {
                const after = hotRowOf(await readHotSetting(t, site, { what: '热卖预警设置（读回）' }), productId);
                return new Map([[productId, after === null ? null : String(after.alarmCount)]]);
            },
        });
        return finishWrite({
            site, command: 'stock-hot-alarm-delete', execute: opts.execute, run, ctx,
            extra: {
                deletes: 'the product\'s own hot-sell alarm row (a delete, not a pause; by the page\'s words the global hot-sell alarm covers a product without its own value — not checked here)',
                operateType: HOT_DELETE_OPERATE,
                ...(row === null ? {} : { previous: { alertId: row.alertId, alarmCount: row.alarmCount, operateType: row.operateType, active: row.active }, recreation }),
                requestContentType: 'application/x-www-form-urlencoded (the page\'s own form encoder; the preview shows the fields)',
                evidence: 'B: the request is built from the page\'s code and has not been compared with one captured on the wire; the platform has never been sent it',
                restoreNote: 'a delete cannot be undone by this tool: `fxg stock-hot-alarm-set --product-id <id> --alarm-count <previous.alarmCount> --from none --execute` makes a NEW row (a new id), only with a value '
                    + `that command writes for a new row (${HOT_ADD_MIN} to ${HOT_MAX}: ${HOT_ADD_MIN} is the least the page's add box takes, ${HOT_MAX} is this tool's own ceiling, the page's add box has no maximum) `
                    + 'and while the global hot-sell alarm is on (see recreation)',
            },
        });
    } finally {
        t.close();
    }
}
