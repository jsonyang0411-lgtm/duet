// `qianchuan dict-fan-targets`: the 达人粉丝 targeting dictionaries of the 千川 audience editor — the categories of 抖音达人, the accounts in a category, a keyword search over both, the fans of
// one account, and the details of chosen categories and accounts (QC-13). Read only: POSTs that ask and change nothing.
//
// EVIDENCE GRADE B — from the plan table app's own front-end code (bundle store qianchuan, `qc/uni-pmc/static/js/`, read 2026-09-30); NO REQUEST OF THIS COMMAND HAS BEEN CAPTURED and no
// answer has been seen: the four endpoints are known by their wrappers and by the callers that build their bodies.
//   The wrappers, index~162.7d74bb51.js @6180-6600: `(0,i.tk8)("/ad/api/creation/v1/aweme/get-aweme-star-category","POST",e)` and the same for search-aweme-star-category-and-account,
//   get-aweme-star-account-by-category and get-aweme-star-category-and-account-detail, each returning the answer's `data`. The callers, index~8.3b83b912.js @13700-15300 (the 达人粉丝 form):
//     categories  (0,c.SI)({behaviors:a,timeScope:o})                                   → { categories }
//     accounts    (0,c.o4)({behaviors:o,categoryId:t,timeScope:n})                       → { authors }
//     search      (0,c.Ll)({behaviors:o,keyword:t,timeScope:n})                          → { categories, authors }
//     by account  (0,c.Ll)({awemeUId:a,behaviors:o,timeScope:n})   (the same endpoint)   → { authors }
//     details     (0,c.vq)({behaviors:n,timeScope:r,categories:d.length?d:void 0,accounts:s.length?s:void 0}) → { categories: {…}, authors: {…} }
//   with `a = (behaviors?.length) ? behaviors.map(e=>i.gT[e]) : [1]` and `timeScope = i.DH[time_scope] || 1`. The codes are the front end's own enums (index~162 @7939 / module 13700):
//   behaviors FOLLOWED_USER 1, COMMENTED_USER 2, LIKED_USER 3, SHARED_USER 4, LIVE_WATCH 5, LIVE_EFFECTIVE_WATCH 6, LIVE_COMMENT 7, LIVE_EXCEPTIONAL 8, LIVE_GOODS_CLICK 9, LIVE_GOODS_ORDER 10,
//   GOODS_CARTS_CLICK 11, GOODS_CARTS_ORDER 12 (labels: 关注, 评论, 点赞, 分享, 直播观看, 直播有效观看, 直播评论, 直播打赏, 直播商品点击, 直播视频下单, 购物车点击, 购物车下单), time scopes
//   FIFTEEN_DAYS 1, THIRTY_DAYS 2, SIXTY_DAYS 3 (the form's own list: 近15天 / 近30天 / 近60天). The page's own defaults are behaviors [1] and time scope 1.
//   The answer as the page's mappers read it (index~162 @4400-5900 module 813934): a category node has `value` (its label), `coverNumStr`, `fansNumStr` and optional `children` (a tree); an author has
//   `labelId`, `categoryName`, `coverNumStr`, `totalFansNum`, `totalFansNumStr`, `awemeId`, `authorName`; the detail answer keys its categories and authors by id, with the snake_case fields
//   (`cover_num_str`, `fans_num_str`, `label_id`, `category_name`, `total_fans_num`, `total_fans_num_str`, `aweme_id`, `author_name`). The page reads a MISSING list as none (`n||[]`).
// The request layer is the plan table app's: the account in the query only (aavid, gfversion), Content-Type application/json, qc-date / qc-key / qc-auth over the body text and X-CSRFToken
// (plan-common.mjs header); this command sends them like create-signing.mjs does.
//
// WHAT IS CHECKED, and what is not. Because nothing was seen, the answer is checked only for what the page's own reading needs: `data` an object; a list the view returns is a list of objects
// (a category node has a text `value`, its `children` a list of nodes) or, for the detail view, an object of objects; an empty shape ([{}], [null]) is SCHEMA_MISMATCH. A list the answer does
// not carry is reported as null — NOT as an empty list (the page reads it as none; this command does not know that it is none). Rows are returned EXACTLY as the platform sends them (no field is
// renamed or dropped), and the result says `rowShape: "unverified"` when rows come back. Units (coverNumStr / fansNumStr are text) are the platform's own; what they count is not known.
// The type of `categoryId` / `categories` / `accounts` values (text or number) is not known: they are sent as the text given — take them from the answer of an earlier view. The HTTP form has not
// been sampled.

