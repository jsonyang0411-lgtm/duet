import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    ALLOWLIST_NAMES, SALE_CHANNELS, bindBody, bindBodySpecial, channelIdNumber, checkPeriod, collapseSpecDetail, createBody, fenText, idText, linksOf, parseAllowlist, parseAuthorsDetail,
    parseBeijingTime, parseBoundAuthors, parseByIds, parseChannelRow, parseConfig, parseMainRow, parsePreview, parseSpecialAuthors, parseVerify, readAgreementObject, readPatiently,
    removeBody, repeatedKey, shelfText, statusBody, stockNumber, titleLength, verdictKind, verifyBody, yuanToFen, lookupChannelRow, operationProblem,
} from '../src/commands/fxg/channel-goods-common.mjs';
import { MAIN, SKU_A, SKU_B, UIDS, configData } from './fxg-channel-goods-platform.mjs';

// The pure parts of the 渠道品 commands: the values (ids, yuan to fen, time), the bodies the page's code builds, and what every reader accepts and refuses. Every id, name and number is made up.

const usage = (fn) => assert.throws(fn, (err) => err.exitCode === 2 && err.code === 'USAGE');
const mismatch = (fn, re) => assert.throws(fn, (err) => err.code === 'SCHEMA_MISMATCH' && (re === undefined || re.test(err.message)));
const ok = (data, extra = {}) => ({ code: 0, msg: '', data, ...extra });
const config = (over = {}, main = MAIN) => parseConfig(ok(configData(main, over)), main);

test('the shop flags the page asks for: 78 names (77 distinct, show_soldout_tab twice) in the page\'s order, and the one that gates the 渠道品 area is among them', () => {
    assert.equal(ALLOWLIST_NAMES.length, 78);
    assert.equal(new Set(ALLOWLIST_NAMES).size, 77);
    assert.equal(ALLOWLIST_NAMES.filter((n) => n === 'show_soldout_tab').length, 2);
    assert.ok(ALLOWLIST_NAMES.includes('enable_sale_channel_shop'));
    assert.equal(ALLOWLIST_NAMES[0], 'gray_by_shop_conflict_appeal');
    assert.equal(ALLOWLIST_NAMES.at(-1), 'enable_traction_v2_conflict_appeal');
});

test('the sales-channel cards: card 2 is 达人带货 (channel_type 4, not exclusive), card 3 is 专属达人带货 (channel_type 4, exclusive); card 1 is not offered', () => {
    assert.deepEqual({ ...SALE_CHANNELS.kol }, { card: 2, channelType: 4, exclusive: false, label: '达人带货' });
    assert.deepEqual({ ...SALE_CHANNELS['kol-exclusive'] }, { card: 3, channelType: 4, exclusive: true, label: '专属达人带货' });
    assert.deepEqual(Object.keys(SALE_CHANNELS), ['kol', 'kol-exclusive']);
    assert.ok(Object.isFrozen(SALE_CHANNELS));
});

test('ids: a digit string or a safe positive integer is an id; a number above 2^53, zero, a leading zero, text, a list are not', () => {
    assert.equal(idText('3000000000000000101'), '3000000000000000101');
    assert.equal(idText(7200000000000001), '7200000000000001');
    for (const bad of [0, '0', '007', 'abc', '', null, undefined, 9007199254740993, 1.5, -3, [1], {}, true, '1e3', ' 1']) assert.equal(idText(bad), null, String(bad));
});

test('yuan to fen is exact decimal arithmetic on the text: 0.01, 9999999.99, 19.99 (a float gives 1998.9999999999998), 12.3 and 12 are right', () => {
    assert.equal(yuanToFen('0.01'), 1);
    assert.equal(yuanToFen('9999999.99'), 999999999);
    assert.equal(yuanToFen('19.99'), 1999);
    assert.equal(19.99 * 100 === 1999, false, 'the float product is not 1999: the reason this is not done with floats');
    assert.equal(yuanToFen('12.3'), 1230);
    assert.equal(yuanToFen('12'), 1200);
    assert.equal(yuanToFen('0.5'), 50);
    assert.equal(yuanToFen('1.10'), 110);
    assert.equal(yuanToFen(12.34), 1234, 'a JSON number goes through its own shortest text');
    assert.equal(yuanToFen(0.07), 7);
});

test('yuan to fen refuses what the page\'s input refuses: three decimals, zero, above 9999999.99, a sign, an exponent, spaces, a leading zero, a lone dot, text, a non-finite number', () => {
    for (const bad of ['1.234', '0', '0.00', '0.001', '10000000', '10000000.00', '-1', '+1', '1e3', '1E3', ' 1', '1 ', '012', '.5', '5.', '', 'abc', '1,5', '１２', NaN, Infinity, 1e21, null, undefined, [], {}, true]) {
        usage(() => yuanToFen(bad, '--price'));
    }
    assert.throws(() => yuanToFen('1.234', '--price'), /--price must be an amount in yuan from 0.01 to 9999999.99 with at most two decimals/);
});

test('fen as yuan text: two decimals, whole yuan, cents under ten', () => {
    assert.equal(fenText(1999), '19.99');
    assert.equal(fenText(1), '0.01');
    assert.equal(fenText(1200), '12.00');
    assert.equal(fenText(999999999), '9999999.99');
});

test('a stock to add is a whole number of items, 0 or more: text or number; a sign, a fraction, an exponent, a number that is not exact and 11 digits are refused', () => {
    assert.equal(stockNumber('0'), 0);
    assert.equal(stockNumber('5'), 5);
    assert.equal(stockNumber(7), 7);
    assert.equal(stockNumber('9999999999'), 9999999999);
    for (const bad of ['-1', '1.5', '1e3', '', ' 1', '01', 1.5, -1, 2 ** 53, '99999999999', NaN, null, undefined, [], true]) usage(() => stockNumber(bad, '--stock'));
});

test('Beijing time: a real date and time is read (UTC+8), a day that does not exist, another shape and a year below 100 are refused', () => {
    assert.deepEqual(parseBeijingTime('2026-11-01 10:00:00', '--start'), { text: '2026-11-01 10:00:00', sec: Date.UTC(2026, 10, 1, 2, 0, 0) / 1000 });
    assert.equal(parseBeijingTime('2024-02-29 00:00:00', '--start').sec, Date.UTC(2024, 1, 28, 16, 0, 0) / 1000, 'a leap day');
    for (const bad of ['2026-02-30 10:00:00', '2026-13-01 10:00:00', '2026-11-01 24:00:00', '2026-11-01 10:60:00', '2026-11-01T10:00:00', '2026-11-01 10:00', '2026-1-1 10:00:00', '0050-01-01 00:00:00', ' 2026-11-01 10:00:00', '', 20261101, null, undefined]) {
        usage(() => parseBeijingTime(bad, '--start'));
    }
});

