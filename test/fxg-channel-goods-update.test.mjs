import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as update from '../src/commands/fxg/channel-goods-update.mjs';
import { ZERO_STOCK_WARNING, parseEditDetail } from '../src/commands/fxg/channel-goods-common.mjs';
import {
    CHANNEL_IDS, MAIN, SKU_A, SKU_B, addChannel, channelPlatform, freshState, opsOf, pathsOf, runCli,
} from './fxg-channel-goods-platform.mjs';

// fxg channel-goods-update (the 渠道商品管理 list's quick edits: 编辑库存, 清空库存, 编辑价格, 编辑标题) through the real dispatch, a real PageTransport over a fake DevTools connection and the stateful
// fake platform of the other channel-goods tests. Every id and text here is made up.

const COMMANDS = { fxg: { 'channel-goods-update': update } };
const CH = CHANNEL_IDS[0];
const ROW = 'GET /product/tproduct/list_channel_product';
const CONFIG = 'GET /product/tproduct/get_channel_config';
const DETAIL = 'GET /product/tproduct/preview_channel_product';
const VERIFY = 'POST /product/tproduct/verify_channel_sku_price';
const PARTIAL = 'POST /product/tproduct/partial_update_channel_product';
const READS = [ROW, CONFIG, DETAIL];
const BASE = ['--product-id', MAIN, '--channel-id', CH];

const go = async (argv, state) => {
    const p = channelPlatform(state);
    const sleeps = [];
    const r = await runCli(['fxg', 'channel-goods-update', ...argv], p, COMMANDS, { sleeps });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state, sleeps };
};
const item = (r) => r.json().items[0];
const partials = (state) => state.writes.filter((w) => w.path === 'partial');
/** An existing 专属达人带货 channel product on sale: SKU A at 19.99 with 100 in stock, SKU B at 19.99 with 30; the main product can still give A 40 and B 5. */
const stateWith = (opts = {}, over = {}) => {
    const state = freshState({ remain: { [SKU_A]: 40, [SKU_B]: 5 }, ...over });
    const ch = addChannel(state, { exclusive: true, skus: [[SKU_A, 1999, 100], [SKU_B, 1999, 30]], ...opts });
    return { state, ch };
};

