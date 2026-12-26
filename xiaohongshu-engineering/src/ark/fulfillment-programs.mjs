// 履约保障与激励 (fulfillmentorderark): the state of the shop's fulfillment programs — 安心购 (the guarantee rights and the merchant metrics behind them), 假一赔四, 极速退款,
// the 发货激励 order shares — and the 现货激励 page (/app-fulfillment-order/order/incentive: the programme card, the shipping-performance cards, the cumulative rewards, the SKUs / items
// that could be set to a faster delivery time, the item rewards), plus the shop's fulfillment feature flags (the three gray lookups the order pages make). Pure — no browser, no network.
// Read only: setting a delivery time (fulfilllment/encourage/updateitem, fulfillment-data/delivery_encourage/set_sku_delivery_time), switching 假一赔四 or 极速退款 on or off
// (SET_COMPENSATE_FOUR_STATUS = the same path as the read with another method, fast_refund/set_fast_refund) are writes and are neither built nor registered.
//
// Requests, as the page code of the order frontend writes them (fulfillmentorderark chunk 6937, module 41536) and as read live 2026-10-13:
//   POST fulfilllment/encourage/statistics            (no body)                          → {title, guide_text, rules_link, rights[], show_sku_view, preview_image_url}
//   POST fulfilllment/encourage/shipinfo              {} first, then {selected_date}     → {title, sub_title, all_date[{value,label}], selected_date, data[cards]}
//   POST fulfilllment/encourage/selleraward           {}                                  → {title, text, rewards_list[]}
//   POST fulfilllment/encourage/listsku               {page_index, page_size, selected_date}   → {data: {sku_infos[], total}}     (answered inside a second `data`)
//   POST fulfilllment/encourage/listitem              the same body                       → {item_infos[], total, all_item_total}      (the shop-health command reads the same endpoint)
//   POST fulfilllment/encourage/itemaward             {page_index, page_size, start_time, end_time}  → {data: {total, spot_ship_total, today_or24_h_ship_total, item_infos[]}}
//   GET  fulfillment-info/secure_purchase_status      → {seller_secure_purchase_status: {right_statuses[]}}
//   GET  fulfillment-data/fake_one_compensate_four    → {fake_one_compensate_four_status, fake_one_compensate_ten_status, …}
//   GET  fast_refund/get_fast_refund                  → {un_delivery_fast_refund_enabled, return_fast_refund_enabled, …}
//   GET  fulfillment-data/delivery_encourage/get_seller_encourage_order_info → {presale_percentage, fast_ship_order_num_percentage, spot_goods_order_num_percentage, …}
//   POST fulfillment/gray_seller_config | seller_gray | delivery/revamp/gray  (no body)  → feature flags
//
// What is NOT backed by page code: the pages of 安心购 (/app-order/relieved/shopping), 假一赔四 (/app-order/compensate/four) and 极速退款 are not in the public bundles that were
// downloaded (their routes are declared in all three order frontends but carry no component there), so the four GETs above have no call site here: they are read as GETs the
// API tables of the order frontends list under GET_* keys (GET_RELIEVED_SHOPPING_STATUS, GET_COMPENSATE_FOUR_STATUS, GET_SELLER_FASTREFUND_CONFIG, GET_SELLER_ENCOURAGE_ORDER_INFO),
// they answered without parameters, and what a field means is what its name and the platform's own texts say — nothing more.

import { beijingDayEnd, beijingDayStart } from '../dates.mjs';
import { usageError } from '../errors.mjs';
import { changed, isObject, boolOf, listOf, numberOf, objectOf, optional, stamp, stringOf, textField, unknownKeys, updateStamp, publicHref } from './fulfillment-common.mjs';

export const PROGRAMS_APP = 'fulfillmentorderark';