test('the period\'s rules are the page\'s: the start is not before now (no earlier day, on today no earlier time), the end is after the start', () => {
    const now = Date.UTC(2026, 9, 20, 2, 0, 0) / 1000; // 2026-10-20 10:00:00 Beijing
    const at = (text) => parseBeijingTime(text, 'x');
    checkPeriod(at('2026-10-20 10:00:00'), at('2026-10-20 10:00:01'), now); // the start is now: allowed
    checkPeriod(at('2026-10-21 00:00:00'), at('2026-10-22 00:00:00'), now);
    usage(() => checkPeriod(at('2026-10-20 09:59:59'), at('2026-10-21 00:00:00'), now));
    usage(() => checkPeriod(at('2026-10-19 23:59:59'), at('2026-10-21 00:00:00'), now));
    usage(() => checkPeriod(at('2026-10-21 00:00:00'), at('2026-10-21 00:00:00'), now));
    usage(() => checkPeriod(at('2026-10-22 00:00:00'), at('2026-10-21 00:00:00'), now));
    assert.throws(() => checkPeriod(at('2026-10-21 00:00:00'), at('2026-10-21 00:00:00'), now), /开始时间不能大于等于结束时间/);
});

test('the title counter: a Han character counts two, anything else its length; nothing counts zero', () => {
    assert.equal(titleLength('abc'), 3);
    assert.equal(titleLength('测试'), 4);
    assert.equal(titleLength('abc红色'), 7);
    assert.equal(titleLength(''), 0);
    assert.equal(titleLength(undefined), 0);
    assert.equal(titleLength('A测B试C'), 7);
});

test('a channel id the page can send: Number(id) is exact; one above 9007199254740991 is not', () => {
    assert.equal(channelIdNumber('7200000000000001'), 7200000000000001);
    assert.equal(channelIdNumber('9007199254740991'), 9007199254740991);
    assert.equal(channelIdNumber('9007199254740992'), null);
    assert.equal(channelIdNumber('9007199254740993'), null);
    assert.equal(channelIdNumber('12345678901234567890'), null);
    assert.equal(channelIdNumber('0'), null);
});

test('the spec detail goes out as the page sends it: each value\'s image is its text or null, the other keys and their order are kept, a missing list is empty', () => {
    const out = collapseSpecDetail([{ id: 1, spec_values: [{ id: 11, img_url: 'https://x/a.png', name: 'a' }, { id: 12, name: 'b' }, { id: 13, img_url: '' }, { id: 14, img_url: null }] }, { id: 2 }]);
    assert.equal(JSON.stringify(out), '[{"id":1,"spec_values":[{"id":11,"img_url":"https://x/a.png","name":"a"},{"id":12,"name":"b","img_url":null},{"id":13,"img_url":null},{"id":14,"img_url":null}]},{"id":2,"spec_values":[]}]');
    assert.deepEqual(collapseSpecDetail(undefined), []);
    assert.deepEqual(collapseSpecDetail([]), []);
});

test('the links: the channel link is product_url_for_copy, else product_url; the main-product link is the same URL without channel_id and channel_type; text that is not a URL has no main link', () => {
    const copy = 'https://shop.example.com/item?id=3000000000000000101&channel_id=7200000000000001&channel_type=4&origin_type=1';
    assert.deepEqual(linksOf({ productUrl: 'https://other.example.com/p', productUrlForCopy: copy }), { link: copy, mainLink: 'https://shop.example.com/item?id=3000000000000000101&origin_type=1' });
    assert.equal(linksOf({ productUrl: copy, productUrlForCopy: null }).link, copy);
    assert.equal(linksOf({ productUrl: null, productUrlForCopy: null }).link, null);
    assert.equal(linksOf({ productUrl: null, productUrlForCopy: null }).mainLink, null);
    assert.deepEqual(linksOf({ productUrl: 'not a url', productUrlForCopy: null }), { link: 'not a url', mainLink: null });
    assert.equal(linksOf({ productUrl: 'https://s.example.com/p?channel_id=1&channel_type=4', productUrlForCopy: null }).mainLink, 'https://s.example.com/p', 'a URL whose only parameters are the two leaves none (the page\'s URLSearchParams.toString())');
});

test('the shelf text of a channel product: the page\'s two shelf states, anything else a note with the number and the page\'s label', () => {
    assert.equal(shelfText(2), 'on-sale');
    assert.equal(shelfText(0), 'offline');
    assert.equal(shelfText(4), '(status 4 审核中)');
    assert.equal(shelfText(5), '(status 5 审核不通过)');
    assert.equal(shelfText(9), '(status 9)');
});

test('repeatedKey: the first key an object names twice, anywhere; none in valid JSON that does not', () => {
    assert.equal(repeatedKey('{"a":1,"b":2}'), null);
    assert.equal(repeatedKey('{"a":1,"a":2}'), 'a');
    assert.equal(repeatedKey('{"a":{"c":1,"c":2}}'), 'c');
    assert.equal(repeatedKey('{"a":[{"x":1},{"x":2}]}'), null, 'one key in two objects is not a repeat');
    assert.equal(repeatedKey('{"skus":[{"id":"1","stock":1,"stock":2}]}'), 'stock');
    assert.equal(repeatedKey('[1,"a",null,true,{"k":"\\"quoted\\"","k":1}]'), 'k');
    assert.equal(repeatedKey('{"a\\"b":1,"a\\"b":2}'), 'a"b');
    assert.equal(repeatedKey('{}'), null);
    assert.equal(repeatedKey('[]'), null);
});

test('an agreement file: a regular JSON object with known keys and no repeated key; anything else is a usage error that does not echo the file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cg-agreement-'));
    const write = (text, name = 'a.json') => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
    assert.deepEqual(readAgreementObject(write('{"productId":"1","note":"x"}'), ['productId', 'note']), { productId: '1', note: 'x' });
    usage(() => readAgreementObject(write('{"productId":"1","productId":"2"}'), ['productId']));
    usage(() => readAgreementObject(write('{"productId":"1","typo":"2"}'), ['productId']));
    usage(() => readAgreementObject(write('[1]'), ['productId']));
    usage(() => readAgreementObject(write('not json'), ['productId']));
    usage(() => readAgreementObject(path.join(dir, 'missing.json'), ['productId']));
    usage(() => readAgreementObject(dir, ['productId']));
    usage(() => readAgreementObject(write(`{"x":"${'a'.repeat(1_100_000)}"}`, 'big.json'), ['x']));
    assert.throws(() => readAgreementObject(write('{"secret-value-12345":1}'), ['productId']), (err) => !/12345/.test(err.message.replace('secret-value-12345', '')) && /unknown key/.test(err.message));
    usage(() => readAgreementObject(write('{"a":1,"a":2}'), ['a'], '--spec'));
    assert.throws(() => readAgreementObject(path.join(dir, 'missing.json'), ['a'], '--spec'), /--spec/);
});

// ---- the bodies

const sku = (id, over = {}) => ({ skuId: id, id, status: false, name: '红色/M', code: `CODE-${id.slice(-3)}`, mainPriceFen: 1999, remainAssignable: 40, channelPriceFen: null, channelStockNum: null, ...over });

