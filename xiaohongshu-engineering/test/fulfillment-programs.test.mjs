// `fulfillment-programs` (履约保障与激励), against a simulated platform shaped like the real answers of 2026-10-13 (docs/VALIDATION.md): the answers' own habits are in it —
// listsku / itemaward answer inside a second `data`, markup text `{{ "type": "text", … }}`, an update_time that is the time of the request, mixed key casing — and every value
// is invented. Asserted: what is sent (paths, methods, bodies and their key order, the signing app), the strict readings, what is withheld, the page's view choice and window
// rules, the paging, and that nothing but registered reads goes out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReadRequest, READ_POSTS } from '../src/read-guard.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { dslText, publicHref, updateStamp } from '../src/ark/fulfillment-common.mjs';
import {
    AWARD_FIRST_MONTH, PROGRAM_PATHS, PROGRAMS_APP, WINDOWS, awardWindow, itemAwardBody, listBody, readEncourageOrderInfo, readFakeOne, readFastRefund, readGrayConfig, readItemAward, readItemList,
    readRevampGray, readSecurePurchase, readSellerAward, readSellerGray, readShipInfo, readSkuList, readStatistics, shipInfoBody,
} from '../src/ark/fulfillment-programs.mjs';
import * as programsCmd from '../src/commands/fulfillment-programs.mjs';
import { cli } from './support/cli.mjs';
import { NOW, failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

const P = Object.fromEntries(Object.entries(PROGRAM_PATHS).map(([k, v]) => [k, v.replace('edith:', '/api/edith')]));
const text = (content, extra = '') => `{{ "type": "text", "content": "${content}"${extra} }}`;
const NOW_MS = NOW.getTime();
const SKU_NAME = 'fake-sku-name';
const PICTURE = 'http://img.example/fake-picture';

const securePurchase = (over = {}) => ({
    seller_secure_purchase_status: {
        right_statuses: [
            { code: 'returnable7', name: 'fake right A', status: 1, status_text: 'fake met', requirements: 'fake requirement', desc: 'fake description', hover: 'fake hover' },
            { code: 'carriageInsurance', name: 'fake right B', status: 2, status_text: 'fake not opened', requirements: 'fake requirement', desc: 'fake description' },
            { code: 'fakeOneCompensateFour', name: 'fake right C', status: 2, status_text: 'fake not opened', extend_attr: { cleanTag: 'true' } },
        ],
        ...over,
    },
});
const fakeOne = (over = {}) => ({
    fake_one_compensate_four_status: 0, fake_one_compensate_ten_status: 0, fake_one_compensate_ten_updateTime: NOW_MS, can_set_fake_one_compensate_ten: false, clean_tag: true,
    has_negative_feedback: false, update_time: NOW_MS,
    service_description: `1.fake condition. {{"type":"link","href":"https://ark.xiaohongshu.com/fake/page?metricKey=fake","content":"fake link"}}\n2.fake other. {{"type":"link","href":"https://doc.example/fake?scode=SECRET","content":"fake doc"}}`,
    ...over,
});
const fastRefund = (over = {}) => ({ un_delivery_fast_refund_enabled: false, un_delivery_fast_refund_update_time: NOW_MS, return_fast_refund_enabled: false, return_fast_refund_update_time: NOW_MS, ...over });
const orderInfo = (over = {}) => ({ presale_percentage: 0, has_enjoy_encourage_sku: true, create_time: NOW_MS - 7 * 3600e3, fast_ship_order_num_percentage: 61, spot_goods_order_num_percentage: 97, ...over });
const statistics = (over = {}) => ({
    rules_link: '{{ "type":"link","href": "https://school.xiaohongshu.com/fake/rules","content": "fake rules","color":"rgba(0,0,0,.7)"}}', preview_image_url: PICTURE,
    rights: [
        { img: PICTURE, title: 'fake right', description: `fake effect ${text('+1%')}`, link: '' },
        { img: PICTURE, title: 'fake right 2', description: text('fake effect 2'), link: 'https://school.xiaohongshu.com/fake/right' },
    ],
    show_sku_view: true, title: `${text('fake title')}\n${text('fake title 2')}`, guide_text: text('fake guide'), ...over,
});
const shipInfo = (selected = 'SEVEN_DAYS', over = {}) => ({
    title: text('fake performance'), sub_title: text('统计时间：2026-10-01 至 2026-10-07'), all_date: [{ value: 'SEVEN_DAYS', label: '近7天' }, { value: 'THIRTY_DAYS', label: '近30天' }], selected_date: selected,
    data: [
        { title: text('fake card A'), value: text('12.34'), unit: text(' %'), tooltip: 'fake tooltip', description: text('fake note'), img: PICTURE },
        { title: text('fake card B'), value: text('n/a'), unit: text(''), tooltip: 'fake tooltip 2' },
    ],
    ...over,
});
const sellerAward = (over = {}) => ({
    title: text('fake rewards'), text: text('fake as of yesterday'),
    rewards_list: [
        { value: `${text('fake reward A')} ${text('fake state', ',"style":"x"')}`, href: '', img: PICTURE, tooltip_img: PICTURE, action: 1, status: 1, tooltip_style: '' },
        { value: text('fake reward B'), href: 'https://ark.xiaohongshu.com/fake/punishment', img: PICTURE, action: 3, status: 1 },
    ],
    ...over,
});
const skuRow = (n, over = {}) => ({
    sku_name: `${SKU_NAME}-${n}`, delivery_time: { color: 'blue', time_type: 'fake type', value: '48h' }, item_id: `item-${n}`, sku_id: `sku-${n}`,
    recommend_set_delivery_time: { time_type: 'fake type', value: '24h', color: 'green' }, images: [{ path: 'fake', link: PICTURE }], none_recommend_desc: '',
    ship_performance: 'fake performance', expect_award: 'fake award', ...over,
});

/** cfg: skus (rows), items (rows), showSku, window answers, awardRows, overrides per path. */
function platform(cfg = {}) {
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        const o = cfg.override?.[r.pathname];
        if (o !== undefined) return typeof o === 'function' ? o(r) : o;
        switch (key) {
            case `GET ${P.securePurchase}`: return ok(securePurchase());
            case `GET ${P.fakeOne}`: return ok(fakeOne(cfg.fakeOne));
            case `GET ${P.fastRefund}`: return ok(fastRefund(cfg.fastRefund));
            case `GET ${P.encourageOrderInfo}`: return ok(orderInfo());
            case `POST ${P.grayConfig}`: return ok({ graySellerConfig: { carriageInsuranceV2: true, noLogistics: false } });
            case `POST ${P.sellerGray}`: return ok({ result: true, gray_results: [{ gray_key: 'abnormal', hit: true }, { hit: false, gray_key: 'esFallback' }] });
            case `POST ${P.revampGray}`: return ok({ hit_gray: true });
            case `POST ${P.statistics}`: return ok(statistics({ ...(cfg.showSku === undefined ? {} : { show_sku_view: cfg.showSku }), ...(cfg.statistics ?? {}) }));
            case `POST ${P.shipInfo}`: return ok(shipInfo(r.body?.selected_date ?? 'SEVEN_DAYS', cfg.shipInfo));
            case `POST ${P.sellerAward}`: return ok(sellerAward());
            case `POST ${P.listSku}`: {
                const rows = cfg.skus ?? [skuRow(1), skuRow(2)];
                const from = r.body.page_index * r.body.page_size;
                return ok({ data: { sku_infos: rows.slice(from, from + r.body.page_size), total: rows.length, ...(cfg.skuOver ?? {}) } });
            }
            case `POST ${P.listItem}`: {
                const rows = cfg.items ?? [{ item_id: 'item-1', item_name: 'fake-item-name' }];
                const from = r.body.page_index * r.body.page_size;
                return ok({ item_infos: rows.slice(from, from + r.body.page_size), total: rows.length, all_item_total: 40 });
            }
            case `POST ${P.itemAward}`: {
                const rows = cfg.awards ?? [];
                const from = r.body.page_index * r.body.page_size;
                return ok({ data: { total: rows.length, today_or24_h_ship_total: 0, spot_ship_total: rows.length, item_infos: rows.slice(from, from + r.body.page_size) } });
            }
            default: throw new Error(`unexpected request ${key}`);
        }
    };
}
const runWith = (opts, cfg) => runWithPlatform(programsCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(programsCmd, platform, opts, cfg, check);
const sent = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);

