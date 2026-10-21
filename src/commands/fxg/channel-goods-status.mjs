// `fxg channel-goods-status`: take a 渠道品 (channel product) off the shelf (下架) or put it back on (上架) — the 渠道商品管理 row's own two buttons. A preview unless --execute. One channel product per run.
//
// AVAILABILITY, said plainly: registered and previewable once registered; the execution path is verified OFFLINE against a fake platform that answers only in the shapes the page's code reads; real execution is
// NOT authorized by anything here; never executed on the real platform — the request is grade B (built from the page's code, never seen on the wire; the CITE lines are in channel-goods-common.mjs).
//
// The request: POST /product/tproduct/update_channel_product_status, JSON { main_product_id, channel_id: Number(channel_id), channel_type, status } with status 0 for 下架 and 2 for 上架 — the page's row
// buttons call it with exactly these (the page sends Number() of the channel id, so an id that a number cannot carry exactly is refused here). What may be done is the platform's own word, read from the
// channel product's row (GET list_channel_product): the row's operation `offline` / `online` must be enabled (its reason is the platform's text otherwise), and for 上架 the page sends a row whose
// must_edit_before_online or channel_not_consistent is set to the edit form instead of posting — so such a row is a blocker here. The answer's data is never read by the page (it shows 「下架成功」 / 「上架成功」
// on a business code 0): a code 0 is ACCEPTED_UNVERIFIED until the read-back shows the status — the row's `status` (0 已下架, 2 售卖中). The row is read again right before the send (a state that moved is STATE_CONFLICT).
//
// 下架 shows consumers 售罄 (the page: 「下架后消费者将看到售罄效果,如不再需要渠道品，请下架后删除」) and does not touch the main product. The way back of either is the other direction (restore), though a channel product
// that was taken off may need editing before it can go on again (the page says so when it must). Not verified: the request, the answer and every read on the wire; what 上架 does to a channel product in review.
//
// The page's own code (CITE lines): the API wrapper, the two buttons' calls, the operation list the buttons are drawn from, and the two rows the 上架 button turns into the edit form.
// CITE 82696.ce79c27d.js @2045 h=function(n){return(0,i.bE)("/product/tproduct/update_channel_product_status",n)},p=function(n){return(0,i.Jt)("/produc
// CITE 82696.ce79c27d.js @44262 (0,_.kv)({main_product_id:null==e?void 0:e.main_product_id,channel_id:Number(null==e?void 0:e.channel_id),channel_type:null==e?void 0:e.channel_type,status:0}).then(function(){var n;null==t||null==(n=
// CITE 82696.ce79c27d.js @42315 (0,_.kv)({main_product_id:null==e?void 0:e.main_product_id,channel_id:Number(null==e?void 0:e.channel_id),channel_type:null==e?void 0:e.channel_type,status:2}).then(function(){var n;null==t||null==(n=
// CITE 82696.ce79c27d.js @40690 if(!("hidden"===h||(null==u?void 0:u.includes(x)))){if("disable"===h)return void f.push({type:d.D.DISABLED,label:(0,i.jsx)("span",{children:y?(0,i.jsx)(l.A,{title:y,arrowPointAtCenter:!0,children:(0,i.jsx)("span",{childr
// CITE 82696.ce79c27d.js @41306 e.must_edit_before_online?void o.Ay.warning({title:"\u6B64\u6E20\u9053\u54C1\u5DF2\u88AB\u4E0B\u67B6\uFF0C\u8BF7\u60A8\u67E5\u770B\u4E0B\u67
// CITE 82696.ce79c27d.js @41581 e.channel_not_consistent?void o.Ay.info({title:"\u8BF7\u4FEE\u6539\u6E20\u9053\u54C1\u4FE1\u606F",content:(0,i.jsxs)("sp

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { GOODS_QUERY, NOT_SENT_HELP, PAGE_ONLY_PARTS } from './product-shelf-common.mjs';
import {
    OFFLINE, ON_SALE, PATH, channelIdNumber, operationProblem, readChannelRow, readPatiently, shelfText, statusBody, statusName, statusRequest, watchRefusal,
} from './channel-goods-common.mjs';
import { sleep } from '../../cdp.mjs';

/** What the row must carry for this command to decide (a missing one is SCHEMA_MISMATCH). */
const ROW_PARTS = { need: ['main_product_id', 'channel_id', 'channel_type', 'status', 'operations'] };