test('the create body: the page\'s key order, every follow-main switch true, the three negated spec flags false, no key for what is undefined, the common fields last', () => {
    const cfg = config();
    const body = createBody({ config: cfg, sale: 'kol', entries: [{ sku: cfg.skus[0], priceFen: null, increment: 0 }], priceFollowMain: true, shareMainStock: true, period: null });
    assert.deepEqual(Object.keys(body), [
        'pass_through_extra', 'main_product_id', 'channel_type', 'name', 'name_prefix', 'platform_prefix', 'price_follow_main', 'share_main_stock', 'is_kol_exclusive', 'sku_code_follow_main',
        'channel_buy_limit', 'sku_channel', 'start_time', 'end_time', 'main_img', 'detail_brief_img', 'incremental_stock_mode', 'img_follow_main', 'spec_img_not_follow_main',
        'spec_remark_not_follow_main', 'spec_seq_not_follow_main', 'spec_detail', 'detail_brief_follow_main', 'freight_follow_main', 'freight_id', 'gift_activity',
        'sell_num_comment_not_follow_main', 'schedule_return_stock', 'appid', '_bid',
    ]);
    assert.deepEqual(body.pass_through_extra, { main_product_id: MAIN, from_page: 'goods_list_create_channel' });
    assert.deepEqual(Object.keys(body.sku_channel[0]), ['sku_id', 'stock_num', 'code', 'incremental_stock_num'], 'no price key: the page\'s wg() gives nothing for 0 or absent');
    for (const key of ['price_follow_main', 'share_main_stock', 'sku_code_follow_main', 'incremental_stock_mode', 'img_follow_main', 'detail_brief_follow_main', 'freight_follow_main']) assert.equal(body[key], true, key);
    for (const key of ['is_kol_exclusive', 'spec_img_not_follow_main', 'spec_remark_not_follow_main', 'spec_seq_not_follow_main', 'sell_num_comment_not_follow_main', 'schedule_return_stock']) assert.equal(body[key], false, key);
    assert.deepEqual([body.channel_buy_limit, body.gift_activity, body.name_prefix, body.start_time, body.end_time], [{}, {}, '', '', '']);
    assert.deepEqual([body.appid, body._bid], [1, 'ffa_goods']);
    assert.equal(body.channel_type, 4);
});

test('the create body for a set price, an increment, a period and the exclusive card: the fen are numbers, the increment is a number, the period is text, is_kol_exclusive is true', () => {
    const cfg = config();
    const body = createBody({
        config: cfg, sale: 'kol-exclusive', priceFollowMain: false, shareMainStock: false, period: { start: '2026-11-01 10:00:00', end: '2026-11-02 10:00:00' },
        entries: [{ sku: cfg.skus[0], priceFen: 1234, increment: 5 }, { sku: cfg.skus[1], priceFen: 1234, increment: 0 }],
    });
    assert.deepEqual(body.sku_channel, [
        { sku_id: SKU_A, price: 1234, stock_num: 0, code: 'CODE-201', incremental_stock_num: 5 },
        { sku_id: SKU_B, price: 1234, stock_num: 0, code: 'CODE-202', incremental_stock_num: 0 },
    ]);
    assert.deepEqual([body.price_follow_main, body.share_main_stock, body.is_kol_exclusive, body.start_time, body.end_time], [false, false, true, '2026-11-01 10:00:00', '2026-11-02 10:00:00']);
});

test('following the main price keeps the config\'s own channel price (÷100 then ×100 is exact); a set price replaces it', () => {
    const cfg = config();
    const withPrice = { ...cfg.skus[0], channelPriceFen: 1999 };
    const follow = createBody({ config: cfg, sale: 'kol', entries: [{ sku: withPrice, priceFen: null, increment: 0 }], priceFollowMain: true, shareMainStock: true, period: null });
    assert.equal(follow.sku_channel[0].price, 1999);
    const set = createBody({ config: cfg, sale: 'kol', entries: [{ sku: withPrice, priceFen: 500, increment: 0 }], priceFollowMain: false, shareMainStock: true, period: null });
    assert.equal(set.sku_channel[0].price, 500);
});

test('the SKU entry takes the config\'s current channel stock and the main SKU\'s code as the page does, and an empty code is ""', () => {
    const cfg = config();
    const entry = createBody({ config: cfg, sale: 'kol', entries: [{ sku: { ...cfg.skus[0], channelStockNum: 7, code: '' }, priceFen: null, increment: 2 }], priceFollowMain: true, shareMainStock: false, period: null }).sku_channel[0];
    assert.deepEqual(entry, { sku_id: SKU_A, stock_num: 7, code: '', incremental_stock_num: 2 });
});

test('a main product on the 包邮 template answers freight_id "0" (the first real answer, 2026-10-20): it is read and sent as it is, and counts as a template', () => {
    for (const zero of ['0', 0]) {
        const data = configData();
        data.main_product_info.product.freight_id = zero;
        const cfg = parseConfig(ok(data), MAIN);
        assert.equal(cfg.freightId, zero);
        assert.equal(createBody({ config: cfg, sale: 'kol', entries: [{ sku: cfg.skus[0], priceFen: null, increment: 0 }], priceFollowMain: true, shareMainStock: true, period: null }).freight_id, zero);
    }
    const bad = configData();
    bad.main_product_info.product.freight_id = '00';
    mismatch(() => parseConfig(ok(bad), MAIN), /product\.freight_id is a string, not an id/);
});

test('the freight id is sent only when the config has one (the page\'s undefined is dropped); null is sent as null', () => {
    const cfgWith = config();
    const cfgNo = config();
    delete cfgNo.freightId;
    const entries = (c) => [{ sku: c.skus[0], priceFen: null, increment: 0 }];
    assert.equal(Object.hasOwn(createBody({ config: cfgNo, sale: 'kol', entries: entries(cfgNo), priceFollowMain: true, shareMainStock: true, period: null }), 'freight_id'), false);
    assert.equal(createBody({ config: cfgWith, sale: 'kol', entries: entries(cfgWith), priceFollowMain: true, shareMainStock: true, period: null }).freight_id, 8800000001);
    assert.equal(createBody({ config: { ...cfgWith, freightId: null }, sale: 'kol', entries: entries(cfgWith), priceFollowMain: true, shareMainStock: true, period: null }).freight_id, null);
});