// ════════ the pure parts ════════

test('the markup text: a segment becomes its content, the words between segments stay, a link is kept and a segment that is not JSON is counted, never guessed', () => {
    const r = dslText(`a {{ "type":"text","content":"B" }} c {{ "type":"highlight",  "content": "11%" }} {{ "type":"link","href":"https://ark.xiaohongshu.com/x?y=1","content":"L" }} {{ not json }}`);
    assert.equal(r.text, 'a B c 11% L {{ not json }}');
    assert.deepEqual(r.links, [{ content: 'L', href: 'https://ark.xiaohongshu.com/x?y=1' }]);
    assert.deepEqual([r.segments, r.unparsed], [4, 1]);
    assert.deepEqual(dslText(undefined), { text: '', links: [], segments: 0, unparsed: 0 });
    assert.equal(dslText('plain text without markup').text, 'plain text without markup');
    assert.equal(dslText('{{ "type": "text" }}').unparsed, 1, 'a segment without content is not read');
    // the page takes what is between {{ and }} and parses it as the body of an object
    assert.equal(dslText('{{"type":"text","content":"x"}}').text, 'x');
    assert.deepEqual(dslText('{{"type":"text","content":"x","href":"https://ark.xiaohongshu.com/y"}}').links, [], 'a text segment is not a link, whatever else it carries');
    assert.deepEqual(dslText('{{"type":"link","content":"x"}}').links, [], 'a link without an href is no link');
    assert.equal(dslText('{{"type":"link","content":"x"}}').text, 'x');
});

test('a link of the platform keeps its query; a link elsewhere keeps host and path only (a share code lives in the query)', () => {
    assert.equal(publicHref('https://school.xiaohongshu.com/a/b?c=1'), 'https://school.xiaohongshu.com/a/b?c=1');
    assert.equal(publicHref('https://doc.weixin.qq.com/sheet/e3_X?scode=SECRET&tab=1'), 'https://doc.weixin.qq.com/sheet/e3_X');
    assert.equal(publicHref('not a url'), null);
    assert.equal(publicHref('https://evilxiaohongshu.com/x?y=1'), 'https://evilxiaohongshu.com/x', 'only the platform\'s own host suffix counts');
});

test('an update_time within two minutes of the request is the request time (nothing was ever set); an older one is not', () => {
    assert.equal(updateStamp(NOW_MS - 5000, NOW).isRequestTime, true);
    assert.equal(updateStamp(NOW_MS - 3 * 3600e3, NOW).isRequestTime, false);
    assert.equal(updateStamp(NOW_MS, undefined).isRequestTime, null, 'without a clock it is not claimed');
    assert.equal(updateStamp(NOW_MS - 120000, NOW).isRequestTime, true, 'two minutes exactly is still the request time');
    assert.equal(updateStamp(NOW_MS + 120000, NOW).isRequestTime, true);
    assert.equal(updateStamp(NOW_MS - 120001, NOW).isRequestTime, false);
    assert.equal(updateStamp(1700000000000, new Date(1700000100000)).beijing, '2023-11-15 06:13:20');
});

