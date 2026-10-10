import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as videoList from '../src/commands/compass/video-list.mjs';
import * as videoAuthors from '../src/commands/compass/video-authors.mjs';
import * as videoProducts from '../src/commands/compass/video-products.mjs';
import * as videoSupply from '../src/commands/compass/video-supply.mjs';
import * as videoDistribution from '../src/commands/compass/video-distribution.mjs';
import * as videoFlowSource from '../src/commands/compass/video-flow-source.mjs';
import * as videoCore from '../src/commands/compass/video-core.mjs';
import { videoRow } from '../src/commands/compass/video-list.mjs';
import { metaCardIn, ownIndexValue } from '../src/commands/compass/analysis-common.mjs';
import {
    NOW, cell, damaged, fakeTransport, listMatrix, metricCell, numberCell, query, readMatrix, run, tableAnswer, tableHolders, textCell,
} from './compass-analysis-harness.mjs';
import { withPickerFetch } from './compass-picker-fixtures.mjs';
import { run as runHttpMain, fakeFetch, sessionAt } from './http-helpers.mjs';

// The 罗盘 短视频 commands (CP-05) against a stand-in platform. Every id, name and number here is made up; the answer shapes are the ones the
// 2026-09-28 page captures showed (see each command's header). Window with the test clock: 近7天 = 2026-09-22 … 2026-09-28.

