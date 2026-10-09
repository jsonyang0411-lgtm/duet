// `buyin settle-refunds`: the 结算后退款订单 tab of 数据 › 财务 — orders that were refunded AFTER their commission was settled, with the refund and the commission the
// creator has to give back to the shop (function BY-14). The page's own note: 「订单结算后仍可能发生退款行为，需要退还相关佣金收入；可通过结算后退款订单明细查看退佣详情」.
//
// EVIDENCE GRADE B FOR THE REQUEST, THE ANSWER AND THE ROW (see finance-common.mjs): the tab was never opened while a capture ran; no answer has been seen.
//
// THE REQUEST: GET /api/order/settle/refund/list with the store's query — its keys in the store's own order (time_seletor, start, end, order_refund_status, product_id,
// order_id, auhtor_info [sic], order_type, page, page_size) and then app_id, which the search adds:
// CITE 6458_97f81d16d5.js @5651 function o(e){return(0,r.U2)("".concat(i.pB2,"/api/order/settle/refund/list"),{params:e}).then(r.DB)}function a(e){return(0,r.U2)("".concat(i.pB2,"/api/order/settle/refund/check"),{params:e}).then(r.DB)}function l(e){return(0,r.U2)("".concat(i.pB2,"/api/order/settle/refund/download"),{params:e}).the
// CITE 6458_97f81d16d5.js @13164 productListQuery:{time_seletor:"",start:"",end:"",order_refund_status:0,product_id:"",order_id:"",auhtor_info:"",order_type:1,page:1,page_size:20},productData:{list:[],total:0},loading:!1}),(e,n)=>({getRefundList:t=>(0,r._)(function*(){e.setState({productListQuery:(0,i._)({},n().productListQuery,t),
// The search (run once when the tab opens, with the form's defaults) writes time_seletor 3, the form's status (0, the form has no status box), product id, order id and
// 达人信息 (empty), order_type 2 for a role_type 3 and else 1 — and 2 again on the 服务费 page (pageType 2) —, the 退款完成时间 range as start / end, and app_id 0 (no box):
// CITE 6458_97f81d16d5.js @8468 x=(0,i._)((0,r._)({},l),{time_seletor:3,order_refund_status:n,product_id:o,order_id:a,auhtor_info:d,order_type:3===Number(null==t?void 0:t.role_type)?2:1,start:(null==f?void 0:f[0])?u()(f[0]).format(b):"",end:(null==f?void 0:f[1])?u()(f[1]).format(b):"",app_id:g});(null==t?void 0:t.pageType)&&(null=
// CITE 6458_97f81d16d5.js @9823 label:"\u9000\u6B3E\u5B8C\u6210\u65F6\u95F4",name:"range_time",children:(0,o.jsx)(_,{allowClear:!1,format:b,placeholder:
// The financial page mounts this tab with role_type 2 (so order_type 1) and its page type, so the 订单明细 page's tab asks order_type 1 and the 服务费 page's asks 2:
// CITE 887_8c5cac7f70.js @40651 t===s.eH.REFUND?(0,i.jsx)("div",{className:l.Z.content,children:(0,o.createElement)(x.Z,(0,r._)((0,a._)({},b),{role_type:2,key:n}))}):(0,i.jsxs)("div",{className:l.Z.content,children:[e===s.DZ.ORDER&&(0,o.createElement)(d,(0,r._)((0,a._)({},b),{key:n})),e===s.DZ.SERVICE&&(0,o.createElement)(p,(0,r._
// CITE 887_8c5cac7f70.js @33051 (0,a.jsx)(i.ZP,{pageType:e.pageType,role_type:2,exportJumpUrl:e.exportJumpUrl,forFinancial:!0})]}),(0,a.jsx)(o.Z,{emptyList:e.emptyTable})]})})}},301144:function(e,t,n){"use strict";var a=n("477644"),
// The form's default range is the moment now and the same moment seven days earlier; this command asks WHOLE Beijing days instead (start 00:00:00 of --start, end
// 23:59:59 of --end, default the seven days before today up to today) — a deliberate difference, said in the help:
// CITE 6458_97f81d16d5.js @8886 c.setFieldsValue({time_seletor:2,order_refund_status:0,range_time:[u()().subtract(7,"days"),u()()],product_id:null!==(n=null===(e=(0,v.ZP)())||void 0===e?void 0:e.product_id)&&void 0!==n?n:"",order_id:"",auhtor_info:""})},[c]),Z=(0,a.useCallback)(()=>{var e;if
// Paging: the table pages by the store (page, page_size 20; the table has no size changer):
// CITE 887_8c5cac7f70.js @29381 g=(0,o.useCallback)(e=>{var{page:t,pageSize:n=20}=e;b((0,r._)((0,a._)({},h),{page:t,page_size:n}))},[h,b]),y=(0,o.useCallback)(e=>{var t=null,n="";switch(Number
//
// THE ANSWER as the store reads it: `data` the rows and `total` the count the table pages by:
// CITE 6458_97f81d16d5.js @14068 o={list:(null==r?void 0:r.data)||[],total:(null==r?void 0:r.total)||0};e.setState({loading:!1,productData:o})})()})),s=e=>{var{children:n}=e,{ContextProvider:t}=(0,a.useStore)(u);return(0,o.jsxs)(t,{c
// So: `data` must be a list and `total` a count (a missing list is never "no refunds"); a total BELOW the rows read is not refused (several 百应 endpoints answer 0 next
// to rows) but the listing is then reported not complete (readList: totalExceeded). Identical rows on two pages are listed as duplicates.
//
// THE ROW as the table reads it: order_id; product_name, pre_sell (预售), product_id; refund_amount (用户退款金额) and total_return_shop_commission (应返还商家佣金), both
// drawn as value / 100 yuan — so in 分; refund_status (1 退款进行中, 2 退款完成, 3 退款失败, the page's map; 0 is the filter's ALL); refund_start_time and
// refund_complete_time (退款发起 / 退款完成):
// CITE 887_8c5cac7f70.js @30804 dataIndex:"refund_amount",render:(e,t)=>(0,i.jsx)("div",{className:x.Z.commonNum,children:(0,i.jsx)(m.Z,{customStyleClass:"formatNumber",value:Number((null==t?void 0:t.refund_amount)/100),type:m.w.AMOUNT})})},{width:140,title:"\u5E94\u8FD4\u8FD8\u5546\u5BB6\u4F63\u91D1",align:"right",dataIndex:"tota
// CITE 887_8c5cac7f70.js @31385 dataIndex:"refund_status",render(e){var t=y(e);return(0,i.jsxs)("div",{className:x.Z.status,children:[(0,i.jsx)("span",{className:x.Z.dot,style:{backgroundColor:t.markColor}}),(0,i.jsx)("span",{children:t.text})]})}},{width:250,title:"\u4ED8\u6B3E\u65F6\u95F4",align:"left",render:(e,t)=>(0,i.jsxs)("
// CITE 887_8c5cac7f70.js @31853 refund_start_time]}),(0,i.jsxs)("div",{children:[(0,i.jsx)("span",{className:"time-item-des",children:"\u9000\u6B3E\u5B8C\u6210\uFF1A"}),null==t?void 0:t.refund_complete_time]})]})}],dataSource:f.list
// CITE 6458_97f81d16d5.js @14379 REFUND_FAIL=3]="REFUND_FAIL",r[r.ALL=0]="ALL",r[r.REFUNDING=1]="REFUNDING",r[r.REFUND_COMPLETE=2]="REFUND_COMPLETE",r)},400847:function(e,n,t){"use strict";t.d(n,{OZ:function(){return a},RV:function()
// Required on every row (finance-common.mjs checkFinanceRows): order_id and the two amounts the page divides; the rest is read null-safely by the page and is null here
// when absent. The 达人信息 filter (a creator's nickname or uid) is not offered.
//
// 百应 signs most requests in the page; whether this endpoint answers an unsigned request over HTTP has not been tried (its sibling getShopOrderList of the same page did
// answer over HTTP, 2026-09-29, once): an empty 200 is reported as SCHEMA_MISMATCH, never as no data.

