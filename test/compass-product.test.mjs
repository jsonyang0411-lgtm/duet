import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as productList from '../src/commands/compass/product-list.mjs';
import { productRow } from '../src/commands/compass/product-list.mjs';
import * as cardList from '../src/commands/compass/card-list.mjs';
import { cardRow } from '../src/commands/compass/card-list.mjs';
import * as flowOverview from '../src/commands/compass/product-flow-overview.mjs';
import * as flowFunnel from '../src/commands/compass/product-flow-funnel.mjs';
import * as flowSources from '../src/commands/compass/product-flow-sources.mjs';
import * as flowConversion from '../src/commands/compass/product-flow-conversion.mjs';
import { groupNumber, nestedMetric } from '../src/commands/compass/market-common.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';
import { RANGE as RANGE_PATH, configAnswer, withRange } from './compass-product-list-fixtures.mjs';
import {
    LATEST_EARLY, LATEST_YESTERDAY, assertConfigRequest, configFailures, dataCalls, pathsOf, pickerConfig, withPickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';

// The platform is a stand-in. Every id, name and figure below is made up; the shapes are the ones the 2026-09-28 page
// captures showed (page 1 of each list only).
const COMMANDS = {
    compass: {
        'product-list': productList, 'card-list': cardList, 'product-flow-overview': flowOverview, 'product-flow-funnel': flowFunnel,
        'product-flow-sources': flowSources, 'product-flow-conversion': flowConversion,
    },
};
// 2026-09-29 10:00 Beijing time: the page's 近7天 window is then 2026-09-22 … 2026-09-28.
const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');

/** A recording transport: `sent` holds the requests, `box` counts the transports opened (made) and closed. */
function fakeTransport(handler) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    return {
        sent, box,
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { box.closed += 1; },
            };
        },
    };
}

/**
 * Runs one command. Every run also checks the transport's lifecycle: whatever the outcome (a result, SCHEMA_MISMATCH, a platform
 * refusal, a login answer) every transport the run opened is closed again, and a usage error (exit 2) opened none — a bad option
 * must not open a background tab.
 */
async function run(argv, fake) {
    const out = [];
    const err = [];
    if (fake) fake.stderrNow = () => err.join(''); // what the run has written to stderr so far, for a handler that is asked a question
    const madeBefore = fake?.box.made ?? 0;
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make,
        commands: COMMANDS, now: NOW,
    });
    if (fake) {
        const label = argv.slice(1).join(' ');
        assert.equal(fake.box.closed, fake.box.made, `every transport a run opens is closed again (${label})`);
        if (code === 2) assert.equal(fake.box.made, madeBefore, `a usage error opens no transport (${label})`);
    }
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const q = (req) => Object.fromEntries(new URL(req.url).searchParams);

/**
 * The standard tests of one paged list command (no category): a legit empty answer, a changed answer, refusals and a login
 * answer, usage errors that send nothing, --raw, paging, and every projected metric cell required on every row. `cfg`: name,
 * answer(rows, total, page, size), rowOf(n, over), damage (name → damaging function), pageSize, indexes (the projected metric
 * columns, each a nested <name>.<name>_index_values.index_values cell of a row's cell_info).
 */
