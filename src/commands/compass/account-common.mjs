// What `compass account-list`, `account-trade` and `account-trade-trend` share (罗盘 交易 › 账号交易分析, the page captured as "account"; CP-02): the account option and the page's OLD answer format.
//
// The page analyses the shop's own Douyin accounts one at a time. Its endpoints (/compass_api/shop/mall/account_transaction/*) answer in the older format, not the module_data one of the
// other pages: { st: 0, msg: "", data: [ … ] } with rows of { attributes: [ { index_name, index_display, index_tip, index_uuid } ], metrics: { <index_name>: { value: { unit, value },
// out_period_ratio: { unit, value } } } } — units named by WORD (price, number, ratio; "nan" = no value), the pairing with the front end's unit enum being price = fen, number = count (the
// bundles' `d.PRICE="price"` next to `_[_.PRICE=3]`, the same reading analysis-common.mjs stringUnit makes; not compared with the page's display here: the module map calls the amounts'
// scale unproven) — and the window is 近30天 (date_type 23, the 30 days ending yesterday). Every account-scoped request carries author_id, the account chosen on the page (from account_list).

import { usageError } from '../../errors.mjs';

/** --author-id: the account the page has selected, as the digits account_list gave it (required, written plainly). */
export function authorIdOption(v) {
    if (v === undefined) throw usageError('--author-id is required (an author_id of dy compass account-list)');
    if (typeof v !== 'string' || !/^[1-9]\d{0,31}$/.test(v)) throw usageError(`--author-id must be an account id of digits without leading zeros (got "${String(v).slice(0, 40)}")`);
    return v;
}
