// `buyin service-fees`: the 服务费 page of 数据 › 财务 — the shop's orders on which it pays a 招商服务费 (the service fee of an institution / captain whose activity the
// order came through), with the estimated and the settled fee (function BY-14). Its third tab, 结算后退款订单, is `buyin settle-refunds --view service-fees`.
//
// EVIDENCE GRADE B FOR THE REQUEST, THE ANSWER AND THE ROW (see finance-common.mjs): the page was never opened while a capture ran; no answer has been seen.
//
// THE REQUEST: GET /api/common/service/fee/list, sent by the page's shared table with the table's paging (page, and the size under the name page_size), then the search
// form's query, then the table's extraQuery (the window, activity_id — undefined unless the page was opened from an activity, so not sent — and query_order_type):
// CITE 6338_f7fae174cb.js @6122 function l(e){return(0,i.U2)("".concat(n.pB2,"/api/common/service/fee/list"),{params:e}).then(i.DB)}function s(e){return(0,i.U2)("".concat(n.pB2,"/api/common/se
// CITE 887_8c5cac7f70.js @37836 req:Z.JI,needReqCallBack:!0,reqCallBack:K,extraQuery:{start_time:d()(W[0]?W[0]:"").format(T),end_time:d()(W[1]?W[1]:"").format(T),activity_id:R,query_order_type:e},columns:X({className:"ff-barlow"}),formRef:A,locale:{emptyText:(0,i.jsxs)("div",{className:"table-empty-tip",children:[(0,i.jsx)("img",{
// CITE 6174_c002a1f1ff.js @12103 u=(0,i._)((0,a._)((0,i._)({},n),{page:r,[m]:o}),l,d,f);e.req(u).then(e=>{var n=h&&h.list?c(e,h.list):e.data,o=h&&h.total?c(e,h.total):e.total;P((0,a._)((0,i._)({},I,t),{total:o,current:r})),S(n),R(null==e?void 0:e.total),b&&g&&g(e)}).finally(()=>{Z(!1),e.reqCa
// The form's query is its registered fields' values in their order — 时间筛选 search_type, 订单状态 order_status (tab 全部订单 only), 订单ID order_id, 下单来源
// buyer_app_id (全部订单 only), 商品ID product_id, 合作者类型 order_type (全部订单 only) — with undefined values and empty texts left out:
// CITE 9565_a5a0b44ecd.js @4985 B=e=>{var o=e;return o=b?o||E.current:o||U.getFieldsValue(),(0,d.ms)((0,d.RV)(o,void 0))},O=()=>{if(Z){Z(U,()=>{if(null==a?void 0:a.current){var e;null==a||null===(e=a.current)||void 0===e||e.reset(B(
// CITE 6458_97f81d16d5.js @14634 i=(e,n)=>"object"!=typeof e?e:Object.keys(e).reduce((t,r)=>(e[r]!==n&&(t[r]=e[r]),t),{}),o=e=>Object.keys(e).reduce((n,t)=>{if("string"==typeof e[t]){var i=(0,r.fy)(e[t]);i&&(n[t]=i)}else n[t]=e[t];return n},{}),a=(e,n)=>{for(var t=[],r=[...e];r.length;)t.push(r.splice(0,n));return t}},987758:functi
// CITE 887_8c5cac7f70.js @35620 initialValues:{search_type:D,order_status:"0",order_id:"",buyer_app_id:"",productId:z,order_type:L},customButtonRender:e=>{var{functionButtons:t}=e;return(0,i.jsxs)("div",{className:"custom-button-wra
// CITE 887_8c5cac7f70.js @33859 searchType:D=e===k.td.ALL?"pay":"settle",orderType:L=v.mr.ALL}=S,E=decodeURIComponent(S.date||""),R=S.id,O=e===k.td.ALL?{order_status:"0",search_type:"pay",order_id:"",product_id:"",order_type:v.mr.AL
// So the first request of 全部订单 is: page 1, page_size 20, search_type pay, order_status 0, order_type 0, start_time, end_time, query_order_type 0; of 分次结算订单:
// page 1, page_size 20, search_type settle, start_time, end_time, query_order_type 1. An order id / product id typed in the form goes out after order_status / before
// order_type, in the form's order. The words of the boxes (the page's lists): search_type pay 付款时间 / confirm 收货时间 / estimated_settle 预估结算时间 / settle 结算时间
// (分次结算订单: settle only); order_status "0" 全部 / "1" 已付款 / "2" 退货退款 / "3" 已结算 / "4" 已收货; order_type "0" 全部 / "1" 达人 / "2" 团长:
// CITE 6338_f7fae174cb.js @28349 l=[{text:"\u5168\u90E8",value:"0"},{text:"\u5DF2\u4ED8\u6B3E",value:"1"},{text:"\u9000\u8D27\u9000\u6B3E",value:"2"},{text:"\u5DF2\u7ED3\u7B97",value:"3"},{text:"\u5DF2\u6536\u8D27",value:"4"}],s=[{text:"\u4ED8\u6B3E\u65F6\u95F4",value:"pay"},{text:"\u6536\u8D27\u65F6\u95F4",value:"confirm"},{text:"
// CITE 6338_f7fae174cb.js @29025 ALL="0",i.AUTHOR="1",i.SECOND_COLONEL="2",i)}}]);
// The window: the page starts with the seven days before today from 00:00:00 up to today 23:59:59, and refuses a range of more than 90 days (and dates more than a year
// back cannot be picked: the date picker's disabledDate is "before the moment a year ago", the date library's calendar year); this command keeps both limits (a
// usage error), the year counted as the calendar year (finance-common.mjs yearBefore):
// CITE 6338_f7fae174cb.js @28840 o="YYYY-MM-DD HH:mm:ss",c=90;n()().subtract(7,"days"),n()();var u=e=>e&&e<n()().subtract(1,"year")},491707:function(e,r,t){"use strict";t.d(r,{mr:function(){ret
// CITE 887_8c5cac7f70.js @34179 d()().subtract(7,"days").startOf("day"),d()().endOf("day")]),H=o.useCallback(e=>{var t,n;if(e&&e.length?(t=d()(e[0]),n=d()(e[1])):(t=d()().subtract(7,"days"),n=d()()),n.diff(t,"days",!0)>90){c.ZP.warn
// The table's sizes are 10 / 20 / 50 / 100 (default 20; the shared table's pagination):
// CITE 6174_c002a1f1ff.js @11283 m={current:1,total:0,pageSize:20,defaultPageSize:20,pageSizeOptions:["10","20","50","100"],showSizeChanger:!0,showTotal:e=>"\u5171".concat(e,"\u6761\u6570\u636E")},u={};t.Z=l.forwardRef(function(e,t){
//
// THE ANSWER as the table reads it: `data` the rows and `total` the count beside it. A total below the rows read is reported (not complete), not refused.
//
// THE ROW — the merchant's columns (the page shows the shop's view: 出单机构 and 服务费支出, the fee the shop pays), 全部订单 and 分次结算订单:
// CITE 887_8c5cac7f70.js @35248 X=e===k.td.ALL?g.MN:g.b4;return(0,i.jsxs)("div",{children:[(0,i.jsx)("div",{className:"wrapper",children:(0,i.jsx)(b.ZP,
// CITE 6338_f7fae174cb.js @13550 M=function(){var{className:e}=arguments.length>0&&void 0!==arguments[0]?arguments[0]:{};return[{title:"\u8BA2\u5355ID",dataIndex:"order_id",align:"left",width:180,className:e,render:(r,t)=>(0,i.jsx)(u.Z,{ellipsis:!!e,orderId:r,status:t.order_status,record:t})},{title:"\u5546\u54C1\u4FE1\u606F",key:2
// CITE 6338_f7fae174cb.js @14337 r.product_name.length>10?"".concat(r.product_name.slice(0,10),"..."):r.product_name}),(0,i.jsx)("div",{children:(0,i.jsx)(s.Z,{placement:"bottom",title:r.produc
// CITE 6338_f7fae174cb.js @16809 dataIndex:"pay_amount",align:"right",className:e,width:134,render:(e,r)=>(0,i.jsxs)(i.Fragment,{children:["\xa5",l().flowRight(a.xI,a.ZI)(Number(r.pay_amount)/100)]})},{title:"\u670D\u52A1\u8D39\u7387",className:e,dataIndex:"service_rate",render:(e,r)=>(0,i.jsxs)("div",{children:[r.service_rate,"%"]
// CITE 6338_f7fae174cb.js @17201 dataIndex:"estimated_service_fee",render:(e,r)=>(0,i.jsxs)(i.Fragment,{children:["\xa5",l().flowRight(a.xI,a.ZI)(Number(r.estimated_service_fee)/100)]}),align:"right",width:134},{title:"\u5B9E\u9645\u670D\u52A1\u8D39\u652F\u51FA",className:e,width:160,dataInde
// CITE 6338_f7fae174cb.js @17453 dataIndex:"real_service_fee",render:(e,r)=>"0"!==r.real_service_fee?(0,i.jsxs)(i.Fragment,{children:["\xa5",l().flowRight(a.xI,a.ZI)(Number(r.real_service_fee)/100)]}):"-",align:"right"},{title:"\u8BA2\u5355\u7C7B\u578B"
// CITE 6338_f7fae174cb.js @16576 dataIndex:"institution_name",align:"left",width:144,render:(r,t)=>(0,i.jsx)("div",{className:"line-clamp-hidden-2",children:e?(0,i.jsx)(j.Z,{line:1,content:t.institution_name}):t.institution_name})},{
// CITE 6338_f7fae174cb.js @27328 pay_succ_time:h,estimated_settle_time:_}=r,m=[["\u4ED8\u6B3E",h],["\u6536\u8D27",x],["\u9884\u8BA1\u7ED3\u7B97\u65E5\u671F",_],["\u7ED3\u7B97",g]];return o&&(m=[["\u5B9A\u91D1",c],["\u5C3E\u6B3E",u],["\u6536\u8D27",x],["\u9884\u8BA1\u7ED3\u7B97\u65E5\u671F",_],["\u7ED3\u7B97",g]]),(0,s.jsx)("div",(0
// CITE 6338_f7fae174cb.js @20517 dataIndex:"real_service_fee",width:180,className:e,render:(e,r)=>"0"!==r.real_service_fee?(0,i.jsxs)(i.Fragment,{children:["\xa5",l().flowRight(a.xI,a.ZI)(Number(r.real_service_fee)/100)]}):"-",align:"right"},{title:"\u7ED3\u7B97
// The amounts pay_amount, estimated_service_fee and real_service_fee are drawn as value / 100 yuan (分; real_service_fee "0" is shown as "-": not settled yet);
// service_rate is shown with a "%" after it as sent; order_status is a display text (已支付 / 退货退款 / 已结算 / 已收货 / 售后中: the order cell's own map). Required on every
// row: order_id, product_name (the page calls .length on it), and the amounts the tab divides — 全部订单: pay_amount, estimated_service_fee, real_service_fee;
// 分次结算订单: real_service_fee. buyer_app_id (下单来源) and product_img are left out of the projection (--raw keeps them).
//
// 百应 signs most requests in the page; the HTTP form of this endpoint has not been tried: an empty 200 is reported as SCHEMA_MISMATCH, never as no data.

