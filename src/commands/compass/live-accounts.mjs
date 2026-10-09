// `compass live-accounts`: the shop's live accounts (直播账号) that 罗盘's live review can be asked about — 罗盘 直播 › 直播复盘 (page /shop/live-review; CP-04). Read only. It is the account
// picker's list: the ids it prints are what `compass live-review --author-id` takes.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/live/live_review/account_list with NO query, header Agw-Js-Conv: str alone.
//
// Answer contract (seen 2026-09-28, one capture): { st: 0, msg: "", data: { author_list: [{ app_id (1128 for Douyin), author_id (14 digits, as text), author_img (URL, not projected), author_name,
// author_type (a whole number), aweme_id (the account's public short id) }] } } — one account. What author_type means is not established (the page's account-kind enums differ from page to page:
// one lists ALL 0 / BIND 1 / COOPERATION 2 / OFFICIAL 3 / BIND_OFFICIAL 4 / AUTHORIZED 10, another 自有账号 4 / 全部账号 0 / 渠道账号 1 / 合作账号 2 / 官方账号 3; which one applies to this list
// was not checked), so the number is passed on with no name.
//
// Not seen: an empty list, several accounts, an account of another app. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { CONV_ONLY, accountsOf } from './live-common.mjs';

export const PATH = '/compass_api/shop/live/live_review/account_list';
const WHAT = '罗盘直播复盘账号列表';

export const options = { ...READ_OPTIONS };

export const help = `dy compass live-accounts — 罗盘 直播复盘: the shop's live accounts the review can be asked about (read only)

${READ_HELP}
No window and no filter: the page asks with no parameters.
Result: accounts — [{ appId, authorId (take this as compass live-review --author-id), name, type (the platform's number; its name is not established), awemeId (the account's public short id) }]
in the platform's order. The avatar URL is left out (--raw has it).
Not verified: the page's display, an empty list, several accounts, what type means, the HTTP form.
`;

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'live-accounts', label: WHAT, path: PATH, headers: CONV_ONLY, window: null,
        query: () => ({}),
        read: (json) => accountsOf(json, WHAT),
    });
}
