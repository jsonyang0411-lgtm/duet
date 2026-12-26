// `logistics-tools` (物流工具), against a simulated platform shaped like the real answers of 2026-10-13 (docs/VALIDATION.md): a strategy that is answered "数据不存在" while none is set,
// templates with their usage counts, an address library whose rows carry the seller's contact (withheld), a plan list whose empty category is an answer without the list, and a
// multi-address list that is empty. Every value is invented. Asserted: what is sent (queries, their key order and casing, the signing app), the strict readings, what is
// withheld, the paging, the reconciliations, and that nothing is created, edited or deleted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import {
    NOT_THIS_SHOPS_STRATEGY, NO_PLANS_WORDS, NO_STRATEGY, PAGE_SIZES, PLAN_CATEGORIES, TOOLS_APP, TOOLS_PATHS, addressesQuery, plansQuery, readAddresses, readPlans, readReturnStrategies,
    readReturnStrategy, readStrategy, readTemplateUsed, readTemplates, returnStrategiesQuery, returnStrategyQuery, templateUsedQuery, templatesQuery,
} from '../src/ark/logistics-tools.mjs';
import * as toolsCmd from '../src/commands/logistics-tools.mjs';
import { cli } from './support/cli.mjs';
import { NOW, failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

const P = Object.fromEntries(Object.entries(TOOLS_PATHS).map(([k, v]) => [k, v.replace('edith:', '/api/edith')]));
const NOW_MS = NOW.getTime();
const CONTACT = 'fake-contact-name';
const PHONE = '10000000000';
const PLACE = 'fake-place-line-1';
const SELLER = 'fake-seller-id';

const template = (n, over = {}) => ({
    templateName: `fake template ${n}`, normalConfig: { areaCostConfigs: [], areaFreeCostConfigs: [{}], firstStandard: 1, firstCost: 600, addStandard: 1, addCost: 100 }, createSource: 1, enabled: true,
    templateId: `tpl-${n}`, versionId: 2, sellerId: SELLER, templateType: 2, expressType: 1, updateAt: NOW_MS - 86400e3, splitFactor: 'fake-hash', costType: 1, createBy: 'defaultInit', createAt: NOW_MS - 2 * 86400e3,
    usedItemCount: n * 10, notDeliveryZoneCodePathMap: { 650000: [{ code: '650000', name: 'fake region' }] }, syncdAt: 1, sellerName: '', supportNotDelivery: n === 1, notDeliveryAreas: n === 1 ? ['650000'] : [],
    ...over,
});
const address = (id, over = {}) => ({
    sellerAddressRecordId: id, deliveryDefault: id === 1 ? 1 : 0, aftersaleDefault: id === 1 ? 1 : 0, active: 1, riskMark: 0, version: 2, countryCode: '001', createTime: NOW_MS - 86400e3, updateTime: NOW_MS,
    contactName: CONTACT, phone: PHONE, phoneAreaCode: '86', fullAddress: PLACE, address: PLACE, provinceCode: '100000', provinceName: 'fake province', cityCode: '100100', cityName: 'fake city',
    countyCode: '100101', countyName: 'fake county', townCode: '', townName: '', countryName: 'fake country', sellerId: SELLER, toUserDescription: '', landlinePhone: '', landlineAreaCode: '',
    landlineExtensionNumber: '', ...over,
});
const plan = (id, over = {}) => ({
    customsCode: '', deactivatedAt: 0, logistics: 'auto', planInfoName: `fake plan ${id}`, planType: 'user', sellerAddressRecord: address(1), logisticsMode: 1, id: `plan-${id}`, transitWhCode: '',
    warehouse: { address: { street: PLACE }, contractor: { fullName: CONTACT, phone: PHONE } }, declarationMode: 'fake mode', taxType: 'unknown', logisticsCompanyCode: '', countryId: '', countryIdZh: '',
    logisticsName: 'fake logistics', ...over,
});

/** cfg: strategy (a strategy object, or undefined for "数据不存在"), templates, addresses, plans { 1: [...], 2: [...] }, returns, strategies { id: config_info }. */
function platform(cfg = {}) {
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        const o = cfg.override?.[r.pathname];
        if (o !== undefined) return typeof o === 'function' ? o(r) : o;
        const page = (rows, from, size) => rows.slice(from, from + size);
        switch (key) {
            case `GET ${P.strategy}`: return cfg.strategy === undefined ? { code: 0, success: false, msg: '数据不存在', data: null } : ok({ strategy: cfg.strategy });
            case `GET ${P.templates}`: {
                const rows = cfg.templates ?? [template(1), template(2)];
                const size = Number(r.query.page_size);
                return ok({ templates: page(rows, (Number(r.query.page_index) - 1) * size, size), totalCount: rows.length });
            }
            case `GET ${P.templateUsed}`: {
                const row = (cfg.templates ?? [template(1), template(2)]).find((t) => t.templateId === r.query.carriage_template_id);
                return ok({ total: cfg.usedTotals?.[r.query.carriage_template_id] ?? row?.usedItemCount ?? 0, items: [{ item_id: 'item-1', name: 'fake-item-name' }] });
            }
            case `GET ${P.addresses}`: {
                const rows = cfg.addresses ?? [address(1)];
                const size = Number(r.query.pageSize);
                return ok({ data: page(rows, (Number(r.query.pageIndex) - 1) * size, size), total: rows.length });
            }
            case `GET ${P.plans}`: {
                const rows = (cfg.plans ?? { 1: [plan(1)], 2: [] })[Number(r.query.planInfoCategory)] ?? [];
                if (rows.length === 0) return { code: 0, success: true, msg: '成功', data: { success: true, message: '数据不存在' } };
                return { code: 0, success: true, msg: '成功', data: { planInfoList: rows, openedModes: ['fake mode a', 'fake mode b'], success: true } };
            }
            case `GET ${P.returnStrategies}`: {
                const rows = cfg.returns ?? [];
                const size = Number(r.query.page_size);
                return ok({ page_info: { total: rows.length, config_info: page(rows, Number(r.query.page) * size, size) } });
            }
            case `GET ${P.returnStrategy}`: {
                const c = cfg.strategies?.[r.query.strategy_id];
                return c ? ok({ config_info: c }) : { code: 502, success: false, msg: '获取商家退货策略失败,商家id不一致', data: { success: false, message: 'x', code: 502 } };
            }
            default: throw new Error(`unexpected request ${key}`);
        }
    };
}
const runWith = (opts, cfg) => runWithPlatform(toolsCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(toolsCmd, platform, opts, cfg, check);
const sent = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}${s.search}`);

// ════════ the pure parts ════════

test('the queries are the pages\': snake_case for the template, the used-item and the strategy lists, camelCase (transform:false) for the address library and the plans, the page\'s key order', () => {
    assert.deepEqual(Object.entries(templatesQuery({ pageIndex: 1, pageSize: 20 })), [['page_index', 1], ['page_size', 20]]);
    assert.deepEqual(Object.entries(templateUsedQuery({ templateId: 'tpl-1' })), [['carriage_template_id', 'tpl-1'], ['page_no', 1], ['page_size', 1]]);
    assert.deepEqual(Object.entries(addressesQuery({ pageIndex: 1, pageSize: 20 })), [['pageSize', 20], ['pageIndex', 1], ['sortByRiskMark', true]]);
    assert.deepEqual(plansQuery(2), { planInfoCategory: 2 });
    assert.deepEqual(Object.entries(returnStrategiesQuery({ page: 0, pageSize: 10 })), [['page', 0], ['page_size', 10]]);
    assert.deepEqual(returnStrategyQuery(5), { strategy_id: 5 });
    assert.deepEqual(PAGE_SIZES, { templates: 20, addresses: 20, returns: 10 });
    assert.deepEqual(NO_STRATEGY, { message: '数据不存在', code: 0, httpStatus: 200 });
    assert.deepEqual(NOT_THIS_SHOPS_STRATEGY, { message: '获取商家退货策略失败,商家id不一致', code: 502, httpStatus: 200 });
});

test('the shop strategy: "数据不存在" is no strategy (the page\'s 不设置); a strategy is read by the page\'s enumeration; an unknown type or a missing threshold is a problem', () => {
    assert.deepEqual(readStrategy({ refusal: '数据不存在' }), { configured: false, strategyType: 0, strategyName: 'DEFAULT', label: '不设置', platformSaid: '数据不存在', seenLive: true, problems: [] });
    const full = readStrategy({ data: { strategy: { strategy_id: 'fake-1', strategy_type: 1, threshold: 99 } } });
    assert.deepEqual([full.configured, full.strategyType, full.strategyName, full.label, full.thresholdYuan, full.strategyId, full.seenLive, full.problems], [true, 1, 'FREE_SHIPPING_WITH_FULL_AMOUNT', '满额包邮', 99, 'fake-1', false, []]);
    assert.equal(readStrategy({ data: { strategy: { strategy_type: 2 } } }).label, '全场包邮');
    const bare = readStrategy({ data: { strategy: { strategy_type: 2 } } });
    assert.equal('strategyId' in bare, false, 'an id the answer does not carry is not invented');
    assert.equal('thresholdYuan' in bare, false);
    assert.match(readStrategy({ data: { strategy: { strategy_type: 1 } } }).problems[0], /states no threshold/);
    assert.match(readStrategy({ data: { strategy: { strategy_type: 7 } } }).problems[0], /not one of the page's/);
    for (const bad of [{ data: null }, { data: {} }, { data: { strategy: {} } }, { data: { strategy: { strategy_type: '1' } } }, { data: { strategy: { strategy_type: 1, threshold: '9' } } }]) {
        assert.throws(() => readStrategy(bad), mismatch, JSON.stringify(bad));
    }
});

test('the templates: the page\'s enumerations, charges as 分, the regions not delivered to with their names, the seller\'s identity named and not shown', () => {
    const r = readTemplates({ templates: [template(1), template(2, { enabled: undefined, notDeliveryZoneCodePathMap: undefined, supportNotDelivery: undefined, brand_new: 1 })], totalCount: 2 });
    assert.equal(r.total, 2);
    const a = r.rows[0];
    assert.deepEqual([a.templateId, a.name, a.templateTypeName, a.costTypeName, a.createSourceName, a.usedItemCount, a.enabled, a.versionId], ['tpl-1', 'fake template 1', 'SELLER_BEAR_POSTAGE', 'PIECE', 'SYSTEM', 10, true, 2]);
    assert.deepEqual(a.notDelivery, { supported: true, areaCodes: ['650000'], areaNames: ['fake region'] });
    assert.deepEqual(a.normalConfig, { firstStandard: 1, firstCostFen: 600, addStandard: 1, addCostFen: 100, areaCostConfigs: 0, areaFreeCostConfigs: 1 });
    assert.equal(a.updatedAt.beijing.length, 19);
    assert.equal(JSON.stringify(r).includes(SELLER), false, 'the seller id is not output');
    assert.equal(JSON.stringify(r).includes('fake-hash'), false);
    assert.deepEqual(r.rows[1].otherFields, ['brand_new']);
    assert.deepEqual(r.rows[1].notDelivery, { supported: null, areaCodes: [] }, 'a flag the answer does not carry is null, not false');
    assert.deepEqual(readTemplates({ templates: [template(3)], totalCount: 1 }).rows[0].notDelivery, { supported: false, areaCodes: [], areaNames: [] }, 'a flag that is false is false');
    assert.deepEqual(r.problems, []);
    assert.deepEqual(readTemplates({ templates: [template(1), template(1)], totalCount: 2 }).problems, ['a template id is listed twice']);
    assert.deepEqual(r.withheld, ['createBy', 'sellerId', 'splitFactor', 'syncdAt'], 'what the rows carry and the output does not');
    const kinds = readTemplates({ templates: [template(3, { templateType: 1, costType: 2, createSource: 2 }), template(4, { costType: 3 }), template(5, { templateType: 9, costType: 9, createSource: 9 })], totalCount: 3 }).rows;
    assert.deepEqual(kinds.map((t) => [t.templateTypeName, t.costTypeName, t.createSourceName]), [['CUSTOM_POSTAGE', 'WEIGHT', 'SELLER'], ['SELLER_BEAR_POSTAGE', 'AMOUNT', 'SYSTEM'], [null, null, null]], 'the page\'s enumerations; a value it does not name has no name');
    const regions = readTemplates({ templates: [template(6, { notDeliveryAreas: undefined, notDeliveryZoneCodePathMap: undefined, supportNotDelivery: true }), template(7, { notDeliveryAreas: undefined, notDeliveryZoneCodePathMap: undefined, supportNotDelivery: undefined })], totalCount: 2 }).rows;
    assert.deepEqual(regions[0].notDelivery, { supported: true, areaCodes: [] });
    assert.equal('normalConfig' in readTemplates({ templates: [template(8, { normalConfig: undefined })], totalCount: 1 }).rows[0], false, 'no default charge stated: none shown');
    assert.equal(readTemplates({ templates: [template(9, { normalConfig: null })], totalCount: 1 }).rows[0].normalConfig, undefined);
    assert.equal('notDelivery' in regions[1], false, 'nothing said about regions: nothing shown');
    for (const bad of [null, {}, { templates: [] }, { totalCount: 0 }, { templates: [{}], totalCount: 1 }, { templates: [null], totalCount: 1 }, { templates: [7], totalCount: 1 },
        { templates: [template(1, { templateId: '' })], totalCount: 1 }, { templates: [template(1, { usedItemCount: undefined })], totalCount: 1 },
        { templates: [template(1, { templateType: '2' })], totalCount: 1 }, { templates: [template(1, { notDeliveryAreas: [1] })], totalCount: 1 },
        { templates: [template(1, { normalConfig: { areaCostConfigs: {} } })], totalCount: 1 }]) {
        assert.throws(() => readTemplates(bad), mismatch, JSON.stringify(bad)?.slice(0, 70));
    }
    assert.deepEqual(readTemplateUsed({ total: 41, items: [{ item_id: 'item-1', name: 'fake-item-name' }] }), { total: 41, rows: [{ itemId: 'item-1' }] });
    assert.throws(() => readTemplateUsed({ items: [] }), mismatch);
    assert.throws(() => readTemplateUsed({ total: 1, items: [{ name: 'x' }] }), mismatch);
    assert.throws(() => readTemplateUsed({ total: 1, items: [null] }), mismatch);
});

test('the address library: ids, the two default flags, state and risk mark — the contact, phone and place are named and never in a row', () => {
    const r = readAddresses({ data: [address(1), address(2, { riskMark: 1 })], total: 2 });
    assert.deepEqual(r.rows[0], {
        addressRecordId: 1, deliveryDefault: true, returnDefault: true, active: true, riskMark: 0, version: 2, countryCode: '001',
        createdAt: { ms: NOW_MS - 86400e3, beijing: r.rows[0].createdAt.beijing }, updatedAt: { ms: NOW_MS, beijing: r.rows[0].updatedAt.beijing },
    });
    assert.equal(r.rows[1].riskMark, 1);
    assert.deepEqual(r.defaults, { delivery: [1], returns: [1] });
    const text = JSON.stringify(r);
    for (const secret of [CONTACT, PHONE, PLACE, SELLER, 'fake province', 'fake city']) assert.equal(text.includes(secret), false, secret);
    assert.ok(r.withheld.includes('contactName') && r.withheld.includes('phone') && r.withheld.includes('fullAddress') && r.withheld.includes('sellerId'));
    assert.equal(r.withheld.includes('landlinePhone'), false, 'a field that is empty is not named as withheld');
    const sparse = readAddresses({ data: [{ sellerAddressRecordId: 5, deliveryDefault: 0, aftersaleDefault: 1, active: 0 }], total: 1 });
    assert.deepEqual(sparse.withheld, [], 'nothing is withheld that the row does not carry');
    assert.deepEqual(sparse.rows[0], { addressRecordId: 5, deliveryDefault: false, returnDefault: true, active: false });
    assert.deepEqual(sparse.defaults, { delivery: [], returns: [5] });
    assert.deepEqual(readAddresses({ data: [address(1, { brand_new: 1 })], total: 1 }).rows[0].otherFields, ['brand_new']);
    assert.deepEqual(readAddresses({ data: [address(1), address(1)], total: 2 }).problems, ['an address record id is listed twice']);
    for (const bad of [null, {}, { data: [] }, { total: 0 }, { data: [address(1, { deliveryDefault: 2 })], total: 1 }, { data: [address(1, { active: undefined })], total: 1 },
        { data: [address(1, { sellerAddressRecordId: '1' })], total: 1 }, { data: [address(1, { riskMark: 'x' })], total: 1 }]) {
        assert.throws(() => readAddresses(bad), mismatch, JSON.stringify(bad)?.slice(0, 70));
    }
});

test('the plans: an absent list is empty only with the platform\'s words; the inner verdict counts; a plan\'s address is its id and its warehouse is named', () => {
    const r = readPlans({ planInfoList: [plan(1)], openedModes: ['fake a'], success: true }, 1);
    assert.deepEqual([r.category, r.categoryName, r.count, r.openedModes, r.withheld], [1, 'SELF', 1, ['fake a'], ['sellerAddressRecord', 'warehouse']]);
    const p = r.plans[0];
    assert.deepEqual([p.id, p.name, p.planType, p.logisticsMode, p.logisticsName, p.addressRecordId, p.deactivatedAt], ['plan-1', 'fake plan 1', 'user', 1, 'fake logistics', 1, null]);
    const text = JSON.stringify(r);
    for (const secret of [CONTACT, PHONE, PLACE, SELLER]) assert.equal(text.includes(secret), false, secret);
    const bare = readPlans({ planInfoList: [{ id: 'plan-9', planInfoName: 'fake bare plan' }], success: true }, 1);
    assert.deepEqual([bare.withheld, bare.plans[0].addressRecordId], [[], undefined], 'nothing is named as withheld that the plan does not carry');
    const company = readPlans({ planInfoList: [plan(8, { exportDeclarationCompany: { companyName: 'fake company', companyCode: 'fake-code' } })], success: true }, 1);
    assert.deepEqual(company.withheld, ['exportDeclarationCompany', 'sellerAddressRecord', 'warehouse']);
    assert.equal(JSON.stringify(company).includes('fake company'), false);
    assert.equal(readPlans({ planInfoList: [], success: true }, 9).categoryName, null, 'a category the page does not name has no name');
    const empty = readPlans({ success: true, message: NO_PLANS_WORDS }, 2);
    assert.deepEqual([empty.count, empty.plans, empty.platformSaid, empty.openedModes, empty.categoryName], [0, [], NO_PLANS_WORDS, null, PLAN_CATEGORIES[2]]);
    assert.equal(readPlans({ planInfoList: [], success: true }, 1).count, 0, 'a list that is present and empty is an empty list');
    assert.equal(readPlans({ planInfoList: [plan(2, { deactivatedAt: NOW_MS })], success: true }, 1).plans[0].deactivatedAt.ms, NOW_MS);
    assert.throws(() => readPlans({ success: true }, 2), mismatch, 'an absent list without the platform\'s words is a changed answer');
    assert.throws(() => readPlans({ success: true, message: 'something else' }, 2), mismatch);
    assert.throws(() => readPlans({ success: false, msg: 'fake no', planInfoList: [] }, 1), (e) => e.code === 'PLATFORM_ERROR' && /fake no/.test(e.message) && e.platformStated === true && e.responseReceived === true);
    for (const bad of [null, { planInfoList: [null] }, { planInfoList: {} }, { planInfoList: [{}] }, { planInfoList: [plan(1, { id: '' })] }, { planInfoList: [plan(1, { logisticsMode: '1' })] }, { planInfoList: [], openedModes: 'x' },
        { planInfoList: [plan(1, { sellerAddressRecord: { x: 1 } })] }]) {
        assert.throws(() => readPlans(bad, 1), mismatch, JSON.stringify(bad)?.slice(0, 70));
    }
});

test('the multi-address strategies: counts are required; rows (never seen) are ids and field names; one strategy is shown by counts and ids', () => {
    const r = readReturnStrategies({ page_info: { total: 2, config_info: [{ id: 7, strategy_name: 'n', address_record: {} }, { other: 1 }] } });
    assert.deepEqual(r.rows, [{ id: 7, fieldNames: ['address_record', 'id', 'strategy_name'] }, { id: null, fieldNames: ['other'] }]);
    assert.deepEqual(readReturnStrategies({ page_info: { total: 3, config_info: [{ id: 'abc' }, { id: '' }, { id: {} }] } }).rows.map((x) => x.id), ['abc', null, null]);
    assert.equal(r.total, 2);
    for (const bad of [null, {}, { page_info: {} }, { page_info: { total: 0 } }, { page_info: { config_info: [] } }, { page_info: { total: 1, config_info: [1] } }]) {
        assert.throws(() => readReturnStrategies(bad), mismatch);
    }
    const s = readReturnStrategy({ config_info: { id: 7, dimension: 1, sku_infos: [{}, {}], address_record: { phone: PHONE }, strategy_name: 'n' } });
    assert.deepEqual(s, { strategy: { fieldNames: ['address_record', 'dimension', 'id', 'sku_infos', 'strategy_name'], id: 7, dimension: 1, skuInfoCount: 2 }, seenLive: false });
    assert.equal(JSON.stringify(s).includes(PHONE), false);
    assert.throws(() => readReturnStrategy({}), mismatch);
    assert.equal(readReturnStrategy({ config_info: { id: 'abc' } }).strategy.id, 'abc');
    assert.equal(readReturnStrategy({ config_info: { id: '' } }).strategy.id, undefined, 'an empty id is no id');
    assert.equal(readReturnStrategy({ config_info: { dimension: 'SKU' } }).strategy.dimension, 'SKU');
    assert.equal(readReturnStrategy({ config_info: { dimension: {} } }).strategy.dimension, undefined, 'only a number or a word is shown as the dimension');
    assert.equal(readReturnStrategy({ config_info: { sku_infos: 'x' } }).strategy.skuInfoCount, undefined);
});

test('every path of the command is a GET (no write is among them)', () => {
    for (const path of Object.values(TOOLS_PATHS)) assert.doesNotMatch(path, /create|update|delete|upsert|remove|set_|switch/, path);
});

// ════════ the command ════════

test('all: the six reads in the page\'s order, with the page\'s queries, signed as the order frontend; the answers shaped without the seller\'s contact', async () => {
    const { r, h } = await runWith({});
    assert.deepEqual(sent(h), [
        'GET logistics_tool/strategy/get',
        'GET logistics_tool/template/get_list?page_index=1&page_size=20',
        'GET seller_address_records/seller?pageSize=20&pageIndex=1&sortByRiskMark=true',
        'GET logistics_tool/plans?planInfoCategory=1',
        'GET logistics_tool/plans?planInfoCategory=2',
        'GET fulfillment-data/address_strategy/page_strategy?page=0&page_size=10',
    ]);
    for (const s of h.seen) {
        assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, TOOLS_APP);
        assert.equal(s.rawBody, null);
    }
    assert.equal(r.strategy.configured, false);
    assert.equal(r.templates.total, 2);
    assert.deepEqual(r.templates.rows.map((t) => t.usedItemCount), [10, 20]);
    assert.equal(r.templates.usageCheck, undefined, 'the usage reconciliation is asked for');
    assert.deepEqual([r.addresses.total, r.addresses.defaults], [1, { delivery: [1], returns: [1] }]);
    assert.deepEqual(r.plans.map((p) => [p.category, p.count, p.platformSaid ?? null]), [[1, 1, null], [2, 0, '数据不存在']]);
    assert.deepEqual([r.returns.total, r.returns.read, r.returns.complete], [0, 0, true]);
    assert.match(r.returns.note, /never been seen/);
    assert.equal(r.complete, true);
    assert.deepEqual(r.problems, []);
    const text = JSON.stringify(r);
    for (const secret of [CONTACT, PHONE, PLACE, SELLER]) assert.equal(text.includes(secret), false, `${secret} is not output`);
    assert.ok(r.units.templateCosts && r.units.strategy);
});

test('--raw: the rows as the platform sends them (contact, phone and place included), marked sensitive, with the warning', async () => {
    const { out, r, h } = await runWith({ raw: true });
    assert.equal(out.sensitive, true);
    assert.ok(h.notes.some((n) => /^\[RAW\]/.test(n)));
    assert.equal(r.raw.addresses[0].phone, PHONE);
    assert.equal(r.raw.addresses[0].contactName, CONTACT);
    assert.equal(r.raw.plans[0].warehouse.contractor.fullName, CONTACT);
    assert.equal(r.raw.templates[0].sellerId, SELLER);
    const withReturns = await runWith({ raw: true, 'strategy-id': '7' }, { returns: [{ id: 3, address_record: { phone: PHONE } }], strategies: { 7: { id: 7, address_record: { phone: PHONE } } } });
    assert.equal(withReturns.r.raw.returns[0].address_record.phone, PHONE);
    assert.equal(withReturns.r.raw.returnStrategy[0].config_info.id, 7);
    const refused = await runWith({ raw: true, view: 'returns', 'strategy-id': '9' });
    assert.equal(refused.r.raw.returnStrategy, undefined, 'a refused strategy has no raw answer');
    assert.deepEqual(refused.r.raw.returns, [], 'an empty list has no raw rows');
    const noRaw = await runWith({ 'strategy-id': '7' }, { returns: [{ id: 3 }], strategies: { 7: { id: 7 } } });
    assert.equal(noRaw.r.raw, undefined);
    const plain = await runWith({});
    assert.equal(plain.out.sensitive, false);
    assert.equal(plain.r.raw, undefined);
});

test('a configured strategy is shown with the page\'s words', async () => {
    const { r } = await runWith({ view: 'strategy' }, { strategy: { strategy_id: 's-1', strategy_type: 1, threshold: 59 } });
    assert.equal(r.complete, true, 'no list was read: nothing is incomplete');
    assert.deepEqual([r.strategy.configured, r.strategy.label, r.strategy.thresholdYuan, r.strategy.seenLive], [true, '满额包邮', 59, false]);
});

test('"数据不存在" is a refusal only as seen: HTTP 200, code 0, success false, these words — the same words under another code are an error', async () => {
    await failsWith({ view: 'strategy' }, { override: { [P.strategy]: { code: 500, success: false, msg: '数据不存在', data: null } } }, (e) => e.code === 'PLATFORM_ERROR');
    await failsWith({ view: 'strategy' }, { override: { [P.strategy]: { code: 0, success: false, msg: 'fake other words', data: null } } }, (e) => e.code === 'PLATFORM_ERROR');
    await failsWith({ view: 'strategy' }, { override: { [P.strategy]: { code: 0, success: true, msg: 'ok', data: null } } }, mismatch);
});

test('--check-usage: each template\'s used_item total is held against its usedItemCount; a disagreement is a problem the result carries', async () => {
    const good = await runWith({ view: 'templates', 'check-usage': true });
    assert.deepEqual(sent(good.h).slice(1), ['GET fulfillment-data/carriage_template/used_item?carriage_template_id=tpl-1&page_no=1&page_size=1',
        'GET fulfillment-data/carriage_template/used_item?carriage_template_id=tpl-2&page_no=1&page_size=1']);
    assert.deepEqual([good.r.templates.usageCheck.checked, good.r.templates.usageCheck.agree], [2, 2]);
    assert.deepEqual(good.r.problems, []);
    const bad = await runWith({ view: 'templates', 'check-usage': true }, { usedTotals: { 'tpl-2': 21 } });
    assert.equal(bad.r.templates.usageCheck.agree, 1);
    assert.deepEqual(bad.r.templates.usageCheck.rows[1], { templateId: 'tpl-2', usedItemCount: 20, usedItemTotal: 21, agree: false });
    assert.match(bad.r.problems[0], /tpl-2: usedItemCount is 20 but used_item reports 21/);
    assert.equal(JSON.stringify(bad.r).includes('fake-item-name'), false, 'the items\' names are not output');
});

test('paging: each list has the page\'s own size; --all reads every page, one page of several says it is not complete', async () => {
    const templates = [1, 2, 3, 4, 5].map((n) => template(n));
    const all = await runWith({ view: 'templates', all: true, 'page-size': '2' }, { templates });
    assert.deepEqual(all.h.seen.map((s) => s.query.page_index), ['1', '2', '3']);
    assert.deepEqual([all.r.templates.read, all.r.templates.total, all.r.templates.complete, all.r.complete], [5, 5, true, true]);
    const one = await runWith({ view: 'templates', 'page-size': '2' }, { templates });
    assert.deepEqual([one.r.templates.read, one.r.templates.complete, one.r.complete], [2, false, false]);
    assert.ok(one.h.notes.some((n) => /\[INCOMPLETE\].*运费模板.*2 of 5/.test(n)));
    const addresses = [1, 2, 3].map((n) => address(n));
    const addr = await runWith({ view: 'addresses', all: true, 'page-size': '2' }, { addresses });
    assert.deepEqual(addr.h.seen.map((s) => s.query.pageIndex), ['1', '2']);
    assert.equal(addr.r.addresses.read, 3);
    const returns = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const ret = await runWith({ view: 'returns', all: true, 'page-size': '2' }, { returns });
    assert.deepEqual(ret.h.seen.map((s) => s.query.page), ['0', '1'], 'the strategy list is zero-based, as the page sends page - 1');
    assert.equal(ret.r.returns.read, 3);
    assert.equal(ret.r.returns.note, undefined);
});

test('a plan list that is missing without the platform\'s words stops the run as a changed answer; an inner failure is the platform\'s error', async () => {
    await failsWith({ view: 'plans' }, { override: { [P.plans]: { code: 0, success: true, msg: '成功', data: { success: true } } } }, mismatch);
    await failsWith({ view: 'plans' }, { override: { [P.plans]: { code: 0, success: true, msg: '成功', data: { success: false, msg: 'fake inner no', planInfoList: [] } } } },
        (e) => e.code === 'PLATFORM_ERROR' && /inner success is false/.test(e.message));
});

test('--strategy-id: a strategy that is not this shop\'s is answered with the platform\'s words; one that is is shown by ids and counts', async () => {
    const unknown = await runWith({ view: 'returns', 'strategy-id': '9' });
    assert.equal(unknown.h.seen.at(-1).search, '?strategy_id=9');
    assert.deepEqual(unknown.r.returns.strategy, { requestedId: 9, found: false, platformSaid: '获取商家退货策略失败,商家id不一致' });
    const known = await runWith({ view: 'returns', 'strategy-id': '7' }, { strategies: { 7: { id: 7, dimension: 2, sku_infos: [{}], address_record: { phone: PHONE } } } });
    assert.deepEqual([known.r.returns.strategy.found, known.r.returns.strategy.strategy.id, known.r.returns.strategy.strategy.skuInfoCount], [true, 7, 1]);
    assert.equal(JSON.stringify(known.r).includes(PHONE), false);
    // the same words under another code are an error
    await failsWith({ view: 'returns', 'strategy-id': '9' }, { override: { [P.returnStrategy]: { code: 500, success: false, msg: '获取商家退货策略失败,商家id不一致', data: null } } }, (e) => e.code === 'PLATFORM_ERROR');
});

test('the rows of a multi-address list that has strategies are ids and field names, never the address behind them', async () => {
    const { r } = await runWith({ view: 'returns' }, { returns: [{ id: 3, strategy_name: 'fake', address_record: { phone: PHONE, full_address: PLACE } }] });
    assert.deepEqual(r.returns.rows, [{ id: 3, fieldNames: ['address_record', 'id', 'strategy_name'] }]);
    assert.equal(JSON.stringify(r).includes(PHONE), false);
    assert.equal(r.returns.note, undefined);
});

test('nothing is created, edited or deleted: every request is a GET', async () => {
    const { h } = await runWith({ 'check-usage': true, 'strategy-id': '9' });
    for (const s of h.seen) {
        assert.equal(s.method, 'GET');
        assert.equal(isReadRequest(s.method, s.pathname, s.body), true);
    }
});

test('options are checked before anything is sent', async () => {
    for (const bad of [{ view: '' }, { view: 'templates', 'page-size': '101' }, { view: 'nope' }, { view: 'strategy', 'check-usage': true }, { view: 'templates', 'strategy-id': '1' }, { view: 'returns', 'strategy-id': 'abc' }, { view: 'returns', 'strategy-id': '-1' },
        { view: 'strategy', 'page-size': '5' }, { view: 'templates', all: true, pages: '2' }]) {
        const h = await failsWith(bad, {}, usage);
        assert.equal(h.seen.length, 0, JSON.stringify(bad));
    }
});

test('through the CLI: listed, with help, and a bad view is a usage error (exit 2) before a browser is touched', async () => {
    const help = await cli(['logistics-tools', '--help'], {});
    assert.equal(help.code, 0);
    assert.match(help.stdout, /logistics-tools/);
    const bad = await cli(['logistics-tools', '--view', 'nope'], { XHS_CDP_ENDPOINT: 'http://127.0.0.1:1' });
    assert.equal(bad.code, 2);
});