test('the price check body: the chosen SKUs with the loaded and the target price in fen (a key is left out for 0 or absent), spec value names split on "/", channel_id 0, category_id or 0', () => {
    const cfg = config();
    const body = verifyBody({ config: cfg, sale: 'kol', priceFollowMain: false, entries: [{ sku: { ...cfg.skus[0], channelPriceFen: 1500 }, priceFen: 1234, increment: 0 }, { sku: { ...cfg.skus[1], name: '' }, priceFen: 1234, increment: 0 }] });
    assert.deepEqual(Object.keys(body), ['product_id', 'channel_type', 'channel_id', 'category_id', 'sku_channel_price_verify_items', 'price_follow_main', 'appid', '_bid']);
    assert.deepEqual(body.sku_channel_price_verify_items, [
        { sku_id: SKU_A, origin_price: 1500, target_price: 1234, spec_value_names: ['红色', 'M'] },
        { sku_id: SKU_B, target_price: 1234, spec_value_names: [''] },
    ]);
    assert.deepEqual([body.product_id, body.channel_type, body.channel_id, body.category_id, body.price_follow_main], [MAIN, 4, 0, 20000, false]);
    const follow = verifyBody({ config: { ...cfg, categoryId: 0 }, sale: 'kol-exclusive', priceFollowMain: true, entries: [{ sku: { ...cfg.skus[0], channelPriceFen: 1500 }, priceFen: null, increment: 0 }] });
    assert.deepEqual(follow.sku_channel_price_verify_items, [{ sku_id: SKU_A, origin_price: 1500, target_price: 1500, spec_value_names: ['红色', 'M'] }]);
    assert.equal(follow.category_id, 0);
    assert.equal(follow.channel_type, 4);
});

test('the bind body of block T: the page\'s key order, channelID as TEXT, isSpecial and is_new from the exclusive flag, the two lists empty under isSelfAll', () => {
    const custom = bindBody({ productId: MAIN, channelId: '7200000000000001', authorIds: [UIDS[0], UIDS[1]], exclusive: false, isSelfAll: false, added: [UIDS[1]], removed: [] });
    assert.deepEqual(Object.keys(custom), ['productID', 'channelID', 'channelType', 'authorIDs', 'isSpecial', 'isSelfAll', 'addAuthorIDs', 'delAuthorIDs', 'is_new', 'appid', '_bid']);
    assert.deepEqual([custom.channelID, custom.channelType, custom.isSpecial, custom.isSelfAll, custom.is_new], ['7200000000000001', 4, false, false, true]);
    const exclusive = bindBody({ productId: MAIN, channelId: 7200000000000001, authorIds: [UIDS[0]], exclusive: true, isSelfAll: false, added: [UIDS[0]], removed: [] });
    assert.deepEqual([exclusive.channelID, exclusive.isSpecial, exclusive.is_new], ['7200000000000001', true, false]);
    const all = bindBody({ productId: MAIN, channelId: '7200000000000001', authorIds: [UIDS[0]], exclusive: false, isSelfAll: true, added: [UIDS[1]], removed: [UIDS[2]] });
    assert.deepEqual([all.addAuthorIDs, all.delAuthorIDs, all.authorIDs, all.isSelfAll], [[], [], [UIDS[0]], true]);
});

test('the bind body of block w (the product has an exclusive plan in 联盟): the whole selection, no add / del lists, isSpecial is the channel\'s flag as it is, is_new false', () => {
    const w = bindBodySpecial({ productId: MAIN, channelId: '7200000000000001', authorIds: [UIDS[0]], exclusive: false });
    assert.deepEqual(Object.keys(w), ['productID', 'channelID', 'channelType', 'authorIDs', 'isSpecial', 'isSelfAll', 'is_new', 'appid', '_bid']);
    assert.deepEqual([w.isSpecial, w.isSelfAll, w.is_new, w.channelID], [false, false, false, '7200000000000001']);
    assert.equal(bindBodySpecial({ productId: MAIN, channelId: '1', authorIds: [], exclusive: true }).isSpecial, true);
});

test('the status and delete bodies: the page\'s order, Number() of the channel id, status 0 for 下架 and 2 for 上架', () => {
    assert.equal(JSON.stringify(statusBody({ productId: MAIN, channelNumber: 7200000000000001, channelType: 4, to: 'offline' })), `{"main_product_id":"${MAIN}","channel_id":7200000000000001,"channel_type":4,"status":0,"appid":1,"_bid":"ffa_goods"}`);
    assert.equal(statusBody({ productId: MAIN, channelNumber: 1, channelType: 4, to: 'online' }).status, 2);
    assert.equal(JSON.stringify(removeBody({ productId: MAIN, channelNumber: 7200000000000001, channelType: 4 })), `{"main_product_id":"${MAIN}","channel_id":7200000000000001,"channel_type":4,"appid":1,"_bid":"ffa_goods"}`);
});

// ---- the readers: what they accept and what they refuse

test('the flags: a list of { list_name, is_allow } rows; a missing list, a row without a name, a text flag are SCHEMA_MISMATCH', () => {
    const flags = parseAllowlist(ok([{ list_name: 'enable_sale_channel_shop', is_allow: true }, { list_name: 'x', is_allow: false }]));
    assert.equal(flags.get('enable_sale_channel_shop'), true);
    assert.equal(flags.get('x'), false);
    assert.equal(parseAllowlist(ok([])).size, 0);
    const numeric = parseAllowlist(ok([{ list_name: 'a', is_allow: 1 }, { list_name: 'b', is_allow: 0 }]));
    assert.deepEqual([numeric.get('a'), numeric.get('b')], [true, false], 'a 1 and a 0 are read as true and false');
    mismatch(() => parseAllowlist(ok([{ list_name: 'a', is_allow: 2 }])), /is_allow is a number \(2\)/);
    mismatch(() => parseAllowlist(ok({})), /not a list/);
    mismatch(() => parseAllowlist({ code: 0 }), /"data" is missing/);
    mismatch(() => parseAllowlist(ok([{ is_allow: true }])), /list_name/);
    mismatch(() => parseAllowlist(ok([{ list_name: 'x', is_allow: 'true' }])), /is_allow/);
    mismatch(() => parseAllowlist(ok([null])), /not an object/);
});

const mainRow = (over = {}) => ({ product_id: MAIN, status: 0, check_status: 3, channel_product_num: 2, operations: [{ key: 'sale_channel', status: 'enable', reason: '' }], ...over });

test('the drawer\'s row of one product: the row, its sale_channel operation and the number of channel products; an empty list with total 0 is "not in the list"', () => {
    const row = parseMainRow(ok([mainRow()], { total: 1 }), MAIN);
    assert.deepEqual([row.productId, row.status, row.checkStatus, row.channelProductNum, row.saleChannel], [MAIN, 0, 3, 2, { status: 'enable', reason: '' }]);
    assert.equal(parseMainRow(ok([], { total: 0 }), MAIN), null);
    assert.equal(parseMainRow(ok([mainRow({ operations: [{ key: 'edit', status: 'enable' }] })], { total: 1 }), MAIN).saleChannel, null, 'no sale_channel operation');
    assert.equal(parseMainRow(ok([mainRow({ operations: [{ key: 'sale_channel', status: 'disable', reason: '类目不支持' }] })], { total: 1 }), MAIN).saleChannel.reason, '类目不支持');
    assert.equal(parseMainRow(ok([mainRow({ product_id: Number(1234567890123) }), mainRow()], { total: 2 }), MAIN).productId, MAIN, 'other rows are ignored');
});