import { readJson, readList, totalField, LIST_OPTIONS, listOptions, beijingDate } from '../../read.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { sent } from './data-common.mjs';
import { rowHash } from './plans-common.mjs';
import { FINANCE_PAGE, TABS, TAB_LABELS, choice, dayEnd, dayStart, dayWindow, financeRows, idFilter, orderIdText, timeOf, yearBefore } from './finance-common.mjs';

export const PATH = '/api/common/service/fee/list';
/** 时间筛选 (search_type): the words of the page's list. 分次结算订单 offers settle only. */
export const TIME_TYPES = Object.freeze({ pay: 'pay', confirm: 'confirm', 'estimated-settle': 'estimated_settle', settle: 'settle' });
/** 订单状态 (order_status), 全部订单 only. */
export const STATUSES = Object.freeze({ all: '0', paid: '1', refunded: '2', settled: '3', received: '4' });
/** 合作者类型 (order_type), 全部订单 only. */
export const PARTNERS = Object.freeze({ all: '0', creator: '1', captain: '2' });
/** The shared table's page sizes. */
export const PAGE_SIZES = Object.freeze([10, 20, 50, 100]);
/** The page's own window limit (days, both ends counted). */
export const MAX_DAYS = 90;
/** The amounts each tab divides by 100 (required on every row). */
const COMPUTED = Object.freeze({ all: ['pay_amount', 'estimated_service_fee', 'real_service_fee'], 'multi-settle': ['real_service_fee'] });

