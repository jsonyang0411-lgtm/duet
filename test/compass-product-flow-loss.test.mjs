import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as lossCard from '../src/commands/compass/product-flow-loss-card.mjs';
import * as loss from '../src/commands/compass/product-flow-loss.mjs';
import { COLUMNS } from '../src/commands/compass/product-flow-loss.mjs';
import { damaged, fakeTransport, flatAnswer, flatHolders, headerOf, listMatrix, readMatrix, run } from './compass-analysis-harness.mjs';

// 罗盘 商品流量分析 › 流量流失 (product-flow-loss, product-flow-loss-card). Every id, name and number is made up; the shapes are the ones the 2026-09-28 captures of
// flow_loss_product_list (5 of 50 rows) and flow_loss_card showed. The clock is the harness's (2026-09-29 10:00 Beijing): the 近7天 window is 2026-09-22 … 2026-09-28.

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
        assert.deepEqual(r.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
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
