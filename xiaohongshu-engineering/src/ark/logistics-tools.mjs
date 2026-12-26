// 物流工具 (fulfillmentorderark): the shop's logistics configuration — /app-order/logistics/tools (地址库管理 · 物流模板 · 运费模板 · 店铺运费策略) and /app-order/logistics/multiaddress/list
// (多地址退货管理). Pure — no browser, no network. Read only: creating, editing and deleting an address, a template, a strategy or a multi-address return strategy are writes that
// are neither built nor registered (seller_address_records PUT / DELETE, logistics_tool/plans POST / PUT, strategy/upsert and remove, address_strategy/create, update, delete).
//
// Requests, as the order frontend's page code writes them (chunks 4714 = the tools page, module 50097; 6714 / 3038 / 9385 = the multi-address pages) and as read live 2026-10-13:
//   GET logistics_tool/strategy/get                                  店铺运费策略 → {strategy: {strategy_id, strategy_type, threshold}}; "数据不存在" while none is set
//   GET logistics_tool/template/get_list ?page_index & page_size     运费模板（商品运费设置）→ {templates[], totalCount}
//   GET fulfillment-data/carriage_template/used_item ?carriage_template_id & page_no & page_size    the items that use a template → {total, items[]}
//   GET seller_address_records/seller ?pageSize & pageIndex & sortByRiskMark   地址库 → {data[], total}   (camelCase on the wire: the page sends transform:false)
//   GET logistics_tool/plans ?planInfoCategory                       物流模板 → {planInfoList[], openedModes[], success}   (camelCase: transform:false)
//   GET fulfillment-data/address_strategy/page_strategy ?page & page_size   多地址退货策略 → {page_info: {total, config_info[]}}
//   GET fulfillment-data/address_strategy/get_strategy ?strategy_id  one strategy → {config_info}
//
// Personal data: the address library and the plans carry the seller's contact name, phone and full address (and a plan's warehouse contact). They are not output by default —
// an address is its id, its two default flags and its risk mark; a plan's address is its record id.

import { changed, isObject, boolOf, listOf, numberOf, objectOf, optional, stamp, stringOf, unknownKeys } from './fulfillment-common.mjs';
import { XhsError } from '../errors.mjs';

export const TOOLS_APP = 'fulfillmentorderark';

export const TOOLS_PATHS = Object.freeze({
    strategy: 'edith:/logistics_tool/strategy/get',
    templates: 'edith:/logistics_tool/template/get_list',
    templateUsed: 'edith:/fulfillment-data/carriage_template/used_item',
    addresses: 'edith:/seller_address_records/seller',
    plans: 'edith:/logistics_tool/plans',
    returnStrategies: 'edith:/fulfillment-data/address_strategy/page_strategy',
    returnStrategy: 'edith:/fulfillment-data/address_strategy/get_strategy',
});

/** The page sizes of the three lists as the pages set them (FreightTemplateList 20, the address table 20, the multi-address list 10). */
export const PAGE_SIZES = Object.freeze({ templates: 20, addresses: 20, returns: 10 });

/** The strategy that does not exist: HTTP 200, code 0, success false, 数据不存在 (seen 2026-10-13 on a shop that never set one). */
export const NO_STRATEGY = Object.freeze({ message: '数据不存在', code: 0, httpStatus: 200 });
/** A multi-address strategy id that is not this shop's: HTTP 200, code 502, success false (seen 2026-10-13 with an id that does not exist). */
/** The words that make an absent planInfoList an empty one (inner message of {success: true}). */
export const NO_PLANS_WORDS = '数据不存在';
export const NOT_THIS_SHOPS_STRATEGY = Object.freeze({ message: '获取商家退货策略失败,商家id不一致', code: 502, httpStatus: 200 });

// ── the page's enumerations (module 66669 of chunk 635, the template editor; read from the code, not from the platform) ──
export const STRATEGY_TYPES = Object.freeze({ 0: { name: 'DEFAULT', label: '不设置' }, 1: { name: 'FREE_SHIPPING_WITH_FULL_AMOUNT', label: '满额包邮' }, 2: { name: 'FREE_SHIPPING', label: '全场包邮' } });
export const TEMPLATE_TYPES = Object.freeze({ 1: 'CUSTOM_POSTAGE', 2: 'SELLER_BEAR_POSTAGE' });
export const COST_TYPES = Object.freeze({ 1: 'PIECE', 2: 'WEIGHT', 3: 'AMOUNT' });
export const CREATE_SOURCES = Object.freeze({ 1: 'SYSTEM', 2: 'SELLER' });
export const PLAN_CATEGORIES = Object.freeze({ 1: 'SELF', 2: 'XHS_LOGISTICS' });

