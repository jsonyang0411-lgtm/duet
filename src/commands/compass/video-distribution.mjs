// `compass video-distribution`: how the shop's short-video pay amount splits — by account kind (概览 page 账号分布) or by cart (账号分析 page 挂车分布),
// each further split into advertised / not advertised videos, last 7 days — 罗盘 内容 › 短视频 (CP-05). Read only.
//
// Two pages, two endpoints, one shape (--scope):
//   overview  GET /compass_api/shop/video/overview/account_distribution    (captured 2026-09-28) begin_date / end_date (the 7 days ending yesterday),
//             date_type 21, activity_id "", index_selected pay_amt, range_type 0, with_channel true, account_type 0 (全部)
//   account   GET /compass_api/shop/video/account_analysis/cart_distribution (captured 2026-09-28) the same with account_type 1 (自营账号)
// Only these values have been seen sent, so no other indicator, window or account type is offered.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { core_data_0: { compass_general_table_value: { basic_meta, data: [{ cell_info,
//   children: [{ cell_info }…] }…], meta: [] }, data_type } } } } — no page_result. A top row's cells: operate_type (text: self_employed / bring_goods in the
//   capture) on the overview, is_bind (a number cell, 1 in the capture) on the account page, and pay_amt = { value (unit 3, fen), value_ratio (unit 4, the row's share
//   of the total) }. Each row's children split it: ad_type (text, the platform's label for advertised / not advertised) and the same pay_amt block. Inside
//   both captures the top rows' value_ratio summed to 1 and each row's pay_amt equalled the sum of its children's — which is what "split" means here.
//
// Not seen: an empty table, a row without children, a grandchild, another operate_type. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, column, mismatch, ownMetric, runRead, tableIn, textCol } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { childrenOf, flagCol, operateOf, scopeOption } from './video-common.mjs';

export const SCOPES = Object.freeze({
    overview: { path: '/compass_api/shop/video/overview/account_distribution', accountType: '0', keyed: 'operate' },
    account: { path: '/compass_api/shop/video/account_analysis/cart_distribution', accountType: '1', keyed: 'bind' },
});
const WHAT = '罗盘短视频成交分布';

export const options = { scope: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass video-distribution — 罗盘 短视频: the split of the short-video pay amount by account kind or cart, last 7 days (read only)

  --scope <s>          overview (default: the 概览 page's 账号分布, all accounts, by account kind) | account (the 账号分析 page's 挂车分布, 自营账号, by cart)
${READ_HELP}
Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); indicator pay_amt only — the only values seen sent. One request per
run; the table has no total and no paging.
Each row: operateType / operateName (overview: the platform's code and the home bundle's name) or isBind (account: the platform's 0 / 1 flag read as
false / true by its name), payAmt { value (fen = 分, the page shows 元 = / 100), share (a fraction of the total) } and children — the row split by ad
kind: [{ adType (the platform's own label), payAmt }]. In the captures the row shares summed to 1 and each row's amount equalled the sum of its children's.
Not verified: the page's display, an empty table, rows without children, the HTTP form.
`;

/** A pay_amt cell block: { value, share } — the amount (fen) and its share of the total; both null when the cell carries none (unit 6). */
function payOf(row, what) {
    const m = ownMetric(column(row, 'pay_amt', what), `${what} pay_amt`);
    return { value: m.value, unit: m.unit, unitCode: m.unitCode, share: m.share };
}

/** The rows of one answer for a scope, checked against the contract above. Exported for tests. */
export function distributionRows(json, scope, what = WHAT) {
    const { list } = tableIn(json, 'core_data_0', what, { columns: ['pay_amt'] });
    const rows = list.map((row) => ({
        ...(SCOPES[scope].keyed === 'operate' ? operateOf(row, what) : { isBind: flagCol(row, 'is_bind', what) }),
        payAmt: payOf(row, what),
        children: childrenOf(row, what, (child, w) => ({ adType: textCol(child, 'ad_type', w), payAmt: payOf(child, w) })),
    }));
    const keys = rows.map((r) => (r.operateType ?? String(r.isBind)));
    if (new Set(keys).size !== keys.length) throw mismatch(what, 'two rows carry the same key');
    return rows;
}

export function run(opts, ctx) {
    const scope = scopeOption(opts);
    const s = SCOPES[scope];
    return runRead(opts, ctx, {
        command: 'video-distribution', label: WHAT, path: s.path, window: 'last7', headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', index_selected: 'pay_amt', range_type: '0', with_channel: 'true', account_type: s.accountType }),
        read: (json) => ({ rows: distributionRows(json, scope) }),
        extra: () => ({ scope }),
    });
}

