// 运费宝 page (/app-order/freightService; frontend `fulfillmentserviceark`, md5, launcher 4.1.5-2, app 6.0.7): what the page reads and what it shows. Pure — no browser, no network.
// Read only: opening / closing the service (POST freight_insurance/switch), the item-dimension switch (POST fulfillment-data/item/switch), the annual-frame upgrade
// (POST fulfillment-data/upgrade_annual_frame) and the damage-compensation switch (POST set_seller_damage_compensate) are writes and are neither built nor registered.
//
// Where the requests come from (page code of formula-static/fulfillmentserviceark, downloaded bundles, 2026-10-13; the page's load capture of the same day agrees on the eight):
//   page load   GET  fulfillment-data/tab                                           tab list (SELLER = 全店开通运费宝, ITEM = 商品维度; the page shows tabs only when there are 2+)
//               GET  fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2   the shop's service state (S2's freight-insurance reads it too)
//               GET  fulfillment-data/privilege_activity ?need_applicable_activity=true&t=<ms>   the quote, the activities the shop can join / has joined, the page's button texts
//               GET  fulfillment-data/carriage_insurance/seller_statistics ?start_time&end_time&need_claim_num&need_insurance_num   「近1年服务 N 单，补贴 M 单」
//               GET  fulfillment-data/carriage_insurance/paltform_statistics (the platform's spelling)   「同行业超过 X 万商家的选择」
//               GET  fulfillment-data/carriage_insurance/notice                    the banner above the page
//               GET  fulfillment-data/insurance/list_cancel_reason                 the close-service modal's reasons (and the platform's retention words)
//               GET  kv/common ?biz=fulfillment&scene=service&keys=FULFILLMENT_SERVICE_OPEN_GUIDE_FAQ   the FAQ block
//   a click     GET  fulfillment-data/items ?page_no&page_size&tab_value=TOTAL|OPEN&search_key        商品维度 tab (only an account whose tab list has an ITEM tab sees it)
//               GET  fulfillment-data/carraige_insurance/list ?page_index&page_size&need_total&status&insurance_type&package_id&effect_*_time&claim_*_time   服务记录 tab / record page
//               GET  fulfillment-data/carriage_insurance/check                     before the open modal: the deposit / balance pre-check (errors 510 / 511 / 512 = no)
//               GET  sltms/pre_check_open_carriage_insurance                       before the open modal: the risk-control pre-check ({allowOpen, title, content})
//               POST fulfillment-data/list_seller_operation_log {page_num, page_size, seller_id}   the 操作日志 modal
//
// Units and meanings are the page code's, and where the account has no instance of a thing (a policy, a record, an applied activity, a log entry) its row shape is the page code's
// column list — never seen live — and the reader says so: such rows are passed by name, not guessed.

import { addMonths, beijingDayStart, todayInShanghai } from '../dates.mjs';
import { changed, dslText, isObject, objectOf, stamp, updateStamp } from './fulfillment-common.mjs';

export const SERVICE_APP = 'fulfillmentserviceark';

export const SERVICE_PATHS = Object.freeze({
    tab: 'edith:/fulfillment-data/tab',
    status: 'edith:/fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2',
    privilege: 'edith:/fulfillment-data/privilege_activity',
    sellerStatistics: 'edith:/fulfillment-data/carriage_insurance/seller_statistics',
    platformStatistics: 'edith:/fulfillment-data/carriage_insurance/paltform_statistics',     // the platform's spelling
    notice: 'edith:/fulfillment-data/carriage_insurance/notice',
    cancelReasons: 'edith:/fulfillment-data/insurance/list_cancel_reason',
    kv: 'edith:/kv/common',
    items: 'edith:/fulfillment-data/items',
    records: 'edith:/fulfillment-data/carraige_insurance/list',                               // the platform's spelling
    openCheck: 'edith:/fulfillment-data/carriage_insurance/check',
    riskCheck: 'edith:/sltms/pre_check_open_carriage_insurance',
    operationLog: 'edith:/fulfillment-data/list_seller_operation_log',
    sellerInfo: 'edith:/seller/info/v2',
});

export const FAQ_KEY = 'FULFILLMENT_SERVICE_OPEN_GUIDE_FAQ';

// ── the page's dictionaries (page code: fulfillmentserviceark chunk 638 modules 19585 / 88874, chunk 428 module 74087, chunk 821 module 68987) ──

/** Tab values of the page (module 68987 `b`) and the item sub-tabs (`iU`). */
export const TAB_VALUES = Object.freeze({ SELLER: 'SELLER', ITEM: 'ITEM' });
export const ITEM_TABS = Object.freeze({ TOTAL: 'TOTAL', OPEN: 'OPEN' });
/** The two versions of the service (module 19585 `FH`): the shop's `type`, and the entries of `valid_types`. */
export const SERVICE_TYPES = Object.freeze({ STANDARD: '普通版', ECONOMY: '低价版' });
/** Activity types (module 40046 `g`). */
export const ACTIVITY_TYPES = Object.freeze({ 1: 'LONG_TERM', 2: 'SHORT_TERM', 3: 'TIERED_DISCOUNT', 4: 'SPOT_INCENTIVE', 5: 'FIXED_PRICE' });
/** The record page's service statuses (module 74087 `ev`) — 已补贴 / 补贴异常 here, 已赔付 / 赔付异常 on the order and after-sale detail cards. */
export const RECORD_STATUSES = Object.freeze({ 1: '待生效', 2: '生效中', 3: '已补贴', 4: '补贴异常', 5: '已取消', 6: '已终止', 7: '生效异常' });
/** The record page's 商家版 / 平台版 switch (module 74087 `eg`). */
export const INSURANCE_TYPES = Object.freeze({ 1: 'SELLER', 2: 'PLATFORM' });
/** Error codes of the open pre-check the page maps to a "暂不支持开通运费宝" modal (module 19585 `IW`; the page's words). */
export const OPEN_CHECK_CODES = Object.freeze({
    510: '你的店铺余额账户存在欠款，暂不支持开通运费宝服务。足额缴纳保证金且店铺余额账户无欠款，可开通运费宝服务。',
    511: '你未足额缴纳保证金，暂不支持开通运费宝服务。足额缴纳保证金且店铺余额账户无欠款，可开通运费宝服务。',
    512: '你的店铺余额账户存在欠款且保证金未足额缴纳，暂不支持开通运费宝服务。足额缴纳保证金且店铺余额账户无欠款，可开通运费宝服务。',
});

