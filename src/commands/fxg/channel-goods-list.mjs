// `fxg channel-goods-list`: the shop's 渠道品 (channel products) as the 渠道商品管理 page lists them (read only) — which main product each belongs to, whether it is 达人带货 / 专属达人带货 / 商家自卖,
// whether it is on sale, in review or off the shelf, its period, its price and stock flags, what the platform lets be done to it, and its link. It is the read the other channel-goods commands rely on:
// `fxg channel-goods-create` reads a channel product back with it, `-bind`, `-status` and `-delete` read the row's `operations` from it.
//
// EVIDENCE GRADE B. The request is the one the page's own code builds (GET /product/tproduct/list_channel_product with startPage 1, pageSize 10, the filter fields main_product_id / channel_id / status /
// kol_id and the three keys the page adds: adapter_status, need_query_gift_activity, needMainProductStockDetail; see channel-goods-common.mjs for the CITE lines). NOTHING of it was captured on the wire and
// the answer was never seen: the fields this command reads are the ones the page's table and operation code read, and each is checked — a missing or retyped part is SCHEMA_MISMATCH. Pages are counted from 1 as
// the page counts them (startPage 1): that is an inference from the page's code, and a platform that counted from 0 would show as a read that is not complete. min_price / max_price are printed as the platform
// sent them (the page prints them as ¥…, so probably yuan; the unit was never established). start_time / end_time absent or empty mean 长期有效, as the page reads them.
//
// The link (product_url_for_copy || product_url) is the talent-exclusive link of the channel product: it is printed to the terminal and, with --out, written to that file (this tool writes it nowhere else).
// Names and titles are not printed unless --raw.
//
// The page's own code for this request and for what it labels (the CITE lines; the other requests of the flow are cited in channel-goods-common.mjs):
// CITE channel-goods-manage-list.e802c3f2.js @84658 startPage:1,rowClassName:"row-vertical-top",rowKey:"channel_id",fields:(0,ns.ti)(),showingFieldLineCountWhenFolded:2,formatRequest:function(e){e.start_time&&(e.
// CITE channel-goods-manage-list.e802c3f2.js @85098 var n=(0,s._)((0,c._)({},e),{adapter_status:!0,need_query_gift_activity:!0,needMainProductStockDetail:!0});return H.current=n,n},middlebarStyle:{marginTop:24,ma
// CITE 38492.e3b4103c.js @34964 (l={},(0,_._)(l,0,"\u5DF2\u4E0B\u67B6"),(0,_._)(l,2,"\u552E\u5356\u4E2D"),(0,_._)(l,3,"\u5DF2\u5C01\u7981"),(0,_._)(l,4,"\u5BA1\u6838\u4E2D"),(0,_._)(l,5,"\u5BA1\u6838\u4E0D\u901A\u8FC7"),l),s=((i={}).img_follow_main="img_follow_main",i.det
// CITE 38492.e3b4103c.js @34711 o={},(0,_._)(o,2,"\u65B0\u7248\u672C\u5BA1\u6838\u4E2D"),(0,_._)(o,4,"\u65B0\u7248\u672C\u5BA1\u6838\u4E0D\u901A\u8FC7");var c=(a={},(0,_._)(a,0,"#d0d8e3"),(0,_
// CITE 82696.ce79c27d.js @40690 if(!("hidden"===h||(null==u?void 0:u.includes(x)))){if("disable"===h)return void f.push({type:d.D.DISABLED,label:(0,i.jsx)("span",{children:y?(0,i.jsx)(l.A,{title:y,arrowPointAtCenter:!0,children:(0,i.jsx)("span",{childr

import { LIST_HELP, LIST_OPTIONS, haltOn, listOptions, readJson, readList } from '../../read.mjs';
import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { parseReadIds } from './product-shelf-form.mjs';
import {
    STATUS_FILTERS, channelListPage, channelListRequest, checkStatusName, parseChannelRow, statusName,
} from './channel-goods-common.mjs';

const MAX_PAGE_SIZE = 20;