const WINDOW = { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21' };

// These commands read their page's date picker first (CP-05, cfg.picker; src/commands/compass/picker-window.mjs): the matrices answer that read and add the tests every such command gets. The two
// pickers are the 短视频 pages' (video_rebuild, asked with the page's path): the 概览 page and the 账号分析 page; the literals are the raw captures' (video-overview.json record 84, video-self.json 91).
const OVERVIEW_PICKER = { biz: 'video_rebuild', path: '/shop/video/overview' };
const SELF_PICKER = { biz: 'video_rebuild', path: '/shop/video/self' };
/** The picker of a scope: the 概览 page for the default, the 账号分析 page for --scope account. */
const pickerOf = (scope) => (scope === 'overview' ? OVERVIEW_PICKER : SELF_PICKER);
/** The matrix configurations of this file, for the one test that runs every command over HTTP and counts its requests. */
const MATRICES = [];
const matrix = (kind, cfg) => { MATRICES.push({ kind, cfg }); return (kind === 'list' ? listMatrix : readMatrix)(cfg); };
const id19 = (base, i) => String(BigInt(base) + BigInt(i));

// ---- video-list ---------------------------------------------------------------------------------------------------------------------

const LIST_METRICS = ['watch_cnt', 'pay_amt', 'refund_amt', 'live_pay_amt', 'search_pay_amt', 'lead_shop_pay_amt'];
/** [value, last value] of each metric of row k (k = 1, 2, …); every number differs from every other, so a column read as another shows. */
const listValue = (name, k) => {
    const m = LIST_METRICS.indexOf(name);
    return [1000 * (m + 1) + 10 * k + m, 500 * (m + 1) + 10 * k + m + 3];
};
const listUnit = (name) => (name === 'watch_cnt' ? 5 : 3);

function videoListRow(i) {
    const k = i + 1;
    const info = {
        video: {
            cell_type: 52,
            video: {
                author: { author_id: `7100000000000${k}`, cover_url: 'https://example.invalid/a.png', fans_cnt: 5000 + k, nick_name: `测试账号${k}`, qr_code: '', short_id: `s${k}00` },
                can_diag_str: 'true', duration: 30 + k, is_ad: k % 2 === 0, is_ecom: true, music: {}, play_url: 'https://example.invalid/p.mp4', publish_time: 1790000000 + k * 1000, qr_code: '',
                video_cover: 'https://example.invalid/c.png', video_id: id19('4000000000000000001', i), video_status: 1, video_title: `测试视频${k}`, video_url: 'https://example.invalid/v',
            },
        },
        product: { cell_type: 50, product: { detail_h5_url: 'https://example.invalid/d', product_id: id19('3000000000000000001', i), product_image: 'https://example.invalid/i.png', product_name: `测试商品${k}`, sale_price: 1990 + k } },
        publish_ts: metricCell(cell(2, 1790000000 + k * 1000)),
    };
    for (const name of LIST_METRICS) {
        const [v, last] = listValue(name, k);
        info[name] = metricCell(cell(listUnit(name), v), { last: cell(listUnit(name), last), ratio: cell(6) });
    }
    return { cell_info: info };
}
const videoListAnswer = (rows, total = rows.length, page = 1) => tableAnswer('core_data_0', rows, { total, page });
const asList = (rows, total, page) => videoListAnswer(rows, total, page);
const editVideo = (fn) => (a) => fn(a.data.module_data.core_data_0.compass_general_table_value.data[0].cell_info);

const metricBreakers = (names) => Object.fromEntries(names.flatMap((n) => [
    [`${n} column missing`, editVideo((c) => { delete c[n]; })],
    [`${n} without index_values`, editVideo((c) => { c[n] = { cell_type: 2 }; })],
    [`${n} without its value cell`, editVideo((c) => { delete c[n].index_values.value; })],
    [`${n} value cell without unit`, editVideo((c) => { c[n].index_values.value = { value: 5 }; })],
    [`${n} value text`, editVideo((c) => { c[n].index_values.value = { unit: 5, value: '5' }; })],
    [`${n} last_value in another unit`, editVideo((c) => { c[n].index_values.last_value = { unit: c[n].index_values.value.unit === 5 ? 3 : 5, value: 1 }; })],
    [`${n} out_period_ratio text`, editVideo((c) => { c[n].index_values.out_period_ratio = { unit: 4, value: 'x' }; })],
]));

matrix('list', {
    command: 'video-list', mod: videoList, path: videoList.PATH, pageSize: 10, window: 'last7', picker: OVERVIEW_PICKER, pickerLabel: '罗盘短视频列表',
    expectedQuery: (page, size) => ({
        page_no: String(page), page_size: String(size), ...WINDOW, activity_id: '', account_type: '1', author_id: '', range_type: '0', cart_type: '1', ad_type: '0',
        index_selected: 'watch_cnt,pay_amt,refund_amt,live_pay_amt,search_pay_amt,lead_shop_pay_amt', sort_field: '',
    }),
    row: videoListRow, answer: asList, ...tableHolders('core_data_0'),
    expectRows: (rows) => {
        assert.equal(rows.length, 2);
        const [a, b] = rows;
        assert.deepEqual(a.video, {
            videoId: '4000000000000000001', title: '测试视频1', publishTime: '2026-09-21 22:30:00', publishTimestamp: 1790001000, duration: 31, status: 1, statusName: 'PUBLIC',
            isEcom: true, isAd: false, author: { authorId: '71000000000001', name: '测试账号1', shortId: 's100', fansCnt: 5001 },
        });
        assert.deepEqual(a.product, { productId: '3000000000000000001', name: '测试商品1', salePrice: 1991 });
        assert.equal(b.video.videoId, '4000000000000000002');
        assert.equal(b.video.isAd, true, 'is_ad is read per row');
        assert.deepEqual(b.video.author, { authorId: '71000000000002', name: '测试账号2', shortId: 's200', fansCnt: 5002 });
        for (const [row, k] of [[a, 1], [b, 2]]) {
            for (const name of LIST_METRICS) {
                const [v, last] = listValue(name, k);
                const m = row.metrics[name];
                assert.deepEqual([m.value, m.lastValue, m.unitCode, m.unit], [v, last, listUnit(name), listUnit(name) === 5 ? 'count' : 'fen'], `${name} of row ${k}`);
                assert.deepEqual([m.changeRatio, m.share, m.benchmark], [null, null, null], 'a unit-6 change cell is no change; absent parts are null');
            }
        }
        const all = LIST_METRICS.flatMap((n) => [listValue(n, 1)[0], listValue(n, 1)[1]]);
        assert.equal(new Set(all).size, all.length, 'the fixture tells its twelve figures apart');
    },
    breakers: {
        'a row without its video cell': editVideo((c) => { delete c.video; }),
        'the video cell without its video object': editVideo((c) => { c.video = { cell_type: 52 }; }),
        'a video id that is not digits': editVideo((c) => { c.video.video.video_id = 'abc'; }),
        'a video id as a number above 2^53': editVideo((c) => { c.video.video.video_id = 40000000000000000001; }),
        'a video id missing': editVideo((c) => { delete c.video.video.video_id; }),
        'video_title missing': editVideo((c) => { delete c.video.video.video_title; }),
        'video_title a number': editVideo((c) => { c.video.video.video_title = 5; }),
        'publish_time text': editVideo((c) => { c.video.video.publish_time = '1790001000'; }),
        'publish_time fractional': editVideo((c) => { c.video.video.publish_time = 1.5; }),
        'duration missing': editVideo((c) => { delete c.video.video.duration; }),
        'video_status text': editVideo((c) => { c.video.video.video_status = 'PUBLIC'; }),
        'is_ecom missing': editVideo((c) => { delete c.video.video.is_ecom; }),
        'is_ad text': editVideo((c) => { c.video.video.is_ad = 'true'; }),
        'author missing': editVideo((c) => { delete c.video.video.author; }),
        'author fans_cnt text': editVideo((c) => { c.video.video.author.fans_cnt = '5001'; }),
        'author nick_name missing': editVideo((c) => { delete c.video.video.author.nick_name; }),
        'the product cell missing': editVideo((c) => { delete c.product; }),
        'product_id empty': editVideo((c) => { c.product.product.product_id = ''; }),
        'product_name missing': editVideo((c) => { delete c.product.product.product_name; }),
        'sale_price text': editVideo((c) => { c.product.product.sale_price = '1991'; }),
        ...metricBreakers(LIST_METRICS),
    },
});

test('video-list: a real 0 stays 0, a unit-6 cell never carries a number, an unknown video status keeps its code without a name', () => {
    const row = videoListRow(0);
    row.cell_info.pay_amt = metricCell(cell(3, 0), { last: cell(3, 0), ratio: cell(4, -0.25) });
    row.cell_info.watch_cnt = metricCell({ unit: 6, value: 0 }, { last: { unit: 6, value: 7 }, ratio: { unit: 6, value: 0 } });
    row.cell_info.video.video.video_status = 9;
    const r = videoRow(row);
    assert.deepEqual([r.metrics.pay_amt.value, r.metrics.pay_amt.lastValue, r.metrics.pay_amt.changeRatio], [0, 0, -0.25]);
    assert.deepEqual([r.metrics.watch_cnt.value, r.metrics.watch_cnt.lastValue, r.metrics.watch_cnt.changeRatio, r.metrics.watch_cnt.unit], [null, null, null, 'none']);
    assert.deepEqual([r.video.status, r.video.statusName], [9, null]);
    for (const key of ['constructor', 'toString', '__proto__']) {
        const odd = videoListRow(0);
        odd.cell_info.video.video.video_status = key;
        assert.throws(() => videoRow(odd), /SCHEMA_MISMATCH/, `a status named ${key} is text, not a code`);
    }
});

test('video-list: the platform\'s own order is kept, and a listing spread over pages reads every row once', async () => {
    const pool = Array.from({ length: 5 }, (_, i) => videoListRow(i));
    const fake = fakeTransport((req) => {
        const page = Number(query(req).page_no);
        return videoListAnswer(pool.slice((page - 1) * 2, page * 2), 5, page);
    }, { picker: true });
    const r = await run(['compass', 'video-list', '--page-size', '2', '--max-pages', '9'], fake, { compass: { 'video-list': videoList } });
    assert.deepEqual(r.json().rows.map((x) => x.video.title), ['测试视频1', '测试视频2', '测试视频3', '测试视频4', '测试视频5']);
    assert.equal(NOW().constructor, Number);
});

// ---- video-authors -----------------------------------------------------------------------------------------------------------------

const AUTHOR_METRICS = ['pay_amt', 'pay_cnt', 'product_click_cnt', 'live_pay_amt', 'lead_shop_pay_amt', 'search_pay_amt', 'lead_to_other_pay_amt'];
const authorUnit = (n) => (n === 'pay_cnt' || n === 'product_click_cnt' ? 5 : 3);
const authorValue = (n, k) => 700 * (AUTHOR_METRICS.indexOf(n) + 1) + 11 * k + AUTHOR_METRICS.indexOf(n);
function authorRow(i) {
    const k = i + 1;
    const info = { author: { cell_type: 55, author: { author_id: `8100000000000${k}`, author_type: '自营', cover_url: 'https://example.invalid/a.png', fans_cnt: 9000 + k, nick_name: `测试作者${k}`, short_id: `88${k}0001` } } };
    for (const n of AUTHOR_METRICS) info[n] = metricCell(cell(authorUnit(n), authorValue(n, k)), { ratio: cell(6) });
    return { cell_info: info };
}
const editAuthor = (fn) => (a) => fn(a.data.module_data.video_author_rank.compass_general_table_value.data[0].cell_info);

matrix('list', {
    command: 'video-authors', mod: videoAuthors, path: videoAuthors.PATH, pageSize: 5, window: 'last7', picker: OVERVIEW_PICKER, pickerLabel: '罗盘短视频作者榜',
    expectedQuery: (page, size) => ({ ...WINDOW, activity_id: '', account_type: '1', page_no: String(page), page_size: String(size), sort_field: 'pay_amt', is_asc: 'false' }),
    row: authorRow, answer: (rows, total, page) => tableAnswer('video_author_rank', rows, { total, page, pageSize: 5 }), ...tableHolders('video_author_rank'),
    expectRows: (rows) => {
        assert.deepEqual(rows[0].author, { authorId: '81000000000001', name: '测试作者1', shortId: '8810001', fansCnt: 9001, authorType: '自营' });
        assert.deepEqual(rows[1].author, { authorId: '81000000000002', name: '测试作者2', shortId: '8820001', fansCnt: 9002, authorType: '自营' });
        for (const [row, k] of [[rows[0], 1], [rows[1], 2]]) {
            for (const n of AUTHOR_METRICS) assert.deepEqual([row.metrics[n].value, row.metrics[n].unitCode, row.metrics[n].lastValue], [authorValue(n, k), authorUnit(n), null], `${n} of row ${k}`);
        }
        const all = AUTHOR_METRICS.map((n) => authorValue(n, 1));
        assert.equal(new Set(all).size, all.length);
        assert.deepEqual(Object.keys(rows[0].metrics), AUTHOR_METRICS);
    },
    breakers: {
        'the author cell missing': editAuthor((c) => { delete c.author; }),
        'the author id missing': editAuthor((c) => { delete c.author.author.author_id; }),
        'author_type missing': editAuthor((c) => { delete c.author.author.author_type; }),
        'author_type a number': editAuthor((c) => { c.author.author.author_type = 1; }),
        'fans_cnt text': editAuthor((c) => { c.author.author.fans_cnt = 'many'; }),
        ...Object.fromEntries(AUTHOR_METRICS.map((n) => [`${n} column missing`, editAuthor((c) => { delete c[n]; })])),
        'pay_amt value text': editAuthor((c) => { c.pay_amt.index_values.value = { unit: 3, value: '1' }; }),
    },
});

// ---- video-products (two scopes) ---------------------------------------------------------------------------------------------------

const PRODUCT_METRICS = [
    'product_show_cnt', 'product_click_cnt', 'pay_amt', 'refund_amt', 'pay_cnt', 'pay_ucnt', 'refund_order_cnt', 'show_click_cnt_rate', 'click_pay_cnt_rate', 'show_pay_cnt_rate', 'gpm',
];
const PRODUCT_UNITS = { pay_amt: 3, refund_amt: 3, gpm: 3, show_click_cnt_rate: 4, click_pay_cnt_rate: 4, show_pay_cnt_rate: 4 };
const productUnit = (n) => PRODUCT_UNITS[n] ?? 5;
const productValue = (n, k) => (productUnit(n) === 4 ? (PRODUCT_METRICS.indexOf(n) + 1) / 100 + k / 1000 : 300 * (PRODUCT_METRICS.indexOf(n) + 1) + 9 * k + PRODUCT_METRICS.indexOf(n));
function productRow(i) {
    const k = i + 1;
    const info = { product: { cell_type: 50, product: { key_words: ['测试词'], product_id: id19('3100000000000000001', i), product_image: 'https://example.invalid/p.png', product_name: `测试榜商品${k}` } } };
    for (const n of PRODUCT_METRICS) info[n] = metricCell(cell(productUnit(n), productValue(n, k)), { ratio: cell(6) });
    return { cell_info: info };
}
const SCOPES = {
    overview: { path: '/compass_api/shop/video/overview/product_rank', module: 'video_product_rank', accountType: '0', extra: {} },
    account: { path: '/compass_api/shop/video/account_analysis/product_list', module: 'VideoProductListByAuthor', accountType: '1', extra: { author_id: '' } },
};
for (const [scope, s] of Object.entries(SCOPES)) {
    const editProduct = (fn) => (a) => fn(a.data.module_data[s.module].compass_general_table_value.data[0].cell_info);
    matrix('list', {
        command: 'video-products', label: `--scope ${scope}`, argv: scope === 'overview' ? [] : ['--scope', 'account'], mod: videoProducts, path: s.path, pageSize: 5, window: 'last7',
        picker: pickerOf(scope), pickerLabel: '罗盘短视频商品榜',
        expectedQuery: (page, size) => ({
            ...WINDOW, activity_id: '', account_type: s.accountType, index_selected: PRODUCT_METRICS.join(','), ...s.extra, page_no: String(page), page_size: String(size),
            sort_field: 'pay_amt', is_asc: 'false',
        }),
        row: productRow, answer: (rows, total, page) => tableAnswer(s.module, rows, { total, page, pageSize: 5 }), ...tableHolders(s.module),
        expectRows: (rows) => {
            assert.deepEqual(rows[0].product, { productId: '3100000000000000001', name: '测试榜商品1' });
            assert.deepEqual(rows[1].product, { productId: '3100000000000000002', name: '测试榜商品2' });
            for (const [row, k] of [[rows[0], 1], [rows[1], 2]]) {
                for (const n of PRODUCT_METRICS) assert.deepEqual([row.metrics[n].value, row.metrics[n].unitCode], [productValue(n, k), productUnit(n)], `${n} of row ${k}`);
            }
            assert.deepEqual([rows[0].metrics.show_click_cnt_rate.unit, rows[0].metrics.gpm.unit, rows[0].metrics.pay_cnt.unit], ['ratio', 'fen', 'count']);
            const all = PRODUCT_METRICS.map((n) => productValue(n, 1));
            assert.equal(new Set(all).size, all.length, 'the fixture tells its eleven figures apart');
        },
        breakers: {
            'the product cell missing': editProduct((c) => { delete c.product; }),
            'product_id missing': editProduct((c) => { delete c.product.product.product_id; }),
            'product_name missing': editProduct((c) => { delete c.product.product.product_name; }),
            ...Object.fromEntries(PRODUCT_METRICS.map((n) => [`${n} column missing`, editProduct((c) => { delete c[n]; })])),
            'the module of the other scope': (a) => { a.data.module_data = { [scope === 'overview' ? 'VideoProductListByAuthor' : 'video_product_rank']: a.data.module_data[s.module] }; },
        },
        extraUsage: [['--scope', 'other'], ['--scope', ''], ['--scope', 'constructor'], ['--scope', '__proto__'], ['--scope', 'Overview']],
    });
}

test('video-products: the scope is named in the result, and the overview answer may hold more rows than its page size', async () => {
    const rows = Array.from({ length: 4 }, (_, i) => productRow(i));
    const fake = fakeTransport(() => tableAnswer('video_product_rank', rows, { total: 4, pageSize: 2 }), { picker: true });
    const r = await run(['compass', 'video-products', '--page-size', '2'], fake, { compass: { 'video-products': videoProducts } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().scope, 'overview');
    assert.equal(r.json().rows.length, 4, 'the rows are returned as sent; only the total bounds them');
    assert.equal(r.json().complete, true);
    assert.equal(fake.sent.length, 1);
});

// ---- video-supply ------------------------------------------------------------------------------------------------------------------

const SUPPLY_SCOPES = {
    overview: { path: '/compass_api/shop/video/overview/supply_data', accountType: '0', metrics: ['watch_cnt', 'published_item_cnt', 'watched_item_cnt', 'bind_product_cnt', 'bind_alc_product_cnt'] },
    account: { path: '/compass_api/shop/video/account_analysis/supply_data', accountType: '1', metrics: ['watch_cnt', 'published_item_cnt', 'watched_item_cnt', 'bind_product_cnt'] },
};
const supplyValue = (n, k) => 400 * (['watch_cnt', 'published_item_cnt', 'watched_item_cnt', 'bind_product_cnt', 'bind_alc_product_cnt'].indexOf(n) + 1) + 7 * k;
function supplyRow(operate, bind, k, metrics) {
    const info = { operate_type: textCell(operate), is_bind: numberCell(5, bind) };
    for (const n of metrics) {
        info[n] = metricCell(cell(5, supplyValue(n, k)), {
            last: cell(5, supplyValue(n, k) - 3), ratio: n === 'watch_cnt' && k === 1 ? cell(4, 0.125) : cell(6),
            ...(n === 'published_item_cnt' || n === 'bind_alc_product_cnt' ? { benchmark: cell(5, 9000 + k) } : {}),
        });
    }
    return { cell_info: info };
}
for (const [scope, s] of Object.entries(SUPPLY_SCOPES)) {
    const rowsFor = () => (scope === 'overview'
        ? [supplyRow('self_employed', 1, 1, s.metrics), supplyRow('self_employed', 0, 2, s.metrics), supplyRow('bring_goods', 1, 3, s.metrics), supplyRow('bring_goods', 0, 4, s.metrics)]
        : [supplyRow('self_employed', 1, 1, s.metrics), supplyRow('self_employed', 0, 2, s.metrics)]);
    const edit = (fn) => (a) => fn(a.data.module_data.core_data_0.compass_general_table_value.data[0].cell_info, a.data.module_data.core_data_0.compass_general_table_value.data);
    matrix('read', {
        command: 'video-supply', label: `--scope ${scope}`, argv: scope === 'overview' ? [] : ['--scope', 'account'], mod: videoSupply, path: s.path,
        window: 'last7', picker: pickerOf(scope), pickerLabel: '罗盘短视频供给数据',
        expectedQuery: () => ({ ...WINDOW, activity_id: '', account_type: s.accountType }),
        answer: () => tableAnswer('core_data_0', rowsFor(), { pageResult: false }),
        emptyAnswer: () => tableAnswer('core_data_0', [], { pageResult: false }),
        expectEmpty: (res) => assert.deepEqual(res.rows, []),
        expectResult: (res) => {
            assert.equal(res.scope, scope);
            assert.deepEqual(res.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
            assert.equal(res.rows.length, scope === 'overview' ? 4 : 2);
            const [a, b] = res.rows;
            assert.deepEqual([a.operateType, a.operateName, a.isBind], ['self_employed', '自营', true]);
            assert.deepEqual([b.operateType, b.operateName, b.isBind], ['self_employed', '自营', false]);
            if (scope === 'overview') assert.deepEqual([res.rows[2].operateType, res.rows[2].operateName, res.rows[2].isBind], ['bring_goods', '合作', true]);
            assert.deepEqual(Object.keys(a.metrics), s.metrics);
            for (const n of s.metrics) assert.deepEqual([a.metrics[n].value, a.metrics[n].lastValue, a.metrics[n].unit], [supplyValue(n, 1), supplyValue(n, 1) - 3, 'count'], n);
            assert.equal(a.metrics.watch_cnt.changeRatio, 0.125);
            assert.equal(b.metrics.watch_cnt.changeRatio, null);
            assert.deepEqual(a.metrics.published_item_cnt.benchmark, { value: 9001, unit: 'count', unitCode: 5 });
            assert.equal(a.metrics.watched_item_cnt.benchmark, null);
            const all = s.metrics.map((n) => supplyValue(n, 1));
            assert.equal(new Set(all).size, all.length, 'the fixture tells its counts apart');
        },
        breakers: {
            'operate_type missing': edit((c) => { delete c.operate_type; }),
            'operate_type a number cell': edit((c) => { c.operate_type = numberCell(5, 1); }),
            'operate_type empty': edit((c) => { c.operate_type = textCell(''); }),
            'is_bind missing': edit((c) => { delete c.is_bind; }),
            'is_bind 2': edit((c) => { c.is_bind = numberCell(5, 2); }),
            'is_bind text': edit((c) => { c.is_bind = textCell('1'); }),
            'is_bind without a number': edit((c) => { c.is_bind = { cell_type: 1, value: { unit: 5 } }; }),
            'two rows with the same key': edit((c, rows) => { rows[1] = JSON.parse(JSON.stringify(rows[0])); }),
            'a metric column missing': edit((c) => { delete c.published_item_cnt; }),
            'a metric without its value': edit((c) => { delete c.watch_cnt.index_values.value; }),
            'a metric value text': edit((c) => { c.watch_cnt.index_values.value = { unit: 5, value: '9' }; }),
            'last_value in another unit': edit((c) => { c.watch_cnt.index_values.last_value = { unit: 3, value: 1 }; }),
            'page_result present but malformed': (a) => { a.data.module_data.core_data_0.compass_general_table_value.page_result = { page_no: 1, page_size: 10, total: 'x' }; },
            'the table missing': (a) => { delete a.data.module_data.core_data_0.compass_general_table_value; },
            'the rows an object': (a) => { a.data.module_data.core_data_0.compass_general_table_value.data = {}; },
        },
        extraUsage: [['--scope', 'other'], ['--scope', 'constructor'], ['--scope', '']],
    });
}

test('video-supply: a metric of unit none never carries a number, and an unknown operate type keeps its code with no name', async () => {
    const rows = [supplyRow('self_employed', 1, 1, SUPPLY_SCOPES.account.metrics), supplyRow('brand_new_kind', 0, 2, SUPPLY_SCOPES.account.metrics)];
    rows[0].cell_info.watch_cnt = metricCell({ unit: 6, value: 0 }, { last: { unit: 6, value: 5 } });
    const fake = fakeTransport(() => tableAnswer('core_data_0', rows, { pageResult: false }), { picker: true });
    const r = await run(['compass', 'video-supply', '--scope', 'account'], fake, { compass: { 'video-supply': videoSupply } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows[0].metrics.watch_cnt.value, r.json().rows[0].metrics.watch_cnt.lastValue, r.json().rows[0].metrics.watch_cnt.unit], [null, null, 'none']);
    assert.deepEqual([r.json().rows[1].operateType, r.json().rows[1].operateName], ['brand_new_kind', null]);
});

// ---- video-distribution ------------------------------------------------------------------------------------------------------------

const pay = (value, share) => metricCell(cell(3, value), { share: cell(4, share) });
const distChild = (label, value, share) => ({ cell_info: { ad_type: textCell(label), pay_amt: pay(value, share) } });
const DIST = {
    overview: {
        path: '/compass_api/shop/video/overview/account_distribution', accountType: '0',
        rows: () => [
            { cell_info: { operate_type: textCell('self_employed'), pay_amt: pay(7000, 0.75) }, children: [distChild('广告视频', 2000, 0.2857), distChild('非广告视频', 5000, 0.7143)] },
            { cell_info: { operate_type: textCell('bring_goods'), pay_amt: pay(2333, 0.25) }, children: [distChild('广告视频', 333, 0.1427)] },
        ],
    },
    account: {
        path: '/compass_api/shop/video/account_analysis/cart_distribution', accountType: '1',
        rows: () => [{ cell_info: { is_bind: numberCell(5, 1), pay_amt: pay(9100, 1) }, children: [distChild('广告视频', 1100, 0.1209), distChild('非广告视频', 8000, 0.8791)] }],
    },
};
for (const [scope, d] of Object.entries(DIST)) {
    const edit = (fn) => (a) => fn(a.data.module_data.core_data_0.compass_general_table_value.data[0], a.data.module_data.core_data_0.compass_general_table_value.data);
    matrix('read', {
        command: 'video-distribution', label: `--scope ${scope}`, argv: scope === 'overview' ? [] : ['--scope', 'account'], mod: videoDistribution, path: d.path,
        window: 'last7', picker: pickerOf(scope), pickerLabel: '罗盘短视频成交分布',
        expectedQuery: () => ({ ...WINDOW, activity_id: '', index_selected: 'pay_amt', range_type: '0', with_channel: 'true', account_type: d.accountType }),
        answer: () => tableAnswer('core_data_0', d.rows(), { pageResult: false }),
        emptyAnswer: () => tableAnswer('core_data_0', [], { pageResult: false }),
        expectEmpty: (res) => assert.deepEqual(res.rows, []),
        expectResult: (res) => {
            assert.equal(res.scope, scope);
            const [a] = res.rows;
            if (scope === 'overview') {
                assert.deepEqual([a.operateType, a.operateName], ['self_employed', '自营']);
                assert.deepEqual([res.rows[1].operateType, res.rows[1].operateName], ['bring_goods', '合作']);
                assert.equal(a.isBind, undefined);
            } else {
                assert.equal(a.isBind, true);
                assert.equal(a.operateType, undefined);
            }
            assert.deepEqual(a.payAmt, { value: scope === 'overview' ? 7000 : 9100, unit: 'fen', unitCode: 3, share: scope === 'overview' ? 0.75 : 1 });
            assert.equal(a.children.length, 2);
            assert.deepEqual(a.children[0], { adType: '广告视频', payAmt: { value: scope === 'overview' ? 2000 : 1100, unit: 'fen', unitCode: 3, share: scope === 'overview' ? 0.2857 : 0.1209 } });
            assert.equal(a.children[1].adType, '非广告视频');
            assert.equal(a.children[0].payAmt.value + a.children[1].payAmt.value, a.payAmt.value, 'the fixture keeps the split: children add up to the row');
        },
        breakers: {
            'the row key missing': edit((r) => { delete r.cell_info[scope === 'overview' ? 'operate_type' : 'is_bind']; }),
            'pay_amt missing': edit((r) => { delete r.cell_info.pay_amt; }),
            'pay_amt without its value': edit((r) => { delete r.cell_info.pay_amt.index_values.value; }),
            'children an object': edit((r) => { r.children = {}; }),
            'a child that is a string': edit((r) => { r.children[0] = 'x'; }),
            'a child without cell_info': edit((r) => { delete r.children[0].cell_info; }),
            'a child without ad_type': edit((r) => { delete r.children[0].cell_info.ad_type; }),
            'a child ad_type a number cell': edit((r) => { r.children[0].cell_info.ad_type = numberCell(5, 1); }),
            'a child without pay_amt': edit((r) => { delete r.children[0].cell_info.pay_amt; }),
            'two rows with the same key': edit((r, rows) => { rows.push(JSON.parse(JSON.stringify(rows[0]))); }),
        },
        extraUsage: [['--scope', 'other'], ['--scope', 'toString']],
    });
}

test('video-distribution: a row without children has none (the page draws no split for it); a unit-6 amount is null', async () => {
    const rows = DIST.overview.rows();
    delete rows[1].children;
    rows[0].cell_info.pay_amt = metricCell({ unit: 6, value: 0 }, { share: { unit: 6, value: 0 } });
    const fake = fakeTransport(() => tableAnswer('core_data_0', rows, { pageResult: false }), { picker: true });
    const r = await run(['compass', 'video-distribution'], fake, { compass: { 'video-distribution': videoDistribution } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows[1].children, []);
    assert.deepEqual([r.json().rows[0].payAmt.value, r.json().rows[0].payAmt.share, r.json().rows[0].payAmt.unit], [null, null, 'none']);
});

// ---- video-flow-source ----------------------------------------------------------------------------------------------------------------

const FLOW_METRICS = ['watch_cnt', 'product_show_cnt', 'product_click_cnt', 'pay_amt', 'pay_cnt', 'gpm', 'live_pay_amt', 'live_watch_cnt', 'live_pay_cnt'];
const flowUnit = (n) => (n === 'pay_amt' || n === 'gpm' || n === 'live_pay_amt' ? 3 : 5);
const flowValue = (n, k) => 210 * (FLOW_METRICS.indexOf(n) + 1) + 13 * k;
function flowMetrics(k, { bench = false, shares = ['watch_cnt', 'pay_amt', 'live_pay_amt'] } = {}) {
    const out = {};
    for (const n of FLOW_METRICS) {
        out[n] = metricCell(cell(flowUnit(n), flowValue(n, k)), {
            ...(bench ? { benchmark: cell(flowUnit(n), flowValue(n, k) + 1) } : {}), ...(shares.includes(n) ? { share: cell(4, 0.5 + k / 100) } : {}),
        });
    }
    return out;
}
const flowChild = (code, name, k) => ({ cell_info: { channel_code: textCell(code), channel_name: textCell(name), ...flowMetrics(k) } });
const flowRows = () => [
    {
        cell_info: { ad_type: textCell('广告'), channel_name: textCell('全部渠道'), is_ad: numberCell(5, 1), ...flowMetrics(1, { bench: true }) },
        children: [flowChild('general_search', '搜索', 2), flowChild('homepage_hot', '热门', 3)],
    },
    { cell_info: { ad_type: textCell('非广告'), channel_name: textCell('其他渠道'), is_ad: numberCell(5, 0), ...flowMetrics(4, { bench: true }) } },
];
const editFlow = (fn) => (a) => fn(a.data.module_data.table.compass_general_table_value.data[0], a.data.module_data.table.compass_general_table_value.data);

matrix('read', {
    command: 'video-flow-source', mod: videoFlowSource, path: videoFlowSource.PATH, window: 'last7', picker: SELF_PICKER, pickerLabel: '罗盘短视频流量来源',
    expectedQuery: () => ({
        ...WINDOW, activity_id: '', account_type: '1', range_type: '0', author_id: '', page_no: '1', page_size: '20', index_selected: FLOW_METRICS.join(','),
        sort_field: 'product_show_cnt', with_channel: 'true', is_asc: 'false', cart_type: '1',
    }),
    answer: () => tableAnswer('table', flowRows(), { pageResult: false }),
    emptyAnswer: () => tableAnswer('table', [], { pageResult: false }),
    expectEmpty: (res) => { assert.deepEqual(res.rows, []); assert.equal(res.complete, true); },
    expectResult: (res) => {
        assert.equal(res.complete, true, 'two rows on a page of 20');
        const [ad, plain] = res.rows;
        assert.deepEqual([ad.adType, ad.channelName, ad.isAd], ['广告', '全部渠道', true]);
        assert.deepEqual([plain.adType, plain.channelName, plain.isAd], ['非广告', '其他渠道', false]);
        for (const n of FLOW_METRICS) assert.deepEqual([ad.metrics[n].value, ad.metrics[n].unitCode], [flowValue(n, 1), flowUnit(n)], n);
        assert.deepEqual(ad.metrics.pay_amt.benchmark, { value: flowValue('pay_amt', 1) + 1, unit: 'fen', unitCode: 3 });
        assert.equal(ad.metrics.pay_amt.share, 0.51);
        assert.equal(ad.metrics.pay_cnt.share, null);
        assert.equal(ad.children.length, 2);
        assert.deepEqual([ad.children[0].channelCode, ad.children[0].channelName, ad.children[1].channelCode, ad.children[1].channelName], ['general_search', '搜索', 'homepage_hot', '热门']);
        assert.equal(ad.children[0].metrics.watch_cnt.value, flowValue('watch_cnt', 2));
        assert.equal(ad.children[1].metrics.watch_cnt.value, flowValue('watch_cnt', 3));
        assert.equal(ad.children[0].metrics.watch_cnt.benchmark, null, 'the channel rows carry no benchmark');
        assert.deepEqual(plain.children, []);
        const all = FLOW_METRICS.map((n) => flowValue(n, 1));
        assert.equal(new Set(all).size, all.length);
    },
    breakers: {
        'ad_type missing': editFlow((r) => { delete r.cell_info.ad_type; }),
        'channel_name missing': editFlow((r) => { delete r.cell_info.channel_name; }),
        'is_ad missing': editFlow((r) => { delete r.cell_info.is_ad; }),
        'is_ad 3': editFlow((r) => { r.cell_info.is_ad = numberCell(5, 3); }),
        'a metric column missing': editFlow((r) => { delete r.cell_info.gpm; }),
        'a metric without its value': editFlow((r) => { delete r.cell_info.pay_amt.index_values.value; }),
        'a child without channel_code': editFlow((r) => { delete r.children[0].cell_info.channel_code; }),
        'a child without a metric': editFlow((r) => { delete r.children[0].cell_info.live_pay_cnt; }),
        'children a string': editFlow((r) => { r.children = 'x'; }),
        'two top rows with the same ad flag': editFlow((r, rows) => { rows[1].cell_info.is_ad = numberCell(5, 1); }),
        'the module key of another page': (a) => { a.data.module_data = { core_data_0: a.data.module_data.table }; },
    },
});

test('video-flow-source: a full page (20 rows) is reported as not complete; a fen cell without a number (no exposures) is null, not 0', async () => {
    const base = flowRows()[1];
    const rows = Array.from({ length: 20 }, (_, i) => { const r = JSON.parse(JSON.stringify(base)); r.cell_info.is_ad = numberCell(5, i % 2); return r; });
    // a page of 20 needs 20 different keys to be a valid answer: only two exist, so it is refused as a repeated flag — the completeness rule is asserted on a valid 2-row page instead
    const full = await run(['compass', 'video-flow-source'], fakeTransport(() => tableAnswer('table', rows, { pageResult: false }), { picker: true }), { compass: { 'video-flow-source': videoFlowSource } });
    assert.equal(full.code, 1);
    assert.match(full.err, /two top rows carry the same ad flag/);
    const answer = tableAnswer('table', flowRows(), { pageResult: false });
    answer.data.module_data.table.compass_general_table_value.data[0].children[0].cell_info.gpm = metricCell({ unit: 3 });
    const r = await run(['compass', 'video-flow-source'], fakeTransport(() => answer, { picker: true }), { compass: { 'video-flow-source': videoFlowSource } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows[0].children[0].metrics.gpm.value, r.json().rows[0].children[0].metrics.gpm.unit], [null, 'fen']);
    assert.equal(r.json().rows[0].children[1].metrics.gpm.value, flowValue('gpm', 3));
});

// ---- video-core --------------------------------------------------------------------------------------------------------------------

const CORE_ORDER = videoCore.OVERVIEW_INDEXES;
const CORE_UNIT = (n) => (['pay_cnt', 'product_show_cnt', 'ad_costed_efficiency'].includes(n) ? 5 : n === 'ad_costed_roi' ? 4 : n === 'live_ad_costed_efficiency' ? 6 : 3);
const coreValue = (n) => 90 + 17 * CORE_ORDER.indexOf(n);
function coreAnswer(names) {
    const item = {};
    for (const n of [...names].sort()) {
        const u = CORE_UNIT(n);
        item[n] = { index_value: u === 6 ? { value: cell(6), last_value: cell(6), out_period_ratio: cell(6), benchmark: cell(5, 3) } : { value: cell(u, coreValue(n)), last_value: cell(u, coreValue(n) - 2), out_period_ratio: cell(6), benchmark: cell(u, coreValue(n) + 4) } };
    }
    const meta = names.map((n, i) => ({ data_key: n, index_value: { index_display: `指标${n}`, index_name: n, index_tip: '' }, meta_code: n, order: i }));
    return { st: 0, msg: '', data: { module_data: { core_data_0: { compass_general_multi_index_card_value: { data: [item], meta: meta.map(({ order, ...m }) => m) }, data_type: 1 } } } };
}
const CORE_SCOPES = {
    overview: { accountType: '0', names: CORE_ORDER, indexSelected: CORE_ORDER.join(',') },
    account: { accountType: '1', names: ['pay_amt', 'pay_cnt', 'product_show_cnt', 'refund_success_amt', 'live_pay_amt', 'search_pay_amt', 'lead_shop_pay_amt', 'lead_to_other_pay_amt'], indexSelected: '' },
};
for (const [scope, s] of Object.entries(CORE_SCOPES)) {
    const card = (a) => a.data.module_data.core_data_0.compass_general_multi_index_card_value;
    matrix('read', {
        command: 'video-core', label: `--scope ${scope}`, argv: scope === 'overview' ? [] : ['--scope', 'account'], mod: videoCore, path: videoCore.PATH,
        window: 'last7', picker: pickerOf(scope), pickerLabel: '罗盘短视频核心指标',
        expectedQuery: () => ({ ...WINDOW, activity_id: '', range_type: '0', index_selected: s.indexSelected, account_type: s.accountType }),
        answer: () => coreAnswer(s.names),
        expectResult: (res) => {
            assert.equal(res.scope, scope);
            assert.deepEqual(res.indicators.map((i) => i.indicator), s.names, 'in meta\'s (the page\'s) order, not the item\'s alphabetical order');
            const pay = res.indicators.find((i) => i.indicator === 'pay_amt');
            assert.deepEqual([pay.label, pay.value, pay.lastValue, pay.unit, pay.changeRatio, pay.share], ['指标pay_amt', coreValue('pay_amt'), coreValue('pay_amt') - 2, 'fen', null, null]);
            assert.deepEqual(pay.benchmark, { value: coreValue('pay_amt') + 4, unit: 'fen', unitCode: 3 });
            const cnt = res.indicators.find((i) => i.indicator === 'pay_cnt');
            assert.deepEqual([cnt.value, cnt.unit], [coreValue('pay_cnt'), 'count']);
            if (scope === 'overview') {
                assert.equal(res.indicators.find((i) => i.indicator === 'ad_costed_roi').unit, 'ratio');
                const none = res.indicators.find((i) => i.indicator === 'live_ad_costed_efficiency');
                assert.deepEqual([none.value, none.lastValue, none.unit, none.unitCode], [null, null, 'none', 6]);
            }
            const vals = s.names.filter((n) => CORE_UNIT(n) !== 6).map(coreValue);
            assert.equal(new Set(vals).size, vals.length, 'the fixture tells its indicators apart');
        },
        breakers: {
            'the card missing': (a) => { delete a.data.module_data.core_data_0.compass_general_multi_index_card_value; },
            'no data item': (a) => { card(a).data = []; },
            'two data items': (a) => { card(a).data.push({}); },
            'an empty data item': (a) => { card(a).data = [{}]; },
            'meta missing': (a) => { delete card(a).meta; },
            'meta an object': (a) => { card(a).meta = {}; },
            'a meta entry without data_key': (a) => { delete card(a).meta[0].data_key; },
            'meta names an indicator twice': (a) => { card(a).meta[1].data_key = card(a).meta[0].data_key; },
            'meta names an indicator the item lacks': (a) => { card(a).meta.push({ data_key: 'extra_one', index_value: { index_display: 'x' } }); },
            'the item carries an indicator meta does not name': (a) => { card(a).meta.pop(); },
            'an indicator entry that is a string': (a) => { card(a).data[0][s.names[0]] = 'x'; },
            'an indicator without index_value': (a) => { delete card(a).data[0][s.names[0]].index_value; },
            // an index_value WITHOUT a value key is the platform's second way of saying "no figure" and is read (see the test below); what is refused is anything else that is not a value cell
            'an indicator whose value is null': (a) => { card(a).data[0][s.names[0]].index_value.value = null; },
            'an indicator whose value is text': (a) => { card(a).data[0][s.names[0]].index_value.value = 'x'; },
            'an indicator whose value is a list': (a) => { card(a).data[0][s.names[0]].index_value.value = []; },
            'an indicator whose index_value is a list': (a) => { card(a).data[0][s.names[0]].index_value = []; },
            'a value cell without a unit': (a) => { card(a).data[0][s.names[0]].index_value.value = { value: 5 }; },
            'a value-less indicator whose last_value is not a cell': (a) => { const iv = card(a).data[0][s.names[0]].index_value; delete iv.value; iv.last_value = 5; },
            'a value-less indicator whose benchmark has no unit': (a) => { const iv = card(a).data[0][s.names[0]].index_value; delete iv.value; iv.benchmark = { value: 5 }; },
            'a value-less indicator whose out_period_ratio has a text value': (a) => { const iv = card(a).data[0][s.names[0]].index_value; delete iv.value; iv.out_period_ratio = { unit: 4, value: 'x' }; },
            'a last_value in another unit than the value': (a) => { card(a).data[0][s.names[0]].index_value.last_value = { unit: 5, value: 1 }; },
            'a value in text': (a) => { card(a).data[0][s.names[0]].index_value.value = { unit: 3, value: '1' }; },
            'a benchmark that is not a cell': (a) => { card(a).data[0][s.names[0]].index_value.benchmark = 5; },
            'an index_display that is a number': (a) => { card(a).meta[0].index_value.index_display = 7; },
        },
        extraUsage: [['--scope', 'other'], ['--scope', '__proto__']],
    });
}

// ---- video-core: the two forms of "no figure" ------------------------------------------------------------------------------------------
// The main window's live read of 2026-10-10 (key names only; data.module_data.core_data_0.compass_general_multi_index_card_value.data[0]): for 14 of the 18 indicators index_value.value is there - { unit, value } for most,
// { unit } alone for ad_costed_efficiency, ad_costed_roi and live_ad_costed_efficiency - and for ad_costed, ad_receive_pay_refund_amt, live_ad_costed and trans_refund_amt index_value has NO `value` key at all:
// benchmark { unit, value }, last_value { unit } and out_period_ratio { unit } only. Every number below is made up.
const NO_VALUE_CELL = ['ad_costed', 'ad_receive_pay_refund_amt', 'live_ad_costed', 'trans_refund_amt'];
const benchmarkOf = (n) => 6000 + 13 * CORE_ORDER.indexOf(n);
function coreWithoutValueCells(names, scopeNames = CORE_ORDER) {
    const a = coreAnswer(scopeNames);
    const item = a.data.module_data.core_data_0.compass_general_multi_index_card_value.data[0];
    for (const n of names) item[n] = { index_value: { benchmark: cell(3, benchmarkOf(n)), last_value: { unit: 3 }, out_period_ratio: { unit: 4 } } };
    return a;
}

test('video-core: an indicator whose index_value has no value cell at all is read like one whose value cell has a unit and no value - value null (never 0), unit none - and its other cells are read as they are', async () => {
    // the live composition of the 18: 11 with a figure, 3 with a unit and no value ({ unit } alone), 4 with no value cell
    const live = coreWithoutValueCells(NO_VALUE_CELL);
    const liveItem = live.data.module_data.core_data_0.compass_general_multi_index_card_value.data[0];
    for (const n of ['ad_costed_efficiency', 'ad_costed_roi']) liveItem[n].index_value.value = { unit: CORE_UNIT(n) };
    assert.deepEqual(CORE_ORDER.filter((n) => !('value' in liveItem[n].index_value)).sort(), [...NO_VALUE_CELL].sort(), 'the fixture has the four indicators without a value cell');
    assert.deepEqual(CORE_ORDER.filter((n) => 'value' in liveItem[n].index_value && !('value' in liveItem[n].index_value.value)).sort(), ['ad_costed_efficiency', 'ad_costed_roi', 'live_ad_costed_efficiency'], 'and the three with a unit and no value');
    const fake = fakeTransport(() => live, { picker: true });
    const r = await run(['compass', 'video-core'], fake, { compass: { 'video-core': videoCore } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, '', 'no note, no warning: an answer the platform sends is read');
    const byName = Object.fromEntries(r.json().indicators.map((i) => [i.indicator, i]));
    assert.deepEqual(r.json().indicators.map((i) => i.indicator), CORE_ORDER, 'all 18, in the page\'s order');
    assert.deepEqual(['ad_costed_efficiency', 'ad_costed_roi', 'live_ad_costed_efficiency'].map((n) => [byName[n].value, byName[n].unit]), [[null, 'count'], [null, 'ratio'], [null, 'none']], 'a unit and no value: no figure, the unit the platform gave');
    for (const n of NO_VALUE_CELL) {
        const i = byName[n];
        assert.deepEqual([i.value, i.unit, i.unitCode, i.lastValue, i.changeRatio, i.share], [null, 'none', 6, null, null, null], `${n}: no figure, never 0`);
        assert.deepEqual(i.benchmark, { value: benchmarkOf(n), unit: 'fen', unitCode: 3 }, `${n}: the benchmark cell beside it is read as it is`);
        assert.equal(i.label, `指标${n}`, `${n}: the label comes from meta`);
    }
    // the indicators that have their value cell are read as before
    for (const n of CORE_ORDER.filter((x) => !NO_VALUE_CELL.includes(x) && CORE_UNIT(x) !== 6 && !['ad_costed_efficiency', 'ad_costed_roi'].includes(x))) assert.deepEqual([byName[n].value, byName[n].lastValue], [coreValue(n), coreValue(n) - 2], n);
    // and the form that was already read - a value cell with a unit and no value - gives the same figure fields as the new one
    const same = (x, y) => assert.deepEqual([x.value, x.unit, x.unitCode], [y.value, y.unit, y.unitCode]);
    same(byName.ad_costed, byName.live_ad_costed_efficiency);
    assert.equal(fake.sent.length, 1, 'one request after the configuration');
});

test('video-core: every form of "no figure" is a null value in unit none, never 0 - no value cell (a count and a ratio too), a unit and no value, unit none with a number beside it', async () => {
    const a = coreWithoutValueCells(['pay_cnt', 'ad_costed_roi']);
    const item = a.data.module_data.core_data_0.compass_general_multi_index_card_value.data[0];
    item.ad_costed = { index_value: { value: { unit: 6, value: 0 }, last_value: { unit: 6, value: 0 }, out_period_ratio: { unit: 6, value: 0 } } };
    item.pay_amt.index_value.value = { unit: 3 };
    const r = await run(['compass', 'video-core'], fakeTransport(() => a, { picker: true }), { compass: { 'video-core': videoCore } });
    assert.equal(r.code, 0, r.err);
    for (const n of ['pay_cnt', 'ad_costed_roi', 'ad_costed']) {
        const i = r.json().indicators.find((x) => x.indicator === n);
        assert.deepEqual([i.value, i.unit, i.changeRatio], [null, 'none', null], n);
    }
    const pay = r.json().indicators.find((x) => x.indicator === 'pay_amt');
    assert.deepEqual([pay.value, pay.unit, pay.unitCode], [null, 'fen', 3], 'a unit and no value: no figure, and the unit the platform gave');
});

test('video-core --scope account: the same reading - the account page\'s default 8 indicators may have no value cell either', async () => {
    const names = CORE_SCOPES.account.names;
    const r = await run(['compass', 'video-core', '--scope', 'account'], fakeTransport(() => coreWithoutValueCells(['pay_cnt', 'live_pay_amt'], names), { picker: true }), { compass: { 'video-core': videoCore } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().scope, 'account');
    const byName = Object.fromEntries(r.json().indicators.map((i) => [i.indicator, i]));
    assert.deepEqual([byName.pay_cnt.value, byName.pay_cnt.unit, byName.live_pay_amt.value, byName.live_pay_amt.unit], [null, 'none', null, 'none']);
    assert.equal(byName.pay_amt.value, coreValue('pay_amt'));
});

test('video-core --raw keeps the whole answer with the indicators that have no value cell, and checks it', async () => {
    const answer = coreWithoutValueCells(NO_VALUE_CELL);
    const r = await run(['compass', 'video-core', '--raw'], fakeTransport(() => answer, { picker: true }), { compass: { 'video-core': videoCore } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, answer);
    const broken = damaged(answer, (a) => { a.data.module_data.core_data_0.compass_general_multi_index_card_value.data[0].ad_costed.index_value.benchmark = 5; });
    const b = await run(['compass', 'video-core', '--raw'], fakeTransport(() => broken, { picker: true }), { compass: { 'video-core': videoCore } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*ad_costed/);
});

test('the shared reader is strict unless it is told otherwise: ownIndexValue and metaCardIn refuse an index_value without a value cell by default; only valueOptional reads it (as unit none), and nothing else is relaxed by it', () => {
    const iv = { benchmark: cell(3, 5), last_value: { unit: 3 }, out_period_ratio: { unit: 4 } };
    assert.throws(() => ownIndexValue(iv, 'x'), /SCHEMA_MISMATCH.*the metric block has no value cell/, 'the default: refused');
    assert.throws(() => ownIndexValue(iv, 'x', {}), /SCHEMA_MISMATCH.*no value cell/, 'an empty options object changes nothing');
    assert.throws(() => ownIndexValue(iv, 'x', { valueOptional: false }), /SCHEMA_MISMATCH.*no value cell/);
    assert.deepEqual(ownIndexValue(iv, 'x', { valueOptional: true }), {
        value: null, unit: 'none', unitCode: 6, lastValue: null, changeRatio: null, share: null, benchmark: { value: 5, unit: 'fen', unitCode: 3 },
    });
    for (const [what, bad] of Object.entries({ null: null, text: 'x', list: [], number: 5, 'a cell without a unit': { value: 5 } })) {
        assert.throws(() => ownIndexValue({ ...iv, value: bad }, 'x', { valueOptional: true }), /SCHEMA_MISMATCH/, `a value that is ${what} is refused even when the key may be absent`);
    }
    assert.throws(() => ownIndexValue(null, 'x', { valueOptional: true }), /SCHEMA_MISMATCH.*not an object/);
    assert.throws(() => ownIndexValue([], 'x', { valueOptional: true }), /SCHEMA_MISMATCH.*not an object/);
    const card = coreWithoutValueCells(['pay_amt']);
    assert.throws(() => metaCardIn(card, 'core_data_0', 'x'), /SCHEMA_MISMATCH.*pay_amt: the metric block has no value cell/, 'metaCardIn: strict by default');
    assert.equal(metaCardIn(card, 'core_data_0', 'x', { valueOptional: true }).items.find((i) => i.indicator === 'pay_amt').value, null);
});

// ---- video-trend --scope ---------------------------------------------------------------------------------------------------------

test('video-trend --scope account: the 账号分析 page\'s request (account_type 1) on its own endpoint; the default scope still sends the 概览 request', async () => {
    const line = (name, base) => Array.from({ length: 7 }, (_, i) => ({ index_name: name, x_str: `09/${22 + i}`, y: base + i }));
    const answer = { st: 0, msg: '', data: { module_data: { core_data_0: { data_type: 1, unify_chart_info: {
        axis_config: [{ index_name: 'pay_amt', index_display: '测试线', index_tip: '' }, { index_name: 'pay_amt_benchmark', index_display: '测试同行', index_tip: '' }],
        axis_data: { pay_amt: line('pay_amt', 100), pay_amt_benchmark: line('pay_amt_benchmark', 900) }, unit_type: { pay_amt: 3, pay_amt_benchmark: 3 }, chart_type: 1, item_type: 0,
    } } } } };
    const videoTrend = await import('../src/commands/compass/video-trend.mjs');
    const commands = { compass: { 'video-trend': videoTrend } };
    const acc = fakeTransport(() => answer, { picker: true });
    const r = await run(['compass', 'video-trend', '--scope', 'account'], acc, commands);
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(acc.sent[0].url).pathname, '/compass_api/shop/video/account_analysis/core_index_trend');
    assert.deepEqual(query(acc.sent[0]), { ...WINDOW, activity_id: '', index_selected: 'pay_amt', range_type: '0', account_type: '1' });
    assert.equal(r.json().scope, 'account');
    assert.equal(r.json().series[0].points[0].value, 100);
    const plain = fakeTransport(() => answer, { picker: true });
    const p = await run(['compass', 'video-trend'], plain, commands);
    assert.deepEqual(acc.configs.map((req) => [...new URL(req.url).searchParams]), [[['data_type', 'video_rebuild'], ['path', '/shop/video/self']]], 'the account scope asks the 账号分析 page\'s picker');
    assert.deepEqual(plain.configs.map((req) => [...new URL(req.url).searchParams]), [[['data_type', 'video_rebuild'], ['path', '/shop/video/overview']]], 'the default scope asks the 概览 page\'s picker');
    assert.equal(new URL(plain.sent[0].url).pathname, '/compass_api/shop/video/overview/core_index_trend');
    assert.deepEqual(query(plain.sent[0]), { ...WINDOW, activity_id: '', index_selected: 'pay_amt', range_type: '0' });
    assert.equal(p.json().scope, 'overview');
    for (const bad of ['other', '', 'constructor', '__proto__']) {
        const none = fakeTransport(() => { throw new Error('nothing may be sent'); });
        const u = await run(['compass', 'video-trend', '--scope', bad], none, commands);
        assert.equal(u.code, 2, bad);
        assert.equal(none.sent.length, 0);
    }
    assert.equal(damaged(answer, (a) => { a.st = 0; }).st, 0);
});

// ---- over HTTP: the configuration read is one more platform request ------------------------------------------------------------------------

test('every command of this file over HTTP: the date configuration is read first (a GET, once) and counted — platformRequests is the data request(s) plus one', async () => {
    assert.equal(MATRICES.length, 11, 'the matrices of video-list, -authors, -products x2, -supply x2, -distribution x2, -flow-source, -core x2 are collected');
    const file = sessionAt(['compass']);
    for (const { kind, cfg } of MATRICES) {
        const name = cfg.label ? `${cfg.command} ${cfg.label}` : cfg.command;
        const answer = kind === 'list' ? cfg.answer([cfg.row(0), cfg.row(1)], 2, 1, cfg.pageSize) : cfg.answer();
        const f = fakeFetch(withPickerFetch(() => answer));
        const r = await runHttpMain(['compass', cfg.command, ...(cfg.argv ?? []), '--transport', 'http', '--session-file', file], { fetch: f, extra: { commands: { compass: { [cfg.command]: cfg.mod } }, now: NOW } });
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.deepEqual(f.calls.map((c) => new URL(c.url).pathname), ['/compass_api/config_center/data_range_v2', cfg.path], `${name}: the configuration, then the page's request`);
        assert.equal(r.json().transport.platformRequests, 2, `${name}: the configuration read is one request more than the data request alone`);
    }
});