test('the drawer\'s row refuses what shows its filter was not honoured or the answer changed: another product, a repeat, a total that disagrees, no operations list, a retyped status', () => {
    mismatch(() => parseMainRow(ok([mainRow({ product_id: '3000000000000000999' })], { total: 1 }), MAIN), /not the one asked for/);
    mismatch(() => parseMainRow(ok([mainRow(), mainRow()], { total: 2 }), MAIN), /more than once/);
    mismatch(() => parseMainRow(ok([mainRow()], { total: 0 }), MAIN), /total of only 0/);
    mismatch(() => parseMainRow(ok([], { total: 3 }), MAIN), /empty but .* total of 3/);
    mismatch(() => parseMainRow(ok([{ product_id: MAIN, status: 0 }], { total: 1 }), MAIN), /"operations" is missing/);
    mismatch(() => parseMainRow(ok([mainRow({ operations: [{ status: 'enable' }] })], { total: 1 }), MAIN), /no key text/);
    mismatch(() => parseMainRow(ok([mainRow({ status: '0' })], { total: 1 }), MAIN), /"status" is a string/);
    mismatch(() => parseMainRow(ok([mainRow({ channel_product_num: -1 })], { total: 1 }), MAIN), /channel_product_num/);
    mismatch(() => parseMainRow(ok({}), MAIN), /not a list/);
});

test('the config: the product, its images, its SKUs with their ids, codes, prices and assignable stock, the title rule, the platform prefix; what the page guards may be absent', () => {
    const cfg = config();
    assert.equal(cfg.productId, MAIN);
    assert.equal(cfg.name, '测试主品标题');
    assert.equal(cfg.platformPrefix, '');
    assert.deepEqual(cfg.imgUrlList, ['https://img.example.com/1.png', 'https://img.example.com/2.png']);
    assert.deepEqual(cfg.skus.map((s) => [s.id, s.status, s.remainAssignable, s.mainPriceFen, s.code]), [[SKU_A, false, 40, 1999, 'CODE-201'], [SKU_B, false, 8, 2999, 'CODE-202'], ['3100000000000000203', true, 40, 1999, 'CODE-203']]);
    assert.deepEqual([cfg.titleMax, cfg.titleMin, cfg.canCreateKol, cfg.freightId, cfg.perProductLimit], [60, 0, true, 8800000001, '300']);
    // absent: no title_rule (the page's 60 and 0), no prefix, no freight id, no spec detail, a SKU without sku_main / sku_channel / code
    const bare = configData();
    delete bare.title_rule;
    delete bare.platform_prefix;
    delete bare.main_product_info.product.freight_id;
    delete bare.main_product_info.product.spec_detail;
    bare.main_product_info.sku = [{ sku_id: SKU_A, name: '红色/M' }];
    const parsed = parseConfig(ok(bare), MAIN);
    assert.deepEqual([parsed.titleMax, parsed.titleMin, parsed.platformPrefix, parsed.freightId, parsed.specDetail], [60, 0, '', undefined, []]);
    assert.deepEqual(parsed.skus.map((s) => [s.remainAssignable, s.mainPriceFen, s.code, s.channelPriceFen, s.channelStockNum]), [[null, null, '', null, null]]);
    assert.equal(config({ platform_prefix: 5 }).platformPrefix, '', 'a prefix that is not text is no prefix, as the page reads it');
    assert.equal(config({ platform_prefix: '二手' }).platformPrefix, '二手');
    const named = configData();
    delete named.main_product_info.product.name_subject;
    assert.equal(parseConfig(ok(named), MAIN).name, '测试主品标题', 'the title is name_subject || name');
});

test('the SKUs the run does not choose are read the way the page reads them: their odd parts decide nothing, the chosen ones stay strict, a text of digits is the number the page makes of it, a remaining stock below 0 is a value', () => {
    const edited = (edit) => { const d = configData(); edit(d.main_product_info.sku); return ok(d); };
    const unchosen = (raw) => !raw.status; // the page's preselection: SKU C (status 1) is not chosen
    const json = edited((skus) => { delete skus[2].name; skus[2].code = 5; skus[2].sku_main.remain_assignable_stock = 'x'; skus[2].sku_main.price = [1]; skus[2].sku_channel.price = 'abc'; skus[2].sku_channel.stock_num = -1; });
    mismatch(() => parseConfig(json, MAIN), /name is missing/); // every SKU is chosen unless the caller says which are
    const lenient = parseConfig(json, MAIN, '渠道品配置', { chosen: unchosen });
    const c = lenient.skus[2];
    assert.deepEqual([c.name, c.code, c.remainAssignable, c.mainPriceFen, c.channelPriceFen, c.channelStockNum, c.status], ['', '', null, null, null, null, true]);
    assert.deepEqual([lenient.skus[0].name, lenient.skus[0].remainAssignable, lenient.skus[0].mainPriceFen], ['红色/M', 40, 1999], 'the chosen ones are read as before');
    const objects = parseConfig(edited((skus) => { skus[2].sku_main = 'none'; skus[2].sku_channel = [1]; }), MAIN, '渠道品配置', { chosen: unchosen }).skus[2];
    assert.deepEqual([objects.remainAssignable, objects.mainPriceFen, objects.channelPriceFen], [null, null, null]);
    // the chosen ones stay strict, whatever the others are
    for (const [edit, re] of [[(s) => { delete s[0].name; }, /name is missing/], [(s) => { s[0].code = 5; }, /code is a number/], [(s) => { s[0].sku_main.price = 19.99; }, /sku_main\.price is a number \(19\.99\)/], [(s) => { s[0].sku_channel.price = 'abc'; }, /sku_channel\.price is a string/], [(s) => { s[0].sku_channel.stock_num = -1; }, /stock_num/], [(s) => { s[0].sku_main = 'none'; }, /sku_main is a string, not an object/]]) {
        mismatch(() => parseConfig(edited(edit), MAIN, '渠道品配置', { chosen: unchosen }), re);
    }
    // the id and the status are strict for every SKU: the id names it and the status decides whether the page preselects it
    mismatch(() => parseConfig(edited((s) => { s[2].sku_id = 'abc'; }), MAIN, '渠道品配置', { chosen: unchosen }), /sku_id/);
    mismatch(() => parseConfig(edited((s) => { s[2].status = 'x'; }), MAIN, '渠道品配置', { chosen: () => false }), /status/);
    // the page's conversion: a text of digits is the number it names (a decimal division); a remaining stock below 0 is a value
    const converted = parseConfig(edited((s) => { s[0].sku_main.price = '1999'; s[0].sku_channel.price = '1234'; s[0].sku_channel.stock_num = '5'; s[0].sku_main.remain_assignable_stock = '-4'; s[1].sku_main.remain_assignable_stock = -3; }), MAIN);
    assert.deepEqual([converted.skus[0].mainPriceFen, converted.skus[0].channelPriceFen, converted.skus[0].channelStockNum, converted.skus[0].remainAssignable, converted.skus[1].remainAssignable], [1999, 1234, 5, -4, -3]);
    mismatch(() => parseConfig(edited((s) => { s[0].sku_main.price = '-5'; }), MAIN), /sku_main\.price/);
});