export const options = {
    'product-id': { type: 'string' }, 'channel-id': { type: 'string' }, to: { type: 'string' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg channel-goods-status — take a 渠道品 off the shelf (下架) or put it back on (上架) (WRITE: a preview unless --execute)

  --product-id <id>   the MAIN product the channel product belongs to (digits)
  --channel-id <id>   the channel product (digits, at most 9007199254740991: the page sends it as a JSON number)
  --to <state>        required: offline = 下架 (status 0) or online = 上架 (status 2)
${WRITE_HELP}  --no-open           do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}                      (a write takes the page transport only: --transport http is a usage error)
  --out <file>        write the JSON result to a file (refused if it exists)

What it drives: the 渠道商品管理 row's 下架 / 上架 button — POST /product/tproduct/update_channel_product_status, JSON { main_product_id, channel_id, channel_type, status }, status 0 (下架) or 2 (上架). It reads
the channel product's row first (GET list_channel_product by main product and channel id): the platform's own operation list must offer \`offline\` (or \`online\`) as enabled — otherwise the run is blocked with the platform's
reason and nothing is sent — and for 上架 a row the page would send to the edit form (must_edit_before_online, channel_not_consistent) is blocked too. A channel product that already has the state is NO_CHANGE_NEEDED.
The row is read again right before the send (a state that changed is STATE_CONFLICT), the request is sent ONCE and never retried, and the row is read back: VERIFIED_SUCCESS only when it shows the requested status
(0 已下架 / 2 售卖中). The page ignores the answer's data, so a business code 0 alone is ACCEPTED_UNVERIFIED. 下架 makes consumers see 售罄 and does not touch the main product.
The way back is the other direction: the result's restore (and \`restoreCommand\`) says it; a channel product that was taken off may have to be edited before it can go on again (the page says so when it must), and
a channel product that goes on again may go to review. ${NOT_SENT_HELP}Evidence, stated plainly: grade B — the request is built from the page's row buttons and has never been seen on the wire; the answer
and the list rows were never captured; this command has never run against the platform.
`;

/** Every usage error of a run, before the transport exists. */
export function readStatusRequest(opts) {
    if (opts['product-id'] === undefined) throw usageError('--product-id is required: the main product the channel product belongs to');
    if (opts['channel-id'] === undefined) throw usageError('--channel-id is required: the channel product');
    const [productId] = parseIdList(opts['product-id'], { name: 'product-id', max: 1 });
    const [channelId] = parseIdList(opts['channel-id'], { name: 'channel-id', max: 1 });
    const channelNumber = channelIdNumber(channelId);
    if (channelNumber === null) throw usageError(`--channel-id ${channelId} is not a number JSON carries exactly (above 9007199254740991): the page sends Number(channel_id), so this command cannot send it as it is`);
    if (opts.to === undefined) throw usageError('--to is required: offline (下架) or online (上架)');
    if (opts.to !== 'offline' && opts.to !== 'online') throw usageError(`--to must be "offline" or "online" (got ${JSON.stringify(String(opts.to)).slice(0, 30)})`);
    return { productId, channelId, channelNumber, to: opts.to };
}

/** Why the platform's own words do not let this row go to `to` (a list of reasons; empty: nothing stops it). */
export function statusProblems(row, to) {
    const problems = [];
    const refusal = operationProblem(row, to);
    if (refusal !== null) problems.push(refusal);
    if (to === 'online') {
        if (row.mustEditBeforeOnline === true) problems.push('the row says must_edit_before_online: the page sends such a channel product to its edit form instead of posting the 上架 (「此渠道品已被下架，请您查看下架原因重新编辑，审核通过后，可重新上架」)');
        if (row.channelNotConsistent === true) problems.push('the row says channel_not_consistent: the page sends such a channel product to its edit form instead of posting the 上架 (「请修改渠道品信息」)');
    }
    return problems;
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const req = readStatusRequest(opts); // every usage error is raised here, before the transport exists
    const wanted = req.to === 'offline' ? OFFLINE : ON_SALE;
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const ids = { productId: req.productId, channelId: req.channelId };
        const row = await readChannelRow(t, site, ids, ROW_PARTS);
        let plan;
        let body = null;
        if (row === null) {
            plan = { id: req.channelId, current: '(not found)', desired: wanted, located: false, previewDetail: 'no channel product with this id under this main product (a complete answer of the list does not hold it); nothing is sent for it' };
        } else {
            const current = shelfText(row.status);
            const problems = statusProblems(row, req.to);
            body = statusBody({ productId: row.mainProductIdRaw, channelNumber: req.channelNumber, channelType: row.channelType, to: req.to });
            plan = {
                id: req.channelId, current, desired: wanted, noChange: current === wanted, approvedCurrent: current, idInRequest: true,
                ...(problems.length ? { blocked: problems } : {}),
                conflictCheck: async () => {
                    const again = await readChannelRow(t, site, ids, ROW_PARTS);
                    if (again === null) return null;
                    const state = shelfText(again.status);
                    if (state !== current) return state; // the base words a state that moved
                    const now = statusProblems(again, req.to);
                    if (now.length > 0 && problems.length === 0) return { value: state, conflictDetail: `the platform now refuses it: ${now.join('; ')}. Nothing was sent.` };
                    return state;
                },
            };
        }
        const sending = watchRefusal(() => sendWrite(t, site, statusRequest(site, body)));
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'channel_id', endpointName: PATH.status, attempts: () => writeAttempts(t), maxTargets: 1, restorable: true,
            describeRequest: () => ({ method: 'POST', path: PATH.status, query: GOODS_QUERY, body }),
            send: sending.send,
            verify: async () => {
                const { result } = await readPatiently(() => readChannelRow(t, site, ids, ROW_PARTS), (r) => sending.flag.refused || (r !== null && shelfText(r.status) === wanted), { pause: ctx.sleep ?? sleep });
                return new Map([[req.channelId, result === null ? null : shelfText(result.status)]]);
            },
        });
        const restoreTo = plan.current === ON_SALE ? 'online' : plan.current === OFFLINE ? 'offline' : null;
        return finishWrite({
            site, command: 'channel-goods-status', execute: opts.execute, run, ctx,
            extra: {
                channelGoods: {
                    channel: row === null ? null : { productId: req.productId, channelId: req.channelId, channelType: row.channelType, kolExclusive: row.kolExclusive, status: row.status, statusName: statusName(row.status), operations: row.operations },
                    to: req.to, requestBody: body,
                    restoreCommand: restoreTo === null || row === null ? null : `dy fxg channel-goods-status --product-id ${req.productId} --channel-id ${req.channelId} --to ${restoreTo} --execute`,
                    way: '下架: consumers see 售罄 and the main product is not touched; 上架 of a channel product that was taken off may need editing first (the page says so) and may go to review',
                },
                requestContentType: 'application/json (the page\'s own request; channelGoods.requestBody is the body)',
                evidence: `B: the request is built from the page's row buttons and has not been compared with one captured on the wire; the platform has never been sent it. ${PAGE_ONLY_PARTS}`,
            },
        });
    } finally {
        t.close();
    }
}