// ── request queries (the page's own parameters, in the page's order) ──
export const templatesQuery = ({ pageIndex, pageSize }) => ({ page_index: pageIndex, page_size: pageSize });
export const templateUsedQuery = ({ templateId, pageNo = 1, pageSize = 1 }) => ({ carriage_template_id: templateId, page_no: pageNo, page_size: pageSize });
export const addressesQuery = ({ pageIndex, pageSize }) => ({ pageSize, pageIndex, sortByRiskMark: true });
export const plansQuery = (category) => ({ planInfoCategory: category });
export const returnStrategiesQuery = ({ page, pageSize }) => ({ page, page_size: pageSize });
export const returnStrategyQuery = (strategyId) => ({ strategy_id: strategyId });

const withOthers = (out, o, known) => {
    const others = unknownKeys(o, known);
    return others.length ? { ...out, otherFields: others } : out;
};

// ── 店铺运费策略 ──

/**
 * strategy/get. `answer` is readPlatform's result: a refusal "数据不存在" means no strategy is set (the page then shows 不设置, strategyType DEFAULT). A strategy answer was never seen:
 * {strategy: {strategy_id, strategy_type, threshold}} as the page code reads it — `threshold` is only meaningful for 满额包邮 and is entered in 元 (an integer 0..9999, not × 100).
 */
export function readStrategy(answer) {
    const what = '店铺运费策略 strategy/get';
    if (answer.refusal) {
        return { configured: false, strategyType: 0, strategyName: STRATEGY_TYPES[0].name, label: STRATEGY_TYPES[0].label, platformSaid: answer.refusal, seenLive: true, problems: [] };
    }
    const d = objectOf(answer.data, what);
    const s = objectOf(d.strategy, `${what}: strategy`);
    const type = numberOf(s, 'strategy_type', `${what}: strategy`);
    const known = STRATEGY_TYPES[type];
    const out = { configured: true, strategyType: type, strategyName: known?.name ?? null, label: known?.label ?? null, seenLive: false };
    if (s.strategy_id !== undefined && s.strategy_id !== null) out.strategyId = s.strategy_id;
    const threshold = optional(s, 'threshold', 'number', `${what}: strategy`);
    if (threshold !== undefined) out.thresholdYuan = threshold;
    const problems = [];
    if (!known) problems.push(`strategy_type ${type} is not one of the page's 0, 1, 2`);
    if (type === 1 && threshold === undefined) problems.push('a 满额包邮 strategy states no threshold');
    return { ...withOthers(out, s, ['strategy_id', 'strategy_type', 'threshold']), problems };
}

// ── 运费模板 ──

const TEMPLATE_KNOWN = ['templateId', 'templateName', 'templateType', 'costType', 'createSource', 'enabled', 'versionId', 'usedItemCount', 'updateAt', 'createAt', 'createBy', 'normalConfig',
    'expressType', 'supportNotDelivery', 'notDeliveryAreas', 'notDeliveryZoneCodePathMap', 'splitFactor', 'syncdAt', 'sellerId', 'sellerName'];
/** Fields of a template row that are not output by default: the seller's identity (sellerId, sellerName) and the platform's internals. */
export const TEMPLATE_WITHHELD = Object.freeze(['sellerId', 'sellerName', 'splitFactor', 'createBy', 'syncdAt']);

function normalConfig(c, what) {
    const cfg = objectOf(c, what);
    const out = {};
    for (const [key, name] of [['firstStandard', 'firstStandard'], ['firstCost', 'firstCostFen'], ['addStandard', 'addStandard'], ['addCost', 'addCostFen']]) {
        const v = optional(cfg, key, 'number', what);
        if (v !== undefined) out[name] = v;
    }
    for (const key of ['areaCostConfigs', 'areaFreeCostConfigs']) {
        if (cfg[key] === undefined || cfg[key] === null) continue;
        if (!Array.isArray(cfg[key])) throw changed(`${what}: ${key} is not a list`);
        out[key] = cfg[key].length;
    }
    return withOthers(out, cfg, ['firstStandard', 'firstCost', 'addStandard', 'addCost', 'areaCostConfigs', 'areaFreeCostConfigs']);
}

