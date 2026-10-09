// `compass competitors`: the shop's competitor-comparison switch (竞争对比功能), competitor shops (竞店), competitor products (竞品) and the
// platform's limits for them — 罗盘 竞争管理 (CP-14). Four plain GETs the pages make, read together; also the reads the write commands
// `track-competitor` and `competitor-feature` stand on.
//
// The four requests, as the pages send them (captured 2026-09-28, no query field besides the page's signature). The captured requests of
// competitor_list_v2, competitive_product_list and permission_detail carry the app's two headers x-e2e-platform and Agw-Js-Conv (Agw-Js-Conv
// makes the gateway answer 64-bit ids as strings), and this command sends them there — the product ids of the competitor product list, which
// the write track-competitor reads back after a real write, are the ids that would otherwise arrive as JSON numbers
// (rounded at parse time, refused here as SCHEMA_MISMATCH). shop_status carries neither in any of its 39 captures (the switch component's own
// request: shop_market main.8309e76e.js, a bare createRequest), so it goes without. Which header set an endpoint carries is per endpoint
// (write-common.mjs has the evidence). Both are unverified over HTTP.
//   GET /compass_api/shop/mall/competitor_management/shop_status                        (39 captures, one on every page: the same answer each time)
//   GET /compass_api/shop/mall/competitor_management/competitor_list_v2                 (page /shop/race-contrast)
//   GET /compass_api/shop/product_card/competitive_product_analysis/competitive_product_list   (page /shop/product-contrast)
//   GET /compass_api/shop/common/competition/permission_detail                          (page /shop/product-contrast)
//
// Answers seen (the same account):
//   shop_status: { st: 0, msg: "", data: { curr_shop_opening: bool, is_show: bool, threshold_result: bool } } — the page's switch
//     「竞争对比功能」 reads curr_shop_opening for its state (shop_market/static/js/main.8309e76e.js @8396), and the page's gate around the
//     competitor pages reads the same two flags as competitorShopOpening (@27935) and competitorPermission (`competitorPermission:null==(t=
//     (null!=(e=n.sent())?e:{}).data)?void 0:t.threshold_result` @27847): permission false shows the screen 当前功能暂未解锁，完成任务即可
//     解锁所有竞争分析功能 (@15398), permission true with the switch off shows 当前功能已关闭，可手动开启 (@24604). is_show is read by
//     nothing in that file and its meaning is NOT established. Inside the captures curr_shop_opening equals (competitor_list_v2.
//     cur_shop_status === 1).
//   competitor_list_v2: { st: 0, msg: "", data: { cur_shop_status: int, expired_shop: [], has_mask: bool, selected_shop: [], total_limit: int } }
//   competitive_product_list: { st: 0, msg: "", data: { expired_product: [], has_mask: bool, selected_product: [] } }
//   permission_detail: { st: 0, msg: "", data: { competitor_shop_cnt, competitor_product_cnt, competitor_author_cnt, competitor_live_cnt,
//     competition_shop_modify_cnt, competition_shop_modify_now_cnt, competition_product_modify_cnt, competition_product_modify_now_cnt,
//     competition_author_modify_cnt, competition_author_modify_now_cnt, competition_live_modify_cnt, competition_live_modify_now_cnt } }
//     — twelve integers. Both LISTS WERE EMPTY in those captures (the account had no competitor): no row of either list was ever
//     seen in an answer.
//
// THE ROW SHAPES ARE THE PAGE'S CODE, NOT A CAPTURE: a competitor shop row is { shop_info: { shop_id, shop_name, shop_logo,
// on_sale_product_count, author_info: { UrlList } }, is_comparable, not_comparable_reason } (compass/shop_market/static/js/6179.e53cece4.js
// @2200-9500, the 竞店列表 dialog: it reads `selected_shop`, `expired_shop` and `total_limit`, prints 最多支持{total_limit ?? 5}个竞店 and
// 已失效 — 去竞店管理可再次添加使用 for the expired ones); a competitor product row is { product_info: { id, name, image }, is_comparable,
// not_comparable_reason } (shop_market/static/js/async/shop_race_product_contrast.c73f7078.js @2200-6500, which prints
// 最多支持{permissionDetail.competitor_product_cnt ?? 10}个竞品 from its store state `permissionDetail` — taken to be this endpoint's answer: the field names are its). So only `shop_info.shop_id` / `product_info.id` are required here
// (they are what a row IS); every other field is optional and null when the platform sends none, and one of another type is
// SCHEMA_MISMATCH. A row without its id, a list that is not a list, or a missing / mistyped limit is a changed answer.
//
// Enumerations (the page's front-end code, same files): cur_shop_status 1 = On (竞店功能开启), 2 = Off (the page then says 竞店功能已关闭，
// 请先开启竞店功能). Anything else keeps its number with a null name. The meaning of has_mask is not known.
//
// shop_status is the switch of the write `competitor-feature`: turning it off is offered there under its own name and labelled irreversible —
// the page's own dialog says it cannot be turned on again within 7 days and that other merchants can then no longer add this shop.
//
// permission_detail: the four `competitor_*_cnt` fields are read by the page's two gate screens — competitor_shop_cnt @25294,
// competitor_product_cnt @25666, competitor_author_cnt @26042, competitor_live_cnt @26416 of main.8309e76e.js, each printed as "N 个"
// under 竞争店铺 / 竞争商品 / 竞争账号 / 竞争直播间 in the list of rights (权益) of the feature, with 5 / 10 / 5 / 20 when the field is absent
// (`null!=(t=null==y?void 0:y.competitor_shop_cnt)?t:5`), and the product dialog prints competitor_product_cnt as 最多支持N个竞品. The
// *_modify_cnt / *_modify_now_cnt pairs (how many changes are allowed / already made — the names say so; no code seen uses them, that file
// has neither name) are UNVERIFIED. The platform's own names are kept.
//
// Not seen: any non-empty list, an expired row, has_mask true, a shop whose competitor feature is off (cur_shop_status 2).
// HTTP form: not yet checked.

