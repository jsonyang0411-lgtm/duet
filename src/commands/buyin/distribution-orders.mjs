// `buyin distribution-orders`: the 分销订单 page of 数据 › 财务 — the shop's orders that came through 抖客 distribution (直推 / 跨播 / 会员绑定 / 直播预约 / 抖客红包), with the
// order amount the commission is computed on, the rates, the technical service fee and the promotion fee the shop pays out (function BY-14).
//
// EVIDENCE GRADE B FOR THE REQUEST, THE ANSWER AND THE ROW (see finance-common.mjs): the page was never opened while a capture ran; no answer has been seen.
//
// THE REQUEST: GET /api/distribution/order/list. The page's list component (role Shop by default: the financial page mounts it without a role) starts from the
// default query of its role and tab — time_type (Pay 1 for 全部订单, Settle 2 for 分次结算订单), order_status All 0, settle_type All 0, the time range (the moment now and
// seven days earlier), query_order_type, buyer_app_id "" — turns the range into start_time / end_time ("YYYY-MM-DD HH:mm:ss"), adds page and pageSize (1, 20) and
// writes query_order_type again:
// CITE 6501_b3de233e3d.js @3247 "/api/distribution/order/list"),{params:e}).then(o.DB)})).apply(this,arguments)}function p(e){return h.apply(this,argume
// CITE 6501_b3de233e3d.js @5206 g=(e,t)=>{var n={time_type:t===x.td.ALL?c.Zj.Pay:c.Zj.Settle,order_status:c.DR.All,settle_type:c.mH.All,time:[a()().subtract(7,"days"),a()()]};return(e===c.GD.Inst||e===c.GD.Service)&&(n.ins_distribution_role=e),n.query_order_type=t,n.buyer_app_id="",n},L={title:"\u8BA2\u5355ID",width:116,dataIndex:
// CITE 6501_b3de233e3d.js @5089 w=e=>({start_time:a()(e[0]||"").format("YYYY-MM-DD HH:mm:ss"),end_time:a()(e[1]||"").format("YYYY-MM-DD HH:mm:ss")}),g=(e,t)=>{var n={time_type:t===x.td.ALL?c.Z
// CITE 887_8c5cac7f70.js @26935 h={page:1,pageSize:20},f={order_list:[],total:0};t.Z=l.memo(e=>{var t,{role:n=m.GD.Shop,emptyTable:b,exportJumpUrl:g,query_order_type:y=p.td.ALL}=e,v=(0,l.useMemo)(()=>(0,u.tB)(n,y),[]),[Z,w]=(0,l.useState)((0,r._)({},v)),[j,k]=(0,l.useState)(!1),[N,I]=(0,l.useState)(h),[C,T]=(0,l.useState)(f),A=(0,
// CITE 887_8c5cac7f70.js @27351 (Object.assign(Z,(0,u.Lf)(Z.time)),delete Z.time),(0,m.Fw)((0,i._)((0,r._)({},Z,N),{query_order_type:y})).then(e=>{var t;T(e.data),k((null===(t=e.data)||void 0===t?void 0:t.total)===0)}).catch(()=>{T(f),k(!0)})},[Z,N,y]),S=()=>{var e,t,n=(null===(e=A.current)|
// CITE 887_8c5cac7f70.js @40977 e===s.DZ.DISTRI&&(0,o.createElement)(m.Z,(0,r._)((0,a._)({},b),{query_order_type:f[t],key:n}))]})});t.Z=b},910469:function(e,t,n){"use strict";var a=n("772322")
// So the first request is: time_type, order_status, settle_type, query_order_type, buyer_app_id (empty), start_time, end_time, page, pageSize. A search merges the
// form's values into the default query (an 订单ID order_id or 商品ID product_info typed in the form goes out after buyer_app_id, an empty box is undefined and is not
// sent) and goes back to page 1. The form's lists (the page's own): 时间维度 time_type Pay 1 支付时间 / Confirm 3 收货时间 / Settle 2 结算时间 / EstimatedSettle 4
// 预估结算时间 (分次结算订单: Settle only); 订单状态 order_status All 0 / Settle 2 已结算 / Pay 1 已付款 / Confirm 4 已收货 / Refund 3 退货退款 (全部订单 only); 结算模式
// settle_type All 0 / DirectIn 1 直推 / Intersect 2 跨播 / Member 3 会员绑定 / LiveAppoint 4 直播预约 / Redpack 5 抖客红包:
// CITE 887_8c5cac7f70.js @25212 (0,r.jsx)(g,{name:"time_type",label:"\u65F6\u95F4\u7EF4\u5EA6",children:(0,r.jsx)(l.ZP,{placeholder:"\u8BF7\u9009\u62E9",children:(o===p.td.ALL?(0,x.hR):(0,x.X5)).map(e=>{var{value:t,name:n}=e;return(0,r.jsx)(y,{value:t,children:n},t)})})}),(0,r.jsx)(g,{label:"\u65F6\u95F4\u5468\u671F",name:"time",c
// CITE 6501_b3de233e3d.js @2838 var u=((d={})[d.All=0]="All",d[d.DirectIn=1]="DirectIn",d[d.Intersect=2]="Intersect",d[d.Member=3]="Member",d[d.LiveAppoint=4]="LiveAppoint",d[d.Redpack=5]="Redpack",d);var m=((l={})[l.Pay=1]="Pay",l[l.Settle=2]="Settle",l[l.Confirm=3]="Confirm",l[l.EstimatedSettle=4]="EstimatedSettle",l);function x
// CITE 6501_b3de233e3d.js @4194 v=[{value:c.DR.All,name:"\u5168\u90E8"},{value:c.DR.Settle,name:"\u5DF2\u7ED3\u7B97"},{value:c.DR.Pay,name:"\u5DF2\u4ED8\u6B3E"},{value:c.DR.Confirm,name:"\u5DF2\u6536\u8D27"},{value:c.DR.Refund,name:"\u9000\u8D27\u9000\u6B3E"}],b=[{value:c.Zj.Pay,name:"\u652F\u4ED8\u65F6\u95F4"},{value:c.Zj.Confirm
// This command asks WHOLE Beijing days (start 00:00:00 of --start, end 23:59:59 of --end; default the seven days before today up to today) where the page's default is
// the moment now and seven days earlier — a deliberate difference, said in the help. The page sends pageSize 20 on its first request; later pages here keep 20 (the
// page's own table has no page size of its own, so what it sends for its page 2 is not established).
//
// THE ANSWER as the component reads it: `data` an object holding `order_list` (the rows) and `total` — anything else is SCHEMA_MISMATCH (a missing list is never "no
// orders"); a total below the rows read is reported (not complete), not refused.
//
// THE ROW — the shop's columns (全部订单 / 分次结算订单): order_id; product_name, product_id, pre_sell (预售), multi_settled (分次结算); settle_type (结算模式, a TEXT the
// column maps: directIn 直推, intersect 跨播, member 会员绑定, live_appoint 直播预约, red_pack 抖客红包); unsettled_code (超时未结算原因); buyer_app_id (下单来源); site_name
// (结算渠道); pay_amount (计佣金额), tech_service_fee (预估技术服务费), estimated_distribor_commission [sic] (预估推广费支出) and real_distributor_commission (结算推广费支出) —
// each drawn as value / 100 yuan, so in 分; commission_rate (佣金率) and distributor_split_rate (分成比例; negative: none) drawn as value / 100 %, so in 1/10000;
// order_status (a number of the page's list above); the times pay_success_time, stage_one_time, stage_two_time, confirm_time, estimated_settle_time, settle_time:
// CITE 6501_b3de233e3d.js @12385 V={[x.td.ALL]:{column:U,scroll:1584},[x.td.MULTI_SETTLE]:{column:W,scroll:895}},q={[c.GD.Inst]:{[x.td.ALL]:{column:H,scroll:1708},[x.td.MULTI_SETTLE]:{column:M,
// CITE 6501_b3de233e3d.js @10746 U=[(0,r._)((0,i._)({},L),{className:"ff-barlow",render:(e,t)=>(0,d.jsx)(d.Fragment,{children:(0,d.jsx)(h.Z,{line:1,content:t.order_id})})}),N,Z,E,T,S("\u7ED3\u7B97\u6E20\u9053"),(0,r._)((0,i._)({},B((0,d.jsxs)("div",{children:["\u8BA1\u4F63\u91D1\u989D",(0,d.jsx)(o.Z,{title:"\u8BA1\u4F63\u91D1\u989D
// CITE 6501_b3de233e3d.js @11455 "tech_service_fee")),{className:"ff-barlow"}),(0,r._)((0,i._)({},B("\u9884\u4F30\u63A8\u5E7F\u8D39\u652F\u51FA","estimated_distribor_commission")),{className:"ff-barlow"}),(0,r._)((0,i._)({},B("\u7ED3\u7B97\u63A8\u5E7F\u8D39\u652F\u51FA","real_distributor_commission")),{className:"ff-barlow"}),A,(0,
// CITE 6501_b3de233e3d.js @12040 W=[(0,r._)((0,i._)({},L),{className:"ff-barlow",render:(e,t)=>(0,d.jsx)(d.Fragment,{children:(0,d.jsx)(h.Z,{line:1,content:t.order_id})})}),N,Z,S("\u7ED3\u7B97\u6E20\u9053"),(0,r._)((0,i._)({},B("\u7ED3\u7B97\u63A8\u5E7F\u8D39\u652F\u51FA","real_distributor_commission")),{className:"ff-barlow"}),(0,
// CITE 6501_b3de233e3d.js @6456 B=(e,t)=>({title:e,width:136,dataIndex:t,align:"right",render:e=>(0,d.jsxs)("div",{children:["\xa5",(0,u.Kr)(e/100)]})}),k={title:"\u63A8\u5E7F\u8D39\u7387",wid
// CITE 6501_b3de233e3d.js @6623 dataIndex:"commission_rate",render(e,t){var n=Number(t.distributor_split_rate)>=0;return(0,d.jsxs)(d.Fragment,{children:[(0,d.jsxs)("div",{children:["\u4F63\u91D1\u7387:",t.commission_rate/100,"%"]}),(0,d.jsxs)("div",{children:["\u5206\u6210\u6BD4\u4F8B:","".concat(n?"".concat(t.distributor_split_ra
// CITE 6501_b3de233e3d.js @5831 dataIndex:"settle_type",render(e){var t=y.filter(t=>t.type===e)[0]||{};return(0,d.jsx)("span",{children:t.name||"-"})}},S=e=>({title:e,width:124,dataIndex:"site
// CITE 6501_b3de233e3d.js @4710 y=[{value:c.mH.All,name:"\u5168\u90E8",type:""},{value:c.mH.DirectIn,name:"\u76F4\u63A8",type:"directIn"},{value:c.mH.Intersect,name:"\u8DE8\u64AD",type:"intersect"},{value:c.mH.Member,name:"\u4F1A\u5458\u7ED1\u5B9A",type:"member"},{value:c.mH.LiveAppoint,name:"\u76F4\u64AD\u9884\u7EA6",type:"live_a
// CITE 6501_b3de233e3d.js @7211 var{pre_sell:n,pay_success_time:i,stage_one_time:r,stage_two_time:l,settle_time:a,confirm_time:o,estimated_settle_time:s}=t;return n?(0,d.jsxs)(d.Fragment,{children:[(0,d.jsxs)("div",{children:["\u5B9
// Required on every row: order_id and the columns the tab computes with — 全部订单: pay_amount, commission_rate, tech_service_fee, estimated_distribor_commission,
// real_distributor_commission; 分次结算订单: real_distributor_commission. buyer_app_id is left out of the projection (--raw keeps it).
//
// 百应 signs most requests in the page; the HTTP form of this endpoint has not been tried: an empty 200 is reported as SCHEMA_MISMATCH, never as no data.