export const PROGRAM_PATHS = Object.freeze({
    securePurchase: 'edith:/fulfillment-info/secure_purchase_status',
    fakeOne: 'edith:/fulfillment-data/fake_one_compensate_four',
    fastRefund: 'edith:/fast_refund/get_fast_refund',
    encourageOrderInfo: 'edith:/fulfillment-data/delivery_encourage/get_seller_encourage_order_info',
    grayConfig: 'edith:/fulfillment/gray_seller_config',
    sellerGray: 'edith:/fulfillment/seller_gray',
    revampGray: 'edith:/fulfillment/delivery/revamp/gray',
    statistics: 'edith:/fulfilllment/encourage/statistics',
    shipInfo: 'edith:/fulfilllment/encourage/shipinfo',
    sellerAward: 'edith:/fulfilllment/encourage/selleraward',
    listSku: 'edith:/fulfilllment/encourage/listsku',
    listItem: 'edith:/fulfilllment/encourage/listitem',
    itemAward: 'edith:/fulfilllment/encourage/itemaward',
});

/** The windows the platform offered (shipinfo all_date, read live): the only values the page sends for `selected_date`. */
export const WINDOWS = Object.freeze({ SEVEN_DAYS: '近7天', THIRTY_DAYS: '近30天' });
/** The page's list state: the SKU / item list is asked for SEVEN_DAYS, ten rows a page (module 41536 `a = reactive({pageIndex: 1, pageSize: 10, selectedDate: "SEVEN_DAYS"})`). */
export const LIST_WINDOW = 'SEVEN_DAYS';
export const LIST_PAGE_SIZE = 10;
/** The item-award modal's first month and its end (page: time.start "2024-06", time.end the current month). */
export const AWARD_FIRST_MONTH = '2024-06';

// ── the pages' own bodies (the signature covers the text: keys in the page's order, snake_case as the request layer sends them) ──

/** shipinfo: the first call carries no date ({selectedDate: undefined} serialises to {}); a later call the date the answer named. */
export const shipInfoBody = (selected) => (selected === undefined ? {} : { selected_date: selected });
export const listBody = ({ pageIndex, pageSize, selected = LIST_WINDOW }) => ({ page_index: pageIndex, page_size: pageSize, selected_date: selected });
export const itemAwardBody = ({ pageIndex, pageSize, startMs, endMs }) => ({ page_index: pageIndex, page_size: pageSize, start_time: startMs, end_time: endMs });

const words = (o, key, what) => textField(o, key, what);
const withOthers = (out, o, known) => {
    const others = unknownKeys(o, known);
    return others.length ? { ...out, otherFields: others } : out;
};

// ── 安心购 ──

const SECURE_ROW_KNOWN = ['code', 'name', 'desc', 'requirements', 'hover', 'status', 'status_text', 'extend_attr'];

/**
 * secure_purchase_status: the rights the shop is held to for 安心购 (the platform's list: 七天无理由, 退货包运费, 假一赔四 and the merchant metrics 品质问题售后率, 发货及时率, 仅退款完结时长,
 * 退货退款完结时长), each with the platform's own status and words. `status` is passed through: seen 1 (已满足 / 已达标) and 2 (未开通 / 未达标) — the words are the platform's.
 */
