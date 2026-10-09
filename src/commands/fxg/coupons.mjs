// `fxg coupons`: the shop's coupons (the 优惠券 page's coupon list), row by row — name, type, money, claim and use windows, status. Read only. MODULE-MAP FX-10.
//
// EVIDENCE GRADE B: nothing of this request or its answer was captured on the wire (the 优惠券 page was captured; the requests it made then are other ones). The request and the answer's shape
// are read from the page's own code; coupon-common.mjs has the places: GET /marketing/coupons/v1/list with the page's own query (coupon_type_group 0, favoured_type 0, status, page, size,
// sort_by_stock false; 优惠券名称 as coupon_info and 优惠券ID as templateIds only when given); the rows are the TOP-LEVEL `data` list and the count the top-level `total`, as the page reads them.
// The money text is the page's own function for the list rows (分 for threshold / credit, tenths of a 折 for discount).
//
// Answer contract: data a list (the page hands it to its table as it is), total a count when present (missing: null, the read ends on a short page); every row an object with coupon_meta_id
// and a whole-number status; every other field of the type the page reads it as when present. Contradictions (total 0 with rows, a first page with no rows and a positive total, a page that
// opens with the first row of an earlier one) are SCHEMA_MISMATCH, never an empty listing. exceed (true / false when the answer carries it) is the platform's flag that the list covers only
// the latest 10000 coupons — the page then says so above its table, whatever the filter —: with it true the listing is never complete (older coupons are in no listing).
//
// Not seen: everything on the wire — the request, any answer, the money units (the page's code divides by 100, and by 10 for a discount), what status 0 lists beyond the page's own label
// 全部, page 2 onwards, the HTTP form. The page's other coupon kinds (精准 / 智能 coupons, 新人礼金, 复购券 tabs) come from other endpoints and are not read here.

import { usageError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseReadIds } from './product-shelf-form.mjs';
import { MARKET_DEFAULT_PAGES, marketPaging } from './marketing-common.mjs';
import { EXCEED_WORDS, LIST_PATH, PAGE_SIZE, STATUS_FILTER, couponRow, exceedOf, listPage, listRequest, withoutAccountKeys } from './coupon-common.mjs';

export const options = {
    status: { type: 'string' }, name: { type: 'string' }, id: { type: 'string' }, ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg coupons — the shop's coupons, row by row: name, type, money, claim / use windows, status (read only)

  --status <s>         ${Object.keys(STATUS_FILTER).join(' | ')} (default all): the page's 优惠券状态 filter (status ${Object.entries(STATUS_FILTER).map(([k, v]) => `${k} ${v}`).join(', ')})
  --name <text>        the page's 优惠券名称 search (coupon_info)
  --id <id,id…>        the page's 优惠券ID search (templateIds; up to 20 ids, comma-separated)
  --page-size <n>      rows per request (default and maximum ${PAGE_SIZE}: the list fetcher's own fallback size; the page's table asks 10 first)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default ${MARKET_DEFAULT_PAGES}; with --limit as many as it needs, at most 50)
  --raw                keep the platform's rows instead of the projected columns: every field but kol_uid and adv_id (account identifiers, removed
                       as \`fxg coupon-detail\` removes them; whether list rows carry them is not known)
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The 优惠券 page's own coupon list request: GET ${LIST_PATH}, pages from 1. Each row: couponId (coupon_meta_id: what \`fxg coupon-detail\` and
\`fxg coupon-disable\` take), name, status and statusName (1 未生效, 2 已作废, 3 生效中, 4 已过期, 12 创建中, 13 未开始: the page's names), supportType and its name
(1 商品优惠券, 5 全店通用券, …), favouredType and its name (21 全店通用-折扣券 … 43 指定商品-满减券), threshold / credit / discount as the platform sends them and
discountText, the page's own text for them (满100减10, 减5元, 打9折; null for a dynamic coupon's range and for a 惊喜券 — coupon_source 6 —, whose text the
page makes with another function); applyStart / applyEnd and useStart / useEnd (Beijing time), periodType, validPeriodSecond,
totalAmount, maxApplyTimes, usedAmount, inPlatformActivity (the page then says 「该优惠券已参与平台活动，无法作废」), disableBusinessEdit, hasFailedOperation,
autoRenew and renewStatus / renewStatusName (the row's 自动续期: the switch, and 0 Unknown, 1 NotBegin, 2 Success, 3 Failed, 4 PartiallyFailed — the page's enum).
Units: threshold and credit in 分, discount in tenths of a 折 (90 = 9折) — the page's code, never checked on screen.
Empty: data [] with total 0 (or none) is an empty listing for this request; data that is not a list, total 0 with rows, a first page with no rows and a
positive total, or a row without coupon_meta_id / status is SCHEMA_MISMATCH.
exceed: the platform's flag that the list covers only the latest 10000 coupons (true / false; null when the answer does not carry it). When a page says true,
the page shows 「${EXCEED_WORDS}」 above its table, whatever the filter, so complete is false and a note says so: older coupons are in no listing here.
Evidence grade B: the request and the answer's shape are read from the page's code; nothing of either was captured on the wire. Not verified: everything on
the wire, the units, page 2 onwards, the HTTP form. The page's 精准 / 智能 coupons, 新人礼金 and 复购券 come from other endpoints and are not listed here.
`;

/** The options as the request needs them; every usage error is raised here, before a transport exists. */
export function readFilters(opts) {
    const statusName = opts.status ?? 'all';
    if (!Object.hasOwn(STATUS_FILTER, statusName)) throw usageError(`--status must be one of: ${Object.keys(STATUS_FILTER).join(', ')} (got ${JSON.stringify(String(statusName)).slice(0, 40)})`);
    let name = null;
    if (opts.name !== undefined) {
        if (opts.name === '' || opts.name.length > 100 || /[\u0000-\u001f\u007f]/.test(opts.name)) throw usageError('--name must be the text of a coupon name (1 to 100 characters, no control characters)');
        name = opts.name;
    }
    const ids = opts.id === undefined ? null : parseReadIds(opts.id, { name: 'id', max: 20 });
    return { statusName, status: STATUS_FILTER[statusName], name, ids };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { statusName, status, name, ids } = readFilters(opts);
    const paging = marketPaging(opts, { pageSize: PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    try {
        const flags = [];
        const list = await readList({
            name: '优惠券', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `优惠券 page ${page}`;
                const answer = listPage(await readJson(t, site, listRequest(site, { status, name, ids, page, pageSize }), { what }), what, { page });
                flags.push(answer.exceed);
                return answer;
            },
            rowKey: (row) => String(row.coupon_meta_id),
            project: opts.raw ? withoutAccountKeys : couponRow,
        });
        const exceed = exceedOf(flags);
        return {
            result: {
                site: site.id, command: 'coupons', request: { status: statusName, statusCode: status, name, ids },
                ...list, complete: list.complete && exceed !== true, exceed,
                ...(exceed === true ? { note: `the platform says this list covers only the latest 10000 coupons (exceed; the page then says 「${EXCEED_WORDS}」): older coupons are in no listing, so this one is not complete` } : {}),
            },
        };
    } finally {
        t.close();
    }
}
