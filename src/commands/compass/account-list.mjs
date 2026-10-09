// `compass account-list`: the shop's own Douyin accounts that the 账号交易分析 page offers for analysis — 罗盘 交易 › 账号交易分析 (the page captured as "account"; CP-02). Read only.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/account_transaction/account_list
//   date_type 23 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 30 days ending yesterday) — with the header Agw-Js-Conv: str ONLY (the captured request carries no x-e2e-platform; the
//   other two endpoints of this page carry both). The page SDK adds the signature. No option changes the window.
//
// Answer contract (seen 2026-09-28, 1 account): { st: 0, msg: "", data: [ { base_info: { author_base_info: { author_id (digits as text), author_nick_name, aweme_id (digits as text),
//   fans_count (a whole number), author_logo, UrlList [], app_id "", uri "" } } } … ] } — no paging, no total. The logo, the image list, app_id and uri are left out of the default
//   projection (--raw keeps them). Whether the answer is limited to accounts with transactions in the window is not known (the capture had one account).
//
// Not seen: an empty list, several accounts, another window. HTTP form: not yet checked.

import { CONV_HEADERS, READ_HELP, READ_OPTIONS, mismatch, needId, needNumber, needObject, needString, runRead } from './analysis-common.mjs';
import { windowQuery } from './common.mjs';
import { rowsField } from '../../read.mjs';

export const PATH = '/compass_api/shop/mall/account_transaction/account_list';
const WHAT = '罗盘账号列表';

export const options = { ...READ_OPTIONS };

export const help = `dy compass account-list — 罗盘 账号交易分析: the shop's own Douyin accounts offered for analysis (read only)

${READ_HELP}
Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time); no other window has been seen sent.
Result: count and accounts [{ authorId (the value dy compass account-trade / account-trade-trend take as --author-id), name, awemeId, fansCount }]. The logo, the image list, app_id and uri are
left out (--raw has them). The answer is one list without a total.
Not verified: the page's display, an empty list, several accounts, another window, whether the list is limited to accounts with transactions, the HTTP form.
`;

/** The accounts of one account_list answer, checked against the contract above. Exported for tests. */
export function accountsOf(json, what = WHAT) {
    const list = rowsField(json, 'data', what);
    const seen = new Set();
    const accounts = list.map((row, i) => {
        const w = `${what} row ${i}`;
        if (row === null || typeof row !== 'object' || Array.isArray(row)) throw mismatch(what, `row ${i} of "data" is not an object`);
        const a = needObject(needObject(row, 'base_info', w), 'author_base_info', w);
        const authorId = needId(a.author_id, w, 'author_id');
        if (seen.has(authorId)) throw mismatch(what, `the account ${authorId} is listed twice`);
        seen.add(authorId);
        if (!Array.isArray(a.UrlList)) throw mismatch(w, '"UrlList" is missing or not a list');
        for (const k of ['author_logo', 'app_id', 'uri']) needString(a, k, w);
        const fans = needNumber(a, 'fans_count', w);
        if (!Number.isInteger(fans) || fans < 0) throw mismatch(w, '"fans_count" is not a whole number of 0 or more');
        const name = needString(a, 'author_nick_name', w);
        return { authorId, name, awemeId: needId(a.aweme_id, w, 'aweme_id'), fansCount: fans };
    });
    return { count: accounts.length, accounts };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'account-list', label: WHAT, path: PATH, window: 'last30', headers: CONV_HEADERS,
        query: (w) => windowQuery(w),
        read: (json) => accountsOf(json),
    });
}