/** template/get_list: {templates[], totalCount}. A row: the template's id, name, type, charging mode, source, usage count, the regions it does not deliver to and its default charge. */
export function readTemplates(data) {
    const what = '运费模板 template/get_list';
    const d = objectOf(data, what);
    const withheld = new Set();
    const rows = listOf(d, 'templates', what).map((t, i) => {
        if (!isObject(t)) throw changed(`${what}: templates[${i}] is not an object`);
        const row = `${what}: templates[${i}]`;
        for (const k of TEMPLATE_WITHHELD) if (t[k] !== undefined && t[k] !== '') withheld.add(k);
        const type = numberOf(t, 'templateType', row);
        const cost = numberOf(t, 'costType', row);
        const out = {
            templateId: stringOf(t, 'templateId', row, { nonEmpty: true }), name: stringOf(t, 'templateName', row), templateType: type, templateTypeName: TEMPLATE_TYPES[type] ?? null,
            costType: cost, costTypeName: COST_TYPES[cost] ?? null, usedItemCount: numberOf(t, 'usedItemCount', row),
        };
        const source = optional(t, 'createSource', 'number', row);
        if (source !== undefined) { out.createSource = source; out.createSourceName = CREATE_SOURCES[source] ?? null; }
        const enabled = optional(t, 'enabled', 'boolean', row);
        if (enabled !== undefined) out.enabled = enabled;
        const version = optional(t, 'versionId', 'number', row);
        if (version !== undefined) out.versionId = version;
        for (const [key, name] of [['updateAt', 'updatedAt'], ['createAt', 'createdAt']]) {
            const v = optional(t, key, 'number', row);
            if (v !== undefined) out[name] = stamp(v);
        }
        const supports = optional(t, 'supportNotDelivery', 'boolean', row);
        if (t.notDeliveryAreas !== undefined && t.notDeliveryAreas !== null) {
            if (!Array.isArray(t.notDeliveryAreas) || !t.notDeliveryAreas.every((c) => typeof c === 'string')) throw changed(`${row}: notDeliveryAreas is not a list of region codes`);
            const names = isObject(t.notDeliveryZoneCodePathMap)
                ? t.notDeliveryAreas.map((code) => (Array.isArray(t.notDeliveryZoneCodePathMap[code]) ? t.notDeliveryZoneCodePathMap[code].map((n) => n?.name).filter((n) => typeof n === 'string').join(' / ') : null))
                : null;
            out.notDelivery = { supported: supports ?? null, areaCodes: t.notDeliveryAreas, ...(names ? { areaNames: names } : {}) };
        } else if (supports !== undefined) out.notDelivery = { supported: supports, areaCodes: [] };
        if (t.normalConfig !== undefined && t.normalConfig !== null) out.normalConfig = normalConfig(t.normalConfig, `${row}: normalConfig`);
        return withOthers(out, t, TEMPLATE_KNOWN);
    });
    const ids = rows.map((r) => r.templateId);
    const problems = ids.length === new Set(ids).size ? [] : ['a template id is listed twice'];
    return { total: numberOf(d, 'totalCount', what), rows, problems, withheld: [...withheld].sort(), ...withOthers({}, d, ['templates', 'totalCount']) };
}

/** used_item: {total, items[{item_id, name}]} — how many items use a template; the item names are not output by default. */
export function readTemplateUsed(data) {
    const what = '运费模板 used_item';
    const d = objectOf(data, what);
    const items = listOf(d, 'items', what).map((it, i) => {
        if (!isObject(it)) throw changed(`${what}: items[${i}] is not an object`);
        return { itemId: stringOf(it, 'item_id', `${what}: items[${i}]`, { nonEmpty: true }) };
    });
    return { total: numberOf(d, 'total', what), rows: items };
}

// ── 地址库 ──

const ADDRESS_KNOWN = ['sellerAddressRecordId', 'deliveryDefault', 'aftersaleDefault', 'active', 'riskMark', 'version', 'createTime', 'updateTime', 'countryCode',
    // the contact and the place — withheld
    'contactName', 'phone', 'phoneAreaCode', 'landlinePhone', 'landlineAreaCode', 'landlineExtensionNumber', 'fullAddress', 'address', 'provinceCode', 'provinceName', 'cityCode', 'cityName',
    'countyCode', 'countyName', 'townCode', 'townName', 'countryName', 'toUserDescription', 'sellerId'];
/** What an address row carries that is not output by default (the seller's contact and place). */
export const ADDRESS_WITHHELD = Object.freeze(['contactName', 'phone', 'phoneAreaCode', 'landlinePhone', 'landlineAreaCode', 'landlineExtensionNumber', 'fullAddress', 'address', 'provinceCode',
    'provinceName', 'cityCode', 'cityName', 'countyCode', 'countyName', 'townCode', 'townName', 'countryName', 'toUserDescription', 'sellerId']);