export function readSecurePurchase(data) {
    const what = '安心购 secure_purchase_status';
    const d = objectOf(data, what);
    const s = objectOf(d.seller_secure_purchase_status, `${what}: seller_secure_purchase_status`);
    const list = listOf(s, 'right_statuses', `${what}: seller_secure_purchase_status`);
    const problems = [];
    const seen = new Set();
    const rights = list.map((r, i) => {
        const row = `${what}: right_statuses[${i}]`;
        if (!isObject(r)) throw changed(`${row} is not an object`);
        const code = stringOf(r, 'code', row, { nonEmpty: true });
        const name = stringOf(r, 'name', row, { nonEmpty: true });
        const status = numberOf(r, 'status', row);
        if (seen.has(code)) problems.push(`the right "${code}" is listed twice`);
        seen.add(code);
        let extend = null;
        if (r.extend_attr !== undefined && r.extend_attr !== null) {
            if (!isObject(r.extend_attr)) throw changed(`${row}: extend_attr is not an object`);
            extend = {};
            for (const [k, v] of Object.entries(r.extend_attr)) extend[k] = ['string', 'number', 'boolean'].includes(typeof v) ? v : `(${Array.isArray(v) ? 'list' : typeof v})`;
        }
        const out = { code, name, status };
        const statusText = optional(r, 'status_text', 'string', row);
        const requirements = optional(r, 'requirements', 'string', row);
        const desc = optional(r, 'desc', 'string', row);
        const hover = optional(r, 'hover', 'string', row);
        if (statusText !== undefined) out.statusText = statusText;
        if (requirements !== undefined) out.requirements = requirements;
        if (desc !== undefined) out.description = desc;
        if (hover !== undefined) out.hover = hover;
        if (extend !== null) out.extend = extend;
        return withOthers(out, r, SECURE_ROW_KNOWN);
    });
    const byStatus = {};
    for (const r of rights) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    return withOthers({ rights, count: rights.length, byStatus, problems }, s, ['right_statuses']);
}

// ── 假一赔四 ──

const FAKE_ONE_KNOWN = ['fake_one_compensate_four_status', 'fake_one_compensate_ten_status', 'fake_one_compensate_ten_updateTime', 'can_set_fake_one_compensate_ten', 'clean_tag', 'has_negative_feedback',
    'service_description', 'update_time'];

/** fake_one_compensate_four: the 假一赔四 status (0 on the account, which the 安心购 list shows as 未开通), the 假一赔十 status and the conditions the platform states. */
export function readFakeOne(data, now) {
    const what = '假一赔四 fake_one_compensate_four';
    const d = objectOf(data, what);
    const out = { fourStatus: numberOf(d, 'fake_one_compensate_four_status', what) };
    const ten = optional(d, 'fake_one_compensate_ten_status', 'number', what);
    if (ten !== undefined) out.tenStatus = ten;
    for (const [key, name] of [['can_set_fake_one_compensate_ten', 'canSetTen'], ['clean_tag', 'cleanTag'], ['has_negative_feedback', 'hasNegativeFeedback']]) {
        const v = optional(d, key, 'boolean', what);
        if (v !== undefined) out[name] = v;
    }
    const description = words(d, 'service_description', what);
    if (description) out.serviceDescription = description;
    const upd = optional(d, 'update_time', 'number', what);
    if (upd !== undefined) out.updateTime = updateStamp(upd, now);
    const tenUpd = optional(d, 'fake_one_compensate_ten_updateTime', 'number', what);
    if (tenUpd !== undefined) out.tenUpdateTime = updateStamp(tenUpd, now);
    return withOthers(out, d, FAKE_ONE_KNOWN);
}

// ── 极速退款 ──

const FAST_REFUND_KNOWN = ['un_delivery_fast_refund_enabled', 'un_delivery_fast_refund_update_time', 'return_fast_refund_enabled', 'return_fast_refund_update_time'];

/** get_fast_refund: two switches (the field names: for orders not yet delivered, and for returns) with their update times. */
export function readFastRefund(data, now) {
    const what = '极速退款 get_fast_refund';
    const d = objectOf(data, what);
    const side = (enabledKey, timeKey) => {
        const out = { enabled: boolOf(d, enabledKey, what) };
        const t = optional(d, timeKey, 'number', what);
        if (t !== undefined) out.updateTime = updateStamp(t, now);
        return out;
    };
    return withOthers({
        unDelivery: side('un_delivery_fast_refund_enabled', 'un_delivery_fast_refund_update_time'),
        returnGoods: side('return_fast_refund_enabled', 'return_fast_refund_update_time'),
    }, d, FAST_REFUND_KNOWN);
}