test('--stock-to: a preview reads the row, the config and the detail as the modal loads it, writes nothing; a stock the page\'s field rules refuse is a blocker and, as on the page, no price check is made for it', async () => {
    const { state } = stateWith();
    const { r, p } = await go([...BASE, '--stock-to', '50'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(p), READS);
    assert.deepEqual(partials(state), []);
    const res = r.json();
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(item(r).outcome, 'PREVIEW');
    assert.equal(item(r).currentValue, `${SKU_A} stock 100; ${SKU_B} stock 30`);
    assert.equal(item(r).desiredValue, `${SKU_A} stock 50; ${SKU_B} stock 50`);
    // B goes up by 20 but the main product can only give it 5: the page refuses that
    assert.equal(item(r).blocked, true);
    assert.match(res.channelGoods.blockers.join(' | '), new RegExp(`SKU ${SKU_B}: 增 20 is above what the main product can still assign to it \\(5\\)`));
    // the detail as the modal loads it: the latest version, no preview_online
    const detail = p.requests.find((x) => x.url.includes('preview_channel_product'));
    assert.match(detail.url, new RegExp(`main_product_id=${MAIN}&channel_id=${CH}&channel_type=4&copy_op=false&appid=1&_bid=ffa_goods$`));
    assert.doesNotMatch(detail.url, /preview_online/);
});

test('--stock-to on one SKU: the others are sent with 0, the body\'s keys are in the page\'s order, and the page\'s stock warning is shown for a channel product on sale for a 达人', async () => {
    const { state } = stateWith();
    const { r, p } = await go([...BASE, '--sku-id', SKU_A, '--stock-to', '50'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(p), [...READS, VERIFY], 'the page\'s price check before a save of the stock modal');
    // a stock change keeps every price: the check asks with the price each SKU has, as origin and as target (never the stock numbers)
    const verify = JSON.parse(p.requests.find((x) => x.url.includes('verify_channel_sku_price')).body);
    assert.deepEqual(verify.sku_channel_price_verify_items.map((x) => [x.sku_id, x.origin_price, x.target_price, x.spec_value_names]), [[SKU_A, 1999, 1999, ['红色', 'M']], [SKU_B, 1999, 1999, ['红色', 'M']]]);
    assert.deepEqual([verify.channel_id, verify.price_follow_main], [CH, false]);
    const res = r.json();
    assert.deepEqual(res.channelGoods.blockers, []);
    assert.deepEqual(res.channelGoods.requestBody, {
        product_id: MAIN, channel_id: CH, channel_type: 4, share_main_stock: false,
        sku_channel: [{ sku_id: SKU_A, incremental_stock_num: -50 }, { sku_id: SKU_B, incremental_stock_num: 0 }],
        incremental_stock_mode: true, appid: 1, _bid: 'ffa_goods',
    });
    assert.deepEqual(Object.keys(res.channelGoods.requestBody), ['product_id', 'channel_id', 'channel_type', 'share_main_stock', 'sku_channel', 'incremental_stock_mode', 'appid', '_bid']);
    assert.equal(item(r).currentValue, `${SKU_A} stock 100`);
    assert.equal(item(r).desiredValue, `${SKU_A} stock 50`);
    assert.ok(res.channelGoods.warnings.some((w) => w.startsWith(update.STOCK_IN_USE_WARNING)), res.channelGoods.warnings.join(' | '));
    assert.deepEqual(res.channelGoods.skus.map((s) => [s.skuId, s.chosen, s.before, s.change, s.after]), [[SKU_A, true, 100, -50, 50], [SKU_B, false, 30, 0, 30]]);
    assert.deepEqual(res.channelGoods.wayBack, [`dy fxg channel-goods-update --product-id ${MAIN} --channel-id ${CH} --sku-id ${SKU_A} --stock-to 100 --execute`]);
    assert.match(res.channelGoods.review, /修改库存不需要审核/);
});

test('--stock-add and --stock-reduce: the increments the page sends; an increase within what can be assigned passes, a reduction below 0 is refused with the page\'s words', async () => {
    const add = await go([...BASE, '--stock-add', '5'], stateWith().state);
    assert.deepEqual(add.r.json().channelGoods.blockers, []);
    assert.deepEqual(add.r.json().channelGoods.requestBody.sku_channel, [{ sku_id: SKU_A, incremental_stock_num: 5 }, { sku_id: SKU_B, incremental_stock_num: 5 }]);
    const reduce = await go([...BASE, '--stock-reduce', '30'], stateWith().state);
    assert.deepEqual(reduce.r.json().channelGoods.blockers, []);
    assert.deepEqual(reduce.r.json().channelGoods.requestBody.sku_channel, [{ sku_id: SKU_A, incremental_stock_num: -30 }, { sku_id: SKU_B, incremental_stock_num: -30 }]);
    const below = await go([...BASE, '--stock-reduce', '31'], stateWith().state);
    assert.equal(item(below.r).blocked, true);
    assert.match(below.r.json().channelGoods.blockers.join(' | '), new RegExp(`SKU ${SKU_B}: 减 31 would leave -1, its channel stock is 30 \\(the page's rule: 「渠道可售库存需要大于等于0」\\)`));
});

test('a run of --stock-to: one write, the detail read back shows the stock asked for (VERIFIED_SUCCESS); a sale right after the write is ACCEPTED_UNVERIFIED; a platform that keeps the old stock too', async () => {
    const { state, ch } = stateWith();
    const { r, p } = await go([...BASE, '--sku-id', SKU_A, '--stock-to', '50', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(partials(state).length, 1);
    assert.equal(ch.skus[0].stock, 50);
    assert.equal(ch.skus[1].stock, 30, 'the SKU not chosen is untouched');
    // the run reads everything again right before the send (the conflict check), then sends once, then reads the detail back
    assert.deepEqual(pathsOf(p).filter((x) => x === PARTIAL), [PARTIAL]);
    const sold = stateWith({}, { partialMode: 'sold-one' });
    const s = await go([...BASE, '--sku-id', SKU_A, '--stock-to', '50', '--execute'], sold.state);
    assert.equal(item(s.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(partials(sold.state).length, 1, 'the write is never repeated');
    const kept = stateWith({}, { partialMode: 'ignore' });
    const k = await go([...BASE, '--sku-id', SKU_A, '--stock-to', '50', '--execute'], kept.state);
    assert.equal(item(k.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(partials(kept.state).length, 1);
});

test('a refusal is FAILED in the platform\'s words and is not retried; a stock that is already so is NO_CHANGE_NEEDED and nothing is sent', async () => {
    const refused = stateWith({}, { partialMode: 'refuse' });
    const { r } = await go([...BASE, '--sku-id', SKU_A, '--stock-to', '50', '--execute'], refused.state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /渠道品库存修改失败/);
    assert.equal(partials(refused.state).length, 1);
    const same = stateWith();
    const n = await go([...BASE, '--sku-id', SKU_A, '--stock-to', '100', '--execute'], same.state);
    assert.equal(n.r.code, 0, n.r.err);
    assert.equal(item(n.r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(partials(same.state).length, 0);
});

test('a stock that moved between the preview\'s read and the send (a sale) is STATE_CONFLICT: nothing is sent', async () => {
    const { state } = stateWith();
    state.onPreview = (reads, ch) => { if (reads === 2) ch.skus[0].stock = 99; }; // a sale before the conflict re-read
    const { r } = await go([...BASE, '--sku-id', SKU_A, '--stock-to', '50', '--execute'], state);
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.equal(partials(state).length, 0);
});

test('--clear-stock: the page\'s 清空库存 body (every SKU to 0, incremental_stock_mode false), no price check, the way back names the stock before; not on a channel product that shares the main product\'s stock', async () => {
    const { state, ch } = stateWith();
    const { r, p } = await go([...BASE, '--clear-stock', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.ok(!pathsOf(p).includes(VERIFY), 'no price check');
    assert.deepEqual(partials(state)[0].body, {
        product_id: MAIN, channel_id: CH, channel_type: 4, share_main_stock: false, incremental_stock_mode: false,
        sku_channel: [{ sku_id: SKU_A, stock_num: 0 }, { sku_id: SKU_B, stock_num: 0 }], appid: 1, _bid: 'ffa_goods',
    });
    assert.deepEqual(ch.skus.map((s) => s.stock), [0, 0]);
    assert.deepEqual(r.json().channelGoods.wayBack.sort(), [
        `dy fxg channel-goods-update --product-id ${MAIN} --channel-id ${CH} --sku-id ${SKU_A} --stock-to 100 --execute`,
        `dy fxg channel-goods-update --product-id ${MAIN} --channel-id ${CH} --sku-id ${SKU_B} --stock-to 30 --execute`,
    ].sort());
    const shared = stateWith();
    shared.ch.shareStock = true;
    const s = await go([...BASE, '--clear-stock'], shared.state);
    assert.equal(item(s.r).blocked, true);
    assert.match(s.r.json().channelGoods.blockers[0], /shares the main product's stock/);
    const toZero = await go([...BASE, '--sku-id', SKU_A, '--stock-to', '0'], stateWith().state);
    assert.ok(!toZero.r.json().channelGoods.warnings.includes(ZERO_STOCK_WARNING), 'B keeps 30');
});

test('--price: the chosen SKUs get the price in fen, the others keep theirs, price_follow_main false; the price check is made with the target prices; block stops it, warn too unless --accept-price-warning', async () => {
    const { state, ch } = stateWith();
    const { r, p } = await go([...BASE, '--sku-id', SKU_A, '--price', '17.99', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(partials(state)[0].body, {
        product_id: MAIN, channel_id: CH, channel_type: 4, price_follow_main: false, sku_channel: [{ sku_id: SKU_A, price: 1799 }, { sku_id: SKU_B, price: 1999 }], appid: 1, _bid: 'ffa_goods',
    });
    assert.deepEqual(ch.skus.map((s) => s.price), [1799, 1999]);
    const verify = JSON.parse(p.requests.find((x) => x.url.includes('verify_channel_sku_price')).body);
    assert.equal(verify.channel_id, CH, 'the edit\'s price check carries the channel id');
    assert.deepEqual(verify.sku_channel_price_verify_items.map((x) => [x.sku_id, x.origin_price, x.target_price]), [[SKU_A, 1999, 1799], [SKU_B, 1999, 1999]]);
    assert.equal(item(r).desiredValue, `${SKU_A} price 17.99`);
    for (const [verdict, accept, blocked] of [['block', false, true], ['block', true, true], ['warn', false, true], ['warn', true, false]]) {
        const w = stateWith({}, { verify: { verdict, texts: ['价格低于近期最低价'] } });
        const out = await go([...BASE, '--price', '17.99', ...(accept ? ['--accept-price-warning'] : [])], w.state);
        assert.equal(item(out.r).blocked === true, blocked, `${verdict} ${accept}`);
    }
});

test('--title-prefix: the title modal\'s body (the name as it is, the prefix asked for), no price check, the page\'s review note; a prefix above the limit is refused; the same prefix is NO_CHANGE_NEEDED', async () => {
    const { state, ch } = stateWith();
    ch.namePrefix = '【旧的专属】';
    const { r, p } = await go([...BASE, '--title-prefix', '【测试专属】', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.ok(!pathsOf(p).includes(VERIFY));
    assert.deepEqual(partials(state)[0].body, {
        product_id: MAIN, channel_id: CH, channel_type: 4, name: '测试渠道品', name_prefix: '【测试专属】', platform_prefix: '', appid: 1, _bid: 'ffa_goods',
    });
    assert.equal(ch.namePrefix, '【测试专属】');
    assert.deepEqual(r.json().channelGoods.titlePrefix, { before: '【旧的专属】', after: '【测试专属】', counted: 10, max: 12 });
    assert.match(r.json().channelGoods.review, /编辑后将进行审核/);
    assert.deepEqual(r.json().channelGoods.wayBack, [`dy fxg channel-goods-update --product-id ${MAIN} --channel-id ${CH} --title-prefix "【旧的专属】" --execute`]);
    const long = await go([...BASE, '--title-prefix', '【测试达人专属】'], stateWith().state);
    assert.equal(item(long.r).blocked, true);
    assert.match(long.r.json().channelGoods.blockers[0], /14 characters long .*limit of 12/);
    const same = stateWith();
    same.ch.namePrefix = '【测试专属】';
    const n = await go([...BASE, '--title-prefix', '【测试专属】', '--execute'], same.state);
    assert.equal(item(n.r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(partials(same.state).length, 0);
});

test('the row\'s own `edit` must be enabled, the channel product must be there, and a --sku-id must be one it holds', async () => {
    const off = stateWith({}, { opsOverride: (c) => opsOf(c.status).map((o) => (o.key === 'edit' ? { ...o, status: 'disable', reason: '渠道品审核中，暂不支持编辑' } : o)) });
    const { r } = await go([...BASE, '--stock-to', '1'], off.state);
    assert.equal(item(r).blocked, true);
    assert.match(r.json().channelGoods.blockers[0], /marks "edit" as disable .*渠道品审核中，暂不支持编辑/);
    const missing = await go(['--product-id', MAIN, '--channel-id', CHANNEL_IDS[3], '--stock-to', '1'], stateWith().state);
    assert.equal(item(missing.r).unlocated, true);
    const other = await go([...BASE, '--sku-id', '3100000000000000299', '--stock-to', '1'], stateWith().state);
    assert.match(other.r.json().channelGoods.blockers.join(' | '), /SKU 3100000000000000299 is not one this channel product holds/);
});

test('usage errors before anything is read: no change or two changes, --sku-id with --clear-stock or --title-prefix, a negative or zero increment, a bad price, a prefix with spaces, a channel id JSON cannot carry', async () => {
    const cases = [
        [[...BASE], /say what to change: one of --stock-to/],
        [[...BASE, '--stock-to', '5', '--price', '1'], /one change per run/],
        [[...BASE, '--clear-stock', '--sku-id', SKU_A], /--sku-id does not go with --clear-stock/],
        [[...BASE, '--title-prefix', '【测试】', '--sku-id', SKU_A], /--sku-id does not go with --title-prefix/],
        [[...BASE, '--stock-to', '-5'], /takes a whole number of items, 0 or more/],
        [[...BASE, '--stock-add', '0'], /--stock-add 0 changes nothing/],
        [[...BASE, '--price', '0'], /price/],
        [[...BASE, '--title-prefix', ' 【测试】'], /a space at an end or a control character/],
        [['--product-id', MAIN, '--channel-id', '9007199254740993', '--stock-to', '1'], /not a number JSON carries exactly/],
        [['--channel-id', CH, '--stock-to', '1'], /--product-id is required/],
    ];
    for (const [argv, re] of cases) {
        const { r, p } = await go(argv, stateWith().state);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, re, argv.join(' '));
        assert.equal(p.requests.length, 0, 'nothing was read');
    }
});

test('the edit detail reader: the parts the modals read, the raw ids kept for the body, a negative remaining stock as a value; a retyped part is SCHEMA_MISMATCH', () => {
    const json = { code: 0, data: {
        channel_id: 3391959362440485, channel_type: 4, channel_config: 3, status: 2, check_status: 3, share_main_stock: false, price_follow_main: false, is_kol_exclusive: true,
        main_product_id: '3848062413446447344', name: '测试标题', name_prefix: '【测试专属】', platform_prefix: null, start_time: '', end_time: '',
        sku_channel: [{ sku_id: 3385041791800613, status: 0, name: 'M黑色', sku_channel: { price: 26100, stock_num: 100 }, sku_main: { price: 29000, remain_assignable_stock: -2 } }],
    } };
    const d = parseEditDetail(json);
    assert.deepEqual([d.channelId, d.channelIdRaw, d.channelTypeRaw, d.channelConfig, d.status, d.namePrefix, d.platformPrefix, d.startTime], ['3391959362440485', 3391959362440485, 4, 3, 2, '【测试专属】', '', null]);
    assert.deepEqual(d.skus, [{ id: '3385041791800613', idRaw: 3385041791800613, selected: true, name: 'M黑色', priceFen: 26100, stockNum: 100, mainPriceFen: 29000, remainAssignable: -2 }]);
    assert.throws(() => parseEditDetail({ code: 0, data: { ...json.data, channel_type: '4' } }), /channel_type/);
    assert.throws(() => parseEditDetail({ code: 0, data: { ...json.data, sku_channel: [{ ...json.data.sku_channel[0], sku_channel: { stock_num: 'many' } }] } }), /stock_num/);
});

test('the help says what each change does, that the bodies are the page\'s and that the command has never written to the platform', () => {
    for (const re of [/--stock-to <n>/, /--clear-stock/, /--price <yuan>/, /--title-prefix <t>/, /never written to the platform/, /partial_update_channel_product/]) assert.match(update.help, re);
});
