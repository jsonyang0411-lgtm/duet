// `buyin sample-audit-approve`: PASS creators' free-sample applications — 同意 / 通过 (WRITE: a preview unless --execute). Function BY-12.08 (the approve half).
//
// The page function: the 样品管理 page (/dashboard/sample/manager), an application's 通过 and the batch button 批量同意 (「确认通过样品申请吗？」 → 已同意样品申请); the platform function is
// OrderAudit with is_pass true (POST /apply_sample_pc_api/order/audit). What changes on the platform: the application (an order pending audit) is approved and moves on to 待发货 — the shop
// now owes that creator a sample. Nothing is shipped by this command (shipping is the shop's own next step, outside this tool) and the creator is told by the platform, as when the page's button is
// pressed. The application cannot be taken back with this tool (restorable: false); a refusal is `sample-audit-reject`.
//
// The request, the answer, the read-back and the page's rules: see sample-audit-common.mjs (evidence grade B, from the page's own code). One request carries all the orders given. An order the
// creator booked a delivery time for that has passed, or falls within the next hour, is blocked until you give --delivery-confirmed (the page asks the same before it passes such an order).
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT authorized; never executed
// on a real object; the order list's rows have never been captured non-empty.

import { OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, parseIdList, withBlocks } from './coop-common.mjs';
import { MAX_NOTE, MAX_TARGETS, OPTIONS, ORDER_TYPE, auditBlocks, auditRequest, runAudit } from './sample-audit-common.mjs';

export const options = { ...OPTIONS, 'delivery-confirmed': { type: 'boolean' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin sample-audit-approve — PASS creators' free-sample applications, 同意 (WRITE: a preview unless --execute)

  --id <order ids>     the sample orders (order_id, as the 样品管理 list shows them), at most ${MAX_TARGETS} (${MAX_NOTE}); only orders pending audit
  --delivery-confirmed you have re-confirmed the delivery time and address with the creator: needed for an order whose booked delivery time has passed or is within the hour
                       (the page asks exactly this — 「已与达人确认并通过审核」 — before it passes such an order)
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: 通过 / 批量同意 on the 样品管理 page; platform function OrderAudit (is_pass true). What it changes: the application is approved and moves to 待发货 — the shop then owes the creator
a sample, and the platform tells the creator, as the page's button does. It ships nothing. It cannot be taken back with this tool. The page offers the button only for an order that is pending
audit and is not a 视频商家订单: any other order is blocked. Turning an application down is sample-audit-reject. One request carries all the orders given. The read-back is the order list narrowed
by each order id: an order that reads 待发货 or later is approved (the state is only read; nothing about the creator or the receiver is read or kept).
Not verified: the real answer (the page reads nothing from it), the order list's rows (never captured non-empty), and that an approved order reads 待发货 straight away.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const ids = parseIdList(opts.id ?? '', { name: 'id', max: MAX_TARGETS });
    const nowMs = (ctx.now ?? Date.now)();
    return runAudit({
        command: 'sample-audit-approve', endpointName: 'apply_sample_pc_api/order/audit (approve)', targets: ids.map((id) => ({ id, to: null, from: null, note: null })),
        evaluate(state) {
            const blocked = auditBlocks(state);
            let prompt = '';
            if (state.bizType === 1 && (state.orderType === ORDER_TYPE.Offline || state.orderType === ORDER_TYPE.FreeSample) && state.expectedReceipt !== null) {
                const at = state.expectedReceipt * 1000;
                if (at <= nowMs || at <= nowMs + 3600e3) {
                    prompt = at <= nowMs ? 'its booked delivery time has passed' : 'its booked delivery time is within the hour';
                    if (!opts['delivery-confirmed']) blocked.push(`${prompt}: the page asks the shop to re-confirm the delivery time and address with the creator before passing it; add --delivery-confirmed once you have`);
                }
            }
            return {
                current: state.word, desired: 'approved (pending-shipment or later)', matches: (v) => ['pending-shipment', 'shipped', 'pending-delivery', 'completed'].includes(v), noChange: false, blocked,
                previewDetail: withBlocks(`order ${state.orderId} is ${state.word}${prompt && !blocked.length ? `; ${prompt} (confirmed with --delivery-confirmed)` : ''}`, blocked),
            };
        },
        request: (accepted) => auditRequest(accepted.map((x) => x.plan.id)),
        readValue: (state) => state.word,
    }, opts, ctx);
}