test('the 安心购 list: strict rows, the platform\'s words, status passed through; duplicates are a problem, a missing list or code is SCHEMA_MISMATCH', () => {
    const r = readSecurePurchase(securePurchase());
    assert.equal(r.count, 3);
    assert.deepEqual(r.byStatus, { 1: 1, 2: 2 });
    assert.deepEqual(r.rights[0], { code: 'returnable7', name: 'fake right A', status: 1, statusText: 'fake met', requirements: 'fake requirement', description: 'fake description', hover: 'fake hover' });
    assert.deepEqual(r.rights[2].extend, { cleanTag: 'true' });
    assert.deepEqual(r.problems, []);
    const dup = readSecurePurchase({ seller_secure_purchase_status: { right_statuses: [{ code: 'a', name: 'n', status: 1 }, { code: 'a', name: 'n2', status: 2 }] } });
    assert.match(dup.problems[0], /listed twice/);
    const odd = readSecurePurchase({ seller_secure_purchase_status: { right_statuses: [{ code: 'a', name: 'n', status: 9, extra_field: 1, extend_attr: { deep: { a: 1 }, list: [1] } }] } });
    assert.deepEqual(odd.rights[0].otherFields, ['extra_field']);
    assert.deepEqual(odd.rights[0].extend, { deep: '(object)', list: '(list)' });
    for (const bad of [null, {}, { seller_secure_purchase_status: {} }, { seller_secure_purchase_status: { right_statuses: {} } },
        { seller_secure_purchase_status: { right_statuses: [{ name: 'n', status: 1 }] } }, { seller_secure_purchase_status: { right_statuses: [{ code: 'a', name: 'n', status: '1' }] } },
        { seller_secure_purchase_status: { right_statuses: [{ code: 'a', name: 'n', status: 1, status_text: 5 }] } }, { seller_secure_purchase_status: { right_statuses: [null] } },
        { seller_secure_purchase_status: { right_statuses: [{ code: 'a', name: 'n', status: 1, extend_attr: 'x' }] } }, { seller_secure_purchase_status: { right_statuses: [{ code: 'a', name: 'n', status: 1, extend_attr: [1] }] } },
        { seller_secure_purchase_status: { right_statuses: [{ code: 'a', name: '', status: 1 }] } }, { seller_secure_purchase_status: { right_statuses: [{ code: '', name: 'n', status: 1 }] } }]) {
        assert.throws(() => readSecurePurchase(bad), mismatch, JSON.stringify(bad));
    }
    assert.deepEqual(readSecurePurchase({ seller_secure_purchase_status: { right_statuses: [] } }).rights, [], 'a list that is present and empty is an empty list');
});

test('假一赔四: the four status is required, the rest is typed when present, the text is the page\'s words with its links, unknown fields are named', () => {
    const r = readFakeOne(fakeOne({ brand_new_field: 1 }), NOW);
    assert.equal(r.fourStatus, 0);
    assert.equal(r.tenStatus, 0);
    assert.deepEqual([r.canSetTen, r.cleanTag, r.hasNegativeFeedback], [false, true, false]);
    assert.equal(r.updateTime.isRequestTime, true);
    assert.match(r.serviceDescription.text, /^1\.fake condition\. fake link\n2\.fake other\. fake doc$/);
    assert.deepEqual(r.serviceDescription.links, [{ content: 'fake link', href: 'https://ark.xiaohongshu.com/fake/page?metricKey=fake' }, { content: 'fake doc', href: 'https://doc.example/fake' }]);
    assert.deepEqual(r.otherFields, ['brand_new_field']);
    assert.equal(readFakeOne({ fake_one_compensate_four_status: 1 }, NOW).tenStatus, undefined, 'an optional field that is absent is absent, not 0');
    for (const bad of [null, {}, { fake_one_compensate_four_status: '0' }, fakeOne({ clean_tag: 'yes' }), fakeOne({ update_time: '1' }), fakeOne({ update_time: NaN }), fakeOne({ service_description: 3 })]) {
        assert.throws(() => readFakeOne(bad, NOW), mismatch, JSON.stringify(bad));
    }
});

test('极速退款: both switches are required booleans; a missing flag is not "off"', () => {
    const r = readFastRefund(fastRefund({ return_fast_refund_enabled: true }), NOW);
    assert.deepEqual([r.unDelivery.enabled, r.returnGoods.enabled, r.unDelivery.updateTime.isRequestTime], [false, true, true]);
    for (const bad of [null, {}, { un_delivery_fast_refund_enabled: false }, fastRefund({ return_fast_refund_enabled: 'false' }), fastRefund({ un_delivery_fast_refund_update_time: 'x' })]) {
        assert.throws(() => readFastRefund(bad, NOW), mismatch, JSON.stringify(bad));
    }
});

test('发货激励 order shares: required numbers and a boolean; a percentage outside 0..100 is a problem, not a refusal', () => {
    const r = readEncourageOrderInfo(orderInfo());
    assert.deepEqual([r.presalePercentage, r.fastShipOrderPercentage, r.spotGoodsOrderPercentage, r.hasEnjoyEncourageSku], [0, 61, 97, true]);
    assert.deepEqual(r.problems, []);
    assert.match(readEncourageOrderInfo(orderInfo({ spot_goods_order_num_percentage: 140 })).problems[0], /outside 0\.\.100/);
    assert.match(readEncourageOrderInfo(orderInfo({ presale_percentage: -1 })).problems[0], /presalePercentage is -1/);
    assert.match(readEncourageOrderInfo(orderInfo({ fast_ship_order_num_percentage: 100.5 })).problems[0], /fastShipOrderPercentage is 100\.5/);
    assert.match(readEncourageOrderInfo(orderInfo({ spot_goods_order_num_percentage: 101 })).problems[0], /spotGoodsOrderPercentage is 101/);
    assert.equal(r.createTime.ms, NOW_MS - 7 * 3600e3, 'the answer\'s own time is shown');
    assert.equal('createTime' in readEncourageOrderInfo(orderInfo({ create_time: undefined })), false);
    assert.deepEqual(readEncourageOrderInfo(orderInfo({ presale_percentage: 0, spot_goods_order_num_percentage: 100 })).problems, [], '0 and 100 are inside the scale');
    for (const bad of [null, {}, orderInfo({ has_enjoy_encourage_sku: 1 }), orderInfo({ presale_percentage: null }), orderInfo({ presale_percentage: NaN }), orderInfo({ presale_percentage: '5' }), (({ fast_ship_order_num_percentage: _x, ...rest }) => rest)(orderInfo())]) {
        assert.throws(() => readEncourageOrderInfo(bad), mismatch);
    }
});