function flag(o, key, row) {
    const v = numberOf(o, key, row);
    if (v !== 0 && v !== 1) throw changed(`${row}: "${key}" is ${v}, not 0 or 1`);
    return v === 1;
}

/** seller_address_records/seller: {data[], total}. A row is shown as its record id, its two default flags, its state and its risk mark — no contact, no place. */
export function readAddresses(data) {
    const what = '地址库 seller_address_records/seller';
    const d = objectOf(data, what);
    const withheldSeen = new Set();
    const rows = listOf(d, 'data', what).map((a, i) => {
        if (!isObject(a)) throw changed(`${what}: data[${i}] is not an object`);
        const row = `${what}: data[${i}]`;
        const out = {
            addressRecordId: numberOf(a, 'sellerAddressRecordId', row), deliveryDefault: flag(a, 'deliveryDefault', row), returnDefault: flag(a, 'aftersaleDefault', row), active: flag(a, 'active', row),
        };
        const risk = optional(a, 'riskMark', 'number', row);
        if (risk !== undefined) out.riskMark = risk;
        const version = optional(a, 'version', 'number', row);
        if (version !== undefined) out.version = version;
        const country = optional(a, 'countryCode', 'string', row);
        if (country !== undefined) out.countryCode = country;
        for (const [key, name] of [['createTime', 'createdAt'], ['updateTime', 'updatedAt']]) {
            const v = optional(a, key, 'number', row);
            if (v !== undefined) out[name] = stamp(v);
        }
        for (const k of ADDRESS_WITHHELD) if (a[k] !== undefined && a[k] !== '') withheldSeen.add(k);
        return withOthers(out, a, ADDRESS_KNOWN);
    });
    const ids = rows.map((r) => r.addressRecordId);
    const problems = ids.length === new Set(ids).size ? [] : ['an address record id is listed twice'];
    return {
        total: numberOf(d, 'total', what), rows, problems, withheld: [...withheldSeen].sort(),
        defaults: { delivery: rows.filter((r) => r.deliveryDefault).map((r) => r.addressRecordId), returns: rows.filter((r) => r.returnDefault).map((r) => r.addressRecordId) },
    };
}

// ── 物流模板 ──

const PLAN_KNOWN = ['id', 'planInfoName', 'planType', 'logisticsMode', 'logistics', 'logisticsName', 'logisticsCompanyCode', 'declarationMode', 'taxType', 'customsCode', 'transitWhCode',
    'deactivatedAt', 'countryId', 'countryIdZh', 'sellerAddressRecord', 'warehouse', 'exportDeclarationCompany'];

/**
 * logistics_tool/plans: {planInfoList[], openedModes[], success}. Both the outer and the inner verdict are the platform's (an inner `success: false` is an error). A plan is shown by its
 * id, name, type, logistics mode / carrier and customs fields; its address is the address record's id and its warehouse (a contact) is named, not shown.
 */