// ── 发货激励：订单占比 ──

const ENCOURAGE_INFO_KNOWN = ['presale_percentage', 'has_enjoy_encourage_sku', 'create_time', 'fast_ship_order_num_percentage', 'spot_goods_order_num_percentage'];

/** get_seller_encourage_order_info: the shares of orders (the field names say percentage; the values seen are whole numbers on a 0..100 scale) and whether any SKU enjoys the incentive. */
export function readEncourageOrderInfo(data) {
    const what = '发货激励 get_seller_encourage_order_info';
    const d = objectOf(data, what);
    const out = {
        hasEnjoyEncourageSku: boolOf(d, 'has_enjoy_encourage_sku', what),
        presalePercentage: numberOf(d, 'presale_percentage', what),
        fastShipOrderPercentage: numberOf(d, 'fast_ship_order_num_percentage', what),
        spotGoodsOrderPercentage: numberOf(d, 'spot_goods_order_num_percentage', what),
    };
    const problems = [];
    for (const [k, v] of Object.entries({ presalePercentage: out.presalePercentage, fastShipOrderPercentage: out.fastShipOrderPercentage, spotGoodsOrderPercentage: out.spotGoodsOrderPercentage })) {
        if (v < 0 || v > 100) problems.push(`${k} is ${v}, outside 0..100 although the field is named a percentage`);
    }
    const created = optional(d, 'create_time', 'number', what);
    if (created !== undefined) out.createTime = stamp(created);
    return { ...withOthers(out, d, ENCOURAGE_INFO_KNOWN), problems };
}

// ── the three gray lookups ──

/** gray_seller_config: {graySellerConfig: {flag: boolean, …}} — the order pages' feature switches for this shop. */
export function readGrayConfig(data) {
    const what = 'gray_seller_config';
    const d = objectOf(data, what);
    const cfg = objectOf(d.graySellerConfig, `${what}: graySellerConfig`);
    const flags = {};
    for (const key of Object.keys(cfg).sort()) {
        if (typeof cfg[key] !== 'boolean') throw changed(`${what}: graySellerConfig.${key} is not a boolean (${typeof cfg[key]})`);
        flags[key] = cfg[key];
    }
    return withOthers({ flags, count: Object.keys(flags).length }, d, ['graySellerConfig']);
}

/** seller_gray: {result, gray_results: [{gray_key, hit}]}. */
export function readSellerGray(data) {
    const what = 'seller_gray';
    const d = objectOf(data, what);
    const results = listOf(d, 'gray_results', what);
    const problems = [];
    const seen = new Set();
    const hits = results.map((r, i) => {
        if (!isObject(r)) throw changed(`${what}: gray_results[${i}] is not an object`);
        const key = stringOf(r, 'gray_key', `${what}: gray_results[${i}]`, { nonEmpty: true });
        if (seen.has(key)) problems.push(`the gray key "${key}" is listed twice`);
        seen.add(key);
        return { key, hit: boolOf(r, 'hit', `${what}: gray_results[${i}]`) };
    });
    return withOthers({ result: boolOf(d, 'result', what), hits, problems }, d, ['result', 'gray_results']);
}

/** delivery/revamp/gray: {hit_gray} — whether the shop is served the revamped 发货中心 (the page caches it as fulfillmentCanaryVersion). */
export function readRevampGray(data) {
    const what = 'delivery/revamp/gray';
    const d = objectOf(data, what);
    return withOthers({ hit: boolOf(d, 'hit_gray', what) }, d, ['hit_gray']);
}

// ── 现货激励 ──

const STATISTICS_KNOWN = ['title', 'guide_text', 'rules_link', 'preview_image_url', 'rights', 'show_sku_view'];

