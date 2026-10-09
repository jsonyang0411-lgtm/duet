// `compass promotion-coupons`: the shop's coupons (优惠券) with each one's effect figures — 罗盘 销售分析 › 优惠券 (page /shop/sell-analysis; CP-11). Read only. promotion-common.mjs has the request,
// the answer and the page code they were read from.
//
// Same request the page sends (captured 2026-09-28): GET /marketing/marketing_data/v1/query_promotion_data_list_compass
//   source_type 7 (Coupon), status 0 (the page's ALL), page, page_size 10, DownloadExcel false, coupon_type 1 (the page's GeneralCoupon), with the headers X-Ecom-Platform-Source:
//   helpdesk|compass and Agw-Js-Conv: str. NO date: the list is not windowed by the caller. Only these values have been seen sent, so no status, coupon type or window option is offered; the
//   platform's own order is kept (newest first by start time in the capture).
//
// Answer contract (seen 2026-09-28, page 1 holding every row: total 5, page size 10): { code: 0, msg: "", data: [row…], total, page (0), size (10) } — no `st`. A row: { stats_data (the 22
//   metrics of source 7 — ALL required: METRIC_NAMES.coupon — each as on `compass promotion-data`, with industry_data null), promotion_base_info { activity_id (digits, as text), activity_name, valid_time { start_time, end_time },
//   apply_time { start_time, end_time } (10-digit epoch seconds; the same as valid_time on all five rows; start at Beijing midnight, end at 23:59:59), pre_start_time (0), promotion_tag, discount_type
//   (0), discount_description, business_code, prod_id, prod_name, cover, status (0 on every row), activity_sub_type (0), channel_id, jump_url }, prod_list (null) }. What status, discount_type
//   and activity_sub_type mean is not established (the page's own status enum ALL 0, CREATED 1, ENABLED 2, EXPIRED 3, DISABLED 4 is the filter's; every row said 0). The cover and jump URLs and
//   the empty text fields stay in --raw.
//
// Not seen: a page after the first, an empty list, a row with a status other than 0, a non-null prod_list. HTTP form: not yet checked.

import { rowsField, totalField } from '../../read.mjs';
import {
    LIST_OPTIONS, READ_HELP, READ_OPTIONS, epochSeconds, isObject, listHelp, mismatch, needId, needInteger, needObject, needString, runList,
} from './analysis-common.mjs';
import { DATA_HEADERS, metricsOf } from './promotion-common.mjs';

export const PATH = '/marketing/marketing_data/v1/query_promotion_data_list_compass';
export const PAGE_SIZE = 10;
const WHAT = '罗盘优惠券营销数据';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass promotion-coupons — 罗盘 销售分析 优惠券: the shop's coupons and their effect figures (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
No window: the request carries no date. The page's own selection only (source_type 7, status 0, coupon_type 1) — the only values seen sent, so no filter is offered.
Each row: { activityId, name, validFrom, validTo, applyFrom, applyTo (the platform's 10-digit numbers read as epoch seconds, Beijing time; not compared with the page), preStartTime, status,
discountType, activitySubType (the platform's numbers; meanings not established), metrics: [{ metric, label, value, change, rate, industry, series }] } — the metrics as on \`compass
promotion-data\` (a figure is { value, text, valueType, unit, percent }: count | fen | rate | number; any other valueType is "no value", null). total is the platform's own count.
Every row must carry all 22 metric names the captured rows did (a missing one is SCHEMA_MISMATCH, not "no data"); a name the captures never carried is read and passed on.
Not verified: the page's display, pages after the first, an empty list, the meaning of status / discountType / activitySubType, the HTTP form.
`;

/** One page of the list, checked against the contract above. Exported for tests. */
export function couponPage(json, what = WHAT) {
    const list = rowsField(json, 'data', what);
    list.forEach((row, i) => {
        const w = `${what} row ${i}`;
        if (!isObject(row)) throw mismatch(what, `row ${i} is not an object`);
        needId(needObject(row, 'promotion_base_info', w).activity_id, w, 'activity_id');
        needObject(row, 'stats_data', w);
    });
    const total = totalField(json, 'total', what);
    if (list.length > total) throw mismatch(what, `"total" is ${total} but the page shows ${list.length} rows`);
    return { list, total };
}

/** One row as documented in the help. Exported for tests. */
export function couponRow(row) {
    const w = `${WHAT} row`;
    const b = needObject(row, 'promotion_base_info', w);
    const bw = `${w} promotion_base_info`;
    const valid = needObject(b, 'valid_time', bw);
    const apply = needObject(b, 'apply_time', bw);
    return {
        activityId: needId(b.activity_id, w, 'activity_id'), name: needString(b, 'activity_name', bw),
        validFrom: epochSeconds(valid.start_time, bw, 'valid_time.start_time'), validTo: epochSeconds(valid.end_time, bw, 'valid_time.end_time'),
        applyFrom: epochSeconds(apply.start_time, bw, 'apply_time.start_time'), applyTo: epochSeconds(apply.end_time, bw, 'apply_time.end_time'),
        preStartTime: epochSeconds(b.pre_start_time, bw, 'pre_start_time'), status: needInteger(b, 'status', bw), discountType: needInteger(b, 'discount_type', bw),
        activitySubType: needInteger(b, 'activity_sub_type', bw), metrics: metricsOf(needObject(row, 'stats_data', w), `${w} stats_data`, 'coupon'),
    };
}

export function run(opts, ctx) {
    return runList(opts, ctx, {
        command: 'promotion-coupons', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: null, headers: DATA_HEADERS,
        query: (page, pageSize) => ({ source_type: '7', status: '0', page: String(page), page_size: String(pageSize), DownloadExcel: 'false', coupon_type: '1' }),
        readPage: couponPage,
        rowKey: (row) => needId(row?.promotion_base_info?.activity_id, WHAT, 'activity_id'),
        project: couponRow,
    });
}
