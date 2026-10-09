// Shared pieces of the 百应 sample-application answers (`buyin sample-audit-approve`, `buyin sample-audit-reject`): a creator's application for a free sample is an ORDER in the 样品管理
// page (/dashboard/sample/manager), waiting for the shop's audit; the shop passes it (同意 / 通过) or refuses it (拒绝). This file is a helper module: it has no `run` and is registered nowhere.
// Nothing here sends anything by itself.
//
// THE PAGE AND ITS REQUEST (evidence grade B: the request as the page's OWN front-end code builds it; no request of this write has been captured on the wire and none has ever been sent). One
// endpoint answers both: POST /apply_sample_pc_api/order/audit, JSON, { is_pass, order_ids, refuse_info? } — the order ids joined with "," (a row's own button sends one id; the 批量同意 / 批量拒绝
// buttons send the checked orders), refuse_info { type, remark } only for a refusal. Two clients build the same body (the generated one and the axios helper's, both JSON):
// CITE configs_api_6955da4a9a.js @230226 OrderAudit(e,t){let r=`${this.uriPrefix}/apply_sample_pc_api/order/audit`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}OrderExcel(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/apply_sample_pc_api/order/excel${r}`;return(0,i.Ro)(a,{method:o.UD
// CITE 4465_83e381dea3.js @76488 function r(e){return(0,i.v_)("".concat(l.pB2,"/apply_sample_pc_api/order/audit"),e,{headers:{"content-type":"application/json"}}).then(i.DB)}function a(e){return(0,i.v_)("".concat(l.pB2,"/apply_sample_pc_api/order/sub_info_audit"),e,{headers:{"conten
// CITE 4245_8a4a365e64.js @160947 e.call(u.FA,{is_pass:!0,order_ids:h.join(",")}).then(()=>{null==x||x(),o.ZP.success("\u5DF2\u540C\u610F\u6837\u54C1\u7533\u8BF7")})}})},[y,I,f]=(0,p.S)({onOk:D}),T=(0,t.useCallback)(()=>{var e,i,n=v.filter(e=>{var i;return h.includes((null===(i=e.order_
// CITE 4245_8a4a365e64.js @160550 u.FA.OrderAudit)||void 0===n||n.call(u.FA,{is_pass:!1,order_ids:h.join(","),refuse_info:{type:e.reason,remark:e.remark}}).then(()=>{i.resetFields(),j(!1),o.ZP.success("\u5DF2\u62D2\u7EDD\u6837\u54C1\u7533\u8BF7"),null==M||M()
// CITE 4245_8a4a365e64.js @100286 e=(0,m.PQ)({is_pass:!0,order_ids:null==t?void 0:t.order_id}))||void 0===e||e.then(()=>{setTimeout(()=>{null==n||n()},1e3),d.ZP.success("\u5DF2\u540C\u610F\u6837\u54C1\u7533\u8BF7")})}})}),[u,_,g]=(0,A.S)({onOk:r}),v=(0,s.Z)(()=>{if((null==t?void 0:t.biz_t
// The page reads nothing from the answer: it says 已同意样品申请 / 已拒绝样品申请 and reloads. Which orders it offers the buttons for: an order pending audit that is not a 视频商家订单 (free_reason 1):
// CITE 4245_8a4a365e64.js @234139 function j(e){var i,n;return(null==e?void 0:null===(n=e.order_info)||void 0===n?void 0:null===(i=n.status_info)||void 0===i?void 0:i.status)===l.OrderStatusEnums.PendingApproved&&(null==e?void 0:e.free_reason)!==l.FreeReason.VideoMerchantOrder}function N(e){var{expectTime:i="",currTime:n="
// The order status codes (待审核 1 → 待发货 2 → 已发货 3 → 待交付 4 → 已完成 5; 已取消 6, 未完成 7, 待支付 20, 待达人下单 21), the order types (0 Nomarl, 1 Buy, 2 Offline, 3 FreeSample) and the free reasons:
// CITE smallShop_14614dd942.js @3079446 PendingApproved:1,PendingSended:2,Sended:3,PendingDeliver:4,Completed:5,Cancelled:6,NotCompleted:7,PendingPay:20,PendingCreate:21},h={Normal:0,MerchantBreakDeliverDisAgree:1,MerchantUnderAudit:2,SampleSendMerchant:3,SampleInSendMerchant:4,SampleSendMerchantOvertime:5,MerchantAcceptSample:6
// CITE smallShop_14614dd942.js @3089990 v={Nomarl:0,Buy:1,Offline:2,FreeSample:3},g={KolFree:1,KolFreeNoAudit:2,ShopNoAudit:3,ShopNoAuditDirect:4},y={Report:0,ReportDetail:1,NoReport:2},_={NoEntrance:1,ReportAvailable:2,ReportNotAvailable:3
// CITE smallShop_14614dd942.js @3089709 p={VideoMerchantOrder:1,PlatformActivity:2,ImInvite:3,ShopSend:4,CodeInvite:5,PromotionNoAudit:6,PromotionAudit:7,CPSMerchantOrder:8},h={CancellSample:1,ViewLogistics:2,ConfirmReceipt:3,SuspensionDeliver:4,AddWindow:5,Buy:6,RepeatSample:7},m={Nomarl:
//
// THE DELIVERY-TIME PROMPT. Before an order is passed, the page checks the delivery time the creator booked: for an order with biz_type 1 of type Offline or FreeSample whose
// jsls_expected_receipt_time (Unix seconds) has PASSED, or falls within the next hour, it does not pass the order; it asks the shop to re-confirm the delivery time and address with the creator
// (「请务必与达人重新确认配送时间和配送地址」) and offers 「已与达人确认并通过审核」. This command mirrors that: such an order is blocked until you give --delivery-confirmed, which says exactly that
// (you have re-confirmed with the creator).
// CITE 4245_8a4a365e64.js @100515 if((null==t?void 0:t.biz_type)===1&&[p.OrderType.Offline,p.OrderType.FreeSample].includes(null==t?void 0:t.order_type)){var e,n,l=c()((null==t?void 0:t.jsls_expected_receipt_time)*1e3).valueOf();if((null==t?void 0:t.jsls_expected_receipt_time)&&l<=Date.now()){u({modalType:"OverTime",accoun
//
// THE REFUSAL FORM: a reason (拒绝理由, required: 1 达人暂不符合合作要求, 2 商品已下架, 3 商品暂无库存, 4 其他) and a remark (商家备注, at most 50 characters, optional); the page warns 「操作后不可取消，请确认是否拒绝申请」:
// CITE 7973_1ca663c70f.js @39995 name:"reason",label:"\u62D2\u7EDD\u7406\u7531",rules:[{required:!0,message:"\u8BF7\u9009\u62E9\u62D2\u7EDD\u7406\u7531"}],labelAlign:"right",children:(0,n.jsxs)(m.ZP,{placeholder:"\u8BF7\u9009\u62E9",style:{width:240},ch
// CITE 7973_1ca663c70f.js @41053 DarenInconformity=1]="DarenInconformity",n[n.ProductDown=2]="ProductDown",n[n.ProductNotStock=3]="ProductNotStock",n[n.Other=4]="Other",n);var r=((o={})[o.NotNoAudit=0]="NotNoAudit",o[o.InviteNoAudit=1]="InviteNoAudit",o[o.HightKolNoAudit=2]="HightKo
// CITE 7973_1ca663c70f.js @40630 name:"remark",label:"\u5546\u5BB6\u5907\u6CE8",rules:[{type:"string",max:50,message:"\u5B57\u6570\u8D85\u51FA\u9650\u5236"}],style:{marginBottom:0},children:(0,n.jsx)(b,{placeholder:"\u8BF7\u8865\u5145\u63CF\u8FF0\u5177\
// CITE 7973_1ca663c70f.js @39411 className:"note",children:"\u64CD\u4F5C\u540E\u4E0D\u53EF\u53D6\u6D88\uFF0C\u8BF7\u786E\u8BA4\u662F\u5426\u62D2\u7EDD\u7533\u8BF7"})]}),(0,n.jsxs)("div",{children:[(0,n.jsx)(c.Z,{type:"primary",onClick:()=>{i.validateFie
//
// THE READ-BACK is the sample page's own order list — the request the wave-2 read `buyin sample-orders` copies from a capture (GET /apply_sample_pc_api/order/list?page&pageSize&user_level=-1&
// status=0&order_type=3) — narrowed by the page's own search field order_id, one order at a time:
// CITE 4245_8a4a365e64.js @213534 f=(0,m.U4)({order_type:v,order_id:x,product_name:M,kol_name:h,score:j,sales_volume_30d:N,fans_num:D,user_level:y,status:I}),T=(0,a.createStoreWithoutReducer)(()=>({step:1,statusCount:_.Q5,applyStatusCount:_.FF,offlineStatusCount:_.e8,orderListReqParams:(0,t._)
// The list has never been seen non-empty: a row is read as the page's code reads it — order_info { order_id, order_type, biz_type, jsls_expected_receipt_time, status_info { status } } and,
// at the row's top, free_reason — and NOTHING ELSE: a row also carries the creator (user_info) and possibly the receiver's name, phone and address, none of which is read or kept. An
// order is "absent" only when the answer covers everything the search matched (its total is reached) and none of the rows is the order; otherwise it is UNSETTLED — never sent.
//
// NOT COVERED (outward, per the loop's rules): shipping the sample (the logistics fill-in, offline sample orders), reminding a creator, cancelling an order, and the supplement-information audit.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution
// path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT authorized; never executed on a real object; the order
// list's rows have never been captured non-empty.