/** statistics: the programme card — its title and guide text, the rights it lists (each with the platform's description and a link) and whether the lists default to the SKU view. */
export function readStatistics(data) {
    const what = '现货激励 statistics';
    const d = objectOf(data, what);
    const rights = listOf(d, 'rights', what).map((r, i) => {
        if (!isObject(r)) throw changed(`${what}: rights[${i}] is not an object`);
        const out = { title: stringOf(r, 'title', `${what}: rights[${i}]`) };
        const description = words(r, 'description', `${what}: rights[${i}]`);
        if (description) out.description = description;
        if (typeof r.link === 'string' && r.link !== '') out.link = publicHref(r.link);
        return withOthers(out, r, ['title', 'description', 'link', 'img']);
    });
    // The page reads an absent show_sku_view as true (`null == showSkuView || showSkuView`): that is its display default, not the platform's statement — null here.
    const show = optional(d, 'show_sku_view', 'boolean', what);
    const out = { title: words(d, 'title', what), guide: words(d, 'guide_text', what), rulesLink: words(d, 'rules_link', what), rights, showSkuView: show ?? null };
    return withOthers(out, d, STATISTICS_KNOWN);
}

const SHIP_INFO_KNOWN = ['title', 'sub_title', 'all_date', 'selected_date', 'data'];
const PERIOD = /(\d{4}-\d{2}-\d{2})\s*至\s*(\d{4}-\d{2}-\d{2})/;
const CARD_KNOWN = ['title', 'value', 'unit', 'tooltip', 'description', 'img'];

/** shipinfo: the performance cards of one window. `selected_date` is the platform's echo of the window; `sub_title` states the period the numbers cover. */
export function readShipInfo(data) {
    const what = '现货激励 shipinfo';
    const d = objectOf(data, what);
    const selected = stringOf(d, 'selected_date', what, { nonEmpty: true });
    const options = listOf(d, 'all_date', what).map((o, i) => {
        if (!isObject(o)) throw changed(`${what}: all_date[${i}] is not an object`);
        return { value: stringOf(o, 'value', `${what}: all_date[${i}]`, { nonEmpty: true }), label: stringOf(o, 'label', `${what}: all_date[${i}]`) };
    });
    const subTitle = words(d, 'sub_title', what);
    const period = subTitle ? PERIOD.exec(subTitle.text) : null;
    const cards = listOf(d, 'data', what).map((c, i) => {
        if (!isObject(c)) throw changed(`${what}: data[${i}] is not an object`);
        const row = `${what}: data[${i}]`;
        const title = words(c, 'title', row);
        const value = words(c, 'value', row);
        if (!title || title.text === '') throw changed(`${row} has no title`);
        const unit = words(c, 'unit', row);
        const number = value && value.text.trim() !== '' && Number.isFinite(Number(value.text)) ? Number(value.text) : null;
        const out = { title: title.text, value: value ? value.text : null, valueNumber: number, unit: unit ? unit.text.trim() : null };
        const tooltip = optional(c, 'tooltip', 'string', row);
        if (tooltip !== undefined) out.tooltip = tooltip;
        const description = words(c, 'description', row);
        if (description && description.text !== '') out.description = description.text;
        return withOthers(out, c, CARD_KNOWN);
    });
    return withOthers({
        title: words(d, 'title', what)?.text ?? null,
        window: {
            selected, options, label: options.find((o) => o.value === selected)?.label ?? null,
            statedPeriod: period ? { from: period[1], to: period[2], calendarDays: Math.round((Date.parse(period[2]) - Date.parse(period[1])) / 86400000) + 1 } : null,
        },
        cards,
    }, d, SHIP_INFO_KNOWN);
}

const AWARD_KNOWN = ['title', 'text', 'rewards_list'];
const REWARD_KNOWN = ['value', 'href', 'img', 'tooltip_img', 'tooltip_style', 'style', 'action', 'status'];