test('the gray lookups: flags must be booleans, hits are {gray_key, hit}, hit_gray is a boolean', () => {
    assert.deepEqual(readGrayConfig({ graySellerConfig: { b: false, a: true } }).flags, { a: true, b: false });
    assert.throws(() => readGrayConfig({ graySellerConfig: { a: 'true' } }), mismatch);
    assert.throws(() => readGrayConfig({}), mismatch);
    const g = readSellerGray({ result: true, gray_results: [{ gray_key: 'a', hit: true }, { gray_key: 'a', hit: false }] });
    assert.equal(g.problems.length, 1);
    assert.deepEqual(readSellerGray({ result: true, gray_results: [{ gray_key: 'a', hit: true }, { gray_key: 'b', hit: false }] }).problems, []);
    assert.throws(() => readSellerGray({ result: true, gray_results: [{ gray_key: 'a', hit: 1 }] }), mismatch);
    assert.throws(() => readSellerGray({ result: true }), mismatch, 'an absent list is not "no gray"');
    assert.throws(() => readSellerGray({ result: true, gray_results: [null] }), mismatch);
    assert.throws(() => readSellerGray({ result: true, gray_results: [{ hit: true }] }), mismatch);
    assert.equal(readRevampGray({ hit_gray: false }).hit, false);
    assert.throws(() => readRevampGray({}), mismatch);
});

test('the programme card: rights with the platform\'s words; an absent show_sku_view is null (the page\'s true is its display default, not a statement)', () => {
    const r = readStatistics(statistics());
    assert.equal(r.title.text, 'fake title\nfake title 2');
    assert.equal(r.rulesLink.links[0].href, 'https://school.xiaohongshu.com/fake/rules');
    assert.deepEqual(r.rights.map((x) => x.title), ['fake right', 'fake right 2']);
    assert.equal(r.rights[0].link, undefined);
    assert.equal(r.rights[0].description.text, 'fake effect +1%');
    assert.equal('description' in readStatistics(statistics({ rights: [{ title: 'bare right' }] })).rights[0], false, 'a right without a description has none');
    assert.equal(readStatistics(statistics({ rights: [{ title: '' }] })).rights[0].title, '', 'an empty title is a title');
    assert.equal(r.rights[1].link, 'https://school.xiaohongshu.com/fake/right');
    assert.equal(r.showSkuView, true);
    const { show_sku_view: _omit, ...without } = statistics();
    assert.equal(readStatistics(without).showSkuView, null);
    assert.equal(readStatistics(statistics({ show_sku_view: false })).showSkuView, false);
    assert.throws(() => readStatistics({ ...statistics(), rights: undefined }), mismatch);
    assert.throws(() => readStatistics(statistics({ rights: [null] })), mismatch);
    assert.throws(() => readStatistics(statistics({ rights: [7] })), mismatch);
    assert.throws(() => readStatistics(statistics({ show_sku_view: 'true' })), mismatch);
});

test('the performance cards: the window echo, the stated period with its inclusive day count, numbers read from the text only when they are numbers', () => {
    const r = readShipInfo(shipInfo('THIRTY_DAYS'));
    assert.deepEqual(r.window.selected, 'THIRTY_DAYS');
    assert.deepEqual(r.window.options.map((o) => o.value), ['SEVEN_DAYS', 'THIRTY_DAYS']);
    assert.deepEqual(r.window.statedPeriod, { from: '2026-10-01', to: '2026-10-07', calendarDays: 7 });
    assert.deepEqual(r.cards[0], { title: 'fake card A', value: '12.34', valueNumber: 12.34, unit: '%', tooltip: 'fake tooltip', description: 'fake note' });
    assert.equal(r.cards[1].valueNumber, null);
    assert.equal(readShipInfo(shipInfo('SEVEN_DAYS', { all_date: [{ value: 'SEVEN_DAYS', label: '' }] })).window.label, '', 'an empty label is a label');
    assert.equal(readShipInfo(shipInfo('ONE_DAYS')).window.label, null, 'a window that is not offered has no label');
    assert.equal(readShipInfo(shipInfo('SEVEN_DAYS', { sub_title: text('no period here') })).window.statedPeriod, null);
    assert.equal(readShipInfo(shipInfo('SEVEN_DAYS', { title: text('') })).title, '', 'a title that is present and empty is empty, not absent');
    assert.equal(readShipInfo(shipInfo('SEVEN_DAYS', { title: undefined })).title, null);
    for (const bad of [null, shipInfo('SEVEN_DAYS', { selected_date: '' }), shipInfo('SEVEN_DAYS', { all_date: undefined }), shipInfo('SEVEN_DAYS', { all_date: ['x'] }), shipInfo('SEVEN_DAYS', { all_date: [null] }), shipInfo('SEVEN_DAYS', { data: [null] }), shipInfo('SEVEN_DAYS', { data: [7] }), shipInfo('SEVEN_DAYS', { data: {} }), shipInfo('SEVEN_DAYS', { data: [{ value: text('1') }] })]) {
        assert.throws(() => readShipInfo(bad), mismatch);
    }
});

