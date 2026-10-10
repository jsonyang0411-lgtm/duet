import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as lossCard from '../src/commands/compass/product-flow-loss-card.mjs';
import * as loss from '../src/commands/compass/product-flow-loss.mjs';
import { COLUMNS } from '../src/commands/compass/product-flow-loss.mjs';
import { damaged, fakeTransport as baseFakeTransport, flatAnswer, flatHolders, headerOf, listMatrix, readMatrix, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, NOW, RANGE, assertConfigRequest, pathsOf, pickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';

// 罗盘 商品流量分析 › 流量流失 (product-flow-loss, product-flow-loss-card). Every id, name and number is made up; the shapes are the ones the 2026-09-28 captures of
// flow_loss_product_list (5 of 50 rows) and flow_loss_card showed. The clock is the harness's (2026-09-29 10:00 Beijing): the 近7天 window is 2026-09-22 … 2026-09-28.

// Both commands read their page's date picker first (picker-window.mjs): the stand-in answers the configuration (compass-picker-fixtures.mjs; the last day with data is yesterday of the harness's clock unless a
// test says otherwise), `fake.sent` keeps the command's own requests and `fake.order` lists every request.
const fakeTransport = (handler, picker = true) => baseFakeTransport(handler, { picker });
const FLOW_PICKER = { biz: 'product_flow_analysis', path: '/shop/commodity/traffic-analysis' };
const WINDOW = { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21' };
const id19 = (base, i) => String(BigInt(base) + BigInt(i));
const textC = (s) => ({ cell_type: 1, value: { unit: 1, value_str: s } });
const metricCell = (n, ratio) => ({ cell_type: 2, index_values: { value: { unit: 5, value: n }, ...(ratio === undefined ? {} : { out_period_ratio: { unit: 4, value: ratio } }) } });
const twin = (n, ratio) => ({ flow_out_ucnt_index_value: metricCell(n, ratio), flow_out_ucnt_index_values: metricCell(n, ratio) });

function row(i) {
    const k = i + 1;
    return {
        cell_info: {
            flow_out_ucnt: twin(800 - i * 37),
            product_info: {
                product_detail_h5_url: textC(''), product_id: textC(id19('6000000000000000001', i)), product_image: textC('https://example.invalid/p.png'), product_name: textC(`测试去向商品${k}`),
                product_price: textC(`¥${120 + k}`), product_qr_code: textC(''),
            },
            same_category_product_info: { info_list: { cell_type: 4 } },
            shop_info: { official_author_aweme_id: textC(`8200000${k}`), shop_id: textC(`6100000${k}`), shop_logo: textC('https://example.invalid/l.png'), shop_name: textC(`测试店铺${k}`) },
        },
    };
}
const answer = (rows, total = rows.length, page = 1, size = 5) => flatAnswer(rows, COLUMNS, { total, page, pageSize: size });
const edit = (fn) => (a) => fn(a.data[0]);

listMatrix({
    picker: FLOW_PICKER, pickerLabel: '罗盘商品流失去向',
    command: 'product-flow-loss', mod: loss, path: '/compass_api/shop/product/product_flow_analysis/flow_loss_product_list', pageSize: 5, window: 'last7', row, answer, ...flatHolders,
    expectedQuery: (page, size) => ({ sort_field: 'flow_out_ucnt', is_asc: 'false', page_no: String(page), page_size: String(size), category_id_selected: '', ...WINDOW, activity_id: '', is_activity: 'false' }),
    expectRows: (rows) => {
        assert.equal(rows.length, 2);
        assert.deepEqual(rows[0], {
            product: { productId: '6000000000000000001', name: '测试去向商品1', priceText: '¥121' },
            shop: { shopId: '61000001', name: '测试店铺1' },
            lostUsers: { value: 800, unit: 'count', unitCode: 5, changeRatio: null },
        });
        assert.deepEqual(rows[1].product, { productId: '6000000000000000002', name: '测试去向商品2', priceText: '¥122' });
        assert.equal(rows[1].lostUsers.value, 763);
    },
    breakers: {
        'a row without its product_info group': edit((r) => { delete r.cell_info.product_info; }),
        'a row without the destination product id': edit((r) => { delete r.cell_info.product_info.product_id; }),
        'an empty destination product id': edit((r) => { r.cell_info.product_info.product_id = textC(''); }),
        'a destination product id as a number cell': edit((r) => { r.cell_info.product_info.product_id = { cell_type: 1, value: { unit: 5, value: 1 } }; }),
        'a product name missing': edit((r) => { delete r.cell_info.product_info.product_name; }),
        'a product name a number': edit((r) => { r.cell_info.product_info.product_name = { cell_type: 1, value: { unit: 5, value: 1 } }; }),
        'a product price missing': edit((r) => { delete r.cell_info.product_info.product_price; }),
        'a product price as a number cell': edit((r) => { r.cell_info.product_info.product_price = { cell_type: 1, value: { unit: 5, value: 121 } }; }),
        'a product image missing': edit((r) => { delete r.cell_info.product_info.product_image; }),
        'a product qr code missing': edit((r) => { delete r.cell_info.product_info.product_qr_code; }),
        'a row without its shop_info group': edit((r) => { delete r.cell_info.shop_info; }),
        'a shop id missing': edit((r) => { delete r.cell_info.shop_info.shop_id; }),
        'a shop id not digits': edit((r) => { r.cell_info.shop_info.shop_id = textC('abc'); }),
        'a shop name missing': edit((r) => { delete r.cell_info.shop_info.shop_name; }),
        'a shop logo missing': edit((r) => { delete r.cell_info.shop_info.shop_logo; }),
        'the official account id missing': edit((r) => { delete r.cell_info.shop_info.official_author_aweme_id; }),
        'the flow_out_ucnt cell missing': edit((r) => { delete r.cell_info.flow_out_ucnt; }),
        'one of the two encodings missing': edit((r) => { delete r.cell_info.flow_out_ucnt.flow_out_ucnt_index_value; }),
        'the two encodings differing': edit((r) => { r.cell_info.flow_out_ucnt.flow_out_ucnt_index_value = metricCell(1); }),
        'the metric cell of cell_type 1': edit((r) => { r.cell_info.flow_out_ucnt.flow_out_ucnt_index_value.cell_type = 1; r.cell_info.flow_out_ucnt.flow_out_ucnt_index_values.cell_type = 1; }),
        'the count with no number (unit none)': edit((r) => { r.cell_info.flow_out_ucnt = twin(0); r.cell_info.flow_out_ucnt.flow_out_ucnt_index_value.index_values.value = { unit: 6, value: 0 }; r.cell_info.flow_out_ucnt.flow_out_ucnt_index_values.index_values.value = { unit: 6, value: 0 }; }),
        'the count in another unit': edit((r) => { r.cell_info.flow_out_ucnt.flow_out_ucnt_index_value.index_values.value.unit = 3; r.cell_info.flow_out_ucnt.flow_out_ucnt_index_values.index_values.value.unit = 3; }),
        'a negative count': edit((r) => { r.cell_info.flow_out_ucnt = twin(-1); }),
        'a count with a fraction': edit((r) => { r.cell_info.flow_out_ucnt = twin(4.5); }),
        'the same-category column missing': edit((r) => { delete r.cell_info.same_category_product_info; }),
        'meta missing': (a) => { delete a.meta; },
        'meta naming the columns in another order': (a) => { a.meta.reverse(); },
        'meta naming another column': (a) => { a.meta[3].index_name = 'other'; },
        'meta missing a column': (a) => { a.meta.pop(); },
    },
    extraUsage: [['--sort', 'flow_out_ucnt'], ['--category', '1'], ['--category-id', '1'], ['--is-asc', 'true']],
});

test('product-flow-loss: the request carries both app headers, as the captured one did; a real count of 0 stays 0; a change ratio the platform sends is passed on', async () => {
    const fake = fakeTransport(() => answer([{ ...row(0), cell_info: { ...row(0).cell_info, flow_out_ucnt: twin(0, 0.25) } }], 40));
    const r = await run(['compass', 'product-flow-loss'], fake, { compass: { 'product-flow-loss': loss } });
    assert.equal(r.code, 0, r.err);
    assert.equal(headerOf(fake.sent[0], 'x-e2e-platform'), 'compass');
    assert.equal(headerOf(fake.sent[0], 'agw-js-conv'), 'str');
    assert.deepEqual(r.json().rows[0].lostUsers, { value: 0, unit: 'count', unitCode: 5, changeRatio: 0.25 });
    assert.equal(r.json().total, 40);
    assert.equal(r.json().complete, false, 'one page of 5 of 40');
});

test('product-flow-loss: each violation says what is wrong — a missing twin encoding is named, not reported as a mere difference', async () => {
    const say = async (mut, re) => {
        const r = await run(['compass', 'product-flow-loss'], fakeTransport(() => damaged(answer([row(0), row(1)]), mut)), { compass: { 'product-flow-loss': loss } });
        assert.equal(r.code, 1, String(re));
        assert.match(r.err, re);
    };
    await say(edit((r) => { delete r.cell_info.flow_out_ucnt.flow_out_ucnt_index_value; }), /lacks one of its two encodings/);
    await say(edit((r) => { delete r.cell_info.flow_out_ucnt.flow_out_ucnt_index_values; }), /lacks one of its two encodings/);
    await say(edit((r) => { r.cell_info.flow_out_ucnt.flow_out_ucnt_index_value = metricCell(1); }), /the two encodings of "flow_out_ucnt" differ/);
    await say(edit((r) => { r.cell_info.flow_out_ucnt.flow_out_ucnt_index_value.cell_type = 1; r.cell_info.flow_out_ucnt.flow_out_ucnt_index_values.cell_type = 1; }), /cell_type 1, not 2/);
});

test('product-flow-loss: the fixture tells its fields apart', () => {
    const rows = [row(0), row(1), row(2)];
    const nums = rows.map((r) => r.cell_info.flow_out_ucnt.flow_out_ucnt_index_values.index_values.value.value);
    assert.equal(new Set(nums).size, nums.length);
    const ids = rows.flatMap((r) => [r.cell_info.product_info.product_id.value.value_str, r.cell_info.shop_info.shop_id.value.value_str, r.cell_info.shop_info.official_author_aweme_id.value.value_str]);
    assert.equal(new Set(ids).size, ids.length, 'product id, shop id and account id are three different values per row');
});

test('product-flow-loss: help is a read command\'s — it names the columns, the sort, the text price and what was not verified', () => {
    const h = loss.help;
    assert.match(h.split('\n')[0], /^dy compass product-flow-loss — .* \(read only\)$/);
    assert.match(h, /priceText/);
    assert.match(h, /descending/);
    assert.match(h, /product-flow-loss-card/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(loss.options, 'execute'), false);
});

// ---- the headline card --------------------------------------------------------------------------------------------------------

const cardAnswer = (n = 1234, ratio = 0.5) => ({
    st: 0, msg: '', data: [{ cell_info: { flow_out_ucnt: twin(n, ratio) } }],
    meta: [{ index_display: '测试流失人数', index_name: 'flow_out_ucnt', index_tip: '测试定义：点击过本店商品但没有下单的用户' }],
});

readMatrix({
    picker: FLOW_PICKER, pickerLabel: '罗盘商品流失人数',
    command: 'product-flow-loss-card', mod: lossCard, path: '/compass_api/shop/product/product_flow_analysis/flow_loss_card',
    expectedQuery: () => ({ ...WINDOW, activity_id: '', is_activity: 'false' }),
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer: () => cardAnswer(),
    noData: true, rawBreak: (a) => { delete a.data; },
    expectResult: (r) => {
        assert.equal(r.indicator, 'flow_out_ucnt');
        assert.equal(r.label, '测试流失人数');
        assert.equal(r.definition, '测试定义：点击过本店商品但没有下单的用户');
        assert.deepEqual([r.value, r.unit, r.unitCode, r.changeRatio], [1234, 'count', 5, 0.5]);
        assert.deepEqual(r.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    },
    breakers: {
        'data missing': (a) => { delete a.data; },
        'data an object': (a) => { a.data = {}; },
        'data empty': (a) => { a.data = []; },
        'data with two rows': (a) => { a.data.push(JSON.parse(JSON.stringify(a.data[0]))); },
        'a row that is null': (a) => { a.data[0] = null; },
        'the cell missing': (a) => { delete a.data[0].cell_info.flow_out_ucnt; },
        'another cell beside it': (a) => { a.data[0].cell_info.other = {}; },
        'one encoding missing': (a) => { delete a.data[0].cell_info.flow_out_ucnt.flow_out_ucnt_index_values; },
        'the encodings differing': (a) => { a.data[0].cell_info.flow_out_ucnt.flow_out_ucnt_index_value = metricCell(1, 0.5); },
        'the value in another unit': (a) => { for (const k of ['flow_out_ucnt_index_value', 'flow_out_ucnt_index_values']) a.data[0].cell_info.flow_out_ucnt[k].index_values.value.unit = 3; },
        'the value with no number': (a) => { for (const k of ['flow_out_ucnt_index_value', 'flow_out_ucnt_index_values']) a.data[0].cell_info.flow_out_ucnt[k].index_values.value = { unit: 6 }; },
        'a fractional count': (a) => { a.data[0].cell_info.flow_out_ucnt = twin(1.5, 0.5); },
        'a negative count': (a) => { a.data[0].cell_info.flow_out_ucnt = twin(-3, 0.5); },
        'meta missing': (a) => { delete a.meta; },
        'meta empty': (a) => { a.meta = []; },
        'meta naming another indicator': (a) => { a.meta[0].index_name = 'other'; },
        'meta without index_display': (a) => { delete a.meta[0].index_display; },
        'meta without index_tip': (a) => { delete a.meta[0].index_tip; },
    },
});

test('product-flow-loss-card: a count of 0 and a missing change ratio are read as themselves — 0 stays 0, an absent ratio is null, an empty label or definition is null', async () => {
    const a = damaged(cardAnswer(0), (x) => {
        x.data[0].cell_info.flow_out_ucnt = twin(0);
        x.meta[0].index_display = '';
        x.meta[0].index_tip = '';
    });
    const r = await run(['compass', 'product-flow-loss-card'], fakeTransport(() => a), { compass: { 'product-flow-loss-card': lossCard } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().value, r.json().changeRatio, r.json().label, r.json().definition], [0, null, null, null]);
});

test('product-flow-loss-card: help is a read command\'s — it names the definition, the window and what was not verified', () => {
    const h = lossCard.help;
    assert.match(h.split('\n')[0], /^dy compass product-flow-loss-card — .* \(read only\)$/);
    assert.match(h, /placed no\s+order/);
    assert.match(h, /近7天/);
    assert.match(h, /product-flow-loss/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(lossCard.options, 'execute'), false);
});

// ---- both commands read their page's date picker first ------------------------------------------------------------------------------------
// The 商品流量分析 page (/shop/commodity/traffic-analysis) has ONE date picker, bizType product_flow_analysis (shop_product_flow_analysis.6ece8382.js @12847), whose value the page puts in a React context (@13355) that the
// 流量流失 section reads (useContext(...).dateValue, 989.e16992a1.js @11688) and spreads into flow_loss_card (@12174) and flow_loss_product_list (@12782). The capture product-traffic.json (2026-09-28) has ONE data_range_v2
// request (data_type product_flow_analysis, path /shop/commodity/traffic-analysis) at record 58, before every data request (70 … 81). At 02:38 on 2026-10-10 these commands, which sent a window ending "yesterday"
// by the clock, were refused: st 100008 「日期校验失败」.

const LOSS_PATH = '/compass_api/shop/product/product_flow_analysis/flow_loss_product_list';
const CARD_PATH = '/compass_api/shop/product/product_flow_analysis/flow_loss_card';
const LOSS_BEFORE = {
    // the first request of each command before it read the configuration, with the test clock (captured from the parent commit): the usual case must still send exactly this
    'product-flow-loss': 'https://compass.jinritemai.com/compass_api/shop/product/product_flow_analysis/flow_loss_product_list?sort_field=flow_out_ucnt&is_asc=false&page_no=1&page_size=5&category_id_selected=&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false',
    'product-flow-loss-card': 'https://compass.jinritemai.com/compass_api/shop/product/product_flow_analysis/flow_loss_card?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false',
};
const LOSS_COMMANDS = {
    'product-flow-loss': { mod: loss, label: '罗盘商品流失去向', path: LOSS_PATH, ok: () => answer([row(0), row(1)], 2) },
    'product-flow-loss-card': { mod: lossCard, label: '罗盘商品流失人数', path: CARD_PATH, ok: () => cardAnswer() },
};

for (const [name, c] of Object.entries(LOSS_COMMANDS)) {
    const go = (argv, fake) => run(['compass', name, ...argv], fake, { compass: { [name]: c.mod } });

    test(`${name}: the first request is the page's date configuration (product_flow_analysis, /shop/commodity/traffic-analysis); the data request is second - a last day with data two days before today, the request does not carry yesterday, the note is exact`, async () => {
        const fake = fakeTransport(c.ok, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, c.path], 'the configuration alone first, then the data request');
        assertConfigRequest(fake.order[0], FLOW_PICKER);
        assert.deepEqual(c.mod.PICKER, FLOW_PICKER);
        assert.deepEqual([fake.sent[0].url.includes('begin_date=2026%2F09%2F21+00%3A00%3A00'), fake.sent[0].url.includes('end_date=2026%2F09%2F27+00%3A00%3A00')], [true, true]);
        assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
        assert.deepEqual(r.json().window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
        assert.equal(r.err, `[WINDOW_NOT_YESTERDAY] ${c.label}: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday's data (2026-09-28) is not ready yet\n`);
    });

    test(`${name}: with a last day with data of yesterday the request is byte-for-byte the one sent before the configuration was read (the app's two headers included), and the run is silent`, async () => {
        const fake = fakeTransport(c.ok);
        const r = await go([], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE, c.path]);
        assert.equal(fake.sent[0].url, LOSS_BEFORE[name]);
        assert.equal(fake.sent[0].method, 'GET');
        assert.equal(fake.sent[0].body, null);
        assert.deepEqual(fake.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
        assert.equal(r.err, '');
        const bare = fakeTransport(c.ok, { config: pickerConfig({ without: [21] }) });
        const b = await go([], bare);
        assert.equal(bare.sent[0].url, LOSS_BEFORE[name], 'the picker\'s own rule without an entry for 近7天: the 7 days ending the last day with data - the same window');
        assert.equal(b.json().window.from, 'max_date − 6 days');
    });

    test(`${name} over HTTP: the configuration read is a platform request of the same transport - the calls are the configuration, then the data request, and platformRequests is 2`, async () => {
        const f = fakeFetch(withPickerFetch(c.ok));
        const r = await runHttp(['compass', name, '--transport', 'http', '--session-file', sessionAt(['compass'])], { fetch: f, extra: { commands: { compass: { [name]: c.mod } }, now: NOW } });
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(f.calls.map((x) => new URL(x.url).pathname), [RANGE, c.path]);
        assert.equal(r.json().transport.kind, 'http');
        assert.equal(r.json().transport.platformRequests, 2, 'one transport carried both requests, and counted both');
    });

    test(`${name}: help says where the window comes from - the picker, the live refusal, the note, a configuration that cannot be read - and what was not seen`, () => {
        const h = c.mod.help;
        assert.match(h, /data_type\s+product_flow_analysis,\s+path\s+\/shop\/commodity\/traffic-analysis/, 'the picker\'s data_type and path');
        assert.match(h, /data_range_map|min_date/);
        assert.match(h, /found\s+live\s+at\s+02:38\s+on\s+2026-10-10/i);
        assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
        assert.match(h, /latestDate/);
        assert.match(h, /nothing\s+falls\s+back\s+to\s+"yesterday"/);
        assert.match(h, /compass date-windows --biz product_flow_analysis --path \/shop\/commodity\/traffic-analysis/);
        assert.match(h, /Not verified: .*other\s+days\s+than\s+those\s+runs/s);
    });
}