import { objectField, readJson, readList, totalField, LIST_OPTIONS, listOptions, beijingDate } from '../../read.mjs';
import { LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../../list-output.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { nameOf, sent } from './data-common.mjs';
import { rowHash } from './plans-common.mjs';
import { FINANCE_PAGE, TABS, TAB_LABELS, choice, dayEnd, dayStart, dayWindow, financeRows, idFilter, orderIdText, timeOf } from './finance-common.mjs';

export const PATH = '/api/distribution/order/list';
export const PAGE_SIZE = 20;
/** 时间维度 (time_type), the page's Zj enum. 分次结算订单 offers settle only. */
export const TIME_TYPES = Object.freeze({ pay: '1', settle: '2', confirm: '3', 'estimated-settle': '4' });
/** 订单状态 (order_status), the page's DR enum; 全部订单 only. */
export const STATUSES = Object.freeze({ all: '0', paid: '1', settled: '2', refunded: '3', received: '4' });
/** The names of an order_status code (the page's list). */
export const STATUS_NAMES = Object.freeze({ 1: '已付款', 2: '已结算', 3: '退货退款', 4: '已收货' });
/** 结算模式 (settle_type) as a filter, the page's mH enum. */
export const SETTLE_TYPES = Object.freeze({ all: '0', direct: '1', intersect: '2', member: '3', 'live-appoint': '4', 'red-pack': '5' });
/** The names of a row's settle_type text (the column's map). */
export const SETTLE_TYPE_NAMES = Object.freeze({ directIn: '直推', intersect: '跨播', member: '会员绑定', live_appoint: '直播预约', red_pack: '抖客红包' });
/** The columns each tab computes with (required on every row). */
const COMPUTED = Object.freeze({
    all: ['pay_amount', 'commission_rate', 'tech_service_fee', 'estimated_distribor_commission', 'real_distributor_commission'],
    'multi-settle': ['real_distributor_commission'],
});

export const options = {
    tab: { type: 'string' }, 'time-type': { type: 'string' }, status: { type: 'string' }, 'settle-type': { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, product: { type: 'string' }, order: { type: 'string' },
    limit: LIST_OPTIONS.limit, 'max-pages': LIST_OPTIONS['max-pages'], raw: LIST_OPTIONS.raw, ...LIST_OUTPUT_OPTIONS,
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin distribution-orders — 数据 › 财务 › 分销订单: orders sold through 抖客 distribution and the promotion fee the shop pays (read only)

  --tab <t>            all (default: 全部订单, query_order_type 0) | multi-settle (分次结算订单, query_order_type 1)
  --time-type <t>      what the window is about: pay (default of all) | confirm | settle (the only one of multi-settle) | estimated-settle
  --status <s>         all (default) | paid | settled | received | refunded — the 订单状态 box (tab all only)
  --settle-type <s>    all (default) | direct | intersect | member | live-appoint | red-pack — the 结算模式 box
  --start <date>       first day, YYYY-MM-DD, Beijing time (default: 7 days before --end)
  --end <date>         last day (default: today)
  --product <id>       only this product (the 商品ID box, product_info)
  --order <id>         only this order (the 订单ID box)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50; ${PAGE_SIZE} rows a request: what the page sends)
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Rows (the shop's view): orderId, productId, productName, preSell, multiSettled, settleType with settleTypeName (直推 / 跨播 / 会员绑定 / 直播预约 / 抖客红包: the
page's map), unsettledCode, siteName (结算渠道), payAmount (计佣金额), techServiceFee, estimatedDistributorCommission and realDistributorCommission —
integers in 分 (the page draws value / 100 as yuan) passed on as sent —, commissionRate and distributorSplitRate (1/10000: the page draws value / 100 as %;
a negative split rate is "none"), orderStatus with orderStatusName (1 已付款, 2 已结算, 3 退货退款, 4 已收货), and the times payTime, stageOneTime,
stageTwoTime, confirmTime, estimatedSettleTime, settleTime. The buyer's app (下单来源) is left out (--raw keeps it). The window is whole Beijing days of the
chosen time type (the page's own default is the moment now and seven days earlier). An empty result means "no distribution order in the window".
EVIDENCE: grade B — the request, the answer and the row are what the page's own code builds and reads; the page was never captured and no answer has been
seen. A row without order_id or one of the columns the tab computes with, or an answer without data.order_list or data.total, is SCHEMA_MISMATCH. Not
verified: everything about a real answer, the filters, paging past the first page (what the page itself sends for its page 2 is not established), and the
HTTP form (an empty 200 is reported as SCHEMA_MISMATCH, never as no data).
`;

/** One row as projected (the columns of both tabs; a column the tab does not have is null). */
export function distributionRow(r) {
    return {
        orderId: orderIdText(r.order_id),
        productId: sent(r.product_id),
        productName: sent(r.product_name),
        preSell: sent(r.pre_sell),
        multiSettled: sent(r.multi_settled),
        settleType: r.settle_type === '' ? null : sent(r.settle_type),
        settleTypeName: nameOf(SETTLE_TYPE_NAMES, r.settle_type),
        unsettledCode: r.unsettled_code === '' ? null : sent(r.unsettled_code),
        siteName: sent(r.site_name),
        payAmount: sent(r.pay_amount),
        commissionRate: sent(r.commission_rate),
        distributorSplitRate: sent(r.distributor_split_rate),
        techServiceFee: sent(r.tech_service_fee),
        estimatedDistributorCommission: sent(r.estimated_distribor_commission),
        realDistributorCommission: sent(r.real_distributor_commission),
        orderStatus: sent(r.order_status),
        orderStatusName: nameOf(STATUS_NAMES, r.order_status),
        payTime: timeOf(r.pay_success_time),
        stageOneTime: timeOf(r.stage_one_time),
        stageTwoTime: timeOf(r.stage_two_time),
        confirmTime: timeOf(r.confirm_time),
        estimatedSettleTime: timeOf(r.estimated_settle_time),
        settleTime: timeOf(r.settle_time),
    };
}

/** One answer of a tab: data.order_list (checked) and data.total. */
export function distributionPage(json, what, tab) {
    const data = objectField(json, 'data', what);
    return { list: financeRows(data, 'order_list', what, { computed: COMPUTED[tab] }), total: totalField(data, 'total', what) };
}

/** The query of one request, in the page's key order (see the header). */
export function distributionQuery({ tab, page, window, timeType, status, settleType, orderId, productInfo }) {
    return {
        time_type: timeType, order_status: status, settle_type: settleType, query_order_type: TABS[tab], buyer_app_id: '',
        ...(orderId ? { order_id: orderId } : {}), ...(productInfo ? { product_info: productInfo } : {}),
        start_time: dayStart(window.start), end_time: dayEnd(window.end), page: String(page), pageSize: String(PAGE_SIZE),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    // --- usage checks: everything is decided before any transport exists ---
    const tab = choice(opts, 'tab', TABS, 'all');
    if (tab === 'multi-settle') {
        if (opts.status !== undefined) throw usageError('--status applies to --tab all only (the 分次结算订单 form has no such box)');
        if (opts['time-type'] !== undefined && opts['time-type'] !== 'settle') throw usageError('--tab multi-settle has one time type: settle (结算时间)');
    }
    const timeType = choice(opts, 'time-type', TIME_TYPES, tab === 'all' ? 'pay' : 'settle');
    const status = choice(opts, 'status', STATUSES, 'all');
    const settleType = choice(opts, 'settle-type', SETTLE_TYPES, 'all');
    const window = dayWindow(opts, { today: beijingDate(0, (ctx.now ?? Date.now)()) });
    const orderId = idFilter(opts, 'order');
    const productInfo = idFilter(opts, 'product');
    const paging = listOptions(opts, { defaultPageSize: PAGE_SIZE, maxPageSize: PAGE_SIZE });
    const queryOf = (page) => distributionQuery({
        tab, page, window, timeType: TIME_TYPES[timeType], status: STATUSES[status], settleType: SETTLE_TYPES[settleType], orderId, productInfo,
    });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: `百应分销订单 ${tab}`, ...paging, firstPage: 1,
            readPage: async (page) => {
                const what = `分销订单 ${tab} page ${page}`;
                return distributionPage(await readJson(t, site, buildRequest({ site, path: PATH, query: queryOf(page) }), { what }), what, tab);
            },
            // 全部订单 is keyed by order_id (the table's row key); 分次结算订单 has no row key (an order settles more than once): identical rows count as repeated
            rowKey: tab === 'all' ? (r) => orderIdText(r.order_id) : rowHash,
            project: opts.raw ? null : distributionRow,
        });
        const { page, pageSize, start_time: from, end_time: to, ...filters } = queryOf(1);
        return {
            result: {
                site: site.id, command: 'distribution-orders', page: FINANCE_PAGE, tab, label: `分销订单 › ${TAB_LABELS[tab]}`, window: { ...window, timeType }, filters,
                units: { amounts: 'fen (分)', rates: '1/10000' }, evidence: 'B (page code only; never captured)', ...list,
            },
        };
    } finally {
        t.close();
    }
}
