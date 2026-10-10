import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as refundProducts from '../src/commands/compass/refund-products.mjs';
import * as refundCarriers from '../src/commands/compass/refund-carriers.mjs';
import * as refundBreakdown from '../src/commands/compass/refund-breakdown.mjs';
import * as refundRank from '../src/commands/compass/refund-rank.mjs';
import * as refundTrend from '../src/commands/compass/refund-trend.mjs';
import * as refundRealtime from '../src/commands/compass/refund-realtime.mjs';
import * as refundDirection from '../src/commands/compass/refund-direction.mjs';
import * as refundCompose from '../src/commands/compass/refund-compose.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, RANGE, dataCalls, pathsOf, pickerConfig, withPickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';
import { expectedNote, windowSuite } from './compass-window-suite.mjs';

// The 罗盘 退款分析 table commands (`compass refund-products`, `refund-carriers`, `refund-breakdown`, `refund-rank`,
// `refund-trend`, `refund-realtime`, `refund-direction`, `refund-compose`), offline. Every value is made up. The modules run
// through the real dispatch with io.commands (a test hook of main()) because the CLI does not list them yet.

const COMMANDS = {
    compass: {
        'refund-products': refundProducts, 'refund-carriers': refundCarriers, 'refund-breakdown': refundBreakdown, 'refund-rank': refundRank,
        'refund-trend': refundTrend, 'refund-realtime': refundRealtime, 'refund-direction': refundDirection, 'refund-compose': refundCompose,
    },
};
// 2026-09-29 10:00 in Beijing: the 近7天 window is then 2026-09-22 .. 2026-09-28, yesterday 2026-09-28.
const NOW = () => Date.parse('2026-09-29T02:00:00Z');
const WINDOW = { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' };
// ... and as the result of a command that took it from its page's date picker (the configuration the stand-in answers by default ends yesterday, with an entry of its own for 近7天)
const PICKED_WINDOW = { ...WINDOW, latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' };
const PAGE_WINDOW = { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21' };
const FIVE = 'refund_amt_rate,refund_amt,pay_amt,refund_cnt,pay_cnt';

// Every command of this file reads its page's date picker first (src/commands/compass/picker-window.mjs): this stand-in answers that read itself (`config`: what withPickerConfig takes - by default the
// usual configuration, whose last day with data is yesterday of NOW). The configuration's requests do not reach box.sent, which keeps the commands' own requests, so the older tests keep their
// indexes; box.order lists every request, configuration first, and box.configs the configuration's.
function fakeTransport(handler, config = {}) {
    const box = { sent: [], made: 0, closed: 0 };
    box.make = () => {
        box.made += 1;
        return {
            async request(req) {
                box.sent.push(req);
                const out = handler(req, box.sent.length);
                const text = typeof out === 'string' ? out : JSON.stringify(out);
                return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
            },
            close() { box.closed += 1; },
        };
    };
    return withPickerConfig(box, config);
}

async function run(argv, box) {
    const out = [];
    const err = [];
    if (box) box.stderrNow = () => err.join(''); // what the run has written to stderr so far, for a handler that is asked a question
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, now: NOW,
        makeTransport: box?.make, commands: COMMANDS,
    });
    // Every transport a command opened is closed again, whatever the outcome (ok, SCHEMA_MISMATCH, refusal, login, usage error).
    if (box) assert.equal(box.closed, box.made, `${argv.join(' ')}: ${box.made} transport(s) made, ${box.closed} closed`);
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const query = (req) => Object.fromEntries(new URL(req.url).searchParams);
const cellOf = (unit, value) => (value === undefined ? { unit } : { unit, value });
const noSend = () => { throw new Error('must not send'); };

// --- canned answers -------------------------------------------------------------------------------------------

const text = (s) => ({ cell_type: 1, value: { unit: 1, value_str: s } });
const metricCell = (unit, value, more = {}) => ({ cell_type: 2, index_values: { value: cellOf(unit, value), ...more } });
function tableAnswer(moduleKey, rows, { page_result, extra } = {}) {
    return { st: 0, msg: '', data: { module_data: { [moduleKey]: { data_type: 504, compass_general_table_value: {
        basic_meta: [], meta: [], data: structuredClone(rows), ...(page_result ? { page_result } : {}), ...(extra ? { extra } : {}),
    } } } } };
}
const idOf = (n) => `100000000000000000${String(n).padStart(2, '0')}`;

const productRow = (n, over = {}) => ({ cell_info: {
    product_info: { cell_type: 50, product: { product_id: idOf(n), product_name: `测试商品${n}`, product_status: 0, product_audit_status: 3, product_image: 'https://example.invalid/x.png', detail_h5_url: 'https://example.invalid/p' } },
    refund_amt_rate: metricCell(4, 0.1, { benchmark: cellOf(4, 0.05) }), refund_amt: metricCell(3, 5000 - n), pay_amt: metricCell(3, 50000),
    refund_cnt: metricCell(5, 5), pay_cnt: metricCell(5, 50), refund_amt_rate_benchmark_type_name: text('同行基准'),
    refund_tags: { cell_type: 3, tags: [{ tag_name: '高销高退', tag_code: '' }] },
    top_refund_reason_tags: { cell_type: 4, tags: [{ tag_name: 'impulse_purchase', tag_desc: '0.6', tag_code: '' }, { tag_name: 'buy_expensive', tag_desc: '0.25', tag_code: '' }] },
    top_refund_reason_text: text(''), refund_amt_trend: { cell_type: 9, chart: {} }, ...over,
} });
const productAnswer = (rows, total = rows.length) => tableAnswer('top_refund_product_table', rows, { page_result: { page_no: 1, page_size: 5, total }, extra: { note: '以下商品占全店退款金额80%+' } });

const carrierRow = (name, amt, over = {}) => ({ cell_info: {
    content_name: text(name), refund_amt: metricCell(3, amt, { value_ratio: cellOf(4, 0.5) }), refund_amt_rate: metricCell(4, 0.03),
    refund_amt_rate_benchmark_type_name: { cell_type: 1 }, ...over,
} });
const carrierAnswer = (rows) => tableAnswer('GetRefundCarrierList', rows);

function carrierIndexAnswer(items) {
    const values = structuredClone(items);
    return { st: 0, msg: '', data: { module_data: { GetRefundCarrierIndex: { data_type: 504, compass_general_multi_index_card_value: {
        basic_meta: Object.keys(values).map((index_name) => ({ index_name })), meta: [], data: [values],
    } } } } };
}
const CARRIER_INDEX = {
    'total#all#refund_amt': { index_value: { value: cellOf(3, 900), value_ratio: cellOf(4, 1), out_period_ratio: cellOf(4, -0.1) }, extension: { 'total#all#refund_amt_rate': { cell_type: 2, value: cellOf(4, 0.04) } } },
    'total#live#refund_amt': { index_value: { value: cellOf(3, 0), value_ratio: cellOf(4, 0) }, extension: { 'total#live#refund_amt_rate': { cell_type: 2 } } },
    'bring_goods#video#refund_amt': { index_value: { value: cellOf(6) } },
};

const rankRow = (n, over = {}) => ({ cell_info: {
    rank: { cell_type: 1, value: cellOf(5, n) },
    product_info: { cell_type: 50, product: {
        product_id: idOf(n), product_name: `测试竞品${n}`, product_status: 0, product_audit_status: 3, sku_min_price: 990, sku_max_price: 1990, sku_price_range: '¥9.9-¥19.9',
        is_low_price_product: false, shop: { shop_id: `9000${n}`, shop_name: `测试店铺${n}`, shop_logo: 'https://example.invalid/l.png' }, qr_code: 'x', product_image: 'x', detail_h5_url: 'x',
    } },
    refund_amt_rate: { cell_type: 2, index_values: { value: cellOf(6), extra_value: { lower: cellOf(4, 0.01), upper: cellOf(4, 0.02) } } },
    refund_amt: { cell_type: 2, index_values: { value: cellOf(6), extra_value: { lower: cellOf(3, 100), upper: cellOf(3, 500) } } },
    pay_amt: { cell_type: 2, index_values: { value: cellOf(3, 12345), extra_value: { lower: cellOf(3, 1000), upper: cellOf(3, 50000) } } },
    loss_ucnt: { cell_type: 2, index_values: { value: cellOf(6) } }, ...over,
} });
const rankAnswer = (rows, total) => tableAnswer('GetRefundRankList', rows, { page_result: { page_no: 1, page_size: 5, total } });

const day = (i) => `09/${String(22 + i).padStart(2, '0')}`;
const dayPoints = (name, ys) => ys.map((y, i) => ({ index_name: name, x_str: day(i), x_timestamp: 0, ...(y === undefined ? {} : { y }) }));
const chart = (axis, config) => ({ data_type: 504, unify_chart_info: { axis_config: config, axis_data: axis, chart_type: 1, item_type: 0, unit_type: {}, y_type: 0 } });
function trendAnswer(over = {}) {
    const cur = [10, 20, 30, 40, 50, 60, 70];
    const prev = [1, 2, 3, 4, 5, 6, 7];
    return { st: 0, msg: '', data: { module_data: {
        refund_trend_chart: chart({ refund_amt: dayPoints('refund_amt', cur), refund_amt_last_value: dayPoints('refund_amt_last_value', prev) },
            [{ index_display: '', index_name: 'refund_amt', index_unit: 3 }, { index_display: '', index_name: 'refund_amt_last_value', index_unit: 3 }]),
        refund_time_distribution_chart: chart({ refund_amt: [{ index_name: 'refund_amt', x_str: '支付后30分钟内', x_timestamp: 0, y: 5 }, { index_name: 'refund_amt', x_str: '支付后1小时内', x_timestamp: 0, y: 8 }] },
            [{ index_display: '', index_name: 'refund_amt', index_unit: 3 }]),
        ...over,
    } } };
}

const cardModule = (entries) => ({ data_type: 504, compass_general_multi_index_card_value: { basic_meta: [{ index_name: 'refund_amt' }], meta: [], data: [entries] } });
const realtimeAnswer = (apply = { value: cellOf(3, 1200), out_period_ratio: cellOf(4, 0.5) }, real = { value: cellOf(6), out_period_ratio: cellOf(4, -0.2) }) => ({
    st: 0, msg: '', data: { module_data: {
        apply_refund: cardModule({ refund_amt: { index_value: apply, extension: { refund_amt_trend: { cell_type: 9, chart: {} } } } }),
        real_refund: cardModule({ refund_amt: { index_value: real } }),
    } },
});

const directionRow = (code, n, children) => ({ cell_info: { refund_destination_type: text(code), refund_ucnt: metricCell(5, n, { value_ratio: cellOf(4, 0.5), last_value: cellOf(5, n - 1), last_period_change: cellOf(5, 1), out_period_ratio: cellOf(4, 0.1) }), operation: { cell_type: 59 } }, ...(children ? { children } : {}) });
const directionAnswer = (rows, total = rows.length) => tableAnswer('refund_direction_table', rows, { page_result: { page_no: 1, page_size: 10, total } });

const composeRow = (n, over = {}) => ({ cell_info: {
    compass_author_type: text('bring_goods'),
    content_info: { cell_type: 40, author: { author_id: `2000000000${n}`, nick_name: `测试账号${n}`, short_id: `88${n}`, fans_cnt: 1234, cover_url: 'https://example.invalid/c.png', operate_type: '', qr_code: '' } },
    refund_amt_rate: metricCell(4, 0.2), refund_amt: metricCell(3, 4000), pay_amt: metricCell(3, 20000), refund_cnt: metricCell(5, 4), pay_cnt: metricCell(5, 20),
    refund_tags: { cell_type: 82 }, top_refund_reason_tags: { cell_type: 4, tags: [{ tag_name: 'less_coupon', tag_desc: '0.4', tag_code: '' }] },
    top_refund_reason_text: text(''), ...over,
} });
const composeAnswer = (rows, total = rows.length) => tableAnswer('search_shop_rank', rows, { page_result: { page_no: 1, page_size: 5, total } });

// --- refund-products ------------------------------------------------------------------------------------------

test('compass refund-products: the request is the page\'s; rows carry ids, named metrics, tags and reasons; the caption comes with them', async () => {
    const box = fakeTransport(() => productAnswer([productRow(1), productRow(2)]));
    const r = await run(['compass', 'refund-products'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(box.sent.length, 1);
    assert.equal(box.sent[0].method, 'GET');
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/trade/refund_analyse_v2/product_rank_list');
    assert.deepEqual(query(box.sent[0]), {
        ...PAGE_WINDOW, activity_id: '', is_activity: 'false', refund_time_type: '0', sale_type: '0', page_no: '1', page_size: '5',
        content_type: '0', refund_stage_type: '-1', index_selected: FIVE,
    });
    const res = r.json();
    assert.deepEqual(res.window, PICKED_WINDOW, 'the window the page\'s picker gave: the four fields and the three that say where it came from');
    assert.deepEqual(res.filters, { refundTimeType: 0, refundTimeTypeName: 'Pay', saleType: 0, contentType: 0, refundStageType: -1, refundStageTypeName: 'All' });
    assert.equal(res.note, '以下商品占全店退款金额80%+');
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [2, 2, true, 1]);
    assert.equal(res.rows[0].productId, idOf(1));
    assert.deepEqual([res.rows[0].name, res.rows[0].status, res.rows[0].auditStatus], ['测试商品1', 0, 3]);
    assert.deepEqual(Object.keys(res.rows[0].metrics), FIVE.split(','));
    assert.deepEqual(res.rows[0].metrics.refund_amt_rate, {
        value: 0.1, unit: 'ratio', unitCode: 4, lastValue: null, change: null, changeRatio: null, share: null, benchmark: 0.05, benchmarkType: null, benchmarkName: null,
    });
    assert.equal(res.rows[0].metrics.refund_amt.value, 4999);
    assert.equal(res.rows[0].metrics.refund_amt.unit, 'fen');
    assert.equal(res.rows[0].metrics.refund_cnt.unit, 'count');
    assert.equal(res.rows[0].refundRateBenchmark, '同行基准');
    assert.deepEqual(res.rows[0].refundTags, ['高销高退']);
    assert.deepEqual(res.rows[0].topReasons, [{ name: 'impulse_purchase', share: 0.6, description: null }, { name: 'buy_expensive', share: 0.25, description: null }],
        'tag_desc is the reason\'s share (a fraction), as a number');
    assert.equal(res.rows[0].topReasonText, '');
    assert.doesNotMatch(r.out, /example\.invalid/, 'images and links are not in the projection');
    assert.equal(res.rows[0].refund_amt_trend, undefined);
});

test('compass refund-products: a legit empty table is an empty list; missing columns and tag cells are null, never 0 or []', async () => {
    const empty = await run(['compass', 'refund-products'], fakeTransport(() => productAnswer([], 0)));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual([empty.json().rows, empty.json().total, empty.json().returned, empty.json().complete], [[], 0, 0, true]);
    const bare = productRow(1);
    delete bare.cell_info.pay_amt;
    delete bare.cell_info.refund_tags;
    bare.cell_info.top_refund_reason_tags = { cell_type: 4 };
    delete bare.cell_info.refund_amt_rate_benchmark_type_name;
    const r = await run(['compass', 'refund-products'], fakeTransport(() => productAnswer([bare])));
    assert.equal(r.code, 0, r.err);
    const row = r.json().rows[0];
    assert.equal(row.metrics.pay_amt, null);
    assert.equal(row.refundTags, null);
    assert.equal(row.topReasons, null);
    assert.equal(row.refundRateBenchmark, null);
    const noTags = productRow(2);
    noTags.cell_info.refund_tags = { cell_type: 3, tags: [] };
    const e = await run(['compass', 'refund-products'], fakeTransport(() => productAnswer([noTags])));
    assert.deepEqual(e.json().rows[0].refundTags, [], 'an empty list the platform really sent is empty');
});

test('compass refund-products: a changed answer is SCHEMA_MISMATCH (exit 1)', async () => {
    const table = (a) => a.data.module_data.top_refund_product_table.compass_general_table_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.top_refund_product_table; },
        'table missing': (a) => { delete a.data.module_data.top_refund_product_table.compass_general_table_value; },
        'data missing': (a) => { delete table(a).data; },
        'data is an object': (a) => { table(a).data = {}; },
        'row is not an object': (a) => { table(a).data[1] = 'x'; },
        'row without cell_info': (a) => { delete table(a).data[1].cell_info; },
        'row without product id': (a) => { delete table(a).data[1].cell_info.product_info.product.product_id; },
        'product id is empty': (a) => { table(a).data[1].cell_info.product_info.product.product_id = ''; },
        'total is text': (a) => { table(a).page_result.total = 'many'; },
        'total is missing inside page_result': (a) => { delete table(a).page_result.total; },
        'a metric is a string': (a) => { table(a).data[0].cell_info.refund_amt.index_values.value.value = '5000'; },
        'a tag list is not a list': (a) => { table(a).data[0].cell_info.refund_tags.tags = {}; },
        'a tag has no name': (a) => { delete table(a).data[0].cell_info.refund_tags.tags[0].tag_name; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = productAnswer([productRow(1), productRow(2)]);
        mutate(answer);
        const r = await run(['compass', 'refund-products'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
});

test('compass refund-products: refusals keep their words, login is 77, usage errors send nothing, --raw keeps rows as sent', async () => {
    assert.match((await run(['compass', 'refund-products'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).err, /\[PLATFORM_ERROR\].*st 100704 — 服务器错误/);
    assert.equal((await run(['compass', 'refund-products'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--page-size', '6'], ['--page-size', '21'], ['--page-size', '0'], ['--limit', '0'], ['--max-pages', 'x'], ['--date', '2026-09-27'], ['--sort', 'refund_amt'], ['--refund-stage-type', '1']]) {
        const box = fakeTransport(noSend);
        assert.equal((await run(['compass', 'refund-products', ...argv], box)).code, 2, argv.join(' '));
        assert.equal(box.sent.length + box.made, 0, argv.join(' '));
    }
    const rows = [productRow(1), productRow(2)];
    const raw = await run(['compass', 'refund-products', '--raw'], fakeTransport(() => productAnswer(rows)));
    assert.deepEqual(raw.json().rows, rows);
});

test('compass refund-products: paging — several pages by the total, a short page, --limit, --max-pages, a repeated first row', async () => {
    const all = [1, 2, 3, 4, 5].map((n) => productRow(n));
    const page = (req) => { const p = Number(query(req).page_no); const s = Number(query(req).page_size); return productAnswer(all.slice((p - 1) * s, p * s), 5); };
    const box = fakeTransport(page);
    const r = await run(['compass', 'refund-products', '--page-size', '2', '--max-pages', '10'], box);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(box.sent.map((q) => [query(q).page_no, query(q).page_size]), [['1', '2'], ['2', '2'], ['3', '2']]);
    assert.deepEqual(r.json().rows.map((x) => x.productId), [1, 2, 3, 4, 5].map(idOf));
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().pages], [5, 5, true, 3]);

    const limited = fakeTransport(page);
    const l = await run(['compass', 'refund-products', '--page-size', '2', '--limit', '3'], limited);
    assert.equal(limited.sent.length, 2);
    assert.deepEqual([l.json().returned, l.json().complete], [3, false]);

    const capped = fakeTransport(page);
    const c = await run(['compass', 'refund-products', '--page-size', '2', '--max-pages', '2'], capped);
    assert.equal(capped.sent.length, 2);
    assert.deepEqual([c.json().returned, c.json().complete, c.json().pages], [4, false, 2]);

    // The platform answers fewer rows than asked while its total says more: the read goes on by the total.
    const stingy = fakeTransport((req) => { const p = Number(query(req).page_no); return productAnswer(all.slice((p - 1) * 2, p * 2), 5); });
    const s = await run(['compass', 'refund-products', '--page-size', '4', '--max-pages', '10'], stingy);
    assert.equal(s.json().returned, 5);
    assert.equal(stingy.sent.length, 3);

    const repeat = await run(['compass', 'refund-products', '--page-size', '2', '--max-pages', '3'], fakeTransport(() => productAnswer([productRow(1), productRow(2)], 9)));
    assert.equal(repeat.code, 1);
    assert.match(repeat.err, /\[SCHEMA_MISMATCH\].*opens with the same first row as page 1/);

    const dup = await run(['compass', 'refund-products'], fakeTransport(() => productAnswer([productRow(1), productRow(1)])));
    assert.deepEqual(dup.json().duplicateIds, [idOf(1)]);
    assert.equal(dup.json().complete, false);
});

// --- refund-carriers ------------------------------------------------------------------------------------------

test('compass refund-carriers: the request is the page\'s; rows carry the carrier\'s own name and two metrics; no total is null, not 0', async () => {
    const box = fakeTransport(() => carrierAnswer([carrierRow('直播', 700), carrierRow('商品卡', 200), carrierRow('测试载体', 0)]));
    const r = await run(['compass', 'refund-carriers'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/trade/refund_analyse_v2/carrier_list');
    assert.deepEqual(query(box.sent[0]), {
        ...PAGE_WINDOW, activity_id: '', is_activity: 'false', refund_time_type: '0', refund_stage_type: '-1', content_type: '0', sale_type: '0',
        sort_field: '', is_asc: 'false', page_no: '1', page_size: '10',
    });
    const res = r.json();
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [null, 3, true, 1]);
    assert.deepEqual(res.rows.map((x) => x.contentName), ['直播', '商品卡', '测试载体']);
    assert.deepEqual(res.rows[0].metrics.refund_amt, {
        value: 700, unit: 'fen', unitCode: 3, lastValue: null, change: null, changeRatio: null, share: 0.5, benchmark: null, benchmarkType: null, benchmarkName: null,
    });
    assert.equal(res.rows[0].metrics.refund_amt_rate.unit, 'ratio');
    assert.equal(res.rows[0].refundRateBenchmark, null, 'a benchmark-name cell without text is no name');
    assert.equal(res.rows[2].metrics.refund_amt.value, 0);
});

test('compass refund-carriers: empty, paging without a total, changed answers, usage errors and --raw', async () => {
    const empty = await run(['compass', 'refund-carriers'], fakeTransport(() => carrierAnswer([])));
    assert.deepEqual([empty.code, empty.json().rows, empty.json().total, empty.json().complete], [0, [], null, true]);
    const names = ['甲', '乙', '丙', '丁', '戊'];
    const box = fakeTransport((req) => { const p = Number(query(req).page_no); return carrierAnswer(names.slice((p - 1) * 2, p * 2).map((n) => carrierRow(n, 10))); });
    const paged = await run(['compass', 'refund-carriers', '--page-size', '2', '--max-pages', '10'], box);
    assert.equal(box.sent.length, 3);
    assert.deepEqual([paged.json().returned, paged.json().complete], [5, true]);

    const table = (a) => a.data.module_data.GetRefundCarrierList.compass_general_table_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.GetRefundCarrierList; },
        'data is an object': (a) => { table(a).data = {}; },
        'row without cell_info': (a) => { delete table(a).data[0].cell_info; },
        'row without a name': (a) => { delete table(a).data[0].cell_info.content_name; },
        'a metric is a string': (a) => { table(a).data[0].cell_info.refund_amt.index_values.value.value = '1'; },
        'total is text': (a) => { table(a).page_result = { total: 'x' }; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = carrierAnswer([carrierRow('直播', 1), carrierRow('商品卡', 1)]);
        mutate(answer);
        const r = await run(['compass', 'refund-carriers'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'refund-carriers'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'refund-carriers'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--page-size', '11'], ['--content-type', '1'], ['--limit', '-3']]) {
        const b = fakeTransport(noSend);
        assert.equal((await run(['compass', 'refund-carriers', ...argv], b)).code, 2, argv.join(' '));
        assert.equal(b.sent.length + b.made, 0);
    }
    const rows = [carrierRow('直播', 1)];
    assert.deepEqual((await run(['compass', 'refund-carriers', '--raw'], fakeTransport(() => carrierAnswer(rows)))).json().rows, rows);
});

// --- refund-breakdown -----------------------------------------------------------------------------------------

test('compass refund-breakdown: the request is the page\'s; keys are split, the entry\'s refund rate comes as extension', async () => {
    const box = fakeTransport(() => carrierIndexAnswer(CARRIER_INDEX));
    const r = await run(['compass', 'refund-breakdown'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/trade/refund_analyse_v2/carrier_index');
    assert.deepEqual(query(box.sent[0]), { ...PAGE_WINDOW, activity_id: '', is_activity: 'false', refund_time_type: '0', prod_id: '', refund_stage_type: '-1' });
    const res = r.json();
    assert.deepEqual(res.window, PICKED_WINDOW, 'the window the page\'s picker gave: the four fields and the three that say where it came from');
    const by = Object.fromEntries(res.rows.map((x) => [x.key, x]));
    assert.deepEqual([by['total#all#refund_amt'].operateName, by['total#all#refund_amt'].contentName, by['total#all#refund_amt'].indicator], ['合计', '不限', 'refund_amt']);
    assert.deepEqual([by['total#all#refund_amt'].value, by['total#all#refund_amt'].share, by['total#all#refund_amt'].changeRatio], [900, 1, -0.1]);
    assert.deepEqual(by['total#all#refund_amt'].extension, [{ name: 'total#all#refund_amt_rate', value: 0.04, unit: 'ratio', unitCode: 4 }]);
    assert.deepEqual(by['total#live#refund_amt'].extension, [], 'a rate cell without a value is not projected');
    assert.equal(by['total#live#refund_amt'].value, 0, 'a real 0 stays 0');
    assert.deepEqual([by['bring_goods#video#refund_amt'].operateName, by['bring_goods#video#refund_amt'].contentName, by['bring_goods#video#refund_amt'].unit, by['bring_goods#video#refund_amt'].value],
        ['合作', '短视频', 'none', null]);
    assert.equal(res.rows.length, 3);
});

test('compass refund-breakdown: changed answers, refusals, usage errors and --raw', async () => {
    const card = (a) => a.data.module_data.GetRefundCarrierIndex.compass_general_multi_index_card_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.GetRefundCarrierIndex; },
        'card missing': (a) => { delete a.data.module_data.GetRefundCarrierIndex.compass_general_multi_index_card_value; },
        'data is empty': (a) => { card(a).data = []; },
        'data is an object': (a) => { card(a).data = {}; },
        'index_value missing': (a) => { delete card(a).data[0]['total#all#refund_amt'].index_value; },
        'value is a string': (a) => { card(a).data[0]['total#all#refund_amt'].index_value.value.value = '9'; },
        'extension is not an object': (a) => { card(a).data[0]['total#all#refund_amt'].extension = 3; },
        'extension value is text': (a) => { card(a).data[0]['total#all#refund_amt'].extension['total#all#refund_amt_rate'].value.value = 'x'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = carrierIndexAnswer(CARRIER_INDEX);
        mutate(answer);
        const r = await run(['compass', 'refund-breakdown'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'refund-breakdown'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'refund-breakdown'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--prod-id', '1'], ['--date', '2026-09-27']]) {
        const b = fakeTransport(noSend);
        assert.equal((await run(['compass', 'refund-breakdown', ...argv], b)).code, 2);
        assert.equal(b.sent.length + b.made, 0);
    }
    const answer = carrierIndexAnswer(CARRIER_INDEX);
    assert.deepEqual((await run(['compass', 'refund-breakdown', '--raw'], fakeTransport(() => answer))).json().response, answer);
});

// --- refund-rank ----------------------------------------------------------------------------------------------

test('compass refund-rank: the request is the page\'s (rank_type 2, 不限); other shops\' figures come as ranges, prices in fen', async () => {
    const box = fakeTransport(() => rankAnswer([rankRow(1), rankRow(2)], 200));
    const r = await run(['compass', 'refund-rank', '--max-pages', '1'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/trade/refund_analyse_v2/rank_list');
    assert.deepEqual(query(box.sent[0]), {
        ...PAGE_WINDOW, activity_id: '', is_activity: 'false', refund_time_type: '0', rank_type: '2', sort_field: '', is_asc: 'false',
        page_no: '1', page_size: '5', price_bin: '不限',
    });
    const res = r.json();
    assert.deepEqual(res.filters, { refundTimeType: 0, refundTimeTypeName: 'Pay', rankType: 2, rankTypeName: 'LowRefundProduct', priceBin: '不限' });
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [200, 2, false, 1]);
    const row = res.rows[0];
    assert.deepEqual([row.rank, row.productId, row.name, row.shop, row.priceRange, row.minPrice, row.maxPrice],
        [1, idOf(1), '测试竞品1', { id: '90001', name: '测试店铺1' }, '¥9.9-¥19.9', 990, 1990]);
    assert.deepEqual([row.metrics.refund_amt.value, row.metrics.refund_amt.unit, row.metrics.refund_amt.lower, row.metrics.refund_amt.upper], [null, 'none', 100, 500]);
    assert.deepEqual([row.metrics.refund_amt_rate.lower, row.metrics.refund_amt_rate.upper, row.metrics.refund_amt_rate.unitCode], [0.01, 0.02, 6]);
    assert.deepEqual([row.metrics.pay_amt.value, row.metrics.pay_amt.unit, row.metrics.pay_amt.lower], [12345, 'fen', 1000], 'an exact value is kept when the platform sends one');
    assert.deepEqual([row.metrics.loss_ucnt.value, row.metrics.loss_ucnt.unit], [null, 'none']);
    // The row's own unit is none (no exact value); the bounds say their own unit, so fen bounds are not read as unitless.
    assert.deepEqual([row.metrics.refund_amt.rangeUnit, row.metrics.refund_amt.rangeUnitCode], ['fen', 3]);
    assert.deepEqual([row.metrics.refund_amt_rate.rangeUnit, row.metrics.refund_amt_rate.rangeUnitCode], ['ratio', 4]);
    assert.deepEqual([row.metrics.pay_amt.rangeUnit, row.metrics.pay_amt.rangeUnitCode], ['fen', 3]);
    assert.equal(row.metrics.loss_ucnt.rangeUnit, undefined, 'a column that is not a range has no range unit');
    assert.doesNotMatch(r.out, /example\.invalid/, 'the shop logo and images are not in the projection');
});

test('compass refund-rank: paging by the total (200), the cap, and changed answers', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => rankRow(i + 1));
    const box = fakeTransport((req) => { const p = Number(query(req).page_no); const s = Number(query(req).page_size); return rankAnswer(rows.slice((p - 1) * s, p * s), 12); });
    const r = await run(['compass', 'refund-rank', '--page-size', '5', '--max-pages', '10'], box);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(box.sent.map((q) => query(q).page_no), ['1', '2', '3']);
    assert.deepEqual([r.json().returned, r.json().complete, r.json().total], [12, true, 12]);
    assert.deepEqual(r.json().rows.map((x) => x.rank), Array.from({ length: 12 }, (_, i) => i + 1));

    const empty = await run(['compass', 'refund-rank'], fakeTransport(() => rankAnswer([], 0)));
    assert.deepEqual([empty.code, empty.json().rows, empty.json().complete], [0, [], true]);

    const table = (a) => a.data.module_data.GetRefundRankList.compass_general_table_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.GetRefundRankList; },
        'data missing': (a) => { delete table(a).data; },
        'row without a product id': (a) => { delete table(a).data[1].cell_info.product_info.product.product_id; },
        'total is null': (a) => { table(a).page_result.total = null; },
        'a bound is a string': (a) => { table(a).data[0].cell_info.refund_amt.index_values.extra_value.lower.value = 'x'; },
        'rank is a string': (a) => { table(a).data[0].cell_info.rank.value.value = 'x'; },
        'a metric block is a list': (a) => { table(a).data[0].cell_info.pay_amt = []; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = rankAnswer([rankRow(1), rankRow(2)], 2);
        mutate(answer);
        const res = await run(['compass', 'refund-rank'], fakeTransport(() => answer));
        assert.equal(res.code, 1, label);
        assert.match(res.err, /\[SCHEMA_MISMATCH\]/, label);
    }
});

test('compass refund-rank: refusals, usage errors and --raw', async () => {
    assert.equal((await run(['compass', 'refund-rank'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'refund-rank'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--rank-type', '3'], ['--price-bin', '1'], ['--page-size', '6'], ['--page-size', '21']]) {
        const b = fakeTransport(noSend);
        assert.equal((await run(['compass', 'refund-rank', ...argv], b)).code, 2, argv.join(' '));
        assert.equal(b.sent.length + b.made, 0);
    }
    const rows = [rankRow(1)];
    assert.deepEqual((await run(['compass', 'refund-rank', '--raw', '--max-pages', '1'], fakeTransport(() => rankAnswer(rows, 1)))).json().rows, rows);
});

test('compass refund-rank: a range says the unit of its bounds; an open bound, a unit that differs between the bounds, and text in a bound', async () => {
    const withBounds = (info) => rankAnswer([rankRow(1, info)], 1);
    const oneSided = withBounds({ refund_amt: { cell_type: 2, index_values: { value: cellOf(6), extra_value: { lower: cellOf(6), upper: cellOf(3, 700) } } } });
    const r = await run(['compass', 'refund-rank', '--max-pages', '1'], fakeTransport(() => oneSided));
    assert.equal(r.code, 0, r.err);
    const m = r.json().rows[0].metrics.refund_amt;
    assert.deepEqual([m.lower, m.upper, m.rangeUnit, m.rangeUnitCode], [null, 700, 'fen', 3], 'a bound without a value has no unit of its own: the other bound\'s unit is the range\'s');
    const none = withBounds({ refund_amt: { cell_type: 2, index_values: { value: cellOf(6) } } });
    const n = await run(['compass', 'refund-rank', '--max-pages', '1'], fakeTransport(() => none));
    assert.deepEqual([n.json().rows[0].metrics.refund_amt.lower, n.json().rows[0].metrics.refund_amt.rangeUnit, n.json().rows[0].metrics.refund_amt.rangeUnitCode], [null, null, null]);
    const mixed = withBounds({ refund_amt: { cell_type: 2, index_values: { value: cellOf(6), extra_value: { lower: cellOf(3, 100), upper: cellOf(4, 0.5) } } } });
    const x = await run(['compass', 'refund-rank', '--max-pages', '1'], fakeTransport(() => mixed));
    assert.equal(x.code, 1);
    assert.match(x.err, /\[SCHEMA_MISMATCH\].*bounds of a range carry different units/);
});

test('compass refund-products and refund-compose: a reason\'s tag_desc is its share as a number; other text is kept as description; another type is a changed answer', async () => {
    const tags = [
        { tag_name: 'impulse_purchase', tag_desc: '0.4375', tag_code: '' }, { tag_name: 'whole', tag_desc: '1', tag_code: '' }, { tag_name: 'zero', tag_desc: '0', tag_code: '' },
        { tag_name: 'words', tag_desc: '冲动消费', tag_code: '' }, { tag_name: 'signed', tag_desc: '-0.1', tag_code: '' }, { tag_name: 'empty', tag_desc: '', tag_code: '' }, { tag_name: 'no_desc', tag_code: '' },
    ];
    const expected = [
        { name: 'impulse_purchase', share: 0.4375, description: null }, { name: 'whole', share: 1, description: null }, { name: 'zero', share: 0, description: null },
        { name: 'words', share: null, description: '冲动消费' }, { name: 'signed', share: null, description: '-0.1' }, { name: 'empty', share: null, description: '' }, { name: 'no_desc', share: null, description: null },
    ];
    const p = await run(['compass', 'refund-products'], fakeTransport(() => productAnswer([productRow(1, { top_refund_reason_tags: { cell_type: 4, tags } })])));
    assert.equal(p.code, 0, p.err);
    assert.deepEqual(p.json().rows[0].topReasons, expected);
    const c = await run(['compass', 'refund-compose'], fakeTransport(() => composeAnswer([composeRow(1, { top_refund_reason_tags: { cell_type: 4, tags } })])));
    assert.equal(c.code, 0, c.err);
    assert.deepEqual(c.json().rows[0].topReasons, expected);
    const raw = await run(['compass', 'refund-products', '--raw'], fakeTransport(() => productAnswer([productRow(1, { top_refund_reason_tags: { cell_type: 4, tags } })])));
    assert.equal(raw.json().rows[0].cell_info.top_refund_reason_tags.tags[0].tag_desc, '0.4375', '--raw keeps the platform\'s own string');
    for (const bad of [0.5, { a: 1 }, ['0.5'], true]) {
        const answer = productAnswer([productRow(1, { top_refund_reason_tags: { cell_type: 4, tags: [{ tag_name: 'x', tag_desc: bad, tag_code: '' }] } })]);
        const r = await run(['compass', 'refund-products'], fakeTransport(() => answer));
        assert.equal(r.code, 1, JSON.stringify(bad));
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*tag_desc/, JSON.stringify(bad));
    }
});

test('compass refund-products, refund-compose and refund-rank: a descriptive field of the wrong type is SCHEMA_MISMATCH, not a silent null; null or absent is null', async () => {
    const productCases = {
        'product_name is a number': (p) => { p.product_name = 5; }, 'product_name is an object': (p) => { p.product_name = { a: 1 }; },
        'product_status is text': (p) => { p.product_status = '0'; }, 'product_audit_status is an object': (p) => { p.product_audit_status = {}; },
        'product_status is a boolean': (p) => { p.product_status = true; },
    };
    for (const [label, mutate] of Object.entries(productCases)) {
        const row = productRow(1);
        mutate(row.cell_info.product_info.product);
        const r = await run(['compass', 'refund-products'], fakeTransport(() => productAnswer([row])));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(r.out, '', label);
    }
    const composeCases = {
        'nick_name is a number': (a) => { a.nick_name = 5; }, 'short_id is a number': (a) => { a.short_id = 88; }, 'fans_cnt is text': (a) => { a.fans_cnt = '1234'; },
        'fans_cnt is an object': (a) => { a.fans_cnt = {}; },
    };
    for (const [label, mutate] of Object.entries(composeCases)) {
        const row = composeRow(1);
        mutate(row.cell_info.content_info.author);
        const r = await run(['compass', 'refund-compose'], fakeTransport(() => composeAnswer([row])));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    const rankCases = {
        'product_name is a number': (p) => { p.product_name = 5; }, 'shop is a list': (p) => { p.shop = []; }, 'shop is text': (p) => { p.shop = 'x'; },
        'shop_id is a number': (p) => { p.shop.shop_id = 9; }, 'shop_name is an object': (p) => { p.shop.shop_name = {}; },
        'sku_price_range is a number': (p) => { p.sku_price_range = 9; }, 'sku_min_price is text': (p) => { p.sku_min_price = '990'; },
        'sku_max_price is an object': (p) => { p.sku_max_price = {}; },
    };
    for (const [label, mutate] of Object.entries(rankCases)) {
        const row = rankRow(1);
        mutate(row.cell_info.product_info.product);
        const r = await run(['compass', 'refund-rank', '--max-pages', '1'], fakeTransport(() => rankAnswer([row], 1)));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    // null and absent are "the platform sent nothing": null, never a made-up value.
    const bare = productRow(1);
    Object.assign(bare.cell_info.product_info.product, { product_name: null, product_status: undefined });
    delete bare.cell_info.product_info.product.product_audit_status;
    const b = await run(['compass', 'refund-products'], fakeTransport(() => productAnswer([bare])));
    assert.equal(b.code, 0, b.err);
    assert.deepEqual([b.json().rows[0].name, b.json().rows[0].status, b.json().rows[0].auditStatus], [null, null, null]);
    const noShop = rankRow(1);
    noShop.cell_info.product_info.product.shop = null;
    delete noShop.cell_info.product_info.product.sku_min_price;
    const ns = await run(['compass', 'refund-rank', '--max-pages', '1'], fakeTransport(() => rankAnswer([noShop], 1)));
    assert.equal(ns.code, 0, ns.err);
    assert.deepEqual([ns.json().rows[0].shop, ns.json().rows[0].minPrice, ns.json().rows[0].maxPrice], [null, null, 1990]);
});

test('compass refund-trend: an --index that is a property name of every object (toString, constructor, __proto__) is a usage error, not a request', async () => {
    for (const index of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
        const box = fakeTransport(noSend);
        const r = await run(['compass', 'refund-trend', '--index', index], box);
        assert.equal(r.code, 2, index);
        assert.equal(box.sent.length + box.made, 0, index);
    }
});

// --- refund-trend ---------------------------------------------------------------------------------------------

test('compass refund-trend: the request is the page\'s; the daily trend and the time split come back as series', async () => {
    const box = fakeTransport(() => trendAnswer());
    const r = await run(['compass', 'refund-trend'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/trade/refund_analyse_v2/analyse_overview');
    assert.deepEqual(query(box.sent[0]), {
        ...PAGE_WINDOW, activity_id: '', is_activity: 'false', refund_time_type: '0', trend_index_name: 'refund_amt', refund_stage_type: '-1', content_type: '0', sale_type: '0',
    });
    const res = r.json();
    assert.deepEqual(res.window, PICKED_WINDOW, 'the window the page\'s picker gave: the four fields and the three that say where it came from');
    assert.equal(res.index, 'refund_amt');
    assert.deepEqual(res.trend.map((s) => [s.name, s.role, s.unit, s.points.length, s.points[0].label, s.points[6].label]),
        [['refund_amt', 'value', 'fen', 7, '09/22', '09/28'], ['refund_amt_last_value', 'lastValue', 'fen', 7, '09/22', '09/28']]);
    assert.equal(res.trend[0].points[6].value, 70);
    assert.equal(res.trend[1].points[0].value, 1);
    assert.deepEqual(res.timeDistribution.map((s) => [s.name, s.points.map((p) => [p.label, p.value])]), [['refund_amt', [['支付后30分钟内', 5], ['支付后1小时内', 8]]]]);
});

test('compass refund-trend: changed answers, empty series, refusals, usage errors and --raw', async () => {
    const empty = trendAnswer();
    empty.data.module_data.refund_time_distribution_chart.unify_chart_info.axis_data.refund_amt = [];
    const e = await run(['compass', 'refund-trend'], fakeTransport(() => empty));
    assert.equal(e.code, 0, e.err);
    assert.deepEqual(e.json().timeDistribution[0].points, []);

    const trend = (a) => a.data.module_data.refund_trend_chart.unify_chart_info;
    const dist = (a) => a.data.module_data.refund_time_distribution_chart.unify_chart_info;
    const cases = {
        'trend chart missing': (a) => { delete a.data.module_data.refund_trend_chart; },
        'distribution chart missing': (a) => { delete a.data.module_data.refund_time_distribution_chart; },
        'trend axis_data is a list': (a) => { trend(a).axis_data = []; },
        'trend series missing': (a) => { delete trend(a).axis_data.refund_amt; },
        'distribution series missing': (a) => { delete dist(a).axis_data.refund_amt; },
        'y is a string': (a) => { trend(a).axis_data.refund_amt[0].y = '1'; },
        'x_str missing': (a) => { delete dist(a).axis_data.refund_amt[0].x_str; },
        'axis_config missing': (a) => { delete trend(a).axis_config; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = trendAnswer();
        mutate(answer);
        const r = await run(['compass', 'refund-trend'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'refund-trend'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'refund-trend'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--index', 'refund_cnt'], ['--date', '2026-09-27']]) {
        const b = fakeTransport(noSend);
        assert.equal((await run(['compass', 'refund-trend', ...argv], b)).code, 2);
        assert.equal(b.sent.length + b.made, 0);
    }
    const answer = trendAnswer();
    assert.deepEqual((await run(['compass', 'refund-trend', '--raw'], fakeTransport(() => answer))).json().response, answer);
});

// --- refund-realtime ------------------------------------------------------------------------------------------

test('compass refund-realtime: the request is the page\'s (yesterday, date_type 20); the two cards become metrics', async () => {
    const box = fakeTransport(() => realtimeAnswer());
    const r = await run(['compass', 'refund-realtime'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/trade/refund_analyse_v2/real_time_overview');
    assert.deepEqual(query(box.sent[0]), { begin_date: '2026/09/28 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '20', activity_id: '' });
    const res = r.json();
    assert.deepEqual(res.window, { dateType: '20', dateTypeName: '近1天', begin: '2026-09-28', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'max_date' }, 'one day: the picker\'s last day with data (the configuration has no entry for 近1天)');
    assert.deepEqual([res.applyRefund.indicator, res.applyRefund.value, res.applyRefund.unit, res.applyRefund.changeRatio], ['refund_amt', 1200, 'fen', 0.5]);
    assert.deepEqual([res.realRefund.value, res.realRefund.unit, res.realRefund.changeRatio], [null, 'none', -0.2]);
});

test('compass refund-realtime: changed answers, refusals, usage errors and --raw', async () => {
    const cases = {
        'apply module missing': (a) => { delete a.data.module_data.apply_refund; },
        'real module missing': (a) => { delete a.data.module_data.real_refund; },
        'card data empty': (a) => { a.data.module_data.apply_refund.compass_general_multi_index_card_value.data = []; },
        'refund_amt missing': (a) => { delete a.data.module_data.real_refund.compass_general_multi_index_card_value.data[0].refund_amt; },
        'index_value missing': (a) => { delete a.data.module_data.apply_refund.compass_general_multi_index_card_value.data[0].refund_amt.index_value; },
        'value is a string': (a) => { a.data.module_data.apply_refund.compass_general_multi_index_card_value.data[0].refund_amt.index_value.value.value = '1'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = realtimeAnswer();
        mutate(answer);
        const r = await run(['compass', 'refund-realtime'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'refund-realtime'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'refund-realtime'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    const b = fakeTransport(noSend);
    assert.equal((await run(['compass', 'refund-realtime', '--date', '2026-09-27'], b)).code, 2);
    assert.equal(b.sent.length + b.made, 0);
    const answer = realtimeAnswer();
    assert.deepEqual((await run(['compass', 'refund-realtime', '--raw'], fakeTransport(() => answer))).json().response, answer);
});

// --- refund-direction -----------------------------------------------------------------------------------------

test('compass refund-direction: the request is the page\'s; codes stay codes; children are rows of the same shape', async () => {
    const box = fakeTransport(() => directionAnswer([directionRow('-1', 30, [directionRow('1', 10), directionRow('2', 20)]), directionRow('5', 3)]));
    const r = await run(['compass', 'refund-direction'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/trade/refund_analyse_v2/refund_direction/list');
    assert.deepEqual(query(box.sent[0]), {
        ...PAGE_WINDOW, activity_id: '', is_activity: 'false', refund_time_type: '0', refund_stage_type: '-1', page_size: '10', page_no: '1',
        sort_field: 'refund_ucnt', is_asc: 'false',
    });
    const res = r.json();
    assert.deepEqual([res.total, res.platformTotal, res.returned, res.complete], [2, 2, 2, true]);
    assert.deepEqual(res.rows.map((x) => x.destination), ['-1', '5']);
    assert.deepEqual(res.rows[0].children.map((c) => [c.destination, c.metrics.refund_ucnt.value]), [['1', 10], ['2', 20]]);
    assert.equal(res.rows[0].children[0].children, undefined, 'children do not nest further');
    assert.equal(res.rows[1].children, null);
    assert.deepEqual(res.rows[0].metrics.refund_ucnt, {
        value: 30, unit: 'count', unitCode: 5, lastValue: 29, change: 1, changeRatio: 0.1, share: 0.5, benchmark: null, benchmarkType: null, benchmarkName: null,
    });
});

test('compass refund-direction: a total of 0 next to rows does not end the read; the platform\'s number is still reported', async () => {
    const rows = [directionRow('-1', 30), directionRow('5', 3), directionRow('3', 1)];
    const box = fakeTransport((req) => { const p = Number(query(req).page_no); return directionAnswer(rows.slice((p - 1) * 2, p * 2), 0); });
    const r = await run(['compass', 'refund-direction', '--page-size', '2', '--max-pages', '10'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(box.sent.length, 2, 'page 1 was full, so the read went on although the total said 0; page 2 was short');
    assert.deepEqual([r.json().total, r.json().platformTotal, r.json().returned, r.json().complete], [null, 0, 3, true]);
    const empty = await run(['compass', 'refund-direction'], fakeTransport(() => directionAnswer([], 0)));
    assert.deepEqual([empty.code, empty.json().rows, empty.json().total, empty.json().platformTotal, empty.json().complete], [0, [], 0, 0, true]);
});

test('compass refund-direction: changed answers, paging caps, refusals, usage errors and --raw', async () => {
    const table = (a) => a.data.module_data.refund_direction_table.compass_general_table_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.refund_direction_table; },
        'data missing': (a) => { delete table(a).data; },
        'row without a destination': (a) => { delete table(a).data[1].cell_info.refund_destination_type; },
        'children is not a list': (a) => { table(a).data[1].children = 5; },
        'a child has no cell_info': (a) => { delete table(a).data[0].children[0].cell_info; },
        'total is text': (a) => { table(a).page_result.total = 'x'; },
        'a metric is a string': (a) => { table(a).data[0].cell_info.refund_ucnt.index_values.value.value = '30'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = directionAnswer([directionRow('-1', 30, [directionRow('1', 10)]), directionRow('5', 3)]);
        mutate(answer);
        const r = await run(['compass', 'refund-direction'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    const many = fakeTransport((req) => directionAnswer([directionRow(`c${query(req).page_no}a`, 1), directionRow(`c${query(req).page_no}b`, 1)], 0));
    const capped = await run(['compass', 'refund-direction', '--page-size', '2', '--max-pages', '2'], many);
    assert.equal(many.sent.length, 2);
    assert.deepEqual([capped.json().returned, capped.json().complete], [4, false]);
    assert.equal((await run(['compass', 'refund-direction'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'refund-direction'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--page-size', '11'], ['--page-size', '21'], ['--sort', 'refund_ucnt'], ['--date', '2026-09-27']]) {
        const b = fakeTransport(noSend);
        assert.equal((await run(['compass', 'refund-direction', ...argv], b)).code, 2, argv.join(' '));
        assert.equal(b.sent.length + b.made, 0);
    }
    const rows = [directionRow('-1', 30, [directionRow('1', 10)])];
    const raw = await run(['compass', 'refund-direction', '--raw'], fakeTransport(() => directionAnswer(rows)));
    assert.deepEqual(raw.json().rows, rows);
});

// --- refund-compose -------------------------------------------------------------------------------------------

test('compass refund-compose: the request is the page\'s (live accounts); a row is an account with named metrics', async () => {
    const box = fakeTransport(() => composeAnswer([composeRow(1), composeRow(2)]));
    const r = await run(['compass', 'refund-compose'], box);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(box.sent[0].url).pathname, '/compass_api/shop/trade/refund_analyse_v2/compose_list');
    assert.deepEqual(query(box.sent[0]), {
        ...PAGE_WINDOW, activity_id: '', is_activity: 'false', refund_time_type: '0', page_no: '1', page_size: '5', refund_stage_type: '-1', sale_type: '0',
        content_type: '1', dimension: '0', search_param: '', index_selected: FIVE, sort_field: '', is_asc: 'false', needShowV1ExtraCol: 'true',
    });
    const res = r.json();
    assert.deepEqual(res.filters, {
        refundTimeType: 0, refundTimeTypeName: 'Pay', refundStageType: -1, refundStageTypeName: 'All', saleType: 0,
        contentType: 1, contentName: '直播', dimension: 0, dimensionName: 'dimension_account',
    });
    assert.deepEqual([res.total, res.returned, res.complete], [2, 2, true]);
    const row = res.rows[0];
    assert.deepEqual([row.authorId, row.nickName, row.shortId, row.fansCount, row.authorType], ['20000000001', '测试账号1', '881', 1234, 'bring_goods']);
    assert.deepEqual(Object.keys(row.metrics), FIVE.split(','));
    assert.deepEqual([row.metrics.refund_amt.value, row.metrics.refund_amt.unit, row.metrics.refund_amt_rate.unit, row.metrics.pay_cnt.unit], [4000, 'fen', 'ratio', 'count']);
    assert.equal(row.refundTags, null, 'a tag cell without tags is null');
    assert.deepEqual(row.topReasons, [{ name: 'less_coupon', share: 0.4, description: null }]);
    assert.doesNotMatch(r.out, /example\.invalid/);
});

test('compass refund-compose: empty, paging, changed answers, refusals, usage errors and --raw', async () => {
    const empty = await run(['compass', 'refund-compose'], fakeTransport(() => composeAnswer([], 0)));
    assert.deepEqual([empty.code, empty.json().rows, empty.json().total, empty.json().complete], [0, [], 0, true]);
    const all = [1, 2, 3].map((n) => composeRow(n));
    const box = fakeTransport((req) => { const p = Number(query(req).page_no); const s = Number(query(req).page_size); return composeAnswer(all.slice((p - 1) * s, p * s), 3); });
    const paged = await run(['compass', 'refund-compose', '--page-size', '2', '--max-pages', '10'], box);
    assert.equal(box.sent.length, 2);
    assert.deepEqual([paged.json().returned, paged.json().complete], [3, true]);

    const table = (a) => a.data.module_data.search_shop_rank.compass_general_table_value;
    const cases = {
        'module missing': (a) => { delete a.data.module_data.search_shop_rank; },
        'data missing': (a) => { delete table(a).data; },
        'row without an author': (a) => { delete table(a).data[0].cell_info.content_info.author; },
        'author without an id': (a) => { delete table(a).data[0].cell_info.content_info.author.author_id; },
        'total is text': (a) => { table(a).page_result.total = 'x'; },
        'a metric is a string': (a) => { table(a).data[0].cell_info.refund_amt.index_values.value.value = '1'; },
        'tags is not a list': (a) => { table(a).data[0].cell_info.top_refund_reason_tags.tags = 'x'; },
    };
    for (const [label, mutate] of Object.entries(cases)) {
        const answer = composeAnswer([composeRow(1)]);
        mutate(answer);
        const r = await run(['compass', 'refund-compose'], fakeTransport(() => answer));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    }
    assert.equal((await run(['compass', 'refund-compose'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })))).code, 1);
    assert.equal((await run(['compass', 'refund-compose'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    for (const argv of [['--content-type', '2'], ['--dimension', '1'], ['--search-param', 'x'], ['--page-size', '6'], ['--page-size', '21']]) {
        const b = fakeTransport(noSend);
        assert.equal((await run(['compass', 'refund-compose', ...argv], b)).code, 2, argv.join(' '));
        assert.equal(b.sent.length + b.made, 0);
    }
    const rows = [composeRow(1)];
    assert.deepEqual((await run(['compass', 'refund-compose', '--raw'], fakeTransport(() => composeAnswer(rows)))).json().rows, rows);
});

// --- paging matrix for every table command ---------------------------------------------------------------------

test('every refund table command pages the same way: pages, short last page, --limit, --max-pages, and a page that repeats the first row', async () => {
    const seven = (make) => Array.from({ length: 7 }, (_, i) => make(i + 1));
    const kinds = {
        'refund-carriers': { rows: seven((n) => carrierRow(`载体${n}`, 100 - n)), answer: (rows) => carrierAnswer(rows), total: false },
        'refund-rank': { rows: seven((n) => rankRow(n)), answer: (rows) => rankAnswer(rows, 7), total: true },
        'refund-direction': { rows: seven((n) => directionRow(`c${n}`, 10 - n)), answer: (rows) => directionAnswer(rows, 7), total: true },
        'refund-compose': { rows: seven((n) => composeRow(n)), answer: (rows) => composeAnswer(rows, 7), total: true },
        'refund-products': { rows: seven((n) => productRow(n)), answer: (rows) => productAnswer(rows, 7), total: true },
    };
    for (const [name, kind] of Object.entries(kinds)) {
        const pager = () => fakeTransport((req) => {
            const p = Number(query(req).page_no);
            const size = Number(query(req).page_size);
            return kind.answer(kind.rows.slice((p - 1) * size, p * size));
        });
        const whole = pager();
        const all = await run(['compass', name, '--page-size', '3', '--max-pages', '10'], whole);
        assert.equal(all.code, 0, `${name}: ${all.err}`);
        assert.equal(all.json().returned, 7, name);
        assert.equal(all.json().complete, true, name);
        assert.equal(all.json().pages, 3, `${name}: 3 + 3 + 1, the last page is short`);
        assert.equal(whole.sent.length, 3, name);

        const limited = pager();
        const lim = await run(['compass', name, '--page-size', '3', '--limit', '4'], limited);
        assert.equal(limited.sent.length, 2, `${name}: --limit 4 with pages of 3 needs two requests`);
        assert.deepEqual([lim.json().returned, lim.json().complete], [4, false], name);

        const capped = pager();
        const cap = await run(['compass', name, '--page-size', '3', '--max-pages', '1'], capped);
        assert.equal(capped.sent.length, 1, name);
        assert.deepEqual([cap.json().returned, cap.json().complete, cap.json().pages], [3, false, 1], name);

        const same = fakeTransport(() => kind.answer(kind.rows.slice(0, 3)));
        const rep = await run(['compass', name, '--page-size', '3', '--max-pages', '10'], same);
        assert.equal(rep.code, 1, `${name}: a listing that ignores page_no is a failure`);
        assert.match(rep.err, /\[SCHEMA_MISMATCH\].*opens with the same first row as page 1/, name);
        assert.equal(rep.out, '', name);
        assert.equal(same.sent.length, 2, `${name}: it stops at the first repeated page`);
    }
});

// A card answer is one item whose entries basic_meta lists: every card seen (13 of them, 2026-09-28) held exactly one item and
// the same names in both places. Anything else is a changed answer, never "no entries".
const cardsIn = (answer) => Object.values(answer.data.module_data).map((m) => m.compass_general_multi_index_card_value).filter(Boolean);
const firstKey = (c) => Object.keys(c.data[0])[0];
const CARD_CONTRACT = {
    'an empty card item (data: [{}])': (c) => { c.data = [{}]; },
    'a card with nothing in it (data: [{}] and basic_meta: [])': (c) => { c.data = [{}]; c.basic_meta = []; },
    'a second card item': (c) => { c.data.push(structuredClone(c.data[0])); },
    'an entry dropped from the item (basic_meta still lists it)': (c) => { delete c.data[0][firstKey(c)]; },
    'an entry the basic_meta does not list': (c) => { c.data[0].unlisted_entry = structuredClone(c.data[0][firstKey(c)]); },
    'basic_meta missing': (c) => { delete c.basic_meta; },
    'basic_meta is an object': (c) => { c.basic_meta = {}; },
    'a basic_meta entry without index_name': (c) => { delete c.basic_meta[0].index_name; },
    'a name listed twice in basic_meta': (c) => { c.basic_meta.push({ ...c.basic_meta[0] }); },
};

test('the refund card commands: an empty card item, a second item, or a basic_meta that disagrees with the item is SCHEMA_MISMATCH, not an empty or partial result', async () => {
    const cards = { 'refund-breakdown': () => carrierIndexAnswer(CARRIER_INDEX), 'refund-realtime': () => realtimeAnswer() };
    for (const [name, build] of Object.entries(cards)) {
        const count = cardsIn(build()).length;
        for (let which = 0; which < count; which += 1) {
            for (const [label, mutate] of Object.entries(CARD_CONTRACT)) {
                const answer = build();
                mutate(cardsIn(answer)[which]);
                const box = fakeTransport(() => answer);
                const r = await run(['compass', name], box);
                assert.equal(r.code, 1, `${name} card ${which}: ${label}`);
                assert.match(r.err, /\[SCHEMA_MISMATCH\]/, `${name} card ${which}: ${label}`);
                assert.equal(r.out, '', `${name} card ${which}: ${label}: nothing is printed as a result`);
                assert.equal(box.sent.length, 1, `${name} card ${which}: ${label}: one request, no retry`);
            }
        }
        assert.equal((await run(['compass', name], fakeTransport(() => build()))).code, 0, `${name}: the unmutated answer is fine`);
    }
});

test('every refund table command: a bare run is one request (the page\'s first view, at the page\'s own size); more only when --max-pages or --limit asks', async () => {
    const kinds = {
        'refund-products': { size: 5, answer: (n) => productAnswer(Array.from({ length: 5 }, (_, i) => productRow(n * 10 + i)), 999) },
        'refund-carriers': { size: 10, answer: (n) => carrierAnswer(Array.from({ length: 10 }, (_, i) => carrierRow(`载体${n}-${i}`, 5))) },
        'refund-rank': { size: 5, answer: (n) => rankAnswer(Array.from({ length: 5 }, (_, i) => rankRow(n * 10 + i)), 200) },
        'refund-direction': { size: 10, answer: (n) => directionAnswer(Array.from({ length: 10 }, (_, i) => directionRow(`c${n}-${i}`, 5)), 999) },
        'refund-compose': { size: 5, answer: (n) => composeAnswer(Array.from({ length: 5 }, (_, i) => composeRow(n * 10 + i)), 999) },
    };
    for (const [name, kind] of Object.entries(kinds)) {
        const bare = fakeTransport((req) => kind.answer(Number(query(req).page_no)));
        const r = await run(['compass', name], bare);
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(bare.sent.length, 1, `${name}: one request`);
        assert.equal(query(bare.sent[0]).page_size, String(kind.size), `${name}: the page's own size`);
        assert.deepEqual([r.json().returned, r.json().complete, r.json().pages], [kind.size, false, 1], `${name}: complete false says the table goes on`);

        const three = fakeTransport((req) => kind.answer(Number(query(req).page_no)));
        await run(['compass', name, '--max-pages', '3'], three);
        assert.deepEqual(three.sent.map((q) => query(q).page_no), ['1', '2', '3'], name);

        const limited = fakeTransport((req) => kind.answer(Number(query(req).page_no)));
        const lim = await run(['compass', name, '--limit', String(kind.size + 1)], limited);
        assert.equal(limited.sent.length, 2, `${name}: --limit asks for as many requests as it needs`);
        assert.deepEqual([lim.json().returned, lim.json().complete], [kind.size + 1, false], name);

        const bigger = fakeTransport(noSend);
        const big = await run(['compass', name, '--page-size', String(kind.size + 1)], bigger);
        assert.equal(big.code, 2, `${name}: a page larger than the page's own is a usage error`);
        assert.match(big.err, new RegExp(`at most ${kind.size}`), name);
        assert.equal(bigger.sent.length + bigger.made, 0, name);
    }
});

// --- over HTTP --------------------------------------------------------------------------------------------------

test('the refund table commands over HTTP: the same requests through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    const names = ['refund-products', 'refund-carriers', 'refund-breakdown', 'refund-rank', 'refund-trend', 'refund-realtime', 'refund-direction', 'refund-compose'];
    const answers = {
        product_rank_list: productAnswer([productRow(1)]), carrier_list: carrierAnswer([carrierRow('直播', 1)]), carrier_index: carrierIndexAnswer(CARRIER_INDEX),
        rank_list: rankAnswer([rankRow(1)], 1), analyse_overview: trendAnswer(), real_time_overview: realtimeAnswer(), list: directionAnswer([directionRow('-1', 1)]),
        compose_list: composeAnswer([composeRow(1)]),
    };
    // every command reads its page's date configuration first (withPickerFetch answers it)
    const fetch = fakeFetch(withPickerFetch(({ url }) => answers[url.pathname.split('/').pop()]));
    const extra = { commands: COMMANDS, now: NOW };
    for (const name of names) {
        const r = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch, extra });
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(r.json().transport.kind, 'http');
        assert.equal(r.json().transport.platformRequests, 2, `${name}: the configuration read is one request more than the data request alone`);
        assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE/);
    }
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname.replace('/compass_api/shop/trade/refund_analyse_v2/', '').replace('/compass_api/config_center/', '')}`), [
        'GET data_range_v2', 'GET product_rank_list', 'GET data_range_v2', 'GET carrier_list', 'GET data_range_v2', 'GET carrier_index', 'GET data_range_v2', 'GET rank_list',
        'GET data_range_v2', 'GET analyse_overview', 'GET data_range_v2', 'GET real_time_overview', 'GET data_range_v2', 'GET refund_direction/list', 'GET data_range_v2', 'GET compose_list',
    ], 'each command\'s configuration first, then its request');
    const calls = dataCalls(fetch);
    assert.equal(new URL(calls[0].url).searchParams.get('index_selected'), FIVE);
    assert.equal(new URL(calls[3].url).searchParams.get('price_bin'), '不限');
    assert.match(calls[0].headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
    assert.equal(new URL(calls[0].url).origin, 'https://compass.jinritemai.com');
    for (const name of names) {
        const empty = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
        const r = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: empty, extra });
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/, name);
        assert.equal(dataCalls(empty).length, 1, `${name}: the configuration, then exactly one data request, no retry`);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

// --- every table command reads its page's date picker first ---------------------------------------------------------------------------------------------------------
// The 退款分析 page (/shop/refund-analysis) asks GET /compass_api/config_center/data_range_v2 ONCE, with data_type shop_trade_refund_analysis_v2 and NO path, and with the headers x-e2e-platform: compass
// and Agw-Js-Conv: str (capture refund.json, 2026-09-28, record 76; the header NAMES of that request were checked in the capture), before any of its data requests: analyse 95, analyse_overview 96,
// carrier_index 97, compose_graphic 98, refund_direction/graphic 99, reason_compose_list 111, carrier_list 112, rank_list 113, product_rank_list 114, compose_list 115, refund_direction/list 116 - all
// with date_type 21 and the same window - and real_time_overview at 90 with date_type 20 and one day. The page code builds every module's query from the picker's value (shop_refund-analysis.4cee9838.js:
// the picker bizType shop_trade_refund_analysis_v2 @292258, `Y(deps)` @13149 spreading date_value, the modules at @96180 (carrier_index), @254034 (carrier_list), @246309 (rank_list), @265487 (compose_list),
// @279128 (analyse_overview), @294568 (product_rank_list), @139682 (refund_direction/list), and the real-time card @270496, which takes the one day max_date of the picker's configuration for 近1天).

const REFUND_PICKER = { biz: 'shop_trade_refund_analysis_v2', path: null, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] };
/** The first request of each command as it was sent before the configuration was read (captured from the unconverted commands with the tests' clock, 2026-09-29 10:00 Beijing). */
const URL_BEFORE = {
    'refund-products': 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/product_rank_list?refund_time_type=0&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&sale_type=0&page_no=1&page_size=5&content_type=0&refund_stage_type=-1&index_selected=refund_amt_rate%2Crefund_amt%2Cpay_amt%2Crefund_cnt%2Cpay_cnt',
    'refund-carriers': 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/carrier_list?refund_time_type=0&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&refund_stage_type=-1&content_type=0&sale_type=0&sort_field=&is_asc=false&page_no=1&page_size=10',
    'refund-breakdown': 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/carrier_index?refund_time_type=0&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&prod_id=&refund_stage_type=-1',
    'refund-rank': 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/rank_list?refund_time_type=0&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&rank_type=2&sort_field=&is_asc=false&page_no=1&page_size=5&price_bin=%E4%B8%8D%E9%99%90',
    'refund-trend': 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/analyse_overview?refund_time_type=0&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&trend_index_name=refund_amt&refund_stage_type=-1&content_type=0&sale_type=0',
    'refund-realtime': 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/real_time_overview?begin_date=2026%2F09%2F28+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=20&activity_id=',
    'refund-direction': 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/refund_direction/list?refund_time_type=0&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&refund_stage_type=-1&page_size=10&page_no=1&sort_field=refund_ucnt&is_asc=false',
    'refund-compose': 'https://compass.jinritemai.com/compass_api/shop/trade/refund_analyse_v2/compose_list?refund_time_type=0&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&page_no=1&page_size=5&refund_stage_type=-1&sale_type=0&content_type=1&dimension=0&search_param=&index_selected=refund_amt_rate%2Crefund_amt%2Cpay_amt%2Crefund_cnt%2Cpay_cnt&sort_field=&is_asc=false&needShowV1ExtraCol=true',
};
const TABLES = [
    { name: 'refund-products', mod: refundProducts, label: '罗盘退款商品', answer: () => productAnswer([productRow(1), productRow(2)]) },
    { name: 'refund-carriers', mod: refundCarriers, label: '罗盘退款载体', answer: () => carrierAnswer([carrierRow('直播', 700), carrierRow('商品卡', 200)]) },
    { name: 'refund-breakdown', mod: refundBreakdown, label: '罗盘退款构成', answer: () => carrierIndexAnswer(CARRIER_INDEX) },
    { name: 'refund-rank', mod: refundRank, label: '罗盘低退款商品', answer: () => rankAnswer([rankRow(1), rankRow(2)], 200) },
    { name: 'refund-trend', mod: refundTrend, label: '罗盘退款趋势', answer: () => trendAnswer() },
    { name: 'refund-realtime', mod: refundRealtime, label: '罗盘退款概览', kind: 'yesterday', answer: () => realtimeAnswer() },
    { name: 'refund-direction', mod: refundDirection, label: '罗盘退款去向', answer: () => directionAnswer([directionRow('-1', 30), directionRow('5', 3)]) },
    { name: 'refund-compose', mod: refundCompose, label: '罗盘退款构成', answer: () => composeAnswer([composeRow(1), composeRow(2)]) },
];

for (const c of TABLES) {
    windowSuite({
        name: `compass ${c.name}`, label: c.label, picker: REFUND_PICKER, kind: c.kind ?? 'last7', urlBefore: URL_BEFORE[c.name],
        go: (argv, fake) => run(['compass', c.name, ...argv], fake), fakeOf: (handler, opts) => fakeTransport(handler, opts), ok: c.answer, shape: productAnswer([productRow(1)]),
    });

    test(`compass ${c.name}: names its page's date picker (data_type alone, with the two headers the page's request carried), and the help says what the window is, what was seen live and what was not`, () => {
        assert.deepEqual(c.mod.PICKER, { biz: 'shop_trade_refund_analysis_v2', path: null, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] });
        assert.equal(Object.isFrozen(c.mod.PICKER), true);
        const h = c.mod.help;
        assert.match(h, /shop_trade_refund_analysis_v2/);
        assert.match(h, /data_range_v2/);
        assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
        assert.match(h, /latestDate/);
        assert.match(h, /endsYesterday/);
        assert.match(h, /compass date-windows --biz shop_trade_refund_analysis_v2/);
        assert.match(h, /Seen live \(no arguments, page transport, read only\): .*03:48 and again at 04:06 on 2026-10-10/s);
        assert.match(h, /Not verified: .*other days than those runs/s);
        if (c.name !== 'refund-realtime') assert.doesNotMatch(h, /the 7 days ending yesterday \(Beijing time\)/, 'no longer says the window is the clock\'s yesterday');
        else assert.doesNotMatch(h, /yesterday \(Beijing time\) — the page asks for yesterday/, 'no longer says the day is the clock\'s yesterday');
    });

    test(`compass ${c.name}: a usage error reads nothing - not even the configuration; --raw reads the configuration once and keeps the answer as sent`, async () => {
        const none = fakeTransport(noSend);
        const usage = await run(['compass', c.name, '--date', '2026-09-27'], none);
        assert.equal(usage.code, 2);
        assert.deepEqual([none.order.length, none.made], [0, 0]);
        const answer = c.answer();
        const raw = fakeTransport(() => answer, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await run(['compass', c.name, '--raw'], raw);
        assert.equal(r.code, 0, r.err);
        assert.equal(raw.configs.length, 1);
        assert.equal(pathsOf(raw.order)[0], RANGE);
        if (c.name === 'refund-breakdown' || c.name === 'refund-realtime' || c.name === 'refund-trend') assert.deepEqual(r.json().response, answer);
        else assert.ok(Array.isArray(r.json().rows));
        assert.equal(r.json().window.end, LATEST_EARLY);
        assert.equal(r.err, expectedNote(c.label, c.kind ?? 'last7'));
    });

    test(`compass ${c.name} over HTTP: the configuration is read first through fetch in the picker's form (data_type alone, with x-e2e-platform and Agw-Js-Conv), then the request with the picker's window; a wall on the configuration ends the run after that one request`, async () => {
        const file = sessionAt(['compass']);
        const extra = { commands: COMMANDS, now: NOW };
        const early = fakeFetch(withPickerFetch(() => c.answer(), () => pickerConfig({ latest: LATEST_EARLY })));
        const r = await runHttp(['compass', c.name, '--transport', 'http', '--session-file', file], { fetch: early, extra });
        assert.equal(r.code, 0, r.err);
        const [first, second] = early.calls;
        assert.equal(new URL(first.url).pathname, RANGE);
        assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'shop_trade_refund_analysis_v2']], 'data_type alone');
        const sent = Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]));
        assert.deepEqual([sent['agw-js-conv'], sent['x-e2e-platform']], ['str', 'compass']);
        assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
        assert.equal(r.json().window.endsYesterday, false);
        assert.equal(r.json().transport.platformRequests, 2);
        const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
        const w = await runHttp(['compass', c.name, '--transport', 'http', '--session-file', file], { fetch: wall, extra });
        assert.equal(w.code, 76, w.err);
        assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
    });
}

test('every refund table command that pages reads the configuration ONCE for the whole table, then every page carries the same window, and the note is one', async () => {
    const seven = (make) => Array.from({ length: 7 }, (_, i) => make(i + 1));
    const kinds = {
        'refund-carriers': { rows: seven((n) => carrierRow(`载体${n}`, 100 - n)), answer: (rows) => carrierAnswer(rows), label: '罗盘退款载体' },
        'refund-rank': { rows: seven((n) => rankRow(n)), answer: (rows) => rankAnswer(rows, 7), label: '罗盘低退款商品' },
        'refund-direction': { rows: seven((n) => directionRow(`c${n}`, 10 - n)), answer: (rows) => directionAnswer(rows, 7), label: '罗盘退款去向' },
        'refund-compose': { rows: seven((n) => composeRow(n)), answer: (rows) => composeAnswer(rows, 7), label: '罗盘退款构成' },
        'refund-products': { rows: seven((n) => productRow(n)), answer: (rows) => productAnswer(rows, 7), label: '罗盘退款商品' },
    };
    for (const [name, kind] of Object.entries(kinds)) {
        const box = fakeTransport((req) => {
            const p = Number(query(req).page_no);
            const size = Number(query(req).page_size);
            return kind.answer(kind.rows.slice((p - 1) * size, p * size));
        }, { config: pickerConfig({ latest: LATEST_EARLY }) });
        const r = await run(['compass', name, '--page-size', '3', '--max-pages', '10'], box);
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(box.configs.length, 1, `${name}: one read of the configuration for the whole table`);
        assert.equal(pathsOf(box.order)[0], RANGE, name);
        assert.equal(box.sent.length, 3, name);
        assert.deepEqual([...new Set(box.sent.map((q) => `${query(q).begin_date}..${query(q).end_date}`))], ['2026/09/21 00:00:00..2026/09/27 00:00:00'], `${name}: every page carries the same window`);
        assert.equal(r.err, expectedNote(kind.label, 'last7'), `${name}: the note is one, not one per page`);
    }
});
