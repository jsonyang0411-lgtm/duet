// 店铺工具 (shop-tools) and 博主合作 (blogger-coop), read only: two small pages of the frontend `sellerark` (md5, the one the 激励中心 and 买点洞察 use), /app-seller/shop-tools and
// /app-seller/blogger-coop, neither in the 千帆 menu (found by the capture of 2026-10-13). Pure: the requests the pages send when they load and a strict reading of each answer; what
// the page's code does with the answer (sellerark chunk 8724 module 37115 and chunk 4633 for the tools, chunk 7921 module 98536 for 博主种草, chunk 1957 module 29396 for the shell) is
// stated next to it, and nothing here is a verdict of this tool.
//
//   shop-tools    onMounted   POST get_common_tools          no body at all  → commonTools[{cardCode, cardName, cardDesc, cardIcon, cardLink, isShow}]
//                 (only when the page's gray flag hits — query_hit_gray, whose scene constant is in a module outside the downloaded bundles, so it is not read; the capture of 2026-10-13
//                  shows this account's page asked get_common_tools. Without the hit the page shows three fixed cards and asks GET delayshipping/switch for the 春节延迟发货 card)
//   the shell     AppLayout (module 29396)  POST get_code_mapping       no body at all  → codeMapping{<code>: {qualificationCode, qualificationName}} (only stored, for the
//                 qualification forms; a dictionary of the platform's, which is why it is returned in full when asked for; the loads of 激励中心 and 店铺工具 show it, the capture of
//                 blogger-coop does not — that page has its own embed layout)
//   blogger-coop  onMounted   GET  crowd/creation/check_seller_permission                → {response: {success}, permitted}
//
// What the page of 博主种草 does with it: permitted = response.success !== false && permitted === true; when it is not, the page shows 暂无访问权限 / 当前店铺暂不支持使用博主种草功能 and
// asks nothing more (the capture shows exactly that). When it is, the page logs in to the 蒲公英 service (POST /api/solar/ark-login — a login to another service, never sent), reads the
// cooperation agreement and the balance there (the /api/solar/* calls go to pgy.xiaohongshu.com, not a covered site) and lists the shop's cooperation orders and data overview
// (POST query_crowd_creation_task, query_crowd_data_overall: asked only behind that flow, and this account is not permitted, so their answers were never seen: not registered). The
// page's own 去创建 / 发起合作 / 去充值 buttons are navigations and a payment-order creation (POST /api/solar/account/createRechargeOrder): none of it is sent.

import { XhsError } from '../errors.mjs';
import { maskLink } from './home-extras.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const TOOLS_APP = 'sellerark';

export const PATHS = Object.freeze({
    tools: '/edith/api/seller/shop_info/get_common_tools',
    codeMapping: '/edith/api/seller/qualification/get_code_mapping',
    permission: '/api/edith/crowd/creation/check_seller_permission',
    delayShipping: '/api/edith/seller/delayshipping/switch',
});

/** Every request, as the page sends it: no body at all for the two POSTs (the page passes `void 0`), none for the GETs. */
export const REQUESTS = Object.freeze({
    tools: Object.freeze({ method: 'POST', path: PATHS.tools }),
    codeMapping: Object.freeze({ method: 'POST', path: PATHS.codeMapping }),
    permission: Object.freeze({ method: 'GET', path: PATHS.permission }),
    delayShipping: Object.freeze({ method: 'GET', path: PATHS.delayShipping }),
});

/** A request's spec for `req(site, path, spec)`. */
export function specOf(name) {
    const r = REQUESTS[name];
    if (!r) throw new Error(`no such request: ${name}`);
    return { method: r.method };
}

/** What the page shows when it is not permitted: its own words (chunk 7921, the initial values of the result's title and sub-title). */
export const FORBIDDEN = Object.freeze({ title: '暂无访问权限', subtitle: '当前店铺暂不支持使用博主种草功能' });
/** The three fixed cards of the page's form without the gray hit (chunk 8724): the second and third open pages of the console, the first only when delayshipping/switch says so. */
export const LEGACY_CARDS = Object.freeze([
    Object.freeze({ name: '春节延迟发货', desc: '设置春节假期延长发货时效', condition: 'merchantDelayShippingConfigSwitch is true', opens: 'the SpringClose route of the same frontend (the page\'s own 春节延迟发货 settings)' }),
    Object.freeze({ name: '隐私保护', desc: '调整用户信息解密额度', condition: 'always', opens: '/app-order/decryption' }),
    Object.freeze({ name: '支付方式设置', desc: '开通用户购买时多种支付方式', condition: 'always', opens: '/app-merchant/payment-setting' }),
]);

// ── small readers ──

function text(v, what, { empty = true } = {}) {
    if (typeof v !== 'string' || (!empty && v === '')) throw changed(`${what} is ${v === undefined ? 'missing' : `not ${empty ? 'a text' : 'a non-empty text'}`}`);
    return v;
}
function bool(v, what) {
    if (typeof v !== 'boolean') throw changed(`${what} is ${v === undefined ? 'missing' : JSON.stringify(v)}, not a boolean`);
    return v;
}
function list(v, what) {
    if (!Array.isArray(v)) throw changed(`${what} is ${v === undefined ? 'missing' : 'not a list'}; a missing list is not an empty result`);
    return v;
}
function obj(v, what) {
    if (!isObject(v)) throw changed(`${what} is ${v === undefined ? 'missing' : 'not an object'}`);
    return v;
}
const optText = (v, what) => (v === undefined || v === null ? null : text(v, what));
const optBool = (v, what) => (v === undefined || v === null ? null : bool(v, what));
const extraKeys = (o, known) => Object.keys(o).filter((k) => !known.includes(k)).sort();
const duplicates = (xs) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];