/** selleraward: the cumulative rewards card — the platform's text per reward, its link and the page's action / status codes (passed through). */
export function readSellerAward(data) {
    const what = '现货激励 selleraward';
    const d = objectOf(data, what);
    const rewards = listOf(d, 'rewards_list', what).map((r, i) => {
        if (!isObject(r)) throw changed(`${what}: rewards_list[${i}] is not an object`);
        const row = `${what}: rewards_list[${i}]`;
        const text = words(r, 'value', row);
        if (!text) throw changed(`${row} has no value text`);
        const out = { text: text.text };
        if (typeof r.href === 'string' && r.href !== '') out.href = publicHref(r.href);
        const action = optional(r, 'action', 'number', row);
        const status = optional(r, 'status', 'number', row);
        if (action !== undefined) out.action = action;
        if (status !== undefined) out.status = status;
        return withOthers(out, r, REWARD_KNOWN);
    });
    return withOthers({ title: words(d, 'title', what)?.text ?? null, text: words(d, 'text', what)?.text ?? null, rewards }, d, AWARD_KNOWN);
}

const SKU_ROW_KNOWN = ['sku_id', 'item_id', 'sku_name', 'delivery_time', 'recommend_set_delivery_time', 'images', 'none_recommend_desc', 'ship_performance', 'expect_award'];

function deliveryTime(v, row, key) {
    if (v === undefined || v === null) return null;
    if (!isObject(v)) throw changed(`${row}: ${key} is not an object`);
    return { type: optional(v, 'time_type', 'string', `${row}: ${key}`) ?? null, value: optional(v, 'value', 'string', `${row}: ${key}`) ?? null, color: optional(v, 'color', 'string', `${row}: ${key}`) ?? null };
}

/**
 * listsku: the SKUs the platform suggests setting to a faster delivery time, inside a second `data`. A row is the ids, the delivery time now and the recommended one, and the
 * platform's performance and award texts; the SKU's name and its pictures are not in the default output.
 */
export function readSkuList(data) {
    const what = '现货激励 listsku';
    const outer = objectOf(data, what);
    const d = objectOf(outer.data, `${what}: data`);
    const rows = listOf(d, 'sku_infos', `${what}: data`).map((r, i) => {
        if (!isObject(r)) throw changed(`${what}: sku_infos[${i}] is not an object`);
        const row = `${what}: sku_infos[${i}]`;
        const out = { skuId: stringOf(r, 'sku_id', row, { nonEmpty: true }), itemId: stringOf(r, 'item_id', row, { nonEmpty: true }) };
        out.deliveryTime = deliveryTime(r.delivery_time, row, 'delivery_time');
        out.recommendedDeliveryTime = deliveryTime(r.recommend_set_delivery_time, row, 'recommend_set_delivery_time');
        for (const [key, name] of [['none_recommend_desc', 'noRecommendationNote'], ['ship_performance', 'shipPerformance'], ['expect_award', 'expectedAward']]) {
            const v = optional(r, key, 'string', row);
            if (v !== undefined) out[name] = v;
        }
        return withOthers(out, r, SKU_ROW_KNOWN);
    });
    return withOthers({ total: numberOf(d, 'total', `${what}: data`), rows }, d, ['sku_infos', 'total']);
}

/** listitem: {item_infos, total, all_item_total}. No row of it has been seen on the account (the answer was empty on the 发货负反馈 page), so a row is its id and its field names. */
export function readItemList(data) {
    const what = '现货激励 listitem';
    const d = objectOf(data, what);
    const rows = listOf(d, 'item_infos', what).map((r, i) => {
        if (!isObject(r)) throw changed(`${what}: item_infos[${i}] is not an object`);
        return { itemId: typeof r.item_id === 'string' && r.item_id !== '' ? r.item_id : null, fieldNames: Object.keys(r).sort() };
    });
    const out = { total: numberOf(d, 'total', what), rows };
    const all = optional(d, 'all_item_total', 'number', what);
    if (all !== undefined) out.allItemTotal = all;
    return withOthers(out, d, ['item_infos', 'total', 'all_item_total']);
}