function listSuite(cfg) {
    const base = ['compass', cfg.name];
    // a command that reads the page's date configuration first gets it answered; the list's own requests are told apart from it. cfg.dateConfig (product-list, which came first): the handler answers it
    // and it stays in `sent`; cfg.picker (card-list, the picker-window.mjs way): the stand-in answers it, `sent` keeps the list's own requests and `order` lists every request.
    const ft = (handler) => (cfg.picker
        ? withPickerConfig(fakeTransport(handler))
        : fakeTransport(cfg.dateConfig ? (req, n) => (new URL(req.url).pathname === RANGE_PATH ? configAnswer() : handler(req, n)) : handler));
    const listed = (fake) => fake.sent.filter((x) => new URL(x.url).pathname !== RANGE_PATH);
    const transport = (total) => ft((req) => {
        const query = q(req);
        const size = Number(query.page_size);
        const page = Number(query.page_no);
        const rows = [];
        for (let i = (page - 1) * size + 1; i <= Math.min(total, page * size); i += 1) rows.push(cfg.rowOf(i));
        return cfg.answer(rows, total, page, size);
    });

    test(`${cfg.name}: a legit empty list is complete and empty`, async () => {
        const r = await run(base, ft(() => cfg.answer([], 0)));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().rows, []);
        assert.equal(r.json().total, 0);
        assert.equal(r.json().complete, true);
    });

    test(`${cfg.name}: a changed answer is SCHEMA_MISMATCH, never an empty list`, async () => {
        for (const [name, damage] of Object.entries(cfg.damage)) {
            const a = JSON.parse(JSON.stringify(cfg.answer([cfg.rowOf(1)], 1)));
            damage(a);
            const r = await run(base, ft(() => a));
            assert.equal(r.code, 1, name);
            assert.match(r.err, /SCHEMA_MISMATCH/, name);
            assert.equal(r.out, '', `${name}: nothing is printed as a result`);
        }
    });

    test(`${cfg.name}: a row that lacks one of its metric cells is SCHEMA_MISMATCH (deleted, empty, without index_values), never a row of null metrics`, async () => {
        for (const m of cfg.indexes) {
            for (const [form, damage] of Object.entries({
                deleted: (cells) => { delete cells[m]; },
                null: (cells) => { cells[m] = null; },
                'an empty object': (cells) => { cells[m] = {}; },
                'without its index_values': (cells) => { const inner = Object.keys(cells[m]).find((k) => k.endsWith('_index_values')); delete cells[m][inner].index_values; },
                'index_values is text': (cells) => { const inner = Object.keys(cells[m]).find((k) => k.endsWith('_index_values')); cells[m][inner].index_values = 'x'; },
            })) {
                const a = JSON.parse(JSON.stringify(cfg.answer([cfg.rowOf(1), cfg.rowOf(2)], 2)));
                damage(a.data[1].cell_info);
                const r = await run(base, ft(() => a));
                assert.equal(r.code, 1, `${m} ${form}`);
                assert.match(r.err, new RegExp(`SCHEMA_MISMATCH.*row 1 of "data" has no "${m}" cell`), `${m} ${form}`);
                assert.equal(r.out, '', `${m} ${form}: nothing is printed as a result`);
            }
        }
    });

    test(`${cfg.name}: a first page with no rows while the platform counts some is SCHEMA_MISMATCH, not an empty list; a later empty page ends the read incomplete`, async () => {
        const r = await run(base, ft(() => cfg.answer([], 4711)));
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH.*page 1 carries no rows although "total" counts 4711/);
        assert.equal(r.out, '');
        const dry = ft((req) => cfg.answer(Number(q(req).page_no) === 1 ? [cfg.rowOf(1), cfg.rowOf(2)] : [], 99));
        const e = await run([...base, '--page-size', '2', '--max-pages', '9'], dry);
        assert.equal(e.code, 0, e.err);
        assert.equal(e.json().returned, 2);
        assert.equal(e.json().total, 99);
        assert.equal(e.json().complete, false);
    });

    test(`${cfg.name}: refusals and a login answer pass through, usage errors send nothing, --raw keeps the rows`, async () => {
        const refused = await run(base, ft(() => ({ st: 100704, msg: '服务器错误' })));
        assert.equal(refused.code, 1);
        assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
        assert.equal((await run(base, ft(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
        const none = ft(() => { throw new Error('must not send'); });
        for (const argv of [['--page-size', String(cfg.pageSize + 1)], ['--page-size', '0'], ['--date', '2026-09-27'], ['--limit', 'x'], ['--key-word', 'x'], ['--category-id', '1'], ['--transport', 'nope']]) {
            assert.equal((await run([...base, ...argv], none)).code, 2, argv.join(' '));
        }
        assert.equal(none.sent.length, 0);
        const row = cfg.rowOf(1);
        const raw = await run([...base, '--raw'], ft(() => cfg.answer([row], 1)));
        assert.equal(raw.code, 0, raw.err);
        assert.deepEqual(raw.json().rows, [row]);
    });

    test(`${cfg.name}: paging — pages, the cap, --limit, the one-page default, a repeated first row, a duplicate id`, async () => {
        const all = transport(5);
        const r = await run([...base, '--page-size', '2', '--max-pages', '9'], all);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(listed(all).map((x) => q(x).page_no), ['1', '2', '3']);
        assert.equal(r.json().returned, 5);
        assert.equal(r.json().complete, true);
        const capped = transport(5);
        const c = await run([...base, '--page-size', '2', '--max-pages', '2'], capped);
        assert.equal(c.json().returned, 4);
        assert.equal(c.json().complete, false);
        const dflt = transport(500);
        const d = await run(base, dflt);
        assert.equal(listed(dflt).length, 1, 'conservative default: the first page only');
        assert.equal(d.json().returned, cfg.pageSize);
        assert.equal(d.json().complete, false);
        const limited = transport(500);
        const l = await run([...base, '--page-size', '2', '--limit', '3'], limited);
        assert.equal(listed(limited).length, 2);
        assert.equal(l.json().returned, 3);
        const again = ft(() => cfg.answer([cfg.rowOf(1), cfg.rowOf(2)], 9));
        const rep = await run([...base, '--page-size', '2', '--max-pages', '3'], again);
        assert.equal(rep.code, 1);
        assert.match(rep.err, /SCHEMA_MISMATCH.*same first row as page 1/);
        const shifted = ft((req) => cfg.answer(Number(q(req).page_no) === 1 ? [cfg.rowOf(1), cfg.rowOf(2)] : [{ ...cfg.rowOf(2), marker: 1 }, cfg.rowOf(4)], 4));
        const s = await run([...base, '--page-size', '2', '--max-pages', '2'], shifted);
        assert.equal(s.code, 0, s.err);
        assert.equal(s.json().complete, false);
        assert.equal(s.json().duplicateIds.length, 1);
    });
}

// ---- shared fixtures: the nested cell encoding of the shop's own lists ----------------------------------------------------

const nested = (name, iv, type = 2) => ({ [name]: { [`${name}_index_values`]: { cell_type: type, children: [], index_values: iv } } });
const text = (s) => ({ cell_type: 1, children: [], value: { unit: 1, value_str: s } });
const num = (v, unit) => ({ cell_type: 1, children: [], value: { unit, value: v } });
const productId = (n) => `30000000000000000${String(n).padStart(2, '0')}`;
const answerOf = (rows, total, pageNo, size) => ({ st: 0, msg: '', data: rows, meta: [], page_result: { page_no: pageNo, page_size: size, total } });

// ---- product-list ----------------------------------------------------------------------------------------------------------

const P_INDEXES = [
    'receive_amt', 'pay_amt_exclude_refund', 'trans_amt', 'pay_amt', 'pay_cnt', 'ad_costed_amt', 'ad_cost_ratio', 'qc_ad_cost',
    'pay_refund_success_amt', 'product_show_ucnt', 'product_click_ucnt', 'pay_ucnt', 'net_trans_amt', 'product_show_pay_converse_uv_rate',
];
const P_UNITS = { pay_cnt: 5, pay_ucnt: 5, product_show_ucnt: 5, product_click_ucnt: 5, ad_cost_ratio: 4, product_show_pay_converse_uv_rate: 4 };
function productRowFixture(n, over = {}) {
    const metrics = {};
    P_INDEXES.forEach((name, i) => {
        const unit = P_UNITS[name] ?? 3;
        Object.assign(metrics, nested(name, {
            value: { unit, value: 1000 * (i + 1) + n }, last_value: i === 1 ? { unit, value: 900 } : { unit: 6 },
            benchmark: { unit: 5, value: 5 }, out_period_ratio: i === 0 ? { unit: 4, value: 0.25 } : { unit: 6 }, extra_value: {},
        }));
    });
    return {
        cell_info: {
            ...metrics,
            product_info: {
                product_id_value: text(over.id ?? productId(n)), product_name_value: text(`测试商品${n}`),
                product_image_value: text('https://example.invalid/p.png'), product_tags_value: text(n === 1 ? '测试标签' : ''),
                shop_id_value: text('123456789'), abnormal_status_value: text(over.abnormal ? '1' : ''), is_tracked_value: text(over.tracked ?? ''),
            },
            fluctuation_analysis: nested('fluctuation_analysis', { extra_value: {}, value: { unit: 1, value_str: n === 1 ? '测试波动说明' : '' } }, 1).fluctuation_analysis,
        },
        extra: { ai_analyze_button_info: '{}' },
    };
}
const PRODUCT_PATH = '/compass_api/shop/product/product/product_list';
/** Answers the date configuration the product list reads first (the last day with data is the day before NOW) and leaves the rest to `handler`. */
const withConfig = (handler) => (req, n) => (new URL(req.url).pathname === RANGE_PATH ? configAnswer() : handler(req, n));

test('product-list: the page\'s request (近7天, every filter at its default), rows with exact figures, units and texts', async () => {
    const fake = fakeTransport(withConfig(() => answerOf([productRowFixture(1), productRowFixture(2, { abnormal: true, tracked: '测试关注' })], 2, 1, 10)));
    const r = await run(['compass', 'product-list'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 2, 'the page\'s date configuration, then the list');
    assert.equal(new URL(fake.sent[0].url).pathname, RANGE_PATH);
    assert.equal(fake.sent[1].method, 'GET');
    assert.equal(fake.sent[1].body, null);
    assert.equal(new URL(fake.sent[1].url).pathname, PRODUCT_PATH);
    assert.deepEqual(q(fake.sent[1]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', is_activity: 'false', activity_id: '', key_word: '',
        index_selected: P_INDEXES.join(','), sale_type: '1', content_type: '1', cate_ids: '', cate_ids_original: '0', product_tab: '0',
        only_abnormal: 'false', only_drop_gmv: 'false', only_drop_product_show: 'false', use_customize_gmv: 'false', use_customize_product_show: 'false',
        abnormal_threshold_gmv: '0', abnormal_threshold_product_show: '0', new_version: 'true', page_no: '1', page_size: '10',
    });
    const res = r.json();
    assert.equal(res.command, 'product-list');
    assert.equal(res.dateTypeName, '近7天');
    assert.deepEqual(res.window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'max_date − 6 days' });
    assert.equal(res.total, 2);
    assert.equal(res.complete, true);
    assert.equal(res.rows[0].productId, productId(1));
    assert.equal(res.rows[0].name, '测试商品1');
    assert.equal(res.rows[0].tags, '测试标签');
    assert.equal(res.rows[0].abnormalStatus, null, 'an empty text is no value');
    assert.equal(res.rows[0].tracked, null);
    assert.equal(res.rows[1].tracked, '测试关注', 'the platform\'s 重点关注 text is passed on');
    assert.equal(res.rows[0].fluctuationAnalysis, '测试波动说明');
    assert.equal(res.rows[1].tags, null);
    assert.equal(res.rows[1].abnormalStatus, '1');
    assert.equal(res.rows[1].fluctuationAnalysis, null);
    assert.deepEqual(Object.keys(res.rows[0].metrics), P_INDEXES);
    assert.deepEqual(res.rows[0].metrics.receive_amt, { unit: 'fen', unitCode: 3, value: 1001, lastValue: null, changeRatio: 0.25 });
    assert.deepEqual(res.rows[0].metrics.pay_amt_exclude_refund, { unit: 'fen', unitCode: 3, value: 2001, lastValue: 900, changeRatio: null });
    assert.deepEqual(res.rows[0].metrics.pay_cnt, { unit: 'count', unitCode: 5, value: 5001, lastValue: null, changeRatio: null });
    assert.equal(res.rows[0].metrics.ad_cost_ratio.unit, 'ratio');
    assert.doesNotMatch(r.out, /example\.invalid|123456789/, 'the image, the shop id and the benchmark are not projected');
    assert.doesNotMatch(r.out, /benchmark/);
});

test('product-list: a missing cell is null, a real zero stays 0, an unknown unit code stays visible', () => {
    const row = productRow({ cell_info: {
        product_info: { product_id_value: text(productId(1)) },
        pay_cnt: { pay_cnt_index_values: { index_values: { value: { unit: 5, value: 0 }, last_value: { unit: 5, value: 0 }, out_period_ratio: { unit: 4, value: 0 } } } },
        pay_ucnt: { pay_ucnt_index_values: { index_values: { value: { unit: 99, value: 3 } } } },
    } });
    assert.deepEqual(row.metrics.pay_cnt, { unit: 'count', unitCode: 5, value: 0, lastValue: 0, changeRatio: 0 });
    assert.deepEqual(row.metrics.pay_ucnt, { unit: null, unitCode: 99, value: 3, lastValue: null, changeRatio: null });
    assert.equal(row.metrics.pay_amt, null);
    assert.equal(row.name, null);
    assert.equal(row.fluctuationAnalysis, null);
});

test('nested cells: a cell whose unit is 6 carries no number even when the platform sends one ({ unit: 6, value: 0 } is "-"); a real 0 stays 0', () => {
    const none = { unit: 6, value: 0 };
    const row = { cell_info: {
        pay_amt: { pay_amt_index_values: { index_values: { value: none, last_value: none, out_period_ratio: none } } },
        pay_cnt: { pay_cnt_index_values: { index_values: { value: { unit: 5, value: 0 }, last_value: { unit: 5, value: 0 }, out_period_ratio: { unit: 4, value: 0 } } } },
        pay_ucnt: { pay_ucnt_index_values: { index_values: { value: { unit: 5, value: 7 }, out_period_ratio: none } } },
        product: { product_price_value: { value: none }, product_abnormal_status_value: { value: { unit: 5, value: 0 } } },
    } };
    assert.deepEqual(nestedMetric(row, 'pay_amt'), { unit: 'none', unitCode: 6, value: null, lastValue: null, changeRatio: null });
    assert.deepEqual(nestedMetric(row, 'pay_cnt'), { unit: 'count', unitCode: 5, value: 0, lastValue: 0, changeRatio: 0 });
    assert.deepEqual(nestedMetric(row, 'pay_ucnt'), { unit: 'count', unitCode: 5, value: 7, lastValue: null, changeRatio: null }, 'only the unit-6 figure is unknown');
    assert.equal(groupNumber(row, 'product', 'product_price_value'), null);
    assert.equal(groupNumber(row, 'product', 'product_abnormal_status_value'), 0);
    assert.equal(cardRow(row).priceFen, null, 'a price of a unit-6 cell is no price, not 0 fen');
    assert.equal(cardRow(row).abnormalStatus, 0);
});

const pd = (a) => a.data;
listSuite({
    name: 'product-list', dateConfig: true, pageSize: 10, indexes: P_INDEXES, answer: answerOf, rowOf: (n, over) => productRowFixture(n, over),
    damage: {
        'data missing': (a) => { delete a.data; },
        'data is an object': (a) => { a.data = {}; },
        'data is null': (a) => { a.data = null; },
        'row is a string': (a) => { a.data = ['x']; },
        'row without cell_info': (a) => { a.data = [{}]; },
        'row without a product id': (a) => { delete pd(a)[0].cell_info.product_info.product_id_value; },
        'product id without text': (a) => { pd(a)[0].cell_info.product_info.product_id_value = num(5, 1); },
        'row without product_info': (a) => { delete pd(a)[0].cell_info.product_info; },
        'page_result missing': (a) => { delete a.page_result; },
        'total is text': (a) => { a.page_result.total = 'x'; },
        'total is null': (a) => { a.page_result.total = null; },
    },
});

test('product-list over HTTP: the same requests through fetch, the date configuration first; an empty 200 is SCHEMA_MISMATCH after exactly one request (the configuration\'s) or two (the list\'s)', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch(withRange(() => answerOf([productRowFixture(1)], 1, 1, 10)));
    const a = await runHttp(['compass', 'product-list', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(a.code, 0, a.err);
    assert.equal(ok.calls.length, 2);
    assert.equal(new URL(ok.calls[0].url).pathname, RANGE_PATH);
    const url = new URL(ok.calls[1].url);
    assert.equal(ok.calls[1].method, 'GET');
    assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${PRODUCT_PATH}`);
    assert.equal(url.searchParams.get('index_selected'), P_INDEXES.join(','));
    assert.equal(url.searchParams.get('date_type'), '21');
    assert.equal(a.json().transport.kind, 'http');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const b = await runHttp(['compass', 'product-list', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry, and the list is not asked when the date configuration is not an answer');
    assert.equal(b.out, '');
    const emptyList = fakeFetch(withRange(() => new Response('', { status: 200 })));
    const c = await runHttp(['compass', 'product-list', '--transport', 'http', '--session-file', file], { fetch: emptyList, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(c.code, 1);
    assert.match(c.err, /SCHEMA_MISMATCH.*商品列表 page 1: the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(emptyList.calls.length, 2, 'the configuration, then the one list request: no retry');
    assert.equal(c.out, '');
});

// ---- card-list -------------------------------------------------------------------------------------------------------------

const C_INDEXES = ['pay_amt', 'pay_cnt', 'pay_ucnt', 'product_show_ucnt', 'product_click_ucnt', 'product_click_ucnt_rate', 'pay_converse_rate_ucnt'];
const C_UNITS = { pay_cnt: 5, pay_ucnt: 5, product_show_ucnt: 5, product_click_ucnt: 5, product_click_ucnt_rate: 4, pay_converse_rate_ucnt: 4 };
function cardRowFixture(n, over = {}) {
    const metrics = {};
    C_INDEXES.forEach((name, i) => {
        const unit = C_UNITS[name] ?? 3;
        // the captured card list answered 较上周期 as { unit: 6, value: 0 } where there was nothing to compare with (not "0 %")
        Object.assign(metrics, nested(name, { value: { unit, value: 100 * (i + 1) + n }, out_period_ratio: i === 0 ? { unit: 4, value: -0.5 } : { unit: 6, value: 0 } }));
    });
    const product = {
        product_id_value: text(over.id ?? productId(n)), product_name_value: text(`测试卡${n}`), product_img_value: text('https://example.invalid/c.png'),
        product_detail_h5_url_value: text('https://example.invalid/d'), product_price_value: num(77700, 3),
    };
    if (n === 1) product.product_tags_value = text('测试标签');
    if (n === 2) product.product_abnormal_status_value = num(1, 5);
    return {
        cell_info: {
            ...metrics, product,
            first_onshelf_date: nested('first_onshelf_date', { value: { unit: 1, value_str: '2026/08/01' }, out_period_ratio: { unit: 4, value: 0 } }, 1).first_onshelf_date,
            boost_info: { boost_info_json_str: { cell_type: 3, json_str: 'null' } },
            diagnose_result: { diagnose_result_json_str: { cell_type: 3, json_str: '{"content":""}' } },
        },
    };
}
const CARD_LIST_PATH = '/compass_api/shop/product_card/channel_product/channel_product_card_list';

test('card-list: the page\'s request (近7天, all channels, every filter at its default), rows with exact figures, price in fen', async () => {
    const fake = withPickerConfig(fakeTransport(() => answerOf([cardRowFixture(1), cardRowFixture(2)], 2, 1, 10)));
    const r = await run(['compass', 'card-list'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1, 'the card list\'s own request; the date configuration read before it is answered by the stand-in and kept in fake.order');
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(new URL(fake.sent[0].url).pathname, CARD_LIST_PATH);
    assert.deepEqual(q(fake.sent[0]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false', category_code: '',
        product_status: '0', is_asc: 'false', channel: 'all', product_tab: '0', only_abnormal: 'false', page_no: '1', page_size: '10',
    });
    const res = r.json();
    assert.equal(res.command, 'card-list');
    assert.equal(res.total, 2);
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows[0], {
        productId: productId(1), name: '测试卡1', tags: '测试标签', priceFen: 77700, abnormalStatus: null, firstOnShelfDate: '2026/08/01',
        metrics: {
            pay_amt: { unit: 'fen', unitCode: 3, value: 101, lastValue: null, changeRatio: -0.5 },
            pay_cnt: { unit: 'count', unitCode: 5, value: 201, lastValue: null, changeRatio: null },
            pay_ucnt: { unit: 'count', unitCode: 5, value: 301, lastValue: null, changeRatio: null },
            product_show_ucnt: { unit: 'count', unitCode: 5, value: 401, lastValue: null, changeRatio: null },
            product_click_ucnt: { unit: 'count', unitCode: 5, value: 501, lastValue: null, changeRatio: null },
            product_click_ucnt_rate: { unit: 'ratio', unitCode: 4, value: 601, lastValue: null, changeRatio: null },
            pay_converse_rate_ucnt: { unit: 'ratio', unitCode: 4, value: 701, lastValue: null, changeRatio: null },
        },
    });
    // { unit: 6, value: 0 } is "nothing to compare with", not a change of 0 %: null on all six such cells, in every row
    assert.deepEqual(res.rows.flatMap((row) => Object.values(row.metrics).map((m) => m.changeRatio)).filter((x) => x === 0), []);
    assert.equal(res.rows[0].metrics.pay_amt.changeRatio, -0.5, 'a real ratio beside them is kept');
    assert.equal(res.rows[1].tags, null, 'a row without the cell has no tags');
    assert.equal(res.rows[1].abnormalStatus, 1, 'the platform\'s number');
    assert.doesNotMatch(r.out, /example\.invalid/, 'images and page links are not projected');
});

test('card-list: cells the row lacks are null; a real zero stays 0', () => {
    const row = cardRow({ cell_info: {
        product: { product_id_value: text(productId(1)) },
        pay_amt: { pay_amt_index_values: { index_values: { value: { unit: 3, value: 0 }, out_period_ratio: { unit: 4, value: 0 } } } },
    } });
    assert.equal(row.name, null);
    assert.equal(row.priceFen, null);
    assert.equal(row.firstOnShelfDate, null);
    assert.deepEqual(row.metrics.pay_amt, { unit: 'fen', unitCode: 3, value: 0, lastValue: null, changeRatio: 0 });
    assert.equal(row.metrics.pay_cnt, null);
});

const cd = (a) => a.data;
listSuite({
    name: 'card-list', picker: true, pageSize: 10, indexes: C_INDEXES, answer: answerOf, rowOf: (n, over) => cardRowFixture(n, over),
    damage: {
        'data missing': (a) => { delete a.data; },
        'data is an object': (a) => { a.data = {}; },
        'row without cell_info': (a) => { a.data = [{}]; },
        'row without the product group': (a) => { delete cd(a)[0].cell_info.product; },
        'row without a product id': (a) => { delete cd(a)[0].cell_info.product.product_id_value; },
        'page_result missing': (a) => { delete a.page_result; },
        'total is negative': (a) => { a.page_result.total = -1; },
    },
});


// ---- card-list reads its page's date picker first ------------------------------------------------------------------------------
// The 商品卡列表 page (/shop/merchandise-traffic) asks GET data_range_v2 with data_type shop_product_card_list and that path before it asks the list (re-read in the capture card-list.json: record
// 93, the first list request at 102). At 02:38 on 2026-10-10 this command, which sent the 7 days ending "yesterday" by the clock, was refused: st 100008 「日期校验失败」 on page 1.

const CARD_PICKER = { biz: 'shop_product_card_list', path: '/shop/merchandise-traffic' };
/** The first page's request this command sent before it read the configuration, with the test clock (captured from the parent commit): the usual case must still send exactly this. */
const CARD_LIST_URL_BEFORE = 'https://compass.jinritemai.com/compass_api/shop/product_card/channel_product/channel_product_card_list?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&category_code=&product_status=0&is_asc=false&channel=all&product_tab=0&only_abnormal=false&page_no=1&page_size=10';
const cardOk = () => answerOf([cardRowFixture(1), cardRowFixture(2)], 2, 1, 10);

test('card-list: the first request is the page\'s date configuration (shop_product_card_list, /shop/merchandise-traffic); the list is asked second with the 7 days the configuration gives - a last day with data two days before today, and the request does not carry yesterday', async () => {
    const fake = withPickerConfig(fakeTransport(cardOk), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'card-list'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE_PATH, CARD_LIST_PATH], 'the configuration alone first, then page 1');
    assertConfigRequest(fake.order[0], CARD_PICKER);
    assert.deepEqual(cardList.PICKER, CARD_PICKER);
    assert.deepEqual([q(fake.sent[0]).date_type, q(fake.sent[0]).begin_date, q(fake.sent[0]).end_date], ['21', '2026/09/21 00:00:00', '2026/09/27 00:00:00']);
    assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
    assert.deepEqual(r.json().window, { begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.deepEqual([r.json().dateType, r.json().dateTypeName], ['21', '近7天']);
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 商品卡列表: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
});

test('card-list: the note is on stderr BEFORE page 1 is asked - not after it, not when the transport closes - and it stays the only note when page 1 is refused', async () => {
    const atRequest = [];
    const fake = withPickerConfig(fakeTransport(() => { atRequest.push(fake.stderrNow()); return { st: 100704, msg: '测试：服务器错误' }; }), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'card-list'], fake);
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /\[PLATFORM_ERROR\] 商品卡列表 page 1: st 100704 — 测试：服务器错误/);
    assert.deepEqual(atRequest, ['[WINDOW_NOT_YESTERDAY] 商品卡列表: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n'],
        'one list request, and the note was already written when it was made');
    assert.equal(r.err.split('\n').filter((line) => line.startsWith('[WINDOW_NOT_YESTERDAY]')).length, 1, 'the only note');
    assert.ok(r.err.indexOf('[WINDOW_NOT_YESTERDAY]') < r.err.indexOf('[PLATFORM_ERROR]'), 'before the refusal');
    assert.equal(r.out, '');
});

test('card-list: with a last day with data of yesterday page 1 is byte-for-byte the request sent before the configuration was read, the result says the window ends yesterday, and the run is silent', async () => {
    const fake = withPickerConfig(fakeTransport(cardOk));
    const r = await run(['compass', 'card-list'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE_PATH, CARD_LIST_PATH]);
    assert.equal(fake.sent[0].url, CARD_LIST_URL_BEFORE);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(fake.sent[0].body, null);
    assert.deepEqual(fake.sent[0].headers, []);
    assert.deepEqual(r.json().window, { begin: '2026-09-22', end: '2026-09-28', latestDate: LATEST_YESTERDAY, endsYesterday: true, from: 'data_range_map 21' });
    assert.equal(r.err, '');
    const bare = withPickerConfig(fakeTransport(cardOk), { config: pickerConfig({ without: [21] }) });
    const b = await run(['compass', 'card-list'], bare);
    assert.equal(bare.sent[0].url, CARD_LIST_URL_BEFORE, 'the picker\'s own rule without an entry for 近7天: the 7 days ending the last day with data - the same window');
    assert.equal(b.json().window.from, 'max_date − 6 days');
});

test('card-list: a configuration that cannot be read ends the run with its own error before page 1 - nothing falls back to yesterday, nothing is sent twice', async () => {
    for (const [what, c] of Object.entries(configFailures('商品卡列表', { otherShape: cardOk() }))) {
        const fake = withPickerConfig(fakeTransport(() => { throw new Error('must not send'); }), { config: c.config, status: c.status ?? 200 });
        for (const argv of [[], ['--max-pages', '3']]) {
            const r = await run(['compass', 'card-list', ...argv], fake);
            assert.equal(r.code, c.code, `${what} ${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, c.error, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
        }
        assert.deepEqual(pathsOf(fake.order), [RANGE_PATH, RANGE_PATH], `${what}: one read of the configuration per run and nothing after it`);
        assert.equal(fake.sent.length, 0, what);
    }
});

test('card-list: several pages read the configuration once, then page 1, then the rest - every page with the same window, one note; --raw keeps the rows', async () => {
    const pool = [1, 2, 3, 4, 5].map((n) => cardRowFixture(n));
    const fake = withPickerConfig(fakeTransport((req) => {
        const page = Number(q(req).page_no);
        return answerOf(pool.slice((page - 1) * 2, page * 2), pool.length, page, 2);
    }), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await run(['compass', 'card-list', '--page-size', '2', '--max-pages', '9'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [RANGE_PATH, CARD_LIST_PATH, CARD_LIST_PATH, CARD_LIST_PATH]);
    assert.deepEqual(fake.sent.map((x) => [q(x).page_no, q(x).begin_date, q(x).end_date]), [
        ['1', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], ['2', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], ['3', '2026/09/21 00:00:00', '2026/09/27 00:00:00'],
    ]);
    assert.deepEqual([r.json().returned, r.json().complete], [5, true]);
    assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
    const raw = withPickerConfig(fakeTransport(() => answerOf([pool[0]], 1, 1, 10)), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const w = await run(['compass', 'card-list', '--raw'], raw);
    assert.equal(w.code, 0, w.err);
    assert.deepEqual(w.json().rows, [pool[0]]);
    assert.equal(w.json().window.endsYesterday, false);
});

test('card-list over HTTP: the configuration is read first through fetch in the picker\'s form, then the list with its window; a wall on the configuration ends the run after that one request', async () => {
    const file = sessionAt(['compass']);
    const extra = { commands: COMMANDS, now: NOW };
    const early = fakeFetch(withPickerFetch(() => cardOk(), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'card-list', '--transport', 'http', '--session-file', file], { fetch: early, extra });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(early.calls.map((c) => new URL(c.url).pathname), [RANGE_PATH, CARD_LIST_PATH]);
    const [first, second] = early.calls;
    assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'shop_product_card_list'], ['path', '/shop/merchandise-traffic']]);
    assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
    assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more than the list alone');
    const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
    const w = await runHttp(['compass', 'card-list', '--transport', 'http', '--session-file', file], { fetch: wall, extra });
    assert.equal(w.code, 76, w.err);
    assert.equal(wall.calls.length, 1, 'nothing is asked after the wall, nothing is retried');
    const emptyList = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
    const e = await runHttp(['compass', 'card-list', '--transport', 'http', '--session-file', file], { fetch: emptyList, extra });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH.*商品卡列表 page 1: the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(dataCalls(emptyList).length, 1, 'the configuration, then one list request: no retry');
});


// ---- product traffic: overview / funnel cards, sources and conversion tables ------------------------------------------------

/** A stand-in that also answers the date configuration the four product-flow commands read first (compass-picker-fixtures.mjs): `sent` keeps their own requests, `order` every request. */
const picked = (handler, config = null) => withPickerConfig(fakeTransport(handler), config === null ? {} : { config });

// The traffic pages send each metric cell twice, under <name>_index_value and <name>_index_values, with the same content.
const flowCell = (name, iv, type = 2) => ({ [name]: { [`${name}_index_value`]: { cell_type: type, index_values: iv }, [`${name}_index_values`]: { cell_type: type, index_values: iv } } });
const flowAnswer = (heads, values, extra) => ({
    st: 0, msg: '', data: [{ cell_info: values }],
    meta: heads.map(([index_name, index_display]) => ({ index_name, index_display, index_tip: '说明' })), ...(extra ? { extra } : {}),
});

const OVERVIEW = [
    ['product_show_cnt', '商品曝光次数', 5], ['product_show_ucnt', '商品曝光人数', 5], ['product_click_cnt', '商品点击次数', 5], ['product_click_ucnt', '商品点击人数', 5],
    ['product_new_cus_click_ucnt_rate', '新客点击占比', 4], ['product_old_cus_click_ucnt_rate', '老客点击占比', 4], ['pay_ucnt', '商品成交人数', 5],
    ['product_show_click_converse_uv_rate', '曝光点击率', 4], ['product_click_pay_converse_uv_rate', '点击支付率', 4], ['product_show_pay_converse_uv_rate', '曝光支付率', 4],
    ['per_user_price', '客单价', 3], ['gmv_per_user', 'UV价值', 3],
];
const overviewValues = () => Object.assign({}, ...OVERVIEW.map(([name, , unit], i) => flowCell(name, {
    value: { unit, value: 100 * (i + 1) }, ahead: { unit: 4, value: 0.5 }, benchmark: { unit, value: 90 * (i + 1) }, out_period_ratio: { unit: 4, value: i === 0 ? 0 : -0.1 },
})));
const overviewAnswer = () => flowAnswer(OVERVIEW.map(([n, l]) => [n, l]), overviewValues(), { update_time: '2026-09-29 03:00:00' });
const FLOW_PATH = '/compass_api/shop/product/product_flow_analysis';

test('product-flow-overview: the page\'s request (12 cards), rows with labels, units, ahead and benchmark; a real zero stays 0', async () => {
    const fake = picked(() => overviewAnswer());
    const r = await run(['compass', 'product-flow-overview'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(new URL(fake.sent[0].url).pathname, `${FLOW_PATH}/flow_overview_card`);
    assert.deepEqual(q(fake.sent[0]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false',
        index_selected: OVERVIEW.map(([n]) => n).join(','),
    });
    const res = r.json();
    assert.equal(res.command, 'product-flow-overview');
    assert.deepEqual(res.window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    assert.equal(res.updateTime, '2026-09-29 03:00:00');
    assert.equal(res.missing, undefined);
    assert.deepEqual(res.rows.map((x) => x.indicator), OVERVIEW.map(([n]) => n));
    assert.deepEqual(res.rows[0], {
        indicator: 'product_show_cnt', label: '商品曝光次数', present: true, unit: 'count', unitCode: 5, value: 100, changeRatio: 0, ahead: 0.5, benchmark: 90,
    });
    assert.deepEqual(res.rows[10], {
        indicator: 'per_user_price', label: '客单价', present: true, unit: 'fen', unitCode: 3, value: 1100, changeRatio: -0.1, ahead: 0.5, benchmark: 990,
    });
    assert.equal(res.rows[4].unit, 'ratio');
});

test('product-flow-overview: a named indicator the row lacks is listed absent and in missing; a cell with no number keeps null; unknown unit code stays visible', async () => {
    const a = overviewAnswer();
    delete a.data[0].cell_info.gmv_per_user;
    a.data[0].cell_info.pay_ucnt = flowCell('pay_ucnt', { value: { unit: 6 } }).pay_ucnt;
    a.data[0].cell_info.per_user_price = flowCell('per_user_price', { value: { unit: 99, value: 5 } }).per_user_price;
    const r = await run(['compass', 'product-flow-overview'], picked(() => a));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.missing, ['gmv_per_user']);
    const by = Object.fromEntries(res.rows.map((x) => [x.indicator, x]));
    assert.deepEqual(by.gmv_per_user, { indicator: 'gmv_per_user', label: 'UV价值', present: false, unit: null, unitCode: null, value: null, changeRatio: null, ahead: null, benchmark: null });
    assert.deepEqual(by.pay_ucnt, { indicator: 'pay_ucnt', label: '商品成交人数', present: true, unit: 'none', unitCode: 6, value: null, changeRatio: null, ahead: null, benchmark: null });
    assert.deepEqual([by.per_user_price.unit, by.per_user_price.unitCode, by.per_user_price.value], [null, 99, 5]);
});

test('product-flow-overview: a card cell of unit 6 has no number even when the platform sends some (value, changeRatio, ahead, benchmark); a real zero stays 0', async () => {
    const none = { unit: 6, value: 0 };
    const a = overviewAnswer();
    a.data[0].cell_info.pay_ucnt = flowCell('pay_ucnt', { value: none, out_period_ratio: none, ahead: none, benchmark: none }).pay_ucnt;
    const r = await run(['compass', 'product-flow-overview'], picked(() => a));
    assert.equal(r.code, 0, r.err);
    const by = Object.fromEntries(r.json().rows.map((x) => [x.indicator, x]));
    assert.deepEqual(by.pay_ucnt, { indicator: 'pay_ucnt', label: '商品成交人数', present: true, unit: 'none', unitCode: 6, value: null, changeRatio: null, ahead: null, benchmark: null });
    assert.equal(by.product_show_cnt.changeRatio, 0, 'a real 0 of unit 4 stays 0');
});

test('product-flow-overview / -funnel: a meta that names no indicator, or fewer than the card has, says so instead of returning a short list', async () => {
    for (const [name, answer] of [['product-flow-overview', overviewAnswer], ['product-flow-funnel', () => funnelAnswer()]]) {
        const empty = answer();
        empty.meta = [];
        const e = await run(['compass', name], picked(() => empty));
        assert.equal(e.code, 1, name);
        assert.match(e.err, /SCHEMA_MISMATCH.*"meta" names no indicator/, name);
        // whichever single indicator meta leaves out, the missing one is named
        for (let i = 0; i < answer().meta.length; i += 1) {
            const short = answer();
            const dropped = short.meta.splice(i, 1)[0].index_name;
            const s = await run(['compass', name], picked(() => short));
            assert.equal(s.code, 1, `${name} without ${dropped}`);
            assert.match(s.err, new RegExp(`SCHEMA_MISMATCH.*"meta" does not name ${dropped}`), `${name} without ${dropped}`);
        }
        // a meta that names MORE than expected is listed in full (the extra indicator follows)
        const more = answer();
        more.meta.push({ index_name: 'extra_metric', index_display: '额外指标', index_tip: '' });
        const m = await run(['compass', name], picked(() => more));
        assert.equal(m.code, 0, m.err);
        assert.equal(m.json().rows.at(-1).indicator, 'extra_metric');
        assert.deepEqual([m.json().rows.at(-1).present, m.json().missing], [false, ['extra_metric']]);
    }
});

test('product-flow-overview: a changed answer is SCHEMA_MISMATCH; refusals and a login answer pass through; --raw keeps (and checks) the answer', async () => {
    const damage = {
        'data missing': (a) => { delete a.data; },
        'data is empty': (a) => { a.data = []; },
        'data has two rows': (a) => { a.data.push(a.data[0]); },
        'data row without cell_info': (a) => { a.data = [{}]; },
        'meta missing': (a) => { delete a.meta; },
        'meta entry without a name': (a) => { a.meta = [{}]; },
        'meta is an object': (a) => { a.meta = {}; },
        'meta is empty (the rows come from it: an empty list would read as "no indicators")': (a) => { a.meta = []; },
        'meta names one indicator fewer than the request asked for': (a) => { a.meta = a.meta.slice(1); },
    };
    for (const [name, apply] of Object.entries(damage)) {
        const a = overviewAnswer();
        apply(a);
        const r = await run(['compass', 'product-flow-overview'], picked(() => a));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', name);
    }
    const refused = await run(['compass', 'product-flow-overview'], picked(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
    assert.equal((await run(['compass', 'product-flow-overview'], picked(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    const answer = overviewAnswer();
    const raw = await run(['compass', 'product-flow-overview', '--raw'], picked(() => answer));
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().rows, undefined);
    const bad = overviewAnswer();
    bad.data = [];
    assert.equal((await run(['compass', 'product-flow-overview', '--raw'], picked(() => bad))).code, 1);
    const none = picked(() => { throw new Error('must not send'); });
    for (const argv of [['--date', '2026-09-27'], ['--index', 'pay_ucnt'], ['--transport', 'nope'], ['x']]) {
        assert.equal((await run(['compass', 'product-flow-overview', ...argv], none)).code, 2, argv.join(' '));
    }
    assert.equal(none.sent.length, 0);
});

const FUNNEL = [
    ['product_show_ucnt', '商品曝光人数', 5], ['product_click_ucnt', '商品点击人数', 5], ['pay_ucnt', '商品成交人数', 5],
    ['product_show_click_converse_uv_rate', '曝光点击率', 4], ['product_click_pay_converse_uv_rate', '点击支付率', 4], ['product_show_pay_converse_uv_rate', '曝光支付率', 4],
];
const funnelAnswer = () => flowAnswer(FUNNEL.map(([n, l]) => [n, l]), Object.assign({}, ...FUNNEL.map(([name, , unit], i) => flowCell(name, {
    value: { unit, value: unit === 4 ? 0.1 * (i + 1) : 1000 - 100 * i }, out_period_ratio: { unit: 4, value: 0.05 },
}))));

test('product-flow-funnel: the page\'s request (content_type 1), six rows with units and no ahead / benchmark; refusals and damage', async () => {
    const fake = picked(() => funnelAnswer());
    const r = await run(['compass', 'product-flow-funnel'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(fake.sent[0].url).pathname, `${FLOW_PATH}/flow_source_funnel`);
    assert.deepEqual(q(fake.sent[0]), {
        begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '', is_activity: 'false', content_type: '1',
    });
    const res = r.json();
    assert.equal(res.command, 'product-flow-funnel');
    assert.deepEqual(res.rows[0], { indicator: 'product_show_ucnt', label: '商品曝光人数', present: true, unit: 'count', unitCode: 5, value: 1000, changeRatio: 0.05, ahead: null, benchmark: null });
    assert.equal(res.rows[3].unit, 'ratio');
    assert.equal(res.updateTime, undefined);
    for (const [name, apply] of Object.entries({
        'data missing': (a) => { delete a.data; }, 'no row': (a) => { a.data = []; }, 'meta missing': (a) => { delete a.meta; }, 'cell_info missing': (a) => { a.data = [{}]; },
        'meta is empty': (a) => { a.meta = []; }, 'meta names one indicator fewer than the funnel has': (a) => { a.meta = a.meta.slice(1); },
    })) {
        const a = funnelAnswer();
        apply(a);
        const bad = await run(['compass', 'product-flow-funnel'], picked(() => a));
        assert.equal(bad.code, 1, name);
        assert.match(bad.err, /SCHEMA_MISMATCH/, name);
    }
    assert.equal((await run(['compass', 'product-flow-funnel'], picked(() => ({ st: 10008, msg: '账号未登录' })))).code, 77);
    const none = picked(() => { throw new Error('must not send'); });
    assert.equal((await run(['compass', 'product-flow-funnel', '--content-type', '2'], none)).code, 2);
    assert.equal(none.sent.length, 0);
});

test('product-flow-funnel: --raw keeps (and checks) the whole answer; a platform refusal passes through with its words', async () => {
    const answer = funnelAnswer();
    const raw = await run(['compass', 'product-flow-funnel', '--raw'], picked(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, answer);
    assert.equal(raw.json().rows, undefined);
    const bad = funnelAnswer();
    bad.meta = [];
    assert.equal((await run(['compass', 'product-flow-funnel', '--raw'], picked(() => bad))).code, 1, 'a changed answer is not returned as the page\'s, --raw or not');
    const refused = await run(['compass', 'product-flow-funnel'], picked(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
});

const M6 = ['product_show_ucnt', 'product_click_ucnt', 'pay_ucnt', 'product_show_click_converse_uv_rate', 'product_click_pay_converse_uv_rate', 'product_show_pay_converse_uv_rate'];
const M6_UNITS = { product_show_ucnt: 5, product_click_ucnt: 5, pay_ucnt: 5, product_show_click_converse_uv_rate: 4, product_click_pay_converse_uv_rate: 4, product_show_pay_converse_uv_rate: 4 };
const flowMetrics = (n, empty) => Object.assign({}, ...M6.map((name, i) => flowCell(name, empty ? { value: { unit: 6 }, out_period_ratio: { unit: 6 } }
    : { value: { unit: M6_UNITS[name], value: M6_UNITS[name] === 4 ? 0.01 * (i + 1) : 100 * (6 - i) + n }, out_period_ratio: { unit: 4, value: 0.2 } })));

function sourceRowFixture(n, over = {}) {
    return { cell_info: { flow_source: { flow_source_value: text(over.name ?? `来源${n}`) }, ...flowMetrics(n, over.empty) } };
}
const SOURCES_PATH = `${FLOW_PATH}/flow_source_detail_v2`;

test('product-flow-sources: the page\'s request (sorted by exposure, page size 5), rows with a source name and six metrics; empty rows keep null', async () => {
    const fake = picked(() => answerOf([sourceRowFixture(1), sourceRowFixture(2, { empty: true })], 2, 1, 5));
    const r = await run(['compass', 'product-flow-sources'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(fake.sent[0].url).pathname, SOURCES_PATH);
    assert.deepEqual(q(fake.sent[0]), {
        sort_field: 'product_show_ucnt', is_asc: 'false', page_no: '1', page_size: '5', begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00',
        date_type: '21', activity_id: '', is_activity: 'false', content_type: '1', index_selected: M6.join(','),
    });
    const res = r.json();
    assert.equal(res.command, 'product-flow-sources');
    assert.equal(res.total, 2);
    assert.equal(res.rows[0].source, '来源1');
    assert.deepEqual(Object.keys(res.rows[0].metrics), M6);
    assert.deepEqual(res.rows[0].metrics.product_show_ucnt, { unit: 'count', unitCode: 5, value: 601, lastValue: null, changeRatio: 0.2 });
    assert.equal(res.rows[0].metrics.product_show_click_converse_uv_rate.unit, 'ratio');
    assert.deepEqual(res.rows[1].metrics.pay_ucnt, { unit: 'none', unitCode: 6, value: null, lastValue: null, changeRatio: null });
});

const sd = (a) => a.data;
listSuite({
    name: 'product-flow-sources', picker: true, pageSize: 5, indexes: M6, answer: answerOf, rowOf: (n, over) => sourceRowFixture(n, over),
    damage: {
        'data missing': (a) => { delete a.data; },
        'data is an object': (a) => { a.data = {}; },
        'row without cell_info': (a) => { a.data = [{}]; },
        'row without the source': (a) => { delete sd(a)[0].cell_info.flow_source; },
        'source without text': (a) => { sd(a)[0].cell_info.flow_source.flow_source_value = num(1, 5); },
        'page_result missing': (a) => { delete a.page_result; },
        'total is text': (a) => { a.page_result.total = 'x'; },
    },
});

function conversionRowFixture(n, over = {}) {
    return {
        cell_info: {
            product_info: {
                product_id: text(over.id ?? productId(n)), product_name: text(`测试商品${n}`), product_price: text('¥199'), product_image: text('https://example.invalid/p.png'),
                product_detail_h5_url: text(''), product_qr_code: text(''),
            },
            ...flowMetrics(n, over.empty),
        },
    };
}
const CONVERSION_PATH = `${FLOW_PATH}/flow_conversion_product_list_v2`;

test('product-flow-conversion: the page\'s request (page size 5, content_type 1, ad_delivery_type all), rows with product, price text and six metrics', async () => {
    const fake = picked(() => answerOf([conversionRowFixture(1), conversionRowFixture(2)], 2, 1, 5));
    const r = await run(['compass', 'product-flow-conversion'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(fake.sent[0].url).pathname, CONVERSION_PATH);
    assert.deepEqual(q(fake.sent[0]), {
        page_no: '1', page_size: '5', is_asc: 'false', begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '',
        is_activity: 'false', index_selected: M6.join(','), content_type: '1', ad_delivery_type: 'all',
    });
    const res = r.json();
    assert.equal(res.command, 'product-flow-conversion');
    assert.deepEqual([res.rows[0].productId, res.rows[0].name, res.rows[0].price], [productId(1), '测试商品1', '¥199']);
    assert.deepEqual(res.rows[0].metrics.pay_ucnt, { unit: 'count', unitCode: 5, value: 401, lastValue: null, changeRatio: 0.2 });
    assert.doesNotMatch(r.out, /example\.invalid/, 'images and page links are not projected');
});

const cvd = (a) => a.data;
listSuite({
    name: 'product-flow-conversion', picker: true, pageSize: 5, indexes: M6, answer: answerOf, rowOf: (n, over) => conversionRowFixture(n, over),
    damage: {
        'data missing': (a) => { delete a.data; },
        'data is null': (a) => { a.data = null; },
        'row without cell_info': (a) => { a.data = [{}]; },
        'row without product_info': (a) => { delete cvd(a)[0].cell_info.product_info; },
        'product without an id': (a) => { delete cvd(a)[0].cell_info.product_info.product_id; },
        'page_result missing': (a) => { delete a.page_result; },
        'total is negative': (a) => { a.page_result.total = -1; },
    },
});


// ---- the four product-flow commands read their page's date picker first ------------------------------------------------------------
// The 商品流量分析 page (/shop/commodity/traffic-analysis) has ONE date picker, bizType product_flow_analysis (shop_product_flow_analysis.6ece8382.js @12847, controlled), and puts its value in a React context (@13355)
// that every section reads (useContext(...).dateValue) and spreads into its request: the overview card (@7005) and trend (@6518) in that chunk, the conversion list (268.c83dc042.js @6505, called with `{...dateValue, …}` @9235),
// the funnel (32.67cb1fdb.js @10188) and the source detail (@14279), the loss card (989.e16992a1.js @12174) and the loss list (@12782). The capture product-traffic.json (2026-09-28) has ONE data_range_v2 request
// (data_type product_flow_analysis, path /shop/commodity/traffic-analysis) at record 58, before every data request (70 … 81). At 02:38 on 2026-10-10 these four commands, which sent a window ending "yesterday" by the
// clock, were refused: st 100008 「日期校验失败」.

const FLOW_PICKER = { biz: 'product_flow_analysis', path: '/shop/commodity/traffic-analysis' };
const FLOW_COMMANDS = {
    'product-flow-overview': {
        mod: flowOverview, label: '商品流量概览', path: `${FLOW_PATH}/flow_overview_card`, list: false, ok: () => overviewAnswer(),
        // the request this command sent before it read the configuration, with the test clock (captured from the parent commit)
        before: 'https://compass.jinritemai.com/compass_api/shop/product/product_flow_analysis/flow_overview_card?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&index_selected=product_show_cnt%2Cproduct_show_ucnt%2Cproduct_click_cnt%2Cproduct_click_ucnt%2Cproduct_new_cus_click_ucnt_rate%2Cproduct_old_cus_click_ucnt_rate%2Cpay_ucnt%2Cproduct_show_click_converse_uv_rate%2Cproduct_click_pay_converse_uv_rate%2Cproduct_show_pay_converse_uv_rate%2Cper_user_price%2Cgmv_per_user',
    },
    'product-flow-funnel': {
        mod: flowFunnel, label: '商品流量漏斗', path: `${FLOW_PATH}/flow_source_funnel`, list: false, ok: () => funnelAnswer(),
        before: 'https://compass.jinritemai.com/compass_api/shop/product/product_flow_analysis/flow_source_funnel?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&content_type=1',
    },
    'product-flow-sources': {
        mod: flowSources, label: '商品流量来源', path: SOURCES_PATH, list: true, ok: () => answerOf([sourceRowFixture(1), sourceRowFixture(2)], 2, 1, 5), row: (n) => sourceRowFixture(n),
        before: 'https://compass.jinritemai.com/compass_api/shop/product/product_flow_analysis/flow_source_detail_v2?sort_field=product_show_ucnt&is_asc=false&page_no=1&page_size=5&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&content_type=1&index_selected=product_show_ucnt%2Cproduct_click_ucnt%2Cpay_ucnt%2Cproduct_show_click_converse_uv_rate%2Cproduct_click_pay_converse_uv_rate%2Cproduct_show_pay_converse_uv_rate',
    },
    'product-flow-conversion': {
        mod: flowConversion, label: '商品流量转化', path: CONVERSION_PATH, list: true, ok: () => answerOf([conversionRowFixture(1), conversionRowFixture(2)], 2, 1, 5), row: (n) => conversionRowFixture(n),
        before: 'https://compass.jinritemai.com/compass_api/shop/product/product_flow_analysis/flow_conversion_product_list_v2?page_no=1&page_size=5&is_asc=false&begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&activity_id=&is_activity=false&index_selected=product_show_ucnt%2Cproduct_click_ucnt%2Cpay_ucnt%2Cproduct_show_click_converse_uv_rate%2Cproduct_click_pay_converse_uv_rate%2Cproduct_show_pay_converse_uv_rate&content_type=1&ad_delivery_type=all',
    },
};

for (const [name, c] of Object.entries(FLOW_COMMANDS)) {
    test(`${name}: the first request is the page's date configuration (product_flow_analysis, /shop/commodity/traffic-analysis); the data request is second, with the dates the configuration gives - a last day with data two days before today, and the request does not carry yesterday`, async () => {
        const fake = picked(c.ok, pickerConfig({ latest: LATEST_EARLY }));
        const r = await run(['compass', name], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE_PATH, c.path], 'the configuration alone first, then the data request');
        assertConfigRequest(fake.order[0], FLOW_PICKER);
        assert.deepEqual(c.mod.PICKER, FLOW_PICKER);
        assert.deepEqual(fake.sent.map((x) => new URL(x.url).pathname), [c.path], 'the configuration is answered by the stand-in and is not in `sent`');
        assert.deepEqual([q(fake.sent[0]).date_type, q(fake.sent[0]).begin_date, q(fake.sent[0]).end_date], ['21', '2026/09/21 00:00:00', '2026/09/27 00:00:00']);
        assert.doesNotMatch(fake.sent[0].url, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
        const res = r.json();
        assert.deepEqual([res.dateType, res.dateTypeName], ['21', '近7天']);
        assert.deepEqual(res.window, { begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
        assert.equal(r.err, `[WINDOW_NOT_YESTERDAY] ${c.label}: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday's data (2026-09-28) is not ready yet\n`);
    });

    test(`${name}: the note is on stderr BEFORE the data request is made - not after it, not when the transport closes - and it stays the only note when that request is refused`, async () => {
        const atRequest = [];
        const fake = picked(() => { atRequest.push(fake.stderrNow()); return { st: 100704, msg: '测试：服务器错误' }; }, pickerConfig({ latest: LATEST_EARLY }));
        const r = await run(['compass', name], fake);
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, new RegExp(`\\[PLATFORM_ERROR\\] ${c.label}${c.list ? ' page 1' : ''}: st 100704 — 测试：服务器错误`));
        assert.equal(atRequest.length, 1, 'the first data request ends the run');
        const notes = (text) => text.split('\n').filter((line) => line.startsWith('[WINDOW_NOT_YESTERDAY]')).length;
        assert.equal(notes(atRequest[0]), 1, `the note was already written when the request was made: ${JSON.stringify(atRequest[0])}`);
        assert.equal(notes(r.err), 1, 'and it is the only one');
        assert.ok(r.err.indexOf('[WINDOW_NOT_YESTERDAY]') < r.err.indexOf('[PLATFORM_ERROR]'), 'before the refusal');
        assert.equal(r.out, '');
    });

    test(`${name}: with a last day with data of yesterday the request is byte-for-byte the one sent before the configuration was read, the result says the window ends yesterday, and the run is silent`, async () => {
        const fake = picked(c.ok);
        const r = await run(['compass', name], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE_PATH, c.path]);
        assert.equal(fake.sent[0].url, c.before);
        assert.equal(fake.sent[0].method, 'GET');
        assert.equal(fake.sent[0].body, null);
        assert.deepEqual(fake.sent[0].headers, []);
        assert.deepEqual(r.json().window, { begin: '2026-09-22', end: '2026-09-28', latestDate: LATEST_YESTERDAY, endsYesterday: true, from: 'data_range_map 21' });
        assert.equal(r.err, '');
        const bare = picked(c.ok, pickerConfig({ without: [21] }));
        const b = await run(['compass', name], bare);
        assert.equal(bare.sent[0].url, c.before, 'the picker\'s own rule without an entry for 近7天: the 7 days ending the last day with data - the same window');
        assert.equal(b.json().window.from, 'max_date − 6 days');
    });

    test(`${name}: a configuration that cannot be read ends the run with its own error before the data request - nothing falls back to yesterday, nothing is sent twice`, async () => {
        for (const [what, cf] of Object.entries(configFailures(c.label, { otherShape: c.ok() }))) {
            const fake = picked(() => { throw new Error('must not send'); }, cf.config);
            if (cf.status) fake.configAnswer.code = cf.status;
            for (const argv of c.list ? [[], ['--max-pages', '3']] : [[]]) {
                const r = await run(['compass', name, ...argv], fake);
                assert.equal(r.code, cf.code, `${what} ${argv.join(' ')}: ${r.err}`);
                assert.match(r.err, cf.error, what);
                assert.equal(r.out, '', `${what}: nothing is printed as a result`);
            }
            assert.deepEqual(pathsOf(fake.order), [RANGE_PATH, RANGE_PATH].slice(0, c.list ? 2 : 1), `${what}: one read of the configuration per run and nothing after it`);
            assert.equal(fake.sent.length, 0, what);
        }
    });

    test(`${name}: --raw changes nothing about the window; the configuration is read once and the note is one`, async () => {
        const fake = picked(c.ok, pickerConfig({ latest: LATEST_EARLY }));
        const r = await run(['compass', name, '--raw'], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE_PATH, c.path]);
        assert.equal(r.json().window.endsYesterday, false);
        assert.equal(r.err.split('\n').filter(Boolean).length, 1);
    });

    test(`${name} over HTTP: the configuration is read first through fetch in the picker's form, then the data request with its window; a wall on the configuration ends the run after that one request`, async () => {
        const file = sessionAt(['compass']);
        const extra = { commands: COMMANDS, now: NOW };
        const early = fakeFetch(withPickerFetch(c.ok, () => pickerConfig({ latest: LATEST_EARLY })));
        const r = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: early, extra });
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(early.calls.map((x) => new URL(x.url).pathname), [RANGE_PATH, c.path]);
        const [first, second] = early.calls;
        assert.equal(first.method, 'GET');
        assert.deepEqual([...new URL(first.url).searchParams], [['data_type', 'product_flow_analysis'], ['path', '/shop/commodity/traffic-analysis']]);
        assert.equal(Object.fromEntries(Object.entries(first.headers).map(([k, v]) => [k.toLowerCase(), v]))['agw-js-conv'], 'str');
        assert.equal(new URL(second.url).searchParams.get('end_date'), '2026/09/27 00:00:00');
        assert.equal(r.json().window.endsYesterday, false);
        assert.equal(r.json().transport.kind, 'http');
        assert.equal(r.json().transport.platformRequests, 2, 'the configuration read is one request more than the data request alone');
        const wall = fakeFetch(withPickerFetch(() => { throw new Error('must not send'); }, () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } })));
        const w = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: wall, extra });
        assert.equal(w.code, 76, w.err);
        assert.equal(wall.calls.length, 1, 'a wall on the configuration: nothing is asked after it, nothing is retried');
        const emptyData = fakeFetch(withPickerFetch(() => new Response('', { status: 200 })));
        const e = await runHttp(['compass', name, '--transport', 'http', '--session-file', file], { fetch: emptyData, extra });
        assert.equal(e.code, 1);
        assert.match(e.err, new RegExp(`SCHEMA_MISMATCH.*${c.label}${c.list ? ' page 1' : ''}: the answer is not JSON \\(HTTP 200, 0 bytes\\)`));
        assert.equal(dataCalls(emptyData).length, 1, 'the configuration, then one data request: no retry');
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

for (const [name, c] of Object.entries(FLOW_COMMANDS).filter(([, x]) => x.list)) {
    test(`${name}: several pages read the configuration once, then page 1 and the rest - every page with the same window, one note`, async () => {
        const pool = [1, 2, 3, 4, 5].map((n) => c.row(n));
        const fake = picked((req) => {
            const page = Number(q(req).page_no);
            return answerOf(pool.slice((page - 1) * 2, page * 2), pool.length, page, 2);
        }, pickerConfig({ latest: LATEST_EARLY }));
        const r = await run(['compass', name, '--page-size', '2', '--max-pages', '9'], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(pathsOf(fake.order), [RANGE_PATH, c.path, c.path, c.path]);
        assert.deepEqual(fake.sent.map((x) => [q(x).page_no, q(x).begin_date, q(x).end_date]), [
            ['1', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], ['2', '2026/09/21 00:00:00', '2026/09/27 00:00:00'], ['3', '2026/09/21 00:00:00', '2026/09/27 00:00:00'],
        ]);
        assert.deepEqual([r.json().returned, r.json().complete], [5, true]);
        assert.equal(r.err.split('\n').filter(Boolean).length, 1, 'one note, not one per page');
    });
}

test('every command here has help that names it, says read only and carries the transport help, and takes the shared options', async () => {
    for (const [name, mod] of Object.entries(COMMANDS.compass)) {
        assert.match(mod.help, new RegExp(`^dy compass ${name} — .*\\(read only\\)`), name);
        assert.match(mod.help, /--transport <t>/, name);
        assert.match(mod.help, /--out <file>/, name);
        assert.match(mod.help, /--no-open/, name);
        for (const k of ['transport', 'session-file', 'session-from', 'no-open', 'out', 'raw']) assert.ok(k in mod.options, `${name} takes --${k}`);
        assert.equal(typeof mod.run, 'function', name);
        const r = await run(['compass', name, '--help'], fakeTransport(() => { throw new Error('must not send'); }));
        assert.equal(r.code, 0, name);
        assert.equal(r.out, mod.help, `${name}: --help prints the module's help`);
    }
});