test('the config refuses a missing or retyped part the page needs: no product, a product that is not the one asked for, a SKU without an id or a name, can_create_kol_channel that is not true / false, text where a list is', () => {
    const broken = (edit) => { const d = configData(); edit(d); return ok(d); };
    mismatch(() => parseConfig({ code: 0 }, MAIN), /"data" is missing/);
    mismatch(() => parseConfig(ok({}), MAIN), /main_product_info/);
    mismatch(() => parseConfig(broken((d) => { delete d.main_product_info.product; }), MAIN), /"product"/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.product.product_id = '3000000000000000999'; }), MAIN), /not the one asked for/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.product.product_id = 9007199254740993; }), MAIN), /not an id/);
    mismatch(() => parseConfig(broken((d) => { delete d.main_product_info.sku; }), MAIN), /main_product_info.sku is missing/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.sku[0].sku_id = 'abc'; }), MAIN), /sku_id/);
    mismatch(() => parseConfig(broken((d) => { delete d.main_product_info.sku[0].name; }), MAIN), /name is missing/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.sku[1].sku_id = d.main_product_info.sku[0].sku_id; }), MAIN), /twice/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.sku[0].sku_main.remain_assignable_stock = '4x'; }), MAIN), /remain_assignable_stock/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.sku[0].sku_main.remain_assignable_stock = 1.5; }), MAIN), /remain_assignable_stock/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.sku[0].sku_channel.price = 19.99; }), MAIN), /price/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.sku[0].sku_channel.stock_num = -1; }), MAIN), /stock_num/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.sku[0].status = 'x'; }), MAIN), /status/);
    mismatch(() => parseConfig(broken((d) => { delete d.can_create_kol_channel; }), MAIN), /can_create_kol_channel/);
    mismatch(() => parseConfig(broken((d) => { d.can_create_kol_channel = 'true'; }), MAIN), /can_create_kol_channel/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.product.img_url_list = 'x'; }), MAIN), /img_url_list/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.product.detail_brief_img_list = [{ url: 'x' }]; }), MAIN), /detail_brief_img_list\[0\]/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.product.freight_id = 'x'; }), MAIN), /freight_id/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.product.spec_detail[0].spec_values[0].img_url = ['x']; }), MAIN), /img_url/);
    mismatch(() => parseConfig(broken((d) => { d.main_product_info.product.name = 5; }), MAIN), /product.name/);
    mismatch(() => parseConfig(broken((d) => { d.title_rule = 'x'; }), MAIN), /title_rule/);
    mismatch(() => parseConfig(broken((d) => { d.title_rule.max_length = '60'; }), MAIN), /max_length/);
});

test('the config\'s own switches the page reads: spec_img_not_follow_main (the spec images follow the main product unless it says they do not), show_freight_template and title_rule.name_prefix_required; absent is false, a retyped one is SCHEMA_MISMATCH', () => {
    const configJson = (over = {}) => ok(configData(MAIN, over));
    const plain = parseConfig(configJson(), MAIN);
    assert.deepEqual([plain.specImgNotFollowMain, plain.showFreightTemplate, plain.namePrefixRequired], [false, false, false]);
    const on = parseConfig(configJson({ spec_img_not_follow_main: true, show_freight_template: true, title_rule: { max_length: 60, min_length: 0, name_prefix_required: true } }), MAIN);
    assert.deepEqual([on.specImgNotFollowMain, on.showFreightTemplate, on.namePrefixRequired], [true, true, true]);
    const nulls = parseConfig(configJson({ spec_img_not_follow_main: null, show_freight_template: null }), MAIN);
    assert.deepEqual([nulls.specImgNotFollowMain, nulls.showFreightTemplate], [false, false]);
    mismatch(() => parseConfig(configJson({ spec_img_not_follow_main: 'yes' }), MAIN), /spec_img_not_follow_main/);
    mismatch(() => parseConfig(configJson({ show_freight_template: 1 }), MAIN), /show_freight_template/);
    mismatch(() => parseConfig(configJson({ title_rule: { name_prefix_required: 'y' } }), MAIN), /name_prefix_required/);
});

test('the price check\'s answer: the verdict word and the platform\'s reasons; block stops, warn asks, anything else passes — as the page reads `data || {}`, an answer without data or without a verdict is a pass; a retyped one is SCHEMA_MISMATCH', () => {
    const check = parseVerify(ok({ verify_result: 'warn', exist_price_lower_than_main: true, hit_price_verify_rule_items: [{ tip_text: '价格偏低', price_verify_detail_items: [{ verify_detail_desc: '低于主品20%' }, { verify_detail_desc: '' }, {}] }, { price_verify_detail_items: 'x' }, null] }));
    assert.deepEqual(check, { verdict: 'warn', texts: ['价格偏低', '低于主品20%'], existPriceLowerThanMain: true });
    assert.deepEqual(parseVerify(ok({ verify_result: 'pass' })), { verdict: 'pass', texts: [], existPriceLowerThanMain: null });
    assert.deepEqual([verdictKind('block'), verdictKind('warn'), verdictKind('pass'), verdictKind(''), verdictKind('anything')], ['block', 'warn', 'pass', 'pass', 'pass']);
    // the page: `c = n.data || {}`, then only "block" and "warn" act
    assert.deepEqual(parseVerify(ok({})), { verdict: '', texts: [], existPriceLowerThanMain: null });
    assert.deepEqual(parseVerify({ code: 0 }), { verdict: '', texts: [], existPriceLowerThanMain: null });
    assert.deepEqual(parseVerify({ code: 0, data: null }), { verdict: '', texts: [], existPriceLowerThanMain: null });
    assert.deepEqual(parseVerify(ok({ verify_result: null, hit_price_verify_rule_items: [] })), { verdict: '', texts: [], existPriceLowerThanMain: null });
    mismatch(() => parseVerify(ok({ verify_result: 1 })), /verify_result/);
    mismatch(() => parseVerify({ code: 0, data: 'x' }), /"data" is a string, not an object/);
    mismatch(() => parseVerify({ code: 0, data: [] }), /"data" is a list, not an object/);
});

const channelRow = (over = {}) => ({ main_product_id: MAIN, channel_id: '7200000000000001', channel_type: 4, is_kol_exclusive: false, status: 2, start_time: '', end_time: '', operations: [{ key: 'offline', status: 'enable', reason: '' }], ...over });