test('the cumulative rewards: the text per reward, its link, the page\'s codes passed through', () => {
    const r = readSellerAward(sellerAward());
    assert.deepEqual(r.rewards[0], { text: 'fake reward A fake state', action: 1, status: 1 });
    assert.deepEqual(r.rewards[1], { text: 'fake reward B', href: 'https://ark.xiaohongshu.com/fake/punishment', action: 3, status: 1 });
    assert.equal(r.title, 'fake rewards');
    assert.equal(readSellerAward(sellerAward({ text: text('') })).text, '', 'an empty text is empty, not absent');
    assert.equal(readSellerAward(sellerAward({ text: undefined })).text, null);
    assert.equal(readSellerAward(sellerAward({ title: text('') })).title, '');
    assert.equal(readSellerAward(sellerAward({ title: undefined })).title, null);
    assert.throws(() => readSellerAward(sellerAward({ rewards_list: undefined })), mismatch);
    assert.throws(() => readSellerAward(sellerAward({ rewards_list: [{ href: '' }] })), mismatch);
    assert.throws(() => readSellerAward(sellerAward({ rewards_list: [null] })), mismatch);
    assert.throws(() => readSellerAward(sellerAward({ rewards_list: [4] })), mismatch);
});

test('the SKU list: inside a second data; ids required; the name and the pictures are not in a row', () => {
    const r = readSkuList({ data: { sku_infos: [skuRow(1), skuRow(2, { delivery_time: undefined, recommend_set_delivery_time: undefined, extra_field: 1 })], total: 7 } });
    assert.equal(r.total, 7);
    assert.deepEqual(r.rows[0], {
        skuId: 'sku-1', itemId: 'item-1', deliveryTime: { type: 'fake type', value: '48h', color: 'blue' }, recommendedDeliveryTime: { type: 'fake type', value: '24h', color: 'green' },
        noRecommendationNote: '', shipPerformance: 'fake performance', expectedAward: 'fake award',
    });
    assert.deepEqual([r.rows[1].deliveryTime, r.rows[1].recommendedDeliveryTime, r.rows[1].otherFields], [null, null, ['extra_field']]);
    const blank = readSkuList({ data: { sku_infos: [skuRow(3, { delivery_time: { time_type: '', value: '', color: '' } })], total: 1 } });
    assert.deepEqual(blank.rows[0].deliveryTime, { type: '', value: '', color: '' }, 'an empty word is an empty word, not an absent one');
    assert.equal(JSON.stringify(r).includes(SKU_NAME), false);
    assert.equal(JSON.stringify(r).includes(PICTURE), false);
    for (const bad of [null, {}, { data: {} }, { data: { sku_infos: [] } }, { data: { sku_infos: [], total: '1' } }, { sku_infos: [], total: 0 }, { data: { sku_infos: [null], total: 1 } }, { data: { sku_infos: [3], total: 1 } },
        { data: { sku_infos: [skuRow(1, { sku_id: '' })], total: 1 } }, { data: { sku_infos: [skuRow(1, { item_id: undefined })], total: 1 } }, { data: { sku_infos: [skuRow(1, { item_id: '' })], total: 1 } },
        { data: { sku_infos: [skuRow(1, { delivery_time: 'x' })], total: 1 } }, { data: { sku_infos: [skuRow(1, { ship_performance: 5 })], total: 1 } }]) {
        assert.throws(() => readSkuList(bad), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
});

test('the item list and the item awards: counts are required; rows (never seen) are ids and field names', () => {
    const items = readItemList({ item_infos: [{ item_id: 'item-1', item_name: 'n' }, { other: 1 }], total: 5, all_item_total: 40 });
    assert.deepEqual(items.rows, [{ itemId: 'item-1', fieldNames: ['item_id', 'item_name'] }, { itemId: null, fieldNames: ['other'] }]);
    assert.deepEqual([items.total, items.allItemTotal], [5, 40]);
    assert.equal(readItemList({ item_infos: [], total: 0 }).allItemTotal, undefined);
    assert.deepEqual(readItemList({ item_infos: [{ item_id: '' }, { item_id: 5 }], total: 2 }).rows.map((x) => x.itemId), [null, null], 'only a non-empty string is an id');
    assert.throws(() => readItemList({ item_infos: [1], total: 1 }), mismatch);
    assert.throws(() => readItemList({ item_infos: [] }), mismatch);
    assert.throws(() => readItemList({ total: 0 }), mismatch);
    const award = readItemAward({ data: { total: 1, today_or24_h_ship_total: 0, spot_ship_total: 1, item_infos: [{ item_id: 'item-1', awards: ['a', 'b'], award_time: '2026-09', x: 1 }] } });
    assert.deepEqual(award.rows[0], { itemId: 'item-1', awards: ['a', 'b'], awardTime: '2026-09', fieldNames: ['award_time', 'awards', 'item_id', 'x'] });
    assert.deepEqual([award.total, award.spotShipTotal, award.todayOr24HShipTotal], [1, 1, 0]);
    assert.throws(() => readItemAward({ data: { total: 1, today_or24_h_ship_total: 0, spot_ship_total: 1, item_infos: [1] } }), mismatch);
    const odd = readItemAward({ data: { total: 2, today_or24_h_ship_total: 0, spot_ship_total: 0, item_infos: [{ item_id: '', awards: [1], award_time: 5 }, { item_id: 7 }] } });
    assert.deepEqual(odd.rows.map((x) => [x.itemId, x.awards, x.awardTime]), [[null, null, null], [null, null, null]]);
    for (const bad of [null, {}, { data: {} }, { data: { total: 0, spot_ship_total: 0, item_infos: [] } }, { data: { total: 0, spot_ship_total: 0, today_or24_h_ship_total: 0 } }]) {
        assert.throws(() => readItemAward(bad), mismatch);
    }
});

test('the bodies are the page\'s: key order, snake_case; the first shipinfo carries no date', () => {
    assert.equal(JSON.stringify(shipInfoBody()), '{}');
    assert.equal(JSON.stringify(shipInfoBody('THIRTY_DAYS')), '{"selected_date":"THIRTY_DAYS"}');
    assert.equal(JSON.stringify(listBody({ pageIndex: 0, pageSize: 10 })), '{"page_index":0,"page_size":10,"selected_date":"SEVEN_DAYS"}');
    assert.equal(JSON.stringify(itemAwardBody({ pageIndex: 2, pageSize: 10, startMs: 1, endMs: 2 })), '{"page_index":2,"page_size":10,"start_time":1,"end_time":2}');
    assert.deepEqual(Object.keys(WINDOWS), ['SEVEN_DAYS', 'THIRTY_DAYS']);
});

test('the item-award window is the page\'s: first day 00:00 to the last millisecond of the last day, Beijing time, and only months the page offers', () => {
    const w = awardWindow('2024-06', '2026-10', '2026-10');
    assert.deepEqual([w.startMs, w.endMs, w.firstDay, w.lastDay], [1717171200000, 1793462399999, '2024-06-01', '2026-10-31']);
    assert.equal(awardWindow('2026-02', '2026-02', '2026-10').lastDay, '2026-02-28');
    assert.equal(awardWindow('2028-02', '2028-02', '2028-10').lastDay, '2028-02-29');
    assert.throws(() => awardWindow('2024-05', '2026-10', '2026-10'), usage);
    assert.throws(() => awardWindow('2024-06', '2026-11', '2026-10'), usage);
    assert.throws(() => awardWindow('2026-09', '2026-08', '2026-10'), usage);
    for (const bad of ['2026-1', '2026-13', '2026-00', 'x', '2026-10-01']) assert.throws(() => awardWindow(bad, '2026-10', '2026-10'), usage, bad);
    assert.equal(AWARD_FIRST_MONTH, '2024-06');
});

test('every new POST is a registered read with its evidence; the writes of these programs are not', () => {
    for (const k of ['statistics', 'shipInfo', 'sellerAward', 'listSku', 'listItem', 'itemAward', 'grayConfig', 'sellerGray', 'revampGray']) {
        const path = P[k];
        assert.equal(isReadRequest('POST', path), true, path);
        const [, evidence] = READ_POSTS.find(([p]) => p === path);
        assert.match(evidence, /页面代码|抓包/, path);
    }
    for (const w of ['/api/edith/fulfilllment/encourage/updateitem', '/api/edith/fulfillment-data/delivery_encourage/set_sku_delivery_time', '/api/edith/fast_refund/set_fast_refund']) {
        assert.equal(isReadRequest('POST', w), false, w);
    }
    for (const path of Object.values(PROGRAM_PATHS)) assert.doesNotMatch(path, /update|set_|switch|create|delete|upsert/, path);
});

// ════════ the command ════════

test('overview: the four reads in order, GET, no body, signed as the order frontend; the stamps that are the request time are said so', async () => {
    const { r, h } = await runWith({ view: 'overview' });
    assert.deepEqual(sent(h), ['GET fulfillment-info/secure_purchase_status', 'GET fulfillment-data/fake_one_compensate_four', 'GET fast_refund/get_fast_refund',
        'GET fulfillment-data/delivery_encourage/get_seller_encourage_order_info']);
    for (const s of h.seen) {
        assert.equal(s.rawBody, null);
        assert.equal(s.search, '');
        assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, PROGRAMS_APP);
        assert.ok(s.headers['x-s'] && s.headers['x-t']);
    }
    assert.equal(r.overview.securePurchase.count, 3);
    assert.equal(r.overview.fakeOneCompensateFour.fourStatus, 0);
    assert.equal(r.overview.fastRefund.returnGoods.enabled, false);
    assert.equal(r.overview.deliveryEncourage.spotGoodsOrderPercentage, 97);
    assert.equal(r.overview.deliveryEncourage.problems, undefined, 'problems are lifted to the result');
    assert.match(r.notes[0], /^4 update_time value\(s\) equal the time of this request/);
    assert.deepEqual(r.problems, []);
    assert.equal(r.complete, true, 'no list was read: nothing is incomplete');
    assert.equal(r.incentive, undefined);
    assert.equal(r.flags, undefined);
    assert.ok(r.units.percentages && r.units.statuses && r.units.times);
});

test('a program that was set long ago carries a stamp that is not the request time: no note', async () => {
    const old = NOW_MS - 40 * 86400e3;
    const { r } = await runWith({ view: 'overview' }, { fakeOne: { update_time: old, fake_one_compensate_ten_updateTime: old }, fastRefund: { un_delivery_fast_refund_update_time: old, return_fast_refund_update_time: old } });
    assert.equal(r.overview.fakeOneCompensateFour.updateTime.isRequestTime, false);
    assert.equal(r.notes, undefined);
});

test('incentive: the page\'s order and bodies — statistics with no body, shipinfo {}, selleraward {}, then the SKU list for SEVEN_DAYS, ten rows from page 0', async () => {
    const { r, h } = await runWith({ view: 'incentive' });
    assert.deepEqual(sent(h), ['POST fulfilllment/encourage/statistics', 'POST fulfilllment/encourage/shipinfo', 'POST fulfilllment/encourage/selleraward', 'POST fulfilllment/encourage/listsku']);
    assert.deepEqual(h.seen.map((s) => s.rawBody), [null, '{}', '{}', '{"page_index":0,"page_size":10,"selected_date":"SEVEN_DAYS"}']);
    for (const s of h.seen) assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, PROGRAMS_APP);
    assert.equal(r.incentive.programme.showSkuView, true);
    assert.equal(r.incentive.performance.window.selected, 'SEVEN_DAYS');
    assert.equal(r.incentive.rewards.rewards.length, 2);
    assert.deepEqual([r.incentive.list.view, r.incentive.list.viewChosenBy, r.incentive.list.window, r.incentive.list.total, r.incentive.list.read, r.incentive.list.complete],
        ['sku', 'the programme card (show_sku_view)', 'SEVEN_DAYS', 2, 2, true]);
    assert.deepEqual(r.incentive.list.rows.map((x) => x.skuId), ['sku-1', 'sku-2']);
    assert.equal(r.filtersChecked.length, 1, 'no window was asked: only the list\'s unverifiable window is reported');
    assert.equal(r.filtersChecked[0].verdict, 'unverified');
    assert.equal(r.filtersChecked[0].rows_checked, 0, 'no row states a window: none was checked');
    assert.equal(r.filtersChecked[0].rows_unverifiable, 2);
    assert.equal(r.complete, true);
    assert.equal(JSON.stringify(r).includes(SKU_NAME), false, 'the SKU names are not output');
    assert.equal(JSON.stringify(r).includes(PICTURE), false, 'the pictures are not output');
    assert.equal(r.raw, undefined);
});