import { readJson, readList, totalField, LIST_OPTIONS, listOptions, beijingDate } from '../../read.mjs';
import { LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../../list-output.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { nameOf, sent } from './data-common.mjs';
import { rowHash } from './plans-common.mjs';
import { FINANCE_PAGE, choice, dayEnd, dayStart, dayWindow, financeRows, idFilter, orderIdText, timeOf } from './finance-common.mjs';

export const PATH = '/api/order/settle/refund/list';
/** The table's page size (it has no size changer). */
export const PAGE_SIZE = 20;
/** order_type of the two pages that show this tab: 订单明细 (1) and 服务费 (2). */
export const VIEWS = Object.freeze({ orders: '1', 'service-fees': '2' });
export const VIEW_LABELS = Object.freeze({ orders: '订单明细 › 结算后退款订单', 'service-fees': '服务费 › 结算后退款订单' });
/** The page's refund status map. */
export const REFUND_STATUS_NAMES = Object.freeze({ 1: '退款进行中', 2: '退款完成', 3: '退款失败' });
/** The amounts the page divides by 100 (required on every row). */
const COMPUTED = Object.freeze(['refund_amount', 'total_return_shop_commission']);

export const options = {
    view: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, product: { type: 'string' }, order: { type: 'string' },
    limit: LIST_OPTIONS.limit, 'max-pages': LIST_OPTIONS['max-pages'], raw: LIST_OPTIONS.raw, ...LIST_OUTPUT_OPTIONS,
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin settle-refunds — 数据 › 财务: orders refunded after settlement (结算后退款订单) and the commission returned to the shop (read only)

  --view <v>           orders (default: the 订单明细 page's tab, order_type 1) | service-fees (the 服务费 page's tab, order_type 2)
  --start <date>       first day of the refund completion time (退款完成时间), YYYY-MM-DD, Beijing time (default: 7 days before --end)
  --end <date>         last day (default: today)
  --product <id>       only this product (the page's 商品ID box)
  --order <id>         only this order (the page's 订单ID box)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50; ${PAGE_SIZE} rows a request: the table's size)
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Rows: orderId, productId, productName, preSell, refundAmount (用户退款金额) and totalReturnShopCommission (应返还商家佣金) — integers in 分 (the page draws
value / 100 as yuan) passed on as sent —, refundStatus with refundStatusName (1 退款进行中, 2 退款完成, 3 退款失败: the page's map; another code keeps
refundStatusName null), refundStartTime and refundCompleteTime. The window is the refund completion time, whole Beijing days (the page's own default is the
moment now and the same moment seven days earlier). An empty result means "no order of this view was refunded after settlement in the window".
EVIDENCE: grade B — the request, the answer and the row are what the page's own code builds and reads; the tab was never captured and no answer has been
seen. A row without order_id or one of the two amounts, or an answer without its list or total, is SCHEMA_MISMATCH. Not verified: everything about a real
answer, the 服务费 view, filters, paging past the first page, and the HTTP form (an empty 200 is reported as SCHEMA_MISMATCH, never as no data).
`;

/** One refund row as projected. */
export function refundRow(r) {
    return {
        orderId: orderIdText(r.order_id),
        productId: sent(r.product_id),
        productName: sent(r.product_name),
        preSell: sent(r.pre_sell),
        refundAmount: sent(r.refund_amount),
        totalReturnShopCommission: sent(r.total_return_shop_commission),
        refundStatus: sent(r.refund_status),
        refundStatusName: nameOf(REFUND_STATUS_NAMES, r.refund_status),
        refundStartTime: timeOf(r.refund_start_time),
        refundCompleteTime: timeOf(r.refund_complete_time),
    };
}

/** One answer: the rows (checked) and the total. */
export function refundPage(json, what) {
    return { list: financeRows(json, 'data', what, { computed: COMPUTED }), total: totalField(json, 'total', what) };
}

/** The query of one request, in the store's key order. */
export function refundQuery({ window, orderType, productId = '', orderId = '', page }) {
    return {
        time_seletor: '3', start: dayStart(window.start), end: dayEnd(window.end), order_refund_status: '0', product_id: productId, order_id: orderId,
        auhtor_info: '', order_type: orderType, page: String(page), page_size: String(PAGE_SIZE), app_id: '0',
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    // --- usage checks: everything is decided before any transport exists ---
    const view = choice(opts, 'view', VIEWS, 'orders');
    const window = dayWindow(opts, { today: beijingDate(0, (ctx.now ?? Date.now)()) });
    const productId = idFilter(opts, 'product') ?? '';
    const orderId = idFilter(opts, 'order') ?? '';
    const paging = listOptions(opts, { defaultPageSize: PAGE_SIZE, maxPageSize: PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '百应结算后退款订单', ...paging, firstPage: 1,
            readPage: async (page) => {
                const what = `结算后退款订单 page ${page}`;
                const request = buildRequest({ site, path: PATH, query: refundQuery({ window, orderType: VIEWS[view], productId, orderId, page }) });
                return refundPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: rowHash,
            project: opts.raw ? null : refundRow,
        });
        return {
            result: {
                site: site.id, command: 'settle-refunds', page: FINANCE_PAGE, view, label: VIEW_LABELS[view], window: { ...window, of: '退款完成时间 (refund completion time)' },
                filters: { order_type: VIEWS[view], ...(productId ? { product_id: productId } : {}), ...(orderId ? { order_id: orderId } : {}) },
                units: { amounts: 'fen (分)' }, evidence: 'B (page code only; never captured)', ...list,
            },
        };
    } finally {
        t.close();
    }
}