test('a row of the 渠道商品管理 list: the parts the command decides on are required; the others are typed when present and null when absent; an empty period is 长期有效', () => {
    const r = parseChannelRow(channelRow({ check_status: 2, share_main_stock: true, price_follow_main: false, stock: 3, remain_stock: 2, min_price: 19.99, max_price: '29.99', product_url: 'https://x/1', product_url_for_copy: 'https://x/2', reason: '审核中' }), 'w');
    assert.deepEqual([r.mainProductId, r.channelId, r.channelType, r.kolExclusive, r.status, r.checkStatus, r.longTerm, r.shareMainStock, r.priceFollowMain, r.stock, r.remainStock, r.minPrice, r.maxPrice, r.link, r.reason],
        [MAIN, '7200000000000001', 4, false, 2, 2, true, true, false, 3, 2, 19.99, '29.99', 'https://x/2', '审核中']);
    assert.deepEqual(r.operations, [{ key: 'offline', status: 'enable', reason: '' }]);
    const bare = parseChannelRow({ main_product_id: MAIN, channel_id: 7200000000000001, channel_type: 3, status: 0 }, 'w');
    assert.deepEqual([bare.channelId, bare.kolExclusive, bare.checkStatus, bare.startTime, bare.endTime, bare.longTerm, bare.shareMainStock, bare.stock, bare.operations, bare.link], ['7200000000000001', null, null, null, null, true, null, null, null, null], 'a flag the platform leaves out of a row is null, never a guess');
    const fixed = parseChannelRow(channelRow({ start_time: '2026-11-01 10:00:00', end_time: '2026-11-02 10:00:00' }), 'w');
    assert.deepEqual([fixed.startTime, fixed.endTime, fixed.longTerm], ['2026-11-01 10:00:00', '2026-11-02 10:00:00', false]);
    assert.equal(parseChannelRow(channelRow({ start_time: null, end_time: undefined }), 'w').longTerm, true);
    // a period with only one of its ends is no 长期有效
    const half = parseChannelRow(channelRow({ start_time: '2026-11-01 10:00:00', end_time: '' }), 'w');
    assert.deepEqual([half.startTime, half.endTime, half.longTerm], ['2026-11-01 10:00:00', null, false]);
    const other = parseChannelRow(channelRow({ start_time: '', end_time: '2026-11-02 10:00:00' }), 'w');
    assert.deepEqual([other.startTime, other.endTime, other.longTerm], [null, '2026-11-02 10:00:00', false]);
});

test('a row of the list refuses what the page would not have: a missing id, channel type, flag or status, a number above 2^53 as an id, retyped parts, operations that are not a list', () => {
    mismatch(() => parseChannelRow({}, 'w'), /no main_product_id, channel_id, channel_type, status/);
    mismatch(() => parseChannelRow(channelRow({ status: undefined }), 'w'), /no status/);
    mismatch(() => parseChannelRow(channelRow({ is_kol_exclusive: undefined }), 'w', { need: ['main_product_id', 'channel_id', 'channel_type', 'is_kol_exclusive', 'status'] }), /no is_kol_exclusive/);
    mismatch(() => parseChannelRow(channelRow({ channel_id: 9007199254740993 }), 'w'), /channel_id is a number \(9007199254740992\), not an id|not an id/);
    mismatch(() => parseChannelRow(channelRow({ status: '2' }), 'w'), /"status" is a string/);
    mismatch(() => parseChannelRow(channelRow({ channel_type: 'x' }), 'w'), /channel_type/);
    mismatch(() => parseChannelRow(channelRow({ check_status: 'x' }), 'w'), /check_status/);
    mismatch(() => parseChannelRow(channelRow({ is_kol_exclusive: 'false' }), 'w', { need: ['main_product_id', 'channel_id', 'status'] }), /is_kol_exclusive/);
    mismatch(() => parseChannelRow(channelRow({ share_main_stock: 1 }), 'w'), /share_main_stock/);
    mismatch(() => parseChannelRow(channelRow({ stock: -1 }), 'w'), /"stock"/);
    mismatch(() => parseChannelRow(channelRow({ min_price: {} }), 'w'), /min_price/);
    mismatch(() => parseChannelRow(channelRow({ start_time: 5 }), 'w'), /start_time/);
    mismatch(() => parseChannelRow(channelRow({ operations: {} }), 'w'), /"operations" is an object|not a list/);
    mismatch(() => parseChannelRow(channelRow({ operations: [{ key: 'x', status: 5 }] }), 'w'), /status is a number/);
    mismatch(() => parseChannelRow(channelRow({ operations: undefined }), 'w', { need: ['main_product_id', 'channel_id', 'status', 'operations'] }), /no operations/);
    mismatch(() => parseChannelRow(null, 'w'), /not an object/);
});

test('the lookup of one channel product: the row, null for a complete empty answer, SCHEMA_MISMATCH for rows that are not the one (the filter was not honoured), a repeat, or a total that disagrees', () => {
    const ids = { productId: MAIN, channelId: '7200000000000001' };
    assert.equal(lookupChannelRow(ok([channelRow()], { total: 1 }), ids, 'w').channelId, '7200000000000001');
    assert.equal(lookupChannelRow(ok([], { total: 0 }), ids, 'w'), null);
    mismatch(() => lookupChannelRow(ok([channelRow({ channel_id: '7200000000000002' })], { total: 1 }), ids, 'w'), /not the channel product asked for/);
    mismatch(() => lookupChannelRow(ok([channelRow({ main_product_id: MAIN.replace(/1$/, '2') })], { total: 1 }), ids, 'w'), /not the channel product asked for/);
    mismatch(() => lookupChannelRow(ok([channelRow(), channelRow()], { total: 2 }), ids, 'w'), /more than once/);
    mismatch(() => lookupChannelRow(ok([], { total: 2 }), ids, 'w'), /empty but .* total of 2/);
    mismatch(() => lookupChannelRow(ok([channelRow()], { total: 0 }), ids, 'w'), /total of only 0/);
});

test('the detail answer: the SKU rows with their channel price (fen) and stock, the flags and the times; no sku_channel list is SCHEMA_MISMATCH; a SKU twice is too', () => {
    const p = parsePreview(ok({ price_follow_main: false, share_main_stock: false, start_time: '', end_time: '2026-11-02 10:00:00', sku_channel: [{ sku_id: SKU_A, sku_channel: { price: 1234, stock_num: 5 } }, { sku_id: SKU_B }] }));
    assert.deepEqual([...p.skus], [[SKU_A, { priceFen: 1234, stockNum: 5, selected: true }], [SKU_B, { priceFen: null, stockNum: null, selected: true }]]);
    // a row with a status is listed, not selected (the edit loader's select_sku_list is the rows whose status is falsy)
    const flagged = parsePreview(ok({ sku_channel: [{ sku_id: SKU_A, status: 0 }, { sku_id: SKU_B, status: 1 }, { sku_id: '3100000000000000203', status: true }, { sku_id: '3100000000000000204', status: null }] }));
    assert.deepEqual([...flagged.skus].map(([id, v]) => [id.slice(-3), v.selected]), [['201', true], ['202', false], ['203', false], ['204', true]]);
    mismatch(() => parsePreview(ok({ sku_channel: [{ sku_id: SKU_A, status: 'on' }] })), /status/);
    assert.deepEqual([p.priceFollowMain, p.shareMainStock, p.startTime, p.endTime], [false, false, null, '2026-11-02 10:00:00']);
    mismatch(() => parsePreview(ok({})), /"sku_channel" is missing/);
    mismatch(() => parsePreview(ok({ sku_channel: [{ sku_id: SKU_A }, { sku_id: SKU_A }] })), /twice/);
    mismatch(() => parsePreview(ok({ sku_channel: [{ sku_id: SKU_A, sku_channel: { price: '1234' } }] })), /price/);
    mismatch(() => parsePreview(ok({ sku_channel: [{ sku_id: 'x' }] })), /sku_id/);
    mismatch(() => parsePreview(ok({ sku_channel: [], price_follow_main: 'no' })), /price_follow_main/);
});