import { usageError } from '../../errors.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, mismatch } from './common.mjs';
import { buildSignedPost } from './create-signing.mjs';

const BASE = '/ad/api/creation/v1/aweme';
export const BEHAVIORS = Object.freeze({
    FOLLOWED_USER: 1, COMMENTED_USER: 2, LIKED_USER: 3, SHARED_USER: 4, LIVE_WATCH: 5, LIVE_EFFECTIVE_WATCH: 6, LIVE_COMMENT: 7, LIVE_EXCEPTIONAL: 8, LIVE_GOODS_CLICK: 9, LIVE_GOODS_ORDER: 10,
    GOODS_CARTS_CLICK: 11, GOODS_CARTS_ORDER: 12,
});
/** The days of the form's list and the code the front end sends for each. */
export const TIME_SCOPES = Object.freeze({ 15: 1, 30: 2, 60: 3 });
const MAX_LIST = 60;
const MAX_TEXT = 100;

/** The five views: the request each one sends and what its answer carries (`lists`: tree = category tree, rows = list of objects, map = object of objects). */
export const VIEWS = Object.freeze({
    categories: { path: `${BASE}/get-aweme-star-category`, needs: [], lists: { categories: 'tree' } },
    accounts: { path: `${BASE}/get-aweme-star-account-by-category`, needs: ['category-id'], lists: { authors: 'rows' } },
    search: { path: `${BASE}/search-aweme-star-category-and-account`, needs: ['keyword'], lists: { categories: 'tree', authors: 'rows' } },
    'by-account': { path: `${BASE}/search-aweme-star-category-and-account`, needs: ['aweme-uid'], lists: { authors: 'rows' } },
    details: { path: `${BASE}/get-aweme-star-category-and-account-detail`, needs: [], lists: { categories: 'map', authors: 'map' } },
});

