// `buyin sample-audit-reject`: REFUSE creators' free-sample applications — 拒绝 (WRITE: a preview unless --execute). Function BY-12.08 (the reject half). IRREVERSIBLE.
//
// The page function: the 样品管理 page (/dashboard/sample/manager), an application's 拒绝 and the batch button 批量拒绝 (a form: 拒绝理由 and 商家备注; the page warns 「操作后不可取消，请确认是否拒绝申请」
// → 已拒绝样品申请); the platform function is OrderAudit with is_pass false and refuse_info (POST /apply_sample_pc_api/order/audit). What changes on the platform: the application is refused and its
// order is cancelled; the platform tells the creator, as when the page's button is pressed. It cannot be undone — not by this tool, and, as the page says, not on the page either
// (restorable: false). Passing an application is `sample-audit-approve`.
//
// The request, the answer, the read-back and the page's rules: see sample-audit-common.mjs (evidence grade B, from the page's own code). One request carries all the orders given, with one reason and
// one remark for all of them.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT authorized; never executed
// on a real object; the order list's rows have never been captured non-empty.

import { usageError } from '../../errors.mjs';
import { OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, parseIdList, withBlocks } from './coop-common.mjs';
import { MAX_NOTE, MAX_TARGETS, OPTIONS, REFUSE_REASONS, REMARK_MAX, auditBlocks, auditRequest, runAudit } from './sample-audit-common.mjs';

export const options = { ...OPTIONS, reason: { type: 'string' }, remark: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

const reasonsHelp = Object.entries(REFUSE_REASONS).map(([k, w]) => `${k} ${w}`).join(', ');

export const help = `dy buyin sample-audit-reject — REFUSE creators' free-sample applications, 拒绝 — CANNOT BE UNDONE (WRITE: a preview unless --execute)

  --id <order ids>     the sample orders (order_id, as the 样品管理 list shows them), at most ${MAX_TARGETS} (${MAX_NOTE}); only orders pending audit
  --reason <n>         拒绝理由 (required): ${reasonsHelp}
  --remark <text>      商家备注 shown with the refusal (optional, at most ${REMARK_MAX} characters)
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: 拒绝 / 批量拒绝 on the 样品管理 page; platform function OrderAudit (is_pass false, refuse_info { type, remark }). What it changes: the application is refused and its order is
cancelled; the platform tells the creator. As the page says (「操作后不可取消」) it cannot be undone, and this tool cannot undo it either (the result's restore is empty on purpose). The page
offers the button only for an order that is pending audit and is not a 视频商家订单: any other order is blocked. Passing an application is sample-audit-approve. One request carries all the orders
given, with the same reason and remark. The read-back is the order list narrowed by each order id: an order that reads 已取消 is refused (the state is only read; nothing about the creator or the
receiver is read or kept).
Not verified: the real answer (the page reads nothing from it), the order list's rows (never captured non-empty), and that a refused order reads 已取消 straight away.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const ids = parseIdList(opts.id ?? '', { name: 'id', max: MAX_TARGETS });
    const r = typeof opts.reason === 'string' ? opts.reason.trim() : '';
    if (!/^[1-4]$/.test(r)) throw usageError(`--reason is required and must be one of ${reasonsHelp}${opts.reason === undefined ? '' : ` (got "${String(opts.reason).slice(0, 40)}")`}`);
    if (opts.remark !== undefined && (typeof opts.remark !== 'string' || opts.remark.length > REMARK_MAX)) throw usageError(`--remark must be at most ${REMARK_MAX} characters`);
    const refuse = { type: Number(r), ...(opts.remark === undefined || opts.remark === '' ? {} : { remark: opts.remark }) };
    return runAudit({
        command: 'sample-audit-reject', endpointName: 'apply_sample_pc_api/order/audit (reject)', targets: ids.map((id) => ({ id, to: null, from: null, note: null })),
        evaluate(state) {
            const blocked = auditBlocks(state);
            return {
                current: state.word, desired: 'refused (cancelled)', matches: (v) => v === 'cancelled', noChange: false, blocked,
                previewDetail: withBlocks(`order ${state.orderId} is ${state.word}; refusing it cannot be undone (reason ${refuse.type})`, blocked),
            };
        },
        request: (accepted) => auditRequest(accepted.map((x) => x.plan.id), refuse),
        readValue: (state) => state.word,
    }, opts, ctx);
}
