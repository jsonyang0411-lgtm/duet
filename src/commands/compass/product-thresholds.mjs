// `compass product-thresholds`: the shop's alert thresholds for products whose sales or traffic fall — 罗盘 商品 › 商品列表 (page /shop/commodity/product-list; CP-06). Read only. It reads
// the two dialogs the page opens from the list's toolbar, 成交下降异常设置 and 流量下降异常设置; nothing is changed (`compass product-thresholds-set` changes them, and uses
// readThresholds below for its pre-read, its conflict re-read and its read-back).
//
// The request the page sends (captured 2026-09-28, twice, with the list page and with the home page): GET /compass_api/shop/product_card/common/get_abnormal_threshold with NO query,
// headers x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured requests).
//
// Answer contract (seen 2026-09-28, two captures, identical shape): { st: 0, msg: "", data: { abnormal_threshold_1d, abnormal_threshold_7d, abnormal_threshold_product_show_1d,
// abnormal_threshold_product_show_7d (whole numbers), use_customize, use_customize_product_show (booleans; false in both captures) } }. What the page does with them (the dialog code of
// compass/merchandise/static/js/async/shop_product_list.7c16de40.js @12687 (the dialog), @17240 (the state, initially 0 and "default" for both dialogs) and @34926 (the load)): the 成交下降 dialog is
// "pay" (abnormal_threshold_1d / _7d / use_customize), the 流量下降 dialog "flow" (the _product_show_ pair and its flag); each dialog offers "结合历史数据与同行情况定义异常" (the platform's
// recommendation, the default) or a custom pair of numbers, its inputs being percentages (a decline of at least that many percent over the last day / the last 7 days — the dialog's own
// words; the unit was not checked against an answer). On load the page applies every stored number that is not 0 and switches a dialog to "custom" only when its flag is true — the
// numbers beside a false flag are therefore what the page would send back unchanged, stored values and not a promise that the recommendation uses them.
//
// Not seen: a custom threshold (a flag true), a fractional threshold (the dialog allows two decimals), an absent field. HTTP form: not yet checked.

import { buildRequest } from '../../request.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { READ_HELP, READ_OPTIONS, needBoolean, needNumber, needObject, runRead } from './analysis-common.mjs';
import { APP_HEADERS } from './common.mjs';

export const PATH = '/compass_api/shop/product_card/common/get_abnormal_threshold';
const WHAT = '罗盘商品异常阈值';

export const options = { ...READ_OPTIONS };

export const help = `dy compass product-thresholds — 罗盘 商品列表: the alert thresholds for products whose sales or traffic fall (read only)

${READ_HELP}
No window and no filter: the page asks with no parameters. Nothing is changed.
Result: pay { customized (use_customize), oneDay (abnormal_threshold_1d), sevenDays (abnormal_threshold_7d) } — the 成交下降异常 dialog — and flow { customized (use_customize_product_show),
oneDay (abnormal_threshold_product_show_1d), sevenDays (abnormal_threshold_product_show_7d) } — the 流量下降异常 dialog. The numbers are the platform's own (the dialog's inputs are percentages:
a decline of at least that many percent over the last day / the last 7 days; the unit was not checked against an answer). customized false means the dialog is on the platform's recommendation
("结合历史数据与同行情况定义异常"); the numbers beside a false flag are the stored values, not necessarily what the recommendation uses.
Not verified: the page's display, a custom threshold (a flag true), a fractional threshold, the HTTP form.
`;

/** The answer, checked: { pay, flow }. A number is any finite number (the dialog allows two decimals); a flag is exactly true or false. Exported for tests. */
export function thresholdsOf(json, what = WHAT) {
    const d = needObject(json, 'data', what);
    return {
        pay: { customized: needBoolean(d, 'use_customize', what), oneDay: needNumber(d, 'abnormal_threshold_1d', what), sevenDays: needNumber(d, 'abnormal_threshold_7d', what) },
        flow: {
            customized: needBoolean(d, 'use_customize_product_show', what), oneDay: needNumber(d, 'abnormal_threshold_product_show_1d', what),
            sevenDays: needNumber(d, 'abnormal_threshold_product_show_7d', what),
        },
    };
}

/** The thresholds read once over an open transport (the pre-read, the conflict re-read and the read-back of product-thresholds-set): { pay, flow }, checked. */
export async function readThresholds(t) {
    const site = SITES.compass;
    const json = await readJson(t, site, buildRequest({ site, path: PATH, query: {}, headers: APP_HEADERS }), { what: WHAT });
    return thresholdsOf(json);
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'product-thresholds', label: WHAT, path: PATH, headers: APP_HEADERS, window: null,
        query: () => ({}),
        read: (json) => thresholdsOf(json),
    });
}