export function readPlans(data, category) {
    const what = `物流模板 plans (planInfoCategory ${category})`;
    const d = objectOf(data, what);
    if (d.success === false) {
        throw new XhsError('PLATFORM_ERROR', `${what}: the answer's inner success is false${typeof d.msg === 'string' && d.msg ? `: ${d.msg}` : ''}`, { platformStated: true, responseReceived: true });
    }
    const modes = d.openedModes === undefined || d.openedModes === null ? null : d.openedModes;
    if (modes !== null && (!Array.isArray(modes) || !modes.every((m) => typeof m === 'string'))) throw changed(`${what}: openedModes is not a list of strings`);
    const withheld = new Set();
    // A category with no plan is answered {success: true, message: "数据不存在"} with the list left out (seen 2026-10-13, planInfoCategory 2): the platform's words are what make the
    // absent list an empty one — an absent list without them stays a changed answer.
    let platformSaid = null;
    let list;
    if (d.planInfoList === undefined || d.planInfoList === null) {
        if (d.message !== NO_PLANS_WORDS) throw changed(`${what}: "planInfoList" is not a list (absent) and the answer does not say "${NO_PLANS_WORDS}"; a missing list is not an empty result`);
        platformSaid = d.message;
        list = [];
    } else list = listOf(d, 'planInfoList', what);
    const plans = list.map((p, i) => {
        if (!isObject(p)) throw changed(`${what}: planInfoList[${i}] is not an object`);
        const row = `${what}: planInfoList[${i}]`;
        const out = { id: stringOf(p, 'id', row, { nonEmpty: true }), name: stringOf(p, 'planInfoName', row) };
        for (const [key, name, type] of [['planType', 'planType', 'string'], ['logisticsMode', 'logisticsMode', 'number'], ['logistics', 'logistics', 'string'], ['logisticsName', 'logisticsName', 'string'],
            ['logisticsCompanyCode', 'logisticsCompanyCode', 'string'], ['declarationMode', 'declarationMode', 'string'], ['taxType', 'taxType', 'string'], ['customsCode', 'customsCode', 'string'],
            ['transitWhCode', 'transitWarehouseCode', 'string']]) {
            const v = optional(p, key, type, row);
            if (v !== undefined) out[name] = v;
        }
        const off = optional(p, 'deactivatedAt', 'number', row);
        if (off !== undefined) out.deactivatedAt = off === 0 ? null : stamp(off);
        if (p.sellerAddressRecord !== undefined && p.sellerAddressRecord !== null) {
            const a = objectOf(p.sellerAddressRecord, `${row}: sellerAddressRecord`);
            out.addressRecordId = numberOf(a, 'sellerAddressRecordId', `${row}: sellerAddressRecord`);
            withheld.add('sellerAddressRecord');
        }
        if (p.warehouse !== undefined && p.warehouse !== null) withheld.add('warehouse');
        if (p.exportDeclarationCompany !== undefined && p.exportDeclarationCompany !== null) withheld.add('exportDeclarationCompany');
        return withOthers(out, p, PLAN_KNOWN);
    });
    const ids = plans.map((p) => p.id);
    return {
        category, categoryName: PLAN_CATEGORIES[category] ?? null, openedModes: modes, count: plans.length, plans, ...(platformSaid ? { platformSaid } : {}), withheld: [...withheld].sort(),
        problems: ids.length === new Set(ids).size ? [] : ['a plan id is listed twice'],
    };
}

// ── 多地址退货策略 ──

/** page_strategy: {page_info: {total, config_info[]}}. No row has ever been seen (the account has no strategy): a row is its id and its field names. */
export function readReturnStrategies(data) {
    const what = '多地址退货策略 page_strategy';
    const d = objectOf(data, what);
    const info = objectOf(d.page_info, `${what}: page_info`);
    const rows = listOf(info, 'config_info', `${what}: page_info`).map((r, i) => {
        if (!isObject(r)) throw changed(`${what}: config_info[${i}] is not an object`);
        const id = typeof r.id === 'number' || (typeof r.id === 'string' && r.id !== '') ? r.id : null;
        return { id, fieldNames: Object.keys(r).sort() };
    });
    return { total: numberOf(info, 'total', `${what}: page_info`), rows, ...withOthers({}, info, ['total', 'config_info']) };
}

/** get_strategy: {config_info}. Never seen live. The fields the page's detail drawer reads are shown as counts and ids; the return address (a contact) and the SKU names are not. */
export function readReturnStrategy(data) {
    const what = '多地址退货策略 get_strategy';
    const d = objectOf(data, what);
    const c = objectOf(d.config_info, `${what}: config_info`);
    const out = { fieldNames: Object.keys(c).sort() };
    if (typeof c.id === 'number' || (typeof c.id === 'string' && c.id !== '')) out.id = c.id;
    if (typeof c.dimension === 'number' || typeof c.dimension === 'string') out.dimension = c.dimension;
    if (Array.isArray(c.sku_infos)) out.skuInfoCount = c.sku_infos.length;
    return { strategy: out, seenLive: false };
}

export const TOOLS_UNITS = Object.freeze({
    strategy: 'thresholdYuan: 元 (the page\'s input is labelled 元 and sends the number as typed, 0..9999; source: page code — no strategy is set on the account, so no value was seen)',
    templateCosts: 'normalConfig.firstCostFen / addCostFen: 分 — the template editor divides by 100 and prints 元; firstStandard / addStandard are pieces for PIECE and grams for WEIGHT (÷ 1000 → kg) '
        + '(source: the editor\'s conversion X(); the account\'s two templates are system defaults with 0 charges, so no value could confirm it)',
    counts: 'usedItemCount: items that use the template; reconciled with used_item\'s total when --check-usage is given',
    times: 'milliseconds since the epoch, shown in Beijing time',
    addresses: 'the address library holds the seller\'s own send and return addresses (up to 500). A row carries the seller\'s contact name, phone and full address: they are not output without --raw',
});