export const options = {
    view: { type: 'string' }, behaviors: { type: 'string' }, 'time-scope-days': { type: 'string' }, 'category-id': { type: 'string' }, keyword: { type: 'string' }, 'aweme-uid': { type: 'string' },
    categories: { type: 'string' }, accounts: { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan dict-fan-targets — the 达人粉丝 targeting dictionaries: categories, accounts, search, an account's fans, details (read only)

  --view <v>           categories | accounts | search | by-account | details (required)
                         categories   the tree of 抖音达人 categories                                      (get-aweme-star-category)
                         accounts     the accounts of one category: --category-id                         (get-aweme-star-account-by-category)
                         search       categories and accounts matching --keyword                         (search-aweme-star-category-and-account)
                         by-account   the fans of one account: --aweme-uid (digits)                       (the same endpoint as search)
                         details      the details of chosen --categories and --accounts (comma lists)    (get-aweme-star-category-and-account-detail)
  --behaviors <n,n>    fan behaviours, front-end names: ${Object.keys(BEHAVIORS).join(', ')} (default FOLLOWED_USER, the page's own default)
  --time-scope-days <n>  15 (default) | 30 | 60 — the form's 近15天 / 近30天 / 近60天
  --raw                the platform's whole answer instead of the checked lists
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One POST per run, as the 达人粉丝 form of the plan table sends it (the account in the query, a signed JSON body). EVIDENCE GRADE B: no request of this command has been captured and no answer seen; the
requests are read from the page's own code. Rows come back EXACTLY as the platform sends them, no field renamed or dropped (rowShape "unverified"); a list the answer does not carry is null, not an
empty list; coverNumStr / fansNumStr are the platform's own texts (what they count is not known). --category-id, --categories and --accounts take the ids of an earlier view's answer as text (their
type is not known). The HTTP form has not been sampled.
`;

const text = (v, name) => {
    if (typeof v !== 'string' || v.trim() === '' || v !== v.trim() || v.length > MAX_TEXT || /[\u0000-\u001f\u007f,]/.test(v)) throw usageError(`--${name} must be trimmed text of at most ${MAX_TEXT} characters with no comma or control character`);
    return v;
};
const list = (v, name) => {
    const items = String(v).split(',').map((x) => x.trim()).filter(Boolean);
    if (items.length === 0) throw usageError(`--${name} needs at least one id`);
    if (items.length > MAX_LIST) throw usageError(`--${name} names ${items.length} ids; at most ${MAX_LIST}`);
    if (new Set(items).size !== items.length) throw usageError(`--${name} names the same id twice`);
    items.forEach((x) => text(x, name));
    return items;
};

/** The behaviours as { name, code } in the order given (a name the front end has no code for, or one named twice, is a usage error; no name is the page's default). */
export function parseBehaviors(value) {
    if (value === undefined) return [{ name: 'FOLLOWED_USER', code: BEHAVIORS.FOLLOWED_USER }];
    const names = String(value).split(',').map((x) => x.trim()).filter(Boolean);
    if (names.length === 0) throw usageError('--behaviors needs at least one name');
    for (const n of names) if (!Object.hasOwn(BEHAVIORS, n)) throw usageError(`--behaviors: "${n.slice(0, 40)}" is not a behaviour the form knows`, `The names: ${Object.keys(BEHAVIORS).join(', ')}.`);
    if (new Set(names).size !== names.length) throw usageError('--behaviors names the same behaviour twice');
    return names.map((name) => ({ name, code: BEHAVIORS[name] }));
}

/** The time scope as { days, code } (15 / 30 / 60, the form's list). */
export function parseTimeScope(value) {
    const days = value === undefined ? '15' : String(value);
    if (!Object.hasOwn(TIME_SCOPES, days)) throw usageError(`--time-scope-days must be ${Object.keys(TIME_SCOPES).join(', ')}`);
    return { days: Number(days), code: TIME_SCOPES[days] };
}

/** The body of a view, keys in the order of the page's caller. */
export function bodyOf(view, { behaviors, timeScope, categoryId, keyword, awemeUid, categories, accounts }) {
    const codes = behaviors.map((b) => b.code);
    switch (view) {
        case 'categories': return { behaviors: codes, timeScope: timeScope.code };
        case 'accounts': return { behaviors: codes, categoryId, timeScope: timeScope.code };
        case 'search': return { behaviors: codes, keyword, timeScope: timeScope.code };
        case 'by-account': return { awemeUId: awemeUid, behaviors: codes, timeScope: timeScope.code };
        default: return { behaviors: codes, timeScope: timeScope.code, ...(categories.length ? { categories } : {}), ...(accounts.length ? { accounts } : {}) };
    }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkTree(nodes, what, place, depth = 0) {
    if (depth > 8) throw mismatch(what, `${place}: the tree is deeper than 8 levels`);
    nodes.forEach((n, i) => {
        if (!isObject(n) || Object.keys(n).length === 0) throw mismatch(what, `${place}[${i}] is not a category node (an empty shape is not one)`);
        if (typeof n.value !== 'string' || n.value === '') throw mismatch(what, `${place}[${i}]: "value" (the label the page shows) is missing or not text`);
        if (n.children !== undefined && n.children !== null) {
            if (!Array.isArray(n.children)) throw mismatch(what, `${place}[${i}]: "children" is not a list`);
            checkTree(n.children, what, `${place}[${i}].children`, depth + 1);
        }
    });
}

/**
 * The lists of one answer, checked against what the view's page code needs (see the header): { <name>: list | object | null }, a list the answer does not carry being null.
 * @param {object} json the whole answer
 * @param {string} view one of VIEWS
 */
export function fanPage(json, view, what) {
    const data = objectField(json, 'data', what);
    const out = {};
    for (const [name, kind] of Object.entries(VIEWS[view].lists)) {
        const v = data[name];
        if (v === undefined || v === null) { out[name] = null; continue; }
        if (kind === 'map') {
            if (!isObject(v)) throw mismatch(what, `"${name}" is not an object keyed by id`);
            for (const [k, row] of Object.entries(v)) if (!isObject(row) || Object.keys(row).length === 0) throw mismatch(what, `"${name}" entry ${k.length > 40 ? `${k.slice(0, 40)}…` : k} is not an object with fields`);
        } else {
            if (!Array.isArray(v)) throw mismatch(what, `"${name}" is not a list`);
            if (kind === 'tree') checkTree(v, what, name);
            else v.forEach((row, i) => { if (!isObject(row) || Object.keys(row).length === 0) throw mismatch(what, `${name}[${i}] is not an object with fields (an empty shape is not a row)`); });
        }
        out[name] = v;
    }
    return out;
}

const count = (v) => (v === null ? null : Array.isArray(v) ? v.length : Object.keys(v).length);

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The account option first, then the rest; nothing is made before every check has passed.
    checkAccountOption(opts);
    if (opts.view === undefined) throw usageError(`--view is required: ${Object.keys(VIEWS).join(' | ')}`);
    if (!Object.hasOwn(VIEWS, opts.view)) throw usageError(`--view must be one of: ${Object.keys(VIEWS).join(', ')}`);
    const view = opts.view;
    const behaviors = parseBehaviors(opts.behaviors);
    const timeScope = parseTimeScope(opts['time-scope-days']);
    for (const need of VIEWS[view].needs) if (opts[need] === undefined) throw usageError(`--${need} is required for --view ${view}`);
    const others = { 'category-id': 'accounts', keyword: 'search', 'aweme-uid': 'by-account', categories: 'details', accounts: 'details' };
    for (const [flag, owner] of Object.entries(others)) if (opts[flag] !== undefined && owner !== view) throw usageError(`--${flag} belongs to --view ${owner}`);
    const categoryId = view === 'accounts' ? text(opts['category-id'], 'category-id') : undefined;
    const keyword = view === 'search' ? text(opts.keyword, 'keyword') : undefined;
    if (view === 'by-account' && !/^\d{1,32}$/.test(opts['aweme-uid'])) throw usageError('--aweme-uid must be digits');
    const awemeUid = view === 'by-account' ? opts['aweme-uid'] : undefined;
    const categories = view === 'details' && opts.categories !== undefined ? list(opts.categories, 'categories') : [];
    const accounts = view === 'details' && opts.accounts !== undefined ? list(opts.accounts, 'accounts') : [];
    if (view === 'details' && categories.length + accounts.length === 0) throw usageError('--view details needs --categories and/or --accounts');
    const body = bodyOf(view, { behaviors, timeScope, categoryId, keyword, awemeUid, categories, accounts });
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanWriteContext(t, opts);
        const what = `达人粉丝 ${view}`;
        const json = await readJson(t, site, buildSignedPost(account, VIEWS[view].path, body), { what });
        const lists = fanPage(json, view, what);
        const rows = Object.values(lists).some((v) => v !== null && count(v) > 0);
        return {
            result: {
                site: site.id, command: 'dict-fan-targets', view, behaviors, timeScopeDays: timeScope.days, timeScope: timeScope.code,
                request: { path: VIEWS[view].path, body },
                counts: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, count(v)])),
                ...(opts.raw ? { raw: json } : lists),
                ...(rows ? { rowShape: 'unverified' } : {}),
            },
        };
    } finally {
        t.close();
    }
}