// ── small typed readers (the answers mix snake_case and camelCase keys; a reader names the key the answer really has) ──

const has = (o, k) => o[k] !== undefined && o[k] !== null;
function pick(o, keys) {
    for (const key of keys) if (has(o, key)) return { key, value: o[key] };
    return null;
}
const absent = (o, keys) => (pick(o, keys) === null ? 'absent' : typeof pick(o, keys).value);

function reqNumber(o, keys, what) {
    const hit = pick(o, keys);
    if (!hit || typeof hit.value !== 'number' || !Number.isFinite(hit.value)) throw changed(`${what}: "${keys[0]}" is not a number (${absent(o, keys)}); a missing number is not zero`);
    return hit.value;
}
function optNumber(o, keys, what) {
    const hit = pick(o, keys);
    if (!hit) return undefined;
    if (typeof hit.value !== 'number' || !Number.isFinite(hit.value)) throw changed(`${what}: "${hit.key}" is not a number (${typeof hit.value})`);
    return hit.value;
}
function reqBool(o, keys, what) {
    const hit = pick(o, keys);
    if (!hit || typeof hit.value !== 'boolean') throw changed(`${what}: "${keys[0]}" is not a boolean (${absent(o, keys)}); a missing flag is not "false"`);
    return hit.value;
}
function optBool(o, keys, what) {
    const hit = pick(o, keys);
    if (!hit) return undefined;
    if (typeof hit.value !== 'boolean') throw changed(`${what}: "${hit.key}" is not a boolean (${typeof hit.value})`);
    return hit.value;
}
function reqString(o, keys, what, { nonEmpty = false } = {}) {
    const hit = pick(o, keys);
    if (!hit || typeof hit.value !== 'string' || (nonEmpty && hit.value.trim() === '')) throw changed(`${what}: "${keys[0]}" is not ${nonEmpty ? 'a non-empty ' : 'a '}string (${absent(o, keys)})`);
    return hit.value;
}
function optString(o, keys, what) {
    const hit = pick(o, keys);
    if (!hit) return undefined;
    if (typeof hit.value !== 'string') throw changed(`${what}: "${hit.key}" is not a string (${typeof hit.value})`);
    return hit.value;
}
function reqList(o, keys, what) {
    const hit = pick(o, keys);
    if (!hit || !Array.isArray(hit.value)) throw changed(`${what}: "${keys[0]}" is not a list (${absent(o, keys)}); a missing list is not an empty result`);
    return hit.value;
}
function optList(o, keys, what) {
    const hit = pick(o, keys);
    if (!hit) return undefined;
    if (!Array.isArray(hit.value)) throw changed(`${what}: "${hit.key}" is not a list (${typeof hit.value})`);
    return hit.value;
}
function optObject(o, keys, what) {
    const hit = pick(o, keys);
    if (!hit) return undefined;
    if (!isObject(hit.value)) throw changed(`${what}: "${hit.key}" is not an object`);
    return hit.value;
}
/** The keys of `o` that none of the reader's names covers, sorted. */
const unknown = (o, known) => Object.keys(o).filter((k) => !known.flat().includes(k)).sort();
const withOthers = (out, o, known, withheld = []) => {
    const others = unknown(o, [...known, ...withheld]);
    const held = withheld.filter((k) => k in o);
    return { ...out, ...(others.length ? { otherFields: others } : {}), ...(held.length ? { withheld: held } : {}) };
};