/** itemaward: the item rewards of a month range, inside a second `data`: three counts and the rows (never seen: the account has none — id, the page's columns and field names). */
export function readItemAward(data) {
    const what = '现货激励 itemaward';
    const outer = objectOf(data, what);
    const d = objectOf(outer.data, `${what}: data`);
    const rows = listOf(d, 'item_infos', `${what}: data`).map((r, i) => {
        if (!isObject(r)) throw changed(`${what}: item_infos[${i}] is not an object`);
        return {
            itemId: typeof r.item_id === 'string' && r.item_id !== '' ? r.item_id : null,
            awards: Array.isArray(r.awards) && r.awards.every((a) => typeof a === 'string') ? r.awards : null,
            awardTime: typeof r.award_time === 'string' ? r.award_time : null,
            fieldNames: Object.keys(r).sort(),
        };
    });
    return withOthers({
        total: numberOf(d, 'total', `${what}: data`),
        spotShipTotal: numberOf(d, 'spot_ship_total', `${what}: data`),
        todayOr24HShipTotal: numberOf(d, 'today_or24_h_ship_total', `${what}: data`),
        rows,
    }, d, ['total', 'spot_ship_total', 'today_or24_h_ship_total', 'item_infos']);
}

/**
 * The month range of the item-award modal as the page sends it: the first day 00:00 of `from` to the last millisecond of the last day of `to`, Beijing time. The page disables
 * months before 2024-06 and after the current month (DetailModal `v(e)`), so those are refused before anything is sent.
 */
export function awardWindow(from, to, nowMonth) {
    for (const [name, value] of [['--award-from', from], ['--award-to', to]]) {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw usageError(`${name} must be a month YYYY-MM (got "${value}")`);
        if (value < AWARD_FIRST_MONTH) throw usageError(`${name} ${value} is before ${AWARD_FIRST_MONTH}, the first month the page offers`);
        if (value > nowMonth) throw usageError(`${name} ${value} is after the current month ${nowMonth}, which the page does not offer`);
    }
    if (to < from) throw usageError('--award-to is before --award-from');
    const [y, m] = to.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);       // day 0 of the next month = the last day of this one
    const firstDay = `${from}-01`;
    return { startMs: beijingDayStart(firstDay), endMs: beijingDayEnd(lastDay), from, to, firstDay, lastDay };
}

export const PROGRAM_UNITS = Object.freeze({
    percentages: 'presalePercentage, fastShipOrderPercentage, spotGoodsOrderPercentage: the answer\'s fields are named *_percentage and the values seen are whole numbers on a 0..100 scale (not fractions); '
        + 'source: the field names only (no page code reads this endpoint in the downloaded bundles)',
    cardValues: 'the performance cards (shipinfo): value and unit are the platform\'s own text ("12.34" with unit "%"); valueNumber is the text read as a number when it is one. Their definitions are the platform\'s tooltips',
    times: 'milliseconds since the epoch; shown in Beijing time. An update_time of a program that was never set is the time of the request (isRequestTime: true) — it is not a last-changed time',
    statuses: 'fourStatus / tenStatus (假一赔四 / 假一赔十) are the platform\'s codes: 0 is what the account answers while the 安心购 list shows the right as 未开通 — no page code in the downloaded bundles defines them. '
        + '安心购 status: seen 1 (已满足 / 已达标) and 2 (未开通 / 未达标); the statusText is the platform\'s',
    windows: 'the incentive page offers SEVEN_DAYS (近7天) and THIRTY_DAYS (近30天); shipinfo states the period it covers in its sub_title (statedPeriod: calendar days, inclusive, as the platform writes them)',
    lists: 'the SKU / item list is asked for SEVEN_DAYS as the page does (the rows carry no window, so the window cannot be checked on them); ids are platform ids, names and pictures are not output without --raw',
});

