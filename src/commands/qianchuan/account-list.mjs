// `qianchuan account-list`: the advertiser accounts this login can switch to, as the 千川 header's account switcher lists them, and whether the switcher is offered (QC-01).
//
// WHAT "SWITCHING" IS (front-end code, read 2026-09-30): the account card of the page header (bundle store qianchuan, qc_vmok_module/js/770.4cd5186a.js) asks
//   GET /ad/api/v1/account/is-show-account-switch                       @32520  → data.isShow: when true the card shows 切换
//   GET /ad/api/v1/account/user-list { page, limit: 10, keyword }        @37583-37983  the list that 切换 opens ("请输入账户名称或完整ID" @38786, "你的账户" @39011); the answer is read as
//                                                                          data { userAccountInfos: [ account… ], totalPages, totalCount, currentPage } (page, total and
//                                                                          current page through Number(); the list with a default of []) and every account as { id, advid?,
//                                                                          name, advertiserRole | clueRole } (the row shows "ID <id>" and <name>, the avatar class comes from
//                                                                          `advertiserRole || clueRole` @28009-28122: 100 zhi-ke, 102 xu-ke, 104 nei-guang; the current account is the row whose `id` equals the page's advId @39457)
// and choosing an account does NOT send a request: it is `location.replace(<origin>/?aavid=<advid || id>)` (@35370, "账户切换成功" @35833) — the page simply reloads with another aavid
// in its URL. So there is no switch request to copy and no switch command: in this tool the account a command acts as is `--aavid <id>` (or the aavid of the open tab), and
// this command lists which ids the page would offer. Whether the platform lets the login act as an account it does not list is not known and not tried.
// The same endpoint (user-list) is also called by the 全域 creation app (uni-creation index~101 @46623, an account lookup with its own params); only the header's use is copied here.
//
// GRADE B: neither answer was ever captured (the header's switcher opens on a click that no capture made). What is checked is what the page reads without a fallback:
// `data` is an object; totalCount, totalPages and currentPage are counts (a whole number or a string of digits); the list is a list — or ABSENT / null, read as empty only when
// totalCount is 0 (the page defaults to []) —; the FIRST page never has an empty list beside a positive totalCount (the answer contradicts itself: SCHEMA_MISMATCH, never "no accounts" with
// `empty: true` beside `total: 3`; a later page that comes back empty is an honest incomplete read, complete false); there are never more rows than totalCount; a row is an object with an `id` (a string of digits or a safe integer: a JSON number above
// 2^53 is refused, its digits are lost) and, when present, `advid` (an id), `name` (text), `advertiserRole` / `clueRole` (whole numbers). currentPage must equal the page that was
// asked for whenever the page has rows. `data.isShow` is true / false; absent is unknown (null). Anything else is SCHEMA_MISMATCH, never "no accounts".
// The projection: id, aavid (what the page would switch to: advid, else id — the value to pass as --aavid), name, role { source, code, name } (names from the plan table's shared
// enum, account-common.mjs; a code outside it keeps its number), current (the row's id is the account this run acts as — the page's own test, `id == advId`, with the ASKED aavid:
// an echo of the request, NOT evidence of who the session is: use --expect-shop-id / --expect-aavid for that). --raw keeps the platform's rows untouched.
// The ids and names are the operator's own accounts, printed as the platform sent them (they are what --aavid needs): do not paste them into records.
// Defaults are conservative: the page asks 10 a page and this command reads at most 5 pages unless --max-pages says more (an agency login can list thousands of accounts).
// Not seen: any answer, the number of accounts a login has, what `id` and `advid` are when both are present, whether a keyword matches part of an id. The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import {
    LIST_HELP, LIST_OPTIONS, listOptions, objectField, readJson, readList, rowsField, totalField,
} from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import {
    ACCOUNT_HELP, ACCOUNT_OPTIONS, ONLY_OPTIONS, accountGet, checkAccountOption, enumName, mismatch, onlyHelp, onlySections, qianchuanContext,
} from './common.mjs';
import { ADVERTISER_ROLES, isObject, kindOf, maybeBool } from './account-common.mjs';
import { idText } from './report-common.mjs';

export const SECTIONS = ['switch', 'accounts'];
export const PATHS = Object.freeze({ switch: '/ad/api/v1/account/is-show-account-switch', list: '/ad/api/v1/account/user-list' });
/** The page's own page size (`v=ref(10)` of the account-list component). */
export const PAGE_SIZE = 10;
/** The tool's own bounds: the page states none; sizes above the page's were never tried, and more than a few pages of an agency's list is not what a sampler should read by default. */
export const MAX_PAGE_SIZE = 50;
export const DEFAULT_MAX_PAGES = 5;