test('--window 30: both the cards and the list are asked for THIRTY_DAYS; the echo is the check of the cards, the list\'s window cannot be checked on its rows', async () => {
    const { r, h } = await runWith({ view: 'incentive', window: '30' });
    assert.deepEqual(h.seen.map((s) => s.rawBody), [null, '{"selected_date":"THIRTY_DAYS"}', '{}', '{"page_index":0,"page_size":10,"selected_date":"THIRTY_DAYS"}']);
    assert.deepEqual(r.filtersChecked.map((f) => [f.filter, f.asked, f.verdict]), [['window (performance cards)', 'THIRTY_DAYS', 'verified'], ['window (list)', 'THIRTY_DAYS', 'unverified']]);
    assert.deepEqual([r.filtersChecked[0].rows_checked, r.filtersChecked[0].rows_unverifiable, r.filtersChecked[0].unverifiable], [1, 0, []]);
    assert.equal(r.incentive.list.window, 'THIRTY_DAYS');
    const { r: byName } = await runWith({ view: 'incentive', window: 'THIRTY_DAYS' });
    assert.equal(byName.incentive.performance.window.selected, 'THIRTY_DAYS');
    for (const w of ['7', 'SEVEN_DAYS']) {
        const seven = await runWith({ view: 'incentive', window: w });
        assert.equal(seven.h.seen[1].rawBody, '{"selected_date":"SEVEN_DAYS"}', w);
    }
});