export const options = {
    'product-id': { type: 'string' }, 'channel-id': { type: 'string' }, status: { type: 'string' }, uid: { type: 'string' },
    ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg channel-goods-list — the shop's 渠道品 as the 渠道商品管理 page lists them (read only)

  --product-id <id>    only the channel products of this MAIN product (digits; the page's filter main_product_id)
  --channel-id <id>    only this channel product (digits; the page's filter channel_id)
  --status <s>         only this state, the platform's number or a word: -1 / all, 2 / on-sale (售卖中), 4 / in-review (审核中), 5 / rejected (审核不通过), 0 / offline (已下架), 3 / banned (已封禁);
                       without it the request carries status=-1 (全部), as the page's search form does by default: 0 is itself a state, so the status is never left out
  --uid <uid>          only the channel products this 达人 is bound to (digits; the page's filter kol_id)
${LIST_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request is the 渠道商品管理 page's own: GET /product/tproduct/list_channel_product with the filters you gave, page / pageSize (pages count from 1 — an inference from the page's code), and the three keys
the page adds. --page-size: at most ${MAX_PAGE_SIZE} (this command's own ceiling; the page's own size is 10 and larger ones were never asked of this endpoint).
Each row: mainProductId, channelId, channelType, saleChannel (商家自卖 = type 3; 达人带货 = type 4; 专属达人带货 = type 4 and kolExclusive), status / statusName (0 已下架, 2 售卖中, 3 已封禁, 4 审核中, 5 审核不通过 —
the page's labels) and checkStatus / checkStatusName (2 新版本审核中, 4 新版本审核不通过), startTime / endTime (null = 长期有效, with longTerm true), shareMainStock, priceFollowMain, stock, remainStock, minPrice / maxPrice
(as the platform sent them: the unit was never established), operations ([{ key, status, reason }]: what the platform lets be done to the row — copy_url, online, offline, delete, edit, batch_copy, copy, preview;
status enable / disable / hidden, the reason is the platform's text) and link (product_url_for_copy || product_url: the talent-exclusive link; printed here and, with --out, written to that file). A part the platform's row does not
have is null; a part with another type than the page reads is SCHEMA_MISMATCH. Names and titles are not printed unless --raw, which keeps every field the platform returned (titles included).
Evidence, stated plainly: grade B — the request and the fields come from the page's code; the answer was never captured and this command has never run against the platform (every read is checked strictly and a
changed shape is SCHEMA_MISMATCH). The HTTP form is unverified (the page's request is signed by its SDK).
`;

/** The sales channel a row is in, in the page's words: 商家自卖 (type 3), 达人带货 (type 4), 专属达人带货 (type 4 and exclusive); null for a type the page has no card for. */
export function saleChannelOf(channelType, kolExclusive) {
    if (channelType === 3) return '商家自卖';
    if (channelType === 4) return kolExclusive === true ? '专属达人带货' : kolExclusive === false ? '达人带货' : null;
    return null;
}

/** What the command shows of one row of the list. */
export function channelRowOut(row, what = '渠道品管理') {
    const r = parseChannelRow(row, what);
    return {
        mainProductId: r.mainProductId, channelId: r.channelId, channelType: r.channelType, saleChannel: saleChannelOf(r.channelType, r.kolExclusive), kolExclusive: r.kolExclusive,
        status: r.status, statusName: statusName(r.status), checkStatus: r.checkStatus, checkStatusName: r.checkStatus === null ? null : checkStatusName(r.checkStatus),
        startTime: r.startTime, endTime: r.endTime, longTerm: r.longTerm, shareMainStock: r.shareMainStock, priceFollowMain: r.priceFollowMain,
        stock: r.stock, remainStock: r.remainStock, minPrice: r.minPrice, maxPrice: r.maxPrice, operations: r.operations, link: r.link,
    };
}

/** The filters of the command line, as the platform's field names; a usage error for what is not one. */
export function readFilters(opts) {
    const filters = {};
    if (opts['product-id'] !== undefined) [filters.mainProductId] = parseReadIds(opts['product-id'], { name: 'product-id', max: 1 });
    if (opts['channel-id'] !== undefined) [filters.channelId] = parseReadIds(opts['channel-id'], { name: 'channel-id', max: 1 });
    if (opts.uid !== undefined) [filters.kolId] = parseReadIds(opts.uid, { name: 'uid', max: 1 });
    if (opts.status !== undefined) {
        const s = String(opts.status);
        if (Object.hasOwn(STATUS_FILTERS, s)) filters.status = STATUS_FILTERS[s];
        else if (/^-?\d+$/.test(s) && Object.values(STATUS_FILTERS).includes(Number(s))) filters.status = Number(s);
        else throw usageError(`--status must be one of ${Object.keys(STATUS_FILTERS).join(', ')} or -1, 0, 2, 3, 4, 5 (got ${JSON.stringify(s).slice(0, 30)})`);
    }
    return filters;
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const filters = readFilters(opts);
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: MAX_PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '渠道品管理', ...paging, firstPage: 1, onHalt: haltOn(t),
            readPage: async (page, pageSize) => {
                const what = `渠道品管理 page ${page}`;
                const answer = channelListPage(await readJson(t, site, channelListRequest(site, filters, page, pageSize), { what }), what);
                answer.list.forEach((row) => parseChannelRow(row, what)); // a row without what the command needs stops the read, with the page it was on
                return answer;
            },
            rowKey: (row) => row.channel_id,
            project: opts.raw ? null : (row) => channelRowOut(row),
        });
        return { result: { site: site.id, command: 'channel-goods-list', filters, ...list } };
    } finally {
        t.close();
    }
}
