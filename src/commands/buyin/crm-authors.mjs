// `buyin crm-authors`: the shop's 达人库 — the creators it manages, with cooperation progress — BY-12 (the platform's own record,
// not a local CRM: the local one is LOCAL-02).
//
// Same request the 达人管理 page (/dashboard/daren-manager/list, page "daren-manager") sends, captured 2026-09-28:
// GET /alliance_crm_api/pc/manage/author_list?page&page_size (page counted from 1, 10 rows a page, no filter). 百应 signs it in the
// page; the HTTP form is not verified. The page's status tabs and its other filters were not seen in a request and are not offered.
//
// Answer contract (seen live 2026-09-28, one answer): { st: 0, code: 0, msg: "", log_id, data: { total, status_cnt: {
// all_cnt, not_connected_cnt, in_communication_cnt, send_sample_cnt, in_cooperation_cnt, cooperation_finished_cnt, wait_order_cnt,
// sale_order_cnt }, author_list: [row…] } }. A row is { author: { name, aweme_id, category_list, avator, author_level, contact: {},
// uid, de_uid, tag: { has_contact }, city, fans_num }, follower: { id, name }, coop_status_info: { coop_status, sub_coop_status?,
// no_order_30d }, remark: { str }, send_sample_cnt, pay_product_cnt, estimate_cos_fee, estimate_settled_gmv, settled_order_cnt,
// disabled_select, pair_id (a 19-digit string), source, bind_cart_product_cnt, author_connection: { rule_link, im_status,
// im_hover_text }, data_visible_status, pay_gmv?, pay_order_cnt? }. A missing or non-list author_list, a row without pair_id (or
// with a pair_id that is not a text), a status_cnt that is not an object, a total that is not a count, or a page that holds more
// rows than its total is SCHEMA_MISMATCH; an empty list is accepted (not seen).
//
// Personal data: author.contact (the creator's phone / WeChat once obtained, an empty object in the capture), the avatar URL, the
// IM hover text, the follower's name (a staff member's name) and the remark's text are not in the default projection; --raw returns
// them as sent. The remark is free text the shop's staff typed about a creator, where phone numbers and WeChat ids tend to end
// up; it was an empty string in the capture, so what staff really write there was never observed. The default keeps only whether
// a remark exists (hasRemark) and the follower's id. Of author.tag only has_contact is kept. This command never fetches contact
// information (that spends a quota).
//
// Enumerations and units, and how they were established:
// - coop_status: the page's SR enum (captured bundle): 1 待建联, 2 沟通中, 3 已寄样, 4 合作中, 5 合作结束, 6 待出单, 7 已出单.
//   Checked against the answer's own counters: in the capture every status_cnt counter equals the number of rows carrying its code
//   (the counters of codes 6 and 7 were non-zero, so those two mappings are proven by the data; the other five counters were 0 and no
//   row carried their codes), and the seven counters sum to all_cnt, which equals total. sub_coop_status: the page's Kx enum: 1 已回复,
//   2 未回复, 3 无意向, 4 有意向 (under 沟通中), 5 首次合作, 6 多次合作 (under 已出单; a row with code 7 carried sub 5, which is consistent
//   with the page's tooltip). Other codes stay as their number with a null name.
// - Money is in fen: the page shows pay_gmv, estimate_cos_fee and estimate_settled_gmv divided by 100 with a ¥. The page labels
//   them 支付金额, 预估佣金 and 预估结算金额 (「近30日达人为某店铺带出的结算GMV，口径支付全额-退款全额」); settled_order_cnt is 「近30日本店
//   结算订单数，口径支付订单-退款订单」; bind_cart_product_cnt is 「近30日达人橱窗、短视频、直播挂车的店铺商品数」. The page marks a
//   row's 支付金额 as visible only when data_visible_status is 1 (else it shows ****); the platform left pay_gmv and pay_order_cnt out
//   of the one row seen with status 2, so those two are null then; what a status other than 1 hides beyond that is not established.
// - no_order_30d true is the page's tag 「近30天未出单」. source is a code: 3, 4 and 5 were seen; the page has an add-source enum
//   (3 AuthorProfile, 4 IM, 5 Auto, … in the code's own identifiers) but that this field uses it is not established, so the code is
//   passed on with no name. follower is the staff member following the creator (the page's 跟进人). im_status is a code.
// - uid is a long opaque token (the same creator got different uid strings in different answers); pair_id is the row's stable key.

import { readJson, readList, rowsField, objectField, totalField, LIST_OPTIONS } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { arr, bool, keyKinds, num, pagingHelp, pagingOptions, repeatGuard, str, totalCoversRows } from './authors-common.mjs';

export const COOP_STATUS = Object.freeze({ 1: '待建联', 2: '沟通中', 3: '已寄样', 4: '合作中', 5: '合作结束', 6: '待出单', 7: '已出单' });
export const SUB_COOP_STATUS = Object.freeze({ 1: '已回复', 2: '未回复', 3: '无意向', 4: '有意向', 5: '首次合作', 6: '多次合作' });
const STATUS_COUNTERS = Object.freeze({
    all: 'all_cnt', notConnected: 'not_connected_cnt', inCommunication: 'in_communication_cnt', sendSample: 'send_sample_cnt',
    inCooperation: 'in_cooperation_cnt', cooperationFinished: 'cooperation_finished_cnt', waitOrder: 'wait_order_cnt', saleOrder: 'sale_order_cnt',
});

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin crm-authors — the shop's 达人库 with cooperation progress (read only)