import { readJson, rowsField, totalField, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { checkCounted } from './data-common.mjs';
import { SITE, answerAnomalies, finishParse, idOf, isObject, kindOf, mapLimit, mismatch, postJson, runCoopWrite } from './coop-common.mjs';

export const PATH = '/apply_sample_pc_api/order/audit';
/**
 * The most orders one run takes: one page of the 样品管理 list — the list request asks for 10 rows, and the page's batch acts on the checked orders of a page. The answer of the audit names no
 * order, so a failure in a bigger batch could not be attributed to an order (every one would be INDETERMINATE until read back), and both writes are irreversible (an approval is told to the
 * creator, a refusal cannot be cancelled): the blast radius of one request is kept at one page, and nothing larger has been seen accepted.
 */
export const MAX_TARGETS = 10;
export const MAX_NOTE = 'one page of the 样品管理 list, 10 rows: the answer names no order, so a failure in a bigger batch could not be attributed, and both writes are irreversible';
export const ORDER_STATUS = Object.freeze({ PendingApproved: 1, PendingSended: 2, Sended: 3, PendingDeliver: 4, Completed: 5, Cancelled: 6, NotCompleted: 7, PendingPay: 20, PendingCreate: 21 });
export const WORDS = Object.freeze({ 1: 'pending-audit', 2: 'pending-shipment', 3: 'shipped', 4: 'pending-delivery', 5: 'completed', 6: 'cancelled', 7: 'not-completed', 20: 'pending-payment', 21: 'pending-creator-order' });
export const ORDER_TYPE = Object.freeze({ Nomarl: 0, Buy: 1, Offline: 2, FreeSample: 3 });
export const FREE_REASON_VIDEO_MERCHANT_ORDER = 1;
export const REFUSE_REASONS = Object.freeze({ 1: '达人暂不符合合作要求', 2: '商品已下架', 3: '商品暂无库存', 4: '其他' });
export const REMARK_MAX = 50;

/** The request: the order ids joined with ","; a refusal carries refuse_info. Pure. */
export function auditRequest(orderIds, refuse = null) {
    return postJson(PATH, { is_pass: refuse === null, order_ids: orderIds.join(','), ...(refuse === null ? {} : { refuse_info: refuse }) });
}

/** The read of one order: the sample page's list request, narrowed by order_id. Pure. */
export const listRequest = (orderId) => buildRequest({ site: SITE, path: '/apply_sample_pc_api/order/list', query: { page: '1', pageSize: '10', user_level: '-1', status: '0', order_type: '3', order_id: orderId } });

const loose = (v, what, where) => {
    if (Number.isInteger(v)) return v;
    if (typeof v === 'string' && /^-?\d{1,15}$/.test(v)) return Number(v);
    throw mismatch(what, `${where} is ${kindOf(v)}, not a whole number`);
};
const looseOpt = (v, what, where) => (v === undefined || v === null || v === '' ? null : loose(v, what, where));

/** One order row, read as far as the page's code reads it and no further (nothing about the creator or the receiver). */
export function orderRow(row, i, what) {
    if (!isObject(row)) throw mismatch(what, `row ${i} of "orders" is not an object`);
    const info = row.order_info;
    if (!isObject(info)) throw mismatch(what, `row ${i} has "order_info" as ${kindOf(info)}, not an object`);
    if (!isObject(info.status_info)) throw mismatch(what, `row ${i} has "order_info.status_info" as ${kindOf(info.status_info)}, not an object`);
    const status = loose(info.status_info.status, what, `row ${i} "order_info.status_info.status"`);
    return {
        orderId: idOf(info.order_id, what, `row ${i} "order_info.order_id"`), status, word: Object.hasOwn(WORDS, status) ? WORDS[status] : `status-${status}`,
        orderType: looseOpt(info.order_type, what, `row ${i} "order_info.order_type"`), bizType: looseOpt(info.biz_type, what, `row ${i} "order_info.biz_type"`),
        expectedReceipt: looseOpt(info.jsls_expected_receipt_time, what, `row ${i} "order_info.jsls_expected_receipt_time"`), freeReason: looseOpt(row.free_reason, what, `row ${i} "free_reason"`),
    };
}

/**
 * The states of the orders: each is asked for by its own order_id. An order found once is a state; one the answer proves absent (its total is reached and no row is the order) is null;
 * one the read could not settle (several rows, or an answer that has more than it showed) is left OUT of the Map (`why` says so).
 */
export async function readOrderStates(t, ids) {
    const states = new Map();
    const why = new Map();
    await mapLimit(ids, async (id) => {
        const what = `样品订单 ${id}`;
        const json = await readJson(t, SITE, listRequest(id), { what });
        const data = objectField(json, 'data', what);
        const rows = rowsField(data, 'orders', what);
        const total = totalField(data, 'total', what);
        checkCounted(rows.length, total, what);
        const mine = rows.map((row, i) => orderRow(row, i, what)).filter((o) => o.orderId === id);
        if (mine.length === 1) states.set(id, mine[0]);
        else if (mine.length > 1) why.set(id, `${mine.length} rows carry order ${id}; nothing would be sent for it`);
        else if (total <= rows.length) { states.set(id, null); why.set(id, `order ${id} is not in the 免费申样 order list (the search answered to its total without it); nothing would be sent for it`); }
        else why.set(id, `order ${id} was not among the ${rows.length} rows of an answer that reports ${total}: it cannot be told whether it exists; nothing would be sent for it`);
    });
    return { states, why, notes: [] };
}

/** What the page offers the buttons for: an order pending audit that is not a 视频商家订单. */
export function auditBlocks(state) {
    const blocked = [];
    if (state.status !== ORDER_STATUS.PendingApproved) blocked.push(`the page offers 通过 / 拒绝 only for an order pending audit (this one is ${state.word})`);
    if (state.freeReason === FREE_REASON_VIDEO_MERCHANT_ORDER) blocked.push('the page offers no audit for an order of a 视频商家订单 (free_reason 1)');
    return blocked;
}

/** The answer of the audit as the page reads it: nothing (it says 已同意 / 已拒绝 after any answer without an error). A failure-looking part nobody can read is an anomaly. */
export function parseAudit(data, o) {
    return finishParse({}, o, answerAnomalies(o.envelope, data, []));
}

export const OPTIONS = { id: { type: 'string' } };

/** Run one audit write: the orders read one by one (a state per target), ONE send for all of them, the orders read again. */
export async function runAudit(spec, opts, ctx) {
    return runCoopWrite({
        idKind: 'order_id', maxTargets: MAX_TARGETS, restorable: false, parse: parseAudit, read: (t, ids) => readOrderStates(t, ids), ...spec,
    }, opts, ctx);
}
