// `fxg channel-goods-delete`: delete a 渠道品 (channel product) — the 渠道商品管理 row's 删除 button. A preview unless --execute. One channel product per run. A DELETE CANNOT BE UNDONE (restorable false): the channel product is removed
// from the 渠道商品管理 list and a new one has to be created (and its talents bound) again; what becomes of its link and of its talents' binding is not known (the page says only that deleting does not affect the main product).
//
// AVAILABILITY, said plainly: registered and previewable once registered; the execution path is verified OFFLINE against a fake platform that answers only in the shapes the page's code reads; real execution is
// NOT authorized by anything here; never executed on the real platform — the request is grade B (built from the page's code, never seen on the wire; the CITE lines are in channel-goods-common.mjs).
//
// The request: POST /product/tproduct/remove_channel_product, JSON { main_product_id, channel_id: Number(channel_id), channel_type } — what the row's 删除 button posts after its confirmation 「确定删除渠道商品？」
// (the page sends Number() of the channel id, so an id that a number cannot carry exactly is refused here). What may be deleted is the platform's own word, read from the channel product's row (GET
// list_channel_product): the row's operation `delete` must be enabled — otherwise the run is blocked with the platform's reason (the page's own hint for an on-sale channel product is 「如不再需要渠道品，请下架后删除」:
// `fxg channel-goods-status --to offline` first; whether an on-sale one can ever be deleted directly is not known). The answer's data is never read by the page: a business code 0 is ACCEPTED_UNVERIFIED until the
// read-back shows the channel product gone — a COMPLETE answer of the list (empty, total 0) for the main product and channel id; an answer that is not complete, or lists other rows, is never read as "gone". The row
// is read again right before the send (a state that moved is STATE_CONFLICT).
//
// Not verified: the request, the answer and every read on the wire; when `delete` is disabled; how soon the list stops showing a deleted row.
//
// The page's own code (CITE lines): the delete button's call and the operation list it is drawn from.
// CITE 82696.ce79c27d.js @45082 (0,c.bE)("/product/tproduct/remove_channel_product",{main_product_id:null==e?void 0:e.main_product_id,channel_id:Number(null==e?void 0:e.channel_id),channel_type:null==e?void 0:e.channel_type}).then(function(){var n;null
// CITE 82696.ce79c27d.js @40690 if(!("hidden"===h||(null==u?void 0:u.includes(x)))){if("disable"===h)return void f.push({type:d.D.DISABLED,label:(0,i.jsx)("span",{children:y?(0,i.jsx)(l.A,{title:y,arrowPointAtCenter:!0,children:(0,i.jsx)("span",{childr

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { GOODS_QUERY, NOT_SENT_HELP, PAGE_ONLY_PARTS } from './product-shelf-common.mjs';
import {
    PATH, channelIdNumber, operationProblem, readChannelRow, readPatiently, removeBody, removeRequest, shelfText, statusName, watchRefusal,
} from './channel-goods-common.mjs';
import { sleep } from '../../cdp.mjs';

const ROW_PARTS = { need: ['main_product_id', 'channel_id', 'channel_type', 'status', 'operations'] };