test('a platform that answers another window than the one asked is reported, not believed', async () => {
    const { r } = await runWith({ view: 'incentive', window: '30' }, { override: { [P.shipInfo]: ok(shipInfo('SEVEN_DAYS')) } });
    assert.equal(r.filtersChecked[0].verdict, 'rejected');
    assert.match(r.problems[0], /answered the performance cards for SEVEN_DAYS, not for the THIRTY_DAYS asked/);
});

test('a selected_date that is not among the windows the platform lists is a problem; one that is, is not', async () => {
    const odd = await runWith({ view: 'incentive' }, { override: { [P.shipInfo]: ok(shipInfo('ONE_DAYS')) } });
    assert.match(odd.r.problems[0], /selected_date ONE_DAYS is not among the windows the platform offers \(SEVEN_DAYS, THIRTY_DAYS\)/);
    const fine = await runWith({ view: 'incentive' });
    assert.deepEqual(fine.r.problems, []);
});

test('the list view is the programme card\'s choice; the card not saying is the page\'s default (the SKU view) and says so; an option overrides', async () => {
    const itemView = await runWith({ view: 'incentive' }, { showSku: false });
    assert.deepEqual(sent(itemView.h).slice(-1), ['POST fulfilllment/encourage/listitem']);
    assert.equal(itemView.r.incentive.list.view, 'item');
    assert.equal(itemView.r.incentive.list.allItemTotal, 40);
    assert.deepEqual(itemView.r.incentive.list.rows, [{ itemId: 'item-1', fieldNames: ['item_id', 'item_name'] }]);
    const unstated = await runWith({ view: 'incentive' }, { override: { [P.statistics]: ok((({ show_sku_view: _s, ...rest }) => rest)(statistics())) } });
    assert.equal(unstated.r.incentive.list.view, 'sku');
    assert.match(unstated.r.incentive.list.viewChosenBy, /default/);
    assert.equal(unstated.r.incentive.programme.showSkuView, null);
    const forced = await runWith({ view: 'incentive', 'item-view': true });
    assert.equal(forced.r.incentive.list.view, 'item');
    assert.equal(forced.r.incentive.list.viewChosenBy, 'option');
    const forcedSku = await runWith({ view: 'incentive', 'sku-view': true }, { showSku: false });
    assert.equal(forcedSku.r.incentive.list.view, 'sku');
});

test('paging: zero-based page_index; --all reads every page and says complete; one page of several says it is not', async () => {
    const skus = [1, 2, 3, 4, 5].map((n) => skuRow(n));
    const all = await runWith({ view: 'incentive', all: true, 'page-size': '2' }, { skus });
    assert.deepEqual(all.h.seen.filter((s) => s.pathname.endsWith('/listsku')).map((s) => JSON.parse(s.rawBody).page_index), [0, 1, 2]);
    assert.deepEqual([all.r.incentive.list.read, all.r.incentive.list.total, all.r.incentive.list.complete, all.r.incentive.list.pages], [5, 5, true, 3]);
    assert.deepEqual(all.r.problems, [], 'pages of exactly the size asked are not too many rows');
    assert.equal(all.r.complete, true);
    const one = await runWith({ view: 'incentive', 'page-size': '2' }, { skus });
    assert.deepEqual([one.r.incentive.list.read, one.r.incentive.list.complete, one.r.complete], [2, false, false]);
    assert.ok(one.h.notes.some((n) => /\[INCOMPLETE\].*listsku.*2 of 5/.test(n)));
    await failsWith({ view: 'incentive' }, { override: { [P.listSku]: ok({ data: { sku_infos: [skuRow(1)] } }) } }, mismatch);
});

test('a page of more rows than the page size asked is a problem the result carries', async () => {
    const { r } = await runWith({ view: 'incentive', 'page-size': '1' }, { override: { [P.listSku]: ok({ data: { sku_infos: [skuRow(1), skuRow(2)], total: 2 } }) } });
    assert.ok(r.problems.some((p) => /returned 2 rows for a page size of 1/.test(p)));
});