${pagingHelp({ pageSize: 10, maxPages: 5 })}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The unfiltered list of the 达人管理 page, in the platform's order. Rows: pairId (the stable key), author { name, awemeId, categories,
level, fansNum, city, hasContact }, cooperation { status, statusName (待建联 … 已出单), subStatus, subStatusName, noOrder30d },
follower { id }, hasRemark (whether a remark exists), source (a code), sendSampleCnt, bindCartProductCnt, payProductCnt,
payOrderCnt, payGmvFen, estimateCosFeeFen, estimateSettledGmvFen, settledOrderCnt (money in fen; the page divides by 100),
dataVisibleStatus / dataVisible (payGmvFen and payOrderCnt are null where the platform left them out). statusCounts are the
page's tab counters. Contact details, the avatar, the IM hint, the follower's name and the remark's text (free text staff
type, where phone numbers end up) are only in --raw; this command never fetches contact information. --page-size is at most
10 (what the page sends); --max-pages defaults to 5 here, so a bare run is at most 50 creators. An empty result means "the
达人库 answered no rows". The page's status tabs and filters, larger pages and the HTTP form were not verified.
`;

/** One 达人库 answer: rows, total and the status counters, checked against the contract above. */
export function crmPage(json, what = '达人库') {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'author_list', what, { id: 'pair_id' });
    keyKinds(list, what, { pair_id: 'string' }); // a 19-digit text in every row seen: a JSON number would have lost digits
    const total = totalField(data, 'total', what);
    totalCoversRows(what, list, total);
    return { list, total, counters: objectField(data, 'status_cnt', what) };
}

export function statusCounts(counters) {
    return Object.fromEntries(Object.entries(STATUS_COUNTERS).map(([name, key]) => [name, num(counters[key])]));
}

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
/** The page's name for a numeric code; anything else — an unknown number, a text, nothing — has no name. */
const nameOf = (table, code) => (typeof code === 'number' && Object.hasOwn(table, code) ? table[code] : null);

export function crmRow(r) {
    const author = obj(r.author);
    const coop = obj(r.coop_status_info);
    const follower = obj(r.follower);
    const remark = obj(r.remark);
    return {
        pairId: r.pair_id,
        author: author ? {
            name: str(author.name), awemeId: str(author.aweme_id), authorUid: str(author.uid), deUid: str(author.de_uid),
            categories: arr(author.category_list), level: num(author.author_level), fansNum: num(author.fans_num), city: str(author.city),
            hasContact: bool(obj(author.tag)?.has_contact),
        } : null,
        cooperation: coop ? {
            status: num(coop.coop_status), statusName: nameOf(COOP_STATUS, coop.coop_status),
            subStatus: num(coop.sub_coop_status), subStatusName: nameOf(SUB_COOP_STATUS, coop.sub_coop_status),
            noOrder30d: bool(coop.no_order_30d),
        } : null,
        // The staff member's id, never the name; whether a remark exists, never its text (see "Personal data" above).
        follower: follower ? { id: str(follower.id) } : null,
        hasRemark: remark && typeof remark.str === 'string' ? remark.str !== '' : null,
        source: num(r.source),
        sendSampleCnt: num(r.send_sample_cnt),
        bindCartProductCnt: num(r.bind_cart_product_cnt),
        payProductCnt: num(r.pay_product_cnt),
        payOrderCnt: num(r.pay_order_cnt),
        payGmvFen: num(r.pay_gmv),
        estimateCosFeeFen: num(r.estimate_cos_fee),
        estimateSettledGmvFen: num(r.estimate_settled_gmv),
        settledOrderCnt: num(r.settled_order_cnt),
        dataVisibleStatus: num(r.data_visible_status),
        dataVisible: r.data_visible_status === undefined || r.data_visible_status === null ? null : r.data_visible_status === 1,
        imStatus: num(obj(r.author_connection)?.im_status),
        disabledSelect: bool(r.disabled_select),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const paging = pagingOptions(opts, { pageSize: 10, maxPages: 5 });
    const t = await makeTransport(site, opts, ctx);
    const guard = repeatGuard('百应达人库', (r) => r.pair_id);
    let counters = null;
    try {
        const list = await readList({
            name: '百应达人库', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({ site, path: '/alliance_crm_api/pc/manage/author_list', query: { page: String(page), page_size: String(pageSize) } });
                const what = `达人库 page ${page}`;
                const answer = crmPage(await readJson(t, site, request, { what }), what);
                guard(page, answer.list);
                counters ??= statusCounts(answer.counters);
                return answer;
            },
            rowKey: (r) => r.pair_id,
            project: opts.raw ? null : crmRow,
        });
        return { result: { site: site.id, command: 'crm-authors', statusCounts: counters, ...list } };
    } finally {
        t.close();
    }
}