/** A link of the platform without its query string (it carries tracking parameters); a path-only link is kept as a path. */
export function bareLink(href) {
    if (typeof href !== 'string' || href.trim() === '') return null;
    try {
        const u = new URL(href);
        return `${u.origin}${u.pathname}`;
    } catch {
        return href.startsWith('/') ? href.split(/[?#]/)[0] : null;
    }
}

/** A platform text that may carry `{{ "type": …, "content": … }}` segments: { text, links[] } with the links' queries dropped; `unparsed` counts segments that were not JSON. */
export function pageText(input) {
    const { text, links, unparsed } = dslText(input);
    return { text, ...(links.length ? { links: links.map((l) => ({ text: l.content, href: bareLink(l.href) })) } : {}), ...(unparsed ? { unparsedSegments: unparsed } : {}) };
}

// ── the eight loads of the page ──

/** tab: {tab_list: [{tab_text, tab_value, sub_tab_list?: [{tab_value, tab_text, tab_count, agreement_text?}]}]}. The page shows tabs when there are two or more (module 68987 `u`). */
export function readTabs(data) {
    const what = '运费宝 tab';
    const d = objectOf(data, what);
    const list = reqList(d, ['tab_list', 'tabList'], what);
    const tabs = list.map((t, i) => {
        const row = `${what}: tab_list[${i}]`;
        if (!isObject(t)) throw changed(`${row} is not an object`);
        const out = { value: reqString(t, ['tab_value', 'tabValue'], row, { nonEmpty: true }), text: reqString(t, ['tab_text', 'tabText'], row) };
        const sub = optList(t, ['sub_tab_list', 'subTabList'], row);
        if (sub !== undefined) {
            out.subTabs = sub.map((s, j) => {
                const srow = `${row}.sub_tab_list[${j}]`;
                if (!isObject(s)) throw changed(`${srow} is not an object`);
                const o = { value: reqString(s, ['tab_value', 'tabValue'], srow, { nonEmpty: true }), text: reqString(s, ['tab_text', 'tabText'], srow) };
                const count = optNumber(s, ['tab_count', 'tabCount'], srow);
                if (count !== undefined) o.count = count;
                const agreement = optString(s, ['agreement_text', 'agreementText'], srow);
                if (agreement !== undefined) o.agreement = pageText(agreement);
                return withOthers(o, s, [['tab_value', 'tabValue'], ['tab_text', 'tabText'], ['tab_count', 'tabCount'], ['agreement_text', 'agreementText']]);
            });
        }
        return withOthers(out, t, [['tab_value', 'tabValue'], ['tab_text', 'tabText'], ['sub_tab_list', 'subTabList']]);
    });
    const values = tabs.map((t) => t.value);
    return {
        tabs,
        tabsShown: tabs.length > 1,
        hasSellerTab: values.includes(TAB_VALUES.SELLER),
        hasItemTab: values.includes(TAB_VALUES.ITEM),
        unknownTabValues: values.filter((v) => !Object.values(TAB_VALUES).includes(v)),
    };
}

/** get_seller_carriage_insurance_v2: {seller_carriage_insurance: {carriage_insurance_enabled, finance_balance_fen, itemOpenCount, insurance_update_time, type?}}. */
export function readServiceStatus(data, now) {
    const what = '运费宝 get_seller_carriage_insurance_v2';
    const d = objectOf(data, what);
    const s = objectOf(d.seller_carriage_insurance, `${what}: seller_carriage_insurance`);
    const here = `${what}: seller_carriage_insurance`;
    const out = { enabled: reqBool(s, ['carriage_insurance_enabled'], here), financeBalanceFen: reqNumber(s, ['finance_balance_fen'], here) };
    const type = optString(s, ['type'], here);
    if (type !== undefined) out.type = { value: type, name: SERVICE_TYPES[type] ?? null };
    const count = optNumber(s, ['itemOpenCount', 'item_open_count'], here);
    if (count !== undefined) out.openItemCount = count;
    const upd = optNumber(s, ['insurance_update_time', 'insuranceUpdateTime'], here);
    if (upd !== undefined) out.updateTime = updateStamp(upd, now);
    const known = [['carriage_insurance_enabled'], ['finance_balance_fen'], ['type'], ['itemOpenCount', 'item_open_count'], ['insurance_update_time', 'insuranceUpdateTime']];
    const top = unknown(d, [['seller_carriage_insurance']]);
    return { ...withOthers(out, s, known), ...(top.length ? { otherAnswerFields: top } : {}) };
}

const ACTIVITY_WITHHELD = ['modifier', 'seller_pool_id', 'sellerPoolId'];

/** One activity of the quote: its identity, type, the days / discount it states and its window; the staff name that last edited it, the seller pool and the banner picture are not output. */
function readActivity(a, where) {
    if (!isObject(a)) throw changed(`${where} is not an object`);
    const out = { id: pick(a, ['id']) ? a.id : null, name: reqString(a, ['name'], where) };
    if (out.id !== null && typeof out.id !== 'number' && typeof out.id !== 'string') throw changed(`${where}: "id" is neither a number nor a string`);
    const type = reqNumber(a, ['activity_type', 'activityType'], where);
    out.type = type;
    out.typeName = ACTIVITY_TYPES[type] ?? null;
    for (const [key, names] of [['status', ['status']], ['displayStatus', ['display_status', 'displayStatus']], ['discount', ['discount']], ['discountDays', ['discount_day', 'discountDay']],
        ['discountFixedAmount', ['discount_fixed_amount', 'discountFixedAmount']], ['priority', ['priority']], ['privilegeKey', ['privilege_key', 'privilegeKey']]]) {
        const v = optNumber(a, names, where);
        if (v !== undefined) out[key] = v;
    }
    for (const [key, names] of [['startTime', ['start_time', 'startTime']], ['endTime', ['end_time', 'endTime']], ['createTime', ['create_time', 'createTime']], ['updateTime', ['update_time', 'updateTime']]]) {
        const v = optNumber(a, names, where);
        if (v !== undefined) out[key] = stamp(v);
    }
    const extra = optObject(a, ['carriage_insurance_extra_attr', 'carriageInsuranceExtraAttr'], where);
    if (extra !== undefined) {
        const e = {};
        const sub = optNumber(extra, ['activity_sub_type', 'activitySubType'], `${where}: extra`);
        if (sub !== undefined) e.activitySubType = sub;
        const tiers = optList(extra, ['tiered_quantitys', 'tieredQuantitys'], `${where}: extra`);
        if (tiers !== undefined) {
            e.tieredQuantities = tiers.map((t, i) => {
                if (!isObject(t)) throw changed(`${where}: extra.tiered_quantitys[${i}] is not an object`);
                return { quantity: reqNumber(t, ['quantity'], `${where}: extra.tiered_quantitys[${i}]`), value: reqNumber(t, ['value'], `${where}: extra.tiered_quantitys[${i}]`) };
            });
        }
        out.extra = withOthers(e, extra, [['activity_sub_type', 'activitySubType'], ['tiered_quantitys', 'tieredQuantitys']], ['banner_image', 'bannerImage']);
    }
    return withOthers(out, a, [['id'], ['name'], ['activity_type', 'activityType'], ['status'], ['display_status', 'displayStatus'], ['discount'], ['discount_day', 'discountDay'],
        ['discount_fixed_amount', 'discountFixedAmount'], ['priority'], ['privilege_key', 'privilegeKey'], ['start_time', 'startTime'], ['end_time', 'endTime'], ['create_time', 'createTime'],
        ['update_time', 'updateTime'], ['carriage_insurance_extra_attr', 'carriageInsuranceExtraAttr']], ACTIVITY_WITHHELD);
}

const BUTTON_KNOWN = [['button_name', 'buttonName'], ['hint'], ['disable'], ['with_activity', 'withActivity'], ['action']];

/** The page's setting buttons (activity_text_ext.setting_btn_list): the button's words and the confirm modal it opens (texts only — nothing is pressed). */
function readButtons(list, where) {
    return list.map((b, i) => {
        const row = `${where}.setting_btn_list[${i}]`;
        if (!isObject(b)) throw changed(`${row} is not an object`);
        const out = { name: reqString(b, ['button_name', 'buttonName'], row) };
        const hint = optString(b, ['hint'], row);
        if (hint !== undefined && hint !== '') out.hint = hint;
        const disabled = optBool(b, ['disable'], row);
        if (disabled !== undefined) out.disabled = disabled;
        const withActivity = optBool(b, ['with_activity', 'withActivity'], row);
        if (withActivity !== undefined) out.withActivity = withActivity;
        const action = optObject(b, ['action'], row);
        if (action !== undefined) {
            const a = {};
            const type = optString(action, ['type'], `${row}.action`);
            if (type !== undefined) a.type = type;
            const content = optString(action, ['content'], `${row}.action`);
            if (content !== undefined) a.content = pageText(content);
            const cfg = optObject(action, ['filter_config', 'filterConfig'], `${row}.action`);
            if (cfg !== undefined) {
                const box = optBool(cfg, ['checkbox'], `${row}.action.filter_config`);
                if (box !== undefined) a.checkbox = box;
            }
            out.action = withOthers(a, action, [['type'], ['content'], ['filter_config', 'filterConfig']]);
        }
        return withOthers(out, b, BUTTON_KNOWN);
    });
}

/**
 * privilege_activity: {carriage_insurance_activity_record: {…}} — the quote (the premium numbers are 分: the page divides by 100 and prints 「X 元/单」), the activities the shop can join
 * (applicable_activity_list: each {activity, estimated_discount_premium, economy_estimated_discount_premium}), the one it has joined (applied_activity), the annual-frame fields and the
 * texts of the page's buttons (activity_text_ext). The record's own carriage_insurance_enabled is read next to the service state's — they are compared by the command.
 */
export function readPrivilegeActivity(data) {
    const what = '运费宝 privilege_activity';
    const d = objectOf(data, what);
    const rec = objectOf(pick(d, ['carriage_insurance_activity_record', 'carriageInsuranceActivityRecord'])?.value, `${what}: carriage_insurance_activity_record`);
    const here = `${what}: carriage_insurance_activity_record`;
    const quote = { redPremiumFen: reqNumber(rec, ['red_premium', 'redPremium'], here) };
    for (const [key, names] of [['redOriginPremiumFen', ['red_origin_premium', 'redOriginPremium']], ['economyPremiumFen', ['economy_premium', 'economyPremium']],
        ['economyOriginPremiumFen', ['economy_origin_premium', 'economyOriginPremium']], ['externalPremium', ['external_premium', 'externalPremium']]]) {
        const v = optNumber(rec, names, here);
        if (v !== undefined) quote[key] = v;
    }
    const validTypes = optList(rec, ['valid_types', 'validTypes'], here);
    if (validTypes !== undefined) {
        if (!validTypes.every((t) => typeof t === 'string')) throw changed(`${here}: valid_types is not a list of strings`);
        quote.validTypes = validTypes;
    }
    const risk = optBool(rec, ['enable_risk_rate_premium', 'enableRiskRatePremium'], here);
    if (risk !== undefined) quote.riskRatePremiumEnabled = risk;

    const applicableRaw = reqList(rec, ['applicable_activity_list', 'applicableActivityList'], here);
    const applicable = applicableRaw.map((row, i) => {
        const where = `${here}: applicable_activity_list[${i}]`;
        if (!isObject(row)) throw changed(`${where} is not an object`);
        const activity = readActivity(pick(row, ['activity'])?.value, `${where}.activity`);
        for (const [key, names] of [['estimatedDiscountPremiumFen', ['estimated_discount_premium', 'estimatedDiscountPremium']],
            ['economyEstimatedDiscountPremiumFen', ['economy_estimated_discount_premium', 'economyEstimatedDiscountPremium']]]) {
            const v = optNumber(row, names, where);
            if (v !== undefined) activity[key] = v;
        }
        const others = unknown(row, [['activity'], ['estimated_discount_premium', 'estimatedDiscountPremium'], ['economy_estimated_discount_premium', 'economyEstimatedDiscountPremium']]);
        return others.length ? { ...activity, rowOtherFields: others } : activity;
    });

    const out = { quote, applicable };
    const enabled = optBool(rec, ['carriage_insurance_enabled', 'carriageInsuranceEnabled'], here);
    if (enabled !== undefined) out.enabled = enabled;

    // the joined activity: never seen live (the account has none) — its scalar fields by the page's names, anything else by name only
    const applied = optObject(rec, ['applied_activity', 'appliedActivity'], here);
    if (applied !== undefined) {
        const a = {};
        const unreadable = [];
        for (const [key, names, type] of [['activityId', ['activity_id', 'activityId'], 'number'], ['activityType', ['activity_type', 'activityType'], 'number'], ['discountDays', ['discount_day', 'discountDay'], 'number'],
            ['discount', ['discount'], 'number'], ['discountCount', ['discount_count', 'discountCount'], 'number'], ['startTime', ['start_time', 'startTime'], 'ms'], ['endTime', ['end_time', 'endTime'], 'ms']]) {
            const hit = pick(applied, names);
            if (!hit) continue;
            if (typeof hit.value !== 'number' || !Number.isFinite(hit.value)) { unreadable.push(hit.key); continue; }
            a[key] = type === 'ms' ? stamp(hit.value) : hit.value;
        }
        out.applied = { ...a, ...(unreadable.length ? { unreadable } : {}), fieldNames: Object.keys(applied).sort(), shapeSource: 'page code (never seen live: the account has no joined activity)' };
        if ('activityType' in a) out.applied.typeName = ACTIVITY_TYPES[a.activityType] ?? null;
    } else {
        out.applied = null;
    }

    const annual = {};
    for (const [key, names, kind] of [['isAnnualFrame', ['is_annual_frame', 'isAnnualFrame'], 'bool'], ['canUpgradeToAnnualFrame', ['can_upgrade_to_annual_frame', 'canUpgradeToAnnualFrame'], 'bool'],
        ['isRectifying', ['is_rectifying', 'isRectifying'], 'bool'], ['rectifyDeadline', ['rectify_deadline', 'rectifyDeadline'], 'string'],
        ['targetOrderCount', ['annual_frame_target_order_count', 'annualFrameTargetOrderCount'], 'number'], ['estimatedSavingsFen', ['annual_frame_estimated_savings', 'annualFrameEstimatedSavings'], 'number'],
        ['savedAmountFen', ['annual_frame_saved_amount', 'annualFrameSavedAmount'], 'number'], ['savedOrderCount', ['annual_frame_saved_order_count', 'annualFrameSavedOrderCount'], 'number']]) {
        const v = kind === 'bool' ? optBool(rec, names, here) : kind === 'string' ? optString(rec, names, here) : optNumber(rec, names, here);
        if (v !== undefined) annual[key] = v;
    }
    out.annualFrame = annual;

    const cancel = optObject(rec, ['cancel_action', 'cancelAction'], here);
    if (cancel !== undefined) {
        const c = {};
        const content = optString(cancel, ['content'], `${here}: cancel_action`);
        if (content !== undefined) c.content = pageText(content);
        out.cancelAction = withOthers(c, cancel, [['content']]);
    }

    const ext = optObject(rec, ['activity_text_ext', 'activityTextExt'], here);
    if (ext !== undefined) {
        const w = `${here}: activity_text_ext`;
        const t = {};
        for (const [key, names] of [['tagText', ['tag_text', 'tagText']]]) {
            const v = optString(ext, names, w);
            if (v !== undefined) t[key] = v;
        }
        for (const [key, names] of [['subTitle', ['sub_title', 'subTitle']], ['promptText', ['prompt_text', 'promptText']], ['noticePromotionText', ['notice_promotion_text', 'noticePromotionText']]]) {
            const v = optString(ext, names, w);
            if (v !== undefined) t[key] = pageText(v);
        }
        for (const [key, names] of [['closePriceInfo', ['close_price_info', 'closePriceInfo']], ['closeCheckbox', ['close_checkbox', 'closeCheckbox']]]) {
            const v = optBool(ext, names, w);
            if (v !== undefined) t[key] = v;
        }
        const buttons = optList(ext, ['setting_btn_list', 'settingBtnList'], w);
        if (buttons !== undefined) t.buttons = readButtons(buttons, w);
        out.pageTexts = withOthers(t, ext, [['tag_text', 'tagText'], ['sub_title', 'subTitle'], ['prompt_text', 'promptText'], ['notice_promotion_text', 'noticePromotionText'],
            ['close_price_info', 'closePriceInfo'], ['close_checkbox', 'closeCheckbox'], ['setting_btn_list', 'settingBtnList']]);
    }

    return withOthers(out, rec, [['red_premium', 'redPremium'], ['red_origin_premium', 'redOriginPremium'], ['economy_premium', 'economyPremium'], ['economy_origin_premium', 'economyOriginPremium'],
        ['external_premium', 'externalPremium'], ['valid_types', 'validTypes'], ['enable_risk_rate_premium', 'enableRiskRatePremium'], ['applicable_activity_list', 'applicableActivityList'],
        ['carriage_insurance_enabled', 'carriageInsuranceEnabled'], ['applied_activity', 'appliedActivity'], ['is_annual_frame', 'isAnnualFrame'],
        ['can_upgrade_to_annual_frame', 'canUpgradeToAnnualFrame'], ['is_rectifying', 'isRectifying'], ['rectify_deadline', 'rectifyDeadline'],
        ['annual_frame_target_order_count', 'annualFrameTargetOrderCount'], ['annual_frame_estimated_savings', 'annualFrameEstimatedSavings'],
        ['annual_frame_saved_amount', 'annualFrameSavedAmount'], ['annual_frame_saved_order_count', 'annualFrameSavedOrderCount'], ['cancel_action', 'cancelAction'],
        ['activity_text_ext', 'activityTextExt']]);
}

/** The page's one-year statistics window (module 14098 fetchBaseInfo): from 00:00 of today a year ago to now, Beijing time, milliseconds. */
export function oneYearWindow(now) {
    const today = todayInShanghai(now);
    const from = addMonths(today, -12);
    return { from, to: today, startMs: beijingDayStart(from), endMs: now.getTime() };
}

/** The record page's data board default (module 74087 Metrics): from 00:00 of the first of this month to 23:59:59 of today, Beijing time, milliseconds. */
export function monthToDateWindow(now) {
    const today = todayInShanghai(now);
    const first = `${today.slice(0, 7)}-01`;
    return { from: first, to: today, startMs: beijingDayStart(first), endMs: Date.parse(`${today}T23:59:59.000+08:00`) };
}

/** privilege_activity query in the page's key order: the flag it passes and the cache-buster `t` the service wrapper adds (milliseconds). */
export const privilegeQuery = (nowMs) => ({ need_applicable_activity: true, t: nowMs });

/** seller_statistics query, in the page's key order: the one-year card asks the insurance and claim counts, the record page's board the claim count and the claim amount. */
export const sellerStatisticsQuery = ({ startMs, endMs, board = false }) => (board
    ? { start_time: startMs, end_time: endMs, need_claim_num: true, need_claim_amount: true }
    : { start_time: startMs, end_time: endMs, need_claim_num: true, need_insurance_num: true });

/** seller_statistics: {statistics: {insurance_num, claim_num, claim_amount_fen}} — the counts asked for must be there; the amount is 分 by its name and is passed whenever it is. */
export function readSellerStatistics(data, { board = false } = {}) {
    const what = '运费宝 seller_statistics';
    const d = objectOf(data, what);
    const s = objectOf(d.statistics, `${what}: statistics`);
    const here = `${what}: statistics`;
    const out = { claimNum: reqNumber(s, ['claim_num', 'claimNum'], here) };
    if (board) out.claimAmountFen = reqNumber(s, ['claim_amount_fen', 'claimAmountFen'], here);
    else {
        out.insuranceNum = reqNumber(s, ['insurance_num', 'insuranceNum'], here);
        const amount = optNumber(s, ['claim_amount_fen', 'claimAmountFen'], here);
        if (amount !== undefined) out.claimAmountFen = amount;
    }
    return withOthers(out, s, [['claim_num', 'claimNum'], ['insurance_num', 'insuranceNum'], ['claim_amount_fen', 'claimAmountFen']]);
}

/** paltform_statistics: {statistics: {platform_seller_num}} — the page shows (n / 10000).toFixed(2) as 「万商家」. */
export function readPlatformStatistics(data) {
    const what = '运费宝 paltform_statistics';
    const d = objectOf(data, what);
    const s = objectOf(d.statistics, `${what}: statistics`);
    const n = reqNumber(s, ['platform_seller_num', 'platformSellerNum'], `${what}: statistics`);
    return withOthers({ platformSellerNum: n, platformSellerWan: Number((n / 1e4).toFixed(2)) }, s, [['platform_seller_num', 'platformSellerNum']]);
}

/** notice: {notice: {notifications: [{content, web: {action, link, text}, app?: {…}}]}}. Links lose their query strings (tracking parameters). */
export function readNotice(data) {
    const what = '运费宝 notice';
    const d = objectOf(data, what);
    const n = objectOf(d.notice, `${what}: notice`);
    const list = reqList(n, ['notifications'], `${what}: notice`);
    const notifications = list.map((row, i) => {
        const where = `${what}: notifications[${i}]`;
        if (!isObject(row)) throw changed(`${where} is not an object`);
        const out = { content: pageText(reqString(row, ['content'], where)) };
        for (const [key, names] of [['web', ['web']], ['app', ['app']]]) {
            const o = optObject(row, names, where);
            if (o === undefined) continue;
            const l = {};
            const action = optString(o, ['action'], `${where}.${key}`);
            if (action !== undefined) l.action = action;
            const text = optString(o, ['text'], `${where}.${key}`);
            if (text !== undefined) l.text = pageText(text);
            const link = optString(o, ['link'], `${where}.${key}`);
            if (link !== undefined) l.href = bareLink(link);
            out[key] = withOthers(l, o, [['action'], ['text'], ['link']]);
        }
        return withOthers(out, row, [['content'], ['web'], ['app']]);
    });
    return withOthers({ notifications }, n, [['notifications']]);
}

/** list_cancel_reason: {open, closeReasons: [{code, message, type, retention}]} (camelCase on the wire). The retention is the platform's words shown after a reason is picked. */
export function readCancelReasons(data) {
    const what = '运费宝 list_cancel_reason';
    const d = objectOf(data, what);
    const open = reqBool(d, ['open'], what);
    const list = reqList(d, ['closeReasons', 'close_reasons'], what);
    const seen = new Set();
    const problems = [];
    const reasons = list.map((r, i) => {
        const where = `${what}: closeReasons[${i}]`;
        if (!isObject(r)) throw changed(`${where} is not an object`);
        const code = reqNumber(r, ['code'], where);
        if (seen.has(code)) problems.push(`the reason code ${code} is listed twice`);
        seen.add(code);
        const out = { code, text: reqString(r, ['message'], where), inputType: reqString(r, ['type'], where) };
        const retention = optString(r, ['retention'], where);
        if (retention !== undefined && retention !== '') out.retention = pageText(retention);
        return withOthers(out, r, [['code'], ['message'], ['type'], ['retention']]);
    });
    return { open, reasons, problems };
}

/** The kv/common query: keys joined with a comma, in the page's order (biz, scene, keys). */
export const kvQuery = (keys) => ({ biz: 'fulfillment', scene: 'service', keys: keys.join(',') });

/**
 * kv/common: {kvList: [{biz, scene, key, value}]}, value the TEXT of a JSON document. Returns the parsed document of each asked key (null when the answer does not carry it) — a
 * value that is not JSON text is SCHEMA_MISMATCH (the page would fall back to a default; this reader does not).
 */
export function readKv(data, keys) {
    const what = 'kv/common';
    const d = objectOf(data, what);
    const list = reqList(d, ['kvList'], what);
    const byKey = new Map();
    for (const [i, row] of list.entries()) {
        if (!isObject(row)) throw changed(`${what}: kvList[${i}] is not an object`);
        byKey.set(reqString(row, ['key'], `${what}: kvList[${i}]`, { nonEmpty: true }), row);
    }
    const docs = {};
    const missing = [];
    for (const key of keys) {
        const row = byKey.get(key);
        if (!row) { docs[key] = null; missing.push(key); continue; }
        const text = reqString(row, ['value'], `${what}: ${key}`);
        try {
            docs[key] = JSON.parse(text);
        } catch {
            throw changed(`${what}: the value of ${key} is not JSON text`);
        }
    }
    return { docs, missing, otherKeys: [...byKey.keys()].filter((k) => !keys.includes(k)).sort() };
}

/**
 * One FAQ line: a plain text (which may carry `{{ … }}` segments) or the JSON text of a DynamicString {content: "{{NAME}}", components: {NAME: {type: "link", props: {href, content}}}}
 * (seen in the shop's FAQ answer: the 《运费宝服务费说明》 and 《服务条款协议》 links). Returns { text, links? }.
 */
export function faqLine(line, where = 'FAQ line') {
    if (typeof line !== 'string') throw changed(`${where} is not a string`);
    const trimmed = line.trim();
    if (trimmed.startsWith('{')) {
        let o = null;
        try { o = JSON.parse(trimmed); } catch { /* text that begins with a brace stays text */ }
        if (isObject(o) && o.type === 'DynamicString' && typeof o.content === 'string') {
            const links = [];
            const text = o.content.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (whole, name) => {
                const c = isObject(o.components) ? o.components[name] : undefined;
                const props = isObject(c) && isObject(c.props) ? c.props : null;
                if (!props || typeof props.content !== 'string') return whole;
                if (c.type === 'link' && typeof props.href === 'string') links.push({ text: props.content, href: bareLink(props.href) });
                return props.content;
            });
            return { text, ...(links.length ? { links } : {}) };
        }
    }
    return pageText(line);
}

/** The FAQ document {type, key, version, value: [{title, contents: [line]}]} → [{ title, lines[] }]. */
export function readFaq(doc, key = FAQ_KEY) {
    const what = `kv ${key}`;
    if (!isObject(doc)) throw changed(`${what}: the document is not an object`);
    const list = reqList(doc, ['value'], what);
    const items = list.map((item, i) => {
        const where = `${what}: value[${i}]`;
        if (!isObject(item)) throw changed(`${where} is not an object`);
        const contents = reqList(item, ['contents'], where);
        return { title: pageText(reqString(item, ['title'], where)).text, lines: contents.map((c, j) => faqLine(c, `${where}.contents[${j}]`)) };
    });
    const out = { items };
    const version = optNumber(doc, ['version'], what);
    if (version !== undefined) out.version = version;
    const type = optString(doc, ['type'], what);
    if (type !== undefined) out.type = type;
    return out;
}

// ── the click-time reads ──

/** The items request in the page's key order (module 68987 i$): page_no from 1, ten rows, the sub-tab, the search box (id or name; the 已开通 tab says id only). */
export const itemsQuery = ({ pageNo, pageSize, tab, search }) => ({ page_no: pageNo, page_size: pageSize, tab_value: tab, ...(search ? { search_key: search } : {}) });

const ITEM_ROW_KNOWN = [['item_id', 'itemId'], ['item_status', 'itemStatus'], ['item_status_text', 'itemStatusText'], ['carriage_insurance_status', 'carriageInsuranceStatus'],
    ['carriage_insurance_status_text', 'carriageInsuranceStatusText'], ['check_box', 'checkBox'], ['check_box_text', 'checkBoxText'], ['linked'], ['strategy_name', 'strategyName']];
const ITEM_ROW_WITHHELD = ['item_name', 'itemName', 'image', 'price', 'stock'];

/**
 * items: {item_info: {items: [...], count}}. A row is the item's id, its sale state and its service state with the platform's words, whether the page lets it be ticked (check_box: true
 * is a DISABLED tick box — the page's getCheckboxProps) and, when the item is tied to a strategy, that. The item's name, picture, price text and stock text are not output (--raw).
 */
export function readItems(data) {
    const what = '运费宝 items';
    const d = objectOf(data, what);
    const info = objectOf(pick(d, ['item_info', 'itemInfo'])?.value, `${what}: item_info`);
    const list = reqList(info, ['items'], `${what}: item_info`);
    const countHit = pick(info, ['count']);
    if (!countHit || typeof countHit.value !== 'number' || !Number.isFinite(countHit.value) || countHit.value < 0) {
        throw changed(`${what}: item_info: "count" is not a row count (${absent(info, ['count'])}; the keys of item_info are ${Object.keys(info).sort().join(', ') || '(none)'}); a missing total is not zero`);
    }
    const count = countHit.value;
    const rows = list.map((r, i) => {
        const where = `${what}: item_info.items[${i}]`;
        if (!isObject(r)) throw changed(`${where} is not an object`);
        const out = { itemId: reqString(r, ['item_id', 'itemId'], where, { nonEmpty: true }) };
        const status = optNumber(r, ['item_status', 'itemStatus'], where);
        if (status !== undefined) out.itemStatus = status;
        const statusText = optString(r, ['item_status_text', 'itemStatusText'], where);
        if (statusText !== undefined) out.itemStatusText = statusText;
        out.serviceStatus = optNumber(r, ['carriage_insurance_status', 'carriageInsuranceStatus'], where) ?? null;
        const serviceText = optString(r, ['carriage_insurance_status_text', 'carriageInsuranceStatusText'], where);
        out.serviceStatusText = serviceText ?? null;
        const box = optBool(r, ['check_box', 'checkBox'], where);
        if (box !== undefined) out.tickDisabled = box;
        const boxText = optString(r, ['check_box_text', 'checkBoxText'], where);
        if (boxText !== undefined && boxText !== '') out.tickDisabledText = boxText;
        const linked = optBool(r, ['linked'], where);
        if (linked !== undefined) out.linkedToStrategy = linked;
        const strategy = optString(r, ['strategy_name', 'strategyName'], where);
        if (strategy !== undefined) out.strategyName = strategy;
        return withOthers(out, r, ITEM_ROW_KNOWN, ITEM_ROW_WITHHELD);
    });
    return { total: count, rows, rawRows: list, otherFields: unknown(info, [['items'], ['count']]) };
}

/** The record list request in the page's key order (module 74087): the all-statuses choice (-100) is not sent; times are the start of the first day and the end of the last (ms). */
export const recordsQuery = ({ pageIndex, pageSize, status, insuranceType, packageId, effectFromMs, effectToMs, claimFromMs, claimToMs }) => ({
    page_index: pageIndex,
    page_size: pageSize,
    ...(effectFromMs !== undefined ? { effect_start_time: effectFromMs } : {}),
    ...(effectToMs !== undefined ? { effect_end_time: effectToMs } : {}),
    need_total: true,
    ...(claimFromMs !== undefined ? { claim_start_time: claimFromMs } : {}),
    ...(claimToMs !== undefined ? { claim_end_time: claimToMs } : {}),
    ...(packageId ? { package_id: packageId } : {}),
    ...(status !== undefined ? { status } : {}),
    insurance_type: insuranceType,
});

const RECORD_COLUMNS = Object.freeze([
    ['policyNo', ['policy_no', 'policyNo'], 'string'], ['status', ['status'], 'number'], ['statusName', ['status_name', 'statusName'], 'string'],
    ['redPremiumFen', ['red_premium', 'redPremium'], 'number'], ['effectiveDate', ['effective_date', 'effectiveDate'], 'ms'], ['giveMoneyAt', ['give_money_at', 'giveMoneyAt'], 'ms'],
    ['userIndemnityFen', ['user_indemnity', 'userIndemnity'], 'number'], ['premiumType', ['premium_type', 'premiumType'], 'string'],
]);

/**
 * carraige_insurance/list: {total_count, insurances: [...]}. NO ROW OF IT HAS BEEN SEEN (the account has no policy): a row is read by the page's table columns (订单号 policyNo, 服务状态,
 * 服务费, 生效时间, 补贴时间, 补贴金额 — 分 by the page's ÷100), a column of another type is named under `unreadable`, any other field by name. Withhold nothing the page shows.
 */
export function readRecords(data) {
    const what = '运费宝 carraige_insurance/list';
    const d = objectOf(data, what);
    const total = reqNumber(d, ['total_count', 'totalCount'], what);
    const list = reqList(d, ['insurances'], what);
    const rows = list.map((r, i) => {
        const where = `${what}: insurances[${i}]`;
        if (!isObject(r)) throw changed(`${where} is not an object`);
        const out = {};
        const unreadable = [];
        for (const [name, keys, type] of RECORD_COLUMNS) {
            const hit = pick(r, keys);
            if (!hit) continue;
            const ok = type === 'string' ? typeof hit.value === 'string' : typeof hit.value === 'number' && Number.isFinite(hit.value);
            if (!ok) { unreadable.push(hit.key); continue; }
            out[name] = type === 'ms' ? stamp(hit.value) : hit.value;
        }
        if ('status' in out) out.statusLabel = RECORD_STATUSES[out.status] ?? null;
        const known = RECORD_COLUMNS.map(([, keys]) => keys);
        const others = unknown(r, known);
        return { ...out, ...(unreadable.length ? { unreadable } : {}), ...(others.length ? { otherFields: others } : {}) };
    });
    return { total, rows, shapeSource: 'page code (no row has been seen: the account has no policy)', fieldNames: [...new Set(list.flatMap((r) => (isObject(r) ? Object.keys(r) : [])))].sort() };
}

/** carriage_insurance/check: ok with `data: {}` is "the pre-check passed" (seen); the platform's error answers carry code 510 / 511 / 512 (page code `IW`), never seen live. */
export function readOpenCheck(data) {
    if (data === undefined || data === null) return { passed: true, answered: 'ok-without-data' };
    if (!isObject(data)) throw changed('运费宝 carriage_insurance/check answered a data value that is not an object');
    const names = Object.keys(data).sort();
    return { passed: true, answered: names.length ? 'data' : 'ok-with-empty-data', ...(names.length ? { fieldNames: names } : {}) };
}

/** An error answer of the open pre-check by its code: the page's words for 510 / 511 / 512, or null when the code is not one of those (the error is then the caller's to report). */
export function openCheckRefusal(code, platformSaid) {
    if (!Object.hasOwn(OPEN_CHECK_CODES, code)) return null;
    return { passed: false, code, platformSaid, pageWords: OPEN_CHECK_CODES[code], seenLive: false };
}

/** sltms/pre_check_open_carriage_insurance: {allowOpen, title?, content?} (camelCase on the wire; the page falls back to allowOpen: true when the call fails — not reproduced here). */
export function readRiskCheck(data) {
    const what = '运费宝 sltms/pre_check_open_carriage_insurance';
    const d = objectOf(data, what);
    const out = { allowOpen: reqBool(d, ['allowOpen', 'allow_open'], what) };
    for (const [key, names] of [['title', ['title']], ['content', ['content']]]) {
        const v = optString(d, names, what);
        if (v !== undefined) out[key] = pageText(v);
    }
    return withOthers(out, d, [['allowOpen', 'allow_open'], ['title'], ['content']]);
}

/** The operation-log request body in the page's key order; the seller id is the one the page holds (read from seller/info/v2) and is never printed. */
export const operationLogBody = ({ pageNum, pageSize, sellerId }) => ({ page_num: pageNum, page_size: pageSize, seller_id: sellerId });

/**
 * list_seller_operation_log answers {code, success, msg, total, data: [rows]} — the page reads `total` from the OUTER object (extractData: false) and maps data[] to
 * {id, porch_user_name, operation_time, operation_type, operation_content}. No row has been seen; rows are withheld unless raw (the operator's name is in them).
 */
export function readOperationLog({ data, total }, { raw = false } = {}) {
    const what = '运费宝 list_seller_operation_log';
    if (!Array.isArray(data)) throw changed(`${what}: the answer's data is not a list; a missing list is not an empty result`);
    if (typeof total !== 'number' || !Number.isFinite(total) || total < 0) throw changed(`${what}: the outer total is not a row count (${typeof total})`);
    return {
        total,
        read: data.length,
        rawRows: data,
        rows: raw ? data : null,
        fieldNames: [...new Set(data.flatMap((r) => (isObject(r) ? Object.keys(r) : [])))].sort(),
        shapeSource: 'page code (no row has been seen): id, operator name, time, type, content — the operator name makes the rows personal data, so they are withheld without --raw',
    };
}

export const SERVICE_UNITS = Object.freeze({
    premium: 'quote.*PremiumFen and the activities\' estimatedDiscountPremiumFen: 分 per order — the page divides by 100 and prints 「X 元/单」 (module 14098 premiumYuan, module 40046 appliedActivity.premium, module 68987 PriceInfo); '
        + 'source: page code only, no policy exists on the account to confirm it against a charged amount. externalPremium (external_premium) is not read by the page code: passed as a number, no unit claimed',
    balance: 'service.financeBalanceFen: 分 by its name (finance_balance_fen); the page divides by 100 and warns when it is below zero',
    claim: 'statistics.claimAmountFen: 分 by its name (claim_amount_fen); the page divides by 100 (module 74087). claimNum / insuranceNum are counts of orders in the window asked',
    discount: 'activity.discount is in tenths of a 折 (the page divides by 10 and writes 折; 0 reads 免费 in the page\'s own button text); discountDays in days. tieredQuantities pair a number of orders with '
        + 'a value that the platform\'s own text reads as a price percentage (value 0 = 免单, 80 = 8折 in the same answer\'s prompt text) — an inference from that text',
    window: 'statistics: the one-year window the page asks (from 00:00 of today a year ago to now, Beijing time) — the platform did not echo it and the account\'s answers are all zero, so that it applies the '
        + 'window is NOT verified; the record page\'s board asks from the first of the month to 23:59:59 today',
    times: 'milliseconds since the epoch, shown in Beijing time; an insurance_update_time that is within two minutes of the request is the request time (isRequestTime): the service was never set',
    platform: 'platformSellerWan = platform_seller_num / 10000 to two decimals, as the page prints 「同行业超过 X 万商家」',
    rows: 'record rows: the page\'s table columns (never seen live); item rows: the fields of the live answer minus the item\'s name, picture, price text and stock text',
});