import { objectField, readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { APP_HEADERS, mismatch } from './common.mjs';

export const PATHS = Object.freeze({
    feature: '/compass_api/shop/mall/competitor_management/shop_status',
    shops: '/compass_api/shop/mall/competitor_management/competitor_list_v2',
    products: '/compass_api/shop/product_card/competitive_product_analysis/competitive_product_list',
    permission: '/compass_api/shop/common/competition/permission_detail',
});

/** cur_shop_status names, from the page's own enum (6179.e53cece4.js @369). */
export const SHOP_STATUS = Object.freeze({ 1: 'On', 2: 'Off' });

/** The four parts a run can be limited to with --part; own keys only. */
const PARTS = Object.freeze({ feature: 'feature', shops: 'shops', products: 'products', permission: 'permission' });

export const options = { ...TRANSPORT_OPTIONS, part: { type: 'string' }, raw: { type: 'boolean' }, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass competitors — 罗盘 竞争管理: the shop's competitor shops, competitor products and the platform's limits (read only)

  --part <p>           read only one of the four: feature | shops | products | permission (default: all four, four requests)
  --raw                keep the platform's whole answers instead of the projected fields
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Four requests per run unless --part limits it (each one GET the pages make, without any query field of their own): the switch state,
the competitor shop list, the competitor product list and the permission detail. Result (only the parts read):
  feature   { currShopOpening (the page's 竞争对比功能 switch: true = on), isShow (no known meaning: nothing in the page's code reads it),
              thresholdResult (the page's competitorPermission: false shows its 当前功能暂未解锁 screen) }
  shops     { curShopStatus (the platform's code: 1 = 竞店功能开启, 2 = 关闭 per the page's enum; other codes have no name), hasMask, limit
              (total_limit: the page prints it as the most competitor shops — 最多支持N个竞店), tracked: [rows], expired: [rows] }
            each shop row: shopId, name, onSaleProductCount, isComparable, notComparableReason (null when the platform sends none)
  products  { hasMask, tracked: [rows], expired: [rows] }; each row: productId, name, isComparable, notComparableReason
  permission the platform's twelve integers under their own names (camelCase): competitorShopCnt, competitorProductCnt, competitorAuthorCnt,
            competitorLiveCnt (the page lists these four as the rights of the feature — N 个 竞争店铺 / 竞争商品 / 竞争账号 / 竞争直播间 — and prints
            competitorProductCnt as the most competitor products, 最多支持N个竞品) and the modify pairs (no code seen reads them: UNVERIFIED
            readings by name).
An empty tracked list means the account has no competitor of that kind (both lists were empty in the capture). expired rows are ones the
page shows as 已失效.
Not verified: the row fields (they come from the page's code — no captured answer had a row), the meaning of hasMask and of the modify
counters, the HTTP form of these four requests.
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const wholeCount = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function count(obj, key, what) {
    const v = obj[key];
    if (!wholeCount(v)) throw mismatch(what, `"${key}" is not a whole number of 0 or more`);
    return v;
}

function flag(obj, key, what) {
    if (typeof obj[key] !== 'boolean') throw mismatch(what, `"${key}" is not a boolean`);
    return obj[key];
}

/** An id as the platform sends it — text of digits, or a JSON number that is exact — as text; null for anything else. */
function idText(v) {
    if (typeof v === 'string') return /^\d{1,32}$/.test(v) ? v : null;
    if (typeof v === 'number') return Number.isSafeInteger(v) && v > 0 ? String(v) : null;
    return null;
}

function optional(obj, key, kind, ok, what) {
    const v = obj[key];
    if (v === undefined || v === null) return null;
    if (!ok(v)) throw mismatch(what, `"${key}" is not ${kind}`);
    return v;
}

/** One competitor row: `infoKey` names the object that carries the id (shop_info | product_info), `idKey` the id inside it. */
function competitorRow(row, i, what, { infoKey, idKey, idName, fields }) {
    const w = `${what} row ${i}`;
    if (!isObject(row)) throw mismatch(w, 'the row is not an object');
    const info = row[infoKey];
    if (!isObject(info)) throw mismatch(w, `"${infoKey}" is not an object`);
    const id = idText(info[idKey]);
    if (id === null) throw mismatch(w, `${infoKey}.${idKey} is not an id`);
    const out = { [idName]: id };
    for (const [name, key, kind, ok] of fields) out[name] = optional(info, key, kind, ok, `${w} ${infoKey}`);
    out.isComparable = optional(row, 'is_comparable', 'a boolean', (v) => typeof v === 'boolean', w);
    out.notComparableReason = optional(row, 'not_comparable_reason', 'a string', (v) => typeof v === 'string', w);
    return out;
}

const isString = (v) => typeof v === 'string';
const isCount = (v) => typeof v === 'number' && Number.isFinite(v);

/** No id may occur twice in a list, nor in both of its lists: the answer would be saying two things about one target. */
function distinct(tracked, expired, idName, what) {
    const seen = new Set();
    for (const r of [...tracked, ...expired]) {
        if (seen.has(r[idName])) throw mismatch(what, `${idName} ${r[idName]} occurs more than once in the two lists`);
        seen.add(r[idName]);
    }
}

/** The competitor-comparison switch of one shop_status answer: three booleans, all required (all three were in the capture). */
export function featureOf(json, what = 'competitors (feature)') {
    const data = objectField(json, 'data', what);
    return { currShopOpening: flag(data, 'curr_shop_opening', what), isShow: flag(data, 'is_show', what), thresholdResult: flag(data, 'threshold_result', what) };
}

/** The competitor shop list of one answer (see the header). */
export function shopsOf(json, what = 'competitors (shops)') {
    const data = objectField(json, 'data', what);
    const status = data.cur_shop_status;
    if (typeof status !== 'number' || !Number.isSafeInteger(status)) throw mismatch(what, '"cur_shop_status" is not a whole number');
    const spec = { infoKey: 'shop_info', idKey: 'shop_id', idName: 'shopId', fields: [
        ['name', 'shop_name', 'a string', isString], ['onSaleProductCount', 'on_sale_product_count', 'a number', isCount],
    ] };
    const tracked = rowsField(data, 'selected_shop', what).map((r, i) => competitorRow(r, i, `${what} selected_shop`, spec));
    const expired = rowsField(data, 'expired_shop', what).map((r, i) => competitorRow(r, i, `${what} expired_shop`, spec));
    distinct(tracked, expired, 'shopId', what);
    return {
        curShopStatus: status, curShopStatusName: Object.hasOwn(SHOP_STATUS, status) ? SHOP_STATUS[status] : null,
        hasMask: flag(data, 'has_mask', what), limit: count(data, 'total_limit', what), tracked, expired,
    };
}

/** The competitor product list of one answer (see the header). */
export function productsOf(json, what = 'competitors (products)') {
    const data = objectField(json, 'data', what);
    const spec = { infoKey: 'product_info', idKey: 'id', idName: 'productId', fields: [['name', 'name', 'a string', isString]] };
    const tracked = rowsField(data, 'selected_product', what).map((r, i) => competitorRow(r, i, `${what} selected_product`, spec));
    const expired = rowsField(data, 'expired_product', what).map((r, i) => competitorRow(r, i, `${what} expired_product`, spec));
    distinct(tracked, expired, 'productId', what);
    return { hasMask: flag(data, 'has_mask', what), tracked, expired };
}

const PERMISSION_FIELDS = Object.freeze([
    ['competitorShopCnt', 'competitor_shop_cnt'], ['competitorProductCnt', 'competitor_product_cnt'],
    ['competitorAuthorCnt', 'competitor_author_cnt'], ['competitorLiveCnt', 'competitor_live_cnt'],
    ['competitionShopModifyCnt', 'competition_shop_modify_cnt'], ['competitionShopModifyNowCnt', 'competition_shop_modify_now_cnt'],
    ['competitionProductModifyCnt', 'competition_product_modify_cnt'], ['competitionProductModifyNowCnt', 'competition_product_modify_now_cnt'],
    ['competitionAuthorModifyCnt', 'competition_author_modify_cnt'], ['competitionAuthorModifyNowCnt', 'competition_author_modify_now_cnt'],
    ['competitionLiveModifyCnt', 'competition_live_modify_cnt'], ['competitionLiveModifyNowCnt', 'competition_live_modify_now_cnt'],
]);

/** The permission detail of one answer: the twelve integers under camelCase names (all required: all twelve were in the capture). */
export function permissionOf(json, what = 'competitors (permission)') {
    const data = objectField(json, 'data', what);
    return Object.fromEntries(PERMISSION_FIELDS.map(([name, key]) => [name, count(data, key, what)]));
}

const site = () => SITES.compass;

/** One GET; `appHeaders` adds the app's two headers (only where the captured requests of that endpoint carry them, see the header). */
async function fetchJson(t, path, what, { appHeaders = false } = {}) {
    const headers = appHeaders ? APP_HEADERS.map(([k, v]) => [k, v]) : [];
    return readJson(t, site(), buildRequest({ site: site(), path, headers }), { what });
}

/** One GET of the switch state, checked: { json, feature }. */
export async function readFeature(t) {
    const json = await fetchJson(t, PATHS.feature, '罗盘竞争对比功能状态');
    return { json, feature: featureOf(json) };
}

/** One GET of the competitor shop list, checked: { json, shops }. */
export async function readShops(t) {
    const json = await fetchJson(t, PATHS.shops, '罗盘竞店列表', { appHeaders: true });
    return { json, shops: shopsOf(json) };
}

/** One GET of the competitor product list, checked: { json, products }. */
export async function readProducts(t) {
    const json = await fetchJson(t, PATHS.products, '罗盘竞品列表', { appHeaders: true });
    return { json, products: productsOf(json) };
}

/** One GET of the permission detail, checked: { json, permission }. */
export async function readPermission(t) {
    const json = await fetchJson(t, PATHS.permission, '罗盘竞争权限详情', { appHeaders: true });
    return { json, permission: permissionOf(json) };
}

export async function run(opts, ctx) {
    if (opts.part !== undefined && !(typeof opts.part === 'string' && Object.hasOwn(PARTS, opts.part))) {
        throw usageError(`--part must be one of: ${Object.keys(PARTS).join(', ')} (got "${String(opts.part).slice(0, 40)}")`);
    }
    const want = (name) => opts.part === undefined || opts.part === name;
    const t = await makeTransport(site(), opts, ctx);
    try {
        const got = {};
        if (want('feature')) got.feature = await readFeature(t);
        if (want('shops')) got.shops = await readShops(t);
        if (want('products')) got.products = await readProducts(t);
        if (want('permission')) got.permission = await readPermission(t);
        if (opts.raw) {
            return { result: { site: site().id, command: 'competitors', response: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.json])) } };
        }
        return { result: { site: site().id, command: 'competitors', ...Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v[k]])) } };
    } finally {
        t.close();
    }
}
