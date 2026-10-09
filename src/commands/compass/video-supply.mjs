// `compass video-supply`: how many videos the shop published and how many got watched, split by account kind and by whether the video carries a
// product (挂车), last 7 days — 罗盘 内容 › 短视频 › 供给数据 (概览 page /shop/video/overview, 账号分析 page /shop/video/self; CP-05). Read only.
//
// Two pages, two endpoints, one row shape (--scope):
//   overview  GET /compass_api/shop/video/overview/supply_data          (captured 2026-09-28) begin_date / end_date (the 7 days ending yesterday),
//             date_type 21, activity_id "", account_type 0 (全部)
//   account   GET /compass_api/shop/video/account_analysis/supply_data  (captured 2026-09-28) the same with account_type 1 (自营账号)
// Only these values have been seen sent, so no other window, account type or filter is offered.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { core_data_0: { compass_general_table_value: { basic_meta, data:
//   [{ cell_info }…], meta: [] }, data_type } } } } — NO page_result: the table reports no total and has no paging. A row's cells: operate_type (text, the
//   platform's code: self_employed / bring_goods in the capture), is_bind (a number cell holding 1 or 0, the platform's flag — read as true / false by its
//   name; the page's label for it was not captured), and metric cells { value, last_value (same unit), out_period_ratio }: watch_cnt, published_item_cnt,
//   watched_item_cnt, bind_product_cnt (unit 5, count) and, on the overview only, bind_alc_product_cnt (count); published_item_cnt and bind_alc_product_cnt
//   also carry a benchmark (unit 5). The overview capture held one row per (operate_type, is_bind) — 4 rows; the account capture 2. What each count
//   counts (published / watched items, bound products, bind_alc_) is NOT established beyond the names.
//
// Not seen: an empty table, a text other than self_employed / bring_goods in operate_type, is_bind other than 0 / 1. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, mismatch, runRead, tableIn } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { flagCol, metricsOf, operateOf, scopeOption } from './video-common.mjs';

export const SCOPES = Object.freeze({
    overview: { path: '/compass_api/shop/video/overview/supply_data', accountType: '0', metrics: ['watch_cnt', 'published_item_cnt', 'watched_item_cnt', 'bind_product_cnt', 'bind_alc_product_cnt'] },
    account: { path: '/compass_api/shop/video/account_analysis/supply_data', accountType: '1', metrics: ['watch_cnt', 'published_item_cnt', 'watched_item_cnt', 'bind_product_cnt'] },
});
const WHAT = '罗盘短视频供给数据';

export const options = { scope: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass video-supply — 罗盘 短视频供给数据: videos published and watched by account kind and cart, last 7 days (read only)

  --scope <s>          overview (default: the 概览 page, all accounts) | account (the 账号分析 page, 自营账号)
${READ_HELP}
Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); the account filter is the one each page sends (overview:
account_type 0; account: 1). One request per run; the table has no total and no paging.
Each row: operateType (the platform's code: self_employed, bring_goods …) with operateName (the home bundle's 自营 / 合作 / 全店), isBind (the platform's
0 / 1 flag read as false / true by its name) and metrics — { value, unit, unitCode, lastValue (the 7 days before), changeRatio, share, benchmark } for
watch_cnt, published_item_cnt, watched_item_cnt, bind_product_cnt and (overview only) bind_alc_product_cnt (all counts). A metric of unit none has no
figure (null, never 0). What each count counts is not established beyond its name. An empty table is an empty rows list.
Not verified: the page's display, an empty table, other operate types, the HTTP form.
`;

/** The rows of one answer for a scope, checked against the contract above. Exported for tests. */
export function supplyRows(json, scope, what = WHAT) {
    const { list } = tableIn(json, 'core_data_0', what, { columns: SCOPES[scope].metrics });
    return list.map((row) => ({
        ...operateOf(row, what), isBind: flagCol(row, 'is_bind', what), metrics: metricsOf(row, SCOPES[scope].metrics, what),
    }));
}

export function run(opts, ctx) {
    const scope = scopeOption(opts);
    const s = SCOPES[scope];
    return runRead(opts, ctx, {
        command: 'video-supply', label: WHAT, path: s.path, window: 'last7', headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', account_type: s.accountType }),
        read: (json) => {
            const rows = supplyRows(json, scope);
            const keys = new Set(rows.map((r) => `${r.operateType}/${r.isBind}`));
            if (keys.size !== rows.length) throw mismatch(WHAT, 'two rows carry the same operate type and cart flag');
            return { rows };
        },
        extra: () => ({ scope }),
    });
}