test('the binding reads: detail (isSpecial absent is false, as the page reads it), the bound list (absent or empty is none), the UID check (every UID asked for must be failed or legal), the special candidates', () => {
    assert.deepEqual(parseAuthorsDetail(ok({ isSpecial: true, scope: 2, channels: 1, isCreated: true })), { isSpecial: true, isCreated: true, scope: 2, channels: 1 });
    assert.deepEqual(parseAuthorsDetail(ok({})), { isSpecial: false, isCreated: null, scope: null, channels: null });
    mismatch(() => parseAuthorsDetail(ok({ isSpecial: 'yes' })), /isSpecial/);
    mismatch(() => parseAuthorsDetail(ok({ scope: 'a' })), /scope/);
    mismatch(() => parseAuthorsDetail(ok({ channels: -1 })), /channels/);
    assert.deepEqual(parseBoundAuthors(ok({})), []);
    assert.deepEqual(parseBoundAuthors(ok({ authors: null })), []);
    assert.deepEqual(parseBoundAuthors(ok({ authors: [{ authorID: UIDS[0] }, { authorID: Number(2100000000001) }] })).map((a) => a.id), [UIDS[0], '2100000000001']);
    mismatch(() => parseBoundAuthors(ok({ authors: [{ nickname: 'x' }] })), /authorID/);
    mismatch(() => parseBoundAuthors(ok({ authors: [{ authorID: UIDS[0] }, { authorID: UIDS[0] }] })), /twice/);
    mismatch(() => parseBoundAuthors(ok({ authors: {} })), /not a list/);
    // the bind request carries the whole list after the change: a list shorter than the answer's own total is not complete (the total of data, or of the answer)
    const two = [{ authorID: UIDS[0] }, { authorID: UIDS[1] }];
    mismatch(() => parseBoundAuthors(ok({ authors: two, total: 3 })), /lists 2 talent\(s\) but reports data\.total 3: the list is not complete/);
    mismatch(() => parseBoundAuthors(ok({ authors: two }, { total: 5 })), /lists 2 talent\(s\) but reports total 5: the list is not complete/);
    mismatch(() => parseBoundAuthors(ok({ total: 1 })), /lists 0 talent\(s\) but reports data\.total 1/);
    assert.deepEqual(parseBoundAuthors(ok({ authors: two, total: 2 })).map((a) => a.id), [UIDS[0], UIDS[1]]);
    assert.equal(parseBoundAuthors(ok({ authors: two, total: 1 })).length, 2, 'a total below the rows is not a short list');
    mismatch(() => parseBoundAuthors(ok({ authors: two, total: '9' }, { total: null })), /lists 2 talent\(s\) but reports data\.total 9: the list is not complete/);
    assert.equal(parseBoundAuthors(ok({ authors: two, total: 'many' }, { total: null })).length, 2, 'a total that is not a count (not a text of digits either) says nothing');
    assert.deepEqual(parseBoundAuthors(ok({ total: 0 })), []);
    const got = parseByIds(ok({ failed: { [UIDS[1]]: '没有佣金策略', [UIDS[2]]: '' }, legal: { [UIDS[0]]: { authorID: UIDS[0] }, [UIDS[2]]: { authorID: UIDS[2] } } }), [UIDS[0], UIDS[1], UIDS[2]]);
    assert.deepEqual([...got.reasons], [[UIDS[1], '没有佣金策略']]);
    assert.deepEqual([...got.accepted.keys()], [UIDS[0], UIDS[2]], 'a falsy reason is no failure, as the page reads it');
    mismatch(() => parseByIds(ok({ failed: {}, legal: { [UIDS[0]]: { authorID: UIDS[0] } } }), [UIDS[0], UIDS[1]]), /does not say anything about UID/);
    mismatch(() => parseByIds(ok({ failed: { [UIDS[0]]: 'x' }, legal: { [UIDS[0]]: { authorID: UIDS[0] } } }), [UIDS[0]]), /both failed and legal/);
    mismatch(() => parseByIds(ok({ failed: {}, legal: { [UIDS[0]]: { authorID: UIDS[1] } } }), [UIDS[0]]), /names another talent/);
    mismatch(() => parseByIds(ok({ failed: [], legal: {} }), []), /"failed" is a list/);
    assert.deepEqual(parseSpecialAuthors(ok({ authors: [{ authorID: UIDS[0] }] })).map((a) => a.id), [UIDS[0]]);
    assert.deepEqual(parseSpecialAuthors(ok({})), []);
});

test('the page\'s operation list is read as the page reads it: an enabled entry allows, a disabled or hidden one refuses with the platform\'s reason, a list without the key refuses', () => {
    const row = (operations) => ({ operations });
    assert.equal(operationProblem(row([{ key: 'offline', status: 'enable', reason: '' }]), 'offline'), null);
    assert.match(operationProblem(row([{ key: 'delete', status: 'disable', reason: '请下架后删除' }]), 'delete'), /marks "delete" as disable.*请下架后删除/);
    assert.match(operationProblem(row([{ key: 'online', status: 'hidden', reason: '' }]), 'online'), /marks "online" as hidden/);
    assert.match(operationProblem(row([{ key: 'edit', status: 'enable', reason: '' }]), 'offline'), /does not offer "offline"/);
    assert.match(operationProblem(row([]), 'offline'), /lists: nothing/);
    assert.match(operationProblem(row(null), 'offline'), /no list of operations/);
    assert.match(operationProblem(row([{ key: 'offline', status: null, reason: '' }]), 'offline'), /not enabled/);
});

test('a patient read asks again after each wait while it has not settled, and stops at the last wait; the pause is the one it is given', async () => {
    const waits = [];
    let n = 0;
    const out = await readPatiently(async () => { n += 1; return n; }, (r) => r >= 3, { waits: [10, 20, 30], pause: async (ms) => { waits.push(ms); } });
    assert.deepEqual([out.result, out.reads, waits], [3, 3, [10, 20]]);
    waits.length = 0;
    n = 0;
    const never = await readPatiently(async () => { n += 1; return n; }, () => false, { waits: [10, 20, 30], pause: async (ms) => { waits.push(ms); } });
    assert.deepEqual([never.result, never.reads, waits], [4, 4, [10, 20, 30]]);
    const first = await readPatiently(async () => 'x', () => true, { waits: [10], pause: async () => assert.fail('no wait when settled') });
    assert.deepEqual(first, { result: 'x', reads: 1 });
});