export const options = {
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, ...ONLY_OPTIONS, keyword: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan account-list — the advertiser accounts the 千川 header's account switcher lists, and whether it is offered (read only)

  --keyword <text>     the switcher's search text: an account name or a full id (default: none, as the page opens it)
${onlyHelp(SECTIONS)}${ACCOUNT_HELP}${LIST_HELP.replace('rows per request', `rows per request (default ${PAGE_SIZE}, as the page; at most ${MAX_PAGE_SIZE} here — larger sizes have not been tried)`).replace('(default 50)', `(default ${DEFAULT_MAX_PAGES} here)`)}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Sections: switch — GET ${PATHS.switch} (whether the page offers 切换); accounts — GET ${PATHS.list}?page&limit&keyword (the list 切换 opens).
Choosing an account in the page sends NO request: it reloads the page with ?aavid=<that account>. In this tool the account a command acts as is --aavid (or the aavid in the open
tab's URL): this list says which ids the page offers. Per account: id, aavid (what the page switches to — pass it as --aavid), name, role (the page's badge: advertiserRole / clueRole
100 zhi-ke, 102 xu-ke, 104 nei-guang), current (equals the account this run acts as; an echo of the request, not evidence of who the session is — use --expect-shop-id). total is the
platform's own count; complete is true only when every one of those rows was read. An answer without its list is accepted as "no accounts" only when the count is 0; an empty first page beside
a positive count is SCHEMA_MISMATCH.
Evidence: grade B (the header module's front-end code); no answer of either request has been captured, so the row fields beyond id / name / role are unverified. Ids and names are the
operator's own accounts, printed as sent: do not paste them into records. The HTTP form has not been sampled.
`;

/** `data.isShow` of is-show-account-switch: true / false, or null when the answer does not say. The page treats anything but a truthy isShow as "not offered". */
export function switchFlag(json, what) {
    const data = objectField(json, 'data', what);
    return { visible: maybeBool(data, 'isShow', what) };
}

/** An account row, checked and projected (the `asked` account is the aavid the request carried). */
export function accountRow(raw, what, { asked }) {
    if (!isObject(raw)) throw mismatch(what, `a row is ${kindOf(raw)}, not an object`);
    const id = idText(raw.id, what, 'id');
    const advid = raw.advid === undefined || raw.advid === null || raw.advid === '' ? null : idText(raw.advid, what, 'advid');
    if (raw.name !== undefined && raw.name !== null && typeof raw.name !== 'string') throw mismatch(what, `"name" is ${kindOf(raw.name)}, not text`);
    const role = (field) => {
        const v = raw[field];
        if (v === undefined || v === null) return null;
        if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw mismatch(what, `"${field}" is ${kindOf(v)}, not a whole number`);
        return v;
    };
    const advertiserRole = role('advertiserRole');
    const clueRole = role('clueRole');
    // The page's badge: advertiserRole || clueRole (a role of 0 or none shows none)
    const source = advertiserRole ? 'advertiserRole' : clueRole ? 'clueRole' : null;
    const code = source === null ? null : source === 'advertiserRole' ? advertiserRole : clueRole;
    return {
        id, aavid: advid ?? id, name: typeof raw.name === 'string' && raw.name !== '' ? raw.name : null,
        role: source === null ? null : { source, code, name: enumName(ADVERTISER_ROLES, code) },
        current: id === asked,
    };
}

/** One page of the account list, checked: { list (the platform's own rows), total }. `page` is the page that was asked for (an empty first page beside a positive count is refused; see the header). */
export function accountPage(json, what, { page }) {
    const data = objectField(json, 'data', what);
    const total = totalField(data, 'totalCount', what);
    totalField(data, 'totalPages', what);
    const current = totalField(data, 'currentPage', what);
    const listed = data.userAccountInfos;
    let rows;
    if (listed === undefined || listed === null) {
        if (total !== 0) throw mismatch(what, `"userAccountInfos" is ${listed === null ? 'null' : 'missing'} although totalCount is ${total}`);
        rows = [];
    } else {
        rows = rowsField(data, 'userAccountInfos', what);
    }
    if (rows.length === 0 && total > 0 && page === 1) throw mismatch(what, `"userAccountInfos" is an empty list although totalCount is ${total}`);
    if (rows.length > total) throw mismatch(what, `the page has ${rows.length} rows but totalCount is ${total}`);
    if (rows.length > 0 && current !== page) throw mismatch(what, `the platform answered page ${current} for page ${page}`);
    // every row is checked whether or not it is projected afterwards (--raw changes what is returned, never whether the answer is checked)
    rows.forEach((row) => accountRow(row, what, { asked: null }));
    return { list: rows, total };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const sections = onlySections(opts, SECTIONS);
    checkAccountOption(opts);
    const paging = listOptions(opts, { defaultPageSize: PAGE_SIZE, maxPageSize: MAX_PAGE_SIZE });
    // conservative default: a few pages, not every account an agency login can see (an explicit --max-pages or --limit is honoured as given)
    const maxPages = opts['max-pages'] === undefined && opts.limit === undefined ? Math.min(paging.maxPages, DEFAULT_MAX_PAGES) : paging.maxPages;
    if (opts.keyword !== undefined && opts.keyword.length > 100) throw usageError('--keyword is at most 100 characters');
    const keyword = opts.keyword ?? '';
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const result = { site: site.id, command: 'account-list', sections };
        if (sections.includes('switch')) {
            const what = '账户切换入口 is-show-account-switch';
            const json = await readJson(t, site, accountGet(site, account, PATHS.switch), { what });
            result.switch = opts.raw ? { raw: json.data } : switchFlag(json, what);
        }
        if (sections.includes('accounts')) {
            const what = '账户列表 user-list';
            const list = await readList({
                name: what, ...paging, maxPages, firstPage: 1,
                readPage: async (page, limit) => {
                    const pageWhat = `${what} page ${page}`;
                    // the page's own keys in the page's own order: page, limit, keyword (the keyword is sent empty when there is none)
                    const json = await readJson(t, site, accountGet(site, account, PATHS.list, { page, limit, keyword }), { what: pageWhat });
                    return accountPage(json, pageWhat, { page });
                },
                rowKey: (row) => idText(row.id, what, 'id'),
                project: opts.raw ? null : (row) => accountRow(row, what, { asked: account.aavid }),
            });
            result.accounts = { keyword, ...list, empty: list.returned === 0 };
        }
        result.evidence = { grade: 'B', basis: 'the header module\'s account switcher code (qc_vmok_module 770.4cd5186a.js); no answer captured' };
        result.note = 'choosing an account in the page sends no request (it reloads with ?aavid=…): in this tool the account is --aavid; current is an echo of the request, not evidence of who the session is';
        return { result };
    } finally {
        t.close();
    }
}