test('--awards: the page\'s window in milliseconds, zero-based pages, the three counts and rows (named, never seen)', async () => {
    const awards = [{ item_id: 'item-9', awards: ['fake award'], award_time: '2026-09' }];
    const { r, h } = await runWith({ view: 'incentive', awards: true }, { awards });
    const body = JSON.parse(h.seen.at(-1).rawBody);
    assert.deepEqual(body, { page_index: 0, page_size: 10, start_time: 1717171200000, end_time: 1793462399999 });
    assert.deepEqual(Object.keys(body), ['page_index', 'page_size', 'start_time', 'end_time']);
    assert.deepEqual([r.incentive.itemAwards.months, r.incentive.itemAwards.total, r.incentive.itemAwards.spotShipTotal, r.incentive.itemAwards.todayOr24HShipTotal], ['2024-06 .. 2026-10', 1, 1, 0]);
    assert.deepEqual(r.incentive.itemAwards.rows[0].awards, ['fake award']);
    const ranged = await runWith({ view: 'incentive', awards: true, 'award-from': '2026-09', 'award-to': '2026-09' }, { awards: [] });
    const b2 = JSON.parse(ranged.h.seen.at(-1).rawBody);
    assert.deepEqual([b2.start_time, b2.end_time], [Date.parse('2026-09-01T00:00:00.000+08:00'), Date.parse('2026-09-30T23:59:59.999+08:00')]);
    assert.deepEqual(ranged.r.incentive.itemAwards.rows, []);
    assert.equal(ranged.r.incentive.itemAwards.complete, true);
});

test('flags: the three gray lookups, POST with no body, in the page\'s order of use', async () => {
    const { r, h } = await runWith({ view: 'flags' });
    assert.deepEqual(sent(h), ['POST fulfillment/gray_seller_config', 'POST fulfillment/seller_gray', 'POST fulfillment/delivery/revamp/gray']);
    assert.ok(h.seen.every((s) => s.rawBody === null));
    assert.deepEqual(r.flags.graySellerConfig.flags, { carriageInsuranceV2: true, noLogistics: false });
    assert.deepEqual(r.flags.sellerGray.hits, [{ key: 'abnormal', hit: true }, { key: 'esFallback', hit: false }]);
    assert.equal(r.flags.deliveryRevampGray.hit, true);
    assert.equal(r.flags.sellerGray.problems, undefined);
});

test('--view all runs the three groups; nothing but registered reads leaves, and none of the programs\' writes', async () => {
    const { r, h } = await runWith({ view: 'all', awards: true });
    assert.ok(r.overview && r.incentive && r.flags);
    assert.equal(h.seen.length, 4 + 4 + 1 + 3);
    for (const s of h.seen) {
        assert.equal(isReadRequest(s.method, s.pathname, s.body), true, `${s.method} ${s.pathname}`);
        assert.doesNotMatch(s.pathname, /updateitem|set_sku_delivery_time|set_fast_refund|switch/);
    }
});

test('--raw: the answers as they are, marked sensitive, with the warning; without it the result carries no raw', async () => {
    const { out, r, h } = await runWith({ view: 'incentive', raw: true });
    assert.equal(out.sensitive, true);
    assert.ok(h.notes.some((n) => /^\[RAW\]/.test(n)));
    assert.equal(r.raw['listSku[0]'].data.sku_infos[0].sku_name, `${SKU_NAME}-1`);
    assert.ok(r.raw.statistics.rights);
    const plain = await runWith({ view: 'incentive' });
    assert.equal(plain.out.sensitive, false);
});

test('a failing read stops the run: the platform\'s words, and nothing later is sent', async () => {
    const h = await failsWith({ view: 'all' }, { override: { [P.fakeOne]: { code: 1001, success: false, msg: 'fake platform no', data: null } } },
        (e) => e.code === 'PLATFORM_ERROR' && /fake platform no/.test(e.message));
    assert.deepEqual(sent(h), ['GET fulfillment-info/secure_purchase_status', 'GET fulfillment-data/fake_one_compensate_four']);
    // an answer that has no data object at all is a changed answer, not an empty program
    await failsWith({ view: 'overview' }, { override: { [P.fastRefund]: { code: 0, success: true, msg: 'ok' } } }, mismatch);
});

test('options that do not belong to the chosen view are refused before anything is sent', async () => {
    const noAwards = await failsWith({ view: 'overview', 'award-from': '2025-01' }, {}, (e) => usage(e) && /--awards is for the 现货激励 page/.test(e.message));
    assert.equal(noAwards.seen.length, 0);
    for (const bad of [{ view: 'incentive', 'page-size': '101' }, { view: '' }, { view: 'nope' }, { view: 'overview', window: '30' }, { view: 'flags', 'sku-view': true }, { view: 'overview', awards: true }, { view: 'incentive', window: '14' },
        { view: 'incentive', 'sku-view': true, 'item-view': true }, { view: 'incentive', 'award-from': '2025-01' }, { view: 'overview', 'page-size': '5' }, { view: 'incentive', all: true, pages: '2' },
        { view: 'incentive', awards: true, 'award-from': '2024-01' }, { view: 'incentive', awards: true, 'award-to': '2999-01' }, { view: 'incentive', awards: true, 'award-from': '' }, { view: 'incentive', awards: true, 'award-to': '' }]) {
        const h = await failsWith(bad, {}, usage);
        assert.equal(h.seen.length, 0, JSON.stringify(bad));
    }
});

test('through the CLI: the command is listed, has help, and a bad view is a usage error (exit 2) without a browser', async () => {
    const help = await cli(['fulfillment-programs', '--help'], {});
    assert.equal(help.code, 0);
    assert.match(help.stdout, /fulfillment-programs/);
    const bad = await cli(['fulfillment-programs', '--view', 'nope'], { XHS_CDP_ENDPOINT: 'http://127.0.0.1:1' });
    assert.equal(bad.code, 2);
});