export const options = {
    'product-id': { type: 'string' }, 'channel-id': { type: 'string' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg channel-goods-delete — delete a 渠道品 (WRITE: a preview unless --execute) — A DELETE CANNOT BE UNDONE

  --product-id <id>   the MAIN product the channel product belongs to (digits)
  --channel-id <id>   the channel product (digits, at most 9007199254740991: the page sends it as a JSON number)
${WRITE_HELP}  --no-open           do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}                      (a write takes the page transport only: --transport http is a usage error)
  --out <file>        write the JSON result to a file (refused if it exists)

What it drives: the 渠道商品管理 row's 删除 button — POST /product/tproduct/remove_channel_product, JSON { main_product_id, channel_id, channel_type }. It reads the channel product's row first (GET
list_channel_product by main product and channel id): the platform's own operation list must offer \`delete\` as enabled — otherwise the run is blocked with the platform's reason and nothing is sent (the page's hint:
如不再需要渠道品，请下架后删除 — \`fxg channel-goods-status --to offline\` first). The row is read again right before the send (a state that changed is STATE_CONFLICT), the request is sent ONCE and never retried,
and the list is read back: VERIFIED_SUCCESS only when a COMPLETE answer for the main product and channel id no longer holds it. The page ignores the answer's data, so a business code 0 alone is ACCEPTED_UNVERIFIED.
There is NO restore: a deleted channel product is removed from the list and a new one has to be created and bound again (\`fxg channel-goods-create\`, \`fxg channel-goods-bind\`); what becomes of its link and of its talents' binding
is not known. The page says only 「渠道品删除下架不影响主品」: the main product is not touched. ${NOT_SENT_HELP}Evidence, stated plainly: grade B — the request is built from the page's row button and has never been seen on the wire; the answer and the list rows were never captured; this
command has never run against the platform.
`;

/** Every usage error of a run, before the transport exists. */
export function readDeleteRequest(opts) {
    if (opts['product-id'] === undefined) throw usageError('--product-id is required: the main product the channel product belongs to');
    if (opts['channel-id'] === undefined) throw usageError('--channel-id is required: the channel product');
    const [productId] = parseIdList(opts['product-id'], { name: 'product-id', max: 1 });
    const [channelId] = parseIdList(opts['channel-id'], { name: 'channel-id', max: 1 });
    const channelNumber = channelIdNumber(channelId);
    if (channelNumber === null) throw usageError(`--channel-id ${channelId} is not a number JSON carries exactly (above 9007199254740991): the page sends Number(channel_id), so this command cannot send it as it is`);
    return { productId, channelId, channelNumber };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const req = readDeleteRequest(opts); // every usage error is raised here, before the transport exists
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const ids = { productId: req.productId, channelId: req.channelId };
        const row = await readChannelRow(t, site, ids, ROW_PARTS);
        let plan;
        let body = null;
        if (row === null) {
            plan = { id: req.channelId, current: '(not found)', desired: 'deleted', located: false, previewDetail: 'no channel product with this id under this main product (a complete answer of the list does not hold it); nothing is sent for it' };
        } else {
            const current = shelfText(row.status);
            const refusal = operationProblem(row, 'delete');
            body = removeBody({ productId: row.mainProductIdRaw, channelNumber: req.channelNumber, channelType: row.channelType });
            plan = {
                id: req.channelId, current, desired: 'deleted', approvedCurrent: current, idInRequest: true,
                ...(refusal !== null ? { blocked: [refusal] } : {}),
                conflictCheck: async () => {
                    const again = await readChannelRow(t, site, ids, ROW_PARTS);
                    if (again === null) return null;
                    const state = shelfText(again.status);
                    if (state !== current) return state; // the base words a state that moved
                    const now = operationProblem(again, 'delete');
                    if (now !== null && refusal === null) return { value: state, conflictDetail: `the platform now refuses it: ${now}. Nothing was sent.` };
                    return state;
                },
            };
        }
        const sending = watchRefusal(() => sendWrite(t, site, removeRequest(site, body)));
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'channel_id', endpointName: PATH.remove, attempts: () => writeAttempts(t), maxTargets: 1, restorable: false,
            describeRequest: () => ({ method: 'POST', path: PATH.remove, query: GOODS_QUERY, body }),
            send: sending.send,
            verify: async () => {
                // gone = a COMPLETE answer (readChannelRow refuses anything else) that does not hold the row; it is asked again after short waits while the row is still there
                const { result } = await readPatiently(() => readChannelRow(t, site, ids, ROW_PARTS), (r) => sending.flag.refused || r === null, { pause: ctx.sleep ?? sleep });
                return new Map([[req.channelId, result === null ? null : shelfText(result.status)]]);
            },
        });
        return finishWrite({
            site, command: 'channel-goods-delete', execute: opts.execute, run, ctx,
            extra: {
                channelGoods: {
                    channel: row === null ? null : { productId: req.productId, channelId: req.channelId, channelType: row.channelType, kolExclusive: row.kolExclusive, status: row.status, statusName: statusName(row.status), operations: row.operations },
                    requestBody: body,
                    wayBack: 'a delete cannot be undone (restore is empty on purpose): the channel product is removed from the list (what becomes of its link and of its talents\' binding is not known); create and bind a new one if it is needed again',
                },
                requestContentType: 'application/json (the page\'s own request; channelGoods.requestBody is the body)',
                evidence: `B: the request is built from the page's row button and has not been compared with one captured on the wire; the platform has never been sent it. ${PAGE_ONLY_PARTS}`,
            },
        });
    } finally {
        t.close();
    }
}