export const options = {
    tab: { type: 'string' }, 'time-type': { type: 'string' }, status: { type: 'string' }, partner: { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, product: { type: 'string' }, order: { type: 'string' },
    ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin service-fees — 数据 › 财务 › 服务费: orders on which the shop pays a 招商服务费 to an institution or captain (read only)

  --tab <t>            all (default: 全部订单, query_order_type 0) | multi-settle (分次结算订单, query_order_type 1)
  --time-type <t>      what the window is about: pay (default of all) | confirm | estimated-settle | settle (the only one of multi-settle)
  --status <s>         all (default) | paid | refunded | settled | received — the 订单状态 box (tab all only)
  --partner <p>        all (default) | creator | captain — the 合作者类型 box (tab all only)
  --start <date>       first day, YYYY-MM-DD, Beijing time (default: 7 days before --end, as the page); at most ${MAX_DAYS} days in all, no more than a
                       year back (the page's own limits)
  --end <date>         last day (default: today)
  --product <id>       only this product (the 商品ID box)
  --order <id>         only this order (the 订单ID box)
  --page-size <n>      rows per request: 10, 20 (default), 50 or 100 — the table's sizes
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50)
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Rows (the shop's view): orderId, orderStatus (the platform's display text), productId, productName, stageOrder (预售), multiSettled, unsettledCode,
institutionName (出单机构), payAmount, estimatedServiceFee and realServiceFee — integers in 分 (the page draws value / 100 as yuan; realServiceFee "0" is
shown as "-": not settled yet) passed on as sent —, serviceRate (shown by the page with "%" after it, as sent), contentType, and the times payTime,
stageOnePayTime, stageTwoPayTime, confirmTime, estimatedSettleTime, settleTime. The buyer's app (下单来源) is left out (--raw keeps it). The window is whole
Beijing days of the chosen time type. An empty result means "no service-fee order of this tab in the window". The result-after-settlement tab is
"buyin settle-refunds --view service-fees".
EVIDENCE: grade B — the request, the answer and the row are what the page's own code builds and reads; the page was never captured and no answer has been
seen. A row without order_id, a text product_name or one of the amounts the tab divides, or an answer without its list or total, is SCHEMA_MISMATCH. Not
verified: everything about a real answer, the filters, page sizes other than 20, paging past the first page, and the HTTP form (an empty 200 is reported as
SCHEMA_MISMATCH, never as no data).
`;

/** One row as projected (the columns of both tabs; a column the tab does not have is null). */
export function serviceFeeRow(r) {
    return {
        orderId: orderIdText(r.order_id),
        orderStatus: sent(r.order_status),
        productId: sent(r.product_id),
        productName: sent(r.product_name),
        stageOrder: sent(r.stage_order),
        multiSettled: sent(r.multi_settled),
        unsettledCode: r.unsettled_code === '' ? null : sent(r.unsettled_code),
        institutionName: sent(r.institution_name),
        payAmount: sent(r.pay_amount),
        serviceRate: sent(r.service_rate),
        estimatedServiceFee: sent(r.estimated_service_fee),
        realServiceFee: sent(r.real_service_fee),
        contentType: sent(r.content_type),
        payTime: timeOf(r.pay_succ_time),
        stageOnePayTime: timeOf(r.stage_one_pay_time),
        stageTwoPayTime: timeOf(r.stage_two_pay_time),
        confirmTime: timeOf(r.confirm_time),
        estimatedSettleTime: timeOf(r.estimated_settle_time),
        settleTime: timeOf(r.settle_time),
    };
}

/** One answer of a tab: the rows (checked) and the total. */
export function serviceFeePage(json, what, tab) {
    return { list: financeRows(json, 'data', what, { computed: COMPUTED[tab], texts: ['product_name'] }), total: totalField(json, 'total', what) };
}

/**
 * The query of one request, in the order the shared table builds it: page, page_size, the form's non-empty fields in the form's order (the tab's own boxes only:
 * 分次结算订单 has no status or partner box), then the window and query_order_type.
 */
export function serviceFeeQuery({ tab, page, pageSize, window, searchType, status, partner, orderId, productId }) {
    // the form's fields as the page holds them: an untyped 订单ID and the 下单来源 select start as "" (initialValues), an untyped 商品ID as undefined — the search query
    // leaves both out (RV drops undefined, ms drops empty texts), so they never reach the request
    const form = tab === 'all'
        ? { search_type: searchType, order_status: status, order_id: orderId ?? '', buyer_app_id: '', product_id: productId, order_type: partner }
        : { search_type: searchType, order_id: orderId ?? '', product_id: productId };
    const kept = Object.fromEntries(Object.entries(form).filter(([, v]) => typeof v === 'string' && v.trim() !== ''));
    return { page: String(page), page_size: String(pageSize), ...kept, start_time: dayStart(window.start), end_time: dayEnd(window.end), query_order_type: TABS[tab] };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    // --- usage checks: everything is decided before any transport exists ---
    const tab = choice(opts, 'tab', TABS, 'all');
    if (tab === 'multi-settle') {
        for (const name of ['status', 'partner']) if (opts[name] !== undefined) throw usageError(`--${name} applies to --tab all only (the 分次结算订单 form has no such box)`);
        if (opts['time-type'] !== undefined && opts['time-type'] !== 'settle') throw usageError('--tab multi-settle has one time type: settle (结算时间)');
    }
    const timeType = choice(opts, 'time-type', TIME_TYPES, tab === 'all' ? 'pay' : 'settle');
    const status = tab === 'all' ? STATUSES[choice(opts, 'status', STATUSES, 'all')] : undefined;
    const partner = tab === 'all' ? PARTNERS[choice(opts, 'partner', PARTNERS, 'all')] : undefined;
    const today = beijingDate(0, (ctx.now ?? Date.now)());
    const window = dayWindow(opts, { today, maxDays: MAX_DAYS, earliest: yearBefore(today) });
    const orderId = idFilter(opts, 'order');
    const productId = idFilter(opts, 'product');
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });
    if (!PAGE_SIZES.includes(paging.pageSize)) throw usageError(`--page-size must be ${PAGE_SIZES.join(', ')} (the table's sizes)`);
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: `百应服务费 ${tab}`, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `服务费 ${tab} page ${page}`;
                const query = serviceFeeQuery({ tab, page, pageSize, window, searchType: TIME_TYPES[timeType], status, partner, orderId, productId });
                return serviceFeePage(await readJson(t, site, buildRequest({ site, path: PATH, query }), { what }), what, tab);
            },
            // 全部订单 is keyed by order_id (the table's row key); 分次结算订单 has no row key (an order settles more than once): identical rows count as repeated
            rowKey: tab === 'all' ? (r) => orderIdText(r.order_id) : rowHash,
            project: opts.raw ? null : serviceFeeRow,
        });
        const { page, page_size: size, start_time: from, end_time: to, ...filters } = serviceFeeQuery({ tab, page: 1, pageSize: paging.pageSize, window, searchType: TIME_TYPES[timeType], status, partner, orderId, productId });
        return {
            result: {
                site: site.id, command: 'service-fees', page: FINANCE_PAGE, tab, label: `服务费 › ${TAB_LABELS[tab]}`, window: { ...window, timeType }, filters,
                units: { amounts: 'fen (分)', serviceRate: 'as sent (the page shows it with %)' }, evidence: 'B (page code only; never captured)', ...list,
            },
        };
    } finally {
        t.close();
    }
}