// ── 店铺工具 (get_common_tools) ──

/**
 * The tool cards of the page's new form (chunk 4633's ToolCard): the name and description, a click opens `cardLink` in a new tab, and `isShow` true puts a red dot on the card until
 * the card is clicked in that browser (the page keeps a flag per card in its localStorage, which this tool cannot see — only the platform's flag is returned).
 */
export function readCommonTools(data) {
    obj(data, '店铺工具 get_common_tools: the answer\'s data');
    const rows = list(data.common_tools, 'common_tools');
    const known = ['card_code', 'card_name', 'card_desc', 'card_icon', 'card_link', 'is_show'];
    const tools = rows.map((t, i) => {
        const where = `common_tools[${i}]`;
        obj(t, where);
        const link = optText(t.card_link, `${where}.card_link`);
        const extra = extraKeys(t, known);
        return {
            code: text(t.card_code, `${where}.card_code`, { empty: false }),
            name: text(t.card_name, `${where}.card_name`),
            desc: optText(t.card_desc, `${where}.card_desc`),
            link: link === null || link === '' ? null : maskLink(link),
            opensLink: link !== null && link !== '',
            hasIcon: typeof t.card_icon === 'string' && t.card_icon !== '',
            isShow: optBool(t.is_show, `${where}.is_show`),
            redDotUntilClicked: t.is_show === true,
            ...(extra.length ? { extraFields: extra } : {}),
        };
    });
    return {
        count: tools.length,
        tools,
        duplicateCodes: duplicates(tools.map((t) => t.code)),
        withARedDot: tools.filter((t) => t.redDotUntilClicked).map((t) => t.code),
        extraFields: extraKeys(data, ['common_tools']),
    };
}

/** GET delayshipping/switch: the flag that puts the 春节延迟发货 card on the page's form without the gray hit. */
export function readDelayShipping(data) {
    obj(data, '店铺工具 delayshipping/switch: the answer\'s data');
    return {
        merchantDelayShippingConfigSwitch: bool(data.merchant_delay_shipping_config_switch, 'merchant_delay_shipping_config_switch'),
        extraFields: extraKeys(data, ['merchant_delay_shipping_config_switch']),
    };
}

// ── 资质编码映射 (get_code_mapping) ──

/** The shell's dictionary: a code (a text of digits as the platform keys it) → the qualification it stands for. Both parts of an entry are required (the name may be an empty text: the page then shows none). */
export function readCodeMapping(data) {
    obj(data, '资质编码映射 get_code_mapping: the answer\'s data');
    const map = obj(data.code_mapping, 'code_mapping');
    const known = ['qualification_code', 'qualification_name'];
    const extra = new Set();
    // The platform answers an object whose key order is not stable (two reads of the same account gave the same 58 entries in two orders, 2026-10-13): the table is sorted by code,
    // so that two reads — over the page and over HTTP — compare equal.
    const table = Object.entries(map).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([code, v]) => {
        const where = `code_mapping[${JSON.stringify(code)}]`;
        obj(v, where);
        for (const k of extraKeys(v, known)) extra.add(k);
        return {
            code,
            qualificationCode: text(v.qualification_code, `${where}.qualification_code`, { empty: false }),
            qualificationName: text(v.qualification_name, `${where}.qualification_name`),
        };
    });
    return {
        entries: table.length,
        distinctQualifications: new Set(table.map((e) => e.qualificationCode)).size,
        // the page reads the name as `name || ""`: an entry with no name is shown nameless, and said so here
        entriesWithoutAName: table.filter((e) => e.qualificationName === '').map((e) => e.code),
        // two names for one qualification code would make the mapping ambiguous: reported, since the page keeps the last of them
        codesWithMoreThanOneName: duplicates(table.map((e) => e.qualificationCode)).filter((q) => new Set(table.filter((e) => e.qualificationCode === q).map((e) => e.qualificationName)).size > 1),
        table,
        extraFields: [...extra].sort(),
        topLevelFields: Object.keys(data).sort(),
    };
}

// ── 博主合作 (check_seller_permission) ──

/**
 * The permission check of the 博主种草 page: {response: {success}, permitted}. The page's rule is `response.success !== false && permitted === true`; a response.success of false is the
 * platform saying no (it is the answer's own verdict), not "not permitted".
 */
export function readPermission(data) {
    obj(data, '博主合作 check_seller_permission: the answer\'s data');
    let responseSuccess = null;
    if (data.response !== undefined) {
        obj(data.response, 'response');
        responseSuccess = bool(data.response.success, 'response.success');
        if (responseSuccess === false) throw new XhsError('PLATFORM_ERROR', 'check_seller_permission answered response.success false', { platformStated: true, responseReceived: true });
    }
    const permitted = bool(data.permitted, 'permitted');
    return {
        permitted,
        responseSuccess,
        // chunk 7921: eY = response.success !== false && permitted === true
        pagePermitted: responseSuccess !== false && permitted === true,
        pageShows: permitted
            ? {
                section: 'continues',
                next: 'the page logs in to the 蒲公英 service (ark-login), reads the cooperation agreement, the balance and the task counts there, and lists the shop\'s cooperation orders and data overview',
            }
            : { section: 'forbidden', title: FORBIDDEN.title, subtitle: FORBIDDEN.subtitle },
        extraFields: extraKeys(data, ['response', 'permitted']),
    };
}
